"""Check the product labels and decode, time and compare all three exports."""

import json
import re
import subprocess as sp

import numpy as np
from bots import TOOLS
from engine import OUT, ROOT
from PIL import Image, ImageDraw, ImageFont
from render import COVER, LITE, MASTER, NAME, SCORE, SHARE
from scipy.io import wavfile
from titles import AGENTS

TIMES = (
    1.98,
    5.66,
    10.95,
    15.63,
    20.31,
    23.04,
    27.31,
    30.61,
    32.34,
    33.68,
    35.78,
    38.91,
    42.74,
    47.07,
    48.86,
    50.15,
    53.89,
    58.91,
)
DECODE = ["ffmpeg", "-nostdin", "-v", "error", "-xerror"]


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def project():
    base = ROOT / "src"
    model = (base / "roundtableModel.ts").read_text(encoding="utf8")
    labels = model.split("export const ROUNDTABLE_LABELS:", 1)[1].split("};", 1)[0]
    require(
        set(AGENTS) == set(re.findall(r': "([^"]+)"', labels)) and len(AGENTS) == 9,
        "Agent lineup changed",
    )
    checks = {
        "src/components/BotWorkspaceTools.tsx": TOOLS,
        "src/components/BotGroupTasks.tsx": [
            "等待前置",
            "派发给负责人",
            "负责人",
            "耗时",
            "产物",
            "前置任务",
        ],
        "src/components/RoundtableComposer.tsx": [
            "按顺序回复",
            "并行问答",
            "不能修改工作区文件",
        ],
        "src/components/RoundtableTimeline.tsx": ["查看本轮改动"],
        "src/botReports.ts": ["已完成", "失败与异常", "待处理"],
        "README.md": ["多个 Agent，一个工作台。", "飞书群", "token-hunter/CrewVela"],
        "LICENSE": ["MIT License"],
    }
    for filename, words in checks.items():
        label = (ROOT / filename).read_text(encoding="utf8")
        for word in words:
            require(word in label, f"{word!r} missing from {filename}")
    print(
        "Confirmed nine agent families, six Bot tools, dispatch, review, digest, IM and licence.",
        flush=True,
    )


def meta(fn, w, fps):
    info = json.loads(
        sp.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                fn,
            ]
        )
    )
    video, audio = info["streams"]
    require((video["width"], video["height"]) == (w, w * 9 // 16), "resolution")
    require(
        video["codec_name"] == "h264" and video["pix_fmt"] == "yuv420p", "video codec"
    )
    require(
        video["avg_frame_rate"] == f"{fps}/1" and int(video["nb_frames"]) == 60 * fps,
        "video rate",
    )
    require(
        all(
            video[key] == "bt709"
            for key in ("color_space", "color_transfer", "color_primaries")
        ),
        "colour",
    )
    require(
        (audio["codec_name"], audio["sample_rate"], audio["channels"])
        == ("aac", "48000", 2),
        "audio codec",
    )
    for track in (video, audio, info["format"]):
        require(
            float(track["duration"]) == 60 and float(track["start_time"]) == 0,
            "timeline",
        )
    packet = json.loads(
        sp.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "packet=pts_time",
                "-of",
                "json",
                fn,
            ]
        )
    )
    timestamps = sorted(float(x["pts_time"]) for x in packet["packets"])
    require(
        len(timestamps) == 60 * fps
        and np.max(abs(timestamps - np.arange(60 * fps) / fps)) < 0.000001,
        "packet cadence",
    )


def audio_test(fn):
    rate, original = wavfile.read(SCORE)
    require(rate == 48000 and original.shape == (2880000, 2), "soundtrack")
    a = np.frombuffer(
        sp.check_output([*DECODE, "-i", fn, "-map", "0:a", "-f", "f32le", "-"]), "<f4"
    ).reshape(-1, 2)
    require(2880000 <= len(a) < 2881024, "unexpected AAC tail")
    a = a[: len(original)]
    require(
        np.isfinite(a).all() and np.max(abs(a)) < 0.99, "nonfinite audio or overload"
    )
    rms = np.mean(a.reshape(120, 24000, 2) ** 2, axis=1) ** 0.5
    require(rms.min() > 0.002 and np.min(np.std(a, axis=0)) > 0.03, "audio dropout")
    fidelity = float(np.corrcoef(a.ravel(), original.ravel())[0, 1])
    require(fidelity > 0.99, "unexpected audio or offset")
    corr = float(np.corrcoef(a.T)[0, 1])
    require(0.1 < corr < 0.995, "channel layout")
    loud = sp.run(
        [
            "ffmpeg",
            "-nostdin",
            "-hide_banner",
            "-nostats",
            "-i",
            fn,
            "-map",
            "0:a",
            "-af",
            "ebur128=peak=true:framelog=verbose",
            "-f",
            "null",
            "-",
        ],
        stderr=sp.PIPE,
        check=True,
    ).stderr.decode(errors="replace")
    lu = float(re.findall(r"I:\s+(-?[\d.]+) LUFS", loud)[-1])
    pk = float(re.findall(r"Peak:\s+(-?[\d.]+) dBFS", loud)[-1])
    require(-17 <= lu <= -12.5 and pk <= -1, "master level")
    print(
        f"{fn.name}  {lu} LUFS, {pk} dBTP, source r={fidelity:.6f}, L/R r={corr:.4f}",
        flush=True,
    )
    return a


def decode(fn, w, fps=60):
    meta(fn, w, fps)
    raw = sp.check_output(
        [
            *DECODE,
            "-i",
            fn,
            "-map",
            "0:v",
            "-vf",
            "scale=224:126:flags=area,format=gray",
            "-fps_mode",
            "passthrough",
            "-f",
            "rawvideo",
            "-",
        ]
    )
    frames = np.frombuffer(raw, np.uint8).reshape(-1, 126, 224)
    require(len(frames) == fps * 60, "decoded frame count")
    mean = frames.mean(axis=(1, 2))
    require(mean.min() > 7.0, "black frame")
    delta = np.mean(np.abs(np.diff(frames.astype("i2"), axis=0)), axis=(1, 2))
    run = round(23 * fps / 60)
    quiet = np.convolve(
        (delta < 0.079).astype(int), np.ones(run, dtype=int), mode="valid"
    )
    require(quiet.max() < run, "stalled picture at frame " + str(quiet.argmax()))
    cuts = np.flatnonzero(abs(np.diff(mean)) > 47)
    print(
        f"{fn.name}  decoded {len(frames)} frames, range {mean.min():.1f} to {mean.max():.1f}. Large cuts at {cuts / fps}",
        flush=True,
    )
    return frames, audio_test(fn)


def contact():
    # Select actual decoded images, keeping their original, unshifted frame numbers.
    ids = [round(s * 60) for s in TIMES]
    w, h = 576, 324
    cond = "+".join(f"eq(n,{i})" for i in ids)
    raw = sp.check_output(
        [
            *DECODE,
            "-i",
            SHARE,
            "-map",
            "0:v",
            "-vf",
            f"select='{cond}',scale={w}:{h}:flags=lanczos,format=rgb24",
            "-fps_mode",
            "passthrough",
            "-f",
            "rawvideo",
            "-",
        ]
    )
    pics = np.frombuffer(raw, np.uint8).reshape(len(ids), h, w, 3)
    sheet = Image.new("RGB", (3 * w + 4 * 18, 6 * (h + 48) + 113), "#10151e")
    d = ImageDraw.Draw(sheet)

    def font(size, style="arialbd.ttf"):
        return ImageFont.truetype(style, size)

    d.text((17, 16), "CrewVela", font=font(50), fill="#ffede1")
    d.text((267, 28), "FIRST LIGHT", font=font(30), fill="#ff903e")
    d.text(
        (sheet.width - 18, 32),
        "60 s     /     4K     /     60 fps",
        font=font(24, "arial.ttf"),
        anchor="ra",
        fill="#ced4de",
    )
    for i, img in enumerate(pics):
        x = 18 + (i % 3) * (w + 18)
        y = 92 + (i // 3) * (h + 48)
        sheet.paste(Image.fromarray(img), (x, y))
        mark = f"00:{ids[i] // 60:02d}:{ids[i] % 60:02d}"
        d.text((x, y + h + 9), mark, font=font(19), fill="#ffb271")
    sheet.save(OUT / (NAME + "-frames.jpg"), quality=94, subsampling=0)


if __name__ == "__main__":
    project()
    with Image.open(COVER) as img:
        require(img.size == (3840, 2160), "cover size")
        img.verify()
    fm, am = decode(MASTER, 3840)
    fs, au = decode(SHARE, 1920)
    require(np.array_equal(am, au), "different audio")
    diff = np.mean(abs(fm.astype("i2") - fs.astype("i2")), axis=(1, 2))
    print("Maximum mean frame difference", round(diff.max(), 4))
    require(diff.max() < 4.0, "editions diverged")
    fl, al = decode(LITE, 1920, 30)
    require(np.array_equal(am, al), "different audio on compact cut")
    # Compare the same 1,800 exposures in the compact cut and the master.
    delta = np.mean(abs(fl.astype("i2") - fm[::2].astype("i2")), axis=(1, 2))
    print(
        "Compact picture mean and 99th percentile error",
        delta.mean(),
        np.percentile(delta, 99),
    )
    require(
        delta.mean() < 2 and np.percentile(delta, 99) < 7, "compact cut out of sync"
    )
    contact()
    print("Verified all three exports.")
