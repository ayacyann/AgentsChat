"""A fictional world at first light. All surface data is synthesized on the GPU."""

import numpy as np

NOISE = """
uniform sampler2D seedmap;
float noise(vec2 p){
    vec2 a=fract(p);
    return textureLod(seedmap,(floor(p)+a*a*(3.-2.*a)+.5)/512.,0.).r;
}
float fbm(vec2 p,int n){
    float b=.49,h=0.;
    mat2 r=mat2(.8,.6,-.6,.8);
    for(int i=0;i<n;i++){
        h+=b*noise(p);
        p=r*p*2.021+19.73;
        b*=.505;
    }
    return h;
}
"""
SYNTHESIS = (
    NOISE
    + """
in vec2 uv;
out vec4 frag;
void main(){
    vec2 p=uv*vec2(16.,10.);
    vec2 v=vec2(fbm(p*1.52,6),fbm(p*2.7-67.,5));
    vec2 q=p+v*1.83;
    vec2 curl=vec2(sin(q.y*4.3+q.x*2.1),cos(q.x*4.6-q.y*2.41));
    float mask=fbm(p*.87+.5*curl+v*1.46,8);
    float land=smoothstep(.433,.484,mask);
    float banks=exp(-abs(mask-.44)*48.);
    float mountain=pow(fbm(q*5.3+v,6),2.);
    float city=pow(sat((fbm(q*8.+3.32*v,6)-.39)*2.4),1.64);
    float metropolis=pow(sat((noise(p*72.)-.53)*2.),3.);
    float population=(city+.4*metropolis)*land*(.3+2.1*banks);
    vec2 weather=p*.79+vec2(74.,-91.);
    float cirrus=fbm(weather*2.+v,5);
    vec2 direction=turn(4.8*cirrus)*vec2(.683,.307);
    weather+=direction+.29*curl;
    float vapour=fbm(weather+vec2(.28,-.55)*cirrus,8);
    float cloud=smoothstep(.404,.705,vapour+.12*(cirrus-.52));
    cloud=sat(cloud*(.43+fbm(weather*18.,6)*1.25));
    frag=vec4(land*(.33+1.07*mountain),population,cloud,banks);
}
"""
)

SPACE = (
    NOISE
    + """
in vec2 uv;
out vec4 frag;
uniform sampler2D globe;
uniform vec2 center,sun;
uniform float radius,roll,yaw,brightness,density,offset,spin,starLevel;
vec2 sphereUV(vec3 n){
    n.yz=turn(-.81)*n.yz;
    n.xz=turn(.323+yaw)*n.xz;
    return vec2(atan(n.x,n.z)/(2.*PI),asin(clamp(n.y,-1.,1.))/PI)*.844+vec2(.51,.49);
}
vec3 space(vec2 p){
    vec2 z=turn(-.451+roll)*p+vec2(.2*offset,.042);
    vec2 u=z*3.31;
    float warp=fbm(u*1.14+81.,4);
    float g=fbm(u+vec2(warp,-warp)*1.22,6);
    float lane=exp(-sq((z.y+warp*.3-.18)*3.15));
    vec3 c=vec3(.008,.012,.026);
    vec3 gal=mix(vec3(.126,.247,.43),vec3(.44,.265,.186),smoothstep(.35,.95,warp));
    c+=gal*(.18+lane)*pow(sat(g*1.49-.31),2.6)*density;
    c+=vec3(.053,.084,.135)*bell((z-vec2(.1,.23))*vec2(1.48,2.97));
    for(int i=0;i<3;i++){
        float scale=42.*(1.+float(i)*1.534);
        vec2 f=z*scale;
        vec2 id=floor(f);
        vec4 a=textureLod(seedmap,(id+.5)/512.,0.);
        vec2 v=(fract(f)-mix(vec2(.14),vec2(.86),a.xy))*(1080./scale);
        float k=pow(a.z,14.);
        float power=(1.+2.1*lane)*(.031+.96*k)*(.78+.22*cos(a.x*24.+t*1.4));
        float core=.35+.6*pow(a.w,5.)+.26*k;
        vec3 dye=mix(vec3(.52,.72,1.),vec3(1.05,.831,.694),a.w);
        float d=dot(v,v);
        c+=starLevel*dye*power*(exp(-d/(core*core))+.088*exp(-d/(7.2*core*core)));
    }
    return c;
}
vec3 glass(vec2 p,vec2 sunScreen){
    vec2 r=p-sunScreen;
    float d=length(r);
    float flare=.0041/(.0051+d);
    vec3 c=vec3(1.,.366,.104)*flare*.9;
    c+=vec3(1.,.423,.166)*.082*bell(r*vec2(1.85,7.3));
    c+=vec3(1.,.55,.245)*.28*bell(r*vec2(2.17,131.));
    c+=vec3(.36,.64,1.)*.133*bell(r*vec2(1.32,393.));
    c+=vec3(1.96,1.26,.74)*exp(-d*68.);
    c+=vec3(4.1,3.,2.)*exp(-d*257.);
    vec2 q=p+sunScreen*.67;
    c+=vec3(.15,.265,.566)*.19*exp(-sq((length(q)-.092)/.023));
    c+=vec3(.06,.18,.36)*.24*bell((p+sunScreen*.224)*vec2(12,43));
    return c;
}
void main(){
    vec2 dim=vec2(1920.,1080.);
    vec2 pix=uv*dim;
    vec2 ndc=(pix-.5*dim)/1080.;
    vec2 d=(pix-center)/radius;
    float height=length(d)-1.;
    vec2 dir=normalize(d);
    vec2 l=(sun-center)/radius;
    float along=max(dot(dir,normalize(l)),0.);
    float lit=pow(along,33.);
    vec3 sky=space(ndc);
    float band=max(.0013,520./radius*.004);
    vec3 blue=vec3(.088,.406,.91);
    vec3 amber=vec3(1.15,.449,.088);
    vec3 atmospheric=blue*(.45+.955*pow(along,9.));
    vec3 light=mix(atmospheric,amber,lit*.96);
    vec3 result=sky;
    if(height<.29){
        float H=max(0.,height);
        vec3 haze=.84*exp(-H*52.)*light+.16*atmospheric*exp(-H*11.);
        haze+=light*1.32*exp(-H*320.);
        float tz=sqrt(max(.0,1.-dot(d,d)));
        vec3 n=normalize(vec3(d,tz));
        vec2 u=sphereUV(n)+vec2(spin,.0);
        float mip=clamp(log2(2330./(radius*aspectScale))*.54-.76,.0,2.85);
        vec4 terrain=textureLod(globe,u,mip);
        vec2 w=u+vec2(.018+spin*.71,.038);
        float cloud=textureLod(globe,w,mip).b;
        float high=textureLod(globe,w*1.483-.231,mip).b;
        cloud=sat(.96*cloud+.26*high*high);
        float edge=textureLod(globe,w-vec2(.00055,.0004),mip).b-cloud;
        float ridge=fbm(u*530.,4);
        vec3 sunDir=normalize(vec3(normalize(l),-1.89));
        float dusk=dot(n,sunDir);
        float day=smoothstep(-.21,.142,dusk);
        float sunlit=sat(day-.8*max(0.,edge));
        vec3 ocean=mix(vec3(.005,.025,.068),vec3(.047,.151,.222),terrain.r);
        vec3 ground=mix(ocean,vec3(.071,.174,.283),sat(terrain.r*ridge));
        vec3 lightColour=mix(vec3(.232,.52,.994),vec3(1.58,.72,.265),lit);
        vec3 c=ground*(.26+2.2*sunlit);
        c+=.33*lightColour*pow(sat(dot(reflect(-sunDir,n),vec3(0,0,1))),15.)*(1.-terrain.r);
        vec3 vapor=(vec3(.062,.127,.208)*(.72+.48*ridge)+1.14*lightColour*sunlit);
        vapor*=sat(1.03-1.94*edge);
        c=mix(c,vapor,cloud);
        float urban=terrain.g;
        float shards=noise(u*5302.);
        float flake=pow(sat(shards*1.65-.47),6.);
        float points=urban*flake*(.45+.5*noise(u*1780.));
        vec3 lights=mix(vec3(1.97,.69,.14),vec3(1.337,1.137,.827),smoothstep(.4,.82,shards));
        c+=lights*(points*2.98+.19*urban)*(1.-.8*cloud)*(1.-day);
        c+=light*(.16+.28*lit)*exp(-tz*3.8);
        c+=atmospheric*exp(-tz*9.)*.65;
        float fresnel=1.-smoothstep(-.002,.00043,height);
        result=mix(sky+haze,c,fresnel);
        result+=light*(.54+.45*lit)*exp(-abs(height)/(band*2.5));
    }
    float visibility=smoothstep(-.023,.017,length(l)-1.);
    result+=glass(ndc,(sun-.5*dim)/1080.)*brightness*visibility;
    result+=vec3(.922,.314,.072)*.22*bell((pix-sun)/vec2(417.,86.))*brightness;
    frag=vec4(result,1.);
}
"""
)

MOTES = """
uniform sampler2D seedmap;
uniform float drift,drive,strength;
out vec2 q;
out vec3 color;
void main(){
    uint id=uint(gl_InstanceID);
    vec4 a=texelFetch(seedmap,ivec2(id%512u,id/512u),0);
    vec2 s=vec2(gl_VertexID%2,gl_VertexID/2)*2.-1.;
    float z=fract(a.z+.71*a.y-drift*.134)*2.5+.11;
    vec2 loc=(a.xy-.5)*vec2(3240.,1970.);
    loc=turn(.022*drift)*loc;
    vec2 p=vec2(960.,540.)+loc/z;
    vec2 dir=normalize(loc+.01);
    float lengthen=length(loc)*drive*.011/(z*z);
    float r=1.2+2.1*pow(a.w,9.)+.43/z;
    float defocus=1.3*abs(1.-1./z);
    float rad=r+defocus+lengthen;
    float k=strength*pow(a.w,2.74)*smoothstep(.13,.67,z)*(1.-smoothstep(1.81,2.58,z));
    color=mix(vec3(.208,.59,1.4),vec3(1.51,.61,.168),a.x)*k*r/(r+defocus);
    gl_Position=vec4((p+s.x*dir*rad+s.y*vec2(dir.y,-dir.x)*(r+defocus))/vec2(960,540)-1.,0.,1);
    q=s;
}
"""
MOTES_F = """
in vec2 q;
in vec3 color;
out vec4 frag;
void main(){frag=vec4(color*bell(q*1.91),0);}
"""


def setup(g):
    rng = np.random.default_rng(674)
    g.entropy = g.ctx.texture(
        (512, 512), 4, rng.integers(0, 256, size=(512, 512, 4), dtype="u1")
    )
    g.add("synth_globe", SYNTHESIS)
    g.add("space", SPACE)
    g.add("dust", MOTES_F, MOTES)
    g.planet_tex = g.ctx.texture((4096, 2560), 4)
    fbo = g.ctx.framebuffer([g.planet_tex])
    fbo.use()
    g.entropy.use(0)
    g.t = 0
    g.draw("synth_globe", seedmap=0)
    g.planet_tex.build_mipmaps()
    fbo.release()


def exterior(
    g,
    t,
    c=(919, 2313),
    r=1602,
    sun_x=1341,
    sun_height=12,
    yaw=0.052,
    roll=0.18,
    glow=1.26,
    stars=0.95,
    haze=0.97,
    offset=0,
    spin=0,
):
    g.entropy.use(0)
    g.planet_tex.use(1)
    sy = c[1] - max(0, r * r - (sun_x - c[0]) ** 2) ** 0.5 - sun_height
    g.draw(
        "space",
        seedmap=0,
        globe=1,
        center=c,
        radius=r,
        sun=(sun_x, sy),
        yaw=yaw,
        roll=roll,
        brightness=glow,
        density=haze,
        offset=offset,
        spin=0.003 * t + spin,
        starLevel=stars,
    )


def dust(g, travel, power=0.53, speed=1):
    g.entropy.use(0)
    g.draw("dust", seedmap=0, drift=travel, drive=speed, strength=power, n=5407)
