"""In Sync / 合拍 — cuts, foley, notation and animation use the same 128 quarter notes."""

import os
from itertools import pairwise
from math import cos, exp, pi, sin
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
WORK = Path(
    os.environ.get("RESONANCE_OUT", ROOT / "output" / "crewvela-resonance")
).resolve()
OUT = WORK / "CrewVela-InSync"
SCRATCH = WORK / "render"
for d in (OUT, SCRATCH):
    d.mkdir(exist_ok=True, parents=True)
NAME = "CrewVela-InSync"
RATE = 48000
BPM = 128
BEAT = 60.0 / BPM
SAMPLES = 22500
DURATION = 60
END = 128
TAU = pi * 2

CUTS = (
    (0, "double"),
    (6, "crew"),
    (12, "switches"),
    (20, "desktops"),
    (25, "relay"),
    (35, "handover"),
    (44, "parallel"),
    (52, "aside"),
    (56, "memory"),
    (61, "sequential"),
    (66, "review"),
    (73, "extend"),
    (81, "group"),
    (88, "tasks"),
    (96, "routines"),
    (104, "chat"),
    (112, "concert"),
    (120, "sign"),
)
# Sound actions. Some events overlap the adjacent cut intentionally.
HITS = {
    "space": 1.0,
    "echo": 1.50,
    "crunch": 4.75,
    "programmer": 6.0,
    "inspector": 7.0,
    "tester": 8.0,
    "brand": 9.0,
    "nine": 12.0,
    "select": 17.0,
    "open": 19.5,
    "grid": 20.0,
    "outgoing": 27.0,
    "incoming": 30.0,
    "return": 32.5,
    "received": 34.0,
    "handover_click": 36.0,
    "preview": 37.0,
    "confirm": 40.0,
    "attach": 41.625,
    "ask": 45.75,
    "a": 47.0,
    "b": 48.0,
    "side": 52.0,
    "bring": 55.0,
    "recall": 57.0,
    "draft": 60.0,
    "implement": 62.0,
    "inspect": 64.0,
    "diff": 66.0,
    "green": 68.0,
    "file": 69.0,
    "git": 70.0,
    "browser": 71.0,
    "cassette": 74.0,
    "jack": 78.0,
    "bot1": 82.0,
    "bot2": 83.0,
    "mention": 85.0,
    "tools": 87.0,
    "ready": 90.0,
    "assign": 91.5,
    "artifact": 93.0,
    "report": 95.0,
    "watch": 96.0,
    "clock": 100.0,
    "schedule": 102.0,
    "im1": 104.0,
    "im2": 105.0,
    "im3": 106.0,
    "reply": 109.0,
    "stop": 111.0,
    "one": 113.0,
    "drop": 114.0,
    "signature": 120.0,
}


def sat(a):
    return min(1.0, max(0.0, a))


def mix(a, b, k):
    return a + (b - a) * k


def step(a, b, x):
    u = sat((x - a) / (b - a))
    return u * u * (3.0 - 2.0 * u)


def smooth(a, b, x):
    u = sat((x - a) / (b - a))
    return u * u * u * (u * (6.0 * u - 15.0) + 10.0)


def io(x):
    u = sat(x)
    return u**4 / (u**4 + (1 - u) ** 4)


def ease(a, b, x):
    return io((x - a) / (b - a))


def rise(a, b, x):
    return 1 - (1 - sat((x - a) / (b - a))) ** 4


def spring(x, bounce=1):
    # Critical motion and a single damped elastic rebound.
    u = sat(x)
    return 1.0 - (1.0 - u) ** 4 * (cos(7.2 * u * bounce) + 0.38 * sin(7.2 * u * bounce))


def pop(a, b, x):
    return spring((x - a) / (b - a))


def gauss(x, sigma=1):
    return exp(-((x / sigma) ** 2))


def pulse(x, a, d=0.6):
    return exp(-max(0, x - a) * 3.7 / d) * step(a - 0.05, a, x)


def window(x, a, b, r=0.32):
    return step(a, a + r, x) * step(b, b - r, x)


def scene(b):
    return next(name for start, name in CUTS[::-1] if b >= start)


def pos(b, *pts):
    if b <= pts[0][0]:
        return pts[0][1]
    for (x, y), (x1, y1) in pairwise(pts):
        if b <= x1:
            return mix(y, y1, smooth(x, x1, b))
    return pts[-1][1]
