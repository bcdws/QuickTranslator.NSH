// 纸张纹理，都是绝对定位的底层，不参与布局、不接收指针，读屏忽略；放在表面的最前面，内容叠在上面。
// - PaperGrain：纸的纤维与颗粒（textures/grain.png，由 assets/render-paper-grain.mjs 生成，四边无缝，按表面大小平铺），所有纸面都铺；
// - PaperGrid：16pt 格子线（textures/grid.svg，1280 × 1280 的线稿，超出部分由容器裁掉，容器需要 overflow-hidden），只有弹框正文铺。
// 颜色来自 `grain` / `grid` 令牌（tintColor 给整张图上色），随亮 / 暗 / 粉色主题变化。
import { Image, signal, token, View } from "nsh";
import grain from "./textures/grain.png";
import grid from "./textures/grid.svg";

const TILE = 512;

/** 纸纹：铺满父容器。父容器有圆角时用 class 传同样的圆角。 */
export function PaperGrain(props: { class?: string }) {
  // 首帧先按弹框最宽档位（700 × 460）铺，量到实际大小后再补齐；只增不减，拖动缩放时不反复增删
  const cols = signal(2);
  const rows = signal(1);
  const tiles = () =>
    Array.from({ length: cols() * rows() }, (_, i) => ({ x: i % cols(), y: Math.floor(i / cols()) }));
  return (
    <View
      class={`absolute inset-0 overflow-hidden ${props.class ?? ""}`}
      style={{ pointerEvents: "none" }}
      accessibilityElementsHidden
      onLayout={(e) => {
        const { width, height } = e.bounds.size;
        cols.set(Math.max(cols(), Math.ceil(width / TILE)));
        rows.set(Math.max(rows(), Math.ceil(height / TILE)));
      }}
    >
      <Each of={tiles()} key={(t) => `${t.x}-${t.y}`}>
        {(t) => (
          <Image
            src={grain}
            class="absolute"
            style={{ left: t().x * TILE, top: t().y * TILE, width: TILE, height: TILE, tintColor: token("grain") }}
          />
        )}
      </Each>
    </View>
  );
}

/** 弹框最宽档位（700）和常见的手动拉大都能铺满 */
const GRID_SIZE = 1280;

export function PaperGrid() {
  return (
    <Image
      src={grid}
      class="absolute left-0 top-0"
      style={{ width: GRID_SIZE, height: GRID_SIZE, tintColor: token("grid") }}
      accessibilityElementsHidden
    />
  );
}
