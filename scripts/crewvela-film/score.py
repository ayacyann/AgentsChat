"""An ensemble built around one five-note piano phrase. 30 measures at 120 BPM."""

from math import cos, sin

import numpy as np
from scipy.io import wavfile
from synth import RATE, Studio, env, hz, time, wave

# D major. The pedal notes open out to full strings as the flock arrives.
D = (38, 50, 57, 62, 66, 76)
G = (31, 50, 55, 59, 66, 74)
A = (33, 52, 57, 61, 64, 71)
Bm = (35, 50, 54, 59, 62, 73)
F = (30, 49, 54, 57, 64, 73)
Em = (28, 47, 55, 59, 64, 71)
C = (37, 52, 57, 61, 64, 69)
BARS = [
    D,
    G,
    D,
    Bm,
    A,
    G,
    D,
    A,
    G,
    A,
    Bm,
    F,
    G,
    D,
    Em,
    A,
    D,
    C,
    Bm,
    G,
    A,
    None,
    G,
    A,
    Bm,
    F,
    G,
    A,
    D,
    D,
]


def pluck(s, t, n, db, pan=0, hold=0.53):
    x = time(hold)
    f = hz(n)
    # Different decay rates and stretch for the higher partials of a short string.
    y = 0.0
    for h in range(1, 10):
        p = f * h * (1.0 + 0.000036 * h * h) * x + 0.023 * h * (1.0 - np.exp(-49 * x))
        content = sin(0.90 * h) / h
        y += (
            content
            * (wave(p) + 0.46 * wave(p * 1.0027))
            * np.exp(-x * (4.25 + 0.87 * h))
        )
    y += 0.12 * s.noise(x, 1270, 6880) * np.exp(-x * 136.0)
    s.add(t, y * env(x, 0.003, 0.082), db, pan, 0.282)


def orchestra(s):
    for b, bar in enumerate(BARS):
        if bar is None:
            continue
        t = 2.0 * b
        bass, *notes = bar
        quiet = b in (0, 1, 2, 18, 19, 20, 28, 29)
        finale = 22 <= b < 28
        for i, p in enumerate(notes):
            pan = 0.29 * sin(i * 2.23)
            level = (-24.5 if finale else -30.8) - 0.8 * i
            s.ensemble(t - 0.173, p, 2.64 if b != 20 else 2.11, level, pan, finale)
            if finale and i < 4:
                s.ensemble(t - 0.076, p + 12, 2.55, level - 6, -pan)
        if quiet:
            s.bass(t, bass, 1.77, -17.8)
            for j, n in enumerate(notes[:3]):
                s.felt(t + 0.041 * j, n, -22.7 - j, -0.19 + 0.235 * j, 1.88)
        elif finale:
            s.bass(t, bass, 1.91, -13.6)
            s.ensemble(t - 0.17, bass + 12, 2.38, -20.2, -0.21, True)
            s.ensemble(t + 0.064, bass + 19, 2.22, -23.4, 0.19, True)
            for j in range(8):
                n = (bass + 12, bass + 19, bass + 24, bass + 31)[j % 4]
                x = time(0.294)
                p = hz(n) * x + 0.011 * wave(5.27 * x + 0.09 * j)
                y = (
                    wave(p)
                    + 0.67 * wave(2.004 * p)
                    + 0.3 * wave(p * 3.001)
                    + 0.19 * wave(4.005 * p)
                )
                s.add(
                    t + j * 0.25,
                    y * env(x, 0.029, 0.154, 1.28),
                    -25 - (j % 2) * 3,
                    0.4 * sin(j * 0.93),
                    0.48,
                )
        else:
            for pos, shift, dur in (
                (0, 0, 0.49),
                (0.734, 12, 0.205),
                (1.0, 0, 0.29),
                (1.487, 12, 0.19),
                (1.74, 0, 0.15),
            ):
                s.bass(t + pos, bass + shift, dur, -15.8 - shift * 0.31)
        if b not in (0, 20, 28, 29):
            order = (0, 1, 2, 4, 2, 1, 3, 2) if b % 2 else (0, 2, 1, 3, 0, 3, 2, 4)
            for j, k in enumerate(order):
                if b in (1, 2, 18, 19) and j % 2:
                    continue
                if b in (5, 8, 12, 17, 24, 27) and j == 7:
                    continue
                pluck(
                    s,
                    t + 0.25 * j + (j % 2) * 0.014,
                    notes[k],
                    -24.7 + 1.87 * sin(j * 1.3 + b),
                    0.45 * cos(j * 1.4),
                )
            for pos in [0.262, 1.24]:
                for i, n in enumerate(notes[1:4]):
                    s.keys(t + pos + 0.016 * i, n, -29.2 + i, -0.4 + 0.39 * i, 0.32)


def motif(s):
    phrases = [
        (
            0,
            [
                (0.146, 69),
                (0.406, 74),
                (0.79, 76),
                (1.48, 78),
                (2.04, 79),
                (2.77, 78),
                (3.54, 74),
            ],
        ),
        (4, [(0.04, 69), (0.775, 74), (1.29, 76), (2.0, 78), (3.16, 74)]),
        (8, [(0.28, 73), (0.8, 76), (1.25, 81), (2.19, 79), (3.26, 74)]),
        (12, [(0.02, 74), (0.742, 78), (1.26, 81), (2.0, 76), (2.78, 73), (3.28, 69)]),
        (16, [(0.05, 71), (0.77, 74), (1.55, 78), (2.28, 76), (3.021, 73), (3.51, 69)]),
        (20, [(0.0, 71), (0.74, 74), (1.48, 78), (2.25, 81), (3.0, 76), (3.72, 73)]),
        (24, [(0.06, 74), (0.764, 78), (1.253, 79), (2.0, 78), (2.72, 76), (3.25, 74)]),
        (28, [(0.02, 71), (0.52, 76), (1.26, 79), (2.27, 81), (3.0, 76), (3.48, 73)]),
        (
            32,
            [(0.02, 74), (0.51, 76), (0.755, 78), (1.485, 81), (2.26, 76), (3.56, 73)],
        ),
        (36, [(0.12, 71), (0.52, 74), (0.99, 78), (1.57, 81), (2.15, 83), (3.068, 79)]),
        (40, [(0.11, 76), (0.77, 73), (1.26, 69), (2.14, 76), (3.27, 81)]),
        (
            44,
            [(0.038, 79), (0.773, 83), (1.29, 86), (2.01, 85), (2.72, 81), (3.29, 76)],
        ),
        (
            48,
            [
                (0.02, 78),
                (0.525, 81),
                (0.764, 83),
                (1.502, 86),
                (2.0, 85),
                (2.76, 81),
                (3.28, 76),
            ],
        ),
        (52, [(0.04, 79), (0.77, 83), (1.28, 86), (2.0, 88), (2.77, 85), (3.25, 81)]),
        (56, [(0.016, 74), (0.277, 78), (0.714, 81), (0.951, 86), (2.51, 90)]),
    ]
    for base, steps in phrases:
        for j, (dt, n) in enumerate(steps):
            main = 44 <= base < 56
            pan = 0.13 * cos(j)
            s.felt(
                base + dt,
                n,
                (-19.71 if main else -20.4) + 0.8 * sin(j * 1.59),
                pan,
                2.16 if main else 1.68,
                0.105,
            )
            if main:
                s.felt(base + dt + 0.019, n - 12, -20.2, -pan, 1.71)
            if not j % 3:
                s.keys(base + dt + 0.374, n, -33, -0.44)
            if j % 2:
                s.keys(base + dt + 0.51, n - 12, -34.8, 0.46)


def rhythm(s):
    for b in list(range(2, 21)) + list(range(22, 28)):
        t = 2 * b
        full = 3 <= b <= 17 or b >= 23
        if b in (2, 9, 12, 17, 18, 19, 20, 22):
            beats = (0.0, 1.0)
        elif b in (4, 7, 8, 10, 11, 14, 16):
            beats = (0.0, 0.756, 1.0, 1.75)
        else:
            beats = (0.0, 0.5, 1.0, 1.5)
        for pos in beats:
            s.kick(t + pos, -10.6 if full else -14)
        if b not in (2, 18, 20, 22):
            for pos in (0.5, 1.5):
                s.clap(t + pos + 0.008, -17.17 if full else -22.0)
                s.click(t + pos + 0.016, -25, 0.25, 1161)
        if full:
            for j in range(8):
                s.hat(
                    t + 0.25 * j + 0.012 * (j % 2),
                    -33 + (j % 2) * 4.72 + 0.9 * cos(j + b),
                    0.39 * sin(1.36 * j),
                    0.16 if j in (3, 7) else 0.081,
                )
            if b in (5, 11, 15, 25):
                s.hat(t + 1.883, -29.02, -0.21, 0.054)
    for pos in [9.47, 17.5, 25.25, 35.49, 51.5]:
        for j in range(3):
            s.bounce(pos + 0.135 * j, 175 - 24 * j, -21 + j * 2, -0.32 + 0.32 * j)


def gestures(s):
    for t, ms, db in [
        (1.33, 0.78, -22),
        (5.36, 0.73, -23),
        (8.14, 0.74, -22),
        (10.78, 0.68, -20),
        (12.04, 0.73, -25),
        (14.41, 0.48, -27),
        (18.27, 0.73, -22),
        (23.32, 0.51, -25),
        (26.0, 0.91, -19),
        (28.03, 0.71, -24),
        (32.14, 0.63, -24),
        (36.0, 1.03, -22),
        (38.52, 0.74, -22),
        (43.11, 0.97, -25),
        (46.0, 2.15, -20),
        (48.36, 0.86, -24),
        (50.77, 1.31, -21),
        (52.79, 0.91, -23),
        (55.92, 1.01, -23),
    ]:
        s.sweep(t, ms, db)
    for t, db in [
        (1.46, -16),
        (6, -20),
        (8.9, -21),
        (14.95, -22),
        (18.77, -21),
        (24.2, -18),
        (27.39, -17),
        (32.8, -22),
        (36.6, -20),
        (43.93, -16),
        (46.0, -13),
        (52.83, -15),
        (56.31, -17),
    ]:
        s.sub(t, db)
    for t, pan in [
        (1.46, -0.4),
        (28.76, 0.31),
        (29.18, 0.1),
        (29.54, 0.55),
        (43.91, 0.03),
        (56.27, 0),
        (56.69, -0.32),
        (56.93, 0.32),
    ]:
        f = 147 + 70 * abs(pan) + pan * 40
        s.bounce(t, f, -13.8, pan)
        s.bounce(t + 0.455, f * 1.52, -19.2, pan)
        s.bounce(t + 0.657, f * 2.26, -24, pan)
    for t, p in [(6.0, 0.29), (7.12, -0.29)]:
        s.click(t - 0.037, -18, p, 428)
        s.click(t, -12.3, p, 274)
        s.click(t + 0.146, -18.6, p, 781)
        s.bounce(t + 0.026, 113, -15, p)
    for j in range(12):
        s.click(
            12.056 + 0.098 * j,
            -24.6 + 1.12 * (j % 4),
            -0.38 + 0.046 * j,
            447 + j % 5 * 91,
        )
    for i in range(4):
        s.click(19.29 + 0.317 * i, -23.24, 0.25, 471 + 71 * i)
    s.click(13.88, -14, 0.5, 752)
    s.click(13.957, -22, 0.43, 866)
    for t, p, n in [
        (0.272, 0, 883),
        (3.28, 0.1, 629),
        (14.95, -0.28, 373),
        (15.13, 0.34, 481),
        (22.19, 0.2, 649),
        (24.14, -0.22, 804),
        (32.77, -0.21, 434),
        (34.84, 0.42, 649),
        (39.34, 0.44, 516),
        (40.59, 0.25, 618),
        (58.85, 0, 887),
    ]:
        s.bounce(t, n, -20.41, p, True)
    # An unspooling sound moves between channels with the yarn.
    for t, d in [(10.4, 1.29), (23.47, 0.73), (25.75, 1.75), (36.04, 2.31)]:
        x = time(d)
        y = (s.noise(x, 780, 4900) * 0.67 + s.noise(x, 186, 668) * 0.37) * env(
            x, d * 0.25, d * 0.34
        )
        y *= 0.73 + 0.28 * wave(68 * x + 4 * wave(1.3 * x))
        for side in (-1, 1):
            pan = 0.5 + 0.47 * side * np.sin((x / d - 0.5) * np.pi)
            s.add(t, y * pan, -26.7, 0.73 * side, 0.19, True)
    s.air(37.04, 0.39, -22, 0.43)
    s.air(37.64, 0.55, -21, -0.41)
    s.air(38.13, 0.66, -22, 0.46)
    for t, d, db in [
        (1.46, 1.75, -30),
        (8.77, 1.77, -33),
        (15.09, 1.44, -35),
        (24.2, 1.66, -30),
        (28.0, 1.03, -33),
        (38.86, 0.93, -34),
        (44.0, 2.63, -28),
        (46.0, 3.7, -24),
        (50.74, 2.76, -26),
        (52.79, 2.75, -27),
        (56.0, 3.16, -30),
    ]:
        s.shimmer(t, d, db)
    for t, notes in [
        (1.19, [81, 86, 90]),
        (10.6, [79, 83, 86]),
        (27.92, [83, 86, 88]),
        (44.6, [83, 86, 91]),
        (49.4, [86, 90, 93]),
        (52.15, [83, 86, 91]),
    ]:
        for _ in range(17):
            s.keys(
                t + s.rng.uniform(0, 1.67),
                s.rng.choice(notes) + s.rng.choice([0, 12]),
                s.rng.uniform(-43, -34),
                s.rng.uniform(-0.79, 0.79),
                0.49,
            )


def compose(dest):
    s = Studio()
    orchestra(s)
    rhythm(s)
    motif(s)
    gestures(s)
    mix = s.mix()
    mix *= 0.811 / np.max(abs(mix))
    print("Peak dBFS", round(20 * np.log10(abs(mix).max()), 2))
    print(
        "Per-second RMS",
        np.round(20 * np.log10(np.sqrt(np.mean(mix.reshape(60, -1) ** 2, axis=1))), 1),
    )
    wavfile.write(dest, RATE, np.int16(np.round(mix * 32767)))
