"""Open water cinematography and fleet blocking."""

from math import cos, sin

import numpy as np
import sail
from engine import HERE, S, dolly, gl, mix


def spectra(n=1024):
    rng = np.random.default_rng(317)
    a = np.fft.fftfreq(n) * n
    fx, fy = np.meshgrid(a, a)
    k = np.hypot(fx, fy)
    # Suppress small wind capillaries above the spatial Nyquist band.
    w = np.exp(-14.5 / (k * k + 0.001)) * (1.25 * fx * fx + 0.94 * fy * fy + 0.02) ** (
        -1.17
    )
    w *= np.exp(-((k / 137) ** 2))
    z = np.fft.fft2(rng.normal(size=(n, n))) * w

    def field(z):
        v = np.fft.ifft2(z).real
        return v / v.std()

    return np.stack(
        [field(z), field(z * 1j * fx), field(z * 1j * fy), rng.random((n, n))], axis=2
    ).astype("f2")


def setup(g):
    sail.setup(g)
    g.add("water", sail.CAMERA + (HERE / "water.glsl").read_text(encoding="utf8"))
    g.waves = g.ctx.texture((1024, 1024), 4, spectra(), dtype="f2")
    g.waves.build_mipmaps()
    g.waves.filter = gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR
    g.mirror = g.buffer(2, depth=True)
    g.add("gulls", GULL_FRAG, GULL_VERT)
    g.add("spindrift", FOAM_FRAG, FOAM_VERT)


def unit(x):
    return x / np.linalg.norm(x)


def draw(
    g,
    eye,
    at,
    lens,
    day,
    angle,
    altitude,
    radius,
    count=1,
    bank=0.0,
    clock=None,
    lamp=0.0,
    birds=0,
):
    f = unit(np.subtract(at, eye))
    right = unit(np.cross(f, [0, 1, 0]))
    sun = (np.cross([0, 1, 0], right) * cos(angle) + right * sin(angle)) * cos(altitude)
    sun[1] = sin(altitude)
    side = right * cos(bank) + np.cross(right, f) * sin(bank)
    cam = {
        "eye": eye,
        "forward": tuple(f),
        "side": tuple(side),
        "up": tuple(np.cross(side, f)),
        "lens": lens,
    }
    boats = [(0, 0, 0, 1.0)] if count else []
    for i in range(1, count):
        row = (i + 1) // 2
        hand = 1 if i % 2 else -1
        gap = S(50.0, 54.5, g.t) if count == 15 else 0.0
        dx = -row * (3.24 - gap * 1.53) - 0.61 + cos(i * 53.4 + g.t * 0.35) * 1.14
        dz = hand * ((4.32 - gap * 1.51) * row + 0.36 * sin(i * 107.0 + g.t * 0.74))
        if g.t >= 60:
            dx, dz = (-5.28, -1.94) if i == 1 else (-3.14, 1.29)
        boats.append((dx, dz, i, 0.72 + 0.14 * sin(i * 829.0)))
    g.ctx.disable(gl.BLEND)
    clock = g.t if clock is None else clock
    g.waves.use(1)
    if count:
        g.mirror.use()
        g.mirror.clear(0, 0, 0, 0, depth=1)
        sail.fleet(g, cam, boats, day, clock, True)
        g.target.use()
    g.waves.use(1)
    g.mirror.color_attachments[0].use(2)
    g.draw(
        "water",
        **cam,
        waves=1,
        mirror=2,
        clock=g.t if clock is None else clock,
        sun=tuple(sun),
        day=day,
        radius=radius,
        fleetSize=count,
        lamp=lamp,
    )
    if count:
        sail.fleet(g, cam, boats, day, clock)
    g.ctx.enable(gl.BLEND)
    if count:
        for xx, zz, index, scale in boats:
            g.draw(
                "spindrift",
                n=4200 if not index else 900,
                **cam,
                offset=(xx, zz),
                scale=scale,
            )
    if birds:
        g.draw("gulls", n=birds, count=40, night=1.0 - day)
    g.bloom = 0.74
    g.flare = 0.16
    g.vignette = 1.24
    g.grain = 0.023


def nocturne(g, t):
    a = dolly(0, 3.97, t)
    draw(
        g,
        (1.7 - 0.8 * a, 1.22 - 0.52 * a, 5.4 - 3.86 * a),
        (0, 1.815 - 0.56 * a, 0),
        1.96 - 0.14 * a,
        0.006,
        0.277,
        -0.053,
        0.025,
        0,
        clock=t * 0.54,
        lamp=1.16 - 0.81 * S(0.57, 1.7, t) + 1.43 * S(2.94, 3.85, t),
    )


def solo(g, t):
    u = t - 4.0
    a = dolly(3.1, 7.98, t)
    x = mix(-4.28, 1.47, a)
    z = mix(17.1, 11.76, a) - 9.54 * dolly(7.27, 8.18, t)
    draw(
        g,
        (x, 1.28 + 0.34 * a, z),
        (0.57, 2.86 - 0.53 * a, 0),
        1.97,
        0.047 + 0.032 * u,
        0.432 - 0.023 * u,
        0.061,
        0.035,
        clock=0.81 * t,
        birds=7,
    )


def passage(g, t):
    u = t - 22
    a = dolly(21.45, 25.36, t)
    draw(
        g,
        (-3.65 + u * 1.62, 10.42 - a * 7.2, 3.4 + a * 3.6),
        (-0.51 + u * 0.27, 0.0, 0.0),
        1.86,
        0.28,
        0.34,
        0.16,
        0.062,
        bank=0.59 - 0.84 * a,
        clock=t * 1.46,
    )


def armada(g, t, cover=False):

    # Start alongside, peel away from the lead ship and discover the fleet.
    a = dolly(49.0, 56.5, t)
    x = mix(-4.3, -18.4, a)
    z = mix(6.6, 1.36, a)
    aim = (-2.91 * a, 1.36 + 2.23 * a, 0)
    if cover:
        draw(
            g,
            (-2.1, 1.47, 8.79),
            (-1.82, 2.22, 0),
            2.04,
            0.644,
            0.407,
            0.128,
            0.117,
            3,
            birds=12,
        )
    elif t < 50.0:
        b = dolly(47.56, 50.45, t)
        draw(
            g,
            (2.31 - 5.1 * b, 0.47 + b * 0.85, 3.22 + 2.18 * b),
            (0.25, 0.94 + 0.37 * b, 0),
            1.875,
            0.56 + 0.168 * b,
            -0.38 + 0.71 * b,
            0.117,
            0.089,
            7,
            bank=0.165 * (1.0 - b),
            clock=t * 1.49,
        )
    else:
        draw(
            g,
            (x, 1.17 + a * 4.62, z),
            aim,
            1.86,
            0.708 + 0.251 * a,
            0.25 - 0.18 * a,
            0.087 + 0.035 * a,
            0.106,
            15,
            bank=-0.061 * (1.0 - a),
            birds=17,
        )


FOAM_VERT = (
    sail.CAMERA
    + """
uniform vec2 offset;
uniform float scale;
out vec2 shape;
out float b;
void main(){
    float i=float(gl_InstanceID);
    float v=hash(vec2(i,1.61));
    float u=hash(vec2(i,8.23));
    float a=hash(vec2(i,17.751));
    float span=hash(vec2(i,31.9));
    float h=fract(t*(.85+v*1.83)+i*.3679);
    float s=i-2.*floor(i/2.)>.5?1.:-1.;
    float x=1.68-3.28*pow(a,1.85)-.96*h;
    float z=s*(.088+.42*sqrt(sat((1.8-x)*.56))+h*span*.44);
    float y=-.025+4.*h*(1.-h)*(.062+.24*pow(v,6.)+.118*u*u);
    vec3 p=vec3(x,y,z)*scale+vec3(offset.x,0,offset.y);
    shape=vec2(gl_VertexID%2,gl_VertexID/2)*2.-1.;
    p+=(shape.x*side-shape.y*up)*(.005+.018*u)*scale;
    gl_Position=project(p);
    b=sin(h*PI)*(.24+.41*v)*(s>0.?1.:.19);
}
"""
)
FOAM_FRAG = """
in vec2 shape;
in float b;
out vec4 frag;
void main(){
    float a=b*exp(-dot(shape,shape)*3.);
    frag=vec4(vec3(1.18,1.12,.96)*a,a);
}
"""

GULL_VERT = """
uniform float night;
out float opacity;
void main(){
    float i=float(gl_InstanceID);
    float b=hash(vec2(i,8.41));
    float c=hash(vec2(i,2.52));
    float span=(.012+.037*b*b)*(1.-night*.5);
    float a=float(gl_VertexID/2)/19.*2.-1.;
    float h=sin(t*(4.+3.3*c)+i*5.);
    vec2 p=vec2(a,-(sin(abs(a)*3.28)*.31+h*pow(abs(a),1.5)*.55));
    p.y+=float(gl_VertexID%2)*(.13-.11*abs(a));
    p=turn(.44*sin(i*4.04+t*1.16))*p;
    float center=(night>.4?5.2:52.);
    vec2 base=vec2((night>.4?-.582:.574)+(c-.5)*.72+(t-center)*(.093+.034*b),
                   -.49+.57*hash(vec2(i,5.74))+.08*sin(t*.82+i*37.66));
    gl_Position=vec4(base+p*span*vec2(.558,1.),0.,1.);
    opacity=.59+.28*c;
}
"""
GULL_FRAG = """
in float opacity;
out vec4 frag;
void main(){frag=vec4(vec3(.064,.061,.074)*opacity,opacity);}
"""
