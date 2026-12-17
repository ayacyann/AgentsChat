"""Letterpress, extruded enamel type, and a stock of ivory chart paper."""

from math import cos, pi, sin

from engine import BOLD, CARD, ICE, INK, MONO, SANS, Art, S, font, gl, glass, paint, sk
from scipy.ndimage import distance_transform_edt

MATERIAL = """
in vec2 uv;
uniform float evening,lines;
out vec4 frag;
void main(){
    vec2 p=(uv-.5)*vec2(1.77778,1.);
    float a=.65+.08*cos(t*.58);
    vec2 g=turn(a)*p;
    float sun=smoothstep(-.65,.6,-g.x)+.25*cos(6.*g.x+t*.73);
    float glow=bell((p-vec2(-.43,-.28))*vec2(1.44,1.91));
    vec3 c=mix(vec3(.819,.817,.805),vec3(1.05,1.023,.978),sun*.51+.23+.27*glow);
    c+=vec3(.069,.032,.004)*exp(-sq((g.x+.15)*10.));
    c-=vec3(.066,.068,.067)*smoothstep(-.85,.68,g.x);
    float d=length((p+vec2(.436,-.025))*vec2(1.,1.05));
    float marks=1.-smoothstep(.0006,.0017,abs(fract(d*6.3)-.5)/6.3);
    float grid=1.-smoothstep(.0002,.0014,min(abs(fract(p.x*13.)-.5),abs(fract(p.y*13.)-.5))/13.);
    c-=lines*(marks*.071+grid*.031);
    c=mix(c,vec3(.021,.031,.057)+vec3(.052,.14,.208)*(glow+.4*sun)+
            vec3(.348,.128,.067)*bell((p-vec2(.69,.43))*vec2(1.98,2.1)),evening);
    c+=(hash(floor(uv*vec2(3300.,1920.)))-.5)*.029;
    frag=vec4(c,1.);
}
"""

RESIN = """
uniform sampler2D mould;
in vec2 coord;
uniform vec3 spin;
uniform float depth;
out vec4 frag;
vec3 local(vec3 p){
    p.yz=turn(spin.x)*p.yz;
    p.xz=turn(spin.y)*p.xz;
    p.xy=turn(spin.z)*p.xy;
    return p;
}
float dist(vec3 p) {
    vec2 st=p.xy*.5+.5;
    float sd=textureLod(mould,clamp(st,vec2(.001),vec2(.999)),0.).x*2.;
    vec2 d=vec2(sd,abs(p.z)-depth)+.039;
    return min(0.,max(d.x,d.y))+length(max(d,0.))-.039;
}
void main(){
    vec2 pixel=coord*1.64;
    vec3 r=normalize(vec3(pixel*.162,1.));
    vec3 o=vec3(pixel,0)-r*1.53;
    float shadow=0.;
    for(int i=0;i<4;i++){
        float z=float(i)*.076;
        float d=dist(local(vec3(pixel-vec2(.059,.105)*(1.+z),.083-z)));
        shadow+=.25*exp(-max(0.,d)*7.4);
    }
    o=local(o);
    r=local(r);
    float l=0.,ds=.0;
    vec3 p=vec3(0.);
    for(int j=0;j<62;j++){
        p=o+l*r;
        ds=dist(p);
        l+=ds*.91;
        if(ds<.00072||l>3.05)break;
    }
    if(ds>.0008||l>3.05){
        frag=vec4(vec3(.192,.106,.049)*shadow*.33,shadow*.33);
        return;
    }
    vec2 k=vec2(.0025,0);
    vec3 n=normalize(vec3(dist(p+k.xyy)-dist(p-k.xyy),dist(p+k.yxy)-dist(p-k.yxy),
                          dist(p+k.yyx)-dist(p-k.yyx)));
    float side=1.-abs(n.z);
    float fres=1.-sat(dot(-r,n));
    vec3 dir=local(normalize(vec3(-.56,-.71,-.29)));
    vec3 H=normalize(dir-r);
    vec3 ref=reflect(r,n);
    float edge=pow(fres,2.48);
    float under=smoothstep(-.7,.83,p.x*.59+p.y*.74);
    float u=dot(n,dir)*.5+.5;
    vec3 c=mix(vec3(1.06,.148,.016),vec3(1.17,.413,.043),u);
    c*=1.-.084*p.y-.063*p.x;
    c*=.55+.52*u;
    c=mix(c,vec3(.64,.051,.006),.48*side);
    float band=cos(p.z*428.+.072*sin(87.*p.y));
    float fin=pow(sat(band),4.);
    c+=vec3(.28,.116,.026)*fin*side;
    c+=vec3(.41,.204,.083)*pow(abs(sin(ref.x*8.+ref.y*6.+t*.368)),9.)*side;
    c+=vec3(.19,.138,.096)*exp(-sq((ref.y+.13+.09*sin(t*.85))*4.69));
    float ribbon=exp(-sq((p.x-p.y*.43+.31-.23*sin(t*.93))*5.4));
    c+=vec3(.106,.089,.058)*ribbon;
    c+=vec3(1.24,.851,.51)*edge*(.63+.42*cos(p.y*14.));
    c+=vec3(1.3,.97,.51)*pow(sat(dot(H,n)),12.);
    c+=vec3(.77,.36,.107)*exp(-sq((ref.y-.85)*9.1));
    c+=(hash(floor(p.xy*872.))-.5)*.023;
    frag=vec4(c,1.);
}
"""


def setup(g):
    glass.setup(g)
    g.add("paper", MATERIAL)
    g.add("resin", RESIN, CARD)
    g.moulds = {}


def paper(g, night=0, lines=0):
    g.draw("paper", evening=night, lines=lines)
    g.bloom = 0.045 if night < 0.4 else 0.34
    g.vignette = 0.29 if night < 0.4 else 0.78
    g.flare = 0
    g.grain = 0.017


def extrude(g, char, x, y, r, spin, depth=0.182):
    if char not in g.moulds:
        # Generate a signed distance field once from the actual type outline.
        n = 1536
        a = Art(n, n, 1)
        f = font(1112, 700, BOLD)
        bounds = sk.Rect()
        f.measureText(char, bounds=bounds)
        shrink = 1.466 * n * 0.5 / max(bounds.width(), bounds.height())
        a.c.translate(n / 2, n / 2)
        a.c.scale(shrink, shrink)
        a.c.drawString(char, -bounds.centerX(), -bounds.centerY(), f, paint(ICE))
        inside = a.pixels()[:, :, 3] > 127
        data = (distance_transform_edt(~inside) - distance_transform_edt(inside)) / n
        tex = g.ctx.texture((n, n), 1, data.astype("f4"), dtype="f4")
        tex.repeat_x = tex.repeat_y = False
        tex.filter = gl.LINEAR, gl.LINEAR
        g.moulds[char] = tex
    g.moulds[char].use(0)
    g.draw(
        "resin",
        pos=(x, y),
        halfSize=(r * 1.64, r * 1.64),
        tilt=(0, 0, 0),
        focal=2200,
        mould=0,
        spin=spin,
        depth=depth,
    )


def dial_plate():
    a = Art(1000, 1000, 2)
    for radius in (358, 429, 454):
        a.dot(500, 500, radius, INK, 0.24, 1.2)
    for i in range(180):
        w = 2 * pi * i / 180.0
        u, v = sin(w), -cos(w)
        start = 429 if i % 5 == 0 else 442
        a.line(
            [(500 + u * start, 500 + v * start), (500 + u * 454, 500 + v * 454)],
            INK,
            2 if i % 5 == 0 else 1,
            0.53,
        )
        if i % 15 == 0:
            a.txt(
                str(i * 2).zfill(3),
                500 + 399 * u,
                500 + 399 * v,
                20,
                INK,
                500,
                MONO,
                0.5,
                a=0.64,
            )
    return a


def dial(g, x, y, r, roll, alpha=1):
    g.put("dial", dial_plate, x, y, r / 454, alpha, tilt=(0, 0, roll))


def title(
    g,
    s,
    x,
    y,
    size,
    age,
    *,
    color=INK,
    face=SANS,
    weight=700,
    space=0.02,
    scale=1,
    opacity=1,
    delay=0.05,
    anchor=0.5,
    offset=0.0,
    travel=0.76,
):
    f = font(size, weight, face)
    widths = f.getWidths(f.textToGlyphs(s))
    left = -anchor * (sum(widths) + (len(s) - 1) * size * space)
    for i, (ch, width) in enumerate(zip(s, widths)):
        u = S(0.0, 0.52, age - i * delay)
        if u > 0 and ch != " ":
            h = 1 - (1 - u) ** 1.42
            dz = (left + width * 0.5) * scale
            g.type(
                ch,
                x + dz * (1.0 + 0.11 * (1.0 - h)) + offset * (1.0 - h),
                y + size * travel * (1 - h) * scale,
                size,
                color,
                weight,
                face,
                scale=scale * (0.87 + 0.13 * h),
                alpha=opacity * u,
                tilt=(0.72 * (1 - h), 0.17 * (1 - h), 0.0),
            )
        left += width + space * size


def line(g, x, y, xx, yy, w=1, c=INK, a=1):
    glass.segment(g, x, y, xx, yy, w, c, a)


def badge(g, x, y, r, tone, style, blink=0, look=(0, 0)):
    from engine import mascot

    mascot.shadow(g, x, y + r * 1.09, r, 0.7)
    mascot.peel(
        g,
        x,
        y,
        r,
        dye=tone,
        style=style,
        spin=0.065 * sin(g.t * 1.63),
        blink=blink,
        look=look,
        smile=0.56,
        tilt=0.064 * cos(g.t * 2.4 + style),
    )
