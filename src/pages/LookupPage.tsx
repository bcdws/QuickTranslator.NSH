// 主窗口「查词」：输入框 + 原形 / 查询次数 / 收藏 / 复制 + 各翻译源结果卡。
// 动效：结果卡上浮（ResultCard）；星标收藏弹一下、复制图标切换（SessionActions）。
import { computed, effect, signal, untracked, Scroll, Text, View } from "nsh";
import { Button, Empty, TextField } from "../ui";
import { ResultCard, isSlotHidden } from "../components/ResultCard";
import { CopyButton, SessionInfo, StarButton } from "../components/SessionActions";
import { createLookupSession } from "../session";

/** 其他页面（收藏列表）请求在主窗口查词 */
const pending = signal<{ text: string; seq: number } | null>(null);
let seq = 0;
export function lookupInMain(text: string) {
  pending.set({ text, seq: ++seq });
}

export function LookupPage() {
  const session = createLookupSession();
  const input = signal("");
  const visible = computed(() => session.lookup.slots().filter((s) => !isSlotHidden(s)));
  const submit = () => session.run(input());

  let handled = 0;
  effect(() => {
    const p = pending();
    if (p && p.seq !== handled) {
      handled = p.seq;
      untracked(() => {
        input.set(p.text);
        session.run(p.text);
      });
    }
  });

  return (
    <View class="flex-1">
      <View class="flex-row items-center gap-2 px-4 pt-3 pb-2">
        <TextField
          class="flex-1"
          testID="query-input"
          icon="search"
          value={input()}
          onChange={(v) => input.set(v)}
          onSubmit={submit}
          placeholder="输入单词或句子，回车查询"
          selectTextOnFocus
          autoFocus
        />
        <Button testID="query-button" variant="primary" label="查询" onPress={submit} disabled={!input().trim()} />
      </View>

      <If
        when={session.query()}
        else={<Empty icon="languages" title="查单词、翻译句子" description="在任意程序中选中文字后长按鼠标键，或按 Alt+Q 翻译剪贴板" />}
      >
        <View class="h-8 flex-row items-center gap-1 px-4">
          <View class="flex-1">
            <SessionInfo session={session} />
          </View>
          <StarButton session={session} />
          <CopyButton session={session} />
        </View>
        <Scroll class="flex-1">
          <View class="gap-2.5 px-4 pb-4">
            <Each of={visible()} key={(s) => s.id}>
              {(slot) => <ResultCard slot={slot()} testID={`result-${slot().id}`} />}
            </Each>
          </View>
        </Scroll>
      </If>
    </View>
  );
}

/** 主窗口底栏的提示 */
export function LookupHint() {
  return <Text class="text-xs text-muted-foreground">Alt+Q 翻译剪贴板 · 选中后长按鼠标键取词</Text>;
}
