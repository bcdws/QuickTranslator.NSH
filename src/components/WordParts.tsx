// 复习卡、收藏详情、收藏列表共用的单词展示。
import { Text, View } from "nsh";
import { speak } from "../audio";
import { READING_SERIF } from "../ui/fonts";
import { IconButton, SectionTitle } from "../ui";
import type { Star } from "../store/library";
import { formatTime } from "../util";

/** 衬线体的单词；行高比字号大 8pt */
export const Word = (props: { text: string; size: number; testID?: string }) => (
  <Text testID={props.testID} class="text-foreground" style={{ fontFamily: READING_SERIF, fontSize: props.size, lineHeight: props.size + 8 }}>
    {props.text}
  </Text>
);

export const SpeakButton = (props: { word: string }) => (
  <IconButton size="sm" icon="volume" tone="muted" label="发音" onPress={() => void speak(props.word)} />
);

export const Phonetic = (props: { star: Star }) => (
  <If when={props.star.pronounce}>
    <Text class="text-sm text-highlight">{props.star.pronounce}</Text>
  </If>
);

export const Explain = (props: { star: Star }) => (
  <View class="gap-2">
    <SectionTitle title="释义" />
    <Text class="text-sm text-foreground">{props.star.explain || "（没有释义）"}</Text>
  </View>
);

export const starInfo = (s: Star) => `${s.termType === "word" ? "单词" : "句子"} · 收藏于 ${formatTime(s.createdAt)}`;
