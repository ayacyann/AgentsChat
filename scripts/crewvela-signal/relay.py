"""Two independent CLI sessions and the round trip to the original agent."""

from math import cos, pi, sin

import cast
import light
from glass import (
    AMBER,
    GREY,
    ICE,
    MINT,
    SOFT,
    TEAL,
    VIOLET,
    Pose,
    heading,
    number_plate,
    panel,
    pointer,
)
from stage import INK, SANS, WHITE, S, dolly, mix


def socket(g, name, x, y, r, angle=0, live=1, t=None):
    t = t if t is not None else g.t
    if r < 0.3:
        return
    color = (1.457, 0.425, 0.095) if name == cast.BOTH[0] else (0.21, 0.59, 1.33)
    tex = number_plate(g, name)
    tex.use(0)
    g.draw(
        "medal",
        halfSize=(r, r),
        pos=(x, y),
        focal=1160,
        tilt=(0.018 * cos(t), angle, 0),
        turntable=t + 0.5,
        progress=live,
        sign=0,
        force=live,
        finish=2.13 * sin(1.48 * t),
        accent=color,
    )


def dock(g, index, t, pose):
    name = cast.BOTH[index]
    k = index + 3
    v = dolly(6.41, 7.59, t)
    if v >= 1:
        return
    px, py, s = pose.loc(-314, -212)
    x = mix(860 + index * 394 + 14 * sin(0.97 * t), px, v)
    y = mix(526 + 16 * sin(0.91 * t + k), py, v) - 119 * sin(pi * v)
    z = (0.94 + 0.05 * cos(1.92 * t + 0.3 * k)) * 1.054
    rad = 108 * z * (1 - v) + 39 * s * v
    socket(
        g,
        name,
        x,
        y,
        rad,
        0.13 * sin(t + k) + 0.47 * sin(v * pi),
        1.0 - S(0.63, 1.0, v),
    )
    g.text(
        cast.display(g, name),
        x,
        y + 132 * z,
        38,
        WHITE,
        500,
        SANS,
        -0.7,
        alpha=1.0 - S(6.42, 6.86, t),
        scale=z,
    )


def terminal(g, t):
    ready = dolly(6.62, 7.71, t)
    opened = dolly(8.97, 10.0, t)
    depart = dolly(12.27, 13.04, t)
    if t < 9.65:
        a = ready * (1.0 - S(8.95, 9.28, t))
        title = Pose(
            960,
            267 + 325 * (1 - ready) - 338 * opened,
            0.988 + 0.012 * sin(t * 1.51),
            (0.036, -0.018, -0.003),
        )
        with panel(
            g, title, 1626, 92, radius=23, lip=2, thickness=6, alpha=a, gloss=0.26
        ) as u:
            u.box(16, 11, 253, 70, 13, "3a3955")
            u.dot(53, 45, 9, VIOLET)
            u.text("星图工作区", 84, 45, 30, WHITE, 600)
            u.text("数据服务", 315, 45, 28, SOFT)
            u.lat("+", 494, 44, 40, GREY)
            u.bar(1444, 45, 1463, 45, 2, GREY)
            u.bar(1552, 35, 1573, 56, 2, GREY)
            u.bar(1552, 56, 1573, 35, 2, GREY)
            for p in [
                (1491, 36, 1510, 36),
                (1491, 36, 1491, 53),
                (1510, 36, 1510, 53),
                (1491, 53, 1510, 53),
            ]:
                u.bar(*p, 2, GREY)
    if t < 9.55:
        heading(
            g,
            "多工作区 · 终端分屏",
            960,
            125 - (1.0 - S(9.39, 9.0, t)) * 127,
            74,
            t - 6.67,
            a=1.0 - S(9.0, 9.33, t),
            step=0.034,
            gap=-0.047,
        )
    if t > 8.9:
        heading(
            g,
            "跨会话通信",
            960,
            137 - 224 * depart,
            93,
            t - 9.22,
            a=1.0 - depart,
            step=0.054,
        )
    units = []
    for i, name in enumerate(cast.BOTH):
        sign = 2 * i - 1
        x = (
            960
            + sign * (405 + 108 * opened + 217 * (1 - ready) + 1136 * depart)
            + 9 * sin(t * 1.9)
        )
        y = (
            614
            + 592 * (1 - ready)
            - 33 * opened
            + 16 * cos(2.62 * t + i)
            + sign * 312 * depart
        )
        z = 0.991 + 0.027 * sin(1.28 * t) - 0.057 * opened - 0.164 * depart
        tilt = (
            0.46 * (1 - ready) + 0.035 * sin(t * 2.6),
            -sign * (0.14 * opened + 0.61 * (1 - ready) + 0.81 * depart),
            sign * (0.028 * opened + 0.19 * (1 - ready) + 0.23 * depart),
        )
        p = Pose(x, y, z, tilt)
        units.append(p)
        with panel(
            g,
            p,
            789,
            566,
            alpha=S(6.76, 7.34, t),
            radius=26,
            lip=3,
            gloss=0.29,
            accent=(1.0, 0.38, 0.14) if i == 0 else (0.27, 0.58, 1.05),
            focus=(1 - ready) * 8 + 8.0 * depart,
            halo=0.39 * opened,
        ) as u:
            c = AMBER if i == 0 else ICE
            u.bar(0, 136, 789, 136)
            u.seat(name, 80, 71, 38, S(7.49, 7.58, t) * (1.0 - S(12.0, 12.16, t)))
            u.member(name, 149, 71, 48)
            u.dot(696, 69, 10, MINT)
            u.mono(">", 46, 203, 42, c, 700)
            if i == 0:
                u.typed(
                    "导出星表，编号统一为三位。",
                    96,
                    201,
                    44,
                    (t - 7.26) / 0.86,
                    weight=600,
                )
                u.mono("read   catalog.ts", 97, 276, 35, SOFT, a=S(7.88, 8.22, t))
                u.mono(
                    "id  /  format",
                    97,
                    367,
                    33,
                    VIOLET,
                    a=S(8.18, 8.51, t) * (1 - S(8.71, 9.05, t)),
                )
                f = S(8.94, 9.56, t)
                u.box(42, 334, 703, 92, 20, "ff8a3b", 0.114 * f)
                u.text("请核对编号格式。", 95, 378, 45, AMBER, 600, a=f)
                u.mono("crewvela_sessions", 91, 484, 29, GREY, a=f)
                u.mono("send", 466, 484, 29, TEAL, a=f)
            else:
                u.mono("stars.csv", 97, 202, 43, ICE, 600)
                # Draw the numeric and Chinese columns with their respective fonts.
                for row, name_cn in enumerate(cast.STAR_NAMES):
                    fade_in = S(7.4 + 0.21 * row, 7.95 + 0.2 * row, t)
                    visible = fade_in if row == 0 else fade_in * (1 - S(9.41, 9.87, t))
                    yy = 275 + 77 * row
                    u.mono(str(row + 1), 103, yy, 38, ICE, a=visible)
                    u.text(name_cn, 230, yy, 41, WHITE, 500, a=visible)
                u.box(43, 334, 702, 92, 20, "68acec", 0.116 * S(10.08, 10.55, t))
                u.typed(
                    "不足三位，左侧补零。", 99, 379, 45, (t - 10.01) / 0.706, ICE, 600
                )
                u.text("例如", 99, 483, 31, SOFT, a=S(10.67, 10.98, t))
                u.text("1   →   001", 225, 482, 40, MINT, 600, a=S(10.76, 11.12, t))
        dock(g, i, t, p)
    if 9.36 < t < 12.67:
        left = units[0].loc(390, 94)
        right = units[1].loc(-390, 94)
        for reverse in (False, True):
            start = 10.79 if reverse else 9.47
            f = S(start, start + 0.85, t)
            if f < 0.002:
                continue
            k = 1.0 - S(12.0, 12.52, t)
            v = +1 if reverse else -1
            a, b = (right, left) if reverse else (left, right)
            x0, y0 = a[:2]
            x1, y1 = b[:2]
            p = light.curve(
                [
                    (x0, y0, -39),
                    (mix(x0, x1, 0.3), y0 + v * 78, 0),
                    ((x0 + x1) / 2, (y0 + y1) / 2 + v * (97 + 13 * sin(3 * t)), 50),
                    (mix(x0, x1, 0.7), y1 + v * 75, 0),
                    (x1, y1, -39),
                ]
            )
            hue = (0.115, 0.35, 1.18) if reverse else (0.96, 0.209, 0.021)
            bright = (0.62, 1.0, 1.61) if reverse else (1.61, 0.84, 0.31)
            light.stream(
                g,
                p,
                24,
                count=217,
                end=f,
                strength=k * (1.41 + 0.28 * sin(t * 5.0)),
                hue=hue,
                accent=bright,
                head=0.34,
                scatter=0.17,
                phase=t * 2.0,
                flow=6.0,
            )
            if f > 0.94:
                light.gleam(g, x1, y1, 0.23 * k, 243, hue, 0.76)
    if t > 11.32:
        v = dolly(11.29, 11.89, t)
        g.text(
            f"已收到{cast.display(g, cast.BOTH[1])}的回复"
            if g.public
            else "已收到 Codex 的回复",
            961,
            925 + (1.0 - v) * 72,
            43,
            MINT,
            500,
            alpha=v * (1 - S(12.18, 12.57, t)),
        )
    if 12.02 < t < 13.01:
        # Pull the original identities off the terminal windows. Both agents
        # retain their screen trajectory while the handover control arrives.
        f = dolly(12.04, 13.01, t)
        for i, p in enumerate(units):
            name = cast.BOTH[i]
            sx, sy, _ = p.loc(-314, -212)
            x = mix(sx, 230 + 309 * i - 734 * (1.0 - dolly(12.29, 13.18, t)), f)
            y = mix(sy, 697 + 18 * sin(t * 1.93), f) - 97 * sin(pi * f)
            socket(
                g,
                name,
                x,
                y,
                44 + f * (89.0 - i * 22),
                0.47 * sin(f * pi) + f * 0.16 * cos(t * 2 + i),
                0.16 + f * (0.84 - 0.72 * i),
            )


def handover(g, t):
    show = dolly(12.29, 13.18, t)
    submit = dolly(14.63, 15.21, t)
    respond = dolly(15.96, 16.81, t)
    leave = dolly(16.94, 17.77, t)
    dx = -2295 * leave
    base = 381 - 734 * (1 - show) + dx
    heading(g, "工作交接", base, 306, 118, t - 12.37, a=show, gap=-0.056)
    heading(
        g,
        "带上历史和改动",
        base,
        444,
        50,
        t - 12.69,
        tone=SOFT,
        a=show * (1 - S(14.55, 14.78, t)),
        weight=500,
    )
    g.text(
        "进展带回原会话",
        base,
        444 + 58 * (1 - submit),
        52,
        AMBER,
        600,
        SANS,
        1.4,
        alpha=S(14.79, 15.12, t),
    )
    y = 697 + 18 * sin(t * 1.93)
    coords = [(base - 151, y), (base + 158, y)]
    data = light.curve(
        [(base - 136, y, 0), (base + 1, y - 37 * sin(3 * t), 0), (base + 155, y, 0)]
    )
    if t > 14.37:
        k = S(14.53, 15.28, t)
        light.stream(g, data, 32, count=139, end=k, strength=0.77, flow=9, head=0.71)
    if t > 15.97:
        data = light.curve([(base + 158, y, 0), (base, y + 72, 21), (base - 151, y, 0)])
        light.stream(
            g,
            data,
            31,
            count=159,
            end=respond,
            strength=0.83,
            flow=9,
            head=0.71,
            hue=(0.198, 0.558, 1.15),
            accent=(0.39, 1.0, 1.43),
        )
    for i, name in enumerate(cast.BOTH):
        a, b = coords[i]
        active = 1.0 - submit + respond if i == 0 else submit - respond
        if t >= 13.01:
            socket(
                g,
                name,
                a,
                b,
                111 + 22 * active,
                0.16 * cos(t * 2 + i),
                0.12 + 0.88 * active,
            )
        g.text(
            cast.display(g, name),
            a,
            b + 156,
            37,
            WHITE,
            500,
            SANS,
            -0.9,
            alpha=S(12.97, 13.25, t),
        )
    a = show
    p = Pose(
        1275 + 1075 * (1 - show) + dx,
        538 + 32 * sin(t * 1.31) + 95 * leave,
        0.94 + 0.042 * sin(1.77 * t) - 0.074 * sin(pi * submit),
        (
            -0.086 + 0.041 * sin(t),
            -0.159 - 0.09 * cos(2.13 * t) + 0.74 * (1 - show),
            -0.015 + 0.028 * sin(t * 1.98),
        ),
    )
    w, h = 971, 718
    with panel(
        g,
        p,
        w,
        h,
        alpha=a,
        focus=9 * (1 - a),
        lip=5,
        thickness=18,
        shine=1.33 * (t - 13.83),
        halo=0.23,
    ) as d:
        d.header("工作交接")
        d.member(cast.BOTH[0], 64, 162, 54)
        d.text("→", 444, 161, 56, AMBER)
        d.member(cast.BOTH[1], 579, 162, 54, ICE)
        rows = (
            ("工作目录", "星图 / 数据服务"),
            ("历史记录", "星表编号统一为三位"),
            ("文件变更", "catalog.ts"),
        )
        for i, (name, body) in enumerate(rows):
            z = 262 + 89 * i
            d.bar(62, z - 46, 899, z - 46, 1.6)
            d.text(name, 65, z, 33, SOFT)
            d.text(body, 324, z, 39, WHITE, 500)
        d.bar(62, 490, 899, 490, 1.6)
        show_preview = 1 - S(14.55, 14.83, t)
        from_agent = S(14.83, 15.07, t) * (1.0 - S(16.13, 16.36, t))
        done = S(16.36, 16.59, t)
        d.text("预览交接内容", 64, 596, 34, SOFT, a=show_preview)
        d.text("已提交到接手终端", 64, 571, 34, MINT, 600, a=from_agent)
        d.text("已补齐三位编号", 64, 639, 34, WHITE, a=S(15.12, 15.45, t) * from_agent)
        d.check(101, 604, 28, c=MINT, a=done)
        d.text("已接回", 156, 602, 47, MINT, 600, a=done)
        tap = 1.0 - 0.055 * max(
            S(0.104, 0, abs(t - 14.58)), S(0.104, 0, abs(t - 16.15))
        )
        d.box(
            691 - 193 * tap, 608 - 46 * tap, 386 * tap, 92 * tap, 21, AMBER, 1 - submit
        )
        d.box(
            691 - 193 * tap,
            608 - 46 * tap,
            386 * tap,
            92 * tap,
            21,
            ICE,
            submit * (1 - respond),
        )
        d.text("确认交接", 691, 608, 42, INK, 700, align=0.5, a=show_preview)
        d.text("接回原会话", 691, 608, 41, INK, 700, align=0.5, a=from_agent)
        d.member(cast.BOTH[0], 693, 607, 43, WHITE, a=done, align=0.5)
    for marker in (14.58, 16.15):
        pointer(g, p, w, h, 702, 605, t - marker, 0.369)
