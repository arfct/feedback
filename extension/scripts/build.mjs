// Bundles the two scripts Chrome injects into pages (they cannot be ES modules) into
// build/. The service worker and the extension pages load src/ directly as modules.
// Also draws the toolbar icons into icons/ when they are missing.

import { build } from "esbuild";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

await build({
  entryPoints: { overlay: join(root, "src/overlay/main.js"), recorder: join(root, "src/recorder.js") },
  outdir: join(root, "build"),
  bundle: true,
  format: "iife",
  target: "chrome116",
  legalComments: "none",
  logLevel: "warning",
});

// ---- icons: the widget's dark rounded square with a white speech bubble.

/** @param {number} n */
function crcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}
const CRC = crcTable();
/** @param {Buffer} buf */
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** @param {string} type @param {Buffer} data */
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** @param {number} size @param {(x: number, y: number) => [number, number, number, number]} pixel */
function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) raw.set(pixel(x, y), y * (size * 4 + 1) + 1 + x * 4);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head[8] = 8;
  head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** Coverage of a pixel by a shape, by 4x4 supersampling. @param {number} x @param {number} y @param {(u: number, v: number) => boolean} inside */
function cover(x, y, inside) {
  let hit = 0;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (inside(x + (i + 0.5) / 4, y + (j + 0.5) / 4)) hit++;
  return hit / 16;
}
/** @param {number} u @param {number} v @param {number} x0 @param {number} y0 @param {number} x1 @param {number} y1 @param {number} r */
function inRounded(u, v, x0, y0, x1, y1, r) {
  if (u < x0 || u > x1 || v < y0 || v > y1) return false;
  const cx = Math.min(Math.max(u, x0 + r), x1 - r);
  const cy = Math.min(Math.max(v, y0 + r), y1 - r);
  return (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
}
const iconDir = join(root, "icons");
mkdirSync(iconDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const file = join(iconDir, `${size}.png`);
  if (existsSync(file)) continue;
  const s = size;
  writeFileSync(file, png(s, (x, y) => {
    const tile = cover(x, y, (u, v) => inRounded(u, v, 0, 0, s, s, s * 0.22));
    const bubble = cover(x, y, (u, v) =>
      inRounded(u, v, s * 0.2, s * 0.24, s * 0.8, s * 0.66, s * 0.1) ||
      // the tail
      (v >= s * 0.64 && v <= s * 0.8 && u >= s * 0.3 && u <= s * 0.3 + (s * 0.8 - v) * 0.9));
    const ink = bubble * 255 + (1 - bubble) * 29;
    return [Math.round(ink), Math.round(bubble * 255 + (1 - bubble) * 29), Math.round(bubble * 255 + (1 - bubble) * 31), Math.round(tile * 255)];
  }));
}
