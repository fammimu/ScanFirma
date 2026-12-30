import { $, bus, sheet, nav, nativeApp, toast, applyCamMode } from './util.js';
import { initScan } from './scan.js';
import { initSign } from './sign.js';
import { openStore } from './store.js';

/* ---------- tab della home ---------- */
const home = $('#view-home');
function setTab(tab) {
  home.dataset.tab = tab;
  document.querySelectorAll('.home-tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  try { localStorage.setItem('scanfirma.tab', tab); } catch (_) { /* ignora */ }
}
bus.setTab = setTab;
bus.refreshHome = () => { bus.renderScanHome && bus.renderScanHome(); bus.renderSignHome && bus.renderSignHome(); };
document.querySelectorAll('.home-tab').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));

/* ---------- pulsante Importa ---------- */
$('#btn-import').onclick = () => {
  const s = sheet(`<h2>Importa</h2><div class="list">
    <button data-a="scan"><svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M5 18l5-5 3 3 2-2 4 4"/></svg><div>Foto da scansionare<div class="small">Rileva i bordi, raddrizza e applica i filtri</div></div></button>
    <button data-a="sign"><svg viewBox="0 0 24 24"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/></svg><div>PDF o immagini da firmare<div class="small">Apre subito l'editor di firma</div></div></button></div>
    <p class="small">I file Word vanno prima salvati come PDF. Tutto resta su questo dispositivo.</p>`);
  s.el.onclick = (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    s.el.parentNode.remove();
    if (a === 'scan') bus.pickScanImages(); else bus.pickSignFiles();
  };
};

/* ---------- avvio ---------- */
(async () => {
  // versione desktop: i dati vanno caricati da Scanfirma.dat prima di leggere qualsiasi cosa
  if (!(await openStore((msg) => toast(msg, 8000)))) return;
  applyCamMode();
  try { const t = localStorage.getItem('scanfirma.tab'); if (t === 'scan' || t === 'sign') setTab(t); } catch (_) { /* ignora */ }
  initScan();
  await initSign();
  $('#btnSettings').onclick = () => bus.settings();
  if (!nativeApp() && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch((e) => console.warn('SW', e));
    // una nuova versione ha preso il controllo: ricarica da sola se si e' nella home, altrimenti avvisa
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!had || reloaded) return;
      if (nav.view === 'home') { reloaded = true; location.reload(); }
      else toast('Nuova versione installata: riapri l\'app per usarla', 6000);
    });
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
})();

/* ---------- tasto indietro dell'app Android: ritorna true se gestito qui ---------- */
window.onAndroidBack = () => {
  const dlg = $('#export-dlg');
  if (dlg && dlg.open) { dlg.close('cancel'); return true; }
  if (document.querySelector('#modals .ov, .padfs')) { history.back(); return true; }
  switch (nav.view) {
    case 'camera': $('#cam-close').click(); return true;
    case 'crop': $('#crop-cancel').click(); return true;
    case 'doc': $('#doc-back').click(); return true;
    case 'editor': case 'done': history.back(); return true;
    default: return false;
  }
};
