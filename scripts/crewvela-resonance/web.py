"""Optional extra encode at about the size of the existing homepage trailer."""

import argparse
import json
import subprocess as sp
from tempfile import TemporaryDirectory

import numpy as np
from render import AUDIO, BT, MASTER, ff
from timing import NAME, OUT, SCRATCH
from verify import check, check_picture, check_sound, compare

WEB = OUT / f"{NAME}-web.mp4"
DOWNSCALE = "framestep=2,scale=1920:1080:flags=lanczos,format=yuv420p"


def transcode(filename):
    # Rebuild from the 4K frame sequence and PCM. No second AAC generation.
    with TemporaryDirectory(prefix="homepage-", dir=SCRATCH) as folder:
        for n in (1, 2):
            cmd = ff(
                "-i",
                MASTER,
                "-i",
                AUDIO,
                "-map",
                "0:v:0",
                "-vf",
                DOWNSCALE,
                "-c:v",
                "libx264",
                "-preset",
                "slow",
                "-profile:v",
                "high",
                "-level:v",
                "4.1",
                "-x264-params",
                "aq-mode=3:aq-strength=0.86:colorprim=bt709:transfer=bt709:colormatrix=bt709",
                "-threads",
                10,
                "-refs",
                4,
                "-bf",
                3,
                "-g",
                90,
                "-b:v",
                "1098k",
                "-maxrate",
                "3200k",
                "-bufsize",
                "5400k",
                *BT,
                "-pass",
                n,
                "-passlogfile",
                "web",
            )
            if n == 1:
                cmd += ["-an", "-f", "null", "-"]
            else:
                cmd += [
                    "-map",
                    "1:a:0",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "192k",
                    "-ar",
                    "48000",
                    "-metadata",
                    "title=CrewVela | 合拍",
                    "-metadata",
                    "artist=CrewVela",
                    "-movflags",
                    "+faststart",
                    str(filename),
                ]
            print("Web pass", n, flush=True)
            sp.run(cmd, cwd=folder, check=True)


def quality(filename):
    # Compare the file against the very same downsampled master presented to x264.
    scoring = f"[1:v]{DOWNSCALE},setpts=PTS-STARTPTS[ref];[0:v]setpts=PTS-STARTPTS[web];[web][ref]libvmaf=n_threads=8:log_fmt=json:log_path=web-quality.json"
    sp.run(
        ff(
            "-i",
            filename,
            "-i",
            MASTER,
            "-filter_complex",
            scoring,
            "-an",
            "-f",
            "null",
            "-",
        ),
        cwd=SCRATCH,
        check=True,
    )
    frames = json.loads((SCRATCH / "web-quality.json").read_text("utf8"))["frames"]
    v = np.array([x["metrics"]["vmaf"] for x in frames])
    check(len(v) == 1800, "Incomplete perceptual comparison")
    print(
        "VMAF",
        np.round(np.percentile(v, [0, 5, 50, 95, 100]), 2),
        "mean",
        v.mean(),
        flush=True,
    )
    check(v.mean() > 87 and np.percentile(v, 5) > 75, "Inspect web quality")
    return {
        "mean_VMAF": round(float(v.mean()), 2),
        "fifth_percentile_VMAF": round(float(np.percentile(v, 5)), 2),
    }


def export(score):
    dst = WEB.with_suffix(".pending.mp4")
    transcode(dst)
    check(dst.stat().st_size < 10_000_000, "Homepage file exceeds ten MB")
    _, sound = check_sound(dst)
    images, stats = check_picture(dst, 1920, 30)
    master, _ = check_picture(MASTER, 3840, 60)
    result = {**stats, **sound, "MAE_mean_max": compare(master[::2], images)}
    if score:
        result.update(quality(dst))
    print(result, flush=True)
    dst.replace(WEB)
    (SCRATCH / "web.json").write_text(json.dumps(result, indent=2), "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--vmaf",
        action="store_true",
        help="Measure all 1,800 frames with an FFmpeg build that includes libvmaf",
    )
    export(parser.parse_args().vmaf)
