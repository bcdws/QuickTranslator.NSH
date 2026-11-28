// 文本输入：TextField（单行，可带前置图标、遮罩切换）、TextArea（多行，随内容长高）、Field（标签 + 控件 + 说明 + 错误）。
// 包裹 nsh/base 的 Input；填充底、聚焦环、错误态都在这里（无描边的填充输入框，圆角 radius）。
import { signal, Text, View, type InputRef, type JSX } from "nsh";
import { Input } from "nsh/base";
import { Icon, type IconName } from "./Icon";
import { IconButton } from "./Button";
import { hoverTransition } from "./motion";

const BOX =
  "flex-row items-center gap-2 rounded-(--radius) bg-fill px-2.5 focus-within:ring-2 focus-within:ring-ring";

export interface TextFieldProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: (text: string) => void;
  onKeyPress?: (key: string) => void;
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
  ref?: (r: InputRef) => void;
  /** 尾部槽位（清除按钮等） */
  trailing?: JSX.Element;
}

export function TextField(props: TextFieldProps) {
  const revealed = signal(false);
  return (
    <View
      class={`${BOX} ${props.size === "sm" ? "h-7" : "h-8"} ${hoverTransition} ${props.class ?? ""}`}
      classList={{ "inset-ring inset-ring-destructive": !!props.invalid }}
    >
      {props.icon ? <Icon name={props.icon} size="sm" tone="muted" /> : null}
      <Input
        ref={props.ref}
        testID={props.testID}
        accessibilityLabel={props.accessibilityLabel ?? props.placeholder}
        value={props.value}
        onChange={(e) => props.onChange(e.value)}
        onSubmit={(e) => props.onSubmit?.(e.text)}
        onKeyPress={(e) => props.onKeyPress?.(e.key)}
        placeholder={props.placeholder}
        masked={props.secret ? !revealed() : false}
        autoFocus={props.autoFocus}
        autoCorrect={false}
        autoCapitalize="none"
        submitBehavior="submit"
        selectTextOnFocus={props.selectTextOnFocus}
        class={`flex-1 ${props.size === "sm" ? "text-xs" : "text-sm"} text-foreground placeholder:text-muted-foreground ${props.mono ? "font-mono" : ""}`}
      />
      {props.trailing}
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

/** 无边框的内联多行输入（弹框标题栏的原文）：高度随内容，超过 maxLines 后内部滚动。 */
export function InlineTextArea(props: {
  value: string;
  onChange: (value: string) => void;
  /** 给定时 Enter 提交（Shift+Enter 换行由平台决定），不插入换行 */
  onSubmit?: (text: string) => void;
  onSelectionChange?: (start: number, end: number) => void;
  onBlur?: () => void;
  placeholder?: string;
  minLines?: number;
  maxLines?: number;
  /** 内容超过这个行数时通过 onOverflowChange 报告（标题栏据此显示展开按钮） */
  collapsedLines?: number;
  onOverflowChange?: (overflow: boolean) => void;
  fontSize?: number;
  lineHeight?: number;
  /** 给定时固定宽度（标题栏原文按文字长度收窄，留出拖动空白） */
  width?: number;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const contentHeight = signal(0);
  const line = props.lineHeight ?? 25;
  const maxLines = () => props.maxLines ?? 2;
  const height = () => Math.min(maxLines() * line, Math.max((props.minLines ?? 1) * line, contentHeight()));
  const overflow = () => contentHeight() > (props.collapsedLines ?? maxLines()) * line + 1;
  return (
    <Input
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? props.placeholder}
      value={props.value}
      onChange={(e) => props.onChange(e.value)}
      onContentSizeChange={(e) => {
        contentHeight.set(e.size.height);
        props.onOverflowChange?.(overflow());
      }}
      onSubmit={(e) => props.onSubmit?.(e.text)}
      submitBehavior={props.onSubmit ? "submit" : "newline"}
      onSelectionChange={(e) => props.onSelectionChange?.(e.start, e.end)}
      onBlur={() => props.onBlur?.()}
      scrollbar={contentHeight() > maxLines() * line}
      placeholder={props.placeholder}
      multiline
      autoCorrect={false}
      class="w-full text-foreground placeholder:text-muted-foreground"
      style={{
        height: height(),
        ...(props.width ? { width: props.width } : {}),
        fontSize: props.fontSize ?? 18,
        lineHeight: line,
        textAlignVertical: "top",
      }}
    />
  );
}

export interface TextAreaProps {
  value: string;
  onChange: (value: string) => void;
  /** 给定时 Enter 提交（Shift+Enter 换行由平台决定），不插入换行 */
  onSubmit?: (text: string) => void;
  onSelectionChange?: (start: number, end: number) => void;
  onBlur?: () => void;
  placeholder?: string;
  minLines?: number;
  maxLines?: number;
  mono?: boolean;
  invalid?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}

const LINE = 20; // text-sm 的行高（pt）

export function TextArea(props: TextAreaProps) {
  const contentHeight = signal(0);
  const height = () => {
    const min = (props.minLines ?? 3) * LINE;
    const max = (props.maxLines ?? 16) * LINE;
    return Math.min(max, Math.max(min, contentHeight())) + 12;
  };
  return (
    <View
      class={`rounded-(--radius) bg-fill px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-ring ${hoverTransition}`}
      classList={{ "inset-ring inset-ring-destructive": !!props.invalid }}
      style={{ height: height() }}
    >
      <Input
        testID={props.testID}
        accessibilityLabel={props.accessibilityLabel ?? props.placeholder}
        value={props.value}
        onChange={(e) => props.onChange(e.value)}
        onContentSizeChange={(e) => contentHeight.set(e.size.height)}
        onSubmit={(e) => props.onSubmit?.(e.text)}
        submitBehavior={props.onSubmit ? "submit" : "newline"}
        onSelectionChange={(e) => props.onSelectionChange?.(e.start, e.end)}
        onBlur={() => props.onBlur?.()}
        scrollbar={contentHeight() > (props.maxLines ?? 16) * LINE}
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
      <If when={props.error}>
        <Text class="text-xs text-destructive">{props.error}</Text>
      </If>
      <If when={!props.error && props.description}>
        <Text class="text-xs text-muted-foreground">{props.description}</Text>
      </If>
    </View>
  );
}
