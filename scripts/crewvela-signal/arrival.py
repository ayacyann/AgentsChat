"""Exterior tracking shot and the nine-agent orrery."""

from math import cos, pi, sin

import light
import orbit
import station
from cast import NAMES, roster_label
from glass import AMBER, heading, number_plate, stamp
from stage import CARD, SANS, WHITE, S, dolly, mix, path

MEDAL = """
uniform sampler2D sign;
uniform float turntable,progress,finish,force;
uniform vec3 accent;
in vec2 uv;
in vec2 coord;
out vec4 frag;
float band(float d,float c,float r){
    float aa=max(.001,fwidth(d)*.63);
    return 1.-smoothstep(r-aa,r+aa,abs(d-c));
}
void main(){
    vec2 p=coord*1.18;
    float l=length(p);
    float a=atan(p.y,p.x);
    vec3 base=vec3(.037,.052,.086);
    float edge=1.-smoothstep(.992,1.012,l);
    float upper=pow(sat(.5+.5*cos(a+2.04-turntable*.21)),6.);
    float lower=sat(.45+.55*cos(a-.79+turntable*.41));
    float g=sin(56.*a+turntable);
    vec3 steel=vec3(.21,.264,.31)*(.46+.34*g*.15+upper*2.46+lower);
    float disk=smoothstep(.78,.792,l);
    vec3 c=base*(.71+.58*upper)+accent*(.047+.15*force)*l;
    c+=vec3(.075,.092,.131)*bell((p+vec2(.24,.58))*2.12);
    c=mix(c,steel*.59,disk);
    c+=steel*(band(l,.803,.01)+band(l,.985,.009));
    c*=1.-.67*band(l,.853,.034);
    float f=fract((a-turntable*.113)/6.283185+1.);
    float ticks=step(.67,fract(f*56.));
    c+=band(l,.92,.03)*ticks*(.14+.51*upper)*steel;
    float activation=1.-smoothstep(progress-.004,progress+.004,f);
    c+=accent*(band(l,.866,.022)+.11*exp(-sq((l-.866)*12.)))*activation*(1.5+force);
    c+=vec3(.46,.57,.61)*band(l,.758,.009)*upper;
    c+=vec3(.85,.92,1.)*exp(-sq((p.x+p.y*.56-finish)*12.))*.119;
    vec4 v=texture(sign,p*.82+.5);
    c=c*(1.-v.a)+v.rgb;
    c+=accent*force*exp(-sq((l-.858)*5.))*.17;
    frag=vec4(c*edge,edge);
}
"""
ORBITS = """
in vec2 uv;
out vec4 frag;
uniform float flow,alpha;
void main(){
    vec2 p=uv*vec2(1920,1080)-vec2(1070,650);
    vec3 val=vec3(0.);
    for(int i=0;i<4;i++){
        vec2 q=turn(.19*float(i)-.24+flow*.047)*p;
        q.y*=1.76;
        float theta=atan(q.y,q.x);
        float dist=length(q)-float(i)*147.-508.;
        float streak=pow(sat(.5+.5*sin(theta*2.+flow+float(i))),15.);
        float energy=exp(-sq(dist*.68));
        val+=mix(vec3(.111,.23,.366),vec3(1.42,.41,.089),streak)*(.26*energy+.76*streak*exp(-sq(dist/1.42)));
    }
    frag=vec4(val*alpha,0.);
}
"""


def setup(g):
    g.add("medal", MEDAL, CARD)
    g.add("tracks", ORBITS)


def dawn(g, t):
    surge = dolly(3.16, 4.32, t)
    away = dolly(3.52, 4.81, t)
    # Set the initial point of view very close to the rotating rim.
    lift = path(t, (0, 0), (0.57, 0.59), (1.57, 0.97), (3.12, 1.08), (4.12, 1.23))
    cx = path(t, (0, 1266), (1.36, 1731), (3.33, 1698), (4.25, 935), (7.55, 991))
    cy = path(
        t,
        (0, 2059),
        (1.34, 1879),
        (3.36, 1921),
        (4.06, 2293),
        (4.91, 2980),
        (7.55, 3227),
    )
    radius = path(
        t,
        (0, 1540),
        (1.36, 1450),
        (3.21, 1553),
        (4.26, 2135),
        (5.12, 1983),
        (7.55, 1894),
    )
    sx = path(
        t,
        (0, 1308),
        (1.37, 1194),
        (3.18, 1239),
        (4.04, 978),
        (5.13, 1296),
        (7.51, 1469),
    )
    solar = path(
        t,
        (0, -65),
        (0.68, -9),
        (0.98, 19),
        (3.28, 8),
        (3.96, 47),
        (4.56, -404),
        (7.5, -616),
    )
    glow = path(t, (0, 0.38), (1.14, 1.12), (3.34, 0.78), (3.98, 3.65), (4.57, 0.06))
    g.bloom = 0.762 + 0.365 * surge - 0.44 * away
    g.flare = 1.35 * glow
    orbit.exterior(
        g,
        t,
        (cx, cy),
        radius,
        sx,
        solar,
        0.058 * t,
        0.047 * t,
        glow,
        0.41 - 0.21 * away,
        0.59,
        0.08 * lift,
    )
    if t < 4.52:
        x = path(t, (0, 973), (0.75, 1386), (1.72, 1493), (3.19, 1466), (4.24, 967))
        y = path(t, (0, 450), (1.23, 516), (3.16, 564), (4.12, 538))
        r = path(
            t,
            (0, 1215),
            (0.64, 590),
            (1.5, 428),
            (2.86, 438),
            (3.38, 489),
            (3.89, 1023),
            (4.38, 2582),
        )
        yaw = path(
            t, (0, 1.273), (0.78, 0.906), (1.66, 0.759), (3.28, 0.606), (4.08, 0.065)
        )
        station.halo(
            g,
            x,
            y,
            r,
            (yaw, -0.32 + 0.135 * surge, 0.11),
            spin=0.066 * t + surge * 0.19,
            key=(-0.414, -0.243, 0.86),
            intensity=0.3 * surge,
        )
        sy = cy - max(0.0, radius**2 - (sx - cx) ** 2) ** 0.5 - solar
        light.gleam(g, sx, sy, glow * S(-21, 18, solar) * 0.51, 850, core=1.47)
        orbit.dust(g, 0.43 * t + 1.12 * surge, 0.27 + surge * 0.45, 0.62 + surge * 11.0)
        v = dolly(0.45, 1.34, t)
        leave = dolly(3.03, 3.82, t)
        x = 468 - 55 * (1 - v) - 1491 * leave
        size = 0.938 + 0.069 * v + 0.04 * sin(1.26 * t)
        stamp(
            g,
            "CrewVela",
            x,
            459 + 24 * (1 - v) - 81 * leave,
            168,
            v,
            shine=(t - 1.11) * 0.862,
            scale=size,
            tilt=(0.0, -0.14 * (1 - v), 0.0),
            reveal=S(0.36, 1.15, t),
        )
        u = dolly(1.02, 1.79, t)
        g.text(
            "多个 Agent，一个工作台。",
            x + 12,
            610 + 41 * (1 - u) - 74 * leave,
            47,
            WHITE,
            500,
            SANS,
            2.6,
            alpha=u,
            scale=size,
        )
        if t < 1.42:
            g.exposure = 0.68 + 0.32 * S(0, 0.76, t)
    if t > 6.4:
        light.room(g, angle=0.07, opacity=dolly(6.4, 7.43, t))
    if t > 3.78:
        orrery(g, t)


def orrery(g, t):
    enter = dolly(3.78, 4.86, t)
    exiting = dolly(6.39, 7.36, t)
    g.draw("tracks", flow=t * 0.93, alpha=enter * (1 - exiting))
    g.flare *= 0.54
    # Agent identities are also the nine labels printed on the virtual bezels.
    poses = []
    for i, name in enumerate(NAMES):
        u, v = i % 3 - 1, i // 3 - 1
        a = i * 2 * pi / 9 + (t - 3.73) * 0.62
        j = path(
            t, (3.78 + abs(v) * 0.046, 0), (4.94 + abs(u) * 0.029, 1.048), (5.29, 1.0)
        )
        y0 = 540 + v * 297
        x0 = 1254 + u * 394
        x = mix(960 + 640 * cos(a), x0, j) + 14 * sin(0.97 * t + v) - 64 * exiting
        y = mix(531 + 491 * sin(a), y0, j) + 16 * sin(0.91 * t + i)
        depth = mix(1.51 + 0.92 * sin(i + 0.68), 1.0, j)
        z = depth * (0.94 + 0.05 * cos(1.92 * t + 0.3 * i))
        selected = i in (3, 4)
        if selected and t >= 6.4:
            continue
        adjust = 0 if not selected else S(5.21 + 0.3 * (i - 3), 5.71 + 0.3 * (i - 3), t)
        x += exiting * (x - 1260) * 3.54
        y += exiting * (y - 518) * 4.44
        z *= 1 + exiting * 1.62
        poses.append((z, i, name, x, y, adjust, j))
    for z, i, name, x, y, adjust, j in sorted(poses):
        rise = S(3.8 + i * 0.026, 4.55 + i * 0.014, t)
        if rise < 0.001:
            continue
        scale = rise * z * (1 + adjust * 0.054)
        rad = 108 * scale
        color = (1.457, 0.425, 0.095) if i != 4 else (0.21, 0.59, 1.33)
        tex = number_plate(g, name)
        tex.use(0)
        g.draw(
            "medal",
            halfSize=(rad, rad),
            pos=(x, y - 14 * z),
            focal=970,
            tilt=(0.066 * cos(t + i), 0.131 * sin(t + i) + 1.43 * (1 - j), 0),
            turntable=t + 0.46 * i,
            progress=adjust,
            sign=0,
            force=adjust,
            finish=2.13 * sin(1.399 * t + i),
            accent=color,
        )
        label = roster_label(g, name)
        if label:
            p = 1 - dolly(6.42, 6.82, t)
            g.text(
                label,
                x,
                y + 123 * scale,
                38 if len(label) < 15 else 33,
                WHITE,
                500,
                SANS,
                -0.7,
                alpha=p * S(4.6, 4.93, t),
                scale=scale,
            )
        light.gleam(
            g,
            x + 66 * scale,
            y - 85 * scale,
            0.67 * (1.0 - abs(2 * adjust - 1.0)),
            264,
            dye=color,
            core=0.68,
        )
    size = 1 + 0.031 * sin(1.38 * t)
    x = 312 - 920 * exiting
    stamp(
        g,
        "9",
        x,
        423,
        397,
        alpha=enter,
        shine=(t - 4.71) * 1.1,
        scale=size,
        spacing=0.0,
        tilt=(0.04, -0.25 + 0.117 * sin(t), -0.022),
    )
    g.text(
        "种 Agent",
        x + 2,
        645 + 57 * (1 - enter),
        84,
        WHITE,
        700,
        SANS,
        -3,
        alpha=enter,
        scale=size,
    )
    heading(
        g,
        "自由组队",
        x,
        784,
        61,
        t - 4.73,
        tone=AMBER,
        step=0.061,
        gap=0.16,
        scale=size,
    )
    if t > 6.29:
        f = dolly(6.34, 7.34, t)
        data = light.curve(
            [
                (-570, 861, -290),
                (161, 739, 0),
                (772, 498, 91),
                (1400, 418, -73),
                (2360, 159, -311),
            ]
        )
        light.stream(
            g,
            data,
            width=257,
            count=825,
            start=dolly(6.61, 7.49, t),
            end=f,
            phase=t,
            strength=1.48,
            head=1.14,
            trail=0.71,
            spread=0.233,
        )
