"""From the pad bank to the four live terminals. A single message makes the round trip."""

from math import cos, pi, sin

from letters import CODE, INK, LAT, MAUVE, MINT, WHITE, ZH, blend
from symbols import ASSIGNS, HUES, NAMES, agent, glyph
from timing import TAU, gauss, mix, pop, pos, rise, sat, smooth, step, window
from widgets import (
    BLUE,
    CORAL,
    GRAPHITE,
    LINE,
    PUNCH,
    SUB,
    TITLE,
    arrow,
    backdrop,
    card,
    chrome,
    cursor,
    label,
    screen,
    sub,
    tag,
    write,
)

ROLES = ("功能实现", "代码审查", "更新说明", "回归测试")


def dock(i):
    for k, (ico, name) in enumerate(
        (("new", "新建"), ("search", "搜索"), ("clock", "自动化"))
    ):
        y = 142 + k * 59
        glyph(i, ico, 56, y, 35, SUB)
        i.text(name, 95, y, 28, TITLE, 560)
    tag(i, 195, 199, "Ctrl K", sz=17, fg=SUB, bg=GRAPHITE, pad=9, r=6, align=0.5)
    i.line(28, 315, 249, 315, 2, LINE)
    glyph(i, "folder", 53, 371, 35, MAUVE)
    i.text("鼓机项目", 86, 371, 29, TITLE, 650)
    for j, idx in enumerate(ASSIGNS):
        yy = 445 + j * 69
        if not j:
            i.rect(21, yy - 28, 240, 58, 12, "393345")
        agent(i, idx, 58, yy, 42)
        i.text(ROLES[j], 94, yy, 26, MAUVE if not j else SUB, 600)
    i.text("设置", 43, 748, 25, SUB)


def prompts(i, j, age):
    commands = (
        ("src/keys.ts", "空格只按了一次。", "捕获 2 次播放"),
        ("git diff", "已打开本轮改动", "等待审查请求"),
        ("docs/CHANGELOG.md", "整理发布说明", "等待验证结果"),
        ("node --test", "复现空格键连击", "测试未通过"),
    )
    line, action, output = commands[j]
    i.code(">", 29, 111, 29, MAUVE)
    write(
        i,
        line,
        64,
        111,
        0.031,
        0.587,
        age,
        28,
        TITLE,
        face=CODE,
        caret=TITLE,
        blink=False,
    )
    k = step(0.48, 0.785, age)
    i.text(action, 39, 177, 33, TITLE, 570, a=k)
    k = step(0.78, 1.16, age)
    i.disk(46, 246, 6, CORAL if j in (0, 3) else MINT, k)
    i.text(output, 72, 245, 30, CORAL if j in (0, 3) else MINT, 600, a=k, face=CODE)
    i.rect(37, 289, 14, 22, 2, WHITE, k * (0.63 + 0.37 * cos(age * TAU)))


def pane(i, b, j, age, w=688, h=321, turn=False):
    idx = ASSIGNS[j]
    a = pop(-0.6, 0.145, age)
    focus = window(age, 0.025, 0.85, 0.23) + step(23.6, 24.6, b) * (j < 2)
    if turn:
        from casting import flip_center, flip_progress

        k = flip_progress(b, j)
        if k < 0.5:
            return
        x, y = flip_center(j, k)
        x = (x - 954.0) / 0.952 + 891.0
        y = (y - 474.0) / 0.952 + 399.0
        lift = sin(k * pi)
        pose = i.at(
            x,
            y,
            53.0 * lift,
            rx=(1 - k) * pi,
            ry=(-1 + 2 * (j % 2)) * 0.051 * lift,
            rz=0.062 * lift,
            s=1.0 - 0.192 * lift + 0.039 * gauss(k - 0.917, 0.092),
        )
    else:
        pose = i.at(
            (j % 2) * 707 + 656,
            (j // 2) * 344 + 272 + 321 * (1.0 - a),
            180 * (1.0 - a),
            rx=-0.42 * (1.0 - a),
            ry=(-1 + 2 * (j % 2)) * 0.47 * (1.0 - a),
            rz=0.13 * (1.0 - a),
            s=0.88 + 0.12 * a,
            a=step(-0.57, -0.04, age),
        )
    with pose, i.at(-w / 2, -h / 2):
        card(i, 0, 0, w, h, 18, "09090c", blend(LINE, MAUVE, sat(focus)), 0.18)
        agent(i, idx, 43, 41, 53)
        i.text(ROLES[j], 87, 40, 28, TITLE, 690)
        i.text(NAMES[idx], 232, 40, 25, HUES[idx], 650, face=LAT)
        glyph(i, "switch", w - 107, 42, 39, MAUVE)
        glyph(i, "dots", w - 46, 41, 38, SUB)
        i.line(1, 76, w - 1, 76, 1.7, LINE)
        prompts(i, j, age)


def desktop(g, b, opening=False):
    i = g.ink
    release = smooth(20.548, 21.14, b) if opening else 1.0
    if not opening:
        backdrop(g)
    elif release > 0:
        g.board("fbfaf7", "ece9e1", 0.021, 0.011, opacity=release)
    end = smooth(24.074, 25.18, b)
    w, h = 1782, 798
    with (
        i.at(
            954.0 - 159 * end,
            474 + 181 * end,
            s=0.952 + 0.009 * max(0.0, b - 21.55) + 0.256 * end,
            ry=-0.049 * end,
            rz=-0.014 * end,
        ),
        i.at(-w * 0.5, -h * 0.5),
    ):
        with i.at(0, 0, a=release):
            screen(i, w, h)
            i.line(280, 80, 280, h - 3, 2, LINE)
            chrome(i, w, "鼓机开发", side=280)
            dock(i)
        for j in range(4):
            pane(i, b, j, b - (20.0 + j * 0.5), turn=True)
    sub(i, b, 20.927, 24.28, "多工作区", "四个终端，一屏开工。")


def node(i, x, y, r, c, a=1):
    i.disk(x, y, r * 3.6, c, 0.29 * a, blur=r * 1.86)
    i.disk(x, y, r, c, a)
    i.disk(x - 0.154 * r, y - 0.185 * r, r * 0.724, WHITE, a)
    i.disk(x - 0.268 * r, y - 0.268 * r, r * 0.31, WHITE, a)


def packet(i, b, t0, t1, path, ink, meaning):
    # Smooth arclength velocity. The head is followed by a tapered tail and orbiting sparks.
    u = smooth(t0, t1, b)
    a = window(b, t0 - 0.055, t1 + 0.83, 0.335)
    if a < 0.001:
        return
    x, y = path(u)
    for j in range(64):
        t = j / 64.0
        xx, yy = path(t)
        nx, ny = path((j + 1) / 64.0)
        fade = a * step(t - 0.033, t + 0.036, u)
        d = gauss(t - u, 0.212)
        if fade < 0.01:
            continue
        i.line(xx, yy, nx, ny, 9 + 12 * d, ink, fade * (0.087 + 0.146 * d), blur=9.0)
        i.line(xx, yy, nx, ny, 3.7 + 5 * d, ink, fade * (0.59 + 0.39 * d))
        i.line(xx, yy, nx, ny, 2.4, WHITE, fade * d)
    for j in range(23):
        f = ((b - t0) * 2.12 + j * 0.416) % 1
        xx, yy = path(max(0.0, u - 0.21 * f))
        ax = TAU * (j * 0.562 + 1.17 * f)
        i.disk(
            xx + f * 62 * cos(ax),
            yy + f * 77 * sin(ax),
            2.0 + j % 4,
            ink,
            (1.0 - f) * a,
        )
    h = sin(pi * u)
    node(i, x, y, 14 + 15 * h, ink, a)
    if meaning:
        with i.at(x, y - 89.0, s=0.76 + 0.24 * h, a=a * step(0.07, 0.37, h)):
            tag(
                i,
                0,
                0,
                meaning,
                sz=32,
                fg=INK,
                bg=ink,
                align=0.5,
                height=61,
                pad=25,
                r=26,
            )
    end = sat((b - t1) / 0.59)
    if 0.0 < end < 1.0:
        i.disk(x, y, 19.0 + 82 * end, ink, 1.0 - end, stroke=4.0)


def relay_pane(i, b, j):
    hot = window(b, 27.88, 33.71, 0.813)
    weight = hot if j else 1.0 - hot
    w, h = 849, 641
    with i.at(-w * 0.5, -h * 0.5):
        card(
            i, 0, 0, w, h, 30, "0d0d11", blend("474650", MAUVE, weight), 0.71, thick=11
        )
        agent(i, j, 76, 66, 81)
        i.text(ROLES[j], 139, 65, 37, TITLE, 660)
        i.text(NAMES[j], 336, 65, 36, HUES[j], 700, face=LAT, track=-0.035)
        glyph(i, "switch", w - 128, 65, 52, MAUVE)
        glyph(i, "dots", w - 61, 65, 47, SUB)
        i.line(1, 130, w - 1, 130, 2.0, LINE)
        if j == 0:
            i.code(">  src/keys.ts", 51, 208, 37, MAUVE)
            i.text("按一次空格，触发两次播放。", 55, 288, 43, TITLE, 550)
            i.line(54, 352, w - 56, 352, 2, LINE)
            i.code(">", 52, 421, 40, MAUVE)
            write(
                i,
                "发给 Codex，帮我查原因。",
                97,
                421,
                25.08,
                26.69,
                b,
                42,
                TITLE,
                blink=False,
            )
            a = step(27.07, 27.45, b)
            i.text("已发送", 59, 500, 32, SUB, 550, a=a)
            i.tick(194, 500, 14, MINT, a)
            i.text("收到审查意见", 58, 564, 36, MINT, 660, a=step(33.84, 34.28, b))
        else:
            u = step(29.77, 30.14, b)
            i.text("等待审查请求", 59, 212, 38, SUB, 540, a=1 - u)
            for j1 in range(3):
                i.disk(316 + j1 * 21, 211 + 6 * sin(b * 5 - j1), 4, SUB, 1 - u)
            i.text("来自 Claude Code 的会话消息", 56, 209, 36, PUNCH, 650, a=u)
            i.text("帮我查一下重复播放。", 56, 287, 44, TITLE, 530, a=u)
            u = step(30.49, 30.934, b)
            i.rect(51, 344, 733, 148, 15, "211e29", u)
            i.code("keydown", 88, 384, 37, MAUVE, a=u)
            i.code("+ click", 271, 384, 37, BLUE, a=step(30.87, 31.17, b))
            i.text(
                "按键和点击都触发了播放。",
                87,
                447,
                42,
                WHITE,
                620,
                a=step(31.03, 31.441, b),
            )
            tag(
                i,
                54,
                562,
                "已回复",
                sz=32,
                bg="13392e",
                fg=MINT,
                height=57,
                a=step(32.4, 32.9, b),
            )


def relay_camera(b):
    active = smooth(27.22, 29.83, b) - smooth(32.51, 34.51, b)
    start = smooth(24.92, 25.91, b)
    u = pos(
        b,
        (25, 1.019),
        (26.83, 1.216),
        (28.49, 0.942),
        (30.0, 1.163),
        (32.0, 1.213),
        (34.0, 0.994),
        (35, 1.009),
    )
    dx = (315.0 - 611 * active) * min(1.0, max(0.0, (u - 0.932) * 3.9)) - 69 * (
        1 - start
    )
    dy = 455 + 12 * sin(b * 0.9)
    return 960 + dx, dy, u, 0.023 * sin((b - 25) * 0.91), 0.063 - 0.117 * active, active


def relay(g, b):
    i = g.ink
    backdrop(g, True)
    cx, cy, scale, roll, yaw, active = relay_camera(b)
    with i.at(cx, cy, s=scale, rz=roll, ry=yaw):
        for j in range(2):
            z = -46.0 + (128.0 if j == 1 else -128.0) * (0.5 - active)
            with i.at(-461 + 922 * j, 0, z, ry=0.064 * (2 * j - 1)):
                relay_pane(i, b, j)
        packet(
            i,
            b,
            27.23,
            30.0,
            lambda u: (mix(-184, 134, u), mix(102.0, -108.0, u) - 237 * sin(pi * u)),
            MAUVE,
            "审查请求",
        )
        packet(
            i,
            b,
            32.42,
            34.0,
            lambda u: (mix(164.0, -192.0, u), mix(239.0, 246.0, u) + 121 * sin(pi * u)),
            MINT,
            "审查意见",
        )
    sub(i, b, 24.95, 29.91, "会话通信", "把问题直接发给另一个 Agent。", False, 958)
    sub(i, b, 29.88, 35.119, "会话通信", "审查意见原路返回。", False, 958)


def handover(g, b):
    i = g.ink
    backdrop(g, True)
    start = smooth(35.88, 36.91, b)
    flip = smooth(40.15, 41.79, b)
    focus = smooth(35.0, 35.77, b)
    end = smooth(43.37, 44.14, b)
    # Continue in the same projected camera space, including each pane's depth.
    # This matters on the shutter sample which straddles the cut at beat 35.
    cx, cy, scale, roll, yaw, _ = relay_camera(b)
    keep = 1.0 - focus
    with i.at(
        mix(cx, 960, focus),
        mix(cy, 457, focus),
        s=mix(scale, 1.0, focus),
        ry=yaw * keep,
        rz=roll * keep,
    ):
        with i.at(
            mix(461, 1393, focus),
            -2 * focus,
            18 * keep,
            ry=0.064 * keep,
            s=1 + 0.27 * focus,
            a=keep,
        ):
            relay_pane(i, b, 1)
        with i.at(
            mix(-461, -76, focus),
            19 * focus - 37 * start,
            -110 * keep,
            s=1 + focus * 0.338 - 0.51 * start,
            a=1.0 - 0.854 * start,
            ry=mix(-0.064, 0.083, focus),
            rz=0.029 * focus,
        ):
            relay_pane(i, b, 0)
            u = window(b, 35.27, 36.289, 0.33)
            i.box(297, -256, 77, 71, 17, MAUVE, u * 0.29)
            cursor(i, b, 36.0, 297, -249, -185, 151, 64)
            loc = i.loc(297, -255)
    sub(i, b, 29.88, 35.119, "会话通信", "审查意见原路返回。", False, 958)
    if not start:
        return
    first = pop(35.991, 37.35, b)
    xx = mix(loc[0], 960, start)
    yy = mix(loc[1], 460, start)
    bright = step(40.0, 40.27, b)
    for j in range(2):
        if j == 0 and flip >= 0.5 or j == 1 and flip < 0.5:
            continue
        angle = pi * flip if j == 0 else pi * (flip - 1.0)
        with i.at(
            xx,
            yy - 18 * end,
            z=454 * sin(pi * flip) - 121 * end,
            rx=0.17 * (1 - start),
            ry=angle - 0.045 + 0.071 * start,
            rz=0.021 * cos(b * 1.46),
            s=0.634 + 0.366 * first + 0.069 * end,
            a=start,
        ):
            # Behind the leading sheet, two documents physically close into a stack.
            for k in (2, 1):
                rot = (
                    (0.048 if k == 2 else -0.054)
                    * start
                    * sin(step(36.21, 40.91, b) * pi * 0.8)
                )
                with i.at(0, 14 * k, rz=rot):
                    card(
                        i,
                        -614,
                        -359,
                        1228,
                        718,
                        35,
                        "3a3844" if k == 1 else "575562",
                        None,
                        0.4,
                    )
            with i.at(-620, -360):
                card(i, 0, 0, 1240, 720, 34, "211f28", "504d5e", 0.4)
                if j == 0:
                    i.text("工作交接", 71, 86, 58, TITLE, 740)
                    tag(
                        i,
                        1163,
                        87,
                        "预览交接内容",
                        sz=31,
                        bg="38304e",
                        fg=MAUVE,
                        align=1,
                    )
                    i.line(65, 161, 1173, 161, 2, "454250")
                    label(i, "Claude Code", 134, 244, 0, 51)
                    arrow(i, 616, 244, MAUVE, r=44)
                    label(i, "Codex", 797, 244, 1, 51)
                    for j2, (head, detail) in enumerate(
                        (
                            ("工作目录", "/projects/beatbox"),
                            ("会话历史", "空格同时触发了按键和点击。"),
                            ("当前改动", "src/keys.ts"),
                        )
                    ):
                        a = rise(37.0 + j2 * 0.25, 37.75 + j2 * 0.25, b)
                        y = 357 + j2 * 79
                        i.text(head, 83, y, 34, SUB, a=a)
                        i.text(
                            detail,
                            336 + 58 * (1.0 - a),
                            y,
                            38,
                            WHITE,
                            580,
                            a=a,
                            face=CODE if j2 != 1 else ZH,
                        )
                    tag(
                        i,
                        1166,
                        633,
                        "确认交接",
                        sz=37,
                        fg=INK,
                        bg=blend(MAUVE, WHITE, bright),
                        height=83,
                        pad=54,
                        r=18,
                        align=1,
                    )
                    cursor(i, b, 40.0, 993, 638, 211, -157, 83, lead=1.29)
                else:
                    i.text("接手终端", 71, 86, 49, TITLE, 700)
                    tag(
                        i,
                        1162,
                        87,
                        "已提交到接手终端",
                        sz=30,
                        bg="17382e",
                        fg=MINT,
                        align=1,
                    )
                    i.line(65, 161, 1173, 161, 2, LINE)
                    agent(i, 1, 159, 324, 165)
                    i.text("Codex", 293, 282, 67, BLUE, 700, face=LAT)
                    i.text(
                        "已阻止空格触发默认点击。",
                        293,
                        378,
                        48,
                        TITLE,
                        620,
                        reveal=(b - 41.19, 0.035, 0.49, 37, 0.0),
                    )
                    i.code(
                        "event.preventDefault()",
                        293,
                        464,
                        38,
                        MINT,
                        a=step(41.85, 42.37, b),
                    )
                    i.rect(69, 565, 1100, 100, 21, "312c43")
                    glyph(i, "switch", 144, 614, 59, MAUVE)
                    i.text("预览新增进展并接回原会话", 217, 612, 38, MAUVE, 640)
                    arrow(i, 1097, 617, MAUVE)
    sub(i, b, 35.93, 40.527, "工作交接", "先看历史和改动，再确认换人。", False, 965)
    sub(i, b, 40.51, 44.237, "工作交接", "做完，还能接回原会话。", False, 965)
