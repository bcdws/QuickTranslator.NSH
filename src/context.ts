// 取词上下文（对应旧版 DC.Translator.Core/Utils/ContextCapture.cs 的后半部分）。
// helper 在发 Ctrl+C 之前记录了来源程序/标题/鼠标坐标，并启动 UIA 读取选中内容所在段落；
// 主程序拿到段落原文 + 复制出的选中文本后，在这里提取“所在句子”，并填充 AI 提示词占位符
//（对应旧版 ChatGptService.RenderPrompt）。
//
// 旧版 {url} 占位符依赖 WPF 剪贴板里的 HTML 格式（clipboardManager.ReadSourceUrl），
// NSH 的 Clipboard API 只有纯文本，故保留占位符替换但恒为空字符串。

export interface CaptureContext {
  /** 前台进程名（如 chrome）；读取失败为空串 */
  app: string;
  /** 前台窗口标题 */
  title: string;
  /** 所在句子（ExtractSentence 结果；段落读取失败/超时为空串） */
  context: string;
  /** 鼠标屏幕坐标（物理像素）：弹窗定位用（下一迭代） */
  x?: number;
  y?: number;
}

// ---------- 句子提取（旧版 ContextCapture.ExtractSentence 全量移植） ----------

// 保存的句子长度上限，超出时只保留选中内容前后各 200 字符
const MAX_CONTEXT_LENGTH = 500;
const CONTEXT_RADIUS = 200;

function normalizeSpace(text: string): string {
  return text ? text.replace(/\s+/g, " ").trim() : "";
}

// 句末标点：中文句号等直接断句；英文句号等后面须跟空白或位于末尾，避免把 3.14、example.com 断开
function isSentenceEnd(text: string, i: number): boolean {
  const c = text[i];
  if (c === "。" || c === "！" || c === "？" || c === "；") return true;
  if (c === "." || c === "!" || c === "?" || c === ";")
    return i + 1 >= text.length || /\s/.test(text[i + 1]);
  return false;
}

/**
 * 从段落中找到选中内容，截取其所在的句子；找不到（段落读取失败或读到的不是这段）时返回空。
 * 选中的本身就是整句时返回空，避免与查询内容重复。
 */
export function extractSentence(paragraph: string, selectedText: string): string {
  const text = normalizeSpace(paragraph);
  const selected = normalizeSpace(selectedText);
  if (!text.length || !selected.length) return "";
  const index = text.toLowerCase().indexOf(selected.toLowerCase());
  if (index < 0) return "";

  let start = index;
  while (start > 0 && !isSentenceEnd(text, start - 1)) start--;
  let end = index + selected.length;
  while (end < text.length && !isSentenceEnd(text, end - 1)) end++;
  let sentence = text.slice(start, end).trim();

  if (sentence.length > MAX_CONTEXT_LENGTH) {
    // 句子过长（如没有标点的长段落）：只保留选中内容前后各一段
    const from = Math.max(0, index - CONTEXT_RADIUS);
    const to = Math.min(text.length, index + selected.length + CONTEXT_RADIUS);
    sentence = (from > 0 ? "…" : "") + text.slice(from, to).trim() + (to < text.length ? "…" : "");
  }
  return sentence.toLowerCase() === selected.toLowerCase() ? "" : sentence;
}

// ---------- 提示词占位符（旧版 ChatGptService.RenderPrompt:338） ----------

/**
 * 替换提示词中的变量：{word} 查询内容，{context} 所在句子，{app} 程序，{title} 窗口标题，{url} 网址。
 * 读取不到时替换为空；提示词中不含变量时原样返回。
 */
export function renderPrompt(
  prompt: string,
  word: string,
  context: CaptureContext | null
): string {
  const c = context ?? { app: "", title: "", context: "" };
  return prompt
    .replaceAll("{word}", word ?? "")
    .replaceAll("{context}", c.context ?? "")
    .replaceAll("{app}", c.app ?? "")
    .replaceAll("{title}", c.title ?? "")
    .replaceAll("{url}", ""); // NSH 剪贴板无 HTML 格式，读不到来源网址
}
