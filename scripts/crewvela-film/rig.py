"""A small tabletop stage. Camera units are in pixels at the focus plane."""

from contextlib import contextmanager
from math import cos, exp, sin

from stage import CARD, INK, SANS, S, sat

PANEL = """
in vec2 coord;
in vec2 uv;
uniform vec2 halfSize;
uniform vec2 sourceScale;
uniform float edge,opacity,phase,focus,thickness,glass;
uniform sampler2D art;
out vec4 frag;
float box(vec2 v,vec2 dim,float r){
    vec2 q=abs(v)-dim+r;
    return min(max(q.x,q.y),0.)+length(max(q,0.))-r;
}
void main(){
    vec2 p=coord*halfSize;
    vec2 h=halfSize-vec2(4.,thickness+3.);
    float sd=box(p,h,edge);
    float side=box(p-vec2(-.07*thickness,thickness),h,edge);
    float aa=max(.42,fwidth(sd)*.6);
    if(min(sd,side)>aa)discard;
    vec2 st=.5+sourceScale*p;
    vec4 v=texture(art,st);
    if(focus>.001){
        for(int j=0;j<13;j++){
            float a=float(j)*2.39996;
            v+=texture(art,st+vec2(cos(a),sin(a))*focus*sourceScale*sqrt((float(j)+1.)/13.));
        }
        v/=14.;
    }
    float reflection=exp(-sq((coord.x+coord.y*.37-phase)*4.));
    vec3 back=mix(vec3(.68,.665,.645),vec3(.93,.914,.892),.5+.5*cos(p.x*.017));
    back+=vec3(.09)*sin(side*1.1);
    vec3 surface=mix(vec3(.977,.973,.964),vec3(1.08,1.064,1.053),.45-.27*coord.y-.21*coord.x);
    surface-=vec3(.04,.033,.02)*pow(max(0.,coord.y),4.);
    surface=surface*(1.-v.a)+v.rgb;
    surface+=reflection*glass*(.046+vec3(.065,.069,.078)*(1.-v.rgb));
    surface+=.17*exp(-sq((sd+2.)*1.2));
    surface-=.114*exp(-sq((sd+.4)*1.5));
    float a=opacity*(1.-smoothstep(-aa,aa,min(sd,side)));
    vec3 color=mix(surface,back,smoothstep(-aa,aa,sd));
    frag=vec4(color*a,a);
}
"""


def setup(g):
    g.add("surface", PANEL, CARD)
    g.canvas = g.buffer(1, "f1")
    tex = g.canvas.color_attachments[0]
    tex.repeat_x = tex.repeat_y = False


def ease(x):
    u = sat(x)
    return u**3 * (10 + u * (-15 + u * 6))


def move(t, start, end):
    return ease((t - start) / (end - start))


def spring(x):
    u = sat(x)
    return 1 - (1 - u) ** 3 * (1 + 3 * u) * cos(5.68 * u)


def track(t, *stops):
    """Monotone cubic interpolation with continuous tangents at hand-authored marks."""
    if t <= stops[0][0]:
        return stops[0][1]
    if t >= stops[-1][0]:
        return stops[-1][1]

    def slope(i):
        a, x = stops[i - 1]
        b, y = stops[i]
        c, z = stops[i + 1]
        l, r = (y - x) / (b - a), (z - y) / (c - b)
        return 0 if l * r <= 0 else 2 * l * r / (l + r)

    for i, (b, y) in enumerate(stops[1:], 1):
        if t <= b:
            a, x = stops[i - 1]
            p = (t - a) / (b - a)
            l = slope(i - 1) if i > 1 else 0
            r = slope(i) if i < len(stops) - 1 else 0
            return (
                x
                + (y - x) * p * p * (3 - 2 * p)
                + (b - a) * p * (1 - p) * (l * (1 - p) - r * p)
            )


@contextmanager
def slab(
    g,
    x,
    y,
    w,
    h,
    scale=1,
    tilt=(0, 0, 0),
    r=45,
    alpha=1,
    depth=12,
    focus=0,
    gloss=0.32,
    shadow=0.9,
    focal=1950,
):
    """Paint an entire live UI to a movable plane. Child coordinates center at (960,540)."""
    g.canvas.use()
    g.canvas.clear(0, 0, 0, 0)
    yield
    g.target.use()
    if alpha < 0.001 or scale <= 0.001:
        return
    tilt = tuple(tilt)
    W, H = w * scale, h * scale
    shadow *= alpha
    g.box(
        x + 13 * scale,
        y + 45 * scale,
        W * 0.996,
        H * 0.984,
        r * scale,
        "382214",
        0.215 * shadow,
        54 * scale,
        tilt,
        focal,
    )
    g.box(
        x + 1 * scale,
        y + 21 * scale,
        W * 0.999,
        H * 0.999,
        r * scale,
        "291504",
        0.13 * shadow,
        19 * scale,
        tilt,
        focal,
    )
    g.canvas.color_attachments[0].use(0)
    g.draw(
        "surface",
        pos=(x, y),
        halfSize=(W * 0.5 + 4, H * 0.5 + 3 + depth * scale),
        tilt=tilt,
        sourceScale=(1 / (1920 * scale), 1 / (1080 * scale)),
        edge=r * scale,
        opacity=sat(alpha),
        phase=1.96 * sin(g.t * 1.26 + tilt[1] * 2.3),
        focus=focus,
        thickness=depth * scale,
        glass=gloss,
        art=0,
        focal=focal,
    )


def dot(g, x, y, r, color, alpha=1):
    g.box(x, y, r * 2, r * 2, r, color, alpha)


def lettering(
    g,
    text,
    x,
    y,
    size,
    start,
    dt=0.064,
    duration=0.57,
    color=INK,
    spacing=0.032,
    weight=700,
    scale=1,
    alpha=1,
    lift=0.67,
):
    """Assemble CJK characters on a common baseline, with overlapping individual arcs."""
    width = size * (1 + spacing) * scale
    for i, ch in enumerate(text):
        u = sat((g.t - start - dt * i) / duration)
        if u == 0:
            continue
        k = spring(u)
        g.text(
            ch,
            x + (i - 0.5 * (len(text) - 1)) * width,
            y + lift * (1 - k) * size * scale,
            size,
            color,
            weight,
            SANS,
            alpha=alpha * S(0, 0.46, u),
            scale=scale * (0.84 + 0.16 * k),
            tilt=(0.59 * (1 - k), 0.2 * (1 - k), -0.058 * (1 - k)),
        )


def contact(t, hit, big=1.0):
    """Compression at contact and two damped rebound cycles, preserving volume."""
    d = t - hit
    return 1.0 + big * (
        0.078 * exp(-(((d + 0.062) / 0.075) ** 2))
        - (
            0.237 * cos(d * 31) * exp(-max(0, d) * 11)
            if d >= 0
            else 0.237 * exp(-((d / 0.041) ** 2))
        )
    )


def hop(t, a, b, height):
    v = sat((t - a) / (b - a))
    return 4 * height * v * (1 - v)


def blink(t, *times):
    return max((S(0.107, 0.018, abs(t - x)) for x in times), default=0)
