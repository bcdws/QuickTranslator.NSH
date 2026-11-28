// 翻译源的纯函数：百度签名（MD5）与中英方向判断。
import { expect, test } from "nsh/test";
import { baiduSign, countChinese, countEnglish } from "./providers";

test("百度签名 = MD5(appid + q + salt + 密钥)", () => {
  // 百度文档示例：appid=2015063000000001 q=apple salt=1435660288 key=12345678
  expect(baiduSign("2015063000000001", "apple", "1435660288", "12345678")).toBe("f89f9594663708c1605f3d736d01d2d4");
});

test("中文多于英文时 zh→en", () => {
  expect(countChinese("你好 world") > countEnglish("你好 world")).toBe(false);
  expect(countChinese("你好世界 hi") > countEnglish("你好世界 hi")).toBe(true);
});
