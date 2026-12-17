"""GPU type and pictogram atlas. Only vector paths and locally installed fonts are used."""

from dataclasses import dataclass
from functools import lru_cache
from math import ceil

import moderngl as gl
import numpy as np
import skia as sk

ZH = "Noto Sans SC"
LAT = "Segoe UI"
HEAVY = "Arial"
CODE = "Cascadia Mono"
COND = "Bahnschrift"
CREAM = "f7f5ec"
PAPER = "fbfaf5"
INK = "191921"
GRAPE = "6243ed"
MAUVE = "bba5fc"
MELON = "ff5724"
LIME = "d5f640"
MINT = "68e3b1"
GRAY = "797982"
DARK = "17171b"
WHITE = "ffffff"
BLACK = "050508"


@lru_cache(None)
def rgb(hexcode):
    return tuple(x / 255.0 for x in bytes.fromhex(hexcode))


def color(c):
    return rgb(c) if isinstance(c, str) else c


def blend(c, d, t):
    return tuple(a + (b - a) * t for a, b in zip(color(c), color(d)))


def paint(c, alpha=1, stroke=0):
    p = sk.Paint(
        Color=sk.ColorSetARGB(round(255 * alpha), *bytes.fromhex(c)), AntiAlias=True
    )
    if stroke:
        p.setStyle(sk.Paint.kStroke_Style)
        p.setStrokeWidth(stroke)
        p.setStrokeCap(sk.Paint.kRound_Cap)
        p.setStrokeJoin(sk.Paint.kRound_Join)
    return p


@lru_cache(None)
def font(family, weight, size):
    face = sk.Typeface.MakeFromName(
        family, sk.FontStyle(weight, 5, sk.FontStyle.kUpright_Slant)
    )
    if not face or face.getFamilyName() != family:
        raise RuntimeError(f"Missing typeface {family}")
    f = sk.Font(face, size)
    f.setSubpixel(True)
    f.setHinting(sk.FontHinting.kNone)
    f.setLinearMetrics(True)
    f.setEdging(sk.Font.Edging.kAntiAlias)
    return f


def content(surface):
    return surface.toarray(
        colorType=sk.ColorType.kRGBA_8888_ColorType,
        alphaType=sk.AlphaType.kPremul_AlphaType,
    )


class Tile:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.s = sk.Surface(w, h)
        self.c = self.s.getCanvas()
        self.c.clear(0)

    def pixels(self):
        return content(self.s)

    def rect(self, x, y, w, h, r, c, alpha=1, stroke=0):
        self.c.drawRoundRect(
            sk.Rect.MakeXYWH(x, y, w, h), r, r, paint(c, alpha, stroke)
        )

    def circle(self, x, y, r, c, alpha=1, stroke=0):
        self.c.drawCircle(x, y, r, paint(c, alpha, stroke))

    def path(self, points, c, sw=0, a=1, closed=False):
        p = sk.Path()
        p.moveTo(*points[0])
        for v in points[1:]:
            if len(v) == 6:
                p.cubicTo(*v)
            elif len(v) == 4:
                p.quadTo(*v)
            else:
                p.lineTo(*v)
        if closed or not sw:
            p.close()
        self.c.drawPath(p, paint(c, a, sw))

    def text(self, s, x, y, size, c, face=ZH, weight=600, anchor=0.5, tracking=0):
        f = font(face, weight, size)
        glyphs = f.textToGlyphs(s)
        if 0 in glyphs:
            raise ValueError((s, face))
        widths = f.getWidths(glyphs)
        x -= anchor * (sum(widths) + tracking * (len(s) - 1))
        for ch, v in zip(s, widths):
            self.c.drawString(ch, x, y + 0.36 * size, f, paint(c))
            x += v + tracking


@dataclass(frozen=True)
class Region:
    uv: tuple
    layer: int
    w: int
    h: int


class Atlas:
    """Append-only shelf packing. Soft glyph edges remain premultiplied at every mip."""

    def __init__(self, ctx):
        self.dim = 2048
        self.cap = 19
        self.texture = ctx.texture_array((self.dim, self.dim, self.cap), 4, dtype="f1")
        self.texture.repeat_x = self.texture.repeat_y = False
        self.texture.filter = gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR
        self.texture.anisotropy = 4.0
        self.parts = {}
        self.rows = {}
        self.page = -1
        self.dirty = False
        self.strings = set()
        # The cache retains this atlas only for the lifetime of this camera.
        self.glyph = lru_cache(16384)(self.glyph)
        self.layout = lru_cache(20000)(self.layout)

    def install(self, key, pixels):
        h, w = pixels.shape[:2]
        pad = 10 if w < 390 else 18
        width = w + 2 * pad
        height = h + 2 * pad
        if max(width, height) > self.dim:
            raise ValueError((key, w, h))
        rowsize = (height + 31) // 32 * 32
        loc = self.rows.get(rowsize)
        if loc is None or loc[0] + width > self.dim:
            if self.page < 0 or self.cursor + rowsize > self.dim:
                self.page += 1
                self.cursor = 0
                if self.page >= self.cap:
                    raise MemoryError("atlas full")
            loc = (0, self.cursor, self.page)
            self.cursor += rowsize
        x, y, z = loc
        self.rows[rowsize] = (x + width, y, z)
        patch = np.pad(pixels, ((pad, pad), (pad, pad), (0, 0)), mode="constant")
        self.texture.write(patch, viewport=(x, y, z, width, height, 1))
        x += pad
        y += pad
        box = (x / self.dim, y / self.dim, w / self.dim, h / self.dim)
        r = Region(box, z, w, h)
        self.parts[key] = r
        self.dirty = True
        return r

    def graphic(self, key, draw):
        if key not in self.parts:
            self.install(key, draw().pixels())
        return self.parts[key]

    def bind(self, slot=0):
        if self.dirty:
            self.texture.build_mipmaps(0, 3)
            self.dirty = False
        self.texture.use(slot)

    def glyph(self, c, face, weight, em):
        f = font(face, weight, em)
        idx = f.textToGlyphs(c)
        if not idx or 0 in idx:
            raise ValueError(f"Glyph {c!r} not in {face} at {weight}")
        adv = f.getWidths(idx)[0] / em
        if c == " ":
            return adv, None, 0.0, 0.0
        b = sk.Rect()
        f.measureText(c, bounds=b)
        k = 6
        iw = ceil(b.width() + k * 2)
        ih = ceil(b.height() + k * 2)
        tile = Tile(iw, ih)
        tile.c.drawString(c, k - b.left(), k - b.top(), f, paint(WHITE))
        region = self.install((face, weight, em, c), tile.pixels())
        cy = 0.37 if face == ZH else 0.354 if face == CODE else 0.355
        return (
            adv,
            region,
            (b.left() + iw * 0.5 - k) / em,
            cy + (b.top() + ih * 0.5 - k) / em,
        )

    def layout(self, s, face=ZH, weight=550, track=0.0, em=128):
        self.strings.add(s)
        x = 0.0
        glyphs = []
        for c in s:
            choice = ZH if ord(c) > 255 else face
            adv, region, dx, dy = self.glyph(c, choice, weight, em)
            if region:
                glyphs.append((x + dx, dy, region.w / em, region.h / em, region))
            x += adv + track
        return max(0, x - track), glyphs


def inscription(s, face=LAT, weight=700, track=0.0, em=155):
    f = font(face, weight, em)
    widths = f.getWidths(f.textToGlyphs(s))
    tile = Tile(
        ceil(sum(widths) + track * em * max(len(s) - 1, 0) + em * 0.32), ceil(em * 1.34)
    )
    tile.text(s, tile.w * 0.5, tile.h * 0.5, em, WHITE, face, weight, 0.5, track * em)
    return tile
