// Studio softboxes, contact, subsurface edge on the tangerine and lens response.
uniform sampler2D albedo,normalData,spatial,sunDepth;
uniform vec4 contacts[8];
uniform float bands[36];
uniform mat4 shadowProj;
uniform vec3 sun,eye,view;
uniform float ambient,dark,focus,blurPower,lens,resolution,showBeat;
in vec2 uv;
out vec4 frag;
float occlusion(vec3 p,vec3 n,float angle,float scale){
    vec2 d=vec2(cos(angle),sin(angle));
    float sum=0.;
    for(int i=0;i<24;i++){
        float radius=.00052+sq((float(i)+.75)/24.)*.041;
        vec2 v=uv+d*radius*vec2(.5625,1.)*scale;
        vec3 delta=texture(spatial,v).xyz-p;
        float dist=length(delta);
        sum+=max(0.,dot(n,delta)-.00094-.117*dist)/(dist+.003)*max(0.,1.-dist*1.82);
        d=mat2(-.737369,.67549,-.67549,-.737369)*d;
    }
    return exp(-sum*.185);
}
float shadowing(vec3 p,vec3 n,float angle){
    vec3 loc=(shadowProj*vec4(p+n*.0034,1.)).xyz*.5+.5;
    if(any(lessThan(loc.xy,vec2(0)))||any(greaterThan(loc.xy,vec2(1.))))return 1.;
    vec2 d=vec2(cos(angle),sin(angle));
    float blocker=0.,wt=0.;
    float y=loc.z-.000159;
    for(int i=0;i<14;i++){
        float r=.00017+.0148*sq((float(i)+.42)/14.);
        float z=texture(sunDepth,loc.xy+r*d).r;
        float m=step(z,y-r*.47);
        blocker+=max(0.,y-z)*m;
        wt+=m;
        d=mat2(-.737369,.67549,-.67549,-.737369)*d;
    }
    float pen=clamp(blocker/max(1.,wt)*.684,.00051,.042);
    float ndl=sat(dot(n,sun));

    float hit=0.;
    for(int j=0;j<27;j++){
        vec2 off=pen*d*sqrt((float(j)+.5)/27.);
        float z=texture(sunDepth,loc.xy+off).r;
        hit+=smoothstep(-.00027,.00031,z-y+pen*(.17+.46*(1.-ndl)));
        d=mat2(-.737369,.67549,-.67549,-.737369)*d;
    }
    return hit/27.;
}
vec3 lights(vec3 r,float rough){
    vec3 a=normalize(r);
    float tall=dot(a,normalize(vec3(-.74,.46,.37)));
    float w=rough*rough;
    vec3 col=vec3(.071,.083,.129)*(.57+.52*r.y);
    col+=vec3(1.12,1.07,.87)*smoothstep(.71-w*.37,.938,r.y);
    col+=vec3(.561,.618,.842)*pow(sat(dot(r,normalize(vec3(1.,.2,-.52)))),6.);
    col+=vec3(.447,.355,.311)*sq(sat(-r.y));
    col+=vec3(2.8,2.83,2.73)*smoothstep(.924-.25*w,.941,tall);
    col+=vec3(.81,.77,.668)*exp(-sq((r.y-.27)/(.059+.36*w)))*sat(-r.z+.21);
    col+=vec3(.616,.608,.727)*exp(-sq((r.z-.26)/(.074+.28*w)))*sat(r.x-r.y);
    col+=vec3(.57,.47,1.63)*pow(sat(dot(r,normalize(vec3(-.8,.26,-1.)))),11.)*dark;
    return col;
}
vec3 finish(vec3 c){
    c=max(vec3(0.),c);
    vec3 excess=max(vec3(0.),c-.785);
    vec3 film=min(c,vec3(.785))+.242*(1.-exp(-excess*4.13));
    return pow(film,vec3(1./2.2))+.067*excess;
}

vec3 venue(vec2 p){
    float t=showBeat;
    float show=smoothstep(113.12,114.29,t);
    float phase=fract(t+.045)-.045;
    float kick=.25*pow(1.-max(phase,0.),2.63)*smoothstep(-.045,0.,phase)+.75*bands[2];
    vec3 base=vec3(.045,.041,.091);
    base+=vec3(.22,.104,.394)*exp(-sq((p.y-.73)*2.83)-sq((p.x-.5)*2.37))*show;
    base+=vec3(.048,.018,.073)*sin((p.x+.744*p.y)*5.+t*.23);
    base+=vec3(.154,.066,.239)*exp(-sq((p.x-.66)*3.)-sq((p.y-.45)*3.));
    for(int j=0;j<2;j++){
        vec2 q=p;
        q.x=j==0?p.x:1.-p.x;
        vec3 col=j==0?vec3(1.,.331,.117):vec3(.289,.248,1.);
        float heat=exp(-sq((q.x-.11)*3.87)-sq((q.y-.68)*7.96));
        base+=col*heat*(.232+.238*kick)*show;
        for(int k=0;k<4;k++){
            float div=float(k);
            vec2 delta=q-vec2(.057+div*.039,.846);
            float swivel=.093*(div-1.5)+.173*sin(t*1.29+div*.16+float(j)*.49);
            float ax=delta.x+.59*delta.y*swivel;
            float v=length(delta);
            float ray=exp(-sq(ax/(.0015+.044*v)));
            base+=mix(col,vec3(.54,.22,.96),.57)*ray*exp(-v*2.6)*(.43+kick*.29)*show;
        }
    }
    float u=p.x*72.;
    float cell=floor(u);
    float d=abs(fract(u)-.5);
    int index=int(clamp(35.-abs(35.5-cell),0.,35.));
    float val=.012+.055*hash(vec2(cell,1.))+.282*bands[index]+.028*kick;
    float dotBar=(1.-smoothstep(.42,.52,d))*(1.-smoothstep(val,val+.018,abs(p.y-.711)));
    float slat=smoothstep(.09,.23,abs(fract(p.y*164.)-.5));
    base+=vec3(.625,.316,1.1)*dotBar*slat*.291*show;
    // Reserve the headline's contrast against the light rig.
    base*=1.-.61*exp(-sq((p.y-.151)*5.8)-sq((p.x-.5)*4.1));
    return max(base,vec3(.013));
}
void main(){
    vec4 base=texture(albedo,uv);
    if(base.a<-.5){
        vec3 sky=mix(vec3(.971,.958,.924),vec3(.068,.065,.123),dark);
        if(dark>.5)sky=venue(uv);
        frag=vec4(sky,0.);
        return;
    }
    vec4 info=texture(spatial,uv);
    vec4 nm=texture(normalData,uv);
    vec3 p=info.xyz,n=normalize(nm.xyz),v=normalize(eye-p);
    float z=max(.01,dot(view,p-eye));
    float nv=sat(dot(v,n));
    float style=base.a;
    float rough=nm.w;
    float metal=sat(info.w);
    float glow=max(0.,-info.w)*.25;
    vec3 diffuse=pow(max(vec3(0.),base.rgb),vec3(2.2));
    float angle=hash(gl_FragCoord.xy+resolution)*TAU;
    float vis=shadowing(p,n,angle);
    float ao=occlusion(p,n,angle+1.21,clamp(lens*4.6/z,.41,2.2));
    float ndl=sat((dot(sun,n)+.244)/1.244);
    float wrap=smoothstep(-.9,1.,n.y);
    vec3 hemi=mix(vec3(.278,.216,.197),vec3(.379,.418,.526),wrap);
    hemi+=vec3(.083,.095,.124)*sat(n.z);
    vec3 rim=vec3(.58,.614,.812)*pow(sat(dot(n,normalize(vec3(.636,.36,-.876)))),2.75);
    vec3 key=vec3(1.,.954,.888)*(.839*ndl*vis);
    vec3 light=hemi*ao*ambient+rim*ao+key*(.36+.64*ao);
    if(dark>0.){
        vec3 side=vec3(.525,.239,1.61)*pow(sat(dot(n,normalize(vec3(.836,.25,-.45)))),2.);
        vec3 gel=vec3(1.53,.47,.18)*pow(sat(dot(n,normalize(vec3(-.65,.34,-.81)))),2.);
        light=mix(light,light*vec3(.63,.53,.73)+ao*(side+gel),dark);
    }
    vec3 rc=reflect(-v,n);
    float fres=pow(max(0.,1.-nv),4.810);
    vec3 spec=lights(rc,rough)*mix(vec3(.053+.697*fres),mix(diffuse,vec3(.99),fres),metal);
    spec*=mix(1.-rough*.81,.747,metal)*ao*(.36+.64*vis);
    vec3 halfway=normalize(v+sun);
    float sheen=pow(sat(dot(halfway,n)),2./max(.006,sq(rough)))*vis*ao;
    vec3 c=(1.-.65*metal)*diffuse*light+spec+sheen*(1.-rough)*.068;
    if(style==1.){
        // Diffuse, pearlescent microfibres with light transmitted at grazing angles.
        float edge=sq(1.-nv);
        vec3 warm=vec3(1.,.49,.11);
        c=diffuse*(light+.094*ao)+spec*.37+vec3(.072,.042,.012)*ndl;
        c+=edge*(.546+.26*ndl)*warm*ao;
        c+=pow(1.-nv,5.)*vec3(1.46,.923,.586)*ao;
    }
    if(style==3.){
        float stripe=smoothstep(-.71,.89,uv.x*.38+uv.y*.77);
        vec3 grad=mix(vec3(1.04,1.015,1.01),vec3(.871,.877,.895),stripe);
        vec3 dust=vec3(.010,.012,.024)*dark;
        c=diffuse*grad*(.571+.446*vis)*pow(ao,1.66)+dust;
        c+=dark*vec3(.063,.03,.073)*exp(-sq((p.z+2.9)*.37));
        c+=dark*vec3(.056,.027,.008)*exp(-dot(p.xz,p.xz)*.074);
    }
    if(n.y>.4){
        for(int j=0;j<8;j++){
            vec4 q=contacts[j];
            if(q.w<.0001)break;
            vec3 dx=(p-q.xyz)/q.w;
            float blob=exp(-1.9*dot(dx.xz,dx.xz)-9.*sq(dx.y));
            c*=1.-.76*blob*sat(n.y);
        }
    }
    if(style==5.)c=diffuse*ao;
    if(glow>0.)c=mix(c,diffuse*(.71+glow),sat(.4+.77*glow));
    float rad=blurPower*abs((z-focus)/max(z,.11));
    vec3 finalColor=finish(c);
    if(style==3.){
        float cyc=smoothstep(1.09,3.9,z/max(1.,focus));
        vec3 sky=mix(vec3(.971,.958,.924),vec3(.068,.065,.123),dark);
        finalColor=mix(finalColor,sky,cyc);
        if(dark>.5){
            float mask=smoothstep(1.014,1.45,z/max(1.,focus));
            finalColor=mix(finalColor*.63,venue(uv),mask);
        }
    }
    frag=vec4(finalColor,min(22.,rad));
}
