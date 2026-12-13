"""Vector artwork and optical finishing passes. Logical coordinates are 1920 x 1080, down is +y."""

from collections import OrderedDict
from functools import lru_cache
from math import ceil, cos, pi
from pathlib import Path

import moderngl as gl
import skia as sk

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / "output" / "crewvela-cinema"
OUT.mkdir(parents=True, exist_ok=True)
WHITE = "fffef9"
INK = "18181b"
RED = "e94d0b"
ORANGE = "ff7434"
PURPLE = "7253e4"
SANS, SERIF, LATIN, MONO = "Noto Sans SC", "Noto Serif SC", "Arial", "Cascadia Mono"
TAU = 2 * pi


def sat(x):
    return max(0.0, min(1.0, x))


def smooth(x):
    u = sat(x)
    return u * u * (3 - 2 * u)


def S(a, b, t):
    return smooth((t - a) / (b - a))


def out(x):
    return 1 - (1 - sat(x)) ** 4


def pop(x):
    u = sat(x)
    return 1 - (1 - u) ** 4 * cos(u * 6.8)


def gate(t, a, b, fade=0.28):
    return S(a, a + fade, t) * S(b, b - fade, t)


def mix(a, b, x):
    return a + (b - a) * x


def rgb(code):
    return tuple(v / 255 for v in bytes.fromhex(code))


@lru_cache(None)
def typeface(family, weight):
    face = sk.Typeface.MakeFromName(
        family, sk.FontStyle(weight, 5, sk.FontStyle.kUpright_Slant)
    )
    if face is None or face.getFamilyName() != family:
        raise RuntimeError("Required font missing: " + family)
    return face


def font(size, weight=500, family=SANS):
    f = sk.Font(typeface(family, weight), size)
    f.setSubpixel(True)
    f.setEdging(sk.Font.Edging.kAntiAlias)
    f.setHinting(sk.FontHinting.kNone)
    f.setLinearMetrics(True)
    return f


def paint(color, alpha=1, stroke=0):
    p = sk.Paint(
        Color=sk.ColorSetARGB(round(255 * sat(alpha)), *bytes.fromhex(color)),
        AntiAlias=True,
    )
    if stroke:
        p.setStyle(sk.Paint.kStroke_Style)
        p.setStrokeWidth(stroke)
        p.setStrokeCap(sk.Paint.kRound_Cap)
        p.setStrokeJoin(sk.Paint.kRound_Join)
    return p


class Art:
    glyph_log = set()
    """Vector plates are rasterized only once, including the keycap engravings."""

    def __init__(self, w, h, density=2):
        self.w, self.h = w, h
        self.surface = sk.Surface(ceil(w * density), ceil(h * density))
        self.c = self.surface.getCanvas()
        self.c.clear(0)
        self.c.scale(density, density)

    def rect(self, x, y, w, h, r, color, a=1, stroke=0):
        self.c.drawRoundRect(
            sk.Rect.MakeXYWH(x, y, w, h), r, r, paint(color, a, stroke)
        )

    def dot(self, x, y, r, color, a=1, stroke=0):
        self.c.drawCircle(x, y, r, paint(color, a, stroke))

    def line(self, points, color, width=2, a=1):
        path = sk.Path()
        path.moveTo(*points[0])
        for pt in points[1:]:
            path.lineTo(*pt)
        self.c.drawPath(path, paint(color, a, width))

    def txt(
        self,
        text,
        x,
        y,
        size,
        color=INK,
        weight=500,
        family=SANS,
        align=0,
        track=0,
        a=1,
        stroke=0,
    ):
        Art.glyph_log.add(text)
        f = font(size, weight, family)
        glyphs = f.textToGlyphs(text)
        if 0 in glyphs:
            raise ValueError(f"Missing glyph in {family}: {text}")
        widths = f.getWidths(glyphs)
        total = sum(widths) + track * (len(widths) - 1)
        left = x - total * align
        # Keep common baselines across characters and between type sizes.
        base = y + size * (0.36 if family != SERIF else 0.365)
        p = paint(color, a, stroke)
        for ch, advance in zip(text, widths):
            self.c.drawString(ch, left, base, f, p)
            left += advance + track
        return total

    def pixels(self):
        return self.surface.toarray(
            colorType=sk.ColorType.kRGBA_8888_ColorType,
            alphaType=sk.AlphaType.kPremul_AlphaType,
        )


def label(text, size, color=INK, weight=500, family=SANS, track=0, stroke=0):
    width = sum(
        font(size, weight, family).getWidths(
            font(size, weight, family).textToGlyphs(text)
        )
    )
    w = width + (len(text) - 1) * track
    plate = Art(w + size * 0.48, size * 1.48, min(4, max(1.5, 3800 / (w + size))))
    plate.txt(
        text,
        plate.w / 2,
        plate.h / 2,
        size,
        color,
        weight,
        family,
        0.5,
        track,
        stroke=stroke,
    )
    return plate


GL = "#version 430 core\n"
COMMON = """
uniform float t, aspectScale;
const float PI = 3.14159265;
float sat(float a) {return clamp(a,0.,1.);}
float sq(float a) {return a*a;}
mat2 turn(float a) {float c=cos(a),s=sin(a); return mat2(c,s,-s,c);}
float hash(vec2 p) {
    vec3 q=fract(p.xyx*vec3(.1031,.11369,.13787));
    q+=dot(q,q.yzx+19.19);
    return fract((q.x+q.y)*q.z);
}
float bell(vec2 p) {return exp(-dot(p,p));}
"""
QUAD = """
const vec2 vertex[4]=vec2[4](vec2(-1,-1),vec2(1,-1),vec2(-1,1),vec2(1));
out vec2 uv;
void main(){
    vec2 v=vertex[gl_VertexID];
    gl_Position=vec4(v,0,1);
    uv=v*.5+.5;
}
"""
CARD = """
uniform vec2 pos,halfSize;
uniform vec3 tilt;
uniform float focal;
out vec2 uv;
out vec2 coord;
void main(){
    vec2 v=vec2(gl_VertexID%2,gl_VertexID/2);
    uv=v;
    coord=v*2.-1.;
    vec3 p=vec3(coord*halfSize,0);
    p.yz=turn(tilt.x)*p.yz;
    p.xz=turn(tilt.y)*p.xz;
    p.xy=turn(tilt.z)*p.xy;
    float w=1.+p.z/focal;
    gl_Position=vec4((pos/vec2(960,540)-1.)*w+p.xy/vec2(960,540),0,w);
}
"""
ART = """
in vec2 uv;
uniform float opacity,cut,shine;
uniform sampler2D tex;
out vec4 frag;
void main(){
    vec4 v=texture(tex,uv);
    v.rgb+=shine*v.a*vec3(.9,.96,1)*exp(-sq((uv.x+.12*uv.y-t*.67+.83)*5.));
    frag=v*opacity*smoothstep(-.001,.001,cut-uv.x);
}
"""
ROUND = """
in vec2 coord;
uniform vec2 halfSize;
uniform float radius,blur;
uniform vec4 color;
out vec4 frag;
void main(){
    vec2 q=abs(coord)*halfSize-halfSize+radius+blur*2.;
    float d=length(max(q,0.))+min(max(q.x,q.y),0.)-radius;
    float a=color.a*(1.-smoothstep(-max(.53,1.35*blur),max(.53,1.35*blur),d));
    frag=vec4(color.rgb*a,a);
}
"""

POST = """
uniform sampler2D frame, distances;
uniform float focus, aperture, ao, fringe;
in vec2 uv;
out vec4 frag;
float rangeAt(vec2 p){
    return .085/max(.007,1.-texture(distances,p).r);
}
vec3 film(vec3 x){
    vec3 shoulder=max(vec3(0),x-.875);
    return min(vec3(.875),x)+.125*(1.-exp(-shoulder*8.));
}
vec3 grade(vec3 x){
    return max(vec3(0.),film(x));
}
void main(){
    vec2 pitch=1./vec2(textureSize(frame,0));
    vec3 c=texture(frame,uv).rgb;
    vec2 off=uv-.5;
    float w=rangeAt(uv);
    if(w<6.){
        if(ao>0.){
            vec2 px=vec2(1./1920.,1./1080.);
            float shadow=0.;
            vec2 dir=vec2(.133,.991);
            for(int i=0;i<9;i++){
                float r=pow(1.42,float(i))*.95;
                vec2 v=dir*px*r;
                float a=(w-rangeAt(uv+v))*1810./(r+1.);
                float b=(w-rangeAt(uv-v))*1810./(r+1.);
                float pair=a+b;
                float va=smoothstep(.12,1.3,a)*(1.-smoothstep(3.,12.,abs(a)));
                float vb=smoothstep(.12,1.3,b)*(1.-smoothstep(3.,12.,abs(b)));
                if(a< -180.)pair=b;
                if(b< -180.)pair=a;
                shadow+=(va+vb)*smoothstep(.03,.35,pair);
                dir=mat2(.362,.932,-.932,.362)*dir;
            }
            c*=max(.55,1.-ao*.094*shadow);
        }
        float coc=abs(1./w-1./focus)*aperture;
        float edge=fringe*dot(off,off);
        if (coc>.32){
            vec2 v=vec2(1.,0.);
            float total=1.;
            vec3 sum=c;
            float amount=min(coc,22.);
            for(int i=1;i<=24;i++){
                v=mat2(-.737369,.67549,-.67549,-.737369)*v;
                vec2 xy=uv+v*sqrt(float(i)/24.)*amount*vec2(1./1920.,1./1080.);
                float d=rangeAt(xy);
                vec3 color=texture(frame,xy).rgb;
                float weight=(.82+.18*dot(color,vec3(.299,.587,.114)))*(1.-smoothstep(.0,.12,abs(d-w)));
                sum+=weight*color;
                total+=weight;
            }
            c=mix(c,sum/total,smoothstep(.32,1.2,coc));
        }else if(edge>.01){
            vec2 dx=edge*off*vec2(1./1920.,1./1080.);
            c.rb=mix(c.rb,vec2(texture(frame,uv+dx).r,texture(frame,uv-dx).b),.34);
        }
    }
    c=grade(c);
    float noise=hash(gl_FragCoord.xy+fract(t*7.8123)*231.);
    c+=(noise-.5)*(.005+.008*(1.-smoothstep(.3,.93,c.g)));
    frag=vec4(c,1.);
}
"""


class Stage:
    def __init__(self,width,cache_mb=118):
        self.ctx=gl.create_standalone_context(require=430)
        self.width=width
        self.size=(width,width*9//16)
        print('Studio',self.ctx.info['GL_RENDERER'],self.size,flush=True)
        self.programs={}
        self.art=OrderedDict()
        self.limit=cache_mb*1024**2
        self.resident=0
        self.depth=self.ctx.depth_texture(self.size)
        self.depth.compare_func=''
        self.depth.filter=gl.NEAREST,gl.NEAREST
        self.depth.repeat_x=self.depth.repeat_y=False
        self.target=self.buffer(1,depth=self.depth)
        self.result=self.buffer(1,'f1')
        self.ctx.blend_func=gl.ONE,gl.ONE_MINUS_SRC_ALPHA
        self.add('plate',ART,CARD)
        self.add('box',ROUND,CARD)
        self.add('out',POST)

    def buffer(self,ratio,dtype='f2',depth=None):
        tex=self.ctx.texture(tuple(n//ratio for n in self.size),4,dtype=dtype)
        tex.repeat_x=tex.repeat_y=False
        return self.ctx.framebuffer([tex],depth_attachment=depth)

    def add(self,name,frag,vert=QUAD,inputs=None):
        prog=self.ctx.program(vertex_shader=GL+COMMON+vert,fragment_shader=GL+COMMON+frag)
        self.programs[name]=prog,self.ctx.vertex_array(prog,inputs or [])

    def draw(self,name,*,n=1,count=4,mode=gl.TRIANGLE_STRIP,**params):
        prog,vao=self.programs[name]
        if 't' in prog:prog['t']=self.t
        if 'aspectScale' in prog:prog['aspectScale']=self.width/1920
        for k,v in params.items():prog[k]=v
        vao.render(mode=mode,vertices=count,instances=n)

    def start(self,t):
        self.t=t
        self.target.use()
        self.target.clear(0,0,0,0,depth=1)
        self.ctx.disable(gl.DEPTH_TEST)
        self.ctx.enable(gl.BLEND)
        self.ctx.blend_func=gl.ONE,gl.ONE_MINUS_SRC_ALPHA
        self.ctx.depth_func='<='
        self.ao=.73
        self.focus=1.
        self.aperture=0.
        self.fringe=1.23

    def finish(self):
        self.ctx.disable(gl.BLEND|gl.DEPTH_TEST)
        self.result.use()
        self.target.color_attachments[0].use(0)
        self.depth.use(1)
        self.draw('out',frame=0,distances=1,aperture=self.aperture,focus=self.focus,ao=self.ao,fringe=self.fringe)

    def texture(self,key,make):
        if key not in self.art:
            a=make()
            pixels=a.pixels()
            size=round(pixels.nbytes*4/3)
            while self.art and self.resident+size>self.limit:
                _,(t,_,_,n)=self.art.popitem(last=False)
                self.resident-=n
                t.release()
            tex=self.ctx.texture((pixels.shape[1],pixels.shape[0]),4,pixels)
            tex.repeat_x=tex.repeat_y=False
            tex.build_mipmaps()
            tex.filter=gl.LINEAR_MIPMAP_LINEAR,gl.LINEAR
            self.art[key]=(tex,a.w,a.h,size)
            self.resident+=size
        self.art.move_to_end(key)
        return self.art[key][:3]

    def put(
        self,
        key,
        make,
        x,
        y,
        scale=1,
        alpha=1,
        tilt=(0, 0, 0),
        cut=1.01,
        shine=0,
        focal=1900,
    ):
        if alpha < 0.001 or scale < 0.001:
            return
        tex, w, h = self.texture(key, make)
        tex.use(0)
        self.draw(
            "plate",
            tex=0,
            pos=(x, y),
            halfSize=(w * scale * 0.5, h * scale * 0.5),
            tilt=tilt,
            focal=focal,
            opacity=sat(alpha),
            cut=cut,
            shine=shine,
        )

    def text(
        self,
        text,
        x,
        y,
        size,
        color=INK,
        weight=500,
        family=SANS,
        track=0,
        stroke=0,
        **kw,
    ):
        key = (text, size, color, weight, family, track, stroke)
        self.put(key, lambda: label(*key), x, y, **kw)

    def box(self, x, y, w, h, r, color, a=1, blur=0, tilt=(0, 0, 0), focal=1900):
        if a <= 0 or w <= 0 or h <= 0:
            return
        self.draw(
            "box",
            halfSize=(w * 0.5 + blur * 2, h * 0.5 + blur * 2),
            pos=(x, y),
            focal=focal,
            tilt=tilt,
            radius=min(w * 0.5, h * 0.5, r),
            blur=blur,
            color=(*rgb(color), sat(a)),
        )
