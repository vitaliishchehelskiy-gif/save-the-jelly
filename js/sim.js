// Fixed-step simulation: hero, player lines, ink, lava, checkpoints. No DOM access here.
(function (root) {
  'use strict';
  const G = (root.Jelly = root.Jelly || {});
  const C = G.CFG, H = C.HERO, L = C.LINE;
  const W = C.WIDTH;
  const DEG = 180 / Math.PI;

  G.HOOK = { x: 340, startY: 330, hoverY: -90, lineY: -200 };

  class Sim {
    // opts: { seed, startCp, lives, time, goldUsed, reviveUsed, hook }
    constructor(opts) {
      this.level = new G.Level(opts.seed);
      this.events = [];
      this.lines = [];
      this.stroke = null;
      this.lastLine = null;
      this.ink = C.INK.MAX;
      this.gold = 0;
      this.goldUsed = !!opts.goldUsed;
      this.reviveUsed = !!opts.reviveUsed;
      this.lives = opts.lives || C.LIVES;
      this.time = opts.time || 0; // play time, drives lava start
      this.clock = 0; // always runs, drives beams
      this.slow = 0;
      this.combo = 0;
      this.bestCombo = 0;
      this.taken = {}; // collected drops and chests
      this.cp = opts.startCp || 0;
      this.maxFloor = this.cp;
      this.lastFloor = this.cp;
      this.lavaY = C.LAVA.START_Y;
      this.deadT = 0;
      this.fi = this.cp;
      this.hero = { x: 0, y: 0, px: 0, py: 0, vy: 0, dir: 1, speed: H.SPEED, grounded: false, safe: 0, knock: 0, on: null };
      this.maxY = 0;
      if (opts.hook) {
        this.phase = 'hook';
        this.place(G.HOOK.x, G.HOOK.startY, -1);
      } else {
        this.phase = 'play';
        this.placeOnFloor(this.cp);
        this.maxY = this.hero.y;
        if (this.cp > 0) this.lavaY = this.hero.y - C.SCREEN;
      }
    }

    emit(type, data) { this.events.push(Object.assign({ type, x: this.hero.x, y: this.hero.y }, data)); }

    get metres() { return Math.max(0, Math.floor(this.maxY / C.UNITS_PER_M)); }

    get timeScale() {
      if (this.phase === 'hookdrop') return 0.25;
      if (this.slow > 0) return 0.3;
      return this.phase === 'play' && this.stroke && this.atRisk() ? 0.35 : 1;
    }

    // Over the gap or about to step into it: time slows down while a line is being drawn.
    atRisk() {
      const h = this.hero, f = h.on;
      if (!h.grounded) return h.vy <= 0;
      return !!f && f.inner !== undefined && h.dir === -f.side && Math.abs(f.inner - h.x) < 45;
    }

    get lavaSpeed() {
      return Math.min(C.LAVA.SPEED_MAX, C.LAVA.SPEED + C.LAVA.SPEED_STEP * Math.floor(this.maxFloor / 10));
    }

    place(x, y, dir) {
      const h = this.hero;
      h.x = h.px = x; h.y = h.py = y; h.dir = dir; h.vy = 0;
      h.grounded = false; h.on = null; h.speed = H.SPEED; h.knock = 0;
    }

    placeOnFloor(i) {
      const f = this.level.floor(i);
      const d = f.haz.length || f.pad || f.solids.length ? 160 : 60;
      this.place(this.level.at(f, d), f.y, -f.side);
      this.hero.grounded = true;
      this.fi = i;
    }

    // ---------- floors lookup ----------
    nearFloors(y) {
      let i = this.fi;
      while (this.level.floor(i + 1).y < y) i++;
      while (i > 0 && this.level.floor(i).y > y) i--;
      this.fi = i;
      const out = [];
      for (let k = Math.max(0, i - 1); k <= i + 2; k++) out.push(this.level.floor(k));
      return out;
    }

    ledgeAt(f) { return { x1: f.x1, x2: f.x2, y1: f.y - 44, y2: f.y }; }

    // ---------- drawing ----------
    canDraw() { return this.phase === 'play' || this.phase === 'hook'; }

    beginStroke(x, y) {
      if (!this.canDraw()) return false;
      this.stroke = { pts: [], len: 0, lead: 0, cx: x, cy: y, x0: x, y0: y, home: null, live: null };
      if (this.phase === 'play') this.stroke.home = this.nearFloorsAt(y).find((f) => x >= f.x1 && x <= f.x2 && y > f.y - 50 && y < f.y + 90) || null;
      this.addPoint(x, y);
      return true;
    }

    cancelStroke() { this.stroke = null; }

    blockedPoint(x, y) {
      if (y <= this.lavaY) return true;
      const inside = (r) => x > r.x1 && x < r.x2 && y > r.y1 && y < r.y2;
      for (const f of this.nearFloorsAt(y)) {
        if (inside(this.ledgeAt(f))) return true;
        if (f.solids.some(inside) || f.haz.some(inside)) return true;
      }
      return false;
    }

    nearFloorsAt(y) {
      const keep = this.fi;
      const r = this.nearFloors(y);
      this.fi = keep;
      return r;
    }

    inkLimit() { return this.gold > 0 || this.phase === 'hook' ? L.MAX_LEN : Math.min(L.MAX_LEN, this.ink); }

    // Returns false once the stroke has been finished by a limit or an obstacle.
    addPoint(x, y) {
      const s = this.stroke;
      if (!s) return false;
      x = Math.max(0, Math.min(W, x));
      const dx = x - s.cx, dy = y - s.cy;
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 6));
      const sx = s.cx, sy = s.cy;
      for (let i = 1; i <= n; i++) {
        const p = { x: sx + (dx * i) / n, y: sy + (dy * i) / n };
        s.cx = p.x; s.cy = p.y;
        if (s.home && (p.x < s.home.x1 || p.x > s.home.x2)) s.home = null; // left the ledge it began on
        if (this.blockedPoint(p.x, p.y)) {
          if (!s.pts.length || s.home) continue; // still at the block where it began: wait until it leaves
          if (s.len < L.MIN_LEN) { s.pts = []; s.len = 0; continue; }
          this.endStroke();
          return false;
        }
        const last = s.pts[s.pts.length - 1];
        if (last) {
          const d = Math.hypot(p.x - last.x, p.y - last.y);
          if (d < 2) continue;
          if (s.home) s.lead += d; // the part over the first ledge is free
          if (s.len - s.lead + d > this.inkLimit()) { this.endStroke(); return false; }
          s.len += d;
        }
        s.pts.push(p);
      }
      return true;
    }

    endStroke() {
      const s = this.stroke;
      this.stroke = null;
      if (!s || !this.canDraw()) return null;
      if (s.pts.length < 2 || s.len < L.MIN_LEN) return null;
      const cost = s.len - s.lead > L.MIN_LEN ? s.len - s.lead : s.len;
      const line = Sim.makeLine(s.pts, cost);
      if (this.phase === 'play' && line.kind !== 'tramp') this.snap(line, { x: s.x0, y: s.y0 });
      line.born = this.clock;
      line.life = L.LIFE;

      if (this.phase === 'hook') {
        const y = Sim.lineTop(line, this.hero.x, 45);
        if (y === null || y > this.hero.y || y < this.lavaY) { this.emit('linefail', { line }); return null; }
        line.kind = 'tramp';
        line.used = true;
        this.hookY = y;
        this.hero.vy = -450;
        this.phase = 'hookdrop';
      } else if (this.gold <= 0) this.ink = Math.max(0, this.ink - cost);

      this.lines.push(line);
      this.lastLine = line;
      if (this.lines.length > L.MAX_COUNT) this.lines.splice(this.lines[0] === this.hero.on ? 1 : 0, 1);
      this.catchHero(line);
      this.emit('line', { line });
      return line;
    }

    // Smooths, resamples and classifies a freehand stroke.
    static makeLine(raw, len) {
      let p = raw;
      for (let k = 0; k < 3; k++) {
        p = p.map((q, i) => (i === 0 || i === p.length - 1 ? q : { x: (p[i - 1].x + 2 * q.x + p[i + 1].x) / 4, y: (p[i - 1].y + 2 * q.y + p[i + 1].y) / 4 }));
      }
      const pts = [p[0]];
      let acc = 0;
      for (let i = 1; i < p.length; i++) {
        acc += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
        if (acc >= 14 || i === p.length - 1) { pts.push(p[i]); acc = 0; }
      }
      const a = pts[0], b = pts[pts.length - 1];
      const line = { pts, len, kind: 'bridge', v: 0, used: false, sag: 0 };
      Sim.classify(line);
      if (line.kind === 'wall') line.pts = [a, b];
      return line;
    }

    static classify(line) {
      const pts = line.pts, a = pts[0], b = pts[pts.length - 1];
      const chord = Math.hypot(b.x - a.x, b.y - a.y);
      const deg = Math.atan2(Math.abs(b.y - a.y), Math.abs(b.x - a.x)) * DEG;
      let low = Infinity;
      for (const q of pts) low = Math.min(low, q.y);
      const sag = Math.min(a.y, b.y) - low;
      line.sag = sag;
      if (deg <= L.BRIDGE_DEG && sag >= Math.max(20, chord * 0.12)) {
        line.kind = 'tramp';
        line.v = Math.max(L.TRAMP_MIN, Math.min(L.TRAMP_MAX, L.TRAMP_BASE + sag * L.TRAMP_PER_SAG));
      } else if (deg > L.WALL_DEG) line.kind = 'wall';
      else if (deg > L.BRIDGE_DEG) line.kind = 'slide';
      else line.kind = 'bridge';
    }

    // Pulls the ends of a line to nearby block corners, so imprecise fingers still connect.
    // start = where the finger went down: the stroke itself may begin later, past a block.
    // An end hanging over a ledge is cut at its corner, otherwise the hero would walk under the line.
    // live = the finger is still down, so only the beginning is attached.
    snap(line, start, live) {
      let pts = line.pts;
      const find = (p, other) => {
        let best = null, bd = Infinity;
        const test = (x, y, max, f, over) => { const d = over ? Math.abs(p.y - y) : Math.hypot(p.x - x, p.y - y); if (d < max && d < bd) { bd = d; best = { x, y, f, over }; } };
        for (const f of this.nearFloorsAt(p.y)) {
          const out = (x) => (x - f.inner) * -f.side; // > 0 over the gap
          if (f.solids.length) {
            const top = f.solids[0].y2;
            if (f.i === this.lastFloor && out(other.x) > 40 && out(p.x) <= 0 && p.y > f.y - 50 && p.y < top + 90) test(f.inner, top, Infinity, f, true);
            else if (out(p.x) > -20 && Math.hypot(out(p.x), p.y - Math.max(f.y - 44, Math.min(top, p.y))) < L.REACH) test(f.inner, top, Infinity, f); // anywhere at the front face
            else f.solids.forEach((r) => { test(r.x1, r.y2, L.SNAP, f); test(r.x2, r.y2, L.SNAP, f); });
            continue;
          }
          // Over a dangerous ledge a hanging end may be a deliberate detour, unless the hero leaves from there.
          const cut = out(p.x) <= 0 && out(other.x) > 40 && p.y > f.y - 50 && (!f.haz.length || f.i === this.lastFloor);
          if (cut) test(f.inner, f.y, 90, f, true);
          else test(f.inner, f.y, L.REACH, f);
        }
        return best;
      };
      const first = pts[0], last = pts[pts.length - 1];
      const sa = find(first, last) || find(start, last), sb = live ? null : find(last, first);
      if (sa && sb && sa.f === sb.f) return;
      const joined = !!(sa && sb);
      if (line.kind === 'wall' && !joined) return;
      const over = (s, p) => s && s.over && (p.x - s.x) * -s.f.side <= 0;
      let i0 = 0, i1 = pts.length - 1;
      while (i0 < i1 && over(sa, pts[i0])) i0++;
      while (i1 > i0 && over(sb, pts[i1])) i1--;
      pts = pts.slice(i0, i1 + 1);
      if (pts.length < 2) pts = [sa || first, sb || last].map((p) => ({ x: p.x, y: p.y }));
      const a = pts[0], b = pts[pts.length - 1];
      const da = sa ? { x: sa.x - a.x, y: sa.y - a.y } : { x: 0, y: 0 };
      const db = sb ? { x: sb.x - b.x, y: sb.y - b.y } : { x: 0, y: 0 };
      const n = pts.length - 1;
      line.pts = pts.map((p, i) => ({ x: p.x + da.x + ((db.x - da.x) * i) / n, y: p.y + da.y + ((db.y - da.y) * i) / n }));
      const kind = line.kind;
      Sim.classify(line);
      // A line leaving a ledge with a kerb gets a ramp down to the ledge, or the hero could not climb onto it.
      const ramp = (s, o) => {
        if (!s || !s.f.solids.length || s.x !== s.f.inner || (joined ? s.f.i > o.f.i : s.f.i !== this.lastFloor)) return [];
        const r = s.f.solids[0], k = s.f.side, x = k < 0 ? r.x1 : r.x2;
        line.ramp = s.f;
        return [{ x: x + k * 70, y: s.f.y }, { x: x + k * 14, y: r.y2 }];
      };
      line.pts = ramp(sa, sb).concat(line.pts, ramp(sb, sa).reverse());
      if (joined) line.kind = 'bridge'; // a line between two ledges is always walkable
      else if (line.kind === 'tramp' || line.kind === 'wall') line.kind = kind;
    }

    // The stroke in progress already carries the hero.
    liveLine() {
      const s = this.stroke;
      if (!s || this.phase !== 'play' || s.pts.length < 2 || s.len < L.MIN_LEN) return null;
      if (s.live && s.live.n === s.pts.length) return s.live.line;
      let line = Sim.makeLine(s.pts, s.len);
      if (line.kind !== 'tramp') this.snap(line, { x: s.x0, y: s.y0 }, true);
      if (line.kind === 'wall') line = null;
      else { line.live = true; if (line.kind === 'slide') line.kind = 'bridge'; }
      s.live = { n: s.pts.length, line };
      return line;
    }

    // Lifts the hero onto a line that has just appeared across his body.
    catchHero(line) {
      const h = this.hero;
      if (!line || line.kind === 'wall' || this.phase !== 'play') return;
      const carried = h.grounded && h.on && (h.on.pts || h.on === line.ramp);
      if (!carried && (h.grounded || h.vy > 0)) return;
      const y = Sim.lineTop(line, h.x, 6);
      if (y === null || y > h.y + L.CATCH || y < h.y - (carried && h.on.pts ? L.CATCH : 0)) return;
      h.y = y;
      if (carried) h.on = line;
      else h.vy = Math.min(h.vy, -1);
    }

    static lineTop(line, x, pad) {
      let best = null;
      const pts = line.pts;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const x1 = Math.min(a.x, b.x) - pad, x2 = Math.max(a.x, b.x) + pad;
        if (x < x1 || x > x2) continue;
        const t = Math.abs(b.x - a.x) < 0.01 ? 0 : Math.max(0, Math.min(1, (x - a.x) / (b.x - a.x)));
        const y = a.y + (b.y - a.y) * t;
        if (best === null || y > best) best = y;
      }
      return best;
    }

    // ---------- surfaces ----------
    // Highest walkable surface under x with y inside [lo, hi].
    findSurface(floors, x, lo, hi) {
      let best = null;
      const put = (y, ref) => { if (y >= lo && y <= hi && (!best || y > best.y)) best = Object.assign({ y }, ref); };
      for (const f of floors) {
        if (x > f.x1 - 8 && x < f.x2 + 8) put(f.y, { floor: f });
        for (const r of f.solids) if (x > r.x1 - 4 && x < r.x2 + 4) put(r.y2, { floor: f, solid: r });
      }
      const live = this.liveLine();
      for (const line of live ? this.lines.concat(live) : this.lines) {
        if (line.kind === 'wall') continue;
        const pts = line.pts;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], b = pts[i];
          const dx = b.x - a.x;
          if (Math.abs(dx) < 0.01 || x < Math.min(a.x, b.x) || x > Math.max(a.x, b.x)) continue;
          const slope = (b.y - a.y) / dx;
          const y = a.y + slope * (x - a.x);
          // Steep parts rise under the hero within one step, so the window grows with the slope.
          if (y >= lo && y <= hi + Math.min(20, Math.abs(slope) * 7) && (!best || y > best.y)) best = { y, line, slope };
        }
      }
      return best;
    }

    turn() { this.hero.dir = -this.hero.dir; this.emit('turn'); }

    // True when moving from x to nx crosses a vertical obstacle.
    blockedSide(floors, x, nx) {
      const h = this.hero, d = h.dir, r = H.HALF_W;
      const lo = h.y + H.STEP_UP, hi = h.y + H.HEIGHT;
      const hits = (o) => {
        if (lo >= o.y2 || hi <= o.y1) return false;
        const edge = d > 0 ? o.x1 : o.x2;
        if ((edge - (x + d * r)) * d < -0.5 || (edge - (nx + d * r)) * d >= 0) return false;
        // The line underfoot leads over this corner: keep climbing.
        const top = h.grounded && h.on && h.on.pts ? Sim.lineTop(h.on, edge, 4) : null;
        return top === null || top < o.y2 - H.STEP_UP;
      };
      for (const f of floors) {
        if (h.vy <= 0 && hits(this.ledgeAt(f))) return true;
        for (const s of f.solids) if (hits(s)) return true;
      }
      for (const line of this.lines) {
        if (line.kind !== 'wall') continue;
        const a = line.pts[0], b = line.pts[1];
        const y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
        if (h.y + 4 > y2 || hi < y1) continue;
        const cy = Math.max(y1, Math.min(y2, h.y + 28));
        const wx = Math.abs(b.y - a.y) < 0.01 ? a.x : a.x + ((b.x - a.x) * (cy - a.y)) / (b.y - a.y);
        if ((wx - x) * d > 0 && (wx - (nx + d * r)) * d < 0) { this.touch(line); return true; }
      }
      return false;
    }

    touch(line) {
      if (line.used || line.live) return;
      line.used = true;
      if (line.len < L.SHORT) {
        this.combo++;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        if (this.combo > 1) {
          this.ink = Math.min(C.INK.MAX, this.ink + C.INK.COMBO_BONUS * this.combo);
          this.emit('combo', { n: this.combo });
        }
      } else this.combo = 0;
    }

    // ---------- main step ----------
    step() {
      const dt = C.DT, h = this.hero;
      h.px = h.x; h.py = h.y;
      this.clock += dt;
      if (this.slow > 0) this.slow -= dt / 0.3;

      if (this.phase === 'over') return;
      if (this.phase === 'hook') {
        h.y += (G.HOOK.hoverY - h.y) * (1 - Math.exp(-dt * 1.3));
        return;
      }
      if (this.phase === 'hookdrop') return this.stepHookDrop(dt);

      this.ageLines(dt);
      if (this.phase === 'dead') {
        this.deadT -= dt;
        if (this.deadT <= 0) {
          if (this.lives > 0) this.respawn();
          else { this.phase = 'over'; this.emit('over'); }
        }
        return;
      }

      this.time += dt;
      this.ink = Math.min(C.INK.MAX, this.ink + C.INK.REGEN * dt);
      if (this.gold > 0) this.gold = Math.max(0, this.gold - dt);
      if (h.safe > 0) h.safe -= dt;
      if (h.knock > 0) h.knock -= dt;

      this.stepLava(dt);
      this.catchHero(this.liveLine());
      this.moveHero(dt);
      this.collide();
    }

    stepHookDrop(dt) {
      const h = this.hero;
      h.vy -= H.GRAVITY * dt;
      h.y += h.vy * dt;
      if (h.y <= this.hookY) {
        h.y = this.hookY;
        // Ballistic jump that always lands on the first ledge.
        const t = (h.x - 170) / H.SPEED;
        h.vy = (0 - h.y) / t + (H.GRAVITY * t) / 2;
        h.dir = -1;
        this.phase = 'play';
        this.emit('bounce', { v: h.vy });
        this.emit('saved', { hook: true });
      }
    }

    ageLines(dt) {
      for (const l of this.lines) if (l !== this.hero.on) l.life -= dt; // never vanishes under the hero's feet
      this.lines = this.lines.filter((l) => l.life > 0);
    }

    stepLava(dt) {
      if (this.time < C.LAVA.START_TIME) return;
      if (!this.lavaOn) { this.lavaOn = true; this.emit('lava'); }
      this.lavaY += this.lavaSpeed * dt;
      this.lavaY = Math.max(this.lavaY, this.hero.y - C.SCREEN);
    }

    moveHero(dt) {
      const h = this.hero;
      const floors = this.nearFloors(h.y);
      const wind = (floors.find((f) => f.y >= h.y - 1) || floors[0]).wind;
      let vx = h.dir * h.speed + wind * (h.grounded ? 0.6 : 1);
      let nx = h.x + vx * dt;

      if (nx < H.HALF_W || nx > W - H.HALF_W) {
        nx = Math.max(H.HALF_W, Math.min(W - H.HALF_W, nx));
        if ((nx <= H.HALF_W) === (h.dir < 0)) this.turn();
      } else if (this.blockedSide(floors, h.x, nx)) {
        nx = h.x;
        this.turn();
      }

      if (h.grounded) {
        const s = this.findSurface(floors, nx, h.y - H.STEP_DOWN, h.y + H.STEP_UP);
        if (!s) { h.grounded = false; h.on = null; h.vy = 0; h.x = nx; return; }
        if (s.line) {
          this.touch(s.line);
          if (s.line.kind === 'tramp') { h.x = nx; h.y = s.y; this.bounce(s.line); return; }
          const up = s.slope * h.dir;
          const lim = s.line.kind === 'slide' ? 0.6 : 5;
          if (up > lim) { this.turn(); return; } // too steep: slide back down
        }
        h.x = nx; h.y = s.y;
        this.stand(s);
        return;
      }

      const y0 = h.y;
      h.vy = Math.max(-H.MAX_FALL, h.vy - H.GRAVITY * dt);
      const ny = h.y + h.vy * dt;
      h.x = nx;
      if (h.vy <= 0) {
        const s = this.findSurface(floors, nx, ny, y0 + 7);
        if (s) {
          const v = h.vy;
          h.y = s.y;
          if (s.line) {
            this.touch(s.line);
            if (v < -250 && h.y - this.lavaY < 190 && this.lavaOn) { this.slow = 0.35; this.emit('saved', { hook: false }); }
            if (s.line.kind === 'tramp') { this.bounce(s.line); return; }
            if (s.line.kind === 'slide') h.dir = s.slope > 0 ? -1 : 1;
          }
          h.grounded = true; h.vy = 0;
          this.emit('land', { v: -v });
          this.stand(s);
          return;
        }
      }
      h.y = ny;
    }

    bounce(line) {
      const h = this.hero;
      h.vy = line.v || L.TRAMP_MIN;
      h.grounded = false; h.on = null;
      this.emit('bounce', { v: h.vy });
    }

    stand(s) {
      const h = this.hero;
      h.on = s.line || s.floor;
      this.maxY = Math.max(this.maxY, h.y);
      if (!s.floor) { h.speed = H.SPEED; return; }
      const f = s.floor;
      h.speed = f.ice ? H.ICE_SPEED : H.SPEED;
      this.lastFloor = f.i;
      if (f.pad && !s.solid && h.x > f.pad.x1 && h.x < f.pad.x2) {
        // Ballistic flight five floors up, landing well inside the opposite ledge.
        const to = this.level.floor(f.i + C.PAD_FLOORS);
        const apex = to.y - h.y + 90;
        h.vy = Math.sqrt(2 * H.GRAVITY * apex);
        const t = h.vy / H.GRAVITY + Math.sqrt(180 / H.GRAVITY);
        h.dir = -f.side;
        h.speed = Math.abs(to.inner + to.side * 60 - h.x) / t;
        h.grounded = false; h.on = null;
        this.emit('pad', { floor: f.i });
      }
      if (f.i > this.maxFloor) this.maxFloor = f.i;
      const cp = Math.floor(this.maxFloor / C.FLOORS_PER_CP) * C.FLOORS_PER_CP;
      if (cp > this.cp) {
        const oldWorld = Math.floor(this.cp / C.FLOORS_PER_WORLD);
        const world = Math.floor(cp / C.FLOORS_PER_WORLD);
        this.cp = cp;
        this.emit('checkpoint', { floor: cp });
        if (world > oldWorld) this.emit('world', { n: world });
      }
    }

    collide() {
      const h = this.hero;
      if (h.y <= this.lavaY - 4) return this.die('lava');
      const bx1 = h.x - 15, bx2 = h.x + 15, by1 = h.y + 2, by2 = h.y + 54;
      const hit = (r) => bx2 > r.x1 && bx1 < r.x2 && by2 > r.y1 && by1 < r.y2;
      for (const f of this.nearFloors(h.y)) {
        if (h.safe <= 0 && f.haz.some(hit)) return this.die('red');
        if (f.drop && !this.taken['d' + f.i] && Math.hypot(h.x - f.drop.x, h.y + 28 - f.drop.y) < 46) {
          this.taken['d' + f.i] = true;
          this.ink = Math.min(C.INK.MAX, this.ink + C.INK.DROP);
          this.emit('drop');
        }
        if (f.chest && !this.taken['c' + f.i] && Math.abs(h.x - f.chest.x) < 40 && Math.abs(h.y - f.y) < 50) {
          this.taken['c' + f.i] = true;
          this.emit('chest');
        }
        if (f.beam && h.knock <= 0 && h.safe <= 0) {
          const b = f.beam, a = b.ph + this.clock * b.w;
          const ux = Math.cos(a), uy = Math.sin(a);
          const rx = h.x - b.x, ry = h.y + 30 - b.y;
          const t = Math.max(-b.r, Math.min(b.r, rx * ux + ry * uy));
          if (Math.hypot(rx - ux * t, ry - uy * t) < 30) {
            h.dir = rx >= 0 ? 1 : -1;
            h.vy = 420; h.grounded = false; h.on = null; h.knock = 0.6;
            this.emit('knock');
          }
        }
      }
    }

    die(why) {
      this.phase = 'dead';
      this.deadT = C.RESPAWN_TIME;
      this.lives--;
      this.combo = 0;
      this.slow = 0;
      this.stroke = null;
      this.emit('death', { why, line: this.lastLine && this.clock - this.lastLine.born < 5 ? this.lastLine : null });
    }

    respawn() {
      this.resetAt(this.cp);
      this.hero.safe = 0.5;
      this.emit('respawn');
    }

    resetAt(i) {
      this.placeOnFloor(i);
      this.lines = [];
      this.lastLine = null;
      this.ink = C.INK.MAX;
      this.lavaY = Math.min(this.lavaY, this.hero.y - C.SCREEN);
      this.phase = 'play';
    }

    // Rewarded "Save me": continue near the place of the fall.
    revive() {
      this.reviveUsed = true;
      this.lives = 1;
      this.resetAt(this.lastFloor);
      this.hero.safe = 1.5;
      this.emit('respawn');
    }

    startGold() {
      this.goldUsed = true;
      this.gold = C.INK.GOLD_TIME;
      this.ink = C.INK.MAX;
    }

    takeEvents() { const e = this.events; this.events = []; return e; }
  }
  G.Sim = Sim;
})(typeof globalThis !== 'undefined' ? globalThis : window);
