# Quick Translator（NSH 版）

用 [Native Shell](https://nsh.dev)（TSX + 原生控件）复刻的查词 / 翻译工具，对应旧版 WPF 程序
DC.Translator（.NET Framework 4.8）。界面全部由应用自己的 `src/ui` 组件层（包裹 `nsh/base`）构成，
设计规范与各界面的动效清单见 [DESIGN.md](DESIGN.md)。

## 功能对照（旧版 → NSH 版）

| 旧版功能 | 状态 | 说明 |
|---|---|---|
| 鼠标长按取词（左 / 右 / 中 / 侧键 1 / 侧键 2，100–2000ms） | ✅ | `helper/Helper.cs` 低级鼠标钩子；短按保留原功能 |
| 按住时移动、前台全屏程序不取词 | ✅ | 移动超过 10px、全屏游戏 / 视频时跳过 |
| 不取词的程序、托盘「暂停取词」 | ✅ | 每行一个程序名，可从正在运行的程序中添加 |
| 监听剪贴板变化、取词后恢复原剪贴板 | ✅ | 没选中文字时不弹框；只恢复文本格式 |
| 记录上下文（所在句子、程序、窗口） | ✅ | UI Automation 读段落；默认关闭（与旧版一致） |
| 取到网址 / 文件路径直接打开 | ✅ | 文件只在资源管理器中选中，不运行 |
| 全局热键翻译剪贴板 | ✅ | Alt+Q（旧版 Ctrl+Win+NumPad3） |
| 多翻译源：词典（dict.cn）、有道、百度（APP ID + 密钥）、AI（OpenAI 兼容） | ✅ | 另有 dictionaryapi.dev、MyMemory 两个免费源 |
| AI 流式输出、提示词变量、最大 Token、额外参数 | ✅ | `{word}{context}{app}{title}`；额外参数为 JSON |
| 单词原形（AI 第一行）、按原形收藏与记录 | ✅ | 标题栏显示「原形 run」 |
| 查词弹框：定位到鼠标、拖动、缩放、固定、复制、收藏、字号、宽度 | ✅ | |
| 弹框原文可编辑、选中部分查询 / 收藏（整段作上下文） | ✅ | |
| 第 N 次查询、已查 3 次提示收藏 | ✅ | |
| 收藏列表：掌握程度 / 类型筛选、搜索（Enter 查词）、常查未收藏 | ✅ | 虚拟列表 |
| 多选、批量标为已掌握、删除可撤销 | ✅ | Ctrl / Shift 点选、Ctrl+A、Delete、Esc |
| 收藏详情（上下文、来源、查词历史） | ✅ | |
| 导出 CSV / TXT | ✅ | 写到数据目录 `exports/`，再在资源管理器中选中 |
| 单词复习（简化 SM-2、空格 / 1 / 2 / 3、原句重现、连续天数） | ✅ | |
| AI 生成例句、翻译遮挡条（T 切换全部） | ✅ | |
| 复习提醒（系统通知，每天最多 2 次） | ✅ | 启动、每 30 分钟、电脑唤醒时检查 |
| AI 用量统计 | ✅ | 今天 / 7 天 / 30 天 / 全部，按用途合计 |
| 主题：暗色 / 亮色 / 粉色 | ✅ | 另加「跟随系统」 |
| 翻译源开关与排序（新增） | ✅ | 设置「翻译源」开关、上移 / 下移；查词结果卡拖动手柄排序，记住顺序 |
| 窗口位置与弹框大小（新增） | ✅ | 窗口默认居中、移动后记住；弹框手动缩放后记住大小 |
| 开机启动、单实例、托盘驻留、第一次运行引导 | ✅ | 程序与托盘图标沿用旧版 |
| 收藏云同步、账号登录（Cloudflare Worker 后端） | ➖ 未移植 | NSH 版数据只保存在本机 `library.json` |
| 截图取词 / 框选识别（PP-OCR + ONNX） | ➖ 未移植 | 需要单独的识别进程与模型，后续扩展 |
| 中英双语界面 | ➖ 未移植 | 界面只有中文 |
| 在线升级（Velopack + R2） | ➖ 未移植 | 可换用 `nsh/updater`，需要发布服务器 |

## 目录

```
App.tsx                      外壳：窗口、托盘、全局热键、应用菜单、取词 helper 接线
DESIGN.md                    设计规范 + 动效令牌 + 每个界面的动效清单
nsh.json                     能力声明 + 主题语义令牌（亮 / 暗）
src/ui/                      应用的组件层：Icon、Button、TextField、Switch、Select、Tabs、Menu、Toast…
src/pages/                   主窗口（查词 / 收藏）、划词弹框、收藏详情、复习、设置
src/components/              结果卡、收藏 / 复制按钮、例句区、高亮句子
src/store/                   词库（收藏、查词记录、复习进度）、AI 用量、窗口导航
src/providers.ts             翻译源（dict.cn、词典、机翻、有道、百度、AI）
src/ai.ts                    OpenAI 兼容流式调用（用量、额外参数、stream_options 回退）
src/lookup.ts / session.ts   并发查询编排、原形、查询次数、收藏
src/review.ts / reminder.ts  间隔重复调度、连续天数、复习提醒
src/theme.ts                 主题切换（粉色为整套令牌）
helper/Helper.cs             鼠标钩子助手（C#，系统自带 csc 编译）
```

数据保存在应用数据目录（打包版为 `%APPDATA%\com.dc.quicktranslator`）：`settings.json`、`library.json`、
`token-usage.json`、`exports/`。设置「关于」中可以打开这个目录。

## 运行与测试

```powershell
# 安装 NSH（PowerShell）
irm https://nsh.dev/install.ps1 | iex

# 编译鼠标取词 helper（只需系统自带 .NET Framework csc）
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /target:winexe /out:helper\helper.exe helper\Helper.cs `
  /r:"C:\Windows\Microsoft.NET\assembly\GAC_MSIL\UIAutomationClient\v4.0_4.0.0.0__31bf3856ad364e35\UIAutomationClient.dll" `
  /r:"C:\Windows\Microsoft.NET\assembly\GAC_MSIL\UIAutomationTypes\v4.0_4.0.0.0__31bf3856ad364e35\UIAutomationTypes.dll"

nsh check      # 类型检查
nsh test       # 无头测试（31 个：翻译源、原形、收藏、导出、复习调度、AI 流式与用量、链接识别…）
nsh run        # 开发运行（启动后在托盘；第一次运行会打开主窗口）

# 打包 Windows（目录 + zip + Inno Setup 安装器）
nsh package App.tsx --target windows
```

无头测试的按键只送到主窗口：复习窗口的空格 / 1 / 2 / 3、弹框中选中部分原文等交互在
`nsh test <file> --target windows` 上验证。

## 首次运行注意

- Windows 防火墙会弹一次授权（需要联网查词），点「允许」即可
- 程序启动后在系统托盘中运行；双击托盘图标或再次启动程序打开主窗口

## 许可与致谢

本项目复刻自 [DC.Translator](https://github.com/Vict0r-Chen/DC.Translator)（Victor Chen，MIT 协议）：
功能设计、翻译源与提示词、复习算法等逻辑移植自原项目，程序图标沿用原版。本项目同样以 MIT 协议发布，见 [LICENSE](LICENSE)。
图标库为 [Lucide](https://lucide.dev)（ISC 协议）。
