// Read the text out of a PDF statement, on this device, using a bundled copy of Mozilla's pdf.js.
// Rows are rebuilt from text positions so "date  description  amount" come out as one line.

let libPromise = null;

async function loadLib() {
  if (globalThis.__pbLoadPdfjs) return globalThis.__pbLoadPdfjs(); // single-file build provides this
  const lib = await import(new URL('../vendor/pdf.min.mjs', import.meta.url).href);
  lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
  return lib;
}

export class PdfError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** @returns {Promise<string>} the text, one visual line per line */
export async function pdfToText(arrayBuffer, { password } = {}) {
  libPromise = libPromise || loadLib();
  const lib = await libPromise;
  let doc;
  try {
    doc = await lib.getDocument({ data: new Uint8Array(arrayBuffer), password, isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') throw new PdfError('password', 'This PDF is password-protected.');
    throw new PdfError('read', 'This file could not be read as a PDF.');
  }
  const out = [];
  let chars = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows = [];
    for (const it of content.items) {
      if (!it.str || !it.str.trim()) continue;
      const x = it.transform[4], y = it.transform[5];
      let row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
      if (!row) { row = { y, parts: [] }; rows.push(row); }
      row.parts.push({ x, w: it.width || 0, s: it.str });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.parts.sort((a, b) => a.x - b.x);
      let line = '', end = null;
      for (const part of r.parts) {
        if (end !== null) line += part.x - end > 12 ? '   ' : part.x - end > 1.5 ? ' ' : '';
        line += part.s;
        end = part.x + part.w;
      }
      chars += line.length;
      out.push(line);
    }
    page.cleanup();
  }
  await doc.destroy();
  if (chars < 40) throw new PdfError('scanned', 'This PDF has no readable text (it is probably a scanned image).');
  return out.join('\n');
}
