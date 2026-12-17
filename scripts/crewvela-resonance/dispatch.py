"""Follow the release through shared tasks, the automation dial and three IM bindings."""

from math import cos, sin

from letters import GRAPE, HEAVY, INK, LAT, MAUVE, MELON, MINT, WHITE, blend
from symbols import TOOLS, agent, glyph
from timing import TAU, pop, rise, smooth, step
from widgets import (
    BLUE,
    CORAL,
    EDGE,
    FRESH,
    HAZE,
    LINE,
    MUTED,
    SUB,
    TITLE,
    backdrop,
    card,
    cursor,
    screen,
    sub,
    tag,
    write,
)


def menu(i, b):
    i.text("Bot 功能", 53, 67, 42, WHITE, 710)
    i.line(2, 134, 416, 134, 2, LINE)
    for j, k in enumerate(TOOLS):
        y = 198 + 96 * j
        a = rise(87.49 + j * 0.083, 88.269 + j * 0.083, b)
        active = step(92.69, 93.26, b)
        sel = 1 - active if j == 5 else active if j == 4 else 0.0
        if sel > 0:
            i.rect(28, y - 39, 362, 78, 16, "41325d", sel)
        with i.at(76 - 49 * (1.0 - a), y, a=a):
            c = blend("d4d1db", "cec0ff", sel)
            glyph(i, k, 0, 0, 46, c)
            i.text(k, 53, 0, 35, c, 570)
            if j == 3:
                i.disk(263, 0, 18, CORAL)
                i.mid("1", 263, -2, 23, INK, 690)


def task_list(i, b):
    done1 = step(89.761, 90.21, b)
    live = step(91.454, 91.71, b)
    done2 = step(92.074, 92.46, b)
    i.text("共享任务", 65, 74, 52, WHITE, 700)
    tag(i, 1206, 74, "鼓机发布群", align=1, sz=28, bg="35313f", fg=MAUVE)
    i.line(1, 134, 1266, 134, 2, LINE)
    for x, k in ((155, "任务"), (635, "负责人"), (991, "状态")):
        i.text(k, x, 209, 32, SUB, 520)
    i.line(79, 321, 79, 505, 5, LINE)
    i.line(79, 321, 79, 321 + 176 * done1, 5, MINT, done1)
    for j, (title, owner) in enumerate(
        (("核对按键测试", "代码审查"), ("撰写发布说明", "项目简报"))
    ):
        y = 320 + 184 * j
        done = done1 if not j else done2
        i.disk(79, y, 34, blend("3a3545", MINT, done))
        i.mid(str(j + 1), 79, y, 31, WHITE, 680, a=1.0 - done)
        i.tick(79, y, 19, INK, done)
        i.text(title, 152, y - 7, 48, WHITE, 630)
        if j:
            i.text("前置任务 · 核对按键测试", 156, y + 66, 29, MAUVE)
        agent(i, j, 621, y - 5, 71)
        i.text(owner, 681, y - 5, 36, TITLE, 610)
        if not j:
            i.text("执行中", 993, y - 3, 38, MAUVE, 640, a=1 - done)
        else:
            i.text("等待前置", 968, y - 3, 38, "ffb287", 640, a=1.0 - done1)
            i.text("待开始", 993, y - 3, 38, SUB, 640, a=done1 * (1.0 - live))
            i.text("执行中", 993, y - 3, 38, MAUVE, 640, a=live * (1 - done))
        i.text("已完成", 993, y - 3, 38, MINT, 640, a=done)
    i.line(118, 409, 1189, 409, 2, LINE)
    i.line(61, 627, 1193, 627, 2, LINE)
    i.text("2 项任务", 75, 704, 31, SUB)
    tag(
        i,
        1193,
        705,
        "派发给负责人",
        align=1,
        sz=38,
        fg=INK,
        bg=blend("87838f", MAUVE, done1),
        pad=46,
        height=81,
        a=1 - live,
    )
    tag(
        i,
        1193,
        705,
        "查看执行明细",
        align=1,
        sz=38,
        fg=INK,
        bg=MINT,
        pad=46,
        height=81,
        a=done2,
    )
    for at in (91.5, 92.82):
        cursor(i, b, 999, 714, 98, -131, 76, 0.759, 0.423)


def receipt(i, b):
    # Member and artifact belong to the same execution.
    i.text("执行明细", 73, 75, 53, WHITE, 740)
    i.line(2, 134, 1247, 134, 2, LINE)
    agent(i, 1, 149, 271, 128)
    i.text("项目简报", 256, 233, 48, WHITE, 660)
    i.text("耗时  18 秒", 259, 304, 32, SUB)
    tag(i, 1139, 260, "已完成", align=1, sz=34, fg=MINT, bg="1b4137")
    grow = pop(93.029, 94.22, b)
    with i.at(
        618, 523 + 144 * (1 - grow), a=grow, s=0.8 + 0.2 * grow, rz=-0.023 * grow
    ):
        card(i, -551, -151, 1102, 302, 28, "f4f1eb", None, 0.73)
        glyph(i, "file", -464, -69, 63, GRAPE)
        i.code("CHANGELOG.md", -403, -72, 43, INK, 680)
        i.text("产物", 475, -69, 31, MUTED, 610, align=1)
        i.line(-481, -7, 482, -7, 2, "d4cfc7")
        i.text(
            "修复长按空格时的重复播放。",
            -476,
            67,
            44,
            INK,
            650,
            cut=rise(93.371, 94.427, b),
        )
    i.text("查看本轮证据", 1137, 716, 30, MAUVE, 610, align=1, a=step(93.84, 94.55, b))


def tasks(g, b):
    i = g.ink
    backdrop(g, True)
    intro = rise(87.53, 88.65, b)
    jig = smooth(89.19, 90.87, b)
    switch = smooth(92.68, 93.56, b)
    a = smooth(95.39, 96.18, b)
    with (
        i.at(
            960 + 1198 * (1 - intro) - 25 * jig - 1422 * a,
            459,
            s=0.957 + 0.053 * jig,
            ry=0.33 * (1 - intro) - 0.042 + 0.093 * jig,
            rz=-0.024 + 0.044 * switch - 0.149 * a,
        ),
        i.at(-842, -388),
    ):
        screen(i, 1684, 776)
        menu(i, b)
        i.line(417, 1, 417, 773, 2, LINE)
        with i.at(417, 0):
            if switch < 0.5:
                with i.at(0, -156 * switch, a=1.0 - 2.0 * switch):
                    task_list(i, b)
            else:
                with i.at(468 * (1.0 - switch), 0, a=2.0 * switch - 1.0):
                    receipt(i, b)
    sub(i, b, 87.69, 92.96, "共享任务", "前一项做完，再派给下一位。", False, 968)
    sub(i, b, 92.71, 95.79, "执行明细", "查耗时，拿产物。", False, 968)


def sundial(m, b):
    # A physical clock built out of the sixteen steps from the title.
    a = rise(98.97, 100.49, b)
    spin = 1.73 * (1.0 - a) + 0.055 * cos(b * 0.88)
    with m.at(0, 0.0, 0.0, ry=spin, rz=0.04):
        m.disk((0.0, 0.13, 0.0), 2.17, 0.26, "7860c6", 0.099, metal=0.36)
        m.disk((0.0, 0.311, 0.0), 2.11, 0.306, "ece6fb", 0.121)
        m.disk((0.0, 0.454, 0.0), 1.968, 0.179, "3b334e", 0.079)
        m.disk((0.0, 0.516, 0.0), 1.889, 0.107, "28223c", 0.04)
        for j in range(60):
            alpha = j * TAU / 60.0
            is_hour = j % 5 == 0
            with m.at(ry=-alpha):
                m.box(
                    (0, 0.585, -1.728),
                    (0.045 if is_hour else 0.023, 0.043, 0.185 if is_hour else 0.096),
                    0.011,
                    "bea2ff" if is_hour else "78708c",
                    glow=0.36 * is_hour,
                )
            if j % 15 == 0:
                m.label(
                    str(j // 5 or 12),
                    (sin(alpha) * 1.32, 0.576, -cos(alpha) * 1.32),
                    0.245 if j else 0.401,
                    WHITE,
                    face=HEAVY,
                )
        for k, angle in enumerate((1.571 + 1.613 * (1.0 - a), -TAU * (1.0 - a))):
            length = (0.983, 1.48)[k]
            with m.at(ry=angle):
                m.box(
                    (0, 0.631 + k * 0.053, -0.5 * length),
                    (0.129 if not k else 0.072, 0.063, length),
                    0.03,
                    MELON if not k else WHITE,
                    glow=0.336,
                )
        m.disk((0, 0.731, 0.0), 0.146, 0.119, MAUVE, 0.041)
        m.disk((0, 0.789, 0.0), 0.071, 0.054, MELON, 0.023)
    for k in range(2):
        with m.at((k * 2 - 1.0) * 2.134, 0.18, (-1.0 + k * 2) * 1.457, ry=-0.6):
            m.disk((0, 0, 0), 0.235, 0.256, GRAPE, 0.054)
            m.disk((0, 0.162, 0), 0.196, 0.152, MELON, 0.038)


def routines(m, b):
    m.start()
    g = m.g
    i = g.ink
    come = smooth(98.5, 100.24, b)
    if come > 0.001:
        m.camera(
            (0.716, 11.49, 4.17),
            (0.04, 0.0, 0.0),
            lens=3.69,
            offset=(-491 - 1532 * (1.0 - come), -41.0),
            blur=4.74,
        )
        m.floor(-0.007, "f7f4ed")
        sundial(m, b)
        m.finish()
    else:
        backdrop(g)
    intro = rise(95.687, 96.888, b)
    if come < 0.999:
        with i.at(188 - 994 * come, 341 + 132 * (1 - intro), a=intro):
            i.text(
                "连接器",
                0,
                0,
                117,
                INK,
                830,
                track=-0.06,
                reveal=(b - 95.79, 0.083, 0.62, 64, 0.065),
            )
            i.text("查文档，", 2, 161, 69, GRAPE, 700)
            i.text("也能看部署。", 2, 262, 69, GRAPE, 700)
        for j, (head, item, ic) in enumerate(
            [
                ("Context7", "查开发文档", "file"),
                ("Vercel", "看部署状态", "globe"),
                ("飞书", "读项目日程", "calendar"),
            ]
        ):
            a = pop(95.686 + j * 0.282, 96.826 + j * 0.282, b)
            yy = 222 + j * 236 - 1354 * come
            with i.at(
                1289 + 814 * (1 - a),
                yy,
                rz=-0.034 + j * 0.025 + 0.2 * (1.0 - a),
                s=0.91 + 0.085 * a,
                a=a,
            ):
                card(i, -436, -94, 872, 188, 39, WHITE, EDGE, 0.71, thick=8.0)
                i.disk(-340, 0, 57, [MINT, INK, BLUE][j])
                glyph(i, ic, -340, 0, 64, WHITE if j == 1 else INK)
                i.text(head, -239, 0, 54, INK, 720, face=LAT, track=-0.028)
                i.text(item, 353, 0, 39, MUTED, 540, align=1)
        sub(i, b, 95.881, 99.39, "Bots", "13 种 CLI 连接器。")
    if come > 0.0001:
        exit = smooth(103.56, 104.23, b)
        with i.at(
            1353 + 928 * (1 - come) + 1197 * exit,
            436,
            s=0.92 + 0.074 * come,
            ry=-0.052,
            rz=0.018,
            a=come,
        ):
            card(i, -482, -338, 964, 676, 38, WHITE, EDGE, 0.568)
            glyph(i, "clock", -373, -232, 61, GRAPE)
            i.text("定时任务", -308, -231, 52, INK, 700)
            tag(i, 383, -231, "执行", align=1, fg=GRAPE, bg=HAZE, sz=33)
            i.line(-394, -153, 396, -153, 2, EDGE)
            i.text("工作日  09:00", -384, -57, 56, INK, 740)
            i.text("巡检 GitHub 的 PR 和 CI", -384, 64, 53, INK, 640, track=-0.038)
            on = step(102.0, 102.406, b)
            tag(
                i,
                383,
                226,
                "确认创建",
                align=1,
                fg=WHITE,
                bg=GRAPE,
                sz=39,
                height=93,
                pad=52,
                r=19,
                a=1.0 - on,
            )
            tag(
                i,
                383,
                226,
                "已创建",
                align=1,
                fg=WHITE,
                bg=FRESH,
                sz=39,
                height=93,
                pad=63,
                r=19,
                a=on,
            )
            cursor(i, b, 102.0, 257, 234, 79, -177, 81, 0.975, 0.49, True)
        sub(i, b, 99.39, 103.89, "自动化", "按时间或会话事件触发。")


def channel_icon(i, j, x, y, size):
    with i.at(x, y, s=size / 98.0):
        i.box(0, 0, 93, 93, 26, ["3775ea", "26a0e1", "6255f6"][j])
        glyph(i, ["chat", "sendplane", "bot"][j], 0, 0, 68, WHITE)


def phone(i, b):
    w, h = 643, 1144
    i.cast(0, 0, w, h, 84, lift=1.46)
    for x, y, d in ((-324, -258, 91), (-324, -126, 92), (324, -196, 158)):
        i.box(x, y, 12, d, 6, "74727e")
    for k, c in enumerate(["777482", "363441", "a6a4b2", "15121b"]):
        i.box(4 - k, 15 - k * 4, w + 12 - k * 4, h + 12 - k * 4, 81, c)
    i.box(0, 0, w - 27, h - 27, 72, "f8f7fc")
    i.box(0, -498, 164, 43, 22, "121219")
    i.disk(54, -498, 11, "363347")
    i.disk(55, -500, 5, "405694")
    i.code("09:01", -240, -496, 27, INK, 640)
    for j in range(4):
        i.rect(157 + j * 12, -491 - j * 5, 8, 9 + j * 5, 3, INK)
    i.box(237, -491, 43, 23, 6, "364136", stroke=3)
    i.rect(220, -499, 31, 16, 3, "16a064")
    i.text("飞书群", -247, -386, 42, INK, 750)
    i.text("鼓机项目组", -100, -384, 33, MUTED, 500)
    glyph(i, "dots", 254, -386, 43, MUTED)
    i.line(-306, -312, 306, -312, 2, EDGE)
    a = pop(106.156, 107.19, b)
    i.rect(-205 + 77 * (1 - a), -217, 466, 188, 37, "dfe7ff", a)
    i.text("@CrewVela", -154 + 77 * (1 - a), -163, 45, "2858d6", 680, a=a)
    write(
        i,
        "鼓机修好了吗？",
        -154 + 77 * (1 - a),
        -82,
        106.91,
        107.723,
        b,
        46,
        INK,
        weight=610,
        cursor=False,
    )
    u = pop(108.518, 109.449, b)
    agent(i, 1, -219, 100 + 35 * (1.0 - u), 97, a=u)
    i.text("项目简报", -145, 99, 33, MUTED, a=u)
    i.rect(-265, 186 + 67 * (1 - u), 522, 173, 29, WHITE, u)
    i.text("修好了。", -219, 234 + 67 * (1 - u), 45, INK, 680, a=u)
    i.text(
        "6 项测试全部通过。", -219, 308, 46, FRESH, 680, cut=rise(108.94, 109.831, b)
    )
    i.rect(-263, 421, 525, 80, 35, "eae9ef")
    glyph(i, "new", -209, 462, 40, MUTED)
    glyph(i, "mic", 198, 462, 42, MUTED)
    i.box(0, 529, 205, 10, 5, INK)


def chat(g, b):
    i = g.ink
    backdrop(g, True)
    enter = pop(103.664, 105.016, b)
    close = smooth(111.03, 112.11, b)
    i.disk(1400, 551, 456, GRAPE, 0.197 * enter, blur=374)
    with i.at(167 - 976 * close * close, 224, a=(1.0 - close) ** 2):
        i.text(
            "手机上，",
            0,
            0,
            117,
            WHITE,
            780,
            track=-0.046,
            reveal=(b - 103.84, 0.073, 0.686, 78, 0.11),
        )
        i.text(
            "也能问进度。",
            0,
            167,
            117,
            MAUVE,
            790,
            track=-0.046,
            reveal=(b - 104.18, 0.061, 0.654, 77, 0.143),
        )
        for j, app in enumerate(("飞书", "Telegram", "Discord")):
            a = pop(103.95 + 0.742 * j, 104.83 + 0.742 * j, b)
            with i.at(
                108 + j * 263, 402 + 57 * (1.0 - a), s=a, a=a, rz=0.34 * (1.0 - a)
            ):
                channel_icon(i, j, 0, 0, 134)
                i.mid(app, 0, 119, 39, WHITE, 630, face=LAT)
        u = rise(106.07, 106.938, b)
        tag(i, 6, 675, "IM 绑定", sz=31, fg=INK, bg=MAUVE, a=u)
        i.text("连接 Bot，桌面端保持运行。", 191, 672, 37, WHITE, 550, a=u)
    with i.at(
        1410 + 863 * (1.0 - enter) - 450 * close,
        535,
        s=0.75 + 0.096 * enter + 0.16 * close,
        ry=(-0.27 + 0.032 * (b - 104)) * (1 - close),
        rz=(0.103 - 0.021 * (b - 104)) * (1 - close),
        rx=-0.022,
    ):
        phone(i, b)
