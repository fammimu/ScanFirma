// Dice alla pagina che gira nell'app desktop (niente fotocamera, versione dell'app, cartella dei dati)
const { contextBridge, ipcRenderer } = require('electron');
const arg = (name) => { const a = process.argv.find((x) => x.startsWith('--' + name + '=')); return a ? decodeURIComponent(a.slice(name.length + 3)) : ''; };
const call = (name) => (...args) => ipcRenderer.invoke('store:' + name, ...args);
// Scanfirma.dat (solo versione portatile): vedi web/js/store.js
const store = arg('portable') === '1' ? {
  mode: call('mode'), ready: call('ready'), read: call('read'), begin: call('begin'), chunk: call('chunk'), commit: call('commit'),
  failed: (msg) => ipcRenderer.send('store:failed', msg),
  flushed: (ok, msg) => ipcRenderer.send('store:flushed', ok, msg),
  onFlush: (cb) => { ipcRenderer.removeAllListeners('store:flush'); ipcRenderer.on('store:flush', () => cb()); }
} : null;
contextBridge.exposeInMainWorld('ScanfirmaDesktop', { version: arg('app-version'), dataDir: arg('data-dir'), portable: arg('portable') === '1', store });
