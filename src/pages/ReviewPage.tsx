// 复习窗口（旧版 Views/Review.xaml + ReviewViewModel）：
// 卡片显示单词、取词时的原句（单词高亮）和出处；空格显示释义，1 / 2 / 3 评「忘了 / 模糊 / 记得」。
// 动效：换卡时新卡上浮 16pt 淡入（slow）；显示释义时释义区上浮 4pt 淡入（base）；本轮完成图标弹一下。
import { computed, createMotion, keymap, openUrl, signal, Scroll, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { Button, Empty, Icon, Kbd, ProgressBar, SectionTitle, Separator, Surface, motion } from "../ui";
import { MasteryBadge } from "../components/Mastery";
import { HighlightText } from "../components/HighlightText";
import { ExamplesSection, requestExamples } from "../components/Examples";
import { canGenerateExamples, examplesAvailable } from "../examples";
import { dueCount, dueStars, reviewStats, submitReview, type ReviewGrade } from "../review";
import { lookupsOf, starOf, type Star } from "../store/library";
import { Explain, Phonetic, SpeakButton, starInfo, Word } from "../components/WordParts";

export const REVIEW_WINDOW_ID = "review";

/** 卡片上的原句与出处：最近一次带上下文的查词记录，没有时用收藏时保存的上下文 */
const sourceOf = (star: Star): { context: string; title: string } => lookupsOf(star.word).filter((l) => l.context).at(-1) ?? star;

// 评分按钮：忘了 / 模糊 是灰色填充，记得是实心主按钮（本页唯一的主操作）
const GRADES: { grade: ReviewGrade; label: string; key: string; variant: "secondary" | "primary" }[] = [
  { grade: "forgot", label: "忘了", key: "1", variant: "secondary" },
  { grade: "vague", label: "模糊", key: "2", variant: "secondary" },
  { grade: "remembered", label: "记得", key: "3", variant: "primary" },
];

/** 换卡：上浮 16pt 淡入 */
const nextCard = { ...motion.riseIn(), keyframes: { opacity: [0, 1], translateY: [16, 0] } };

export function ReviewPage() {
  const queue = signal<string[]>(dueStars().map((s) => s.word));
  const index = signal(0);
  const revealed = signal(false);
  const revealAll = signal(false);
  const card = createMotion({ enter: nextCard });
  const reveal = createMotion();
  const doneIcon = createMotion();

  const current = computed(() => {
    const w = queue()[index()];
    return w ? starOf(w) : undefined;
  });
  const finished = () => queue().length > 0 && index() >= queue().length;

  function restart() {
    queue.set(dueStars().map((s) => s.word));
    index.set(0);
    revealed.set(false);
    void card.play(nextCard);
  }

  function show() {
    if (revealed() || !current()) return;
    revealed.set(true);
    // 没有原句的单词、短语自动生成例句（旧版：复习时生成例句）
    const s = current()!;
    if (!s.examples && !sourceOf(s).context && canGenerateExamples(s.word) && examplesAvailable())
      requestExamples(s.word, s.explain);
    void reveal.play(motion.labelIn);
  }

  function grade(g: ReviewGrade) {
    const s = current();
    if (!s) return;
    if (!revealed()) return show();
    submitReview(s.word, g);
    revealed.set(false);
    index.update((i) => i + 1);
    if (index() < queue().length) void card.play(nextCard);
    else void doneIcon.play(motion.pop);
  }

  // 空格：焦点在按钮上时默认会「按下」那个按钮；forFocus 让复习的空格优先
  keymap.bind("space", () => show(), { forFocus: true });
  for (const g of GRADES) keymap.bind(g.key, () => grade(g.grade));
  keymap.bind("t", () => revealAll.update((v) => !v));

  const progress = () => `${Math.min(index() + 1, queue().length)} / ${queue().length}`;

  return (
    <View class="flex-1">
      <If
        when={queue().length}
        else={<Empty icon="circleCheck" title="暂时没有需要复习的单词" description="收藏的单词会按记忆情况安排复习时间" />}
      >
        <If
          when={!finished()}
          else={
            <View class="flex-1 items-center justify-center gap-3 p-6">
              <View style={doneIcon.style}>
                <View class="size-14 items-center justify-center rounded-(--radius-lg) bg-card shadow-sm inset-ring inset-ring-border">
                  <Icon name="circleCheck" size="lg" tone="amber" />
                </View>
              </View>
              <Text class="text-base font-semibold text-foreground">本轮复习完成</Text>
              <Text class="text-xs text-muted-foreground">
                今天已复习 {reviewStats().today} 次 · 连续 {reviewStats().streak} 天
              </Text>
              <If when={dueCount() > 0}>
                <Text class="text-xs text-muted-foreground">还有 {dueCount()} 个待复习</Text>
                <Button variant="primary" icon="repeat" label="继续复习" onPress={restart} />
              </If>
              <If when={dueCount() === 0}>
                <Button label="关闭" onPress={() => Window.get(REVIEW_WINDOW_ID)?.close()} />
              </If>
            </View>
          }
        >
          {/* 顶栏：本轮进度（渐变细条）+ 当前词的学习阶段 */}
          <View class="h-11 flex-row items-center gap-3 px-4">
            <Text class="text-xs text-muted-foreground tabular-nums">{progress()}</Text>
            <View class="flex-1">
              <ProgressBar size="xs" label="本轮复习进度" value={queue().length ? (index() / queue().length) * 100 : 0} />
            </View>
            <If when={current()}>{(s) => <MasteryBadge star={s()} />}</If>
          </View>
          <Scroll class="flex-1">
            <If when={current()}>
              {(s) => (
                <View class="gap-5 p-6" style={card.style}>
                  <View class="items-center gap-1">
                    <View class="flex-row items-center gap-2">
                      <Word testID="review-word" text={s().word} size={28} />
                      <SpeakButton word={s().word} />
                    </View>
                    <Phonetic star={s()} />
                  </View>

                  <If when={sourceOf(s()).context}>
                    <Surface variant="inset" padding="md">
                      <View class="gap-1.5">
                        <HighlightText text={sourceOf(s()).context} word={s().word} />
                        <If when={sourceOf(s()).title}>
                          <Text class="text-xs text-muted-foreground">来自 {sourceOf(s()).title}</Text>
                        </If>
                      </View>
                    </Surface>
                  </If>

                  <If
                    when={revealed()}
                    else={
                      <View class="items-center gap-2 pt-2">
                        <Button testID="review-show" variant="primary" label="显示释义" onPress={show} />
                        <Kbd label="空格" />
                      </View>
                    }
                  >
                    <View class="gap-4" style={reveal.style} selectable>
                      <Explain star={s()} />
                      <ExamplesSection word={s().word} revealAll={revealAll()} />
                      <View class="gap-1">
                        <SectionTitle title="收藏信息" />
                        <Text class="text-xs text-muted-foreground">
                          {starInfo(s())} · 查过 {lookupsOf(s().word).length} 次
                        </Text>
                        <If when={s().url}>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon="externalLink"
                            label="打开原网页"
                            class="self-start"
                            onPress={() => void openUrl(s().url).catch(() => {})}
                          />
                        </If>
                      </View>
                    </View>
                  </If>
                </View>
              )}
            </If>
          </Scroll>
          <Separator />
          <View class="h-14 flex-row items-center gap-2 px-4">
            <Each of={GRADES}>
              {(g) => (
                <Button
                  testID={`grade-${g().grade}`}
                  size="lg"
                  variant={g().variant}
                  label={`${g().label} (${g().key})`}
                  disabled={!revealed()}
                  onPress={() => grade(g().grade)}
                  class="flex-1"
                />
              )}
            </Each>
          </View>
        </If>
      </If>
    </View>
  );
}
