"""From legible CSV rows to a rotating star field, then a two-by-two distribution."""

from math import cos, sin

import cast
import light
import nebula
import orbit
from glass import AMBER, ICE, MINT, SOFT, Pose, heading, panel, point, segment
from relay import socket
from stage import SANS, WHITE, S, dolly

ITEMS = cast.STAR_NAMES


def backdrop(g, t):
    f = dolly(29.12, 29.99, t)
    rush = dolly(31.04, 32.18, t)
    g.flare = 0.88
    g.bloom = 0.61
    orbit.dust(g, 7.1 + 0.41 * (t - 29.0) + rush * 0.98, 0.31 * f, 1 + 6.1 * rush)
    x = 1388 + 431 * (1 - f) - 412 * rush
    y = 548 + 46 * cos(t * 1.64)
    power = f * (1.0 - dolly(31.6, 32.64, t))
    nebula.galaxy(
        g,
        x,
        y,
        681 + 998 * rush,
        spin=1.16 * (t - 29.2),
        angle=1.03 - 0.58 * rush,
        roll=-0.37 + 0.19 * rush,
        power=power * 1.34,
        blur=0.69 + 0.51 * rush,
        drive=0.21 + rush,
        scatter=0.17 * rush,
    )


def table(g, t):
    f = dolly(29.22, 30.02, t)
    leave = dolly(31.04, 31.77, t)
    x = 513 + 1541 * (1 - f) - 1350 * leave
    y = 546 + 17 * sin(t * 2.15)
    z = 0.89 + 0.03 * cos(t * 1.3)
    p = Pose(
        x,
        y,
        z,
        (
            0.054,
            0.137 + 0.11 * sin(t * 1.95) + 0.61 * (1 - f),
            -0.022 + 0.01 * cos(t * 2.37),
        ),
    )
    w, h = 928, 808
    with panel(
        g, p, w, h, alpha=S(29.26, 29.88, t), radius=32, focus=7 * (1 - f), gloss=0.34
    ) as d:
        d.text("表格预览", 58, 74, 50, WHITE, 700)
        d.mono("stars.csv", 861, 78, 36, ICE, align=1)
        d.bar(0, 151, w, 151, 2)
        d.box(49, 216, 827, 426, 18, "92d3ff", 0.044)
        d.box(49, 216, 827, 81, 16, "86c7ff", 0.094)
        for j in range(4):
            d.bar(49, 297 + 115 * j, 875, 297 + 115 * j, 2)
        for x0 in (292, 587):
            d.bar(x0, 216, x0, 643, 2)
        for i, title in enumerate(("编号", "星名", "状态")):
            d.text(title, (169, 435, 733)[i], 256, 33, SOFT, align=0.5)
        for i, name in enumerate(ITEMS):
            y0 = 357 + i * 115
            a = S(29.65 + 0.18 * i, 30.14 + 0.18 * i, t)
            d.mono("00" + str(i + 1), 169, y0, 41, ICE, align=0.5)
            d.text(name, 436, y0, 51, WHITE, 600, align=0.5, a=a)
            d.check(733, y0, 30, MINT, a)
        d.dot(82, 719, 10, MINT)
        d.text("编号已补齐", 120, 718, 35, MINT)
        d.text("3 条记录", 868, 718, 34, SOFT, align=1)
    # A visual link to the illustration, independent of product UI.
    for i, (x1, y1) in enumerate(((1223, 283), (1646, 411), (1479, 819))):
        a = S(29.79 + 0.165 * i, 30.25 + 0.152 * i, t) * (1 - S(31.07, 31.57, t))
        x1 += 37 * cos(1.54 * t + i * 1.93) - 267 * leave
        y1 += 34 * sin(1.38 * t + i * 1.23)
        if a <= 0.001:
            continue
        gleam = 1.26 * a * (1.0 + 0.27 * sin(6.4 * t + i))
        light.gleam(g, x1, y1, gleam, 146, (0.53, 0.93, 1.51), 1.13)
        segment(g, x1, y1, x1 + 30 * a, y1 - 43 * a, 1.8, ICE, a)
        segment(g, x1 + 30 * a, y1 - 43 * a, x1 + 155 * a, y1 - 43 * a, 1.8, ICE, a)
        g.text(ITEMS[i], x1 + 96, y1 - 79, 36, WHITE, 600, SANS, 3, alpha=a)


def distribution(g, t):
    ingress = dolly(31.29, 32.43, t)
    away = dolly(35.09, 36.07, t)
    zoom = 1.0 + 0.033 * sin(1.86 * t)
    nodes = []
    targets = []
    for i in (0, 1):
        sign = 2 * i - 1
        anim = dolly(31.53 + 0.11 * i, 32.55 + 0.04 * i, t)
        x = 549 + 31 * sin(1.93 * t + 0.74 * i) - 1315 * (1 - ingress) - 1286 * away
        y = 539 + sign * 193 * zoom + 0.11 * (x - 549)
        p = Pose(
            x,
            y,
            zoom * (0.89 + 0.113 * ingress),
            (0.072, 0.29 + 0.074 * cos(1.78 * t), -0.019 + 0.015 * sin(t * 1.96)),
        )
        nodes.append(p)
        tx = 1506 + 54 * sin(t * 1.82 + i) - 47 * sign + 1114 * (1 - anim) + 932 * away
        ty = 538 + sign * (218 * zoom + 14)
        targets.append((tx, ty))
    # Four beams cross between the selected asset rows and the two CLI targets.
    for i, p in enumerate(nodes):
        k = t - (32.53 + 0.77 * i)
        for j, (ex, ey) in enumerate(targets):
            sx, sy, _ = p.loc(406.0, 0.0)
            data = light.curve(
                [
                    (sx - 23, sy, -37),
                    (sx + 170, sy + 39 * (2 * j - 1), 107),
                    (ex - 216, ey + 33 * (2 * i - 1), 0.0),
                    (ex - 85, ey, 16),
                ]
            )
            hue = ((1.16, 0.35, 0.04), (0.087, 0.385, 1.1))[i]
            accent = ((1.8, 0.99, 0.36), (0.36, 1.03, 1.6))[i]
            light.stream(
                g,
                data,
                width=32,
                count=178,
                start=S(34.97, 35.55, t),
                end=S(0.078 * j, 0.728 + 0.104 * j, k),
                phase=1.33 * t,
                strength=1.225,
                hue=hue,
                accent=accent,
                head=0.49,
                flow=8.43,
            )
    for i, (x, y) in enumerate(targets):
        active = S(33.09 + 0.13 * i, 33.44 + 0.13 * i, t)
        name = ("Codex", "Claude Code")[i]
        socket(
            g,
            name,
            x,
            y,
            130 * (0.84 + 0.16 * active) * zoom,
            0.31 * sin(t + i * 0.4),
            active,
        )
        g.text(
            cast.display(g, name), x, y + 169, 46, WHITE, 500, SANS, -0.8, scale=zoom
        )
        pulse = S(33.86 + 0.13 * i, 34.18 + 0.13 * i, t)
        if pulse:
            point(g, x + 98, y + 76, 27 * pulse, "6ff7ce")
            segment(g, x + 85, y + 76, x + 94, y + 85, 6, "10261a", pulse)
            segment(g, x + 94, y + 85, x + 110, y + 67, 6, "10261a", pulse)
    for i, p in enumerate(nodes):
        accent = AMBER if i == 0 else ICE
        with panel(
            g,
            p,
            856,
            286,
            radius=32,
            lip=5,
            thickness=22,
            gloss=0.32,
            alpha=ingress,
            shine=(t - 32.49 - 0.87 * i) * 1.51 - 0.38,
            halo=0.46,
            accent=((1.37, 0.57, 0.13), (0.13, 0.61, 1.27))[i],
        ) as u:
            k = 33.16 + i * 0.78
            show = S(k, k + 0.23, t)
            # Both asset rows share a segmented activity meter, filled from the bottom.
            for j in range(8):
                drive = S(k - 0.61 + j * 0.091, k - 0.44 + j * 0.091, t)
                u.box(59, 211 - j * 21, 33, 11, 3, accent, 0.18 + 0.82 * drive)
            u.lat(("Skills", "MCP")[i], 151, 96, 76, WHITE, 700)
            u.text(("批量部署", "服务分配")[i], 404, 99, 55, accent, 600)
            u.mono(("csv-check", "filesystem")[i], 154, 202, 37, SOFT)
            u.text(("已部署", "已加载")[i], 749, 203, 36, MINT, 600, a=show, align=1)
            u.check(784, 203, 16, MINT, show)
    if 31.64 < t < 35.82:
        heading(
            g,
            "一次配置，多端使用",
            960,
            122 + 191 * (1 - ingress) - 351 * away,
            73,
            t - 31.67,
            a=ingress * (1.0 - away),
            gap=0.013,
            step=0.029,
        )
