// 迭代一验证：句子提取 + AI 提示词占位符（上下文捕获链路单元层）。
// 用 nsh/test 而非 vitest（App.test.tsx 同款导入约定：./x 解析到 src/x）。
// helper 协议（app/title/paragraph/x/y）由 helper/Helper.cs 单向输出、helperProc.ts 解析，
// 此处不直接拉起 helper 进程（无头环境无鼠标钩子），协议一致性靠 e2e 手动验证（见 commit 记录）。
import { expect, test } from "nsh/test";
import { extractSentence, renderPrompt, type CaptureContext } from "./context";

test("extractSentence 定位并扩展句子", () => {
  const para = "The quick brown fox jumps. Over the lazy dog! Isn't it nice? Yes.";
  // 选中 "lazy dog"，段落包含它 → 句子扩展到 "Over the lazy dog!"
  const s = extractSentence(para, "lazy dog");
  expect(s).toContain("Over the lazy dog");
  // 选中词不在段落 → 返回空（AI 拿不到句子上下文）
  expect(extractSentence(para, "nonexistent")).toBe("");
});

test("renderPrompt 填充全部占位符", () => {
  const ctx: CaptureContext = {
    app: "chrome",
    title: "GitHub",
    context: "The fox jumps over the fence quickly.",
    x: 100,
    y: 200,
  };
  const out = renderPrompt(
    "translate {word} in context {context} from {app}/{title} at {url}",
    "fence",
    ctx
  );
  expect(out).toContain("fence");
  expect(out).toContain("The fox jumps over the fence quickly.");
  expect(out).toContain("chrome/GitHub");
  expect(out).not.toContain("{word}");
  // {url} → 空串，不能留下原始占位符
  expect(out).not.toContain("{url}");
});

test("renderPrompt 无上下文时占位符置空", () => {
  const out = renderPrompt("T {word} {context} {app} {title} {url}", "hi", null);
  expect(out).toBe("T hi    ");
});
