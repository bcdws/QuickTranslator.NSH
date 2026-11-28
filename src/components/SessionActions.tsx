// 查词会话的操作：收藏星标（弹一下）、复制原文与释义（图标切换）、原形 / 查询次数信息。
import { createMotion, signal, Text, View, Clipboard } from "nsh";
import { Badge, Button, Icon, IconButton, motion } from "../ui";
import type { LookupSession } from "../session";

export function StarButton(props: { session: LookupSession; size?: "sm" | "md" }) {
  const bounce = createMotion();
  const press = () => {
    const wasStarred = props.session.starred();
    void props.session.toggleStar().then(() => {
      if (!wasStarred) void bounce.play(motion.pop);
    });
  };
  return (
    <IconButton
      testID="star-button"
      size={props.size ?? "sm"}
      icon="star"
      label={props.session.starring() ? "等待释义生成后收藏…" : props.session.starred() ? "取消收藏" : "收藏"}
      selected={props.session.starred()}
      disabled={props.session.starring() || !props.session.query()}
      onPress={press}
    >
      <View style={bounce.style}>
        <Icon
          name={props.session.starred() ? "starFill" : "star"}
          size={props.size === "md" ? "md" : "sm"}
          tone={props.session.starred() ? "warning" : "muted"}
        />
      </View>
    </IconButton>
  );
}

export function CopyButton(props: { session: LookupSession; size?: "sm" | "md" }) {
  const copied = signal(false);
  const glyph = createMotion();
  const copy = () => {
    Clipboard.writeText(props.session.copyText())
      .then(() => {
        copied.set(true);
        void glyph.play(motion.glyphIn);
        setTimeout(() => {
          copied.set(false);
          void glyph.play(motion.glyphIn);
        }, 1500);
      })
      .catch(() => {});
  };
  return (
    <IconButton
      testID="copy-all-button"
      size={props.size ?? "sm"}
      icon="copy"
      label={copied() ? "已复制" : "复制原文和释义"}
      disabled={!props.session.query()}
      onPress={copy}
    >
      <View style={glyph.style}>
        <Icon name={copied() ? "check" : "copy"} size={props.size === "md" ? "md" : "sm"} tone={copied() ? "success" : "muted"} />
      </View>
    </IconButton>
  );
}

/** 标题栏的发音（原版 Definition.xaml 只有一个发音按钮）：有道美式音频，失败退回结果源音源。 */
export function PronounceButton(props: { session: LookupSession; size?: "sm" | "md" }) {
  const failed = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const press = async () => {
    const ok = await props.session.pronounce();
    if (ok) return;
    failed.set(true);
    clearTimeout(timer);
    timer = setTimeout(() => failed.set(false), 2000);
  };
  return (
    <IconButton
      testID="pronounce-button"
      size={props.size ?? "sm"}
      icon="volume"
      label={failed() ? "发音加载失败，请检查网络" : "发音"}
      tone={failed() ? "destructive" : "muted"}
      disabled={!props.session.query()}
      onPress={() => void press()}
    />
  );
}

/** 原形徽标 + 「第 N 次查询」/「已查 N 次，收藏？」 */
export function SessionInfo(props: { session: LookupSession; showLemma?: boolean }) {
  const label = createMotion();
  return (
    <View class="flex-row items-center gap-1.5">
      <If when={props.showLemma !== false && !!props.session.lemmaLabel()}>
        <Badge label={`原形 ${props.session.lemmaLabel()}`} tone="primary" />
      </If>
      <If
        when={props.session.suggestStar()}
        else={
          <If when={props.session.count() > 0}>
            <View style={label.style}>
              <Text testID="lookup-count" class="text-xs text-muted-foreground">
                第 {props.session.count()} 次查询
              </Text>
            </View>
          </If>
        }
      >
        <Button
          testID="suggest-star"
          size="sm"
          variant="ghost"
          icon="star"
          label={`已查 ${props.session.count()} 次，收藏？`}
          tooltip="点击收藏，之后会出现在复习中"
          onPress={() => void props.session.toggleStar()}
        />
      </If>
    </View>
  );
}
