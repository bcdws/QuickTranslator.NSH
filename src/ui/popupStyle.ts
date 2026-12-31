import type { PopupFontSize, PopupWidth } from "../settings";

// 设置预览与实际弹框共用排版和宽度，长段落比单词、短语宽。
export const POPUP_MAX_WIDTH: Record<"word" | "text", Record<PopupWidth, number>> = {
  word: { narrow: 340, normal: 400, wide: 480 },
  text: { narrow: 500, normal: 600, wide: 700 },
};
/** 弹框跟随内容时的最大高度：单词信息多一些，长文本译文读一屏即可 */
export const POPUP_MAX_HEIGHT: Record<"word" | "text", number> = { word: 460, text: 380 };
/** 内容只超出最大高度这么多时，放高弹框而不是出滚动条 */
export const POPUP_SLACK = 10;
export const POPUP_FONT: Record<PopupFontSize, number> = { sm: 13, md: 14, lg: 16, xl: 18 };
export const popupLineHeight = (px: number) => Math.round(px * 1.7);
