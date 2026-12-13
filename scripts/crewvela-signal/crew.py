"""The orange desktop mascot in an orbital headset, with a curved visor."""

from math import cos, sin

import light
from glass import AMBER, MINT, VIOLET, Pose, panel, spring, stamp
from mascot import peel
from stage import CARD, WHITE, S, dolly, path

CASING = """
uniform float yaw,pitch;
in vec2 coord;
out vec4 frag;
float cone(vec2 q,float r){
    return length(max(q,0.))+min(max(q.x,q.y),0.)-r;
}
vec3 local(vec3 p){
    p.yz=turn(pitch)*p.yz;
    p.xz=turn(yaw)*p.xz;
    return p;
}
float body(vec3 p){
    p=local(p);
    p.x=abs(p.x);
    float r=length(p-vec3(.0,.0,-.096));
    float dome=max(abs(r-1.044)-.045,p.z+.16-.12*p.y);
    float e=length(p.yz-vec2(.016,-.08));
    float ear=cone(vec2(abs(p.x-1.073)-.097,e-.319),.051);
    float black=cone(vec2(abs(p.x-1.178)-.047,e-.259),.036);
    float rim=cone(vec2(abs(p.x-1.246)-.019,e-.223),.024);
    float inset=cone(vec2(abs(p.x-1.282)-.013,e-.153),.013);
    vec3 q=p-vec3(0.,.965,-.082);
    vec2 k=vec2(length(q.xz),q.y);
    float collar=cone(vec2(abs(k.y)-.066,k.x-.486),.039);
    float seal=cone(vec2(abs(k.y-.107)-.044,k.x-.381),.019);
    return min(min(min(dome,collar),seal),min(min(ear,black),min(rim,inset)));
}
vec3 nrm(vec3 p){
    vec2 d=vec2(.001,0.);
    return normalize(vec3(body(p+d.xyy)-body(p-d.xyy),
                     body(p+d.yxy)-body(p-d.yxy),body(p+d.yyx)-body(p-d.yyx)));
}
vec3 dielectric(vec3 r){
    float horizon=exp(-sq((r.y-.031)*6.3));
    vec3 env=vec3(.116,.241,.465)*(.11+horizon);
    env+=vec3(.933,.371,.136)*exp(-sq((r.y-.089)*32.))*.77;
    env+=vec3(1.27,1.65,1.92)*smoothstep(.81,.86,-r.y)*.78;
    env+=vec3(.73,1.07,1.45)*exp(-sq((r.x+.65)*18.))*smoothstep(.1,.8,r.z);
    env+=vec3(.386,.24,.21)*exp(-sq((r.x-.879)*12.));
    return env;
}
void main(){
    vec2 q=coord*1.49;
    if(length(q)<.768||length(q)>1.39)discard;
    vec3 origin=vec3(q,1.49);
    float d=0.;
    vec3 p;
    for(int i=0;i<70;i++){
        p=origin-vec3(0,0,d);
        float k=body(p);
        if(k<.00058||d>3.1)break;
        d+=max(k*.914,.0005);
    }
    if(d>3.1||body(p)>.0021)discard;
    vec3 v=abs(local(p));
    vec3 n=nrm(p);
    float facing=max(0.,dot(n,normalize(vec3(-.564,-.682,.611))));
    vec3 r=reflect(vec3(0.,0.,-1.),n);
    vec3 env=dielectric(r);
    float rim=pow(1.-abs(n.z),2.);
    vec3 c=vec3(.572,.648,.782)*(.24+.89*facing);
    c+=vec3(.174,.088,.024)*max(.0,n.x)*.9;
    float edge=abs(length(local(p).yz-vec2(.016,-.08))-.25);
    if(v.x>.946&&v.y<.375){
        if(v.x>1.157&&v.x<1.211)c=vec3(.04,.058,.089)+facing*.097;
        if(v.x>1.242)c=vec3(.049,.076,.12);
        if(v.x>1.256&&edge<.012)c=vec3(.32,1.51,2.011);
        if(v.x>1.289)c=vec3(1.83,.43,.031);
        if(v.x<1.089&&abs(v.y-.012)<.03)c=vec3(.072,.109,.141);
        if(v.x<1.087&&abs(v.y-.016)<.006)c=vec3(.272,1.34,1.79);
    }
    if(local(p).y>.997)c=vec3(.018,.052,.107);
    if(local(p).y>1.04&&local(p).y<1.068)c=vec3(1.81,.582,.16);
    c+=env*(.171+rim*.79);
    c+=vec3(.254,.487,.792)*rim;
    c+=vec3(1.19,.58,.179)*pow(max(.0,dot(n,normalize(vec3(.907,.4,.048)))),5.);
    frag=vec4(c,1.);
}
"""

VISOR = """
uniform float drift;
in vec2 coord;
out vec4 frag;
void main(){
    vec2 p=coord*1.052;
    float d=length(p);
    float aa=fwidth(d);
    if(d>1.+aa)discard;
    vec3 n=vec3(p,sqrt(max(0.,1.-dot(p,p))));
    vec3 r=reflect(vec3(0.,0.,-1.),n);
    r.xz=turn(drift)*r.xz;
    float fresnel=.045+.955*pow(1.-n.z,3.38);
    vec3 edge=vec3(.123,.519,.985);
    float relief=sin(8.*p.x+drift)*.13;
    vec3 c=vec3(.074,.195,.33)*fresnel*1.47;
    c+=vec3(.64,.93,1.33)*exp(-sq((d-.987)*119.))*.91;
    c+=vec3(.331,.73,1.2)*exp(-sq((d-.932)*67.))*(.5-.49*p.x)*.41;
    c+=vec3(1.36,.623,.172)*max(0.,n.x)*max(.0,n.y+.54)*smoothstep(.793,.982,d);
    vec3 l=normalize(vec3(-.326,-.54,-.765));
    float key=dot(r,l);
    c+=vec3(1.12,1.24,1.51)*smoothstep(.923,.985,key)*(.72+.278*cos(p.x*59.));
    c+=vec3(.621,.867,1.19)*pow(max(0.,key),11.)*.32;
    c+=vec3(.274,.647,1.259)*smoothstep(.985,.992,dot(r,normalize(vec3(.777,-.429,-.407))));
    float horizon=r.y+.23*r.x+.135;
    float outer=smoothstep(.586,.793,d);
    c+=vec3(.29,.574,.959)*exp(-sq(horizon*12.))*.44*outer;
    c+=vec3(.834,.373,.128)*exp(-sq(horizon*51.))*.95*outer;
    c+=vec3(.317,.626,1.13)*(1.-smoothstep(.0,.038,abs(r.x-.58+.069*r.y)))*smoothstep(.25,.785,r.y)*.36;
    float coverage=1.-smoothstep(.997-aa,1.+aa,d);
    frag=vec4(c*coverage,coverage*(.094+fresnel*.67+outer*.19));
}
"""


def setup(g):
    g.add("suit", CASING, CARD)
    g.add("visor", VISOR, CARD)


def pilot(
    g,
    x,
    y,
    r,
    t,
    *,
    yaw=0,
    pitch=0.077,
    roll=0,
    look=(0.06, -0.07),
    squint=0,
    dye="ff7c0a",
    style=0,
    joy=0.75,
):
    if r < 1.0 or x - r * 1.42 > 1920 or x + r * 1.42 < 0:
        return
    tilt = (0, 0, roll)
    g.draw(
        "suit",
        pos=(x, y),
        halfSize=(r * 1.49, r * 1.49),
        tilt=tilt,
        focal=1900,
        yaw=yaw,
        pitch=pitch,
    )
    peel(
        g,
        x + 0.012 * r * sin(t),
        y - 0.014 * r,
        r * 0.846,
        dye=dye,
        style=style,
        tilt=-roll + 0.042 * cos(t * 3.42),
        night=0.258,
        spin=0.053 * cos(1.8 * t),
        blink=squint,
        smile=joy,
        look=look,
    )
    g.draw(
        "visor",
        pos=(x, y),
        halfSize=(r * 1.052, r * 1.052),
        tilt=tilt,
        focal=1900,
        drift=yaw + 0.16 * sin(t * 1.29),
    )


def squad(g, t):
    enter = dolly(35.11, 36.51, t)
    lift = dolly(35.39, 36.86, t)
    leave = dolly(39.48, 40.67, t)
    x = 918 - 493 * lift - 1760 * dolly(39.39, 40.48, t)
    y = 514 + 115 * lift + 19 * cos(t * 2.64) - 373 * (1 - enter)
    r = path(t, (35.19, 0.1), (35.99, 402), (36.93, 237), (39.29, 240), (40.62, 288))
    g.bloom = 0.47
    if t > 35.2:
        stamp(
            g,
            "Bots",
            407 - 1334 * leave,
            213 + 57 * (1 - lift),
            211,
            alpha=S(36.28, 36.91, t) * (1 - S(39.39, 39.73, t)),
            shine=(t - 36.84) * 0.88,
            spacing=-0.055,
        )
        light.gleam(
            g, x + 57, y + 225, enter * 0.74, 485, (0.85, 0.36, 0.053), core=0.57
        )
        pilot(
            g,
            x,
            y,
            r,
            t,
            yaw=0.27 * sin(t * 2.29),
            pitch=0.075 + 0.06 * sin(t * 2.78),
            roll=0.126 * cos(t * 2.11),
            look=(0.141 + 0.072 * sin(t * 2.43), -0.018 + 0.079 * cos(t * 3.49)),
            squint=max(S(0.089, 0.025, abs(t - s)) for s in (36.26, 38.74)),
        )
    if t < 35.83:
        return
    f = dolly(35.82, 36.94, t)
    px = 1296 + 933 * (1 - f) - 2481 * leave
    py = 547 + 33 * sin(1.71 * t) + 196 * (1 - f) - 333 * leave
    z = 0.923 + 0.034 * cos(t * 1.87)
    p = Pose(
        px,
        py,
        z,
        (
            -0.042 + 0.059 * cos(t * 2),
            -0.22 + 0.085 * sin(t * 2.44) - 0.46 * (1 - f),
            0.026 * cos(t * 1.81),
        ),
    )
    with panel(
        g, p, 1040, 879, alpha=f, lip=6, radius=48, gloss=0.29, shine=1.2 * (t - 36.53)
    ) as u:
        u.text("星图工作群", 68, 83, 54, WHITE, 700)
        u.text("按顺序回复", 976, 84, 33, VIOLET, 600, align=1)
        u.bar(0, 161, 1040, 161)
        u.box(118, 211, 858, 175, 32, "33314c")
        u.text("@代码审查   @项目简报", 167, 263, 44, "d6bcff", 600)
        u.text("复核改动，写一份简报。", 168, 333, 46, WHITE, 500)
        for i, name in enumerate(("代码审查", "项目简报")):
            start = 36.89 + 0.838 * i
            animation = spring((t - start) / 0.48)
            by = 490 + i * 183 + 89 * (1 - animation)
            if animation <= 0:
                continue
            peel(
                g,
                u.x + 109,
                u.y + by + 18,
                58 * animation,
                style=(1, 0)[i],
                dye=("9386f7", "ff7b04")[i],
                tilt=0.045 * cos(4 * t),
                look=(0.051, -0.049),
                smile=0.87,
                blink=S(0.093, 0.033, abs(t - 38.13 - i * 0.66)),
            )
            u.text(name, 224, by - 2, 35, (VIOLET, AMBER)[i], 600, a=animation)
            u.typed(
                ("3 项测试全部通过。", "编号已补齐，空表保留列名。")[i],
                221,
                by + 69,
                47,
                (t - start - 0.198) / 0.67,
                WHITE,
                600,
            )
            b = S(start + 0.73, start + 0.98, t)
            u.check(917, by, 16, MINT, b)
