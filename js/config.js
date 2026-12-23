// Tunable gameplay values. World units: tower width = 720, Y grows upwards.
(function (root) {
  'use strict';
  const G = (root.Jelly = root.Jelly || {});

  G.CFG = {
    DT: 1 / 60,
    WIDTH: 720,
    SCREEN: 1280, // "one screen" for lava distances, independent of the device
    MIN_VIEW_H: 950, // minimal visible height in landscape
    UNITS_PER_M: 40,

    HERO: { SPEED: 220, ICE_SPEED: 320, GRAVITY: 1800, MAX_FALL: 1100, HALF_W: 18, HEIGHT: 60, STEP_UP: 24, STEP_DOWN: 14 },

    LINE: {
      MAX_LEN: 350, MIN_LEN: 25, MAX_COUNT: 3, LIFE: 4, BLINK: 1,
      BRIDGE_DEG: 47, WALL_DEG: 60, // 45 deg from the design doc + 2 deg of hand tolerance
      SNAP: 42, REACH: 72, CATCH: 64, SHORT: 150, // REACH = pull to a free ledge corner, CATCH = lift onto a fresh line
      TRAMP_BASE: 880, TRAMP_PER_SAG: 6, TRAMP_MIN: 900, TRAMP_MAX: 1300
    },

    INK: { MAX: 1000, REGEN: 150, DROP: 300, COMBO_BONUS: 20, GOLD_TIME: 15 },

    LAVA: { START_Y: -330, START_TIME: 20, SPEED: 40, SPEED_STEP: 5, SPEED_MAX: 120 },

    LIVES: 3,
    RESPAWN_TIME: 0.45,
    PAD_FLOORS: 5, // height of the giant trampoline flight
    FLOORS_PER_CP: 10,
    FLOORS_PER_WORLD: 30,

    INTERSTITIAL_GAP: 150 // seconds
  };

  // cost: metres to reach (free) or 'chest'
  G.SKINS = [
    { id: 'mint', jelly: '#3FE0A5', body: '#2F6BFF', legs: '#1D3FA8', hat: '' },
    { id: 'berry', jelly: '#FF6FA3', body: '#FFFFFF', legs: '#C93A6E', hat: 'leaf', metres: 40 },
    { id: 'frost', jelly: '#8FE3FF', body: '#3A7BD5', legs: '#234E94', hat: 'beanie', metres: 120 },
    { id: 'cosmo', jelly: '#B58CFF', body: '#2B2D5B', legs: '#15163A', hat: 'antenna', metres: 240 },
    { id: 'orange', jelly: '#FFA63D', body: '#2EB872', legs: '#1B7A49', hat: 'cap', chest: true },
    { id: 'lemon', jelly: '#FFE45C', body: '#8A4FFF', legs: '#5427B0', hat: 'party', chest: true },
    { id: 'king', jelly: '#FF7D7D', body: '#7A1FA2', legs: '#4A0F66', hat: 'crown', chest: true },
    { id: 'choco', jelly: '#A9714B', body: '#FFE3C2', legs: '#5E3A22', hat: 'cherry', chest: true }
  ];
})(typeof globalThis !== 'undefined' ? globalThis : window);
