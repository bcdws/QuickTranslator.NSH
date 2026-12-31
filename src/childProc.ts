// 常驻助手进程的公共部分：helper.exe（取词）和 shot.exe（截图）都由这里写盘、启动、读事件、崩溃后重启。
// 链路：asset:/ 里的 exe → 写到 ${dataDir} → cmd.exe /c 启动（execute 白名单只有 cmd.exe，cwd 默认 dataDir）。
// 协议：stdout 每行一个 JSON 事件，stdin 每行一条命令，"quit" 退出。
import { run, spawn, type ChildProcess } from "process";
import { readFile, writeFile } from "fs/promises";
import { log, textInfo } from "./log";
import { errorText } from "./util";

export type ChildEvent = Record<string, unknown>;
export const str = (v: unknown) => (typeof v === "string" ? v : undefined);
export const num = (v: unknown) => (typeof v === "number" ? v : undefined);

/** 能原样写进日志的字段；取到的文字只记长度和类型，窗口标题、坐标等其他字段一律不记 */
const LOGGED = ["source", "reason", "ok", "found", "ms", "port", "hotkey", "action", "w", "h", "message", "stack", "ocrError"];
const LOGGED_AS_INFO = ["text", "paragraph", "previous"];

export async function assetBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch asset failed: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

export function createChild(options: {
  scope: "helper" | "shot";
  exe: string;
  url: string;
  /** 每次启动时现取，拿到的总是最新设置 */
  args: () => string[];
  onEvent: (evt: ChildEvent) => void;
  /** 启动前要准备的其他文件 */
  prepare?: () => Promise<void>;
  /** 进程没了：主动停止或崩溃 */
  onDown?: () => void;
}) {
  const { scope, exe } = options;
  let current: ChildProcess | null = null;
  /** 每次启动、停止都加一：排队中的启动、迟到的重启据此作废 */
  let seq = 0;
  /** 写盘和启动排成一队：同一时刻只有一个在写 exe */
  let chain: Promise<void> = Promise.resolve();
  let crashes: number[] = [];
  const queue = (job: () => Promise<void>) => (chain = chain.catch(() => {}).then(job));

  /** 写文件；失败几乎总是旧进程还占着（升级后第一次启动），清掉残留再写一次 */
  async function overwrite(name: string, write: () => Promise<void>) {
    try {
      await write();
    } catch (e) {
      log(scope, "write-failed", { name, error: errorText(e) });
      await run("cmd.exe", ["/c", "taskkill", "/IM", exe, "/F"], { timeoutMs: 8000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, 400)); // 等系统释放文件句柄
      await write();
    }
  }

  async function ensureBinary() {
    const bytes = await assetBytes(options.url);
    const existing = await readFile(exe).catch(() => null);
    // 内容没变就不碰文件：正在跑的旧进程锁着它也无所谓
    if (existing?.length === bytes.length && existing.every((b, i) => b === bytes[i])) return;
    await overwrite(exe, () => writeFile(exe, bytes));
  }

  function read(child: ChildProcess, line: string) {
    const text = line.trim();
    if (current !== child || !text) return;
    let evt: ChildEvent;
    try {
      evt = JSON.parse(text) as ChildEvent;
    } catch {
      return log(scope, "stdout-non-json", { length: text.length }); // cmd 的回显等
    }
    const data: Record<string, string | number | boolean> = {};
    for (const k of LOGGED) if (evt[k] !== undefined) data[k] = evt[k] as string;
    for (const k of LOGGED_AS_INFO) if (typeof evt[k] === "string") data[k] = textInfo(evt[k] as string);
    log(scope, String((evt.event === "shot" && evt.state) || evt.event || "unknown"), data);
    options.onEvent(evt);
  }

  function exited(child: ChildProcess) {
    if (current !== child) return log(scope, "exit", { expected: true });
    current = null;
    options.onDown?.();
    // 意外退出：自动重启，1 分钟内最多 5 次，防崩溃循环
    const now = Date.now();
    crashes = [...crashes.filter((t) => now - t < 60_000), now];
    if (crashes.length > 5) return log(scope, "give-up", { crashesInMinute: crashes.length });
    log(scope, "exit", { expected: false, restartInMs: 1000 });
    const mine = seq;
    setTimeout(() => {
      if (mine === seq) start();
    }, 1000);
  }

  function start() {
    stop();
    const mine = seq;
    void queue(async () => {
      await ensureBinary();
      await options.prepare?.();
      if (mine !== seq) return; // 期间又重启或停止了：让最新的一次接管
      const args = options.args();
      const child = spawn("cmd.exe", ["/c", exe, ...args], { lines: true, stdin: "pipe" });
      current = child;
      child.on("stdout", (line: string) => read(child, line));
      child.on("stderr", (line: string) => {
        if (line.trim()) log(scope, "stderr", { line: line.trim() });
      });
      child.on("exit", () => exited(child));
      log(scope, "started", { args: args.join(" ") });
    }).catch((e: unknown) => {
      if (mine === seq) log(scope, "start-failed", { error: errorText(e) });
    });
  }

  function stop() {
    seq++;
    options.onDown?.();
    const child = current;
    if (!child) return;
    current = null;
    try {
      child.write("quit\n");
    } catch {
      /* 已退出 */
    }
    try {
      child.kill();
    } catch {
      /* 已退出 */
    }
    child.dispose();
  }

  /** 写一条命令；没在跑或写不进去返回 false */
  function send(line: string): boolean {
    if (!current) return false;
    try {
      current.write(line + "\n");
      return true;
    } catch (e) {
      log(scope, "write-failed", { error: errorText(e) });
      return false;
    }
  }

  return {
    start,
    stop,
    send,
    overwrite,
    running: () => !!current,
    /** 让它把刚打开的窗口切到前台：主程序在后台时，Windows 的前台锁常常不让它激活新窗口 */
    focus: (title: string) => {
      if (!send(`focus ${encodeURIComponent(title)}`)) log(scope, "focus-skipped");
    },
    /** 排在写盘、启动之后单独跑一次（不影响常驻进程） */
    runOnce: async (args: string[], timeoutMs: number) => {
      await queue(ensureBinary);
      return run("cmd.exe", ["/c", exe, ...args], { timeoutMs });
    },
  };
}
