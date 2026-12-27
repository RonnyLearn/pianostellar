/* glow-piano.js — пианино со светом и мягкими тенями в стиле PianoGlow. Один файл, без зависимостей.

   Что внутри:
     • 3D-клавиатура: цветной свет от звучащих нот, мягкие тени чёрных клавиш (модель PianoGlow),
       блики, тень у основания чёрных клавиш, физика нажатия (пружина, демпфер, отскок от войлока);
     • яркость света зависит от силы нажатия (velocity);
     • пресеты «время суток»: default / day / night / sunny.
   Только пианино: без звука, интерфейса, лучей и неоновой линии. Клавиатура занимает весь контейнер.

   Подключение:
     <div id="piano" style="position:absolute; left:0; right:0; bottom:0; height:180px"></div>
     (подключи файл glow-piano.js обычным тегом script, затем:)
     const piano = new GlowPiano(document.getElementById('piano'), { preset: 'default', range: [36, 96] });
     piano.noteOn(60, 110);          // MIDI-номер, сила 1–127
     piano.noteOff(60);
     piano.set({ contrast: 1.8, softness: 1 });
     piano.setPreset('night');

   Встроенный ввод (по желанию): { input: { mouse: true, qwerty: true, midi: true },
     onNoteOn: (m, vel) => мойЗвук.play(m, vel), onNoteOff: m => мойЗвук.stop(m) }
   Педали нет: отпущенная клавиша всегда гаснет.
*/
(function (root) {
  'use strict';

  /* ---------- пресеты «время суток» (значения PianoGlow) ---------- */
  const PRESETS = {
    default: { ambient: .70, intensity: 1.2, spread: 2,    height: .60, angle: -30, position: 1.05, softness: .55, fade: 150, shape: 'fan' },
    day:     { ambient: .85, intensity: 1.4, spread: 2,    height: 1.06, angle: -20, position: 1.10, softness: .55, fade: 120, shape: 'round' },
    night:   { ambient: .32, intensity: 1.8, spread: 1.25, height: .77, angle: -1,  position: 1.05, softness: .92, fade: 150, shape: 'fan' },
    sunny:   { ambient: 1.0, intensity: 1.2, spread: 2,    height: .60, angle: -30, position: 1.05, softness: .55, fade: 150, shape: 'fan' }
  };
  const SHAPES = { round: [1, 1, 0], wide: [1.6, .7, 0], fan: [1.15, 1.4, .7] };

  const DEFAULTS = Object.assign({}, PRESETS.default, {
    range: [36, 96],            // диапазон MIDI; нижняя нота округляется вниз до «до» (C)
    palette: ['#12d8ff', '#6fe3ff', '#ffb35c', '#ff7a12'],   // градиент слева направо — цвет света нот
    // свет и тени
    seams: .25,                 // заметность стыков между белыми клавишами: 0 — почти сплошная клавиатура, 1 — чёткие щели
    keyGlow: 1,                 // сила заливки нажатой клавиши цветом
    theme: 0,                   // тема клавиш: 0 — нет, 1 — слоновая кость, 2 — мрамор, 3 — перламутр, 4 — дерево
    themeWhite: true,           // применять тему к белым (нижним) клавишам
    themeBlack: true,           // применять тему к чёрным (верхним) клавишам
    fxSpeed: .35,               // скорость движения узора в клавишах
    // контраст > 1: в пятне света тень темнит и саму клавишу — тени видно и там, где свет слабый;
    // blackRaise — насколько чёрные выше белых для теней (у PianoGlow 4): 7 — тени от света длиннее и хорошо читаются
    shadows: 1, contrast: 1.35, curve: 0, blackRaise: 7, ao: 0,
    attack: .05,                // с — появление света ноты
    overlay: 1,                 // нажатая клавиша: 0 — ровная заливка, 1 — «Океан», 2 — «Северное сияние», 3 — «Лава», 4 — «Огонь», 5 — «Плазма», 6 — «Жидкий металл», 7 — «Туманность», 8 — без заливки и света, 9 — свет без заливки
    // нажатие
    pressDepth: 1, stiffness: 900, damping: 38, felt: .22,
    // сила нажатия → свет
    velBright: .75, velGamma: 1.3, velFloor: .2, velSize: .35,
    maxDpr: 2,
    input: { mouse: false, qwerty: false, midi: false },
    onNoteOn: null, onNoteOff: null
  });

  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const hex = h => { if (Array.isArray(h)) return h; const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const BLK = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0], isBlack = m => BLK[((m % 12) + 12) % 12] === 1;
  const WHITE = [1, 1, 1], BLACK = [0, 0, 0], OFFC = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];

  /* ---------- шейдеры ---------- */
  const VS = `
attribute vec2 aC;
uniform vec4 uRect;
uniform vec3 uView;
varying vec2 vPos;
void main(){
  vec2 p = mix(uRect.xz, uRect.yw, aC*.5 + .5);
  vPos = p;
  gl_Position = vec4(p.x/uView.x*2. - 1., (p.y + uView.z)/uView.y*2. - 1., 0., 1.);
}`;
  const COMMON = `
  precision highp float;
  varying vec2 vPos;
  uniform vec3 uView;
  uniform float uTime, uWW;
  uniform vec3 uPal[4]; uniform int uPalN;
  uniform vec4 uL[16];      // свет нот: x, сила, вспышка удара, midi
  uniform vec3 uLC[16];     // цвет × сила
  uniform int uLN;
  float h21(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f);
    return mix(mix(h21(i), h21(i + vec2(1., 0.)), f.x), mix(h21(i + vec2(0., 1.)), h21(i + vec2(1., 1.)), f.x), f.y); }
  float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++){ s += a*vn(p); p = p*2.03 + 17.1; a *= .5; } return s/.9375; }
  vec3 palAt(float x){
    float p = clamp(x, 0., 1.)*float(uPalN - 1); vec3 c = uPal[0];
    for (int j = 0; j < 3; j++){ if (j >= uPalN - 1) break; c = mix(c, uPal[j + 1], clamp(p - float(j), 0., 1.)); }
    return c;
  }`;
  const KEYS_HEAD = COMMON + `
  uniform sampler2D uKeys;
  uniform float uLo, uOff, uWhites, uAmbient, uShadow, uContrast, uSoft, uLampZ, uOffX, uRadius, uCy, uHB, uFan, uCurve;
  uniform float uSeam, uKeyGlow, uOverlay, uAO, uFx, uTheme, uThemeW, uThemeB;
  uniform vec2 uRot, uShape;
  uniform vec3 uKW, uKB;    // свой цвет белых и чёрных клавиш (множитель к обычному; 1 — как есть)
  uniform float uYS;        // сжатие вдоль клавиш до пропорций PianoGlow (длина ≈ 5,2 ширины): у высоких клавиш тени тянутся вместе с ними
  const float BW = .6, BH = .62;
  float offC(float i){ if (i < .5) return 0.; if (i < 1.5) return 2.; if (i < 2.5) return 4.; if (i < 3.5) return 5.; if (i < 4.5) return 7.; if (i < 5.5) return 9.; return 11.; }
  float midiW(float i){ float j = i + uOff; return uLo + floor(j/7.)*12. + offC(mod(j, 7.)); }
  bool hasBlack(float i){ float L = mod(i + uOff, 7.); return i >= 0. && i < uWhites - 1. && !(abs(L - 2.) < .5 || abs(L - 6.) < .5); }
  vec4 kd(float m){ return KTEX(uKeys, vec2((m + .5)/128., .25)); }
  float kdep(float m){ return KTEX(uKeys, vec2((m + .5)/128., .75)).r; }
  /* зазор между отрезком «лампа → пиксель» и коробкой клавиши (pianoShadowSeparation из PianoGlow) */
  float shadowSeparation(vec3 origin, vec3 ray, vec3 halfSize){
    vec3 halfRay = ray*.5;
    vec3 axisDistance = abs(origin + halfRay) - halfSize - abs(halfRay);
    vec3 rayAbs = abs(ray);
    vec3 crossDistance = abs(cross(origin, ray)) - halfSize.yzx*rayAbs.zxy - halfSize.zxy*rayAbs.yzx;
    vec3 axisLength = sqrt(ray.yzx*ray.yzx + ray.zxy*ray.zxy);
    crossDistance /= max(axisLength, vec3(.00001));
    crossDistance -= (1. - step(vec3(.00001), axisLength))*100000.;
    vec3 sep = max(axisDistance, crossDistance);
    return max(sep.x, max(sep.y, sep.z));
  }
  /* зазор по одной оси между отрезком и коробкой: сам зазор не больше полного, поэтому если он уже шире размытия — клавиша тени не даёт */
  float axisGap(float o, float r, float h){ return abs(o + r*.5) - h - abs(r*.5); }
  float fade5(float t){ return t*t*t*(t*(t*6. - 15.) + 10.); }
  /* мягкая тень от лампы над клавишами: у основания чёрной клавиши чёткая, дальше мягче; своя клавиша свой свет не закрывает */
  float keyShadow(vec3 fp, vec3 lp, float src){
    fp.y *= uYS; lp.y *= uYS;                         // считаем в пропорциях PianoGlow: тень вытягивается вместе с длиной клавиш
    vec3 rd = fp - lp;
    // полоса поиска чёрных клавиш шире самого большого размытия, иначе тень обрывается резким краем
    float maxSoft = max(.5, uSoft*2.6);
    float xLo = min(fp.x, lp.x) - maxSoft - uWW*3., xHi = max(fp.x, lp.x) + maxSoft + uWW*3.;   // +2 клавиши запаса под плавное затухание у краёв
    float pen = clamp((uHB - fp.z)/max(lp.z - fp.z, .0001), 0., 1.);
    float softBase = uSoft*pen, sh = 1.;
    float b0 = floor(xLo/uWW) - 1.;
    xHi = min(xHi, (b0 + 62.)*uWW);                                    // не дальше, чем успеет пройти цикл
    float fw = uWW*2., hw = uWW*BW*.5, len = uView.z*BH*uYS, zLo = -uHB*2.5;   // у краёв полосы тени затухают плавно, а не обрезаются
    for (int j = 0; j < 64; j++){
      float i = b0 + float(j), bx = (i + 1.)*uWW;
      if (bx - hw > xHi) break;
      if (!hasBlack(i)) continue;
      float m = midiW(i) + 1.;
      if (abs(m - src) < .5) continue;
      float far = length(vec2(max(abs(fp.x - bx) - hw, 0.), max(fp.y - len, 0.)));
      // полутень растёт с удалением от чёрной клавиши умеренно (как в piano-shadows): тень остаётся чёткой и читается до края пятна
      float soft = max(.5, softBase + uSoft*.25*min(far/max(lp.z, 1.), 1.6));
      if (axisGap(lp.x - bx, rd.x, hw) >= soft) continue;              // далеко сбоку — тени нет (тот же ответ, что дал бы полный расчёт)
      float dp = kdep(m), hb = uHB*(1. - dp*.6);
      vec3 center = vec3(bx, (len - 60.)*.5, (hb + zLo)*.5), hs = vec3(hw, (len + 60.)*.5, (hb - zLo)*.5);
      float sep = shadowSeparation(lp - center, rd, hs);
      if (sep >= soft) continue;
      float t0 = clamp((sep + soft)/(2.*soft), 0., 1.);
      float w = smoothstep(xLo, xLo + fw, bx)*(1. - smoothstep(xHi - fw, xHi, bx));
      sh *= mix(1., fade5(t0), w);                    // плавный переход без изломов там, где тени накладываются
      if (sh < .00001) return 0.;                     // порог совсем низкий: иначе на слабых тенях виден рваный край
    }
    return sh;
  }
  `;
  const FS_KEYS = KEYS_HEAD + `
  float fbm6(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 6; i++){ s += a*vn(p); p = p*2.03 + 17.1; a *= .5; } return s/.96875; }   // шесть октав: больше мелких деталей
  /* круглые точки (искры, угольки): g — координаты, thr — доля клеток с точкой */
  float dots(vec2 g, float thr){ vec2 id = floor(g), f = fract(g) - .5, o = (vec2(h21(id + 3.1), h21(id + 8.7)) - .5)*.55; return step(thr, h21(id))*smoothstep(.2, .0, length(f - o))*(.6 + .4*sin(uFx*5. + h21(id + 1.9)*40.)); }
  /* ячейки Вороного: x — расстояние до ближайшего центра, y — до второго, z — случайное число ячейки; центры медленно дрейфуют */
  vec3 vor(vec2 p, float t){
    vec2 n = floor(p), f = fract(p); float F1 = 8., F2 = 8., id = 0.;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){
      vec2 g = vec2(float(i), float(j)), c = n + g, o = vec2(h21(c), h21(c + 57.3));
      o = .5 + .42*sin(t*(.25 + .3*o.yx) + 6.283*o);
      vec2 r = g + o - f; float d = dot(r, r);
      if (d < F1){ F2 = F1; F1 = d; id = h21(c + 13.7); } else if (d < F2) F2 = d;
    }
    return vec3(sqrt(F1), sqrt(F2), id);
  }
  void main(){
    float x = vPos.x, yd = -vPos.y, kh = uView.z, t = uTime;      // yd — вниз от верхнего края клавиш
    float bI = floor(x/uWW + .5) - 1., bx = (bI + 1.)*uWW;
    bool bOk = hasBlack(bI);
    float bm = midiW(bI) + 1.;
    float bd = bOk ? kdep(bm) : 0.;
    float bh = kh*BH;                                   // длина чёрной клавиши не меняется при нажатии
    bool blk = bOk && abs(x - bx) < uWW*BW*.5 && yd < bh;
    float wi = floor(x/uWW);
    float midi, z = 0., press = 1., edge = 99.; vec3 N = vec3(0., 0., 1.), alb;   // edge — расстояние до бокового края клавиши
    float onKey = 1., glowK = 1., gapD = 0., ydk = yd;  // onKey — 0 в щели под передним краем нажатой белой; glowK — свечение мягко гаснет к краю; gapD — глубина в щели 0…1; ydk — высота на самой клавише (едет вниз при нажатии)
    if (blk){
      midi = bm; z = uHB*(1. - bd*.6);
      float ex = uWW*BW*.5 - abs(x - bx); edge = ex;
      if (ex < 2.) N = normalize(vec3(sign(x - bx)*(1. - ex/2.)*1.2, 0., 1.));
      float face = 6.*(1. - bd*.5), fy = bh - yd;
      if (fy < face){ N = normalize(vec3(N.x, (1. - fy/face)*1.6, 1.)); z *= fy/face; }
      alb = mix(vec3(.018, .018, .026), vec3(.075, .075, .1), smoothstep(0., bh, yd));
      alb += vec3(.1)*(1. - smoothstep(0., 1.2, abs(fy - face)));
    } else {
      midi = midiW(wi);
      float dp = kdep(midi), tt = yd/kh;
      z = -dp*kh*.06*tt;
      N = normalize(vec3(0., dp*.18, 1.));
      float ex = min(x - wi*uWW, (wi + 1.)*uWW - x); edge = ex;
      if (ex < 1.4) N = normalize(vec3(sign(x - (wi + .5)*uWW)*(1. - ex/1.4)*.9, N.y, 1.));
      float lip = kh*.03*dp, fy = kh - lip - yd;
      onKey = smoothstep(-2.5, 2.5, fy);
      glowK = smoothstep(-2., kh*.025 + 4., fy);          // у самой кромки свечение плавно уходит, без резкого обрыва
      gapD = clamp(-fy/max(lip, 1.), 0., 1.);
      ydk = yd - dp*kh*(.03 + .07*tt);                  // так же, как едет текстура темы
      if (fy < 8.) N = normalize(vec3(N.x, pow(1. - clamp(fy, 0., 8.)/8., 1.6)*1.1, 1.));   // скруглённая передняя кромка: блик на ней расплывается, а не горит нитью
      press *= mix(.9, 1., smoothstep(-1.5, 1.5, fy));                 // передняя кромка нажатой клавиши почти не темнеет
      press *= 1. - dp*.45*uSeam*exp(-ex/(1.5 + uWW*.12));
      alb = mix(vec3(.84, .85, .89), vec3(.975, .975, .99), smoothstep(0., kh*.55, yd));
      alb *= 1. - .6*uSeam*(1. - smoothstep(0., .9, ex));
    }
    alb *= blk ? uKB : uKW;
    if (uTheme > .5 && (blk ? uThemeB : uThemeW) > .5){
      // тема клавиш: меняет материал (цвет поверхности), а фаски, тени и свет остаются общими
      // текстура привязана к клавише: нажатая клавиша уходит вглубь, и её узор едет вместе с ней — вниз к переднему краю и чуть мельче
      float dpt = clamp(kdep(midi), 0., 1.), kcx = blk ? bx : (wi + .5)*uWW;
      vec2 tp = vec2(kcx + (x - kcx)*(1. + (blk ? 0. : dpt*.12)), yd - dpt*kh*(.03 + .07*yd/kh))/uWW;
      float th = uTheme, ms = fract(midi*.6180339)*30., tt = uFx;
      vec3 delta = blk ? alb - vec3(.046) : vec3(0.);
      float lum = blk ? 1. : clamp(dot(alb, vec3(.333))/.92, 0., 1.);
      vec3 m;
      if (th < 1.5){                   // слоновая кость и эбен
        float st = vn(vec2(tp.x*10. + ms, tp.y*.35))*.6 + vn(vec2(tp.x*27. + ms, tp.y*.8))*.4;
        m = blk ? vec3(.016, .015, .017) + vec3(.012)*st
                : mix(vec3(.88, .83, .7), vec3(.96, .93, .83), st)*(.94 + .06*fbm(tp*2.5 + ms))*(1. - .08*smoothstep(.3, 1., yd/kh));
      } else if (th < 2.5){            // мрамор: белый с серыми жилами / чёрный с золотыми
        vec2 q = tp*vec2(.22, .16);
        float w = fbm(q*2. + 4.), v = fbm(q*3. + w*1.9), vein = pow(1. - abs(v*2. - 1.), 9.), fine = pow(1. - abs(fbm(q*9. + w*2.)*2. - 1.), 14.)*.5;
        m = blk ? mix(vec3(.022, .022, .028), vec3(.78, .58, .22)*.55, clamp(vein*.9 + fine, 0., 1.)*.75)
                : mix(vec3(.94, .945, .96), vec3(.42, .44, .5), clamp(vein*.8 + fine, 0., 1.)*.8);
      } else if (th < 3.5){            // перламутр: радужные переливы плывут по клавишам
        float f = fbm(vec2(tp.x*.28, tp.y*.18) + vec2(tt*.04, 0.))*1.6 + tp.x*.03;
        vec3 ir = .5 + .5*cos(6.283*(f + vec3(0., .33, .67)));
        m = blk ? vec3(.035, .035, .05) + ir*.07 : mix(vec3(.94, .93, .95), ir, .2);
      } else {                         // дерево: светлый клён и тёмный орех, волокна вдоль клавиши
        float gr = vn(vec2(tp.x*7. + ms, tp.y*.22))*.55 + vn(vec2(tp.x*25. + ms, tp.y*.5))*.45;
        m = blk ? vec3(.13, .07, .04)*(.65 + .7*gr) : vec3(.88, .73, .5)*(.84 + .3*gr);
      }
      alb = max(m*lum + delta, vec3(0.));
    }
    float ao = 1.;
    if (!blk) for (int s = -1; s <= 1; s++){
      float bb = bI + float(s);
      if (!hasBlack(bb)) continue;
      float dx = max(abs(x - (bb + 1.)*uWW) - uWW*BW*.5, 0.), dy = max(yd - kh*BH, 0.);
      ao = min(ao, 1. - uAO*exp(-length(vec2(dx, dy))/6.));
    }
    vec4 k = kd(midi); vec3 kc = k.rgb; float ke = k.a;
    // свет нот: пятно (круг / широкое / веер), лампа за клавиатурой, мягкие тени, блик
    vec3 wp = vec3(x, yd, z), V = normalize(vec3(0., .35, 1.)), diff = vec3(0.), spec = vec3(0.);
    float shOcc = 0.; vec3 lamb = vec3(0.);                              // lamb — общий цвет света вокруг, им подсвечиваются края
    // свет нот — лампа над клавиатурой (модель PianoGlow): пятно на верхе клавиш, чёрные отбрасывают мягкие тени на белые
    for (int i = 0; i < 16; i++){
      if (i >= uLN) break;
      vec2 c = vec2(uL[i].x, uCy), d = vec2(x, yd) - c, dg = vec2(d.x, -d.y);
      vec2 lc = vec2(dot(dg, uRot), dot(dg, vec2(-uRot.y, uRot.x)));
      float fanW = 1. - uFan*clamp(lc.y/(uRadius*uShape.y), -1., 1.);
      float dx = lc.x/(uShape.x*fanW), dy = lc.y/uShape.y, distSq = dx*dx + dy*dy;
      if (distSq >= uRadius*uRadius) continue;
      float atten = pow(1. - sqrt(distSq)/uRadius, 2.4);
      lamb += uLC[i]*atten;
      float along = clamp(d.y/kh, -1., 1.);
      vec3 lamp = vec3(c.x + uOffX + uCurve*along*along, c.y, uLampZ), Ld = normalize(lamp - wp);
      float NdL = dot(N, Ld);
      if (NdL <= 0.) continue;
      float shd = 1.;
      // гаснущий или далёкий свет вносит меньше видимого порога (< ½ уровня из 255) — тень для него не считаем: это самая дорогая часть кадра
      if (uShadow > 0. && !blk && atten*dot(uLC[i], vec3(.3, .5, .2)) > .0015){
        float raw = keyShadow(wp + N*.15, lamp, uL[i].w);
        raw = uContrast < 1. ? mix(1., raw, uContrast) : pow(raw, uContrast);
        shd = mix(1., raw, uShadow);
        shOcc = max(shOcc, (1. - shd)*clamp(atten*dot(uLC[i], vec3(.3, .5, .2))*4., 0., 1.)*smoothstep(0., .25, NdL));   // затухает вместе со светом, без резкой границы
      }
      float gz = NdL/sqrt(Ld.z*Ld.z + .09); diff += uLC[i]*(gz/(1. + gz/3.))*1.3*atten*shd;
      spec += uLC[i]*pow(max(dot(N, normalize(Ld + V)), 0.), 40.)*.25*atten*(1. - atten)*shd;
    }
    vec3 lighting = diff + spec;
    vec3 dirL = normalize(vec3(0., -.3, 1.)), hd = normalize(normalize(vec3(0., -.5, 1.)) + vec3(0., 0., 1.));
    float dn = dot(N, dirL)*.5 + .5, sp = max(dot(N, hd), 0.);
    vec3 base = blk ? alb*(1. + (.04 + dn*.09 + pow(sp, 48.)*.3)*4.) + vec3(.06)*pow(sp, 90.)
                    : alb*(.12 + dn*.76) + alb*pow(sp, 32.)*.15;
    if (blk) base *= 1. - bd*.22;                                       // нажатая чёрная клавиша уходит вглубь и темнеет, форма прежняя
    base *= uAmbient*ao;
    base *= 1. - clamp((uContrast - 1.)*.45, 0., .85)*shOcc;          // контраст > 1 темнит и саму клавишу в тени
    // цвет нажатой клавиши: 0 — ровная заливка, 1 — «Океан», 2 — «Северное сияние», 3 — «Лава», 4 — «Огонь»,
    // 5 — «Плазма», 6 — «Жидкий металл», 7 — «Туманность», 8 — без заливки и света, 9 — свет без заливки.
    // Узор считается в ширинах клавиши и общий на все клавиши; считается только у нажатых; ни одна клавиша не уходит в чёрное.
    vec3 glow = kc;
    if (uOverlay > .5 && uOverlay < 7.5 && ke > .004){
      vec2 uv = vec2(x/kh*1.2, ydk/kh*1.4);
      float ov = uOverlay, t = uFx;
      vec2 p = vec2(x, ydk)/uWW;
      float hh = ydk/kh;                                   // 0 — верх клавиши, 1 — передний край
      float gx = x/uView.x;
      vec3 alt = palAt(clamp(gx + (gx < .5 ? .3 : -.3), 0., 1.)), wht = vec3(1.);   // alt — второй цвет из той же палитры, что у неона: свой оттенок не выдумываем
      if (ov < 1.5){                   // океан: каустика в трёх масштабах, глубина и мелкая рябь
        vec2 q = uv + vec2(fbm(uv*2.5 + vec2(0., t*.4)) - .5, fbm(uv*2.5 + vec2(5.2, -t*.35)) - .5)*.6;
        float nA = vn(q*5. + vec2(0., t*.3)), nB = vn(q*6. + vec2(9., -t*.25)), nC = vn(q*13. + vec2(3., t*.5));
        float c1 = pow(1. - abs(fract(nA*4.) - .5)*2., 2.6), c2 = pow(1. - abs(fract(nB*4.) - .5)*2., 2.6), c3 = pow(1. - abs(fract(nC*5.) - .5)*2., 3.);
        float caus = c1*.55 + c2*.4 + c3*.25, depth = .82 + .18*fbm(uv*1.4 + t*.1);
        glow = mix(kc*(.62 + caus*.55)*depth, wht, clamp(caus - .25, 0., 1.)*.38);
        glow += kc*vn(q*30. + t)*.07;
      } else if (ov < 2.5){            // северное сияние: колышущиеся занавеси из лучей трёх размеров, светлая кромка, искорки
        float sway = fbm(vec2(p.x*.35, t*.12))*3.2 + vn(vec2(p.x*1.3, t*.35))*.8;
        float curt = fbm6(vec2(p.x*.9 + sway, t*.1));
        float rays = vn(vec2(p.x*4.2 + sway*2., p.y*.05 - t*.35))*.5 + vn(vec2(p.x*9.5 + sway*3., p.y*.09 + t*.5))*.3 + vn(vec2(p.x*22. + sway*4., p.y*.2 - t*.8))*.2;
        rays = pow(rays, 1.4)*1.8;
        float a = smoothstep(.2, .8, curt)*(.25 + rays);
        a *= smoothstep(0., .12, hh)*(1.05 - .35*hh);
        float hem = pow(1. - abs(fract(p.y*.08 - t*.1 + curt*1.2) - .5)*2., 6.)*a;
        vec3 cc = mix(kc, alt, .55*smoothstep(.25, .9, curt*.8 + hh*.4));
        glow = cc*(.46 + a*.85) + mix(cc, wht, .6)*hem*.55;
        glow += wht*pow(vn(vec2(p.x*37., p.y*3. - t*2.)), 6.)*.18*a;
      } else if (ov < 3.5){            // лава: плиты корки с жаром у трещин, две сетки трещин, угольки
        vec2 q = p*vec2(.62, .5) + vec2(0., t*.05);
        q += (vec2(fbm(q*1.6 + t*.04), fbm(q*1.6 + 7.3 - t*.03)) - .5)*.55;
        vec3 v = vor(q, t), v2 = vor(q*2.7 + 3.1, t*1.3);
        float edge = v.y - v.x;
        float crack = 1. - smoothstep(0., .34, edge), core = 1. - smoothstep(0., .07, edge), fine = 1. - smoothstep(0., .1, v2.y - v2.x);
        float beat = .88 + .12*sin(t*1.6 + v.z*40.), crust = .35 + .65*fbm6(q*5. + v.z*9.), warm = exp(-edge*3.2);
        vec3 plate = kc*(.26 + .22*crust)*(.75 + .5*v.z) + kc*.55*warm*warm;
        glow = mix(plate, kc*1.25*beat, crack*(.45 + .55*fbm(q*7.)));
        glow = mix(glow, kc*1.1, fine*.28*(1. - crack));
        glow = mix(glow, wht, core*.4*beat);
        glow += mix(kc, wht, .5)*dots(vec2(p.x*14., p.y*10. + t*1.5), .78)*1.1*crack;
      } else if (ov < 4.5){            // огонь: два слоя языков, горячее белое ядро, искры, угли у основания
        vec2 q = vec2(p.x*.75, p.y*.3 - t*1.5);
        float w = fbm(q*1.4 + vec2(0., t*.35));
        float f = fbm6(q + vec2(w*1.1 - .55, w*.9))*1.35 + (hh - .62)*1.1;
        f *= .85 + .15*vn(vec2(p.x*3., t*4.));
        float f2 = fbm(vec2(p.x*1.3 + 7., p.y*.45 - t*2.3) + w)*1.4 + (hh - .6)*1.2;
        vec3 back = kc*(.3 + .5*smoothstep(.1, .8, f2)), front = mix(kc*.35, kc*1.1, smoothstep(.04, .8, f));
        glow = mix(back, front, smoothstep(0., .3, f));
        glow = mix(glow, mix(kc, wht, .55), smoothstep(.7, 1.35, f));
        glow += mix(kc, wht, .6)*dots(vec2(p.x*9., p.y*7. + t*2.5), .72)*1.1*smoothstep(.2, .8, hh);
        glow += kc*.2*smoothstep(0., .5, hh);
      } else if (ov < 5.5){            // плазма: три слоя жил с ореолом, облако под ними, нервное мерцание
        vec2 q = vec2(p.x*.55, p.y*.26);
        float w = fbm(q*2.1 + vec2(t*.55, 0.)), w2 = fbm(q*3.6 - vec2(t*.8, 0.) + w*1.6), w3 = fbm6(q*6. + vec2(t*.4, 3.) + w2*1.2);
        float r1 = 1. - abs(w*2. - 1.), r2 = 1. - abs(w2*2. - 1.), r3 = 1. - abs(w3*2. - 1.);
        float fl = .82 + .18*sin(t*9. + w*6.);
        float bolt = pow(r1, 10.) + pow(r2, 12.)*.7 + pow(r3, 18.)*.5, halo = pow(r1, 3.)*.4 + pow(r2, 3.)*.3 + pow(r3, 3.)*.2;
        glow = kc*(.32 + fbm(q*1.5 + t*.2)*.25 + halo*fl) + kc*bolt*fl*1.2;
        glow = mix(glow, wht, clamp(bolt*fl - .45, 0., 1.)*.55);
      } else if (ov < 6.5){            // жидкий металл: полосы отражений, мелкая рябь, блики
        vec2 q = vec2(p.x*.42, p.y*.17);
        float w = fbm(q*1.3 + vec2(t*.07, -t*.09));
        float n = fbm6(q*1.1 + w*1.9 + vec2(0., t*.05));
        float metal = pow(.5 + .5*sin(n*12. - t*.9), 1.2);
        float spec = pow(1. - abs(fract(n*6. - t*.25) - .5)*2., 4.), ripple = vn(vec2(p.x*16., p.y*5. + n*8.));
        glow = mix(kc*.32, mix(kc, wht, .5)*1.2, metal)*(.9 + .2*ripple);
        glow += wht*spec*.15*metal + wht*pow(ripple, 8.)*.12;
      } else {                         // туманность: облака двух оттенков, пылевые прожилки, звёзды двух размеров
        vec2 q = vec2(p.x*.32, p.y*.14);
        float a = fbm6(q*1.8 + vec2(t*.03, 0.)), b = fbm6(q*3.4 + a*2.3 + vec2(-t*.05, t*.04));
        float cloud = smoothstep(.25, .85, b), dust = fbm(q*6. + b*2.);
        glow = mix(kc, alt, smoothstep(.35, .75, a))*(.3 + cloud*.85)*(.8 + .3*dust) + wht*pow(cloud, 4.)*.22;
        vec2 s1 = vec2(p.x*1.1, p.y*.45), id1 = floor(s1), f1 = fract(s1) - .5, o1 = (vec2(h21(id1 + 3.1), h21(id1 + 8.7)) - .5)*.6;
        vec2 s2 = vec2(p.x*2.7 + 5., p.y*1.1), id2 = floor(s2), f2 = fract(s2) - .5, o2 = (vec2(h21(id2 + 1.3), h21(id2 + 6.1)) - .5)*.6;
        float st = step(.5, h21(id1))*smoothstep(.22, .0, length(f1 - o1))*(.55 + .45*sin(t*3.5 + h21(id1 + 2.2)*50.))
                 + step(.65, h21(id2 + 9.))*smoothstep(.15, .0, length(f2 - o2))*.7*(.6 + .4*sin(t*5. + h21(id2)*40.));
        glow = mix(glow, wht, clamp(st, 0., 1.)*.9);
      }
      glow = max(glow, kc*.4);                            // яркий минимум: нажатая клавиша всегда светится своим цветом
    }
    glow *= max(1., uKeyGlow);
    float gi = ke*min(1., uKeyGlow)*glowK;            // в щели под нажатой клавишей свечения нет
    // чёрный лак под цветным светом не сереет: рассеянного света тёмный материал берёт мало, зато бликует —
    // мягким отражением лампы у задней части клавиши, по боковым фаскам и по скруглению передней грани
    vec3 blkLit = diff*.1 + spec*1.4 + lamb*(.09*exp(-yd/(bh*.55)) + .3*(1. - smoothstep(.3, 2.4, edge)) + .2*clamp(N.y, 0., 1.));
    vec3 col = blk ? mix(base, glow, gi*.9) + glow*gi*.45 + blkLit*(1. - gi*.6)
                   : mix(base, glow, gi*.85) + glow*gi*.15 + lighting*.55 + mix(kc, vec3(1.), .4)*gi*exp(-yd/(kh*.28))*.3;
    col -= max(col - .8, 0.)*.65;                                        // яркие места сжимаются мягко, а не упираются в белый: детали и швы остаются видны
    col *= press*(.7 + .3*smoothstep(0., 4., yd));
    // под передним краем нажатой клавиши видна её передняя грань: тот же материал (цвет темы), но затемнённый — сверху светлее, книзу уходит в тень
    vec3 gap = alb*uAmbient*mix(.5, .26, smoothstep(0., 1., gapD)) + lighting*.1 + kc*ke*.06*exp(-gapD*4.);
    col = mix(gap, col, onKey);
    float sm = blk ? 0. : 1. - smoothstep(0., 2.4, edge);                // шов между белыми клавишами: широкий и мягкий, у чёрных краёв не светится
    col *= 1. - .12*sm*uSeam;
    float smW = blk ? 0. : 1. - smoothstep(0., 7., edge);               // отсвет у шва — широкий и слабый, без тонкой яркой нити
    col += mix(kc, vec3(1.), .35)*.04*sm*uSeam + lamb*.07*smW*smW*uSeam;
    col += (h21(gl_FragCoord.xy) + h21(gl_FragCoord.yx + 71.3) - 1.)/255.;   // неподвижный дизеринг: тёмные переходы без ступенек (полос)

    gl_FragColor = vec4(clamp(col, 0., 1.), 1.);
  }`;

  // Обычная клавиатура не передаёт силу удара. Оцениваем её по темпу фразы.
  // Аккорд — один удар: новые пальцы не разгоняют модель до fortissimo.
  function createPredictiveVelocity(min = 64, max = 127) {
    let last = -Infinity, strength = .32;
    return function (heldCount = 0) {
      const t = performance.now() / 1000, dt = t - last;
      if (dt < .055 && heldCount) return Math.round(min + strength * (max - min));
      last = t;
      const speed = clamp((.46 - dt) / .38, 0, 1);
      const target = .26 + .64 * speed + Math.min(.06, heldCount * .02);
      strength = dt > 1.2 ? .32 : strength + clamp((target - strength) * .44, -.16, .16);
      return Math.round(min + strength * (max - min));
    };
  }

  /* ---------- «плавная» сила для клавиатуры компьютера: громкость идёт за темпом, но без скачков ---------- */
  // Темп — число нот в секунду, усреднённое примерно за 1 с (экспоненциальное окно): одна-две быстрые ноты почти
  // ничего не меняют, а настоящее ускорение за секунду делает звук заметно громче (от ~−11 дБ при 3 нотах/с
  // до почти полной силы при 11+). Ноты аккорда звучат с одной силой, но добавляют к «плотности» — больше нот разом
  // делает следующие громче. За одну ноту сила меняется не больше чем на ±8; после паузы фраза начинается тихо.
  function createSmoothVelocity(min = 64, max = 127) {
    const TAU = 1, st = { last: null, rate: 0, v: min };
    return function () {
      const t = performance.now() / 1000, dt = st.last == null ? 99 : t - st.last; st.last = t;
      if (dt <= .055) { st.rate += .5 / TAU; return Math.round(st.v); }       // аккорд — та же сила, что у первой ноты
      st.rate = st.rate * Math.exp(-dt / TAU) + 1 / TAU;                       // ноты в секунду, сглаженно
      const x = .1 + .9 * clamp((st.rate - 2) / 9, 0, 1);                      // 2 ноты/с — тихо, 11 нот/с — в полную силу
      const target = min + x * (max - min);
      st.v = dt > 1.5 ? target : st.v + clamp(target - st.v, -8, 8);           // после паузы — сразу, иначе плавно
      return Math.round(st.v);
    };
  }

  class GlowPiano {
    constructor(container, opts = {}) {
      this.el = container;
      this.o = Object.assign({}, DEFAULTS, opts.preset ? PRESETS[opts.preset] : null, opts);
      this.o.input = Object.assign({}, DEFAULTS.input, opts.input);
      if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
      const c = this.canvas = document.createElement('canvas');
      c.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;touch-action:none';
      container.appendChild(c);
      const gl = this.gl = c.getContext('webgl', { premultipliedAlpha: true, alpha: false, antialias: false });
      if (!gl) throw new Error('GlowPiano: WebGL недоступен');
      this._initGL();
      const N = 128;
      this.depth = new Float32Array(N); this.vel = new Float32Array(N); this.energy = new Float32Array(N);
      this.held = new Uint8Array(N); this.sounding = new Uint8Array(N); this.velo = new Uint8Array(N); this.tOn = new Float32Array(N);
      this.col = []; this._custom = []; this.lights = []; this.time = 0; this.fx = 0; this.loud = .6; this._dirty = true;
      this._setPalette(this.o.palette);
      this.resize();
      // смена размера стирает холст, а ResizeObserver срабатывает уже после кадра — перерисовываем сразу, иначе мигает чёрным
      if (root.ResizeObserver) { this._ro = new ResizeObserver(() => { this.resize(); if (this._ran && this._render()) this._dirty = false; }); this._ro.observe(container); }
      this._bindInput();
      this._last = performance.now();
      this._frame = this._frame.bind(this);
      this._raf = requestAnimationFrame(this._frame);
    }

    /* ================= публичный API ================= */
    set(opts) {
      const re = 'range' in opts;
      Object.assign(this.o, opts); this._dirty = true;
      if ('palette' in opts) this._setPalette(opts.palette);
      if (re) this.resize();
      return this;
    }
    setPreset(name) { return this.set(PRESETS[name] || PRESETS.default); }
    noteOn(m, vel = 100, color) {
      const k = this.keys[m]; if (!k) return;
      vel = clamp(Math.round(vel), 1, 127);
      this.held[m] = 1; this.sounding[m] = 1; this.velo[m] = vel; this.tOn[m] = this.time;
      this.col[m] = color ? hex(color) : k.col; this._custom[m] = color ? 1 : 0;
      this.vel[m] = Math.max(this.vel[m], 26 * (.35 + .65 * vel / 127));   // удар по клавише
    }
    noteOff(m) {
      this.held[m] = 0; this.sounding[m] = 0;
    }
    allOff() { this.held.fill(0); this.sounding.fill(0); }
    isHeld(m) { return !!this.held[m]; }
    // клавиша под точкой (координаты относительно контейнера) → MIDI-номер или null
    keyAt(px, py) {
      const y = py - (this.h - this.kh); if (y < 0) return null;
      for (const k of this.list) if (k.b && px >= k.x && px < k.x + k.w && y < k.h) return k.m;
      for (const k of this.list) if (!k.b && px >= k.x && px < k.x + k.w) return k.m;
      return null;
    }
    resize() {
      const r = this.el.getBoundingClientRect(), dpr = Math.min(this.o.maxDpr, root.devicePixelRatio || 1);
      this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
      const cw = Math.round(this.w * dpr), ch = Math.round(this.h * dpr);
      if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }   // тот же размер — холст не стираем
      this.kh = this.h; this._dirty = true;
      let [lo, hi] = this.o.range; if (isBlack(lo)) lo--;       // раскладка начинается с белой клавиши (например, ля у 88 клавиш)
      this.lo = lo; this.hi = hi;
      this.whites = 0; for (let m = lo; m <= hi; m++) if (!isBlack(m)) this.whites++;
      this.ww = this.w / this.whites; this.keys = {}; this.list = [];
      let wi = 0;
      for (let m = lo; m <= hi; m++) {
        const b = isBlack(m);
        const k = b ? { m, b, x: wi * this.ww - this.ww * .3, w: this.ww * .6, h: this.kh * .62 } : { m, b, x: wi * this.ww, w: this.ww, h: this.kh };
        if (!b) wi++;
        k.cx = k.x + k.w / 2; k.col = this._palAt(k.cx / this.w);
        this.keys[m] = k; this.list.push(k);
      }
      this._fxHex = null; this._fxKey = null;           // цвета нот пересчитаются под новую раскладку
    }
    destroy() {
      cancelAnimationFrame(this._raf); this._ro && this._ro.disconnect();
      (this._unbind || []).forEach(f => f());
      this.canvas.remove(); const ext = this.gl.getExtension('WEBGL_lose_context'); ext && ext.loseContext();
    }

    /* ================= внутреннее ================= */
    _setPalette(p) {
      this.pal = p.map(hex);
      if (this.keys) for (const m in this.keys) this.keys[m].col = this._palAt(this.keys[m].cx / this.w);
    }
    _palAt(t) { const pal = this.pal, n = pal.length - 1; if (!n) return pal[0]; const x = clamp(t, 0, 1) * n, j = Math.min(n - 1, Math.floor(x)); return mix3(pal[j], pal[j + 1], x - j); }
    _velBright(v) { const o = this.o, x = Math.pow(clamp(v, 1, 127) / 127, o.velGamma); return (1 - o.velBright) + o.velBright * (o.velFloor + (1 - o.velFloor) * x); }

    _initGL() {
      const gl = this.gl, lod = !!gl.getExtension('EXT_shader_texture_lod');
      // программа собирается в фоне (KHR_parallel_shader_compile): статус не спрашиваем, пока сборка не закончилась, —
      // иначе Direct3D остановил бы страницу на время сборки. До готовности кадры просто не рисуются
      const par = gl.getExtension('KHR_parallel_shader_compile');
      const program = (fs, names) => {
        const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
        // выборка с явным уровнем: без неё компилятор Direct3D разворачивает ветки и циклы с текстурой и считает их все, даже ненужные
        fs = (lod ? '#extension GL_EXT_shader_texture_lod : enable\n#define KTEX(s, uv) texture2DLodEXT(s, uv, 0.)\n' : '#define KTEX(s, uv) texture2D(s, uv)\n') + fs;
        const vs = sh(gl.VERTEX_SHADER, VS), f = sh(gl.FRAGMENT_SHADER, fs), p = gl.createProgram();
        gl.attachShader(p, vs); gl.attachShader(p, f); gl.linkProgram(p);
        const P = { ready: false, failed: false };
        P.check = () => {
          if (P.ready) return true;
          if (P.failed || (par && !gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR))) return false;
          if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
            P.failed = true; console.error('GlowPiano: шейдер не собрался:', gl.getShaderInfoLog(f) || gl.getShaderInfoLog(vs) || gl.getProgramInfoLog(p)); return false;
          }
          const U = P.U = {}; ['uRect', 'uView', 'uTime', 'uWW', 'uPal', 'uPalN', 'uL', 'uLC', 'uLN', ...names].forEach(n => U[n] = gl.getUniformLocation(p, n));
          const loc = gl.getAttribLocation(p, 'aC');
          P.use = () => { gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0); };
          gl.deleteShader(vs); gl.deleteShader(f);
          P.ready = true; if (this._onReady) this._onReady(); return true;
        };
        return P;
      };
      this.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const KU = ['uKeys', 'uLo', 'uOff', 'uWhites', 'uAmbient', 'uShadow', 'uContrast', 'uSoft', 'uLampZ', 'uOffX', 'uRadius', 'uCy', 'uHB', 'uFan', 'uCurve',
        'uSeam', 'uKeyGlow', 'uOverlay', 'uAO', 'uFx', 'uTheme', 'uThemeW', 'uThemeB', 'uRot', 'uShape', 'uKW', 'uKB', 'uYS'];
      this.PK = program(FS_KEYS, KU);
      this.ready = new Promise(res => { this._onReady = res; });           // для тех, кому нужно дождаться первого кадра
      this.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.tex);
      [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach(k => gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST));
      [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(k => gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE));
      this.bytes = new Uint8Array(128 * 2 * 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 128, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.bytes);   // место под данные клавиш — один раз, дальше только обновление
      this.Lf = new Float32Array(64); this.LCf = new Float32Array(48); this.pf = new Float32Array(12);
    }

    _update(dt) {
      const o = this.o, steps = Math.max(1, Math.ceil(dt / .005)), h = dt / steps;
      let moving = false;
      for (let m = this.lo; m <= this.hi; m++) {
        let x = this.depth[m], v = this.vel[m];
        if (x !== 0 || v !== 0 || this.held[m]) {
          moving = true;
          const target = this.held[m] ? 1 : 0;
          for (let s = 0; s < steps; s++) {                  // пружина + демпфер + отскок от войлока
            v += (o.stiffness * (target - x) - o.damping * v) * h; x += v * h;
            if (x > 1) { x = 1; if (v > 0) v = -v * o.felt; }
            if (x < -.06) { x = -.06; if (v < 0) v = -v * .3; }
          }
          if (!this.held[m] && Math.abs(x) < 1e-3 && Math.abs(v) < 1e-2) { x = 0; v = 0; }
          this.depth[m] = x; this.vel[m] = v;
        }
        this.energy[m] = this.sounding[m] ? Math.min(1, this.energy[m] + dt / Math.max(.005, o.attack)) : Math.max(0, this.energy[m] - dt / Math.max(.02, o.fade / 1000));
      }
      const L = [];
      for (let m = this.lo; m <= this.hi; m++) if (this.energy[m] > .004) L.push(m);
      L.sort((a, b) => this.energy[b] - this.energy[a]); L.length = Math.min(L.length, 16);
      L.sort((a, b) => this.keys[a].cx - this.keys[b].cx);
      this.lights = L; this._moving = moving;
      let sum = 0, ws = 0; for (const m of L) { sum += this.energy[m] * this.velo[m] / 127; ws += this.energy[m]; }
      this.loud += ((ws > 0 ? sum / ws : .6) - this.loud) * Math.min(1, dt * 6);
    }

    // палитру задаёт неон, если у него свои цвета: тогда клавиши, свет и узоры светятся теми же цветами, что и линия
    // переведённая палитра неона кэшируется: цвет ноты спрашивают сотни раз за кадр, без кэша это лишний мусор в памяти и подёргивания от сборщика
    _palSync() {                                     // раз в кадр: не сменилась ли палитра неона или раскладка
      const n = this.neon && this.neon.o && this.neon.o.palette, key = (n ? n.join() : '') + '|' + this.w + '|' + this.lo + '|' + this.hi;
      if (this._fxKey !== key) { this._fxKey = key; this._fxHex = n ? n.map(hex) : null; this._nc = []; this._dirty = true; }
    }
    _fxPal() {
      const n = this.neon && this.neon.o && this.neon.o.palette; if (!n) return this.pal;
      if (!this._fxHex) this._palSync();
      return this._fxHex || n.map(hex);
    }
    _noteCol(m) {
      const n = this.neon && this.neon.o && this.neon.o.palette;
      if (!n || !this.keys[m] || this._custom[m]) return this.col[m];
      if (!this._fxHex) this._palSync();
      return this._nc[m] || (this._nc[m] = this._palOf(this._fxPal(), this.keys[m].cx / this.w));
    }
    _palOf(pal, t) { const k = pal.length - 1; if (!k) return pal[0]; const x = clamp(t, 0, 1) * k, j = Math.min(k - 1, Math.floor(x)); return mix3(pal[j], pal[j + 1], x - j); }
    _common(P) {
      const gl = this.gl, U = P.U, fp = this._fxPal(), n = Math.min(4, fp.length), pf = this.pf;   // без нового массива в каждом кадре
      pf.fill(0); for (let j = 0; j < n; j++) pf.set(fp[j], j * 3);
      gl.uniform3f(U.uView, this.w, this.h, this.kh); gl.uniform1f(U.uTime, this.time); gl.uniform1f(U.uWW, this.ww);
      gl.uniform3fv(U.uPal, pf); gl.uniform1i(U.uPalN, n);
      gl.uniform4fv(U.uL, this.Lf); gl.uniform3fv(U.uLC, this.LCf); gl.uniform1i(U.uLN, this.lights.length);
    }

    _render() {
      const P = this.PK; if (!P.check()) return false;
      const gl = this.gl, o = this.o, { w, kh, ww } = this;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.disable(gl.BLEND);
      // свет нот: яркость зависит от силы нажатия
      this.Lf.fill(0); this.LCf.fill(0);
      // режим 8 — без заливки и без света от нот; noteLight: false (кнопка Light) — заливка остаётся, свет нот на клавиши не падает
      const Lf = this.Lf, LCf = this.LCf, inten = o.overlay === 8 || o.noteLight === false ? 0 : o.intensity;
      for (let i = 0; i < this.lights.length; i++) {
        const m = this.lights[i], e = this.energy[m], vb = this._velBright(this.velo[m]), ee = e * e * (3 - 2 * e) * vb;
        const hit = this.held[m] ? Math.exp(-(this.time - this.tOn[m]) * 7) * vb : 0, c = this._noteCol(m) || WHITE;
        Lf[i * 4] = this.keys[m].cx; Lf[i * 4 + 1] = ee; Lf[i * 4 + 2] = hit; Lf[i * 4 + 3] = m;
        LCf[i * 3] = c[0] * ee * inten; LCf[i * 3 + 1] = c[1] * ee * inten; LCf[i * 3 + 2] = c[2] * ee * inten;
      }
      // клавиатура: цвет ноты и сила света, глубина нажатия
      const B = this.bytes; B.fill(0);
      for (let m = this.lo; m <= this.hi; m++) {
        const c = this._noteCol(m) || BLACK, j = m * 4;
        B[j] = c[0] * 255; B[j + 1] = c[1] * 255; B[j + 2] = c[2] * 255; B[j + 3] = clamp(this.energy[m], 0, 1) * 255;
        B[512 + j] = clamp(this.depth[m] * o.pressDepth, 0, 1) * 255;   // чёрные нажимаются как белые, но их форма не меняется
      }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 128, 2, gl.RGBA, gl.UNSIGNED_BYTE, B);
      const hb = o.blackRaise, lampZ = hb + Math.max(1, ww - hb) * o.height, ang = o.angle * Math.PI / 180, shp = SHAPES[o.shape] || SHAPES.fan, pc = ((this.lo % 12) + 12) % 12;
      const U = P.U; P.use(); this._common(P);
      gl.uniform1i(U.uKeys, 0);
      gl.uniform1f(U.uLo, this.lo - pc); gl.uniform1f(U.uOff, OFFC[pc]); gl.uniform1f(U.uWhites, this.whites);
      gl.uniform1f(U.uAmbient, o.ambient); gl.uniform1f(U.uShadow, o.shadows); gl.uniform1f(U.uContrast, o.contrast);
      gl.uniform1f(U.uSoft, ww * .35 * o.softness); gl.uniform1f(U.uLampZ, lampZ); gl.uniform1f(U.uOffX, Math.tan(ang) * lampZ);
      // свет и тени PianoGlow рассчитаны на короткие клавиши (длина ≈ 5,2 ширины). У высоких клавиш пятно не доходило до участка
      // перед чёрными, куда падают их тени, а сами тени выходили короткими — их не было видно. Поэтому вдоль клавиш всё растягивается
      // в ту же пропорцию: пятно длиннее (ширина прежняя), тени вытягиваются вместе с клавишами
      const reach = Math.max(1, kh / (ww * 5.2));
      gl.uniform1f(U.uRadius, ww * 3.7 * o.spread * (1 - o.velSize * .5 + o.velSize * this.loud)); gl.uniform1f(U.uCy, -(o.position - 1) * kh); gl.uniform1f(U.uHB, hb);
      gl.uniform1f(U.uFan, shp[2]); gl.uniform2f(U.uShape, shp[0], shp[1] * reach); gl.uniform2f(U.uRot, Math.cos(ang), Math.sin(ang)); gl.uniform1f(U.uYS, 1 / reach);
      gl.uniform1f(U.uCurve, -ww * 3 * o.curve); gl.uniform1f(U.uSeam, o.seams); gl.uniform1f(U.uKeyGlow, o.overlay >= 8 ? 0 : o.keyGlow); gl.uniform1f(U.uOverlay, o.overlay);
      gl.uniform1f(U.uFx, this.fx); gl.uniform1f(U.uTheme, o.theme); gl.uniform1f(U.uThemeW, o.themeWhite ? 1 : 0); gl.uniform1f(U.uThemeB, o.themeBlack ? 1 : 0);
      gl.uniform1f(U.uAO, o.ao);
      // свой цвет клавиш (keyWhite / keyBlack, null — обычный): множитель к стандартному #fdfdfd и #1a1a1a, пересчёт только при смене
      const kk = (o.keyWhite || '') + '|' + (o.keyBlack || '');
      if (this._kk !== kk) { this._kk = kk; const kw = o.keyWhite ? hex(o.keyWhite) : null, kb = o.keyBlack ? hex(o.keyBlack) : null;
        this._kw = kw ? kw.map(v => v / .992) : [1, 1, 1]; this._kb = kb ? kb.map(v => Math.min(8, v / .102)) : [1, 1, 1]; }
      gl.uniform3f(U.uKW, this._kw[0], this._kw[1], this._kw[2]); gl.uniform3f(U.uKB, this._kb[0], this._kb[1], this._kb[2]);
      gl.uniform4f(U.uRect, 0, w, -kh, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return true;
    }

    // рисовать ли кадр: только когда на клавиатуре что-то меняется — свет нот, движение клавиш, узор темы «перламутр»,
    // настройки, палитра, размер. В покое видеокарта не занята; холст показывает последний кадр
    _needsDraw() {
      const busy = this.lights.length > 0 || this._moving || (this.o.theme === 3 && (this.o.themeWhite || this.o.themeBlack));
      let sig = '';
      if (!busy && !this._dirty) { for (const k in this.o) { const v = this.o[k]; if (typeof v !== 'object' && typeof v !== 'function') sig += v + ','; } sig += this._fxKey; }
      const changed = sig && sig !== this._sig; if (sig) this._sig = sig;
      const need = busy || this._wasBusy || this._dirty || changed;
      this._wasBusy = busy;                                               // ещё один кадр после покоя — стирает последний отсвет
      return need;
    }
    _frame(ts) {
      const dt = Math.min(.05, Math.max(0, (ts - this._last) / 1000)); this._last = Math.max(ts, this._last); this.time += dt; this.fx += dt * this.o.fxSpeed;
      this._palSync(); this._update(dt);
      if (this._needsDraw() && this._render()) { this._dirty = false; this._ran = true; }
      this._raf = requestAnimationFrame(this._frame);
    }

    /* ---------- встроенный ввод (по желанию) ---------- */
    _bindInput() {
      const o = this.o, un = this._unbind = [];
      // velocityFilter(m, v, src) — страница меняет силу нажатия или глушит источник (null — нажатие пропускается вместе с его отпусканием)
      const skip = new Set();
      // кто держит клавишу (мышь, клавиатура, MIDI): нота начинается с первым нажатием и заканчивается, только когда отпустят все.
      // Иначе мышь, проведённая по уже зажатым нотам, «перенажимала» их и рвала один длинный луч на куски с щелями.
      const holders = new Map();
      const on = (m, v, src, id = src) => {
        if (o.velocityFilter) { v = o.velocityFilter(m, v, src); if (v == null) { skip.add(id + m); return; } }
        const hs = holders.get(m) || new Set(); holders.set(m, hs);
        const first = hs.size === 0; hs.add(id);
        if (!first) return;
        this.noteOn(m, v); o.onNoteOn && o.onNoteOn(m, this.velo[m], src);
      };
      const off = (m, src, id = src) => {
        if (skip.delete(id + m)) return;
        const hs = holders.get(m);
        if (hs) { hs.delete(id); if (hs.size) return; holders.delete(m); }
        this.noteOff(m); o.onNoteOff && o.onNoteOff(m, src);
      };
      const add = (t, ev, f, opt) => { t.addEventListener(ev, f, opt); un.push(() => t.removeEventListener(ev, f, opt)); };
      if (o.input.mouse) {
        const ptr = new Map(), c = this.canvas;
        const at = e => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
        const velAt = (y, m) => Math.round(64 + 63 * clamp((y - (this.h - this.kh)) / this.keys[m].h, 0, 1));   // ближе к краю — громче
        add(c, 'pointerdown', e => {
          const p = at(e), m = this.keyAt(p.x, p.y); if (m == null) return;
          try { c.setPointerCapture(e.pointerId); } catch (x) {}           // указатель уже отпущен — захват не нужен, нота всё равно звучит
          ptr.set(e.pointerId, m); on(m, velAt(p.y, m), 'mouse');
        });
        add(c, 'pointermove', e => { if (!ptr.has(e.pointerId)) return; const p = at(e), m = this.keyAt(p.x, p.y), cur = ptr.get(e.pointerId); if (m == null || m === cur) return; off(cur, 'mouse'); ptr.set(e.pointerId, m); on(m, velAt(p.y, m), 'mouse'); });
        const up = e => { if (!ptr.has(e.pointerId)) return; off(ptr.get(e.pointerId), 'mouse'); ptr.delete(e.pointerId); };
        add(c, 'pointerup', up); add(c, 'pointercancel', up);
      }
      if (o.input.qwerty) {                                  // все клавиши клавиатуры, любая раскладка (ищем по положению клавиши, не по букве)
        // белые ноты идут по клавишам слева направо от начала диапазона: 1–0, q–p, a–l, z–m, затем , . / ; ' - = [ ] \ `
        // Shift — чёрная нота после белой; там, где чёрной нет, играет белая
        const CODES = [...'1234567890'].map(d => 'Digit' + d).concat([...'QWERTYUIOPASDFGHJKLZXCVBNM'].map(c => 'Key' + c),
          ['Comma', 'Period', 'Slash', 'Semicolon', 'Quote', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Backquote']);
        let map = null, mapKey = '';
        // qwertyFixed: раскладка как у 61 клавиши (Virtual Piano / Roblox) при любом числе клавиш на экране:
        // 36 белых клавиш 1…m = до большой (C2, 36) … до четвёртой (C7, 96), Shift — чёрная над белой.
        // Ctrl — ноты за пределами 61 клавиши, по полутонам: Ctrl+1…0, q…t = ля субконтроктавы…си контроктавы (A0–B1),
        // Ctrl+y…p, a…j = до-диез…до пятой октавы (C♯7–C8)
        const CTRL = {};
        [...'1234567890'].map(d => 'Digit' + d).concat([...'QWERTYUIOPASDFGHJ'].map(c => 'Key' + c))
          .forEach((c, i) => { CTRL[c] = i < 15 ? 21 + i : 97 + (i - 15); });
        const getMap = () => {
          const k = o.qwertyFixed ? 'fixed' : this.lo + ':' + this.hi; if (k === mapKey) return map;
          mapKey = k; map = {};
          if (o.qwertyFixed) for (let m = 36, i = 0; i < 36; m++) { if (!isBlack(m)) map[CODES[i++]] = { w: m, b: m < 96 && isBlack(m + 1) ? m + 1 : null }; }
          else for (let m = this.lo, i = 0; m <= this.hi && i < CODES.length; m++) if (!isBlack(m)) map[CODES[i++]] = { w: m, b: m + 1 <= this.hi && isBlack(m + 1) ? m + 1 : null };
          return map;
        };
        const velP = createPredictiveVelocity(64, 127), velS = createSmoothVelocity(64, 127), down = new Map();
        const vel = n => (o.qVelSoft > 1 ? velS : velP)(n);             // «Плавно» — своя модель силы, иначе как в PianoGlow
        this.qwertyVel = vel;                                            // та же сила для нот, сыгранных страницей «как с клавиатуры» (Step в Sheet Pad)
        add(root, 'keydown', e => {
          if (e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) return;
          if (e.ctrlKey) {                                   // Ctrl — ноты за пределами 61 клавиши (только при qwertyFixed)
            const cm = o.qwertyFixed ? CTRL[e.code] : null; if (cm == null) return;
            e.preventDefault(); if (e.repeat || down.has(e.code)) return;
            down.set(e.code, cm); on(cm, vel(down.size - 1), 'qwerty', e.code); return;
          }
          const k = getMap()[e.code]; if (!k) return;
          e.preventDefault();
          if (e.repeat || down.has(e.code)) return;
          // Shift без своей чёрной клавиши: по желанию (o.shiftNext) играет следующую ноту вверх
          const m = e.shiftKey ? (k.b != null ? k.b : o.shiftNext && k.w + 1 <= this.hi ? k.w + 1 : k.w) : k.w;
          down.set(e.code, m); on(m, vel(down.size - 1), 'qwerty', e.code);
        });
        add(root, 'keyup', e => { const m = down.get(e.code); if (m == null) return; down.delete(e.code); off(m, 'qwerty', e.code); });
        add(root, 'blur', () => { for (const [code, m] of down) off(m, 'qwerty', code); down.clear(); });
      }
      if (o.input.midi && navigator.requestMIDIAccess) navigator.requestMIDIAccess().then(acc => {
        const attach = inp => inp.onmidimessage = ({ data: [s, d1, d2] }) => {
          const t = s & 0xf0;
          if (t === 0x90 && d2 > 0) on(d1, d2, 'midi'); else if (t === 0x80 || (t === 0x90 && d2 === 0)) off(d1, 'midi');
          else if (t === 0xb0 && o.onControl) o.onControl(d1, d2);   // педали и прочие контроллеры MIDI
        };
        acc.inputs.forEach(attach); acc.onstatechange = () => acc.inputs.forEach(attach);
      }).catch(() => {});
    }
  }

  GlowPiano.PRESETS = PRESETS;
  GlowPiano.SHAPES = SHAPES;
  GlowPiano.DEFAULTS = DEFAULTS;
  GlowPiano.createPredictiveVelocity = createPredictiveVelocity; GlowPiano.createSmoothVelocity = createSmoothVelocity;
  root.GlowPiano = GlowPiano;
  if (typeof module !== 'undefined' && module.exports) module.exports = GlowPiano;
})(typeof window !== 'undefined' ? window : globalThis);
