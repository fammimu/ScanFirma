// Dice alla pagina che gira nell'app desktop (niente fotocamera, versione dell'app, cartella dei dati)
const { contextBridge } = require('electron');
const arg = (name) => { const a = process.argv.find((x) => x.startsWith('--' + name + '=')); return a ? decodeURIComponent(a.slice(name.length + 3)) : ''; };
contextBridge.exposeInMainWorld('ScanfirmaDesktop', { version: arg('app-version'), dataDir: arg('data-dir'), portable: arg('portable') === '1' });
