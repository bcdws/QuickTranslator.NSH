// 发音（弹框标题栏、收藏 / 复习列表共用）：与原版一致用有道美式音频；
// 失败再退回结果源自带的音源，并记日志。旧版是 `catch(() => {})`，用户只听到「没声音」。
// 有道接口对「非词条」文本会返回 HTTP 500（实测 "check/test" 500、"check" 200），
// 而划词经常带斜杠、标点或整句，所以按「整段 → 第一段文字 → 结果源音源」依次尝试。
import { Sound } from "nsh";

/** 有道美式发音地址（旧版定义页播放的 YoudaoAudio 是同一个） */
export function youdaoAudioUrl(word: string): string {
  return `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=2`;
}

/** "check/test" → ["check/test", "check"]；整句本身就是合法词条，保留整段优先。 */
export function pronounceCandidates(text: string): string[] {
  const list: string[] = [];
  const push = (value: string) => {
    const v = value.trim();
    if (v && !list.includes(v)) list.push(v);
  };
  push(text);
  const first = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/u)?.[0];
  if (first) push(first);
  return list;
}

// 播放中的 Sound 保持引用：运行时会在对象被回收时释放声音，回收后立即静音。
const playing = new Map<string, Sound>();
const KEEP = 8;
function retain(url: string, sound: Sound) {
  playing.set(url, sound);
  while (playing.size > KEEP) {
    const oldest = playing.keys().next().value;
    if (oldest === undefined) break;
    const s = playing.get(oldest);
    playing.delete(oldest);
    try {
      s?.dispose();
    } catch {
      // 已经释放过
    }
  }
}

/** 播放 `word` 的发音；返回是否成功。 */
export async function speak(word: string, fallbackUrl?: string): Promise<boolean> {
  const text = word.trim();
  if (!text) return false;
  const available = await Sound.available().catch(() => false);
  if (!available) {
    console.warn("[audio] 设备不支持播放声音");
    return false;
  }
  const urls = pronounceCandidates(text).map(youdaoAudioUrl);
  if (fallbackUrl && !urls.includes(fallbackUrl)) urls.push(fallbackUrl);
  for (const url of urls) {
    try {
      const sound = await Sound.load(url);
      retain(url, sound);
      sound.play();
      return true;
    } catch (error) {
      console.warn("[audio] 发音失败", url, String(error));
    }
  }
  return false;
}
