"""A moving flock resolves into an orange, three-dimensional CrewVela wordmark."""

import numpy as np
from rig import move
from stage import LATIN, WHITE, Art, S

BUBBLE = """
in vec4 home;
in vec4 rand;
in vec3 pigment;
uniform float fly,coil,settle,lock,leave,helixAngle,pass;
uniform vec2 logoPos;
uniform float logoScale;
out vec2 q;
out vec3 dye;
out float defocus,opacity;
out float radius;
out float seed;

void main(){
    vec2 quad=vec2(gl_VertexID%2,gl_VertexID/2)*2.-1.;
    float k=rand.x;
    float theta=k*10.45+helixAngle;
    int lane=gl_InstanceID%3;
    float orbit=theta+float(lane)*2.094395;
    float amt=pow(rand.y,.63);
    float a=rand.z*6.283;
    float vol=amt*(139.+83.*sin(2.3*theta));
    vec3 point=vec3((k-.5)*3210.,238.*cos(orbit)+vol*cos(a),675.*sin(orbit)+1.66*vol*sin(a));
    point.xz=turn(.31*sin(helixAngle*.46)+.36)*point.xz;
    point.xy=turn(.24*sin(.44*helixAngle)-.12)*point.xy;
    float w=6.283*k+helixAngle*.39;
    float size=596.+185.*cos(3.*w+helixAngle*.56)+vol;
    vec3 spiral=vec3(size*cos(w),size*sin(w),341.*sin(w*3.+helixAngle)+122.*sin(a)*amt);
    spiral.yz=turn(-.81+.28*cos(helixAngle))*spiral.yz;
    spiral.xy=turn(.7*sin(.6*helixAngle))*spiral.xy;
    float loop=smoothstep(48.07,49.18,t);
    vec3 eight=vec3(612.*cos(w),266.*sin(2.*w),128.*sin(w));
    eight+=vec3(cos(w*2.)*cos(a),sin(w)*cos(a),sin(a))*amt*(89.+34.*sin(w*4.+helixAngle));
    eight.xy=turn(-.018+.028*sin(t*2.))*eight.xy;
    spiral=mix(spiral,eight,loop);
    point=mix(point,spiral,coil);
    float lag=.245*(rand.z*.62+rand.w*.38);
    float resolve=smoothstep(lag,lag+.755,settle);
    point*=1.17-.17*resolve;
    point.x+=((k-.5)*460.+180.)*(1.-fly);
    vec3 toward=home.xyz;
    toward.z+=12.*sin(t*2.63+9.*k)*(1.-lock);
    toward.xz=turn((.15+.8*(1.-resolve))*(1.-lock))*toward.xz;
    toward.yz=turn(-.26*(1.-lock))*toward.yz;
    toward.xy=turn(-.082*(1.-lock))*toward.xy;
    point=mix(point,toward*logoScale,resolve);
    point.y+=sin(resolve*3.141593)*(rand.w-.5)*512.;
    float od=clamp(1.-smoothstep(lag,lag+.75,leave),0.,1.);
    point.xy+=(1.-od)*(1.-od)*vec2(36.*sin(8.*a),33.*sin(a*2.));
    float lens=1520.;
    float persp=lens/max(198.,lens+point.z);
    vec2 p=mix(vec2(960.,540.),logoPos,resolve)+point.xy*persp;
    float sz=5.+19.*pow(rand.w,3.);
    sz=mix(sz,home.w*logoScale,resolve)*persp;
    float visible=smoothstep(0.,.19,fly-.765*rand.x)*od;
    sz*=visible;
    float coc=abs(persp-1.)*(8.+13.*pow(abs(sin(helixAngle*.63)),3.))*(1.-resolve);
    defocus=coc/max(.2,sz);
    opacity=visible*min(1.,sz/(.7*coc+.001));
    seed=rand.w;
    dye=mix(pigment,mix(vec3(1.,.282,.018),vec3(1.,.59,.062),rand.z),smoothstep(.23,.98,resolve));
    radius=max(.05,sz);
    q=quad*(1.15+defocus);
    if(pass>.5){
        p=vec2(p.x+9.,874.+point.z*.137+point.y*.075-114.*resolve);
        p+=q*vec2(3.58,.728)*max(0.,sz);
        opacity*=.016*(1.-smoothstep(.4,.98,settle));
    }else{
        p+=q*radius;
    }
    gl_Position=vec4(p/vec2(960.,540.)-1.,0.,1.);
}
"""
SPHERE = """
in vec2 q;
in float defocus,opacity,radius,seed;
in vec3 dye;
uniform float pass;
out vec4 frag;
void main(){
    float d=length(q);
    if(opacity<=.00005||d>1.15+defocus)discard;
    if(pass>.5){
        float a=opacity*exp(-d*d*2.9);
        frag=vec4(vec3(.19,.068,.02)*a,a);
        return;
    }
    float aa=max(.78/radius,defocus);
    float noise=hash(floor(q*radius*2.));
    float value=opacity*(1.-smoothstep(1.-aa,1.+aa,d+.082*(noise-.5)));
    vec3 norm=vec3(q,sqrt(max(0.,1.-dot(q,q))));
    float light=max(-.41,dot(norm,normalize(vec3(-.45,-.89,.59))));
    vec3 c=dye*(.667+.487*light);
    c+=.35*pow(1.-norm.z,2.5)*vec3(.73,.48,.33);
    c+=vec3(.19,.169,.13)*pow(max(0.,light),5.);
    c+=vec3(.08,.03,.017);
    c=mix(c,.78*dye+.153,sat(defocus));
    c*=1.+(noise-.5)*.23*max(0.,1.-defocus*2.);
    frag=vec4(c*value,value);
}
"""


def setup(g):
    art = Art(1920, 500, 1.0)
    art.txt("CrewVela", 960, 250, 379, WHITE, 700, LATIN, 0.5, -21)
    pix = art.pixels()[:, :, 3]
    rng = np.random.default_rng(621)
    # Loose hexagonal packing on three depth layers.
    rows = []
    for layer, step in [(16, 11), (-2, 11), (-18, 11)]:
        y, x = np.mgrid[45:455:step, 100:1820:step]
        x += ((y // step) % 2) * 5
        x += rng.integers(-3, 4, x.shape)
        y += rng.integers(-3, 4, y.shape)
        mask = pix[y, x] > 127
        xy = np.stack((x[mask] - 960, y[mask] - 250), 1)
        z = layer + rng.normal(0, 5, (len(xy), 1))
        r = rng.uniform(5.2, 9.2, (len(xy), 1))
        rows.append(np.column_stack((xy, z, r)))
    home = np.vstack(rows)
    n = len(home)
    seed = rng.random((n, 4))
    palette = np.array(
        [
            [1.0, 0.36, 0.016],
            [1.0, 0.59, 0.084],
            [0.98, 0.92, 0.82],
            [0.59, 0.46, 0.926],
            [0.147, 0.705, 0.882],
            [1.0, 0.62, 0.22],
        ]
    )
    pigment = palette[
        rng.choice(len(palette), n, p=[0.36, 0.23, 0.15, 0.105, 0.075, 0.08])
    ]
    buf = g.ctx.buffer(np.column_stack((home, seed, pigment)).astype("f4"))
    g.fluff_count = n
    g.add("swarm", SPHERE, BUBBLE, [(buf, "4f 4f 3f/i", "home", "rand", "pigment")])


def chorus(g, t, x=960, y=550, scale=1):
    vals = {
        "fly": S(43.65, 46.51, t),
        "coil": move(t, 46.82, 49.54),
        "settle": S(50.05, 52.87, t),
        "lock": move(t, 52.36, 54.34),
        "leave": S(54.66, 55.96, t),
        "helixAngle": 1.4 * (t - 44) + 1.94 * move(t, 46.2, 48.51),
        "logoPos": (x, y),
        "logoScale": scale,
    }
    for k in [1, 0]:
        g.draw("swarm", n=g.fluff_count, **vals, **{"pass": k})
