// 自绘窗口外框：
// - WindowFrame：普通窗口隐藏系统标题栏后自绘的纸色标题栏（系统标题栏不跟随主题，亮色下是纯白）；
//   最小化 / 最大化 / 关闭按钮仍是系统按钮，由 NSH 按平台样式绘制在右侧（macOS 是左侧红绿灯），TitleBar 自动给它们让位
// - DragBar（可拖动的标题栏）与八方向缩放热区（ResizeEdges）：给无边框弹框用
import { Image, Text, View, type JSX } from "nsh";
import { TitleBar } from "nsh/base";
import type { ResizeEdge } from "nsh/types";
import { PaperGrain } from "./Texture";
import logo from "../../assets/app-logo.svg";

/** 隐藏系统标题栏的窗口：用法 <Window titleBar={HIDDEN_TITLE_BAR}><WindowFrame title="设置">…</WindowFrame></Window> */
export const HIDDEN_TITLE_BAR = { style: "hidden" as const, height: 32 };

/** 整个窗口是一张纸：底色和纸纹由这里铺满（含标题栏），页面自己不再画底色。logo：窗口名左边显示程序图标（主窗口） */
export function WindowFrame(props: { title: string; logo?: boolean; children?: JSX.Element }) {
  return (
    <View class="flex-1 bg-background">
      <PaperGrain />
      <TitleBar class="h-8 flex-row items-center gap-2 border-b border-border px-3">
        <If when={props.logo}>
          {/* 只有剑，没有底板，外面一圈浅边框 */}
          <View testID="window-logo" accessibilityElementsHidden class="size-5 shrink-0 items-center justify-center rounded-sm inset-ring inset-ring-input">
            <Image src={logo} class="size-4" />
          </View>
        </If>
        <Text class="text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
          {props.title}
        </Text>
      </TitleBar>
      <View class="flex-1">{props.children}</View>
    </View>
  );
}

export function DragBar(props: { children?: JSX.Element }) {
  return (
    <TitleBar class="h-10 flex-row items-center gap-1 pl-3 pr-1.5">{props.children}</TitleBar>
  );
}

const EDGES: { edge: ResizeEdge; class: string; cursor: "ns-resize" | "ew-resize" | "nwse-resize" | "nesw-resize" }[] = [
  { edge: "top", class: "absolute left-3 right-3 top-0 h-1.5", cursor: "ns-resize" },
  { edge: "bottom", class: "absolute left-3 right-3 bottom-0 h-1.5", cursor: "ns-resize" },
  { edge: "left", class: "absolute top-3 bottom-3 left-0 w-1.5", cursor: "ew-resize" },
  { edge: "right", class: "absolute top-3 bottom-3 right-0 w-1.5", cursor: "ew-resize" },
  { edge: "topLeft", class: "absolute left-0 top-0 size-3", cursor: "nwse-resize" },
  { edge: "bottomRight", class: "absolute right-0 bottom-0 size-3", cursor: "nwse-resize" },
  { edge: "topRight", class: "absolute right-0 top-0 size-3", cursor: "nesw-resize" },
  { edge: "bottomLeft", class: "absolute left-0 bottom-0 size-3", cursor: "nesw-resize" },
];

/**
 * 叠在窗口内容最上层的缩放热区（光标只在热区内变化，描述真实的拖拽）。
 * onEdgeEnter / onEdgeLeave：指针进出热区，窗口跟随内容大小时用来在拖动前暂停跟随。
 */
export function ResizeEdges(props: { onEdgeEnter?: () => void; onEdgeLeave?: () => void }) {
  return (
    <>
      {EDGES.map((e) => (
        <View
          testID={`resize-${e.edge}`}
          desktop={{ windowResize: e.edge }}
          class={e.class}
          style={{ cursor: e.cursor }}
          onMouseEnter={() => props.onEdgeEnter?.()}
          onMouseLeave={() => props.onEdgeLeave?.()}
        />
      ))}
    </>
  );
}
