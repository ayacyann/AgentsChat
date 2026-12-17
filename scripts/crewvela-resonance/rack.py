"""Two miniature audio peripherals, corresponding to Skills and MCP settings."""

from math import sin

from groovebox import GRAPHITE, cable, screw
from letters import (
    CODE,
    GRAPE,
    HEAVY,
    INK,
    LIME,
    MAUVE,
    MELON,
    WHITE,
)
from meter import meter
from players import bounce, player, rebound
from symbols import HUES, NAMES, face, glyph
from timing import gauss, pop, rise, sat, smooth, step
from widgets import FRESH, card, cursor, sub, tag


def module(m, b):
    # Face up on the tabletop. One flash memory cartridge, one dual patch lead.
    m.box((0, -0.246, 0.0), (6.05, 0.41, 7.08), 0.156, "b2adb7")
    m.box((0, -0.071, 0.0), (6.18, 0.27, 7.2), 0.127, "f6f0e9")
    for k in (-1, 1):
        for z in (-3.24, 3.24):
            screw(m, k * 2.773, z, 0.073)
    m.label("CrewVela", (-1.598, 0.067, -3.17), 1.42, INK, face=HEAVY, track=-0.058)
    m.label("CV / 02", (1.61, 0.071, -3.166), 0.934, GRAY, face=CODE)
    m.box((0, 0.071, -1.22), (5.23, 0.18, 2.696), 0.089, "595565")
    m.box((0, 0.169, -1.21), (5.04, 0.053, 2.551), 0.026, "24212c")
    levels = meter(b)
    for j, idx in enumerate((0, 1)):
        x = -1.253 + 2.506 * j
        # Speaker VU marks switch on with each connection. The two discs pop
        # and settle in the order in which they receive the assignment.
        response = gauss(b - 74.167 - 0.5 * j, 0.167) + gauss(
            b - 78.226 - 0.5 * j, 0.166
        )
        m.graphic(
            ("player", idx),
            lambda idx=idx: face(idx),
            (x, 0.212, -1.663),
            1.18 + 0.157 * response,
        )
        for side in (-1, 1):
            fired = step(74.0 + 0.5 * j, 74.27 + 0.5 * j, b)
            for bar in range(6):
                u = (levels[4 + j * 8 + bar * 2] + 0.181 * response) * fired
                m.box(
                    (x + side * (0.63 + 0.074 * bar), 0.219, -1.653),
                    (0.043, 0.021, 0.039 + 0.537 * u),
                    0.01,
                    ("ad8afd" if j else "ff9856") if u > 0.16 else "555063",
                    glow=u * 0.67,
                )
        m.label(NAMES[idx], (x, 0.211, -0.722), 1.478 if not j else 0.91, WHITE)
        for k, tp in enumerate([74.01, 78.01]):
            on = step(tp + 0.5 * j, tp + 0.5 * j + 0.14, b)
            m.box(
                (x - 0.36 + 0.72 * k, 0.214, -0.296),
                (0.544, 0.03, 0.066),
                0.014,
                "5b5767" if not on else LIME if k else MAUVE,
                glow=1.65 * on,
            )
    m.box((0, 0.205, -1.295), (0.013, 0.021, 1.72), 0.004, "727185")
    m.box((-1.296, 0.09, 1.68), (2.53, 0.212, 2.616), 0.105, "86808e")
    m.box((-1.296, 0.201, 1.68), (2.397, 0.077, 2.44), 0.035, "1c1b22")
    z = 1.0 - smooth(72.81, 74.05, b)
    with m.at(
        -1.291,
        0.311 + 2.97 * z + 0.233 * gauss(b - 74.27, 0.145),
        1.644 + 1.4 * z,
        ry=-z * 0.425,
        rz=z * 0.489,
    ):
        m.box((0, 0, 0), (2.28, 0.441, 2.29), 0.163, GRAPE)
        m.box((0, 0.158, 0), (2.201, 0.182, 2.208), 0.085, "8a69f9")
        m.label("Skills", (0, 0.255, -0.154), 1.65, WHITE, face=HEAVY, track=-0.045)
        for j in range(8):
            m.box(
                ((j - 3.5) * 0.211, 0.259, 0.625),
                (0.103, 0.042, 0.243),
                0.015,
                "44319a",
                metal=0.207,
            )
    for k in range(2):
        x = 0.83 + 1.107 * k
        v = 1.0 - smooth(76.89 + 0.5 * k, 78.017 + 0.5 * k, b)
        cross = 6.0 * (1.0 - smooth(76.216 + 0.405 * k, 77.527 + 0.486 * k, b))
        m.disk((x, 0.129, 1.626), 0.477, 0.153, "26212e", 0.056)
        m.disk((x, 0.229, 1.626), 0.398, 0.107, "c6b9a5", 0.036, metal=0.95)
        m.disk((x, 0.276, 1.626), 0.262, 0.054, INK)
        finish = MELON if not k else "9481ff"
        with m.at(
            x + 0.466 * v + cross, 0.28 + 2.11 * v, 1.626 - 0.534 * v, rz=-0.42 * v
        ):
            m.disk((0, -0.277, 0), 0.141, 0.981, "cfbb97", 0.061, metal=0.81)
            m.disk((0, 0.23, 0), 0.277, 0.466, finish, 0.062)
            for j in range(3):
                m.disk((0, 0.436 + 0.062 * j, 0), 0.238, 0.044, GRAPHITE, 0.015)
        cable(
            m,
            (x + 0.653 * v + cross, 0.80 + 1.93 * v, 1.626 - 0.534 * v),
            (x - 0.23 + cross, 2.86 + v, 2.04),
            (x + 1.634, 1.321, 4.5 + 1.91 * k),
            (x + 5.0, -0.133, 4.66 + 1.84 * k),
            0.134,
            finish,
            phase=(1.21 - ((b - 77.905 - k * 0.5) * 1.52) % 1.54)
            if b >= 77.905 + k * 0.5
            else None,
        )
    m.label("MCP", (1.283, 0.077, 0.789), 1.062, INK, face=HEAVY)
    m.label("A      B", (1.341, 0.077, 2.549), 1.25, GRAY, face=CODE)
    for k in range(14):
        u = levels[5 + k] * step(78, 78.67, b)
        m.box(
            (0.112 + 0.171 * k, 0.068, 3.147),
            (0.068, 0.017, 0.211),
            0.008,
            GRAPE if u > 0.48 else GRAY,
            glow=u,
        )


GRAY = "736d71"


def extend(m, b):
    m.start()
    i = m.g.ink

    insert = pop(72.59, 74.16, b)
    sw = smooth(75.98, 77.47, b)
    leave = smooth(80.317, 81.47, b)
    arc = (b - 73.0) / 8.0
    m.camera(
        (2.22 - 3.04 * sw - 1.883 * arc, 14.36 - 0.43 * sw, 7.28 - 1.63 * sw),
        (0, 0.3, 0.11),
        lens=3.12 + 0.147 * sw + 0.184 * arc,
        bank=-0.22 + 0.268 * sw + 0.24 * arc - 0.134 * leave,
        offset=(477 + 1177 * (1.0 - insert) + 1191 * leave, -20),
        blur=4.33,
    )
    m.floor(-0.45, "f7f3ec")
    module(m, b)
    m.finish()
    with i.at(136 - 910 * leave * leave, 192, a=(1.0 - leave) ** 2):
        for j, (head, words, desc) in enumerate(
            [
                ("Skills", "一次分发给多位成员", "从聊天生成草稿"),
                ("MCP", "按成员分配工具", "服务连接正常"),
            ]
        ):
            a = rise(72.74 + 3.31 * j, 73.58 + 3.31 * j, b)
            y = j * 351
            accent = GRAPE if not j else "d94a19"
            with i.at(0, y + 87 * (1.0 - a), a=a):
                i.text(head, 0, 0, 113, accent, 700, face=HEAVY, track=-0.062)
                i.text(words, 2, 121, 68, INK, 770, track=-0.041)
                u = rise(74.11 + 3.769 * j, 74.82 + 3.769 * j, b)
                tag(
                    i,
                    4,
                    232,
                    desc,
                    sz=31,
                    fg=FRESH,
                    bg="def2e9",
                    height=60,
                    r=14,
                    pad=22,
                    a=u,
                )
                i.tick(338, 232, 18, FRESH, u)
        i.line(0, 282, 681 * rise(75.871, 76.75, b), 282, 2, "ccc6c4")


def group(m, b):
    m.start()
    i = m.g.ink
    intro = smooth(80.61, 81.84, b)
    exit = smooth(86.757, 88.217, b)
    m.camera(
        (-0.83, 4.14, 11.98),
        (0, 1.43, 0.0),
        lens=3.65 + 0.115 * sin(b * 0.73),
        bank=-0.044 + 0.073 * exit,
        offset=(398 - 1526 * (1 - intro) - 517 * exit, -85 + 167 * exit),
        blur=4.87,
    )
    m.floor(-0.351, "f8f5f0")
    for j, arrival in enumerate([82.0, 83.0]):
        progress = step(arrival - 0.916, arrival, b)
        x = -1.57 + 3.16 * j
        with m.at(x, -0.176, 0.06, ry=0.116 * (1 - j * 2)):
            m.disk((0, 0, 0), 1.472, 0.352, "c7bfca", 0.144)
            m.disk((0, 0.067, 0), 1.489, 0.238, HUES[j], 0.101)
            m.disk((0, 0.155, 0), 1.368, 0.134, "f9f4eb", 0.059)
            if b > arrival - 0.92:
                lift = (
                    1.0 - sat((b - arrival + 0.91) / 0.91) ** 1.58
                ) * 5.86 + rebound(b - arrival, 0.79)
                with m.at(
                    0,
                    0.219 + lift,
                    0,
                    s=1.346,
                    rz=(1 - progress) * (-0.374 if j else 0.391),
                    stretch=(1, 1.0 + bounce(b - arrival) * 0.56, 1),
                ):
                    player(m, j, b)
    m.finish()
    with i.at(148 - 883 * exit, 266):
        i.text(
            "Bots",
            0,
            0,
            188,
            GRAPE,
            710,
            face=HEAVY,
            track=-0.064,
            reveal=(b - 80.78, 0.081, 0.98, 120, -0.069),
        )
        i.text(
            "把老搭档",
            3,
            204,
            93,
            INK,
            810,
            track=-0.04,
            reveal=(b - 81.29, 0.077, 0.621, 65, 0.026),
        )
        i.text(
            "拉进群。",
            3,
            315,
            93,
            INK,
            810,
            track=-0.04,
            reveal=(b - 81.67, 0.077, 0.621, 65, 0.026),
        )
        i.text("私聊   /   群聊", 4, 438, 35, "66616c", 570, a=step(82.6, 83.224, b))
    enter = pop(83.687, 84.853, b)
    dismiss = smooth(86.78, 87.43, b)
    if enter > 0:
        with i.at(
            1269 - 277 * exit + 170 * dismiss,
            803 + 209 * (1 - enter) + 82 * exit,
            s=enter - 0.111 * exit - 0.178 * dismiss,
            a=enter * (1 - dismiss),
        ):
            card(i, -465, -60, 930, 120, 40, WHITE, "d8d2e8", 0.741)
            for j, (who, t) in enumerate(
                [("@代码审查", 84.025), ("@项目简报", 84.377)]
            ):
                u = pop(t, t + 0.641, b)
                tag(
                    i,
                    -422 + 233 * j,
                    0,
                    who,
                    fg=GRAPE,
                    bg="eae4fe",
                    sz=37,
                    height=69,
                    r=19,
                    a=u,
                )
            i.text("准备发布。", 82, -1, 38, INK, 610, a=rise(84.58, 85.012, b))
            i.disk(392, 0, 39, GRAPE)
            glyph(i, "send", 392, 0, 42, WHITE)
            cursor(i, b, 85.581, 397, 1, -84, 61, 74, 0.57, 0.57, True)
    sub(i, b, 81.31, 87.969, "Bots 群聊", "按职责分派，也能用 @ 点名。", True, 986)
