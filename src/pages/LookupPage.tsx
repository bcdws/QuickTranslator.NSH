// 主窗口「查词」：输入框 + 原形 / 查询次数 / 收藏 / 复制 + 各翻译源结果卡。
// 动效：结果卡上浮（ResultCard）；星标收藏弹一下、复制图标切换（SessionActions）。
import { effect, signal, untracked, Scroll, Text, View } from "nsh";
import { Button, Empty, TextField } from "../ui";
import { ResultList } from "../components/ResultList";
import { CopyButton, PronounceButton, SessionInfo, StarButton } from "../components/SessionActions";
import { createLookupSession } from "../session";

import { pendingMainLookup } from "../store/nav";
import { formatHotkey, settings } from "../settings";

/** 带上截图快捷键的提示；没设快捷键时用 fallback */
function shotHint(before: string, after: string, fallback: string): string {
  const hotkey = settings().shot.hotkey;
  return hotkey === "none" ? fallback : before + formatHotkey(hotkey) + after;
}

export function LookupPage() {
  const session = createLookupSession();
  // 主窗口关闭后中止进行中的查询：迟到的流式增量不再写回已释放的窗口节点
  effect(() => () => session.cancel());
  const input = signal("");
  const submit = () => session.run(input());

  let handled = 0;
  effect(() => {
    const p = pendingMainLookup();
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
        else={<Empty icon="languages" title="查单词、翻译句子" description={shotHint("在任意程序中选中文字后长按鼠标键，或按 ", " 截图翻译", "在任意程序中选中文字后长按鼠标键即可查词")} />}
      >
        <View class="h-8 flex-row items-center gap-1 px-4">
          <View class="flex-1">
            <SessionInfo session={session} />
          </View>
          <StarButton session={session} />
          <CopyButton session={session} />
          <PronounceButton session={session} />
        </View>
        <Scroll class="flex-1">
          <View class="gap-2.5 px-4 pb-4">
            <ResultList slots={session.lookup.slots()} query={session.query()} retry={() => session.run(session.query())} testPrefix="result" />
          </View>
        </Scroll>
      </If>
    </View>
  );
}

/** 主窗口底栏的提示 */
export function LookupHint() {
  return <Text class="text-xs text-muted-foreground">{shotHint("选中后长按鼠标键取词 · ", " 截图翻译", "选中后长按鼠标键取词")}</Text>;
}
