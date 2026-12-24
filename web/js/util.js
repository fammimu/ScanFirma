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
export const WEB_VERSION = '1.0.10';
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


/* ---------- formati ---------- */
export function fmtSize(n) {
  if (!(n >= 0)) return '—';
  if (n < 1024) return n + ' byte';
  if (n < 1048576) return (n / 1024).toFixed(1).replace('.', ',') + ' KB';
  return (n / 1048576).toFixed(2).replace('.', ',') + ' MB';
}
export const fmtFull = (ts) => {
  const s = new Date(ts).toLocaleString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/* ---------- gesti sulle card di una lista ----------
   tocco = onClick; tocco lungo = onLong (parte al rilascio); trascinamento a sinistra = onSwipeLeft.
   o: { ignore, onClick(card,e), onLong(card), onSwipeLeft(card), canSwipe() } */
// Dopo un tocco lungo o uno swipe la barra di selezione puo' comparire sotto il dito: il click
// generato da quello stesso gesto va scartato. Un nuovo tocco (pointerdown) annulla il blocco.
let swallow = false;
window.addEventListener('pointerdown', () => { swallow = false; }, true);
window.addEventListener('keydown', () => { swallow = false; }, true);
window.addEventListener('click', (e) => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);
export function cardGestures(box, cardSel, o) {
  const SW = 90;
  let g = null, fired = false;
  const reset = () => {
    if (!g) return;
    clearTimeout(g.t); g.card.classList.remove('pressing');
    if (g.swiping) { g.card.style.transform = ''; g.card.classList.remove('swiping', 'swarmed'); }
    g = null;
  };
  box.addEventListener('pointerdown', (e) => {
    fired = false;
    const card = e.target.closest(cardSel);
    if (!card || (o.ignore && e.target.closest(o.ignore)) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    reset();
    g = { x: e.clientX, y: e.clientY, card, ready: false, swiping: false, dx: 0, t: setTimeout(() => {
      if (!g || g.swiping) return;
      g.ready = true; card.classList.add('pressing');
      try { navigator.vibrate && navigator.vibrate(25); } catch (_) { /* ignora */ }
    }, 500) };
  });
  box.addEventListener('pointermove', (e) => {
    if (!g) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (g.swiping) { g.dx = Math.min(0, dx); g.card.style.transform = `translateX(${g.dx}px)`; g.card.classList.toggle('swarmed', g.dx < -SW); return; }
    if (Math.hypot(dx, dy) > 10) {
      if (o.onSwipeLeft && (!o.canSwipe || o.canSwipe()) && !g.ready && dx < 0 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        g.swiping = true; clearTimeout(g.t);
        try { box.setPointerCapture(e.pointerId); } catch (_) { /* ignora */ }
        g.card.classList.add('swiping');
      } else reset();
    }
  });
  box.addEventListener('pointerup', () => {
    if (!g) return;
    const { ready, swiping, dx, card } = g;
    reset();
    if (swiping) { fired = true; swallow = true; if (dx < -SW) o.onSwipeLeft(card); return; }
    if (ready) { fired = true; swallow = true; o.onLong(card); }
  });
  ['pointercancel', 'pointerleave'].forEach((t) => box.addEventListener(t, (e) => { if (!g || !g.swiping || t === 'pointercancel') reset(); }));
  box.addEventListener('scroll', reset, true);
  box.addEventListener('contextmenu', (e) => { if (e.target.closest(cardSel)) e.preventDefault(); });
  box.addEventListener('click', (e) => {
    if (fired) { fired = false; return; }
    const card = e.target.closest(cardSel);
    if (card) o.onClick(card, e);
  });
}
