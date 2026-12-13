"""Procedural relay construction. Tangential hull segments + radial radiator fins."""

from math import pi

import moderngl as gl
import numpy as np

VERTEX = """
in vec3 base;
in vec3 direction;
in vec3 scale;
in vec3 site;
in vec4 design;
uniform vec2 origin;
uniform vec3 attitude;
uniform float radius,drive,breakup;
out vec3 normal,world,surf,localSize;
flat out vec3 material;
void main(){
    float yaw=attitude.x;
    float pitch=attitude.y;
    float ring=design.z;
    float theta=site.y+attitude.z+drive*ring+.008*t;
    float s=sin(theta),c=cos(theta);
    mat2 rot=mat2(c,s,-s,c);
    // The last few percent of each box are the bevels.
    float fillet=min(.0067,min(scale.x,min(scale.y,scale.z))*.27);
    vec3 p=base*(scale-fillet)+direction*fillet;
    surf=p;
    localSize=scale;
    vec3 n=direction;
    vec3 ctr=vec3(site.x*(1.+breakup*(design.y*.75+.25)),0,site.z+breakup*design.w);
    p+=ctr;
    p.xy=rot*p.xy;
    n.xy=rot*n.xy;
    p.xz=turn(yaw)*p.xz;n.xz=turn(yaw)*n.xz;
    p.yz=turn(pitch)*p.yz;n.yz=turn(pitch)*n.yz;
    p.xy=turn(.137)*p.xy;n.xy=turn(.137)*n.xy;
    world=p;normal=n;material=vec3(design.xy,site.x);
    float w=1.+p.z*radius/1740.;
    gl_Position=vec4((origin/vec2(960,540)-1.)*w+p.xy*radius/vec2(960,540),w-.096,w);
}
"""
HULL = """
in vec3 normal,world,surf,localSize;
flat in vec3 material;
uniform vec3 key;
uniform float flash;
out vec4 frag;
void main(){
    vec3 n=normalize(normal);
    vec3 view=normalize(vec3(-world.xy,-3.5-world.z));
    vec3 incident=normalize(key-world*.49);
    vec3 r=reflect(-view,n);
    float facing=sat(dot(n,incident));
    float rim=pow(1.-abs(dot(view,n)),3.);
    vec3 s=surf/max(localSize,vec3(.00001));
    vec3 outer=abs(s);
    float edge=smoothstep(.91,.99,max(min(outer.x,outer.z),max(min(outer.x,outer.y),min(outer.y,outer.z))));
    float seed=material.y;
    vec2 u=s.xy;
    if(outer.x>max(outer.y,outer.z)) u=s.zy;
    if(outer.y>max(outer.x,outer.z)) u=s.xz;
    vec2 v=u*.5+.5;
    vec2 g=fract(v*vec2(3.,5.));
    float channel=(1.-smoothstep(.004,.03,min(g.x,g.y)));
    float hatch=step(.55,hash(floor(v*vec2(8.,6.))+seed))*step(.72,v.x);
    float groove=(.58+.42*sin(v.x*214.))*hatch;
    float alloy=material.x;
    vec3 base=mix(vec3(.128,.16,.21),vec3(.462,.488,.529),seed);
    if(alloy<.5)base*=.52;
    if(alloy>1.5)base=vec3(.541,.292,.145)*(.67+.39*seed);
    if(alloy>2.5)base=vec3(.178,.28,.43);
    if(alloy>3.5)base=vec3(.061,.086,.118);
    base*=1.-channel*.27-groove*.63;
    vec3 sky=vec3(.183,.32,.57);
    vec3 sun=vec3(1.42,.82,.425);
    float ocean=smoothstep(-.1,.93,r.y);
    vec3 env=sky*(.042+.31*ocean);
    env+=vec3(.196,.39,.63)*exp(-sq((r.y-.47)*9.));
    float d=max(0.,dot(r,incident));
    float heat=pow(d,19.)*.61+pow(d,111.)*2.28;
    float edgeLight=pow(sat(dot(r,normalize(vec3(-.19,-.52,-.82)))),29.);
    vec3 c=base*(vec3(.057,.088,.15)+sun*facing*.86+sky*.19*sat(n.y));
    c+=env*(.38+rim*.64+seed*.16);
    c+=sun*heat+vec3(.497,.73,1.1)*edgeLight;
    c+=rim*vec3(.046,.088,.159);
    c+=edge*(.027+.053*facing);
    if(alloy>2.5&&alloy<3.5){
        // Blue photovoltaic cells and gold current collectors.
        float cell=step(.088,min(fract(v.x*10.),fract(v.y*5.)));
        c=mix(vec3(.36,.311,.235)*(.31+.61*facing),c*.53+.15*env,cell);
        c+=step(.95,fract(v.x*45.))*.05;
    }
    if(alloy>4.5){
        vec3 light=(alloy>5.5)?vec3(2.24,.65,.069):vec3(.57,1.02,1.49);
        c=light*(.69+.43*seed+flash);
        if(alloy>6.5)c*=.24+1.31*smoothstep(.75,.96,sin(t*4.56+seed*5.4));
    }
    float dist=distance(key,world);
    float haze=exp(-dist*2.37);
    c+=haze*sun*.22;
    frag=vec4(c,1.);
}
"""


def cube():
    # Six inset faces, twelve rounded edge strips, eight corners.
    values = []
    basis = np.eye(3)

    def quad(a, b, c, d):
        values.extend((a, b, c, c, b, d))

    for i in range(3):
        x, y, z = basis[[i, (i + 1) % 3, (i + 2) % 3]]
        for a in (-1, 1):
            quad(
                *(np.r_[x * a + y * b + z * c, x * a] for b in (-1, 1) for c in (-1, 1))
            )
            for b in (-1, 1):
                quad(
                    *(
                        np.r_[x * a + y * b + z * c, n]
                        for c in (-1, 1)
                        for n in (x * a, y * b)
                    )
                )
    for a in (-1, 1):
        for b in (-1, 1):
            for c in (-1, 1):
                for axis in basis:
                    values.append(np.r_[a, b, c, axis * np.array([a, b, c])])
    return np.asarray(values, "f4")


def hardware():
    rng = np.random.default_rng(840)
    parts = []

    def box(r, ang, z, w, h, d, alloy=0, motion=1):
        parts.append(
            (
                w / 2,
                h / 2,
                d / 2,
                r,
                ang,
                z,
                alloy,
                rng.random(),
                motion,
                rng.uniform(-0.91, 1.41),
            )
        )

    for i in range(144):
        a = i * pi / 72
        box(1, a, 0, 0.128, 0.045, 0.12, 0)
        box(0.927, a, 0.014, 0.024, 0.041, 0.074, 2)
        box(0.916, a, -0.022, 0.005, 0.04, 0.012, 6)
        box(1.074, a, -0.012, 0.018, 0.046, 0.019, 1)
        box(0.88, a, 0.058, 0.022, 0.041, 0.055, 1, -0.73)
        box(0.869, a, 0.043, 0.004, 0.037, 0.012, 5 if i % 4 else 6, -0.73)
        if i % 3 == 0:
            box(0.926, a, 0.062, 0.116, 0.023, 0.043, 0, -0.73)
        if i % 4 == 3:
            box(1.036, a, -0.077, 0.047, 0.026, 0.048, 2)
            continue
        z = rng.uniform(0.037, 0.072)
        box(1.005, a, -z, 0.103, 0.041, 0.054, 1)
        for j in range(6):
            side = rng.uniform(0.011, 0.053)
            box(
                0.96 + (j % 3) * 0.038,
                a - 0.012 + 0.022 * (j // 3),
                -0.031 - z,
                side,
                0.017,
                rng.uniform(0.013, 0.051),
                rng.choice([0, 1, 2], p=[0.53, 0.37, 0.1]),
            )
        box(0.952, a, -0.061 - z, 0.004, 0.029, 0.003, 5 if i % 6 else 6)
        if i % 6 == 0:
            box(1.078, a, -0.032, 0.125, 0.077, 0.117, 2)
            box(1.131, a, -0.079, 0.057, 0.06, 0.078, 0)
            box(1.085, a, -0.101, 0.094, 0.027, 0.026, 1)
            for side in (-1, 1):
                box(1.083, a + side * 0.02, -0.106, 0.088, 0.004, 0.01, 5)
    for i in range(12):
        a = i * pi / 6 + 0.061
        box(1.173, a, 0.006, 0.34, 0.047, 0.035, 1)
        box(1.119, a, -0.048, 0.18, 0.115, 0.113, 0)
        box(1.14, a, -0.106, 0.085, 0.08, 0.035, 1)
        box(1.121, a, -0.126, 0.034, 0.04, 0.009, 6)
        box(1.282, a, 0.017, 0.019, 0.41, 0.045, 2)
        for side in (-1, 1):
            for j in range(4):
                k = a + side * (0.081 + j * 0.029)
                box(1.272, k, 0.037, 0.275, 0.034, 0.024, 3)
            box(1.277, a + side * 0.187, 0.036, 0.31, 0.014, 0.047, 1)
            box(1.406, a + side * 0.187, -0.002, 0.023, 0.021, 0.016, 7)
            box(1.11, a + side * 0.035, -0.102, 0.027, 0.014, 0.167, 1)
            box(1.106, a + side * 0.035, -0.217, 0.008, 0.008, 0.09, 0)
            box(1.106, a + side * 0.035, -0.262, 0.008, 0.008, 0.008, 7)
        box(0.98, a, 0.118, 0.16, 0.069, 0.25, 1)
        if i % 3 == 0:
            box(0.844, a, -0.027, 0.289, 0.041, 0.089, 0)
            box(0.788, a, -0.053, 0.148, 0.075, 0.065, 1)
            box(0.744, a, -0.097, 0.014, 0.042, 0.01, 6)
            box(0.741, a, -0.023, 0.174, 0.019, 0.163, 2)
        for j in range(15):
            box(1.186 + 0.005 * j, a + 0.034, -0.068, 0.003, 0.014, 0.035, 1)
    return np.array(parts, "f4")


def setup(g):
    hull = cube()
    pieces = hardware()
    g.add(
        "station",
        HULL,
        VERTEX,
        [
            (g.ctx.buffer(hull), "3f 3f", "base", "direction"),
            (g.ctx.buffer(pieces), "3f 3f 4f/i", "scale", "site", "design"),
        ],
    )
    g.cubes = (len(hull), len(pieces))


def halo(
    g, x, y, radius, attitude, *, spin=0, key=(-1.0, -0.2, 0.4), intensity=0, burst=0
):
    g.ctx.enable(gl.DEPTH_TEST)
    g.ctx.depth_func = "<="
    g.draw(
        "station",
        n=g.cubes[1],
        count=g.cubes[0],
        mode=gl.TRIANGLES,
        origin=(x, y),
        radius=radius,
        attitude=attitude,
        drive=spin,
        key=key,
        flash=intensity,
        breakup=burst,
    )
    g.ctx.disable(gl.DEPTH_TEST)
