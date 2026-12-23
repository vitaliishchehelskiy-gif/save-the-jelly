// Canvas 2D renderer: the fallback without WebGL2 and the base class of the 3D renderer. World Y is negated, so the transform stays unflipped and text is readable.
(function (root) {
  'use strict';
  const G = (root.Jelly = root.Jelly || {});
  const C = G.CFG, W = C.WIDTH, TAU = Math.PI * 2;
  const FONT = '900 {s}px "Arial Rounded MT Bold", "Trebuchet MS", system-ui, sans-serif';
  const font = (s) => FONT.replace('{s}', s);

  // [front, top, side]
  const tri = (hex) => [hex, shade(hex, 0.35), shade(hex, -0.28)];
  function rgb(hex) { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
  function shade(hex, k) {
    const t = k > 0 ? 255 : 0, a = Math.abs(k);
    return 'rgb(' + rgb(hex).map((v) => Math.round(v + (t - v) * a)).join(',') + ')';
  }
  function mix(a, b, t) {
    const p = rgb(a), q = rgb(b);
    return 'rgb(' + p.map((v, i) => Math.round(v + (q[i] - v) * t)).join(',') + ')';
  }

  const THEMES = [
    { top: '#3FA9F5', sky: '#6EC6FF', cloud: 'rgba(255,255,255,.8)', puff: [1, 1, 1], blocks: ['#4CD964', '#FFD23F', '#9B5DE5'].map(tri), wall: tri('#FF9ECF') },
    { top: '#4F8DE0', sky: '#A9E4FF', cloud: 'rgba(255,255,255,.95)', puff: [0.93, 0.98, 1], blocks: ['#58C7F3', '#FFB3DC', '#7F8CFF'].map(tri), wall: tri('#8FC9F2') },
    { top: '#120B3A', sky: '#3B2A86', cloud: 'rgba(150,130,255,.35)', blocks: ['#9B5DE5', '#22CFC4', '#FFD23F'].map(tri), wall: tri('#4A3AA8') }
  ];
  const RED = tri('#FF3B30'), GRAY = tri('#8A93A8'), ICE = tri('#C9F3FF'), WOOD = tri('#B5713A'), CPC = tri('#FFFFFF');

  const hash = (n) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };

  class Renderer {
    constructor(canvas, transparent) {
      this.cv = canvas;
      this.c = canvas.getContext('2d', { alpha: !!transparent });
      this.camY = -500;
      this.shake = 0;
      this.parts = [];
      this.texts = [];
      this.squash = 0; this.squashV = 0;
      this.time = 0;
      this.fail = null;
      this.resize();
    }

    resize() {
      const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      this.cssW = w; this.cssH = h; this.dpr = dpr;
      this.cv.width = Math.round(w * dpr);
      this.cv.height = Math.round(h * dpr);
      this.scale = Math.min(w / W, h / C.MIN_VIEW_H);
      this.ox = (w - W * this.scale) / 2;
      this.viewH = h / this.scale;
      this.skyKey = '';
    }

    toWorld(px, py) {
      return { x: (px - this.ox) / this.scale, y: this.camY + (this.cssH - py) / this.scale };
    }

    // ---------- effects ----------
    burst(x, y, n, colors, o) {
      o = o || {};
      if (this.parts.length > 220) return;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * TAU, v = (o.v || 300) * (0.3 + Math.random());
        this.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v + (o.up || 0), r: (o.r || 8) * (0.6 + Math.random() * 0.8), a: Math.random() * 6, w: (Math.random() - 0.5) * 12, t: 0, life: (o.life || 0.7) * (0.7 + Math.random() * 0.6), c: colors[i % colors.length], g: o.g === undefined ? 1200 : o.g });
      }
    }
    text(s, x, y, size, color) { this.texts.push({ s, x, y, size: size || 44, color: color || '#fff', t: 0 }); if (this.texts.length > 5) this.texts.shift(); }
    kick(v) { this.squashV += v; }

    clearFx() { this.parts = []; this.texts = []; this.fail = null; this.shake = 0; }

    snapCam(sim) { this.camY = this.camTarget(sim, sim.hero.y); }

    // During the opening the camera waits at the rescue point, so lava and the guide are visible at once.
    camTarget(sim, y) { return (sim.phase === 'hook' ? Math.min(y, G.HOOK.hoverY) : y) - this.viewH * 0.3; }

    // ---------- frame ----------
    // Time, camera and squash; returns the interpolated hero position.
    advance(sim, dt, alpha) {
      this.time += dt;
      const h = sim.hero;
      const hx = h.px + (h.x - h.px) * alpha, hy = h.py + (h.y - h.py) * alpha;
      const target = this.camTarget(sim, hy);
      const dist = target - this.camY;
      if (sim.phase !== 'dead' && sim.phase !== 'over') this.camY += dist * (1 - Math.exp(-dt * (Math.abs(dist) > 350 ? 9 : 5)));

      this.squashV += (-this.squash * 420 - this.squashV * 15) * Math.min(dt, 0.033);
      this.squash += this.squashV * Math.min(dt, 0.033);
      this.squash = Math.max(-0.4, Math.min(0.4, this.squash));
      return { x: hx, y: hy };
    }

    draw(sim, dt, alpha, info) {
      const c = this.c, h = sim.hero;
      const { x: hx, y: hy } = this.advance(sim, dt, alpha);

      let shx = 0, shy = 0;
      if (this.shake > 0) { this.shake = Math.max(0, this.shake - dt * 2.2); const k = this.shake * 16; shx = (Math.random() - 0.5) * k; shy = (Math.random() - 0.5) * k; }

      this.sky();
      const s = this.scale * this.dpr;
      c.setTransform(s, 0, 0, s, (this.ox + shx * this.scale) * this.dpr, (this.cssH + (this.camY + shy) * this.scale) * this.dpr);
      this.y1 = this.camY - 40; this.y2 = this.camY + this.viewH + 60;
      this.left = -this.ox / this.scale - 20; this.right = W + this.ox / this.scale + 20;

      this.clouds();
      this.shaft();
      const fl = this.visibleFloors(sim);
      for (const f of fl) this.wind(f, sim);
      for (const f of fl) this.floor(f, sim);
      if (info.hints) this.hints(sim);
      if (info.best > 5) this.record(info.best);
      for (const l of sim.lines) this.line(l.pts, l.life < C.LINE.BLINK && Math.floor(l.life * 10) % 2 ? 0.3 : 1);
      if (this.fail) this.failLine(dt);
      if (sim.stroke && sim.stroke.pts.length > 1) this.line(sim.stroke.pts, 0.75, sim.gold > 0);
      if (sim.phase === 'hook') this.hook(sim);
      if (sim.phase !== 'dead' && sim.phase !== 'over') this.heroAt(c, hx, -hy, h, info.skin, sim);
      this.lava(sim);
      this.particles(dt);
      this.floating(dt);
    }

    visibleFloors(sim) {
      const out = [];
      let i = Math.max(0, sim.fi);
      while (i > 0 && sim.level.floor(i).y > this.y1 - 200) i--;
      for (; ; i++) {
        const f = sim.level.floor(i);
        if (f.y > this.y2 + 200) break;
        out.push(f);
      }
      return out;
    }

    themeAt(y) {
      const world = Math.max(0, y) / (152 * C.FLOORS_PER_WORLD);
      const i = Math.floor(world), t = Math.max(0, (world - i - 0.9) / 0.1);
      return { a: THEMES[i % 3], b: THEMES[(i + 1) % 3], t, i };
    }

    sky() {
      const c = this.c, th = this.themeAt(this.camY + this.viewH / 2);
      const key = th.i + ':' + th.t.toFixed(2) + this.cv.height;
      if (key !== this.skyKey) {
        this.skyKey = key;
        const g = c.createLinearGradient(0, 0, 0, this.cv.height);
        g.addColorStop(0, mix(th.a.top, th.b.top, th.t));
        g.addColorStop(1, mix(th.a.sky, th.b.sky, th.t));
        this.skyFill = g;
      }
      this.theme = th.t > 0.5 ? th.b : th.a;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.fillStyle = this.skyFill;
      c.fillRect(0, 0, this.cv.width, this.cv.height);
    }

    // Square clouds (stars in space) with vertical parallax.
    clouds() {
      const c = this.c, off = this.camY * 0.55, step = 230;
      const space = this.theme === THEMES[2];
      const n1 = Math.floor((this.y1 - off) / step) - 1, n2 = Math.ceil((this.y2 - off) / step) + 1;
      const span = this.right - this.left;
      const per = Math.max(1, Math.round(span / 720));
      for (let n = n1; n <= n2; n++) {
        for (let k = 0; k < per; k++) {
          const r = hash(n * 3.3 + k * 17), x = this.left + ((k + r) / per) * span, y = -(n * step + off + hash(n + k * 5) * 120);
          if (space) {
            c.fillStyle = 'rgba(255,255,255,.75)';
            for (let j = 0; j < 7; j++) { const q = 3 + hash(n * 9 + j + k) * 6; c.fillRect(this.left + hash(n * 7 + j * 3 + k) * span, y + hash(n + j * 5) * step, q, q); }
            if (r > 0.75) { c.fillStyle = '#FF9F6E'; c.fillRect(x, y, 60, 60); c.fillStyle = '#E67C4A'; c.fillRect(x + 34, y, 26, 60); c.fillStyle = '#FFD9A0'; c.fillRect(x - 18, y + 24, 96, 9); }
          } else {
            const q = 26 + r * 22;
            c.fillStyle = this.theme.cloud;
            c.fillRect(x - q * 2, y, q * 4, q);
            c.fillRect(x - q, y - q * 0.9, q * 2, q);
          }
        }
      }
    }

    shaft() {
      const c = this.c;
      c.fillStyle = 'rgba(255,255,255,.13)';
      c.fillRect(0, -this.y2, W, this.y2 - this.y1);
      if (this.left > -16) return;
      const w = this.theme.wall, bh = 90;
      for (let n = Math.floor(this.y1 / bh); n * bh < this.y2; n++) {
        const t = n % 2 ? w[0] : w[1];
        c.fillStyle = t;
        c.fillRect(-46, -(n + 1) * bh, 46, bh - 3);
        c.fillRect(W, -(n + 1) * bh, 46, bh - 3);
        c.fillStyle = w[2];
        c.fillRect(-46, -n * bh - 3, 46, 3);
        c.fillRect(W, -n * bh - 3, 46, 3);
        c.fillRect(-10, -(n + 1) * bh, 10, bh);
        c.fillRect(W + 36, -(n + 1) * bh, 10, bh);
      }
    }

    // Three-face block. top = world Y of the upper front edge.
    block(x, top, w, h, col, studs, depth) {
      const c = this.c, d = depth === undefined ? 13 : depth, y = -top;
      c.fillStyle = col[1];
      if (studs) {
        const n = Math.max(1, Math.floor(w / 42)), gap = w / n;
        for (let i = 0; i < n; i++) c.fillRect(x + gap * (i + 0.5) - 10 + d * 0.6, y - d - 6, 22, 10);
      }
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + d, y - d); c.lineTo(x + w + d, y - d); c.lineTo(x + w, y); c.fill();
      c.fillStyle = col[2];
      c.beginPath(); c.moveTo(x + w, y); c.lineTo(x + w + d, y - d); c.lineTo(x + w + d, y - d + h); c.lineTo(x + w, y + h); c.fill();
      if (studs) { const n = Math.max(1, Math.floor(w / 42)), gap = w / n; for (let i = 0; i < n; i++) c.fillRect(x + gap * (i + 0.5) - 10 + d * 0.6, y - d + 2, 22, 3); }
      c.fillStyle = col[0];
      c.fillRect(x, y, w, h);
      c.fillStyle = 'rgba(0,0,0,.10)';
      c.fillRect(x, y + h - 7, w, 7);
    }

    // Danger: stripes and teeth, so it is readable without colour.
    danger(r) {
      const c = this.c, w = r.x2 - r.x1, h = r.y2 - r.y1;
      if (r.type === 'spikes') {
        const n = Math.round(w / 20), q = w / n;
        for (let i = 0; i < n; i++) {
          const x = r.x1 + i * q;
          c.fillStyle = RED[0];
          c.beginPath(); c.moveTo(x, -r.y1); c.lineTo(x + q / 2, -r.y2 - 6); c.lineTo(x + q, -r.y1); c.fill();
          c.fillStyle = '#fff';
          c.beginPath(); c.moveTo(x + q * 0.32, -r.y2 + 4); c.lineTo(x + q / 2, -r.y2 - 6); c.lineTo(x + q * 0.68, -r.y2 + 4); c.fill();
        }
        return;
      }
      this.block(r.x1, r.y2, w, h, RED, false, 9);
      c.fillStyle = '#fff';
      const y = -r.y2, m = 9, k = (w - m * 2);
      // White X mark
      c.save();
      c.translate(r.x1 + w / 2, y + h / 2);
      c.rotate(Math.PI / 4);
      c.fillRect(-k / 2 - 2, -4, k + 4, 8);
      c.fillRect(-4, -k / 2 - 2, 8, k + 4);
      c.restore();
      if (r.type === 'float') {
        c.fillStyle = RED[2];
        for (const s of [-1, 1]) { const ex = s < 0 ? r.x1 : r.x2; c.beginPath(); c.moveTo(ex, y + 6); c.lineTo(ex + s * 12, y + h / 2); c.lineTo(ex, y + h - 6); c.fill(); }
      }
    }

    floor(f, sim) {
      const c = this.c, th = this.themeOf(f);
      const col = f.cp ? CPC : f.ice ? ICE : th.blocks[f.color];
      if (f.beam) this.beam(f.beam, sim.clock);
      this.block(f.x1, f.y, f.w, 44, col, !f.ice);
      if (f.ice) {
        c.fillStyle = 'rgba(255,255,255,.9)';
        for (let i = 0; i < 4; i++) { const x = f.x1 + 22 + i * (f.w / 4); c.beginPath(); c.moveTo(x, -f.y); c.lineTo(x + 14, -f.y); c.lineTo(x + 7, -f.y + 20 + (i % 2) * 10); c.fill(); }
        c.strokeStyle = '#fff'; c.lineWidth = 4;
        c.beginPath(); c.moveTo(f.x1 + 6, -f.y); c.lineTo(f.x2 - 6, -f.y); c.stroke();
      }
      if (f.cp) this.checkpoint(f, sim);
      for (const s of f.solids) this.block(s.x1, s.y2, s.x2 - s.x1, s.y2 - s.y1, GRAY, false, 10);
      for (const r of f.haz) this.danger(r);
      if (f.pad) this.pad(f.pad);
      if (f.drop && !sim.taken['d' + f.i]) this.inkDrop(f.drop);
      if (f.chest && !sim.taken['c' + f.i]) this.chest(f.chest.x, f.y);
    }

    themeOf(f) { return THEMES[Math.floor((f.i - 1 < 0 ? 0 : f.i - 1) / C.FLOORS_PER_WORLD) % 3]; }

    checkpoint(f, sim) {
      const c = this.c, on = sim.cp >= f.i, x = f.side < 0 ? 26 : W - 26, y = -f.y;
      c.fillStyle = '#4A5068';
      c.fillRect(x - 3, y - 96, 6, 96);
      const wv = Math.sin(this.time * 5) * 4, d = -f.side;
      c.fillStyle = on ? '#4CD964' : '#A9B0C4';
      c.beginPath(); c.moveTo(x, y - 96); c.lineTo(x + d * 48, y - 84 + wv); c.lineTo(x, y - 64); c.fill();
      c.fillStyle = '#4A5068'; c.font = font(24); c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(Math.round(f.y / C.UNITS_PER_M) + ' ' + G.t('m'), (f.x1 + f.x2) / 2, y + 22);
    }

    pad(p) {
      const c = this.c, w = p.x2 - p.x1, b = Math.sin(this.time * 6) * 2;
      c.fillStyle = '#2B2D5B'; c.fillRect(p.x1 + 8, -p.y1 - 10, 10, 10); c.fillRect(p.x2 - 18, -p.y1 - 10, 10, 10);
      this.block(p.x1, p.y1 + 18 + b, w, 11, tri('#FF4FA0'), false, 8);
      c.fillStyle = '#fff';
      for (let i = 0; i < 3; i++) {
        const y = -p.y1 - 48 - ((this.time * 60 + i * 26) % 78), a = 1 - (-p.y1 - 48 - y) / 78;
        c.globalAlpha = Math.max(0, a);
        const x = (p.x1 + p.x2) / 2;
        c.beginPath(); c.moveTo(x - 20, y + 14); c.lineTo(x, y); c.lineTo(x + 20, y + 14); c.lineTo(x + 20, y + 22); c.lineTo(x, y + 8); c.lineTo(x - 20, y + 22); c.fill();
      }
      c.globalAlpha = 1;
    }

    beam(b, clock) {
      const c = this.c;
      c.save();
      c.translate(b.x, -b.y);
      c.rotate(-(b.ph + clock * b.w));
      c.fillStyle = '#2B2D5B'; c.fillRect(-b.r - 4, -13, b.r * 2 + 8, 26);
      const n = 6, q = (b.r * 2) / n;
      for (let i = 0; i < n; i++) { c.fillStyle = i % 2 ? '#FF7A00' : '#FFF3D6'; c.fillRect(-b.r + i * q, -9, q, 18); }
      c.fillStyle = '#2B2D5B'; c.fillRect(-13, -13, 26, 26);
      c.restore();
    }

    inkDrop(d) {
      const c = this.c, y = -d.y + Math.sin(this.time * 3 + d.y) * 5;
      c.fillStyle = '#1E66FF'; c.strokeStyle = '#fff'; c.lineWidth = 4;
      c.beginPath(); c.moveTo(d.x, y - 24); c.quadraticCurveTo(d.x + 22, y + 2, d.x + 14, y + 13); c.quadraticCurveTo(d.x, y + 26, d.x - 14, y + 13); c.quadraticCurveTo(d.x - 22, y + 2, d.x, y - 24); c.stroke(); c.fill();
      c.fillStyle = 'rgba(255,255,255,.8)'; c.fillRect(d.x - 8, y + 1, 5, 9);
    }

    chest(x, fy) {
      const c = this.c, y = fy + Math.abs(Math.sin(this.time * 4)) * 5;
      c.fillStyle = 'rgba(255,226,110,.35)';
      c.save(); c.translate(x, -fy - 28); c.rotate(this.time * 0.7); for (let i = 0; i < 6; i++) { c.rotate(TAU / 6); c.beginPath(); c.moveTo(0, 0); c.lineTo(-12, -66); c.lineTo(12, -66); c.fill(); } c.restore();
      this.block(x - 28, y + 40, 56, 40, WOOD, false, 9);
      c.fillStyle = '#FFD23F'; c.fillRect(x - 28, -y - 27, 56, 6); c.fillRect(x - 7, -y - 32, 14, 17);
      c.fillStyle = '#6B3F1A'; c.fillRect(x - 2, -y - 26, 4, 7);
    }

    wind(f) {
      if (!f.wind) return;
      const c = this.c, d = Math.sign(f.wind);
      c.fillStyle = 'rgba(255,255,255,.55)';
      for (let i = 0; i < 6; i++) {
        const x = (((hash(f.i * 5 + i) * 800 + this.time * 260) % 800) - 40);
        const px = d > 0 ? x : W - x;
        c.fillRect(px, -f.y + 60 + i * 15, d * 60, 4);
      }
    }

    path(pts) {
      const c = this.c;
      c.beginPath(); c.moveTo(pts[0].x, -pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) c.quadraticCurveTo(pts[i].x, -pts[i].y, (pts[i].x + pts[i + 1].x) / 2, -(pts[i].y + pts[i + 1].y) / 2);
      const l = pts[pts.length - 1];
      c.lineTo(l.x, -l.y);
    }

    line(pts, alpha, gold) {
      const c = this.c;
      c.globalAlpha = alpha; c.lineCap = c.lineJoin = 'round';
      this.path(pts);
      c.strokeStyle = gold ? '#E09A00' : '#1E66FF'; c.lineWidth = 17; c.stroke();
      c.strokeStyle = '#fff'; c.lineWidth = 9; c.stroke();
      c.globalAlpha = 1;
    }

    failLine(dt) {
      const c = this.c;
      this.fail.t -= dt;
      if (this.fail.t <= 0) { this.fail = null; return; }
      c.globalAlpha = Math.min(1, this.fail.t * 3); c.lineCap = 'round';
      this.path(this.fail.pts);
      c.strokeStyle = '#FF3B30'; c.lineWidth = 24; c.stroke();
      c.strokeStyle = '#fff'; c.lineWidth = 9; c.stroke();
      c.globalAlpha = 1;
    }

    dashed(pts, pulse) {
      const c = this.c;
      c.save();
      c.setLineDash([20, 18]); c.lineDashOffset = -this.time * 50; c.lineCap = 'round';
      c.globalAlpha = 0.55 + 0.45 * Math.sin(this.time * 7) * (pulse ? 1 : 0.5);
      this.path(pts);
      c.strokeStyle = '#1E66FF'; c.lineWidth = 13; c.stroke();
      c.strokeStyle = '#fff'; c.lineWidth = 7; c.stroke();
      c.restore();
      // Moving fingertip
      const t = (this.time * 0.8) % 1.25, k = Math.min(1, t) * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(k)), q = k - i;
      const x = pts[i].x + (pts[i + 1].x - pts[i].x) * q, y = pts[i].y + (pts[i + 1].y - pts[i].y) * q;
      c.fillStyle = 'rgba(30,102,255,.3)'; c.beginPath(); c.arc(x, -y, 30, 0, TAU); c.fill();
      c.fillStyle = '#fff'; c.beginPath(); c.arc(x, -y, 16, 0, TAU); c.fill();
    }

    hook(sim) {
      const x0 = G.HOOK.x, y0 = G.HOOK.lineY, pts = [];
      if (!sim.stroke) {
        for (let i = 0; i <= 10; i++) { const u = i / 5 - 1; pts.push({ x: x0 + u * 110, y: y0 + u * u * 36 }); }
        this.dashed(pts, true);
      }
      this.label(G.t('draw'), W / 2 + 0, -(G.HOOK.hoverY + 230), 58, '#fff');
    }

    // First-run guides for the bridge and the ramp.
    hints(sim) {
      if (sim.phase !== 'play' || sim.stroke) return;
      const i = sim.lastFloor;
      if (i > 1 || !sim.hero.grounded || sim.lines.some((l) => !l.used)) return;
      const a = sim.level.floor(i), b = sim.level.floor(i + 1);
      if (sim.hero.on !== a) return;
      this.dashed([{ x: a.inner, y: a.y }, { x: (a.inner + b.inner) / 2, y: (a.y + b.y) / 2 }, { x: b.inner, y: b.y }], false);
    }

    record(best) {
      const c = this.c, y = -best * C.UNITS_PER_M;
      if (-y < this.y1 || -y > this.y2) return;
      c.save(); c.setLineDash([26, 14]); c.strokeStyle = '#FFD23F'; c.lineWidth = 6;
      c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); c.restore();
      this.label(G.t('record') + ' ' + best + ' ' + G.t('m'), W / 2, y - 20, 26, '#FFD23F');
    }

    label(s, x, y, size, color) {
      const c = this.c;
      c.font = font(size); c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
      c.strokeStyle = '#23306B'; c.lineWidth = size * 0.22; c.strokeText(s, x, y);
      c.fillStyle = color; c.fillText(s, x, y);
    }

    lava(sim) {
      const top = sim.lavaY;
      if (top < this.y1 - 30) return;
      const c = this.c, l = this.left, r = this.right, t = this.time;
      const wave = (x) => Math.sin(x * 0.018 + t * 2.2) * 7 + Math.sin(x * 0.041 - t * 1.6) * 4;
      const fill = (off, color) => {
        c.fillStyle = color; c.beginPath(); c.moveTo(l, -this.y1 + 60);
        for (let x = l; x <= r + 30; x += 30) c.lineTo(x, -top + off + wave(x));
        c.lineTo(r + 30, -this.y1 + 60); c.fill();
      };
      fill(-10, 'rgba(255,190,60,.55)');
      fill(0, '#FFC23D');
      fill(12, '#FF7A00');
      fill(90, '#F25C00');
      c.fillStyle = '#FFC23D';
      const n = Math.ceil((r - l) / 90);
      for (let i = 0; i < n; i++) {
        const p = (t * (0.35 + hash(i) * 0.3) + hash(i * 3)) % 1, q = 8 + hash(i * 7) * 14, x = l + (i + hash(i * 11)) * 90;
        const y = -top + 130 * (1 - p);
        c.globalAlpha = 0.8 * (p < 0.9 ? 1 : (1 - p) * 10);
        c.fillRect(x - q / 2, y - q / 2, q, q);
      }
      c.globalAlpha = 1;
    }

    particles(dt) {
      const c = this.c;
      let n = 0;
      for (const p of this.parts) {
        p.t += dt;
        if (p.t >= p.life) continue;
        p.vy -= p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.a += p.w * dt;
        const k = 1 - p.t / p.life, r = p.r * (0.4 + 0.6 * k);
        c.save(); c.translate(p.x, -p.y); c.rotate(p.a); c.globalAlpha = Math.min(1, k * 2);
        c.fillStyle = p.c; c.fillRect(-r, -r, r * 2, r * 2); c.restore();
        this.parts[n++] = p;
      }
      this.parts.length = n;
      c.globalAlpha = 1;
    }

    floating(dt) {
      const c = this.c;
      this.texts = this.texts.filter((t) => (t.t += dt) < 1.3);
      for (const t of this.texts) {
        const pop = t.t < 0.15 ? t.t / 0.15 : 1 + 0.12 * Math.max(0, 1 - (t.t - 0.15) * 6);
        c.globalAlpha = Math.min(1, (1.3 - t.t) * 3);
        this.label(t.s, Math.max(180, Math.min(W - 180, t.x)), -t.y - t.t * 60, Math.max(1, t.size * pop), t.color);
      }
      c.globalAlpha = 1;
    }

    // ---------- hero ----------
    heroAt(c, x, y, h, skin, sim) {
      if (h.safe > 0 && Math.floor(this.time * 14) % 2) return;
      const air = !h.grounded;
      const st = air && sim.phase === 'play' ? Math.max(-0.12, Math.min(0.2, Math.abs(h.vy) / 5000)) : 0;
      const k = this.squash + st;
      c.save();
      c.translate(x, y);
      if (h.grounded && h.on && h.on.pts) {
        const s = G.Sim.lineTop(h.on, h.x + 8, 20) - G.Sim.lineTop(h.on, h.x - 8, 20);
        c.rotate(-Math.atan2(s, 16) * 0.5);
      } else if (h.knock > 0) c.rotate(h.knock * 10);
      c.scale(1 - k * 0.8, 1 + k);
      G.drawHero(c, skin, h.dir, this.time, { run: h.grounded, scared: sim.phase === 'hook' || h.vy < -500 });
      c.restore();
    }
  }

  // Draws the hero with the feet at (0,0); about 64 units tall.
  G.drawHero = function (c, skin, dir, time, o) {
    const run = o.run ? Math.sin(time * 17) : 0.6;
    // legs
    c.fillStyle = skin.legs;
    c.fillRect(-12 + run * 6, -13 - Math.max(0, run) * 4, 10, 13);
    c.fillRect(2 - run * 6, -13 - Math.max(0, -run) * 4, 10, 13);
    // body
    c.fillStyle = skin.body; c.fillRect(-14, -30, 28, 19);
    c.fillStyle = 'rgba(0,0,0,.18)'; c.fillRect(dir > 0 ? -14 : 8, -30, 6, 19);
    // arms
    c.fillStyle = skin.jelly;
    const up = o.scared ? -20 : 0;
    c.fillRect(-20, -29 + up + run * 2, 7, 15); c.fillRect(13, -29 + up - run * 2, 7, 15);
    // jelly head
    const w = Math.sin(time * 9) * 1.6;
    c.beginPath();
    rr(c, -22 - w / 2, -66 + w, 44 + w, 37 - w, 10);
    c.fillStyle = skin.jelly; c.fill();
    c.strokeStyle = 'rgba(20,30,80,.35)'; c.lineWidth = 2.5; c.stroke();
    c.fillStyle = 'rgba(255,255,255,.5)'; c.fillRect(-16, -62 + w, 18, 5); c.fillRect(-16, -62 + w, 5, 11);
    c.fillStyle = 'rgba(0,0,0,.10)'; c.fillRect(-20, -37, 40, 6);
    // eyes
    const e = dir * 4, big = o.scared ? 9 : 7.5;
    for (const s of [-1, 1]) {
      const ex = e + s * 9.5;
      c.fillStyle = '#fff'; c.beginPath(); c.arc(ex, -48, big, 0, TAU); c.fill();
      c.fillStyle = '#1B1F3B'; c.beginPath(); c.arc(ex + dir * 2.2, -47 + (o.scared ? 2 : 0), 3.8, 0, TAU); c.fill();
    }
    c.fillStyle = '#1B1F3B';
    if (o.scared) { c.beginPath(); c.arc(e, -36, 3.6, 0, TAU); c.fill(); } else c.fillRect(e - 5, -38, 10, 3);
    hat(c, skin.hat, w);
  };

  function rr(c, x, y, w, h, r) {
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  function hat(c, id, w) {
    const y = -65 + w;
    const poly = (col, p) => { c.fillStyle = col; c.beginPath(); p.forEach((q, i) => (i ? c.lineTo(q[0], y + q[1]) : c.moveTo(q[0], y + q[1]))); c.fill(); };
    if (id === 'leaf') { c.fillStyle = '#3BB54A'; c.fillRect(-2, y - 9, 4, 10); c.fillRect(0, y - 12, 14, 7); } else if (id === 'beanie') { c.fillStyle = '#E8453C'; c.fillRect(-20, y - 11, 40, 13); c.fillStyle = '#fff'; c.fillRect(-22, y - 1, 44, 6); c.fillRect(-5, y - 19, 10, 9); } else if (id === 'antenna') { c.fillStyle = '#C9CBE8'; c.fillRect(-2, y - 14, 4, 15); c.fillStyle = '#FFD23F'; c.fillRect(-6, y - 22, 12, 11); } else if (id === 'cap') { c.fillStyle = '#2B6BFF'; c.fillRect(-19, y - 9, 38, 11); c.fillRect(8, y - 2, 24, 5); } else if (id === 'party') poly('#FF4FA0', [[-13, 1], [0, -26], [13, 1]]); else if (id === 'crown') poly('#FFD23F', [[-18, 2], [-18, -15], [-9, -5], [0, -18], [9, -5], [18, -15], [18, 2]]); else if (id === 'cherry') { c.fillStyle = '#E8264A'; c.beginPath(); c.arc(0, y - 6, 9, 0, TAU); c.fill(); c.fillStyle = '#3BB54A'; c.fillRect(-1, y - 21, 3, 9); }
  }

  G.Renderer = Renderer;
  G.THEMES = THEMES;
  G.font = font;
})(window);
