// 纸张纹理：16pt 格子纸（textures/grid.svg 是一张 1280 × 1280 的线稿，铺在容器左上角，超出部分由容器裁掉）。
// 线条颜色来自 `grid` 令牌（tintColor 给整张线稿上色），随亮 / 暗 / 粉色主题变化。
// 绝对定位，不参与布局，也不影响跟随内容收放的窗口尺寸；读屏忽略。容器需要 overflow-hidden。
import { Image, token } from "nsh";
import grid from "./textures/grid.svg";

/** 弹框最宽档位（700）和常见的手动拉大都能铺满 */
const SIZE = 1280;

export function PaperGrid() {
  return (
    <Image
      src={grid}
      class="absolute left-0 top-0"
      style={{ width: SIZE, height: SIZE, tintColor: token("grid") }}
      accessibilityElementsHidden
    />
  );
}
