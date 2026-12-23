// WebGL2 renderer. Gameplay lives in the plane z = 0; everything is built from primitives in code.
// The camera uses an off-axis projection: the plane z = 0 maps to the screen exactly like in the 2D
// renderer, so drawing input, labels and the camera logic are shared with it.
(function (root) {
  'use strict';
  const G = (root.Jelly = root.Jelly || {});
  const C = G.CFG, W = C.WIDTH, PI = Math.PI;
  const DIST = 1700; // camera distance from the gameplay plane
  const BACK = -190, FLOATS = 18, MAX = 3000;
  const SH_W = 768, SH_H = 1536;
  const LIGHT = norm([-0.4, 0.75, 0.8]);

  function norm(v) { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const hash = (n) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };

  const colors = {};
  function col(hex) {
    return colors[hex] || (colors[hex] = [1, 3, 5].map((i) => parseInt(hex.substr(i, 2), 16) / 255));
  }
  const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const light = (hex, k) => lerp3(col(hex), k > 0 ? [1, 1, 1] : [0, 0, 0], Math.abs(k));

  // ---------- affine transforms: 12 floats, columns x, y, z, origin ----------
  function xf(x, y, z, rx, ry, rz, sx, sy, sz) {
    const a = Math.cos(rx || 0), b = Math.sin(rx || 0), c = Math.cos(ry || 0), d = Math.sin(ry || 0), e = Math.cos(rz || 0), f = Math.sin(rz || 0);
    if (sx === undefined) sx = 1; if (sy === undefined) sy = 1; if (sz === undefined) sz = 1;
    return [
      e * c * sx, f * c * sx, -d * sx,
      (e * d * b - f * a) * sy, (f * d * b + e * a) * sy, c * b * sy,
      (e * d * a + f * b) * sz, (f * d * a - e * b) * sz, c * a * sz,
      x, y, z
    ];
  }
  function mul(p, q) {
    const r = new Array(12);
    for (let c = 0; c < 4; c++) for (let i = 0; i < 3; i++) {
      r[c * 3 + i] = p[i] * q[c * 3] + p[3 + i] * q[c * 3 + 1] + p[6 + i] * q[c * 3 + 2] + (c === 3 ? p[9 + i] : 0);
    }
    return r;
  }

  // ---------- meshes: position sign (3), bevel direction (3), normal (3) ----------
  function boxMesh() {
    const v = [], ix = [], id = {};
    const key = (s, a) => s.join() + a;
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
      const s = [x, y, z];
      for (let a = 0; a < 3; a++) {
        id[key(s, a)] = v.length / 9;
        const o = s.slice(), n = [0, 0, 0];
        o[a] = 0; n[a] = s[a];
        v.push(...s, ...o, ...n);
      }
      ix.push(id[key(s, 0)], id[key(s, 1)], id[key(s, 2)]);
    }
    const quad = (a, b, c, d) => ix.push(a, b, c, b, d, c);
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3, c = (a + 2) % 3;
      const at = (sa, sb, sc, ax) => { const s = []; s[a] = sa; s[b] = sb; s[c] = sc; return id[key(s, ax)]; };
      for (const s of [-1, 1]) quad(at(s, -1, -1, a), at(s, 1, -1, a), at(s, -1, 1, a), at(s, 1, 1, a));
      // rounded edges parallel to axis a
      for (const sb of [-1, 1]) for (const sc of [-1, 1]) quad(at(-1, sb, sc, b), at(1, sb, sc, b), at(-1, sb, sc, c), at(1, sb, sc, c));
    }
    return { v, ix };
  }
  // Surface of revolution around Y. profile: [radius, y, normalRadius, normalY]
  function latheMesh(profile, seg) {
    const v = [], ix = [];
    for (const p of profile) for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * PI * 2, c = Math.cos(a), s = Math.sin(a);
      v.push(c * p[0], p[1], s * p[0], 0, 0, 0, c * p[2], p[3], s * p[2]);
    }
    for (let j = 0; j < profile.length - 1; j++) for (let i = 0; i < seg; i++) {
      const a = j * (seg + 1) + i, b = a + seg + 1;
      ix.push(a, b, a + 1, b, b + 1, a + 1);
    }
    return { v, ix };
  }
  const MESHES = {
    box: boxMesh(),
    ball: latheMesh(Array.from({ length: 9 }, (_, i) => { const a = (i / 8) * PI - PI / 2, c = Math.cos(a), s = Math.sin(a); return [c, s, c, s]; }), 14),
    cone: latheMesh([[0, -1, 0, -1], [1, -1, 0, -1], [1, -1, 0.9, 0.45], [0, 1, 0.9, 0.45]], 12),
    cyl: latheMesh([[0, -1, 0, -1], [1, -1, 0, -1], [1, -1, 1, 0], [1, 1, 1, 0], [1, 1, 0, 1], [0, 1, 0, 1]], 14)
  };

  // ---------- shaders ----------
  const VIEW = `
uniform vec3 uEye; uniform vec4 uRect; // left, bottom, width, height of the plane z = 0
vec4 view(vec3 p){
  float w=(uEye.z-p.z)/uEye.z;
  vec2 q=(p.xy-uEye.xy+(uEye.xy-uRect.xy)*w)*2./uRect.zw-w;
  return vec4(q,1.0833*w-.4167,w); // near .2, far 5 (in camera distances)
}`;
  const INST = `
layout(location=0) in vec3 aS; layout(location=1) in vec3 aO; layout(location=2) in vec3 aN;
layout(location=3) in vec3 c0; layout(location=4) in vec3 c1; layout(location=5) in vec3 c2; layout(location=6) in vec3 c3;
layout(location=7) in vec4 aCol; layout(location=8) in vec2 aFx;
vec3 place(){
  vec3 l=max(vec3(length(c0),length(c1),length(c2)),.001);
  float r=min(aFx.x,min(l.x,min(l.y,l.z)));
  vec3 p=aS-aO*r/l;
  return c0*p.x+c1*p.y+c2*p.z+c3;
}`;
  const VS = `#version 300 es
precision highp float;${VIEW}${INST}
uniform mat4 uLightM;
out vec3 vN; out vec3 vP; out vec4 vCol; out float vJelly; out vec3 vS;
void main(){
  vP=place();
  vN=c0*aN.x/max(dot(c0,c0),1e-4)+c1*aN.y/max(dot(c1,c1),1e-4)+c2*aN.z/max(dot(c2,c2),1e-4);
  vN=normalize(vN);
  vCol=aCol; vJelly=aFx.y;
  vS=(uLightM*vec4(vP+vN*3.,1.)).xyz*.5+.5;
  gl_Position=view(vP);
}`;
  const FS = `#version 300 es
precision highp float; precision highp sampler2DShadow;
in vec3 vN; in vec3 vP; in vec4 vCol; in float vJelly; in vec3 vS;
uniform vec3 uEye; uniform vec3 uL; uniform vec3 uFog; uniform vec3 uAmb; uniform float uLava; uniform float uShadow;
uniform sampler2DShadow uMap;
out vec4 o;
void main(){
  vec3 n=normalize(vN), v=normalize(uEye-vP);
  float s=1.;
  if(uShadow>.5&&all(greaterThan(vS,vec3(.002)))&&all(lessThan(vS,vec3(.998)))){
    vec2 t=vec2(${(1 / SH_W).toFixed(6)},${(1 / SH_H).toFixed(6)});
    float z=vS.z-.0012;
    s=(texture(uMap,vec3(vS.xy+t*vec2(-.6,-.6),z))+texture(uMap,vec3(vS.xy+t*vec2(.6,-.6),z))+texture(uMap,vec3(vS.xy+t*vec2(-.6,.6),z))+texture(uMap,vec3(vS.xy+t*vec2(.6,.6),z)))*.25;
  }
  float d=max(dot(n,uL),0.)*s;
  float up=n.y*.5+.5;
  vec3 c=vCol.rgb*(mix(uAmb*.80,vec3(.86),up)+d*.40);
  c=min(c,vec3(1.))*mix(1.,.93,smoothstep(.8,1.1,min(c.r,min(c.g,c.b))));
  c+=pow(max(dot(n,normalize(uL+v)),0.),40.)*s*.16;
  float f=pow(1.-max(dot(n,v),0.),2.);
  c=mix(c,vCol.rgb*1.15+.12+f*.35,vJelly*.55);
  float g=exp(-max(vP.y-uLava,0.)/150.);
  c+=vec3(1.,.38,.05)*g*(.18+.5*max(-n.y,0.)+.12*max(n.z,0.));
  c=mix(c,vCol.rgb,vCol.a);
  float w=(uEye.z-vP.z)/uEye.z;
  c=mix(c,uFog,smoothstep(1.06,2.,w)*.6*(1.-vCol.a));
  o=vec4(c,1.);
}`;
  const SVS = `#version 300 es
precision highp float;${INST}
uniform mat4 uLightM;
void main(){ gl_Position=uLightM*vec4(place()+c0*aN*0.,1.); }`;
  const SFS = `#version 300 es
precision mediump float; void main(){}`;
  const SKYVS = `#version 300 es
precision highp float; out float vY;
void main(){ vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.); vY=p.y*.5+.5; gl_Position=vec4(p,0.,1.); }`;
  const SKYFS = `#version 300 es
precision highp float; in float vY; uniform vec3 uTop,uBot; out vec4 o;
void main(){ o=vec4(mix(uBot,uTop,clamp(vY,0.,1.)),1.); }`;
  const LVS = `#version 300 es
precision highp float;${VIEW}
layout(location=0) in vec3 aP; // u, z 0..1, skirt
uniform float uLava,uT; uniform vec2 uSpan;
out vec3 vP; out float vD;
void main(){
  float x=uSpan.x+aP.x*uSpan.y, z=mix(${BACK.toFixed(1)},70.,aP.y);
  float y=uLava+sin(x*.018+uT*2.2)*7.+sin(x*.041-uT*1.6+z*.03)*5.+sin(z*.05+uT*1.8)*4.;
  vD=aP.z*1600.; y-=vD; vP=vec3(x,y,z);
  gl_Position=view(vP);
}`;
  const LFS = `#version 300 es
precision highp float; in vec3 vP; in float vD; uniform float uT; out vec4 o;
float h(vec2 p){ p=fract(p*vec2(.1031,.1030)); p+=dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x*7.); }
float cell(vec2 p,float k){ vec2 i=floor(p); return .5+.5*sin(uT*k*(.6+h(i))+h(i+9.)*6.28); }
void main(){
  vec3 c;
  if(vD<.5){
    float a=cell(vP.xz/34.+vec2(uT*.15,0.),1.6)*.6+cell(vP.xz/15.,2.2)*.4;
    c=mix(vec3(1.,.40,.02),vec3(1.,.76,.22),smoothstep(.3,.9,a));
  }else{
    float a=cell(vec2(vP.x/38.,vP.y/38.-uT*.4),1.4);
    c=mix(vec3(1.,.52,.05),vec3(.80,.18,.02),clamp(vD/420.,0.,1.))+a*.10;
    c=mix(vec3(1.,.86,.36),c,smoothstep(4.,16.,vD));
  }
  o=vec4(c,1.);
}`;

  class Renderer3D extends G.Renderer {
    constructor(host, overlay) {
      super(overlay, true);
      this.host = host;
      this.yaw = 0; this.heroZ = 0; this.eyeX = W / 2;
      this.quality = 2; this.slowT = 0; this.slowN = 0;
      this.data = {};
      for (const k in MESHES) this.data[k] = { buf: new Float32Array(MAX * FLOATS), n: 0 };
      const gl = host.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' });
      if (!gl) throw new Error('no webgl2');
      this.gl = gl;
      this.initGL();
      host.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
      host.addEventListener('webglcontextrestored', () => { this.initGL(); this.lost = false; });
      this.resize();
    }

    resize() {
      super.resize();
      if (!this.host) return; // called from the base constructor
      this.glDpr = Math.min(this.quality, this.dpr);
      this.host.width = Math.round(this.cssW * this.glDpr);
      this.host.height = Math.round(this.cssH * this.glDpr);
    }

    // ---------- GL setup ----------
    program(vs, fs) {
      const gl = this.gl, p = gl.createProgram();
      for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(t);
        gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
      const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
      for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
      return { p, u };
    }

    initGL() {
      const gl = this.gl;
      this.main = this.program(VS, FS);
      this.shadow = this.program(SVS, SFS);
      this.skyP = this.program(SKYVS, SKYFS);
      this.lavaP = this.program(LVS, LFS);
      this.emptyVao = gl.createVertexArray();

      for (const k in MESHES) {
        const m = MESHES[k], d = this.data[k];
        d.vao = gl.createVertexArray();
        gl.bindVertexArray(d.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.v), gl.STATIC_DRAW);
        for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12); }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(m.ix), gl.STATIC_DRAW);
        d.count = m.ix.length;
        d.vbo = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, d.vbo);
        gl.bufferData(gl.ARRAY_BUFFER, d.buf.byteLength, gl.DYNAMIC_DRAW);
        const at = (loc, size, off) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, FLOATS * 4, off * 4); gl.vertexAttribDivisor(loc, 1); };
        at(3, 3, 0); at(4, 3, 3); at(5, 3, 6); at(6, 3, 9); at(7, 4, 12); at(8, 2, 16);
      }

      // Lava: a wavy strip from the back wall to the front plus a front skirt.
      const NX = 72, rows = [[0, 0], [0.25, 0], [0.5, 0], [0.75, 0], [1, 0], [1, 0.0005], [1, 0.3], [1, 1]], v = [], ix = [];
      rows.forEach((r) => { for (let i = 0; i <= NX; i++) v.push(i / NX, r[0], r[1]); });
      for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, b = a + NX + 1; ix.push(a, b, a + 1, b, b + 1, a + 1); }
      this.lavaVao = gl.createVertexArray();
      this.lavaN = ix.length;
      gl.bindVertexArray(this.lavaVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW);
      gl.bindVertexArray(null);

      this.map = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.map);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SH_W, SH_H);
      const tp = (k, x) => gl.texParameteri(gl.TEXTURE_2D, k, x);
      tp(gl.TEXTURE_MIN_FILTER, gl.LINEAR); tp(gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      tp(gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); tp(gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      tp(gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); tp(gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
      this.fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.map, 0);
      gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // ---------- instance helpers ----------
    // m: parent transform or null. c: colour array. o: { r: bevel, glow: 0..1, jelly: 0..1, rx, ry, rz }
    put(mesh, m, x, y, z, hx, hy, hz, c, o) {
      const d = this.data[mesh];
      if (d.n >= MAX) return;
      const b = d.buf, i = d.n++ * FLOATS;
      if (!m && !(o && (o.rx || o.ry || o.rz))) {
        b[i] = hx; b[i + 1] = 0; b[i + 2] = 0; b[i + 3] = 0; b[i + 4] = hy; b[i + 5] = 0; b[i + 6] = 0; b[i + 7] = 0; b[i + 8] = hz;
        b[i + 9] = x; b[i + 10] = y; b[i + 11] = z;
      } else {
        let t = xf(x, y, z, o && o.rx, o && o.ry, o && o.rz, hx, hy, hz);
        if (m) t = mul(m, t);
        for (let k = 0; k < 12; k++) b[i + k] = t[k];
      }
      b[i + 12] = c[0]; b[i + 13] = c[1]; b[i + 14] = c[2];
      b[i + 15] = (o && o.glow) || 0;
      b[i + 16] = o && o.r !== undefined ? o.r : 3;
      b[i + 17] = (o && o.jelly) || 0;
    }
    // Box by ranges
    span(x1, x2, y1, y2, z1, z2, c, o) { this.put('box', null, (x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2, (x2 - x1) / 2, (y2 - y1) / 2, (z2 - z1) / 2, c, o); }

    // Position on the plane z = 0 that covers the point (x, y, z) on screen, for text labels.
    project(x, y, z) { const w = (DIST - z) / DIST; return { x: this.eyeX + (x - this.eyeX) / w, y: this.eyeY + (y - this.eyeY) / w }; }

    // ---------- frame ----------
    draw(sim, dt, alpha, info) {
      const pos = this.advance(sim, dt, alpha);
      this.adapt(dt);
      if (this.lost) return;
      const h = sim.hero, k = Math.min(1, dt * 3);
      this.eyeX += (W / 2 + (pos.x - W / 2) * 0.55 - this.eyeX) * k;
      this.eyeY = this.camY + this.viewH * 0.68;
      this.y1 = this.camY - 60; this.y2 = this.camY + this.viewH + 60;
      this.left = -this.ox / this.scale; this.right = W + this.ox / this.scale;
      for (const m in this.data) this.data[m].n = 0;

      const th = this.themeAt(this.camY + this.viewH / 2);
      this.theme = th.t > 0.5 ? th.b : th.a;
      const top = lerp3(col(th.a.top), col(th.b.top), th.t), bot = lerp3(col(th.a.sky), col(th.b.sky), th.t);

      this.scenery();
      this.tower();
      const floors = this.visibleFloors(sim);
      for (const f of floors) this.floor(f, sim);
      if (info.best > 5) this.recordBar(info.best);
      for (const l of sim.lines) this.ribbon(l.pts, l.life < C.LINE.BLINK && Math.floor(l.life * 10) % 2 ? 'dim' : 'line');
      if (this.fail) { this.fail.t -= dt; if (this.fail.t <= 0) this.fail = null; else this.ribbon(this.fail.pts, 'fail'); }
      if (sim.stroke && sim.stroke.pts.length > 1) this.ribbon(sim.stroke.pts, sim.gold > 0 ? 'gold' : 'stroke');
      if (info.hints) this.hints(sim);
      if (sim.phase === 'hook' && !sim.stroke) this.hookGuide();
      this.heroStep(sim, pos, h, dt);
      if (sim.phase !== 'dead' && sim.phase !== 'over' && !(h.safe > 0 && Math.floor(this.time * 14) % 2)) this.hero(sim, pos, h, info.skin);
      this.bubbles(sim);
      this.cubes(dt);

      let sx = 0, sy = 0;
      if (this.shake > 0) { this.shake = Math.max(0, this.shake - dt * 2.2); sx = (Math.random() - 0.5) * this.shake * 16; sy = (Math.random() - 0.5) * this.shake * 16; }
      this.render({
        eye: [this.eyeX, this.eyeY, DIST], rect: [this.left + sx, this.camY + sy, this.cssW / this.scale, this.viewH],
        w: this.host.width, h: this.host.height, top, bot, lava: sim.lavaY, shadow: this.quality > 1, sky: true
      });
      this.labels(sim, floors, info, dt);
    }

    // Lowers the resolution, then the shadows, when the device cannot keep up.
    adapt(dt) {
      if (dt <= 0 || dt > 0.09 || this.quality <= 1) return;
      this.slowT += dt; this.slowN++;
      if (this.slowN < 90) return;
      if (this.slowT / this.slowN > 0.0215) { this.quality -= 0.5; this.resize(); }
      this.slowT = 0; this.slowN = 0;
    }

    lightMatrix() {
      const f = LIGHT, r = norm(cross([0, 1, 0], f)), u = cross(f, r);
      const hx = 520, hy = this.viewH * 0.5 * u[1] + 240, hz = 1400;
      const c = [W / 2, this.camY + this.viewH / 2, -60];
      // Snap to shadow texels, so edges do not crawl while the camera moves.
      const tx = (2 * hx) / SH_W, ty = (2 * hy) / SH_H;
      const cx = Math.round(dot(c, r) / tx) * tx, cy = Math.round(dot(c, u) / ty) * ty, cz = dot(c, f);
      return new Float32Array([
        r[0] / hx, u[0] / hy, -f[0] / hz, 0, r[1] / hx, u[1] / hy, -f[1] / hz, 0, r[2] / hx, u[2] / hy, -f[2] / hz, 0,
        -cx / hx, -cy / hy, cz / hz, 1
      ]);
    }

    instances() {
      const gl = this.gl;
      for (const k in this.data) {
        const d = this.data[k];
        if (!d.n) continue;
        gl.bindVertexArray(d.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, d.count, gl.UNSIGNED_SHORT, 0, d.n);
      }
    }

    render(v) {
      const gl = this.gl, m = this.main;
      for (const k in this.data) {
        const d = this.data[k];
        if (!d.n) continue;
        gl.bindBuffer(gl.ARRAY_BUFFER, d.vbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, d.buf, 0, d.n * FLOATS);
      }
      const lm = this.lightMatrix();
      gl.enable(gl.DEPTH_TEST);
      if (v.shadow) {
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
        gl.viewport(0, 0, SH_W, SH_H);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.useProgram(this.shadow.p);
        gl.uniformMatrix4fv(this.shadow.u.uLightM, false, lm);
        gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(2, 4);
        this.instances();
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      gl.viewport(0, 0, v.w, v.h);
      gl.clearColor(v.bot[0], v.bot[1], v.bot[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (v.sky) {
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(this.skyP.p);
        gl.uniform3fv(this.skyP.u.uTop, v.top); gl.uniform3fv(this.skyP.u.uBot, v.bot);
        gl.bindVertexArray(this.emptyVao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.enable(gl.DEPTH_TEST);
      }
      gl.bindTexture(gl.TEXTURE_2D, this.map);
      gl.useProgram(m.p);
      gl.uniform3fv(m.u.uEye, v.eye); gl.uniform4fv(m.u.uRect, v.rect); gl.uniformMatrix4fv(m.u.uLightM, false, lm);
      gl.uniform3fv(m.u.uL, LIGHT); gl.uniform3fv(m.u.uFog, v.bot);
      gl.uniform3fv(m.u.uAmb, lerp3([0.8, 0.8, 0.95], v.bot, 0.35));
      gl.uniform1f(m.u.uLava, v.lava); gl.uniform1f(m.u.uShadow, v.shadow ? 1 : 0); gl.uniform1i(m.u.uMap, 0);
      this.instances();
      if (v.sky && v.lava > this.camY - 40) {
        const l = this.lavaP, pad = (this.right - this.left) * 0.12 + 60;
        gl.useProgram(l.p);
        gl.uniform3fv(l.u.uEye, v.eye); gl.uniform4fv(l.u.uRect, v.rect);
        gl.uniform1f(l.u.uLava, v.lava); gl.uniform1f(l.u.uT, this.time % 1000);
        gl.uniform2f(l.u.uSpan, this.left - pad, this.right - this.left + pad * 2);
        gl.bindVertexArray(this.lavaVao);
        gl.drawElements(gl.TRIANGLES, this.lavaN, gl.UNSIGNED_SHORT, 0);
      }
      gl.bindVertexArray(null);
    }

    // ---------- scenery ----------
    scenery() {
      const space = this.theme === G.THEMES[2], step = 210, white = [1, 1, 1];
      // The visible area grows with depth, so walk the range as seen at the farthest layer.
      const lo = this.eyeY - (this.eyeY - this.camY) * 1.75 - 200, hi = this.eyeY + (this.y2 - this.eyeY) * 1.75 + 200;
      const half = ((this.right - this.left) / 2) * 1.7, per = Math.max(1, Math.round(half / 620));
      for (let n = Math.floor(lo / step); n * step < hi; n++) {
        for (let k = 0; k < per; k++) {
          const s = n * 3.3 + k * 17.7, r = hash(s), z = -520 - hash(s + 4) * 720;
          const x = W / 2 - half + ((k + r) / per) * half * 2, y = n * step + hash(s + 9) * 150;
          if (!space) {
            const q = 34 + hash(s + 2) * 30, dx = Math.sin(this.time * 0.15 + s) * 30, c = this.theme.puff;
            const o = { r: 9, glow: 0.35 };
            this.put('box', null, x + dx, y, z, q * 2, q * 0.5, q * 0.8, c, o);
            this.put('box', null, x + dx - q * 0.2, y + q * 0.7, z, q, q * 0.55, q * 0.6, c, o);
            this.put('box', null, x + dx + q * 1.1, y + q * 0.3, z + q * 0.5, q * 0.6, q * 0.4, q * 0.5, white, o);
          } else {
            for (let j = 0; j < 7; j++) {
              const q = 2.5 + hash(s + j * 5) * 4;
              this.put('box', null, W / 2 - half + hash(s * 2 + j * 3.1) * half * 2, y + hash(s + j) * step, -1200, q, q, q, white, { glow: 1, r: 0 });
            }
            if (r > 0.6) {
              const q = 34 + hash(s + 2) * 40, m = xf(x, y, -1150, 0.4, this.time * 0.25 + s, 0.3);
              const c = col(['#8A5A78', '#3F6E8E', '#7A4A96'][Math.floor(r * 97) % 3]);
              this.put('box', m, 0, 0, 0, q, q, q, c, { r: 10 });
              this.put('box', m, 0, 0, 0, q * 1.7, q * 0.09, q * 1.7, col('#8F7FA8'), { r: 2 });
            }
          }
        }
      }
    }

    tower() {
      const w = this.theme.wall[0], a = light(w, 0.12), b = light(w, 0.32), c = light(w, -0.1), bh = 96;
      const lo = this.eyeY - (this.eyeY - this.y1) * 1.15, hi = this.eyeY + (this.y2 - this.eyeY) * 1.15;
      for (let n = Math.floor(lo / bh); n * bh < hi; n++) {
        const y = n * bh, k = n % 2 ? a : b;
        this.span(-60, 0, y + 2, y + bh - 2, BACK, 34, k, { r: 6 });
        this.span(W, W + 60, y + 2, y + bh - 2, BACK, 34, k, { r: 6 });
        // Back frame with large windows to the sky
        this.span(0, 66, y + 2, y + bh - 2, BACK - 26, BACK, n % 2 ? b : a, { r: 5 });
        this.span(W - 66, W, y + 2, y + bh - 2, BACK - 26, BACK, n % 2 ? b : a, { r: 5 });
        if (n % 5 === 0) this.span(50, W - 50, y + 24, y + 62, BACK - 24, BACK - 2, c, { r: 6 });
      }
    }

    recordBar(best) {
      const y = best * C.UNITS_PER_M;
      if (y < this.y1 || y > this.y2) return;
      for (let x = 12; x < W; x += 58) this.put('box', null, x + 17, y, BACK + 12, 17, 5, 5, col('#FFD23F'), { glow: 0.5, r: 3 });
    }

    // ---------- floors ----------
    floor(f, sim) {
      const hex = f.cp ? '#EDF0FA' : f.ice ? '#8FDDF8' : this.themeOf(f).blocks[f.color][0];
      const c = col(hex), top = light(hex, 0.16), z1 = -120, z2 = 58;
      if (f.beam) this.beam(f.beam, sim.clock);
      this.span(f.x1 + 2, f.x2 - 2, f.y - 44, f.y - 6, z1, z2, f.cp ? col('#E3E8F7') : c, { r: 6 });
      this.span(f.x1, f.x2, f.y - 11, f.y, z1 - 3, z2 + 4, top, { r: 4, jelly: f.ice ? 0.35 : 0 });
      if (f.ice) {
        for (let i = 0; i < 6; i++) {
          const s = 8 + hash(f.i + i * 3) * 13;
          this.put('cone', null, f.x1 + 20 + (i * (f.w - 40)) / 5, f.y - 11 - s, z2 + 3, 7, s, 6, col('#E9FBFF'), { rz: PI, jelly: 0.8 });
        }
      } else {
        const n = Math.max(1, Math.floor(f.w / 44)), g = f.w / n;
        for (let i = 0; i < n; i++) for (const z of [-92, -48, 38]) this.put('box', null, f.x1 + g * (i + 0.5), f.y + 1, z, 11, 5, 9, top, { r: 4 });
      }
      if (f.cp) this.flag(f, sim);
      for (const s of f.solids) {
        this.span(s.x1, s.x2, s.y1, s.y2 - 8, -78, 44, col('#7F89A3'), { r: 5 });
        this.span(s.x1 - 3, s.x2 + 3, s.y2 - 10, s.y2, -82, 48, col('#AEB7CC'), { r: 4 });
      }
      for (const r of f.haz) this.danger(r);
      if (f.pad) this.pad(f.pad);
      if (f.drop && !sim.taken['d' + f.i]) this.drop(f.drop);
      if (f.chest && !sim.taken['c' + f.i]) this.chest(f.chest.x, f.y);
      if (f.wind) this.windStreaks(f);
    }

    // Spikes and a white cross keep hazards readable without colour.
    danger(r) {
      const red = col('#FF3B30'), white = [1, 1, 1], dark = col('#C81E1E');
      const w = r.x2 - r.x1, h = r.y2 - r.y1, cx = (r.x1 + r.x2) / 2, cy = (r.y1 + r.y2) / 2;
      const spike = (x, y, z, s, rot) => {
        const m = xf(x, y, z, 0, 0, rot || 0);
        this.put('cone', m, 0, s, 0, s * 0.62, s, s * 0.62, red, { glow: 0.12 });
        this.put('cone', m, 0, s * 1.62, 0, s * 0.27, s * 0.42, s * 0.27, white, { glow: 0.2 });
      };
      if (r.type === 'spikes') {
        this.span(r.x1, r.x2, r.y1, r.y1 + 5, -70, 40, dark, { r: 2 });
        const n = Math.round(w / 20);
        for (let i = 0; i < n; i++) for (const z of [-50, -14, 22]) spike(r.x1 + ((i + 0.5) * w) / n, r.y1 + 3, z, 13);
        return;
      }
      const z = r.type === 'float' ? 22 : 34, fz = z + 1;
      this.span(r.x1, r.x2, r.y1, r.y2, r.type === 'float' ? -22 : -60, z, red, { r: 6, glow: 0.15 });
      for (const a of [PI / 4, -PI / 4]) this.put('box', null, cx, cy, fz, w * 0.36, 4, 2.5, white, { rz: a, r: 2, glow: 0.3 });
      if (r.type === 'float') { spike(r.x1 + 3, cy, 0, 8, PI / 2); spike(r.x2 - 3, cy, 0, 8, -PI / 2); spike(cx, r.y2 - 3, 0, 8); spike(cx, r.y1 + 3, 0, 8, PI); } else for (const q of [-40, 10]) for (const d of [-w / 4, w / 4]) spike(cx + d, r.y1 + h - 3, q, 7);
    }

    beam(b, clock) {
      const m = xf(b.x, b.y, 0, 0, 0, b.ph + clock * b.w), dark = col('#2B2D5B'), n = 6, q = (b.r * 2) / n;
      for (let i = 0; i < n; i++) this.put('box', m, -b.r + (i + 0.5) * q, 0, 0, q / 2, 10, 17, col(i % 2 ? '#FF7A00' : '#FFF3D6'), { r: 3 });
      this.put('box', m, -b.r - 2, 0, 0, 5, 13, 20, dark, { r: 4 });
      this.put('box', m, b.r + 2, 0, 0, 5, 13, 20, dark, { r: 4 });
      this.put('cyl', m, 0, 0, 0, 16, 24, 16, dark, { rx: PI / 2 });
      this.put('cyl', null, b.x, b.y, (BACK - 20) / 2, 6, -BACK / 2, 6, col('#8A93A8'), { rx: PI / 2 });
    }

    pad(p) {
      const cx = (p.x1 + p.x2) / 2, w = (p.x2 - p.x1) / 2, b = Math.sin(this.time * 6) * 2;
      this.span(p.x1 + 6, p.x2 - 6, p.y1, p.y1 + 5, -46, 40, col('#2B2D5B'), { r: 2 });
      for (const x of [-w * 0.55, w * 0.55]) for (let i = 0; i < 3; i++) this.put('cyl', null, cx + x, p.y1 + 6 + i * (3.4 + b * 0.3), 0, 11, 1.2, 11, col('#C9CFDF'), { rz: 0.14 });
      this.put('box', null, cx, p.y1 + 17 + b, -3, w, 4.5, 46, col('#FF4FA0'), { r: 4, jelly: 0.4 });
      this.put('box', null, cx, p.y1 + 20 + b, -3, w * 0.62, 3, 30, [1, 1, 1], { r: 2 });
      for (let i = 0; i < 3; i++) {
        const t = (this.time * 0.8 + i / 3) % 1, y = p.y1 + 52 + t * 84, s = Math.sin(t * PI);
        for (const d of [-1, 1]) this.put('box', null, cx + d * 10 * s, y, 0, 14 * s, 4 * s, 4, [1, 1, 1], { rz: -d * 0.7, glow: 0.7, r: 2 });
      }
    }

    drop(d) {
      const y = d.y + Math.sin(this.time * 3 + d.y) * 5, m = xf(d.x, y, 0, 0, this.time * 2, 0), c = col('#1E66FF');
      this.put('ball', m, 0, -5, 0, 15, 15, 15, c, { jelly: 0.8 });
      this.put('cone', m, 0, 14, 0, 12.6, 15, 12.6, c, { jelly: 0.8 });
      this.put('ball', null, d.x - 5, y - 1, 13, 3.5, 5, 2.5, [1, 1, 1], { glow: 0.8 });
    }

    chest(x, fy) {
      const m = xf(x, fy + Math.abs(Math.sin(this.time * 4)) * 5, -10, 0, Math.sin(this.time * 1.5) * 0.5, 0);
      const wood = col('#B5713A'), gold = col('#FFD23F');
      this.put('box', m, 0, 14, 0, 27, 14, 19, wood, { r: 3 });
      this.put('box', m, 0, 34, 0, 28, 8, 20, col('#CF8A4C'), { r: 7 });
      this.put('box', m, 0, 27, 0, 29, 2.5, 21, gold, { r: 1 });
      for (const d of [-19, 19]) this.put('box', m, d, 21, 0, 3, 21.5, 20.6, gold, { r: 1 });
      this.put('box', m, 0, 25, 20, 6, 7, 3, gold, { r: 2, glow: 0.3 });
      for (let i = 0; i < 6; i++) { const a = this.time * 1.4 + (i * PI) / 3; this.put('box', null, x + Math.cos(a) * 46, fy + 34 + Math.sin(a * 2) * 16, -10 + Math.sin(a) * 34, 4, 4, 4, gold, { rz: a, ry: a, glow: 0.7, r: 1 }); }
    }

    flag(f, sim) {
      const on = sim.cp >= f.i, x = f.side < 0 ? 30 : W - 30, d = -f.side, c = col(on ? '#4CD964' : '#A9B0C4');
      this.put('cyl', null, x, f.y + 52, -50, 4, 52, 4, col('#4A5068'));
      this.put('ball', null, x, f.y + 106, -50, 7, 7, 7, col('#FFD23F'));
      for (let i = 0; i < 5; i++) this.put('box', null, x + d * (10 + i * 12), f.y + 84 + Math.sin(this.time * 5 - i * 0.8) * i * 0.9, -50 + Math.sin(this.time * 5 - i * 0.8) * i * 2, 7, 17 - i * 2.4, 2.5, c, { r: 1 });
    }

    windStreaks(f) {
      const d = Math.sign(f.wind);
      for (let i = 0; i < 7; i++) {
        const x = ((hash(f.i * 5 + i) * 800 + this.time * 280) % 800) - 40;
        this.put('box', null, d > 0 ? x : W - x, f.y - 15 - i * 15, -80 + hash(i + f.i) * 130, 30, 1.8, 1.8, [1, 1, 1], { glow: 0.8, r: 1 });
      }
    }

    // ---------- lines and guides ----------
    ribbon(pts, kind) {
      const edge = col({ line: '#1E66FF', dim: '#8DB4FF', stroke: '#5B92FF', gold: '#E09A00', fail: '#FF3B30' }[kind]);
      const mid = kind === 'fail' ? col('#FFC9C5') : [1, 1, 1], glow = kind === 'line' ? 0.25 : 0.45;
      const gap = Math.max(1, Math.floor(pts.length / 40)); // strokes in progress have dense points
      let a = pts[0];
      for (let i = gap; ; i += gap) {
        const last = i >= pts.length - 1, b = pts[last ? pts.length - 1 : i];
        const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy);
        if (l > 0.5) {
          const m = xf((a.x + b.x) / 2, (a.y + b.y) / 2, 0, 0, 0, Math.atan2(dy, dx)), h = l / 2 + 3;
          this.put('box', m, 0, -5, 0, h, 8, 34, edge, { r: 3, glow });
          this.put('box', m, 0, -5, 0, h, 4, 36, mid, { r: 1, glow: 0.6 });
          this.put('box', m, 0, -5, 0, h, 9, 25, mid, { r: 1, glow });
        }
        a = b;
        if (last) break;
      }
    }

    dashed(pts) {
      let acc = (this.time * 50) % 46;
      const pulse = 1 + 0.18 * Math.sin(this.time * 7);
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], l = Math.hypot(b.x - a.x, b.y - a.y), rz = Math.atan2(b.y - a.y, b.x - a.x);
        let d = acc;
        for (; d < l; d += 46) {
          const x = a.x + ((b.x - a.x) * d) / l, y = a.y + ((b.y - a.y) * d) / l;
          this.put('box', null, x, y, 0, 16, 10 * pulse, 14, col('#1E66FF'), { rz, r: 5, glow: 0.6 });
          this.put('box', null, x, y, 2, 13, 6 * pulse, 14, [1, 1, 1], { rz, r: 3, glow: 0.9 });
        }
        acc = d - l;
      }
      const t = Math.min(1, (this.time * 0.8) % 1.25) * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(t)), q = t - i;
      const x = pts[i].x + (pts[i + 1].x - pts[i].x) * q, y = pts[i].y + (pts[i + 1].y - pts[i].y) * q;
      this.put('ball', null, x, y, 34, 14, 14, 14, [1, 1, 1], { glow: 0.6 });
      this.put('cyl', null, x, y, 22, 21, 2, 21, col('#1E66FF'), { rx: PI / 2, glow: 0.5 });
    }

    hookGuide() {
      const pts = [];
      for (let i = 0; i <= 10; i++) { const u = i / 5 - 1; pts.push({ x: G.HOOK.x + u * 110, y: G.HOOK.lineY + u * u * 36 }); }
      this.dashed(pts);
    }

    // ---------- hero ----------
    // Turns smoothly and leans out in front of a ledge while flying through it.
    heroStep(sim, pos, h, dt) {
      const want = sim.phase === 'hook' ? 0.25 : h.dir * 0.85;
      this.yaw += (want - this.yaw) * Math.min(1, dt * 14);
      let z = 0;
      if (!h.grounded && sim.phase === 'play') {
        const lo = pos.y - 14 + Math.min(0, h.vy * 0.1), hi = pos.y + 74 + Math.max(0, h.vy * 0.12);
        for (const f of sim.nearFloorsAt(pos.y + 40)) if (h.vy > 0 || pos.y < f.y - 8) if (pos.x > f.x1 - 24 && pos.x < f.x2 + 24 && hi > f.y - 44 && lo < f.y) z = 92;
      }
      this.heroZ += (z - this.heroZ) * Math.min(1, dt * (z ? 22 : 12));
    }

    hero(sim, pos, h, skin) {
      const st = !h.grounded && sim.phase === 'play' ? Math.min(0.2, Math.abs(h.vy) / 5000) : 0;
      const k = this.squash + st;
      let tilt = 0;
      if (h.grounded && h.on && h.on.pts) {
        const a = G.Sim.lineTop(h.on, h.x + 8, 20), b = G.Sim.lineTop(h.on, h.x - 8, 20);
        tilt = Math.atan2(a - b, 16) * 0.5;
      } else if (h.knock > 0) tilt = h.knock * 10;
      const s = 1 - k * 0.8, base = xf(pos.x, pos.y + (h.grounded && h.on && h.on.pts ? 3 : 0), this.heroZ, 0, 0, tilt, s, 1 + k, s);
      this.figure(mul(base, xf(0, 0, 0, 0, this.yaw, 0)), skin, { run: h.grounded, scared: sim.phase === 'hook' || h.vy < -500 });
    }

    // Feet at the origin, facing +z, about 66 units tall.
    figure(m, skin, o) {
      const t = this.time, run = o.run ? Math.sin(t * 17) : 0.45, legs = col(skin.legs), body = col(skin.body), jelly = col(skin.jelly);
      const dark = col('#1B1F3B'), white = [1, 1, 1];
      for (const s of [-1, 1]) {
        const leg = mul(m, xf(s * 7, 15, 0, s * run * 0.95, 0, 0));
        this.put('box', leg, 0, -7, 0, 5, 7.5, 6, legs, { r: 2 });
        const arm = mul(m, xf(s * 17, 30, 0, o.scared ? PI * 0.93 + Math.sin(t * 24 + s) * 0.25 : -s * run * 0.9, 0, s * 0.12));
        this.put('box', arm, 0, -7.5, 0, 3.8, 9, 4.6, jelly, { r: 2.5, jelly: 0.8 });
      }
      this.put('box', m, 0, 22, 0, 13, 10, 8.5, body, { r: 3 });
      const w = Math.sin(t * 9) * 0.035, head = mul(m, xf(0, 31, 0, 0, 0, 0, 1 - w, 1 + w, 1 - w));
      this.put('box', head, 0, 17.5, 0, 21.5, 17.5, 17.5, jelly, { r: 9, jelly: 1 });
      this.put('box', head, -11, 29.5, 15.6, 5, 2, 1.6, white, { r: 1, glow: 0.8 });
      const big = o.scared ? 1.2 : 1;
      for (const s of [-1, 1]) {
        this.put('ball', head, s * 9, 18, 15.5, 7.4 * big, 8 * big, 4.6, white, { glow: 0.45 });
        this.put('ball', head, s * 9 + 0.8, 17, 19.2, 3.6, 4.2, 2.2, dark);
        this.put('ball', head, s * 9 + 2, 19, 21, 1.2, 1.2, 0.8, white, { glow: 1 });
      }
      if (o.scared) this.put('ball', head, 0, 6, 17.2, 4, 4.6, 1.8, dark); else this.put('box', head, 0, 6.5, 17.4, 5, 1.7, 1.2, dark, { r: 1 });
      this.hat3(mul(head, xf(0, 34.5, 0)), skin.hat);
    }

    hat3(m, id) {
      const box = (x, y, z, a, b, c, hex, r) => this.put('box', m, x, y, z, a, b, c, col(hex), { r: r === undefined ? 2 : r });
      if (id === 'leaf') { box(0, 4, 0, 2, 5, 2, '#3BB54A', 1); this.put('box', m, 7, 9, 0, 8, 2, 5, col('#3BB54A'), { r: 2, rz: 0.3 }); } else if (id === 'beanie') { box(0, 5, 0, 19, 7, 15.5, '#E8453C', 6); box(0, 0, 0, 22.5, 3.5, 18.5, '#FFFFFF', 3); this.put('ball', m, 0, 15, 0, 6, 6, 6, [1, 1, 1]); } else if (id === 'antenna') { this.put('cyl', m, 0, 7, 0, 1.6, 8, 1.6, col('#C9CBE8')); this.put('ball', m, 0, 18, 0, 6, 6, 6, col('#FFD23F'), { glow: 0.5 }); } else if (id === 'cap') { box(0, 4, 0, 20, 6, 16.5, '#2B6BFF', 5); box(0, 0, 21, 14, 1.8, 10, '#1F52CC', 1.8); } else if (id === 'party') { this.put('cone', m, 0, 14, 0, 12, 16, 12, col('#FF4FA0')); this.put('ball', m, 0, 31, 0, 4, 4, 4, col('#FFD23F')); } else if (id === 'crown') {
        box(0, 2, 0, 17, 4, 15, '#FFD23F', 1);
        for (let i = 0; i < 8; i++) { const a = (i * PI) / 4 + PI / 8; this.put('cone', m, Math.cos(a) * 14.5, 11, Math.sin(a) * 12.5, 4, 7, 4, col(i % 2 ? '#FFD23F' : '#FFE27A')); }
        this.put('ball', m, 0, 2.5, 15.5, 3, 3, 2, col('#E8264A'));
      } else if (id === 'cherry') { this.put('ball', m, 0, 6, 0, 9, 9, 9, col('#E8264A'), { jelly: 0.5 }); this.put('cyl', m, 2, 18, 0, 1.2, 6, 1.2, col('#3BB54A'), { rz: -0.3 }); }
    }

    // ---------- effects ----------
    bubbles(sim) {
      const top = sim.lavaY;
      if (top < this.camY - 60) return;
      const l = this.left, n = Math.min(40, Math.ceil((this.right - l) / 70));
      for (let i = 0; i < n; i++) {
        const p = (this.time * (0.35 + hash(i) * 0.3) + hash(i * 3)) % 1, q = (5 + hash(i * 7) * 10) * Math.sin(p * PI);
        this.put('ball', null, l + (i + hash(i * 11)) * 70, top + 2 + q * 0.4, BACK + 30 + hash(i * 5) * 210, q * 1.3, q, q * 1.3, col('#FFC23D'), { glow: 0.8 });
        const e = (this.time * (0.25 + hash(i + 50) * 0.3) + hash(i * 9)) % 1; // embers
        this.put('box', null, l + hash(i * 13) * (this.right - l) + Math.sin(this.time + i) * 14, top + e * 330, -60 + hash(i) * 90, 3 * (1 - e), 3 * (1 - e), 3 * (1 - e), col('#FF9A2E'), { glow: 1, r: 0, rz: e * 9 });
      }
    }

    cubes(dt) {
      let n = 0;
      for (const p of this.parts) {
        p.t += dt;
        if (p.t >= p.life) continue;
        if (p.z === undefined) { p.z = this.heroZ; p.vz = (Math.random() - 0.35) * 380; }
        p.vy -= p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.a += p.w * dt;
        const r = p.r * Math.min(1, (1 - p.t / p.life) * 2);
        this.put('box', null, p.x, p.y, p.z, r, r, r, p.c.length === 4 ? [1, 1, 1] : col(p.c), { rx: p.a, rz: p.a * 0.7, r: r * 0.25, glow: 0.2 });
        this.parts[n++] = p;
      }
      this.parts.length = n;
    }

    // ---------- text overlay ----------
    labels(sim, floors, info, dt) {
      const c = this.c, s = this.scale * this.dpr;
      const cps = floors.filter((f) => f.cp), hook = sim.phase === 'hook', rec = info.best > 5 ? info.best * C.UNITS_PER_M : -1e9;
      const need = this.texts.length || cps.length || hook || (rec > this.y1 && rec < this.y2);
      if (this.dirty) { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, this.cv.width, this.cv.height); }
      this.dirty = !!need;
      if (!need) return;
      c.setTransform(s, 0, 0, s, this.ox * this.dpr, (this.cssH + this.camY * this.scale) * this.dpr);
      for (const f of cps) {
        if (f.y - 30 < sim.lavaY) continue;
        const p = this.project((f.x1 + f.x2) / 2, f.y - 27, 58);
        c.fillStyle = '#4A5068'; c.font = G.font(24); c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(Math.round(f.y / C.UNITS_PER_M) + ' ' + G.t('m'), p.x, -p.y);
      }
      if (rec > this.y1 && rec < this.y2) { const p = this.project(W / 2, rec + 22, BACK); this.label(G.t('record') + ' ' + info.best + ' ' + G.t('m'), p.x, -p.y, 26, '#FFD23F'); }
      if (hook) this.label(G.t('draw'), W / 2, -(G.HOOK.hoverY + 230), 58, '#fff');
      this.floating(dt);
    }

    // Renders a skin into a small 2D canvas (skin picker).
    preview(cv, skin, on) {
      if (this.lost || this.host.width < cv.width || this.host.height < cv.height) return false;
      for (const m in this.data) this.data[m].n = 0;
      this.figure(xf(0, 0, 0, 0, 0.45, 0), skin, { run: false });
      const w = 78, h = (w * cv.height) / cv.width, bg = on ? [0.867, 0.976, 0.886] : [0.953, 0.965, 1];
      this.render({ eye: [0, 62, DIST], rect: [-w / 2, 6 - h * 0.13, w, h], w: cv.width, h: cv.height, top: bg, bot: bg, lava: -1e6, shadow: false, sky: false });
      cv.getContext('2d').drawImage(this.host, 0, this.host.height - cv.height, cv.width, cv.height, 0, 0, cv.width, cv.height);
      return true;
    }
  }

  // WebGL2 when available, otherwise the Canvas 2D renderer.
  G.createRenderer = function (host) {
    const overlay = document.createElement('canvas');
    overlay.id = 'labels';
    try {
      const r = new Renderer3D(host, overlay);
      host.after(overlay);
      return r;
    } catch (e) {
      // A canvas that already has a WebGL context cannot switch to 2D, so use a fresh one.
      const fresh = host.cloneNode(false);
      host.replaceWith(fresh);
      const r = new G.Renderer(fresh);
      r.host = fresh;
      return r;
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
