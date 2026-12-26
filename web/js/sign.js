import { $, uid, clamp, esc, fmtDate, fmtTime, fmtWhen, toast, busy, isBusy, show, nav, sheet, ask, confirmBox, downloadBlob, nativeApp, nativeSend, versionLabel, checkUpdate, openExternal, camEnabled, camPref, isDesktop, cardGestures, fmtSize, fmtFull, canvasToBlob, diag, desktopApp, setCamPref, qualPref, setQualPref, bus } from './util.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.js', import.meta.url).href;

/* ---------- storage ---------- */
const DB = {
  db:null, mem:{docs:new Map(), kv:new Map()},
  async open(){
    try{
      this.db = await new Promise((res,rej)=>{
        const r = indexedDB.open('scanfirma-signs',1);
        r.onupgradeneeded = () => { r.result.createObjectStore('docs',{keyPath:'id'}); r.result.createObjectStore('kv'); };
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
    }catch(e){ this.db = null; console.warn('IndexedDB non disponibile', e); }
  },
  req(store, mode, fn){
    return new Promise((res,rej)=>{
      const t = this.db.transaction(store, mode); const r = fn(t.objectStore(store));
      t.oncomplete = () => res(r ? r.result : undefined); t.onerror = () => rej(t.error);
    });
  },
  all(){ return this.db ? this.req('docs','readonly',s=>s.getAll()) : Promise.resolve([...this.mem.docs.values()]); },
  get(id){ return this.db ? this.req('docs','readonly',s=>s.get(id)) : Promise.resolve(this.mem.docs.get(id)); },
  put(d){ return this.db ? this.req('docs','readwrite',s=>s.put(d)) : Promise.resolve(this.mem.docs.set(d.id,d)); },
  del(id){ return this.db ? this.req('docs','readwrite',s=>s.delete(id)) : Promise.resolve(this.mem.docs.delete(id)); },
  kget(k){ return this.db ? this.req('kv','readonly',s=>s.get(k)) : Promise.resolve(this.mem.kv.get(k)); },
  kset(k,v){ return this.db ? this.req('kv','readwrite',s=>s.put(v,k)) : Promise.resolve(this.mem.kv.set(k,v)); }
};
let S = {name:'', initials:'', dateFmt:'short', stamp:false, color:'#14213d', snippets:[], sort:'recent'};
let SIGS = {sign:[], initial:[]};
const saveS = () => DB.kset('settings', S);
const saveSigs = () => DB.kset('sigs', SIGS);

const ICON = {
  sign:'<svg viewBox="0 0 24 24"><path d="M3 17c2-1 3-6 5-6s0 5 2 5 2-4 4-4 1 3 3 3 2-1 4-1"/><path d="M3 21h18"/></svg>',
  initial:'<svg viewBox="0 0 24 24"><path d="M5 18L9 6l4 12M6.5 14h5"/><path d="M15 6v9a3 3 0 0 0 5 2"/></svg>',
  text:'<svg viewBox="0 0 24 24"><path d="M5 6h14M12 6v13M9 19h6"/></svg>',
  name:'<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>',
  date:'<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  x:'<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 8l8 8M16 8l-8 8"/></svg>',
  v:'<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 12.5l3.5 3.5L17 8.5"/></svg>',
  pen:'<svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  copy:'<svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>',
  lock:'<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  unlock:'<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/></svg>',
  trash:'<svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15"/></svg>',
  clock:'<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  file:'<svg viewBox="0 0 24 24"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/></svg>',
  cam:'<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  dl:'<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  note:'<svg viewBox="0 0 24 24"><path d="M5 4h14v16H5z"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>',
  img:'<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 18l5-5 3 3 3-3 5 5"/></svg>',
  cam:'<svg viewBox="0 0 24 24"><path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.2"/></svg>',
  share:'<svg viewBox="0 0 24 24"><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.2 10.8l7.6-3.6M8.2 13.2l7.6 3.6"/></svg>',
  more:'<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/></svg>'
};

/* ---------- home ---------- */
let filt = 'all';
export async function renderSignHome(){
  const q = $('#q').value.trim().toLowerCase();
  const sort = $('#sortSel').value || 'recent';
  let docs = (await DB.all()).sort(sort==='name' ? (a,b)=>a.title.localeCompare(b.title,'it',{numeric:true,sensitivity:'base'})
    : sort==='status' ? (a,b)=>(a.status===b.status ? b.updated-a.updated : a.status==='draft' ? -1 : 1)
    : (a,b)=>b.updated-a.updated);
  const tot = docs.length;
  docs = docs.filter(d => (filt==='all' || d.status===filt) && (!q || d.title.toLowerCase().includes(q)));
  const box = $('#docList');
  if (!docs.length){
    SEL.clear(); updSel();
    box.innerHTML = tot ? '<div class="empty">Nessun risultato</div>' :
      `<div class="empty"><svg viewBox="0 0 24 24"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 17c1.5-.5 2-3 3-3s0 2.5 1 2.5 1.5-1.5 2.5-1.5"/></svg>
       <p><b>Devi firmare un documento?</b><br>Tocca <b>Importa</b> per scegliere un PDF o una foto, oppure scansiona un foglio e premi <b>Firma</b>. Poi tocca dove vuoi firmare e scarica il PDF.</p></div>`;
    return;
  }
  box.innerHTML = docs.map(d=>`<div class="doc${d.locked?' locked':''}" data-id="${d.id}">
    <img src="${d.thumb||''}" alt="">
    <div class="i"><div class="t">${d.locked?'<svg class="lockmark" aria-label="Protetto"><use href="#i-lock"/></svg>':''}${esc(d.title)}</div><div class="d">${d.pages.length} ${d.pages.length===1?'pagina':'pagine'} &middot; ${fmtWhen(d.updated)}</div>
    <span class="chip ${d.status==='done'?'done':''}">${d.status==='done'?'Completato':'Bozza'}</span></div>
    <button class="ib" data-m="1" aria-label="Opzioni">${ICON.more}</button>
    <span class="selmark"><svg><use href="#i-check"/></svg></span><span class="swh">${ICON.copy}Duplica</span></div>`).join('');
  [...SEL].forEach(id=>{ if (!docs.some(d=>d.id===id)) SEL.delete(id); });
  updSel();
}
// protezione contro cancellazione e modifiche (non cambia la data di ultima modifica)
async function setLocked(d, on){
  d.locked = on; d.events.push({t:Date.now(), m:(on?'Protetto':'Protezione rimossa')+' da '+who()}); await DB.put(d);
}
function makeCopy(d, title){
  return {...d, id:uid(), locked:false, title, created:Date.now(), updated:Date.now(), status:'draft', out:null,
    items: JSON.parse(JSON.stringify(d.items)), events:[{t:Date.now(), m:'Creato come copia di "'+d.title+'" da '+who()}]};
}
async function duplicateDoc(d){
  const t = await ask('Nome della copia', d.title+' (copia)'); if (!t) return;
  await DB.put(makeCopy(d, t.trim()||d.title)); refreshHome(); toast('Copia creata');
}
/* nome della copia senza chiedere: "X (copia)", "X (copia 2)", ... */
function autoCopyName(title, taken){
  const base = title.replace(/ \(copia(?: \d+)?\)$/,'');
  let n = 1, t;
  do { t = base + (n===1 ? ' (copia)' : ' (copia '+n+')'); n++; } while (taken.has(t));
  taken.add(t); return t;
}

/* ---------- selezione multipla ---------- */
const SEL = new Set();
const selBar = $('#selBar');
function updSel(){
  const on = SEL.size > 0;
  selBar.hidden = !on;
  $('#tab-sign').classList.toggle('sel-mode', on);
  selBar.querySelector('.cnt').textContent = SEL.size + (SEL.size===1 ? ' selezionato' : ' selezionati');
  document.querySelectorAll('#docList .doc').forEach(c=>c.classList.toggle('sel', SEL.has(c.dataset.id)));
  const allLocked = on && [...SEL].every(id=>[...document.querySelectorAll('#docList .doc')].some(c=>c.dataset.id===id && c.classList.contains('locked')));
  selBar.querySelector('[data-s=lock] span').textContent = allLocked ? 'Sblocca' : 'Proteggi';
}
function clearSel(){ SEL.clear(); updSel(); }
function toggleSel(id){ SEL.has(id) ? SEL.delete(id) : SEL.add(id); updSel(); }
selBar.addEventListener('click', async e=>{
  const a = e.target.closest('[data-s]')?.dataset.s; if (!a) return;
  if (a==='cancel') return clearSel();
  const ids = [...SEL]; if (!ids.length) return;
  if (a==='dup'){
    const all = await DB.all(), taken = new Set(all.map(d=>d.title));
    for (const id of ids){ const d = all.find(x=>x.id===id); if (d) await DB.put(makeCopy(d, autoCopyName(d.title, taken))); }
    clearSel(); refreshHome(); toast(ids.length===1 ? 'Copia creata' : ids.length+' copie create');
  }
  if (a==='lock'){
    const docs = (await DB.all()).filter(d=>SEL.has(d.id)), on = !docs.every(d=>d.locked);
    for (const d of docs) if (!!d.locked !== on) await setLocked(d, on);
    clearSel(); refreshHome(); toast(on ? (docs.length===1?'Documento protetto':docs.length+' documenti protetti') : 'Protezione rimossa');
  }
  if (a==='del'){
    const locked = new Set((await DB.all()).filter(d=>d.locked).map(d=>d.id)), skipped = ids.filter(id=>locked.has(id)).length;
    for (let i=ids.length-1;i>=0;i--) if (locked.has(ids[i])) ids.splice(i,1);
    if (!ids.length) return toast('I documenti protetti non si possono eliminare', 3000);
    const msg = ids.length===1 ? 'Il documento selezionato verrà rimosso da questo dispositivo.' : 'I '+ids.length+' documenti selezionati verranno rimossi da questo dispositivo.';
    const note = skipped ? ' I documenti protetti ('+skipped+') non verranno eliminati.' : '';
    if (await confirmBox(ids.length===1 ? 'Eliminare il documento?' : 'Eliminare '+ids.length+' documenti?', msg+note, 'Elimina', true)){
      for (const id of ids) await DB.del(id);
      clearSel(); refreshHome();
    }
  }
});
/* tocco = apre (o seleziona se la selezione e' attiva); tocco lungo = avvia la selezione; trascina a sinistra = duplica */
cardGestures($('#docList'), '.doc', {
  ignore: '[data-m]',
  canSwipe: ()=>SEL.size===0,
  onLong: card=>{ toggleSel(card.dataset.id); },
  onSwipeLeft: async card=>{ const d = await DB.get(card.dataset.id); if (d) duplicateDoc(d); },
  onClick: (card, e)=>{
    const id = card.dataset.id;
    if (SEL.size) return toggleSel(id);
    if (e.target.closest('[data-m]')) return docMenu(id);
    openDoc(id);
  }
});
async function shareOut(d){
  const blob = new Blob([d.out],{type:'application/pdf'}), name = outName(d);
  try{
    if (nativeApp()) { await nativeSend(blob, name, 'share'); return; }
    const file = new File([blob], name, {type:'application/pdf'});
    if (navigator.canShare && navigator.canShare({files:[file]})) { await navigator.share({files:[file], title:d.title}); return; }
  }catch(e){ if (e && e.name==='AbortError') return; console.error(e); }
  downloadBlob(blob, name); toast('Condivisione non disponibile: file scaricato');
}
function showDetails(d){
  const row = (k,v)=>`<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`;
  const size = d.pdf ? (d.pdf.byteLength ?? d.pdf.size) : null;
  const s = sheet(`<h2>Dettagli</h2><table class="dt">
    ${row('Nome file', d.title+'.pdf')}
    ${row('Dimensione', fmtSize(size))}
    ${d.status==='done' && d.out ? row('PDF firmato', outName(d)+' · '+fmtSize(d.out.byteLength ?? d.out.size)) : ''}
    ${row('Pagine', String(d.pages.length))}
    ${row('Protetto', d.locked?'Sì':'No')}
    ${row('Creato', fmtFull(d.created))}
    ${row('Ultima modifica', fmtFull(d.updated))}</table>
    <div class="acts"><button class="btn pri" data-a="ok">Chiudi</button></div>`);
  s.el.onclick = e=>{ if (e.target.closest('[data-a]')) s.close(); };
}
async function docMenu(id){
  const d = await DB.get(id);
  const s = sheet(`<h2>${esc(d.title)}</h2><div class="list">
    ${d.locked?'':`<button data-a="ren">${ICON.pen}Rinomina</button>`}
    <button data-a="dup">${ICON.copy}Duplica (usa come modello)</button>
    ${d.status==='done'?`<button data-a="dl">${ICON.dl}Scarica PDF firmato</button><button data-a="shr">${ICON.share}Condividi PDF firmato</button>`:''}
    <button data-a="info">${ICON.note}Dettagli</button>
    <button data-a="hist">${ICON.clock}Cronologia</button>
    <button data-a="lock">${d.locked?ICON.unlock+'Rimuovi protezione':ICON.lock+'Proteggi'}</button>
    ${d.locked?'':`<button data-a="del" class="red">${ICON.trash}Elimina</button>`}</div>`);
  s.el.onclick = async e=>{
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    s.el.parentNode.remove();
    if (a==='ren'){ const t = await ask('Rinomina documento', d.title); if (t && t.trim()){ d.title=t.trim(); d.updated=Date.now(); await DB.put(d); refreshHome(); } }
    if (a==='dup') await duplicateDoc(d);
    if (a==='dl'){ downloadBlob(new Blob([d.out],{type:'application/pdf'}), outName(d)); }
    if (a==='shr') await shareOut(d);
    if (a==='info') showDetails(d);
    if (a==='lock'){ await setLocked(d, !d.locked); refreshHome(); toast(d.locked?'Documento protetto':'Protezione rimossa'); }
    if (a==='hist') showHistory(d);
    if (a==='del'){ if (await confirmBox('Eliminare il documento?', 'Il documento "'+esc(d.title)+'" verrà rimosso da questo dispositivo.', 'Elimina', true)){ await DB.del(id); refreshHome(); } }
  };
}
$('#q').oninput = renderSignHome;
$('#sortSel').onchange = ()=>{ S.sort = $('#sortSel').value; saveS(); renderSignHome(); };
$('#filt').onclick = e=>{ const b=e.target.closest('button'); if(!b) return; filt=b.dataset.f; $('#filt').querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b)); refreshHome(); };
$('#fPick').onchange = e=>{ importSignFiles([...e.target.files]); e.target.value=''; };
$('#btnSettings').onclick = settingsSheet;
function who(){ return S.name || 'te'; }

/* drag & drop (desktop) */
let dragN = 0;
window.addEventListener('dragenter', e=>{ if(!e.dataTransfer?.types?.includes('Files')) return; dragN++; if(!$('#drop')){ const d=document.createElement('div'); d.id='drop'; d.textContent='Rilascia i file per aggiungerli'; $('#modals').appendChild(d);} });
window.addEventListener('dragleave', ()=>{ if(--dragN<=0){ dragN=0; $('#drop')?.remove(); } });
window.addEventListener('dragover', e=>e.preventDefault());
window.addEventListener('drop', e=>{ e.preventDefault(); dragN=0; $('#drop')?.remove(); if (nav.view!=='home') return; const fl=[...e.dataTransfer.files]; if (document.querySelector('#view-home').dataset.tab==='scan') bus.importScan(fl); else importSignFiles(fl); });

/* ---------- import ---------- */
export async function importSignFiles(files){
  if (!files.length) return;
  const pdfs = files.filter(f => f.type==='application/pdf' || /\.pdf$/i.test(f.name));
  const imgs = files.filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|heic)$/i.test(f.name));
  const other = files.filter(f => !pdfs.includes(f) && !imgs.includes(f));
  if (other.length) toast('Formato non supportato: '+other.map(f=>f.name).join(', ')+'. Salvalo prima come PDF.', 4000);
  let last = null;
  try{
    for (const f of pdfs){
      busy(true, 'Importazione di '+f.name+'...');
      last = await addPdf(new Uint8Array(await f.arrayBuffer()), f.name.replace(/\.pdf$/i,''));
    }
    if (imgs.length){
      busy(true, 'Conversione delle immagini in PDF...');
      const bytes = await imagesToPdf(imgs);
      last = await addPdf(bytes, imgs.length>1 ? 'Immagini ('+imgs.length+') '+fmtDate() : 'Immagine '+fmtDate());
    }
  }catch(err){ console.error(err); busy(false); if (err && err.cancel) return; toast('Impossibile importare il file: '+(err.message||err), 4500); }
  busy(false);
  refreshHome();
  if (last) openDoc(last.id);
}
async function loadPdfjs(bytes, password){
  const task = pdfjsLib.getDocument({data: bytes.slice(0), password, isEvalSupported:false});
  return await task.promise;
}
async function openWithPassword(bytes){
  let pw;
  for (;;){
    try { return {pdf: await loadPdfjs(bytes, pw), pw}; }
    catch(e){
      if (e && e.name === 'PasswordException'){
        busy(false);
        pw = await ask(pw===undefined ? 'Documento protetto da password' : 'Password errata, riprova', '', {type:'password', ph:'Password del PDF', ok:'Apri'});
        if (pw === null) throw {cancel:true};
        busy(true, 'Apertura...');
        continue;
      }
      throw e;
    }
  }
}
async function addPdf(bytes, title){
  const {pdf, pw} = await openWithPassword(bytes);
  const pages = [];
  for (let i=1;i<=pdf.numPages;i++){ const vp = (await pdf.getPage(i)).getViewport({scale:1}); pages.push({w:vp.width, h:vp.height}); }
  const thumb = await renderThumb(pdf);
  pdf.destroy();
  const now = Date.now();
  const d = {id:uid(), title: title || 'Documento', created:now, updated:now, status:'draft', pdf: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset+bytes.byteLength),
    pw: pw||null, pages, items:[], events:[{t:now, m:'"'+(title||'Documento')+'" creato da '+who()}], out:null, thumb};
  await DB.put(d);
  return d;
}
async function renderThumb(pdf, n=1){
  const pg = await pdf.getPage(n); const vp0 = pg.getViewport({scale:1});
  const vp = pg.getViewport({scale: 220/vp0.width});
  const c = document.createElement('canvas'); c.width=vp.width; c.height=vp.height;
  const ctx = c.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,c.width,c.height);
  await pg.render({canvasContext:ctx, viewport:vp}).promise;
  return c.toDataURL('image/jpeg', .8);
}
function loadImage(file){
  return new Promise((res,rej)=>{ const u=URL.createObjectURL(file); const im=new Image(); im.onload=()=>{res(im);}; im.onerror=()=>rej(new Error('immagine non leggibile ('+file.name+')')); im.src=u; });
}
async function imagesToPdf(files){
  const doc = await PDFLib.PDFDocument.create();
  for (const f of files){
    const im = await loadImage(f);
    const sc = Math.min(1, 2400/Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement('canvas'); c.width=Math.round(im.naturalWidth*sc); c.height=Math.round(im.naturalHeight*sc);
    const ctx=c.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,c.width,c.height); ctx.drawImage(im,0,0,c.width,c.height);
    URL.revokeObjectURL(im.src);
    const jpg = await doc.embedJpg(await (await canvasToBlob(c,'image/jpeg',.9)).arrayBuffer());
    const W = 595.28, H = W * c.height / c.width;
    const p = doc.addPage([W,H]); p.drawImage(jpg,{x:0,y:0,width:W,height:H});
  }
  return await doc.save();
}

/* ---------- editor ---------- */
let D = null, PJS = null, zoom = 1, selId = null, undoStack = [], saveT = null, obs = null;
const rendered = new Map();
async function openDoc(id){
  const d = await DB.get(id); if (!d) return;
  if (d.status === 'done' && d.out) return showDone(d);
  busy(true, 'Apertura...');
  try{
    D = d; undoStack = []; selId = null; zoom = 1;
    if (PJS) { PJS.destroy(); PJS = null; }
    PJS = await loadPdfjs(new Uint8Array(D.pdf), D.pw||undefined);
    $('#edTitle').textContent = D.title;
    show('editor');
    applyLock();
    buildPages();
    $('#pages').scrollTop = 0;
    const tip = $('#tip'); tip.style.opacity = 1; setTimeout(()=>tip.style.opacity=0, 3500);
    updUndo();
  }catch(e){ console.error(e); toast('Impossibile aprire il documento'); }
  busy(false);
}
function applyLock(){
  const on = !!(D && D.locked);
  $('#view-editor').classList.toggle('locked', on); $('#ed-lock').hidden = !on;
}
$('#ed-unlock').onclick = async ()=>{ if (!D) return; await setLocked(D, false); applyLock(); toast('Protezione rimossa'); };
function baseWidth(){ return Math.min($('#pages').clientWidth - 16, 900); }
function buildPages(){
  const box = $('#pagesIn'); box.innerHTML=''; rendered.clear();
  if (obs) obs.disconnect();
  obs = new IntersectionObserver(ents=>ents.forEach(en=>{ if(en.isIntersecting) renderPage(+en.target.dataset.p); }), {root:$('#pages'), rootMargin:'900px 0px'});
  const bw = baseWidth()*zoom;
  box.style.width = bw+'px';
  D.pages.forEach((p,i)=>{
    const w = document.createElement('div'); w.className='pw'; w.dataset.p=i;
    w.style.width = bw+'px'; w.style.height = (bw*p.h/p.w)+'px';
    w.innerHTML = '<canvas></canvas><div class="layer"></div><div class="pn">'+(i+1)+' / '+D.pages.length+'</div>';
    box.appendChild(w); obs.observe(w);
  });
  renderItems();
}
async function renderPage(i){
  const wrap = $('#pagesIn').children[i]; if (!wrap) return;
  const key = zoom;
  if (rendered.get(i) === key) return; rendered.set(i, key);
  const pg = await PJS.getPage(i+1);
  const vp0 = pg.getViewport({scale:1});
  const dpr = Math.min(window.devicePixelRatio||1, 3);
  let sc = wrap.clientWidth * dpr / vp0.width;
  const maxPx = 6e6; if (vp0.width*vp0.height*sc*sc > maxPx) sc = Math.sqrt(maxPx/(vp0.width*vp0.height));
  const vp = pg.getViewport({scale:sc});
  const c = document.createElement('canvas'); c.width=Math.floor(vp.width); c.height=Math.floor(vp.height);
  const ctx = c.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,c.width,c.height);
  try { await pg.render({canvasContext:ctx, viewport:vp}).promise; } catch(e){ rendered.delete(i); return; }
  if (rendered.get(i) !== key) return;
  const old = wrap.querySelector('canvas'); wrap.replaceChild(c, old);
}
function setZoom(z, focal){
  const pages = $('#pages'), inner = $('#pagesIn');
  const rel = pages.scrollTop / Math.max(1, pages.scrollHeight);
  const relX = (pages.scrollLeft + pages.clientWidth/2) / Math.max(1, pages.scrollWidth);
  const oldW = inner.offsetWidth || 1, oldH = inner.offsetHeight || 1;
  zoom = clamp(z, 1, 4);
  const bw = baseWidth()*zoom;
  inner.style.width = bw+'px';
  [...inner.children].forEach((w,i)=>{ const p=D.pages[i]; w.style.width=bw+'px'; w.style.height=(bw*p.h/p.w)+'px'; });
  if (focal){
    // mantiene fermo il punto sotto le dita (o sotto il cursore)
    const ir = inner.getBoundingClientRect(), pr = pages.getBoundingClientRect();
    const ox = focal.ox * inner.offsetWidth/oldW, oy = focal.oy * inner.offsetHeight/oldH;
    pages.scrollLeft += (ir.left + ox) - (pr.left + focal.cx);
    pages.scrollTop += (ir.top + oy) - (pr.top + focal.cy);
  } else {
    pages.scrollTop = rel * pages.scrollHeight;
    pages.scrollLeft = relX * pages.scrollWidth - pages.clientWidth/2;
  }
  rendered.clear();
  [...inner.children].forEach(w=>{ obs.unobserve(w); obs.observe(w); });
}
/* punto di zoom: coordinate dello schermo rispetto al contenitore e alla colonna delle pagine */
function focalAt(x, y){
  const pr = $('#pages').getBoundingClientRect(), ir = $('#pagesIn').getBoundingClientRect();
  return {cx:x-pr.left, cy:y-pr.top, ox:x-ir.left, oy:y-ir.top};
}

/* pinch to zoom (due dita) e Ctrl + rotellina (desktop) */
(function(){
  const pg = $('#pages'), inner = $('#pagesIn');
  let pz = null;
  const dist = t => Math.hypot(t[0].clientX-t[1].clientX, t[0].clientY-t[1].clientY);
  pg.addEventListener('touchstart', e=>{
    if (e.touches.length !== 2 || !D || nav.view!=='editor') return;
    if (e.cancelable) e.preventDefault();
    if (drag){ posItem(drag.el, Object.assign(drag.it, drag.o)); drag = null; }   // annulla il trascinamento di un elemento
    const t = e.touches, f = focalAt((t[0].clientX+t[1].clientX)/2, (t[0].clientY+t[1].clientY)/2);
    pz = Object.assign(f, {d0:Math.max(10, dist(t)), z0:zoom, s:1});
    inner.style.transformOrigin = f.ox+'px '+f.oy+'px';
  }, {passive:false});
  pg.addEventListener('touchmove', e=>{
    if (!pz || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault();
    pz.s = clamp(dist(e.touches)/pz.d0, 1/pz.z0, 4/pz.z0);
    inner.style.transform = 'scale('+pz.s+')';
  }, {passive:false});
  const end = e=>{
    if (!pz || e.touches.length >= 2) return;
    const f = pz; pz = null;
    inner.style.transform = ''; inner.style.transformOrigin = '';
    if (Math.abs(f.s-1) > 0.02) setZoom(f.z0*f.s, f);
  };
  pg.addEventListener('touchend', end); pg.addEventListener('touchcancel', end);
  pg.addEventListener('wheel', e=>{
    if (!e.ctrlKey || !D) return;
    e.preventDefault();
    setZoom(zoom*Math.exp(-e.deltaY*0.01), focalAt(e.clientX, e.clientY));
  }, {passive:false});
})();
$('#zIn').onclick = ()=>setZoom(zoom*1.5);
$('#zOut').onclick = ()=>setZoom(zoom/1.5);
window.addEventListener('resize', ()=>{ if (D && nav.view==='editor') setZoom(zoom); });

function snapshot(){ undoStack.push(JSON.stringify(D.items)); if (undoStack.length>60) undoStack.shift(); updUndo(); }
function updUndo(){ $('#edUndo').disabled = !undoStack.length; }
$('#edUndo').onclick = ()=>{ if(!undoStack.length) return; D.items = JSON.parse(undoStack.pop()); selId=null; renderItems(); persist(); updUndo(); };
function persist(){ clearTimeout(saveT); saveT = setTimeout(()=>{ D.updated=Date.now(); DB.put(D); }, 300); }

function itemHTML(it){
  const del = '<div class="h h-del">&times;</div>';
  const rs = '<div class="h h-rs"><svg viewBox="0 0 14 14"><path d="M3 11L11 3M7 11h4V7"/></svg></div>';
  if (it.type==='text') return `<span>${esc(it.text)}</span>`+del+rs;
  return `<img src="${it.src}" alt="">`+del+rs;
}
function renderItems(){
  [...$('#pagesIn').children].forEach(w=>w.querySelector('.layer').innerHTML='');
  D.items.forEach(drawItem);
}
function drawItem(it){
  const wrap = $('#pagesIn').children[it.page]; if (!wrap) return;
  const layer = wrap.querySelector('.layer');
  let el = layer.querySelector(`[data-id="${it.id}"]`);
  if (!el){ el = document.createElement('div'); el.dataset.id = it.id; layer.appendChild(el); }
  el.className = 'it'+(it.type==='text'?' tx':'')+(selId===it.id?' sel':'');
  el.innerHTML = itemHTML(it);
  posItem(el, it);
}
function posItem(el, it){
  el.style.left = (it.x*100)+'%'; el.style.top = (it.y*100)+'%';
  if (it.type==='text'){ el.style.setProperty('--fs', it.fs); el.style.color = it.color||'#111'; }
  else { el.style.width=(it.w*100)+'%'; el.style.height=(it.h*100)+'%'; }
}
function select(id){
  selId = id;
  document.querySelectorAll('.it').forEach(e=>e.classList.toggle('sel', e.dataset.id===id));
}
const findIt = id => D.items.find(i=>i.id===id);

/* pointer interactions on items */
let drag = null;
$('#pagesIn').addEventListener('pointerdown', e=>{
  const el = e.target.closest('.it'); if (!el || D.locked) return;
  e.preventDefault();
  const it = findIt(el.dataset.id); if (!it) return;
  if (e.target.closest('.h-del')){ snapshot(); D.items = D.items.filter(x=>x!==it); el.remove(); selId=null; persist(); return; }
  const wasSel = selId === it.id; select(it.id);
  const wrap = el.closest('.pw');
  drag = {el, it, wasSel, sx:e.clientX, sy:e.clientY, moved:false, mode: e.target.closest('.h-rs')?'rs':'mv', o:{...it},
    W:wrap.clientWidth, H:wrap.clientHeight, ew:el.offsetWidth, eh:el.offsetHeight, pid:e.pointerId, snap: JSON.stringify(D.items)};
  try{ el.setPointerCapture(e.pointerId); }catch(_){}
});
window.addEventListener('pointermove', e=>{
  if (!drag || e.pointerId!==drag.pid) return;
  const dx = e.clientX-drag.sx, dy = e.clientY-drag.sy;
  if (!drag.moved && Math.hypot(dx,dy) < 5) return;
  drag.moved = true;
  const {it,o,W,H} = drag;
  if (drag.mode==='mv'){
    const ew = drag.ew/W, eh = drag.eh/H;
    it.x = clamp(o.x + dx/W, -ew*0.5, 1-ew*0.5); it.y = clamp(o.y + dy/H, -eh*0.5, 1-eh*0.5);
  } else {
    if (it.type==='text'){ const f = clamp((drag.ew+dx)/drag.ew, 0.2, 8); it.fs = clamp(o.fs*f, 0.006, 0.2); }
    else { const nw = clamp(o.w + dx/W, 0.02, 1); it.h = o.h * nw/o.w; it.w = nw; }
  }
  posItem(drag.el, it);
});
window.addEventListener('pointerup', e=>{
  if (!drag || e.pointerId!==drag.pid) return;
  const d = drag; drag = null;
  if (d.moved){ undoStack.push(d.snap); updUndo(); persist(); }
  else if (d.wasSel && d.it.type==='text') editText(d.it);
});
window.addEventListener('pointercancel', ()=>{ if (drag){ posItem(drag.el, Object.assign(drag.it, drag.o)); drag=null; } });

/* tap on empty area */
$('#pagesIn').addEventListener('click', e=>{
  if (!e.target.classList.contains('layer') || D.locked) return;
  if (selId) select(null);
  const wrap = e.target.closest('.pw'); const r = wrap.getBoundingClientRect();
  placeMenu(+wrap.dataset.p, (e.clientX-r.left)/r.width, (e.clientY-r.top)/r.height);
});
function placeMenu(page, fx, fy){
  const s = sheet(`<h2>Cosa vuoi inserire?</h2><div class="grid">
    <button data-t="sign">${ICON.sign}Firma</button><button data-t="initial">${ICON.initial}Sigla</button>
    <button data-t="text">${ICON.text}Testo</button><button data-t="name">${ICON.name}Nome</button>
    <button data-t="date">${ICON.date}Data</button><button data-t="x">${ICON.x}Croce</button>
    <button data-t="v">${ICON.v}Spunta</button><button data-t="snip">${ICON.note}Salvati</button><button data-t="cancel" style="color:var(--mut)">${ICON.trash.replace('M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15','M6 6l12 12M18 6L6 18')}Chiudi</button></div>`);
  s.el.onclick = async e=>{
    const t = e.target.closest('[data-t]')?.dataset.t; if (!t) return;
    s.el.parentNode.remove();
    if (t==='cancel') return;
    const P = D.pages[page], ar = P.w/P.h;
    if (t==='sign' || t==='initial'){
      const r = await sigPad(t); if (!r) return;
      const w = t==='sign' ? 0.30 : 0.11;
      const h = w * ar / r.aspect;
      const it = {id:uid(), type:'img', kind:t, page, src:r.src, w, h, x:clamp(fx-w/2,0,1-w), y:clamp(fy-h/2,0,1-h)};
      snapshot(); D.items.push(it);
      if (S.stamp){
        const now = new Date();
        D.items.push({id:uid(), type:'text', kind:'stamp', page, text:fmtDate(now,S.dateFmt)+' '+fmtTime(now), fs:0.014, x:it.x, y:Math.min(it.y+it.h+0.002, 0.98), color:'#444'});
      }
      renderItems(); select(it.id); persist();
    }
    else if (t==='x' || t==='v'){
      const w = 0.045, h = w*ar;
      const it = {id:uid(), type:'img', kind:t, page, src:markPng(t), w, h, x:clamp(fx-w/2,0,1-w), y:clamp(fy-h/2,0,1-h)};
      snapshot(); D.items.push(it); renderItems(); select(it.id); persist();
    }
    else {
      let text;
      if (t==='name'){
        text = S.name || await ask('Il tuo nome e cognome', '', {ph:'Nome e cognome'});
        if (!text) return; if (!S.name){ S.name = text.trim(); saveS(); }
      } else if (t==='date'){
        const n = new Date();
        text = await ask('Data', fmtDate(n,S.dateFmt), {chips:[fmtDate(n,'short'), fmtDate(n,'long'), fmtDate(n,'iso')]});
      } else if (t==='snip'){
        text = await pickSnippet();
      } else text = await ask('Inserisci del testo', '', {ph:'Testo'});
      if (!text || !text.trim()) return;
      const fs = 0.02;
      const it = {id:uid(), type:'text', kind:(t==='snip'?'text':t), page, text, fs, x:clamp(fx-0.01,0,0.95), y:clamp(fy - fs*ar*0.6, 0, 0.98)};
      snapshot(); D.items.push(it); renderItems(); select(it.id); persist();
    }
  };
}

/* ---------- testi salvati (codice fiscale, data di nascita...) ---------- */
function pickSnippet(){ return new Promise(res=>snippetsSheet(res)); }
function snippetsSheet(pick){
  let finished = false, cat = '', qtxt = '';
  const s = sheet('', ()=>{ if (!finished && pick){ finished = true; pick(null); } });
  const cats = ()=>[...new Set((S.snippets||[]).map(x=>x.cat).filter(Boolean))];
  const draw = ()=>{
    const all = S.snippets||[], C = cats();
    if (cat && !C.includes(cat)) cat = '';
    const list = all.filter(x=>(!cat || x.cat===cat) && (!qtxt || (x.label+' '+x.text+' '+(x.cat||'')).toLowerCase().includes(qtxt)));
    const manage = !pick && !cat && !qtxt;      // riordino solo con la lista completa
    s.el.innerHTML = `<h2>Testi salvati</h2>
      ${C.length ? `<div class="chips"><button data-c="" class="${cat?'':'on'}">Tutti</button>${C.map(c=>`<button data-c="${esc(c)}" class="${cat===c?'on':''}">${esc(c)}</button>`).join('')}</div>` : ''}
      ${all.length>6 ? `<input class="fld" id="snQ" placeholder="Cerca" value="${esc(qtxt)}">` : ''}
      ${list.length ? list.map((x,i)=>`<div class="snip" data-id="${x.id}">
          <button class="main" data-a="${pick?'use':'edit'}"><b>${esc(x.label)}</b><span>${esc(x.text)}</span>${x.cat&&!cat?`<em>${esc(x.cat)}</em>`:''}</button>
          ${manage?`<span class="mv"><button data-a="up" aria-label="Sposta su" ${i===0?'disabled':''}>▲</button><button data-a="dn" aria-label="Sposta giù" ${i===list.length-1?'disabled':''}>▼</button></span>`:''}
          ${pick?`<button class="mini" data-a="edit" aria-label="Modifica">${ICON.pen}</button>`:''}
          <button class="mini red" data-a="del" aria-label="Elimina">${ICON.trash}</button></div>`).join('')
        : (all.length ? '<p class="small">Nessun testo corrisponde.</p>' : '<p class="small">Salva i testi che usi spesso (codice fiscale, data di nascita, indirizzo...) e inseriscili nel documento con un tocco. Restano solo su questo dispositivo.</p>')}
      <div class="acts"><button class="btn" data-a="close">Chiudi</button><button class="btn pri" data-a="new">Nuovo testo</button></div>`;
    const q = s.el.querySelector('#snQ');
    if (q) q.oninput = ()=>{ qtxt = q.value.trim().toLowerCase(); const pos = q.selectionStart; draw(); const n = s.el.querySelector('#snQ'); n.focus(); n.setSelectionRange(pos,pos); };
  };
  const edit = async (cur)=>{
    const label = await ask('Nome del testo', cur?cur.label:'', {ph:'Es. Codice fiscale', chips:['Codice fiscale','Data di nascita','Luogo di nascita','Indirizzo','Telefono','Email']});
    if (label===null || !label.trim()) return;
    const text = await ask(label.trim(), cur?cur.text:'', {ph:'Testo da inserire'});
    if (text===null || !text.trim()) return;
    const known = cats();
    const c = await ask('Categoria (facoltativa)', cur?(cur.cat||''):cat, {ph:'Es. Anagrafici', chips:[...new Set([...known,'Anagrafici','Indirizzo','Contatti','Lavoro'])].slice(0,8)});
    S.snippets = S.snippets||[];
    const category = c===null ? (cur?cur.cat||'':'') : c.trim();
    if (cur){ cur.label = label.trim(); cur.text = text.trim(); cur.cat = category; }
    else S.snippets.push({id:uid(), label:label.trim(), text:text.trim(), cat:category});
    await saveS(); draw();
  };
  const move = async (id, dir)=>{
    const L = S.snippets, i = L.findIndex(x=>x.id===id), j = i+dir;
    if (i<0 || j<0 || j>=L.length) return;
    [L[i],L[j]] = [L[j],L[i]]; await saveS(); draw();
  };
  draw();
  s.el.onclick = async e=>{
    const ch = e.target.closest('[data-c]');
    if (ch){ cat = ch.dataset.c; draw(); return; }
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a, id = b.closest('.snip')?.dataset.id;
    const cur = (S.snippets||[]).find(x=>x.id===id);
    if (a==='close'){ s.close(); return; }
    if (a==='new') return edit(null);
    if (a==='edit') return edit(cur);
    if (a==='up') return move(id,-1);
    if (a==='dn') return move(id,1);
    if (a==='del'){ S.snippets = S.snippets.filter(x=>x.id!==id); await saveS(); draw(); return; }
    if (a==='use' && cur){ finished = true; s.el.parentNode.remove(); pick(cur.text); }
  };
}

/* ---------- backup e ripristino (firme, testi salvati, preferenze) ---------- */
function pickJsonFile(){
  return new Promise(res=>{
    const f = document.createElement('input'); f.type = 'file'; f.accept = '.json,application/json'; f.style.display = 'none';
    f.onchange = ()=>{ res(f.files[0]||null); f.remove(); };
    f.oncancel = ()=>{ res(null); f.remove(); };
    document.body.appendChild(f); f.click();
  });
}
async function exportBackup(){
  const data = {app:'scanfirma', version:1, created:new Date().toISOString(),
    settings:{name:S.name, initials:S.initials, dateFmt:S.dateFmt, stamp:!!S.stamp, color:S.color, snippets:S.snippets||[]},
    sigs:{sign:SIGS.sign||[], initial:SIGS.initial||[]}};
  const blob = new Blob([JSON.stringify(data)], {type:'application/json'});
  downloadBlob(blob, 'scanfirma-backup-'+fmtDate(new Date(),'iso')+'.json');
}
async function importBackup(){
  const f = await pickJsonFile(); if (!f) return false;
  let data;
  try{ data = JSON.parse(await f.text()); }catch(_){ toast('File non valido'); return false; }
  if (!data || data.app!=='scanfirma' || typeof data.sigs!=='object' || typeof data.settings!=='object'){ toast('Non è un backup di Scanfirma'); return false; }
  const str = v=>typeof v==='string' ? v : '';
  const okSig = x=>x && typeof x.src==='string' && /^data:image\/(png|jpeg|webp);base64,/.test(x.src);
  let nSig = 0, nTxt = 0;
  for (const k of ['sign','initial']){
    SIGS[k] = SIGS[k]||[];
    for (const x of (Array.isArray(data.sigs[k])?data.sigs[k]:[])){
      if (!okSig(x) || SIGS[k].some(y=>y.src===x.src)) continue;
      SIGS[k].push(x); nSig++;
    }
    SIGS[k] = SIGS[k].slice(0,20);
  }
  S.snippets = S.snippets||[];
  for (const x of (Array.isArray(data.settings.snippets)?data.settings.snippets:[])){
    const label = str(x&&x.label).trim().slice(0,80), text = str(x&&x.text).trim().slice(0,2000);
    if (!label || !text || S.snippets.some(y=>y.label===label && y.text===text)) continue;
    S.snippets.push({id:uid(), label, text, cat:str(x.cat).trim().slice(0,40)}); nTxt++;
  }
  const st = data.settings;               // le preferenze si riprendono solo se qui sono vuote
  if (!S.name && str(st.name)) S.name = str(st.name).slice(0,80);
  if (!S.initials && str(st.initials)) S.initials = str(st.initials).slice(0,6);
  await saveS(); await saveSigs();
  toast(nSig||nTxt ? `Importati ${nSig} firme e ${nTxt} testi` : 'Niente di nuovo da importare', 3500);
  return true;
}

/* ---------- firma da immagine (PNG trasparente o foto con sfondo bianco) ---------- */
async function imageToSig(file, removeBg){
  const bmp = await createImageBitmap(file);
  const sc = Math.min(1, 1400/Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.max(1,Math.round(bmp.width*sc)); c.height = Math.max(1,Math.round(bmp.height*sc));
  const ctx = c.getContext('2d', {willReadFrequently:true});
  ctx.drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
  const id = ctx.getImageData(0,0,c.width,c.height), d = id.data;
  let hasAlpha = false;
  for (let i=3;i<d.length;i+=4*7){ if (d[i] < 250){ hasAlpha = true; break; } }
  if (removeBg){
    // luminanza dello sfondo = 90° percentile; poi la luminosità diventa trasparenza
    const hist = new Uint32Array(256); let n = 0;
    for (let i=0;i<d.length;i+=16){ if (d[i+3] < 128) continue; hist[Math.round(0.299*d[i]+0.587*d[i+1]+0.114*d[i+2])]++; n++; }
    let acc = 0, bg = 255; for (let v=0; v<256; v++){ acc += hist[v]; if (acc >= n*0.9){ bg = v; break; } }
    const hi = Math.max(60, bg*0.92), lo = hi*0.55;
    for (let i=0;i<d.length;i+=4){
      const lum = 0.299*d[i]+0.587*d[i+1]+0.114*d[i+2];
      let a = Math.min(1, Math.max(0, (hi-lum)/(hi-lo))); a = Math.pow(a, 0.8);
      d[i+3] = Math.min(d[i+3], Math.round(a*255));
    }
    ctx.putImageData(id, 0, 0);
  }
  const out = cropCanvas(c);
  if (out) out.hasAlpha = hasAlpha;
  return out;
}
function pickImageFile(){
  return new Promise(res=>{
    const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*'; f.style.display = 'none';
    f.onchange = ()=>{ res(f.files[0]||null); f.remove(); };
    f.oncancel = ()=>{ res(null); f.remove(); };
    document.body.appendChild(f); f.click();
  });
}
async function addSigFromImage(){
  const file = await pickImageFile(); if (!file) return;
  try{
    busy(true,'Elaboro l\'immagine...');
    const probe = await imageToSig(file, false);
    const out = (probe && probe.hasAlpha) ? probe : await imageToSig(file, true);
    busy(false);
    if (!out) return toast('Nessuna firma trovata nell\'immagine');
    SIGS.sign = [out, ...(SIGS.sign||[]).filter(x=>x.src!==out.src)].slice(0,8); saveSigs();
    toast(probe && probe.hasAlpha ? 'Firma salvata (sfondo trasparente)' : 'Firma salvata (sfondo rimosso)');
  }catch(e){ busy(false); console.error(e); toast('Immagine non leggibile'); }
}
async function editText(it){
  const v = await ask('Modifica testo', it.text);
  if (v === null) return;
  snapshot();
  if (!v.trim()) D.items = D.items.filter(x=>x!==it); else it.text = v;
  renderItems(); select(v.trim()?it.id:null); persist();
}
const markCache = {};
function markPng(t){
  if (markCache[t]) return markCache[t];
  const c = document.createElement('canvas'); c.width=c.height=120; const x=c.getContext('2d');
  x.strokeStyle='#111'; x.lineWidth=13; x.lineCap='round'; x.lineJoin='round'; x.beginPath();
  if (t==='x'){ x.moveTo(22,22); x.lineTo(98,98); x.moveTo(98,22); x.lineTo(22,98); }
  else { x.moveTo(18,64); x.lineTo(48,94); x.lineTo(104,26); }
  x.stroke();
  return markCache[t] = c.toDataURL('image/png');
}

$('#edBack').onclick = closeEditor;
async function closeEditor(){
  clearTimeout(saveT); if (D && !D.locked){ D.updated=Date.now(); await DB.put(D); }
  if (PJS){ PJS.destroy(); PJS=null; }
  show('home'); bus.setTab('sign'); refreshHome();
}
$('#edMenu').onclick = ()=>{
  const s = sheet(`<h2>${esc(D.title)}</h2><div class="list">
    ${D.locked?'':`<button data-a="ren">${ICON.pen}Rinomina</button>`}
    <button data-a="hist">${ICON.clock}Cronologia</button>
    <button data-a="lock">${D.locked?ICON.unlock+'Rimuovi protezione':ICON.lock+'Proteggi'}</button>
    ${D.locked?'':`<button data-a="clr">${ICON.x}Rimuovi tutto ciò che ho inserito</button>
    <button data-a="del" class="red">${ICON.trash}Elimina documento</button>`}</div>`);
  s.el.onclick = async e=>{
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return; s.el.parentNode.remove();
    if (a==='ren'){ const t=await ask('Rinomina documento', D.title); if(t&&t.trim()){ D.title=t.trim(); $('#edTitle').textContent=D.title; persist(); } }
    if (a==='hist') showHistory(D);
    if (a==='lock'){ clearTimeout(saveT); select(null); await setLocked(D, !D.locked); applyLock(); toast(D.locked?'Documento protetto':'Protezione rimossa'); }
    if (a==='clr' && D.items.length){ snapshot(); D.items=[]; renderItems(); persist(); }
    if (a==='del' && await confirmBox('Eliminare il documento?','Verrà rimosso da questo dispositivo.','Elimina',true)){ await DB.del(D.id); D=null; if(PJS){PJS.destroy();PJS=null;} show('home'); bus.setTab('sign'); refreshHome(); }
  };
};
$('#edTitle').onclick = async ()=>{ if (D.locked) return toast('Documento protetto'); const t=await ask('Rinomina documento', D.title); if(t&&t.trim()){ D.title=t.trim(); $('#edTitle').textContent=D.title; persist(); } };

/* ---------- signature pad ---------- */
async function enterLandscape(){
  const st = {fs:false, locked:false, native:false};
  if (nativeApp()){ try{ window.AndroidBridge.setLandscape(true); st.native = true; }catch(_){} return st; }
  if (isDesktop()) return st;   // al computer non serve, e in Electron la richiesta di schermo intero non riceve mai risposta
  try{
    if (!document.fullscreenElement && document.documentElement.requestFullscreen){
      await document.documentElement.requestFullscreen({navigationUI:'hide'}); st.fs = true;
    }
  }catch(_){}
  try{ if (screen.orientation && screen.orientation.lock){ await screen.orientation.lock('landscape'); st.locked = true; } }catch(_){}
  return st;
}
async function leaveLandscape(st){
  if (st.native){ try{ window.AndroidBridge.setLandscape(false); }catch(_){} return; }
  try{ if (st.locked) screen.orientation.unlock(); }catch(_){}
  try{ if (st.fs && document.fullscreenElement) await document.exitFullscreen(); }catch(_){}
}
function sigPad(kind){
  return new Promise(res=>{
    const isI = kind==='initial';
    const list = SIGS[kind]||[];
    let color = S.color, tab = 'draw', strokes = [], cur = null, saveIt = true, done = false;
    const defTyped = isI ? (S.initials || initialsOf(S.name)) : S.name;
    const land = enterLandscape(); // started inside the tap gesture
    const ov = document.createElement('div'); ov.className = 'padfs';
    ov.innerHTML = `
      <div class="pbar">
        <button class="pb" data-a="no" aria-label="Annulla">&times;</button>
        <div class="tabs"><button data-tab="draw" class="on">Disegna</button><button data-tab="type">Scrivi</button><button data-tab="img">Immagine</button></div>
        <div class="dots"><button class="dot" data-c="#14213d" style="background:#14213d"></button><button class="dot" data-c="#1f4fbf" style="background:#1f4fbf"></button><button class="dot" data-c="#000000" style="background:#000"></button></div>
        <span class="sp"></span>
        <button class="pb" id="pUndo" aria-label="Annulla tratto"><svg viewBox="0 0 24 24"><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg></button>
        <button class="pb" id="pClr" aria-label="Cancella"><svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15"/></svg></button>
        <button class="pb sv on" id="pSave" aria-label="Salva per le prossime volte"><svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z"/></svg></button>
        <button class="pins" data-a="ok">Inserisci</button>
      </div>
      ${list.length?`<div class="saved">${list.map((u,i)=>`<button data-i="${i}"><img src="${u.src}"><span class="x" data-rm="${i}">&times;</span></button>`).join('')}</div>`:''}
      <div class="parea" id="pArea">
        <canvas id="pad"></canvas>
        <div class="base"></div>
        <div class="hint">${isI?'Traccia qui la sigla':'Firma qui con il dito'}</div>
        <div class="cons">Inserendo la ${isI?'sigla':'firma'} acconsenti all'uso della firma elettronica su questo documento</div>
        <div class="rot">Ruota il telefono in orizzontale per avere più spazio</div>
      </div>
      <div class="parea hidden" id="pImg">
        <div class="row"><button class="btn" id="imgPick">${ICON.img} Scegli immagine</button>
          <label class="ck"><input type="checkbox" id="imgBg" checked> Rimuovi sfondo bianco</label></div>
        <div id="imgPrev"><span class="small">Carica un PNG con sfondo trasparente oppure una foto della firma su foglio bianco.</span></div>
      </div>
      <div class="parea hidden" id="pType"><input class="fld" id="tIn" placeholder="${isI?'La tua sigla':'Il tuo nome'}" value="${esc(defTyped||'')}"><div id="typePrev"></div></div>`;
    $('#modals').appendChild(ov);
    try{ history.pushState({m:1}, ''); }catch(_){}
    const finish = async (v) => {
      if (done) return; done = true;
      ro.disconnect(); ov.remove();
      res(v);                      // la firma non deve dipendere dallo schermo intero
      land.then(leaveLandscape);
    };
    ov._close = () => finish(null);
    ov.classList.add('ov-pad');
    const cv = ov.querySelector('#pad'), area = ov.querySelector('#pArea'), ctx = cv.getContext('2d');
    let dpr = 1, cssW = 0, cssH = 0;
    // points are stored in CSS px relative to the canvas; the backing store is refit to the real size
    function fit(){
      const r = cv.getBoundingClientRect(); if (!r.width || !r.height) return;
      dpr = Math.min(window.devicePixelRatio||1, 3);
      cssW = r.width; cssH = r.height;
      cv.width = Math.round(r.width*dpr); cv.height = Math.round(r.height*dpr);
      ctx.setTransform(cv.width/r.width, 0, 0, cv.height/r.height, 0, 0);
      redraw();
      area.classList.toggle('portrait', window.innerHeight > window.innerWidth);
    }
    const ro = new ResizeObserver(fit); ro.observe(cv);
    function seg(p0,p1,p2,w0,w1,col){
      const m1=[(p0[0]+p1[0])/2,(p0[1]+p1[1])/2], m2=[(p1[0]+p2[0])/2,(p1[1]+p2[1])/2];
      const steps = Math.max(2, Math.ceil(Math.hypot(m2[0]-m1[0], m2[1]-m1[1])*2));
      ctx.fillStyle = col;
      for (let k=0;k<=steps;k++){
        const t=k/steps, a=(1-t)*(1-t), b=2*(1-t)*t, c=t*t;
        const x=a*m1[0]+b*p1[0]+c*m2[0], y=a*m1[1]+b*p1[1]+c*m2[1];
        ctx.beginPath(); ctx.arc(x,y,(w0+(w1-w0)*t)/2,0,Math.PI*2); ctx.fill();
      }
    }
    function drawStroke(st){
      const P = st.p; if (!P.length) return;
      const base = clamp(cssH/90, 2.4, 4.2);
      ctx.fillStyle = st.c;
      if (P.length < 3){ ctx.beginPath(); ctx.arc(P[0][0],P[0][1],base*0.6,0,7); ctx.fill(); if(P.length===2) seg(P[0],P[0],P[1],base,base,st.c); return; }
      // start and end exactly at the finger position
      seg(P[0],P[0],P[1],base,base,st.c);
      let wPrev = base;
      for (let i=1;i<P.length-1;i++){
        const v = Math.hypot(P[i+1][0]-P[i][0], P[i+1][1]-P[i][1]) / Math.max(1, P[i+1][2]-P[i][2]);
        const w = wPrev*0.65 + base*clamp(1.5 - v*0.45, 0.55, 1.5)*0.35;
        seg(P[i-1], P[i], P[i+1], wPrev, w, st.c); wPrev = w;
      }
      const n = P.length; seg(P[n-2],P[n-1],P[n-1],wPrev,wPrev,st.c);
    }
    function redraw(){ ctx.clearRect(0,0,cssW,cssH); strokes.forEach(drawStroke); ov.querySelector('.hint').style.display = strokes.length?'none':''; }
    const pt = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top, e.timeStamp]; };
    cv.addEventListener('pointerdown', e=>{ e.preventDefault(); try{cv.setPointerCapture(e.pointerId);}catch(_){} cur={c:color,p:[pt(e)]}; strokes.push(cur); redraw(); });
    cv.addEventListener('pointermove', e=>{
      if (!cur) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : []; (evs.length?evs:[e]).forEach(ev=>cur.p.push(pt(ev)));
      redraw();
    });
    const end = ()=>{ cur=null; };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    ov.querySelector('#pUndo').onclick = ()=>{ strokes.pop(); redraw(); };
    ov.querySelector('#pClr').onclick = ()=>{ strokes=[]; redraw(); };
    const sv = ov.querySelector('#pSave');
    sv.onclick = ()=>{ saveIt = !saveIt; sv.classList.toggle('on', saveIt); toast(saveIt?'Verrà salvata per le prossime volte':'Non verrà salvata', 1500); };
    const dots = ov.querySelectorAll('.dot');
    const tIn = ov.querySelector('#tIn'), prev = ov.querySelector('#typePrev');
    const updPrev = () => { prev.textContent = tIn.value || ' '; prev.style.color = color; };
    const setCol = c => { color=c; dots.forEach(d=>d.classList.toggle('on', d.dataset.c===c)); strokes.forEach(st=>st.c=c); redraw(); updPrev(); };
    dots.forEach(d=>d.onclick=()=>setCol(d.dataset.c));
    tIn.oninput = updPrev;
    setCol(color);
    // --- scheda immagine ---
    let imgFile = null, imgSig = null;
    const imgPrev = ov.querySelector('#imgPrev'), imgBg = ov.querySelector('#imgBg');
    const procImg = async ()=>{
      if (!imgFile) return;
      try{
        let o = await imageToSig(imgFile, false);
        const auto = o && o.hasAlpha;
        if (!auto || imgBg.dataset.touched) o = await imageToSig(imgFile, imgBg.checked);
        else imgBg.checked = false;
        imgSig = o;
        imgPrev.innerHTML = o ? `<img src="${o.src}">` : '<span class="small">Nessuna firma trovata: prova un\'altra immagine.</span>';
      }catch(e){ imgSig = null; imgPrev.innerHTML = '<span class="small">Immagine non leggibile.</span>'; }
    };
    ov.querySelector('#imgPick').onclick = async ()=>{ const f = await pickImageFile(); if (f){ imgFile = f; imgBg.dataset.touched = ''; imgBg.checked = true; procImg(); } };
    imgBg.onchange = ()=>{ imgBg.dataset.touched = '1'; procImg(); };
    ov.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{
      tab=b.dataset.tab; ov.querySelectorAll('[data-tab]').forEach(x=>x.classList.toggle('on',x===b));
      area.classList.toggle('hidden', tab!=='draw'); ov.querySelector('#pType').classList.toggle('hidden', tab!=='type'); ov.querySelector('#pImg').classList.toggle('hidden', tab!=='img');
      ov.querySelector('.dots').style.visibility = tab==='img'?'hidden':'';
      ['#pUndo','#pClr'].forEach(s=>ov.querySelector(s).style.visibility = tab==='draw'?'':'hidden');
      if (tab==='type'){ updPrev(); setTimeout(()=>tIn.focus(),50); }
    });
    ov.querySelector('.saved')?.addEventListener('click', e=>{
      const rm = e.target.closest('[data-rm]');
      if (rm){ e.stopPropagation(); SIGS[kind].splice(+rm.dataset.rm,1); saveSigs(); rm.parentNode.remove(); return; }
      const b = e.target.closest('[data-i]'); if (!b) return;
      finish(SIGS[kind][+b.dataset.i]);
    });
    ov.querySelector('[data-a=no]').onclick = () => finish(null);
    ov.querySelector('[data-a=ok]').onclick = async ()=>{
      let out;
      if (tab==='draw'){
        if (!strokes.some(st=>st.p.length)) return toast(isI?'Traccia la sigla prima di inserirla':'Disegna la firma prima di inserirla');
        out = cropCanvas(cv);
        if (!out) return toast('Impossibile leggere la firma. Cancellala e riprova.');
      } else if (tab==='img'){
        if (!imgSig) return toast('Scegli prima un\'immagine');
        out = {src:imgSig.src, aspect:imgSig.aspect};
      } else {
        const v = tIn.value.trim(); if (!v) return toast('Scrivi '+(isI?'la sigla':'il tuo nome'));
        out = await typedSig(v, color);
        if (!isI && !S.name){ S.name=v; saveS(); }
        if (isI && !S.initials){ S.initials=v; saveS(); }
      }
      if (saveIt){ SIGS[kind] = [out, ...(SIGS[kind]||[]).filter(x=>x.src!==out.src)].slice(0,8); saveSigs(); }
      if (color !== S.color){ S.color = color; saveS(); }
      finish(out);
    };
  });
}
function initialsOf(n){ return (n||'').split(/\s+/).filter(Boolean).map(w=>w[0].toUpperCase()).join('').slice(0,3); }
function cropCanvas(cv){
  const ctx = cv.getContext('2d'); const {width:W, height:H} = cv;
  const d = ctx.getImageData(0,0,W,H).data;
  let x0=W, y0=H, x1=-1, y1=-1;
  for (let y=0;y<H;y+=1){ const row=y*W*4; for (let x=0;x<W;x+=1){ if (d[row+x*4+3]>16){ if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y; } } }
  if (x1<0 || (x1-x0<6 && y1-y0<6)) return null;
  const m = 6; x0=Math.max(0,x0-m); y0=Math.max(0,y0-m); x1=Math.min(W-1,x1+m); y1=Math.min(H-1,y1+m);
  const c = document.createElement('canvas'); c.width=x1-x0+1; c.height=y1-y0+1;
  c.getContext('2d').drawImage(cv, x0,y0,c.width,c.height, 0,0,c.width,c.height);
  return {src:c.toDataURL('image/png'), aspect:c.width/c.height};
}
async function typedSig(text, color){
  try{ await document.fonts.load('120px "Dancing Script"', text); }catch(_){}
  const c = document.createElement('canvas'); const x = c.getContext('2d');
  x.font = '140px "Dancing Script"'; const w = Math.ceil(x.measureText(text).width);
  c.width = w + 60; c.height = 210;
  x.font = '140px "Dancing Script"'; x.fillStyle = color; x.textBaseline = 'alphabetic';
  x.fillText(text, 30, 150);
  return cropCanvas(c) || {src:c.toDataURL('image/png'), aspect:c.width/c.height};
}

/* ---------- complete / export ---------- */
$('#edDone').onclick = async ()=>{
  select(null);
  if (!D.items.length){
    return confirmBox('Firma incompleta', 'Non hai ancora inserito nulla. Tocca un punto qualsiasi del documento per firmare o aggiungere testo.', 'Ho capito').then(()=>{});
  }
  const ok = await confirmBox('Completare il documento?', 'Concludendo acconsenti all\'uso di una firma elettronica. Verrà creato un PDF con firme e testi incorporati.', 'Completa');
  if (!ok) return;
  busy(true, 'Creazione del PDF firmato...');
  try{
    const out = await flatten(D);
    const now = Date.now();
    const nS = D.items.filter(i=>i.kind==='sign').length, nI = D.items.filter(i=>i.kind==='initial').length;
    D.events.push({t:now, m:'"'+D.title+'" firmato da '+who()+(nS||nI?' ('+[nS?nS+(nS===1?' firma':' firme'):'', nI?nI+(nI===1?' sigla':' sigle'):''].filter(Boolean).join(', ')+')':'')});
    D.out = out.buffer.slice(out.byteOffset, out.byteOffset+out.byteLength);
    D.status = 'done'; D.updated = now; D.signedAt = now;
    try{ const pj = await loadPdfjs(new Uint8Array(D.out)); D.thumbOut = await renderThumb(pj); pj.destroy(); }catch(_){}
    await DB.put(D);
    if (PJS){ PJS.destroy(); PJS=null; }
    busy(false);
    showDone(D);
  }catch(e){ console.error(e); busy(false); toast('Errore nella creazione del PDF: '+(e.message||e), 5000); }
};

function safeText(font, s){
  let out = '';
  for (const ch of s.replace(/\t/g,'    ')){ try{ font.encodeText(ch); out += ch; }catch(_){ out += '?'; } }
  return out;
}
const dataBytes = u => Uint8Array.from(atob(u.split(',')[1]), c=>c.charCodeAt(0));
function hexRgb(h){ h=(h||'#111111').replace('#',''); return PDFLib.rgb(parseInt(h.slice(0,2),16)/255, parseInt(h.slice(2,4),16)/255, parseInt(h.slice(4,6),16)/255); }

async function flatten(d, withHistory=false){
  const src = new Uint8Array(d.pdf);
  let out, raster = false;
  try { out = await PDFLib.PDFDocument.load(src, {updateMetadata:false}); if (out.isEncrypted) raster = true; }
  catch(e){ raster = true; }
  const pj = await loadPdfjs(src, d.pw||undefined);
  if (raster){
    // encrypted or unreadable for pdf-lib: rebuild pages as images
    out = await PDFLib.PDFDocument.create();
    for (let i=1;i<=pj.numPages;i++){
      const pg = await pj.getPage(i); const vp1 = pg.getViewport({scale:1});
      const sc = Math.min(2.8, Math.sqrt(9e6/(vp1.width*vp1.height)));
      const vp = pg.getViewport({scale:sc});
      const c = document.createElement('canvas'); c.width=Math.floor(vp.width); c.height=Math.floor(vp.height);
      const x = c.getContext('2d'); x.fillStyle='#fff'; x.fillRect(0,0,c.width,c.height);
      await pg.render({canvasContext:x, viewport:vp}).promise;
      const jpg = await out.embedJpg(await (await canvasToBlob(c,'image/jpeg',.9)).arrayBuffer());
      const p = out.addPage([vp1.width, vp1.height]); p.drawImage(jpg,{x:0,y:0,width:vp1.width,height:vp1.height});
    }
  }
  const font = await out.embedFont(PDFLib.StandardFonts.Helvetica);
  const pages = out.getPages();
  const imgCache = new Map();
  for (let i=0;i<pages.length;i++){
    const items = d.items.filter(it=>it.page===i); if (!items.length) continue;
    const page = pages[i];
    let P;
    if (raster){ const {width:W, height:H} = page.getSize(); P = (fx,fy)=>[fx*W, H-fy*H]; }
    else { const vp = (await pj.getPage(i+1)).getViewport({scale:1}); P = (fx,fy)=>vp.convertToPdfPoint(fx*vp.width, fy*vp.height); }
    const Wd = d.pages[i].w, Hd = d.pages[i].h;
    for (const it of items){
      if (it.type==='img'){
        let img = imgCache.get(it.src);
        if (!img){ img = await out.embedPng(dataBytes(it.src)); imgCache.set(it.src, img); }
        const BL = P(it.x, it.y+it.h), BR = P(it.x+it.w, it.y+it.h), TL = P(it.x, it.y);
        const ang = Math.atan2(BR[1]-BL[1], BR[0]-BL[0]) * 180/Math.PI;
        page.drawImage(img, {x:BL[0], y:BL[1], width:Math.hypot(BR[0]-BL[0],BR[1]-BL[1]), height:Math.hypot(TL[0]-BL[0],TL[1]-BL[1]), rotate:PDFLib.degrees(ang)});
      } else {
        const sizeD = it.fs * Wd; // in display units (== pdf points at scale 1)
        const lines = String(it.text).split('\n');
        lines.forEach((ln,k)=>{
          const by = it.y*Hd + k*1.2*sizeD + 0.947*sizeD;
          const A = P(it.x, by/Hd), B = P(it.x+0.1, by/Hd);
          const ang = Math.atan2(B[1]-A[1], B[0]-A[0]) * 180/Math.PI;
          page.drawText(safeText(font, ln), {x:A[0], y:A[1], size:sizeD, font, color:hexRgb(it.color||'#111111'), rotate:PDFLib.degrees(ang)});
        });
      }
    }
  }
  pj.destroy();
  if (withHistory) await addHistoryPage(out, font, d);
  out.setProducer('Scanfirma'); out.setModificationDate(new Date());
  return await out.save();
}
async function sha256(buf){
  try{ const h = await crypto.subtle.digest('SHA-256', buf); return [...new Uint8Array(h)].map(b=>b.toString(16).padStart(2,'0')).join(''); }catch(_){ return null; }
}
async function addHistoryPage(out, font, d){
  const bold = await out.embedFont(PDFLib.StandardFonts.HelveticaBold);
  const W=595.28, H=841.89, M=56;
  let p = out.addPage([W,H]), y = H-M;
  const line = (t, f=font, s=10.5, col=PDFLib.rgb(.15,.17,.22), gap=6) => {
    const words = safeText(f, t).split(' '); let cur='';
    const flush = () => { if (y < M){ p = out.addPage([W,H]); y = H-M; } p.drawText(cur, {x:M, y, size:s, font:f, color:col}); y -= s+gap; cur=''; };
    for (const w of words){ const tryS = cur ? cur+' '+w : w; if (f.widthOfTextAtSize(tryS, s) > W-2*M && cur){ flush(); cur=w; } else cur=tryS; }
    if (cur) flush();
  };
  line('Cronologia del documento', bold, 18, PDFLib.rgb(.14,.22,.36), 14);
  line('Documento: '+d.title, bold, 11.5);
  line('ID: '+d.id);
  line('Pagine: '+d.pages.length);
  const h = await sha256(d.pdf);
  if (h){ line('Impronta SHA-256 del file originale:'); line(h, font, 8.5); }
  y -= 10;
  for (const ev of d.events){
    const dt = new Date(ev.t);
    line(fmtDate(dt,'long')+', '+fmtTime(dt), bold, 10, PDFLib.rgb(.35,.38,.45), 3);
    line(ev.m, font, 10.5, PDFLib.rgb(.15,.17,.22), 12);
  }
  y -= 8;
  line('Pagina generata localmente da Scanfirma. Le firme sono immagini apposte con il consenso del firmatario; non si tratta di firma digitale qualificata.', font, 8.5, PDFLib.rgb(.45,.48,.55), 4);
}

/* ---------- done screen ---------- */
let DD = null;
function outName(d){ return (d.title.replace(/[\\/:*?"<>|]+/g,' ').trim()||'documento')+' firmato.pdf'; }
function showDone(d){
  DD = d; D = null;
  $('#dnTitle').textContent = d.title;
  $('#dnDate').textContent = 'Completato '+fmtWhen(d.signedAt||d.updated).replace(/^O/,'o').replace(/^I/,'i');
  $('#dnPrev').src = d.thumbOut || d.thumb || '';
  $('#dnShare').classList.toggle('hidden', !(nativeApp() || (navigator.canShare && navigator.share)));
  $('#dnEdit').classList.toggle('hidden', !!d.locked);
  show('done');
}
async function logEv(d, m){ d.events.push({t:Date.now(), m}); await DB.put(d); }
$('#dnDl').onclick = async ()=>{ downloadBlob(new Blob([DD.out],{type:'application/pdf'}), outName(DD)); logEv(DD, 'PDF scaricato da '+who()); };
$('#dnDlH').onclick = async ()=>{
  busy(true,'Preparazione...');
  try{ const b = await flatten(DD, true); busy(false); downloadBlob(new Blob([b],{type:'application/pdf'}), outName(DD).replace(/\.pdf$/,' con cronologia.pdf')); logEv(DD, 'PDF con cronologia scaricato da '+who()); }
  catch(e){ busy(false); toast('Errore: '+(e.message||e)); }
};
$('#dnShare').onclick = async ()=>{
  const f = new File([DD.out], outName(DD), {type:'application/pdf'});
  if (nativeApp()){
    try{ await nativeSend(f, f.name, 'share'); logEv(DD, 'PDF condiviso da '+who()); }catch(e){ toast('Condivisione non riuscita'); }
    return;
  }
  if (navigator.canShare && navigator.canShare({files:[f]})){
    try{ await navigator.share({files:[f], title:DD.title}); logEv(DD, 'PDF condiviso da '+who()); }catch(e){ if (e.name!=='AbortError') toast('Condivisione non riuscita'); }
  } else { toast('Condivisione non disponibile qui: uso il download'); $('#dnDl').click(); }
};
$('#dnHist').onclick = ()=>showHistory(DD);
$('#dnEdit').onclick = async ()=>{
  DD.status='draft'; DD.out=null; DD.thumbOut=null; DD.updated=Date.now();
  DD.events.push({t:Date.now(), m:'Riaperto per modifiche da '+who()});
  await DB.put(DD); const id = DD.id; DD=null; openDoc(id);
};
$('#dnBack').onclick = ()=>{ DD=null; show('home'); bus.setTab('sign'); refreshHome(); };
function showHistory(d){
  sheet(`<h2>Cronologia del documento</h2><div class="hist">${d.events.slice().reverse().map(ev=>{const t=new Date(ev.t); return `<div>${esc(ev.m)}<small>${fmtDate(t,'long')}, ${fmtTime(t)}</small></div>`;}).join('')}</div>
    <div class="acts"><button class="btn" onclick="this.closest('.ov').remove()">Chiudi</button></div>`);
}

/* ---------- aggiornamenti (solo app Android) ---------- */
function diagSheet() {
  const ua = navigator.userAgent, ch = (ua.match(/Chrome\/([\d.]+)/) || [])[1] || '?';
  const row = (k, v) => `<tr><td>${esc(k)}</td><td style="text-align:right"><b>${esc(String(v))}</b></td></tr>`;
  const base = [
    ['Ambiente', nativeApp() ? 'App Android (WebView)' : desktopApp() ? 'Desktop' : 'Browser'],
    ['Versione Chromium/WebView', ch], ['Versione app', versionLabel()],
    ['Core CPU', navigator.hardwareConcurrency || '?'], ['Memoria (GB, stima)', navigator.deviceMemory || '?'],
    ['Motore OpenCV pronto dopo (ms)', diag.cvReady || '…'], ['Riscaldamento OpenCV (ms)', diag.warm || 'in corso/non fatto'],
  ];
  if (diag.shot) base.push(['Ultimo scatto (ms)', diag.shot]);
  if (diag.scan) base.push(['Ultima scansione', diag.scan.px], ['  decodifica (ms)', diag.scan.decode], ['  JPEG (ms)', diag.scan.jpeg], ['  rilevamento (ms)', diag.scan.detect]);
  const s = sheet(`<h3>Diagnostica prestazioni</h3><table class="small" style="width:100%" id="dgT">${base.map((r) => row(...r)).join('')}</table>
    <div class="acts"><button class="btn pri" data-a="run">Esegui prova di velocità</button><button class="btn" data-a="cp">Copia</button></div><p class="small" id="dgN">Confronta i numeri su app e PWA: valori più bassi sono meglio.</p>`);
  let lines = base.map((r) => r.join(': '));
  s.el.onclick = async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'run') {
      const n = s.el.querySelector('#dgN'); n.textContent = 'Prova in corso…';
      try {
        const R = await bus.runBench();
        const t = s.el.querySelector('#dgT'); t.insertAdjacentHTML('beforeend', Object.entries(R).map(([k, v]) => row('Prova: ' + k + (k.startsWith('CPU') ? '' : ' (ms)'), v)).join(''));
        lines = lines.concat(Object.entries(R).map(([k, v]) => 'Prova ' + k + ': ' + v)); n.textContent = 'Fatto.';
      } catch (err) { n.textContent = 'Errore: ' + err.message; }
    } else if (a === 'cp') {
      try { await navigator.clipboard.writeText(lines.join('\n')); toast('Copiato'); } catch (_) { toast('Copia non riuscita'); }
    }
  };
}

async function updateFlow(manual){
  try{
    if (manual) busy(true,'Controllo aggiornamenti...');
    const u = await checkUpdate();
    if (manual) busy(false);
    if (u.newer){
      if (!manual){ toast('Nuova versione '+u.latest+' disponibile: Impostazioni > Controlla aggiornamenti', 6000); return; }
      if (await confirmBox('Versione '+esc(u.latest)+' disponibile','Hai la '+esc(u.current)+'. Si aprirà la pagina per scaricare l\'APK: i tuoi dati restano se l\'APK è firmato con la stessa chiave.','Scarica')) openExternal(u.url);
    } else if (manual) toast('Hai già l\'ultima versione ('+u.current+')');
  }catch(e){ if (manual){ busy(false); toast('Impossibile controllare gli aggiornamenti (repository privato o rete assente)', 4500); } }
}
function autoUpdateCheck(){
  if (!nativeApp()) return;
  try{ const last = +localStorage.getItem('sf-upd')||0; if (Date.now()-last < 864e5) return; localStorage.setItem('sf-upd', String(Date.now())); }catch(_){}
  setTimeout(()=>updateFlow(false), 4000);
}

/* ---------- settings ---------- */
function settingsSheet(){
  const s = sheet(`<h2>Impostazioni</h2>
    <div class="small">Nome e cognome</div><input class="fld" id="sName" value="${esc(S.name)}" placeholder="Usato per firme scritte, campo Nome e cronologia">
    <div class="small">Sigla</div><input class="fld" id="sIni" value="${esc(S.initials)}" placeholder="${esc(initialsOf(S.name)||'Es. AB')}">
    <div class="small">Formato della data</div>
    <select class="fld" id="sFmt"><option value="short">${fmtDate(new Date(),'short')}</option><option value="long">${fmtDate(new Date(),'long')}</option><option value="iso">${fmtDate(new Date(),'iso')}</option></select>
    <label class="ck"><input type="checkbox" id="sStamp" ${S.stamp?'checked':''}> Aggiungi data e ora sotto ogni firma</label>
    <div class="list"><button data-a="snips">${ICON.note}Testi salvati (${(S.snippets||[]).length})</button>
    <button data-a="sigimg">${ICON.img}Aggiungi firma da immagine (PNG)</button>
    <button data-a="qual">${ICON.dl}Qualità scansioni: ${qualPref()==='high'?'alta (più lenta)':'standard (veloce)'}</button>
    <button data-a="cam">${ICON.cam}Fotocamera: ${camEnabled()?'attiva':'disattivata'} (tocca per ${camEnabled()?'disattivarla':'attivarla'})</button>
    ${nativeApp()?`<button data-a="upd">${ICON.dl}Controlla aggiornamenti</button>`:''}
    <button data-a="diag">${ICON.dl}Diagnostica prestazioni</button>
    <button data-a="bkexp">${ICON.dl}Esporta backup (firme e testi)</button>
    <button data-a="bkimp">${ICON.file}Importa backup</button>
    <button data-a="clrsig">${ICON.trash}Elimina firme e sigle salvate (${(SIGS.sign||[]).length+(SIGS.initial||[]).length})</button></div>
    <p class="small">L'app funziona offline: documenti e firme restano solo su questo dispositivo, nel browser. Se cancelli i dati del browser li perdi, quindi scarica i PDF che ti servono.</p>
    <div class="acts"><button class="btn pri" data-a="ok">Salva</button></div>
    <p class="small" style="text-align:center;margin:14px 0 0">Scanfirma &middot; ${esc(versionLabel())}</p>
    ${window.ScanfirmaDesktop&&window.ScanfirmaDesktop.dataDir?`<p class="small" style="text-align:center;margin:4px 0 0;word-break:break-all">Dati salvati in: ${esc(window.ScanfirmaDesktop.dataDir)}</p>`:''}`);
  s.el.querySelector('#sFmt').value = S.dateFmt;
  s.el.onclick = async e=>{
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    if (a==='snips'){ snippetsSheet(null); return; }
    if (a==='qual'){ setQualPref(qualPref()==='high'?'std':'high'); toast('Vale per le nuove scansioni'); s.el.parentNode.remove(); settingsSheet(); return; }
    if (a==='cam'){ setCamPref(camEnabled()?'off':'on'); s.el.parentNode.remove(); settingsSheet(); return; }
    if (a==='upd'){ await updateFlow(true); return; }
    if (a==='diag'){ diagSheet(); return; }
    if (a==='bkexp'){ await exportBackup(); return; }
    if (a==='bkimp'){ if (await importBackup()){ s.el.parentNode.remove(); settingsSheet(); } return; }
    if (a==='sigimg'){ await addSigFromImage(); const b = s.el.querySelector('[data-a=clrsig]'); if (b) b.lastChild.textContent = 'Elimina firme e sigle salvate ('+((SIGS.sign||[]).length+(SIGS.initial||[]).length)+')'; return; }
    if (a==='clrsig'){ if (await confirmBox('Eliminare le firme salvate?','Le firme già inserite nei documenti restano.','Elimina',true)){ SIGS={sign:[],initial:[]}; saveSigs(); toast('Firme salvate eliminate'); } return; }
    S.name = s.el.querySelector('#sName').value.trim(); S.initials = s.el.querySelector('#sIni').value.trim();
    S.dateFmt = s.el.querySelector('#sFmt').value; S.stamp = s.el.querySelector('#sStamp').checked;
    await saveS(); s.el.parentNode.remove(); toast('Impostazioni salvate');
  };
}

/* ---------- avvio ---------- */
const refreshHome = () => bus.refreshHome();

export async function initSign(){
  await DB.open();
  try{ S = Object.assign(S, await DB.kget('settings')||{}); SIGS = Object.assign(SIGS, await DB.kget('sigs')||{}); }catch(_){}
  if (!DB.db) toast('Archivio non disponibile: i documenti non verranno conservati alla chiusura', 4500);
  $('#sortSel').value = S.sort||'recent';
  renderSignHome();
  autoUpdateCheck();
  bus.renderSignHome = renderSignHome;
  bus.settings = settingsSheet;
  bus.pickSignFiles = () => $('#fPick').click();
  bus.signPdf = async (bytes, title) => {
    try{
      busy(true, 'Apertura...');
      const d = await addPdf(bytes, title);
      busy(false);
      bus.setTab('sign'); renderSignHome();
      await openDoc(d.id);
    }catch(err){ console.error(err); busy(false); if (err && err.cancel) return; toast('Impossibile aprire il documento: '+(err.message||err), 4500); }
  };
  window.addEventListener('popstate', ()=>{
    const ovs = document.querySelectorAll('#modals .ov, .padfs');
    if (ovs.length){ const o = ovs[ovs.length-1]; o._close ? o._close() : o.remove(); return; }
    if (isBusy()) return;
    if (nav.view==='editor') closeEditor();
    else if (nav.view==='done'){ DD=null; show('home'); bus.setTab('sign'); refreshHome(); }
  });
}
