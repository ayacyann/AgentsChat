"""An orbital dolly through the work, resolving into the three-pane workbench."""

from math import cos, pi, sin

import archive
import cast
import catalogue
import crew
import instruments
import light
import orbit
import relay
import roundtable
import station
from glass import (
    GREY,
    ICE,
    MINT,
    SOFT,
    VIOLET,
    Pose,
    panel,
    stamp,
)
from stage import CARD, SANS, WHITE, S, dolly, path

GLASS = """
in vec2 uv;
in vec2 coord;
uniform sampler2D image;
uniform float fade,focus,shift;
out vec4 frag;
void main(){
    vec2 v=abs(coord*vec2(1.7778,1.))-vec2(1.695,.921);
    float d=min(max(v.x,v.y),0.)+length(max(v,0.))-.063;
    float aa=fwidth(d)*.86;
    float a=fade*(1.-smoothstep(-aa,aa,d));
    vec2 q=(uv-.5)*1.043+.5;
    vec3 col=textureLod(image,q,focus).rgb;
    float edge=exp(-sq((d+.019)/.014));
    float sweep=exp(-sq((coord.x-.37*coord.y+shift)*1.96));
    vec3 c=col*.861+vec3(.16,.206,.284)*(.136+.43*sweep);
    c+=vec3(.37,.558,.859)*edge*.63+vec3(1.14,.522,.214)*edge*sweep;
    frag=vec4(c*a,a);
}
"""


def setup(g):
    g.add("window", GLASS, CARD)
    g.library = []


def develop(g):
    """Render the program's own sets into small textures, without encoded stills."""
    if g.library:
        return
    saved = g.target
    times = (
        8.65,
        13.85,
        18.25,
        22.89,
        24.91,
        28.88,
        30.82,
        34.53,
        38.93,
        42.11,
        45.62,
        49.94,
    )
    for t in times:
        im = g.ctx.texture((800, 450), 4)
        im.repeat_x = im.repeat_y = False
        view = g.ctx.framebuffer([im])
        g.target = view
        g.start(t)
        light.room(g, 1.0 if 17 < t < 25 else 0, angle=0.21 * sin(t))
        if t < 10:
            relay.terminal(g, t)
        elif t < 16:
            relay.handover(g, t)
        elif t < 20:
            archive.bank(g, t)
        elif t < 25:
            roundtable.chat(g, t)
        elif t < 29:
            roundtable.diff(g, t)
        elif t < 32:
            catalogue.backdrop(g, t)
            catalogue.table(g, t)
        elif t < 35:
            catalogue.distribution(g, t)
        elif t < 39:
            crew.squad(g, t)
        elif t < 46:
            instruments.connector(g, t)
        else:
            instruments.phone(g, t)
        im.build_mipmaps()
        g.library.append(im)
        view.release()
    g.target = saved
    g.target.use()


def shelves(g, t):
    appear = S(50.46, 51.26, t) * (1.0 - dolly(54.96, 55.68, t))
    openup = dolly(51.33, 52.97, t)
    collapse = dolly(54.47, 55.7, t)
    if appear < 0.001:
        return
    seconds = t - 50.49
    packets = []
    for i in range(48):
        layer = i // 8
        j = i % 8
        a = (
            j * pi / 4
            + 0.38 * layer
            + 0.257 * seconds
            + 0.48 * openup
            + collapse * 0.531
        )
        z = (
            layer * 864.0
            + 1266.0
            - seconds * 1290.0
            + 3187.0 * openup
            + 5812 * collapse
        )
        if z < -1120:
            continue
        p = 1610.0 / (1610.0 + z)
        alpha = appear * S(-925, -197, z) * S(4835, 1892, z)
        if alpha < 0.002:
            continue
        rx = (1044.0 + 223 * openup) * (1.0 - 0.79 * collapse)
        ry = (758.0 + 113 * openup) * (1.0 - 0.79 * collapse)
        x = 960 + p * rx * cos(a)
        y = 540 + p * ry * sin(a)
        s = p * (315.0 - 16 * layer) * (1.0 - 0.24 * openup)
        if x + s < 0 or x - s > 1920 or y + 0.73 * s < 0 or y - 0.73 * s > 1080:
            continue
        tilt = (
            -0.32 * sin(a),
            0.596 * cos(a),
            0.12 * cos(a) + 0.105 * sin(seconds * 1.36),
        )
        focus = min(4.6, max(0.0, 0.79 + abs(z) * 0.00063 + 0.5 * collapse))
        packets.append((z, x, y, s, tilt, alpha, focus, i))
    for z, x, y, s, tilt, opacity, focus, i in sorted(packets, reverse=True):
        im = g.library[(i * 5 + i // 8) % len(g.library)]
        im.use(0)
        g.draw(
            "window",
            image=0,
            pos=(x, y),
            halfSize=(s, s * 9 / 16),
            tilt=tilt,
            focal=1550,
            fade=opacity,
            focus=focus,
            shift=1.8 * sin(i + 0.82 * t),
        )


def overview(g, t):
    arrive = dolly(51.41, 52.72, t)
    vanish = dolly(54.47, 55.75, t)
    scale = path(t, (51.41, 0.11), (52.69, 0.824), (54.31, 0.871), (55.71, 0.03))
    p = Pose(
        960 + 63 * (1 - arrive),
        592 + 134 * (1 - arrive) - 58 * vanish,
        scale,
        (
            -0.44 * (1 - arrive) + 0.057 * sin(t * 2),
            0.42 * (1 - arrive) + 0.036 * sin(t * 1.94),
            -0.116 * (1 - arrive) + 0.017 * cos(t),
        ),
    )
    a = S(51.59, 52.29, t) * (1.0 - S(54.92, 55.44, t))
    if a < 0.002:
        return
    intro = dolly(52.0, 52.62, t)
    g.text(
        "你的 AI 团队，就在桌面上。",
        982,
        114 - 332 * vanish + 46 * (1 - intro),
        76,
        WHITE,
        700,
        SANS,
        1.8,
        alpha=intro * (1 - S(54.38, 54.79, t)),
        scale=0.958 + 0.04 * intro,
    )
    with panel(
        g,
        p,
        1780,
        915,
        alpha=a,
        lip=5,
        radius=32,
        gloss=0.23,
        focus=7.1 * (1 - arrive) + 4.0 * vanish,
        shine=1.06 * (t - 53.33),
    ) as d:
        d.box(0, 0, 294, 915, 0, "141927")
        d.bar(294, 0, 294, 915)
        d.bar(0, 81, 1780, 81)
        for i in range(3):
            d.dot(34 + 14 * i, 42, 4, SOFT)
        d.box(129, 29, 36, 27, 6, SOFT)
        d.box(131, 31, 32, 23, 5, "111927")
        d.bar(140, 30, 140, 54, 2, SOFT)
        d.box(324, 17, 214, 49, 12, "363454")
        d.text("星图计划", 431, 41, 28, WHITE, 600, align=0.5)
        d.text("数据服务", 589, 42, 26, SOFT)
        d.lat("+", 763, 42, 37, GREY)
        d.bar(1612, 41, 1634, 41, 2, SOFT)
        d.box(1678, 32, 19, 17, 3, SOFT)
        d.box(1680, 34, 15, 13, 2, "101425")
        d.bar(1732, 34, 1748, 50, 2, SOFT)
        d.bar(1732, 50, 1748, 34, 2, SOFT)
        for y, txt in enumerate(("新建", "搜索", "自动化")):
            d.text(txt, 93, 147 + 68 * y, 29, WHITE)
        d.lat("+", 34, 147, 38, WHITE)
        d.dot(47, 212, 15, SOFT)
        d.dot(47, 212, 12, "141927")
        d.bar(58, 223, 67, 232, 3, SOFT)
        d.dot(48, 284, 15, SOFT)
        d.dot(48, 284, 12, "141927")
        d.bar(48, 276, 48, 284, 2, SOFT)
        d.bar(48, 284, 55, 286, 2, SOFT)
        d.text("项目", 41, 393, 25, GREY)
        d.box(39, 471, 31, 20, 4, SOFT)
        d.box(41, 473, 27, 16, 2, "141927")
        d.text("星图计划", 94, 479, 29, WHITE, 600)
        d.box(29, 527, 239, 56, 14, "353150")
        d.dot(56, 555, 6, VIOLET)
        for i, s in enumerate(("星表导出", "边界检查", "星图工作群")):
            d.text(s, 85, 556 + i * 63, 26, VIOLET if i == 0 else GREY)
        d.text("设置", 42, 854, 26, SOFT)
        d.box(566, 141, 617, 84, 24, "363252")
        d.text("调整星表导出，并验证。", 877, 181, 40, WHITE, 500, align=0.5)
        for i, agent in enumerate(("Codex", "Claude Code")):
            y = 318 + i * 207
            d.seat(agent, 405, y, 34)
            d.member(agent, 473, y, 42, WHITE)
            d.text(
                ("编号已补齐，空表保留列名。", "3 项回归测试通过。")[i],
                466,
                y + 73,
                44,
                WHITE if i == 0 else MINT,
                500,
            )
            if not i:
                d.text("查看本轮改动", 467, 449, 28, VIOLET)
                d.mono("+2", 720, 450, 28, MINT)
                d.mono("-1", 796, 450, 28, "ff9876")
            else:
                d.box(468, 639, 317, 58, 14, "1d3044")
                d.mono("stars.csv", 508, 667, 30, ICE)
            d.bar(1265, 81, 1265, 913)
        d.box(367, 744, 817, 122, 24, "1e2535")
        d.text("发消息，@ 选择成员", 409, 780, 26, GREY)
        d.lat("+", 411, 836, 33, WHITE)
        d.text("2 位成员", 482, 836, 24, SOFT)
        d.text("按顺序回复", 638, 836, 24, VIOLET)
        d.member("Codex", 986 if g.public else 1028, 836, 25, SOFT)
        d.dot(1138, 835, 20, VIOLET)
        for i, name in enumerate(("文件", "改动", "仓库" if g.public else "Git")):
            d.text(name, 1317 + 128 * i, 137, 29, WHITE if i == 0 else GREY, 600)
        d.box(1312, 177, 70, 4, 2, VIOLET)
        d.mono("stars.csv", 1314, 251, 34, ICE)
        d.box(1302, 319, 436, 338, 16, "192635")
        for i, (number, name) in enumerate(
            (
                ("编号", "星名"),
                *((f"{n:03}", s) for n, s in enumerate(cast.STAR_NAMES, 1)),
            )
        ):
            d.text(number, 1387, 361 + 86 * i, 32, SOFT, 500, align=0.5)
            d.text(name, 1602, 361 + 86 * i, 33, WHITE, 600, align=0.5)
            if i != 3:
                d.bar(1304, 402 + 86 * i, 1737, 402 + 86 * i, 1, "435069")
        d.bar(1476, 319, 1476, 656, 1, "435069")
        d.text("3 条记录", 1314, 736, 29, GREY)


def finale(g, t):
    v = dolly(50.06, 51.86, t)
    show = dolly(54.47, 56.68, t)
    g.bloom = 0.68 + 0.21 * sin(v * pi)
    g.flare = 0.45 + 0.27 * cos(t * 1.74)
    radius = path(
        t,
        (50.22, 2262),
        (51.3, 729),
        (53.18, 549),
        (54.4, 596),
        (55.42, 704),
        (56.44, 1058),
        (60, 1222),
    )
    yaw = path(
        t,
        (50, 0.374),
        (51.4, 0.18),
        (53.41, -0.135),
        (54.29, -0.15),
        (55.7, 0.482),
        (57.03, 0.286),
        (60, 0.162),
    )
    station.halo(
        g,
        960,
        536,
        radius,
        (yaw, 0.265 * cos(0.74 * t), 0.117),
        spin=-3.1 + t * 0.13 + 0.48 * show,
        key=(-0.37, -0.48, 1.11),
        intensity=0.12,
    )
    if t < 55.69:
        shelves(g, t)
    focus = dolly(51.84, 52.73, t) * (1.0 - dolly(54.29, 55.28, t))
    g.pull_focus(focus, energy=0.39, diameter=26)
    if 51.4 < t < 55.7:
        overview(g, t)
    if t > 54.68:
        seal(g, t)
    orbit.dust(
        g,
        0.21 * t + 1.37 * v + 0.72 * show,
        0.24 + 0.42 * sin(pi * show),
        0.69 + 13 * sin(v * pi) + 11.0 * sin(show * pi),
    )


def seal(g, t):
    hold = S(56.26, 59.98, t)
    u = dolly(55.48, 56.66, t)
    f = dolly(55.93, 56.96, t)
    x = 960.0
    y = 405 + 16 * hold
    scale = 0.64 + 0.328 * u + 0.056 * hold
    g.box(x, 499, 1259 * scale, 236, 115, "040918", 0.54 * f, 174)
    stamp(
        g,
        "CrewVela",
        x,
        y,
        235,
        u,
        shine=(t - 56.11) * 0.69,
        scale=scale,
        tilt=(-0.318 * (1.0 - u), 0.0, 0),
        spacing=-0.06,
    )
    g.text(
        "多个 Agent，一个工作台。",
        x + 24,
        596 + 47 * (1.0 - f) + 5 * hold,
        56,
        WHITE,
        500,
        SANS,
        3.0,
        alpha=f,
        scale=scale,
    )
    a = S(56.69, 57.44, t)
    g.text(
        "MIT   ·   已开源",
        x + 3,
        733 + 32 * (1.0 - a),
        43,
        "ffd6a0",
        600,
        SANS,
        5.3,
        alpha=a,
        scale=scale,
    )
    pulse = S(54.63, 55.52, t) * (1.0 - S(55.52, 56.53, t))
    light.gleam(g, x, 546, 3.17 * pulse, 937, (1.71, 0.612, 0.12), 2.34)
