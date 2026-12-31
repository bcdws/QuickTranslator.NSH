// 单个翻译源的结果行（同一块结果面板内）：源名 + 复制 + 加载 / 出错 / 结果。
// 发音统一放在标题栏（SessionActions.PronounceButton），不再每个源一个喇叭。
// 只用 ui 层控件；颜色、圆角、字号都来自令牌与刻度。
// 动效：结果到达时上浮 8pt 淡入（slow, ease-out）；复制成功图标由「复制」切换为「对勾」（base）。
import { createMotion, effect, signal, Text, View } from "nsh";
import { Icon, Skeleton, Spinner, motion, Button } from "../ui";
import { providerLabel } from "../providers";
import { linesText, type Slot } from "../lookup";
import { CopyButton } from "./CopyButton";

/** 未配置的源不显示卡片 */
export const isSlotHidden = (slot: Slot) => slot.status === "error" && /not-configured/.test(slot.error ?? "");

export function slotError(error?: string): string {
  if (!error) return "查询失败";
  if (/no-entry|no-translation/.test(error)) return "没有查到结果";
  if (/ai-timeout/.test(error)) return "响应超时（30 秒没有收到任何内容），稍后再试";
  if (/HTTP 401|HTTP 403/.test(error)) return "认证失败，请检查设置中的密钥";
  if (/HTTP 429|rate.?limit|usage limit|quota|insufficient/i.test(error))
    return "额度用完或请求太频繁，稍后再试，或在设置里换一个模型";
  if (/timeout|network|fetch/i.test(error)) return "网络不通，稍后再试";
  return `查询失败：${error}`;
}

/** 长释义默认只显示前两三个分句，需要时手动展开 */
const CLAMP = 140;
function clampText(text: string): { shown: string; clipped: boolean } {
  if (text.length <= CLAMP) return { shown: text, clipped: false };
  const boundary = Math.max(..."；;，,、 ".split("").map((c) => text.lastIndexOf(c, CLAMP)));
  const end = boundary > CLAMP / 2 ? boundary : CLAMP;
  return { shown: `${text.slice(0, end)}…`, clipped: true };
}

function MeaningLine(props: { pos?: string; text: string }) {
  const expanded = signal(false);
  const clamp = clampText(props.text);
  return (
    <View class="gap-0.5">
      <Text class="text-sm text-foreground">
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

export function ResultCard(props: { slot: Slot; testID?: string }) {
  const content = createMotion();

  // 结果到达（loading → ok）时内容上浮淡入
  let lastStatus = "";
  effect(() => {
    const status = props.slot.status;
    if (status === "ok" && lastStatus !== "ok") void content.play(motion.riseIn());
    lastStatus = status;
  });

  return (
    <View testID={props.testID} class="gap-1.5 px-3 py-2.5">
      <View class="gap-2">
        {/* 标题行：源名 + 操作 */}
        <View class="h-6 flex-row items-center gap-1">
          <Text class="flex-1 text-xs font-medium text-muted-foreground">{providerLabel(props.slot.id)}</Text>
          <If when={props.slot.status === "ok"}>
            <CopyButton label="复制释义" text={() => linesText(props.slot.value)} />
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
            <Text class="text-sm text-foreground">{props.slot.partial}</Text>
            <Spinner label="正在生成" />
          </If>
        </If>

        <If when={props.slot.status === "error"}>
          <View class="flex-row items-center gap-1.5">
            <Icon name="circleAlert" size="sm" tone="muted" />
            <Text class="flex-1 text-xs text-muted-foreground">{slotError(props.slot.error)}</Text>
          </View>
        </If>

        <If when={props.slot.status === "ok" && props.slot.value}>
          <View class="gap-1" style={content.style} selectable>
            <If when={props.slot.value?.phonetic}>
              <Text class="text-sm text-highlight">{props.slot.value?.phonetic}</Text>
            </If>
            <Each of={props.slot.value?.lines ?? []} key={(l) => `${l.pos ?? ""}|${l.text}`}>
              {(line) => <MeaningLine pos={line().pos} text={line().text} />}
            </Each>
          </View>
        </If>
      </View>
    </View>
  );
}
