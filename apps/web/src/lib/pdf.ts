// Read the text out of a PDF statement, in the browser. Nothing is uploaded until you confirm, and the
// password (Indian e-statements are usually locked with one) never leaves this page.
// pdf.js is large, so it's only loaded when someone actually picks a PDF.

export class PdfPasswordError extends Error {
  constructor(readonly wrong: boolean) {
    super(wrong ? 'That password didn’t open it.' : 'This PDF is locked with a password.');
  }
}

interface Item { str: string; x: number; y: number; w: number; h: number }

/** Rebuild the page's lines from positioned text: same baseline = same line, left to right. */
export function linesFromItems(items: Item[]): string[] {
  const rows: { y: number; h: number; items: Item[] }[] = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const row = rows.find((r) => Math.abs(r.y - it.y) <= Math.max(2, Math.min(r.h, it.h || r.h) * 0.45));
    if (row) row.items.push(it);
    else rows.push({ y: it.y, h: it.h || 10, items: [it] });
  }
  rows.sort((a, b) => b.y - a.y); // PDF y grows upwards
  return rows.map((r) => {
    r.items.sort((a, b) => a.x - b.x);
    let out = '';
    let end = -Infinity;
    for (const it of r.items) {
      const gap = it.x - end;
      // A wide gap is a column break: keep it visible so amounts don't run into descriptions.
      if (out) out += gap > (it.h || 10) * 1.2 ? '   ' : gap > 0.5 ? ' ' : '';
      out += it.str;
      end = it.x + it.w;
    }
    return out.replace(/\s+$/, '');
  });
}

export async function pdfText(data: ArrayBuffer, password?: string): Promise<{ text: string; pages: number }> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(data), password, disableFontFace: true });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    const err = e as { name?: string; code?: number };
    if (err?.name === 'PasswordException') throw new PdfPasswordError(err.code === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
    if (err?.name === 'InvalidPDFException') throw new Error('That file isn’t a readable PDF.');
    throw e;
  }
  try {
    const out: string[] = [];
    for (let p = 1; p <= Math.min(doc.numPages, 200); p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items: Item[] = [];
      for (const it of content.items) {
        if (!('str' in it)) continue;
        items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height || Math.abs(it.transform[3]) });
      }
      out.push(...linesFromItems(items));
      page.cleanup();
    }
    return { text: out.join('\n'), pages: doc.numPages };
  } finally {
    void task.destroy();
  }
}
