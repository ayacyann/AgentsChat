"""Render frame-accurate silent picture and mux an original stereo score."""

import argparse
import os
import subprocess as sp
import time

import film
import moderngl as gl
from PIL import Image
from stage import OUT

NAME = "CrewVela-Ensemble"
MP4 = OUT / (NAME + "-4K60.mp4")
SHARE = OUT / (NAME + "-1080p60.mp4")
MUSIC = OUT / "score.wav"
PICTURE = OUT / "master-video.mp4"
BLEND = """
in vec2 uv;
uniform sampler2D source;
uniform float gain;
out vec4 frag;
void main(){frag=vec4(texture(source,uv).rgb*gain,1);}
"""
FAST = [
    (0.12, 2.16),
    (4.47, 8.89),
    (10.06, 12.39),
    (13.77, 15.85),
    (17.58, 19.19),
    (19.67, 21.48),
    (21.73, 24.21),
    (25.36, 29.88),
    (31.43, 34.05),
    (35.39, 39.42),
    (42.7, 48.73),
    (49.98, 53.03),
    (54.68, 57.63),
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
    def __init__(self, width):
        self.g = film.stage(width)
        self.g.add("integrate", BLEND)
        self.acc = self.g.buffer(1)
        self.composite = self.g.buffer(1, "f1")

    def sample(self, t, fps):
        if not any(a <= t < b for a, b in FAST):
            film.scene(self.g, t)
            return self.g.result
        # Integrate a 150-degree virtual shutter, without blending across cuts.
        n = 6 if fps == 60 else 3
        self.acc.clear()
        for i in range(n):
            film.scene(self.g, t + i * (150 / 360) / (n - 1) / fps)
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


def render(draft=False, cpu=False):
    w, fps, picture = (1280, 30, OUT / "draft.mp4") if draft else (3840, 60, PICTURE)
    camera = Camera(w)
    codec = (
        ["-c:v", "libx264", "-preset", "fast", "-crf", "16"]
        if cpu
        else [
            "-c:v",
            "h264_nvenc",
            "-preset",
            "p6",
            "-tune",
            "hq",
            "-rc",
            "vbr",
            "-cq",
            "18",
            "-b:v",
            "48M",
            "-maxrate",
            "110M",
            "-bufsize",
            "144M",
            "-spatial-aq",
            "1",
            "-aq-strength",
            "6",
            "-temporal-aq",
            "1",
            "-bf",
            "3",
            "-rc-lookahead",
            "22",
        ]
    )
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
                fb = camera.sample(frame / fps, fps)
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


def mux():
    for master, file in [(True, MP4), (False, SHARE)]:
        dest = file.with_suffix(".partial.mp4")
        v = ["-c:v", "copy"]
        if not master:
            # Reserve detail for the moving fibre field within a 90 MB target.
            v = [
                "-vf",
                "scale=1920:1080:flags=lanczos",
                "-c:v",
                "libx264",
                "-preset",
                "medium",
                "-b:v",
                "11500k",
                "-pix_fmt",
                "yuv420p",
                "-g",
                120,
                "-passlogfile",
                OUT / "web",
                *BT709,
            ]
            sp.run(
                ffmpeg("-i", PICTURE, "-an", *v, "-pass", 1, "-f", "null", "-"),
                check=True,
            )
            v += ["-pass", 2]
        sp.run(
            ffmpeg(
                "-i",
                PICTURE,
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
                "title=CrewVela | 一人成队 · 已开源",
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
        choices=("picture", "draft", "score", "mux", "stills", "cover", "all"),
    )
    p.add_argument(
        "--cpu", action="store_true", help="Encode H.264 with x264 instead of NVENC"
    )
    p.add_argument(
        "--times", type=float, nargs="+", default=[3.78, 9.31, 30.57, 49.84, 53.72]
    )
    args = p.parse_args()
    if args.command == "stills":
        stills(args.times)
    if args.command in ("picture", "draft", "all"):
        render(args.command == "draft", args.cpu)
    if args.command in ("score", "all"):
        import score

        score.compose(MUSIC)
    if args.command in ("mux", "all"):
        mux()
    if args.command in ("cover", "all"):
        cover()
