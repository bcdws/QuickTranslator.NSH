// 主窗口「查词」：输入框 + 各翻译源结果卡。
// 动效：结果卡逐张上浮（ResultCard 内）；查询按钮按压缩放（ui Button）。
import { computed, signal, Scroll, Text, View } from "nsh";
import { Button, Empty, TextField } from "../ui";
import { createLookup } from "../lookup";
import { ResultCard, isSlotHidden } from "../components/ResultCard";

export function LookupPage(props: { initialText?: string }) {
  const lookup = createLookup();
  const input = signal(props.initialText ?? "");
  const visible = computed(() => lookup.slots().filter((s) => !isSlotHidden(s)));
  const submit = () => lookup.run(input());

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
        when={lookup.slots().length}
        else={<Empty icon="languages" title="查单词、翻译句子" description="在任意程序中选中文字后长按鼠标键，或按 Alt+Q 翻译剪贴板" />}
      >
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
