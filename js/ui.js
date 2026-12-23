// DOM interface: HUD, dialogs, toasts.
(function (root) {
  'use strict';
  const G = (root.Jelly = root.Jelly || {});
  const $ = (id) => document.getElementById(id);
  const el = {};
  const last = {};
  let toastT = 0;
  let onEsc = null;

  function set(key, value, fn) { if (last[key] !== value) { last[key] = value; fn(value); } }

  function button(label, cls, onClick, note) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn ' + (cls || '');
    b.textContent = label;
    if (note) { const s = document.createElement('small'); s.textContent = note; b.appendChild(s); }
    b.addEventListener('click', () => { G.Audio.unlock(); G.Audio.play('click'); onClick(b); });
    return b;
  }

  function node(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  const UI = {
    button, node,

    init(onPause) {
      ['hud', 'height', 'toRecord', 'lives', 'ink', 'inkLabel', 'combo', 'pauseBtn', 'toast', 'overlay', 'panel'].forEach((k) => (el[k] = $(k)));
      el.fill = el.ink.querySelector('i');
      el.pauseBtn.addEventListener('click', () => { el.pauseBtn.blur(); onPause(); });
    },

    localize() {
      document.title = G.t('title');
      el.inkLabel.textContent = G.t('ink');
      el.pauseBtn.setAttribute('aria-label', G.t('pause'));
      el.hud.hidden = false;
    },

    hud(sim, best) {
      set('h', sim.metres, (v) => (el.height.textContent = v + ' ' + G.t('m')));
      const left = best - sim.metres;
      set('r', best > 0 && left > 0 ? left : 0, (v) => (el.toRecord.textContent = v ? G.t('toRecord', { n: v }) : ''));
      set('l', sim.lives, (v) => {
        el.lives.textContent = '';
        for (let i = 0; i < G.CFG.LIVES; i++) el.lives.appendChild(node('i', i < v ? '' : 'off'));
      });
      const gold = sim.gold > 0;
      const used = sim.stroke && !gold && sim.phase === 'play' ? sim.stroke.len : 0;
      const k = gold ? sim.gold / G.CFG.INK.GOLD_TIME : Math.max(0, sim.ink - used) / G.CFG.INK.MAX;
      set('i', Math.round(k * 200) / 200, (v) => (el.fill.style.transform = 'scaleX(' + v + ')'));
      set('g', gold ? 'gold' : k < 0.2 ? 'low' : '', (v) => (el.ink.className = v));
      set('c', sim.combo > 1 ? sim.combo : 0, (v) => (el.combo.textContent = v ? G.t('combo', { n: v }) : ''));
    },

    toast(text) {
      el.toast.textContent = text;
      el.toast.classList.add('on');
      clearTimeout(toastT);
      toastT = setTimeout(() => el.toast.classList.remove('on'), 2200);
    },

    // items: DOM nodes; main: button focused for Space/Enter; esc: Escape handler
    open(title, items, main, esc) {
      el.panel.textContent = '';
      const h = node('h1', '', title);
      el.panel.setAttribute('aria-label', title);
      el.panel.appendChild(h);
      items.filter(Boolean).forEach((n) => el.panel.appendChild(n));
      el.overlay.hidden = false;
      el.overlay.scrollTop = 0;
      el.main = main || null;
      onEsc = esc || null;
      if (main) main.focus({ preventScroll: true });
    },

    close() { el.overlay.hidden = true; onEsc = null; el.main = null; if (document.activeElement) document.activeElement.blur(); },
    get isOpen() { return !el.overlay.hidden; },
    escape() { if (onEsc) onEsc(); },
    confirm() { if (el.main && !el.main.disabled) el.main.click(); },
    busy(on) { el.panel.querySelectorAll('button').forEach((b) => (b.disabled = on)); },

    row(nodes) {
      nodes = nodes.filter(Boolean);
      if (!nodes.length) return null;
      if (nodes.length === 1) return nodes[0];
      const r = node('div', 'row');
      nodes.forEach((n) => r.appendChild(n));
      return r;
    },

    // state(skin) -> { label, locked, on }
    skinGrid(skins, state, onPick) {
      const g = node('div', 'skins');
      for (const s of skins) {
        const st = state(s);
        const b = node('button', 'skin' + (st.on ? ' on' : '') + (st.locked ? ' locked' : ''));
        b.type = 'button';
        b.disabled = !!st.locked;
        const cv = document.createElement('canvas');
        cv.width = 112; cv.height = 124;
        if (!UI.preview || !UI.preview(cv, s, st.on)) {
          const c = cv.getContext('2d');
          c.translate(56, 118); c.scale(1.28, 1.28);
          G.drawHero(c, s, 1, 0.4, { run: false });
        }
        b.appendChild(cv);
        b.appendChild(node('span', '', st.label));
        b.addEventListener('click', () => { G.Audio.play('click'); onPick(s); });
        g.appendChild(b);
      }
      return g;
    }
  };
  G.UI = UI;
})(window);
