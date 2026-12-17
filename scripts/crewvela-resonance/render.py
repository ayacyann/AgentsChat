"""Render frame-locked NV12, mux 48 kHz stereo, preserve exact cadence for every export."""

import argparse
import subprocess as sp
import time

from film import WIPE, Movie
from PIL import Image
from timing import BEAT, NAME, OUT, SCRATCH

AUDIO = SCRATCH / "mix.wav"
MASTER = OUT / (NAME + "-4K60.mp4")
SHARE = OUT / (NAME + "-1080p60.mp4")
COMPACT = OUT / (NAME + "-1080p30.mp4")
STILL = OUT / (NAME + "-poster.jpg")
REEL = OUT / (NAME + "-frames.jpg")
CLEAN = OUT / (NAME + "-music.wav")
DRAFT = SCRATCH / "review.mp4"
# Format once on the GPU to avoid a gigabyte/second CPU colour-conversion bottleneck.
YUV = """
uniform sampler2D shot;
out float sampleByte;
void main(){
    vec2 pix=floor(gl_FragCoord.xy);
    vec2 size=vec2(textureSize(shot,0));
    bool chroma=pix.y>=size.y;
    vec2 pt=chroma?vec2(floor(pix.x*.5),pix.y-size.y)*2.+1.:pix+.5;
    vec3 c=textureLod(shot,pt/size,0.).rgb;
    float y=dot(c,vec3(.2126,.7152,.0722));
    float cb=(c.b-y)/1.8556;
    float cr=(c.r-y)/1.5748;
    float q=chroma?128.+224.*(mod(pix.x,2.)<.5?cb:cr):16.+219.*y;
    sampleByte=(q+.691*(hash(pix)-.5))/255.;
}
"""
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
AUDIO_ARGS = [
    "-c:a",
    "aac",
    "-b:a",
    "320k",
    "-ar",
    48000,
    "-movflags",
    "+faststart",
    "-metadata",
    "title=CrewVela | 合拍",
    "-metadata",
    "artist=CrewVela",
]
FAST = [
    (0.57, 1.94),
    (4.76, 8.7),
    (10.87, 16.76),
    (19.03, 22.53),
    (24.0, 25.84),
    (27.13, 30.18),
    (32.51, 37.23),
    (39.37, 42.18),
    (47.0, 48.96),
    (50.81, 54.03),
    (55.0, 57.1),
    (60.0, 61.74),
    (65.599, 67.42),
    (68.42, 70.47),
    (72.37, 74.69),
    (76.55, 78.67),
    (80.0, 84.76),
    (86.82, 88.83),
    (91.337, 94.3),
    (95.58, 97.39),
    (98.739, 100.48),
    (103.57, 106.17),
    (108.53, 109.79),
    (110.69, 120.89),
]


class Camera:
    def __init__(self, w):
        self.m = Movie(w)
        g = self.m.g
        g.register("nv12", YUV)
        self.frame = g.ctx.framebuffer(
            [g.ctx.texture((w, g.size[1] * 3 // 2), 1, dtype="f1")]
        )

    def pack(self, b, quality=1, fps=60):
        g = self.m.g
        fast = any(a <= b < t for a, t in FAST)
        cross = any(abs(x - b) < d / 2 for x, (_, d, _) in WIPE.items())
        n = (
            1
            if quality == 0
            else (4 if fast or cross else 2)
            if quality == 1
            else (12 if cross else 8 if fast else 5 if b < 20 or b > 112 else 4)
        )
        length = (0.56 if fast or cross else 0.45) / fps / BEAT
        fb = self.m.shoot(b, n, length)
        self.frame.use()
        fb.color_attachments[0].use(0)
        g.draw("nv12", shot=0)
        return self.frame.read(components=1, alignment=1)


def ff(*args):
    return ["ffmpeg", "-v", "error", "-y", "-nostdin", *map(str, args)]


def render(mode, lo=0.0, hi=60.0, out=None):
    high = mode == "master"
    w = 3840 if high else 1280
    fps = 60 if high or mode == "proof" else 30
    q = {"master": 2, "proof": 1, "draft": 0}[mode]
    file = out or (MASTER if high else DRAFT)
    if not (0 <= lo < hi <= 60):
        raise ValueError((lo, hi))
    temp = file.with_suffix(".pending.mp4")
    src = [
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
    ]
    enc = [
        "-c:v",
        "h264_nvenc",
        "-preset",
        "p6" if high else "p4",
        "-tune",
        "hq",
        "-profile:v",
        "high",
        "-rc",
        "vbr",
        "-cq",
        16 if high else 18,
        "-b:v",
        "51M" if high else "11M",
        "-maxrate",
        "92M" if high else "21M",
        "-bufsize",
        "138M" if high else "26M",
        "-g",
        fps * 2,
        "-bf",
        3,
        "-spatial-aq",
        1,
        "-aq-strength",
        5,
        "-rc-lookahead",
        24,
    ]
    cmd = ff(
        *src,
        "-ss",
        lo,
        "-t",
        hi - lo,
        "-i",
        AUDIO,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        *enc,
        *BT,
        *AUDIO_ARGS,
        temp,
    )
    c = Camera(w)
    t0 = time.perf_counter()
    with sp.Popen(cmd, stdin=sp.PIPE, bufsize=10 * 1024 * 1024) as p:
        frames = round((hi - lo) * fps)
        for j in range(frames):
            t = lo + j / fps
            p.stdin.write(c.pack(t / BEAT, q, fps))
            if (j + 1) % fps == 0 or j == frames - 1:
                g = c.m.g
                if (err := g.ctx.error) != "GL_NO_ERROR":
                    raise RuntimeError(f"{err} at {t}")
                elapsed = time.perf_counter() - t0
                print(
                    f"{j + 1:4} / {frames}   {elapsed:.2f} s    {(j + 1) / elapsed:.1f} fps   {g.atlas.page + 1} pages",
                    flush=True,
                )
    if p.returncode:
        raise RuntimeError(f"FFmpeg exited with {p.returncode}")
    temp.replace(file)
    print(file, file.stat().st_size, flush=True)
    return c


def downscale(master=MASTER, share=SHARE, compact=COMPACT):
    for fps, file in [(60, share), (30, compact)]:
        if not file:
            continue
        filters = (
            ("framestep=2," if fps == 30 else "")
            + "scale=1920:1080:flags=lanczos,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709"
        )
        temp = file.with_suffix(".pending.mp4")
        sp.run(
            ff(
                "-i",
                master,
                "-map",
                "0:v:0",
                "-map",
                "0:a:0",
                "-vf",
                filters,
                "-c:v",
                "libx264",
                "-x264-params",
                "colorprim=bt709:transfer=bt709:colormatrix=bt709",
                "-pix_fmt",
                "yuv420p",
                "-profile:v",
                "high",
                "-level:v",
                "4.2" if fps == 60 else "4.0",
                "-refs",
                3,
                "-bf",
                3,
                "-preset",
                "medium",
                "-g",
                fps * 2,
                "-crf",
                16.15 if fps == 60 else 17.53,
                "-maxrate",
                "17M" if fps == 60 else "8M",
                "-bufsize",
                "27M" if fps == 60 else "12M",
                "-threads",
                14,
                *BT,
                "-c:a",
                "copy",
                "-movflags",
                "+faststart",
                temp,
            ),
            check=True,
        )
        temp.replace(file)
        print(file, file.stat().st_size, flush=True)


def still(m, t, n=8, fn=None):
    fb = m.shoot(t / BEAT, n, 0.0, fn)
    return Image.frombytes("RGBA", fb.size, fb.read(components=4)).convert("RGB")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument(
        "mode",
        choices=(
            "master",
            "proof",
            "draft",
            "all",
            "share",
            "music",
            "poster",
            "still",
        ),
    )
    p.add_argument("--lo", type=float, default=0.0)
    p.add_argument("--hi", type=float, default=60.0)
    p.add_argument("--times", type=float, nargs="+")
    p.add_argument("--width", type=int, default=1920)
    a = p.parse_args()
    if a.mode in ("music", "all"):
        from beat import compose

        compose()
        compose(False)
    if a.mode in ("master", "proof", "draft", "all"):
        dst = (
            None
            if a.lo == 0 and a.hi == 60
            else SCRATCH / f"clip-{a.lo:.2f}-{a.hi:.2f}.mp4"
        )
        render("master" if a.mode == "all" else a.mode, a.lo, a.hi, dst)
    if a.mode in ("share", "all"):
        downscale()
    if a.mode in ("poster", "all"):
        from poster import make

        make()
    if a.mode == "still":
        m = Movie(a.width)
        for t in a.times or [1.45, 4.63, 22.47, 52.87]:
            still(m, t).save(SCRATCH / f"still-{t:06.3f}.png")
