// 发音（弹框标题栏、收藏 / 复习列表共用）：与原版一致用有道美式音频。
// 旧版是 `catch(() => {})`，用户只听到「没声音」。
// 有道接口对「非词条」文本会返回 HTTP 500（实测 "check/test" 500、"check" 200），
// 而划词经常带斜杠、标点或整句，所以按「整段 → 第一段文字」依次尝试。
import { Sound } from "nsh";

const youdaoAudioUrl = (word: string) => `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=2`;

/** "check/test" → ["check/test", "check"]；整句本身就是合法词条，保留整段优先。 */
export function pronounceCandidates(text: string): string[] {
  const first = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/u)?.[0] ?? "";
  return [...new Set([text.trim(), first])].filter(Boolean);
}

// 最近播放的 Sound 保持引用：运行时会在对象被回收时释放声音，回收后立即静音。
const playing: Sound[] = [];
const KEEP = 8;

/** 播放 `word` 的发音；返回是否成功。 */
export async function speak(word: string): Promise<boolean> {
  const candidates = pronounceCandidates(word);
  if (!candidates.length) return false;
  if (!(await Sound.available().catch(() => false))) {
    console.warn("[audio] 设备不支持播放声音");
    return false;
  }
  for (const url of candidates.map(youdaoAudioUrl)) {
    try {
      const sound = await Sound.load(url);
      playing.push(sound);
      if (playing.length > KEEP) playing.shift()!.dispose();
      sound.play();
      return true;
    } catch (error) {
      console.warn("[audio] 发音失败", url, String(error));
    }
  }
  return false;
}
