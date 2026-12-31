// 从 SVG 生成程序与托盘图标：node assets/render-app-icon.mjs（用本机的 Chrome 或 Edge 无头渲染，不装依赖）
//   app-icon.svg        48px 及以上，也是 nsh.json 的打包图标
//   app-icon-small.svg  40px 及以下：剑更粗、切面更少，缩小后仍看得出是剑
// 输出 app-32.png（托盘）、app-128.png（预览）、app.ico（16–256 全部尺寸），
// 以及 app-logo.svg（主窗口标题栏：小图标去掉蓝色底板）。
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const browser = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
].find(existsSync);
if (!browser) throw new Error("需要 Chrome 或 Edge");

const tmp = mkdtempSync(join(tmpdir(), "app-icon-"));

function render(size) {
  const svg = readFileSync(join(here, size <= 40 ? "app-icon-small.svg" : "app-icon.svg"), "utf8");
  const html = join(tmp, `${size}.html`);
  const png = join(tmp, `${size}.png`);
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  execFileSync(browser, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
    "--default-background-color=00000000", `--user-data-dir=${join(tmp, "profile")}`,
    `--window-size=${size},${size}`, `--screenshot=${png}`, pathToFileURL(html).href,
  ], { stdio: "ignore" });
  const bytes = readFileSync(png);
  if (bytes.readUInt32BE(16) !== size || bytes.readUInt32BE(20) !== size) throw new Error(`${size}px 渲染尺寸不对`);
  return bytes;
}

const small = readFileSync(join(here, "app-icon-small.svg"), "utf8");
writeFileSync(join(here, "app-logo.svg"), small.replace(/^\s*(<!--.*-->|<linearGradient id="bg".*|<rect .*)\r?\n/gm, ""));

try {
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
  const frames = sizes.map(render);
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  frames.forEach((png, i) => {
    const e = 6 + 16 * i;
    head[e] = head[e + 1] = sizes[i] % 256; // 256 记作 0
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  writeFileSync(join(here, "app.ico"), Buffer.concat([head, ...frames]));
  writeFileSync(join(here, "app-32.png"), frames[sizes.indexOf(32)]);
  writeFileSync(join(here, "app-128.png"), frames[sizes.indexOf(128)]);
} finally {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
