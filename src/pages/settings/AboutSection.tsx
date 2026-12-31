import { appInfo, openUrl, Text, View } from "nsh";
import { openFolder } from "../../export";
import { logServerUrl } from "../../helperProc";
import { dataDir, settings } from "../../settings";
import { Button, Group, ProgressBar, Row, SectionTitle } from "../../ui";
import { checkForUpdatesNow, download, installLater, installNow, skipVersion, updateProgress, updateState } from "../../update";
import { formatTime } from "../../util";
import { SettingSwitch } from "./SwitchRow";

/** 检查更新的结果与操作：不弹窗，检查 / 下载进度 / 安装都在「检查更新」按钮下面完成 */
function UpdateStatusLine(props: { confirmLeave: () => Promise<boolean> }) {
  /** [文字, 颜色] */
  const line = (): [string, string] | null => {
    const s = updateState();
    switch (s.phase) {
      case "checking":
        return ["正在检查更新…", "text-muted-foreground"];
      case "upToDate":
        return [`已是最新版本（${formatTime(s.at)} 检查）`, "text-success"];
      case "error":
        return [`${s.update ? "更新失败" : "检查更新失败"}：${s.message}`, "text-destructive"];
      case "available":
        return [`发现新版本 ${s.update.version}`, "text-highlight"];
      case "downloading":
        return [`正在下载新版本 ${s.update.version}…`, "text-highlight"];
      case "ready":
        return [`新版本 ${s.update.version} ${s.onQuit ? "将在退出时安装" : "已下载"}`, "text-highlight"];
      default:
        return null;
    }
  };
  const percent = () => {
    const p = updateProgress();
    return p.total ? Math.min(100, Math.round((p.received / p.total) * 100)) : null;
  };
  const size = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
  /** 当前阶段的操作：[主操作, 次要操作]，每个是 [名称, 动作] */
  const actions = (): [string, () => void][] => {
    const s = updateState();
    if (s.phase === "available") return [["下载", () => void download()], ["跳过此版本", () => void skipVersion()]];
    if (s.phase === "error" && s.update) return [["重试下载", () => void download()]];
    if (s.phase !== "ready") return [];
    const install = async () => {
      if (await props.confirmLeave()) await installNow();
    };
    return [["安装", () => void install()], ...(s.onQuit ? [] : [["退出时安装", () => void installLater()] as [string, () => void]])];
  };
  return (
    <View class="gap-2">
      <If when={line()}>
        {(l) => <Text testID="update-status" class={`text-xs ${l()[1]}`}>{l()[0]}</Text>}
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
      <If when={actions().length}>
        <View class="flex-row items-center gap-2">
          <Each of={actions()} key={(a) => a[0]}>
            {(a, i) => (
              <Button
                testID={a()[0] === "安装" ? "install-update" : undefined}
                size="sm"
                variant={i() ? "ghost" : "primary"}
                icon={i() ? undefined : "download"}
                label={a()[0]}
                onPress={() => a()[1]()}
              />
            )}
          </Each>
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
        <SettingSwitch testID="about-auto-update" label="自动下载更新，退出时安装" name="autoUpdate" />
      </Group>
      <Group title="诊断">
        <SettingSwitch
          testID="debug-log"
          label="记录调试日志"
          name="debugLog"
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
