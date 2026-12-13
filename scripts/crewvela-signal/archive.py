"""A rack of glass records presents a saved agreement and a handoff brief."""

from math import cos, sin

from glass import PURPLE, QUIET, Pose, heading, panel, pointer
from stage import CARD, INK, SANS, WHITE, S, dolly, sat

VELLUM = """
in vec2 coord;
uniform vec2 halfSize;
uniform float corner,shine,alpha,seed;
out vec4 frag;
float box(vec2 p,vec2 b,float r){
    vec2 q=abs(p)-b+r;
    return min(0.,max(q.x,q.y))+length(max(q,0.))-r;
}
void main(){
    vec2 p=coord*halfSize;
    float d=box(p,halfSize-vec2(2.),corner);
    float aa=max(.5,fwidth(d)*.62);
    if(d>aa)discard;
    vec2 ab=.5+.5*coord;
    float k=ab.x-.42*ab.y;
    float spec=exp(-sq((k-shine)*9.2));
    vec3 col=mix(vec3(.24,.332,.411),vec3(.719,.873,.991),.5+.5*cos(k*5.42+.4*t+seed));
    col+=vec3(.388,.62,.811)*spec+vec3(.348,.125,.023)*seed;
    col+=.21*exp(-sq((k+seed-.39)*4.3));
    float edge=exp(-sq((d+2.)/2.3));
    float rib=exp(-sq((d+6.)/1.7));
    float rim=.68*exp(min(0.,.092*d));
    float stripe=smoothstep(.14,.171,ab.y)*smoothstep(0.,.05,.84-ab.y);
    float led=(1.-smoothstep(.097,.106,abs(fract(ab.y*20.)-.15)))*stripe;
    float pct=hash(vec2(floor(ab.y*20.),seed));
    led*=step(.105,ab.x)*step(ab.x,.23+.66*pct);
    float a=.17+rim;
    col-=.347*led;
    col+=vec3(.17,.598,.936)*edge*1.13;
    col-=vec3(.39,.39,.38)*rib;
    col+=vec3(1.46,.6,.084)*max(0.,ab.x-.8)*edge;
    col+=edge*spec*1.89;
    a+=.054*led+.06*spec+.21*edge;
    a=min(a,1.)*alpha*(1.-smoothstep(-aa,aa,d));
    frag=vec4(col*a,a);
}
"""


def setup(g):
    g.add("sheet", VELLUM, CARD)


def pane(g, p, w, h, seed, strength, radius=37):
    if strength < 0.001:
        return
    g.draw(
        "sheet",
        pos=(p.x, p.y),
        halfSize=(0.5 * w * p.scale, 0.5 * h * p.scale),
        tilt=p.tilt,
        focal=p.focal,
        corner=radius * p.scale,
        alpha=sat(strength),
        shine=0.38 + 0.72 * cos(g.t * 1.9 + 0.6 * seed),
        seed=seed,
    )


def bank(g, t):
    appear = dolly(16.79, 17.79, t)
    change = dolly(18.77, 19.64, t)
    close = dolly(20.65, 21.67, t)
    # At the cut the sheets are nearly edge-on, then fan out and settle.
    for i in range(21, 0, -1):
        v = i / 21.0
        k = dolly(16.67 + 0.31 * v, 17.96 + 0.31 * v, t)
        q = dolly(20.39 + 0.23 * v, 21.38 + 0.23 * v, t)
        x = 1314 + 592 * v + 117 * sin(v * 2.32 + t * 0.721) + 1032 * (1 - k) - 1940 * q
        y = 521 - 193 * v + 318 * (1 - k) + 714 * q
        yaw = -0.21 - 0.73 * v - 0.67 * (1.0 - k) - 0.09 * sin(2 * t)
        p = Pose(
            x,
            y,
            0.935 - 0.45 * v + 0.039 * sin(0.87 * t + v),
            (-0.016 - 0.19 * v, yaw, -0.039 + v * 0.086),
        )
        pane(g, p, 944, 691, v, k * (1.0 - q) * 0.92)
    title = Pose(398 - 1217 * (1 - appear) - 1060 * close, 425)
    heading(
        g,
        "项目记忆",
        title.x,
        title.y,
        132,
        t - 17.46,
        tone="131b2a",
        weight=900,
        gap=-0.086,
        a=1 - S(20.62, 21.02, t),
    )
    a = 1.0 - S(18.92, 19.23, t)
    g.text(
        "新聊天也记得约定",
        title.x,
        604 + 57 * (1 - appear),
        53,
        QUIET,
        500,
        SANS,
        2,
        alpha=S(17.6, 17.98, t) * a,
    )
    g.text(
        "接手简报，带入草稿",
        title.x,
        604 + 53 * (1 - change),
        51,
        QUIET,
        500,
        SANS,
        1,
        alpha=S(19.21, 19.53, t) * (1.0 - S(20.57, 21.0, t)),
    )
    if t > 17.69:
        v = S(17.7, 18.31, t) * (1 - S(20.5, 20.92, t))
        g.box(title.x, 729, 334 * v, 6, 3, "7762ef", v)
    # The two records occupy separate planes. No letter cross-fade.
    if t > 18.46:
        x = 1284 + 266 * (1 - change) - 2162 * close
        y = 531 - 87 * (1 - change) + 12 * sin(t * 1.72) + 516 * close
        p = Pose(
            x,
            y,
            0.94 + 0.029 * sin(1.78 * t) - 0.15 * (1 - change),
            (
                0.09 - 0.15 * close,
                -0.17 - 0.47 * (1 - change) + 0.11 * sin(t * 2.63),
                -0.028 + 0.026 * cos(t * 1.83) - 0.41 * close,
            ),
        )
        with panel(
            g,
            p,
            998,
            689,
            day=0.95,
            radius=33,
            lip=5,
            alpha=S(18.56, 19.35, t),
            focus=8 * (1 - change),
            gloss=0.33,
        ) as u:
            u.text("接手项目", 61, 81, 58, INK, 700)
            u.text("星图计划", 922, 83, 34, QUIET, align=1)
            u.bar(62, 149, 939, 149)
            for j, (name, s) in enumerate(
                [
                    ("当前约定", "星表编号统一为三位"),
                    ("验证记录", "编号已补齐"),
                    ("下一步", "复核空表等边界情况"),
                ]
            ):
                b = move_step(t, 19.05 + 0.131 * j)
                row = 231 + 112 * j
                u.box(66, row - 24, 48, 48, 13, PURPLE, b)
                u.check(90, row, 17, WHITE, a=b)
                u.text(name, 145, row, 40, INK, 700)
                u.text(s, 375, row, 40, QUIET, 500)
            b = 1 - 0.056 * S(0.12, 0.014, abs(t - 20.45))
            u.box(763 - 155 * b, 583 - 48 * b, 310 * b, 96 * b, 21, PURPLE)
            u.text("带入草稿", 763, 583, 43, WHITE, 600, align=0.5)
        pointer(g, p, 998, 689, 787, 582, t - 20.43, 0.441)
    if t < 19.66:
        b = dolly(18.77, 19.62, t)
        x = 1281 + 1197 * (1 - appear) - 1038 * b
        y = 518 + 371 * (1 - appear) - 1236 * b + 23 * cos(2.34 * t)
        p = Pose(
            x,
            y,
            0.95 + 0.028 * sin(2.1 * t) + 0.19 * b,
            (
                -0.058 + 0.41 * b,
                -0.192 - 0.46 * (1 - appear) - 0.11 * cos(1.36 * t),
                -0.062 + 0.03 * cos(1.3 * t) - 0.41 * b,
            ),
        )
        with panel(
            g,
            p,
            1006,
            699,
            day=0.978,
            lip=6,
            shine=(t - 17.07) * 0.98 - 0.4,
            radius=40,
            alpha=appear * (1.0 - b),
            focus=(1 - appear) * 7 + 11 * b,
        ) as d:
            d.text("自动召回", 71, 95, 60, INK, 700)
            d.text("记忆已启用", 751, 94, 33, QUIET, 500, align=1)
            d.box(799, 61, 127, 68, 34, PURPLE)
            d.dot(892, 95, 26, WHITE)
            d.bar(69, 180, 940, 180)
            d.text("星图计划  /  项目约定", 75, 267, 36, PURPLE, 600)
            d.text("星表使用三位编号", 72, 370, 65, INK, 700)
            d.mono("001   002   003", 76, 464, 58, PURPLE, 600)
            d.bar(69, 548, 940, 548)
            d.text("来源", 75, 615, 36, QUIET)
            d.text("星表导出", 211, 615, 36, INK)
            d.text("查看来源", 921, 615, 36, PURPLE, 600, align=1)


def move_step(t, at):
    return S(at, at + 0.198, t)
