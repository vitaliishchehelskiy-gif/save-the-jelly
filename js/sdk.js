// Thin wrapper around the YouTube Playables SDK (game_api/v1). Every call is safe without the SDK.
(function (root) {
  'use strict';
  const G = (root.Jelly = root.Jelly || {});
  const yt = typeof ytgame !== 'undefined' ? ytgame : null;
  const live = !!(yt && yt.IN_PLAYABLES_ENV);
  // Local testing of reward flows: open index.html#mockads
  const mock = !live && /mockads/.test(location.hash);
  const LOCAL_KEY = 'jelly-dev-save';
  let loaded = false;
  let saving = false, queued = null;

  const guard = (fn, fallback) => { try { return fn(); } catch (e) { return fallback; } };
  const quiet = (p) => { if (p && p.catch) p.catch(() => {}); };

  const SDK = {
    live,
    adsAvailable: live || mock,

    firstFrameReady() { if (live) guard(() => yt.game.firstFrameReady()); },
    gameReady() { if (live) guard(() => yt.game.gameReady()); },

    // Resolves to a parsed object or null. Saving stays off until the load succeeds.
    async load() {
      try {
        // Playables must only use cloud saves; localStorage is a developer fallback outside YouTube.
        const raw = live ? await yt.game.loadData() : localStorage.getItem(LOCAL_KEY);
        loaded = true;
        if (!raw) return null;
        try { return JSON.parse(raw); } catch (e) { return null; }
      } catch (e) {
        if (live) guard(() => yt.health.logWarning());
        return null;
      }
    },

    get canSave() { return loaded; },

    save(obj) {
      if (!loaded) return;
      const s = JSON.stringify(obj);
      if (!live) { guard(() => localStorage.setItem(LOCAL_KEY, s)); return; }
      queued = s;
      if (!saving) flush();
    },

    sendScore(value) {
      if (live) quiet(guard(() => yt.engagement.sendScore({ value: Math.floor(value) })));
    },

    async language() {
      if (live) { try { return await yt.system.getLanguage(); } catch (e) { return 'en'; } }
      const m = /lang=(\w+)/.exec(location.hash);
      return m ? m[1] : navigator.language || 'en';
    },

    audioEnabled() { return live ? guard(() => yt.system.isAudioEnabled(), true) : true; },
    onAudio(cb) { if (live) guard(() => yt.system.onAudioEnabledChange(cb)); },
    onPause(cb) { if (live) guard(() => yt.system.onPause(cb)); },
    onResume(cb) { if (live) guard(() => yt.system.onResume(cb)); },

    async interstitial() {
      if (!live) return;
      try { await yt.ads.requestInterstitialAd(); } catch (e) { /* the game goes on without an ad */ }
    },

    // true = reward confirmed, false = declined, null = no ad available
    async rewarded(id) {
      if (mock) { await new Promise((r) => setTimeout(r, 500)); return true; }
      if (!live) return null;
      try { return (await yt.ads.requestRewardedAd(id)) === true; } catch (e) { return null; }
    }
  };

  async function flush() {
    saving = true;
    while (queued !== null) {
      const s = queued;
      queued = null;
      try { await yt.game.saveData(s); } catch (e) { guard(() => yt.health.logWarning()); }
    }
    saving = false;
  }

  G.SDK = SDK;
})(window);
