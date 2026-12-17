"""Sloop geometry. +X is the bow. Both sail panels share the mast but have different trim."""

from math import cos, pi, sin

import numpy as np
from engine import gl

CAMERA = """
uniform vec3 eye, forward, side, up;
uniform float lens;
vec4 project(vec3 p){
    vec3 d=p-eye;
    float z=dot(forward,d);
    return vec4(vec2(dot(d,side),-dot(d,up))*lens/vec2(1.777778,1),.9998*z-.08,z);
}
"""

VERT = (
    CAMERA
    + """
in vec3 point;
in vec2 uv0;
in float mat;
uniform vec4 boat;
uniform float flip;
out vec3 local,world;
out vec2 texcoord;
flat out float kind,id;
void main(){
    vec3 p=point;
    id=boat.z;
    float t0=t*1.36+id*31.71;
    if(mat==1.||mat==2.){
        float curve=sin(uv0.x*PI)*pow(1.0001-uv0.y,.76);
        float billow=.33+.038*sin(t0*2.-3.*uv0.x-uv0.y*4.);
        p.z+=billow*curve;
        p.z+=.026*uv0.x*(1.-uv0.y)*sin(p.x*7.+t0*5.+p.y*3.);
    }
    if(mat==3.){
        p.z+=sin(t0*6.+point.x*10.)*.068*uv0.x;
        p.y+=.034*sin(t0*7.+point.x*11.)*uv0.x;
    }
    local=p;
    p.yz=turn(.095+.082*sin(t0*1.39))*p.yz;
    p.xy=turn(.027*cos(t0*1.93)+.022*sin(t0*1.07))*p.xy;
    p.y+=.038*sin(t0*1.21)+.026*cos(t0*1.99);
    // Ease the sheets as the fleet turns downwind.
    if(mat<2.5) p.xz=turn(-.87*smoothstep(50.,54.2,t)*(1.-step(59.,t)))*p.xz;
    p*=boat.w;
    p.xz+=boat.xy;
    world=p;
    p.y*=flip;
    texcoord=uv0;
    kind=mat;
    gl_Position=project(p);
}
"""
)

FRAG = """
in vec2 texcoord;
in vec3 local,world;
flat in float kind,id;
uniform float sunup,flip,clock;
uniform sampler2D waves;
out vec4 frag;
float stripe(float d,float w,float aa){return 1.-smoothstep(w-aa,w+aa,abs(d));}
void main(){
    vec3 n=normalize(cross(dFdx(world),dFdy(world)));
    if(n.z<0.)n=-n;
    float u=texcoord.x, v=texcoord.y;
    vec3 amber=vec3(1.18,.224,.016);
    float hero=1.-step(.5,id);
    vec3 c;
    if(kind<2.5){
        float f=kind-1.;
        float h=local.y;
        float back=sat(.43+.4*n.z+.5*n.x-.23*n.y);
        float light=sat(.23+back*.64+.25*u+.27*sin(2.3*h+1.)+.1*sunup);
        float a=length(fwidth(local))*.62;
        // Transmitted light and the shadows of the overlapping luff.
        vec3 orange=mix(vec3(.74,.046,.009),vec3(1.28,.51,.045),light);
        orange+=vec3(.53,.31,.105)*pow(sat(1.-.58*(h-.32)),3.);
        orange+=vec3(.18,.19,.065)*smoothstep(.53,1.,u);
        vec3 silk=mix(vec3(.36,.455,.615),vec3(1.16,.97,.76),.22+.72*light);
        silk*=.95+.14*sunup;
        c=mix(silk,orange,hero);
        c*=.81+.19*smoothstep(0.,.155,u);
        c*=.86+.14*f;
        float vSeam=abs(fract((h+local.x*mix(-.21,.18,f)) *3.16)-.5)/3.16;
        float band=abs(fract((h-local.x*.33)*1.42)-.5)/1.42;
        float seam=stripe(vSeam,.003,a)*.22+stripe(band,.004,a)*.18;
        c*=1.-seam*clamp(.003/a,0.,1.);
        c+=(hash(floor(local.xy*512.))-.5)*.053*clamp(.006/a,0.,1.);
        float edge=min(min(u,1.-u)*(1.01-v)*1.29,v*1.5);
        c+=vec3(1.,.73,.43)*(.18*exp(-edge*36.)+.55*stripe(edge,.006,a));
        // Two narrow telltale bands and a compass rose woven into the mainsail.
        if(f<.5){
            vec2 q=(local.xy-vec2(-.537,1.256))*vec2(1.,.95);
            q=turn(.19)*q;
            float star=min(abs(q.x)*4.+abs(q.y),abs(q.x)+abs(q.y)*4.);
            float d=min(star-.201,abs(length(q)-.119)-.004);
            float mark=1.-smoothstep(-a,a,d);
            float tape=stripe(local.y+.106*local.x-.516,.022,a)+stripe(local.y+.106*local.x-.58,.007,a);
            c=mix(c,vec3(1.45,1.33,.96),hero*(mark*.91+tape*.79));
        }
    }else if(kind==3.)c=vec3(1.53,.24,.018);
    else if(kind==4.)c=mix(vec3(.059,.076,.129),vec3(.38,.135,.052),hero)*(.76+.33*n.y+.32*sin(2.*local.x));
    else if(kind==5.)c=mix(vec3(.91,.84,.73),vec3(1.22,.51,.105),hero);
    else if(kind==6.)c=vec3(.25,.194,.155)+.38*sunup;
    else c=vec3(2.6,1.5,.51);
    float mist=smoothstep(15.,90.,length(world.xz));
    c=mix(c,vec3(.91,.536,.36),mist*.56);
    if(kind==4.){
        float band=stripe(v-.929,.056,fwidth(v))+.7*stripe(v-.753,.018,fwidth(v));
        c=mix(c,mix(vec3(.91,.84,.73),vec3(1.24,.476,.068),hero),sat(band));
        c+=vec3(.26,.14,.092)*pow(sat(1.-v),2.);
    }
    if(flip>0.&&world.y<.34){
        vec2 w=world.xz*vec2(.081,.055);
        float wave=textureLod(waves,w+clock*vec2(.089,.031),0.).r*.074+
                   textureLod(waves,w.yx*.79+clock*vec2(.048,-.068),0.).r*.052;
        float height=world.y-(wave*.81-.034);
        if(height<0.)discard;
        c+=vec3(.72,.82,.87)*exp(-height*36.)*hash(gl_FragCoord.xy);
    }
    frag=vec4(c,1.);
}
"""


def design():
    mesh = []

    def panel(m, nx, ny, fun):
        def at(i, j):
            u, v = i / nx, j / ny
            return (*fun(u, v), u, v, m)

        for j in range(ny):
            for i in range(nx):
                a, b, c, d = at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)
                mesh.extend((a, b, c, a, c, d))

    def rod(p, q, r, m=6):
        start = np.array(p)
        d = np.array(q) - start
        a = np.cross(d, [0, 0, 1])
        a = a / np.linalg.norm(a)
        b = np.cross(d, a) / np.linalg.norm(d)
        panel(
            m,
            5,
            1,
            lambda u, v: (
                start + v * d + r * (a * cos(u * 2 * pi) + b * sin(u * 2 * pi))
            ),
        )

    # Curved leeches and staggered foot angles.
    panel(
        1,
        30,
        38,
        lambda u, v: (
            -0.106 - u * (1 - v) * (1.35 + 0.56 * v),
            0.375 + 2.566 * v + 0.184 * u * (1 - v),
            0.018 + 0.34 * u * (1 - v),
        ),
    )
    panel(
        2,
        23,
        36,
        lambda u, v: (
            -0.022 + u * (1 - v) * (1.598 - 0.14 * v),
            0.313 + 2.29 * v + 0.066 * (1 - u) * (1 - v),
            0.055 + 0.053 * u * (1 - v),
        ),
    )
    panel(
        3,
        23,
        2,
        lambda u, v: (
            -0.074 - 0.575 * u,
            2.99 + 0.14 * (v - 0.5) * (1.0 - u) - 0.025 * u,
            0,
        ),
    )
    rod((-0.069, 0.1, 0), (-0.069, 3.071, 0), 0.017)
    rod((-0.069, 0.354, 0), (-1.49, 0.533, 0.36), 0.016, 5)
    rod((-0.062, 2.69, 0), (1.718, 0.25, 0), 0.005)
    rod((-0.064, 3.004, 0), (-1.591, 0.221, 0), 0.004)
    rod((-0.062, 2.168, 0), (-0.48, 0.2, -0.335), 0.005)
    rod((-0.063, 3.063, 0), (-0.063, 3.09, 0), 0.024, 7)
    for sign in [-1, 1]:

        def hull(u, v, sign=sign):
            x = -1.58 + 3.39 * u - (1 - v) * 0.25 * (u - 0.5)
            z = (
                sign
                * 0.456
                * (1 - u**2)
                * (0.65 + 0.538 * sin(u * pi))
                * (0.56 + 0.44 * v)
            )
            y = -0.194 + (0.361 + 0.12 * u**3 + 0.04 * (1 - u) ** 4) * v
            return x, y, z

        panel(4, 32, 5, hull)

        def rail(x):
            _, h, z = hull((x + 1.58) / 3.39, 1.0)
            return x, h + 0.125, z

        xs = [-1.55, -1.03, -0.46, 0.086, 0.661, 1.19, 1.74]
        for i, x in enumerate(xs):
            p = rail(x)
            rod(p, (x, p[1] - 0.129, p[2]), 0.007)
            if i:
                rod(rail(xs[i - 1]), p, 0.0043)
        panel(6, 32, 1, lambda u, v: (hull(u, 1)[0], hull(u, 1)[1], hull(u, 1)[2] * v))
        for x in [-1.21, -0.94, -0.67, 0.4, 0.64, 0.88]:
            _, _, z = hull((x + 1.58) / 3.39, 0.8)
            rod((x - 0.056, 0.103, z), (x + 0.056, 0.103, z), 0.016, 7)
    panel(
        4,
        1,
        1,
        lambda u, v: (hull(0, v)[0], hull(0, v)[1], hull(0, v)[2] * (2 * u - 1)),
    )
    return np.asarray(mesh, dtype="f4")


def setup(g):
    buf = g.ctx.buffer(design())
    g.add("yacht", FRAG, VERT, [(buf, "3f 2f 1f", "point", "uv0", "mat")])
    g.vertices = buf.size // 24


def fleet(g, camera, boats, sunup, clock, mirror=False):
    g.ctx.enable(gl.DEPTH_TEST)
    for boat in boats:
        g.draw(
            "yacht",
            count=g.vertices,
            mode=gl.TRIANGLES,
            boat=boat,
            sunup=sunup,
            clock=clock,
            waves=1,
            flip=-1 if mirror else 1,
            **camera,
        )
    g.ctx.disable(gl.DEPTH_TEST)
