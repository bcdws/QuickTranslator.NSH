// 句子中高亮查询的词（旧版 Controls/HighlightText.cs）：不区分大小写，高亮所有出现处。
import { Text } from "nsh";

export function splitHighlight(text: string, word: string): { text: string; hit: boolean }[] {
  const w = word.trim();
  if (!w) return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const target = w.toLowerCase();
  const parts: { text: string; hit: boolean }[] = [];
  let i = 0;
  for (;;) {
    const at = lower.indexOf(target, i);
    if (at < 0) break;
    if (at > i) parts.push({ text: text.slice(i, at), hit: false });
    parts.push({ text: text.slice(at, at + w.length), hit: true });
    i = at + w.length;
  }
  if (i < text.length) parts.push({ text: text.slice(i), hit: false });
  return parts;
}

export function HighlightText(props: { text: string; word: string; class?: string }) {
  return (
    <Text class={props.class ?? "text-sm text-foreground"}>
      <Each of={splitHighlight(props.text, props.word)}>
        {(p) => (p().hit ? <Text class="font-semibold text-highlight">{p().text}</Text> : <Text>{p().text}</Text>)}
      </Each>
    </Text>
  );
}
