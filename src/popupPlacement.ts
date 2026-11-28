// 划词弹框定位（旧版 DefinitionWindow）：helper 给的是鼠标物理像素坐标，窗口坐标是逻辑点。
// 先按所在显示器的 scaleFactor 反推逻辑坐标，再在鼠标右下方展开；右/下放不下时向内收拢或翻到上方，
// 始终限制在鼠标所在屏幕的工作区内（不遮挡任务栏）。
import { displays } from "nsh/desktop";

const MARGIN = 20;

export function placePopup(px: number, py: number, w: number, h: number): { x: number; y: number } {
  let lx = 0;
  let ly = 0;
  let found = false;
  for (const d of displays()) {
    const sf = d.scaleFactor || 1;
    const x0 = d.bounds.origin.x * sf;
    const y0 = d.bounds.origin.y * sf;
    const x1 = (d.bounds.origin.x + d.bounds.size.width) * sf;
    const y1 = (d.bounds.origin.y + d.bounds.size.height) * sf;
    if (px >= x0 && px < x1 && py >= y0 && py < y1) {
      lx = d.bounds.origin.x + (px - x0) / sf;
      ly = d.bounds.origin.y + (py - y0) / sf;
      found = true;
      break;
    }
  }
  if (!found) {
    const sf = displays().find((d) => d.primary)?.scaleFactor || 1;
    lx = px / sf;
    ly = py / sf;
  }
  const d = displays().find(
    (dd) =>
      lx >= dd.bounds.origin.x &&
      lx < dd.bounds.origin.x + dd.bounds.size.width &&
      ly >= dd.bounds.origin.y &&
      ly < dd.bounds.origin.y + dd.bounds.size.height
  );
  const vb = d?.visibleBounds;
  let x = lx + MARGIN;
  let y = ly + MARGIN;
  if (vb) {
    const right = vb.origin.x + vb.size.width;
    const bottom = vb.origin.y + vb.size.height;
    if (x + w > right) x = right - w - MARGIN;
    if (y + h > bottom) y = ly - h - MARGIN;
    if (x < vb.origin.x) x = vb.origin.x + MARGIN;
    if (y < vb.origin.y) y = vb.origin.y + MARGIN;
  }
  return { x, y };
}
