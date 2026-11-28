// 划词弹框定位（旧版 DefinitionWindow）：helper 给的是鼠标物理像素坐标，窗口坐标是逻辑点。
// 先按所在显示器的 scaleFactor 反推逻辑坐标，再以鼠标所在屏幕的中线判断方向：
// 鼠标在左半屏时弹框落在鼠标右侧，鼠标在右半屏时落在鼠标左侧（不挡住正在读原文的一侧），
// 位置都以鼠标为准再 +5px；
// 纵向仍靠鼠标下沿展开，放不下就翻到上方，始终限制在鼠标所在屏幕的工作区内（不遮挡任务栏）。
import { displays } from "nsh/desktop";

const MARGIN = 5;

type Rect = { origin: { x: number; y: number }; size: { width: number; height: number } };

/** 纯几何：把弹框放到工作区里、相对中线与鼠标的哪一侧。可单测。 */
export function placeInWorkArea(lx: number, ly: number, w: number, h: number, vb: Rect): { x: number; y: number } {
  const mid = vb.origin.x + vb.size.width / 2;
  const right = vb.origin.x + vb.size.width;
  const bottom = vb.origin.y + vb.size.height;
  const leftHalf = lx < mid;

  // 先判断方向：鼠标在左半屏 → 出现在鼠标右侧；右半屏 → 出现在鼠标左侧；再按鼠标 ± 5px
  let x = leftHalf ? lx + MARGIN : lx - w - MARGIN;
  let y = ly + MARGIN;
  if (y + h > bottom) y = ly - h - MARGIN;
  if (y < vb.origin.y) y = vb.origin.y + MARGIN;

  // 兜底：放不下（小屏/大窗口）时收进工作区
  if (x < vb.origin.x) x = vb.origin.x + MARGIN;
  if (x + w > right) x = Math.max(vb.origin.x + MARGIN, right - w - MARGIN);
  if (y + h > bottom) y = Math.max(vb.origin.y + MARGIN, bottom - h - MARGIN);
  return { x, y };
}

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
  const vb = (d?.visibleBounds ?? d?.bounds) as Rect | undefined;
  if (!vb) return { x: lx + MARGIN, y: ly + MARGIN };
  return placeInWorkArea(lx, ly, w, h, vb);
}
