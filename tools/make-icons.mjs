// One-off generator for the app icons: node tools/make-icons.mjs
// Draws a 16x16 pixel-art wobbly brush stroke and scales it up with hard edges.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const BG = [0xf4, 0xf6, 0xfb], DOT = [0xcf, 0xd5, 0xe4], INK = [0x2b, 0x28, 0x40], ACC = [0x7a, 0x5c, 0xf0], SOFT = [0xb9, 0xa8, 0xf7];

// 16x16 art: wobble path across the middle (kept inside the central 10x10 so it survives a maskable crop).
const art = Array.from({ length: 16 }, () => Array(16).fill(null));
const ys = [8, 7, 6, 6, 7, 9, 10, 10, 9, 7, 6, 6]; // x = 2..13
ys.forEach((y, i) => {
  const x = i + 2;
  art[y + 1][x] = SOFT; // soft shadow underneath
  art[y][x] = ACC;
  art[y - 1][x] = ACC;
});
art[ys[0] + 1][2] = INK; art[ys[0]][2] = INK; art[ys[0] - 1][2] = INK; // brush tip
[[4, 4], [11, 12], [12, 3], [3, 12]].forEach(([x, y]) => { art[y][x] = DOT; }); // paper dots

function crc32(buf) {
  let c, crc = ~0;
  for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return ~crc >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rounded) {
  const cell = size / 16, r = rounded ? size * 0.2 : 0;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let a = 255;
      if (r) {
        const dx = Math.max(r - x - 0.5, x + 0.5 - (size - r), 0), dy = Math.max(r - y - 0.5, y + 0.5 - (size - r), 0);
        const d = Math.hypot(dx, dy); a = d <= r - 1 ? 255 : d >= r ? 0 : Math.round((r - d) * 255);
      }
      const c = art[Math.floor(y / cell)][Math.floor(x / cell)] ?? BG;
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
writeFileSync('public/icons/icon-192.png', png(192, true));
writeFileSync('public/icons/icon-512.png', png(512, true));
writeFileSync('public/icons/icon-maskable-512.png', png(512, false));
