/* Scanfirma desktop (Windows): la PWA dentro una finestra Electron.
 * Tutti i dati stanno in un solo file, "Scanfirma.dat", accanto all'.exe portatile (formato: web/js/store.js).
 * Il browser lavora in un profilo temporaneo, svuotato alla chiusura. */
const { app, BrowserWindow, protocol, net, shell, session, dialog, Menu, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const util = require('util');
const { pathToFileURL } = require('url');

// --- dati accanto all'exe: Scanfirma.dat (se la cartella non e' scrivibile, profilo dell'utente) ---
const exeDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
const DAT = path.join(exeDir, 'Scanfirma.dat'), TMP = DAT + '.tmp';
const OLD_DIRS = ['ScanfirmaData', 'Scanfirma-dati'].map((n) => path.join(exeDir, n));   // versioni precedenti

function writable(dir) {
  const probe = path.join(dir, `.scanfirma-${process.pid}.tmp`);
  try { fs.writeFileSync(probe, ''); fs.unlinkSync(probe); return true; } catch (_) { return false; }
}
const portable = writable(exeDir);
const profile = portable
  ? path.join(os.tmpdir(), 'Scanfirma-' + crypto.createHash('sha1').update(exeDir).digest('hex').slice(0, 10))
  : path.join(app.getPath('appData'), 'Scanfirma');
fs.mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
app.setPath('sessionData', profile);

const WEB_DIR_NOTE = 'La cartella accanto al programma non e\' scrivibile: i dati sono salvati in\n' + profile;

const WEB = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '..', 'web');
const ICON = app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.join(__dirname, '..', 'icon.png');

// la PWA ha bisogno di un'origine "sicura" (IndexedDB, moduli ES): schema app:// servito dai file di web/
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) { app.quit(); }
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.commandLine.appendSwitch('disk-cache-size', '1048576');

// il file e' integro se l'intestazione e la dimensione tornano
function validDat(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(11);
    if (fs.readSync(fd, head, 0, 11, 0) !== 11 || head.toString('latin1', 0, 7) !== 'SFDAT1\n') return false;
    const json = Buffer.alloc(head.readUInt32LE(7));
    if (fs.readSync(fd, json, 0, json.length, 11) !== json.length) return false;
    const total = JSON.parse(json.toString('utf8')).bins.reduce((s, n) => s + n, 11 + json.length);
    return fs.fstatSync(fd).size === total;
  } catch (_) { return false; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
// svuota il profilo temporaneo (tranne il blocco di istanza unica)
function wipeProfile() {
  for (const n of fs.readdirSync(profile)) {
    if (/^(Singleton|lockfile)/.test(n)) continue;
    try { fs.rmSync(path.join(profile, n), { recursive: true, force: true }); } catch (_) { /* in uso */ }
  }
}

// cosa deve fare la pagina all'avvio: caricare il file, importare la vecchia cartella o partire da zero
let mode = 'new', startError = '', oldDir = '';
if (firstInstance && portable) {
  wipeProfile();
  try {
    if (!validDat(DAT) && validDat(TMP)) {          // interruzione tra scrittura e sostituzione
      if (fs.existsSync(DAT)) fs.renameSync(DAT, DAT + '.danneggiato');
      fs.renameSync(TMP, DAT);
    }
    if (fs.existsSync(DAT)) {
      if (validDat(DAT)) { mode = 'restore'; fs.rmSync(TMP, { force: true }); }
      else startError = 'Il file Scanfirma.dat risulta danneggiato. Non e\' stato modificato: conservalo e ripristina una copia.';
    } else {
      oldDir = OLD_DIRS.find((d) => fs.existsSync(path.join(d, 'IndexedDB'))) || '';
      if (oldDir) {
        for (const n of ['IndexedDB', 'Local Storage']) {
          if (fs.existsSync(path.join(oldDir, n))) fs.cpSync(path.join(oldDir, n), path.join(profile, n), { recursive: true });
        }
        mode = 'migrate';
      }
    }
  } catch (e) { startError = 'Impossibile leggere i dati: ' + e.message + '\nChiudi le altre copie di Scanfirma e riprova.'; }
}

// --- scrittura e lettura di Scanfirma.dat per conto della pagina ---
const write = util.promisify(fs.write), fsync = util.promisify(fs.fsync);
let ready = false, out = null, closing = false, flushTimer = null, sealed = false;
const closeOut = () => { if (out !== null) { try { fs.closeSync(out); } catch (_) { /* gia' chiuso */ } out = null; } };
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function replaceDat() {
  for (let i = 0; ; i++) {             // antivirus o indicizzazione possono tenere il file per un istante
    try { fs.renameSync(TMP, DAT); return; } catch (e) { if (i >= 20) throw e; sleepSync(150); }
  }
}
function handleStore() {
  const handle = (name, fn) => ipcMain.handle('store:' + name, (e, ...args) => {
    if (!e.senderFrame.url.startsWith('app://scanfirma/')) throw new Error('non consentito');
    return fn(...args);
  });
  handle('mode', () => (ready ? 'live' : mode));
  handle('ready', () => {
    ready = true;
  });
  handle('read', (offset, length) => {
    const fd = fs.openSync(DAT, 'r');
    try { const b = Buffer.alloc(length); return b.subarray(0, fs.readSync(fd, b, 0, length, offset)); } finally { fs.closeSync(fd); }
  });
  handle('begin', () => { if (sealed) throw new Error('chiusura in corso'); closeOut(); out = fs.openSync(TMP, 'w'); });
  handle('chunk', async (data) => {   // asincrono: l'interfaccia non si blocca su dischi lenti
    for (let o = 0; o < data.length;) o += (await write(out, data, o, data.length - o)).bytesWritten;
    if (flushTimer) armFlushTimer();
  });
  handle('commit', async (size) => {
    await fsync(out); closeOut();
    if (fs.statSync(TMP).size !== size || !validDat(TMP)) throw new Error('scrittura incompleta (spazio esaurito?)');
    replaceDat();
    if (mode === 'migrate') {
      mode = 'restore';
      dialog.showMessageBox(win, { type: 'info', title: 'Scanfirma', message: 'I tuoi dati ora sono in Scanfirma.dat',
        detail: 'Controlla che documenti, firme e testi ci siano tutti. Poi puoi eliminare la cartella\n' + oldDir });
    }
  });
  ipcMain.on('store:failed', (_e, msg) => {
    dialog.showErrorBox('Scanfirma', 'Impossibile caricare i dati: ' + msg + '\nIl file Scanfirma.dat non e\' stato modificato.');
    ready = false; app.exit(1);
  });
  ipcMain.on('store:flushed', async (_e, ok, msg) => {
    clearTimeout(flushTimer); flushTimer = null;
    if (ok) return finishClose(true);
    askClose(msg);
  });
}
function armFlushTimer() { clearTimeout(flushTimer); flushTimer = setTimeout(() => { flushTimer = null; askClose('nessuna risposta'); }, 30000); }
function askClose(msg) {
  const r = dialog.showMessageBoxSync(win, { type: 'warning', title: 'Scanfirma', message: 'Le ultime modifiche non sono state salvate',
    detail: msg + '\nControlla spazio e accesso alla cartella del programma.', buttons: ['Torna all\'app', 'Chiudi senza salvare'], defaultId: 0, cancelId: 0 });
  if (r === 1) finishClose(false); else closing = false;
}
// alla chiusura, se tutto e' nel file, nel PC non restano dati
async function finishClose(saved) {
  sealed = true;                               // da qui Scanfirma.dat non si tocca piu'
  if (saved) { try { await session.defaultSession.clearStorageData(); } catch (_) { /* si svuota al prossimo avvio */ } }
  if (win) win.destroy();
}

let win = null;
function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 780, minWidth: 420, minHeight: 560, backgroundColor: '#f4f6f5', icon: ICON, show: false,
    title: 'Scanfirma',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
      additionalArguments: [`--app-version=${encodeURIComponent(require('./package.json').version)}`, `--data-dir=${encodeURIComponent(portable ? DAT : profile)}`, `--portable=${portable ? 1 : 0}`]
    }
  });
  win.once('ready-to-show', () => win.show());
  win.loadURL('app://scanfirma/index.html');
  // i link esterni si aprono nel browser, non nella finestra
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.on('close', (e) => {
    if (!ready) return;                       // dati non ancora caricati: non c'e' nulla da salvare
    e.preventDefault();
    if (closing) return;
    closing = true; armFlushTimer(); win.webContents.send('store:flush');
  });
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
  if (!firstInstance) return;
  if (startError) { dialog.showErrorBox('Scanfirma', startError); app.exit(1); return; }
  if (portable) handleStore();
  createWindow();
  if (!portable) dialog.showMessageBox(win, { type: 'info', title: 'Scanfirma', message: 'Dati non portatili', detail: WEB_DIR_NOTE });
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
app.on('quit', () => { if (firstInstance && portable) wipeProfile(); });
