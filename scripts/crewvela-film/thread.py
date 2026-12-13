"""Swept yarn with a moving stitch, and a folded paper messenger."""

from math import atan2, cos, sin

import moderngl as gl
import numpy as np
from scipy.interpolate import CubicSpline
from stage import rgb, sat

VERTEX = """
in vec4 path;
in vec4 tangent;
uniform float radius,shade,blur;
out vec2 braid;
out vec2 face;
out float distanceTo;
out float rad;
void main(){
    vec2 n=normalize(tangent.xy);
    vec2 b=vec2(n.y,-n.x);
    float depth=1840./max(320.,1840.+path.z);
    float w=radius*depth*path.w;
    rad=w;
    float edge=tangent.z*(1.15+blur/max(1.,w));
    vec2 center=path.xy+vec2(4.,14.)*shade*min(2.,w/23.);
    vec2 p=center+b*w*edge*(1.+shade*.61);
    gl_Position=vec4(p/vec2(960,540)-1.,0.,1.);
    braid=vec2(tangent.w,edge);
    face=b;
    distanceTo=path.z;
}
"""
FIBER = """
in vec2 braid;
in vec2 face;
in float distanceTo;
in float rad;
uniform vec3 tint;
uniform vec2 ends;
uniform float radius;
uniform float shade,phase,glide,opacity,blur,cord;
out vec4 frag;
void main(){
    float y=braid.y;
    float x=braid.x;
    float cap=(max(x-ends.y,0.)-max(ends.x-x,0.))/radius;
    float d=length(vec2(cap,y));
    if(shade>.5){
        float k=opacity*.22*exp(-2.72*d*d)*(1.-smoothstep(.48,1.18,d));
        frag=vec4(vec3(.162,.066,.016)*k,k);
        return;
    }
    float v=asin(clamp(y,-.995,.995));
    float z=sqrt(max(.0,1.-d*d));
    vec3 n=vec3(y*face+cap*vec2(-face.y,face.x),z);
    vec3 l=normalize(vec3(-.56,-.86,.8));
    float along=x/max(1.,radius);
    float u=along*2.5+phase;
    float helix=v*3.6+u;
    float twist=.5+.5*cos(helix*2.);
    float hair=sin(23.*helix+.8*sin(helix*.8)+.3*sin(along*48.))*cos(u*17.);
    float stitch=cos(11.*helix)*cos(4.*v-2.*u);
    float grain=hash(vec2(floor(x*1.42),floor(y*rad*1.33)));
    float weave=cord*smoothstep(3.,27.,rad);
    float diffuse=clamp(.56+.5*dot(n,l),.23,1.);
    vec3 col=tint*(.65+.45*diffuse)*diffuse;
    col+=vec3(.08,.026,.003);
    col+=vec3(1.,.86,.71)*(.24*pow(max(0.,dot(normalize(l+vec3(0,0,1)),n)),18.)+.24*pow(1.-z,3.));
    col*=1.+weave*(.118*hair+.102*stitch+.27*(twist-.5)+.22*(grain-.5));
    col+=vec3(.62,.46,.3)*exp(-sq((x-glide)/(36.+rad*1.95)));
    float fuzz=weave*(.043*twist+.054*grain-.054);
    float aa=max(.78/rad,blur/rad);
    float alpha=(1.-smoothstep(.986-aa,.986+aa,d+fuzz))*opacity;
    frag=vec4(col*alpha,alpha);
}
"""
PAPER_V = """
in vec3 vertex;
in vec3 dye;
out vec3 shade;
void main(){
    float w=1.+vertex.z/1600.;
    gl_Position=vec4((vertex.xy/vec2(960,540)-1.)*w,0.,w);
    shade=dye;
}
"""
PAPER_F = """
in vec3 shade;
out vec4 frag;
void main(){
    frag=vec4(shade+(.5-hash(floor(gl_FragCoord.xy)))*.026,1);
}
"""


def setup(g):
    g.linebuf = g.ctx.buffer(reserve=8192 * 32, dynamic=True)
    g.add("cord", FIBER, VERTEX, [(g.linebuf, "4f 4f", "path", "tangent")])
    g.paperbuf = g.ctx.buffer(reserve=256 * 24, dynamic=True)
    g.add("fold", PAPER_F, PAPER_V, [(g.paperbuf, "3f 3f", "vertex", "dye")])


def spline(controls, count=256):
    pts = np.asarray(controls, dtype="f8")
    if pts.shape[1] == 2:
        pts = np.column_stack((pts, np.zeros(len(pts))))
    knots = np.r_[
        0.0, np.cumsum(np.maximum(0.1, np.linalg.norm(np.diff(pts, axis=0), axis=1)))
    ]
    return CubicSpline(knots, pts, bc_type="natural")(np.linspace(0, knots[-1], count))


def arc(path):
    return np.r_[
        0.0,
        np.cumsum(
            np.maximum(0.0001, np.linalg.norm(np.diff(path[:, :2], axis=0), axis=1))
        ),
    ]


def follow(path, fraction):
    a = arc(path)
    s = sat(fraction) * a[-1]
    idx = max(1, min(len(path) - 1, np.searchsorted(a, s)))
    d = path[idx] - path[idx - 1]
    p = path[idx - 1] + d * (s - a[idx - 1]) / (a[idx] - a[idx - 1])
    return p[0], p[1], atan2(d[1], d[0])


def rope(
    g,
    path,
    r,
    color="fa6b0a",
    *,
    a=1,
    head=1,
    tail=0,
    pulse=-9,
    spin=0,
    shadow=0.85,
    blur=0,
    cord=1,
    taper=True,
):
    if a <= 0.001 or r < 0.05 or head <= tail:
        return
    path = np.asarray(path)
    lengths = arc(path)
    length = lengths[-1]
    x0, x1 = sat(tail) * length, sat(head) * length
    if x1 - x0 < 1.0:
        return
    j, k = np.searchsorted(lengths, [x0, x1])
    d = lengths[max(0, j - 1) : min(k + 1, len(path))].copy()
    if len(d) < 2:
        return
    d[0], d[-1] = x0, x1
    sel = np.column_stack([np.interp(d, lengths, p) for p in path.T])
    dirs = np.gradient(sel[:, :2], axis=0)
    v = np.empty((len(sel), 2, 8), dtype="f4")
    v[:, :, :3] = sel[:, None, :3]
    v[:, :, 3] = sel[:, None, 3] if sel.shape[1] > 3 else 1.0
    v[:, :, 4:6] = dirs[:, None, :]
    v[:, :, 6] = [-1, 1]
    v[:, :, 7] = d[:, None]
    g.linebuf.write(v)
    kw = {
        "tint": rgb(color),
        "ends": (x0 + r, x1 - r) if taper else (x0, x1),
        "phase": spin,
        "glide": length * pulse,
        "blur": blur,
        "cord": cord,
    }
    if shadow:
        g.draw("cord", radius=r, count=2 * len(sel), opacity=shadow * a, shade=1, **kw)
    g.draw("cord", radius=r, count=2 * len(sel), opacity=a, shade=0, **kw)


def plane(g, x, y, size, bearing, bank, pitch=0, fold=1, altitude=1):
    """Four creased faces share the nose. Sort from the far wing to the near one."""
    if size < 2:
        return
    bank += 0.001
    wing = 0.62 * fold
    pts = np.array(
        [
            [0.64, 0.0, 0.0],
            [-0.59, -wing, 0.01],
            [-0.44, -0.064, -0.015],
            [-0.57, 0.0, 0.38],
            [-0.44, 0.064, -0.015],
            [-0.59, wing, 0.01],
        ]
    )
    for a, i, j in ((bank, 1, 2), (pitch, 0, 2), (bearing, 0, 1)):
        c, s = cos(a), sin(a)
        pts[:, [i, j]] = pts[:, [i, j]] @ np.array([[c, s], [-s, c]])
    size *= 1.14
    pts *= size
    pts[:, :2] /= np.maximum(0.38, 1 + pts[:, 2:3] / 1600.0)
    pts[:, :2] += (x, y)
    faces = [[0, k, k + 1] for k in range(1, 5)]
    faces.sort(key=lambda ids: -np.mean(pts[ids, 2]))
    for shadow in [True, False]:
        data = []
        for ids in faces:
            tri = pts[ids].copy()
            norm = np.cross(tri[1] - tri[0], tri[2] - tri[0])
            norm /= max(0.001, np.linalg.norm(norm))
            if norm[2] > 0:
                norm = -norm
            d = np.clip(norm @ np.array([-0.18, -0.76, -0.69]), -0.4, 1.0)
            c = np.array([1.02, 0.41, 0.055]) * (0.68 + 0.46 * d) + np.array(
                [0.06, 0.057, 0.028]
            )
            if ids[1] in (2, 3):
                c *= 0.83
            if ids[1] in (1, 4):
                c += np.array([0.13, 0.116, 0.05]) * (0.53 + norm[1] * 0.44)
            if shadow:
                continue
            for u, p in enumerate(tri):
                data.append([*p, *(c * (1.04 - 0.065 * u))])
        if shadow:
            g.box(
                x + 0.07 * size,
                y + altitude * 0.51 * size,
                size * 0.72,
                size * 0.155,
                size * 0.09,
                "723e17",
                min(0.19, 0.083 / max(0.2, altitude)),
                size * 0.215,
                tilt=(0, 0, bearing * 0.35),
            )
        else:
            g.paperbuf.write(np.array(data, "f4"))
            g.draw("fold", count=len(data), mode=gl.TRIANGLES)
