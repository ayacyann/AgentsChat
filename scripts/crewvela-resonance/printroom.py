"""Projective typography and UI compositor. All film coordinates are 1920 by 1080 units."""

from contextlib import contextmanager
from math import atan2, cos, hypot, sin

import moderngl as gl
import numpy as np
from letters import (
    CODE,
    INK,
    LAT,
    WHITE,
    ZH,
    Atlas,
    color,
)
from timing import rise, sat, step

PRE = """#version 430 core
const float PI=3.14159265359;
const float TAU=6.28318530718;
float sq(float x){return x*x;}
float sat(float a){return clamp(a,0.,1.);}
float hash(vec2 p){
    vec3 v=fract(p.xyx*vec3(.1031,.11369,.13787));
    v+=dot(v,v.yzx+19.19);
    return fract((v.x+v.y)*v.z);
}
mat2 rot(float x){float a=sin(x),b=cos(x);return mat2(b,a,-a,b);}
"""
QUAD = """
out vec2 uv;
void main(){
    uv=vec2(gl_VertexID%2,gl_VertexID/2);
    gl_Position=vec4(uv*2.-1.,0.,1.);
}
"""
BOARD = """
in vec2 uv;
out vec4 frag;
uniform vec3 top,foot;
uniform float grain,beam,b;
uniform float night,opacity;
uniform float amp[36];
void main(){
    vec2 p=uv-.5;
    float g=uv.y-.27*p.x+.08*sin(b*.18+p.x*4.5);
    vec3 c=mix(top,foot,smoothstep(-.12,1.09,g));
    vec2 r=rot(.57)*p;
    c+=beam*vec3(1.,.845,.64)*(.64*exp(-sq((r.x+.29+.09*sin(.32*b))*6.3))+.46*exp(-dot(p,p)*5.));
    if(night>.1){
        float k=1.-smoothstep(.0,.31,abs(uv.x-.5));
        float x=uv.x*101.;
        float cell=floor(x);
        float level=amp[int(mod(abs(cell-50.),36.))];
        float radius=abs(uv.y-.5);
        float fade=smoothstep(.051,.5,abs(uv.x-.5))*(1.-smoothstep(.21,.563,radius));
        float d=abs(fract(x)-.5);
        float stripe=1.-smoothstep(.24,.42,d);
        float wave=(1.-smoothstep(.031+.333*level,.043+.357*level,radius))*stripe;
        vec3 tint=mix(vec3(.766,.359,.281),vec3(.386,.246,.955),smoothstep(.1,.9,uv.x));
        float play=.38+.234*sin(.91*b)+.38*amp[4];
        c+=tint*(.082+.103*play+.059*wave)*fade*(1.-.66*k)*night;
        c+=vec3(.019,.011,.071)*exp(-sq((uv.y-.081)*4.3))*night;
    }
    c+=(hash(floor(uv*vec2(3540,1991)))-.5)*grain;
    frag=vec4(c,1.)*opacity;
}
"""
VERT = """
in vec3 inCenter,inX,inY;
in vec4 inColor,inSdf,inUv,inClip;
in float inType;
out vec2 st;
flat out vec4 tint,dim,clip,atlasBox;
flat out float kind;
uniform vec2 jitter;
uniform float focal;
void main(){
    st=vec2(gl_VertexID%2,gl_VertexID/2);
    kind=inType;tint=inColor;dim=inSdf;clip=inClip;atlasBox=inUv;
    vec3 p=inCenter+inX*(st.x-.5)+inY*(st.y-.5);
    float w=1.+p.z/focal;
    gl_Position=vec4((p.xy-vec2(960.,540.))/vec2(960.,540.)+jitter*w,0.,w);
}
"""
FRAG = """
in vec2 st;
flat in vec4 tint,dim,clip,atlasBox;
flat in float kind;
out vec4 frag;
uniform sampler2DArray atlas;
uniform float resolution;
void main(){
    vec2 pix=gl_FragCoord.xy/resolution;
    if(pix.x<clip.x||pix.y<clip.y||pix.x>clip.z||pix.y>clip.w)discard;
    if(kind>=0.){
        vec4 a=texture(atlas,vec3(atlasBox.xy+st*atlasBox.zw,kind));
        frag=a*vec4(tint.rgb,1.)*tint.a;
        return;
    }
    // Analytic rounded boxes, outlines, gaussian soft shadows and 1D masks.
    vec2 p=(st*2.-1.)*dim.xy;
    float r=dim.z;
    vec2 q=abs(p)-dim.xy+abs(r)+atlasBox.y;
    float d=length(max(q,0.))+min(0.,max(q.x,q.y))-abs(r);
    if(kind< -1.5){
        vec2 ratio=dim.xy-atlasBox.y;
        d=(length(p/ratio)-1.)*min(ratio.x,ratio.y);
    }
    if(dim.w>0.)d=abs(d+dim.w*.5)-.5*dim.w;
    float aa=max(.24,.58*fwidth(d));
    float shape=1.-smoothstep(-aa,aa,d);
    if(atlasBox.x>.001)shape=.5-.5*tanh(1.47*d/atlasBox.x);
    float alpha=tint.a*shape;
    if(kind< -2.5)alpha*=smoothstep(.0,1.,st.y);
    frag=vec4(tint.rgb*alpha,alpha);
}
"""


def rot(x=0, y=0, z=0):
    a, b = sin(x), cos(x)
    c, d = sin(y), cos(y)
    e, f = sin(z), cos(z)
    return np.array(
        [
            [f * d, f * c * a - e * b, f * c * b + e * a],
            [e * d, e * c * a + f * b, e * c * b - f * a],
            [-c, d * a, d * b],
        ],
        float,
    )


class GPU:
    def __init__(self, width):
        self.size = (width, width * 9 // 16)
        self.factor = width / 1920.0
        self.ctx = gl.create_standalone_context(require=430)
        print(self.ctx.info["GL_RENDERER"], self.size, flush=True)
        self.atlas = Atlas(self.ctx)
        self.passes = {}
        self.dest = self.target()
        self.jitter = 0.0, 0.0
        self.register("board", BOARD)
        self.ink = Ink(self)

    def target(self, shrink=1, typ="f2", channels=4):
        tex = self.ctx.texture(
            tuple(max(1, i // shrink) for i in self.size), channels, dtype=typ
        )
        tex.repeat_x = tex.repeat_y = False
        return self.ctx.framebuffer([tex])

    def program(self, vert, frag):
        return self.ctx.program(vertex_shader=PRE + vert, fragment_shader=PRE + frag)

    def register(self, label, frag, vert=QUAD, inputs=None):
        p = self.program(vert, frag)
        self.passes[label] = (p, self.ctx.vertex_array(p, inputs or []))

    def draw(self, label, mode=gl.TRIANGLE_STRIP, vertices=4, instances=1, **kw):
        p, vao = self.passes[label]
        for k, v in kw.items():
            p[k] = v
        vao.render(mode=mode, vertices=vertices, instances=instances)

    def alpha(self):
        self.ctx.enable_only(gl.BLEND)
        self.ctx.blend_func = gl.ONE, gl.ONE_MINUS_SRC_ALPHA

    def begin(self, b):
        self.b = b
        self.dest.use()
        self.ctx.enable_only(0)
        self.dest.clear(0.0, 0.0, 0.0, 1.0)
        self.ink.reset()

    def board(
        self, a="fcfbf6", z="dedad4", beam=0.044, grain=0.014, night=0.0, opacity=1.0
    ):
        from meter import meter

        self.ink.flush()
        self.ctx.enable_only(0)
        if opacity < 1:
            self.ctx.enable_only(gl.BLEND)
            self.ctx.blend_func = gl.ONE, gl.ONE_MINUS_SRC_ALPHA
        if night:
            self.passes["board"][0]["amp"].write(meter(self.b).tobytes())
        self.draw(
            "board",
            top=color(a),
            foot=color(z),
            beam=beam,
            grain=grain,
            b=self.b,
            night=night,
            opacity=opacity,
        )


class Ink:
    def __init__(self, g):
        self.g = g
        self.vbo = g.ctx.buffer(reserve=26000 * 26 * 4, dynamic=True)
        g.register(
            "vector",
            FRAG,
            VERT,
            [
                (
                    self.vbo,
                    "3f 3f 3f 4f 4f 4f 4f 1f /i",
                    "inCenter",
                    "inX",
                    "inY",
                    "inColor",
                    "inSdf",
                    "inUv",
                    "inClip",
                    "inType",
                )
            ],
        )
        self.queue = []
        self.reset()

    def reset(self):
        self.eye = np.eye(3)
        self.off = np.zeros(3)
        self.a = 1.0
        self.clip = (-3000, -3000, 5000, 5000)
        self.focal = 2190.0
        self.sync()
        if self.queue:
            raise RuntimeError("pending graphics")

    def sync(self):
        self.m = (*self.eye[:, 0], *self.eye[:, 1], *self.eye[:, 2], *self.off)

    def flush(self):
        if not self.queue:
            return
        g = self.g
        g.atlas.bind(0)
        self.vbo.orphan()
        self.vbo.write(np.asarray(self.queue, dtype="f4"))
        g.alpha()
        g.draw(
            "vector",
            instances=len(self.queue),
            jitter=g.jitter,
            resolution=g.factor,
            atlas=0,
            focal=self.focal,
        )
        self.queue.clear()

    @contextmanager
    def at(self, x=0, y=0, z=0, s=1.0, rx=0.0, ry=0.0, rz=0.0, a=1.0, sx=1.0, sy=1.0):
        old = self.eye, self.off, self.a, self.m
        self.off = self.off + self.eye @ (x, y, z)
        self.eye = self.eye @ rot(rx, ry, rz) * np.array([s * sx, s * sy, s])
        self.a *= sat(a)
        self.sync()
        try:
            yield self
        finally:
            self.eye, self.off, self.a, self.m = old

    @contextmanager
    def crop(self, x, y, w, h):
        prev = self.clip
        x1, y1 = self.loc(x, y)
        x2, y2 = self.loc(x + w, y + h)
        self.clip = (x1, y1, x2, y2)
        try:
            yield self
        finally:
            self.clip = prev

    def loc(self, x, y, z=0):
        p = self.off + self.eye @ (x, y, z)
        return (p[:2] - [960, 540]) / (1.0 + p[2] / self.focal) + [960, 540]

    def emit(self, x, y, w, h, c, a, dim, uv, kind, z=0.0, theta=0.0):
        a *= self.a
        if a < 0.0002 or w <= 0 or h <= 0:
            return
        ix, iy, iz, jx, jy, jz, kx, ky, kz, ox, oy, oz = self.m
        pos = (
            ox + x * ix + y * jx + z * kx,
            oy + x * iy + y * jy + z * ky,
            oz + x * iz + y * jz + z * kz,
        )
        if theta:
            st, ct = sin(theta), cos(theta)
            ix, iy, iz, jx, jy, jz = (
                ct * ix + st * jx,
                ct * iy + st * jy,
                ct * iz + st * jz,
                ct * jx - st * ix,
                ct * jy - st * iy,
                ct * jz - st * iz,
            )
        self.queue.append(
            (
                *pos,
                w * ix,
                w * iy,
                w * iz,
                h * jx,
                h * jy,
                h * jz,
                *color(c),
                sat(a),
                *dim,
                *uv,
                *self.clip,
                kind,
            )
        )

    def box(
        self,
        x,
        y,
        w,
        h,
        r=0,
        c=WHITE,
        a=1.0,
        *,
        stroke=0.0,
        blur=0.0,
        theta=0.0,
        z=0.0,
        ellipse=False,
    ):
        if w <= 0 or h <= 0:
            return
        gap = blur * 2.35 + 1.15
        hw = w * 0.5 + gap
        hh = h * 0.5 + gap
        self.emit(
            x,
            y,
            hw * 2,
            hh * 2,
            c,
            a,
            (hw, hh, min(r, w * 0.5, h * 0.5), stroke),
            (blur, gap, 0, 0),
            -2 if ellipse else -1,
            z,
            theta,
        )

    def rect(self, x, y, w, h, r, c, a=1, **kw):
        self.box(x + w * 0.5, y + h * 0.5, w, h, r, c, a, **kw)

    def disk(self, x, y, r, c=WHITE, a=1.0, **kw):
        self.box(x, y, r * 2, r * 2, r, c, a, **kw)

    def line(self, x, y, tx, ty, size=2, c=INK, a=1.0, **kw):
        self.box(
            0.5 * (x + tx),
            0.5 * (y + ty),
            hypot(tx - x, ty - y) + size,
            size,
            0.5 * size,
            c,
            a,
            theta=atan2(ty - y, tx - x),
            **kw,
        )

    def tick(self, x, y, r, c, a=1):
        self.line(
            x - 0.78 * r, y - 0.05 * r, x - 0.24 * r, y + 0.54 * r, r * 0.235, c, a
        )
        self.line(
            x - 0.24 * r, y + 0.54 * r, x + 0.8 * r, y - 0.61 * r, r * 0.235, c, a
        )

    def art(self, key, fn, x, y, w, h=None, c=WHITE, a=1, theta=0, z=0):
        if a * self.a < 0.001 or w <= 0:
            return
        reg = self.g.atlas.graphic(key, fn)
        self.emit(
            x,
            y,
            w,
            h if h else reg.h / reg.w * w,
            c,
            a,
            (0,) * 4,
            reg.uv,
            reg.layer,
            z,
            theta,
        )

    def run(self, s, sz, face, wt, track, hd=0):
        em = hd or (110 if sz <= 52 else 168 if sz <= 89 else 242 if sz <= 171 else 360)
        return self.g.atlas.layout(s, face, wt, track, em)

    def measure(self, s, sz, face=ZH, wt=550, track=0.0):
        return self.run(s, sz, face, wt, track)[0] * sz

    def text(
        self,
        s,
        x,
        y,
        sz,
        c=INK,
        wt=550,
        *,
        face=ZH,
        track=0.0,
        align=0.0,
        a=1.0,
        z=0.0,
        hd=0.0,
        cut=1.0,
        reveal=None,
    ):
        if not s:
            return 0.0
        w, ls = self.run(s, sz, face, wt, track, hd)
        l = x - w * sz * align
        if self.a * a < 0.0001 or sz <= 0:
            return w * sz
        for j, (xx, yy, gw, gh, reg) in enumerate(ls):
            if xx > w * cut + gw * 0.05:
                break
            tx = l + xx * sz
            ty = y + yy * sz
            scale = 1.0
            alpha = a
            twist = 0.0
            if reveal:
                delta, wait, d, dy, angle = reveal
                u = rise(j * wait, j * wait + d, delta)
                if u < 0.001:
                    continue
                scale = 0.81 + 0.19 * u
                ty += dy * (1.0 - u)
                alpha *= step(0.0, 0.82, u)
                twist = angle * (1.0 - u)
            self.emit(
                tx,
                ty,
                gw * sz * scale,
                gh * sz * scale,
                c,
                alpha,
                (0,) * 4,
                reg.uv,
                reg.layer,
                z,
                twist,
            )
        return w * sz

    def mid(self, *args, **kw):
        return self.text(*args, align=0.5, **kw)

    def word(self, s, x, y, sz, c=INK, wt=720, **kw):
        return self.mid(s, x, y, sz, c, wt, face=LAT, track=-0.04, **kw)

    def code(self, s, x, y, sz, c=INK, wt=500, **kw):
        return self.text(s, x, y, sz, c, wt, face=CODE, **kw)

    def cast(self, x, y, w, h, r=30, alpha=1.0, lift=1.0, c="221923"):
        self.box(
            x + 14 * lift, y + 34 * lift, w, h, r, c, 0.164 * alpha, blur=44 * lift
        )
        self.box(
            x + 3 * lift, y + 10 * lift, w, h, r, c, 0.126 * alpha, blur=13.5 * lift
        )
