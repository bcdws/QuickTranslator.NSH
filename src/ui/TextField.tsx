// 文本输入：TextField（单行，可带前置图标、遮罩切换）、TextArea（多行，随内容长高）、Field（标签 + 控件 + 说明 + 错误）。
// 包裹 nsh/base 的 Input；填充底、聚焦环、错误态都在这里（无描边的填充输入框，圆角 radius）。
import { signal, Text, View, type JSX } from "nsh";
import { Input } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { IconButton } from "./Button";
import { hoverTransition } from "./motion";
import { Hint } from "./Surface";

const BOX =
  "flex-row items-center gap-2 rounded-(--radius) bg-fill px-2.5 focus-within:ring-2 focus-within:ring-ring";

export function TextField(props: {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: (text: string) => void;
  placeholder?: string;
  /** 前置图标（搜索框等） */
  icon?: IconName;
  /** 密钥：默认遮住，右侧眼睛按钮切换 */
  secret?: boolean;
  /** 等宽（地址、密钥、版本号） */
  mono?: boolean;
  invalid?: boolean;
  size?: "sm" | "md";
  autoFocus?: boolean;
  selectTextOnFocus?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  class?: string;
}) {
  const revealed = signal(false);
  return (
    <View
      class={`${BOX} ${props.size === "sm" ? "h-7" : "h-8"} ${hoverTransition} ${props.class ?? ""}`}
      classList={{ "inset-ring inset-ring-destructive": !!props.invalid }}
    >
      {props.icon ? <Icon name={props.icon} size="sm" tone="muted" /> : null}
      <Input
        testID={props.testID}
        accessibilityLabel={props.accessibilityLabel ?? props.placeholder}
        value={props.value}
        onChange={(e) => props.onChange(e.value)}
        onSubmit={(e) => props.onSubmit?.(e.text)}
        placeholder={props.placeholder}
        masked={props.secret ? !revealed() : false}
        autoFocus={props.autoFocus}
        autoCorrect={false}
        autoCapitalize="none"
        submitBehavior="submit"
        selectTextOnFocus={props.selectTextOnFocus}
        class={`flex-1 ${props.size === "sm" ? "text-xs" : "text-sm"} text-foreground placeholder:text-muted-foreground ${props.mono ? "font-mono" : ""}`}
      />
      {props.secret ? (
        <IconButton
          size="sm"
          icon={revealed() ? "eyeOff" : "eye"}
          tone="muted"
          label={revealed() ? "遮住" : "显示"}
          onPress={() => revealed.update((v) => !v)}
        />
      ) : null}
    </View>
  );
}

const LINE = 20; // text-sm 的行高（pt）

export function TextArea(props: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  minLines: number;
  /** 高度随内容，超过这么多行后内部滚动 */
  maxLines: number;
  mono?: boolean;
  invalid?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const contentHeight = signal(0);
  return (
    <View
      class={`rounded-(--radius) bg-fill px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-ring ${hoverTransition}`}
      classList={{ "inset-ring inset-ring-destructive": !!props.invalid }}
      style={{ height: Math.min(props.maxLines * LINE, Math.max(props.minLines * LINE, contentHeight())) + 12 }}
    >
      <Input
        testID={props.testID}
        accessibilityLabel={props.accessibilityLabel ?? props.placeholder}
        value={props.value}
        onChange={(e) => props.onChange(e.value)}
        onContentSizeChange={(e) => contentHeight.set(e.size.height)}
        submitBehavior="newline"
        scrollbar={contentHeight() > props.maxLines * LINE}
        placeholder={props.placeholder}
        multiline
        autoCorrect={false}
        class={`flex-1 text-sm text-foreground placeholder:text-muted-foreground ${props.mono ? "font-mono" : ""}`}
      />
    </View>
  );
}

/** 表单字段：标签、控件、说明、错误。label/控件间距小于字段之间的间距。 */
export function Field(props: {
  label: string;
  description?: string;
  error?: string;
  /** 标签右侧的附加操作（「恢复默认」等） */
  action?: JSX.Element;
  children?: JSX.Element;
}) {
  return (
    <View class="gap-1.5">
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-xs font-medium text-foreground">{props.label}</Text>
        {props.action}
      </View>
      {props.children}
      <Hint error={props.error} text={props.description} />
    </View>
  );
}
