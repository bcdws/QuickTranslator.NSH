// 翻译源的纯函数：百度签名（MD5）、有道 v3 签名截断与中英方向判断。
import { expect, test } from "nsh/test";
import { baiduSign, countChinese, countEnglish, targetLanguage, youdaoTruncate } from "./providers";

test("百度签名 = MD5(appid + q + salt + 密钥)", () => {
  // 百度文档示例：appid=2015063000000001 q=apple salt=1435660288 key=12345678
  expect(baiduSign("2015063000000001", "apple", "1435660288", "12345678")).toBe("f89f9594663708c1605f3d736d01d2d4");
});

test("有道签名 q 截断：超过 20 个字符取前 10 + 长度 + 后 10", () => {
  expect(youdaoTruncate("production")).toBe("production");
  expect(youdaoTruncate("abcdefghijklmnopqrst")).toBe("abcdefghijklmnopqrst");
  expect(youdaoTruncate("abcdefghijklmnopqrstuvwxyz")).toBe("abcdefghij26qrstuvwxyz");
});

test("中文多于英文时 zh→en", () => {
  expect(countChinese("你好 world") > countEnglish("你好 world")).toBe(false);
  expect(countChinese("你好世界 hi") > countEnglish("你好世界 hi")).toBe(true);
});

test("翻译方向：英文→中文，中文→英文，句子看中英占比", () => {
  expect(targetLanguage("hello")).toBe("zh");
  expect(targetLanguage("take into account the cost")).toBe("zh");
  expect(targetLanguage("你好")).toBe("en");
  expect(targetLanguage("随便看看这个吧 hello")).toBe("en");
  expect(targetLanguage("Translate this sentence for me 谢谢")).toBe("zh");
});
