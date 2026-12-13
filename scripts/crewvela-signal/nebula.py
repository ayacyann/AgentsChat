"""Logarithmic spiral with an inclined, dusty disk and a core of warm starlight."""

from math import cos

import light
import numpy as np

FIELD = """
in vec4 orbit;
in vec4 material;
uniform vec2 center;
uniform float radius,spin,inclination,roll,bright,stretch,focus,squeeze,expansion;
out vec2 uv;
out vec3 pigment;
void main(){
    vec2 q=vec2(gl_VertexID%2,gl_VertexID/2)*2.-1.;
    float radial=orbit.x;
    float phase=orbit.y+spin*(.893+.18/sqrt(radial+.11));
    vec3 p=vec3(radial*cos(phase),radial*sin(phase),orbit.z);
    p.x+=.015*sin(p.y*28.+orbit.w+t*.67);
    p.xy*=1.+expansion*(.41+.87*material.y);
    p.z+=.023*cos(phase*2.+spin)+expansion*(material.z-.5)*.77;
    p.yz=turn(inclination)*p.yz;
    p.xy=turn(roll)*p.xy;
    float perspective=2270./max(350.,2270.+p.z*radius);
    vec2 coords=p.xy*perspective*radius;
    vec2 direction=normalize(coords+vec2(.0001));
    float blink=.76+.24*sin(t*2.+phase*43.+orbit.w);
    float sz=material.x*perspective*clamp(radius/520.,.4,1.89);
    float coc=abs(p.z+focus)*squeeze*7.*perspective;
    float realSize=sqrt(sz*sz+coc*coc);
    float tail=stretch*length(coords)*(.01+.018*material.z);
    vec2 v=direction*q.x*(realSize+tail)+vec2(direction.y,-direction.x)*q.y*realSize;
    gl_Position=vec4((center+coords+v)/vec2(960,540)-1.,0,1);
    float shadow=.79+.21*cos(phase*6.-radial*5.);
    vec3 heat=mix(vec3(1.01,.34,.064),vec3(1.124,.714,.42),material.y);
    vec3 cold=mix(vec3(.125,.299,.83),vec3(.64,.841,1.52),material.y);
    float variation=smoothstep(.18,.69,radial+.19*cos(3.*phase)+.18*material.w);
    vec3 c=mix(heat,cold,variation);
    float fade=smoothstep(-.08,.05,radial)*(1.-smoothstep(.73,1.23,radial));
    pigment=c*bright*material.w*shadow*blink*sq(sz/realSize)*fade;
    uv=q;
}
"""
DYE = """
in vec2 uv;
in vec3 pigment;
out vec4 frag;
void main(){
    float r2=dot(uv,uv);
    if(r2>1.)discard;
    frag=vec4(pigment*(.78*exp(-r2*6.23)+.22*exp(-r2*2.5)),0.);
}
"""
FOG = """
in vec2 uv;
out vec4 frag;
uniform vec2 center;
uniform sampler2D seedmap;
uniform float radius,roll,spin,bright,flatness;
float sampleDust(vec2 x){return textureLod(seedmap,x/512.,0.).x;}
void main(){
    vec2 q=turn(-roll)*(uv*vec2(1920,1080)-center)/radius;
    q.y/=flatness;
    float r=length(q)+.001;
    float angle=atan(q.y,q.x);
    vec2 v=turn(-spin+3.7*log(.11+r*1.89))*q;
    float arms=cos(4.*atan(v.y,v.x));
    float f=.0;
    for(int i=0;i<6;i++){
        float j=pow(2.23,float(i));
        f+=pow(.54,float(i))*sampleDust(v*8.4*j+17.04);
    }
    float brightness=pow(sat(.74+.096*arms-.47*r),3.6)*sat(f-.15);
    vec3 dust=mix(vec3(1.4,.56,.168),vec3(.092,.29,.73),smoothstep(.22,.56,r));
    vec3 c=brightness*dust;
    c+=vec3(.92,.381,.091)*exp(-r*8.57)*(.25+.69*f);
    c+=vec3(1.2,.9,.63)*exp(-r*29.);
    frag=vec4(c*bright,0);
}
"""


def setup(g):
    rng = np.random.default_rng(1501)
    clusters = 12040
    n = clusters * 16
    # Correlated star groupings give the arms ragged edges, rather than rings of dots.
    spread = rng.random(clusters)
    radius = np.repeat(rng.power(1.38, clusters), 16)
    radius = np.maximum(0.002, radius + rng.normal(size=n) * 0.025)
    tight = np.repeat(spread, 16)
    phase = np.repeat(rng.integers(0, 4, clusters) * np.pi / 2, 16) - 3.7 * np.log(
        0.11 + radius * 1.89
    )
    phase += (
        np.repeat(rng.normal(size=clusters) * (0.095 + 0.56 * spread**2), 16)
        + rng.normal(size=n) * 0.028
    )
    z = rng.normal(size=n) * (0.016 + 0.109 * tight**3)
    magnitude = rng.random(n)
    rad = 0.74 + 1.23 * magnitude + 4 * magnitude**48
    power = 0.009 + 0.04 * rng.random(n) + 0.29 * magnitude**27
    # Some escape the centre plane and come into foreground focus during the dive.
    z += 0.63 * rng.normal(size=n) * magnitude**34
    points = np.column_stack(
        (radius, phase, z, rng.random(n) * 70.0, rad, rng.random(n), tight, power)
    ).astype("f4")
    g.stars_n = n
    g.add(
        "galaxy", DYE, FIELD, [(g.ctx.buffer(points), "4f 4f/i", "orbit", "material")]
    )
    g.add("starsky", FOG)


def galaxy(
    g,
    x,
    y,
    r,
    spin,
    angle=0.91,
    roll=-0.24,
    power=1.02,
    focus=0,
    blur=1,
    drive=0.01,
    scatter=0,
):
    if power < 0.001:
        return
    g.entropy.use(0)
    g.draw(
        "starsky",
        seedmap=0,
        center=(x, y),
        radius=r,
        roll=roll,
        spin=spin,
        bright=power,
        flatness=max(0.22, cos(angle)),
    )
    g.draw(
        "galaxy",
        n=g.stars_n,
        center=(x, y),
        radius=r,
        spin=spin,
        inclination=angle,
        roll=roll,
        bright=power,
        focus=focus,
        squeeze=blur,
        stretch=drive,
        expansion=scatter,
    )
    light.gleam(
        g, x, y, 0.63 * power, r * 0.97, (1.35, 0.657, 0.188), 1.19, angle=roll * 0.35
    )
