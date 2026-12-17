"""Offscreen shutter integration, BT.709 sampling and deterministic constant-rate export."""

import argparse
import subprocess as sp
import time

import first_light
from engine import OUT, gl
from PIL import Image

NAME = "CrewVela-First-Light"
MASTER = OUT / f"{NAME}-4K60.mp4"
SHARE = OUT / f"{NAME}-1080p60.mp4"
LITE = OUT / f"{NAME}-1080p30.mp4"
COVER = OUT / f"{NAME}-cover.jpg"
PICTURE = OUT / "picture.mp4"
SCORE = OUT / "First-Light.wav"
BT = [
    "-colorspace",
    "bt709",
    "-color_trc",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_range",
    "tv",
]
FPS = 60
FAST = [
    (3.12, 4.58),
    (7.35, 8.88),
    (11.37, 13),
    (16.15, 17.2),
    (20.7, 22.4),
    (24.5, 25.76),
    (27.8, 29.25),
    (30.85, 32.19),
    (35.86, 37.54),
    (39.25, 40.75),
    (43.23, 44.84),
    (47.36, 48.32),
    (49.84, 52),
    (55.22, 56.93),
]

INTEGRATE = """
in vec2 uv;
uniform sampler2D color;
uniform float gain;
out vec4 frag;
void main(){frag=texture(color,uv)*gain;}
"""
# One real R8 surface holds the Y plane followed by interleaved Cb and Cr.
# Integrating chroma at texel midpoints gives the 2 x 2 footprint a box filter.
NV12 = """
uniform sampler2D source;
out float frag;
void main(){
    vec2 xy=floor(gl_FragCoord.xy);
    vec2 size=vec2(textureSize(source,0));
    bool chroma=xy.y>=size.y;
    vec2 pt=chroma?vec2(floor(xy.x*.5),xy.y-size.y)*2.+1.:xy+.5;
    vec3 c=textureLod(source,pt/size,0.).rgb;
    float y=dot(c,vec3(.2126,.7152,.0722));
    float cb=(c.b-y)/1.8556;
    float cr=(c.r-y)/1.5748;
    float q=chroma?128.+224.*(mod(xy.x,2.)<.5?cb:cr):16.+219.*y;
    frag=(q+.68*(hash(xy)-.5))/255.;
}
"""


class Camera:
    def __init__(self, w):
        g = self.g = first_light.stage(w)
        g.add("shutter", INTEGRATE)
        g.add("yuv", NV12)
        self.sum = g.buffer(1)
        self.frame = g.ctx.framebuffer(
            [g.ctx.texture((w, g.size[1] * 3 // 2), 1, dtype="f1")]
        )

    def expose(self, at, count, exposure):
        g = self.g
        if count == 1:
            g.jitter = (0.0, 0.0)
            return first_light.scene(g, at)
        self.sum.clear()
        for i in range(count):
            dx = ((i + 0.5) / count - 0.5) * 1.8 / g.size[0]
            dy = (
                (
                    ((i * (3 if count in (4, 5, 8) else count - 1) + 0.5) % count)
                    / count
                    - 0.5
                )
                * 1.8
                / g.size[1]
            )
            g.jitter = (dx, dy)
            tex = first_light.scene(
                g, at + exposure * (i + 0.5) / count
            ).color_attachments[0]
            self.sum.use()
            tex.use(0)
            g.ctx.enable(gl.BLEND)
            g.ctx.blend_func = gl.ONE, gl.ONE
            g.draw("shutter", color=0, gain=1.0 / count)
        return self.sum

    def pack(self, t, draft=False, fps=FPS):
        fast = any(a <= t < b for a, b in FAST)
        samples = (
            1
            if draft
            else 8
            if fast
            else 5
            if (t < 8 or 22 <= t < 25 or 48 <= t < 56)
            else 4
        )
        buf = self.expose(t, samples, 0.54 / fps)
        self.frame.use()
        self.g.ctx.disable(gl.BLEND)
        buf.color_attachments[0].use(0)
        self.g.draw("yuv", source=0)
        return self.frame.read(components=1, alignment=1)


def ff(*args):
    return ["ffmpeg", "-y", "-v", "error", "-nostdin", *map(str, args)]


def render(kind):
    draft = kind == "draft"
    w, fps, fn = (1280, 30, OUT / "draft.mp4") if draft else (3840, 60, PICTURE)

    test = kind == "test"
    if test:
        fn = OUT / "test.mp4"
    camera = Camera(w)
    tmp = fn.with_suffix(".pending.mp4")
    cmd = ff(
        "-f",
        "rawvideo",
        "-pixel_format",
        "nv12",
        "-video_size",
        f"{w}x{w * 9 // 16}",
        "-framerate",
        fps,
        *BT,
        "-i",
        "pipe:0",
    )
    cmd += list(
        map(
            str,
            [
                "-an",
                "-c:v",
                "h264_nvenc",
                "-preset",
                "p5" if draft else "p6",
                "-tune",
                "hq",
                "-profile:v",
                "high",
                "-rc",
                "vbr",
                "-cq",
                18 if draft else 15,
                "-b:v",
                "7M" if draft else "66M",
                "-maxrate",
                "14M" if draft else "118M",
                "-bufsize",
                "21M" if draft else "145M",
                "-g",
                fps * 2,
                "-bf",
                3,
                "-spatial-aq",
                1,
                "-aq-strength",
                6,
                "-rc-lookahead",
                25,
                *BT,
                tmp,
            ],
        )
    )
    start = time.perf_counter()
    with sp.Popen(cmd, stdin=sp.PIPE, bufsize=16 * 1024 * 1024) as proc:
        n = fps * 60 if not test else 120
        for i in range(n):
            t = i / fps if not test else i * 0.5
            proc.stdin.write(camera.pack(t, draft, fps))
            if (i + 1) % fps == 0:
                error = camera.g.ctx.error
                if error != "GL_NO_ERROR":
                    raise RuntimeError(error)
                elapsed = time.perf_counter() - start
                print(
                    f"{i + 1:4d} / {n}     {elapsed:.1f} s   {(i + 1) / elapsed:.2f} fps",
                    flush=True,
                )
    if proc.returncode:
        raise RuntimeError(f"ffmpeg exited with {proc.returncode}")
    tmp.replace(fn)


def cover():
    camera = Camera(3840)
    buf = camera.expose(60.0, 5, 0.0)
    im = Image.frombytes("RGBA", camera.g.size, buf.read(components=4)).convert("RGB")
    im.save(COVER, quality=97, subsampling=0)
    im.resize((1408, 792), Image.Resampling.LANCZOS).save(
        OUT / "poster-preview.jpg", quality=95
    )


def mux(versions):
    for fn in versions:
        lite = fn == LITE
        tmp = fn.with_suffix(".pending.mp4")
        vid = (
            ["-c:v", "copy"]
            if fn == MASTER
            else [
                "-vf",
                ("framestep=2," if lite else "")
                + "scale=1920:1080:flags=lanczos,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709",
                "-c:v",
                "libx264",
                "-x264-params",
                "colorprim=bt709:transfer=bt709:colormatrix=bt709",
                "-pix_fmt",
                "yuv420p",
                "-profile:v",
                "high",
                "-level:v",
                "4.0" if lite else "4.2",
                "-refs",
                3,
                "-bf",
                3,
                "-preset",
                "medium",
                "-threads",
                14,
                "-crf",
                "17",
                "-maxrate",
                "8300k" if lite else "17M",
                "-bufsize",
                "12450k" if lite else "26M",
                "-g",
                60 if lite else 120,
            ]
        )
        sp.run(
            ff(
                "-i",
                PICTURE,
                "-i",
                SCORE,
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                *vid,
                *BT,
                "-c:a",
                "aac",
                "-b:a",
                "320k",
                "-ar",
                48000,
                "-movflags",
                "+faststart",
                "-metadata",
                "title=CrewVela | 破晓",
                "-metadata",
                "artist=CrewVela",
                tmp,
            ),
            check=True,
        )
        tmp.replace(fn)
        print(fn, fn.stat().st_size, flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument(
        "mode",
        choices=["picture", "draft", "cover", "score", "mux", "all", "test", "compact"],
    )
    mode = p.parse_args().mode
    if mode in ("test", "picture", "draft", "all"):
        render(mode)
    if mode in ("cover", "all"):
        cover()
    if mode in ("score", "all"):
        import soundtrack

        soundtrack.score(SCORE)
    if mode in ("mux", "all"):
        mux((MASTER, SHARE))
    if mode in ("compact", "all"):
        mux((LITE,))
