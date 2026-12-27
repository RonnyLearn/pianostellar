// Run with npm run test:audio. The renderer is isolated from the user's session.
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const assert = require('node:assert/strict');

app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.setPath('userData', path.join(app.getPath('temp'), 'PianoStellar-audio-tests'));

const timer = setTimeout(() => { console.error('Audio test timeout'); app.exit(1); }, 90000);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1250, height: 820,
    webPreferences: { backgroundThrottling: false, partition: 'audio-tests' } });
  const wc = win.webContents, errors = [];
  wc.session.setPermissionRequestHandler((_, permission, cb) => cb(false));
  wc.session.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] }, (_, cb) => cb({ cancel: true }));
  wc.on('console-message', e => {
    if (e.level === 'error' && !e.message.includes('ERR_BLOCKED')) errors.push(e.message);
  });
  const run = fn => wc.executeJavaScript('Promise.resolve().then(' + fn.toString() + ').catch(e => ({ failure: e.stack || String(e) }))', true)
    .then(result => { if (result?.failure) throw Error(result.failure); return result; });
  const entry = path.resolve(process.argv[2] || 'web/index.html');
  await win.loadFile(entry);
  const report = await run(async () => {
    await sound.loaded;
    const check = (ok, text) => { if (!ok) throw Error(text + ' ' + JSON.stringify(metrics)); };
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const metrics = {};
    for (let i = 0; i < 100 && !(sound.res.conv.buffer && sound.rev.conv.buffer); i++) await sleep(20);
    check(sound.ready && sound.res.conv.buffer && sound.rev.conv.buffer, 'SoundFont and impulse responses');
    // Reuse the loaded SF2 and IRs but render through a fresh, real Web Audio graph.
    async function render(seconds, play, options = {}, sr = sound.ctx.sampleRate) {
      const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sr), sr);
      const engine = Object.create(GlowPianoSound.prototype);
      Object.assign(engine, {
        ctx, ready: true, sf: sound.sf, regions: sound.regions, buffers: sound.buffers,
        o: { ...sound.o, mirrorOut: '', srcFor: null, gainFor: null, ...options },
        _ctxKey: sound._ctxKey, _resKey: sound._resKey, _irKey: sound._irKey,
        _ranges: {}, _softness: {}, _pending: new Map(), _mechanics: new Set(),
        voices: new Map(), live: new Set(), down: new Set(), pedalHeld: new Map(),
        pedalLvl: 0, cc: { vol: 1, expr: 1 }
      });
      engine._graph();
      if (sr === sound.ctx.sampleRate) {
        engine.res.conv.buffer = sound.res.conv.buffer;
        engine.rev.conv.buffer = sound.rev.conv.buffer;
      }
      engine.set({});
      play(engine);
      const audio = await ctx.startRendering();
      const left = audio.getChannelData(0), right = audio.getChannelData(1);
      let peak = 0;
      for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
      check(Number.isFinite(peak) && peak <= 1.001, 'Invalid samples or clipping ' + peak);
      function db(t, duration = .08) {
        const first = Math.round(t * sr), n = Math.round(duration * sr);
        let energy = 0;
        for (let i = first; i < first + n; i++) energy += left[i] ** 2 + right[i] ** 2;
        return +Math.max(-150, 10 * Math.log10(energy / (2 * n))).toFixed(2);
      }
      return { db, peak, left, right };
    }
    function strike(s, m, vel, t, length = .1) {
      s.noteOn(m, vel, { when: t, feel: 0 });
      check(s.voices.has(m), 'Missing key ' + m + ' at velocity ' + vel);
      s.noteOff(m, { when: t + length });
    }

    const attacks = [];
    // Small batches keep the audio graph close to the size used during live playing.
    for (let first = 21; first <= 108; first += 8) {
      const full = await render(4, s => {
        for (let i = 0; i < 8; i++) strike(s, first + i, 84, .15 + i * .48);
      });
      for (let i = 0; i < 8; i++) attacks.push(full.db(.175 + i * .48));
    }
    metrics.keyboard = { keys: attacks.length, quietest: Math.min(...attacks), loudest: Math.max(...attacks) };
    check(attacks.every(x => x > -45), 'Silent key ' + (21 + attacks.findIndex(x => x <= -45)));
    const velocities = [24, 32, 33, 48, 49, 63, 64, 79, 80, 95, 96, 111, 112, 127];
    const dry = { reverb: { ...sound.o.reverb, room: 'none' }, sympathetic: 0, resonance: 0 };
    const dynamics = await render(velocities.length * 1.35, s => {
      velocities.forEach((v, i) => strike(s, 60, v, .3 + i * 1.35));
    }, dry);
    const levels = velocities.map((_, i) => dynamics.db(.325 + i * 1.35));
    metrics.dynamics = Object.fromEntries(velocities.map((v, i) => [v, levels[i]]));
    for (let i = 1; i < levels.length; i++) {
      check(levels[i] > levels[i - 1], 'Velocity inversion at ' + velocities[i]);
      if (velocities[i] === velocities[i - 1] + 1)
        check(levels[i] - levels[i - 1] < 1, 'Volume jump at ' + velocities[i]);
    }
    const pedal = await render(7, s => {
      [0, .45, 1].forEach((amount, i) => {
        const t = .25 + 2.2 * i;
        s.setPedal(amount, t - .03);
        strike(s, 60, 94, t, .12);
        s.setPedal(false, t + .8);
      });
    }, dry, sound.ctx.sampleRate === 48000 ? 44100 : 48000);
    metrics.pedal = [0, 1, 2].map(i => [.03, .17, .45, 1.65].map(t => pedal.db(.25 + 2.2 * i + t)));
    const [normal, half, fullPedal] = metrics.pedal;
    check(normal[1] > normal[0] - 18 && normal[2] < normal[1] - 12, 'Abrupt or stuck release');
    check(normal[2] + 5 < half[2] && half[2] + 3 < fullPedal[2] && fullPedal[3] < -78, 'Sustain/half-pedal');
    const repeats = await render(4, s => {
      s.setPedal(true, .2);
      for (let i = 0; i < 22; i++) strike(s, 60, 90, .25 + i * .085, .01);
      s.setPedal(false, 2.16);
    });
    metrics.repeats = Array.from({ length: 22 }, (_, i) => repeats.db(.275 + i * .085, .045));
    check(metrics.repeats.every(x => x > -43) && repeats.db(3.88) < -65, 'Retrigger or pedal cutout');
    return metrics;
  });
  console.log(report);
  console.log(await run(async () => {
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const check = (ok, text) => { if (!ok) throw Error(text); };
    const keyboard = (code, down, extra = {}) => dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, ...extra }));
    const button = name => [...document.querySelectorAll('#quick button')].find(b => b.textContent === name);
    cat = 'sound'; openSec('settings');
    check(document.querySelectorAll('.stg-cards .sec').length > 10, 'Settings did not render');
    const masterToggle = () => document.querySelector('.stg-cards input[type=checkbox]').click();
    masterToggle();
    check(!P.sndRealism && sound.o.filterMode === 'current' && sound.o.releaseMul === 1, 'Standard sound');
    masterToggle();
    check(sound.o.filterMode === 'realism' && sound.o.hammerNoise > 0, 'Realism master');
    setProPiano();
    check(sound.o.reverb.room === 'hall' && sound.o.unison > 0, 'Pro sound');
    for (const preset of Object.values(window.__plus.VOICE_PRESETS)) {
      button(preset.label).click();
      check(sound.o.releaseMul === 1 && sound.o.damperNoise === preset.release, 'Damper and release linked');
    }
    check(loadPrefs({sndRelease: 40}).sndRelease === 1 && loadPrefs({sndRelease: 0, sndHammer: 0}).sndRelease === 1, 'Legacy release');
    P.sndKeyVelPreset = 'custom'; renderSheet();
    check(document.querySelectorAll('.vel-kb [data-note]').length === 88, 'Per-key editor');
    closeSheet();
    setRealism(true);
    const chord = ['Digit1','KeyQ','KeyW','KeyT','KeyU','KeyA','KeyZ','KeyM'];
    for (const code of chord) keyboard(code, true);
    const strengths = [...sound.voices.values()].map(v => v[0].vel);
    check(strengths.length === chord.length && Math.max(...strengths) - Math.min(...strengths) <= 7, 'Chord dynamics');
    for (const code of chord) keyboard(code, false);
    check(!sound.down.size, 'QWERTY release');
    keyboard('Digit1', true, { ctrlKey: true }); keyboard('KeyJ', true, { ctrlKey: true });
    check(sound.voices.has(21) && sound.voices.has(108), 'Off-screen keys');
    keyboard('Digit1', false); keyboard('KeyJ', false);
    keyboard('Digit3', true, { shiftKey: true }); keyboard('Digit4', true);
    keyboard('Digit3', false);
    check(sound.down.has(41), 'Same key held by second finger');
    keyboard('Digit4', false);
    keyboard('Space', true); keyboard('KeyT', true); keyboard('KeyT', false);
    check(sound.pedalHeld.has(60), 'Space sustain');
    keyboard('Space', false);
    check(!sound.pedalHeld.size, 'Pedal up');
    keyboard('KeyT', true);
    const held = sound.voices.get(60)[0];
    check(held.sources.length === 2, 'Unison source');
    sound.noteOn(60, 90, { tag: 'player', src: 'playback' });
    sound.noteOff(60, { tag: 'player' });
    sndTest(); sndTest(); sound.flush('test');
    check(sound.voices.get(60)[0] === held && !held.released, 'Player or test muted live key');
    keyboard('KeyT', false);
    sound.allSoundOff();
    await sleep(250);
    check(!sound.live.size && !sound._mechanics.size && !sound.voices.size, 'Unreleased sound sources');
    sound.set({ maxVoices: 32 });
    sound.setPedal(1);
    for (let m = 28; m < 68; m++) { sound.noteOn(m, 85); sound.noteOff(m); }
    await sleep(350);
    check([...sound.live].filter(v => !v.dead).length <= 32, 'Polyphony limit');
    sound.noteOn(72, 90); sound.setPedal(0);
    check(sound.down.has(72), 'Held key cut off with pedal');
    sound.noteOff(72); sound.allSoundOff();
    P.sndHuman = 17; P.sndRelease = 1.7; P.sndStereo = 0; P.sndHammerPosition = 0;
    applyPrefs();
    await sleep(450);
    return { chord: strengths, live: sound.live.size, mechanics: sound._mechanics.size };
  }));
  await win.loadFile(entry);
  const saved = await run(async () => {
    await sound.loaded;
    const o = sound.o;
    return [o.humanize, o.releaseMul, o.stereo, o.hammerPosition];
  });
  assert.deepEqual(saved, [.17, 1.7, 0, 0]);
  console.log('Sound controls, keyboard, pedal, voice cleanup and preferences passed');
  assert.deepEqual(errors, []);
  clearTimeout(timer);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });

