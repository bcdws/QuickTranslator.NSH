// ---------- 截图快捷键：设置里按下组合键录制，shot.exe 用 RegisterHotKey 注册（ParseHotkey 认的写法） ----------

const HOTKEY_MODS = ["ctrl", "alt", "shift", "win"] as const;
type HotkeyMod = (typeof HOTKEY_MODS)[number];
const MOD_ALIAS: Record<string, HotkeyMod> = { ctrl: "ctrl", control: "ctrl", alt: "alt", shift: "shift", win: "win", meta: "win", super: "win" };
const KEY_ALIAS: Record<string, string> = { "`": "backquote", backquote: "backquote", prtsc: "printscreen", print: "printscreen", printscreen: "printscreen", space: "space" };

/** 字母、数字、空格、反引号单独按会挡住打字：至少要带 Ctrl / Alt / Win；F1–F24、PrintScreen 可以单独用 */
function needsModifier(key: string): boolean {
  return !isFunctionKey(key) && key !== "printscreen";
}

/** f1 … f24 */
function isFunctionKey(key: string): boolean {
  return /^f([1-9]|1[0-9]|2[0-4])$/.test(key);
}

function canonicalKey(part: string): string | null {
  if (/^[a-z0-9]$/.test(part) || isFunctionKey(part)) return part;
  return KEY_ALIAS[part] ?? null;
}

/** 规范成「修饰键（ctrl、alt、shift、win 的顺序）+ 键」，如 "Alt+W" → "alt+w"；"none" 不注册；写法不对返回 null */
export function normalizeHotkey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim().toLowerCase();
  if (text === "none") return "none";
  const mods = new Set<HotkeyMod>();
  let key = "";
  for (const part of text.split("+").map((p) => p.trim())) {
    if (!part) return null;
    const mod = MOD_ALIAS[part];
    if (mod) {
      mods.add(mod);
      continue;
    }
    const k = canonicalKey(part);
    if (!k || key) return null;
    key = k;
  }
  if (!key) return null;
  if (needsModifier(key) && !mods.has("ctrl") && !mods.has("alt") && !mods.has("win")) return null;
  return [...HOTKEY_MODS.filter((m) => mods.has(m)), key].join("+");
}

const SHIFTED_DIGIT: Record<string, string> = { "!": "1", "@": "2", "#": "3", $: "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0" };

/** 设置页录制：一次按键 → 快捷键；只按了修饰键返回 null（继续等）；不能用的组合给出原因 */
export function hotkeyFromKey(e: {
  key: string;
  code: string;
  modifiers: { control: boolean; alt: boolean; shift: boolean; platform: boolean };
}): { hotkey: string } | { error: string } | null {
  const code = e.code || "";
  if (/^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/.test(code) || ["Control", "Alt", "Shift", "Meta", "OS"].includes(e.key)) return null;
  let key: string | null = null;
  let m: RegExpMatchArray | null;
  if ((m = code.match(/^Key([A-Z])$/))) key = m[1].toLowerCase();
  else if ((m = code.match(/^Digit([0-9])$/))) key = m[1];
  else if (isFunctionKey(code.toLowerCase())) key = code.toLowerCase();
  else if (code === "PrintScreen") key = "printscreen";
  else if (code === "Space") key = "space";
  else if (code === "Backquote") key = "backquote";
  else if (!code) {
    // 没有物理键码（Windows 宿主、合成输入）：按 key 认；按住 Shift 时数字键报的是符号（美式键盘），换回数字
    const k = e.key === " " ? "space" : e.key === "~" ? "backquote" : (SHIFTED_DIGIT[e.key] ?? e.key.toLowerCase());
    key = canonicalKey(k);
  }
  if (!key) return { error: "这个键不能用作快捷键，请用字母、数字或 F1–F24" };
  const parts: string[] = [];
  if (e.modifiers.control) parts.push("ctrl");
  if (e.modifiers.alt) parts.push("alt");
  if (e.modifiers.shift) parts.push("shift");
  if (e.modifiers.platform) parts.push("win");
  const hotkey = normalizeHotkey([...parts, key].join("+"));
  return hotkey ? { hotkey } : { error: "请同时按住 Ctrl、Alt 或 Win（F1–F24 可以单独用）" };
}

const KEY_LABEL: Record<string, string> = { ctrl: "Ctrl", alt: "Alt", shift: "Shift", win: "Win", printscreen: "PrintScreen", space: "Space", backquote: "`" };

/** "ctrl+alt+a" → "Ctrl + Alt + A"；"none" → "不使用" */
export function formatHotkey(hotkey: string): string {
  if (hotkey === "none") return "不使用";
  return hotkey
    .split("+")
    .map((p) => KEY_LABEL[p] ?? p.toUpperCase())
    .join(" + ");
}

/** 托盘菜单上显示的快捷键（NSH 菜单的写法）；Win 组合与特殊键不显示 */
export function menuShortcut(hotkey: string): string | undefined {
  const parts = hotkey.split("+");
  const key = parts[parts.length - 1];
  if (hotkey === "none" || parts.includes("win") || !(/^[a-z0-9]$/.test(key) || isFunctionKey(key))) return undefined;
  return hotkey;
}
