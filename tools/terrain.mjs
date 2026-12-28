// Procedural hillshaded valley, v2: domain-warped ridged fractal (dendritic ridges), no blur, two-light hillshade → PNG (no deps).
import { writeFileSync } from 'node:fs'; import { deflateSync } from 'node:zlib';
const W = +process.argv[2] || 1600, H = +process.argv[3] || 1000, out = process.argv[4] || 'terrain2.png';
let seed = +process.argv[5] || 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const G = 256, grad = Array.from({ length: G * G }, () => rnd() * Math.PI * 2);
const g = (ix, iy, x, y) => { const a = grad[((iy & 255) * G + (ix & 255))]; return (x - ix) * Math.cos(a) + (y - iy) * Math.sin(a); };
const f = (t) => t * t * t * (t * (t * 6 - 15) + 10);
function perlin(x, y) { const x0 = Math.floor(x), y0 = Math.floor(y), u = f(x - x0), v = f(y - y0);
  const a = g(x0, y0, x, y) + u * (g(x0 + 1, y0, x, y) - g(x0, y0, x, y));
  const b = g(x0, y0 + 1, x, y) + u * (g(x0 + 1, y0 + 1, x, y) - g(x0, y0 + 1, x, y)); return a + v * (b - a); }
const fbm = (x, y, o) => { let s = 0, a = 0.5, fr = 1; for (let i = 0; i < o; i++) { s += a * perlin(x * fr, y * fr); a *= 0.5; fr *= 2.03; } return s; };
function ridged(x, y) { let h = 0, amp = 0.55, fr = 1, w = 1; // each octave is weighted by the one before, so detail collects on ridges
  for (let o = 0; o < 9; o++) { let n = 1 - Math.min(1, Math.abs(perlin(x * fr + o * 17.3, y * fr - o * 9.1)) * 1.45); n *= n * w; w = Math.min(1, n * 1.8); h += n * amp; amp *= 0.5; fr *= 2.07; } return h; }
const riverY = (x) => 0.56 + 0.09 * Math.sin(x * 3.6 + 0.6) + 0.035 * Math.sin(x * 9.5 + 1.2);
function height(x, y) { const wx = x + 0.22 * fbm(x * 1.3 + 5.2, y * 1.3 + 1.3, 4), wy = y + 0.22 * fbm(x * 1.3 - 3.7, y * 1.3 + 8.1, 4);
  const d = Math.abs(wy - riverY(wx)), t = Math.min(1, d * 3.2), open = t * t * (3 - 2 * t); // valley floor flattens the relief
  return ridged(wx * 2.2, wy * 2.2) * (0.1 + 0.9 * open) + 0.16 * open + 0.03 * fbm(x * 30, y * 30, 3) * open; }
const hm = new Float32Array(W * H), rd = new Float32Array(W * H); let lo = 1e9, hi = -1e9;
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const x = i / W * 1.6, y = j / H; const v = height(x, y); hm[j * W + i] = v; lo = Math.min(lo, v); hi = Math.max(hi, v);
  const wx = x + 0.22 * fbm(x * 1.3 + 5.2, y * 1.3 + 1.3, 4), wy = y + 0.22 * fbm(x * 1.3 - 3.7, y * 1.3 + 8.1, 4); rd[j * W + i] = Math.abs(wy - riverY(wx)); }
const px = Buffer.alloc((W * 3 + 1) * H), Z = W * 0.9, at = (i, j) => hm[Math.max(0, Math.min(H - 1, j)) * W + Math.max(0, Math.min(W - 1, i))];
for (let j = 0; j < H; j++) { px[j * (W * 3 + 1)] = 0; for (let i = 0; i < W; i++) {
  const k = j * W + i, h = (hm[k] - lo) / (hi - lo), d = rd[k];
  const dx = (at(i + 1, j) - at(i - 1, j)) * Z / 2, dy = (at(i, j + 1) - at(i, j - 1)) * Z / 2, inv = 1 / Math.sqrt(1 + dx * dx + dy * dy);
  const key = (-dx * 0.62 - dy * 0.62 + 0.48) * inv, fill = (dx * 0.5 - dy * 0.2 + 0.7) * inv; // NW key light, soft E fill
  const shade = Math.max(0, Math.min(1, 0.1 + 0.8 * Math.max(0, key) + 0.12 * Math.max(0, fill)));
  const vig = 1 - 0.5 * Math.min(1, Math.hypot(i / W - 0.5, j / H - 0.5) * 1.45);
  let v = (6 + Math.pow(shade, 1.25) * 215 * (0.5 + 0.65 * h)) * vig, r = v * 1.0, gr = v * 1.0, b = v * 0.98;
  const veg = Math.max(0, 1 - d / 0.2) * (0.55 + 0.45 * fbm(i / 60, j / 60, 3) * 2); // green valley floor, patchy
  if (veg > 0) { const t = Math.min(1, veg) * 0.75; r = r * (1 - t) + (v * 0.52 + 6) * t; gr = gr * (1 - t) + (v * 0.78 + 16) * t; b = b * (1 - t) + (v * 0.42 + 6) * t; }
  const rw = 0.0065 + 0.003 * Math.sin(i / W * 23) + 0.002 * Math.sin(i / W * 61); if (d < rw) { const t = Math.min(1, (rw - d) / 0.003); r = r * (1 - t) + 16 * t; gr = gr * (1 - t) + 30 * t; b = b * (1 - t) + 44 * t; } // river
  const c = h * 26; if (Math.abs(c - Math.round(c)) < 0.035 && d > rw + 0.01) { r += 7; gr += 7; b += 7; } // contours
  const o = j * (W * 3 + 1) + 1 + i * 3; px[o] = Math.min(255, r); px[o + 1] = Math.min(255, gr); px[o + 2] = Math.min(255, b); } }
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(px)), chunk('IEND', Buffer.alloc(0))]));
console.log('wrote', out);
