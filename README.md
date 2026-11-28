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
App.tsx                        入口：主窗口 / 划词弹窗 / 托盘 / 全局热键 Alt+Q / 鼠标取词 helper 集成
src/providers.ts               翻译源适配层（对应旧 Core/TransApi/*；AI 源 = OpenAI 兼容 chat/completions SSE）
src/lookup.ts                  并发查询编排（每源一个 slot：loading/ok/error，AI 源流式 partial）
src/settings.ts                设置模型 + ${dataDir}/settings.json 读写（鼠标键/长按延迟/AI 接入）
src/helperProc.ts              鼠标取词 helper 进程管理（asset 写入 dataDir + cmd.exe 中转 spawn）
src/components/ResultCard.tsx  结果卡片（token 主题色 + 复制/发音）
src/components/SettingsWindow.tsx 设置窗口（触发键/长按延迟/AI 地址/key/模型/提示词）
helper/Helper.cs               WH_MOUSE_LL 鼠标钩子助手（C# 源码；长按 → Ctrl+C → stdout 行协议）
```

## 运行

```powershell
# 安装 NSH（PowerShell）
irm https://nsh.dev/install.ps1 | iex

# 开发热更新
nsh run App.tsx

# 编译鼠标取词 helper（只需系统自带 .NET Framework csc，无需装 SDK）
# Git Bash 下 / 参数会被路径转换，写成 //；PowerShell 下用单斜杠
C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe //nologo //target:winexe //out:helper/helper.exe helper/Helper.cs

# 打包 Windows（目录 + zip + Inno Setup 安装器）
nsh package App.tsx --target windows
```

## 翻译源

| 源 | 状态 | 说明 |
|---|---|---|
| dict.cn（刮削） | ✅ | 中文释义 + 美式音标 + 女声发音 + 例句/近义词，移植自旧 `DictApi.cs` + `WordDefinition.cs`；依赖页面 HTML 结构，dict.cn 改版需跟着修 |
| dictionaryapi.dev | ✅ | 免费英文词典（含音标/发音 mp3），无需 key |
| MyMemory | ✅ | 免费机器翻译 en→zh-CN，无需 key |
| AI（OpenAI 兼容） | ✅ | 设置里配接口地址 / API Key / 模型 / 提示词（{context}{app}{title} 占位符），SSE 流式出字；旧版 prompt 全文移植 |
| 有道 | ✅ | 移动网页接口 `m.youdao.com`（无需 key），移植自旧 `YoudaoApi.cs` 全套移动端请求头；`id="translateResult"` 区块解析 |

## 取词方式（对应旧版划词）

- **全局热键 Alt+Q**：读剪贴板 → 弹窗翻译。
- **鼠标键长按**：选中文字后按住设置里配置的鼠标键（左/右/中/侧键1/侧键2）超过长按延迟（100–2000ms，默认 250ms）→ helper 发 Ctrl+C 复制 → 等 150ms 剪贴板更新 → 通知主程序弹窗。
- 鼠标钩子在独立进程 `helper.exe`（C# 编译，stdout 行协议 `{"event":"captured"}`，stdin 收 `quit` 退出）；长按触发后松开会吞掉按键事件（防右键菜单/中键滚动误触，对齐旧版 Bootstrapper 行为）。
- 设置变更即时生效（signal effect 自动重启 helper 进程）。

## 后续扩展

- [ ] OCR 截图取词（后期扩展）
- [ ] 自动更新（标准模块 `nsh-updater`，替代旧 Velopack + R2）

## 验证状态

- `nsh check`：0 warn / 0 error
- 无头测试（`nsh test`）：主窗口输入→查询→多源结果渲染，网络桩固定响应，通过
- 真机（Windows 11）：`nsh run --target windows` 热更链路 OK；打包版 `quick-translator.exe` 启动正常，主窗口/托盘/热键提示均渲染
- 打包产物：`.dist/quick-translator/`（目录）、`.zip`、`.iss`（Inno Setup 未装，安装器未生成；`winget install JRSoftware.InnoSetup` 后重跑 `nsh package` 可出安装器）
- 内存：打包版运行时工作集 ~72MB（私有 ~117MB），旧 WPF 版 ~100-150MB + OCR 进程尖峰；后续可在空闲态对比
- 划词弹窗：定位鼠标旁（多屏适配），可拖动（自绘标题栏）+ 可 resize（八方向热区），失焦自动关闭
- helper.exe：系统互斥体单实例 + 写盘内容比对 + 启动串行化（多钩子竞态已修）；上下文捕获（UIA 段落 + 来源应用/标题）随查询传 AI

## 待核对（骨架按文档记忆编写，装好后对照 `.nsh/types` 修正）

已全部核对完毕（`.nsh/types/nsh/*.d.ts`），骨架代码已按真实 API 重写。

## 首次运行注意

- Windows 防火墙会弹一次授权（nsh.exe / quick-translator.exe 需要联网发翻译请求），点「允许」即可
- 首次运行无数据目录写入，`fs.write` 仅授权了 `${dataDir}` 备用
