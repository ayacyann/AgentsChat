"""Release room. A toolbox, a prerequisite, a receipt, the local digest and the group reply."""

from math import cos, sin

import sea
from current import threads
from engine import (
    BOLD,
    FIRE,
    GREEN,
    ICE,
    INK,
    LILAC,
    MONO,
    SANS,
    SERIF,
    Art,
    Pose,
    S,
    dolly,
    mix,
    out,
    panel,
    pointer,
    pop,
)
from titles import BLUE, ORANGE, pop_sun
from typecase import badge, line, paper, title

TOOLS = ("跨会话搜索", "任务模板", "Bot 日报", "漏跑核对", "执行明细", "共享任务")
GREY = "536177"
FADE = "d6dae2"
PLUM = "5142bb"


def toolbox_icon(which, ink):
    a = Art(64, 64, 3)

    def bar(*coords, w=3.7):
        a.line(list(zip(coords[::2], coords[1::2])), ink, w)

    if which == 0:
        a.dot(28, 28, 18, ink, 1, 3.7)
        bar(41, 41, 55, 55)
    elif which == 1:
        bar(15, 55, 15, 10, 49, 10, 49, 55, 32, 43, 15, 55)
    elif which == 2:
        a.rect(9, 13, 46, 41, 6, ink, 1, 3.5)
        bar(9, 25, 55, 25)
        for x in (21, 43):
            bar(x, 8, x, 18)
        for y in (34, 44):
            for x in (21, 32, 43):
                a.dot(x, y, 2, ink)
    elif which == 3:
        a.dot(32, 32, 22, ink, 1, 3.5)
        bar(32, 18, 32, 32, 43, 38)
    elif which == 4:
        a.rect(13, 11, 38, 45, 5, ink, 1, 3.6)
        a.rect(24, 7, 16, 9, 3, "fafafa")
        a.rect(24, 7, 16, 9, 3, ink, 1, 3.4)
        for y in (28, 39):
            bar(23, y, 41, y)
    else:
        for y in (19, 42):
            bar(6, y, 11, y + 5, 21, y - 6)
            bar(30, y, 55, y)
    return a


def toolbox(g, t):
    age = t - 28.5
    a = dolly(-0.29, 0.59, age)
    z = dolly(2.39, 3.13, age)
    paper(g, 1)
    threads(g, 0.77)
    g.bloom = 0.58
    g.flare = 0.12
    g.box(398, 520, 890, 775, 150, "0c1a2b", a * (1 - z) * 0.68, 158)
    pose = Pose(
        1304 + 1200 * (1 - a) - 346 * z,
        548 + 43 * (1 - a),
        0.947 + 0.046 * age + 0.25 * z,
        (-0.058 + 0.079 * z, 0.15 - 0.069 * age - 1.09 * z, 0.019 - 0.063 * (1 - a)),
    )
    alpha = (1.0 - z) * a
    title(
        g,
        "发布群",
        171,
        402,
        107,
        age + 0.09,
        color=ICE,
        space=-0.035,
        anchor=0,
        opacity=alpha,
    )
    g.type("Bots", 176, 246, 55, "ff975b", 700, BOLD, -2, 0, alpha=alpha)
    for i, (tone, who) in enumerate(((BLUE, "代码审查"), (ORANGE, "项目简报"))):
        k = pop((age - 0.058 - i * 0.174) / 0.63)
        x = 276 + i * 303 - 682 * z
        y = 641 + 57 * (1.0 - k) + 6 * sin(t * 3.3 + 0.7 * i)
        badge(
            g,
            x,
            y,
            84 * k,
            tone,
            1 - i,
            S(0.087, 0.012, abs(age - 1.81 - 0.247 * i)),
            (0.113, -0.04),
        )
        g.type(who, x, 813, 35, ICE, 500, alpha=k * (1 - z))
    w, h = 745, 815
    with panel(
        g,
        pose,
        w,
        h,
        day=1,
        alpha=alpha,
        thickness=16,
        lip=3,
        gloss=0.13,
        shine=age * 0.83 - 0.69,
        accent=(0.36, 0.27, 0.78),
    ) as d:
        d.text("Bot 功能", 69, 90, 54, INK, 700)
        d.bar(652, 73, 680, 101, 3.6, INK)
        d.bar(680, 73, 652, 101, 3.6, INK)
        d.bar(62, 159, 684, 159, 2, FADE)
        for i, name in enumerate(TOOLS):
            k = out((age - i * 0.072 - 0.09) / 0.51)
            y = 222 + 103 * i + 41 * (1 - k)
            f = S(1.66, 2.1, age) if i == 5 else 0
            if f:
                d.box(40, y - 45, 660, 90, 17, "e4e1fa", f)
            c = PLUM if f > 0.3 else INK
            d.put(("tool", i, c), lambda i=i, c=c: toolbox_icon(i, c), 93, y, 0.78, k)
            d.text(name, 156, y, 39, c, 600, a=k)
            d.bar(636, y - 10, 646, y, 3, c, 0.69 * k)
            d.bar(646, y, 636, y + 10, 3, c, 0.69 * k)
    pointer(g, pose, w, h, 427, 736, age - 2.36, wait=0.6)


def task(g, t):
    age = t - 31.5
    a = dolly(-0.29, 0.67, age)
    follow = dolly(1.1, 3.03, age)
    end = dolly(4.42, 5.21, age)
    paper(g, 1)
    threads(g, 0.68)
    g.bloom = 0.19
    w, h = 1472, 816
    pose = Pose(
        956 + 383 * (1 - a) - 22 * follow - 2411 * end,
        548 - 8 * follow + 11 * sin(age * 1.2),
        1.061 + 0.095 * follow + 0.08 * end,
        (
            -0.077 + 0.1 * follow,
            1.23 * (1 - a) - 0.105 + 0.159 * follow,
            -0.021 + 0.036 * follow - 0.2 * end,
        ),
    )
    with panel(
        g,
        pose,
        w,
        h,
        day=1,
        alpha=a,
        thickness=15,
        lip=3,
        radius=39,
        gloss=0.12,
        shine=-1.0 + age * 0.43,
    ) as d:
        d.put(("tool", 5, PLUM), lambda: toolbox_icon(5, PLUM), 104, 93, 0.97)
        d.text("共享任务", 166, 92, 59, INK, 700)
        d.text("发布群", 1372, 94, 37, GREY, 500, align=1)
        d.bar(80, 173, 1391, 173, 2, FADE)
        d.text("任务", 216, 228, 30, GREY)
        d.text("负责人", 751, 228, 30, GREY)
        d.text("状态", 1199, 228, 30, GREY)
        first = S(0.84, 1.27, age)
        dispatch = S(2.54, 2.8, age)
        done = S(3.62, 3.98, age)
        d.bar(120, 343, 120, 537, 5, FADE)
        d.bar(120, 343, 120, 343 + 194 * first, 5, "26a989", first)
        for j, (name, who, tone, check) in enumerate(
            (
                ("核对夜间航线", "代码审查", BLUE, first),
                ("撰写发布说明", "项目简报", ORANGE, done),
            )
        ):
            y = 339 + j * 196
            d.dot(120, y, 37, GREEN if check > 0.55 else "dfe2eb")
            d.mono(f"0{j + 1}", 120, y, 31, INK, 600, align=0.5, a=1 - check)
            d.check(120, y, 23, "ffffff", check)
            d.text(name, 213, y - 7, 49, INK, 600)
            if j:
                d.text("前置任务", 215, y + 65, 27, GREY)
                d.text("核对夜间航线", 356, y + 65, 27, PLUM, 600)
            d.dot(768, y - 3, 11, tone)
            d.text(who, 799, y - 5, 38, INK, 600)
            if j:
                d.text("等待前置", 1159, y, 38, "955423", 600, a=1 - first)
                d.text("待开始", 1177, y, 38, GREY, 600, a=first * (1 - dispatch))
                d.text("执行中", 1177, y, 38, PLUM, 600, a=dispatch * (1 - done))
            else:
                d.text("执行中", 1177, y, 38, PLUM, 600, a=1 - first)
            d.text("已完成", 1177, y, 38, GREEN, 650, a=check)
        d.bar(207, 426, 1374, 426, 1.6, FADE)
        d.bar(80, 654, 1391, 654, 2, FADE)
        d.text("2 项任务", 87, 733, 30, GREY)
        d.box(961, 682, 417, 99, 21, "9099a9", 1 - first)
        d.box(961, 682, 417, 99, 21, PLUM, first * (1 - dispatch) + done)
        d.text(
            "派发给负责人", 1169, 729, 38, "ffffff", 600, align=0.5, a=1.0 - dispatch
        )
        d.text(
            "已派发给负责人",
            1169,
            729,
            36,
            GREEN,
            600,
            align=0.5,
            a=dispatch * (1 - done),
        )
        d.text("查看执行明细", 1169, 729, 38, "ffffff", 600, align=0.5, a=done)
    pointer(g, pose, w, h, 1206, 732, age - 2.52, wait=0.64)
    pointer(g, pose, w, h, 1167, 731, age - 4.45, wait=0.56)


def page_corner(d, w, h):
    for k in range(7):
        d.bar(w - 60 + k * 4, 42, w - 42, 60 - k * 4, 2, "acb1b6", 0.45)
    d.bar(69, h - 86, w - 72, h - 86, 2, "abb2b6")


def receipt(g, t):
    age = t - 36.5
    paper(g, 1)
    r = dolly(2.75, 3.85, age)
    threads(g, 0.68 + 0.18 * r, r)
    a = out((age + 0.06) / 0.79)
    leave = dolly(2.99, 3.65, age)
    x = 150 - 958 * leave
    g.box(x + 326, 540, 1090, 1070, 187, "0a1425", 0.75 * a, 156)
    title(g, "执行明细", x, 215, 78, age + 0.088, color=ICE, space=-0.018, anchor=0)
    line(g, x, 320, x + 631 * a, 320, 2, "ced5e1", 0.46)
    for i, (key, value) in enumerate(
        [
            ("负责人", "项目简报"),
            ("耗时", "38 秒"),
            ("状态", "已完成"),
            ("产物", "CHANGELOG.md"),
        ]
    ):
        y = 431 + i * 129
        k = out((age - 0.03 - i * 0.124) / 0.6)
        g.type(key, x, y, 38, "b6c9d9", 500, SANS, 0, 0, alpha=k)
        g.type(
            value,
            x + 196 + 64 * (1 - k),
            y,
            46,
            "82ebca" if i == 2 else ICE,
            600,
            MONO if i == 3 else SANS,
            -1,
            0,
            alpha=k,
        )
    u = out((age - 0.36) / 0.94)
    p = Pose(
        1351 + 881 * (1 - u) - 400 * leave,
        545 + 46 * (1 - u) - 1596 * leave,
        1.04 + 0.038 * age,
        (-0.059, 0.86 * (1 - u) - 0.108, 0.081 - 0.014 * age + 0.26 * leave),
    )
    w, h = 684, 779
    with panel(
        g, p, w, h, alpha=u, day=1, gloss=0.092, thickness=4, lip=1.5, radius=13
    ) as d:
        d.mono("CHANGELOG.md", 65, 80, 28, GREY)
        page_corner(d, w, h)
        d.bar(65, 128, 618, 128, 3, INK)
        d.text("发布说明", 64, 211, 63, INK, 700, face=SERIF)
        d.text("夜间航线改用琥珀色。", 66, 336, 40, INK, 600, cut=S(0.91, 1.85, age))
        d.text("白天保留原来的线色。", 66, 414, 40, INK, 500, cut=S(1.31, 2.13, age))
        for j in range(45):
            k = j / 44.0
            v = S(1.49, 2.28, age)
            if k <= v:

                def pos(u):
                    return (89 + 505 * u, 569 + 32 * cos(9.4248 * u) - u * 11)

                d.bar(*pos(k), *pos(k + 0.023), 6, FIRE)
        d.dot(89, 601, 11, FIRE, S(1.4, 1.68, age))
        d.dot(594, 526, 11, FIRE, S(2.17, 2.4, age))
        d.mono("01", 616, 729, 21, GREY, align=1)


def digest(g, t):
    age = t - 40
    paper(g, 1)
    threads(g, 0.856 * (1 - S(3.18, 4.02, age)), 1.0)
    g.bloom = 0.44
    a = dolly(-0.24, 0.76, age)
    leave = dolly(3.37, 4.12, age)
    s = 1.13 + 0.045 * age
    x = 960 + 134 * (1 - a) + 1774 * leave
    y = 533 + 1112 * (1 - a)
    pose = Pose(
        x,
        y,
        s,
        (
            -0.27 * (1 - a) + 0.058,
            0.31 - 0.097 * age - 1.1 * leave,
            -0.074 + 0.019 * age + 0.18 * leave,
        ),
    )
    w, h = 1180, 739
    with panel(
        g, pose, w, h, alpha=a, day=1, thickness=5, radius=18, lip=2, gloss=0.15
    ) as d:
        d.text("Bot 日报", 79, 101, 70, INK, 700, face=SERIF)
        d.text("发布群", 1098, 96, 35, GREY, 600, align=1)
        d.bar(79, 185, 1096, 185, 4, INK)
        d.bar(79, 194, 1096, 194, 1.4, INK)
        for j, (label, number) in enumerate(
            [("已完成", "02"), ("失败与异常", "00"), ("待处理", "00")]
        ):
            xx = 226 + j * 369
            k = out((age - 0.45 - 0.179 * j) / 0.63)
            d.text(label, xx, 271, 36, INK, 600, align=0.5)
            d.lat(
                number,
                xx,
                384 + 44 * (1.0 - k),
                119,
                GREEN if not j else INK,
                700,
                align=0.5,
                a=k,
            )
            if j < 2:
                d.bar(xx + 182, 251, xx + 182, 453, 1.6, "b4bdc3")
        d.bar(79, 503, 1096, 503, 2, "adb5c5")
        for j, name in enumerate(("核对夜间航线", "撰写发布说明")):
            yy = 563 + 80 * j
            k = S(1.11 + j * 0.19, 1.52 + j * 0.19, age)
            d.check(108, yy, 20, GREEN, k)
            d.text(name, 158, yy, 38, INK, 500, a=k)
            d.text(("代码审查", "项目简报")[j], 1089, yy, 31, GREY, 500, a=k, align=1)
    if age > 3.62:
        g.pull_focus(0.75 * leave, 0.91, 19.0)


def im(g, t):
    age = t - 44.0
    sea.draw(
        g,
        (0.7 + age * 0.25, 1.0, 10.0),
        (0.3, 1.3, 0),
        1.82,
        0.47,
        0.47,
        0.132,
        0.081,
        0,
    )
    g.pull_focus(0.98, 0.61, 35.0)
    g.box(960, 540, 1922, 1082, 0, "0c1c2c", S(0.58, -0.09, age) * 0.82)
    g.bloom = 0.068
    a = out((age + 0.1) / 0.91)
    leave = dolly(3.43, 4.13, age)
    w, h = 1382, 754
    p = Pose(
        946 - 1931 * (1 - a) + 122 * leave,
        545 + 49 * (1 - a),
        0.997 + 0.034 * age + 1.07 * leave,
        (0.046, 0.67 * (1 - a) - 0.126 + 0.054 * age, 0.045 - 0.022 * age),
    )
    with panel(
        g,
        p,
        w,
        h,
        day=1,
        alpha=a * (1 - leave),
        thickness=13,
        radius=47,
        lip=4,
        gloss=0.13,
    ) as d:
        d.text("飞书群", 82, 99, 56, INK, 700)
        d.text("航海图项目组", 320, 105, 36, GREY)
        d.bar(81, 190, 1298, 190, 2, FADE)
        for j in range(3):
            d.dot(1226 + 22 * j, 98, 5, INK)
        k = out((age - 0.28) / 0.64)
        d.box(408, 249 + 45 * (1 - k), 875, 126, 33, "deebff", k)
        d.text("@CrewVela", 465, 309 + 45 * (1 - k), 50, "245de0", 600, a=k)
        d.text("可以发布了吗？", 780, 309 + 45 * (1 - k), 50, INK, 600, a=k)
        r = out((age - 1.18) / 0.46)
        d.text("CrewVela", 254, 466 + 45 * (1 - r), 35, GREY, 600, a=r)
        d.box(256, 525, 8, 111, 4, LILAC, r)
        d.text(
            "检查通过，发布说明已备好。", 303, 579, 56, INK, 600, cut=S(1.42, 2.42, age)
        )
    xx, yy, r = p.loc(152 - w * 0.5, 533 - h * 0.5)
    u = pop((age - 1.04) / 0.61) * (1 - leave)
    badge(
        g,
        xx,
        yy,
        69 * r * u,
        ORANGE,
        0,
        S(0.109, 0.01, abs(age - 2.66)),
        (0.091, -0.023),
    )
    if age > 3.54:
        pop_sun(g, (age - 3.54) / 0.46, (mix(xx, 563.0, leave), yy))


def draw(g, t):
    if t < 31.5:
        toolbox(g, t)
    elif t < 36.5:
        task(g, t)
    elif t < 40:
        receipt(g, t)
    elif t < 44:
        digest(g, t)
    else:
        im(g, t)
