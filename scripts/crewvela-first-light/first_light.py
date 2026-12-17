"""First Light | 120 BPM | 30 measures."""

import bots
import chart
import current
import sea
import titles
import typecase
from engine import S, Screen


def stage(width):
    g = Screen(width)
    sea.setup(g)
    typecase.setup(g)
    chart.setup(g)
    current.setup(g)
    return g


def scene(g, t):
    g.start(t)
    if t < 4:
        titles.question(g, t)
    elif t < 8:
        titles.horizon(g, t)
    elif t < 12:
        titles.casting(g, t)
    elif t < 22:
        chart.draw(g, t)
    elif t < 25:
        sea.passage(g, t)
        g.pull_focus(1.0 - S(22.0, 22.31, t), 0.89, 12.0)
        if t > 24.53:
            titles.pop_sun(g, (t - 24.53) / 0.47, (1030, 447))
    elif t < 28.5:
        titles.form_group(g, t)
    elif t < 48:
        bots.draw(g, t)
    elif t < 56:
        titles.home(g, t)
        if t < 48.32:
            g.box(960, 540, 1924, 1084, 0, "fffaea", S(48.32, 48.0, t))
    elif t < 60:
        titles.endcard(g, t)
    else:
        titles.cover(g)
    g.finish()
    return g.result
