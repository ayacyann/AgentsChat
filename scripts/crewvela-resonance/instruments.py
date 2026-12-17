"""Dry synthesis for a small house band. No recordings, samples or rendered inputs."""

from functools import lru_cache

import numpy as np
from scipy.ndimage import uniform_filter1d
from scipy.signal import butter, fftconvolve, sosfilt
from timing import BEAT, END, RATE, SAMPLES, TAU


def gain(x):
    return 10 ** (x / 20.0)


def freq(n):
    return 440.0 * np.exp2((n - 69.0) / 12.0)


def sin(ph):
    return np.sin(ph * TAU)


@lru_cache(90)
def time(d):
    return np.arange(round(RATE * d)) / RATE


def filt(x, cut, mode="lowpass", n=2):
    return sosfilt(butter(n, cut, fs=RATE, btype=mode, output="sos"), x, axis=0)


def env(x, a, r, d=0):
    return np.clip(x / a, 0, 1) * np.clip((x[-1] - x) / r, 0, 1) * np.exp(-x * d)


def smooth(x):
    a = np.clip(x, 0, 1)
    return a * a * (3.0 - 2.0 * a)


def soft(x, stretch):
    return np.tanh(x * stretch) / stretch


def clickenv(x, d):
    return env(x, 0.00054, 0.012, d)


class Bus:
    def __init__(self):
        self.rng = np.random.default_rng(232119)
        self.buses = {
            k: np.zeros((SAMPLES * END, 2))
            for k in ["keys", "air", "bass", "drums", "room", "fx", "echo", "far"]
        }
        self.duck = np.ones(SAMPLES * END)
        self.records = []

    def noise(self, x, lo, hi):
        q = filt(self.rng.normal(size=len(x)), [lo, hi], "bandpass")
        return q / (np.std(q) + 1e-9)

    def add(
        self,
        b,
        signal,
        db,
        pan=0,
        *,
        name="keys",
        room=0.0,
        echo=0.0,
        far=0.0,
        lag=0.0,
        event=None,
    ):
        start = round(SAMPLES * b + RATE * lag)
        cut = slice(max(0, start), min(SAMPLES * END, start + len(signal)))
        if start >= SAMPLES * END or start + len(signal) <= 0:
            return
        mono = signal[max(0, -start) :][: len(self.buses[name][cut])] * gain(db)
        if event:
            self.records.append((event, round(b, 6), round(start / RATE, 6)))
        for c in range(2):
            part = mono * np.sqrt((1 + pan * (2 * c - 1)) * 0.5)
            self.buses[name][cut, c] += part
            if room:
                self.buses["room"][cut, c] += part * room
            if echo:
                self.buses["echo"][cut, c] += part * echo
            if far:
                self.buses["far"][cut, c] += part * far

    def sidechain(self, b, d=0.25, power=0.8):
        i = int(b * SAMPLES)
        x = time(d)
        start = max(0, i - 199)
        end = min(len(self.duck), i + len(x))
        t = (np.arange(start, end) - i) / RATE
        mult = 1.0 - power * (1.0 - smooth((t - 0.022) / (0.8 * d))) * smooth(
            (t + 0.0041) / 0.0041
        )
        self.duck[start:end] = np.minimum(mult, self.duck[start:end])

    def ambience(self, source, length, brightness, delay):
        result = np.zeros_like(source)
        x = time(length)
        for channel in (0, 1):
            n = self.noise(x, 237, brightness)
            tail = n * env(x, 0.026, length * 0.21, 6.4 / length)
            tail[: round(delay * RATE)] = 0
            tail *= 0.82 / np.linalg.norm(tail)
            for v, vol in (
                (0.03, 0.19),
                (0.043, -0.26),
                (0.067, 0.147),
                (0.088, -0.113),
                (0.106, 0.093),
            ):
                tail[round((v + delay + channel * 0.0047) * RATE)] += vol
            data = source[:, channel] * 0.945 + source[:, 1 - channel] * 0.255
            result[:, channel] = fftconvolve(data, tail)[: len(data)]
        return result

    def print_mix(self):
        b = self.buses
        delays = np.zeros_like(b["echo"])
        src = filt(b["echo"], [245, 4950], "bandpass")
        for j, level in enumerate((-5.0, -10.0, -15.0, -20.0, -25.0, -30.0)):
            delay = round((j + 1) * 0.75 * SAMPLES)
            delays[delay:] += src[:-delay, :: (-1 if j % 2 == 0 else 1)] * gain(level)
        room = self.ambience(b["room"] + delays * 0.24, 0.62, 7020, 0.012) * 1.14
        far = self.ambience(b["far"], 2.21, 6330, 0.035) * 1.29
        pump = self.duck[:, None]
        # A little headroom at stop time is reserved for the key and the single hit.
        x = np.arange(len(pump)) / SAMPLES
        cuts = np.ones_like(pump)
        for lo, hi, db in [
            (4.7, 5.93, -23),
            (24.33, 24.985, -13),
            (34.55, 35.1, -10),
            (43.21, 44.04, -9),
            (72.57, 73.0, -13),
            (80.34, 81.0, -11),
            (103.59, 104.0, -18),
            (110.73, 114.0, -33),
            (119.45, 120.0, -29),
        ]:
            w = smooth((x - lo) / 0.2) * (1.0 - smooth((x - hi + 0.064) / 0.075))
            cuts[:, 0] *= 1.0 - (1.0 - gain(db)) * w
        core = (
            b["keys"] * (0.62 + 0.38 * pump)
            + b["air"] * (0.34 + 0.66 * pump)
            + b["bass"] * pump
            + b["drums"]
        )
        # Offset early reflections for the keys; keep kick and bass mono.
        direct = filt(b["keys"], [255, 7700], "bandpass")
        direct = np.c_[np.roll(direct[:, 1], 589), np.roll(direct[:, 0], 971)]
        direct[:980] = 0
        wet = delays * 1.21 + room + far + 0.224 * direct
        stem = core * cuts + wet * (0.24 + 0.76 * cuts) * (0.61 + 0.39 * pump)
        fx = b["fx"]

        # Preserve the attacks with stereo-linked, look-ahead limiting.
        def tone(y):
            y = filt(y, 29, "highpass")
            # Shelving the bottom octave frees room for the felt beater on phone speakers.
            y -= 0.177 * filt(y, 101, n=1)
            y += 0.051 * filt(y, 5100, "highpass")
            sides = filt((y[:, 0] - y[:, 1]) * 0.5, 177, "highpass")
            y[:, 0] += 0.536 * sides
            y[:, 1] -= 0.536 * sides
            return y

        mix = tone(stem + fx)

        rms = np.sqrt(
            np.maximum(0.0, uniform_filter1d((mix**2).mean(axis=1), int(0.096 * RATE)))
        )
        control = np.maximum(rms / 0.145, 1.0) ** -0.39
        control = uniform_filter1d(control, 3201)
        mix *= control[:, None]
        mix = np.tanh(mix * 1.105)
        mix *= 0.801 / np.max(abs(mix))
        mix *= env(time(60), 0.004, 0.35)[:, None]
        return mix


class Band(Bus):
    def kick(self, b, db=-9, softness=0, *, fx=False, event=None):
        x = time(0.469)
        f = 49.3 + softness * 4.1
        p = f * x + 3.11 * (1 - np.exp(-32 * x)) + 0.451 * (1 - np.exp(-528 * x))
        energy = np.exp(-x * (8.52 + 5.54 * softness)) * np.exp(
            -np.maximum(0.0, x - 0.24) * 19.0
        )
        thud = (
            sin(p)
            + 0.186 * sin(p * 2.0 + 0.73) * np.exp(-12.0 * x)
            + 0.052 * sin(3 * p + 0.11)
        )
        y = 1.16 * np.tanh(thud * 1.84) * energy + 0.077 * sin(3.0 * p) * np.exp(
            -x * 18.1
        )
        hit = 0.178 * self.noise(x, 1200, 9400) * np.exp(-x * 587)
        z = clickenv(x, 0) * (y + hit)
        self.add(b, z, db, name="fx" if fx else "drums", event=event)
        self.sidechain(b, 0.256, 0.844 - softness * 0.11)

    def clap(self, b, db, pan=0.031):
        for hand in (-1.0, 1.0):
            x = time(0.297)
            n = self.noise(x, 872, 9600)
            bright = self.noise(x, 2186, 11200)
            cl = np.zeros_like(x)
            for gap, weight in (
                (0.0, 0.78),
                (0.008, 0.66),
                (0.014, 0.87),
                (0.022, 0.77),
            ):
                z = np.maximum(x - gap, 0)
                cl += (x >= gap) * weight * np.exp(-z * (180 if gap < 0.02 else 41.0))
            y = (0.73 * n + 0.19 * bright) * cl + 0.37 * self.noise(
                x, 570, 2500
            ) * np.exp(-x * 23)
            y += 0.48 * sin(189 * x + 0.542 * (1 - np.exp(-61 * x))) * np.exp(-x * 38)
            self.add(
                b,
                soft(y, 1.37) * env(x, 0.00043, 0.072),
                db,
                pan + 0.414 * hand,
                name="drums",
                room=0.32,
                lag=0.0023 * hand,
            )

    def tick(self, b, db, pan, d=0.079, brush=False):
        x = time(d)
        # Non-harmonic metal partials over two bands of filtered noise.
        z = (
            sin(x * 3058.11) * sin(7267 * x)
            + 0.48 * sin(x * 8159) * sin(x * 4412.3)
            + 0.6 * sin(x * 11471)
        )
        air = self.noise(x, 7027, 16680) * 0.84 + 0.33 * self.noise(x, 4452, 9601)
        y = air if brush else (0.68 * air + 0.29 * z)
        y = y * env(x, 0.009 if brush else 0.00057, 0.024, 4.32 / d)
        self.add(b, y, db, pan, name="drums", room=0.12)

    def rim(self, b, db, pan):
        x = time(0.19)
        y = 0.42 * self.noise(x, 2210, 7697) * np.exp(-x * 143)
        for ratio, amp in (
            (1, 0.87),
            (1.486, 0.62),
            (2.61, 0.49),
            (4.392, 0.29),
            (6.45, 0.12),
        ):
            y += (
                amp
                * sin(633 * ratio * x + 0.027 * (1.0 - np.exp(-569 * x)))
                * np.exp(-x * (42 + 19 * ratio))
            )
        self.add(b, y * clickenv(x, 0), db, pan, name="drums", room=0.38)

    def bass(self, b, note, db, d=0.39, glide=0.0, bright=0.7):
        x = time(d * BEAT + 0.023)
        f = freq(note)
        p = f * x + glide * 0.088 * (1.0 - np.exp(-60 * x))
        main = sin(p) + 0.25 * sin(2 * p - 0.041) + 0.119 * sin(3 * p + 0.109)
        z = sin(p + 0.127 * sin(p) * np.exp(-27 * x)) + 0.123 * sin(4 * p) * np.exp(
            -13 * x
        )
        p2 = p * 1.004
        rubber = (
            sin(2 * p2 + 0.16 * sin(p) * np.exp(-15 * x))
            + 0.39 * sin(3 * p)
            + 0.179 * sin(5 * p)
        )
        y = (
            0.76 * main
            + 0.41 * z
            + bright * 0.56 * rubber * (0.18 + 0.82 * np.exp(-x * 18.0))
        )
        y = soft(y, 1.12) * env(x, 0.0052, min(0.057, d * 0.21), 1.49)
        self.add(b, y, db, name="bass")
        self.add(b, y * 0.324, db - 1.2, -0.1, name="bass", lag=0.001)

    def mallet(self, b, note, db, pan=0, color=0.63, decay=0.29, echo=0.21, wood=0.0):
        x = time(0.78)
        p = freq(note) * x + 0.017 * (1 - np.exp(-152 * x))
        damp = 1.0 / decay
        # Round rubber synth attack with a tuned, hollow wood body.
        y = sin(p + 0.126 * color * sin(2 * p + 0.117) * np.exp(-x * 30)) * 0.89
        y += 0.32 * sin(2 * p * 1.00091 + 0.017) * np.exp(-x * 11.9)
        y += color * (
            0.266 * sin(3.0 * p) * np.exp(-17.3 * x)
            + 0.112 * sin(4.0 * p) * np.exp(-32 * x)
        )
        y += wood * (0.222 * sin(3.97 * p) + 0.12 * sin(5.722 * p)) * np.exp(-x * 38)
        y += self.noise(x, 362, 3712) * 0.096 * color * np.exp(-180.0 * x)
        out = y * env(x, 0.00248, 0.067, 2.91 * damp)
        self.add(b, out, db, pan, room=0.158, echo=echo, far=0.13)

    def prism(self, b, note, db, pan=0, d=0.42, tone=0.81):
        # Filtered, phase-locked harmonic series with a fast closing filter.
        x = time(d + 0.17)
        f = freq(note)
        p = f * x + 0.0286 * (1.0 - np.exp(-97 * x))
        y = 0
        for j in range(1, 10):
            envelope = np.exp(-x * (3.5 + 4.3 * j))
            y += (
                ((1.0 - 0.23 * cospi(j * 0.613)) / j**1.08)
                * sin(j * p + 0.0066 * j * j)
                * envelope
                * tone ** (j - 1)
            )
        self.add(b, y * env(x, 0.0023, 0.091), db, pan, room=0.183, echo=0.23, far=0.11)

    def sheen(self, b, notes, db, d=4.0, softness=0.45):
        x = time(BEAT * d + 0.24)
        for j, n in enumerate(notes):
            f = freq(n)
            for side in (-1, 1):
                ph = self.rng.random()
                p = (
                    f * x * (1.0 + self.rng.uniform(0.0018, 0.0049) * side)
                    + ph
                    + 0.033 * sin(3.31 * x + ph)
                )
                sig = (
                    sin(p)
                    + 0.378 * sin(2.0 * p + 0.3)
                    + 0.149 * sin(3.0 * p)
                    + 0.064 * sin(p * 5)
                )
                breathe = 0.81 + 0.19 * sin(x * 1.134 + 2.85 * j)
                self.add(
                    b,
                    sig * env(x, softness, 0.33, 0.25) * breathe,
                    db - 3.9 - j * 0.72,
                    side * 0.715,
                    name="air",
                    far=0.393,
                )


def cospi(q):
    return np.cos(np.pi * q)
