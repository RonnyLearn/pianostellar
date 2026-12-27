/* glow-piano-settings.js — панель настроек для GlowPiano. Отдельный файл: пианино о ней ничего не знает,
   панель управляет им только снаружи, через piano.set() и piano.setPreset().

   Подключение (после glow-piano.js):
     const panel = new GlowPianoSettings(piano);                 // плавающая панель справа
     const panel = new GlowPianoSettings(piano, { container: document.getElementById('side'), open: true });

   Опции:
     neon        — экземпляр GlowPianoNeon: тогда появится вкладка «Неон» (без него вкладки нет);
     container   — куда встроить панель (по умолчанию — плавает поверх страницы справа);
     open        — открыта ли сразу (true);
     hotkey      — клавиша показать/спрятать ('Escape'; null — без клавиши);
     storageKey  — ключ localStorage для сохранения настроек (null — не сохранять);
     accent      — цвет акцента панели (по умолчанию — первый цвет палитры пианино);
     onChange(settings) — вызывается при каждом изменении.

   Методы: show(), hide(), toggle(), get() → объект настроек, load(obj), reset(), destroy().
*/
(function (root) {
  'use strict';

  const PALETTES = {
    'Лёд и пламя': ['#12d8ff', '#6fe3ff', '#ffb35c', '#ff7a12'], 'Неон': ['#ff2bd6', '#8f3bff', '#2ec5ff'], 'Северное сияние': ['#2effa6', '#2ec5ff', '#a63bff'],
    'Океан': ['#0c3bff', '#12a6ff', '#2ee6d0'], 'Закат': ['#ff4d6d', '#ff8a3d', '#ffd166'], 'Сакура': ['#ff9fc6', '#ffc2d9', '#ff7fb0'],
    'Туманность': ['#7b3bff', '#ff3bc8', '#3b9bff'], 'Золото': ['#ffcf6b', '#ffd98a', '#f2b84b'], 'Нефрит': ['#1fbf8f', '#3fd6a0', '#8fe3b0'],
    'Лунный свет': ['#9fb8ff', '#dfe6ff', '#b7c8ff'], 'Радуга': ['#ff3b3b', '#ffb02e', '#3bff6e', '#2ee6ff']
  };
  const RANGES = { '2 октавы (C4–B5)': [60, 83], '3 октавы (C3–B5)': [48, 83], '4 октавы (C3–B6)': [48, 95], '61 клавиша (C2–C7)': [36, 96], '7 октав (C1–C8)': [24, 108], '88 клавиш (A0–C8)': [21, 108] };
  const TIME = { default: 'По умолчанию', day: 'День', night: 'Ночь', sunny: 'Солнечно' };
  // какие поля пианино панель сохраняет и загружает
  const KEYS = ['seams', 'ambient', 'intensity', 'spread', 'shape', 'height', 'angle', 'position', 'attack', 'fade', 'shadows', 'contrast', 'softness', 'curve',
    'blackRaise', 'ao', 'range', 'overlay', 'theme', 'themeWhite', 'themeBlack', 'keyGlow', 'fxSpeed', 'pressDepth', 'stiffness', 'damping', 'felt', 'velBright', 'velGamma', 'velFloor', 'velSize', 'palette'];

  const CSS = `
.gps{--gps-c:#12d8ff;--gps-line:rgba(255,255,255,.08);--gps-line2:rgba(255,255,255,.15);--gps-text:#eef2ff;--gps-muted:#8b93ad;
  display:flex;flex-direction:column;width:340px;max-height:calc(100vh - 24px);background:rgba(12,15,26,.78);color:var(--gps-text);
  border:1px solid var(--gps-line2);border-radius:18px;backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);overflow:hidden;
  font:13px/1.4 'Manrope','Segoe UI',system-ui,sans-serif;box-sizing:border-box;z-index:1000}
.gps *{box-sizing:border-box}
.gps.gps-float{position:fixed;top:12px;right:12px;bottom:12px}
.gps.gps-hidden{display:none}
.gps-top{display:flex;align-items:center;gap:8px;padding:14px 16px 10px;border-bottom:1px solid var(--gps-line)}
.gps-top b{flex:1;font-size:15px;font-weight:700}
.gps-x{background:none;border:0;color:var(--gps-muted);font-size:20px;cursor:pointer;line-height:1}
.gps-tabs{display:flex;flex-wrap:wrap;gap:4px;padding:10px 12px;border-bottom:1px solid var(--gps-line)}
.gps-tabs button{flex:1 1 auto;white-space:nowrap;background:transparent;color:#cdd4ea;border:1px solid var(--gps-line);border-radius:9px;padding:6px 4px;font-weight:700;font-size:11px;font-family:inherit;cursor:pointer}
.gps-tabs button.on{background:#eef2ff;color:#0b0d16;border-color:#eef2ff}
.gps-body{flex:1;overflow:auto;padding:2px 16px 16px}
.gps h4{margin:14px 0 6px;font-size:10.5px;letter-spacing:.16em;text-transform:uppercase;color:color-mix(in srgb,var(--gps-c) 70%,white)}
.gps-row{display:grid;grid-template-columns:118px 1fr 42px;gap:8px;align-items:center;margin:5px 0;color:#cfd6ea}
.gps-row.sel{grid-template-columns:118px 1fr}
.gps-rst{margin-left:5px;padding:0 4px;border:0;border-radius:4px;background:rgba(255,255,255,.07);color:#cfd6ea;font:inherit;font-size:11px;line-height:16px;cursor:pointer;opacity:.6}
.gps-rst:hover{opacity:1;background:rgba(255,255,255,.16)}
.gps-row.colors{grid-template-columns:118px repeat(4,1fr)}
.gps-hint{color:var(--gps-muted);font-size:11px;margin:-2px 0 6px 126px}
.gps select{width:100%;background:rgba(255,255,255,.05);color:var(--gps-text);border:1px solid var(--gps-line2);border-radius:9px;padding:5px 7px;font-weight:600;font-size:12.5px;font-family:inherit}
.gps select option{background:#11141f}
.gps input[type=range]{width:100%;min-width:0;accent-color:var(--gps-c)}
.gps input[type=color]{width:100%;height:26px;border:1px solid var(--gps-line2);border-radius:7px;background:none;padding:2px}
.gps output{text-align:right;color:var(--gps-muted);font-variant-numeric:tabular-nums;font-size:11.5px}
.gps canvas{display:block;width:100%;height:70px;margin:6px 0 2px;border:1px solid var(--gps-line);border-radius:9px;background:rgba(255,255,255,.02)}
.gps-btns{display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:10px 14px 12px;border-top:1px solid var(--gps-line)}
.gps-btns button{background:rgba(255,255,255,.06);color:var(--gps-text);border:1px solid var(--gps-line2);border-radius:11px;padding:8px;font-weight:700;font-size:12px;font-family:inherit;cursor:pointer;white-space:nowrap}
.gps-btns button:hover{background:rgba(255,255,255,.12)}
.gps-open{position:fixed;top:12px;right:12px;z-index:1000;display:none;background:rgba(12,15,26,.78);color:#eef2ff;border:1px solid rgba(255,255,255,.15);border-radius:99px;padding:6px 12px;font:700 12px 'Manrope','Segoe UI',sans-serif;cursor:pointer}`;

  const hdr = t => ({ t: 'h', label: t });
  const rng = (label, key, min, max, step, hint) => ({ t: 'rng', label, key, min, max, step, hint });
  const sel = (label, key, opts, hint) => ({ t: 'sel', label, key, opts, hint });
  const chk = (label, key, hint) => ({ t: 'chk', label, key, hint });
  const NEON_KEYS = ['style', 'core', 'white', 'glow', 'haze', 'bright', 'react', 'spill', 'above'];
  const neonItem = it => Object.assign(it, { neon: true });
  const SPARK_KEYS = ['on', 'amount', 'colorMode', 'color', 'hue', 'hot', 'variety', 'flash', 'flashSize', 'column', 'sparks', 'held', 'sparkSpeed', 'spread',
    'sparkLife', 'sparkLen', 'sparkSize', 'turb', 'drag', 'rise', 'embers', 'emberSize', 'fog', 'fogSize', 'fogRise', 'groundFog', 'fogLife', 'fogTurb', 'fogStreak', 'fogBand', 'glitter', 'swirl', 'wind', 'windDir', 'windGust', 'windStart', 'wisps', 'glStyle', 'glSize', 'glSizeVar', 'glSpeed', 'glSpread', 'glLife', 'glTwinkle', 'glSoft', 'glGlow', 'glWhite', 'glRise', 'glDrag', 'rayRes', 'rayDot', 'sparkEase', 'sparkTail', 'fogBright', 'columnH', 'waveSize', 'lean', 'leanSide', 'sparkBright', 'sparkFade', 'emberBright', 'emberSpeed', 'emberLife', 'emberFade', 'glBright', 'glFade', 'wispBright', 'flashLine', 'waveLife', 'wispLen', 'wispSpeed', 'wispLife', 'wispWidth', 'wispCurl', 'wispReach',
    'wave', 'waveAt', 'rays', 'rayLen', 'rayAngle', 'raySpread', 'rayLinger', 'height', 'fadeAt', 'vel', 'velCurve', 'glow', 'speed'];
  const spItem = it => Object.assign(it, { sp: true });
  const BD_KEYS = ['style', 'bright', 'speed', 'react', 'detail', 'vignette', 'colorMode', 'c1', 'c2', 'c3', 'quality'];
  const bdItem = it => Object.assign(it, { bd: true });
  const BM_KEYS = ['lenScale', 'lenCurve', 'minLenK', 'speed', 'width', 'join'];
  const bmItem = it => Object.assign(it, { bm: true });
  const col = (label, key, hint) => ({ t: 'col', label, key, hint });

  class GlowPianoSettings {
    constructor(piano, opts = {}) {
      this.piano = piano;
      this.o = Object.assign({ neon: null, sparks: null, backdrop: null, beams: null, container: null, open: true, hotkey: 'Escape', storageKey: 'glowpiano.settings', accent: null, onChange: null }, opts);
      this.defaults = this.get();
      this.time = 'default';
      if (this.o.storageKey) { try { const s = JSON.parse(localStorage.getItem(this.o.storageKey) || 'null'); if (s) this.load(s, true); } catch (e) {} }
      this.tab = 'Свет и тени';
      this._build();
    }

    /* ---------- публичные методы ---------- */
    get() {
      const s = {}; for (const k of KEYS) s[k] = JSON.parse(JSON.stringify(this.piano.o[k]));
      if (this.o.neon) { s.neon = {}; for (const k of NEON_KEYS) s.neon[k] = this.o.neon.o[k]; }
      if (this.o.sparks) { s.sparks = {}; for (const k of SPARK_KEYS) s.sparks[k] = this.o.sparks.o[k]; }
      if (this.o.beams) { s.beams = {}; for (const k of BM_KEYS) s.beams[k] = this.o.beams.o[k]; }
      if (this.o.backdrop) { s.backdrop = {}; for (const k of BD_KEYS) s.backdrop[k] = this.o.backdrop.o[k]; }
      return s;
    }
    load(s, silent) {
      const upd = {}; for (const k of KEYS) if (k in s) upd[k] = s[k];
      this.piano.set(upd);
      if (this.o.neon && s.neon) { const nu = {}; for (const k of NEON_KEYS) if (k in s.neon) nu[k] = s.neon[k]; this.o.neon.set(nu); }
      if (this.o.sparks && s.sparks) { const su = {}; for (const k of SPARK_KEYS) if (k in s.sparks) su[k] = s.sparks[k]; this.o.sparks.set(su); }
      if (this.o.beams && s.beams) { const mu = {}; for (const k of BM_KEYS) if (k in s.beams) mu[k] = s.beams[k]; this.o.beams.set(mu); }
      if (this.o.backdrop && s.backdrop) { const bu = {}; for (const k of BD_KEYS) if (k in s.backdrop) bu[k] = s.backdrop[k]; this.o.backdrop.set(bu); }
      if (!silent) { this._rerender(); this._changed(); }
    }
    reset() { this.time = 'default'; this.load(this.defaults); }
    show() { this.el.classList.remove('gps-hidden'); if (this.openBtn) this.openBtn.style.display = 'none'; }
    hide() { this.el.classList.add('gps-hidden'); if (this.openBtn) this.openBtn.style.display = 'block'; }
    toggle() { this.el.classList.contains('gps-hidden') ? this.show() : this.hide(); }
    destroy() { this.el.remove(); this.openBtn && this.openBtn.remove(); this._key && root.removeEventListener('keydown', this._key); this._onFit && root.removeEventListener('resize', this._onFit); this._fitRO && this._fitRO.disconnect(); }

    /* ---------- интерфейс ---------- */
    _tabs() {
      const p = this.piano;
      return {
        'Свет и тени': [
          hdr('Время суток'),
          { t: 'time', label: 'Стиль', hint: 'Пресеты PianoGlow: меняют настройки ниже' },
          hdr('Свет от нот'),
          rng('Фон. яркость', 'ambient', 0, 1.5, .01, 'Яркость ненажатых клавиш'),
          rng('Яркость света', 'intensity', 0, 2.5, .01),
          rng('Размер пятна', 'spread', .25, 2, .01),
          sel('Форма пятна', 'shape', [['round', 'Круг'], ['wide', 'Широкая'], ['fan', 'Веер']]),
          rng('Высота лампы', 'height', .25, 3, .01, 'Ниже — длиннее тени'),
          rng('Угол X', 'angle', -70, 70, 1),
          rng('Положение', 'position', .5, 1.5, .01, '1 — задний край клавиш, больше — за клавиатурой'),
          rng('Появление, с', 'attack', .005, .4, .005),
          rng('Затухание, мс', 'fade', 0, 1500, 10),
          hdr('Тени'),
          rng('Сила', 'shadows', 0, 1, .01),
          rng('Контраст', 'contrast', 0, 3, .01, 'Больше 1 — тень темнит и саму клавишу'),
          rng('Мягкость', 'softness', 0, 2.5, .01),
          rng('Изгиб', 'curve', -1, 1, .01),
          rng('Высота чёрных', 'blackRaise', 1, 12, .5, 'Выше чёрные клавиши — длиннее тени'),
          rng('Тень у основания', 'ao', 0, .9, .01)
        ],
        'Клавиши': [
          hdr('Клавиатура'),
          { t: 'range', label: 'Диапазон' },
          sel('Тема клавиш', 'theme', [[0, 'Классика'], [1, 'Слоновая кость'], [2, 'Мрамор'], [3, 'Перламутр'], [4, 'Дерево']]),
          rng('Стыки белых клавиш', 'seams', 0, 1, .01, '0 — стыков почти не видно, 1 — чёткие щели'),
          chk('Белые (нижние)', 'themeWhite'),
          chk('Чёрные (верхние)', 'themeBlack'),
          hdr('Нажатая клавиша'),
          sel('Подсветка', 'overlay', [[0, 'Ровная заливка'], [1, 'Океан (каустика)'], [2, 'Северное сияние'], [3, 'Лава'], [4, 'Огонь'], [5, 'Плазма'], [6, 'Жидкий металл'], [7, 'Туманность'], [9, 'Свет без заливки'], [8, 'Без заливки и света']]),
          rng('Свечение', 'keyGlow', 0, 1.5, .01),
          rng('Скорость узора', 'fxSpeed', .02, 1.5, .01, 'Как быстро движется узор в нажатых клавишах'),
          hdr('Физика нажатия'),
          rng('Глубина', 'pressDepth', 0, 1, .01),
          rng('Жёсткость', 'stiffness', 100, 3000, 10, 'Как быстро клавиша идёт вниз и назад'),
          rng('Демпфер', 'damping', 5, 120, 1, 'Меньше — заметнее подпрыгивает'),
          rng('Войлок', 'felt', 0, .8, .01, 'Отскок от дна при сильном ударе')
        ],
        'Сила': [
          hdr('Как сила нажатия влияет на свет'),
          { t: 'curve' },
          rng('Влияние на яркость', 'velBright', 0, 1, .01, '0 — все ноты одинаково яркие'),
          rng('Кривая', 'velGamma', .3, 3, .01, 'Больше 1 — тихие ноты заметно тусклее'),
          rng('Минимум яркости', 'velFloor', 0, 1, .01, 'Яркость самой тихой ноты'),
          rng('Размер от силы', 'velSize', 0, 1, .01, 'Громкая игра — шире пятно света')
        ],
        'Цвет': [
          hdr('Градиент по клавиатуре'),
          { t: 'palette', label: 'Палитра' },
          { t: 'colors', label: 'Свои цвета' }
        ],
        ...(this.o.neon ? { 'Неон': [
          hdr('Неоновая линия'),
          neonItem(sel('Стиль', 'style', [[-1, 'Выключена'], [0, 'Тонкая'], [1, 'Свечение'], [2, 'Дымка']])),
          neonItem(rng('Толщина ядра', 'core', .3, 3, .01)),
          neonItem(rng('Белизна ядра', 'white', 0, 1, .01)),
          neonItem(rng('Размер свечения', 'glow', .3, 3, .01)),
          neonItem(rng('Дымка', 'haze', 0, 2.5, .01, 'Для стиля «Дымка»')),
          neonItem(rng('Яркость', 'bright', .2, 2, .01)),
          neonItem(rng('Реакция на ноты', 'react', 0, 2.5, .01, 'Над звучащими нотами ярче и шире')),
          neonItem(rng('Свет на клавиши', 'spill', 0, 2.5, .01)),
          neonItem(rng('Высота зоны свечения', 'above', 40, 300, 5, 'Сколько места над клавишами под свечение, px'))
        ] } : {}),
        ...(this.o.beams ? { 'Лучи': [
          hdr('Длина луча от нажатия'),
          bmItem(rng('Длина', 'lenScale', .05, 1.5, .01, 'Насколько луч вырастает за время удержания клавиши')),
          bmItem(rng('Кривая', 'lenCurve', .5, 3, .01, '1 — ровно по времени; больше 1 — короткие ноты меньше, долгие растут быстрее')),
          bmItem(rng('Минимальная длина', 'minLenK', 0, 4, .01, 'В ширинах луча; 0 — даже самые короткие касания разной длины')),
          hdr('Полёт'),
          bmItem(rng('Скорость полёта, px/с', 'speed', 50, 1200, 10)),
          bmItem(rng('Ширина луча', 'width', .2, 1.2, .01)),
          bmItem(sel('Ноты подряд и соседние', 'join', [[1, 'Сливаются в одну форму'], [0, 'Раздельно, каждая со своим контуром']]))
        ] } : {}),
        ...(this.o.backdrop ? { 'Фон': [
          hdr('Живой фон'),
          bdItem(sel('Стиль', 'style', (root.GlowBackdrop ? GlowBackdrop.STYLES : ['Выключен']).map((n, i) => [i, n]))),
          bdItem(rng('Яркость', 'bright', 0, 2.5, .01)),
          bdItem(rng('Скорость', 'speed', 0, 3, .01)),
          bdItem(rng('Узор', 'detail', 0, 2, .01, 'Насыщенность облаков, полос и огней')),
          bdItem(rng('Реакция на ноты', 'react', 0, 2.5, .01, 'Подсветка над нотами и «дыхание» на ударах')),
          bdItem(rng('Виньетка', 'vignette', 0, 1, .01)),
          hdr('Цвет'),
          bdItem(sel('Цвета', 'colorMode', [[0, 'Как у неона'], [1, 'Свои']])),
          bdItem(col('Цвет 1', 'c1')), bdItem(col('Цвет 2', 'c2')), bdItem(col('Цвет 3', 'c3')),
          hdr('Производительность'),
          bdItem(rng('Качество', 'quality', .3, 1, .05, 'Ниже — быстрее на слабых видеокартах'))
        ] } : {}),
        ...(this.o.sparks ? { 'Искры и туман': [
          hdr('Количество каждого эффекта'),
          spItem(rng('Вспышка', 'flash', 0, 2, .01, '0 — выключить слой')),
          spItem(rng('Искры', 'sparks', 0, 4, .01)),
          spItem(rng('Пыль и угольки', 'embers', 0, 4, .01)),
          spItem(rng('Дым над нотами', 'fog', 0, 3, .01, 'Столб над зажатой нотой и свечение вокруг роя искр')),
          spItem(rng('Стелющаяся дымка', 'groundFog', 0, 3, .01, 'Полоса дымки на линии клавиш')),
          spItem(rng('Сияние (лучи)', 'rays', 0, 1.5, .01)),
          spItem(rng('Блёстки', 'glitter', 0, 4, .01)),
          spItem(rng('Завитки', 'wisps', 0, 6, .01)),
          spItem(rng('Кольцо удара', 'wave', 0, 3, .01)),
          hdr('Общее'),
          spItem(chk('Включены', 'on')),
          spItem(rng('Плотность', 'amount', 0, 3, .01, 'Множитель количества всех частиц')),
          spItem(rng('Высота полёта', 'height', .2, 2.5, .01)),
          spItem(rng('Отклонение от ноты, °', 'lean', 0, 70, 1, 'Частицы уходят вверх наискосок, а не вдоль самой клавиши')),
          spItem(sel('Сторона отклонения', 'leanSide', [[0, 'В обе стороны'], [-1, 'Влево'], [1, 'Вправо']])),
          spItem(rng('Где тают', 'fadeAt', .2, 1, .01, 'Доля высоты сцены, к которой всё плавно исчезает')),
          spItem(rng('Скорость эффектов', 'speed', .2, 2, .01, 'Меньше 1 — замедление')),
          spItem(rng('Ореол', 'glow', 0, 2, .01)),
          hdr('Цвет'),
          spItem(sel('Откуда цвет', 'colorMode', [[0, 'Цвет неона / ноты'], [1, 'Свой цвет']])),
          spItem(col('Свой цвет', 'color', 'Работает при «Свой цвет»')),
          spItem(rng('Сдвиг оттенка, °', 'hue', -180, 180, 1, 'Например, неон синий, а искры уходят в голубой или фиолетовый')),
          spItem(rng('Белизна горячих', 'hot', 0, 1, .01, 'Насколько свежие искры уходят в белый')),
          spItem(rng('Разброс оттенка', 'variety', 0, 1, .01, 'Каждый удар чуть другого оттенка и формы')),
          hdr('Вспышка удара'),
          spItem(rng('Яркость', 'flash', 0, 2, 0.01)),
          spItem(rng('Размер', 'flashSize', .2, 3, .01)),
          spItem(rng('Блик вдоль линии', 'flashLine', 0, 1.5, .01)),
          spItem(rng('Световой столб', 'column', 0, 1, .01)),
          spItem(rng('Высота столба', 'columnH', 0.2, 3, 0.01)),
          hdr('Искры'),
          spItem(rng('Количество', 'sparks', 0, 4, 0.01)),
          spItem(rng('Поток при удержании', 'held', 0, 3, .01, 'Множитель для всех слоёв, пока клавиша зажата')),
          spItem(rng('Скорость', 'sparkSpeed', .1, 3, .01)),
          spItem(rng('Ширина веера, °', 'spread', 0, 80, 1)),
          spItem(rng('Время жизни, с', 'sparkLife', .2, 3, .01)),
          spItem(rng('Длина штриха', 'sparkLen', 0, 3, .01)),
          spItem(rng('Толщина', 'sparkSize', .4, 4, .01)),
          spItem(rng('Плавность вылета, с', 'sparkEase', 0, 0.6, 0.01, 'Искра разгоняется из точки, а не стартует резко')),
          spItem(rng('Длина хвоста', 'sparkTail', 0.2, 3, 0.01, 'Максимальная длина мягкого хвоста')),
          spItem(rng('Яркость', 'sparkBright', 0, 2, .01)),
          spItem(rng('Где тают (0 — как в общих)', 'sparkFade', 0, 1, .01, 'Доля высоты сцены, где искры исчезают')),
          spItem(rng('Турбулентность', 'turb', 0, 4, .01)),
          spItem(rng('Сопротивление воздуха', 'drag', 0, 4, .01)),
          spItem(rng('Всплытие', 'rise', 0, 3, .01, 'Тянет искры вверх, пока они тают')),
          hdr('Пыль и туман'),
          spItem(rng('Пыль и угольки', 'embers', 0, 4, 0.01)),
          spItem(rng('Размер пылинок', 'emberSize', .3, 4, .01)),
          spItem(rng('Скорость пыли', 'emberSpeed', .1, 4, .01)),
          spItem(rng('Время жизни пыли', 'emberLife', .2, 4, .01)),
          spItem(rng('Яркость пыли', 'emberBright', 0, 2, .01)),
          spItem(rng('Где тает пыль (0 — как в общих)', 'emberFade', 0, 1, .01)),
          spItem(rng('Дым над нотами', 'fog', 0, 3, 0.01, 'Столб над зажатой нотой и свечение вокруг роя искр')),
          spItem(rng('Ширина дыма', 'fogSize', .3, 3, .01)),
          spItem(rng('Яркость дыма', 'fogBright', 0, 2, 0.01)),
          spItem(rng('Подъём дыма', 'fogRise', 0, 3, .01)),
          spItem(rng('Время жизни дыма', 'fogLife', .2, 3, .01)),
          spItem(rng('Завихрения', 'fogTurb', 0, 3, .01)),
          spItem(rng('Языки', 'fogStreak', 0, 1.5, .01, 'Насколько дым вытянут в языки, как над пламенем свечи')),
          spItem(rng('Стелющаяся дымка', 'groundFog', 0, 3, 0.01, 'Полоса дымки на линии клавиш')),
          spItem(rng('Высота дымки', 'fogBand', .3, 3, .01)),
          hdr('Сияние (лучи частиц)'),
          spItem(rng('Яркость сияния', 'rays', 0, 1.5, 0.01, 'Свет частиц размазывается полосами, как северное сияние')),
          spItem(sel('Детализация', 'rayRes', [[4, 'Низкая'], [3, 'Средняя'], [2, 'Высокая'], [1, 'Максимум (тяжело)']], 'Чем выше, тем мельче текстура и меньше «пикселей»')),
          spItem(rng('Размер точек', 'rayDot', .3, 3, .01)),
          spItem(rng('Длина полос', 'rayLen', 0, 3, .01)),
          spItem(rng('Угол, °', 'rayAngle', -90, 90, 1, '0 — прямо вверх, минус — влево')),
          spItem(rng('Разброс, °', 'raySpread', 0, 180, 1, 'Насколько полосы колышутся, как занавеси')),
          spItem(rng('Как долго тает', 'rayLinger', 0, 2, .01)),
          hdr('Блёстки: вид'),
          spItem(rng('Количество', 'glitter', 0, 4, 0.01)),
          spItem(sel('Вид', 'glStyle', [[0, 'Мягкие блики'], [1, 'Звёздочки'], [2, 'Кристаллы'], [3, 'Смесь']])),
          spItem(rng('Размер', 'glSize', .2, 4, .01)),
          spItem(rng('Разброс размера', 'glSizeVar', 0, 1.5, .01)),
          spItem(rng('Мягкость края', 'glSoft', 0, 1, .01, 'Для мягких бликов: от чёткой точки до пуха')),
          spItem(rng('Свечение вокруг', 'glGlow', 0, 2, .01)),
          spItem(rng('Белизна центра', 'glWhite', 0, 1, .01)),
          spItem(rng('Яркость блёсток', 'glBright', 0, 2, .01)),
          spItem(rng('Где тают (0 — как в общих)', 'glFade', 0, 1, .01, 'Доля высоты сцены, где блёстки исчезают')),
          spItem(rng('Мерцание', 'glTwinkle', 0, 1.5, .01)),
          hdr('Блёстки: движение'),
          spItem(rng('Скорость вылета', 'glSpeed', .1, 3, .01)),
          spItem(rng('Ширина веера, °', 'glSpread', 0, 90, 1)),
          spItem(rng('Время жизни, с', 'glLife', .3, 5, .01)),
          spItem(rng('Всплытие', 'glRise', 0, 4, .01)),
          spItem(rng('Сопротивление воздуха', 'glDrag', 0, 4, .01)),
          spItem(rng('Завихрение', 'swirl', 0, 3, .01)),
          spItem(rng('Ветер (сдувание)', 'wind', 0, 4, .01, 'После вылета блёстки подхватывает ветер, они улетают вбок и тают')),
          spItem(rng('Направление ветра, °', 'windDir', -90, 90, 1, '0 — вверх, плюс — вправо, минус — влево')),
          spItem(rng('Порывистость', 'windGust', 0, 1.5, .01)),
          spItem(rng('Когда подхватывает', 'windStart', 0, .8, .01, 'Доля жизни блёстки, после которой начинает дуть ветер')),
          hdr('Завитки'),
          spItem(rng('Количество', 'wisps', 0, 6, 0.01)),
          spItem(rng('Длина хвоста', 'wispLen', 4, 80, 1)),
          spItem(rng('Скорость', 'wispSpeed', .05, 2, .01)),
          spItem(rng('Время жизни', 'wispLife', .2, 3, .01)),
          spItem(rng('Макс. высота', 'wispReach', .05, 1, .01, 'Доля высоты сцены, выше которой завиток не уходит')),
          spItem(rng('Извилистость', 'wispCurl', 0, 3, .01)),
          spItem(rng('Толщина', 'wispWidth', .3, 3, .01)),
          spItem(rng('Яркость завитков', 'wispBright', 0, 2, .01)),
          hdr('Кольцо удара'),
          spItem(rng('Количество (0 — выкл.)', 'wave', 0, 3, 0.01)),
          spItem(rng('Размер кольца', 'waveSize', 0.2, 3, 0.01)),
          spItem(rng('Порог кольца (сила)', 'waveAt', 1, 127, 1)),
          spItem(rng('Время кольца', 'waveLife', .2, 3, .01)),
          hdr('Сила нажатия'),
          spItem(rng('Влияние силы', 'vel', 0, 1, .01, 'Сильнее удар — больше частиц, выше полёт, крупнее вспышка, белее')),
          spItem(rng('Кривая', 'velCurve', .3, 3, .01, 'Больше 1 — тихие ноты заметно слабее'))
        ] } : {})
      };
    }
    _build() {
      if (!document.getElementById('gps-style')) { const st = document.createElement('style'); st.id = 'gps-style'; st.textContent = CSS; document.head.appendChild(st); }
      const el = this.el = document.createElement('aside');
      el.className = 'gps' + (this.o.container ? '' : ' gps-float');
      el.innerHTML = '<div class="gps-top"><b>Пианино · настройки</b><button class="gps-x">×</button></div><div class="gps-tabs"></div><div class="gps-body"></div>' +
        '<div class="gps-btns"><button data-a="reset">Сбросить</button><button data-a="copy">Скопировать настройки</button></div>';
      (this.o.container || document.body).appendChild(el);
      el.querySelector('.gps-x').onclick = () => this.hide();
      el.querySelector('[data-a=reset]').onclick = () => this.reset();
      el.querySelector('[data-a=copy]').onclick = async e => {
        const txt = JSON.stringify(this.get(), null, 2), b = e.currentTarget;
        try { await navigator.clipboard.writeText(txt); b.textContent = 'Скопировано ✓'; } catch (er) { prompt('Настройки:', txt); }
        setTimeout(() => b.textContent = 'Скопировать настройки', 1500);
      };
      if (!this.o.container) {
        const ob = this.openBtn = document.createElement('button'); ob.className = 'gps-open'; ob.textContent = 'Настройки пианино';
        ob.onclick = () => this.show(); document.body.appendChild(ob);
      }
      if (this.o.hotkey) { this._key = e => { if (e.key === this.o.hotkey) this.toggle(); }; root.addEventListener('keydown', this._key); }
      this._render();
      this.o.open ? this.show() : this.hide();
      if (!this.o.container) this._fitStart();
    }
    // плавающая панель не заходит на пианино: заканчивается над ним, и клавиши под ней остаются доступны мыши
    _fit() {
      const r = this.piano.el.getBoundingClientRect(), h = root.innerHeight;
      const over = r.top < h && r.bottom > 0 && r.top > h * .3;      // пианино внизу окна
      this.el.style.bottom = (over ? Math.max(12, h - r.top + 12) : 12) + 'px';
    }
    _fitStart() {
      this._fit();
      this._onFit = () => this._fit();
      root.addEventListener('resize', this._onFit);
      if (root.ResizeObserver) { this._fitRO = new ResizeObserver(this._onFit); this._fitRO.observe(this.piano.el); }
    }
    _accent() {
      const c = this.o.accent || (this.piano.o.palette && this.piano.o.palette[0]);
      if (c) this.el.style.setProperty('--gps-c', Array.isArray(c) ? `rgb(${c.map(v => v * 255 | 0)})` : c);
    }
    _render() {
      this._accent();
      const tabs = this._tabs(), tabsEl = this.el.querySelector('.gps-tabs'), body = this.el.querySelector('.gps-body');
      tabsEl.innerHTML = '';
      for (const name of Object.keys(tabs)) {
        const b = document.createElement('button'); b.textContent = name; if (name === this.tab) b.className = 'on';
        b.onclick = () => { this.tab = name; this._render(); }; tabsEl.appendChild(b);
      }
      body.innerHTML = ''; this.curve = null;
      this._renderItems(body, tabs[this.tab]);
    }
    // перерисовка после сброса или смены пресета: страница может подставить свою (rerender в опциях)
    _rerender() { this.o.rerender ? this.o.rerender() : this._render(); }
    // отрисовать любой набор пунктов (например, одну группу вкладки) в чужой контейнер
    renderInto(body, list) { this._renderItems(body, list); }
    // пункты вкладки, сгруппированные по заголовкам: { 'Заголовок': [пункты] }
    groups(tab) { const out = {}; let cur = null; for (const it of (this._tabs()[tab] || [])) { if (it.t === 'h') { cur = it.label; out[cur] = []; } else if (cur) out[cur].push(it); } return out; }
    _renderItems(body, list) {
      const o = this.piano.o;
      const row = (label, cls) => { const r = document.createElement('div'); r.className = 'gps-row' + (cls ? ' ' + cls : ''); const s = document.createElement('span'); s.textContent = label; r.appendChild(s); body.appendChild(r); return r; };
      const select = (r, opts, value, onchange) => { const s = document.createElement('select'); opts.forEach(([v, n]) => s.add(new Option(n, v))); s.value = String(value); s.onchange = () => onchange(s.value); r.appendChild(s); };
      // сброс к значению по умолчанию: ползунок — двойным щелчком, остальное — кнопкой ↺ у названия
      const D = this.defaults, dflt = it => { const g = it.neon ? D.neon : it.sp ? D.sparks : it.bm ? D.beams : it.bd ? D.backdrop : D; return g ? g[it.key] : undefined; };
      const clone = v => v === undefined ? v : JSON.parse(JSON.stringify(v));
      const resetBtn = (r, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = '↺'; b.className = 'gps-rst';
        b.onclick = e => { e.preventDefault(); fn(); this._rerender(); this._changed(); }; r.firstChild.appendChild(b); };
      for (const it of list) {
        if (it.t === 'h') { const h = document.createElement('h4'); h.textContent = it.label; body.appendChild(h); continue; }
        const target = it.neon ? this.o.neon : it.sp ? this.o.sparks : it.bm ? this.o.beams : it.bd ? this.o.backdrop : this.piano, to = target && target.o;   // что настраиваем: пианино, неон или искры
        if (it.t === 'rng') {
          const r = row(it.label), dec = it.step >= 1 ? 0 : it.step < .01 ? 3 : 2;
          const inp = Object.assign(document.createElement('input'), { type: 'range', min: it.min, max: it.max, step: it.step, value: to[it.key] });
          const out = document.createElement('output'); out.value = (+to[it.key]).toFixed(dec);
          inp.dataset.k = it.key; inp.oninput = () => { target.set({ [it.key]: +inp.value }); out.value = (+inp.value).toFixed(dec); body.querySelectorAll('input[data-k="' + it.key + '"]').forEach(o2 => { if (o2 !== inp) { o2.value = inp.value; o2.nextSibling.value = out.value; } }); this._changed(); };
          r.append(inp, out);
          inp.title = 'Двойной щелчок — сбросить';
          inp.ondblclick = () => { const d = dflt(it); if (d === undefined) return; target.set({ [it.key]: d }); this._rerender(); this._changed(); };
        } else if (it.t === 'sel') {
          const r = row(it.label, 'sel');
          select(r, it.opts, to[it.key], v => { target.set({ [it.key]: typeof to[it.key] === 'number' ? +v : v }); this._changed(); });
          if (dflt(it) !== undefined) resetBtn(r, () => target.set({ [it.key]: dflt(it) }));
        } else if (it.t === 'chk') {
          const r = row(it.label, 'sel'), inp = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !!to[it.key] });
          inp.style.cssText = 'justify-self:start;width:18px;height:18px;accent-color:var(--gps-c)';
          inp.onchange = () => { target.set({ [it.key]: inp.checked }); this._changed(); };
          r.appendChild(inp);
          if (dflt(it) !== undefined) resetBtn(r, () => target.set({ [it.key]: dflt(it) }));
        } else if (it.t === 'col') {
          const r = row(it.label, 'sel'), inp = Object.assign(document.createElement('input'), { type: 'color', value: to[it.key] || '#ffffff' });
          inp.style.cssText = 'justify-self:start;width:44px;height:24px;border:0;padding:0;background:none';
          inp.oninput = () => { target.set({ [it.key]: inp.value }); this._changed(); };
          r.appendChild(inp);
          if (dflt(it) !== undefined) resetBtn(r, () => target.set({ [it.key]: dflt(it) }));
        } else if (it.t === 'ab') {
          const r = row('Сравнение', 'sel'), bar = document.createElement('div'); bar.style.cssText = 'display:flex;gap:6px';
          const mk = (n, f) => { const b = document.createElement('button'); b.textContent = n; b.style.cssText = 'flex:1;padding:5px;cursor:pointer'; b.onclick = f; bar.appendChild(b); return b; };
          const sw = mk(this._snap ? 'Сейчас ⇄ снимок' : 'Сначала снимок', () => {
            if (!this._snap) return; const cur = this.get().sparks; this.o.sparks.set(this._snap); this._snap = cur; this._rerender(); this._changed(); });
          mk('Снимок', () => { this._snap = this.get().sparks; sw.textContent = 'Сейчас ⇄ снимок'; });
          r.appendChild(bar);
          const h = document.createElement('div'); h.className = 'gps-hint'; h.textContent = 'Снимок запоминает все значения слоёв; кнопка переключает между ним и текущими'; body.appendChild(h);
        } else if (it.t === 'time') {
          const r = row(it.label, 'sel');
          select(r, Object.keys(TIME).map(k => [k, TIME[k]]), this.time, v => { this.time = v; this.piano.setPreset(v); this._rerender(); this._changed(); });
          resetBtn(r, () => { this.time = 'default'; this.piano.setPreset('default'); });
        } else if (it.t === 'range') {
          const cur = Object.keys(RANGES).find(k => RANGES[k].join() === o.range.join()) || '';
          const r = row(it.label, 'sel');
          select(r, Object.keys(RANGES).map(k => [k, k]).concat(cur ? [] : [['', 'Свой: ' + o.range.join('–')]]), cur, v => { if (v) { this.piano.set({ range: RANGES[v] }); this._changed(); } });
          resetBtn(r, () => this.piano.set({ range: clone(D.range) }));
        } else if (it.t === 'palette') {
          const cur = Object.keys(PALETTES).find(k => PALETTES[k].join() === o.palette.join()) || '';
          const r = row(it.label, 'sel');
          select(r, Object.keys(PALETTES).map(k => [k, k]).concat([['', 'Свои цвета']]), cur, v => { if (v) { this.piano.set({ palette: PALETTES[v].slice() }); this._rerender(); this._changed(); } });
          resetBtn(r, () => this.piano.set({ palette: clone(D.palette) }));
        } else if (it.t === 'colors') {
          const r = row(it.label, 'colors'), pal = o.palette.slice();
          while (pal.length < 4) pal.push(pal[pal.length - 1]);
          pal.slice(0, 4).forEach((c, i) => {
            const inp = Object.assign(document.createElement('input'), { type: 'color', value: typeof c === 'string' ? c : '#ffffff' });
            inp.oninput = () => { pal[i] = inp.value; this.piano.set({ palette: pal.slice(0, 4) }); this._accent(); this._changed(); };
            r.appendChild(inp);
          });
          resetBtn(r, () => this.piano.set({ palette: clone(D.palette) }));
        } else if (it.t === 'curve') {
          this.curve = document.createElement('canvas'); body.appendChild(this.curve);
          const hn = document.createElement('div'); hn.className = 'gps-hint'; hn.style.marginLeft = '0'; hn.textContent = 'Слева тихие ноты, справа громкие; высота — яркость света'; body.appendChild(hn);
          requestAnimationFrame(() => this._paintCurve());
        }
        if (it.hint) { const last = body.lastElementChild; if (last && last.classList.contains('gps-row')) last.title = it.hint;   // подсказка ещё и при наведении на строку
          const h = document.createElement('div'); h.className = 'gps-hint'; h.textContent = it.hint; body.appendChild(h); }
      }
    }
    _paintCurve() {
      const c = this.curve; if (!c || !c.isConnected) return;
      const o = this.piano.o, r = c.getBoundingClientRect(), d = Math.min(2, root.devicePixelRatio || 1);
      c.width = r.width * d; c.height = r.height * d;
      const g = c.getContext('2d'), W = c.width, H = c.height, pad = 6 * d;
      g.clearRect(0, 0, W, H); g.strokeStyle = 'rgba(255,255,255,.08)'; g.lineWidth = d;
      for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(W * i / 4, 0); g.lineTo(W * i / 4, H); g.stroke(); }
      const grad = g.createLinearGradient(0, 0, W, 0); grad.addColorStop(0, 'rgba(255,255,255,.25)'); grad.addColorStop(1, getComputedStyle(this.el).getPropertyValue('--gps-c').trim() || '#12d8ff');
      g.strokeStyle = grad; g.lineWidth = 2.5 * d; g.beginPath();
      for (let v = 1; v <= 127; v++) {              // та же формула, что в GlowPiano
        const x = Math.pow(v / 127, o.velGamma), b = (1 - o.velBright) + o.velBright * (o.velFloor + (1 - o.velFloor) * x);
        const px = (v - 1) / 126 * W, py = H - pad - b * (H - pad * 2);
        v === 1 ? g.moveTo(px, py) : g.lineTo(px, py);
      }
      g.stroke();
    }
    _changed() {
      this._paintCurve();
      if (this.o.storageKey) { try { localStorage.setItem(this.o.storageKey, JSON.stringify(this.get())); } catch (e) {} }
      this.o.onChange && this.o.onChange(this.get());
    }
  }

  GlowPianoSettings.PALETTES = PALETTES;
  GlowPianoSettings.RANGES = RANGES;
  root.GlowPianoSettings = GlowPianoSettings;
  if (typeof module !== 'undefined' && module.exports) module.exports = GlowPianoSettings;
})(typeof window !== 'undefined' ? window : globalThis);
