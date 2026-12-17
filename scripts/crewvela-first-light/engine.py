"""First Light. Reuse only the project's renderer, procedural mascot and instrument rack."""

import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT = Path(
    os.environ.get("CREWVELA_FILM_OUTPUT", ROOT / "output" / "crewvela-first-light")
)
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(1, str(HERE.with_name("crewvela-signal")))

import glass
import mascot
import moderngl as gl
import skia as sk
import stage
from glass import Pose, panel, pointer
from orchestra import Hall, bend
from stage import CARD, Art, S, dolly, font, gate, mix, out, paint, path, pop, sat
from synth import RATE, env, hz, time, wave

__all__ = [
    "BOLD",
    "CARD",
    "FIRE",
    "GREEN",
    "HERE",
    "ICE",
    "INK",
    "LILAC",
    "MONO",
    "OUT",
    "RATE",
    "ROOT",
    "SANS",
    "SERIF",
    "TYPE",
    "Art",
    "Hall",
    "Pose",
    "S",
    "Screen",
    "bend",
    "dolly",
    "env",
    "font",
    "gate",
    "gl",
    "glass",
    "hz",
    "mascot",
    "mix",
    "out",
    "paint",
    "panel",
    "path",
    "pointer",
    "pop",
    "sat",
    "sk",
    "time",
    "wave",
]

INK, ICE, FIRE, GREEN, LILAC = "111d30", "fffaf0", "ff5318", "007864", "635dd8"
SANS, SERIF, TYPE, BOLD, MONO = stage.SANS, stage.SERIF, "Segoe UI", "Arial", stage.MONO


class Screen(stage.Stage):
    def __init__(self, width):
        super().__init__(width)
        mascot.setup(self)
        self.add(
            "solar",
            """
            in vec2 uv;
            uniform float size,bright;
            uniform vec2 center;
            out vec4 frag;
            void main(){
                vec2 p=(uv*vec2(1920,1080)-center)/size;
                float d=length(p);
                float flash=smoothstep(.45,1.,bright);
                float shaft=exp(-abs(p.y)*78.)*exp(-abs(p.x)*.27);
                float fog=exp(-d*2.5);
                float prism=exp(-sq((d-.59)*24.));
                float radial=atan(p.x,p.y);
                float ray=pow(abs(cos(6.*radial+.28)),65.)*.31+
                          pow(abs(cos(21.*radial+.47)),42.)*.142;
                vec3 colour=vec3(1.42,.661,.143)*(fog*(1.52+ray)+shaft*.88);
                colour+=vec3(.72,.97,1.07)*exp(-6.21*d);
                colour+=vec3(1.,.49,.17)*prism*.081;
                colour+=vec3(1.15,1.012,.85)*flash;
                float a=sat(fog*1.91+flash);
                frag=vec4(colour*smoothstep(.0,.32,bright),a);
            }
        """,
        )

    def type(
        self,
        s,
        x,
        y,
        size,
        color=INK,
        weight=600,
        family=SANS,
        tracking=0,
        anchor=0.5,
        **kw,
    ):
        key = (s, size, color, weight, family, tracking, 0)
        if anchor != 0.5:
            advance = (
                sum(
                    font(size, weight, family).getWidths(
                        font(size, weight, family).textToGlyphs(s)
                    )
                )
                + (len(s) - 1) * tracking
            )
            x += (0.5 - anchor) * advance * kw.get("scale", 1)
        self.put(key, lambda: stage.label(*key), x, y, **kw)
