# PianoStellar

A desktop piano visualizer for Windows (Electron). You play with the mouse, a QWERTY keyboard or MIDI, and the piano lights up. It adds note beams, a neon line, particles, live and space backgrounds, SoundFont sound, a MIDI player, games and recording. The interface is in Russian with English section names.

State as of 24 October 2026, version 0.1.0. On that date the project was:
- moved here from `C:\Users\ilaro\Music\PianoGlow_дизайн`;
- merged into this one folder: the page is in `web\`, and the former ~50 module files are now a few files, one per system.

## Layout

```
PianoStellar\
  main.js, preload.js, splash.html   Electron: window, splash, IPC; preload = bridge to the page
  icon.ico                           app and exe icon
  package.json, package-lock.json    npm scripts and the electron-builder config
  fonts-cache\                       offline copies of the UI fonts (main.js serves them)
  web\                               the app page
    index.html     interface: top bar, sections, settings, pedal strip, staff, the page's main script
    piano.js       keyboard: light, shadows, key physics, themes, input (GlowPiano)
    sound.js       SoundFont (.sf2) sound on Web Audio (GlowPianoSound)
    effects.js     neon line, note beams, sparks/dust/fog, live background
    space.js       space backgrounds: 11 cosmos scenes, black hole, Milky Way, switcher, menu previews
    sky-data.js    sky maps for the black hole and Milky Way (8.9 MB, loaded only when one is chosen)
    settings.js    the fine-tuning panel inside Settings (GlowPianoSettings)
    features.js    add-ons: MIDI files, player, weather, top-bar sections, SoundFonts, Orbit/Sheets/Guide
    sounds\        built-in piano SalC5Light2.sf2 + its license
  node_modules\, dist\               dependencies and build output
```

## Run and build

```
cd D:\PianoStellar
npm start            # run from the sources
npm run dist:win     # build: dist\PianoStellar-0.1.0-portable.exe and dist\win-unpacked\PianoStellar.exe
```

- **The build** packs `main.js`, `preload.js`, `splash.html`, `icon.ico`, `fonts-cache\` and `web\` into `app.asar`.
- **User data** lives in `%APPDATA%\PianoStellar`. Screenshots go to `Pictures\PianoStellar`.

Tools: Electron 44, electron-builder 26, Node at `C:\Program Files\nodejs`.

## How the page is put together

`index.html` loads five files in this order: `piano.js`, `sound.js`, `effects.js`, `space.js`, `settings.js`. Then comes its main script, then `features.js`.

- **Load order matters.** Every merged file is a chain of self-contained blocks `(function (root) { 'use strict'; … })`, each starting with its own header comment, and the blocks are kept in that order.
- **Exports:**
  - each block exports one global: `GlowPiano`, `GlowPianoSound`, `GlowPianoNeon`, `GlowBeams`, `GlowSparks`, `GlowBackdrop`, `GlowSpaceFX`, `GlowCosmos`, `GlowSky`, `GlowBlackHole`, `GlowMilkyWay`, `GlowSpace`, `GlowPianoSettings`, `GlowMidi`, `GlowPlayer`, `GlowWeather`;
  - the page's previews are `GlowSpaceThumbs` (JPEG data URLs at the end of `space.js`).
- **Add-ons in `features.js`** use the page's globals, such as `piano`, `P` (saved settings), `SECTIONS`, `openSec` and `FKEYS`, plus the shared `window.__plus`. They only add to the page; they don't replace it.
- **The space scenes** were ported from github.com/RonnyLearn/visualizations. 11 of 35 were kept; don't bring back the removed ones. Each scene is a `GlowCosmos.register(...)` block in `space.js`.
- **Outside the asar**, every file gets a `?v=` cache-buster.

## The interface now

**Top bar:**

| Item | Key | What it is |
|---|---|---|
| Logo | | PianoStellar |
| Library | F1 | |
| Mode | F2 | Orbit games hub |
| Multiplayer | F3 | Layout only, no server |
| Player | F4 | |
| Sheets | F5 | Floating window for PDF and image sheets |
| SoundFonts | F6 | |
| Sheet Pad | F7 | Notepad |
| Record | F8 | |
| Инструменты | F9 | |
| FPS counter | | |
| Profile | F10 | |
| Guide | F12 | |
| Settings | Esc | |
| Window buttons | | |

At the bottom left is the pedal/velocity strip and metronome; at the bottom right, the note staff.

**Settings** has 16 categories: General, Audio · Beams, Particles, Lighting, Scene, Space, Palette, Camera, Text · Controls, MIDI, Hotkeys · Layout, Record, Social.

**Games** (Mode / Orbit): seven work:
- Чтение нот
- Интервалы на слух
- Аккорды на слух
- Сыграй аккорд
- Гаммы и арпеджио
- Абсолютный слух
- Эхо созвездия

The other cards are "скоро" placeholders.

**Sound**: the built-in piano plus any .sf2 files from your own folder, with layers per key range.

**Sustain on the Space key** has three modes: HOLD, INVERT, TOGGLE.

**Backgrounds:**
- the live background has 10 styles and is off by default;
- the space backgrounds are 11 cosmos scenes, the black hole and the Milky Way.

## The piano now

- **Light:** a lamp above the keys, PianoGlow-style. Sounding notes cast their colour onto the keys around them. There is no light from the front of pressed keys.
- **Shadows:** black keys cast soft shadows forward onto the white keys, clearly visible by default.
  - Defaults: `shadows: 1`, `contrast: 1.35`, `blackRaise: 7`.
  - The shadow geometry is computed in PianoGlow key proportions (key length ≈ 5.2 widths, uniform `uYS`), then stretched to the real key height.
- **Startup:** the page opens the piano with preset `night`, theme 0, overlay 1 and range 36–96.
- **Performance:**
  - All shaders compile asynchronously (`KHR_parallel_shader_compile`): piano, neon, beams (one program per beam style, built when first used), backdrop (built only when a style is on) and space scenes.
  - The piano redraws only when something changes; an idle piano costs 0 draws.
  - Dithering removes banding.

## Rules the code follows

- **Shaders never block the page.** No synchronous link-status reads at startup.
- **No texture sampling inside shader loops.** Direct3D/ANGLE takes minutes to compile them.
- **Space backgrounds yield GPU time to the piano.**
- **Particles only rise.** Effect colours come from the notes (the neon or piano palette).
- **Testing happens in hidden Electron windows** (`node_modules\electron\dist\electron.exe` with `web\index.html`) using CDP screenshots, so the window is never shown or focused.
