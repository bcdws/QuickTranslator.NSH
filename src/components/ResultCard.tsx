// 单个翻译源的结果卡片：源名 + 状态 + 音标/释义行 + 复制/发音操作。
// 颜色全部取自主题 token（nsh.json theme.cssVars，随系统深浅色切换）。
// API 依据 .nsh/types/nsh/index.d.ts：
//   Clipboard.writeText(text)（:391）、Sound.load(src)→Sound，sound.play({volume})（:572）。
// 列表 key：JSX 无 key prop（types.d.ts:195 无 IntrinsicElements 键声明），
// 用全局 <Each of= key=>（globals.d.ts:58），key 回调按 item 定行。
import { signal, token } from "nsh";
import { View, Text, Clipboard, Sound } from "nsh";
import { providers } from "../providers";
import type { Slot } from "../lookup";

export function ResultCard({ slot, compact }: { slot: Slot; compact?: boolean }) {
  const copied = signal(false);
  const label = providers.find((x) => x.id === slot.id)?.label ?? slot.id;

  function copy() {
    if (slot.status !== "ok" || !slot.value) return;
    const text = slot.value.lines.map((l) => l.text).join("\n");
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
    if (slot.status === "ok" && slot.value?.audioUrl) {
      // 短发音（mp3，几秒）：Sound.load 解码进内存后 play；失败静默（网络权限已由 capabilities 放行）
      Sound.load(slot.value.audioUrl)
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
        padding: compact ? 10 : 12,
        gap: 6,
      }}
    >
      {/* 标题行：源名 + 状态 + 操作 */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ color: token("muted"), fontSize: 12 }}>{label}</Text>
        <View style={{ flex: 1 }} />
        <If when={slot.status === "ok" && slot.value?.audioUrl}>
          <Text onPress={play} style={{ color: token("accentFg"), fontSize: 12 }}>
            发音
          </Text>
        </If>
        <If when={slot.status === "ok"}>
          <Text onPress={copy} style={{ color: token("accentFg"), fontSize: 12 }}>
            {copied() ? "已复制" : "复制"}
          </Text>
        </If>
      </View>

      <If when={slot.status === "loading"}>
        <Text style={{ color: token("muted"), fontSize: 13 }}>查询中…</Text>
      </If>

      <If when={slot.status === "error"}>
        <Text style={{ color: token("negative"), fontSize: 13 }}>查询失败（{slot.error}）</Text>
      </If>

      <If when={slot.status === "ok" && slot.value}>
        <View style={{ gap: 4 }}>
          <If when={slot.value?.phonetic}>
            <Text style={{ color: token("accentFg"), fontSize: 14 }}>{slot.value?.phonetic}</Text>
          </If>
          <Each of={slot.value?.lines} key="index">
            {(line) => (
              <Text style={{ color: token("fg"), fontSize: compact ? 14 : 15 }}>
                {line().pos ? `[${line().pos}] ` : ""}
                {line().text}
              </Text>
            )}
          </Each>
          {/* 例句（dict.cn）：英文例句 + 中文翻译 */}
          <If when={slot.value?.examples?.length}>
            <View style={{ gap: 4, marginTop: 4 }}>
              <Each of={slot.value?.examples?.slice(0, 3)} key="index">
                {(ex) => (
                  <View style={{ gap: 1 }}>
                    <Text style={{ color: token("fg"), fontSize: 13 }}>{ex().en}</Text>
                    <Each of={ex().zh} key="index">
                      {(z) => (
                        <Text style={{ color: token("muted"), fontSize: 13 }}>{z()}</Text>
                      )}
                    </Each>
                  </View>
                )}
              </Each>
            </View>
          </If>
          {/* 近义词/变形（dict.cn） */}
          <If when={slot.value?.related?.length}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
              <Each of={slot.value?.related?.slice(0, 8)} key="index">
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
