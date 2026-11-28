# Quick Translator (NSH 版)

用 [Native Shell](https://nsh.dev)（Rust + TSX，原生控件）重写的查词/翻译工具，
替代旧版 WPF（DC.Translator，.NET Framework 4.8）。

**范围**：鼠标划词（全局热键读剪贴板 → 弹窗翻译）、主窗口查词、多翻译源结果、发音、复制。

**明确不做**（按需求裁剪）：

- 收藏 / 单词复习
- 国际化（界面纯中文，不做 zh-CN/en-US 切换）
- OCR 截图取词（后期再扩展；届时需 Rust 扩展或复用旧 C# OCR 进程）

## 目录

```
nsh.json                       应用清单：能力声明（capabilities）+ 主题（cssVars 随系统深浅色）
App.tsx                        入口：主窗口 / 划词弹窗 / 托盘 / 全局热键 Alt+Q
src/providers.ts               翻译源适配层（对应旧 Core/TransApi/*）
src/lookup.ts                  并发查询编排（每源一个 slot：loading/ok/error）
src/components/ResultCard.tsx  结果卡片（token 主题色 + 复制/发音）
```

## 运行

```powershell
# 安装 NSH（PowerShell）
irm https://nsh.dev/install.ps1 | iex

# 开发热更新
nsh run App.tsx

# 打包 Windows（目录 + zip + Inno Setup 安装器）
nsh package App.tsx --target windows
```

## 翻译源

| 源 | 状态 | 说明 |
|---|---|---|
| dict.cn（刮削） | ✅ | 中文释义 + 美式音标 + 女声发音 + 例句/近义词，移植自旧 `DictApi.cs` + `WordDefinition.cs`；依赖页面 HTML 结构，dict.cn 改版需跟着修 |
| dictionaryapi.dev | ✅ | 免费英文词典（含音标/发音 mp3），无需 key |
| MyMemory | ✅ | 免费机器翻译 en→zh-CN，无需 key |
| 有道 | TODO | 旧 `YoudaoApi.cs` 需要 key；或走自建 Worker（`Backend/translator` 直接复用） |

## 后续扩展

- [ ] 划词弹窗定位到鼠标位置
- [ ] 有道源移植（需 key，或走自建 Worker）
- [ ] 设置项（热键自定义、翻译源开关）—— 目前无设置界面，需要时再加持久化（${dataDir} 已授权）
- [ ] OCR 截图取词（后期扩展）
- [ ] 自动更新（标准模块 `nsh-updater`，替代旧 Velopack + R2）

## 待核对（骨架按文档记忆编写，装好后对照 `.nsh/types` 修正）

- `signal()` 元组解构、`setSlots(updater)` 形式
- `<Window>` 初始 `size` 属性；`Window.open` 选项（kind/size/origin）
- `set_tray` / `register_global_shortcut` 形参与菜单项字段名
- `Clipboard.getText/setText` 方法名；`Sound.play`
- `Input` 组件来源（`nsh` 或 `nsh/base`）与 `onChangeText/onSubmit` 属性名
- `View/Text/Scroll` 是模块导出还是全局元素
