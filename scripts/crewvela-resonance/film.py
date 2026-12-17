"""The 128-beat edit. Scene changes are timed in beats, not rounded frame numbers."""

import casting
import dialogue
import dispatch
import moderngl as gl
import rack
import terminal
from bench import Studio
from printroom import GPU
from timing import CUTS, HERE, scene

SET = {
    "double": casting.opener,
    "crew": casting.opener,
    "switches": casting.switches,
    "extend": rack.extend,
    "group": rack.group,
    "routines": dispatch.routines,
    "concert": casting.concert,
    "sign": casting.sign,
}
SCREEN = {
    "desktops": terminal.desktop,
    "relay": terminal.relay,
    "handover": terminal.handover,
    "parallel": dialogue.parallel,
    "aside": dialogue.aside,
    "memory": dialogue.memory,
    "sequential": dialogue.sequential,
    "review": dialogue.review,
    "tasks": dispatch.tasks,
    "chat": dispatch.chat,
}
if set(SET) | set(SCREEN) != {title for _, title in CUTS}:
    raise RuntimeError("Unmapped shot")

# Hinge, equalizer, zoom, lateral, iris, cables, striped cut, fast push and reverse iris.
WIPE = {
    12: (1, 0.887, 1),
    25: (3, 0.71, 1),
    44: (4, 0.83, 1),
    56: (4, 0.72, -1),
    61: (1, 0.669, -1),
    66: (5, 0.846, 1),
    73: (2, 0.967, -1),
    81: (6, 0.974, -1),
    88: (7, 0.786, 1),
    96: (4, 0.657, 1),
    104: (5, 0.89, -1),
    112: (8, 0.681, 1),
    120: (9, 0.977, -1),
}

FINISH = """
in vec2 uv;
out vec4 frag;
uniform sampler2D source;
uniform float grain,expo;
void main(){
    vec3 c=texture(source,uv).rgb;
    float vignette=dot(uv-.5,uv-.5);
    float n=hash(gl_FragCoord.xy)-.5;
    c=c*expo*(1.-.068*vignette*vignette);
    c+=grain*n;
    frag=vec4(clamp(c,0.,1.),1.);
}
"""
ADD = """
in vec2 uv;
out vec4 frag;
uniform sampler2D base;
uniform float gain;
void main(){frag=vec4(texture(base,uv).rgb*gain,gain);}
"""


class Movie:
    def __init__(self, width):
        self.g = g = GPU(width)
        self.stage = Studio(g)
        self.a = g.dest
        self.b = g.target()
        self.blend = g.target()
        self.sum = g.target()
        self.result = g.target(typ="f1")
        g.register("combine", (HERE / "transitions.frag").read_text(encoding="utf8"))
        g.register("print", FINISH)
        g.register("add", ADD)

    def take(self, clip, b, dest):
        g = self.g
        g.dest = dest
        g.begin(b)
        if 18.94 <= b < 21.156:
            casting.switches(self.stage, b)
            terminal.desktop(g, b, opening=True)
        elif clip in SET:
            SET[clip](self.stage, b)
        else:
            SCREEN[clip](g, b)
        g.ink.flush()
        return dest

    def cut(self, b):
        g = self.g
        for at, (mode, duration, direction) in WIPE.items():
            t = (b - at) / duration + 0.5
            if 0.0 < t < 1.0:
                # Last and first live samples overlap under the moving mask.
                old = scene(at - 0.001)
                new = scene(at)
                self.take(old, min(b, at - 0.001), self.a)
                self.take(new, max(b, at), self.b)
                self.blend.use()
                g.ctx.enable_only(0)
                self.a.color_attachments[0].use(0)
                self.b.color_attachments[0].use(1)
                g.draw(
                    "combine",
                    outgoing=0,
                    incoming=1,
                    fraction=t,
                    kind=mode,
                    edge=direction,
                )
                return self.blend
        return self.take(scene(b), b, self.a)

    def shoot(self, b, n=1, exposure=0.0, poster=None):
        g = self.g
        if n > 1:
            self.sum.clear()
        for j in range(n):
            point = (j + 0.5) / n
            dx = 1.954 * (point - 0.5) / g.size[0]
            dy = (
                1.954
                * ((((j * (3 if n in {4, 5, 8, 16} else n - 1)) % n + 0.5) / n) - 0.5)
                / g.size[1]
            )
            g.jitter = (dx, dy)
            now = b + exposure * point
            if poster:
                g.dest = self.a
                g.begin(now)
                poster(self.stage, now)
                g.ink.flush()
                src = self.a
            else:
                src = self.cut(now)
            if n > 1:
                self.sum.use()
                g.ctx.enable_only(gl.BLEND)
                g.ctx.blend_func = gl.ONE, gl.ONE
                src.color_attachments[0].use(0)
                g.draw("add", base=0, gain=1.0 / n)
        g.ctx.enable_only(0)
        self.result.use()
        (self.sum if n > 1 else src).color_attachments[0].use(0)
        g.draw("print", source=0, grain=0.0076, expo=1.0)
        return self.result
