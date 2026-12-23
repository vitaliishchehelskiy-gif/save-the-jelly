// All sounds are synthesised with Web Audio.
(function (root) {
  'use strict';
  const G = (root.Jelly = root.Jelly || {});
  let ctx = null, master = null, noiseBuf = null;
  let enabled = true, paused = false, unlocked = false;
  let lastDraw = 0;

  function sync() {
    if (!ctx) return;
    master.gain.value = enabled ? 0.5 : 0;
    const run = enabled && !paused;
    const p = run ? ctx.resume() : ctx.suspend();
    if (p && p.catch) p.catch(() => {});
  }

  function tone(f0, f1, dur, type, vol, delay) {
    const t = ctx.currentTime + (delay || 0);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.3, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  function noise(dur, freq, vol) {
    const t = ctx.currentTime;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf;
    f.type = 'lowpass';
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(80, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(master);
    s.start(t); s.stop(t + dur);
  }

  const arp = (notes, step, type, vol) => notes.forEach((n, i) => tone(n, n, 0.18, type, vol, i * step));

  const S = {
    draw(len) {
      if (ctx.currentTime - lastDraw < 0.045) return;
      lastDraw = ctx.currentTime;
      const f = 320 + len * 1.6;
      tone(f, f * 1.08, 0.05, 'triangle', 0.09);
    },
    bounce(v) { tone(180 + (v || 900) * 0.12, 620 + (v || 900) * 0.3, 0.24, 'sine', 0.4); },
    pad() { tone(160, 1300, 0.55, 'sine', 0.45); tone(80, 650, 0.55, 'triangle', 0.25); },
    saved() { arp([523, 659, 784, 1047], 0.07, 'triangle', 0.28); },
    splat() { noise(0.28, 1600, 0.5); tone(260, 60, 0.25, 'square', 0.14); },
    checkpoint() { arp([587, 880], 0.1, 'square', 0.12); },
    record() { arp([523, 659, 784, 1047, 1319], 0.09, 'square', 0.12); },
    drop() { tone(700, 1250, 0.12, 'sine', 0.25); },
    chest() { arp([659, 831, 988, 1319], 0.08, 'triangle', 0.25); },
    knock() { tone(220, 90, 0.16, 'square', 0.2); },
    land() { tone(170, 90, 0.07, 'sine', 0.22); },
    click() { tone(520, 700, 0.06, 'triangle', 0.15); }
  };

  G.Audio = {
    unlock() {
      if (unlocked) { if (ctx && ctx.state === 'suspended') sync(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        ctx = new AC();
        master = ctx.createGain();
        master.connect(ctx.destination);
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.4, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        unlocked = true;
        sync();
      } catch (e) { ctx = null; }
    },
    setEnabled(on) { enabled = !!on; sync(); },
    setPaused(p) { paused = p; sync(); },
    play(name, arg) {
      if (!ctx || !enabled || paused || ctx.state !== 'running') return;
      S[name](arg);
    }
  };
})(window);
