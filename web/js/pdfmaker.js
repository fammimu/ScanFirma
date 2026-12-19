// Generatore PDF minimale: una pagina per immagine JPEG (DCTDecode), nessuna dipendenza.
// pages: [{ jpeg: Uint8Array, width: px, height: px }]
// opts: { pageSize: 'fit' | 'a4', margin: pt, title: string }
export function buildPdf(pages, opts = {}) {
  const pageSize = opts.pageSize || 'fit';
  const margin = opts.margin ?? (pageSize === 'a4' ? 18 : 0);
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let pos = 0;

  const push = (data) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(bytes);
    pos += bytes.length;
  };

  const nPages = pages.length;
  // Numerazione oggetti: 1 catalogo, 2 albero pagine, 3 info, poi 3 oggetti per pagina
  const pageObj = (i) => 4 + i * 3;
  const contentObj = (i) => 5 + i * 3;
  const imageObj = (i) => 6 + i * 3;
  const total = 3 + nPages * 3;

  const beginObj = (n) => { offsets[n] = pos; push(`${n} 0 obj\n`); };
  const endObj = () => push('\nendobj\n');

  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  beginObj(1); push('<< /Type /Catalog /Pages 2 0 R >>'); endObj();

  const kids = pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ');
  beginObj(2); push(`<< /Type /Pages /Kids [${kids}] /Count ${nPages} >>`); endObj();

  const title = pdfString(opts.title || 'Documento');
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const date = `D:${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  beginObj(3); push(`<< /Title ${title} /Producer (Scansio PWA) /CreationDate (${date}) >>`); endObj();

  pages.forEach((pg, i) => {
    let pw, ph;
    const landscape = pg.width > pg.height;
    if (pageSize === 'a4') {
      pw = landscape ? 841.89 : 595.28;
      ph = landscape ? 595.28 : 841.89;
    } else {
      // larghezza A4, altezza proporzionale all'immagine
      if (landscape) { ph = 595.28; pw = ph * pg.width / pg.height; }
      else { pw = 595.28; ph = pw * pg.height / pg.width; }
    }
    const availW = pw - margin * 2;
    const availH = ph - margin * 2;
    const s = Math.min(availW / pg.width, availH / pg.height);
    const dw = pg.width * s;
    const dh = pg.height * s;
    const x = (pw - dw) / 2;
    const y = (ph - dh) / 2;

    beginObj(pageObj(i));
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(pw)} ${f(ph)}] /Resources << /XObject << /Im${i} ${imageObj(i)} 0 R >> /ProcSet [/PDF /ImageC /ImageB] >> /Contents ${contentObj(i)} 0 R >>`);
    endObj();

    const stream = `q ${f(dw)} 0 0 ${f(dh)} ${f(x)} ${f(y)} cm /Im${i} Do Q`;
    beginObj(contentObj(i));
    push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    endObj();

    const cs = pg.gray ? '/DeviceGray' : '/DeviceRGB';
    beginObj(imageObj(i));
    push(`<< /Type /XObject /Subtype /Image /Width ${pg.width} /Height ${pg.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpeg.length} >>\nstream\n`);
    push(pg.jpeg);
    push('\nendstream');
    endObj();
  });

  const xrefPos = pos;
  let xref = `xref\n0 ${total + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= total; n++) xref += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  push(xref);
  push(`trailer\n<< /Size ${total + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  return new Blob(chunks, { type: 'application/pdf' });
}

function f(n) { return (Math.round(n * 100) / 100).toString(); }

function pdfString(s) {
  // stringa esadecimale UTF-16BE con BOM: gestisce accenti e caratteri speciali
  let hex = 'FEFF';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (cp > 0xffff) {
      const v = cp - 0x10000;
      hex += (0xd800 + (v >> 10)).toString(16).padStart(4, '0');
      hex += (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, '0');
    } else hex += cp.toString(16).padStart(4, '0');
  }
  return `<${hex.toUpperCase()}>`;
}
