const { app, BrowserWindow, WebContentsView, Menu, session, net, screen, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// страница лежит в web/ — и в разработке, и в сборке (electron-builder кладёт web/ в app.asar как есть)
const SRC = path.join(__dirname, 'web');
const ENTRY = path.join(SRC, 'index.html');
const ICON = [path.join(__dirname, 'icon.ico')].find(f => fs.existsSync(f));

const ALLOWED = new Set(['media', 'midi', 'midiSysex', 'speaker-selection']);
const T0 = Date.now();

// своя папка данных %APPDATA%\PianoStellar (папка PianoGlow — у оригинального приложения-образца).
// Раньше данные лежали в glow-piano-app — переносим, чтобы не потерять настройки и кэш шейдеров.
const USER_DATA = path.join(app.getPath('appData'), 'PianoStellar');
const OLD_DATA = path.join(app.getPath('appData'), 'glow-piano-app');
if (!fs.existsSync(USER_DATA) && fs.existsSync(OLD_DATA)) {
  try { fs.renameSync(OLD_DATA, USER_DATA); } catch (e) { try { fs.cpSync(OLD_DATA, USER_DATA, { recursive: true }); } catch (e2) {} }
}
app.setPath('userData', USER_DATA);

// Бэкенд WebGL. D3D11 (стандартный в Windows): с прогретым кэшем шейдеров старт ~1,5 с, но без кэша
// (первый запуск, правка шейдера) сборка идёт ~95 с. OpenGL собирает за ~12 с, но при сворачивании окна
// GPU-процесс падает (exit_code=34) и все WebGL-контексты теряются. Vulkan теряет их сразу при запуске.
// Поэтому по умолчанию D3D11; для сессий правки шейдеров можно PIANOSTELLAR_ANGLE=gl (не сворачивать!).
const ANGLE = process.env.PIANOSTELLAR_ANGLE || 'd3d11';
if (ANGLE !== 'd3d11') app.commandLine.appendSwitch('use-angle', ANGLE);

// Свёрнутое или перекрытое окно Chromium «усыпляет» и выбрасывает его кадры — после разворота
// игра секунду-полторы пустая, будто грузится заново. Держим её всегда живой.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// Страница подключает Google Fonts через <link> в <head> — он блокирует загрузку, пока не придёт CSS
// (в замерах до 17 с). Отдаём шрифты из локального кэша; чего нет — один раз качаем и сохраняем.
// В сборке кэш из комплекта лежит в app.asar (только чтение), новые файлы пишем в userData.
const FONT_CACHE = path.join(__dirname, 'fonts-cache');
const fontWriteDir = () => app.isPackaged ? path.join(app.getPath('userData'), 'fonts-cache') : FONT_CACHE;
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const fontRel = u => u.host === 'fonts.googleapis.com'
  ? path.join('css', crypto.createHash('sha1').update(u.pathname + u.search).digest('hex').slice(0, 16) + '.css')
  : path.join('files', ...u.pathname.split('/').filter(Boolean));
const fontType = f => f.endsWith('.css') ? 'text/css; charset=utf-8' : f.endsWith('.woff2') ? 'font/woff2' : f.endsWith('.woff') ? 'font/woff' : 'font/ttf';
async function serveFont(req) {
  const rel = fontRel(new URL(req.url)), file = path.join(fontWriteDir(), rel);
  const reply = body => new Response(body, { headers: { 'content-type': fontType(rel), 'access-control-allow-origin': '*' } });
  const have = [path.join(FONT_CACHE, rel), file].find(f => fs.existsSync(f));
  if (have) return reply(fs.readFileSync(have));
  const res = await net.fetch(req, { bypassCustomProtocolHandlers: true });
  if (!res.ok) return res;
  const buf = Buffer.from(await res.arrayBuffer());
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, buf); } catch (e) { console.warn('[fonts] не удалось сохранить', file, e.message); }
  return reply(buf);
}

// Без системной рамки Windows 11 всё равно скругляет углы окна и рисует вокруг тонкую рамку.
// Просим DWM: углы прямые (DWMWA_WINDOW_CORNER_PREFERENCE = DONOTROUND), рамки нет (DWMWA_BORDER_COLOR = COLOR_NONE).
// Тень, привязка к краям экрана и изменение размера за край остаются системными. На Windows 10 вызов просто ничего не меняет.
function squareCorners(win) {
  if (process.platform !== 'win32') return;
  try {
    const koffi = require('koffi');
    const set = koffi.load('dwmapi.dll').func('long __stdcall DwmSetWindowAttribute(intptr_t hwnd, uint32_t attr, _In_ uint32_t *val, uint32_t size)');
    const h = win.getNativeWindowHandle(), hwnd = h.length >= 8 ? h.readBigInt64LE(0) : BigInt(h.readInt32LE(0));
    set(hwnd, 33, [1], 4);
    set(hwnd, 34, [0xFFFFFFFE], 4);
  } catch (e) { console.warn('[app] углы окна:', e.message); }
}

// свои кнопки окна в верхней панели страницы (preload.js)
// «развернуть» — своё: окно без системной рамки и без растягивания Windows разворачивалось криво (1904×1064),
// поэтому занимаем рабочую область экрана сами и помним прежнее место
const isMax = w => !!w._maxPrev;
function toggleMax(w) {
  if (w._full || w._anim) return;                                    // в полном экране и во время перехода «развернуть» не трогает окно
  // плавно, как полный экран (morph): снимок окна растягивается до рабочей области или сжимается обратно
  if (w._maxPrev) { const b = w._maxPrev; w._maxPrev = null; morph(w, b); }
  else { w._maxPrev = w.getBounds(); morph(w, screen.getDisplayMatching(w._maxPrev).workArea); }
  if (!w.webContents.isDestroyed()) w.webContents.send('win-state', isMax(w));
}
ipcMain.on('win', (e, cmd) => {
  const w = BrowserWindow.fromWebContents(e.sender); if (!w) return;
  if (cmd === 'min') w.minimize();
  else if (cmd === 'max') toggleMax(w);
  else if (cmd === 'close') w.close();
});
ipcMain.on('win-ismax', e => { const w = BrowserWindow.fromWebContents(e.sender); e.returnValue = !!(w && isMax(w)); });
// частота обновления экрана, на котором окно (Гц): космический фон уступает видеокарту, если пианино не успевает за экраном
ipcMain.on('win-hz', e => { const w = BrowserWindow.fromWebContents(e.sender); let hz = 0; try { hz = screen.getDisplayMatching(w.getBounds()).displayFrequency || 0; } catch (x) {} e.returnValue = hz; });
// изменение размера окна за край страницы: страница сообщает, за какой край взялись, дальше окно ведёт сам главный
// процесс — по положению курсора на экране, пока левая кнопка мыши зажата (страница теряет мышь, как только окно
// начинает менять размер, поэтому считать на ней ненадёжно)
let lbDown = null;
try { const koffi = require('koffi'), gak = koffi.load('user32.dll').func('short __stdcall GetAsyncKeyState(int vKey)'); lbDown = () => (gak(0x01) & 0x8000) !== 0; } catch (e) {}
ipcMain.on('win-resize', (e, edge) => {
  const w = BrowserWindow.fromWebContents(e.sender); if (!w || isMax(w) || w._full || w.isFullScreen() || typeof edge !== 'string') return;
  clearInterval(w._resizeT);
  const b0 = w.getBounds(), p0 = screen.getCursorScreenPoint(), t0 = Date.now();
  w._resizeT = setInterval(() => {
    if (lbDown ? !lbDown() : Date.now() - t0 > 15000) { clearInterval(w._resizeT); return; }
    const p = screen.getCursorScreenPoint(), dx = p.x - p0.x, dy = p.y - p0.y, b = Object.assign({}, b0);
    if (edge.includes('e')) b.width = Math.max(800, b0.width + dx);
    if (edge.includes('w')) { b.width = Math.max(800, b0.width - dx); b.x = b0.x + b0.width - b.width; }
    if (edge.includes('s')) b.height = Math.max(450, b0.height + dy);
    if (edge.includes('n')) { b.height = Math.max(450, b0.height - dy); b.y = b0.y + b0.height - b.height; }
    const c = w.getBounds(); if (c.x !== b.x || c.y !== b.y || c.width !== b.width || c.height !== b.height) w.setBounds(b);
  }, 8);
});
ipcMain.on('win-resize-end', e => { const w = BrowserWindow.fromWebContents(e.sender); if (w && !lbDown) clearInterval(w._resizeT); });

function createWindow() {
  // окно 16:9 как на образце: 1920×1080 по содержимому, на маленьком экране — уменьшенное в той же пропорции
  const wa = screen.getPrimaryDisplay().workAreaSize;
  const k = Math.min(1, (wa.width - 40) / 1920, (wa.height - 60) / 1080);
  const win = new BrowserWindow({
    width: Math.round(1920 * k),
    height: Math.round(1080 * k),
    useContentSize: true,
    center: true,
    title: 'PianoStellar',
    frame: false,                                                     // без системного заголовка: свои кнопки в верхней панели
    // без «толстой» рамки: у неё Windows 11 всегда рисует серую линию в 1 px по краям окна (её не убрать цветом рамки).
    // Размер окна меняют свои невидимые зоны по краям страницы (preload.js → win-bounds)
    // resizable: false — иначе Electron оставляет у краёв свою (здесь нерабочую) зону растягивания и страница не получает мышь;
    // окно всё равно растягивается — своими зонами по краям (win-resize), разворачивается — своей кнопкой и двойным щелчком
    thickFrame: false, resizable: false, maximizable: false, minWidth: 800, minHeight: 450,
    backgroundColor: '#000000',
    show: false,
    ...(ICON ? { icon: ICON } : {}),
    // без backgroundThrottling страница под заставкой считается скрытой и не рисует кадры
    // autoplayPolicy: звук рояля работает сразу, без первого клика (например, когда играют на MIDI-клавиатуре)
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required', preload: path.join(__dirname, 'preload.js') },
  });
  // заголовок окна не берём из <title> страницы
  win.on('page-title-updated', e => e.preventDefault());
  squareCorners(win);
  // двойной щелчок по верхней панели (она — заголовок окна) — развернуть / вернуть, своим способом
  win.hookWindowMessage(0x00A3, () => toggleMax(win));                                  // WM_NCLBUTTONDBLCLK
  // полный экран: странице — чтобы спрятать зоны растягивания и подписать кнопку
  win.on('enter-full-screen', () => { win._full = true; if (!win.webContents.isDestroyed()) win.webContents.send('win-full', true); });
  win.on('leave-full-screen', () => { win._full = false; if (!win.webContents.isDestroyed()) win.webContents.send('win-full', false); });
  // развёрнутое окно потащили за заголовок — оно больше не «развёрнуто»
  win.on('moved', () => { if (!win._maxPrev || win._anim || win._full) return; const a = screen.getDisplayMatching(win.getBounds()).workArea, b = win.getBounds();
    if (a.x !== b.x || a.y !== b.y) { win._maxPrev = null; if (!win.webContents.isDestroyed()) win.webContents.send('win-state', false); } });

  // заставка поверх страницы, пока та загружается и компилирует шейдеры. Фон вида прозрачный:
  // чёрный фон рисует сама заставка и в конце растворяет его — под ним уже идущая игра, без чёрного кадра
  const splash = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false } });
  splash.setBackgroundColor('#00000000');
  win.contentView.addChildView(splash);
  const fit = () => { const [w, h] = win.getContentSize(); splash.setBounds({ x: 0, y: 0, width: w, height: h }); };
  fit(); win.on('resize', fit);
  const splashJs = js => !splash.webContents || splash.webContents.isDestroyed() ? Promise.resolve() : splash.webContents.executeJavaScript(js).catch(() => {});   // после закрытия заставки (перезагрузка страницы) — ничего
  const stage = (p, text) => splashJs(`setStage(${p}, ${JSON.stringify(text)})`);

  const page = win.webContents;
  // сообщения консоли страницы — в терминал, чтобы видеть ошибки при тестах
  page.on('console-message', e => {
    console.log(`[renderer:${e.level}] ${e.message} (${decodeURI(path.basename(e.sourceId || ''))}:${e.lineNumber})`);
  });
  page.on('did-start-loading', () => stage(.15, 'Загрузка модулей…'));
  page.on('dom-ready', () => stage(.55, 'Подготовка эффектов…'));
  // без кэша шейдеров (первый запуск, обновление) D3D11 собирает их до полутора минут — предупреждаем
  let loaded = false;
  setTimeout(() => { if (!loaded) splashJs(`setText('Первый запуск — подготовка графики, до 1–2 минут')`); }, 7000);
  page.once('did-finish-load', async () => {
    loaded = true;
    console.log(`[app] страница загружена за ${((Date.now() - T0) / 1000).toFixed(1)} с`);
    // ждём, пока игра нарисует пару кадров под заставкой, — тогда при растворении она уже на экране
    await Promise.race([
      page.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))').catch(() => {}),
      new Promise(r => setTimeout(r, 2000)),
    ]);
    await splashJs('finish()');
    if (splash.webContents && !splash.webContents.isDestroyed()) { win.contentView.removeChildView(splash); splash.webContents.close(); }
    page.focus();
  });

  splash.webContents.once('did-finish-load', () => {
    win.show();
    stage(.08, 'Запуск…');
    // страницу грузим, когда заставка уже на экране
    setTimeout(() => win.loadFile(ENTRY), 60);
  });
  splash.webContents.loadFile(path.join(__dirname, 'splash.html'), { query: { v: app.getVersion() } });
}

// ── инструменты страницы (preload.js → stellarApp): файлы, папка библиотеки, сохранение, снимок экрана, размер и вид окна ──
const { dialog, clipboard, powerSaveBlocker } = require('electron');
// читать и сканировать можно только «свои» типы файлов: ноты, MIDI, картинки и видео для фона
const READ_EXT = new Set(['.mid', '.midi', '.kar', '.txt', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.webm', '.mov']);
const winOf = e => BrowserWindow.fromWebContents(e.sender);
ipcMain.handle('app-open', async (e, o = {}) => {
  const r = await dialog.showOpenDialog(winOf(e), { title: o.title, properties: o.dir ? ['openDirectory'] : (o.multi ? ['openFile', 'multiSelections'] : ['openFile']), filters: o.filters });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('app-read', async (e, p) => {
  if (!READ_EXT.has(path.extname(String(p)).toLowerCase())) throw new Error('тип файла не поддерживается');
  return new Uint8Array(await fs.promises.readFile(p));
});
// папка библиотеки: MIDI и текстовые ноты, до 4 уровней вложенности, не больше 5000 файлов
ipcMain.handle('app-scan', async (e, dir, exts = ['.mid', '.midi', '.kar', '.txt']) => {
  const out = [], want = new Set(exts);
  async function walk(d, depth, rel) {
    if (depth > 4 || out.length >= 5000) return;
    let list = []; try { list = await fs.promises.readdir(d, { withFileTypes: true }); } catch (x) { return; }
    for (const f of list) {
      const full = path.join(d, f.name);
      if (f.isDirectory()) { if (!f.name.startsWith('.')) await walk(full, depth + 1, rel ? rel + '/' + f.name : f.name); }
      else if (want.has(path.extname(f.name).toLowerCase())) {
        let st = null; try { st = await fs.promises.stat(full); } catch (x) {}
        out.push({ path: full, name: f.name, dir: rel, size: st ? st.size : 0, mtime: st ? st.mtimeMs : 0 });
      }
      if (out.length >= 5000) return;
    }
  }
  await walk(dir, 1, '');
  return out;
});
ipcMain.handle('app-save', async (e, o) => {
  const r = await dialog.showSaveDialog(winOf(e), { title: o.title, defaultPath: path.join(app.getPath(o.where || 'documents'), o.name), filters: o.filters });
  if (r.canceled || !r.filePath) return null;
  await fs.promises.writeFile(r.filePath, Buffer.from(o.data));
  return r.filePath;
});
// снимок окна: в буфер обмена и (по желанию) в «Изображения\PianoStellar»
ipcMain.handle('app-shot', async (e, toFile) => {
  const img = await e.sender.capturePage();
  clipboard.writeImage(img);
  if (!toFile) return '';
  const dir = path.join(app.getPath('pictures'), 'PianoStellar'); await fs.promises.mkdir(dir, { recursive: true });
  const f = path.join(dir, 'PianoStellar ' + new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-') + '.png');
  await fs.promises.writeFile(f, img.toPNG()); return f;
});
ipcMain.handle('app-show', (e, p) => { require('electron').shell.showItemInFolder(p); });
// окно: размер (альбомные и вертикальные 9:16), поверх всех, прозрачность, не гасить экран
let awakeId = -1;
// полный экран — плавно: окно само растягивается до краёв экрана (без чёрной заставки и без смены режима окна — тогда нет
// и чёрного мигания) и так же сжимается обратно на прежнее место. Странице заранее сообщаем итоговый размер — тяжёлый фон
// сразу рисуется в нём и не пересоздаётся на каждом шаге анимации
const easeIO = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
function animBounds(w, to, ms, done) {
  clearInterval(w._animT); const from = w.getBounds(), t0 = Date.now(), L = (a, b, e) => Math.round(a + (b - a) * e); w._anim = true;
  const step = () => {
    if (w.isDestroyed()) { clearInterval(w._animT); return; }
    const k = Math.min(1, (Date.now() - t0) / ms), e = easeIO(k);
    w.setBounds({ x: L(from.x, to.x, e), y: L(from.y, to.y, e), width: L(from.width, to.width, e), height: L(from.height, to.height, e) });
    if (k >= 1) { clearInterval(w._animT); w._anim = false; if (done) done(); }
  };
  w._animT = setInterval(step, 8); step();
}
const FULL_MS = 300;
function setFull(w, on) {
  if (on === !!w._full || w._anim) return;
  if (on) w._fullPrev = w.getBounds();                                // откуда растягивались — туда и вернёмся
  const to = on ? screen.getDisplayMatching(w._fullPrev || w.getBounds()).bounds : (w._fullPrev || w.getBounds());
  w._full = on;
  if (!w.webContents.isDestroyed()) w.webContents.send('win-full', on, { ms: 0 });
  morph(w, to);
}

// ── плавный переход без чёрных полос: окно не растёт по шагам (у растущего окна Windows на кадр закрашивает новую
// область чёрным, пока страница не нарисует кадр), а растягивается его снимок. Снимок лежит в прозрачном окне-«плёнке»
// поверх всего: вокруг видно настоящий рабочий стол. Растём: снимок тянется от старого места до нового, потом окно под ним
// одним шагом встаёт в новый размер, рисует кадр — и плёнка тает. Сжимаемся: окно под полным снимком сразу встаёт на новое
// место, снимок сжимается к нему и тает. Плёнку не видно и не задеть мышью; если что-то не так — обычная анимация размера.
const FX_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}
#i{position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform,opacity;display:none;transition:opacity .16s ease}</style></head><body><img id="i">
<script>
const i = document.getElementById('i'); let base = null;
const frames = n => new Promise(r => { const f = () => (--n <= 0 ? r(1) : requestAnimationFrame(f)); requestAnimationFrame(f); });
const place = r => { i.style.transform = 'translate(' + r.x + 'px,' + r.y + 'px) scale(' + r.w / base.w + ',' + r.h / base.h + ')'; };
window.setup = (src, r) => new Promise(res => { i.onload = async () => { base = r; i.style.width = r.w + 'px'; i.style.height = r.h + 'px'; i.style.opacity = 1; place(r); i.style.display = 'block'; await frames(3); res(1); }; i.src = src; });
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
window.anim = (a, b, ms) => new Promise(res => { const t0 = performance.now(); const f = now => { const k = Math.min(1, (now - t0) / ms), e = ease(k);
  place({ x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, w: a.w + (b.w - a.w) * e, h: a.h + (b.h - a.h) * e }); if (k < 1) requestAnimationFrame(f); else res(1); }; requestAnimationFrame(f); });
window.fade = () => new Promise(res => { i.style.opacity = 0; setTimeout(res, 180); });
window.clear = () => { i.style.display = 'none'; i.removeAttribute('src'); return 1; };
</script></body></html>`;
let fxw = null;
function fxWin() {
  if (fxw && !fxw.isDestroyed()) return fxw;
  fxw = new BrowserWindow({ show: false, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, focusable: false, hasShadow: false, backgroundColor: '#00000000', webPreferences: { contextIsolation: true, backgroundThrottling: false } });
  fxw.setIgnoreMouseEvents(true); fxw.setAlwaysOnTop(true, 'screen-saver');
  fxw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(FX_HTML));
  return fxw;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
// шаг перехода не дольше ms — иначе переход не зависнет, а закончится обычной анимацией размера
const lim = (pr, ms) => Promise.race([pr, new Promise((r, j) => setTimeout(() => j(new Error('шаг перехода не успел')), ms))]);
async function morph(w, to) {
  if (w._anim) return; w._anim = true;
  const from = w.getBounds(), d = screen.getDisplayMatching(from).bounds;
  const rel = b => ({ x: b.x - d.x, y: b.y - d.y, w: b.width, h: b.height });
  // страница отрисовала кадр в новом размере (два кадра после смены размера)
  const painted = () => Promise.race([w.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))').catch(() => {}), sleep(300)]);
  let f = null;
  try {
    f = fxWin(); if (f.webContents.isLoading()) await new Promise(r => f.webContents.once('did-finish-load', r));
    // панели (кнопки, окна, виджеты) гаснут до снимка: на снимке их нет — после перехода они проявляются на своих местах, а не прыгают
    if (!w.webContents.isDestroyed()) w.webContents.send('win-morph', true);
    await sleep(140);
    const img = await lim(w.webContents.capturePage(), 1500);
    if (img.isEmpty()) throw new Error('пустой снимок');
    const src = 'data:image/jpeg;base64,' + img.toJPEG(95).toString('base64');
    const grow = to.width * to.height >= from.width * from.height, run = js => f.webContents.executeJavaScript(js);
    // плёнка на пиксель ниже экрана: окно ровно во весь монитор Windows считает полноэкранным и прячет панель задач —
    // на её месте на время перехода оставалась чёрная полоса
    f.setBounds({ x: d.x, y: d.y, width: d.width, height: d.height - 1 }); f.showInactive(); f.moveTop();
    await lim(run(`setup(${JSON.stringify(src)}, ${JSON.stringify(rel(from))})`), 1500);       // снимок лёг ровно поверх окна — ничего не изменилось       // снимок лёг ровно поверх окна — ничего не изменилось
    await sleep(16);
    const anim = () => lim(run(`anim(${JSON.stringify(rel(from))}, ${JSON.stringify(rel(to))}, ${FULL_MS})`), FULL_MS + 800);
    if (grow) { await anim(); w.setBounds(to); await painted(); await sleep(40); }
    else { w.setBounds(to); await painted(); await sleep(20); await anim(); await sleep(40); }
    await lim(run('fade()'), 800);
  } catch (e) {
    console.warn('[app] плавный переход без снимка:', e.message);
    w._anim = false; animBounds(w, to, FULL_MS, () => { if (!w.webContents.isDestroyed()) w.webContents.send('win-morph', false); }); return;
  } finally { if (f && !f.isDestroyed()) { f.hide(); f.webContents.executeJavaScript('clear()').catch(() => {}); } }
  w._anim = false;
  if (!w.webContents.isDestroyed()) w.webContents.send('win-morph', false);
  if (!w.webContents.isDestroyed()) w.webContents.send('win-state', isMax(w));
}
ipcMain.on('app-isfull', e => { const w = winOf(e); e.returnValue = !!(w && w._full); });
ipcMain.on('app-win', (e, cmd, v) => {
  const w = winOf(e); if (!w) return;
  if (cmd === 'size') {
    if (w._maxPrev) { w._maxPrev = null; w.webContents.send('win-state', false); }
    if (w._full) { clearInterval(w._animT); w._anim = false; w._full = false; w.webContents.send('win-full', false); }
    const wa = screen.getDisplayMatching(w.getBounds()).workArea;
    let [W, H] = v; if (!W || !H) { w._maxPrev = w.getBounds(); w.setBounds(wa); w.webContents.send('win-state', true); return; }
    const k = Math.min(1, wa.width / W, wa.height / H); W = Math.round(W * k); H = Math.round(H * k);
    w.setBounds({ x: wa.x + Math.round((wa.width - W) / 2), y: wa.y + Math.round((wa.height - H) / 2), width: W, height: H });
  } else if (cmd === 'full') setFull(w, v == null ? !w._full : !!v);
  else if (cmd === 'top') w.setAlwaysOnTop(!!v, 'floating');
  else if (cmd === 'opacity') w.setOpacity(Math.max(.05, Math.min(1, +v || 1)));
  else if (cmd === 'awake') {
    if (v && awakeId < 0) awakeId = powerSaveBlocker.start('prevent-display-sleep');
    else if (!v && awakeId >= 0) { powerSaveBlocker.stop(awakeId); awakeId = -1; }
  }
});

// второй экземпляр делил бы с первым кэш шейдеров (он блокируется → холодная сборка ~95 с) и localStorage;
// вместо этого показываем уже открытое окно
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => {
  const w = BrowserWindow.getAllWindows()[0];
  if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); }
});

app.on('child-process-gone', (e, d) => console.log(`[app] процесс ${d.type} завершился: ${d.reason} (код ${d.exitCode})`));

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback) => callback(ALLOWED.has(permission)));
  ses.setPermissionCheckHandler((wc, permission) => ALLOWED.has(permission));
  ses.protocol.handle('https', req => FONT_HOSTS.has(new URL(req.url).host) ? serveFont(req) : net.fetch(req, { bypassCustomProtocolHandlers: true }));
  createWindow();
  setTimeout(() => { try { fxWin(); } catch (e) {} }, 4000);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('browser-window-created', (e, w) => { if (w === fxw) return; w.on('closed', () => { if (fxw && !fxw.isDestroyed()) fxw.destroy(); }); });
