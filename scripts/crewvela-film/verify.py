"""Run against both final MP4 files, not the pre-encode frame buffers."""

import json
import re
import subprocess as sp

import numpy as np
from keys import NAMES
from PIL import Image
from render import MP4, NAME, SHARE
from stage import HERE, OUT

FF = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-xerror", "-nostdin"]


def check(test, message):
    if not test:
        raise ValueError(message)


def check_project():
    # The film depicts the nine available families at cc84c0f.
    src = HERE.parents[1] / "src"
    model = (src / "roundtableModel.ts").read_text(encoding="utf8")
    labels = model.split("export const ROUNDTABLE_LABELS:", 1)[1].split("};", 1)[0]
    check(
        set(re.findall(r': "([^"]+)"', labels)) == set(NAMES),
        "Recheck runtime engraving labels",
    )
    composer = (src / "components" / "RoundtableComposer.tsx").read_text(
        encoding="utf8"
    )
    for word in ("并行问答", "按顺序回复", "回复成员"):
        check(word in composer, f"Recheck composer wording: {word}")


def check_copy():
    visual = [
        "film",
        "mascot",
        "desk",
        "crew",
        "stage",
        "chorus",
        "keys",
        "thread",
        "rig",
    ]
    src = "\n".join((HERE / (m + ".py")).read_text("utf8") for m in visual)
    check("已开源" in src and "MIT" in src, "Open-source lockup missing")
    for word in ("github", "http://", "https://", "明早", "明天", "09:00", "上线"):
        check(word not in src.lower(), f"Unexpected copy in animation: {word}")


def palette(file):
    # Compare unobstructed areas with the supplied reference in display RGB.
    swatches = [
        (20, 28, "f5f3ef"),
        (138, 85, "f6f4f0"),
        (332, 85, "f4f2ee"),
        (857, 85, "e6e0d4"),
        (857, 275, "e3ddd1"),
        (518, 396, "f0ece4"),
        (20, 445, "f3f1ed"),
        (724, 477, "e6e0d4"),
    ]
    raw = sp.check_output(
        FF
        + [
            "-ss",
            "3.82",
            "-i",
            file,
            "-frames:v",
            "1",
            "-vf",
            "scale=880:495:flags=area:in_color_matrix=bt709",
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
            "pipe:1",
        ]
    )
    array = np.frombuffer(raw, "u1").reshape(495, 880, 3)
    err = []
    for x, y, c in swatches:
        err.extend(
            abs(
                array[y - 3 : y + 4, x - 3 : x + 4].mean(axis=(0, 1))
                - list(bytes.fromhex(c))
            )
        )
    print(
        "Background mean / max RGB error:",
        round(np.mean(err), 2),
        round(max(err), 2),
        flush=True,
    )
    check(max(err) <= 6.0, "Background swatch outside tolerance")


def check_streams(file, width):
    p = json.loads(
        sp.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_streams",
                "-show_format",
                "-of",
                "json",
                file,
            ]
        )
    )
    check(
        "github" not in str(p["format"]["tags"]).lower(), "Unexpected URL in metadata"
    )
    video, audio = p["streams"]
    for s in (video, audio):
        check(
            float(s["duration"]) == 60 and float(s["start_time"]) == 0,
            "A/V duration or offset",
        )
    check(video["width"] == width and video["height"] == width * 9 // 16, "Frame size")
    check(
        video["codec_name"] == "h264" and video["color_space"] == "bt709",
        "Video format",
    )
    check(
        video["avg_frame_rate"] == "60/1" and video["nb_frames"] == "3600",
        "Frame rate or count",
    )
    check(
        audio["codec_name"] == "aac"
        and audio["sample_rate"] == "48000"
        and audio["channels"] == 2,
        "Audio format",
    )


def check_video(file):
    cmd = FF + [
        "-i",
        file,
        "-an",
        "-vf",
        "scale=192:108:flags=area",
        "-pix_fmt",
        "gray",
        "-fps_mode",
        "passthrough",
        "-f",
        "rawvideo",
        "pipe:1",
    ]
    frames = np.frombuffer(sp.check_output(cmd), np.uint8).reshape(-1, 192 * 108)
    check(len(frames) == 3600, "Decoded frame count")
    energy = frames.mean(axis=1)
    check(energy.min() > 3.0, "Black frame found")
    changes = np.abs(frames[1:].astype("i2") - frames[:-1]).mean(axis=1)
    print(
        "Largest inter-frame luma shift",
        round(changes.max(), 2),
        "at",
        round(changes.argmax() / 60, 3),
    )
    moving = np.flatnonzero(changes > 0.04)
    longest = np.diff(np.r_[0, moving, 3599]).max()
    check(longest < 30, "Half-second freeze found")
    print(
        file.name,
        len(frames),
        "frames, minimum luma",
        round(energy.min(), 1),
        "longest near-static period",
        longest,
        "frames",
        flush=True,
    )
    return frames


def check_audio(file):
    audio = np.frombuffer(
        sp.check_output(FF + ["-i", file, "-vn", "-f", "f32le", "pipe:1"]), "<f4"
    )
    check(len(audio) >= 60 * 48000 * 2, "Audio too short")
    audio = audio[: 60 * 48000 * 2].reshape(60, 48000, 2)
    check(
        np.isfinite(audio).all() and np.max(abs(audio)) < 1.0,
        "Invalid or clipped audio",
    )
    check((np.sqrt((audio**2).mean(axis=1)) > 0.001).all(), "Silent channel or dropout")
    print("Peak", round(20 * np.log10(abs(audio).max()), 2), "dBFS", flush=True)
    return audio[:, ::4, :].ravel()


def contact_sheet():
    times = (
        0.52,
        3.71,
        6.1,
        9.26,
        13.65,
        16.71,
        21.18,
        24.79,
        27.61,
        30.69,
        35.1,
        36.72,
        42.01,
        46.33,
        49.73,
        53.94,
        57.91,
        59.86,
    )
    query = "+".join(f"eq(n,{round(t * 60)})" for t in times)
    raw = sp.check_output(
        FF
        + [
            "-i",
            SHARE,
            "-an",
            "-vf",
            f"select='{query}',scale=480:270:flags=lanczos",
            "-pix_fmt",
            "rgb24",
            "-fps_mode",
            "passthrough",
            "-f",
            "rawvideo",
            "pipe:1",
        ]
    )
    frames = np.frombuffer(raw, "u1").reshape(len(times), 270, 480, 3)
    sheet = Image.new("RGB", (3 * 484 + 4, 6 * 274 + 4), "#ede9df")
    for i, frame in enumerate(frames):
        sheet.paste(Image.fromarray(frame), ((i % 3) * 484 + 4, i // 3 * 274 + 4))
    sheet.save(OUT / (NAME + "-frames.jpg"), quality=95, subsampling=0)


if __name__ == "__main__":
    check_project()
    check_copy()
    palette(MP4)
    palette(SHARE)
    check_streams(MP4, 3840)
    check_streams(SHARE, 1920)
    a, b = check_video(MP4), check_video(SHARE)
    difference = np.abs(a.astype("i2") - b).mean(axis=1)
    print("Largest frame-average luma difference", round(difference.max(), 2))
    check(difference.max() < 8, "Check master / web output match")
    corr = np.corrcoef(check_audio(MP4), check_audio(SHARE))[0, 1]
    print("Audio correlation", round(corr, 6))
    check(corr > 0.992, "Audio mismatch")
    contact_sheet()
    print("All checks passed.")
