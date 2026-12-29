import { cleanup, signal, Text, View } from "nsh";
import { formatTime, openFolder } from "../../export";
import { dataDir, settings, updateSettings, type SyncSettings } from "../../settings";
import { sameTarget, syncConfigured, syncNow, syncStatus, testSyncTarget, type SyncStatus } from "../../sync";
import { parseRepo } from "../../sync/github";
import { Badge, Button, confirm, Group, Row, SectionTitle, Switch, TextField } from "../../ui";

/** 草稿随设置窗口保留。测试连接只读仓库信息，应用后才会切换同步目标。 */
export function createSyncDraft() {
  const edit = signal<SyncSettings | null>(null);
  const value = () => edit() ?? settings().sync;
  const dirty = () => !sameTarget(value(), settings().sync) || value().auto !== settings().sync.auto;
  const testing = signal(false);
  const result = signal<{ ok: boolean; text: string } | null>(null);
  let pending: AbortController | undefined;

  function stopTest() {
    pending?.abort();
    pending = undefined;
    testing.set(false);
  }
  function invalidate() {
    stopTest();
    result.set(null);
  }
  function reset() {
    invalidate();
    edit.set(null);
  }
  function change(patch: Partial<SyncSettings>) {
    const next = { ...value(), ...patch };
    if (!sameTarget(next, value())) invalidate();
    edit.set(next);
    if (!dirty()) edit.set(null);
  }
  const canTest = () => !testing() && !!parseRepo(value().repo) && !!value().token.trim();
  async function test() {
    if (!canTest()) return;
    const controller = new AbortController();
    pending = controller;
    testing.set(true);
    result.set(null);
    try {
      const name = await testSyncTarget(value(), controller.signal);
      if (!controller.signal.aborted) result.set({ ok: true, text: `可以同步到私有仓库 ${name}` });
    } catch (e) {
      if (!controller.signal.aborted) result.set({ ok: false, text: String((e as Error)?.message ?? e) });
    } finally {
      if (pending === controller) {
        pending = undefined;
        testing.set(false);
      }
    }
  }
  // 已有连接即使掉线，也应允许随时关闭自动同步。
  const stopping = () => settings().sync.auto && !value().auto && sameTarget(value(), settings().sync);
  const canApply = () => dirty() && !testing() && (stopping() || !!result()?.ok);
  function apply() {
    if (!canApply()) return;
    const { repo, token, branch, auto } = value();
    updateSettings((s) => ({
      ...s,
      sync: { repo: parseRepo(repo) ?? "", token: token.trim(), branch: branch.trim(), auto },
    }));
    reset();
  }
  async function disconnect() {
    if (await confirm({
      title: "断开收藏同步？",
      description: "会移除本机的仓库设置和 Token。本机和仓库中的词库都会保留。",
      confirmLabel: "断开",
      destructive: true,
    })) {
      updateSettings((s) => ({ ...s, sync: { repo: "", token: "", branch: "", auto: false } }));
      reset();
    }
  }
  return { value, dirty, reset, change, testing, result, test, stopTest, canTest, canApply, apply, disconnect };
}

function syncStatusText(s: SyncStatus): string {
  switch (s.state) {
    case "off":
      return settings().sync.auto ? "自动同步已开启，等待首次同步。" : "已应用，点击「立即同步」同步一次。";
    case "syncing":
      return "正在同步…";
    case "ok":
      return `上次同步：${formatTime(s.at)} · ${s.stars} 个收藏${s.uploaded ? "（已上传本机改动）" : "（已是最新）"}`;
    case "error":
      return `同步失败（${formatTime(s.at)}）：${s.message}`;
  }
}

export function DataSection(props: { draft: ReturnType<typeof createSyncDraft> }) {
  const d = props.draft;
  cleanup(d.stopTest);
  const sync = d.value;
  const invalidRepo = () => !!sync().repo.trim() && !parseRepo(sync().repo);
  const syncing = () => syncStatus().state === "syncing";
  return (
    <View class="gap-5">
      <SectionTitle level="page" title="数据与同步" />
      <If when={syncConfigured()}>
        <Group title={`当前仓库 · ${settings().sync.repo}`}>
          <Row stacked>
            <Text testID="sync-status" class={`text-xs ${syncStatus().state === "error" ? "text-destructive" : "text-muted-foreground"}`}>
              {syncStatusText(syncStatus())}
            </Text>
            <View class="flex-row items-center gap-2">
              <Button testID="sync-now" size="sm" icon="refresh" label="立即同步" loading={syncing()}
                disabled={syncing() || d.dirty()} onPress={() => void syncNow()} />
              <Button testID="sync-disconnect" size="sm" variant="ghost" label="断开连接"
                disabled={d.dirty()} onPress={() => void d.disconnect()} />
            </View>
          </Row>
        </Group>
      </If>
      <Group
        title={syncConfigured() ? "连接设置" : "收藏同步"}
        trailing={
          <Badge
            label={d.dirty() ? "未应用" : syncConfigured() ? (sync().auto ? "自动同步" : "手动同步") : "未连接"}
            tone={d.dirty() ? "warning" : syncConfigured() ? "success" : "neutral"}
          />
        }
        footer="收藏、查词记录和复习进度会合并到仓库的 quick-translator/library.json，删除操作也会同步。"
      >
        <Row stacked label="GitHub 私有仓库" error={invalidRepo() ? "请输入「用户名/仓库名」或 GitHub 仓库地址。" : ""}>
          <TextField testID="sync-repo" accessibilityLabel="GitHub 私有仓库" mono value={sync().repo} invalid={invalidRepo()}
            onChange={(repo) => d.change({ repo })} placeholder="用户名/仓库名" />
        </Row>
        <Row stacked label="Token" description="使用仅授权此仓库的 Fine-grained token，授予 Contents 读写权限。Token 只保存在本机。">
          <TextField testID="sync-token" accessibilityLabel="GitHub Token" mono secret value={sync().token}
            onChange={(token) => d.change({ token })} placeholder="github_pat_…" />
        </Row>
        <Row label="分支" description="留空使用默认分支。">
          <TextField testID="sync-branch" accessibilityLabel="同步分支" mono value={sync().branch}
            onChange={(branch) => d.change({ branch })} placeholder="默认分支" class="w-36" />
        </Row>
        <Row label="自动同步" description={settings().sync.auto && !sync().auto ? "点击「应用」后停止自动同步。" : "开启并应用后会先同步一次，此后在启动时、词库变更后和每 10 分钟同步。"}>
          <Switch testID="sync-auto" accessibilityLabel="自动同步" checked={sync().auto} onChange={(auto) => d.change({ auto })} />
        </Row>
        <Row stacked>
          <View class="flex-row flex-wrap items-center gap-2">
            <Button testID="sync-test" size="sm" icon="check" label={d.testing() ? "测试中…" : "测试连接"}
              loading={d.testing()} disabled={!d.canTest()} onPress={() => void d.test()} />
            <Button testID="sync-apply" size="sm" variant="primary" label="应用" disabled={!d.canApply()} onPress={d.apply} />
            <If when={d.dirty() || d.testing()}>
              <Button testID="sync-cancel" size="sm" variant="ghost" label="取消" onPress={d.reset} />
            </If>
          </View>
          <If when={d.result()} else={
            <If when={!d.testing() && !d.canApply() && (d.dirty() || !syncConfigured())}>
              <Text class="text-xs text-muted-foreground">先测试连接，再应用设置。测试时不会读写词库。</Text>
            </If>
          }>
            {(r) => <Text testID="sync-test-result" class={`text-xs ${r().ok ? "text-success" : "text-destructive"}`}>{r().text}</Text>}
          </If>
        </Row>
      </Group>
      <Group title="本机数据">
        <Row stacked label="数据目录" description="设置、收藏、查词记录、AI 用量统计和导出的文件都保存在这里。">
          <View class="flex-row items-center gap-2">
            <Text class="flex-1 text-xs text-foreground font-mono" style={{ numberOfLines: 2 }}>{dataDir()}</Text>
            <Button size="sm" icon="folderOpen" label="打开" disabled={!dataDir()} onPress={() => openFolder(dataDir())} />
          </View>
        </Row>
      </Group>
    </View>
  );
}
