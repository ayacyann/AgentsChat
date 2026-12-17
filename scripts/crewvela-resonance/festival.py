"""Paper streamers and chips with individual initial velocity, spin and air drag."""

RIBBON = """
uniform float beat;
out vec4 tint;
out float edge;
out float covered;
float rnd(float n,float k){return hash(vec2(n+2.371,k+9.5));}
void main(){
    float i=float(gl_InstanceID);
    float r=rnd(i,2.),s=rnd(i,3.),h=rnd(i,7.),l=rnd(i,8.);
    float x=(i-2.*floor(i/2.)>.5?1.:-1.);
    float t=(beat-113.93)*.46875-.16*r;
    if(i>243.)t-=1.133;
    float opacity=smoothstep(-.011,.034,t);
    float phase=6.283*r;
    float dragT=1.-exp(-max(t,0.)*1.27);
    vec3 eye=vec3(x*1.09,.67,rnd(i,6.)-.6);
    vec3 vel=vec3(-x*(.18+1.71*s),-1.81-h*2.16,(l-.43)*.83);
    vec3 p=eye+vel*dragT;
    p.y+=1.04*t*max(t,.0);
    p.x+=.176*t*sin(t*2.002+phase);
    p.z+=.054*t*cos(t*3.18+s);
    float depth=1.24+.25*p.z;
    float w=.007+.012*rnd(i,4.);
    float u=float(gl_VertexID/2)/7.;
    float v=2.*float(gl_VertexID%2)-1.;
    float a=(u-.5)*(.52+4.*l);
    vec3 q=vec3(v*.52,(u-.5)*(1.36+1.79*l),.54*sin(a));
    vec3 n=normalize(vec3(.0,.41*cos(a),1.));
    mat2 m=rot((3.66+5.1*s)*t+phase);
    mat2 f=rot((4.+6.04*l)*t+6.783*h);
    q.xz=f*q.xz;
    n.xz=f*n.xz;
    q.xy=m*q.xy;
    n.xy=m*n.xy;
    vec3 base=vec3(.94,.82,.11);
    if(l<.75)base=vec3(.71,.54,1.04);
    if(l<.5)base=vec3(.99,.347,.136);
    if(l<.25)base=vec3(.242,.837,.976);
    float spec=pow(abs(dot(n,normalize(vec3(.24,-.52,.31)))),16.);
    base=base*(.57+.62*abs(n.z))+spec;
    gl_Position=vec4(p.xy+q.xy*w*vec2(1.,1.778),0.,depth);
    vec2 xy=p.xy/depth;
    // Keep faces and the words clear. Most paper passes behind the stage.
    float protect=smoothstep(.6,1.03,abs(xy.x));
    protect=max(protect,(1.-smoothstep(-.83,-.64,xy.y))*.27);
    covered=step(.57,r);
    if(covered>.5)opacity*=protect;
    edge=v;
    tint=vec4(base,opacity*(.63+.36*r));
}
"""
CHIP = """
in vec4 tint;
in float edge,covered;
uniform sampler2D state;
uniform vec2 viewport;
out vec4 frag;
void main(){
    float a=tint.a;
    vec2 uv=gl_FragCoord.xy/viewport;
    float style=texture(state,uv).a;
    if(covered<.5&&style>-.1&&abs(style-3.)>.3)discard;
    a*=smoothstep(.071,.17,uv.y+abs(uv.x-.5)*.46);
    a*=.012+.988*smoothstep(.212,.344,length((uv-vec2(.5,.153))*vec2(.84,1.91)));
    a*=1.-smoothstep(.761,.973,uv.y);
    a*=.93-.3*abs(edge);
    frag=vec4(tint.rgb*a,a);
}
"""


def paper(m, b):
    g = m.g
    if b < 113.78:
        return
    if "confetti" not in g.passes:
        g.register("confetti", CHIP, RIBBON)
    m.flat.use(2)
    g.alpha()
    g.draw("confetti", vertices=16, instances=442, beat=b, viewport=g.size, state=2)
