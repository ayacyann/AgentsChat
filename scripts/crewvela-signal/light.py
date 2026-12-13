"""Volumetric atmosphere, a bundle of travelling glass fibres, and spectral flares."""

import numpy as np
from scipy.interpolate import CubicSpline
from stage import CARD, sat

ROOM = """
in vec2 uv;
out vec4 frag;
uniform sampler2D seedmap;
uniform float light,angle,air,depth,cool,opacity;
uniform vec2 shift;
float cloud(vec2 q){return textureLod(seedmap,q/512.,0.).r;}
void main(){
    vec2 x=uv*vec2(1.77778,1.)-vec2(.88889,.5);
    vec2 q=turn(angle)*x+shift;
    float ambient=cloud(3.6*q+53.+.026*t)*.57+cloud(q*6.56-.037*t)*.21+cloud(q*9.)*.21;
    float y=q.y+.074*sin(q.x*2.+t*.3);
    vec3 cold=mix(vec3(.087,.115,.159),vec3(.068,.208,.348),cool);
    vec3 warm=mix(vec3(.322,.248,.171),vec3(.748,.258,.064),air);
    float rim=bell(vec2((q.x-.62)*1.71,(y-.18)*3.));
    float side=bell(vec2((q.x+.69)*1.93,(y+.14)*2.));
    vec3 c=vec3(.018,.024,.035);
    c+=cold*(.58*side+.067+ambient*.28)*depth;
    c+=warm*rim*(.22+.26*ambient)*depth;
    c+=vec3(.114,.184,.22)*.084*ambient;
    // Defocused light sources on the two sides of the set.
    for(int i=0;i<4;i++){
        float id=float(i);
        vec2 p=q*vec2(6.,6.)+vec2(id*7.9,t*(.032+.006*id));
        vec2 cell=floor(p);
        vec4 v=textureLod(seedmap,(cell+vec2(143.53,237.41))/512.,0.);
        float h=length(fract(p)-mix(vec2(.21),vec2(.79),v.xy));
        float r=.029+.225*pow(v.w,2.);
        float soft=.22+.65*v.x;
        float weight=pow(v.z,8.)*(1.-smoothstep(r*(1.-soft),r*(1.+soft),h));
        c+=mix(cold,warm,v.x)*weight*.68*air*max(rim,side);
    }
    // Silhouettes of huge circular structures, almost out of focus.
    float d=length((q-vec2(.02,.79))*vec2(.72,1.));
    for(int i=0;i<4;i++){
        float z=float(i);
        float a=abs(d-(.86+.069*z));
        c*=1.-.21*exp(-sq((a-.017)*62.));
        c+=mix(cold,warm,sat(q.x+.5))*(.026+.116*rim)*exp(-sq(a*(120.-z*23.)));
    }
    vec3 day=mix(vec3(.848,.854,.883),vec3(.972,.966,.938),.54+.41*q.y-.43*q.x);
    day+=vec3(.196,.183,.166)*bell((q+vec2(.32,.24))*vec2(1.62,2.58));
    day-=vec3(.021,.032,.042)*bell((q-vec2(.5,.25))*vec2(2.6,2.));
    day+=.015*sin(24.*d)*(.61+.39*ambient);
    float across=light+sin(PI*light)*(.71*(uv.x-.5)-.192*(uv.y-.5));
    float glint=exp(-sq((across-.63)/.088))*sin(PI*light);
    vec3 sweep=mix(c,day,smoothstep(.096,.935,across))+
               glint*mix(vec3(.169,.289,.466),vec3(.543,.326,.159),.34+.181*q.y);
    frag=vec4(sweep*opacity,opacity);
}
"""
FLARE = """
in vec2 coord;
uniform vec3 dye;
uniform float glow,ratio,core;
out vec4 frag;
void main(){
    vec2 q=coord*vec2(1.,ratio);
    float d=length(q);
    float base=.014/(.04+d)*exp(-6.7*d);
    float pup=exp(-d*(200./core));
    float slit=bell(q*vec2(2.46,91./core));
    float micro=bell(q*vec2(1.37,305./core));
    float oval=bell(q*vec2(37.,15.)/core);
    vec3 c=dye*(base*2.16+slit*.39+micro*.228+oval*.81)+vec3(3.3,2.86,2.16)*pup;
    c+=(dye+.11)*.021*bell(q*vec2(1.97,6.1));
    frag=vec4(c*glow*(1.-smoothstep(.7,1.,max(abs(coord.x),abs(coord.y)))),0.);
}
"""

STREAM_V = """
uniform sampler2D cloudPath,seedmap;
uniform float edgeSpeed,span,radius,flow,front,rear,amount,scatter;
uniform vec3 hue,accent;
out vec3 color;
out float a;
void main(){
    int i=gl_InstanceID;
    int j=gl_VertexID/2;
    vec4 k=texelFetch(seedmap,ivec2(i%512,i/512),0);
    float q0=float(j)/384.;
    float u=mix(rear,front,q0);
    vec4 point=textureLod(cloudPath,vec2((.5+384.*u)/385.,.25),0.);
    vec4 basis=textureLod(cloudPath,vec2((.5+384.*u)/385.,.75),0.);
    vec2 norm=normalize(basis.xy);
    float phi=k.x*6.28319+u*flow+span*sin(u*14.+k.w*3.14)*.21+t*(.27+k.w*.3);
    float circumference=sin(phi);
    float fraction=pow(k.y,.81);
    float lift=cos(phi)*fraction;
    float depth=1./(1.+point.z/2000.);
    float taper=smoothstep(0.,.087,q0)*(1.-smoothstep(.86,1.,q0)*.92);
    float opening=(.62+.38*sin(q0*5.01+k.z*1.23))*taper;
    float chord=radius*depth*fraction*circumference*opening;
    chord+=radius*(.113+scatter*.58)*sin(k.x*52.71+u*17.+t*1.32)*taper;
    float travel=fract(k.w*3.17+k.x+edgeSpeed*.18);
    float hot=smoothstep(.0,.06,travel)*(1.-smoothstep(.955,1.,travel))*exp(-abs(travel-q0)*324.);
    float head=exp(-sq((q0-.97)*59.));
    float fade=smoothstep(.0,.31,q0)*(1.-smoothstep(.98,1.,q0));
    float soft=abs(lift)*scatter*2.7+abs(point.z*.0025);
    a=float(gl_VertexID%2)*2.-1.;
    float sharp=(.58+.92*pow(k.z,11.)+hot*2.19)*depth;
    float width=sharp+soft;
    vec2 p=point.xy+norm*(chord+a*width);
    gl_Position=vec4(p/vec2(960,540)-1.,0.,1);
    vec3 c=mix(hue,accent,pow(k.z,2.84));
    float power=.018+.14*pow(k.z,6.)+.53*hot+.27*head;
    color=c*power*fade*(.7+.3*sin(phi*5.+k.z*23.))*amount*sharp/width;
}
"""
STREAM_F = """
in vec3 color;
in float a;
out vec4 frag;
void main(){
    frag=vec4(color*exp(-a*a*3.73),0.);
}
"""
COMET_V = """
uniform sampler2D seedmap;
uniform vec2 pos,dir;
uniform vec3 dye;
uniform float energy,speed,spread;
out vec2 v;
out vec3 light;
void main(){
    int i=gl_InstanceID;
    vec4 k=texelFetch(seedmap,ivec2(i%512,i/512+201),0);
    float u=fract(k.x+t*(.126+.644*k.w)*speed);
    float angle=(k.y-.5)*spread;
    vec2 d=turn(angle)*dir;
    vec2 p=pos+d*(u*(.54+.69*k.w)*1378.);
    p.y+=84.*u*u;
    v=vec2(gl_VertexID%2,gl_VertexID/2)*2.-1.;
    float r=1.17+pow(k.z,4.)*4.2;
    p+=d*v.x*(r+5.+u*k.w*37.*speed)+vec2(d.y,-d.x)*r*v.y;
    light=mix(dye,vec3(1.94,1.28,.61),k.z)*energy*pow(1.-u,2.)*sin(u*3.14)*(.37+k.z);
    gl_Position=vec4(p/vec2(960,540)-1.,0.,1);
}
"""
COMET_F = """
in vec2 v;
in vec3 light;
out vec4 frag;
void main(){
    frag=vec4(light*bell(v*vec2(1.51,1.86)),0.);
}
"""


def setup(g):
    g.add("room", ROOM)
    g.add("flare", FLARE, CARD)
    g.add("stream", STREAM_F, STREAM_V)
    g.add("sparks", COMET_F, COMET_V)
    g.pathmap = g.ctx.texture((385, 2), 4, dtype="f4")
    g.pathmap.repeat_x = g.pathmap.repeat_y = False


def room(
    g, light=0, angle=0.1, shift=(0.0, 0.0), air=0.63, depth=1, cool=0.72, opacity=1.0
):
    g.entropy.use(0)
    g.draw(
        "room",
        seedmap=0,
        light=light,
        angle=angle,
        shift=shift,
        air=air,
        depth=depth,
        cool=cool,
        opacity=opacity,
    )


def gleam(g, x, y, power=1.0, size=511, dye=(1.08, 0.45, 0.136), core=1, angle=0.0):
    if power < 0.001:
        return
    g.draw(
        "flare",
        pos=(x, y),
        halfSize=(size, size * 0.436),
        tilt=(0.0, 0.0, angle),
        focal=1800,
        dye=dye,
        glow=power,
        ratio=0.436,
        core=core,
    )


def curve(points):
    p = np.array(points, dtype="f8")
    if p.shape[1] == 2:
        p = np.column_stack((p, np.zeros(len(p))))
    dist = np.r_[
        0.0, np.cumsum(np.maximum(np.linalg.norm(np.diff(p, axis=0), axis=1), 0.1))
    ]
    u = np.linspace(0.0, dist[-1], 385)
    interp = CubicSpline(dist, p, bc_type="natural")
    path = np.zeros((2, len(u), 4), dtype="f4")
    path[0, :, :3] = interp(u)
    deriv = interp(u, 1)
    path[1, :, 0] = -deriv[:, 1]
    path[1, :, 1] = deriv[:, 0]
    return path


def at(data, u):
    p = sat(u) * 384.0
    j = min(int(p), 383)
    a = data[0, j, :2]
    return a + (data[0, j + 1, :2] - a) * (p - j)


def stream(
    g,
    data,
    width=129,
    *,
    count=350,
    start=0,
    end=1,
    flow=19,
    phase=0,
    strength=1,
    hue=(0.96, 0.198, 0.024),
    accent=(1.49, 0.88, 0.34),
    scatter=0.33,
    head=0,
    spread=0.16,
    trail=0,
):
    start, end = sat(start), sat(end)
    if end - start < 0.002 or strength < 0.001:
        return
    g.pathmap.write(data)
    g.pathmap.use(0)
    g.entropy.use(1)
    g.draw(
        "stream",
        count=770,
        n=count,
        cloudPath=0,
        seedmap=1,
        edgeSpeed=phase + g.t,
        span=3.0,
        radius=width,
        flow=flow,
        front=end,
        rear=start,
        amount=strength,
        scatter=scatter,
        hue=hue,
        accent=accent,
    )
    if head or trail:
        x, y = at(data, end)
        gleam(g, x, y, head * strength, 385 + width * 2, dye=hue, core=1.41)
        if trail:
            d = at(data, end - 0.008) - np.array([x, y])
            v = tuple(d / max(np.linalg.norm(d), 0.00001))
            sparks(g, x, y, v, trail * strength, hue, spread)


def sparks(
    g,
    x,
    y,
    direction=(-1.0, 0.0),
    energy=1,
    dye=(1.07, 0.418, 0.064),
    spread=0.27,
    speed=1,
    count=421,
):
    g.entropy.use(0)
    g.draw(
        "sparks",
        n=count,
        pos=(x, y),
        seedmap=0,
        dir=direction,
        dye=dye,
        energy=energy,
        spread=spread,
        speed=speed,
    )
