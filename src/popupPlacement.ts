// 划词弹框定位（旧版 DefinitionWindow）：helper 给的是鼠标物理像素坐标，窗口坐标是逻辑点。
// 先按所在显示器的 scaleFactor 反推逻辑坐标，再以鼠标所在屏幕的中线判断方向：
// 鼠标在左半屏时弹框落在鼠标右侧，鼠标在右半屏时落在鼠标左侧（不挡住正在读原文的一侧），
// 位置都以鼠标为准再 +5px；
// 纵向放在鼠标下方，高度以剩余空间为限（超出滚动）；下方不够 COMPACT_HEIGHT 才放到上方。
// 截图翻译（和没有坐标时）在屏幕居中。
// 位置只在打开时按弹框的最终宽度和最大高度算一次：流式内容变长时窗口只向下长，左上角不动。
import { displays } from "nsh/desktop";
import type { CaptureContext } from "./context";

const MARGIN = 5;
/** 鼠标下方至少要有这么高才放下面；放到上方时也以它为最大高度，内容短时不至于离鼠标太远 */
const COMPACT_HEIGHT = 300;

type PopupAnchor = Pick<CaptureContext, "x" | "y" | "center">;
/** 左上角，以及从那里往下最多能长多高 */
export interface Placement { x: number; y: number; maxHeight: number }

type Rect = { origin: { x: number; y: number }; size: { width: number; height: number } };

/** 纯几何：把弹框放到工作区里、相对中线与鼠标的哪一侧。可单测。 */
export function placeInWorkArea(lx: number, ly: number, w: number, maxHeight: number, vb: Rect): Placement {
  const right = vb.origin.x + vb.size.width;
  const top = vb.origin.y + MARGIN;
  const bottom = vb.origin.y + vb.size.height - MARGIN;

  // 先判断方向：鼠标在左半屏 → 出现在鼠标右侧；右半屏 → 出现在鼠标左侧；再收进工作区（小屏 / 大窗口）
  const wanted = lx < vb.origin.x + vb.size.width / 2 ? lx + MARGIN : lx - w - MARGIN;
  const x = Math.max(vb.origin.x + MARGIN, Math.min(wanted, right - w - MARGIN));

  const compact = Math.min(maxHeight, COMPACT_HEIGHT);
  const below = Math.max(top, ly + MARGIN);
  if (bottom - below >= compact) return { x, y: below, maxHeight: Math.min(maxHeight, bottom - below) };
  return { x, y: Math.max(top, Math.min(ly - MARGIN, bottom) - compact), maxHeight: compact };
}

/** 纯几何：居中。y 按最大高度算，和当前内容多高无关。可单测。 */
export function centerInWorkArea(w: number, maxHeight: number, vb: Rect): Placement {
  return {
    x: Math.round(vb.origin.x + Math.max(0, (vb.size.width - w) / 2)),
    y: Math.round(vb.origin.y + Math.max(0, (vb.size.height - maxHeight) / 2)),
    maxHeight,
  };
}

/** 物理像素坐标 → 逻辑坐标，以及它所在屏幕的工作区 */
function locate(px: number, py: number): { lx: number; ly: number; vb?: Rect } {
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
  return { lx, ly, vb: d?.visibleBounds ?? d?.bounds };
}

/** 弹框该放的位置；at 没有坐标时在主屏幕居中，没有屏幕信息时为 null */
export function placePopup(at: PopupAnchor | null, w: number, maxHeight: number): Placement | null {
  if (at?.x === undefined || at.y === undefined || at.center) {
    const primary = displays().find((d) => d.primary) ?? displays()[0];
    const vb = (at?.x !== undefined && at.y !== undefined ? locate(at.x, at.y).vb : undefined) ?? primary?.visibleBounds ?? primary?.bounds;
    return vb ? centerInWorkArea(w, maxHeight, vb) : null;
  }
  const { lx, ly, vb } = locate(at.x, at.y);
  return vb ? placeInWorkArea(lx, ly, w, maxHeight, vb) : { x: lx + MARGIN, y: ly + MARGIN, maxHeight };
}
