// 调试日志：行格式、不泄露原文、内存保留最近记录、打开开关时接上当天的文件。
//（测试环境没有数据目录的读写授权，文件读写本身在应用里验证）
import { expect, test } from "nsh/test";
import {
  debugLogging,
  formatLine,
  formatValue,
  INSTANCE,
  log,
  mergeRecent,
  recentLog,
  setDebugLogging,
  stackHere,
  textInfo,
} from "./log";

test("行格式：时间、实例 id、范围、事件、键值；含空白的值加引号，没给的值不写", () => {
  const line = formatLine(new Date(2026, 11, 1, 15, 20, 1, 23), "lookup", "run", {
    gen: 3,
    providers: "youdao,ai",
    error: "HTTP 429: too many",
    skipped: undefined,
    ok: true,
  });
  expect(line).toBe(`2026-12-01 15:20:01.023 #${INSTANCE} [lookup] run gen=3 providers=youdao,ai error="HTTP 429: too many" ok=true`);
  expect(formatValue(null)).toBe("-");
  expect(formatValue("")).toBe('""');
  expect(formatValue("x".repeat(400)).endsWith("…(400)")).toBe(true);
});

test("textInfo 只给长度和类型，不含原文", () => {
  expect(textInfo("response")).toBe("word/8ch");
  expect(textInfo("Hello world.\nSecond line")).toBe("text/24ch/2lines");
  expect(textInfo("用 Native Shell 复刻")).toBe("text/17ch/cjk18%");
  expect(textInfo("")).toBe("empty");
  expect(textInfo("my secret password").includes("secret")).toBe(false);
});

test("没打开开关也记在内存里；调用栈去掉日志自己那几层", () => {
  log("app", "probe", { n: 1 });
  expect(recentLog().at(-1)?.endsWith("[app] probe n=1")).toBe(true);
  const stack = stackHere();
  expect(stack.length > 0).toBe(true);
  expect(stack.includes("stackHere")).toBe(false);
});

test("打开开关时：当天已有的文件接上内存里最近的记录，不重复、不要别的日期", () => {
  const day = "2026-12-01";
  const a = `${day} 10:00:00.000 #x [app] a`;
  const b = `${day} 10:00:01.000 #x [app] b`;
  const old = `2026-11-30 23:59:59.000 #x [app] yesterday`;
  expect(mergeRecent("", [old, a, b], day)).toEqual({ text: `${a}\n${b}\n`, added: 2 });
  // 文件里已有 a（没以换行结尾）：只补 b
  expect(mergeRecent(a, [a, b], day)).toEqual({ text: `${a}\n${b}\n`, added: 1 });
  expect(mergeRecent(`${a}\n`, [], day)).toEqual({ text: `${a}\n`, added: 0 });
});

test("开关打开后照常记、关掉后内存里仍有记录", async () => {
  await setDebugLogging(true);
  expect(debugLogging()).toBe(true);
  log("app", "while-on", { marker: "m2" });
  await setDebugLogging(false);
  expect(debugLogging()).toBe(false);
  const lines = recentLog();
  expect(lines.some((l) => l.endsWith("while-on marker=m2"))).toBe(true);
  expect(lines.some((l) => l.includes("debug-log on=false"))).toBe(true);
});
