"""Sound effects synthesized at the point of impact. Positions are in quarter notes."""

import numpy as np
from instruments import env, freq, sin, smooth, soft, time
from timing import BEAT, HITS, RATE


def button(h, b, pan=0, db=-18, pitch=1.0, length=0.16):
    # Switch bottom-out, two short cap resonances, and a quieter upstroke.
    for i in range(2):
        x = time(0.109)
        k = pitch * (1.0 + 0.28 * i)
        buzz = h.noise(x, 1300, 6900) * 0.468 * np.exp(-216 * x)
        frame = h.noise(x, 131, 816) * 0.54 * np.exp(-96 * x)
        for n, a, decay in [
            (319, 0.59, 74),
            (618, 0.347, 59),
            (1098, 0.379, 140),
            (2425, 0.162, 272),
            (4032, 0.183, 112),
        ]:
            buzz += (
                a
                * sin(x * n * k + 0.024 * (1.0 - np.exp(-x * 561)))
                * np.exp(-x * decay)
            )
        h.add(
            b + length * i,
            (buzz + frame) * env(x, 0.00043, 0.015),
            db - i * 6.6,
            pan,
            name="fx",
            room=0.32,
            event=None if i else "key",
        )


def latch(h, b, tone, db=-16, pan=0.0, hollow=0.73):
    x = time(0.334)
    f = freq(tone)
    p = f * x + hollow * (1.0 - np.exp(-x * 63))
    z = (
        sin(p)
        + 0.362 * sin(2.06 * p) * np.exp(-32 * x)
        + 0.138 * sin(3.13 * p) * np.exp(-71 * x)
    )
    tap = h.noise(x, 342, 5746) * 0.259 * np.exp(-x * 119)
    h.add(
        b,
        (z + tap) * env(x, 0.00127, 0.025, 18.0),
        db,
        pan,
        name="fx",
        room=0.27,
        event="snap",
    )
    h.add(
        b + 0.09,
        sin(p * 0.51) * env(x, 0.0019, 0.04, 22.0),
        db - 7,
        pan,
        name="fx",
        room=0.196,
    )


def zipline(h, arrival, d, db=-20.0, direction=1.0, pitch=1.0, low=False):
    # The high edge overtakes the low edge of the stereo image.
    x = time(d * BEAT)
    u = x / x[-1]
    main = smooth(u / 0.743) * smooth((1.0 - u) / 0.32)
    center = np.exp(-(((u - 0.682) / 0.188) ** 2))
    cut = h.rng.uniform(0.78, 1.39)
    base = h.noise(x, 76, 361 * cut if low else 864 * cut)
    air = h.noise(x, 788, 5630 * cut)
    top = h.noise(x, 5031, 13600) * 0.156
    note = sin((174 * x + 572 * x * u) * pitch * cut + 0.18 * sin(2.43 * x)) * 0.127
    y = main * (base * (0.659 if low else 0.468) + (air * 0.319 + top) * center + note)
    if pitch > 1:
        y *= sin(15.0 * x) * 0.15 + 0.86
    for side in (-1, 1):
        amp = 0.548 + side * direction * (u - 0.63) * 0.912
        h.add(
            arrival - 0.693 * d,
            y * amp,
            db,
            0.936 * side,
            name="fx",
            lag=0.0038 * side,
            room=0.218,
            event="whoosh" if side < 0 else None,
        )


def chirp(h, b, d, pan=0.0, db=-19.0, up=1):
    x = time(BEAT * d)
    y = x / x[-1]
    f = 252 + 188 * smooth(y / 0.72) + 731 * smooth((y - 0.44) / 0.57)
    if up == -1:
        f = f[::-1]
    p = np.cumsum(f) / RATE
    data = (sin(p + 0.03 * sin(p * 2.0)) + sin(p * 2.01) * 0.169) * np.sin(
        np.pi * y
    ) ** 2
    for side in (-1, 1):
        h.add(
            b,
            data * (0.52 + (y - 0.5) * side * up),
            db,
            0.756 * side + pan,
            name="fx",
            echo=0.16,
            room=0.21,
            event="transfer" if side == 1 else None,
        )


def windup(h, b, d, db):
    x = time(d * BEAT)
    u = x / x[-1]
    for i in (-1, 1):
        f = 110 * (1 + u) * np.exp2(2.5 * u + 0.0051 * i)
        p = np.cumsum(f) / RATE
        riser = (
            0.194 * (sin(p) + 0.38 * sin(0.5 * p))
            + 0.66 * h.noise(x, 432, 2188)
            + 0.19 * h.noise(x, 2906, 12944)
        )
        h.add(
            b - d,
            riser * u**2.77 * smooth((1.0 - u) / 0.105),
            db,
            i * 0.69,
            name="fx",
            room=0.196,
        )


def sparkle(h, b, db=-20.0, pan=0.0, key=77, triad=False):
    for j, off in enumerate((0, 7, 12) if triad else (0,)):
        x = time(0.583)
        p = freq(key + off) * x
        tone = (
            sin(p)
            + 0.28 * sin(2.015 * p) * np.exp(-x * 7.0)
            + 0.095 * sin(4.24 * p) * np.exp(-x * 13.0)
        )
        h.add(
            b + j * 0.126,
            tone * env(x, 0.0025, 0.112, 8.3),
            db - 1.8 * j,
            pan + j * 0.1,
            name="fx",
            far=0.45,
            echo=0.145,
            event="ok",
        )


def stamp(h, b, db):
    x = time(0.76)
    p = 44.12 * x + 3.18 * (1.0 - np.exp(-x * 25.0)) + 0.94 * (1.0 - np.exp(-147 * x))
    w = sin(p) + 0.44 * sin(2.023 * p) * np.exp(-x * 5.6) + 0.13 * sin(p * 3.03)
    y = soft(w + 0.32 * h.noise(x, 45, 306), 0.92) * env(x, 0.0017, 0.22, 6.17)
    h.add(b, y, db, name="fx", room=0.278, far=0.23, event="lock")
    h.add(
        b,
        h.noise(x, 461, 4411) * env(x, 0.0014, 0.125, 28.0),
        db - 9.87,
        name="fx",
        far=0.43,
    )
    for s in (-1, 1):
        z = h.noise(x, 208, 2529) * env(x, 0.031, 0.202, 7.6)
        h.add(b + 0.076, z, db - 14.0, pan=s * 0.737, name="fx", far=0.18)


def stop(h, b, lenbeats, db):
    x = time(lenbeats * BEAT)
    u = x / x[-1]
    f = 479 * np.exp(-3.93 * u)
    p = np.cumsum(f) / RATE
    y = sin(p + 0.17 * sin(3 * p)) + 0.37 * sin(2 * p) + 0.173 * sin(3.98 * p)
    worn = h.noise(x, 181, 4127) * (0.17 + 0.113 * sin(p * 0.13))
    h.add(
        b,
        (0.73 * y + worn) * env(x, 0.008, 0.036, 2.72),
        db,
        -0.162,
        name="fx",
        room=0.169,
        event="stop",
    )


def play(h):
    # Only the two diegetic thumps sound during the opening demonstration.
    button(h, 1, 0, -13.7, 0.613, 0.48)
    h.kick(1.0, -9.81, 0.21, fx=True, event="space")
    h.kick(1.5, -11.45, 0.21, fx=True, event="echo")
    latch(h, 1.5, 50, -22.8, 0.31)
    stop(h, 4.73, 0.81, -16.3)
    zipline(h, 0.79, 0.82, -24.1, 1)
    for b, tone, pan in [(6, 61, -0.5), (7, 68, 0.42), (8, 73, 0.66)]:
        zipline(h, b - 0.11, 0.448, -26.3, -np.sign(pan), 1.3)
        latch(h, b, tone, -14.37, pan)
    # Two bars of toy keys lock into the workspace grid.
    for j in range(9):
        b = 12.0 + j * 0.5
        button(h, b, -0.51 + 0.51 * (j % 3), -17.1, 1.24 - 0.057 * j)
        latch(
            h,
            b,
            (68, 65, 63, 65, 68, 70, 72, 75, 77)[j],
            -22.49,
            -0.44 + 0.437 * (j % 3),
        )
    for j, b in enumerate((17.0, 17.5, 18.0, 18.5)):
        button(h, b, -0.37 + 0.22 * j, -16.69, 0.97 + 0.147 * j)
    for j, b in enumerate((20.0, 20.5, 21.0, 21.5)):
        latch(h, b, (53, 60, 65, 68)[j], -17.86, -0.39 + 0.76 * (j % 2))
    for at, num, pan in (
        (25.14, 8, -0.38),
        (30.37, 7, 0.42),
        (41.99, 6, 0.12),
        (44.24, 6, 0.1),
        (59.715, 5, 0.03),
        (85.03, 5, -0.18),
        (107.01, 6, 0.38),
    ):
        for j in range(num):
            button(
                h,
                at + 0.123 * j + h.rng.uniform(-0.017, 0.017),
                pan,
                -24.0 + 2.0 * np.cos(j),
                h.rng.uniform(0.77, 1.46),
                0.069,
            )
    for b, d, db, sign in [
        (5.87, 0.724, -19.11, -1),
        (8.92, 0.71, -21, 1),
        (11.947, 1.22, -16, -1),
        (19.918, 1.27, -16, 1),
        (24.84, 1.07, -19.7, -1),
        (28.71, 1.37, -20.4, 1),
        (33.21, 1.17, -21.3, -1),
        (35.08, 0.77, -18, 1),
        (37.01, 0.52, -24, 1),
        (41.0, 1.05, -17.9, -1),
        (43.91, 1.32, -19, 1),
        (47.11, 0.51, -26, -1),
        (48.13, 0.5, -26, 1),
        (52.053, 0.78, -21, -1),
        (55.287, 0.55, -22, 1),
        (56.18, 0.81, -21, -1),
        (60.98, 1.22, -20.6, 1),
        (66.0, 0.99, -19.7, -1),
        (69.0, 0.62, -23.84, 1),
        (72.91, 1.345, -18.09, -1),
        (76.394, 0.84, -21.57, 1),
        (80.948, 1.283, -16.64, -1),
        (84.81, 0.65, -24.6, 1),
        (87.78, 0.92, -22.94, -1),
        (93.34, 0.73, -25, 1),
        (95.94, 1.0, -19.61, 1),
        (99.82, 0.79, -23.0, -1),
        (103.97, 1.156, -20.73, 1),
        (109.01, 0.62, -24.0, -1),
        (112.0, 1.143, -21.0, 1),
        (119.94, 1.381, -17.0, -1),
    ]:
        zipline(h, b, d, db - (0.21 if d > 1 else 2.63), sign, low=d > 1)
    for t in (
        "outgoing",
        "handover_click",
        "confirm",
        "ask",
        "side",
        "bring",
        "draft",
        "diff",
        "file",
        "git",
        "browser",
        "mention",
        "tools",
        "assign",
        "schedule",
    ):
        button(h, HITS[t], 0.164, -15.86, 0.81 + (0.23 if HITS[t] % 2 == 0 else 0.0))
    for b, p, db in (
        (30, 72, -17.6),
        (34, 65, -17.0),
        (37, 68, -19.5),
        (41.64, 60, -17.2),
        (47, 65, -19.5),
        (48, 68, -18.6),
        (57, 72, -18.3),
        (62, 63, -20.97),
        (64, 68, -19.6),
        (74, 48, -14.9),
        (75, 53, -17.24),
        (78, 55, -14.91),
        (78.5, 60, -18.0),
        (82, 65, -16.15),
        (83, 72, -16.31),
        (87, 60, -19.0),
        (93, 65, -17.8),
        (95, 70, -18.5),
        (96, 60, -18.8),
        (100, 67, -17.33),
        (104, 65, -17.8),
        (105, 68, -17.8),
        (106, 72, -17.77),
        (109, 75, -18.57),
    ):
        place = {
            30: 0.57,
            34: -0.54,
            47: -0.49,
            48: 0.43,
            82: -0.43,
            83: 0.47,
            104: -0.37,
            105: 0.0,
            106: 0.37,
            109: 0.56,
        }
        latch(h, b, p, db, place.get(b, 0.217 * (-1 if b % 2 == 0 else 1)))
    chirp(h, 27.28, 2.56, -0.014, -22.79)
    chirp(h, 32.49, 1.487, 0.014, -21.7, -1)
    for b, n in (
        (40, 75),
        (55.5, 72),
        (68, 77),
        (76, 72),
        (79, 70),
        (90, 72),
        (94, 77),
        (102, 75),
        (109.25, 75),
    ):
        sparkle(h, b, -20.01, 0.14, n, b in (68, 94))
    for b in (24.0, 43.0, 56.0, 72.0, 80.0, 103.0, 118.5):
        windup(h, b + 0.88, 1.9 if b != 118.5 else 1.32, -24.0)
    for b, db in (
        (9, -14.13),
        (12, -13.77),
        (19.92, -13.1),
        (24.95, -16.3),
        (35, -16.1),
        (44, -16.4),
        (56, -15.77),
        (73, -14.33),
        (81, -15.44),
        (96, -17.38),
        (104, -15.83),
        (120, -11.63),
    ):
        stamp(h, b, db)
    # Silence the band for a bar before the working Space key brings it back.
    stop(h, 110.89, 0.54, -20.0)
    button(h, 113.0, 0, -12.7, 0.63, 0.51)
    h.kick(113.0, -8.0, 0.18, fx=True, event="one")
    sparkle(h, 113.38, -18.39, 0, 77)
    for j, n in enumerate((65, 68, 70)):
        latch(h, 115.0 + 0.5 * j, n, -20.41, 0.49 * (j - 1))
    sparkle(h, 124.59, -21.5, 0.13, 77, True)
    button(h, 125.44, 0.15, -22.0, 1.45)
