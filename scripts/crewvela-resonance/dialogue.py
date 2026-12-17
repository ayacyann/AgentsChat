"""Two reads diverge, a side question returns and the team commits to a single strike."""

from math import cos, pi, sin

from letters import (
    CODE,
    GRAPE,
    HEAVY,
    INK,
    LAT,
    LIME,
    MAUVE,
    MINT,
    WHITE,
)
from symbols import agent, glyph
from timing import gauss, pop, rise, smooth, step, window
from widgets import (
    EDGE,
    FRESH,
    GRAPHITE,
    HAZE,
    LINE,
    MUTED,
    SUB,
    backdrop,
    card,
    cursor,
    screen,
    speaker,
    sub,
    tag,
    write,
)

SCREEN = "fcfcfb"
TEXT = "202026"
DIV = "e4e2e6"
SOFT = "f0eff2"


def tally(i, x, y, count, a, b, c):
    with i.at(x, y, a=a):
        for j in range(33):
            k = max(
                gauss(j - (5 + 9 * m), 1.88) * (1.0 + 0.163 * cos(b * 4.56 + j))
                for m in range(count)
            )
            i.box(j * 7.0, 0, 4.4, 4 + 53 * k, 2.1, c, 0.82 if k > 0.04 else 0.3)
        i.code("× " + str(count), 253, -3, 39, c, 700)


def composer(
    i,
    x,
    y,
    w,
    text="",
    mode="并行问答",
    a=1.0,
    members=(0, 1),
    status="权限",
):
    with i.at(x, y, a=a):
        card(i, 0, 0, w, 148, 25, WHITE, "d0ceda", 0.226)
        i.text(text or "发消息，@ 选择成员", 31, 44, 29, INK if text else MUTED, 510)
        glyph(i, "file", w - 386, 44, 35, MUTED)
        i.text("附件", w - 360, 44, 26, MUTED, 510)
        glyph(i, "mic", w - 245, 44, 35, MUTED)
        i.text("语音输入", w - 217, 44, 26, MUTED, 510)
        glyph(i, "new", 47, 106, 39, MUTED)
        for j, idx in enumerate(members):
            agent(i, idx, 117 + j * 42, 106, 47)
        i.text(str(len(members)) + " 位成员", 206, 106, 28, INK, 560)
        i.text(mode, 373, 106, 28, GRAPE, 660)
        i.text("模型与推理", w - 406, 106, 27, MUTED, 520)
        i.text(status, w - 217, 106, 27, MUTED, 520)
        i.disk(w - 56, 95, 35, GRAPE)
        glyph(i, "send", w - 56, 95, 39, WHITE)


def backtab(i, w=1630):
    i.rect(0, 0, w, 763, 34, SCREEN)
    i.rect(0, 0, w, 763, 34, "cbcad0", stroke=1.8)
    i.text("鼓机项目", 64, 58, 32, TEXT, 700)
    i.text("/", 225, 58, 31, MUTED)
    i.text("空格连击", 268, 58, 31, MUTED, 550)
    tag(i, w - 70, 58, "主 Agent   Codex      ", align=1, bg=SOFT, fg=INK, sz=27)
    i.line(w - 107, 54, w - 99, 62, 3, INK)
    i.line(w - 91, 54, w - 99, 62, 3, INK)
    i.line(1, 118, w - 1, 118, 2, DIV)


def qa(i, b, u):
    backtab(i)
    i.text("并行问答", 98, 195, 57, INK, 790)
    tag(i, 368, 197, "只读", sz=30, pad=22, r=14)
    i.rect(704, 161, 834, 106, 25, "eeebfa")
    a = rise(44.84, 45.68, b)
    with i.at(1388, 58, a=a):
        i.rect(-493 + 87 * (1.0 - a), -28, 210, 55, 12, SOFT)
        glyph(i, "file", -452 + 87 * (1.0 - a), 0, 38, GRAPE)
        i.code("keys.ts", -417 + 87 * (1.0 - a), 0, 28, INK)
    write(
        i,
        "再查一下，还会重复播放吗？",
        759,
        212,
        44.35,
        45.71,
        b,
        48,
        TEXT,
        weight=640,
        cursor=False,
    )
    for j, (name, answer, signal, c) in enumerate(
        [
            ("Claude Code", "轻按一次，只响一声。", 1, FRESH),
            ("Codex", "长按不放，还是会连响。", 3, "ce461f"),
        ]
    ):
        t = b - 47.0 - j
        alpha = rise(-0.23, 0.536, t)
        x = 138 + 29 * (1.0 - alpha)
        y = 348 + j * 147
        with i.at(x, y + 62 * (1 - alpha), a=alpha):
            agent(i, j, 0.0, 12, 86)
            i.text(name, 72, -21, 38, INK, 700, face=LAT, track=-0.024)
            if j == 1:
                v = step(50.12, 50.69, b) * (1 - step(52.0, 52.63, b))
                i.rect(60, 13, 188, 66, 10, "d3c5ff", v)
            i.text(answer, 68, 42, 45, TEXT, 600, cut=rise(-0.1, 1.12, t))
            tally(i, 986, 23, signal, step(0.18, 0.78, t), b, c)
    composer(i, 96, 592, 1442)
    cursor(i, b, 45.981, 1484, 680, 65, -116, 68, 0.64, 0.54, True)
    if 50.2 < b < 52.32:
        p = pop(50.35, 51.139, b)
        close = smooth(51.94, 52.32, b)
        with i.at(895, 434, s=p - 0.141 * close, a=p * (1.0 - close)):
            card(i, -170, -35, 755, 70, 19, INK, GRAPHITE, 0.44)
            glyph(i, "chat", -119, 0, 40, MAUVE)
            i.text("在侧聊中追问", -76, 0, 33, WHITE, 600)
            glyph(i, "git", 221, 0, 39, SUB)
            i.text("分支到新聊天", 259, 0, 33, WHITE, 520)
        cursor(i, b, 51.854, 925, 434, -596, 119, 65, 1.43, 0.32, True)


def parallel(g, b):
    i = g.ink
    backdrop(g)
    f = rise(43.64, 44.86, b)
    a = smooth(45.97, 49.86, b)
    with i.at(
        960.0,
        457.0 + 102.0 * (1 - f),
        s=0.81 + 0.147 * f + 0.079 * a,
        rx=0.34 * (1.0 - f),
        ry=-0.147 + 0.107 * a,
        rz=0.022 - 0.039 * a,
    ):
        i.cast(0.0, 0.0, 1630, 763, 36)
        with i.at(-815, -381.5):
            qa(i, b, 0.0)
    sub(i, b, 43.893, 51.792, "多 Agent 聊天", "同一个问题，让两位成员各自判断。")


def aside(g, b):
    i = g.ink
    backdrop(g)
    f = pop(52.0, 53.17, b)
    m = smooth(52.0, 52.82, b)
    with i.at(
        960.0 - 934 * m,
        457 + 3 * m,
        158 * m,
        s=1.036 - 0.053 * m,
        ry=-0.04 + 0.209 * m,
        rz=-0.017 + 0.046 * m,
    ):
        i.cast(0.0, 0.0, 1630, 763, 36)
        with i.at(-815, -381.5):
            qa(i, b, 1)
    w, h = 982, 743
    with i.at(2432 - 1052 * f, 466, ry=-0.52 * (1.0 - m) - 0.083, rz=-0.019, a=m):
        card(i, -w / 2, -h / 2, w, h, 33, WHITE, "d6d0ea", 0.91)
        with i.at(-w / 2, -h / 2):
            glyph(i, "chat", 83, 78, 65, GRAPE)
            i.text("侧聊", 148, 75, 48, INK, 740)
            i.text("来源 · 空格连击", 903, 76, 29, MUTED, 560, align=1)
            i.line(54, 143, 922, 143, 2, DIV)
            i.rect(53, 193, 8, 75, 4, MAUVE)
            i.text("长按不放，还是会连响。", 89, 229, 36, MUTED)
            i.rect(372, 322, 538, 104, 28, HAZE)
            i.text("长按是怎么触发的？", 417, 373, 44, TEXT, 600)
            speaker(i, 101, 513, 1, "Codex", sz=37, a=step(52.73, 53.21, b))
            i.text(
                "系统会反复发送按键事件。",
                151,
                594,
                46,
                INK,
                610,
                cut=rise(52.95, 53.88, b),
            )
            tag(
                i,
                142,
                682,
                "带回主聊",
                sz=34,
                fg=GRAPE,
                bg=HAZE,
                r=14,
                a=step(53.45, 54.0, b),
            )
            cursor(i, b, 55.0, 291, 675, 202, -96, 69, 0.87, 0.46, True)
    if b >= 55:
        k = smooth(55.0, 56.26, b)
        with i.at(
            1124 - 579 * k,
            741 + 15 * k - 214 * sin(k * pi),
            rz=0.064 * sin(k * pi),
            s=1.0 - 0.52 * k,
            a=window(b, 54.99, 56.3, 0.24),
        ):
            tag(
                i,
                0,
                0,
                "系统会反复发送按键事件。",
                sz=41,
                pad=42,
                fg=WHITE,
                bg=GRAPE,
                r=28,
                height=106,
                align=0.5,
            )
    sub(i, b, 52.0, 56.112, "侧聊", "单独追问，再带回主聊。")


def brief(i, b):
    w, h = 1007, 707
    card(i, 0, 0, w, h, 34, WHITE, EDGE, 1.0, thick=7)
    i.text("接手项目", 73, 83, 57, TEXT, 760)
    tag(i, 929, 83, "项目记忆已启用", align=1, bg="dff5ec", fg=FRESH, sz=29)
    i.line(70, 164, 934, 164, 2, DIV)
    for j, (title, body) in enumerate(
        [
            ("当前约定", "长按也只响一声。"),
            ("验证记录", "轻按一次，播放一次。"),
            ("下一步", "补上长按测试。"),
        ]
    ):
        a = rise(56.36 + 0.201 * j, 57.11 + 0.25 * j, b)
        y = 240 + j * 126
        glyph(i, ["bookmark", "list", "play"][j], 99, y, 46, GRAPE, a)
        i.text(title, 147, y, 34, MUTED, 600, a=a)
        i.text(body, 359 + 101 * (1 - a), y, 44, INK, 650, a=a)
        if j == 0:
            i.text("查看来源", 358, y + 58, 25, GRAPE, 580, a=a)
    i.line(70, 558, 934, 558, 2, DIV)
    tag(
        i,
        927,
        627,
        "带入草稿",
        align=1,
        fg=WHITE,
        bg=GRAPE,
        pad=44,
        height=80,
        sz=35,
        r=18,
    )
    cursor(i, b, 60.0, 794, 622, -273, -151, 71, 1.14, 0.45, True)


def memory(g, b):
    i = g.ink
    backdrop(g)
    f = pop(55.641, 57.31, b)
    away = smooth(60.41, 61.27, b)
    # The clipped reply becomes a physical page in the local brief.
    with i.at(138 - 704 * away, 203, rz=-0.018, a=1.0 - away):
        tag(i, 0, 0, "自动召回", sz=33, fg=GRAPE, bg="e7dfff", a=rise(55.84, 56.68, b))
        for j, words in enumerate(("换个 Agent，", "项目约定", "也能记得。")):
            i.text(
                words,
                0,
                150 + 118 * j,
                93,
                GRAPE if j == 1 else INK,
                790,
                track=-0.051,
                reveal=(b - 55.976 - j * 0.21, 0.061, 0.803, 83, -0.069),
            )
    with i.at(
        1305 + 677 * (1.0 - f) - 270 * away,
        470 + 145 * (1 - f) - 46 * away,
        s=0.92 + 0.048 * f + 0.382 * away,
        rx=0.36 * (1.0 - f),
        ry=-0.244 + 0.022 * (b - 56),
        rz=0.024 - 0.113 * away,
        a=f,
    ):
        for k in (2, 1):
            with i.at(0, 22 * k, rz=0.056 * k):
                card(
                    i,
                    -503,
                    -353,
                    1007,
                    707,
                    30,
                    "cab8fc" if k == 2 else "e9e4fb",
                    None,
                    0.36,
                )
        with i.at(-503, -353):
            brief(i, b)
    sub(i, b, 56.0, 60.419, "接手项目", "把项目简报带进新对话。")


def sequential(g, b):
    i = g.ink
    backdrop(g)
    enter = rise(60.437, 61.71, b)
    push = smooth(63.08, 66.677, b)
    w = 1586
    h = 751
    with (
        i.at(
            960,
            464 + 539 * (1 - enter) - 41 * push,
            s=1.005 + 0.088 * push,
            rx=0.33 * (1 - enter),
            ry=0.111 - 0.056 * push,
            rz=-0.024 + 0.033 * push,
        ),
        i.at(-w * 0.5, -h * 0.5),
    ):
        backtab(i, w)
        i.text("长按也只响一次。修好后，请复核。", 77, 212, 55, INK, 720, track=-0.041)
        for idx, (name, reply, detail) in enumerate(
            [
                ("Codex", "忽略重复按键。", "+ if (event.repeat) return"),
                ("Claude Code", "长按不会连发了。", "查看本轮改动"),
            ]
        ):
            age = b - (62 + idx * 1.86)
            a = rise(-0.167, 0.604, age)
            y = 350 + idx * 137
            with i.at(131, y + 51 * (1 - a), a=a):
                agent(i, 1 - idx, 0, 0, 97)
                i.text(name, 74, 0, 38, INK, 700, face=LAT, track=-0.031)
                i.text(reply, 356, 0, 42, TEXT, 590, cut=rise(0.0, 0.697, age))
                if not idx:
                    i.code(detail, 794, 0, 36, FRESH, 580, cut=rise(0.19, 1.11, age))
                else:
                    tag(
                        i,
                        832,
                        0,
                        detail,
                        fg=GRAPE,
                        bg=HAZE,
                        height=73,
                        sz=35,
                        r=18,
                        a=step(0.17, 0.67, age),
                    )
        composer(i, 90, 569, 1406, "", mode="按顺序回复", members=(1, 0), status="权限")
        cursor(i, b, 65.93, 1139, 486, -309, 201, 82, 1.0, 0.28, True)
    sub(i, b, 60.977, 66.18, "按顺序回复", "Codex 改，Claude Code 复核。")


def drumview(i, b):
    # A browser preview of the same beatbox. One event fires at the moving playhead.
    i.rect(0, 0, 649, 404, 23, "1a1921")
    i.text("BEATBOX", 45, 58, 47, WHITE, 760, face=HEAVY, track=-0.045)
    i.code("128 BPM", 593, 57, 28, LIME, 570, align=1)
    for j in range(12):
        a = (b * 4 - j) % 12
        h = 0.13 + 0.64 * gauss(a - 1, 1.06) + 0.21 * sin(j * 2.0 + b * 3.2) ** 2
        i.box(68 + j * 46.5, 186, 31, h * 172, 13, LIME if a < 1.87 else "a785fb")
    i.rect(47, 300, 224, 66, 14, WHITE)
    i.mid("SPACE", 157, 332, 24, INK, 670, face=CODE, track=0.171)
    i.text("1 次按键  /  1 声", 309, 335, 34, LIME, 620)


def review(g, b):
    i = g.ink
    backdrop(g, True)
    pull = smooth(66, 67.32, b)
    slide = smooth(68.4, 70.256, b)
    w = 1656
    h = 769
    with (
        i.at(
            995 - 47 * slide,
            461,
            s=1.045 - 0.05 * pull + 0.018 * slide,
            rx=-0.027 + 0.058 * slide,
            ry=-0.098 + 0.161 * slide,
            rz=0.018 - 0.032 * slide,
        ),
        i.at(-w / 2, -h / 2),
    ):
        screen(i, w, h)
        i.text("本轮改动", 67, 84, 52, WHITE, 690)
        glyph(i, "git", 413, 84, 41, MAUVE)
        i.code("fix/space", 452, 83, 34, MAUVE)
        i.text("工作树", 660, 82, 30, SUB, 530)
        i.line(868, 2, 868, h - 2, 2, LINE)
        i.line(0, 153, 866, 153, 2, LINE)
        i.code("src/keys.ts", 73, 231, 36, WHITE, 600)
        for j, s in enumerate(
            ("  event.preventDefault()", "+ if (event.repeat) return", "  play()")
        ):
            y = 327 + j * 72
            if j == 1:
                i.rect(51, y - 34, 769, 67, 8, "12332b")
            i.code(
                s,
                77,
                y,
                37,
                MINT if j == 1 else SUB,
                540,
                cut=rise(66.07 + j * 0.24, 66.79 + j * 0.26, b),
            )
        i.line(61, 543, 797, 543, 2, LINE)
        glyph(i, "terminal", 94, 630, 51, MAUVE)
        i.code("node --test", 142, 628, 36, WHITE, 600)
        a = pop(67.81, 68.643, b)
        with i.at(632, 629, s=0.79 + 0.21 * a, a=a):
            tag(
                i,
                0,
                0,
                "6 / 6  通过",
                align=0.5,
                sz=38,
                fg=MINT,
                bg="183a32",
                height=81,
            )
        i.text("测试回执", 74, 711, 27, SUB)
        i.text("退出码 0", 738, 710, 27, MINT, align=1, a=a)
        tools = [
            ("diff", "改动"),
            ("file", "文件"),
            ("globe", "浏览器"),
            ("terminal", "终端"),
            ("git", "Git"),
        ]
        focus = 1 if b < 69.95 else 4 if b < 70.96 else 2
        for j, (ic, s) in enumerate(tools):
            x = 973 + j * 142
            c = MAUVE if j == focus else "e0deeb"
            glyph(i, ic, x, 71, 52, c)
            i.mid(s, x, 129, 30, c, 610)
            if j == focus:
                i.box(x, 166, 106, 5, 2, c)
        i.line(869, 173, w, 173, 2, LINE)
        i.rect(921, 218, 681, 71, 17, "2b2933")
        if focus == 2:
            i.code("localhost:5173", 959, 254, 28, WHITE)
            with i.at(938, 317 + 119 * (1 - rise(70.91, 71.63, b)), s=1.0):
                drumview(i, b)
        else:
            i.code("src/keys.ts:4", 950, 254, 29, WHITE)
            i.code("Ctrl K", 1557, 254, 23, SUB, align=1)
            if focus == 1:
                i.code(" 3  event.preventDefault()", 935, 395, 33, SUB)
                i.rect(932, 428, 666, 67, 9, "3b3559")
                i.code(" 4  if (event.repeat) return", 934, 461, 33, MAUVE)
                i.code(" 5  play()", 935, 529, 33, SUB)
            else:
                glyph(i, "git", 991, 392, 51, MAUVE)
                i.code("fix/space", 1055, 391, 43, MAUVE)
                i.text("工作区改动", 956, 503, 37, WHITE)
                i.code("M   src/keys.ts", 956, 583, 38, MINT)
    sub(i, b, 65.903, 69.369, "本轮改动", "查差异，看测试回执。", False, 964)
    sub(i, b, 69.255, 73.008, "右侧栏", "文件、Git、终端和浏览器。", False, 964, 46)
