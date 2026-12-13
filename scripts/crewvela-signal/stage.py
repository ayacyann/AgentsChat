"""Compositor shared by the practical sets and the orbital exterior. Screen +Y points down."""

from collections import OrderedDict
from functools import lru_cache
from math import ceil, cos, pi
from pathlib import Path

import moderngl as gl
import skia as sk
from cast import check_text

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / "output" / "crewvela-signal-clean"
OUT.mkdir(parents=True, exist_ok=True)
WHITE = "f5f4ef"
INK = "17171b"
RED = "fa520f"
ORANGE = "ff8a3d"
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


def path(t, *knots):
    """Monotone Hermite interpolation between second/value pairs."""
    if t <= knots[0][0]:
        return knots[0][1]
    if t >= knots[-1][0]:
        return knots[-1][1]

    def slope(i):
        if not 0 < i < len(knots) - 1:
            return 0
        a, p = knots[i - 1]
        b, q = knots[i]
        c, r = knots[i + 1]
        x, y = (q - p) / (b - a), (r - q) / (c - b)
        return 2 * x * y / (x + y) if x * y > 0 else 0

    for j in range(1, len(knots)):
        x1, y1 = knots[j]
        if t <= x1:
            x0, y0 = knots[j - 1]
            z = (t - x0) / (x1 - x0)
            return mix(y0, y1, smooth(z)) + (x1 - x0) * z * (1 - z) * (
                (1 - z) * slope(j - 1) - z * slope(j)
            )


def dolly(a, b, t):
    x = sat((t - a) / (b - a))
    return x * x * x * (10.0 - 15.0 * x + 6.0 * x * x)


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
    """Offscreen vector art. No raster assets or remote fonts."""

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
        check_text(text)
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
uniform float bloom,exposure,vignette,grain,flarePower;
in vec2 uv;
out vec4 frag;
vec3 printStock(vec3 c){
    vec3 k=max(vec3(0.),c-.846);
    return min(c,vec3(.846))+.154*(1.-exp(-6.4935*k));
}
void main(){
    vec2 q=(uv-.5);
    vec3 rgb=texture(full,uv).rgb;
    vec3 small=texture(low,uv).rgb;
    vec3 large=texture(tiny,uv).rgb;
    vec3 halation=vec3(0.);
    if(flarePower>.001){
        for(int i=1;i<=7;i++){
            vec2 delta=vec2(float(i)/47.,0.);
            halation+=(texture(tiny,uv+delta).rgb+texture(tiny,uv-delta).rgb)*exp(-.28*float(i));
        }
    }
    vec3 c=rgb+bloom*(.26*small+.38*large)+flarePower*halation*.055;
    float d=dot(q,q*vec2(1.,.77));
    c=printStock(max(c*exposure*(1.-vignette*d*d),vec3(0.)));
    float n=hash(gl_FragCoord.xy+vec2(fract(t*4.87),fract(t*9.511))*577.);
    c+=(n-.5)*grain*(.63+.37*sin(3.14*c.y));
    frag=vec4(c,1.);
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

DEFOCUS = """
uniform sampler2D base;
uniform float energy,amount;
in vec2 uv;
out vec4 frag;
void main(){
    vec3 sum=vec3(0.);
    for(int j=0;j<13;j++){
        float a=float(j)*2.399963;
        vec2 r=vec2(cos(a),sin(a))*sqrt((float(j)+.25)/13.);
        sum+=texture(base,uv+r*amount/vec2(1920.,1080.)).rgb;
    }
    frag=vec4(sum*(energy/13.),1.);
}
"""
RACK = """
uniform sampler2D base;
uniform float alpha;
in vec2 uv;
out vec4 frag;
void main(){frag=vec4(texture(base,uv).rgb*alpha,alpha);}
"""


class Stage:
    def __init__(self, width, *, public=False):
        self.public = public
        self.ctx = gl.create_standalone_context(require=430)
        self.width = width
        self.jitter = (0.0, 0.0)
        self.size = (width, width * 9 // 16)
        print("GPU", self.ctx.info["GL_RENDERER"], self.size, flush=True)
        self.programs = {}
        self.art = OrderedDict()
        self.texture_bytes = 0
        self.ui = self.buffer(1, "f1")
        self.target = self.buffer(1, depth=True)
        self.low = (self.buffer(4), self.buffer(4))
        self.tiny = (self.buffer(16), self.buffer(16))
        self.result = self.buffer(1, "f1")
        self.ctx.blend_func = gl.ONE, gl.ONE_MINUS_SRC_ALPHA
        self.add("plate", ART, CARD)
        self.add("box", ROUND, CARD)
        self.add("bloom", BLUR)
        self.add("out", POST)
        self.add("defocus", DEFOCUS)
        self.add("rack", RACK)

    def buffer(self, ratio, dtype="f2", depth=False):
        tex = self.ctx.texture(tuple(n // ratio for n in self.size), 4, dtype=dtype)
        tex.repeat_x = tex.repeat_y = False
        dep = self.ctx.depth_renderbuffer(tex.size) if depth else None
        return self.ctx.framebuffer([tex], depth_attachment=dep)

    def add(self, name, frag, vert=QUAD, inputs=None):
        if vert != QUAD:
            vert = (
                "#define main renderVertex\n"
                + vert
                + """
            #undef main
            uniform vec2 subpixel;
            void main(){
                renderVertex();
                gl_Position.xy+=subpixel*gl_Position.w;
            }
            """
            )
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
        if "subpixel" in prog:
            prog["subpixel"] = (
                self.jitter if self.ctx.fbo is self.target else (0.0, 0.0)
            )
        for k, v in params.items():
            prog[k] = v
        vao.render(mode=mode, vertices=count, instances=n)

    def start(self, t):
        self.t = t
        self.target.use()
        self.target.clear(0, 0, 0, 0, depth=1.0)
        self.ctx.disable(gl.DEPTH_TEST)
        self.ctx.enable(gl.BLEND)
        self.ctx.blend_func = gl.ONE, gl.ONE_MINUS_SRC_ALPHA
        self.bloom = 0.57
        self.flare = 0.22
        self.exposure = 1.0
        self.vignette = 1.13
        self.grain = 0.019

    def pull_focus(self, amount, energy=0.68, diameter=22.0):
        # Two disk integrations. Use the downsample chain before final halation.
        if amount <= 0.001:
            return
        self.ctx.disable(gl.BLEND)
        self.target.color_attachments[0].use(0)
        self.low[0].use()
        self.draw("defocus", base=0, energy=energy, amount=amount * diameter)
        self.low[0].color_attachments[0].use(0)
        self.low[1].use()
        self.draw("defocus", base=0, energy=1, amount=amount * diameter * 0.77)
        self.low[1].color_attachments[0].use(0)
        self.target.use()
        self.ctx.enable(gl.BLEND)
        self.draw("rack", base=0, alpha=sat(amount))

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
                        threshold=0.695 if buf is self.low[0] else 0,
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
            flarePower=self.flare,
            exposure=self.exposure,
            vignette=self.vignette,
            grain=self.grain,
        )

    def texture(self, key, make):
        if key not in self.art:
            plate = make()
            pixels = plate.pixels()
            tex = self.ctx.texture((pixels.shape[1], pixels.shape[0]), 4, pixels)
            tex.repeat_x = tex.repeat_y = False
            tex.build_mipmaps()
            tex.filter = (gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR)
            self.texture_bytes += tex.width * tex.height * 5.34
            while self.texture_bytes > 86 * 1024**2 and self.art:
                _, (old, _, _) = self.art.popitem(last=False)
                self.texture_bytes -= old.width * old.height * 5.34
                old.release()
            self.art[key] = (tex, plate.w, plate.h)
        self.art.move_to_end(key)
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
        check_text(text, self.public)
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
