// 单个翻译源的结果卡片：源名 + 状态 + 音标/释义行 + 复制/发音操作。
// 玻璃拟态（问题④）：半透明 card token + backdropFilter 系统模糊 + 柔和投影，
// 深浅色由 token 自动切换（nsh.json theme.cssVars）。
// nsh 组件（问题③）：Button 承担复制/发音（无障碍语义 + press 态），Progress 承担加载指示。
// API 依据：
//   Button/Progress（nsh/base base.d.ts:2738/4540——无样式 press target/进度条，外观全由 app 给）
//   Clipboard.writeText（nsh/index.d.ts:391）、Sound.load→play（:572）
//   ViewStyle.backdropFilter/boxShadow（nsh/types types.d.ts:378 附近）
// props 惯例（nsh 编译器要求）：props 是响应式代理，解构会丢响应性——全程 props.xx 访问。
import { signal, token, type ViewStyle } from "nsh";
import { View, Text, Clipboard, Sound } from "nsh";
import { Button, Progress } from "nsh/base";
import { providers } from "../providers";
import type { Slot } from "../lookup";

// 玻璃卡片外观：半透明底 + 背后模糊 + 细高光描边 + 柔和投影
// （blur 值直接写 16：nsh 的 number token（'16px'）在无头测试环境里解析不到，不 token 化；
//   深浅色差异由 card/border/shadowColor 三个 color token 承担）
const glassCard: ViewStyle = {
  backgroundColor: token("card"),
  backdropFilter: "blur(16px)",
  borderWidth: 1,
  borderColor: token("border"),
  borderRadius: 14,
  boxShadow: [{ x: 0, y: 6, blur: 24, spread: 0, color: token("shadowColor") }],
};

export function ResultCard(props: { slot: Slot; compact?: boolean }) {
  const copied = signal(false);

  function copy() {
    if (props.slot.status !== "ok" || !props.slot.value) return;
    const text = props.slot.value.lines.map((l) => l.text).join("\n");
    Clipboard.writeText(text)
      .then(() => {
        copied.set(true);
        setTimeout(() => copied.set(false), 1500);
      })
      .catch(() => {
        /* 剪贴板不可用 */
      });
  }

  function play() {
    if (props.slot.status === "ok" && props.slot.value?.audioUrl) {
      // 短发音（mp3，几秒）：Sound.load 解码进内存后 play；失败静默（网络权限已由 capabilities 放行）
      Sound.load(props.slot.value.audioUrl)
        .then((s) => s.play())
        .catch(() => {});
    }
  }

  // 小操作钮（复制/发音）：Button 提供语义与按压态，样式自给
  const actionBtn = (label: string, handler: () => void) => (
    <Button
      onPress={handler}
      style={{
        paddingTop: 2,
        paddingBottom: 2,
        paddingLeft: 6,
        paddingRight: 6,
      }}
    >
      <Text style={{ color: token("accentFg"), fontSize: 12 }}>{label}</Text>
    </Button>
  );

  return (
    <View
      style={{
        ...glassCard,
        padding: props.compact ? 10 : 12,
        gap: 6,
      }}
    >
      {/* 标题行：源名 + 操作 */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={{ color: token("muted"), fontSize: 12, fontWeight: "600" }}>
          {providers.find((x) => x.id === props.slot.id)?.label ?? props.slot.id}
        </Text>
        <View style={{ flex: 1 }} />
        {props.slot.status === "ok" && props.slot.value?.audioUrl ? actionBtn("发音", play) : null}
        {props.slot.status === "ok" ? actionBtn(copied() ? "已复制" : "复制", copy) : null}
      </View>

      <If when={props.slot.status === "loading"}>
        <If when={props.slot.partial}>
          {/* 流式源（AI）：增量文本实时显示 + 底部细进度条 */}
          <Text style={{ color: token("fg"), fontSize: props.compact ? 14 : 15 }}>{props.slot.partial}</Text>
          <Progress
            indeterminate
            trackStyle={{ height: 2, borderRadius: 1, backgroundColor: token("border") }}
            indicatorStyle={{ backgroundColor: token("accent") }}
          />
        </If>
        <If when={!props.slot.partial}>
          {/* 非流式源：不定进度条 + 占位文案 */}
          <Progress
            indeterminate
            trackStyle={{ height: 2, borderRadius: 1, backgroundColor: token("border") }}
            indicatorStyle={{ width: "35%", borderRadius: 1, backgroundColor: token("accent") }}
          />
          <Text style={{ color: token("muted"), fontSize: 13 }}>查询中…</Text>
        </If>
      </If>

      <If when={props.slot.status === "error"}>
        <Text style={{ color: token("negative"), fontSize: 13 }}>查询失败（{props.slot.error}）</Text>
      </If>

      <If when={props.slot.status === "ok" && props.slot.value}>
        <View style={{ gap: 4 }}>
          <If when={props.slot.value?.phonetic}>
            <Text style={{ color: token("accentFg"), fontSize: 14 }}>{props.slot.value?.phonetic}</Text>
          </If>
          <Each of={props.slot.value?.lines} key="index">
            {(line) => (
              <Text style={{ color: token("fg"), fontSize: props.compact ? 14 : 15 }}>
                {line().pos ? `[${line().pos}] ` : ""}
                {line().text}
              </Text>
            )}
          </Each>
          {/* 例句（dict.cn）：英文例句 + 中文翻译 */}
          <If when={props.slot.value?.examples?.length}>
            <View style={{ gap: 4, marginTop: 4 }}>
              <Each of={props.slot.value?.examples?.slice(0, 3)} key="index">
                {(ex) => (
                  <View style={{ gap: 1 }}>
                    <Text style={{ color: token("fg"), fontSize: 13 }}>{ex().en}</Text>
                    <Each of={ex().zh} key="index">
                      {(z) => <Text style={{ color: token("muted"), fontSize: 13 }}>{z()}</Text>}
                    </Each>
                  </View>
                )}
              </Each>
            </View>
          </If>
          {/* 近义词/变形（dict.cn） */}
          <If when={props.slot.value?.related?.length}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
              <Each of={props.slot.value?.related?.slice(0, 8)} key="index">
                {(r) => (
                  <Text style={{ color: token("accentFg"), fontSize: 12 }}>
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
  );
}
