// 用户没改过旧版本的默认单词提示词时，升级成当前默认；改过的（哪怕只改一个字）必须保留。
// 只需要判断「是不是某一版的默认值」，所以只存全文 SHA-256 的前 16 位，不存十份提示词原文。
import { createHash } from "crypto";

const PREVIOUS_DEFAULTS = new Set([
  "096a72d0fa046076", "75c62decf6847720", "20304b1bda107cfb", // 2.5.0 之前
  "8ed94ac4ae3b7959", "b0658f2773d1aa00", "04503450fa8e9de0", // 2.5.0、2.6.0、2.6.1
  "ab33121441231e28", "eeac71cc7e492cf6", "b991dfefc020e068", // 2.6.3、2.6.4、2.6.5
  "3b6a21ea48616f27", // 2.7.0–2.9.0
]);

export function migrateWordPrompt(value: string, fallback: string): string {
  return PREVIOUS_DEFAULTS.has(createHash("sha256").update(value).digest("hex").slice(0, 16)) ? fallback : value;
}
