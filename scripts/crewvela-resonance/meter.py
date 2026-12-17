"""The light desk listens to the print, including the single-hit break."""

from functools import lru_cache

import numpy as np
from scipy.io import wavfile
from scipy.ndimage import gaussian_filter1d
from timing import BEAT, DURATION, RATE, SCRATCH

FRAMES = 120
BANDS = 36


@lru_cache(1)
def analyse():
    rate, source = wavfile.read(SCRATCH / "mix.wav")
    if rate != RATE or source.shape != (DURATION * rate, 2):
        raise ValueError("need a 60 s stereo print")
    x = source.mean(axis=1)
    window = 3072
    freqs = np.fft.rfftfreq(window, 1.0 / RATE)
    bands = np.geomspace(37.0, 14200.0, BANDS)
    footprint = np.exp(
        -0.5 * (np.log(np.maximum(freqs[:, None], 1.0) / bands) / 0.138) ** 2
    )
    footprint /= np.maximum(footprint.sum(axis=0), 1.0)
    data = np.pad(x, window // 2)
    frames = np.lib.stride_tricks.sliding_window_view(data, window)[:: RATE // FRAMES]
    shape = np.hanning(window)
    # Keep a short attack and longer fall, like a meter on a hardware channel strip.
    bank = []
    for i in range(0, len(frames), 240):
        energy = abs(np.fft.rfft(frames[i : i + 240] * shape, axis=1)) ** 2
        bank.append(energy @ footprint)
    db = 10.0 * np.log10(np.vstack(bank) + 1e-9)
    cap = np.percentile(db, 98.2, axis=0)
    drive = np.clip((db - cap + 28.0) / 29.0, 0.0, 1.12) ** 1.46
    for i in range(1, len(drive)):
        drive[i] = np.maximum(drive[i], drive[i - 1] * 0.914)
    value = gaussian_filter1d(drive, 1.077, axis=0)
    return np.ascontiguousarray(value, dtype="f4")


def meter(beat):
    q = max(0.0, min(DURATION - 1.0 / FRAMES, beat * BEAT)) * FRAMES
    n = int(q)
    dat = analyse()
    return dat[n] + (dat[n + 1] - dat[n]) * (q - n)
