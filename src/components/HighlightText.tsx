// 句子中高亮查询的词（旧版 Controls/HighlightText.cs）：不区分大小写，高亮所有出现处。
import { Text } from "nsh";

export function HighlightText(props: { text: string; word: string }) {
  const parts = () => {
    const word = props.word.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return word ? props.text.split(new RegExp(`(${word})`, "i")) : [props.text]; // 奇数项是命中的词
  };
  return (
    <Text class="text-sm text-foreground">
      <Each of={parts()}>
        {(part, i) => <Text class={i() % 2 ? "font-semibold text-highlight" : ""}>{part()}</Text>}
      </Each>
    </Text>
  );
}
