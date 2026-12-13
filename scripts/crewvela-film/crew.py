"""From a three-dimensional @ to a group conversation and a paper flight."""

from math import cos, sin

import numpy as np
from desk import tick
from mascot import peel, shadow
from rig import blink, contact, dot, hop, move, slab, spring, track
from stage import INK, LATIN, SANS, WHITE, Art, S, sat
from thread import follow, plane, rope, spline

SQUAD = (
    ("代码审查", "ab8cff", 1),
    ("项目简报", "ff7b04", 0),
    ("问题排查", "47b8ed", 2),
)
INNER = spline(
    [
        (0.26, -0.222, -0.14),
        (0.053, -0.406, -0.09),
        (-0.212, -0.342, -0.04),
        (-0.435, -0.098, 0),
        (-0.4, 0.198, 0.07),
        (-0.194, 0.39, 0.075),
        (0.09, 0.333, 0.072),
        (0.251, 0.159, 0.04),
        (0.31, -0.084, -0.01),
        (0.336, -0.356, -0.05),
    ],
    230,
)
OUTER = spline(
    [
        (0.336, -0.356, -0.05),
        (0.309, -0.032, -0.06),
        (0.301, 0.221, -0.07),
        (0.413, 0.41, -0.04),
        (0.637, 0.405, -0.095),
        (0.863, 0.105, -0.19),
        (0.82, -0.405, -0.24),
        (0.462, -0.807, -0.2),
        (-0.088, -0.949, -0.1),
        (-0.68, -0.721, -0.08),
        (-0.962, -0.129, 0.06),
        (-0.79, 0.527, 0.14),
        (-0.312, 0.89, 0.06),
        (0.326, 0.856, -0.13),
    ],
    515,
)
AT = np.vstack((INNER, OUTER))


def tag(g, t):
    # A hand-wound tube turns from profile into a full @ sign.
    build = move(t, 25.38, 27.44)
    focus = move(t, 26.79, 28.67)
    leave = move(t, 31.65, 33.13)
    x = 970 + 1280 * (1 - move(t, 25.29, 26.98)) - 501 * focus - 1196 * leave
    y = 542 - 71 * (1 - build) + 14 * sin(2.03 * t)
    scale = 453 + 83 * (1 - build) - 104 * focus
    yaw = 1.12 * (1 - build) + 0.24 * sin((t - 27.45) * 1.82)
    roll = -0.82 * (1 - build) + 0.084 * sin(t * 1.62) + 0.53 * leave
    p = AT.copy() * scale
    p[:, 2] += 33 * sin(t * 1.51)
    p[:, [0, 2]] = p[:, [0, 2]] @ np.array(
        [[cos(yaw), sin(yaw)], [-sin(yaw), cos(yaw)]]
    )
    p[:, :2] = p[:, :2] @ np.array([[cos(roll), sin(roll)], [-sin(roll), cos(roll)]])
    p[:, :2] /= 1 + p[:, 2:3] / 1780.0
    p[:, :2] += [x, y]
    k = S(25.69, 27.49, t)
    shadow(g, x, 549 + 0.99 * scale, scale, 0.33 * k)
    # Each side of the tight reversing bend needs its own round cap.
    inner, outer = p[: len(INNER)], p[len(INNER) :]
    dist1, dist2 = [
        np.linalg.norm(np.diff(part[:, :2], axis=0), axis=1).sum()
        for part in (inner, outer)
    ]
    seam = dist1 / (dist1 + dist2)
    pulse = (t - 27.29) * 0.28
    rope(
        g,
        inner,
        0.154 * scale,
        "fb6505",
        head=min(1.0, k / seam),
        pulse=pulse / seam,
        spin=-0.37 * t,
        shadow=0.56,
    )
    rope(
        g,
        outer,
        0.154 * scale,
        "fb6505",
        head=(k - seam) / (1 - seam),
        pulse=(pulse - seam) / (1 - seam),
        spin=-0.37 * t,
        shadow=0.57,
    )
    if 0 < k < 1:
        a, b, ang = follow(p, k)
        peel(
            g,
            a,
            b,
            scale * 0.159,
            look=(0.075 * cos(ang), 0.075 * sin(ang)),
            spin=0.34 * t,
            tilt=-0.24 * sin(ang),
            smile=0.48,
            face=1 - S(26.88, 27.4, t),
        )
    if t < 27.39:
        return
    title = move(t, 27.36, 28.56)
    dx = 1257 + 966 * (1 - title) + 1710 * leave
    g.text(
        "Bots",
        dx,
        235 + 17 * cos(t * 1.71),
        282,
        INK,
        700,
        LATIN,
        -16,
        scale=1.0 + 0.045 * sin(t * 1.74),
        tilt=(0, -0.56 * (1 - title), -0.05 * (1 - title)),
    )
    g.text("常用角色，随时点名。", dx + 23, 451, 53, INK, 500, SANS, 2, alpha=title)
    for i in (0, 2, 1):
        if i == 1 and t >= 32.78:
            continue
        name, dye, style = SQUAD[i]
        hit = [29.18, 28.76, 29.54][i]
        k = sat((t - hit + 0.67) / 0.67)
        if not k:
            continue
        sy = contact(t, hit)
        u = move(t, 31.5, 32.78)
        x = 1276 + (i - 1) * 309 + (1427 * u if i != 1 else -813 * u)
        r = (
            [108, 130, 111][i]
            * (1 + 0.025 * sin(t * 3.8 + i))
            * (1 - 0.38 * u if i == 1 else 1)
        )
        y = (
            811
            - r * sy
            - 227 * (1 - k * k)
            - hop(t, hit, hit + 0.451, 68)
            - hop(t, hit + 0.451, hit + 0.66, 14)
        )
        r *= move(k, 0, 0.91)
        if i == 1:
            y -= hop(t, 31.47, 32.78, 313) + 94 * u
        shadow(g, x, 819, r, 0.85 * k * (1 - u))
        cap = spring((t - hit - 0.21) / 0.45)
        g.text(
            name,
            x,
            904 + 57 * (1 - cap),
            39,
            INK,
            600,
            SANS,
            2,
            alpha=sat(cap * 2) * (1 - u),
        )
        peel(
            g,
            x,
            y,
            r,
            look=(
                (1 - i) * 0.082 + 0.071 * cos(2.11 * t + i),
                -0.05 + 0.036 * sin(3.1 * t + i),
            ),
            tilt=0.109 * sin(t * 2.6 + i) + 0.15 * (1 - k),
            spin=0.091 * sin(t * 2.66 + i),
            squash=sy,
            blink=blink(t, hit, 30.71 + i * 0.18),
            smile=0.63,
            dye=dye,
            style=style,
        )


def request():
    a = Art(1182, 155, 2.65)
    a.rect(18, 25, 335, 108, 33, "ffead3")
    a.txt("@项目简报", 186, 74, 53, "ad460b", 700, SANS, 0.5)
    a.txt("写一句更新说明。", 403, 76, 76, INK, 600)
    return a


def update(g, t):
    start = move(t, 31.72, 32.99)
    leave = move(t, 35.45, 36.81)
    bounce = move(t, 33.14, 34.14)
    x = 951 + 1642 * (1 - start) - 1864 * leave
    y = 334 + 57 * (1 - bounce) + 17 * sin(1.74 * t) - 548 * leave
    with slab(
        g,
        x,
        y,
        1240,
        197,
        1.04 + 0.035 * cos(t * 1.93),
        (0.081, -0.19 - 0.12 * (1 - start), -0.033 + 0.024 * sin(t * 1.73)),
        51,
    ):
        g.put("bot_request", request, 960, 540)
    if t < 32.78:
        return
    q = spring((t - 32.84) / 0.78)
    dx = 463 - 87 * q - 1680 * leave
    dy = 632 + 39 * q + 24 * sin(t * 2.45) + 494 * leave
    shadow(g, dx, 885, 149, 0.55 * q)
    peel(
        g,
        dx,
        dy,
        83 + 77 * q,
        look=(0.128, -0.064),
        spin=0.135 * cos(3 * t),
        tilt=0.096 * sin(t * 2.83),
        smile=0.95,
        blink=blink(t, 33.92, 35.43),
    )
    if t > 33.13:
        u = move(t, 33.13, 33.87)
        y = 687 + 211 * (1 - u) + 12 * sin(t * 2.47) + 641 * leave
        rx = 1127 + 126 * (1 - u) - 1070 * leave
        with slab(
            g, rx, y, 1028, 240, 0.73 + 0.28 * u, (-0.093, 0.15, 0.021), 52, alpha=u
        ):
            g.text("项目简报", 621, 481, 37, "9b5a26", 600)
            msg = "连续点击付款，也只下一单。"
            for j, ch in enumerate(msg):
                a = S(33.41 + 0.058 * j, 33.55 + 0.058 * j, t)
                g.text(ch, 568 + 64 * j, 584 + 27 * (1 - a), 60, INK, 600, alpha=a)
        if t > 34.69:
            k = move(t, 34.69, 35.14)
            dot(g, 1549 - 998 * leave, y - 65, 23 * k, "0ca876")
            g.put("tick", check, 1549 - 998 * leave, y - 65, k)


def check():
    a = Art(68, 68, 3)
    tick(a, 34, 34, WHITE, 15, 4.5)
    return a


def flight(g, t):
    # A perspective loop with banking wings and a drawn flight path.
    if not 35.29 < t < 39.62:
        return
    p = spline(
        [
            (-498, 725, 410),
            (118, 633, 228),
            (608, 558, 22),
            (1251, 577, -188),
            (1622, 334, -140),
            (1340, 116, 358),
            (980, 289, 480),
            (868, 564, 420),
            (1088, 784, 227),
            (1539, 632, -357),
            (2340, 245, -451),
            (3140, 94, -289),
        ],
        701,
    )
    u = track(t, (35.29, 0), (36.57, 0.28), (37.42, 0.54), (38.06, 0.718), (38.94, 1))
    tail = track(t, (35.95, 0), (37, 0.092), (38.16, 0.42), (39.45, 1))
    rope(g, p, 8.2, "fa740f", head=u, tail=tail, shadow=0.43, spin=-t, pulse=u - 0.082)
    if u == 1:
        return
    x, y, a = follow(p, u)
    depth = np.interp(u, np.linspace(0, 1, len(p)), p[:, 2])
    z = 372 * 1630.0 / (1630 + depth)
    plane(g, x, y, z, a, 0.76 + 0.46 * sin(t * 4.2), -0.24 * cos(2 * t), altitude=1.12)


def glass():
    a = Art(717, 957, 2.5)
    a.rect(0, 0, 717, 957, 86, "15171b")
    a.rect(12, 12, 693, 933, 78, "f9fafc")
    a.rect(269, 37, 179, 35, 32, "15171b")
    a.line([(82, 111), (67, 126), (82, 141)], INK, 5)
    a.txt("产品工作群", 358, 123, 33, INK, 700, SANS, 0.5)
    for i in range(3):
        a.dot(597 + i * 15, 126, 4, "45464c")
    a.line([(21, 180), (695, 180)], "e3e5eb", 2)
    a.rect(56, 793, 607, 92, 42, "ebeef4")
    a.txt("发送消息", 103, 837, 30, "717884")
    a.line([(595, 841), (625, 841)], "717884", 3)
    a.line([(610, 826), (610, 856)], "717884", 3)
    a.rect(251, 915, 215, 8, 4, INK)
    return a


def im(g, t):
    reveal = move(t, 37.62, 38.98)
    exit = move(t, 42.67, 44.08)
    x = 1357 + 1088 * (1 - reveal) + 1190 * exit
    y = 531 + 179 * (1 - reveal) + 13 * sin(t * 2.17) - 386 * exit
    size = 0.912 + 0.025 * cos(t * 1.53) + 0.067 * move(t, 39.72, 41.73)
    tilt = (
        -0.057 + 0.07 * cos(2 * t),
        -0.72 * (1 - reveal) + 0.176 * sin(1.37 * t) - 0.58 * exit,
        0.12 * (1 - reveal) + 0.039 * sin(t * 1.48) + 0.26 * exit,
    )
    with slab(g, x, y, 730, 971, size, tilt, 90, depth=18, gloss=0.57):
        g.put("glass", glass, 960, 540)
        ask = spring((t - 39.21) / 0.57)
        reply = spring((t - 40.48) / 0.6)
        if ask > 0:
            a = sat(ask * 2.8)
            g.box(989 + 162 * (1 - ask), 386, 513, 175, 32, "dae9ff", a)
            g.text(
                "@CrewVela",
                866 + 162 * (1 - ask),
                350,
                36,
                "125fca",
                700,
                LATIN,
                -1.4,
                alpha=a,
            )
            g.text(
                "重复下单的问题修好了吗？",
                997 + 162 * (1 - ask),
                419,
                36,
                INK,
                500,
                alpha=a,
            )
        if reply > 0:
            v = 681 + 74 * (1 - reply)
            g.box(992, v, 496, 264, 35, "eaeef4", sat(reply * 2.0))
            peel(
                g,
                682,
                v - 61,
                42 * reply * (1 - S(42.83, 42.95, t)),
                tilt=-0.09,
                smile=0.8,
            )
            g.text(
                "CrewVela", 869, v - 69, 38, INK, 700, LATIN, -1, alpha=sat(reply * 2)
            )
            for i, s in enumerate(["已修复，测试通过。", "连点两次，只下一单。"]):
                g.text(
                    s,
                    971 + 18 * i,
                    v + 8 + 57 * i,
                    39,
                    "1c2433",
                    500,
                    alpha=S(40.78 + 0.34 * i, 41.14 + 0.34 * i, t),
                )
    rise = move(t, 37.97, 39.21)
    cx = 481 - 1104 * (1 - rise) - 1147 * exit
    g.text("在飞书群里", cx, 389 + 11 * sin(t * 1.7), 116, INK, 700, SANS, -4)
    g.text("也能", cx - 218, 558, 123, INK, 700, SANS, -4)
    g.text(
        "@", cx + 11, 542, 183, "ec5807", 700, LATIN, tilt=(0, 0.28 * cos(t * 3), -0.04)
    )
    g.text("它。", cx + 278, 554, 126, INK, 700, SANS, -2)
    g.text(
        "绑定 Bots，直接提问。",
        cx + 26,
        728,
        45,
        "615954",
        500,
        SANS,
        2,
        alpha=S(39.12, 39.67, t),
    )
