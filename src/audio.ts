// 发音（弹框标题栏、收藏 / 复习列表共用）：与原版一致用有道美式音频；
// 失败再退回结果源自带的音源，并记日志。旧版是 `catch(() => {})`，用户只听到「没声音」。
import { Sound } from "nsh";

/** 有道美式发音地址（旧版定义页播放的 YoudaoAudio 是同一个） */
export function youdaoAudioUrl(word: string): string {
  return `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=2`;
}

/** 播放 `word` 的发音；返回是否成功。 */
export async function speak(word: string, fallbackUrl?: string): Promise<boolean> {
  const text = word.trim();
  if (!text) return false;
  const first = youdaoAudioUrl(text);
  const urls = fallbackUrl && fallbackUrl !== first ? [first, fallbackUrl] : [first];
  for (const url of urls) {
    try {
      const sound = await Sound.load(url);
      sound.play();
      return true;
    } catch (error) {
      console.warn("[audio] 发音失败", url, String(error));
    }
  }
  return false;
}
