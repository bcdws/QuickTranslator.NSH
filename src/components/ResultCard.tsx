// 单个翻译源的结果卡片：源名 + 状态 + 音标/释义行 + 复制/发音操作。
// 颜色全部取自主题 token（nsh.json theme.cssVars，随系统深浅色切换）。
// API 依据 .nsh/types/nsh/index.d.ts：
//   Clipboard.writeText(text)（:391）、Sound.load(src)→Sound，sound.play({volume})（:572）。
// 列表 key：JSX 无 key prop（types.d.ts:195 无 IntrinsicElements 键声明），
// 用全局 <Each of= key=>（globals.d.ts:58），key 回调按 item 定行。
// props 惯例（nsh 编译器要求）：props 是响应式代理，解构会丢响应性——
// 全程通过 props.slot 属性访问读取（编译器把 JSX 内的访问包装为跟踪表达式）。
import { signal, token } from "nsh";
import { View, Text, Clipboard, Sound } from "nsh";
import { providers } from "../providers";
import type { Slot } from "../lookup";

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

  return (
    <View
      style={{
        backgroundColor: token("card"),
        borderWidth: 1,
        borderColor: token("border"),
        borderRadius: 12,
        padding: props.compact ? 10 : 12,
        gap: 6,
      }}
    >
      {/* 标题行：源名 + 状态 + 操作 */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ color: token("muted"), fontSize: 12 }}>
          {providers.find((x) => x.id === props.slot.id)?.label ?? props.slot.id}
        </Text>
        <View style={{ flex: 1 }} />
        <If when={props.slot.status === "ok" && props.slot.value?.audioUrl}>
          <Text onPress={play} style={{ color: token("accentFg"), fontSize: 12 }}>
            发音
          </Text>
        </If>
        <If when={props.slot.status === "ok"}>
          <Text onPress={copy} style={{ color: token("accentFg"), fontSize: 12 }}>
            {copied() ? "已复制" : "复制"}
          </Text>
        </If>
      </View>

      <If when={props.slot.status === "loading"}>
        <If when={props.slot.partial}>
          {/* 流式源（AI）：增量文本实时显示 */}
          <Text style={{ color: token("fg"), fontSize: props.compact ? 14 : 15 }}>{props.slot.partial}</Text>
        </If>
        <If when={!props.slot.partial}>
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
