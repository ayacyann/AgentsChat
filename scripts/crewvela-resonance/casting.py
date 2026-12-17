"""Physical opening and reprise. The camera follows the space bar up to the bank of nine pads."""

from math import cos, pi, sin

from groovebox import CHASSIS, PAD_X, play, screw
from letters import (
    CODE,
    GRAPE,
    HEAVY,
    INK,
    LAT,
    LIME,
    MAUVE,
    MELON,
    PAPER,
    WHITE,
    blend,
)
from meter import meter
from players import bounce, peel, rebound
from symbols import ASSIGNS, HUES, NAMES, face
from timing import TAU, gauss, mix, pop, rise, sat, smooth, step, window


def brand(i, x, y, sz, age, ink=INK, vel=GRAPE, z=0.0):
    a = i.measure("Crew", sz, HEAVY, 700, -0.064)
    v = i.measure("Vela", sz, HEAVY, 700, -0.064)
    w = a + v - 0.053 * sz
    for title, col, start, at in [
        ("Crew", ink, -w * 0.5, 0.0),
        ("Vela", vel, w * 0.5 - v, 0.19),
    ]:
        i.text(
            title,
            x + start,
            y,
            sz,
            col,
            700,
            face=HEAVY,
            track=-0.064,
            reveal=(age - at, 0.057, 0.793, sz * 0.71, -0.213),
            z=z,
        )
    return w


def marks(i, x, y, r, age, c=MELON, arcs=9):
    if age < 0.0 or age > 1.25:
        return
    t = rise(0, 1.25, age)
    for j in range(arcs):
        d = TAU * j / arcs + 0.284
        u = r * (0.36 + 0.64 * t)
        v = u + r * 0.126 * (1 - step(0.28, 1.0, age))
        i.line(
            x + u * cos(d),
            y + u * sin(d),
            x + v * cos(d),
            y + v * sin(d),
            3.7 if j % 2 == 0 else 2.1,
            c,
            window(age, 0.0, 1.07, 0.233),
        )


def echo(i, x, y, t, count):
    for k in range(count):
        u = t - 0.5 * k
        if 0 <= u < 1.48:
            r = 139 + 227 * rise(0.0, 1.59, u)
            strength = 0.822 * window(u, 0, 1.256, 0.363)
            for j in range(44):
                a = pi * (j - 3) / 37.0
                a2 = pi * (j - 2) / 37.0
                fade = strength * window(j, -1, 44, 6.5)
                i.line(
                    x + r * cos(a),
                    y + 0.241 * r * sin(a),
                    x + r * cos(a2),
                    y + 0.241 * r * sin(a2),
                    6.81 * (1 - sat(u / 1.35)),
                    MELON if not k else GRAPE,
                    fade,
                )


def opener(m, b):
    m.start()
    g = m.g
    i = g.ink
    close = smooth(4.64, 6.61, b)
    surprise = gauss(b - 1.61, 0.73)
    rise_cam = smooth(10.94, 12.67, b)
    cam = (
        mix(2.274 - 0.171 * b, -0.67 + sin(b * 0.72) * 0.76, close),
        mix(3.37 - 0.311 * smooth(0.5, 4.2, b), 4.2, close) + 5.11 * rise_cam,
        mix(6.13 - 0.347 * surprise - 0.081 * b, 14.63 - 0.215 * (b - 9.0), close)
        - 5.63 * rise_cam,
    )
    aim = (mix(-1.19, 0.0, close), mix(1.51 + 0.127 * gauss(b, 0.76), 1.24, close), 0.0)
    bank = (
        0.031 * cos(b * 0.64) * (1 - close)
        + 0.035 * sin((b - 6) * 0.9) * close
        + rise_cam * 0.365
    )
    offset = (
        389.0 * (1 - close),
        mix(-29.0, 114.0, close) + 23.0 * surprise + 289.0 * rise_cam,
    )
    m.camera(
        cam,
        aim,
        lens=mix(3.077, 3.446, close),
        bank=bank,
        focus=0,
        offset=offset,
        blur=mix(12.2, 4.93, close),
    )
    play(m, b)
    x, y, _ = m.project((PAD_X[1], 0.391, 0.0))
    if b > 5.17:
        spots = [m.project((xx, 0.446, 0)) for xx in PAD_X]
    m.finish()
    # The two strokes land inside two separate acoustic rings.
    echo(i, x, y, b - 1.0, 2)
    if b < 5.96:
        f = 1.0 - smooth(4.56, 5.81, b)
        with i.at(127 - 594 * (1 - f) ** 2, 214 - 57 * (1 - f), a=f * f):
            i.text(
                "按一下空格",
                0,
                0,
                96,
                INK,
                830,
                track=-0.037,
                reveal=(b + 0.31, 0.073, 0.774, 80, 0.08),
            )
            with i.at(0, 156, s=0.95 + 0.05 * pop(1.51, 2.65, b)):
                i.text(
                    "怎么响",
                    -4,
                    0,
                    104,
                    INK,
                    800,
                    track=-0.052,
                    reveal=(b - 1.34, 0.08, 0.782, 86, 0.09),
                )
                i.text(
                    "两声？",
                    306,
                    0,
                    125,
                    GRAPE,
                    870,
                    track=-0.044,
                    reveal=(b - 1.63, 0.082, 0.683, 108, -0.14),
                )
            for j in range(2):
                a = pop(1.0 + 0.5 * j, 1.83 + 0.5 * j, b)
                if a <= 0:
                    continue
                c = MELON if j == 0 else GRAPE
                for k in range(16):
                    h = (
                        7.0
                        + 62.0
                        * gauss(k - 3.0, 1.53)
                        * (0.58 + 0.42 * sin(14 * k + 0.43))
                        + 31 * gauss(k - 6, 3.03)
                    ) * a
                    i.box(6 + 15.8 * k + 263 * j, 297, 9.7, h, 5, c, 0.87)
    else:
        for j, at in ((0, 6.0), (2, 7.0), (3, 8.0)):
            x, y, s = spots[j]
            marks(i, x, y, s * 1.55, b - at, HUES[[0, 0, 1, 2][j]])
        alpha = 1.0 - smooth(11.06, 11.82, b)
        with i.at(
            960, 167 - 533 * rise_cam, s=1.0 + 0.063 * gauss(b - 9.17, 0.5), a=alpha
        ):
            brand(i, 0, 0, 181, b - 7.281)
            i.mid(
                "本地多 Agent 协作工作台",
                4,
                153,
                52,
                INK,
                650,
                track=0.018,
                reveal=(b - 8.171, 0.036, 0.71, 43, 0.0),
            )


def switches(m, b):
    m.start()
    i = m.g.ink
    entry = smooth(11.58, 13.27, b)
    square = smooth(17.487, 19.237, b)
    x = (mix(-2.56, 0.031, entry) + 0.077 * sin((b - 14) * 0.54)) * (1.0 - square)
    z = mix(6.0, 1.84, entry) - 1.599 * square
    aim = (0.0, 0.04, -0.031)
    m.camera(
        (x, 13.96, z),
        aim,
        lens=2.73 + 0.049 * sin((b - 14) * 0.72) * (1.0 - square),
        bank=(0.24 * (1.0 - entry) - 0.012 - 0.061 * sin((b - 13.0) * 0.75))
        * (1.0 - square),
        offset=(0, 75.0),
        blur=3.24,
    )
    m.floor(-0.711, "f9f6ef")
    with m.at(0, 0, 0, rz=0, ry=0.12 * (1 - entry)):
        m.box((0, -0.441, 0), (14.77, 0.484, 6.91), 0.238, "827b8e")
        m.box((0, -0.218, 0), (14.84, 0.46, 7.055), 0.221, CHASSIS)
        for s in (-1, 1):
            for sign in (-1, 1):
                screw(m, s * 7.084, sign * 3.181, 0.018)
            for j in range(17):
                m.box(
                    (s * 6.944, 0.017, (j - 8) * 0.278),
                    (0.237, 0.023, 0.101),
                    0.011,
                    "cac3b9",
                )
            m.disk(
                (s * 6.944, 0.053, -2.738),
                0.149,
                0.161,
                GRAPE if s < 0 else MELON,
                bevel=0.048,
            )
        for j, name in enumerate(NAMES):
            x, z = ((j % 3) - 1) * 4.334, (j // 3 - 1) * 2.12
            m.box((x, 0.037, z), (4.239, 0.111, 2.03), 0.054, "9c9597")
            m.box((x, 0.093, z), (4.162, 0.116, 1.974), 0.056, "342f3d")
            age = b - 12.0 - 0.5 * j
            if age < -0.91:
                continue
            up = max(0.0, -age) * 4.77
            if age > 0:
                up = rebound(age, 0.69)
            touch = 17.0 + ASSIGNS.index(j) * 0.5 if j in ASSIGNS else 999
            selected = step(touch - 0.09, touch + 0.173, b)
            rise_height = 0.481 + up - 0.161 * gauss(b - touch, 0.201)
            c = blend(PAPER, HUES[j] if j != 6 else "c8ec8f", selected)
            tilt = 0.144 * up
            if j in ASSIGNS:
                index = ASSIGNS.index(j)
                move = flip_progress(b, index)
                if move >= 0.5:
                    continue
                xx, yy = flip_center(index, move)
                # At the handoff the cap is edge-on. Reproject the live terminal
                # from the same centre, using the other side of its hinge.
                rise_height += 1.21 * sin(move * pi)
                travel = step(0.0, 0.214, move)
                px = (xx - 960) * (13.96 - rise_height) / (540.0 * 2.73)
                pz = (yy - 615) * (13.96 - rise_height) / (540.0 * 2.73) - 0.031
                x = mix(x, px, travel)
                z = mix(z, pz, travel)
                tilt += -1.551 * move * 2.0
            else:
                rise_height -= smooth(18.914, 20.386, b) * 0.241
            with m.at(x, rise_height, z, rx=tilt, rz=-0.155 * up):
                m.box((0, -0.211, 0), (4.04, 0.425, 1.88), 0.163, c, rough=0.74)
                m.graphic(
                    ("player", j), lambda j=j: face(j), (-1.221, 0.005, -0.069), 1.073
                )
                if j in (4, 8):
                    for row, word in enumerate(name.split()):
                        m.label(
                            word,
                            (0.531, 0.009, -0.229 + 0.471 * row),
                            min(2.4, len(word) * 0.224),
                            INK,
                            face=LAT,
                            weight=700,
                            track=-0.021,
                        )
                else:
                    m.label(
                        name,
                        (0.586, 0.009, 0.019),
                        min(2.354, 0.229 * len(name) + 0.349),
                        INK,
                        face=LAT,
                        weight=700,
                        track=-0.021,
                    )
                m.disk(
                    (1.708, 0.016, -0.693),
                    0.066,
                    0.026,
                    LIME if selected > 0.51 else "d4d3da",
                    glow=selected * 1.79,
                )
                m.label(
                    str(j + 1).zfill(2), (-1.711, 0.012, 0.619), 0.212, INK, face=CODE
                )
    m.finish()
    alpha = window(b, 12.344, 19.4, 0.67)
    with i.at(960.0, 91.0 - 19.0 * (1.0 - alpha), a=alpha):
        i.text("接入", -295, 0, 64, INK, 800, track=-0.037)
        i.text("9 个 Agent 系列", -143, 0, 64, GRAPE, 800, track=-0.031)


def flip_progress(b, index):
    return smooth(18.94 + 0.351 * index, 20.118 + 0.351 * index, b)


def flip_center(index, t):
    j = ASSIGNS[index]
    start = ((j % 3 - 1) * 473.0 + 960, (j // 3 - 1) * 232.0 + 615)
    end = (729.2 + 674.0 * (index % 2), 351.0 + 327.0 * (index // 2))
    return (
        mix(start[0], end[0], t),
        mix(start[1], end[1], t) - (92.0 if index != 2 else -11.0) * sin(pi * t),
    )


def concert(m, b):
    m.start()
    i = m.g.ink
    wide = smooth(114.22, 116.143, b)
    rush = smooth(119.0, 120.46, b)
    cam = (
        mix(0.741, -3.6 + 1.26 * (b - 115), wide),
        mix(3.53, 4.331 + 0.37 * (b - 115), wide),
        mix(6.14, 15.21 - 0.482 * (b - 115), wide) - 7.21 * rush,
    )
    aim = (-1.19 + wide * 1.19, 1.38 + 0.12 * sin(b * pi), 0.0)
    m.camera(
        cam,
        aim,
        lens=3.008 + 0.337 * wide + 0.105 * sin(b * pi) * wide,
        bank=0.045 * sin(b * 1.72) * wide - 0.057 * (1 - wide) - 0.6 * rush,
        offset=(332.0 * (1 - wide), 85 * wide),
        blur=6.3,
    )
    play(m, b, concert=True)
    m.dark = 0.783 + 0.134 * cos(b * pi)
    x, y, _ = m.project((PAD_X[1], 0.433, 0.0))
    m.finish()
    from festival import paper

    paper(m, b)
    echo(i, x, y, b - 113.0, 1)
    a = window(b, 111.88, 114.69, 0.31)
    with i.at(134 - 653 * wide, 295, a=a):
        i.text(
            "按一次。",
            0,
            0,
            117,
            WHITE,
            820,
            track=-0.063,
            reveal=(b - 111.98, 0.047, 0.59, 65, 0.08),
        )
        i.text(
            "响一次。",
            0,
            153,
            117,
            LIME,
            820,
            track=-0.063,
            reveal=(b - 112.938, 0.034, 0.42, 66, -0.09),
        )
    if b >= 114:
        u = window(b, 115.64, 119.74, 0.62)
        i.mid(
            "这次，合拍了。",
            995,
            175,
            112,
            WHITE,
            870,
            track=-0.055,
            a=u,
            reveal=(b - 115.737, 0.072, 0.561, 96, -0.092),
        )
        levels = meter(b)
        for j in range(2):
            for k in range(9):
                h = (12.0 + 126.0 * levels[2 * k + 9 * j] * gauss((k - 4.0), 3.6)) * u
                i.box(292 + j * 1188 + k * 19, 174, 11, h, 6, MAUVE if j else LIME, u)


def sign(m, b, poster=False):
    m.start()
    i = m.g.ink
    t = b - 120
    m.camera(
        (1.42 - 1.03 * smooth(120, 126, b), 2.9, 11.573),
        (0.0, 1.0, 0),
        lens=3.03,
        offset=(-538.0, -32.0),
        blur=3.8,
    )
    m.floor(-0.048, "faf8f0")
    a = pop(-0.33, 0.711, t) if not poster else 1.0
    with m.at(0, 0.82 * (1 - a), 0, s=1.433, ry=0.357):
        peel(
            m,
            b,
            roll=-0.076 + 0.04 * sin(t * 2.7),
            squash=0.993 + bounce(t) * 0.86,
            wink=gauss(t - 5.46, 0.147),
            smile=0.76,
            look=0.119 * sin(0.68 * t),
        )
    m.finish()
    with i.at(1244, 417):
        brand(i, 0, 0, 214, t - 0.064)
        i.mid(
            "多个 Agent，一个工作台。",
            27,
            195,
            60,
            INK,
            600,
            track=0.029,
            reveal=(t - 0.73, 0.047, 0.683, 47, 0.086),
        )
        alpha = step(1.63, 2.27, t)
        with i.at(0, 353 + 36 * (1 - alpha), a=alpha):
            i.box(-320, 0, 181, 66, 15, GRAPE)
            i.mid("MIT 开源", -320, 0, 31, WHITE, 720)
            i.code(
                "github.com/token-hunter/CrewVela", -194, 0, 32, INK, 570, track=-0.047
            )
    if t >= 4.84:
        marks(i, 420, 448, 319, t - 5.08, GRAPE, 13)
