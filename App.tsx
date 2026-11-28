// Quick Translator —— NSH 重写版入口
// 旧版对应：DC.Translator（WPF）主窗口 + 托盘 + 全局热键 + 划词弹窗
// 范围（按需求裁剪）：查词/翻译 + 多源结果 + 发音 + 复制。
// 不做：收藏、单词复习、国际化（界面纯中文）、OCR 截图取词（后期扩展）。
// API 依据 .nsh/types（nsh 0.7.2）：
//   Tray.set(TrayOptions)（desktop.d.ts:303）、GlobalShortcut.register(shortcut, onPress)（:310）、
//   Window.open(() => Element, WindowOptions)（:36，options.id 必填）、
//   Application.setQuitMode("explicit")（:543，关窗不退出、驻留托盘）、
//   Clipboard.readText()（index.d.ts:391）、Input 来自 nsh/base（base.d.ts:6444）。
import { mount, signal, token } from "nsh";
import { Window, Application, Tray, GlobalShortcut, displays } from "nsh/desktop";
import { View, Text, Scroll, Clipboard } from "nsh";
import { Input, TitleBar, Button } from "nsh/base";
import { createLookup } from "./src/lookup";
import { ResultCard } from "./src/components/ResultCard";
import { SettingsWindow } from "./src/components/SettingsWindow";
import { loadSettings, settings } from "./src/settings";
import { setHelperCallbacks, watchHelperSettings, type CapturedInfo } from "./src/helperProc";
import { extractSentence, type CaptureContext } from "./src/context";
import type { ResizeEdge } from "nsh/types";

// 主窗口开闭（受控）：右上角 X 关闭只是隐藏，托盘菜单可再打开。
const mainOpen = signal(true);
// 设置窗口开闭（kind: dialog，Escape/关钮可关）
const settingsOpen = signal(false);

// ---------- 全局热键动作：读剪贴板 → 弹窗翻译（对应旧版划词取词） ----------
// 无上下文路径（Alt+Q/托盘）：不知来源程序与所在句，context 传 null，占位符填空。
function openQuickLookup() {
  openQuickLookupWith(null);
}

// 取词路径：helper 带出 app/title/段落 + 鼠标物理像素坐标，主程序提取句子后随查询传给 AI 源
//（旧版对应：Bootstrapper.TextCaptured(text, context) → Definition 窗口）。
// 弹窗定位（旧版 DefinitionWindow 逻辑）：优先在鼠标下方展开，超出屏幕工作区时向上/左收拢。
function openQuickLookupWith(info: CapturedInfo | null) {
  Clipboard.readText()
    .then((text) => {
      const trimmed = text.trim();
      const context: CaptureContext | null = info
        ? {
            app: info.app,
            title: info.title,
            context: extractSentence(info.paragraph, trimmed),
            x: info.x,
            y: info.y,
          }
        : null;
      Window.open(() => <QuickLookup text={trimmed || "剪贴板没有文本"} context={context} />, {
        id: "quick-lookup",
        kind: "popup", // 无边框、失焦自动关闭，适合划词小窗
        defaultSize: { width: 400, height: 260 },
        minSize: { width: 280, height: 160 }, // 允许用户拖角落缩小（问题②）
        resizable: true,
        // 定位到鼠标（迭代二）：helper 的 x/y 是物理像素，窗口坐标是逻辑点。
        // 物理点 → 逻辑点：先按各显示器 scaleFactor 反推逻辑屏幕坐标，
        // 再贴边收拢到工作区内（旧版 DefinitionWindow 的“优先在鼠标下方展开”逻辑）。
        ...(context?.x !== undefined && context?.y !== undefined
          ? { defaultPosition: placePopup(context.x, context.y) }
          : {}),
      });
    })
    .catch(() => {
      /* 剪贴板不可用 */
    });
}

// ---------- 主窗口 ----------
function MainApp() {
  const lookup = createLookup();
  const input = signal("");

  return (
    <View style={{ flex: 1, backgroundColor: token("bg") }}>
      {/* 输入行（玻璃顶栏：半透明卡底 + 模糊） */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          padding: 12,
          backgroundColor: token("card"),
          backdropFilter: "blur(16px)",
          borderBottomWidth: 1,
          borderColor: token("border"),
        }}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: token("bg"),
            borderWidth: 1,
            borderColor: token("border"),
            borderRadius: 10,
            paddingTop: 6,
            paddingBottom: 6,
            paddingLeft: 10,
            paddingRight: 10,
          }}
        >
          <Input
            testID="query-input"
            value={input()}
            onChange={(e) => input.set(e.value)}
            onSubmit={() => lookup.run(input())}
            placeholder="输入单词或句子，回车查询"
            selectTextOnFocus
            style={{ color: token("fg"), fontSize: 14 }}
          />
        </View>
        <Button
          testID="query-button"
          onPress={() => lookup.run(input())}
          style={{
            backgroundColor: token("accent"),
            borderRadius: 10,
            paddingTop: 7,
            paddingBottom: 7,
            paddingLeft: 14,
            paddingRight: 14,
            boxShadow: [{ x: 0, y: 4, blur: 14, spread: 0, color: token("shadowColor") }],
          }}
        >
          <Text style={{ color: "#ffffff", fontSize: 14, fontWeight: "600" }}>查询</Text>
        </Button>
      </View>

      {/* 结果列表：每个翻译源一张玻璃卡片 */}
      <Scroll style={{ flex: 1 }}>
        <View style={{ padding: 12, gap: 10 }}>
          <Each of={lookup.slots()} key="index">
            {(slot) => <ResultCard slot={slot()} />}
          </Each>
        </View>
      </Scroll>

      <Text style={{ color: token("muted"), fontSize: 11, padding: 8 }}>
        全局热键 Alt+Q：翻译剪贴板内容；选中后长按配置的鼠标键也可取词
      </Text>
    </View>
  );
}

// 物理像素鼠标坐标 → 弹窗逻辑点坐标（迭代二，旧版 DefinitionWindow 的定位逻辑）。
// Windows 多显示器下逻辑屏幕坐标 = 主显示器工作区原点起算的点；物理像素按所在
// 显示器 scaleFactor 折算。先反推逻辑坐标，再向下展开 20pt，右/下溢出时向内收拢。
function placePopup(px: number, py: number): { x: number; y: number } {
  const W = 400, H = 260; // 与 defaultSize 一致；先算含边距的目标点
  const MARGIN = 20;
  // 找物理点所在的显示器（各显示器 bounds 是逻辑坐标 × scaleFactor 后的物理范围）
  let lx = 0, ly = 0;
  let found = false;
  for (const d of displays()) {
    const sf = d.scaleFactor || 1;
    const p = {
      x0: d.bounds.origin.x * sf, y0: d.bounds.origin.y * sf,
      x1: (d.bounds.origin.x + d.bounds.size.width) * sf,
      y1: (d.bounds.origin.y + d.bounds.size.height) * sf,
    };
    if (px >= p.x0 && px < p.x1 && py >= p.y0 && py < p.y1) {
      lx = d.bounds.origin.x + (px - p.x0) / sf;
      ly = d.bounds.origin.y + (py - p.y0) / sf;
      found = true;
      break;
    }
  }
  if (!found) {
    // 兜底：按主显示器 scale 折算（display 无匹配时 helper 坐标已在主屏）
    const primary = displays().find((d) => d.primary);
    const sf = primary?.scaleFactor || 1;
    lx = px / sf;
    ly = py / sf;
  }
  // 在鼠标右下展开；右/下溢出时向内收拢（含边距），不越过所在显示器工作区
  const d = displays().find((dd) => lx >= dd.bounds.origin.x && lx < dd.bounds.origin.x + dd.bounds.size.width && ly >= dd.bounds.origin.y && ly < dd.bounds.origin.y + dd.bounds.size.height);
  const vb = d?.visibleBounds;
  let x = lx + MARGIN, y = ly + MARGIN;
  if (vb) {
    const vr = vb.origin.x + vb.size.width, vbo = vb.origin.y + vb.size.height;
    if (x + W > vr) x = vr - W - MARGIN;
    if (y + H > vbo) y = ly - H - MARGIN; // 下方放不下 → 鼠标上方展开
    if (x < vb.origin.x) x = vb.origin.x + MARGIN;
    if (y < vb.origin.y) y = vb.origin.y + MARGIN;
  }
  return { x, y };
}

// ---------- 划词弹窗 ----------
// 顶部展示来源上下文（来源程序/标题/所在句子），对应旧版 Definition 窗口的记录信息区。
// 问题②改造：自绘标题栏（TitleBar 组件：按住拖动移动窗口、双击最大化语义）+
// 四角/四边 resize 热区（desktop={{ windowResize }}）+ 自绘关闭钮（windowControl: "close"）。
function QuickLookup(props: { text: string; context: CaptureContext | null }) {
  const lookup = createLookup();
  lookup.run(props.text, props.context); // 打开即查（带上下文）
  // 自绘关闭钮：popup 默认 closeOnBlur，但自绘标题栏下用户期待明确的 X
  const close = () => Window.get("quick-lookup")?.close();
  // resize 热区样式（6px 边 + 12px 角，内缩在窗口内部，不遮内容中心）
  const edge = (edgeName: ResizeEdge) => (
    <View
      desktop={{ windowResize: edgeName }}
      style={
        edgeName === "top" || edgeName === "bottom"
          ? { position: "absolute", left: 12, right: 12, height: 6, [edgeName]: 0, cursor: edgeName === "top" ? "ns-resize" : "ns-resize" }
          : edgeName === "left" || edgeName === "right"
            ? { position: "absolute", top: 12, bottom: 12, width: 6, [edgeName]: 0, cursor: "ew-resize" }
            : {
                position: "absolute",
                width: 12,
                height: 12,
                ...(edgeName === "topLeft"
                  ? { left: 0, top: 0 }
                  : edgeName === "topRight"
                    ? { right: 0, top: 0 }
                    : edgeName === "bottomLeft"
                      ? { left: 0, bottom: 0 }
                      : { right: 0, bottom: 0 }),
                cursor: "nwse-resize",
              }
      }
    />
  );
  return (
    <View style={{ flex: 1, backgroundColor: token("bg") }}>
      {/* 自绘标题栏：按住拖动移动弹窗（问题②），玻璃底 */}
      <TitleBar
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingRight: 8,
          paddingLeft: 12,
          paddingTop: 6,
          paddingBottom: 6,
          backgroundColor: token("card"),
          backdropFilter: "blur(16px)",
          borderBottomWidth: 1,
          borderColor: token("border"),
        }}
      >
        <Text style={{ color: token("fg"), fontSize: 12, fontWeight: 600, flex: 1, numberOfLines: 1 }}>
          划词翻译
        </Text>
        <Text
          desktop={{ windowControl: "close" }}
          style={{ color: token("muted"), fontSize: 14, paddingHorizontal: 6 }}
        >
          ✕
        </Text>
      </TitleBar>
      <View style={{ padding: 12, gap: 8, flex: 1 }}>
        <Text style={{ color: token("muted"), fontSize: 12, numberOfLines: 2 }}>{props.text}</Text>
        {props.context && (props.context.app || props.context.context) ? (
          <Text style={{ color: token("muted"), fontSize: 11, numberOfLines: 1 }}>
            来源：{[props.context.app, props.context.context].filter(Boolean).join(" · ")}
          </Text>
        ) : null}
        <Scroll style={{ flex: 1 }}>
          <View style={{ gap: 8 }}>
            <Each of={lookup.slots()} key="index">
              {(slot) => <ResultCard slot={slot()} compact />}
            </Each>
          </View>
        </Scroll>
      </View>
      {/* resize 热区（叠加在最上层，问题②） */}
      {edge("top")}
      {edge("bottom")}
      {edge("left")}
      {edge("right")}
      {edge("topLeft")}
      {edge("topRight")}
      {edge("bottomLeft")}
      {edge("bottomRight")}
    </View>
  );
}

// ---------- 桌面集成：托盘 + 全局热键（需 capabilities.application: true） ----------
// 关闭最后一个窗口不退出（驻留托盘）；托盘菜单可重新打开主窗口。
Application.setQuitMode("explicit");

Tray.set({
  tooltip: "Quick Translator",
  menu: [
    { label: "划词翻译（Alt+Q）", onSelect: openQuickLookup },
    { label: "显示主窗口", onSelect: () => mainOpen.set(true) },
    { label: "设置", onSelect: () => settingsOpen.set(true) },
    { label: "退出", onSelect: () => Application.quit() },
  ],
});

GlobalShortcut.register("alt+q", openQuickLookup).catch(() => {
  // 热键被其他程序占用时不致命：主窗口仍可用
});

// ---------- 应用根：主窗口 + 设置窗口（受控开闭） ----------
function AppRoot() {
  return (
    <>
      <Window
        id="main"
        title="Quick Translator"
        open={mainOpen()}
        onOpenChange={(e) => mainOpen.set(e.open)}
        defaultSize={{ width: 440, height: 600 }}
        minSize={{ width: 340, height: 420 }}
      >
        <MainApp />
      </Window>
      <Window
        id="settings"
        title="设置"
        kind="dialog"
        open={settingsOpen()}
        onOpenChange={(e) => settingsOpen.set(e.open)}
        defaultSize={{ width: 480, height: 640 }}
      >
        <SettingsWindow />
      </Window>
    </>
  );
}

// 启动时加载持久化设置（${dataDir}/settings.json），完成后再挂载（AI 源读 settings()）；
// helper 回调注入 + 设置变更自动重启鼠标钩子进程。
setHelperCallbacks({
  onCaptured: (info) => openQuickLookupWith(info),
  onStatus: (line) => console.log(line), // dev 会话日志可见（nsh run 终端）
});
// 单实例（nsh.json singleInstance）：二次启动不再起第二套鼠标钩子/托盘，
// 而是唤起已有实例的主窗口（旧版 Mutex 单实例行为）。
Application.on("secondInstance", () => {
  mainOpen.set(true);
});
loadSettings()
  .finally(() => {
    watchHelperSettings();
    mount(AppRoot);
  });
