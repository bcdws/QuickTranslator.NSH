import { normalizeHotkey } from "./hotkeys";
import { DEFAULT_AI_PROMPT, DEFAULT_SENTENCE_PROMPT } from "./prompts";
import { migrateWordPrompt } from "./legacyPrompts";

// ---------- 类型（对应旧版 ConfigDto） ----------

// 鼠标取词触发键（对应旧版 Dtos.MouseButton：Left/Right/Middle/XButton1/XButton2）
export type MouseButtonName = "left" | "right" | "middle" | "x1" | "x2";
export const MOUSE_BUTTON_LABEL: Record<MouseButtonName, string> = {
  left: "左键",
  right: "右键",
  middle: "中键",
  x1: "侧键 1",
  x2: "侧键 2",
};

export interface AiSettings {
  /** OpenAI 兼容端点，如 https://api.moonshot.cn/v1（请求发到 {endpoint}/chat/completions） */
  endpoint: string;
  apiKey: string;
  model: string;
  /** 查单词的系统提示词，{context} {title} 占位符（旧版 RenderPrompt 约定） */
  prompt: string;
  /** 翻译句子 / 段落 / 短语的系统提示词 */
  sentencePrompt: string;
  /** 回答的长度上限（推理模型的思考也算在内），旧版 GptMaxTokens，默认 2000 */
  maxTokens: number;
  /** 额外参数（JSON 对象，原样合并到请求体），旧版 GptExtraParams */
  extraParams: string;
}

export interface SyncSettings {
  /** 私有仓库「用户名/仓库名」 */
  repo: string;
  /** GitHub Token（只需这个仓库的 Contents 读写）；只保存在本机设置文件，不会被同步 */
  token: string;
  /** 分支，空 = 仓库默认分支 */
  branch: string;
  /** 自动同步：启动时、收藏变化后、每 10 分钟 */
  auto: boolean;
}

export interface BaiduSettings {
  /** 百度翻译开放平台 APP ID（fanyi-api.baidu.com） */
  appId: string;
  secretKey: string;
}

export interface YoudaoSettings {
  /** 有道智云应用 appKey（ai.youdao.com）；可选，填了走官方接口取音标 */
  appKey: string;
  appSecret: string;
}

/** 截图：全局快捷键与识别文字的方式 */
export type OcrEngine = "local" | "ai";
export interface ShotSettings {
  /** 截图快捷键（shot.exe 用 RegisterHotKey 注册），如 "alt+w"；"none" 不注册 */
  hotkey: string;
  /** 截图翻译 / 识别文字用的 OCR：local = 本地 PP-OCRv5 模型（离线），ai = 发给「AI 模型」里的模型识图 */
  ocr: OcrEngine;
}

export type ThemeName = "system" | "light" | "dark" | "pink";
export type PopupFontSize = "sm" | "md" | "lg" | "xl";
export type PopupWidth = "narrow" | "normal" | "wide";

/** 全部翻译源（顺序即默认显示顺序）；与 providers.ts 的 ProviderId 一致 */
export const PROVIDER_IDS = ["youdao", "baidu", "ai"] as const;
export type ProviderKey = (typeof PROVIDER_IDS)[number];

export interface Settings {
  /** 界面主题（旧版 Dark / Light / Pink，新增跟随系统） */
  theme: ThemeName;
  /** 自动下载新版本，退出时安装（不再询问） */
  autoUpdate: boolean;
  /** 有待复习的单词时发系统通知（每天最多 2 次，旧版 EnableReviewReminder） */
  reviewReminder: boolean;
  /** 记录调试日志到数据目录 logs/（排查取词、查询、AI 请求的问题；不记录密钥和查询原文） */
  debugLog: boolean;
  /** 查词弹框的字号与最大宽度（弹框按内容收放，宽度档位是上限） */
  popupFontSize: PopupFontSize;
  popupWidth: PopupWidth;
  /** 翻译源显示顺序，兼容旧版保存的顺序 */
  providerOrder: ProviderKey[];
  /** 关闭的翻译源：不查询、不显示 */
  disabledProviders: ProviderKey[];
  /** 取词触发键，默认中键（旧版 ConfigService.cs:89） */
  mouseButton: MouseButtonName;
  /** 长按判定毫秒数，100–2000，默认 250（旧版 ConfigService.cs:89-93） */
  longPressDelay: number;
  shot: ShotSettings;
  ai: AiSettings;
  baidu: BaiduSettings;
  youdao: YoudaoSettings;
  sync: SyncSettings;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  reviewReminder: true,
  debugLog: false,
  autoUpdate: false,
  popupFontSize: "md",
  popupWidth: "normal",
  providerOrder: [...PROVIDER_IDS],
  disabledProviders: [],
  mouseButton: "middle",
  longPressDelay: 250,
  shot: { hotkey: "alt+w", ocr: "local" },
  ai: {
    endpoint: "",
    apiKey: "",
    model: "kimi-latest-8k", // 旧版 ConfigService.cs:112
    prompt: DEFAULT_AI_PROMPT,
    sentencePrompt: DEFAULT_SENTENCE_PROMPT,
    maxTokens: 2000,
    extraParams: "",
  },
  baidu: { appId: "", secretKey: "" },
  youdao: { appKey: "", appSecret: "" },
  sync: { repo: "", token: "", branch: "", auto: false },
};

// ---- 容错读取：不认识的形状一律落回默认值（对应旧版 Enum.TryParse / TryParse 的容错） ----
const oneOf = <T extends string>(v: unknown, all: readonly T[], d: T): T => (all.includes(v as T) ? (v as T) : d);
const str = (v: unknown, d: string, allowEmpty = true): string =>
  typeof v === "string" && (allowEmpty || v) ? v : d;
const num = (v: unknown, min: number, max: number, d: number): number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : d;
const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);

/** 认识的源按保存的顺序，新增的源接在后面 */
function coerceOrder(v: unknown): ProviderKey[] {
  const known = new Set<string>(PROVIDER_IDS);
  const ordered = Array.isArray(v) ? (v as unknown[]).filter((id): id is ProviderKey => known.has(id as string)) : [];
  return [...new Set([...ordered, ...PROVIDER_IDS])];
}

export function readSettings(value: unknown): Settings {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("设置内容应为一个对象");
  const raw = value as Record<string, unknown>;
  const ai = (typeof raw.ai === "object" && raw.ai ? raw.ai : {}) as Record<string, unknown>;
  const baidu = (typeof raw.baidu === "object" && raw.baidu ? raw.baidu : {}) as Record<string, unknown>;
  const youdao = (typeof raw.youdao === "object" && raw.youdao ? raw.youdao : {}) as Record<string, unknown>;
  const sync = (typeof raw.sync === "object" && raw.sync ? raw.sync : {}) as Record<string, unknown>;
  const shot = (typeof raw.shot === "object" && raw.shot ? raw.shot : {}) as Record<string, unknown>;
  const D = DEFAULT_SETTINGS;
  return {
    theme: oneOf(raw.theme, ["system", "light", "dark", "pink"] as const, D.theme),
    reviewReminder: bool(raw.reviewReminder, D.reviewReminder),
    debugLog: bool(raw.debugLog, D.debugLog),
    autoUpdate: bool(raw.autoUpdate, D.autoUpdate),
    popupFontSize: oneOf(raw.popupFontSize, ["sm", "md", "lg", "xl"] as const, D.popupFontSize),
    popupWidth: oneOf(raw.popupWidth, ["narrow", "normal", "wide"] as const, D.popupWidth),
    providerOrder: coerceOrder(raw.providerOrder),
    // AI 始终开启，旧配置里关掉的 AI 直接忽略
    disabledProviders: Array.isArray(raw.disabledProviders)
      ? PROVIDER_IDS.filter((id) => id !== "ai" && (raw.disabledProviders as unknown[]).includes(id))
      : [],
    mouseButton: oneOf(raw.mouseButton, ["left", "right", "middle", "x1", "x2"] as const, D.mouseButton),
    longPressDelay: num(raw.longPressDelay, 100, 2000, D.longPressDelay),
    shot: {
      hotkey: normalizeHotkey(shot.hotkey) ?? D.shot.hotkey,
      // 旧版本的 "windows"（系统自带 OCR，已换成本地模型）落到默认值 local
      ocr: shot.ocr === "ai" && str(ai.endpoint, "").trim() ? "ai" : "local",
    },
    ai: {
      endpoint: str(ai.endpoint, ""),
      apiKey: str(ai.apiKey, ""),
      model: str(ai.model, D.ai.model, false),
      prompt: migrateWordPrompt(str(ai.prompt, D.ai.prompt, false), D.ai.prompt),
      sentencePrompt: str(ai.sentencePrompt, D.ai.sentencePrompt, false),
      maxTokens: num(ai.maxTokens, 100, 64000, D.ai.maxTokens),
      extraParams: str(ai.extraParams, ""),
    },
    baidu: { appId: str(baidu.appId, "").trim(), secretKey: str(baidu.secretKey, "").trim() },
    youdao: { appKey: str(youdao.appKey, "").trim(), appSecret: str(youdao.appSecret, "").trim() },
    sync: {
      repo: str(sync.repo, "").trim(),
      token: str(sync.token, "").trim(),
      branch: str(sync.branch, "").trim(),
      // 旧版即使没配置仓库也会保存 auto: true。只为已有连接延续原偏好。
      auto: !!str(sync.repo, "").trim() && !!str(sync.token, "").trim() && bool(sync.auto, true),
    },
  };
}
