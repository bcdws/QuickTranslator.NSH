import { appInfo, openUrl, Text, View } from "nsh";
import { formatTime, openFolder } from "../../export";
import { logServerUrl } from "../../helperProc";
import { dataDir, settings, updateSettings } from "../../settings";
import { Button, Group, ProgressBar, Row, SectionTitle } from "../../ui";
import { checkForUpdatesNow, download, installLater, installNow, skipVersion, updateProgress, updateState } from "../../update";
import { SwitchRow } from "./SwitchRow";

/** 检查更新的结果与操作：不弹窗，检查 / 下载进度 / 安装都在「检查更新」按钮下面完成 */
function UpdateStatusLine(props: { confirmLeave: () => Promise<boolean> }) {
  const line = (): { text: string; tone: "muted" | "success" | "destructive" | "primary" } | null => {
    const s = updateState();
    switch (s.phase) {
      case "checking":
        return { text: "正在检查更新…", tone: "muted" };
      case "upToDate":
        return { text: `已是最新版本（${formatTime(s.at)} 检查）`, tone: "success" };
      case "error":
        return { text: `${s.update ? "更新失败" : "检查更新失败"}：${s.message}`, tone: "destructive" };
      case "available":
        return { text: `发现新版本 ${s.update.version}`, tone: "primary" };
      case "downloading":
        return { text: `正在下载新版本 ${s.update.version}…`, tone: "primary" };
      case "ready":
        return { text: s.onQuit ? `新版本 ${s.update.version} 将在退出时安装` : `新版本 ${s.update.version} 已下载`, tone: "primary" };
      default:
        return null;
    }
  };
  const TONE = { muted: "text-muted-foreground", success: "text-success", destructive: "text-destructive", primary: "text-highlight" };
  const percent = () => {
    const p = updateProgress();
    return p.total ? Math.min(100, Math.round((p.received / p.total) * 100)) : null;
  };
  const size = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
  const readyOnQuit = () => {
    const s = updateState();
    return s.phase === "ready" && s.onQuit;
  };
  const retryable = () => {
    const s = updateState();
    return s.phase === "error" && !!s.update;
  };
  return (
    <View class="gap-2">
      <If when={line()}>
        {(l) => (
          <Text testID="update-status" class={`text-xs ${TONE[l().tone]}`}>
            {l().text}
          </Text>
        )}
      </If>
      <If when={updateState().phase === "downloading"}>
        <View class="gap-1.5">
          <ProgressBar value={percent() ?? 0} label="更新下载进度" />
          <Text testID="update-progress" class="text-xs text-muted-foreground">
            {percent() === null
              ? `${size(updateProgress().received)} 已下载`
              : `${percent()}% · ${size(updateProgress().received)} / ${size(updateProgress().total ?? 0)}`}
          </Text>
        </View>
      </If>
      <If when={updateState().phase === "available"}>
        <View class="flex-row items-center gap-2">
          <Button size="sm" variant="primary" icon="download" label="下载" onPress={() => void download()} />
          <Button size="sm" variant="ghost" label="跳过此版本" onPress={() => void skipVersion()} />
        </View>
      </If>
      <If when={updateState().phase === "ready"}>
        <View class="flex-row items-center gap-2">
          <Button testID="install-update" size="sm" variant="primary" icon="download" label="安装" onPress={async () => { if (await props.confirmLeave()) await installNow(); }} />
          <If when={!readyOnQuit()}>
            <Button size="sm" variant="ghost" label="退出时安装" onPress={() => void installLater()} />
          </If>
        </View>
      </If>
      <If when={retryable()}>
        <View class="flex-row items-center gap-2">
          <Button size="sm" variant="primary" icon="download" label="重试下载" onPress={() => void download()} />
        </View>
      </If>
    </View>
  );
}

export function AboutSection(props: { confirmLeave: () => Promise<boolean> }) {
  return (
    <View class="gap-5">
      <SectionTitle level="page" title="关于" />
      <Group
        title="软件更新"
        footer="启动后和每 6 小时自动检查新版本（GitHub Releases），有更新时提示，可以立即安装并重启，或退出时安装。设置和收藏都会保留。"
      >
        <Row stacked label="版本">
          <View class="flex-row flex-wrap items-center gap-3">
            <Text class="text-sm text-foreground font-mono">{appInfo().version ?? "开发版"}</Text>
            <Button
              testID="check-update"
              size="sm"
              icon="refresh"
              label={updateState().phase === "downloading" ? "下载中" : "检查更新"}
              loading={updateState().phase === "checking"}
              disabled={updateState().phase === "checking" || updateState().phase === "downloading"}
              onPress={checkForUpdatesNow}
            />
            <Button
              size="sm"
              variant="ghost"
              icon="externalLink"
              label="发布页"
              onPress={() => void openUrl("https://github.com/bcdws/QuickTranslator.NSH/releases").catch(() => {})}
            />
          </View>
          <UpdateStatusLine confirmLeave={props.confirmLeave} />
        </Row>
        <SwitchRow
          testID="about-auto-update"
          label="自动下载更新，退出时安装"
          checked={settings().autoUpdate}
          onChange={(v) => updateSettings((s) => ({ ...s, autoUpdate: v }))}
        />
      </Group>
      <Group title="诊断">
        <SwitchRow
          testID="debug-log"
          label="记录调试日志"
          checked={settings().debugLog}
          onChange={(v) => updateSettings((s) => ({ ...s, debugLog: v }))}
          description="记录取词、弹框、查询和 AI 请求的过程，遇到问题时打开，复现一次后把日志发给开发者。不记录密钥，查询的文字只记长度；保留 7 天。"
        />
        <If when={settings().debugLog}>
          <Row label="日志文件" description="每天一个文件：logs/debug-日期.log">
            <Button
              testID="open-log-folder"
              size="sm"
              icon="folderOpen"
              label="打开日志文件夹"
              disabled={!dataDir()}
              onPress={() => openFolder(`${dataDir()}/logs`)}
            />
          </Row>
          <Row
            stacked
            label="本机日志服务"
            description={
              logServerUrl()
                ? "排查时直接请求这个地址读日志（只有本机能访问）：/log 当天日志，?tail=200 最后几行，?grep=cancel 筛选。"
                : "取词助手没在运行（暂停取词时会停）或端口都被占用，暂时不能通过本机地址读日志。"
            }
          >
            <If when={!!logServerUrl()}>
              <View selectable>
                <Text testID="log-server-url" class="text-xs text-foreground font-mono">
                  {`${logServerUrl()}/log`}
                </Text>
              </View>
            </If>
          </Row>
        </If>
      </Group>
      <Text class="text-xs text-muted-foreground">
        Quick Translator：选中文字长按鼠标键即可查词翻译。设置与数据保存在本机的应用数据目录中。
      </Text>
    </View>
  );
}
