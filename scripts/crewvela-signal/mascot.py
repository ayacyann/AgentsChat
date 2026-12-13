"""Peel. A little tangerine with a velvet coat and three expressions."""

from math import sqrt

from stage import CARD, rgb, sat

STUDIO = """
in vec2 uv;
uniform vec3 base,tint;
uniform float floorMix;
out vec4 frag;
void main(){
    vec2 z=uv-.5;
    float v=smoothstep(-.68,.95,z.x+.37*z.y+.12*sin(z.y*6.+2.48));
    float light=.2*bell((z+vec2(.28,.2))*vec2(2.7,2.));
    vec3 col=mix(base,tint,v);
    col+=floorMix*(.035*exp(-sq((z.y-.36)*6.))-.045*max(0.,z.y+.2)) + light*.27;
    col-=.028*dot(z,z);
    frag=vec4(col,1);
}
"""
SHADOW = """
in vec2 coord;
uniform float power;
out vec4 frag;
void main(){
    float a=power*(.4*bell(coord*2.4)+.55*bell(coord*vec2(3.4,5.)));
    frag=vec4(vec3(.135,.036,.009)*a,a);
}
"""
LIGHT = """
uniform vec3 dye;
uniform float night,back,spin;
vec3 coat(vec3 n){
    // Two broad softboxes, an edge strip and subsurface colour near the terminator.
    vec3 l=normalize(vec3(-.63,-.84,.68));
    float light=dot(n,l);
    float rim=pow(1.-max(n.z,0.),2.4);
    float band=smoothstep(.35,.87,n.y-.08*n.x+.045*sin(n.x*5.+spin));
    vec3 cream=vec3(1.1,1.025,.91);
    vec3 body=mix(dye,cream,band);
    vec3 nearLight=vec3(1.15,.97,.87)*(.68+.36*light+.095*n.z);
    vec3 c=body*nearLight;
    c.g*=.77+.28*smoothstep(-.7,.96,light);
    c+=vec3(.064,.025,.009)*smoothstep(.48,.95,n.y);
    c+=vec3(.055,.095,.095)*pow(max(0.,light),2.);
    c+=vec3(.39,.28,.31)*rim+vec3(.048,.01,.035)*max(0.,n.x);
    c+=vec3(.15,.09,.07)*smoothstep(.4,1.,n.y);
    c+=vec3(.15,.12,.12)*pow(max(0.,-n.x*.89-n.y*.36),6.);
    vec3 twilight=body*vec3(.68,.39,.54)*(.85+.25*light)
         +vec3(.16,.11,.27)*(.18+.8*max(n.x,0.)+.22*n.z);
    twilight+=vec3(.92,.38,.14)*pow(max(0.,dot(n,normalize(vec3(-.6,-.75,-.05)))),4.);
    twilight+=vec3(.91,.68,.46)*rim*(.77-.58*n.y);
    c=mix(c,twilight,night);
    float halo=pow(1.-max(0.,n.z),2.1);
    vec3 dark=vec3(.024,.021,.057)+dye*.047;
    dark+=halo*mix(vec3(1.9,.63,.075),vec3(.24,.24,.64),smoothstep(-.3,.5,n.x))*(.9-.67*n.y);
    return mix(c,dark,back);
}
"""
SKIN = (
    LIGHT
    + """
in vec2 coord;
out vec4 frag;
void main(){
    vec2 q=coord*1.135;
    float r=dot(q,q);
    if(r>1.)discard;
    vec3 n=vec3(q,sqrt(1.-r));
    vec3 c=coat(n)*.88;
    frag=vec4(c,1);
}
"""
)
HAIR = (
    LIGHT
    + """
uniform vec2 pos,radii;
uniform float width,wind;
out vec2 strand;
out vec3 col;
flat out float density;
uint pcg(uint v) {
    v=v*747796405u+2891336453u;
    uint w=((v>>((v>>28u)+4u))^v)*277803737u;
    return (w>>22u)^w;
}
float r(uint v){return float(pcg(v))*(1./4294967296.);}
void main(){
    uint i=uint(gl_InstanceID)*11u;
    float z=r(i+1u)*1.17-.17;
    float a=r(i+2u)*6.283185;
    vec3 n=vec3(vec2(cos(a),sin(a))*sqrt(1.-z*z),z);
    n.xz=turn(spin)*n.xz;
    if(n.z<-.04){gl_Position=vec4(5.,5.,0.,1.);return;}
    float q=r(i+3u);
    float phi=r(i+4u)*6.283185;
    vec3 tang=vec3(cos(phi),sin(phi),0.);
    float curl=sin(11.*n.x+5.*n.y+1.5*sin(n.y*7.-spin)+spin);
    vec3 brush=vec3(-.21+.28*curl+wind,.6+.32*sin(8.*n.y+spin),0.);
    tang=tang*(.26+r(i+5u)*.71)+brush;
    tang-=dot(tang,n)*n;
    vec3 dir=normalize(n*.9+tang);
    float len=.024+.044*q*q+.043*pow(q,12.);
    vec2 tip=(n*.991+dir*len).xy;
    vec2 root=(n*.983).xy;
    vec2 axis=(tip-root)*radii;
    vec2 side=normalize(vec2(axis.y,-axis.x)+vec2(.0001));
    float u=float(gl_VertexID%2)*2.-1., v=float(gl_VertexID/2);
    vec2 p=pos+mix(root,tip,v)*radii+side*(1.-.66*v)*u*width;
    gl_Position=vec4(p/vec2(960,540)-1.,0,1);
    strand=vec2(u,v);
    float melanin=r(i+6u);
    vec3 tint=coat(n);
    float shine=pow(r(i+7u),5.)*.17;
    vec3 spec=vec3(1.,.84,.69)*(.19+shine)*(.43+.57*v)*pow(melanin,3.);
    col=tint*(.72+.39*melanin+.21*v)+spec*(1.-.86*back);
    density=(.49+.5*r(i+8u))*smoothstep(-.04,.035,n.z);
}
"""
)
PILE = """
in vec3 col;
in vec2 strand;
flat in float density;
out vec4 frag;
void main(){
    float a=density*(1.-smoothstep(.28,1.,abs(strand.x)))*(1.-smoothstep(.74,1.,strand.y));
    frag=vec4(col*a,a);
}
"""
FACE = """
in vec2 coord;
uniform vec2 look;
uniform float roll,blink,smile,opacity;
uniform int style;
out vec4 frag;
float disk(vec2 q,float rad){return 1.-smoothstep(rad-fwidth(q.x)*.7,rad+fwidth(q.x)*.7,length(q));}
float trace(float d, float w,float aa){return 1.-smoothstep(w-aa,w+aa,abs(d));}
float arc(vec2 p,float a,float h,float w,float aa){
    float x=clamp(p.x,-a,a);
    return trace(length(vec2(p.x-x,p.y-h*sq(x/a))),w,aa);
}
void main(){
    vec2 q=turn(roll)*(coord*1.135-look);
    q.x/=1.-.47*sq(look.x);
    float aa=length(vec2(dFdx(q.x),dFdy(q.x)))*.68;
    float s=q.x>0.?1.:-1.;
    vec2 p=vec2(abs(q.x),q.y);
    vec2 e=p-vec2(.252,-.065);
    float bl=blink;
    if(style==3&&s<0.)bl=0.;
    vec2 size=vec2(.091,.123-.111*bl);
    if(style==1)size*=.8;
    vec2 f=e/size;
    float d=length(f);
    float eye=1.-smoothstep(1.-aa/size.y,1.+aa/size.y,d);
    float lash=arc(e-vec2(0,-.013),.076,.032,.016,aa);
    eye=mix(eye,lash,smoothstep(.75,1.,bl));
    float brow=arc(e-vec2(0,-.206+.03*bl),.052,.018,.014,aa);
    float mouth=arc(q-vec2(0,.087+.022*smile),.064+.025*smile,-.048-.018*smile,.015,aa);
    float cheeks=bell((e-vec2(.123,.115))/vec2(.119,.061));
    float shadow=bell(e/vec2(.108,.141))*.61;
    vec3 deep=vec3(.20,.066,.023);
    vec3 coffee=mix(vec3(.125,.038,.015),vec3(.32,.112,.025),smoothstep(-.65,1.,f.y));
    coffee+=vec3(.15,.11,.092)*bell((f-vec2(.14,-.44))/.68);
    coffee+=vec3(.48,.24,.11)*bell((f-vec2(-.14,.76))/vec2(.57,.18));
    float shine=(disk(f-vec2(-.27*s,-.35),.33)+disk(f-vec2(.3*s,.21),.12)*.82)*(1.-smoothstep(.05,.68,bl));
    coffee=mix(coffee,vec3(1.25,1.17,1.07),shine);
    float glasses=0.;
    if(style==1){
        glasses=trace(length(e)-.157,.012,aa);
        glasses=max(glasses,(1.-smoothstep(.093,.1,p.x))*trace(q.y+.084,.011,aa));
    }
    float a=max(max(max(mouth,brow),eye),glasses);
    float shadowAlpha=clamp(cheeks*.34+shadow*.72,0.,1.);
    vec4 result=vec4(mix(deep,vec3(.91,.20,.045),smoothstep(.13,.74,cheeks))*shadowAlpha,shadowAlpha);
    result=result*(1.-a)+vec4(mix(deep,coffee,eye)*a,a);
    frag=result*opacity;
}
"""


def setup(stage):
    stage.add("studio", STUDIO)
    stage.add("shadow", SHADOW, CARD)
    stage.add("peel", SKIN, CARD)
    stage.add("fur", PILE, HAIR)
    stage.add("face", FACE, CARD)


def studio(g):
    # Freeze the lighting direction at the warm reference frame.
    g.draw("studio", base=rgb("fffaf1"), tint=rgb("e2dcd0"), floorMix=1)


def shadow(g, x, y, r, opacity=1):
    g.draw(
        "shadow",
        pos=(x + 0.11 * r, y),
        halfSize=(2.8 * r, 0.47 * r),
        tilt=(0, 0, 0),
        focal=2000,
        power=opacity * 0.63,
    )


def peel(
    g,
    x,
    y,
    r,
    *,
    look=(0, 0),
    tilt=0,
    blink=0,
    smile=0,
    dye="ff7a05",
    style=0,
    squash=1,
    night=0,
    back=0,
    spin=0,
    wind=0,
    face=1,
):
    if (
        r < 1
        or x + r * 1.3 < 0
        or x - r * 1.3 > 1920
        or y - r * 1.4 > 1080
        or y + r * 1.4 < 0
    ):
        return
    radii = (r / sqrt(squash), r * squash)
    common = {
        "pos": (x, y),
        "halfSize": tuple(s * 1.135 for s in radii),
        "tilt": (0, 0, 0),
        "focal": 2000,
    }
    light = {"dye": rgb(dye), "night": night, "back": back, "spin": spin}
    g.draw("peel", **common, **light)
    count = int(max(4000, min(710000, r * 1120)))
    g.draw(
        "fur",
        n=count,
        pos=(x, y),
        radii=radii,
        width=max(0.83, min(1.45, r * 0.0024)),
        wind=wind,
        **light,
    )
    if face > 0:
        g.draw(
            "face",
            **common,
            roll=tilt,
            look=look,
            blink=sat(blink),
            smile=smile,
            style=style,
            opacity=face,
        )
