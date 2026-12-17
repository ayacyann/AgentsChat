"""Fresh decode of each distribution file, cadence and cue-point validation."""

import json
import re
import subprocess as sp

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from render import AUDIO, CLEAN, COMPACT, MASTER, REEL, SHARE
from scipy.io import wavfile
from timing import BEAT, DURATION, HITS, NAME, OUT, RATE, SCRATCH

DECODE = ["ffmpeg", "-nostdin", "-v", "error", "-xerror"]
STAMPS = (
    1.56,
    4.72,
    8.62,
    10.87,
    13.573,
    15.07,
    18.349,
    20.087,
    23.47,
    25.392,
    27.73,
    30.27,
    32.14,
    33.868,
    37.203,
    40.356,
    42.636,
    44.37,
    45.836,
    47.605,
    51.737,
    53.49,
    55.153,
    58.621,
)


def check(cond, what):
    if not cond:
        raise AssertionError(what)


def inspect(fn, w, fps):
    data = json.loads(
        sp.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_streams",
                "-show_format",
                "-of",
                "json",
                fn,
            ]
        )
    )
    check(len(data["streams"]) == 2, "expected one image and one sound stream")
    v, a = data["streams"]
    check(
        (v["width"], v["height"]) == (w, w * 9 // 16), "unexpected picture dimensions"
    )
    check(
        (
            v["codec_name"],
            v["pix_fmt"],
            a["codec_name"],
            a["sample_rate"],
            a["channels"],
        )
        == ("h264", "yuv420p", "aac", "48000", 2),
        "stream format",
    )
    for t in (v, a, data["format"]):
        check(
            float(t["duration"]) == 60 and float(t["start_time"]) == 0,
            "duration or start",
        )
    check(
        all(
            v[x] == "bt709"
            for x in ["color_transfer", "color_primaries", "color_space"]
        ),
        "BT.709",
    )
    check(v["color_range"] == "tv", "range")
    check(
        v["avg_frame_rate"] == f"{fps}/1" and int(v["nb_frames"]) == DURATION * fps,
        "frame rate",
    )
    for stream in ("v", "a"):
        packets = json.loads(
            sp.check_output(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-select_streams",
                    stream + ":0",
                    "-show_entries",
                    "packet=pts_time,dts_time,duration_time",
                    "-of",
                    "json",
                    fn,
                ]
            )
        )["packets"]
        pts = np.sort([float(p["pts_time"]) for p in packets])
        dts = np.array([float(p["dts_time"]) for p in packets])
        check((np.diff(dts) > 0.0).all(), "DTS went backwards or repeated")
        if stream == "v":
            check(
                len(pts) == DURATION * fps
                and np.max(abs(pts - np.arange(60 * fps) / fps)) < 1.0e-6,
                "picture timestamp",
            )
        else:
            check(
                np.max(abs(np.diff(pts) - 1024.0 / RATE)) < 1.2e-6, "sound packet gap"
            )
            check(
                abs(pts[-1] + float(packets[-1]["duration_time"]) - 60.0) < 1e-5,
                "last sample position",
            )
    return round(fn.stat().st_size / 1.0e6, 2)


def loudness(file):
    r = sp.run(
        [
            "ffmpeg",
            "-nostdin",
            "-hide_banner",
            "-nostats",
            "-i",
            file,
            "-map",
            "0:a:0",
            "-af",
            "ebur128=peak=true:framelog=verbose",
            "-f",
            "null",
            "-",
        ],
        stderr=sp.PIPE,
        check=True,
    )
    data = r.stderr.decode("utf8", "replace")
    return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", data)[-1]), float(
        re.findall(r"Peak:\s+(-?[\d.]+) dBFS", data)[-1]
    )


def check_sound(fn):
    rate, y = wavfile.read(AUDIO)
    check(rate == RATE and y.shape == (RATE * 60, 2), "master wave")
    stereo = np.frombuffer(
        sp.check_output([*DECODE, "-i", fn, "-map", "0:a:0", "-f", "f32le", "-"]), "<f4"
    ).reshape(-1, 2)
    check(len(y) <= len(stereo) < len(y) + 1024, "AAC trailing padding")
    a = stereo[: len(y)]
    check(np.isfinite(a).all() and np.max(abs(a)) < 0.996, "NaN or overload")
    halfsec = np.mean(a.reshape(120, 24000, 2) ** 2, axis=1) ** 0.5
    # Leave the scored rest at 111-113 beats intact.
    check(halfsec.min() > 0.001, "dropout")
    ref = float(np.corrcoef(a.ravel(), y.ravel())[0, 1])
    lr = float(np.corrcoef(a.T)[0, 1])
    check(ref > 0.99 and 0.35 < lr < 0.96, "audio offset or channel fault")
    lu, tp = loudness(fn)
    check(-18.4 < lu < -13.0 and tp <= -1.0, "mix headroom")
    events = json.loads((SCRATCH / "sounds.json").read_text("utf8"))
    for name in ["space", "echo", "one"]:
        found = [t for key, _, t in events if key == name]
        check(
            len(found) == 1 and abs(found[0] - HITS[name] * BEAT) < 0.00001,
            "incorrect diegetic cue",
        )
        index = round(found[0] * RATE)
        check(
            np.max(abs(a[index : index + int(0.08 * RATE)])) > 0.145, "missing downbeat"
        )
    return a, {
        "integrated_LUFS": lu,
        "true_peak_dBTP": tp,
        "correlation_to_mix": round(ref, 6),
        "stereo_correlation": round(lr, 5),
    }


def check_picture(fn, w, fps):
    mb = inspect(fn, w, fps)
    buf = sp.check_output(
        [
            *DECODE,
            "-i",
            fn,
            "-map",
            "0:v:0",
            "-vf",
            "scale=256:144:flags=area,format=gray",
            "-fps_mode",
            "passthrough",
            "-f",
            "rawvideo",
            "-",
        ]
    )
    frames = np.frombuffer(buf, np.uint8).reshape(-1, 144, 256)
    check(len(frames) == fps * 60, "decoded frame count")
    luma = frames.mean(axis=(1, 2))
    check(np.min(luma) > 9 and np.max(luma) < 248, "empty picture")
    contrast = frames.std(axis=(1, 2))
    check(np.min(contrast) > 6.0, "flat frame")
    differences = np.abs(np.diff(frames.astype("i2"), axis=0))
    motion = differences.mean(axis=(1, 2))
    peaks = differences.max(axis=(1, 2))
    calm = (motion < 0.022) & (peaks < 9)
    span = np.diff(np.r_[0, calm.astype(int), 0])
    quiet = np.where(span == -1)[0] - np.where(span == 1)[0]
    quiet_frames = max(quiet, default=0)
    check(quiet_frames < 0.65 * fps, f"motion stopped for {quiet_frames} frames")
    report = {
        "width": w,
        "height": w * 9 // 16,
        "fps": fps,
        "frames": len(frames),
        "duration_s": 60,
        "MB": mb,
        "mean_luma_range": [round(float(v), 1) for v in (luma.min(), luma.max())],
        "longest_quiet_frames": int(quiet_frames),
        "max_luma_jump": round(float(np.max(abs(np.diff(luma)))), 3),
    }
    return frames, report


def compare(a, b):
    d = np.abs(a.astype("i2") - b.astype("i2")).mean(axis=(1, 2))
    check(d.mean() < 2.0 and d.max() < 5.0, f"picture mismatch {d.mean()} / {d.max()}")
    return [round(float(x), 4) for x in (d.mean(), d.max())]


def framesheet():
    ids = [round(x * 60) for x in STAMPS]
    expr = "+".join(f"eq(n,{i})" for i in ids)
    w, h = 576, 324
    raw = sp.check_output(
        [
            *DECODE,
            "-i",
            SHARE,
            "-map",
            "0:v:0",
            "-vf",
            f"select='{expr}',scale={w}:{h}:flags=lanczos,format=rgb24",
            "-fps_mode",
            "passthrough",
            "-f",
            "rawvideo",
            "-",
        ]
    )
    pictures = np.frombuffer(raw, np.uint8).reshape(len(ids), h, w, 3)
    bg = "#f4f1ea"
    sheet = Image.new("RGB", (4 * w + 5 * 22, 6 * (h + 63) + 146), bg)
    draw = ImageDraw.Draw(sheet)

    def f(n):
        return ImageFont.truetype("arialbd.ttf", n)

    draw.text((25, 21), "Crew", fill="#1b1a24", font=f(72))
    draw.text((197, 21), "Vela", fill="#6745ee", font=f(72))
    draw.text(
        (sheet.width - 25, 56),
        "IN SYNC      /      128 BPM      /      60 SEC",
        font=f(31),
        fill="#211f2c",
        anchor="ra",
    )
    for j, pic in enumerate(pictures):
        x = 22 + (w + 22) * (j % 4)
        y = 140 + (h + 63) * (j // 4)
        sheet.paste(Image.fromarray(pic), (x, y))
        draw.text((x, y + h + 10), f"{j + 1:02}", font=f(25), fill="#6745ee")
        draw.text(
            (x + w, y + h + 10),
            f"00:{ids[j] // 60:02d}:{ids[j] % 60:02d}",
            font=f(23),
            fill="#292534",
            anchor="ra",
        )
    sheet.save(REEL, quality=94, subsampling=0)


def verify():
    result = {}
    for fn, w, fps in [(MASTER, 3840, 60), (SHARE, 1920, 60), (COMPACT, 1920, 30)]:
        print("Decoding", fn.name, flush=True)
        audio, sound = check_sound(fn)
        frames, stats = check_picture(fn, w, fps)
        report = {**stats, **sound}
        if fn == MASTER:
            music = audio
            master = frames
        else:
            check(np.array_equal(music, audio), "audio streams differ")
            report["MAE_mean_max"] = compare(master[:: 60 // fps], frames)
        result[fn.name] = report
        print(report, flush=True)
    check(loudness(CLEAN)[1] <= -1.0, "instrumental peak")
    for kind in ("studio", "concert"):
        with Image.open(OUT / f"{NAME}-poster-{kind}.jpg") as im:
            check(im.size == (3840, 2160), "poster dimensions")
            im.verify()
    framesheet()
    (SCRATCH / "checks.json").write_text(json.dumps(result, indent=2), "utf8")
    print("All three exports verified.")


if __name__ == "__main__":
    verify()
