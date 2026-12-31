// 动效令牌（DESIGN.md「动效」）：时长、缓动、距离、缩放只在这里定义，组件和页面引用它们。
// 类名常量供 class 拼接；数值常量供 createMotion / play 使用。
import { reduceMotion, type MotionSpec } from "nsh";

const SLOW = 360; // 内容进入
const BASE = 240; // 图标切换、标签变化

// 弹簧（iOS 的手感）：[600,40] snappy 按压回弹、开关滑块；[380,34] smooth 弹层进入

// ---- class 形式（Tailwind v4 刻度；motion-reduce: 下全部瞬时） ----

/** 悬停底色淡入 */
export const hoverTransition = "transition-colors duration-120 ease-out motion-reduce:transition-none";
/** 整个控件按压缩放 0.96，松开时弹簧回弹（snappy） */
export const pressScale =
  "transition ease-spring-[600,40] active:scale-[0.96] motion-reduce:transition-none motion-reduce:active:scale-100";
/** 图标按钮按压缩放 0.92 */
export const pressScaleIcon =
  "transition ease-spring-[600,40] active:scale-[0.92] motion-reduce:transition-none motion-reduce:active:scale-100";
/** 开关滑块、选中块：弹簧滑动（snappy） */
export const springMove = "transition ease-spring-[600,40] motion-reduce:transition-none";

/** 弹层（菜单 / 下拉 / 提示）从触发处弹出：首帧 0.9 + 透明 + 上移 4pt，弹簧落定（smooth）；离开更快、不过冲 */
export const popupTransition = "transition ease-spring-[380,34] motion-reduce:transition-none";
export const popupStarting = "opacity-0 scale-[0.9] -translate-y-1";
export const popupEnding = "opacity-0 scale-[0.96] duration-120 ease-in";

// ---- createMotion 预设 ----

/** 内容到达：上浮（默认 8pt）、从 0.98 放大、淡入 */
export function riseIn(delay = 0, distance = 8): MotionSpec {
  return {
    keyframes: { opacity: [0, 1], translateY: [distance, 0], scale: [0.98, 1] },
    duration: SLOW,
    easing: [0.22, 1, 0.36, 1],
    delay,
  };
}

/** 标签变化：上浮 4pt 淡入 */
export const labelIn: MotionSpec = {
  keyframes: { opacity: [0, 1], translateY: [4, 0] },
  duration: BASE,
  easing: "easeOut",
};

/** 图标切换：旧图标缩小淡出、新图标长出（这里是新图标那一半） */
export const glyphIn: MotionSpec = {
  keyframes: { opacity: [0, 1], scale: [0.25, 1] },
  duration: BASE,
  easing: "easeOut",
};

/** 小小的庆祝：收藏星标弹一下（低阻尼回弹） */
export const pop: MotionSpec = {
  keyframes: { scale: [1, 1.3, 0.92, 1] },
  duration: SLOW,
  easing: "easeInOut",
};

/** 列表波浪：前 10 行逐行延迟 40ms，之后不再等待 */
export const waveDelay = (index: number) => Math.min(index, 10) * 40;

/** 减少动效时跳过（createMotion 自身也会落到终点，这里用于跳过整个流程） */
export const motionOff = () => reduceMotion();
