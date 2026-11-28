// 词级换行文本：中文按字断行，英文/数字按「单词」成块，宽度不足时整词换到下一行，
// 不会把 longword 从中间截断（NSH 的 Text 默认按字符断行）。
import { Text, View, type JSX, type TextStyle } from "nsh";

const TOKEN = /([A-Za-z0-9][A-Za-z0-9'’._@#\-+$%&/=:]*)|(\s+)|([^\sA-Za-z0-9])/g;

export interface WordWrapTextProps {
  text: string;
  class?: string;
  style?: TextStyle;
  testID?: string;
}

export function WordWrapText(props: WordWrapTextProps): JSX.Element {
  const tokens = () =>
    (props.text.match(TOKEN) ?? [props.text]).map((t, i) => ({
      t: /^\s+$/.test(t) ? "\u00A0" : t,
      i,
    }));
  return (
    <View class={`flex-row flex-wrap items-baseline ${props.class ?? ""}`} testID={props.testID}>
      <Each of={tokens()} key={(x) => String(x.i)}>
        {(x) => (
          <Text class={`shrink-0 ${props.class ?? ""}`} style={props.style}>
            {x().t}
          </Text>
        )}
      </Each>
    </View>
  );
}
