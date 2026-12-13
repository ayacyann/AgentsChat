"""The same star catalogue in parallel chat, a side conversation and a sequential pass."""

from math import cos, sin

import light
from glass import (
    AMBER,
    ICE,
    MINT,
    PURPLE,
    QUIET,
    SOFT,
    Pose,
    heading,
    panel,
    pointer,
)
from stage import INK, MONO, WHITE, S, dolly


def chrome(d):
    d.box(0, 0, 286, 810, 0, "f1f1f6")
    d.bar(286, 0, 286, 810, 2, "d9dce3")
    d.bar(0, 79, 1650, 79, 2, "d9dce3")
    for x in (34, 47, 60):
        d.dot(x, 43, 3.7, QUIET)
    d.box(112, 28, 34, 27, 5, QUIET)
    d.box(114, 30, 30, 23, 4, "fafafc")
    d.bar(124, 30, 124, 53, 2, QUIET)
    d.box(308, 16, 257, 49, 10, "edeef2")
    d.text("星图计划   /   导出", 438, 40, 23, INK, 500, align=0.5)
    d.lat("+", 604, 39, 37, QUIET)
    d.bar(1467, 40, 1484, 40, 2, QUIET)
    d.box(1529, 31, 19, 17, 2, QUIET)
    d.box(1531, 33, 15, 13, 1, "fbfbfd")
    d.bar(1593, 32, 1609, 48, 2, QUIET)
    d.bar(1593, 48, 1609, 32, 2, QUIET)
    for y, row in enumerate(("新建", "搜索", "自动化")):
        d.text(row, 80, 136 + 65 * y, 26, INK)
    d.bar(32, 136, 53, 136, 3, QUIET)
    d.bar(42, 126, 42, 146, 3, QUIET)
    d.dot(42, 200, 12, QUIET)
    d.dot(42, 200, 10, "f1f1f6")
    d.bar(50, 208, 59, 217, 3, QUIET)
    d.dot(42, 266, 13, QUIET)
    d.dot(42, 266, 11, "f1f1f6")
    d.bar(42, 258, 42, 266, 2, QUIET)
    d.bar(42, 266, 48, 270, 2, QUIET)
    d.text("项目", 31, 353, 23, QUIET)
    d.box(34, 414, 29, 20, 3, "5a6171")
    d.box(36, 416, 25, 16, 2, "f1f1f6")
    d.text("星图计划", 81, 425, 27, INK, 600)
    d.box(28, 472, 230, 58, 13, "e2defe")
    d.dot(55, 501, 6, PURPLE)
    d.text("边界检查", 81, 501, 26, PURPLE, 600)
    d.text("星表导出", 81, 565, 26, QUIET)
    d.text("设置", 39, 749, 26, QUIET)
    d.box(381, 625, 1176, 136, 28, "d6d7e0")
    d.box(383, 627, 1172, 132, 27, "ffffff")
    d.text("发消息，@ 选择成员", 421, 669, 24, "7b8092")
    d.lat("+", 420, 721, 34, QUIET)
    d.seat("Codex", 496, 721, 19)
    d.seat("Claude Code", 538, 721, 19)
    d.text("2 位成员", 576, 721, 25, INK)
    d.text("并行问答", 741, 721, 26, PURPLE, 600)
    d.text("只读", 879, 721, 24, QUIET)
    d.text("权限", 1217, 721, 24, QUIET)
    d.member("Codex", 1329, 721, 25, INK)
    d.dot(1501, 714, 27, PURPLE)
    d.bar(1501, 701, 1501, 726, 3, WHITE)
    d.bar(1490, 712, 1501, 701, 3, WHITE)
    d.bar(1501, 701, 1512, 712, 3, WHITE)


def chat(g, t):
    f = dolly(20.69, 21.65, t)
    side = dolly(23.06, 24.22, t)
    end = dolly(25.47, 26.23, t)
    a = S(20.81, 21.44, t)
    x = 960 - 393 * side + 1272 * (1 - f) - 1620 * end
    y = 610 + 242 * (1 - f) + 23 * sin(1.853 * t) - 1100 * end
    z = 0.942 + 0.024 * sin(1.77 * t) - 0.327 * side
    tilt = (
        0.012 + 0.24 * (1 - f),
        0.072 * cos(1.95 * t) - 0.37 * (1 - f) + 0.102 * side,
        0.018 * cos(t * 1.44) - 0.15 * (1 - f) - 0.024 * side,
    )
    p = Pose(x, y, z, tilt)
    if t < 23.86:
        heading(
            g,
            "只读并行问答",
            961 - 1344 * side,
            115,
            82,
            t - 20.91,
            a=1 - S(23.12, 23.62, t),
            tone=INK,
            gap=0.04,
        )
    if t > 23.04:
        heading(
            g,
            "分支与侧聊",
            962 + 1100 * (1 - side),
            115 - 660 * end,
            82,
            t - 23.29,
            a=side,
            tone=INK,
        )
    if t < 26.38:
        with panel(
            g,
            p,
            1650,
            810,
            day=1,
            lip=5,
            radius=32,
            alpha=a,
            gloss=0.17,
            focus=5.5 * (1 - f),
        ) as d:
            chrome(d)
            d.box(896, 119, 650, 84, 24, "ece9fc")
            d.text("还要检查哪些边界情况？", 1223, 159, 44, INK, 600, align=0.5)
            for i, name in enumerate(("Codex", "Claude Code")):
                start = 21.38 + 0.21 * i
                vis = S(start, start + 0.342, t)
                y0 = 270 + 179 * i + 36 * (1 - vis)
                d.seat(name, 433, y0, 32, a=vis)
                d.member(name, 491, y0, 42, INK, a=vis)
                if i == 0:
                    hi = S(22.68, 23.13, t)
                    d.box(473, y0 + 49, 378 * hi, 71, 14, "badffd", hi)
                    d.typed(
                        "空表缺少列名。",
                        491,
                        y0 + 82,
                        51,
                        (t - start - 0.16) / 0.61,
                        INK,
                    )
                else:
                    d.typed(
                        "逗号会导致错列。",
                        491,
                        y0 + 82,
                        51,
                        (t - start - 0.18) / 0.61,
                        INK,
                    )
            q = S(22.73, 23.08, t)
            d.text("分支到新聊天", 939, 268, 26, QUIET, 500, a=q)
            d.box(1168, 237, 277, 66, 13, "ebe6fd", q)
            d.text("在侧聊中追问", 1305, 267, 30, PURPLE, 600, align=0.5, a=q)
        pointer(g, p, 1650, 810, 1326, 271, t - 23.22, 0.46)
    if t > 23.1:
        sx = 1470 + 1165 * (1 - side) - 1358 * end
        sy = 604 + 27 * sin(t * 1.7) + 1083 * end
        q = Pose(
            sx,
            sy,
            0.853 + 0.026 * cos(t * 2.2),
            (-0.07, -0.094 + 0.2 * (1.0 - side), 0.016),
        )
        with panel(
            g, q, 853, 721, day=1, alpha=side, radius=35, lip=5, gloss=0.18
        ) as d:
            d.text("侧聊", 60, 67, 43, INK, 700)
            d.text("空表缺少列名", 224, 69, 32, QUIET)
            d.bar(1, 130, 853, 130, 2, "dae0ea")
            d.box(209, 187, 594, 98, 28, "eae5ff")
            d.text("空表应该怎样导出？", 505, 235, 45, INK, 600, align=0.5)
            d.seat("Codex", 90, 370, 35)
            d.member("Codex", 148, 371, 46, INK)
            d.typed("只保留列名。", 57, 463, 62, (t - 23.97) / 0.62, INK, 600)
            ret = S(25.28, 25.55, t)
            d.box(477, 561, 323, 99, 23, PURPLE, 1.0 - ret * 0.34)
            d.text(
                "带回主聊",
                639,
                610,
                43,
                WHITE,
                700,
                align=0.5,
                a=1.0 - S(25.21, 25.37, t),
            )
            d.text(
                "已带入草稿", 639, 610, 37, WHITE, 700, align=0.5, a=S(25.38, 25.55, t)
            )
        pointer(g, q, 853, 721, 637, 623, t - 25.28, 0.41)


def diff(g, t):
    a = dolly(25.54, 26.59, t)
    split = dolly(26.91, 28.21, t)
    cue = S(28.19, 28.96, t)
    exit = dolly(29.11, 30.0, t)
    heading(
        g, "按顺序回复", 960, 131 - 516 * exit, 84, t - 25.76, step=0.05, a=1 - exit
    )
    x = 966 - 421 * split - 1304 * (1 - a) - 1237 * exit
    y = 580 + 17 * sin(2.6 * t) + 488 * (1 - a) - 166 * exit
    z = 1.337 - 0.438 * split + 0.046 * cos(t * 2)
    p = Pose(x, y, z, (0.031, 0.143 - 0.287 * (1 - a), -0.032 + 0.018 * sin(t * 1.38)))
    if t < 29.95:
        with panel(
            g,
            p,
            1024,
            551,
            alpha=a,
            lip=4,
            gloss=0.29,
            focus=4 * (1 - a),
            accent=(0.19, 0.51, 0.96),
        ) as d:
            d.seat("Codex", 84, 89, 45)
            d.member("Codex", 162, 90, 56)
            d.text("修复", 430 if g.public else 398, 90, 47, ICE, 700)
            d.text("查看本轮改动", 950, 88, 31, SOFT, 500, align=1)
            d.bar(0, 172, 1024, 172, 2)
            d.mono("catalog.ts", 57, 232, 34, ICE)
            d.mono("-1", 813, 232, 33, "ff9e8d")
            d.mono("+1", 897, 232, 33, MINT)
            d.box(40, 284, 945, 88, 17, "421f2a")
            d.mono("- return csv(rows)", 64, 328, 40, "ffae9b")
            k = S(26.23, 26.52, t)
            d.box(40, 384, 945, 88, 17, "153c38", k)
            d.typed(
                "+ return csv([fields, ...rows])",
                64,
                427,
                40,
                (t - 26.19) / 0.93,
                MINT,
                500,
                face=MONO,
            )
    if t > 26.8:
        x = 1411 + 1492 * (1 - split) - 2166 * exit
        y = 573 + 23 * cos(t * 2.3) - 172 * exit
        p = Pose(
            x,
            y,
            0.92 + 0.051 * sin(t * 1.77),
            (0.052, -0.164 - 0.32 * (1 - split), 0.048 + 0.07 * exit),
        )
        with panel(g, p, 809, 584, alpha=split, gloss=0.34) as d:
            d.seat("Claude Code", 81, 87, 46)
            d.member("Claude Code", 162, 88, 53)
            d.text("验证", 552, 86, 48, AMBER, 700)
            d.bar(0, 165, 809, 165, 2)
            d.mono("$ run tests" if g.public else "$ npm test", 58, 227, 41, WHITE)
            for i, s in enumerate(("三位编号", "空表保留列名", "逗号转义")):
                b = S(27.91 + 0.224 * i, 28.16 + 0.224 * i, t)
                d.check(84, 319 + 78 * i, 24, MINT, b)
                d.text(s, 137, 319 + 78 * i, 44, WHITE, 500, a=0.5 + 0.5 * b)
            d.lat("3/3", 675, 403, 84, MINT, align=0.5, a=cue, scale=0.75 + 0.25 * cue)
    if t > 27.43:
        p = light.curve(
            [(553, 856, 0), (756, 922, -106), (1060, 934, -72), (1369, 855, 0)]
        )
        light.stream(
            g,
            p,
            22,
            count=203,
            start=S(28.29, 29.29, t),
            end=S(27.44, 28.38, t),
            strength=1.12,
            phase=t,
            head=0.67,
            flow=10,
        )
