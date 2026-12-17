"""Small, original pictograms for the cast and the demo UI."""

from letters import INK, PAPER, WHITE, Tile

NAMES = (
    "Claude Code",
    "Codex",
    "Kimi Code",
    "MiniMax Code",
    "Google Antigravity",
    "ZCode CLI",
    "OpenCode",
    "Pi",
    "DeepSeek Harness",
)
# Nine families overall. DeepSeek Harness has chat and Bot seats only.
HUES = (
    "ff7346",
    "9fd9ff",
    "9072ff",
    "ed608b",
    "70d4c6",
    "aa94fa",
    "ecf0ed",
    "f6da6a",
    "84abff",
)
ASSIGNS = (0, 1, 6, 2)
TOOLS = ("跨会话搜索", "任务模板", "Bot 日报", "漏跑核对", "执行明细", "共享任务")


def face(j):
    t = Tile(224, 224)
    d = t.circle
    r = t.rect
    p = t.path
    c = HUES[j]
    if j == 0:
        r(14, 27, 196, 170, 56, "2e273b")
        r(20, 31, 183, 151, 48, "4b424f")
        r(29, 43, 166, 131, 38, c)
        for x in (72, 152):
            d(x, 110, 31, INK, 1, 7)
            r(x - 6, 98, 12, 26, 6, INK)
        p([(103, 108), (120, 108)], INK, 7)
        p([(103, 136), (112, 149, 121, 136)], INK, 4.4)
        r(47, 172, 130, 30, 9, INK)
        for i in range(9):
            r(53 + 13 * i, 179, 9, 13, 2, c if i % 3 == 0 else PAPER)
    elif j == 1:
        d(163, 28, 11, "41c2ff")
        p([(158, 35), (149, 58)], INK, 7)
        r(28, 48, 169, 146, 29, "ddccb2")
        r(31, 43, 162, 141, 26, "fff4da")
        r(43, 56, 138, 100, 19, INK)
        for x in (82, 142):
            r(x - 9, 80, 18, 33, 8, "7bfaff")
        p([(99, 119), (111, 134, 125, 119)], "7bfaff", 6)
        d(164, 170, 5, "ff7c4e")
        r(40, 188, 52, 17, 8, INK)
        r(133, 188, 52, 17, 8, INK)
    elif j == 2:
        for x, s in ((83, -1), (143, 1)):
            p([(x, 93), (x + s * 24, 36)], "292042", 41)
            p([(x + 2, 75), (x + s * 20, 34)], "a590ff", 14)
        r(22, 72, 180, 121, 59, "292042")
        for x in (78, 146):
            r(x - 7, 110, 14, 28, 7, "ffe680")
        p([(103, 144), (112, 157, 122, 144)], "ffe680", 5)
        r(56, 184, 119, 19, 9, "814eee")
    elif j == 3:
        r(19, 23, 186, 182, 58, "591c39")
        for k, v in enumerate((27, 61, 99, 54, 90, 47, 23)):
            r(48 + 19 * k, 112 - v / 2, 13, v, 6, "ffdbeb")
    elif j == 4:
        p(
            [
                (50, 174),
                (37, 167, 42, 147),
                (91, 39),
                (97, 21, 125, 20, 133, 39),
                (189, 149),
                (196, 167, 176, 175),
            ],
            "174244",
        )
        p([(32, 144), (70, 188, 242, 90, 182, 75)], "fffbea", 12)
        for x in (96, 131):
            d(x, 102, 7, WHITE)
    elif j == 5:
        r(41, 11, 142, 132, 17, "281445")
        r(52, 24, 120, 92, 15, "6b33b3")
        for x in (91, 132):
            r(x - 7, 48, 14, 25, 5, "f9adff")
        p([(77, 90), (112, 116, 145, 90)], WHITE, 5)
        p(
            [(41, 129), (185, 129), (206, 179), (198, 198), (25, 198), (18, 179)],
            "49227d",
        )
        p([(63, 144), (63, 171)], "d1caff", 9)
        d(63, 144, 16, "ff5b94")
        for x in (134, 166):
            d(x, 164, 11, "ffbddf")
    elif j == 6:
        r(34, 17, 157, 190, 18, INK)
        r(60, 42, 104, 139, 9, "f8fbf9")
        r(75, 95, 74, 86, 4, "989ca4")
        for x in (95, 126):
            r(x - 5, 116, 10, 18, 5, INK)
    elif j == 7:
        p([(21, 66), (108, 19), (201, 68), (110, 114)], "f9f7e8")
        p([(21, 66), (110, 114), (110, 205), (21, 158)], "413745")
        p([(201, 68), (111, 114), (111, 205), (201, 158)], "886034")
        p([(59, 47), (149, 94), (149, 182)], INK, 21)
        d(54, 124, 9, WHITE)
    elif j == 8:
        t.circle(107, 123, 79, "274ec2")
        p(
            [
                (15, 106),
                (52, 161, 132, 67, 164, 107),
                (192, 110),
                (205, 121, 207, 130, 183, 138),
                (153, 195, 63, 217, 15, 106),
            ],
            "e2efff",
        )
        p(
            [(156, 94), (170, 59, 185, 54, 210, 58), (200, 79, 191, 92, 156, 94)],
            "2846a4",
        )
        d(80, 113, 8.5, "212454")
    return t


def icon(name):
    t = Tile(104, 104)

    def l(*v, w=6):
        t.path(list(zip(v[::2], v[1::2])), WHITE, w)

    def box(x, y, s, h, r=6, stroke=6):
        t.rect(x, y, s, h, r, WHITE, 1, stroke)

    def ring(x, y, r=8):
        t.circle(x, y, r, WHITE, 1, 6)

    if name in ("search", TOOLS[0]):
        ring(46, 45, 27)
        l(66, 66, 87, 87)
    elif name == "file" or name == TOOLS[4]:
        l(24, 14, 62, 14, 81, 34, 81, 89, 24, 89, 24, 14)
        l(60, 15, 60, 36, 80, 36)
        for y in (52, 67):
            l(39, y, 65, y)
    elif name == "folder":
        l(12, 24, 41, 24, 52, 35, 92, 35, 92, 82, 12, 82, 12, 24)
    elif name == "new":
        l(19, 52, 85, 52)
        l(52, 19, 52, 85)
    elif name == "play":
        t.path([(30, 15), (89, 52), (30, 89)], WHITE)
    elif name == "send":
        l(52, 85, 52, 19, 23, 49)
        l(52, 19, 81, 49)
    elif name == "bot":
        box(14, 28, 76, 56, 13)
        l(52, 26, 52, 12)
        l(36, 51, 36, 59)
        l(68, 51, 68, 59)
    elif name == "chat":
        t.path(
            [
                (19, 80),
                (24, 65),
                (2, 34, 24, 15, 51, 15),
                (73, 15, 91, 28, 91, 49),
                (91, 71, 68, 85, 41, 78),
                (19, 86),
                (19, 80),
            ],
            WHITE,
            6,
        )
        for x in (36, 53, 70):
            t.circle(x, 48, 4, WHITE)
    elif name == "globe":
        ring(52, 52, 37)
        l(15, 52, 89, 52)
        t.path([(52, 15), (31, 34, 31, 69, 52, 89), (73, 69, 73, 34, 52, 15)], WHITE, 5)
    elif name == "terminal":
        box(10, 20, 84, 64, 8)
        l(25, 40, 39, 53, 25, 66)
        l(51, 65, 75, 65)
    elif name == "switch":
        l(16, 32, 88, 32, 69, 13)
        l(88, 72, 16, 72, 35, 91)
    elif name == "git":
        ring(27, 21, 9)
        ring(27, 82, 9)
        ring(76, 21, 9)
        l(27, 30, 27, 71)
        t.path([(76, 30), (76, 62, 27, 47, 27, 74)], WHITE, 6)
    elif name == "merge":
        ring(27, 21, 9)
        ring(27, 82, 9)
        ring(77, 77, 9)
        l(27, 30, 27, 71)
        t.path([(77, 69), (77, 38, 27, 52, 27, 28)], WHITE, 6)
    elif name == "diff":
        box(14, 16, 76, 72, 8)
        l(31, 39, 73, 39)
        l(31, 66, 73, 66)
        l(52, 55, 52, 77)
    elif name == "clock" or name == TOOLS[3]:
        ring(52, 52, 36)
        l(52, 29, 52, 52, 69, 61)
    elif name == "bookmark" or name == TOOLS[1]:
        l(25, 87, 25, 15, 79, 15, 79, 87, 52, 67, 25, 87)
    elif name == "calendar" or name == TOOLS[2]:
        box(14, 22, 76, 64, 7)
        l(14, 43, 90, 43)
        l(34, 13, 34, 31)
        l(70, 13, 70, 31)
        for x in (35, 52, 69):
            t.circle(x, 62, 3.5, WHITE)
    elif name == "list" or name == TOOLS[5]:
        for y in (33, 70):
            l(11, y, 20, y + 9, 36, y - 11)
            l(51, y, 90, y)
    elif name == "dots":
        for x in (23, 52, 81):
            t.circle(x, 52, 6.5, WHITE)
    elif name == "code":
        l(30, 27, 9, 51, 30, 75)
        l(76, 27, 96, 51, 76, 75)
        l(60, 19, 44, 85)
    elif name == "pin":
        l(27, 19, 77, 19, 77, 34, 85, 52, 19, 52, 27, 34, 27, 19)
        l(52, 52, 52, 88)
    elif name == "audio":
        for j, v in enumerate([23, 43, 65, 39, 26]):
            l(20 + j * 16, 52 - v * 0.5, 20 + j * 16, 52 + v * 0.5, w=8)
    elif name == "mic":
        box(36, 11, 32, 49, 16)
        t.path([(23, 47), (24, 86, 80, 86, 81, 47)], WHITE, 6)
        l(52, 77, 52, 91)
    elif name == "loop":
        t.path([(84, 44), (75, 9, 21, 9, 18, 49), (12, 86, 68, 104, 84, 65)], WHITE, 6)
        l(63, 42, 84, 44, 86, 21)
    elif name == "pointer":
        pts = [(15, 10), (87, 59), (57, 61), (73, 86), (56, 95), (40, 68), (17, 88)]
        t.path(pts, INK, 8, closed=True)
        t.path(pts, WHITE)
    elif name == "sendplane":
        l(12, 46, 91, 15, 63, 89, 47, 60, 12, 46)
        l(47, 60, 91, 15)
    elif name == "spark":
        t.path(
            [
                (48, 8),
                (55, 41, 62, 45, 93, 51),
                (61, 58, 56, 60, 49, 96),
                (42, 63, 34, 58, 5, 54),
                (37, 44, 42, 40, 48, 8),
            ],
            WHITE,
        )
    else:
        raise KeyError(name)
    return t


def glyph(i, name, x, y, w, c=INK, a=1, angle=0):
    i.art(("icon", name), lambda: icon(name), x, y, w, w, c, a, angle)


def agent(i, j, x, y, size, a=1, angle=0):
    i.art(("player", j), lambda: face(j), x, y, size, size, WHITE, a, angle)
