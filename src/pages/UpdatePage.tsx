// 软件更新窗口：新版本说明 → 下载进度 → 立即安装并重启 / 退出时安装；也显示「已是最新」和失败原因。
// 动效：阶段切换时内容上浮 4pt 淡入（labelIn）；下载进度条宽度平滑过渡（fast）。
import { appInfo, computed, createMotion, effect, openUrl, untracked, Scroll, Text, View } from "nsh";
import { Button, ButtonRow, Icon, ProgressBar, Separator, Spinner, Surface, Switch, motion } from "../ui";
import {
  checkForUpdatesNow,
  download,
  installLater,
  installNow,
  setUpdateWindowOpen,
  skipVersion,
  updateProgress,
  updateState,
} from "../update";
import { settings, updateSettings } from "../settings";

export const UPDATE_WINDOW_ID = "update";
const RELEASES = "https://github.com/bcdws/QuickTranslator.NSH/releases";

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

export function UpdatePage() {
  // 只在阶段变化时播放切换动效（computed 的值不变时不通知；进度在单独的 signal 里）
  const phase = computed(() => updateState().phase);
  const content = createMotion();
  effect(() => {
    void phase();
    untracked(() => void content.play(motion.labelIn));
  });
  const current = () => appInfo().version ?? "开发版";
  const close = () => setUpdateWindowOpen(false);
  const update = () => {
    const s = updateState();
    return "update" in s ? s.update : undefined;
  };

  return (
    <View class="flex-1 bg-background">
      <View class="flex-1 gap-4 p-5" style={content.style}>
        {/* 标题 */}
        <View class="flex-row items-center gap-2">
          <Icon
            name={updateState().phase === "error" ? "circleAlert" : updateState().phase === "upToDate" ? "circleCheck" : "download"}
            size="lg"
            tone={updateState().phase === "error" ? "destructive" : updateState().phase === "upToDate" ? "success" : "primary"}
          />
          <Text role="header" class="text-base font-semibold text-foreground">
            {(() => {
              const s = updateState();
              switch (s.phase) {
                case "checking":
                  return "正在检查更新…";
                case "upToDate":
                  return "已是最新版本";
                case "error":
                  return s.update ? "更新失败" : "检查更新失败";
                case "ready":
                  return s.onQuit ? "退出程序时安装新版本" : "新版本已下载";
                case "downloading":
                  return "正在下载新版本…";
                default:
                  return update() ? "发现新版本" : "软件更新";
              }
            })()}
          </Text>
        </View>

        <Text class="text-sm text-muted-foreground">
          {update() ? `Quick Translator ${update()!.version} 可以更新了，当前版本 ${current()}。` : `当前版本 ${current()}。`}
        </Text>

        <If when={updateState().phase === "checking"}>
          <Spinner label="正在检查更新" />
        </If>

        <If when={updateState().phase === "error"}>
          <Text testID="update-error" class="text-sm text-destructive">
            {(updateState() as { message: string }).message}
          </Text>
        </If>

        <If when={updateState().phase === "downloading"}>
          {(() => {
            const s = updateProgress;
            return (
              <View class="gap-1.5">
                <ProgressBar value={s().total ? (s().received / s().total!) * 100 : 0} label="下载进度" />
                <Text class="text-xs text-muted-foreground font-mono">
                  {s().total ? `${mb(s().received)} / ${mb(s().total!)}` : mb(s().received)}
                </Text>
              </View>
            );
          })()}
        </If>

        <If when={updateState().phase === "ready"}>
          <Text class="text-sm text-foreground">
            {(updateState() as { onQuit: boolean }).onQuit
              ? "下次退出程序时自动安装，再次启动即是新版本。也可以现在就安装。"
              : "安装时程序会自动重启，设置、收藏和查词记录都会保留。"}
          </Text>
        </If>

        {/* 更新说明 */}
        <If when={update()?.notes}>
          <Surface variant="inset" padding="none" class="flex-1 overflow-hidden">
            <Scroll class="flex-1">
              <View class="p-3" selectable>
                <Text class="text-xs text-foreground">{update()?.notes}</Text>
              </View>
            </Scroll>
          </Surface>
        </If>
        <If when={!update()?.notes}>
          <View class="flex-1" />
        </If>

        <If when={update() && !update()!.canInstall}>
          <Text class="text-xs text-muted-foreground">当前安装位置无法自动替换，请从发布页下载安装。</Text>
        </If>

        <Switch
          testID="auto-update"
          label="以后自动下载更新，退出时安装"
          checked={settings().autoUpdate}
          onChange={(v) => updateSettings((s) => ({ ...s, autoUpdate: v }))}
        />
      </View>

      <Separator />
      <ButtonRow class="h-14 justify-end px-5">
        {(() => {
          const s = updateState();
          switch (s.phase) {
            case "available":
              return (
                <>
                  <Button variant="ghost" label="跳过此版本" onPress={() => void skipVersion()} />
                  <View class="flex-1" />
                  <Button label="稍后提醒" onPress={close} />
                  {s.update.canInstall ? (
                    <Button testID="update-download" variant="primary" icon="download" label="下载更新" onPress={() => void download()} />
                  ) : (
                    <Button variant="primary" icon="externalLink" label="打开发布页" onPress={() => void openUrl(s.update.url || RELEASES).catch(() => {})} />
                  )}
                </>
              );
            case "downloading":
              return <Button label="在后台下载" onPress={close} />;
            case "ready":
              return (
                <>
                  {!s.onQuit ? <Button label="退出时安装" onPress={() => void installLater()} /> : <Button label="关闭" onPress={close} />}
                  <Button testID="update-install" variant="primary" icon="refresh" label="立即安装并重启" onPress={() => void installNow()} />
                </>
              );
            case "error":
              return (
                <>
                  <Button variant="ghost" icon="externalLink" label="发布页" onPress={() => void openUrl(RELEASES).catch(() => {})} />
                  <View class="flex-1" />
                  <Button label="关闭" onPress={close} />
                  <Button
                    variant="primary"
                    icon="refresh"
                    label="重试"
                    onPress={() => (s.update ? void download() : checkForUpdatesNow())}
                  />
                </>
              );
            case "checking":
              return <Button label="关闭" onPress={close} />;
            default:
              return <Button variant="primary" label="好" onPress={close} />;
          }
        })()}
      </ButtonRow>
    </View>
  );
}
