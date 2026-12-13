"""A nine-key switchboard. SDF of the housing, bevels, ceramic caps and switches."""

from stage import LATIN, MONO, WHITE, Art, S, mix

NAMES = (
    "Pi",
    "OpenCode",
    "Kimi Code",
    "Claude Code",
    "Codex",
    "ZCode CLI",
    "Google Antigravity",
    "MiniMax Code",
    "DeepSeek Harness",
)


def engraving():
    a = Art(3 * 640, 3 * 400, 1.5)
    for i, name in enumerate(NAMES):
        x, y = (i % 3) * 640, (i // 3) * 400
        a.txt("0" + str(i + 1), x + 86, y + 84, 34, WHITE, 600, MONO)
        a.rect(x + 477, y + 77, 60, 14, 7, WHITE)
        size = 67 if len(name) < 10 else 58 if len(name) < 15 else 47
        a.txt(name, x + 320, y + 223, size, WHITE, 700, LATIN, 0.5, -size * 0.048)
    return a


FIELD = """
in vec2 uv;
out vec4 frag;
uniform vec2 target,offset;
uniform float zoom,pan,angle,click1,click2,on1,on2;
uniform sampler2D symbols;

float rounded(vec3 p, vec3 b,float r){
    vec3 d=abs(p)-b+r;
    return min(max(max(d.x,d.y),d.z),0.)+length(max(d,vec3(0)))-r;
}
vec2 cell(vec3 p){return clamp(round(p.xy/vec2(1.6,1.)),-1.,1.);}
float within(vec2 id,vec2 key){return 1.-step(.3,length(id-key));}
float press(vec2 i){return click1*within(i,vec2(0))+click2*within(i,vec2(-1,0));}
float selectedKey(vec2 i){return on1*within(i,vec2(0))+on2*within(i,vec2(-1,0));}
float body(vec3 p){return rounded(p-vec3(0,0,-.28),vec3(2.56,1.665,.28),.146);}
float cutout(vec3 p){return rounded(p-vec3(0,0,.022),vec3(2.411,1.518,.135),.077);}
vec3 local(vec3 p){
    vec2 i=cell(p);
    return p-vec3(i*vec2(1.6,1.),.188-.178*press(i));
}
float cap(vec3 p){
    vec3 q=local(p);
    float bevel=q.z*.13;
    float edge=.017*(sq(q.x*1.3)+sq(q.y*2.));
    q.z+=.013-edge;
    return rounded(q,vec3(.762-bevel,.464-bevel,.231),.092);
}
float scene(vec3 p){return min(cap(p),max(body(p),-cutout(p)));}
vec3 normalAt(vec3 p) {
    vec2 h=vec2(.0012,0.);
    return normalize(vec3(scene(p+h.xyy)-scene(p-h.xyy),
                          scene(p+h.yxy)-scene(p-h.yxy),scene(p+h.yyx)-scene(p-h.yyx)));
}
float softShadow(vec3 p,vec3 l){
    float a=1.;
    float d=.016;
    for(int i=0;i<11;i++){
        float h=scene(p+d*l);
        a=min(a,4.*h/d);
        d+=clamp(h,.016,.24);
        if(h<0.||p.z+d*l.z>.52)break;
    }
    return sat(a);
}
void main(){
    vec2 screen=(uv*vec2(1920,1080)-offset)/zoom;
    vec3 v=vec3(0.,sin(angle),cos(angle));
    vec3 ro=vec3(target,0.)+v*8.;
    vec3 rd=normalize(vec3(screen.x,screen.y*v.z,-screen.y*v.y)-v*8.);
    ro.xy=turn(pan)*(ro.xy-target)+target;
    rd.xy=turn(pan)*rd.xy;
    float dist=(.515-ro.z)/rd.z;
    vec3 p;
    float error=1.;
    for(int i=0;i<60;i++){
        p=ro+rd*dist;
        error=scene(p);
        if(error<.00048||p.z<-.59)break;
        dist+=min(error*.87,.088);
    }
    if (error>.003||p.z<-.59) {
        vec3 ground=ro+rd*((-.89-ro.z)/rd.z);
        float d=rounded(vec3(ground.xy-vec2(.14,.14),0),vec3(2.51,1.61,4.),.267);
        if(d<-.22){frag=vec4(.068,.057,.051,1.);return;}
        float shadow=.13*exp(-max(0.,d)*1.58)+.15*exp(-max(0.,d)*4.3);
        frag=vec4(vec3(.19,.146,.145)*shadow,shadow);
        return;
    }
    vec3 n=normalAt(p);
    vec2 key=cell(p);
    vec3 q=local(p);
    float chosen=selectedKey(key);
    float c=cap(p);
    vec3 base=vec3(.85,.824,.783);
    vec3 hot=vec3(1.,.31,.036);
    if(c<.002){
        base=mix(vec3(.959,.95,.923),hot,chosen);
    }else if(cutout(p)>-.006){
        base=vec3(.18,.16,.156);
    }
    vec3 light=normalize(vec3(-.84,-.66,1.33));
    float shadow=softShadow(p+n*.004,light);
    float ocl=.38*(.035-scene(p+n*.035))/.035+.35*(.112-scene(p+n*.112))/.112+.27*(.36-scene(p+n*.36))/.36;
    vec3 halfway=normalize(light-rd);
    float lit=max(0.,dot(n,light));
    vec3 result=base*((vec3(.62,.631,.687)+vec3(.61,.593,.554)*lit*shadow)*(.8+.2*n.z))*(1.-.8*sat(ocl));
    vec3 r=reflect(rd,n);
    float spec=pow(sat(dot(n,halfway)),48.)*.21;
    spec+=pow(1.-abs(r.x),26.)*pow(sat(-r.y),6.)*.27;
    spec+=pow(sat(dot(r,normalize(vec3(.33,.58,.7)))),15.)*.48;
    result+=spec*shadow;
    if(c<.002){
        vec2 st=q.xy/vec2(1.6,1.)+.5;
        vec2 map=(st+key+1.)/3.;
        float level=clamp(log2(960./(aspectScale*zoom)),.0,4.);
        float alpha=textureLod(symbols,map,level).a*smoothstep(.5,.9,n.z);
        vec3 ink=mix(vec3(.074,.069,.076),vec3(1.11,1.053,.953),chosen);
        if(st.x>.69&&st.y<.29){
            ink=mix(vec3(.5,.49,.48),vec3(2.2,1.83,1.56),chosen);
            result+=vec3(.44,.22,.15)*bell((st-vec2(.795,.211))*vec2(12.,29.))*chosen;
        }
        result=mix(result,ink,alpha);
        result+=vec3(.2,.043,.01)*chosen*max(0.,-n.z+.68);
    }
    // Warm reflections in the gaps around a depressed switch.
    result+=vec3(.5,.127,.025)*(1.-max(n.z,0.))*(exp(-2.1*length(p.xy))*on1+
             exp(-2.1*length(p.xy+vec2(1.6,0.)))*on2);
    frag=vec4(result,1);
}
"""


def setup(g):
    g.add("keys", FIELD)


def arrange(g, t):
    from math import cos, sin

    from mascot import peel, shadow
    from rig import blink, contact, hop, lettering, move, track
    from stage import INK, sat

    # Rotate around the travel of the ball. Project its contact point with the
    # same camera used to trace the keys, including the key displacement.
    def key(beat):
        return S(beat - 0.042, beat + 0.046, t) * (1 - S(beat + 0.062, beat + 0.28, t))

    entry = move(t, 4.83, 5.88)
    wide = move(t, 7.49, 8.96)
    leave = move(t, 10.06, 11.34)
    altitude = track(
        t,
        (4.83, 0.49),
        (5.87, 0.78),
        (6.3, 0.69),
        (7.14, 0.83),
        (7.63, 0.71),
        (8.9, 0.375),
        (10.18, 0.423),
        (11.4, 0.12),
    )
    pan = track(
        t,
        (4.83, 0.51),
        (5.95, 0.215),
        (7.18, -0.165),
        (8.94, 0.144),
        (10.22, 0.072),
        (11.44, 0.21),
    )
    zoom = track(
        t,
        (4.7, 413),
        (5.93, 813),
        (6.37, 698),
        (7.03, 737),
        (7.5, 619),
        (8.88, 197),
        (10.1, 206),
        (11.4, 298),
    )
    tx = track(
        t, (5.02, 0.26), (6.03, -0.06), (7.26, -1.51), (7.51, -1.44), (8.95, 0.0)
    )
    ty = -0.25 + 0.25 * wide
    ox = 960 + 293 * wide - 2870 * leave
    oy = 622 - 113 * wide + 1920 * (1 - entry) + 149 * hop(t, 6.0, 7.12, 1)
    g.texture("letters", engraving)[0].use(0)
    g.draw(
        "keys",
        symbols=0,
        target=(tx, ty),
        offset=(ox, oy),
        zoom=zoom,
        pan=pan,
        angle=altitude,
        click1=key(6),
        click2=key(7.12),
        on1=S(5.99, 6.06, t),
        on2=S(7.11, 7.18, t),
    )

    def project(u, v, z):
        dx, dy = u - tx, v - ty
        x, y = dx * cos(pan) + dy * sin(pan), dy * cos(pan) - dx * sin(pan)
        s = zoom * 8.0 / (8.0 - y * sin(altitude) - z * cos(altitude))
        return ox + s * x, oy + s * (y * cos(altitude) - z * sin(altitude)), s

    if t < 8.77:
        u = 0.36 - 1.6 * move(t, 6.12, 7.17) - 1.89 * move(t, 7.24, 8.25)
        h = (
            hop(t, 6.0, 7.12, 0.425)
            + hop(t, 7.12, 8.42, 1.7)
            + 3.2 * move(t, 7.25, 8.58)
        )
        z = 0.422 - 0.178 * (key(6) + key(7.12))
        ex, ey, _ = project(u, -0.227, z)
        start = move(t, 5.38, 6.00)
        v = float(sat((t - 4.96) / 1.04))
        sy = contact(t, 6) * contact(t, 7.12)
        x, y, s = project(u, -0.227, z + 0.176 * sy + h)
        if t < 6.0:
            x = mix(462, x, move(t, 4.96, 5.99))
            travel = mix(552.0, 311.0, v) - 4.0 * 153 * v * (1 - v)
            y = mix(travel, y, move(t, 5.83, 5.99))
            s = mix(235 / 0.176, s, start)
        r = s * 0.176 * (1.0 - move(t, 8.0, 8.5))
        if t < 5.43:
            shadow(g, x, 790, r, (1.0 - move(t, 4.96, 5.38)) * 0.91)
        shadow(g, ex, ey, r, sat((1.0 - h) * start) * 0.82)
        m = move(t, 4.96, 5.47)
        peel(
            g,
            x,
            y,
            r,
            look=(
                mix(0.001, -0.095 + 0.154 * cos(3 * t), m),
                mix(-0.044, 0.061 + 0.04 * cos(5 * t), m),
            ),
            tilt=mix(-0.017, 0.22 * sin(4 * t), m),
            blink=blink(t, 6.03, 7.15),
            smile=0.89,
            spin=mix(-0.024, 0.23 * sin(5 * t), m),
            squash=sy,
            wind=0.12 * cos(7 * t) * m,
        )
    x = 356 - 1530 * move(t, 9.98, 11.06)
    if 7.88 < t < 11.12:
        u = move(t, 7.88, 8.62)
        q = move(t, 8.1, 8.74)
        g.text(
            "9",
            x - 144,
            449 + 154 * (1 - u),
            233,
            "ef580c",
            700,
            LATIN,
            scale=0.62 + 0.38 * u,
            alpha=u,
        )
        g.text(
            "种",
            x - 34,
            486 + 92 * (1 - u),
            72,
            INK,
            700,
            scale=0.62 + 0.38 * u,
            alpha=u,
        )
        g.text(
            "Agent",
            x + 136,
            481 + 113 * (1 - q),
            97,
            INK,
            700,
            LATIN,
            -6,
            alpha=q,
            scale=0.68 + 0.32 * q,
        )
        lettering(g, "自由组队", x + 26, 662, 102, 8.31, 0.068, 0.49, spacing=0.088)
