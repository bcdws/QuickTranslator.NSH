// 收藏详情（旧版 Views/StarDetail.xaml）：单词、音标、发音、释义、上下文与来源、查词历史；查询 / 已掌握 / 删除。
// 动效：内容上浮 8pt 淡入（slow）；切换到另一个词时再次播放。
import { computed, createMotion, effect, openUrl, Scroll, Text, View } from "nsh";
import { Badge, Button, ButtonRow, Empty, IconButton, SectionTitle, Separator, Surface, motion } from "../ui";
import { lookupsOf, masteryOfStar, removeStars, setMastered, starOf } from "../store/library";
import { MASTERY_LABEL } from "../lemma";
import { closeDetail, detailWord, lookupInMain } from "../store/nav";
import { formatTime } from "../export";
import { playWord } from "./StarsPage";

function InfoRow(props: { label: string; value: string; link?: boolean }) {
  return (
    <If when={props.value}>
      <View class="flex-row gap-3">
        <Text class="w-12 text-xs text-muted-foreground">{props.label}</Text>
        <Text
          class={`flex-1 text-xs ${props.link ? "text-highlight underline" : "text-foreground"}`}
          onPress={props.link ? () => void openUrl(props.value).catch(() => {}) : undefined}
          style={props.link ? { cursor: "pointer" } : undefined}
        >
          {props.value}
        </Text>
      </View>
    </If>
  );
}

export function StarDetailPage() {
  const star = computed(() => {
    const w = detailWord();
    return w ? starOf(w) : undefined;
  });
  const history = computed(() => (detailWord() ? lookupsOf(detailWord()!).slice().reverse() : []));
  const enter = createMotion();
  effect(() => {
    detailWord();
    void enter.play(motion.riseIn());
  });

  return (
    <View class="flex-1 bg-background">
      <If when={star()} else={<Empty icon="star" title="这个词已不在收藏中" />}>
        {(s) => (
          <>
            <Scroll class="flex-1">
              <View class="gap-5 p-5" style={enter.style} selectable>
                <View class="gap-1">
                  <View class="flex-row items-center gap-2">
                    <Text class="text-2xl font-semibold text-foreground">{s().word}</Text>
                    <IconButton size="sm" icon="volume" tone="muted" label="发音" onPress={() => playWord(s().word)} />
                    <View class="flex-1" />
                    <Badge
                      label={MASTERY_LABEL[masteryOfStar(s())]}
                      tone={masteryOfStar(s()) === "mastered" ? "success" : masteryOfStar(s()) === "learning" ? "primary" : "neutral"}
                    />
                  </View>
                  <View class="flex-row gap-2">
                    <If when={s().pronounce}>
                      <Text class="text-sm text-highlight">{s().pronounce}</Text>
                    </If>
                    <Text class="text-xs text-muted-foreground">
                      {s().termType === "word" ? "单词" : "句子"} · 收藏于 {formatTime(s().createdAt)}
                    </Text>
                  </View>
                </View>

                <View class="gap-2">
                  <SectionTitle title="释义" />
                  <Text class="text-sm text-foreground">{s().explain || "（没有释义）"}</Text>
                </View>

                <If when={s().examples}>
                  <View class="gap-2">
                    <SectionTitle title="例句" />
                    <Text class="text-sm text-foreground">{s().examples}</Text>
                  </View>
                </If>

                <If when={s().context || s().app || s().title || s().url}>
                  <View class="gap-2">
                    <SectionTitle title="上下文" />
                    <If when={s().context}>
                      <Surface variant="inset" padding="md">
                        <Text class="text-sm text-foreground">{s().context}</Text>
                      </Surface>
                    </If>
                    <InfoRow label="程序" value={s().app} />
                    <InfoRow label="窗口" value={s().title} />
                    <InfoRow label="网址" value={s().url} link />
                  </View>
                </If>

                <View class="gap-2">
                  <SectionTitle title={`查词历史（${history().length} 次）`} />
                  <If when={history().length} else={<Text class="text-xs text-muted-foreground">还没有查词记录</Text>}>
                    <View class="gap-2">
                      <Each of={history().slice(0, 30)} key={(l) => l.id}>
                        {(l) => (
                          <View class="gap-0.5">
                            <Text class="text-xs text-muted-foreground">
                              {formatTime(l().createdAt)}
                              {l().app ? ` · ${l().app}` : ""}
                            </Text>
                            <Text class="text-xs text-foreground">{l().context || "（没有记录原句）"}</Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>
              </View>
            </Scroll>
            <Separator />
            <ButtonRow class="h-12 justify-end px-4">
              <Button
                variant="ghost"
                icon="trash"
                label="删除"
                onPress={() => {
                  removeStars([s().word]);
                  closeDetail();
                }}
              />
              <Button
                variant="ghost"
                icon={s().mastered ? "rotateCcw" : "circleCheck"}
                label={s().mastered ? "取消已掌握" : "标为已掌握"}
                onPress={() => setMastered([s().word], !s().mastered)}
              />
              <Button
                variant="primary"
                icon="search"
                label="查询"
                onPress={() => {
                  lookupInMain(s().word);
                  closeDetail();
                }}
              />
            </ButtonRow>
          </>
        )}
      </If>
    </View>
  );
}
