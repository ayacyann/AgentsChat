"""Layout preflight: sample the real display list through the animation, in film time."""

import json
from collections import defaultdict
from unittest.mock import patch

import numpy as np
from film import WIPE, Movie
from printroom import Ink
from timing import BEAT, DURATION, SCRATCH

FPS = 30
HERO = (
    "按一下空格",
    "怎么响",
    "两声？",
    "本地多 Agent 协作工作台",
    "9 个 Agent 系列",
    "四个终端，一屏开工。",
    "把问题直接发给另一个 Agent。",
    "审查意见原路返回。",
    "先看历史和改动，再确认换人。",
    "做完，还能接回原会话。",
    "同一个问题，让两位成员各自判断。",
    "单独追问，再带回主聊。",
    "把项目简报带进新对话。",
    "Codex 改，Claude Code 复核。",
    "查差异，看测试回执。",
    "文件、Git、终端和浏览器。",
    "一次分发给多位成员",
    "按成员分配工具",
    "按职责分派，也能用 @ 点名。",
    "前一项做完，再派给下一位。",
    "查耗时，拿产物。",
    "13 种 CLI 连接器。",
    "按时间或会话事件触发。",
    "手机上，",
    "也能问进度。",
    "连接 Bot，桌面端保持运行。",
    "按一次。",
    "响一次。",
    "这次，合拍了。",
    "多个 Agent，一个工作台。",
    "github.com/token-hunter/CrewVela",
)
CAPTION = HERO[5:16] + HERO[18:23]


def inspect():
    m = Movie(512)
    rows = defaultdict(dict)
    errors = []
    original = Ink.text
    times = {}

    def record(ink, string, x, y, sz, *args, **kw):
        w = original(ink, string, x, y, sz, *args, **kw)
        if (
            not w
            or not string
            or ink.a * kw.get("a", 1) < 0.7
            or kw.get("cut", 1) < 0.99
        ):
            return w
        if abs(b - ink.g.b) > 1e-5 or any(
            abs(b - k) < width * 0.2 for k, (_, width, _) in WIPE.items()
        ):
            return w
        if kw.get("reveal"):
            age, dt, d, _travel, _angle = kw["reveal"]
            if age < dt * (len(string.replace(" ", "")) - 1) + 0.295 * d:
                return w
        left = x - w * kw.get("align", 0.0)
        z = kw.get("z", 0.0)
        corners = np.array(
            [
                ink.loc(left + v * w, y + s * sz * 0.49, z)
                for v in [0, 1]
                for s in [-1, 1]
            ]
        )
        x0, y0 = corners.min(axis=0)
        x1, y1 = corners.max(axis=0)
        if string in HERO and (x0 < 52 or x1 > 1868 or y0 < 41 or y1 > 1039):
            errors.append(
                (
                    round(frame / FPS, 3),
                    string,
                    tuple(round(val, 1) for val in (x0, y0, x1, y1)),
                )
            )
        if 0 <= x0 < x1 <= 1920 and 0 <= y0 < y1 < 1080:
            height = min(
                np.linalg.norm(corners[1] - corners[0]),
                np.linalg.norm(corners[3] - corners[2]),
            )
            rows[string][frame] = (
                float(height),
                float(x0),
                float(y0),
                float(x1),
                float(y1),
            )
        return w

    with patch.object(Ink, "text", record):
        for frame in range(DURATION * FPS):
            b = frame / FPS / BEAT
            m.cut(b)
    if m.g.ctx.error != "GL_NO_ERROR":
        raise RuntimeError("GPU error on display list")
    for s, d in rows.items():
        f = sorted(d)
        times[s] = {
            "first": f[0] / FPS,
            "last": (1 + f[-1]) / FPS,
            "duration": len(f) / FPS,
            "height": min(x[0] for x in d.values()),
        }
    (SCRATCH / "display.json").write_text(
        json.dumps(times, indent=2, ensure_ascii=False), "utf8"
    )
    for s in HERO:
        if s not in times:
            print("NOT SEEN", s)
            continue
        q = times[s]
        print(
            f"{q['first']:5.2f}..{q['last']:5.2f}   {q['duration']:4.2f}s    {q['height']:4.1f}px   {s}"
        )
    print(len(rows), "distinct visible strings")
    if errors:
        print("Margin exceptions", errors[:4], errors[-4:])
    if (
        errors
        or set(HERO) - set(times)
        or any(times[s]["duration"] < 0.48 or times[s]["height"] < 28 for s in HERO)
    ):
        raise ValueError("Check main copy and safe margins")


if __name__ == "__main__":
    inspect()
