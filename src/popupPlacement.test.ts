import { expect, test } from "nsh/test";
import { centerInWorkArea, placeInWorkArea } from "./popupPlacement";

const vb = { origin: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } };

test("鼠标在左半屏：弹框落在鼠标右侧、下方各 5px", () => {
  expect(placeInWorkArea(300, 400, 420, 390, vb)).toEqual({ x: 305, y: 405, maxHeight: 390 });
});

test("鼠标在右半屏：弹框落在鼠标左侧、下方各 5px", () => {
  expect(placeInWorkArea(1500, 400, 420, 390, vb)).toEqual({ x: 1075, y: 405, maxHeight: 390 });
});

test("下方放不下最大高度但还够用：仍在下方，高度以剩余空间为限", () => {
  expect(placeInWorkArea(300, 700, 420, 390, vb)).toEqual({ x: 305, y: 705, maxHeight: 330 });
});

test("靠近底部时放到鼠标上方，整个弹框都在鼠标之上", () => {
  expect(placeInWorkArea(300, 900, 420, 390, vb)).toEqual({ x: 305, y: 595, maxHeight: 300 }); // 900 - 5 - 300
});

test("任何鼠标位置，弹框长到最大高度也不超出工作区", () => {
  for (const area of [vb, { origin: { x: -1280, y: 40 }, size: { width: 1280, height: 680 } }])
    for (let fx = 0; fx <= 1; fx += 0.05)
      for (let fy = 0; fy <= 1; fy += 0.05) {
        const p = placeInWorkArea(area.origin.x + fx * area.size.width, area.origin.y + fy * area.size.height, 600, 470, area);
        expect(p.x).toBeGreaterThanOrEqual(area.origin.x);
        expect(p.y).toBeGreaterThanOrEqual(area.origin.y);
        expect(p.x + 600).toBeLessThanOrEqual(area.origin.x + area.size.width);
        expect(p.y + p.maxHeight).toBeLessThanOrEqual(area.origin.y + area.size.height);
      }
});

test("第二块屏幕按各自中线定位", () => {
  const v2 = { origin: { x: 1920, y: 0 }, size: { width: 1280, height: 1024 } };
  expect(placeInWorkArea(2000, 100, 420, 320, v2)).toEqual({ x: 2005, y: 105, maxHeight: 320 });
  expect(placeInWorkArea(3000, 100, 420, 320, v2)).toEqual({ x: 3000 - 420 - 5, y: 105, maxHeight: 320 });
});

test("居中：在所在屏幕的工作区里按最大高度居中", () => {
  expect(centerInWorkArea(600, 390, vb)).toEqual({ x: 660, y: 325, maxHeight: 390 });
  const v2 = { origin: { x: 1920, y: 40 }, size: { width: 1280, height: 984 } };
  expect(centerInWorkArea(600, 390, v2)).toEqual({ x: 2260, y: 337, maxHeight: 390 });
});

test("居中：屏幕比弹框小时贴着工作区左上角", () => {
  expect(centerInWorkArea(700, 470, { origin: { x: 10, y: 20 }, size: { width: 600, height: 400 } })).toEqual({ x: 10, y: 20, maxHeight: 470 });
});
