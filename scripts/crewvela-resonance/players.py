"""The band. All parts are built from solid primitives, down to the screws and glints."""

from math import cos, pi, sin, sqrt

from timing import TAU, gauss, sat

RUBBER = "27252d"
CUSHION = "3c3945"
BLACKBERRY = "241c40"
DENIM = "4b40ce"
VIOLET = "7247fc"
TANGERINE = "ff7709"
TEAL = "50dfcf"
PUPIL = "34160c"
IVORY = "fff4d8"


def blink(t, when):
    return max((gauss(t - v, 0.096) for v in when), default=0.0)


def rebound(x, h=1, frequency=1.0):
    # Travel on three parabolic arcs, dissipate kinetic energy at each contact.
    phase = x * frequency
    for at, d, high in [(0, 0.82, 0.206), (0.82, 0.37, 0.043), (1.19, 0.19, 0.009)]:
        if at <= phase < at + d:
            u = (phase - at) / d
            return 4 * u * (1.0 - u) * h * high
    return 0.0


def leap(t, start, end, height):
    u = sat((t - start) / (end - start))
    return 4.0 * height * u * (1.0 - u)


def bounce(t, start=0.0):
    x = t - start
    return (
        -gauss(x, 0.124) * 0.18
        + gauss(x - 0.24, 0.165) * 0.108
        - gauss(x - 0.73, 0.115) * 0.047
    )


def emoji(
    m,
    r,
    base,
    *,
    blink=0.0,
    yaw=0.0,
    dy=0.0,
    squash=1.0,
    surprise=0.0,
    grin=0.0,
    wink=0.0,
):
    # Project each eye along the surface normal. Gaze rotates the entire facial rig.
    with m.at(
        0,
        base,
        0,
        s=r,
        ry=yaw,
        rx=-dy,
        stretch=(1.0 / sqrt(squash), squash, 1.0 / sqrt(squash)),
    ):
        m.orb((0, 0, 0), 1.0, TANGERINE, rough=0.86, finish=1)
        for s in (-1.0, 1.0):
            closed = max(blink, wink if s == 1 else 0.0)
            with m.at(ry=s * 0.303, rx=-0.009):
                m.orb(
                    (0, 0, 1.005),
                    (
                        0.093 + 0.006 * surprise,
                        max(0.006, 0.136 * (1.0 - closed * 0.94)),
                        0.034,
                    ),
                    PUPIL,
                    rough=0.3,
                )
                if closed < 0.97:
                    with m.at(0, 0, 1.0, stretch=(1, 1.0 - 0.94 * closed, 1)):
                        m.orb(
                            (-0.026, 0.052, 0.038),
                            (0.031, 0.037, 0.01),
                            IVORY,
                            rough=0.46,
                            glow=0.53,
                        )
                        m.orb(
                            (0.028, -0.026, 0.037),
                            (0.014, 0.015, 0.007),
                            IVORY,
                            glow=0.32,
                        )
                if closed > 0.28:
                    with m.at(0, -0.005, 1.006, s=closed):
                        m.arc((0, -0.096, 0), 0.121, 0.016, -0.799, 0.799, PUPIL, 18)
                with m.at(
                    rx=-0.249 - 0.087 * surprise, rz=-0.147 * s + 0.139 * s * surprise
                ):
                    m.arc(
                        (0, -0.101, 0.999), 0.116, 0.0155, -0.707, 0.707, "713216", 14
                    )
                    for a in (-0.707, 0.707):
                        m.orb(
                            (sin(a) * 0.116, cos(a) * 0.116 - 0.101, 0.999),
                            0.0155,
                            "713216",
                        )
        with m.at(0, -0.111, 1.0, rx=0.1):
            if surprise > 0.03:
                m.orb(
                    (0, 0, 0.002),
                    (0.049 * surprise, 0.082 * surprise, 0.018),
                    PUPIL,
                    rough=0.6,
                )
            smile = sat(1.0 - surprise)
            if smile > 0.05:
                with m.at(0, -0.014, 0, s=smile):
                    m.arc((0, 0.07, 0.002), 0.087, 0.0151, 1.88, 4.4, PUPIL, 21)
                    for s in (-1, 1):
                        m.orb((s * 0.083, 0.044, 0.002), 0.0151, PUPIL)
                    if grin > 0.1:
                        m.orb(
                            (0, 0.008, 0.003),
                            (0.077 * grin, 0.045 * grin, 0.012),
                            PUPIL,
                        )


def phones(m, fit=1.0):
    with m.at(0, 0.021, 0, s=fit):
        m.arc((0.0, 0.0, -0.06), 1.059, 0.086, -1.441, 1.441, RUBBER, 64, rough=0.63)
        m.arc((0.0, 0.0, -0.06), 1.126, 0.031, -1.152, 1.152, "6f647c", 48, metal=0.82)
        m.arc((0.0, 0.0, 0.002), 1.054, 0.071, -0.751, 0.751, "302c3a", 48, rough=0.78)
        for s in (-1.0, 1.0):
            m.line(
                (s * 1.09, 0.008, -0.04),
                (s * 1.031, 0.481, -0.07),
                0.053,
                "aaa0aa",
                metal=0.82,
            )
            with m.at(s * 1.015, 0.013, 0, rz=-s * 1.43, rx=0.074):
                m.disk(
                    (0.0, 0.0, 0.0),
                    0.432,
                    0.249,
                    "26222b",
                    bevel=0.11,
                    rough=0.82,
                    finish=4,
                )
                m.disk((0.0, 0.116, 0.0), 0.387, 0.186, "181720", bevel=0.067)
                m.disk(
                    (0.0, 0.203, 0.0), 0.356, 0.103, "aa91ff", bevel=0.037, rough=0.37
                )
                m.disk((0.0, 0.253, 0.0), 0.326, 0.111, VIOLET, bevel=0.05, rough=0.37)
                m.disk((0.0, 0.314, 0.0), 0.182, 0.022, "4c2bba", bevel=0.007)
                for j in (-1.0, 0.0, 1.0):
                    m.box(
                        (j * 0.072, 0.333, 0),
                        (0.033, 0.019, 0.077 + 0.085 * (j == 0)),
                        0.008,
                        IVORY,
                        glow=0.13,
                    )
                m.orb((0, 0.157, 0.359), 0.028, "ff8753", glow=1.5)


def peel(
    m,
    t,
    *,
    squash=1.0,
    smile=0.36,
    rx=0.0,
    ry=0.0,
    roll=0.0,
    look=0.0,
    wink=0.0,
    surprise=0.0,
    headset=True,
    eyes=None,
):
    m.contact((0.0, 0.039, 0.0), 0.872)
    with m.at(0, squash, 0, rz=roll, ry=ry, rx=rx):
        emoji(
            m,
            1.0,
            0.0,
            squash=squash,
            blink=blink(
                t,
                [
                    0.86,
                    1.02,
                    4.8,
                    6.1,
                    9.1,
                    27.0,
                    55.0,
                    101.0,
                    112.92,
                    116.1,
                    119.0,
                    125.01,
                ]
                if eyes is None
                else eyes,
            ),
            yaw=look,
            dy=0.115,
            grin=smile,
            wink=wink,
            surprise=surprise,
        )
        if headset:
            with m.at(stretch=(1.0 / sqrt(squash), squash, 1.0 / sqrt(squash))):
                phones(m)


def shoes(m, c, t, skate=0.0):
    for s in (-1.0, 1.0):
        with m.at(
            s * 0.332,
            0.205 + 0.107 * max(0.0, s * skate),
            0.046,
            ry=s * 0.18,
            rx=0.11 * skate * s,
        ):
            m.orb((0.0, 0.112, 0.0), (0.155, 0.28, 0.149), c)
            m.box((0.0, 0.0, 0.064), (0.471, 0.327, 0.616), 0.149, c)
            m.box(
                (0.0, -0.111, 0.065), (0.478, 0.167, 0.627), 0.075, "fff4e4", rough=0.69
            )


def robot(m, t, eyes=0.0, pose=0.0, wave=0.0):
    # A cream pocket monitor, rounded CRT surround and an animated LED face.
    shoes(m, "dfceb6", t, sin(t * pi) * 0.36)
    with m.at(0, 1.022 + 0.033 * sin(t * 3.1), 0, rx=-0.134, ry=-0.156, rz=pose):
        m.box((0.0, 0.0, -0.123), (1.516, 1.284, 1.094), 0.234, "d4c6ae", rough=0.62)
        m.box((0.0, 0.0, 0.262), (1.531, 1.307, 0.477), 0.179, "fff2d7", rough=0.5)
        m.box((0.0, 0.057, 0.494), (1.311, 0.903, 0.183), 0.089, "978c86", rough=0.69)
        m.box((0, 0.051, 0.537), (1.26, 0.851, 0.168), 0.082, "181d2b", rough=0.29)
        m.box((0, 0.051, 0.604), (1.189, 0.786, 0.105), 0.052, "142f4a", rough=0.27)
        for s in (-1.0, 1.0):
            m.box(
                (s * 0.249, 0.099, 0.666),
                (0.143, 0.289 * (1.0 - eyes) + 0.054, 0.077),
                0.035,
                "6efbff",
                glow=1.33,
            )
            for j in range(7):
                m.box(
                    (s * 0.76, 0.274, -0.506 + 0.086 * j),
                    (0.018, 0.261, 0.039),
                    0.008,
                    "655f69",
                )
        m.arc((0, -0.039, 0.673), 0.098, 0.022, 2.04, 4.24, "6efbff", 16, glow=0.867)
        m.box((-0.248, -0.464, 0.521), (0.57, 0.05, 0.018), 0.009, "827975")
        for i in range(3):
            m.disk(
                (0.242 + i * 0.113, -0.461, 0.512),
                0.034,
                0.043,
                ["ff7540", "69bcfb", "43daae"][i],
                rx=pi * 0.5,
                glow=0.5,
            )
        m.line(
            (0.31, 0.586, -0.15), (0.419, 0.937, -0.15), 0.024, "555762", metal=0.864
        )
        m.orb((0.418, 0.965, -0.15), 0.085, "53c5ff", glow=0.49)
        for s in (-1, 1):
            lift = 0.24 + (0.611 * wave if s == 1 else 0.0)
            m.line(
                (0.618 * s, -0.155, 0.052),
                (0.943 * s, -0.417 + lift, 0.169),
                0.108,
                "51495e",
                metal=0.42,
            )
            m.orb((0.951 * s, -0.478 + lift, 0.238), (0.163, 0.17, 0.154), "ffefd5")


def coder(m, t, eyes=0.0, pose=0.0, wave=0.0):
    shoes(m, "f96735", t, sin(t * pi + 0.47) * 0.35)
    m.box((0, 0.623, 0), (0.964, 0.771, 0.713), 0.231, "31303c")
    with m.at(0, 1.357 + 0.026 * cos(t * 3.41), 0, ry=0.136, rx=-0.117, rz=pose):
        m.box(
            (0.0, 0.0, -0.11),
            (1.46, 1.32, 1.032),
            0.396,
            "282533",
            rough=0.69,
            finish=4,
        )
        m.box((0.0, 0.0, 0.223), (1.425, 1.211, 0.456), 0.224, "454051", rough=0.691)
        m.box((0.0, -0.025, 0.331), (1.279, 1.038, 0.566), 0.254, "ff7230", rough=0.66)
        m.box((0.0, 0.437, 0.512), (1.059, 0.16, 0.221), 0.07, "f65422")
        m.box((0.007, 0.427, 0.61), (0.409, 0.109, 0.036), 0.017, "fcddaa")
        for s in (-1, 1):
            m.arc(
                (s * 0.318, -0.024, 0.627),
                0.245,
                0.026,
                0.0,
                TAU,
                "191722",
                40,
                metal=0.132,
            )
            m.box(
                (s * 0.318, -0.015, 0.631),
                (0.104, 0.185 * (1.0 - eyes) + 0.032, 0.047),
                0.023,
                "241416",
            )
            m.line((s * 0.589, 0.103, 0.628), (s * 0.666, 0.106, 0.258), 0.02, "191722")
            m.orb((s * 0.451, -0.15, 0.612), (0.058, 0.027, 0.017), "ed462c")
        m.line((-0.084, 0.012, 0.626), (0.084, 0.012, 0.626), 0.026, "191722")
        m.arc((0, -0.182, 0.632), 0.064, 0.011, 1.81, 4.47, "522015", 20)
    with m.at(0, 0.522, 0.522, rx=-0.67 + 0.057 * cos(t * 7.0)):
        m.box((0, 0, -0.053), (1.244, 0.416, 0.114), 0.05, "393546")
        for row in range(3):
            for k in range(10):
                c = "ff8a4d" if k == 0 or k == 9 or (k + row * 3) % 8 == 2 else "e2dabf"
                m.box(
                    ((k - 4.5) * 0.112, 0.104 * (row - 1), 0.015),
                    (0.093, 0.083, 0.058),
                    0.01,
                    c,
                )
        for s in (-1.0, 1.0):
            m.orb(
                (s * 0.593, 0.1 * sin(t * TAU + s) * wave, 0.088),
                (0.155, 0.149, 0.125),
                "ff7838",
            )


def rabbit(m, t, eyes=0.0, pose=0.0, wave=0.0):
    shoes(m, "282045", t, sin(t * pi) * 0.32)
    m.orb((0, 0.574, 0), (0.406, 0.508, 0.387), "29204e", rough=0.67)
    with m.at(0, 1.101 + 0.026 * sin(t * 2.87), 0, rx=-0.1, ry=-0.22, rz=pose):
        for s in (-1, 1):
            with m.at(
                s * 0.287, 0.612, -0.104, rz=-s * (0.261 + 0.093 * sin(t * 3.0 + s))
            ):
                m.orb((0, 0.14, 0), (0.238, 0.608, 0.194), BLACKBERRY, rough=0.66)
                m.orb((0, 0.223, 0.145), (0.126, 0.408, 0.066), "8463e9", rough=0.673)
            m.orb(
                (s * 0.451, -0.416 + 0.169 * s * wave, 0.159),
                (0.122, 0.236, 0.126),
                "352d55",
                rz=0.31 * s,
            )
        m.orb((0, 0, 0.0), (0.726, 0.554, 0.574), BLACKBERRY, rough=0.594)
        for s in (-1, 1):
            m.orb(
                (s * 0.272, 0.011, 0.525),
                (0.061, 0.118 * (1.0 - eyes) + 0.011, 0.051),
                "ffbf37",
                glow=0.981,
            )
        m.arc((0, -0.082, 0.58), 0.067, 0.014, 1.91, 4.37, "ffcc67", 22, glow=0.45)
        m.disk((0, -0.408, 0), 0.491, 0.161, VIOLET, bevel=0.076)
        m.box((0.383, -0.521, 0.223), (0.189, 0.337, 0.114), 0.053, "ae8eff", rz=0.47)


def player(m, who, t, energy=0.4, closed=None):
    k = (
        blink(
            t,
            [
                7.4 + who * 0.71,
                11.52,
                83.2 + who * 1.7,
                114.3 + who,
                119.0,
                124.6 + who * 0.38,
            ],
        )
        if closed is None
        else closed
    )
    for s in (-1, 1):
        m.contact((s * 0.332, 0.021, 0.112), 0.39)
    actor = (coder, robot, rabbit)[who]
    actor(
        m,
        t,
        k,
        energy * (0.07 * cos(t * pi + who) + 0.028 * sin(t * 4.9)),
        energy * (0.5 + 0.5 * cos(t * TAU)),
    )
