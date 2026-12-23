// WebGL2 renderer: shadow pass, ground, structures, instanced plants, characters.
import { MAT, FLOATS, Mesh, buildScene, treeModel, tuftModel, figureModel } from './models.js';
import { ANCHOR, buildArena } from './battle.js';
import { PIC_W, PIC_H } from './cutout.js';
import { epx } from './screen.js';

const TILE_COUNT = 768, HD_SIZE = 64;

// ---- matrices (column-major) ----
const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const persp = (fov, asp, n, f) => { const t = 1 / Math.tan(fov / 2); return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]); };
const ortho = (s, n, f) => new Float32Array([1 / s, 0, 0, 0, 0, 1 / s, 0, 0, 0, 0, 2 / (n - f), 0, 0, 0, (f + n) / (n - f), 1]);
const lookAt = (e, t) => {
  const nrm = (v) => { const l = Math.hypot(...v); return v.map((c) => c / l); };
  const z = nrm([e[0] - t[0], e[1] - t[1], e[2] - t[2]]), x = nrm([z[2], 0, -z[0]]);
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]], d = (v) => -(v[0] * e[0] + v[1] * e[1] + v[2] * e[2]);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, d(x), d(y), d(z), 1]);
};

const VERT = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec2 aUv; layout(location=3) in vec4 aData; layout(location=4) in vec4 aInst;
uniform mat4 uView, uSun, uModel; uniform float uTime; uniform bool uInstanced; uniform vec3 uFocus;
out vec3 vPos, vNrm; out vec2 vUv; out vec4 vSun; flat out ivec3 vId; out float vShade, vHeight, vTint;
void main(){
  vec4 p = uModel*vec4(aPos,1.); vec3 n = mat3(uModel)*aNrm; vTint = 0.;
  if(uInstanced){
    float c=cos(aInst.z), s=sin(aInst.z); mat2 r=mat2(c,s,-s,c);
    vec3 q=aPos*aInst.w; q.xz=r*q.xz; n.xz=r*n.xz;
    float sway=sin(uTime*1.6+aInst.x*.9+aInst.y*.6)*.03+sin(uTime*2.7+aInst.x*2.1)*.012;
    float bend=aPos.y*aPos.y; 
    if(int(aData.w+.5)==${MAT.BLADE}){ bend*=6.; vec2 away=vec2(aInst.xy)-uFocus.xz; float d=length(away); q.xz+=normalize(away+1e-4)*smoothstep(.75,.1,d)*.3*aPos.y*2.; q.y*=1.-.45*smoothstep(.6,.1,d); }
    q.x+=sway*bend; p=vec4(q.x+aInst.x,q.y,q.z+aInst.y,1.); vTint=fract(aInst.z*7.3)-.5;
  }
  vPos=p.xyz; vNrm=n; vUv=aUv; vId=ivec3(round(aData.x),round(aData.y),round(aData.w)); vShade=aData.z; vHeight=aPos.y;
  vSun=uSun*p; gl_Position=uView*p;
}`;

const COMMON = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DShadow; precision highp sampler2DArray; precision highp usampler2D;
uniform vec3 uPal[64]; uniform usampler2D uTiles; uniform sampler2D uInfo; uniform sampler2DShadow uShadow; uniform sampler2DArray uHd;
uniform vec3 uEye, uFogCol, uFocus; uniform vec2 uFog; uniform bool uSmooth; uniform float uTime, uDim; uniform vec3 uSunDir;
out vec4 oCol;
vec3 lin(vec3 c){return pow(c,vec3(2.2));}
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1)),f.x),f.y);}
float fbm(vec2 p){return noise(p)*.55+noise(p*2.1+7.)*.3+noise(p*4.3+3.)*.15;}
int idx(int t,ivec2 p){p=clamp(p,ivec2(0),ivec2(7));return int(texelFetch(uTiles,ivec2(p.y*8+p.x,t),0).r);}
vec3 palAt(int p,float s){int i=int(floor(clamp(s,0.,2.999)));return mix(uPal[p*4+i],uPal[p*4+i+1],clamp(s,0.,3.)-float(i));}
// Tile colour with alpha: replacement art when a pack has it, otherwise the cartridge's own pixels.
vec4 tileColor(int t,int p,vec2 uv,bool obj){
  vec4 meta=texelFetch(uInfo,ivec2(t,1),0); int layer=int(round(meta.r*255.))+int(round(meta.g*255.))*256;
  if(layer>0) return texture(uHd,vec3(uv,float(layer-1)));
  vec2 q=uv*8.; 
  if(!uSmooth||obj){ int i=idx(t,ivec2(q)); return vec4(uPal[p*4+i],obj&&i==0?0.:1.); }
  q-=.5; ivec2 b=ivec2(floor(q)); vec2 f=smoothstep(.15,.85,fract(q));
  vec3 a=mix(uPal[p*4+idx(t,b)],uPal[p*4+idx(t,b+ivec2(1,0))],f.x), c=mix(uPal[p*4+idx(t,b+ivec2(0,1))],uPal[p*4+idx(t,b+ivec2(1,1))],f.x);
  return vec4(mix(a,c,f.y),1.);
}
float shadow(vec4 s,float ndl){
  vec3 q=s.xyz/s.w*.5+.5; if(any(lessThan(q,vec3(0)))||any(greaterThan(q,vec3(1)))) return 1.;
  q.z-=.0012+.002*(1.-ndl); float r=0.; vec2 px=1.4/vec2(textureSize(uShadow,0));
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++) r+=texture(uShadow,vec3(q.xy+vec2(x,y)*px,q.z));
  return mix(1.,r/9.,smoothstep(.5,.42,max(abs(q.x-.5),abs(q.y-.5))));
}
vec3 light(vec3 albedo,vec3 n,vec4 s,float wrap){
  float ndl=clamp((dot(n,uSunDir)+wrap)/(1.+wrap),0.,1.), sh=shadow(s,ndl);
  return albedo*(mix(vec3(.40,.40,.46),vec3(.54,.58,.66),n.y*.5+.5)+vec3(.86,.76,.58)*ndl*sh);
}
vec4 finish(vec3 c,vec3 p){
  float d=distance(p.xz,uFocus.xz); c=mix(c,lin(uFogCol),smoothstep(uFog.x,uFog.y,d));
  c=c*(1.+c*.12)/(1.+c*.22)*uDim; return vec4(pow(max(c,0.),vec3(1./2.2)),1.);
}`;

const FRAG = `${COMMON}
in vec3 vPos,vNrm; in vec2 vUv; in vec4 vSun; flat in ivec3 vId; in float vShade,vHeight,vTint;
void main(){
  int mat=vId.z; vec3 n=normalize(vNrm), c; float wrap=0.;
  if(mat==${MAT.TILE}) c=lin(tileColor(vId.x,vId.y,vUv,false).rgb);
  else if(mat==${MAT.SPRITE}){ vec4 t=tileColor(vId.x,vId.y,vUv,true); if(t.a<.5) discard; c=lin(t.rgb)*vShade; n=normalize(vec3(0,.8,.6)); wrap=.5; }
  else if(mat==${MAT.RGB}){ c=lin(vec3(vUv,vShade)); wrap=.35; }
  else {
    float s=vShade; if(mat==${MAT.LEAF}) s+=vTint*.5+(noise(vPos.xz*7.+vPos.y*9.)-.5)*.55; 
    if(mat==${MAT.BLADE}){ s+=vTint*.5+.8-vHeight*3.2; n=normalize(vec3(0,1,.25)); }
    c=lin(palAt(vId.y,s)); wrap=mat==${MAT.LEAF}?.45:.2;
  }
  oCol=finish(light(c,n,vSun,wrap),vPos);
}`;

const GROUND = `${COMMON}
uniform highp usampler2D uGround; uniform float uBorder;
in vec3 vPos,vNrm; in vec2 vUv; in vec4 vSun; flat in ivec3 vId; in float vShade,vHeight,vTint;
uvec4 cell(ivec2 g){ivec2 s=textureSize(uGround,0);return texelFetch(uGround,clamp(g,ivec2(0),s-1),0);}
vec3 avgOf(uvec4 g){vec4 w=texelFetch(uInfo,ivec2(int(g.r)+int(g.g)*256,0),0);int p=int(g.b)*4;return (lin(uPal[p])*w.r+lin(uPal[p+1])*w.g+lin(uPal[p+2])*w.b+lin(uPal[p+3])*w.a)/max(.01,w.r+w.g+w.b+w.a);}
void main(){
  vec2 q=(vPos.xz+uBorder)*2.; ivec2 gi=ivec2(floor(q)); vec2 uv=fract(q); uvec4 g=cell(gi); int t=int(g.r)+int(g.g)*256;
  vec3 n=vec3(0,1,0), c=lin(tileColor(t,int(g.b),uv,false).rgb); bool hd=texelFetch(uInfo,ivec2(t,1),0).r>0.;
  float gloss=0.; vec3 view=normalize(uEye-vPos);
  if(uSmooth&&!hd){
    vec2 w=q+(vec2(fbm(vPos.xz*3.1),fbm(vPos.xz*3.1+31.))-.5)*.9-.5; ivec2 b=ivec2(floor(w)); vec2 f=smoothstep(.2,.8,fract(w));
    vec3 sum=vec3(0); float nat=0.,wet=0.;
    for(int j=0;j<2;j++)for(int i=0;i<2;i++){uvec4 k=cell(b+ivec2(i,j));float m=(i==0?1.-f.x:f.x)*(j==0?1.-f.y:f.y);bool W=(k.a&1u)>0u,N=(k.a&2u)>0u;
      if(W) wet+=m; else if(N){sum+=avgOf(k)*m;nat+=m;}}
    if((g.a&2u)>0u||(g.a&1u)>0u){
      vec3 land=nat>0.?sum/nat:avgOf(g); land*=.82+.36*fbm(vPos.xz*1.3)+.12*(noise(vPos.xz*19.)-.5);
      if((g.a&2u)>0u){ // keep drawn details such as flowers and signs
        int dom=int(round(texelFetch(uInfo,ivec2(t,1),0).b*255.)); vec2 e=uv*8.-.5; ivec2 eb=ivec2(floor(e)); vec2 ef=smoothstep(.2,.8,fract(e)); float k=0.;
        for(int j=0;j<2;j++)for(int i=0;i<2;i++) if(abs(idx(t,eb+ivec2(i,j))-dom)>=2) k+=(i==0?1.-ef.x:ef.x)*(j==0?1.-ef.y:ef.y);
        land=mix(land,c,smoothstep(.25,.7,k));
      }
      float edge=smoothstep(.42,.58,wet);
      if(wet>.01){
        vec2 a=vPos.xz*1.7+uTime*vec2(.12,.2), d=vPos.xz*2.9-uTime*vec2(.2,.09);
        vec3 wn=normalize(vec3((fbm(a+.1)-fbm(a-.1))+(noise(d+.1)-noise(d-.1))*.6,1.4,(fbm(a.yx+.1)-fbm(a.yx-.1))));
        vec3 deep=lin(palAt(3,2.1)), lite=lin(palAt(3,.7)); float fr=pow(1.-max(dot(wn,view),0.),3.);
        vec3 water=mix(deep,lite,.25+fr*.9+.25*fbm(vPos.xz*.8+uTime*.05));
        float foam=smoothstep(.06,0.,abs(wet-.62-.05*sin(uTime*1.3+fbm(vPos.xz*2.)*9.)));
        water=mix(water,lin(uPal[12]),foam*.75); gloss=edge*pow(max(dot(reflect(-uSunDir,wn),view),0.),70.);
        land*=mix(1.,.72,smoothstep(.12,.45,wet)); c=mix(land,water,edge); n=normalize(mix(n,wn,edge));
      } else c=land;
    }
  } else if((g.a&1u)>0u) gloss=.12*pow(max(dot(reflect(-uSunDir,n),view),0.),20.);
  vec3 o=light(c,n,vSun,0.)+gloss*1.4;
  oCol=finish(o,vPos);
}`;

const DEPTH = `${COMMON}
in vec3 vPos,vNrm; in vec2 vUv; in vec4 vSun; flat in ivec3 vId; in float vShade,vHeight,vTint;
void main(){ if(vId.z==${MAT.SPRITE}&&tileColor(vId.x,vId.y,vUv,true).a<.5) discard; oCol=vec4(1); }`;

// Cut-out pictures: a stack of slices, each keeping only what is at least that thick, gives a rounded solid.
const SLICES = 25;
const PIC_VERT = `#version 300 es
precision highp float;
uniform mat4 uView, uSun; uniform vec3 uOrigin, uRight, uNormal; uniform vec2 uAnchor, uSize; uniform vec4 uBox; // uSize: cells per 16 pixels, half the greatest thickness
out vec3 vPos; out vec2 vUv; out vec4 vSun; out float vSlice;
void main(){
  vec2 k=vec2[6](vec2(0,0),vec2(0,1),vec2(1,1),vec2(0,0),vec2(1,1),vec2(1,0))[gl_VertexID], q=mix(uBox.xy,uBox.zw,k);
  vSlice=1.-2.*float(gl_InstanceID)/float(${SLICES - 1}); vUv=q/vec2(${PIC_W},${PIC_H});
  vPos=uOrigin+uRight*(q.x-uAnchor.x)/16.*uSize.x+vec3(0,(uAnchor.y-q.y)/16.*uSize.x,0)+uNormal*vSlice*uSize.y;
  vSun=uSun*vec4(vPos+uNormal*uSize.y*.95,1); gl_Position=uView*vec4(vPos,1); // looked up a little in front, so slices do not shade each other
}`;
const PIC_COMMON = `${COMMON}
uniform sampler2DArray uPic, uBulge; uniform float uLayer; uniform vec3 uRight, uNormal;
in vec3 vPos; in vec2 vUv; in vec4 vSun; in float vSlice;
float thick(vec2 d){return texture(uBulge,vec3(vUv+d/vec2(${PIC_W},${PIC_H}),uLayer)).r;}
vec4 solid(){vec4 t=texture(uPic,vec3(vUv,uLayer)); if(t.a<.5||(abs(vSlice)>.01&&thick(vec2(0))<abs(vSlice))) discard; return t;}`;
const PIC_FRAG = `${PIC_COMMON}
void main(){
  vec4 t=solid(); vec2 g=vec2(thick(vec2(1.5,0))-thick(vec2(-1.5,0)),thick(vec2(0,1.5))-thick(vec2(0,-1.5)));
  vec3 n=normalize(uNormal*(vSlice<-.01?-1.:1.)*.8+uRight*-g.x*2.2+vec3(0,g.y*2.2+.25,0));
  oCol=finish(light(lin(t.rgb/t.a),n,vSun,.55),vPos);
}`;
const PIC_SHADOW = `${PIC_COMMON}
void main(){ solid(); oCol=vec4(1); }`;

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const SUN = (() => { const v = [-0.48, 0.78, 0.42], l = Math.hypot(...v); return v.map((c) => c / l); })();

/** Feet of the foe and of the player's own creature, in cells. */
const STAND = [[2.35, 0, -2.6], [-2.2, 0, 1.7]];
export const BATTLE_HOME = { yaw: 0, tilt: 0.27, dist: 10.5 };
/** For menus `dist` is a zoom factor: the distance itself follows from the room beside the panel. */
export const MENU_HOME = { yaw: 0, tilt: 0.42, dist: 1 };
const FOV = 0.72;

/** Where each creature of the party stands: two staggered rows, the leader in front on the left. */
export function lineUp(count) {
  const front = Math.ceil(count / 2), back = count - front, two = back > 0;
  return Array.from({ length: count }, (_, i) => {
    const row = i < front ? 0 : 1, n = row ? back : front, k = row ? i - front : i;
    return [(k - (n - 1) / 2) * 2.2 + (two && front === back ? (row ? 0.6 : -0.6) : 0), 0, two ? (row ? -1.5 : 1) : 0];
  });
}

export class Renderer3D {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL 2 is not available in this browser.');
    this.canvas = canvas;
    this.cam = { yaw: 0, tilt: 0.86, dist: 11.5 };
    this.smooth = true; this.pack = null; this.builtFor = '';
    this.battleCam = { ...BATTLE_HOME }; this.menuCam = { ...MENU_HOME }; this.steps = new Array(6).fill(0);
    this.main = this.program(VERT, FRAG); this.pic = this.program(PIC_VERT, PIC_FRAG); this.picDepth = this.program(PIC_VERT, PIC_SHADOW); this.groundProg = this.program(VERT, GROUND); this.depth = this.program(VERT, DEPTH);

    // Tiles of the world, and in a battle also the ones the battle uses.
    [this.worldTiles, this.battleTiles] = [0, 1].map(() => ({
      px: new Uint8Array(TILE_COUNT * 64), seen: new Uint8Array(0x3000).fill(255), info: new Uint8Array(TILE_COUNT * 8), ready: false,
      tileTex: this.texture(gl.TEXTURE_2D, gl.R8UI, 64, TILE_COUNT, gl.RED_INTEGER, gl.UNSIGNED_BYTE),
      infoTex: this.texture(gl.TEXTURE_2D, gl.RGBA8, TILE_COUNT, 2, gl.RGBA, gl.UNSIGNED_BYTE),
    }));
    this.groundTex = this.texture(gl.TEXTURE_2D, gl.RGBA8UI, 1, 1, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE);
    this.hdTex = gl.createTexture(); this.setHd([]);

    const S = this.shadowSize = 2048;
    this.shadowTex = this.texture(gl.TEXTURE_2D, gl.DEPTH_COMPONENT24, S, S, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.shadowFb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    const plane = new Mesh(); plane.quad([-80, 0, -80], [240, 0, -80], [240, 0, 240], [-80, 0, 240], [0, 0, 0, 0]);
    this.plane = this.mesh(plane.array());
    this.scene = this.mesh(new Float32Array(0)); this.chars = this.mesh(new Float32Array(0));
    this.tree = this.mesh(treeModel(), true); this.tuft = this.mesh(tuftModel(), true);
    this.figures = new Map();
    this.picVao = gl.createVertexArray(); this.picKey = '';
    this.picTex = gl.createTexture(); this.bulgeTex = gl.createTexture();
  }

  program(vs, fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Shader: ${gl.getShaderInfoLog(s)}`);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Shader link: ${gl.getProgramInfoLog(p)}`);
    const u = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n.replace('[0]', '')] = gl.getUniformLocation(p, n); }
    return { p, u };
  }

  texture(target, internal, w, h, format, type, data = null) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(target, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(target, 0, internal, w, h, 0, format, type, data);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(target, k, v);
    return t;
  }

  mesh(data, instanced = false) {
    const gl = this.gl, vao = gl.createVertexArray(), buf = gl.createBuffer(), m = { vao, buf, count: 0, inst: null, instances: 0 };
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    [[3, 0], [3, 3], [2, 6], [4, 8]].forEach(([n, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, FLOATS * 4, at * 4); });
    if (instanced) { m.inst = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, m.inst); gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 16, 0); gl.vertexAttribDivisor(4, 1); }
    this.fill(m, data);
    return m;
  }
  fill(m, data, usage = this.gl.STATIC_DRAW) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, m.buf); gl.bufferData(gl.ARRAY_BUFFER, data, usage); m.count = data.length / FLOATS; }
  place(m, data) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, m.inst); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); m.instances = data.length / 4; }

  /** `images` are ImageData-like {data} of HD_SIZE square, in layer order. */
  setHd(images) {
    const gl = this.gl, n = Math.max(1, images.length), size = images.length ? HD_SIZE : 1;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.hdTex);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, size, size, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    images.forEach((img, i) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, size, size, 1, gl.RGBA, gl.UNSIGNED_BYTE, img.data));
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
    for (const b of [this.worldTiles, this.battleTiles]) b.seen.fill(255), b.ready = false; // look every tile up again
  }

  setOptions({ smooth, pack }) {
    if (smooth !== undefined && smooth !== this.smooth) { this.smooth = smooth; }
    if (pack !== undefined) { this.pack = pack; this.setHd(pack?.images ?? []); }
  }

  syncTiles(vram, bank) {
    const gl = this.gl, { seen, px, info } = bank;
    let dirty = false;
    for (let t = 0; t < TILE_COUNT; t++) {
      const src = t < 384 ? t * 16 : 0x2000 + (t - 384) * 16, at = t * 16;
      let same = true;
      for (let i = 0; i < 16; i++) if (seen[at + i] !== vram[src + i]) { same = false; break; }
      if (same && bank.ready) continue;
      dirty = true;
      const n = [0, 0, 0, 0];
      for (let i = 0; i < 16; i++) seen[at + i] = vram[src + i];
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const c = ((vram[src + y * 2] >> (7 - x)) & 1) | (((vram[src + y * 2 + 1] >> (7 - x)) & 1) << 1);
        px[t * 64 + y * 8 + x] = c; n[c]++;
      }
      for (let i = 0; i < 4; i++) info[t * 4 + i] = n[i] * 255 / 64;
      const layer = this.pack ? (this.pack.layerFor(vram.subarray(src, src + 16)) ?? -1) + 1 : 0, o = (TILE_COUNT + t) * 4;
      info[o] = layer & 255; info[o + 1] = layer >> 8; info[o + 2] = n.indexOf(Math.max(...n));
    }
    if (!dirty) return;
    bank.ready = true;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.bindTexture(gl.TEXTURE_2D, bank.tileTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, TILE_COUNT, gl.RED_INTEGER, gl.UNSIGNED_BYTE, px);
    gl.bindTexture(gl.TEXTURE_2D, bank.infoTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TILE_COUNT, 2, gl.RGBA, gl.UNSIGNED_BYTE, info);
  }

  palettes(gb) {
    const out = new Float32Array(192);
    [gb.bgPal, gb.objPal].forEach((pal, b) => { for (let i = 0; i < 32; i++) { const v = pal[i * 2] | (pal[i * 2 + 1] << 8); for (let c = 0; c < 3; c++) out[(b * 32 + i) * 3 + c] = ((v >> (c * 5)) & 31) / 31; } });
    return out;
  }

  characters(world, { figures, yaw }) {
    const m = new Mesh(), rx = Math.cos(yaw), rz = -Math.sin(yaw), fx = Math.sin(yaw), fz = Math.cos(yaw);
    for (const g of world.list ?? world.sprites()) {
      if (figures && g.player) continue;
      const lean = 0.35, push = g.front ? 0.16 : 0;
      for (let layer = 0; layer < (g.front ? 1 : 5); layer++) { // stacked layers give the cut-out some thickness
        const back = layer * 0.022 - push;
        for (const s of g.parts) {
          const ox = (s.x - g.x0 - (g.x1 - g.x0 + 8) / 2) / 16, oy = (g.y1 + 8 - s.y) / 16 + (g.front ? g.lift : 0);
          const P = (x, y) => [g.wx + rx * x - fx * (back + y * lean * 0.5 - 0.1), y, g.wz + rz * x - fz * (back + y * lean * 0.5 - 0.1)];
          const u = s.attr & 0x20 ? [1, 0] : [0, 1], v = s.attr & 0x40 ? [1, 0] : [0, 1];
          const tile = s.id + (s.attr & 8 ? 384 : 0);
          m.quad(P(ox, oy), P(ox + 0.5, oy), P(ox + 0.5, oy - 0.5), P(ox, oy - 0.5), [tile, 8 + (s.attr & 7), layer ? 0.55 : 1, MAT.SPRITE], [u[0], v[0], u[1], v[1]]);
        }
      }
    }
    return m.array();
  }

  figure(coat) {
    const key = coat.join();
    if (!this.figures.has(key)) this.figures.set(key, this.mesh(figureModel(coat)));
    return this.figures.get(key);
  }

  build(grid, key) {
    if (this.builtFor === key) return;
    this.builtFor = key;
    const gl = this.gl, s = buildScene(grid, { models: this.smooth });
    if (key.startsWith('stage')) for (let i = 3; i < s.trees.length; i += 4) s.trees[i] *= 2; // creatures are close-ups
    this.fill(this.scene, s.mesh); this.place(this.tree, s.trees); this.place(this.tuft, s.tufts);
    gl.bindTexture(gl.TEXTURE_2D, this.groundTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8UI, grid.tw, grid.th, 0, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, s.ground);
  }

  /** friends: [{x, z, facing, coat, walk}] in cells on this map. */
  render(gb, world, { friends = [], figures = false, coat = [0.2, 0.6, 0.6], time = 0 } = {}) {
    const { cam } = this;
    this.syncTiles(gb.vram, this.worldTiles);
    this.build(world.grid, `world ${this.idOf(world)} ${world.version} ${this.smooth}`);
    const pos = world.position, focus = [pos.x, 0.4, pos.z];
    const list = friends.map((f) => ({ ...f }));
    if (figures) list.push({ x: pos.x, z: pos.z, facing: world.facing, coat, walk: (world.px + world.py) % 16 });
    this.fill(this.chars, this.characters(world, { figures, yaw: cam.yaw }), this.gl.DYNAMIC_DRAW);
    this.draw({ cam, focus, grid: world.grid, pal: this.palettes(gb), list, time, fog: [cam.dist * 0.95, cam.dist * 1.9], reach: Math.max(13, cam.dist * 1.25) });
  }

  /** The battle on screen, staged where the player was standing. `still` leaves out the camera's own movement. */
  renderBattle(gb, battle, { time = 0, still = false } = {}) {
    const { gl, canvas } = this, { snap } = battle.world;
    this.syncTiles(snap.vram, this.worldTiles); this.syncTiles(gb.vram, this.battleTiles);
    this.setStage(snap, false); this.syncPictures(battle);
    const fight = `${this.idOf(battle)} ${battle.started}`;
    if (this.fight?.key !== fight) this.fight = { key: fight, time };

    const late = still ? 0 : (1 - Math.min(1, Math.max(0, time - this.fight.time) / 1.3)) ** 3, aspect = canvas.width / canvas.height;
    const cam = { ...this.battleCam };
    cam.yaw += late * 0.7 + (still ? 0 : Math.sin(time * 0.4) * 0.035); cam.dist *= (1 + late * 0.4) * Math.max(1, 1.12 / aspect);
    // The pictures turn part of the way with the camera, so they stay readable and still show their depth.
    const turn = cam.yaw * 0.4, right = [Math.cos(turn), 0, -Math.sin(turn)], normal = [Math.sin(turn), 0, Math.cos(turn)];
    const at = (who, x, y, out = 0) => [0, 1, 2].map((i) => STAND[who][i] + right[i] * (x - ANCHOR[who][0]) / 16 + (i === 1 ? (ANCHOR[who][1] - y) / 16 : 0) + normal[i] * out);

    const m = new Mesh();
    for (const s of battle.effects) { // something flying from one side to the other passes through the space between
      const t = Math.max(0, Math.min(1, ((s.x + 4 - 40) * 84 - (s.y + 4 - 72) * 44) / (84 * 84 + 44 * 44)));
      const P = (x, y) => { const a = at(1, x, y, 0.6), b = at(0, x, y, 0.6); return a.map((v, i) => v + (b[i] - v) * t); };
      const u = s.attr & 0x20 ? [1, 0] : [0, 1], v = s.attr & 0x40 ? [1, 0] : [0, 1];
      m.quad(P(s.x, s.y), P(s.x + 8, s.y), P(s.x + 8, s.y + 8), P(s.x, s.y + 8), [s.tile >= 512 ? s.tile - 128 : s.tile, 8 + (s.attr & 7), 1.25, MAT.SPRITE], [u[0], v[0], u[1], v[1]]);
    }
    this.fill(this.chars, m.array(), gl.DYNAMIC_DRAW);
    this.draw({ cam, focus: [0.1, 0.7 - Math.max(0, 1 - aspect) * 1.6, -0.4], grid: this.stage.grid, pal: this.palettes(snap), time, fog: [11, 22], reach: 13, dim: battle.brightness, effects: this.palettes(gb),
      figures: battle.box.flatMap((box, who) => (box ? [{ layer: who, box, origin: STAND[who], anchor: ANCHOR[who], size: [1, 0.42], right, normal }] : [])) });
  }

  /** The arena around the place where the player was standing. */
  setStage(snap, clear) {
    const key = `stage ${this.idOf(snap.grid)} ${snap.px} ${snap.py} ${clear} ${this.smooth}`;
    if (this.stage?.key !== key) this.stage = { key, grid: buildArena(snap, { clear }) };
    this.build(this.stage.grid, key);
  }

  /** The bag, the party or a single creature, standing where the player was. `room` is the free part of the view: [left, top, right, bottom] from 0 to 1. */
  renderMenu(menu, { time = 0, still = false, room = [0, 0, 1, 1] } = {}) {
    const { canvas } = this, { snap } = menu.world, bag = menu.kind === 'bag', one = menu.kind === 'stats' || menu.kind === 'box', aspect = canvas.width / canvas.height;
    this.syncTiles(snap.vram, this.worldTiles); this.setStage(snap, true); this.syncPictures(menu);
    const id = `${this.idOf(menu)} ${menu.opened}`, dt = Math.min(0.1, Math.max(0, time - (this.menuTime ?? time)));
    this.menuTime = time;
    if (this.menuShown?.id !== id) { this.menuShown = { id, time, turns: menu.turns, turned: -9 }; this.steps = this.steps.map((_, i) => (menu.figures.some((f) => f.slot === i && f.selected) ? 1 : 0)); }
    if (this.menuShown.turns !== menu.turns) { this.menuShown.turns = menu.turns; this.menuShown.turned = time; }

    // Far enough back for everything to fit the free part of the view, with the picture's centre moved there.
    const [w, h] = [room[2] - room[0], room[3] - room[1]], need = bag ? [5.4, 4] : one ? [4.6, 4.3] : [7.7, 5.2], per = 2 * Math.tan(FOV / 2);
    const late = still ? 0 : (1 - Math.min(1, (time - this.menuShown.time) / 0.8)) ** 3;
    const cam = { ...this.menuCam }, fit = Math.max(need[0] / (per * aspect * w), need[1] / (per * h));
    cam.dist = Math.min(34, cam.dist * fit * (1 + late * 0.25)); cam.yaw += late * 0.35 + (still ? 0 : Math.sin(time * 0.4) * 0.05);
    const shift = [room[0] + room[2] - 1, 1 - room[1] - room[3]];
    const facing = (turn) => ({ right: [Math.cos(turn), 0, -Math.sin(turn)], normal: [Math.sin(turn), 0, Math.cos(turn)] });

    const places = lineUp(menu.count ?? 1), since = time - this.menuShown.turned;
    const figures = menu.figures.map((f) => {
      if (bag) { // a hop and a swing when another pocket opens
        const k = still || since > 0.5 ? 0 : 1 - since / 0.5;
        return { ...f, layer: 0, origin: [0, Math.abs(Math.sin(since * 12)) * k * 0.5, 0], size: [2.4, 0.85], ...facing(cam.yaw * 0.4 - 0.25 + Math.sin(since * 14) * k * 0.4) };
      }
      if (one) { // drops in, and lands with a small swing
        const t = still ? 1 : Math.min(1, since / 0.28), k = still || since > 0.8 ? 0 : 1 - since / 0.8;
        return { ...f, layer: 0, origin: [0, (1 - t * t) * 1.6, 0], size: [1, 0.42], ...facing(cam.yaw * 0.4 - 0.2 + Math.sin(since * 10) * k * 0.3) };
      }
      const to = f.selected ? 1 : 0, s = this.steps[f.slot] = still ? to : this.steps[f.slot] + (to - this.steps[f.slot]) * (1 - Math.exp(-dt * 12)), [x, , z] = places[f.slot];
      return { ...f, layer: 0, origin: [x * (1 - s * 0.12), Math.sin(s * Math.PI) * 0.25, z + s * 1.1], size: [1.9 + s * 0.35, 0.42 + s * 0.08], ...facing(cam.yaw * 0.4) };
    });
    this.draw({ cam, focus: bag ? [0, 1.3, 0] : one ? [0, 1.7, 0] : [0, 0.7, 0.2], shift, grid: this.stage.grid, pal: this.palettes(snap), time, fog: [11, 22], reach: 13, figures });
  }

  idOf(o) { this.ids ??= new WeakMap(); if (!this.ids.has(o)) this.ids.set(o, this.nextId = (this.nextId ?? 0) + 1); return this.ids.get(o); }

  /** Uploads the cut-outs of a battle or a menu. */
  syncPictures(from) {
    const key = `${this.idOf(from)} ${from.version} ${this.smooth}`, gl = this.gl;
    if (this.picKey === key) return;
    this.picKey = key;
    const k = this.smooth ? 4 : 1, w = PIC_W * k, h = PIC_H * k, filter = this.smooth ? gl.LINEAR : gl.NEAREST;
    const upload = (tex, internal, format, W, H, f, layers) => {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      if (tex.size !== W) { tex.size = W; gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, internal, W, H, 2, 0, format, gl.UNSIGNED_BYTE, null); }
      layers.forEach((data, i) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, W, H, 1, format, gl.UNSIGNED_BYTE, data));
      for (const [n, v] of [[gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, f], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, n, v);
    };
    upload(this.picTex, gl.RGBA8, gl.RGBA, w, h, filter, from.solid.map((solid, who) => {
      const px = new Uint32Array(PIC_W * PIC_H), colour = from.colour[who], c5 = (v) => Math.round((v & 31) * 255 / 31);
      for (let i = 0; i < px.length; i++) if (solid[i]) { const v = colour[i]; px[i] = (0xff000000 | (c5(v >> 10) << 16) | (c5(v >> 5) << 8) | c5(v)) >>> 0; }
      if (k === 1) return new Uint8Array(px.buffer);
      const mid = new Uint32Array(px.length * 4), big = new Uint32Array(px.length * 16);
      epx(px, PIC_W, PIC_H, mid); epx(mid, PIC_W * 2, PIC_H * 2, big);
      return new Uint8Array(big.buffer);
    }));
    // Pixel 3D gets an even, blocky thickness instead of a rounded one.
    upload(this.bulgeTex, gl.R8, gl.RED, PIC_W, PIC_H, gl.LINEAR, from.bulge.map((b, who) => (this.smooth ? b : from.solid[who].map((v) => v * 130))));
  }

  /** One frame: shadows first, then the scene. `figures` are cut-out pictures; `effects` are a battle's own colours, for what flies through it. */
  draw({ cam, focus, shift = [0, 0], grid, pal, list = [], time, fog, reach, dim = 1, figures = [], effects = null }) {
    const gl = this.gl, { canvas } = this, ce = Math.cos(cam.tilt), se = Math.sin(cam.tilt);
    const eye = [focus[0] + Math.sin(cam.yaw) * ce * cam.dist, focus[1] + se * cam.dist, focus[2] + Math.cos(cam.yaw) * ce * cam.dist];
    const w = canvas.width, h = canvas.height;
    const lens = persp(FOV, w / h, 0.3, 90); lens[8] = -shift[0]; lens[9] = -shift[1];
    const view = mul(lens, lookAt(eye, focus)); this.viewMatrix = view;
    const snap = reach / 512, sf = [Math.round(focus[0] / snap) * snap, 0, Math.round(focus[2] / snap) * snap];
    const sun = mul(ortho(reach, 1, 70), lookAt([sf[0] + SUN[0] * 35, SUN[1] * 35, sf[2] + SUN[2] * 35], sf));
    const sky = [0, 1, 2].map((c) => (grid.indoor ? 0.07 + c * 0.012 : pal[(2 * 4 + 1) * 3 + c] * 0.55 + pal[(3 * 4) * 3 + c] * 0.45));

    const use = (prog, viewM, bank = this.worldTiles, colours = pal) => {
      gl.useProgram(prog.p); const u = prog.u, shadows = prog === this.depth || prog === this.picDepth;
      gl.uniformMatrix4fv(u.uView, false, viewM); gl.uniformMatrix4fv(u.uSun, false, sun); gl.uniformMatrix4fv(u.uModel, false, IDENTITY);
      gl.uniform3fv(u.uPal, colours); gl.uniform3fv(u.uEye, eye); gl.uniform3fv(u.uFocus, focus); gl.uniform3fv(u.uFogCol, sky); gl.uniform3fv(u.uSunDir, SUN);
      gl.uniform2f(u.uFog, ...fog); gl.uniform1i(u.uSmooth, this.smooth ? 1 : 0); gl.uniform1f(u.uTime, time); gl.uniform1i(u.uInstanced, 0);
      gl.uniform1f(u.uBorder, grid.border); gl.uniform1f(u.uDim, dim);
      [[u.uTiles, gl.TEXTURE_2D, bank.tileTex], [u.uInfo, gl.TEXTURE_2D, bank.infoTex], [u.uShadow, gl.TEXTURE_2D, shadows ? null : this.shadowTex], [u.uHd, gl.TEXTURE_2D_ARRAY, this.hdTex], [u.uGround, gl.TEXTURE_2D, this.groundTex], [u.uPic, gl.TEXTURE_2D_ARRAY, this.picTex], [u.uBulge, gl.TEXTURE_2D_ARRAY, this.bulgeTex]]
        .forEach(([loc, target, tex], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(target, tex); gl.uniform1i(loc, i); });
      gl.activeTexture(gl.TEXTURE0);
    };
    const mesh = (m) => { if (m.count) { gl.bindVertexArray(m.vao); gl.drawArrays(gl.TRIANGLES, 0, m.count); } };
    const things = (prog) => {
      mesh(this.scene); if (!figures.length && !effects) mesh(this.chars);
      for (const f of list) {
        const a = [0, Math.PI, -Math.PI / 2, Math.PI / 2][f.facing] ?? 0, c = Math.cos(a), s = Math.sin(a), bob = Math.abs(Math.sin((f.walk ?? 0) / 16 * Math.PI)) * 0.07;
        gl.uniformMatrix4fv(prog.u.uModel, false, new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, f.x, bob, f.z, 1]));
        mesh(this.figure(f.coat));
      }
      gl.uniformMatrix4fv(prog.u.uModel, false, IDENTITY); gl.uniform1i(prog.u.uInstanced, 1);
      for (const m of [this.tree, this.tuft]) if (m.instances) { gl.bindVertexArray(m.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, m.count, m.instances); }
      gl.uniform1i(prog.u.uInstanced, 0);
    };
    const pictures = (prog, viewM) => {
      if (!figures.length) return;
      const { u } = prog; use(prog, viewM); gl.bindVertexArray(this.picVao);
      for (const f of figures) {
        gl.uniform3fv(u.uRight, f.right); gl.uniform3fv(u.uNormal, f.normal); gl.uniform3fv(u.uOrigin, f.origin);
        gl.uniform2fv(u.uAnchor, f.anchor); gl.uniform2fv(u.uSize, f.size); gl.uniform4fv(u.uBox, f.box); gl.uniform1f(u.uLayer, f.layer);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, SLICES);
      }
    };

    gl.enable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFb); gl.viewport(0, 0, this.shadowSize, this.shadowSize); gl.clear(gl.DEPTH_BUFFER_BIT);
    use(this.depth, sun); things(this.depth); pictures(this.picDepth, sun);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
    gl.clearColor(...sky.map((c) => c * dim), 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    pictures(this.pic, view);
    if (effects) { use(this.main, view, this.battleTiles, effects); mesh(this.chars); }
    use(this.main, view); things(this.main);
    use(this.groundProg, view); gl.bindVertexArray(this.plane.vao); gl.drawArrays(gl.TRIANGLES, 0, this.plane.count);
    gl.bindVertexArray(null);
  }

  /** World point to canvas fractions, for name labels. */
  project(x, y, z) {
    const m = this.viewMatrix; if (!m) return null;
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (w <= 0) return null;
    return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5, 0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5];
  }
}
