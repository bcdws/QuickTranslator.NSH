import { expect, test } from "nsh/test";
import { placeInWorkArea } from "./popupPlacement";

const vb = { origin: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } };

test("鼠标在左半屏：弹框落在鼠标右侧、下方各 5px", () => {
  expect(placeInWorkArea(300, 400, 420, 320, vb)).toEqual({ x: 305, y: 405 });
});

test("鼠标在右半屏：弹框落在鼠标左侧、下方各 5px", () => {
  expect(placeInWorkArea(1500, 400, 420, 320, vb)).toEqual({ x: 1075, y: 405 });
});

test("靠近底部时翻到鼠标上方", () => {
  const p = placeInWorkArea(300, 900, 420, 320, vb);
  expect(p.x).toBe(305);
  expect(p.y).toBe(575); // 900 - 320 - 5
});

test("第二块屏幕按各自中线定位", () => {
  const v2 = { origin: { x: 1920, y: 0 }, size: { width: 1280, height: 1024 } };
  expect(placeInWorkArea(2000, 100, 420, 320, v2)).toEqual({ x: 2005, y: 105 });
  expect(placeInWorkArea(3000, 100, 420, 320, v2)).toEqual({ x: 3000 - 420 - 5, y: 105 });
});
