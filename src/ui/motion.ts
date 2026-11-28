// 动效令牌（DESIGN.md「动效」）：时长、缓动、距离、缩放只在这里定义，组件和页面引用它们。
// 类名常量供 class 拼接；数值常量供 createMotion / play 使用。
import { reduceMotion, type MotionSpec } from "nsh";

/** 时长（毫秒） */
export const duration = {
  instant: 120, // 悬停底色、颜色变化
  fast: 180, // 按压、控件状态
  base: 240, // 选中滑动、图标切换、弹层离开
  slow: 360, // 弹层/对话框进入
  slower: 500, // 列表波浪进入
} as const;

/** 缓动：进入 ease-out，两点之间 ease-in-out，离开 ease-in；按压用柔和回弹 */
export const easing = {
  enter: "easeOut",
  move: "easeInOut",
  leave: "easeIn",
  settle: [0.22, 1, 0.36, 1] as [number, number, number, number],
} as const;

/** 距离（pt） */
export const distance = { label: 4, popup: 8, item: 16 } as const;

// ---- class 形式（Tailwind v4 刻度；motion-reduce: 下全部瞬时） ----

/** 悬停底色淡入 */
export const hoverTransition = "transition-colors duration-120 ease-out motion-reduce:transition-none";
/** 整个控件按压缩放 0.97（柔和回弹） */
export const pressScale =
  "transition duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100";
/** 图标按钮按压缩放 0.95 */
export const pressScaleIcon =
  "transition duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.95] motion-reduce:transition-none motion-reduce:active:scale-100";

/** 弹层（菜单 / 下拉 / 提示）从触发处长出：首帧 0.97 + 透明 + 上移 4pt，离开更快 */
export const popupTransition = "transition duration-180 ease-out motion-reduce:transition-none";
export const popupStarting = "opacity-0 scale-[0.97] -translate-y-1";
export const popupEnding = "opacity-0 scale-[0.97] duration-120 ease-in";

// ---- createMotion 预设 ----

/** 内容到达：上浮 8pt 淡入（结果卡片、复习卡片） */
export function riseIn(delay = 0): MotionSpec {
  return {
    keyframes: { opacity: [0, 1], translateY: [distance.popup, 0] },
    duration: duration.slow,
    easing: easing.enter,
    delay,
  };
}

/** 标签变化：上浮 4pt 淡入 */
export const labelIn: MotionSpec = {
  keyframes: { opacity: [0, 1], translateY: [distance.label, 0] },
  duration: duration.base,
  easing: easing.enter,
};

/** 图标切换：旧图标缩小淡出、新图标长出（这里是新图标那一半） */
export const glyphIn: MotionSpec = {
  keyframes: { opacity: [0, 1], scale: [0.25, 1] },
  duration: duration.base,
  easing: easing.enter,
};

/** 小小的庆祝：收藏星标弹一下（低阻尼回弹） */
export const pop: MotionSpec = {
  keyframes: { scale: [1, 1.3, 0.92, 1] },
  duration: duration.slow,
  easing: easing.move,
};

/** 列表波浪：前 10 行逐行延迟 40ms，之后不再等待 */
export function waveDelay(index: number): number {
  return Math.min(index, 10) * 40;
}

/** 减少动效时跳过（createMotion 自身也会落到终点，这里用于跳过整个流程） */
export const motionOff = () => reduceMotion();
