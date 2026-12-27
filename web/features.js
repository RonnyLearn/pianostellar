/* features.js — дополнения PianoStellar поверх готовой страницы, подключаются после основного скрипта index.html.
   Порядок блоков важен: следующие пользуются предыдущими (общий window.__plus). */

/* ═════════════════════════════ GlowMidi — MIDI-файлы ═════════════════════════════ */
/* glow-midi.js — чтение и запись MIDI-файлов (Standard MIDI File, форматы 0 и 1) для PianoStellar.
   GlowMidi.parse(arrayBuffer) → песня: { name, duration, bpm, sig, tracks: [{ name, ch, notes: [{ m, v, t, d, g }] }], notes, pedal: [{ t, on, v }] }
     время — в секундах (с учётом всех смен темпа), v — сила 1…127, notes — все ноты всех дорожек по времени (с полем tr);
     g — громкость ноты от громкости (CC7) и экспрессии (CC11) её канала: баланс дорожек как в файле; у педали v — глубина 0…127 (полупедаль).
   GlowMidi.write({ notes: [{ m, v, t, d }], pedal: [{ t, on }], bpm }) → Uint8Array файла .mid (формат 0, 480 тиков на четверть).
*/
(function (root) {
  'use strict';

  function parse(buf) {
    const b = new Uint8Array(buf); let p = 0;
    const u32 = () => (b[p++] << 24 | b[p++] << 16 | b[p++] << 8 | b[p++]) >>> 0, u16 = () => b[p++] << 8 | b[p++];
    const str = n => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(b[p + i]); p += n; return s; };
    const vlq = () => { let v = 0, c; do { c = b[p++]; v = v * 128 + (c & 127); } while (c & 128 && p < b.length); return v; };
    // RIFF-обёртка (.rmi) — MIDI внутри блока data
    if (str(4) === 'RIFF') { p = 12; while (p < b.length - 8) { const id = str(4), n = b[p] | b[p + 1] << 8 | b[p + 2] << 16 | b[p + 3] << 24; p += 4; if (id === 'data') break; p += n + (n & 1); } }
    else p = 0;
    if (str(4) !== 'MThd') throw new Error('это не MIDI-файл');
    const hl = u32(), fmt = u16(), ntr = u16(), div = u16(); p += hl - 6;
    if (div & 0x8000) throw new Error('SMPTE-время не поддерживается');
    const ppq = div || 480, raw = [], tempos = [], sigs = [], ccs = [];
    let songName = '';
    for (let ti = 0; ti < ntr && p < b.length - 8; ti++) {
      const id = str(4), len = u32(), end = p + len;
      if (id !== 'MTrk') { p = end; continue; }
      const tr = { name: '', ev: [] }; let tick = 0, run = 0;
      while (p < end) {
        tick += vlq();
        let st = b[p];
        if (st & 0x80) p++; else st = run;                         // бегущий статус
        if (st === 0xFF) {
          const type = b[p++], n = vlq(), d = b.subarray(p, p + n); p += n;
          if (type === 0x51 && n === 3) tempos.push({ tick, us: d[0] << 16 | d[1] << 8 | d[2] });
          else if (type === 0x58 && n >= 2) sigs.push({ tick, n: d[0], d: 1 << d[1] });
          else if (type === 0x03 || type === 0x01) { let s = ''; try { s = new TextDecoder().decode(d); } catch (e) {} if (type === 0x03 && !tr.name) tr.name = s.trim(); if (!songName && type === 0x03 && ti === 0) songName = s.trim(); }
          else if (type === 0x2F) break;
        } else if (st === 0xF0 || st === 0xF7) { p += vlq(); }
        else {
          run = st; const hi = st & 0xF0, ch = st & 15;
          const a = b[p++], c = hi === 0xC0 || hi === 0xD0 ? 0 : b[p++];
          if (hi === 0x90 || hi === 0x80) tr.ev.push({ tick, on: hi === 0x90 && c > 0, m: a, v: c, ch });
          else if (hi === 0xB0 && a === 64) tr.ev.push({ tick, ped: c >= 64, pv: c, ch });
          else if (hi === 0xB0 && (a === 7 || a === 11)) ccs.push({ tick, ch, cc: a, v: c });
          else if (hi === 0xC0) tr.ev.push({ tick, prog: a, ch });
        }
      }
      p = end; raw.push(tr);
    }
    // карта темпа: тики → секунды
    tempos.sort((x, y) => x.tick - y.tick);
    const segs = [{ tick: 0, sec: 0, us: 500000 }];
    for (const t of tempos) { const L = segs[segs.length - 1]; if (t.tick === L.tick) { L.us = t.us; continue; } segs.push({ tick: t.tick, sec: L.sec + (t.tick - L.tick) / ppq * L.us / 1e6, us: t.us }); }
    const sec = tick => { let s = segs[0]; for (let i = 1; i < segs.length && segs[i].tick <= tick; i++) s = segs[i]; return s.sec + (tick - s.tick) / ppq * s.us / 1e6; };
    // громкость канала (CC7) и экспрессия (CC11) на момент ноты; громкость — относительно самого громкого канала файла (не громче, чем было)
    ccs.sort((x, y) => x.tick - y.tick);
    const v7max = ccs.reduce((mx, e) => e.cc === 7 ? Math.max(mx, e.v) : mx, 0) || 100;
    const byCh = new Map(); for (const e of ccs) { const k = e.cc * 16 + e.ch; (byCh.get(k) || byCh.set(k, []).get(k)).push(e); }
    const ccAt = (cc, ch, tick, def) => {                              // последнее значение не позже tick — двоичным поиском
      const L = byCh.get(cc * 16 + ch); if (!L || L[0].tick > tick) return def;
      let lo = 0, hi = L.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (L[mid].tick <= tick) lo = mid; else hi = mid - 1; }
      return L[lo].v;
    };
    const gainAt = ccs.length ? (ch, tick) => { const a = ccAt(7, ch, tick, v7max) / v7max, b = ccAt(11, ch, tick, 127) / 127; return Math.min(1, a * b); } : () => 1;
    const tracks = [], pedal = [];
    for (const tr of raw) {
      const notes = [], open = new Map(); let ch = -1;
      tr.ev.sort((x, y) => x.tick - y.tick || (x.on === false ? -1 : 0) - (y.on === false ? -1 : 0));
      for (const e of tr.ev) {
        if (e.ped !== undefined) { pedal.push({ t: sec(e.tick), on: e.ped, v: e.pv }); continue; }
        if (e.prog !== undefined) continue;
        const k = e.ch * 128 + e.m;
        if (e.on) { if (ch < 0) ch = e.ch; const st = open.get(k) || []; st.push({ m: e.m, v: e.v, t: sec(e.tick), tick: e.tick, g: +gainAt(e.ch, e.tick).toFixed(3) }); open.set(k, st); }
        else { const st = open.get(k); if (st && st.length) { const n = st.shift(); n.d = Math.max(.02, sec(e.tick) - n.t); delete n.tick; notes.push(n); } }
      }
      for (const st of open.values()) for (const n of st) { n.d = .5; delete n.tick; notes.push(n); }   // нота без отпускания
      if (!notes.length) continue;
      notes.sort((x, y) => x.t - y.t || x.m - y.m);
      tracks.push({ name: tr.name || 'Дорожка ' + (tracks.length + 1), ch: Math.max(0, ch), notes, drums: ch === 9 });
    }
    pedal.sort((x, y) => x.t - y.t);
    // руки: у двух дорожек — выше средняя высота = правая; одна дорожка — делим по «до» первой октавы
    const avg = t => t.notes.reduce((s, n) => s + n.m, 0) / t.notes.length;
    const melodic = tracks.filter(t => !t.drums);
    if (melodic.length === 2) { const [a, c] = melodic; a.hand = avg(a) >= avg(c) ? 'R' : 'L'; c.hand = a.hand === 'R' ? 'L' : 'R'; }
    else melodic.forEach(t => { t.hand = avg(t) >= 60 ? 'R' : 'L'; });
    const all = [];
    tracks.forEach((t, i) => t.notes.forEach(n => all.push(Object.assign({ tr: i }, n))));
    all.sort((x, y) => x.t - y.t || x.m - y.m);
    const duration = all.reduce((mx, n) => Math.max(mx, n.t + n.d), 0);
    const bpm = Math.round(60e6 / (tempos.length ? tempos[0].us : 500000));
    return { name: songName, format: fmt, ppq, duration, bpm, sig: sigs.length ? [sigs[0].n, sigs[0].d] : [4, 4], tracks, notes: all, pedal };
  }

  function write(song) {
    const PPQ = 480, bpm = song.bpm || 120, tk = s => Math.max(0, Math.round(s * bpm / 60 * PPQ)), ev = [];
    for (const n of song.notes || []) { ev.push({ t: tk(n.t), k: 1, b: [0x90, n.m & 127, Math.max(1, Math.min(127, n.v | 0))] }); ev.push({ t: tk(n.t + Math.max(.01, n.d)), k: 0, b: [0x80, n.m & 127, 64] }); }
    for (const e of song.pedal || []) ev.push({ t: tk(e.t), k: 0, b: [0xB0, 64, e.on ? 127 : 0] });
    ev.sort((a, c) => a.t - c.t || a.k - c.k);
    const out = [], vlq = v => { const st = [v & 127]; while ((v >>= 7)) st.unshift(v & 127 | 128); out.push(...st); };
    const us = Math.round(60e6 / bpm);
    out.push(0, 0xFF, 0x51, 3, us >> 16 & 255, us >> 8 & 255, us & 255);
    out.push(0, 0xFF, 0x58, 4, 4, 2, 24, 8);
    const name = Array.from(new TextEncoder().encode(song.name || 'PianoStellar'));
    out.push(0, 0xFF, 0x03); vlq(name.length); out.push(...name);
    let last = 0; for (const e of ev) { vlq(e.t - last); last = e.t; out.push(...e.b); }
    out.push(0, 0xFF, 0x2F, 0);
    const head = [0x4D, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, PPQ >> 8, PPQ & 255];
    const L = out.length, trk = [0x4D, 0x54, 0x72, 0x6B, L >>> 24 & 255, L >> 16 & 255, L >> 8 & 255, L & 255];
    return new Uint8Array(head.concat(trk, out));
  }

  root.GlowMidi = { parse, write };
})(typeof window !== 'undefined' ? window : globalThis);

/* ═════════════════════════════ GlowPlayer — плеер MIDI ═════════════════════════════ */
/* glow-player.js — плеер MIDI для PianoStellar: проигрывание через пианино (звук, лучи, эффекты), падающие ноты
   и практика (ждёт правильных клавиш, считает очки). Отдельный файл: пианино о нём не знает, плеер только зовёт
   piano-методы через колбэки страницы и рисует падающие ноты на своём холсте над клавишами.

   const pl = new GlowPlayer(piano, { on: (m, v) => …, off: m => …, pedal: on => …, before: beams.canvas, onState: () => … });
   pl.load(GlowMidi.parse(buf), 'Название');   pl.play('play' | 'practice');   pl.pause();   pl.seek(12.5);
   pl.input(m) — страница сообщает о нажатой клавише (для практики).
   audio: { now, on(n, when), off(m, when), pedal(e, when), flush } — звук отдельно от картинки: плеер ставит ноты заранее
   (lookahead) на точное время по часам звука, поэтому ритм ровный, даже когда таймер страницы опаздывает из-за тяжёлых кадров.
   Без audio звук идёт через on/off, как раньше.
*/
(function (root) {
  'use strict';
  const DEF = {
    look: 2.6,                   // сколько секунд вперёд видно падающих нот
    fall: true,                  // показывать падающие ноты
    colors: 'hand',              // 'hand' — цвет руки, 'note' — цвет ноты (палитра неона)
    left: '#00bfff', right: '#ff8000', leftB: '#36ffcf', rightB: '#ffca2a',
    glow: .8,                    // свечение падающих нот
    speed: 1, intro: 1.5, repeat: 'song',          // 'song' — по кругу, 'none' — один раз
    pause: 'always',             // практика: 'always' — ждать каждый аккорд, 'once' — только первый после паузы, 'never' — не ждать
    fit: true,                   // ноты вне видимых клавиш — сдвиг на октаву внутрь
    autoPedal: true,             // педаль из файла (при проигрывании)
    audio: null,                 // звук по расписанию (см. выше)
    lookahead: .12,              // на сколько секунд вперёд ставить звук
    zIndex: 1
  };
  const BLK = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
  const hex = h => { const n = parseInt(String(h).slice(1), 16) || 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };

  class GlowPlayer {
    constructor(piano, opts = {}) {
      this.piano = piano; this.o = Object.assign({}, DEF, opts);
      const c = this.canvas = document.createElement('canvas');
      c.style.cssText = `position:fixed;left:0;top:0;width:100%;pointer-events:none;z-index:${this.o.zIndex};display:none`;
      if (this.o.before && this.o.before.parentNode) this.o.before.before(c); else document.body.appendChild(c);
      this.cx = c.getContext('2d');
      this.song = null; this.name = ''; this.mode = 'play'; this.playing = false; this.t = 0; this.ni = 0; this.pi = 0; this.active = [];
      this.ai = 0; this.api = 0; this.aAct = []; this._aPed = false; this.flat = false;
      this.trackMode = []; this.loop = null; this.groups = []; this.gi = 0; this.waiting = false; this.pauseOnce = false;
      this.stats = { score: 0, streak: 0, best: 0, mistakes: 0, correct: 0, misses: 0 };
      this._tick = this._tick.bind(this); this._draw = this._draw.bind(this);
      this._raf = requestAnimationFrame(this._draw);
    }
    get duration() { return this.song ? this.song.duration : 0; }
    get loaded() { return !!this.song; }
    set(opts) { Object.assign(this.o, opts); if ('fit' in opts && this.song) this._prep(); return this; }

    load(song, name) {
      this.stop();
      this.song = song; this.name = name || song.name || 'Без названия';
      this.trackMode = song.tracks.map(t => (t.drums ? 'off' : 'on'));
      this.loop = null; this._prep(); this.t = -this.o.intro; this._seekIdx();
      this._emit(); return this;
    }
    // ноты к игре: вписываем в клавиши, группируем аккорды для практики
    _prep() {
      const s = this.song, P = this.piano, lo = P.lo, hi = P.hi;
      // одна дорожка на обе руки (частый случай, формат 0) — руки делятся по «до» первой октавы
      const one = s.tracks.filter(t => !t.drums).length === 1;
      this.notes = s.notes.map(n => {
        let m = n.m;
        if (this.o.fit && lo != null) { while (m < lo) m += 12; while (m > hi) m -= 12; }
        return { m, om: n.m, g: n.g ?? 1, v: n.v, t: n.t, d: n.d, tr: n.tr, hand: one ? (n.m >= 60 ? 'R' : 'L') : (s.tracks[n.tr] || {}).hand || (n.m >= 60 ? 'R' : 'L') };
      });
      // у всех нот одна-две силы (набрано мышью в редакторе) — такому файлу звук добавит «живость»; живую запись играем как сыграно
      this.flat = new Set(s.notes.map(n => n.v)).size <= 2;
      this._groups();
    }
    _groups() {
      const G = []; let cur = null;
      for (const n of this.notes) {
        if (this.trackMode[n.tr] !== 'on') continue;
        if (!cur || n.t - cur.t > .045) { cur = { t: n.t, need: new Set(), hit: new Set() }; G.push(cur); }
        cur.need.add(n.m);
      }
      this.groups = G; this.gi = 0;
      while (this.gi < G.length && G[this.gi].t < this.t - .05) this.gi++;
    }
    setTrack(i, mode) { this.trackMode[i] = mode; this._allOff(); this._groups(); this._emit(); return this; }

    play(mode) {
      if (!this.song) return this;
      if (mode && mode !== this.mode) { this.mode = mode; this._allOff(); this._groups(); }
      if (this.t >= this.duration) this.seek(-this.o.intro);
      this.playing = true; this.pauseOnce = true; this._last = performance.now();
      this.canvas.style.display = this.o.fall ? '' : 'none';
      clearTimeout(this._tt); this._tick(); this._emit(); return this;
    }
    pause() { this.playing = false; this.waiting = false; clearTimeout(this._tt); this._allOff(); this._emit(); return this; }
    stop() {
      this.pause(); if (this.song) { this.t = -this.o.intro; this._seekIdx(); }
      this.canvas.style.display = 'none'; this.resetStats(); this._emit(); return this;
    }
    seek(t) {
      this._allOff(); this.t = Math.max(-this.o.intro, Math.min(t, this.duration)); this._seekIdx();
      this.gi = 0; while (this.gi < this.groups.length && this.groups[this.gi].t < this.t - .05) this.gi++;
      this.groups.forEach(g => g.hit.clear()); this.waiting = false; this.pauseOnce = true;
      this._emit(); return this;
    }
    resetStats() { const b = this.stats.best; this.stats = { score: 0, streak: 0, best: b, mistakes: 0, correct: 0, misses: 0 }; }
    get accuracy() { const s = this.stats, n = s.correct + s.mistakes + s.misses; return n ? s.correct / n : 1; }
    setLoop(a, b) { this.loop = a == null || b == null || b - a < .2 ? null : { a, b }; this._emit(); return this; }

    _seekIdx() {
      const N = this.notes || []; let i = 0; while (i < N.length && N[i].t < this.t) i++; this.ni = i;
      const Pd = this.song ? this.song.pedal : []; let j = 0; while (j < Pd.length && Pd[j].t < this.t) j++; this.pi = j;
      this.ai = this.ni; this.api = this.pi; this.aAct = [];
    }
    _plays(n) { const m = this.trackMode[n.tr]; return this.mode === 'play' ? m !== 'off' : m === 'auto'; }
    _allOff() {
      for (const a of this.active) this.o.off && this.o.off(a.m);
      this.active = [];
      if (this._ped) { this._ped = false; this.o.pedal && this.o.pedal(false); }
      // звук: запланированное — отменить, звучащее — отпустить как обычно; дальше звук снова идёт от текущего места
      const A = this.o.audio;
      if (A) { A.flush(); if (this._aPed) { this._aPed = false; A.pedal({ on: false, v: 0 }, 0); } }
      this.ai = this.ni; this.api = this.pi; this.aAct = [];
    }
    // звук — своим курсором, на lookahead вперёд: каждое событие ставится на своё время по часам звука. События идут строго
    // по времени (при равном — конец ноты, педаль, начало ноты), чтобы педаль и ноты не путались. В практике время может
    // остановиться у аккорда — там звук без опережения
    _audio(t1) {
      const A = this.o.audio, N = this.notes, Pd = this.song.pedal, sp = Math.max(.05, this.o.speed);
      let lim = t1 + (this.mode === 'play' ? this.o.lookahead * sp : 0);
      if (this.loop) lim = Math.min(lim, this.loop.b);
      const now = A.now(), at = tt => now + Math.max(0, (tt - t1) / sp);
      for (;;) {
        let kind = 0, tt = Infinity, k = -1;
        for (let i = 0; i < this.aAct.length; i++) if (this.aAct[i].end < tt) { tt = this.aAct[i].end; k = i; kind = 1; }
        if (this.api < Pd.length && Pd[this.api].t < tt) { tt = Pd[this.api].t; kind = 2; }
        if (this.ai < N.length && N[this.ai].t < tt) { tt = N[this.ai].t; kind = 3; }
        if (!kind || tt > lim) break;
        if (kind === 1) {
          const note = this.aAct.splice(k, 1)[0];
          if (!this.aAct.some(other => other.m === note.m)) A.off(note.m, at(tt));
        }
        else if (kind === 2) {
          const e = Pd[this.api++];
          if (this.o.autoPedal && (this.mode === 'play' || this.trackMode.includes('auto')) && e.t >= this.t - .25) { this._aPed = e.on; A.pedal(e, at(tt)); }
        } else {
          const n = N[this.ai++];
          if (n.t < this.t - .25 || !this._plays(n)) continue;
          A.on(n, at(tt)); this.aAct.push({ m: n.m, end: n.t + n.d });
        }
      }
    }

    // ход времени — свой таймер (≈4 мс), не кадры: ноты звучат вовремя даже при пределе кадров
    _tick() {
      if (!this.playing) return;
      const now = performance.now(), raw = Math.min(.25, (now - this._last) / 1000); this._last = now;
      let t1 = this.t + raw * this.o.speed;
      // практика: время стоит у аккорда, пока его не сыграют
      if (this.mode === 'practice' && this.gi < this.groups.length) {
        const g = this.groups[this.gi], wait = this.o.pause === 'always' || (this.o.pause === 'once' && this.pauseOnce);
        if (t1 >= g.t && wait) { t1 = g.t; this.waiting = true; }
        else if (this.o.pause === 'never' || !wait) {
          while (this.gi < this.groups.length && t1 > this.groups[this.gi].t + .3) {     // аккорд пропущен
            const gg = this.groups[this.gi]; this.stats.misses += gg.need.size - gg.hit.size; this.stats.streak = 0; this.gi++;
          }
        }
      }
      if (this.o.audio) this._audio(t1);
      const N = this.notes;
      // начало нот
      while (this.ni < N.length && N[this.ni].t <= t1) {
        const n = N[this.ni++];
        if (n.t < this.t - .25 || !this._plays(n)) continue;             // после перемотки старые не играем
        this.o.on && this.o.on(n.m, n.v);
        this.active.push({ m: n.m, end: n.t + n.d });
      }
      // конец нот
      if (this.active.length) {
        const keep = [];
        for (const a of this.active) { if (a.end <= t1) this.o.off && this.o.off(a.m); else keep.push(a); }
        this.active = keep;
      }
      // педаль из файла
      const Pd = this.song.pedal;
      while (this.pi < Pd.length && Pd[this.pi].t <= t1) {
        const e = Pd[this.pi++];
        if (this.o.autoPedal && (this.mode === 'play' || this.trackMode.includes('auto')) && e.t >= this.t - .25) { this._ped = e.on; this.o.pedal && this.o.pedal(e.on); }
      }
      this.t = t1;
      if (this.loop && this.t >= this.loop.b) this.seek(this.loop.a);
      else if (this.t >= this.duration + .4) {
        if (this.o.repeat === 'song') this.seek(-this.o.intro);
        else { this.pause(); this.t = this.duration; this._emit(); if (this.o.onEnd) this.o.onEnd(); return; }
      }
      this._tt = setTimeout(this._tick, 4);
    }

    // нажатие игрока (практика)
    input(m) {
      if (!this.playing || this.mode !== 'practice') return;
      const g = this.groups[this.gi];
      if (g && this.t >= g.t - .35 && g.need.has(m) && !g.hit.has(m)) {
        g.hit.add(m); const s = this.stats;
        s.correct++; s.streak++; s.score += Math.round(10 * (1 + Math.min(s.streak, 50) / 10));
        if (s.score > s.best) s.best = s.score;
        if (g.hit.size >= g.need.size) { this.gi++; this.waiting = false; this.pauseOnce = false; }
      } else if (!g || !g.hit.has(m)) { this.stats.mistakes++; this.stats.streak = 0; }
      this._emit();
    }
    // практика: пропустить текущий аккорд (засчитывается как пропуск, без ошибки)
    skip() {
      if (this.mode !== 'practice' || this.gi >= this.groups.length) return;
      const g = this.groups[this.gi]; this.stats.misses += g.need.size - g.hit.size; this.gi++; this.waiting = false;
      if (this.t < g.t) { this.t = g.t; }
      this._emit();
    }
    // клавиши, которые сейчас надо нажать (подсказка)
    get expected() { const g = this.groups[this.gi]; return g && this.t >= g.t - .35 ? [...g.need].filter(m => !g.hit.has(m)) : []; }

    _emit() { if (this.o.onState) try { this.o.onState(this); } catch (e) { console.error(e); } }

    /* ---------- падающие ноты ---------- */
    _draw() {
      this._raf = requestAnimationFrame(this._draw);
      const c = this.canvas; if (c.style.display === 'none' || !this.song) return;
      const P = this.piano, el = P.el; if (!el || !P.keys) return;
      const r = el.getBoundingClientRect(), keyTop = r.top + (P.h - P.kh), H = Math.max(1, Math.round(keyTop)), W = innerWidth;
      const dpr = Math.min(2, devicePixelRatio || 1);
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.height = H + 'px'; }
      const x = this.cx; x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
      const pps = H / Math.max(.5, this.o.look), t = this.t, N = this.notes;
      // видимые: от t до t+look (и чуть ниже линии — ещё звучащие)
      let i = this.ni; while (i > 0 && N[i - 1].t + N[i - 1].d > t - .05) i--;
      const exp = this.mode === 'practice' ? new Set(this.expected) : null;
      for (; i < N.length && N[i].t < t + this.o.look; i++) {
        const n = N[i], mode = this.trackMode[n.tr];
        if (mode === 'off') continue;
        const k = P.keys[n.m]; if (!k) continue;
        const y1 = H - (n.t - t) * pps, y0 = H - (n.t + n.d - t) * pps;
        if (y0 > H || y1 < 0) continue;
        const bx = r.left + k.x + (k.b ? 0 : k.w * .08), bw = k.b ? k.w : k.w * .84;
        let col;
        if (this.o.colors === 'note' && P._noteCol) { const nc = P._noteCol(n.m) || [1, 1, 1]; col = nc.map(v => Math.round(v * 255)); }
        else { const blk = BLK[n.m % 12]; col = hex(n.hand === 'L' ? (blk ? this.o.leftB : this.o.left) : (blk ? this.o.rightB : this.o.right)); }
        const dim = this.mode === 'practice' && mode === 'auto' ? .45 : 1, hot = exp && exp.has(n.m) && Math.abs(n.t - t) < .4;
        const top = Math.max(-4, y0), bot = Math.min(H + 4, y1), hh = Math.max(3, bot - top), rad = Math.min(6, bw * .3, hh / 2);
        if (this.o.glow > 0) {                                   // мягкое свечение вокруг ноты
          x.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${.14 * this.o.glow * dim})`;
          x.beginPath(); x.roundRect(bx - 4, top - 4, bw + 8, hh + 8, rad + 4); x.fill();
        }
        const g = x.createLinearGradient(0, top, 0, top + hh);
        g.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${.55 * dim})`);
        g.addColorStop(1, `rgba(${Math.min(255, col[0] + 60)},${Math.min(255, col[1] + 60)},${Math.min(255, col[2] + 60)},${.95 * dim})`);
        x.fillStyle = g; x.beginPath(); x.roundRect(bx, top, bw, hh, rad); x.fill();
        x.strokeStyle = hot ? '#ffffff' : `rgba(255,255,255,${.35 * dim})`; x.lineWidth = hot ? 2 : 1; x.stroke();
      }
      // подсказка: какие клавиши ждут (практика)
      if (exp && exp.size) for (const m of exp) {
        const k = P.keys[m]; if (!k) continue;
        const bx = r.left + k.x, g = x.createLinearGradient(0, H - 26, 0, H);
        g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, `rgba(255,255,255,${this.waiting ? .55 + .25 * Math.sin(performance.now() / 160) : .35})`);
        x.fillStyle = g; x.fillRect(bx, H - 26, k.w, 26);
      }
    }
    destroy() { this.stop(); cancelAnimationFrame(this._raf); this.canvas.remove(); }
  }
  GlowPlayer.DEFAULTS = DEF;
  root.GlowPlayer = GlowPlayer;
})(typeof window !== 'undefined' ? window : globalThis);

/* ═════════════════════════════ GlowWeather — погода ═════════════════════════════ */
/* glow-weather.js — погода над пианино: дождь, снег, листья, сакура, молнии (можно несколько слоёв сразу).
   Свой холст WebGL2 поверх лучей, под интерфейсом; частицы считает процессор (до ~1800), рисует видеокарта — одним вызовом.
   Капли разбиваются о клавиши брызгами, снег и листья ложатся на линию клавиш и тают; ветер может идти за мышью.

   const w = new GlowWeather(piano, { layers: ['rain'], density: 50, speed: 1, size: 1, wind: 10, windMouse: true });
   w.set({ layers: ['snow', 'lightning'] });  w.destroy();
*/
(function (root) {
  'use strict';
  const DEF = { layers: [], density: 50, speed: 1, size: 1, wind: 10, windMouse: false, bright: 1, zIndex: 4, max: 1800 };
  const VS = `#version 300 es
layout(location=0) in vec2 aQ;
layout(location=1) in vec4 aP;      // x, y (css px), угол, форма
layout(location=2) in vec4 aS;      // ширина, высота (px), альфа, оттенок/зерно
layout(location=3) in vec3 aC;
uniform vec2 uRes;
out vec2 vQ; out vec4 vS; out vec3 vC; out float vK;
void main(){
  float c = cos(aP.z), s = sin(aP.z);
  vec2 q = aQ*aS.xy*.5, p = aP.xy + vec2(c*q.x - s*q.y, s*q.x + c*q.y);
  gl_Position = vec4(p/uRes*2. - 1., 0., 1.); gl_Position.y = -gl_Position.y;
  vQ = aQ; vS = aS; vC = aC; vK = aP.w;
}`;
  const FS = `#version 300 es
precision mediump float;
in vec2 vQ; in vec4 vS; in vec3 vC; in float vK; out vec4 o;
void main(){
  vec2 q = vQ; float a = 0.;
  if (vK < .5){                      // капля дождя: тонкая полоса, ярче к низу
    a = smoothstep(1., .2, abs(q.x))*smoothstep(-1., .6, q.y)*(1. - smoothstep(.85, 1., q.y));
  } else if (vK < 1.5){              // снежинка / брызги: мягкая точка
    float d = length(q); a = smoothstep(1., .15, d);
  } else if (vK < 2.5){              // лист: заострённый овал с прожилкой
    float d = length(vec2(q.x*1.05, q.y*(1. + .35*abs(q.x)))); a = smoothstep(1., .82, d);
    a *= 1. - .35*smoothstep(.07, 0., abs(q.y))*step(abs(q.x), .85);
  } else if (vK < 3.5){              // лепесток сакуры: сердечко с выемкой
    float d = length(vec2(q.x, q.y*1.25 + .15*abs(q.x)));
    a = smoothstep(1., .8, d)*(1. - smoothstep(.22, 0., length(vec2(q.x, q.y - .95))*1.6));
  } else {                           // отрезок молнии: яркая сердцевина и мягкое свечение
    float d = abs(q.x); a = exp(-d*d*9.) + .9*smoothstep(.25, 0., d);
  }
  o = vec4(vC*a*vS.z, a*vS.z);
}`;
  const LEAF = [[.85, .38, .1], [.92, .55, .14], [.7, .2, .08], [.95, .72, .25], [.55, .3, .1]];
  const PETAL = [[1, .76, .86], [1, .84, .9], [.98, .66, .8], [1, .9, .94]];
  const rnd = (a, b) => a + Math.random() * (b - a);

  class GlowWeather {
    constructor(piano, opts = {}) {
      this.piano = piano; this.o = Object.assign({}, DEF, opts);
      const c = this.canvas = document.createElement('canvas');
      c.style.cssText = `position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:${this.o.zIndex};display:none`;
      document.body.appendChild(c);
      const gl = this.gl = c.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
      if (!gl) throw new Error('GlowWeather: WebGL2 недоступен');
      const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); return x; };
      const p = this.prog = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
      this.PAR = gl.getExtension('KHR_parallel_shader_compile');
      this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
      const q = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, q); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      this.ib = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.ib);
      this.data = new Float32Array(this.o.max * 2 * 11);                     // частицы + отрезки молний
      gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
      const st = 11 * 4;
      [[1, 4, 0], [2, 4, 16], [3, 3, 32]].forEach(([l, n, off]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, st, off); gl.vertexAttribDivisor(l, 1); });
      gl.bindVertexArray(null);
      this.parts = []; this.bolts = []; this.flash = 0; this.acc = {}; this.mx = .5; this._last = 0; this._nextBolt = 2;
      this._mm = e => { this.mx = e.clientX / Math.max(1, innerWidth); }; addEventListener('mousemove', this._mm);
      this._frame = this._frame.bind(this); this._raf = requestAnimationFrame(this._frame);
    }
    set(opts) { Object.assign(this.o, opts); if (!this.o.layers.length) { this.parts = []; this.bolts = []; } return this; }
    get on() { return this.o.layers.length > 0; }
    destroy() { cancelAnimationFrame(this._raf); removeEventListener('mousemove', this._mm); this.canvas.remove(); const e = this.gl.getExtension('WEBGL_lose_context'); e && e.loseContext(); }

    _keyTop() { const P = this.piano, el = P.el; if (!el) return innerHeight; const r = el.getBoundingClientRect(); return r.top + Math.max(0, (P.h || r.height) - (P.kh || r.height)); }
    _wind() { return (this.o.windMouse ? (this.mx * 2 - 1) * 100 : this.o.wind) / 100; }
    _spawn(kind, W, sp, sz) {
      const p = { kind, x: rnd(-W * .1, W * 1.1), y: rnd(-60, -10), life: 0, rest: 0 };
      if (kind === 'rain') Object.assign(p, { vx: 0, vy: rnd(900, 1300) * sp, w: rnd(1.1, 1.8) * sz, h: rnd(16, 30) * sz, a: rnd(.25, .5), c: [.75, .85, 1] });
      else if (kind === 'snow') Object.assign(p, { vx: 0, vy: rnd(40, 95) * sp, w: rnd(2.5, 6.5) * sz, a: rnd(.55, .95), c: [1, 1, 1], ph: rnd(0, 6.3), sw: rnd(.6, 1.6) });
      else if (kind === 'leaves') Object.assign(p, { vx: 0, vy: rnd(55, 110) * sp, w: rnd(12, 20) * sz, a: .95, c: LEAF[Math.random() * LEAF.length | 0], ph: rnd(0, 6.3), rot: rnd(0, 6.3), vr: rnd(-2.5, 2.5), sw: rnd(.8, 1.8) });
      else Object.assign(p, { vx: 0, vy: rnd(45, 90) * sp, w: rnd(8, 13) * sz, a: .95, c: PETAL[Math.random() * PETAL.length | 0], ph: rnd(0, 6.3), rot: rnd(0, 6.3), vr: rnd(-3, 3), sw: rnd(1, 2.2) });
      p.h = p.h || p.w; this.parts.push(p);
    }
    _bolt(W, top) {
      // зигзаг сверху вниз с ответвлениями
      const segs = [], walk = (x, y, ang, len, depth) => {
        let px = x, py = y;
        for (let i = 0; i < 18 && py < top; i++) {
          const nx = px + Math.sin(ang + rnd(-.6, .6)) * len, ny = py + Math.cos(ang) * len * rnd(.7, 1.2);
          segs.push([px, py, nx, ny, depth]); px = nx; py = ny;
          if (depth < 2 && Math.random() < .14) walk(px, py, ang + rnd(-.9, .9), len * .7, depth + 1);
        }
      };
      walk(rnd(W * .1, W * .9), -10, rnd(-.25, .25), Math.max(30, top / 12), 0);
      this.bolts.push({ segs, life: 0, dur: rnd(.35, .6) }); this.flash = 1;
    }
    _frame(now) {
      this._raf = requestAnimationFrame(this._frame);
      const o = this.o, c = this.canvas;
      if (!o.layers.length && !this.parts.length) { if (c.style.display !== 'none') c.style.display = 'none'; this._last = 0; return; }
      if (c.style.display === 'none') c.style.display = '';
      const gl = this.gl;
      if (this.PAR && !gl.getProgramParameter(this.prog, this.PAR.COMPLETION_STATUS_KHR)) return;
      if (!this._U) { if (!gl.getProgramParameter(this.prog, gl.LINK_STATUS)) { console.error('GlowWeather:', gl.getProgramInfoLog(this.prog)); this.o.layers = []; return; } this._U = gl.getUniformLocation(this.prog, 'uRes'); }
      const dt = this._last ? Math.min(.05, (now - this._last) / 1000) : 1 / 60; this._last = now;
      const W = innerWidth, H = innerHeight, top = this._keyTop(), dpr = Math.min(1.5, devicePixelRatio || 1);
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
      const wind = this._wind(), sp = Math.max(.1, o.speed), sz = Math.max(.25, o.size), dens = Math.max(.1, o.density / 100);
      // рождение частиц: темп на слой (в секунду) × плотность × ширина экрана
      const RATE = { rain: 260, snow: 55, leaves: 7, sakura: 14 }, k = W / 1920;
      for (const L of o.layers) {
        if (!RATE[L]) continue;
        this.acc[L] = (this.acc[L] || 0) + RATE[L] * dens * k * dt * (L === 'rain' ? sp : 1);
        while (this.acc[L] >= 1 && this.parts.length < o.max) { this.acc[L]--; this._spawn(L, W, sp, sz); }
        if (this.acc[L] > 5) this.acc[L] = 0;
      }
      if (o.layers.includes('lightning')) { this._nextBolt -= dt * (.4 + dens * 1.6); if (this._nextBolt <= 0) { this._bolt(W, top); this._nextBolt = rnd(2.5, 9); } }
      // движение
      const out = []; const t = now / 1000;
      for (const p of this.parts) {
        p.life += dt;
        if (p.rest > 0) { p.rest += dt; if (p.rest < 2) out.push(p); continue; }   // лежит на клавишах и тает
        if (p.kind === 'rain') { p.vx = wind * 260 * sp; }
        else if (p.kind === 'splash') { p.vy += 1400 * dt; }
        else { p.vx = wind * (p.kind === 'snow' ? 70 : 110) * sp + Math.sin(t * p.sw + p.ph) * (p.kind === 'snow' ? 18 : 42); p.rot += p.vr * dt; }
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.kind === 'splash') { if (p.life < .35 && p.y < top + 2) out.push(p); continue; }
        if (p.y >= top) {                                   // удар о клавиши
          if (p.kind === 'rain') { if (this.parts.length + out.length < o.max) for (let i = 0; i < 2; i++) out.push({ kind: 'splash', x: p.x, y: top - 1, vx: rnd(-90, 90), vy: rnd(-260, -120), w: rnd(1.5, 2.6) * sz, h: 0, a: .45, c: p.c, life: 0, rest: 0 }); continue; }
          p.y = top - p.w * .3; p.rest = .001; out.push(p); continue;
        }
        if (p.x < -W * .2 || p.x > W * 1.2) continue;
        out.push(p);
      }
      this.parts = out;
      // заполнение буфера
      const D = this.data; let n = 0;
      const put = (x, y, ang, kind, w, h, a, col) => { const i = n++ * 11; D[i] = x; D[i + 1] = y; D[i + 2] = ang; D[i + 3] = kind; D[i + 4] = w; D[i + 5] = h; D[i + 6] = a; D[i + 7] = 0; D[i + 8] = col[0]; D[i + 9] = col[1]; D[i + 10] = col[2]; };
      for (const p of this.parts) {
        if (n >= o.max * 2 - 64) break;
        const fade = p.rest > 0 ? Math.max(0, 1 - p.rest / 2) : Math.min(1, p.life * 4);
        if (p.kind === 'rain') put(p.x, p.y, Math.atan2(-p.vx, p.vy), 0, p.w, p.h, p.a * fade * o.bright, p.c);
        else if (p.kind === 'snow' || p.kind === 'splash') put(p.x, p.y, 0, 1, p.w, p.w, p.a * (p.kind === 'splash' ? Math.max(0, 1 - p.life / .35) : fade) * o.bright, p.c);
        else put(p.x, p.y, p.rot, p.kind === 'leaves' ? 2 : 3, p.w, p.w * (p.kind === 'leaves' ? .62 : .8), p.a * fade * o.bright, p.c);
      }
      // молнии
      this.flash = Math.max(0, this.flash - dt * 4);
      const keepB = [];
      for (const b of this.bolts) {
        b.life += dt; if (b.life > b.dur) continue; keepB.push(b);
        const f = (1 - b.life / b.dur) * (.6 + .4 * Math.sin(b.life * 60));
        for (const [x0, y0, x1, y1, d] of b.segs) {
          if (n >= o.max * 2) break;
          const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy);
          put((x0 + x1) / 2, (y0 + y1) / 2, Math.atan2(-dx, dy), 4, (d ? 6 : 10) * sz, L + 2, f * (d ? .55 : 1) * o.bright, [.8, .88, 1]);
        }
      }
      this.bolts = keepB;
      gl.viewport(0, 0, c.width, c.height);
      const fl = this.flash * .22 * o.bright; gl.clearColor(.7 * fl, .78 * fl, fl, fl); gl.clear(gl.COLOR_BUFFER_BIT);
      if (!n) return;
      gl.useProgram(this.prog); gl.uniform2f(this._U, W, H);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, D, 0, n * 11);
      gl.bindVertexArray(this.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); gl.bindVertexArray(null);
    }
  }
  GlowWeather.DEFAULTS = DEF;
  root.GlowWeather = GlowWeather;
})(typeof window !== 'undefined' ? window : globalThis);

/* ═════════════════════════════ Дополнения страницы (glow-plus) ═════════════════════════════ */
/* glow-plus.js — дополнения PianoStellar поверх готовой страницы (интерфейс.html): ничего не заменяет, только добавляет.
   Подключается после основного скрипта и пользуется его помощниками (P, piano, sound, pills, pRange, …).
   Здесь: новые настройки и их применение, перехват нот игрока (статистика, MIDI-запись, практика, игры, монитор),
   горячие клавиши, громкость и всплывашки, высота и вибрато, погода, свой фон, окно, MIDI-выход и печать с пианино.
   Разделы верхней панели (библиотека, плеер, игры, запись, инструменты, профиль) — в glow-plus-panels.js. */
(() => {
  'use strict';
  const A = window.stellarApp || null;                                  // файлы и окно (только в приложении)
  const X = window.__plus = { A };                                      // общее с glow-plus-panels.js

  /* ---------- новые настройки ---------- */
  const NEW = {
    sndPlayback: 100, sndSfx: 80, softMul: 60,
    velLo: 32, velHi: 112, velAt: 'soft', rhHue: 0, rhLive: true,
    weatherExtra: [], weatherSpeed: 1, weatherSize: 1, windMouse: false,
    bgFile: '', bgKind: '', bgOpacity: .35, bgScale: 1, bgX: .5, bgY: .5,
    winTop: false, winOpacity: 1,
    beamCrisp: 0, fxSide: .25, noteLight: true,
    midiFeel: 0, halfPedal: true, midiCCVol: true,
    midiTypeBlock: true,
    recMidiAlways: true, recUI: false, shotFile: false,
    uiStats: 'off', statsPos: null, popSize: 1,
    bendRange: 2, bendSpeed: 120,
    libDir: '', libFav: [], libRecent: [], libSort: 'name',
    plLook: 2.6, plFall: true, plColors: 'hand', plLeft: '#00bfff', plRight: '#ff8000', plLeftB: '#36ffcf', plRightB: '#ffca2a',
    plGlow: .8, plFit: true, plPause: 'always', plRepeat: 'song', plIntro: 1.5, plSpeed: 1, plPedal: true,
    gSfx: true, gHint: 'mistake', trClef: 'treble', trRange: 'beginner', trAcc: false, trOct: true,
    eiMin: 1, eiMax: 12, eiMode: 'up', ecTypes: ['maj', 'min'], chTypes: ['maj', 'min'], chInv: false, chHint: false,
    scType: 'major', scTonic: 0, scOct: 1, scDir: 'updown', scRandom: false,
  };
  for (const k in NEW) { PDEF[k] = JSON.parse(JSON.stringify(NEW[k])); if (!(k in P)) P[k] = JSON.parse(JSON.stringify(NEW[k])); }

  /* ---------- стили ---------- */
  const css = document.createElement('style');
  css.textContent = `
  .sheetw.pmode { width: 540px; }
  body.morphing .ui, body.morphing #pxStats { opacity: 0 !important; pointer-events: none !important; transition: opacity .12s ease !important; }
  body.unmorph .ui, body.unmorph #pxStats { transition: opacity .28s ease !important; }
  #sheet .sheetw-header { cursor: var(--cur-move), move; touch-action: none; }
  #sheet .sheetw-header button { cursor: var(--cur-hand), pointer; }
  #sheet.moved::after { opacity: 0; }
  #sheet.drag, #pxStats.drag, .px-float.drag { opacity: .92; }
  .px-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .px-btn { height: 28px; padding: 0 11px; border-radius: 6px; border: 1px solid var(--line); background: rgba(255,255,255,.04); color: var(--muted); font: 600 11.5px var(--f-ui); transition: .15s; white-space: nowrap; }
  .px-btn:hover { background: var(--surface-hover); border-color: var(--line-hi); color: #fff; }
  .px-btn.on, .px-btn.acc { background: var(--acc2); border-color: var(--acc); color: var(--acc); }
  .px-btn.big { height: 34px; min-width: 40px; font-size: 14px; }
  .px-btn:disabled { opacity: .4; pointer-events: none; }
  .px-btn.warn { border-color: rgba(248,113,113,.4); color: #fca5a5; }
  .px-chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 6px; border: 1px solid var(--line); color: var(--muted); font: 600 10.5px var(--f-mono); white-space: nowrap; }
  .px-chip b { color: var(--txt); font-weight: 700; }
  .px-chip.acc b { color: var(--acc); }
  .px-mono { font: 500 11px var(--f-mono); color: var(--muted); }
  .px-dim { color: var(--dim); font-size: 11.5px; line-height: 1.5; }
  .px-time { font: 600 11px var(--f-mono); color: var(--muted); min-width: 92px; text-align: right; }
  .px-bar { flex: 1; min-width: 120px; accent-color: var(--acc); }
  .px-list { display: flex; flex-direction: column; gap: 4px; max-height: 360px; overflow-y: auto; scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.14) transparent; }
  .px-item { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 7px; border: 1px solid transparent; background: rgba(255,255,255,.02); }
  .px-item:hover { border-color: var(--line); background: rgba(255,255,255,.04); }
  .px-item .px-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .px-item .px-main b { font-size: 12px; font-weight: 600; color: var(--txt); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .px-item .px-main small { font: 500 10px var(--f-mono); color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .px-star { border: 0; background: none; color: var(--dim); font-size: 14px; padding: 0 2px; }
  .px-star.on { color: #facc15; }
  .px-input { flex: 1; min-width: 0; height: 30px; padding: 0 10px; border-radius: 7px; border: 1px solid var(--line); background: rgba(255,255,255,.03); color: var(--txt); font: 500 12px var(--f-ui); outline: none; }
  .px-input:focus { border-color: rgba(var(--acc-rgb),.5); }
  .px-score { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; }
  .px-score div { padding: 6px 4px; border-radius: 7px; background: rgba(255,255,255,.03); border: 1px solid var(--line); text-align: center; }
  .px-score b { display: block; font: 700 15px var(--f-mono); color: var(--txt); }
  .px-score span { font-size: 10px; color: var(--dim); text-transform: uppercase; letter-spacing: .06em; }
  .px-big { text-align: center; font: 800 34px var(--f-ui); color: var(--acc); letter-spacing: .5px; text-shadow: 0 0 18px rgba(var(--acc-rgb),.35); padding: 6px 0; }
  .px-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 8px; }
  .px-tile { text-align: left; padding: 10px 11px; border-radius: 8px; border: 1px solid var(--line); background: rgba(255,255,255,.03); color: var(--txt); transition: .15s; display: flex; flex-direction: column; gap: 3px; }
  .px-tile:hover { border-color: rgba(var(--acc-rgb),.45); background: rgba(var(--acc-rgb),.06); }
  .px-tile b { font-size: 12.5px; } .px-tile small { color: var(--dim); font-size: 10.5px; line-height: 1.35; }
  .px-tile.on { border-color: var(--acc); box-shadow: 0 0 12px rgba(var(--acc-rgb),.2); }
  .px-ans { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 6px; }
  .px-ans .px-btn { height: 34px; }
  .px-ans .px-btn.ok { border-color: #4ade80; color: #4ade80; background: rgba(74,222,128,.12); }
  .px-ans .px-btn.bad { border-color: #f87171; color: #f87171; background: rgba(248,113,113,.12); }
  .px-seq { display: flex; flex-wrap: wrap; gap: 4px; }
  .px-seq span { min-width: 30px; padding: 4px 6px; border-radius: 5px; text-align: center; font: 600 11px var(--f-mono); color: var(--dim); border: 1px solid var(--line); }
  .px-seq span.done { color: var(--acc); border-color: rgba(var(--acc-rgb),.35); }
  .px-seq span.cur { color: #fff; border-color: var(--acc); background: var(--acc2); }
  .px-log { font: 500 10.5px/1.55 var(--f-mono); color: var(--muted); max-height: 300px; overflow-y: auto; white-space: pre; scrollbar-width: thin; user-select: text; }
  .px-cal { display: grid; grid-auto-flow: column; grid-template-rows: repeat(7, 11px); gap: 3px; }
  .px-cal i { width: 11px; height: 11px; border-radius: 2px; background: rgba(255,255,255,.05); }
  .px-stat { display: grid; grid-template-columns: 1fr auto auto; gap: 3px 14px; font-size: 12px; color: var(--muted); }
  .px-stat b { color: var(--txt); font: 600 12px var(--f-mono); text-align: right; }
  .px-stat .h { font: 600 10px var(--f-mono); color: var(--dim); text-transform: uppercase; letter-spacing: .08em; text-align: right; }
  /* круглая всплывашка громкости и транспонирования */
  #pxPop { position: fixed; z-index: 60; left: 50%; top: 42%; width: 120px; height: 120px; margin: -60px 0 0 -60px; border-radius: 50%; pointer-events: none; opacity: 0; transition: opacity .25s;
    display: grid; place-items: center; background: rgba(10,14,22,.82); border: 1px solid rgba(255,255,255,.1); backdrop-filter: blur(10px); }
  #pxPop.on { opacity: 1; }
  #pxPop svg { position: absolute; inset: 6px; width: calc(100% - 12px); height: calc(100% - 12px); transform: rotate(-90deg); }
  #pxPop b { font: 700 22px var(--f-mono); color: var(--txt); } #pxPop small { display: block; text-align: center; font: 600 10px var(--f-ui); color: var(--muted); text-transform: uppercase; letter-spacing: .1em; }
  /* статистика на экране */
  #pxStats { position: absolute; z-index: 8; padding: 8px 10px; border-radius: 8px; background: rgba(12,15,21,.82); border: 1px solid rgba(255,255,255,.1); backdrop-filter: blur(10px);
    font: 500 11px var(--f-mono); color: var(--muted); cursor: var(--cur-move), move; touch-action: none; }
  #pxStats table { border-collapse: collapse; } #pxStats td { padding: 1px 6px; white-space: nowrap; } #pxStats td b { color: var(--txt); font-weight: 700; }
  #pxStats th { font: 600 9px var(--f-mono); color: var(--dim); text-transform: uppercase; letter-spacing: .08em; padding: 0 6px 3px; text-align: left; }
  /* плавающие окна (веб-камера, видео) */
  .px-float { position: fixed; z-index: 15; left: 60px; top: 90px; width: 360px; border-radius: 12px; overflow: hidden; background: #05070b; border: 1px solid rgba(255,255,255,.12); box-shadow: 0 12px 40px rgba(0,0,0,.6); }
  .px-float.behind { z-index: 0; }
  .px-float header { display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 12px; font: 600 11.5px var(--f-ui); color: var(--muted); background: rgba(255,255,255,.04); cursor: var(--cur-move), move; touch-action: none; }
  .px-float header span { flex: 1; } .px-float header button { border: 0; background: none; color: var(--muted); font-size: 14px; padding: 0 4px; }
  .px-float video { display: block; width: 100%; background: #000; }
  .px-float .px-rsz { position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: var(--cur-nwse), nwse-resize; touch-action: none; }
  .px-float.bare header { opacity: 0; transition: opacity .2s; position: absolute; left: 0; right: 0; top: 0; z-index: 1; } .px-float.bare:hover header { opacity: 1; }
  #pxBg { position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }
  #pxBg img, #pxBg video { position: absolute; left: 50%; top: 50%; min-width: 100%; min-height: 100%; object-fit: cover; }
  `;
  document.head.appendChild(css);

  /* ---------- помощники ---------- */
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const btn = (text, fn, cls = '') => { const b = el('button', 'px-btn ' + cls); b.innerHTML = text; b.onclick = fn; return b; };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmtT = s => { s = Math.max(0, s); const m = Math.floor(s / 60); return m + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
  const fmtDur = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? h + ' ч ' + m + ' мин' : m ? m + ' мин ' + (s % 60) + ' с' : s + ' с'; };
  const base = p => String(p).split(/[\\/]/).pop();
  const fileUrl = p => 'file:///' + String(p).replace(/\\/g, '/').split('/').map((s, i) => (i === 0 && /^[A-Za-z]:$/.test(s) ? s : encodeURIComponent(s))).join('/');
  const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const noteName = m => NAMES[m % 12] + (Math.floor(m / 12) - 1);
  const BLKN = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
  // сохранить файл: в приложении — диалог «Сохранить как», в браузере — скачивание
  async function saveFile(name, data, filters, where) {
    if (A) { const p = await A.save({ name, data: data instanceof Uint8Array ? data : new Uint8Array(data), filters, where }); if (p) flash('Сохранено: ' + base(p)); return p; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); return name;
  }
  // окно настроек открыто на этом разделе — перерисовать (не трогая ползунок под мышью)
  const isOpen = id => !$('sheet').classList.contains('closed') && sec === id;
  const refresh = id => { if (!isOpen(id)) return; const a = document.activeElement; if (a && (a.type === 'range' || a.classList.contains('px-input')) && $('sheet').contains(a)) return; renderSheet(); };
  Object.assign(X, { el, btn, esc, fmtT, fmtDur, base, fileUrl, noteName, saveFile, isOpen, refresh, BLKN });

  /* ---------- всплывающие сообщения (flash) убраны: они появлялись поверх картинки при каждом переключении ---------- */
  flash = function () {};

  /* ---------- окно разделов пошире (плеер, библиотека, игры…) ---------- */
  const rs0 = renderSheet;
  renderSheet = function () { const s = SECTIONS[sec]; $('sheet').classList.toggle('pmode', !!(s && s.panel)); return rs0.apply(this, arguments); };

  /* ---------- окно разделов (Settings, Player, Library…) двигается за заголовок — плавно и с прилипанием, как нотный стан ----------
     место запоминается; двойной щелчок по заголовку — снова под своей кнопкой */
  const sheet = $('sheet'), shHead = sheet.querySelector('.sheetw-header');
  const sheetApply = v => { sheet.style.left = v.L + 'px'; sheet.style.top = v.T + 'px'; };
  const sheetClamp = (L, T) => { const z = uiZ(); return { L: Math.max(6, Math.min(innerWidth / z - sheet.offsetWidth - 6, L)), T: Math.max(6, Math.min(innerHeight / z - 80, T)) }; };
  const pu0 = placeUnder;
  shHead.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button')) return;
    e.preventDefault(); toFront(sheet);
    const z = uiZ(), sx = e.clientX, sy = e.clientY, L0 = sheet.offsetLeft, T0 = sheet.offsetTop, W = sheet.offsetWidth, H = sheet.offsetHeight;
    glideFrom('sheet', { L: L0, T: T0 }); let last = null;
    shHead.setPointerCapture(e.pointerId); sheet.classList.add('drag', 'moved');
    const move = ev => {
      const L = L0 + (ev.clientX - sx) / z, T = T0 + (ev.clientY - sy) / z;
      const sn = snapRect({ left: L * z, top: T * z, right: (L + W) * z, bottom: (T + H) * z }, sheet);
      last = sheetClamp(L + sn.dx / z, T + sn.dy / z);
      glide('sheet', last, v => { sheetApply(v); sheetFit(); });
    };
    const up = () => {
      shHead.removeEventListener('pointermove', move); shHead.removeEventListener('pointerup', up); shHead.removeEventListener('pointercancel', up);
      sheet.classList.remove('drag'); if (last) { P.sheetPos = last; savePrefs(); }
    };
    shHead.addEventListener('pointermove', move); shHead.addEventListener('pointerup', up); shHead.addEventListener('pointercancel', up);
  });
  shHead.addEventListener('dblclick', e => {
    if (e.target.closest('button')) return;
    P.sheetPos = null; delete glides.sheet; savePrefs(); sheet.classList.remove('moved'); pu0(sheet, secBtn(sec)); sheetFit();
  });
  // окно открывают или меняется размер окна: перенесённое — на своём месте (внутри окна), иначе — под кнопкой раздела
  placeUnder = function (el, btn) {
    if (el === sheet && P.sheetPos) { sheetApply(sheetClamp(P.sheetPos.L, P.sheetPos.T)); sheet.classList.add('moved'); return; }
    if (el === sheet) sheet.classList.remove('moved');
    return pu0.apply(this, arguments);
  };

  /* ---------- кнопка Light на полосе педалей: нажатые ноты освещают клавиши своим светом ----------
     выкл — режим «Без заливки и света» (8); вкл — последний выбранный режим со светом (по умолчанию «Свет без заливки», 9) */
  const lb = document.createElement('button'); lb.className = 'pedal-pill'; lb.id = 'pLight';
  lb.innerHTML = '<span class="led-dot"></span><span>Light</span>';
  lb.title = '*Свет от нот* — нажатые клавиши освещают пианино своим цветом.|Вид подсветки — *Settings › Scene › Нажатая клавиша*';
  const vb = document.getElementById('pVel'); if (vb && vb.parentNode) vb.parentNode.insertBefore(lb, vb);
  // кнопка меняет только свет нот: заливка выбранного режима («Океан», «Лава»…) остаётся как была
  function lightSync() {
    const on = !!P.noteLight;
    piano.set({ noteLight: on });
    lb.classList.toggle('on', on);
  }
  lb.onclick = () => { P.noteLight = !P.noteLight; lightSync(); savePrefs(); };

  /* ---------- плавный переход окна (F11, «развернуть»): панели гаснут до снимка и проявляются на своих местах после ---------- */
  if (A && A.onMorph) A.onMorph(on => {
    const b = document.body;
    if (on) { b.classList.remove('unmorph'); b.classList.add('morphing'); }
    else { b.classList.add('unmorph'); b.classList.remove('morphing'); setTimeout(() => b.classList.remove('unmorph'), 320); }
  });

  /* ---------- громкость: плеер и игры ---------- */
  // короткие звуки игр: попадание и промах
  X.sfx = ok => {
    if (!P.gSfx || !sound.ctx || !P.sndSfx) return;
    const c = sound.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = ok ? 'sine' : 'triangle'; o.frequency.setValueAtTime(ok ? 880 : 196, t); if (ok) o.frequency.exponentialRampToValueAtTime(1320, t + .07);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.12 * volK(P.sndSfx), t + .005); g.gain.exponentialRampToValueAtTime(.0001, t + (ok ? .14 : .22));
    o.connect(g).connect(sound.master || c.destination); o.start(t); o.stop(t + .25);
  };

  /* ---------- цвет нот: от силы нажатия, сдвиг у чёрных клавиш, оттенок правой руки ---------- */
  const rgb2hsv = ([r, g, b]) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let h = 0; if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h * 60, mx ? d / mx : 0, mx]; };
  const hsv2rgb = ([h, s, v]) => { h = ((h % 360) + 360) % 360 / 60; const c = v * s, x = c * (1 - Math.abs(h % 2 - 1)), m = v - c; const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x]; return [r + m, g + m, b + m]; };
  const hex3 = h => { const n = parseInt(String(h).slice(1), 16) || 0; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  let ncVer = 1; const ncCache = new Map();
  const nc0 = piano._noteCol.bind(piano);
  piano._noteCol = function (m) {
    const c0 = nc0(m);
    if (!c0 || !(P.velColor || P.blackHue || P.blackSat || P.blackVal || P.rhHue)) return c0;
    const vel = this.velo[m] || 100, key = m * 128 + vel, hit = ncCache.get(key);
    if (hit && hit.v === ncVer && hit.b === c0) return hit.c;
    let c = c0;
    const blk = BLKN[m % 12], rh = P.rhHue && m >= 60 && (P.rhLive || (X.player && X.player.playing));
    if ((blk && (P.blackHue || P.blackSat || P.blackVal)) || rh) {
      const h = rgb2hsv(c);
      if (blk) { h[0] += P.blackHue; h[1] = Math.max(0, Math.min(1, h[1] * (1 + P.blackSat / 100))); h[2] = Math.max(0, Math.min(1, h[2] * (1 + P.blackVal / 100))); }
      if (rh) h[0] += P.rhHue;
      c = hsv2rgb(h);
    }
    if (P.velColor) {
      const lo = Math.min(P.velLo, P.velHi - 1), t = Math.max(0, Math.min(1, (vel - lo) / Math.max(1, P.velHi - lo))), k = P.velAt === 'loud' ? t : 1 - t, to = hex3(P.velColorTo);
      c = [c[0] + (to[0] - c[0]) * k, c[1] + (to[1] - c[1]) * k, c[2] + (to[2] - c[2]) * k];
    }
    if (ncCache.size > 20000) ncCache.clear();
    ncCache.set(key, { v: ncVer, b: c0, c }); return c;
  };

  /* ---------- погода ---------- */
  let weather = null;
  try { weather = new GlowWeather(piano, {}); } catch (e) { console.warn('Погода:', e); }
  X.weather = weather;

  /* ---------- свой фон (картинка или видео) ---------- */
  const bgBox = el('div'); bgBox.id = 'pxBg'; bgBox.style.display = 'none';
  (space && space.layer ? space.layer : backdrop.canvas).after(bgBox);
  let bgSrc = '';
  function applyBg() {
    const f = P.bgFile; bgBox.style.display = f ? '' : 'none'; if (!f) { if (bgSrc) { bgBox.innerHTML = ''; bgSrc = ''; } return; }
    const url = /^(blob:|data:|file:)/.test(f) ? f : fileUrl(f);
    if (bgSrc !== url) {
      bgSrc = url; bgBox.innerHTML = '';
      const m = P.bgKind === 'video' ? Object.assign(el('video'), { muted: true, loop: true, autoplay: true, playsInline: true }) : el('img');
      m.src = url; if (m.play) m.play().catch(() => {}); bgBox.appendChild(m);
    }
    const m = bgBox.firstChild; if (!m) return;
    bgBox.style.opacity = P.bgOpacity;
    m.style.transform = `translate(${-P.bgX * 100}%, ${-P.bgY * 100}%) scale(${P.bgScale})`;
    m.style.left = P.bgX * 100 + '%'; m.style.top = P.bgY * 100 + '%'; m.style.transformOrigin = `${P.bgX * 100}% ${P.bgY * 100}%`;
  }
  X.pickBg = async () => {
    if (A) {
      const [p] = await A.open({ title: 'Картинка или видео для фона', filters: [{ name: 'Картинки и видео', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'webm', 'mov'] }] });
      if (!p) return; P.bgFile = p; P.bgKind = /\.(mp4|webm|mov)$/i.test(p) ? 'video' : 'image';
    } else {
      const f = await pickLocal('image/*,video/*'); if (!f) return;
      P.bgFile = URL.createObjectURL(f); P.bgKind = f.type.startsWith('video') ? 'video' : 'image';
    }
    applyPrefs(); renderSheet();
  };
  const pickLocal = accept => new Promise(res => { const i = Object.assign(el('input'), { type: 'file', accept }); i.onchange = () => res(i.files[0] || null); i.click(); });
  X.pickLocal = pickLocal;

  /* ---------- применение настроек ---------- */
  const ap0 = applyPrefs;
  applyPrefs = function () {
    const r = ap0.apply(this, arguments);
    ncVer++;
    beams.set({ crisp: +P.beamCrisp || 0 });
    sparks.set({ sideSpread: P.fxSide }); beams.set({ fxSide: P.fxSide });
    lightSync();
    piano.set({ keyWhite: P.keyWhite && P.keyWhite.toLowerCase() !== '#fdfdfd' ? P.keyWhite : null, keyBlack: P.keyBlack && P.keyBlack.toLowerCase() !== '#1a1a1a' ? P.keyBlack : null });
    if (weather) weather.set({ layers: (P.weather && P.weather !== 'none' ? [P.weather] : []).concat(P.weatherExtra || []), density: P.weatherDensity, speed: P.weatherSpeed, size: P.weatherSize, wind: P.wind, windMouse: P.windMouse });
    applyBg();
    if (A) { A.win('top', !!P.winTop); A.win('opacity', P.winOpacity); }
    if (X.player) X.player.set({ look: P.plLook, fall: P.plFall, colors: P.plColors, left: P.plLeft, right: P.plRight, leftB: P.plLeftB, rightB: P.plRightB, glow: P.plGlow, fit: P.plFit, pause: P.plPause, repeat: P.plRepeat, intro: P.plIntro, speed: P.plSpeed, autoPedal: P.plPedal });
    if (X.player && X.player.playing) X.player.canvas.style.display = P.plFall ? '' : 'none';
    statsMode();
    return r;
  };

  /* ---------- Soft: своя сила приглушения ---------- */
  // (страница приглушает ноты при зажатой Soft в 0,6 раза; здесь — настраиваемо: велосити до фильтра страницы)
  const vf0 = piano.o.velocityFilter;
  piano.o.velocityFilter = (m, v, src) => {
    if (src === 'midi' && P.midiType && P.midiTypeBlock && typing()) return null;   // печатаешь с пианино — ноты не звучат
    const out = vf0 ? vf0(m, v, src) : v;
    if (out == null) return out;
    return document.getElementById('pSoft') && $('pSoft').classList.contains('on') ? Math.max(1, Math.round(out * (P.softMul / 100) / .6)) : out;
  };

  /* ---------- ноты игрока: статистика, MIDI-запись, практика, игры, монитор ---------- */
  const listenersOn = [], listenersOff = [];
  X.onUserNote = f => listenersOn.push(f); X.onUserOff = f => listenersOff.push(f);
  const on1 = piano.o.onNoteOn, off1 = piano.o.onNoteOff;
  piano.o.onNoteOn = (m, v, src) => { if (on1) on1(m, v, src); for (const f of listenersOn) try { f(m, v, src); } catch (e) { console.error(e); } };
  piano.o.onNoteOff = (m, src) => { if (off1) off1(m, src); for (const f of listenersOff) try { f(m, src); } catch (e) { console.error(e); } };

  /* ---------- статистика (сегодня / за всё время) ---------- */
  const SK = 'pianostellar.stats';
  const dayKey = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  let S = null; try { S = JSON.parse(localStorage.getItem(SK) || 'null'); } catch (e) {}
  if (!S || !S.days) S = { first: dayKey(), days: {}, keys: new Array(128).fill(0) };
  let statsDirty = false, lastAct = 0;
  const today = () => S.days[dayKey()] || (S.days[dayKey()] = { q: 0, m: 0, ms: 0, act: 0, pts: 0 });
  X.stats = { get: () => S, today, dayKey, addPts: n => { today().pts += n; statsDirty = true; }, reset: () => { S = { first: dayKey(), days: {}, keys: new Array(128).fill(0) }; statsDirty = true; saveStats(); } };
  X.onUserNote((m, v, src) => {
    const d = today(); if (src === 'midi') d.m++; else if (src === 'mouse') d.ms++; else d.q++;
    S.keys[m] = (S.keys[m] || 0) + 1; lastAct = performance.now(); statsDirty = true;
  });
  const saveStats = () => { if (!statsDirty) return; statsDirty = false; try { localStorage.setItem(SK, JSON.stringify(S)); } catch (e) {} };
  setInterval(() => { if (performance.now() - lastAct < 4000) { today().act++; statsDirty = true; } drawStatsBar(); }, 1000);
  setInterval(saveStats, 10000); addEventListener('beforeunload', saveStats);
  X.totals = () => { const t = { q: 0, m: 0, ms: 0, act: 0, pts: 0, days: 0 }; for (const k in S.days) { const d = S.days[k]; t.q += d.q; t.m += d.m; t.ms += d.ms; t.act += d.act; t.pts += d.pts || 0; if (d.q + d.m + d.ms > 0) t.days++; } return t; };

  // виджет на экране
  const sb = el('div'); sb.id = 'pxStats'; sb.className = 'ui'; document.body.appendChild(sb);
  function drawStatsBar() {
    if (sb.style.display === 'none') return;
    const d = today(), t = X.totals();
    sb.innerHTML = '<table><tr><th></th><th>Сегодня</th><th>Всего</th></tr>' +
      '<tr><td>QWERTY</td><td><b>' + (d.q + d.ms) + '</b></td><td><b>' + (t.q + t.ms) + '</b></td></tr>' +
      '<tr><td>MIDI</td><td><b>' + d.m + '</b></td><td><b>' + t.m + '</b></td></tr>' +
      '<tr><td>Игра</td><td><b>' + fmtDur(d.act) + '</b></td><td><b>' + fmtDur(t.act) + '</b></td></tr>' +
      (t.pts ? '<tr><td>Очки</td><td><b>' + (d.pts || 0) + '</b></td><td><b>' + t.pts + '</b></td></tr>' : '') + '</table>';
  }
  function placeStats() {
    const z = uiZ(), p = P.statsPos;
    if (p) { sb.style.left = Math.min(innerWidth / z - 60, p.x) + 'px'; sb.style.top = Math.min(innerHeight / z - 40, p.y) + 'px'; sb.style.right = sb.style.bottom = 'auto'; }
    else { sb.style.left = '20px'; sb.style.top = '70px'; }
    sb.style.zoom = z;
  }
  function statsMode() { uiMode(sb, P.uiStats || 'off'); if (P.uiStats !== 'off') { placeStats(); drawStatsBar(); } }
  // виджет статистики: плавно и с прилипанием (как нотный стан)
  sb.addEventListener('pointerdown', e => {
    if (e.button !== 0) return; e.preventDefault(); sb.setPointerCapture(e.pointerId); sb.classList.add('drag');
    const z = uiZ(), r = sb.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
    glideFrom('pxStats', { x: r.left / z, y: r.top / z });
    const mv = ev => {
      let L = Math.max(4, Math.min(innerWidth - r.width - 4, ev.clientX - ox)), T = Math.max(4, Math.min(innerHeight - r.height - 4, ev.clientY - oy));
      const sn = snapRect({ left: L, top: T, right: L + r.width, bottom: T + r.height }, sb); L += sn.dx; T += sn.dy;
      P.statsPos = { x: Math.round(L / z), y: Math.round(T / z) };
      glide('pxStats', Object.assign({}, P.statsPos), v => { sb.style.left = v.x + 'px'; sb.style.top = v.y + 'px'; });
    };
    const up = () => { sb.removeEventListener('pointermove', mv); sb.removeEventListener('pointerup', up); sb.classList.remove('drag'); savePrefs(); };
    sb.addEventListener('pointermove', mv); sb.addEventListener('pointerup', up);
  });
  sb.addEventListener('dblclick', () => { P.statsPos = null; delete glides.pxStats; placeStats(); savePrefs(); });
  addEventListener('resize', () => { if (P.uiStats !== 'off') placeStats(); });

  /* ---------- MIDI-запись в фоне (как черновик): после минуты тишины пауза не копится ---------- */
  const R = X.rec = { notes: [], open: new Map(), pedal: [], base: 0, last: 0 };
  const rNow = () => { const t = performance.now() / 1000; if (!R.notes.length && !R.open.size) { R.base = t; R.last = t; } if (t - R.last > 60) R.base += t - R.last - 2; R.last = t; return t - R.base; };
  X.onUserNote((m, v) => { if (!P.recMidiAlways) return; R.open.set(m, { m, v, t: rNow() }); });
  X.onUserOff(m => { const n = R.open.get(m); if (!n) return; R.open.delete(m); n.d = Math.max(.02, rNow() - n.t); R.notes.push(n); });
  const sp0 = sound.setPedal.bind(sound);
  sound.setPedal = (on, when) => { if (P.recMidiAlways && (R.notes.length || R.open.size) && !(X.player && X.player.playing)) R.pedal.push({ t: rNow(), on: !!on }); return sp0(on, when); };
  X.recDuration = () => R.notes.reduce((mx, n) => Math.max(mx, n.t + n.d), 0);
  X.saveRecording = async () => {
    if (!R.notes.length) { flash('MIDI-запись пуста — сыграй что-нибудь'); return; }
    const data = GlowMidi.write({ notes: R.notes, pedal: R.pedal, bpm: 120, name: 'PianoStellar' });
    await saveFile('PianoStellar ' + new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-') + '.mid', data, [{ name: 'MIDI', extensions: ['mid'] }]);
  };
  X.clearRecording = () => { R.notes = []; R.open.clear(); R.pedal = []; };

  /* ---------- снимок экрана ---------- */
  X.takeShot = async () => {
    if (A) { const p = await A.shot(P.shotFile); flash(p ? 'Снимок сохранён и скопирован' : 'Снимок скопирован в буфер обмена'); }
    else flash('Снимок экрана работает в приложении');
  };

  /* ---------- круглая всплывашка: громкость и транспонирование ---------- */
  const pop = el('div', '', '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="5"/><circle id="pxPopArc" cx="50" cy="50" r="46" fill="none" stroke="var(--acc)" stroke-width="5" stroke-linecap="round" stroke-dasharray="289" stroke-dashoffset="289"/></svg><div><b id="pxPopV"></b><small id="pxPopL"></small></div>');
  pop.id = 'pxPop'; document.body.appendChild(pop);
  let popT;
  X.popup = (label, text, frac) => {
    if (P.popSize < .2) { flash(label + ': ' + text); return; }
    pop.style.transform = 'scale(' + P.popSize + ')';
    $('pxPopV').textContent = text; $('pxPopL').textContent = label; $('pxPopArc').setAttribute('stroke-dashoffset', 289 * (1 - Math.max(0, Math.min(1, frac))));
    pop.classList.add('on'); clearTimeout(popT); popT = setTimeout(() => pop.classList.remove('on'), 900);
  };
  const vol = d => { P.sndMaster = Math.max(0, Math.min(200, Math.round((P.sndMaster + d) / 5) * 5)); applyPrefs(); savePrefs(); X.popup('Громкость', P.sndMaster + '%', P.sndMaster / 200); };
  for (const a of ACTIONS) if (a.grp === 'Транспонирование') { const r0 = a.run; a.run = () => { const was = trans; r0(); X.popup('Транспонирование', (trans > 0 ? '+' : '') + trans, (trans + 12) / 24); if (trans !== was) transHist.push(was); }; }
  const transHist = [];

  /* ---------- высота (pitch bend) и вибрато ---------- */
  const bend = X.bend = { v: 0, target: 0, raf: 0, mod: 0 };
  const bendStep = () => {
    bend.raf = 0; const sp = Math.max(1, P.bendSpeed) / 1000, d = bend.target - bend.v;
    bend.v = Math.abs(d) < .01 ? bend.target : bend.v + Math.sign(d) * Math.min(Math.abs(d), (1 / 60) / sp);
    if (sound.setBend) sound.setBend(bend.v * P.bendRange);
    if (bend.v !== bend.target) bend.raf = requestAnimationFrame(bendStep);
    const s = document.getElementById('pxBendIn'); if (s && document.activeElement !== s) s.value = bend.v;
  };
  X.setBend = (v, instant) => { bend.target = Math.max(-1, Math.min(1, v)); if (instant) { bend.v = bend.target; if (sound.setBend) sound.setBend(bend.v * P.bendRange); } else if (!bend.raf) bend.raf = requestAnimationFrame(bendStep); };
  X.setMod = v => { bend.mod = Math.max(0, Math.min(1, v)); if (sound.setMod) sound.setMod(bend.mod); };

  /* ---------- новые горячие клавиши ---------- */
  ACTIONS.push(
    { id: 'volUp', name: 'Громче', def: 'Insert', run: () => vol(5), grp: 'Звук' },
    { id: 'volDn', name: 'Тише', def: 'Delete', run: () => vol(-5), grp: 'Звук' },
    { id: 'bendUp', name: 'Высота вверх (держать)', def: '', run: () => X.setBend(1), up: () => X.setBend(0), grp: 'Звук' },
    { id: 'bendDn', name: 'Высота вниз (держать)', def: '', run: () => X.setBend(-1), up: () => X.setBend(0), grp: 'Звук' },
    { id: 'modHold', name: 'Вибрато (держать)', def: '', run: () => X.setMod(1), up: () => X.setMod(0), grp: 'Звук' },
    { id: 'transUndo', name: 'Отменить транспонирование', def: '', run: () => { if (transHist.length) { setTrans(transHist.pop()); X.popup('Транспонирование', (trans > 0 ? '+' : '') + trans, (trans + 12) / 24); } }, grp: 'Транспонирование' },
    { id: 'saveMidi', name: 'Сохранить MIDI-запись', def: 'Alt+KeyQ', run: () => X.saveRecording(), grp: 'Запись и экран' },
    { id: 'shot', name: 'Снимок экрана', def: 'Alt+KeyE', run: () => X.takeShot(), grp: 'Запись и экран' },
    { id: 'plPlay', name: 'Плеер: пуск / пауза', def: '', run: () => X.playerToggle && X.playerToggle(), grp: 'Плеер' },
    { id: 'plStart', name: 'Плеер: к началу', def: '', run: () => X.player && X.player.seek(-X.player.o.intro), grp: 'Плеер' },
    { id: 'plSkip', name: 'Практика: пропустить аккорд', def: '', run: () => X.player && X.player.skip && X.player.skip(), grp: 'Плеер' },
    { id: 'plLoopA', name: 'Плеер: начало петли', def: '', run: () => X.loopMark && X.loopMark('a'), grp: 'Плеер' },
    { id: 'plLoopB', name: 'Плеер: конец петли', def: '', run: () => X.loopMark && X.loopMark('b'), grp: 'Плеер' }
  );
  // отпускание «держать»-клавиш
  addEventListener('keyup', e => { for (const a of ACTIONS) { const k = a.up && bound(a); if (k && k.split('+').pop() === e.code) a.up(); } }, true);

  /* ---------- MIDI: сырой поток (монитор), подсветка клавиш на пианино (выход), печать текста с пианино ---------- */
  const mon = X.mon = { log: [], paused: false, max: 300, t0: performance.now() };
  X.monPush = (src, type, data) => { if (mon.paused) return; mon.log.push(Object.assign({ t: (performance.now() - mon.t0) / 1000, src, type }, data)); if (mon.log.length > mon.max) mon.log.splice(0, mon.log.length - mon.max); if (X.onMon) X.onMon(); };
  X.onUserNote((m, v, src) => { if (src !== 'midi') X.monPush(src, 'note on', { m, v }); });
  X.onUserOff((m, src) => { if (src !== 'midi') X.monPush(src, 'note off', { m }); });
  let midi = null;
  const hookIns = () => {
    if (!midi) return;
    for (const inp of midi.inputs.values()) {
      if (!inp.__plus) { inp.__plus = 1; inp.__held = new Set(); inp.addEventListener('midimessage', e => onRaw(e, inp)); }
      if (inp.state !== 'connected' && inp.__held.size) releaseMidi(inp);   // клавиатуру выдернули с зажатыми нотами — отпускаем их
    }
  };
  // отпустить ноты, зажатые на этом входе: через обработчик пианино, как обычное note off (лучи, звук, аккорд — всё как при отпускании)
  function releaseMidi(inp) {
    for (const k of [...inp.__held]) { try { inp.onmidimessage && inp.onmidimessage({ data: new Uint8Array([0x80 | (k >> 8), k & 127, 0]) }); } catch (e) {} }
    inp.__held.clear();
  }
  if (navigator.requestMIDIAccess) navigator.requestMIDIAccess().then(a => { midi = a; hookIns(); a.addEventListener('statechange', hookIns); }).catch(() => {});
  X.midiOuts = () => midi ? [...midi.outputs.values()].filter(o => o.state === 'connected') : [];
  X.midiIns = () => midi ? [...midi.inputs.values()].filter(o => o.state === 'connected') : [];
  function onRaw(e, inp) {
    const d = e.data, st = d[0] & 0xF0, ch = (d[0] & 15) + 1, hexs = [...d].map(b => b.toString(16).padStart(2, '0')).join(' ');
    const type = st === 0x90 && d[2] ? 'note on' : st === 0x80 || st === 0x90 ? 'note off' : st === 0xB0 ? 'CC ' + d[1] : st === 0xE0 ? 'pitch bend' : st === 0xC0 ? 'program' : st === 0xD0 ? 'aftertouch' : d[0] >= 0xF0 ? 'system' : 'other';
    if (d[0] !== 0xFE && d[0] !== 0xF8) X.monPush('midi', type, { m: st === 0x90 || st === 0x80 ? d[1] : undefined, v: st === 0x90 ? d[2] : st === 0xB0 ? d[2] : undefined, ch, raw: hexs, port: inp.name });
    if (st === 0x90 && d[2]) inp.__held.add((d[0] & 15) << 8 | d[1]); else if (st === 0x80 || st === 0x90) inp.__held.delete((d[0] & 15) << 8 | d[1]);
    // контроллеры: громкость (7) и экспрессия (11) — на ноты с MIDI; 120 «тишина», 123 «все ноты выкл», 121 «сброс контроллеров»
    if (st === 0xB0 && P.midiOn) {
      const cc = d[1];
      if (cc === 7 || cc === 11) sound.setMidiCC(cc, d[2]);
      else if (cc === 123 || cc === 124 || cc === 125 || cc === 126 || cc === 127) releaseMidi(inp);
      else if (cc === 120) { releaseMidi(inp); sound.allSoundOff(); }
      else if (cc === 121) { sound.setMidiCC(11, 127); X.setBend(0, true); X.setMod(0); if (P.midiPedal) { setPed(false); setSoft(false); } }
    }
    // колесо высоты и модуляции с клавиатуры
    if (st === 0xE0) X.setBend(((d[2] << 7 | d[1]) - 8192) / 8192, true);
    if (st === 0xB0 && d[1] === 1) X.setMod(d[2] / 127);
    // печать текста с пианино: нота → буква листа (как в Sheet Pad)
    if (P.midiType && st === 0x90 && d[2] && typing()) {
      const c = SP_M2C[d[1]]; const t = document.activeElement;
      if (c && t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.type === 'text') || t.type === 'search')) {
        const a = t.selectionStart, b = t.selectionEnd; t.setRangeText(c, a, b, 'end'); t.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  }
  // подсветка клавиш: ноты плеера и подсказки практики уходят на MIDI-выход (клавиатуры с подсветкой)
  X.midiOut = (on, m, v) => { if (!P.midiLight) return; for (const o of X.midiOuts()) try { o.send(on ? [0x90, m, v || 64] : [0x80, m, 0]); } catch (e) {} };

  /* ---------- настройки: доделанные и новые карточки ---------- */
  const card = (tabId, title) => { const c = CATS0.find(x => x.id === tabId); return c && c.cards && Array.isArray(c.cards) ? c.cards.find(cd => cd[0] === title) : null; };
  const extend = (tabId, title, add, unsoon) => { const cd = card(tabId, title); if (!cd) return; const f0 = cd[1]; cd[1] = all(f0, add); if (unsoon) cd.length = 2; };
  const addCard = (tabId, cd, after) => { const c = CATS0.find(x => x.id === tabId); if (!c || !Array.isArray(c.cards)) return; const i = after ? c.cards.findIndex(x => x[0] === after) : -1; if (i >= 0) c.cards.splice(i + 1, 0, cd); else c.cards.push(cd); };
  const pctV = v => v + '%';

  // Система: окно
  const SIZES = [['Развернуть', [0, 0]], ['1920×1080', [1920, 1080]], ['1600×900', [1600, 900]], ['1366×768', [1366, 768]], ['1280×720', [1280, 720]],
    ['9:16 макс.', [1080, 1920]], ['720×1280', [720, 1280]], ['540×960', [540, 960]]];
  extend('system', 'Окно', all(
    A ? box => pills(box, 'Размер окна (вертикальные — для TikTok и Shorts)', SIZES, () => false, v => A.win('size', v)) : note('Размер окна, «поверх всех» и прозрачность — в приложении'),
    ...(A ? [pChk('Поверх всех окон', 'winTop'), pRange('Прозрачность окна', 'winOpacity', .2, 1, .05, pct, 'Для записи в OBS: окно становится полупрозрачным')] : [])));
  // Звук: громкость плеера и игр, Soft
  addCard('sound', ['MIDI и педаль', all(
    pP('Живость для MIDI-клавиатуры', 'midiFeel', [['Как сыграно', 0], ['Чуть-чуть', .35], ['Как у клавиатуры компьютера', 1]]),
    note('Разброс силы, раскатка аккорда и баланс голосов нужны клавиатуре компьютера. С MIDI-клавиатурой и MIDI-файлами звук идёт как сыграно; файлы, где у всех нот одна сила, оживляются сами'),
    pChk('Полупедаль', 'halfPedal', 'Плавная педаль (CC64 0–127) и педаль в MIDI-файлах: наполовину нажатая — звук гаснет медленнее, но не держится полностью, как у рояля'),
    pRange('Резонанс струн с педалью', 'sndResonance', 0, 100, 1, v => v ? v + '%' : 'выкл', 'Педаль поднимает все демпферы — сыгранные ноты будят созвучные струны, звук становится объёмнее'),
    pChk('Верхние струны звенят после отпускания', 'sndUndamped', 'У рояля на самых высоких нотах (от фа-диеза 3-й октавы) нет демпферов'),
    pChk('Громкость и экспрессия с MIDI-клавиатуры (CC7, CC11)', 'midiCCVol', 'Фейдер громкости и педаль экспрессии клавиатуры меняют громкость её нот'),
    note('Плеер ставит ноты MIDI-файла на точное время по часам звука — ритм ровный, даже когда тяжёлый фон нагружает компьютер. Громкость дорожек (CC7/CC11) и глубина педали берутся из файла; ограничитель на выходе не даёт плотным местам трещать'))], 'Живость звука');
  extend('midi', 'Педали', all(pChk('Полупедаль (плавная педаль)', 'halfPedal', 'Глубина педали идёт в звук: наполовину нажатая — ноты гаснут медленнее'),
    note('Педали «все ноты выкл» (CC123) и «тишина» (CC120) отпускают зависшие ноты; при отключении клавиатуры её зажатые ноты отпускаются сами')));
  extend('sound', 'Громкость', all(pRange('Плеер и лупер', 'sndPlayback', 0, 100, 1, pctV), pRange('Звуки игр', 'sndSfx', 0, 200, 1, pctV), pRange('Soft приглушает до', 'softMul', 10, 100, 1, pctV, 'Сила нот, пока зажата левая педаль (Soft)')));
  // Цвет
  extend('color', 'Цвет от силы нажатия', all(pRange('Переход: от силы', 'velLo', 1, 126, 1), pRange('до силы', 'velHi', 2, 127, 1),
    pP('Цель — на', 'velAt', [['Тихих нотах', 'soft'], ['Громких нотах', 'loud']])), true);
  extend('color', 'Чёрные клавиши', note('Сдвиг цвета всего, что рождается от чёрных клавиш: лучи, свет, искры'), true);
  extend('color', 'Цвет клавиш', note('Белые и чёрные клавиши перекрашиваются, фаски, тени и свет остаются'), true);
  addCard('color', ['Правая рука', all(pRange('Сдвиг оттенка', 'rhHue', -180, 180, 1, deg, 'Ноты от «до» первой октавы и выше (в плеере — по дорожкам) другого оттенка'),
    pChk('И в живой игре', 'rhLive'))], 'Чёрные клавиши');
  // Лучи: чёткость
  extend('beams', 'Стиль луча', all(pP('Чёткость', 'beamCrisp', [['Мягко', 0], ['Чётко', .6], ['Максимально чётко', 1]]),
    note('Чётко — резкий край в пиксель, тонкий ровный контур, без дымки внутри и ореола вокруг')));
  // Частицы: разлёт в стороны
  addCard('effects', ['Направление', all(pRange('Разлёт в стороны', 'fxSide', 0, 1, .05, v => v ? pct(v) : 'строго вверх',
      'Меньше — искры, пыль, блёстки, завитки и украшения лучей поднимаются вверх вдоль луча; больше — разлетаются веером'),
    note('Завитки вьются вокруг своего луча и поднимаются вместе с ним'))], 'Баланс');
  // Тема: погода, свой фон
  extend('theme', 'Погода', all(
    box => pills(box, 'Ещё слои (вместе с основным)', [['Дождь', 'rain'], ['Снег', 'snow'], ['Листья', 'leaves'], ['Сакура', 'sakura'], ['Молнии', 'lightning']],
      v => (P.weatherExtra || []).includes(v), v => { const s = new Set(P.weatherExtra || []); s.has(v) ? s.delete(v) : s.add(v); P.weatherExtra = [...s]; applyPrefs(); }),
    pRange('Скорость', 'weatherSpeed', .1, 2, .05, x => Math.round(x * 100) + '%'), pRange('Размер', 'weatherSize', .25, 3, .05, x => Math.round(x * 100) + '%'),
    pChk('Ветер — за мышью', 'windMouse', 'Двигай мышь влево-вправо — туда и дует, посередине штиль'),
    note('Капли разбиваются о клавиши, снег и листья ложатся на них и тают')), true);
  addCard('theme', ['Свой фон', all(box => {
      const r = el('div', 'px-row'); r.append(btn(P.bgFile ? 'Заменить…' : 'Картинка или видео…', () => X.pickBg()));
      if (P.bgFile) r.append(btn('Убрать', () => { P.bgFile = ''; applyPrefs(); renderSheet(); }, 'warn'), el('span', 'px-dim', esc(base(P.bgFile))));
      box.appendChild(r);
    },
    pRange('Прозрачность', 'bgOpacity', 0, 1, .05, pct), pRange('Масштаб', 'bgScale', .1, 5, .05, pct), pRange('Положение X', 'bgX', 0, 1, .01, pct), pRange('Положение Y', 'bgY', 0, 1, .01, pct),
    note('Ложится поверх живого и космического фона, под лучами и клавишами'))], 'Фон');
  // MIDI: выход и печать
  extend('midi', 'Выход и печать', all(pChk('Не звучать, пока печатаешь', 'midiTypeBlock'),
    note('Подсветка: ноты плеера и подсказки практики уходят на MIDI-выход — у клавиатур с подсветкой загораются нужные клавиши. Печать: в любом поле ввода нота пишется буквой листа (как в Sheet Pad)'),
    box => { const o = X.midiOuts(); box.appendChild(el('div', 'px-dim', o.length ? 'Выходы: ' + o.map(x => esc(x.name)).join(', ') : 'MIDI-выходов нет')); }), true);
  addCard('midi', ['Колёса высоты и модуляции', all(pRange('Диапазон высоты, полутонов', 'bendRange', 1, 12, 1), pRange('Скорость клавиш высоты, мс', 'bendSpeed', 10, 600, 10),
    note('Колесо pitch bend и модуляция (CC1) с MIDI-клавиатуры работают сами; клавиши для них — в Hotkeys'))]);
  // UI: статистика на экране, всплывашки
  addCard('ui', ['Статистика на экране', all(pP('', 'uiStats', [['Вкл', 'on'], ['Выкл', 'off'], ['При движении мыши', 'mouse']]),
    note('Сегодня и за всё время: ноты с клавиатуры и MIDI, время игры. Тяни мышью; двойной щелчок — на место'))]);
  addCard('ui', ['Круглые всплывашки', pRange('Размер (громкость, транспонирование)', 'popSize', 0, 1.4, .05, v => v < .2 ? 'выкл' : pct(v))]);
  // Запись: настройки
  extend('record', 'Запись видео', all(pChk('С интерфейсом', 'recUI', 'Не прятать панели во время записи')));
  addCard('record', ['MIDI и снимки', all(pChk('MIDI-запись в фоне', 'recMidiAlways', 'Всё сыгранное пишется само; сохранить — Alt+Q или в разделе Record (F8)'),
    pChk('Снимки ещё и в файл', 'shotFile', 'Кроме буфера обмена — в «Изображения\\PianoStellar»'))]);
  // Горячие клавиши: новые группы
  { const c = CATS0.find(x => x.id === 'shortcuts'), i = c.cards.findIndex(x => x[0] === 'Разделы');
    const groups = ['Звук', 'Плеер', 'Космический фон'].map(g => [g, all(...ACTIONS.filter(a => a.grp === g).map(keyRow))]);
    c.cards.splice(i < 0 ? c.cards.length : i, 0, ...groups); }

  // запись видео с интерфейсом: после старта вернуть панели
  const tr0 = toggleRec;
  toggleRec = async function () { const r = await tr0.apply(this, arguments); if (rec.on && P.recUI) setClean(false); return r; };

  // Пресеты управляют параметрами основного голоса в sound.js.
const VOICE_PRESETS = {
  concert:   { label: 'Концертный рояль', hammer: 50, release: 45, unison: 35, cents: 6 },
  warm:      { label: 'Тёплый домашний', hammer: 30, release: 35, unison: 25, cents: 4 },
  bright:    { label: 'Яркий концертный', hammer: 65, release: 50, unison: 40, cents: 7 },
  soft:      { label: 'Мягкий / филинуар', hammer: 20, release: 25, unison: 15, cents: 3 },
  studio:    { label: 'Студийный сухой', hammer: 40, release: 30, unison: 20, cents: 5 },
  vintage:   { label: 'Старинный рояль', hammer: 55, release: 55, unison: 45, cents: 9 }
};

X.VOICE_PRESETS = VOICE_PRESETS;
X.applyVoicePreset = applyVoicePreset;

function applyVoicePreset(name) {
  const pr = VOICE_PRESETS[name]; if (!pr) return;
  P.sndVoiceOn = true; P.sndHammerNoise = pr.hammer; P.sndDamperNoise = pr.release; P.sndUnison = pr.unison; P.sndUnisonCents = pr.cents;
  applyPrefs(); renderSheet();
}

  applyPrefs();
})();

/* ═════════════════════════════ Разделы верхней панели (glow-plus-panels) ═════════════════════════════ */
/* glow-plus-panels.js — разделы верхней панели PianoStellar, которые раньше были пустыми:
   Library (F1) — своя папка с MIDI и нотами, недавние, избранное; Mode (F2) — тренажёры; Multiplayer (F3) — пока без сервера;
   Player (F4) — проигрывание MIDI, падающие ноты, практика; Record (F8) — MIDI в фоне, звук, видео, снимки;
   Инструменты (F9) — квинтовый круг, MIDI-монитор, лупер, высота и вибрато, веб-камера, видео; Profile (F10) — статистика.
   Подключается после glow-plus.js и берёт из него общие помощники (window.__plus). */
(() => {
  'use strict';
  const X = window.__plus; if (!X) return;
  const { A, el, btn, esc, fmtT, fmtDur, base, fileUrl, noteName, saveFile, isOpen, refresh, BLKN } = X;
  const NEW = { loopBars: 4, loopQ: 0, camMirror: true, camBehind: false, vidLoop: true };
  for (const k in NEW) { PDEF[k] = NEW[k]; if (!(k in P)) P[k] = NEW[k]; }
  const sec4 = (title, ...fills) => { const s = el('div', 'sec'); s.innerHTML = '<h4>' + title + '</h4>'; fills.forEach(f => f && f(s)); return s; };
  const openPanel = id => { if (isOpen(id)) renderSheet(); else openSec(id); };
  const row = (...kids) => { const r = el('div', 'px-row'); kids.forEach(k => k && r.append(k)); return r; };
  const chip = (label, val, cls = '', id) => { const c = el('span', 'px-chip ' + cls, esc(label) + ' <b' + (id ? ' id="' + id + '"' : '') + '>' + esc(val) + '</b>'); return c; };
  const bestKey = id => 'pianostellar.best.' + id;
  const getBest = id => +(localStorage.getItem(bestKey(id)) || 0);
  const setBest = (id, v) => { try { localStorage.setItem(bestKey(id), String(v)); } catch (e) {} };

  /* ======================= ПЛЕЕР ======================= */
  const player = X.player = new GlowPlayer(piano, {
    before: beams.canvas,
    // картинка (клавиши, лучи, педаль на экране) — через пианино, без звука; звук плеер ставит сам, по часам звука (audio):
    // ноты звучат ровно в ритм, даже когда кадры тяжёлые. Высота — исходная (если нота сдвинута в видимые клавиши), громкость —
    // плеер × громкость канала из файла; «живость» — только файлам, где у всех нот одна сила; педаль — с глубиной (полупедаль)
    on: (m, v) => { sound.quiet = true; try { piano.noteOn(m, v); } finally { sound.quiet = false; } X.midiOut(true, m, v); },
    off: m => { sound.quiet = true; try { piano.noteOff(m); } finally { sound.quiet = false; } X.midiOut(false, m); },
    pedal: on => { sound.quiet = true; try { setPed(on); } finally { sound.quiet = false; } },
    audio: {
      now: () => sound.clock(),
      on: (n, when) => {
        const vv = soft ? Math.max(1, Math.round(n.v * .6)) : n.v;
        const gNorm = P.sndMidiNorm ? Math.min(1, 100 / Math.max(1, (n.g ?? 100) / 127 * 100)) : 1;
        sound.noteOn(n.m, vv, { when, gain: volK(P.sndPlayback) * gNorm * (n.g ?? 1), pitch: n.om, src: 'playback', feel: player.flat ? 1 : 0, tag: 'player' });
      },
      off: (m, when) => sound.noteOff(m, { when, tag: 'player' }),
      pedal: (e, when) => sound.setPedal(P.halfPedal !== false && e.v != null ? e.v / 127 : e.on ? 1 : 0, when),
      flush: () => { sound.flush('player'); },
    },
    onState: () => plLive(),
    onEnd: () => refresh('color')
  });
  applyPrefs();                                                         // настройки плеера из P
  X.onUserNote(m => player.input(m));
  X.playerToggle = () => { if (!player.loaded) return; player.playing ? player.pause() : player.play(); refresh('color'); };
  X.loopMark = w => { if (!player.loaded) return; const L = player.loop || { a: 0, b: player.duration }; L[w] = player.t; player.setLoop(Math.min(L.a, L.b), Math.max(L.a, L.b)); flash('Петля: ' + fmtT(player.loop ? player.loop.a : 0) + ' – ' + fmtT(player.loop ? player.loop.b : 0)); refresh('color'); };
  // подсказки практики — на MIDI-выход (подсветка клавиш)
  let lit = new Set();
  setInterval(() => {
    const want = new Set(P.midiLight && player.playing && player.mode === 'practice' ? player.expected : []);
    for (const m of lit) if (!want.has(m)) X.midiOut(false, m);
    for (const m of want) if (!lit.has(m)) X.midiOut(true, m, 40);
    lit = want;
  }, 60);

  function loadSong(bytes, name, mode) {
    const buf = bytes.buffer ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes;
    let song; try { song = GlowMidi.parse(buf); } catch (e) { flash('Не открылся: ' + e.message); return false; }
    if (!song.notes.length) { flash('В файле нет нот'); return false; }
    player.load(song, name); player.stats.best = getBest('song:' + name);
    if (mode) player.play(mode);
    openPanel('color'); return true;
  }
  const addRecent = (p, name) => { P.libRecent = [{ p, n: name || base(p), t: Date.now() }].concat((P.libRecent || []).filter(r => r.p !== p)).slice(0, 12); savePrefs(); };
  function toSheetPad(text) { npText.value = text; npText.dispatchEvent(new Event('input', { bubbles: true })); toggleNotepad(true); }
  async function openPath(p, mode) {
    try {
      const bytes = await A.read(p);
      if (/\.txt$/i.test(p)) { toSheetPad(new TextDecoder().decode(bytes)); addRecent(p); return; }
      if (loadSong(bytes, base(p).replace(/\.(mid|midi|kar)$/i, ''), mode)) addRecent(p);
    } catch (e) { flash('Не открылся: ' + (e.message || e)); }
  }
  async function openDialog(mode) {
    if (A) { const [p] = await A.open({ title: 'MIDI-файл или ноты буквами', filters: [{ name: 'MIDI и ноты', extensions: ['mid', 'midi', 'kar', 'txt'] }] }); if (p) openPath(p, mode); return; }
    const f = await X.pickLocal('.mid,.midi,.kar,.txt'); if (!f) return;
    if (/\.txt$/i.test(f.name)) toSheetPad(await f.text()); else loadSong(new Uint8Array(await f.arrayBuffer()), f.name.replace(/\.(mid|midi|kar)$/i, ''), mode);
  }
  X.openPath = openPath; X.openDialog = openDialog; X.loadSong = loadSong;
  // перетащить файл в окно: MIDI — в плеер, .txt — в Sheet Pad
  addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  addEventListener('drop', async e => {
    const f = e.dataTransfer && e.dataTransfer.files[0]; if (!f) return; e.preventDefault();
    if (/\.(mid|midi|kar)$/i.test(f.name)) loadSong(new Uint8Array(await f.arrayBuffer()), f.name.replace(/\.(mid|midi|kar)$/i, ''));
    else if (/\.txt$/i.test(f.name)) toSheetPad(await f.text());
  });

  // MIDI → ноты буквами (Sheet Pad): подбирается сдвиг, при котором меньше нот выпадает за клавиши и меньше Shift
  function midiToSheet(notes) {
    let best = 0, cost = Infinity;
    for (let k = -12; k <= 12; k++) {
      let c = Math.abs(k) * .01;
      for (const n of notes) { const m = n.m + k; c += m < 36 || m > 96 ? 3 : BLKN[m % 12] ? 1 : 0; }
      if (c < cost) { cost = c; best = k; }
    }
    const fold = m => { while (m < 36) m += 12; while (m > 96) m -= 12; return m; };
    const G = []; for (const n of notes) { const g = G[G.length - 1]; if (g && n.t - g.t < .035) g.ms.push(n.m); else G.push({ t: n.t, ms: [n.m] }); }
    let out = '', line = 0, prev = null;
    for (const g of G) {
      const ms = [...new Set(g.ms.map(m => fold(m + best)))].sort((a, b) => a - b), s = ms.length > 1 ? '[' + ms.map(m => SP_M2C[m]).join('') + ']' : SP_M2C[ms[0]];
      let sep = '';
      if (prev != null) { const gap = g.t - prev; sep = gap > 1.2 ? ' | ' : gap > .4 ? ' ' : ''; }
      if (sep && line > 60) { sep = '\n'; line = 0; }
      out += sep + s; line += sep.length + s.length; prev = g.t;
    }
    return { text: out, shift: best };
  }
  X.midiToSheet = midiToSheet;

  // живое обновление плеера (без перерисовки окна)
  let barDrag = false;
  function plLive() {
    if (!isOpen('color')) return;
    const t = $('pxPlTime'); if (t) t.textContent = fmtT(player.t) + ' / ' + fmtT(player.duration);
    const b = $('pxPlBar'); if (b && !barDrag) b.value = player.t;
    const pb = $('pxPlPlay'); if (pb) pb.textContent = player.playing ? '⏸' : '▶';
    const s = player.stats;
    const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
    set('pxScS', s.score); set('pxScK', s.streak); set('pxScB', s.best); set('pxScM', s.mistakes + s.misses); set('pxScA', Math.round(player.accuracy * 100) + '%');
    const w = $('pxPlWait'); if (w) w.textContent = player.mode === 'practice' ? (player.waiting ? 'Жду: ' + player.expected.map(noteName).join(' ') : player.playing ? 'Играй вместе с нотами' : 'Пауза') : '';
    if (s.best > getBest('song:' + player.name)) setBest('song:' + player.name, s.best);
  }
  setInterval(() => { if (player.playing) plLive(); }, 120);

  function playerPanel(q) {
    if (!player.loaded) {
      q.append(sec4('Плеер', box => {
        box.append(el('div', 'px-dim', 'Открой MIDI-файл — ноты зазвучат на пианино, полетят лучами, сверху будут падать ноты. В режиме «Практика» плеер ждёт, пока ты сыграешь нужные клавиши, и считает очки.'),
          row(btn('Открыть MIDI…', () => openDialog(), 'acc'), btn('Библиотека (F1)', () => openSec('bg'))),
          el('div', 'px-dim', 'Можно просто перетащить .mid в окно.'));
      }));
      const rec = (P.libRecent || []).filter(r => !/\.txt$/i.test(r.p)).slice(0, 6);
      if (rec.length && A) q.append(sec4('Недавние', box => { const L = el('div', 'px-list'); rec.forEach(r => L.append(fileRow(r.p, r.n, ''))); box.append(L); }));
      return;
    }
    const s = player.song, pr = player.mode === 'practice';
    q.append(sec4('Файл', box => {
      box.append(el('div', '', '<b style="font-size:14px">' + esc(player.name) + '</b>'),
        row(chip('длина', fmtT(player.duration)), chip('дорожек', s.tracks.length), chip('нот', s.notes.length), chip('темп', s.bpm), chip('размер', s.sig.join('/'))),
        row(btn('Другой файл…', () => openDialog()), btn('В Sheet Pad (буквы)', () => {
          const r = midiToSheet(player.notes.filter(n => player.trackMode[n.tr] !== 'off')); toSheetPad(r.text);
          flash('Ноты буквами в Sheet Pad' + (r.shift ? ' (сдвиг ' + (r.shift > 0 ? '+' : '') + r.shift + ')' : ''));
        }), btn('Закрыть', () => { player.stop(); player.song = null; renderSheet(); }, 'warn')));
    }));
    q.append(sec4('Управление', box => {
      box.append(row(btn('Просмотр', () => { player.play('play'); renderSheet(); }, !pr ? 'on' : ''), btn('Практика', () => { player.resetStats(); player.play('practice'); renderSheet(); }, pr ? 'on' : '')));
      const bar = Object.assign(el('input', 'px-bar'), { type: 'range', id: 'pxPlBar', min: -player.o.intro, max: player.duration, step: .01, value: player.t });
      bar.onpointerdown = () => { barDrag = true; }; bar.onpointerup = () => { barDrag = false; };
      bar.oninput = () => player.seek(+bar.value);
      const play = btn(player.playing ? '⏸' : '▶', () => { X.playerToggle(); }, 'big acc'); play.id = 'pxPlPlay';
      box.append(row(btn('⏮', () => player.seek(-player.o.intro), 'big'), play, btn('■', () => { player.stop(); renderSheet(); }, 'big'), bar, Object.assign(el('span', 'px-time'), { id: 'pxPlTime', textContent: fmtT(player.t) + ' / ' + fmtT(player.duration) })));
      pills(box, 'Скорость', [['0.25×', .25], ['0.5×', .5], ['0.75×', .75], ['1×', 1], ['1.25×', 1.25], ['1.5×', 1.5], ['2×', 2]], v => P.plSpeed === v, v => { P.plSpeed = v; applyPrefs(); savePrefs(); });
      pills(box, 'Повтор', [['По кругу', 'song'], ['Один раз', 'none']], v => P.plRepeat === v, v => { P.plRepeat = v; applyPrefs(); savePrefs(); });
      pRange('Вступление, с', 'plIntro', 0, 5, .1, v => (+v).toFixed(1))(box);
      pChk('Педаль из файла', 'plPedal')(box);
      const L = player.loop;
      box.append(row(el('span', 'px-dim', 'Петля'), btn('Начало — сейчас', () => X.loopMark('a')), btn('Конец — сейчас', () => X.loopMark('b')),
        L ? chip('', fmtT(L.a) + ' – ' + fmtT(L.b), 'acc') : null, L ? btn('Убрать', () => { player.setLoop(null); renderSheet(); }) : null));
    }));
    if (pr) q.append(sec4('Практика', box => {
      const sc = el('div', 'px-score'), st = player.stats;
      [['pxScS', 'очки', st.score], ['pxScK', 'серия', st.streak], ['pxScB', 'рекорд', st.best], ['pxScA', 'точность', Math.round(player.accuracy * 100) + '%'], ['pxScM', 'ошибки', st.mistakes + st.misses]]
        .forEach(([id, l, v]) => sc.append(el('div', '', '<b id="' + id + '">' + v + '</b><span>' + l + '</span>')));
      box.append(sc, Object.assign(el('div', 'px-dim'), { id: 'pxPlWait' }));
      pills(box, 'Ждать нажатия', [['Каждый аккорд', 'always'], ['Только первый', 'once'], ['Не ждать', 'never']], v => P.plPause === v, v => { P.plPause = v; applyPrefs(); savePrefs(); });
      box.append(row(btn('Пропустить аккорд', () => player.skip()), btn('Сначала', () => { player.resetStats(); player.seek(-player.o.intro); renderSheet(); })));
    }));
    q.append(sec4('Дорожки', box => {
      s.tracks.forEach((t, i) => {
        const r = el('div', 'px-item'), m = el('div', 'px-main', '<b>' + esc(t.name) + '</b><small>' + t.notes.length + ' нот' + (t.drums ? ' · ударные' : '') + '</small>');
        const hand = btn(t.hand === 'L' ? 'Левая' : 'Правая', () => { t.hand = t.hand === 'L' ? 'R' : 'L'; player._prep(); renderSheet(); });
        hand.style.color = t.hand === 'L' ? P.plLeft : P.plRight;
        const modes = pr ? [['Я', 'on'], ['Авто', 'auto'], ['Выкл', 'off']] : [['Вкл', 'on'], ['Выкл', 'off']];
        const cur = player.trackMode[i] === 'auto' && !pr ? 'on' : player.trackMode[i];
        r.append(m, hand, ...modes.map(([n, v]) => btn(n, () => { player.setTrack(i, v); renderSheet(); }, cur === v ? 'on' : '')));
        box.append(r);
      });
      if (pr) box.append(el('div', 'px-dim', '«Я» — эту дорожку играешь ты, «Авто» — играет программа, «Выкл» — заглушена.'));
    }));
    q.append(sec4('Падающие ноты', all(pChk('Показывать', 'plFall'), pRange('Видно вперёд, с', 'plLook', 1, 8, .1, v => (+v).toFixed(1)),
      pP('Цвет', 'plColors', [['По рукам', 'hand'], ['Как у нот', 'note']]), pColor('Левая рука', 'plLeft'), pColor('Правая рука', 'plRight'),
      pColor('Левая: чёрные клавиши', 'plLeftB'), pColor('Правая: чёрные клавиши', 'plRightB'), pRange('Свечение', 'plGlow', 0, 2, .05, pct),
      pChk('Вписать в клавиши', 'plFit', 'Ноты за краем клавиатуры сдвигаются на октаву внутрь'))));
  }

  /* ======================= БИБЛИОТЕКА ======================= */
  const lib = { files: null, busy: false, q: '', filter: 'all', limit: 150 };
  async function libScan() {
    if (!A || !P.libDir) return; lib.busy = true; refresh('bg');
    try { lib.files = await A.scan(P.libDir); } catch (e) { lib.files = []; flash('Папка не читается'); }
    lib.busy = false; refresh('bg');
  }
  async function libPick() { const [d] = await A.open({ dir: true, title: 'Папка с MIDI и нотами' }); if (!d) return; P.libDir = d; savePrefs(); lib.files = null; libScan(); }
  const fav = p => (P.libFav || []).includes(p);
  function fileRow(p, name, sub) {
    const r = el('div', 'px-item'), txt = /\.txt$/i.test(p);
    const star = el('button', 'px-star' + (fav(p) ? ' on' : ''), '★'); star.title = 'В избранное';
    star.onclick = () => { P.libFav = fav(p) ? P.libFav.filter(x => x !== p) : (P.libFav || []).concat(p); savePrefs(); star.classList.toggle('on', fav(p)); };
    r.append(star, el('div', 'px-main', '<b>' + esc(name.replace(/\.(mid|midi|kar|txt)$/i, '')) + '</b><small>' + esc(sub || (txt ? 'ноты буквами' : 'MIDI')) + '</small>'));
    if (txt) r.append(btn('Sheet Pad', () => openPath(p)));
    else r.append(btn('▶', () => openPath(p, 'play')), btn('Практика', () => openPath(p, 'practice')), btn('Буквы', async () => {
      try { const song = GlowMidi.parse((await A.read(p)).buffer); const res = midiToSheet(song.notes.filter(n => !(song.tracks[n.tr] || {}).drums)); toSheetPad(res.text); } catch (e) { flash('Не открылся: ' + e.message); }
    }));
    return r;
  }
  function libList(box) {
    let L = (lib.files || []).slice();
    const qq = lib.q.trim().toLowerCase();
    if (qq) L = L.filter(f => (f.name + ' ' + f.dir).toLowerCase().includes(qq));
    if (lib.filter === 'midi') L = L.filter(f => !/\.txt$/i.test(f.name)); else if (lib.filter === 'txt') L = L.filter(f => /\.txt$/i.test(f.name)); else if (lib.filter === 'fav') L = L.filter(f => fav(f.path));
    const rec = new Map((P.libRecent || []).map(r => [r.p, r.t]));
    L.sort(P.libSort === 'date' ? (a, b) => b.mtime - a.mtime : P.libSort === 'recent' ? (a, b) => (rec.get(b.path) || 0) - (rec.get(a.path) || 0) || a.name.localeCompare(b.name) : (a, b) => a.name.localeCompare(b.name, 'ru'));
    box.innerHTML = '';
    if (!L.length) { box.append(el('div', 'px-dim', lib.files && lib.files.length ? 'Ничего не найдено' : 'В папке нет MIDI и .txt')); return; }
    L.slice(0, lib.limit).forEach(f => box.append(fileRow(f.path, f.name, (f.dir ? f.dir + ' · ' : '') + (f.size > 1024 ? Math.round(f.size / 1024) + ' КБ' : f.size + ' Б') + (f.mtime ? ' · ' + new Date(f.mtime).toLocaleDateString() : ''))));
    if (L.length > lib.limit) box.append(btn('Показать ещё (' + (L.length - lib.limit) + ')', () => { lib.limit += 300; libList(box); }));
  }
  function libraryPanel(q) {
    if (!A) {
      q.append(sec4('Библиотека', box => box.append(el('div', 'px-dim', 'Папка с музыкой работает в приложении PianoStellar. Здесь можно открыть один файл.'), row(btn('Открыть файл…', () => openDialog(), 'acc')))));
      return;
    }
    if (P.libDir && !lib.files && !lib.busy) libScan();
    q.append(sec4('Папка с музыкой', box => {
      box.append(el('div', 'px-dim', P.libDir ? esc(P.libDir) : 'Выбери папку — покажу все MIDI (.mid) и ноты буквами (.txt) в ней и во вложенных папках (до 4 уровней).'),
        row(btn(P.libDir ? 'Другая папка…' : 'Выбрать папку…', libPick, P.libDir ? '' : 'acc'), P.libDir ? btn(lib.busy ? 'Сканирую…' : 'Обновить', libScan) : null, btn('Открыть файл…', () => openDialog()),
          lib.files ? chip('файлов', lib.files.length) : null));
    }));
    const rec = P.libRecent || [];
    if (rec.length) q.append(sec4('Недавние', box => { const L = el('div', 'px-list'); L.style.maxHeight = '170px'; rec.slice(0, 8).forEach(r => L.append(fileRow(r.p, r.n, new Date(r.t).toLocaleString()))); box.append(L); }));
    if (P.libDir) q.append(sec4('Файлы', box => {
      const inp = Object.assign(el('input', 'px-input'), { type: 'search', placeholder: 'Поиск по названию и папке…', value: lib.q });
      const list = el('div', 'px-list');
      inp.oninput = () => { lib.q = inp.value; lib.limit = 150; libList(list); };
      box.append(row(inp));
      pills(box, '', [['Все', 'all'], ['MIDI', 'midi'], ['Ноты буквами', 'txt'], ['★ Избранное', 'fav']], v => lib.filter === v, v => { lib.filter = v; lib.limit = 150; });
      pills(box, 'Сортировка', [['Имя', 'name'], ['Дата', 'date'], ['Недавние', 'recent']], v => P.libSort === v, v => { P.libSort = v; savePrefs(); });
      box.append(list); if (lib.busy && !lib.files) list.append(el('div', 'px-dim', 'Сканирую…')); else libList(list);
    }));
  }

  /* ======================= ЗАПИСЬ ======================= */
  const aud = { mr: null, chunks: [], t0: 0, dest: null, node: null };
  async function audioToggle() {
    if (aud.mr) { aud.mr.stop(); return; }
    if (!sound.ctx) { flash('Звук ещё не готов'); return; }
    const node = sound.outNode || sound.comp || sound.master, dest = sound.ctx.createMediaStreamDestination(); node.connect(dest);
    const mt = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    const mr = new MediaRecorder(dest.stream, { mimeType: mt, audioBitsPerSecond: 256000 });
    Object.assign(aud, { mr, chunks: [], t0: Date.now(), dest, node });
    mr.ondataavailable = e => e.data.size && aud.chunks.push(e.data);
    mr.onstop = async () => {
      try { node.disconnect(dest); } catch (e) {}
      const blob = new Blob(aud.chunks, { type: 'audio/webm' }); aud.mr = null; refresh('sparks');
      await saveFile('PianoStellar ' + new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-') + '.webm', new Uint8Array(await blob.arrayBuffer()), [{ name: 'Звук', extensions: ['webm'] }], 'music');
    };
    mr.start(500); refresh('sparks');
  }
  function recLive() {
    const e = $('pxRecInfo'); if (e) { const R = X.rec, n = R.notes.length + R.open.size; e.textContent = n ? n + ' нот · ' + fmtT(X.recDuration()) : P.recMidiAlways ? 'Пока пусто — играй, запись идёт сама' : 'Запись выключена'; }
    const a = $('pxAudT'); if (a && aud.mr) a.textContent = fmtT((Date.now() - aud.t0) / 1000);
    const v = $('pxVidT'); if (v && rec.on) v.textContent = fmtT((Date.now() - rec.start) / 1000);
  }
  setInterval(() => { if (isOpen('sparks')) recLive(); }, 300);
  function recordPanel(q) {
    q.append(sec4('MIDI-запись', box => {
      box.append(el('div', 'px-dim', 'Всё, что ты играешь, пишется само в фоне. После минуты тишины пауза не копится — в файле не будет долгих дыр.'),
        row(Object.assign(el('span', 'px-chip acc'), { id: 'pxRecInfo' })),
        row(btn('Сохранить MIDI ' + kbd(prettyKey(bound(ACTIONS.find(a => a.id === 'saveMidi')))), () => X.saveRecording(), 'acc'),
          btn('В плеер', () => { if (!X.rec.notes.length) { flash('Запись пуста'); return; } loadSong(GlowMidi.write({ notes: X.rec.notes, pedal: X.rec.pedal, bpm: 120 }), 'Моя запись'); }),
          btn('Очистить', () => { X.clearRecording(); recLive(); }, 'warn')));
      pChk('Записывать всегда', 'recMidiAlways')(box);
    }));
    q.append(sec4('Звук', box => {
      box.append(el('div', 'px-dim', 'Запись чистого звука пианино со всеми эффектами (без микрофона) в файл .webm.'),
        row(btn(aud.mr ? '■ Стоп и сохранить' : '● Записать звук', audioToggle, aud.mr ? 'warn' : 'acc'), aud.mr ? Object.assign(el('span', 'px-chip acc'), { id: 'pxAudT', textContent: '0:00' }) : null));
    }));
    q.append(sec4('Видео', box => {
      box.append(el('div', 'px-dim', 'Запись экрана со звуком в .webm. ' + kbd(prettyKey(bound(ACTIONS[8])))),
        row(btn(rec.on ? '■ Стоп' : '● Записать видео', () => { toggleRec(); setTimeout(renderSheet, 300); }, rec.on ? 'warn' : 'acc'), rec.on ? Object.assign(el('span', 'px-chip acc'), { id: 'pxVidT', textContent: '0:00' }) : null));
      pChk('С интерфейсом', 'recUI')(box); pSel('Кадров в секунду', 'recFps', [[30, '30'], [60, '60']])(box); pRange('Качество, Мбит/с', 'recQuality', 4, 40, 1)(box);
    }));
    q.append(sec4('Снимок экрана', box => {
      box.append(row(btn('Сделать снимок ' + kbd(prettyKey(bound(ACTIONS.find(a => a.id === 'shot')))), () => X.takeShot(), 'acc')));
      pChk('Ещё и в файл («Изображения\\PianoStellar»)', 'shotFile')(box);
    }));
    setTimeout(recLive);
  }

  /* ======================= ИГРЫ (Mode) ======================= */
  const IV = ['', 'м. секунда', 'б. секунда', 'м. терция', 'б. терция', 'ч. кварта', 'тритон', 'ч. квинта', 'м. секста', 'б. секста', 'м. септима', 'б. септима', 'октава'];
  const IVN = ['', 'малая секунда', 'большая секунда', 'малая терция', 'большая терция', 'чистая кварта', 'тритон', 'чистая квинта', 'малая секста', 'большая секста', 'малая септима', 'большая септима', 'октава'];
  const CT = { maj: ['', 'мажор', [0, 4, 7]], min: ['m', 'минор', [0, 3, 7]], dim: ['dim', 'уменьшённый', [0, 3, 6]], aug: ['aug', 'увеличенный', [0, 4, 8]], sus4: ['sus4', 'sus4', [0, 5, 7]],
    '7': ['7', 'доминантсептаккорд', [0, 4, 7, 10]], maj7: ['maj7', 'большой мажорный 7', [0, 4, 7, 11]], m7: ['m7', 'малый минорный 7', [0, 3, 7, 10]], m7b5: ['m7♭5', 'полууменьшённый', [0, 3, 6, 10]], dim7: ['dim7', 'уменьшённый 7', [0, 3, 6, 9]] };
  const SCALES = { major: ['Мажор', [0, 2, 4, 5, 7, 9, 11]], minor: ['Натуральный минор', [0, 2, 3, 5, 7, 8, 10]], harm: ['Гармонический минор', [0, 2, 3, 5, 7, 8, 11]], mel: ['Мелодический минор', [0, 2, 3, 5, 7, 9, 11]],
    pmaj: ['Мажорная пентатоника', [0, 2, 4, 7, 9]], pmin: ['Минорная пентатоника', [0, 3, 5, 7, 10]], blues: ['Блюз', [0, 3, 5, 6, 7, 10]], chrom: ['Хроматическая', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
    amaj: ['Арпеджио мажор', [0, 4, 7]], amin: ['Арпеджио минор', [0, 3, 7]], a7: ['Арпеджио D7', [0, 4, 7, 10]], adim: ['Арпеджио dim7', [0, 3, 6, 9]] };
  const rnd = n => Math.floor(Math.random() * n), pick = a => a[rnd(a.length)];
  const g = { id: null, s: null };
  const newScore = id => ({ score: 0, streak: 0, best: getBest(id), mistakes: 0, correct: 0 });
  function award(ok, pts = 10) {
    const s = g.s; if (!s) return;
    if (ok) { s.correct++; s.streak++; const add = Math.round(pts * (1 + Math.min(s.streak, 20) / 10)); s.score += add; X.stats.addPts(add); if (s.score > s.best) { s.best = s.score; setBest(g.id, s.best); } }
    else { s.mistakes++; s.streak = 0; }
    X.sfx(ok); scoreLive();
  }
  function scoreLive() {
    const s = g.s; if (!s) return; const n = s.correct + s.mistakes;
    const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
    set('pxGS', s.score); set('pxGK', s.streak); set('pxGB', s.best); set('pxGA', n ? Math.round(s.correct / n * 100) + '%' : '—'); set('pxGM', s.mistakes);
  }
  const playSnd = (ms, dur = .8, gap = 0) => ms.forEach((m, i) => setTimeout(() => { curSrc = 'playback'; sound.noteOn(m, 88); setTimeout(() => sound.noteOff(m), dur * 1000); }, i * gap * 1000));
  const DIA = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6], dia = m => Math.floor(m / 12) * 7 + DIA[m % 12];

  const GAMES = {
    reading: {
      name: 'Чтение нот', desc: 'Нота на нотоносце — сыграй её',
      next() { const R = { treble: { beginner: [60, 79], normal: [55, 84], expert: [48, 91] }, bass: { beginner: [41, 60], normal: [36, 64], expert: [28, 67] } };
        let clef = P.trClef === 'both' ? pick(['treble', 'bass']) : P.trClef, [lo, hi] = R[clef][P.trRange] || R[clef].beginner, m;
        do m = lo + rnd(hi - lo + 1); while ((!P.trAcc && BLKN[m % 12]) || (g.t && m === g.t.m));
        g.t = { m, clef, wrong: false }; this.draw(); },
      input(m) { const t = g.t; if (!t) return; const ok = P.trOct ? m === t.m : m % 12 === t.m % 12; if (ok) { award(true); this.next(); } else { award(false); t.wrong = true; this.draw(); } },
      draw() {
        const cv = $('pxTrCv'); if (!cv) return; const x = cv.getContext('2d'), W = 380, H = 200, dpr = Math.min(2, devicePixelRatio || 1);
        cv.width = W * dpr; cv.height = H * dpr; x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
        // ступени: ми первой октавы (E4) — нижняя линия скрипичного, ля малой (A3) — верхняя линия басового; полпромежутка — 4 px
        const t = g.t, TB = 82, BT = 118, HS = 4, dE4 = dia(64), dA3 = dia(57);
        const yOf = (d, clef) => clef === 'treble' ? TB - (d - dE4) * HS : BT - (d - dA3) * HS;
        x.strokeStyle = 'rgba(255,255,255,.5)'; x.lineWidth = 1;
        const showT = P.trClef !== 'bass', showB = P.trClef !== 'treble';
        if (showT) for (let i = 0; i < 5; i++) { x.beginPath(); x.moveTo(20, TB - i * 8); x.lineTo(W - 20, TB - i * 8); x.stroke(); }
        if (showB) for (let i = 0; i < 5; i++) { x.beginPath(); x.moveTo(20, BT + i * 8); x.lineTo(W - 20, BT + i * 8); x.stroke(); }
        x.fillStyle = '#fff'; x.textBaseline = 'alphabetic';
        if (showT) { x.font = '56px "Times New Roman", serif'; x.fillText('𝄞', 24, TB + 9); }
        if (showB) { x.font = '50px "Times New Roman", serif'; x.fillText('𝄢', 24, BT + 30); }
        if (!t) return;
        const d = dia(t.m), y = yOf(d, t.clef), X0 = 200;
        // добавочные линейки
        const top = t.clef === 'treble' ? dE4 + 8 : dA3, bot = t.clef === 'treble' ? dE4 : dA3 - 8;
        x.strokeStyle = 'rgba(255,255,255,.85)'; x.lineWidth = 1.4;
        for (let dd = bot - 2; dd >= d; dd -= 2) { const ly = yOf(dd, t.clef); x.beginPath(); x.moveTo(X0 - 12, ly); x.lineTo(X0 + 12, ly); x.stroke(); }
        for (let dd = top + 2; dd <= d; dd += 2) { const ly = yOf(dd, t.clef); x.beginPath(); x.moveTo(X0 - 12, ly); x.lineTo(X0 + 12, ly); x.stroke(); }
        x.fillStyle = t.wrong ? '#fca5a5' : '#fff';
        x.beginPath(); x.ellipse(X0, y, 7, 4.8, -.35, 0, Math.PI * 2); x.fill();
        if (BLKN[t.m % 12]) { x.font = 'bold 18px sans-serif'; x.textAlign = 'right'; x.textBaseline = 'middle'; x.fillText('♯', X0 - 12, y); x.textAlign = 'left'; }
        if (P.gHint === 'always' || (P.gHint === 'mistake' && t.wrong)) { x.fillStyle = '#87feab'; x.font = '600 14px sans-serif'; x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillText(noteName(t.m), X0 + 22, y); }
      },
      ui(box) { const c = el('canvas'); c.id = 'pxTrCv'; c.style.cssText = 'width:380px;height:200px;max-width:100%;align-self:center'; box.append(c); setTimeout(() => this.draw()); },
      opts: all(pP('Ключ', 'trClef', [['Скрипичный', 'treble'], ['Басовый', 'bass'], ['Оба', 'both']]), pP('Диапазон', 'trRange', [['Начальный', 'beginner'], ['Обычный', 'normal'], ['Сложный (добавочные)', 'expert']]),
        pChk('С диезами', 'trAcc'), pChk('Октава должна совпасть', 'trOct'), pP('Название ноты', 'gHint', [['После ошибки', 'mistake'], ['Всегда', 'always'], ['Никогда', 'never']]))
    },
    interval: {
      name: 'Интервалы на слух', desc: 'Звучат две ноты — какой интервал?',
      next() { const ivs = []; for (let i = Math.max(1, P.eiMin); i <= Math.max(P.eiMin, P.eiMax); i++) ivs.push(i);
        g.err = g.err || {}; const w = ivs.map(i => 1 + 2 * (g.err[i] || 0)), tot = w.reduce((a, b) => a + b, 0); let r = Math.random() * tot, iv = ivs[0];
        for (let k = 0; k < ivs.length; k++) { r -= w[k]; if (r <= 0) { iv = ivs[k]; break; } }
        const root = 52 + rnd(13); g.t = { iv, root, wrong: new Set() }; this.play(); refreshBody(); },
      play() { const t = g.t; if (!t) return; const up = P.eiMode === 'down' ? [t.root + t.iv, t.root] : [t.root, t.root + t.iv]; P.eiMode === 'harm' ? playSnd(up, 1.2) : playSnd(up, .7, .65); },
      answer(iv) { const t = g.t; if (!t) return; if (iv === t.iv) { award(true); g.err[iv] = Math.max(0, (g.err[iv] || 0) - 1); flash(IVN[iv]); setTimeout(() => this.next(), 500); } else { award(false); t.wrong.add(iv); g.err[t.iv] = (g.err[t.iv] || 0) + 1; refreshBody(); this.play(); } },
      ui(box) { const t = g.t, a = el('div', 'px-ans');
        for (let i = Math.max(1, P.eiMin); i <= Math.max(P.eiMin, P.eiMax); i++) { const b = btn(IV[i], () => this.answer(i), t && t.wrong.has(i) ? 'bad' : ''); b.title = IVN[i]; a.append(b); }
        box.append(row(btn('↻ Ещё раз', () => this.play())), a); },
      opts: all(pRange('От', 'eiMin', 1, 12, 1, v => IV[v]), pRange('До', 'eiMax', 1, 12, 1, v => IV[v]), pP('Как звучит', 'eiMode', [['Вверх', 'up'], ['Вниз', 'down'], ['Вместе', 'harm']]))
    },
    earchord: {
      name: 'Аккорды на слух', desc: 'Звучит аккорд — мажор, минор…?',
      next() { const ts = (P.ecTypes || []).filter(k => CT[k]); if (!ts.length) P.ecTypes = ['maj', 'min'];
        g.t = { type: pick((P.ecTypes || []).filter(k => CT[k])), root: 48 + rnd(12), wrong: new Set() }; this.play(); refreshBody(); },
      play() { const t = g.t; if (t) playSnd(CT[t.type][2].map(i => t.root + i), 1.4); },
      answer(k) { const t = g.t; if (!t) return; if (k === t.type) { award(true); flash(NN[t.root % 12] + CT[k][0]); setTimeout(() => this.next(), 500); } else { award(false); t.wrong.add(k); refreshBody(); this.play(); } },
      ui(box) { const t = g.t, a = el('div', 'px-ans'); (P.ecTypes || []).filter(k => CT[k]).forEach(k => a.append(btn(CT[k][1], () => this.answer(k), t && t.wrong.has(k) ? 'bad' : '')));
        box.append(row(btn('↻ Ещё раз', () => this.play())), a); },
      opts: box => pills(box, 'Какие аккорды', Object.keys(CT).map(k => [CT[k][1], k]), k => (P.ecTypes || []).includes(k), k => { const s = new Set(P.ecTypes); s.has(k) ? s.delete(k) : s.add(k); if (s.size) P.ecTypes = [...s]; savePrefs(); })
    },
    chords: {
      name: 'Сыграй аккорд', desc: 'Показан символ — возьми аккорд на клавишах',
      next() { const ts = (P.chTypes || []).filter(k => CT[k]); g.t = { type: pick(ts.length ? ts : ['maj']), root: rnd(12), wrong: false }; refreshBody(); },
      check() {
        const t = g.t; if (!t) return; const pcs = new Set([...held].map(n => n % 12)), want = CT[t.type][2].map(i => (t.root + i) % 12);
        if (held.size < want.length) return;
        const ok = pcs.size === want.length && want.every(p => pcs.has(p)) && (P.chInv || Math.min(...held) % 12 === t.root);
        if (ok) { award(true, 15); g.t = null; setTimeout(() => this.next(), 350); }
        else if (pcs.size >= want.length) { award(false); t.wrong = true; refreshBody(); }
      },
      input() { setTimeout(() => this.check(), 60); },
      ui(box) { const t = g.t; if (!t) return;
        box.append(el('div', 'px-big', NN[t.root] + CT[t.type][0]));
        if (P.chHint || t.wrong) box.append(el('div', 'px-dim', 'Ноты: ' + CT[t.type][2].map(i => NN[(t.root + i) % 12]).join(' ') + (P.chInv ? '' : ' · внизу — ' + NN[t.root]))); },
      opts: all(box => pills(box, 'Какие аккорды', Object.keys(CT).map(k => [CT[k][0] || 'мажор', k]), k => (P.chTypes || []).includes(k), k => { const s = new Set(P.chTypes); s.has(k) ? s.delete(k) : s.add(k); if (s.size) P.chTypes = [...s]; savePrefs(); }),
        pChk('Обращения (бас любой)', 'chInv'), pChk('Подсказка нотами', 'chHint'))
    },
    scales: {
      name: 'Гаммы и арпеджио', desc: 'Сыграй по порядку, без ошибок',
      next(newTonic) { if (newTonic && P.scRandom) P.scTonic = rnd(12);
        const iv = (SCALES[P.scType] || SCALES.major)[1], root = 60 + P.scTonic, seq = [];
        for (let o = 0; o < P.scOct; o++) iv.forEach(i => seq.push(root + 12 * o + i)); seq.push(root + 12 * P.scOct);
        if (P.scDir === 'updown') seq.push(...seq.slice(0, -1).reverse()); else if (P.scDir === 'down') seq.reverse();
        g.t = { seq, i: 0 }; refreshBody(); },
      input(m) { const t = g.t; if (!t) return; if (m === t.seq[t.i]) { t.i++; award(true, 2); if (t.i >= t.seq.length) { award(true, 30); flash('Готово!'); setTimeout(() => this.next(true), 400); } else seqLive(); } else { award(false); seqLive(); } },
      ui(box) { const t = g.t; if (!t) return; box.append(el('div', 'px-big', NN[P.scTonic] + ' · ' + (SCALES[P.scType] || SCALES.major)[0]));
        const s = el('div', 'px-seq'); s.id = 'pxSeq'; box.append(s); seqLive(); },
      opts: all(box => pills(box, 'Упражнение', Object.entries(SCALES).map(([k, v]) => [v[0], k]), k => P.scType === k, k => { P.scType = k; savePrefs(); g.t = null; GAMES.scales.next(); }),
        box => pills(box, 'Тоника', NN.map((n, i) => [n, i]), i => P.scTonic === i, i => { P.scTonic = i; savePrefs(); GAMES.scales.next(); }),
        box => pills(box, 'Октав', [['1', 1], ['2', 2], ['3', 3]], v => P.scOct === v, v => { P.scOct = v; savePrefs(); GAMES.scales.next(); }),
        box => pills(box, 'Направление', [['Вверх', 'up'], ['Вниз', 'down'], ['Вверх и вниз', 'updown']], v => P.scDir === v, v => { P.scDir = v; savePrefs(); GAMES.scales.next(); }),
        pChk('Следующая тоника — случайная', 'scRandom'))
    }
  };
  function seqLive() { const s = $('pxSeq'), t = g.t; if (!s || !t || !t.seq) return; s.innerHTML = t.seq.map((m, i) => '<span class="' + (i < t.i ? 'done' : i === t.i ? 'cur' : '') + '">' + NN[m % 12] + '</span>').join(''); }
  const refreshBody = () => refresh('keys');
  X.onUserNote(m => { if (g.id && isOpen('keys') && GAMES[g.id].input) GAMES[g.id].input(m); });
  function startGame(id) { g.id = id; g.s = newScore(id); g.t = null; g.err = {}; GAMES[id].next(); renderSheet(); }
  X.gm = { GAMES, g, award, startGame, playSnd, rnd, pick, getBest, gamesPanel: q => gamesPanel(q), seqLive };   // для Орбиты (glow-hub.js)
  function gamesPanel(q) {
    if (!g.id) {
      q.append(sec4('Режимы', box => {
        const grid = el('div', 'px-grid');
        Object.entries(GAMES).forEach(([id, G]) => { const t = el('button', 'px-tile', '<b>' + G.name + '</b><small>' + G.desc + '</small>'); t.onclick = () => startGame(id); grid.append(t); });
        const f = el('button', 'px-tile', '<b>Падающие ноты</b><small>MIDI-файл: играй вместе с нотами, очки и серии</small>'); f.onclick = () => { if (player.loaded) { player.resetStats(); player.play('practice'); openSec('color'); } else openSec('bg'); };
        grid.append(f); box.append(grid);
      }));
      q.append(sec4('Как играть', box => box.append(el('div', 'px-dim', 'Отвечай клавишами пианино — мышью, клавиатурой компьютера или MIDI. Очки растут с серией правильных ответов; лучший результат каждого режима запоминается.'))));
      return;
    }
    const G = GAMES[g.id], s = g.s;
    q.append(sec4(G.name, box => {
      const sc = el('div', 'px-score'), n = s.correct + s.mistakes;
      [['pxGS', 'очки', s.score], ['pxGK', 'серия', s.streak], ['pxGB', 'рекорд', s.best], ['pxGA', 'точность', n ? Math.round(s.correct / n * 100) + '%' : '—'], ['pxGM', 'ошибки', s.mistakes]]
        .forEach(([id, l, v]) => sc.append(el('div', '', '<b id="' + id + '">' + v + '</b><span>' + l + '</span>')));
      box.append(sc); G.ui(box);
      box.append(row(btn('Заново', () => startGame(g.id)), btn('Все режимы', () => { g.id = null; renderSheet(); }), el('span', 'px-dim', '')));
      pChk('Звуки попадания и промаха', 'gSfx')(box);
    }));
    q.append(sec4('Настройки режима', G.opts));
  }

  /* ======================= ИНСТРУМЕНТЫ ======================= */
  // квинтовый круг
  const MAJ = ['C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'D♭', 'A♭', 'E♭', 'B♭', 'F'], MIN = ['Am', 'Em', 'Bm', 'F♯m', 'C♯m', 'G♯m', 'E♭m', 'B♭m', 'Fm', 'Cm', 'Gm', 'Dm'];
  const sig = i => i === 0 ? 'без знаков' : i <= 6 ? i + ' ♯' : (12 - i) + ' ♭';
  function playChord(ms, dur = .9) { ms.forEach(m => { curSrc = 'playback'; piano.noteOn(m, 90); }); setTimeout(() => ms.forEach(m => piano.noteOff(m)), dur * 1000); }
  function circle(box) {
    const S = 300, c = S / 2, R1 = 142, R2 = 100, R3 = 62, svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg'); svg.setAttribute('viewBox', '0 0 ' + S + ' ' + S); svg.style.cssText = 'width:300px;height:300px;align-self:center;max-width:100%';
    const info = el('div', 'px-dim', 'Наведи на тональность — знаки, трезвучие, доминанта. Щелчок — сыграть аккорд.');
    const arc = (r0, r1, a0, a1) => { const p = (r, a) => [c + r * Math.cos(a), c + r * Math.sin(a)], [x0, y0] = p(r1, a0), [x1, y1] = p(r1, a1), [x2, y2] = p(r0, a1), [x3, y3] = p(r0, a0);
      return `M${x0},${y0}A${r1},${r1} 0 0 1 ${x1},${y1}L${x2},${y2}A${r0},${r0} 0 0 0 ${x3},${y3}Z`; };
    for (let i = 0; i < 12; i++) {
      const a0 = (i - .5) * Math.PI / 6 - Math.PI / 2, a1 = a0 + Math.PI / 6, mid = (a0 + a1) / 2, pc = i * 7 % 12, mpc = (pc + 9) % 12;
      [[R2, R1, MAJ[i], pc, false, 15], [R3, R2, MIN[i], mpc, true, 11.5]].forEach(([r0, r1, label, root, minor, fs]) => {
        const p = document.createElementNS(svgNS, 'path'); p.setAttribute('d', arc(r0, r1, a0 + .01, a1 - .01));
        p.setAttribute('fill', 'rgba(255,255,255,' + (minor ? .03 : .05) + ')'); p.setAttribute('stroke', 'rgba(255,255,255,.12)'); p.style.cursor = 'pointer'; p.style.transition = 'fill .15s';
        const tri = minor ? [0, 3, 7] : [0, 4, 7], notes = tri.map(k => NN[(root + k) % 12]).join(' '), dom = NN[(root + 7) % 12] + '7';
        p.onmouseenter = () => { p.setAttribute('fill', 'rgba(' + getComputedStyle(document.documentElement).getPropertyValue('--acc-rgb').trim() + ',.28)');
          info.innerHTML = '<b style="color:var(--txt)">' + (minor ? MIN[i] + ' — минор' : MAJ[i] + ' — мажор') + '</b> · ' + sig(i) + '<br>Трезвучие: ' + notes + ' · доминанта ' + dom + ' · параллельная: ' + (minor ? MAJ[i] : MIN[i]); };
        p.onmouseleave = () => p.setAttribute('fill', 'rgba(255,255,255,' + (minor ? .03 : .05) + ')');
        p.onclick = () => playChord(tri.map(k => 60 + root + k - (root > 6 ? 12 : 0)));
        svg.appendChild(p);
        const t = document.createElementNS(svgNS, 'text'), rr = (r0 + r1) / 2; t.setAttribute('x', c + rr * Math.cos(mid)); t.setAttribute('y', c + rr * Math.sin(mid) + fs / 3);
        t.setAttribute('text-anchor', 'middle'); t.setAttribute('fill', minor ? '#94a3b8' : '#f1f5f9'); t.setAttribute('font-size', fs); t.setAttribute('font-weight', '700'); t.style.pointerEvents = 'none'; t.textContent = label; svg.appendChild(t);
      });
    }
    box.append(svg, info);
  }
  // MIDI-монитор
  let monRaf = 0;
  const monLine = e => e.t.toFixed(3).padStart(8) + '  ' + (e.src || '').padEnd(6) + ' ' + e.type.padEnd(10) + (e.m != null ? (noteName(e.m) + ' (' + e.m + ')').padEnd(11) : ''.padEnd(11)) + (e.v != null ? 'v' + String(e.v).padEnd(4) : '     ') + (e.ch ? ' к' + e.ch : '') + (e.raw ? '  [' + e.raw + ']' : '') + (e.port ? '  ' + e.port : '');
  X.onMon = () => { if (monRaf || !isOpen('help')) return; monRaf = requestAnimationFrame(() => { monRaf = 0; const L = $('pxMon'); if (!L) return; const stick = L.scrollTop + L.clientHeight >= L.scrollHeight - 8; L.textContent = X.mon.log.slice(-150).map(monLine).join('\n') || 'Сыграй ноту…'; if (stick) L.scrollTop = L.scrollHeight; }); };
  // лупер
  const LP = X.looper = { state: 'idle', layers: [], cur: null, open: new Map(), t0: 0, recAt: 0, len: 0, act: [], tt: 0, lastPos: 0 };
  const lpLen = () => Math.max(1, P.loopBars) * Math.max(1, P.metroBeats || 4) * 60 / Math.max(30, P.metroBpm || 100);
  const lpPos = () => ((performance.now() / 1000 - LP.t0) % LP.len + LP.len) % LP.len;
  const lpQ = t => { if (!P.loopQ) return t; const grid = 60 / (P.metroBpm || 100) * 4 / P.loopQ; return (Math.round(t / grid) * grid) % LP.len; };
  function lpTick() {
    if (LP.state === 'idle' || LP.state === 'armed') return;
    const pos = lpPos(), prev = LP.lastPos, wrapped = pos < prev; LP.lastPos = pos;
    for (const L of LP.layers) for (const n of L) {
      const hit = wrapped ? (n.t >= prev || n.t < pos) : (n.t >= prev && n.t < pos);
      if (hit) { curSrc = 'playback'; piano.noteOn(n.m, n.v); LP.act.push({ m: n.m, left: n.d }); }
    }
    const dt = wrapped ? pos + LP.len - prev : pos - prev;
    LP.act = LP.act.filter(a => { a.left -= dt; if (a.left <= 0) { piano.noteOff(a.m); return false; } return true; });
    if (LP.state === 'rec' && performance.now() / 1000 - LP.recAt >= LP.len) lpCommit();
    LP.tt = setTimeout(lpTick, 5);
  }
  function lpCommit() {
    for (const n of LP.open.values()) { n.d = Math.max(.05, ((lpPos() - n.t) % LP.len + LP.len) % LP.len); LP.cur.push(n); }
    LP.open.clear(); if (LP.cur.length) LP.layers.push(LP.cur); LP.cur = null; LP.state = 'play'; refresh('help');
  }
  X.onUserNote((m, v) => {
    if (LP.state === 'armed') { LP.len = lpLen(); LP.t0 = performance.now() / 1000; LP.recAt = LP.t0; LP.lastPos = 0; LP.cur = []; LP.state = 'rec'; clearTimeout(LP.tt); LP.tt = setTimeout(lpTick, 5); refresh('help'); }
    if (LP.state === 'rec') LP.open.set(m, { m, v, t: lpQ(lpPos()) });
  });
  X.onUserOff(m => { if (LP.state !== 'rec') return; const n = LP.open.get(m); if (!n) return; LP.open.delete(m); n.d = Math.max(.05, ((lpPos() - n.t) % LP.len + LP.len) % LP.len); LP.cur.push(n); });
  const lpStopNotes = () => { LP.act.forEach(a => piano.noteOff(a.m)); LP.act = []; };
  function looperCard(box) {
    const st = { idle: 'Пусто', armed: 'Жду первую ноту…', rec: 'Запись слоя ' + (LP.layers.length + 1), play: 'Играет: слоёв ' + LP.layers.length, stop: 'Пауза: слоёв ' + LP.layers.length }[LP.state];
    box.append(row(chip('', st, 'acc'), chip('длина', fmtT(lpLen()) + ' (' + P.loopBars + ' такт.)')),
      row(btn(LP.state === 'play' || LP.state === 'stop' ? '● Добавить слой' : '● Запись', () => {
          if (LP.state === 'play') { LP.cur = []; LP.recAt = performance.now() / 1000; LP.state = 'rec'; }
          else if (LP.state === 'stop') { LP.t0 = performance.now() / 1000; LP.lastPos = 0; LP.cur = []; LP.recAt = LP.t0; LP.state = 'rec'; clearTimeout(LP.tt); LP.tt = setTimeout(lpTick, 5); }
          else LP.state = 'armed';
          renderSheet(); }, 'acc'),
        btn(LP.state === 'play' || LP.state === 'rec' ? '⏸' : '▶', () => { if (LP.state === 'play' || LP.state === 'rec') { if (LP.state === 'rec') lpCommit(); LP.state = 'stop'; clearTimeout(LP.tt); lpStopNotes(); } else if (LP.layers.length) { LP.state = 'play'; LP.t0 = performance.now() / 1000; LP.lastPos = 0; clearTimeout(LP.tt); LP.tt = setTimeout(lpTick, 5); } renderSheet(); }, 'big'),
        btn('Отменить слой', () => { LP.layers.pop(); if (!LP.layers.length && LP.state !== 'rec') { LP.state = 'idle'; clearTimeout(LP.tt); lpStopNotes(); } renderSheet(); }),
        btn('Очистить', () => { LP.layers = []; LP.cur = null; LP.open.clear(); LP.state = 'idle'; clearTimeout(LP.tt); lpStopNotes(); renderSheet(); }, 'warn')));
    pRange('Тактов в петле', 'loopBars', 1, 16, 1)(box);
    pills(box, 'Выравнивание', [['Нет', 0], ['1/8', 8], ['1/16', 16]], v => P.loopQ === v, v => { P.loopQ = v; savePrefs(); });
    box.append(el('div', 'px-dim', 'Темп и размер — от метронома (' + (P.metroBpm || 100) + ' уд/мин, ' + (P.metroBeats || 4) + ' доли). Запись начинается с первой ноты. Щелчки — включи метроном.'),
      row(btn(P.metroOn ? 'Метроном: вкл' : 'Метроном: выкл', () => { P.metroOn = !P.metroOn; applyPrefs(); renderSheet(); }, P.metroOn ? 'on' : '')));
  }
  // высота и вибрато
  function bendCard(box) {
    const b = Object.assign(el('input', 'px-bar'), { type: 'range', id: 'pxBendIn', min: -1, max: 1, step: .01, value: X.bend.v });
    b.oninput = () => X.setBend(+b.value, true);
    const back = () => { X.setBend(0); }; b.onpointerup = back; b.onpointercancel = back;
    const md = Object.assign(el('input', 'px-bar'), { type: 'range', min: 0, max: 1, step: .01, value: X.bend.mod }); md.oninput = () => X.setMod(+md.value);
    box.append(row(el('span', 'px-dim', 'Высота'), b), row(el('span', 'px-dim', 'Вибрато'), md),
      el('div', 'px-dim', 'Ползунок высоты сам возвращается в середину. Колёса с MIDI-клавиатуры работают сами; клавиши — в Hotkeys → Звук.'));
    pRange('Диапазон высоты, полутонов', 'bendRange', 1, 12, 1)(box);
  }
  // плавающие окна: веб-камера и видео
  function floatWin(id, title, onClose) {
    let w = $(id); if (w) return w;
    w = el('div', 'px-float'); w.id = id; w.innerHTML = '<header><span>' + esc(title) + '</span><button title="Закрыть">✕</button></header><div class="px-fb"></div><i class="px-rsz"></i>';
    document.body.appendChild(w);
    const hd = w.querySelector('header');
    hd.querySelector('button').onclick = () => { onClose && onClose(); w.remove(); refresh('help'); };
    // перетаскивание — плавно и с прилипанием к краям окна, линии клавиш и другим виджетам (как нотный стан)
    hd.addEventListener('pointerdown', e => {
      if (e.target.tagName === 'BUTTON') return; e.preventDefault(); hd.setPointerCapture(e.pointerId); w.classList.add('drag');
      const r = w.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
      glideFrom('fw-' + id, { x: r.left, y: r.top });
      const mv = ev => {
        let L = Math.max(0, Math.min(innerWidth - 60, ev.clientX - ox)), T = Math.max(0, Math.min(innerHeight - 30, ev.clientY - oy));
        const sn = snapRect({ left: L, top: T, right: L + r.width, bottom: T + r.height }, w); L += sn.dx; T += sn.dy;
        glide('fw-' + id, { x: L, y: T }, v => { w.style.left = v.x + 'px'; w.style.top = v.y + 'px'; });
      };
      const up = () => { hd.removeEventListener('pointermove', mv); hd.removeEventListener('pointerup', up); w.classList.remove('drag'); };
      hd.addEventListener('pointermove', mv); hd.addEventListener('pointerup', up);
    });
    const rz = w.querySelector('.px-rsz');
    rz.addEventListener('pointerdown', e => { e.preventDefault(); rz.setPointerCapture(e.pointerId); const x0 = e.clientX, w0 = w.offsetWidth;
      glideFrom('fwz-' + id, { w: w0 });
      const mv = ev => glide('fwz-' + id, { w: Math.max(160, Math.min(innerWidth - 20, w0 + ev.clientX - x0)) }, v => { w.style.width = v.w + 'px'; });
      const up = () => { rz.removeEventListener('pointermove', mv); rz.removeEventListener('pointerup', up); }; rz.addEventListener('pointermove', mv); rz.addEventListener('pointerup', up); });
    return w;
  }
  let camStream = null;
  async function camToggle() {
    if ($('pxCam')) { $('pxCam').querySelector('header button').click(); return; }
    try { camStream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false }); } catch (e) { flash('Камера недоступна'); return; }
    const w = floatWin('pxCam', 'Веб-камера', () => { camStream && camStream.getTracks().forEach(t => t.stop()); camStream = null; });
    const v = Object.assign(el('video'), { autoplay: true, muted: true, playsInline: true }); v.srcObject = camStream; w.querySelector('.px-fb').append(v);
    camLook(); refresh('help');
  }
  function camLook() { const w = $('pxCam'); if (!w) return; const v = w.querySelector('video'); if (v) v.style.transform = P.camMirror ? 'scaleX(-1)' : ''; w.classList.toggle('behind', !!P.camBehind); w.classList.toggle('bare', !!P.camBehind); }
  async function videoOpen() {
    let url = '', name = '';
    if (A) { const [p] = await A.open({ title: 'Видео', filters: [{ name: 'Видео', extensions: ['mp4', 'webm', 'mov'] }] }); if (!p) return; url = fileUrl(p); name = base(p); }
    else { const f = await X.pickLocal('video/*'); if (!f) return; url = URL.createObjectURL(f); name = f.name; }
    const old = $('pxVid'); if (old) old.remove();
    const w = floatWin('pxVid', name);
    const v = Object.assign(el('video'), { controls: true, autoplay: true, loop: !!P.vidLoop }); v.src = url; w.querySelector('.px-fb').append(v); w.style.left = '420px';
    refresh('help');
  }
  function toolsPanel(q) {
    q.append(sec4('Квинтовый круг', circle));
    q.append(sec4('MIDI-монитор', box => {
      const L = el('div', 'px-log'); L.id = 'pxMon'; L.textContent = X.mon.log.slice(-150).map(monLine).join('\n') || 'Сыграй ноту…';
      box.append(row(btn(X.mon.paused ? '▶ Дальше' : '⏸ Пауза', () => { X.mon.paused = !X.mon.paused; renderSheet(); }), btn('Очистить', () => { X.mon.log = []; X.onMon(); }),
        btn('Копировать JSON', () => { navigator.clipboard.writeText(JSON.stringify(X.mon.log, null, 1)).then(() => flash('Скопировано'), () => {}); }),
        chip('входы', X.midiIns().length), chip('выходы', X.midiOuts().length)), L);
      setTimeout(() => { L.scrollTop = L.scrollHeight; });
    }));
    q.append(sec4('Лупер', looperCard));
    q.append(sec4('Высота и вибрато', bendCard));
    q.append(sec4('Веб-камера', box => {
      box.append(row(btn($('pxCam') ? 'Закрыть камеру' : 'Открыть камеру', camToggle, $('pxCam') ? 'warn' : 'acc')));
      pChk('Зеркально', 'camMirror')(box); pChk('Позади лучей (для стрима)', 'camBehind', 'Камера под лучами и эффектами, рамка прячется — видно только при наведении')(box);
      box.append(el('div', 'px-dim', 'Окно тянется за заголовок, размер — за правый нижний угол. Камера всегда стартует выключенной.'));
    }));
    q.append(sec4('Видео поверх', box => { box.append(row(btn('Открыть видео…', videoOpen), $('pxVid') ? btn('Закрыть', () => $('pxVid').querySelector('header button').click(), 'warn') : null)); pChk('По кругу', 'vidLoop')(box); }));
  }
  const ap1 = applyPrefs; applyPrefs = function () { const r = ap1.apply(this, arguments); camLook(); const v = $('pxVid'); if (v && v.querySelector('video')) v.querySelector('video').loop = !!P.vidLoop; return r; };

  /* ======================= ПРОФИЛЬ ======================= */
  function streaks() {
    const S = X.stats.get(), has = k => { const d = S.days[k]; return d && d.q + d.m + d.ms > 0; };
    let cur = 0, d = new Date(); if (!has(X.stats.dayKey(d))) d.setDate(d.getDate() - 1);
    while (has(X.stats.dayKey(d))) { cur++; d.setDate(d.getDate() - 1); }
    const keys = Object.keys(S.days).filter(has).sort(); let best = 0, run = 0, prev = null;
    for (const k of keys) { const t = new Date(k + 'T12:00'); run = prev && (t - prev) / 864e5 < 1.5 ? run + 1 : 1; best = Math.max(best, run); prev = t; }
    return { cur, best };
  }
  function profilePanel(q) {
    const S = X.stats.get(), d = X.stats.today(), t = X.totals(), sk = streaks();
    q.append(sec4((P.nick ? esc(P.nick) : 'Мой профиль') + ' <span>с ' + esc(S.first) + '</span>', box => {
      box.append(el('div', 'px-stat', '<span></span><span class="h">Сегодня</span><span class="h">Всего</span>' +
        '<span>Ноты с клавиатуры</span><b>' + d.q + '</b><b>' + t.q + '</b>' + '<span>Ноты мышью</span><b>' + d.ms + '</b><b>' + t.ms + '</b>' +
        '<span>Ноты с MIDI</span><b>' + d.m + '</b><b>' + t.m + '</b>' + '<span>Время игры</span><b>' + fmtDur(d.act) + '</b><b>' + fmtDur(t.act) + '</b>' +
        '<span>Очки в играх</span><b>' + (d.pts || 0) + '</b><b>' + t.pts + '</b>' + '<span>Дней с игрой</span><b></b><b>' + t.days + '</b>' +
        '<span>Серия дней</span><b>' + sk.cur + '</b><b>лучшая ' + sk.best + '</b>'));
    }));
    q.append(sec4('Календарь', box => {
      const cal = el('div', 'px-cal'), now = new Date(), s0 = new Date(now);
      s0.setDate(now.getDate() - 17 * 7 - (now.getDay() + 6) % 7);           // понедельник 17 недель назад: столбец — неделя, строка — день
      let mx = 1; for (const k in S.days) mx = Math.max(mx, S.days[k].q + S.days[k].m + S.days[k].ms);
      for (let i = 0; i < 18 * 7; i++) {
        const dd = new Date(s0); dd.setDate(s0.getDate() + i); const k = X.stats.dayKey(dd), r = S.days[k], n = r ? r.q + r.m + r.ms : 0;
        const c = el('i'); if (dd > now) c.style.opacity = '.25'; else if (n) c.style.background = 'rgba(var(--acc-rgb),' + (.2 + .8 * Math.sqrt(n / mx)) + ')';
        c.title = k + ': ' + n + ' нот' + (r ? ', ' + fmtDur(r.act) : ''); cal.append(c);
      }
      box.append(cal, el('div', 'px-dim', 'Последние 18 недель: ярче — больше нот за день.'));
    }));
    q.append(sec4('Клавиши', box => {
      const cv = el('canvas'); cv.style.cssText = 'width:100%;height:90px'; box.append(cv);
      setTimeout(() => {
        const W = cv.clientWidth || 480, H = 90, dpr = Math.min(2, devicePixelRatio || 1), x = cv.getContext('2d'); cv.width = W * dpr; cv.height = H * dpr; x.setTransform(dpr, 0, 0, dpr, 0, 0);
        const ks = S.keys || [], mx = Math.max(1, ...ks.slice(21, 109)), bw = W / 88;
        for (let m = 21; m <= 108; m++) { const v = (ks[m] || 0) / mx, h = Math.max(1, v * (H - 14)), c = piano._noteCol ? piano._noteCol(m) || [1, 1, 1] : [1, 1, 1];
          x.fillStyle = `rgba(${c.map(u => Math.round(u * 255)).join(',')},${BLKN[m % 12] ? .55 : .9})`; x.fillRect((m - 21) * bw + .5, H - 12 - h, bw - 1, h);
          if (m % 12 === 0) { x.fillStyle = 'rgba(255,255,255,.4)'; x.font = '9px monospace'; x.fillText('C' + (m / 12 - 1), (m - 21) * bw, H - 2); } }
      });
      const top = (S.keys || []).map((n, m) => [n || 0, m]).filter(a => a[0]).sort((a, b) => b[0] - a[0]).slice(0, 6);
      box.append(el('div', 'px-dim', top.length ? 'Чаще всего: ' + top.map(([n, m]) => noteName(m) + ' — ' + n).join(', ') : 'Сыграй что-нибудь — здесь появится, какие клавиши ты нажимаешь чаще.'));
    }));
    q.append(sec4('Рекорды', box => {
      const L = Object.entries(GAMES).map(([id, G]) => [G.name, getBest(id)]).filter(a => a[1]);
      box.append(el('div', 'px-dim', L.length ? L.map(([n, v]) => n + ': <b style="color:var(--txt)">' + v + '</b>').join(' · ') : 'Пока нет — попробуй режимы в Mode (F2).'));
    }));
    q.append(sec4('Сброс', box => box.append(row(el('span', 'px-dim', 'Обнулить статистику профиля'), btn('Сбросить', () => {
      const ov = el('div', 'rst-ov', '<div class="rst-box"><h3>Сбросить статистику</h3><p>Счётчики нот, время игры, календарь и рекорды обнулятся. Отменить нельзя.</p><div class="rst-acts"><button class="cancel">Отмена</button><button class="ok">Сбросить</button></div></div>');
      ov.onclick = e => { if (e.target === ov) ov.remove(); }; ov.querySelector('.cancel').onclick = () => ov.remove();
      ov.querySelector('.ok').onclick = () => { X.stats.reset(); Object.keys(GAMES).forEach(id => localStorage.removeItem(bestKey(id))); ov.remove(); renderSheet(); };
      document.body.appendChild(ov);
    }, 'warn')))));
  }

  /* ======================= МУЛЬТИПЛЕЕР ======================= */
  function mpPanel(q) {
    q.append(sec4('Мультиплеер', box => box.append(el('div', 'px-dim', 'Онлайн-комнаты появятся вместе с сервером PianoStellar: игра по очереди или все вместе, чат комнаты, голос, зрители. Пока всё работает без интернета.'),
      row(btn('Настройки профиля и чата', () => { openSec('settings'); cat = 'online'; renderSheet(); })))));
    q.append(sec4('Вдвоём за одним компьютером', box => box.append(el('div', 'px-dim', 'Один играет, второй открывает Mode (F2) → «Интервалы на слух» или «Аккорды на слух» и отвечает. Или включите лупер в «Инструментах»: один записывает партию, второй играет поверх.'),
      row(btn('Режимы (F2)', () => openSec('keys')), btn('Лупер (F9)', () => openSec('help'))))));
  }

  /* ---------- разделы верхней панели ---------- */
  Object.assign(SECTIONS.bg, { panel: true, quick: libraryPanel });
  Object.assign(SECTIONS.keys, { panel: true, quick: gamesPanel });
  Object.assign(SECTIONS.light, { panel: true, quick: mpPanel });
  Object.assign(SECTIONS.color, { panel: true, quick: playerPanel });
  Object.assign(SECTIONS.sparks, { panel: true, quick: recordPanel });
  Object.assign(SECTIONS.help, { panel: true, quick: toolsPanel });
  Object.assign(SECTIONS.stats, { panel: true, quick: profilePanel });
})();

/* ═════════════════════════════ SoundFonts (glow-sounds) ═════════════════════════════ */
/* glow-sounds.js — раздел SoundFonts (F6): всё про звук на одном экране, сверху вниз:
   1) что играет сейчас; 2) слева — категории (рояли, клавишные, струнные…), справа — поиск, папка и список звуков;
   3) инструменты внутри выбранного файла; 4) слои — как звучит: диапазон прямо на мини-клавиатуре, громкость, выкл.
   Звуки — встроенный рояль и все .sf2 из своей папки. Инструменты наборов (General MIDI и др.) сами раскладываются
   по категориям: небольшие файлы читаются в фоне один раз, открытые — сразу. Пустые места категорий — встроенные звуки «скоро».
   Выбор запоминается и восстанавливается при запуске. Подключается после glow-plus.js (берёт window.__plus). */
(() => {
  'use strict';
  const X = window.__plus; if (!X || typeof GlowPianoSound !== 'function') return;
  const { A, el, btn, esc, base, fileUrl, noteName, refresh } = X;
  const DEFAULT_SF_DIR = 'D:\\sf2';
  const NEW = { sfFile: '', sfName: '', sfPreset: 0, sfBank: 0, sfDir: DEFAULT_SF_DIR, sfFav: [], sfRecent: [], sfCat: 'all', sfSort: 'name', sfLo: 21, sfHi: 108 };
  for (const k in NEW) { PDEF[k] = JSON.parse(JSON.stringify(NEW[k])); if (!(k in P)) P[k] = JSON.parse(JSON.stringify(NEW[k])); }
  if (!P.sfDir) P.sfDir = DEFAULT_SF_DIR;
  const BUILTIN = sound.o.url, BIG = 300 * 1048576, IDX_MAX = 80 * 1048576;   // BIG — сэмплы по мере игры; IDX_MAX — до какого размера файлы читаются в фоне ради списка инструментов
  const save = () => { try { savePrefs(); } catch (e) {} };
  const mb = n => n >= 1048576 ? (n / 1048576 >= 100 ? Math.round(n / 1048576) : (n / 1048576).toFixed(1)) + ' МБ' : Math.max(1, Math.round(n / 1024)) + ' КБ';

  const css = document.createElement('style');
  css.textContent = `
  .sheetw.sndmode { width: 1000px; }
  /* три колонки: категории · звуки · инструменты и слои — всё видно сразу */
  .snd-grid { flex: none; display: grid; grid-template-columns: 150px minmax(0, 1fr) 300px; gap: 14px; align-items: start; }
  .snd-side { min-width: 0; display: flex; flex-direction: column; gap: 8px; }
  .snd-side .snd-layer { grid-template-columns: minmax(0, 1fr); gap: 6px; }
  .snd-l2 { flex: none; display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-radius: 12px; border: 1px dashed rgba(255,255,255,.12); color: var(--dim); font-size: 11px; line-height: 1.35; }
  .snd-l2 .no { flex: none; width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; font: 700 10px var(--f-mono); color: var(--lav); border: 1px solid rgba(159,172,230,.45); }
  .snd-l2 b { color: var(--muted); font-weight: 600; }
  .snd-top { flex: none; display: flex; align-items: center; gap: 14px; padding: 12px 14px; border-radius: 12px;
    background: radial-gradient(120% 180% at 0 0, rgba(var(--acc-rgb),.12), transparent 60%), rgba(255,255,255,.028); }
  .snd-top .t { flex: 1; min-width: 0; }
  .snd-top .k { display: block; font: 700 9.5px var(--f-mono); letter-spacing: .14em; text-transform: uppercase; color: var(--acc); margin-bottom: 2px; }
  .snd-top b { font-size: 16px; } .snd-top small { color: var(--muted); font-size: 12px; }
  .snd-top .t > div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .snd-flt { flex: none; display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,.028); border: 1px solid rgba(255,255,255,.07); }
  .snd-flt-hd { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .snd-flt .lbl { font: 700 10px var(--f-mono); letter-spacing: .12em; text-transform: uppercase; color: var(--acc); }
  .snd-flt .info { font: 500 10.5px var(--f-mono); color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .snd-flt .seg { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
  .snd-flt .seg button { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 7px 10px; border-radius: 9px; border: 1px solid rgba(255,255,255,.09); background: rgba(255,255,255,.025); color: var(--muted); text-align: left; cursor: var(--cur-hand), pointer; transition: .12s; }
  .snd-flt .seg button b { font: 600 12px var(--f-ui); color: var(--txt); }
  .snd-flt .seg button small { font: 500 10px var(--f-ui); color: var(--dim); line-height: 1.25; }
  .snd-flt .seg button:hover { background: rgba(255,255,255,.06); border-color: rgba(255,255,255,.2); }
  .snd-flt .seg button.on { background: var(--acc2); border-color: rgba(var(--acc-rgb),.65); box-shadow: 0 0 0 1px rgba(var(--acc-rgb),.22) inset; }
  .snd-flt .seg button.on b { color: var(--acc); }
  .snd-flt .seg button.on small { color: rgba(255,255,255,.78); }
  .snd-err { flex: none; color: #fca5a5; font-size: 11.5px; }
  .snd-rail { display: flex; flex-direction: column; gap: 1px; }
  .snd-rail button { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border: 0; border-radius: 8px; background: none; color: var(--muted); font: 600 12px var(--f-ui); text-align: left; transition: .12s; }
  .snd-rail button span { flex: 1; } .snd-rail button em { font: 600 10px var(--f-mono); font-style: normal; color: var(--dim); }
  .snd-rail button:hover { background: rgba(255,255,255,.04); color: #fff; }
  .snd-rail button.on { background: var(--acc2); color: var(--acc); } .snd-rail button.on em { color: var(--acc); }
  .snd-rail button.none span { opacity: .6; }
  .snd-rail hr { border: 0; height: 1px; background: var(--line); margin: 5px 8px; }
  .snd-col { min-width: 0; display: flex; flex-direction: column; gap: 8px; }
  .snd-tools { display: flex; gap: 6px; }
  .snd-tools select { height: 30px; padding: 0 8px; border-radius: 7px; border: 1px solid var(--line); background: rgba(255,255,255,.03); color: var(--txt); font: 500 12px var(--f-ui); outline: none; }
  .snd-dir { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 11px; color: var(--dim); }
  .snd-dir span { flex: 1; min-width: 120px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .snd-list { display: flex; flex-direction: column; gap: 1px; height: 340px; overflow-y: auto; padding: 4px; border-radius: 10px; background: rgba(0,0,0,.2);
    scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.14) transparent; }
  .snd-list.short { height: 150px; }
  .snd-row { position: relative; flex: none; display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; align-items: center; gap: 8px; padding: 6px 10px 6px 6px; border-radius: 8px; cursor: var(--cur-hand), pointer; }
  .snd-row:hover { background: rgba(255,255,255,.045); }
  .snd-row.on { background: var(--acc2); } .snd-row.on::before { content: ''; position: absolute; left: 0; top: 7px; bottom: 7px; width: 2px; border-radius: 2px; background: var(--acc); }
  .snd-row b { display: block; font-size: 12.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .snd-row.on b { color: var(--acc); }
  .snd-row small { display: block; font: 500 10px var(--f-mono); color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .snd-row .m { font: 600 10px var(--f-mono); color: var(--dim); white-space: nowrap; }
  .snd-row.on .m { color: var(--acc); }
  .snd-row.soon { cursor: default; } .snd-row.soon:hover { background: none; } .snd-row.soon b { color: var(--dim); font-weight: 500; }
  .snd-row.soon .snd-star { visibility: hidden; }
  .snd-star { border: 0; background: none; padding: 0; font-size: 14px; color: rgba(255,255,255,.14); } .snd-star.on { color: #facc15; } .snd-star:hover { color: #fde68a; }
  .snd-row.busy .m::before { content: ''; display: inline-block; width: 10px; height: 10px; margin-right: 6px; vertical-align: -1px; border-radius: 50%; border: 2px solid rgba(255,255,255,.15); border-top-color: var(--acc); animation: spSpin .8s linear infinite; }
  .snd-grp { flex: none; margin: 8px 6px 3px; font: 700 9.5px var(--f-mono); letter-spacing: .14em; text-transform: uppercase; color: var(--dim); }
  .snd-grp:first-child { margin-top: 3px; }
  .snd-h { flex: none; display: flex; align-items: center; gap: 10px; margin-top: 2px; font: 700 10px var(--f-mono); letter-spacing: .14em; text-transform: uppercase; color: var(--dim); }
  .snd-h::after { content: ''; flex: 1; height: 1px; background: var(--line); }
  .snd-h b { color: var(--txt); font: 600 12px var(--f-ui); letter-spacing: 0; text-transform: none; }
  .snd-layer { flex: none; display: grid; grid-template-columns: minmax(0, 1fr) 210px; gap: 6px 18px; align-items: center; padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,.028); }
  .snd-layer .hd { grid-column: 1 / -1; display: flex; align-items: center; gap: 10px; min-width: 0; }
  .snd-layer .no { flex: none; width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; font: 700 10px var(--f-mono); color: var(--acc); border: 1px solid rgba(var(--acc-rgb),.5); }
  .snd-layer .hd b { font-size: 13px; white-space: nowrap; } .snd-layer .hd small { flex: 1; min-width: 0; color: var(--dim); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .snd-layer .tag { font: 700 9px var(--f-mono); letter-spacing: .1em; text-transform: uppercase; color: var(--acc); }
  .snd-kbw { position: relative; height: 34px; }
  .snd-kb { position: absolute; inset: 5px 0; border-radius: 4px; opacity: .2;
    background: repeating-linear-gradient(90deg, #fff 0 calc(100% / 52 - 1px), #000 calc(100% / 52 - 1px) calc(100% / 52)); }
  .snd-band { position: absolute; top: 5px; bottom: 5px; border-radius: 4px; background: rgba(var(--acc-rgb),.3); box-shadow: inset 0 0 0 1px rgba(var(--acc-rgb),.75); pointer-events: none; }
  .snd-kbw input[type=range] { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; background: none; -webkit-appearance: none; appearance: none; pointer-events: none; }
  .snd-kbw input[type=range]::-webkit-slider-runnable-track { height: 100%; background: none; }
  .snd-kbw input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; pointer-events: auto; width: 8px; height: 34px; border-radius: 3px; background: var(--acc); box-shadow: 0 0 8px rgba(var(--acc-rgb),.6); cursor: var(--cur-ew, ew-resize), ew-resize; }
  .snd-rng { display: flex; justify-content: space-between; font: 600 10px var(--f-mono); color: var(--dim); margin-top: 2px; }
  .snd-rng b { color: var(--muted); font-weight: 600; }
  .snd-vol { display: flex; align-items: center; gap: 8px; font-size: 11px; color: var(--muted); }
  .snd-vol input { flex: 1; min-width: 0; accent-color: var(--acc); }
  .snd-vol b { min-width: 36px; text-align: right; font: 600 11px var(--f-mono); color: var(--acc); }
  `;
  document.head.appendChild(css);

  /* ---------- имена и категории ---------- */
  const dec = s => { try { return decodeURIComponent(s); } catch (e) { return s; } };
  function pretty(file) {
    let n = dec(base(file)).replace(/\.sf2$/i, ''); const m = n.match(/[-_ ]*(?:JN)?v(\d+(?:[._]\d+)*)$/i), ver = m ? m[1].replace(/_/g, '.') : '';
    if (m) n = n.slice(0, m.index);
    return { n: n.replace(/_+/g, ' ').replace(/-(?=\S)/g, ' ').replace(/\s+/g, ' ').trim() || base(file), ver };
  }
  const CATS = [['all', 'Все звуки'], ['fav', '★ Избранное'], ['rec', 'Недавние'], 0,
    ['piano', 'Рояли'], ['keys', 'Клавишные'], ['guitar', 'Гитары и басы'], ['strings', 'Струнные'], ['winds', 'Духовые'], ['voice', 'Голос'],
    ['synth', 'Синтезаторы'], ['drums', 'Ударные'], ['misc', 'Разное'], ['sets', 'Наборы'], 0, ['mine', 'Моя папка']];
  const CATN = Object.fromEntries(CATS.filter(Boolean));
  // категория файла — по названию; наборы (General MIDI и подобные) — отдельно, их инструменты раскладываются по номеру
  const FILE_CAT = [['sets', /\bgm\b|_gm\b|general|\bgs\b|\bsgm|fuchs/i], ['piano', /piano|grand|steinway|fazioli|yamaha|salamander|chateau|headroom|upright|bosendorfer|bösendorfer|\bc5\b/i],
    ['keys', /rhodes|\beps?\b|keys|organ|wurli|clav|harpsi/i], ['guitar', /guitar|guits|nylon|steel|bass/i], ['voice', /choir|voice|vox/i], ['drums', /drum|timpani|perc|\bkit\b/i],
    ['strings', /string|violin|cello|harp\b|orchestra/i], ['winds', /flute|brass|sax|trumpet|horn|clarinet|oboe/i], ['synth', /synth|\bpad\b|\blead\b/i]];
  const fileCat = name => (FILE_CAT.find(([, re]) => re.test(dec(name))) || ['misc'])[0];
  const gmCat = (bank, p) => bank >= 120 ? 'drums' : p < 4 ? 'piano' : p < 24 ? 'keys' : p < 40 ? 'guitar' : p < 52 ? 'strings' : p < 55 ? 'voice' : p < 56 ? 'misc'
    : p < 80 ? 'winds' : p < 104 ? 'synth' : p < 112 ? 'misc' : p < 120 ? 'drums' : 'misc';
  const GM = ['Фортепиано', 'Хроматические', 'Органы', 'Гитары', 'Басы', 'Струнные', 'Ансамбли', 'Медные', 'Язычковые', 'Флейты', 'Синт-соло', 'Синт-пэды', 'Синт-эффекты', 'Этнические', 'Перкуссия', 'Эффекты'];
  // места под будущие встроенные звуки — видно, что будет в каждой категории
  const SOON = { piano: ['Концертный рояль', 'Пианино у окна', 'Мягкий рояль'], keys: ['Электропиано', 'Орган', 'Челеста', 'Клавесин'], guitar: ['Нейлоновая гитара', 'Акустический бас'],
    strings: ['Струнный ансамбль', 'Скрипка', 'Виолончель', 'Арфа'], winds: ['Флейта', 'Труба', 'Кларнет'], voice: ['Хор «а»', 'Шёпот'],
    synth: ['Космический пэд', 'Звёздная пыль', 'Пульсар'], drums: ['Литавры', 'Перкуссия'], misc: ['Музыкальная шкатулка', 'Колокольчики', 'Капли'], sets: ['Набор General MIDI'] };
  const presetsOf = sf => {
    const seen = new Set();
    return sf.phdr.slice(0, -1).filter(p => { const k = p.bank + ':' + p.preset; if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => a.bank - b.bank || a.preset - b.preset);
  };

  /* ---------- список инструментов в файлах (запоминается: путь → время изменения + пресеты) ---------- */
  const IK = 'pianostellar.sfidx';
  let IDX = {}; try { IDX = JSON.parse(localStorage.getItem(IK) || '{}') || {}; } catch (e) {}
  const saveIdx = () => { try { localStorage.setItem(IK, JSON.stringify(IDX)); } catch (e) {} };
  const remember = (path, list, t) => { IDX[path] = { t: t || (IDX[path] && IDX[path].t) || 0, p: list.map(p => [p.name.trim(), p.bank, p.preset]) }; saveIdx(); };

  /* ---------- загрузка ---------- */
  const SF = { files: null, scanning: false, busy: null, err: '', q: '', pq: '', size: 0, presets: [], listTop: 0, instTop: 0 };
  const fetchBuf = async url => {
    try { const r = await fetch(url); if (!r.ok) throw 0; return await r.arrayBuffer(); }
    catch (e) { return await new Promise((res, rej) => { const x = new XMLHttpRequest(); x.open('GET', url); x.responseType = 'arraybuffer'; x.onload = () => x.response ? res(x.response) : rej(new Error('пусто')); x.onerror = () => rej(new Error('файл не читается')); x.send(); }); }
  };
  function usePreset(p) {
    const regions = GlowPianoSound.regions(sound.sf, p.preset, p.bank);
    if (!regions.length) throw new Error('В инструменте нет доступных сэмплов');
    sound.allOff(true);
    sound.o.preset = p.preset; sound.o.bank = p.bank;
    sound.regions = regions;
    sound.set({ sfName: P.sfName || 'Salamander C5 Light', filterMode: P.sndFilterMode || 'realism' });
    if (SF.size < BIG) {                                               // сэмплы — заранее и понемногу, чтобы первая нота не ждала
      const ids = [...new Set(sound.regions.map(r => r.sample))], regs = sound.regions;
      const step = () => { if (sound.regions !== regs) return; const t0 = performance.now(); while (ids.length && performance.now() - t0 < 8) { const id = ids.shift(); for (const r of regs) if (r.sample === id) sound._buffer(r); } if (ids.length) setTimeout(step, 16); };
      step();
    }
    P.sfPreset = p.preset; P.sfBank = p.bank; save();
  }
  // path: '' — встроенный рояль; путь к файлу; или blob:/file: адрес (файл из браузера)
  async function openSf(path, name, want) {
    const key = path || '';
    SF.busy = key; SF.err = ''; refresh('neon');
    try {
      const url = !path ? BUILTIN : /^(blob:|file:)/.test(path) ? path : fileUrl(path);
      const buf = await fetchBuf(url), sf = GlowPianoSound.parse(buf);
      const list = presetsOf(sf); if (!list.length) throw new Error('в файле нет инструментов');
      sound.allOff(true); sound.sf = sf; sound.buffers.clear(); sound.o.url = url; sound.ready = true;
      SF.size = buf.byteLength; SF.presets = list; SF.pq = ''; SF.instTop = 0;
      const blob = /^blob:/.test(key);
      P.sfFile = blob ? '' : key; P.sfName = name || (path ? pretty(path).n : 'Salamander C5 Light');
      usePreset(list.find(p => want && p.preset === want.preset && p.bank === want.bank) || list[0]);
      if (!blob) { const f = (SF.files || []).find(x => x.path === key); remember(key, list, f && f.mtime); }
      if (path && !blob) P.sfRecent = [path].concat((P.sfRecent || []).filter(p => p !== path)).slice(0, 8);
      save();
    } catch (e) { SF.err = 'Не открылся: ' + (e.message || e); }
    SF.busy = null; refresh('neon');
  }
  // в фоне, по одному и только раз: небольшие файлы папки — ради списка их инструментов
  let idxBusy = false;
  function idxNext() {
    if (idxBusy || !SF.files) return;
    const f = SF.files.find(x => x.size && x.size <= IDX_MAX && !(IDX[x.path] && IDX[x.path].t === x.mtime)); if (!f) return;
    idxBusy = true;
    (window.requestIdleCallback || (fn => setTimeout(fn, 400)))(async () => {
      if (SF.busy != null) { idxBusy = false; setTimeout(idxNext, 2000); return; }
      try { remember(f.path, presetsOf(GlowPianoSound.parse(await fetchBuf(fileUrl(f.path)))), f.mtime); }
      catch (e) { IDX[f.path] = { t: f.mtime, p: [] }; saveIdx(); }
      idxBusy = false;
      if (SF.files.some(x => x.size && x.size <= IDX_MAX && !(IDX[x.path] && IDX[x.path].t === x.mtime))) setTimeout(idxNext, 800);
      else refresh('neon');                                              // всё прочитано — категории пополнились
    }, { timeout: 4000 });
  }
  async function scan() {
    if (!A || !P.sfDir) return; SF.scanning = true; refresh('neon');
    try { SF.files = await A.scan(P.sfDir, ['.sf2']); } catch (e) { SF.files = []; SF.err = 'Папка не читается'; }
    SF.scanning = false; refresh('neon'); idxNext();
  }
  async function pickDir() { const [d] = await A.open({ dir: true, title: 'Папка с SoundFont (.sf2)' }); if (!d) return; P.sfDir = d; save(); SF.files = null; scan(); }
  async function pickFile() {
    if (A) { const [p] = await A.open({ title: 'SoundFont', filters: [{ name: 'SoundFont 2', extensions: ['sf2'] }] }); if (p) openSf(p); return; }
    const f = await X.pickLocal('.sf2'); if (f) openSf(URL.createObjectURL(f), pretty(f.name).n);
  }
  // при запуске — последний выбранный звук (встроенный уже загружен страницей)
  if (P.sfFile) sound.loaded.then(() => openSf(P.sfFile, P.sfName, { preset: P.sfPreset, bank: P.sfBank }), () => {});
  else sound.loaded.then(() => { if (sound.sf) { SF.presets = presetsOf(sound.sf); remember('', SF.presets); } }, () => {});
  if (A && P.sfDir) setTimeout(scan, 4000);                            // папку — после старта, чтобы не мешать загрузке

  // диапазон основного звука: ноты вне его не звучат (картинка остаётся)
  const no0 = sound.noteOn.bind(sound);
  sound.noteOn = (m, v, o) => (m < P.sfLo || m > P.sfHi) ? undefined : no0(m, v, o);

  /* ---------- что показывать ---------- */
  const curKey = () => /^blob:/.test(sound.o.url || '') ? null : P.sfFile || '';
  const curPreset = () => SF.presets.find(p => p.preset === sound.o.preset && p.bank === sound.o.bank);
  const ikey = i => i.path + '#' + i.bank + ':' + i.preset;
  const isFav = k => (P.sfFav || []).includes(k);
  function allFiles() {
    const files = [{ kind: 'file', path: '', name: 'Salamander C5 Light', ver: '', size: 24241012, dir: 'встроенный · Yamaha C5, CC BY-NC', cat: 'piano', builtin: true }];
    const seen = new Set();
    const add = (path, size, dir, mtime) => { if (seen.has(path)) return; seen.add(path); const p = pretty(path); files.push({ kind: 'file', path, name: p.n, ver: p.ver, size, dir, mtime, cat: fileCat(base(path)) }); };
    (SF.files || []).forEach(f => add(f.path, f.size, f.dir, f.mtime));
    (P.sfRecent || []).forEach(p => add(p, 0, 'недавние'));
    return files;
  }
  function instsOf(f) {
    const e = IDX[f.path]; if (!e || !e.p || e.p.length < 2) return [];
    const gm = f.cat === 'sets' || e.p.length >= 100;
    return e.p.map(([n, b, p]) => ({ kind: 'inst', path: f.path, set: f.name, name: n || 'Без имени', bank: b, preset: p, cat: gm ? gmCat(b, p) : f.cat }));
  }
  function entries(cat, files, insts) {
    if (cat === 'all') return files;
    if (cat === 'mine') return files.filter(f => !f.builtin);
    if (cat === 'rec') return (P.sfRecent || []).map(p => files.find(f => f.path === p)).filter(Boolean);
    if (cat === 'fav') return files.filter(f => isFav(f.path)).concat(insts.filter(i => isFav(ikey(i))));
    return files.filter(f => f.cat === cat).concat(insts.filter(i => i.cat === cat));
  }
  const sorter = () => P.sfSort === 'size' ? (a, b) => (b.size || 0) - (a.size || 0) : P.sfSort === 'new' ? (a, b) => (b.mtime || 0) - (a.mtime || 0) : (a, b) => a.name.localeCompare(b.name, 'ru');

  /* ---------- строки ---------- */
  function starBtn(k) {
    const on = isFav(k), s = el('button', 'snd-star' + (on ? ' on' : ''), '★'); s.title = on ? 'Убрать из избранного' : 'В избранное';
    s.onclick = e => { e.stopPropagation(); P.sfFav = on ? P.sfFav.filter(x => x !== k) : (P.sfFav || []).concat(k); save(); renderSheet(); };
    return s;
  }
  function fileRow(f) {
    const on = curKey() === f.path && SF.busy == null, r = el('div', 'snd-row' + (on ? ' on' : '') + (SF.busy === f.path ? ' busy' : ''));
    const sub = [f.builtin ? '' : CATN[f.cat], f.ver ? 'v' + f.ver : '', (IDX[f.path] && IDX[f.path].p.length > 1) ? IDX[f.path].p.length + ' инстр.' : '', f.dir || ''].filter(Boolean).join(' · ');
    r.append(starBtn(f.path), el('div', '', '<b>' + esc(f.name) + '</b><small>' + esc(sub) + '</small>'),
      el('span', 'm', on ? 'играет' : f.size ? mb(f.size) + (f.size >= BIG ? ' · большой' : '') : ''));
    r.onclick = () => { if (SF.busy == null && !on) openSf(f.path, f.builtin ? '' : f.name); };
    return r;
  }
  function instRow(i) {
    const on = curKey() === i.path && sound.o.preset === i.preset && sound.o.bank === i.bank && SF.busy == null;
    const r = el('div', 'snd-row' + (on ? ' on' : '') + (SF.busy === i.path ? ' busy' : ''));
    r.append(starBtn(ikey(i)), el('div', '', '<b>' + esc(i.name) + '</b><small>из «' + esc(i.set) + '» · №' + (i.preset + 1) + (i.bank ? ' · банк ' + i.bank : '') + '</small>'), el('span', 'm', on ? 'играет' : ''));
    r.onclick = () => { if (SF.busy != null || on) return; if (curKey() === i.path) { usePreset(i); renderSheet(); } else openSf(i.path, i.set, i); };
    return r;
  }
  const soonRow = n => { const r = el('div', 'snd-row soon'); r.append(el('span', 'snd-star', '★'), el('div', '', '<b>' + esc(n) + '</b><small>встроенный звук · скоро</small>'), el('span', 'm', '')); return r; };

  /* ---------- окно ---------- */
  function filterBar(q) {
    const bar = el('div', 'snd-flt');
    const hd = el('div', 'snd-flt-hd');
    hd.append(el('span', 'lbl', 'Режим фильтра и обработки звука'));
    const pr = sound.activeProfile ? sound.activeProfile() : null;
    let info = '';
    if (pr) {
      const parts = [];
      if (pr.boost != null) parts.push('gain ' + pr.boost.toFixed(2) + '×');
      if (pr.velCurve != null) parts.push('vel ' + pr.velCurve.toFixed(2));
      if (pr.velFilter) parts.push('динам. фильтр');
      if (pr.restrike != null) parts.push('переход ' + Math.round(pr.restrike * 1000) + ' мс');
      if (pr.modEnv) parts.push('ModEnv');
      if (pr.keyPan) parts.push('стерео');
      if (pr.bodyRes) parts.push('резонанс деки');
      if (pr.comp) parts.push('Comp');
      if (pr.normAtt && sound.regions && sound.regions._minAtt > 200) parts.push('выравн. −' + Math.round((sound.regions._minAtt - 60) / 10) + ' дБ');
      info = parts.join(' · ');
    }
    hd.append(el('span', 'info', esc(info)));
    const seg = el('div', 'seg');
    const modes = [
      ['realism', 'Максимум реализма', 'Живая динамика, яркость от удара, плавные повторы, резонанс деки и стерео'],
      ['auto', 'Подходящий для SF2', 'Индивидуальная настройка под выбранный файл (ModEnv, защита Q, баланс)'],
      ['current', 'Как было (SalC5)', 'Точная изначальная обработка встроенного Salamander C5 Light'],
      ['original', 'Оригинал SF2', 'Чистый звук файла без окраски и компрессора, только защита от клипа']
    ];
    const cur = P.sndFilterMode || 'realism';
    for (const [id, label, sub] of modes) {
      const b = el('button', cur === id ? 'on' : '', '<b>' + esc(label) + '</b><small>' + esc(sub) + '</small>');
      b.onclick = () => { P.sndFilterMode = id; P.sndRealism = id === 'realism'; sound.set({ filterMode: id, sfName: P.sfName || 'Salamander C5 Light' }); save(); renderSheet(); };
      seg.append(b);
    }
    bar.append(hd, seg);
    q.append(bar);
  }
  function topBar(q) {
    const p = curPreset(), c = el('div', 'snd-top');
    const name = SF.busy != null ? 'Загрузка…' : (P.sfName || 'Salamander C5 Light');
    const inst = SF.busy == null && p && SF.presets.length > 1 ? esc(p.name.trim()) : '';
    c.append(el('div', 't', '<span class="k">Сейчас играет' + (P.soundOn ? '' : ' · звук выключен') + '</span><div><b>' + esc(name) + '</b>' + (inst ? ' <small>· ' + inst + '</small>' : '') + '</div>'),
      btn('Эффекты звука →', () => { openSec('settings'); cat = 'sound'; renderSheet(); }));
    q.append(c);
    filterBar(q);
    if (SF.err) q.append(el('div', 'snd-err', esc(SF.err)));
  }
  function mainBlock(q) {
    const files = allFiles(), insts = files.flatMap(instsOf);
    // слева — категории со счётчиками
    const rail = el('nav', 'snd-rail');
    CATS.forEach(c => {
      if (!c) { rail.append(el('hr')); return; }
      const n = entries(c[0], files, insts).length, b = el('button', (P.sfCat === c[0] && !SF.q ? 'on' : '') + (n ? '' : ' none'), '<span>' + c[1] + '</span><em>' + (n || '') + '</em>');
      b.onclick = () => { P.sfCat = c[0]; SF.q = ''; SF.listTop = 0; save(); renderSheet(); };
      rail.append(b);
    });
    // справа — поиск, сортировка, папка, список
    const col = el('div', 'snd-col');
    const inp = Object.assign(el('input', 'px-input'), { type: 'search', placeholder: 'Найти звук или инструмент…', value: SF.q });
    const sel = el('select'); [['name', 'По имени'], ['size', 'По размеру'], ['new', 'Новые сначала']].forEach(([v, n]) => sel.add(new Option(n, v))); sel.value = P.sfSort;
    sel.onchange = () => { P.sfSort = sel.value; save(); renderSheet(); };
    const tools = el('div', 'snd-tools'); tools.append(inp, sel);
    const dir = el('div', 'snd-dir');
    if (A) dir.append(el('span', '', P.sfDir ? esc(P.sfDir) + (SF.files ? ' · ' + SF.files.length + ' файлов' : SF.scanning ? ' · ищу…' : '') : 'Своя папка с .sf2 — покажу все звуки из неё и вложенных папок'),
      btn(P.sfDir ? 'Папка…' : 'Выбрать папку…', pickDir, P.sfDir ? '' : 'acc'), P.sfDir ? btn(SF.scanning ? 'Ищу…' : 'Обновить', scan) : null, btn('Файл…', pickFile));
    else dir.append(el('span', '', 'Свои .sf2 — по одному файлу'), btn('Открыть файл…', pickFile, 'acc'));
    const vst = btn('VST3', () => {}); vst.disabled = true; vst.title = 'Плагины VST3 — скоро'; dir.append(vst);
    const list = el('div', 'snd-list');
    const fill = () => {
      list.innerHTML = '';
      const qq = SF.q.trim().toLowerCase(), grp = t => list.append(el('div', 'snd-grp', t));
      if (qq) {
        const F = files.filter(f => (f.name + ' ' + base(f.path)).toLowerCase().includes(qq)), I = insts.filter(i => (i.name + ' ' + i.set).toLowerCase().includes(qq)).slice(0, 200);
        if (F.length) { grp('Файлы'); F.sort(sorter()).forEach(f => list.append(fileRow(f))); }
        if (I.length) { grp('Инструменты в наборах'); I.sort((a, b) => a.name.localeCompare(b.name)).forEach(i => list.append(instRow(i))); }
        if (!F.length && !I.length) list.append(el('div', 'px-dim', 'Ничего не найдено'));
        return;
      }
      const E = entries(P.sfCat, files, insts), F = E.filter(e => e.kind === 'file').sort(sorter()), I = E.filter(e => e.kind === 'inst').sort((a, b) => a.name.localeCompare(b.name));
      if (F.length && I.length) grp('Файлы');
      F.forEach(f => list.append(fileRow(f)));
      if (I.length) { grp('Инструменты из наборов'); I.forEach(i => list.append(instRow(i))); }
      if (SOON[P.sfCat]) { grp('Встроенные — скоро'); SOON[P.sfCat].forEach(n => list.append(soonRow(n))); }
      if (!E.length && !SOON[P.sfCat]) list.append(el('div', 'px-dim', P.sfCat === 'fav' ? 'Нажми ★ у звука или инструмента — он появится здесь.' : P.sfCat === 'mine' ? 'Выбери папку с .sf2 — её звуки появятся здесь.' : 'Пока пусто'));
    };
    inp.oninput = () => { SF.q = inp.value; SF.listTop = 0; rail.querySelectorAll('button').forEach(b => b.classList.toggle('on', !SF.q && b.textContent.startsWith(CATN[P.sfCat]))); fill(); };
    list.onscroll = () => { SF.listTop = list.scrollTop; };
    fill(); col.append(tools, dir, list);
    q.append(rail, col);
    requestAnimationFrame(() => { list.scrollTop = SF.listTop; });
    if (A && P.sfDir && !SF.files && !SF.scanning) scan();
  }
  function instBlock(q) {
    const L0 = SF.presets; if (L0.length < 2 || SF.busy != null) return;
    q.append(el('div', 'snd-h', 'Инструменты в файле <b>' + esc(P.sfName) + '</b> ' + L0.length));
    const inp = Object.assign(el('input', 'px-input'), { type: 'search', placeholder: 'Найти инструмент в этом файле…', value: SF.pq });
    const list = el('div', 'snd-list short'), gm = L0.length > 16 && L0.some(p => p.bank === 0 && p.preset > 8);
    const fill = () => {
      const qq = SF.pq.trim().toLowerCase(); list.innerHTML = ''; let g0 = null;
      L0.filter(p => !qq || p.name.toLowerCase().includes(qq)).forEach(p => {
        const g = !gm ? null : p.bank >= 120 ? 'Ударные установки' : p.bank > 0 ? 'Банк ' + p.bank : GM[p.preset >> 3];
        if (g && g !== g0 && !qq) { g0 = g; list.append(el('div', 'snd-grp', esc(g))); }
        const i = { path: curKey(), set: P.sfName, name: p.name.trim() || 'Без имени', bank: p.bank, preset: p.preset };
        const r = instRow(i); r.querySelector('small').textContent = '№' + (p.preset + 1) + (p.bank ? ' · банк ' + p.bank : '');   // файл и так назван в заголовке
        if (curKey() == null) r.querySelector('.snd-star').style.visibility = 'hidden';
        list.append(r);
      });
    };
    inp.oninput = () => { SF.pq = inp.value; fill(); };
    list.onscroll = () => { SF.instTop = list.scrollTop; };
    fill(); q.append(inp, list);
    requestAnimationFrame(() => { list.scrollTop = SF.instTop; });
  }
  // слой: мини-клавиатура с полосой диапазона (её края тянутся), громкость справа
  const pos = m => (m - 21) / 87 * 100;
  function rangeCtl(lo, hi, live) {
    const box = el('div'), w = el('div', 'snd-kbw'), band = el('div', 'snd-band'), lab = el('div', 'snd-rng');
    const a = Object.assign(el('input'), { type: 'range', min: 21, max: 108, step: 1, value: lo }), b = Object.assign(el('input'), { type: 'range', min: 21, max: 108, step: 1, value: hi });
    const draw = () => { const l = +a.value, h = +b.value; band.style.left = pos(l) + '%'; band.style.width = (pos(h) - pos(l)) + '%'; lab.innerHTML = '<span>Диапазон</span><b>' + noteName(l) + ' – ' + noteName(h) + (l === 21 && h === 108 ? ' · все клавиши' : '') + '</b>'; };
    if (live) {
      a.oninput = () => { if (+a.value > +b.value - 1) a.value = +b.value - 1; draw(); live(+a.value, +b.value, false); };
      b.oninput = () => { if (+b.value < +a.value + 1) b.value = +a.value + 1; draw(); live(+a.value, +b.value, false); };
      a.onchange = b.onchange = () => live(+a.value, +b.value, true);
      w.ondblclick = () => { a.value = 21; b.value = 108; draw(); live(21, 108, true); };
      w.title = 'Тяни края полосы. Двойной щелчок — все клавиши';
    }
    w.append(el('div', 'snd-kb'), band, a, b); box.append(w, lab); draw();
    return box;
  }
  function volCtl(v, live) {
    const d = el('div', 'snd-vol'), i = Object.assign(el('input'), { type: 'range', min: 0, max: 1, step: .05, value: v }), o = el('b', '', Math.round(v * 100) + '%');
    i.oninput = () => { o.textContent = Math.round(i.value * 100) + '%'; live && live(+i.value); };
    d.append(el('span', '', 'Громкость'), i, o); return d;
  }
  function maxNoteCtl(v, live) {
    const fmt = x => x > 0 ? (+x).toFixed(x % 1 ? 1 : 0) + ' с' : 'выкл';
    const d = el('div', 'snd-vol'), i = Object.assign(el('input'), { type: 'range', min: 0, max: 15, step: .5, value: v || 0 }), o = el('b', '', fmt(v || 0));
    d.title = 'Через сколько секунд после нажатия звук ноты сам плавно пропадёт (0 — без предела)';
    i.oninput = () => { o.textContent = fmt(+i.value); live && live(+i.value); };
    d.append(el('span', '', 'Гаснуть через'), i, o); return d;
  }
  function layersBlock(q) {
    q.append(el('div', 'snd-h', 'Слои — как звучит'));
    const p = curPreset(), L1 = el('div', 'snd-layer');
    const hd = el('div', 'hd', '<span class="no">1</span><b>' + esc(P.sfName || 'Salamander C5 Light') + '</b><small>' + (p && SF.presets.length > 1 ? esc(p.name.trim()) : '') + '</small><span class="tag">основной</span>');
    hd.append(btn(P.soundOn ? 'Звук вкл' : 'Звук выкл', () => { P.soundOn = !P.soundOn; applyPrefs(); save(); renderSheet(); }, P.soundOn ? 'on' : 'warn'));
    L1.append(hd, rangeCtl(P.sfLo, P.sfHi, (l, h, done) => { P.sfLo = l; P.sfHi = h; if (done) save(); }),
      volCtl(P.soundVol, v => { P.soundVol = v; applyPrefs(); save(); }),
      maxNoteCtl(P.sndMaxNote, v => { P.sndMaxNote = v; applyPrefs(); save(); }));
    q.append(L1);
    q.append(el('div', 'snd-l2', '<span class="no">2</span><span><b>Второй слой — скоро.</b> Например, струнные над роялем: свой диапазон и громкость у каждого.</span>'));
  }
  function soundsPanel(q) {
    topBar(q);
    const grid = el('div', 'snd-grid'), side = el('div', 'snd-side');
    mainBlock(grid); grid.append(side);
    instBlock(side); layersBlock(side);
    q.append(grid);
  }
  Object.assign(SECTIONS.neon, { panel: true, tabs: [], quick: soundsPanel });
  const rs0 = renderSheet;
  renderSheet = function () { $('sheet').classList.toggle('sndmode', sec === 'neon'); return rs0.apply(this, arguments); };
  X.sounds = { open: openSf, state: SF, index: IDX };
})();

/* ═════════════════════════════ Верхняя панель, Орбита, Sheets, Guide (glow-hub) ═════════════════════════════ */
/* glow-hub.js — единый вид верхней панели PianoStellar (своё, не копия PianoGlow):
   «Орбита» (Mode, F2) — хаб игр: категории, карточки-созвездия, экран каждой игры, задание дня, звёзды за рекорды;
   две новые рабочие игры («Абсолютный слух», «Эхо созвездия»), остальные — макеты «скоро» с планом;
   у остальных разделов — полоска-подзаголовок и вкладки внутри окна, недостающее — пунктирными карточками «скоро»;
   новые разделы: Sheets (F5) — плавающее окно для PDF и картинок с нотами, Guide (F12) — справка, клавиши, карта разделов.
   Подключается после glow-plus-panels.js (берёт из него игры: window.__plus.gm). */
(() => {
  'use strict';
  const X = window.__plus; if (!X || !X.gm) return;
  const { A, el, btn, esc, fmtDur, noteName, fileUrl, base, isOpen, refresh, BLKN } = X;
  const { GAMES, g, award, startGame, playSnd, rnd, pick, getBest } = X.gm;
  const NEW = { apRange: 'oct', apWhite: true, apOct: false, apRef: false, emPool: 'pent', emSpeed: 1, emStrict: false, hubWant: [], dailyGoal: 10, viewRect: null, viewOp: 1, viewBehind: false, viewLast: '' };
  for (const k in NEW) { PDEF[k] = JSON.parse(JSON.stringify(NEW[k])); if (!(k in P)) P[k] = JSON.parse(JSON.stringify(NEW[k])); }
  const row = (...kids) => { const r = el('div', 'px-row'); kids.forEach(k => k && r.append(k)); return r; };
  const sec4 = (title, fill, cls = '') => { const s = el('div', 'sec ' + cls); s.innerHTML = '<h4>' + title + '</h4>'; if (fill) fill(s); return s; };
  const save = () => { try { savePrefs(); } catch (e) {} };

  /* ---------- стили ---------- */
  const css = document.createElement('style');
  css.textContent = `
  .sheetw.hubmode { width: 900px; }
  /* спокойнее: меньше рамок и значков, тот же порядок и те же элементы.
     карточки — без обводки, на лёгком фоне; кнопка сброса ↺ — только у строки под мышью; пилюли без рамки, пока не выбраны */
  .sheetw .sec { border-color: transparent; background: rgba(255,255,255,.028); }
  .sheetw .sec.hb-soon, .stg-cards .sec.soon { background: rgba(255,255,255,.014); }
  .stg-cards .sec.soon { opacity: .62; }
  .gps-rst { opacity: 0; transition: opacity .15s; }
  .gps-row:hover .gps-rst, .gps-rst:focus-visible { opacity: .75; }
  .sheetw .pill:not(.on) { border-color: transparent; background: rgba(255,255,255,.045); }
  .sheetw .pill.on { box-shadow: none; }
  .sheetw .px-btn:not(.on):not(.acc):not(.warn) { border-color: transparent; background: rgba(255,255,255,.05); }
  .soon-tag { background: none; padding: 0; color: var(--dim); opacity: .8; }
  .stg-note { border-style: solid; border-color: transparent; background: rgba(255,255,255,.025); }
  .sheetw .hb-tool { border-style: solid; border-color: transparent; background: rgba(255,255,255,.025); }
  .sheetw .hb-tool.go { border-color: rgba(var(--acc-rgb),.3); }
  .sheetw .hb-plan span { border: 0; background: rgba(255,255,255,.04); }
  .sheetw .hb-tool:not(.go) b { color: var(--muted); font-weight: 600; }
  /* пояснения в настройках (подпись без кнопок под ней) — мельче и тише, названия групп — как были */
  .stg-cards .lbl:not(:has(+ .pills)) { font-size: 10.5px; line-height: 1.4; color: var(--dim); }
  .hb-bar, .hb-cols, .hb-head, .hb-play, .hb-off, #quick > .sec, #quick > .px-dim { flex: none; }
  /* Орбита: шапка в одну строку */
  .hb-bar { display: flex; align-items: center; gap: 14px; padding: 2px 2px 0; }
  .hb-bar h2 { margin: 0; font: 600 26px/1 'Cormorant Garamond', Georgia, serif; letter-spacing: .5px; background: linear-gradient(90deg, var(--acc), var(--lav)); -webkit-background-clip: text; background-clip: text; color: transparent; }
  .hb-bar .hb-meta { flex: 1; min-width: 0; font: 600 10.5px var(--f-mono); color: var(--dim); letter-spacing: .03em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hb-goal { display: flex; align-items: center; gap: 8px; padding: 4px 12px 4px 5px; border-radius: 20px; border: 1px solid transparent; background: rgba(255,255,255,.035); color: inherit; text-align: left; transition: border-color .15s; }
  .hb-goal:hover { border-color: rgba(var(--acc-rgb),.35); }
  .hb-goal svg { width: 30px; height: 30px; transform: rotate(-90deg); flex: none; }
  .hb-goal i { display: block; font: 700 8.5px var(--f-mono); font-style: normal; letter-spacing: .14em; text-transform: uppercase; color: var(--acc); }
  .hb-goal b { display: block; font: 700 11.5px var(--f-mono); color: var(--txt); }
  /* все категории колонками */
  .hb-cols { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px; align-items: start; }
  .hb-col { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .hb-ch { display: flex; align-items: baseline; justify-content: space-between; padding: 0 4px 4px; border-bottom: 1px solid rgba(var(--hue-rgb),.3);
    font: 700 10px var(--f-mono); letter-spacing: .12em; text-transform: uppercase; color: rgb(var(--hue-rgb)); }
  .hb-ch span { font-weight: 600; letter-spacing: 0; color: var(--dim); }
  .hb-tile { position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 3px; padding: 8px 10px 8px; border-radius: 10px; border: 1px solid rgba(255,255,255,.06);
    background: rgba(255,255,255,.028); color: var(--txt); text-align: left; transition: border-color .15s, background .15s; }
  .hb-tile:hover { border-color: rgba(var(--hue-rgb),.55); background: rgba(var(--hue-rgb),.07); }
  .hb-tsky { position: absolute; inset: 0; opacity: .32; pointer-events: none; -webkit-mask-image: linear-gradient(90deg, transparent 25%, #000); mask-image: linear-gradient(90deg, transparent 25%, #000); }
  .hb-tsky svg { width: 100%; height: 100%; display: block; }
  .hb-tile:hover .tw { animation: hbTw 1.4s ease-in-out infinite alternate; } @keyframes hbTw { to { opacity: .3; } }
  .hb-tile > b, .hb-tile > small, .hb-tf { position: relative; }
  .hb-tile > b { font-size: 12px; font-weight: 700; line-height: 1.25; }
  .hb-tile > b em { font: 700 8.5px var(--f-mono); font-style: normal; letter-spacing: .08em; text-transform: uppercase; color: rgb(var(--hue-rgb)); vertical-align: 1px; }
  .hb-tile > b em.soon { color: var(--dim); } .hb-tile > b em.online { color: #fcd34d; } .hb-tile > b em.new { color: var(--acc); }
  .hb-tile > small { color: var(--dim); font-size: 10.3px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .hb-tile.soon { background: rgba(255,255,255,.014); border-style: dashed; border-color: rgba(255,255,255,.08); }
  .hb-tile.soon > b { color: var(--muted); font-weight: 600; } .hb-tile.soon .hb-tsky { opacity: .2; }
  .hb-tf { display: flex; align-items: center; gap: 6px; font: 600 10px var(--f-mono); color: var(--muted); }
  .hb-stars { letter-spacing: 1px; color: rgba(255,255,255,.16); font-size: 11px; } .hb-stars i { font-style: normal; color: rgb(var(--hue-rgb)); text-shadow: 0 0 6px rgba(var(--hue-rgb),.75); }
  /* экран игры: низкая шапка, ниже две колонки — игра и настройки */
  .hb-head { display: flex; align-items: center; gap: 12px; padding: 6px 8px; border-radius: 10px; background: radial-gradient(100% 200% at 0 0, rgba(var(--hue-rgb),.14), transparent 60%), rgba(255,255,255,.02); }
  .hb-head h3 { margin: 0; font: 600 21px/1.1 'Cormorant Garamond', Georgia, serif; color: var(--txt); white-space: nowrap; }
  .hb-head small { color: rgb(var(--hue-rgb)); font: 700 9.5px var(--f-mono); letter-spacing: .14em; text-transform: uppercase; white-space: nowrap; }
  .hb-head .hb-art { flex: 1; min-width: 0; height: 34px; opacity: .8; -webkit-mask-image: linear-gradient(90deg, transparent, #000 40%); mask-image: linear-gradient(90deg, transparent, #000 40%); }
  .hb-head .hb-art svg { width: 100%; height: 100%; display: block; }
  .hb-play { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: start; }
  .hb-play > .sec + .sec .pills { gap: 4px; } .hb-play > .sec + .sec .pill { padding: 3px 8px; font-size: 11px; }
  .hb-play > .sec + .sec .lbl { margin-top: 2px; }
  .hb-play > .sec:only-child { grid-column: 1 / -1; }
  .hb-play > .hb-prev { height: auto; min-height: 230px; align-self: stretch; }
  .sec.hb-soon { border-style: dashed; border-color: rgba(255,255,255,.13); background: rgba(255,255,255,.012); }
  .hb-plan { display: flex; flex-wrap: wrap; gap: 5px; } .hb-plan span { padding: 3px 8px; border-radius: 6px; border: 1px dashed rgba(255,255,255,.15); color: var(--muted); font-size: 11px; }
  .hb-plan span::before { content: '◇ '; color: var(--dim); }
  .hb-prev { position: relative; height: 150px; border-radius: 10px; overflow: hidden; background: rgba(0,0,0,.35); border: 1px solid var(--line); }
  .hb-prev > svg { position: absolute; inset: 0; width: 100%; height: 100%; opacity: .7; }
  .hb-prev .hud { position: absolute; left: 10px; top: 10px; display: flex; gap: 6px; } .hb-prev .hud span { padding: 2px 7px; border-radius: 5px; background: rgba(0,0,0,.5); border: 1px solid var(--line); font: 600 10px var(--f-mono); color: var(--dim); }
  .hb-prev em { position: absolute; left: 50%; top: 50%; transform: translate(-50%,-50%); font: 700 11px var(--f-mono); font-style: normal; letter-spacing: .3em; color: var(--muted);
    background: rgba(0,0,0,.6); padding: 5px 12px; border-radius: 20px; border: 1px solid var(--line-hi); white-space: nowrap; }
  .hb-tools { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 7px; }
  .hb-tool { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 9px; border: 1px dashed rgba(255,255,255,.14); background: rgba(255,255,255,.015); color: var(--txt); text-align: left; }
  .hb-tool b { font-size: 11.5px; } .hb-tool small { color: var(--dim); font-size: 10.3px; line-height: 1.35; }
  .hb-tool.go { border-style: solid; border-color: rgba(var(--acc-rgb),.35); } .hb-tool.go:hover { background: rgba(var(--acc-rgb),.08); }
  .hb-room { display: grid; grid-template-columns: 1fr auto auto auto; gap: 10px; align-items: center; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--line); background: rgba(255,255,255,.02); opacity: .55; }
  .hb-room b { font-size: 12px; } .hb-room small { display: block; color: var(--dim); font-size: 10px; } .hb-room span { font: 600 10.5px var(--f-mono); color: var(--muted); }
  .hb-off { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 8px; background: rgba(252,211,77,.06); border: 1px solid rgba(252,211,77,.22); color: #fde68a; font-size: 11.5px; }
  .hb-off i { width: 8px; height: 8px; border-radius: 50%; background: #fcd34d; box-shadow: 0 0 8px #fcd34d; flex: none; }
  .hb-ach { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
  .hb-ach div { padding: 8px 10px; border-radius: 9px; border: 1px solid var(--line); background: rgba(255,255,255,.02); display: flex; flex-direction: column; gap: 3px; }
  .hb-ach div.on { border-color: rgba(var(--acc-rgb),.45); background: rgba(var(--acc-rgb),.07); box-shadow: 0 0 14px rgba(var(--acc-rgb),.08); }
  .hb-ach b { font-size: 12px; } .hb-ach div.on b::before { content: '✦ '; color: var(--acc); } .hb-ach small { color: var(--dim); font-size: 10.3px; }
  .hb-ach .bar { height: 3px; border-radius: 2px; background: rgba(255,255,255,.07); overflow: hidden; } .hb-ach .bar i { display: block; height: 100%; background: linear-gradient(90deg, var(--acc), var(--lav)); }
  .hb-keys { display: grid; grid-template-columns: auto 1fr; gap: 5px 12px; align-items: center; font-size: 11.5px; color: var(--muted); }
  .hb-keys kbd { justify-self: start; font: 600 10px var(--f-mono); padding: 2px 6px; border-radius: 4px; background: rgba(255,255,255,.07); color: var(--txt); white-space: nowrap; }
  .hb-steps { counter-reset: st; display: flex; flex-direction: column; gap: 7px; }
  .hb-steps div { counter-increment: st; display: flex; gap: 10px; align-items: flex-start; font-size: 11.5px; color: var(--muted); line-height: 1.45; }
  .hb-steps div::before { content: counter(st); flex: none; width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; font: 700 10px var(--f-mono); color: var(--acc); border: 1px solid rgba(var(--acc-rgb),.45); }
  .hb-steps b { color: var(--txt); }
  .hb-map { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 6px; }
  .hb-map button { display: flex; align-items: center; gap: 9px; padding: 7px 10px; border-radius: 8px; border: 1px solid var(--line); background: rgba(255,255,255,.02); color: var(--txt); text-align: left; }
  .hb-map button:hover { border-color: rgba(var(--acc-rgb),.45); background: rgba(var(--acc-rgb),.06); }
  .hb-map .ic { width: 16px; height: 16px; color: var(--acc); flex: none; } .hb-map span { flex: 1; min-width: 0; } .hb-map b { display: block; font-size: 12px; } .hb-map small { color: var(--dim); font-size: 10.3px; }
  .hb-map kbd { font: 600 10px var(--f-mono); padding: 2px 5px; border-radius: 4px; background: rgba(255,255,255,.06); color: var(--muted); }
  .di.on-win { color: var(--acc); background: rgba(var(--acc-rgb),.1); box-shadow: inset 0 0 0 1px rgba(var(--acc-rgb),.3); }
  .di.on-win kbd { background: rgba(var(--acc-rgb),.2); color: var(--acc); }
  /* верхняя панель, когда кнопкам тесно (меряется по-настоящему, с учётом масштаба интерфейса — dockFit):
     1 — плотнее, у Guide только значок; 2 — без подписей клавиш; 3 — только значки (клавиши работают всегда) */
  body.dk-l1 .dk .di { padding: 0 9px; gap: 6px; } body.dk-l1 .dk { gap: 3px; } body.dk-l1 .di[data-sec="guide"] span { display: none; }
  body.dk-l2 .dk .di kbd { display: none; }
  body.dk-l3 .dk.main .di span, body.dk-l3 .di[data-sec="stats"] span { display: none; } body.dk-l3 .dk .di { padding: 0 10px; }
  /* Sheets — окно для PDF и картинок с нотами */
  .hb-view { position: absolute; z-index: 19; left: 60px; top: 90px; width: 520px; height: 560px; display: flex; flex-direction: column; border-radius: 14px; overflow: hidden;
    background: rgba(12,13,17,.94); border: 1px solid rgba(255,255,255,.12); box-shadow: 0 24px 70px rgba(0,0,0,.6); backdrop-filter: blur(14px); }
  .hb-view.behind { z-index: 1; }
  .hb-view header { display: flex; align-items: center; gap: 10px; padding: 9px 10px 9px 14px; border-bottom: 1px solid var(--line); background: rgba(255,255,255,.02); cursor: var(--cur-move), move; touch-action: none; flex: none; }
  .hb-view header .ic { width: 15px; height: 15px; color: var(--acc); } .hb-view header span { flex: 1; min-width: 0; font-size: 13px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hb-view header em { font: 600 10px var(--f-mono); font-style: normal; padding: 2px 6px; border-radius: 4px; background: rgba(255,255,255,.06); color: var(--muted); }
  .hb-view header button { border: 0; background: none; color: var(--muted); font-size: 14px; padding: 2px 6px; } .hb-view header button:hover { color: var(--acc); }
  .hb-vbar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 7px 10px; border-bottom: 1px solid var(--line); background: rgba(0,0,0,.25); flex: none; }
  .hb-vbar input[type=range] { width: 80px; accent-color: var(--acc); }
  .hb-vbody { flex: 1; min-height: 0; overflow: auto; scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.14) transparent; }
  .hb-vbody img { display: block; margin: 0 auto; transform-origin: 0 0; }
  .hb-vbody iframe { width: 100%; height: 100%; border: 0; background: #fff; display: block; }
  .hb-vdrop { margin: 16px; height: calc(100% - 32px); min-height: 140px; box-sizing: border-box; display: grid; place-items: center; text-align: center; padding: 20px; border-radius: 12px; border: 1.5px dashed rgba(var(--acc-rgb),.3); color: var(--muted); font-size: 12px; line-height: 1.5; }
  .hb-vdrop b { display: block; color: var(--txt); font-size: 14px; margin-bottom: 4px; }
  .hb-vrsz { position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: var(--cur-nwse), nwse-resize; touch-action: none; }
  `;
  document.head.appendChild(css);

  /* ---------- значки новых кнопок ---------- */
  const defs = document.querySelector('svg defs');
  const sym = (id, inner) => { if (!defs || document.getElementById(id)) return; const s = document.createElementNS('http://www.w3.org/2000/svg', 'symbol'); s.id = id; s.setAttribute('viewBox', '0 0 24 24'); s.innerHTML = inner; defs.appendChild(s); };
  sym('i-sheets', '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/><path d="M9 11h7M9 14.5h7M9 18h4"/>');
  sym('i-guide', '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.3a2.6 2.6 0 0 1 5 .9c0 1.8-2.5 2.2-2.5 3.8"/><circle cx="12" cy="17.3" r=".6"/>');

  /* ---------- созвездия: рисунок для каждой игры (из её id, всегда одинаковый) ---------- */
  const hash = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
  const rng = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  function sky(id, lit = 1, W = 200, H = 72, dust = 16) {
    const r = rng(hash(id)), n = 5 + Math.floor(r() * 3), pts = [];
    for (let i = 0; i < n; i++) pts.push([W * (.1 + .8 * (i + .15 + r() * .7) / n), H * (.2 + .6 * r()), 1 + r() * 1.5]);
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid slice">';
    for (let i = 0; i < dust; i++) s += '<circle cx="' + (r() * W).toFixed(1) + '" cy="' + (r() * H).toFixed(1) + '" r="' + (.3 + r() * .6).toFixed(2) + '" style="fill:#fff;opacity:' + (.12 + r() * .3).toFixed(2) + '"/>';
    const br = 1 + Math.floor(r() * (n - 2));
    s += '<path d="M' + pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L') + 'M' + pts[br][0].toFixed(1) + ',' + pts[br][1].toFixed(1) + 'L' + (pts[br][0] + (r() - .5) * 30).toFixed(1) + ',' + (r() < .5 ? H * .12 : H * .88).toFixed(1) + '"'
      + ' style="fill:none;stroke:rgba(var(--hue-rgb),' + (.2 + .4 * lit).toFixed(2) + ');stroke-width:.9;stroke-linejoin:round"/>';
    pts.forEach((p, i) => {
      s += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + (p[2] * 3.2).toFixed(1) + '" style="fill:rgba(var(--hue-rgb),' + (.06 + .14 * lit).toFixed(2) + ')"/>';
      s += '<circle class="tw" cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + p[2].toFixed(2) + '" style="fill:#fff;opacity:' + (.55 + .45 * lit).toFixed(2) + ';animation-delay:' + (i * .23).toFixed(2) + 's"/>';
    });
    return s + '</svg>';
  }

  /* ---------- общий счёт дней и задание дня ---------- */
  function streaks() {
    const S = X.stats.get(), has = k => { const d = S.days[k]; return d && d.q + d.m + d.ms > 0; };
    let cur = 0, d = new Date(); if (!has(X.stats.dayKey(d))) d.setDate(d.getDate() - 1);
    while (has(X.stats.dayKey(d))) { cur++; d.setDate(d.getDate() - 1); }
    const keys = Object.keys(S.days).filter(has).sort(); let best = 0, run = 0, prev = null;
    for (const k of keys) { const t = new Date(k + 'T12:00'); run = prev && (t - prev) / 864e5 < 1.5 ? run + 1 : 1; best = Math.max(best, run); prev = t; }
    return { cur, best };
  }
  // цель дня — сколько минут поиграть; своя у каждого (щелчок по кольцу меняет)
  const GOALS = [5, 10, 20, 30], goalMin = () => GOALS.includes(P.dailyGoal) ? P.dailyGoal : 10;

  /* ======================= новые рабочие игры ======================= */
  const refreshBody = () => refresh('keys');
  GAMES.pitch = {
    name: 'Абсолютный слух', desc: 'Звучит одна нота — найди её на клавишах',
    pool() { const R = { oct: [60, 71], two: [48, 71], wide: [45, 84] }[P.apRange] || [60, 71], a = []; for (let m = R[0]; m <= R[1]; m++) if (!P.apWhite || !BLKN[m % 12]) a.push(m); return a; },
    next() { const p = this.pool(); let m; do m = pick(p); while (g.t && m === g.t.m && p.length > 1); g.t = { m, wrong: 0, done: false }; refreshBody(); setTimeout(() => this.play(), 300); },
    play() { const t = g.t; if (!t) return; if (P.apRef) { playSnd([60], .6); setTimeout(() => { if (g.t === t) playSnd([t.m], 1); }, 800); } else playSnd([t.m], 1); },
    input(m) { const t = g.t; if (!t || t.done) return; const ok = P.apOct ? m === t.m : m % 12 === t.m % 12;
      if (ok) { t.done = true; award(true, t.wrong ? 5 : 12); refreshBody(); setTimeout(() => this.next(), 650); } else { award(false); t.wrong++; refreshBody(); setTimeout(() => this.play(), 350); } },
    ui(box) { const t = g.t; if (!t) return;
      box.append(el('div', 'px-big', t.done || t.wrong >= 3 ? noteName(t.m) : '?'),
        el('div', 'px-dim', t.done ? 'Верно!' : t.wrong ? 'Мимо — послушай ещё раз' + (t.wrong >= 3 ? '. Ответ над строкой — сыграй его' : '') : 'Сыграй ноту, которую слышишь' + (P.apOct ? ' (в той же октаве)' : ' (октава любая)')),
        row(btn('↻ Ещё раз', () => this.play()), btn('Дальше', () => { award(false); this.next(); }))); },
    opts: all(pP('Диапазон', 'apRange', [['Одна октава', 'oct'], ['Две октавы', 'two'], ['Широкий', 'wide']]), pChk('Только белые клавиши', 'apWhite'), pChk('Октава должна совпасть', 'apOct'), pChk('Сначала опорная «до»', 'apRef'))
  };
  const EM_POOL = { pent: [60, 62, 64, 67, 69, 72], white: [60, 62, 64, 65, 67, 69, 71, 72], chrom: [60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72] };
  const echoBestKey = 'pianostellar.best.echoLen';
  GAMES.echo = {
    name: 'Эхо созвездия', desc: 'Повтори мелодию — с каждым кругом на ноту длиннее',
    add(t) { const p = EM_POOL[P.emPool] || EM_POOL.pent; let m; do m = pick(p); while (t.seq.length && m === t.seq[t.seq.length - 1]); t.seq.push(m); },
    next(grow) { const t = grow && g.t ? g.t : { seq: [], i: 0, busy: false, at: -1 }; this.add(t); t.i = 0; g.t = t; refreshBody(); this.play(); },
    play() {
      const t = g.t; if (!t) return; t.busy = true; t.i = 0; const step = 560 / (P.emSpeed || 1);
      t.seq.forEach((m, k) => setTimeout(() => { if (g.t !== t) return; curSrc = 'playback'; piano.noteOn(m, 92); setTimeout(() => piano.noteOff(m), step * .7); t.at = k; echoLive(); }, 450 + k * step));
      setTimeout(() => { if (g.t !== t) return; t.busy = false; t.at = -1; echoLive(); }, 450 + t.seq.length * step);
    },
    input(m) {
      const t = g.t; if (!t || t.busy) return;
      if (m === t.seq[t.i]) {
        t.i++; if (t.i < t.seq.length) { award(true, 2); echoLive(); return; }
        award(true, 10 + 3 * t.seq.length); if (t.seq.length > +(localStorage.getItem(echoBestKey) || 0)) try { localStorage.setItem(echoBestKey, String(t.seq.length)); } catch (e) {}
        t.busy = true; echoLive(); setTimeout(() => { if (g.t === t) this.next(true); }, 750);
      } else { award(false); if (P.emStrict) { g.t = null; setTimeout(() => this.next(), 700); } else { t.busy = true; t.i = 0; echoLive(); setTimeout(() => { if (g.t === t) this.play(); }, 700); } }
    },
    ui(box) { const t = g.t; if (!t) return;
      box.append(el('div', 'px-big', 'Круг ' + t.seq.length));
      const s = el('div', 'px-seq'); s.id = 'hbEcho'; s.style.justifyContent = 'center'; box.append(s, Object.assign(el('div', 'px-dim'), { id: 'hbEchoTxt' }));
      box.append(row(btn('↻ Повторить мелодию', () => { if (!t.busy) this.play(); }), btn('С одной ноты', () => { g.t = null; this.next(); }), el('span', 'px-dim', 'лучший круг: ' + (localStorage.getItem(echoBestKey) || '—'))));
      setTimeout(echoLive); },
    opts: all(pP('Ноты', 'emPool', [['Пентатоника', 'pent'], ['Белые клавиши', 'white'], ['Все 13', 'chrom']]), pP('Скорость', 'emSpeed', [['Медленно', .7], ['Обычно', 1], ['Быстро', 1.5]]), pChk('Ошибка — начать сначала', 'emStrict'))
  };
  function echoLive() {
    const s = $('hbEcho'), t = g.t; if (!s || !t || !t.seq) return;
    s.innerHTML = t.seq.map((m, k) => '<span class="' + (t.at === k ? 'cur' : !t.busy && k < t.i ? 'done' : '') + '">' + (t.at === k ? noteName(m).replace(/\d+$/, '') : '✦') + '</span>').join('');
    const tx = $('hbEchoTxt'); if (tx) tx.textContent = t.busy ? (t.at >= 0 ? 'Слушай и смотри на клавиши…' : 'Отлично!') : 'Твоя очередь: ' + t.i + ' / ' + t.seq.length;
  }

  /* ======================= ОРБИТА (Mode, F2) ======================= */
  const CAT = { ear: ['Слух', '159,172,230'], read: ['Ноты и аккорды', '100,216,203'], tech: ['Техника', '125,211,252'], arc: ['Аркада', '240,171,252'], duo: ['Вместе', '252,211,77'] };
  const hue = c => '--hue-rgb:' + CAT[c][1];
  const HUB = [
    { id: 'falling', cat: 'tech', st: 'play', name: 'Звездопад', desc: 'Падающие ноты из MIDI: плеер ждёт твоих нажатий и считает очки',
      run() { const pl = X.player; if (pl && pl.loaded) { pl.resetStats(); pl.play('practice'); openSec('color'); } else openSec('bg'); } },
    { id: 'reading', cat: 'read', st: 'play', desc: 'Нота на нотоносце — найди её на клавишах. Скрипичный, басовый или оба' },
    { id: 'interval', cat: 'ear', st: 'play', desc: 'Две ноты — какой интервал? Трудные выпадают чаще' },
    { id: 'earchord', cat: 'ear', st: 'play', desc: 'Звучит аккорд — мажор, минор, септаккорды…' },
    { id: 'pitch', cat: 'ear', st: 'play', isNew: true, desc: 'Одна нота без опоры — найди её. Тренирует абсолютный слух' },
    { id: 'echo', cat: 'ear', st: 'play', isNew: true, desc: 'Мелодия светится на клавишах — повтори. Каждый круг длиннее' },
    { id: 'chords', cat: 'read', st: 'play', desc: 'Показан символ — возьми аккорд, с обращениями или без' },
    { id: 'scales', cat: 'tech', st: 'play', desc: 'Гаммы, пентатоники, блюз и арпеджио по порядку, без ошибок' },
    { id: 'sprint', cat: 'tech', st: 'beta', name: 'Буквенный спринт', desc: 'Ноты буквами (Roblox, Virtual Piano) — играй по порядку, без ритма',
      how: 'Вставь ноты буквами в Sheet Pad и играй их по порядку: неверная клавиша — промах. Сейчас это режим Follow в Sheet Pad (подсветка следующего шага, без очков); в игре появятся счёт, серия и время на лист.',
      plan: ['Очки и серия', 'Время на лист и личный рекорд', 'Трудные места — отдельно', 'Из Library и Sheet Pad'],
      run() { if (typeof toggleNotepad === 'function') toggleNotepad(true); if (typeof spSet === 'function') spSet('follow'); } },
    { id: 'pulsar', cat: 'tech', st: 'soon', name: 'Пульсар', desc: 'Послушай ритм и повтори его пробелом или любой клавишей',
      how: 'Пульсар мигает и отстукивает рисунок, потом твоя очередь: каждое нажатие сравнивается с долей, точность — в миллисекундах.',
      plan: ['Уровни от простых долей к синкопам', 'Свой темп', 'Разбор каждого удара', 'Ритм левой и правой руки'] },
    { id: 'compass', cat: 'read', st: 'soon', name: 'Квинтовый компас', desc: 'Тональность ↔ ключевые знаки на скорость, прямо на квинтовом круге',
      how: 'Круг из «Инструментов» становится игрой: назван знак — укажи тональность, названа тональность — сыграй её тонику и трезвучие.',
      plan: ['Мажор и минор', 'Диезы и бемоли', 'Параллельные тональности', 'На время', 'Подсказки на круге'] },
    { id: 'harmony', cat: 'ear', st: 'soon', name: 'Гармонический путь', desc: 'Звучит последовательность аккордов — назови ступени: I, IV, V, vi…',
      how: 'Короткие обороты в случайной тональности; отвечаешь римскими цифрами или играешь бас каждой ступени.',
      plan: ['Мажор и минор', 'Популярные обороты', 'Своя тональность', 'Ответ кнопками или клавишами'] },
    { id: 'skymap', cat: 'arc', st: 'soon', name: 'Собери созвездие', desc: 'Мелодия — это созвездие: каждая верная нота зажигает звезду и тянет к ней линию',
      how: 'На небе проступают контуры созвездия; высота звезды — высота ноты. Играешь мелодию — звёзды загораются по порядку, ошибка гасит линию. Собранные созвездия остаются на твоей карте неба.',
      plan: ['Карта неба из собранных созвездий', 'Мелодии из своей библиотеки', 'Подсказка — мерцание следующей звезды', 'Ночной режим без подсказок'] },
    { id: 'daily', cat: 'arc', st: 'soon', name: 'Созвездие дня', desc: 'Одно испытание в день — смесь режимов, одинаковое для всех',
      plan: ['Новое каждые сутки', 'Своя серия дней', 'Сравнение с друзьями (онлайн)'] },
    { id: 'duel', cat: 'duo', st: 'soon', name: 'Дуэль за одним ПК', desc: 'Двое по очереди отвечают в тренажёрах слуха и нот — у каждого свой счёт',
      plan: ['Любой тренажёр Орбиты', 'Ходы по очереди', 'Имена и цвета игроков', 'Итог раунда'] },
    { id: 'split', cat: 'duo', st: 'soon', name: 'Две руки — два игрока', desc: 'Клавиатура делится пополам: один ведёт мелодию, второй — аккомпанемент',
      plan: ['Точка раздела на любой клавише', 'Свой цвет лучей у каждого', 'Общий счёт за сыгранность'] },
    { id: 'stage', cat: 'duo', st: 'online', name: 'Сцена и джем', desc: 'Комната: играете по очереди или все вместе',
      plan: ['Ходы по очереди', 'Джем: все сразу', 'Зрители', 'Чат комнаты'] },
    { id: 'guess', cat: 'duo', st: 'online', name: 'Угадай мелодию', desc: 'Исполнитель играет, остальные угадывают название песни',
      plan: ['Очки за скорость', 'Песни из своей библиотеки'] }
  ];
  const HUBI = Object.fromEntries(HUB.map(c => [c.id, c]));
  HUB.forEach(c => { if (GAMES[c.id] && !c.name) c.name = GAMES[c.id].name; });
  const TIERS = [150, 600, 1500];
  const tier = c => c.st === 'play' && GAMES[c.id] ? TIERS.filter(t => getBest(c.id) >= t).length : 0;
  const ST = { play: ['Играть', ''], beta: ['Бета', ''], soon: ['Скоро', 'soon'], online: ['Онлайн', 'online'] };
  const hub = { view: null };

  // плитка игры: щелчок по готовой — игра начинается сразу; по будущей — её описание
  function tile(c) {
    const soon = c.st === 'soon' || c.st === 'online', b = el('button', 'hb-tile' + (soon ? ' soon' : '')); b.style.cssText = hue(c.cat);
    const tr = tier(c), best = GAMES[c.id] ? getBest(c.id) : 0;
    b.innerHTML = '<span class="hb-tsky">' + sky(c.id, c.st === 'play' ? .35 + tr * .22 : .15, 170, 70, 6) + '</span>'
      + '<b>' + esc(c.name) + (c.st !== 'play' ? ' <em class="' + ST[c.st][1] + '">' + ST[c.st][0] + '</em>' : c.isNew ? ' <em class="new">новое</em>' : '') + '</b>'
      + '<small>' + esc(c.desc) + '</small>'
      + (c.st === 'play' && GAMES[c.id] ? '<span class="hb-tf"><span class="hb-stars"><i>' + '★'.repeat(tr) + '</i>' + '★'.repeat(3 - tr) + '</span>' + (best ? '<span>' + best + '</span>' : '') + '</span>' : '');
    b.title = c.st === 'play' ? 'Начать' : c.st === 'beta' ? 'Открыть' : 'Что будет';
    b.onclick = () => { if (c.run && c.st !== 'soon') c.run(); else if (c.st === 'play') startGame(c.id); else { hub.view = c.id; renderSheet(); $('sh-body').scrollTop = 0; } };
    return b;
  }
  function hubHome(q) {
    const d = X.stats.today(), gm = goalMin(), f = Math.min(1, d.act / (gm * 60)), sk = streaks(), C = 2 * Math.PI * 14;
    const playable = HUB.filter(c => c.st === 'play' && GAMES[c.id]), stars = playable.reduce((a, c) => a + tier(c), 0);
    // шапка в одну строку: название, звёзды и серия, цель дня
    const h = el('div', 'hb-bar');
    h.innerHTML = '<h2>Орбита</h2><span class="hb-meta">★ ' + stars + ' / ' + playable.length * 3 + ' · серия ' + sk.cur + ' дн. · щёлкни игру — она начнётся сразу</span>'
      + '<button class="hb-goal" title="Цель дня — щёлкни, чтобы сменить"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="14" style="fill:none;stroke:rgba(255,255,255,.08);stroke-width:3.5"/>'
      + '<circle id="hbQRing" cx="18" cy="18" r="14" style="fill:none;stroke:var(--acc);stroke-width:3.5;stroke-linecap:round" stroke-dasharray="' + (C * f).toFixed(1) + ' ' + C.toFixed(1) + '"/></svg>'
      + '<span><i>Цель дня</i><b id="hbQTxt">' + (f >= 1 ? 'готово ✓' : Math.floor(d.act / 60) + ' / ' + gm + ' мин') + '</b></span></button>';
    h.querySelector('.hb-goal').onclick = () => { P.dailyGoal = GOALS[(GOALS.indexOf(gm) + 1) % GOALS.length]; save(); renderSheet(); };
    q.append(h);
    // все категории сразу — колонками, без вкладок и прокрутки
    const cols = el('div', 'hb-cols');
    Object.keys(CAT).forEach(k => {
      const list = HUB.filter(c => c.cat === k); if (!list.length) return;
      const col = el('div', 'hb-col'); col.style.cssText = hue(k);
      col.append(el('div', 'hb-ch', CAT[k][0] + ' <span>' + list.filter(c => c.st === 'play').length + ' / ' + list.length + '</span>'));
      list.forEach(c => col.append(tile(c)));
      cols.append(col);
    });
    q.append(cols);
  }
  setInterval(() => {
    if (!isOpen('keys') || g.id || hub.view) return;
    const d = X.stats.today(), gm = goalMin(), f = Math.min(1, d.act / (gm * 60)), C = 2 * Math.PI * 14, r = $('hbQRing'), t = $('hbQTxt');
    if (r) r.setAttribute('stroke-dasharray', (C * f).toFixed(1) + ' ' + C.toFixed(1)); if (t) t.textContent = f >= 1 ? 'готово ✓' : Math.floor(d.act / 60) + ' / ' + gm + ' мин';
  }, 3000);
  // шапка экрана игры — одна низкая строка: назад, название, категория
  function gameHead(q, c) {
    const h = el('div', 'hb-head'); h.style.cssText = hue(c.cat);
    h.append(btn('← Орбита', () => { g.id = null; hub.view = null; renderSheet(); }));
    h.append(el('h3', '', esc(c.name)), el('small', '', CAT[c.cat][0] + (c.st !== 'play' ? ' · ' + ST[c.st][0] : '')), el('div', 'hb-art', sky(c.id, c.st === 'play' ? .4 + tier(c) * .2 : .25, 600, 34, 24)));
    q.append(h);
  }
  // две колонки: слева игра, справа её настройки — всё видно без прокрутки
  const twoCols = (q, left, right) => { const g2 = el('div', 'hb-play'); g2.append(left); if (right) g2.append(right); q.append(g2); };
  function soonScreen(q, c) {
    gameHead(q, c);
    const pv = el('div', 'hb-prev'); pv.style.cssText = hue(c.cat);
    pv.innerHTML = sky(c.id + ':big', .6, 420, 260, 60) + '<div class="hud"><span>очки —</span><span>серия —</span><span>рекорд —</span></div><em>' + (c.st === 'online' ? 'НУЖЕН СЕРВЕР' : c.st === 'beta' ? 'БЕТА' : 'СКОРО') + '</em>';
    // одна карточка: как играется, что будет, и действия
    const card = el('div'); card.style.display = 'contents';
    twoCols(q, pv, card);
    card.append(sec4('Как будет играться', s => {
      s.append(el('div', 'px-dim', esc(c.how || c.desc)));
      if (c.plan) { const p = el('div', 'hb-plan'); c.plan.forEach(x => p.append(el('span', '', esc(x)))); s.append(p); }
      const on = (P.hubWant || []).includes(c.id);
      s.append(row(
        c.run ? btn('Открыть Sheet Pad → Follow', () => c.run(), 'acc') : null,
        c.st === 'online' ? btn('Multiplayer (F3)', () => openSec('light')) : null,
        btn(on ? '✓ Хочу раньше' : 'Хочу раньше', () => { P.hubWant = on ? P.hubWant.filter(x => x !== c.id) : (P.hubWant || []).concat(c.id); save(); renderSheet(); }, on ? 'on' : '')));
    }));
  }
  const panelsGames = SECTIONS.keys.quick;
  SECTIONS.keys.quick = q => {
    if (g.id && GAMES[g.id]) {
      gameHead(q, HUBI[g.id] || { id: g.id, cat: 'ear', st: 'play', name: GAMES[g.id].name });
      const n0 = q.childNodes.length; panelsGames(q);
      const [game, opts] = [...q.childNodes].slice(n0);
      const h4 = game && game.querySelector && game.querySelector('h4'); if (h4) h4.remove();          // заголовок уже в шапке
      q.querySelectorAll('.px-btn').forEach(b => { if (b.textContent === 'Все режимы') b.remove(); });
      if (opts) { const oh = opts.querySelector('h4'); if (oh) oh.textContent = 'Настройки'; }
      if (game) twoCols(q, game, opts);
      if (X.gm.seqLive) X.gm.seqLive();                                  // гамма видна сразу, а не после первой ноты
      return;
    }
    g.id = null;
    if (hub.view && HUBI[hub.view]) return soonScreen(q, HUBI[hub.view]);
    hub.view = null; hubHome(q);
  };

  /* ======================= вид остальных разделов: полоска и вкладки ======================= */
  const tools = (items, title, cls = 'hb-soon') => q => q.append(sec4(title, s => {
    const gr = el('div', 'hb-tools');
    items.forEach(([n, d, fn]) => { const b = el(fn ? 'button' : 'div', 'hb-tool' + (fn ? ' go' : ''), '<b>' + esc(n) + '</b><small>' + esc(d) + '</small>'); if (fn) b.onclick = fn; gr.append(b); });
    s.append(gr);
  }, cls));
  const h4of = s => { const h = s.querySelector && s.querySelector('h4'); return h ? (h.childNodes[0] ? h.childNodes[0].textContent : h.textContent).trim() : ''; };
  // tabs: [название, какие карточки раздела оставить (список заголовков / функция / null — все), что добавить]
  function frame(id, tabs) {
    const s = SECTIONS[id], orig = s.quick; s.tabs = tabs.map(t => t[0]);
    s.quick = q => {
      const t = tabs[Math.min(sub, tabs.length - 1)];
      const n0 = q.childNodes.length;                                   // без полоски-подзаголовка: вкладки и карточки говорят сами за себя
      if (t[1] !== undefined && !(Array.isArray(t[1]) && !t[1].length) && orig) {
        orig(q);
        const keep = t[1] == null ? () => true : typeof t[1] === 'function' ? t[1] : h => t[1].includes(h);
        [...q.childNodes].slice(n0).forEach(c => { if (!keep(h4of(c))) c.remove(); });
      }
      if (t[2]) t[2](q);
      if (q.childNodes.length === n0) q.append(el('div', 'px-dim', 'Здесь пока пусто.'));
    };
  }

  /* Library (F1) */
  function favCard(q) {
    const L = (P.libFav || []).slice(0, 30);
    q.append(sec4('★ Избранное', s => {
      if (!L.length) { s.append(el('div', 'px-dim', 'Нажми ★ у файла во вкладке «Папка» — он появится здесь.')); return; }
      const list = el('div', 'px-list');
      L.forEach(p => { const r = el('div', 'px-item'), txt = /\.txt$/i.test(p);
        r.append(el('div', 'px-main', '<b>' + esc(base(p).replace(/\.(mid|midi|kar|txt)$/i, '')) + '</b><small>' + (txt ? 'ноты буквами' : 'MIDI') + '</small>'));
        if (txt) r.append(btn('Sheet Pad', () => X.openPath(p))); else r.append(btn('▶', () => X.openPath(p, 'play')), btn('Практика', () => X.openPath(p, 'practice')));
        list.append(r); });
      s.append(list);
    }));
  }
  frame('bg', [
    ['Папка', ['Папка с музыкой', 'Файлы', 'Библиотека']],
    ['Недавние', ['Недавние'], favCard],
    ['Каталоги', [], tools([
      ['Ноты буквами онлайн', 'Поиск нот Roblox / Virtual Piano прямо в Sheet Pad'],
      ['Встроенные пьесы', 'Небольшой набор MIDI для первых шагов'],
      ['MusicXML', 'Ноты .musicxml / .mxl — в плеер и Звездопад'],
      ['Из Sheets (F5)', 'Открыть PDF или картинку с нотами рядом с пианино', () => openSec('view')]
    ], 'Каталоги')]
  ]);

  /* Player (F4) */
  frame('color', [
    ['Плеер', ['Плеер', 'Недавние', 'Файл', 'Управление', 'Дорожки', 'Падающие ноты']],
    ['Практика', ['Плеер', 'Управление', 'Практика', 'Дорожки'], q => {
      const pl = X.player;
      if (pl && pl.loaded && pl.mode !== 'practice') q.insertBefore(sec4('Практика выключена', s => s.append(el('div', 'px-dim', 'В практике плеер ждёт, пока ты возьмёшь нужные ноты, и считает очки.'), row(btn('Начать практику', () => { pl.resetStats(); pl.play('practice'); renderSheet(); }, 'acc')))), q.children[1] || null);
      tools([['Мягкий темп', 'Где ошибаешься — плеер сам замедляет, где чисто — возвращает темп'], ['Руки по очереди', 'Сначала правая, потом левая, потом вместе']], 'Для практики — скоро')(q);
    }],
    ['Студия', [], tools([
      ['Ноты буквами', 'MIDI → Sheet Pad (работает: «Файл» → «В Sheet Pad»)', () => { sub = 0; renderSheet(); }],
      ['Сохранить звук', 'Песня целиком в звуковой файл'], ['Видео из MIDI', 'Рендер с лучами'],
      ['MIDI-редактор', 'Правка нот и дорожек мышью'], ['MusicXML', 'Экспорт и импорт нот']
    ], 'Студия')]
  ]);

  /* Record (F8) */
  frame('sparks', [
    ['Запись', null],
    ['Рендер', [], tools([
      ['Видео из MIDI', 'Кадр в кадр, без пропусков: качество не зависит от FPS'], ['Разрешение', 'От 720p до 4K, горизонтальное и вертикальное'],
      ['Отрезок', 'Только нужный кусок песни']
    ], 'Рендер видео')]
  ]);

  /* Инструменты (F9) */
  frame('help', [
    ['Теория', ['Квинтовый круг']],
    ['MIDI', ['MIDI-монитор', 'Лупер', 'Высота и вибрато']],
    ['Сцена', ['Веб-камера', 'Видео поверх'], tools([['Sheets (F5)', 'PDF и картинки с нотами в отдельном окне', () => openSec('view')]], 'Ещё', '')],
    ['Скоро', [], tools([
      ['Аудио → MIDI', 'Запись или mp3 превращается в MIDI для Звездопада'],
      ['Метроном-тренер', 'Темп растёт сам, пока играешь чисто'], ['Отзыв и ошибки', 'Сообщить о проблеме с журналом']
    ], 'В разработке')]
  ]);

  /* Profile (F10) */
  function achievements(q) {
    const t = X.totals(), sk = streaks(), S = X.stats.get(), notes = t.q + t.m + t.ms;
    let all88 = 0; for (let m = 21; m <= 108; m++) if ((S.keys || [])[m]) all88++;
    const playable = HUB.filter(c => c.st === 'play' && GAMES[c.id]), lit = playable.filter(c => tier(c) > 0).length;
    const A = [
      ['Первая нота', 'Сыграть что-нибудь', notes, 1], ['Тысяча нот', '1 000 нот', notes, 1e3], ['Десять тысяч', '10 000 нот', notes, 1e4], ['Сто тысяч', '100 000 нот', notes, 1e5],
      ['MIDI-пианист', '1 000 нот с MIDI', t.m, 1e3], ['Час за клавишами', 'Час игры', t.act, 3600], ['Десять часов', '10 часов игры', t.act, 36000],
      ['Неделя подряд', '7 дней подряд', sk.best, 7], ['Месяц подряд', '30 дней подряд', sk.best, 30], ['Все 88', 'Нажать каждую клавишу', all88, 88],
      ['Слух', 'Рекорд 600 в «Интервалах»', getBest('interval'), 600], ['Чтец', 'Рекорд 600 в «Чтении нот»', getBest('reading'), 600],
      ['Гаммы', 'Рекорд 600 в «Гаммах»', getBest('scales'), 600], ['Эхо ×10', 'Круг 10 в «Эхе созвездия»', +(localStorage.getItem(echoBestKey) || 0), 10],
      ['Полное небо', 'Звезда в каждой игре Орбиты', lit, playable.length]
    ];
    const got = A.filter(a => a[2] >= a[3]).length;
    q.append(sec4('Достижения <span>' + got + ' / ' + A.length + '</span>', s => {
      const gr = el('div', 'hb-ach');
      A.forEach(([n, d, v, need]) => { const on = v >= need, c = el('div', on ? 'on' : '', '<b>' + n + '</b><small>' + d + '</small><span class="bar"><i style="width:' + Math.min(100, v / need * 100).toFixed(0) + '%"></i></span>'); c.title = Math.min(v, need) + ' / ' + need; gr.append(c); });
      s.append(gr);
    }));
  }
  frame('stats', [
    ['Обзор', h => h !== 'Рекорды'],
    ['Достижения', [], achievements],
    ['Рейтинг', ['Рекорды'], tools([['Таблица лидеров', 'Рекорды Орбиты среди друзей'], ['Публичный профиль', 'Твои рекорды и достижения для друзей']], 'Онлайн — скоро')]
  ]);

  /* Multiplayer (F3): лобби-макет */
  const mpOrig = SECTIONS.light.quick;
  const room = { name: 'Моя комната', cap: 8, mode: 'queue', voice: 'ptt', spect: true, pass: false, turn: 180 };
  const MODES = [['По очереди', 'queue'], ['Джем', 'jam'], ['Угадай мелодию', 'guess'], ['Две руки', 'split']];
  SECTIONS.light.tabs = ['Комнаты', 'Создать', 'Друзья'];
  SECTIONS.light.quick = q => {
    const t = Math.min(sub, 2);
    q.append(el('div', 'hb-off', '<i></i><span>Сервер ещё не запущен — здесь показано, как это будет. Всё остальное работает без интернета.</span>'));
    if (t === 0) {
      q.append(sec4('Комнаты <span>пример</span>', s => {
        [['Вечерний джем', 'Джем · голос', '5/16'], ['Учим «Лунную»', 'По очереди · 2 мин на ход', '3/8'], ['Угадай саундтрек', 'Угадай мелодию', '9/20'], ['Только своих', 'По очереди · 🔒 пароль', '2/4']]
          .forEach(([n, m, c]) => s.append(el('div', 'hb-room', '<div><b>' + n + '</b><small>' + m + '</small></div><span>' + c + '</span><span>≈ 40 мс</span><button class="px-btn" disabled>Войти</button>')));
        s.append(row(btn('Создать комнату', () => { sub = 1; renderSheet(); }, 'acc'), el('span', 'px-dim', 'Вход в комнаты будет бесплатным для всех.')));
      }));
      const n0 = q.childNodes.length; mpOrig(q);
      [...q.childNodes].slice(n0).forEach(c => { if (h4of(c) !== 'Вдвоём за одним компьютером') c.remove(); });
    } else if (t === 1) {
      q.append(sec4('Новая комната', s => {
        const inp = Object.assign(el('input', 'px-input'), { value: room.name, placeholder: 'Название' }); inp.oninput = () => { room.name = inp.value; };
        s.append(row(inp));
        pills(s, 'Режим', MODES, v => room.mode === v, v => { room.mode = v; });
        pills(s, 'Игроков', [['2', 2], ['4', 4], ['8', 8], ['16', 16]], v => room.cap === v, v => { room.cap = v; });
        if (room.mode === 'queue') pills(s, 'Ход', [['1 песня', 0], ['3 мин', 180], ['5 мин', 300]], v => room.turn === v, v => { room.turn = v; });
        pills(s, 'Голос', [['По кнопке', 'ptt'], ['Открытый', 'open'], ['Выкл', 'off']], v => room.voice === v, v => { room.voice = v; });
        pills(s, 'Ещё', [['Зрители', 'spect'], ['🔒 Пароль', 'pass']], k => !!room[k], k => { room[k] = !room[k]; });
        s.append(row(btn('Создать', () => {}, 'acc'), el('span', 'px-dim', 'Кнопка заработает с сервером. Настройки уже можно примерить.')));
        s.querySelector('.px-btn.acc').disabled = true;
      }));
    } else {
      tools([['Друзья', 'Подписки, подписчики, взаимные — друзья'], ['Сообщения', 'Личные сообщения, кто может писать'], ['Общий чат', 'Чат всех игроков и чат комнаты'],
        ['Профили', 'Рекорды и достижения друзей']], 'Друзья и общение — скоро')(q);
      q.append(sec4('Уже есть', s => s.append(el('div', 'px-dim', 'Имя, приватность и настройки голоса — в Settings → Online.'), row(btn('Открыть настройки', () => { openSec('settings'); cat = 'online'; renderSheet(); })))));
    }
  };

  /* ======================= Guide (F12): справка ======================= */
  const MAP = [
    ['bg', 'i-bg', 'Library', 'F1', 'своя папка с MIDI и нотами'], ['keys', 'i-keys', 'Mode · Орбита', 'F2', 'игры и тренажёры'], ['light', 'i-light', 'Multiplayer', 'F3', 'комнаты и игры вместе'],
    ['color', 'i-color', 'Player', 'F4', 'MIDI, падающие ноты, практика'], ['view', 'i-sheets', 'Sheets', 'F5', 'PDF и картинки с нотами'], ['neon', 'i-neon', 'SoundFonts', 'F6', 'звук пианино и эффекты'],
    ['beams', 'i-sheetpad', 'Sheet Pad', 'F7', 'ноты буквами, автоигра, Follow'], ['sparks', 'i-spark', 'Record', 'F8', 'MIDI, звук, видео, снимки'], ['help', 'i-more', 'Инструменты', 'F9', 'круг, монитор, лупер, камера'],
    ['stats', 'i-user', 'Profile', 'F10', 'статистика и достижения'], ['guide', 'i-guide', 'Guide', 'F12', 'эта справка'], ['settings', 'i-gear', 'Settings', 'Esc', 'все настройки']
  ];
  function guidePanel(q) {
    const t = Math.min(sub, 3);
    if (t === 0) {
      q.append(sec4('С чего начать', s => s.append(el('div', 'hb-steps',
        '<div><span><b>Играй.</b> Клавиатура компьютера (раскладка как в Roblox: Shift — чёрные клавиши), мышь или MIDI-пианино — подключи, и оно заработает само.</span></div>'
        + '<div><span><b>Выбери звук и вид.</b> SoundFonts (F6) — звук, Settings (Esc) — лучи, сцена, космос, клавиши.</span></div>'
        + '<div><span><b>Открой музыку.</b> Library (F1) — папка с MIDI и нотами буквами; .mid можно просто перетащить в окно.</span></div>'
        + '<div><span><b>Тренируйся.</b> Mode (F2) — Орбита: слух, ноты, аккорды, гаммы, Звездопад. Задание дня — 15 минут игры.</span></div>'
        + '<div><span><b>Сохраняй.</b> Всё сыгранное пишется само — Record (F8) сохранит MIDI, звук или видео.</span></div>'))));
    } else if (t === 1) {
      q.append(sec4('Разделы', s => { const m = el('div', 'hb-map');
        MAP.forEach(([id, ic, n, k, d]) => { const b = el('button', '', '<svg class="ic"><use href="#' + ic + '"/></svg><span><b>' + n + '</b><small>' + d + '</small></span><kbd>' + k + '</kbd>'); b.onclick = () => openSec(id); m.append(b); });
        s.append(m); }));
    } else if (t === 2) {
      q.append(sec4('Горячие клавиши', s => {
        const k = el('div', 'hb-keys'); let html = '';
        const groups = {}; ACTIONS.forEach(a => (groups[a.grp] = groups[a.grp] || []).push(a));
        for (const gname in groups) { html += '<span style="grid-column:1/-1;margin-top:6px;font:700 9.5px var(--f-mono);letter-spacing:.14em;text-transform:uppercase;color:var(--acc)">' + esc(gname) + '</span>';
          groups[gname].forEach(a => { html += '<kbd>' + esc(prettyKey(bound(a))) + '</kbd><span>' + esc(a.name) + '</span>'; }); }
        html += '<span style="grid-column:1/-1;margin-top:6px;font:700 9.5px var(--f-mono);letter-spacing:.14em;text-transform:uppercase;color:var(--acc)">Педаль</span><kbd>Пробел</kbd><span>Сустейн (режим — на полосе педалей)</span>';
        k.innerHTML = html; s.append(k, row(btn('Изменить клавиши', () => { openSec('settings'); cat = 'shortcuts'; renderSheet(); }))); }));
    } else {
      q.append(sec4('О программе', s => s.append(el('div', 'px-dim', '<b style="color:var(--txt);font:600 20px \'Cormorant Garamond\',serif">PianoStellar</b><br>Пианино-визуализатор с космическими сценами, тренажёрами и записью. Работает без интернета; настройки хранятся на этом компьютере.'))));
      tools([['Руководства', 'Чтение нот, аккорды, ритм, слух — коротко и с примерами'], ['Видео-гайд', 'Как снять красивое видео с лучами'], ['Сообщить об ошибке', 'Описание и журнал — в один клик'], ['Сообщество', 'Новости, идеи и голосования']], 'Скоро')(q);
    }
  }
  SECTIONS.guide = { key: 'F12', ic: 'i-guide', title: 'Guide', tabs: ['Старт', 'Разделы', 'Клавиши', 'О программе'], panel: true, quick: guidePanel };

  /* ======================= Sheets (F5): окно для PDF и картинок ======================= */
  const VW = { url: '', kind: '', name: '', z: 1, fit: true };
  let vw = null;
  function vwBuild() {
    vw = el('section', 'hb-view ui'); vw.id = 'hbView';
    vw.innerHTML = '<header><svg class="ic"><use href="#i-sheets"/></svg><span id="hbVName">Sheets</span><em>F5</em><button title="Закрыть">✕</button></header><div class="hb-vbar" id="hbVBar"></div><div class="hb-vbody" id="hbVBody"></div><i class="hb-vrsz"></i>';
    document.body.appendChild(vw);
    const hd = vw.querySelector('header');
    hd.querySelector('button').onclick = () => vwShow(false);
    hd.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button')) return; e.preventDefault(); hd.setPointerCapture(e.pointerId);
      const z = uiZ(), sx = e.clientX, sy = e.clientY, L0 = vw.offsetLeft, T0 = vw.offsetTop;
      const mv = ev => { vw.style.left = Math.max(0, Math.min(innerWidth / z - 80, L0 + (ev.clientX - sx) / z)) + 'px'; vw.style.top = Math.max(0, Math.min(innerHeight / z - 40, T0 + (ev.clientY - sy) / z)) + 'px'; };
      const up = () => { hd.removeEventListener('pointermove', mv); hd.removeEventListener('pointerup', up); vwRemember(); };
      hd.addEventListener('pointermove', mv); hd.addEventListener('pointerup', up);
    });
    const rz = vw.querySelector('.hb-vrsz');
    rz.addEventListener('pointerdown', e => {
      e.preventDefault(); rz.setPointerCapture(e.pointerId); const z = uiZ(), sx = e.clientX, sy = e.clientY, W0 = vw.offsetWidth, H0 = vw.offsetHeight;
      const mv = ev => { vw.style.width = Math.max(300, W0 + (ev.clientX - sx) / z) + 'px'; vw.style.height = Math.max(220, H0 + (ev.clientY - sy) / z) + 'px'; if (VW.kind === 'img') vwZoom(); };
      const up = () => { rz.removeEventListener('pointermove', mv); rz.removeEventListener('pointerup', up); vwRemember(); };
      rz.addEventListener('pointermove', mv); rz.addEventListener('pointerup', up);
    });
    const r = P.viewRect; if (r) Object.assign(vw.style, { left: r.L + 'px', top: r.T + 'px', width: r.W + 'px', height: r.H + 'px' });
    else vw.style.height = '620px';                                    // первый раз — высокое; vwFit опустит низ до клавиш
    vwBar(); vwBody();
  }
  const vwRemember = () => { P.viewRect = { L: vw.offsetLeft, T: vw.offsetTop, W: vw.offsetWidth, H: vw.offsetHeight }; save(); };
  function vwBar() {
    const b = $('hbVBar'); b.innerHTML = '';
    b.append(btn('Открыть…', vwOpen, VW.url ? '' : 'acc'));
    if (VW.kind === 'img') b.append(btn('−', () => { VW.fit = false; VW.z = Math.max(.2, VW.z / 1.2); vwZoom(); }), Object.assign(el('span', 'px-chip'), { id: 'hbVZ', textContent: Math.round(VW.z * 100) + '%' }),
      btn('+', () => { VW.fit = false; VW.z = Math.min(5, VW.z * 1.2); vwZoom(); }), btn('По ширине', () => { VW.fit = true; vwZoom(); }, VW.fit ? 'on' : ''));
    const op = Object.assign(el('input'), { type: 'range', min: .25, max: 1, step: .05, value: P.viewOp, title: 'Прозрачность окна' });
    op.oninput = () => { P.viewOp = +op.value; vw.style.opacity = P.viewOp; }; op.onchange = save;
    b.append(el('span', 'px-dim', 'Видимость'), op,
      btn('Под лучами', () => { P.viewBehind = !P.viewBehind; vw.classList.toggle('behind', P.viewBehind); save(); vwBar(); }, P.viewBehind ? 'on' : ''));
    vw.style.opacity = P.viewOp; vw.classList.toggle('behind', !!P.viewBehind);
  }
  function vwBody() {
    const body = $('hbVBody'); body.innerHTML = '';
    $('hbVName').textContent = VW.name || 'Sheets';
    if (!VW.url) { body.append(el('div', 'hb-vdrop', '<div><b>Ноты перед глазами</b>Открой PDF или картинку с нотами — или перетащи файл в окно.<br>Окно двигается за заголовок, делается прозрачным и может встать под лучи.</div>')); return; }
    if (VW.kind === 'pdf') { const f = el('iframe'); f.src = VW.url; body.append(f); }
    else { const im = el('img'); im.src = VW.url; im.onload = vwZoom; im.draggable = false; body.append(im); }
  }
  function vwZoom() {
    const im = vw && vw.querySelector('.hb-vbody img'); if (!im || !im.naturalWidth) return;
    if (VW.fit) VW.z = Math.max(.05, ($('hbVBody').clientWidth - 2) / im.naturalWidth);
    im.style.width = Math.round(im.naturalWidth * VW.z) + 'px';
    const zc = $('hbVZ'); if (zc) zc.textContent = Math.round(VW.z * 100) + '%';
  }
  function vwLoad(url, name) {
    VW.url = url; VW.name = name; VW.kind = /\.pdf$/i.test(name) ? 'pdf' : 'img'; VW.fit = true; VW.z = 1;
    if (!vw) vwBuild(); vwShow(true); vwBar(); vwBody();
  }
  async function vwOpen() {
    if (A) { const [p] = await A.open({ title: 'PDF или картинка с нотами', filters: [{ name: 'Ноты', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif'] }] }); if (!p) return; P.viewLast = p; save(); vwLoad(fileUrl(p), base(p)); return; }
    const f = await X.pickLocal('.pdf,image/*'); if (f) vwLoad(URL.createObjectURL(f), f.name);
  }
  const vwBtn = () => document.querySelector('.dk .di[data-sec="view"]');
  function vwShow(on) {
    if (!vw) { if (!on) return; vwBuild(); if (P.viewLast && A) { VW.url = fileUrl(P.viewLast); VW.name = base(P.viewLast); VW.kind = /\.pdf$/i.test(P.viewLast) ? 'pdf' : 'img'; vwBar(); vwBody(); } }
    vw.style.display = on ? '' : 'none';
    const b = vwBtn(); if (b) b.classList.toggle('on-win', on);
  }
  const vwToggle = () => vwShow(!vw || vw.style.display === 'none');
  addEventListener('drop', e => {
    const f = e.dataTransfer && e.dataTransfer.files[0]; if (!f || !/\.(pdf|png|jpe?g|webp|gif)$/i.test(f.name)) return; e.preventDefault();
    vwLoad(f.path ? fileUrl(f.path) : URL.createObjectURL(f), f.name);
  });
  X.viewer = { load: vwLoad, toggle: vwToggle };

  /* ---------- кнопки верхней панели и клавиши ---------- */
  const mkBtn = (id, ic, label, key) => { const b = el('button', 'di', '<svg class="ic"><use href="#' + ic + '"/></svg><span>' + label + '</span><kbd>' + key + '</kbd>'); b.dataset.sec = id; b.onclick = () => openSec(id); return b; };
  const padBtn = document.querySelector('.dk .di[data-sec="color"]'), setBtn = document.querySelector('.dk .di[data-sec="settings"]');
  if (padBtn && !vwBtn()) padBtn.after(mkBtn('view', 'i-sheets', 'Sheets', 'F5'));
  if (setBtn && !document.querySelector('.dk .di[data-sec="guide"]')) setBtn.before(mkBtn('guide', 'i-guide', 'Guide', 'F12'));
  FKEYS.F5 = 'view'; FKEYS.F12 = 'guide';
  DOCK.push(['view', 'Sheets'], ['guide', 'Guide']);
  const os0 = openSec;
  openSec = function (name) { if (name === 'view') return vwToggle(); return os0.apply(this, arguments); };

  /* ---------- раскладка под размер окна ----------
     верхняя панель: ступени плотности, пока кнопки задевают логотип, правую группу или край окна;
     Sheets: тот же масштаб, что у остальных окон, и всегда в окне и над клавишами */
  const dockParts = () => [document.querySelector('.topbar .mark'), document.querySelector('.dk.main'), document.querySelector('.dk.end')];
  function dockTight() {
    const [m, a, e] = dockParts(); if (!a || !e) return false;
    const rm = m ? m.getBoundingClientRect() : { right: 0 }, ra = a.getBoundingClientRect(), re = e.getBoundingClientRect();
    return ra.left < rm.right + 6 || ra.right > re.left - 6 || re.right > innerWidth + .5 || a.scrollWidth > a.clientWidth + 1;
  }
  function dockFit() {
    const b = document.body; b.classList.remove('dk-l1', 'dk-l2', 'dk-l3');
    for (let l = 1; l <= 3 && dockTight(); l++) b.classList.add('dk-l' + l);
  }
  // высота клавиш (--P: «30vh» или px)
  const keysPx = () => { const v = getComputedStyle(document.documentElement).getPropertyValue('--P').trim(); return /vh$/.test(v) ? parseFloat(v) * innerHeight / 100 : parseFloat(v) || 0; };
  function vwFit() {
    if (!vw) return;
    const z = uiZ(); vw.style.zoom = z;
    if (vw.style.display === 'none') return;
    const W = innerWidth / z, H = innerHeight / z, keyTop = (innerHeight - keysPx()) / z;
    const floor = Math.max(160, Math.min(H, keyTop) - 8);                             // нижняя граница: над клавишами
    let w = Math.min(vw.offsetWidth, W - 12), h = Math.min(vw.offsetHeight, floor - 50);
    h = Math.max(Math.min(220, floor - 50), h);
    const L = Math.max(6, Math.min(vw.offsetLeft, W - w - 6)), T = Math.max(50, Math.min(vw.offsetTop, floor - h));
    Object.assign(vw.style, { left: L + 'px', top: T + 'px', width: w + 'px', height: h + 'px' });
    if (VW.kind === 'img') vwZoom();
  }
  const az0 = applyZoom;
  applyZoom = function () { const r = az0.apply(this, arguments); dockFit(); vwFit(); return r; };
  addEventListener('resize', () => { dockFit(); vwFit(); });
  const ap2 = applyPrefs; applyPrefs = function () { const r = ap2.apply(this, arguments); dockFit(); return r; };   // кнопки прячут и показывают в Settings → UI
  const vs0 = vwShow; vwShow = function (on) { vs0(on); if (on) vwFit(); };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(dockFit);

  /* ---------- окно пошире для Орбиты; вкладки Орбиты прячутся на экране игры ---------- */
  const rs1 = renderSheet;
  renderSheet = function () {
    if (sec === 'keys') SECTIONS.keys.tabs = [];                       // Орбита без вкладок: все категории видны сразу
    $('sheet').classList.toggle('hubmode', sec === 'keys');
    return rs1.apply(this, arguments);
  };
  applyPrefs();
})();
