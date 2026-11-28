// 轻提示：每个窗口一个 Toaster（ToastManager 管生命周期），从底边滑入，可带一个操作（撤销）。
import { signal, Text, View } from "nsh";
import { Toast, ToastManager, ToastStack, type ToastEntry } from "nsh/base";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";

export interface ToastMessage {
  text: string;
  icon?: IconName;
  tone?: "default" | "destructive";
  action?: { label: string; onPress: () => void };
}

export interface Toaster {
  show(message: ToastMessage, options?: { id?: string; timeout?: number }): string;
  dismiss(id: string): void;
  Host: () => ReturnType<typeof View>;
}

let seq = 0;

export function createToaster(): Toaster {
  const manager = new ToastManager();
  const entries = signal<ToastEntry[]>([]);
  let timer: ReturnType<typeof setInterval> | null = null;
  let paused = false;

  const refresh = () => entries.set(manager.visible(3));
  const tick = () => {
    const r = manager.advance(paused);
    if (r.changed) refresh();
    if (manager.isEmpty() && timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  function show(message: ToastMessage, options?: { id?: string; timeout?: number }) {
    const id = options?.id ?? `t${++seq}`;
    manager.push(id, message, { timeout: options?.timeout ?? 4000 });
    refresh();
    if (!timer) timer = setInterval(tick, 100);
    return id;
  }

  function dismiss(id: string) {
    if (manager.dismiss(id)) refresh();
  }

  function Host() {
    return (
      <View class="absolute bottom-3 left-3 right-3 items-center" style={{ pointerEvents: "box-none" }}>
        <ToastStack
          placement="bottomCenter"
          onExpandedChange={(e) => (paused = e.expanded)}
          onCancel={() => {
            const last = entries().at(-1);
            if (last) dismiss(last.id);
          }}
          class="w-full max-w-sm"
        >
          <Each of={entries()} key={(e) => e.id}>
            {(entry) => {
              const msg = () => entry().value as ToastMessage;
              return (
                <Toast
                  transitionStatus={entry().status}
                  accessibilityLabel={msg().text}
                  onDismissRequest={() => dismiss(entry().id)}
                  class="flex-row items-center gap-2 rounded-(--radius) border border-border bg-popover px-3 py-2 transition duration-240 ease-out motion-reduce:transition-none"
                  startingClass="opacity-0 translate-y-4"
                  endingClass="opacity-0 translate-y-2 duration-180 ease-in"
                >
                  {msg().icon ? (
                    <Icon name={msg().icon!} size="sm" tone={msg().tone === "destructive" ? "destructive" : "muted"} />
                  ) : null}
                  <Text class="flex-1 text-sm text-popover-foreground" style={{ numberOfLines: 2 }}>
                    {msg().text}
                  </Text>
                  {msg().action ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      label={msg().action!.label}
                      onPress={() => {
                        msg().action!.onPress();
                        dismiss(entry().id);
                      }}
                    />
                  ) : null}
                </Toast>
              );
            }}
          </Each>
        </ToastStack>
      </View>
    );
  }

  return { show, dismiss, Host };
}
