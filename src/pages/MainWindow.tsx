// 主窗口：顶部分区（查词 / 收藏）+ 内容 + 底栏（提示、设置）。
// 动效：分区选中块在胶囊轨道里弹簧滑动（Tabs segmented，原生 indicator）；切换分区内容淡入上浮 4pt（labelIn）。
import { createMotion, effect, Text, View } from "nsh";
import { Button, Icon, IconButton, Surface, Tabs, Tip, motion } from "../ui";
import { MOUSE_BUTTON_LABEL, dismissFirstRun, formatHotkey, isFirstRun, settings } from "../settings";
import { LookupHint, LookupPage } from "./LookupPage";
import { StarsPage } from "./StarsPage";
import { mainTab, setMainTab, setReviewOpen, type MainTab } from "../store/nav";
import { reviewStats } from "../review";
import { allStars } from "../store/library";

export function MainWindow(props: { onOpenSettings: () => void }) {
  const content = createMotion();
  effect(() => {
    mainTab();
    void content.play(motion.labelIn);
  });
  return (
    <View class="flex-1 bg-background">
      <View class="px-4 pt-3">
        <Tabs
          variant="segmented"
          accessibilityLabel="主窗口分区"
          options={[
            { value: "lookup", label: "查词" },
            { value: "stars", label: "收藏", count: allStars().length },
          ]}
          value={mainTab()}
          onChange={(v) => setMainTab(v as MainTab)}
          trailing={
            <View class="flex-1 flex-row items-center justify-end gap-1">
              <If when={reviewStats().streak > 0}>
                <View
                  class="flex-row items-center gap-0.5 px-1"
                  accessibilityLabel={`连续复习 ${reviewStats().streak} 天`}
                  tooltip={<Tip text={`连续复习 ${reviewStats().streak} 天`} />}
                >
                  <Icon name="flame" size="sm" tone="amber" />
                  <Text class="text-xs font-medium text-stage-mastered tabular-nums">{reviewStats().streak}</Text>
                </View>
              </If>
              <Button
                testID="open-review"
                size="sm"
                variant={reviewStats().due > 0 ? "primary" : "ghost"}
                icon="repeat"
                label={reviewStats().due > 0 ? `复习 ${reviewStats().due}` : "复习"}
                tooltip={reviewStats().due > 0 ? `${reviewStats().due} 个单词待复习` : "暂时没有待复习的单词"}
                onPress={() => setReviewOpen(true)}
              />
              <IconButton size="sm" icon="settings" tone="muted" label="设置" testID="open-settings" onPress={props.onOpenSettings} />
            </View>
          }
        />
      </View>
      <If when={isFirstRun()}>
        <View class="px-4 pt-3">
          <Surface variant="inset" padding="md">
            <View class="flex-row items-start gap-2">
              <Icon name="info" size="sm" tone="default" />
              <View class="flex-1 gap-1">
                <Text class="text-sm font-medium text-foreground">Quick Translator 在系统托盘中运行</Text>
                <Text class="text-xs text-muted-foreground">
                  在任意程序中选中文字，长按鼠标{MOUSE_BUTTON_LABEL[settings().mouseButton]}即可查词{settings().shot.hotkey === "none" ? "" : `；按 ${formatHotkey(settings().shot.hotkey)} 截图翻译`}。关闭窗口后程序仍在托盘中，取词按键可在设置中修改。
                </Text>
              </View>
              <IconButton size="sm" icon="x" tone="muted" label="知道了" onPress={dismissFirstRun} />
            </View>
          </Surface>
        </View>
      </If>
      <View class="flex-1" style={content.style}>
        {/* 两个分区都保持挂载：切回时保留输入、滚动位置与查询结果 */}
        <View class="flex-1" classList={{ hidden: mainTab() !== "lookup" }}>
          <LookupPage />
          <View class="h-9 flex-row items-center px-4">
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
