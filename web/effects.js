/* effects.js — эффекты PianoStellar поверх и вокруг клавиш, по одному блоку на модуль (порядок подключения прежний):
   GlowPianoNeon — неоновая линия, GlowBeams — лучи нот, GlowSparks — искры, пыль и туман, GlowBackdrop — живой фон.
   Пианино о них ничего не знает; подключается после piano.js. */

/* ═════════════════════════════ GlowPianoNeon ═════════════════════════════ */
/* glow-piano-neon.js — неоновая линия для GlowPiano. Отдельный файл: пианино о ней ничего не знает.
   Линия рисуется на своём прозрачном холсте поверх верхнего края клавиатуры и берёт у пианино только
   то, какие ноты звучат, с какой силой и какого они цвета. Над звучащими нотами линия ярче и шире,
   в момент удара вспыхивает, её свет стекает на верх клавиш.

   Подключение (после glow-piano.js):
     const neon = new GlowPianoNeon(piano);                       // стиль «свечение»
     const neon = new GlowPianoNeon(piano, { style: 2, haze: 1.4 }); // с дымкой
     neon.set({ bright: 1.3 });
     neon.destroy();

   Холст выходит за верх контейнера пианино на `above` пикселей — у контейнера не должно быть overflow: hidden.
*/
(function (root) {
  'use strict';

  const DEFAULTS = {
    style: 1,          // 0 — тонкая, 1 — свечение, 2 — дымка
    core: 1,           // толщина яркого ядра
    white: .62,        // насколько ядро уходит в белый
    glow: 1,           // размер свечения
    haze: 1,           // сила дымки (для стиля 2)
    bright: 1,         // общая яркость
    react: 1,          // насколько линия реагирует на ноты
    spill: 1,          // свет линии на верхний край клавиш
    above: 140,        // px над клавишами под свечение и дымку
    below: 60,         // px на клавишах под отсвет
    palette: null,     // свои цвета линии ['#hex', …]; null — как у пианино
    zIndex: 2,
    maxDpr: 2
  };

  const VS = `
attribute vec2 aC;
uniform vec4 uRect;
uniform vec3 uView;      // ширина, высота холста, сколько пикселей холста ниже линии
varying vec2 vPos;
void main(){
  vec2 p = mix(uRect.xz, uRect.yw, aC*.5 + .5);
  vPos = p;
  gl_Position = vec4(p.x/uView.x*2. - 1., (p.y + uView.z)/uView.y*2. - 1., 0., 1.);
}`;

  const FS = `
precision highp float;
varying vec2 vPos;
uniform vec3 uView;
uniform float uTime, uWW;
uniform vec3 uPal[4]; uniform int uPalN;
uniform vec4 uL[16];      // x, сила, вспышка удара, —
uniform int uLN;
uniform float uStyle, uCore, uGlowSize, uHazeAmt, uWhite, uBright, uReact, uSpill;
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f);
  return mix(mix(h21(i), h21(i + vec2(1., 0.)), f.x), mix(h21(i + vec2(0., 1.)), h21(i + vec2(1., 1.)), f.x), f.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++){ s += a*vn(p); p = p*2.03 + 17.1; a *= .5; } return s/.9375; }
vec3 palAt(float x){
  float p = clamp(x, 0., 1.)*float(uPalN - 1); vec3 c = uPal[0];
  for (int j = 0; j < 3; j++){ if (j >= uPalN - 1) break; c = mix(c, uPal[j + 1], clamp(p - float(j), 0., 1.)); }
  return c;
}
// карта света нот вдоль линии: сумма гауссиан, сжатая, чтобы аккорд не пересвечивал
float lightMap(float x){
  float L = 0., s = uWW*1.6;
  for (int i = 0; i < 16; i++){ if (i >= uLN) break; float d = x - uL[i].x; L += uL[i].y*(1. + 1.4*uL[i].z)*exp(-d*d/(2.*s*s)); }
  return L/(1. + L*.6);
}
void main(){
  float x = vPos.x, y = vPos.y, t = uTime;
  float lm = lightMap(x), L = lm*uReact;
  vec3 col = palAt(x/uView.x);
  float d = abs(y);
  float sig = (.7 + .35*uStyle)*uCore*(1. + L*.7);
  float core = exp(-d*d/(2.*sig*sig));
  float gs = (2.2 + 3.2*min(uStyle, 1.))*uGlowSize*(1. + L*.9);
  float glow = exp(-d/gs)*.6 + exp(-d/(gs*3.4))*.22;
  float haze = 0.;
  if (uStyle > 1.5){
    float n = fbm(vec2(x*.011 - t*.35, y*.05 + t*.6));
    float n2 = fbm(vec2(x*.022 + t*.2, y*.085 - t*.9) + n*1.7);
    haze = smoothstep(.38, .95, n2)*exp(-abs(y)/(16. + L*16.))*.7*uHazeAmt*(1. + L*1.3);
  }
  float below = y < 0. ? exp(y/7.) : 1.;
  vec3 c = col*(glow*(.45 + .35*uStyle) + haze)*below + mix(col, vec3(1.), uWhite)*core*1.7;
  c *= (.72 + L*.7)*uBright;
  // свет линии стекает на верхний край клавиш (сильнее над звучащими нотами)
  if (y < 0.){
    float yd = -y, edge = 1. - smoothstep(.15, .95, yd/uView.z);     // к нижней границе холста отсвет плавно сходит на нет, без шва
    c += col*(exp(-yd/(6. + lm*8.))*(.12 + lm*.45) + exp(-yd/(26. + lm*22.))*lm*.12)*uSpill*edge;
  }
  // к верхнему краю холста свечение плавно сходит на нет — без резкого обреза при большом размере свечения
  if (y > 0.){ float ab = uView.y - uView.z; c *= 1. - smoothstep(ab*.45, ab*.98, y); }
  c = min(c, vec3(1.));
  // премультиплицированный вывод: на прозрачном фоне свет складывается с тем, что под ним
  gl_FragColor = vec4(c, max(c.r, max(c.g, c.b)));
}`;

  const hex = h => { if (Array.isArray(h)) return h; const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };

  class GlowPianoNeon {
    constructor(piano, opts = {}) {
      this.piano = piano; piano.neon = this;      // пианино берёт цвета у неона, если у него своя палитра
      this.o = Object.assign({}, DEFAULTS, opts);
      const c = this.canvas = document.createElement('canvas');
      c.style.cssText = `position:absolute;left:0;width:100%;pointer-events:none;z-index:${this.o.zIndex}`;
      piano.el.appendChild(c);
      const gl = this.gl = c.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false });
      if (!gl) throw new Error('GlowPianoNeon: WebGL недоступен');
      // программа собирается в фоне (KHR_parallel_shader_compile): статус спрашиваем, только когда сборка закончилась — без остановки страницы
      const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
      const p = this.prog = gl.createProgram(), vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, FS);
      gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
      const par = gl.getExtension('KHR_parallel_shader_compile');
      this._ready = () => {
        if (this.U) return true;
        if (this._failed || (par && !gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR))) return false;
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { this._failed = true; console.error('GlowPianoNeon: шейдер не собрался:', gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(p)); return false; }
        gl.useProgram(p);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(p, 'aC'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        const U = {};
        ['uRect', 'uView', 'uTime', 'uWW', 'uPal', 'uPalN', 'uL', 'uLN', 'uStyle', 'uCore', 'uGlowSize', 'uHazeAmt', 'uWhite', 'uBright', 'uReact', 'uSpill']
          .forEach(n => U[n] = gl.getUniformLocation(p, n));
        gl.deleteShader(vs); gl.deleteShader(fs);
        this.U = U; return true;
      };
      this.Lf = new Float32Array(64); this.pf = new Float32Array(12);
      this._frame = this._frame.bind(this);
      this._raf = requestAnimationFrame(this._frame);
    }
    set(opts) { Object.assign(this.o, opts); return this; }
    destroy() { cancelAnimationFrame(this._raf); this.canvas.remove(); const e = this.gl.getExtension('WEBGL_lose_context'); e && e.loseContext(); }

    _frame() {
      this._raf = requestAnimationFrame(this._frame);
      const P = this.piano, o = this.o, gl = this.gl, c = this.canvas;
      if (!P.keys || !this._ready()) return;
      // размер и положение холста: полоса вокруг верхнего края клавиатуры; большое свечение получает больше места
      const w = P.w, above = Math.max(o.above, Math.round(120 * o.glow * (1 + .5 * o.react))), below = Math.min(o.below, P.kh), H = above + below;
      const dpr = Math.min(o.maxDpr, root.devicePixelRatio || 1), cw = Math.round(w * dpr), ch = Math.round(H * dpr);
      const top = (P.h - P.kh) - above;
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
      if (this._top !== top || this._H !== H) { c.style.top = top + 'px'; c.style.height = H + 'px'; this._top = top; this._H = H; }
      // свет нот: те же ноты, сила и вспышка удара, что у пианино
      this.Lf.fill(0);
      const L = P.lights || [];
      for (let i = 0; i < L.length; i++) {
        const m = L[i], e = P.energy[m], vb = P._velBright ? P._velBright(P.velo[m] || 100) : 1, ee = e * e * (3 - 2 * e) * vb;
        const hit = P.held[m] ? Math.exp(-(P.time - P.tOn[m]) * 7) * vb : 0;
        this.Lf[i * 4] = P.keys[m].cx; this.Lf[i * 4 + 1] = ee; this.Lf[i * 4 + 2] = hit;
      }
      const src = o.palette || P.o.palette, pk = src.join();               // палитра переводится в числа только когда меняется
      if (this._pk !== pk) { this._pk = pk; this._pal = src.map(hex); }
      const pal = this._pal, n = Math.min(4, pal.length);
      this.pf.fill(0); for (let j = 0; j < n; j++) this.pf.set(pal[j], j * 3);
      const U = this.U;
      gl.viewport(0, 0, cw, ch); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      if (o.style < 0) return;
      gl.uniform4f(U.uRect, 0, w, -below, above); gl.uniform3f(U.uView, w, H, below);
      gl.uniform1f(U.uTime, P.time); gl.uniform1f(U.uWW, P.ww);
      gl.uniform3fv(U.uPal, this.pf); gl.uniform1i(U.uPalN, n);
      gl.uniform4fv(U.uL, this.Lf); gl.uniform1i(U.uLN, Math.min(16, L.length));
      gl.uniform1f(U.uStyle, o.style); gl.uniform1f(U.uCore, o.core); gl.uniform1f(U.uGlowSize, o.glow); gl.uniform1f(U.uHazeAmt, o.haze);
      gl.uniform1f(U.uWhite, o.white); gl.uniform1f(U.uBright, o.bright); gl.uniform1f(U.uReact, o.react); gl.uniform1f(U.uSpill, o.spill);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  GlowPianoNeon.DEFAULTS = DEFAULTS;
  root.GlowPianoNeon = GlowPianoNeon;
  if (typeof module !== 'undefined' && module.exports) module.exports = GlowPianoNeon;
})(typeof window !== 'undefined' ? window : globalThis);

/* ═════════════════════════════ GlowBeams ═════════════════════════════ */
/* glow-beams.js — лучи нот для GlowPiano. Отдельный файл: пианино о нём ничего не знает.

   Рендер устроен как в профессиональных визуализаторах (WebGL2, HDR):
     1. Сцена считается в линейном цвете с запасом яркости (half float): неоновая кромка луча, узор внутри,
        хвост из тонких линий, раскалённое основание, корона и блик, частицы и ленты — всё в одном буфере.
     2. Настоящее свечение (bloom): цепочка уменьшенных копий с фильтром из 13 точек и мягким
        «шатровым» апсемплингом. Светится только то, что действительно яркое, и ровно настолько, насколько ярко.
     3. Тональный перевод ACES и гамма: перегретое уходит в белый, как у неона; микро‑дизеринг убирает ступени.

   Пока клавиша зажата, низ луча спрятан под линией клавиш, а верх растёт вверх; после отпускания низ
   отрывается, и луч улетает. Цвет луча — цвет ноты (палитра пианино или неона).

   Подключение (после glow-piano.js):
     const beams = new GlowBeams(piano, { style: 2 });
     beams.set({ style: 15, sparks: 4, fx: 'embers+wisps+swirl' });
     beams.setPedal(true);               // с педалью хвост дольше
   Лучи сами следят за piano.noteOn / noteOff. Холст выходит вверх за контейнер пианино —
   у контейнера не должно быть overflow: hidden.
*/
(function (root) {
  'use strict';

  const STYLES = ['Простой', 'Свечение', 'Океан', 'Стекло', 'Кванты', 'Облака', 'Самоцвет', 'Пламя', 'Сияние', 'Металл', 'Шёлк', 'Звёздная пыль', 'Лава', 'Плазма', 'Туманность', 'Визуализатор', 'Контур'];
  const GLASS = 16;   // «Контур» — полые стеклянные ноты как в видео Clavier: в шейдере это outline 2 поверх простого стиля
  // какой стиль луча соответствует подсветке нажатой клавиши (piano.o.overlay): 0 заливка, 1 океан, 2 сияние, 3 лава, 4 огонь, 5 плазма, 6 металл, 7 туманность
  const FOLLOW = { 0: 0, 1: 2, 2: 8, 3: 12, 4: 7, 5: 13, 6: 9, 7: 14, 8: 2, 9: 2 };
  const SPARKS = ['Нет', 'Корона', 'Блик', 'Кольца', 'Корона + блик', 'Вспышка и блёстки'];
  const DEFAULTS = {
    style: 2,          // 0 простой, 1 свечение, 2 океан, 3 стекло, 4 кванты, 5 облака, 6 самоцвет, 7 пламя, 8 сияние, 9 металл, 10 шёлк, 11 звёздная пыль, 12 лава, 13 плазма, 14 туманность, 15 визуализатор, 16 контур (полые стеклянные ноты); -1 — выключены, -2 — как подсветка клавиш
    outline: 1,        // 1 — стеклянная трубка: тёмное тело, яркая кромка, узор светлыми жилками (как в PianoGlow); 0 — сплошное светящееся тело; 2 — только светящийся контур
    rim: 1,            // яркость неоновой кромки
    halo: 1,           // сила свечения (bloom); 0 — без свечения
    glow: 1,           // радиус свечения
    shine: 0,          // стеклянный блик и горячее ядро по оси
    sparks: 4,         // у основания зажатой ноты: 0 нет, 1 корона, 2 блик, 3 кольца, 4 корона + блик, 5 вспышка и блёстки (раскалённый шар с тонкими лучами в момент удара и фонтан блёсток)
    head: 1,           // раскалённое пятно у основания
    lake: 1,           // озеро света на линии клавиш
    trailGlow: 1,      // хвост за отпущенной нотой (тонкие линии по краям луча)
    trail: .25,        // с — хвост без педали
    trailPedal: .6,    // с — хвост с педалью
    fx: 'none',        // украшения: none, particles, embers, wisps, notes, petals, swirl, lightning, plexus; несколько — через «+»
    fxAmount: 1,       // сколько частиц
    speed: 300,        // px/с — скорость полёта
    lenCurve: 1,       // кривая длины: 1 — прямо пропорционально удержанию; больше 1 — короткие ноты меньше, длинные растут быстрее
    blackW: null,      // ширина луча чёрной клавиши в долях белой (null — по своей клавише, уже белой; 1 — как у белой, как в видео Clavier)
    minLenK: 0,        // минимальная длина луча в ширинах луча (0 — без минимума; жёсткий минимум — 50 мс нажатия, см. _frame)
    riseTime: 0,       // с — разгон: пока зажата, нота растёт с обычной скоростью; после отпускания всё быстрее летит вверх, до верха — примерно за это время (0 — равномерно)
    lenScale: .25,     // длина луча от длительности нажатия: пока клавиша зажата, луч растёт медленнее скорости полёта (1 — как раньше)
    colorBy: 'note',   // цвет лучей: 'note' — цвет ноты; 'height' — градиент по высоте экрана (hgrad: низ, середина, верх)
    hgrad: ['#2be37a', '#ffe14d', '#ff8c1a'],
    hgradSpan: .85,    // на какой доле высоты зоны лучей цвет доходит до верхнего
    width: .62,        // ширина луча относительно клавиши: .62 — отдельные тонкие трубки с зазором, как в PianoGlow; 1.02 — во всю клавишу, соседние сливаются в одну форму
    merge: 1,          // насколько плавно соседние лучи сливаются в одну форму
    join: 1,           // 1 — лучи одной клавиши подряд и соседние лучи сливаются в одну форму; 0 — каждый луч отдельно, со своим контуром
    bright: 1,         // экспозиция
    velBright: .35,    // насколько сила нажатия меняет яркость луча
    fade: .3,          // как сильно лучи гаснут у верха экрана (меньше — улетающие ноты видны до самого верха)
    neon: 0,           // неоновые лучи: насыщенные, яркие, с сильным свечением вокруг
    fxSide: 1,         // украшения лучей: разлёт в стороны (0 — вверх вдоль луча, 1 — веером)
    crisp: 0,          // чёткость: 0 — мягкие края и свечение; 1 — резкий край в пиксель, тонкий контур, без дымки и ореола
    minLen: null,      // px — минимальная длина луча; null — чуть больше ширины самого луча (короткие касания не превращаются в тонкие полоски)
    maxBeams: 100000,  // потолок числа лучей одновременно (реально — сколько позволит видеокарта)
    maxHeight: 1400,   // px — высота зоны лучей
    zIndex: 1,
    maxDpr: 2
  };

  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const MIN_NOTE_S = .05;                                          // с — жёсткий минимум длительности ноты от нажатия
  const RELEASE_S = .9;                                            // с — за это время отпущенный луч плавно укорачивается и гаснет свечение у основания
  const toLin = c => Array.isArray(c) ? [Math.pow(c[0], 2.2), Math.pow(c[1], 2.2), Math.pow(c[2], 2.2)] : [0, 0, 0];

  /* ===================== шейдеры ===================== */
  const COMMON = `
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f);
  return mix(mix(h21(i), h21(i + vec2(1., 0.)), f.x), mix(h21(i + vec2(0., 1.)), h21(i + vec2(1., 1.)), f.x), f.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++){ s += a*vn(p); p = p*2.03 + 17.1; a *= .5; } return s/.9375; }
`;

  const VS_BEAM = `#version 300 es
in vec2 aC;
uniform vec4 uRect;      // x0, x1, y0, y1 в CSS-пикселях
uniform vec2 uView;      // ширина и высота зоны лучей
out vec2 vPos;
void main(){ vec2 p = mix(uRect.xz, uRect.yw, aC*.5 + .5); vPos = p; gl_Position = vec4(p/uView*2. - 1., 0., 1.); }`;

  const makeFS = (MAXB, STYLE) => `#version 300 es
precision highp float;
in vec2 vPos;
out vec4 o;
uniform vec2 uView;
// стиль вшит в шейдер константой: с uniform-ом компилятор Direct3D собирал код всех стилей в каждом из шести вызовов
// beamLook — сборка шла больше двух минут; так лишние стили выбрасываются сразу (своя программа на стиль, см. _ready)
const float uStyle = ${STYLE}.;
uniform float uTime, uOutline, uRim, uShine, uKeyW, uMerge, uFade, uSparks, uHead, uLake, uTrail, uPx, uEnc, uKU, uJoin, uNeon, uCrisp;
uniform float uHGrad, uHGSpan; uniform vec3 uHG[3];   // цвет по высоте: включён, доля высоты до верхнего цвета, три линейных цвета снизу вверх
// цвет луча по высоте над клавишами: низ → середина → верх, плавно и непрерывно по всему лучу
vec3 hgCol(float y){ float t = clamp(y/max(uView.y*uHGSpan, 1.), 0., 1.)*2.; return t < 1. ? mix(uHG[0], uHG[1], t) : mix(uHG[1], uHG[2], t - 1.); }
uniform vec4 uA[${MAXB}];   // x центра, низ, верх, полуширина
uniform vec4 uB[${MAXB}];   // линейный цвет, яркость
uniform vec4 uC[${MAXB}];   // возраст, время после отпускания (<0 — зажата), семя, жизнь хвоста
uniform int uN;
${COMMON}
vec3 vor(vec2 p, float t){
  vec2 n = floor(p), f = fract(p); float F1 = 8., F2 = 8., id = 0.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){
    vec2 g = vec2(float(i), float(j)), c = n + g, o2 = vec2(h21(c), h21(c + 57.3));
    o2 = .5 + .42*sin(t*(.25 + .3*o2.yx) + 6.283*o2);
    vec2 r = g + o2 - f; float d = dot(r, r);
    if (d < F1){ F2 = F1; F1 = d; id = h21(c + 13.7); } else if (d < F2) F2 = d;
  }
  return vec3(sqrt(F1), sqrt(F2), id);
}
// каустика: светлые жилки, как блики на дне бассейна (итеративное искажение координат)
float caus(vec2 q, float tm){
  vec2 pp = q - 250., i = pp; float c = 1.;
  for (int n = 0; n < 4; n++){
    float tt = tm*(1. - 3.5/float(n + 1));
    i = pp + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1./length(vec2(pp.x/(sin(i.x + tt)/.005), pp.y/(cos(i.y + tt)/.005)));
  }
  c /= 4.; c = 1.17 - pow(c, 1.4);
  return clamp(pow(abs(c), 8.), 0., 3.);
}
// тонкая сглаженная линия на уровнях значения v; g — насколько v меняется за один CSS-пиксель
float aal(float v, float g){ float fw = max(g*uPx, 1e-4); return 1. - smoothstep(fw*.5, fw*1.9, abs(fract(v) - .5)); }

// Внутренность луча: base — ровный свет тела, det — яркие детали (жилки, искры). Узор в экранных координатах:
// соседние лучи продолжают одну общую картину.
vec3 body(float u, float al, vec2 p, vec3 col, float t, out vec3 det){
  vec3 W = vec3(1.);
  float cx = 1. - abs(u);
  vec2 pk = p/max(uKeyW, 1.);
  int s = int(uStyle + .5);
  det = vec3(0.);
  if (s == 0) return col*.6;                                                         // простой
  if (s == 1){                                                                       // свечение: центр ярче, белое ядро
    det = mix(col, W, .6)*pow(cx, 5.)*.6;
    return col*(.1 + .62*pow(cx, 1.4))*(.85 + .3*fbm(vec2(p.x*.05, p.y*.014 - t*.8)));
  }
  if (s == 2){                                                                       // океан: каустика
    float c1 = caus(p*.024 + vec2(0., -t*.08), t*.42), c2 = caus(p*.041 + vec2(3.7, -t*.05), t*.31 + 4.);
    float l1 = pow(clamp(c1*2.2, 0., 3.), 2.4)*.22, l2 = pow(clamp(c2*2.2, 0., 3.), 2.4)*.1;   // тонкие яркие жилки, между ними темно
    det = mix(col, W, .2)*(l1 + l2) + W*l1*l1*.08;
    return col*(.14 + .1*fbm(p*.012 + vec2(0., -t*.12)));
  }
  if (s == 3){                                                                       // стекло: прозрачное тело, вертикальный блик, преломление
    float hl = exp(-pow((u + .55)/.09, 2.))*smoothstep(0., .06, al)*(1. - smoothstep(.92, 1., al));
    float refr = fbm(vec2(p.x*.035, p.y*.012 - t*.35));
    det = W*hl*.9 + mix(col, W, .4)*exp(-pow((u - .62)/.12, 2.))*.3 + col*smoothstep(.55, .9, refr)*.35*cx;
    return col*(.05 + .25*pow(1. - cx, 2.5));
  }
  if (s == 4){                                                                       // кванты: бегущие вверх тонкие пути
    float v1 = vn(vec2(p.x*.055, p.y*.02 - t*.9))*3.4, v2 = vn(vec2(p.x*.09 + 7., p.y*.035 + t*.6))*2.6;
    float l = aal(v1, .085)*1.3 + aal(v2, .1)*.6;
    det = mix(col, W, .35)*l*(.55 + .45*vn(vec2(p.x*.2, p.y*.05 - t*1.6)));
    return col*(.07 + .2*pow(1. - cx, 3.));
  }
  if (s == 5){                                                                       // облака: кипящая плазма с белым ядром
    float cl = fbm(vec2(p.x*.045, p.y*.022 - t*.55) + fbm(vec2(p.x*.08, p.y*.035 + t*.35))*.9);
    det = mix(col, W, .5)*exp(-u*u*6.)*(.05 + cl*.28);
    return col*(.08 + cl*.62);
  }
  if (s == 6){                                                                       // самоцвет: грани с яркими рёбрами и бликами
    vec3 v = vor(vec2(pk.x*1.6, pk.y*.7 - t*.02), t*.15);
    float e = v.y - v.x, fw = 2.4/max(uKeyW, 1.)*uPx;
    float edge = 1. - smoothstep(fw*.5, fw*2., e);
    float glint = pow(max(0., sin(t*1.7 + v.z*30.)), 24.);
    det = mix(col, W, .55)*edge*.9 + W*glint*.7*max(0., 1. - v.x*1.6);
    return col*(.22 + .78*v.z)*(.25 + .3*(1. - v.x));
  }
  if (s == 7){                                                                       // пламя: языки вверх, у основания жарче
    vec2 q = vec2(p.x*.04, p.y*.02 - t*1.5);
    float f = (fbm(q + fbm(q*1.8 + t*.25)*1.2)*1.3 + (1. - al)*.45 - .1)*(.6 + .4*cx);
    det = mix(col, W, .55)*smoothstep(.7, 1.2, f)*.75;
    return col*(.03 + smoothstep(0., .65, f)*.6);
  }
  if (s == 8){                                                                       // сияние: колышущиеся занавеси света
    float sway = fbm(vec2(p.y*.008 - t*.18, p.x*.015))*1.6 - .8;
    float rays = pow(vn(vec2(p.x*.06 + sway*2., p.y*.02 - t*.35))*.6 + vn(vec2(p.x*.14 + sway*3., p.y*.05 + t*.4))*.4, 1.6);
    det = mix(col, W, .6)*pow(vn(vec2(p.x*.3, p.y*.05 - t*1.2)), 6.)*.6;
    return col*(.1 + rays*1.1)*(.7 + .3*cx);
  }
  if (s == 9){                                                                       // металл: перетекающие отражения
    float n = fbm(vec2(p.x*.025 + u*.4, p.y*.01 - t*.05));
    float m = .5 + .5*sin(n*12. - t*.8 + u*2.2);
    det = W*pow(m, 12.)*.45;
    return mix(col*.04, mix(col, W, .22)*.6, pow(m, 1.8));
  }
  if (s == 10){                                                                      // шёлк: складки и скользящий блик
    float sl = .5 + .5*sin(p.y*.028 + fbm(vec2(p.x*.025, p.y*.009 - t*.25))*5. - t*1.1 + u*1.6);
    det = W*pow(sl, 10.)*.55*(.5 + .5*cx);
    return col*(.1 + .75*sl);
  }
  if (s == 11 || s == 14){                                                           // звёздная пыль и туманность: звёзды
    float base = 0.; vec3 neb = vec3(0.);
    if (s == 14){
      vec2 q = vec2(pk.x*.32, pk.y*.14);
      float a = fbm(q*1.8 + vec2(t*.03, 0.)), b = fbm(q*3.4 + a*2.3 + vec2(-t*.05, t*.04));
      float cloud = smoothstep(.25, .9, b);
      neb = col*(.05 + cloud*.75)*(.75 + .4*fbm(q*6. + b*2.)) + col*pow(cloud, 4.)*.3;
    } else neb = col*(.05 + .16*fbm(vec2(p.x*.03, p.y*.015 - t*.25)));
    vec2 g = vec2(p.x*.11, p.y*.085 - t*.35), id = floor(g), f = fract(g) - .5;
    vec2 oo = (vec2(h21(id + 3.1), h21(id + 8.7)) - .5)*.6;
    float dd = length(f - oo), on = step(s == 14 ? .7 : .55, h21(id)), tw = .5 + .5*sin(t*4. + h21(id)*40.);
    float star = on*(1. - smoothstep(.02, .02 + .11*uPx*2., dd))*tw, halo = on*exp(-dd*dd*90.)*tw;
    det = mix(col, W, .8)*(star*1.6 + halo*.7);
    return neb;
  }
  if (s == 12){                                                                      // лава: корка и раскалённые трещины
    vec2 q = vec2(pk.x*.62, pk.y*.5) + vec2(0., -t*.05);
    q += (vec2(fbm(q*1.6 + t*.04), fbm(q*1.6 + 7.3 - t*.03)) - .5)*.55;
    vec3 v = vor(q, t);
    float e = v.y - v.x;
    det = mix(col, W, .5)*exp(-e*26.)*1.2;
    return col*(.05 + .1*fbm(q*5. + v.z*9.)) + col*exp(-e*7.)*.9;
  }
  if (s == 13){                                                                      // плазма: электрические жилы с ореолом
    vec2 q = vec2(pk.x*.55, pk.y*.26);
    float w = fbm(q*2.1 + vec2(t*.55, 0.)), w2 = fbm(q*3.6 - vec2(t*.8, 0.) + w*1.6);
    float r1 = 1. - abs(w*2. - 1.), r2 = 1. - abs(w2*2. - 1.), fl = .82 + .18*sin(t*9. + w*6.);
    det = mix(col, W, .55)*(pow(r1, 14.) + pow(r2, 18.)*.7)*fl*1.4;
    return col*(.07 + (pow(r1, 4.)*.35 + pow(r2, 4.)*.25)*fl + fbm(q*1.5 + t*.2)*.08);
  }
  // визуализатор: три ленты волн, бегущие вверх кольца энергии, ядро и пыль света — как живой звук внутри луча
  float w0 = p.y*.034 - t*2.3 + p.x*.011;
  vec3 c = vec3(0.);
  for (int i = 0; i < 3; i++){
    float fi = float(i), ph = w0*(1. + .23*fi) + fi*2.09 + fbm(vec2(p.y*.012 - t*.25, fi*3. + p.x*.01))*1.7;
    float xr = sin(ph)*.62, dep = .55 + .45*cos(ph);
    float d = u - xr, wd = .05 + .045*dep;
    vec3 rc = mix(col, col.gbr*.8 + col*.25, .33*fi);
    c += rc*exp(-d*d/(2.*wd*wd))*(.45 + .9*dep) + rc*exp(-d*d/.16)*.15*dep + W*exp(-d*d/(2.*wd*wd*.12))*dep*.45;
  }
  float ring = pow(.5 + .5*sin(p.y*.085 - t*5.2 + fbm(vec2(p.x*.03, p.y*.01))*2.), 14.);
  det = c + mix(col, W, .5)*(ring*(.25 + .45*fbm(vec2(p.x*.05, p.y*.04 - t)))*(.35 + .65*cx) + pow(vn(vec2(p.x*.4, p.y*.16 - t*1.5)), 13.)*.9);
  return col*(.06 + .1*cx) + mix(col, W, .5)*exp(-u*u*16.)*.15;
}

// вид луча: тело, узор, кромка; dM — точная форма, dSm — гладкая (глубина), dX — расстояние от боковых краёв
vec3 beamLook(float dM, float dSm, float dX, float side, vec3 colU, float intU, float hitU, float hwU, float al, vec2 p, float t, float len){
  if (uOutline > 1.5){
    // «Стекло» как в видео Clavier (замерено по кадру 1080p): середина прозрачная, светится тонкий контур
    // (полуширина ≈ 4 px при ноте 32 px), горизонтальные кромки сверху и снизу втрое ярче боковых, на правой стенке
    // под верхом — блик, внутри — едва заметная тёплая дымка. Яркости подобраны под тональную кривую сборки (ACES + гамма).
    float sg = max(hwU*.11, uPx*.75), c0 = sg*1.7;                            // профиль контура: гаусс σ (≈5,5 px на половине яркости, как в видео), центр чуть внутри края
    float x = dM + c0, I = exp(-x*x/(2.*sg*sg));
    if (uCrisp > 0.){                                                         // чёткость: контур — ровная линия с резким краем (сглаживание в пиксель)
      float lw = max(hwU*.075, uPx*1.1), xh = dM + lw, Ih = 1. - smoothstep(lw - uPx*.6, lw + uPx*.6, abs(xh));
      I = mix(I, Ih*1.25, uCrisp);
    }
    float dY = len > 0. ? -min((1. - al)*len, al*len) : -1e3;                // расстояние до ближайшей горизонтальной кромки (минус — внутри)
    float rr = min(hwU*.62, 9.);
    float vy = smoothstep(-rr, rr, dY - dX);                                 // 1 — кромка сверху/снизу, 0 — боковая стенка (в углах плавно)
    vec3 W = vec3(1.);
    vec3 sideC = mix(colU, W, .22)*.56, capC = mix(colU, vec3(1., .6, .85), .14)*1.1;   // кромки сверху/снизу и блик — втрое ярче стенок, чуть розовее
    vec3 rimC = mix(sideC, capC, vy);
    float fromTop = len > 0. ? (1. - al)*len : 1e3;
    float inT = step(dM, 0.);
    vec3 tint = (colU*vec3(.012, .024, .03)*inT + colU*vec3(.045, .1, .15)*exp(-max(-dY - c0, 0.)/(hwU*.35))*inT*step(-1e2, dY))*(1. - .85*uCrisp);   // дымка внутри, у кромок плотнее (при чёткости — почти нет)
    if (uNeon > .5){
      // неон: чистый насыщенный цвет без белёсости, горячая сердцевина, мягкий ореол вокруг контура — подсвечивает рядом
      vec3 nc = colU/max(max(colU.r, max(colU.g, colU.b)), 1e-3);
      float wide = exp(-x*x/(2.*sg*sg*18.))*(1. - uCrisp);
      return (nc*I*(1.5 + .9*hitU) + mix(nc, W, .6)*I*I*.5 + nc*wide*.2 + tint*1.8)*intU;
    }
    return (rimC*I*(1. + .9*hitU) + tint)*intU;
  }
  float aw = uPx*mix(1.2, .55, uCrisp);                                 // ширина сглаживания края: мягко ~2,5 px, чётко — около пикселя
  float cover = 1. - smoothstep(-aw, aw, dM);                         // сглаживание края без «лесенки»
  if (cover <= 0.) return vec3(0.);
  float depth = max(-dSm, 0.);
  float u = sign(side)*(1. - clamp(max(-dX, 0.)/max(hwU, 1.), 0., 1.));
  vec3 det; vec3 bas = body(u, al, p, colU, t, det);
  // доля «стекла» у каждого стиля своя: океан, кванты, стекло — трубки с тёмной внутренностью; облака, пламя, свечение — сплошные тела
  int si = int(uStyle + .5);
  float gk = si == 2 || si == 3 || si == 4 || si == 11 ? 1. : si == 0 || si == 6 || si == 12 || si == 15 ? .55 : si == 13 ? .7 : si == 8 || si == 14 ? .3 : si == 9 || si == 10 ? .2 : 0.;
  gk = min(gk*uOutline, 1.);                                             // outline 2 — «контур»: полое тело у любого стиля, светится только кромка
  vec3 inside = bas*mix(1., .07, gk) + det*mix(1., .9, gk);
  inside *= mix(1.12, .82, al)*(1. + .7*hitU);                          // у основания энергичнее; вспышка при нажатии
  float rim = exp(-pow(depth/mix(2.6, 1.15, uCrisp), mix(1.3, 2.2, uCrisp)));   // кромка: мягкая и широкая — или тонкая и чёткая
  float inner = exp(-depth/(hwU*.45 + 2.));                             // мягкий свет от стенок внутрь
  vec3 e = inside + colU*inner*.1*gk + mix(colU, vec3(1.), .22)*rim*.9*uRim*(1. + .9*hitU);
  if (uShine > 0.){
    float hl = exp(-pow((u + .5)/.12, 2.))*smoothstep(0., .08, al)*(1. - smoothstep(.88, 1., al));
    e += (vec3(1.)*hl*.55 + mix(colU, vec3(1.), .5)*exp(-u*u*22.)*.35)*uShine;
  }
  if (uNeon > .5) e = max(mix(vec3(dot(e, vec3(.3, .59, .11))), e, 1.45), 0.)*1.35;   // неон: насыщеннее и ярче
  return e*cover*intU;
}

void main(){
  vec2 p = vPos; float t = uTime;
  float hf = 1. - smoothstep(uView.y*.55, uView.y, p.y)*uFade;       // у верха зоны лучи гаснут
  vec3 E = vec3(0.), trl = vec3(0.), fx = vec3(0.);
  float dMin = 1e4, dS = 1e4, dXS = 1e4;                                         // dMin — точная форма (контур как у клавиш), dS — гладкое объединение (для глубины: внутренние швы исчезают)
  float sw = 0., sI = 0., sHit = 0., sHw = 0., sAl = 0., bestD = 1e4, uSide = 0.;
  vec3 sCol = vec3(0.);
  float K = .05*uMerge + .02, kU = uKU;                              // радиус слияния: большой, только когда лучи во всю клавишу и касаются друг друга
  bool nearBase = p.y < 230.;
  vec4 tA1 = vec4(1e4, 0., 0., 1.), tA2 = tA1, tA3 = tA1, tB1 = vec4(0.), tB2 = vec4(0.), tB3 = vec4(0.); vec3 tC1 = vec3(0.), tC2 = vec3(0.), tC3 = vec3(0.); float ag1 = 1e9, ag2 = 1e9, ag3 = 1e9;
  vec4 bA = vec4(1e4, 0., 0., 1.), bB = vec4(0.); vec3 bC = vec3(0.); float agB = 1e9;   // «слитно»: чёрная нота — своей карточкой поверх слитых белых   // три верхних луча под пикселем — для режима «раздельно» (на шве повторной ноты рядом с соседом их три)
  // граница цикла — uniform, а не константа: иначе компилятор Direct3D разворачивает цикл на все MAXB (сотни) лучей
  // и собирает шейдер минутами. В WebGL2 (GLSL ES 3.00) такая граница разрешена
  int nB = min(uN, ${MAXB});
  for (int i = 0; i < nB; i++){
    vec4 A = uA[i], B = uB[i], C = uC[i];
    float xc = A.x, yb = A.y, yt = A.z, hw = A.w, inten = B.a, seed = mod(C.z, 100.), sqF = mod(floor(C.z/100.), 4.), pri = C.x - step(400., C.z)*1e5;   // чёрные клавиши всегда поверх белых
    float dx = abs(p.x - xc);
    if (dx > hw + 34. && !(nearBase && dx < hw*7. + 170.)) continue;   // далеко: пропускаем (кроме зоны короны и блика у основания)
    vec3 col = uHGrad > .5 ? hgCol(p.y) : B.rgb;                    // «по высоте» — цвет зависит от того, где сейчас пиксель луча, а не от ноты
    float held = C.y < 0. ? 1. : 1. - smoothstep(0., .9, C.y);   // свечение у основания гаснет вместе с укорочением луча (RELEASE_S)
    float hit = exp(-C.x*4.5);
    // хвост за отпущенной нотой: две тонкие линии по краям и лёгкая дымка между ними
    if (C.y >= 0. && C.w > 0. && uTrail > 0. && p.y > 0. && p.y < yb + 2.){
      float f = 1. - C.y/C.w;
      if (f > 0.){
        float tY = clamp(p.y/max(yb, 1.), 0., 1.), ex = dx - hw*.9, lw = max(.75, uPx*.9);
        float a = (exp(-ex*ex/(2.*lw*lw))*1.15 + (1. - smoothstep(hw*.75, hw*1.02, dx))*.07)*tY*tY*f*smoothstep(0., 6., p.y);
        trl += col*a*inten*uTrail;
      }
    }
    // форма: скруглённый прямоугольник через поле расстояний
    float cy = (yb + yt)*.5, hh = max((yt - yb)*.5, 1.), r = min(hw*.55, 7.);
    if (uOutline > 1.5) r = min(hw*.62, 9.);                                // стеклянные ноты — углы круглее (≈8–9 px, как в видео)
    if (p.y < cy ? mod(sqF, 2.) > .5 : sqF > 1.5) r = 0.;           // у шва с соседним лучом той же клавиши углы прямые
    vec2 q = abs(p - vec2(xc, cy)) - vec2(hw, hh) + r;
    float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
    if (uJoin > .5 && C.z >= 400.){
      // слитно: чёрная — не в общую фигуру, а отдельной карточкой поверх (иначе между зажатыми белыми её не видно)
      if (d < 2. && pri < agB){ agB = pri; bA = vec4(d, p.x - xc, dx - hw, hw); bB = vec4(col, inten); bC = vec3(uOutline > 1.5 ? max(hit, held*.55) : hit, clamp((p.y - yb)/max(yt - yb, 1.), 0., 1.), yt - yb); }
    } else {
      dMin = min(dMin, d);
      float hS = max(kU - abs(dS - d), 0.)/kU; dS = min(dS, d) - hS*hS*kU*.25;
      if (p.y > yb - 2. && p.y < yt + 2.){                            // поперёк — только от боковых краёв (верх и низ не искажают узор)
        float dX = dx - hw, hX = max(kU - abs(dXS - dX), 0.)/kU; dXS = min(dXS, dX) - hX*hX*kU*.25;
      }
      float w = exp(-clamp(d, -30., 300.)*K);
      sw += w; sCol += col*w; sI += inten*w; sHit += hit*w; sHw += hw*w; sAl += clamp((p.y - yb)/max(yt - yb, 1.), 0., 1.)*w;
      if (d < bestD){ bestD = d; uSide = p.x - xc; }
    }
    if (uJoin < .5 && d < 2.){
      vec4 a = vec4(d, p.x - xc, dx - hw, hw), b = vec4(col, inten); vec3 c = vec3(uOutline > 1.5 ? max(hit, held*.55) : hit, clamp((p.y - yb)/max(yt - yb, 1.), 0., 1.), yt - yb);   // стекло: звучащая нота ярче, после отпускания плавно гаснет
      if (pri < ag1){ ag3 = ag2; tA3 = tA2; tB3 = tB2; tC3 = tC2; ag2 = ag1; tA2 = tA1; tB2 = tB1; tC2 = tC1; ag1 = pri; tA1 = a; tB1 = b; tC1 = c; }
      else if (pri < ag2){ ag3 = ag2; tA3 = tA2; tB3 = tB2; tC3 = tC2; ag2 = pri; tA2 = a; tB2 = b; tC2 = c; }
      else if (pri < ag3){ ag3 = pri; tA3 = a; tB3 = b; tC3 = c; }
    }
    // у основания зажатой ноты: раскалённое пятно, озеро света, корона, блик, кольца
    if (held > .002 && nearBase){
      vec2 dp = p - vec2(xc, 0.);
      vec3 hot = mix(col, vec3(1.), .6);
      float k = held*inten, rr = length(dp);
      fx += hot*exp(-dp.x*dp.x/(hw*hw*1.2) - dp.y*dp.y/50.)*(.45 + 2.4*hit)*k*uHead;
      fx += col*exp(-pow(dp.x/(hw*4.5), 2.) - pow(dp.y/15., 2.))*(.22 + .7*hit)*k*uLake;
      if ((uSparks > .5 && uSparks < 1.5) || uSparks > 3.5){           // корона: веер тонких лучей, длина каждого дрожит
        float N = 15., a = atan(dp.y, dp.x)/6.2832*N + seed, id = floor(a), da = (fract(a) - .5)*6.2832/N;
        float L = (7. + hw*.75)*(.35 + .65*vn(vec2(id*1.7, t*6. + seed)))*(1. + .7*hit);
        float wr = max(.35, .95 - rr/(L*2.6));                    // иглы: к концу тоньше
        float ray = exp(-pow(rr*da, 2.)/(2.*wr*wr))*exp(-pow(rr/L, 1.35))*smoothstep(-6., 4., dp.y)*smoothstep(2., 7., rr + 4.);
        fx += hot*ray*(.2 + 1.25*hit)*k;
      }
      if ((uSparks > 1.5 && uSparks < 2.5) || uSparks > 3.5){           // блик: длинный горизонтальный штрих, короткий вертикальный и вращающиеся диагонали
        float ar = t*1.3 + seed, cs = cos(ar), sn = sin(ar);
        vec2 dr = vec2(dp.x*cs - dp.y*sn, dp.x*sn + dp.y*cs);
        float fl = exp(-dp.y*dp.y/1.6)*exp(-abs(dp.x)/(hw*1.8 + 14.)) + exp(-dp.x*dp.x/1.6)*exp(-abs(dp.y)/(hw*1. + 8.))*.6
                 + (exp(-dr.y*dr.y/1.4)*exp(-abs(dr.x)/(hw*1.6 + 8.)) + exp(-dr.x*dr.x/1.4)*exp(-abs(dr.y)/(hw*1.6 + 8.)))*.3;
        fx += hot*fl*(.14 + 1.3*hit)*k;
      }
      if (uSparks > 4.5){                                               // вспышка: раскалённый шар, тонкие лучи во все стороны и полоса вдоль линии;
        float flash = .35 + 4.2*hit;                                    // в момент удара ярко (гаснет за ~0,2 с), пока нота зажата — ровное свечение
        fx += hot*exp(-(dp.x*dp.x + dp.y*dp.y*1.4)/(hw*hw*6.))*flash*k;
        fx += mix(hot, vec3(1.), .5)*exp(-(dp.x*dp.x + dp.y*dp.y)/(hw*hw*.5))*(.4 + 3.*hit)*k;
        float N2 = 30., a2 = atan(dp.y, dp.x)/6.2832*N2 + seed*1.7, id2 = floor(a2), da2 = (fract(a2) - .5)*6.2832/N2;
        float L2 = (10. + hw*1.9)*(.3 + .7*vn(vec2(id2*2.3, t*3. + seed)))*(.45 + 1.1*hit);
        fx += hot*exp(-pow(rr*da2, 2.)/.3)*exp(-pow(rr/L2, 1.3))*smoothstep(1., 6., rr)*(.15 + 1.4*hit)*k;
        fx += hot*exp(-dp.y*dp.y/3.)*exp(-abs(dp.x)/(hw*4. + 26.))*(.2 + 1.6*hit)*k;
      }
      if (uSparks > 2.5 && uSparks < 3.5){                              // кольца: расходятся от основания
        for (int j = 0; j < 2; j++){
          float kk = fract(C.x/.45 + float(j)*.5), er = length(vec2(dp.x, dp.y*2.3)), R = kk*(hw*6. + 30.);
          fx += hot*exp(-pow((er - R)/(1. + kk*3.), 2.))*(1. - kk)*1.4*k;
        }
      }
    }
  }
  E += (trl + fx)*hf;
  float disp = 0.;
  if (uStyle > 4.5 && uStyle < 5.5 || uStyle > 6.5 && uStyle < 7.5) disp = (fbm(vec2(p.x*.07, p.y*.03 - t*.9)) - .5)*uKeyW*.35;   // облака и пламя: край живой, колышется
  if (uJoin > .5){
    // слитно: белые — одна фигура по гладкому объединению (оно перекрывает и зазоры между узкими лучами — общий контур без швов);
    // чёрные — поверх своей карточкой и закрывают то, что под ними
    vec3 eW = dS < 2. && sw > 1e-20 ? beamLook(dS + disp, dS + disp, dXS, uSide, sCol/sw, sI/sw, sHit/sw, sHw/sw, sAl/sw, p, t, 0.) : vec3(0.);
    vec3 eB = bA.x < 2. ? beamLook(bA.x + disp, bA.x + disp, bA.z, bA.y, bB.rgb, bB.a, bC.x, bA.w, bC.y, p, t, bC.z) : vec3(0.);
    float oB = uOutline > 1.5 ? max(bA.w*.1, uPx*.7)*1.7 : 0., kB = smoothstep(-uPx*1.2, uPx*1.2, bA.x + disp + oB);
    E += (eB + eW*kB)*hf;
  } else {
    // раздельно: каждый луч со своим контуром; новый лежит поверх прежнего, как карточка, и закрывает его
    vec3 e1 = tA1.x < 2. ? beamLook(tA1.x + disp, tA1.x + disp, tA1.z, tA1.y, tB1.rgb, tB1.a, tC1.x, tA1.w, tC1.y, p, t, tC1.z) : vec3(0.);
    vec3 e2 = tA2.x < 2. ? beamLook(tA2.x + disp, tA2.x + disp, tA2.z, tA2.y, tB2.rgb, tB2.a, tC2.x, tA2.w, tC2.y, p, t, tC2.z) : vec3(0.);
    vec3 e3 = tA3.x < 2. ? beamLook(tA3.x + disp, tA3.x + disp, tA3.z, tA3.y, tB3.rgb, tB3.a, tC3.x, tA3.w, tC3.y, p, t, tC3.z) : vec3(0.);
    // доля пикселя, не закрытая лучом сверху. Стекло: верхний луч (чёрная клавиша, свежая нота) прячет линии нижних
    // начиная от своего контура — нижняя кромка упирается в его обводку, а не просвечивает сквозь него
    float o1 = uOutline > 1.5 ? max(tA1.w*.1, uPx*.7)*1.7 : 0., o2 = uOutline > 1.5 ? max(tA2.w*.1, uPx*.7)*1.7 : 0.;
    float k1 = smoothstep(-uPx*1.2, uPx*1.2, tA1.x + disp + o1), k2 = smoothstep(-uPx*1.2, uPx*1.2, tA2.x + disp + o2);
    E += (e1 + e2*k1 + e3*k1*k2)*hf;
  }
  o = vec4(E*uEnc, 1.);
}`;

  // частицы: светлячки, угольки, огоньки, ноты, лепестки (точечные спрайты, складываются)
  const VS_PT = `#version 300 es
in vec2 aPos; in vec4 aCol; in vec3 aInfo;
uniform vec2 uView; uniform float uDpr, uMaxPt;
out vec4 vCol; out vec2 vInfo;
void main(){ gl_Position = vec4(aPos/uView*2. - 1., 0., 1.); gl_PointSize = min(aInfo.x*uDpr, uMaxPt); vCol = aCol; vInfo = aInfo.yz; }`;
  const FS_PT = `#version 300 es
precision highp float;
in vec4 vCol; in vec2 vInfo; out vec4 o;
uniform sampler2D uGlyph; uniform float uEnc;
void main(){
  vec2 pc = gl_PointCoord*2. - 1.; pc.y = -pc.y;
  float k = vInfo.x, a;
  float cs = cos(vInfo.y), sn = sin(vInfo.y);
  vec2 q = vec2(pc.x*cs - pc.y*sn, pc.x*sn + pc.y*cs);
  if (k < .5){ float r2 = dot(pc, pc); a = (exp(-r2*38.)*2.2 + exp(-r2*6.)*.45)*(1. - smoothstep(.8, 1., sqrt(r2))); }
  else if (k < 1.5){ float e = length(vec2(q.x, q.y*1.9)); a = smoothstep(.95, .7, e)*(.55 + .45*(1. - e)) + exp(-dot(pc, pc)*4.)*.15; }
  else { vec2 uv = q*.62*vec2(1., -1.) + .5; uv.x = (clamp(uv.x, 0., 1.) + (k > 2.5 ? 1. : 0.))*.5;
         float g = (abs(q.x) < .8 && abs(q.y) < .8) ? texture(uGlyph, uv).a : 0.; a = g*1.3 + exp(-dot(pc, pc)*3.)*.18; }
  o = vec4(vCol.rgb*vCol.a*a*uEnc, 0.);
}`;
  // ленты и линии: вихрь, молнии, плексус (полосы из треугольников с мягким профилем)
  const VS_ST = `#version 300 es
in vec2 aPos; in vec4 aCol; in float aAc;
uniform vec2 uView;
out vec4 vCol; out float vAc;
void main(){ gl_Position = vec4(aPos/uView*2. - 1., 0., 1.); vCol = aCol; vAc = aAc; }`;
  const FS_ST = `#version 300 es
precision highp float;
in vec4 vCol; in float vAc; out vec4 o;
uniform float uEnc;
void main(){ float a2 = vAc*vAc; float k = exp(-a2*3.5)*.45 + exp(-a2*30.)*1.25; o = vec4(vCol.rgb*vCol.a*k*uEnc, 0.); }`;

  // постобработка
  const VS_POST = `#version 300 es
in vec2 aC; out vec2 vUv;
void main(){ vUv = aC*.5 + .5; gl_Position = vec4(aC, 0., 1.); }`;
  const FS_DOWN = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uKaris, uThr, uKnee;
vec3 S(vec2 d){ return texture(uSrc, vUv + d*uTexel).rgb; }
float L(vec3 c){ return dot(c, vec3(.2126, .7152, .0722)); }
void main(){
  vec3 a = S(vec2(-2., 2.)), b = S(vec2(0., 2.)), c = S(vec2(2., 2.)), d = S(vec2(-2., 0.)), e = S(vec2(0.)), f = S(vec2(2., 0.)),
       g = S(vec2(-2., -2.)), h = S(vec2(0., -2.)), i = S(vec2(2., -2.)), j = S(vec2(-1., 1.)), k = S(vec2(1., 1.)), l = S(vec2(-1., -1.)), m = S(vec2(1., -1.));
  vec3 g0 = (j + k + l + m)*.25, g1 = (a + b + d + e)*.25, g2 = (b + c + e + f)*.25, g3 = (d + e + g + h)*.25, g4 = (e + f + h + i)*.25;
  vec3 r;
  if (uKaris > .5){                                                   // усреднение Кариса: одиночные яркие пиксели не мерцают
    float w0 = 1./(1. + L(g0)), w1 = 1./(1. + L(g1)), w2 = 1./(1. + L(g2)), w3 = 1./(1. + L(g3)), w4 = 1./(1. + L(g4));
    r = (g0*w0*.5 + (g1*w1 + g2*w2 + g3*w3 + g4*w4)*.125)/(w0*.5 + (w1 + w2 + w3 + w4)*.125);
  } else r = g0*.5 + (g1 + g2 + g3 + g4)*.125;
  if (uKaris > .5){                                                   // порог с мягким коленом: светится только по-настоящему яркое
    float br = max(r.r, max(r.g, r.b)), sk = clamp(br - uThr + uKnee, 0., 2.*uKnee);
    sk = sk*sk/(4.*uKnee + 1e-4);
    r *= max(sk, br - uThr)/max(br, 1e-4);
  }
  o = vec4(r, 1.);
}`;
  const FS_UP = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uRadius;
void main(){
  vec4 d = vec4(uTexel, uTexel)*vec4(1., 1., -1., 0.)*uRadius;
  vec3 s = texture(uSrc, vUv - d.xy).rgb + texture(uSrc, vUv - d.wy).rgb*2. + texture(uSrc, vUv - d.zy).rgb
         + texture(uSrc, vUv + d.zw).rgb*2. + texture(uSrc, vUv).rgb*4. + texture(uSrc, vUv + d.xw).rgb*2.
         + texture(uSrc, vUv + d.zy).rgb + texture(uSrc, vUv + d.wy).rgb*2. + texture(uSrc, vUv + d.xy).rgb;
  o = vec4(s/16., 1.);
}`;
  const FS_COMP = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uScene, uBloom; uniform float uBloomK, uExp, uDec;
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
vec3 aces(vec3 x){ return clamp((x*(2.51*x + .03))/(x*(2.43*x + .59) + .14), 0., 1.); }
void main(){
  vec3 c = (texture(uScene, vUv).rgb + texture(uBloom, vUv).rgb*uBloomK)*uDec*uExp;
  c = pow(aces(c), vec3(1./2.2));
  float m = max(c.r, max(c.g, c.b));
  c += (h21(gl_FragCoord.xy) - .5)/255.*step(.003, m);
  c = clamp(c, 0., 1.);
  o = vec4(c, max(c.r, max(c.g, c.b)));
}`;

  /* ===================== помощники WebGL ===================== */
  // шейдеры собираются параллельно (KHR_parallel_shader_compile): статус не спрашиваем сразу — иначе страница ждёт драйвер.
  // Готовность проверяет _ready() в кадре; пока лучи собираются, пианино уже работает
  function compile(gl, type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    return s;
  }
  function program(gl, vs, fs, attribs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    attribs.forEach((a, i) => gl.bindAttribLocation(p, i, a));
    gl.linkProgram(p);
    return { p, U: null };
  }
  // программа собрана: проверка ссылок и таблица uniform-ов (один раз). false — ещё собирается; ошибка — исключение
  function finish(gl, P, par) {
    if (P.U) return true;
    if (par && !gl.getProgramParameter(P.p, par.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(P.p, gl.LINK_STATUS)) {
      const sh = gl.getAttachedShaders(P.p) || [], log = sh.map(x => gl.getShaderInfoLog(x)).filter(Boolean).join(' ') || gl.getProgramInfoLog(P.p);
      throw new Error('GlowBeams: ' + log);
    }
    const U = {}, n = gl.getProgramParameter(P.p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const nm = gl.getActiveUniform(P.p, i).name; U[nm.replace(/\[0\]$/, '')] = gl.getUniformLocation(P.p, nm); }
    P.U = U; return true;
  }
  // растущий буфер вершин
  class Dyn {
    constructor(gl, stride) { this.gl = gl; this.b = gl.createBuffer(); this.s = stride; this.a = new Float32Array(stride * 2048); this.n = 0; }
    need(k) { const want = (this.n + k) * this.s; if (want > this.a.length) { const na = new Float32Array(Math.max(want, this.a.length * 2)); na.set(this.a); this.a = na; } }
    upload() { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.b); gl.bufferData(gl.ARRAY_BUFFER, this.a.subarray(0, this.n * this.s), gl.DYNAMIC_DRAW); }
  }

  /* ===================== класс ===================== */
  class GlowBeams {
    constructor(piano, opts = {}) {
      this.piano = piano;
      this.o = Object.assign({}, DEFAULTS, opts);
      this.beams = []; this.held = {}; this.last = {}; this.time = 0; this.pedal = false; this.pts = {};
      const c = this.canvas = document.createElement('canvas');
      c.style.cssText = `position:absolute;left:0;width:100%;pointer-events:none;z-index:${this.o.zIndex}`;
      piano.el.appendChild(c);
      const gl = this.gl = c.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false, depth: false, stencil: false });
      if (!gl) throw new Error('GlowBeams: нужен WebGL2');
      this.hdr = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
      const maxU = gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS);
      this.maxb = Math.max(8, Math.min(this.o.maxBeams, Math.floor((maxU - 40) / 3)));
      this.maxPt = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] || 64;
      this.PAR = gl.getExtension('KHR_parallel_shader_compile');
      this._beamProgs = new Map();
      this.P = {
        beam: null,                                                       // своя на каждый стиль, собирается по требованию (_ready)
        pt: program(gl, VS_PT, FS_PT, ['aPos', 'aCol', 'aInfo']),
        st: program(gl, VS_ST, FS_ST, ['aPos', 'aCol', 'aAc']),
        down: program(gl, VS_POST, FS_DOWN, ['aC']),
        up: program(gl, VS_POST, FS_UP, ['aC']),
        comp: program(gl, VS_POST, FS_COMP, ['aC'])
      };
      this.quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      this.ptBuf = new Dyn(gl, 9); this.stBuf = new Dyn(gl, 7);
      this.Af = new Float32Array(this.maxb * 4); this.Bf = new Float32Array(this.maxb * 4); this.Cf = new Float32Array(this.maxb * 4);
      // полосы: для каждой вертикальной полосы экрана — только лучи, которые её касаются (см. _draw)
      this.sAf = new Float32Array(this.maxb * 4); this.sBf = new Float32Array(this.maxb * 4); this.sCf = new Float32Array(this.maxb * 4);
      this.reachF = new Float32Array(this.maxb); this.topF = new Float32Array(this.maxb);
      this._glyphs();
      // лучи сами следят за нотами пианино: подменяем noteOn / noteOff, запуская и оригинальные
      const on = piano.noteOn.bind(piano), off = piano.noteOff.bind(piano);
      this._origOn = piano.noteOn; this._origOff = piano.noteOff;
      piano.noteOn = (m, vel, color) => { on(m, vel, color); this._noteOn(m, vel); };
      piano.noteOff = m => { off(m); this._noteOff(m); };
      this._frame = this._frame.bind(this);
      this._last = performance.now();
      this._raf = requestAnimationFrame(this._frame);
    }
    set(opts) { Object.assign(this.o, opts); if ('zIndex' in opts) this.canvas.style.zIndex = opts.zIndex; return this; }
    // три цвета градиента по высоте → линейные, как цвета нот в шейдере (пересчёт только при смене цветов)
    _hgLin() {
      const key = this.o.hgrad.join();
      if (this._hgKey !== key) {
        const hx = h => { const n = parseInt(String(h).slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
        this._hgF = new Float32Array([0, 1, 2].flatMap(i => toLin(hx(this.o.hgrad[Math.min(i, this.o.hgrad.length - 1)]))));
        this._hgKey = key;
      }
      return this._hgF;
    }
    setPedal(on) { this.pedal = !!on; return this; }
    clear() { this.beams = []; this.held = {}; this.last = {}; this.pts = {}; return this; }
    destroy() {
      cancelAnimationFrame(this._raf); this.canvas.remove();
      this.piano.noteOn = this._origOn; this.piano.noteOff = this._origOff;
      const e = this.gl.getExtension('WEBGL_lose_context'); e && e.loseContext();
    }

    _noteOn(m, vel) {
      const P = this.piano, k = P.keys && P.keys[m]; if (!k) return;
      // повторное нажатие зажатой ноты: прежний луч не обрывается, а отрывается и улетает целиком, новый растёт под ним
      if (this.held[m]) { this.held[m].t1 = this.time; this.held[m] = null; }
      const col = P._noteCol ? P._noteCol(m) : P.col[m];
      const b = { m, t0: this.time, t1: null, x: k.cx, hw: clamp((k.b && this.o.blackW != null ? P.ww * this.o.blackW : (k.w || P.ww)) * .5 * this.o.width, 2.5, 90),   /* ширина по клавише: у белых луч шире, у чёрных уже */ col: Array.isArray(col) ? col : [1, 1, 1], lin: toLin(col), vel: clamp(vel || 100, 1, 127), seed: Math.random() * 40 };
      const prev = this.last[m]; if (prev && this.beams.includes(prev)) prev.next = b;   // следующий луч той же клавиши — снизу
      this.last[m] = b; this.beams.push(b); this.held[m] = b;
      if (this.o.sparks === 5) this._burst(b);
    }
    // фонтан блёсток в момент удара: искры вылетают из основания вверх веером, тормозят, мерцают и гаснут
    _burst(b) {
      const P = this.pts.burst = this.pts.burst || [], R = Math.random, n = Math.round((40 + 50 * b.vel / 127) * this.o.fxAmount);
      for (let i = 0; i < n && P.length < 3000; i++) {
        const a = (R() - .5) * 1.5, sp = 70 + R() * 230;
        P.push({ x: b.x + (R() - .5) * b.hw * 1.4, y: 2 + R() * 6, vx: Math.sin(a) * sp, vy: Math.cos(a) * sp, age: 0, life: .45 + R() * 1.1, c: b.lin, ph: R() * 6.28, sz: 5 + R() * 6, inten: .6 + .4 * b.vel / 127 });
      }
    }
    _noteOff(m) { const b = this.held[m]; if (!b) return; b.t1 = this.time; this.held[m] = null; }

    // Разгон (riseTime > 0): пока клавиша зажата, нота растёт с обычной скоростью (speed) — как без разгона;
    // после отпускания вся нота целиком плавно ускоряется вверх, начиная с той же скорости (без скачка),
    // так что до верха зоны долетает примерно за riseTime с. Всё считается от времени каждый кадр — без рывков.
    _rise() { const o = this.o, T = o.riseTime, H = this.H || 800, v0 = o.speed; return { v0, a: Math.max(2 * (H - v0 * T) / (T * T), .6 * v0 / T) }; }   // ускорение всегда заметное, даже если и так успевает
    // верх и низ луча над клавишами (низ — только у отпущенной; у зажатой он под линией клавиш)
    _ends(b) {
      const o = this.o, now = this.time;
      if (b.t1 == null) return { top: o.speed * Math.max(now - b.t0, 0), fly: null };   // зажата: в обоих режимах растёт со скоростью полёта
      // отпущена: закон полёта (равномерно или с разгоном, скорость) запоминается в момент отпускания — если потом сменить режим
      // или скорость, уже летящие ноты летят как летели, без рывка; новое касается только новых нот
      if (!b.fm) b.fm = o.riseTime > 0 ? Object.assign({ rt: o.riseTime }, this._rise()) : { rt: 0, v0: o.speed, a: 0 };
      const F = b.fm, tau = Math.max(now - b.t1, 0), s = F.v0 * tau + .5 * F.a * tau * tau;
      return { top: F.v0 * Math.max(b.t1 - b.t0, 0) + s, fly: s };
    }
    // ширина луча по клавише: у белых шире, у чёрных уже
    _hw(k) { const P = this.piano; return clamp((k.b && this.o.blackW != null ? P.ww * this.o.blackW : (k.w || P.ww)) * .5 * this.o.width, 2.5, 90); }
    _tick(dt) {
      this.time += dt; this._dt = dt;
      const H = this.H || 800;
      // окно сменило размер (полный экран, развернуть) или раскладку клавиш: лучи встают над своими клавишами заново —
      // иначе уже летящие и зажатые лучи оставались на старых пикселях, то есть над соседними клавишами
      const P = this.piano, key = P.w + ':' + P.lo + ':' + P.hi + ':' + this.o.width + ':' + this.o.blackW;
      if (P.keys && key !== this._layKey) {
        this._layKey = key;
        for (const b of this.beams) { const k = P.keys[b.m]; if (k) { b.x = k.cx; b.hw = this._hw(k); } }
      }
      this.beams = this.beams.filter(b => b.t1 == null || this._ends(b).fly < H + 120);
    }

    /* ---------- буферы постобработки ---------- */
    _target(w, h) {
      const gl = this.gl, t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (this.hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return { t, f, w, h };
    }
    _resize(cw, ch) {
      const gl = this.gl;
      const free = r => { if (r) { gl.deleteTexture(r.t); gl.deleteFramebuffer(r.f); } };
      free(this.scene); (this.levels || []).forEach(free);
      this.scene = this._target(cw, ch);
      if (this.hdr && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { this.hdr = false; free(this.scene); this.scene = this._target(cw, ch); }
      this.levels = [];
      let w = cw, h = ch;
      for (let i = 0; i < 7; i++) { w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); this.levels.push(this._target(w, h)); if (w <= 8 || h <= 8) break; }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    _glyphs() {
      const gl = this.gl, cv = document.createElement('canvas'); cv.width = 128; cv.height = 64;
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.font = '52px "Segoe UI Symbol", serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('♪', 32, 34); g.fillText('♫', 96, 34);
      this.glyph = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.glyph);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    _attr(loc, buf, size, stride, off) {
      const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, off * 4);
    }
    _quadDraw() { const gl = this.gl; this._attr(0, this.quad, 2, 2, 0); gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }

    /* ---------- украшения: частицы, ленты, молнии ---------- */
    _fx(geo, H) {
      const o = this.o, dt = this._dt || .016, t = this.time, R = Math.random, amt = o.fxAmount;
      const PB = this.ptBuf, SB = this.stBuf; PB.n = 0; SB.n = 0;
      {                                                                  // блёстки вспышки (режим искр 5): живут сами по себе, пока нота зажата — подсыпаются понемногу
        const P = this.pts.burst = this.pts.burst || [], R = Math.random;
        if (o.sparks === 5) for (const g of geo) if (g.held) {
          const b = g.b; b.accB = (b.accB || 0) + 9 * dt * o.fxAmount;
          while (b.accB >= 1 && P.length < 3000) { b.accB -= 1; const a = (R() - .5) * 1.1, sp = 40 + R() * 120; P.push({ x: b.x + (R() - .5) * b.hw, y: 3, vx: Math.sin(a) * sp, vy: Math.cos(a) * sp, age: 0, life: .5 + R() * .8, c: b.lin, ph: R() * 6.28, sz: 3 + R() * 3, inten: .5 }); }
        }
        for (let i = P.length - 1; i >= 0; i--) {
          const p = P[i]; p.age += dt;
          if (p.age >= p.life) { P[i] = P[P.length - 1]; P.pop(); continue; }
          const k = p.age / p.life, damp = Math.exp(-dt * 2.4);
          p.vx *= damp; p.vy = p.vy * damp + 18 * dt; p.x += (p.vx + Math.sin(t * 4 + p.ph) * 10) * dt; p.y += p.vy * dt;
          const fl = .7 + .3 * Math.sin(t * 22 + p.ph * 7), wk = .6 * (1 - k);
          PB.need(1); const A = PB.a, j = PB.n * 9; A[j] = p.x; A[j + 1] = p.y; A[j + 2] = p.c[0] + (1 - p.c[0]) * wk; A[j + 3] = p.c[1] + (1 - p.c[1]) * wk; A[j + 4] = p.c[2] + (1 - p.c[2]) * wk; A[j + 5] = Math.pow(1 - k, 1.2) * 3 * fl * p.inten; A[j + 6] = p.sz * (1 - .4 * k); A[j + 7] = 0; A[j + 8] = 0; PB.n++;
        }
      }
      const types = String(o.fx || 'none').split('+');
      const pt = (x, y, c, a, size, kind, rot) => { PB.need(1); const A = PB.a, i = PB.n * 9; A[i] = x; A[i + 1] = y; A[i + 2] = c[0]; A[i + 3] = c[1]; A[i + 4] = c[2]; A[i + 5] = a; A[i + 6] = size; A[i + 7] = kind; A[i + 8] = rot; PB.n++; };
      const vtx = (x, y, c, a, ac) => { const A = SB.a, i = SB.n * 7; A[i] = x; A[i + 1] = y; A[i + 2] = c[0]; A[i + 3] = c[1]; A[i + 4] = c[2]; A[i + 5] = a; A[i + 6] = ac; SB.n++; };
      // полилиния: точки (x, y, полуширина, яркость) копятся в общем буфере tp(), strip() превращает их в полосу из треугольников
      // с нормалями в точках (без щелей на изгибах). Без временных массивов на каждую точку — нет подёргиваний от сборщика мусора.
      let TP = this._tp || (this._tp = new Float32Array(4096)), tn = 0;
      const tp = (x, y, w, a) => { if (tn * 4 + 4 > TP.length) { const na = new Float32Array(TP.length * 2); na.set(TP); TP = this._tp = na; } const i = tn * 4; TP[i] = x; TP[i + 1] = y; TP[i + 2] = w; TP[i + 3] = a; tn++; };
      let nX = 0, nY = 0;
      const nrm = (i, n) => { const a = Math.max(0, i - 1) * 4, b = Math.min(n - 1, i + 1) * 4, tx = TP[b] - TP[a], ty = TP[b + 1] - TP[a + 1], l = Math.hypot(tx, ty) || 1; nX = -ty / l; nY = tx / l; };
      const strip = c => {
        const n = tn; tn = 0; if (n < 2) return; SB.need((n - 1) * 6);
        nrm(0, n); let px = nX, py = nY;
        for (let i = 0; i < n - 1; i++) {
          nrm(i + 1, n);
          const p = i * 4, q = p + 4, pw = TP[p + 2], qw = TP[q + 2];
          const ax = TP[p] + px * pw, ay = TP[p + 1] + py * pw, bx = TP[p] - px * pw, by = TP[p + 1] - py * pw;
          const cx = TP[q] + nX * qw, cy = TP[q + 1] + nY * qw, dx = TP[q] - nX * qw, dy = TP[q + 1] - nY * qw;
          vtx(ax, ay, c, TP[p + 3], 1); vtx(bx, by, c, TP[p + 3], -1); vtx(cx, cy, c, TP[q + 3], 1);
          vtx(bx, by, c, TP[p + 3], -1); vtx(dx, dy, c, TP[q + 3], -1); vtx(cx, cy, c, TP[q + 3], 1);
          px = nX; py = nY;
        }
      };
      const MW = this._mw || (this._mw = [0, 0, 0]);       // цвет «в белое» — общий временный массив: pt() и strip() сразу копируют его
      const mixW = (c, k) => { MW[0] = c[0] + (1 - c[0]) * k; MW[1] = c[1] + (1 - c[1]) * k; MW[2] = c[2] + (1 - c[2]) * k; return MW; };
      const CFG = { particles: [14, 1.7], embers: [18, 1.4], wisps: [4, 3.4], notes: [3, 2.6], petals: [5, 3.2], plexus: [9, 2.4] };
      const sd = o.fxSide == null ? 1 : Math.max(0, Math.min(1, +o.fxSide)), sv = .2 + .8 * sd, sw = .35 + .65 * sd;   // разлёт в стороны: 0 — вверх вдоль луча, 1 — веером
      for (const type of types) {
        const cfg = CFG[type];
        if (cfg) {
          const P = this.pts[type] = this.pts[type] || [], accK = 'acc_' + type;
          for (const g of geo) {
            const b = g.b, y0 = Math.max(g.yb, 0), y1 = Math.min(g.top, H); if (y1 <= y0 + 2) continue;
            b[accK] = (b[accK] || 0) + cfg[0] * amt * dt * (g.held ? 1 : .55) * (.4 + Math.min(1, (y1 - y0) / 120));
            while (b[accK] >= 1 && P.length < 2400) {
              b[accK] -= 1;
              const atTop = (type === 'embers' || type === 'notes') && R() < .55, side = R() < .5 ? -1 : 1;
              const out = type === 'wisps' || type === 'particles' || type === 'plexus';
              const p = { x: b.x + (out ? side * b.hw * (1 + R() * .9) * (.6 + .4 * sd) : (R() * 2 - 1) * b.hw * .9), y: atTop ? y1 - R() * 12 : y0 + R() * (y1 - y0), vx: 0, vy: 0, age: 0, life: cfg[1] * (.6 + R() * .8), c: b.lin, ph: R() * 6.28, side, g: R(), inten: (1 - o.velBright) + o.velBright * b.vel / 127 };
              if (type === 'particles') { p.vy = 14 + R() * 26; p.vx = side * (4 + R() * 10) * sv; p.sz = 9 + R() * 6; }
              else if (type === 'embers') { p.vy = 46 + R() * 80; p.vx = (R() - .5) * 26 * sv; p.sz = 6 + R() * 4; }
              else if (type === 'wisps') { p.vy = 9 + R() * 14; p.sz = 18 + R() * 12; }
              else if (type === 'notes') { p.vy = 32 + R() * 30; p.sz = 18 + R() * 8; p.kind = R() < .5 ? 2 : 3; }
              else if (type === 'petals') { p.vy = 8 + R() * 18; p.vx = side * (14 + R() * 24) * sv; p.sz = 11 + R() * 5; }
              else { p.vy = 10 + R() * 22; p.vx = side * (6 + R() * 12) * sv; p.sz = 7 + R() * 3; }
              P.push(p);
            }
          }
          for (let i = P.length - 1; i >= 0; i--) {
            const p = P[i]; p.age += dt;
            if (p.age >= p.life) { P[i] = P[P.length - 1]; P.pop(); continue; }
            const k = p.age / p.life, a = Math.pow(Math.sin(Math.min(1, k) * Math.PI), .8), fl = .78 + .22 * Math.sin(t * 13 + p.ph * 5);
            if (type === 'wisps') { p.x += (Math.sin(t * 1.4 + p.ph) * 18 * sw + p.side * 4 * sd) * dt; p.y += p.vy * dt; }
            else if (type === 'particles') { p.x += (p.vx + Math.sin(t * 3 + p.ph) * 14 * sw) * dt; p.y += p.vy * dt; p.vx *= 1 - dt * .4; }
            else if (type === 'embers') { p.x += (p.vx + Math.sin(t * 5 + p.ph) * 22 * sw) * dt; p.y += p.vy * dt; p.vy *= 1 - dt * .35; }
            else if (type === 'notes') { p.x += Math.sin(t * 2.2 + p.ph) * 22 * sw * dt; p.y += p.vy * dt; }
            else if (type === 'petals') { p.x += (p.vx + Math.sin(t * 1.6 + p.ph) * 20 * sw) * dt; p.y += (p.vy + Math.sin(t * 2.3 + p.ph) * 10) * dt; p.vx *= 1 - dt * .3; }
            else { p.x += (p.vx + Math.sin(t * 2 + p.ph) * 10 * sw) * dt; p.y += p.vy * dt; }
            const I = a * p.inten;
            if (type === 'particles') pt(p.x, p.y, mixW(p.c, .45), I * 1.5 * fl, p.sz, 0, 0);
            else if (type === 'embers') pt(p.x, p.y, mixW(p.c, .75 * (1 - k)), I * 1.9 * fl, p.sz * (.8 + .5 * k), 0, 0);
            else if (type === 'wisps') pt(p.x, p.y, mixW(p.c, .3), I * .55, p.sz, 0, 0);
            else if (type === 'notes') pt(p.x, p.y, mixW(p.c, .5), I * 1.2, p.sz, p.kind, Math.sin(t * 2 + p.ph) * .3);
            else if (type === 'petals') pt(p.x, p.y, mixW(p.c, .4), I * .9, p.sz, 1, p.ph + t * (1 + p.g * 2));
            else pt(p.x, p.y, mixW(p.c, .4), I * 1.1 * fl, p.sz, 0, 0);
          }
          if (type === 'plexus') {
            const L = Math.min(P.length, 240);
            for (let i = 0; i < L; i++) for (let j = i + 1; j < L; j++) {
              const a = P[i], c = P[j], dx = a.x - c.x, dy = a.y - c.y, d2 = dx * dx + dy * dy;
              if (d2 < 3600) {
                const al = (1 - d2 / 3600) * .45 * Math.min(1, Math.sin(a.age / a.life * 3.14) * Math.sin(c.age / c.life * 3.14) * 2);
                tp(a.x, a.y, .9, al); tp(c.x, c.y, .9, al); strip(mixW(a.c, .4));
              }
            }
          }
          continue;
        }
        if (type === 'swirl') {                                          // две ленты вокруг луча: передняя половина витка ярче и толще задней
          for (const g of geo) {
            const b = g.b, y0 = Math.max(g.yb, 0), y1 = Math.min(g.top, H), Lb = y1 - y0; if (Lb < b.hw * 4.5) continue;   // на коротких блоках вихря нет, как в PianoGlow
            const I = ((1 - o.velBright) + o.velBright * b.vel / 127) * Math.min(1, (Lb - b.hw * 4.5) / (b.hw * 4)), c = mixW(b.lin, .35).slice();
            for (let s = 0; s < 2; s++) {
              for (let y = y0; y <= y1; y += 3) {
                const a = y * .045 - t * 4 + s * Math.PI + b.seed, dep = Math.cos(a), front = Math.max(dep, 0);
                const taper = Math.min(1, (y - y0) / 14, (y1 - y) / 14);
                tp(b.x + Math.sin(a) * b.hw * 1.18, y, 1.1 + 1.6 * front, (.12 + .72 * front) * taper * I);
              }
              strip(c);
            }
          }
        } else if (type === 'lightning') {                               // разряды из боков луча
          for (const g of geo) {
            const b = g.b, y0 = Math.max(g.yb, 0), y1 = Math.min(g.top, H); if (y1 <= y0 + 10) continue;
            if (!b.bolt || t - b.boltT > .07) {
              b.boltT = t; b.bolt = [];
              const n = 1 + Math.floor((y1 - y0) / 110);
              for (let i = 0; i < n; i++) {
                const side = R() < .5 ? -1 : 1; let X = b.x + side * b.hw, Y = y0 + R() * (y1 - y0); const pts = [[X, Y, .9, 1]];
                const len = 3 + Math.floor(R() * 4);
                for (let k = 0; k < len; k++) { X += side * (5 + R() * 13); Y += (R() - .5) * 24; pts.push([X, Y, .9 * (1 - k / len * .6), 1 - k / len * .7]); }
                b.bolt.push(pts);
              }
            }
            const c = mixW(b.lin, .6);
            for (const pts of b.bolt) { for (const q of pts) tp(q[0], Math.min(q[1], y1), q[2], q[3] * 2.2); strip(c); }
          }
        }
      }
    }

    /* ---------- кадр ---------- */
    _draw() {
      const P = this.piano, o = this.o, gl = this.gl, c = this.canvas;
      if (!P.keys) return;
      const w = P.w, el = P.el.getBoundingClientRect();
      // высота холста — ступенями по 64 px (лишнее уходит выше края экрана и не видно): пока тянут высоту клавиш,
      // холст и буферы свечения пересоздаются раз в несколько кадров, а не в каждом — без подтормаживаний
      const H = Math.ceil(clamp(el.top, 160, o.maxHeight) / 64) * 64, dpr = Math.min(o.maxDpr, root.devicePixelRatio || 1);
      this.H = H;
      const cw = Math.max(1, Math.round(w * dpr)), ch = Math.max(1, Math.round(H * dpr));
      if (c.width !== cw || c.height !== ch || !this.scene) { c.width = cw; c.height = ch; this._resize(cw, ch); }
      if (this._H !== H) { c.style.top = -H + 'px'; c.style.height = H + 'px'; this._H = H; }
      const st = o.style === -2 ? (FOLLOW[P.o.overlay] != null ? FOLLOW[P.o.overlay] : 2) : o.style;
      const anyPts = Object.keys(this.pts).some(k => this.pts[k].length);
      if (st === -1 || (!this.beams.length && !anyPts)) {
        if (!this._blank) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, cw, ch); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); this._blank = true; }
        if (st === -1) this.pts = {};
        return;
      }
      this._blank = false;
      const life = this.pedal ? o.trailPedal : o.trail, enc = this.hdr ? 1 : .25;
      // геометрия лучей
      const minLen0 = o.minLen;                                         // по умолчанию — чуть больше ширины самого луча (как в PianoGlow: быстрый проход даёт почти квадратные блоки)
      const geo = this.beams.map(b => {
        // Пока клавиша зажата, низ спрятан под линией клавиш, а верх растёт: луч выходит из пианино.
        // Длина луча = длительность × скорость, но не меньше минимальной: короткое касание (например, когда ведёшь мышью
        // по клавишам) даёт нормальный луч, а не тонкую полоску. Если нота короче минимума, луч после отпускания
        // ещё выходит из клавиш, пока не наберёт минимальную длину, и только потом отрывается. В полёте длина не меняется.
        // Верх луча всегда летит с одной скоростью — и пока клавиша зажата, и после отпускания (раньше зажатый луч рос в 1/lenScale раз медленнее).
        // «Длина» (lenScale) задаёт только длину: при lenScale < 1 низ луча отрывается от клавиш ещё во время удержания.
        const held = b.t1 == null, base = -b.hw * 2.2, ends = this._ends(b), top = ends.top;
        let yb;
        if (held) yb = base;                                            // зажата: низ на клавише, луч растёт вместе с нажатием
        else {
          // отпущена: луч летит целиком, с той длиной, какую имел в момент отпускания, и не укорачивается;
          // длина = время нажатия × скорость (без запаса под клавишами: он скрыт и не нужен в полёте); короткий тап не короче 6/5 от 50 мс
          const press = Math.max(b.t1 - b.t0, 0);
          if (b.fm.rt > 0) yb = Math.min(Math.max(ends.fly, base), top - Math.max(b.hw * 1.2, 8));   // с разгоном: нота летит целиком; короткий тап — не тоньше 0,6 ширины
          else { const sp = b.fm.v0, d = Math.max(press * sp, MIN_NOTE_S * sp * 6 / 5); yb = Math.max(top - d, base); }
        }
        if (minLen0 != null) yb = Math.min(yb, top - minLen0);
        if (o.minLenK > 0 && !held) yb = Math.min(yb, top - o.minLenK * 2 * b.hw);   // короткая нота не ниже доли своей ширины (в Clavier — почти квадрат)
        // лучи одной клавиши никогда не накладываются друг на друга (иначе двойной контур и «грязная» текстура):
        // низ прежнего луча всегда выше верха следующего (слитно — внахлёст только на скругление углов) или с зазором, если раздельно
        // раздельно: быстрое повторное нажатие той же клавиши даёт два отдельных скруглённых луча с небольшим зазором,
        // а не один «сломанный» луч со швом (без обводки шов читался как дефект)
        const seam = false;
        if (b.next) { const nTop = this._ends(b.next).top, gap = o.join ? -Math.min(b.hw * .55, 7) : Math.min(6, Math.max(3, b.hw * .2)); if (nTop + gap >= yb - .5) yb = nTop + gap; }
        if (b.next && top - yb < 1) return null;                         // прежний луч целиком «съеден» новым — не рисуем
        return { b, held, yb, top: Math.max(top, yb + 1), seam };
      }).filter(Boolean);
      // чёрная клавиша поверх уже заполненного: если лучи обеих соседних белых закрывают её по всей высоте, её луч ничего не добавляет
      const covers = (g, midi) => geo.some(g2 => g2.b.m === midi && g2.yb <= g.yb + 2 && g2.top >= g.top - 2);
      const draw = geo.length > this.maxb ? geo.slice().sort((a, b2) => (b2.held - a.held) || (b2.b.t0 - a.b.t0)).slice(0, this.maxb) : geo;
      let n = 0, x0 = 1e9, x1 = -1e9, y1 = 0;
      const seamTop = new Set(); for (const g of geo) if (g.seam) seamTop.add(g.b.next);
      for (const g of draw) {
        const b = g.b, k = P.keys[b.m];
        const inten = (1 - o.velBright) + o.velBright * b.vel / 127;
        const j = n * 4, Af = this.Af, Bf = this.Bf, Cf = this.Cf;
        Af[j] = b.x; Af[j + 1] = g.yb; Af[j + 2] = g.top; Af[j + 3] = b.hw;
        Bf[j] = b.lin[0]; Bf[j + 1] = b.lin[1]; Bf[j + 2] = b.lin[2]; Bf[j + 3] = inten;
        Cf[j] = this.time - b.t0; Cf[j + 1] = g.held ? -1 : this.time - b.t1; Cf[j + 2] = b.seed + (g.seam ? 100 : 0) + (seamTop.has(b) ? 200 : 0) + (k && k.b ? 400 : 0);   // флаги шва: 100 — прямой низ, 200 — прямой верх Cf[j + 3] = life;
        // как далеко луч влияет на соседние пиксели: широко — только когда включены корона/пятно/озеро у основания
        const wideFx = o.sparks > 0 || o.head > 0 || o.lake > 0;
        const reach = wideFx && (g.held || this.time - b.t1 < .5) ? b.hw * 7 + 175 : b.hw + 36;
        x0 = Math.min(x0, b.x - reach); x1 = Math.max(x1, b.x + reach); y1 = Math.max(y1, g.top + 36, 240);
        this.reachF[n] = reach; this.topF[n] = g.top;
        n++;
      }
      // «слитно»: между лучами соседних белых клавиш — невидимая перемычка там, где их высоты перекрываются. Контур строится
      // по объединению фигур, и без перемычки шов двух касающихся лучей лежит у самого края каждого — по нему рисовалась
      // обводка, и белые выглядели отдельными. С перемычкой шов уходит глубоко внутрь, остаётся один общий контур
      if (o.join && n < this.maxb) {
        if (this._wIdxKey !== P.lo + ':' + P.hi) { this._wIdxKey = P.lo + ':' + P.hi; this._wIdx = {}; let wi = 0; for (let m = P.lo; m <= P.hi; m++) { const kk = P.keys[m]; if (kk && !kk.b) this._wIdx[m] = wi++; } }
        const W = this._wIdx, whites = draw.filter(g => W[g.b.m] != null);
        for (const g1 of whites) for (const g2 of whites) {
          if (n >= this.maxb) break;
          if (W[g2.b.m] !== W[g1.b.m] + 1) continue;
          const yb = Math.max(g1.yb, g2.yb), top = Math.min(g1.top, g2.top); if (top - yb < 2) continue;
          const j = n * 4, Af = this.Af, Bf = this.Bf, Cf = this.Cf, x = (g1.b.x + g2.b.x) / 2;
          Af[j] = x; Af[j + 1] = yb; Af[j + 2] = top; Af[j + 3] = (g2.b.x - g1.b.x) / 2;
          for (let c = 0; c < 3; c++) Bf[j + c] = (g1.b.lin[c] + g2.b.lin[c]) / 2;
          Bf[j + 3] = (1 - o.velBright) + o.velBright * (g1.b.vel + g2.b.vel) / 254;
          Cf[j] = 99; Cf[j + 1] = 99; Cf[j + 2] = 300; Cf[j + 3] = 0;           // без вспышки и свечения у основания, углы прямые
          this.reachF[n] = (g2.b.x - g1.b.x) / 2 + 36; this.topF[n] = top;
          n++;
        }
      }
      this._fx(geo, H);

      // 1. сцена (HDR)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.scene.f); gl.viewport(0, 0, cw, ch);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.BLEND);
      if (n > 0) {
        const B = this.P.beam, U = B.U; gl.useProgram(B.p);
        x0 = Math.max(0, x0); x1 = Math.min(w, x1); y1 = Math.min(H, y1);
        gl.uniform4f(U.uRect, x0, x1, 0, y1); gl.uniform2f(U.uView, w, H);
        gl.uniform1f(U.uTime, this.time); gl.uniform1f(U.uOutline, st === GLASS ? 2 : Math.min(o.outline, 1)); gl.uniform1f(U.uRim, o.rim);
        gl.uniform1f(U.uShine, o.shine); gl.uniform1f(U.uNeon, o.neon ? 1 : 0); if (U.uCrisp) gl.uniform1f(U.uCrisp, Math.max(0, Math.min(1, +o.crisp || 0))); gl.uniform1f(U.uKeyW, P.ww); gl.uniform1f(U.uMerge, o.merge); gl.uniform1f(U.uFade, o.fade);
        gl.uniform1f(U.uSparks, o.sparks); gl.uniform1f(U.uHead, o.head); gl.uniform1f(U.uLake, o.lake); gl.uniform1f(U.uTrail, o.trailGlow);
        gl.uniform1f(U.uHGrad, o.colorBy === 'height' ? 1 : 0); gl.uniform1f(U.uHGSpan, o.hgradSpan);
        if (o.colorBy === 'height') gl.uniform3fv(U.uHG, this._hgLin());
        gl.uniform1f(U.uPx, 1 / dpr); gl.uniform1f(U.uEnc, enc); const wk = ((P.list || []).find(k => !k.b) || {}).w || P.ww, gapW = Math.max(0, P.ww - wk * o.width);   // зазор между соседними белыми лучами, px
        gl.uniform1f(U.uKU, !o.join ? .5 : Math.max(o.width >= .97 ? 8 + 14 * o.merge : 2.5, gapW * 2.4 + 3));   // слитно: радиус перекрывает этот зазор — белые сливаются в одну фигуру
        gl.uniform1f(U.uJoin, o.join ? 1 : 0);
        // Рисуем вертикальными полосами: каждому пикселю достаются только лучи рядом, а не все на экране.
        // Иначе при сотнях лучей (мышью по клавишам) шейдер перебирал их все в каждом пикселе — нагрузка на видеокарту росла в разы.
        const SW = 112, Af = this.Af, Bf = this.Bf, Cf = this.Cf, sA = this.sAf, sB = this.sBf, sC = this.sCf;
        for (let sx = Math.floor(x0 / SW) * SW; sx < x1; sx += SW) {
          const sx1 = sx + SW; let m = 0, sy1 = 0;
          for (let k = 0; k < n; k++) {
            const bx = Af[k * 4], r = this.reachF[k];
            if (bx + r <= sx || bx - r >= sx1) continue;
            sA.set(Af.subarray(k * 4, k * 4 + 4), m * 4); sB.set(Bf.subarray(k * 4, k * 4 + 4), m * 4); sC.set(Cf.subarray(k * 4, k * 4 + 4), m * 4);
            sy1 = Math.max(sy1, this.topF[k] + 36, 240); m++;
          }
          if (!m) continue;
          gl.uniform4f(U.uRect, Math.max(sx, x0), Math.min(sx1, x1), 0, Math.min(H, sy1));
          gl.uniform4fv(U.uA, sA, 0, m * 4); gl.uniform4fv(U.uB, sB, 0, m * 4); gl.uniform4fv(U.uC, sC, 0, m * 4); gl.uniform1i(U.uN, m);   // только занятая часть массивов
          this._quadDraw();
        }
      }
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      if (this.ptBuf.n) {
        const Pp = this.P.pt; gl.useProgram(Pp.p); this.ptBuf.upload();
        gl.uniform2f(Pp.U.uView, w, H); gl.uniform1f(Pp.U.uDpr, dpr); gl.uniform1f(Pp.U.uMaxPt, this.maxPt); gl.uniform1f(Pp.U.uEnc, enc);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.glyph); gl.uniform1i(Pp.U.uGlyph, 0);
        this._attr(0, this.ptBuf.b, 2, 9, 0); this._attr(1, this.ptBuf.b, 4, 9, 2); this._attr(2, this.ptBuf.b, 3, 9, 6);
        gl.drawArrays(gl.POINTS, 0, this.ptBuf.n);
      }
      if (this.stBuf.n) {
        const S = this.P.st; gl.useProgram(S.p); this.stBuf.upload();
        gl.uniform2f(S.U.uView, w, H); gl.uniform1f(S.U.uEnc, enc);
        this._attr(0, this.stBuf.b, 2, 7, 0); this._attr(1, this.stBuf.b, 4, 7, 2); this._attr(2, this.stBuf.b, 1, 7, 6);
        gl.drawArrays(gl.TRIANGLES, 0, this.stBuf.n);
      }
      gl.disable(gl.BLEND);

      // 2. свечение: уменьшаем цепочкой, потом собираем обратно с мягким шатровым фильтром
      const L = this.levels, D = this.P.down, Up = this.P.up;
      gl.useProgram(D.p); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(D.U.uSrc, 0);
      let src = this.scene;
      for (let i = 0; i < L.length; i++) {
        const dst = L[i]; gl.bindFramebuffer(gl.FRAMEBUFFER, dst.f); gl.viewport(0, 0, dst.w, dst.h);
        gl.bindTexture(gl.TEXTURE_2D, src.t); gl.uniform2f(D.U.uTexel, 1 / src.w, 1 / src.h); gl.uniform1f(D.U.uKaris, i === 0 ? 1 : 0); gl.uniform1f(D.U.uThr, .32 * enc); gl.uniform1f(D.U.uKnee, .22 * enc);
        this._quadDraw(); src = dst;
      }
      gl.useProgram(Up.p); gl.uniform1i(Up.U.uSrc, 0); gl.uniform1f(Up.U.uRadius, o.glow * (o.neon ? 1.5 : 1) * (1 - .6 * (+o.crisp || 0)));
      gl.enable(gl.BLEND); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); gl.blendColor(0, 0, 0, .68);
      for (let i = L.length - 2; i >= 0; i--) {
        const dst = L[i], s2 = L[i + 1]; gl.bindFramebuffer(gl.FRAMEBUFFER, dst.f); gl.viewport(0, 0, dst.w, dst.h);
        gl.bindTexture(gl.TEXTURE_2D, s2.t); gl.uniform2f(Up.U.uTexel, 1 / s2.w, 1 / s2.h);
        this._quadDraw();
      }
      gl.disable(gl.BLEND);

      // 3. сборка: сцена + свечение → ACES → гамма
      const Cp = this.P.comp; gl.useProgram(Cp.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, cw, ch);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.scene.t); gl.uniform1i(Cp.U.uScene, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, L[0].t); gl.uniform1i(Cp.U.uBloom, 1);
      gl.uniform1f(Cp.U.uBloomK, (1.1 * o.halo + (o.neon ? 1.3 : 0)) * (1 - .7 * (+o.crisp || 0))); gl.uniform1f(Cp.U.uExp, o.bright * (o.neon ? 1.2 : 1)); gl.uniform1f(Cp.U.uDec, 1 / enc);   // неон — сильное свечение вокруг лучей
      this._quadDraw();
      gl.activeTexture(gl.TEXTURE0);
    }

    _frame(ts) {
      this._raf = requestAnimationFrame(this._frame);
      const dt = Math.min(.05, Math.max(0, (ts - this._last) / 1000)); this._last = Math.max(ts, this._last);
      this._tick(dt); if (this._ready()) this._draw();
    }
    // все программы собраны? Пока нет — лучи не рисуются (ноты считаются как обычно). Сборка не удалась — лучи выключаются, остальное работает
    _ready() {
      if (this._dead) return false;
      try {
        if (!this._ok) { for (const k in this.P) if (k !== 'beam' && !finish(this.gl, this.P[k], this.PAR)) return false; this._ok = true; }
        const P = this.piano, o = this.o, st = o.style === -2 ? (FOLLOW[P.o.overlay] != null ? FOLLOW[P.o.overlay] : 2) : o.style;
        if (st < 0) return true;                                        // лучи выключены — программа не нужна
        const sv = st === GLASS ? 0 : st;
        let B = this._beamProgs.get(sv);
        if (!B) { B = program(this.gl, VS_BEAM, makeFS(this.maxb, sv), ['aC']); this._beamProgs.set(sv, B); }
        if (finish(this.gl, B, this.PAR)) this.P.beam = B;
        return !!this.P.beam;                                           // новый стиль ещё собирается — пока рисуем прежним
      } catch (e) { this._dead = true; console.error(e.message); return false; }
    }
  }

  GlowBeams.STYLES = STYLES;
  GlowBeams.SPARKS = SPARKS;
  GlowBeams.FOLLOW = FOLLOW;
  GlowBeams.DEFAULTS = DEFAULTS;
  root.GlowBeams = GlowBeams;
  if (typeof module !== 'undefined' && module.exports) module.exports = GlowBeams;
})(typeof window !== 'undefined' ? window : globalThis);

/* ═════════════════════════════ GlowSparks ═════════════════════════════ */
/* glow-sparks.js — искры, пыль и туман над нотами для GlowPiano. Отдельный файл: пианино о нём ничего не знает.
   Сам следит за piano.noteOn / noteOff (как лучи), цвет берёт у ноты — то есть у неона, если у неона своя палитра,
   силу нажатия — из noteOn. Все частицы только поднимаются и плавно тают к верху, вниз ничего не падает.

   Подключение (после glow-piano.js; неон и лучи — по желанию):
     const sparks = new GlowSparks(piano);
     sparks.set({ fog: 1.4, glitter: 1 });
     sparks.destroy();

   Холст выходит за верх контейнера пианино (как у лучей) — у контейнера не должно быть overflow: hidden.
   Слои: вспышка удара, искры, пыль, туман от нот, стелющийся туман вдоль линии, блёстки, завитки, кольцо удара.
   Рисуется всё на видеокарте (WebGL2): частицы — пачкой за один вызов, дым и сияние считаются в малых буферах,
   поэтому даже частая игра не нагружает процессор. Физика частиц — на процессоре, как раньше.
*/
(function (root) {
  'use strict';

  const DEFAULTS = {
    on: true,
    amount: 1,         // общая плотность всех частиц
    // цвет
    colorMode: 0,      // 0 — цвет ноты (неон / палитра пианино), 1 — свой цвет
    color: '#ff7a22',  // свой цвет для colorMode 1
    hue: 0,            // сдвиг оттенка частиц относительно цвета ноты, °
    hot: .35,           // насколько горячие частицы уходят в белый
    variety: .5,       // разброс оттенка от удара к удару
    // вспышка удара
    flash: .7, flashSize: .8, column: .06,
    // искры
    sparks: .6, held: .7, sparkSpeed: 1.5, spread: 11, sparkLife: 1.3, sparkLen: 1, sparkSize: 1.2, turb: .5, drag: .8, rise: .9,
    // пыль и угольки
    embers: .5, emberSize: 1.1,
    // туман
    fog: .6, fogSize: .6, fogRise: 1.4, groundFog: .7,
    fogLife: .6, fogTurb: .6, fogStreak: .5, fogBand: .7,   // время жизни, завихрения, «языки», высота стелющейся полосы
    // блёстки и завитки (как во втором видео)
    glitter: .8, swirl: .5, wisps: 0,
    // блёстки: вид и физика
    glStyle: 0,        // 0 мягкие блики, 1 звёздочки, 2 кристаллы, 3 смесь
    glSize: 1, glSizeVar: .6, glSpeed: 1.4, glSpread: 45, glLife: 2.6, glTwinkle: 1, glSoft: .5, glGlow: .3, glWhite: .6, glRise: 2.2, glDrag: 1, windStart: .35,
    // завитки: короткие, у самой ноты
    // у каждого слоя своя яркость и высота таяния (0 — как «Где тают» в общих)
    rayRes: 2, rayDot: 1, sparkEase: .18, sparkTail: 1, fogBright: 1, columnH: 1, waveSize: 1, lean: 24, leanSide: 0, sparkBright: 1, sparkFade: 0, emberBright: 1, emberSpeed: 1, emberLife: 1, emberFade: 0, glBright: 1, glFade: 0, wispBright: 1, flashLine: .7, waveLife: 1,
    wispLen: 22, wispSpeed: .75, wispLife: .9, wispWidth: 1, wispCurl: 1, wispReach: .38,
    // ветер для блёсток: после вылета их сдувает в сторону и они тают на лету
    wind: .6, windDir: 30, windGust: .6,   // сила, угол от вертикали (° вправо), порывистость
    // кольцо удара
    wave: 0, waveAt: 105,
    // лучи частиц — «северное сияние»: свет частиц размазывается полосами под углом и плавно тает
    rays: .12, rayLen: .6, rayAngle: -30, raySpread: 40, rayLinger: .3,
    // высота и таяние
    height: 1,         // как высоко всё взлетает
    fadeAt: .9,        // доля высоты зоны, к которой всё полностью растаяло
    // сила нажатия
    vel: .75,          // общее влияние силы на количество, высоту, размер и белизну
    velCurve: 1.2,
    // общее
    glow: .35,         // ореол
    // баланс: при многих нотах эффекты делятся между ними, а не складываются
    balance: .75,      // 0 — каждая нота в полную силу, 1 — общий объём почти не растёт от числа нот
    maxParticles: 2500,// общий бюджет частиц на экране
    speed: 1,          // скорость эффектов (меньше — замедление)
    below: 40,         // px на клавишах под вспышку
    maxHeight: 1400, zIndex: 3, maxDpr: 2
  };

  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const R = Math.random, rand = (a, b) => a + R() * (b - a), gauss = () => (R() + R() + R() - 1.5) / 1.5;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const hex = h => { const n = parseInt(String(h).slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const whiten = (c, t) => t > 0 ? mix(c, [255, 255, 255], Math.min(1, t)) : c;
  const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a < 0 ? 0 : a > 1 ? 1 : a})`;
  function shiftHue(c, deg) {
    if (!deg) return c;
    let [r, g, b] = c.map(v => v / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; let h = 0, s = 0;
    if (mx !== mn) { const d = mx - mn; s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
    h = (((h + deg) % 360) + 360) % 360 / 30; const a = s * Math.min(l, 1 - l);
    const f = n => { const k = (n + h) % 12; return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
    return [f(0), f(8), f(4)];
  }
  // гладкий шум для дыма
  const PERM = new Uint8Array(512);
  { let a = 1337; for (let i = 0; i < 256; i++) PERM[i] = i;
    for (let i = 255; i > 0; i--) { a = (a * 16807) % 2147483647; const j = a % (i + 1), t = PERM[i]; PERM[i] = PERM[j]; PERM[j] = t; }
    for (let i = 0; i < 256; i++) PERM[i + 256] = PERM[i]; }
  function vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, X = xi & 255, Y = yi & 255;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = PERM[PERM[X] + Y], b = PERM[PERM[X + 1] + Y], c = PERM[PERM[X] + Y + 1], d = PERM[PERM[X + 1] + Y + 1];
    return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) / 255;
  }
  const flow = (x, y, t) => Math.sin(x * .0045 + t * .7) * Math.cos(y * .0055 - t * .5) * 3.2 + Math.sin((x + y) * .0021 + t * .33) * 2.2;

  /* ===================== шейдеры (WebGL2) =====================
     Всё рисуется на видеокарте в один буфер с запасом яркости, слои складываются (как «lighter» в canvas),
     затем мягкое свечение и плавное угасание под линией клавиш. Текстуры буферов хранятся «сверху вниз», как canvas. */
  const VS_Q = `#version 300 es
layout(location = 0) in vec2 aC; out vec2 vUv;
void main(){ vUv = aC*.5 + .5; gl_Position = vec4(aC, 0., 1.); }`;
  // кубический B-сплайн из четырёх билинейных выборок: увеличение малых буферов без ромбиков и ступенек
  const BSPLINE = `
vec4 bspline(sampler2D t, vec2 tc, vec2 sz){          // tc — координата в текселях (центры в i + .5)
  vec2 p = tc - .5, i = floor(p), f = p - i, f2 = f*f, f3 = f2*f;
  vec2 w0 = (1. - 3.*f + 3.*f2 - f3)/6., w1 = (4. - 6.*f2 + 3.*f3)/6., w2 = (1. + 3.*f + 3.*f2 - 3.*f3)/6., w3 = f3/6.;
  vec2 g0 = w0 + w1, g1 = w2 + w3, h0 = (i - .5 + w1/g0)/sz, h1 = (i + 1.5 + w3/g1)/sz;
  return g0.y*(g0.x*texture(t, h0) + g1.x*texture(t, vec2(h1.x, h0.y))) + g1.y*(g0.x*texture(t, vec2(h0.x, h1.y)) + g1.x*texture(t, h1));
}`;
  // частицы и пятна: один прямоугольник на штуку, форма считается в пикселе
  const VS_INST = `#version 300 es
layout(location = 0) in vec2 aC;
layout(location = 1) in vec4 iA;     // x, y, полуширина, полувысота (px)
layout(location = 2) in vec4 iB;     // cos, sin поворота, вид, параметр
layout(location = 3) in vec4 iCol;   // цвет 0…1, яркость
layout(location = 4) in vec4 iP;     // ещё параметры
uniform vec2 uView; uniform float uPx;
out vec2 vL; out vec2 vH; out vec4 vB; out vec4 vCol; out vec4 vP;
void main(){
  vec2 h = iA.zw + uPx, l = aC*h;                                   // запас в пиксель под сглаживание края
  vec2 p = iA.xy + vec2(l.x*iB.x - l.y*iB.y, l.x*iB.y + l.y*iB.x);
  vL = l; vH = iA.zw; vB = iB; vCol = iCol; vP = iP;
  gl_Position = vec4(p/uView*2. - 1., 0., 1.);
}`;
  const FS_INST = `#version 300 es
precision highp float;
in vec2 vL; in vec2 vH; in vec4 vB; in vec4 vCol; in vec4 vP; out vec4 o;
uniform float uPx; uniform vec3 uGl;                                  // размер пикселя в px; мягкость, ореол и белизна блёсток
// доля пикселя, закрытая полосой полуширины hw на расстоянии d от оси (тонкие линии не ярче, чем есть)
float cov(float d, float hw, float px){ float hp = px*.5; return clamp(min(d + hp, hw) - max(d - hp, -hw), 0., px)/px; }
vec3 wh(vec3 c, float t){ return mix(c, vec3(1.), clamp(t, 0., 1.)); }
vec4 over(vec4 a, vec4 b){ return a + b*(1. - a.a); }
void main(){
  int k = int(vB.z + .5);
  vec3 c = vCol.rgb; vec4 pm;
  if (k == 0){                                                       // искра: штрих из трёх слоёв — широкий тусклый, средний, яркое ядро
    float d = length(vec2(max(abs(vL.x) - vP.x, 0.), vL.y)), sz = vB.w;
    float a = cov(d, sz*1.7, uPx)*.12 + cov(d, sz*.9, uPx)*.3 + cov(d, sz*.5, uPx);
    pm = vec4(c, 1.)*a;
  } else if (k == 1){                                                // блёстка: ореол + мягкий блик / звёздочка / кристалл
    vec2 uv = vL/vH; float r = length(uv);
    vec3 core = wh(c, .35 + uGl.z*.65);
    float ha = .55*uGl.y*max(1. - r, 0.);
    vec4 sh; int s = int(vB.w + .5);
    if (s == 0){
      float t = r*2., s1 = clamp(1. - uGl.x, .05, .95)*.6; vec3 mc = wh(c, .3), cc; float al;
      if (t < s1){ float u = t/s1; cc = mix(core, mc, u); al = mix(1., .9, u); }
      else { float u = clamp((t - s1)/(1. - s1), 0., 1.); cc = mix(mc, c, u); al = mix(.9, 0., u); }
      sh = vec4(cc*al, al);
    } else {
      // звёздочка / кристалл: тонкие лучи считаются по восьми точкам на пиксель — мягкий край без «пересвета» тонких линий
      float L = s == 1 ? .95 : .62, w = s == 1 ? .1 : .3, m = 0., pu = uPx/vH.x;
      for (int j = 0; j < 8; j++){
        vec2 of = j < 4 ? vec2(j == 0 ? .7 : j == 1 ? -.7 : 0., j == 2 ? .7 : j == 3 ? -.7 : 0.) : vec2(j == 4 || j == 6 ? .35 : -.35, j < 6 ? .35 : -.35);
        vec2 u2 = uv + of*pu, q2 = vec2(u2.x + u2.y, u2.y - u2.x)*.70710678;
        float in2 = min(1., step(abs(q2.x)/L + abs(q2.y)/(L*w), 1.) + step(abs(q2.y)/L + abs(q2.x)/(L*w), 1.));
        if (s == 1) in2 = min(1., in2 + step(abs(u2.x)/L + abs(u2.y)/(L*w), 1.) + step(abs(u2.y)/L + abs(u2.x)/(L*w), 1.));
        m += in2*.125;
      }
      float ca = max(1. - r/.3, 0.);
      sh = over(vec4(core*ca, ca), vec4(core, 1.)*.95*m);
    }
    pm = over(sh, vec4(c*ha, ha));
  } else if (k == 2){                                                // пылинка: мягкая круглая точка (раньше — квадратик)
    float s = vB.w, d2 = dot(vL, vL), sg = s*.4;
    pm = vec4(c, 1.)*exp(-d2/(2.*sg*sg));
  } else if (k == 3){                                                // пятно вспышки
    float r = length(vL/vH); vec3 cc; float al;
    if (r < .12){ float u = r/.12; cc = mix(wh(c, .75), wh(c, .35), u); al = mix(.9, .6, u); }
    else if (r < .38){ float u = (r - .12)/.26; cc = mix(wh(c, .35), c, u); al = mix(.6, .2, u); }
    else { float u = min((r - .38)/.62, 1.); cc = c; al = .2*(1. - u); }
    pm = vec4(cc*al, al);
  } else if (k == 4){                                                // световой столб: мягкий по краям и к верху
    vec2 uv = vL/vH; float pos = (1. - uv.y)*.5;
    float al = exp(-uv.x*uv.x*4.5)*pow(clamp(1. - pos, 0., 1.), 2.2)*step(abs(uv.x), 1.)*clamp((vH.y - vL.y)/uPx + .5, 0., 1.);
    pm = vec4(c, 1.)*al;
  } else if (k == 5){                                                // кольцо удара: сплюснутый круг, два штриха
    float fl = vP.w; vec2 q = vec2(vL.x, vL.y/fl);
    float d = abs(length(q) - vP.x), aa = max(fwidth(d), 1e-3);
    pm = vec4(c, 1.)*.12*cov(d, vP.y*.5, aa) + vec4(wh(c, .3), 1.)*.8*cov(d, vP.z*.5, aa);
  } else {                                                           // точка для сияния
    pm = vec4(c, 1.)*cov(length(vL), vB.w, uPx);
  }
  o = pm*vCol.a;
}`;
  // завитки: полосы из треугольников, поперёк — расстояние от оси
  const VS_STRIP = `#version 300 es
layout(location = 0) in vec2 aPos; layout(location = 1) in vec3 aS; layout(location = 2) in vec4 aCol;
uniform vec2 uView; out vec3 vS; out vec4 vCol;
void main(){ gl_Position = vec4(aPos/uView*2. - 1., 0., 1.); vS = aS; vCol = aCol; }`;
  const FS_STRIP = `#version 300 es
precision highp float;
in vec3 vS; in vec4 vCol; out vec4 o; uniform float uPx;
void main(){ float d = abs(vS.x)*vS.y, hp = uPx*.5, a = clamp(min(d + hp, vS.z) - max(d - hp, -vS.z), 0., uPx)/uPx; o = vec4(vCol.rgb, 1.)*vCol.a*a; }`;
  // дым: добавка в клетки сетки
  const VS_DEP = `#version 300 es
layout(location = 0) in vec2 aG; layout(location = 1) in vec4 aV; uniform vec2 uG; out vec4 vV;
void main(){ gl_Position = vec4((aG + .5)/uG*2. - 1., 0., 1.); gl_PointSize = 1.; vV = aV; }`;
  const FS_DEP = `#version 300 es
precision highp float; in vec4 vV; out vec4 o; void main(){ o = vV; }`;
  // дым: перенос (всплытие + завихрения) и затухание, та же формула, что была на процессоре
  const FS_ADV = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uG; uniform float uCs, uS, uT, uDt, uRise, uTurb, uDecay;
float flow(float x, float y, float t){ return sin(x*.0045 + t*.7)*cos(y*.0055 - t*.5)*3.2 + sin((x + y)*.0021 + t*.33)*2.2; }
vec4 F(int x, int y){ return texelFetch(uSrc, ivec2(x, y), 0); }
void main(){
  vec2 ij = floor(gl_FragCoord.xy);
  float x = ij.x*uCs, y = ij.y*uCs, a = flow(x/uS, y/uS, uT*.8);
  float sx = clamp(ij.x - cos(a)*uTurb*uDt/uCs, 0., uG.x - 1.001), sy = clamp(ij.y + (uRise - sin(a)*uTurb*.4)*uDt/uCs, 0., uG.y - 1.001);
  int x0 = int(sx), y0 = int(sy); float fx = sx - float(x0), fy = sy - float(y0);
  o = (F(x0, y0)*(1. - fx)*(1. - fy) + F(x0 + 1, y0)*fx*(1. - fy) + F(x0, y0 + 1)*(1. - fx)*fy + F(x0 + 1, y0 + 1)*fx*fy)*uDecay;
}`;
  // дым: картинка сетки — языки над нотами и стелющаяся полоса у линии (тот же шум, что раньше)
  const FS_SHADE = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uD, uLine, uPerm;
uniform float uCs, uS, uT, uLy, uH, uFade, uBand, uGf, uStreak, uFogB;
float P(float i){ return texelFetch(uPerm, ivec2(int(i), 0), 0).r*255.; }
float vnoise(float x, float y){
  float xi = floor(x), yi = floor(y), xf = x - xi, yf = y - yi, X = mod(xi, 256.), Y = mod(yi, 256.);
  float u = xf*xf*(3. - 2.*xf), v = yf*yf*(3. - 2.*yf);
  float a = P(P(X) + Y), b = P(P(X + 1.) + Y), c = P(P(X) + Y + 1.), d = P(P(X + 1.) + Y + 1.);
  return (a + (b - a)*u + (c - a)*v + (a - b - c + d)*u*v)/255.;
}
void main(){
  ivec2 ij = ivec2(gl_FragCoord.xy);
  float x = float(ij.x)*uCs, y = float(ij.y)*uCs, h = uLy - y;
  float hf = h > 0. ? 1. - smoothstep(uFade*.3, uFade, h/uH) : 1.;
  vec4 D = texelFetch(uD, ij, 0); float d = D.a, a1 = 0.; vec3 c1 = vec3(0.);
  if (d > 1e-4){                                                      // столб и облако: вытянутые вверх языки
    float sx = 1./(9.*uS), sy = 1./(70.*uS);
    float n = vnoise(x*sx, y*sy + uT*1.4)*.7 + vnoise(x*sx*2.3, y*sy*2.1 + uT*2.3)*.3;
    float m = 1. - uStreak + uStreak*(.25 + 1.35*n*n);
    a1 = (1. - exp(-d*m*3.2))*hf*.85*uFogB; c1 = D.rgb/d;
  }
  vec4 L = texelFetch(uLine, ivec2(ij.x, 0), 0);                     // цвет полосы по ширине и насколько она гуще над звучащими нотами
  float a2 = 0.;
  if (uGf > 0. && h > -uCs*3. && h < uBand*3.){                       // стелющаяся полоса: плотная у линии, рваный колышущийся край
    if (h >= 0.){
      float bh = uBand*(1. + .6*L.a), u = x/(34.*uS), v = h/(16.*uS);
      float cloud = vnoise(u + uT*.18, v - uT*.35)*.5 + vnoise(u*2.1 - uT*.27, v*2. - uT*.6)*.3 + vnoise(u*4.3 + uT*.4, v*4.1 - uT*.9)*.2;
      float prof = exp(-h/(bh*.55));
      a2 = smoothstep(.25, .75, cloud + prof*.55 - h/(bh*2.2))*(.35 + .65*prof);
    } else a2 = exp(h/(uCs*1.2))*.7;
    a2 = min(a2*uGf*.55*(1. + 1.4*L.a), 1.);
  }
  if (a1 <= .003 && a2 <= .003){ o = vec4(0.); return; }
  float A = 1. - (1. - a1)*(1. - a2), w1 = a1/(a1 + a2);
  vec3 col = clamp(c1*w1 + L.rgb*(1. - w1), 0., 1.);
  float al = clamp(A*.8, 0., 1.);
  o = vec4(col*al, al);
}`;
  // гауссово размытие по одной оси; за краем — пусто (как у фильтра blur в canvas)
  const FS_BLUR = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uDir, uSz; uniform float uSig;
void main(){
  int R = min(12, int(ceil(uSig*3.))); vec4 s = vec4(0.); float ws = 0.;
  for (int i = -12; i <= 12; i++){
    if (i < -R || i > R) continue;
    float w = exp(-float(i*i)/(2.*uSig*uSig)); vec2 q = vUv + uDir*float(i)/uSz; ws += w;
    if (q.x > 0. && q.x < 1. && q.y > 0. && q.y < 1.) s += texture(uSrc, q)*w;
  }
  o = s/ws;
}`;
  // сияние: свет точек размазывается полосами под углом с покачиванием
  const FS_SMEAR = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uSz; uniform int uN; uniform vec3 uOff[45];
void main(){ vec4 s = vec4(0.); for (int i = 0; i < 45; i++){ if (i >= uN) break; s += texture(uSrc, vUv - uOff[i].xy/uSz)*uOff[i].z; } o = min(s, vec4(1.)); }`;
  // сияние: память прошлых кадров плавно тает и чуть всплывает; слабый остаток гаснет мягко, без обрыва
  const FS_HIST = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uPrev, uSm; uniform vec2 uSz; uniform float uShift, uFade, uK;
void main(){
  vec4 h = texture(uPrev, vUv + vec2(0., uShift/uSz.y))*uFade;
  h *= smoothstep(.03, .075, h.a);
  vec2 px = 1./uSz; const float e = .2494, g = .0622;
  vec4 b = texture(uSm, vUv) + (texture(uSm, vUv + vec2(px.x, 0.)) + texture(uSm, vUv - vec2(px.x, 0.)) + texture(uSm, vUv + vec2(0., px.y)) + texture(uSm, vUv - vec2(0., px.y)))*e
         + (texture(uSm, vUv + px) + texture(uSm, vUv - px) + texture(uSm, vUv + vec2(px.x, -px.y)) + texture(uSm, vUv + vec2(-px.x, px.y)))*g;
  o = min(h + b/(1. + 4.*e + 4.*g)*uK, vec4(1.));
}`;
  // слой малого разрешения (дым, сияние) на сцену
  const FS_LAYER = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uTex; uniform vec2 uTS, uCss; uniform float uScale, uA;
${BSPLINE}
void main(){ o = bspline(uTex, vUv*uCss*uScale, uTS)*uA; }`;
  const FS_DOWN = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uSrc;
void main(){ o = texture(uSrc, vUv); }`;
  // на холст: сцена + свечение, под линией клавиш всё плавно гаснет
  const FS_FINAL = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uScene, uGlow; uniform vec2 uGS; uniform float uGK, uLy, uB, uHt;
${BSPLINE}
void main(){
  vec2 uv = vec2(vUv.x, 1. - vUv.y);
  vec4 c = texture(uScene, uv);
  if (uGK > 0.) c += bspline(uGlow, uv*uGS, uGS)*uGK;
  c = min(c, vec4(1.)); c.rgb = min(c.rgb, vec3(c.a));
  if (uB > 0.) c *= 1. - clamp((uv.y*uHt - uLy)/(uB*.65), 0., 1.);
  o = c;
}`;

  function compile(gl, type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('GlowSparks: ' + gl.getShaderInfoLog(s));
    return s;
  }
  function program(gl, vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('GlowSparks: ' + gl.getProgramInfoLog(p));
    const U = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const nm = gl.getActiveUniform(p, i).name; U[nm.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, nm); }
    return { p, U };
  }

  class GlowSparks {
    constructor(piano, opts = {}) {
      this.piano = piano; piano.sparks = this;
      this.o = Object.assign({}, DEFAULTS, opts);
      const c = this.canvas = document.createElement('canvas');
      c.style.cssText = `position:absolute;left:0;width:100%;pointer-events:none;mix-blend-mode:screen;z-index:${this.o.zIndex}`;
      piano.el.appendChild(c);
      this.sp = []; this.em = []; this.gl = []; this.wi = []; this.wv = [];
      this.st = {}; this.pairs = []; this.pairMap = new Map(); this.smokeMass = 0;
      this.time = 0; this.active = 0; this.recent = []; this._clean = false;
      this._initGL();
      const on = piano.noteOn.bind(piano), off = piano.noteOff.bind(piano);
      this._origOn = piano.noteOn; this._origOff = piano.noteOff;
      piano.noteOn = (m, vel, color) => { on(m, vel, color); this._noteOn(m, vel); };
      piano.noteOff = m => { off(m); this._noteOff(m); };
      this._frame = this._frame.bind(this);
      this._last = performance.now();
      this._raf = requestAnimationFrame(this._frame);
    }
    set(opts) { Object.assign(this.o, opts); if ('zIndex' in opts) this.canvas.style.zIndex = opts.zIndex; return this; }
    clear() { for (const a of [this.sp, this.em, this.gl, this.wi, this.wv]) a.length = 0; this.st = {}; this.smokeMass = 0; this._smokeReset = true; this._raysClear = true; return this; }
    destroy() {
      cancelAnimationFrame(this._raf); this.canvas.remove();
      this.piano.noteOn = this._origOn; this.piano.noteOff = this._origOff;
      if (this.piano.sparks === this) this.piano.sparks = null;
      const e = this.wgl && this.wgl.getExtension('WEBGL_lose_context'); e && e.loseContext();
    }

    /* ---------- цвет ---------- */
    _noteColor(m) {
      const P = this.piano, o = this.o;
      let c;
      if (o.colorMode === 1 && o.color) c = hex(o.color);
      else { const a = P._noteCol ? P._noteCol(m) : P.col[m]; c = a ? a.map(v => v * 255) : [255, 140, 40]; }
      return o.hue ? shiftHue(c, o.hue) : c;
    }
    _lineColor(t) {
      const P = this.piano, o = this.o;
      if (o.colorMode === 1 && o.color) return shiftHue(hex(o.color), o.hue);
      const pal = P._fxPal ? P._fxPal() : null, c = pal && P._palOf ? P._palOf(pal, t).map(v => v * 255) : [255, 140, 40];
      return o.hue ? shiftHue(c, o.hue) : c;
    }
    _pair(hot, cold) {
      const q = c => c.map(v => (v >> 3) << 3).join(','), k = q(hot) + '|' + q(cold);
      let i = this.pairMap.get(k);
      if (i === undefined) { i = this.pairs.length; this.pairs.push([hot.map(v => v | 0), cold.map(v => v | 0)]); this.pairMap.set(k, i); }
      return i;
    }
    /* ---------- баланс ---------- */
    // сколько «доли» эффектов получает одна нота: чем больше нот звучит и чем полнее экран, тем меньше
    _scale(extra = 1) {
      const o = this.o, load = Math.max(1, this.active, extra);
      const share = 1 / Math.pow(load, o.balance);
      const used = this.sp.length + this.em.length + this.gl.length + this.wi.length * 10;
      const fill = used / Math.max(100, o.maxParticles);
      return share * (fill < .5 ? 1 : clamp((1 - fill) / .5, 0, 1));
    }
    _cap(k) { return Math.max(20, this.o.maxParticles * k); }

    /* ---------- ноты ---------- */
    _noteOn(m, vel) {
      const P = this.piano, k = P.keys && P.keys[m], o = this.o; if (!k) return;
      vel = clamp(vel || 100, 1, 127);
      const mm = Math.pow(vel / 127, o.velCurve), vk = a => Math.max(.05, 1 + (mm * 2 - 1) * a * o.vel);
      const base = this._noteColor(m), hj = (R() - .5) * o.variety * 30;
      const col = shiftHue(base, hj);
      const s = this.st[m] = {
        m, held: true, t0: this.time, vel, mm, cnt: vk(.8), spd: vk(.5), siz: vk(.6),
        wh: Math.max(0, mm - .35) * 1.5 * o.vel, col, tilt: (R() - .5) * .35, glow: (this.st[m] && this.st[m].glow) || 0,
        aS: 0, aE: 0, aF: 0, aG: 0, aW: 0
      };
      if (!o.on || !(this.H > 0)) return;                // до первого кадра размеры сцены неизвестны — частицы получились бы NaN
      // аккорд: ноты, взятые почти одновременно, делят один всплеск
      this.recent.push(this.time); while (this.recent.length && this.time - this.recent[0] > .08) this.recent.shift();
      const A = o.amount * this._scale(this.recent.length), x = k.cx;
      for (let i = 0, n = Math.round(38 * A * o.sparks * s.cnt); i < n; i++) this._spark(s, x, 1.35);
      for (let i = 0, n = Math.round(10 * A * o.embers * s.cnt); i < n; i++) this._ember(s, x);
      s.puff = .35 * Math.sqrt(s.cnt) * this._scale(this.recent.length);       // клуб дыма в момент удара
      for (let i = 0, n = Math.round(45 * A * o.glitter * s.cnt); i < n; i++) this._glit(s, x, this.ly - rand(0, 10) * this.S, 1.4);
      let w = o.wisps * (.4 + .6 * s.cnt) * A; while (w > 0) { if (w >= 1 || R() < w) this._wisp(s, x); w--; }
      if (o.wave > 0 && vel >= o.waveAt) this.wv.push({ x, t: 0, max: .6 * o.waveLife * rand(.85, 1.15), r: s.siz * rand(.85, 1.15), c: whiten(col, .2 + s.wh * .5) });
    }
    _lean() { const o = this.o, sd = o.leanSide || (R() < .5 ? -1 : 1); return sd * o.lean * Math.PI / 180 * rand(.45, 1.25) * this._side(); }
    _side() { const v = this.o.sideSpread; return v == null ? 1 : Math.max(0, Math.min(1, v)); }   // 0 — строго вверх вдоль луча, 1 — как раньше, веером
    _noteOff(m) { const s = this.st[m]; if (s) s.held = false; }

    /* ---------- рождение частиц ---------- */
    _spark(s, x, power) {
      if (this.sp.length > this._cap(.6)) return;
      const o = this.o, S = this.S, Hs = this.Hs, v = o.variety, vr = () => 1 + (R() * 2 - 1) * v * .7;
      let ang = -Math.PI / 2 + s.tilt + this._lean() + gauss() * o.spread * Math.PI / 180 * 1.15 * (.3 + .7 * this._side());
      ang = clamp(ang, -Math.PI + .25, -.25);                                     // только вверх
      const sp = Hs * 620 * o.sparkSpeed * o.height * s.spd * power * (.42 + R() * 1.16) * vr();
      const life = o.sparkLife * rand(.5, 1.5) * vr();
      const hot = whiten(s.col, o.hot + s.wh * .6), cold = s.col.map(c => c * .72);
      const kw = this.piano.ww * .5;
      this.sp.push({ x: x + rand(-.45, .45) * kw, y: this.ly - rand(0, 5) * S, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life, max: life,
        ph: R() * 6.28, age: 0, ci: this._pair(hot, cold), big: R() < .5 * Math.min(1.5, s.siz) ? 1 : 0, tb: vr() });
    }
    _ember(s, x) {
      if (this.em.length > this._cap(.2)) return;
      const o = this.o, S = this.S, Hs = this.Hs, life = 3 * o.emberLife * rand(.6, 1.5);
      this.em.push({ x: x + rand(-.8, .8) * this.piano.ww * .5, y: this.ly - rand(0, 30) * S, vx: Math.tan(this._lean()) * rand(50, 150) * Hs + rand(-25, 25) * S * this._side(), vy: -rand(50, 150) * Hs * o.height * o.emberSpeed * Math.sqrt(s.spd),
        life, max: life, ph: R() * 6.28, sz: rand(.6, 1.4) * o.emberSize, c: whiten(s.col, .55 + o.hot * .3) });
    }
    _glit(s, x, y, power) {
      if (this.gl.length > this._cap(.6)) return;
      const o = this.o, S = this.S, Hs = this.Hs, life = o.glLife * rand(.5, 1.4);
      const z = rand(.6, 1.25), sp = Hs * rand(60, 260) * o.glSpeed * z * power * s.spd * o.height, a = -Math.PI / 2 + this._lean() + gauss() * o.glSpread * Math.PI / 180 * (.3 + .7 * this._side());
      const c1 = whiten(s.col, o.hot * .7 + s.wh * .4), c2 = whiten(s.col, .25);
      this.gl.push({ x: x + rand(-.5, .5) * this.piano.ww * .5, y, vx: Math.cos(a) * sp, vy: -Math.abs(Math.sin(a) * sp), life, max: life, ph: R() * 6.28,
        ci: this._pair(R() < .5 ? c1 : c2, c1), sz: (1 + gauss() * o.glSizeVar) * z * (.7 + .3 * s.siz), z, tw: rand(5, 11),
        shape: o.glStyle < 3 ? o.glStyle : (R() < .85 ? 0 : R() < .7 ? 1 : 2) });
    }
    _wisp(s, x) {
      if (this.wi.length > Math.min(40, this._cap(.012))) return;
      const o = this.o, S = this.S, Hs = this.Hs, life = 2.4 * o.wispLife * rand(.6, 1.4), ln = this._lean();
      this.wi.push({ s, x0: x, x: x + rand(-.3, .3) * this.piano.ww * .5, y: this.ly - 2 * S, lean: ln, h: -Math.PI / 2 + ln + gauss() * .5 * (.35 + .65 * this._side()), sp: Hs * rand(90, 170) * o.wispSpeed * Math.sqrt(s.spd),
        life, max: life, pts: [], f: rand(.8, 2.5), ph: R() * 6.28, dir: R() < .5 ? -1 : 1, w: rand(.7, 1.4), c: whiten(s.col, .25 + s.wh * .4), acc: 0 });
    }


    /* ---------- кадр ---------- */
    _frame(ts) {
      this._raf = requestAnimationFrame(this._frame);
      const P = this.piano, o = this.o, c = this.canvas, gl = this.wgl;
      if (!P.keys || !gl) return;
      const rdt = Math.min(.05, Math.max(0, (ts - this._last) / 1000)); this._last = ts;
      const dt = rdt * o.speed; this.time += rdt; this._dt = rdt;
      // зона: от верха страницы (не выше maxHeight) до линии клавиш + немного на клавиши под вспышку
      const el = P.el.getBoundingClientRect(), H = Math.ceil(clamp(el.top, 160, o.maxHeight) / 64) * 64, below = Math.min(o.below, P.kh), w = P.w;   // высота холста ступенями по 64 px — меньше пересозданий, пока тянут высоту клавиш
      const dpr = Math.min(o.maxDpr, root.devicePixelRatio || 1), cw = Math.max(1, Math.round(w * dpr)), ch = Math.max(1, Math.round((H + below) * dpr));
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
      if (this._H !== H || this._B !== below) { c.style.top = -H + 'px'; c.style.height = (H + below) + 'px'; this._H = H; this._B = below; }
      this.H = H; this.ly = H; this.W = w; this.S = clamp(P.ww / 34, .6, 2); this.Hs = H / 620;

      this._emit(dt);
      this._update(dt);
      this._smokeStep(dt);

      const alive = (this.smokeMass > .01 ? 1 : 0) + (this.o.rays > 0 && this.time - (this._raysT || -9) < 2 ? 1 : 0) + this.sp.length + this.em.length + this.gl.length + this.wi.length + this.wv.length;
      let lit = false; for (const key in this.st) if (this.st[key].glow > 0) { lit = true; break; }
      this._gf = (this._gf || 0) + (o.groundFog - (this._gf || 0)) * (1 - Math.exp(-rdt / .8)); if (Math.abs(this._gf - o.groundFog) < .002) this._gf = o.groundFog;
      if (!o.on || (!alive && !lit && this._gf <= .002)) {                // пусто — один раз очистить и не рисовать
        if (!this._clean) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, cw, ch); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); this._clean = true; }
        return;
      }
      this._clean = false;
      this._render(cw, ch, dpr);
    }
    // пока нота зажата — поток
    _emit(dt) {
      const o = this.o, P = this.piano;
      let n = 0; for (const key in this.st) if (this.st[key].held) n++;
      this.active = n;
      const A = o.amount * o.held * this._scale();
      for (const key in this.st) {
        const s = this.st[key], k = P.keys[s.m];
        s.glow = s.held ? Math.min(1, s.glow + dt * 30) : Math.max(0, s.glow - dt * 7);
        s.fl = (s.fl || 0) + ((s.held ? 1 : 0) - (s.fl || 0)) * (1 - Math.exp(-dt / (s.held ? .09 : .22)));   // мягкая вспышка: без скачка
        if (s.held) s.ht = (s.ht || 0) + dt;                                                                    // сколько секунд держат — для высоты столба
        if (!k || (!s.held && s.glow <= 0 && s.fl < .01)) { if (!s.held) delete this.st[key]; continue; }
        if (!s.held || !o.on) continue;
        const x = k.cx, cm = Math.sqrt(s.cnt);
        s.aS += dt * 85 * A * o.sparks * cm; while (s.aS >= 1) { s.aS--; this._spark(s, x, 1); }
        s.aE += dt * 14 * A * o.embers; while (s.aE >= 1) { s.aE--; this._ember(s, x); }
        s.aG += dt * 40 * A * o.glitter * cm; while (s.aG >= 1) { s.aG--; this._glit(s, x, this.ly - rand(0, 10) * this.S, 1); }
        s.aW += dt * .5 * A * o.wisps; while (s.aW >= 1) { s.aW--; this._wisp(s, x); }
      }
    }
    // высота над линией 0…1 и таяние к верху
    _hf(y, f) { const h = (this.ly - y) / this.H; f = f || this.o.fadeAt; return 1 - smooth(f * .3, f, h); }
    _update(dt) {
      const o = this.o, S = this.S, Hs = this.Hs, t = this.time, top = this.ly - this.H * o.fadeAt, topS = this.ly - this.H * (o.sparkFade || o.fadeAt), topG = this.ly - this.H * (o.glFade || o.fadeAt), topE = this.ly - this.H * (o.emberFade || o.fadeAt), wtop = Math.max(top, this.ly - this.H * o.wispReach);
      const drag = Math.exp(-o.drag * dt), lift = o.rise * 120 * Hs * dt;
      const kill = (a, i) => { a[i] = a[a.length - 1]; a.pop(); };
      for (let i = this.sp.length - 1; i >= 0; i--) {
        const p = this.sp[i]; p.life -= dt;
        if (p.life <= 0 || p.y < topS) { kill(this.sp, i); continue; }
        p.vx = p.vx * drag + Math.sin(p.y * .018 / S + t * 2.6 + p.ph) * 55 * S * o.turb * p.tb * dt * (.35 + .65 * this._side());
        p.vy = Math.min(p.vy * drag - lift, -4 * Hs);                              // всплывает, но никогда не падает
        p.age += dt; const e = o.sparkEase > 0 ? .12 + .88 * smooth(0, o.sparkEase, p.age) : 1;
        p.x += p.vx * dt * e; p.y += p.vy * dt * e;
      }
      const gd = Math.exp(-o.glDrag * dt);
      for (let i = this.gl.length - 1; i >= 0; i--) {
        const p = this.gl[i]; p.life -= dt;
        if (p.life <= 0 || p.y < topG) { kill(this.gl, i); continue; }
        const a = flow(p.x / S, p.y / S, t) + p.ph * .3;
        const age = 1 - p.life / p.max, gust = 1 + o.windGust * (vnoise(t * .9 + p.ph, p.y * .004) * 2 - 1);
        const wf = o.wind * 300 * S * smooth(o.windStart, o.windStart + .55, age) * Math.max(0, gust) * dt, wa = o.windDir * Math.PI / 180;   // ветер крепчает после вылета
        p.vx = p.vx * gd + Math.cos(a) * o.swirl * 70 * S * dt * (.35 + .65 * this._side()) + Math.sin(wa) * wf;
        p.vy = Math.min(p.vy * gd + Math.sin(a) * o.swirl * 50 * S * dt - 45 * Hs * o.height * o.glRise * p.z * dt - Math.cos(wa) * wf * .6, -6 * Hs);
        p.x += p.vx * dt; p.y += p.vy * dt;
      }
      for (let i = this.wi.length - 1; i >= 0; i--) {
        const w = this.wi[i]; w.life -= dt;
        if ((w.life <= 0 || w.y < wtop) && w.pts.length < 6) { kill(this.wi, i); continue; }
        if (w.life > 0 && w.y >= wtop) {
          const sd = this._side();
          w.h += (Math.sin(t * w.f * (.6 + o.wispCurl * .5) + w.ph) * 3.1 * o.wispCurl + w.dir * .6 * sd) * dt;
          w.h += (-Math.PI / 2 + w.lean - w.h) * (.6 + 2.2 * (1 - sd)) / Math.max(.3, o.wispCurl) * dt;
          w.h = clamp(w.h, -Math.PI / 2 - (.35 + 1.0 * sd), -Math.PI / 2 + (.35 + 1.0 * sd));   // угол к вертикали ограничен: при малом разлёте — почти вверх
          w.x += Math.cos(w.h) * w.sp * dt; w.y += Math.sin(w.h) * w.sp * dt;
          if (w.x0 != null) w.x += (w.x0 - w.x) * Math.min(1, (1 - sd) * 2.2 * dt);       // и тянет к столбу своей клавиши
          w.pts.push(w.x, w.y);
          if (o.glitter > 0) { w.acc += dt * 22 * o.glitter; while (w.acc >= 1) { w.acc--; this._glit(w.s, w.x, w.y, .4); } }
        } else w.pts.splice(0, 4);
        if (w.pts.length > o.wispLen * 2) w.pts.splice(0, w.pts.length - o.wispLen * 2);
      }
      for (let i = this.em.length - 1; i >= 0; i--) {
        const p = this.em[i]; p.life -= dt;
        if (p.life <= 0 || p.y < topE) { kill(this.em, i); continue; }
        p.vx += Math.sin(t * 1.3 + p.ph + p.y * .01 / S) * 20 * S * dt * (.35 + .65 * this._side()); p.vx *= Math.exp(-.8 * dt);
        p.x += p.vx * dt; p.y += p.vy * dt;
      }
      for (let i = this.wv.length - 1; i >= 0; i--) { const w = this.wv[i]; w.t += dt; if (w.t >= w.max) kill(this.wv, i); }
      if (!this.sp.length && !this.gl.length && this.pairs.length > 3000) { this.pairs = []; this.pairMap.clear(); }
    }

    /* ===================== видеокарта ===================== */
    _initGL() {
      const gl = this.wgl = this.canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false, depth: false, stencil: false });
      if (!gl) { console.warn('GlowSparks: нужен WebGL2'); return; }
      this.fbf = !!gl.getExtension('EXT_color_buffer_float'); this.f32b = !!gl.getExtension('EXT_float_blend');   // сложение в 32-битный буфер — только с расширением
      this.P = {
        inst: program(gl, VS_INST, FS_INST), strip: program(gl, VS_STRIP, FS_STRIP), dep: program(gl, VS_DEP, FS_DEP),
        adv: program(gl, VS_Q, FS_ADV), shade: program(gl, VS_Q, FS_SHADE), blur: program(gl, VS_Q, FS_BLUR),
        smear: program(gl, VS_Q, FS_SMEAR), hist: program(gl, VS_Q, FS_HIST), layer: program(gl, VS_Q, FS_LAYER),
        down: program(gl, VS_Q, FS_DOWN), fin: program(gl, VS_Q, FS_FINAL)
      };
      const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const vao = (setup) => { const v = gl.createVertexArray(); gl.bindVertexArray(v); setup(); gl.bindVertexArray(null); return v; };
      const attr = (loc, buf, size, stride, off, div) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, off * 4); if (div) gl.vertexAttribDivisor(loc, 1); };
      this.vaoQ = vao(() => attr(0, quad, 2, 2, 0));
      const instVao = buf => vao(() => { attr(0, quad, 2, 2, 0); for (let i = 0; i < 4; i++) attr(1 + i, buf, 4, 16, i * 4, 1); });
      // буферы на процессоре: экземпляры частиц, точки сияния, полосы завитков, добавки дыма
      this.IB = { a: new Float32Array(16 * 2048), n: 0, b: gl.createBuffer() }; this.IB.vao = instVao(this.IB.b);
      this.RB = { a: new Float32Array(16 * 2048), n: 0, b: gl.createBuffer() }; this.RB.vao = instVao(this.RB.b);
      this.SB = { a: new Float32Array(9 * 4096), n: 0, b: gl.createBuffer() };
      this.SB.vao = vao(() => { attr(0, this.SB.b, 2, 9, 0); attr(1, this.SB.b, 3, 9, 2); attr(2, this.SB.b, 4, 9, 5); });
      this.DB = { a: new Float32Array(6 * 4096), n: 0, b: gl.createBuffer() };
      this.DB.vao = vao(() => { attr(0, this.DB.b, 2, 6, 0); attr(1, this.DB.b, 4, 6, 2); });
      // таблица шума — та же, что у шума на процессоре
      this.permTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.permTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 512, 1, 0, gl.RED, gl.UNSIGNED_BYTE, PERM);
      this._nearest();
      this.lineTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.lineTex); this._nearest();
      this.T = {}; this.smCur = 'smA';
    }
    _nearest() { const gl = this.wgl; for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE); }
    // буфер-мишень: f32 — для расчёта дыма (точно), f16 — для картинки (со сглаживанием), без расширения — 8 бит
    _target(name, w, h, fmt) {
      const gl = this.wgl; let r = this.T[name];
      if (r && r.w === w && r.h === h) return r;
      if (r) { gl.deleteTexture(r.t); gl.deleteFramebuffer(r.f); }
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      const f32 = fmt === 'f32' && this.fbf && this.f32b, f16 = !f32 && this.fbf;
      gl.texImage2D(gl.TEXTURE_2D, 0, f32 ? gl.RGBA32F : f16 ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, f32 ? gl.FLOAT : f16 ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
      const lin = f32 ? gl.NEAREST : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, lin); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, lin);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      return (this.T[name] = { t, f: fb, w, h });
    }
    _out(r) { const gl = this.wgl; gl.bindFramebuffer(gl.FRAMEBUFFER, r ? r.f : null); gl.viewport(0, 0, r ? r.w : this.canvas.width, r ? r.h : this.canvas.height); }
    _use(name) { const P = this.P[name]; this.wgl.useProgram(P.p); return P.U; }
    _bind(U, name, unit, t) { const gl = this.wgl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(U[name], unit); }
    _quad() { const gl = this.wgl; gl.bindVertexArray(this.vaoQ); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    _upload(B, stride) { const gl = this.wgl; gl.bindBuffer(gl.ARRAY_BUFFER, B.b); gl.bufferData(gl.ARRAY_BUFFER, B.a.subarray(0, B.n * stride), gl.DYNAMIC_DRAW); }
    _blur(src, tmp, sig) {
      const gl = this.wgl, U = this._use('blur');
      gl.uniform1f(U.uSig, sig);
      this._out(tmp); this._bind(U, 'uSrc', 0, src.t); gl.uniform2f(U.uSz, src.w, src.h); gl.uniform2f(U.uDir, 1, 0); this._quad();
      this._out(src); this._bind(U, 'uSrc', 0, tmp.t); gl.uniform2f(U.uDir, 0, 1); this._quad();
    }
    // одна частица / пятно: x, y, полуразмеры, поворот, вид, параметр, цвет 0…1, яркость, ещё параметры
    _q(B, x, y, hx, hy, cs, sn, kind, p1, r, g, b, a, p2 = 0, p3 = 0, p4 = 0, p5 = 0) {
      let A = B.a; const k = B.n * 16;
      if (k + 16 > A.length) { const n = new Float32Array(A.length * 2); n.set(A); A = B.a = n; }
      A[k] = x; A[k + 1] = y; A[k + 2] = hx; A[k + 3] = hy; A[k + 4] = cs; A[k + 5] = sn; A[k + 6] = kind; A[k + 7] = p1;
      A[k + 8] = r; A[k + 9] = g; A[k + 10] = b; A[k + 11] = a; A[k + 12] = p2; A[k + 13] = p3; A[k + 14] = p4; A[k + 15] = p5; B.n++;
    }

    /* ---------- дым ----------
       Как в видео: 1) плотная полоса дымки на линии клавиш с рваным колышущимся краем, ярче над звучащими нотами;
       2) над зажатой нотой — узкий столб из вытянутых вверх «языков», как над пламенем свечи;
       3) мягкое свечение вокруг роя искр, которое уходит вверх вместе с ним.
       Дым — сетка плотности в малом разрешении на видеокарте: искры и клавиши добавляют дым, он всплывает, закручивается
       и рассеивается к верху; при отрисовке шум растягивает его в вертикальные языки, затем сетка размывается и
       плавно растягивается на холст. */
    _smokeGrid() {
      const W = this.W, Ht = this.H + this._B, cs = Math.max(4, W / 190), gw = Math.ceil(W / cs) + 1, gh = Math.ceil(Ht / cs) + 1;
      if (this.gw !== gw || this.gh !== gh) { this.gw = gw; this.gh = gh; this._smokeReset = true; this.lineBuf = new Float32Array(gw * 4); this._lineKey = null; }
      this.cs = cs;
    }
    _dep(x, y, a, c) {                                       // добавить дым в точку
      const i = Math.round(x / this.cs), j = Math.round(y / this.cs);
      if (i < 0 || j < 0 || i >= this.gw || j >= this.gh) return;
      const B = this.DB; let A = B.a; const k = B.n * 6;
      if (k + 6 > A.length) { const n = new Float32Array(A.length * 2); n.set(A); A = B.a = n; }
      A[k] = i; A[k + 1] = j; A[k + 2] = a * c[0] / 255; A[k + 3] = a * c[1] / 255; A[k + 4] = a * c[2] / 255; A[k + 5] = a; B.n++;
      this.depSum += a;
    }
    _smokeStep(dt) {
      const o = this.o; this._smokeGrid(); this.DB.n = 0; this.depSum = 0;
      if (!o.on || dt <= 0) return;
      const S = this.S, t = this.time, P = this.piano, cs = this.cs;
      // источники: зажатая клавиша — столб из-под линии; удар — клуб; искры — свечение вокруг роя
      if (o.fog > 0) {
        const share = this._scale();
        for (const key in this.st) {
          const s = this.st[key], k = P.keys[s.m]; if (!k) continue;
          const puff = s.puff || 0; s.puff = Math.max(0, puff - dt * 3);
          if (!s.held && puff <= 0) continue;
          const wd = P.ww * .55 * o.fogSize, flick = .6 + .4 * vnoise(t * 6, s.m * 3.1);
          const amt = o.fog * ((s.held ? 2.2 * flick * share : 0) + puff * 6) * dt;
          for (let x = k.cx - wd; x <= k.cx + wd; x += cs * .7) {
            const e = 1 - Math.abs(x - k.cx) / wd;
            this._dep(x, this.ly - cs * (1 + R() * 2), amt * e * e, s.col);
          }
        }
        const sa = .9 * o.fog * dt;
        for (const p of this.sp) { const f = p.life / p.max; if (f > .05) this._dep(p.x, p.y, sa * f, this.pairs[p.ci][0]); }
        for (const p of this.gl) { const f = p.life / p.max; if (f > .05) this._dep(p.x, p.y, sa * .15 * f, this.pairs[p.ci][0]); }
      }
      const gl = this.wgl, gw = this.gw, gh = this.gh, decay = Math.exp(-dt / (1.25 * o.fogLife));
      this._target('smA', gw, gh, 'f32'); this._target('smB', gw, gh, 'f32');
      if (this._smokeReset) { for (const n of ['smA', 'smB']) { this._out(this.T[n]); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); } this._smokeReset = false; this.smokeMass = 0; }
      if (this.smokeMass < 1e-4 && !this.DB.n) { this.smokeMass = 0; return; }   // дыма нет — переносить нечего
      const cur = this.T[this.smCur], nxt = this.T[this.smCur === 'smA' ? 'smB' : 'smA'];
      if (this.DB.n) {
        this._out(cur); const U = this._use('dep'); gl.uniform2f(U.uG, gw, gh);
        this._upload(this.DB, 6); gl.bindVertexArray(this.DB.vao);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.drawArrays(gl.POINTS, 0, this.DB.n); gl.disable(gl.BLEND);
      }
      // перенос: всплытие + завихрения (полулагранжев шаг) и затухание
      this._out(nxt); const U = this._use('adv'); this._bind(U, 'uSrc', 0, cur.t);
      gl.uniform2f(U.uG, gw, gh); gl.uniform1f(U.uCs, this.cs); gl.uniform1f(U.uS, S); gl.uniform1f(U.uT, t); gl.uniform1f(U.uDt, dt);
      gl.uniform1f(U.uRise, 75 * this.Hs * o.fogRise * o.height); gl.uniform1f(U.uTurb, 38 * S * o.fogTurb); gl.uniform1f(U.uDecay, decay);
      this._quad();
      this.smCur = this.smCur === 'smA' ? 'smB' : 'smA';
      this.smokeMass = this.smokeMass * decay + this.depSum;              // оценка без чтения с видеокарты: нужна только чтобы знать, что дым ещё есть
    }
    _smokeShade() {
      const o = this.o, gf = this._gf || 0; if (o.fog <= 0 && gf <= .002) return null;
      if (gf <= .002 && this.smokeMass < .001) return null;
      const gl = this.wgl, gw = this.gw, gh = this.gh, cs = this.cs, W = this.W, P = this.piano, LB = this.lineBuf;
      // цвет стелющейся полосы по ширине — палитра неона; над звучащими нотами она гуще и выше
      const lk = (P._fxKey || '') + '|' + o.colorMode + '|' + o.color + '|' + o.hue + '|' + gw + '|' + W;
      if (this._lineKey !== lk) { this._lineKey = lk; for (let i = 0; i < gw; i++) { const c = this._lineColor(i * cs / W); LB[i * 4] = c[0] / 255; LB[i * 4 + 1] = c[1] / 255; LB[i * 4 + 2] = c[2] / 255; } }
      const act = []; for (const key in this.st) { const s = this.st[key], k = P.keys[s.m]; if (k && s.glow > 0) act.push(k.cx, s.glow); }
      for (let i = 0; i < gw; i++) {
        const x = i * cs; let b = 0;
        for (let n = 0; n < act.length; n += 2) { const d = (x - act[n]) / (P.ww * 2.6); b += Math.exp(-d * d) * act[n + 1]; }
        LB[i * 4 + 3] = Math.min(2.5, b);
      }
      gl.bindTexture(gl.TEXTURE_2D, this.lineTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, gw, 1, 0, gl.RGBA, gl.FLOAT, LB);
      const img = this._target('smS', gw, gh, 'f16'), tmp = this._target('smT', gw, gh, 'f16'), S = this.S;
      this._out(img); const U = this._use('shade');
      this._bind(U, 'uD', 0, this.T[this.smCur].t); this._bind(U, 'uLine', 1, this.lineTex); this._bind(U, 'uPerm', 2, this.permTex);
      gl.uniform1f(U.uCs, cs); gl.uniform1f(U.uS, S); gl.uniform1f(U.uT, this.time); gl.uniform1f(U.uLy, this.ly); gl.uniform1f(U.uH, this.H);
      gl.uniform1f(U.uFade, o.fadeAt); gl.uniform1f(U.uBand, 46 * S * o.fogBand * o.fogSize); gl.uniform1f(U.uGf, gf); gl.uniform1f(U.uStreak, o.fogStreak); gl.uniform1f(U.uFogB, o.fogBright);
      this._quad();
      this._blur(img, tmp, 1.2);
      return img;
    }
    /* ---------- лучи частиц («северное сияние») ----------
       Как Particle Rays в SeeMusic: частицы рисуются в маленький буфер, их свет размазывается полосами под углом
       с лёгким покачиванием (занавеси сияния), прошлые кадры плавно тают — после отпускания сияние ещё висит. */
    _rays() {
      const o = this.o, gl = this.wgl; if (o.rays <= 0) return null;
      if (this.sp.length || this.gl.length) this._raysT = this.time;
      if (this.time - (this._raysT || -9) >= 2) { this._raysClear = true; return null; }
      const q = o.rayRes, rw = Math.max(1, Math.ceil(this.W / q)), rh = Math.max(1, Math.ceil((this.H + this._B) / q));
      const rc = this._target('rc', rw, rh, 'f16'), sm = this._target('rsm', rw, rh, 'f16');
      this._target('rhA', rw, rh, 'f16'); this._target('rhB', rw, rh, 'f16');
      if (this._raysClear) { for (const n of ['rhA', 'rhB']) { this._out(this.T[n]); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); } this._raysClear = false; }
      // точки: яркость растёт плавно (раньше — тремя ступенями и с резким появлением)
      const B = this.RB; B.n = 0;
      const r = Math.max(.8, 1.5 * this.S * o.rayDot / q);
      const put = (p, k) => {
        const al = p.life / p.max * this._hf(p.y) * k; if (al < .02) return;
        const c = this.pairs[p.ci][1], a = (.35 + .3 * clamp(al * 3 - .5, 0, 2)) * smooth(.02, .07, al);
        this._q(B, p.x / q, p.y / q, r, r, 1, 0, 6, r, c[0] / 255, c[1] / 255, c[2] / 255, a);
      };
      for (const p of this.sp) put(p, 1);
      for (const p of this.gl) put(p, .8);
      this._out(rc); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      if (B.n) {
        let U = this._use('inst'); gl.uniform2f(U.uView, rw, rh); gl.uniform1f(U.uPx, 1); gl.uniform3f(U.uGl, 0, 0, 0);
        this._upload(B, 16); gl.bindVertexArray(B.vao);
        // точки не складываются, а объединяются (как заливка одного контура): густой рой не выжигает сияние в белое
        gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, B.n); gl.blendEquation(gl.FUNC_ADD); gl.disable(gl.BLEND);
      }
      // размазать вдоль угла: занавеси с покачиванием
      const L = o.rayLen * this.H * .16 / q, N = clamp(Math.ceil(L / 1.5), 8, 44), ang = o.rayAngle * Math.PI / 180, spr = o.raySpread * Math.PI / 180, t = this.time;
      const off = this._rayOff = this._rayOff || new Float32Array(45 * 3);
      off[0] = 0; off[1] = 0; off[2] = 1;
      for (let i = 1; i <= N; i++) {
        const f = i / N, th = ang + Math.sin(i * 1.3 + t * .7) * spr * .25 * f;
        off[i * 3] = Math.sin(th) * L * f; off[i * 3 + 1] = -Math.cos(th) * L * f; off[i * 3 + 2] = Math.pow(1 - f, 1.6) * .2 * 12 / N;
      }
      this._out(sm); let U = this._use('smear'); this._bind(U, 'uSrc', 0, rc.t);
      gl.uniform2f(U.uSz, rw, rh); gl.uniform1i(U.uN, N + 1); gl.uniform3fv(U.uOff, off); this._quad();
      // память прошлых кадров: сияние тает плавно и чуть всплывает
      const fade = Math.exp(-(this._dt || .016) / (.12 + .9 * o.rayLinger));
      const cur = this.T[this.rhCur || 'rhA'], nxtN = (this.rhCur || 'rhA') === 'rhA' ? 'rhB' : 'rhA', nxt = this.T[nxtN];
      this._out(nxt); U = this._use('hist'); this._bind(U, 'uPrev', 0, cur.t); this._bind(U, 'uSm', 1, sm.t);
      gl.uniform2f(U.uSz, rw, rh); gl.uniform1f(U.uShift, 1 / q); gl.uniform1f(U.uFade, fade); gl.uniform1f(U.uK, Math.min(1, (1 - fade) * 4));
      this._quad();
      this.rhCur = nxtN;
      return { r: nxt, q };
    }

    /* ---------- частицы → экземпляры ---------- */
    // столб света: мягкий по краям и к верху, без резких границ
    _drawColumns() {
      const o = this.o; if (o.column <= 0 || o.flash <= 0) return;
      const P = this.piano, B = this.IB;
      for (const key in this.st) {
        const s = this.st[key], k = P.keys[s.m]; if (!k || (s.fl || 0) < .02) continue;
        // высота столба — от того, сколько держат ноту: короткое касание — 35 % от наибольшей, к 1,5 с удержания — вся (не выше прежней)
        const grow = .35 + .65 * smooth(0, 1.5, s.ht || 0);
        const c = s.col, bw = P.ww * 1.2, hh = this.H * .4 * o.columnH * Math.sqrt(s.siz) * grow, a = Math.min(1, s.fl * o.column * o.flash / Math.sqrt(Math.max(1, this.active)));
        this._q(B, k.cx, this.ly - hh / 2, bw, hh / 2, 1, 0, 4, 0, c[0] / 255, c[1] / 255, c[2] / 255, a);
      }
    }
    // искра — мягкий штрих с тающим хвостом: три звена, каждое тоньше и тусклее предыдущего; яркость и цвет меняются плавно
    _drawSparks() {
      const o = this.o, S = this.S, B = this.IB, blur = .022 * o.sparkLen, cap = 36 * S * o.sparkLen * o.sparkTail;
      const WM = [1, .7, .42], AM = [1, .55, .22];
      for (const p of this.sp) {
        const f = p.life / p.max, hf = this._hf(p.y, o.sparkFade) * smooth(0, .12, p.age);
        if (hf < .03) continue;
        const e = o.sparkEase > 0 ? .12 + .88 * smooth(0, o.sparkEase, p.age) : 1;
        let dx = p.vx * e * blur, dy = p.vy * e * blur; const L = Math.hypot(dx, dy) || 1, k = L > cap ? cap / L : 1; dx *= k; dy *= k;
        const fl = clamp(f * f * 1.15, 1 / 12, 11 / 12), pr = this.pairs[p.ci], hot = pr[0], cold = pr[1], tm = Math.min(1, fl * 1.15), wt = fl > .8 ? (fl - .8) * 1.5 : 0;
        let r = cold[0] + (hot[0] - cold[0]) * tm, g = cold[1] + (hot[1] - cold[1]) * tm, b = cold[2] + (hot[2] - cold[2]) * tm;
        r = (r + (255 - r) * wt) / 255; g = (g + (255 - g) * wt) / 255; b = (b + (255 - b) * wt) / 255;
        const a0 = Math.min(1, (.25 + .75 * fl) * clamp(hf, .125, .875) * o.sparkBright);
        const len = Math.hypot(dx, dy), ux = len > 1e-4 ? -dx / len : 1, uy = len > 1e-4 ? -dy / len : 0, hl = len / 6;
        for (let sg = 0; sg < 3; sg++) {
          const cx = p.x - dx * (sg + .5) / 3, cy = p.y - dy * (sg + .5) / 3, sz = o.sparkSize * (p.big ? 1.35 : .75) * S * WM[sg];
          this._q(B, cx, cy, hl + sz * 1.7, sz * 1.7, ux, uy, 0, sz, r, g, b, a0 * AM[sg], hl);
        }
      }
    }
    _drawGlitter() {
      if (!this.gl.length) return;
      const o = this.o, S = this.S, t = this.time, base = 6 * S * o.glSize, B = this.IB;
      for (const p of this.gl) {
        const f = p.life / p.max, tw = 1 - o.glTwinkle * .5 * (1 + Math.sin(t * p.tw + p.ph * 9));
        const a = Math.min(1, (1 - f) * 8) * Math.min(1, f * 2.2) * tw * this._hf(p.y, o.glFade) * o.glBright;
        if (a < .03) continue;
        const sz = base * p.sz * (.45 + .55 * Math.min(1, f * 2)) * (p.shape ? 1 + .25 * tw : 1), c = this.pairs[p.ci][0];
        this._q(B, p.x, p.y, sz / 2, sz / 2, 1, 0, 1, p.shape, c[0] / 255, c[1] / 255, c[2] / 255, a);
      }
    }
    _drawWisps() {
      const S = this.S, ww = this.o.wispWidth;
      for (const w of this.wi) {
        const L = w.pts.length; if (L < 6) continue;
        const f = Math.max(0, w.life / w.max), a = Math.min(1, (1 - f) * 6 + .2) * (w.life > 0 ? Math.min(1, f * 3 + .25) : .5) * this._hf(w.pts[L - 1]) * this.o.wispBright, mid = Math.floor(L / 4) * 2;
        this._stroke(w.pts, 0, w.w * 2 * S * ww, w.c, .07 * a);
        this._stroke(w.pts, 0, w.w * .45 * S * ww, w.c, .35 * a);
        this._stroke(w.pts, mid, w.w * .55 * S * ww, whiten(w.c, .45), .85 * a);
      }
    }
    // полилиния → полоса треугольников с нормалями в точках (без щелей на изгибах)
    _stroke(pts, from, hw, c, a) {
      const n = (pts.length - from) >> 1; if (n < 2) return;
      const B = this.SB, px = this._px, hs = hw + px, r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
      let A = B.a; const need = (B.n + (n - 1) * 6) * 9;
      if (need > A.length) { const na = new Float32Array(Math.max(need, A.length * 2)); na.set(A); A = B.a = na; }
      const P = i => from + i * 2, nrm = i => {
        const i0 = P(Math.max(0, i - 1)), i1 = P(Math.min(n - 1, i + 1)), tx = pts[i1] - pts[i0], ty = pts[i1 + 1] - pts[i0 + 1], l = Math.hypot(tx, ty) || 1;
        return [-ty / l, tx / l];
      };
      let nA = nrm(0);
      const v = (x, y, s) => { const k = B.n * 9; A[k] = x; A[k + 1] = y; A[k + 2] = s; A[k + 3] = hs; A[k + 4] = hw; A[k + 5] = r; A[k + 6] = g; A[k + 7] = b; A[k + 8] = a; B.n++; };
      for (let i = 0; i < n - 1; i++) {
        const nB = nrm(i + 1), p = P(i), q = P(i + 1), x0 = pts[p], y0 = pts[p + 1], x1 = pts[q], y1 = pts[q + 1];
        const ax = x0 + nA[0] * hs, ay = y0 + nA[1] * hs, bx = x0 - nA[0] * hs, by = y0 - nA[1] * hs, cx = x1 + nB[0] * hs, cy = y1 + nB[1] * hs, dx = x1 - nB[0] * hs, dy = y1 - nB[1] * hs;
        v(ax, ay, 1); v(bx, by, -1); v(cx, cy, 1); v(bx, by, -1); v(dx, dy, -1); v(cx, cy, 1);
        nA = nB;
      }
    }
    // пылинки — мягкие круглые точки той же яркости
    _drawEmbers() {
      const S = this.S, t = this.time, B = this.IB;
      for (const p of this.em) {
        const f = p.life / p.max, tw = .55 + .45 * Math.sin(t * 9 + p.ph * 3);
        const a = Math.min(1, (1 - f) * 6) * f * tw * this._hf(p.y, this.o.emberFade) * this.o.emberBright; if (a < .03) continue;
        const s = p.sz * S;
        this._q(B, p.x, p.y, s * 1.25, s * 1.25, 1, 0, 2, s, p.c[0] / 255, p.c[1] / 255, p.c[2] / 255, a * .9);
      }
    }
    _drawWaves() {
      const S = this.S, B = this.IB;
      for (const w of this.wv) {
        const p = w.t / w.max, e = 1 - Math.pow(1 - p, 3), r = Math.max(.1, w.r * S * 170 * e * this.o.waveSize), a = Math.pow(1 - p, 1.6), fl = .3;
        const lw1 = 1.5 * S * (1 - p * .6) * 4 / fl, ext = r + lw1 / 2;
        this._q(B, w.x, this.ly, ext, ext * fl, 1, 0, 5, 0, w.c[0] / 255, w.c[1] / 255, w.c[2] / 255, a, r, lw1, lw1 / 4, fl);
      }
    }
    // как в видео: небольшое ровное пятно, пока нота звучит; в момент удара чуть крупнее, без белой вспышки и мигания
    _drawFlashes() {
      const o = this.o; if (o.flash <= 0) return;
      const P = this.piano, S = this.S, t = this.time, cy = this.ly, B = this.IB;
      const share = 1 / Math.pow(Math.max(1, this.active), .5);                // аккорд не пересвечивает
      for (const key in this.st) {
        const s = this.st[key], k = P.keys[s.m]; if (!k || (s.fl || 0) < .02) continue;
        // удар — мягкое набухание за ≈0,35 с, а не резкий скачок в первый кадр
        const age = t - s.t0, burst = (1 + .18 * Math.sin(Math.min(1, age / .35) * Math.PI)) * (.8 + .2 * s.siz);
        const breathe = .96 + .04 * Math.sin(t * 4 + s.m);
        const a = Math.min(.8, s.fl * o.flash * breathe * share * (.6 + .4 * s.mm));
        const R0 = 38 * S * burst * o.flashSize, c = s.col;
        this._q(B, k.cx, cy, R0, R0, 1, 0, 3, 0, c[0] / 255, c[1] / 255, c[2] / 255, a);
        this._q(B, k.cx, cy, R0 * 2.6, R0 * .28, 1, 0, 3, 0, c[0] / 255, c[1] / 255, c[2] / 255, a * o.flashLine);   // блик вдоль линии
      }
    }

    /* ---------- сборка кадра ---------- */
    _render(cw, ch, dpr) {
      const gl = this.wgl, o = this.o, W = this.W, Ht = this.H + this._B, px = this._px = W / cw;
      this.IB.n = 0; this.SB.n = 0;
      this._drawColumns(); this._drawWisps(); this._drawSparks(); this._drawGlitter(); this._drawEmbers(); this._drawWaves(); this._drawFlashes();
      const smoke = this._smokeShade(), rays = this._rays();
      // сцена: все слои складываются
      const scene = this._target('scene', cw, ch, 'f16');
      this._out(scene); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      const layer = (r, scale, a) => {
        const U = this._use('layer'); this._bind(U, 'uTex', 0, r.t);
        gl.uniform2f(U.uTS, r.w, r.h); gl.uniform2f(U.uCss, W, Ht); gl.uniform1f(U.uScale, scale); gl.uniform1f(U.uA, a); this._quad();
      };
      if (smoke) layer(smoke, 1 / this.cs, 1);
      if (rays) layer(rays.r, 1 / rays.q, Math.min(1, o.rays));
      if (this.IB.n) {
        const U = this._use('inst'); gl.uniform2f(U.uView, W, Ht); gl.uniform1f(U.uPx, px); gl.uniform3f(U.uGl, o.glSoft, o.glGlow, o.glWhite);
        this._upload(this.IB, 16); gl.bindVertexArray(this.IB.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.IB.n);
      }
      if (this.SB.n) {
        const U = this._use('strip'); gl.uniform2f(U.uView, W, Ht); gl.uniform1f(U.uPx, px);
        this._upload(this.SB, 9); gl.bindVertexArray(this.SB.vao); gl.drawArrays(gl.TRIANGLES, 0, this.SB.n);
      }
      gl.disable(gl.BLEND);
      // ореол: уменьшенная в 8 раз и размытая копия сцены
      let glow = null;
      if (o.glow > 0) {
        let src = scene;
        for (let i = 1; i <= 3; i++) {
          const d = this._target('g' + i, Math.max(1, cw >> i), Math.max(1, ch >> i), 'f16');
          this._out(d); const U = this._use('down'); this._bind(U, 'uSrc', 0, src.t); this._quad(); src = d;
        }
        this._blur(src, this._target('gt', src.w, src.h, 'f16'), Math.max(1, 1.6 * dpr));
        glow = src;
      }
      // на холст
      this._out(null); const U = this._use('fin');
      this._bind(U, 'uScene', 0, scene.t); this._bind(U, 'uGlow', 1, (glow || scene).t);
      gl.uniform2f(U.uGS, glow ? glow.w : 1, glow ? glow.h : 1); gl.uniform1f(U.uGK, glow ? Math.min(1, .55 * o.glow) : 0);
      gl.uniform1f(U.uLy, this.ly); gl.uniform1f(U.uB, this._B); gl.uniform1f(U.uHt, Ht);
      this._quad();
      gl.bindVertexArray(null);
    }
  }


  GlowSparks.DEFAULTS = DEFAULTS;
  root.GlowSparks = GlowSparks;
  if (typeof module !== 'undefined' && module.exports) module.exports = GlowSparks;
})(typeof window !== 'undefined' ? window : globalThis);

/* ═════════════════════════════ GlowBackdrop ═════════════════════════════ */
/* glow-backdrop.js — живой фон для GlowPiano. Отдельный файл: пианино о нём ничего не знает.
   Фон рисуется на своём холсте позади всей сцены, берёт у пианино только звучащие ноты, их силу и цвет.
   Цвета по умолчанию — палитра неона, над звучащими нотами фон мягко подсвечивается, на ударах «дышит».
   Всё, что движется, поднимается вверх и тает; градиенты с лёгким шумом — без полос и ступенек.

   Подключение (после glow-piano.js и glow-piano-neon.js):
     const backdrop = new GlowBackdrop(piano);                    // стиль «Аврора»
     const backdrop = new GlowBackdrop(piano, { style: 3 });      // «Боке»
     backdrop.set({ bright: 1.2 });
     backdrop.destroy();

   Стили: 0 — выключен, 1 — Аврора, 2 — Туманность, 3 — Боке, 4 — Звёзды, 5 — Шёлк, 6 — Каустика, 7 — Созвездия, 8 — Рябь, 9 — Ночь.
*/
(function (root) {
  'use strict';

  const DEFAULTS = {
    style: 1,
    bright: 1,          // общая яркость
    speed: 1,           // скорость движения
    react: 1,           // реакция на ноты: подсветка над нотами и «дыхание» на ударах
    detail: 1,          // насыщенность узора (облака, полосы, количество огней)
    vignette: .6,       // затемнение краёв
    colorMode: 0,       // 0 — цвета неона, 1 — свои
    c1: '#2f6bff', c2: '#8a3bff', c3: '#2ee6d0',
    quality: 1,         // разрешение холста относительно экрана (0.5 — быстрее)
    zIndex: 0,
    maxDpr: 1.5
  };

  const VS = `attribute vec2 aC; void main(){ gl_Position = vec4(aC, 0., 1.); }`;

  const FS = `
precision highp float;
uniform vec2 uRes; uniform float uT, uKey, uBright, uReact, uDetail, uVig, uPulse, uHit, uDpr;
uniform int uStyle, uPalN, uLN;
uniform vec3 uPal[4]; uniform vec4 uL[16]; uniform vec3 uLC[16];

float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++){ s += a*noise(p); p = p*2.03 + vec2(1.7, 9.2); a *= .5; } return s; }
vec3 pal(float x){ x = fract(x); float n = float(uPalN);
  float p = x*n; vec3 c = uPal[0];                                    // палитра по кругу: последний цвет плавно переходит в первый
  for (int j = 0; j < 4; j++){ if (j >= uPalN) break; vec3 a = uPal[j], b = j + 1 < uPalN ? uPal[j + 1] : uPal[0];
    if (p >= float(j) && p < float(j + 1)) c = mix(a, b, smoothstep(0., 1., p - float(j))); }
  return c; }

// звёздное поле: слой sc, порог th (чем выше — тем реже), всплывает со скоростью sp
float starf(vec2 p, float sc, float th, float sp, float k){
  vec2 g = (p - vec2(0., uT*sp))*sc, id = floor(g); float r = h21(id + k*17.);
  if (r < th) return 0.;
  vec2 f = fract(g) - .5 - (vec2(h21(id + 3.), h21(id + 9.)) - .5)*.6; float d = length(f);
  float tw = .55 + .45*sin(uT*(1.5 + r*3.) + r*90.);
  float s = smoothstep(.12, 0., d) + .3*exp(-d*12.);                                // ядро + мягкий ореол
  if (r > 1. - (1. - th)*.15) s += (exp(-abs(f.x)*70.)*exp(-abs(f.y)*7.) + exp(-abs(f.y)*70.)*exp(-abs(f.x)*7.))*.5;   // у самых ярких — лучики-крестик
  return s*tw;
}

// 1 — Аврора: занавеси света с чёткой нижней кромкой, тают кверху; над ними редкие звёзды
vec3 aurora(vec2 p, float v){
  vec3 c = pal(.6)*.05*smoothstep(1.1, 0., v);                                       // глубина неба
  for (int i = 0; i < 3; i++){
    float k = float(i), x = p.x*(.9 + k*.35) + k*5.3;
    float off = (fbm(vec2(x*1.1, uT*.035 + k*4.)) - .5)*.55;
    float d = v - (.42 + k*.1 + off);
    float body = smoothstep(-.03, .012, d)*(exp(-max(d, 0.)*(11. + k*3.)) + .32*exp(-max(d, 0.)*(3.5 + k))) + .22*exp(-max(-d, 0.)*18.);   // яркая кромка, хвост кверху, отсвет вниз
    float streak = .35 + .65*pow(noise(vec2(x*26. + off*40., uT*.25 + k)), 1.6);
    float rays = .75 + .25*sin(x*90. + noise(vec2(x*8., uT*.4))*6.);                // тонкие вертикальные лучи в занавеси
    c += pal(x*.18 + k*.31 + uT*.01 + max(d, 0.)*.6)*body*streak*rays*(.55 - k*.12)*(.7 + .5*uDetail);   // хвост чуть другого цвета, чем кромка
  }
  c += vec3(starf(p, 70., .965, .002, 0.))*.55*smoothstep(.35, .95, v);
  return c + pal(p.x*.1)*exp(-v*4.)*.06;
}
// 2 — Туманность: облака с прожилками, тёмная пыль и звёзды с ореолами, медленно всплывают
vec3 nebula(vec2 p, float v){
  vec2 q = p*1.25 - vec2(0., uT*.012);
  float w = fbm(q*1.4 + uT*.01), n = fbm(q*2.1 + w*1.7 + vec2(uT*.015, 0.));
  float dust = smoothstep(.25, .75, fbm(q*3.3 + 7.));
  vec3 c = mix(pal(n*.9 + .1), pal(w + .45), .45)*pow(n, 2.4)*(1.1 + uDetail*.9)*(.55 + .45*dust);
  c += pal(w + .2)*pow(fbm(q*.7 + 3.), 3.)*.25;                                    // широкое мягкое свечение за облаками
  c += pal(n + .7)*pow(smoothstep(.55, .9, n), 3.)*.5;                              // горячие ядра в самых плотных местах
  float st = starf(p, 90., .985, .006, 1.) + starf(p, 35., .99, .012, 2.)*1.4;
  return c + mix(vec3(1.), pal(n), .25)*st*.9;
}
// 3 — Боке: мягкие огни разных размеров поднимаются и тают; яркий ободок, как у настоящего объектива
vec3 bokeh(vec2 p, float v){
  vec3 c = pal(p.x*.1 + .2)*exp(-v*3.)*.07;                                         // дымка у клавиш
  float px1 = 1./max(uRes.y - uKey, 1.);                                             // один пиксель холста в единицах p
  for (int i = 0; i < 4; i++){
    float k = float(i), sc = 3. + k*2.2;
    vec2 g = p*sc + vec2(k*7.1, -uT*(.05 + .035*k)*1.4);
    vec2 id = floor(g), f = fract(g) - .5;
    float r1 = h21(id + k*13.), r2 = h21(id + k*29. + 3.), r3 = h21(id + 71.);
    if (r3 > .1 + .16*uDetail) continue;                            // огней немного: фон, а не конфетти
    float rad = .12 + .22*r2, aa = px1*sc*1.25;                       // aa — ширина сглаживания края: не уже ~1,25 пикселя
    // огонь целиком внутри своей клетки (смещение + радиус + сглаживание < ½ клетки), иначе край клетки срезал его в квадрат
    vec2 o = (vec2(r1, h21(id + k*41. + 5.)) - .5)*2.*max(.47 - rad - aa, 0.);
    float d = length(f - o), soft = mix(.5, .08, k/3.);                // дальние огни мягче
    float e0 = rad*(1. - soft) - aa*.5, e1 = rad + aa*.5;
    float disc = 1. - smoothstep(e0, e1, d);
    float rw = max(rad*.09, aa*.7);                                                  // ободок не тоньше пикселя: при медленном движении не «мерцает» лесенкой
    float rim = exp(-pow((d - rad*.9)/rw, 2.))*(k/3.)*min(1., rad*.09/rw*1.4);      // ободок только у ближних (резких) огней
    float tw = .6 + .4*sin(uT*(.6 + r1) + r2*40.);
    vec3 col = pal(r1*.5 + k*.12);
    c += (col*disc*.8 + mix(col, vec3(1.), .3)*rim*.4)*tw*(.16 + k*.05);
  }
  return c*smoothstep(-.05, .25, v)*(1. - smoothstep(.85, 1.2, v)*.6);
}
// 4 — Звёзды: три слоя звёзд всплывают с разной скоростью, полоса млечного пути, у ярких — ореол и лучики
vec3 stars(vec2 p, float v){
  float band = fbm(vec2(p.x*1.2 - p.y*.6, p.y*1.5 - uT*.01)*1.6);
  vec3 c = pal(p.x*.2 + .3)*pow(band, 3.)*.5*uDetail;
  c += pal(p.x*.2 + .6)*pow(fbm(vec2(p.x*3. - p.y*1.5, p.y*3.5 - uT*.02)), 4.)*.25*uDetail;   // мелкая пыль внутри полосы
  for (int i = 0; i < 3; i++){
    float k = float(i);
    float s = starf(p, 40. + k*45., .93 - band*.05, .004 + .006*k, k);              // в млечном пути звёзд гуще
    c += mix(vec3(1.), pal(k*.37 + p.x*.3), .35)*s*(1. - k*.25);
  }
  return c;
}
// 5 — Шёлк: плавные ленты со складками и бликом, вокруг лёгкое свечение
vec3 silk(vec2 p, float v){
  vec3 c = vec3(0.);
  for (int i = 0; i < 4; i++){
    float k = float(i);
    float y = .45 + .16*sin(p.x*1.4 + uT*.22 + k*1.7) + .07*sin(p.x*3.3 - uT*.31 + k*2.3) + (k - 1.5)*.06;
    float d = v - y, wdt = (.05 + .03*sin(p.x*.8 + k))*(1.3 - k*.1);
    float rib = exp(-d*d/(wdt*wdt)), glow = exp(-d*d/(wdt*wdt*12.));
    float fold = .65 + .35*sin(p.x*5. + d*30. + uT*.3 + k*2.);                      // складки ткани
    float sheen = pow(abs(cos(p.x*2.6 + d*14. + uT*.4 + k)), 10.);
    c += pal(k*.25 + p.x*.08)*(rib*fold*(.22 + sheen*.75*uDetail) + glow*.06)*(.6 + k*.14);
  }
  return c;
}
// 6 — Каустика: блики света, как на дне бассейна, медленно всплывают
vec3 caustic(vec2 p, float v){
  vec2 q = p*5.5 - vec2(250., 250. + uT*.12);                                       // большое смещение — так узор получается тонким, без засветки
  float t = uT*.28 + 23., acc = 1.;
  vec2 i = q;
  for (int n = 0; n < 5; n++){
    float tn = t*(1. - 3.5/float(n + 1));
    i = q + vec2(cos(tn - i.x) + sin(tn + i.y), sin(tn - i.y) + cos(tn + i.x));
    acc += 1./length(vec2(q.x/(sin(i.x + tn)/.005), q.y/(cos(i.y + tn)/.005)));
  }
  acc = 1.17 - pow(acc/5., 1.4);
  float l = clamp(pow(abs(acc), 8.), 0., 1.5);
  vec3 deep = mix(pal(.15 + p.x*.05), pal(.55), v)*.08;                             // толща воды
  vec3 col = mix(pal(p.x*.12 + uT*.01), vec3(1.), .25);
  return deep + col*l*(.3 + .25*uDetail)*smoothstep(1.15, .1, v);
}
// 7 — Созвездия: огоньки медленно всплывают, близкие соединены тонкими линиями
vec2 cpt(vec2 id, float k){
  float r = h21(id + k*37.), s = h21(id + k*37. + 5.3);
  return id + .5 + .36*vec2(sin(uT*.35*(.5 + r) + r*20.), cos(uT*.3*(.5 + s) + s*20.));
}
float seg(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; return length(pa - ba*clamp(dot(pa, ba)/dot(ba, ba), 0., 1.)); }
vec3 plexus(vec2 p, float v){
  vec3 c = pal(.5)*.035*smoothstep(1.1, 0., v);
  for (int L = 0; L < 2; L++){
    float k = float(L), sc = 4.5 + k*3.5;
    vec2 g = p*sc - vec2(k*11.3, uT*(.05 + .03*k)), id = floor(g);
    vec2 m = cpt(id, k);
    float lines = 0., dots = 0.;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
      vec2 nb = cpt(id + vec2(float(x), float(y)), k);
      float pd = length(g - nb); dots += exp(-pd*pd*900.)*1.4 + exp(-pd*18.)*.18;
      if (x == 0 && y == 0) continue;
      float len = length(nb - m), fade = smoothstep(1.35, .6, len);
      lines += smoothstep(.022, 0., seg(g, m, nb))*fade*.55;
    }
    vec3 col = pal(h21(id + k*3.)*.4 + k*.3 + p.x*.05);
    c += col*(lines*(.35 + .25*uDetail) + dots*(.6 + .4*sin(uT*1.3 + h21(id)*30.)))*(1. - k*.35);
  }
  return c*smoothstep(-.02, .2, v);
}
// 8 — Рябь: от звучащих нот вверх расходятся полукруги; в тишине изредка падают «капли»
vec3 ripple(vec2 p, float v, float ar, float span){
  vec3 c = pal(p.x/ar*.6 + .2)*exp(-v*5.)*.05;
  for (int i = 0; i < 16; i++){
    if (i >= uLN) break;
    float d = length(p - vec2(uL[i].x/span, 0.));
    float ring = pow(.5 + .5*sin(d*30. - uT*5.), 24.)*exp(-d*3.8)*smoothstep(0., .04, d);
    c += uLC[i]*ring*uL[i].y*.8;
  }
  for (int i = 0; i < 4; i++){
    float k = float(i), ph = uT/7. + k*.25, cyc = floor(ph), f = fract(ph);
    vec2 o = vec2(h21(vec2(cyc, k))*ar, .25 + .6*h21(vec2(k, cyc + 7.)));
    float d = length(p - o), r = f*.7;
    float ring = exp(-pow((d - r)/.006, 2.)) + .6*exp(-pow((d - r*.78)/.005, 2.)) + .35*exp(-pow((d - r*.58)/.004, 2.));
    c += pal(h21(vec2(cyc, k + 3.)))*ring*(1. - f)*(1. - f)*(.25 + .2*uDetail);
  }
  return c;
}

// 9 — Ночь (как фон «Night» в PianoFlow): почти чёрное небо, едва заметные тёмно-синие и фиолетовые облака, россыпь тусклых звёзд, часть мерцает
vec3 night(vec2 p, float v){
  vec3 c = vec3(.008, .012, .031);
  vec3 N0 = vec3(.106, .067, .314), N1 = vec3(.165, .059, .29), N2 = vec3(.043, .133, .314), N3 = vec3(.227, .063, .376), N4 = vec3(.063, .165, .361);
  vec2 q = p - vec2(0., uT*.003);
  float a = fbm(q*.9 + 3.), b = fbm(q*1.2 + 11.), m = fbm(q*.5 + 7.);
  vec3 neb = mix(mix(N0, N2, smoothstep(.3, .7, a)), mix(N3, N4, smoothstep(.3, .7, b)), smoothstep(.35, .65, m));
  neb = mix(neb, N1, smoothstep(.55, .8, a*b*2.));
  c += neb*smoothstep(.3, .75, a*.6 + b*.6)*.16*(.6 + .4*uDetail);                // облака еле видны, как в оригинале
  c += vec3(starf(p, 60., .945, .0015, 4.))*.22;                                  // россыпь тусклых звёзд
  c += vec3(starf(p, 22., .975, .0015, 5.))*.6;                                   // реже — яркие, мерцают
  return c;
}

// 10 — Луна (как в видео Clavier): чёрное небо, справа вверху большой тёплый серп с мягким ореолом; тень — пепельный свет
vec3 moonSky(vec2 p, float v, float ar){
  vec3 c = vec3(.004, .004, .006);
  vec2 mc = vec2(ar - .2, .76); float R = .12;
  float d = length(p - mc), aa = 1.5/max(uRes.y - uKey, 1.);
  float disc = 1. - smoothstep(R - aa, R + aa, d);
  vec2 sc = mc + vec2(-R*.52, R*.16);                                               // тень сдвинута влево — светится правый край
  float lit = disc*smoothstep(R*1.02 - aa, R*1.02 + aa*2., length(p - sc));
  float terminator = smoothstep(0., R*.18, length(p - sc) - R*1.02);               // к линии тени серп мягко темнеет
  float maria = .78 + .22*fbm((p - mc)*26. + 4.) - .18*smoothstep(.45, .8, fbm((p - mc)*9. + 1.7));   // «моря» и кратеры
  vec3 moonCol = vec3(.62, .55, .45);
  c += moonCol*lit*maria*(.35 + .65*terminator)*.62;                               // приглушённая, как в видео: фон, а не главный объект
  c += moonCol*disc*(1. - lit)*.035;                                                 // пепельный свет тёмной части
  c += vec3(.5, .42, .32)*exp(-max(d - R, 0.)/(R*.55))*.05*(1. - disc);              // тёплый ореол
  c += vec3(starf(p, 50., .985, .0006, 6.))*.12;                                     // редкие едва заметные звёзды
  return c;
}

void main(){
  vec2 fc = gl_FragCoord.xy;
  float y0 = fc.y - uKey;                                              // высота над верхом клавиатуры, px холста
  if (y0 < -4.){ gl_FragColor = vec4(0., 0., 0., 1.); return; }        // под клавиатурой фона не видно
  float span = max(uRes.y - uKey, 1.), v = y0/span;                    // 0 — верх клавиш, 1 — верх экрана
  vec2 p = vec2(fc.x, y0)/span; float ar = uRes.x/span;
  vec3 c = vec3(0.);
  if (uStyle == 1) c = aurora(p, v);
  else if (uStyle == 2) c = nebula(p, v);
  else if (uStyle == 3) c = bokeh(p, v);
  else if (uStyle == 4) c = stars(p, v);
  else if (uStyle == 5) c = silk(p, v);
  else if (uStyle == 6) c = caustic(p, v);
  else if (uStyle == 7) c = plexus(p, v);
  else if (uStyle == 8) c = ripple(p, v, ar, span);
  else if (uStyle == 9) c = night(p, v);
  else if (uStyle == 10) c = moonSky(p, v, ar);
  c *= 1. + uPulse*.55*uReact;                                         // фон «дышит» с громкостью
  // подсветка над звучащими нотами: мягкий столб света, расходится и тает кверху
  vec3 g = vec3(0.);
  for (int i = 0; i < 16; i++){
    if (i >= uLN) break;
    float dx = fc.x - uL[i].x, wdt = (55. + y0*.35)*uDpr;
    g += uLC[i]*uL[i].y*exp(-dx*dx/(wdt*wdt))*exp(-y0/(240.*uDpr))*(.35 + uL[i].z*.6);
  }
  c += g*uReact*.55;
  c += pal(fc.x/uRes.x*.5)*uHit*uReact*.06*exp(-v*2.5);               // общая вспышка на сильном ударе
  vec2 uv = fc/uRes; float vig = smoothstep(1.25, .25, length((uv - vec2(.5, .62))*vec2(1., 1.25)));
  c *= mix(1., vig, uVig)*uBright;
  c = 1. - exp(-c*1.15);                                               // мягкое тональное сжатие — яркое не выбивается в плоское белое
  c += (h21(fc + fract(uT)*71.) - .5)/255.*1.5;                        // лёгкий шум: градиенты без полос
  gl_FragColor = vec4(max(c, 0.), 1.);
}`;

  const NOTE_DEF = [.3, .6, 1];
  const hex = h => { if (Array.isArray(h)) return h; const n = parseInt(String(h).slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };

  class GlowBackdrop {
    constructor(piano, opts = {}) {
      this.piano = piano; piano.backdrop = this;
      this.o = Object.assign({}, DEFAULTS, opts);
      const c = this.canvas = document.createElement('canvas');
      c.style.cssText = `position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:${this.o.zIndex}`;
      (this.o.container || document.body).prepend(c);
      const gl = this.gl = c.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: false });
      if (!gl) throw new Error('GlowBackdrop: WebGL недоступен');
      // шейдер фона собирается только когда фон включён, и параллельно (KHR_parallel_shader_compile): раньше синхронная сборка
      // при каждом запуске замораживала страницу на ~7 с, даже с выключенным фоном. Готовность — _prog() в кадре
      this.PAR = gl.getExtension('KHR_parallel_shader_compile');
      this.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      this.Lf = new Float32Array(64); this.LCf = new Float32Array(48); this.pf = new Float32Array(12);
      this.t = 0; this.pulse = 0; this.hit = 0; this._last = performance.now();
      this._frame = this._frame.bind(this);
      this._raf = requestAnimationFrame(this._frame);
    }
    set(opts) { Object.assign(this.o, opts); return this; }
    destroy() { cancelAnimationFrame(this._raf); this.canvas.remove(); const e = this.gl.getExtension('WEBGL_lose_context'); e && e.loseContext(); if (this.piano.backdrop === this) this.piano.backdrop = null; }

    // программа фона: создать (один раз), дождаться сборки, затем один раз настроить атрибут и uniform-ы. false — ещё не готова
    _prog() {
      const gl = this.gl;
      if (this.U) return true;
      if (this._dead) return false;
      if (!this.p) {
        const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
        const p = this.p = gl.createProgram(); this._fs = sh(gl.FRAGMENT_SHADER, FS);
        gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, this._fs); gl.linkProgram(p);
      }
      const p = this.p;
      if (this.PAR && !gl.getProgramParameter(p, this.PAR.COMPLETION_STATUS_KHR)) return false;
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { this._dead = true; console.error('GlowBackdrop:', gl.getShaderInfoLog(this._fs) || gl.getProgramInfoLog(p)); return false; }
      gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
      const loc = gl.getAttribLocation(p, 'aC'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const U = {};
      ['uRes', 'uT', 'uKey', 'uBright', 'uReact', 'uDetail', 'uVig', 'uPulse', 'uHit', 'uDpr', 'uStyle', 'uPalN', 'uLN', 'uPal', 'uL', 'uLC']
        .forEach(n => U[n] = gl.getUniformLocation(p, n));
      this.U = U; return true;
    }

    _frame(now) {
      this._raf = requestAnimationFrame(this._frame);
      const P = this.piano, o = this.o, gl = this.gl, c = this.canvas;
      const dt = Math.min(.05, Math.max(0, (now - this._last) / 1000)); this._last = now;
      c.style.display = o.style > 0 ? 'block' : 'none';
      if (o.style <= 0 || !P.keys) return;
      if (!this._prog()) return;
      this.t += dt * o.speed;
      const dpr = Math.min(o.maxDpr, root.devicePixelRatio || 1) * Math.max(.3, Math.min(1, o.quality));
      const W = Math.max(1, Math.round(innerWidth * dpr)), H = Math.max(1, Math.round(innerHeight * dpr));
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      const r = P.el.getBoundingClientRect(), keyTop = r.top + (P.h - P.kh);    // верх клавиш на экране
      // ноты: x на экране, сила с плавным подъёмом, вспышка удара, цвет ноты
      this.Lf.fill(0); this.LCf.fill(0);
      const L = P.lights || []; let loud = 0, hit = 0;
      for (let i = 0; i < L.length; i++) {
        const m = L[i], e = P.energy[m], ee = e * e * (3 - 2 * e) * (P._velBright ? P._velBright(P.velo[m] || 100) : 1);
        const h = P.held[m] ? Math.exp(-(P.time - P.tOn[m]) * 6) * (P.velo[m] || 100) / 127 : 0;
        const k = P.keys[m]; if (!k) continue;
        this.Lf[i * 4] = (r.left + k.cx) * dpr; this.Lf[i * 4 + 1] = ee; this.Lf[i * 4 + 2] = h;
        this.LCf.set((P._noteCol && P._noteCol(m)) || NOTE_DEF, i * 3);
        loud = Math.max(loud, ee); hit = Math.max(hit, h);
      }
      this.pulse += (loud * .8 - this.pulse) * Math.min(1, dt * (loud > this.pulse ? 8 : 1.6));   // быстро вспыхивает, медленно гаснет
      this.hit = Math.max(hit, this.hit - dt * 2.5);
      const pal = o.colorMode === 1 ? [o.c1, o.c2, o.c3].map(hex) : (P._fxPal ? P._fxPal() : P.o.palette.map(hex)), n = Math.min(4, pal.length);
      this.pf.fill(0); for (let j = 0; j < n; j++) this.pf.set(pal[j], j * 3);
      const U = this.U;
      gl.viewport(0, 0, W, H);
      gl.uniform2f(U.uRes, W, H); gl.uniform1f(U.uT, this.t); gl.uniform1f(U.uKey, (innerHeight - keyTop) * dpr);
      gl.uniform1f(U.uBright, o.bright); gl.uniform1f(U.uReact, o.react); gl.uniform1f(U.uDetail, o.detail); gl.uniform1f(U.uVig, o.vignette);
      gl.uniform1f(U.uPulse, this.pulse); gl.uniform1f(U.uHit, this.hit); gl.uniform1f(U.uDpr, dpr);
      gl.uniform1i(U.uStyle, o.style); gl.uniform1i(U.uPalN, n); gl.uniform1i(U.uLN, L.length);
      gl.uniform3fv(U.uPal, this.pf); gl.uniform4fv(U.uL, this.Lf); gl.uniform3fv(U.uLC, this.LCf);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }
  GlowBackdrop.DEFAULTS = DEFAULTS;
  GlowBackdrop.STYLES = ['Выключен', 'Аврора', 'Туманность', 'Боке', 'Звёзды', 'Шёлк', 'Каустика', 'Созвездия', 'Рябь', 'Ночь', 'Луна'];
  root.GlowBackdrop = GlowBackdrop;
})(typeof window !== 'undefined' ? window : this);
