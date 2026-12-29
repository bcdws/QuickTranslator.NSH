// 设置窗口持有编辑中的内容和各分区滚动位置。只有选中的分区挂载，离开即清理录制和请求。
import { cleanup, createMotion, Scroll, signal, Text, View } from "nsh";
import { openFolder } from "../export";
import { dataDir, flushSettings, loadSettings, readError, rebuildSettings, recovering, saveError } from "../settings";
import { currentSettingsSection, setSettingsSection, type SettingsSection } from "../store/nav";
import { Button, confirm, createToaster, Icon, motion, SectionTitle, SideTabs, type IconName } from "../ui";
import { AboutSection } from "./settings/AboutSection";
import { AiActions, AiSection, createAiDraft } from "./settings/AiSection";
import { AppearanceSection } from "./settings/AppearanceSection";
import { CaptureSection } from "./settings/CaptureSection";
import { createSyncDraft, DataSection } from "./settings/DataSection";
import { GeneralSection } from "./settings/GeneralSection";
import { createProvidersDraft, ProvidersSection } from "./settings/ProvidersSection";

const SECTIONS: { value: SettingsSection; label: string; icon: IconName }[] = [
  { value: "general", label: "常规", icon: "settings" },
  { value: "appearance", label: "外观", icon: "eye" },
  { value: "capture", label: "取词与截图", icon: "search" },
  { value: "providers", label: "翻译服务", icon: "languages" },
  { value: "ai", label: "AI 模型", icon: "sparkles" },
  { value: "sync", label: "数据与同步", icon: "refresh" },
  { value: "about", label: "关于", icon: "info" },
];

// 窗口关闭、退出应用和更新重启共用确认流程。切换分区不打断编辑。
let pendingSections: (() => string[]) | undefined;
let confirming = false;
export async function confirmSettingsLeave(): Promise<boolean> {
  if (confirming) return false;
  const pending = pendingSections?.() ?? [];
  if (!pending.length) return true;
  confirming = true;
  try {
    return await confirm({
      title: "放弃未应用的更改？",
      description: `「${pending.join("」「")}」还有未应用的更改。取消后可以继续编辑。`,
      confirmLabel: "放弃更改",
      destructive: true,
    });
  } finally {
    confirming = false;
  }
}

function Recovery() {
  const rebuild = async () => {
    if (await confirm({
      title: "备份原文件并重建设置？",
      description: "原设置将备份到数据目录。新设置会使用默认值，需要重新配置翻译服务和同步。收藏和查词记录会保留。",
      confirmLabel: "备份并重建",
      destructive: true,
    })) await rebuildSettings();
  };
  return (
    <View class="flex-1 justify-center gap-4 p-6">
      <SectionTitle title="暂时无法加载设置" level="page" />
      <Text testID="settings-read-error" class="text-sm text-destructive">{readError()}</Text>
      <Text class="text-sm text-foreground">当前使用默认设置，已暂停写入以保护原文件。检查文件权限或占用情况后重试。</Text>
      <View class="flex-row flex-wrap gap-2">
        <Button testID="settings-reload" variant="primary" label="重新读取" disabled={recovering()} onPress={() => void loadSettings()} />
        <Button icon="folderOpen" label="打开数据目录" onPress={() => openFolder(dataDir())} />
        <Button testID="settings-rebuild" variant="ghost" label="备份并重建" disabled={recovering()} onPress={() => void rebuild()} />
      </View>
    </View>
  );
}

function SaveWarning() {
  const retrying = signal(false);
  const retry = async () => {
    retrying.set(true);
    await flushSettings();
    retrying.set(false);
  };
  return (
    <View class="flex-row items-center gap-2 border-t border-border bg-card px-4 py-3">
      <Icon name="circleAlert" tone="destructive" />
      <Text testID="settings-save-error" class="flex-1 text-xs text-destructive" style={{ numberOfLines: 3 }}>
        {saveError()} 更改已生效，重启后可能丢失。
      </Text>
      <Button testID="settings-save-retry" size="sm" label="重试保存" disabled={retrying()} onPress={() => void retry()} />
    </View>
  );
}

function SettingsContent() {
  const ai = createAiDraft();
  const providers = createProvidersDraft();
  const sync = createSyncDraft();
  const drafts: Partial<Record<SettingsSection, { dirty: () => boolean }>> = { ai, providers, sync };
  const dirty = (key: SettingsSection) => drafts[key]?.dirty() ?? false;
  pendingSections = () => SECTIONS.filter((s) => dirty(s.value)).map((s) => s.label);
  cleanup(() => { pendingSections = undefined; });

  const positions: Partial<Record<SettingsSection, number>> = {};
  const toaster = createToaster();
  const toast = (text: string) => toaster.show({ icon: "check", text }, { id: "settings", timeout: 1800 });

  function Pane(props: { section: SettingsSection }) {
    const section = props.section;
    const content = createMotion({ enter: motion.labelIn });
    return (
      <Scroll class="flex-1" testID="settings-scroll"
        contentOffset={{ y: positions[section] ?? 0 }}
        onScroll={(e) => { positions[section] = Math.max(0, e.offset.y); }}>
        <View class="p-5" style={content.style}>
          <If when={section === "general"}><GeneralSection /></If>
          <If when={section === "appearance"}><AppearanceSection /></If>
          <If when={section === "capture"}><CaptureSection /></If>
          <If when={section === "providers"}><ProvidersSection draft={providers} toast={toast} /></If>
          <If when={section === "ai"}><AiSection draft={ai} toast={toast} /></If>
          <If when={section === "sync"}><DataSection draft={sync} /></If>
          <If when={section === "about"}><AboutSection confirmLeave={confirmSettingsLeave} /></If>
        </View>
      </Scroll>
    );
  }

  return (
    <View class="flex-1 flex-row bg-background">
      <View class="w-44 border-r border-border p-2">
        <SideTabs
          accessibilityLabel="设置分区"
          options={SECTIONS.map((s) => ({ ...s, status: dirty(s.value) ? "未应用" : undefined }))}
          value={currentSettingsSection()}
          onChange={(v) => setSettingsSection(v as SettingsSection)}
        />
      </View>
      <View class="flex-1">
        <Each of={[currentSettingsSection()]} key={(s) => s}>
          {(section) => <Pane section={section()} />}
        </Each>
        <If when={currentSettingsSection() === "ai" && ai.view() === "config"}>
          <AiActions draft={ai} toast={toast} />
        </If>
        <If when={saveError()}><SaveWarning /></If>
        <toaster.Host />
      </View>
    </View>
  );
}

export function SettingsPage() {
  return (
    <If when={!readError()} else={<Recovery />}>
      <SettingsContent />
    </If>
  );
}
