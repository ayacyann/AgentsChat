"""Print compositions from the same meshes and lighting, with a separate camera."""

from casting import brand
from festival import paper
from film import Movie
from groovebox import play
from letters import GRAPE, INK, LIME, MAUVE, WHITE
from PIL import Image
from timing import NAME, OUT, SCRATCH


def art(m, beat, night):
    m.start()
    i = m.g.ink
    m.camera(
        (-1.64, 4.14, 14.73),
        (0.0, 1.34, 0.0),
        lens=3.399,
        bank=0.036,
        offset=(0, 136.0),
        blur=3.78,
    )
    play(m, beat, cover=True, concert=night)
    if night:
        m.dark = 0.95
    m.finish()
    if night:
        paper(m, beat)
    c = WHITE if night else INK
    v = MAUVE if night else GRAPE
    brand(i, 960, 169, 222, 2.1, c, v)
    i.mid("多个 Agent，一个工作台。", 991, 348, 56, c, 660, track=0.017)
    for j in range(2):
        for k, value in enumerate(
            [0.07, 0.26, 0.49, 0.19, 0.93, 0.72, 0.36, 0.16, 0.55, 0.22, 0.08]
        ):
            h = 11 + 111 * value
            x = (326 + k * 13.4) if j == 0 else (1594 - k * 13.4)
            i.box(x, 169, 8.2, h, 5, [LIME if night else "ff6428", v][j])


def concert(m, b):
    art(m, b, True)


def studio(m, b):
    art(m, b, False)


def make(w=3840):
    camera = Movie(w)
    for design, t, title in ((studio, 9.486, "studio"), (concert, 117.64, "concert")):
        fb = camera.shoot(t, 16 if w >= 1920 else 4, 0, design)
        img = Image.frombytes("RGBA", fb.size, fb.read(components=4)).convert("RGB")
        if w >= 1920:
            img.save(OUT / f"{NAME}-poster-{title}.jpg", quality=97, subsampling=0)
        img.thumbnail((1392, 783), Image.Resampling.LANCZOS)
        img.save(SCRATCH / f"poster-{title}.jpg", quality=95, subsampling=0)


if __name__ == "__main__":
    make()
