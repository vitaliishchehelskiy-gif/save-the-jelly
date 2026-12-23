// Game flow: boot, loop, input, runs, rewards, saves.
(function (root) {
  'use strict';
  const G = root.Jelly, C = G.CFG, SDK = G.SDK, UI = G.UI, A = G.Audio, t = G.t;
  const R = G.createRenderer(document.getElementById('game'));
  const canvas = R.host;
  if (R.preview) UI.preview = (cv, skin, on) => R.preview(cv, skin, on);

  let save = { v: 1, best: 0, skin: 'mint', skins: [], daily: { date: '', best: 0 }, run: null };
  let sim = new G.Sim({ seed: 1, hook: true });
  let mode = 'endless'; // or 'daily'
  let dailyDate = '';
  let state = 'boot'; // boot | play | menu
  let sysPaused = false;
  let inAd = false;
  let raf = 0, lastT = 0, acc = 0;
  let sentScore = 0;
  let recordShown = false;
  let lastAd = performance.now();
  let goldNext = false;
  let chestFound = false, chestOpened = false; // one opened chest per session
  let pointer = null;

  const skinOf = (id) => G.SKINS.find((s) => s.id === id) || G.SKINS[0];
  const unlocked = (s) => (s.chest ? save.skins.includes(s.id) : save.best >= (s.metres || 0));

  // ---------- saves ----------
  function mergeSave(d) {
    if (!d || typeof d !== 'object') return;
    const num = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
    save.best = Math.max(save.best, num(d.best));
    sentScore = Math.max(sentScore, num(d.best));
    if (Array.isArray(d.skins)) save.skins = [...new Set(save.skins.concat(d.skins.filter((x) => G.SKINS.some((s) => s.id === x))))];
    if (typeof d.skin === 'string' && unlocked(skinOf(d.skin))) save.skin = skinOf(d.skin).id;
    if (d.daily && d.daily.date === G.utcDate()) save.daily = { date: d.daily.date, best: Math.max(num(d.daily.best), save.daily.best) };
    const r = d.run;
    if (r && Number.isFinite(r.seed) && num(r.cp) && num(r.cp) < 1e5 && r.cp % C.FLOORS_PER_CP === 0) save.run = r;
  }

  function storeRecord() {
    const m = sim.metres;
    if (m > save.best) save.best = m;
    if (mode === 'daily') {
      if (save.daily.date !== dailyDate) save.daily = { date: dailyDate, best: 0 };
      if (m > save.daily.best) save.daily.best = m;
    }
  }

  // The score sent always equals the best score in the save.
  function persist() {
    storeRecord();
    SDK.save(save);
    if (SDK.canSave && save.best > sentScore) { sentScore = save.best; SDK.sendScore(save.best); }
  }

  function snapshotRun() {
    save.run = sim.cp > 0 && sim.lives > 0 && sim.phase !== 'over'
      ? { seed: sim.level.seed, cp: sim.cp, lives: sim.lives, time: Math.floor(sim.time), gold: sim.goldUsed, revive: sim.reviveUsed, mode, date: dailyDate }
      : null;
  }

  // ---------- runs ----------
  const bestNow = () => (mode === 'daily' ? (save.daily.date === dailyDate ? save.daily.best : 0) : save.best);
  let runBest = 0; // record before this run, used for the mark on the tower

  function beginRun(resume) {
    R.clearFx();
    recordShown = false;
    if (resume) {
      mode = resume.mode === 'daily' ? 'daily' : 'endless';
      dailyDate = resume.date || '';
      sim = new G.Sim({ seed: resume.seed, startCp: resume.cp, lives: Math.max(1, Math.min(C.LIVES, resume.lives | 0)), time: resume.time | 0, goldUsed: resume.gold, reviveUsed: resume.revive });
    } else {
      dailyDate = mode === 'daily' ? G.utcDate() : '';
      const seed = mode === 'daily' ? G.dailySeed(dailyDate) : (Math.random() * 4294967296) >>> 0;
      sim = new G.Sim({ seed, hook: true });
      save.run = null;
    }
    runBest = bestNow();
    if (goldNext) { goldNext = false; sim.goldUsed = true; sim.goldPending = true; }
    R.snapCam(sim);
    acc = 0;
  }

  function play() { cancelDraw(); UI.close(); state = 'play'; acc = 0; }

  function restart() { beginRun(); play(); }

  // ---------- events from the simulation ----------
  function handle(e) {
    const skin = skinOf(save.skin);
    switch (e.type) {
      case 'line': A.play('drop'); break;
      case 'bounce':
        A.play('bounce', e.v); R.kick(5); R.burst(e.x, e.y, 9, [skin.jelly, '#fff'], { up: 160, v: 220, r: 6 });
        break;
      case 'saved':
        A.play('saved'); R.shake = 0.7; R.text(t('saved'), e.x, e.y + 130, 66, '#FFE45C');
        if (e.hook && sim.goldPending) { sim.goldPending = false; sim.startGold(); }
        break;
      case 'land': if (e.v > 250) { A.play('land'); R.kick(-Math.min(5, e.v / 180)); R.burst(e.x, e.y, 5, ['#fff'], { v: 130, up: 60, r: 5, life: 0.4 }); } break;
      case 'turn': R.kick(1.2); break;
      case 'pad': A.play('pad'); R.kick(7); R.shake = 0.5; R.text(t('giant'), e.x, e.y + 160, 60, '#FF9ECF'); R.burst(e.x, e.y, 16, ['#FF4FA0', '#FFD23F', '#fff'], { up: 300 }); break;
      case 'drop': A.play('drop'); R.burst(e.x, e.y + 30, 10, ['#1E66FF', '#fff'], {}); R.text('+' + C.INK.DROP, e.x, e.y + 90, 36, '#9CC4FF'); break;
      case 'combo': R.text(t('combo', { n: e.n }), e.x, e.y + 100, 40, '#FFD23F'); break;
      case 'knock': A.play('knock'); R.shake = 0.4; R.burst(e.x, e.y + 30, 8, ['#FF7A00', '#fff'], {}); break;
      case 'chest':
        A.play('chest'); R.burst(e.x, e.y + 30, 18, ['#FFD23F', '#fff'], { up: 200 });
        if (!chestOpened && SDK.adsAvailable && chestSkins().length) { chestFound = true; UI.toast(t('chestFound')); }
        break;
      case 'lava': R.text(t('lava'), C.WIDTH / 2, sim.hero.y + 330, 48, '#FFB347'); break;
      case 'checkpoint':
        A.play('checkpoint'); R.text(t('checkpoint'), e.x, e.y + 130, 48, '#8CFF9E');
        R.burst(e.x, e.y + 40, 16, ['#4CD964', '#FFD23F', '#9B5DE5'], { up: 300 });
        snapshotRun(); persist();
        break;
      case 'world': openWorld(e.n); break;
      case 'death':
        A.play('splat'); R.shake = 0.8;
        R.burst(e.x, Math.max(e.y, sim.lavaY) + 30, 26, [skin.jelly, skin.jelly, skin.body, skin.legs], { v: 420, up: 260, r: 9, life: 0.9 });
        R.fail = e.line ? { pts: e.line.pts, t: 0.8 } : null;
        cancelDraw();
        break;
      case 'respawn': R.snapCam(sim); R.squash = -0.3; snapshotRun(); break;
      case 'over': openEnd(); break;
    }
  }

  function checkRecord() {
    if (recordShown || runBest <= 0 || sim.metres <= runBest) return;
    recordShown = true;
    A.play('record');
    R.text(t('newRecord'), C.WIDTH / 2, sim.hero.y + 200, 58, '#FFD23F');
  }

  // ---------- dialogs ----------
  function menu() { state = 'menu'; cancelDraw(); }

  function chestSkins() { return G.SKINS.filter((s) => s.chest && !save.skins.includes(s.id)); }

  async function reward(id, onOk) {
    if (inAd) return;
    inAd = true;
    UI.busy(true);
    const ok = await SDK.rewarded(id);
    inAd = false;
    UI.busy(false);
    lastAd = performance.now();
    if (ok) onOk(); else UI.toast(t(ok === null ? 'noAd' : 'noReward'));
  }

  async function interstitial() {
    if ((performance.now() - lastAd) / 1000 < C.INTERSTITIAL_GAP || inAd) return;
    inAd = true;
    UI.busy(true);
    // Never leave the player stuck if the request is not answered.
    let timer;
    const limit = new Promise((r) => { const tick = () => { timer = setTimeout(() => (sysPaused ? tick() : r()), 4000); }; tick(); });
    await Promise.race([SDK.interstitial(), limit]);
    clearTimeout(timer);
    inAd = false;
    UI.busy(false);
    lastAd = performance.now();
  }

  function openPause() {
    if (state !== 'play') return;
    menu();
    const main = UI.button(t('resume'), 'main', play);
    const gold = SDK.adsAvailable && !sim.goldUsed && sim.phase === 'play'
      ? UI.button(t('gold'), 'ad', () => reward('golden-ink', () => { sim.startGold(); play(); }), t('ad')) : null;
    UI.open(t('pause'), [
      UI.node('div', 'sub', (mode === 'daily' ? t('daily') + ' · ' : '') + sim.metres + ' ' + t('m')),
      main, gold,
      UI.row([UI.button(t('skins'), '', () => openSkins(reopenPause)), UI.button(t('restart'), '', () => { persist(); restart(); })])
    ], main, play);
  }
  function reopenPause() { state = 'play'; openPause(); }

  function openEnd(keepRecord) {
    menu();
    const isRecord = keepRecord || (sim.metres > runBest && sim.metres > 0);
    save.run = null;
    persist();
    const ads = SDK.adsAvailable;
    const main = UI.button(t('again'), 'main', async () => { await interstitial(); restart(); });
    const other = mode === 'daily' ? 'endless' : 'daily';
    UI.open(t('over'), [
      UI.node('div', 'big', sim.metres + ' ' + t('m')),
      UI.node('div', 'sub' + (isRecord ? ' rec' : ''), isRecord ? t('newRecord') : t(mode === 'daily' ? 'dailyBest' : 'best') + ': ' + bestNow() + ' ' + t('m')),
      sim.bestCombo > 1 ? UI.node('div', 'sub', t('bestCombo') + ': x' + sim.bestCombo) : null,
      main,
      ads && !sim.reviveUsed ? UI.button(t('saveMe'), 'ad', () => reward('save-me', () => { sim.revive(); R.clearFx(); R.snapCam(sim); play(); }), t('ad')) : null,
      UI.row([
        ads && !goldNext ? UI.button(t('goldNext'), 'ad', () => reward('golden-ink', () => { goldNext = true; UI.toast(t('goldReady')); openEnd(isRecord); }), t('ad')) : null,
        ads && chestFound && !chestOpened && chestSkins().length ? UI.button(t('chest'), 'ad', () => openChest(() => openEnd(isRecord)), t('ad')) : null
      ]),
      UI.row([
        UI.button(t(other), '', async () => { await interstitial(); mode = other; restart(); }),
        UI.button(t('skins'), '', () => openSkins(() => openEnd(isRecord)))
      ])
    ], main);
  }

  function openWorld(n) {
    menu();
    A.play('record');
    persist();
    const main = UI.button(t('next'), 'main', async () => { await interstitial(); play(); });
    UI.open(t('world', { n }), [UI.node('div', 'big', sim.metres + ' ' + t('m')), main], main);
  }

  function openSkins(back) {
    const close = UI.button(t('close'), 'main', back);
    const grid = UI.skinGrid(G.SKINS, (s) => {
      const open = unlocked(s);
      return { locked: !open, on: s.id === save.skin, label: open ? (s.id === save.skin ? '✓' : ' ') : s.chest ? t('chestOnly') : s.metres + ' ' + t('m') };
    }, (s) => { save.skin = s.id; persist(); openSkins(back); });
    UI.open(t('skins'), [grid, close], close, back);
  }

  // The reward is chosen by the player from the visible list before the ad.
  function openChest(back) {
    const close = UI.button(t('close'), '', back);
    const grid = UI.skinGrid(chestSkins(), () => ({ label: t('ad') }), (s) => reward('chest-skin', () => {
      chestOpened = true;
      chestFound = false;
      save.skins.push(s.id);
      save.skin = s.id;
      persist();
      A.play('chest');
      UI.toast(t('newSkin'));
      back();
    }));
    UI.open(t('pick'), [grid, close], close, back);
  }

  function openContinue(r) {
    menu();
    const main = UI.button(t('resume'), 'main', play);
    UI.open(t('title'), [
      UI.node('div', 'sub', t('saveFrom', { n: sim.metres })), main,
      UI.row([UI.button(t('restart'), '', () => { mode = 'endless'; restart(); }), UI.button(t('daily'), '', () => { mode = 'daily'; restart(); })])
    ], main, play);
  }

  // ---------- input ----------
  function world(e) { return R.toWorld(e.clientX, e.clientY); }

  function cancelDraw() { sim.cancelStroke(); pointer = null; }

  canvas.addEventListener('pointerdown', (e) => {
    A.unlock();
    if (state !== 'play' || sysPaused || pointer !== null || e.button !== 0) return;
    const p = world(e);
    if (!sim.beginStroke(p.x, p.y)) return;
    pointer = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* capture is optional */ }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointer || !sim.stroke) return;
    const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const q of list.length ? list : [e]) {
      const p = world(q);
      if (!sim.addPoint(p.x, p.y)) break;
    }
    if (sim.stroke) A.play('draw', sim.stroke.len);
  });

  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerId !== pointer) return;
    pointer = null;
    A.unlock();
    if (!sim.stroke) return;
    const p = world(e);
    if (sim.addPoint(p.x, p.y)) sim.endStroke();
  });

  canvas.addEventListener('pointercancel', (e) => { if (e.pointerId === pointer) cancelDraw(); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  // iOS: block scrolling and double-tap zoom on the playfield
  canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });

  window.addEventListener('keydown', (e) => {
    if (e.repeat || inAd) return;
    if (e.key === 'Escape') { if (UI.isOpen) UI.escape(); else openPause(); return; }
    if ((e.key === ' ' || e.key === 'Enter') && UI.isOpen && !(document.activeElement instanceof HTMLButtonElement)) { e.preventDefault(); UI.confirm(); }
  });

  window.addEventListener('resize', () => {
    const y = R.camY + R.viewH * 0.3;
    R.resize();
    R.camY = y - R.viewH * 0.3;
    if (state !== 'boot') frameDraw(0);
  });

  // ---------- loop ----------
  function frameDraw(dt) {
    R.draw(sim, dt, state === 'play' ? acc / C.DT : 1, { skin: skinOf(save.skin), best: runBest, hints: mode === 'endless' && runBest < 30 });
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0, (now - lastT) / 1000));
    lastT = now;
    if (state === 'play') {
      acc += dt * sim.timeScale;
      while (acc >= C.DT && state === 'play') {
        acc -= C.DT;
        sim.step();
        for (const e of sim.takeEvents()) handle(e);
      }
      checkRecord();
      UI.hud(sim, runBest);
    }
    frameDraw(dt);
  }

  function startLoop() { cancelAnimationFrame(raf); lastT = performance.now(); raf = requestAnimationFrame(frame); }

  SDK.onPause(() => {
    if (sysPaused) return;
    sysPaused = true;
    cancelDraw();
    cancelAnimationFrame(raf);
    A.setPaused(true);
    if (state !== 'boot') { if (state === 'play') snapshotRun(); persist(); }
  });
  SDK.onResume(() => {
    if (!sysPaused) return;
    sysPaused = false;
    A.setPaused(false);
    startLoop();
    if (!inAd) openPause(); // gives the player a moment before the run goes on
  });
  A.setEnabled(SDK.audioEnabled());
  SDK.onAudio((on) => A.setEnabled(on));

  // ---------- boot ----------
  async function boot() {
    UI.init(openPause);
    R.snapCam(sim);
    frameDraw(0);
    SDK.firstFrameReady();
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const loading = SDK.load().then(mergeSave); // a late answer is still merged
    const lang = SDK.language().then(G.setLang);
    await Promise.race([Promise.all([loading, lang]), wait(4000)]);
    UI.localize();

    const r = save.run;
    if (r && (r.mode !== 'daily' || r.date === G.utcDate())) { beginRun(r); openContinue(r); } else restart();
    UI.hud(sim, runBest);
    if (!sysPaused) startLoop();
    // The first interactive frame is on screen before gameReady.
    frameDraw(0);
    SDK.gameReady();
  }
  boot();

  if (!SDK.live) root.__jelly = { get sim() { return sim; }, get state() { return state; }, R, handle }; // local debugging only
})(window);
