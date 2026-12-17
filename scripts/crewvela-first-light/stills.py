"""Review frames in display order without writing any intermediate movie."""

import sys

import first_light
from engine import OUT
from PIL import Image


def review(w, moments):
    g = first_light.stage(w)
    for m in moments:
        fb = first_light.scene(g, float(m))
        if g.ctx.error != "GL_NO_ERROR":
            raise RuntimeError(f"GL error at {m}")
        im = Image.frombytes("RGBA", g.size, fb.read(components=4)).convert("RGB")
        im.save(OUT / f"s{m}.jpg", quality=96, subsampling=0)
        print(m, flush=True)


if __name__ == "__main__":
    review(int(sys.argv[1]), sys.argv[2:])
