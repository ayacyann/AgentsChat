"""A deterministic 2.5D stage. Logical coordinates are 1920 x 1080, down is +y."""

from functools import lru_cache
from math import ceil, cos, pi
from pathlib import Path

import moderngl as gl
import skia as sk

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / "output" / "crewvela-ensemble"
OUT.mkdir(parents=True, exist_ok=True)
WHITE = "fffef9"
INK = "17171b"
RED = "fa520f"
ORANGE = "ff7434"
PURPLE = "7253e4"
SANS, SERIF, LATIN, MONO = "Noto Sans SC", "Noto Serif SC", "Arial", "Cascadia Mono"
TAU = 2 * pi


def sat(x):
    return max(0.0, min(1.0, x))


def smooth(x):
    u = sat(x)
    return u * u * (3 - 2 * u)


def S(a, b, t):
    return smooth((t - a) / (b - a))


def out(x):
    return 1 - (1 - sat(x)) ** 4


def pop(x):
    u = sat(x)
    return 1 - (1 - u) ** 4 * cos(u * 6.8)


def gate(t, a, b, fade=0.28):
    return S(a, a + fade, t) * S(b, b - fade, t)


def mix(a, b, x):
    return a + (b - a) * x


def rgb(code):
    return tuple(v / 255 for v in bytes.fromhex(code))


@lru_cache(None)
def typeface(family, weight):
    face = sk.Typeface.MakeFromName(
        family, sk.FontStyle(weight, 5, sk.FontStyle.kUpright_Slant)
    )
    if face is None or face.getFamilyName() != family:
        raise RuntimeError("Required font missing: " + family)
    return face


def font(size, weight=500, family=SANS):
    f = sk.Font(typeface(family, weight), size)
    f.setSubpixel(True)
    f.setEdging(sk.Font.Edging.kAntiAlias)
    f.setHinting(sk.FontHinting.kNone)
    f.setLinearMetrics(True)
    return f


def paint(color, alpha=1, stroke=0):
    p = sk.Paint(
        Color=sk.ColorSetARGB(round(255 * sat(alpha)), *bytes.fromhex(color)),
        AntiAlias=True,
    )
    if stroke:
        p.setStyle(sk.Paint.kStroke_Style)
        p.setStrokeWidth(stroke)
        p.setStrokeCap(sk.Paint.kRound_Cap)
        p.setStrokeJoin(sk.Paint.kRound_Join)
    return p


class Art:
    """Vector plates are rasterized only once, including the keycap engravings."""

    def __init__(self, w, h, density=2):
        self.w, self.h = w, h
        self.surface = sk.Surface(ceil(w * density), ceil(h * density))
        self.c = self.surface.getCanvas()
        self.c.clear(0)
        self.c.scale(density, density)

    def rect(self, x, y, w, h, r, color, a=1, stroke=0):
        self.c.drawRoundRect(
            sk.Rect.MakeXYWH(x, y, w, h), r, r, paint(color, a, stroke)
        )

    def dot(self, x, y, r, color, a=1, stroke=0):
        self.c.drawCircle(x, y, r, paint(color, a, stroke))

    def line(self, points, color, width=2, a=1):
        path = sk.Path()
        path.moveTo(*points[0])
        for pt in points[1:]:
            path.lineTo(*pt)
        self.c.drawPath(path, paint(color, a, width))

    def txt(
        self,
        text,
        x,
        y,
        size,
        color=INK,
        weight=500,
        family=SANS,
        align=0,
        track=0,
        a=1,
        stroke=0,
    ):
        f = font(size, weight, family)
        glyphs = f.textToGlyphs(text)
        if 0 in glyphs:
            raise ValueError(f"Missing glyph in {family}: {text}")
        widths = f.getWidths(glyphs)
        total = sum(widths) + track * (len(widths) - 1)
        left = x - total * align
        # Keep common baselines across characters and between type sizes.
        base = y + size * (0.36 if family != SERIF else 0.365)
        p = paint(color, a, stroke)
        for ch, advance in zip(text, widths):
            self.c.drawString(ch, left, base, f, p)
            left += advance + track
        return total

    def pixels(self):
        return self.surface.toarray(
            colorType=sk.ColorType.kRGBA_8888_ColorType,
            alphaType=sk.AlphaType.kPremul_AlphaType,
        )


def label(text, size, color=INK, weight=500, family=SANS, track=0, stroke=0):
    width = sum(
        font(size, weight, family).getWidths(
            font(size, weight, family).textToGlyphs(text)
        )
    )
    w = width + (len(text) - 1) * track
    plate = Art(w + size * 0.48, size * 1.48, min(4, max(1.5, 3800 / (w + size))))
    plate.txt(
        text,
        plate.w / 2,
        plate.h / 2,
        size,
        color,
        weight,
        family,
        0.5,
        track,
        stroke=stroke,
    )
    return plate


GL = "#version 430 core\n"
COMMON = """
uniform float t, aspectScale;
const float PI = 3.14159265;
float sat(float a) {return clamp(a,0.,1.);}
float sq(float a) {return a*a;}
mat2 turn(float a) {float c=cos(a),s=sin(a); return mat2(c,s,-s,c);}
float hash(vec2 p) {
    vec3 q=fract(p.xyx*vec3(.1031,.11369,.13787));
    q+=dot(q,q.yzx+19.19);
    return fract((q.x+q.y)*q.z);
}
float bell(vec2 p) {return exp(-dot(p,p));}
"""
QUAD = """
const vec2 vertex[4]=vec2[4](vec2(-1,-1),vec2(1,-1),vec2(-1,1),vec2(1));
out vec2 uv;
void main(){
    vec2 v=vertex[gl_VertexID];
    gl_Position=vec4(v,0,1);
    uv=v*.5+.5;
}
"""
CARD = """
uniform vec2 pos,halfSize;
uniform vec3 tilt;
uniform float focal;
out vec2 uv;
out vec2 coord;
void main(){
    vec2 v=vec2(gl_VertexID%2,gl_VertexID/2);
    uv=v;
    coord=v*2.-1.;
    vec3 p=vec3(coord*halfSize,0);
    p.yz=turn(tilt.x)*p.yz;
    p.xz=turn(tilt.y)*p.xz;
    p.xy=turn(tilt.z)*p.xy;
    float w=1.+p.z/focal;
    gl_Position=vec4((pos/vec2(960,540)-1.)*w+p.xy/vec2(960,540),0,w);
}
"""
ART = """
in vec2 uv;
uniform float opacity,cut,shine;
uniform sampler2D tex;
out vec4 frag;
void main(){
    vec4 v=texture(tex,uv);
    v.rgb+=shine*v.a*vec3(.9,.96,1)*exp(-sq((uv.x+.12*uv.y-t*.67+.83)*5.));
    frag=v*opacity*smoothstep(-.001,.001,cut-uv.x);
}
"""
ROUND = """
in vec2 coord;
uniform vec2 halfSize;
uniform float radius,blur;
uniform vec4 color;
out vec4 frag;
void main(){
    vec2 q=abs(coord)*halfSize-halfSize+radius+blur*2.;
    float d=length(max(q,0.))+min(max(q.x,q.y),0.)-radius;
    float a=color.a*(1.-smoothstep(-max(.53,1.35*blur),max(.53,1.35*blur),d));
    frag=vec4(color.rgb*a,a);
}
"""
POST = """
uniform sampler2D full,low,tiny;
uniform float bloom,flash,fade;
in vec2 uv;
out vec4 frag;
vec3 roll(vec3 x){
    vec3 a=max(vec3(0),x-.875);
    return min(vec3(.875),x)+.125*(1.-exp(-a*8.));
}
void main(){
    vec2 v=uv-.5;
    vec3 col=texture(full,uv).rgb;
    vec3 l=texture(low,uv).rgb;
    vec3 s=texture(tiny,uv).rgb;
    col+=bloom*(l*.135+s*.29);
    col=roll(col);
    col=mix(col,vec3(1,.965,.9),flash);
    float grain=hash(gl_FragCoord.xy+fract(t*18.236)*500.);
    col+=(grain-.5)*(.012-.006*smoothstep(.6,.95,col.g));
    frag=vec4(col*fade,1);
}
"""
BLUR = """
uniform sampler2D source;
uniform vec2 delta;
uniform float threshold;
in vec2 uv;
out vec4 frag;
void main(){
    vec3 c=texture(source,uv).rgb*.227027;
    c+=(texture(source,uv+1.384615*delta).rgb+texture(source,uv-1.384615*delta).rgb)*.316216;
    c+=(texture(source,uv+3.230769*delta).rgb+texture(source,uv-3.230769*delta).rgb)*.070270;
    frag=vec4(max(c-threshold,vec3(0)),1.);
}
"""


class Stage:
    def __init__(self, width):
        self.ctx = gl.create_standalone_context(require=430)
        self.width = width
        self.size = (width, width * 9 // 16)
        print("GPU", self.ctx.info["GL_RENDERER"], self.size, flush=True)
        self.programs = {}
        self.art = {}
        self.target = self.buffer(1)
        self.low = (self.buffer(4), self.buffer(4))
        self.tiny = (self.buffer(16), self.buffer(16))
        self.result = self.buffer(1, "f1")
        self.ctx.blend_func = gl.ONE, gl.ONE_MINUS_SRC_ALPHA
        self.add("plate", ART, CARD)
        self.add("box", ROUND, CARD)
        self.add("bloom", BLUR)
        self.add("out", POST)

    def buffer(self, ratio, dtype="f2"):
        tex = self.ctx.texture(tuple(n // ratio for n in self.size), 4, dtype=dtype)
        tex.repeat_x = tex.repeat_y = False
        return self.ctx.framebuffer([tex])

    def add(self, name, frag, vert=QUAD, inputs=None):
        prog = self.ctx.program(
            vertex_shader=GL + COMMON + vert, fragment_shader=GL + COMMON + frag
        )
        self.programs[name] = (prog, self.ctx.vertex_array(prog, inputs or []))

    def draw(self, name, *, n=1, count=4, mode=gl.TRIANGLE_STRIP, **params):
        prog, vao = self.programs[name]
        if "t" in prog:
            prog["t"] = self.t
        if "aspectScale" in prog:
            prog["aspectScale"] = self.width / 1920
        for k, v in params.items():
            prog[k] = v
        vao.render(mode=mode, vertices=count, instances=n)

    def start(self, t):
        self.t = t
        self.target.use()
        self.ctx.enable(gl.BLEND)
        self.ctx.blend_func = gl.ONE, gl.ONE_MINUS_SRC_ALPHA
        self.bloom = self.flash = 0
        self.fade = 1

    def finish(self):
        self.ctx.disable(gl.BLEND)
        src = self.target.color_attachments[0]
        if self.bloom > 0:
            for pair in (self.low, self.tiny):
                for i, buf in enumerate(pair):
                    buf.use()
                    src.use(0)
                    delta = (
                        (1.8 / buf.width, 0.0) if i == 0 else (0.0, 1.8 / buf.height)
                    )
                    self.draw(
                        "bloom",
                        source=0,
                        delta=delta,
                        threshold=0.36 if buf is self.low[0] else 0,
                    )
                    src = buf.color_attachments[0]
        self.result.use()
        self.target.color_attachments[0].use(0)
        self.low[1].color_attachments[0].use(1)
        self.tiny[1].color_attachments[0].use(2)
        self.draw(
            "out",
            full=0,
            low=1,
            tiny=2,
            bloom=self.bloom,
            flash=self.flash,
            fade=self.fade,
        )

    def texture(self, key, make):
        if key not in self.art:
            plate = make()
            pixels = plate.pixels()
            tex = self.ctx.texture((pixels.shape[1], pixels.shape[0]), 4, pixels)
            tex.repeat_x = tex.repeat_y = False
            tex.build_mipmaps()
            tex.filter = (gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR)
            self.art[key] = (tex, plate.w, plate.h)
        return self.art[key]

    def put(
        self,
        key,
        make,
        x,
        y,
        scale=1,
        alpha=1,
        tilt=(0, 0, 0),
        cut=1.01,
        shine=0,
        focal=1900,
    ):
        if alpha < 0.001 or scale < 0.001:
            return
        tex, w, h = self.texture(key, make)
        tex.use(0)
        self.draw(
            "plate",
            tex=0,
            pos=(x, y),
            halfSize=(w * scale * 0.5, h * scale * 0.5),
            tilt=tilt,
            focal=focal,
            opacity=sat(alpha),
            cut=cut,
            shine=shine,
        )

    def text(
        self,
        text,
        x,
        y,
        size,
        color=INK,
        weight=500,
        family=SANS,
        track=0,
        stroke=0,
        **kw,
    ):
        key = (text, size, color, weight, family, track, stroke)
        self.put(key, lambda: label(*key), x, y, **kw)

    def box(self, x, y, w, h, r, color, a=1, blur=0, tilt=(0, 0, 0), focal=1900):
        if a <= 0 or w <= 0 or h <= 0:
            return
        self.draw(
            "box",
            halfSize=(w * 0.5 + blur * 2, h * 0.5 + blur * 2),
            pos=(x, y),
            focal=focal,
            tilt=tilt,
            radius=min(w * 0.5, h * 0.5, r),
            blur=blur,
            color=(*rgb(color), sat(a)),
        )
