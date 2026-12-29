import type { PopupFontSize, PopupWidth } from "../settings";

// 设置预览与实际弹框共用排版和宽度，长段落比单词、短语宽。
export const POPUP_MAX_WIDTH: Record<"word" | "text", Record<PopupWidth, number>> = {
  word: { narrow: 340, normal: 400, wide: 480 },
  text: { narrow: 500, normal: 600, wide: 700 },
};
export const POPUP_FONT: Record<PopupFontSize, number> = { sm: 13, md: 14, lg: 16, xl: 18 };
export const popupLineHeight = (px: number) => Math.round(px * 1.7);
