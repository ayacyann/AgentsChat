"""Multi-pass studio camera, area shadows, diffuse contact and depth of field."""

from math import cos, sin

import moderngl as gl
import numpy as np
from meter import meter
from model import GEOMETRY, Solid, hoop, unit
from timing import HERE

MESH = """
in vec3 vtx,norm;
in vec3 xAxis,yAxis,zAxis,center;
in vec4 box,colorIn,material,tile;
uniform mat4 projection;
uniform int lit;
uniform vec2 jitter;
out vec3 pos,N,modelPos;
flat out vec4 tint,properties,st;
void main(){
    mat3 uvw=mat3(xAxis,yAxis,zAxis);
    vec3 src=vtx*(box.xyz-box.w)+norm*box.w;
    modelPos=src/box.xyz;
    vec3 normal=box.w>.0?norm:norm/box.xyz;
    N=normalize(uvw*(normal/vec3(dot(xAxis,xAxis),dot(yAxis,yAxis),dot(zAxis,zAxis))));
    pos=uvw*src+center;
    vec4 clip=projection*vec4(pos,1.);
    if(lit==1)clip.xy+=clip.w*jitter;
    gl_Position=clip;
    tint=colorIn;
    properties=material;
    st=tile;
}
"""
SURFACE = """
in vec3 pos,N,modelPos;
flat in vec4 tint,properties,st;
uniform sampler2DArray sprites;
uniform int lit;
layout(location=0) out vec4 albedo;
layout(location=1) out vec4 normalData;
layout(location=2) out vec4 spatial;
void main(){
    if(lit==0)return;
    vec4 base=tint;
    vec3 n=normalize(N);
    float m=properties.x;
    float glow=properties.y;
    float style=properties.z;
    float spec=base.a;
    if(properties.w>=0.){
        vec2 tc=st.xy+(modelPos.xy*vec2(.5,-.5)+.5)*st.zw;
        vec4 a=texture(sprites,vec3(tc,properties.w));
        if(a.a<.46)discard;
        base.rgb*=a.rgb/max(.01,a.a);
    }
    if(style==1.){
        float l=smoothstep(-.96,-.294,modelPos.y+.059*modelPos.x);
        float cheeks=exp(-sq((abs(modelPos.x)-.44)*6.1)-sq((modelPos.y+.087)*10.1))*max(0.,modelPos.z);
        base.rgb=mix(vec3(1.,.975,.89),base.rgb,l);
        base.rgb=mix(base.rgb,vec3(1.08,.205,.051),.639*cheeks);
        base.rgb+=vec3(.103,.049,.006)*modelPos.y;
        float textureNoise=hash(floor(modelPos.xy*460.));
        base.rgb+=(textureNoise-.5)*.044;
        n=normalize(n+.027*(vec3(textureNoise,hash(modelPos.yz),hash(modelPos.zx))-.5));
    }else if(style==2.){
        base.rgb+=.045*modelPos.y;
        spec*=.76+.21*abs(sin(pos.x*230.+pos.z*370.));
    }else if(style==4.){
        base.rgb*=.88+.121*sin(178.*pos.y+55.*pos.x)*sin(170.*pos.z);
    }
    albedo=vec4(base.rgb,style);
    normalData=vec4(n,spec);
    spatial=vec4(pos,m-glow*4.);
}
"""


class Studio(Solid):
    def __init__(self, g):
        super().__init__(g)
        ctx = g.ctx
        self.flat = ctx.texture(g.size, 4, dtype="f2")
        self.norm = ctx.texture(g.size, 4, dtype="f2")
        self.xyz = ctx.texture(g.size, 4, dtype="f2")
        self.depth = ctx.depth_renderbuffer(g.size)
        self.fbo = ctx.framebuffer([self.flat, self.norm, self.xyz], self.depth)
        sh = 3072 if g.size[0] >= 2560 else 2048
        self.lightmap = ctx.depth_texture((sh, sh))
        self.lightmap.compare_func = ""
        self.lightmap.filter = gl.LINEAR, gl.LINEAR
        self.lightmap.repeat_x = self.lightmap.repeat_y = False
        self.sun = ctx.framebuffer([], self.lightmap)
        self.prog = g.program(MESH, SURFACE)
        self.meshes = {}
        self.projected = g.target()
        for tx in (self.flat, self.xyz, self.norm, self.projected.color_attachments[0]):
            tx.repeat_x = tx.repeat_y = False
        g.register("studio", (HERE / "studio.frag").read_text(encoding="utf8"))
        g.register("lens", LENS)

    def camera(
        self, eye, aim, focus=0.0, lens=2.84, bank=0.0, blur=0.0, offset=(0.0, 0.0)
    ):
        self.eye = np.asarray(eye, dtype=float)
        self.focus = float(focus) or np.linalg.norm(np.subtract(eye, aim))
        self.blur = blur
        f = unit(np.subtract(aim, eye))
        r = unit(
            np.cross(f, [0.0, 1.0, 0.0]) if abs(f[1]) < 0.999999 else [1.0, 0.0, 0.0]
        )
        r = r * cos(bank) + np.cross(r, f) * sin(bank)
        up = np.cross(r, f)
        self.f = f
        self.lens = lens
        self.aim = np.asarray(aim)
        self.projection = np.stack([lens * 9 / 16 * r, -lens * up, f * 1.0005, f])
        self.projection = np.column_stack(
            [self.projection, -self.projection @ self.eye]
        )
        self.projection[2, -1] -= 0.091
        self.projection[0] += offset[0] / 960.0 * self.projection[3]
        self.projection[1] += offset[1] / 540.0 * self.projection[3]

    def project(self, p):
        q = self.projection @ np.append(self.o + self.m @ p, 1.0)
        return (
            (1.0 + q[0] / q[3]) * 960,
            (1.0 + q[1] / q[3]) * 540,
            540 * self.lens / q[3],
        )

    def prepare(self, key, parts):
        g = self.g
        if key not in self.meshes:
            points, tri = hoop(*key[1:]) if isinstance(key, tuple) else GEOMETRY[key]()
            positions = g.ctx.buffer(points)
            instances = g.ctx.buffer(
                reserve=(512 if not isinstance(key, tuple) else 36) * 28 * 4,
                dynamic=True,
            )
            indices = g.ctx.buffer(tri)
            v = g.ctx.vertex_array(
                self.prog,
                [
                    (positions, "3f 3f", "vtx", "norm"),
                    (
                        instances,
                        "3f 3f 3f 3f 4f 4f 4f 4f /i",
                        "xAxis",
                        "yAxis",
                        "zAxis",
                        "center",
                        "box",
                        "colorIn",
                        "material",
                        "tile",
                    ),
                ],
                indices,
            )
            self.meshes[key] = (instances, v)
        buf, v = self.meshes[key]
        data = np.asarray(parts, dtype="f4")
        if not np.all(np.isfinite(data)):
            raise ValueError(key)
        buf.orphan(max(buf.size, data.nbytes))
        buf.write(data)
        return v

    def finish(self):
        g = self.g
        g.ink.flush()
        ctx = g.ctx
        normal = unit(self.light)
        u = unit(np.cross([0, 1, 0], normal))
        v = unit(np.cross(normal, u))
        shadow = np.eye(4)
        shadow[:3, :3] = np.stack([u / 10.0, v / 10.0, -normal / 18.0])
        p = self.prog
        g.atlas.bind(0)
        p["sprites"] = 0
        p["jitter"] = g.jitter
        stack = [
            (k, self.prepare(k, rows), len(rows)) for k, rows in self.parts.items()
        ]
        ctx.enable_only(gl.DEPTH_TEST)
        ctx.depth_func = "<="
        for flag, target, projector in [
            (0, self.sun, shadow),
            (1, self.fbo, self.projection),
        ]:
            target.use()
            target.clear(0, 0, 0, -1.0, depth=1.0)
            p["projection"].write(np.asarray(projector.T, dtype="f4").tobytes())
            p["lit"] = flag
            for k, vao, num in stack:
                if not flag and k == "panel":
                    continue
                vao.render(mode=gl.TRIANGLES, instances=num)
        ctx.enable_only(0)
        self.flat.use(0)
        self.norm.use(1)
        self.xyz.use(2)
        self.lightmap.use(3)
        (self.projected if self.blur else g.dest).use()
        g.passes["studio"][0]["shadowProj"].write(
            np.asarray(shadow.T, dtype="f4").tobytes()
        )
        g.passes["studio"][0]["contacts"].write(self.contacts.tobytes())
        if self.dark > 0.5:
            g.passes["studio"][0]["bands"].write(meter(g.b).tobytes())
        g.draw(
            "studio",
            albedo=0,
            normalData=1,
            spatial=2,
            sunDepth=3,
            sun=tuple(normal),
            eye=tuple(self.eye),
            view=tuple(self.f),
            ambient=self.ambient,
            dark=self.dark,
            focus=self.focus,
            lens=self.lens,
            blurPower=self.blur,
            resolution=g.factor,
            showBeat=g.b,
        )
        if self.blur:
            g.dest.use()
            self.projected.color_attachments[0].use(0)
            g.draw("lens", src=0)
        self.parts.clear()


LENS = """
in vec2 uv;
out vec4 frag;
uniform sampler2D src;
void main(){
    vec4 center=texture(src,uv);
    float d=center.a;
    if(d<.39){frag=vec4(center.rgb,1.);return;}
    vec3 c=center.rgb;
    float w=1.;
    int n=int(clamp(5.+d*1.96,6.,26.));
    for(int i=0;i<n;i++){
        float r=sqrt((float(i)+.39)/float(n));
        float a=float(i)*2.399963;
        vec4 v=texture(src,uv+vec2(cos(a),sin(a))*d*r/vec2(1920.,1080.));
        float k=smoothstep(.06,.74,v.a/(d*r+.016));
        w+=k;
        c+=k*v.rgb;
    }
    frag=vec4(c/w,1.);
}
"""
