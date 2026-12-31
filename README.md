# Quick Translator（NSH 版）

用 [Native Shell](https://nsh.dev)（TSX + 原生控件）复刻的查词 / 翻译工具，对应旧版 WPF 程序
DC.Translator（.NET Framework 4.8）。界面全部由应用自己的 `src/ui` 组件层（包裹 `nsh/base`）构成，
设计规范与各界面的动效清单见 [DESIGN.md](DESIGN.md)。

## 功能对照（旧版 → NSH 版）

| 旧版功能 | 状态 | 说明 |
|---|---|---|
| 鼠标长按取词（左 / 右 / 中 / 侧键 1 / 侧键 2，100–2000ms） | ✅ | `helper/Helper.cs` 低级鼠标钩子；短按保留原功能 |
| 按住时移动、前台全屏程序不取词 | ✅ | 移动超过 10px 时跳过；全屏游戏 / 视频里按键原样交给程序 |
| 托盘「暂停取词」 | ✅ | 旧版「不取词的程序」列表已去掉：全屏程序自动不取词 |
| 监听剪贴板变化、取词后恢复原剪贴板 | ✅ | 没选中文字时不弹框；只恢复文本格式 |
| 记录上下文（所在句子、窗口） | ✅ | UI Automation 读段落；始终开启 |
| 取到网址 / 文件路径不翻译 | ✅ | 整段是网址或盘符路径时不弹框，也不打开 |
| 全局热键翻译剪贴板（旧版 Ctrl+Win+NumPad3） | ➖ 已去掉 | 改用截图翻译的快捷键（默认 Alt+W，设置里按下组合键录制） |
| 多翻译源：有道、百度（APP ID + 密钥）、AI（OpenAI 兼容） | ✅ | 普通源每次随机选一个（有道或百度）翻译，不再同时请求、谁快用谁；20 个词以内、500 个字符以内的文本交给普通源，更长的只调用 AI；有道可填智云 appKey/secret 用官方接口，音标、例句、词性义项来自有道词典 |
| AI 流式输出、提示词变量、最大 Token、额外参数 | ✅ | `{word}{context}{title}`；额外参数为 JSON |
| 单词原形（AI 第一行）、按原形收藏与记录 | ✅ | 标题栏显示「原形 run」 |
| 查词弹框：定位到鼠标、拖动、缩放、固定、复制、收藏、字号、宽度 | ✅ | |
| 弹框原文可编辑、选中部分查询 / 收藏（整段作上下文） | ✅ | |
| 第 N 次查询、已查 3 次提示收藏 | ✅ | |
| 收藏列表：掌握程度 / 类型筛选、搜索（Enter 查词）、常查未收藏 | ✅ | 虚拟列表 |
| 多选、批量标为已掌握、删除可撤销 | ✅ | Ctrl / Shift 点选、Ctrl+A、Delete、Esc |
| 收藏详情（上下文、窗口、查词历史） | ✅ | |
| 导出 CSV / TXT | ✅ | 写到数据目录 `exports/`，再在资源管理器中选中 |
| 单词复习（简化 SM-2、空格 / 1 / 2 / 3、原句重现、连续天数） | ✅ | |
| AI 生成例句、翻译遮挡条（T 切换全部） | ✅ | |
| 复习提醒（系统通知，每天最多 2 次） | ✅ | 启动、每 30 分钟、电脑唤醒时检查 |
| AI 用量统计 | ✅ | 今天 / 7 天 / 30 天 / 全部，按用途合计 |
| 主题：暗色 / 亮色 / 粉色 | ✅ | 另加「跟随系统」 |
| 翻译服务 | ✅ | 设置里查看有道、百度和 AI 的状态，配置凭证或切换普通服务。没有可用服务时，查询结果提供设置入口 |
| 窗口位置与弹框大小（新增） | ✅ | 窗口默认居中、移动后记住；弹框随内容收放（单词最宽 400、长段落最宽 600），手动缩放只对本次有效 |
| 开机启动、单实例、托盘驻留、第一次运行引导 | ✅ | 程序与托盘采用蓝色底、金色护手的蓝宝石剑图标；更新后第一次启动会通知任务栏刷新图标缓存 |
| 收藏云同步（旧版 Cloudflare Worker + 账号） | ✅ 改为 GitHub | 在「数据与同步」中测试并应用私有仓库配置。收藏、查词记录、复习进度和删除操作都会同步 |
| 截图翻译 / 识别文字（旧版 PP-OCR + ONNX） | ✅ 截图助手 + PP-OCRv5 | `helper/shot/`，交互参照 PixPin：冻屏后自动识别窗口 / 控件、拖动框选、放大镜取色、8 个手柄微调；文字用内置 PP-OCRv5 mobile 模型（ONNX Runtime，离线，中英日混排）或 AI 识图，结果进查词弹框或复制 |
| 滚动截图（新增） | ✅ | 选好区域后点工具栏的「滚动截图」或按 Ctrl+L：手动滚动（上下都行）或自动滚动，画面实时拼成长图并预览，吸顶 / 吸底栏只保留一份；可复制、保存、贴图、翻译、识别文字 |
| 截图标注、贴图、保存（新增） | ✅ | 矩形、椭圆、箭头、画笔、记号笔、马赛克、文字、序号，撤销 / 重做；贴图可拖动、滚轮缩放、Ctrl+滚轮调透明度 |
| 中英双语界面 | ➖ 未移植 | 界面只有中文 |
| 在线升级（旧版 Velopack + R2） | ✅ 改为 GitHub Releases | 启动后与每 6 小时检查，验签后下载替换并重启；托盘与「关于」可手动检查 |

## 设置

从主窗口或托盘打开设置。每个分区独立记住滚动位置，切换分区会保留未应用的内容。关闭窗口时可以放弃这些改动，也可以返回继续编辑。

- **常规、外观**　开机启动和复习提醒直接生效。外观页可以预览主题、弹框字号和宽度。
- **取词与截图**　拖动滑块预览长按时间，松手后生效。点击快捷键框或按 Enter 开始录制，Esc 取消，Backspace 清除。新快捷键注册成功后才会保存。本地识别不上传图片，选择 AI 识图之前需要先配置模型。
- **翻译服务、AI 模型**　开关立即生效。修改凭证、接口、模型、提示词或高级参数后点击「应用」。模型测试发送固定短消息，可能产生费用。清空接口地址并应用即可停用 AI，截图识别会切回本地。
- **数据与同步**　填写 GitHub 私有仓库和仅授权该仓库的 Token，授予 Contents 读写权限。点击「测试连接」后点击「应用」。测试只检查仓库和分支，实际写入仍需相应权限。新配置默认手动同步，开启自动同步并应用后会先同步一次。每次同步前都会重新检查仓库是否私有。
- **关于**　查看版本、管理更新和调试日志。

如果设置文件读取失败，程序暂停写入。可重试读取，或选择「备份并重建」将原文件保留为 `settings.json.<时间戳>.bak` 后恢复默认设置。备份可能含有密钥，请妥善保管。

## 目录

```
App.tsx                      外壳：窗口、托盘、应用菜单、取词 helper 与截图助手接线
test/PopupHarness.tsx        无头测试入口：用剪贴板文字打开查词弹框（真机由取词 / 截图打开）
DESIGN.md                    设计规范 + 动效令牌 + 每个界面的动效清单
nsh.json                     能力声明 + 主题语义令牌（亮 / 暗）
src/ui/                      应用的组件层：Icon、Button、TextField、Switch、Select、Tabs、Menu、Toast…
src/pages/                   主窗口（查词 / 收藏）、划词弹框、收藏详情、复习、设置
src/pages/settings/          各设置分区、草稿与表单验证
src/settings.ts              共享设置、保存、失败恢复
src/settings/                配置结构、热键、提示词和旧版本迁移
src/components/              结果卡、收藏 / 复制按钮、例句区、高亮句子
src/store/                   词库（收藏、查词记录、复习进度）、AI 用量、窗口导航
src/providers.ts             翻译源（有道、百度、AI）
src/ai.ts                    OpenAI 兼容流式调用（用量、额外参数、stream_options 回退）
src/lookup.ts / session.ts   并发查询编排、原形、查询次数、收藏
src/review.ts / reminder.ts  间隔重复调度、连续天数、复习提醒
src/theme.ts                 主题切换（粉色为整套令牌）
helper/Common.cs             两个助手共用：行协议输出、读命令、单实例、切回前台窗口
helper/Native.cs             两个助手共用的 Win32 声明与模拟按键 / 滚轮
helper/Helper.cs             鼠标钩子助手（C#，系统自带 csc 编译）
helper/shot/                 截图助手：冻屏框选、窗口识别、标注、滚动截图、贴图、本地 OCR（C#，直接调 ONNX Runtime C API）
helper/build.ps1             编译两个助手；下载并校验 OCR 模型与 ONNX Runtime 到 helper/ocr/（不入库）
src/childProc.ts             助手子进程的启动、重启与逐行读写（helperProc.ts、shotProc.ts 共用）
src/util.ts                  各处共用的小函数
src/shotProc.ts              截图助手的进程管理、快捷键配置、AI 识图提示词
```

数据保存在应用数据目录（打包版为 `%APPDATA%\com.dc.quicktranslator`）：`settings.json`、`library.json`、
`token-usage.json`、`exports/`。从设置的「数据与同步」可以打开这个目录。

## 运行与测试

```powershell
# 安装 NSH（PowerShell）
irm https://nsh.dev/install.ps1 | iex

# 编译鼠标取词 helper.exe 与截图 shot.exe（只需系统自带 .NET Framework csc）；
# 第一次还会下载 OCR 模型（ModelScope RapidOCR，约 21MB）和 ONNX Runtime（NuGet 包约 160MB，只取其中 17MB 的 dll）
./helper/build.ps1

# 截图助手的 OCR 自测：识别一张图片，把结果和耗时打到控制台（加次数看预热后的耗时）
./helper/shot.exe --ocr-file sample.png 3

nsh check      # 类型检查
nsh test       # 无头测试，涵盖设置交互与持久化、同步、翻译源、收藏、复习等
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
功能设计、翻译源与提示词、复习算法等逻辑移植自原项目。本项目同样以 MIT 协议发布，见 [LICENSE](LICENSE)。
图标库为 [Lucide](https://lucide.dev)（ISC 协议）。

## 发布新版本

1. 推送标签：`git tag v2.1.0 && git push origin v2.1.0`
2. GitHub Actions（`.github/workflows/release.yml`）在 Windows 上编译 helper、检查与测试、打包（zip + 安装器）、
   用仓库密钥 `UPDATE_SIGNING_KEY` 签名 `latest.json`，并创建 Release；已安装的程序会检查到这个版本并提示升级。
3. 版本号来自标签（写入打包时的 `nsh.json`）；更新说明取上一个标签以来的提交标题。

签名私钥是 `keys/update.secret`（不入库，已存为仓库密钥 `UPDATE_SIGNING_KEY`），公钥在 `nsh.json` 的
`updater.publicKey`。私钥丢失后旧版本程序将无法验证新版本，请离线备份。
