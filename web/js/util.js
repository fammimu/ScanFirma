/* Utilità condivise tra la parte "scansione" (scan.js) e la parte "firma" (sign.js) */

export const $ = (s) => document.querySelector(s);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Punti di collegamento tra i moduli (riempiti da scan.js, sign.js e main.js) */
export const bus = {};

/** Tempi misurati (diagnostica nelle impostazioni) */
export const diag = {};

/* ---------- date ---------- */
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
export const p2 = (n) => String(n).padStart(2, '0');
export function fmtDate(d, f) {
  d = d || new Date();
  if (f === 'long') return d.getDate() + ' ' + MESI[d.getMonth()] + ' ' + d.getFullYear();
  if (f === 'iso') return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + d.getFullYear();
}
export const fmtTime = (d) => p2(d.getHours()) + ':' + p2(d.getMinutes());
export function fmtWhen(ts) {
  const d = new Date(ts), n = new Date();
  const same = d.toDateString() === n.toDateString();
  const y = new Date(n); y.setDate(n.getDate() - 1);
  if (same) return 'Oggi alle ' + fmtTime(d);
  if (d.toDateString() === y.toDateString()) return 'Ieri alle ' + fmtTime(d);
  return d.getDate() + ' ' + MESI[d.getMonth()].slice(0, 3) + ' ' + d.getFullYear();
}

/* ---------- toast / attesa ---------- */
export function toast(msg, ms = 2400) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), ms);
}
export function busy(on, text = 'Elaborazione...') {
  $('#loader-text').textContent = text;
  $('#loader').hidden = !on;
}
export const isBusy = () => !$('#loader').hidden;

/* ---------- navigazione tra le schermate ---------- */
export const nav = { view: 'home' };
export function show(view) {
  // le schermate di firma (editor / completato) usano la cronologia del browser per il tasto "indietro"
  if ((view === 'editor' || view === 'done') && nav.view !== view) {
    try { history.pushState({ s: view }, ''); } catch (_) { /* ignora */ }
  }
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  nav.view = view;
}

/* ---------- finestre a comparsa (bottom sheet) ---------- */
export function sheet(html, onClose) {
  const ov = document.createElement('div');
  ov.className = 'ov';
  ov.innerHTML = '<div class="sheet">' + html + '</div>';
  const close = (v) => { if (!ov.isConnected) return; ov.remove(); onClose && onClose(v); };
  ov._close = close;
  try { history.pushState({ m: 1 }, ''); } catch (_) { /* ignora */ }
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  $('#modals').appendChild(ov);
  return { el: ov.firstChild, close };
}
export function ask(title, value = '', opts = {}) {
  return new Promise((res) => {
    const s = sheet(`<h2>${esc(title)}</h2>${opts.chips ? '<div class="chips">' + opts.chips.map((c) => `<button data-v="${esc(c)}">${esc(c)}</button>`).join('') + '</div>' : ''}
      <input class="fld" id="askIn" ${opts.type ? 'type="' + opts.type + '"' : ''} placeholder="${esc(opts.ph || '')}" value="${esc(value)}">
      <div class="acts"><button class="btn" data-a="no">Annulla</button><button class="btn pri" data-a="ok">${esc(opts.ok || 'OK')}</button></div>`, () => res(null));
    const inp = s.el.querySelector('#askIn');
    setTimeout(() => { inp.focus(); inp.select && inp.select(); }, 60);
    s.el.querySelectorAll('.chips button').forEach((b) => (b.onclick = () => { inp.value = b.dataset.v; inp.focus(); }));
    const ok = () => { const v = inp.value; s.el.parentNode.remove(); res(v); };
    inp.onkeydown = (e) => { if (e.key === 'Enter') ok(); };
    s.el.querySelector('[data-a=ok]').onclick = ok;
    s.el.querySelector('[data-a=no]').onclick = () => s.close();
  });
}
export function confirmBox(title, msg, okLabel = 'Conferma', danger = false) {
  return new Promise((res) => {
    const s = sheet(`<h2>${esc(title)}</h2><p class="small" style="font-size:14px">${msg}</p>
      <div class="acts"><button class="btn" data-a="no">Annulla</button><button class="btn ${danger ? 'acc' : 'pri'}" data-a="ok">${esc(okLabel)}</button></div>`, () => res(false));
    s.el.querySelector('[data-a=ok]').onclick = () => { s.el.parentNode.remove(); res(true); };
    s.el.querySelector('[data-a=no]').onclick = () => s.close();
  });
}

/* ---------- ponte con l'app Android (WebView); assente nel browser ---------- */
export const nativeApp = () => window.AndroidBridge || null;

/* ---------- fotocamera: attiva su telefono e tablet, spenta di default sul computer ---------- */
const CAM_KEY = 'sf-cam';
export const camPref = () => { try { return localStorage.getItem(CAM_KEY) || 'auto'; } catch (_) { return 'auto'; } };
export const desktopApp = () => window.ScanfirmaDesktop || null;      // app Electron per Windows
export const isDesktop = () => !nativeApp() && (!!desktopApp() || (!navigator.maxTouchPoints && !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)));
export const camEnabled = () => { const p = camPref(); return p === 'on' ? true : p === 'off' ? false : !isDesktop(); };
export function setCamPref(v) { try { if (v === 'auto') localStorage.removeItem(CAM_KEY); else localStorage.setItem(CAM_KEY, v); } catch (_) { /* ignora */ } applyCamMode(); }
export function applyCamMode() {
  document.body.classList.toggle('nocam', !camEnabled());
  const p = document.querySelector('#empty p');
  if (p) p.textContent = camEnabled() ? 'Inquadra un foglio con la fotocamera o importa una foto dalla galleria. Tutto resta sul dispositivo.' : 'Importa le immagini dei documenti (anche trascinandole qui) per correggerle, firmarle ed esportarle in PDF. Tutto resta sul dispositivo.';
}

/** Versione della PWA (nell'app Android si mostra invece quella dell'APK) */
export const WEB_VERSION = '1.0.9';
export function versionLabel() {
  try { if (nativeApp()) return 'Versione ' + window.AndroidBridge.appVersion(); } catch (_) { /* ignora */ }
  if (desktopApp()) return 'Versione desktop ' + (window.ScanfirmaDesktop.version || WEB_VERSION) + (window.ScanfirmaDesktop.portable ? ' portatile' : '');
  return 'Versione web ' + WEB_VERSION;
}

/** Invia un file all'app Android a blocchi. action: 'save' (Download), 'queue' (in coda) o 'share' (condividi, con gli eventuali file in coda) */
export async function nativeSend(blob, name, action) {
  const B = window.AndroidBridge;
  B.beginFile(name, blob.type || 'application/octet-stream');
  const CH = 3 * 256 * 1024;
  for (let o = 0; o < blob.size; o += CH) {
    const b64 = await new Promise((r, j) => {
      const fr = new FileReader();
      fr.onload = () => r(String(fr.result).split(',')[1] || '');
      fr.onerror = () => j(fr.error);
      fr.readAsDataURL(blob.slice(o, o + CH));
    });
    B.appendChunk(b64);
  }
  B.endFile(action);
}

export function downloadBlob(blob, name) {
  if (nativeApp()) { nativeSend(blob, name, 'save').catch(() => toast('Salvataggio non riuscito')); return; }
  const u = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
  toast('Download di ' + name + ' avviato');
}

/* ---------- aggiornamenti dell'app Android (release su GitHub) ---------- */
export const REPO = 'fammimu/ScanFirma';
const verParts = (v) => ((String(v).match(/\d+(?:\.\d+){0,2}/) || ['0'])[0]).split('.').map(Number);
/** > 0 se a e' piu' recente di b */
export function cmpVer(a, b) {
  const x = verParts(a), y = verParts(b);
  for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}
export const currentVersion = () => {
  try { if (nativeApp()) return String(window.AndroidBridge.appVersion()).split(' ')[0]; } catch (_) { /* ignora */ }
  return WEB_VERSION;
};
/** Legge l'ultima release pubblicata. Lancia un errore se non raggiungibile (es. repository privato). */
export async function checkUpdate() {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  const apk = (j.assets || []).find((a) => /\.apk$/i.test(a.name));
  const current = currentVersion();
  return { current, latest: String(j.tag_name || '').replace(/^v/, ''), newer: cmpVer(j.tag_name, current) > 0, url: (apk && apk.browser_download_url) || j.html_url };
}
export function openExternal(url) {
  const B = nativeApp();
  if (B && B.openUrl) B.openUrl(url); else window.open(url, '_blank', 'noopener');
}

/* ---------- qualita' delle scansioni: standard (veloce) o alta ---------- */
const QUAL_KEY = 'sf-qual';
export const qualPref = () => { try { return localStorage.getItem(QUAL_KEY) === 'high' ? 'high' : 'std'; } catch (_) { return 'std'; } };
export function setQualPref(v) { try { localStorage.setItem(QUAL_KEY, v === 'high' ? 'high' : 'std'); } catch (_) { /* ignora */ } }
/** lato massimo della foto originale conservata e della pagina raddrizzata */
export const qualLimits = () => qualPref() === 'high' ? { src: 4000, out: 3508 } : { src: 3000, out: 2480 };


/* Canvas -> Blob. Nella WebView Android canvas.toBlob e convertToBlob possono impiegare
   4-13 s anche su immagini piccole (misurato), mentre toDataURL e' sempre rapido. */
export function dataUrlToBlob(u) {
  const i = u.indexOf(','), bin = atob(u.slice(i + 1)), a = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) a[k] = bin.charCodeAt(k);
  return new Blob([a], { type: u.slice(5, u.indexOf(';')) });
}
export const canvasToBlob = (c, type = 'image/jpeg', q = 0.9) => {
  try { return Promise.resolve(dataUrlToBlob(c.toDataURL(type, q))); } catch (_) { /* ripiega su toBlob */ }
  return new Promise((r) => c.toBlob(r, type, q));
};
