"""First Light. 30 bars at 120 BPM, from F sharp minor to A major.
All notes, wakes, signal tones and impacts are synthesized at 48 kHz.
"""

import engine  # Initialize the shared renderer and instrument search path.
import numpy as np
from engine import RATE, Hall, bend, env, hz, time, wave
from scipy.io import wavfile

HARMONY = {
    "f": (30, (49, 54, 57, 61, 64, 68)),  # F#m9
    "d": (38, (45, 50, 54, 57, 61, 64)),  # Dmaj9
    "a": (33, (45, 52, 57, 61, 64, 71)),  # Aadd9
    "e": (28, (47, 52, 56, 59, 64, 66)),  # Eadd9
    "b": (35, (47, 50, 54, 57, 62, 66)),  # Bm7
    "s": (28, (47, 52, 57, 59, 64, 69)),  # Esus4
    "c": (37, (45, 52, 57, 61, 64, 69)),  # A/C#
}
BARS = "fd ae fd ae bd ea de ff da ef de bs da fe aa".replace(" ", "")
assert len(BARS) == 30


def surf(h, t, d, db, rate=0.27):
    x = time(d)
    for side in (-1.0, 1.0):
        wash = bend(
            0.52 + 0.48 * wave(x * rate + 0.071 * side) + 0.115 * wave(x * 0.81)
        )
        swell = h.noise(x, 61, 303)
        base = h.noise(x, 280, 1341)
        fizz = h.noise(x, 1684, 8114)
        sea = (0.73 * swell + 0.28 * base) * (0.19 + 0.66 * wash) + 0.126 * fizz * (
            0.07 + wash**2
        )
        h.add(t, sea * env(x, 0.26, 0.77), db, 0.845 * side, 0.17, True)
        # A separate, speckled component catches droplets close to the lens.
        for j in range(int(d * 18)):
            y = time(0.086)
            p = hz(h.rng.uniform(72, 104)) * (y - 0.0028 * (1 - np.exp(-y * 85)))
            h.add(
                t + h.rng.random() * (d - 0.12),
                wave(p) * env(y, 0.001, 0.023, 116.0),
                db - h.rng.uniform(17, 29),
                side * h.rng.random(),
                0.23,
                True,
            )


def synth_pluck(h, t, n, db, pan):
    x = time(0.74)
    p = hz(n) * x + 0.021 * (1.0 - np.exp(-68.0 * x))
    fm = 0.29 * np.exp(-18.0 * x) * wave(2.0 * p)
    tone = (
        wave(p + fm)
        + 0.35 * wave(p * 2.002 + fm)
        + 0.21 * wave(p * 3.001 + fm) * np.exp(-9.0 * x)
    )
    y = tone * env(x, 0.0039, 0.127, 7.9)
    for i in range(3):
        h.add(t + i * 0.375, y, db - i * 8.8, pan * (-1) ** i, 0.34)


def percussive_strings(h, measure):
    at = measure * 2.0
    root, ch = HARMONY[BARS[measure]]
    theme = measure in (9, 10, 11, 15, 16, 17, 18, 19, 20, 21, 24, 25, 26, 27)
    for j, pos in enumerate([0, 1, 2, 3, 4, 5, 6, 7]):
        idx = (1, 3, 2, 4, 1, 3, 5, 3)[j]
        n = ch[idx]
        tm = at + pos * 0.25 + 0.009 * (j % 2)
        if tm >= 47.32 and tm < 48.0 or tm > 55.51:
            continue
        if measure < 24 and measure not in (11, 12, 22, 23):
            level = -21.9 - (0, 5, 3, 1.1, 4.3, 5.3, 1.74, 4.3)[j]
            synth_pluck(
                h,
                tm,
                n + (12 if measure % 4 == 1 else 0),
                level,
                -0.31 + 0.57 * (j % 2),
            )
        if theme:
            h.spiccato(
                tm + 0.003,
                n,
                -24.3 + 3.2 * (j in (0, 3, 6)) + 1.22 * (measure >= 24),
                -0.39,
                0.258,
            )
            if j in (0, 3, 6):
                h.spiccato(
                    tm + 0.018, (root + 12 if j != 6 else ch[0]), -21.3, 0.13, 0.368
                )
        if measure in (22, 23):
            h.pulse(tm, root + 12 * (j % 2), -24.0 + (measure - 22) * 3.0 + j * 0.22)


def chords(h):
    # Short releases overlap each new bow attack. Wide high strings leave the centre open.
    for i, bar in enumerate(BARS):
        t = i * 2.0
        root, ch = HARMONY[bar]
        climax = 24 <= i <= 27
        forte = climax or i in (2, 3, 11, 12, 19, 20, 21)
        strength = -17.4 if climax else -20.1 if forte else -24.0
        if i < 2:
            strength = -27.0 + i * 1.7
        if i >= 28:
            strength = -25.4 - (i - 28) * 6
        period = 1.82 if i in (23, 27) else 2.45
        for j, n in enumerate(ch[:5]):
            h.voice(
                t - 0.06,
                n,
                period,
                strength - 1.16 * j,
                "bow",
                pan=(j - 2) * 0.142,
                width=0.55,
                attack=(0.17 if forte else 0.396),
                release=0.47,
                full=0.88 if forte else 0.56,
            )
        if forte:
            for j, n in enumerate(ch[1:4]):
                h.voice(
                    t - 0.025,
                    n,
                    period,
                    strength - 2.26 - j * 0.93,
                    "brass",
                    pan=0.2 - j * 0.17,
                    width=0.56,
                    attack=0.12 if climax else 0.23,
                    release=0.51,
                    voices=3,
                    send=0.54,
                )
        if climax or i in (1, 2, 3, 11, 19, 28):
            for j, n in enumerate(ch[2:6:2]):
                h.voice(
                    t - 0.16,
                    n,
                    2.43,
                    strength - 4.6 - j,
                    "choir",
                    pan=-0.24 + j * 0.44,
                    width=0.54,
                    attack=0.43,
                    voices=5,
                    send=0.83,
                )
        if i < 4 or i in (11, 12, 22, 23) or i >= 24:
            h.bass(
                t, root, 1.68 if i in (23, 27) else 2.04, -18 if not forte else -14.6
            )
        else:
            for j, (dt, d) in enumerate(
                [(0, 0.58), (0.736, 0.371), (1.239, 0.516), (1.76, 0.18)]
            ):
                h.bass(t + dt, root + 12 * (j == 3), d, (-15.8, -18.9, -17.3, -21.9)[j])
        if 4 <= i < 28:
            percussive_strings(h, i)


def lead(h):
    # The opening four-note call is answered by a horn at the reveal and at sea.
    theme = [
        (0.06, 66, 1.28),
        (0.76, 73, 1.04),
        (1.51, 76, 0.72),
        (2.0, 69, 1.32),
        (3.25, 71, 0.81),
        (3.75, 73, 0.48),
        (4.0, 76, 1.26),
        (4.75, 73, 1.64),
        (5.51, 69, 0.61),
        (6.0, 71, 1.26),
        (7.0, 68, 1.15),
        (7.75, 64, 0.54),
        (12.01, 69, 1.25),
        (12.75, 73, 0.68),
        (13.5, 76, 1.0),
        (14.02, 71, 0.78),
        (15.28, 68, 0.75),
        (16.0, 66, 1.42),
        (17.51, 64, 0.46),
        (18.0, 66, 1.18),
        (19.0, 69, 0.92),
        (19.75, 73, 0.58),
        (20.0, 71, 1.13),
        (20.75, 68, 0.81),
        (21.51, 71, 0.42),
        (22.0, 76, 1.28),
        (22.76, 73, 0.76),
        (23.5, 69, 0.46),
        (24.0, 66, 1.03),
        (24.75, 64, 0.578),
        (28.5, 73, 1.32),
        (29.25, 69, 1.16),
        (30.0, 66, 1.25),
        (31.5, 64, 0.42),
        (32.0, 66, 0.914),
        (32.75, 69, 0.75),
        (33.5, 73, 0.61),
        (34.0, 76, 1.37),
        (35.25, 73, 0.96),
        (36.0, 71, 1.15),
        (36.75, 68, 0.71),
        (37.5, 64, 0.7),
        (38.0, 66, 1.52),
        (39.5, 69, 0.36),
        (40.0, 73, 0.72),
        (40.75, 69, 1.31),
        (41.5, 66, 0.41),
        (42.0, 68, 1.58),
        (43.5, 71, 0.53),
        (44.0, 74, 1.11),
        (44.75, 73, 0.62),
        (45.5, 69, 0.49),
        (46.0, 71, 1.32),
        (48.0, 78, 1.21),
        (48.75, 76, 0.86),
        (49.5, 73, 0.66),
        (50.0, 76, 1.21),
        (50.75, 81, 1.05),
        (51.5, 80, 0.52),
        (52.0, 78, 1.66),
        (53.51, 73, 0.64),
        (54.0, 71, 1.35),
        (55.0, 68, 0.68),
        (56.0, 69, 2.82),
        (56.375, 73, 2.17),
        (56.75, 76, 2.14),
        (57.53, 81, 2.15),
    ]
    for j, (t, n, d) in enumerate(theme):
        big = 4.0 <= t < 7.6 or 22 <= t < 25 or 48 <= t < 56
        level = -17.2 if big else -16.9 if t < 4 or t >= 56 else -19.4
        h.felt(t, n, level, 0.14 * np.sin(j * 3.7), d + 0.93, 0.26)
        if big:
            h.voice(
                t - 0.049,
                n - 12,
                d + 0.31,
                -13.9 if t >= 48 else -16.6,
                "brass",
                width=0.33,
                attack=0.111,
                release=0.263,
                full=0.89,
                send=0.58,
            )
            h.voice(
                t,
                n,
                d + 0.24,
                -19.0,
                "bow",
                pan=0.22,
                attack=0.14,
                release=0.19,
                full=0.81,
            )
        if big or t < 4 or t >= 56 or j % 4 == 1:
            h.strike(t + 0.009, n, level - 4.1, -0.16, 2.87, 0.41)
            h.strike(t + 0.383, n, level - 14.8, 0.53, 1.27, 0.31)


def pulse(h):
    for i in range(4, 28):
        s = i * 2.0
        if i in (11, 12, 22, 23):
            continue
        epic = i >= 24
        for j in (
            [0.0, 1.0]
            if i < 8
            else [0.0, 0.75, 1.0, 1.75]
            if epic
            else [0.0, 0.75, 1.25]
        ):
            if s + j > 55.45:
                continue
            h.kick(s + j, -11.8 if j == 0 else -14.47)
        for j in (0.5, 1.5):
            h.clap(s + j, -18.7 if i >= 13 else -21.6)
            h.drum(s + j, 143, -20.1, -0.32, 0.41)
        for j in range(8):
            h.hat(
                s + j * 0.25 + 0.004 * (j % 2),
                -26.1 if j % 2 else -32.3,
                0.48 * (-1) ** j,
                0.155 if j % 2 else 0.088,
            )
    for s in (
        4,
        6,
        11.5,
        14,
        16,
        18,
        20,
        22,
        25,
        28.5,
        31.5,
        34,
        36.5,
        38,
        40,
        42,
        44,
        46,
        48,
        50,
        52,
        54,
    ):
        beat = -14.1 if s >= 48 else -17.2
        h.drum(s + 0.012, 70.5, beat, -0.16)
        h.drum(s + 0.037, 98.0, beat - 4.5, 0.43, 0.59)
    for s in (3.5, 7.5, 11.5, 17.5, 21.5, 30.875, 35.96, 39.5, 45.5, 46.5, 53.5):
        for i in range(4):
            h.drum(
                s + i * 0.125, 128 - 12.7 * i, -28.6 + i * 2.73, 0.38 - 0.29 * i, 0.48
            )


def foley(h):
    for data in (
        (0, 8.36, -26.8, 0.28),
        (21.0, 4.58, -23.8, 0.37),
        (43.68, 13.41, -26.8, 0.257),
        (56.03, 3.97, -33.2, 0.37),
    ):
        surf(h, *data)
    for i in range(9):
        h.click(
            0.326 + 0.126 * i + 0.25 * (i >= 4),
            -21.7 if i % 3 else -19.9,
            -0.31 + 0.079 * i,
            446 + 37 * i,
        )
    for t, n in [
        (10.16, 73),
        (10.52, 76),
        (13.69, 69),
        (14.15, 71),
        (16.43, 66),
        (19.22, 73),
        (26.01, 71),
        (26.28, 76),
        (30.86, 69),
        (32.58, 73),
        (34.02, 76),
        (35.31, 81),
        (35.95, 76),
        (38.61, 73),
        (41.33, 69),
        (41.52, 73),
        (44.45, 74),
        (45.46, 78),
        (58.28, 76),
    ]:
        h.click(t, -21.36, 0.12, hz(n))
        h.bounce(t + 0.024, hz(n), -24.1, -0.09, True)
    for t, length, db, pan in [
        (3.77, 0.73, -18, 1),
        (7.88, 1.06, -17, -1),
        (8.26, 0.54, -24, 1),
        (11.89, 0.94, -20, -1),
        (12.19, 0.71, -24, -1),
        (16.72, 0.55, -25, 1),
        (21.76, 1.23, -16, -1),
        (24.89, 0.86, -16, 1),
        (28.52, 1.04, -19, -1),
        (31.49, 0.7, -21, 1),
        (36.31, 0.78, -18, -1),
        (37.04, 0.62, -24, -1),
        (39.98, 0.87, -21, 1),
        (43.88, 0.96, -21, 1),
        (47.89, 0.73, -16, 1),
        (50.27, 1.21, -19, 1),
        (51.62, 1.34, -24, 1),
        (55.82, 1.12, -21, -1),
    ]:
        h.whoosh(t, length, db, pan, low=length > 0.89)
    for t, n, db in [
        (0, 30, -18.1),
        (4, 33, -9.3),
        (8, 30, -12.7),
        (12, 33, -14.6),
        (17, 35, -15.0),
        (22, 33, -10.2),
        (25, 38, -12.4),
        (28.5, 30, -13.3),
        (31.5, 30, -14.8),
        (36.5, 28, -15.5),
        (40, 38, -13.3),
        (44, 35, -16.0),
        (48, 38, -8.8),
        (50, 33, -11.9),
        (52, 30, -13.7),
        (56, 33, -11.1),
    ]:
        h.impact(t, n, db)
    for t, d, n, db in [
        (4, 2.12, 33, -25.6),
        (8, 1.16, 30, -28.0),
        (22, 2.5, 33, -25.2),
        (28.5, 1.21, 30, -29.0),
        (40, 1.83, 38, -27.8),
        (47.65, 3.6, 33, -22.9),
        (56, 1.75, 33, -27.1),
    ]:
        h.rise(t, d, n, db)
    for t in (4.0, 8.0, 19.38, 22.0, 25.0, 35.31, 40.0, 45.46, 48.0, 50.0, 56.0):
        h.shimmer(t, 2.52, -24.7 if t in (4.0, 48.0, 56.0) else -29.2)


def score(dest=engine.OUT / "First-Light.wav"):
    h = Hall()
    for layer in (chords, lead, pulse, foley):
        print(layer.__name__, flush=True)
        layer(h)
    # Brief breaths ahead of the four brightest accents.
    for t, width, amount in [
        (3.88, 0.16, 0.57),
        (7.86, 0.106, 0.38),
        (21.87, 0.171, 0.41),
        (47.804, 0.156, 0.924),
        (55.826, 0.159, 0.855),
    ]:
        l = int((t - 1.91 * width) * RATE)
        x = time(3.82 * width)
        y = 1.0 - amount * np.exp(-((x / width - 1.91) ** 2))
        for bus in (h.music, h.fx, h.verb):
            bus[l : l + len(y)] *= y[:, None]
    y = h.mix()
    y *= 0.811 / np.max(np.abs(y))
    if y.shape != (60 * RATE, 2) or not np.isfinite(y).all():
        raise RuntimeError("invalid print")
    print(
        "per-second RMS",
        np.round(10 * np.log10(np.mean(y.reshape(60, -1) ** 2, axis=1)), 1),
    )
    wavfile.write(dest, RATE, y.astype("f4"))
