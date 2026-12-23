(function (root) {
  'use strict';
  const G = (root.Jelly = root.Jelly || {});
  const T = {
    en: {
      title: 'Save the Jelly', m: 'm', draw: 'Draw a line!', saved: 'SAVED!', best: 'Best', toRecord: '{n} m to record', record: 'RECORD',
      newRecord: 'New record!', again: 'Play again', resume: 'Continue', restart: 'New run', pause: 'Pause', over: 'Run over',
      saveMe: 'Save me!', gold: 'Golden ink', goldNext: 'Golden ink for next run', chest: 'Open the chest', ad: 'Watch an ad',
      skins: 'Skins', daily: 'Daily tower', endless: 'Endless tower', close: 'Close', checkpoint: 'Checkpoint!', combo: 'Combo x{n}',
      lava: 'The lava is rising!', world: 'World {n} complete!', next: 'Next', noAd: 'No ad right now. Keep playing!', noReward: 'The ad was not finished',
      chestFound: 'Chest found! Open it after the run', pick: 'Pick a skin from the chest', chestOnly: 'chest', giant: 'WOOHOO!', newSkin: 'New skin!',
      bestCombo: 'Best combo', dailyBest: 'Best today', ink: 'Ink', saveFrom: 'Continue from {n} m', goldReady: 'Golden ink is ready'
    },
    ru: {
      title: 'Спаси Желе', m: 'м', draw: 'Проведи линию!', saved: 'СПАСЁН!', best: 'Рекорд', toRecord: 'до рекорда {n} м', record: 'РЕКОРД',
      newRecord: 'Новый рекорд!', again: 'Ещё раз', resume: 'Продолжить', restart: 'Новый забег', pause: 'Пауза', over: 'Забег окончен',
      saveMe: 'Спаси меня!', gold: 'Золотые чернила', goldNext: 'Золотые чернила на забег', chest: 'Открыть сундук', ad: 'За рекламу',
      skins: 'Скины', daily: 'Башня дня', endless: 'Обычная башня', close: 'Закрыть', checkpoint: 'Чекпоинт!', combo: 'Комбо x{n}',
      lava: 'Лава поднимается!', world: 'Мир {n} пройден!', next: 'Дальше', noAd: 'Сейчас рекламы нет. Играем дальше!', noReward: 'Реклама не досмотрена',
      chestFound: 'Сундук найден! Открой после забега', pick: 'Выбери скин из сундука', chestOnly: 'сундук', giant: 'УУУХ!', newSkin: 'Новый скин!',
      bestCombo: 'Лучшее комбо', dailyBest: 'Лучшее за день', ink: 'Чернила', saveFrom: 'Продолжить с {n} м', goldReady: 'Золотые чернила готовы'
    }
  };
  let cur = T.en;
  G.setLang = (tag) => {
    const code = String(tag || 'en').toLowerCase().slice(0, 2);
    cur = T[code] || T.en;
    document.documentElement.lang = T[code] ? code : 'en';
  };
  G.t = (k, v) => (cur[k] || T.en[k] || k).replace(/\{(\w+)\}/g, (_, n) => v[n]);
})(window);
