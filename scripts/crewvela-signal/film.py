"""CrewVela / Relay. Cut list, environment and motion direction."""

from math import cos, pi, sin

import archive
import arrival
import catalogue
import crew
import gallery
import glass
import instruments
import light
import mascot
import nebula
import orbit
import relay
import roundtable
import station
from stage import SANS, WHITE, S, Stage, dolly, mix, path

DURATION = 60


def stage(width, *, public=False):
    g = Stage(width, public=public)
    for layer in (
        orbit,
        station,
        light,
        glass,
        arrival,
        archive,
        nebula,
        mascot,
        crew,
        instruments,
        gallery,
    ):
        layer.setup(g)
    return g


def environment(g, t):
    if t < 7.5:
        arrival.dawn(g, t)
        return
    key = dolly(17.12, 17.81, t) * (1.0 - dolly(25.53, 26.23, t))
    travel = dolly(39.81, 41.13, t)
    if t > 39.81:
        fly = dolly(50.22, 52.16, t)
        resolve = dolly(54.63, 56.16, t)
        cx = mix(1118 + 102 * cos(t), 960 + 580 * (1.0 - resolve), fly)
        cy = path(
            t,
            (39.81, 2864),
            (45.83, 2864),
            (48.9, 2670),
            (50.24, 2686),
            (51.33, 2077),
            (52.96, 2173),
            (54.74, 2540),
            (56.58, 3057),
            (60.0, 3115),
        )
        r = path(
            t,
            (39.81, 1914),
            (50.24, 1914),
            (51.29, 1774),
            (52.98, 1622),
            (54.47, 1862),
            (56.47, 2187),
            (60.0, 2233),
        )
        sunx = path(
            t,
            (39.81, 841),
            (50.17, 838),
            (51.52, 1106),
            (53.27, 581),
            (54.82, 839),
            (56.25, 973),
            (60.0, 1165),
        )
        sunh = path(
            t,
            (39.81, -98),
            (49.62, -97),
            (51.38, 18),
            (52.22, -85),
            (54.75, -97),
            (56.87, 6),
            (60.0, 20),
        )
        orbit.exterior(
            g,
            t,
            (cx, cy),
            r,
            sunx,
            sunh,
            0.032 * (t - 38.0),
            -0.04 * (t - 40.0),
            glow=0.79 + 0.29 * resolve,
            stars=0.36 + 0.096 * resolve,
            haze=0.54 + 0.39 * resolve,
        )
    if t < 52.16:
        light.room(
            g,
            light=key,
            angle=0.071 + 0.16 * sin((t - 7.5) * 0.721),
            opacity=1.0 - travel * (0.82 + 0.18 * dolly(50.22, 52.16, t)),
            shift=(0.078 * sin(0.48 * t), 0.073 * sin(t * 0.57)),
            air=0.79 - 0.34 * S(26.93, 30.0, t),
        )
    if t < 50.22:
        orbit.dust(g, 0.213 * t, 0.268 * (1.0 - key), 0.473)
    g.bloom = 0.449 - 0.363 * key
    g.flare = 0.187 * (1.0 - key)
    if 29.1 < t < 32.73:
        catalogue.backdrop(g, t)


def scene(g, t):
    if t >= 50.22 and not g.library:
        gallery.develop(g)
    g.start(t)
    environment(g, t)
    if 6.4 <= t < 13.01:
        relay.terminal(g, t)
    if 12.29 <= t < 17.81:
        relay.handover(g, t)
    if 17.03 < t < 17.94:
        k = dolly(17.03, 17.94, t)
        light.gleam(
            g,
            2200 - 2780 * k,
            541 - 267 * k,
            0.75 * sin(pi * k),
            1173,
            (0.42, 0.83, 1.37),
            1.31,
            -0.11,
        )
    if 16.79 <= t < 21.69:
        archive.bank(g, t)
    if 20.69 <= t < 26.46:
        roundtable.chat(g, t)
    if 25.54 <= t < 30:
        roundtable.diff(g, t)
    if 29.24 <= t < 31.87:
        catalogue.table(g, t)
    if 31.37 <= t < 36.09:
        catalogue.distribution(g, t)
    if 35.19 <= t < 40.69:
        crew.squad(g, t)
    if 39.72 < t < 40.51:
        p = light.curve(
            [(-240, 267, 0), (173, 227, -62), (617, 464, 62), (958, 559, 0)]
        )
        light.stream(
            g,
            p,
            167,
            count=364,
            start=dolly(39.86, 40.51, t),
            end=S(39.72, 40.22, t),
            strength=0.97,
            head=0.741,
            flow=14.44,
            spread=0.33,
            trail=0.447,
        )
    if 39.53 <= t < 47.12:
        instruments.connector(g, t)
    if t >= 50.22:
        gallery.finale(g, t)
    if 45.93 <= t < 51.33:
        instruments.phone(g, t)
    g.finish()


def poster(g):
    """Design a clean title composition independent of the moving cut."""
    t = 3.242
    g.start(t)
    orbit.exterior(
        g,
        t,
        c=(1435, 2490),
        r=1730,
        sun_x=1178,
        sun_height=7,
        stars=0.49,
        glow=1.25,
        yaw=0.26,
    )
    station.halo(
        g, 966, 563, 1304, (0.275, -0.178, -0.01), spin=0.52, key=(-0.37, -0.57, 1.0)
    )
    light.gleam(g, 1178, 773, 1.23, 717, (1.42, 0.582, 0.23), 1.61)
    orbit.dust(g, 1.1, 0.238, 0.71)
    crew.pilot(
        g,
        1389,
        474,
        285,
        t,
        yaw=0.25,
        pitch=0.089,
        roll=-0.13,
        look=(-0.129, -0.054),
        joy=0.83,
    )
    glass.stamp(g, "CrewVela", 533, 381, 194, 1, 0.83, spacing=-0.057)
    g.text("多个 Agent，一个工作台。", 560, 557, 54, WHITE, 500, SANS, 2.44)
    g.text("MIT  ·  已开源", 524, 689, 39, "ffcf96", 600, SANS, 5.0)
    g.bloom = 0.754
    g.flare = 1.15
    g.finish()
