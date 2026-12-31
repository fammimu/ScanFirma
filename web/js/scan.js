import { buildPdf } from './pdfmaker.js';
import { cardGestures, confirmBox, canvasToBlob, diag, $, sleep, uid, toast, busy, show, nav, bus, nativeApp, nativeSend, sheet, camEnabled, qualLimits, isBusy } from './util.js';

/* ============================================================
   Utility
   ============================================================ */
const maxSrc = () => qualLimits().src;   // lato massimo dell'immagine originale conservata
const maxOut = () => qualLimits().out;   // lato massimo della pagina raddrizzata (alta: ~A4 a 300 dpi, standard: 200 dpi)
const PREVIEW = 1200;                    // lato dell'anteprima usata durante le modifiche
const PREVIEW_SRC = 1600;                // lato della sorgente ridotta da cui si calcola l'anteprima

const fmtStamp = (t) => new Date(t).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
function defaultName() {
  const d = new Date(); const p = (n) => String(n).padStart(2, '0');
  return `Scansione ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
}

/* ============================================================
   IndexedDB
   ============================================================ */
const db = {
  _db: null,
  open() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('scanfirma-scans', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('docs', { keyPath: 'id' });
      r.onsuccess = () => { this._db = r.result; res(r.result); };
      r.onerror = () => rej(r.error);
    });
  },
  async tx(mode, fn) {
    const d = await this.open();
    return new Promise((res, rej) => {
      const t = d.transaction('docs', mode);
      const req = fn(t.objectStore('docs'));
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
    });
  },
  all() { return this.tx('readonly', (s) => s.getAll()); },
  put(doc) { return this.tx('readwrite', (s) => s.put(doc)); },
  del(id) { return this.tx('readwrite', (s) => s.delete(id)); }
};

/* ============================================================
   OpenCV
   ============================================================ */
let cvReady = false;
const cvWaiters = [];
function whenCv() { return cvReady ? Promise.resolve() : new Promise((r) => cvWaiters.push(r)); }
function initCv() {
  const status = $('#cv-status');
  const done = () => {
    if (cvReady) return;
    cvReady = true; diag.cvReady = Math.round(performance.now());
    status.textContent = 'Pronto offline';
    status.className = 'pill ok';
    cvWaiters.splice(0).forEach((r) => r());
    setTimeout(warmCv, 1200);
  };
  const check = () => {
    const c = window.cv;
    if (c && c.Mat) { done(); return true; }
    if (c && !c.__hooked) {
      c.__hooked = true; c.onRuntimeInitialized = done;
      // le build recenti di opencv.js espongono `cv` come Promise
      if (typeof c.then === 'function') c.then((m) => { if (m && m.Mat) window.cv = m; done(); });
    }
    return false;
  };
  if (check()) return;
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (check()) clearInterval(iv);
    else if (Date.now() - t0 > 60000) {
      clearInterval(iv);
      status.textContent = 'Motore non caricato';
      status.className = 'pill err';
    }
  }, 150);
  $('#cv-script').addEventListener('error', () => { status.textContent = 'Errore motore'; status.className = 'pill err'; });
}

/* ============================================================
   Elaborazione immagine
   ============================================================ */

// Ordina 4 punti: alto-sx, alto-dx, basso-dx, basso-sx
function orderPts(p) {
  const s = p.map((q) => q.x + q.y), d = p.map((q) => q.y - q.x);
  const tl = p[s.indexOf(Math.min(...s))], br = p[s.indexOf(Math.max(...s))];
  const tr = p[d.indexOf(Math.min(...d))], bl = p[d.indexOf(Math.max(...d))];
  return [tl, tr, br, bl];
}
function polyArea(p) {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const j = (i + 1) % p.length; a += p[i].x * p[j].y - p[j].x * p[i].y; }
  return Math.abs(a) / 2;
}
function isConvexQuad(p) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = p[i], b = p[(i + 1) % 4], c = p[(i + 2) % 4];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-9) return false;
    if (!sign) sign = Math.sign(z); else if (Math.sign(z) !== sign) return false;
  }
  return true;
}
const defaultCorners = () => [{ x: .04, y: .04 }, { x: .96, y: .04 }, { x: .96, y: .96 }, { x: .04, y: .96 }];
const fullCorners = () => [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

/**
 * Rileva il contorno del documento. Restituisce 4 angoli normalizzati (0..1) oppure null.
 * Combina più strategie (bordi Canny, soglia Otsu, canale di saturazione) e sceglie il quadrilatero convesso più grande.
 */
export function detectQuad(source, maxSide = 520, quick = false) {
  const cv = window.cv;
  const W = source.width || source.videoWidth, H = source.height || source.videoHeight;
  const scale = Math.min(1, maxSide / Math.max(W, H));
  const w = Math.round(W * scale), h = Math.round(H * scale);
  const small = detectQuad._c || (detectQuad._c = document.createElement('canvas'));
  small.width = w; small.height = h;
  const sctx = small.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(source, 0, 0, w, h);

  const mats = [];
  const M = (m) => { mats.push(m); return m; };
  const src = M(cv.imread(small));
  const gray0 = M(new cv.Mat()); cv.cvtColor(src, gray0, cv.COLOR_RGBA2GRAY);
  // normalizza l'esposizione: stira i toni tra il 2% e il 98% (foto scure o sovraesposte)
  const gray = M(new cv.Mat());
  {
    const hist = new Uint32Array(256), d0 = gray0.data; for (let i = 0; i < d0.length; i++) hist[d0[i]]++;
    let acc = 0, lo = 0, hi = 255; const n0 = d0.length;
    for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= n0 * 0.02) { lo = t; break; } }
    acc = 0; for (let t = 255; t >= 0; t--) { acc += hist[t]; if (acc >= n0 * 0.02) { hi = t; break; } }
    let sum0 = 0; for (let t = 0; t < 256; t++) sum0 += t * hist[t];
    detectQuad.lastMean = sum0 / n0;
    if (hi - lo < 40) { lo = Math.max(0, lo - 20); hi = Math.min(255, hi + 20); }
    gray0.convertTo(gray, -1, 255 / Math.max(1, hi - lo), -lo * 255 / Math.max(1, hi - lo));
  }
  const blur = M(new cv.Mat()); cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);
  // chiusura morfologica per cancellare il testo dentro il foglio
  const kernel = M(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9)));
  const closed = M(new cv.Mat()); cv.morphologyEx(blur, closed, cv.MORPH_CLOSE, kernel);

  const imgArea = w * h;
  const cands = [];
  const G = blur.data;
  // canale di saturazione: un foglio e' poco saturo
  const rgb = M(new cv.Mat()); cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
  const hsv = M(new cv.Mat()); cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);
  const ch = M(new cv.MatVector()); cv.split(hsv, ch);
  const sat = ch.get(1); mats.push(sat);
  cv.GaussianBlur(sat, sat, new cv.Size(7, 7), 0);
  const SAT = sat.data;
  // media di `arr` lungo il perimetro del quadrilatero scalato di f dal centro (f<1 dentro, f>1 fuori);
  // con `drop` si scarta il lato peggiore ('hi': il piu' scuro, 'lo': il piu' saturo), per tollerare una fascia scura sul bordo (intestazione, dito)
  const sampleRing = (o, f, arr, drop) => {
    const cx = (o[0].x + o[1].x + o[2].x + o[3].x) / 4, cy = (o[0].y + o[1].y + o[2].y + o[3].y) / 4;
    const q = o.map((p) => ({ x: cx + (p.x - cx) * f, y: cy + (p.y - cy) * f }));
    const side = [];
    for (let i = 0; i < 4; i++) {
      let t = 0, n = 0;
      for (let k = 1; k <= 6; k++) {
        const u = k / 7, A = q[i], B = q[(i + 1) % 4];
        const x = Math.round(A.x + (B.x - A.x) * u), y = Math.round(A.y + (B.y - A.y) * u);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        t += arr[y * w + x]; n++;
      }
      if (n >= 2) side.push(t / n);
    }
    if (side.length < 3) return null;
    side.sort((a, b) => a - b);
    const use = drop === 'hi' ? side.slice(1) : drop === 'lo' ? side.slice(0, -1) : side;
    return use.reduce((a, b) => a + b, 0) / use.length;
  };
  const paperLike = (o) => {
    // si guarda cio' che c'e' subito dentro e subito fuori dal bordo (cosi' un foglio sopra un libro non si confonde col libro)
    const inG = sampleRing(o, 0.93, G, 'hi'), inS = sampleRing(o, 0.93, SAT, 'lo');
    const o1 = sampleRing(o, 1.07, G), o2 = sampleRing(o, 1.14, G);
    const outG = o1 !== null && o2 !== null ? (o1 + o2) / 2 : (o1 ?? o2);
    if (inG === null) return 0.5;
    let m = Math.max(0.25, 1 - 1.2 * (inS / 255));                // colorato: meno probabile che sia carta
    if (outG !== null) m *= Math.max(0.35, Math.min(1.5, 1 + (inG - outG) / 120));   // piu' chiaro dello sfondo: meglio
    m *= 0.6 + 0.4 * Math.min(1, inG / 150);                      // carta scura improbabile
    return m;
  };
  // Quanto bene un quadrilatero segue un vero bordo nell'immagine: ogni lato deve avere un salto di luminosita'
  const edgeSupport = (o) => {
    let worst = 1, mean = 0;
    for (let i = 0; i < 4; i++) {
      const p0 = o[i], p1 = o[(i + 1) % 4], dx = p1.x - p0.x, dy = p1.y - p0.y, len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len * 4, ny = dx / len * 4;
      let ok = 0, sum = 0, n = 0;
      for (let t = 0.08; t <= 0.92; t += 0.06) {
        const x = p0.x + dx * t, y = p0.y + dy * t;
        const x1 = Math.round(x + nx), y1 = Math.round(y + ny), x2 = Math.round(x - nx), y2 = Math.round(y - ny);
        if (x1 < 0 || y1 < 0 || x2 < 0 || y2 < 0 || x1 >= w || x2 >= w || y1 >= h || y2 >= h) { n++; ok += 0.5; continue; }  // lato sul bordo del frame
        const d = Math.abs(G[y1 * w + x1] - G[y2 * w + x2]); sum += d; if (d > 7) ok++; n++;
      }
      const sup = n ? ok / n : 0; worst = Math.min(worst, sup); mean += sup / 4;
    }
    return 0.7 * worst + 0.3 * mean;
  };
  // 1 se i lati opposti sono simili e gli angoli vicini a 90 gradi (con tolleranza per la prospettiva)
  const rectness = (o) => {
    const L = (i) => Math.hypot(o[(i + 1) % 4].x - o[i].x, o[(i + 1) % 4].y - o[i].y);
    const r1 = Math.min(L(0), L(2)) / Math.max(L(0), L(2)), r2 = Math.min(L(1), L(3)) / Math.max(L(1), L(3));
    let dev = 0;
    for (let i = 0; i < 4; i++) {
      const a = o[(i + 3) % 4], c = o[i], d = o[(i + 1) % 4];
      const v1x = a.x - c.x, v1y = a.y - c.y, v2x = d.x - c.x, v2y = d.y - c.y;
      const ang = Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / ((Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y)) || 1)))) * 180 / Math.PI;
      dev = Math.max(dev, Math.abs(ang - 90));
    }
    return Math.max(0.05, Math.min(r1, r2)) * Math.max(0.1, 1 - dev / 60);
  };
  const consider = (bin) => {
    const contours = new cv.MatVector(), hier = new cv.Mat();
    cv.findContours(bin, contours, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < contours.size(); i++) {
      const cnt = contours.get(i);
      const hull = new cv.Mat();
      cv.convexHull(cnt, hull, false, true);
      const area = cv.contourArea(hull);
      if (area > imgArea * 0.10) {
        const peri = cv.arcLength(hull, true);
        let pts = null;
        for (const eps of [0.015, 0.025, 0.04, 0.06]) {
          const ap = new cv.Mat();
          cv.approxPolyDP(hull, ap, eps * peri, true);
          if (ap.rows === 4) { pts = []; for (let k = 0; k < 4; k++) pts.push({ x: ap.data32S[k * 2], y: ap.data32S[k * 2 + 1] }); ap.delete(); break; }
          ap.delete();
        }
        if (!pts) {                       // contorno irregolare (dito, ombra): rettangolo minimo se il contorno gli assomiglia
          const rr = cv.minAreaRect(hull), rp = cv.RotatedRect.points(rr);
          const ra = rr.size.width * rr.size.height;
          if (ra > 0 && area / ra > 0.85) pts = rp.map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) }));
        }
        if (pts) {
          const o = orderPts(pts), a = polyArea(o);
          const onFrame = o.filter((q) => (q.x < 3 || q.x > w - 4) && (q.y < 3 || q.y > h - 4)).length;   // angoli sugli angoli del frame: e' il frame stesso
          if (isConvexQuad(o) && a > imgArea * 0.10 && a < imgArea * 0.99 && onFrame < 3) {
            const sup = edgeSupport(o), rc = rectness(o);
            const score = Math.pow(a / imgArea, 0.35) * sup * rc * paperLike(o);
            if (sup > 0.45 && !cands.some((c) => c.pts.every((q, i) => Math.hypot(q.x - o[i].x, q.y - o[i].y) < 4))) cands.push({ pts: o, area: a, score });
          }
        }
      }
      hull.delete(); cnt.delete();
    }
    contours.delete(); hier.delete();
  };

  const dk = M(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
  const lv = M(new cv.Mat());
  // Cerca i contorni su una versione dell'immagine: bordi Canny (normali e sensibili), Otsu e soglie a piu' livelli
  const runView = (gv) => {
    const b0 = M(new cv.Mat()); cv.GaussianBlur(gv, b0, new cv.Size(5, 5), 0);
    const cl = M(new cv.Mat()); cv.morphologyEx(b0, cl, cv.MORPH_CLOSE, kernel);
    const e1 = M(new cv.Mat()); cv.Canny(cl, e1, 30, 110); cv.dilate(e1, e1, dk, new cv.Point(-1, -1), 2); consider(e1);
    const sf = M(new cv.Mat()); cv.GaussianBlur(cl, sf, new cv.Size(7, 7), 0);
    const e2 = M(new cv.Mat()); cv.Canny(sf, e2, 6, 20); cv.dilate(e2, e2, dk, new cv.Point(-1, -1), 2); consider(e2);
    const ot = M(new cv.Mat()); cv.threshold(cl, ot, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU); consider(ot);
    const hist = new Uint32Array(256), dd = cl.data; for (let i = 0; i < dd.length; i += 3) hist[dd[i]]++;
    const tot = Math.ceil(dd.length / 3), levels = [];
    let acc = 0, next = 0; const qs = [0.2, 0.35, 0.5, 0.65, 0.8, 0.92];
    for (let t = 0; t < 256 && next < qs.length; t++) { acc += hist[t]; while (next < qs.length && acc >= tot * qs[next]) { if (!levels.includes(t)) levels.push(t); next++; } }
    for (const t of levels) { cv.threshold(cl, lv, t, 255, cv.THRESH_BINARY); cv.morphologyEx(lv, lv, cv.MORPH_OPEN, dk); consider(lv); }
  };
  runView(gray);
  const goodEnough = () => cands.some((c) => c.score > 0.7);
  // luce difficile: contrasto locale (CLAHE) e rimozione del gradiente di illuminazione
  if (!(quick && goodEnough())) try {
    const eq = M(new cv.Mat()); const clahe = new cv.CLAHE(3.0, new cv.Size(8, 8)); clahe.apply(gray, eq); clahe.delete();
    runView(eq);
    const small2 = M(new cv.Mat()), bg = M(new cv.Mat()), flat = M(new cv.Mat());
    cv.resize(gray, small2, new cv.Size(Math.max(8, w >> 3), Math.max(8, h >> 3)), 0, 0, cv.INTER_AREA);
    cv.GaussianBlur(small2, small2, new cv.Size(0, 0), 3);
    cv.resize(small2, bg, new cv.Size(w, h), 0, 0, cv.INTER_LINEAR);
    cv.divide(gray, bg, flat, 140, cv.CV_8U);
    runView(flat);
  } catch (e) { /* build di OpenCV senza CLAHE: si prosegue con la sola vista base */ }
  // 3) canale di saturazione (foglio bianco su superfici colorate)
  const st = M(new cv.Mat());
  cv.threshold(sat, st, 0, 255, cv.THRESH_BINARY_INV + cv.THRESH_OTSU);
  cv.morphologyEx(st, st, cv.MORPH_OPEN, kernel);
  consider(st);
  mats.forEach((m) => m.delete());
  const best = cands.sort((x, y) => y.score - x.score)[0];
  if (!best) return null;
  // leggero rientro verso il centro per eliminare il bordo dello sfondo
  const cx = best.pts.reduce((t, p) => t + p.x, 0) / 4, cy = best.pts.reduce((t, p) => t + p.y, 0) / 4;
  return best.pts.map((p) => ({
    x: Math.min(1, Math.max(0, (p.x + (cx - p.x) * 0.012) / w)),
    y: Math.min(1, Math.max(0, (p.y + (cy - p.y) * 0.012) / h))
  }));
}


/**
 * Stima l'inclinazione del testo in gradi (positivo = ruotare in senso orario per raddrizzare).
 * Profilo di proiezione: l'angolo che rende piu' nette le righe di testo. Restituisce 0 se non e' affidabile.
 */
function estimateSkew(canvas, range = 12) {
  const sc = Math.min(1, 560 / Math.max(canvas.width, canvas.height));
  const w = Math.max(8, Math.round(canvas.width * sc)), h = Math.max(8, Math.round(canvas.height * sc));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(canvas, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  const g = new Uint8Array(w * h), hist = new Uint32Array(256);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) { const v = (d[i] * 77 + d[i + 1] * 151 + d[i + 2] * 28) >> 8; g[j] = v; hist[v]++; }
  // soglia di Otsu
  let tot = g.length, sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let wB = 0, sB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = tot - wB; if (!wF) break; sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF); if (v > best) { best = v; thr = t; } }
  // ignora un bordo del 4% (ombre, resti dello sfondo)
  const mx = Math.round(w * .04), my = Math.round(h * .04), pts = [];
  for (let yy = my; yy < h - my; yy++) for (let xx = mx; xx < w - mx; xx++) if (g[yy * w + xx] < thr) pts.push(xx - w / 2, yy - h / 2);
  const n = pts.length / 2;
  if (n < 200 || n > w * h * 0.45) return 0;         // quasi vuota o quasi tutta scura: non affidabile
  const diag = Math.ceil(Math.hypot(w, h)), bins = new Float64Array(diag + 2);
  const score = (deg) => {
    const a = deg * Math.PI / 180, sn = Math.sin(a), cs = Math.cos(a);
    bins.fill(0);
    for (let i = 0; i < pts.length; i += 2) bins[Math.round(pts[i] * sn + pts[i + 1] * cs + diag / 2)]++;
    let t = 0; for (let k = 0; k < bins.length; k++) t += bins[k] * bins[k];
    return t;
  };
  const base = score(0);
  let bestA = 0, bestS = base;
  for (let a = -range; a <= range + 1e-9; a += 0.5) { const v = score(a); if (v > bestS) { bestS = v; bestA = a; } }
  for (let a = bestA - 0.5; a <= bestA + 0.5 + 1e-9; a += 0.1) { const v = score(a); if (v > bestS) { bestS = v; bestA = a; } }
  if (Math.abs(bestA) < 0.3 || bestS < base * 1.03) return 0;
  return Math.round(bestA * 2) / 2;
}

// Carica un Blob in un canvas (rispetta l'orientamento EXIF e limita la dimensione)
async function blobToCanvas(blob, maxSide = maxSrc()) {
  let bmp;
  try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch { bmp = await createImageBitmap(blob); }
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = rcanvas();
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close && bmp.close();
  return c;
}

// Raddrizza la pagina secondo gli angoli (prospettiva) e applica la rotazione
function warpPage(srcCanvas, corners, rotation, skew = 0, limit = maxOut()) {
  const cv = window.cv;
  const W = srcCanvas.width, H = srcCanvas.height;
  const p = corners.map((c) => ({ x: c.x * W, y: c.y * H }));
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  let ow = Math.max(d(p[0], p[1]), d(p[3], p[2]));
  let oh = Math.max(d(p[0], p[3]), d(p[1], p[2]));
  const s = Math.min(1, limit / Math.max(ow, oh));
  ow = Math.max(8, Math.round(ow * s)); oh = Math.max(8, Math.round(oh * s));

  const src = cv.imread(srcCanvas);
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, p.flatMap((q) => [q.x, q.y]));
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, ow, 0, ow, oh, 0, oh]);
  const Mx = cv.getPerspectiveTransform(from, to);
  let out = new cv.Mat();
  cv.warpPerspective(src, out, Mx, new cv.Size(ow, oh), cv.INTER_LINEAR, cv.BORDER_REPLICATE, new cv.Scalar());
  src.delete(); from.delete(); to.delete(); Mx.delete();
  if (skew) {                       // correzione dell'inclinazione: rotazione di `skew` gradi in senso orario
    const R = cv.getRotationMatrix2D(new cv.Point(ow / 2, oh / 2), -skew, 1);
    const tilted = new cv.Mat();
    cv.warpAffine(out, tilted, R, new cv.Size(ow, oh), cv.INTER_LINEAR, cv.BORDER_REPLICATE, new cv.Scalar());
    R.delete(); out.delete(); out = tilted;
  }
  const r = ((rotation % 360) + 360) % 360;
  if (r) {
    const rot = new cv.Mat();
    cv.rotate(out, rot, r === 90 ? cv.ROTATE_90_CLOCKWISE : r === 180 ? cv.ROTATE_180 : cv.ROTATE_90_COUNTERCLOCKWISE);
    out.delete();
    const c = rcanvas(); cv.imshow(c, rot); rot.delete(); return c;
  }
  const c = rcanvas(); cv.imshow(c, out); out.delete(); return c;
}

// Stima lo sfondo (carta + ombre) e lo divide via: pagina bianca uniforme, inchiostro preservato
function flattenBackground(rgb) {
  const cv = window.cv;
  const sm = new cv.Mat();
  const sc = Math.min(1, 600 / Math.max(rgb.cols, rgb.rows));
  cv.resize(rgb, sm, new cv.Size(Math.max(1, Math.round(rgb.cols * sc)), Math.max(1, Math.round(rgb.rows * sc))), 0, 0, cv.INTER_AREA);
  const k = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(9, 9));
  cv.dilate(sm, sm, k);
  cv.medianBlur(sm, sm, 21);
  const bg = new cv.Mat();
  cv.resize(sm, bg, new cv.Size(rgb.cols, rgb.rows), 0, 0, cv.INTER_LINEAR);
  const out = new cv.Mat();
  cv.divide(rgb, bg, out, 255);
  sm.delete(); k.delete(); bg.delete();
  return out;
}

const FILTERS = [
  { id: 'original', label: 'Originale' },
  { id: 'enhance', label: 'Migliorato' },
  { id: 'vivid', label: 'Vivace' },
  { id: 'gray', label: 'Grigi' },
  { id: 'bw', label: 'B/N' },
  { id: 'saver', label: 'Risparmio' }
];

// Applica filtro + luminosità/contrasto. Ritorna un canvas.
function applyFilter(srcCanvas, filter, bright = 0, contrast = 0) {
  const cv = window.cv;
  const rgba = cv.imread(srcCanvas);
  const rgb = new cv.Mat(); cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB); rgba.delete();
  let out;
  switch (filter) {
    case 'enhance': {
      out = flattenBackground(rgb);
      out.convertTo(out, -1, 1.18, -28);
      break;
    }
    case 'vivid': {
      const flat = flattenBackground(rgb);
      flat.convertTo(flat, -1, 1.12, -18);
      const hsv = new cv.Mat(); cv.cvtColor(flat, hsv, cv.COLOR_RGB2HSV);
      const ch = new cv.MatVector(); cv.split(hsv, ch);
      const s = ch.get(1); s.convertTo(s, -1, 1.45, 0); ch.set(1, s);
      cv.merge(ch, hsv);
      out = new cv.Mat(); cv.cvtColor(hsv, out, cv.COLOR_HSV2RGB);
      s.delete(); ch.delete(); hsv.delete(); flat.delete();
      break;
    }
    case 'gray': {
      const flat = flattenBackground(rgb);
      out = new cv.Mat(); cv.cvtColor(flat, out, cv.COLOR_RGB2GRAY);
      out.convertTo(out, -1, 1.15, -22);
      flat.delete();
      break;
    }
    case 'bw':
    case 'saver': {
      const flat = flattenBackground(rgb);
      const g = new cv.Mat(); cv.cvtColor(flat, g, cv.COLOR_RGB2GRAY);
      let block = Math.round(Math.max(g.cols, g.rows) / 45) | 1;
      block = Math.max(15, block);
      out = new cv.Mat();
      cv.adaptiveThreshold(g, out, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, block, filter === 'saver' ? 18 : 11);
      if (filter === 'saver') {
        // testo grigio scuro anziché nero pieno: meno inchiostro in stampa
        out.convertTo(out, -1, 0.55, 115);
      }
      g.delete(); flat.delete();
      break;
    }
    default:
      out = rgb.clone();
  }
  rgb.delete();
  if (bright || contrast) {
    const a = 1 + contrast / 100;
    out.convertTo(out, -1, a, bright + 128 * (1 - a));
  }
  const c = rcanvas();
  cv.imshow(c, out);
  out.delete();
  return c;
}

// Canvas su CPU (willReadFrequently): evita le letture lente dalla GPU in WebView
function rcanvas() { const c = document.createElement('canvas'); c.getContext('2d', { willReadFrequently: true }); return c; }

function thumbCanvas(src, maxSide) {
  const s = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = rcanvas();
  c.width = Math.max(1, Math.round(src.width * s)); c.height = Math.max(1, Math.round(src.height * s));
  const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/* ============================================================
   Stato
   ============================================================ */
const state = {
  smallCache: new Map(), prevCache: new Map(), thumbKey: '',
  doc: null,            // documento aperto
  pageIdx: 0,
  mode: 'single',
  auto: false,
  stream: null,
  track: null,
  torch: false,
  cropReturn: 'doc',    // dove tornare dopo il ritaglio
  cropPage: null,
  cropCorners: null,
  cropCanvas: null,
  srcCache: new Map(),  // pageId -> canvas originale
  warpCache: new Map(), // pageId -> {key, canvas}
  urls: []
};

function revokeUrls() { state.urls.forEach((u) => URL.revokeObjectURL(u)); state.urls = []; }
function objUrl(blob) { const u = URL.createObjectURL(blob); state.urls.push(u); return u; }

async function getSrc(page) {
  if (state.srcCache.has(page.id)) return state.srcCache.get(page.id);
  const c = await blobToCanvas(page.original);
  state.srcCache.set(page.id, c);
  if (state.srcCache.size > 3) state.srcCache.delete(state.srcCache.keys().next().value);
  return c;
}
// Anteprima: sorgente ridotta e pagina raddrizzata piccola, per modifiche quasi istantanee
async function getSrcSmall(page) {
  const hit = state.smallCache.get(page.id);
  if (hit) return hit;
  const c = await blobToCanvas(page.original, PREVIEW_SRC);
  state.smallCache.set(page.id, c);
  if (state.smallCache.size > 4) state.smallCache.delete(state.smallCache.keys().next().value);
  return c;
}
const warpKey = (page) => JSON.stringify([page.corners, page.rotation, page.skew || 0]);
async function getWarpPreview(page) {
  const key = warpKey(page);
  const hit = state.prevCache.get(page.id);
  if (hit && hit.key === key) return hit.canvas;
  const src = await getSrcSmall(page);
  const canvas = warpPage(src, page.corners, page.rotation, page.skew || 0, PREVIEW);
  state.prevCache.set(page.id, { key, canvas });
  if (state.prevCache.size > 4) state.prevCache.delete(state.prevCache.keys().next().value);
  return canvas;
}
async function getWarp(page) {
  const key = warpKey(page);
  const hit = state.warpCache.get(page.id);
  if (hit && hit.key === key) return hit.canvas;
  const src = await getSrc(page);
  const canvas = warpPage(src, page.corners, page.rotation, page.skew || 0);
  state.warpCache.set(page.id, { key, canvas });
  if (state.warpCache.size > 3) state.warpCache.delete(state.warpCache.keys().next().value);
  return canvas;
}
// Genera (o rigenera) l'immagine finale della pagina
async function renderPage(page) {
  await whenCv();
  const rev = page.rev || 0;
  const warped = await getWarp(page);
  const out = applyFilter(warped, page.filter, page.bright || 0, page.contrast || 0);
  page.processed = await canvasToBlob(out, 'image/jpeg', 0.92);
  page.thumb = await canvasToBlob(thumbCanvas(out, 360), 'image/jpeg', 0.8);
  page.w = out.width; page.h = out.height;
  page.dirty = (page.rev || 0) !== rev;      // se nel frattempo e' stata modificata resta da rielaborare
  return out;
}

let saveTimer;
function saveDocSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDoc, 400);
}
async function saveDoc() {
  const d = state.doc; if (!d) return;
  if (!d.locked) d.updated = Date.now();
  // una pagina da rielaborare non salva il JPEG vecchio: alla riapertura verra' rifatto dai parametri
  const clean = { ...d, pages: d.pages.map(({ dirty, rev, ...p }) => (dirty ? { ...p, processed: null } : p)) };
  try { await db.put(clean); } catch (e) { console.error(e); toast('Errore di salvataggio'); }
}

function newDoc() {
  return { id: uid(), name: defaultName(), created: Date.now(), updated: Date.now(), pages: [] };
}

// Aggiunge una foto (Blob) al documento corrente con rilevamento automatico dei bordi
async function addPhoto(blob) {
  await whenCv();
  const t0 = performance.now();
  const src = await blobToCanvas(blob);
  const t1 = performance.now();
  const original = await canvasToBlob(src, 'image/jpeg', 0.93);
  const t2 = performance.now();
  let corners = null;
  try { corners = detectQuad(src); } catch (e) { console.warn(e); }
  const t3 = performance.now();
  diag.scan = { px: src.width + '×' + src.height, decode: Math.round(t1 - t0), jpeg: Math.round(t2 - t1), detect: Math.round(t3 - t2) };
  const page = {
    id: uid(), original, corners: corners || defaultCorners(), detected: !!corners,
    rotation: 0, filter: 'enhance', bright: 0, contrast: 0, dirty: true
  };
  state.srcCache.set(page.id, src);
  state.doc.pages.push(page);
  return page;
}



/* Riscaldamento: la prima volta le funzioni di OpenCV girano in codice non ottimizzato
   (nella WebView anche 10-40 s su una foto grande). Qualche passata su un'immagine
   piccola, a pezzi e quando l'app e' ferma, le porta a regime prima della prima scansione. */
let warmed = false;
async function warmCv() {
  if (warmed) return; warmed = true;
  const t0 = performance.now(), mats = [];
  const M = (m) => (mats.push(m), m);
  try {
    const W = 1000, H = 760;
    const src = M(new cv.Mat(H, W, cv.CV_8UC4, new cv.Scalar(230, 230, 225, 255)));
    cv.rectangle && cv.rectangle(src, new cv.Point(120, 80), new cv.Point(880, 680), new cv.Scalar(40, 40, 40, 255), 6);
    for (let i = 0; i < 4; i++) {
      while (isBusy() || nav.view === 'camera') await sleep(500);
      const g = M(new cv.Mat()), b = M(new cv.Mat()), e = M(new cv.Mat()), r = M(new cv.Mat()), w = M(new cv.Mat()), af = M(new cv.Mat());
      cv.cvtColor(src, g, cv.COLOR_RGBA2GRAY);
      cv.GaussianBlur(g, b, new cv.Size(5, 5), 0);
      cv.Canny(b, e, 50, 150);
      cv.resize(src, r, new cv.Size(600, 456), 0, 0, cv.INTER_AREA);
      const A = M(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, W, 0, W, H, 0, H])), B = M(cv.matFromArray(4, 1, cv.CV_32FC2, [10, 5, 790, 12, 800, 1100, 0, 1090]));
      cv.warpPerspective(src, w, M2(cv.getPerspectiveTransform(A, B)), new cv.Size(800, 1100), cv.INTER_LINEAR);
      cv.warpAffine(src, af, M2(cv.getRotationMatrix2D(new cv.Point(W / 2, H / 2), -2, 1)), new cv.Size(W, H), cv.INTER_LINEAR, cv.BORDER_REPLICATE, new cv.Scalar());
      const th = M(new cv.Mat()); cv.adaptiveThreshold(g, th, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, 31, 12);
      const cl = new cv.CLAHE(3.0, new cv.Size(8, 8)), eq = M(new cv.Mat()); cl.apply(g, eq); cl.delete();
      await sleep(30);
    }
  } catch (err) { console.warn('warmCv', err); }
  mats.forEach((m) => { try { m.delete(); } catch (_) { /* gia' liberata */ } });
  diag.warm = Math.round(performance.now() - t0);
  function M2(m) { mats.push(m); return m; }
}

/* Prova di velocità (impostazioni → Diagnostica): stesse operazioni su APK e PWA */
async function runBench() {
  await whenCv();
  const R = {}, T = (k, t) => { R[k] = Math.round(performance.now() - t); };
  const W = 3000, H = 2000;
  let t = performance.now();
  const c = rcanvas(); c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true });
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#fff'); g.addColorStop(1, '#888');
  x.fillStyle = g; x.fillRect(0, 0, W, H); x.fillStyle = '#222'; for (let i = 0; i < 200; i++) x.fillRect((i * 97) % W, (i * 53) % H, 40, 6);
  T('disegno 6 MP', t);
  t = performance.now(); const blob = await canvasToBlob(c, 'image/jpeg', 0.93); T('JPEG 6 MP', t);
  // Confronto con il metodo lento della WebView
  const tryEnc = async (k, fn) => { const t1 = performance.now(); try { await fn(); T(k, t1); } catch (e) { R[k] = 'errore'; } };
  const sm = rcanvas(); sm.width = 1500; sm.height = 1000; sm.getContext('2d', { willReadFrequently: true }).drawImage(c, 0, 0, 1500, 1000);
  await tryEnc('JPEG 1,5 MP (metodo usato)', () => canvasToBlob(sm, 'image/jpeg', 0.93));
  await tryEnc('JPEG 1,5 MP (toBlob)', () => new Promise((r) => sm.toBlob(r, 'image/jpeg', 0.93)));
  t = performance.now(); const bmp = await createImageBitmap(blob); bmp.close && bmp.close(); T('decodifica JPEG', t);
  t = performance.now(); const m = cv.imread(c); T('imread', t);
  t = performance.now(); const g1 = new cv.Mat(); cv.cvtColor(m, g1, cv.COLOR_RGBA2GRAY); cv.GaussianBlur(g1, g1, new cv.Size(5, 5), 0); T('grigio+sfocatura', t);
  t = performance.now(); const o = new cv.Mat(); cv.resize(m, o, new cv.Size(1240, 1754), 0, 0, cv.INTER_AREA); T('ridimensiona', t);
  t = performance.now();
  const A = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, W, 0, W, H, 0, H]), B = cv.matFromArray(4, 1, cv.CV_32FC2, [20, 10, 2480 - 10, 30, 2480, 3508 - 20, 0, 3508]);
  const M = cv.getPerspectiveTransform(A, B), w = new cv.Mat(); cv.warpPerspective(m, w, M, new cv.Size(2480, 3508), cv.INTER_LINEAR);
  T('raddrizza A4', t);
  t = performance.now(); const oc = rcanvas(); cv.imshow(oc, w); T('imshow A4', t);
  [m, g1, o, A, B, M, w].forEach((q) => q.delete());
  const t0 = performance.now(); let n = 0; while (performance.now() - t0 < 300) { Math.sqrt(n++); } R['CPU (iter/300ms)'] = n;
  return R;
}

const refreshHome = () => bus.refreshHome();

/* ============================================================
   HOME
   ============================================================ */
const SELS = new Set();
function updSelScan() {
  const bar = $('#scSelBar'), on = SELS.size > 0;
  bar.hidden = !on;
  $('#doc-list').classList.toggle('sel-mode', on);
  bar.querySelector('.cnt').textContent = SELS.size + (SELS.size === 1 ? ' selezionata' : ' selezionate');
  document.querySelectorAll('#doc-list .doc-card').forEach((c) => c.classList.toggle('sel', SELS.has(c.dataset.id)));
  const cards = [...document.querySelectorAll('#doc-list .doc-card.sel')];
  bar.querySelector('[data-s=lock] span').textContent = on && cards.every((c) => c.classList.contains('locked')) ? 'Sblocca' : 'Proteggi';
}
function clearSelScan() { SELS.clear(); updSelScan(); }
let scanGestures = false;
function bindScanGestures() {
  if (scanGestures) return; scanGestures = true;
  $('#scSelBar').addEventListener('click', async (e) => {
    const a = e.target.closest('[data-s]')?.dataset.s; if (!a) return;
    if (a === 'cancel') return clearSelScan();
    const ids = [...SELS]; if (!ids.length) return;
    const sel = (await db.all()).filter((d) => SELS.has(d.id));
    if (a === 'lock') {
      const on = !sel.every((d) => d.locked);
      for (const d of sel) { d.locked = on; await db.put(d); }
      clearSelScan(); refreshHome(); toast(on ? (sel.length === 1 ? 'Scansione protetta' : `${sel.length} scansioni protette`) : 'Protezione rimossa');
      return;
    }
    const skipped = sel.filter((d) => d.locked);
    skipped.forEach((d) => ids.splice(ids.indexOf(d.id), 1));
    if (!ids.length) { toast('Le scansioni protette non si possono eliminare', 3000); return; }
    const note = skipped.length ? ` Le scansioni protette (${skipped.length}) non verranno eliminate.` : '';
    const msg = ids.length === 1 ? 'La scansione selezionata verrà rimossa da questo dispositivo.' : `Le ${ids.length} scansioni selezionate verranno rimosse da questo dispositivo.`;
    if (!(await confirmBox(ids.length === 1 ? 'Eliminare la scansione?' : `Eliminare ${ids.length} scansioni?`, msg + note, 'Elimina', true))) return;
    for (const id of ids) await db.del(id);
    clearSelScan(); refreshHome();
  });
  cardGestures($('#doc-list'), '.doc-card', {
    onLong: (card) => { SELS.has(card.dataset.id) ? SELS.delete(card.dataset.id) : SELS.add(card.dataset.id); updSelScan(); },
    onClick: async (card, e) => {
      const id = card.dataset.id;
      if (SELS.size) { SELS.has(id) ? SELS.delete(id) : SELS.add(id); updSelScan(); return; }
      if (e.target.closest('.del')) {
        const d = (await db.all()).find((x) => x.id === id); if (!d || d.locked) return;
        if (!confirm(`Eliminare definitivamente "${d.name}"?`)) return;
        await db.del(id); refreshHome(); return;
      }
      const d = (await db.all()).find((x) => x.id === id); if (d) openDoc(d);
    },
  });
}

export async function renderScanHome() {
  revokeUrls();
  bindScanGestures();
  const docs = (await db.all()).sort((a, b) => b.updated - a.updated);
  const list = $('#doc-list');
  list.innerHTML = '';
  $('#empty').style.display = docs.length ? 'none' : '';
  for (const d of docs) {
    const card = document.createElement('div');
    card.className = 'doc-card';
    card.dataset.id = d.id;
    const th = d.pages[0] && (d.pages[0].thumb || d.pages[0].original);
    card.innerHTML = `<div class="th"></div><div class="meta"><b></b><small></small></div>
      <button class="del" aria-label="Elimina"><svg><use href="#i-trash"/></svg></button>
      <span class="selmark"><svg><use href="#i-check"/></svg></span>`;
    if (th) card.querySelector('.th').style.backgroundImage = `url(${objUrl(th)})`;
    card.querySelector('b').textContent = fullName(d);
    if (d.locked) { card.classList.add('locked'); card.querySelector('b').insertAdjacentHTML('afterbegin', '<svg class="lockmark" aria-label="Protetta"><use href="#i-lock"/></svg>'); }
    card.querySelector('small').textContent = `${d.pages.length} pag. · ${fmtStamp(d.updated)}`;
    list.appendChild(card);
  }
  [...SELS].forEach((id) => { if (!docs.some((d) => d.id === id)) SELS.delete(id); });
  updSelScan();
}

// Nome con estensione, se il documento ne ha una (file importato)
const fullName = (d) => d.name + (d.ext ? '.' + d.ext : '');

function applyDocLock() {
  const on = !!(state.doc && state.doc.locked);
  $('#view-doc').classList.toggle('locked', on); $('#doc-lock').hidden = !on;
  $('#doc-name').readOnly = on;
  if (on) { $('#adjust').hidden = true; $('#t-adj').classList.remove('on'); }
}

function openDoc(d) {
  state.doc = d;
  d.pages.forEach((p) => { p.dirty = !p.processed; });
  state.pageIdx = 0;
  state.srcCache.clear(); state.warpCache.clear(); state.smallCache.clear(); state.prevCache.clear(); state.thumbKey = '';
  showDoc();
}

/* ============================================================
   FOTOCAMERA
   ============================================================ */
let liveTimer = null, stableSince = 0, lastQuad = null, shooting = false;

async function startCamera(forDoc) {
  if (!forDoc) { state.doc = newDoc(); state.pageIdx = 0; state.srcCache.clear(); state.warpCache.clear(); state.smallCache.clear(); state.prevCache.clear(); state.thumbKey = ''; }
  state.camStartCount = state.doc.pages.length;
  updateCamCounter();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.isSecureContext) {
    // Nessun accesso diretto alla fotocamera (es. pagina non HTTPS): uso la fotocamera di sistema
    $('#capture-input').click();
    return;
  }
  show('camera');
  try {
    state.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } }
    });
  } catch (e) {
    console.warn(e);
    toast('Fotocamera non disponibile: uso la fotocamera di sistema');
    show(state.doc.pages.length ? 'doc' : 'home');
    $('#capture-input').click();
    return;
  }
  const v = $('#video');
  v.srcObject = state.stream;
  await v.play().catch(() => {});
  state.track = state.stream.getVideoTracks()[0];
  const caps = state.track.getCapabilities ? state.track.getCapabilities() : {};
  $('#cam-torch').hidden = !caps.torch;
  // messa a fuoco, esposizione e bilanciamento del bianco continui, dove la fotocamera li espone
  const adv = {};
  for (const k of ['focusMode', 'exposureMode', 'whiteBalanceMode']) if (caps[k] && caps[k].includes('continuous')) adv[k] = 'continuous';
  if (Object.keys(adv).length) state.track.applyConstraints({ advanced: [adv] }).catch(() => {});
  whenCv().then(() => { if (nav.view === 'camera') liveLoop(); });
}

function stopCamera() {
  liveQ = null; liveMiss = 0;
  clearTimeout(liveTimer); liveTimer = null;
  if (state.stream) state.stream.getTracks().forEach((t) => t.stop());
  state.stream = null; state.track = null; state.torch = false;
  $('#cam-torch').classList.remove('on');
  const o = $('#overlay'); o.getContext('2d').clearRect(0, 0, o.width, o.height);
}

// Stabilizza il contorno: media con il frame precedente (meno tremolio) e lo tiene qualche frame se il rilevamento salta
let liveQ = null, liveMiss = 0;
function smoothQuad(q) {
  if (!q) { if (liveQ && ++liveMiss <= 4) return liveQ; liveQ = null; return null; }
  liveMiss = 0;
  if (liveQ && q.every((p, i) => Math.hypot(p.x - liveQ[i].x, p.y - liveQ[i].y) < 0.12)) q = q.map((p, i) => ({ x: liveQ[i].x * 0.4 + p.x * 0.6, y: liveQ[i].y * 0.4 + p.y * 0.6 }));
  liveQ = q;
  return q;
}

function liveLoop() {
  const v = $('#video');
  if (!state.stream || nav.view !== 'camera') return;
  if (v.videoWidth && !shooting) {
    let q = null;
    try { q = detectQuad(v, 360, true); } catch (e) { /* frame non pronto */ }
    q = smoothQuad(q);
    drawOverlay(q);
    handleAuto(q);
  }
  liveTimer = setTimeout(liveLoop, 180);
}

// Disegna il contorno rilevato sopra il video (tenendo conto di object-fit: cover)
function drawOverlay(q) {
  const v = $('#video'), o = $('#overlay');
  const rect = o.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  if (o.width !== Math.round(rect.width * dpr)) { o.width = Math.round(rect.width * dpr); o.height = Math.round(rect.height * dpr); }
  const ctx = o.getContext('2d');
  ctx.clearRect(0, 0, o.width, o.height);
  const hint = $('#cam-hint');
  if (!q) {
    const m = detectQuad.lastMean;
    hint.textContent = m < 55 ? (state.track && !$('#cam-torch').hidden ? 'Poca luce: prova la torcia' : 'Poca luce: avvicinati a una lampada')
      : m > 215 ? 'Troppa luce o riflessi: inclina un po\' il foglio' : 'Inquadra il documento';
    return;
  }
  hint.textContent = state.auto ? 'Tieni fermo...' : 'Documento rilevato';
  const vw = v.videoWidth, vh = v.videoHeight;
  const s = Math.max(o.width / vw, o.height / vh);
  const ox = (o.width - vw * s) / 2, oy = (o.height - vh * s) / 2;
  const pts = q.map((p) => ({ x: ox + p.x * vw * s, y: oy + p.y * vh * s }));
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.fillStyle = 'rgba(20,184,166,0.22)';
  ctx.fill();
  ctx.lineWidth = 3 * dpr;
  ctx.strokeStyle = '#14b8a6';
  ctx.stroke();
}

function handleAuto(q) {
  const sh = $('#shutter');
  if (!state.auto || !q) { stableSince = 0; lastQuad = q; sh.classList.remove('armed'); return; }
  const moved = !lastQuad || q.some((p, i) => Math.hypot(p.x - lastQuad[i].x, p.y - lastQuad[i].y) > 0.025);
  lastQuad = q;
  if (moved) { stableSince = Date.now(); sh.classList.remove('armed'); return; }
  sh.classList.add('armed');
  if (Date.now() - stableSince > 1300) { stableSince = Date.now() + 2500; capture(); }
}

async function grabFrame() {
  // Prima prova lo scatto a piena risoluzione, altrimenti il fotogramma video
  const t0 = performance.now();
  if (window.ImageCapture && state.track && !nativeApp()) {
    try {
      const ic = new ImageCapture(state.track);
      const blob = await ic.takePhoto(state.torch ? { fillLightMode: 'flash' } : {});
      if (blob && blob.size) return blob;
    } catch (e) { /* non supportato: fallback */ }
  }
  const v = $('#video'), c = $('#grab');
  c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d', { willReadFrequently: true }).drawImage(v, 0, 0);
  const jb = await canvasToBlob(c, 'image/jpeg', 0.95);
  diag.shot = Math.round(performance.now() - t0);
  return jb;
}

async function capture() {
  if (shooting || !state.stream) return;
  shooting = true;
  const stage = $('.cam-stage');
  stage.style.opacity = '0.3'; setTimeout(() => (stage.style.opacity = ''), 120);
  try {
    const blob = await grabFrame();
    const page = await addPhoto(blob);
    updateCamCounter(page);
    if (state.mode === 'single') {
      stopCamera();
      openCrop(page, 'doc');
    }
  } catch (e) {
    console.error(e); toast('Scatto non riuscito');
  } finally { shooting = false; }
}

async function updateCamCounter(page) {
  const n = state.doc ? state.doc.pages.length - (state.camStartCount || 0) : 0;
  $('#cam-count').textContent = n;
  $('#cam-done').disabled = n === 0;
  if (page) {
    const src = state.srcCache.get(page.id);
    if (src) $('#cam-thumb').src = thumbCanvas(src, 120).toDataURL('image/jpeg', 0.7);
  } else $('#cam-thumb').removeAttribute('src');
}

/* ============================================================
   RITAGLIO
   ============================================================ */
const crop = { scale: 1, ox: 0, oy: 0, dw: 0, dh: 0 };

async function openCrop(page, ret) {
  await whenCv();
  state.cropPage = page;
  state.cropReturn = ret;
  state.cropCorners = page.corners.map((p) => ({ ...p }));
  state.cropRotation = page.rotation;
  state.cropCanvas = await getSrc(page);
  show('crop');
  await sleep(30);
  layoutCrop();
}

function layoutCrop() {
  const stage = $('#crop-stage'), cv = $('#crop-canvas');
  const src = state.cropCanvas;
  const r = stage.getBoundingClientRect();
  const s = Math.min(r.width / src.width, r.height / src.height);
  crop.scale = s;
  crop.dw = src.width * s; crop.dh = src.height * s;
  crop.ox = (r.width - crop.dw) / 2; crop.oy = (r.height - crop.dh) / 2;
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(crop.dw * dpr); cv.height = Math.round(crop.dh * dpr);
  cv.style.width = crop.dw + 'px'; cv.style.height = crop.dh + 'px';
  cv.style.left = crop.ox + 'px'; cv.style.top = crop.oy + 'px';
  const ctx = cv.getContext('2d'); ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, cv.width, cv.height);
  drawCrop();
}

function drawCrop() {
  const pts = state.cropCorners.map((p) => ({ x: crop.ox + p.x * crop.dw, y: crop.oy + p.y * crop.dh }));
  const ok = isConvexQuad(pts);
  const svg = $('#crop-svg');
  const r = $('#crop-stage').getBoundingClientRect();
  const poly = pts.map((p) => `${p.x},${p.y}`).join(' ');
  svg.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`);
  svg.innerHTML = `
    <defs><mask id="m"><rect width="100%" height="100%" fill="white"/><polygon points="${poly}" fill="black"/></mask></defs>
    <rect x="${crop.ox}" y="${crop.oy}" width="${crop.dw}" height="${crop.dh}" fill="rgba(0,0,0,.5)" mask="url(#m)"/>
    <polygon points="${poly}" fill="none" stroke="${ok ? '#14b8a6' : '#f87171'}" stroke-width="2.5"/>`;
  document.querySelectorAll('.handle').forEach((h, i) => {
    h.style.left = pts[i].x + 'px'; h.style.top = pts[i].y + 'px';
    h.classList.toggle('bad', !ok);
  });
  $('#crop-ok').disabled = !ok;
}

function setupCropDrag() {
  const stage = $('#crop-stage'), loupe = $('#loupe');
  let active = -1;
  const lctx = loupe.getContext('2d');
  const toNorm = (e) => {
    const r = stage.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left - crop.ox) / crop.dw)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top - crop.oy) / crop.dh))
    };
  };
  const drawLoupe = (p) => {
    const src = state.cropCanvas;
    const zoomSrc = 60 / crop.scale / 2.2; // area sorgente mostrata
    const sx = p.x * src.width, sy = p.y * src.height;
    lctx.fillStyle = '#000'; lctx.fillRect(0, 0, 120, 120);
    lctx.drawImage(src, sx - zoomSrc, sy - zoomSrc, zoomSrc * 2, zoomSrc * 2, 0, 0, 120, 120);
    lctx.strokeStyle = '#14b8a6'; lctx.lineWidth = 2;
    lctx.beginPath(); lctx.moveTo(60, 48); lctx.lineTo(60, 72); lctx.moveTo(48, 60); lctx.lineTo(72, 60); lctx.stroke();
    const hx = crop.ox + p.x * crop.dw, hy = crop.oy + p.y * crop.dh;
    const r = stage.getBoundingClientRect();
    // la lente si posiziona lontano dal dito
    loupe.style.left = (hx < r.width / 2 ? r.width - 130 : 10) + 'px';
    loupe.style.top = '10px';
    loupe.style.display = 'block';
  };
  stage.addEventListener('dragstart', (e) => e.preventDefault());
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();                      // senza, col mouse il browser puo' avviare il suo drag&drop e togliere la presa
    window.getSelection()?.removeAllRanges();
    const r = stage.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    let bestD = 60;
    state.cropCorners.forEach((c, i) => {
      const d = Math.hypot(crop.ox + c.x * crop.dw - px, crop.oy + c.y * crop.dh - py);
      if (d < bestD) { bestD = d; active = i; }
    });
    if (active >= 0) {
      stage.setPointerCapture(e.pointerId);
      drawLoupe(state.cropCorners[active]);
    }
  });
  stage.addEventListener('pointermove', (e) => {
    if (active < 0) return;
    const p = toNorm(e);
    state.cropCorners[active] = p;
    drawCrop(); drawLoupe(p);
  });
  const end = () => { active = -1; loupe.style.display = 'none'; };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('lostpointercapture', end);
}

async function confirmCrop() {
  const page = state.cropPage;
  const changed = JSON.stringify(page.corners) !== JSON.stringify(state.cropCorners) || page.rotation !== state.cropRotation;
  page.corners = state.cropCorners;
  page.rotation = state.cropRotation;
  if (changed) page.dirty = true;
  state.pageIdx = state.doc.pages.indexOf(page);
  if (state.cropReturn === 'camera' ) { startCamera(true); return; }
  showDoc();
}

function cancelCrop() {
  // se la pagina era appena scattata in modalità singola, si conserva comunque con il ritaglio automatico
  state.pageIdx = Math.max(0, state.doc.pages.indexOf(state.cropPage));
  if (!state.doc.pages.length) { show('home'); refreshHome(); return; }
  showDoc();
}

/* ============================================================
   DOCUMENTO
   ============================================================ */
let renderToken = 0;

async function showDoc() {
  const d = state.doc;
  if (!d || !d.pages.length) { state.doc = null; show('home'); refreshHome(); return; }
  state.pageIdx = Math.min(state.pageIdx, d.pages.length - 1);
  show('doc');
  $('#doc-name').value = fullName(d);
  applyDocLock();
  buildFilterBar();
  await refreshPage();
  renderStrip();
  saveDocSoon();
  if (d.pages.some((p) => p.dirty || !p.processed)) scheduleFull(2000);
}

async function refreshPage() {
  const d = state.doc, page = d.pages[state.pageIdx];
  const token = ++renderToken;
  $('#page-num').textContent = `${state.pageIdx + 1} / ${d.pages.length}`;
  $('#prev-page').disabled = state.pageIdx === 0;
  $('#next-page').disabled = state.pageIdx === d.pages.length - 1;
  $('#adj-bright').value = page.bright || 0;
  $('#adj-skew').value = page.skew || 0;
  $('#adj-skew-v').textContent = (page.skew || 0).toFixed(1).replace('.0', '') + '°';
  $('#adj-contrast').value = page.contrast || 0;
  document.querySelectorAll('.filter').forEach((f) => f.classList.toggle('on', f.dataset.id === page.filter));
  const img = $('#page-img');
  img.style.filter = '';
  if (page.processed && !page.dirty) {
    img.src = objUrl(page.processed);
  } else {
    // modifica in corso: si mostra subito l'anteprima ridotta; l'immagine a piena risoluzione si prepara a riposo
    page.rev = (page.rev || 0) + 1;
    $('#page-busy').hidden = false;
    if (page.thumb) img.src = objUrl(page.thumb);
    try {
      await whenCv();
      const out = applyFilter(await getWarpPreview(page), page.filter, page.bright || 0, page.contrast || 0);
      if (token !== renderToken) return;
      img.src = objUrl(await canvasToBlob(out, 'image/jpeg', 0.85));
      page.thumb = await canvasToBlob(thumbCanvas(out, 360), 'image/jpeg', 0.8);
      if (token !== renderToken) return;
      renderStrip();
      scheduleFull();
    } catch (e) { console.error(e); toast('Errore di elaborazione'); }
    finally { if (token === renderToken) $('#page-busy').hidden = true; }
  }
  updateFilterThumbs(page, token);
}

function buildFilterBar() {
  const bar = $('#filters');
  if (bar.childElementCount) return;
  for (const f of FILTERS) {
    const b = document.createElement('button');
    b.className = 'filter'; b.dataset.id = f.id;
    b.innerHTML = `<canvas width="62" height="78"></canvas><span>${f.label}</span>`;
    b.addEventListener('click', () => {
      const page = state.doc.pages[state.pageIdx];
      if (page.filter === f.id) return;
      page.filter = f.id; page.dirty = true;
      refreshPage();
    });
    bar.appendChild(b);
  }
}

// Anteprime dei filtri calcolate su una versione ridotta della pagina
async function updateFilterThumbs(page, token) {
  const key = page.id + warpKey(page);
  if (state.thumbKey === key) return;          // la pagina raddrizzata non e' cambiata: le miniature dei filtri restano valide
  await whenCv();
  const warped = await getWarpPreview(page);
  if (token !== renderToken) return;
  state.thumbKey = '';
  const small = thumbCanvas(warped, 240);
  for (const b of document.querySelectorAll('.filter')) {
    if (token !== renderToken) return;
    await sleep(0);
    const out = applyFilter(small, b.dataset.id);
    const c = b.querySelector('canvas'), x = c.getContext('2d');
    const s = Math.max(c.width / out.width, c.height / out.height);
    x.clearRect(0, 0, c.width, c.height);
    x.drawImage(out, (c.width - out.width * s) / 2, (c.height - out.height * s) / 2, out.width * s, out.height * s);
  }
  if (token === renderToken) state.thumbKey = key;
}

// Elaborazione a piena risoluzione in background, quando non si sta modificando
let fullTimer = null;
function scheduleFull(delay = 1200) { clearTimeout(fullTimer); fullTimer = setTimeout(fullStep, delay); }
async function fullStep() {
  const d = state.doc; if (!d) return;
  if (nav.view !== 'doc') return;               // si riprende quando si riapre il documento
  if (isBusy()) return scheduleFull(1500);
  const cur = d.pages[state.pageIdx];
  const p = (cur && (cur.dirty || !cur.processed)) ? cur : d.pages.find((x) => x.dirty || !x.processed);
  if (!p) return;
  try { await renderPage(p); } catch (e) { console.error(e); return; }
  if (state.doc === d) { saveDocSoon(); renderStrip(); scheduleFull(300); }
}

function renderStrip() {
  const strip = $('#strip');
  strip.innerHTML = '';
  state.doc.pages.forEach((p, i) => {
    const t = document.createElement('button');
    t.className = 'th' + (i === state.pageIdx ? ' on' : '');
    const b = p.thumb || p.original;
    t.style.backgroundImage = `url(${objUrl(b)})`;
    t.innerHTML = `<i>${i + 1}</i>`;
    t.addEventListener('click', () => { state.pageIdx = i; refreshPage(); renderStrip(); });
    strip.appendChild(t);
  });
  const on = strip.querySelector('.on'); if (on) on.scrollIntoView({ inline: 'center', block: 'nearest' });
}

/* ============================================================
   ESPORTAZIONE
   ============================================================ */
function safeName(s) { return (s || 'documento').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'documento'; }

async function ensureRendered(pages) {
  for (let i = 0; i < pages.length; i++) {
    if (pages[i].dirty || !pages[i].processed) {
      busy(true, `Elaborazione pagina ${i + 1} di ${pages.length}`);
      await renderPage(pages[i]);
    }
  }
}

async function exportDoc(action) {
  const f = $('#export-dlg form');
  const fmt = f.fmt.value, size = f.size.value, range = f.range.value;
  const q = +$('#quality').value / 100;
  const d = state.doc;
  const pages = range === 'current' ? [d.pages[state.pageIdx]] : d.pages;
  const base = safeName(d.name);
  try {
    busy(true);
    await ensureRendered(pages);
    const files = [];
    if (fmt === 'pdf') {
      const items = [];
      for (let i = 0; i < pages.length; i++) {
        busy(true, `Creazione PDF ${i + 1}/${pages.length}`);
        const c = await blobToCanvas(pages[i].processed, maxOut());
        const jpeg = new Uint8Array(await (await canvasToBlob(c, 'image/jpeg', q)).arrayBuffer());
        items.push({ jpeg, width: c.width, height: c.height });
      }
      const pdf = buildPdf(items, { pageSize: size, title: d.name });
      files.push(new File([pdf], `${base}.pdf`, { type: 'application/pdf' }));
    } else {
      const type = fmt === 'png' ? 'image/png' : 'image/jpeg';
      const ext = fmt === 'png' ? 'png' : 'jpg';
      for (let i = 0; i < pages.length; i++) {
        busy(true, `Immagine ${i + 1}/${pages.length}`);
        const c = await blobToCanvas(pages[i].processed, maxOut());
        const blob = await canvasToBlob(c, type, q);
        const suffix = pages.length > 1 ? `_${String(i + 1).padStart(2, '0')}` : '';
        files.push(new File([blob], `${base}${suffix}.${ext}`, { type }));
      }
    }
    busy(false);
    await saveDoc();
    if (action === 'share' && nativeApp()) {
      for (let i = 0; i < files.length; i++) await nativeSend(files[i], files[i].name, i === files.length - 1 ? 'share' : 'queue');
    } else if (action === 'share' && navigator.canShare && navigator.canShare({ files })) {
      try { await navigator.share({ files, title: d.name }); }
      catch (e) { if (e.name !== 'AbortError') downloadFiles(files); }
    } else {
      if (action === 'share') toast('Condivisione non supportata: file scaricato');
      await downloadFiles(files);
    }
  } catch (e) {
    console.error(e); busy(false); toast('Esportazione non riuscita');
  }
}

/**
 * Trasforma il documento scansionato in un PDF e lo apre nell'editor di firma.
 * Il PDF ha pagine proporzionate alla scansione (larghezza A4), senza margini.
 */
async function signCurrent() {
  const d = state.doc;
  if (!d || !d.pages.length) return;
  try {
    busy(true, 'Preparo il documento da firmare...');
    await ensureRendered(d.pages);
    const items = [];
    for (let i = 0; i < d.pages.length; i++) {
      busy(true, `Pagina ${i + 1} di ${d.pages.length}`);
      const c = await blobToCanvas(d.pages[i].processed, 2600);
      const jpeg = new Uint8Array(await (await canvasToBlob(c, 'image/jpeg', 0.88)).arrayBuffer());
      items.push({ jpeg, width: c.width, height: c.height });
    }
    const pdf = buildPdf(items, { pageSize: 'fit', margin: 0, title: d.name });
    const bytes = new Uint8Array(await pdf.arrayBuffer());
    await saveDoc();
    busy(false);
    state.doc = null;
    await bus.signPdf(bytes, d.name);
  } catch (e) {
    console.error(e); busy(false); toast('Impossibile preparare il PDF da firmare');
  }
}

async function downloadFiles(files) {
  if (nativeApp()) {
    for (const f of files) await nativeSend(f, f.name, 'save');
    return;
  }
  for (const f of files) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    await sleep(350);
  }
  toast(files.length > 1 ? `${files.length} file salvati` : 'File salvato');
}

/* ============================================================
   Importazione da galleria / fotocamera di sistema
   ============================================================ */
async function importFiles(fileList, intoCurrent) {
  const files = [...fileList].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(f.name));
  if (!files.length) return;
  if (!intoCurrent || !state.doc) { state.doc = newDoc(); state.pageIdx = 0; state.srcCache.clear(); state.warpCache.clear(); state.smallCache.clear(); state.prevCache.clear(); state.thumbKey = ''; }
  const first = state.doc.pages.length;
  if (!first) {                         // nuovo documento da file: nome (ed estensione) del primo file
    const m = /^(.*?)(?:\.([A-Za-z0-9]{2,5}))?$/.exec(files[0].name || '');
    if (m && m[1]) { state.doc.name = m[1]; state.doc.ext = (m[2] || '').toLowerCase() || undefined; }
  }
  try {
    for (let i = 0; i < files.length; i++) {
      busy(true, `Importazione ${i + 1} di ${files.length}`);
      await addPhoto(files[i]);
    }
  } catch (e) {
    console.error(e); toast('Formato immagine non supportato');
  }
  busy(false);
  if (state.doc.pages.length === first) { if (!first) { state.doc = null; show('home'); } return; }
  state.pageIdx = first;
  if (files.length === 1) openCrop(state.doc.pages[first], 'doc');
  else showDoc();
}

/* ============================================================
   Collegamento eventi
   ============================================================ */
function bind() {
  $('#btn-scan').onclick = () => { if (camEnabled()) startCamera(false); else bus.pickScanImages(); };
  $('#file-input').onchange = (e) => {
    const into = state.importInto;
    if (nav.view === 'camera') { stopCamera(); }
    importFiles(e.target.files, into); e.target.value = '';
  };
  $('#capture-input').onchange = (e) => { importFiles(e.target.files, !!(state.doc && state.doc.pages.length)); e.target.value = ''; };

  // fotocamera
  $('#cam-close').onclick = () => {
    stopCamera();
    if (state.doc && state.doc.pages.length) showDoc(); else { state.doc = null; show('home'); refreshHome(); }
  };
  $('#shutter').onclick = capture;
  $('#cam-done').onclick = () => { stopCamera(); state.pageIdx = state.camStartCount || 0; showDoc(); };
  $('#cam-gallery').onclick = () => { state.importInto = true; $('#file-input').click(); };
  $('#mode-single').onclick = () => { state.mode = 'single'; $('#mode-single').classList.add('on'); $('#mode-batch').classList.remove('on'); };
  $('#mode-batch').onclick = () => { state.mode = 'batch'; $('#mode-batch').classList.add('on'); $('#mode-single').classList.remove('on'); };
  $('#cam-auto').onclick = () => {
    state.auto = !state.auto; $('#cam-auto').classList.toggle('on', state.auto);
    toast(state.auto ? 'Scatto automatico attivo' : 'Scatto automatico disattivato');
  };
  $('#cam-torch').onclick = async () => {
    state.torch = !state.torch;
    try { await state.track.applyConstraints({ advanced: [{ torch: state.torch }] }); }
    catch { state.torch = false; }
    $('#cam-torch').classList.toggle('on', state.torch);
  };

  // ritaglio
  setupCropDrag();
  $('#crop-ok').onclick = confirmCrop;
  $('#crop-cancel').onclick = cancelCrop;
  $('#crop-full').onclick = () => { state.cropCorners = fullCorners(); drawCrop(); };
  $('#crop-auto').onclick = () => {
    const q = detectQuad(state.cropCanvas);
    if (q) { state.cropCorners = q; drawCrop(); toast('Bordi rilevati'); }
    else toast('Nessun bordo trovato: regola a mano');
  };
  $('#crop-rot').onclick = () => {
    state.cropRotation = (state.cropRotation + 90) % 360;
    toast(`La pagina sarà ruotata di ${state.cropRotation}°`);
  };
  window.addEventListener('resize', () => { if (nav.view === 'crop') layoutCrop(); });

  // documento
  $('#doc-unlock').onclick = async () => { const d = state.doc; if (!d) return; d.locked = false; applyDocLock(); await saveDoc(); toast('Protezione rimossa'); };
  $('#doc-back').onclick = async () => { await saveDoc(); state.doc = null; show('home'); refreshHome(); };
  $('#doc-name').onchange = (e) => {
    const d = state.doc; let v = e.target.value.trim();
    if (d.ext && v.toLowerCase().endsWith('.' + d.ext.toLowerCase())) v = v.slice(0, -(d.ext.length + 1)).trim();
    d.name = v || defaultName(); e.target.value = fullName(d); saveDocSoon();
  };
  $('#prev-page').onclick = () => { if (state.pageIdx > 0) { state.pageIdx--; refreshPage(); renderStrip(); } };
  $('#next-page').onclick = () => { if (state.pageIdx < state.doc.pages.length - 1) { state.pageIdx++; refreshPage(); renderStrip(); } };
  $('#t-crop').onclick = () => openCrop(state.doc.pages[state.pageIdx], 'doc');
  $('#t-rot').onclick = () => {
    const p = state.doc.pages[state.pageIdx];
    p.rotation = (p.rotation + 90) % 360; p.dirty = true; refreshPage();
  };
  $('#t-adj').onclick = () => { const a = $('#adjust'); a.hidden = !a.hidden; $('#t-adj').classList.toggle('on', !a.hidden); };
  let adjT;
  const onAdj = () => {
    const p = state.doc.pages[state.pageIdx];
    p.bright = +$('#adj-bright').value; p.contrast = +$('#adj-contrast').value; p.dirty = true;
    // feedback immediato con i filtri del browser (contrasto intorno al grigio medio, luminosita' ~ a meta' scala);
    // l'anteprima elaborata vera arriva subito dopo
    $('#page-img').style.filter = `contrast(${(1 + p.contrast / 100).toFixed(3)}) brightness(${(1 + 2 * p.bright / 255).toFixed(3)})`;
    clearTimeout(adjT); adjT = setTimeout(refreshPage, 150);
  };
  $('#adj-bright').oninput = onAdj; $('#adj-contrast').oninput = onAdj;
  const setSkew = (v) => {
    const p = state.doc.pages[state.pageIdx];
    p.skew = Math.max(-15, Math.min(15, v)); p.dirty = true;
    $('#adj-skew').value = p.skew; $('#adj-skew-v').textContent = p.skew.toFixed(1).replace('.0', '') + '°';
    clearTimeout(adjT); adjT = setTimeout(refreshPage, 220);
  };
  $('#adj-skew').oninput = () => setSkew(+$('#adj-skew').value);
  $('#adj-reset').onclick = () => {          // luminosita', contrasto e inclinazione tornano a zero; il filtro resta
    const p = state.doc.pages[state.pageIdx];
    if (!p.bright && !p.contrast && !p.skew) return;
    p.bright = 0; p.contrast = 0; p.skew = 0; p.dirty = true;
    clearTimeout(adjT); refreshPage(); saveDocSoon();
  };
  $('#adj-auto').onclick = async () => {
    const p = state.doc.pages[state.pageIdx];
    busy(true, 'Analisi inclinazione');
    try {
      await whenCv(); await sleep(30);
      const cur = await getWarpPreview(p);           // la stima e' sul risultato attuale: si somma a quanto gia' impostato
      const extra = estimateSkew(cur);
      busy(false);
      if (!extra) { toast('La pagina sembra già dritta'); return; }
      setSkew((p.skew || 0) + extra);
      toast(`Raddrizzata di ${Math.abs(extra)}°`);
    } catch (e) { busy(false); console.error(e); toast('Analisi non riuscita'); }
  };
  $('#t-pages').onclick = pagesSheet;
  $('#t-add').onclick = () => { if (camEnabled()) startCamera(true); else { state.importInto = true; $('#file-input').click(); } };
  $('#t-sign').onclick = signCurrent;
  $('#t-del').onclick = () => {
    const d = state.doc;
    if (!confirm(d.pages.length === 1 ? 'Eliminare l\'ultima pagina e il documento?' : 'Eliminare questa pagina?')) return;
    d.pages.splice(state.pageIdx, 1);
    if (!d.pages.length) { db.del(d.id); state.doc = null; show('home'); refreshHome(); return; }
    state.pageIdx = Math.min(state.pageIdx, d.pages.length - 1);
    refreshPage(); renderStrip(); saveDocSoon();
  };
  function pagesSheet() {
  const d = state.doc, i = state.pageIdx, n = d.pages.length;
  const s = sheet(`<h2>Pagina ${i + 1} di ${n}</h2><div class="list">
    <button data-a="back" ${i === 0 ? 'disabled' : ''}>&#9664;&nbsp; Sposta indietro (diventa la ${i})</button>
    <button data-a="fwd" ${i === n - 1 ? 'disabled' : ''}>&#9654;&nbsp; Sposta avanti (diventa la ${i + 2})</button>
    <button data-a="dup">&#10697;&nbsp; Duplica pagina</button>
    <button data-a="straight">&#8635;&nbsp; Raddrizza tutte le pagine</button></div>
    <div class="acts"><button class="btn" data-a="close">Chiudi</button></div>`);
  s.el.onclick = async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a || e.target.closest('[disabled]')) return;
    if (a === 'close') { s.close(); return; }
    s.el.parentNode.remove();
    if (a === 'back' || a === 'fwd') {
      const j = a === 'back' ? i - 1 : i + 1;
      [d.pages[i], d.pages[j]] = [d.pages[j], d.pages[i]];
      state.pageIdx = j; renderStrip(); refreshPage(); saveDocSoon(); toast('Pagina spostata');
    } else if (a === 'dup') {
      const c = { ...d.pages[i], id: uid(), corners: JSON.parse(JSON.stringify(d.pages[i].corners)) };
      d.pages.splice(i + 1, 0, c); state.pageIdx = i + 1; renderStrip(); refreshPage(); saveDocSoon(); toast('Pagina duplicata');
    } else if (a === 'straight') {
      busy(true, 'Raddrizzo le pagine'); await whenCv();
      let k = 0;
      try {
        for (const p of d.pages) {
          await sleep(10);
          const extra = estimateSkew(await getWarpPreview(p));
          if (extra) { p.skew = Math.max(-15, Math.min(15, (p.skew || 0) + extra)); p.dirty = true; k++; }
        }
      } catch (err) { console.error(err); }
      busy(false); toast(k ? `${k} pagine raddrizzate` : 'Le pagine sembrano già dritte');
      refreshPage(); saveDocSoon();
    }
  };
}

// swipe tra pagine
  let sx = null;
  $('.doc-preview').addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  $('.doc-preview').addEventListener('touchend', (e) => {
    if (sx === null) return;
    const dx = e.changedTouches[0].clientX - sx; sx = null;
    if (Math.abs(dx) > 60) (dx < 0 ? $('#next-page') : $('#prev-page')).click();
  });

  // esporta
  const dlg = $('#export-dlg');
  $('#doc-export').onclick = () => { syncExportUi(); dlg.showModal(); };
  dlg.querySelector('form').addEventListener('change', syncExportUi);
  $('#quality').oninput = () => { $('#q-val').textContent = $('#quality').value; };
  dlg.addEventListener('close', () => { if (dlg.returnValue === 'save' || dlg.returnValue === 'share') exportDoc(dlg.returnValue); });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && nav.view === 'camera') { stopCamera(); }
    else if (!document.hidden && nav.view === 'camera' && !state.stream) { startCamera(true); }
  });
}

function syncExportUi() {
  const f = $('#export-dlg form');
  $('#f-size').style.display = f.fmt.value === 'pdf' ? '' : 'none';
  $('#f-quality').style.display = f.fmt.value === 'png' ? 'none' : '';
  $('#exp-share').style.display = (nativeApp() || navigator.canShare) ? '' : 'none';
}

/* ============================================================
   Avvio
   ============================================================ */
export function initScan() {
  initCv();
  bind();
  renderScanHome();
  bus.startCamera = startCamera;
  bus.importScan = (files) => importFiles(files, false);
  bus.pickScanImages = () => { state.importInto = false; $('#file-input').click(); };
  bus.renderScanHome = renderScanHome;
  bus.runBench = runBench;
}
