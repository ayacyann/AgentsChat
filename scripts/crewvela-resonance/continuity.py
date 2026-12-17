"""Check both sides of every edit, including the first/last sample of each moving mask."""

import json

import numpy as np
from film import WIPE, Movie
from timing import CUTS, SCRATCH


def inspect(width=1280):
    movie = Movie(width)

    def rgb(b):
        target = movie.shoot(b)
        return (
            np.frombuffer(target.read(components=3, alignment=1), dtype=np.uint8)
            .reshape(-1, 3)
            .astype(np.int16)
        )

    points = {cut for cut, _ in CUTS if cut}
    points.update(t + side * d / 2 for t, (_, d, _) in WIPE.items() for side in (-1, 1))
    # Pad departure and landing, the four-key flyover, the message/menu exits.
    contacts = (6, 7, 8, 115, 115.5, 116)
    points.update(contacts)
    points.update(at - 1.30 for at in contacts)
    points.update((18.94, 21.156, 52.32, 87.43))
    report = []
    for b in sorted(points):
        jump = np.abs(rgb(b - 1e-5) - rgb(b + 1e-5))
        report.append(
            {
                "beat": round(b, 6),
                "mean": float(jump.mean()),
                "changed": float(np.mean(np.max(jump, axis=1) > 34)),
                "max": int(jump.max()),
            }
        )
    (SCRATCH / "continuity.json").write_text(json.dumps(report, indent=2), "utf8")
    errors = [
        q
        for q in report
        if q["mean"] > 0.18
        or q["changed"] > 0.0015
        or (q["beat"] in (35, 52) and q["max"] > 5)
    ]
    if errors:
        raise RuntimeError(f"Unexpected camera or object jump {errors}")
    if movie.g.ctx.error != "GL_NO_ERROR":
        raise RuntimeError("GPU error in continuity check")
    print(
        len(report),
        "boundaries checked. Largest mean delta",
        max(q["mean"] for q in report),
    )


if __name__ == "__main__":
    inspect()
