// 翻译结果（弹框与主窗口共用）：所有已启用的源合成一块结果面板，源与源之间用细分隔线，而不是每源一张大卡；
// 查不到的源（比如网络不通）不占卡片，收成面板下方一行小字，避免「启用的源一多就满屏卡片」。
// 按设置中的顺序显示；拖动行左上角的手柄调整顺序并记住。
// 拖动跟手（pan 直接驱动原生动画值，无 JS 逐帧）；松开时按行中线计算落点，其他行用 LayoutAnimation 让位。
// 键盘与读屏：设置「翻译源」里可以用上移 / 下移调整同样的顺序。
import { computed, createAnimatedValue, LayoutAnimation, reduceMotion, signal, Text, View } from "nsh";
import { Icon, Surface, Tip } from "../ui";
import { ResultCard, errorText, isSlotHidden, type TextScale } from "./ResultCard";
import { providerLabel, providerRank, type ProviderId } from "../providers";
import { reorderProviders, settings, type ProviderKey } from "../settings";
import type { Slot } from "../lookup";

export function ResultList(props: { slots: Slot[]; scale?: TextScale; testPrefix?: string }) {
  const visible = computed(() => {
    const disabled = new Set<string>(settings().disabledProviders);
    return props.slots
      .filter((s) => !isSlotHidden(s) && !disabled.has(s.id))
      .sort((a, b) => providerRank(a.id) - providerRank(b.id));
  });
  /** 有内容的源：占面板里的行 */
  const results = computed(() => visible().filter((s) => s.status !== "error"));
  /** 出错的源：收成面板下方一行 */
  const failures = computed(() => visible().filter((s) => s.status === "error"));
  const failureText = computed(() => {
    const list = failures();
    if (!list.length) return "";
    const labels = list.map((s) => providerLabel(s.id)).join("、");
    const reasons = [...new Set(list.map((s) => errorText(s.error)))].join("；");
    return `${labels}：${reasons}`;
  });
  // 每行在面板中的位置（onLayout 记录，拖动落点用）
  const frames = new Map<string, { y: number; h: number }>();
  const dragging = signal<string | null>(null);

  function drop(id: ProviderId, dy: number) {
    const ids = results().map((s) => s.id);
    const frame = frames.get(id);
    if (!frame || Math.abs(dy) < 4) return;
    const center = frame.y + frame.h / 2 + dy;
    const rest = ids.filter((x) => x !== id);
    let to = rest.findIndex((x) => {
      const f = frames.get(x);
      return !!f && center < f.y + f.h / 2;
    });
    if (to < 0) to = rest.length;
    rest.splice(to, 0, id);
    if (rest.join() === ids.join()) return;
    if (!reduceMotion()) LayoutAnimation.configureNext(LayoutAnimation.create(240, "easeInEaseOut", "opacity"));
    reorderProviders(rest as ProviderKey[]);
  }

  return (
    <View class="gap-2">
      <If when={results().length}>
        <Surface variant="glass" padding="none">
          <Each of={results()} key={(s) => s.id}>
            {(slot, index) => {
              const dy = createAnimatedValue(0);
              const lifted = () => dragging() === slot().id;
              return (
                <View
                  onLayout={(e) => frames.set(slot().id, { y: e.bounds.origin.y, h: e.bounds.size.height })}
                  class="border-border/60 transition-opacity duration-120 motion-reduce:transition-none"
                  classList={{ "border-t": index() > 0, "opacity-90": lifted() }}
                  style={{ transform: [{ translateY: dy }], zIndex: lifted() ? 10 : 0 }}
                >
                  <ResultCard
                    slot={slot()}
                    scale={props.scale}
                    testID={props.testPrefix ? `${props.testPrefix}-${slot().id}` : undefined}
                    handle={
                      <View
                        testID={`drag-${slot().id}`}
                        accessibilityLabel={`拖动调整「${providerLabel(slot().id)}」的位置`}
                        tooltip={<Tip text="拖动调整顺序" />}
                        pan={{ y: dy }}
                        onPanStart={() => dragging.set(slot().id)}
                        onPanEnd={(e) => {
                          dragging.set(null);
                          dy.set(0);
                          if (!e.cancelled) drop(slot().id, e.translation.y);
                        }}
                        class="-ml-1 size-5 items-center justify-center rounded-(--radius-sm) hover:bg-accent/70"
                        style={{ cursor: lifted() ? "grabbing" : "grab" }}
                      >
                        <Icon name="gripVertical" size="sm" tone="muted" />
                      </View>
                    }
                  />
                </View>
              );
            }}
          </Each>
        </Surface>
      </If>

      <If when={failures().length}>
        <View class="flex-row items-start gap-1.5 px-1">
          <Icon name="circleAlert" size="sm" tone="muted" />
          <Text class="flex-1 text-xs text-muted-foreground">{failureText()}</Text>
        </View>
      </If>
    </View>
  );
}
