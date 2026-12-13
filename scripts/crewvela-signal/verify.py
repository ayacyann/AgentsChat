"""Spot-check feature labels, then fully decode and compare the distribution files."""

import argparse
import json
import re
import struct
import subprocess as sp
from unittest.mock import patch

import cast
import glass
import numpy as np
import stage
from cast import NAMES, OLD_CASE, THIRD_PARTY, check_text, seat
from guide import CUES, stamp
from PIL import Image
from render import LITE, MP4, NAME, PUBLIC_MASTER, PUBLIC_SHARE, SHARE, Camera
from stage import HERE, OUT

DECODE = ["ffmpeg", "-v", "error", "-nostdin", "-xerror"]
FORBIDDEN = re.compile(
    r"(?:\bhttps?://|\bwww\.|github[.。]com|明早|明天|九点|09:00|即将开源|即将上线)",
    re.IGNORECASE,
)
MOMENTS = (
    1.92,
    5.91,
    8.69,
    11.79,
    14.36,
    16.84,
    18.59,
    20.35,
    22.91,
    25.02,
    28.87,
    30.68,
    34.58,
    38.96,
    42.16,
    45.67,
    49.76,
    51.48,
    53.41,
    58.81,
)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def project():
    root = HERE.parents[1]
    model = (root / "src" / "roundtableModel.ts").read_text("utf8")
    runtime_block = model.split("export const ROUNDTABLE_LABELS:", 1)[1].split("};", 1)[
        0
    ]
    require(
        set(re.findall(r': "([^"]+)"', runtime_block)) == set(NAMES)
        and len(NAMES) == 9,
        "Recheck the agent lineup",
    )
    labels = {
        "LICENSE": ["MIT License"],
        "src/roundtableText.ts": [
            "自动召回",
            "在侧聊中追问",
            "分支到新聊天",
            "带回主聊",
        ],
        "src/components/TerminalHandoffDialog.tsx": [
            "工作交接",
            "确认交接",
            "已接回",
            "已提交到接手终端",
        ],
        "src/components/ProjectHandoffPanel.tsx": [
            "接手项目",
            "当前约定",
            "验证记录",
            "带入草稿",
        ],
        "src/components/ProjectMemoryDialog.tsx": ["启用记忆", "查看来源"],
        "src/components/RoundtableComposer.tsx": ["并行问答", "按顺序回复", "回复成员"],
        "src/components/RoundtableTimeline.tsx": ["查看本轮改动"],
        "src/components/SkillCenterPanel.tsx": ["skill_center_deploy_batch", "分发"],
        "src/components/RoundtableMcpPanel.tsx": ["分配的 Agent"],
        "src/components/BotsWorkspace.tsx": ["按顺序回复"],
        "src/components/BotConversationCards.tsx": [
            "执行者",
            "结果发到",
            "有变化才反馈",
            "创建定时任务",
        ],
        "src-tauri/src/session_mcp.rs": ["message_status", '"send"'],
        "docs/user-guide.md": ["飞书", "Vercel", "LibTV", "工作交接"],
    }
    for file, words in labels.items():
        source = (root / file).read_text("utf-8")
        for word in words:
            require(word in source, f"{file} no longer includes {word}")
    modules = [
        "cast",
        "guide",
        "arrival",
        "archive",
        "relay",
        "roundtable",
        "catalogue",
        "crew",
        "instruments",
        "gallery",
        "glass",
        "film",
        "render",
    ]
    source = "\n".join((HERE / f"{m}.py").read_text("utf8") for m in modules)
    require(
        FORBIDDEN.search(source) is None, "Old copy or a URL may appear in the film"
    )
    require(
        not re.search(r"\b(?:logo|emblem|insignia)\s*\(", source, re.IGNORECASE),
        "Legacy graphic renderer present",
    )
    require(
        [seat(n) for n in NAMES] == [f"{i:02d}" for i in range(1, 10)],
        "Seat identity mismatch",
    )
    for text in (
        "天狼星".encode().decode("latin1"),
        chr(0xFFFD),
        "旧版编码故障",
        "文件头",
        "EF BB BF",
    ):
        try:
            check_text(text)
        except ValueError:
            continue
        raise ValueError("Unexpected demo text accepted")
    for name in [*NAMES, "飞书", "Context7", "Vercel", "LibTV"]:
        try:
            check_text(name, public=True)
        except ValueError:
            continue
        raise ValueError("External name accepted by public cut")
    for name in ("天狼星", "织女星", "金星", "001", "002", "003"):
        check_text(name, public=True)
    for word in (
        "终端分屏",
        "跨会话通信",
        "工作交接",
        "项目记忆",
        "只读并行问答",
        "分支与侧聊",
        "按顺序回复",
        "表格预览",
        "Skills",
        "MCP",
        "批量部署",
        "服务分配",
        "Bots",
        "连接器",
        "定时巡检",
        "在飞书群里",
        "在项目群里",
        "星表使用三位编号",
        "不足三位，左侧补零",
        "MIT",
        "已开源",
    ):
        require(word in source, f"Check visual coverage of {word}")
    print(
        "Checked the cast, feature anchors, product labels and the release lockup.",
        flush=True,
    )


def media(file, width, fps=60):
    info = json.loads(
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
    v, a = info["streams"]
    require(
        v["codec_name"] == "h264"
        and v["pix_fmt"] == "yuv420p"
        and v["color_space"] == "bt709",
        "Video format",
    )
    require(
        v["width"] == width and v["height"] == width * 9 // 16, "Invalid resolution"
    )
    require(
        v["avg_frame_rate"] == f"{fps}/1" and v["nb_frames"] == str(60 * fps),
        "Frame rate or count",
    )
    if width == 1920:
        require(v["level"] <= (42 if fps == 60 else 40), "Unexpected H.264 level")
    require(
        a["codec_name"] == "aac" and a["channels"] == 2 and a["sample_rate"] == "48000",
        "Audio format",
    )
    require(
        not FORBIDDEN.search(str(info["format"]["tags"])), "Unexpected media metadata"
    )
    check_text(
        info["format"]["tags"]["title"], public=file in (PUBLIC_MASTER, PUBLIC_SHARE)
    )
    for stream in (v, a):
        require(
            float(stream["duration"]) == 60 and float(stream["start_time"]) == 0,
            "A/V mismatch",
        )
    times = sp.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_packets",
            "-show_entries",
            "packet=pts_time",
            "-of",
            "csv=p=0",
            file,
        ]
    )
    pts = np.sort(np.fromstring(times, sep="\n"))
    require(
        len(pts) == 60 * fps and np.max(abs(pts - np.arange(60 * fps) / fps)) < 1e-5,
        "Non-uniform presentation times",
    )
    with file.open("rb") as f:
        while True:
            atom = f.read(8)
            require(len(atom) == 8, "No fast-start header")
            n, typ = struct.unpack(">I4s", atom)
            if typ == b"moov":
                break
            require(typ != b"mdat" and n >= 8, "Fast-start header order")
            f.seek(n - 8, 1)
    print(
        file.name,
        v["width"],
        v["height"],
        v["avg_frame_rate"],
        file.stat().st_size,
        flush=True,
    )


def luma(file, fps=60):
    raw = sp.check_output(
        DECODE
        + [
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
    )
    data = np.frombuffer(raw, "u1").reshape(-1, 108 * 192)
    require(len(data) == 60 * fps, "Incomplete video")
    levels = data.mean(axis=1)
    contrast = data.std(axis=1)
    changes = np.abs(np.diff(data.astype("i2"), axis=0)).mean(axis=1)
    still = np.diff(np.r_[0, np.flatnonzero(changes > 0.04), 60 * fps - 1]).max()
    print(
        "Luma range",
        np.round([levels.min(), levels.max()], 1),
        "minimum contrast",
        round(contrast.min(), 2),
        "longest near-static period",
        still,
        "frames",
        flush=True,
    )
    require(still < fps / 2, "Long freeze")
    require(levels.min() > 3.0 and contrast.min() > 4.5, "Blank picture")
    return data


def audio(file):
    raw = sp.check_output(DECODE + ["-i", file, "-vn", "-f", "f32le", "pipe:1"])
    y = np.frombuffer(raw, "<f4")
    require(len(y) >= 48000 * 2 * 60, "Missing samples")
    y = y[: 48000 * 2 * 60].reshape(60, 48000, 2)
    rms = (y**2).mean(axis=1) ** 0.5
    require(
        np.all(np.isfinite(y)) and rms.min() > 0.001 and abs(y).max() < 1,
        "Invalid audio or dropout",
    )
    log = sp.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-nostdin",
            "-nostats",
            "-i",
            file,
            "-vn",
            "-af",
            "ebur128=peak=true:framelog=verbose",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        check=True,
    ).stderr.decode("utf8", "replace")
    lufs = float(re.findall(r"I:\s+(-?[\d.]+) LUFS", log)[-1])
    tp = float(re.findall(r"Peak:\s+(-?[\d.]+) dBFS", log)[-1])
    print("Integrated loudness", lufs, "LUFS, true peak", tp, "dBTP", flush=True)
    require(-17.0 < lufs < -11.0 and tp <= -0.75, "Review loudness and overs")
    return y[:, ::4, :].ravel()


def subtitles():
    text = (OUT / "Star-Chart.zh-Hans.srt").read_text(encoding="utf-8-sig")
    rows = text.strip().split("\n\n")
    require(len(rows) == len(CUES) == 19, "Subtitle cue count")
    for i, (block, (start, end, expected)) in enumerate(zip(rows, CUES, strict=True)):
        number, timing, caption = block.splitlines()
        require(
            timing == f"{stamp(start)} --> {stamp(end)}", f"Subtitle {i + 1} timing"
        )
        require(int(number) == i + 1 and caption == expected, "Subtitle contents")
        check_text(caption, public=True)
        require(
            not FORBIDDEN.search(caption)
            and not THIRD_PARTY.search(caption)
            and not OLD_CASE.search(caption),
            "Unexpected caption",
        )


def replay(file, pixels):
    """Compare decoded shots with fresh GPU frames and inspect their actual text."""
    public = file == PUBLIC_SHARE
    seen = set()
    original = stage.Art.txt

    def checked(art, text, *args, **kwargs):
        check_text(text, public=public)
        require(not FORBIDDEN.search(text), f"Unexpected text {text!r}")
        seen.add(text)
        return original(art, text, *args, **kwargs)

    errors = []
    with patch.object(stage.Art, "txt", checked):
        camera = Camera(1920, public=public)
        for at, target in zip(MOMENTS, pixels, strict=True):
            buffer = camera.sample(round(at * 60) / 60, 60)
            im = Image.frombytes("RGB", camera.g.size, buffer.read())
            thumb = im.resize((512, 288), Image.Resampling.LANCZOS)
            require(camera.g.ctx.error == "GL_NO_ERROR", f"Graphics error at {at}")
            error = abs(np.asarray(thumb).astype("i2") - target).mean()
            require(error < 6, f"{file.name} at {at}s differs from source by {error}")
            errors.append(error)
    expected = {*cast.STAR_NAMES, "001", "002", "003", "CrewVela"}
    expected.update(seat(agent) for agent in NAMES)
    expected.update(cast.ROLES.values() if public else NAMES)
    expected.update(cast.SERVICE_TYPES if public else cast.SERVICE_NAMES)
    require(not expected - seen, f"Check missing labels: {sorted(expected - seen)}")
    # Agent plates must contain no graphic beyond their two-digit number.
    for agent in NAMES:
        digits = seat(agent)
        ref = stage.Art(130, 130, 3)
        ref.txt(digits, 65, 64, 82, stage.WHITE, 700, stage.LATIN, 0.5, -3.0)
        require(
            np.array_equal(glass.numeral(digits).pixels(), ref.pixels()),
            f"Unexpected graphic on seat {digits}",
        )
    print(
        f"{file.name}: {len(seen)} display strings, {len(errors)} redraws, "
        f"max mean RGB error {max(errors):.3f}",
        flush=True,
    )


def contact(file=SHARE, redraw=False):
    query = "+".join(f"eq(n,{round(at * 60)})" for at in MOMENTS)
    cmd = DECODE + [
        "-i",
        file,
        "-an",
        "-vf",
        f"select='{query}',scale=512:288:flags=lanczos:in_color_matrix=bt709",
        "-pix_fmt",
        "rgb24",
        "-fps_mode",
        "passthrough",
        "-f",
        "rawvideo",
        "pipe:1",
    ]
    pixels = np.frombuffer(sp.check_output(cmd), "u1").reshape(
        len(MOMENTS), 288, 512, 3
    )
    if redraw:
        replay(file, pixels)
    sheet = Image.new("RGB", (4 * 520 + 8, 5 * 296 + 8), "#070a0e")
    for i, px in enumerate(pixels):
        sheet.paste(Image.fromarray(px), (8 + (i % 4) * 520, 8 + (i // 4) * 296))
    suffix = "-Public-frames.jpg" if file == PUBLIC_SHARE else "-frames.jpg"
    sheet.save(OUT / (NAME + suffix), quality=96, subsampling=0)
    with Image.open(OUT / (NAME + "-cover.jpg")) as cover:
        require(cover.size == (3840, 2160), "Invalid cover size")
        cover.verify()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--redraw", action="store_true", help="Compare fresh frames against both cuts"
    )
    args = parser.parse_args()
    project()
    subtitles()
    media(MP4, 3840)
    media(SHARE, 1920)
    media(LITE, 1920, 30)
    media(PUBLIC_MASTER, 3840)
    media(PUBLIC_SHARE, 1920)
    master = luma(MP4).astype("i2")
    diff = abs(master - luma(SHARE)).mean(axis=1)
    print("Peak frame-average luma error", round(diff.max(), 3))
    require(diff.max() < 8.0, "Video versions appear misaligned")
    # The compact edition uses a longer virtual shutter. Align exposure centres.
    expected = master[::2] * np.float32(0.785) + master[1::2] * np.float32(0.215)
    reduced = abs(expected - luma(LITE, 30)).mean(axis=1)
    print("Peak 30 Hz exposure error", round(reduced.max(), 3))
    require(reduced.max() < 8.0, "30 Hz video appears misaligned")
    public = luma(PUBLIC_MASTER).astype("i2")
    clean_diff = abs(public - luma(PUBLIC_SHARE)).mean(axis=1)
    print("Public cut peak frame-average luma error", round(clean_diff.max(), 3))
    require(clean_diff.max() < 8.0, "Public video versions appear misaligned")
    # The two cuts use identical camera and music. Only provider/role text changes.
    require(abs(master - public).mean(axis=1).max() < 13.0, "Cut alignment")
    for t in (5.92, 8.62, 11.85, 14.25, 24.95, 34.43, 42.19, 49.88, 53.54):
        require(
            abs(master[round(t * 60)] - public[round(t * 60)]).mean() > 0.13,
            f"Missing label change at {t}s",
        )
    reference = audio(MP4)
    for file in (SHARE, LITE, PUBLIC_MASTER, PUBLIC_SHARE):
        match = np.corrcoef(reference, audio(file))[0, 1]
        require(match > 0.992, "Check the timing between mixes")
        print("Audio correlation", round(match, 7))
    contact(SHARE, args.redraw)
    contact(PUBLIC_SHARE, args.redraw)
    print("Passed")
