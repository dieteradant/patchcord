// WebGL2 renderer: shadow pass, ground, structures, instanced plants, characters.
import { MAT, FLOATS, Mesh, buildScene, treeModel, tuftModel, figureModel } from './models.js';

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
uniform vec3 uEye, uFogCol, uFocus; uniform vec2 uFog; uniform bool uSmooth; uniform float uTime; uniform vec3 uSunDir;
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
  c=c*(1.+c*.12)/(1.+c*.22); return vec4(pow(max(c,0.),vec3(1./2.2)),1.);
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

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const SUN = (() => { const v = [-0.48, 0.78, 0.42], l = Math.hypot(...v); return v.map((c) => c / l); })();

export class Renderer3D {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL 2 is not available in this browser.');
    this.canvas = canvas;
    this.cam = { yaw: 0, tilt: 0.86, dist: 11.5 };
    this.smooth = true; this.pack = null; this.version = -1; this.focus = null;
    this.main = this.program(VERT, FRAG); this.groundProg = this.program(VERT, GROUND); this.depth = this.program(VERT, DEPTH);

    this.tilePixels = new Uint8Array(TILE_COUNT * 64); this.tileSeen = new Uint8Array(0x3000).fill(255); this.info = new Uint8Array(TILE_COUNT * 8);
    this.tileTex = this.texture(gl.TEXTURE_2D, gl.R8UI, 64, TILE_COUNT, gl.RED_INTEGER, gl.UNSIGNED_BYTE);
    this.infoTex = this.texture(gl.TEXTURE_2D, gl.RGBA8, TILE_COUNT, 2, gl.RGBA, gl.UNSIGNED_BYTE);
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
    this.tileSeen.fill(255); // look every tile up again
  }

  setOptions({ smooth, pack }) {
    if (smooth !== undefined && smooth !== this.smooth) { this.smooth = smooth; this.version = -1; }
    if (pack !== undefined) { this.pack = pack; this.setHd(pack?.images ?? []); }
  }

  syncTiles(vram) {
    const gl = this.gl, { tileSeen: seen, tilePixels: px, info } = this;
    let dirty = false;
    for (let t = 0; t < TILE_COUNT; t++) {
      const src = t < 384 ? t * 16 : 0x2000 + (t - 384) * 16, at = t * 16;
      let same = true;
      for (let i = 0; i < 16; i++) if (seen[at + i] !== vram[src + i]) { same = false; break; }
      if (same && this.tilesReady) continue;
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
    this.tilesReady = true;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.bindTexture(gl.TEXTURE_2D, this.tileTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, TILE_COUNT, gl.RED_INTEGER, gl.UNSIGNED_BYTE, px);
    gl.bindTexture(gl.TEXTURE_2D, this.infoTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TILE_COUNT, 2, gl.RGBA, gl.UNSIGNED_BYTE, info);
  }

  palettes(gb) {
    const out = this.palData ??= new Float32Array(192);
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

  /** friends: [{x, z, facing, coat, walk}] in cells on this map. */
  render(gb, world, { friends = [], figures = false, coat = [0.2, 0.6, 0.6], time = 0 } = {}) {
    const gl = this.gl, { canvas, cam } = this;
    this.syncTiles(gb.vram);
    if (world.version !== this.version || this.builtFor !== world) {
      this.version = world.version; this.builtFor = world;
      const s = buildScene(world.grid, { models: this.smooth });
      this.fill(this.scene, s.mesh); this.place(this.tree, s.trees); this.place(this.tuft, s.tufts);
      gl.bindTexture(gl.TEXTURE_2D, this.groundTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8UI, world.grid.tw, world.grid.th, 0, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, s.ground);
    }
    const pos = world.position, focus = [pos.x, 0.4, pos.z];
    const list = friends.map((f) => ({ ...f }));
    if (figures) list.push({ x: pos.x, z: pos.z, facing: world.facing, coat, walk: (world.px + world.py) % 16 });
    this.fill(this.chars, this.characters(world, { figures, yaw: cam.yaw }), gl.DYNAMIC_DRAW);

    const ce = Math.cos(cam.tilt), se = Math.sin(cam.tilt);
    const eye = [focus[0] + Math.sin(cam.yaw) * ce * cam.dist, focus[1] + se * cam.dist, focus[2] + Math.cos(cam.yaw) * ce * cam.dist];
    const w = canvas.width, h = canvas.height;
    const view = mul(persp(0.72, w / h, 0.3, 90), lookAt(eye, focus)); this.viewMatrix = view;
    const reach = Math.max(13, cam.dist * 1.25), snap = reach / 512, sf = [Math.round(focus[0] / snap) * snap, 0, Math.round(focus[2] / snap) * snap];
    const sun = mul(ortho(reach, 1, 70), lookAt([sf[0] + SUN[0] * 35, SUN[1] * 35, sf[2] + SUN[2] * 35], sf));
    const pal = this.palettes(gb), indoor = world.grid.indoor;
    const sky = [0, 1, 2].map((c) => (indoor ? 0.07 + c * 0.012 : pal[(2 * 4 + 1) * 3 + c] * 0.55 + pal[(3 * 4) * 3 + c] * 0.45));

    const use = (prog, viewM) => {
      gl.useProgram(prog.p); const u = prog.u;
      gl.uniformMatrix4fv(u.uView, false, viewM); gl.uniformMatrix4fv(u.uSun, false, sun); gl.uniformMatrix4fv(u.uModel, false, IDENTITY);
      gl.uniform3fv(u.uPal, pal); gl.uniform3fv(u.uEye, eye); gl.uniform3fv(u.uFocus, focus); gl.uniform3fv(u.uFogCol, sky); gl.uniform3fv(u.uSunDir, SUN);
      gl.uniform2f(u.uFog, cam.dist * 0.95, cam.dist * 1.9); gl.uniform1i(u.uSmooth, this.smooth ? 1 : 0); gl.uniform1f(u.uTime, time); gl.uniform1i(u.uInstanced, 0);
      gl.uniform1f(u.uBorder, world.grid.border);
      [[u.uTiles, gl.TEXTURE_2D, this.tileTex], [u.uInfo, gl.TEXTURE_2D, this.infoTex], [u.uShadow, gl.TEXTURE_2D, prog === this.depth ? null : this.shadowTex], [u.uHd, gl.TEXTURE_2D_ARRAY, this.hdTex], [u.uGround, gl.TEXTURE_2D, this.groundTex]]
        .forEach(([loc, target, tex], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(target, tex); gl.uniform1i(loc, i); });
      gl.activeTexture(gl.TEXTURE0);
    };
    const things = (prog) => {
      const draw = (m) => { if (m.count) { gl.bindVertexArray(m.vao); gl.drawArrays(gl.TRIANGLES, 0, m.count); } };
      draw(this.scene); draw(this.chars);
      for (const f of list) {
        const a = [0, Math.PI, -Math.PI / 2, Math.PI / 2][f.facing] ?? 0, c = Math.cos(a), s = Math.sin(a), bob = Math.abs(Math.sin((f.walk ?? 0) / 16 * Math.PI)) * 0.07;
        gl.uniformMatrix4fv(prog.u.uModel, false, new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, f.x, bob, f.z, 1]));
        draw(this.figure(f.coat));
      }
      gl.uniformMatrix4fv(prog.u.uModel, false, IDENTITY); gl.uniform1i(prog.u.uInstanced, 1);
      for (const m of [this.tree, this.tuft]) if (m.instances) { gl.bindVertexArray(m.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, m.count, m.instances); }
      gl.uniform1i(prog.u.uInstanced, 0);
    };

    gl.enable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFb); gl.viewport(0, 0, this.shadowSize, this.shadowSize); gl.clear(gl.DEPTH_BUFFER_BIT);
    use(this.depth, sun); things(this.depth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
    gl.clearColor(...sky, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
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
