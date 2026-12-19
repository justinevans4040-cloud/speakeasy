'use strict';
const {
  app, BrowserWindow, ipcMain, shell, session, protocol, net, dialog, Menu, Tray, nativeImage,
  globalShortcut, clipboard, screen,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const licensing = require('./lib/licensing');
const { StoreBridge, readMachineIdFallback, readMirror, writeMirror } = require('./lib/bridge');
const { ModelManager } = require('./lib/models');

const STORE_ID = '9NN1J22323MG';
const PACKAGE_FAMILY = 'ForgeFrontSystems.SpeakEasybyForgeFront_bx20qhkpd5t86';
const ORIGIN = 'app://speakeasy';
// A custom scheme's URL.origin is the string "null", so compare protocol and host instead.
const isAppOrigin = (value) => { try { const u = new URL(value); return `${u.protocol}//${u.host}` === ORIGIN; } catch { return false; } };
const DEV = !app.isPackaged && process.env.SPEAKEASY_DEV === '1';

// ---------- command line ----------
const argValue = (name) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const SELFTEST_OUT = argValue('selftest-out');
const SELFTEST_WAV = argValue('selftest-wav');
const SELFTEST_MODEL = argValue('selftest-model') || 'Xenova/whisper-base.en';
if (SELFTEST_OUT) {
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'speakeasy-selftest-')));
}

const log = (...a) => { if (DEV || SELFTEST_OUT || process.env.SPEAKEASY_LOG) console.log('[main]', ...a); };

// Spell check works offline: the bundled en-US dictionary is placed in the profile before the
// spellchecker starts (it initializes with the session, before 'ready'), so it never downloads one.
function seedDictionaries() {
  try {
    const dictDir = path.join(app.getPath('userData'), 'Dictionaries');
    const bundled = app.isPackaged ? path.join(process.resourcesPath, 'dictionaries') : path.join(__dirname, 'dictionaries');
    fs.mkdirSync(dictDir, { recursive: true });
    for (const f of fs.readdirSync(bundled)) {
      const dst = path.join(dictDir, f);
      if (!fs.existsSync(dst)) fs.copyFileSync(path.join(bundled, f), dst);
    }
  } catch (e) { log('dictionary seed failed', e.message); }
}
seedDictionaries();

protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
}]);

if (!SELFTEST_OUT && !app.requestSingleInstanceLock()) {
  app.quit();
}

// ---------- paths ----------
const distRoot = fs.existsSync(path.join(__dirname, 'dist', 'index.html')) ? path.join(__dirname, 'dist') : path.join(__dirname, '..', 'web');
const bundledModels = app.isPackaged ? path.join(process.resourcesPath, 'models') : path.join(__dirname, 'models');
const bridgeExe = app.isPackaged ? path.join(process.resourcesPath, 'bridge', 'SpeakEasyBridge.exe') : path.join(__dirname, '..', 'bridge', 'out-bridge', 'SpeakEasyBridge.exe');
const userDir = () => app.getPath('userData');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.png': 'image/png', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8',
};
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

let models;
function serve(request) {
  const url = new URL(request.url);
  if (url.host !== 'speakeasy') return new Response('Not found', { status: 404 });
  let rel;
  try { rel = decodeURIComponent(url.pathname).replace(/^\/+/, ''); } catch { return new Response('Bad request', { status: 400 }); }
  if (!rel) rel = 'index.html';
  let file = null;
  if (rel.startsWith('models/')) {
    file = models.resolve(rel.slice('models/'.length));
  } else {
    const full = path.normalize(path.join(distRoot, rel));
    // Boundary-aware containment: a sibling like dist-evil must not pass a prefix test.
    if ((full === distRoot || full.startsWith(distRoot + path.sep)) && fs.existsSync(full) && fs.statSync(full).isFile()) file = full;
  }
  if (!file) return new Response('Not found', { status: 404 });
  const headers = {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Security-Policy': CSP,
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-cache',
    // Without a length, the model loader grows its buffer chunk by chunk (quadratic copying on
    // 250 MB weights). Sending the size lets it allocate once.
    'Content-Length': String(fs.statSync(file).size),
  };
  return net.fetch(pathToFileURL(file).toString()).then((r) => new Response(r.body, { status: 200, headers }));
}

// ---------- windows ----------
let mainWindow = null;
let overlayWindow = null;
let tray = null;
let quitting = false;
let prefs = { trayMode: false, anywhere: { enabled: true, shortcut: 'Control+Shift+Space', autoPaste: true, restoreClipboard: true } };
const prefsFile = () => path.join(userDir(), 'preferences.json');
const boundsFile = () => path.join(userDir(), 'window.json');
function loadJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function saveJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

function secureWebContents(wc) {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (event, url) => { if (!url.startsWith(ORIGIN + '/')) event.preventDefault(); });
  wc.on('will-attach-webview', (event) => event.preventDefault());
}

function createMainWindow({ show = true } = {}) {
  const saved = loadJson(boundsFile(), null);
  const area = screen.getPrimaryDisplay().workArea;
  const num = (v, d) => (Number.isFinite(v) ? v : d);
  const width = Math.max(980, Math.min(num(saved?.width, 1360), area.width));
  const height = Math.max(660, Math.min(num(saved?.height, 900), area.height));
  // Clamp saved position onto the current display so a disconnected monitor
  // cannot strand the window off-screen.
  const x = Math.min(Math.max(num(saved?.x, area.x), area.x), area.x + Math.max(0, area.width - width));
  const y = Math.min(Math.max(num(saved?.y, area.y), area.y), area.y + Math.max(0, area.height - height));
  mainWindow = new BrowserWindow({
    width, height, x, y,
    minWidth: 980, minHeight: 660,
    backgroundColor: '#080806',
    show: false,
    title: 'SpeakEasy by ForgeFront',
    icon: path.join(distRoot, 'assets', 'icon-512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true,
      backgroundThrottling: false,
      devTools: DEV,
    },
  });
  if (saved?.maximized) mainWindow.maximize();
  mainWindow.setMenuBarVisibility(false);
  secureWebContents(mainWindow.webContents);
  mainWindow.webContents.on('context-menu', (_e, params) => buildContextMenu(params).popup({ window: mainWindow }));
  mainWindow.once('ready-to-show', () => { if (show && !SELFTEST_OUT) mainWindow.show(); });
  const persist = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const b = mainWindow.getNormalBounds();
    saveJson(boundsFile(), { ...b, maximized: mainWindow.isMaximized() });
  };
  mainWindow.on('resize', debounce(persist, 500));
  mainWindow.on('move', debounce(persist, 500));
  mainWindow.on('close', (e) => {
    if (!quitting && prefs.trayMode && !SELFTEST_OUT) {
      e.preventDefault();
      mainWindow.hide();
      ensureTray();
    }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.on('focus', () => licenseRefreshThrottled());
  mainWindow.loadURL(`${ORIGIN}/index.html`);
  return mainWindow;
}

function buildContextMenu(p) {
  const items = [];
  if (p.misspelledWord && p.dictionarySuggestions?.length) {
    for (const s of p.dictionarySuggestions.slice(0, 5)) items.push({ label: s, click: () => mainWindow.webContents.replaceMisspelling(s) });
    items.push({ label: 'Add to dictionary', click: () => mainWindow.webContents.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
    items.push({ type: 'separator' });
  }
  if (p.isEditable) {
    items.push({ role: 'undo', enabled: p.editFlags.canUndo }, { role: 'redo', enabled: p.editFlags.canRedo }, { type: 'separator' });
    items.push({ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste }, { role: 'selectAll' });
  } else if (p.selectionText) {
    items.push({ role: 'copy' });
  }
  if (!items.length) items.push({ role: 'selectAll' });
  return Menu.buildFromTemplate(items);
}

function setAppMenu() {
  // Hidden menu bar, but keyboard shortcuts keep working. No developer tools in release builds.
  const template = [
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, ...(DEV ? [{ role: 'toggleDevTools' }, { role: 'reload' }] : [])] },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'close' }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function ensureTray() {
  if (tray) return;
  const img = nativeImage.createFromPath(path.join(distRoot, 'assets', 'icon-192.png')).resize({ width: 32, height: 32 });
  tray = new Tray(img);
  tray.setToolTip('SpeakEasy — Dictate Anywhere is ready');
  const menu = Menu.buildFromTemplate([
    { label: 'Open SpeakEasy', click: showMain },
    { label: 'Start / stop Dictate Anywhere', click: () => toggleAnywhere() },
    { type: 'separator' },
    { label: 'Quit SpeakEasy', click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', showMain);
}

function showMain() {
  if (!mainWindow) createMainWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
function send(channel, payload) { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload); }

// ---------- licensing ----------
const bridge = new StoreBridge(bridgeExe, { log });
let licenseKey = null;
let licenseState = { access: 'checking' };
let storeSnapshot = { reliable: false, plan: null, expires: null, products: {} };
let lastStoreStatus = null;
let refreshing = null;
let lastRefresh = 0;
const licenseFile = () => path.join(userDir(), 'license.dat');
const mirrorFallbackFile = () => path.join(app.getPath('appData'), '.speakeasy-forgefront', 'state');

async function initLicenseKey() {
  let machineId = null;
  try { machineId = (await bridge.call('machine', {}, 8000)).machineId || null; } catch (e) { log('machine via bridge failed', e.message); }
  if (!machineId) machineId = await readMachineIdFallback();
  licenseKey = licensing.deriveKey(machineId || os.hostname(), PACKAGE_FAMILY);
}

async function queryStore() {
  try {
    const status = await bridge.call('status', {}, 25000);
    lastStoreStatus = status;
    return licensing.normalizeStore(status);
  } catch (e) {
    log('store status failed', e.message);
    return { reliable: false, plan: null, expires: null, products: storeSnapshot.products || {} };
  }
}

function publicLicense() {
  const products = storeSnapshot.products || {};
  return {
    access: licenseState.access,
    plan: licenseState.plan || null,
    expires: licenseState.expires || null,
    trialEndsAt: licenseState.trialEndsAt || null,
    trialMsLeft: licenseState.trialMsLeft ?? null,
    trialHours: licenseState.trialHours || 72,
    serverNow: Date.now(),
    storeAvailable: Boolean(lastStoreStatus?.storeAvailable),
    packaged: Boolean(lastStoreStatus?.packaged),
    products: {
      monthly: products.monthly ? { formattedPrice: products.monthly.formattedPrice, title: products.monthly.title, available: true } : { available: false },
      lifetime: products.lifetime ? { formattedPrice: products.lifetime.formattedPrice, title: products.lifetime.title, available: true } : { available: false },
    },
  };
}

async function refreshLicense({ askStore = true } = {}) {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    if (!licenseKey) await initLicenseKey();
    if (askStore) storeSnapshot = await queryStore();
    const fileRecord = loadJson(licenseFile(), null);
    const mirror = await readMirror(mirrorFallbackFile());
    const result = licensing.evaluate({ key: licenseKey, now: Date.now(), fileRecord, mirror, store: askStore ? storeSnapshot : null });
    try { saveJson(licenseFile(), result.write.fileRecord); } catch (e) { log('license write failed', e.message); }
    await writeMirror(result.write.mirror, mirrorFallbackFile());
    licenseState = result;
    lastRefresh = Date.now();
    const pub = publicLicense();
    send('license:changed', pub);
    if (overlayWindow && pub.access === 'expired') hideOverlay();
    return pub;
  })().finally(() => { refreshing = null; });
  return refreshing;
}
const licenseRefreshThrottled = () => { if (Date.now() - lastRefresh > 60000) refreshLicense().catch(() => {}); };
const hasAccess = () => licenseState.access === 'trial' || licenseState.access === 'paid';

bridge.on('licenseChanged', () => refreshLicense().catch(() => {}));

async function purchase(plan) {
  if (!['monthly', 'lifetime'].includes(plan)) return { ok: false, message: 'Unknown option.' };
  if (!bridge.available) return { ok: false, message: 'Purchases are available in the Microsoft Store version of SpeakEasy.' };
  if (!storeSnapshot.products?.[plan]) storeSnapshot = await queryStore();
  if (lastStoreStatus && lastStoreStatus.packaged === false) return { ok: false, message: 'Purchases are available in the Microsoft Store version of SpeakEasy. This copy is not installed from the Store.' };
  const product = storeSnapshot.products?.[plan];
  if (!product?.storeId) {
    return { ok: false, message: 'Microsoft Store could not load this purchase right now. Check your connection and try again.' };
  }
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, message: 'Open SpeakEasy and try the purchase again.' };
  let hwnd = '0';
  try {
    const h = mainWindow.getNativeWindowHandle();
    hwnd = (h.length >= 8 ? h.readBigUInt64LE(0) : BigInt(h.readUInt32LE(0))).toString();
  } catch {}
  let r;
  try {
    r = await bridge.call('purchase', { storeId: product.storeId, hwnd }, 10 * 60 * 1000);
  } catch (e) {
    return { ok: false, message: `Microsoft Store could not complete the purchase (${e.message}).` };
  }
  if (r.status === 'Succeeded' || r.status === 'AlreadyPurchased') {
    for (let i = 0; i < 4; i++) {
      const pub = await refreshLicense();
      if (pub.access === 'paid') return { ok: true, status: r.status, license: pub };
      await new Promise((res) => setTimeout(res, 1500));
    }
    return { ok: true, status: r.status, license: publicLicense(), message: 'Purchase complete. Microsoft Store is still confirming it; select Restore purchases in a moment.' };
  }
  if (r.status === 'NotPurchased') return { ok: false, cancelled: true, message: 'No charge was made.' };
  if (r.status === 'NetworkError') return { ok: false, message: 'Microsoft Store could not be reached. Check your connection and try again.' };
  return { ok: false, message: `Microsoft Store reported: ${r.status}${r.extendedError ? ` (${r.extendedError})` : ''}.` };
}

// ---------- Dictate Anywhere ----------
let anywhereActive = false;
let registeredShortcut = null;

function registerShortcut() {
  if (registeredShortcut) { globalShortcut.unregister(registeredShortcut); registeredShortcut = null; }
  if (!prefs.anywhere.enabled) return { ok: true };
  const accel = prefs.anywhere.shortcut;
  try {
    const ok = globalShortcut.register(accel, () => toggleAnywhere());
    if (!ok) return { ok: false, message: `${accel.replace(/\+/g, ' + ')} is already used by another app. Choose a different shortcut.` };
    registeredShortcut = accel;
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

function toggleAnywhere() {
  if (mainWindow && mainWindow.isFocused() && !anywhereActive) {
    send('dictation:toggle', { source: 'shortcut' });
    return;
  }
  if (!hasAccess()) {
    showMain();
    send('license:paywall', { reason: 'anywhere' });
    return;
  }
  if (!mainWindow) createMainWindow({ show: false });
  if (!anywhereActive) {
    anywhereActive = true;
    showOverlay();
    send('anywhere:start', {});
  } else {
    send('anywhere:stop', {});
  }
}

function showOverlay() {
  if (!overlayWindow) {
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const w = 560, h = 132;
    overlayWindow = new BrowserWindow({
      width: w, height: h,
      x: Math.round(d.workArea.x + (d.workArea.width - w) / 2), y: Math.round(d.workArea.y + d.workArea.height - h - 36),
      frame: false, transparent: true, resizable: false, movable: true, focusable: false, skipTaskbar: true,
      alwaysOnTop: true, show: false, hasShadow: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, devTools: DEV },
    });
    overlayWindow.setAlwaysOnTop(true, 'screen-saver');
    overlayWindow.setVisibleOnAllWorkspaces(true);
    secureWebContents(overlayWindow.webContents);
    overlayWindow.loadURL(`${ORIGIN}/overlay.html`);
    overlayWindow.once('ready-to-show', () => overlayWindow && overlayWindow.showInactive());
    overlayWindow.webContents.once('did-finish-load', () => { if (lastOverlayState) overlayState(lastOverlayState); });
    overlayWindow.on('closed', () => { overlayWindow = null; });
  } else {
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const [w, h] = overlayWindow.getSize();
    overlayWindow.setPosition(Math.round(d.workArea.x + (d.workArea.width - w) / 2), Math.round(d.workArea.y + d.workArea.height - h - 36));
    overlayWindow.showInactive();
  }
  overlayState({ phase: 'starting', shortcut: prefs.anywhere.shortcut });
}

function hideOverlay() {
  anywhereActive = false;
  if (overlayWindow) overlayWindow.hide();
}

let lastOverlayState = null;
function overlayState(state) {
  lastOverlayState = { ...state, shortcut: prefs.anywhere.shortcut };
  if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.webContents.send('overlay:state', lastOverlayState);
}

async function deliverAnywhere(text) {
  const clean = String(text || '').trim();
  if (!clean) { overlayState({ phase: 'empty' }); setTimeout(hideOverlay, 900); return { ok: true, pasted: false }; }
  const previous = prefs.anywhere.restoreClipboard ? clipboard.readText() : null;
  clipboard.writeText(clean);
  let pasted = false;
  if (prefs.anywhere.autoPaste && bridge.available) {
    try { const r = await bridge.call('paste', {}, 5000); pasted = r.sent === 4; } catch (e) { log('paste failed', e.message); }
  }
  overlayState({ phase: pasted ? 'pasted' : 'copied', words: clean.split(/\s+/).length });
  if (pasted && previous !== null) setTimeout(() => { if (clipboard.readText() === clean) clipboard.writeText(previous); }, 1500);
  setTimeout(hideOverlay, 1300);
  return { ok: true, pasted };
}

// ---------- self test (used by the build pipeline on a Windows machine) ----------
function readWavAsFloat32(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAV file');
  let off = 12, fmt = null, data = null;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') fmt = { channels: b.readUInt16LE(off + 10), rate: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    if (id === 'data') data = b.subarray(off + 8, off + 8 + size);
    off += 8 + size + (size % 2);
  }
  if (!fmt || !data || fmt.bits !== 16) throw new Error('Unsupported WAV (need 16-bit PCM)');
  const frames = data.length / (2 * fmt.channels);
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let s = 0;
    for (let c = 0; c < fmt.channels; c++) s += data.readInt16LE((i * fmt.channels + c) * 2);
    mono[i] = s / fmt.channels / 32768;
  }
  if (fmt.rate === 16000) return mono;
  const ratio = fmt.rate / 16000, outLen = Math.floor(frames / ratio), out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio), end = Math.min(frames, Math.floor((i + 1) * ratio));
    let s = 0; for (let k = start; k < end; k++) s += mono[k];
    out[i] = s / Math.max(1, end - start);
  }
  return out;
}

// ---------- IPC ----------
function trusted(event) {
  return isAppOrigin(event.senderFrame?.url);
}
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trusted(event)) throw new Error('untrusted sender');
    return fn(event, ...args);
  });
}

const EXTERNAL = {
  review: `ms-windows-store://review/?ProductId=${STORE_ID}`,
  store: `ms-windows-store://pdp/?ProductId=${STORE_ID}`,
  subscriptions: 'https://account.microsoft.com/services',
  support: 'mailto:wake.ubuntuserver@gmail.com?subject=SpeakEasy%20support',
  micPrivacy: 'ms-settings:privacy-microphone',
};

function registerIpc() {
  handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, packaged: app.isPackaged, storeId: STORE_ID, selftest: Boolean(SELFTEST_OUT) }));
  handle('license:get', () => (licenseState.access === 'checking' ? { access: 'checking' } : publicLicense()));
  handle('license:refresh', () => refreshLicense());
  handle('license:purchase', (_e, plan) => purchase(plan));
  handle('models:list', () => models.list());
  handle('models:download', (_e, id) => models.download(id));
  handle('models:cancel', (_e, id) => { models.cancel(id); return true; });
  handle('models:remove', (_e, id) => models.remove(id));
  handle('open:external', (_e, key) => { if (EXTERNAL[key]) shell.openExternal(EXTERNAL[key]); return Boolean(EXTERNAL[key]); });
  handle('files:save', async (_e, { suggestedName, ext, data, filterName }) => {
    const safeExt = /^[a-z0-9]{1,10}$/i.test(String(ext || '')) ? String(ext).toLowerCase() : 'txt';
    const safeName = String(suggestedName || 'SpeakEasy transcript').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).replace(/[. ]+$/, '') || 'SpeakEasy transcript';
    const r = await dialog.showSaveDialog(mainWindow, {
      defaultPath: path.join(app.getPath('documents'), `${safeName}.${safeExt}`),
      filters: [{ name: String(filterName || safeExt.toUpperCase()).slice(0, 60), extensions: [safeExt] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
    await fs.promises.writeFile(r.filePath, buf);
    return { ok: true, path: r.filePath, name: path.basename(r.filePath) };
  });
  handle('files:reveal', (_e, p) => { if (typeof p === 'string' && fs.existsSync(p)) shell.showItemInFolder(p); return true; });
  handle('prefs:set', (_e, next) => {
    const a = next?.anywhere || {};
    prefs = {
      trayMode: Boolean(next?.trayMode),
      anywhere: {
        enabled: Boolean(a.enabled),
        shortcut: typeof a.shortcut === 'string' && /^[A-Za-z0-9]+(\+[A-Za-z0-9]+)*$/.test(a.shortcut) && a.shortcut.length <= 40 ? a.shortcut : prefs.anywhere.shortcut,
        autoPaste: a.autoPaste !== false,
        restoreClipboard: a.restoreClipboard !== false,
      },
    };
    saveJson(prefsFile(), prefs);
    const r = registerShortcut();
    if (prefs.trayMode) ensureTray();
    else if (tray) { tray.destroy(); tray = null; }
    return r;
  });
  handle('anywhere:state', (_e, state) => { overlayState(state); return true; });
  handle('anywhere:deliver', (_e, text) => deliverAnywhere(text));
  handle('anywhere:cancel', () => { hideOverlay(); return true; });
  handle('selftest:result', async (_e, result) => {
    if (!SELFTEST_OUT) return false;
    fs.writeFileSync(SELFTEST_OUT, JSON.stringify({ ...result, electron: process.versions.electron, platform: process.platform, arch: process.arch }, null, 2));
    setTimeout(() => { quitting = true; app.exit(0); }, 200);
    return true;
  });
}

// ---------- startup ----------
app.on('second-instance', () => showMain());

app.whenReady().then(async () => {
  prefs = { ...prefs, ...loadJson(prefsFile(), {}) };
  prefs.anywhere = { enabled: true, shortcut: 'Control+Shift+Space', autoPaste: true, restoreClipboard: true, ...(prefs.anywhere || {}) };
  models = new ModelManager({
    bundledRoot: bundledModels,
    downloadRoot: path.join(userDir(), 'models'),
    onProgress: (p) => send('models:progress', p),
    log,
  });
  protocol.handle('app', serve);

  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    cb(isAppOrigin(details.requestingUrl || wc.getURL()) && (permission === 'media' || permission === 'clipboard-sanitized-write'));
  });
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => isAppOrigin(requestingOrigin) && ['media', 'clipboard-sanitized-write'].includes(permission));
  ses.on('will-download', (e) => e.preventDefault());
  try { ses.setSpellCheckerDictionaryDownloadURL('https://spellcheck.invalid/'); } catch {}
  try { ses.setSpellCheckerLanguages(['en-US']); } catch {}

  setAppMenu();
  registerIpc();
  createMainWindow({ show: !SELFTEST_OUT });

  if (SELFTEST_OUT) {
    mainWindow.webContents.once('did-finish-load', () => {
      try {
        const audio = readWavAsFloat32(SELFTEST_WAV);
        setTimeout(() => mainWindow.webContents.send('selftest:run', { audio, model: SELFTEST_MODEL }), 500);
      } catch (e) {
        fs.writeFileSync(SELFTEST_OUT, JSON.stringify({ ok: false, error: e.message }));
        app.exit(1);
      }
    });
    setTimeout(() => { fs.writeFileSync(SELFTEST_OUT, JSON.stringify({ ok: false, error: 'selftest timeout' })); app.exit(2); }, 240000);
    return;
  }

  refreshLicense().catch((e) => log('license init failed', e.message));
  setInterval(() => refreshLicense().catch(() => {}), 6 * 60 * 60 * 1000);
  const r = registerShortcut();
  if (!r.ok) log('shortcut', r.message);
  if (prefs.trayMode) ensureTray();
});

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => { globalShortcut.unregisterAll(); bridge.stop(); });
app.on('window-all-closed', () => {
  if (prefs.trayMode && !quitting && !SELFTEST_OUT) return;
  app.quit();
});

// Exposed for the test harness only.
module.exports = { _test: { readWavAsFloat32, publicLicense: () => publicLicense(), refreshLicense } };
