"""Modal percussion and a small additive orchestra. No recorded samples."""

from functools import lru_cache
from math import cos, sin

import numpy as np
from synth import RATE, Studio, env, hz, time, wave


@lru_cache(None)
def timbre(note, kind, bright):
    # A periodic waveform per register; high harmonics attenuate toward Nyquist.
    f = hz(note)
    n = 8192
    b = np.zeros(n // 2 + 1, dtype=np.complex128)
    for j in range(1, min(72, int(17400 / f))):
        u = f * j
        if kind == "bow":
            amp = (
                0.62
                + 1.16 * np.exp(-(((u - 490) / 263) ** 2))
                + 0.36 * np.exp(-(((u - 1850) / 550) ** 2))
            ) / j**0.93
            amp *= 0.13 + 0.87 / (1.0 + (u / (1300 if bright == 0 else 5900)) ** 2)
            amp *= 0.82 + 0.17 * cos(j * 4.52) + 0.085 * sin(j * 3.166)
        elif kind == "brass":
            amp = 0.71 / j**0.76 + 1.19 * np.exp(-(((j - 2.0) / 1.14) ** 2)) / j**0.32
            amp += 0.41 * np.exp(-(((u - 747) / 273) ** 2)) + 0.1 * np.exp(
                -(((u - 1110) / 376) ** 2)
            )
            amp *= 1.0 / (1 + (u / (2180 if bright else 480)) ** 3)
        elif kind == "choir":
            amp = 0.13 / j**0.78
            for center, width, v in (
                (684, 104, 0.935),
                (1090, 139, 0.57),
                (2670, 321, 0.116),
                (3190, 278, 0.063),
            ):
                amp += v * np.exp(
                    -(((u - center * (1.0 + bright * 0.076)) / width) ** 2)
                )
            amp = amp / np.sqrt(j)
        elif kind == "flute":
            amp = 1.0 / j**1.79 + 0.23 * np.exp(-(((j - 3.0) / 0.77) ** 2))
        else:
            raise ValueError(kind)
        b[j] = amp * np.exp(1j * (0.271 * j + 0.11 * sin(j * 1.8) + 0.0019 * j * j))
    table = np.fft.irfft(b, n=n)
    table *= 0.46 / np.std(table)
    return np.r_[table, table[0]]


def read(table, index):
    return table[index]


def bend(x):
    a = np.clip(x, 0.0, 1.0)
    return a * a * (3.0 - 2.0 * a)


class Hall(Studio):
    def __init__(self):
        super().__init__()
        self.rng = np.random.default_rng(7921)

    def voice(
        self,
        t,
        note,
        duration,
        db,
        kind="bow",
        pan=0,
        width=0.36,
        attack=0.21,
        release=0.41,
        full=0.65,
        voices=4,
        send=0.48,
    ):
        x = time(duration)
        a = bend(x / attack) * bend((x[-1] - x) / release)
        if kind == "choir":
            a = a**0.6
        f = hz(note)
        detune = {"bow": 0.0068, "brass": 0.0038, "flute": 0.0018, "choir": 0.009}[kind]
        carrier = timbre(note, kind, 0)
        shine = timbre(note, kind, 1)
        dynamic = (0.73 + 0.27 * wave(x * 0.346 + 0.62)) * full + 0.17 * a
        attack_pitch = -0.012 * np.exp(-x * 31)
        if kind == "brass":
            dynamic = (0.48 + 0.52 * bend(x / (duration * 0.89))) * full + 0.097
            attack_pitch = -0.016 * np.exp(-x * 7.0)
        for i in range(voices):
            ph = self.rng.uniform()
            # Slow tuning changes make the choir breathe between phrases.
            vibrato = detune * 0.73 * wave(x * self.rng.uniform(4.5, 6.15) + ph)
            drift = detune * 0.47 * wave(x * self.rng.uniform(0.39, 0.87) + 0.56 * ph)
            tuning = (
                1.0
                + detune * self.rng.uniform(-1.0, 1.0)
                + attack_pitch
                + drift
                + vibrato
            )
            phase = ph + np.cumsum(f / RATE * tuning)
            address = np.bitwise_and((8192 * phase).astype("i4"), 8191)
            y = (
                read(carrier, address) * (1.0 - dynamic)
                + read(shine, address) * dynamic
            )
            y *= a * (0.85 + 0.125 * wave(x * (0.61 + ph) + ph))
            if i == 0 and kind in ("brass", "bow"):
                y += 0.039 * self.noise(x, 280, 3400) * a * np.exp(-x * 11)
            balance = pan + width * (2.0 * i / max(1, voices - 1) - 1)
            self.add(
                t + self.rng.uniform(-0.017, 0.018),
                y,
                db - 10 * np.log10(voices),
                balance,
                send,
            )

    def spiccato(self, t, note, db, pan=0, tenuto=0.287):
        x = time(tenuto)
        f = hz(note)
        table = timbre(note, "bow", 1)
        phase = x * f + 0.013 * wave(x * 6.1) + 0.046 * np.exp(-x * 49)
        y = 0.0
        for drift in (-0.005, 0.002, 0.007):
            index = (8192 * (self.rng.random() + phase * (1.0 + drift))).astype(
                "i4"
            ) & 8191
            y += read(table, index)
        bow = self.noise(x, 1760, 6700) * 0.057
        amplitude = bend(x / 0.019) * bend((tenuto - x) / (0.7 * tenuto))
        data = amplitude * (0.69 * y + bow) * np.exp(-x * 3.75)
        self.add(t, data, db + 1.7, pan, 0.37)

    def strike(self, t, note, level, pan=0.0, decay=2.19, bright=0.71):
        """Damped felt against a resonant metal tongue."""
        x = time(decay)
        f = hz(note)
        y = 0.0
        for k, (ratio, power, speed) in enumerate(
            (
                (1.0, 1.0, 1.32),
                (2.008, 0.268, 1.69),
                (2.989, 0.149, 2.42),
                (4.124, 0.076, 3.16),
                (5.38, 0.041, 4.12),
                (6.186, 0.054, 3.55),
                (8.84, 0.012, 5.75),
            )
        ):
            p = f * ratio * x + 0.025 * (1.0 - np.exp(-244 * x)) * (k + 1)
            y += (
                power
                * (wave(p) + 0.47 * wave(p * 1.0029))
                * (bright if k else 1.0)
                * np.exp(-x * speed)
            )
        y += 0.082 * self.noise(x, 690, 6100) * np.exp(-x * 201)
        self.add(t, y * env(x, 0.003, min(0.4, decay * 0.45)), level - 1.2, pan, 0.67)

    def drum(self, t, f, level, pan=0, room=0.47):
        """A stretched membrane, shell modes and the sound of the beater."""
        x = time(1.31)
        y = 0.0
        for ratio, power, tau in (
            (1, 1.0, 4.1),
            (1.473, 0.48, 6.8),
            (1.997, 0.32, 7.7),
            (2.295, 0.22, 9.1),
            (2.651, 0.178, 11.5),
            (3.01, 0.21, 9.0),
            (4.1, 0.137, 14.0),
            (5.14, 0.11, 23.0),
        ):
            p = (
                f
                * ratio
                * (x + 0.0077 * (1 - np.exp(-37 * x)) + 0.001 * np.exp(-x * 410))
            )
            y += power * wave(p + 0.028 * ratio) * np.exp(-tau * x)
        head = 0.436 * self.noise(x, 97, 1320) * np.exp(-25.0 * x)
        slap = 0.23 * self.noise(x, 1565, 5708) * np.exp(-133 * x)
        self.add(
            t,
            np.tanh((y + head + slap) * 0.91) * env(x, 0.0014, 0.33),
            level,
            pan,
            room,
            True,
        )

    def impact(self, t, key, level):
        """Sub, tuned metal and distant reflected transients for the large cuts."""
        x = time(3.62)
        f = hz(key)
        curve = f * x + 2.66 * (1.0 - np.exp(-x * 14.2))
        data = wave(curve) + 0.513 * wave(2.0 * curve) + 0.143 * wave(3.01 * curve)
        self.add(t, data * env(x, 0.005, 0.54, 1.995), level, 0, 0.29, True)
        for side in (-1, 1):
            explosion = self.noise(x, 43, 231) * 0.68 + self.noise(x, 417, 1891) * 0.21
            explosion += self.noise(x, 3900, 9460) * 0.068
            self.add(
                t + 0.018 * (side + 1),
                explosion * env(x, 0.014, 0.58, 3.03),
                level - 3.6,
                side * 0.55,
                0.72,
                True,
            )
            self.drum(
                t + 0.058 + side * 0.017,
                72 + side * 2.71,
                level - 5.6,
                side * 0.43,
                0.66,
            )
            self.drum(
                t + 0.236 + side * 0.027,
                78 + side * 1.66,
                level - 13,
                side * 0.36,
                0.82,
            )
        self.duck[int(t * RATE) : int(t * RATE) + 12000] *= 1 - 0.22 * np.exp(
            -time(0.25) * 11.5
        )

    def whoosh(self, t, duration, db, sign=1, low=False):
        # Time-variant filters and amplitude panning follow the camera.
        x = time(duration)
        u = x / duration
        amp = bend(u / 0.68) * bend((1.0 - u) / 0.32)
        base = self.noise(x, 64, 541 if low else 1140)
        mid = self.noise(x, 496, 2900)
        high = self.noise(x, 2700, 9100)
        sweep = np.exp(-(((u - 0.56) / 0.196) ** 2))
        whistling = wave(135 * x + 224 * duration * u * u) * (1.0 - u)
        y = (base * 0.84 + 0.26 * mid + 0.15 * sweep * high + 0.2 * whistling) * amp
        start = t - duration * 0.61
        for side in (-1, 1):
            a = 0.56 + sign * side * (u - 0.56) * 1.08
            self.add(start + 0.008 * side, y * a, db, side * 0.832, 0.34, True)

    def rise(self, t, duration, note, level):
        x = time(duration)
        u = x / duration
        envs = u**1.87 * bend((1.0 - u) / 0.057)
        for i in range(5):
            op = 2 if i % 2 else 1
            ph = (
                duration
                * hz(note + 12 * i)
                * (np.exp2(op * u) - 1.0)
                / (np.log(2.0) * op)
            )
            y = wave(ph + 0.073 * wave(ph * 2.003)) * 0.71 + 0.29 * wave(ph * 1.009)
            self.add(
                t - duration, y * envs, level - 1.33 * i, -0.49 + i * 0.245, 0.5, True
            )
        self.air(t, duration, level - 0.72, reverse=True)

    def pulse(self, t, note, level, pan=0, duration=0.4):
        x = time(duration)
        ph = x * hz(note) + 0.065 * (1.0 - np.exp(-x * 73.0))
        y = (
            0.7 * wave(ph)
            + 0.23 * wave(2.0 * ph)
            + 0.08 * wave(3.02 * ph)
            + 0.051 * wave(ph * 4.0)
        )
        self.add(t, y * env(x, 0.008, 0.063, 6.4), level, pan, 0.33)

    def texture(self, t, length, level):
        x = time(length)
        for side in (-1, 1):
            base = self.noise(x, 49, 212)
            glass = self.noise(x, 356, 1338)
            y = (base * 0.37 + 0.18 * glass) * (
                0.71 + 0.26 * wave(x * 0.43 + 0.31 * side)
            )
            self.add(t, y * env(x, 0.45, 0.65), level, side * 0.618, 0.56, True)
