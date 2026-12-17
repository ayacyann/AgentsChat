// Sea and sky share the same direction for the solar disc and its glitter path.
uniform sampler2D waves, mirror;
uniform float day, clock, fleetSize, lamp;
uniform vec3 sun;
uniform float radius;
in vec2 uv;
out vec4 frag;
float cloud(vec2 p){return textureLod(waves,p/1024.,0.).a;}
float fbm(vec2 p) {
    float val=0., a=.54;
    for(int i=0;i<6;i++){
        val+=a*cloud(p);
        p=mat2(1.71,1.21,-1.21,1.71)*p;
        a*=.518;
    }
    return val;
}
vec3 skyline(vec3 r){
    float nearSun=sat(dot(r,sun));
    float h=max(0.,r.y);
    vec2 sp=vec2(dot(r,vec3(-sun.z,0.,sun.x)),h-sun.y);
    float dl=length(r-sun);
    // Civil twilight to a peach and cerulean dawn.
    vec3 top=mix(vec3(.012,.038,.117),vec3(.126,.347,.582),day);
    vec3 mid=mix(vec3(.129,.31,.481),vec3(.62,.717,.805),day);
    vec3 low=mix(vec3(.404,.633,.765),vec3(1.17,.698,.41),day);
    vec3 atm=mix(mid,top,smoothstep(.012,.51,pow(h,.79)));
    vec3 c=mix(atm,low,exp(-h*16.));
    float glow=exp(-dl*2.93);
    c+=vec3(1.23,.254,.025)*glow*(.09+day*.79);
    c+=vec3(.975,.52,.169)*exp(-dl*7.8)*(.45+day);
    float s=dl-radius;
    c+=vec3(1.72,1.36,.84)*(1.-smoothstep(-.0011,.0011,s))*smoothstep(-radius,.001,sun.y);
    c+=vec3(1.01,.74,.31)*exp(-abs(s)*39.)*day*.47;
    // Multiple fields of stars rather than a plane of identical dots.
    if(day<.85){
        vec2 sky=vec2(atan(r.x,-r.z),asin(clamp(r.y,-1.,1.)));
        for(int i=0;i<3;i++){
            vec2 p=sky*(118.+97.*float(i));
            vec2 cell=floor(p);
            float b=hash(cell);
            vec2 z=fract(p)-vec2(.21+.56*hash(cell+7.13),.21+.56*hash(cell+89.67));
            float sz=.058+float(i)*.054;
            float dotStar=exp(-dot(z,z)/(sz*sz));
            float sparkle=.79+.21*sin(369.*b+t*2.1);
            c+=vec3(1.,.96,.88)*smoothstep(.968,.998,b)*dotStar*sparkle*
                (2.-float(i)*.62)*smoothstep(.01,.26,h)*sat(1.-day*1.5);
        }
    }
    // Windswept, backlit cloud banks with a finer eroded edge toward the sun.
    vec2 p=r.xz*23./(.076+h)+vec2(-clock*.81,clock*.092);
    p.x*=.65;
    float n=fbm(p*.57);
    float plume=fbm(p*.79+6.8*n);
    float clouds=smoothstep(.476,.766,plume+.115*(n-.5))*(.3+.7*day);
    float silver=smoothstep(.46,.55,plume)*(1.-smoothstep(.544,.64,plume));
    vec3 shadow=mix(vec3(.102,.126,.214),vec3(.63,.485,.517),day);
    vec3 tint=mix(shadow,vec3(1.18,.609,.317),sat(glow*1.79+.31-h*.64)*(.24+day));
    c=mix(c,tint,clouds*(.46+.36*smoothstep(0.,.23,h))*(.32+.68*smoothstep(0.,.28,dl)));
    c+=silver*vec3(1.,.56,.294)*(.012+.218*glow)*day;
    // Two misty headlands. The fleet heads for the gap.
    for(int i=0;i<2;i++){
        float ax=sp.x*1.45+float(i)*.18;
        float m=fbm(vec2(ax*18.,7.12+27.*float(i)));
        float hill=(.007+.18*pow(m,1.7))*smoothstep(.08,.85,abs(sp.x))*(1.38-float(i)*.43);
        vec3 rock=mix(vec3(.037,.126,.197),vec3(.261,.267,.347),day);
        c=mix(c,rock+(.37+.56*day)*glow*vec3(1.,.53,.27)+.17*(1.-float(i)),.79*smoothstep(hill+.0007,hill-.0003,h));
    }
    return c;
}
// The three channels are height and two analytic partial derivatives of a
// periodic wave field. Each octave moves at a different phase velocity.
vec3 swell(vec2 x,float lod){
    vec2 w=x*vec2(.081,.055);
    vec3 a=textureLod(waves,w+clock*vec2(.089,.031),max(0.,lod)).rgb;
    vec3 b=textureLod(waves,w.yx*.79+clock*vec2(.048,-.068),max(0.,lod)).rbg;
    return a*vec3(.074,.126,.111)+b*vec3(.052,.084,.060);
}
vec3 ripple(vec2 x,float lod){
    vec2 w=x*vec2(.412,.387);
    vec3 a=textureLod(waves,w+vec2(.216,-.093)*clock,max(0.,lod+1.9)).rgb;
    vec3 b=textureLod(waves,w.yx*4.77+vec2(.438,.211)*clock,max(0.,lod+4.1)).rbg;
    return a*vec3(.007,.071,.065)+b*vec3(.0018,.072,.065);
}
void main(){
    vec2 q=(uv*2.-1.)*vec2(1.777778,-1.);
    vec3 r=normalize(lens*forward+q.x*side+q.y*up);
    if(r.y>=-.0004){frag=vec4(skyline(r),1.);return;}
    float k=eye.y/-r.y;
    float lod=log2(max(.0001,k/(lens*16.*aspectScale)))-log2(max(.087,-r.y))*.74;
    vec3 o=eye;
    float dist=k;
    // Resolve the frontmost crossing from the wave crests toward the troughs.
    dist-=min(k*.74,.225/(-r.y));
    for(int i=0;i<8;i++){
        vec3 xx=o+r*dist;
        float d=xx.y-swell(xx.xz,lod).x;
        dist+=d/(.12-r.y);
    }
    vec3 p=o+r*dist;
    vec3 info=swell(p.xz,lod)+ripple(p.xz,lod);
    vec2 slope=info.yz*.78;
    float wake=0.,foam=0.,torch=0.;
    if(fleetSize>0.){
        float behind=1.4-p.x;
        float w=abs(p.z)-.36-.198*behind-.12*sin(behind*.69);
        float drop=smoothstep(-.5,.8,behind)*exp(-.128*max(0.,behind));
        float trail=smoothstep(0.,1.3,behind)*exp(-max(0.,behind)*.062);
        float ff=cloud(p.xz*102.+20.*clock)*.58+cloud(p.xz*29.-17.*clock)*.42;
        float distWave=w+ff*.52-.2;
        wake=exp(-abs(distWave)*2.38)*drop;
        wake+=.47*exp(-abs(p.z)*1.3)*trail;
        foam=pow(max(0.,ff*1.72),3.)*wake;
        slope.y+=wake*.13*cos(distWave*37.)*sign(p.z);
        torch=exp(-abs(p.z)*.92-abs(p.x)*.65);
    }
    vec3 norm=normalize(vec3(-slope.x,1.,-slope.y));
    vec3 ref=reflect(r,norm);
    float sheen=pow(1.-sat(dot(-r,norm)),3.);
    float h=sat(ref.y);
    vec3 deep=mix(vec3(.009,.044,.099),vec3(.023,.114,.165),day);
    vec3 shallow=mix(vec3(.042,.263,.349),vec3(.078,.336,.372),day);
    vec3 col=mix(deep,shallow,sat(.21+info.x*2.2+.38*slope.y));
    vec3 c0=mix(vec3(.009,.048,.126),vec3(.098,.272,.365),day);
    vec3 c1=mix(vec3(.348,.593,.811),vec3(.973,.789,.689),day);
    float warmth=exp(-length(ref-sun)*3.);
    vec3 sky=mix(c0,c1,exp(-abs(ref.y-.018)*4.61));
    sky+=vec3(1.,.413,.11)*warmth*(.21+day*.94);
    sky*=.71+.19*cloud(ref.xz*81.);
    col=mix(col,sky,.114+.516*sheen);
    float highlight=length(ref-sun);
    vec3 fire=mix(vec3(.37,.785,1.1),vec3(1.22,.786,.34),day);
    col+=fire*(.17*exp(-highlight*10.)+.43*exp(-highlight*27.)
             +1.81*smoothstep(radius*1.22,radius*.57,highlight))*(.4+.92*day);
    col+=vec3(.35,.714,.952)*pow(sat(info.x*5.+.03),3.)*.192;
    if(fleetSize>0.){
        vec2 offset=vec2(dot(side.xz,slope),dot(forward.xz,slope)-info.x*.41);
        vec2 tc=uv+offset*vec2(.138,.203)*min(1.,12./dist);
        vec4 reflected=texture(mirror,tc);
        col=mix(col,reflected.rgb*.91,reflected.a*(.38+.59*sheen));
        col+=vec3(1.,.195,.014)*torch*(.28+.71*sheen);
        col+=vec3(.38,.8,.94)*wake*.16;
        col+=foam*mix(vec3(.47,.852,1.),vec3(1.,.85,.6),day);
        col*=1.-.64*exp(-sq(p.z/.57)-sq(p.x/1.28));
    }
    vec2 ds=(uv-.5)*vec2(1.778,1.);
    float x=ds.x+dot(side.xz,slope)*.34;
    col+=lamp*vec3(1.1,.376,.065)*(.18*exp(-abs(x)*8.)+1.9*exp(-abs(x)*98.))*exp(-2.7*abs(ds.y));
    if(r.y>-.028){
        col=mix(col,skyline(normalize(vec3(r.x,.0002,r.z)))*.88,smoothstep(-.028,0.,r.y)*.93);
    }
    frag=vec4(col,1.);
}
