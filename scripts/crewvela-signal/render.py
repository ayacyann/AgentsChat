"""Render frame-accurate silent picture and mux an original stereo score."""

import argparse
import os
import subprocess as sp
import time

import film
import moderngl as gl
from PIL import Image
from stage import OUT

NAME = "CrewVela-Relay-v2"
MP4 = OUT / (NAME + "-4K60.mp4")
SHARE = OUT / (NAME + "-1080p60.mp4")
LITE = OUT / (NAME + "-1080p30.mp4")
PUBLIC_MASTER = OUT / (NAME + "-Public-4K60.mp4")
PUBLIC_SHARE = OUT / (NAME + "-Public-1080p60.mp4")
MUSIC = OUT / "score.wav"
PICTURE = OUT / "master-video.mp4"
PICTURE30 = OUT / "video30.mp4"
PUBLIC_PICTURE = OUT / "public-video.mp4"
BLEND = """
in vec2 uv;
uniform sampler2D source;
uniform float gain;
out vec4 frag;
void main(){frag=vec4(texture(source,uv).rgb*gain,1);}
"""
FAST = [
    (0, 1.53),
    (3.06, 5.4),
    (6.34, 7.75),
    (8.94, 10.2),
    (12, 13.45),
    (14.51, 15.23),
    (16.02, 18.14),
    (18.76, 19.67),
    (20.38, 21.91),
    (23.09, 24.31),
    (25.26, 26.69),
    (26.93, 28.17),
    (29.01, 30.26),
    (31.01, 32.77),
    (35.02, 37.03),
    (39.39, 40.89),
    (42.38, 43.77),
    (45.97, 47.61),
    (50.15, 52.91),
    (54.34, 56.88),
]
BT709 = [
    "-color_range",
    "tv",
    "-colorspace",
    "bt709",
    "-color_trc",
    "bt709",
    "-color_primaries",
    "bt709",
]


class Camera:
    def __init__(self, width, public=False):
        self.g = film.stage(width, public=public)
        self.g.add("integrate", BLEND)
        self.acc = self.g.buffer(1)
        # The UI buffer is idle until the next sample, so recycle its storage.
        self.composite = self.g.ui

    def sample(self, t, fps, draft=False):
        fast = any(a <= t < b for a, b in FAST)
        # Stratified subpixel samples integrate the shutter within this frame.
        n = (3 if fast else 1) if draft else (8 if fast else 3)
        if n == 1:
            self.g.jitter = (0.0, 0.0)
            film.scene(self.g, t)
            return self.g.result
        self.acc.clear()
        for i in range(n):
            a = 0.82 * ((i + 0.5) / n - 0.5)
            b = 0.82 * (((3 if n == 8 else 2) * i % n + 0.5) / n - 0.5)
            self.g.jitter = (2 * a / self.g.width, 2 * b / self.g.size[1])
            film.scene(self.g, t + (i + 0.5) * 0.43 / n / fps)
            self.acc.use()
            self.g.result.color_attachments[0].use(0)
            self.g.ctx.enable(gl.BLEND)
            self.g.ctx.blend_func = gl.ONE, gl.ONE
            self.g.draw("integrate", source=0, gain=1 / n)
        self.composite.use()
        self.acc.color_attachments[0].use(0)
        self.g.ctx.disable(gl.BLEND)
        self.g.draw("integrate", source=0, gain=1)
        return self.composite


def ffmpeg(*args):
    return ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *map(str, args)]


def render(draft=False, compact=False, public=False):
    w, fps, picture = (1280, 30, OUT / "draft.mp4") if draft else (3840, 60, PICTURE)
    if compact:
        # Resample motion at the actual 30 Hz exposure, preserving the full cut.
        w, fps, picture = 2560, 30, PICTURE30
    if public:
        picture = PUBLIC_PICTURE
    camera = Camera(w, public=public)
    codec = [
        "-c:v",
        "libx264",
        "-preset",
        "veryfast" if draft else "medium",
        "-crf",
        "16" if draft else "14",
        "-pix_fmt",
        "yuv420p",
        "-maxrate",
        "125M",
        "-bufsize",
        "160M",
        "-threads",
        "14",
    ]
    tmp = picture.with_suffix(".partial.mp4")
    cmd = ffmpeg(
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-video_size",
        f"{w}x{w * 9 // 16}",
        "-framerate",
        fps,
        "-i",
        "pipe:0",
        "-an",
        "-vf",
        "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
        *codec,
        "-g",
        fps * 2,
        *BT709,
        tmp,
    )
    start = time.perf_counter()
    with sp.Popen(cmd, stdin=sp.PIPE, bufsize=8 * 1024 * 1024) as enc:
        try:
            for frame in range(film.DURATION * fps):
                fb = camera.sample(frame / fps, fps, draft)
                enc.stdin.write(fb.read(components=4))
                if frame % fps == fps - 1:
                    error = camera.g.ctx.error
                    if error != "GL_NO_ERROR":
                        raise RuntimeError(f"GL error at {frame}: {error}")
                    elapsed = time.perf_counter() - start
                    print(
                        f"{(frame + 1) // fps:02}/60 s | {elapsed:.1f} s elapsed | {(frame + 1) / elapsed:.1f} fps",
                        flush=True,
                    )
        finally:
            enc.stdin.close()
        if enc.wait():
            raise RuntimeError(f"Encoder exit code {enc.returncode}")
    os.replace(tmp, picture)


def mux(compact=False, public=False):
    versions = (
        [(PICTURE, MP4), (PICTURE, SHARE)] if not compact else [(PICTURE30, LITE)]
    )
    if public:
        versions = [(PUBLIC_PICTURE, PUBLIC_MASTER), (PUBLIC_PICTURE, PUBLIC_SHARE)]
    for source, file in versions:
        master = file in (MP4, PUBLIC_MASTER)
        dest = file.with_suffix(".partial.mp4")
        v = ["-c:v", "copy"]
        if not master:
            # Preserve fine stars and UI text within a 90 MB target.
            v = [
                "-vf",
                "scale=1920:1080:flags=lanczos",
                "-c:v",
                "libx264",
                "-preset",
                "slow",
                "-threads",
                "15",
                "-b:v",
                "5800k" if compact else "11500k",
                "-profile:v",
                "high",
                "-level:v",
                "4.0" if compact else "4.2",
                "-refs",
                "3",
                "-bf",
                "2",
                "-maxrate",
                "14M" if compact else "32M",
                "-bufsize",
                "20M" if compact else "40M",
                "-pix_fmt",
                "yuv420p",
                "-g",
                60 if compact else 120,
                "-passlogfile",
                OUT / ("public-web" if public else "web30" if compact else "web"),
                *BT709,
            ]
            sp.run(
                ffmpeg("-i", source, "-an", *v, "-pass", 1, "-f", "null", "-"),
                check=True,
            )
            v += ["-pass", 2]
        sp.run(
            ffmpeg(
                "-i",
                source,
                "-i",
                MUSIC,
                "-map",
                "0:v",
                "-map",
                "1:a",
                *v,
                "-c:a",
                "aac",
                "-b:a",
                "320k" if master else "256k",
                "-ar",
                48000,
                "-metadata",
                "title=CrewVela | 星图接力 · MIT 已开源"
                + (" · 公开版" if public else ""),
                "-metadata",
                "artist=CrewVela",
                "-movflags",
                "+faststart",
                dest,
            ),
            check=True,
        )
        os.replace(dest, file)
        print(file, file.stat().st_size, flush=True)


def cover():
    g = film.stage(3840)
    film.poster(g)
    image = Image.frombytes("RGB", g.size, g.result.read())
    image.save(OUT / (NAME + "-cover.jpg"), quality=96, subsampling=0)


def stills(times):
    g = film.stage(3840)
    for t in times:
        film.scene(g, t)
        path = OUT / f"frame-{t:05.2f}.png"
        Image.frombytes("RGB", g.size, g.result.read()).save(path, compress_level=3)
        print(path, flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument(
        "command",
        choices=(
            "picture",
            "draft",
            "score",
            "mux",
            "compact",
            "public",
            "stills",
            "cover",
            "guide",
            "all",
        ),
    )
    p.add_argument(
        "--times",
        type=float,
        nargs="+",
        default=[2.24, 11.68, 30.82, 38.8, 53.25, 58.78],
    )
    args = p.parse_args()
    if args.command == "stills":
        stills(args.times)
    if args.command in ("picture", "draft", "all"):
        render(args.command == "draft")
    if args.command in ("score", "all"):
        import score

        score.compose(MUSIC)
    if args.command in ("mux", "all"):
        mux()
    if args.command in ("compact", "all"):
        render(compact=True)
        mux(compact=True)
    if args.command in ("public", "all"):
        render(public=True)
        mux(public=True)
    if args.command in ("cover", "all"):
        cover()
    if args.command in ("guide", "all"):
        import guide

        guide.export()
