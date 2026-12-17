"""CV-09 · a sequencer built from machined panels and tactile, sprung keycaps."""

from math import cos, pi, sin

import numpy as np
from letters import CODE, COND, HEAVY, INK, LAT, LIME, MAUVE, MELON, WHITE, Tile, blend
from meter import meter
from players import VIOLET, bounce, leap, peel, player, rebound
from timing import TAU, gauss, pulse, sat, smooth, window

CHASSIS = "eeeae2"
RACK = "dedbd6"
TRIM = "b3afa9"
GRAPHITE = "282631"
VIOLET_PAD = "866bff"
DUSK = "252331"
LED = "c2ff72"
PAD_X = (-3.93, -1.19, 1.61, 4.04)
PAD_W = (2.24, 2.86, 2.27, 2.21)
PAD_NAME = ("Claude Code", "SPACE", "Codex", "Kimi Code")
PAD_TINT = ("ff6433", "fffaf0", "9fdcff", "8970f3")
SCORE_PADS = (0, 3, 6, 7, 10, 12, 14)


def screw(m, x, z, y):
    m.disk((x, y, z), 0.056, 0.021, "a09d9a", 0.009, metal=0.73)
    m.box((x, y + 0.012, z), (0.07, 0.003, 0.011), 0.001, INK, ry=0.727)


def knob(m, x, z, r, angle, c=INK):
    with m.at(x, 0, z, s=r, ry=angle):
        m.disk((0, 0.047, 0), 1.12, 0.067, "88818e", 0.022)
        m.disk((0, 0.343, 0), 1.0, 0.69, c, 0.128, rough=0.74)
        m.disk((0, 0.673, 0), 0.831, 0.069, c, 0.031, rough=0.55)
        m.box((0.0, 0.72, -0.495), (0.124, 0.037, 0.604), 0.016, WHITE)
        for j in range(16):
            a = j * TAU / 16
            m.disk((sin(a) * 0.977, 0.335, cos(a) * 0.977), 0.044, 0.421, c, rough=0.64)


def plug(m, x, z, c):
    m.disk((x, 0.041, z), 0.157, 0.062, "827976", 0.026, metal=0.824)
    m.disk((x, 0.072, z), 0.118, 0.068, GRAPHITE)
    m.disk((x, 0.246, z), 0.084, 0.315, c)
    m.disk((x, 0.332, z), 0.091, 0.112, c)


def cable(m, p0, p1, p2, p3, r, c, count=42, phase=None):
    old = np.array(p0)
    for i in range(1, count + 1):
        x = i / count
        q = (
            (1 - x) ** 3 * np.array(p0)
            + 3.0 * (1 - x) ** 2 * x * np.array(p1)
            + 3 * (1 - x) * x * x * np.array(p2)
            + x**3 * np.array(p3)
        )
        strength = gauss(x - phase, 0.089) if phase is not None else 0.0
        m.line(
            old,
            q,
            r * (1 + 0.082 * strength),
            blend(c, "fff5da", strength),
            rough=0.54,
            glow=1.067 * strength,
        )
        old = q


def dial_face():
    a = Tile(866, 220)
    a.rect(0, 0, 866, 220, 25, "171821")
    for j in range(26):
        shift = 25 + 13.53 * j
        a.rect(shift, 111.0, 8, 36 + 43 * sin(1.43 * j) ** 2, 3, "1c2d39")
    a.text("CV", 72, 64, 86, "f5eee3", HEAVY, 700)
    a.text("09", 197, 64, 86, "b89aff", HEAVY, 700)
    a.text("128", 653, 97, 170, LED, COND, 700)
    a.text("BPM", 787, 175, 32, "d7dfcf", CODE, 600)
    return a


def chassis(m, b, dark=0.0, concert=False):
    m.box((0, -0.714, 0.0), (11.6, 0.166, 4.48), 0.081, GRAPHITE)
    m.box((0, -0.436, 0.0), (11.78, 0.491, 4.65), 0.181, CHASSIS)
    m.box((0, -0.211, 0.0), (11.812, 0.158, 4.66), 0.071, "95908a", metal=0.42)
    m.box((0, -0.094, 0.0), (11.84, 0.19, 4.71), 0.09, "f5f3e9", rough=0.71)
    for s in (-1, 1):
        for z in (-1.938, 1.972):
            screw(m, 5.641 * s, z, 0.008)
    # The 16-step chase light reads across the stage like a playhead.

    for j in range(16):
        x = (j - 7.5) * 0.647
        z = 1.735
        c = GRAPHITE if j % 4 == 0 else "d1cfd2"
        phase = (b * 4 - j + 0.22) % 16 - 0.22
        lit = (1.0 - sat(phase / 2.95)) * smooth(-0.183, 0.0, phase)
        if not concert:
            lit *= window(b, 5.417, 12.08, 0.291)
        pressed = pulse(b, 1 + j * 0.5, 0.6) if j in (0, 1) else 0.0
        if b > 111:
            pressed = pulse(b, 113.0, 0.72) if j == 0 else 0.0
        lit = max(lit, pressed)
        if j in SCORE_PADS:
            c = "a897ed"
        c = blend(c, LIME if concert else "ff5b22", lit)
        m.box((x, 0.018, z), (0.568, 0.095, 0.389), 0.044, "575160")
        m.box((x, 0.105 - 0.037 * lit, z), (0.514, 0.144, 0.334), 0.059, c, glow=lit)
        m.disk(
            (x, 0.018, z - 0.362),
            0.028,
            0.015,
            blend(TRIM, MELON, smooth(0.0, 0.097, lit)),
            glow=lit * 2.314,
        )
        if j % 4 == 0:
            m.label(
                str(j + 1).zfill(2),
                (x - 0.193, 0.014, z + 0.308),
                0.161,
                GRAPHITE,
                face=CODE,
                weight=500,
            )
    m.box((0, 0.015, -1.684), (4.24, 0.077, 0.844), 0.035, GRAPHITE)
    m.graphic("display", dial_face, (0, 0.061, -1.688), 3.94, h=0.755)
    levels = meter(b)
    for j in range(26):
        h = 0.052 + 0.206 * levels[j + 4]
        m.box(
            (-1.816 + j * 0.105, 0.072, -1.516),
            (0.056, 0.015, h),
            0.007,
            MAUVE,
            glow=1.37,
        )
    for j in range(5):
        m.box(
            (2.51 + 0.256 * j, 0.041, -1.695),
            (0.186, 0.128, 0.589),
            0.048,
            "605a63" if j != 2 else MELON,
        )
    for k in (0, 1, 2):
        knob(
            m,
            -5.03 + k * 0.921,
            -1.686,
            0.33,
            -0.51 + k * 0.84 + 0.26 * sin(b + k),
            VIOLET if k == 2 else GRAPHITE,
        )
    for row in range(5):
        for j in range(9):
            m.disk(
                (4.02 + j * 0.163, 0.006, -1.987 + 0.145 * row),
                0.043,
                0.012,
                "353440",
                bevel=0.006,
            )
    for s in (-1, 1):
        for j in range(9):
            m.box(
                (5.563 * s, 0.012, -0.91 + j * 0.239),
                (0.197, 0.023, 0.058),
                0.011,
                TRIM,
            )
        for j in range(4):
            m.box(
                (s * (4.82 + 0.154 * j), -0.432, 2.328),
                (0.059, 0.147, 0.016),
                0.007,
                GRAPHITE,
            )
    m.label("CrewVela", (-3.411, -0.443, 2.331), 1.297, INK, False, HEAVY, 700, -0.059)
    m.label("CV-09", (3.74, -0.441, 2.331), 0.701, GRAPHITE, False, CODE)
    m.box((0.0, -0.43, 2.327), (2.58, 0.047, 0.015), 0.007, GRAPHITE)
    m.box((0.0, -0.428, 2.338), (2.382, 0.026, 0.008), 0.004, VIOLET, glow=0.71)


def pad(m, j, amount):
    x = PAD_X[j]
    w = PAD_W[j]
    top = 0.576 - 0.132 * amount
    m.box((x, 0.006, 0.0), (w + 0.145, 0.07, 2.361), 0.035, "a19ca6")
    m.box((x, 0.035, 0.0), (w + 0.088, 0.073, 2.294), 0.033, "272731")
    m.box((x, top - 0.269, 0.0), (w, 0.527, 2.16), 0.156, PAD_TINT[j], rough=0.48)
    m.label(
        PAD_NAME[j],
        (x, top - 0.213, 1.089),
        0.963 if j != 1 else 1.116,
        "151520",
        False,
        CODE if j == 1 else LAT,
        700,
        0.104 if j == 1 else -0.024,
    )
    m.box(
        (x, top - 0.021, -0.884),
        (w * 0.51, 0.057, 0.067),
        0.025,
        "5e5966",
        glow=0.22 + amount,
    )
    if j == 1:
        for sg in (-1, 1):
            m.box(
                (x + sg * 0.859, top - 0.262, 1.087),
                (0.091, 0.039, 0.007),
                0.003,
                "aaa5a1",
            )
    return top


def play(m, b, *, concert=False, cover=False):
    # Characters track the actual vertical travel of the caps on contact.
    m.dark = 0.0 if not concert else 0.8
    m.floor(-0.801, "f8f5ed" if not concert else "1a142c")
    chassis(m, b, m.dark, concert)
    for j, at in enumerate((6.0, 1.0, 7.0, 8.0)):
        if concert:
            if j == 1:
                at = 113.0
            else:
                at = 115.0 + [0, 0, 0.5, 1.0][j]
        age = b - at
        press = gauss(age, 0.143)
        if not concert and j == 1:
            press = gauss(b - 1, 0.208)
        if cover:
            press = 0.0
        pulse_time = b - 9 if not concert else b - 114.0
        lift = 0.0
        if pulse_time >= 0 and age > 0.47 and not cover:
            p = (pulse_time - j * 0.131) % 1.0
            groove = smooth(0, 0.333, min(pulse_time, age - 0.47))
            lift = (
                max(0.0, 4.0 * p * (0.834 - p)) * (0.21 if concert else 0.091) * groove
            )
            contact = gauss(min(abs(p - 0.868), abs(p + 0.132)), 0.132)
            press += contact * (0.57 if concert else 0.25) * groove
        if not concert and j == 1 and b < 4.67:
            lift = leap(b, 1.112, 1.85, 0.247)
        if concert and j == 1 and age < 1:
            lift = leap(b, 113.09, 113.939, 0.346)
        if j != 1 and age >= 0:
            lift += rebound(age)
        top = pad(m, j, min(1.0, press))
        if age <= -1.30 and j != 1:
            continue
        if j == 1:
            height = lift + max(0.0, -age) ** 1.57 * (0.77 if not concert else 0.622)
            look = 0.196 * window(b, 1.72, 2.84, 0.37) - 0.157 * window(
                b, 2.71, 5.74, 0.33
            )
            roll = -0.083 * cos(b * 3.14) * (0.54 + press) + 0.11 * window(
                b, 2.0, 5.0, 0.44
            )
            turn = (0.171 - 0.146 * smooth(4.36, 6.86, b)) if not concert else -0.08
            shock = window(b, 1.47, 5.23, 0.39)
            s = 1.0 - 0.187 * press + 0.044 * gauss(age - 0.281, 0.166)
            with m.at(PAD_X[j], top + height, -0.048, s=1.034, ry=turn, rx=-0.082):
                peel(
                    m,
                    b,
                    squash=s,
                    roll=roll,
                    look=look,
                    surprise=shock,
                    wink=gauss(b - 116.3, 0.157),
                )
        else:
            # One pose on both sides of the downbeat. The airborne arc ends
            # exactly on the moving pad, at the first point of the rebound.
            u = max(0.0, -age / 0.957)
            k = (0, 0, 1, 2)[j]
            tilt = 0.037 * sin(b * pi + j) + bounce(age) * 0.34
            with m.at(
                PAD_X[j] + u * (-2.0, 0, 0.6, 2.3)[j],
                top + lift - 0.026 + 5.7 * u * (1.43 - 0.43 * u),
                -0.06,
                s=(0.988, 1.0, 1.04, 0.907)[j],
                ry=(0.091, 0, -0.011, -0.063)[j] + 0.37 * u,
                rz=tilt + 0.426 * u,
                stretch=(1.0, 1.0 - 0.061 * press, 1.0),
            ):
                energy = 1.07 if concert else 0.74
                player(m, k, b, energy + (0.38 - energy) * u)
