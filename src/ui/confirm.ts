// 确认对话框：系统的 AlertDialog（中文按钮，取消在前），只用于不能撤销的操作。
import { AlertDialog } from "nsh/base";

export async function confirm(opts: {
  title: string;
  description?: string;
  confirmLabel: string;
  destructive?: boolean;
}): Promise<boolean> {
  const { action } = await AlertDialog.show({
    title: opts.title,
    description: opts.description,
    closeOnEscape: true,
    actions: [
      { id: "cancel", label: "取消", role: "cancel" },
      { id: "ok", label: opts.confirmLabel, role: opts.destructive ? "destructive" : "default" },
    ],
  });
  return action === "ok";
}
