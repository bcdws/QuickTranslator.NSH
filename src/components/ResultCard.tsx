// 单个翻译源的结果卡片：源名 + 状态 + 音标/释义行 + 复制/发音操作。
// 颜色全部取自主题 token（nsh.json theme.cssVars，随系统深浅色切换）。
import { signal, token } from "nsh";
import { View, Text, Clipboard, Sound } from "nsh"; // TODO: Clipboard/Sound 方法名对照 .nsh/types 核对
import { providers } from "../providers";
import type { Slot } from "../lookup";

export function ResultCard({ slot, compact }: { slot: Slot; compact?: boolean }) {
  const [copied, setCopied] = signal(false);
  const label = providers.find((x) => x.id === slot.id)?.label ?? slot.id;

  function copy() {
    if (slot.status !== "ok" || !slot.value) return;
    const text = slot.value.lines.map((l) => l.text).join("\n");
    try {
      Clipboard.setText(text); // TODO 核对（writeText?）
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* 剪贴板不可用 */
    }
  }

  function play() {
    if (slot.status === "ok" && slot.value?.audioUrl) {
      // TODO: Sound.play(url) 形状核对；音频主机需在 capabilities.network.hosts 放行
      (Sound as any).play?.(slot.value.audioUrl);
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
        {slot.status === "ok" && slot.value?.audioUrl && (
          <Text onPress={play} style={{ color: token("accentFg"), fontSize: 12 }}>
            发音
          </Text>
        )}
        {slot.status === "ok" && (
          <Text onPress={copy} style={{ color: token("accentFg"), fontSize: 12 }}>
            {copied() ? "已复制" : "复制"}
          </Text>
        )}
      </View>

      {slot.status === "loading" && (
        <Text style={{ color: token("muted"), fontSize: 13 }}>查询中…</Text>
      )}

      {slot.status === "error" && (
        <Text style={{ color: token("negative"), fontSize: 13 }}>
          查询失败（{slot.error}）
        </Text>
      )}

      {slot.status === "ok" && slot.value && (
        <View style={{ gap: 4 }}>
          {slot.value.phonetic ? (
            <Text style={{ color: token("accentFg"), fontSize: 14 }}>{slot.value.phonetic}</Text>
          ) : null}
          {slot.value.lines.map((l, i) => (
            <Text key={i} style={{ color: token("fg"), fontSize: compact ? 14 : 15 }}>
              {l.pos ? `[${l.pos}] ` : ""}
              {l.text}
            </Text>
          ))}
          {/* 例句（dict.cn）：英文例句 + 中文翻译 */}
          {slot.value.examples?.length ? (
            <View style={{ gap: 4, marginTop: 4 }}>
              {slot.value.examples.slice(0, 3).map((ex, i) => (
                <View key={i} style={{ gap: 1 }}>
                  <Text style={{ color: token("fg"), fontSize: 13 }}>{ex.en}</Text>
                  {ex.zh.map((z, j) => (
                    <Text key={j} style={{ color: token("muted"), fontSize: 13 }}>
                      {z}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          ) : null}
          {/* 近义词/变形（dict.cn） */}
          {slot.value.related?.length ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
              {slot.value.related.slice(0, 8).map((r, i) => (
                <Text key={i} style={{ color: token("accentFg"), fontSize: 12 }}>
                  {r.word}
                  {r.note ? ` ${r.note}` : ""}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}
