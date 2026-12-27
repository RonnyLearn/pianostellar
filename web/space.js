/* space.js — космические фоны PianoStellar, по одному блоку на модуль (порядок важен):
   GlowSpaceFX — общий отклик на клавиши, GlowCosmos — движок сцен, список и 11 сцен, GlowSky — небо (Gaia + HYG),
   GlowBlackHole — чёрная дыра, GlowMilkyWay — Млечный Путь, GlowSpace — переключатель фонов, в конце — превью сцен для меню.
   Данные неба (sky-data.js, 8,9 МБ) лежат отдельно и грузятся, только когда выбрана дыра или Млечный Путь. */

/* ═════════════════════════════ GlowSpaceFX ═════════════════════════════ */
/* space-fx.js — общий «отклик на клавиши» и цвет для космических фонов (GlowCosmos, GlowBlackHole, GlowMilkyWay).
   Каждый движок вставляет FX.GLSL в свой последний проход и вызывает FX.bind(gl, program, W, H) перед рисованием.
   Состояние (ноты, волны, цвет) заполняет GlowSpace один раз за кадр — движки только читают его.

   В шейдере:
     vec2 fxWarp(vec2 fc)   — сдвиг пикселя (в пикселях холста): кольцевые волны от ударов по клавишам
     vec3 fxLight(vec2 fc)  — свет от звучащих нот: столб над клавишей и мягкое пятно у её основания (линейный цвет, до тонмаппинга)
     vec3 fxGrade(vec3 c)   — цвет картинки: оттенок, насыщенность, контраст, окраска (после тонмаппинга, 0..1)
     float fxPulse()        — множитель яркости: картинка «дышит» на сильных ударах
*/
(function (root) {
  'use strict';
  const NL = 8, NR = 8;
  const GLSL = `
uniform vec4 uFxL[${NL}]; uniform vec3 uFxLC[${NL}];   // свет: x (доля ширины), сила, полуширина (доля высоты); цвет
uniform vec4 uFxR[${NR}]; uniform vec3 uFxRC[${NR}];   // волны: x, возраст (с), сила; цвет блика
uniform vec4 uFxP;   // верх клавиш (доля высоты снизу), свет, волны, число огней
uniform vec4 uFxQ;   // число волн, блик на гребне, пульс, скорость волны (доли высоты в секунду)
uniform vec4 uFxG;   // оттенок (рад), насыщенность, контраст, окраска
uniform vec3 uFxT;   // цвет окраски
uniform vec3 uFxK;   // температура: множители каналов (тёплый ↔ холодный)
uniform vec2 uFxRes;
vec2 fxWarp(vec2 fc){
  if (uFxQ.x < .5 || uFxP.z <= 0.) return vec2(0.);
  float asp = uFxRes.x/uFxRes.y; vec2 p = vec2(fc.x/uFxRes.y, fc.y/uFxRes.y), d = vec2(0.);
  for (int i = 0; i < ${NR}; i++){
    if (float(i) >= uFxQ.x) break;
    vec4 r = uFxR[i];
    vec2 q = p - vec2(r.x*asp, uFxP.x); float l = length(q);
    float R = r.y*uFxQ.w, w = .03 + r.y*.035, s = (l - R)/w;
    float a = r.z*exp(-r.y*1.7)*smoothstep(0., .04, l);
    d += q/max(l, 1e-4)*a*sin(s*2.6)*exp(-s*s*.9);
  }
  return d*.018*uFxP.z*uFxRes.y;
}
vec3 fxLight(vec2 fc){
  vec3 acc = vec3(0.);
  if (uFxP.y <= 0.) return acc;
  float asp = uFxRes.x/uFxRes.y; vec2 p = vec2(fc.x/uFxRes.y, fc.y/uFxRes.y);
  float h = p.y - uFxP.x;
  if (uFxP.w > .5){
    float up = smoothstep(-.03, .02, h), hh = max(h, 0.);
    for (int i = 0; i < ${NL}; i++){
      if (float(i) >= uFxP.w) break;
      vec4 L = uFxL[i];
      float dx = p.x - L.x*asp, sw = L.z*(1. + hh*2.2);
      float col = exp(-dx*dx/(2.*sw*sw))*exp(-hh*3.6)*.5;              // столб света над клавишей, чуть шире кверху, тает к середине кадра
      float bs = .035 + L.z, base = exp(-(dx*dx + h*h)/(2.*bs*bs));    // тёплое пятно у основания
      acc += uFxLC[i]*L.y*(col*up + base*.5);
    }
  }
  if (uFxQ.x > .5 && uFxQ.y > 0.){
    for (int i = 0; i < ${NR}; i++){
      if (float(i) >= uFxQ.x) break;
      vec4 r = uFxR[i];
      vec2 q = p - vec2(r.x*asp, uFxP.x); float l = length(q);
      float R = r.y*uFxQ.w, w = .012 + r.y*.02, s = (l - R)/w;
      acc += uFxRC[i]*r.z*exp(-r.y*2.2)*exp(-s*s)*smoothstep(-.02, .03, q.y)*uFxQ.y;   // тонкий блик на гребне волны
    }
  }
  return acc*uFxP.y;
}
vec3 fxGrade(vec3 c){
  c = min(c*uFxK, vec3(1.));
  if (uFxG.z != 1.) c = clamp(.32 + (c - .32)*uFxG.z, 0., 1.);
  if (uFxG.x != 0.){                                                   // поворот оттенка вокруг серой оси
    const vec3 k = vec3(.57735);
    float cs = cos(uFxG.x), sn = sin(uFxG.x);
    c = max(c*cs + cross(k, c)*sn + k*dot(k, c)*(1. - cs), 0.);
  }
  float l = dot(c, vec3(.299, .587, .114));
  if (uFxG.y != 1.) c = max(mix(vec3(l), c, uFxG.y), 0.);
  if (uFxG.w > 0.){                                                    // окраска: яркость своя, цвет — выбранный
    vec3 t = uFxT/max(dot(uFxT, vec3(.299, .587, .114)), .08);
    c = mix(c, min(l*t, vec3(1.)), uFxG.w);
  }
  return c;
}
float fxPulse(){ return uFxQ.z; }
`;
  const NAMES = ['uFxL', 'uFxLC', 'uFxR', 'uFxRC', 'uFxP', 'uFxQ', 'uFxG', 'uFxT', 'uFxK', 'uFxRes'];
  // состояние на кадр; GlowSpace меняет значения на месте
  const S = {
    L: new Float32Array(NL * 4), LC: new Float32Array(NL * 3), R: new Float32Array(NR * 4), RC: new Float32Array(NR * 3),
    P: new Float32Array([0, 0, 0, 0]), Q: new Float32Array([0, 0, 1, .55]), G: new Float32Array([0, 1, 1, 0]), T: new Float32Array([1, 1, 1]), K: new Float32Array([1, 1, 1])
  };
  const cache = new WeakMap();
  function bind(gl, prog, W, H) {
    let U = cache.get(prog);
    if (!U) { U = {}; NAMES.forEach(n => U[n] = gl.getUniformLocation(prog, n)); cache.set(prog, U); }
    if (U.uFxL) gl.uniform4fv(U.uFxL, S.L);
    if (U.uFxLC) gl.uniform3fv(U.uFxLC, S.LC);
    if (U.uFxR) gl.uniform4fv(U.uFxR, S.R);
    if (U.uFxRC) gl.uniform3fv(U.uFxRC, S.RC);
    if (U.uFxP) gl.uniform4fv(U.uFxP, S.P);
    if (U.uFxQ) gl.uniform4fv(U.uFxQ, S.Q);
    if (U.uFxG) gl.uniform4fv(U.uFxG, S.G);
    if (U.uFxT) gl.uniform3fv(U.uFxT, S.T);
    if (U.uFxK) gl.uniform3fv(U.uFxK, S.K);
    if (U.uFxRes) gl.uniform2f(U.uFxRes, W, H);
  }
  root.GlowSpaceFX = { GLSL, NL, NR, state: S, bind };
})(typeof window !== 'undefined' ? window : globalThis);

/* ═════════════════════════════ GlowCosmos ═════════════════════════════ */
/* glow-cosmos.js — космические и научные визуализации как живой фон PianoStellar. Отдельный файл, как glow-blackhole.js.
   Версия для пианино: последний проход берёт отклик на клавиши и цвет из space-fx.js (волны, свет от нот, пульс, оттенок),
   ручки сцены могут «дышать» от игры (host.kmod — множители), время ускоряется от игры (host.timeK).

   Сцены — фотореалистичные шейдеры из github.com/RonnyLearn/visualizations (оставлено 11 из 35). Все сцены лежат
   в space.js сразу после списка сцен и регистрируются при загрузке. Движок общий для всех сцен:
     • сцена в линейном HDR-цвете (half float), адаптивное разрешение ради ровной частоты кадров;
     • временное накопление и глубина резкости (где они есть у сцены), bloom цепочкой мипов, анаморфный блик;
     • ACES, цветовая температура, виньетка, плёночное зерно, бикубическое увеличение сцены до размера экрана;
     • шейдеры компилируются в фоне (KHR_parallel_shader_compile) — пианино не замирает при смене сцены;
     • смена сцены — плавным переходом: новая прогревается невидимо (симуляции успевают разойтись), потом проявляется;
     • inset — какая доля экрана снизу закрыта пианино: кадр сцены строится в оставшейся части, под клавишами чёрный.

   const sky = new GlowCosmos(document.body, { scene: '03-nebula' });   // холст ложится фоном в контейнер
   sky.set({ scene: '18-aurora' });                    // смена сцены
   sky.set({ knobs: [1.4, 1, 1] });                    // свои ручки сцены (подписи — GlowCosmos.scenes[id].cfg.knobs)
   sky.set({ exposure: 1.2, bloom: 1.3, tint: -.3, speed: .6, inset: .22 });
   sky.destroy();
*/
(function (root) {
  'use strict';

  const DEFAULTS = {
    scene: '03-nebula', // id сцены (имя файла в cosmos/ без .js)
    knobs: null,        // свои ручки сцены [k0, k1, k2, k3]; null — значения сцены по умолчанию
    speed: 1,           // скорость времени (0 — стоп-кадр с живой картинкой)
    exposure: 1,        // яркость
    bloom: 1,           // свечение и блик (множитель к настройке сцены)
    tint: 0,            // цветовая температура: −1 янтарь … +1 лазурь
    vignette: 1,        // затемнение краёв (множитель)
    grain: 1,           // плёночное зерно (множитель)
    inset: 0,           // доля высоты снизу, закрытая пианино: сцена кадрируется в оставшуюся часть
    resolution: 1,      // потолок разрешения сцены (доля холста)
    auto: 1,            // авто-качество: если не успеваем, разрешение сцены плавно снижается
    minRes: .3,         // нижняя граница авто-качества
    fps: 60,            // предел кадров в секунду (0 — как у экрана)
    maxPixels: 4.2e6,   // потолок размера холста (4K/Retina)
    upscale: 1,         // бикубическое увеличение сцены
    fade: .9,           // длительность перехода между сценами, с
    sharp: 0,           // резкость (0 — выкл): края и мелкие детали чётче после увеличения
    startFull: false,   // авто-качество начинает с полного разрешения (а не с запаса сцены)
    paused: false,
    base: null,         // папка со сценами; по умолчанию cosmos/ рядом с glow-cosmos.js
    onScene: null,      // (def) => {} — сцена появилась на экране
    onError: null,      // (err) => {} — сцена не загрузилась или шейдер не собрался
    powerPreference: 'high-performance',
    zIndex: 0
  };
  const SCENES = {};
  let QS = '';                                          // ?v=… страницы, подключившей движок, — файлы сцен берутся той же версии (без старого кэша)
  const BASE = (() => {
    try {
      const s = document.currentScript && document.currentScript.src;
      if (s) { QS = (s.match(/\?[^#]*/) || [''])[0]; return s.replace(/[?#].*$/, '').replace(/[^/]*$/, '') + 'cosmos/'; }
    } catch (e) {}
    return 'cosmos/';
  })();

  /* ============================ ОБЩАЯ БИБЛИОТЕКА GLSL (как в визуализациях) ============================ */
  const COMMON = `
uniform vec2 uRes;uniform float uTime,uTan,uEnc,uFrame;uniform vec3 uRo,uF,uR,uU;uniform sampler2D uNoise;
uniform vec4 uK;
const float PI=3.14159265,TAU=6.2831853;
float n3(vec3 x){vec3 p=floor(x),f=fract(x);f=f*f*(3.-2.*f);
  vec2 uv=(p.xy+vec2(37.,17.)*p.z)+f.xy;vec2 rg=TEXL(uNoise,(uv+.5)/256.).rg;return mix(rg.x,rg.y,f.z);}
float fbm(vec3 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*n3(p);p=p*2.03+vec3(3.1,7.7,1.3);a*=.5;}return s*1.032;}
vec4 h43(vec3 p){vec4 q=fract(vec4(p.xyzx)*vec4(.1031,.103,.0973,.1099));q+=dot(q,q.wzxy+33.33);return fract((q.xxyz+q.yzzw)*q.zywx);}
float h12(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
vec3 camRay(out float pa){vec2 uv=(gl_FragCoord.xy-.5*uRes)/uRes.y;pa=uTan*2./uRes.y;return normalize(uF+(uv.x*uR+uv.y*uU)*uTan*2.);}
vec3 starLayer(vec3 d,float K,float prob,float pa,float seed,float gain){
  gain*=smoothstep(3.,7.,1./(K*pa));
  vec3 x=d*K,c0=floor(x),o=step(.5,x-c0)*2.-1.;vec3 acc=vec3(0.);
  if(gain<=0.)return acc;
  for(int i=0;i<8;i++){
    vec3 c=c0+vec3(mod(float(i),2.),mod(floor(float(i)*.5),2.),floor(float(i)*.25))*o;
    vec4 h=h43(c+seed);if(h.w>prob)continue;
    vec3 sp=c+h.xyz;float L=length(sp);if(abs(L-K)>.33)continue;
    vec3 sd=sp/L;if(dot(sd,uF)<.05)continue;
    vec2 op=(vec2(dot(sd,uR),dot(sd,uU))/dot(sd,uF)-vec2(dot(d,uR),dot(d,uU))/dot(d,uF))/pa;
    float u=h.w/prob,F=gain*.02/(u*u+.015);
    vec3 col=mix(vec3(.76,.85,1.),vec3(1.,.83,.65),smoothstep(.3,.9,fract(u*37.1)));
    acc+=col*F*exp(-.5*dot(op,op)/.55)*.28;
  }
  return acc;
}
vec3 stars(vec3 d,float pa,float g){
  return (starLayer(d,40.,.45,pa,1.,2.)+starLayer(d,110.,.35,pa,7.,.7)+starLayer(d,280.,.3,pa,13.,.28)+starLayer(d,600.,.25,pa,19.,.12))*g;
}
`;
  const DOWN = `precision highp float;
uniform sampler2D uT;uniform vec2 uSrc,uDst;uniform float uThr,uFirst;
vec3 S(vec2 u){vec3 c=texture2D(uT,u).rgb;
  if(uFirst>.5){float b=max(c.r,max(c.g,c.b));c*=max(b-uThr,0.)/max(b,1e-4);c=min(c,vec3(uThr*60.));}return c;}
void main(){vec2 uv=gl_FragCoord.xy/uDst,hp=.5/uSrc;
  vec3 s=S(uv)*4.+S(uv-hp)+S(uv+hp)+S(uv+vec2(hp.x,-hp.y))+S(uv-vec2(hp.x,-hp.y));
  gl_FragColor=vec4(s/8.,1.);}`;
  const UP = `precision highp float;
uniform sampler2D uT,uC;uniform vec2 uSrc,uDst;uniform float uDecay;
vec3 S(vec2 u){return texture2D(uT,u).rgb;}
void main(){vec2 uv=gl_FragCoord.xy/uDst,hp=.5/uSrc;
  vec3 s=S(uv+vec2(-hp.x*2.,0.))+S(uv+vec2(-hp.x,hp.y))*2.+S(uv+vec2(0.,hp.y*2.))+S(uv+hp)*2.
        +S(uv+vec2(hp.x*2.,0.))+S(uv+vec2(hp.x,-hp.y))*2.+S(uv+vec2(0.,-hp.y*2.))+S(uv-hp)*2.;
  gl_FragColor=vec4(s/12.*uDecay+texture2D(uC,uv).rgb,1.);}`;
  const HBLUR = `precision highp float;
uniform sampler2D uT;uniform vec2 uSrc;uniform float uStep;
void main(){vec2 uv=gl_FragCoord.xy/uSrc;vec3 s=vec3(0.);float w=0.;
  for(int i=-8;i<=8;i++){float k=exp(-abs(float(i))*.35);s+=texture2D(uT,uv+vec2(float(i)*uStep/uSrc.x,0.)).rgb*k;w+=k;}
  gl_FragColor=vec4(s/w,1.);}`;
  const ACC = `precision highp float;
uniform sampler2D uC,uH;uniform vec2 uRes;uniform float uK;
void main(){vec2 st=gl_FragCoord.xy/uRes;gl_FragColor=mix(texture2D(uH,st),texture2D(uC,st),uK);}`;
  const DOF = `precision highp float;
uniform sampler2D uT;uniform vec2 uRes;uniform float uFocus,uAp,uMax;
float coc(float z){z*=100.;return min(uAp*abs(z-uFocus)/z,uMax);}
void main(){
  vec2 st=gl_FragCoord.xy/uRes;vec4 c0=texture2D(uT,st);float r0=coc(c0.a);
  vec3 s=c0.rgb;float w=1.;
  for(int i=1;i<48;i++){
    float fi=float(i),r=sqrt(fi/47.)*uMax,a=fi*2.39996;
    vec4 c=texture2D(uT,st+vec2(cos(a),sin(a))*r/uRes);
    float rc=coc(c.a),k=smoothstep(r-1.,r+.5,min(rc,max(r0,rc*.999)));
    s+=c.rgb*k;w+=k;
  }
  gl_FragColor=vec4(s/w,c0.a);}`;
  // композит: сцена (бикубически, если она меньше холста) + bloom + блик, температура, ACES, виньетка, зерно.
  // uIns — доля холста снизу под пианино: кадр сцены занимает только часть выше, ниже — мягко в чёрный.
  const FXG = (root.GlowSpaceFX && root.GlowSpaceFX.GLSL) || 'vec2 fxWarp(vec2 f){return vec2(0.);}vec3 fxLight(vec2 f){return vec3(0.);}vec3 fxGrade(vec3 c){return c;}float fxPulse(){return 1.;}';
  const COMP = `precision highp float;
${FXG}
uniform sampler2D uS,uB,uF;uniform vec2 uRes,uSR;uniform float uDec,uTime,uExp,uBl,uFl,uCa,uGr,uVig,uTint,uIns,uCub,uSharp,uDn;
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
float h12(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 cub(vec2 uv){
  vec2 pos=uv*uSR,c=floor(pos-.5)+.5,f=pos-c;
  vec2 w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f);
  vec2 w12=w1+w2,t0=(c-1.)/uSR,t3=(c+2.)/uSR,t12=(c+w2/w12)/uSR;
  vec3 r=texture2D(uS,vec2(t0.x,t0.y)).rgb*w0.x*w0.y+texture2D(uS,vec2(t12.x,t0.y)).rgb*w12.x*w0.y+texture2D(uS,vec2(t3.x,t0.y)).rgb*w3.x*w0.y
        +texture2D(uS,vec2(t0.x,t12.y)).rgb*w0.x*w12.y+texture2D(uS,vec2(t12.x,t12.y)).rgb*w12.x*w12.y+texture2D(uS,vec2(t3.x,t12.y)).rgb*w3.x*w12.y
        +texture2D(uS,vec2(t0.x,t3.y)).rgb*w0.x*w3.y+texture2D(uS,vec2(t12.x,t3.y)).rgb*w12.x*w3.y+texture2D(uS,vec2(t3.x,t3.y)).rgb*w3.x*w3.y;
  return max(r,0.);}
vec3 G(vec2 st){return texture2D(uB,st).rgb*uBl+texture2D(uF,st).rgb*uFl*vec3(.8,.9,1.15);}
vec3 dn4(vec2 st){vec2 o=.25/uRes;return (texture2D(uS,st+vec2(-o.x,-o.y)).rgb+texture2D(uS,st+vec2(o.x,-o.y)).rgb+texture2D(uS,st+vec2(-o.x,o.y)).rgb+texture2D(uS,st+o).rgb)*.25;}
vec3 S0(vec2 st){return (uCub>.5?cub(st):uDn>.5?dn4(st):texture2D(uS,st).rgb)+G(st);}
vec3 S1(vec2 st){return texture2D(uS,st).rgb+G(st);}
void main(){
  float y0=uIns*uRes.y;vec2 vr=vec2(uRes.x,uRes.y-y0),fc=gl_FragCoord.xy+fxWarp(gl_FragCoord.xy)-vec2(0.,y0);
  vec2 st=fc/vr,uv=(fc-.5*vr)/vr.y;
  float floorK=uIns>0.?smoothstep(0.,.03,st.y):1.;          // кадр мягко уходит в темноту к клавишам, ниже — чёрный
  st.y=max(st.y,.5/uSR.y);
  vec2 dc=st-.5;
  float ca=uCa*(dot(uv,uv)+.15);
  vec3 c=(uCa>0.?vec3(S1(.5+dc*(1.+ca)).r,S0(st).g,S1(.5+dc*(1.-ca)).b):S0(st))*uDec*floorK;
  float shk=uSharp*clamp((uRes.x/uSR.x-1.)*2.5,0.,1.);
  if(shk>0.&&uCa<=0.){vec2 o=1./uSR;vec3 n=(texture2D(uS,st+vec2(o.x,0.)).rgb+texture2D(uS,st-vec2(o.x,0.)).rgb+texture2D(uS,st+vec2(0.,o.y)).rgb+texture2D(uS,st-vec2(0.,o.y)).rgb)*.25;
    vec3 s0=uCub>.5?cub(st):texture2D(uS,st).rgb;c=max(c+(s0-n)*shk*1.4*uDec*floorK,c*.6);}
  c+=fxLight(gl_FragCoord.xy)*floorK;                        // свет от звучащих нот — в линейном цвете, до тонмаппинга
  c*=mix(vec3(1.),uTint>0.?vec3(.82,.93,1.22):vec3(1.2,.98,.74),abs(uTint));
  c=fxGrade(aces(c*uExp*fxPulse()));
  c*=1.-uVig*smoothstep(.5,1.3,length(uv*vec2(.85,1.)));
  float g=h12(gl_FragCoord.xy+fract(uTime*7.13)*97.)-.5;
  c+=g*uGr*(1.-c)*sqrt(c+.02);
  c=pow(c,vec3(1./2.2));
  c+=(h12(gl_FragCoord.yx+uTime)-.5)/255.;
  gl_FragColor=vec4(c,1.);}`;

  const CFG0 = { scale: 0.7, taa: 0, dof: null, thr: 1, bloom: 0.12, decay: 0.8, exp: 1, ca: 0, flare: 0, grain: 0.02, vig: 0.3, fov: 40, knobs: [] };
  const NOQ = (() => { try { return new URLSearchParams(''); } catch (e) { return { has: () => false, get: () => null }; } })();

  function loadScene(id, base) {
    if (SCENES[id]) return Promise.resolve(SCENES[id]);
    const L = loadScene.q || (loadScene.q = {});
    if (L[id]) return L[id];
    return (L[id] = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = base + id + '.js' + QS; s.async = true;
      s.onload = () => (SCENES[id] ? res(SCENES[id]) : rej(new Error('GlowCosmos: файл ' + s.src + ' не зарегистрировал сцену «' + id + '»')));
      s.onerror = () => { delete L[id]; rej(new Error('GlowCosmos: не загрузилась сцена ' + s.src)); };
      document.head.appendChild(s);
    }));
  }

  /* ============================ ОДНА СЦЕНА: свой холст и WebGL-контекст ============================ */
  function createRunner(host, def, knobs, startScale) {
    const o = host.o, el = host.el;
    const cv = document.createElement('canvas');
    cv.style.cssText = `position:${el === document.body ? 'fixed' : 'absolute'};left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:${o.zIndex};opacity:0;transition:opacity ${o.fade}s ease`;
    const prevCv = host._topCanvas();
    if (prevCv && prevCv.parentNode === el) prevCv.after(cv); else el.insertBefore(cv, el.firstChild);

    const opt = { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: o.powerPreference, preserveDrawingBuffer: false };
    let gl = cv.getContext('webgl2', opt);
    const W2 = !!gl;
    if (!gl) gl = cv.getContext('webgl', opt);
    if (!gl) { cv.remove(); throw new Error('GlowCosmos: WebGL недоступен'); }

    const R = { def, canvas: cv, gl, ready: false, frames: 0, lost: false, dead: false, broken: false, scale: startScale, simT: 0, sw: 0, sh: 0, cw: 0, ch: 0 };
    const RT = R.RT = { k: [1, 1, 1, 1] }, KB = R.kb = [1, 1, 1, 1];
    const CFG = Object.assign({}, CFG0, def.cfg);
    (CFG.knobs || []).forEach((kn, i) => (KB[i] = kn[3]));
    if (knobs) knobs.forEach((v, i) => { if (v != null && isFinite(v) && i < 4) KB[i] = +v; });
    const knobsNow = () => { const m = host.kmod; for (let i = 0; i < 4; i++) RT.k[i] = KB[i] * (m ? m[i] : 1); };
    knobsNow();

    cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (R.dead) return; R.lost = true; host._lost(R); });

    // --- формат HDR-буферов: half float, иначе 8 бит с масштабом ---
    let deriv = W2, lod = W2, fmt = null;
    if (W2) { if (gl.getExtension('EXT_color_buffer_float')) fmt = { i: gl.RGBA16F, t: gl.HALF_FLOAT, enc: 1 }; }
    else {
      deriv = !!gl.getExtension('OES_standard_derivatives');
      lod = !!gl.getExtension('EXT_shader_texture_lod');
      const h = gl.getExtension('OES_texture_half_float');
      gl.getExtension('EXT_color_buffer_half_float');
      if (h && gl.getExtension('OES_texture_half_float_linear')) fmt = { i: gl.RGBA, t: h.HALF_FLOAT_OES, enc: 1 };
    }
    function mkTex(w, h, f, filt, wrap, data) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, f.i, w, h, 0, gl.RGBA, f.t, data || null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filt || gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filt || gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap || gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap || gl.CLAMP_TO_EDGE);
      return t;
    }
    function mkTarget(w, h) {
      const tex = mkTex(w, h, fmt), fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fb, w, h, ok: gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE };
    }
    const U8 = { i: W2 ? gl.RGBA8 : gl.RGBA, t: gl.UNSIGNED_BYTE, enc: 1 / 16 };
    if (fmt) { const t = mkTarget(4, 4); if (!t.ok) fmt = null; gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); }
    if (!fmt) fmt = U8;
    const ENC = fmt.enc;

    // --- шейдеры пишутся на GLSL ES 1.0 и переводятся в 3.00 для WebGL2 ---
    function conv(src, frag) {
      let pre = '';
      if (frag) {
        if (deriv) pre += W2 ? '#define HAS_DERIV\n' : '#extension GL_OES_standard_derivatives : enable\n#define HAS_DERIV\n';
        if (!W2 && lod) pre += '#extension GL_EXT_shader_texture_lod : enable\n#define TEXL(s,u) texture2DLodEXT(s,u,0.)\n';
        else if (W2) pre += '#define TEXL(s,u) textureLod(s,u,0.)\n';
        else pre += '#define TEXL(s,u) texture2D(s,u)\n';
      }
      if (!W2) return pre + src;
      src = src.replace(/\battribute\b/g, 'in').replace(/\bvarying\b/g, frag ? 'in' : 'out').replace(/texture2D\s*\(/g, 'texture(');
      if (frag) src = src.replace(/gl_FragColor/g, 'oC').replace('precision highp float;', 'precision highp float;\nout vec4 oC;');
      return '#version 300 es\n' + pre + src;
    }
    // программы собираются в фоне: статус проверяется только когда драйвер закончил (без остановки страницы)
    const PAR = gl.getExtension('KHR_parallel_shader_compile'), progs = [];
    function progVS(vs, fs) {
      const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
      const p = gl.createProgram(), sv = mk(gl.VERTEX_SHADER, conv(vs, false)), sf = mk(gl.FRAGMENT_SHADER, conv(fs, true));
      gl.attachShader(p, sv); gl.attachShader(p, sf);
      gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p);
      progs.push({ p, sv, sf, ok: false });
      const L = {}, u = (n) => (n in L ? L[n] : (L[n] = gl.getUniformLocation(p, n)));
      return { id: p, use() { gl.useProgram(p); return this; }, f(n, ...v) { const l = u(n); if (l) gl['uniform' + v.length + 'f'](l, ...v); return this; },
        v4(n, v) { const l = u(n); if (l) gl.uniform4fv(l, v); return this; },
        t(n, unit, tex) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); const l = u(n); if (l) gl.uniform1i(l, unit); return this; } };
    }
    const prog = (fs) => progVS('precision highp float;attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}', fs);
    function linked() {
      for (const x of progs) {
        if (x.ok) continue;
        if (PAR && !gl.getProgramParameter(x.p, PAR.COMPLETION_STATUS_KHR)) return false;
        if (!gl.getProgramParameter(x.p, gl.LINK_STATUS)) {
          if (gl.isContextLost()) return false;
          const log = (!gl.getShaderParameter(x.sf, gl.COMPILE_STATUS) && gl.getShaderInfoLog(x.sf)) ||
            (!gl.getShaderParameter(x.sv, gl.COMPILE_STATUS) && gl.getShaderInfoLog(x.sv)) || gl.getProgramInfoLog(x.p);
          throw new Error('«' + def.name + '»: шейдер не собрался — ' + log);
        }
        x.ok = true;
      }
      return true;
    }

    const HOOK = def.hook ? def.hook(RT) : {};
    const SCENE = 'precision highp float;\n' + COMMON + '\n' + def.glsl;
    const P = { scene: prog(SCENE), acc: prog(ACC), dof: prog(DOF), down: prog(DOWN), up: prog(UP), hb: prog(HBLUR), comp: prog(COMP) };

    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const quad = () => { gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); };
    const bindT = (t) => { gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fb : null); gl.viewport(0, 0, t ? t.w : cv.width, t ? t.h : cv.height); };
    const draw = (t) => { quad(); bindT(t); gl.drawArrays(gl.TRIANGLES, 0, 3); };

    // текстура шума 256x256: R — случайные значения, G — R со сдвигом (37,17)
    const nd = new Uint8Array(256 * 256 * 4), rnd = new Uint8Array(256 * 256);
    let seed = 1337; for (let i = 0; i < rnd.length; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; rnd[i] = seed >>> 24; }
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
      const k = (y * 256 + x) * 4; nd[k] = rnd[y * 256 + x]; nd[k + 1] = rnd[((y + 17) & 255) * 256 + ((x + 37) & 255)]; nd[k + 3] = 255;
    }
    const noise = mkTex(256, 256, { i: W2 ? gl.RGBA8 : gl.RGBA, t: gl.UNSIGNED_BYTE }, gl.LINEAR, gl.REPEAT, nd);

    // --- цели рендера ---
    let S = null, H = [], Dt = null, mips = [], ups = [], FA = null, FB = null, fresh = true, sw = 0, sh = 0, cw = 0, ch = 0;
    const free = (t) => { if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); } };
    function alloc(w0, h0) {
      [S, Dt, FA, FB, ...H, ...mips, ...ups].forEach(free);
      S = mkTarget(w0, h0); Dt = CFG.dof ? mkTarget(w0, h0) : null; H = CFG.taa > 0 ? [mkTarget(w0, h0), mkTarget(w0, h0)] : []; mips = []; ups = []; fresh = true;
      let w = w0, h = h0;
      for (let i = 0; i < 7 && Math.min(w, h) > 8; i++) { w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); mips.push(mkTarget(w, h)); }
      for (let i = 0; i < mips.length - 1; i++) ups.push(mkTarget(mips[i].w, mips[i].h));
      const m = mips[Math.min(1, mips.length - 1)]; FA = mkTarget(m.w, m.h); FB = mkTarget(m.w, m.h);
      if (HOOK.resize) HOOK.resize(api, w0, h0);
    }
    function resize() {
      if (root.__spaceHold && cw > 1) return;                        // окно плавно растягивается — картинка просто растягивается вместе с ним
      const r = cv.getBoundingClientRect();
      const dpr = Math.min(2, root.devicePixelRatio || 1, Math.sqrt(o.maxPixels / Math.max(1, r.width * r.height)));
      const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
      if (w !== cw || h !== ch) { cw = cv.width = w; ch = cv.height = h; }
      const ins = Math.min(.6, Math.max(0, +o.inset || 0));
      const nw = Math.max(64, Math.round(cw * R.scale)), nh = Math.max(36, Math.round(ch * (1 - ins) * R.scale));
      if (!S || nw !== sw || nh !== sh) { sw = nw; sh = nh; alloc(sw, sh); }
      R.sw = sw; R.sh = sh; R.cw = cw; R.ch = ch;
    }

    // API для сцен с собственными проходами (симуляции, частицы) — тот же, что в визуализациях
    const api = { gl, W2, fmt, ENC, prog, progVS, mkTex, mkTarget, draw, bindT, quad, noise, q: NOQ, get sw() { return sw; }, get sh() { return sh; }, get S() { return S; } };
    if (HOOK.init) HOOK.init(api);

    function basis(c) {
      const ro = c.ro, tg = c.tgt || [0, 0, 0], f0 = tg.map((x, i) => x - ro[i]), fl = Math.hypot(...f0), f = f0.map((x) => x / fl);
      const up0 = c.up || [0, 1, 0];
      let r = [f[1] * up0[2] - f[2] * up0[1], f[2] * up0[0] - f[0] * up0[2], f[0] * up0[1] - f[1] * up0[0]]; const rl = Math.hypot(...r) || 1; r = r.map((x) => x / rl);
      const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
      const a = c.roll || 0, ca = Math.cos(a), sa = Math.sin(a);
      const r2 = r.map((x, i) => ca * x + sa * u[i]), u2 = u.map((x, i) => -sa * r[i] + ca * x);
      return { ro, f, r: r2, u: u2, dist: fl };
    }

    let frameN = 0;
    function render(t, dt) {
      const c = HOOK.camera ? HOOK.camera(t) : { ro: [0, 0, 5] }, b = basis(c);
      if (HOOK.before) HOOK.before(api, t, dt);
      gl.disable(gl.BLEND);
      const ps = P.scene.use().t('uNoise', 0, noise).f('uRes', sw, sh).f('uTime', t % 3600).f('uTan', Math.tan((c.fov || CFG.fov) * Math.PI / 360))
        .f('uEnc', ENC).f('uFrame', frameN++ % 4096).f('uRo', ...b.ro).f('uF', ...b.f).f('uR', ...b.r).f('uU', ...b.u).f('uK', ...RT.k);
      if (HOOK.uniforms) HOOK.uniforms(ps, api, t);
      draw(S);
      if (HOOK.after) HOOK.after(api, t, S);
      let cur = S;
      if (CFG.taa > 0) { P.acc.use().t('uC', 0, S.tex).t('uH', 1, H[0].tex).f('uRes', sw, sh).f('uK', fresh ? 1 : CFG.taa); draw(H[1]); H.reverse(); cur = H[0]; }
      fresh = false;
      if (CFG.dof) {
        const focus = c.focus || b.dist;
        P.dof.use().t('uT', 0, cur.tex).f('uRes', sw, sh).f('uFocus', focus).f('uAp', sh * CFG.dof.ap).f('uMax', sh * CFG.dof.max); draw(Dt); cur = Dt;
      }
      let src = cur;
      mips.forEach((m, i) => { P.down.use().t('uT', 0, src.tex).f('uSrc', src.w, src.h).f('uDst', m.w, m.h).f('uThr', CFG.thr * ENC).f('uFirst', i ? 0 : 1); draw(m); src = m; });
      let prev = mips[mips.length - 1];
      for (let i = ups.length - 1; i >= 0; i--) {
        P.up.use().t('uT', 0, prev.tex).t('uC', 1, mips[i].tex).f('uSrc', prev.w, prev.h).f('uDst', ups[i].w, ups[i].h).f('uDecay', CFG.decay);
        draw(ups[i]); prev = ups[i];
      }
      const bl = Math.max(0, +o.bloom);
      if (CFG.flare > 0 && bl > 0) {
        const m1 = mips[Math.min(1, mips.length - 1)];
        P.hb.use().t('uT', 0, m1.tex).f('uSrc', FA.w, FA.h).f('uStep', 1); draw(FA);
        P.hb.use().t('uT', 0, FA.tex).f('uSrc', FA.w, FA.h).f('uStep', 5); draw(FB);
        P.hb.use().t('uT', 0, FB.tex).f('uSrc', FA.w, FA.h).f('uStep', 22); draw(FA);
      }
      P.comp.use().t('uS', 0, cur.tex).t('uB', 1, (ups[0] || mips[0]).tex).t('uF', 2, FA.tex).f('uRes', cw, ch).f('uSR', sw, sh).f('uDec', 1 / ENC).f('uTime', t % 100)
        .f('uExp', CFG.exp * Math.max(0, +o.exposure)).f('uBl', CFG.bloom * bl).f('uFl', CFG.flare > 0 ? CFG.flare * bl : 0).f('uCa', CFG.ca)
        .f('uGr', CFG.grain * Math.max(0, +o.grain)).f('uVig', Math.min(0.95, CFG.vig * Math.max(0, +o.vignette))).f('uTint', Math.max(-1, Math.min(1, +o.tint || 0)))
        .f('uIns', Math.min(.6, Math.max(0, +o.inset || 0))).f('uCub', o.upscale && sw < cw * 0.985 ? 1 : 0)
        .f('uSharp', Math.max(0, +o.sharp || 0)).f('uDn', sw > cw * 1.05 ? 1 : 0);
      if (root.GlowSpaceFX) root.GlowSpaceFX.bind(gl, P.comp.id, cw, ch);
      draw(null);
    }

    // прогрев: TAA — 12 кадров, симуляции — их собственное число шагов (по 3 шага за кадр, пока сцена невидима)
    const warmN = HOOK.warm || (CFG.taa > 0 ? 12 : 2);
    R.warmFrames = HOOK.warm && HOOK.before ? Math.ceil(Math.min(warmN, 180) / 3) : Math.min(warmN, 12);
    R.tick = function (dt, warming) {
      if (R.dead || R.lost || R.broken || gl.isContextLost()) return false;
      if (!R.ready) { if (!linked()) return false; R.ready = true; }
      resize(); knobsNow();
      if (warming && HOOK.warm && HOOK.before) for (let i = 0; i < 2; i++) { if (HOOK.camera) HOOK.camera(R.simT); HOOK.before(api, R.simT, 1 / 60); R.simT += 1 / 60; }
      const d = dt * Math.max(0, +o.speed || 0) * (host.timeK || 1);
      R.simT += d;
      render(R.simT, d);
      R.frames++;
      return true;
    };
    R.restart = () => { R.simT = 0; fresh = true; };
    R.destroy = function () {
      if (R.dead) return; R.dead = true;
      cv.remove();
      const e = gl.getExtension('WEBGL_lose_context'); if (e) e.loseContext();
    };
    return R;
  }

  /* ============================ ФОН: держит текущую сцену, переходы и авто-качество ============================ */
  class GlowCosmos {
    constructor(container, opts = {}) {
      this.el = container || document.body;
      this.o = Object.assign({}, DEFAULTS, opts);
      if (!this.o.base) this.o.base = BASE;
      delete this.o.knobs;
      this.cur = null; this.inc = null; this.olds = []; this.mem = {}; this.tok = 0; this.dead = false; this.error = null;
      this.last = 0; this.next = 0; this.late = 0; this.nf = 0; this.tAdj = 0; this.tCeil = 0; this.ceil = this.o.resolution; this.fpsM = 0;
      this._frame = this._frame.bind(this);
      this._vis = () => { this.last = 0; this.next = 0; };
      document.addEventListener('visibilitychange', this._vis);
      this._raf = requestAnimationFrame(this._frame);
      this._go(this.o.scene, opts.knobs);
    }
    get scene() { return this.wanted; }
    get def() { const r = this.inc || this.cur; return r ? r.def : SCENES[this.wanted] || null; }
    get scale() { return this.cur ? this.cur.scale : 0; }
    get knobs() { const r = this.inc || this.cur; return r ? r.kb.slice(0, (r.def.cfg.knobs || []).length) : null; }
    get stats() { const r = this.cur; return r && r.ready ? { fps: this.fpsM, w: r.cw, h: r.ch, sw: r.sw, sh: r.sh, scale: r.scale } : null; }
    get loading() { return !!this.inc || this.wanted !== (this.cur && this.cur.def.id); }

    set(opts) {
      opts = Object.assign({}, opts);
      const knobs = opts.knobs; delete opts.knobs;
      const sc = 'scene' in opts && opts.scene !== this.wanted ? opts.scene : null;
      if ('fps' in opts) this.next = 0;
      Object.assign(this.o, opts);
      if (sc) this._go(sc, knobs);
      else if (knobs) { const r = this.inc || this.cur; if (r) knobs.forEach((v, i) => { if (v != null && isFinite(v) && i < 4) r.kb[i] = +v; }); }
      if ('resolution' in opts || 'auto' in opts || 'minRes' in opts) {
        this.ceil = this.o.resolution; this.mem = {}; this.late = 0; this.nf = 0;
        for (const r of [this.cur, this.inc]) if (r) r.scale = this.o.auto ? Math.min(Math.max(r.scale, this.o.minRes), this.o.resolution) : this.o.resolution;
      }
      if ('fade' in opts) for (const r of [this.cur, this.inc]) if (r) r.canvas.style.transition = 'opacity ' + this.o.fade + 's ease';
      return this;
    }
    restart() { if (this.cur) this.cur.restart(); return this; }
    destroy() {
      this.dead = true; cancelAnimationFrame(this._raf); clearTimeout(this._rt);
      document.removeEventListener('visibilitychange', this._vis);
      [this.cur, this.inc, ...this.olds].forEach((r) => r && r.destroy());
      this.cur = this.inc = null; this.olds = [];
    }

    _topCanvas() { const r = this.inc || this.cur || this.olds[this.olds.length - 1]; return r ? r.canvas : null; }
    _startScale(def) {
      const o = this.o;
      if (!o.auto || o.startFull) return o.resolution;
      return this.mem[def.id] || Math.max(o.minRes, Math.min(def.cfg.scale || CFG0.scale, o.resolution));
    }
    _err(e) {
      this.error = e; console.error(e);
      if (this.o.onError) try { this.o.onError(e); } catch (x) {}
    }
    _go(id, knobs) {
      this.wanted = id; this.o.scene = id;
      const tok = ++this.tok;
      if (this.inc) { this.inc.destroy(); this.inc = null; }
      loadScene(id, this.o.base).then((def) => {
        if (tok !== this.tok || this.dead) return;
        if (this.inc) { this.inc.destroy(); this.inc = null; }
        try { this.inc = createRunner(this, def, knobs, this._startScale(def)); }
        catch (e) { this._err(e); }
      }, (e) => { if (tok === this.tok) this._err(e); });
    }
    _lost(r) {                                         // контекст потерян (драйвер, сон ПК): пересоздаём ту же сцену
      if (r !== this.cur && r !== this.inc) return;
      clearTimeout(this._rt);
      this._rt = setTimeout(() => {
        if (this.dead) return;
        if (r === this.inc) { this.inc = null; r.destroy(); this._go(r.def.id, r.kb); }
        else if (r === this.cur && !this.inc) { this.olds.push(r); this._go(r.def.id, r.kb); }
      }, 1500);
    }
    _swap() {
      const inc = this.inc, old = this.cur;
      this.inc = null; this.cur = inc;
      inc.canvas.style.opacity = '1';
      if (old) {
        this.mem[old.def.id] = old.scale;
        this.olds.push(old);                           // старая сцена замирает под новой и исчезает после перехода
        setTimeout(() => { old.destroy(); this.olds = this.olds.filter((x) => x !== old); }, this.o.fade * 1000 + 120);
      }
      this.late = 0; this.nf = 0; this.ceil = this.o.resolution;
      if (this.o.onScene) try { this.o.onScene(inc.def); } catch (e) {}
    }
    _adapt(raw, now) {                                 // авто-качество по «опозданию» кадров, как у чёрной дыры
      const o = this.o, r = this.cur;
      if (!o.auto || !r || !r.ready || this.inc || !raw || raw > 500) return;
      const target = o.fps > 0 ? 1000 / o.fps : 1000 / 60;
      // pressure — от GlowSpace: всё приложение не успевает за экраном; тогда фон уступает и может опуститься ниже minRes (до floor)
      this.late = this.late * .94 + (raw > target * 1.45 || this.pressure ? .06 : 0);
      const minR = this.pressure ? Math.min(o.minRes, this.floor || o.minRes) : o.minRes;
      if (++this.nf < 45) return;                      // прогрев: первые кадры после смены сцены не считаем
      if (now - this.tCeil > 60000) { this.ceil = Math.min(o.resolution, this.ceil + .05); this.tCeil = now; }
      if (this.late > .25 && now - this.tAdj > 800 && r.scale > minR + .001) {
        this.ceil = r.scale; r.scale = Math.max(minR, Math.min(r.scale - .05, r.scale * .88));
        this.tAdj = now; this.late = 0; this.nf = 25;
      } else if (this.late < .02 && now - this.tAdj > 1500 && r.scale + .049 < this.ceil && r.scale < o.resolution - .001) {
        r.scale = Math.min(o.resolution, r.scale + .05); this.tAdj = now; this.late = 0; this.nf = 25;
      }
    }
    _frame(now) {
      this._raf = requestAnimationFrame(this._frame);
      if (this.dead || document.hidden) { this.last = 0; return; }
      const o = this.o;
      if (o.fps > 0 && this.last) {                    // предел кадров: накопитель держит среднюю частоту ровно на fps
        if (now < this.next - 1.5) return;
        const per = 1000 / o.fps;
        this.next = now - this.next > per ? now + per : this.next + per;
      } else this.next = now + (o.fps > 0 ? 1000 / o.fps : 0);
      const raw = this.last ? now - this.last : 0, dt = raw ? Math.min(raw / 1000, .1) : 1 / 60;
      this.last = now;
      if (!raw) { this.fc = 0; this.ft0 = now; }
      else if (++this.fc, now - this.ft0 >= 1000) { this.fpsM = this.fc * 1000 / (now - this.ft0); this.fc = 0; this.ft0 = now; }
      const r = this.cur;
      if (r && !r.broken && !o.paused) {
        try { r.tick(dt, false); } catch (e) { r.broken = true; this._err(e); }
      }
      if (this.inc) {
        const n = this.inc;
        let ok = false;
        try { ok = n.tick(o.paused ? 0 : dt, true); } catch (e) { this.inc = null; n.destroy(); this._err(e); }
        if (ok && n.frames >= Math.max(2, n.warmFrames)) this._swap();
      }
      this._adapt(raw, now);
    }
  }

  GlowCosmos.DEFAULTS = DEFAULTS;
  GlowCosmos.VERSION = 1;
  GlowCosmos.scenes = SCENES;
  GlowCosmos.catalog = GlowCosmos.catalog || [];        // список сцен с подписями (cosmos/scenes.js)
  GlowCosmos.register = (def) => { def.cfg = def.cfg || {}; SCENES[def.id] = def; return def; };
  GlowCosmos.load = (id, base) => loadScene(id, base || BASE);
  root.GlowCosmos = GlowCosmos;
  if (typeof module !== 'undefined' && module.exports) module.exports = GlowCosmos;
})(typeof window !== 'undefined' ? window : globalThis);

/* ═════════════════════════════ Сцены GlowCosmos: список ═════════════════════════════ */
/* cosmos/scenes.js — список сцен GlowCosmos для меню: названия, категории, ручки и палитра нот под цвета сцены.
   Собрано cosmos/build.py. Сами шейдеры — сразу ниже. */
GlowCosmos.categories = {"astro": "Астрофизика", "fluid": "Флюиды и хаос", "quant": "Квант и оптика"};
GlowCosmos.catalog = [
{"id": "03-nebula", "n": 3, "name": "Объёмная туманность", "cat": "astro", "desc": "Столпы газа с ионизированными краями и протозвёздами внутри", "about": "Реймарчинг «Столпов творения»: fBM 5 октав, самозатенение, рассеяние, Hα-края и [OIII], протозвёзды, временное накопление, глубина резкости", "pal": ["#19ffd1", "#80ffe5", "#ffa290", "#ff4a26"], "knobs": [["Кромки Hα", 0, 3, 1], ["Свечение [OIII]", 0, 3, 1], ["Протозвёзды", 0, 4, 1]]},
{"id": "04-cosmic-web", "n": 4, "name": "Космическая паутина", "cat": "astro", "desc": "Нити и узлы крупномасштабной структуры Вселенной", "about": "Крупномасштабная структура Вселенной: филаменты и стенки на 3D-диаграмме Вороного, скопления в узлах, чёрные пустоты, пакеты материи стекают к узлам; реймарчинг + TAA, глубина резкости, дрейф камеры с параллаксом", "pal": ["#3f68ff", "#8692ff", "#c8c7ff", "#885cff"], "knobs": [["Филаменты", 0, 3, 1], ["Скопления", 0, 3, 1], ["Потоки материи", 0, 4, 1]]},
{"id": "06-bioluminescence", "n": 6, "name": "Биолюминесценция в глубине", "cat": "fluid", "desc": "Планктон вспыхивает там, где течение рвёт воду", "about": "GPU-симуляция Навье–Стокса (адвекция, удержание завихрённости, давление Якоби) и ~1 млн частиц планктона, вспыхивающих бирюзовым и синим только при высоком сдвиговом напряжении; непрерывный смаз движения отрезками, свечение лент", "pal": ["#14fff7", "#6bf2ff", "#c7f3ff", "#38a6ff"], "knobs": [["Чувствительность к сдвигу", 0.3, 3, 1], ["Яркость свечения", 0, 4, 1], ["Сила течений", 0, 3, 1]]},
{"id": "09-smoke-godrays", "n": 9, "name": "Дым и лучи света", "cat": "fluid", "desc": "Сумеречные лучи сквозь просветы в клубах дыма", "about": "Объёмный дым с вихревой адвекцией, плотная завеса с просветами перед источником, настоящие сумеречные лучи из объёмного затенения, рассеяние Хеньи–Гринстейна, монохромная светотень, плёночное зерно, халация, глубина резкости", "pal": ["#ffc890", "#fff0dc", "#e4ecff", "#9fb8ff"], "knobs": [["Яркость лучей", 0, 3, 1], ["Плотность дыма", 0, 3, 1], ["Дымка", 0, 3, 1]]},
{"id": "10-swarm", "n": 10, "name": "Светящаяся стая", "cat": "fluid", "desc": "Сто тысяч агентов складываются в мурмурацию", "about": "102 400 агентов Boids на GPU: соседи через 3D-сетку (выравнивание, сплочённость/разделение по градиенту плотности), обход центральной сингулярности, согласованная турбулентность; аддитивные светящиеся следы", "pal": ["#14fff8", "#6bf2ff", "#c7f3ff", "#38a5ff"], "knobs": [["Яркость", 0, 4, 1], ["Длина следов", 0.2, 4, 1], ["Турбулентность", 0, 3, 1]]},
{"id": "19-grav-waves", "n": 19, "name": "Гравитационные волны", "cat": "quant", "desc": "Рябь пространства-времени от невидимой двойной системы", "about": "Тонкая бесконечная сетка пространства-времени, деформированная поляризациями h₊ и h× с квадрупольной спиралью от невидимой двойной системы (амплитуда ∝ 1/r, запаздывание r/c), потенциальная воронка, платиновые линии ~1px с голубым сдвигом гребней, звёзды за полупрозрачной тканью сдвигаются в такт волне", "pal": ["#7eb8ff", "#aec8ff", "#c7d3ff", "#9592ff"], "knobs": [["Амплитуда волн", 0, 3, 1], ["Частота орбиты", 0.2, 3, 1], ["Яркость сетки", 0, 3, 1]]},
{"id": "20-quantum-foam", "n": 20, "name": "Квантовая пена", "cat": "quant", "desc": "Пузыри пространства-времени рождаются и сливаются", "about": "Пена из минимальных плёнок на 4D-Вороном: пузыри рождаются, сливаются и перестраиваются; трассировка по расстоянию до стенки с точными нормалями, тонкоплёночная интерференция, перламутровый Френель, редкие вспышки туннелирования, обсидиановый фон, глубина резкости, квантовое зерно", "pal": ["#19a8ff", "#80cfff", "#fff18c", "#ffe41f"], "knobs": [["Радужность плёнок", 0, 3, 1], ["Скорость кипения", 0, 4, 1], ["Вспышки туннелирования", 0, 5, 1]]},
{"id": "21-stellar-nursery", "n": 21, "name": "Звёздная колыбель", "cat": "astro", "desc": "Тёмные столпы пыли с горящими кромками ионизации", "about": "Столпы творения: SDF-колонны с головами, изъеденные доменно-искажённым шумом; чёрные непрозрачные тела, контровой свет скопления зажигает бирюзовые и золотые кромки ионизации; пульсирующие звёзды внутри, объёмные тени, пылинки в боке", "pal": ["#ffbb1e", "#ffd982", "#8cffed", "#1fffdc"], "knobs": [["Кромки ионизации", 0, 3, 1], ["Молодые звёзды", 0, 4, 1], ["Плотность пыли", 0.2, 3, 1]]},
{"id": "23-helium-caustics", "n": 23, "name": "Каустика жидкого гелия", "cat": "fluid", "desc": "Свет на дне под плёнкой с квантованными вихрями", "about": "Поверхность — волновая функция с парами квантованных вихрей (фаза набегает на 2π); каустика на тёмном дне через якобиан отклонения лучей 1/|det(I+D·∇∇h)|; тонкие золотисто-бирюзовые нити, микродисперсия по каналам, градиент дна от синего к графиту", "pal": ["#43b6ff", "#96d6ff", "#ffe3b0", "#ffc865"], "knobs": [["Глубина (фокус каустики)", 0.3, 2.5, 1], ["Яркость нитей", 0, 3, 1], ["Скорость волн", 0, 3, 1]]},
{"id": "24-core-collapse", "n": 24, "name": "Рождение сингулярности", "cat": "astro", "desc": "Оболочки плазмы падают за растущий горизонт", "about": "Бесконечный бесшовный поток рваных оболочек плазмы, падающих к горизонту (равномерно по ln r); гравитационное красное смещение и замедление времени — от бело-голубого к малиновому и бурому; закрутка пространства в спирали, линзированные звёзды, абсолютно чёрный горизонт", "pal": ["#ff7772", "#ffb4a6", "#ffd7c7", "#ffc587"], "knobs": [["Скорость падения", 0, 3, 1], ["Закрутка", 0, 3, 1], ["Размер горизонта", 0.3, 2.5, 1]]},
{"id": "32-qcd-vacuum", "n": 32, "name": "Вакуум КХД", "cat": "quant", "desc": "Узлы топологического заряда в вакууме КХД", "about": "Изоповерхности плотности топологического заряда на 4D-шуме: узлы и трубки инстантонов (маджента) и антиинстантонов (ультрафиолет) непрерывно рождаются и аннигилируют; перламутровые плёнки с тонкоплёночной дисперсией, светящиеся трубки внутри, янтарные акценты, обсидиановый фон", "pal": ["#8d33ff", "#c77fff", "#edc7ff", "#f152ff"], "knobs": [["Скорость кипения", 0, 4, 1], ["Порог узлов", 0.5, 1.6, 1], ["Внутренние трубки", 0, 4, 1], ["Перламутр", 0, 3, 1]]}
];

/* ═════════════════════════════ Сцена 03-nebula ═════════════════════════════ */
/* 03-nebula — Объёмная туманность. Сцена для glow-cosmos.js (собрано cosmos/build.py из github.com/RonnyLearn/visualizations).
   Реймарчинг «Столпов творения»: fBM 5 октав, самозатенение, рассеяние, Hα-края и [OIII], протозвёзды, временное накопление, глубина резкости
*/
GlowCosmos.register(Object.assign({"id": "03-nebula", "n": 3, "name": "Объёмная туманность", "cat": "astro", "desc": "Столпы газа с ионизированными краями и протозвёздами внутри", "about": "Реймарчинг «Столпов творения»: fBM 5 октав, самозатенение, рассеяние, Hα-края и [OIII], протозвёзды, временное накопление, глубина резкости", "pal": ["#19ffd1", "#80ffe5", "#ffa290", "#ff4a26"]}, {
  cfg: {"scale": 0.6, "taa": 0.3, "dof": {"ap": 0.0055, "max": 0.012}, "thr": 0.8, "bloom": 0.07, "decay": 0.85, "exp": 1.2, "grain": 0.024, "vig": 0.32, "fov": 25.1, "knobs": [["Кромки Hα", 0, 3, 1], ["Свечение [OIII]", 0, 3, 1], ["Протозвёзды", 0, 4, 1]]},
  glsl: "uniform vec4 uCore[4];               // протозвёзды: позиция, яркость (с пульсацией)\nconst vec3 LDIR=vec3(.39,.78,-.49);  // направление на ионизирующее скопление (вне кадра, сверху-сзади)\nconst vec3 NAVY=vec3(.003,.0056,.021),VIOL=vec3(.011,.0048,.039),HA=vec3(1.,.147,.069),OIII=vec3(0.,.91,.66);\n\n\n// форма: сужающиеся столпы газа, растущие из плотной гряды облаков\nfloat cone(vec3 p,vec3 a,vec3 b,float r0,float r1){vec3 pa=p-a,ba=b-a;float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.);return length(pa-ba*h)-mix(r0,r1,h);}\nfloat shape(vec3 p){\n  p.x+=.35*sin(p.y*.35+.6);\n  float s=cone(p,vec3(-2.4,-7.,.2),vec3(-1.5,2.6,-.4),1.55,.75);\n  s=min(s,cone(p,vec3(1.1,-7.,-1.2),vec3(.7,.2,-1.5),1.2,.55));\n  s=min(s,cone(p,vec3(3.8,-7.,.9),vec3(3.4,-2.6,1.3),.95,.45));\n  float bank=p.y+4.6+.6*sin(p.x*.4)+.4*sin(p.z*.5+1.);\n  return min(s,bank);\n}\n// плотность: форма, изъеденная доменно-искажённым fbm (5 октав); oct — число октав\n// разреженный ионизированный газ между столпами (светится [OIII], почти прозрачен)\nvec3 OIIIc(vec3 p){float k=smoothstep(-.4,.9,dot(normalize(p+vec3(0.,6.,0.)),LDIR));\n  return mix(vec3(.03,.32,.4),mix(OIII,vec3(.55,.95,.85),.35),k)*(.35+.9*k);}\nfloat gasD(vec3 p){return .03*smoothstep(-7.,5.,p.y)*pow(n3(p*.22+3.)*n3(p*.5+9.)*2.,1.5);}\nfloat density(vec3 p,int oct,out float gas){\n  float s=shape(p);\n  gas=gasD(p);\n  if(s>2.4)return 0.;\n  vec3 w=vec3(n3(p*.33),n3(p*.33+7.1),n3(p*.33+13.7))*2.-1.;\n  vec3 q=p*1.25+w*1.1+vec3(0.,uTime*.012,0.);\n  float f=0.,a=.5;\n  for(int i=0;i<5;i++){if(i>=oct)break;f+=a*n3(q);q=q*2.07+vec3(1.7,9.2,3.1);a*=.5;}\n  f/=1.-2.*a;\n  float d=smoothstep(.45,-.35,s+(f-.5)*2.4);\n  return d*d*(.6+.8*f);\n}\nfloat gJit;\nfloat shadowT(vec3 p){                                  // самозатенение в сторону скопления\n  float od=0.,st=.25+.2*gJit,g;\n  for(int i=0;i<4;i++){p+=LDIR*st;od+=density(p,2,g)*st;st*=1.9;}\n  return exp(-od*7.);\n}\n\n// фон: звёзды (яркие — с дифракционными лучами, как у телескопа)\nvec3 starN(vec3 d,float K,float prob,float pa,float seed,float gain,float spikes){\n  vec3 x=d*K,c0=floor(x),o=step(.5,x-c0)*2.-1.;vec3 acc=vec3(0.);\n  for(int i=0;i<8;i++){\n    vec3 c=c0+vec3(mod(float(i),2.),mod(floor(float(i)*.5),2.),floor(float(i)*.25))*o;\n    vec4 h=h43(c+seed);if(h.w>prob)continue;\n    vec3 sp=c+h.xyz;float L=length(sp);if(abs(L-K)>.33)continue;\n    vec3 dv=sp/L-d;vec2 op=vec2(dot(dv,uR),dot(dv,uU))/pa;   // смещение в пикселях\n    float u=h.w/prob,F=gain*.02/(u*u+.015);\n    vec3 col=mix(vec3(.75,.85,1.),vec3(1.,.82,.64),smoothstep(.3,.9,fract(u*37.1)));\n    float v=exp(-.5*dot(op,op)/.55)*.28;\n    if(spikes>0.){float sx=exp(-op.y*op.y*1.4)*exp(-abs(op.x)/(3.+F*6.)),sy=exp(-op.x*op.x*1.4)*exp(-abs(op.y)/(3.+F*6.));\n      v+=(sx+sy)*.012*spikes*min(F,6.);}\n    acc+=col*F*v;\n  }\n  return acc;\n}\nvec3 skyN(vec3 d,float pa){\n  vec3 c=vec3(.0012,.0014,.0026)*(.6+.8*n3(d*3.));\n  return c+starN(d,30.,.5,pa,1.,2.,1.)+starN(d,90.,.4,pa,7.,.6,0.)+starN(d,240.,.35,pa,13.,.22,0.);\n}\n\nvoid main(){\n  vec2 uv=(gl_FragCoord.xy-.5*uRes)/uRes.y;\n  vec3 rd=normalize(uF+(uv.x*uR+uv.y*uU)*uTan*2.),ro=uRo;\n  float pa=uTan*2./uRes.y;\n  // пересечение с ограничивающим ящиком объёма\n  vec3 bmin=vec3(-13.,-9.,-9.),bmax=vec3(13.,9.,9.),ir=1./rd;\n  vec3 t0=(bmin-ro)*ir,t1=(bmax-ro)*ir,tn=min(t0,t1),tf=max(t0,t1);\n  float tN=max(max(max(tn.x,tn.y),tn.z),.3),tF=min(min(tf.x,tf.y),tf.z);\n  vec3 col=vec3(0.);float T=1.,dsum=0.,wsum=0.;\n  float ph=.5*(1.-.36)/pow(1.+.36-1.2*dot(rd,LDIR),1.5);  // фаза Хеньи–Гринстейна (g=0.6)\n  if(tF>tN){\n    float jit=fract(h12(gl_FragCoord.xy)+uFrame*.618034);gJit=fract(jit*7.31+.5);\n    float t=tN+jit*.25;\n    for(int i=0;i<80;i++){\n      if(t>tF||T<.015)break;\n      vec3 p=ro+rd*t;\n      float s=shape(p);\n      float dt=.09+.012*t;\n      if(s>2.6){                                      // пропуск пустоты кратно шагу (фаза джиттера сохраняется)\n        float sk=dt*clamp(floor((s-2.2)/dt),1.,floor(1.1/dt));vec3 pm=ro+rd*(t+sk*.5);col+=T*OIIIc(pm)*gasD(pm)*sk*.55*uK.y;t+=sk;continue;}\n      float gas,dn=density(p,5,gas);\n      float Ls=shadowT(p);\n      // излучение: ионизированные края (Hα), диффузный [OIII], рассеянный свет, пыль\n      float rim=dn*pow(Ls,.6)*smoothstep(.05,.5,dn);\n      vec3 e=HA*rim*1.1*uK.x+OIIIc(p)*gas*Ls*.55*uK.y*(1.-smoothstep(.0,.3,dn));\n      e+=vec3(1.,.8,.62)*dn*Ls*ph*.55;\n      e+=mix(NAVY,VIOL,n3(p*.4))*dn*.9;\n      for(int k=0;k<4;k++){vec4 C=uCore[k];float r=length(p-C.xyz);\n        e+=vec3(1.,.58,.32)*C.w*uK.z*(dn+.03)*exp(-r*1.5)/(r*r+.06)*.5;}   // подсветка от протозвёзд\n      float sig=dn*6.+gas*.2;\n      float a=1.-exp(-sig*dt);\n      vec3 cstep=e*dt*T*(sig>1e-4?a/(sig*dt):1.);\n      col+=cstep;\n      float w=T*a;dsum+=w*t;wsum+=w;\n      T*=1.-a;t+=dt;\n    }\n  }\n  // сами протозвёзды — компактные ядра, приглушённые окружающей пылью\n  for(int k=0;k<4;k++){vec4 C=uCore[k];vec3 oc=C.xyz-ro;float tc=dot(oc,rd);\n    float d=length(oc-rd*tc)/(pa*tc);col+=vec3(1.,.8,.62)*C.w*exp(-d*d*.3)*.25*step(0.,tc);}\n  col+=T*skyN(rd,pa);\n  // пылевые вуали переднего плана (сильно размываются глубиной резкости)\n  vec3 pv=ro+rd*(4.5/max(dot(rd,uF),.2));\n  float vm=smoothstep(.25,.9,length(uv*vec2(.8,1.1))),vn=0.,va=.5;vec3 vq=pv*.7+vec3(uTime*.02,0.,0.);\n  for(int i=0;i<4;i++){vn+=va*n3(vq);vq*=2.1;va*=.5;}\n  float av=smoothstep(.47,.66,vn/.9375)*vm*.85;\n  col=col*(1.-av)+mix(NAVY*3.,HA*.04,vn)*av;\n  if(av>.3){wsum=1.;dsum=4.5;T=0.;}\n  float depth=wsum>.05?dsum/wsum:80.;\n  depth=mix(80.,depth,smoothstep(.05,.4,1.-T));\n  gl_FragColor=vec4(col*uEnc,depth/100.);\n}\n",
  hook: function (RT) {
const HOOK = {
  warm: 12,
  // камера медленно дрейфует по нескольким осям; фокус — на столпах
  camera(t) {
    const yaw = 0.25 * Math.sin(t * 0.021) + 0.1, pit = 0.06 + 0.05 * Math.sin(t * 0.017 + 1), D = 15 - 1.5 * Math.sin(t * 0.013);
    const ro = [D * Math.cos(pit) * Math.sin(yaw), D * Math.sin(pit) - 1, D * Math.cos(pit) * Math.cos(yaw)];
    const tgt = [0.3 + 0.4 * Math.sin(t * 0.019), -1.3, -0.4];
    return { ro, tgt, focus: Math.hypot(ro[0] - tgt[0], ro[1] - tgt[1], ro[2] - tgt[2]) };
  },
  uniforms(p, api, t) {
    const cores = [[-1.7, 1.4, -0.3, 1.0, 0.0], [0.8, -0.4, -1.4, 0.7, 2.1], [3.45, -3.0, 1.2, 0.6, 4.2], [-2.2, -2.8, 0.4, 0.45, 1.3]], cu = [];
    cores.forEach(([x, y, z, b, ph]) => cu.push(x, y, z, b * (0.7 + 0.3 * Math.sin(t * 0.55 + ph)) * 1.4));
    p.v4('uCore', cu);
  },
};
return HOOK;
  }
}));

/* ═════════════════════════════ Сцена 04-cosmic-web ═════════════════════════════ */
/* 04-cosmic-web — Космическая паутина. Сцена для glow-cosmos.js (собрано cosmos/build.py из github.com/RonnyLearn/visualizations).
   Крупномасштабная структура Вселенной: филаменты и стенки на 3D-диаграмме Вороного, скопления в узлах, чёрные пустоты, пакеты материи стекают к узлам; реймарчинг + TAA, глубина резкости, дрейф камеры с параллаксом
*/
GlowCosmos.register(Object.assign({"id": "04-cosmic-web", "n": 4, "name": "Космическая паутина", "cat": "astro", "desc": "Нити и узлы крупномасштабной структуры Вселенной", "about": "Крупномасштабная структура Вселенной: филаменты и стенки на 3D-диаграмме Вороного, скопления в узлах, чёрные пустоты, пакеты материи стекают к узлам; реймарчинг + TAA, глубина резкости, дрейф камеры с параллаксом", "pal": ["#3f68ff", "#8692ff", "#c8c7ff", "#885cff"]}, {
  cfg: {"scale": 0.55, "taa": 0.25, "dof": {"ap": 0.006, "max": 0.014}, "thr": 0.7, "bloom": 0.2, "decay": 0.84, "exp": 1.1, "flare": 0.25, "grain": 0.025, "vig": 0.35, "fov": 55, "knobs": [["Филаменты", 0, 3, 1], ["Скопления", 0, 3, 1], ["Потоки материи", 0, 4, 1]]},
  glsl: "// Вороной: F1..F4 — расстояния до четырёх ближайших центров\nvec4 vor(vec3 p){\n  vec3 i=floor(p),f=fract(p);vec4 d=vec4(9.);\n  for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){\n    vec3 c=vec3(x,y,z),o=h43(i+c).xyz*.8+.1;\n    float r=length(c+o-f);\n    if(r<d.x)d=vec4(r,d.xyz);else if(r<d.y)d=vec4(d.x,r,d.yz);else if(r<d.z)d.zw=vec2(r,d.z);else if(r<d.w)d.w=r;\n  }\n  return d;\n}\n// плотность и цветовая «температура» газа\nvec2 web(vec3 p){\n  vec3 w=vec3(n3(p*1.7),n3(p*1.7+5.1),n3(p*1.7+9.3))-.5;\n  vec4 d=vor(p+w*.28);\n  float wall=exp(-pow((d.y-d.x)/.035,2.));\n  float fil=exp(-pow((d.z-d.x)/.028,2.));\n  float node=exp(-pow((d.w-d.x)/.035,2.));\n  float sub=fbm(p*7.);                                   // подструктура: гало вдоль нитей\n  float halos=pow(smoothstep(.45,.85,n3(p*23.)),4.);\n  // пакеты материи стекают к узлам: фаза по расстоянию до вершины сдвигается со временем\n  float flow=pow(max(0.,sin(((d.w-d.x)*38.-uTime*.9)+h43(floor(p*1.3)).x*6.)),24.)*fil;\n  float rho=wall*.006*(.3+sub)+(fil*(.12+.9*sub*sub*sub)+fil*halos*2.)*uK.x+node*(3.+14.*node*node)*uK.y+flow*1.5*uK.z;\n  return vec2(rho,node);\n}\nvoid main(){\n  float pa;vec3 rd=camRay(pa),ro=uRo;\n  float jit=fract(h12(gl_FragCoord.xy)+uFrame*.618034);\n  vec3 col=vec3(0.);float t=.08+jit*.07,dsum=0.,wsum=0.;\n  for(int i=0;i<44;i++){\n    float dt=.045+t*.05;\n    vec3 p=ro+rd*t;\n    vec2 w=web(p);\n    float fog=exp(-t*.42);                               // дальние слои тонут в темноте — глубина\n    vec3 c=mix(vec3(.22,.3,.95),vec3(.8,.86,1.),smoothstep(.3,1.5,w.x));\n    c=mix(c,vec3(1.,.8,.55),smoothstep(.15,.7,w.y));\n    vec3 e=c*w.x*fog*dt*1.6;\n    col+=e;float l=dot(e,vec3(.3,.5,.2));dsum+=l*t;wsum+=l;\n    t+=dt;\n  }\n  float depth=wsum>1e-5?dsum/wsum:30.;\n  gl_FragColor=vec4(col*uEnc,depth/100.);\n}\n",
  hook: function (RT) {
const HOOK = {
  // медленный дрейф сквозь паутину: движение вперёд + покачивание по нескольким осям (параллакс)
  camera(t) {
    const s = t * 0.022;
    const ro = [s * 1.0 + 0.6 * Math.sin(t * 0.013), 0.5 * Math.sin(t * 0.017) + s * 0.25, -s * 0.6 + 0.5 * Math.cos(t * 0.011)];
    const tgt = [ro[0] + 1, ro[1] + 0.12 * Math.sin(t * 0.019) + 0.2, ro[2] - 0.55 + 0.2 * Math.sin(t * 0.015)];
    return { ro, tgt, roll: 0.15 * Math.sin(t * 0.009), focus: 2.2 };
  },
};
return HOOK;
  }
}));

/* ═════════════════════════════ Сцена 06-bioluminescence ═════════════════════════════ */
/* 06-bioluminescence — Биолюминесценция в глубине. Сцена для glow-cosmos.js (собрано cosmos/build.py из github.com/RonnyLearn/visualizations).
   GPU-симуляция Навье–Стокса (адвекция, удержание завихрённости, давление Якоби) и ~1 млн частиц планктона, вспыхивающих бирюзовым и синим только при высоком сдвиговом напряжении; непрерывный смаз движения отрезками, свечение лент
*/
GlowCosmos.register(Object.assign({"id": "06-bioluminescence", "n": 6, "name": "Биолюминесценция в глубине", "cat": "fluid", "desc": "Планктон вспыхивает там, где течение рвёт воду", "about": "GPU-симуляция Навье–Стокса (адвекция, удержание завихрённости, давление Якоби) и ~1 млн частиц планктона, вспыхивающих бирюзовым и синим только при высоком сдвиговом напряжении; непрерывный смаз движения отрезками, свечение лент", "pal": ["#14fff7", "#6bf2ff", "#c7f3ff", "#38a6ff"]}, {
  cfg: {"scale": 0.8, "thr": 0.5, "bloom": 0.3, "decay": 0.85, "exp": 1.3, "grain": 0.018, "vig": 0.45, "knobs": [["Чувствительность к сдвигу", 0.3, 3, 1], ["Яркость свечения", 0, 4, 1], ["Сила течений", 0, 3, 1]]},
  glsl: "uniform sampler2D uTr,uDye,uCurl;uniform float uOk;\nvoid main(){\n  vec2 st=gl_FragCoord.xy/uRes,uv=(gl_FragCoord.xy-.5*uRes)/uRes.y;\n  // обсидиановая толща воды (#010408), едва заметная неоднородность и поглощение\n  vec3 col=vec3(.0003,.0012,.0025)*(.7+.6*fbm(vec3(uv*1.5,uTime*.02)))*(1.2-.4*st.y);\n  if(uOk>.5){\n    vec3 tr=texture2D(uTr,st).rgb;\n    float dy=texture2D(uDye,st).r;\n    vec2 cs=texture2D(uCurl,st).rg;\n    // ленты: светящийся планктон, размазанный потоком, ярче там, где сильный вихрь\n    vec3 rib=mix(vec3(0.,.4,1.),vec3(0.,1.,.8),smoothstep(.2,1.2,dy))*dy*.07*(.4+.6*smoothstep(0.,40.,abs(cs.x)));\n    col+=tr+rib;\n    col*=vec3(.85,1.,1.);                                 // вода гасит красный\n  }\n  gl_FragColor=vec4(col*uEnc,1.);\n}\n",
  hook: function (RT) {
const HOOK = (() => {
  const NX = 384, NY = 216;                 // сетка жидкости (16:9, периодические границы)
  let ok = false, gl, V = [], Pr = [], Dy = [], C, Dv, Ps = [], Tr = [], pr = {}, pbuf, NP = 0, PW = 1024, PH = 1024, FT;
  const head = 'precision highp float;uniform vec2 uN;uniform float uDt,uTime;uniform sampler2D uNoise;\n' +
    'float n3(vec3 x){vec3 p=floor(x),f=fract(x);f=f*f*(3.-2.*f);vec2 uv=(p.xy+vec2(37.,17.)*p.z)+f.xy;vec2 rg=TEXL(uNoise,(uv+.5)/256.).rg;return mix(rg.x,rg.y,f.z);}\n' +
    'vec2 st(){return gl_FragCoord.xy/uN;}\n';
  const SH = {
    // полулагранжева адвекция любого поля по скорости (скорость в ячейках/с)
    adv: 'uniform sampler2D uV,uS;uniform float uDis;void main(){vec2 u=st();vec2 v=TEXL(uV,u).xy;gl_FragColor=TEXL(uS,u-uDt*v/uN)*uDis;}',
    // ротор (завихрённость) и модуль тензора сдвига
    curl: 'uniform sampler2D uV;void main(){vec2 u=st(),e=1./uN;vec2 L=TEXL(uV,u-vec2(e.x,0.)).xy,R=TEXL(uV,u+vec2(e.x,0.)).xy,B=TEXL(uV,u-vec2(0.,e.y)).xy,T=TEXL(uV,u+vec2(0.,e.y)).xy;' +
      'float w=.5*((R.y-L.y)-(T.x-B.x)),s1=.5*((R.x-L.x)-(T.y-B.y)),s2=.5*((T.x-B.x)+(R.y-L.y));gl_FragColor=vec4(w,sqrt(s1*s1+s2*s2),0.,1.);}',
    // силы: удержание завихрённости + мешалки + крупномасштабная curl-сила
    force: 'uniform sampler2D uV,uC;uniform vec4 uSp[4];uniform float uEps;void main(){vec2 u=st(),e=1./uN;vec2 v=TEXL(uV,u).xy;' +
      'float L=abs(TEXL(uC,u-vec2(e.x,0.)).x),R=abs(TEXL(uC,u+vec2(e.x,0.)).x),B=abs(TEXL(uC,u-vec2(0.,e.y)).x),T=abs(TEXL(uC,u+vec2(0.,e.y)).x),w=TEXL(uC,u).x;' +
      'vec2 g=vec2(R-L,T-B);g/=length(g)+1e-5;v+=uDt*uEps*vec2(g.y,-g.x)*w;' +
      'for(int i=0;i<4;i++){vec2 d=u-uSp[i].xy;d-=floor(d+.5);d.x*=uN.x/uN.y;v+=uDt*uSp[i].zw*exp(-dot(d,d)/.004);}' +
      'vec3 q=vec3(u*vec2(3.,1.7),uTime*.03);float h=.02;float a=n3(q+vec3(0.,h,0.))-n3(q-vec3(0.,h,0.)),b=n3(q+vec3(h,0.,0.))-n3(q-vec3(h,0.,0.));' +
      'v+=uDt*vec2(a,-b)/(2.*h)*22.;gl_FragColor=vec4(v*.9995,0.,1.);}',
    div: 'uniform sampler2D uV;void main(){vec2 u=st(),e=1./uN;float d=.5*(TEXL(uV,u+vec2(e.x,0.)).x-TEXL(uV,u-vec2(e.x,0.)).x+TEXL(uV,u+vec2(0.,e.y)).y-TEXL(uV,u-vec2(0.,e.y)).y);gl_FragColor=vec4(d,0.,0.,1.);}',
    jac: 'uniform sampler2D uP,uD;void main(){vec2 u=st(),e=1./uN;float p=(TEXL(uP,u-vec2(e.x,0.)).x+TEXL(uP,u+vec2(e.x,0.)).x+TEXL(uP,u-vec2(0.,e.y)).x+TEXL(uP,u+vec2(0.,e.y)).x-TEXL(uD,u).x)*.25;gl_FragColor=vec4(p,0.,0.,1.);}',
    grad: 'uniform sampler2D uP,uV;void main(){vec2 u=st(),e=1./uN;vec2 v=TEXL(uV,u).xy-.5*vec2(TEXL(uP,u+vec2(e.x,0.)).x-TEXL(uP,u-vec2(e.x,0.)).x,TEXL(uP,u+vec2(0.,e.y)).x-TEXL(uP,u-vec2(0.,e.y)).x);gl_FragColor=vec4(v,0.,1.);}',
    // «краска» планктона: адвекция + возбуждение сдвигом, затухание
    dye: 'uniform sampler2D uV,uS,uC;uniform float uTh;void main(){vec2 u=st();vec2 v=TEXL(uV,u).xy;float d=TEXL(uS,u-uDt*v/uN).x*exp(-uDt*.9);' +
      'float s=TEXL(uC,u).y;d+=uDt*smoothstep(uTh*1.5,uTh*5.,s)*1.2;gl_FragColor=vec4(min(d,4.),0.,0.,1.);}',
    // частицы: xy — позиция, z — свечение, w — случайное число
    part: 'uniform sampler2D uP,uV,uC;uniform float uTh;void main(){vec4 p=TEXL(uP,gl_FragCoord.xy/uN);vec2 v=TEXL(uV,p.xy).xy;' +
      'p.xy=fract(p.xy+uDt*v/vec2(' + NX + '.,' + NY + '.));float s=TEXL(uC,p.xy).y;' +
      'float ig=smoothstep(uTh*(.8+.8*p.w),uTh*(2.+2.*p.w),s);p.z=max(p.z*exp(-uDt*(.7+.8*p.w)),ig);gl_FragColor=p;}',
    fade: 'uniform sampler2D uS;uniform float uK;void main(){gl_FragColor=TEXL(uS,st())*uK;}',
  };
  // отрезок от прошлой позиции (a.x<0) к новой: непрерывный смаз вместо пунктира
  const PVS = 'precision highp float;attribute vec2 a;uniform sampler2D uP,uQ;uniform float uPs,uG;varying vec3 vC;\n' +
    'void main(){vec2 u=abs(a);vec4 s=texture2D(uP,u),o=texture2D(uQ,u);vec2 xy=s.xy;if(a.x<0.&&length(o.xy-s.xy)<.2)xy=o.xy;\n' +
    'gl_Position=vec4(xy*2.-1.,0.,1.);gl_PointSize=uPs;\n' +
    'vec3 c=mix(vec3(0.,1.,.8),vec3(0.,.4,1.)*1.6,step(.38,s.w));vC=c*s.z*s.z*(.35+.9*fract(s.w*13.7))*uG;if(s.z<.02)gl_Position=vec4(2.,2.,2.,1.);}';
  const PFS = 'precision highp float;varying vec3 vC;void main(){gl_FragColor=vec4(vC,1.);}';

  function tgt(w, h, f32, data) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, f32 ? gl.RGBA32F : gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, data || null);
    const flt = f32 ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, flt); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, flt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('fbo');
    if (!data) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    return { tex: t, fb, w, h };
  }
  let A;
  const run = (name, out, setup) => { const p = pr[name].use().t('uNoise', 7, A.noise).f('uN', out.w, out.h).f('uDt', A._dt).f('uTime', A._t); setup(p); A.draw(out); };
  return {
    warm: 150,
    init(api) {
      A = api; gl = api.gl;
      if (!api.W2 || api.fmt.enc !== 1) return;
      try {
        Object.keys(SH).forEach((k) => (pr[k] = api.prog(head + SH[k])));
        pr.pts = api.progVS(PVS, PFS);
        V = [tgt(NX, NY), tgt(NX, NY)]; Pr = [tgt(NX, NY), tgt(NX, NY)]; Dy = [tgt(NX, NY), tgt(NX, NY)]; C = tgt(NX, NY); Dv = tgt(NX, NY);
        if (api.q.has('np')) PW = PH = +api.q.get('np');
        NP = PW * PH;
        const d = new Float32Array(NP * 4), uvs = new Float32Array(NP * 4);
        for (let i = 0; i < NP; i++) { d[i * 4] = Math.random(); d[i * 4 + 1] = Math.random(); d[i * 4 + 3] = Math.random();
          const u = ((i % PW) + 0.5) / PW, v = (Math.floor(i / PW) + 0.5) / PH; uvs.set([-u, v, u, v], i * 4); }
        Ps = [tgt(PW, PH, true, d), tgt(PW, PH, true)];
        pbuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, pbuf); gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);
        ok = true;
      } catch (e) { console.warn('симуляция недоступна:', e.message); ok = false; }
    },
    resize(api, w, h) { if (!ok) return; Tr.forEach((t) => { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }); Tr = [tgt(w, h), tgt(w, h)]; },
    before(api, t, dt) {
      if (!ok) return;
      A._dt = Math.min(dt, 1 / 30); A._t = t;
      const sp = [];
      for (let i = 0; i < 4; i++) {                       // мешалки движутся по фигурам Лиссажу
        const a = t * (0.07 + 0.023 * i) + i * 1.7, b = t * (0.053 + 0.017 * i) + i * 2.3;
        const x = 0.5 + 0.38 * Math.sin(a), y = 0.5 + 0.36 * Math.sin(b), vx = 0.38 * Math.cos(a) * (0.07 + 0.023 * i), vy = 0.36 * Math.cos(b) * (0.053 + 0.017 * i);
        const k = 5200 * RT.k[2] * (0.6 + 0.4 * Math.sin(t * 0.21 + i)), l = Math.hypot(vx, vy) || 1;
        sp.push(x, y, (vx / l) * k * (i % 2 ? 1 : -0.6), (vy / l) * k * (i % 2 ? 1 : -0.6));
      }
      const th = 26 / RT.k[0];
      run('adv', V[1], (p) => p.t('uV', 0, V[0].tex).t('uS', 1, V[0].tex).f('uDis', 0.999)); V.reverse();
      run('curl', C, (p) => p.t('uV', 0, V[0].tex));
      run('force', V[1], (p) => p.t('uV', 0, V[0].tex).t('uC', 1, C.tex).v4('uSp', sp).f('uEps', 9)); V.reverse();
      run('div', Dv, (p) => p.t('uV', 0, V[0].tex));
      for (let i = 0; i < 26; i++) { run('jac', Pr[1], (p) => p.t('uP', 0, Pr[0].tex).t('uD', 1, Dv.tex)); Pr.reverse(); }
      run('grad', V[1], (p) => p.t('uP', 0, Pr[0].tex).t('uV', 1, V[0].tex)); V.reverse();
      run('curl', C, (p) => p.t('uV', 0, V[0].tex));
      run('dye', Dy[1], (p) => p.t('uV', 0, V[0].tex).t('uS', 1, Dy[0].tex).t('uC', 2, C.tex).f('uTh', th)); Dy.reverse();
      run('part', Ps[1], (p) => p.t('uP', 0, Ps[0].tex).t('uV', 1, V[0].tex).t('uC', 2, C.tex).f('uTh', th)); Ps.reverse();
      // следы: затухание + точки аддитивно
      run('fade', Tr[1], (p) => p.t('uS', 0, Tr[0].tex).f('uK', Math.exp(-A._dt / 0.09)));
      Tr.reverse();
      gl.bindFramebuffer(gl.FRAMEBUFFER, Tr[0].fb); gl.viewport(0, 0, Tr[0].w, Tr[0].h);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      pr.pts.use().t('uP', 0, Ps[0].tex).t('uQ', 1, Ps[1].tex).f('uPs', Math.max(1.2, Tr[0].h / 540 * 1.3)).f('uG', 0.11 * RT.k[1] * 262144 / NP);
      gl.bindBuffer(gl.ARRAY_BUFFER, pbuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.LINES, 0, NP * 2);
      gl.disable(gl.BLEND);
    },
    uniforms(p) { p.f('uOk', ok ? 1 : 0); if (ok) p.t('uTr', 1, Tr[0].tex).t('uDye', 2, Dy[0].tex).t('uCurl', 3, C.tex); },
  };
})();
return HOOK;
  }
}));

/* ═════════════════════════════ Сцена 09-smoke-godrays ═════════════════════════════ */
/* 09-smoke-godrays — Дым и лучи света. Сцена для glow-cosmos.js (собрано cosmos/build.py из github.com/RonnyLearn/visualizations).
   Объёмный дым с вихревой адвекцией, плотная завеса с просветами перед источником, настоящие сумеречные лучи из объёмного затенения, рассеяние Хеньи–Гринстейна, монохромная светотень, плёночное зерно, халация, глубина резкости
*/
GlowCosmos.register(Object.assign({"id": "09-smoke-godrays", "n": 9, "name": "Дым и лучи света", "cat": "fluid", "desc": "Сумеречные лучи сквозь просветы в клубах дыма", "about": "Объёмный дым с вихревой адвекцией, плотная завеса с просветами перед источником, настоящие сумеречные лучи из объёмного затенения, рассеяние Хеньи–Гринстейна, монохромная светотень, плёночное зерно, халация, глубина резкости", "pal": ["#ffc890", "#fff0dc", "#e4ecff", "#9fb8ff"]}, {
  cfg: {"scale": 0.55, "taa": 0.15, "dof": {"ap": 0.004, "max": 0.006}, "thr": 0.55, "bloom": 0.16, "decay": 0.86, "exp": 1.0, "grain": 0.035, "vig": 0.5, "fov": 46, "knobs": [["Яркость лучей", 0, 3, 1], ["Плотность дыма", 0, 3, 1], ["Дымка", 0, 3, 1]]},
  glsl: "const vec3 LP=vec3(.3,3.,-11.);           // главный источник за дымом\nfloat walls(vec3 p){                       // скальные стены пропасти\n  float n=fbm(p*vec3(.5,.35,.5))-.5;\n  return min(p.x+4.2+n*2.2+.35*sin(p.y*.8),-p.x+4.4+n*2.4+.3*sin(p.y*.7+1.));\n}\nfloat oct5(vec3 q,int oct){float f=0.,a=.5,w=0.;for(int i=0;i<5;i++){if(i>=oct)break;f+=a*n3(q);w+=a;q=q*2.05+vec3(1.3,4.7,2.1);a*=.5;}return f/w;}\n// дым: плотная завеса с просветами перед источником + поднимающиеся клубы на переднем плане\nfloat smoke(vec3 p,int oct){\n  vec3 q=p*.8;q.y-=uTime*.06;\n  vec3 w=vec3(n3(q*.9+vec3(0.,uTime*.02,0.)),n3(q*.9+5.2),n3(q*.9+9.7))-.5;\n  q+=w*1.5;q.xz+=vec2(sin(q.y*1.3+uTime*.05),cos(q.y*1.1-uTime*.04))*.35;   // вихревой сдвиг\n  float f=oct5(q,oct);\n  float curtain=smoothstep(-6.,-4.8,p.z)*smoothstep(-1.8,-3.,p.z);\n  float plume=smoothstep(-5.,1.,p.y)*smoothstep(3.5,.5,abs(p.z-1.))*smoothstep(3.2,.6,abs(p.x-1.2-.5*sin(p.y*.5)));\n  return (curtain*smoothstep(.31,.43,f)*4.+plume*pow(max(f-.5,0.)*5.,1.4)*1.4)*uK.y;\n}\nfloat gJ;\nfloat lightT(vec3 p){float od=0.,st=.35+.3*gJ;vec3 d=normalize(LP-p);\n  for(int i=0;i<7;i++){p+=d*st;od+=smoke(p,2)*st;st*=1.55;}return exp(-od*2.6);}\nvoid main(){\n  float pa;vec3 rd=camRay(pa),ro=uRo;\n  float jit=fract(h12(gl_FragCoord.xy)+uFrame*.618034);gJ=fract(jit*7.3+.3);\n  vec3 col=vec3(0.);float T=1.,t=.5+jit*.14,dsum=0.,wsum=0.;\n  // яркое пятно источника сквозь дым\n  vec3 L=normalize(LP-ro);\n  float Ls=1.;\n  for(int i=0;i<60;i++){\n    vec3 p=ro+rd*t;\n    float wd=walls(p);\n    if(wd<0.){T*=0.;dsum+=t;wsum+=1.;break;}          // упёрлись в скалу\n    float dt=.1+.018*t;\n    float sm=smoke(p,5),hz=(.022+.014*n3(p*.3))*uK.z*smoothstep(-5.,-2.,p.z);          // дым + разреженная дымка\n    float sig=sm+hz;\n    if(sig>.002){\n      if(mod(float(i),2.)<.5)Ls=lightT(p);             // тень через шаг: вдвое дешевле, шум уходит накоплением\n      vec3 dl=LP-p;float r2=dot(dl,dl);\n      float cs=dot(rd,normalize(dl)),g=.6,ph=(1.-g*g)/pow(1.+g*g-2.*g*cs,1.5)/12.57;\n      float amb=.006*(.4+.6*smoothstep(-4.,3.,p.y));\n      float alb=mix(1.,.3,clamp(sm/(sm+hz),0.,1.));     // дым — угольный, дымка — светлая\n      vec3 S=vec3(1.)*(Ls*ph*42.*uK.x/(1.+.008*r2)+amb)*alb;\n      float a=1.-exp(-sig*dt*2.2);\n      col+=T*a*S;dsum+=T*a*t;wsum+=T*a;\n      T*=1.-a;\n    }\n    t+=dt;if(T<.01||t>22.)break;\n  }\n  // источник: ореол виден только через просветы\n  float sd=acos(clamp(dot(rd,L),-1.,1.));\n  col+=T*(vec3(6.)*exp(-sd*sd/.0008)+vec3(.25)*exp(-sd/.08));\n  // стены: почти чёрный камень с контровой кромкой\n  if(T<.01&&wsum>0.&&dsum>0.){}\n  float depth=wsum>.05?dsum/wsum:25.;\n  gl_FragColor=vec4(col*uEnc,depth/100.);\n}\n",
  hook: function (RT) {
const HOOK = {
  warm: 24,
  camera(t) {
    const x = 0.6 * Math.sin(t * 0.021), y = -0.6 + 0.25 * Math.sin(t * 0.017), z = 10.5 - 0.6 * Math.sin(t * 0.013);
    return { ro: [x, y, z], tgt: [x * 0.4 + 0.3 * Math.sin(t * 0.011), 0.9, 0], roll: 0.03 * Math.sin(t * 0.009), focus: 10 };
  },
};
return HOOK;
  }
}));

/* ═════════════════════════════ Сцена 10-swarm ═════════════════════════════ */
/* 10-swarm — Светящаяся стая. Сцена для glow-cosmos.js (собрано cosmos/build.py из github.com/RonnyLearn/visualizations).
   102 400 агентов Boids на GPU: соседи через 3D-сетку (выравнивание, сплочённость/разделение по градиенту плотности), обход центральной сингулярности, согласованная турбулентность; аддитивные светящиеся следы
*/
GlowCosmos.register(Object.assign({"id": "10-swarm", "n": 10, "name": "Светящаяся стая", "cat": "fluid", "desc": "Сто тысяч агентов складываются в мурмурацию", "about": "102 400 агентов Boids на GPU: соседи через 3D-сетку (выравнивание, сплочённость/разделение по градиенту плотности), обход центральной сингулярности, согласованная турбулентность; аддитивные светящиеся следы", "pal": ["#14fff8", "#6bf2ff", "#c7f3ff", "#38a5ff"]}, {
  cfg: {"scale": 1.0, "thr": 0.5, "bloom": 0.2, "decay": 0.85, "exp": 1.2, "grain": 0.015, "vig": 0.45, "fov": 40, "knobs": [["Яркость", 0, 4, 1], ["Длина следов", 0.2, 4, 1], ["Турбулентность", 0, 3, 1]]},
  glsl: "uniform sampler2D uTr;uniform float uOk;\nvoid main(){\n  vec2 st=gl_FragCoord.xy/uRes,uv=(gl_FragCoord.xy-.5*uRes)/uRes.y;\n  vec3 col=vec3(.0008,.0016,.0028)*(1.-.5*length(uv))*(.7+.6*fbm(vec3(uv*1.2,uTime*.01)));\n  if(uOk>.5)col+=texture2D(uTr,st).rgb;\n  gl_FragColor=vec4(col*uEnc,1.);\n}\n",
  hook: function (RT) {
const HOOK = (() => {
  const G = 32, B = 3.2;                     // сетка соседей и полуразмер объёма
  let ok = false, gl, A, P = [], V = [], Fg = [], Tr = [], pr = {}, pbuf, sbuf, PW = 320, PH = 320, NP = 0, cam;
  const head = 'precision highp float;uniform vec2 uN;uniform float uDt,uTime,uTurb;const float G=' + G + '.,B=' + B + ';\n' +
    // трилинейная выборка поля из атласа срезов (G срезов по горизонтали)
    'uniform sampler2D uF;vec4 fld(vec3 p){vec3 g=clamp((p/B*.5+.5)*G-.5,vec3(.5),vec3(G-1.5));float z0=floor(g.z),fz=g.z-z0;' +
    'vec2 a=vec2(z0*G+g.x+.5,g.y+.5)/vec2(G*G,G),b=a+vec2(G/(G*G),0.);return mix(TEXL(uF,a),TEXL(uF,b),fz);}\n';
  const SH = {
    // скорость: выравнивание, сплочённость/разделение, препятствие, удержание, блуждание
    vel: 'uniform sampler2D uP,uV;void main(){vec2 u=gl_FragCoord.xy/uN;vec3 p=TEXL(uP,u).xyz;vec4 vv=TEXL(uV,u);vec3 v=vv.xyz;' +
      'vec4 f=fld(p);float dn=f.w;vec3 av=f.xyz/max(dn,1e-3);float h=B*2./G;' +
      'vec3 gr=vec3(fld(p+vec3(h,0.,0.)).w-fld(p-vec3(h,0.,0.)).w,fld(p+vec3(0.,h,0.)).w-fld(p-vec3(0.,h,0.)).w,fld(p+vec3(0.,0.,h)).w-fld(p-vec3(0.,0.,h)).w)/(2.*h);' +
      'float dN=dn/18.;vec3 acc=3.2*(av-v)*min(dn,1.)+gr*(3.4-3.6*dN)/18.;' +
      'float r=length(p);acc+=normalize(p)*6.*max(1.25-r,0.)+cross(vec3(.15,1.,.1),p)*.55/(r*r+.6);' +
      'acc-=p*.9*max(r-1.9,0.);' +
      // согласованная в пространстве турбулентность: стая изгибается целиком, а не рассыпается
      'vec3 q=p*.7+vec3(uTime*.05,-uTime*.04,uTime*.03);acc+=.55*uTurb*vec3(sin(q.y*1.7+cos(q.z*1.3)),sin(q.z*1.5+cos(q.x*1.1)),sin(q.x*1.6+cos(q.y*1.4)))+.06*vec3(sin(vv.w*91.+uTime),cos(vv.w*57.+uTime),sin(vv.w*33.-uTime));' +
      'v+=acc*uDt;float sp=length(v);v*=clamp(sp,.55,1.5)/max(sp,1e-4);gl_FragColor=vec4(v,vv.w);}',
    pos: 'uniform sampler2D uP,uV;void main(){vec2 u=gl_FragCoord.xy/uN;vec4 p=TEXL(uP,u);p.xyz+=TEXL(uV,u).xyz*uDt;gl_FragColor=p;}',
    // сглаживание поля: 6 соседей в 3D (внутри атласа)
    blur: 'void main(){vec2 c=floor(gl_FragCoord.xy);float z=floor(c.x/G),x=c.x-z*G,y=c.y;vec4 s=TEXL(uF,(c+.5)/vec2(G*G,G))*2.;' +
      'if(x>0.)s+=TEXL(uF,(c+vec2(-.5,.5))/vec2(G*G,G));if(x<G-1.)s+=TEXL(uF,(c+vec2(1.5,.5))/vec2(G*G,G));' +
      'if(y>0.)s+=TEXL(uF,(c+vec2(.5,-.5))/vec2(G*G,G));if(y<G-1.)s+=TEXL(uF,(c+vec2(.5,1.5))/vec2(G*G,G));' +
      'if(z>0.)s+=TEXL(uF,(c+vec2(.5-G,.5))/vec2(G*G,G));if(z<G-1.)s+=TEXL(uF,(c+vec2(.5+G,.5))/vec2(G*G,G));gl_FragColor=s/8.;}',
    fade: 'uniform sampler2D uS;uniform float uK;void main(){gl_FragColor=TEXL(uS,gl_FragCoord.xy/uN)*uK;}',
  };
  // «сброс» агента в ячейку атласа
  const SVS = 'precision highp float;attribute vec2 a;uniform sampler2D uP,uV;varying vec3 vV;const float G=' + G + '.,B=' + B + ';\n' +
    'void main(){vec2 u=abs(a);vec3 p=texture2D(uP,u).xyz;vV=texture2D(uV,u).xyz;vec3 c=clamp(floor((p/B*.5+.5)*G),vec3(0.),vec3(G-1.));\n' +
    'vec2 px=vec2(c.z*G+c.x+.5,c.y+.5)/vec2(G*G,G);gl_Position=vec4(px*2.-1.,0.,1.);gl_PointSize=1.;}';
  const SFS = 'precision highp float;varying vec3 vV;void main(){gl_FragColor=vec4(vV,1.);}';
  // отрисовка: отрезок вдоль скорости (хвост), свечение
  const PVS = 'precision highp float;attribute vec2 a;uniform sampler2D uP,uV;uniform vec3 uRo,uF,uR,uU;uniform float uTan,uAsp,uG;varying vec3 vC;\n' +
    'void main(){vec2 u=abs(a);vec4 p4=texture2D(uP,u);vec3 v=texture2D(uV,u).xyz;vec3 p=p4.xyz-(a.x<0.?v*.07:vec3(0.));\n' +
    'vec3 q=p-uRo;float z=dot(q,uF);gl_Position=vec4(dot(q,uR)/(z*uTan*2.)/uAsp*2.,dot(q,uU)/(z*uTan*2.)*2.,0.,1.);\n' +
    'float k=fract(p4.w*17.3);vec3 c=mix(vec3(.1,.95,.8),vec3(.2,.45,1.),smoothstep(.3,.9,k));c=mix(c,vec3(.75,.5,1.),step(.93,k));\n' +
    'vC=c*uG*(.45+.9*fract(p4.w*31.7))*exp(-(z-8.)*.3);}';
  const PFS = 'precision highp float;varying vec3 vC;void main(){gl_FragColor=vec4(vC,1.);}';
  function tgt(w, h, f32, data, lin) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, f32 ? gl.RGBA32F : gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, data || null);
    const flt = f32 && !lin ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, flt); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, flt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('fbo');
    if (!data) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    return { tex: t, fb, w, h };
  }
  const run = (name, out, setup) => { const p = pr[name].use().f('uN', out.w, out.h).f('uDt', A._dt).f('uTime', A._t); setup(p); A.draw(out); };
  const attr = (buf) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); };
  return {
    warm: 200,
    camera(t) {
      const a = t * 0.035 + 0.3, e = 0.25 + 0.2 * Math.sin(t * 0.03), D = 8;
      return (cam = { ro: [D * Math.cos(e) * Math.sin(a), D * Math.sin(e), D * Math.cos(e) * Math.cos(a)], tgt: [0, 0, 0] });
    },
    init(api) {
      A = api; gl = api.gl;
      if (!api.W2 || api.fmt.enc !== 1) return;
      try {
        gl.getExtension('EXT_float_blend');
        Object.keys(SH).forEach((k) => (pr[k] = api.prog(head + SH[k])));
        pr.spl = api.progVS(SVS, SFS); pr.pts = api.progVS(PVS, PFS);
        if (api.q.has('np')) PW = PH = +api.q.get('np');
        NP = PW * PH;
        const p = new Float32Array(NP * 4), v = new Float32Array(NP * 4), uvs = new Float32Array(NP * 4), su = new Float32Array(NP * 2);
        for (let i = 0; i < NP; i++) {
          const th = Math.random() * 6.283, r = 1.6 + Math.random() * 0.8, y = (Math.random() - 0.5) * 1.2;
          p.set([Math.cos(th) * r, y, Math.sin(th) * r, 0], i * 4); p[i * 4 + 3] = Math.random();
          v.set([-Math.sin(th), 0, Math.cos(th), p[i * 4 + 3]], i * 4);
          const u = ((i % PW) + 0.5) / PW, w = (Math.floor(i / PW) + 0.5) / PH; uvs.set([-u, w, u, w], i * 4); su.set([u, w], i * 2);
        }
        P = [tgt(PW, PH, true, p), tgt(PW, PH, true)]; V = [tgt(PW, PH, true, v), tgt(PW, PH, true)];
        Fg = [tgt(G * G, G, false, null, true), tgt(G * G, G, false, null, true)];
        pbuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, pbuf); gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);
        sbuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, sbuf); gl.bufferData(gl.ARRAY_BUFFER, su, gl.STATIC_DRAW);
        ok = true;
      } catch (e) { console.warn('стая недоступна:', e.message); }
    },
    resize(api, w, h) { if (!ok) return; Tr.forEach((t) => { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }); Tr = [tgt(w, h), tgt(w, h)]; },
    before(api, t, dt) {
      if (!ok) return;
      A._dt = Math.min(dt, 1 / 30); A._t = t;
      // 1) сброс агентов в сетку (аддитивно), 2) сглаживание
      gl.bindFramebuffer(gl.FRAMEBUFFER, Fg[0].fb); gl.viewport(0, 0, G * G, G); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      pr.spl.use().t('uP', 0, P[0].tex).t('uV', 1, V[0].tex); attr(sbuf); gl.drawArrays(gl.POINTS, 0, NP);
      gl.disable(gl.BLEND);
      run('blur', Fg[1], (p) => p.t('uF', 0, Fg[0].tex)); Fg.reverse();
      // 3) скорости и позиции
      run('vel', V[1], (p) => p.f('uTurb', RT.k[2]).t('uP', 0, P[0].tex).t('uV', 1, V[0].tex).t('uF', 2, Fg[0].tex)); V.reverse();
      run('pos', P[1], (p) => p.t('uP', 0, P[0].tex).t('uV', 1, V[0].tex)); P.reverse();
      // 4) следы
      run('fade', Tr[1], (p) => p.t('uS', 0, Tr[0].tex).f('uK', Math.exp(-A._dt / (0.12 * RT.k[1])))); Tr.reverse();
      const ro = cam.ro, f0 = ro.map((x) => -x), fl = Math.hypot(...f0), f = f0.map((x) => x / fl);
      let r = [-f[2], 0, f[0]]; const rl = Math.hypot(...r); r = r.map((x) => x / rl);
      const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
      gl.bindFramebuffer(gl.FRAMEBUFFER, Tr[0].fb); gl.viewport(0, 0, Tr[0].w, Tr[0].h);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      pr.pts.use().t('uP', 0, P[0].tex).t('uV', 1, V[0].tex).f('uRo', ...ro).f('uF', ...f).f('uR', ...r).f('uU', ...u)
        .f('uTan', Math.tan(40 * Math.PI / 360)).f('uAsp', Tr[0].w / Tr[0].h).f('uG', 0.022 * RT.k[0] * 102400 / NP * (Tr[0].h / 900));
      attr(pbuf); gl.drawArrays(gl.LINES, 0, NP * 2);
      gl.disable(gl.BLEND);
    },
    uniforms(p) { p.f('uOk', ok ? 1 : 0); if (ok) p.t('uTr', 1, Tr[0].tex); },
  };
})();
return HOOK;
  }
}));

/* ═════════════════════════════ Сцена 19-grav-waves ═════════════════════════════ */
/* 19-grav-waves — Гравитационные волны. Сцена для glow-cosmos.js (собрано cosmos/build.py из github.com/RonnyLearn/visualizations).
   Тонкая бесконечная сетка пространства-времени, деформированная поляризациями h₊ и h× с квадрупольной спиралью от невидимой двойной системы (амплитуда ∝ 1/r, запаздывание r/c), потенциальная воронка, платиновые линии ~1px с голубым сдвигом гребней, звёзды за полупрозрачной тканью сдвигаются в такт волне
*/
GlowCosmos.register(Object.assign({"id": "19-grav-waves", "n": 19, "name": "Гравитационные волны", "cat": "quant", "desc": "Рябь пространства-времени от невидимой двойной системы", "about": "Тонкая бесконечная сетка пространства-времени, деформированная поляризациями h₊ и h× с квадрупольной спиралью от невидимой двойной системы (амплитуда ∝ 1/r, запаздывание r/c), потенциальная воронка, платиновые линии ~1px с голубым сдвигом гребней, звёзды за полупрозрачной тканью сдвигаются в такт волне", "pal": ["#7eb8ff", "#aec8ff", "#c7d3ff", "#9592ff"]}, {
  cfg: {"scale": 1.0, "taa": 0.35, "thr": 0.7, "bloom": 0.14, "decay": 0.82, "exp": 1.1, "grain": 0.016, "vig": 0.45, "fov": 42, "knobs": [["Амплитуда волн", 0, 3, 1], ["Частота орбиты", 0.2, 3, 1], ["Яркость сетки", 0, 3, 1]]},
  glsl: "const float CW=2.6;\n#define OM (1.1*uK.y)                              // орбитальная частота двойной, скорость волны\n// поле: (hplus, hcross) в точке плоскости с запаздыванием\nvec2 strain(vec2 x){\n  float r=length(x),ph=atan(x.y,x.x);\n  float tr=uTime-r/CW;\n  float A=.9*uK.x/(r+1.6)*smoothstep(.3,1.5,r);\n  float arg=2.*(OM*tr-ph);                                // квадрупольная спираль\n  return A*vec2(cos(arg),sin(arg));\n}\nvec2 disp(vec2 x){vec2 h=strain(x);return .5*vec2(h.x*x.x+h.y*x.y,-h.x*x.y+h.y*x.x)*.35;}\nfloat height(vec2 x){float r=length(x);vec2 h=strain(x);return -1.1/(1.+r*r*.25)+.55*h.x;}\nfloat gridLine(vec2 g,float k){vec2 q=g*k;vec2 w=fwidth(q)+1e-5;vec2 f=abs(fract(q-.5)-.5)/w*1.7;return max(0.,1.-min(f.x,f.y))*smoothstep(.45,.15,max(w.x,w.y));}\nvoid main(){\n  float pa;vec3 rd=camRay(pa),ro=uRo;\n  vec3 col=vec3(.012,.014,.017);\n  // фон: звёзды и пыль, сдвинутые волной (по точке пересечения с плоскостью)\n  vec2 sh=vec2(0.);\n  float t=-(ro.y+.3)/rd.y;\n  if(rd.y<0.){\n    // пересечение с деформированной плоскостью: две итерации по высоте\n    for(int i=0;i<3;i++){vec3 p=ro+rd*t;t=(height(p.xz)-ro.y)/rd.y;}\n    vec3 p=ro+rd*t;vec2 x=p.xz;\n    vec2 g=x-disp(x);                                     // координаты сетки до деформации\n    vec2 h=strain(x);\n    float fog=exp(-t*.035);\n    float l1=gridLine(g*1.25,1.),l2=gridLine(g*1.25,5.)*.1*fog;\n    // освещение рельефа\n    vec2 e=vec2(.05,0.);vec3 n=normalize(vec3(height(x-e.xy)-height(x+e.xy),2.*e.x,height(x-e.yx)-height(x+e.yx)));\n    float lit=.55+.45*dot(n,normalize(vec3(.3,1.,.4)));\n    vec3 lc=mix(vec3(.72,.75,.8),vec3(.55,.75,1.),smoothstep(.02,.12,h.x));   // гребни — голубее\n    // полупрозрачная «ткань»: сквозь неё видны звёзды и пыль, сдвинутые волной\n    vec3 bd=normalize(reflect(rd,vec3(0.,1.,0.))*vec3(1.,-1.,1.)+vec3(disp(x).x,0.,disp(x).y)*.25);\n    vec3 back=stars(bd,pa,.45)+vec3(.02,.022,.028)*pow(fbm(bd*3.+vec3(disp(x)*2.,0.)),3.);\n    vec3 surf=vec3(.014,.016,.02)*lit+back*.8;\n    col=mix(vec3(.02,.023,.028),surf+lc*(l1*.75+l2)*uK.z*lit*(1.+3.*max(h.x,0.)),fog);\n  }else{\n    vec3 d=rd;\n    col+=stars(d,pa,.6)+vec3(.02,.022,.028)*pow(fbm(d*3.),3.);\n  }\n  gl_FragColor=vec4(col*uEnc,1.);\n}\n",
  hook: function (RT) {
const HOOK = {
  camera(t) {
    const a = t * 0.02 + 0.5, e = 0.42 + 0.05 * Math.sin(t * 0.03), D = 14;
    return { ro: [D * Math.cos(e) * Math.sin(a), D * Math.sin(e), D * Math.cos(e) * Math.cos(a)], tgt: [0, 0.6, 0] };
  },
};
return HOOK;
  }
}));

/* ═════════════════════════════ Сцена 20-quantum-foam ═════════════════════════════ */
/* 20-quantum-foam — Квантовая пена. Сцена для glow-cosmos.js (собрано cosmos/build.py из github.com/RonnyLearn/visualizations).
   Пена из минимальных плёнок на 4D-Вороном: пузыри рождаются, сливаются и перестраиваются; трассировка по расстоянию до стенки с точными нормалями, тонкоплёночная интерференция, перламутровый Френель, редкие вспышки туннелирования, обсидиановый фон, глубина резкости, квантовое зерно
*/
GlowCosmos.register(Object.assign({"id": "20-quantum-foam", "n": 20, "name": "Квантовая пена", "cat": "quant", "desc": "Пузыри пространства-времени рождаются и сливаются", "about": "Пена из минимальных плёнок на 4D-Вороном: пузыри рождаются, сливаются и перестраиваются; трассировка по расстоянию до стенки с точными нормалями, тонкоплёночная интерференция, перламутровый Френель, редкие вспышки туннелирования, обсидиановый фон, глубина резкости, квантовое зерно", "pal": ["#19a8ff", "#80cfff", "#fff18c", "#ffe41f"]}, {
  cfg: {"scale": 0.6, "taa": 0.3, "dof": {"ap": 0.005, "max": 0.011}, "thr": 0.8, "bloom": 0.18, "decay": 0.84, "exp": 1.0, "grain": 0.035, "vig": 0.45, "fov": 50, "knobs": [["Радужность плёнок", 0, 3, 1], ["Скорость кипения", 0, 4, 1], ["Вспышки туннелирования", 0, 5, 1]]},
  glsl: "// Вороной с центрами, дрейфующими во времени (4D): возвращает (F1, F2, id пары)\nvec3 gC1,gC2;\nvec3 foam(vec3 p){\n  vec3 i=floor(p),f=fract(p);float d1=9.,d2=9.,id1=0.,id2=0.;vec3 c1=vec3(0.),c2=vec3(0.);\n  for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){\n    vec3 c=vec3(x,y,z);vec4 h=h43(i+c);\n    vec3 o=.5+.42*sin(uTime*uK.y*(.25+.35*h.w)+6.2831*h.xyz);     // рождение/слияние пузырей\n    float d=length(c+o-f);\n    if(d<d1){d2=d1;id2=id1;c2=c1;d1=d;id1=h.w;c1=c+o;}else if(d<d2){d2=d;id2=h.w;c2=c+o;}\n  }\n  gC1=c1;gC2=c2;\n  return vec3(d1,d2,id1+id2);\n}\nvoid main(){\n  vec2 jit=vec2(h12(vec2(uFrame,1.)),h12(vec2(uFrame,7.)))-.5;\n  vec2 uv=(gl_FragCoord.xy+jit-.5*uRes)/uRes.y;\n  vec3 rd=normalize(uF+(uv.x*uR+uv.y*uU)*uTan*2.),ro=uRo;\n  vec3 col=vec3(.004,.004,.006)*(1.-.4*length(uv));\n  float T=1.,dsum=0.,wsum=0.;\n  const float SC=.9;\n  float t=.12,layers=0.,inside=0.;\n  // трассировка по расстоянию до ближайшей стенки: для Вороного это (F2-F1)/2\n  for(int i=0;i<140;i++){\n    vec3 p=ro+rd*t,q=p*SC;vec3 fm=foam(q);\n    float gap=fm.y-fm.x,d=gap*.5/SC;\n    float eps=.0012*t+.0004;\n    if(inside>.5){if(d>eps*6.)inside=0.;t+=max(d,eps*2.);continue;}   // выходим из только что пройденной плёнки\n    if(d<eps){\n      // попали в плёнку: нормаль по градиенту gap\n      vec3 n=normalize(gC2-gC1);                          // точная нормаль стенки Вороного\n      float ct=abs(dot(n,rd));\n      float th=120.+300.*n3(q*.7+vec3(0.,uTime*.08,0.));  // толщина плёнки течёт\n      float ctt=sqrt(max(0.,1.-(1.-ct*ct)/1.77));\n      vec3 irid=.5+.5*cos(TAU*2.*1.33*th*ctt/vec3(650.,530.,440.));\n      float F=.04+.96*pow(1.-ct,5.);\n      vec3 pearl=vec3(.9,.92,1.)*pow(1.-ct,4.)*.35;       // перламутровый край на скользящих углах\n      float flash=pow(max(0.,sin(uTime*1.7+fm.z*40.)),200.)*smoothstep(.6,.72,n3(q*9.+uTime*2.))*pow(1.-ct,2.);   // «туннелирование»\n      // отражённое окружение: мягкие светлые пятна\n      vec3 r=reflect(rd,n*sign(-dot(n,rd)));\n      float envl=.06+2.5*pow(max(dot(r,normalize(vec3(.4,.8,.3))),0.),40.)+1.2*pow(max(dot(r,normalize(vec3(-.7,.1,-.5))),0.),60.);\n      vec3 ir=clamp(mix(vec3(dot(irid,vec3(.33))),irid,1.6),0.,1.);\n      vec3 c=ir*F*envl*1.2*uK.x+ir*.003+pearl*ir*.7+vec3(.7,.85,1.)*flash*.8*uK.z;\n      float fog=exp(-t*.45)*smoothstep(.25,.7,t);\n      col+=T*c*fog;\n      float a=.02+.5*F;dsum+=T*a*t;wsum+=T*a;\n      T*=1.-a*.6;layers+=1.;\n      inside=1.;t+=eps*3.;\n      if(layers>7.||T<.03)break;\n      continue;\n    }\n    t+=max(d*.9,.002);\n    if(t>9.)break;\n  }\n  float depth=wsum>.02?dsum/wsum:20.;\n  gl_FragColor=vec4(col*uEnc,depth/100.);\n}\n",
  hook: function (RT) {
const HOOK = {
  camera(t) {
    const s = t * 0.03;
    const ro = [Math.sin(s * 0.7) * 0.8, 0.4 * Math.sin(s * 0.9), -s * 1.2];
    return { ro, tgt: [ro[0] + 0.3 * Math.sin(s * 1.3), ro[1] + 0.2 * Math.cos(s * 1.1), ro[2] - 1], roll: 0.2 * Math.sin(s), focus: 1.6 };
  },
};
return HOOK;
  }
}));

/* ═════════════════════════════ Сцена 21-stellar-nursery ═════════════════════════════ */
/* 21-stellar-nursery — Звёздная колыбель. Сцена для glow-cosmos.js (собрано cosmos/build.py из github.com/RonnyLearn/visualizations).
   Столпы творения: SDF-колонны с головами, изъеденные доменно-искажённым шумом; чёрные непрозрачные тела, контровой свет скопления зажигает бирюзовые и золотые кромки ионизации; пульсирующие звёзды внутри, объёмные тени, пылинки в боке
*/
GlowCosmos.register(Object.assign({"id": "21-stellar-nursery", "n": 21, "name": "Звёздная колыбель", "cat": "astro", "desc": "Тёмные столпы пыли с горящими кромками ионизации", "about": "Столпы творения: SDF-колонны с головами, изъеденные доменно-искажённым шумом; чёрные непрозрачные тела, контровой свет скопления зажигает бирюзовые и золотые кромки ионизации; пульсирующие звёзды внутри, объёмные тени, пылинки в боке", "pal": ["#ffbb1e", "#ffd982", "#8cffed", "#1fffdc"]}, {
  cfg: {"scale": 0.55, "taa": 0.3, "dof": {"ap": 0.006, "max": 0.014}, "thr": 0.7, "bloom": 0.16, "decay": 0.84, "exp": 1.25, "grain": 0.03, "vig": 0.38, "fov": 42, "knobs": [["Кромки ионизации", 0, 3, 1], ["Молодые звёзды", 0, 4, 1], ["Плотность пыли", 0.2, 3, 1]]},
  glsl: "uniform vec4 uStar[3];\nconst vec3 LD=normalize(vec3(.25,.55,-.8));            // ионизирующее скопление сверху-сзади: контровой свет\nfloat cone(vec3 p,vec3 a,vec3 b,float r0,float r1){vec3 pa=p-a,ba=b-a;float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.);return length(pa-ba*h)-mix(r0,r1,h);}\nfloat shape(vec3 p){\n  p.x+=.5*sin(p.y*.3+.4);\n  float s=cone(p,vec3(-2.6,-9.,.3),vec3(-2.2,3.6,.1),1.9,.95);\n  s=min(s,length(p-vec3(-2.2,4.,.2))-1.25);              // «голова» главного столпа\n  s=min(s,cone(p,vec3(1.5,-9.,-.8),vec3(1.6,1.2,-.6),1.5,.7));\n  s=min(s,length(p-vec3(1.6,1.6,-.6))-.95);\n  s=min(s,cone(p,vec3(4.6,-9.,.8),vec3(4.4,-.6,.9),1.1,.55));\n  s=min(s,length(p-vec3(4.4,-.2,.9))-.7);\n  return min(s,p.y+7.+.8*sin(p.x*.5));\n}\nfloat erode(vec3 p,int oct){\n  vec3 w=vec3(n3(p*.4),n3(p*.4+7.1),n3(p*.4+13.7))*2.-1.;\n  vec3 q=p*1.1+w*1.2;float f=0.,a=.5,ws=0.;\n  for(int i=0;i<6;i++){if(i>=oct)break;f+=a*n3(q);ws+=a;q=q*2.1+vec3(1.7,9.2,3.1);a*=.5;}\n  return f/ws;\n}\nfloat dens(vec3 p,int oct){float s=shape(p);if(s>1.4)return 0.;return smoothstep(.3,-.3,s+(erode(p,oct)-.5)*2.2);}\nfloat gJ;\nfloat lightT(vec3 p){float od=0.,st=.18+.15*gJ;for(int i=0;i<5;i++){p+=LD*st;od+=dens(p,2)*st;st*=1.8;}return exp(-od*9.);}\nvoid main(){\n  float pa;vec3 rd=camRay(pa),ro=uRo;\n  float jit=fract(h12(gl_FragCoord.xy)+uFrame*.618034);gJ=fract(jit*7.3+.3);\n  // фон: тёмно-бирюзовая дымка туманности и звёзды\n  vec3 bg=vec3(.002,.005,.006)+vec3(.01,.045,.04)*pow(fbm(rd*2.3+3.),3.)+vec3(.04,.022,.006)*pow(fbm(rd*3.1),5.);\n  bg+=stars(rd,pa,.6);\n  vec3 col=vec3(0.);float T=1.,dsum=0.,wsum=0.,t=4.+jit*.12;\n  for(int i=0;i<90;i++){\n    vec3 p=ro+rd*t;float s=shape(p);\n    float dt=.1+.006*t;\n    if(s>1.5){t+=max(dt,s-1.3);if(t>30.)break;continue;}\n    float d=dens(p,5);\n    if(d>.003){\n      float L=lightT(p);\n      // кромка ионизации: свет, едва пробившийся в поверхностный слой\n      float rim=L*d*(1.-d)*4.*smoothstep(.02,.15,d);       // только тонкий переходный слой у поверхности\n      vec3 ion=mix(vec3(1.,.7,.28),vec3(.15,.94,.78),smoothstep(.35,.65,n3(p*.45+3.)+.12*(p.y-1.)));\n      vec3 e=ion*rim*2.4*uK.x+vec3(.022,.007,.005)*d*(.15+.85*L);   // бордово-коричневая пыль\n      for(int k=0;k<3;k++){vec4 C=uStar[k];float r=length(p-C.xyz);e+=vec3(1.,.62,.32)*C.w*uK.y*exp(-r*2.6)/(r*r+.04)*.35*smoothstep(.2,.7,erode(p*2.,2));}\n      float sig=d*9.*uK.z;float a=1.-exp(-sig*dt);\n      col+=T*a*e/max(d*9.,1e-3)*d*1.2;dsum+=T*a*t;wsum+=T*a;\n      T*=1.-a;\n    }\n    t+=dt;if(T<.01||t>30.)break;\n  }\n  col+=T*bg;\n  // пылинки переднего плана в боке\n  for(int k=0;k<3;k++){vec2 g=gl_FragCoord.xy/uRes.y*(4.+float(k)*3.);vec2 c=floor(g);vec4 h=h43(vec3(c,float(k)));\n    vec2 o=g-c-.5-(h.xy-.5)*.6;float m=step(.93,h.z);col+=vec3(1.,.8,.55)*m*exp(-dot(o,o)*30.)*.012*(1.+h.w);}\n  float depth=wsum>.05?dsum/wsum:60.;\n  gl_FragColor=vec4(col*uEnc,depth/100.);\n}\n",
  hook: function (RT) {
const HOOK = {
  camera(t) {
    const x = 0.8 * Math.sin(t * 0.017), y = 0.3 + 0.2 * Math.sin(t * 0.013), z = 15 - 0.8 * Math.sin(t * 0.011);
    return { ro: [x, y, z], tgt: [0.2 * Math.sin(t * 0.01), 0.6, 0], focus: 14.5 };
  },
  uniforms(p, api, t) {
    const C = [[-2.2, 3.9, 0.2, 0], [1.6, 1.6, -0.6, 2.1], [4.4, -0.2, 0.9, 4.2]], u = [];
    C.forEach(([x, y, z, ph]) => u.push(x, y, z, 0.6 + 0.4 * Math.sin(t * 0.45 + ph)));
    p.v4('uStar', u);
  },
};
return HOOK;
  }
}));

/* ═════════════════════════════ Сцена 23-helium-caustics ═════════════════════════════ */
/* 23-helium-caustics — Каустика жидкого гелия. Сцена для glow-cosmos.js (собрано cosmos/build.py из github.com/RonnyLearn/visualizations).
   Поверхность — волновая функция с парами квантованных вихрей (фаза набегает на 2π); каустика на тёмном дне через якобиан отклонения лучей 1/|det(I+D·∇∇h)|; тонкие золотисто-бирюзовые нити, микродисперсия по каналам, градиент дна от синего к графиту
*/
GlowCosmos.register(Object.assign({"id": "23-helium-caustics", "n": 23, "name": "Каустика жидкого гелия", "cat": "fluid", "desc": "Свет на дне под плёнкой с квантованными вихрями", "about": "Поверхность — волновая функция с парами квантованных вихрей (фаза набегает на 2π); каустика на тёмном дне через якобиан отклонения лучей 1/|det(I+D·∇∇h)|; тонкие золотисто-бирюзовые нити, микродисперсия по каналам, градиент дна от синего к графиту", "pal": ["#43b6ff", "#96d6ff", "#ffe3b0", "#ffc865"]}, {
  cfg: {"scale": 0.85, "taa": 0.35, "thr": 0.9, "bloom": 0.14, "decay": 0.82, "exp": 1.1, "grain": 0.015, "vig": 0.45, "knobs": [["Глубина (фокус каустики)", 0.3, 2.5, 1], ["Яркость нитей", 0, 3, 1], ["Скорость волн", 0, 3, 1]]},
  glsl: "const int NV=8;\nvec2 cmul(vec2 a,vec2 b){return vec2(a.x*b.x-a.y*b.y,a.x*b.y+a.y*b.x);}\n// волновая функция поверхности\nfloat hgt(vec2 x){\n  vec2 ph=vec2(1.,0.);\n  for(int k=0;k<NV;k++){\n    float fk=float(k);vec4 h=h43(vec3(fk,3.,7.));\n    // пары вихрь/антивихрь кружат друг вокруг друга и медленно дрейфуют\n    vec2 c=vec2(sin(uTime*.05*(.5+h.x)+fk*2.1),cos(uTime*.043*(.5+h.y)+fk*1.3))*vec2(1.5,.95);\n    float a=uTime*(.25+.2*h.z)*(mod(fk,2.)<.5?1.:-1.);\n    vec2 v=c+.22*vec2(cos(a),sin(a))*(mod(fk,2.)<.5?1.:-1.);\n    vec2 d=x-v;float r=length(d)+1e-4;vec2 u=d/r;\n    if(mod(fk,2.)>.5)u.y=-u.y;                           // антивихрь: заряд −1\n    ph=cmul(ph,mix(vec2(1.,0.),u,smoothstep(0.,.08,r))); // ядро вихря ~ длина когерентности\n  }\n  float s=0.;\n  for(int j=0;j<5;j++){float fj=float(j);float an=fj*1.257+.3;vec2 kd=vec2(cos(an),sin(an))*(6.+fj*1.3);\n    vec2 w=vec2(cos(dot(kd,x)-uTime*uK.z*(.6+.1*fj)),sin(dot(kd,x)-uTime*(.6+.1*fj)));\n    s+=cmul(w,ph).x*(1./(1.+fj*.35));}\n  return s*.012;\n}\nvoid main(){\n  vec2 jit=vec2(h12(vec2(uFrame,1.)),h12(vec2(uFrame,7.)))-.5;\n  vec2 x=(gl_FragCoord.xy+jit-.5*uRes)/uRes.y*1.6;\n  float e=.6/uRes.y*1.6+.002;\n  // гессиан высоты конечными разностями\n  float h0=hgt(x),hx1=hgt(x+vec2(e,0.)),hx0=hgt(x-vec2(e,0.)),hy1=hgt(x+vec2(0.,e)),hy0=hgt(x-vec2(0.,e));\n  float hxy=(hgt(x+vec2(e,e))-hgt(x+vec2(e,-e))-hgt(x+vec2(-e,e))+hgt(x+vec2(-e,-e)))/(4.*e*e);\n  float hxx=(hx1-2.*h0+hx0)/(e*e),hyy=(hy1-2.*h0+hy0)/(e*e);\n  vec3 D=vec3(.96,1.,1.05)*2.8*uK.x;                        // глубина/преломление по каналам (микродисперсия)\n  vec3 I;\n  for(int c=0;c<3;c++){float d=c==0?D.x:c==1?D.y:D.z;\n    float det=(1.+d*hxx)*(1.+d*hyy)-d*d*hxy*hxy;\n    float v=1./max(abs(det),.02);v=min(v,50.);\n    if(c==0)I.x=v;else if(c==1)I.y=v;else I.z=v;}\n  // дно: тёмно-синий -> графит, поглощение к краям\n  vec2 uv=(gl_FragCoord.xy-.5*uRes)/uRes.y;\n  vec3 bed=mix(vec3(.004,.008,.02),vec3(.012,.012,.014),smoothstep(-.6,.6,uv.y+.3*uv.x));\n  bed*=.7+.5*fbm(vec3(x*3.,1.));\n  vec3 light=vec3(1.,.82,.5)*mix(.85,1.,0.)+vec3(0.);\n  vec3 tint=mix(vec3(1.,.78,.4),vec3(.35,.95,1.),smoothstep(-.8,.8,fbm(vec3(x*.6,uTime*.02))*2.-1.+uv.y));\n  vec3 col=bed*(.6+.4*min(I,2.))+tint*pow(max(I-1.2,vec3(0.)),vec3(1.25))*.022*uK.y*exp(-dot(uv,uv)*.6);\n  // блики самой поверхности\n  vec2 g=vec2(hx1-hx0,hy1-hy0)/(2.*e);\n  col+=vec3(.6,.75,1.)*pow(max(0.,1.-length(g-vec2(.15,.25))*6.),8.)*.04;\n  gl_FragColor=vec4(col*uEnc,1.);\n}\n",
  hook: null
}));

/* ═════════════════════════════ Сцена 24-core-collapse ═════════════════════════════ */
/* 24-core-collapse — Рождение сингулярности. Сцена для glow-cosmos.js (собрано cosmos/build.py из github.com/RonnyLearn/visualizations).
   Бесконечный бесшовный поток рваных оболочек плазмы, падающих к горизонту (равномерно по ln r); гравитационное красное смещение и замедление времени — от бело-голубого к малиновому и бурому; закрутка пространства в спирали, линзированные звёзды, абсолютно чёрный горизонт
*/
GlowCosmos.register(Object.assign({"id": "24-core-collapse", "n": 24, "name": "Рождение сингулярности", "cat": "astro", "desc": "Оболочки плазмы падают за растущий горизонт", "about": "Бесконечный бесшовный поток рваных оболочек плазмы, падающих к горизонту (равномерно по ln r); гравитационное красное смещение и замедление времени — от бело-голубого к малиновому и бурому; закрутка пространства в спирали, линзированные звёзды, абсолютно чёрный горизонт", "pal": ["#ff7772", "#ffb4a6", "#ffd7c7", "#ffc587"]}, {
  cfg: {"scale": 0.8, "taa": 0.35, "thr": 0.8, "bloom": 0.2, "decay": 0.85, "exp": 1.15, "grain": 0.018, "vig": 0.45, "fov": 50, "knobs": [["Скорость падения", 0, 3, 1], ["Закрутка", 0, 3, 1], ["Размер горизонта", 0.3, 2.5, 1]]},
  glsl: "void main(){\n  vec2 jit=vec2(h12(vec2(uFrame,1.)),h12(vec2(uFrame,7.)))-.5;\n  vec2 uv=(gl_FragCoord.xy+jit-.5*uRes)/uRes.y;\n  float px=1./uRes.y;\n  float rh=.075*uK.z;                                          // горизонт событий\n  float r=length(uv),phi=atan(uv.y,uv.x);\n  float g=sqrt(max(1.-rh/r,0.));                          // гравитационное красное смещение\n  // закрутка пространства: угол растёт к центру\n  float tw=2.6*uK.y*pow(rh/max(r,rh),1.)*6.;\n  float ph=phi+tw+uTime*.05;\n  // оболочки: равномерны по ln r, бегут внутрь; у горизонта замедляются (замедление времени)\n  float lr=log(r);\n  float s=lr*3.2+uTime*.55*uK.x*(.35+.65*g);\n  float turb=fbm(vec3(cos(ph)*2.,sin(ph)*2.,lr*3.-uTime*.2))-.5;\n  float k=fract(s+turb*.9);\n  float shell=pow(smoothstep(0.,.18,k)*smoothstep(1.,.45,k),2.);\n  float fil=pow(1.-abs(2.*n3(vec3(cos(ph)*5.,sin(ph)*5.,lr*9.+uTime*.3))-1.),5.);\n  float patchy=smoothstep(.4,.75,fbm(vec3(cos(ph)*2.5,sin(ph)*2.5,floor(s)*1.7+lr)));   // оболочки рваные\n  float ring=shell*(.25+1.1*fil)*patchy;\n  // температура по g: бело-голубой -> белый -> малиновый -> бурый\n  float gc=sqrt(max(1.-rh*3.5/r,0.));                    // шкала цвета: красное смещение + остывание при падении\n  vec3 hot=vec3(.8,.88,1.),c=mix(vec3(.2,.06,.02),vec3(.9,.07,.12),smoothstep(.05,.4,gc));\n  c=mix(c,vec3(1.,.8,.62),smoothstep(.4,.7,gc));c=mix(c,hot,smoothstep(.7,.92,gc));\n  float I=ring*pow(g,2.)*2.4*exp(-r*2.)*(.6+.8*gc);                 // яркость падает вместе с g³ и с радиусом\n  vec3 col=c*I;\n  col+=vec3(1.,.5,.35)*exp(-pow((r-rh*1.5)/(rh*.25),2.))*.25*(.5+fbm(vec3(cos(ph)*6.,sin(ph)*6.,uTime*.4)));  // фотонная сфера\n  // фон: звёзды, отклонённые линзой и закрученные\n  float a=rh*1.2/max(r,rh),rot=tw*.6;\n  vec2 d=uv*(1.+a*a*3.);d=mat2(cos(rot),sin(rot),-sin(rot),cos(rot))*d;\n  vec3 sd=normalize(vec3(d,-1.2));\n  vec3 bg=stars(sd,px*(1.+a*4.),.7)+vec3(.004,.004,.008)*fbm(sd*3.);\n  col+=bg*smoothstep(rh,rh*1.6,r);\n  col*=smoothstep(rh*.95,rh*1.08,r);                       // горизонт — абсолютно чёрный\n  gl_FragColor=vec4(col*uEnc,1.);\n}\n",
  hook: null
}));

/* ═════════════════════════════ Сцена 32-qcd-vacuum ═════════════════════════════ */
/* 32-qcd-vacuum — Вакуум КХД. Сцена для glow-cosmos.js (собрано cosmos/build.py из github.com/RonnyLearn/visualizations).
   Изоповерхности плотности топологического заряда на 4D-шуме: узлы и трубки инстантонов (маджента) и антиинстантонов (ультрафиолет) непрерывно рождаются и аннигилируют; перламутровые плёнки с тонкоплёночной дисперсией, светящиеся трубки внутри, янтарные акценты, обсидиановый фон
*/
GlowCosmos.register(Object.assign({"id": "32-qcd-vacuum", "n": 32, "name": "Вакуум КХД", "cat": "quant", "desc": "Узлы топологического заряда в вакууме КХД", "about": "Изоповерхности плотности топологического заряда на 4D-шуме: узлы и трубки инстантонов (маджента) и антиинстантонов (ультрафиолет) непрерывно рождаются и аннигилируют; перламутровые плёнки с тонкоплёночной дисперсией, светящиеся трубки внутри, янтарные акценты, обсидиановый фон", "pal": ["#8d33ff", "#c77fff", "#edc7ff", "#f152ff"]}, {
  cfg: {"scale": 0.6, "taa": 0.3, "dof": {"ap": 0.005, "max": 0.012}, "thr": 0.75, "bloom": 0.2, "decay": 0.85, "exp": 1.15, "ca": 0.003, "grain": 0.024, "vig": 0.45, "fov": 46, "knobs": [["Скорость кипения", 0, 4, 1], ["Порог узлов", 0.5, 1.6, 1], ["Внутренние трубки", 0, 4, 1], ["Перламутр", 0, 3, 1]]},
  glsl: "// 4D-шум: смешение двух 3D-срезов, сдвинутых вдоль «четвёртой оси» (время)\nfloat n4(vec3 p,float w){float i=floor(w),f=fract(w);f=f*f*(3.-2.*f);\n  return mix(n3(p+vec3(i*17.3,i*5.1,i*11.7)),n3(p+vec3((i+1.)*17.3,(i+1.)*5.1,(i+1.)*11.7)),f);}\nfloat q4(vec3 p){   // плотность заряда: знак — тип инстантона\n  float w=uTime*.12*uK.x;\n  float s=0.,a=.55;vec3 x=p*.85;\n  for(int i=0;i<3;i++){s+=a*(n4(x,w*(1.+float(i)*.4))-.5);x=x*2.03+vec3(1.7,3.1,5.3);a*=.5;}\n  return s;\n}\nvoid main(){\n  vec2 jit=vec2(h12(vec2(uFrame,1.)),h12(vec2(uFrame,7.)))-.5;\n  vec2 uv=(gl_FragCoord.xy+jit-.5*uRes)/uRes.y;\n  vec3 rd=normalize(uF+(uv.x*uR+uv.y*uU)*uTan*2.),ro=uRo;\n  vec3 col=vec3(.0025,.002,.004)*(1.-.5*length(uv));float T=1.,dsum=0.,wsum=0.;\n  float b=dot(ro,rd),c=dot(ro,ro)-6.25,h=b*b-c;\n  if(h>0.){\n    float t0=max(-b-sqrt(h),0.),t1=-b+sqrt(h);\n    float th=.13*uK.y;                                   // уровень изоповерхности\n    float j=fract(h12(gl_FragCoord.xy)+uFrame*.618034);\n    float dt=(t1-t0)/70.,t=t0+j*dt,prev=0.;\n    for(int i=0;i<70;i++){\n      vec3 p=ro+rd*t;float q=q4(p),aq=abs(q);\n      float fade=smoothstep(2.5,1.6,length(p));\n      // пересечение оболочки (переход через уровень) — перламутровая плёнка\n      if((aq-th)*(prev-th)<0.&&i>0){\n        vec3 e=vec3(.03,0.,0.);\n        vec3 n=normalize(vec3(abs(q4(p+e.xyy))-abs(q4(p-e.xyy)),abs(q4(p+e.yxy))-abs(q4(p-e.yxy)),abs(q4(p+e.yyx))-abs(q4(p-e.yyx))));\n        float ct=abs(dot(n,rd)),F=.04+.96*pow(1.-ct,5.);\n        float film=420.+300.*n3(p*2.+uTime*.05);\n        vec3 ir=.5+.5*cos(TAU*2.*1.4*film*sqrt(1.-(1.-ct*ct)/1.96)/vec3(650.,530.,440.));\n        vec3 sc=q>0.?vec3(1.,.12,.65):vec3(.42,.18,1.);     // маджента / ультрафиолет\n        ir=mix(sc,ir*vec3(1.,.75,1.1),.45);                 // плёнка подкрашена зарядом: без «кислотного» зелёного\n        vec3 c=(ir*F*1.5*uK.w+sc*.06+vec3(.9,.92,1.)*pow(1.-ct,3.)*.25*uK.w)*fade;\n        float a=.18+.6*F;\n        col+=T*c*a;dsum+=T*a*t;wsum+=T*a;T*=1.-a*.7;\n      }\n      // внутри узла: светящиеся трубки (эмиссия ядра) и поглощение по толщине\n      if(aq>th){\n        float core=smoothstep(th*1.25,th*2.2,aq);\n        vec3 sc=q>0.?vec3(1.,.15,.7):vec3(.45,.2,1.);\n        sc=mix(sc,vec3(1.,.62,.25),smoothstep(th*1.5,th*2.1,aq));  // тёплые янтарные акценты в плотных узлах\n        col+=T*sc*core*dt*1.6*uK.z*fade;\n        T*=exp(-dt*(aq-th)*6.);\n      }\n      prev=aq;t+=dt;if(T<.02)break;\n    }\n  }\n  float depth=wsum>.05?dsum/wsum:20.;\n  gl_FragColor=vec4(col*uEnc,depth/100.);\n}\n",
  hook: function (RT) {
const HOOK = {
  camera(t) {
    const a = t * 0.025 + 0.4, e = 0.3 * Math.sin(t * 0.017), D = 4.2;
    return { ro: [D * Math.cos(e) * Math.sin(a), D * Math.sin(e), D * Math.cos(e) * Math.cos(a)], tgt: [0, 0, 0], focus: 3.4 };
  },
};
return HOOK;
  }
}));

/* ═════════════════════════════ GlowSky ═════════════════════════════ */
/* sky.js — реальное звёздное небо с Млечным Путём.
   Данные (lib/sky-data.js):
     • карта Млечного Пути NASA SVS «Deep Star Maps 2020» (Gaia DR2, галактические координаты, без ярких звёзд), 6144×3072.
       Из неё на лету строятся уменьшенные копии (1536×768 и 384×192): издалека берётся мелкая копия, вблизи — полная.
     • каталог звёзд HYG v4.1 (Hipparcos/Yale/Gliese): 108 тыс. звёзд до 10-й величины на своих настоящих местах,
       с настоящей яркостью и цветом (B–V). Хранится сеткой 1°×1°, рисуется без швов и мерцания.
     • более слабые звёзды (10–20-я величина) достраиваются по мере приближения: чем крупнее кадр, тем глубже слой
       (как в Space Engine). Их плотность следует яркости Млечного Пути в этом месте.
     • туманности и галактики (Орион, Лагуна, Орёл, Северная Америка, Киль, Андромеда…) — по их настоящим галактическим координатам.
   В шейдере доступна  vec3 mwSky(vec3 dir, float pix, float t)  (pix — размер пикселя в радианах). */
(function (root) {
  'use strict';
  const erfG = `
float sk_erf(float x){ float a = x*x, t = a*(1.2732395 + .147*a)/(1. + .147*a); return sign(x)*sqrt(max(1. - exp(-t), 0.)); }
float sk_box(float d, float s, float w){ float k = .70710678/s; return .5*(sk_erf((d + .5*w)*k) - sk_erf((d - .5*w)*k)); }
// гауссиана, проинтегрированная по площади пикселя (а не взятая в его центре): яркость звезды почти не зависит от её положения внутри пикселя
float sk_gi(vec2 q, float s){ float w = 1./max(uPx, 1.); return sk_box(q.x, s, w)*sk_box(q.y, s, w)*6.2831853*s*s/(w*w); }
`;
const lvl = (name, tex, sizeDiv) => `
vec3 ${name}(vec2 uv, vec2 fp){
  vec2 sz = uSkyMapSize/${sizeDiv}.;
  float f = max(fp.x, fp.y);
  vec2 tt = uv*sz, ti = floor(tt), tf = tt - ti;                                    // при увеличении — сглаженная (кубическая) интерполяция вместо «пирамидок»
  vec3 c;
  if (f < 1.){
    // при увеличении — кубический B-сплайн (4 выборки): гладкие переходы без «блоков» и квадратных пикселей карты
    vec2 t0 = uv*sz - .5, i0 = floor(t0), fr = t0 - i0, fr2 = fr*fr, fr3 = fr2*fr;
    vec2 w0 = (1. - fr)*(1. - fr)*(1. - fr)/6., w1 = (3.*fr3 - 6.*fr2 + 4.)/6., w2 = (-3.*fr3 + 3.*fr2 + 3.*fr + 1.)/6., w3 = fr3/6.;
    vec2 g0 = w0 + w1, g1 = w2 + w3, h0 = (i0 - 1. + w1/g0 + .5)/sz, h1 = (i0 + 1. + w3/g1 + .5)/sz;
    c = g0.y*(g0.x*sk_dec(SKT(${tex}, sk_w(vec2(h0.x, h0.y))).rgb) + g1.x*sk_dec(SKT(${tex}, sk_w(vec2(h1.x, h0.y))).rgb))
      + g1.y*(g0.x*sk_dec(SKT(${tex}, sk_w(vec2(h0.x, h1.y))).rgb) + g1.x*sk_dec(SKT(${tex}, sk_w(vec2(h1.x, h1.y))).rgb));
    c = mix(c, sk_dec(SKT(${tex}, sk_w(uv)).rgb), .45);                        // немного резче чистого сплайна
  } else c = sk_dec(SKT(${tex}, sk_w((ti + tf*tf*(3. - 2.*tf) + .5)/sz)).rgb);
  if (f > 1.15){
    vec2 o = fp*.4/sz;
    c = c*.36 + (sk_dec(SKT(${tex}, sk_w(uv + o)).rgb) + sk_dec(SKT(${tex}, sk_w(uv - o)).rgb)
               + sk_dec(SKT(${tex}, sk_w(uv + vec2(o.x, -o.y))).rgb) + sk_dec(SKT(${tex}, sk_w(uv + vec2(-o.x, o.y))).rgb))*.16;
    if (f > 2.4){
      vec2 p = o*2.2;
      c = c*.5 + (sk_dec(SKT(${tex}, sk_w(uv + p)).rgb) + sk_dec(SKT(${tex}, sk_w(uv - p)).rgb)
                + sk_dec(SKT(${tex}, sk_w(uv + vec2(p.x, -p.y))).rgb) + sk_dec(SKT(${tex}, sk_w(uv + vec2(-p.x, p.y))).rgb))*.125;
    }
  }
  return c;
}`;

  const cat = (name, tex) => `
// звёзды каталога: ячейка 1°×1°, до 16 звёзд в ячейке, по возрастанию величины; R,G = положение внутри ячейки, B = величина*8 + цвет
vec3 ${name}(float L, float B, float pd){
  vec3 acc = vec3(0.);
  float fx = L + 180., fy = B + 90.;
  vec2 c0 = vec2(floor(fx), floor(fy)), fr = vec2(fx, fy) - c0;
  float rmax = min(24., .45/pd), cb = max(cos(radians(B)), .02), magLim = min(7. + 3.*uDens, 10. + log(.003/(pd*pd))/1.0366);   // чем крупнее пиксель, тем меньше слабых звёзд (они сливаются со свечением)
  vec2 mg = vec2(min(rmax*pd/cb, .5), min(rmax*pd, .5));                          // звезда влияет на соседние ячейки не дальше rmax пикселей
  vec2 nb = vec2(fr.x < mg.x ? -1. : (fr.x > 1. - mg.x ? 1. : 0.), fr.y < mg.y ? -1. : (fr.y > 1. - mg.y ? 1. : 0.));
  for (int a = 0; a < 4; a++){
    vec2 off = a == 0 ? vec2(0.) : (a == 1 ? vec2(nb.x, 0.) : (a == 2 ? vec2(0., nb.y) : nb));
    if (a > 0 && (off.x == 0. && off.y == 0.)) continue;
    if (a == 3 && (nb.x == 0. || nb.y == 0.)) continue;
    vec2 cu = c0 + off;
    if (cu.y < 0. || cu.y > 179.) continue;
    float cxw = mod(cu.x + 360., 360.);
    for (int k = 0; k < 16; k++){
      vec3 t = SKT(${tex}, vec2((cxw*16. + float(k) + .5)/5760., (cu.y + .5)/180.)).rgb*255.;
      if (t.b < 8.) break;
      float m5 = floor(t.b/8.), cc = t.b - m5*8.;
      float mag = -1.5 + (m5 - 1.)/30.*11.5;
      if (mag > magLim) break;
      float wm = 1. - smoothstep(magLim - .9, magLim, mag);                          // слабые звёзды гаснут плавно, а не выскакивают при зуме и вращении
      vec2 dd = cu + (t.rg + .5)/256. - vec2(fx, fy); dd.x *= sqrt(cb*max(cos(radians(cu.y + (t.g + .5)/256. - 90.)), .02));
      vec2 qd = dd/pd; float r2 = dot(qd, qd), rr = sqrt(r2);
      if (rr > rmax) continue;
      float lum = pow(10., -.4*(mag - 6.5));
      float s0 = (.68 + .04*log2(1. + lum*.25))*uSoft, s = sqrt(s0*s0 + mix(.55, .04, uBlur));      // звезда не уже ~пикселя: иначе при движении её яркость «дышит» (мерцание)
      float I = .3*pow(lum, .36)*mix(1., uMwGlow, smoothstep(7., 9., mag))*sqrt(s0*s0/(s*s))*wm;
      // профиль Моффата: узкое яркое ядро и плавные степенные крылья (как у настоящей оптики), без широкого «блума» и плоских белых дисков
      float core = .92*sk_gi(qd, s) + .08*pow(1. + r2/(3.3*s*s), -2.6);
      float wing = smoothstep(3., 200., lum)*.008/(1. + r2/(45.*s*s));
      acc += sk_tint(cc/7.)*I*(core + wing)*(1. - smoothstep(rmax*.7, rmax, rr));
    }
  }
  return acc*uStars;
}

`;

  const GLSL = `
uniform float uPx, uBlur;   // uBlur — резкость звёзд (0..1); uPx — пикселей холста на один пиксель экрана (при большом лимите холста)
${erfG}
uniform sampler2D uSkyMap, uSkyMap1, uSkyMap2, uSkyStars, uSkyStars2;
uniform vec2 uSkyMapSize;
uniform float uSkyReady, uMwOn, uHQ;   // uPx — пикселей холста на один пиксель экрана (при большом лимите холста)
uniform float uStars, uNeb, uHaze, uDens, uSoft, uMwSize, uMwRot, uMwInc, uMwCore, uMwDust, uMwDetail, uMwGlow, uMwEm, uMwWarm, uMwScale, uMwReal;

float sk_h(vec3 p){ p = fract(p*vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y)*p.z); }
float sk_n(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6. - 15.) + 10.);
  return mix(mix(mix(sk_h(i), sk_h(i + vec3(1., 0., 0.)), f.x),
                 mix(sk_h(i + vec3(0., 1., 0.)), sk_h(i + vec3(1., 1., 0.)), f.x), f.y),
             mix(mix(sk_h(i + vec3(0., 0., 1.)), sk_h(i + vec3(1., 0., 1.)), f.x),
                 mix(sk_h(i + vec3(0., 1., 1.)), sk_h(i + vec3(1., 1., 1.)), f.x), f.y), f.z);
}
const mat3 SK_ROT = mat3(0., .8, .6, -.8, .36, -.48, -.6, -.48, .64);
// шум с уровнем детализации: fp — размер пикселя в единицах p; октавы мельче пикселя отключаются
float sk_fbm(vec3 p, float fp){
  float s = 0., a = .5, tot = 0., f = 1.;
  for (int i = 0; i < 14; i++){
    float fade = 1. - smoothstep(mix(.18, .4, uHQ), mix(.5, 1., uHQ), fp*f);
    if (fade <= 0.) break;
    s += a*fade*(sk_n(p) - .5); tot += a;
    p = SK_ROT*p*2.03 + vec3(3.1, 1.7, 4.3); f *= 2.03; a *= .5;
  }
  return .5 + 1.7*s/max(tot, .5);
}
vec3 sk_rotY(vec3 v, float a){ float c = cos(a), s = sin(a); return vec3(c*v.x + s*v.z, v.y, -s*v.x + c*v.z); }
float sk_dl(float a, float c){ return mod(a - c + 180., 360.) - 180.; }
// мягкое пятно на сфере: центр (cl, cb), полуоси rl, rb (градусы), поворот ang (градусы от оси долготы)
float sk_bl(float L, float B, float cl, float cb, float rl, float rb, float ang){
  float x = sk_dl(L, cl)*cos(radians(B)), y = B - cb, ca = cos(radians(ang)), sa = sin(radians(ang));
  float u = (x*ca + y*sa)/rl, v = (-x*sa + y*ca)/rb;
  return exp(-(u*u + v*v));
}
vec3 sk_tint0(float t){      // 0 = голубые горячие звёзды … 1 = красные
  vec3 c = mix(vec3(.62, .74, 1.), vec3(.92, .95, 1.), smoothstep(0., .28, t));
  c = mix(c, vec3(1., .97, .9), smoothstep(.28, .4, t));
  c = mix(c, vec3(1., .9, .72), smoothstep(.4, .55, t));
  c = mix(c, vec3(1., .75, .5), smoothstep(.55, .72, t));
  return mix(c, vec3(1., .5, .35), smoothstep(.72, 1., t));
}
vec2 sk_w(vec2 u){ return vec2(fract(u.x), clamp(u.y, 0., 1.)); }      // карта замкнута по долготе: без шва у антицентра
vec3 sk_tint(float t){ return mix(vec3(1.), sk_tint0(t), .62); }      // на фото цвета звёзд приглушены: почти белые с лёгким оттенком
vec3 sk_dec(vec3 v){ return v*v*v*.5; }
${lvl('sk_m0', 'uSkyMap', 1)}
${lvl('sk_m1', 'uSkyMap1', 4)}
${lvl('sk_m2', 'uSkyMap2', 16)}
// fp — размер пикселя экрана в текселях полной карты; чем дальше, тем мельче копия (как мип-уровни)
vec3 sk_map(vec2 uv, vec2 fp){
  float f = max(fp.x, fp.y);
  vec3 c;
  if (f < 3.2){ c = sk_m0(uv, fp); if (f > 2.) c = mix(c, sk_m1(uv, fp/4.), smoothstep(2., 3.2, f)); }
  else if (f < 12.){ c = sk_m1(uv, fp/4.); if (f > 8.) c = mix(c, sk_m2(uv, fp/16.), smoothstep(8., 12., f)); }
  else c = sk_m2(uv, fp/16.);
  return c;
}

${cat('sk_cat1', 'uSkyStars')}
${cat('sk_cat2', 'uSkyStars2')}

// более слабые звёзды: слои квадратных (на небе) ячеек 0.25° → 0.004°; слой виден только когда ячейка крупнее нескольких пикселей
vec3 sk_procStars(float L, float B, float pd, float df){
  vec3 acc = vec3(0.);
  float lo = mix(3.5, 1.3, uHQ), hi = mix(6.5, 2.6, uHQ);
  for (int j = 0; j < 10; j++){
    float fj = float(j), cell = .25*exp2(-fj);
    float fade = smoothstep(lo, hi, cell/pd);
    if (fade <= 0.) continue;
    float gy = (B + 90.)/cell, r0 = floor(gy), fy = gy - r0;
    float ny = fy < .5 ? -1. : 1.;
    float pj = clamp(.25*pow(.8, fj)*df*uDens, 0., .6);
    for (int ri = 0; ri < 2; ri++){
      float row = r0 + (ri == 0 ? 0. : ny);
      float cbr = max(cos(radians((row + .5)*cell - 90.)), .05), cw = cell/cbr;
      float gx = (L + 180.)/cw, c0 = floor(gx), nx = (gx - c0) < .5 ? -1. : 1.;
      for (int ci = 0; ci < 2; ci++){
        float col = c0 + (ci == 0 ? 0. : nx);
        vec3 key = vec3(mod(col, 1024.), mod(row, 1024.), fj*3.1 + 1.);
        float gate = 1. - smoothstep(pj*cbr*.6, pj*cbr, sk_h(key));                  // плавный отбор: плотность меняется без «вспышек» звёзд
        if (gate <= 0.) continue;
        float sx = (col + sk_h(key + 7.1))*cw, sy = (row + sk_h(key + 3.7))*cell;
        vec2 dd = vec2((sx - (L + 180.))*cbr, sy - (B + 90.)), qd = dd/pd;
        float r2 = dot(qd, qd), s0 = .72*uSoft, s = sqrt(s0*s0 + mix(.55, .04, uBlur));
        if (r2 > 30.*s*s) continue;
        float hb = sk_h(key + 11.3), mag = 10.6 + 1.2*fj + (hb - .5)*1.6;
        float I = (.34*pow(pow(10., -.4*(mag - 6.5)), .42)*uMwGlow + .025)*clamp(pow(.012/pd, .6), 1., 14.);   // при сильном зуме слабые звёзды ярче — как при длинной выдержке
        acc += sk_tint(.2 + .55*sk_h(key + 5.9))*I*sk_gi(qd, s)*fade*gate*sqrt(s0*s0/(s*s));
      }
    }
  }
  return acc*uStars;
}

vec3 mwSky(vec3 d, float pix, float t){
  pix *= max(uPx, 1.);     // все решения о детализации — по размеру пикселя на экране, а не на сверхбольшом холсте
  vec3 gc = sk_rotY(vec3(0., 0., 1.), radians(uMwRot)), gn = vec3(0., 1., 0.);
  float ia = radians(uMwInc);
  gn = gn*cos(ia) + cross(gc, gn)*sin(ia);
  vec3 ge = cross(gc, gn);
  float L = degrees(atan(dot(d, ge), dot(d, gc))), B = degrees(asin(clamp(dot(d, gn), -1., 1.)));
  float pd = max(degrees(pix), 1e-4), sc = uMwScale, sz = uMwSize;
  vec3 col = vec3(0.);
  float lumM = .01;

  if (uSkyReady > .5){
    float Ls = L/sc, Bs = B/(sc*sz);
    float cbx = max(cos(radians(B)), .04);
    vec2 fp = vec2(pd/(cbx*sc), pd/(sc*sz))*uSkyMapSize.x/360.;
    float inside = 1. - smoothstep(88.5, 90., abs(Bs));
    if (uMwOn > .5 && uNeb > 0. && inside > 0.){
      vec2 uv = vec2(.5 - Ls/360., .5 - Bs/180.);
      vec3 m = sk_map(uv, fp);
      float deep = smoothstep(.7, .08, max(fp.x, fp.y));                                  // сильный зум: тёмные пылевые полосы не чернеют полностью (сквозь них светят далёкие звёзды)
      if (deep > 0.) m = max(m, sk_m2(uv, vec2(.5))*.34*deep);
      lumM = dot(m, vec3(.33));
      m = pow(max(m, vec3(1e-6))/.03, vec3(1. + (uMwDust - 1.)*.5))*.03;                 // контраст пыли
      m *= mix(vec3(.82, .92, 1.15), vec3(1.15, 1., .78), uMwWarm);                      // холодный ↔ тёплый
      float cr = exp(-Ls*Ls/324. - Bs*Bs/100.);
      m *= 1. + (uMwCore - 1.)*cr;                                                       // ядро галактики
      m = mix(m, dot(m, vec3(.333))*vec3(1.32, 1.1, .82), .6*cr*smoothstep(.03, .25, lumM));   // светлое кремовое ядро
      float amt = smoothstep(1.3, .35, max(fp.x, fp.y));                                 // при сильном зуме добавляем мелкую зернистость
      // бесконечный зум: глубже текселя карты дорисовываются пылевые волокна (искажённый многооктавный шум), амплитуда растёт с увеличением
      float fmx = max(fp.x, fp.y), mag = 1. + 1.2*smoothstep(.35, .02, fmx);
      vec3 dq = d*420.;
      float dn = sk_fbm(dq + .55*(vec3(sk_fbm(dq*.4 + 3., pix*170.), sk_fbm(dq*.4 + 9., pix*170.), sk_fbm(dq*.4 + 17., pix*170.)) - .5), pix*420.);
      float rdg = 1. - abs(2.*sk_fbm(dq*1.7 + 5., pix*714.) - 1.);                        // острые пылевые прожилки вместо мягких «облаков»
      float dt = (dn - .5)*.8 - (rdg*rdg - .3)*.22;
      m *= exp(uMwDetail*amt*mag*dt*1.2);   // множитель всегда положительный: без провалов в чёрное
      // неразрешённые звёзды: мелкая зернистость яркости (стабильна, привязана к небу), обрезается по размеру пикселя
      float fg = (1. - smoothstep(.2, .55, pix*2600.)), gr = sk_n(d*2600.) - .5, fg2 = (1. - smoothstep(.2, .55, pix*7400.)), gr2 = sk_n(d*7400. + 4.) - .5;
      m *= 1. + uMwDetail*smoothstep(1.2, .25, fmx)*smoothstep(.015, .15, lumM)*(fg*gr*.45 + fg2*gr2*.5);
      m *= 1. - .5*amt;                                                                  // вблизи часть свечения «распадается» на отдельные звёзды
      // розовое Hα-свечение ионизованного водорода: широкое, вдоль полосы, сильнее к центру галактики
      float ha = smoothstep(.01, .12, lumM)*(.35 + .9*sk_fbm(d*9. + 3.7, pix*9.))*(.5 + .7*exp(-Ls*Ls/2500.));
      m += vec3(.9, .16, .24)*ha*.028*uMwEm*uMwReal;
      col += m*3.3*uNeb*inside;
    }

    // туманности и галактики на настоящих местах (l, b — галактические координаты, градусы)
    if (uMwReal > 0. && uNeb > 0.){
      float Lp = L/sc, Bp = B/sc;
      float em = 1.4*sk_bl(Lp, Bp, 209.0, -19.4, .8, .8, 0.)          // Туманность Ориона M42
               + .10*sk_bl(Lp, Bp, 207., -18., 9., 11., 0.)           // петля Барнарда
               + .8*sk_bl(Lp, Bp, 206.3, -2.1, 1.3, 1.3, 0.)          // Розетка
               + 1.2*sk_bl(Lp, Bp, 5.9, -1.2, .9, .6, 0.)             // Лагуна M8
               + .9*sk_bl(Lp, Bp, 7.0, -.3, .4, .4, 0.)               // Трёхраздельная M20
               + .9*sk_bl(Lp, Bp, 15.1, -.7, .5, .5, 0.)              // Омега M17
               + .9*sk_bl(Lp, Bp, 17.0, .8, .6, .6, 0.)               // Орёл M16
               + .8*sk_bl(Lp, Bp, 351.2, .7, .5, .5, 0.)              // Кошачья лапа NGC 6334
               + .8*sk_bl(Lp, Bp, 353.2, .9, .6, .6, 0.)              // NGC 6357
               + 1.2*sk_bl(Lp, Bp, 85.0, -.6, 1.8, 1.2, 0.)           // Северная Америка NGC 7000
               + .6*sk_bl(Lp, Bp, 84.7, -2.8, .8, .6, 0.)             // Пеликан IC 5070
               + 1.6*sk_bl(Lp, Bp, 287.6, -.6, 1.6, 1.2, 0.)          // Киль NGC 3372
               + .07*sk_bl(Lp, Bp, 258., -2., 20., 18., 0.);          // Вела-Корма (Gum)
      float rf = .9*sk_bl(Lp, Bp, 166.6, -23.5, 1., 1., 0.)           // Плеяды (голубое отражение)
               + .8*sk_bl(Lp, Bp, 353.9, 17.7, 1.6, 1.2, 0.)          // Ро Змееносца
               + .6*sk_bl(Lp, Bp, 351.9, 15.1, 1.2, 1.2, 0.);         // Антарес
      // структура газа: волокна и рваные края (шум с искажением координат), а не гладкие пятна
      vec3 q = d*38.;
      vec3 wq = vec3(sk_fbm(q*.45 + 1., pix*17.), sk_fbm(q*.45 + 7., pix*17.), sk_fbm(q*.45 + 13., pix*17.)) - .5;
      float fn = sk_fbm(q + wq*2.6, pix*38.);
      float fr = 1. - abs(2.*sk_fbm(q*2.3 + wq*3.4 + 5., pix*87.) - 1.); fr = fr*fr*fr;
      float fr2 = 1. - abs(2.*sk_fbm(q*5.1 + wq*4. + 9., pix*194.) - 1.); fr2 = fr2*fr2;
      float fil = .55*fn + .75*fr + .3*fr2*fn;
      float eg = max(em*(.25 + 1.35*fil) - .05, 0.);
      vec3 ec = mix(vec3(1., .16, .28), vec3(1., .42, .5), smoothstep(.3, 1., eg));          // Hα красный → светлее в плотных местах
      ec = mix(ec, vec3(.55, .95, 1.), smoothstep(1., 2.4, eg)*.55);                           // горячее ядро: зеленовато-голубой [OIII]
      ec = mix(ec, vec3(1., .95, .9), smoothstep(2.2, 4., eg)*.6);
      float rg = max(rf*(.3 + 1.3*fil) - .04, 0.);
      col += (ec*eg*1.15 + vec3(.42, .58, 1.)*rg)*.09*uMwEm*uMwReal*uNeb;
      col *= 1. - .35*smoothstep(.2, 1., em + rf)*smoothstep(.55, .85, fr)*(1. - smoothstep(1.2, 2.5, eg));   // тёмные пылевые прожилки на фоне свечения
      float m31 = 1.2*sk_bl(Lp, Bp, 121.17, -21.57, 2.6, .75, 53.5) + 1.5*sk_bl(Lp, Bp, 121.17, -21.57, .35, .3, 0.)
                + .25*sk_bl(Lp, Bp, 133.6, -31.3, .6, .4, 0.);        // Андромеда M31 и Треугольник M33
      col += vec3(.95, .9, .82)*m31*.06*uMwReal*uNeb;
    }
    if (uStars > 0.){
      // каталог хранится в двух системах координат: обычной и повёрнутой (полюс на экваторе) — у полюсов сетка не вырождается
      float w2 = smoothstep(45., 55., abs(B));
      if (w2 < 1.) col += sk_cat1(L, B, pd)*(1. - w2);
      if (w2 > 0.){
        float sb = sin(radians(B)), cbb = cos(radians(B));
        col += sk_cat2(degrees(atan(sb, cbb*cos(radians(L)))), degrees(asin(clamp(-cbb*sin(radians(L)), -1., 1.))), pd)*w2;
      }
      col += sk_procStars(L, B, pd, .6 + 2.*smoothstep(.002, .06, lumM) + 10.*smoothstep(1.3, .35, max(pd/(max(cos(radians(B)), .04)*sc), pd/(sc*sz))*uSkyMapSize.x/360.)*smoothstep(.004, .08, lumM));
    }
  }
  col += vec3(.0033, .0042, .0062)*uHaze*(.75 + .5*sk_fbm(d*2.5 + 9.1, pix*2.5));   // неравномерное свечение ночного неба
  return col;
}`;

  const MAP = { uStars: 'stars', uNeb: 'nebula', uHaze: 'haze', uDens: 'starDensity', uSoft: 'starSoft', uMwSize: 'mwSize', uMwRot: 'mwRot', uMwInc: 'mwInc', uMwCore: 'mwCore', uMwDust: 'mwDust', uMwDetail: 'mwDetail', uMwGlow: 'mwGlow', uMwEm: 'mwEm', uMwWarm: 'mwWarm', uMwScale: 'mwScale', uMwReal: 'mwReal', uMwOn: 'showMW', uHQ: 'hq', uBlur: 'sharp' };
  const defaults = { stars: 1, nebula: 1, haze: 1, starDensity: 1, starSoft: 1, mwSize: 1, mwRot: 0, mwInc: 0, mwCore: 1, mwDust: 1, mwDetail: 1, mwGlow: 1.3, mwEm: 1, mwWarm: .6, mwScale: 1, mwReal: 1, showMW: 1, showStars: 1, showObj: 1, hq: 0, sharp: .7 };

  function loadImg(src) { return new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; }); }
  // уменьшенные копии карты готовятся один раз и вне главного потока (createImageBitmap), потом только загружаются в каждый контекст:
  // смена сцены «чёрная дыра ↔ Млечный Путь» не подвешивает пианино
  let prepared = null;
  function prepare(lim) {
    const D = root.GlowSkyData;
    if (prepared) return prepared;
    return (prepared = Promise.all([loadImg(D.map), loadImg(D.stars), loadImg(D.stars2)]).then(async ([m, st, st2]) => {
      if (!m || !st || !st2) { prepared = null; return null; }
      let w = m.width, h = m.height;
      // картинки декодируются в фоне (ImageBitmap), без пересчёта цвета — как и при обычной загрузке с UNPACK_COLORSPACE_CONVERSION = NONE
      const RAW = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
      const bmp = (src, W, H) => !root.createImageBitmap ? Promise.resolve(W ? half(src, W, H) : src)
        : createImageBitmap(src, W ? Object.assign({ resizeWidth: W, resizeHeight: H, resizeQuality: 'high' }, RAW) : RAW).catch(() => (W ? half(src, W, H) : src));
      const src = await (w > lim ? bmp(m, lim, lim / 2) : bmp(m));
      if (w > lim) { w = lim; h = lim / 2; }
      const [b, s1, s2] = await Promise.all([bmp(src, w / 4, h / 4), bmp(st), bmp(st2)]);
      const d = await bmp(b, w / 16, h / 16);
      // полная карта — полосами: в видеопамять уходит по полосе за кадр, без долгой остановки страницы
      const N = 8, sh = Math.ceil(h / N), strips = [];
      if (root.createImageBitmap) for (let i = 0; i < N; i++) {
        const y = i * sh, hh = Math.min(sh, h - y); if (hh <= 0) break;
        strips.push({ y, bmp: await createImageBitmap(src, 0, y, w, hh, RAW).catch(() => null) });
      }
      const whole = strips.length === N && strips.every(x => x.bmp) ? null : src;
      if (!whole && src.close) src.close();
      return { src: whole, strips: whole ? [] : strips, b, d, st: s1, st2: s2, w, h };
    }));
  }
  function mkTex(gl, filter) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  function upload(gl, tex, img) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
  }
  function half(src, w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, w, h); return c; }

  root.GlowSky = {
    GLSL, defaults,
    // начало фрагментного шейдера с небом: SKT(текстура, uv) — выборка с явным уровнем 0 (ставится самой первой строкой)
    prelude(gl) {
      const v2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
      if (v2) return '#define SKT(s,u) textureLod(s,u,0.)\n';
      return gl.getExtension('EXT_shader_texture_lod') ? '#extension GL_EXT_shader_texture_lod : enable\n#define SKT(s,u) texture2DLodEXT(s,u,0.)\n' : '#define SKT(s,u) texture2D(s,u)\n';
    }, UNIFORMS: Object.keys(MAP).concat(['uSkyMap', 'uSkyMap1', 'uSkyMap2', 'uSkyStars', 'uSkyStars2', 'uSkyMapSize', 'uSkyReady']),
    set(gl, U, o) {
      const v = k => o[k] === undefined ? defaults[k] : +o[k];
      for (const u in MAP) gl.uniform1f(U[u], v(MAP[u]));
      gl.uniform1f(U.uStars, v('stars') * v('showStars'));            // переключатели: Млечный Путь / звёзды / объекты
      gl.uniform1f(U.uMwReal, v('mwReal') * v('showObj'));
    },
    // загрузка текстур неба в контекст gl (асинхронно; пока не загрузились — рисуется только тёмный фон)
    init(gl) {
      const s = { map: mkTex(gl, gl.LINEAR), map1: mkTex(gl, gl.LINEAR), map2: mkTex(gl, gl.LINEAR), stars: mkTex(gl, gl.NEAREST), stars2: mkTex(gl, gl.NEAREST), ready: false, w: 6144, h: 3072 }, D = root.GlowSkyData;
      if (!D) return s;
      const lim = Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096);
      prepare(lim).then(q => {
        if (!q || gl.isContextLost()) return;
        s.w = q.w; s.h = q.h;
        // загрузка в видеопамять по частям — не дольше ~6 мс за кадр
        const jobs = [() => upload(gl, s.stars, q.st), () => upload(gl, s.stars2, q.st2), () => upload(gl, s.map2, q.d), () => upload(gl, s.map1, q.b)];
        if (q.src) jobs.push(() => upload(gl, s.map, q.src));
        else {
          jobs.push(() => { gl.bindTexture(gl.TEXTURE_2D, s.map); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, q.w, q.h, 0, gl.RGB, gl.UNSIGNED_BYTE, null); });
          q.strips.forEach(x => jobs.push(() => {
            gl.bindTexture(gl.TEXTURE_2D, s.map);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, x.y, gl.RGB, gl.UNSIGNED_BYTE, x.bmp);
          }));
        }
        const run = () => {
          if (gl.isContextLost()) return;
          const t0 = performance.now();
          do jobs.shift()(); while (jobs.length && performance.now() - t0 < 6);
          if (jobs.length) requestAnimationFrame(run); else s.ready = true;
        };
        requestAnimationFrame(run);
      });
      return s;
    },
    bind(gl, s, U) {
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, s.map); gl.uniform1i(U.uSkyMap, 2);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, s.stars); gl.uniform1i(U.uSkyStars, 3);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, s.map1); gl.uniform1i(U.uSkyMap1, 4);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, s.map2); gl.uniform1i(U.uSkyMap2, 5);
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, s.stars2); gl.uniform1i(U.uSkyStars2, 6);
      gl.uniform2f(U.uSkyMapSize, s.w, s.h); gl.uniform1f(U.uSkyReady, s.ready ? 1 : 0);
      gl.activeTexture(gl.TEXTURE0);
    },
    // секции настроек для панели студии (можно подключать в любую визуализацию с этим небом);
    // элемент [ключ, название, 'toggle'] — переключатель вкл/выкл
    sections: [
      ['Что показывать', [['showMW', 'Млечный Путь', 'toggle'], ['showStars', 'Звёзды', 'toggle'], ['showObj', 'Туманности и галактики', 'toggle']]],
      ['Млечный Путь', [['nebula', 'Яркость', 0, 3, .05], ['mwSize', 'Ширина полосы', .4, 3, .05], ['mwScale', 'Масштаб', .5, 3, .05], ['mwRot', 'Поворот полосы', -180, 180, 1], ['mwInc', 'Наклон полосы', -90, 90, 1],
        ['mwCore', 'Яркость ядра', 0, 3, .05], ['mwDust', 'Контраст пыли', 0, 2, .05], ['mwDetail', 'Детализация', 0, 2, .05], ['mwWarm', 'Тёплый оттенок', 0, 1, .05]]],
      ['Объекты', [['mwReal', 'Туманности и галактики', 0, 2, .05], ['mwEm', 'Яркость туманностей', 0, 3, .05]]],
      ['Звёзды', [['stars', 'Яркость', 0, 3, .05], ['starDensity', 'Плотность', 0, 3, .05], ['mwGlow', 'Слабые звёзды', 0, 3, .05], ['starSoft', 'Размер точки', .4, 3, .05], ['sharp', 'Резкость (0 — мягче и стабильнее, 1 — острее)', 0, 1, .05]]],
      ['Фон', [['haze', 'Свечение фона', 0, 3, .05]]]
    ]
  };
})(window);

/* ═════════════════════════════ GlowBlackHole ═════════════════════════════ */
/* Версия для PianoStellar: отклик на клавиши и цвет из space-fx.js в последнем проходе, сцена не считается под клавишами (o.inset),
   диск разгоняется от игры (o.timeK), выборки неба — с явным уровнем (GlowSky.prelude). Источник: Black Hole/Project/lib.
   glow-blackhole.js — фон с чёрной дырой. v9: исправлена пылевая «стена» при виде ребром, экономия GPU (чересстрочное обновление, авто-качество) */
(function (root) {
  'use strict';
  const DEFAULTS = {
    size: 1,
    tilt: 11,
    roll: -9,
    offsetX: 0, offsetY: .05,
    spin: 1,
    side: 1,
    diskOuter: 15,
    thickness: 1,
    bright: 1.15,
    dust: 1,
    underside: .7,
    hot: '#fff4e4',
    warm: '#e8843f',
    dustColor: '#3a1c0c',
    background: 'full',
    stars: 1,
    nebula: 1,
    haze: 1,
    starDensity: 1,
    starSoft: 1.1,
    warp: 1,
    dustGlow: .5,
    upscale: 1,
    bloom: .65,
    debris: 0,
    resolution: .75,    // разрешение сцены относительно холста (0.25–2; больше 1 = суперсэмплинг); при auto подстраивается вниз само
    auto: 1,            // авто-качество: если ПК не тянет, разрешение сцены плавно снижается (картинка при этом остаётся плавной благодаря бикубическому увеличению)
    minRes: .4,         // нижняя граница авто-качества
    interlace: 1,       // сцена обновляется блоками строк через кадр: вдвое меньше нагрузки, диск вращается медленно — разницы не видно
    maxPixels: 4.2e6,   // потолок размера холста в пикселях (на 4K/Retina иначе финальный проход лишний)
    pixelRatio: 0,      // плотность пикселей холста: 0 = авто (до 2), иначе явное число (1 = CSS-пиксели, 3-4 = суперсэмплинг)
    steps: 280,
    fps: 30,
    period: 45,
    fade: 8,
    powerPreference: 'high-performance',
    zIndex: 0
  };

  for (const k in root.GlowSky.defaults) if (!(k in DEFAULTS)) DEFAULTS[k] = root.GlowSky.defaults[k];
  DEFAULTS.mwRot = 20; DEFAULTS.mwInc = -30;      // полоса Млечного Пути пересекает кадр по диагонали
  const SCENE_U = ['uRes', 'uOff', 'uTime', 'uT1', 'uT2', 'uMix', 'uSize', 'uTilt', 'uRoll', 'uSpin', 'uSide', 'uOuter', 'uThick', 'uBright', 'uDust', 'uStars', 'uUnder', 'uNeb', 'uHaze', 'uDens', 'uSoft', 'uWarp', 'uGlow', 'uPhase', 'uHot', 'uWarm', 'uDustCol'].concat(root.GlowSky.UNIFORMS);
  const BG = { black: { stars: 0, nebula: 0, haze: 0 }, stars: { stars: 1, nebula: 0, haze: 0 }, full: { stars: 1, nebula: 1, haze: 1 } };
  const hex = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };

  const VS = 'attribute vec2 p;varying vec2 vUv;void main(){vUv=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
  const NOISE = `
float h13(vec3 p){ p = fract(p*vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y)*p.z); }
float n3(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f);
  return mix(mix(mix(h13(i), h13(i + vec3(1., 0., 0.)), f.x),
                 mix(h13(i + vec3(0., 1., 0.)), h13(i + vec3(1., 1., 0.)), f.x), f.y),
             mix(mix(h13(i + vec3(0., 0., 1.)), h13(i + vec3(1., 0., 1.)), f.x),
                 mix(h13(i + vec3(0., 1., 1.)), h13(i + vec3(1., 1., 1.)), f.x), f.y), f.z);
}
float fbm3(vec3 p){ float s = 0., a = .5; for (int i = 0; i < 3; i++){ s += a*n3(p); p = p*2.03 + vec3(3.1, 1.7, 4.3); a *= .5; } return s/.875; }`;

  const FS_SCENE = steps => `
precision highp float;
varying vec2 vUv;
uniform vec2 uRes, uOff;
uniform float uTime, uT1, uT2, uMix, uSize, uTilt, uRoll, uSpin, uSide, uOuter, uThick, uBright, uDust, uUnder, uWarp, uGlow, uPhase;
uniform vec3 uHot, uWarm, uDustCol;
${NOISE}
${root.GlowSky.GLSL}

float n3s(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6. - 15.) + 10.);
  return mix(mix(mix(h13(i), h13(i + vec3(1., 0., 0.)), f.x),
                 mix(h13(i + vec3(0., 1., 0.)), h13(i + vec3(1., 1., 0.)), f.x), f.y),
             mix(mix(h13(i + vec3(0., 0., 1.)), h13(i + vec3(1., 0., 1.)), f.x),
                 mix(h13(i + vec3(0., 1., 1.)), h13(i + vec3(1., 1., 1.)), f.x), f.y), f.z);
}
const mat3 ROT = mat3(0., .8, .6, -.8, .36, -.48, -.6, -.48, .64);
float sfbm3(vec3 p){ float s = 0., a = .5; for (int i = 0; i < 3; i++){ s += a*n3s(p); p = ROT*p*2.03 + vec3(3.1, 1.7, 4.3); a *= .5; } return s/.875; }
float sfbm5(vec3 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++){ s += a*n3s(p); p = ROT*p*2.03 + vec3(3.1, 1.7, 4.3); a *= .5; } return s/.96875; }

void main(){
  if (uPhase >= 0. && mod(floor(gl_FragCoord.y*.25), 2.) != uPhase) discard;   // полосы по 4 строки — целые блоки пикселей пропускаются
  vec2 p = (gl_FragCoord.xy - .5*uRes)/uRes.y - uOff;
  float ra = radians(uRoll);
  p = mat2(cos(ra), sin(ra), -sin(ra), cos(ra))*p;
  float tl = radians(uTilt), D = 22.;
  vec3 ro = vec3(0., sin(tl)*D, -cos(tl)*D);
  vec3 fw = normalize(-ro), rt = normalize(cross(vec3(0., 1., 0.), fw)), up = cross(fw, rt);
  vec3 dir = normalize(fw*(1.3*uSize) + p.x*rt + p.y*up);
  vec3 pos = ro;
  vec3 hv = cross(pos, dir); float h2 = dot(hv, hv);
  vec3 col = vec3(0.); float T = 1.;
  float diskOcclusion = 0.;

  float jit = h13(vec3(gl_FragCoord.xy, 7.));
  bool captured = false;

  for (int i = 0; i < ${steps}; i++){
    float r = length(pos);
    if (r < 1.015){ captured = true; break; }
    if (r > 25. && dot(pos, dir) > 0.) break;   // улетающий наружу луч к газу (он кончается на r≈19.5) уже не вернётся

    float rc = length(pos.xz);
    float H = uThick*(.035 + .02*rc);
    float gap = max(abs(pos.y) - 3.2*H, 0.0);

    float dt = clamp(.045*r, .01, 1.0);
    if (rc > 1.8 && rc < uOuter*1.8) {
      dt = min(dt, .02 + .25*H + gap*.6);
    } else {
      dt = min(dt, max(.05, gap*.65 + .05));
    }
    if (i == 0) dt *= .3 + .7*jit;
    pos += dir*dt;

    float r2 = dot(pos, pos);
    dir = normalize(dir - 1.5*h2*pos/(r2*r2*sqrt(r2))*dt);
    rc = length(pos.xz);
    H = uThick*(.035 + .02*rc);
    float vy = pos.y/H;

    if (abs(vy) < 3.8 && rc > 2.05 && rc < 19.5){
      float inner = smoothstep(2.05, 3.2, rc);
      float outer = exp(-max(rc - 3., 0.)/(uOuter*.24))*smoothstep(uOuter*1.6, uOuter*.5, rc);
      float temp = pow(2.9/rc, 1.35);

      if (inner*outer*exp(-.65*vy*vy)*(temp*3.2 + .025) > 1.5e-5){
        float a = atan(pos.z, pos.x);
        float rm = max(rc, 2.);
        float om = uSpin*uSide*1.1/(rm*sqrt(rm));
        vec2 cs = vec2(cos(a - uT1*om), sin(a - uT1*om));
        vec2 cs2 = cs;
        float n = fbm3(vec3(cs*2.3, rc*1.5 + vy*.3));
        float s = n3(vec3(cs*1.5, rc*9.));
        if (uMix > 0.){
          cs2 = vec2(cos(a - uT2*om), sin(a - uT2*om));
          n = mix(n, fbm3(vec3(cs2*2.3, rc*1.5 + vy*.3)), uMix);
          s = mix(s, n3(vec3(cs2*1.5, rc*9.)), uMix);
        }

        // Физическое затухание вблизи камеры (убирает артефакт "черной стены" перед лицом)
        float camDist = length(pos - ro);
        float nearFade = smoothstep(0.8, 3.5, camDist);
        float clip = smoothstep(19.5, 12., rc);                                  // газ и пыль кончаются заметно раньше камеры

        float wv = clamp(1. + min(uWarp, 1.)*1.4*(n3s(vec3(cos(a)*.9, sin(a)*.9, rc*.35)) - .5), .7, 1.3);
        float vert = exp(-vy*vy*(1.1 + 1.7*(1. - n))/(wv*wv));
        float rho = inner*outer*vert*(.18 + 1.35*smoothstep(.25, .85, n)*(.5 + .95*s)) * nearFade * clip;

        vec3 ec = mix(uWarm*vec3(.5, .32, .22), uWarm, smoothstep(.04, .42, temp));
        ec = mix(ec, uHot, smoothstep(.42, 1.05, temp));

        vec3 vel = uSide*normalize(vec3(-pos.z, 0., pos.x))*sqrt(.5/rc);
        float g = sqrt(max(1. - dot(vel, vel), .02))/(1. - dot(vel, -dir));
        vec3 emit = ec*rho*(temp*3.2 + .025)*(g*g*g)*5.;

        float dust = 0.;
        float dpre = vert*smoothstep(3.2, 5.5, rc)*exp(-max(rc - 6., 0.)/(uOuter*.45))*uDust * nearFade * clip;
        if (rc > 3.2 && dpre > .004){                                       // шум пыли считаем только там, где пыль заметна
          float n2 = fbm3(vec3(cs*4.6, rc*2.4) + 11.);
          if (uMix > 0.) n2 = mix(n2, fbm3(vec3(cs2*4.6, rc*2.4) + 11.), uMix);
          dust = dpre*smoothstep(.48, .8, n2);
        }

        col += T*(emit + uDustCol*dust*.12 + uWarm*dust*pow(3.5/rc, 1.6)*2.5*uGlow)*dt;
        
        float stepAbsorption = (rho*3.8 + dust*14.0)*dt;
        T *= exp(-stepAbsorption);
        diskOcclusion += (1.0 - diskOcclusion) * (1.0 - exp(-stepAbsorption * 2.5));

        if (T < .003) { T = 0.; break; }
      }
    }
  }

  if (!captured && T > 0.001){
    float skyFade = T * clamp(1.0 - diskOcclusion*1.2, 0.0, 1.0);
    col += skyFade * mwSky(dir, 1./(uRes.y*1.3*uSize), uTime);
  }

  col *= uBright;
  col = (col*(2.51*col + .03))/(col*(2.43*col + .59) + .14);
  float l = dot(col, vec3(.299, .587, .114));
  col = mix(vec3(l), col, .72);
  col += (h13(vec3(gl_FragCoord.xy, 3.)) - .5)/255.;
  gl_FragColor = vec4(clamp(col, 0., 1.), 1.);
}`;

  const FS_BRIGHT = `
precision highp float; varying vec2 vUv; uniform sampler2D uTex; uniform vec2 uPx;
void main(){
  vec3 c = (texture2D(uTex, vUv + uPx*vec2(-1., -1.)).rgb + texture2D(uTex, vUv + uPx*vec2(1., -1.)).rgb
          + texture2D(uTex, vUv + uPx*vec2(-1., 1.)).rgb + texture2D(uTex, vUv + uPx*vec2(1., 1.)).rgb)*.25;
  gl_FragColor = vec4(max(c - .6, 0.)*2.2, 1.);
}`;

  const FS_BLUR = `
precision highp float; varying vec2 vUv; uniform sampler2D uTex; uniform vec2 uDir;
void main(){
  vec3 c = texture2D(uTex, vUv).rgb*.227;
  c += (texture2D(uTex, vUv + uDir*1.385).rgb + texture2D(uTex, vUv - uDir*1.385).rgb)*.316;
  c += (texture2D(uTex, vUv + uDir*3.231).rgb + texture2D(uTex, vUv - uDir*3.231).rgb)*.07;
  gl_FragColor = vec4(c, 1.);
}`;

  const FXG = (root.GlowSpaceFX && root.GlowSpaceFX.GLSL) || 'vec2 fxWarp(vec2 f){return vec2(0.);}vec3 fxLight(vec2 f){return vec3(0.);}vec3 fxGrade(vec3 c){return c;}float fxPulse(){return 1.;}';
  const FS_FINAL = `
precision highp float; varying vec2 vUv;
uniform sampler2D uScene, uBloom; uniform vec2 uRes, uSceneRes; uniform float uTime, uBloomK, uDebris, uCubic, uIns, uSharp;
${FXG}

vec3 catmull(sampler2D tex, vec2 uv, vec2 res){
  vec2 pos = uv*res, c = floor(pos - .5) + .5, f = pos - c;
  vec2 w0 = f*(-.5 + f*(1. - .5*f)), w1 = 1. + f*f*(-2.5 + 1.5*f), w2 = f*(.5 + f*(2. - 1.5*f)), w3 = f*f*(-.5 + .5*f);
  vec2 w12 = w1 + w2, t0 = (c - 1.)/res, t3 = (c + 2.)/res, t12 = (c + w2/w12)/res;
  vec3 r = texture2D(tex, vec2(t0.x, t0.y)).rgb*w0.x*w0.y + texture2D(tex, vec2(t12.x, t0.y)).rgb*w12.x*w0.y + texture2D(tex, vec2(t3.x, t0.y)).rgb*w3.x*w0.y
         + texture2D(tex, vec2(t0.x, t12.y)).rgb*w0.x*w12.y + texture2D(tex, vec2(t12.x, t12.y)).rgb*w12.x*w12.y + texture2D(tex, vec2(t3.x, t12.y)).rgb*w3.x*w12.y
         + texture2D(tex, vec2(t0.x, t3.y)).rgb*w0.x*w3.y + texture2D(tex, vec2(t12.x, t3.y)).rgb*w12.x*w3.y + texture2D(tex, vec2(t3.x, t3.y)).rgb*w3.x*w3.y;
  return max(r, 0.);
}
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }

void main(){
  vec2 uv = vUv + fxWarp(gl_FragCoord.xy)/uRes;                     // волны от ударов по клавишам искривляют картинку
  vec3 sc = (uCubic > .5) ? catmull(uScene, uv, uSceneRes) : texture2D(uScene, uv).rgb;
  if (uSceneRes.x > uRes.x*1.05){                                   // сцена больше холста (суперсэмплинг) — ровное сглаживание
    vec2 q = .25/uRes; sc = (texture2D(uScene, uv - q).rgb + texture2D(uScene, uv + q).rgb + texture2D(uScene, uv + vec2(q.x, -q.y)).rgb + texture2D(uScene, uv + vec2(-q.x, q.y)).rgb)*.25;
  }
  float shk = uSharp*clamp((uRes.x/uSceneRes.x - 1.)*2.5, 0., 1.);   // резкость — только когда сцену увеличивают
  if (shk > 0.){                                                   // звёзды и кольцо фотонов чётче
    vec2 o = 1./uSceneRes; vec3 n = (texture2D(uScene, uv + vec2(o.x, 0.)).rgb + texture2D(uScene, uv - vec2(o.x, 0.)).rgb + texture2D(uScene, uv + vec2(0., o.y)).rgb + texture2D(uScene, uv - vec2(0., o.y)).rgb)*.25;
    sc = max(sc + (sc - n)*shk*1.4, sc*.6);
  }
  vec3 c = (sc + texture2D(uBloom, uv).rgb*uBloomK)*fxPulse();

  if (uDebris > 0.){
    vec2 sp = gl_FragCoord.xy/uRes.y;
    float an = radians(-24.);
    vec2 q = mat2(cos(an), sin(an), -sin(an), cos(an))*sp;
    q.x += uTime*.012;
    vec2 cellSz = vec2(.16, .045), id = floor(q/cellSz), f = fract(q/cellSz) - .5;
    float h = h21(id);
    if (h > .9){
      float len = .18 + .25*h21(id + 3.);
      float dy = f.y*cellSz.y*uRes.y;
      float line = exp(-dy*dy/.5)*(1. - smoothstep(len - .06, len, abs(f.x)))*smoothstep(-len, len, f.x);
      c += vec3(.85, .8, .75)*line*(.25 + .35*h21(id + 7.))*uDebris*(.6 + .4*sin(uTime*.7 + h*30.));
    }
  }
  vec3 lt = fxLight(gl_FragCoord.xy);
  c += lt*(1. - .45*min(c, vec3(1.)));                             // свет от нот ложится мягко, не выжигая диск
  c = fxGrade(clamp(c, 0., 1.));
  if (uIns > 0.) c *= smoothstep(0., .03, (vUv.y - uIns)/(1. - uIns));   // под клавишами — темнота (там сцена не считается)
  vec2 d = vUv - .5;
  c *= 1. - .35*pow(length(d*vec2(1., 1.15))*1.3, 2.2);
  c += (h21(gl_FragCoord.xy + 37.) - .5)*.008*smoothstep(0., .03, max(c.r, max(c.g, c.b)));
  gl_FragColor = vec4(c, 1.);
}`;

  class GlowBlackHole {
    constructor(container, opts = {}) {
      this.el = container;
      this.o = Object.assign({}, DEFAULTS, BG[opts.background || DEFAULTS.background], opts);
      this.time = 0; this.age1 = 0; this.age2 = -1; this.last = 0; this.lost = false; this.dead = false;
      this.scale = this.o.resolution; this.ceil = this.o.resolution; this.late = 0; this.nf = 0; this.tAdj = 0; this.tCeil = 0; this.phase = 0; this.full = 2;
      this._frame = this._frame.bind(this);
      this._mkCanvas();
      this._raf = requestAnimationFrame(this._frame);
    }
    _mkCanvas() {
      const c = this.canvas = document.createElement('canvas');
      c.style.cssText = `position:${this.el === document.body ? 'fixed' : 'absolute'};left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:${this.o.zIndex}`;
      this.el.insertBefore(c, this.el.firstChild);
      c.addEventListener('webglcontextlost', e => {
        e.preventDefault(); this.lost = true;
        clearTimeout(this._rt); this._rt = setTimeout(() => this._recover(), 1500);
      });
      c.addEventListener('webglcontextrestored', () => { clearTimeout(this._rt); this._init(); });
      this._init();
    }
    _recover() {
      if (this.dead || !this.lost) return;
      try { const old = this.canvas; this._mkCanvas(); old.remove(); }
      catch (err) { this._rt = setTimeout(() => this._recover(), 3000); }
    }
    _init() {
      const gl = this.gl = this.canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: this.o.powerPreference });
      if (!gl) throw new Error('GlowBlackHole: WebGL недоступен');
      this.rt = null; this.sky = root.GlowSky.init(gl);
      this.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      this.PS = this._prog(FS_SCENE(Math.round(this.o.steps)), SCENE_U);
      this.PBr = this._prog(FS_BRIGHT, ['uTex', 'uPx']);
      this.PBl = this._prog(FS_BLUR, ['uTex', 'uDir']);
      this.PF = this._prog(FS_FINAL, ['uScene', 'uBloom', 'uRes', 'uSceneRes', 'uTime', 'uBloomK', 'uDebris', 'uCubic', 'uIns', 'uSharp']);
      this.PSn = null; this.lost = false; this.last = 0; this.full = 2;
    }
    set(opts) {
      if (opts.background) opts = Object.assign({}, BG[opts.background], opts);
      const re = 'steps' in opts && Math.round(opts.steps) !== Math.round(this.o.steps);
      Object.assign(this.o, opts);
      this.full = 2;                                   // после смены настроек один-два кадра рисуем целиком
      if ('resolution' in opts || 'auto' in opts || 'minRes' in opts) { this.scale = this.o.resolution; this.ceil = this.o.resolution; this.late = 0; this.nf = 20; }
      if (re) this.PSn = this._prog(FS_SCENE(Math.round(this.o.steps)), SCENE_U);   // пока собирается — рисуем прежней
      return this;
    }
    destroy() {
      this.dead = true; clearTimeout(this._rt); cancelAnimationFrame(this._raf); this.canvas.remove();
      const e = this.gl.getExtension('WEBGL_lose_context'); e && e.loseContext();
    }
    // программа собирается в фоне: без проверок сразу после сборки (они ждали бы драйвер и останавливали страницу на секунды),
    // готовность — done(): спрашивает драйвер через KHR_parallel_shader_compile и только потом читает результат
    _prog(fs, names) {
      const gl = this.gl, PAR = this.PAR !== undefined ? this.PAR : (this.PAR = gl.getExtension('KHR_parallel_shader_compile'));
      const mk = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
      const vs = mk(gl.VERTEX_SHADER, VS), fsh = mk(gl.FRAGMENT_SHADER, root.GlowSky.prelude(gl) + fs);
      const p = gl.createProgram(); gl.attachShader(p, vs); gl.attachShader(p, fsh); gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
      const P = { p, U: {}, ok: false, use: () => { gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); } };
      P.done = () => {
        if (P.ok) return true;
        if (PAR && !gl.getProgramParameter(p, PAR.COMPLETION_STATUS_KHR)) return false;
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
          if (gl.isContextLost()) return false;
          throw new Error('GlowBlackHole: шейдер не собрался — ' + ((!gl.getShaderParameter(fsh, gl.COMPILE_STATUS) && gl.getShaderInfoLog(fsh)) || (!gl.getShaderParameter(vs, gl.COMPILE_STATUS) && gl.getShaderInfoLog(vs)) || gl.getProgramInfoLog(p)));
        }
        names.forEach(n => P.U[n] = gl.getUniformLocation(p, n)); P.ok = true; return true;
      };
      return P;
    }
    progReady() {
      if (this.broken || !this.PS) return false;
      try {
        if (this.PSn && this.PSn.done()) { this.PS = this.PSn; this.PSn = null; }   // новая точность луча готова — подменяем
        return this.PS.done() && this.PBr.done() && this.PBl.done() && this.PF.done();
      } catch (e) { this.broken = true; console.error(e); return false; }
    }
    isReady() { return this.progReady() && !!(this.sky && this.sky.ready); }
    _target(w, h, filter) {
      const gl = this.gl, tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter || gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter || gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fb, w, h };
    }
    _resize(W, H) {
      const gl = this.gl, o = this.o;
      const k = o.auto ? this.scale : o.resolution, lim = this.maxTex || 4096;
      const sw = Math.min(lim, Math.max(1, Math.round(W * k))), sh = Math.min(lim, Math.max(1, Math.round(H * k)));
      const bw = Math.max(1, Math.round(sw / 4)), bh = Math.max(1, Math.round(sh / 4));
      if (this.rt && this.rt.scene.w === sw && this.rt.scene.h === sh) return;
      this.full = 2;
      if (this.rt) for (const t of Object.values(this.rt)) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
      this.rt = {
        scene: this._target(sw, sh, gl.LINEAR),
        a: this._target(bw, bh, gl.LINEAR),
        b: this._target(bw, bh, gl.LINEAR)
      };
    }
    _adapt(raw, now) {                                  // авто-качество по «опозданию» кадров
      const o = this.o;
      if (!o.auto || !raw || raw > 500) return;         // паузу (скрытая вкладка) не считаем
      const target = o.fps > 0 ? 1000 / o.fps : 1000 / 60;
      this.late = this.late * .94 + (raw > target * 1.45 || o.pressure ? .06 : 0);   // o.pressure — пианино не успевает за экраном (от GlowSpace)
      const minR = o.pressure ? Math.min(o.minRes, o.floor || o.minRes) : o.minRes;
      if (++this.nf < 45) return;                       // прогрев: компиляция шейдеров, первые кадры
      if (now - this.tCeil > 60000) { this.ceil = Math.min(o.resolution + .001, this.ceil + .05); this.tCeil = now; }   // раз в минуту пробуем вернуть качество
      const q = x => Math.round(x / .05) * .05;
      if (this.late > .25 && now - this.tAdj > 800 && this.scale > minR + .001) {
        this.ceil = this.scale; this.scale = Math.max(minR, Math.min(this.scale - .05, q(this.scale * .88)));
        this.tAdj = now; this.late = 0; this.nf = 25;
      } else if (this.late < .02 && now - this.tAdj > 10000 && this.scale + .05 < this.ceil && this.scale < o.resolution - .001) {
        this.scale = Math.min(o.resolution, this.scale + .05); this.tAdj = now; this.late = 0; this.nf = 25;
      }
    }
    _frame(now) {
      this._raf = requestAnimationFrame(this._frame);
      if (this.paused || this.lost || document.hidden || this.gl.isContextLost() || !this.progReady()) { this.last = 0; return; }
      const o = this.o, minDt = o.fps > 0 ? 1000 / o.fps - 1.5 : 0;
      if (this.last && now - this.last < minDt) return;
      const raw = this.last ? now - this.last : 0;
      const dt = this.last ? Math.min(raw / 1000, .1) : 0; this.last = now;
      this._adapt(raw, now);
      const dk = dt * (o.timeK > 0 ? o.timeK : 1);
      this.time += dt; this.age1 += dk;
      let mixK = 0;
      if (o.period > 0) {
        if (this.age2 < 0) { if (this.age1 > o.period) this.age2 = 0; }
        else { this.age2 += dk; if (this.age2 >= o.fade) { this.age1 = this.age2; this.age2 = -1; } else { const k = this.age2 / o.fade; mixK = k * k * (3 - 2 * k); } }
      }
      const gl = this.gl, c = this.canvas, t = this.time;
      const lim = this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
      const r = c.getBoundingClientRect(), want = o.pixelRatio > 0 ? o.pixelRatio : Math.min(2, root.devicePixelRatio || 1);
      const dpr = Math.min(want, Math.sqrt(o.maxPixels / Math.max(1, r.width * r.height)), lim / Math.max(1, r.width, r.height));
      const hold = root.__spaceHold && c.width > 1;                  // окно плавно растягивается — кадр растягивается вместе с ним
      const W = hold ? c.width : Math.max(1, Math.round(r.width * dpr)), H = hold ? c.height : Math.max(1, Math.round(r.height * dpr));
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      this._resize(W, H);
      if (raw) this._ms = this._ms ? this._ms * .9 + raw * .1 : raw;
      this.stats = { fps: this._ms ? 1000 / this._ms : 0, w: W, h: H, sw: this.rt.scene.w, sh: this.rt.scene.h, dpr };
      const { scene, a, b } = this.rt, draw = () => gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fb); gl.viewport(0, 0, scene.w, scene.h);
      const ins = Math.min(.6, Math.max(0, +o.inset || 0));
      if (ins > 0) { const y0 = Math.max(0, Math.floor(scene.h * ins) - 8); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, y0, scene.w, scene.h - y0); }
      let ph = -1;
      if (o.interlace && this.full <= 0) { this.phase ^= 1; ph = this.phase; } else if (this.full > 0) this.full--;
      const S = this.PS; S.use(); const U = S.U; root.GlowSky.bind(gl, this.sky, U);
      gl.uniform1f(U.uPhase, ph);
      gl.uniform2f(U.uRes, scene.w, scene.h); gl.uniform2f(U.uOff, o.offsetX, o.offsetY); gl.uniform1f(U.uTime, t);
      gl.uniform1f(U.uT1, this.age1); gl.uniform1f(U.uT2, Math.max(this.age2, 0)); gl.uniform1f(U.uMix, mixK);
      gl.uniform1f(U.uSize, o.size); gl.uniform1f(U.uTilt, o.tilt); gl.uniform1f(U.uRoll, o.roll); gl.uniform1f(U.uSpin, o.spin); gl.uniform1f(U.uSide, o.side >= 0 ? 1 : -1);
      gl.uniform1f(U.uOuter, o.diskOuter); gl.uniform1f(U.uThick, o.thickness); gl.uniform1f(U.uBright, o.bright); gl.uniform1f(U.uDust, o.dust); gl.uniform1f(U.uUnder, o.underside); root.GlowSky.set(gl, U, o); gl.uniform1f(U.uWarp, o.warp); gl.uniform1f(U.uGlow, o.dustGlow);
      gl.uniform3fv(U.uHot, hex(o.hot)); gl.uniform3fv(U.uWarm, hex(o.warm)); gl.uniform3fv(U.uDustCol, hex(o.dustColor));
      draw(); gl.disable(gl.SCISSOR_TEST);

      gl.bindFramebuffer(gl.FRAMEBUFFER, a.fb); gl.viewport(0, 0, a.w, a.h);
      this.PBr.use(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, scene.tex);
      gl.uniform1i(this.PBr.U.uTex, 0); gl.uniform2f(this.PBr.U.uPx, 1 / scene.w, 1 / scene.h); draw();
      this.PBl.use(); gl.uniform1i(this.PBl.U.uTex, 0);
      for (let k = 0; k < 2; k++) {
        const s = 1 + k * 1.5;
        gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb); gl.bindTexture(gl.TEXTURE_2D, a.tex); gl.uniform2f(this.PBl.U.uDir, s / a.w, 0); draw();
        gl.bindFramebuffer(gl.FRAMEBUFFER, a.fb); gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.uniform2f(this.PBl.U.uDir, 0, s / a.h); draw();
      }

      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
      const F = this.PF; F.use();
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, scene.tex); gl.uniform1i(F.U.uScene, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, a.tex); gl.uniform1i(F.U.uBloom, 1);
      gl.uniform2f(F.U.uRes, W, H); gl.uniform2f(F.U.uSceneRes, scene.w, scene.h); gl.uniform1f(F.U.uCubic, o.upscale && scene.w < W * .985 ? 1 : 0); gl.uniform1f(F.U.uSharp, Math.max(0, +o.sharp || 0)); gl.uniform1f(F.U.uTime, t); gl.uniform1f(F.U.uBloomK, o.bloom); gl.uniform1f(F.U.uDebris, o.debris);
      gl.uniform1f(F.U.uIns, ins); if (root.GlowSpaceFX) root.GlowSpaceFX.bind(gl, F.p, W, H);
      draw();
      gl.activeTexture(gl.TEXTURE0);
    }
  }

  GlowBlackHole.DEFAULTS = DEFAULTS;
  GlowBlackHole.VERSION = 9;   // 9: без «стены» пыли у камеры, чересстрочное обновление, авто-качество
  root.GlowBlackHole = GlowBlackHole;
  if (typeof module !== 'undefined' && module.exports) module.exports = GlowBlackHole;
})(typeof window !== 'undefined' ? window : globalThis);

/* ═════════════════════════════ GlowMilkyWay ═════════════════════════════ */
/* Версия для PianoStellar: отклик на клавиши и цвет из space-fx.js, кадр над клавишами (o.inset), дрейф и таймлапс ускоряются от игры (o.timeK).
   Источник: Black Hole/Project/lib.
   glow-milkyway.js — визуализация: Млечный Путь на весь холст с вращением камеры, зумом от всего неба до отдельных звёзд,
   и горизонтом (необязательно).
   Требует lib/sky.js (+ lib/sky-data.js). Использование:
     const mw = new GlowMilkyWay(container, { yaw, pitch, size, ... });  mw.set({...});  mw.destroy();  mw.stats
*/
(function (root) {
  'use strict';
  const DEFAULTS = Object.assign({}, root.GlowSky.defaults, {
    yaw: 0, pitch: 6, size: 1, drift: 0, bright: 1.1, mwInc: -25,
    proj: 0,          // 0 = авто (перспектива → широкоугольная «Панини» при отдалении), 2 = только перспектива, 4 = плоская карта неба, 5 = всегда «Панини»
    tl: 0, tlAbs: 0, lat0: 35, lst0: 17, tlSpeed: .4, lat: 35, lst: 17.8, tlGlow: 1, tlFrom: 0, tlTo: 0,   // таймлапс «с Земли»: скорость (звёздных часов в секунду), широта, звёздное время, засветка
    horizon: 0, ground: 0,     // земля под горизонтом (высота горизонта в градусах, вкл/выкл)
    resolution: 1, pixelRatio: 0, maxPixels: 8e6, fps: 30, powerPreference: 'high-performance', zIndex: 0
  });
  const U_LIST = ['uRes', 'uTime', 'uYaw', 'uPitch', 'uSize', 'uBright', 'uJit', 'uProj', 'uHorizon', 'uGround', 'uTl', 'uSkyRot', 'uTlGlow', 'uFade', 'uPx', 'uCy', 'uIns'].concat(root.GlowSky.UNIFORMS);
  const VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  const FS = `
precision highp float;
uniform vec2 uRes, uJit; uniform float uTime, uYaw, uPitch, uSize, uBright, uProj, uHorizon, uGround, uTl, uTlGlow, uFade, uCy, uIns; uniform mat3 uSkyRot;
${root.GlowSky.GLSL}
${(root.GlowSpaceFX && root.GlowSpaceFX.GLSL) || 'vec2 fxWarp(vec2 f){return vec2(0.);}vec3 fxLight(vec2 f){return vec3(0.);}vec3 fxGrade(vec3 c){return c;}float fxPulse(){return 1.;}'}
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
void main(){
  vec2 p = (gl_FragCoord.xy + fxWarp(gl_FragCoord.xy) + uJit - vec2(.5*uRes.x, uCy))/uRes.y;
  float k = 1.3*uSize, pr = length(p), r = pr/k;
  float a = radians(uPitch), b = -radians(uYaw);
  vec3 d; float pixRad;
  if (uProj > 3.5 && uProj < 4.5){
    // карта неба: плоская развёртка в галактических координатах (долгота по горизонтали, широта по вертикали), без округления
    float dph = 44.1/uSize;                                   // градусов на высоту экрана
    float Lm = uYaw - p.x*dph, Bm = uPitch + p.y*dph;
    if (abs(Bm) > 90.){ gl_FragColor = vec4(0., 0., 0., 1.); return; }
    vec3 gc = sk_rotY(vec3(0., 0., 1.), radians(uMwRot)), gn = vec3(0., 1., 0.);
    float ia = radians(uMwInc);
    gn = gn*cos(ia) + cross(gc, gn)*sin(ia);
    vec3 ge = cross(gc, gn);
    float cb = cos(radians(Bm));
    d = gc*cb*cos(radians(Lm)) + ge*cb*sin(radians(Lm)) + gn*sin(radians(Bm));
    pixRad = radians(dph)/uRes.y;
  } else {
    vec2 q = p/k;
    vec3 dr = normalize(vec3(p, k));                                     // обычная перспектива
    // «Панини»: широкий угол без круга и без растяжения углов — по горизонтали угол 2·atan(x/2), вертикали сохраняются прямыми
    float lon = 2.*atan(q.x/2.), S = 2./(1. + cos(lon)), lat = atan(q.y, S);
    vec3 dp = vec3(sin(lon)*cos(lat), sin(lat), cos(lon)*cos(lat));
    float w = uProj > 4.5 ? 1. : (uProj > 1.5 ? 0. : (uProj > .5 ? 0. : 1. - smoothstep(.3, .65, uSize)));   // авто: плавно к «Панини» при отдалении
    d = normalize(mix(dr, dp, w));
    pixRad = 1./(uRes.y*k)/mix(1., max(S*.75, 1.), w);
    d = vec3(d.x, d.y*cos(a) + d.z*sin(a), -d.y*sin(a) + d.z*cos(a));
    d = vec3(d.x*cos(b) + d.z*sin(b), d.y, -d.x*sin(b) + d.z*cos(b));
  }
  vec3 dh = d;                                                     // направление в системе горизонта (для земли)
  if (uTl > .5 && !(uProj > 3.5 && uProj < 4.5)) d = uSkyRot*d;     // таймлапс: небо повёрнуто по времени и широте
  vec3 col = mwSky(d, pixRad, uTime)*uBright;
  if (uTl > .5){
    float al = degrees(asin(clamp(dh.y, -1., 1.)));
    col *= mix(1., mix(.3, 1., smoothstep(-2., 22., al)), clamp(uTlGlow, 0., 1.));                    // поглощение в атмосфере у горизонта
    col += (vec3(.03, .05, .04)*exp(-max(al, 0.)/16.)*.5 + vec3(.085, .05, .022)*exp(-max(al, 0.)/11.))*uTlGlow*.3;   // плавный градиент без полос   // свечение атмосферы и засветка от городов
    d = dh;
  }
  if (uGround > .5){
    float alt = degrees(asin(clamp(dh.y, -1., 1.))), az = atan(d.x, d.z);
    float ridge = 2.4*(sk_fbm(vec3(az*3., 7.3, 1.), .02) - .5)*2. + .6*(sk_fbm(vec3(az*17., 3.1, 5.), .004) - .5)*2.;
    float hz = uHorizon + ridge, pdeg = degrees(pixRad);
    float g = 1. - smoothstep(-pdeg, pdeg, alt - hz);
    col += vec3(.03, .022, .014)*exp(-max(alt - hz, 0.)/5.)*.5;
    col *= 1. - g;
  }
  col *= uFade*fxPulse();
  col += fxLight(gl_FragCoord.xy);                                  // свет от нот — до тонмаппинга, как настоящий свет
  col = (col*(2.51*col + .03))/(col*(2.43*col + .59) + .14);
  float l = dot(col, vec3(.299, .587, .114));
  col = fxGrade(mix(vec3(l), col, .8));
  if (uIns > 0.) col *= smoothstep(0., .03, (gl_FragCoord.y/uRes.y - uIns)/(1. - uIns));
  vec2 v = gl_FragCoord.xy/uRes - .5;
  col *= 1. - .25*pow(length(v*vec2(1., 1.1))*1.25, 2.2);
  col += (h21(gl_FragCoord.xy + uJit + 37.) - .5)/255.;
  gl_FragColor = vec4(clamp(col, 0., 1.), 1.);
}`;

  // матрица «горизонт → небесная сфера карты»: широта lat (°), местное звёздное время lst (часы); настоящая астрономия (экваториальные → галактические координаты)
  const EQ2GAL = [[-0.0548755604, -0.8734370902, -0.4838350155], [0.4941094279, -0.4448296300, 0.7469822445], [-0.8676661490, -0.1980763734, 0.4559837762]];
  const mul = (A, B) => A.map((r, i) => B[0].map((_, j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  function skyT(lat, lst) {
    const f = lat * Math.PI / 180, t = lst * Math.PI / 12, sf = Math.sin(f), cf = Math.cos(f), st = Math.sin(t), ct = Math.cos(t);
    const Pv = [[1, 0, 0], [0, 0, 1], [0, 1, 0]];                         // (x,y,z) мира → (восток, север, верх)
    const B = [[0, -sf, cf], [-1, 0, 0], [0, cf, sf]];                     // (юг у экватора, запад, полюс)
    const D = [[1, 0, 0], [0, -1, 0], [0, 0, 1]], Rz = [[ct, -st, 0], [st, ct, 0], [0, 0, 1]];
    const Pm = [[0, -1, 0], [0, 0, 1], [1, 0, 0]];                         // галактические → оси карты
    return mul(Pm, mul(EQ2GAL, mul(Rz, mul(D, mul(B, Pv)))));
  }
  const tr = A => A[0].map((_, j) => A.map(r => r[j]));
  // abs — настоящее небо для широты и звёздного времени; иначе — «относительно»: в момент включения картинка не меняется, дальше небо вращается вокруг полюса мира
  function skyRot(lat, lst, abs, lat0, lst0) {
    const T = abs ? skyT(lat, lst) : mul(skyT(lat, lst), tr(skyT(lat0, lst0)));
    return new Float32Array([T[0][0], T[1][0], T[2][0], T[0][1], T[1][1], T[2][1], T[0][2], T[1][2], T[2][2]]);
  }

    class GlowMilkyWay {
    constructor(container, opts = {}) {
      this.el = container; this.o = Object.assign({}, DEFAULTS, opts);
      this.time = 0; this.last = 0; this.dead = false; this.lost = false; 
      this._frame = this._frame.bind(this);
      this._mkCanvas(); this._raf = requestAnimationFrame(this._frame);
    }
    _mkCanvas() {
      const c = this.canvas = document.createElement('canvas');
      const pos = this.el === document.body ? 'fixed' : 'absolute';
      c.style.cssText = `position:${pos};left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:${this.o.zIndex}`;
      this.el.insertBefore(c, this.el.firstChild);
      c.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
      c.addEventListener('webglcontextrestored', () => this._init());
      this._init();
    }
    _init() {
      const gl = this.gl = this.canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: this.o.powerPreference });
      if (!gl) throw new Error('GlowMilkyWay: WebGL недоступен');
      // шейдер собирается в фоне (KHR_parallel_shader_compile): пока драйвер работает, кадры пропускаются, страница не стоит
      const PAR = gl.getExtension('KHR_parallel_shader_compile');
      const mk = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); return s; };
      const vs = mk(gl.VERTEX_SHADER, VS), fs = mk(gl.FRAGMENT_SHADER, root.GlowSky.prelude(gl) + FS);
      const pr = this.prog = gl.createProgram(); gl.attachShader(pr, vs); gl.attachShader(pr, fs); gl.bindAttribLocation(pr, 0, 'p'); gl.linkProgram(pr);
      this.U = {}; this._ok = false;
      this._done = () => {
        if (this._ok) return true;
        if (PAR && !gl.getProgramParameter(pr, PAR.COMPLETION_STATUS_KHR)) return false;
        if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) {
          if (gl.isContextLost()) return false;
          this.broken = true;
          throw new Error('GlowMilkyWay: шейдер не собрался — ' + ((!gl.getShaderParameter(fs, gl.COMPILE_STATUS) && gl.getShaderInfoLog(fs)) || (!gl.getShaderParameter(vs, gl.COMPILE_STATUS) && gl.getShaderInfoLog(vs)) || gl.getProgramInfoLog(pr)));
        }
        U_LIST.forEach(n => { this.U[n] = gl.getUniformLocation(pr, n); }); this._ok = true; return true;
      };
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096; this.lost = false; this.last = 0; this.sky = root.GlowSky.init(gl);
    }
    // Самый дальний зум: дальше экран вышел бы за край сферы неба (появился бы чёрный круг). Считается по текущему размеру кадра и проекции.
    minSize() {
      const r = this.canvas.getBoundingClientRect(); if (!r.width || !r.height) return .03;
      const asp = r.width / r.height, pj = this.o.proj;
      if (pj > 3.5 && pj < 4.5) return 44.1 / Math.min(360 / asp, 200);                // карта: по ширине не больше 360°
      if (pj > .5 && pj < 2.5) return .2;                                               // обычная перспектива: дальше картинка слишком растянута
      // «Панини»: по горизонтали видно до ±110°, по вертикали до ±70°
      const xl = 2 * Math.tan(55 * Math.PI / 180), yl = Math.tan(70 * Math.PI / 180);
      return Math.max(.5 * asp / (1.3 * xl), .5 / (1.3 * yl)) * 1.002;
    }
    set(opts) {
      const tlWas = this.o.tl;
      Object.assign(this.o, opts);
      if (opts.tl && !tlWas && !('tlAbs' in opts)) { this.o.tlAbs = 0; this.o.lat0 = this.o.lat; this.o.lst0 = this.o.lst; }   // ручное включение: картинка остаётся как была
      if ('size' in opts || 'proj' in opts) this.o.size = Math.max(this.o.size, this.minSize());
      return this;
    }
    destroy() { this.dead = true; cancelAnimationFrame(this._raf); this.canvas.remove(); const e = this.gl && this.gl.getExtension('WEBGL_lose_context'); e && e.loseContext(); }
    progReady() { if (this.broken || !this._done) return false; try { return this._done(); } catch (e) { console.error(e); return false; } }
    isReady() { return this.progReady() && !!(this.sky && this.sky.ready); }
    _size(scale) {
      const o = this.o, r = this.canvas.getBoundingClientRect();
      const want = (o.pixelRatio > 0 ? o.pixelRatio : Math.min(2, root.devicePixelRatio || 1)) * o.resolution * scale;
      const cap = scale > 1 ? 24e6 : o.maxPixels;
      const k = Math.min(want, Math.sqrt(cap / Math.max(1, r.width * r.height)), this.maxTex / Math.max(1, r.width, r.height));
      return { W: Math.max(1, Math.round(r.width * k)), H: Math.max(1, Math.round(r.height * k)), k };
    }
    // рисует кадр (или полосу кадра y0..y1) в текущий размер холста
    _draw(W, H, ex, y0, y1) {
      const gl = this.gl, o = this.o, U = this.U;
      gl.viewport(0, 0, W, H); gl.useProgram(this.prog);
      if (y0 !== undefined) { gl.enable(gl.SCISSOR_TEST); gl.scissor(0, y0, W, y1 - y0); } else gl.disable(gl.SCISSOR_TEST);
      gl.uniform2f(U.uRes, W, H); gl.uniform2f(U.uJit, ex.jx || 0, ex.jy || 0); gl.uniform1f(U.uTime, this.time);
      const ins = Math.min(.6, Math.max(0, +o.inset || 0));
      gl.uniform1f(U.uIns, ins); gl.uniform1f(U.uCy, .5 * H * (1 + ins));
      if (root.GlowSpaceFX) root.GlowSpaceFX.bind(gl, this.prog, W, H);
      gl.uniform1f(U.uYaw, o.yaw); gl.uniform1f(U.uPitch, o.pitch); gl.uniform1f(U.uSize, o.size); gl.uniform1f(U.uBright, o.bright);
      gl.uniform1f(U.uProj, o.proj); gl.uniform1f(U.uHorizon, o.horizon); gl.uniform1f(U.uGround, o.ground ? 1 : 0);
      gl.uniform1f(U.uPx, Math.max(1, W / Math.max(1, this.canvas.getBoundingClientRect().width)));   // пикселей холста на пиксель экрана: звёзды держат размер на экране при любом лимите холста
      gl.uniform1f(U.uFade, o.tl && o.tlTo > o.tlFrom ? Math.min(ss(0, .6, o.lst - o.tlFrom), ss(0, .6, o.tlTo - o.lst)) : 1); gl.uniform1f(U.uTl, o.tl ? 1 : 0); gl.uniform1f(U.uTlGlow, o.tlGlow);
      if (o.tl) gl.uniformMatrix3fv(U.uSkyRot, false, skyRot(o.lat, o.lst, o.tlAbs, o.lat0, o.lst0));
      root.GlowSky.set(gl, U, ex.hq ? Object.assign({}, o, { hq: 1 }) : o); root.GlowSky.bind(gl, this.sky, U);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disable(gl.SCISSOR_TEST);
    }
    _frame(now) {
      this._raf = requestAnimationFrame(this._frame);
      if (this.dead || this.paused || this.lost || document.hidden || this.gl.isContextLost() || !this.progReady()) { this.last = 0; return; }
      const o = this.o, minDt = o.fps > 0 ? 1000 / o.fps - 1.5 : 0;
      if (this.last && now - this.last < minDt) return;
      const raw = this.last ? now - this.last : 0, dt = raw ? Math.min(raw / 1000, .1) : 0; this.last = now;
      this.time += dt;
      if (this.o.size < this.minSize()) this.o.size = this.minSize();
      const dk = dt * (o.timeK > 0 ? o.timeK : 1);                 // от игры небо плывёт быстрее (время копится — без скачков)
      if (o.drift) o.yaw += o.drift * dk;
      if (o.tl && o.tlSpeed) {
        o.lst += o.tlSpeed * dk;                                   // время идёт по кругу внутри выбранного окна — Млечный Путь остаётся в кадре
        if (o.tlTo > o.tlFrom) { if (o.lst > o.tlTo || o.lst < o.tlFrom) o.lst = o.tlFrom + ((o.lst - o.tlFrom) % (o.tlTo - o.tlFrom) + (o.tlTo - o.tlFrom)) % (o.tlTo - o.tlFrom); }
        else o.lst = (o.lst % 24 + 24) % 24;
      }
      if (raw) this._ms = this._ms ? this._ms * .9 + raw * .1 : raw;
      const c = this.canvas; let { W, H, k } = this._size(1);
      if (root.__spaceHold && c.width > 1) { W = c.width; H = c.height; }   // окно плавно растягивается — кадр растягивается вместе с ним
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      // браузер может молча уменьшить буфер слишком большого холста — тогда рендерим в его настоящий размер, иначе видна только часть кадра (камера «уезжает»)
      for (let n = 0; n < 4 && (this.gl.drawingBufferWidth < c.width || this.gl.drawingBufferHeight < c.height); n++) {
        const q = Math.min(this.gl.drawingBufferWidth / c.width, this.gl.drawingBufferHeight / c.height) * .98;
        c.width = Math.max(1, Math.floor(c.width * q)); c.height = Math.max(1, Math.floor(c.height * q));
      }
      W = c.width; H = c.height;
      this.stats = { fps: this._ms ? 1000 / this._ms : 0, w: W, h: H, sw: W, sh: H, dpr: k };
      const ins = Math.min(.6, Math.max(0, +o.inset || 0));
      if (ins > 0) {
        const y0 = Math.max(0, Math.floor(H * ins) - 2), gl = this.gl;
        gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, W, y0); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.SCISSOR_TEST);
        this._draw(W, H, {}, y0, H);
      } else this._draw(W, H, {});
    }
  }
  GlowMilkyWay.DEFAULTS = DEFAULTS;
  GlowMilkyWay.SCENES = [
    { name: 'Как на фото (широкоугольный)', opts: { yaw: 0, pitch: 12, size: .4, proj: 5, mwInc: 38, ground: 0, horizon: -34, mwWarm: .9, mwCore: 2.1, starSoft: .9, stars: 1.1, starDensity: 1.6, nebula: 1.15 } },
    { name: 'Вся полоса на весь экран (карта)', opts: { proj: 4, yaw: 0, pitch: 0, size: .1, mwInc: 0, mwRot: 0, ground: 0, starDensity: 1.3 } },
    { name: 'Центр галактики (крупно)', opts: { yaw: 0, pitch: 6, size: 1, mwInc: -25 } },
    { name: 'Стрелец и Скорпион', opts: { yaw: -5, pitch: 10, size: .8, mwInc: 0 } },
    { name: 'Лебедь', opts: { yaw: 80, pitch: 2, size: 1.3, mwInc: 0 } },
    { name: 'Киль и Южный Крест', opts: { yaw: -65, pitch: 0, size: 1.3, mwInc: 0 } },
    { name: 'Орион', opts: { yaw: -150, pitch: -15, size: 1.2, mwInc: 0 } },
    { name: 'Андромеда', opts: { yaw: 121, pitch: -21, size: 3, mwInc: 0 } },
    { name: 'Магеллановы облака', opts: { yaw: -70, pitch: -38, size: .9, mwInc: 0 } },
    { name: 'Всё небо', opts: { yaw: 0, pitch: 0, size: .115, mwInc: -30 } },
    { name: 'Звёздное поле', opts: { yaw: 2, pitch: 1, size: 8, mwInc: 0 } }
  ];
  GlowMilkyWay.skyRot = skyRot;
  GlowMilkyWay.SCENES.push({ name: 'Таймлапс с Земли (ночь над горизонтом)', opts: { tl: 1, tlAbs: 1, tlSpeed: .5, lat: -30, lst: 17, tlFrom: 0, tlTo: 0, yaw: 180, pitch: 27, size: .5, proj: 2, fps: 60, mwInc: 0, mwRot: 0, ground: 1, horizon: 0, tlGlow: 1, mwWarm: .9, mwCore: 1.4, stars: 1.2, starDensity: 1.5, starSoft: .85, nebula: 1.1 } });
  root.GlowMilkyWay = GlowMilkyWay;
})(window);

/* ═════════════════════════════ GlowSpace ═════════════════════════════ */
/* glow-space.js — космические фоны PianoStellar: 11 сцен GlowCosmos, чёрная дыра и Млечный Путь (настоящее небо Gaia + HYG)
   в одном переключателе. Фон живёт сам по себе: пианино о нём не знает, фон только читает звучащие ноты, их силу и цвет.

   Отклик на клавиши (общий для всех сцен, space-fx.js): от удара по клавише расходится волна, которая искривляет картинку;
   над звучащей нотой поднимается столб света её цвета; картинка «дышит» на сильных ударах; игра разгоняет время сцены
   и раскачивает её ручки (свечение, вспышки, течения). Чёрная дыра медленно облетается камерой, у неба и дыры — камера мышью.

   Подключение (после piano.js; GlowSpaceFX, GlowCosmos со сценами, GlowSky и движки дыры и неба — выше в space.js):
     const space = new GlowSpace(piano, { neon, storageKey: 'pianostellar.space', after: backdrop.canvas });
     space.go('03-nebula'); space.go('bh'); space.go('mw'); space.go(null);
     space.set({ exposure: 1.2, frame: 1 });  space.setFx({ waves: .8 });  space.setGrade({ hue: 30 });
     space.setOpt('bh', { tilt: 20 });  space.setView('mw', 2);  space.setKnob(0, 1.5);
   Данные неба (sky-data.js — 8,9 МБ) подгружаются только когда выбрана дыра или Млечный Путь.
*/
(function (root) {
  'use strict';
  let QS = '';
  const BASE = (() => {
    try { const s = document.currentScript && document.currentScript.src; if (s) { QS = (s.match(/\?[^#]*/) || [''])[0]; return s.replace(/[?#].*$/, '').replace(/[^/]*$/, ''); } } catch (e) {}
    return 'space/';
  })();
  const FX = root.GlowSpaceFX;
  const TH = (id) => (root.GlowSpaceThumbs || {})[id] || '';                       // превью сцен вшиты в конец space.js

  const SKY = {
    bh: { id: 'bh', n: 1, name: 'Чёрная дыра', cat: 'sky', desc: 'Камера медленно облетает дыру: тень, кольцо фотонов, вращающийся диск, Млечный Путь позади',
      about: 'Лучи трассируются в поле тяготения: тень и кольцо фотонов, объёмный аккреционный диск с пылью, допплеровское усиление; позади — настоящее небо (карта Gaia, 108 тыс. звёзд HYG).',
      pal: ['#ff7a1f', '#ffb35c', '#fff1d6', '#9fb8ff'] },
    mw: { id: 'mw', n: 2, name: 'Млечный Путь', cat: 'sky', desc: 'Настоящее небо: пылевые разломы, туманности и россыпь звёзд — зум до отдельных звёзд, таймлапс с Земли',
      about: 'Карта NASA SVS «Deep Star Maps 2020» (Gaia DR2) и каталог HYG v4.1: 108 тыс. звёзд на своих местах с настоящей яркостью и цветом, слабые звёзды достраиваются при зуме.',
      pal: ['#7fa6ff', '#c9d6ff', '#ffe2b8', '#ff9fb0'] }
  };
  const CATS = { sky: 'Небо', astro: 'Астрофизика', fluid: 'Флюиды и хаос', quant: 'Квант и оптика' };
  // какие ручки сцены «дышат» от игры: [номер, сила]. Ручки скорости (умножают время сцены) не трогаем — картинка прыгала бы
  const KREACT = {
    '03-nebula': [[2, 1.6], [0, .45]], '04-cosmic-web': [[1, 1.2], [0, .5]], '06-bioluminescence': [[1, .8], [2, 1.2]],
    '09-smoke-godrays': [[0, 1.2], [2, .4]], '10-swarm': [[0, .7], [2, 1.5]], '19-grav-waves': [[0, 1.5], [2, .6]],
    '20-quantum-foam': [[2, 2.5], [0, .6]], '21-stellar-nursery': [[1, 1.5], [0, .6]], '23-helium-caustics': [[1, 1.2]],
    '24-core-collapse': [[1, .6], [2, .12]], '32-qcd-vacuum': [[2, 1.5], [3, .5]]
  };
  // виды чёрной дыры (из Black Hole/Project/scenes.js)
  const BH_VIEWS = [
    { name: 'Классика', opts: { tilt: 8, size: 1 } },
    { name: 'Ребром', opts: { tilt: 1, size: .9, spin: .5 } },
    { name: 'Сверху', opts: { tilt: 34, size: .95, roll: 0, offsetY: 0 } },
    { name: 'Только звёзды', opts: { tilt: 8, stars: 1, nebula: 0, haze: 0 } },
    { name: 'Чёрный космос', opts: { tilt: 8, stars: 0, nebula: 0, haze: 0 } }
  ];
  const BH_SECTIONS = [
    ['Вид', [['tilt', 'Наклон', -75, 75, 1], ['roll', 'Крен', -180, 180, 1], ['offsetX', 'Сдвиг по X', -1.5, 1.5, .01], ['offsetY', 'Сдвиг по Y', -1.5, 1.5, .01]]],
    ['Диск', [['size', 'Размер', .3, 3, .05], ['spin', 'Вращение', 0, 3, .05], ['warp', 'Волнистость', 0, 1, .05], ['dust', 'Пыль', 0, 2, .05], ['dustGlow', 'Свечение пыли', 0, 2, .05], ['thickness', 'Толщина', .3, 3, .05]]],
    ['Картинка дыры', [['bright', 'Яркость', .5, 2, .05], ['bloom', 'Свечение', 0, 1.5, .05]]]
  ];
  const BH_COLORS = [['hot', 'Горячий'], ['warm', 'Тёплый'], ['dustColor', 'Пыль']];
  const MW_SECTIONS = [
    ['Камера', [['pitch', 'Наклон', -89, 89, 1], ['yaw', 'Поворот', -360, 360, 1], ['size', 'Зум (до ×300)', .1, 300, .01, 'log'], ['drift', 'Дрейф, °/с', -6, 6, .05], ['bright', 'Экспозиция', .3, 3, .05]]],
    ['Объектив', [['proj', 'Проекция', 'select', [[0, 'Авто: обычный → широкоугольный'], [5, 'Широкоугольный «Панини»'], [2, 'Обычная перспектива'], [4, 'Плоская карта неба']]], ['ground', 'Земля под горизонтом', 'toggle'], ['horizon', 'Высота горизонта, °', -60, 30, .5]]],
    ['Таймлапс с Земли', [['tl', 'Вращение неба (как с Земли)', 'toggle'], ['tlSpeed', 'Скорость, часов неба в секунду', .0005, 12, .001, 'log'], ['lat', 'Широта наблюдателя, °', -90, 90, 1], ['tlFrom', 'Показывать с, ч', 0, 24, .25], ['tlTo', 'Показывать до, ч (0 и 0 — по кругу)', 0, 24, .25], ['tlGlow', 'Атмосфера и засветка', 0, 3, .05]]]
  ];
  // что из настроек — «качество» (не сбрасывается сменой вида)
  const QKEYS = ['resolution', 'pixelRatio', 'maxPixels', 'fps', 'steps', 'auto', 'minRes', 'upscale', 'interlace'];

  const DEFAULTS = {
    scene: null,
    knobs: {},                                                         // ручки сцен GlowCosmos: { id: [k0, k1, …] }
    pic: { exposure: 1, bloom: 1, tint: 0, vignette: 1, grain: 1, speed: 1 },
    bhView: 0, bh: {},                                                 // вид дыры и свои правки поверх него
    mwView: 0, mw: {},
    motion: { amount: 1, speed: 1 },                                   // облёт дыры камерой (0 — неподвижно)
    cam: { on: 1, sens: 1, smooth: .75 },                              // камера мышью (дыра и небо): ЛКМ по фону — поворот, колесо — зум
    fx: { react: 1, light: .5, waves: .55, glint: 0, pulse: .45, tempo: .5, knobs: .6, waveSpeed: 1, color: 'note', custom: '#64d8cb' },
    grade: { hue: 0, sat: 1, con: 1, tint: '#ff9a3c', tintK: 0, noteTint: 0 },
    perf: { auto: 1, resolution: 1, fps: 60, upscale: 1, steps: 340, bhFps: 45, interlace: 0, preset: 'high', ss: 1, sharp: .3 },   // по умолчанию — «Высокое»   // дыра — как в исходном проекте: 30 к/с, чересстрочно (диск вращается медленно — разницы не видно)
    frame: 1,                                                          // 1 — кадр над клавишами, 0 — на весь экран
    notes: 0,                                                          // 1 — ноты в цветах сцены
    show: 0                                                            // смена сцен сама, через N секунд (0 — нет)
  };
  const clone = (o) => JSON.parse(JSON.stringify(o));
  // пресеты качества фона. ss — суперсэмплинг (сцена считается крупнее экрана и сжимается — ровные края без ряби),
  // sharp — резкость после увеличения. «Максимум» — для мощных ПК: без снижения разрешения, 1,5× сглаживание, дыра 60 к/с
  const QP = {
    eco:      { auto: 1, resolution: .75, fps: 30, bhFps: 24, interlace: 1, steps: 180, sharp: .35, ss: 1, upscale: 1 },
    balanced: { auto: 1, resolution: 1, fps: 60, bhFps: 30, interlace: 1, steps: 280, sharp: .3, ss: 1, upscale: 1 },
    high:     { auto: 1, resolution: 1, fps: 60, bhFps: 45, interlace: 0, steps: 340, sharp: .3, ss: 1, upscale: 1 },
    max:      { auto: 1, resolution: 1, fps: 60, bhFps: 60, interlace: 0, steps: 450, sharp: .3, ss: 1.5, upscale: 1 }
  };
  // что следует из пресета: нижняя граница авто-качества, доля разрешения дыры, потолок холста, старт с полного разрешения
  const QX = {
    eco:      { minRes: .3, minResB: .4, bhBase: .6, maxPix: 2.5e6, startFull: false, floorC: .3, floorB: .4 },
    balanced: { minRes: .45, minResB: .55, bhBase: .75, maxPix: 4.2e6, startFull: false, floorC: .3, floorB: .5 },
    high:     { minRes: .65, minResB: .7, bhBase: 1, maxPix: 8e6, startFull: true, floorC: .55, floorB: .7 },
    max:      { minRes: 1, minResB: 1, bhBase: 1, maxPix: 16e6, startFull: true, floorC: 1, floorB: 1 },   // ниже родного разрешения — никогда
    custom:   { minRes: .45, minResB: .55, bhBase: .85, maxPix: 8e6, startFull: true, floorC: .4, floorB: .55 }
  };
  const hex3 = (h) => { const n = parseInt(String(h).slice(1), 16) || 0; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  const lin = (c) => c.map((v) => Math.pow(v, 2.2));

  const scripts = {};
  const loadScript = (src) => scripts[src] || (scripts[src] = new Promise((res, rej) => {
    const e = document.createElement('script'); e.src = src + QS; e.async = false;
    e.onload = res; e.onerror = () => { delete scripts[src]; rej(new Error('GlowSpace: не загрузился ' + src)); };
    document.head.appendChild(e);
  }));

  class GlowSpace {
    constructor(piano, opts = {}) {
      this.piano = piano; this.neon = opts.neon || null; piano.space = this;
      this.key = opts.storageKey || null; this.base = opts.base || BASE;
      this.onChange = opts.onChange || null; this.onError = opts.onError || null;
      this.D = clone(DEFAULTS);
      const o = this.o = clone(this.D);
      if (this.key) try {
        const sv = JSON.parse(localStorage.getItem(this.key)) || {};
        for (const k in o) if (k in sv) o[k] = (o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) ? Object.assign(o[k], sv[k]) : sv[k];
      } catch (e) {}
      const L = this.layer = document.createElement('div');
      L.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:0;transition:opacity .9s ease';
      if (opts.after && opts.after.parentNode) opts.after.after(L); else document.body.prepend(L);
      this.cosmos = null; this.sky = null; this.olds = []; this.cur = null; this._palOn = false; this._tok = 0;
      this.kmod = [1, 1, 1, 1]; this.E = 0; this.pulse = 0; this.mt = 0; this.rip = []; this._tOn = new Float32Array(128).fill(-1);
      this._ntc = [1, 1, 1];
      // фон уступает пианино: средний кадр всего приложения, частота экрана, уровень уступки (0 — нет, 1 — 45 к/с, 2 — 30 к/с)
      this.appMs = 0; this.hz = 0; this._hzT = 0; this.yl = 0; this._pT = 0; this._fT = 0; this._ylLock = 0; this._ylUp = 0;
      this._tick = this._tick.bind(this); this._last = 0; this._raf = requestAnimationFrame(this._tick);
      this._camInit();
      if (!o.fx.v2) { o.fx.glint = 0; o.fx.v2 = 1; }                    // светящаяся дуга от ударов убрана (по просьбе); вернуть — «Блик на волне»
      if (!o.perf.qv) { o.perf.qv = 1; if (!o.perf.preset || o.perf.preset === 'balanced') Object.assign(o.perf, QP.high, { preset: 'high' }); }   // качество выше: прежние «обычные» настройки → «Высокое»
      if (o.scene && !this.entry(o.scene)) o.scene = null;
      if (o.scene) this.go(o.scene);
      this._showT = setInterval(() => this._slide(), 1000); this._showAt = 0;
    }

    /* ---------- каталог ---------- */
    get list() {
      if (!this._list) {
        const C = root.GlowCosmos, cat = (C && C.catalog) || [];
        this._list = [SKY.bh, SKY.mw].map((s) => Object.assign({}, s, { thumb: TH(s.id), knobs: [] }))
          .concat(cat.map((s) => Object.assign({ thumb: TH(s.id) }, s)));
      }
      return this._list;
    }
    get categories() { return CATS; }
    // фон уступает пианино: 0 — нет, иначе текст для строки качества
    get yieldText() { return this.yl ? 'фон ' + this._fps(this.kind) + ' к/с, чтобы пианино шло ровно' : (this.pressure ? 'фон снижает разрешение, чтобы пианино шло ровно' : ''); }
    entry(id) { return id ? this.list.find((s) => s.id === id) || null : null; }
    get scene() { return this.cur; }
    get current() { return this.entry(this.cur); }
    get kind() { return !this.cur ? null : (SKY[this.cur] ? this.cur : 'cosmos'); }
    get loading() {
      if (!this.cur) return false;
      if (SKY[this.cur]) return !this.sky || this.sky.kind !== this.cur || !this.sky.shown;
      return !this.cosmos || this.cosmos.loading;
    }
    get knobs() { const s = this.current; return s && s.knobs && s.knobs.length ? (this.o.knobs[s.id] || s.knobs.map((k) => k[3])).slice() : []; }
    get stats() {
      const s = this.sky && this.sky.kind === this.cur ? this.sky.inst.stats : (this.cosmos ? this.cosmos.stats : null);
      return s || null;
    }
    // доля высоты экрана снизу, закрытая клавишами (кадр строится выше)
    keyFrac() {
      const p = this.piano, el = p.el; if (!el) return 0;
      const r = el.getBoundingClientRect(), top = r.top + Math.max(0, (p.h || r.height) - (p.kh || r.height));
      return Math.min(.6, Math.max(0, (innerHeight - top) / Math.max(1, innerHeight)));
    }
    inset() { return this.o.frame * this.keyFrac(); }

    /* ---------- переключение ---------- */
    go(id) {
      if (id && !this.entry(id)) id = null;
      this.cur = id; this.o.scene = id; this.save(); this._showAt = performance.now();
      clearTimeout(this._offT);
      if (!id) {                                                      // выключить: слой тает, потом всё освобождается
        this.layer.style.opacity = '0';
        this._offT = setTimeout(() => { if (!this.cur) { this._killCosmos(); this._killSky(); this.olds.forEach((x) => this._killSkyOne(x)); this.olds = []; this.layer.style.opacity = '1'; } }, 950);
        this._notes(); this._emit(false); return this;
      }
      this.layer.style.opacity = '1';
      this._pT = 0; this.appMs = 0; if (this.yl) { this.yl = 0; this._fpsAll(); }     // новая сцена — снова с полной частотой
      if (SKY[id]) this._goSky(id); else this._goCosmos(id);
      this._notes(); this._camSync();
      return this;
    }
    step(d) {
      const L = this.list; if (!L.length) return this;
      const i = L.findIndex((s) => s.id === this.cur);
      return this.go(L[((i < 0 ? (d > 0 ? -1 : 0) : i) + d + L.length) % L.length].id);
    }
    _goCosmos(id) {
      const knobs = this.o.knobs[id] || null;
      if (!this.cosmos) {
        try {
          this.cosmos = new root.GlowCosmos(this.layer, Object.assign({}, this.o.pic, this._perf('cosmos'), { tint: 0, scene: id, knobs, inset: this.inset(),
            onScene: (def) => { if (def.id === this.cur) { this._fadeSky(); this._emit(false); } },
            onError: (e) => this._err(e) }));
          this.cosmos.kmod = this.kmod;
          const top = this.sky && this.sky.div;                   // холсты сцен — под дырой/небом: новая сцена проявляется, когда старое небо гаснет
          if (top) this.layer.appendChild(top);
        } catch (e) { this._err(e); }
      } else {
        const same = this.cosmos.scene === id && !this.cosmos.loading;
        this.cosmos.set({ scene: id, knobs });
        if (same) this._fadeSky();
      }
      this._emit(this.loading);
    }
    _goSky(kind) {
      const S = this.sky;
      if (S && S.kind === kind) {                                     // это небо уже есть (например, вернулись до конца перехода)
        S.div.style.opacity = '1'; S.shown = true; clearTimeout(S.killT);
        this.layer.appendChild(S.div);
        clearTimeout(this._killT); this._killT = setTimeout(() => { if (this.cur === kind) this._killCosmos(); }, 1100);
        this._emit(false); return;
      }
      const tok = ++this._tok, def = SKY[kind];
      this._emit(true);
      loadScript(this.base + 'sky-data.js')
        .then(() => {
          if (tok !== this._tok || this.cur !== kind) return;
          const div = document.createElement('div');
          div.style.cssText = 'position:absolute;inset:0;opacity:0;transition:opacity .9s ease';
          this.layer.appendChild(div);
          let inst;
          try { inst = kind === 'bh' ? new root.GlowBlackHole(div, this._bhOpts()) : new root.GlowMilkyWay(div, this._mwOpts()); }
          catch (e) { div.remove(); this._err(e); return; }
          if (this.sky) this.olds.push(this.sky);
          const N = this.sky = { kind, inst, div, shown: false };
          let t0 = 0;
          const wait = () => {                                        // проявляем, когда шейдер собран (в фоне) и небо загрузилось — без «пустого» кадра
            if (this.sky !== N) return;
            const pr = inst.progReady ? inst.progReady() : true;
            if (pr && !t0) t0 = performance.now();
            if (inst.broken) { this._err(new Error('Фон «' + def.name + '» не собрался')); return; }
            if (pr && ((inst.sky && inst.sky.ready) || performance.now() - t0 > 5000)) {
              requestAnimationFrame(() => requestAnimationFrame(() => {
                if (this.sky !== N) return;
                div.style.opacity = '1'; N.shown = true; this._emit(false);
                clearTimeout(this._killT);
                this._killT = setTimeout(() => {
                  if (this.sky !== N) return;
                  if (this.cur === kind) this._killCosmos();
                  this.olds.forEach((x) => this._killSkyOne(x)); this.olds = [];
                }, 1000);
              }));
            } else setTimeout(wait, 80);
          };
          wait(); this._camSync();
        }, (e) => { if (tok === this._tok) this._err(e); });
    }
    _fadeSky() {                                                      // новая сцена GlowCosmos готова — небо и дыра тают над ней
      const S = this.sky; if (!S) return;
      S.div.style.opacity = '0'; S.shown = false;
      clearTimeout(S.killT); S.killT = setTimeout(() => { if (this.sky === S && this.kind === 'cosmos') { this._killSkyOne(S); this.sky = null; } }, 1000);
      this.olds.forEach((x) => { x.div.style.opacity = '0'; });
      setTimeout(() => { if (this.kind === 'cosmos') { this.olds.forEach((x) => this._killSkyOne(x)); this.olds = []; } }, 1000);
    }
    _killSkyOne(S) { if (!S) return; clearTimeout(S.killT); try { S.inst.destroy(); } catch (e) {} S.div.remove(); }
    _killSky() { this._killSkyOne(this.sky); this.sky = null; }
    _killCosmos() { if (this.cosmos) this.cosmos.destroy(); this.cosmos = null; }

    /* ---------- настройки ---------- */
    // пресет качества целиком (eco, balanced, high, max)
    setPreset(name) {
      if (!QP[name]) return this;
      Object.assign(this.o.perf, QP[name], { preset: name });
      this._perfAll(); this.save(); return this;
    }
    get qx() { return QX[this.o.perf.preset] || QX.custom; }
    _perfAll() {
      if (this.cosmos) { this.cosmos.set(this._perf('cosmos')); if (this.qx.startFull && this.cosmos.cur) this.cosmos.cur.scale = this.cosmos.o.resolution; }
      for (const S of [this.sky, ...this.olds]) if (S) S.inst.set(this._perf(S.kind));
    }
    set(opts) {                                                       // картинка, качество, кадр, цвет нот, смена сцен
      const o = this.o, pic = {}; let perf = false;
      for (const k in opts) {
        if (k in o.pic) { o.pic[k] = +opts[k]; if (k !== 'tint') pic[k] = o.pic[k]; }
        else if (k === 'preset') { this.setPreset(opts[k]); }
        else if (k in o.perf) { o.perf[k] = +opts[k]; o.perf.preset = 'custom'; perf = true; }   // ручная правка — уже свой набор
        else if (k === 'frame') o.frame = +opts[k];
        else if (k === 'notes') { o.notes = opts[k] ? 1 : 0; this._notes(); }
        else if (k === 'show') { o.show = +opts[k]; this._showAt = performance.now(); }
      }
      if (this.cosmos && Object.keys(pic).length) this.cosmos.set(pic);
      if (perf) this._perfAll();
      if (this.sky && 'exposure' in pic) this.sky.inst.set(this.sky.kind === 'bh' ? { bright: this.val('bh', 'bright') * pic.exposure } : { bright: this.val('mw', 'bright') * pic.exposure });
      this.save(); return this;
    }
    setFx(opts) { Object.assign(this.o.fx, opts); this.save(); return this; }
    setGrade(opts) { Object.assign(this.o.grade, opts); this.save(); return this; }
    setMotion(opts) { Object.assign(this.o.motion, opts); this.save(); return this; }
    setCam(opts) { Object.assign(this.o.cam, opts); this.save(); return this; }
    resetPicture() { this.o.pic = clone(this.D.pic); this.o.grade = clone(this.D.grade); if (this.cosmos) this.cosmos.set(Object.assign({}, this.o.pic, { tint: 0 })); this._skyRefresh(); this.save(); return this; }
    resetFx() { this.o.fx = clone(this.D.fx); this.save(); return this; }
    setKnob(i, v) {
      const s = this.current; if (!s || !s.knobs || !s.knobs.length) return this;
      const k = this.knobs; k[i] = +v; this.o.knobs[s.id] = k;
      if (this.cosmos) this.cosmos.set({ knobs: k });
      this.save(); return this;
    }
    resetKnobs() {
      const s = this.current; if (!s || !s.knobs) return this;
      delete this.o.knobs[s.id]; if (this.cosmos) this.cosmos.set({ knobs: s.knobs.map((k) => k[3]) });
      this.save(); return this;
    }
    // дыра и небо: вид (готовые ракурсы) и свои правки поверх
    views(kind) { return kind === 'bh' ? BH_VIEWS : ((root.GlowMilkyWay && root.GlowMilkyWay.SCENES) || []); }
    sections(kind) {
      const sky = (root.GlowSky && root.GlowSky.sections) || [];
      return (kind === 'bh' ? BH_SECTIONS : MW_SECTIONS).concat(sky);
    }
    colors(kind) { return kind === 'bh' ? BH_COLORS : []; }
    engineDefaults(kind) { const E = kind === 'bh' ? root.GlowBlackHole : root.GlowMilkyWay; return E ? E.DEFAULTS : null; }
    val(kind, k) {
      const o = this.o, ov = o[kind] || {};
      if (k in ov) return ov[k];
      const v = this.views(kind)[o[kind + 'View']]; if (v && k in v.opts) return v.opts[k];
      if (kind === 'bh' && k === 'tilt') return 8;
      const d = this.engineDefaults(kind); return d ? d[k] : undefined;
    }
    setOpt(kind, obj) {
      const ov = this.o[kind] = this.o[kind] || {};
      Object.assign(ov, obj);
      const S = this.sky; if (S && S.kind === kind) S.inst.set(kind === 'bh' ? this._bhOpts(true) : this._mwOpts(true));
      this._camSync(); this.save(); return this;
    }
    setView(kind, i) {
      this.o[kind + 'View'] = i | 0; this.o[kind] = {};
      const S = this.sky; if (S && S.kind === kind) S.inst.set(kind === 'bh' ? this._bhOpts(true) : this._mwOpts(true));
      this._camSync(); this.save(); return this;
    }
    resetOpts(kind) { return this.setView(kind, this.o[kind + 'View']); }
    save() { if (this.key) try { localStorage.setItem(this.key, JSON.stringify(this.o)); } catch (e) {} }
    destroy() {
      cancelAnimationFrame(this._raf); clearInterval(this._showT); [this._offT, this._killT].forEach(clearTimeout);
      this._camOff && this._camOff();
      this.o.notes = 0; this._notes();
      this._killCosmos(); this._killSky(); this.olds.forEach((x) => this._killSkyOne(x)); this.layer.remove();
      if (this.piano.space === this) this.piano.space = null;
    }

    _fps(kind) {
      const f = kind === 'bh' ? this.o.perf.bhFps : this.o.perf.fps, base = f >= 145 || f <= 0 ? 0 : f, cut = (kind === 'bh' ? [0, 30, 24] : [0, 45, 30])[this.yl] || 0;
      return cut ? (base ? Math.min(base, cut) : cut) : base;
    }
    // частота экрана: из главного процесса (Electron), в браузере — по самым коротким кадрам
    _screenHz(now) {
      if (now - this._hzT < 4000 && this.hz) return this.hz;
      this._hzT = now;
      try { const h = root.stellarWin && root.stellarWin.hz && root.stellarWin.hz(); if (h > 20) return (this.hz = h); } catch (e) {}
      return this.hz || 60;
    }
    // пианино не успевает за экраном (или за пределом кадров) — фон снижает разрешение до floor, потом частоту: 45, 30 к/с;
    // запас вернулся — частота возвращается по шагу (если шаг снова душит пианино — этот шаг закрыт на минуту)
    _yield(now, dt) {
      const raw = dt * 1000; if (raw <= 0 || raw > 250) return;
      this.appMs = this.appMs ? this.appMs + (raw - this.appMs) * .05 : raw;
      if (!this.o.perf.auto) { this._press(false); if (this.yl) { this.yl = 0; this._fpsAll(); } return; }
      const hz = this._screenHz(now), lim = root.__fpsLimit > 0 ? Math.min(root.__fpsLimit, hz) : hz, target = 1000 / lim;
      const press = this.appMs > target / .75;
      this._press(press);
      if (press) { this._fT = now; if (!this._pT) this._pT = now; } else this._pT = 0;
      const Q = this.qx, atFloor = this.cosmos ? (this.cosmos.cur && this.cosmos.cur.scale <= Q.floorC + .01) : (this.sky && this.sky.kind === 'bh' ? this.sky.inst.scale <= Q.floorB + .01 : true);
      if (press && this._pT && now - this._pT > 2500 && atFloor && this.yl < 2) {
        if (now - this._ylUp < 4000) this._ylLock = now;              // только что подняли — шаг вверх не держится
        this.yl++; this._pT = now; this._fpsAll();
      } else if (!press && this.yl > 0 && now - this._fT > 8000 && this.appMs < target * 1.05 && now - this._ylLock > 60000) {
        this.yl--; this._ylUp = now; this._fT = now; this._fpsAll();
      }
    }
    _press(on) {
      const Q = this.qx;
      if (this.cosmos) { this.cosmos.pressure = on; this.cosmos.floor = Q.floorC; }
      for (const S of [this.sky, ...this.olds]) if (S) { S.inst.o.pressure = on; S.inst.o.floor = Q.floorB; }   // у дыры звёзды мелкие — сильно не опускаемся
      this.pressure = on;
    }
    _fpsAll() {
      if (this.cosmos) this.cosmos.set({ fps: this._fps() });
      for (const S of [this.sky, ...this.olds]) if (S) S.inst.set({ fps: this._fps(S.kind) });
    }
    _perf(kind) {
      const p = this.o.perf;
      const Q = this.qx, ss = Math.max(1, Math.min(2, +p.ss || 1)), res = p.resolution * ss;
      if (kind === 'cosmos') return { auto: p.auto, resolution: res, fps: this._fps(), upscale: p.upscale, minRes: Math.min(res, Q.minRes), maxPixels: Q.maxPix, sharp: p.sharp, startFull: Q.startFull };
      if (kind === 'bh') return { auto: p.auto, resolution: Q.bhBase * res, minRes: Math.min(Q.bhBase * res, Q.minResB), fps: this._fps('bh'), upscale: p.upscale, steps: p.steps, maxPixels: Q.maxPix, interlace: p.interlace ? 1 : 0, sharp: p.sharp };
      return { resolution: res, fps: this._fps(), maxPixels: Q.maxPix };
    }
    _all(kind) {                                                      // все параметры движка неба: вид + свои правки
      const keys = new Set(Object.keys(this.engineDefaults(kind) || {}));
      this.views(kind).forEach((v) => Object.keys(v.opts).forEach((k) => keys.add(k)));
      Object.keys(this.o[kind] || {}).forEach((k) => keys.add(k));
      const r = {}; keys.forEach((k) => { if (!QKEYS.includes(k)) { const v = this.val(kind, k); if (v !== undefined) r[k] = v; } });
      return r;
    }
    _bhOpts(noPerf) {
      const r = Object.assign(this._all('bh'), noPerf ? {} : this._perf('bh'));
      r.bright = (r.bright || 1.15) * this.o.pic.exposure;
      r.inset = this.inset(); r.offsetY = this._bhY(r.offsetY || 0); r.size = (r.size || 1) * this._bhK();
      return r;
    }
    _mwOpts(noPerf) {
      const r = Object.assign(this._all('mw'), noPerf ? {} : this._perf('mw'));
      r.bright = (r.bright || 1.1) * this.o.pic.exposure; r.inset = this.inset();
      return r;
    }
    // дыра вписывается в кадр над клавишами: центр — чуть выше середины видимой части, размер — по её высоте
    _bhY(y) { return y - .05 + this.inset() * .5 - .01; }
    // размер дыры: по высоте видимой части, а в узком (вертикальном) окне — ещё и по ширине, чтобы диск не вылезал за края
    _bhK() { const asp = innerWidth / Math.max(1, innerHeight * (1 - this.inset())); return (1 - this.inset() * .45) * Math.min(1, Math.pow(asp / 2.4, .85)); }
    _skyRefresh() { const S = this.sky; if (S) S.inst.set(S.kind === 'bh' ? this._bhOpts(true) : this._mwOpts(true)); }
    // ноты в цветах сцены: своя палитра запоминается и возвращается, когда выключено
    _notes() {
      const P = this.piano, N = this.neon, s = this.current, on = !!(this.o.notes && s);
      if (on && !this._palOn) { this._pal = P.o.palette.slice(); this._npal = N && N.o.palette ? N.o.palette.slice() : null; }
      if (!on && !this._palOn) return;
      try {
        P.set({ palette: on ? s.pal.slice() : this._pal.slice() });
        if (N && this._npal) N.set({ palette: on ? s.pal.slice() : this._npal.slice() });
      } catch (e) { this._err(e); }
      this._palOn = on;
    }
    _slide() {
      const o = this.o; if (!o.show || !this.cur || this.loading || document.hidden) return;
      if (performance.now() - this._showAt > o.show * 1000) this.step(1);
    }
    _emit(loading) { if (this.onChange) try { this.onChange(this.current, loading); } catch (e) { console.error(e); } }
    _err(e) { console.error(e); if (this.onError) try { this.onError(e); } catch (x) {} }

    /* ---------- каждый кадр: отклик на клавиши, облёт дыры, кадр над клавишами ---------- */
    _tick(now) {
      this._raf = requestAnimationFrame(this._tick);
      const dt = this._last ? Math.min(.1, (now - this._last) / 1000) : 1 / 60; this._last = now;
      const S = FX && FX.state;
      if (!this.cur || document.hidden) { if (S) { S.P[3] = 0; S.Q[0] = 0; } this.appMs = 0; return; }
      if (!this.loading) this._yield(now, dt);
      const P = this.piano, o = this.o, fx = o.fx, R = Math.max(0, fx.react), kf = this.keyFrac(), ins = o.frame * kf;
      // ── ноты: столбы света и волны ──
      let sumE = 0, cr = 0, cg = 0, cb = 0, cw = 0;
      const scenePal = this.current && this.current.pal ? this.current.pal : null;
      const colOf = (m, x) => {
        if (fx.color === 'custom') return lin(hex3(fx.custom));
        if (fx.color === 'scene' && scenePal) { const i = Math.min(scenePal.length - 1, Math.floor(x * scenePal.length)); return lin(hex3(scenePal[Math.max(0, i)])); }
        const c = (P._noteCol && P._noteCol(m)) || [1, 1, 1]; return lin(c);
      };
      if (P.keys && P.el) {
        const r = P.el.getBoundingClientRect(), W = Math.max(1, innerWidth), H = Math.max(1, innerHeight);
        const L = (P.lights || []).slice().sort((a, b) => P.energy[b] - P.energy[a]);
        let nL = 0;
        for (let i = 0; i < L.length; i++) {
          const m = L[i], k = P.keys[m]; if (!k) continue;
          const e = P.energy[m], v = (P.velo[m] || 100) / 127, ee = e * e * (3 - 2 * e) * (.55 + .45 * v);
          sumE += ee;
          const x = (r.left + k.cx) / W;
          if (nL < FX.NL) {
            const c = colOf(m, x); S.L[nL * 4] = x; S.L[nL * 4 + 1] = ee; S.L[nL * 4 + 2] = Math.max(.008, k.w * .5 / H); S.LC.set(c, nL * 3);
            cr += c[0] * ee; cg += c[1] * ee; cb += c[2] * ee; cw += ee; nL++;
          }
        }
        S.P[3] = R > 0 && fx.light > 0 ? nL : 0;
        // удары: новая нота — новая волна (tOn меняется при каждом нажатии)
        for (let m = P.lo; m <= P.hi; m++) {
          const t = P.tOn[m];
          if (P.held[m] && t !== this._tOn[m]) {
            this._tOn[m] = t; const k = P.keys[m]; if (!k) continue;
            const x = (r.left + k.cx) / W, v = (P.velo[m] || 100) / 127;
            this.rip.push({ x, t0: now, v, c: colOf(m, x) });
            this.pulse = Math.max(this.pulse, v * v);
          }
        }
      }
      this.rip = this.rip.filter((q) => now - q.t0 < 3200);
      if (this.rip.length > FX.NR) this.rip.splice(0, this.rip.length - FX.NR);
      const nR = R > 0 && (fx.waves > 0 || fx.glint > 0) ? this.rip.length : 0;
      for (let i = 0; i < nR; i++) { const q = this.rip[i]; S.R[i * 4] = q.x; S.R[i * 4 + 1] = (now - q.t0) / 1000; S.R[i * 4 + 2] = .35 + .65 * q.v; S.RC.set(q.c, i * 3); }
      S.Q[0] = nR; S.Q[1] = fx.glint * .9; S.Q[3] = .55 * fx.waveSpeed;
      this.pulse *= Math.exp(-dt * 3.2);
      S.Q[2] = 1 + this.pulse * fx.pulse * R * .45;
      S.P[0] = kf; S.P[1] = fx.light * R; S.P[2] = fx.waves * R;
      // общая сила игры: быстро растёт, медленно спадает — от неё время и ручки сцены
      const Et = 1 - Math.exp(-sumE * .7);
      this.E += (Et - this.E) * Math.min(1, dt * (Et > this.E ? 6 : 1.2));
      const timeK = 1 + fx.tempo * R * this.E * 1.6;
      // цвет: оттенок, насыщенность, контраст, окраска (своим цветом или цветом звучащих нот)
      const g = o.grade;
      S.G[0] = (g.hue || 0) * Math.PI / 180; S.G[1] = g.sat; S.G[2] = g.con;
      let tk = g.tintK, tc = hex3(g.tint);
      if (g.noteTint > 0 && cw > 0) {
        const nt = [Math.pow(cr / cw, 1 / 2.2), Math.pow(cg / cw, 1 / 2.2), Math.pow(cb / cw, 1 / 2.2)];
        for (let j = 0; j < 3; j++) this._ntc[j] += (nt[j] - this._ntc[j]) * Math.min(1, dt * 3);
      }
      const nk = g.noteTint * this.E * .6;
      if (nk > 0) { tc = tk > 0 ? tc.map((v, j) => v + (this._ntc[j] - v) * nk / (tk + nk)) : this._ntc.slice(); tk = Math.min(1, tk + nk); }
      S.G[3] = tk; S.T[0] = tc[0]; S.T[1] = tc[1]; S.T[2] = tc[2];
      const tt = Math.max(-1, Math.min(1, +o.pic.tint || 0)), tw = tt > 0 ? [.82, .93, 1.22] : [1.2, .98, .74];   // температура: −1 янтарь … +1 лазурь
      for (let j = 0; j < 3; j++) S.K[j] = 1 + (tw[j] - 1) * Math.abs(tt);
      // сцены GlowCosmos: время и ручки
      if (this.cosmos) {
        this.cosmos.timeK = timeK;
        const id = this.cosmos.scene, kr = KREACT[id] || [];
        for (let i = 0; i < 4; i++) this.kmod[i] = 1;
        for (const [i, gain] of kr) this.kmod[i] = 1 + gain * fx.knobs * R * this.E;
        if (Math.abs(ins - (this._ins || 0)) > .002) { this._ins = ins; this.cosmos.set({ inset: ins }); }
      }
      // дыра и небо: кадр над клавишами, облёт камерой (без полной перерисовки — пишем прямо в параметры движка)
      for (const Sk of [this.sky, ...this.olds]) {
        if (!Sk) continue;
        const so = Sk.inst.o; so.timeK = timeK * Math.max(0, o.pic.speed); so.inset = ins;
        if (Sk.kind === 'bh') {
          const A = Math.max(0, this.o.motion.amount), sp = Math.max(0, this.o.motion.speed);
          if (Sk === this.sky) this.mt += dt * sp * Math.max(0, o.pic.speed) * (1 + .5 * fx.tempo * R * this.E);
          const T = this.mt, base = (k) => +this.val('bh', k) || 0;
          so.tilt = base('tilt') + A * 4 * Math.sin(T * .09);
          so.roll = base('roll') + A * 4 * Math.sin(T * .06 + 1.3);
          so.offsetX = base('offsetX') + A * .03 * Math.sin(T * .05 + .4);
          so.offsetY = this._bhY(base('offsetY')) + A * .02 * Math.sin(T * .061 + 2.2);
          so.size = base('size') * this._bhK() * (1 + A * .05 * Math.sin(T * .083 + 2.1));
          so.mwRot = (this.val('bh', 'mwRot') || 0) + A * 22 * Math.sin(T * .018);   // небо позади плывёт вместе с камерой
        }
      }
    }

    /* ---------- камера мышью: ЛКМ по пустому фону — поворот, Shift/ПКМ — сдвиг (дыра), колесо — зум, двойной щелчок — вид по умолчанию ---------- */
    _camInit() {
      const AX = {
        bh: { tilt: ['tilt', -89, 89], roll: ['roll', -180, 180], zoom: ['size', .3, 3], panX: ['offsetX', -1.5, 1.5], panY: ['offsetY', -1.5, 1.5] },
        mw: { tilt: ['pitch', -89, 89], roll: ['yaw', -720, 720], zoom: ['size', () => (this.sky && this.sky.inst.minSize ? this.sky.inst.minSize() : .03), 300] }
      };
      const c = this.cam = { T: null, C: {}, ptr: null, pan: false, raf: 0, last: 0, back: null };
      const isBg = (e) => e.target === document.body || e.target === document.documentElement;
      const kindNow = () => (this.sky && this.sky.kind === this.cur ? this.cur : null);
      const lo = (a) => (typeof a[1] === 'function' ? a[1]() : a[1]);
      const lim = (a, v) => Math.min(a[2], Math.max(lo(a), v));
      const sync = () => { const k = kindNow(); if (!k) return null; const ax = AX[k]; c.T = {}; c.C = {}; for (const n in ax) c.T[ax[n][0]] = c.C[ax[n][0]] = +this.val(k, ax[n][0]) || 0; return ax; };
      const tick = (now) => {
        c.raf = 0; const k = kindNow(); if (!k || !c.T) return;
        const dt = c.last ? Math.min(.1, (now - c.last) / 1000) : .016; c.last = now;
        const a = this.o.cam.smooth > 0 ? 1 - Math.pow(this.o.cam.smooth, dt * 60) : 1; let moving = false; const out = {};
        let ended = false;
        if (c.back) {                                                   // возврат к виду по умолчанию — медленно, с мягким разгоном и торможением
          const B = c.back, q = Math.min(1, (now - B.t0) / B.ms), e = q < .5 ? 4 * q * q * q : 1 - Math.pow(-2 * q + 2, 3) / 2;
          for (const key in B.to) { c.C[key] = c.T[key] = B.from[key] + (B.to[key] - B.from[key]) * e; out[key] = c.C[key]; }
          if (q < 1) moving = true; else { ended = true; c.back = null; }
        } else
        for (const key in c.T) { const d = c.T[key] - c.C[key]; if (Math.abs(d) > 1e-5 * (Math.abs(c.T[key]) + 1)) { c.C[key] += d * a; moving = true; } else c.C[key] = c.T[key]; out[key] = c.C[key]; }
        Object.assign(this.o[k], out);                                  // дыру двигает облёт в каждом кадре — он берёт эти значения
        if (k === 'mw' && this.sky) this.sky.inst.set(out);
        if (k === 'bh' && this.sky) this.sky.inst.full = 2;                // пока камеру тянут — дыра рисуется целиком, без чересстрочных полос
        if (ended) for (const key in out) delete this.o[k][key];           // доехали до вида по умолчанию — дальше он снова «свой» у сцены
        if (moving || c.ptr) c.raf = requestAnimationFrame(tick); else { c.last = 0; this.save(); if (!c.ptr) c.T = null; this._emitCam(); }
      };
      const kick = () => { if (!c.raf) c.raf = requestAnimationFrame(tick); };
      const down = (e) => {
        if (!this.o.cam.on || !isBg(e) || !kindNow() || e.button > 2) return;
        if (!sync()) return;
        c.back = null; c.ptr = { id: e.pointerId, x: e.clientX, y: e.clientY }; c.pan = e.button === 2 || e.shiftKey;
        document.body.style.cursor = 'grabbing'; kick();
      };
      const move = (e) => {
        if (!c.ptr || e.pointerId !== c.ptr.id) return;
        const k = kindNow(); if (!k || !c.T) return;
        const ax = AX[k], dx = e.clientX - c.ptr.x, dy = e.clientY - c.ptr.y; c.ptr.x = e.clientX; c.ptr.y = e.clientY;
        const H = innerHeight || 1, s = this.o.cam.sens * (k === 'mw' ? Math.min(6, Math.max(.02, .15 / (+this.val('mw', 'size') || 1))) : 1);   // небо: чем крупнее зум, тем медленнее (как в галерее)
        if (c.pan && ax.panX) { c.T.offsetX = lim(ax.panX, c.T.offsetX + dx / H * s); c.T.offsetY = lim(ax.panY, c.T.offsetY - dy / H * s); }
        else { c.T[ax.tilt[0]] = lim(ax.tilt, c.T[ax.tilt[0]] + dy * .25 * s); c.T[ax.roll[0]] = lim(ax.roll, c.T[ax.roll[0]] + dx * .25 * s); }
        kick();
      };
      const up = (e) => { if (!c.ptr || (e && e.pointerId !== c.ptr.id)) return; c.ptr = null; document.body.style.cursor = ''; kick(); };
      const wheel = (e) => {
        if (!this.o.cam.on || !isBg(e) || !kindNow()) return;
        e.preventDefault(); c.back = null; if (!c.T) sync(); if (!c.T) return;
        const ax = AX[kindNow()].zoom, dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        c.T[ax[0]] = lim(ax, c.T[ax[0]] * Math.exp(-dy * .0015)); kick();
      };
      const dbl = (e) => {
        if (!this.o.cam.on || !isBg(e) || !kindNow()) return;
        const k = kindNow(), ax = AX[k], ov = this.o[k]; if (!sync()) return;
        const from = Object.assign({}, c.C), to = {};
        // цель — вид по умолчанию; свои значения стираются только в конце (иначе на кадр картинка прыгала к цели)
        for (const n in ax) { const key = ax[n][0], had = key in ov, keep = ov[key]; delete ov[key]; to[key] = +this.val(k, key) || 0; if (had) ov[key] = keep; }
        // поворот по кругу — короткой дорогой (не крутить лишний оборот)
        for (const key of ['roll', 'yaw']) if (key in to) { let d = to[key] - from[key]; d -= Math.round(d / 360) * 360; to[key] = from[key] + d; }
        const dist = Math.max(...Object.keys(to).map(key => Math.abs(to[key] - from[key]) / (key === 'size' ? Math.max(.05, Math.min(from[key], to[key])) * 40 : 1)));
        c.back = { from, to, t0: performance.now(), ms: Math.max(700, Math.min(1800, 600 + dist * 12)), kind: k };
        c.last = 0; kick();
      };
      const menu = (e) => { if (this.o.cam.on && isBg(e) && kindNow() && this.kind === 'bh') e.preventDefault(); };
      addEventListener('pointerdown', down); addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
      addEventListener('wheel', wheel, { passive: false }); addEventListener('dblclick', dbl); addEventListener('contextmenu', menu);
      this._camOff = () => { removeEventListener('pointerdown', down); removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
        removeEventListener('wheel', wheel); removeEventListener('dblclick', dbl); removeEventListener('contextmenu', menu); cancelAnimationFrame(c.raf); };
    }
    _camSync() { if (this.cam) { this.cam.T = null; } }
    _emitCam() { if (this.onCam) try { this.onCam(); } catch (e) {} }
  }

  GlowSpace.DEFAULTS = DEFAULTS;
  GlowSpace.SKY = SKY;
  GlowSpace.CATS = CATS;
  GlowSpace.BH_VIEWS = BH_VIEWS;
  root.GlowSpace = GlowSpace;
  if (typeof module !== 'undefined' && module.exports) module.exports = GlowSpace;
})(typeof window !== 'undefined' ? window : globalThis);

/* ═════════════════════════════ Превью сцен для меню (JPEG 384×216) ═════════════════════════════ */
(function (root) {
  root.GlowSpaceThumbs = {
    'bh': 'data:image/jpeg;base64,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',
    'mw': 'data:image/jpeg;base64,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',
    '03-nebula': 'data:image/jpeg;base64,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',
    '04-cosmic-web': 'data:image/jpeg;base64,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',
    '06-bioluminescence': 'data:image/jpeg;base64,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',
    '09-smoke-godrays': 'data:image/jpeg;base64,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',
    '10-swarm': 'data:image/jpeg;base64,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',
    '19-grav-waves': 'data:image/jpeg;base64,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',
    '20-quantum-foam': 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wgARCADYAYADASIAAhEBAxEB/8QAGwAAAwEBAQEBAAAAAAAAAAAAAQIDAAQFBgf/xAAZAQADAQEBAAAAAAAAAAAAAAAAAQIDBAX/2gAMAwEAAhADEAAAAfzrY6ZFkZM7YBiGqUlfrxq3ocU86zoObq5JdEI1R0tNuNPO0olxbmpNrHFPI6tbo5aJ9OV4IpadOvtfPWyr3xKnMsrbaEWg2iS1W5ktVZFbKzxip6WwARQzcrBhSp6vJ6vf524e3lwUCG5ern5vV4Muid1WbWaBOtZhJMhB8uTZctI5c3e3HdLr57wEiUXPR/X8WsV7L8VuWujScg7bWJrQaxJara8DOnchtmZlKHaXo759nVz9Hb5spMnF0ynVeXderl5sdnhfRrx7onRo2hUg5k0JABHWkuIdZ1vKqurcSYbOzaBin7eTTt3V5G59e5uO+U1BZZyDjXHwY9XN7GIBI1zhlPQ5un0OXqrFjlmjT4uhbrubXk53Wd9RJTfUQyXNy+hyqpsuBhtaCMGJmoNbTsktEW5bJgfJg6NED6acjvXqbnfk7Oy/m15juPPTPDyY0T2uObIrqlZdPTk3RzdXTz9CPyZ5OZdPLtXh6+Dn0kdi5o7zZZYh0LGs1zr1c6pTdhRNAC44F6uboqeefXwU8UKtioafJlL5MytuWl13KK83WL8p59+fbdXlyQguvRO/dzr1cvZ1c1OLp5ci3XOXNoOaiRSKULNMJJjJOikCL6DzdjhDMsYKjHWSzbvHJ+rwehCs+AkLUhgSMckMcGbG1035+kgJXk5O/vz70vIgHVh6OS+2bvydGkhO2OVyhhhsARLTNaXKXVBHPOsp2AOTHfweiTwhg2KJROK2VVItg7ujzfSU+fz9vHRjsgEsxC5aUszQ6+Z5XVy9Qx15Dz10hF6XRy98G1ixZevnrTmu85Q7uTK0VtOhucojG0st5TqsaQXoUcfS4PRqPPDqViQUjrkLmI96nmdcp/O9Xz9M4kvNqzGpVmMiltLXMM6Z5Kr5tI7TQxIukzeT0NK/bxjYVN9CxHLWjpmdpQ+eVpY9EwwnQBwmnXz3FyLRHSk5MHYFJyFbAPU5K0M/PZy2pbJjHRQ20UAQVkOs88qdpJXIvWPVmt6PB278+DDbBVdgrdX0wjGscd5TokbIriaXMZodMLI54+lwlTY5Nc2TVKBpczyx3xrK5d1o1z6yTSDKqIxKUOdCYqReWxFjExR0NxdIm6uRnn6+Y9HHOo6rzYWm45Ofr5M+iSMs6LiFRdCm1Y0R0So0HnbohOqh7o537rSclqSSaUJttsw1zBNccqAfLSArOkCoo81523yqjShp0c16TkCD1uvyPb25D06u/Gsrxi+bk7ObPo5Usi0nnypc5RPU0utuXoSMntFF+eMvq54iaKMChiWJio6PDWVAehQVnQodLitZU/N6JW152hbnTFEalfbSP9J4P0enNd5ttx6NJ5bc8O2GG/CtlekhQpz1TJE20uJppc928ctQwTAbDTENhlZtUolAGxYzh0SgtuBhGbYXnPtpgIbBjtS6q7TPX9BtfOG2rFl25uiHDsrQbNjbRQ200dtLx2g7eTapaWypRsUBs2G2bO2GBsqE9tXNNtEi7Xln2vL/xAAnEAACAgEEAgICAgMAAAAAAAAAAQIREAMSICEwMSIyM0AEQRMjQv/aAAgBAQABBQLwLGlC2z+mSymf3N4iT9cU6Fl40tTY4StfqRIrc4x2wEMkPGnEft4gTfOLLw1nT1HBwmpL9NGjCif1eGmh4rr/AJn1l+FMj7Y86c3Bxlasv9HRiI1BjITonp9JfKZdLEPc2WWWWWNlllkZDY+EZuMYT3Ky/Ppq3BUIl9nhkdRwepscX2OOfQ+LHwSsiumis6dMj8WpWWJ85c9JURFhjEreqKVHWGih4XiRLgme2KV4UhSE+EuWmiJEf1yulN2xCeGumq5vMc31zUsJikJ86PbiRIkvWIom6Twy6IvM48mUzaR+3OyyyxSwmKQmXiXCKrERE33ZHvGq+8SKEXlqnijaVwatMZZZeLzZZBnvCYniWLIdvEREn2QVEulLgsMUsPtRVlc9N9TQ/fhRE94Ty6HRpLKPSIK2akssWGPCLEvjxs3GlL/YzUXfhRHk8aEvlJU17RqfUXxUpN8UMfHT/FizdxT3RnHxxFh9PZE2RNkTZEUVdI6TVyJKyOnK5NLikNDHx0/xP3ihrh/HfUjUwvAiJRNYeLNyHIX2Tp/dSba4pdMY+MPxP3wazpupmovGhMnG0ptjeUiK622/TWJrhFYY8UVmP4374J5oh3HUH40zdhdm1FDaRpzt3j0LElTxFdMY+FFC/G/fg0JDJrvFeFlm43G7C6fBOyStEVhjHxoX1fHrhF1L+tRFfoLGk+uEZWSiRXQxj5Sja8Wi+prr9CONN1KuOmxoYx84+tSNPwwdS9r9CAonSIy3RzRFDGMfFDIDVpqnzUWxaQtKj/GjYjbEpFFc9ptNpQpJDljQfCKEMkPwQxONrioNkdNZnLy7jeeyXBOmu8URWGSHzsT7xNYojpti00isOaJTb8T4r2Tws/x3cSKIrDJEvDB4kvjCFiilhySHqDbfJPFcWPMcTxH1jQlU0JZYyXhRFmo7L2pzHJvxqXJ8ZeyOYml3FZYx+OvCue7iyOX7I+8ace4KoWWM9mw1Elx6Oi0bjcWzUXw8Cw80UVi+C4r2saKuR7NhVDkSmOVu/E+9NDQ1yRRtKRaN45m83G83G83H/8QAIBEAAgICAwEBAQEAAAAAAAAAAAECERAgAxIhMTBBIv/aAAgBAwEBPwHFFEhS7MhhfgsOI4nUrVEjnn/DjXhDC/CGLOo4jiUVpyzpEvSKIiEPf4yzsRmUmOCHxjQs8jsq5YiIR22eilRHkohJTHElEoom/wCEyC9xHF0hHwvRkfSiiijtRxc6l4xxvCOX6TONeYoR9y/M9Sj48PReM4+R0Wz/AETUjoRdZboiLE/mskJ+ZvFEJUVjkVrDVEZYu2RzP4LWP3SiitJKnWKr4OfhAWX7tLx5oorXmX9z9ZEWWJ6y2vSS7KsTZEjqnmyzrlZrXlVMl6yKEhaVijqVijqK/wAOcoihI6lFZWqKEjri9eUSI7oWixY5Mc2SZ//EACARAAICAgMBAQEBAAAAAAAAAAABAhEQEgMgITFBBCL/2gAIAQIBAT8B6RVIkqJYeH0azyce3qFJxI8opmxZZRRRFekY/pMmJ4ooZRRRRNY5ONSHGi2iPIKZt04OPZkyZIav0+Cd9/qNRwHx7EuOhxNmiM8pWca1VE2SJ4aNaFhZoSKKKHBSOTh1HEaN0bI4V+kWTZLFYZWL6XRZsbGwpX4cnHXwcc/zy/zRFk2SEPp9KxeF71j4T+C+mqNUcdI2JDy3hkfvVOmPFFFmw/vhbLOKVMsuySGVQ8WRH0kX4Issci+sXazRIeU6zZeIP8LGxvszhl+Z/B5rtYmbF4RSKPcaidMsiSfZ4ssotYooQsMQ8RfgiTLxZZZeLNuikUmONFYYswLJM3NjYss2G+izYpH3DI5iSZIihrLw+iGxeighQRohH//EACcQAAAFAgUEAwEAAAAAAAAAAAABESFAMVAQIDAyYQISUWBBcZGh/9oACAEBAAY/ArFwGjnneFwFKS+VIalFLFOpyC9LlHNApSe7pJ/EYyDSmjLg9xeypqt6WmikOgZYhnzofcXtPPxFI4FBQUFCFMWD4M5xkiVDB8FKorrEDnMExXVIHNSEQPRSzJ85aZVlOF01sr2tZm4bhvG/+Dcf5AS4EdxTxCO4EU8juBZXz0FBTEvRv//EACUQAAMAAgIDAQACAwEBAAAAAAABERAhMUEgUWFxgZEwocHw8f/aAAgBAQABPyEX+AtIZZiCwch4l+HKehTcXCwu/wAGkDEsssG/rPPDDJU20PeYQaGhoaGhomILyQ1p9BBo5CiaytvgOq9CXCRFHlYfOOhijGkmPcvQQWaL4Qg0Qg0NYmKLLF6IKz/aJB7+GoCj5HNM4RLlkaORMlY0UGTwebIfRCnIYzUeO0J6xiCygxoaGhrF1lCx2XdZxOjFDgf/ABP/AGRF9uhq4uEc7vobrE3g2+IPBjBQJTTEjbw1hjbRilgghcwaGhofinl4Esd2wYtFRPhDaQ7h3xi/gYvpBLKh478wWhsmxIaNehKK5Ee4KXXPoWCnSEeIQXeH4fCLK3Xk/IJSS7G/SG2j/li/6acnAbuTwxjwtiUUHjNo14QdLT2E46jiaMsfhQ3cpryo6zjg0bDY3RQtjFhTCnDHJ/0Ys9eLncIXAN+C4E946OHsdWWqUQ+BqeBLQhEsj6IouzbcSxyx4hP+CyoxnZm4ZAmcI4lS3Y1NMg9FKUuROhWQ+o5V8BKwXeKNkmOCx4wwtQ4Kx6GLQwqZoeuHtR8D/k+Mpnwhe4kWWiayk9jDa5LhS4I7dE6cljy9G0N+jnsj8hHZwxo7+4kvY1HisMXssK5PYJ0Srfwd0SrL8KP6YOQ78P3xcYa/kNNMhjrijf8A1Naivozb6ELnFurKfkYo4sMYSsYxshjNCo1AXHYyjVDbogletBdEckr5dnPBD4JqreHwzliHQfAhqODBp+xbaSFQ6haDQ0M5YsXgPnCbQtb6y4ajDb7z3rlH2Ashqc4XGZlISw4HRevR8g5cB+qQ4KE4PkjuJf0I2IRQbxRL2zSt9mN3nnDGir8AY8rocuILQl+ZQi/XYmhI8JmEEhIhox6h+huw2hsa+0T6Cfo3oMouRzovKJfxcslQgog8MngEucy2uMyvT0Mqdi0IgkQhCEHjxbJcnYMdOWN4b6GtC4G/gHjTQ9nW8KMmRjoeS/1ZyRCtFEPkSohCmJoSNkITEEiEzBjlVC0MECTCMo4G7UWl6Rp6Yr+B6h7WQSrIeAMZBhj/AEcZYb9Zgl6LDkCkgkJYQSJ5pPwXm0GuhbxfZw6hf6wkacLvxjIQaNtHe4dHJjNl+IqH4Y16KfpCHI1iEILE8ni54LFJ7Xg9bRwORbQgHx5S5nrzCTEIQhMwrL6KBIhPF+KxTRwxJ+6OBMQh1CO1x4B5hCD1TaLhkJ5w3XRrRwTyePwnj1hLifs2SPAqZFGinhH4JhxEQZrMQmGsQ41GnbHy06/gfap8X9YBmH6PGeEIUIfbJXY40NY9m/74xCG8UXQmD8eEci7xuFyQmIM+aJc7EksX0vODQ1ilZJTekiwJHyLkW8OWdGhNcPZBDpJrBMWPxXwfMJ3E3VwMTPhHKaxCRDaQscBoTEyUnvyQa8NwjkU2mEfVCZxrMmxjXnRCRzglb0cQjg7Qd0cg8MmsJtHtNPgbLxT14iOWGyj+npinUQedNDRCEIQhDTDoPYkSj1nYD8eh5swVMa8EHoWxIQ2D855G6C4fh2iEzCEIyMpbK3/g4DHh4sEKmPWUE3RZOvA0KSYpIGGnwR9BQoNEIRfT8speo/Kl+kX7P4Aj9D8+AzliCdjcojKRp4povHgFv4JEDEfATduEdKIXIpI3mNX+BZVDIeDxwKY/YhyyZKPSMP7H9HyJxXyf/9oADAMBAAIAAwAAABDuIXF5dH/70elxOyHhCdxja4LgIzDkTlB88j97rDAB/esihnybyrtSmK0okQebvSfgDJeNIiXSqJZ3McwgTYtF/wBn8uewV0n2UGObVXK33BecZS6pyq1ucxJz6SETV4WS/tOvwBk/vGcbVHSk46ZTgkpljU7PVLmv+PGoaaMX0Zp+67Vn4Syj/Mr4poOtmR3EoraxFxtazswmiGubha+U8KyZcurACameoX23sDwdVa111L6boM8fz/eAb2AZbwbabK/DtCjHothWdXjd1+Szb2KXQFfgpZPJnmzOWFrPoYXvNiVTnK7MBQCZg+dgg+C99h/BhfCB8Cg/A+ig/8QAHhEBAQEBAQEBAQEBAQAAAAAAAQARECExQVFhIHH/2gAIAQMBAT8QyA5Yw9beZ+X7wfJjn71D8i04sZlnVt4L8VkZZ9iHnFiWH3jKGP6nRvQeR7weB7WBn/C8EXy2PvFyGSmIk9smkqy+f8J89vojARvLlvt6cj3jFspx5rJXWkP594esK2fS9p8WjYON/OAbe/UalhtvXyFxYnUYhez7fmrDwl8hkd7GDWILdQX0hnZYFj+oHZdfZMC9X+t/6ZSfZw+yePyAIskOCUPnBttvbfjZmzv2bw2T8vJNT8k37wbeMOdw6fBHNn0lmGZ4Qh/dlkn5aUfZfqfk4cMMcYx4czmwwS+wMQhi+9y9Q8XJfQjKGGXlpzeZASAggsyV4c4tuzM8szCMIObKpyHeZlvyE+t8h4yzgPZ7rv8AZdKHMglnyNCG/YBEzI1f5gH2PbII42y0j1zxIhyD/IGWm2WQSeQjgf5kT7YInjwSxJhhjp8Ze9fnO5b6ij+3/8QAHhEBAQEAAwEBAQEBAAAAAAAAAQARECExQVEgYXH/2gAIAQIBAT8QybuDWwQ9seQxtiJfZR0W7HlpZjIntg+ktjwCx/QGoszV7h+QMuvUwWwYVrIc3ohgdPZFkQ+DbRrjLJNXwlh1KWd8MrxhPcHL+WdExk6suvsixnPI9PCWZacIclkT27dFmdWl9JfG3hhaRp6kOTpB4yf88eMa2v2HL6W0+pN7j6s1lkh7JMhXbBHVsQ7Zf8wYjrsie+IXs4OpnS6G7JbImZZhe3Yx8RHC/wAS7PGW8bZsId0QdBf5cLJLGdWk3gnUdvGt275F/gT3vAmMTicRHXqf2t3W/sM4PpeJw4rw9XrjeOvca2Xbt/hnce7YWFuO2Mwy77HfiJJLZsu28d/JP26FfwXdg2DLLJgyIzbdnrE5JJmW28Eku3SY7vYCxGLXGriyR27o4HXeBbqSSwjlsglfLv2tgYQbMZolwuo9z042nQ4GLwYxL7KSSfxbHd5fBvgk9cDvj6k0surMxkLhMY1/3ImHLYYvU+bbAvi3XizkZn3IeTX2L2CWWUt7J8iJdynUfrifhsLI5f/EACcQAQACAgICAwACAgMBAAAAAAEAESExQVFhcRCBkaGxwdEg4fHw/9oACAEBAAE/EF5iz4gjXMK+p7Jji5R3MfUxMb8RlnUqVnd+JkxqO6dQ/UFX7mAzTqMjtALD5QxoMTnzLL8cJRcnLEvVxtw/JvZM0YmbXMrpEVKsx9Rl2kTzK/lbk6h9FdSmREiRwj/yACkwgY8Q2L3LGvuH4RJziYnuWGdrFAaIDiiDJirJgh5+CxdwWYpibxLPE1BVcqIgU4nuZV5zLPdQFxDZBmVzPNEPtlfQ6mo6iYsi5O4qmJDSWux/iXgl/ERsdy7lWRI4RimMPwRiI4tIUrEcGoW3WYuL+/ioNdRGhlYQhmYs7VGymQLF26jlFNWPCdk7CY6Z1HAtsDjZAB5DEEqGEYuYRiO1hFYhHUOSLneZVONdzcbNTKM3NkIIuDMG9xsu39kNJf8AFC7+K7juHhDj/iADTZ+XLcot7/I7iPuITzNTZmD4aoEf9jBZL25y48LleOpam7Dn2mOxMm4Y+AmQ21gRlXLdwGB/ZbYNQBgFam9VC/GpvqHjBDMAS/7gyYib5hoQSLbESWMJTZTKHTNkKGFPgKdxDtmTklPMGB7l3EY/8AApRlWNTbcOeYev+4ndxSliFWoYhUGo/AMTX4iMy/x7N115Iop33eSDJS8QIpDTEu9QeG4VbdQLu/2DGprcOU6QLr1O61UprN/6mji6jjCgRt0JjVgHb+wB/wCyupgRWNnmM1imkcjLkqO4UaYDC0YLimPIRO4w7Sj3hlgeD9jh1K4vM93BVANsM3mW5uKi+JYry3HcoZYma6ZY6Af4Eepvog/03UTcC6QNtKgybzUqeSfiAViAvECi8Tl/celE7mC55uEDgZWGYcRSYeqiVxOJ5iGLs5iNJTXmJYI9wCUcLwy9TKNMtMy3mANR6iYl/mR3uOYlONTOSsEcXmYW9QUJxuW3mqIrWpxkZUSnve2XA0YIXVRBebZRO4FvwqYXk4/2lhbKZQebjXcTHiFNOIhdBi4HHIytb3FAVuG2uDEZtjUOzccSxxLxMQR9TEZg2GpZUxbeHIiWxseY5hnlhw57iILVy4wblXVFyvKw+IOYAHE1O4tblXYiAju03IVxL/twSzZAeKpYuuIxUBlEV6ZVu9MqaGOP9QoB5nPmZFfD/li0mlAXmCyvMqArTMsIUkRXMxbmp/cp99R0+F3mGeZ5w6h+0eo5dn+ohZ2P8SmhuIVLal0GAWdQBzn1KGBlZ5m8q3cMIfG1gh2ojpQYYlDa5iAA0SzDjD4AwlzXUYO4K0MBYnMsebhGyLcqD5HccM9wPg7llL/ItgInwajyNkIk2WTBRXg3MA67lRxmUzQwPDODh9S/E4l3NMsU3rUUs67HmUC48iCoZVL6tg/EvtQwKKZmNB9xMaeVTGuYNiaM8fDkq4uZBt8YZN8wZs3xNDeoLZTl9RoVzKm23mONQOjAqFuV0ykqqmkmjD7nqM0zOJRHFy+XLuvDDRaIEs3eIdpVY/xHIFxMTW0wXkuNwtZrBc1Cx0LfuHtRwe4qIqGJGhCIHtfUJWRbwxMJLWLgwM0aqDJ1PCxcFeZlnSaPUOzsItxVqYKJREdAE5riEm0dzqGJXVLt+QPLUu2P4iAlDqo9sfUYNI3dDf8AH8y2iSif2I/TKbOomXWYlwsxmVjYMrePyGz+4FCLTzHrconcPIU4rZEtkE9zGCQO4g5IQKfwPENLgz6hv2QZ6mD7VC5grMkQDb3MaLavbMO5Uf5hRmdEzn5O0UHieKGZpNzIORibqXzogMWsR0YmdaOb6nrcGgqsgwhOFxmoYqaUkLz3KLzE+pWJpj/2VrlgcTB5mQSMoIIrIojStt1zAv8AdAr4qlj+BB5mPUEu3XxCtl8cmIwAF0YgUWTjqFYcMuPEDxHiwPgiJUvZiZ+JPvxHoC5QUaPis5lrmRn483GPMrElvCxV3c2IW5vuEuf8JSUVEvGYLrEZaLVPTLUS2U3M1EWiJayvdQyeplMOdz7YYalrDUMOphtTFfEGIQJdp+we/wBost/SCEsk3xMVrfMINQzDQaL2RK1TKpRMm48R5jAYeaMCs/D03A3TMlwMbQ7en+4MfuNfUFiXjEc3cUbOROqqrn8cS/3yPuFTEUqrRzGtMHEdreSDMFMOBgayQvWMQpCdI5MNLNdQuFQov9ovP9I3KylaLYl6+Y5KGKYZQa2uiFhKmFxXaJyMV1at3Ux8hubjVRJWdR/Hx5w3uFDW1HyRNxiYfzxnJ3FViKHNzAJAXorOoqruGZ2xcmrMzw+4gHU8IZ3BGoDBRPMMZhK3AiyqFzyR2sgAGxJuVfuAMUQjLb0RBaPIH+5/ltnuFNAPcs7uBuGCwckerh1DJ8BluWCh+YQYxG25ZKMhqH8sFUGZS8ks7CAnKVm5UyYl3tFDtld3sJeN7ZlYi1UOvgT2zSVK8So+7+NGAGm5jrKZsD+wV5o+4IhF5AjAJpLiZhw/UF1EIrXSExzxFBYbqVF6IGPXyiZw6ahNDAIRtjAsZRgW3mHNEHS7gqyn1LNj6mXB6mbZJoAfcSswwnH9QokjqTcqPMN4QPFwBmG5XicEYviKGWK0uDY0y2bl/wD1Qw4jtuZ4jM9v8RImZr1AoSnipxo7R0BabqVHbBVJ0hgtiUwxCnEctyqZwA5VyTsjluFGmZOCYmvheVTmVeY9Jk7OEsMfCWYRWID8dRYm8EWtbjltjGDx1qC11UVfEHCyPIvXczR/iJgNZJYhpE8fBd43GeUNeID5Go9znOfwd5ifA4ShmN4UTIXY8fA8IFEwcXNxA0RMjUrzmMUya0Y5aFGyNF8SpUrGZjMWuYukuUruiN4hcqvEzFalll49z2WUKq4cxrHcVMxb7eEoZu8MRvMRlTzErDmWvamkU2fgkqVupbmDMzZ1GRYYzLZK+HpHo3MEriHCNcHbLTjfBMqzxozIQO9ER2cIf6OUMM/T/Ma8qeSorslx1PLMdwCUeInqCvBFbtCGln5ApYhMAsC2h0RIbagiTrftKs/uaZnSXWTBKS2WKyMXDTHEf/YuZbLcaggXKHjBAGN6jQ1AYMP5m0w3HxDKDPmNap2yjRbzBKCpdOYmVor1ElZieIkrErMMvEpyGJU3Le4LueaJmBZgCQWVR8RmyY8V0MKOougcdzcA7jNIKRi5lQU9ypSH4iinMvcWeY/vwY9yz2xDQjgsjcSBMfZb8TKIUi+JnsU4kXuCamXUCEYbeiYTB4iGbhu4AYijSMZUNSj7+OhmOpeaY6y3D2BcxCGxxUwbI06Fk5ivxLt5X+GZTJaYJQWygg3Ddzch4+BK+KgeJTArJMA7JfkSFm2VLxPDzBaAikGaX0RmDXlimRmnuC/qZlhgmkZwxXWZ5CJiDglxRs3OfSHrUWW1hqFC0zLP/crutS79zECP9S6ZmcRVqoJQhUAgxDBuZHxNuI9/mBzK8XP3MgjSMFaWmJyKzLohRB0bm8QdSzKlR7ZZeYG9Q04+GDWIlUkB9MfZFzLg7nXqHhqCwGeNTGXuLGJci9dQKeZ3F0yuWcwqQ7h51VPuVlvPxz+Y5jWxXUVKcYlTSW4loeaHEMcvZXMchbiZifkSO4kqM4ILKm2dwqsxXMwSxiMbj4bC7agxeJjs1L7LxB3qLkzG2rhmNv5hqvCagYgKgG5d/AnrC5QBPuCQa3Fsnud/oIBHN/Ew5Q5MoU233Auf7KzD9sQGC+o4aH0QYBS8aleO9L7gxs/UHDuVmVKGJ3HVRl73BBtKxiXZxjA7GKGmUdw2NS8g1HHFxHMNFiS0O4uFeMy21uXdeOY0QOYox+oI4lILyhAoA4KgygsXn6kNX2MwirwRU3REZa4IhckXljpItQTUuFSs/Dzf5Mh8D8NrvuK8n3E7jqVUwiTOkNQuYRQQ5xHXqcZ/JbCLVhF5rCcWY9TOn+yngE//2Q==',
    '21-stellar-nursery': 'data:image/jpeg;base64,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',
    '23-helium-caustics': 'data:image/jpeg;base64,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',
    '24-core-collapse': 'data:image/jpeg;base64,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',
    '32-qcd-vacuum': 'data:image/jpeg;base64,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'
  };
})(typeof window !== 'undefined' ? window : globalThis);
