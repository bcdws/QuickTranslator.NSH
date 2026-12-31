// 打开查词弹框（划词翻译窗口）：长按取词和截图翻译都走这里；无头测试的入口 test/PopupHarness.tsx 也用它。
import { Window } from "nsh/desktop";
import { log, textInfo } from "./log";
import type { CaptureContext } from "./context";
import { PopupPage, POPUP_ID, POPUP_MIN_SIZE, POPUP_OPEN_HEIGHT, popupMaxSize } from "./pages/PopupPage";
import { placePopup } from "./popupPlacement";

/** 划词弹框的窗口标题：helper / shot.exe 按它找到窗口切到前台 */
export const POPUP_TITLE = "划词翻译";

/** 打开查词弹框；context.x/y 是定位用的屏幕物理像素坐标，没有坐标或 context.center 时居中 */
export function openPopup(text: string, context: CaptureContext | null, focus: (title: string) => void) {
  // 宽度和位置打开时就定好，之后只有高度随内容变（PopupPage 里 sizeToContent）
  const max = popupMaxSize(text);
  const place = placePopup(context, max.width, max.height);
  const previous = Window.get(POPUP_ID);
  if (previous) log("popup", "close-previous");
  previous?.close();
  log("popup", "open", { text: textInfo(text), hasContext: !!context?.context, at: `${context?.x},${context?.y}`, center: !!context?.center, place: place ? `${place.x},${place.y}` : "center" });
  Window.open(() => <PopupPage text={text} context={context} maxHeight={place?.maxHeight ?? max.height} />, {
    id: POPUP_ID,
    title: POPUP_TITLE,
    kind: "popup", // 无边框、失焦关闭
    defaultSize: { width: max.width, height: POPUP_OPEN_HEIGHT },
    minSize: POPUP_MIN_SIZE,
    sizeToContent: true,
    defaultPosition: place ? { x: place.x, y: place.y } : "center",
    resizable: true,
    // 透明窗口：圆角由弹框自己画（比系统的 8pt 更大），系统阴影保留
    transparent: true,
    shadow: true,
    closeOnEscape: true,
  });
  focus(POPUP_TITLE);
}
