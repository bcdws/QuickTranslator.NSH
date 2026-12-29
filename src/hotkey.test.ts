// 截图快捷键：设置值规范化、录制时按键 → 快捷键、显示文字、托盘菜单的写法。
import { expect, test } from "nsh/test";
import { formatHotkey, hotkeyFromKey, menuShortcut, normalizeHotkey } from "./settings";
import { createHotkeyRegistration } from "./shotProc";

const mods = (m: Partial<{ control: boolean; alt: boolean; shift: boolean; platform: boolean }> = {}) => ({
  control: false,
  alt: false,
  shift: false,
  platform: false,
  ...m,
});

test("快捷键规范化：修饰键按 ctrl/alt/shift/win 排序、别名统一；字母数字必须带 Ctrl/Alt/Win；写错返回 null", () => {
  expect(normalizeHotkey("Alt+W")).toBe("alt+w");
  expect(normalizeHotkey("shift+control+a")).toBe("ctrl+shift+a");
  expect(normalizeHotkey("meta+1")).toBe("win+1");
  expect(normalizeHotkey("F1")).toBe("f1");
  expect(normalizeHotkey("shift+prtsc")).toBe("shift+printscreen");
  expect(normalizeHotkey("ctrl+`")).toBe("ctrl+backquote");
  expect(normalizeHotkey("none")).toBe("none");
  expect(normalizeHotkey("w")).toBe(null);
  expect(normalizeHotkey("shift+w")).toBe(null);
  expect(normalizeHotkey("ctrl+f25")).toBe(null);
  expect(normalizeHotkey("ctrl+a+b")).toBe(null);
  expect(normalizeHotkey("ctrl+")).toBe(null);
  expect(normalizeHotkey(42)).toBe(null);
});

test("录制：物理键码 + 修饰键 → 快捷键；只按修饰键继续等；不能用的键给原因", () => {
  expect(hotkeyFromKey({ key: "w", code: "KeyW", modifiers: mods({ alt: true }) })).toEqual({ hotkey: "alt+w" });
  expect(hotkeyFromKey({ key: "!", code: "Digit1", modifiers: mods({ control: true, shift: true }) })).toEqual({ hotkey: "ctrl+shift+1" });
  expect(hotkeyFromKey({ key: "F5", code: "F5", modifiers: mods() })).toEqual({ hotkey: "f5" });
  expect(hotkeyFromKey({ key: "PrintScreen", code: "PrintScreen", modifiers: mods() })).toEqual({ hotkey: "printscreen" });
  expect(hotkeyFromKey({ key: "Alt", code: "AltLeft", modifiers: mods({ alt: true }) })).toBe(null);
  expect(hotkeyFromKey({ key: "Control", code: "", modifiers: mods({ control: true }) })).toBe(null);
  expect("error" in (hotkeyFromKey({ key: "w", code: "KeyW", modifiers: mods() }) ?? {})).toBe(true);
  expect("error" in (hotkeyFromKey({ key: "Enter", code: "Enter", modifiers: mods({ alt: true }) }) ?? {})).toBe(true);
  // 合成输入没有物理键码：按 key 认
  expect(hotkeyFromKey({ key: "Q", code: "", modifiers: mods({ control: true, alt: true }) })).toEqual({ hotkey: "ctrl+alt+q" });
  // Windows 宿主的 code 是空的：Shift+数字报符号，换回数字
  expect(hotkeyFromKey({ key: "@", code: "", modifiers: mods({ control: true, shift: true }) })).toEqual({ hotkey: "ctrl+shift+2" });
  expect(hotkeyFromKey({ key: "F12", code: "", modifiers: mods() })).toEqual({ hotkey: "f12" });
});

test("显示与托盘：Ctrl + Alt + A；不使用；Win 组合和特殊键不放进托盘菜单", () => {
  expect(formatHotkey("ctrl+alt+a")).toBe("Ctrl + Alt + A");
  expect(formatHotkey("shift+printscreen")).toBe("Shift + PrintScreen");
  expect(formatHotkey("none")).toBe("不使用");
  expect(menuShortcut("alt+w")).toBe("alt+w");
  expect(menuShortcut("ctrl+f1")).toBe("ctrl+f1");
  expect(menuShortcut("win+s")).toBe(undefined);
  expect(menuShortcut("printscreen")).toBe(undefined);
  expect(menuShortcut("none")).toBe(undefined);
});

test("新快捷键注册失败恢复原键，取消后的迟到回执不生效，重试成功才写入", () => {
  let saved = "alt+w";
  const registration = createHotkeyRegistration(() => saved, (key) => { saved = key; }, () => true);
  const messages: string[] = [];
  const enter = () => {
    registration.begin();
    expect(registration.active()).toBe("none");
    registration.register("ctrl+f6", (error) => messages.push(error));
    expect(registration.active()).toBe("ctrl+f6");
    expect(saved).toBe("alt+w");
    return registration.request();
  };

  const first = enter();
  registration.receive({ request: first, hotkey: "ctrl+f6", ok: false });
  expect(messages[0]).toContain("无法注册");
  expect(registration.active()).toBe("alt+w");
  expect(registration.recording()).toBe(false);

  const cancelled = enter();
  registration.cancel();
  expect(registration.active()).toBe("alt+w");
  const retry = enter();
  registration.receive({ request: cancelled, hotkey: "ctrl+f6", ok: true });
  registration.receive({ request: retry, hotkey: "ctrl+f7", ok: true });
  expect(saved).toBe("alt+w");
  expect(messages.length).toBe(1);
  registration.receive({ request: retry, hotkey: "ctrl+f6", ok: true });
  expect(saved).toBe("ctrl+f6");
  expect(messages[1]).toBe("");
  expect(registration.recording()).toBe(false);
});

test("截图助手中断或未就绪时退出录制并保留原配置", () => {
  let saved = "alt+w";
  let connected = true;
  const registration = createHotkeyRegistration(() => saved, (key) => { saved = key; }, () => connected);
  const errors: string[] = [];
  registration.begin();
  registration.register("ctrl+f8", (error) => errors.push(error));
  connected = false;
  registration.disconnected();
  expect(registration.active()).toBe("alt+w");
  expect(errors[0]).toContain("已断开");
  registration.begin();
  registration.register("ctrl+f9", (error) => errors.push(error));
  expect(registration.recording()).toBe(false);
  expect(errors[1]).toContain("尚未就绪");
  expect(saved).toBe("alt+w");
});
