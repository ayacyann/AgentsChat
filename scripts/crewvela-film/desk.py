"""Purpose-drawn playback of a local multi-agent chat. All data here is fictional."""

from math import cos, pi, sin

from mascot import peel
from rig import lettering, move, slab, spring, track
from stage import INK, LATIN, MONO, PURPLE, SANS, WHITE, Art, S, sat
from thread import rope, spline

MUTED = "696772"
SOFT = "efecff"
LINE = "e4e3e7"
PAPER = "ffffff"
MINT = "067759"
ORANGE = "e75809"


def tick(a, x, y, color=WHITE, r=12, w=4):
    a.line(
        [(x - r * 0.76, y), (x - r * 0.23, y + r * 0.52), (x + r * 0.76, y - r * 0.51)],
        color,
        w,
    )


def mark(a, x, y, claude=False, r=32):
    if claude:
        for i in range(12):
            ang = i * pi / 6 + 0.2
            k = 0.81 + 0.13 * cos(5 * i)
            a.line(
                [(x, y), (x + r * k * cos(ang), y + r * k * sin(ang))],
                "e77242",
                0.22 * r,
            )
    else:
        a.dot(x, y, r, "547cff")
        a.line(
            [
                (x - 0.47 * r, y - 0.35 * r),
                (x - 0.12 * r, y),
                (x - 0.47 * r, y + 0.35 * r),
            ],
            WHITE,
            r * 0.145,
        )
        a.line(
            [(x + 0.05 * r, y + 0.35 * r), (x + 0.46 * r, y + 0.35 * r)],
            WHITE,
            r * 0.145,
        )


def send_arrow(a, x, y, r, color=WHITE):
    a.line([(x - r * 0.47, y), (x, y - r * 0.45), (x + r * 0.47, y)], color, 0.116 * r)
    a.line([(x, y - r * 0.44), (x, y + r * 0.52)], color, 0.116 * r)


def composer():
    a = Art(1090, 218, 3)
    a.rect(1, 1, 1088, 216, 36, PAPER)
    a.rect(1, 1, 1088, 216, 36, "dddce6", 1, 2)
    a.line([(34, 164), (64, 164)], INK, 3)
    a.line([(49, 149), (49, 179)], INK, 3)
    a.rect(95, 134, 202, 59, 15, SOFT)
    mark(a, 126, 164, r=16)
    mark(a, 163, 164, True, 17)
    a.txt("2 位成员", 194, 164, 23, PURPLE, 500)
    a.line([(334, 148), (334, 178)], PURPLE, 3)
    a.line([(322, 158), (334, 168), (346, 158)], PURPLE, 3)
    a.txt("并行问答", 365, 164, 25, PURPLE, 600)
    a.txt("只读", 492, 164, 23, MUTED)
    mark(a, 822, 164, r=16)
    a.txt("Codex", 849, 164, 25, INK, 700, LATIN)
    a.dot(1022, 161, 33, PURPLE)
    send_arrow(a, 1022, 161, 33)
    return a


def desktop():
    a = Art(1530, 840, 2.2)
    a.rect(0, 0, 1530, 840, 32, PAPER)
    a.rect(0, 0, 321, 840, 32, "f6f6f9")
    a.rect(296, 0, 25, 840, 0, "f6f6f9")
    a.line([(321, 0), (321, 840)], LINE, 1.6)
    a.line([(0, 72), (1530, 72)], LINE, 1.6)
    for i in range(3):
        a.dot(39 + i * 12, 37, 3.4, MUTED)
    a.rect(109, 25, 32, 24, 5, MUTED, 1, 2)
    a.line([(120, 26), (120, 48)], MUTED, 2)
    a.rect(346, 13, 230, 47, 11, "edecef")
    a.txt("结账页  /  付款测试", 461, 36, 21, INK, 500, SANS, 0.5)
    a.txt("+", 615, 35, 30, MUTED, 400, LATIN, 0.5)
    a.line([(1350, 38), (1368, 38)], MUTED, 2)
    a.rect(1419, 28, 17, 17, 3, MUTED, 1, 2)
    a.line([(1484, 28), (1500, 45)], MUTED, 2)
    a.line([(1484, 45), (1500, 28)], MUTED, 2)
    a.line([(35, 131), (57, 131)], MUTED, 2.6)
    a.line([(46, 120), (46, 142)], MUTED, 2.6)
    a.dot(44, 193, 10, MUTED, 1, 2.3)
    a.line([(51, 200), (59, 208)], MUTED, 2.6)
    a.dot(46, 258, 12, MUTED, 1, 2.2)
    a.line([(46, 250), (46, 258), (51, 262)], MUTED, 2.5)
    for i, s in enumerate(("新建", "搜索", "自动化")):
        a.txt(s, 79, 130 + 64 * i, 24, INK)
    a.txt("项目", 34, 358, 21, MUTED)
    a.line([(34, 424), (41, 431), (48, 424)], MUTED, 2.2)
    a.rect(64, 414, 31, 22, 4, MUTED, 1, 2)
    a.txt("商城", 111, 423, 24, INK, 600)
    a.rect(31, 465, 260, 58, 12, "e7e2fa")
    a.dot(60, 494, 6, PURPLE)
    a.txt("付款测试", 84, 493, 23, PURPLE, 600)
    a.txt("订单记录", 84, 555, 23, MUTED)
    a.txt("设置", 39, 780, 22, MUTED)
    a.rect(770, 101, 658, 85, 23, "f2f0fc")
    a.txt("请先修复，再验证。", 1099, 142, 39, INK, 500, SANS, 0.5)
    a.rect(431, 654, 991, 138, 24, WHITE, 1, 1)
    a.rect(431, 654, 991, 138, 24, "e3e1e9", 1, 2.3)
    a.txt("发消息，@ 选择成员", 467, 697, 24, "9493a0")
    a.txt("+", 467, 755, 32, MUTED, 400, LATIN)
    a.txt("2 位成员", 518, 753, 23, MUTED)
    a.txt("按顺序回复", 654, 753, 23, PURPLE)

    mark(a, 1190, 754, r=14)
    a.txt("Codex", 1217, 753, 23, INK, 700, LATIN)
    a.dot(1376, 751, 22, PURPLE)
    send_arrow(a, 1376, 751, 22)
    return a


def cursor():
    a = Art(96, 112)
    path = [(9, 8), (84, 61), (51, 65), (68, 96), (50, 105), (35, 73), (9, 96), (9, 8)]
    a.line(path, WHITE, 13)
    p = path
    from stage import paint, sk

    obj = sk.Path()
    obj.moveTo(*p[0])
    for pt in p[1:]:
        obj.lineTo(*pt)
    a.c.drawPath(obj, paint(INK))
    return a


def result(i):
    a = Art(742, 231, 2.5)
    mark(a, 79, 62, i, 31)
    a.txt(("Codex", "Claude Code")[i], 132, 62, 44, INK, 700, LATIN, track=-1.8)
    a.txt(("可能重复下单。", "缺少连点测试。")[i], 51, 155, 58, INK, 600)
    return a


def spark(g, x, y, amount, color="fe7323"):
    if not 0 < amount < 1:
        return
    for i in range(10):
        a = 0.13 + i * 0.62832
        size = (1 - amount) * 10
        r = 50 + amount * (106 + 23 * sin(i * 9.0))
        g.box(
            x + cos(a) * r,
            y + sin(a) * r,
            size * 5,
            size,
            6,
            color,
            1 - amount,
            tilt=(0, 0, a),
        )


def parallel(g, t):
    ask = move(t, 11.41, 12.39)
    split = move(t, 13.89, 15.04)
    leave = move(t, 17.6, 18.91)
    tap = S(13.75, 13.88, t) * (1 - S(13.89, 14.04, t))
    y = 540 + 1048 * (1 - ask) - 183 * split - 770 * leave
    x = 960 + 502 * (1 - ask) - 24 * sin(t * 1.4) * (1.0 - split)
    z = 1.41 - 0.44 * split - 0.054 * tap + 0.051 * cos(t * 1.98)
    ry = 0.64 * (1.0 - ask) - 0.087 * sin(t * 1.91)
    rx = 0.18 * (1 - ask) + 0.051 * cos(t * 1.66)
    if t > 14.04:
        for i, s in enumerate((-1, 1)):
            k = move(t, 14.16 + 0.1 * i, 15.16 + 0.1 * i)
            p = spline(
                [
                    (960 + s * 52, 355 - 730 * leave),
                    (960 + s * 88, 489 - 730 * leave),
                    (960 + s * 316, 557 - 690 * leave + 26 * sin(3 * t + i)),
                    (960 + s * 419, 717 - 630 * leave),
                ]
            )
            rope(
                g,
                p,
                12,
                ("8368f2", "fb6907")[i],
                head=k,
                tail=move(t, 17.27, 17.97),
                pulse=(t * 1.21 + 0.17 * i) % 1.8 - 0.43,
                spin=t,
            )
        lettering(
            g, "并行问答", 960, 129 - 540 * leave, 94, 14.04, 0.055, 0.48, spacing=0.04
        )
    if t < 18.69:
        with slab(
            g,
            x,
            y,
            1090,
            218,
            z,
            (rx, ry, -0.23 * (1.0 - ask) + 0.019 * sin(t * 1.73)),
            37,
            depth=10,
            gloss=0.44,
        ):
            g.put("composer", composer, 960, 540)
            prompt = "连点两次付款，会下几单？"
            count = int(sat((t - 11.99) / 1.19) * len(prompt))
            for i, ch in enumerate(prompt[:count]):
                g.text(ch, 480 + 55 * i, 496, 55, INK, 500)
            if t < 13.79:
                g.box(
                    452 + 55 * count, 498, 4, 59, 1, PURPLE, 0.74 + 0.26 * cos(t * 16)
                )
        p = move(t, 13.18, 13.83)
        g.put(
            "pointer",
            cursor,
            x + z * 482 + 241 * (1 - p) + 18,
            y + z * 58 + 247 * (1 - p) + 24,
            0.87 - 0.14 * tap,
            p * (1 - S(13.93, 14.28, t)),
            tilt=(0, 0, 0.23 * (1 - p)),
        )
        spark(g, x + z * 482, y + z * 58, S(13.82, 14.26, t), "9278ff")
    for i, s in enumerate((-1, 1)):
        u = spring((t - 14.74 - 0.16 * i) / 0.84)
        if u <= 0:
            continue
        a = move(t, 17.64 + i * 0.1, 18.89 + i * 0.1)
        x = 960 + s * (433 + 242 * (1 - u) + 1288 * a)
        y = 743 + 151 * (1 - u) + 18 * cos(t * 2.3 + i) - 90 * a
        scale = 0.7 + 0.315 * u + 0.044 * sin(1.92 * t + 1.2 * i)
        with slab(
            g,
            x,
            y,
            742,
            231,
            scale,
            tilt=(
                0.09 * cos(t * 2.0),
                s * (-0.14 + 0.7 * (1 - u)),
                -s * 0.042 - 0.079 * s * a,
            ),
            r=41,
            alpha=sat(u * 2.6),
            focus=11 * (1 - sat(u)),
        ):
            g.put(
                ("reply", i),
                lambda i=i: result(i),
                960,
                540,
                cut=0.46 + 0.57 * S(15.06 + 0.17 * i, 15.68 + 0.17 * i, t),
            )
            g.box(1232, 486, 98, 44, 18, "f1f0f4")
            g.text("只读", 1232, 486, 25, MUTED)
        peel(
            g,
            x + 240 * scale,
            y + 39 * scale,
            54 * u,
            dye=("9a85fc", "ff8319")[i],
            look=(-0.178, -0.04),
            smile=0.82,
            blink=S(0.115, 0.019, abs(t - 16.69 - i * 0.32)),
            tilt=-0.13 + 0.075 * sin(4 * t + i),
        )


def patch(lines):
    a = Art(1060, 312, 2.4)
    mark(a, 48, 42, False, 30)
    a.txt("Codex", 104, 40, 41, INK, 700, LATIN, track=-1.45)
    a.txt("查看本轮改动", 1003, 43, 27, PURPLE, 500, SANS, 1)
    a.rect(9, 94, 1042, 212, 24, "e4f7ee")
    for i, code in enumerate(
        (
            "if (pending) return",
            "pending = true",
            "try { await submit() }",
            "finally { pending = false }",
        )[:lines]
    ):
        a.txt("+", 40, 128 + i * 47, 30, MINT, 500, MONO)
        a.txt(code, 110, 128 + i * 47, 35, "124e3a", 500, MONO, track=-0.65)
    return a


def tested():
    a = Art(1060, 108, 2.5)
    mark(a, 47, 51, True, 32)
    a.txt("Claude Code", 104, 50, 40, INK, 700, LATIN, track=-1.06)
    a.dot(427, 54, 22, MINT)
    tick(a, 427, 54, WHITE, 12, 4)
    a.txt("连点测试通过", 472, 50, 36, MINT, 600)
    return a


def terminal(g, t):
    show = move(t, 17.75, 18.86)
    inspect = move(t, 19.55, 21.74)
    completed = move(t, 21.58, 23.23)
    lift = move(t, 22.8, 24.03)
    exit = move(t, 25.36, 26.69)
    X = track(
        t,
        (17.75, 949),
        (19.0, 970),
        (21.5, 736),
        (23.34, 904),
        (24.3, 973),
        (25.31, 990),
        (26.5, -1120),
    )
    Y = track(t, (17.75, 1389), (18.77, 614), (21.53, 551), (23.38, 461), (24.16, -637))
    z = track(
        t, (17.75, 0.44), (18.88, 0.89), (21.38, 1.389), (23.84, 0.801), (25.48, 0.854)
    )
    ax = 0.67 * (1 - show) - 0.074 * sin(t * 1.43) + 0.115 * inspect
    ay = -0.37 * (1 - show) + 0.075 * cos(t * 1.45) + 0.205 * inspect - 0.46 * completed
    az = 0.12 * (1 - show) + 0.027 * sin(t * 1.62) - 0.074 * completed
    header = move(t, 18.39, 18.91) * (1 - move(t, 19.48, 19.82))
    if header > 0.001:
        g.text(
            "按顺序回复",
            960,
            121 - 114 * move(t, 19.48, 19.85) + 40 * (1 - show),
            83,
            INK,
            700,
            SANS,
            1.6,
            alpha=header,
        )
    if t < 24.16:
        with slab(
            g,
            X,
            Y,
            1530,
            840,
            z,
            (ax, ay, az),
            32,
            alpha=show,
            depth=13,
            gloss=0.27,
            focus=6 * (1 - show) + 1.64 * lift,
        ):
            g.put("workspace", desktop, 960, 540)
            n = min(4, max(0, int((t - 19.29) / 0.317) + 1))
            g.put(("patch", n), lambda: patch(n), 1124, 493, alpha=S(18.81, 19.31, t))
            for i in range(4):
                stripe = S(0, 0.14, t - 19.28 - i * 0.317) * (
                    1 - S(0.17, 0.51, t - 19.28 - i * 0.317)
                )
                g.box(1113, 465 + i * 47, 1030, 46, 8, "00ab66", stripe * 0.096)
            u = spring((t - 21.71) / 0.65)
            g.put(
                "tested",
                tested,
                1124,
                712 + 47 * (1 - u),
                1,
                sat(u * 2),
                cut=0.03 + 1.05 * S(21.72, 22.58, t),
            )
    if t < 22.78:
        return
    # The test receipt is detached from the workbench and tracks toward the lens.
    a = spring((t - 22.78) / 0.91)
    x = 1080 + 168 * a - 2480 * exit
    y = 663 - 131 * lift + 16 * sin(t * 2.32) - 262 * exit
    z = 0.61 + 0.41 * a + 0.375 * lift + 0.041 * sin(t * 1.57)
    with slab(
        g,
        x,
        y,
        765,
        382,
        z,
        tilt=(
            0.17 * (1 - a),
            -0.31 + 0.2 * a + 0.046 * sin(t * 1.44),
            0.039 + 0.024 * cos(t * 1.49),
        ),
        r=46,
        depth=13,
        alpha=sat(a * 2.1),
    ):
        g.text("Claude Code", 757, 421, 38, MUTED, 700, LATIN, -1.0)
        g.text("连点测试通过", 1141, 421, 35, MINT, 600)
        g.box(960, 482, 620, 2, 1, "e1e1d9")
        g.text("连点", 699, 616, 54, INK, 600)
        g.text("2", 802, 608, 113, ORANGE, 700, LATIN)
        g.text("次", 878, 616, 54, INK, 600)
        g.text("只下", 1019, 616, 54, INK, 600)
        g.text("1", 1126, 608, 113, MINT, 700, LATIN)
        g.text("单", 1208, 616, 54, INK, 600)
    if t > 23.28:
        # A woven check is drawn next to the receipt and carries the camera out.
        p = spline([(157, 536), (271, 665), (323, 695), (383, 644), (581, 359)], 153)
        p[:, 0] -= exit * 2110
        p[:, 1] += 12 * sin(t * 2.32) - exit * 110
        rope(
            g,
            p,
            47,
            "17b785",
            head=S(23.49, 24.23, t),
            pulse=S(23.6, 24.69, t) * 1.48,
            spin=0.75 * t,
        )
        spark(g, 582 - exit * 2110, 350, move(t, 24.09, 24.64), "19b685")
