/* Scanfirma desktop (Windows): la PWA dentro una finestra Electron.
 * I dati (firme, testi, documenti) stanno in "Archivio Scanfirma", accanto all'.exe portatile. */
const { app, BrowserWindow, protocol, net, shell, session, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

// --- cartella dati accanto all'exe (se non scrivibile, si ripiega sul profilo dell'utente) ---
const exeDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
const DATA_NAME = 'Archivio Scanfirma', OLD_NAME = 'Scanfirma-dati';
let dataDir = path.join(exeDir, DATA_NAME), portable = true, fallbackNote = '';
// dati delle versioni precedenti: la cartella viene rinominata (se non si riesce, si continua a usare quella vecchia)
const oldDir = path.join(exeDir, OLD_NAME);
if (!fs.existsSync(dataDir) && fs.existsSync(oldDir)) {
  try { fs.renameSync(oldDir, dataDir); } catch (_) { dataDir = oldDir; }
}
try {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.accessSync(dataDir, fs.constants.W_OK);
} catch (_) {
  portable = false;
  dataDir = path.join(app.getPath('appData'), 'Scanfirma');
  fallbackNote = 'La cartella accanto al programma non e\' scrivibile: i dati sono salvati in\n' + dataDir;
  fs.mkdirSync(dataDir, { recursive: true });
}
app.setPath('userData', dataDir);
app.setPath('sessionData', dataDir);

const WEB = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '..', 'web');
const ICON = app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.join(__dirname, '..', 'icon.png');

// la PWA ha bisogno di un'origine "sicura" (IndexedDB, moduli ES): schema app:// servito dai file di web/
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) { app.quit(); }

// Nella cartella servono solo i dati (IndexedDB, Local Storage, preferenze): il resto sono cache
// che Chromium ricrea da solo, quindi si limitano e si cancellano all'avvio e alla chiusura.
const CACHES = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GrShaderCache',
  'ShaderCache', 'Shared Dictionary', 'blob_storage', 'Crashpad', 'Dictionaries', 'Session Storage'];
function cleanCaches() {
  for (const n of CACHES) { try { fs.rmSync(path.join(dataDir, n), { recursive: true, force: true }); } catch (_) { /* in uso: si riprova al prossimo avvio */ } }
}
if (firstInstance) cleanCaches();
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('disk-cache-size', '1048576');

let win = null;
function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 780, minWidth: 420, minHeight: 560, backgroundColor: '#f4f6f5', icon: ICON, show: false,
    title: 'Scanfirma',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
      additionalArguments: [`--app-version=${encodeURIComponent(require('./package.json').version)}`, `--data-dir=${encodeURIComponent(dataDir)}`, `--portable=${portable ? 1 : 0}`]
    }
  });
  win.once('ready-to-show', () => win.show());
  win.loadURL('app://scanfirma/index.html');
  // i link esterni si aprono nel browser, non nella finestra
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.on('closed', () => { win = null; });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  protocol.handle('app', (req) => {
    let p = decodeURIComponent(new URL(req.url).pathname); if (p === '/' || p === '') p = '/index.html';
    const file = path.normalize(path.join(WEB, p));
    if (!file.startsWith(WEB)) return new Response('Non consentito', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  // permessi: solo la webcam (se l'utente riattiva la fotocamera dalle impostazioni) e gli appunti
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(['media', 'clipboard-sanitized-write'].includes(permission)));
  // salvataggio PDF/immagini: finestra "Salva con nome" di Windows
  session.defaultSession.on('will-download', () => { /* senza setSavePath Electron mostra la finestra di salvataggio */ });
  createWindow();
  if (fallbackNote) dialog.showMessageBox(win, { type: 'info', title: 'Scanfirma', message: 'Dati non portatili', detail: fallbackNote });
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
app.on('quit', () => { if (firstInstance) cleanCaches(); });
