"""Opening question, casting, group formation, and the end card."""

from math import cos, sin

import sea
from engine import (
    BOLD,
    FIRE,
    ICE,
    INK,
    LILAC,
    MONO,
    SANS,
    SERIF,
    TYPE,
    S,
    dolly,
    gate,
    mascot,
    mix,
    out,
    path,
    pop,
    sat,
)
from typecase import badge, dial, extrude, line, paper, title

AGENTS = (
    "Claude Code",
    "Codex",
    "Google Antigravity",
    "DeepSeek Harness",
    "OpenCode",
    "Kimi Code",
    "MiniMax Code",
    "ZCode CLI",
    "Pi",
)
ORANGE = "ff780e"
BLUE = "6797ff"


def question(g, t):
    sea.nocturne(g, t)
    g.exposure = 0.68 + 0.11 * S(0, 1, t)
    text = "天亮前，能上线吗？"
    age = t - 0.31
    a = S(3.67, 3.02, t)
    k = 1.015 + 0.026 * t + 0.47 * dolly(3.12, 3.96, t)

    g.box(960, 540, 1922, 1082, 0, "041125", 0.22)
    size = 102
    left = 960 - 4.35 * size * k
    x = left
    for i, ch in enumerate(text):
        s = age - 0.126 * i - (0.25 if i >= 4 else 0)
        zz = out(s / 0.255)
        width = size * k * (0.68 if ch in "，？" else 1.09)
        if zz > 0:
            g.type(
                ch,
                x + 0.5 * size * k,
                409 + (1.0 - zz) * 34,
                size,
                ICE,
                600,
                SERIF,
                alpha=a * zz,
                scale=k,
            )
        x += zz * width
    pulse = 0.65 + 0.35 * cos(t * 11.1)
    xx = mix(960, x + 9.0, dolly(0.04, 0.45, t)) * a + 960 * (1 - a)
    yy = 409 + 78.0 * (1 - a)
    bright = pulse if t > 2.02 else 1.0
    g.box(xx, yy, 20.0, 148 + (1 - a) * 132, 10, ORANGE, 0.47, 27)
    g.box(xx, yy, 9.0 + (1 - a) * 6.0, 126 + (1 - a) * 132, 3, "ff8a22", bright)
    g.box(xx, yy, 3.4, 126 + (1 - a) * 130, 2, "fff7c8", bright * 0.87)
    g.bloom = 1.01
    g.flare = 0.78
    if t > 3.54:
        pop_sun(g, (t - 3.54) / 0.49, (960, 480))


def pop_sun(g, u, pos):
    g.draw("solar", center=pos, size=1.0 + 2780 * sat(u) ** 3.32, bright=sat(u))


def logo(g, y, size, age=1.6, opacity=1.0, k=1, x=960, color=ICE):
    title(
        g,
        "CrewVela",
        x,
        y,
        size,
        age,
        color=color,
        face=BOLD,
        weight=700,
        space=-0.064,
        opacity=opacity,
        scale=k,
        delay=0.045,
        travel=0.35,
    )


def horizon(g, t):
    sea.solo(g, t)
    g.box(960, 540, 1922, 1082, 0, "fff5d7", S(4.36, 4.0, t) * 0.98)
    op = S(7.72, 7.11, t)
    logo(g, 221, 206, t - 4.02, op, 1.0 + 0.024 * (t - 5))
    title(
        g,
        "本地多 Agent 工作台",
        960,
        389,
        43,
        t - 4.64,
        color="fffefa",
        weight=500,
        space=0.078,
        delay=0.033,
        opacity=op,
    )
    if t > 7.52:
        g.pull_focus(S(7.49, 8.0, t), 1.19, 52.0)
        g.box(960, 540, 1922, 1082, 0, "fff8e8", S(7.71, 8.01, t))


def casting(g, t):
    age = t - 8.0
    paper(g, 0, 0.84)
    z = 1.0 - dolly(-0.16, 0.77, age)
    whip = dolly(3.47, 4.11, age)
    xx = 472 - 771 * whip + 392 * z
    dial(g, xx, 540, 421, 0.23 - age * 0.052 + 1.24 * z, 0.67)
    extrude(
        g,
        "9",
        xx + 12,
        542,
        429 + z * 875 + whip * 144,
        (
            -0.181 + 0.069 * sin(age),
            0.29 + 0.081 * cos(age) - 1.91 * z + whip * 1.4,
            -0.095 + 0.043 * age + z * 0.98,
        ),
    )
    fade = 1.0 - whip
    title(
        g,
        "选择你的 Agent",
        932 + whip * 1176,
        204,
        83,
        age - 0.08,
        space=-0.029,
        opacity=fade,
        anchor=0,
        offset=172,
    )
    left = 937 + whip * 1176
    g.type(
        "9 个系列",
        left,
        322,
        34,
        "8e3e15",
        600,
        SANS,
        3,
        0,
        alpha=S(0.4, 0.95, age) * fade,
    )
    line(
        g,
        left + 181,
        322,
        left + 178 + 594 * S(0.36, 1.12, age),
        322,
        1.6,
        INK,
        0.45 * fade,
    )
    for j, name in enumerate(AGENTS):
        a = out((age - 0.52 - j * 0.069) / 0.66)
        if not a:
            continue
        y = 426 + j // 2 * 104
        x = left + (j % 2) * 425 + 144 * (1.0 - a)
        choice = S(2.05 + j * 0.34, 2.32 + j * 0.34, age) if j < 2 else 0.0
        g.type(
            name,
            x + 53,
            y,
            40 if len(name) < 16 else 36,
            INK,
            600,
            TYPE,
            -1,
            0,
            alpha=a * fade,
        )
        g.box(x + 14, y, 32, 32, 16, INK, 0.49 * a * fade)
        g.box(x + 14, y, 28, 28, 14, "f6f4ee", a * fade)
        if choice:
            s = choice * 20
            g.box(x + 14, y, s * 2, s * 2, s, FIRE if j == 0 else LILAC, fade)
            line(g, x + 5, y, x + 12, y + 7, 4, "ffffff", choice * fade)
            line(g, x + 12, y + 7, x + 24, y - 6, 4, "ffffff", choice * fade)
    g.box(960, 540, 1922, 1082, 0, "fffbec", S(0.28, 0, age) * 0.93)
    if age > 3.64:
        g.box(960, 540, 1922, 1082, 0, INK, whip * 0.89)


def form_group(g, t):
    age = t - 25.0
    paper(g, 0, 0.73)
    ino = dolly(-0.1, 0.68, age)
    close = dolly(2.89, 3.62, age)
    x = 512 - 814 * close
    dial(g, x, 540, 414, 1.682 * (1.0 - ino) + t * 0.067, 0.63)
    extrude(
        g,
        "@",
        x,
        540,
        438 + 849 * (1.0 - ino),
        (0.19, -0.23 - 0.19 * cos(t) + 1.59 * (1 - ino), 0.27 - age * 0.15),
        0.118,
    )
    k = 1.0 - close
    xx = 990 + 1302 * close
    title(
        g,
        "Bots",
        xx - 9,
        292,
        187,
        age - 0.05,
        color=INK,
        face=BOLD,
        space=-0.068,
        opacity=k,
        anchor=0,
    )
    title(
        g,
        "把常用角色拉进群",
        xx,
        488,
        67,
        age - 0.32,
        color=INK,
        opacity=k,
        anchor=0,
        space=-0.045,
    )
    for i, (name, color) in enumerate((("代码审查", BLUE), ("项目简报", ORANGE))):
        a = pop((age - 0.69 - i * 0.26) / 0.72)
        if a <= 0.01:
            continue
        px = xx + 146 + i * 405
        py = 681 + 79 * (1.0 - a) + sin(t * 3.24 + i * 4.0) * 6.9
        badge(
            g,
            px - 39,
            py,
            82 * a,
            color,
            1 if not i else 0,
            blink=S(0.112, 0.01, abs(age - 2.0 - i * 0.29)),
            look=(0.083 * (1 - i * 2), 0.054),
        )
        g.type("@" + name, px - 39, 845, 39, INK, 600, alpha=a * k)
    g.box(960, 540, 1922, 1082, 0, ICE, S(0.26, 0, age) * 0.88)
    g.box(960, 540, 1922, 1082, 0, "0e1d31", S(3.0, 3.52, age))


def home(g, t):
    sea.armada(g, t)
    if t >= 50:
        a = gate(t, 51.42, 55.69, 0.45)
        # Held over the sea, below the horizon, as the camera cranes up.
        h = path(t, (50, 895), (53.7, 906), (55.68, 895))
        g.box(960, h + 19, 2172, 322, 78, "041426", a * 0.67, 118)
        title(
            g,
            "一人掌舵，全队出发。",
            988,
            h,
            92,
            t - 51.58,
            face=SERIF,
            space=0.059,
            scale=1.0 + 0.014 * (t - 52.0),
            color=ICE,
            weight=700,
            opacity=a,
            delay=0.082,
        )
    if t > 55.24:
        pop_sun(g, (t - 55.24) / 0.759, (1040, 257))


def endcard(g, t):
    age = t - 56
    paper(g, 0, 0)
    g.vignette = 0.148
    a = dolly(-0.17, 0.79, age)
    x = 960
    r = 125 + 803 * (1 - a)
    y = 281 - 144 * (1 - a) + sin(age * 2.9) * 7
    mascot.shadow(g, x, 429, r, 0.47 * a)
    mascot.peel(
        g,
        x,
        y,
        r,
        look=(
            0.088 * sin(t * 3.29) * (1 - S(1.67, 2.88, age)),
            0.07 - 0.069 * S(0.91, 2.1, age),
        ),
        tilt=0.097 * cos(age * 2.0),
        blink=S(0.107, 0.018, abs(age - 2.28)),
        smile=0.62,
        spin=0.05 * sin(t * 2.0),
        wind=0.16,
        face=S(0.12, 0.69, age),
    )
    logo(g, 578, 198, age - 0.14, 1.0, 0.992 + 0.006 * age, color=INK)
    title(
        g,
        "多个 Agent，一个工作台。",
        983,
        765,
        53,
        age - 0.54,
        color=INK,
        weight=500,
        space=0.04,
        delay=0.029,
    )
    a = S(0.98, 1.56, age)
    g.type(
        "GitHub   /   token-hunter/CrewVela",
        852,
        932,
        31,
        "535964",
        500,
        MONO,
        -0.86,
        alpha=a,
    )
    line(g, 1189, 916, 1189, 950, 2, INK, a * 0.35)
    g.type("MIT 开源", 1310, 932, 32, "ad3810", 650, alpha=a)
    g.box(960, 540, 1922, 1082, 0, "fff5d7", S(0.38, 0.0, age))


def cover(g):
    sea.armada(g, 54.0, cover=True)
    g.box(474, 300, 924, 438, 149, "0a162b", 0.67, 194)
    logo(g, 229, 203, 2.0, 1.0, 1.0, x=540)
    g.type("多个 Agent，一个工作台。", 532, 396, 49, ICE, 600, SANS, 2.8)
