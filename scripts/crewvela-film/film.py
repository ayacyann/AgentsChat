"""CrewVela · 一人成队. One minute in a warm white studio."""

from math import cos, pi, sin

import chorus
import crew
import desk
import keys
import mascot
import rig
import thread
from mascot import peel, shadow, studio
from rig import blink, contact, hop, move, spring, track
from stage import INK, LATIN, SANS, Art, S, Stage, font, mix, sat
from thread import follow, rope, spline

DURATION = 60


def stage(width):
    g = Stage(width)
    for layer in (mascot, thread, keys, rig, chorus):
        layer.setup(g)
    return g


def mark(g, x, y, size, seconds, scale=1, alpha=1):
    word = "CrewVela"
    ff = font(size, 700, LATIN)
    widths = ff.getWidths(ff.textToGlyphs(word))
    tracking = -0.0554 * size
    start = x - (sum(widths) + (len(word) - 1) * tracking) * 0.5 * scale
    for i, (letter, w) in enumerate(zip(word, widths)):
        a = spring((seconds - 0.047 * i) / 0.79)
        g.text(
            letter,
            start + w * 0.5 * scale,
            y + (1 - a) * size * 0.75 * scale,
            size,
            INK,
            700,
            LATIN,
            alpha=alpha * sat(a * 2),
            tilt=(0.65 * (1 - a), 0.19 * (1 - a), -0.048 * (1 - a)),
            scale=(0.84 + 0.16 * a) * scale,
        )
        start += (w + tracking) * scale


def open_source():
    p = Art(380, 77, 3)
    p.line([(7 + 28, 20), (14, 38), (35, 56)], "ed570c", 5)
    p.line([(6 + 66, 20), (93, 38), (72, 56)], "ed570c", 5)
    p.line([(60, 13), (46, 63)], "ed570c", 5)
    p.txt("MIT", 120, 38, 43, "c9480a", 700, LATIN, track=-1)
    p.dot(222, 39, 3.5, "db581d")
    p.txt("已开源", 245, 37, 39, "c9480a", 700, SANS)
    return p


def first(g, t):
    # Opening dolly and soft landing in the exact composition of the reference.
    off = move(t, 4.47, 5.49)
    if t > 4.96:
        keys.arrange(g, t)
    dx = 1950 * off
    s = 1.0 + 0.017 * sin((t - 3.15) * 1.43)
    if t < 5.55:
        mark(g, 1221 + dx, 466, 214, t - 1.24, s)
        u = spring((t - 1.98) / 0.61)
        g.text(
            "多个 Agent，一个工作台。",
            1244 + dx,
            640 + 51 * (1 - u),
            56,
            INK,
            500,
            SANS,
            1.86,
            alpha=sat(u * 2),
            scale=s,
        )
        q = spring((t - 2.61) / 0.61)
        g.put(
            "license", open_source, 1215 + dx, 278 + 51 * (1 - q), 0.93 * s, sat(q * 2)
        )
    if t <= 4.96:
        r = track(
            t, (0, 806), (0.34, 726), (1.47, 221), (1.95, 242), (3.42, 233), (4.96, 235)
        )
        x = track(
            t, (0, 971), (0.42, 942), (1.47, 563), (2.41, 449), (4.28, 441), (4.96, 462)
        )
        sy = contact(t, 1.46) * contact(t, 1.96, 0.4) - 0.084 * sin(
            pi * move(t, 4.45, 4.96)
        )
        ground = track(
            t, (0, 1357), (0.31, 1344), (0.92, 824), (1.46, 796), (4.96, 787)
        )
        y = (
            ground
            - r * sy
            - hop(t, 1.46, 1.96, 86)
            - hop(t, 1.96, 2.23, 22)
            - hop(t, 0.33, 1.46, 102)
        )
        shadow(g, x, ground + 5, r, 0.91 - 0.32 * hop(t, 1.46, 1.96, 1))
        reveal = move(t, 0.06, 0.48)
        gaze = track(
            t,
            (0, -0.06),
            (0.61, 0.045),
            (1.57, 0.109),
            (2.34, 0.192),
            (3.42, 0.017),
            (4.4, 0.035),
            (4.96, 0.001),
        )
        peel(
            g,
            x,
            y,
            r,
            look=(gaze, -0.056 + 0.046 * cos(t * 2.8)),
            tilt=0.105 * sin(t * 3.2) - 0.151 * (1 - reveal),
            spin=0.13 * cos(t * 2.18),
            squash=sy,
            blink=1.0 - reveal + blink(t, 1.49, 3.32, 4.64),
            smile=0.89 * move(t, 0.26, 0.89),
        )


def bridge(g, t):
    # Two strands leave the switchboard and arrive at the two-member composer.
    if 9.82 < t < 13.2:
        for i in (1, 0):
            u = move(t, 9.89 + i * 0.09, 12.08 + i * 0.16)
            d = move(t, 10.25, 12.21)
            sign = 1 - 2 * i
            path = spline(
                [
                    (-310, 480 + sign * 110, 500),
                    (155, 581 + sign * (205 - 235 * d), 140),
                    (683, 603 + sign * (107 - 283 * d), -219),
                    (1119, 481 + sign * (-165 + 245 * d), 345),
                    (1662, 474 + sign * (160 + 50 * d), -154),
                    (2224, 478 + sign * 72, -480),
                ],
                420,
            )
            x, y, ang = follow(path, u)
            scale = sin(pi * u)
            width = 8.0 + 51.0 * scale
            rope(
                g,
                path,
                width,
                ("f9680b", "8967e2")[i],
                head=u,
                tail=move(t, 10.61 + 0.07 * i, 12.7 + 0.11 * i),
                pulse=u - 0.04,
                spin=-t,
                shadow=0.52,
            )
            if 0 < u < 1:
                peel(
                    g,
                    x,
                    y,
                    35 + 62 * scale,
                    dye=("ff7a05", "9177ec")[i],
                    look=(0.23, 0.0),
                    tilt=-ang * 0.66,
                    spin=t * 0.58,
                    wind=-0.63,
                )


def fleet(g, t):
    # The chat avatar leaves the phone and rides the leading edge of the helix.
    reveal = move(t, 42.8, 43.92)
    orbit = move(t, 44.2, 46.71)
    aim = move(t, 47.71, 49.08)
    flyby = move(t, 49.94, 51.62)
    title = move(t, 52.55, 54.67)
    settle = move(t, 54.69, 56.68)
    height = 530 - 99 * title + 179 * settle
    scale = 1.027 - 0.118 * title - 0.298 * settle + 0.013 * (t - 56.6) * settle
    if 43.65 < t < 55.96:
        chorus.chorus(g, t, 960, height, scale)
    if t < 51.62:
        characters = []
        for j in (-1, 0, 1):
            a = 4.29 * orbit + 1.85 * (t - 44.0) + (j + 1) * 2.094
            enter = move(
                t, 43.86 + (0.3 if j == 1 else 0), 45.14 + (0.22 if j == 1 else 0)
            )
            if j != 0 and not enter:
                continue
            x = 960 + 483 * cos(a)
            y = 547 + 227 * sin(a + 0.36)
            z = 326 * sin(a)
            if j == 0:
                # Individual evolution into a team.
                x = mix(1116 - 156 * reveal, x, orbit)
                z *= orbit
                y = mix(596 - 87 * reveal - hop(t, 42.88, 43.94, 198), y, orbit)
                r = (47 + 163 * reveal) * contact(t, 43.91, 0.5)
                u = S(42.82, 43.02, t)
            else:
                r = 145
                x += j * (1 - enter) * 1080
                u = enter
            if j == 0:
                r *= 1 - aim
                u *= 1 - aim
            else:
                x = mix(x, 960 + j * (383 + 22 * sin(4 * t)), aim)
                y = mix(y, 534 + 44 * sin(3.6 * t + j), aim)
                z *= 1 - aim
                r *= 1.0 - 0.29 * aim
            r *= u * 1700 / (1700 + z)
            x += j * 1300 * flyby
            y -= j * 292 * flyby
            r *= 1 + 2 * flyby
            characters.append((z, x, y, r, j))
        for z, x, y, r, j in sorted(characters, reverse=True):
            if r <= 1:
                continue
            _, dye, style = crew.SQUAD[j + 1]
            shadow(g, x, 728 + z * 0.36, r, 0.53 * (1.0 - orbit))
            peel(
                g,
                x,
                y,
                r,
                dye=dye,
                style=style,
                look=(0.162 * cos(t * 3.21 + j), -0.091 + 0.072 * sin(3 * t)),
                tilt=0.215 * sin(t * 2.81 + j),
                spin=0.21 * sin(t * 3.4 + j),
                wind=0.15 * cos(t * 1.83),
                blink=blink(
                    t, 43.89, 45.42 + j * 0.28, 47.13 + 0.2 * j, 49.29 + 0.19 * j
                ),
                smile=0.88,
            )
    if t >= 52.5:
        f = move(t, 52.45, 53.47) * (1.0 - move(t, 54.4, 55.29))
        g.text(
            "一个人，也有一支队伍。",
            989,
            742 - 18 * f + 268 * settle,
            75,
            INK,
            600,
            SANS,
            4,
            scale=0.934 + 0.066 * f,
            alpha=f,
        )
        q = S(54.57, 55.77, t)
        if q:
            g.text(
                "CrewVela", 960, height, 379, INK, 700, LATIN, -21, scale=scale, alpha=q
            )
    if t >= 55.05:
        group(g, t)


def group(g, t):
    zoom = 0.958 + 0.026 * (t - 56.0)
    for i in (0, 2, 1):
        _, dye, style = crew.SQUAD[i]
        land = [56.69, 56.27, 56.93][i]
        f = move(t, land - 1.13, land - 0.04)
        if not f:
            continue
        r = (112 if i != 1 else 149) * zoom * (1 + 0.014 * sin(t * 4.64 + i))
        u = contact(t, land)
        x = 960 + (i - 1) * (290 * zoom + 443 * (1 - f))
        y = 544 - 141 * zoom - r * u - 675 * (1 - sat((t - land + 1.07) / 1.07) ** 2)
        y -= hop(t, land, land + 0.53, 78) + hop(t, land + 0.53, land + 0.78, 16)
        y -= hop(t, 58.56 + 0.132 * i, 58.98 + 0.132 * i, 39)
        shadow(g, x, 549 - 141 * zoom, r, 0.72 * f)
        peel(
            g,
            x,
            y,
            r,
            dye=dye,
            style=3 if i == 1 else style,
            look=(0.09 * (1 - i) + 0.071 * sin(3 * t + i), -0.017),
            tilt=0.097 * sin(t * 2.93 + i),
            spin=0.056 * sin(t * 2.3 + i),
            squash=u,
            blink=blink(t, land, 57.76 + 0.19 * i, 59.13 + 0.164 * i),
            smile=0.96,
        )
    f = spring((t - 55.77) / 0.91)
    g.text(
        "多个 Agent，一个工作台。",
        985,
        540 + 243 * zoom + 75 * (1 - f),
        57,
        INK,
        500,
        SANS,
        2,
        alpha=sat(f * 2),
        scale=zoom,
    )
    u = spring((t - 56.92) / 0.71)
    g.put(
        "license",
        open_source,
        958,
        540 + 384 * zoom + 44 * (1 - u),
        0.99 * zoom,
        sat(u * 1.8),
    )


def poster(g):
    g.start(3.6)
    studio(g)
    # Cover keeps the title and the cast inside the centre-safe area.
    for i in range(2):
        s = (-1, 1)[i]
        p = spline(
            [
                (960 + s * 1121, 275),
                (960 + s * 903, 554),
                (960 + s * 844, 736),
                (960 + s * 613, 680),
                (960 + s * 266, 702),
                (960 + s * 128, 748),
            ],
            512,
        )
        rope(g, p, 28, ("9877de", "f97915")[i], spin=2.0, shadow=0.45)
    g.text("CrewVela", 960, 218, 228, INK, 700, LATIN, -13)
    g.text("多个 Agent，一个工作台。", 978, 417, 58, INK, 500, SANS, 3)
    for i in (0, 2, 1):
        _, dye, style = crew.SQUAD[i]
        x = 960 + (i - 1) * 411
        r = 212 if i == 1 else 146
        base = 961 - 61 * abs(i - 1)
        shadow(g, x, base, r)
        peel(
            g,
            x,
            base - r,
            r,
            dye=dye,
            style=style,
            look=((1 - i) * 0.09, -0.056),
            smile=0.98,
            tilt=(i - 1) * 0.15,
        )
    g.finish()


def scene(g, t):
    g.start(t)
    studio(g)
    if t < 5.55:
        first(g, t)
    elif t < 11.36:
        keys.arrange(g, t)
    bridge(g, t)
    if 11.46 < t < 19.02:
        desk.parallel(g, t)
    if 17.75 < t < 26.7:
        desk.terminal(g, t)
    if 25.48 < t < 33.08:
        crew.tag(g, t)
    if 31.7 < t < 36.91:
        crew.update(g, t)
    crew.flight(g, t)
    if 37.7 < t < 44.1:
        crew.im(g, t)
    if t > 42.82:
        fleet(g, t)
    g.finish()
