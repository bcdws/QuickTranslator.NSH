// 网址 / 路径识别（旧版 LinkDetector）与程序名列表整理。
import { expect, test } from "nsh/test";
import { getPathCandidate, getUrl } from "./links";
import { normalizeAppList } from "./settings";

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

test("程序名：去 .exe、去空行、不区分大小写去重", () => {
  expect(normalizeAppList(["Photoshop.exe", " ", "photoshop", "game"])).toEqual(["Photoshop", "game"]);
});
