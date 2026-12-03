// Renders the app icon to PNG without any dependencies (supersampled shapes + a tiny PNG encoder).
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const INK = [15, 24, 40], MARK = [255, 225, 77];
function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
function distSeg(px, py, ax, ay, bx, by) { const dx = bx - ax, dy = by - ay; const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))); return Math.hypot(px - ax - t * dx, py - ay - t * dy); }
function render(size, { maskable = false } = {}) {
  const S = 4, buf = Buffer.alloc(size * size * 4);
  // Design space 32x32 (same as icon.svg). Maskable icons get a full-bleed square and a smaller mark.
  const scale = size / 32;
  const inset = maskable ? 0 : 1, radius = maskable ? 0 : 8;
  const k = maskable ? 0.72 : 1, cx = 16, cy = 16;
  const P = [[20.5, 9.5], [12, 16], [20.5, 22.5]].map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]);
  const strokeHalf = 1.8 * k;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let bg = 0, fg = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const u = (x + (sx + 0.5) / S) / scale, v = (y + (sy + 0.5) / S) / scale;
      // rounded rect
      const qx = Math.max(Math.abs(u - 16) - (15 - inset + 1 - radius) + (maskable ? 0 : 0), 0);
      const lo = inset, hi = 32 - inset;
      let inRect;
      if (maskable) inRect = true;
      else {
        const rx = Math.max(lo + radius - u, 0, u - (hi - radius)), ry = Math.max(lo + radius - v, 0, v - (hi - radius));
        inRect = u >= lo && u <= hi && v >= lo && v <= hi && Math.hypot(rx, ry) <= radius;
      }
      void qx;
      if (inRect) {
        bg++;
        const d = Math.min(distSeg(u, v, ...P[0], ...P[1]), distSeg(u, v, ...P[1], ...P[2]));
        if (d <= strokeHalf) fg++;
      }
    }
    const n = S * S, i = (y * size + x) * 4;
    const a = bg / n, f = bg ? fg / bg : 0;
    for (let c = 0; c < 3; c++) buf[i + c] = Math.round(INK[c] * (1 - f) + MARK[c] * f);
    buf[i + 3] = Math.round(a * 255);
  }
  return png(size, size, buf);
}
writeFileSync('icon-192.png', render(192));
writeFileSync('icon-512.png', render(512));
writeFileSync('icon-maskable-512.png', render(512, { maskable: true }));
console.log('icons written');
