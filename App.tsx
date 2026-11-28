// Quick Translator —— NSH 重写版入口
// 旧版对应：DC.Translator（WPF）主窗口 + 托盘 + 全局热键 + 划词弹窗
// 范围（按需求裁剪）：查词/翻译 + 多源结果 + 发音 + 复制。
// 不做：收藏、单词复习、国际化（界面纯中文）、OCR 截图取词（后期扩展）。
//
// ⚠️ 本骨架按文档记忆编写，以下 API 名需对照本地 .nsh/types 或文档核对后微调：
//   signal 元组解构、<Window> 初始 size 属性、Window.open 选项（kind/size）、
//   set_tray / register_global_shortcut 形参、Clipboard 读/写方法名、
//   Input 组件来源与属性（可能来自 nsh/base）、Sound.play、
//   View/Text/Scroll 是模块导出还是全局元素（若是全局元素，从 import 中去掉）。

import { mount, signal, token } from "nsh";
import { Window, Application, set_tray, register_global_shortcut } from "nsh/desktop";
import { View, Text, Scroll, Clipboard, Input } from "nsh";
import { createLookup } from "./src/lookup";
import { ResultCard } from "./src/components/ResultCard";

// ---------- 全局热键动作：读剪贴板 → 弹窗翻译（对应旧版划词取词） ----------
function openQuickLookup() {
  let text = "";
  try {
    text = Clipboard.getText() ?? ""; // TODO 方法名核对（readText?）
  } catch {
    /* 剪贴板非文本或无能力 */
  }
  if (!text.trim()) text = "剪贴板没有文本";
  Window.open(<QuickLookup text={text} />, {
    kind: "popup", // 无边框、失焦自动关闭，适合划词小窗
    size: { width: 400, height: 260 }, // TODO 选项名核对；定位到鼠标位置待实现（displays）
  });
}

// ---------- 主窗口 ----------
function MainApp() {
  const lookup = createLookup();
  const [input, setInput] = signal("");

  return (
    <View style={{ flex: 1, backgroundColor: token("bg") }}>
      {/* 输入行 */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          padding: 12,
          borderBottomWidth: 1,
          borderColor: token("border"),
        }}
      >
        <Input
          value={input()}
          onChangeText={setInput} // TODO 属性名核对（onChange?）
          placeholder="输入单词或句子，回车查询"
          style={{ flex: 1, color: token("fg"), fontSize: 14 }}
          onSubmit={() => lookup.run(input())} // TODO 属性名核对（onSubmitEditing?）
        />
        <Text onPress={() => lookup.run(input())} style={{ color: token("accentFg"), fontSize: 14 }}>
          查询
        </Text>
      </View>

      {/* 结果列表：每个翻译源一张卡片 */}
      <Scroll style={{ flex: 1 }}>
        <View style={{ padding: 12, gap: 10 }}>
          {lookup.slots().map((slot) => (
            <ResultCard key={slot.id} slot={slot} />
          ))}
        </View>
      </Scroll>

      <Text style={{ color: token("muted"), fontSize: 11, padding: 8 }}>
        全局热键 Alt+Q：翻译剪贴板内容
      </Text>
    </View>
  );
}

// ---------- 划词弹窗 ----------
function QuickLookup({ text }: { text: string }) {
  const lookup = createLookup(text); // 打开即查
  return (
    <View style={{ flex: 1, backgroundColor: token("bg"), padding: 12, gap: 8 }}>
      <Text numberOfLines={2} style={{ color: token("muted"), fontSize: 12 }}>
        {text}
      </Text>
      <Scroll style={{ flex: 1 }}>
        <View style={{ gap: 8 }}>
          {lookup.slots().map((slot) => (
            <ResultCard key={slot.id} slot={slot} compact />
          ))}
        </View>
      </Scroll>
    </View>
  );
}

// ---------- 桌面集成：托盘 + 全局热键（需 capabilities.application: true） ----------
set_tray({
  // TODO 形状核对：菜单项字段名（label/title、action/onPress）
  menu: [
    { label: "划词翻译", action: openQuickLookup },
    { label: "退出", action: () => Application.quit() },
  ],
});
register_global_shortcut("Alt+Q", openQuickLookup); // TODO 键名格式核对

mount(
  <Window title="Quick Translator" size={{ width: 440, height: 600 }} minSize={{ width: 340, height: 420 }}>
    <MainApp />
  </Window>
);
