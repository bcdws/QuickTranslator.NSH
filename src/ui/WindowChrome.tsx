// 自绘窗口外框：可拖动的标题栏（DragBar）与八方向缩放热区（ResizeEdges），给无边框弹框用。
import { View, type JSX } from "nsh";
import { TitleBar } from "nsh/base";
import type { ResizeEdge } from "nsh/types";

export function DragBar(props: { children?: JSX.Element }) {
  return (
    <TitleBar class="h-10 flex-row items-center gap-1 border-b border-border pl-3 pr-1.5">{props.children}</TitleBar>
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

/** 叠在窗口内容最上层的缩放热区（光标只在热区内变化，描述真实的拖拽） */
export function ResizeEdges() {
  return (
    <>
      {EDGES.map((e) => (
        <View desktop={{ windowResize: e.edge }} class={e.class} style={{ cursor: e.cursor }} />
      ))}
    </>
  );
}
