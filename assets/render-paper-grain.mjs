// 生成纸纹 src/ui/textures/grain.png：node assets/render-paper-grain.mjs
// 512 × 512、四边无缝，只有透明度有意义（颜色由 `grain` 令牌经 tintColor 上色）：越不透明，纸面那一点越深。
// 由三层叠成：细颗粒（纸面粗糙感）、云状浓淡（纸浆厚薄）、短而弯的纤维。随机数种子固定，重跑结果一致。
// 16 级灰度的索引色 PNG，体积小；改了强弱后看实际效果，整体深浅优先调令牌而不是这里。
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";

const N = 512;
let seed = 20261231;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const wrap = (v) => ((v % N) + N) % N;

/** 四边无缝的值噪声：cells 是一边的格数 */
function noise(cells) {
  const g = Float32Array.from({ length: cells * cells }, () => rnd() * 2 - 1);
  const at = (x, y) => g[(y % cells) * cells + (x % cells)];
  const s = (t) => t * t * (3 - 2 * t);
  return (px, py) => {
    const x = (px / N) * cells, y = (py / N) * cells;
    const x0 = Math.floor(x), y0 = Math.floor(y), u = s(x - x0), v = s(y - y0);
    const a = at(x0, y0) * (1 - u) + at(x0 + 1, y0) * u;
    const b = at(x0, y0 + 1) * (1 - u) + at(x0 + 1, y0 + 1) * u;
    return a * (1 - v) + b * v;
  };
}

const h = new Float32Array(N * N).fill(0.5);
const layers = [[noise(6), 0.03], [noise(24), 0.035], [noise(110), 0.09], [noise(256), 0.13], [noise(512), 0.12]];
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) for (const [f, k] of layers) h[y * N + x] += f(x, y) * k;

// 纤维：约六成偏深、四成偏亮，两端渐隐
const dot = (x, y, v) => {
  const x0 = Math.floor(x), y0 = Math.floor(y), u = x - x0, w = y - y0;
  for (const [dx, dy, k] of [[0, 0, (1 - u) * (1 - w)], [1, 0, u * (1 - w)], [0, 1, (1 - u) * w], [1, 1, u * w]])
    h[wrap(y0 + dy) * N + wrap(x0 + dx)] += v * k;
};
for (let i = 0; i < 380; i++) {
  let x = rnd() * N, y = rnd() * N, a = rnd() * Math.PI * 2;
  const len = 8 + rnd() * 26, bend = (rnd() - 0.5) * 0.09, k = (rnd() < 0.6 ? 1 : -1) * (0.06 + rnd() * 0.17);
  for (let t = 0; t < len; t += 0.7) {
    dot(x, y, k * Math.sin((Math.PI * t) / len));
    x += Math.cos(a) * 0.7;
    y += Math.sin(a) * 0.7;
    a += bend;
  }
}

const rows = Buffer.alloc(N * (N / 2 + 1));
for (let y = 0; y < N; y++)
  for (let x = 0; x < N; x++) {
    const q = Math.round(Math.min(1, Math.max(0, h[y * N + x])) * 15);
    rows[y * (N / 2 + 1) + 1 + (x >> 1)] |= x & 1 ? q : q << 4;
  }

const crc = (buf) => {
  let c = ~0;
  for (const b of buf) for (let k = ((c ^= b), 0); k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  return ~c >>> 0;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), body.length + 4);
  return out;
};
const head = Buffer.alloc(13);
head.writeUInt32BE(N, 0);
head.writeUInt32BE(N, 4);
head.set([4, 3, 0, 0, 0], 8);
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", head),
  chunk("PLTE", Buffer.alloc(48)),
  chunk("tRNS", Buffer.from(Array.from({ length: 16 }, (_, i) => i * 17))),
  chunk("IDAT", deflateSync(rows, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);
writeFileSync(new URL("../src/ui/textures/grain.png", import.meta.url), png);
console.log("grain.png", png.length, "bytes");
