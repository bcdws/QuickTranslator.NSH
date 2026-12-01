// 网址 / 路径识别（旧版 LinkDetector）。
import { expect, test } from "nsh/test";
import { getPathCandidate, getUrl, isLinkOrPath, maskLinks } from "./links";

test("句子里的网址 / 路径换成占位符，句末标点留在外面，结果里换回去", () => {
  const m = maskLinks(
    "Read the guide at https://example.com/how-to-install, then open C:\\Program Files\\App\\config.json to edit it."
  );
  expect(m.masked).toBe("Read the guide at {0}, then open {1} to edit it.");
  expect(m.links).toEqual(["https://example.com/how-to-install", "C:\\Program Files\\App\\config.json"]);
  expect(m.restore("在{0}阅读指南，然后打开{ 1 }来编辑它。")).toBe(
    "在https://example.com/how-to-install阅读指南，然后打开C:\\Program Files\\App\\config.json来编辑它。"
  );
});

test("www. 网址、带查询串、括号里的网址；没有网址时原样", () => {
  expect(maskLinks("See www.example.org/about-us?x=1&y=2.").masked).toBe("See {0}.");
  expect(maskLinks("(see https://example.com/a)").links).toEqual(["https://example.com/a"]);
  expect(maskLinks("https://en.wikipedia.org/wiki/Foo_(bar) is a page").links).toEqual([
    "https://en.wikipedia.org/wiki/Foo_(bar)",
  ]);
  const plain = maskLinks("No links here.");
  expect(plain.masked).toBe("No links here.");
  expect(plain.restore("没有链接。")).toBe("没有链接。");
});

test("原文本来就有 {0} 时不替换，免得还原时弄混", () => {
  const m = maskLinks("format {0} with https://example.com");
  expect(m.masked).toBe("format {0} with https://example.com");
  expect(m.links).toEqual([]);
});

test("整段是网址时识别；句子中含网址、不完整主机名不算", () => {
  expect(getUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
  expect(getUrl("www.example.com")).toBe("http://www.example.com/");
  expect(getUrl("\"https://example.com\"")).toBe("https://example.com/");
  expect(getUrl("see https://example.com")).toBe(null);
  expect(getUrl("http://foo")).toBe(null);
  expect(getUrl("ftp://example.com")).toBe(null);
});

test("盘符开头的路径与环境变量路径", () => {
  expect(getPathCandidate("\"C:\\Program Files\\x.txt\"")).toBe("C:\\Program Files\\x.txt");
  expect(getPathCandidate("D:/work/a.md")).toBe("D:\\work\\a.md");
  expect(getPathCandidate("%APPDATA%\\x")).toBe("%APPDATA%\\x");
  expect(getPathCandidate("\\\\server\\share")).toBe(null);
  expect(getPathCandidate("hello")).toBe(null);
});

test("网址或路径整段才算，句子不算（取词时不翻译）", () => {
  expect(isLinkOrPath("https://example.com")).toBe(true);
  expect(isLinkOrPath("C:\\Windows\\notepad.exe")).toBe(true);
  expect(isLinkOrPath("see https://example.com")).toBe(false);
  expect(isLinkOrPath("currency")).toBe(false);
});
