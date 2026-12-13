"""Small deterministic instrument rack. Only phase functions, impulses and noise."""

from functools import lru_cache

import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

RATE = 48000
TAU = 2 * np.pi


def gain(db):
    return 10 ** (db / 20)


def hz(note):
    return 440 * 2 ** ((note - 69) / 12)


@lru_cache(128)
def time(length):
    return np.arange(round(length * RATE), dtype=np.float64) / RATE


def env(x, attack, release, hold=0):
    return (
        np.minimum(1.0, x / attack)
        * np.minimum(1.0, (x[-1] - x) / release)
        * np.exp(-hold * x)
    )


def wave(phase):
    return np.sin(TAU * phase)


def filt(y, cutoff, kind="lowpass", n=2):
    return sosfilt(butter(n, cutoff, kind, fs=RATE, output="sos"), y, axis=0)


class Studio:
    def __init__(self):
        self.rng = np.random.default_rng(9026)
        self.music = np.zeros((60 * RATE, 2))
        self.verb = np.zeros_like(self.music)
        self.fx = np.zeros_like(self.music)
        self.duck = np.ones(60 * RATE)

    def noise(self, x, low, high):
        y = filt(self.rng.standard_normal(len(x)), [low, high], "bandpass")
        return y / (y.std() + 1e-12)

    def add(self, t, y, level, pan=0, send=0, fx=False):
        start = round(t * RATE)
        index = slice(max(0, start), min(len(self.music), start + len(y)))
        dry = self.fx if fx else self.music
        y = y[max(0, -start) :][: len(dry[index])] * gain(level)
        if not len(y):
            return
        for c, k in enumerate((1 - pan, 1 + pan)):
            v = y * np.sqrt(k * 0.5)
            dry[index, c] += v
            if send > 0:
                self.verb[index, c] += v * send

    def felt(self, t, note, level, pan=0, tail=1.4, glass=0):
        x = time(tail)
        f = hz(note)
        y = 0
        for k, a in enumerate((1.0, 0.41, 0.198, 0.145, 0.074, 0.024, 0.038)):
            j = k + 1
            p = f * j * (1.0 + 0.000146 * j * j) * x
            p += 0.043 * (1 - np.exp(-x * 159)) * j
            sig = wave(p) + 0.39 * wave(p * 0.99831) + 0.33 * wave(p * 1.0019)
            y += sig * a * np.exp(-x * (1.85 + 0.71 * k + 0.00061 * f))
        y += 0.16 * self.noise(x, 280, 2450) * np.exp(-x * 98)
        if glass:
            y += glass * (
                wave(2.006 * f * x) * np.exp(-x * 2.7)
                + 0.33 * wave(4.21 * f * x) * np.exp(-x * 6)
            )
        self.add(t, y * env(x, 0.0045, min(0.16, 0.25 * tail)), level - 3, pan, 0.48)

    def keys(self, t, note, level, pan=0, tail=0.62):
        x = time(tail)
        phase = hz(note) * x + 0.02 * (1 - np.exp(-x * 57))
        y = (
            wave(phase + 0.2 * wave(phase * 2) * np.exp(-x * 22))
            + 0.23 * wave(phase * 2.004)
            + 0.16 * wave(phase * 3.01)
        )
        self.add(t, y * env(x, 0.003, 0.07, 7.5), level, pan, 0.27)

    def ensemble(self, t, note, length, level, pan=0, brass=False):
        x = time(length)
        f = hz(note)
        for side in (-1, 1):
            phase = (
                f * x * (1.0 + side * self.rng.uniform(0.0019, 0.0057))
                + self.rng.random()
            )
            phase += 0.011 * wave(x * 4.35 + self.rng.random()) + 0.055 * wave(
                0.63 * x + self.rng.random()
            )
            y = 0
            for h in range(1, 10 if brass else 6):
                texture = wave(phase * h + 0.0031 * h * wave(3.85 * x + 0.4 * h))
                y += texture * (1 - h * 0.055) / h ** (0.89 if brass else 1.23)
            a = env(x, 0.32 if brass else 0.55, 0.52)
            col = 0.76 + 0.21 * wave(0.45 * x + pan) + 0.1 * wave(1.09 * x)
            self.add(t, y * a * col, level - 4, pan + 0.44 * side, 0.43)

    def bass(self, t, note, length, level):
        x = time(length)
        p = hz(note) * x + 0.058 * (1.0 - np.exp(-x * 72))
        harmonics = (
            0.38 * wave(2 * p)
            + 0.21 * wave(3 * p)
            + 0.154 * wave(4 * p)
            + 0.07 * wave(5 * p)
        )
        y = wave(p) + harmonics * (0.5 + 0.54 * np.exp(-9 * x))
        self.add(
            t, np.tanh(1.55 * y) * env(x, 0.012, min(length * 0.3, 0.085), 0.46), level
        )

    def kick(self, t, level):
        x = time(0.48)
        p = 49 * x + 2.63 * (1 - np.exp(-x * 35)) + 0.435 * (1 - np.exp(-450 * x))
        y = wave(p) * np.exp(-x * 9.7) + 0.29 * wave(2 * p) * np.exp(-x * 25)
        y += 0.146 * self.noise(x, 650, 5100) * np.exp(-x * 315)
        self.add(t, np.tanh(1.7 * y) * env(x, 0.001, 0.06), level, fx=True)
        at = round(t * RATE)
        self.duck[at : at + len(x)] *= 1.0 - 0.48 * np.exp(-x * 13.0)

    def clap(self, t, level):
        x = time(0.36)
        body = wave(187 * x + 0.52 * (1 - np.exp(-x * 62))) * np.exp(-x * 29)
        y = 0.59 * body
        for dt in (0, 0.009, 0.022):
            noise = self.noise(x, 940, 7700)
            y += (
                noise
                * 0.57
                * np.where(x >= dt, np.exp(-(x - dt) * (36 if dt else 110)), 0.0)
            )
        self.add(t, y * env(x, 0.0006, 0.04), level, -0.085, 0.25, True)

    def hat(self, t, level, pan, length=0.102):
        x = time(length)
        y = 0.23 * wave(x * 7500) * wave(9682 * x) + self.noise(x, 6400, 15100)
        self.add(t, y * env(x, 0.001, 0.022, 5 / length), level, pan, 0.105, True)

    def click(self, t, level, pan=0, f=620):
        x = time(0.118)
        y = self.noise(x, 480, 8110) * np.exp(-x * 183) * 0.78
        for h, a in [(1, 0.94), (1.49, 0.71), (2.67, 0.37), (4.88, 0.25)]:
            y += a * wave(f * h * x) * np.exp(-x * (58 + 35 * h))
        self.add(t, y * env(x, 0.0005, 0.019), level, pan, 0.19, True)

    def bounce(self, t, f, level, pan=0, up=False):
        x = time(0.34)
        p = f * (x + 0.023 * (1.0 - np.exp(-x * 46)))
        if up:
            p = f * (x - 0.031 * (1.0 - np.exp(-x * 20)))
        y = wave(p) + 0.22 * wave(2.006 * p) + 0.09 * wave(3.06 * p)
        self.add(t, y * env(x, 0.002, 0.052, 16), level, pan, 0.22, True)

    def sub(self, t, level):
        x = time(2.26)
        p = 41.203 * x + 2.386 * (1 - np.exp(-x * 13))
        y = 0.87 * wave(p) + 0.51 * wave(2 * p) + 0.16 * wave(3 * p)
        self.add(t, y * env(x, 0.008, 0.25, 2.36), level, 0, 0.19, True)
        self.add(
            t,
            0.6 * self.noise(x, 54, 393) * env(x, 0.005, 0.1, 5.8),
            level - 4,
            0,
            0.4,
            True,
        )

    def air(self, t, d, level, pan=0, reverse=False):
        x = time(d)
        for s in (-1, 1):
            noise = self.noise(x, 365, 4700)
            warm = self.noise(x, 130, 840)
            y = (noise * 0.47 + warm * 0.75) * env(x, d * 0.047, d * 0.23, 5.8 / d)
            y = filt(y, 3510)
            self.add(
                t - d if reverse else t,
                y[::-1] if reverse else y,
                level,
                s * 0.46 + pan,
                0.38,
                True,
            )

    def sweep(self, t, d, level):
        self.air(t, d, level, reverse=True)
        self.air(t, d * 0.83, level - 3)
        pitched = {
            3.92: (37, 1),
            6: (45, 0.58),
            26: (33, 0.49),
            46: (38, 1),
            50.77: (33, 1.59),
        }
        if t not in pitched:
            return
        x = time(d)
        root, octaves = pitched[t]
        for i in range(5):
            p = (
                hz(root + 12 * i)
                * d
                * (np.power(2.0, x * octaves / d) - 1)
                / (np.log(2.0) * octaves)
            )
            y = (
                wave(p + 0.05 * wave(2 * x))
                * env(x, d * 0.93, d * 0.15)
                * (x / d) ** 1.83
            )
            self.add(t - d, y, level - 7 - i * 1.1, -0.43 + 0.2 * i, 0.54, True)

    def shimmer(self, t, d, level):
        x = time(d)
        for side in (-1, 1):
            y = self.noise(x, 2750, 12800) * 0.39
            for n in (532, 720, 948, 1371, 1563, 2067):
                y += wave(n * x) * wave(n * 1.836 * x + x * 0.133 * side) * 0.095
            self.add(
                t, y * env(x, 0.003, 0.29, 3.4 / d), level, 0.68 * side, 0.31, True
            )

    def mix(self):
        x = time(2.87)
        reverb = np.zeros_like(self.verb)
        for ch in (0, 1):
            wet = self.verb[:, ch] + self.verb[:, 1 - ch] * 0.22
            ir = self.noise(x, 212, 6480) * env(x, 0.065, 0.33, 2.44)
            ir *= 0.45 / np.linalg.norm(ir)
            ir[:1170] = 0
            for ms, k in [
                (29, 0.215),
                (67, -0.156),
                (117, 0.11),
                (148, -0.082),
                (251, 0.079),
            ]:
                ir[round((ms + ch * 8.6) * 0.001 * RATE)] += k
            reverb[:, ch] = fftconvolve(wet, ir)[: len(wet)]
        stereo = self.music * self.duck[:, None] + self.fx + reverb
        stereo = filt(stereo, 29, "highpass")
        stereo *= env(time(60), 0.012, 1.04)[:, None]
        # Smooth program compression, then saturate isolated transients.
        loudness = np.sqrt(np.maximum(0.0, filt((stereo**2).mean(axis=1), 6, n=1)))
        control = np.maximum(1, loudness / 0.138) ** -0.61
        return np.tanh(stereo * control[:, None] * 1.29) * 0.926
