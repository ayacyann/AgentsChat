"""Parametric solid parts. Right-handed coordinates, +Y up, +Z faces the audience."""

from contextlib import contextmanager
from functools import lru_cache
from math import cos, pi, sin

import numpy as np
from letters import LAT, WHITE, color, inscription
from printroom import rot
from timing import TAU


def unit(v):
    return np.asarray(v, dtype=float) / max(np.linalg.norm(v), 1e-9)


def grid(m, n):
    base = np.arange((n - 1) * m, dtype="i4").reshape(-1, m)[:, :-1].ravel()
    return (base[:, None] + np.array([0, m, m + 1, 0, m + 1, 1], dtype="i4")).ravel()


def mesh(pts, normals, faces):
    return np.column_stack((pts, normals)).astype("f4"), np.array(faces, dtype="i4")


def block(n):
    vv = []
    ii = []
    edge = np.r_[np.linspace(-1, -0.000001, n + 1), np.linspace(0.000001, 1, n + 1)]
    for idx in range(3):
        for sign in (-1.0, 1.0):
            x, y = np.meshgrid(edge, edge)
            q = np.roll(
                np.stack([x.ravel(), y.ravel(), np.full(x.size, sign)], axis=1),
                idx,
                axis=1,
            )
            offset = len(vv)
            ii.extend(grid(len(edge), len(edge)) + offset)
            vv.extend(q)
    p = np.asarray(vv)
    return mesh(np.sign(p), p / np.linalg.norm(p, axis=1)[:, None], ii)


def sphere(n):
    x, y = np.meshgrid(
        np.linspace(0, TAU, 2 * n + 1), np.linspace(-pi / 2, pi / 2, n + 1)
    )
    p = np.stack(
        [np.sin(x) * np.cos(y), np.sin(y), np.cos(x) * np.cos(y)], axis=-1
    ).reshape(-1, 3)
    return mesh(p, p, grid(2 * n + 1, n + 1))


def wheel(n):
    # Turn a capped cylinder with a quarter-round at each end.
    rings = []
    for s in (-1, 1):
        for j in range(7):
            t = (1.0 - j / 6 if s < 0 else j / 6) * pi * 0.5
            rings.append((1.0, float(s), cos(t), s * sin(t)))
    rings = [(0.0, -1.0, 0.0, -1.0)] + rings + [(0.0, 1.0, 0.0, 1.0)]
    parts = []
    for r, y, nr, ny in rings:
        for j in range(n + 1):
            theta = j * TAU / n
            x, z = sin(theta), cos(theta)
            parts.append([x * r, y, z * r, x * nr, ny, z * nr])
    return np.asarray(parts, dtype="f4"), grid(n + 1, len(rings))


def quad():
    return mesh(
        [(-1, 1, 0), (1, 1, 0), (-1, -1, 0), (1, -1, 0)],
        [(0.0, 0.0, 1.0)] * 4,
        [0, 1, 2, 1, 2, 3],
    )


@lru_cache(144)
def hoop(r, thick, a, b, n):
    pts = []
    norm = []
    for t in np.linspace(a, b, n + 1):
        p = np.array([sin(t) * r, cos(t) * r, 0.0])
        for ph in np.linspace(0, TAU, 13):
            v = np.array([sin(t) * cos(ph), cos(t) * cos(ph), sin(ph)])
            pts.append(p + v * thick)
            norm.append(v)
    return mesh(pts, norm, grid(13, n + 1))


class Solid:
    def __init__(self, g):
        self.g = g
        self.start()

    def start(self):
        self.parts = {}
        self.contacts = np.zeros((8, 4), dtype="f4")
        self.contact_n = 0
        self.o = np.zeros(3)
        self.m = np.eye(3)
        self.light = (-4.0, 8.0, 4.0)
        self.spill = (0.21, 0.19, 0.27)
        self.dark = 0.0
        self.fade = 1.0
        self.ambient = 1.0

    @contextmanager
    def at(self, x=0, y=0, z=0, s=1, rx=0.0, ry=0.0, rz=0.0, stretch=(1.0, 1.0, 1.0)):
        a, b = self.o, self.m
        self.o = a + b @ (x, y, z)
        self.m = b @ rot(rx, ry, rz) * np.asarray(stretch) * max(0.00001, s)
        try:
            yield self
        finally:
            self.o, self.m = a, b

    def part(
        self,
        key,
        p,
        d,
        r,
        c,
        rough=0.54,
        metal=0.0,
        glow=0.0,
        finish=0,
        rx=0.0,
        ry=0.0,
        rz=0.0,
        mat=None,
        reg=None,
    ):
        dims = np.array(d, dtype=float)
        if min(dims) <= 0.0:
            return
        anchor = self.o + self.m @ p
        if mat is not None:
            mm = self.m @ mat
        elif rx or ry or rz:
            mm = self.m @ rot(rx, ry, rz)
        else:
            mm = self.m
        uv, kind = ((0.0, 0.0, 0.0, 0.0), -1.0) if reg is None else (reg.uv, reg.layer)
        self.parts.setdefault(key, []).append(
            (
                *mm.T.ravel(),
                *anchor,
                *dims,
                min(r, min(dims)),
                *color(c),
                rough,
                metal,
                glow,
                finish,
                kind,
                *uv,
            )
        )

    def box(self, p, d, r, c, **kw):
        self.part(
            "cube" if r > 0 else "sharp", p, tuple(x * 0.5 for x in d), r, c, **kw
        )

    def orb(self, p, r, c, **kw):
        self.part(
            "ball" if np.max(r) > 0.23 else "bead",
            p,
            (r, r, r) if np.isscalar(r) else r,
            0.0,
            c,
            **kw,
        )

    def disk(self, p, r, h, c, bevel=0.015, **kw):
        self.part("wheel" if r > 0.164 else "drum", p, (r, h * 0.5, r), bevel, c, **kw)

    def line(self, a, b, r, c, *, round_ends=True, **kw):
        vec = np.subtract(b, a)
        d = np.linalg.norm(vec)
        if d < 0.00001:
            return
        n = vec / d
        ex = unit(np.cross(n, [0.0, 0.0, 1.0] if abs(n[2]) < 0.91 else [1.0, 0.0, 0.0]))
        ez = np.cross(ex, n)
        m = np.stack([ex, n, ez], axis=1)
        self.part(
            "rod",
            (np.add(a, b) * 0.5),
            (r, d * 0.5 + r * 0.92 * round_ends, r),
            r * 0.982 * round_ends,
            c,
            mat=m,
            **kw,
        )

    def arc(self, p, r, thick, a, b, c, segments=48, **kw):
        key = ("hoop", r, thick, a, b, segments)
        self.part(key, p, (1.0, 1.0, 1.0), 0, c, **kw)

    def decal(self, p, w, reg, c, top=False, h=None, twist=0, glow=0):
        self.part(
            "panel",
            p,
            (w * 0.5, (h or reg.h / reg.w * w) * 0.5, 1),
            0.0,
            c,
            rx=-pi * 0.5 if top else 0.0,
            rz=twist,
            reg=reg,
            glow=glow,
        )

    def label(self, s, p, w, c, top=True, face=LAT, weight=700, track=-0.025, glow=0.0):
        key = ("brand", s, face, weight, track)
        em = max(39, min(145, round(1800 / (len(s) + 1))))
        reg = self.g.atlas.graphic(key, lambda: inscription(s, face, weight, track, em))
        self.decal(p, w, reg, c, top=top, glow=glow)

    def graphic(self, key, fn, p, w, c=WHITE, top=True, h=None, glow=0):
        reg = self.g.atlas.graphic(key, fn)
        self.decal(p, w, reg, c, top=top, h=h, glow=glow)

    def contact(self, p, r):
        pos = self.o + self.m @ p
        self.contacts[self.contact_n] = (*pos, r * np.linalg.norm(self.m[:, 0]))
        self.contact_n += 1

    def floor(self, y, c):
        self.box((0.0, y - 0.1, 0.0), (230.0, 0.2, 230.0), 0, c, finish=3)


GEOMETRY = {
    "ball": lambda: sphere(60),
    "bead": lambda: sphere(16),
    "cube": lambda: block(6),
    "sharp": lambda: block(0),
    "wheel": lambda: wheel(64),
    "drum": lambda: wheel(32),
    "rod": lambda: wheel(12),
    "panel": quad,
}
