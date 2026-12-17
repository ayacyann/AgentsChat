// Each take has a physical exit direction. Sampling the incoming shot on the
// other side of the edge lets the hinge, playhead and lens move across a cut.
uniform sampler2D outgoing,incoming;
uniform float fraction,edge;
uniform int kind;
in vec2 uv;
out vec4 frag;
vec2 px=vec2(1.777778,1.);
vec3 take(sampler2D src,vec2 point){
    return textureLod(src,clamp(point,vec2(.0001),vec2(.9999)),0.).rgb;
}
vec3 push(sampler2D src,vec2 origin,vec2 delta){
    vec3 c=vec3(0.);
    for(int j=0;j<9;j++){
        float u=(float(j)+.5)/9.-.5;
        c+=take(src,origin+delta*u);
    }
    return c/9.;
}
vec3 spin(sampler2D src,float fraction,vec2 pivot,float angle,float power){
    vec2 p=(uv-pivot)*px;
    vec3 sum=vec3(0.);
    float k=pow(fraction,1.66);
    for(int i=0;i<13;i++){
        float v=(float(i)+.5)/13.-.5;
        float t=k*(1.+.48*v);
        vec2 r=rot(angle*t)*p*(1.-power*t);
        sum+=take(src,pivot+r/px);
    }
    return sum/13.;
}
void main(){
    float f=fraction;
    float t=f*f*(3.-2.*f);
    float ring=sin(t*PI);
    vec3 a=take(outgoing,uv);
    vec3 b=take(incoming,uv);
    vec3 violet=vec3(.411,.258,.937);
    vec3 lilac=vec3(.76,.692,1.);
    vec3 lime=vec3(.817,1.,.284);
    vec3 red=vec3(1.,.352,.074);
    vec3 c;
    if(kind==1){
        // Drum surface rolls out, pad bank rolls in along the same arc.
        float turn=edge;
        vec3 p=spin(outgoing,min(1.,t*1.412),vec2(.51,.486),.49*turn,.42);
        vec3 q=spin(incoming,min(1.,(1.-t)*1.412),vec2(.51,.486),-.42*turn,.382);
        float sw=smoothstep(.376,.621,t);
        c=mix(p,q,sw);
    }else if(kind==2){
        // Equaliser curtain, its first edge travels on the accent.
        float n=16.;
        float j=floor(uv.x*n);
        float h=.081*cos(6.*j/n+.54)+.091*sin(2.398*j)+.097*uv.x;
        float offset=1.90*t-.50-h;
        vec2 q=vec2((fract(uv.x*n)-.5)/n*px.x,uv.y-1.+offset);
        float d=q.y+.059-sqrt(max(0.,.059*.059-q.x*q.x));
        float mask=smoothstep(-.006,.004,d);
        float lead=1.-smoothstep(.0,.009,d+.171);
        c=mix(a,b,mask);
        vec3 stripe=(mod(j,4.)==.0?(edge<0.?lime:red):(mod(j,3.)==.0?lilac:violet));
        c=mix(c,stripe,(1.-lead)*(1.-mask));
        c+=stripe*exp(-abs(d+.144)*56.)*.174*ring;
    }else if(kind==3){
        // Accelerating zoom between two framings of the same desktop.
        vec2 pivot=vec2(.484,.316);
        vec3 x=spin(outgoing,min(1.,1.57*t),pivot,0.,.246);
        vec3 y=spin(incoming,min(1.,1.57*(1.-t)),pivot,0.,-.12);
        c=mix(x,y,smoothstep(.287,.632,t));
    }else if(kind==4){
        // Matched horizontal dolly, a curled edge on the incoming panel.
        float d=1.-uv.x+.127*(uv.y-.5)-1.36*t+.18;
        float w=smoothstep(-.003,.003,-d);
        vec3 x=push(outgoing,uv+vec2(t*.561,0.),vec2(.121*ring,0.));
        vec3 y=push(incoming,uv-vec2(.57*(1.-t),.0),vec2(.133*ring,0.));
        c=mix(x*(1.-.54*exp(-max(d,0.)*13.)*ring),y,w);
        c=mix(c,edge>0.?violet:lilac,smoothstep(.0,.003,d)*(1.-smoothstep(.053,.058,d)));
        c=mix(c,vec3(1.),smoothstep(.074,.079,d)*(1.-smoothstep(.081,.085,d))*ring);
    }else if(kind==5){
        // An iris grows from a click in the UI or the centre of the clock.
        vec2 center=edge<0.?vec2(.242,.413):vec2(.695,.512);
        float r=length((uv-center)*px);
        float dist=r-(1.76*t-.09);
        vec3 x=push(outgoing,uv-(uv-center)*.18*t,(uv-center)*.038*ring);
        vec3 y=push(incoming,uv+(.5-uv)*.202*(1.-t),(uv-.5)*.082*ring);
        c=mix(y,x,smoothstep(.0,.005,dist));
        c=mix(c,violet,smoothstep(.00,.003,dist)*(1.-smoothstep(.046,.048,dist)));
        c+=lilac*exp(-sq((dist-.057)*348.))*.58;
    }else if(kind==6){
        // Two instrument leads sweep past the lens and uncover the Bot stage.
        float pos=1.91*t-.415;
        float d=uv.x+.21*uv.y+.127*sin(uv.y*5.2+t*3.)-pos;
        c=mix(b,a,smoothstep(.001,.009,d));
        float redD=abs(d-.047)-.069;
        float purpleD=abs(d+.073)-.059;
        c*=1.-.32*exp(-abs(d)*7.)*ring;
        c=mix(c,red*(.67+sqrt(sat(-redD*15.))*.56),1.-smoothstep(-.003,.007,redD));
        c=mix(c,violet*(.67+sqrt(sat(-purpleD*16.))*.7),1.-smoothstep(-.005,.005,purpleD));
        c+=.18*exp(-sq((purpleD+.039)*133.))*ring;
    }else if(kind==7){
        // A sequence of three offset half-shutters.
        float lane=floor(uv.y*3.);
        float stagger=lane*.092;
        float offset=1.458*t-.131-stagger-.106*uv.y;
        float d=uv.x-offset;
        vec3 x=push(outgoing,uv-vec2(.39*t,.0),vec2(ring*.107,.0));
        vec3 y=push(incoming,uv+vec2(.31*(1.-t),0.),vec2(ring*.157,0.));
        c=mix(y,x,smoothstep(-.004,.004,d));
        c=mix(c,lane==0.?lilac:lane==1.?red:violet,1.-smoothstep(.019,.034,abs(d)));
    }else if(kind==8){
        // The phone display becomes the stage. Keep both edges distinct even
        // at the fastest point in the push, so there is never a double image.
        vec2 center=vec2(.503,.50);
        vec2 halfSize=mix(vec2(-.016,-.089),vec2(1.08,1.65),vec2(t,sqrt(t)));
        vec2 q=abs((uv-center)*px)-halfSize+.071;
        float d=length(max(q,0.))+min(max(q.x,q.y),0.)-.071;
        vec3 x=spin(outgoing,min(1.,t*1.47),center,-.009,.711);
        vec3 y=spin(incoming,1.-t,center,.038,.208);
        c=mix(y,x,smoothstep(-.004,.004,d));
        float bezel=(1.-smoothstep(.012,.021,abs(d)))*smoothstep(.0,.13,f);
        c=mix(c,vec3(.09,.069,.123)+lilac*.81*exp(-sq((d+.006)*313.)),bezel);
    }else if(kind==9){

        vec2 p=(uv-.5)*px;
        float u=length(p);
        float edgeTime=1.22-t*1.64;
        float mask=1.-smoothstep(-.006,.002,edgeTime-u);
        vec3 x=spin(outgoing,t,vec2(.435,.551),.29,.483);
        vec3 y=spin(incoming,1.-t,vec2(.303,.532),-.123,.426);
        c=mix(x,y,mask);
        c=mix(c,vec3(.947,.928,1.),(1.-smoothstep(.008,.069,abs(u-edgeTime)))*ring);
    }else c=mix(a,b,t);
    frag=vec4(c,1.);
}
