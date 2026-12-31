import { Clipboard, createMotion, signal, View } from "nsh";
import { Icon, IconButton, motion } from "../ui";

/** 复制按钮：成功后图标切换为「对勾」1.5 秒 */
export function CopyButton(props: { text: () => string; label: string; disabled?: boolean; testID?: string }) {
  const copied = signal(false);
  const glyph = createMotion();
  const mark = (done: boolean) => {
    copied.set(done);
    void glyph.play(motion.glyphIn);
  };
  const copy = async () => {
    try {
      await Clipboard.writeText(props.text());
    } catch {
      return;
    }
    mark(true);
    setTimeout(() => mark(false), 1500);
  };
  return (
    <IconButton testID={props.testID} size="sm" icon="copy" label={copied() ? "已复制" : props.label} disabled={props.disabled} onPress={() => void copy()}>
      <View style={glyph.style}>
        <Icon name={copied() ? "check" : "copy"} size="sm" tone={copied() ? "success" : "muted"} />
      </View>
    </IconButton>
  );
}
