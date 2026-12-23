// Endless tower built from segments by seed. No DOM access here.
(function (root) {
  'use strict';
  const G = (root.Jelly = root.Jelly || {});
  const C = G.CFG;
  const W = C.WIDTH;

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  G.mulberry32 = mulberry32;

  G.hashString = function (s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
  };

  G.utcDate = () => new Date().toISOString().slice(0, 10);
  G.dailySeed = (date) => G.hashString('jelly-tower-' + date);

  // Each segment is a list of floor specs. from = first floor where it may appear.
  // Floor spec: rise, w (ledge width), and optional features.
  const SEGMENTS = [
    { id: 'steps', from: 1, k: 3, f: [{}, {}] },
    { id: 'wide', from: 1, k: 2, f: [{ w: 216, drop: 1 }, { w: 216 }] },
    { id: 'low', from: 1, k: 2, f: [{ rise: 118 }, { rise: 124, drop: 1 }] },
    { id: 'wall', from: 1, k: 3, f: [{ rise: 120, w: 256, wall: 1 }] },
    { id: 'wall-drop', from: 11, k: 2, f: [{ drop: 1 }, { rise: 122, w: 260, wall: 1 }, {}] },
    { id: 'pad', from: 11, k: 1.4, f: [{ w: 250, pad: 1 }, { drop: 1 }, {}, { drop: 1 }, {}, {}] },
    { id: 'red', from: 8, k: 3, f: [{ w: 256, red: 1 }] },
    { id: 'red-steps', from: 12, k: 2, f: [{ w: 256, red: 1 }, {}, { w: 256, red: 1 }] },
    { id: 'spikes', from: 8, k: 2, f: [{ w: 262, spikes: 1 }, { drop: 1 }] },
    { id: 'red-float', from: 8, k: 2, f: [{ rise: 160 }, { rise: 160, float: 1 }, { rise: 160 }] },
    { id: 'beam', from: 15, k: 3, f: [{ rise: 160, beam: 1.5 }, { rise: 160 }] },
    { id: 'beam-red', from: 22, k: 2, f: [{ rise: 160, beam: -1.7 }, { rise: 160, w: 256, red: 1 }] },
    { id: 'beam-twin', from: 35, k: 2, f: [{ rise: 160, beam: 1.6 }, { rise: 160 }, { rise: 160, beam: -1.9 }] },
    { id: 'ice', from: 30, k: 3, f: [{ ice: 1 }, { ice: 1, drop: 1 }] },
    { id: 'ice-red', from: 30, k: 2, f: [{ ice: 1 }, { ice: 1, w: 262, red: 1 }] },
    { id: 'ice-wall', from: 40, k: 2, f: [{ ice: 1, rise: 120, w: 260, wall: 1 }] },
    { id: 'wind', from: 60, k: 3, f: [{ wind: 1 }, { wind: 1, drop: 1 }] },
    { id: 'wind-red', from: 60, k: 2, f: [{ wind: 1 }, { wind: 1, w: 256, red: 1 }] },
    { id: 'wind-beam', from: 70, k: 2, f: [{ wind: 1, rise: 160 }, { wind: 1, rise: 160, beam: 1.4 }] }
  ];
  G.SEGMENTS = SEGMENTS;

  // The scripted opening: bridge, ramp, giant trampoline, first checkpoint.
  const INTRO = [
    { rise: 24, w: 230 },
    { rise: 140, w: 236 },
    { w: 250, pad: 1 },
    { drop: 1 }, {}, { drop: 1 }, {}, {}, { drop: 1 }
  ];

  class Level {
    constructor(seed) {
      this.seed = seed >>> 0;
      this.rng = mulberry32(this.seed);
      this.floors = [];
      this.lastId = '';
      this.push({ rise: 0, w: 250 }, 'start');
    }

    // Floors are generated strictly in order, so a seed always gives the same tower.
    floor(i) {
      while (this.floors.length <= i) this.grow();
      return this.floors[i];
    }

    grow() {
      const next = this.floors.length;
      if (next === 1) {
        INTRO.forEach((s) => this.push(s, 'intro'));
        this.pushCheckpoint();
        return;
      }
      let left = C.FLOORS_PER_CP - 1;
      let first = true;
      while (left > 0) {
        const at = this.floors.length;
        let seg;
        if (at === 15) seg = SEGMENTS.find((s) => s.id === 'beam');
        else {
          const lim = at < 15 ? Math.min(left, 15 - at) : left;
          let pool = SEGMENTS.filter((s) => s.from <= at && s.f.length <= lim && s.id !== this.lastId);
          if (!pool.length) pool = [SEGMENTS[3]];
          // Fresh mechanics are favoured, so old segments fade out with height.
          const weight = (s) => s.k * (at - s.from < 30 ? 1.5 : 1);
          let r = this.rng() * pool.reduce((a, s) => a + weight(s), 0);
          seg = pool[pool.length - 1];
          for (const s of pool) { r -= weight(s); if (r <= 0) { seg = s; break; } }
        }
        seg.f.forEach((s) => this.push(s, seg.id));
        this.lastId = seg.id;
        left -= seg.f.length;
        if (first) {
          first = false;
          // One chest per world, early in the second block (~40 s of play).
          if (at % C.FLOORS_PER_WORLD === 11) this.floors[at].wantChest = true;
        }
      }
      const base = next;
      for (let i = base; i < this.floors.length; i++) {
        if (this.floors[base].wantChest && i > base) {
          const f = this.floors[i];
          if (!f.haz.length && !f.pad && !f.solids.length) {
            f.chest = { x: this.at(f, 60) };
            break;
          }
        }
      }
      this.pushCheckpoint();
    }

    pushCheckpoint() {
      const f = this.push({ rise: 150, w: 270 }, 'cp');
      f.cp = true;
      f.world = f.i % C.FLOORS_PER_WORLD === 0;
    }

    // x at distance d from the outer wall of the floor's side
    at(f, d) { return f.side < 0 ? d : W - d; }

    rect(f, d1, d2, y1, y2, type) {
      const a = this.at(f, d1), b = this.at(f, d2);
      return { x1: Math.min(a, b), x2: Math.max(a, b), y1, y2, type };
    }

    push(s, seg) {
      const rnd = this.rng;
      const i = this.floors.length;
      const prev = this.floors[i - 1];
      const rise = s.rise !== undefined ? s.rise : 145 + Math.floor(rnd() * 18);
      const w = s.w || 222 + Math.floor(rnd() * 36);
      const y = prev ? prev.y + rise : 0;
      const side = i % 2 ? 1 : -1;
      const f = {
        i, y, w, side, seg,
        x1: side < 0 ? 0 : W - w, x2: side < 0 ? w : W,
        inner: side < 0 ? w : W - w,
        color: i % 3, haz: [], solids: [],
        ice: !!s.ice, wind: 0, pad: null, beam: null, drop: null, chest: null, cp: false, world: false
      };
      if (s.wall) f.solids.push(this.rect(f, w - 34, w, y, y + 46, 'wall'));
      if (s.red) f.haz.push(this.rect(f, 0, 44, y, y + 46, 'block'));
      if (s.spikes) f.haz.push(this.rect(f, 0, 78, y, y + 24, 'spikes'));
      if (s.float) f.haz.push({ x1: 341, x2: 379, y1: y + 12, y2: y + 46, type: 'float' });
      if (s.beam) f.beam = { x: 360, y: y + 28, r: 72, w: s.beam, ph: rnd() * 6.28 };
      if (s.pad) f.pad = this.rect(f, 24, 134, y, y + 20, 'pad');
      if (s.drop && prev) f.drop = { x: 360, y: y - rise / 2 + 45 };
      if (s.wind) f.wind = (rnd() < 0.5 ? -1 : 1) * 70;
      this.floors.push(f);
      return f;
    }
  }
  G.Level = Level;
})(typeof globalThis !== 'undefined' ? globalThis : window);
