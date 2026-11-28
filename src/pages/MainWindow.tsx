// 主窗口：顶部分区（查词 / 收藏）+ 内容 + 底栏（提示、设置）。
// 动效：分区下划线滑动（Tabs, base）；切换分区内容淡入上浮 4pt（labelIn）。
import { createMotion, effect, View } from "nsh";
import { IconButton, Tabs, motion } from "../ui";
import { LookupHint, LookupPage } from "./LookupPage";
import { StarsPage } from "./StarsPage";
import { mainTab, setMainTab, type MainTab } from "../store/nav";
import { allStars } from "../store/library";

export function MainWindow(props: { onOpenSettings: () => void }) {
  const content = createMotion();
  effect(() => {
    mainTab();
    void content.play(motion.labelIn);
  });
  return (
    <View class="flex-1 bg-background">
      <View class="px-4 pt-2">
        <Tabs
          accessibilityLabel="主窗口分区"
          options={[
            { value: "lookup", label: "查词" },
            { value: "stars", label: "收藏", count: allStars().length },
          ]}
          value={mainTab()}
          onChange={(v) => setMainTab(v as MainTab)}
          trailing={
            <View class="pb-1">
              <IconButton size="sm" icon="settings" tone="muted" label="设置" testID="open-settings" onPress={props.onOpenSettings} />
            </View>
          }
        />
      </View>
      <View class="flex-1" style={content.style}>
        {/* 两个分区都保持挂载：切回时保留输入、滚动位置与查询结果 */}
        <View class="flex-1" style={{ display: mainTab() === "lookup" ? "flex" : "none" }}>
          <LookupPage />
          <View class="h-10 flex-row items-center border-t border-border px-4">
            <LookupHint />
          </View>
        </View>
        <If when={mainTab() === "stars"}>
          <StarsPage />
        </If>
      </View>
    </View>
  );
}
