/* Test end-to-end di Scanfirma (Chromium + Playwright). Uso: cd tests && npm i && npx playwright install chromium && npm test */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');

const ROOT = process.env.WEB_ROOT || path.join(__dirname, '..', 'web');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0])); if (f.endsWith(path.sep)) f += 'index.html';
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});

const results = [];
async function step(name, fn) {
  const t = Date.now();
  try { await fn(); results.push([name, true]); console.log(`  ok   ${name} (${Date.now() - t} ms)`); }
  catch (e) { results.push([name, false]); console.log(`  FAIL ${name}\n       ${String(e.message || e).split('\n')[0]}`); }
}
const ok = (c, msg) => { if (!c) throw new Error(msg); };
const wait = (p, ms) => p.waitForTimeout(ms);

/** Pagina di testo con righe inclinate di 4 gradi, generata nel browser (nessun file esterno) */
const makeSkewedJpeg = (p) => p.evaluate(() => {
  const c = document.createElement('canvas'); c.width = 900; c.height = 1200; const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 1200); x.fillStyle = '#111'; x.font = '26px sans-serif';
  for (let i = 0; i < 26; i++) x.fillText('Lorem ipsum dolor sit amet consectetur ' + i + ' adipiscing elit sed do', 60, 90 + i * 40);
  const r = document.createElement('canvas'); r.width = 990; r.height = 1270; const y = r.getContext('2d');
  y.fillStyle = '#fff'; y.fillRect(0, 0, 990, 1270); y.translate(495, 635); y.rotate(-4 * Math.PI / 180); y.drawImage(c, -450, -600);
  return r.toDataURL('image/jpeg', .92).split(',')[1];
});
const makePdf = (p) => p.evaluate(async () => {
  const d = await PDFLib.PDFDocument.create(); const pg = d.addPage([595, 842]);
  pg.drawText('Documento di prova', { x: 60, y: 760, size: 24 });
  const b = await d.save(); let s = ''; for (const v of b) s += String.fromCharCode(v); return btoa(s);
});

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}/index.html`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_FAILED|Failed to load resource/.test(m.text())) errs.push(m.text()); });
  console.log('Scanfirma e2e su', base);

  await step('il motore OpenCV si carica', async () => {
    await p.goto(base);
    await p.waitForFunction(() => document.querySelector('#cv-status').textContent.includes('Pronto'), null, { timeout: 120000 });
  });

  await step('service worker: precache completo e avvio offline', async () => {
    await p.evaluate(() => navigator.serviceWorker.ready);
    await p.waitForFunction(async () => (await caches.keys()).length > 0 && (await (await caches.open((await caches.keys())[0])).keys()).length >= 15, null, { timeout: 60000 });
    await ctx.setOffline(true);
    await p.reload(); await p.waitForFunction(() => document.querySelector('#cv-status').textContent.includes('Pronto'), null, { timeout: 120000 });
    await ctx.setOffline(false);
  });

  await step('la versione ha tre cifre (x.y.z)', async () => {
    await p.click('#btnSettings'); await p.waitForSelector('#sName');
    const t = await p.textContent('#modals .sheet');
    ok(/Versione web \d+\.\d+\.\d+/.test(t), 'versione non trovata: ' + t.slice(-80));
    await p.evaluate(() => document.querySelectorAll('#modals .ov').forEach((o) => o.remove()));
  });

  const jpeg = Buffer.from(await makeSkewedJpeg(p), 'base64');
  await step('rilevamento bordi: foglio su sfondi e luci diverse', async () => {
    const res = await p.evaluate(async () => {
      const m = await import('./js/scan.js');
      const W = 480, H = 640, quad = [[.18, .1], [.82, .14], [.9, .88], [.1, .92]].map(([x, y]) => [x * W, y * H]);
      const cases = [['#2a2a2e', 1, 'scuro'], ['#2a2a2e', 0.3, 'poca luce'], ['#b07a3a', 1, 'legno'], ['#8a8a8a', 0.6, 'grigio'], ['#e1e4e6', 1, 'tavolo chiaro']];
      const out = [];
      for (const [bg, gain, name] of cases) {
        const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
        x.fillStyle = bg; x.fillRect(0, 0, W, H);
        x.fillStyle = '#f4f4f0'; x.beginPath(); quad.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); x.fill();
        x.fillStyle = '#222'; for (let i = 0; i < 24; i++) x.fillRect(110, 110 + i * 20, 220 + (i % 5) * 20, 3);
        if (gain < 1) { x.globalCompositeOperation = 'source-over'; x.fillStyle = `rgba(0,0,0,${1 - gain})`; x.fillRect(0, 0, W, H); }
        const q = m.detectQuad(c, 360);
        if (!q) { out.push([name, 0]); continue; }
        const d = q.map((pt, i) => Math.hypot(pt.x * W - quad[i][0], pt.y * H - quad[i][1])); out.push([name, Math.max(...d)]);
      }
      return out;
    });
    for (const [name, err] of res) ok(err > 0 && err < 30, `${name}: errore angoli ${Math.round(err)} px`);
  });

  await step('scansione: importa foto, ritaglio, documento', async () => {
    await p.click('#btn-import'); await p.waitForSelector('#modals .ov');
    const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#modals [data-a=scan]')]);
    await fc.setFiles({ name: 'skew.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await p.waitForSelector('#view-crop.active', { timeout: 30000 });
    await p.click('#crop-full');
    // trascinamento di un angolo col mouse, con testo selezionato: non deve partire il drag&drop del browser
    await p.evaluate(() => { window.__cancel = 0; document.querySelector('#crop-stage').addEventListener('pointercancel', () => window.__cancel++); const r = document.createRange(); r.selectNodeContents(document.querySelector('#view-crop')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
    const h = await p.locator('#view-crop .handle').first().boundingBox(), hx = h.x + h.width / 2, hy = h.y + h.height / 2;
    await p.mouse.move(hx, hy); await p.mouse.down(); for (let i = 1; i <= 10; i++) await p.mouse.move(hx + i * 6, hy + i * 6); await p.mouse.up();
    const h2 = await p.locator('#view-crop .handle').first().boundingBox();
    ok(await p.evaluate(() => window.__cancel) === 0 && Math.abs(h2.x - h.x - 60) < 4, 'angolo perso durante il trascinamento');
    await p.click('#crop-full'); await p.click('#crop-ok');
    await p.waitForSelector('#view-doc.active');
    await p.waitForFunction(() => document.querySelector('#page-busy').hidden, null, { timeout: 60000 });
    ok(await p.inputValue('#doc-name') === 'skew.jpg', 'nome con estensione nell\'editor: ' + await p.inputValue('#doc-name'));
  });

  await step('inclinazione automatica: rileva circa 4 gradi e poi resta stabile', async () => {
    await p.click('#t-adj'); await p.click('#adj-auto');
    await p.waitForFunction(() => document.querySelector('#loader').hidden, null, { timeout: 30000 });
    const v = +(await p.inputValue('#adj-skew'));
    ok(Math.abs(v - 4) <= 1, 'angolo rilevato ' + v);
    await p.waitForFunction(() => document.querySelector('#page-busy').hidden, null, { timeout: 60000 });
    await p.click('#adj-auto'); await p.waitForFunction(() => document.querySelector('#loader').hidden, null, { timeout: 30000 }); await wait(p, 400);
    ok(Math.abs(+(await p.inputValue('#adj-skew')) - v) <= 0.5, 'la seconda passata ha cambiato l\'angolo');
  });

  await step('pagine: duplica, sposta, elimina', async () => {
    await p.waitForFunction(() => document.querySelector('#page-busy').hidden, null, { timeout: 60000 });
    await p.click('#t-pages'); await p.click('[data-a=dup]'); await wait(p, 400);
    ok((await p.textContent('#page-num')).trim() === '2 / 2', 'duplicazione');
    await p.waitForFunction(() => document.querySelector('#page-busy').hidden, null, { timeout: 60000 });
    await p.click('#t-pages'); await p.click('[data-a=back]'); await wait(p, 400);
    ok((await p.textContent('#page-num')).trim() === '1 / 2', 'spostamento');
    p.once('dialog', (d) => d.accept()); await p.click('#t-del'); await wait(p, 400);
    ok((await p.textContent('#page-num')).trim() === '1 / 1', 'eliminazione');
    await p.waitForFunction(() => document.querySelector('#page-busy').hidden, null, { timeout: 60000 });
  });

  await step('modifiche veloci: anteprima subito, piena risoluzione in background', async () => {
    const dbPages = () => p.evaluate(() => new Promise((r) => { const q = indexedDB.open('scanfirma-scans'); q.onsuccess = () => { const st = q.result.objectStoreNames[0]; const g = q.result.transaction(st).objectStore(st).getAll(); g.onsuccess = () => r(g.result.map((d) => d.pages.map((x) => ({ processed: !!x.processed, bright: x.bright })))); }; }));
    await p.$eval('#adj-bright', (e) => { e.value = 40; e.dispatchEvent(new Event('input', { bubbles: true })); });
    ok((await p.$eval('#page-img', (e) => e.style.filter)).includes('brightness'), 'nessun feedback immediato');
    await p.waitForFunction(() => document.querySelector('#page-busy').hidden, null, { timeout: 15000 });
    await p.waitForFunction(async () => {
      const r = await new Promise((res) => { const q = indexedDB.open('scanfirma-scans'); q.onsuccess = () => { const st = q.result.objectStoreNames[0]; const g = q.result.transaction(st).objectStore(st).getAll(); g.onsuccess = () => res(g.result); }; });
      return r.length && r[0].pages.every((x) => x.processed && x.bright === 40);
    }, null, { timeout: 20000, polling: 500 });
    await p.$eval('#adj-contrast', (e) => { e.value = 30; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await p.click('#adj-reset'); await wait(p, 400);
    for (const id of ['#adj-bright', '#adj-contrast', '#adj-skew']) ok(+(await p.inputValue(id)) === 0, 'non riportato al predefinito: ' + id);
    await p.waitForFunction(() => document.querySelector('#page-busy').hidden, null, { timeout: 15000 }); await wait(p, 400);
  });

  await step('firma: testo + firma disegnata, PDF valido', async () => {
    await p.click('#t-sign'); await p.waitForSelector('#view-editor.active', { timeout: 60000 }); await wait(p, 1200);
    const box = await p.locator('#pagesIn .pw .layer').first().boundingBox();
    await p.mouse.click(box.x + box.width * .3, box.y + box.height * .2);
    await p.waitForSelector('#modals .ov'); await p.click('#modals [data-t=text]');
    await p.waitForSelector('#askIn'); await p.fill('#askIn', 'Mario Rossi'); await p.click('#modals [data-a=ok]');
    await p.waitForSelector('.it.tx');
    await p.mouse.click(box.x + box.width * .45, box.y + box.height * .8);
    await p.evaluate(() => { Element.prototype.requestFullscreen = () => new Promise(() => {}); });   // come Electron: nessuna risposta
    await p.waitForSelector('#modals .ov'); await p.click('#modals [data-t=sign]'); await p.waitForSelector('.padfs');
    const pad = await p.locator('#pad').boundingBox();
    await p.mouse.move(pad.x + 40, pad.y + pad.height * .6); await p.mouse.down();
    for (let i = 0; i < 30; i++) await p.mouse.move(pad.x + 40 + i * 8, pad.y + pad.height * .6 + Math.sin(i / 2) * 30);
    await p.mouse.up(); await p.click('.padfs [data-a=ok]'); await p.waitForSelector('.it:not(.tx)');
    await p.click('#edDone'); await p.waitForSelector('#modals .ov'); await p.click('#modals [data-a=ok]');
    await p.waitForSelector('#view-done.active', { timeout: 60000 });
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#dnDl')]);
    const f = await dl.path(); const head = fs.readFileSync(f).subarray(0, 5).toString();
    ok(head === '%PDF-', 'il file scaricato non e\' un PDF');
    await p.click('#dnBack'); await p.waitForSelector('#view-home.active');
  });

  await step('import PDF e apertura nell\'editor', async () => {
    const pdf = Buffer.from(await makePdf(p), 'base64');
    await p.click('.home-tab[data-tab=sign]');
    await p.click('#btn-import'); await p.waitForSelector('#modals .ov');
    const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#modals [data-a=sign]')]);
    await fc.setFiles({ name: 'prova.pdf', mimeType: 'application/pdf', buffer: pdf });
    await p.waitForSelector('#view-editor.active', { timeout: 30000 });
    ok(await p.locator('#pagesIn .pw').count() === 1, 'pagine PDF');
    await p.click('#edBack'); await p.waitForSelector('#view-home.active'); await p.waitForSelector('.doc');
  });

  await step('lista: ordinamento per nome', async () => {
    await p.selectOption('#sortSel', 'name'); await wait(p, 300);
    const t = await p.$$eval('.doc .t', (a) => a.map((x) => x.textContent));
    const sorted = [...t].sort((a, b) => a.localeCompare(b, 'it', { numeric: true, sensitivity: 'base' }));
    ok(JSON.stringify(t) === JSON.stringify(sorted), 'ordine: ' + t.join(' | '));
    await p.selectOption('#sortSel', 'recent');
  });

  await step('lista da firmare: swipe sinistra duplica, long press seleziona (duplica/elimina in blocco), dettagli', async () => {
    await wait(p, 500); await p.waitForSelector('.doc .t', { state: 'visible' });   // la lista si ridisegna dopo il cambio di ordinamento
    const cdp = await ctx.newCDPSession(p);
    const touch = async (x, y, moves, hold) => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      for (const [mx, my] of moves) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: mx, y: my, id: 1 }] });
      await wait(p, hold || 50);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const pos = async (i) => { const r = await p.locator('.doc .t').nth(i).boundingBox(); return { x: r.x + 30, y: r.y + 5 }; };
    const n0 = await p.locator('.doc').count(); ok(n0 >= 2, 'servono almeno 2 documenti');
    // swipe a sinistra: chiede il nome e crea la copia
    let { x, y } = await pos(0);
    await touch(x + 150, y, [[x + 100, y], [x + 40, y], [x - 20, y], [x - 60, y]]);
    await p.waitForSelector('#askIn', { timeout: 3000 }); ok((await p.inputValue('#askIn')).endsWith('(copia)'), 'nome copia');
    await p.click('#modals [data-a=ok]'); await wait(p, 500);
    ok(await p.locator('.doc').count() === n0 + 1, 'copia da swipe non creata');
    // un piccolo trascinamento non duplica
    ({ x, y } = await pos(0));
    await touch(x + 100, y, [[x + 80, y]]); await wait(p, 200);
    ok(await p.locator('#askIn').count() === 0, 'swipe troppo corto');
    // long press: seleziona e attiva la selezione multipla
    ({ x, y } = await pos(0)); await touch(x, y, [], 800);
    await p.waitForSelector('#selBar:not([hidden])', { timeout: 2000 });
    ok((await p.textContent('#selBar .cnt')).startsWith('1 '), 'conteggio 1');
    ok(await p.locator('.doc.sel').count() === 1, 'card selezionata');
    await p.locator('.doc .t').nth(1).tap(); ok((await p.textContent('#selBar .cnt')).startsWith('2 '), 'tocco aggiunge alla selezione');
    ok(await p.locator('#view-editor.active').count() === 0, 'in selezione il tocco non apre');
    await p.click('#selBar [data-s=dup]'); await wait(p, 600);
    ok(await p.locator('.doc').count() === n0 + 3, 'duplicazione multipla');
    ok(await p.locator('#askIn').count() === 0, 'nessuna richiesta di nome');
    ok(await p.locator('#selBar').isHidden(), 'selezione chiusa dopo il duplicato');
    const names = await p.$$eval('.doc .t', (a) => a.map((q) => q.textContent)); ok(new Set(names).size === names.length, 'nomi duplicati: ' + names.join('|'));
    // selezione + elimina
    ({ x, y } = await pos(0)); await touch(x, y, [], 800); await p.waitForSelector('#selBar:not([hidden])');
    await p.click('#selBar [data-s=del]'); await p.waitForSelector('#modals [data-a=ok]'); await p.click('#modals [data-a=ok]'); await wait(p, 500);
    ok(await p.locator('.doc').count() === n0 + 2, 'eliminazione multipla');
    // annulla selezione
    ({ x, y } = await pos(0)); await touch(x, y, [], 800); await p.click('#selBar [data-s=cancel]');
    ok(await p.locator('#selBar').isHidden() && await p.locator('.doc.sel').count() === 0, 'annulla selezione');
    // dettagli dal menu
    await p.locator('.doc [data-m]').first().click(); await p.waitForSelector('#modals [data-a=info]'); await p.click('#modals [data-a=info]');
    await p.waitForSelector('#modals .dt');
    const t = await p.textContent('#modals .dt');
    ok(/Nome file.*\.pdf/.test(t) && /Dimensione.*(KB|MB|byte)/.test(t) && /Creato/.test(t) && /Ultima modifica/.test(t), 'dettagli: ' + t);
    await p.click('#modals [data-a=ok]');
    // tocco breve apre
    await p.tap('.doc .t >> nth=0'); await p.waitForSelector('#view-editor.active'); await p.click('#edBack'); await p.waitForSelector('#view-home.active');
  });

  await step('protezione: blocca modifica ed eliminazione (menu, selezione multipla, scansioni)', async () => {
    await p.click('.home-tab[data-tab=sign]'); await p.waitForSelector('.doc .t', { state: 'visible' }); await wait(p, 300);
    const cdp = await ctx.newCDPSession(p);
    const longPress = async (sel) => { const r = await p.locator(sel).first().boundingBox();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: r.x + 30, y: r.y + 5, id: 1 }] }); await wait(p, 800);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };
    const n0 = await p.locator('.doc').count();
    await p.locator('.doc [data-m]').first().click(); await p.click('#modals [data-a=lock]'); await wait(p, 400);
    ok(await p.locator('.doc.locked').count() === 1, 'lucchetto nella lista');
    await p.locator('.doc [data-m]').first().click(); await p.waitForSelector('#modals [data-a=info]');
    ok(await p.locator('#modals [data-a=del], #modals [data-a=ren]').count() === 0, 'menu senza elimina/rinomina');
    await p.evaluate(() => document.querySelector('#modals .ov:last-child')._close());
    // selezione: il protetto non viene eliminato
    await longPress('.doc .t'); await p.click('#selBar [data-s=del]'); await wait(p, 400);
    ok(await p.locator('.doc').count() === n0 && await p.locator('#modals [data-a=ok]').count() === 0, 'protetto eliminato');
    ok((await p.textContent('#selBar [data-s=lock]')).includes('Sblocca'), 'Sblocca');
    await p.click('#selBar [data-s=cancel]');
    // editor in sola lettura
    await p.tap('.doc .t >> nth=0'); await p.waitForSelector('#view-editor.active, #view-done.active');
    if (await p.locator('#view-editor.active').count()) {
      ok(await p.locator('#ed-lock').isVisible() && await p.locator('#edDone').isHidden(), 'editor protetto');
      await p.waitForSelector('.pw .layer'); await p.locator('.pw .layer').first().click({ position: { x: 40, y: 40 }, force: true }); await wait(p, 200);
      ok(await p.locator('#modals [data-t]').count() === 0, 'inserimento non bloccato');
      await p.click('#ed-unlock'); await wait(p, 200); ok(await p.locator('#edDone').isVisible(), 'sbloccato');
      await p.click('#edBack');
    } else { ok(await p.locator('#dnEdit').isHidden(), 'modifica nascosta'); await p.click('#dnBack'); }
    await p.waitForSelector('#view-home.active');
    // selezione multipla: proteggi e sblocca
    await longPress('.doc .t'); await p.locator('.doc .t').nth(1).tap();
    const was = await p.textContent('#selBar [data-s=lock]'); ok(was.includes('Proteggi'), 'Proteggi: ' + was);
    await p.click('#selBar [data-s=lock]'); await wait(p, 500); ok(await p.locator('.doc.locked').count() === 2, 'due protetti');
    await longPress('.doc .t'); await p.locator('.doc .t').nth(1).tap(); await p.click('#selBar [data-s=lock]'); await wait(p, 500);
    ok(await p.locator('.doc.locked').count() === 0, 'sbloccati');
    // scansioni
    await p.click('.home-tab[data-tab=scan]'); await p.waitForSelector('.doc-card');
    await longPress('.doc-card'); await p.click('#scSelBar [data-s=lock]'); await wait(p, 500);
    ok(await p.locator('.doc-card.locked').count() === 1 && await p.locator('.doc-card.locked .del').isHidden(), 'scansione protetta');
    await p.locator('.doc-card.locked').tap(); await p.waitForSelector('#view-doc.active');
    ok(await p.locator('#doc-lock').isVisible() && await p.locator('#t-del').isHidden() && await p.locator('#t-crop').isHidden() && await p.locator('#filters').isHidden(), 'strumenti nascosti');
    ok(await p.getAttribute('#doc-name', 'readonly') !== null, 'nome in sola lettura');
    await p.click('#doc-unlock'); await wait(p, 300); ok(await p.locator('#t-del').isVisible(), 'sbloccata');
    await p.click('#doc-back'); await p.waitForSelector('#view-home.active'); await wait(p, 400);
    ok(await p.locator('.doc-card.locked').count() === 0, 'protezione rimossa');
    await p.click('.home-tab[data-tab=sign]');
  });

  await step('scansioni: long press seleziona, elimina in blocco', async () => {
    await p.click('.home-tab[data-tab=scan]'); await wait(p, 600); await p.waitForSelector('.doc-card');
    const cdp = await ctx.newCDPSession(p);
    const n0 = await p.locator('.doc-card').count();
    const r = await p.locator('.doc-card').first().boundingBox();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: r.x + 30, y: r.y + 30, id: 1 }] }); await wait(p, 800);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await p.waitForSelector('#scSelBar:not([hidden])'); ok(await p.locator('.doc-card.sel').count() === 1, 'scansione selezionata');
    ok(await p.locator('#view-doc.active').count() === 0, 'la selezione non apre la scansione');
    await p.click('#scSelBar [data-s=del]'); await p.waitForSelector('#modals [data-a=ok]'); await p.click('#modals [data-a=ok]'); await wait(p, 500);
    ok(await p.locator('.doc-card').count() === n0 - 1, 'scansione non eliminata'); ok(await p.locator('#scSelBar').isHidden(), 'barra ancora visibile');
    await p.click('.home-tab[data-tab=sign]');
  });

  await step('testi salvati: categorie, filtro, riordino', async () => {
    await p.click('#btnSettings'); await p.waitForSelector('#sName'); await p.click('[data-a=snips]'); await p.waitForSelector('[data-a=new]');
    const add = async (l, t, c) => { await p.click('[data-a=new]'); for (const v of [l, t, c]) { await p.waitForSelector('#askIn'); await p.fill('#askIn', v); await p.click('#modals .ov:last-child [data-a=ok]'); } await wait(p, 200); };
    await add('Codice fiscale', 'RSSMRA80A01H501U', 'Anagrafici'); await add('Telefono', '3331234567', 'Contatti'); await add('Nascita', '01/01/1980', 'Anagrafici');
    await p.click('.chips button[data-c="Contatti"]');
    ok(JSON.stringify(await p.$$eval('.snip b', (a) => a.map((x) => x.textContent))) === '["Telefono"]', 'filtro categoria');
    await p.click('.chips button[data-c=""]'); await p.click('.snip [data-a=dn]'); await wait(p, 300);
    ok((await p.$$eval('.snip b', (a) => a.map((x) => x.textContent)))[0] === 'Telefono', 'riordino');
    await p.click('#modals [data-a=close]');
  });

  await step('diagnostica: prova di velocita nelle impostazioni', async () => {
    await p.click('[data-a=diag]');
    await p.waitForSelector('#dgT');
    await p.click('#modals [data-a=run]');
    await p.waitForFunction(() => /Fatto|Errore/.test(document.querySelector('#dgN').textContent), null, { timeout: 60000 });
    const txt = await p.textContent('#dgN'); ok(txt === 'Fatto.', 'prova: ' + txt);
    const t = await p.textContent('#dgT'); ok(/raddrizza A4/.test(t) && /Motore OpenCV/.test(t), 'righe diagnostica');
    await p.evaluate(() => document.querySelector('#modals .ov:last-child')._close());
  });

  await step('backup: esporta, cancella tutto, importa', async () => {
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-a=bkexp]')]);
    const file = path.join(require('os').tmpdir(), 'scanfirma-e2e-backup.json'); await dl.saveAs(file);
    const bk = JSON.parse(fs.readFileSync(file, 'utf8')); ok(bk.app === 'scanfirma' && bk.settings.snippets.length === 3, 'contenuto backup');
    await p.evaluate(() => new Promise((r) => { const q = indexedDB.deleteDatabase('scanfirma-signs'); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
    await p.reload(); await p.waitForFunction(() => document.querySelector('#cv-status').textContent.includes('Pronto'), null, { timeout: 120000 });
    await p.click('#btnSettings'); await p.waitForSelector('#sName');
    ok((await p.textContent('[data-a=snips]')).includes('(0)'), 'dati non cancellati');
    const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('[data-a=bkimp]')]); await fc.setFiles(file);
    await wait(p, 700); await p.waitForSelector('#sName');
    ok((await p.textContent('[data-a=snips]')).includes('(3)'), 'testi non ripristinati');
  });

  // ---- computer (senza touch): niente fotocamera, si importano file esistenti
  const dctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  const d = await dctx.newPage();
  d.on('pageerror', (e) => errs.push('desktop pageerror: ' + e.message));
  await step('computer: nessuna fotocamera, importa ed esporta', async () => {
    await d.goto(base); await d.waitForFunction(() => document.querySelector('#cv-status').textContent.includes('Pronto'), null, { timeout: 120000 });
    ok(await d.evaluate(() => document.body.classList.contains('nocam')), 'modalita senza fotocamera non attiva');
    ok(!(await d.isVisible('#btn-scan')), 'il pulsante Scansiona e\' visibile');
    await d.click('#btn-import'); await d.waitForSelector('#modals .ov');
    const [fc] = await Promise.all([d.waitForEvent('filechooser'), d.click('#modals [data-a=scan]')]);
    await fc.setFiles({ name: 'skew.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await d.waitForSelector('#view-crop.active', { timeout: 30000 }); await d.click('#crop-ok'); await d.waitForSelector('#view-doc.active');
    await d.waitForFunction(() => document.querySelector('#page-busy').hidden, null, { timeout: 60000 });
    const [fc2] = await Promise.all([d.waitForEvent('filechooser'), d.click('#t-add')]);   // "Aggiungi" apre la scelta file, non la fotocamera
    await fc2.setFiles({ name: 'skew2.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await d.waitForSelector('#view-crop.active', { timeout: 30000 }); await d.click('#crop-ok'); await d.waitForSelector('#view-doc.active');
    ok((await d.textContent('#page-num')).trim() === '2 / 2', 'seconda pagina non aggiunta');
    ok(await d.locator('#view-camera.active').count() === 0, 'la fotocamera si e\' aperta');
  });
  await step('computer: la fotocamera si puo\' riattivare dalle impostazioni', async () => {
    await d.click('#doc-back').catch(() => {}); await d.waitForSelector('#view-home.active');
    await d.click('#btnSettings'); await d.waitForSelector('[data-a=cam]');
    ok((await d.textContent('[data-a=cam]')).includes('disattivata'), 'stato iniziale');
    await d.click('[data-a=cam]'); await d.waitForSelector('[data-a=cam]');
    ok((await d.textContent('[data-a=cam]')).includes('Fotocamera: attiva'), 'stato dopo il tocco');
    ok(await d.isVisible('#btn-scan').catch(() => false) || !(await d.evaluate(() => document.body.classList.contains('nocam'))), 'fotocamera non riattivata');
  });

  await browser.close(); server.close();
  const failed = results.filter((r) => !r[1]).length;
  if (errs.length) console.log('\nErrori in console:\n  ' + [...new Set(errs)].join('\n  '));
  console.log(`\n${results.length - failed}/${results.length} test superati` + (errs.length ? ` (con ${errs.length} errori in console)` : ''));
  process.exit(failed || errs.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
