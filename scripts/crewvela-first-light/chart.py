"""One continuous push from wide desktop to two reads, one change and its visible result."""

from math import cos, pi, sin

from engine import CARD, ICE, INK, Pose, S, dolly, mix, panel, pointer
from typecase import paper

ATLAS = """
in vec2 uv;
uniform sampler2D field;
uniform float amber;
out vec4 frag;
float n(vec2 p){return textureLod(field,p/1024.,0.).w-.5;}
float hills(vec2 x){
    float height=0.,k=.59;
    for(int i=0;i<7;i++){
        height+=k*n(x);
        x=mat2(1.76,-1.03,1.03,1.76)*x+vec2(41.31,2.39);
        k*=.529;
    }
    return height;
}
float coast(vec2 p,vec2 center,vec2 stretch){
    return length((p-center)/stretch)-1.;
}
float grid(vec2 p){
    vec2 s=abs(fract(p)-.5);
    return 1.-smoothstep(.002,.009,min(s.x,s.y));
}
vec2 course(float u){
    float y=.733-.5*u+.071*sin(u*5.7+.31)+.068*sin(13.*u-.5);
    return vec2(.133+.724*u,y);
}
void main(){
    vec2 p=uv+vec2(.009*cos(t*.82),.009*sin(t*.82));
    vec2 q=(p-.5)*vec2(1.1,1.);

    float d=min(coast(p,vec2(.096,.048),vec2(.41,.49)),coast(p,vec2(.777,.953),vec2(.414,.329)));
    d=min(d,coast(p,vec2(.956,.587),vec2(.11,.103)));
    d=min(d,coast(p,vec2(.29,.38),vec2(.13,.16)));
    float h=d*.52+.47*hills(p*10.72)+.12*hills(p*28.);
    vec3 c=mix(vec3(.033,.096,.148),vec3(.088,.276,.352),exp(-abs(h)*4.5));
    float iso=abs(fract(h*22.)-.5);
    float breadth=fwidth(h)*23.;
    float ring=(1.-smoothstep(.018,.024+breadth,iso))*sat(.17/(.001+breadth));
    c+=ring*vec3(.083,.194,.208);
    vec3 land=mix(vec3(.241,.457,.486),vec3(.134,.283,.359),sat(-h*4.));
    land+=vec3(.052,.099,.087)*ring+hills(p*37.)*.051;
    c=mix(c,land,smoothstep(.0,-.008,h));
    c+=vec3(.33,.41,.31)*exp(-abs(h)*270.);
    vec2 gp=p*vec2(8.8,8.);
    c+=vec3(.034,.074,.09)*grid(gp);
    vec2 axis=abs(fract(gp)-.5);
    c+=vec3(.186,.303,.307)*step(min(axis.x,axis.y),.009)*step(max(axis.x,axis.y),.063);

    float dist=5.,m=0.;
    for(int i=0;i<38;i++){
        float u=float(i)/38.;
        vec2 x1=course(u);
        vec2 x2=course(u+1./38.);
        vec2 b=x2-x1;
        float r=sat(dot(p-x1,b)/dot(b,b));
        float dst=length(p-x1-b*r);
        if(dst<dist){dist=dst;m=u+r/38.;}
    }
    float on=1.-smoothstep(amber-.045,amber+.013,m);
    c=mix(c,vec3(.086,.155,.219),smoothstep(.009,.006,dist));
    c+=vec3(.73,.21,.044)*exp(-dist*41.)*on;
    c=mix(c,vec3(1.48,.681,.104),smoothstep(.009,.006,dist)*on);
    if(amber>0.&&amber<1.02)c+=vec3(1.52,.86,.33)*exp(-length(p-course(amber))*23.);
    for(int i=0;i<2;i++){
        float dd=length(p-course(float(i)));
        float phase=fract(t*.73-float(i)*.28);
        c+=vec3(.42,.756,.789)*smoothstep(.0016,.0004,abs(dd-.09*phase))*(1.-phase);
        c=mix(c,vec3(.944,.899,.71),smoothstep(.021,.018,dd));
        c=mix(c,vec3(.079,.122,.214),smoothstep(.012,.01,dd));
    }
    vec2 z=abs(uv-.5)-.5+.039;
    float mask=1.-smoothstep(.038,.04,length(max(z,0.)));
    c*=1.-.35*pow(dot(q,q)*2.,2.);
    frag=vec4(c*mask,mask);
}
"""


def setup(g):
    g.add("atlas", ATLAS, CARD)


def map_view(d, x, y, w, h, light):
    g = d.g
    g.waves.use(3)
    g.draw(
        "atlas",
        pos=(x + d.x + w * 0.5, y + d.y + h * 0.5),
        halfSize=(w * 0.5, h * 0.5),
        tilt=(0, 0, 0),
        focal=1900.0,
        field=3,
        amber=light,
    )
    d.text("白沙港", x + w * 0.091, y + h * 0.901, 28, "f0f2ed", 600)
    d.text("灯塔湾", x + w * 0.902, y + h * 0.369, 28, "f0f2ed", 600, align=1)
    d.mono("N", x + 65, y + 49, 21, "e3eff5", 600, align=0.5)
    d.bar(x + 65, y + 71, x + 65, y + 113, 2, ICE)
    d.bar(x + 65, y + 71, x + 57, y + 98, 3, ICE)
    d.bar(x + 65, y + 71, x + 73, y + 98, 3, ICE)
    d.bar(x + w - 138, y + h - 49, x + w - 47, y + h - 49, 3, ICE)
    for xx in (x + w - 138, x + w - 47):
        d.bar(xx, y + h - 57, xx, y + h - 49, 3, ICE)
    d.mono("1 km", x + w - 92, y + h - 79, 20, ICE, align=0.5)


def mark(d, x, y, style, r=22, a=1):
    # Distinct signal flags, retained throughout the two turns.
    d.dot(x, y, r, "ff7e50" if not style else "a5a0ff", a)
    if style:
        for j in (-1, 1):
            d.bar(
                x + j * r * 0.55, y, x + j * r * 0.22, y - r * 0.33, r * 0.135, INK, a
            )
            d.bar(
                x + j * r * 0.55, y, x + j * r * 0.22, y + r * 0.33, r * 0.135, INK, a
            )
    else:
        for i in range(4):
            theta = pi * 0.25 * i
            dx, dy = cos(theta) * r * 0.56, sin(theta) * r * 0.56
            d.bar(x + dx, y + dy, x - dx, y - dy, r * 0.128, INK, a)


def sidebar(d):
    d.box(0, 0, 286, 902, 0, "111a26")
    d.bar(286, 0, 286, 902, 2, "2c3947")
    d.lat("CrewVela", 49, 65, 38, ICE, 700)
    d.bar(0, 125, 1820, 125, 2, "34404f")
    for i, word in enumerate(["新建", "搜索", "自动化"]):
        y = 194 + i * 71
        d.text(word, 107, y, 29, ICE)
        if i == 0:
            d.bar(53, y, 81, y, 3, ICE)
            d.bar(67, y - 14, 67, y + 14, 3, ICE)
        else:
            d.dot(66, y, 14, ICE)
            d.dot(66, y, 11, "111a26")
            if i == 1:
                d.bar(75, y + 10, 84, y + 19, 3, ICE)
            else:
                d.bar(66, y, 66, y - 8, 2.8, ICE)
                d.bar(66, y, 74, y + 3, 2.8, ICE)
    d.text("项目", 48, 445, 25, "8896ab")
    d.text("航海图", 52, 509, 30, ICE, 600)
    d.box(24, 556, 236, 64, 14, "303155")
    d.dot(57, 590, 6, "b6b5ff")
    d.text("夜间模式", 82, 589, 28, "d2d0ff", 600)
    d.text("设置", 53, 843, 24, "b5bcd4")
    d.text("航海图", 351, 64, 33, ICE, 600)
    d.text("/", 484, 64, 25, "7b8499")
    d.text("夜间模式", 522, 64, 33, "d4ddec")
    for j in range(3):
        d.dot(1690 + j * 18, 62, 4, "d5dbec")


def answer(d, t, name, reply, index):
    a = S(13.61 + 0.47 * index, 14.03 + 0.47 * index, t)
    if not a:
        return
    x, y = 391, 414 + 149 * index + 39 * (1 - a)
    mark(d, x, y, index, 24, a)
    d.lat(name, x + 43, y - 2, 36, "ffab82" if not index else "b4b0ff", a=a)
    d.text(
        reply,
        x + 42,
        y + 66,
        41,
        ICE,
        500,
        a=a,
        cut=S(13.89 + 0.47 * index, 14.62 + 0.47 * index, t),
    )


def solve(d, t):
    a = S(17.19, 17.56, t)
    mark(d, 390, 369, 1, 25, a)
    d.lat("Codex", 437, 369, 35, "c5bfff", a=a)
    d.text("修改夜间线色", 587, 369, 32, ICE, a=a)
    d.box(369, 416, 734, 189, 18, "0a111c", a)
    d.mono("route.ts", 400, 449, 26, "b2c6dd", a=a)
    d.mono("-  route = ink", 398, 507, 33, "fa9389", a=a)
    d.mono(
        "+  route = night ? amber : ink",
        398,
        562,
        33,
        "84f4c5",
        a=a,
        cut=S(17.92, 18.65, t),
    )
    b = S(18.92, 19.29, t)
    mark(d, 390, 688, 0, 25, b)
    d.lat("Claude Code", 437, 686, 35, "ffab82", a=b)
    d.text("复核通过", 683, 686, 32, ICE, a=b)
    d.check(865, 687, 19, "8af1ba", b)
    d.text("白天不变，夜间用琥珀色。", 436, 753, 41, ICE, a=b, cut=S(19.03, 19.76, t))


def cockpit(g, t):
    u = dolly(11.83, 12.86, t)
    push = dolly(12.98, 14.82, t)
    change = dolly(16.05, 17.21, t)
    dive = dolly(20.75, 22.19, t)
    pose = Pose(
        x=922 + 1520 * (1 - u) - 138 * push + 17 * change - 1845 * dive,
        y=543 + 57 * (1.0 - u) - 28 * push + 21 * change - 148 * dive,
        scale=1.04 - 0.164 * u + 0.247 * push + 0.035 * change + 2.364 * dive,
        tilt=(
            0.04 - 0.12 * (1 - u) + 0.12 * dive,
            0.53 * (1 - u) - 0.067 + 0.117 * change + 0.106 * dive,
            -0.032 + 0.059 * (1 - u) + 0.065 * change + 0.126 * dive,
        ),
        focal=2400,
    )
    w, h = 1820, 904
    with panel(
        g,
        pose,
        w,
        h,
        day=0,
        thickness=14,
        lip=5,
        radius=36,
        gloss=0.19,
        accent=(0.13, 0.46, 0.81),
        shine=(t - 13) * 0.63,
    ) as d:
        sidebar(d)
        c = S(16.45, 16.92, t)
        d.text("并行问答", 371, 205, 58, ICE, 700, a=1 - c)
        d.box(641, 174, 114, 63, 31, "1d4950", 1 - c)
        d.text("只读", 698, 204, 32, "97f1d8", 600, align=0.5, a=1 - c)
        d.text("按顺序回复", 371, 205, 57, ICE, 700, a=c)
        d.text(
            "为什么夜里看不清航线？",
            370,
            299,
            54,
            ICE,
            600,
            a=1 - c,
            cut=S(12.36, 13.3, t),
        )
        d.text("改好航线，再复核。", 370, 292, 46, ICE, 500, a=c)
        if t < 16.9:
            answer(d, t, "Claude Code", "航线和海面的颜色太接近。", 0)
            answer(d, t, "Codex", "日夜共用了同一种线色。", 1)
            d.box(351, 354, 785, 323, 0, "151c28", c)
        else:
            solve(d, t)
        d.box(362, 765, 739, 88, 23, "24283c", 1 - c)
        d.text("2 位成员", 397, 806, 29, ICE, 600, a=1 - c)
        d.text("并行问答", 615, 806, 30, "b7adff", 600, a=1 - c)
        d.bar(792, 802, 801, 812, 3, "b7adff", 1 - c)
        d.bar(810, 802, 801, 812, 3, "b7adff", 1 - c)
        d.dot(1044, 809, 30, "9b91ff", 1 - c)
        d.bar(1044, 797, 1044, 821, 3, INK, 1 - c)
        d.bar(1034, 807, 1044, 797, 3, INK, 1 - c)
        d.bar(1054, 807, 1044, 797, 3, INK, 1 - c)
        d.text("查看本轮改动", 435, 833, 28, "b9b3ff", 600, a=c)
        d.bar(1141, 125, 1141, 904, 2, "34404f")
        d.text("夜间航线", 1196, 205, 39, ICE, 600)
        d.text("预览", 1691, 205, 27, "abc5d5", 500, align=1)
        light = mix(-0.06, 1.08, dolly(18.39, 19.92, t))
        map_view(d, 1195, 276, 567, 548, light)
    pointer(g, pose, w, h, 732, 807, t - 16.43, wait=0.48)


def draw(g, t):
    paper(g, 1)
    cockpit(g, t)
    if t >= 21.69:
        g.pull_focus(S(21.69, 22, t), 0.87, 12.0)
