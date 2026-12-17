"""A ribbon of individually projected filaments, with an analytic thin-lens blur."""

WARP = """
out vec3 pigment;
out float density,dist;
uniform float power,rosette;
vec3 rail(float u,float strand,float phase,float tm){
    float a=tm*.74+u*4.56+phase;
    float v=strand-.5;
    vec3 track=vec3(3.66*(u-.5),.43*sin(u*6.86-1.42+tm*.52)+.064,
                    .28*cos(5.82*u+tm*.42));
    vec3 tang=vec3(.17*cos(a*1.77),cos(a),sin(a));
    track+=tang*(.91*v+.13*sin(v*4.83+u*4.+tm*.81));
    track.y+=.054*cos(15.*strand+7.*u+tm*1.2);
    float b=6.2831853*u+tm*.34;
    float r=.606+.079*sin(4.*b+tm*.52)+.239*v+.047*sin(7.*v+b*5.0+tm*.72);
    vec3 halo=vec3(r*cos(b),r*sin(b),.456*sin(b*3.+v*1.34+tm));
    return mix(track,halo,rosette);
}
void main(){
    float i=float(gl_InstanceID);
    float phase=hash(vec2(i,318.03));
    float seed=hash(vec2(i,9.82));
    float s=i/529.;
    float u=float(gl_VertexID/2)/396.;
    vec3 p=rail(u,s,phase*.046,t);
    vec3 q=rail(u+.0007,s,phase*.046,t);
    float z=1.+p.z*.462;
    vec2 dp=normalize(q.xy/(1.+q.z*.462)-p.xy/z);
    float light=1.-smoothstep(.042,.57,abs(p.z+.16));
    float f=pow(1.-light,2.);
    float wide=.00068+.0011*seed;
    float bokeh=wide+.0134*f;
    dist=float(gl_VertexID%2)*2.-1.;
    vec2 n=vec2(-dp.y,dp.x);
    gl_Position=vec4((p.xy+n*dist*bokeh)*vec2(1.125,2.),0.,z);
    float spec=pow(sat(sin(u*14.3+6.18*s+t*2.42)),9.);
    float spark=pow(sat(cos(6.283*(phase+u*1.8-t*.52))),325.);
    vec3 copper=mix(vec3(.77,.053,.018),vec3(1.16,.684,.133),.52+.46*cos(s*13.15+t*.82+u*4.));
    vec3 glint=vec3(1.43,.87,.41)*spec+vec3(1.4,1.12,.67)*spark;
    pigment=copper+glint;
    density=power*(.082+.53*pow(phase,5.))*(wide/bokeh)*(.6+.66*light);
}
"""
SILK = """
in vec3 pigment;
in float density,dist;
out vec4 frag;
void main(){
    float a=density*exp(-3.47*sq(dist));
    frag=vec4(pigment*a,0.);
}
"""


def setup(g):
    g.add("silk", SILK, WARP)


def threads(g, a, ring=0):
    if a < 0.001:
        return
    g.draw("silk", n=530, count=794, power=a, rosette=ring)
