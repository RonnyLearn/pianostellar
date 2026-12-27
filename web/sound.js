/* GlowPianoSound — звук пианино из SoundFont (.sf2) на Web Audio, без сторонних библиотек.

   Подключение (после glow-piano.js, до того как страница обернёт noteOn/noteOff своими обработчиками):
     const sound = new GlowPianoSound(piano, { url: 'sounds/SalC5Light2.sf2', volume: .8 });
     sound.setPedal(true/false)   — педаль сустейна: отпущенные ноты звучат, пока педаль нажата
     sound.setPedal(0…1, when)    — глубина педали (полупедаль с плавной MIDI-педали CC64); when — время по часам звука
     sound.set({ volume, enabled })
     sound.noteOn(m, vel, { when, gain, pitch, src, feel, tag }) / sound.noteOff(m, { when }) — ноты по расписанию (плеер MIDI ставит их заранее,
       ровно в ритм, даже если страница занята кадрами); sound.clock() — «сейчас» по часам звука; sound.flush(tag) — отпустить голоса владельца
     sound.setMidiCC(7 | 11, 0…127) — громкость и экспрессия с MIDI-клавиатуры; sound.allSoundOff(); sound.resetControllers()
     Источник ноты (srcFor → 'midi' | 'qwerty' | 'mouse' | 'playback'): «живость» (разброс силы, раскатка и баланс аккорда) нужна клавиатуре
     компьютера, а MIDI-клавиатура и записанные исполнения звучат как сыграно (midiFeel, playFeel)

   Что понимает из SF2: пресет (по умолчанию первый), зоны пресета и инструмента с keyRange/velRange,
   сэмплы (16 бит, моно/стерео-пары через pan), корневую ноту, подстройку, ослабление, петли и огибающую громкости
   (атака, задержка, спад, уровень, затухание). Модуляторы SF2 не разбираются — сила нажатия задаётся своей кривой.
*/
(function (root) {
  'use strict';

  // boost — постоянное усиление: сэмплы SF2 записаны с запасом (−9…−10 дБ ослабления в слоях), без него рояль звучит тихо
  // latency — буфер звука ('latency' быстрый отклик / 'balanced' / 'quality' чистый звук), rate — частота дискретизации ('auto' или Гц);
  // releaseMul — множитель затухания после отпускания, maxSustain — сколько секунд педаль держит отпущенную ноту (0 — сколько угодно),
  // tuning — строй ля первой октавы, Гц; invert — «пианино наоборот» (высокие клавиши звучат низко); master — общая громкость всего звука
  const DEFAULTS = { url: 'sounds/SalC5Light2.sf2', preset: 0, bank: 0, volume: .8, boost: 2.5, enabled: true, velCurve: 1.6, maxVoices: 256, humanize: .6, restrike: .2, chord: .7,
    latency: 'balanced', rate: 'auto', master: 1, releaseMul: 1, maxSustain: 0, maxNote: 0, tuning: 440, invert: false,
    eq: [0, 0, 0], reverb: { room: 'none', amount: .35, decay: 2.5, pre: .01, damp: .15 }, chorus: { mode: 'none', amount: 0, rate: 3, depth: 19 },
    echo: { mode: 'none', amount: 0, time: 97, fb: 80 }, ambient: 'off', ambientVol: .5, metro: { on: false, bpm: 100, beats: 4, vol: 1 },
    // filterMode: 'realism' (максимум реализма для любого пианино), 'auto' (подходящая обработка под SF2), 'current' (как у Salamander C5), 'original' (чистый оригинал SF2)
    filterMode: 'current',
    // midiFeel / playFeel — живость для MIDI-клавиатуры и плеера (0 — как сыграно, 1 — как у клавиатуры компьютера);
    // resonance — резонанс струн при нажатой педали; undamped — с этой ноты струны без демпферов (у рояля верх звенит после отпускания, 0 — выкл);
    // ccVol — слушать громкость (CC7) и экспрессию (CC11) с MIDI-клавиатуры
    // mirrorOut — дублировать звук на устройство вывода, чьё имя содержит эту строку (основной звук идёт в устройство
    // по умолчанию напрямую и без задержки); пустая строка — не дублировать
    // bassMaxForce — после 8 нажатий в секунду бассовые ноты (MIDI < bassMaxForceNote) играются с максимальной силой
    midiFeel: 0, playFeel: 1, resonance: .35, undamped: 90, ccVol: true, mirrorOut: 'CABLE Input',
    bassMaxForce: false, bassMaxForceNote: 48, bassMaxForceRate: 8,
    keyClick: 0, pedalClick: 0,
    sympathetic: 0, soundboard: 0, stereo: 0,
    bassDecay: 100, trebleDecay: 100,
    hammerNoise: 0, damperNoise: 0, releaseNoise: 0, unison: 0, unisonCents: 3, fadeMode: 'fixed',
    stretchTuning: 0, inharmonicity: 0, micPosition: 'close', lidPosition: 'open', keyBedNoise: 0, hammerPosition: 50 };
  const PED_DAMP = .2, PED_HOLD = .6;                                   // педаль: ниже — демпферы лежат на струнах, выше — подняты, между — полупедаль
  const UND_TAU = .55;                                                  // затухание струн без демпферов после отпускания (≈ 4 с до тишины)
  const RES_K = .10;                                                    // уровень резонанса струн при силе 100 %
  // помещения для реверберации: ранние отражения (с) и характер хвоста
  const ROOMS = {
    room: { early: [.006, .011, .017, .024, .031], dens: 1 }, studio: { early: [.004, .008, .013], dens: 1 },
    hall: { early: [.019, .031, .046, .062, .081], dens: 1 }, cathedral: { early: [.034, .057, .083, .112, .146], dens: 1 },
    cave: { early: [.045, .095, .16, .23, .31, .4], dens: .55 }, spring: { early: [], dens: 1, spring: true }
  };
  const G = { startOfs: 0, endOfs: 1, loopStartOfs: 2, loopEndOfs: 3, startCoarse: 4, filterFc: 8, filterQ: 9, modEnvToFilterFc: 11, endCoarse: 12, pan: 17,
    delayModEnv: 25, attackModEnv: 26, holdModEnv: 27, decayModEnv: 28, sustainModEnv: 29, releaseModEnv: 30,
    attack: 34, hold: 35, decay: 36, sustain: 37, release: 38,
    instrument: 41, keyRange: 43, velRange: 44, loopStartCoarse: 45, attenuation: 48, loopEndCoarse: 50, coarseTune: 51, fineTune: 52, sampleID: 53, sampleModes: 54, scaleTuning: 56, exclusiveClass: 57, rootKey: 58 };
  const tc = v => Math.pow(2, v / 1200);                               // таймценты → секунды
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  const voiceKey = (m, tag) => tag ? tag + ':' + m : m;
  const stretch = (m, cents) => cents * Math.pow(clamp((m - 69) / 39, 0, 1), 2);
  function parseKeys(raw) {
    try { return JSON.parse(raw || '{}') || {}; } catch { return {}; }
  }

  /* ---------- профили обработки под конкретные SF2 ----------
     current  — точная текущая обработка PianoStellar (сделанная под Salamander C5 Light)
     original — чистый оригинал SF2 (линейная динамика, без окраски, только страховка от клиппинга)
     auto     — подобранная обработка под каждый SF2 и тип пресета (без грязи, свистящего резонанса и тишины) */
  const SF_PROFILES = [
    { match: /salc5|salamander/i, id: 'salamander', label: 'Yamaha C5 (тёплый концертный)', boost: 2.5, velCurve: 1.6, humanize: .6, chord: .7, restrike: .2, resonance: .35, undamped: 90, eq: [0, 0, 0], comp: true, modEnv: false, maxQ: 18, normAtt: false },
    { match: /abbey.*steinway/i, id: 'abbey', label: 'Steinway D (раскрыть верх)', boost: 1.5, velCurve: 1.45, humanize: .55, chord: .65, restrike: .18, resonance: .32, undamped: 90, eq: [-.5, 0, 2.0], comp: true, modEnv: false, maxQ: 14, normAtt: false },
    { match: /chateau/i, id: 'chateau', label: 'Chateau Grand (мягкий баланс)', boost: 2.0, velCurve: 1.5, humanize: .5, chord: .6, restrike: .18, resonance: .30, undamped: 90, eq: [-.5, 0, .5], comp: true, modEnv: false, maxQ: 14, normAtt: false },
    { match: /chrome1047/i, id: 'chrome', label: 'Steinway mono (смягчить верх)', boost: 1.5, velCurve: 1.5, humanize: .5, chord: .6, restrike: .18, resonance: .28, undamped: 90, eq: [.5, -.5, -1.2], comp: true, modEnv: false, maxQ: 14, normAtt: false },
    { match: /nice.?steinway/i, id: 'nice-steinway', label: 'Nice Steinway (естественный)', boost: 1.35, velCurve: 1.45, humanize: .5, chord: .65, restrike: .18, resonance: .30, undamped: 90, eq: [0, 0, 0], comp: true, modEnv: false, maxQ: 14, normAtt: false },
    { match: /headroom/i, id: 'headroom', label: 'Headroom Piano (динамичный)', boost: 1.85, velCurve: 1.45, humanize: .45, chord: .6, restrike: .16, resonance: .32, undamped: 90, eq: [0, -.5, -.5], comp: true, modEnv: false, maxQ: 14, normAtt: false },
    { match: /soft\s*piano|mutedpiano/i, id: 'soft', label: 'Soft Piano (войлочный, выровнен)', boost: 1.55, velCurve: 1.35, humanize: .3, chord: .5, restrike: .22, resonance: .22, undamped: 0, eq: [-1.0, 0, 1.0], comp: true, modEnv: false, maxQ: 12, normAtt: true },
    { match: /harpsichord|zell/i, id: 'harpsichord', label: 'Клавесин 1737 (без рояльных эффектов)', boost: 1.0, velCurve: 1.0, humanize: .15, chord: .2, restrike: .08, resonance: 0, undamped: 0, eq: [.5, -1.0, -2.5], comp: false, modEnv: false, maxQ: 12, normAtt: false },
    { match: /generaluser/i, id: 'generaluser', label: 'GeneralUser GS (ModEnv + защита Q)', boost: 1.25, velCurve: 1.3, humanize: .2, chord: .25, restrike: .12, resonance: 0, undamped: 0, eq: [.5, -.5, -.5], comp: true, modEnv: true, maxQ: 12, normAtt: true, gm: true },
    { match: /sgm/i, id: 'sgm', label: 'SGM v2.01 (ModEnv + защита Q)', boost: 1.2, velCurve: 1.3, humanize: .2, chord: .25, restrike: .12, resonance: 0, undamped: 0, eq: [.5, -.5, 0], comp: true, modEnv: true, maxQ: 12, normAtt: true, gm: true },
    { match: /nice.?keys/i, id: 'nice-keys', label: 'Nice Keys (ModEnv + баланс)', boost: 1.25, velCurve: 1.35, humanize: .25, chord: .35, restrike: .14, resonance: .1, undamped: 0, eq: [0, -.5, .5], comp: true, modEnv: true, maxQ: 12, normAtt: true, gm: true },
  ];
  const AUTO_FALLBACK = { id: 'generic', label: 'Универсальный (сбалансированный)', boost: 1.35, velCurve: 1.4, humanize: .35, chord: .45, restrike: .15, resonance: .15, undamped: 0, eq: [0, 0, 0], comp: true, modEnv: true, maxQ: 14, normAtt: true };
  function profileFor(urlOrName, presetName, presetNo, bankNo, mode) {
    const key = String(urlOrName || '');
    const pn = String(presetName || '').toLowerCase();
    const isDrum = bankNo >= 120 || /drum|perc|kit|sfx/i.test(pn);
    const isPadOrOrgan = /pad|organ|synth|string|choir|brass|flute|sax|horn|lead|vox/i.test(pn);
    const sfBase = SF_PROFILES.find(p => p.match.test(key)) || AUTO_FALLBACK;

    if (mode === 'original') {
      return { mode: 'original', id: 'original', label: 'Оригинал SF2 (без окраски)', boost: 1.0, velCurve: 1.0, humanize: 0, chord: 0, restrike: .05, resonance: 0, bodyRes: 0, undamped: 0, eq: [0, 0, 0], comp: false, modEnv: true, maxQ: 18, normAtt: false, velFilter: false, keyPan: 0, relPitch: false };
    }
    if (mode === 'current') {
      return { mode: 'current', id: 'current', label: 'Как было (Salamander C5)', boost: 2.5, velCurve: 1.6, humanize: null, chord: null, restrike: null, resonance: null, bodyRes: 0, undamped: null, eq: [0, 0, 0], comp: true, modEnv: false, maxQ: 40, normAtt: false, velFilter: false, keyPan: 0, relPitch: false };
    }
    if (mode === 'realism') {
      const p = {
        mode: 'realism', id: 'realism', label: 'Максимум реализма (живое пианино)',
        boost: clamp(sfBase.boost, 1.15, 2.4),
        velCurve: 1.38,
        humanize: null, chord: null, restrike: null, resonance: null, undamped: null,
        eq: [clamp((sfBase.eq[0] || 0) + .8, -4, 4), clamp((sfBase.eq[1] || 0) - .4, -4, 4), clamp((sfBase.eq[2] || 0) + .8, -4, 4)],
        comp: false,
        modEnv: true,
        maxQ: 12,
        normAtt: true,
        velFilter: true,
        keyPan: 1,
        relPitch: true,
      };
      if (isDrum) {
        p.label += ' · ударные'; p.velCurve = 1.1; p.humanize = .1; p.chord = 0; p.restrike = .05; p.resonance = 0; p.bodyRes = 0; p.undamped = 0; p.velFilter = false; p.keyPan = 0; p.relPitch = false;
      } else if (isPadOrOrgan) {
        p.label += ' · протяжный'; p.resonance = 0; p.bodyRes = 0; p.undamped = 0; p.velFilter = false; p.humanize = .2; p.chord = .25; p.restrike = .18; p.keyPan = .12;
      }
      return p;
    }
    const p = Object.assign({ mode: 'auto', bodyRes: 0, velFilter: false, keyPan: 0, relPitch: false }, sfBase);
    // Подстройка внутри наборов / мульти-пресетных SF2
    if (isDrum) {
      p.label += ' · ударные'; p.velCurve = 1.0; p.humanize = 0; p.chord = 0; p.restrike = .05; p.resonance = 0; p.undamped = 0;
    } else if (isPadOrOrgan) {
      p.resonance = 0; p.undamped = 0; p.humanize = Math.min(p.humanize, .15); p.chord = Math.min(p.chord, .2);
    } else if (sfBase.gm && bankNo === 0 && presetNo >= 0 && presetNo <= 5) {
      p.label += ' · рояль'; p.velCurve = 1.45; p.resonance = .2; p.undamped = 90; p.humanize = .4; p.chord = .5;
    } else if (sfBase.gm && /piano|rhodes|wurli|ep|clav/i.test(pn)) {
      p.velCurve = 1.35; p.resonance = /piano/i.test(pn) ? .15 : 0; p.undamped = 0;
    }
    return p;
  }

  /* ---------- разбор SF2 ---------- */
  function parseSF2(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    const str = (o, n) => { let s = ''; for (let i = 0; i < n; i++) { const c = u8[o + i]; if (!c) break; s += String.fromCharCode(c); } return s; };
    if (str(0, 4) !== 'RIFF' || str(8, 4) !== 'sfbk') throw new Error('Не SoundFont 2');
    const chunks = {};
    const walk = (o, end) => {
      while (o + 8 <= end) {
        const id = str(o, 4), size = dv.getUint32(o + 4, true);
        if (id === 'LIST') walk(o + 12, o + 8 + size); else chunks[id] = { o: o + 8, size };
        o += 8 + size + (size & 1);
      }
    };
    walk(12, buf.byteLength);
    const rec = (id, size, f) => { const c = chunks[id], out = []; for (let o = c.o; o + size <= c.o + c.size; o += size) out.push(f(o)); return out; };
    const phdr = rec('phdr', 38, o => ({ name: str(o, 20), preset: dv.getUint16(o + 20, true), bank: dv.getUint16(o + 22, true), bag: dv.getUint16(o + 24, true) }));
    const pbag = rec('pbag', 4, o => dv.getUint16(o, true));
    const ibag = rec('ibag', 4, o => dv.getUint16(o, true));
    const gen = o => ({ op: dv.getUint16(o, true), s: dv.getInt16(o + 2, true), lo: u8[o + 2], hi: u8[o + 3] });
    const pgen = rec('pgen', 4, gen), igen = rec('igen', 4, gen);
    const inst = rec('inst', 22, o => ({ name: str(o, 20), bag: dv.getUint16(o + 20, true) }));
    const shdr = rec('shdr', 46, o => ({ name: str(o, 20), start: dv.getUint32(o + 20, true), end: dv.getUint32(o + 24, true), ls: dv.getUint32(o + 28, true), le: dv.getUint32(o + 32, true),
      rate: dv.getUint32(o + 36, true), pitch: u8[o + 40], corr: dv.getInt8(o + 41), link: dv.getUint16(o + 42, true), type: dv.getUint16(o + 44, true) }));
    const smpl = chunks.smpl ? new Int16Array(buf, chunks.smpl.o, chunks.smpl.size >> 1) : null;
    // зоны: генераторы зоны → словарь; глобальная зона (без instrument / sampleID) — значения по умолчанию для остальных
    const zones = (bags, gens, from, to, last) => {
      const out = []; let glob = null;
      for (let b = from; b < to; b++) {
        const z = {}; for (let g = bags[b]; g < bags[b + 1]; g++) z[gens[g].op] = gens[g];
        if (z[last]) out.push(z); else if (b === from) glob = z;
      }
      return { glob: glob || {}, zones: out };
    };
    return { phdr, pbag, ibag, pgen, igen, inst, shdr, smpl, zones };
  }

  // зоны выбранного пресета, развёрнутые до сэмплов: всё, что нужно для игры ноты
  function buildRegions(sf, presetNo, bankNo) {
    const { phdr, pbag, ibag, pgen, igen, inst, shdr } = sf;
    let pi = phdr.findIndex((p, i) => i < phdr.length - 1 && p.preset === presetNo && p.bank === bankNo);
    if (pi < 0) pi = 0;
    const P = sf.zones(pbag, pgen, phdr[pi].bag, phdr[pi + 1].bag, G.instrument);
    const regions = [];
    const val = (zs, op, def) => { for (const z of zs) if (z && z[op]) return z[op].s; return def; };
    // Внутри пресета локальная зона заменяет глобальную. К инструменту прибавляем только одно значение.
    const add = (zs, op) => val(zs, op, 0);
    const range = (zs, op) => { let lo = 0, hi = 127; for (const z of zs) if (z && z[op]) { lo = Math.max(lo, z[op].lo); hi = Math.min(hi, z[op].hi); } return [lo, hi]; };
    for (const pz of P.zones) {
      const ii = pz[G.instrument].s & 0xffff;
      if (!inst[ii + 1]) continue;
      const I = sf.zones(ibag, igen, inst[ii].bag, inst[ii + 1].bag, G.sampleID);
      for (const iz of I.zones) {
        const izs = [iz, I.glob], pzs = [pz, P.glob], sample = iz[G.sampleID].s & 0xffff, S = shdr[sample];
        if (!S || S.rate < 8000 || S.rate > 192000 || !sf.smpl) continue;
        const [kLo, kHi] = range([iz, I.glob, pz, P.glob], G.keyRange), [vLo, vHi] = range([iz, I.glob, pz, P.glob], G.velRange);
        if (kLo > kHi || vLo > vHi) continue;
        const ofs = (fine, coarse) => val(izs, fine, 0) + val(izs, coarse, 0) * 32768;
        const root = val(izs, G.rootKey, -1) >= 0 ? val(izs, G.rootKey, -1) : S.pitch;
        const start = S.start + ofs(G.startOfs, G.startCoarse), end = S.end + ofs(G.endOfs, G.endCoarse);
        if (start < 0 || end <= start || end > sf.smpl.length) continue;
        regions.push({
          kLo, kHi, vLo, vHi, S, sample, start, end,
          ls: S.ls + ofs(G.loopStartOfs, G.loopStartCoarse), le: S.le + ofs(G.loopEndOfs, G.loopEndCoarse),
          loop: (val(izs, G.sampleModes, 0) & 1) === 1,
          root, scale: val(izs, G.scaleTuning, 100),
          tune: (val(izs, G.coarseTune, 0) + add(pzs, G.coarseTune)) * 100 + val(izs, G.fineTune, 0) + add(pzs, G.fineTune) + S.corr,
          att: Math.max(0, val(izs, G.attenuation, 0) + add(pzs, G.attenuation)),          // сантибелы
          pan: clamp((val(izs, G.pan, 0) + add(pzs, G.pan)) / 500, -1, 1),
          // низкочастотный фильтр: в Salamander Light им сделаны слои силы нажатия (тихо — глуше, громко — ярче)
          fc: clamp(val(izs, G.filterFc, 13500) + add(pzs, G.filterFc), 1500, 13500),
          fq: Math.max(0, val(izs, G.filterQ, 0) + add(pzs, G.filterQ)),
          // огибающая модуляции фильтра (критична для GeneralUser GS, SGM, Nice Keys)
          modFc: clamp(val(izs, G.modEnvToFilterFc, 0) + add(pzs, G.modEnvToFilterFc), -12000, 12000),
          mDelay: tc(val(izs, G.delayModEnv, -12000) + add(pzs, G.delayModEnv)),
          mAttack: tc(val(izs, G.attackModEnv, -12000) + add(pzs, G.attackModEnv)),
          mHold: tc(val(izs, G.holdModEnv, -12000) + add(pzs, G.holdModEnv)),
          mDecay: tc(val(izs, G.decayModEnv, -12000) + add(pzs, G.decayModEnv)),
          mSus: clamp(val(izs, G.sustainModEnv, 0) + add(pzs, G.sustainModEnv), 0, 1000) / 1000,
          mRelease: tc(val(izs, G.releaseModEnv, -12000) + add(pzs, G.releaseModEnv)),
          excl: Math.max(0, val(izs, G.exclusiveClass, 0)),
          attack: tc(val(izs, G.attack, -12000) + add(pzs, G.attack)), hold: tc(val(izs, G.hold, -12000) + add(pzs, G.hold)),
          decay: tc(val(izs, G.decay, -12000) + add(pzs, G.decay)), sus: clamp(val(izs, G.sustain, 0) + add(pzs, G.sustain), 0, 1440),
          release: tc(val(izs, G.release, -12000) + add(pzs, G.release))
        });
      }
    }
    // стереопары: левый и правый сэмплы одной зоны (связаны в SF2 через sampleLink) играем одним двухканальным голосом —
    // вдвое меньше узлов Web Audio и без панорамы; при сотнях нот звук не захлёбывается
    for (const r of regions) {
      if (r.pan >= 0 || r.pair || r.skip) continue;
      const q = regions.find(x => !x.skip && x !== r && x.pan > 0 && x.sample === r.S.link && x.S.link === r.sample && x.S.rate === r.S.rate && x.root === r.root && x.tune === r.tune && x.kLo === r.kLo && x.kHi === r.kHi && x.vLo === r.vLo && x.vHi === r.vHi);
      if (q) { r.pair = q; q.skip = true; r.pan = 0; }
    }
    const out = regions.filter(r => !r.skip);
    // запоминаем минимальное ослабление в пресете (например, Soft Piano имеет att=500 cB = −50 дБ на всех зонах)
    let minAtt = Infinity;
    for (const r of out) if (r.att < minAtt) minAtt = r.att;
    out._minAtt = Number.isFinite(minAtt) ? minAtt : 0;
    out.byKey = Array.from({ length: 128 }, () => []);
    for (const r of out) for (let m = r.kLo; m <= Math.min(127, r.kHi); m++) out.byKey[m].push(r);
    out.c5 = /Salamander Light/i.test(phdr[pi].name);
    if (!out.c5 && /piano|grand|steinway|yamaha/i.test(phdr[pi].name) && bankNo < 120) measurePiano(out, sf.smpl);
    return out;
  }

  // Запас громкости в разных SF2 отличается на десятки дБ. Один раз при
  // выборе рояля измеряем начало записей и берём медиану по середине клавиатуры.
  // Коррекция общая для слоя, а не для каждой ноты: естественный баланс остаётся.
  function measurePiano(regions, pcm) {
    const energy = new Map(), levels = new Map();
    const power = r => {
      if (!energy.has(r.start)) {
        const end = Math.min(r.end, r.start + r.S.rate * .3);
        const step = Math.max(1, Math.floor(r.S.rate / 4000));
        let sum = 0, count = 0;
        for (let i = r.start; i < end; i += step) { sum += pcm[i] ** 2; count++; }
        energy.set(r.start, sum / count / 32768 ** 2);
      }
      return energy.get(r.start);
    };
    const shift = regions._minAtt > 200 ? regions._minAtt - 60 : 0;
    for (const zone of regions) {
      const vel = Math.max(1, Math.round((zone.vLo + zone.vHi) / 2));
      if (!levels.has(vel)) {
        const keys = [];
        for (let m = 36; m <= 84; m++) {
          let sum = 0;
          for (const r of regions.byKey[m]) if (r.vLo <= vel && vel <= r.vHi) {
            const energy = r.pair ? power(r) + power(r.pair) : power(r);
            sum += energy * .5 * 10 ** (-(r.att - shift) / 100);
          }
          if (sum > 0) keys.push(sum);
        }
        keys.sort((a, b) => a - b);
        levels.set(vel, Math.sqrt(keys[keys.length >> 1] || 0));
      }
      zone.reference = levels.get(vel);
    }
  }

  // У C5 Light семь зон используют одни и те же записи. Два одинаковых источника
  // при кроссфейде удвоили бы амплитуду. Интерполируем их фильтр, а скачок на
  // 9 дБ при 111→112 заменяем непрерывной кривой. Слой harm звучит отдельно.
  function layers(regions, pm, vel, smooth) {
    const key = regions.c5 ? clamp(pm, 21, 108) : pm;
    const zones = regions.byKey[key] || [];
    const active = zones.filter(r => vel >= r.vLo && vel <= r.vHi);
    if (!smooth) return active;
    const result = [];
    for (const r of active) {
      if (r.vLo <= 1 && r.vHi >= 127) { result.push(r); continue; }
      const mid = (r.vLo + r.vHi) / 2, up = vel >= mid;
      const next = zones.filter(q => q.pan === r.pan && (up ? q.vLo === r.vHi + 1 : q.vHi === r.vLo - 1));
      const q = next.length === 1 ? next[0] : null;
      if (regions.c5) {
        const w = q ? clamp((vel - mid) / ((q.vLo + q.vHi) / 2 - mid), 0, 1) : 0;
        result.push({ ...r, fc: q ? r.fc + (q.fc - r.fc) * w : r.fc, att: 100 - 26 * (vel / 127) ** 2 });
        continue;
      }
      // Для разных записей плавно смешиваем только соседние, неперекрывающиеся зоны.
      if (!q || active.some(other => other !== r && other.pan === r.pan)) { result.push(r); continue; }
      if (q.sample === r.sample) {
        const w = clamp((vel - mid) / ((q.vLo + q.vHi) / 2 - mid), 0, 1);
        const mix = k => r[k] + (q[k] - r[k]) * w;
        result.push({ ...r, fc: mix('fc'), att: mix('att'), modFc: mix('modFc'), reference: r.reference && mix('reference') });
        continue;
      }
      const width = Math.min(6, (r.vHi - r.vLo + 1) / 2, (q.vHi - q.vLo + 1) / 2);
      const distance = up ? r.vHi + .5 - vel : vel - r.vLo + .5;
      if (distance >= width) result.push(r);
      else {
        const theta = (1 - distance / width) * Math.PI / 4;
        result.push({ ...r, weight: Math.cos(theta) }, { ...q, weight: Math.sin(theta) });
      }
    }
    return result;
  }

  /* ---------- плеер ---------- */
  class GlowPianoSound {
    constructor(piano, opts = {}) {
      this.piano = piano; this.o = Object.assign({}, DEFAULTS, opts);
      this.voices = new Map(); this.pedal = false; this.pedalHeld = new Map(); this.ready = false; this.buffers = new Map();
      this.live = new Set();                                           // все звучащие голоса, включая затухающие после отпускания
      this.down = new Set();                                           // клавиши, которые сейчас зажаты (для звука; у плеера — по его расписанию)
      this.pedalLvl = 0; this.quiet = false; this.cc = { vol: 1, expr: 1 };
      this._ranges = parseKeys(this.o.keyVelRange); this._softness = parseKeys(this.o.keySoft);
      this._pending = new Map(); this._mechanics = new Set();
      this._pressTimes = [];                                          // метки времени нажатий для басс-форса
      this._initCtx();
      // педаль держит отпущенную ноту не дольше maxSustain секунд
      setInterval(() => {
        const now = this.ctx.currentTime, lim = this.o.maxSustain, maxNote = +this.o.maxNote;
        this._limit();
        if (lim > 0) for (const [key, since] of this.pedalHeld) if (now - since >= lim) this._stop(key);
        for (const v of this.live) {
          if (v.dead) continue;
          if (v.soft && now > v.relT + .1 && v.g.gain.value < v.peak * 1e-3) this._retire(v, now, .03);
          else if (maxNote > 0 && !v.released && now - v.t0 >= maxNote) this._retire(v, now, .8);
        }
      }, 100);
      // браузер разрешает звук только после действия пользователя — будим контекст при первом нажатии
      const wake = () => { if (this.ctx.state !== 'running') this.ctx.resume(); };
      ['pointerdown', 'keydown', 'touchstart'].forEach(t => root.addEventListener(t, wake, { capture: true, passive: true }));
      // ноты: оборачиваем noteOn/noteOff пианино (страница добавит свои обёртки поверх — к нам придёт уже итоговая нота и сила)
      const on0 = piano.noteOn.bind(piano), off0 = piano.noteOff.bind(piano), all0 = piano.allOff.bind(piano);
      // quiet — плеер сам ставит звук по расписанию, а через пианино идёт только картинка
      // nextOn — опции следующей ноты от страницы (when: аккорд Sheet Pad вступает по часам звука — таймер страницы слишком груб)
      piano.noteOn = (m, v = 100, ...a) => { const r = on0(m, v, ...a), op = this.nextOn; this.nextOn = null; this.noteOn(m, piano.velo[m] || v, op); return r; };
      piano.noteOff = (m, ...a) => { const r = off0(m, ...a); this.noteOff(m); return r; };
      piano.allOff = (...a) => { const r = all0(...a); this.allOff(); return r; };
      piano.sound = this;
      this.loaded = this.load(this.o.url);
    }
    activeProfile() {
      let pname = '';
      if (this.sf && this.sf.phdr) {
        const p = this.sf.phdr.find((x, i) => i < this.sf.phdr.length - 1 && x.preset === this.o.preset && x.bank === this.o.bank);
        if (p) pname = p.name;
      }
      return profileFor(this.o.sfName || this.o.url, pname, this.o.preset, this.o.bank, this.o.filterMode || 'auto');
    }
    set(opts) {
      if ('keyVelRange' in opts && opts.keyVelRange !== this.o.keyVelRange) this._ranges = parseKeys(opts.keyVelRange);
      if ('keySoft' in opts && opts.keySoft !== this.o.keySoft) this._softness = parseKeys(opts.keySoft);
      Object.assign(this.o, opts);
      if ((this.o.latency + '|' + this.o.rate) !== this._ctxKey) this._initCtx();   // буфер и частота — только с новым контекстом
      const o = this.o, t = this.ctx.currentTime, prof = this.activeProfile();
      this._prof = prof;
      const boost = prof.mode === 'current' ? o.boost : prof.boost;
      const lid = prof.mode === 'original' ? 'open' : o.lidPosition;
      const lidGain = lid === 'closed' ? .79 : lid === 'half' ? .91 : 1;
      this.out.gain.setTargetAtTime(o.enabled ? o.volume * boost * lidGain : 0, t, .03);
      this.master.gain.setTargetAtTime(o.master, t, .03);
      if (this.comp) {
        this.comp.ratio.setTargetAtTime(prof.comp ? 4 : 1, t, .04);
        this.comp.threshold.setTargetAtTime(prof.comp ? -10 : 0, t, .04);
      }
      if (!o.enabled) this.allOff(true);
      this._ccApply();
      this._fx();
      this._ambient();
      this._metro();
      return this;
    }

    /* ---------- контекст и цепочка: рояль → эквалайзер → (хорус, эхо, реверберация) → общая громкость → ограничитель ---------- */
    // Буфер (задержка) и частота задаются только при создании контекста: при их смене контекст пересоздаётся —
    // звучащие ноты коротко гаснут, сэмплы заново не читаются (AudioBuffer подходит любому контексту)
    _initCtx() {
      const AC = root.AudioContext || root.webkitAudioContext, o = this.o;
      const opt = { latencyHint: { latency: 0, balanced: 'interactive', quality: 'playback' }[o.latency] ?? 'interactive' };
      if (+o.rate) opt.sampleRate = +o.rate;
      if (this.ctx) {
        this.allSoundOff(); this.grp = null;
        this.live.clear(); this.voices.clear(); this.pedalHeld.clear(); this.down.clear(); this._ck = null;
        this._ambStop(); clearInterval(this._metT); this._metT = 0;
        const old = this.ctx; setTimeout(() => old.close().catch(() => {}), 300);
      }
      this.ctx = new AC(opt); this._ctxKey = o.latency + '|' + o.rate; this._modOsc = this._modG = null;   // вибрато — заново в новом контексте
      this._graph();
      this._fxKey = this._irKey = this._ambKey = this._metKey = this._resKey = null;
    }
    _graph() {
      const c = this.ctx, o = this.o, G = v => { const g = c.createGain(); g.gain.value = v; return g; };
      this.out = G(o.enabled ? o.volume * o.boost : 0);                       // рояль
      this.midiBus = G(1); this.midiBus.connect(this.out);                     // ноты с MIDI-клавиатуры: её громкость (CC7) и экспрессия (CC11)
      // эквалайзер: низ — полка 220 Гц, середина — колокол 1 кГц, верх — полка 4,5 кГц
      const lo = c.createBiquadFilter(), mid = c.createBiquadFilter(), hi = c.createBiquadFilter();
      lo.type = 'lowshelf'; lo.frequency.value = 220; mid.type = 'peaking'; mid.frequency.value = 1000; mid.Q.value = .8; hi.type = 'highshelf'; hi.frequency.value = 4500;
      this.eqN = [lo, mid, hi];
      this.bus = G(1); this.out.connect(lo).connect(mid).connect(hi).connect(this.bus);
      this.master = G(o.master);
      this.bus.connect(this.master);
      // Моды деки возбуждаются самим роялем. В паузах и при отключённом
      // инструменте нет ни гула, ни отдельных шумовых голосов на каждую ноту.
      this.body = G(0);
      for (const hz of [93, 154, 237]) {
        const mode = c.createBiquadFilter();
        mode.type = 'bandpass'; mode.frequency.value = hz; mode.Q.value = 3.2;
        this.bus.connect(mode).connect(this.body);
      }
      this.body.connect(this.master);
      // хорус / флэнджер: две линии задержки, их качают медленные генераторы в противофазе, линии разведены влево и вправо
      this.cho = { wet: G(0), lines: [] };
      for (const side of [-1, 1]) {
        const d = c.createDelay(.06), lfo = c.createOscillator(), dep = G(0), fb = G(0), pan = c.createStereoPanner();
        lfo.type = 'sine'; lfo.connect(dep).connect(d.delayTime); lfo.start(c.currentTime + (side > 0 ? .37 : 0));
        pan.pan.value = side * .75; d.connect(fb).connect(d);
        this.bus.connect(d); d.connect(pan).connect(this.cho.wet);
        this.cho.lines.push({ d, lfo, dep, fb, side });
      }
      this.cho.wet.connect(this.master);
      // эхо: две линии задержки, повторы темнеют (фильтр в обратной связи, как у ленточного эха); «Стерео» — повторы скачут влево-вправо
      const E = this.echo = { send: G(0), wet: G(1), d: [c.createDelay(2), c.createDelay(2)], lp: [], self: [], cross: [], pan: [] };
      for (let i = 0; i < 2; i++) {
        const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 4200; E.lp.push(lp);
        E.self.push(G(0)); E.cross.push(G(0)); const pn = c.createStereoPanner(); E.pan.push(pn);
        E.d[i].connect(lp); lp.connect(E.self[i]).connect(E.d[i]); lp.connect(pn).connect(E.wet);
      }
      E.lp[0].connect(E.cross[0]).connect(E.d[1]); E.lp[1].connect(E.cross[1]).connect(E.d[0]);
      this.bus.connect(E.send).connect(E.d[0]); E.wet.connect(this.master);
      // реверберация: предзадержка → свёртка с откликом помещения → мокрый сигнал
      this.rev = { send: G(0), pre: c.createDelay(.25), conv: c.createConvolver(), wet: G(1) };
      this.rev.conv.normalize = false;
      this.bus.connect(this.rev.send).connect(this.rev.pre).connect(this.rev.conv).connect(this.rev.wet).connect(this.master);
      // фон и метроном — мимо эффектов рояля
      this.ambG = G(0); this.ambG.connect(this.master);
      this.metG = G(1); this.metG.connect(this.master);
      // резонанс струн: при поднятых демпферах звучащие ноты будят остальные струны — звук рояля через «банк струн» (см. _resIR)
      this.res = { send: G(0), conv: c.createConvolver(), wet: G(1) };
      this.res.conv.normalize = false;
      this.bus.connect(this.res.send).connect(this.res.conv).connect(this.res.wet).connect(this.master);
      // выход: сжатие → ограничитель → мягкое скругление вершин. Компрессор Web Audio сам добавляет усиление и пропускает
      // пики выше 0 дБ: одна нота fff и плотные MIDI-файлы с педалью давали перегрузку (треск). Ограничитель держит пики
      // ниже −1,5 дБ, а скругление — последняя страховка; в обычной игре они не включаются и звук не меняется
      this.comp = c.createDynamicsCompressor();
      this.comp.threshold.value = -10; this.comp.knee.value = 12; this.comp.ratio.value = 4; this.comp.attack.value = .003; this.comp.release.value = .25;
      const lim = this.lim = c.createDynamicsCompressor();
      lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = .001; lim.release.value = .12;
      const trim = G(.821);                                                   // снимает собственное усиление ограничителя (+1,7 дБ)
      const pre = G(.5), clip = c.createWaveShaper(), N = 8193, cv = new Float32Array(N);
      for (let i = 0; i < N; i++) { const x = (i / (N - 1) * 2 - 1) * 2, a = Math.abs(x); cv[i] = a <= .9 ? x : Math.sign(x) * (.9 + .1 * Math.tanh((a - .9) / .1)); }
      clip.curve = cv; clip.oversample = '2x';
      this.master.connect(this.comp).connect(lim).connect(trim).connect(pre).connect(clip).connect(c.destination);
      this.outNode = clip;                                                    // итоговый звук (для записи видео)
      // шум для фона: 4 с белого шума, стерео
      const nb = this.noise = c.createBuffer(2, c.sampleRate * 4, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) { const d = nb.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
      this._mirror();
    }
    // дубль звука на второе устройство (o.mirrorOut, например виртуальный кабель для трансляции): основной вывод
    // идёт в устройство по умолчанию напрямую и без задержки, копия — через поток в отдельный контекст на том устройстве
    async _mirror() {
      const c = this.ctx, name = this.o.mirrorOut;
      if (this._mirC) { const old = this._mirC; this._mirC = null; setTimeout(() => old.close().catch(() => {}), 300); }
      if (!name || !navigator.mediaDevices || !c.createMediaStreamDestination) return;
      const tap = this._mirTap = c.createMediaStreamDestination();
      this.outNode.connect(tap);
      try {
        // подписи устройств видны после разрешения на микрофон (в main.js оно уже дано); микрофон сразу отпускаем
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        s.getTracks().forEach(t => t.stop());
        if (this.ctx !== c || this._mirTap !== tap) return;                    // контекст уже пересоздан — настройка повторится
        const dev = (await navigator.mediaDevices.enumerateDevices()).find(d => d.kind === 'audiooutput' && d.label.includes(name));
        if (!dev) { console.warn('[sound] устройство для дубля не найдено:', name); return; }
        const AC = root.AudioContext || root.webkitAudioContext, c2 = this._mirC = new AC();
        if (c2.setSinkId) await c2.setSinkId(dev.deviceId);
        c2.createMediaStreamSource(tap.stream).connect(c2.destination);
        console.log('[sound] звук дублируется на:', dev.label);
      } catch (e) { console.warn('[sound] дубль вывода:', e.message); }
    }
    // параметры эффектов (дёшево, можно на каждый сдвиг ползунка); отклик помещения пересчитывается, только когда он изменился
    _fx() {
      const o = this.o, c = this.ctx, t = c.currentTime, S = (p, v) => p.setTargetAtTime(v, t, .04);
      const peq = (this._prof && this._prof.eq) || [0, 0, 0];
      const clean = this._prof.mode === 'original';
      const mic = clean ? 'hybrid' : o.micPosition;
      const lidHi = clean ? 0 : o.lidPosition === 'closed' ? -4 : o.lidPosition === 'half' ? -1.7 : 0;
      const micHi = mic === 'close' ? .65 : mic === 'room' ? -1 : 0;
      o.eq.forEach((db, i) => S(this.eqN[i].gain, clamp((+db || 0) + (peq[i] || 0) + (i === 2 ? lidHi + micHi : 0), -12, 12)));
      S(this.body.gain, clean ? 0 : clamp(o.soundboard / 100, 0, 1) * .45);
      // хорус: скорость 0–127 → 0,05–4 Гц, глубина 0–127 → до 6 мс качания; флэнджер — короткая задержка с обратной связью
      const ch = o.chorus, fl = ch.mode === 'flanger', on = ch.mode !== 'none' && ch.amount > 0;
      const rate = .05 + (ch.rate / 127) * 4, depth = (ch.depth / 127) * (fl ? .0022 : .006), base = fl ? .003 : .014;
      S(this.cho.wet.gain, on ? ch.amount * (fl ? .9 : .75) : 0);
      for (const L of this.cho.lines) {
        S(L.d.delayTime, base + depth); S(L.dep.gain, depth); S(L.fb.gain, fl ? .55 : 0);
        L.lfo.frequency.setTargetAtTime(rate * (L.side > 0 ? 1.13 : 1), t, .05);
      }
      // эхо: время 0–115 → 0,06–1,1 с, повторы 0–127 → обратная связь до 0,85
      const e = o.echo, E = this.echo, eon = e.mode !== 'none' && e.amount > 0, pp = e.mode === 'pan';
      const dt = .06 + (e.time / 115) * 1.04, fb = (e.fb / 127) * .85;
      S(E.send.gain, eon ? e.amount * .8 : 0);
      E.d.forEach(d => S(d.delayTime, dt));
      S(E.self[0].gain, pp ? 0 : fb); S(E.self[1].gain, 0);
      S(E.cross[0].gain, pp ? fb : 0); S(E.cross[1].gain, pp ? fb : 0);
      S(E.pan[0].pan, pp ? -.8 : 0); S(E.pan[1].pan, .8);
      // реверберация
      const r = o.reverb, ron = r.room !== 'none' && r.amount > 0;
      S(this.rev.send.gain, ron ? Math.pow(r.amount, 1.1) * (mic === 'close' ? .55 : mic === 'room' ? 1.5 : 1) : 0);
      S(this.rev.pre.delayTime, clamp(r.pre, 0, .2));
      const key = ron ? [r.room, (+r.decay).toFixed(1), (+r.damp).toFixed(2), c.sampleRate].join() : null;
      if (key && key !== this._irKey) {
        this._irKey = key; clearTimeout(this._irT);
        this._irT = setTimeout(() => { if (this._irKey === key) this.rev.conv.buffer = this._makeIR(r.room, +r.decay, +r.damp); }, 120);
      }
      // резонанс струн: «банк струн» строится один раз на контекст, понемногу, в фоне
      const resKey = [o.tuning, o.stretchTuning, o.inharmonicity].join();
      if (this._resLvl(1) > 0 && this._resKey !== resKey) {
        this._resKey = resKey;
        const valid = () => this.ctx === c && this._resKey === resKey;
        this._resIR(c, valid, ir => { if (valid()) this.res.conv.buffer = ir; });
      }
      S(this.res.send.gain, this._resLvl());
    }
    _resLvl(level = this.pedalLvl) {
      const p = this._prof || {};
      if (p.mode === 'original' || p.resonance === 0) return 0;
      const ped = clamp((level - PED_DAMP) / (1 - PED_DAMP), 0, 1);
      const sympat = clamp(this.o.sympathetic / 100, 0, 1);
      const pedalRes = p.resonance ?? this.o.resonance;
      return RES_K * (sympat * .32 + ped * clamp(pedalRes, 0, 1));
    }
    // «банк струн»: затухающие тона всех 88 клавиш (основной тон и 3 обертона, с лёгкой негармоничностью струны); бас звенит дольше верха.
    // Свёртка звука с ним — как набор резонаторов на частотах струн: при поднятых демпферах сыгранные ноты будят созвучные струны.
    // Считается кусками по ~6 мс, чтобы страница не замирала; генератор — поворотом вектора, без sin на каждый отсчёт
    _resIR(c, valid, done) {
      const tuning = clamp(+this.o.tuning || 440, 380, 480), cents = this.o.stretchTuning;
      const stiffness = clamp(this.o.inharmonicity, 0, 50) * .00004;
      const sr = c.sampleRate, len = Math.ceil(sr * 2.6), ir = c.createBuffer(2, len, sr), jobs = [];
      for (let ch = 0; ch < 2; ch++) for (let n = 21; n <= 108; n++) jobs.push([ch, n]);
      let seed = 12345; const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const step = () => {
        const t0 = performance.now();
        if (!valid()) return;
        while (jobs.length && performance.now() - t0 < 6) {
          const [ch, n] = jobs.shift(), d = ir.getChannelData(ch);
          const f0 = tuning * tc((n - 69) * 100 + stretch(n, cents)) * (ch ? 1.0007 : .9993), T = 3.2 * Math.pow(2, -(n - 21) / 24) + .4;   // спад: бас ~3,6 с, верх ~0,5 с
          for (let k = 1; k <= 4; k++) {
            const f = f0 * k * Math.sqrt(1 + stiffness * (k * k - 1)); if (f > sr * .45) break;
            const Tk = T / Math.sqrt(k), w = 2 * Math.PI * f / sr, dec = Math.exp(-6.9 / (Tk * sr)), a = Math.pow(k, -1.3), ph = R() * 6.283;
            let re = Math.cos(ph) * a, im = Math.sin(ph) * a; const cw = Math.cos(w) * dec, sw = Math.sin(w) * dec, L = Math.min(len, Math.ceil(Tk * sr));
            for (let i = 0; i < L; i++) { d[i] += im; const r2 = re * cw - im * sw; im = re * sw + im * cw; re = r2; }
          }
        }
        if (jobs.length) { setTimeout(step, 0); return; }
        // струны раскачиваются, а не щёлкают: мягкое вступление 25 мс и конец без обрыва; громкость нормируется
        for (let ch = 0; ch < 2; ch++) {
          const d = ir.getChannelData(ch), fi = sr * .025, fo = sr * .3; let e2 = 0;
          for (let i = 0; i < len; i++) { d[i] *= Math.min(1, i / fi) * Math.min(1, (len - i) / fo); e2 += d[i] * d[i]; }
          const g = .9 / Math.sqrt(e2 || 1); for (let i = 0; i < len; i++) d[i] *= g;
        }
        done(ir);
      };
      setTimeout(step, 0);
    }
    // отклик помещения: шум, затухающий на 60 дБ за decay секунд; верха гаснут быстрее (damp); ранние отражения — по форме помещения;
    // «пружина» — звенящие металлические отскоки. Громкость нормируется: длинный хвост не громче короткого
    _makeIR(room, decay, damp) {
      const c = this.ctx, sr = c.sampleRate, R = ROOMS[room] || ROOMS.room, len = Math.ceil(sr * Math.min(9, decay * 1.1 + .05));
      const ir = c.createBuffer(2, len, sr);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch); let lp = 0, e2 = 0;
        for (let i = 0; i < len; i++) {
          const tt = i / sr, env = Math.exp(-6.9 * tt / decay), k = Math.min(.96, damp * (.15 + .8 * tt / decay));
          const n = Math.random() < R.dens ? Math.random() * 2 - 1 : 0;
          lp = lp * k + n * (1 - k);
          d[i] = lp * env * Math.min(1, tt / .004);
        }
        R.early.forEach((et, j) => { const i = Math.floor(et * (ch ? 1.06 : .95) * sr); if (i < len) d[i] += (j % 2 ? -1 : 1) * .5 * Math.pow(.72, j); });
        if (R.spring) for (let i = 0; i < len; i++) {
          const tt = i / sr, bounce = .45 + .55 * Math.pow(Math.max(0, Math.cos(2 * Math.PI * tt / .031)), 8);
          d[i] += Math.sin(2 * Math.PI * (2100 + 500 * Math.sin(tt * 7 + ch)) * tt) * Math.exp(-4.5 * tt / decay) * .09 * bounce;
        }
        for (let i = 0; i < len; i++) e2 += d[i] * d[i];
        const g = .9 / Math.sqrt(e2 || 1); for (let i = 0; i < len; i++) d[i] *= g;
      }
      return ir;
    }

    /* ---------- фоновый звук: ветер, птицы, винил, дождь — из шума и генераторов, без файлов ---------- */
    _ambStop() { clearInterval(this._ambT); this._ambT = 0; (this._ambN || []).forEach(n => { try { n.stop ? n.stop() : 0; } catch (e) {} try { n.disconnect(); } catch (e) {} }); this._ambN = []; }
    _ambient() {
      const o = this.o, c = this.ctx, kind = o.ambient || 'off';
      this.ambG.gain.setTargetAtTime(kind === 'off' ? 0 : clamp(o.ambientVol, 0, 1) * .9, c.currentTime, .3);
      if (kind === this._ambKey) return;
      this._ambKey = kind; this._ambStop();
      if (kind === 'off') return;
      const N = this._ambN, G = v => { const g = c.createGain(); g.gain.value = v; N.push(g); return g; };
      const F = (type, f, q = .7) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; N.push(b); return b; };
      const noise = () => { const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true; s.loopStart = Math.random(); s.start(c.currentTime, Math.random() * 3); N.push(s); return s; };
      const lfo = (hz, amt, param, off = 0) => { const l = c.createOscillator(), g = G(amt); l.frequency.value = hz; l.connect(g).connect(param); l.start(c.currentTime + off); N.push(l); };
      const out = this.ambG, R = Math.random;
      // разовые звуки по расписанию: каждые 100 мс планируем всё, что случится в ближайшие 250 мс
      let ahead = c.currentTime;
      const plan = fn => { this._ambT = setInterval(() => { const until = c.currentTime + .25; while (ahead < until) ahead = fn(Math.max(ahead, c.currentTime + .02)); }, 100); };
      const burst = (at, dur, f, q, amp, pan) => {                    // короткий щелчок шума через полосовой фильтр
        const s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner();
        s.buffer = this.noise; b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q; p.pan.value = pan;
        g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(amp, at + .001); g.gain.setTargetAtTime(0, at + .001, dur / 4);
        s.connect(b).connect(g).connect(p).connect(out); s.start(at, R() * 3, dur + .05);
        s.onended = () => [s, b, g, p].forEach(n => n.disconnect());
      };
      if (kind === 'wind') {
        // ветер: два слоя шума через фильтры, частота и сила медленно гуляют — порывы
        const a = noise(), f1 = F('lowpass', 420, 1.2), g1 = G(.55); a.connect(f1).connect(g1).connect(out);
        lfo(.07, 260, f1.frequency); lfo(.11, .3, g1.gain, .5);
        const b = noise(), f2 = F('bandpass', 900, 2.5), g2 = G(.12); b.connect(f2).connect(g2).connect(out);
        lfo(.05, 450, f2.frequency, 1.3); lfo(.13, .09, g2.gain, 2.1);
      } else if (kind === 'rain') {
        // дождь: ровный шелест и отдельные капли — короткие яркие щелчки в случайных местах слева и справа
        const a = noise(), h = F('highpass', 900), l = F('lowpass', 7500), g = G(.16); a.connect(h).connect(l).connect(g).connect(out);
        lfo(.09, .04, g.gain);
        plan(at => { burst(at, .02 + R() * .03, 2200 + R() * 3500, 3, .05 + R() * .12, R() * 1.6 - .8); return at + R() * .07; });
      } else if (kind === 'vinyl') {
        // винил: шипение, низкий гул, треск и редкие щелчки
        const a = noise(), h = F('highpass', 4200), g = G(.035); a.connect(h).connect(g).connect(out);
        const b = noise(), l = F('lowpass', 70), gb = G(.25); b.connect(l).connect(gb).connect(out);
        plan(at => { const pop = R() < .08; burst(at, pop ? .012 : .003, pop ? 1200 : 3000 + R() * 4000, pop ? 1 : 2, pop ? .35 : .05 + R() * .1, R() * .6 - .3); return at + R() * .28; });
      } else if (kind === 'birds') {
        // птицы: короткие трели — свист с быстрым изгибом высоты, по 2–6 нот, то слева, то справа, с паузами
        const chirp = (at, f, len, pan, amp) => {
          const os = c.createOscillator(), g = c.createGain(), p = c.createStereoPanner();
          os.type = 'sine'; os.frequency.setValueAtTime(f, at); os.frequency.exponentialRampToValueAtTime(f * (1.25 + R() * .35), at + len * .45); os.frequency.exponentialRampToValueAtTime(f * (.82 + R() * .1), at + len);
          g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(amp, at + .012); g.gain.setTargetAtTime(0, at + len * .6, len / 5);
          p.pan.value = pan; os.connect(g).connect(p).connect(out); os.start(at); os.stop(at + len + .1);
          os.onended = () => [os, g, p].forEach(n => n.disconnect());
        };
        plan(at => {
          const n = 2 + Math.floor(R() * 5), f = 2400 + R() * 2200, pan = R() * 1.6 - .8, amp = .05 + R() * .07; let tt = at;
          for (let i = 0; i < n; i++) { const len = .06 + R() * .1; chirp(tt, f * (1 + (R() - .5) * .25), len, pan, amp); tt += len + .03 + R() * .08; }
          return tt + 1 + R() * 3.5;
        });
      }
    }

    /* ---------- метроном ----------
       bpm — доли в минуту, beats — долей в такте, sub — сколько щелчков на долю (1–4), sound — звук доли (click, wood, beep, hat),
       subSound — звук дробления (soft — тише тот же, tick — короткий тик, off — без дробления), accent — первая доля такта выделена.
       Щелчки планируются по часам звука на 0,12 с вперёд — без дрожания, даже когда страница занята. onBeat(доля, дробь, когда) — для огоньков */
    _metro() {
      const m = this.o.metro || {}, c = this.ctx;
      this.metG.gain.setTargetAtTime(clamp(m.vol, 0, 2) * .7, c.currentTime, .03);
      const key = m.on ? [m.bpm, m.beats, m.sub, m.sound, m.subSound, m.accent].join('|') : null;
      if (key === this._metKey) return;
      const restart = !this._metKey || !key;                                  // смена темпа на ходу — без сбоя ритма
      this._metKey = key;
      if (!m.on) { clearInterval(this._metT); this._metT = 0; return; }
      if (restart || !this._metT) { this._metNext = c.currentTime + .08; this._metI = 0; }
      clearInterval(this._metT);
      const tick = () => {
        const M = this.o.metro, sub = clamp(M.sub | 0 || 1, 1, 4), beats = Math.max(1, M.beats | 0), per = 60 / clamp(M.bpm, 20, 400) / sub;
        while (this._metNext < c.currentTime + .12) {
          const i = this._metI, s = i % sub, beat = Math.floor(i / sub) % beats, at = this._metNext;
          if (s === 0) this._click(at, M.sound || 'click', M.accent !== false && beat === 0 ? 'accent' : 'beat');
          else if (M.subSound !== 'off') this._click(at, M.subSound === 'tick' ? 'tick' : (M.sound || 'click'), 'sub');
          if (this.onBeat) setTimeout(() => this.onBeat && this.onBeat(beat, s), Math.max(0, (at - c.currentTime) * 1000));
          this._metNext += per; this._metI++;
        }
      };
      tick(); this._metT = setInterval(tick, 25);
    }
    // один щелчок метронома: role — accent (первая доля), beat (доля), sub (дробление — тише)
    _click(at, kind, role) {
      const c = this.ctx, out = this.metG, lvl = role === 'accent' ? .6 : role === 'beat' ? .38 : .16, hi = role === 'accent';
      const env = (g, a, d) => { g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(a, at + .0015); g.gain.setTargetAtTime(0, at + .0015, d); };
      const fin = (src, nodes, len) => { src.start(at); src.stop(at + len); src.onended = () => nodes.forEach(n => n.disconnect()); };
      if (kind === 'hat' || kind === 'tick') {                              // хай-хэт / тик: короткий шум сверху
        const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
        s.buffer = this.noise; f.type = 'highpass'; f.frequency.value = kind === 'tick' ? 5200 : hi ? 6000 : 7500;
        env(g, lvl * (kind === 'tick' ? .7 : 1.1), kind === 'tick' ? .006 : hi ? .03 : .018);
        s.connect(f).connect(g).connect(out); s.start(at, Math.random() * 3); s.stop(at + .15); s.onended = () => [s, f, g].forEach(n => n.disconnect());
        return;
      }
      if (kind === 'wood') {                                                // деревянная коробочка: два тона с быстрым спадом высоты
        for (const [f0, k] of [[hi ? 1180 : 880, 1], [hi ? 2350 : 1760, .35]]) {
          const o = c.createOscillator(), g = c.createGain(); o.type = 'sine';
          o.frequency.setValueAtTime(f0 * 1.15, at); o.frequency.exponentialRampToValueAtTime(f0, at + .012);
          env(g, lvl * k, .022); o.connect(g).connect(out); fin(o, [o, g], .2);
        }
        return;
      }
      const o = c.createOscillator(), g = c.createGain();                  // click — звонкий щелчок, beep — мягкий сигнал
      if (kind === 'beep') { o.type = 'sine'; o.frequency.value = hi ? 1320 : 990; env(g, lvl * .8, .05); }
      else { o.type = 'triangle'; o.frequency.value = hi ? 1760 : 1175; env(g, lvl, .018); }
      o.connect(g).connect(out); fin(o, [o, g], .25);
    }
    async load(url) {
      let buf;
      try { buf = await (await fetch(url)).arrayBuffer(); }
      catch (e) {                                                      // file:// в некоторых окружениях не отдаётся через fetch — пробуем XHR
        buf = await new Promise((res, rej) => { const x = new XMLHttpRequest(); x.open('GET', url); x.responseType = 'arraybuffer'; x.onload = () => res(x.response); x.onerror = rej; x.send(); });
      }
      this.buffers.clear(); this.sf = parseSF2(buf);
      this.regions = buildRegions(this.sf, this.o.preset, this.o.bank);
      this.ready = true;
      this.set({});
      for (const { m, vel, op } of this._pending.values()) this.noteOn(m, vel, op);
      this._pending.clear();
      // сэмплы в AudioBuffer заранее, понемногу, чтобы первая нота не ждала
      const regs = this.regions, ids = [...new Set(regs.map(r => r.sample))];
      const step = () => {
        const t0 = performance.now();
        if (regs !== this.regions) return;
        while (ids.length && performance.now() - t0 < 8) { const id = ids.shift(); for (const r of this.regions) if (r.sample === id) this._buffer(r); }
        if (ids.length) setTimeout(step, 16);
      };
      step();
      return this;
    }
    // AudioBuffer на зону: [start, end) сэмпла; петля — внутри буфера
    _buffer(r) {
      const q = r.pair, key = r.loop + ':' + r.S.rate + ':' + r.start + ':' + r.end + (q ? '|' + q.start + ':' + q.end : '');
      let b = this.buffers.get(key);
      if (!b) {
        const fill = (d, from, to) => {
          const s = this.sf.smpl.subarray(from, to);
          for (let i = 0; i < s.length; i++) d[i] = s[i] / 32768;
          // У нескольких басовых записей C5 конец обрезан на слышимом уровне.
          // Сводим самый конец к нулю, не затрагивая петли или атаку.
          if (!r.loop) {
            const len = Math.min(Math.floor(s.length * .1), Math.round(r.S.rate * .35));
            for (let i = 0; i < len; i++) d[s.length - i - 1] *= .5 - .5 * Math.cos(Math.PI * i / len);
          }
        };
        const n = Math.max(1, r.end - r.start, q ? q.end - q.start : 0);
        b = this.ctx.createBuffer(q ? 2 : 1, n, r.S.rate);
        fill(b.getChannelData(0), r.start, r.end);
        if (q) fill(b.getChannelData(1), q.start, q.end);                // левый канал — левый сэмпл, правый — правый
        this.buffers.set(key, b);
      }
      return b;
    }
    // tag отделяет голоса плеера и теста от клавиш, нажатых вручную.
    noteOn(m, vel = 100, opts) {
      if (this.quiet) return;
      const c = this.ctx, op = opts || {}, o = this.o, key = voiceKey(m, op.tag);
      const from = op.src !== undefined ? op.src : o.srcFor ? o.srcFor(m) : null;
      if (!o.enabled || !Number.isFinite(vel)) return;
      if (!this.ready) {
        this._pending.set(key, { m, vel, op: { ...op, src: from } });
        return;
      }
      if (c.state === 'suspended' && !c.startRendering) c.resume();
      const now = c.currentTime, t0 = Math.max(now, +op.when || 0);
      // учитываем нажатие для басс-форса (от 8 нажатий в секунду — басс на максимум)
      if (this.o.bassMaxForce) {
        this._pressTimes.push(now);
        const cut = now - 1;
        while (this._pressTimes.length && this._pressTimes[0] < cut) this._pressTimes.shift();
      }
      // источник и живость: клавиатуре компьютера нужна «живость» (у неё одна сила и ноты аккорда в одну миллисекунду),
      // а MIDI-клавиатура и записанные исполнения уже живые — их сила, время и баланс аккорда остаются как сыграно
      const feel = clamp(op.feel ?? (from === 'midi' ? o.midiFeel : from === 'playback' ? o.playFeel : 1), 0, 1);
      const prof = this._prof || (this._prof = this.activeProfile());
      const base = op.pitch ?? m;
      const pm = clamp(Math.round((o.invert ? 129 - base : base) + (o.transpose | 0)), 0, 127);
      const tune = 1200 * Math.log2(clamp(+o.tuning || 440, 380, 480) / 440) + stretch(pm, o.stretchTuning);
      // Микровариации не меняют исполнение с MIDI при feel = 0.
      const amount = (prof.humanize ?? o.humanize) * feel;
      const vary = () => (Math.random() - Math.random()) * amount;
      const soft = prof.mode === 'original' ? 0 : clamp(+this._softness[m] || 0, 0, 100);
      vel = clamp(Math.round(vel * (1 - soft / 200) + vary() * 6), 1, 127);
      const range = this._ranges[m];
      if (Array.isArray(range) && range.length === 2) {
        const lo = clamp(Math.round(+range[0]) || 1, 1, 127);
        vel = clamp(vel, lo, clamp(Math.round(+range[1]) || 127, lo, 127));
      }
      if (o.bassMaxForce && this._pressTimes.length >= o.bassMaxForceRate && pm < o.bassMaxForceNote) vel = 127;
      const vNorm = vel / 127, det = tune + vary() * 1.4, bright = 2 ** (vary() * .16);
      const skip = Math.abs(vary()) * .0007;
      const rs = layers(this.regions, pm, vel, prof.velFilter);
      if (!rs.length) return;
      this._stop(key, prof.restrike ?? o.restrike, t0);
      this.down.add(key);
      // exclusiveClass (например, открытый/закрытый хай-хэт в ударных GM)
      for (const r of rs) if (r.excl > 0) {
        for (const v of this.live) if (!v.dead && v.r.excl === r.excl && v.m !== m) { this._retire(v, t0, .012); }
      }
      // аккорд: ноты, взятые почти разом (в пределах 40 мс), — одна группа. Живой пианист не бьёт все пальцы в одну
      // миллисекунду: каждая нота аккорда после первой вступает на 0–8 мс позже (первая — без задержки, отклик не страдает)
      const amt = (prof.chord != null ? prof.chord : (this.o.chord || 0)) * feel;
      if (!this.grp || Math.abs(t0 - this.grp.start) > .04 || this.grp.tag !== op.tag) this.grp = { notes: [], start: t0, tag: op.tag };
      const grp = this.grp;
      const delay = amt && grp.notes.length ? Math.random() * .008 * amt : 0;
      // gainFor(m) — громкость этой ноты от страницы (например, своя для MIDI и для клавиатуры компьютера); gain — от вызывающего (плеер)
      const t = t0 + delay, vc = prof.velCurve != null ? prof.velCurve : this.o.velCurve;
      const level = Math.max(0, op.gain ?? (o.gainFor ? o.gainFor(m, from) : 1));
      const vg = Math.pow(vNorm, vc) * level, vs = [];
      const dest = from === 'midi' ? this.midiBus : this.out;
      // компенсация избыточного att (например, Soft Piano имеет att=500 cB на всех зонах)
      const minAtt = this.regions._minAtt || 0;
      const attShift = (prof.normAtt && minAtt > 200) ? (minAtt - 60) : 0;
      for (const r of rs) {
        const src = c.createBufferSource(); src.buffer = this._buffer(r);
        src.playbackRate.value = Math.pow(2, ((pm - r.root) * r.scale + r.tune + det) / 1200);
        if (r.loop && r.le > r.ls) {
          const dur = src.buffer.duration;
          const ls = clamp((r.ls - r.start) / r.S.rate, 0, dur);
          const le = clamp((r.le - r.start) / r.S.rate, 0, dur);
          if (le > ls) { src.loop = true; src.loopStart = ls; src.loopEnd = le; }
        }
        const g = c.createGain(), effAtt = Math.max(0, r.att - attShift);
        const blend = prof.mode === 'original' || r !== rs[0] || pm < 34 ? 0 : clamp(o.unison / 100, 0, 1) * .42;
        const balance = prof.velFilter && r.reference ? clamp((.28 / (prof.boost * r.reference)) ** .85, .45, 12) : 1;
        const peak = Math.pow(10, -effAtt / 200) * balance * vg * (r.weight ?? 1) / (1 + blend);
        // огибающая: атака → удержание → спад к уровню sustain (у фортепиано звук сам затухает в сэмпле).
        // В SF2 спад и затухание линейны в децибелах (96 дБ за заданное время) — это экспонента с постоянной ≈ 0,09 × время
        // В режиме реализма мягкий удар (pp) чуть плавнее касается струны, сильный (ff) — мгновенная атака молоточка
        const aVel = prof.velFilter ? (1 - vNorm) * .0035 : 0;
        const a = Math.max(.002, r.attack + aVel), h = r.hold > .001 ? r.hold : 0, susLvl = peak * Math.pow(10, -r.sus / 200);
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a);
        if (r.sus > 0) g.gain.setTargetAtTime(susLvl, t + a + h, Math.max(.01, r.decay * .09));
        let first = g, f = null, p = null;
        const useModEnv = prof.modEnv && r.modFc !== 0;
        const useVelFlt = !!prof.velFilter;
        if (r.fc < 13500 || useModEnv || useVelFlt) {
          f = c.createBiquadFilter(); f.type = 'lowpass';
          const nyq = c.sampleRate * .45;
          const sfHz = 8.176 * tc(r.fc);
          let baseHz = clamp(sfHz * bright, 20, nyq);
          if (useVelFlt) {
            // Даже при pp фильтр должен пропускать основной тон верхних клавиш.
            const fundamental = 440 * tc(100 * (pm - 69) + det);
            const touchHz = 1050 * Math.pow(17, vNorm) * Math.pow(2, clamp((pm - 60) / 90, -.45, .45));
            const position = 2 ** ((50 - clamp(o.hammerPosition, 0, 100)) / 85);
            baseHz = clamp(Math.max(1.35 * fundamental, Math.min(sfHz, touchHz) * position * bright), 60, nyq);
          }
          f.frequency.setValueAtTime(baseHz, t);
          // защита от свистящего резонанса: в GeneralUser GS filterQ доходит до 960 cB (96 дБ!)
          const maxQ = prof.maxQ != null ? prof.maxQ : 18;
          f.Q.value = clamp(r.fq / 10 - 3.01, -3.01, maxQ);
          if (useModEnv) {
            const floor = useVelFlt ? Math.min(nyq, 440 * tc(100 * (pm - 69) + det) * 1.15) : 20;
            const peakHz = clamp(baseHz * tc(r.modFc), floor, nyq);
            const susHz = clamp(baseHz * tc(r.modFc * (1 - r.mSus)), floor, nyq);
            const ma = Math.max(.002, r.mAttack), md = Math.max(.005, r.mDelay > .001 ? r.mDelay : 0), mh = r.mHold > .001 ? r.mHold : 0;
            f.frequency.setValueAtTime(baseHz, t + md);
            f.frequency.linearRampToValueAtTime(peakHz, t + md + ma);
            f.frequency.setTargetAtTime(susHz, t + md + ma + mh, Math.max(.01, r.mDecay * .09));
          } else if (useVelFlt) {
            // лёгкий блеск самой атаки молоточка, мягко оседающий в тело струны
            const atkHz = clamp(baseHz * (1 + .22 * vNorm), 220, nyq);
            f.frequency.setValueAtTime(atkHz, t);
            f.frequency.setTargetAtTime(baseHz, t + .004, .09);
          }
          f.connect(g); first = f;
        }
        let node = g;
        // мягкая стерео-панорама клавиатуры в режиме реализма (бас слева, верх справа — особенно для моно-SF2)
        const kp = prof.keyPan ? clamp((pm - 60) / 48, -1, 1) * prof.keyPan * clamp(o.stereo / 100, 0, 1) : 0;
        const panVal = clamp(r.pan + kp * (r.pair ? .65 : 1), -1, 1);
        if (panVal) { p = c.createStereoPanner(); p.pan.value = panVal; g.connect(p); node = p; }
        const mx = c.createGain(); node.connect(mx); mx.connect(dest);   // доля ноты в аккорде (см. _voicing)
        // Вторая струна использует те же фильтр, огибающую, педаль и выход.
        // Источники одного голоса останавливаются вместе по часам аудиоконтекста.
        const sources = [src];
        src.connect(first);
        let mix;
        if (blend) {
          const twin = c.createBufferSource();
          twin.buffer = src.buffer; twin.loop = src.loop; twin.loopStart = src.loopStart; twin.loopEnd = src.loopEnd;
          const cents = (pm % 2 ? 1 : -1) * o.unisonCents * (.85 + .15 * vary());
          twin.playbackRate.value = src.playbackRate.value * tc(cents);
          mix = c.createGain(); mix.gain.value = blend; twin.connect(mix).connect(first);
          sources.push(twin);
        }
        const v = { src, sources, g, mx, r, m, key, pm, vel, t0: t, peak, tag: op.tag, dest, level, released: false };
        src.onended = () => {
          this.live.delete(v); this._detach(v);
          for (const s of sources) {
            if (s !== src) s.stop();
            if (this._modG) try { this._modG.disconnect(s.detune); } catch {}
          }
          for (const n of [...sources, mix, f, g, p, mx]) if (n) n.disconnect();
        };
        for (const s of sources) {
          if (this._bend) s.detune.value = this._bend;
          if (this._modG) this._modG.connect(s.detune);
          s.start(t, skip);
        }
        this.live.add(v); vs.push(v);
      }
      this.voices.set(key, vs);
      this._keyMech(vs[0], t, 'press');
      grp.notes = grp.notes.filter(e => e.m !== m); grp.notes.push({ m, vs, feel });
      this._voicing(grp);
      this._limit();
    }
    // голоса аккорда: верхняя нота (мелодия) звучит полностью, бас — опора (−0,9 дБ), средние тише (−2,9 дБ);
    // и чем больше нот разом, тем меньше силы у каждой (N^−0,15): аккорд из 4 нот громче одной ноты примерно на 3 дБ,
    // а не на 6, из 8 — на 4, а не на 9. Пересчёт при каждой новой ноте группы (за первые 40 мс атаки — плавно, за 8 мс).
    // Только для нот с живостью: у MIDI-клавиатуры и записей баланс аккорда уже сыгран пальцами
    _voicing(grp) {
      const ns = grp.notes, N = ns.length, t = this.ctx.currentTime;
      const prof = this._prof;
      const baseChord = (prof && prof.chord != null) ? prof.chord : (this.o.chord || 0);
      let hi = -1, lo = 999; for (const e of ns) { hi = Math.max(hi, e.m); lo = Math.min(lo, e.m); }
      for (const e of ns) {
        const amt = baseChord * (e.feel ?? 1), d = Math.pow(N, -.15 * amt);
        const role = N < 2 || e.m === hi ? 1 : e.m === lo ? .9 : .72, k = (1 - amt * (1 - role)) * d;
        for (const v of e.vs) { const g = v.mx.gain; if (e.on) g.setTargetAtTime(k, t, .008); else g.value = k; }
        e.on = true;
      }
    }
    // pitch bend: сдвиг высоты всех звучащих и новых нот в полутонах (плавно, за ~15 мс)
    setBend(semi) {
      this._bend = (+semi || 0) * 100; if (!this.ctx) return;
      const now = this.ctx.currentTime;
      for (const v of this.live) for (const s of v.sources) s.detune.setTargetAtTime(this._bend, now, .015);
    }
    // модуляция (вибрато): 0…1 — глубина до ±40 центов, частота ~5,5 Гц
    setMod(x) {
      if (!this.ctx) return; x = Math.max(0, Math.min(1, +x || 0));
      if (!this._modG) {
        if (!x) return;
        const o = this._modOsc = this.ctx.createOscillator(), g = this._modG = this.ctx.createGain();
        o.frequency.value = 5.5; g.gain.value = 0; o.connect(g); o.start();
        for (const v of this.live) for (const s of v.sources) g.connect(s.detune);
      }
      this._modG.gain.setTargetAtTime(x * 40, this.ctx.currentTime, .05);
    }
    // громкость (CC7) и экспрессия (CC11) с MIDI-клавиатуры: на её ноты, и на уже звучащие тоже (по слуховой кривой, как в GM)
    setMidiCC(cc, val) {
      const k = clamp((+val || 0) / 127, 0, 1);
      if (cc === 7) this.cc.vol = k * k; else if (cc === 11) this.cc.expr = k * k; else return;
      this._ccApply();
    }
    _ccApply() { if (this.midiBus) this.midiBus.gain.setTargetAtTime(this.o.ccVol === false ? 1 : this.cc.vol * this.cc.expr, this.ctx.currentTime, .02); }
    // сброс контроллеров (CC121): экспрессия, колёса и педаль — в исходное (громкость CC7 остаётся, как в GM)
    resetControllers() { this.cc.expr = 1; this._ccApply(); this.setBend(0); this.setMod(0); this.setPedal(0); }
    // «тишина» (CC120, паника): все голоса, и запланированные тоже, гаснут за 30 мс
    allSoundOff() {
      const now = this.ctx.currentTime;
      for (const v of this.live) if (!v.dead) this._retire(v, now, .03);
      for (const s of this._mechanics) s.stop(now);
      this._mechanics.clear(); this._pending.clear(); this.grp = null;
      this.voices.clear(); this.pedalHeld.clear(); this.down.clear();
    }
    // «сейчас» по часам звука. currentTime растёт скачками (на размер буфера), поэтому берётся верхняя огибающая его разницы
    // с performance.now: по ней плеер ставит ноты на точное время, и это время никогда не оказывается в прошлом
    clock() {
      const c = this.ctx, p = performance.now() / 1000;
      if (c.state !== 'running') return c.currentTime;
      const k = c.currentTime - p;
      this._ck = this._ck == null ? k : Math.max(k, this._ck - Math.max(0, p - (this._ckP || p)) * 1e-3);   // медленно отпускаем — на случай дрейфа часов
      this._ckP = p;
      return p + this._ck;
    }
    noteOff(m, opts) {
      if (this.quiet) return;
      const key = voiceKey(m, opts?.tag), vs = this.voices.get(key);
      this._pending.delete(key);
      if (!this.down.delete(key) || !vs) return;
      const t = Math.max(this.ctx.currentTime, +opts?.when || 0, vs[0].t0 + .035);
      this._keyMech(vs[0], t, 'release');
      if (this.pedalLvl <= PED_DAMP) this._stop(key, undefined, t);
      else {
        this.pedalHeld.set(key, t);
        if (this.pedalLvl < PED_HOLD) for (const v of vs) this._half(v, t, this.pedalLvl);
      }
    }
    // педаль: true / false или глубина 0…1 (плавная MIDI-педаль CC64 — полупедаль). when — время по часам звука (плеер планирует заранее).
    // Ниже 0,2 — демпферы на струнах: отпущенные ноты гаснут как обычно; выше 0,6 — подняты: звучат; между — гаснут медленнее, чем глубже педаль
    setPedal(x, when) {
      if (this.quiet) return;
      const L = x === true ? 1 : !x ? 0 : clamp(+x || 0, 0, 1), c = this.ctx, t = Math.max(c.currentTime, +when || 0);
      const pedWas = this.pedal;
      this.pedalLvl = L; this.pedal = L >= PED_HOLD;
      if (this.pedal !== pedWas && this.o.enabled && this._prof?.mode !== 'original')
        this._noise(t, 290 + Math.random() * 60, .047, this.o.pedalClick * .00012);
      this.res.send.gain.setTargetAtTime(this._resLvl(), t, .055);
      for (const [key, since] of this.pedalHeld) {
        const vs = this.voices.get(key), at = Math.max(t, since);
        if (L <= PED_DAMP) this._stop(key, undefined, at);
        else if (L < PED_HOLD) for (const v of vs) this._half(v, at, L);
        else for (const v of vs) if (v.soft) { this._hold(v, at); v.soft = false; v.released = false; }
      }
    }
    // включить/выключить басс-форс: после >= rate нажатий в секунду бассовые ноты на максимальной силе
    setBassMaxForce(on, note = 48, rate = 8) {
      this.o.bassMaxForce = !!on;
      this.o.bassMaxForceNote = Math.max(0, Math.min(127, note | 0));
      this.o.bassMaxForceRate = Math.max(1, rate | 0);
      return this;
    }
    allOff(hard) {
      if (hard) return this.allSoundOff();
      for (const key of this.voices.keys()) this._stop(key);
      this.down.clear(); this._pending.clear(); this.grp = null;
    }
    flush(tag) {
      const now = this.ctx.currentTime;
      for (const [key, note] of this._pending) if (note.op.tag === tag) this._pending.delete(key);
      for (const v of this.live) if (v.tag === tag && !v.dead) this._retire(v, now, .09);
      for (const s of this._mechanics) if (s.tag === tag) s.stop(now);
    }
    // Завершение старого сэмпла не должно снимать новое нажатие той же клавиши.
    _detach(v) {
      const vs = this.voices.get(v.key);
      if (!vs || !vs.includes(v)) return;
      if (vs.length > 1) this.voices.set(v.key, vs.filter(x => x !== v));
      else {
        this.voices.delete(v.key);
        this.pedalHeld.delete(v.key);
        this.down.delete(v.key);
      }
    }
    _retire(v, t, duration) {
      v.dead = true;
      this._detach(v);
      this._fade(v, t, duration);
    }
    _stop(key, fast, at) {
      const vs = this.voices.get(key); if (!vs) return;
      this.voices.delete(key); this.pedalHeld.delete(key); this.down.delete(key);
      const t = Math.max(this.ctx.currentTime, at || 0);
      if (fast == null && !this._undamped(vs[0])) this._keyMech(vs[0], t, 'damper');
      for (const v of vs) this._fade(v, t, fast);
    }
    _hold(v, t) { const g = v.g.gain; if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t); else { g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); } }
    // обычное затухание после отпускания; у верхних струн демпферов нет — они звенят, пока не утихнут сами
    _undamped(v) {
      const start = this._prof?.undamped ?? this.o.undamped;
      return start > 0 && v.pm >= start;
    }
    _tauN(v) {
      const o = this.o;
      const bass = clamp((60 - v.pm) / 28, 0, 1), treble = clamp((v.pm - 60) / 28, 0, 1);
      const scale = 1 + bass * (o.bassDecay / 100 - 1) + treble * (o.trebleDecay / 100 - 1);
      const pitch = this._prof?.relPitch ? 1.15 + .42 * bass - .37 * treble : 1;
      const release = this._prof?.relPitch ? Math.max(.65, v.r.release) : v.r.release;
      const tau = clamp(.09 * release * scale * pitch * o.releaseMul, .012, 1.8);
      return this._undamped(v) ? Math.max(tau, UND_TAU * scale) : tau;
    }
    _fade(v, t, fast) {
      v.released = true; v.soft = false; v.relT = t;
      if (t <= v.t0 && fast != null) {
        for (const s of v.sources) s.stop(t);
        return;
      }
      // Остановка при −69 дБ. Время везде по одним часам, включая повторы,
      // сброс педали и лимит голосов. Таймер страницы не разрывает соединения.
      const mode = this.o.fadeMode;
      let tau = this._tauN(v);
      if (fast != null) tau = Math.max(.003, fast / 6);
      else if (mode === 'random') tau *= .8 + Math.random() * .6;
      else if (mode === 'slow') tau *= 2.5;
      else if (mode === 'fast') tau *= .55;
      this._hold(v, t);
      v.g.gain.setTargetAtTime(0, t, tau);
      for (const s of v.sources) s.stop(t + 8 * tau);
    }
    // полупедаль: демпферы едва касаются струн — нота гаснет медленнее обычного, тем медленнее, чем глубже педаль (до ~4 с)
    _half(v, t, L) {
      const s = clamp((L - PED_DAMP) / (PED_HOLD - PED_DAMP), 0, 1), tn = this._tauN(v), tau = tn * Math.pow(Math.max(1, .6 / tn), s);
      this._hold(v, t); v.g.gain.setTargetAtTime(0, t, tau);
      v.released = true; v.soft = true; v.relT = t;
    }
    // Короткие призвуки механики идут через громкость своего источника.
    // Случайно выбираем участок сэмпла, а не время атаки (оно может быть 0).
    _noise(t, frequency, tau, peak, voice) {
      const c = this.ctx, mic = this.o.micPosition;
      peak *= (voice?.level ?? 1) * (mic === 'close' ? 1.25 : mic === 'room' ? .6 : 1);
      if (!(peak > 0) || !this.noise) return;
      const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      s.buffer = this.noise; s.tag = voice?.tag;
      f.type = 'bandpass'; f.Q.value = 1.45;
      f.frequency.value = clamp(frequency * (.96 + Math.random() * .08), 90, c.sampleRate * .4);
      const attack = t + .0015;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, attack);
      g.gain.setTargetAtTime(0, attack, tau);
      s.connect(f).connect(g).connect(voice?.dest ?? this.out);
      this._mechanics.add(s);
      s.onended = () => { this._mechanics.delete(s); s.disconnect(); f.disconnect(); g.disconnect(); };
      s.start(t, Math.random() * 3); s.stop(attack + 7 * tau);
    }
    _keyMech(v, t, kind) {
      if (this._prof?.mode === 'original' || !v.level) return;
      const o = this.o, force = v.vel / 127, pitch = 2 ** ((v.pm - 60) / 60);
      if (kind === 'press') {
        this._noise(t, (1050 + force * 1450) * pitch, .011, o.hammerNoise * .00022 * force ** 1.5, v);
        this._noise(t, 1250 * pitch, .016, o.keyClick * .00012 * force, v);
        this._noise(t + .009, 225 * pitch, .023, o.keyBedNoise * .00032 * force ** 2, v);
      } else if (kind === 'release') {
        this._noise(t, 870 * pitch, .019, o.releaseNoise * .0001 * force, v);
      } else {
        this._noise(t, 510 * pitch, .032, o.damperNoise * .00013 * force * Math.exp(-(t - v.t0) / 4), v);
      }
    }
    // Сначала освобождаем почти неслышные хвосты, потом педальные ноты.
    // Начало удара и удерживаемые клавиши имеют приоритет.
    _limit() {
      const now = this.ctx.currentTime;
      if (this.live.size <= this.o.maxVoices) return;
      const active = [...this.live].filter(v => !v.dead);
      let over = active.length - this.o.maxVoices;
      if (over <= 0) return;
      const candidates = active.filter(v => v.t0 <= now - .02);
      const score = v => {
        const age = now - v.t0, decay = v.pm < 48 ? 8 : v.pm < 72 ? 4 : 2;
        const level = Math.min(v.peak, v.g.gain.value) * Math.exp(-age / decay);
        return level * (v.released ? .1 : this.pedalHeld.has(v.key) ? 1 : 8);
      };
      candidates.sort((a, b) => score(a) - score(b));
      for (const v of candidates) {
        if (over-- <= 0) break;
        this._retire(v, now, .12);
      }
    }
  }
  GlowPianoSound.DEFAULTS = DEFAULTS;
  GlowPianoSound.PROFILES = SF_PROFILES;
  GlowPianoSound.profileFor = profileFor;
  GlowPianoSound.parse = parseSF2; GlowPianoSound.regions = buildRegions;   // разбор отдельно — для проверки других .sf2
  root.GlowPianoSound = GlowPianoSound;
})(typeof window !== 'undefined' ? window : this);
