"""Projected elements of CrewVela. Local coordinates start at a panel's upper left."""

from math import cos, pi, sin

from letters import (
    BLACK,
    GRAPE,
    INK,
    LAT,
    MAUVE,
    MINT,
    PAPER,
    WHITE,
    ZH,
    blend,
)
from symbols import agent, glyph
from timing import TAU, gauss, pop, rise, sat, smooth, step

NIGHT = "161519"
GRAPHITE = "242328"
TITLE = "fbfaf9"
SUB = "adaab7"
LINE = "3a393f"
HAZE = "ebe6fc"
EDGE = "dedde3"
MUTED = "716f7c"
FRESH = "00845e"
CORAL = "ff855b"
PUNCH = "ffb590"
BLUE = "99d8ff"


def card(i, x, y, w, h, r=28, paper=PAPER, stroke=None, lift=0.8, alpha=1.0, thick=0.0):
    if lift:
        i.cast(x + w * 0.5, y + h * 0.5, w, h, r, alpha, lift)
    if thick:
        i.rect(x, y + thick, w, h, r, blend(paper, INK, 0.52), alpha)
        i.rect(x, y + thick * 0.58, w, h, r, blend(paper, INK, 0.27), alpha)
    i.rect(x, y, w, h, r, paper, alpha)
    if stroke:
        i.rect(x, y, w, h, r, stroke, alpha, stroke=1.84)


def tag(
    i,
    x,
    y,
    label,
    *,
    sz=26,
    fg=GRAPE,
    bg=HAZE,
    height=None,
    pad=19,
    wt=610,
    align=0.0,
    r=12,
    a=1.0,
    face=ZH,
):
    width = i.measure(label, sz, face, wt) + 2 * pad
    h = height or sz * 1.71
    left = x - align * width
    i.rect(left, y - h * 0.5, width, h, r, bg, a)
    i.text(label, left + pad, y - 0.018 * sz, sz, fg, wt, a=a, face=face)
    return width


def sub(i, b, start, stop, key, msg, light=True, point=977, sz=47):
    u = rise(start, start + 0.686, b)
    end = smooth(stop - 0.494, stop, b)
    a = u * (1 - end)
    if a < 0.002:
        return
    name = 34
    k = i.measure(key, name, ZH, 720) + 45 if key else 0
    total = i.measure(msg, sz, ZH, 690, -0.022) + (k + 26 if key else 0.0)
    x = -total * 0.5
    with i.at(960, point + (1 - u) * 46 - 18 * end, s=0.964 + 0.036 * u, a=a):
        if key:
            with i.at(
                x + k * 0.5,
                0,
                s=0.86 + 0.14 * pop(start, start + 0.852, b),
                rz=-0.043 * (1 - u),
            ):
                i.box(0, 0, k, 62, 14, GRAPE if light else MAUVE)
                i.mid(key, 0, -2, name, WHITE if light else "24183b", 720)
        i.text(
            msg,
            x + (k + 26 if key else 0.0),
            -1,
            sz,
            INK if light else WHITE,
            690,
            track=-0.022,
            reveal=(b - start, 0.016, 0.416, 17, 0.0),
        )


def cursor(
    i, b, at, x, y, dx=188, dy=127, size=72, lead=0.81, tail=0.53, dark=False, turn=0.03
):
    if not at - lead <= b <= at + tail:
        return
    a = step(at - lead, at - lead * 0.62, b) * (
        1 - step(at + tail * 0.39, at + tail, b)
    )
    v = 1.0 - smooth(at - lead, at - 0.071, b)
    cx = x + dx * v
    cy = y + dy * v - 31 * sin(v * pi)
    c = MAUVE if not dark else GRAPE
    h = step(at, at + 0.5, b)
    if h > 0.0:
        i.disk(x, y, 18 + h * 61, c, 0.24 * (1.0 - h))
        i.disk(x, y, 18 + h * 61, c, 0.77 * (1.0 - h), stroke=4)
    zoom = 1.0 - 0.25 * gauss(b - at, 0.092) + 0.104 * gauss(b - at - 0.139, 0.1)
    with i.at(cx, cy, s=zoom, rz=turn - 0.194 * v, a=a):
        i.box(
            size * 0.37,
            size * 0.48,
            size * 0.61,
            size * 0.56,
            size * 0.27,
            BLACK,
            0.24,
            blur=14,
        )
        glyph(i, "pointer", 0.352 * size, 0.392 * size, size, WHITE)


def screen(i, w, h, day=False):
    col = "f7f7f7" if day else NIGHT
    card(i, 0, 0, w, h, 39, col, "d0ced6" if day else "47434d", 0.825, thick=8)
    i.rect(2, 1, w - 4, h - 2, 37, WHITE, 0.13, stroke=1.25)


def backdrop(g, night=False):
    if night:
        g.board("12111b", "0a0910", 0.016, 0.009, 0.863)
    else:
        g.board("fbfaf7", "ece9e1", 0.021, 0.011)


def chrome(i, w, label, day=False, active=0, tab2="发布检查", head=84, side=258):
    c = INK if day else TITLE
    line = "dedde2" if day else LINE
    dim = "7e7b87" if day else SUB
    for k in range(3):
        i.disk(43 + k * 22, head * 0.5, 5.6, dim, 0.81)
    if side:
        i.line(side, 0, side, head, 2, line)
    x = side + 34
    for j, text in enumerate((label, tab2)):
        if not text:
            continue
        width = i.measure(text, 29, ZH, 600) + 99
        if j == active:
            i.rect(x, head * 0.5 - 26, width, 54, 13, HAZE if day else "383442")
            i.disk(x + 26, head * 0.5, 5.3, GRAPE if day else MAUVE)
        i.text(
            text,
            x + 45,
            head * 0.5 - 1,
            29,
            GRAPE if day and j == active else c if j == active else dim,
            600,
        )
        x += width + 9
    glyph(i, "new", x + 25, head * 0.5, 39, dim)
    i.line(0, head, w, head, 2, line)
    i.line(w - 170, head * 0.5, w - 148, head * 0.5, 2, dim)
    i.box(w - 99, head * 0.5, 21, 19, 4, dim, stroke=2.16)
    glyph(i, "new", w - 45, head * 0.5, 39, dim, angle=pi * 0.25)


def arrow(i, x, y, c, a=1.0, r=18):
    i.line(x - r, y, x + r, y, 4, c, a)
    i.line(x + r, y, x + 0.334 * r, y - 0.714 * r, 4, c, a)
    i.line(x + r, y, x + 0.334 * r, y + 0.714 * r, 4, c, a)


def label(i, name, x, y, j, sz, a=1.0, day=False):
    agent(i, j, x, y, 1.71 * sz, a)
    i.text(
        name,
        x + 1.204 * sz,
        y,
        sz,
        INK if day else TITLE,
        700,
        face=LAT,
        track=-0.022,
        a=a,
    )


def speaker(i, x, y, idx, name, day=True, sz=35, a=1):
    agent(i, idx, x, y, sz * 1.91, a)
    i.text(name, x + sz * 1.27, y, sz, INK if day else WHITE, 670, a=a)


def write(
    i,
    text,
    x,
    y,
    start,
    end,
    b,
    size,
    c,
    *,
    face=ZH,
    cursor=True,
    weight=560,
    blink=True,
    caret=MAUVE,
):
    if b < start:
        return
    f = sat((b - start) / (end - start))
    n = round(len(text) * f)
    dx = i.text(text[:n], x, y, size, c, weight, face=face)
    if cursor and (b < end or (blink and (b - end) % 1.0 < 0.52)):
        i.rect(x + dx + 6, y - size * 0.53, size * 0.122, size * 1.12, 1.5, caret)


def training(i, x, y, r, b, color=MINT):
    for j in range(12):
        t = TAU * j / 12
        a = 0.16 + 0.84 * ((j / 12.0 - b * 0.73) % 1.0)
        i.line(
            x + sin(t) * r * 0.71,
            y - cos(t) * r * 0.71,
            x + sin(t) * r,
            y - cos(t) * r,
            r * 0.149,
            color,
            a,
        )
