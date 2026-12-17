"""32-bar original score for the CrewVela drum machine film."""

import json

import numpy as np
from instruments import Band, env, freq, sin, time
from scipy.io import wavfile
from timing import BEAT, NAME, OUT, RATE, SCRATCH

# Root on the first oscillator and four shared melody/chord voices.
SCALE = {
    "f": (29, (60, 63, 65, 68, 72, 75, 79)),
    "d": (37, (60, 61, 65, 68, 72, 77, 80)),
    "e": (39, (58, 63, 65, 67, 70, 75, 77)),
    "a": (32, (60, 63, 67, 68, 72, 75, 79)),
    "b": (34, (58, 61, 65, 68, 72, 77, 80)),
    "c": (36, (58, 60, 63, 67, 70, 75, 79)),
}
BARS = "ffdf adce ffde fdae dbce fdae bdea fef f".replace(" ", "")
assert len(BARS) == 32

# Repeating rhythmic cell. Every fourth bar has an answer.
HOOK = (
    (0.0, 2, 2.0),
    (0.5, 0, -1.4),
    (0.75, 2, -4.0),
    (1.25, 3, 1.0),
    (1.5, 4, 1.3),
    (2.25, 2, -1.6),
    (2.75, 0, -3.0),
    (3.0, 1, 0.05),
    (3.5, 0, -0.82),
)
ANSWER = (
    (0.0, 2, 1.5),
    (0.5, 3, -0.6),
    (1.0, 4, 1.5),
    (1.75, 3, -1.55),
    (2.0, 2, 1.44),
    (2.5, 1, -0.8),
    (2.75, 2, -4.0),
    (3.25, 0, -0.4),
    (3.75, 1, -2.3),
)
SWING = 0.031


def sequence(h):
    for bar, key in enumerate(BARS):
        s = bar * 4.0
        root, ch = SCALE[key]
        is_drop = 6 <= bar < 11 or 14 <= bar < 18 or 20 <= bar <= 27
        top = bar in (8, 10, 15, 17, 21, 23, 24, 26, 29)
        turn = bar % 4 == 3 or bar in (6, 18, 26)
        strong = bar in (2, 5, 6, 16, 17, 20, 21, 24, 29)
        if bar in (0, 1, 30, 31):
            continue
        groove = ANSWER if turn else HOOK
        if bar in (4, 13, 19, 25):
            groove = (
                (0, 2, 1),
                (0.75, 0, -1.15),
                (1.5, 3, 2.2),
                (2.5, 0, 0),
                (3.25, 1, -0.91),
            )
        for j, (dt, k, accent) in enumerate(groove):
            tm = s + dt + SWING * (dt * 2 % 1 != 0)

            if bar == 27 and dt > 2.48:
                continue
            if bar == 29 and dt > 2.83:
                continue
            if bar in (11, 12, 18) and j % 3 == 1:
                continue
            if bar == 28 and tm < 114.47:
                continue
            n = ch[k]
            db = (
                -16.6
                + accent
                + (0.1 if strong else -0.8)
                + (-0.8 if bar in (11, 12, 13, 18, 19) else 0.0)
            )
            pan = [-0.26, 0.133, -0.42, 0.145, 0.337, -0.14, 0.45, 0.125, -0.279][j % 9]
            h.mallet(
                tm,
                n,
                db - 0.18,
                pan,
                1.03 if is_drop else 0.71,
                0.392 if j == 0 else 0.306,
                0.274,
                0.41,
            )
            if top and j in (0, 3, 4, 7):
                h.prism(tm + 0.004, n + 12, db - 8.24, -pan * 0.77, 0.26, 0.77)
            if j in (2, 5, 8) and bar not in (5, 11, 18, 27):
                h.mallet(tm + 0.25, n - 12, db - 9.0, -pan, 0.49, 0.22, 0.16)
        if bar in (
            2,
            5,
            7,
            9,
            11,
            12,
            13,
            14,
            15,
            16,
            17,
            19,
            20,
            21,
            22,
            23,
            24,
            25,
            26,
            27,
            29,
        ):
            for n, dt in enumerate(
                (0.5, 1.75, 2.5, 3.5) if not turn else (0.5, 1.5, 2.5, 3.25)
            ):
                if bar == 27 and dt > 2.6:
                    continue
                octave = 12 if n == 1 and bar % 2 == 1 else 0
                bassnote = root + octave
                db = -11.93 if is_drop or bar >= 20 else -16.7
                h.bass(
                    s + dt,
                    bassnote,
                    db - (1.86 if n == 1 else 0),
                    (0.475, 0.22, 0.398, 0.36)[n],
                    0.39 if n == 1 else -0.073,
                )
        if bar in (6, 8, 10, 18, 28):
            for dt in (0.5, 1.5, 2.5, 3.5) if bar not in (28,) else (2.5, 3.5):
                h.bass(s + dt, root, -11.45, 0.395, 0, 0.77)
        if bar in (6, 7, 9, 12, 14, 15, 17, 18, 20, 22, 23, 24, 26, 29):
            for delta in [0.75, 2.5] if not turn else [1.0, 2.75]:
                for j, idx in enumerate([0, 2, 3]):
                    h.prism(
                        s + delta + 0.015 * j,
                        ch[idx] - 12,
                        -23.7 + j * 0.9,
                        (-0.408, 0.316, 0.122)[j],
                        0.36,
                        0.91,
                    )
        if bar in (3, 5, 7, 10, 11, 13, 16, 18, 21, 23, 26, 29):
            h.sheen(s - 0.071, [ch[0] - 12, ch[2] - 12, ch[3]], -26.2, 3.95, 0.27)
        if bar in (15, 16, 17, 21, 22, 23, 24, 25, 26, 29):
            # Answering high-register chime, only on the second statement.
            notes = (
                [(0.0, 4), (1.5, 5), (3.0, 4)]
                if bar % 2 == 0
                else [(0.0, 3), (2.0, 2), (2.5, 3)]
            )
            for dt, idx in notes:
                h.mallet(s + dt, ch[idx], -20.68, 0.24, 0.76, 0.59, 0.29, 0.75)
                h.prism(s + dt + 0.007, ch[idx], -26.81, -0.32, 0.56, 0.89)


def rhythm(h):
    for bar in range(2, 30):
        t = bar * 4.0
        kicks = range(4)
        if bar in (2, 3):
            kicks = (0,) if bar == 2 else ()
        if bar in (4, 5):
            kicks = () if bar == 4 else (0, 2)
        if bar in (10, 17, 25):
            kicks = (0, 1, 2)
        if bar == 11:
            kicks = (0,)
        if bar == 12:
            kicks = ()
        if bar == 13:
            kicks = (2, 3)
        if bar == 18:
            kicks = (0, 2)
        if bar == 19:
            kicks = (0, 1, 2)
        if bar == 27:
            kicks = (0, 1, 2)
        if bar == 28:
            kicks = (2, 3)
        if bar == 29:
            kicks = (0, 1, 2)
        strong = bar >= 6 and bar not in (11, 12, 13, 18, 19)
        for i in kicks:
            h.kick(
                t + i,
                (-8.92 if strong else -12.77) + 0.36 * (i == 0),
                0 if strong else 0.64,
            )
        for i in (1, 3):
            if t + i in (23, 43, 79, 103, 111, 113, 119):
                continue
            if bar in (2, 3, 4, 5, 11, 12, 13, 18):
                h.rim(t + i, -20.6, -0.163)
            else:
                h.clap(t + i + 0.007, -19.85 if strong else -23.61)
        for j in range(8):
            b = t + j * 0.5
            if 110.7 < b < 114.0 or b >= 119.25:
                continue
            if bar in (3, 4, 11, 12):
                continue
            if j % 2:
                h.tick(
                    b,
                    -20.77 if strong else -28.6,
                    0.28 * (-1) ** (j // 2),
                    0.169 if strong else 0.085,
                )
            elif strong:
                h.tick(b + 0.018, -29.82, -0.297, 0.069)
        if strong or bar in (4, 5, 13, 19):
            for j in (1, 3, 5, 9, 11, 13, 15):
                b = t + j * 0.25 + SWING
                if 110.7 < b < 114.0 or b >= 119.37:
                    continue
                h.tick(
                    b,
                    -26.7 if j % 4 == 3 else -31.1,
                    0.54 * (-1) ** (j // 2),
                    0.116,
                    True,
                )
            if bar % 2 == 0 and bar != 28:
                h.rim(t + 0.75 + SWING, -24.13, 0.24)
                h.rim(t + 2.75 + SWING, -22.6, -0.31)
        if bar in (5, 13, 19, 25):
            k = 3.0
            for i in range(5):
                h.rim(t + k + i * 0.125, -28.2 + 1.73 * i, -0.46 + 0.19 * i)
    for t in (6, 13, 16, 19, 32, 37, 45, 48, 52, 59, 71, 74, 77, 84, 92, 96, 106, 116):
        h.tick(t, -28.6, -0.35, 0.482, True)


def signature(h):
    # The power-on phrase, then its full answer at the logo.
    for s in (0, 120):
        h.sheen(s, [48, 56, 60, 67], -24.83, 4.34, 0.12)
        for j, (dt, n) in enumerate(
            [
                (0.0, 65),
                (0.5, 72),
                (0.75, 68),
                (2.0, 63),
                (2.75, 60),
                (3.0, 65),
                (3.5, 68),
            ]
        ):
            if s == 0 and dt < 1.8 and j > 0:
                continue
            h.mallet(
                s + dt,
                n,
                -14.32 - 0.36 * (j % 3),
                -0.142 + 0.08 * (j % 4),
                0.89,
                0.381,
                0.321,
                0.55,
            )
            h.prism(s + dt + 0.005, n - 12, -19.12, 0.17, 0.354, 0.72)
    for dt, n in [(4.0, 72), (4.5, 75), (6, 65), (6.5, 60), (7, 68), (7.5, 65)]:
        h.mallet(dt, n, -14.97, 0.127, 0.81, 0.392, 0.31, 0.73)
    h.bass(120, 29, -11.73, 1.3, 1.88)
    h.bass(122, 32, -14.11, 1.6, 0.63)
    h.bass(124, 29, -14.27, 2.9, 0.46)
    for d, n in enumerate([60, 65, 68, 72]):
        h.mallet(
            124 + d * 0.1875,
            n,
            -16.77 + d * 0.42,
            -0.28 + 0.196 * d,
            0.716,
            0.81,
            0.19,
            0.56,
        )
        h.prism(124 + d * 0.1875, n - 12, -22.47, 0.216, 0.76, 0.69)
    h.sheen(123.85, [48, 53, 56, 60], -23.68, 3.21, 0.17)


def counterpoint(h):
    # Harmonic response with a slow-opening, stereo tine. The branch of the
    # chat hangs in the air like a question, resolving at the passed tests.
    def bell(b, note, level, d, pan):
        x = time(d * BEAT + 0.08)
        p = freq(note) * x
        mod = 0.083 * sin(2.01 * p + 0.005) * np.exp(-13.0 * x)
        for sign in (-1, 1):
            pitch = p * (1.0 + sign * 0.0027) + sign * 0.018 * sin(x * 4.52)
            sound = (
                sin(pitch + mod)
                + 0.16 * sin(3 * pitch) * np.exp(-12 * x)
                + 0.08 * sin(4.01 * pitch) * np.exp(-22 * x)
            )
            h.add(
                b,
                sound * env(x, 0.012, 0.135, 3.03),
                level - 3.83,
                pan + sign * 0.61,
                far=0.63,
                echo=0.288,
            )

    for b, n, d in [
        (10.0, 68, 0.69),
        (11.0, 72, 0.52),
        (12.0, 77, 1.0),
        (44.0, 70, 1.13),
        (44.75, 67, 0.45),
        (45.5, 65, 0.69),
        (46.75, 63, 1.43),
        (48.0, 68, 0.79),
        (48.75, 65, 0.72),
        (49.5, 72, 1.11),
        (51.55, 68, 0.47),
        (52.0, 65, 1.95),
        (68.0, 68, 0.6),
        (68.5, 72, 0.625),
        (69.25, 73, 0.847),
        (82.0, 65, 0.85),
        (83.0, 68, 0.77),
        (84.0, 72, 1.4),
        (86.67, 75, 0.49),
        (87.0, 77, 0.623),
        (88.0, 79, 1.363),
        (90.5, 75, 0.51),
        (91.25, 72, 0.64),
        (92.0, 70, 0.757),
        (93.5, 67, 0.69),
        (94.0, 65, 0.74),
        (95.0, 63, 1.04),
        (114.0, 77, 0.46),
        (114.5, 75, 0.47),
        (115.0, 72, 0.76),
        (115.75, 68, 0.41),
        (116.0, 70, 0.64),
        (117.0, 67, 0.742),
        (118.0, 65, 1.22),
        (119.0, 63, 0.41),
    ]:
        bell(b, n, -21.2 if 44 <= b <= 54 or b > 112 else -25.1, d, -0.072)
    # The tiny gaps between the sixteenth notes are as important as their pitches.
    for s in (19.0, 40.0, 54.0, 64.0, 76.0, 79.0, 103.0, 116.0):
        for k in range(4):
            h.tick(s + 0.25 * k, -32.0 + k * 1.24, (k - 1.5) * 0.49, 0.087, True)
    for b in (12.5, 16.0, 44.0, 52.0, 73.0, 81.0, 104.0, 114.0):
        h.sheen(
            b,
            [53, 60, 65]
            if b in (12.5, 16.0, 44.0, 73.0, 81.0, 114.0)
            else [49, 56, 65],
            -28.6,
            1.6,
            0.148,
        )


def compose(foley=True):
    h = Band()
    sequence(h)
    rhythm(h)
    signature(h)
    counterpoint(h)
    if foley:
        from foley import play

        play(h)
    else:
        # Clean music-only print keeps the three played notes, without UI foley.
        h.kick(1.0, -9.81, 0.21, fx=True)
        h.kick(1.5, -11.45, 0.21, fx=True)
        h.kick(113.0, -8.0, 0.18, fx=True)
    mix = h.print_mix()
    if not np.isfinite(mix).all() or mix.shape != (RATE * 60, 2):
        raise ValueError("Bad master")
    print(
        "Peak, RMS (1 s)",
        20 * np.log10(np.max(abs(mix))),
        np.round(10 * np.log10(np.mean(mix.reshape(60, -1) ** 2, axis=1)), 1),
    )
    dest = SCRATCH / "mix.wav" if foley else OUT / (NAME + "-music.wav")
    wavfile.write(dest, RATE, mix.astype("f4"))
    if foley:
        (SCRATCH / "sounds.json").write_text(json.dumps(h.records), encoding="utf8")


if __name__ == "__main__":
    import sys

    compose("--dry" not in sys.argv)
