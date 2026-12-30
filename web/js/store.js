/* Versione desktop portatile: tutti i dati stanno in un solo file, "Scanfirma.dat", accanto all'exe.
 * Il browser lavora in un profilo temporaneo: all'avvio i dati si caricano dal file; dopo una modifica
 * il file viene riscritto per intero appena si smette di usare il programma. Su Android e PWA questo modulo non fa nulla.
 *
 * Formato: "SFDAT1\n" + lunghezza JSON (uint32 LE) + JSON + blocchi binari, uno di seguito all'altro. */
const MAGIC = 'SFDAT1\n';
const CHUNK = 4 * 1024 * 1024;
const api = () => window.ScanfirmaDesktop && window.ScanfirmaDesktop.store;

const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (t) => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = t.onabort = () => rej(t.error); });

/* ---------- valori <-> JSON (i binari vanno in coda al file) ---------- */
function encode(v, bins) {
  if (v === null || typeof v !== 'object') return v;
  if (v instanceof Blob) return { $bin: bins.push(v) - 1, t: 'blob', m: v.type };
  if (v instanceof ArrayBuffer) return { $bin: bins.push(new Blob([v])) - 1, t: 'ab' };
  if (ArrayBuffer.isView(v)) return { $bin: bins.push(new Blob([v])) - 1, t: 'u8' };
  if (v instanceof Date) return { $date: v.getTime() };
  if (Array.isArray(v)) return v.map((x) => encode(x, bins));
  const o = {};
  for (const [k, x] of Object.entries(v)) o[k] = encode(x, bins);
  return o;
}
async function decode(v, bin) {
  if (v === null || typeof v !== 'object') return v;
  if (typeof v.$bin === 'number') {
    const bytes = await bin(v.$bin);
    if (v.t === 'blob') return new Blob([bytes], { type: v.m });
    return v.t === 'ab' ? bytes.buffer : bytes;
  }
  if (typeof v.$date === 'number') return new Date(v.$date);
  if (Array.isArray(v)) { const a = []; for (const x of v) a.push(await decode(x, bin)); return a; }
  const o = {};
  for (const [k, x] of Object.entries(v)) o[k] = await decode(x, bin);
  return o;
}

/* ---------- fotografia di IndexedDB e localStorage ---------- */
async function snapshot() {
  const bins = [], dbs = [];
  for (const info of await indexedDB.databases()) {
    const db = await req(indexedDB.open(info.name));
    const stores = [];
    for (const name of [...db.objectStoreNames]) {
      const os = db.transaction(name, 'readonly').objectStore(name);
      const [keys, values] = await Promise.all([req(os.getAllKeys()), req(os.getAll())]);
      stores.push({ name, keyPath: os.keyPath, records: values.map((v, i) => ({ k: os.keyPath ? undefined : keys[i], v: encode(v, bins) })) });
    }
    dbs.push({ name: db.name, version: db.version, stores });
    db.close();
  }
  const ls = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); ls[k] = localStorage.getItem(k); }
  const json = new TextEncoder().encode(JSON.stringify({ saved: Date.now(), ls, dbs, bins: bins.map((b) => b.size) }));
  const head = new Uint8Array(MAGIC.length + 4);
  head.set(new TextEncoder().encode(MAGIC));
  new DataView(head.buffer).setUint32(MAGIC.length, json.length, true);
  return new Blob([head, json, ...bins]);
}

async function save() {
  const blob = await snapshot();
  await api().begin();
  for (let o = 0; o < blob.size; o += CHUNK) await api().chunk(new Uint8Array(await blob.slice(o, o + CHUNK).arrayBuffer()));
  await api().commit(blob.size);
}

/* ---------- caricamento ---------- */
async function load() {
  const read = async (o, n) => {
    const out = new Uint8Array(n);
    for (let done_ = 0; done_ < n;) {
      const part = await api().read(o + done_, Math.min(CHUNK, n - done_));
      if (!part.length) throw new Error('file incompleto');
      out.set(part, done_); done_ += part.length;
    }
    return out;
  };
  const head = await read(0, MAGIC.length + 4);
  if (new TextDecoder().decode(head.subarray(0, MAGIC.length)) !== MAGIC) throw new Error('il file non è un archivio Scanfirma');
  const len = new DataView(head.buffer).getUint32(MAGIC.length, true);
  const data = JSON.parse(new TextDecoder().decode(await read(head.length, len)));
  const offs = []; let off = head.length + len;
  for (const n of data.bins) { offs.push(off); off += n; }
  const bin = (i) => read(offs[i], data.bins[i]);
  for (const d of data.dbs) {
    const open = indexedDB.open(d.name, d.version);
    open.onupgradeneeded = () => {
      for (const s of d.stores) if (!open.result.objectStoreNames.contains(s.name)) open.result.createObjectStore(s.name, s.keyPath ? { keyPath: s.keyPath } : undefined);
    };
    const db = await req(open);
    for (const s of d.stores) {
      // prima si decodifica tutto: una transazione IndexedDB si chiude se si attende altro
      const records = [];
      for (const r of s.records) records.push({ k: r.k, v: await decode(r.v, bin) });
      const t = db.transaction(s.name, 'readwrite'), os = t.objectStore(s.name);
      os.clear();
      for (const r of records) s.keyPath ? os.put(r.v) : os.put(r.v, r.k);
      await done(t);
    }
    db.close();
  }
  localStorage.clear();
  for (const [k, v] of Object.entries(data.ls)) localStorage.setItem(k, v);
}

/* ---------- salvataggio automatico ---------- */
let dirty = false, timer = null, since = 0, running = null, sealed = false, onError = () => {};
// si salva quando l'utente e' fermo da IDLE ms, o passa ad un'altra finestra; comunque entro MAX ms
const IDLE = 4000, MAX = 60000;
let lastInput = 0, held = false;
function schedule(delay) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const now = Date.now(), quiet = now - lastInput;
    if (now - since < MAX && (held || quiet < IDLE)) return schedule(Math.max(500, IDLE - quiet));
    flush().catch(() => {});
  }, Math.max(0, Math.min(delay, since + MAX - Date.now())));
}
function changed() {
  if (sealed) return;
  dirty = true;
  if (!since) since = Date.now();
  schedule(IDLE);
}
function watchUser() {
  const on = (type, fn) => window.addEventListener(type, fn, { capture: true, passive: true });
  const active = () => { lastInput = Date.now(); };
  ['keydown', 'wheel', 'input'].forEach((t) => on(t, active));
  on('pointerdown', () => { held = true; active(); });
  on('pointermove', (e) => { held = e.buttons > 0; active(); });
  ['pointerup', 'pointercancel'].forEach((t) => on(t, () => { held = false; active(); }));
  // finestra ridotta a icona o in secondo piano: momento buono per scrivere
  const away = () => { held = false; if (dirty) setTimeout(() => flush().catch(() => {}), 500); };
  window.addEventListener('blur', away);
  document.addEventListener('visibilitychange', () => { if (document.hidden) away(); });
}
async function flush() {
  clearTimeout(timer);
  while (running) await running.catch(() => {});
  if (!dirty || sealed) return;
  dirty = false; since = 0;
  running = save();
  try { await running; } catch (e) { dirty = true; since = Date.now(); schedule(30000); onError(e); throw e; } finally { running = null; }
}

function watch() {
  const hook = (proto, name) => {
    const orig = proto[name];
    proto[name] = function (...args) { const r = orig.apply(this, args); changed(); return r; };
  };
  ['put', 'add', 'delete', 'clear'].forEach((n) => hook(IDBObjectStore.prototype, n));
  ['setItem', 'removeItem', 'clear'].forEach((n) => hook(Storage.prototype, n));
}

/** Da chiamare prima di leggere qualsiasi dato. Restituisce false se l'app non deve proseguire. */
export async function openStore(report) {
  if (!api()) return true;
  onError = (e) => { console.error(e); report('Salvataggio di Scanfirma.dat non riuscito: ' + (e.message || e)); };
  try {
    const mode = await api().mode();             // 'restore' | 'migrate' | 'new' | 'live' (pagina ricaricata)
    if (mode === 'restore') await load();
    watch();
    watchUser();
    await api().ready();
    api().onFlush(async () => {
      try {
        await new Promise((r) => setTimeout(r, 700));   // lascia scrivere i salvataggi ritardati dell'app
        await flush(); await flush();
        sealed = true; clearTimeout(timer);   // il profilo sta per essere svuotato: niente altri salvataggi
        api().flushed(true, '');
      } catch (e) { api().flushed(false, String(e.message || e)); }
    });
    if (mode === 'migrate') { changed(); flush().catch(() => {}); }   // l'importazione si salva subito
    return true;
  } catch (e) {
    console.error(e);
    api().failed(String(e.message || e));
    return false;
  }
}
