// 翻译结果（弹框与主窗口共用）：所有已启用的源合成一块结果面板，源与源之间用细分隔线，而不是每源一张大卡；
// 查不到的源（比如网络不通）不占卡片，收成面板下方一行小字，避免「启用的源一多就满屏卡片」。
// 按固定顺序显示；顺序不影响查询（普通源只随机选一个，弹框只显示它），所以不支持拖动排序。
import { computed, Text, View } from "nsh";
import { Icon, Surface } from "../ui";
import { ResultCard, errorText, isSlotHidden, type TextScale } from "./ResultCard";
import { providerLabel, providerRank } from "../providers";
import { settings } from "../settings";
import type { Slot } from "../lookup";
import { ServiceHelp } from "./ServiceHelp";

export function ResultList(props: { slots: Slot[]; query: string; retry: () => void; scale?: TextScale; testPrefix?: string }) {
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

  return (
    <View class="gap-2">
      <If when={props.slots.length > 0 && visible().length === 0}>
        <ServiceHelp query={props.query} retry={props.retry} />
      </If>
      <If when={results().length}>
        <Surface variant="glass" padding="none">
          <Each of={results()} key={(s) => s.id}>
            {(slot, index) => (
              <View class="border-border/60" classList={{ "border-t": index() > 0 }}>
                <ResultCard
                  slot={slot()}
                  scale={props.scale}
                  testID={props.testPrefix ? `${props.testPrefix}-${slot().id}` : undefined}
                />
              </View>
            )}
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
