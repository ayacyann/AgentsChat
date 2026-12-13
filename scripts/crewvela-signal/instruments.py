"""The connector patch bay resolves to a mechanical scheduler and a bound group."""

from math import cos, sin

import cast
import light
from glass import AMBER, ICE, MINT, QUIET, SOFT, Pose, heading, panel, pointer, spring
from mascot import peel
from stage import CARD, INK, LATIN, SANS, WHITE, S, dolly, sat

DIAL = """
in vec2 coord;
uniform float clock,illumination,life,iris,show;
out vec4 frag;
const float TAU=6.2831853;
float ring(float d,float w){
    float aa=max(fwidth(d)*.55,.0001);
    return 1.-smoothstep(w-aa,w+aa,abs(d));
}
float zone(float a,float b,float r){
    return smoothstep(a-.002,a+.002,r)*(1.-smoothstep(b-.002,b+.002,r));
}
float disk(vec2 p,float r){return 1.-smoothstep(r-.001,r+.001,length(p));}
float teeth(float a,float count,float x){
    float k=abs(fract(a*count+.5)-.5);
    float aa=max(.001,fwidth(a)*count*.55);
    return 1.-smoothstep(x-aa,x+aa,k);
}
vec3 scroll(vec2 p,float r,float a,float bias){
    float shine=pow(sat(.5+.5*cos((a-bias)*12.57)),9.);
    float gold=pow(sat(.5+.5*sin(6.28*a+t*.5)),5.);
    vec3 nickel=vec3(.096,.155,.246);
    vec3 silver=vec3(.45,.533,.659);
    vec3 copper=vec3(.873,.433,.125);
    return mix(nickel,silver,shine)+copper*gold*.76;
}
void main(){
    vec2 p=coord*1.18;
    float r=length(p);
    if(r>1.047)discard;
    float a=atan(p.y,p.x)/TAU+.5;
    float u=a+t*.019+iris*.57;
    float v=a-t*.026-iris*.63;
    vec3 steel=scroll(p,r,a,.0023*t+.081);
    vec3 warm=vec3(1.74,.642,.12);
    vec3 cold=vec3(.238,.683,1.6);
    vec3 c=vec3(.026,.038,.054)+.041*steel;
    // Reinforced case with grooves and miniature exposed fasteners.
    float brushed=.87+.11*sin(928.*r)+.075*hash(floor(p*1600.));
    c+=steel*zone(.896,1.,r)*brushed;
    c-=steel*ring(r-.951,.011)*.82;
    c+=.64*steel*ring(r-.984,.003);
    c+=steel*ring(r-.903,.002)*.68;
    c+=vec3(.572,.764,.961)*ring(r-.998,.0019);
    vec2 hole=vec2(r-.949,(fract(a*16.+.5)-.5)*.374);
    c=mix(c,vec3(.041,.051,.079),disk(hole,.024));
    c+=steel*ring(length(hole)-.018,.0035);
    c+=.59*steel*disk(hole,.010);
    float glow=(.49+.39*sin(u*26.+t));
    c+=zone(.864,.893,r)*(steel*.11+warm*(.25+.61*glow)*teeth(u,22.,.414));
    c+=ring(r-.878,.002)*warm*.65;
    c+=zone(.816,.853,r)*steel*.92*teeth(v,80.,.364);
    c+=ring(r-.807,.003)*steel;
    c+=vec3(.576,.713,.833)*zone(.74,.785,r)*teeth(a,60.,.072);
    c+=vec3(.972,.941,.887)*zone(.692,.785,r)*teeth(a,12.,.022);
    c+=zone(.621,.673,r)*steel*.41;
    c+=zone(.635,.661,r)*cold*teeth(u,4.,.031);
    c+=ring(r-.612,.002)*(.26*cold+steel);
    vec2 q=turn(-t*.32-iris*2.)*p;
    float teethAngle=atan(q.y,q.x);
    float blade=fract((teethAngle+2.256*r)*12./TAU);
    c+=zone(.103,.59,r)*(.13+.43*smoothstep(.03,.93,blade))*steel*(1.-clock);
    c+=zone(.103,.59,r)*ring(blade-.017,.012)*cold*.53*(1.-clock);
    c+=warm*ring(r-.55,.005)*(1.-clock)*.33;
    c+=vec3(.61,.793,.91)*zone(.463,.508,r)*teeth(v,48.,.064)*(1.-clock);
    c+=vec3(.21,.42,.93)*exp(-r*4.27)*(1.-clock)*.23;
    c*=.47+.53*smoothstep(.24,.53,r);
    // Second indicator runs around the chapter ring; hours and minutes are
    // engraved by the overlaid digital readout.
    float h=fract(a-.415-.01667*t+.5)-.5;
    c+=warm*zone(.675,.818,r)*ring(h,.0024)*clock;
    c+=warm*exp(-sq((r-.766)*11.))*exp(-sq(h*121.))*clock;
    c+=vec3(.54,.823,1.21)*bell((p-vec2(-.437,-.313))/.56)*.095;
    c+=vec3(.097,.21,.28)*zone(.139,.59,r)*clock*(.23+.12*sin(a*6.));
    c+=.073*vec3(.42,.56,.74)*bell((p-vec2(.55,.66))/.421);
    float run=smoothstep(.739,.99,r);
    c+=warm*run*exp(-sq((abs(p.x)-.803)*8.))*illumination*.18;
    c*=life;
    float alpha=show*(1.-smoothstep(.994,1.002,r));
    frag=vec4(c*alpha,alpha);
}
"""


def setup(g):
    g.add("dial", DIAL, CARD)


def mechanism(g, p, r, switch, iris, a=1, brightness=1):
    if r < 1 or a < 0.001:
        return
    g.box(p.x + 7, p.y + 29, r * 1.93, r * 1.97, r, "03050c", 0.68 * a, 44, tilt=p.tilt)
    g.draw(
        "dial",
        pos=(p.x, p.y),
        tilt=p.tilt,
        focal=p.focal,
        halfSize=(r * 1.18, r * 1.18),
        clock=switch,
        illumination=0.43 + 0.2 * sin(g.t * 2.1),
        life=brightness,
        iris=iris,
        show=a,
    )


def connector(g, t):
    enter = dolly(39.77, 40.58, t)
    switch = dolly(42.43, 43.57, t)
    exit = dolly(45.97, 47.11, t)
    x = 962 + 438 * switch + 1726 * exit
    y = 557 + 19 * cos(t * 1.57) + 25 * exit
    r = enter * (269 + 68 * switch + 663 * exit + 9 * sin(2.21 * t))
    p = Pose(
        x,
        y,
        1,
        (
            -0.133 + 0.109 * sin(1.717 * t),
            0.53 * (1 - enter) - 0.213 * switch,
            0.168 * sin(t * 0.76) * (1.0 - switch) + 0.62 * exit,
        ),
    )
    g.bloom = 0.616
    for i in range(4):
        if switch >= 1:
            break
        sx = 2 * (i % 2) - 1
        sy = 2 * (i // 2) - 1
        u = dolly(39.69 + 0.081 * i, 40.78 + 0.071 * i, t)
        px = 960 + sx * (603 + 1199 * (1 - u) + 1423 * switch)
        py = (
            552
            + sy * 198
            + 21 * cos(t * 1.83 + i)
            + 108 * (1 - u) * sx
            + sy * 316 * switch
        )
        panelPose = Pose(
            px,
            py,
            0.966 + 0.041 * sin(t * 2.21 + i),
            (0.061, -sx * (0.179 + 0.673 * (1 - u)), sy * 0.041 - 0.142 * (1 - u)),
        )
        if u < 0.004:
            continue
        data = light.curve(
            [(x, y, 0), (x + sx * 197, y + sy * 133, 25), (px - sx * 184, py, 0)]
        )
        f = S(40.07 + 0.17 * i, 40.94 + 0.17 * i, t)
        light.stream(
            g,
            data,
            31,
            count=208,
            flow=7,
            end=f,
            strength=1.49 * (1.0 - switch),
            head=0.3,
            hue=(1.14, 0.419, 0.086) if i % 2 == 0 else (0.124, 0.376, 0.979),
            phase=t,
        )
        with panel(
            g,
            panelPose,
            563,
            243,
            radius=29,
            lip=3,
            thickness=16,
            alpha=u,
            focus=8 * (1 - u),
            accent=(0.228, 0.51, 0.939) if i % 2 else (1.06, 0.49, 0.21),
            gloss=0.22,
        ) as d:
            # A small illuminated status rail is shared by all four services.
            tone = ICE if i % 2 else AMBER
            d.box(51, 59, 6, 124, 3, tone, 0.28)
            d.box(51, 183 - 124 * f, 6, 124 * f, 3, tone, 0.97)
            caption = (cast.SERVICE_TYPES if g.public else cast.SERVICE_NAMES)[i]
            d.text(caption, 96, 83, 49, WHITE, 500)
            d.text(
                ("PR #28 已合并", "预览已就绪", "3 个可用画布", "查询开发文档")[i],
                96,
                166,
                37,
                MINT if i < 2 else SOFT,
                500,
                a=S(0.46, 0.99, f),
            )
    mechanism(g, p, r, switch, enter * 0.43 + switch * 0.54 + exit, enter)
    if switch < 1:
        heading(
            g,
            "连接器",
            x,
            y,
            93,
            t - 40.12,
            weight=700,
            a=enter * (1.0 - S(42.41, 42.89, t)),
            scale=1.0 + 0.024 * sin(t * 1.19),
            gap=-0.04,
        )
    if t < 42.36:
        return
    f = S(42.97, 43.39, t) * (1.0 - S(46.08, 46.71, t))
    g.text(
        "10:30",
        x - 12,
        y - 23,
        119,
        WHITE,
        700,
        LATIN,
        -5,
        alpha=f,
        scale=0.89 + 0.11 * switch,
    )
    g.text("每个工作日", x, y + 86, 40, AMBER, 500, SANS, 1.4, alpha=f)
    xx = 535 - 1302 * (1.0 - switch) - 1176 * exit
    heading(
        g,
        "定时巡检",
        xx,
        169 - 367 * exit,
        107,
        t - 42.77,
        a=switch,
        weight=700,
        gap=0.014,
    )
    w, h = 957, 641
    pose = Pose(
        xx,
        644 + 18 * sin(1.77 * t) - 117 * exit,
        0.972 + 0.024 * sin(2 * t),
        (0.047, 0.159 + 0.126 * (1 - switch), -0.022),
    )
    with panel(
        g, pose, w, h, alpha=switch, focus=7 * (1.0 - switch), radius=41, gloss=0.25
    ) as d:
        d.text("检查 PR 和 CI", 57, 89, 57, WHITE, 700)
        d.bar(54, 163, w - 54, 163, 2)
        for j, (label, msg) in enumerate(
            (
                ("执行者", "代码审查"),
                ("模式", "执行 · 有变化才反馈"),
                ("结果发到", "星图工作群"),
            )
        ):
            d.text(label, 58, 235 + 84 * j, 35, SOFT)
            d.text(msg, 324, 235 + 84 * j, 43, WHITE, 500)
        a = S(45.096, 45.35, t)
        b = 1.0 - 0.048 * S(0.129, 0, abs(t - 45.1))
        d.box(478 - 411 * b, 529 - 49 * b, 822 * b, 98 * b, 19, AMBER)
        d.box(478 - 411 * b, 529 - 49 * b, 822 * b, 98 * b, 19, MINT, a)
        d.text(
            "创建定时任务",
            479,
            529,
            44,
            INK,
            700,
            align=0.5,
            a=1.0 - S(45.09, 45.19, t),
        )
        d.text("定时任务已启用", 479, 529, 44, INK, 700, align=0.5, a=S(45.2, 45.41, t))
    pointer(g, pose, w, h, 557, 546, t - 45.10, 0.537)


def phone(g, t):
    f = dolly(45.93, 47.22, t)
    ask = spring((t - 46.88) / 0.57)
    reply = spring((t - 47.77) / 0.57)
    out = dolly(50.21, 51.33, t)
    x = 1347 + 1126 * (1.0 - f) + 919 * out
    y = 535 + 12 * sin(1.69 * t) - 72 * (1 - f) - 397 * out
    z = 0.925 - 0.043 * cos(1.35 * t) + 0.18 * out
    p = Pose(
        x,
        y,
        z,
        (
            -0.054 + 0.042 * sin(t * 1.93),
            0.82 * (1 - f) - 0.115 - 0.12 * cos(1.67 * t) + 0.62 * out,
            -0.38 * (1 - f) + 0.033 * sin(1.84 * t) + 0.21 * out,
        ),
    )
    with panel(
        g,
        p,
        638,
        983,
        day=0.98,
        lip=13,
        thickness=33,
        radius=91,
        alpha=f,
        gloss=0.74,
        shine=0.79 * (t - 48.25),
        halo=0.38,
    ) as d:
        d.box(237, 46, 162, 33, 18, "101116")
        d.lat("10:32", 71, 67, 23, INK, 600)
        d.box(513, 55, 46, 22, 6, "262833")
        d.box(516, 58, 39, 16, 5, "88d4a4")
        d.bar(82, 118, 67, 133, 4, INK)
        d.bar(67, 133, 82, 148, 4, INK)
        d.text("星图项目群", 319, 135, 34, INK, 700, align=0.5)
        for j in range(3):
            d.dot(529 + 15 * j, 136, 4, INK)
        d.bar(20, 184, 617, 184, 2, "d8dce7")
        if ask > 0:
            a = sat(ask * 2.0)
            yy = 215 + 72 * (1.0 - ask)
            d.box(119, yy, 472, 154, 31, "dce9ff", a)
            d.lat("@CrewVela", 155, yy + 46, 35, "1b5fca", 700, a=a)
            d.text("星表编号补齐了吗？", 155, yy + 106, 36, INK, 500, a=a)
        if reply > 0:
            a = sat(reply * 2.0)
            yy = 438 + 134 * (1.0 - reply)
            peel(
                g, d.x + 77, d.y + yy + 19, 37 * reply, smile=0.71, look=(0.092, -0.04)
            )
            d.lat("CrewVela", 143, yy + 10, 34, INK, 700, a=a)
            d.box(129, yy + 61, 460, 273, 25, "e7ebf2", a)
            d.box(156, yy + 97, 5, 36, 2, "7f91a7", a)
            d.text("星表编号补齐了吗？", 178, yy + 114, 29, QUIET, a=a)
            d.typed(
                "编号已统一为三位，", 159, yy + 198, 37, (t - 47.93) / 0.404, INK, 600
            )
            d.typed(
                "3 项测试全部通过。", 159, yy + 266, 37, (t - 48.29) / 0.435, INK, 600
            )
        d.box(47, 826, 544, 73, 32, "e7ebf2")
        d.text("发送消息", 82, 862, 28, "717884")
        d.lat("+", 516, 862, 39, "737987")
        d.box(209, 939, 220, 8, 4, "16161a")
    cx = 468 - 1213 * (1.0 - f) - 1211 * out
    heading(g, cast.channel(g), cx, 337, 112, t - 46.31, a=f, gap=-0.026)
    heading(g, "直接", cx - 171, 499, 126, t - 46.66, a=f, gap=-0.031)
    g.text("@", cx + 58, 492, 161, AMBER, 700, LATIN, alpha=f, scale=0.87 + 0.12 * f)
    heading(g, "它", cx + 241, 499, 126, t - 46.76, a=f)
    g.text(
        "绑定 Bot，回复可引用原消息",
        cx + 1,
        678,
        41,
        SOFT,
        500,
        SANS,
        1.0,
        alpha=S(47.21, 47.78, t),
    )
