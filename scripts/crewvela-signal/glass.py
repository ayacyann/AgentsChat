"""Movable display assemblies. A live vector layer is bound to each glass surface."""

from contextlib import contextmanager
from dataclasses import dataclass
from math import cos, sin

import cast
from stage import (
    CARD,
    INK,
    LATIN,
    MONO,
    SANS,
    WHITE,
    Art,
    S,
    dolly,
    font,
    rgb,
    sat,
)

AMBER = "ff9b51"
GOLD = "ffd8a1"
MINT = "8ef2c7"
TEAL = "63e7e1"
ICE = "97d5ff"
GREY = "a4afc1"
VIOLET = "b9acff"
PURPLE = "6749cd"
PAPER = "f6f8ff"
SOFT = "b3c0d1"
DARK = "131821"
QUIET = "565e72"
PEACH = "ff955d"

FACE = """
in vec2 coord;
uniform sampler2D canvas;
uniform vec2 halfSize,offset,dim;
uniform float corner,shine,gloss,alpha,amount,frost,focus,frame,halo;
uniform vec3 tint;
out vec4 frag;
float rectSDF(vec2 q,vec2 size,float r){
    vec2 v=abs(q)-size+r;
    return length(max(v,0.))+min(0.,max(v.x,v.y))-r;
}
void main(){
    vec2 p=coord*halfSize;
    float fd=rectSDF(p,dim,corner);
    float bd=rectSDF(p-offset,dim+.35,corner);
    float d=min(min(fd,bd),rectSDF(p-offset*.53,dim,corner));
    float aa=max(.356,fwidth(d)*.59);
    if(d>aa)discard;
    vec2 ab=p/dim;
    vec2 st=(p/max(.0001,amount))/vec2(1920.,1080.)+.5;
    vec4 v=texture(canvas,st);
    if(focus>.01){
        for(int i=0;i<17;i++){
            float ang=float(i)*2.399963;
            vec2 iris=vec2(cos(ang),sin(ang))*sqrt((float(i)+1.)/17.);
            v+=texture(canvas,st+iris*focus/vec2(1920.,1080.));
        }
        v/=18.;
    }
    vec3 metal=mix(vec3(.076,.085,.112),vec3(.48,.506,.54),frost);
    float cut=sin(ab.x*11.8-ab.y*5.4+shine*2.24);
    float sr=exp(-sq((ab.x-.23*ab.y-shine)*4.));
    vec3 side=metal+vec3(.059,.071,.09)*cut+tint*.19*sr;
    side+=.14*exp(-sq((d+1.8)*1.1))-.043*exp(-sq((d+3.5)*.7));
    float seam=(.5+.5*sin(d*3.2))*step(-7.,d);
    side+=seam*.064;
    float edge=ab.x+ab.y*.6;
    vec3 panel=mix(vec3(.042,.055,.081),vec3(.977,.975,.965),frost);
    panel+=vec3(.04,.047,.071)*bell((ab+vec2(.55,.76))*vec2(1.1,1.18));
    panel+=mix(vec3(.027,.057,.087),vec3(.109,.097,.073),frost)*exp(-sq((edge+1.)*1.69));
    panel+=tint*(.048-.061*frost)*bell((ab-vec2(.844,-.28))*vec2(1.36,1.03));
    panel*=1.-.08*smoothstep(.7,.99,ab.y);
    panel=panel*(1.-v.a)+v.rgb;
    float top=exp(-sq((ab.y+1.04)*3.8));
    float sweep=ab.x-.42*ab.y-shine;
    panel+=gloss*(vec3(.048,.052,.058)*top+vec3(.074,.079,.093)*exp(-sq(4.8*sweep))
        +vec3(.036,.041,.064)*smoothstep(-.69,-.68,sweep)*exp(-sq((sweep+.68)*3.2)));
    vec3 chrome=metal+.092+.119*cut+vec3(.119,.154,.196)*top;
    chrome+=vec3(.35,.39,.435)*exp(-sq((fd+2.1)*1.44))+.064*cos(fd*1.31);
    chrome+=tint*(.34+halo)*sr;
    float lip=smoothstep(-frame-aa,-frame+aa,fd);
    vec3 colour=mix(panel,chrome,lip);
    colour+=tint*(.14+halo)*sr*exp(-sq((fd+frame)*.113));
    colour-=vec3(.02,.022,.025)*exp(-sq((fd+frame+2.1)*.55));
    colour+=vec3(.136,.169,.219)*exp(-sq((fd+frame+.5)*.93));
    vec3 result=mix(colour,side,smoothstep(-aa,aa,fd));
    float a=alpha*(1.-smoothstep(-aa,aa,d));
    frag=vec4(result*a,a);
}
"""

ETCH = """
in vec2 uv;
uniform sampler2D tex;
uniform float alpha,shift,shine,lightness;
uniform vec3 hue;
out vec4 frag;
void main(){
    vec4 src=texture(tex,uv);
    vec2 px=1./vec2(textureSize(tex,0));
    vec2 n=vec2(texture(tex,uv+vec2(px.x,0.)).a-texture(tex,uv-vec2(px.x,0.)).a,
                texture(tex,uv+vec2(0,px.y)).a-texture(tex,uv-vec2(0,px.y)).a);
    float y=uv.y+.128*uv.x;
    float glint=exp(-sq((uv.x+.126*uv.y-shine)*9.8));
    float micro=.0055*(hash(floor(uv*vec2(400.,2300.)))-.5);
    float a=src.a*alpha*smoothstep(-.014,.041,shift-uv.x);
    vec3 platinum=vec3(.54,.588,.659)+vec3(.46,.398,.34)*smoothstep(.1,.75,1.-y);
    platinum+=vec3(.14,.217,.26)*exp(-sq((y-.781)*6.));
    platinum+=vec3(.325,.209,.111)*exp(-sq((y-.298)*10.));
    platinum+=dot(n,vec2(.25,.255))*.74+micro;
    platinum+=vec3(1.18,.823,.45)*glint;
    frag=vec4(mix(hue,platinum,lightness)*a,a);
}
"""


def setup(g):
    g.add("glass", FACE, CARD)
    g.add("metal", ETCH, CARD)


def spring(x):
    x = sat(x)
    return 1.0 - (1.0 - x) ** 3 * (1.0 + 3.0 * x) * cos(5.31 * x)


def advance(s, size, weight, family, track=0):
    f = font(size, weight, family)
    return sum(f.getWidths(f.textToGlyphs(s))) + track * (len(s) - 1)


def stamp(
    g,
    s,
    x,
    y,
    size,
    alpha=1,
    shine=-2,
    scale=1,
    tilt=(0, 0, 0),
    family=LATIN,
    weight=700,
    spacing=-0.063,
    reveal=1,
    dye=WHITE,
    foil=1,
):
    from stage import label

    if alpha <= 0 or scale < 0.001 or reveal <= 0:
        return
    cast.check_text(s, g.public)
    key = (s, size, WHITE, weight, family, size * spacing, 0)
    tex, w, h = g.texture(key, lambda: label(*key))
    tex.use(0)
    g.draw(
        "metal",
        pos=(x, y),
        halfSize=(w * 0.5 * scale, h * 0.5 * scale),
        tilt=tilt,
        focal=1810,
        tex=0,
        alpha=sat(alpha),
        shine=shine,
        shift=reveal * 1.088,
        hue=rgb(dye),
        lightness=foil,
    )


@dataclass
class Pose:
    x: float = 960
    y: float = 540
    scale: float = 1
    tilt: tuple = (0, 0, 0)
    focal: float = 1890.0

    def loc(self, x=0, y=0, z=0):
        x *= self.scale
        y *= self.scale
        z *= self.scale
        p, q, r = self.tilt
        y, z = cos(p) * y - sin(p) * z, sin(p) * y + cos(p) * z
        x, z = cos(q) * x - sin(q) * z, sin(q) * x + cos(q) * z
        x, y = cos(r) * x - sin(r) * y, sin(r) * x + cos(r) * y
        w = max(0.071, 1 + z / self.focal)
        return self.x + x / w, self.y + y / w, self.scale / w


def point(g, x, y, r, color, a=1):
    g.box(x, y, r * 2, r * 2, r, color, a)


def segment(g, x1, y1, x2, y2, width, color, a=1, blur=0):
    from math import atan2, hypot

    length = hypot(x1 - x2, y1 - y2)
    if length < 0.03:
        return
    g.box(
        (x1 + x2) / 2,
        (y1 + y2) / 2,
        length + width,
        width,
        width / 2,
        color,
        a,
        blur,
        tilt=(0, 0, atan2(y2 - y1, x2 - x1)),
    )


class Display:
    def __init__(self, g, w, h, lightness):
        self.g, self.w, self.h = g, w, h
        self.x, self.y = 960 - 0.5 * w, 540 - 0.5 * h
        self.ink = INK if lightness > 0.5 else WHITE
        self.grey = QUIET if lightness > 0.5 else GREY
        self.line = "c9ced8" if lightness > 0.5 else "344156"
        self.positive = "08734d" if lightness > 0.5 else MINT
        self.accent = PURPLE if lightness > 0.5 else VIOLET

    def box(self, x, y, w, h, r, c, a=1, blur=0):
        self.g.box(self.x + x + w * 0.5, self.y + y + h * 0.5, w, h, r, c, a, blur)

    def dot(self, x, y, r, c, a=1):
        point(self.g, self.x + x, self.y + y, r, c, a)

    def bar(self, x, y, x2, y2, w=2, c=None, a=1):
        segment(
            self.g,
            self.x + x,
            self.y + y,
            self.x + x2,
            self.y + y2,
            w,
            c or self.line,
            a,
        )

    def put(self, key, make, x, y, scale=1, a=1):
        self.g.put(key, make, self.x + x, self.y + y, scale, a)

    def text(
        self,
        s,
        x,
        y,
        size=38,
        c=None,
        weight=500,
        *,
        face=SANS,
        align=0,
        a=1,
        space=0,
        cut=1,
        scale=1,
    ):
        if a < 0.001 or cut <= 0 or scale < 0.001 or not s:
            return
        width = advance(s, size, weight, face, space)
        self.g.text(
            s,
            self.x + x + (0.5 - align) * width * scale,
            self.y + y,
            size,
            c or self.ink,
            weight,
            face,
            space,
            alpha=a,
            cut=cut * 1.03,
            scale=scale,
        )

    def mono(self, s, x, y, size=32, c=None, weight=500, **kw):
        self.text(s, x, y, size, c, weight, face=MONO, **kw)

    def lat(self, s, x, y, size=38, c=None, weight=700, **kw):
        self.text(s, x, y, size, c, weight, face=LATIN, space=-0.033 * size, **kw)

    def check(self, x, y, r=17, c=None, a=1):
        self.bar(
            x - r * 0.73,
            y,
            x - r * 0.17,
            y + r * 0.57,
            0.242 * r,
            c or self.positive,
            a,
        )
        self.bar(
            x - r * 0.17,
            y + r * 0.57,
            x + r * 0.8,
            y - r * 0.56,
            0.242 * r,
            c or self.positive,
            a,
        )

    def typed(
        self,
        text,
        x,
        y,
        size,
        progress,
        color=None,
        weight=500,
        *,
        caret=True,
        face=SANS,
        space=0,
    ):
        cast.check_text(text, self.g.public)
        n = int(sat(progress) * len(text))
        self.text(text[:n], x, y, size, color, weight, face=face, space=space)
        if caret and -0.08 <= progress < 1.1:
            dx = advance(text[:n], size, weight, face, space)
            self.box(x + dx + 5, y - size * 0.55, 3, size * 1.14, 1, AMBER)

    def seat(self, agent, x, y, r=26, a=1):
        # Numeric call signs remain readable on both the light and dark panels.
        warm = agent == cast.BOTH[0]
        pale = self.ink == INK
        color = ("944226" if warm else "245b86") if pale else (AMBER if warm else ICE)
        self.dot(x, y, r, color, a * 0.94)
        self.dot(x, y, max(r - 2.0, 1.0), "fff9f3" if pale else "111b29", a)
        self.text(
            cast.seat(agent),
            x,
            y,
            r * 0.966,
            color,
            700,
            face=LATIN,
            align=0.5,
            a=a,
            space=-0.022 * r,
        )

    def member(self, agent, x, y, size=40, c=None, **kw):
        self.text(cast.display(self.g, agent), x, y, size, c, 500, **kw)

    def header(self, title, color=None):
        self.bar(0, 86, self.w, 86)
        self.text(title, 42, 43, 32, color, 600)
        self.bar(self.w - 170, 43, self.w - 150, 43, 2, self.grey)
        self.box(self.w - 115, 34, 20, 18, 3, self.grey)
        self.box(self.w - 113, 36, 16, 14, 2, "161e28")
        self.bar(self.w - 60, 35, self.w - 43, 52, 2, self.grey)
        self.bar(self.w - 43, 35, self.w - 60, 52, 2, self.grey)


@contextmanager
def panel(
    g,
    pose,
    w,
    h,
    *,
    radius=37,
    thickness=14,
    lip=4,
    alpha=1,
    day=0,
    focus=0,
    shine=None,
    gloss=0.48,
    accent=(0.98, 0.386, 0.157),
    halo=0.18,
    shadow=1,
):
    """Render the UI first, then project the entire unit with its trim and reflections."""
    g.ui.use()
    g.ui.clear(0, 0, 0, 0)
    d = Display(g, w, h, day)
    try:
        yield d
    finally:
        g.target.use()
    if alpha <= 0.001 or pose.scale < 0.004:
        return
    x, y, s = pose.x, pose.y, pose.scale
    ax, ay, _ = pose.tilt
    off = (-sin(ay) * thickness * s, -sin(ax) * thickness * s + thickness * s * 0.52)
    hw, hh = w * 0.5 * s, h * 0.5 * s
    if shadow > 0:
        k = shadow * sat(alpha)
        g.box(
            x + 8 * s,
            y + 34 * s,
            2 * hw,
            2 * hh,
            radius * s,
            "020305",
            k * (0.44 - 0.233 * day),
            38 * s,
            tilt=pose.tilt,
            focal=pose.focal,
        )
        g.box(
            x + 4 * s,
            y + 16 * s,
            2 * hw,
            2 * hh,
            radius * s,
            "060304",
            k * (0.33 - 0.19 * day),
            12 * s,
            tilt=pose.tilt,
            focal=pose.focal,
        )
    g.ui.color_attachments[0].use(0)
    g.draw(
        "glass",
        pos=(x, y),
        tilt=pose.tilt,
        halfSize=(hw + abs(off[0]) + 3, hh + abs(off[1]) + 3),
        focal=pose.focal,
        canvas=0,
        amount=s,
        dim=(hw, hh),
        offset=off,
        frame=lip * s,
        corner=radius * s,
        shine=shine if shine is not None else 1.8 * sin(0.78 * g.t + ay * 2.9),
        gloss=gloss,
        alpha=sat(alpha),
        frost=day,
        focus=focus,
        halo=halo,
        tint=accent,
    )


def numeral(number):
    card = Art(130, 130, 3.0)
    card.txt(number, 65, 64, 82, WHITE, 700, LATIN, 0.5, -3.0)
    return card


def number_plate(g, agent):
    n = cast.seat(agent)
    return g.texture(("number", n), lambda: numeral(n))[0]


def click_artist():
    a = Art(90, 96, 3)
    from stage import paint, sk

    path = sk.Path()
    path.moveTo(9, 9)
    for point in ((79, 58), (50, 62), (64, 86), (48, 92), (33, 67), (10, 85)):
        path.lineTo(*point)
    path.close()
    a.c.drawPath(path, paint("16181c", 1, 6))
    a.c.drawPath(path, paint("f6f8ff"))
    return a


def pointer(g, pose, w, h, x, y, touch, wait=0.4):
    """Start off the control and follow it in world space during a gesture."""
    if not -wait < touch < 0.36:
        return
    a = S(-wait, -wait + 0.17, touch) * (1 - S(0.1, 0.36, touch))
    b = 1.0 - dolly(-wait, -0.036, touch)
    px, py, z = pose.loc(x - w / 2, y - h / 2)
    pulse = S(0, 0.25, touch)
    if pulse > 0:
        point(g, px, py, z * (31 + 49 * pulse), WHITE, 0.24 * (1.0 - pulse))
    scale = (0.888 - 0.186 * S(0.115, 0.0, abs(touch))) * max(0.7, min(z, 1.25))
    g.put(
        "cursor",
        click_artist,
        px + 36 * scale + 146 * b,
        py + 39 * scale + 134 * b,
        scale,
        a,
    )


def heading(
    g,
    s,
    x,
    y,
    size,
    age,
    *,
    a=1,
    weight=700,
    tone=WHITE,
    gap=0.014,
    scale=1,
    step=0.045,
    travel=0.65,
):
    """CJK letters track together but decelerate at staggered times."""
    cast.check_text(s, g.public)
    n = len(s)
    for j, ch in enumerate(s):
        f = 1 - dolly(step * j, step * j + 0.435, age)
        if f > 0.998:
            continue
        dx = (j - 0.5 * (n - 1)) * size * scale * (1.0 + gap + f * 0.089)
        g.text(
            ch,
            x + dx,
            y + size * scale * travel * f,
            size,
            tone,
            weight,
            SANS,
            alpha=(1.0 - f) * a,
            scale=scale * (1.0 + f * 0.118),
            tilt=(f * 0.71, 0.044 * f, 0),
        )
