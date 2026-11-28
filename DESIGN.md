# Quick Translator 设计规范

桌面工具（Windows 为主，macOS / Linux 同一套设计）：指针 + 键盘优先，紧凑密度。不做移动端、TUI。

## 视觉语言

- **气质**：安静、精确，内容（释义）为主角；结果卡用半透明「玻璃」表面浮在背景上，其余区域用纯色表面。
- **颜色**：只用 `nsh.json` `theme` 中的语义令牌。
  - `background` / `foreground` 窗口底与正文；`card` 结果卡与输入框底；`popover` 弹层；`muted` / `muted-foreground` 次要信息；
  - `primary` 只给每个决策区的默认提交（查询、开始复习、记得）与选中强调；`accent` 悬停与选中行；
  - `destructive` 只用于删除与错误；`highlight` 高亮单词、音标、链接；`success` / `warning` 只表达对应含义；
  - `mask` 遮挡条（复习时盖住翻译）与占位条；`shadow` 玻璃投影；`scrim` 遮罩。
  - 主题：跟随系统 / 亮色 / 暗色 / 粉色（`src/theme.ts` 用 `setTheme` 覆盖同名令牌）。
- **字号**：12（`text-xs` 元信息、标签）/ 14（`text-sm` 正文、控件）/ 16（`text-base`）/ 18（`text-lg` 复习卡单词）/ 24（`text-2xl` 复习大字）。
- **间距**：4 / 8 / 12 / 16 / 24；控件内 label 与控件 6，字段之间 20，区块之间 24。
- **圆角**：`radius-sm` 4（小控件、标签）/ `radius` 8（控件、弹层）/ `radius-lg` 12（卡片容器）。圆形只给开关滑块。
- **尺寸**：按钮与输入 24 / 32 / 36pt（sm / md / lg），图标按钮为同高正方形，图标 14 / 16 / 20pt；列表行 36–44pt。
- **图标**：Lucide（`src/ui/icons`），只经 `ui/Icon` 绘制，色调来自令牌；不用字符或 emoji 当图标。
- **文字**：中文界面；按钮说动作（「查询」「收藏」「导出」），标签不加句号，说明文字用完整短句。

## ui 层（`src/ui/`）

页面只从 `src/ui` 取控件：`Icon`、`Button` / `IconButton`、`TextField` / `TextArea` / `Field`、`Switch`、`Slider`、
`Select`、`Segmented`、`Tabs`、`SideTabs`、`Menu` / `MenuItem`、`Tip`、`Surface`、`Badge`、`Separator`、`Empty`、
`Spinner`、`Skeleton`、`Kbd`、`SectionTitle`、`createToaster`、`DragBar` / `ResizeEdges`。
每个控件包裹 `nsh/base` 同名元素，只暴露 variant / size / 状态 / 槽位；外观缺什么就在 ui 里加 variant。

## 动效令牌（`src/ui/motion.ts`）

| 令牌 | 值 | 用途 |
|---|---|---|
| instant | 120ms | 悬停底色 |
| fast | 180ms | 按压、开关 |
| base | 240ms | 选中滑动、图标切换、弹层离开 |
| slow | 360ms | 弹层 / 结果 / 卡片进入 |
| slower | 500ms | 列表波浪 |
| 缓动 | ease-out 进入；ease-in-out 位移；ease-in 离开；按压 `cubic-bezier(0.22,1,0.36,1)` | |
| 距离 | 4 / 8 / 16pt | 标签 / 弹层 / 条目 |
| 缩放 | 按压 0.97（图标按钮 0.95）；弹层进入 0.97 | |

减少动效（`motion-reduce:` / `reduceMotion()`）时：全部瞬时，波浪与图标切换不播放。

## 动效清单（每个界面）

### 主窗口 · 查词
| 变化 | 动效 |
|---|---|
| 按钮 / 图标按钮悬停、按压 | 底色淡入 instant；整体缩放 0.97 / 0.95，fast，柔和回弹 |
| 查询结果到达 | 结果卡内容上浮 8pt 淡入，slow，ease-out |
| 加载中 | 占位条缓慢呼吸；AI 流式文字逐段出现 + 细进度条 |
| 复制释义 | 图标「复制」→「对勾」切换（缩小淡出、长出），base；1.5s 后切回 |
| 输入框聚焦 | 边框变为 ring 色，instant |
| 减少动效 | 以上全部瞬时，占位条静止 |

### 划词弹框
| 变化 | 动效 |
|---|---|
| 拖动结果卡手柄 | 卡片跟手移动（pan 原生驱动，无缓动），拖动中略透明并浮在上层；松开后其他卡片用 LayoutAnimation 让位，base |
| 选中原文一部分 | 「查询 / 收藏「…」」操作条上浮 4pt 淡入，base |
| 查询选中部分 / 返回原文 | 结果卡重新到达（上浮淡入）；「返回原文」按钮出现 / 消失 |
| 后台收藏进度 | 「正在收藏…」→「已收藏」文字替换 |
| 弹框出现 | 整体上浮 8pt 淡入，slow，ease-out |
| 结果到达 / 加载 / 复制 | 同主窗口 |
| 收藏星标 | 空心 → 实心并弹一下（1 → 1.3 → 0.92 → 1），slow |
| 固定图钉 | 图标切换，base |
| 拖动 / 缩放 | 跟手，无缓动 |

### 设置
| 变化 | 动效 |
|---|---|
| 软件更新窗口阶段切换（检查 → 发现 → 下载 → 可安装） | 内容上浮 4pt 淡入，base；下载进度条宽度平滑过渡，fast |
| 翻译源上移 / 下移 | 行交换位置用 LayoutAnimation，base |
| 左侧导航切换 | 选中底滑动到新项，base，ease-in-out |
| 分区内容切换 | 上浮 4pt 淡入，base |
| 开关 | 滑块平移 + 轨道变色，fast |
| 下拉 / 提示弹层 | 从触发处 0.97 + 上移 4pt 长出，fast；离开 instant，ease-in |

### 收藏
| 变化 | 动效 |
|---|---|
| 主窗口分区切换（查词 / 收藏） | 下划线滑动，base；内容上浮 4pt 淡入 |
| 多选 | 选中行底色淡入，instant；底栏换成批量操作 |
| 筛选标签切换 | 下划线滑动，base |
| 列表首次进入 | 前 10 行逐行 40ms 上浮淡入（波浪），之后直接显示；回收的行不播放 |
| 行悬停 | 圆角底色淡入，instant |
| 删除 | 行收起（LayoutAnimation，base），底部轻提示「已删除 · 撤销」从底边滑入 |
| 刷新 | 刷新图标旋转一圈，base |

### 复习
| 变化 | 动效 |
|---|---|
| 换下一张卡 | 新卡上浮 16pt 淡入，slow |
| 显示释义 | 释义区上浮 4pt 淡入，base |
| 遮挡条（例句翻译） | 遮挡条淡出 / 淡入，fast |
| 评分按钮 | 按压缩放 |
| 本轮完成 | 完成图标弹一下 |
