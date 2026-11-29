// 单个翻译源的结果行（同一块结果面板内）：源名 + 复制 + 加载 / 出错 / 结果。
// 发音统一放在标题栏（SessionActions.PronounceButton），不再每个源一个喇叭。
// 只用 ui 层控件；颜色、圆角、字号都来自令牌与刻度。
// 动效：结果到达时上浮 8pt 淡入（slow, ease-out）；复制成功图标由「复制」切换为「对勾」（base）。
import { createMotion, effect, signal, Text, View, Clipboard, type JSX } from "nsh";
import { Icon, IconButton, Skeleton, Spinner, motion, Button } from "../ui";
import { providerLabel } from "../providers";
import { settings } from "../settings";
import type { Slot } from "../lookup";

/** 不适用的源（不是单词、未配置）不显示卡片 */
export function isSlotHidden(slot: Slot): boolean {
  return slot.status === "error" && /not-a-word|not-configured/.test(slot.error ?? "");
}

export function errorText(error?: string): string {
  if (!error) return "查询失败";
  if (/no-entry|no-translation/.test(error)) return "没有查到结果";
  if (/HTTP 401|HTTP 403/.test(error)) return "认证失败，请检查设置中的密钥";
  if (/HTTP 429|rate.?limit|usage limit|quota|insufficient/i.test(error))
    return "额度用完或请求太频繁，稍后再试，或在设置里换一个模型";
  if (/timeout|network|fetch/i.test(error)) return "网络不通，稍后再试";
  return `查询失败：${error}`;
}

/** 正文字号档位（弹框可调） */
export type TextScale = "sm" | "md" | "lg" | "xl";
const BODY: Record<TextScale, string> = { sm: "text-xs", md: "text-sm", lg: "text-base", xl: "text-lg" };

/** 长释义默认只显示前两三个分句（dict.cn 的 check 一条能有一屏），需要时手动展开 */
const CLAMP = 140;
function clampText(text: string): { shown: string; clipped: boolean } {
  if (text.length <= CLAMP) return { shown: text, clipped: false };
  const boundary = Math.max(
    text.lastIndexOf("；", CLAMP),
    text.lastIndexOf(";", CLAMP),
    text.lastIndexOf("，", CLAMP),
    text.lastIndexOf(",", CLAMP),
    text.lastIndexOf("、", CLAMP),
    text.lastIndexOf(" ", CLAMP)
  );
  const end = boundary > CLAMP / 2 ? boundary : CLAMP;
  return { shown: `${text.slice(0, end)}…`, clipped: true };
}

function MeaningLine(props: { pos?: string; text: string; body: string }) {
  const expanded = signal(false);
  const clamp = clampText(props.text);
  return (
    <View class="gap-0.5">
      <Text class={`${props.body} text-foreground`}>
        <If when={props.pos}>
          <Text class="text-muted-foreground">{props.pos} </Text>
        </If>
        {expanded() ? props.text : clamp.shown}
      </Text>
      <If when={clamp.clipped}>
        <Button
          size="sm"
          variant="ghost"
          class="self-start -ml-1"
          label={expanded() ? "收起" : "展开全文"}
          onPress={() => expanded.set(!expanded())}
        />
      </If>
    </View>
  );
}

export function ResultCard(props: { slot: Slot; scale?: TextScale; testID?: string }) {
  const copied = signal(false);
  const content = createMotion();
  const glyph = createMotion();
  const body = () => BODY[props.scale ?? "md"];

  // 结果到达（loading → ok）时内容上浮淡入
  let lastStatus = "";
  effect(() => {
    const status = props.slot.status;
    if (status === "ok" && lastStatus !== "ok") void content.play(motion.riseIn());
    lastStatus = status;
  });

  function copy() {
    if (props.slot.status !== "ok" || !props.slot.value) return;
    const text = props.slot.value.lines.map((l) => (l.pos ? `${l.pos} ${l.text}` : l.text)).join("\n");
    Clipboard.writeText(text)
      .then(() => {
        copied.set(true);
        void glyph.play(motion.glyphIn);
        setTimeout(() => {
          copied.set(false);
          void glyph.play(motion.glyphIn);
        }, 1500);
      })
      .catch(() => {});
  }

  const label = () => providerLabel(props.slot.id);

  return (
    <View testID={props.testID} class="gap-1.5 px-3 py-2.5">
      <View class="gap-2">
        {/* 标题行：源名 + 操作 */}
        <View class="h-6 flex-row items-center gap-1">
          <Text class="flex-1 text-xs font-medium text-muted-foreground">{label()}</Text>
          <If when={props.slot.status === "ok"}>
            <IconButton size="sm" icon="copy" label={copied() ? "已复制" : "复制释义"} onPress={copy}>
              <View style={glyph.style}>
                <Icon name={copied() ? "check" : "copy"} size="sm" tone={copied() ? "success" : "muted"} />
              </View>
            </IconButton>
          </If>
        </View>

        {/* 加载：流式源显示已到达的文字 + 细进度条；其余显示占位条 */}
        <If when={props.slot.status === "loading"}>
          <If
            when={props.slot.partial}
            else={
              <View class="gap-2">
                <Skeleton class="w-2/3" />
                <Skeleton class="w-1/2" />
              </View>
            }
          >
            <Text class={`${body()} text-foreground`}>
              {props.slot.partial}
            </Text>
            <Spinner label="正在生成" />
          </If>
        </If>

        <If when={props.slot.status === "error"}>
          <View class="flex-row items-center gap-1.5">
            <Icon name="circleAlert" size="sm" tone="muted" />
            <Text class="flex-1 text-xs text-muted-foreground">{errorText(props.slot.error)}</Text>
          </View>
        </If>

        <If when={props.slot.status === "ok" && props.slot.value}>
          <View class="gap-1" style={content.style} selectable>
            <If when={props.slot.value?.phonetic}>
              <Text class="text-sm text-highlight">{props.slot.value?.phonetic}</Text>
            </If>
            <Each of={props.slot.value?.lines ?? []} key={(l) => `${l.pos ?? ""}|${l.text}`}>
              {(line) => <MeaningLine pos={line().pos} text={line().text} body={body()} />}
            </Each>
            {/* 例句（dict.cn）：英文 + 中文翻译 */}
            <If when={props.slot.value?.examples?.length}>
              <View class="mt-1 gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">例句</Text>
                <Each of={props.slot.value?.examples?.slice(0, settings().exampleCount) ?? []} key={(ex) => ex.en}>
                  {(ex) => (
                    <View class="mb-1.5">
                      <Text class="text-xs text-foreground">
                        {ex().en}
                      </Text>
                      <View class="mt-0.5">
                        <Text class="text-xs text-muted-foreground">{ex().zh.join(" ")}</Text>
                      </View>
                    </View>
                  )}
                </Each>
              </View>
            </If>
            {/* 近义词 / 变形（dict.cn） */}
            <If when={props.slot.value?.related?.length}>
              <View class="mt-1 flex-row flex-wrap gap-x-2 gap-y-1">
                <Each of={props.slot.value?.related?.slice(0, 8) ?? []} key={(r) => r.word}>
                  {(r) => (
                    <Text class="text-xs text-highlight">
                      {r().word}
                      {r().note ? ` ${r().note}` : ""}
                    </Text>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </If>
      </View>
    </View>
  );
}
