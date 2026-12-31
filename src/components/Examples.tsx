// 例句区（复习卡、收藏详情）：英文例句 + 被遮挡条盖住的中文翻译（点击显示 / 遮住，T 切换全部），
// 生成 / 重新生成例句，生成中、失败、未配置 AI 的提示。
// 动效：遮挡条淡入淡出（fast）；新例句上浮 4pt 淡入（labelIn）。
import { createMotion, effect, signal, untracked, Text, View } from "nsh";
import { Button, Spinner, SectionTitle, Tip, motion } from "../ui";
import { canGenerateExamples, examplesAvailable, generateExamples, parseExamples } from "../examples";
import { starOf } from "../store/library";
import { errorText } from "../util";

/** 正在生成的词（跨卡片共享，避免重复请求） */
const generating = signal<Set<string>>(new Set());
const failed = signal<Record<string, string>>({});

export function requestExamples(word: string, explain: string): void {
  const key = word.toLowerCase();
  if (generating().has(key)) return;
  generating.update((s) => new Set(s).add(key));
  failed.update((f) => ({ ...f, [key]: "" }));
  generateExamples(word, explain)
    .catch((e: unknown) => failed.update((f) => ({ ...f, [key]: errorText(e) })))
    .finally(() =>
      generating.update((s) => {
        const n = new Set(s);
        n.delete(key);
        return n;
      })
    );
}

export function ExamplesSection(props: {
  word: string;
  /** 全部翻译显示（T 切换）；单条点击可单独切换 */
  revealAll?: boolean;
}) {
  const star = () => starOf(props.word);
  const items = () => parseExamples(star()?.examples ?? "");
  const busy = () => generating().has(props.word.toLowerCase());
  const error = () => failed()[props.word.toLowerCase()];
  // 单条的显示状态；T 切换全部时清空
  const shown = signal<Record<number, boolean>>({});
  effect(() => {
    void props.revealAll;
    untracked(() => shown.set({}));
  });
  const appear = createMotion();
  effect(() => {
    void star()?.examples;
    untracked(() => void appear.play(motion.labelIn));
  });

  const isShown = (i: number) => shown()[i] ?? !!props.revealAll;

  return (
    <If when={canGenerateExamples(props.word)}>
      <View class="gap-2">
        <SectionTitle
          title="例句"
          trailing={
            <Button
              size="sm"
              variant="ghost"
              icon="sparkles"
              label={items().length ? "重新生成" : "生成例句"}
              loading={busy()}
              disabled={busy() || !examplesAvailable()}
              tooltip={examplesAvailable() ? undefined : "生成例句需要 AI，请先在「设置 → AI 模型」中配置"}
              onPress={() => requestExamples(props.word, star()?.explain ?? "")}
            />
          }
        />
        <If when={busy()}>
          <Text class="text-xs text-muted-foreground">正在生成例句…</Text>
          <Spinner label="正在生成例句" />
        </If>
        <If when={!busy() && error() && !/not-configured/.test(error() ?? "")}>
          <Text class="text-xs text-destructive">例句生成失败，请稍后重试</Text>
        </If>
        <If when={!busy() && !items().length && !examplesAvailable()}>
          <Text class="text-xs text-muted-foreground">生成例句需要 AI，请先在「设置 → AI 模型」中配置。</Text>
        </If>
        <View class="gap-3" style={appear.style}>
          <Each of={items()} key={(e) => e.en}>
            {(ex, i) => (
              <View class="gap-1">
                <Text class="text-sm text-foreground">{ex().en}</Text>
                <If when={ex().zh}>
                  <View
                    role="button"
                    focusable
                    accessibilityLabel={isShown(i()) ? ex().zh : "点击显示翻译"}
                    onPress={() => shown.update((s) => ({ ...s, [i()]: !isShown(i()) }))}
                    tooltip={<Tip text={isShown(i()) ? "点击遮住翻译，按 T 切换全部" : "点击显示翻译，按 T 显示全部"} />}
                    class="self-start rounded-(--radius-sm) focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Text class="text-sm text-muted-foreground">{ex().zh}</Text>
                    {/* 遮挡条：盖住翻译，淡出后露出 */}
                    <View
                      class="absolute inset-0 rounded-(--radius-sm) bg-mask transition-opacity duration-180 ease-out motion-reduce:transition-none"
                      classList={{ "opacity-0": isShown(i()), "opacity-100": !isShown(i()) }}
                    />
                  </View>
                </If>
              </View>
            )}
          </Each>
        </View>
      </View>
    </If>
  );
}
