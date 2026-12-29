// 同步控制：读取仓库 → 与本机合并 → 写回本机与仓库（内容不变时不提交）。
// 自动同步：启动时、本机收藏 / 查词变化后 15 秒、每 10 分钟；同一时刻只跑一次。
import { computed, effect, signal, untracked } from "nsh";
import { settings, type SyncSettings } from "../settings";
import { applySyncedLibrary, libraryLoaded, libraryRevision, librarySnapshot } from "../store/library";
import { mergeLibraries, sameLibrary } from "./merge";
import { checkRepo, parseRepo, readRemote, SyncError, writeRemote, type SyncTarget } from "./github";

export type SyncStatus =
  | { state: "off" }
  | { state: "syncing" }
  | { state: "ok"; at: number; stars: number; uploaded: boolean }
  | { state: "error"; at: number; message: string };

const status = signal<SyncStatus>({ state: "off" });
export const syncStatus = () => status();

export function sameTarget(a: SyncTarget, b: SyncTarget): boolean {
  return a.repo === b.repo && a.token === b.token && a.branch === b.branch;
}

// 同一份生效的配置沿用同一个对象。其他设置变化、延迟落盘都不会打断同步。
const target = computed<SyncSettings | null>((previous) => {
  const s = settings().sync;
  if (!parseRepo(s.repo) || !s.token) return null;
  return previous && sameTarget(previous, s) && previous.auto === s.auto ? previous : s;
});
export const syncConfigured = () => !!target();

let running: { target: SyncSettings; controller: AbortController; task: Promise<void> } | null = null;

/** 立即同步一次（正在同步时等它完成） */
export function syncNow(): Promise<void> {
  const t = untracked(target);
  if (running && running.target === t) return running.task;
  running?.controller.abort();
  if (!t) {
    status.set({ state: "off" });
    return Promise.resolve();
  }
  const controller = new AbortController();
  const task = run(t, controller.signal).finally(() => {
    if (running?.controller === controller) running = null;
  });
  running = { target: t, controller, task };
  return task;
}

async function run(t: SyncSettings, signal: AbortSignal): Promise<void> {
  const current = () => !signal.aborted && untracked(target) === t;
  status.set({ state: "syncing" });
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      // 仓库可能在测试连接之后改为公开。手动、自动和冲突重试都先验证，再读写词库。
      await checkRepo(t, signal);
      if (!current()) return;
      const remote = await readRemote(t, signal);
      if (!current()) return;
      const local = librarySnapshot();
      const merged = remote ? mergeLibraries(local, remote.data) : mergeLibraries(local, local);
      if (!sameLibrary(merged, local)) applySyncedLibrary(merged);
      const needUpload = !remote || !sameLibrary(merged, remote.data);
      if (needUpload) {
        try {
          await writeRemote(t, merged, remote?.sha, `同步收藏（${merged.stars.length} 个）`, signal);
        } catch (e) {
          if (!current()) return;
          if (e instanceof SyncError && e.status === 409) continue; // 别处刚改过：重新读取合并
          throw e;
        }
      }
      if (!current()) return;
      status.set({ state: "ok", at: Date.now(), stars: merged.stars.length, uploaded: needUpload });
      return;
    }
    throw new SyncError("多台电脑同时在同步，稍后再试");
  } catch (e) {
    if (!current()) return;
    status.set({ state: "error", at: Date.now(), message: String((e as Error)?.message ?? e) });
  }
}

/** 测试连接：仓库存在、私有、可写 */
export function testSyncTarget(t: SyncTarget, signal: AbortSignal): Promise<string> {
  return checkRepo(t, signal).then((r) => r.fullName);
}

export function startAutoSync(): void {
  // 定时任务只属于应用时的目标。断开或更换目标后，迟到的回调也不能操作新仓库。
  const autoSync = (t: SyncSettings) => {
    if (t === untracked(target) && t.auto) void syncNow();
  };
  effect(() => {
    const t = target();
    if (running && running.target !== t) {
      running.controller.abort();
      running = null;
    }
    if (!running) status.set({ state: "off" });
    if (!t?.auto || !libraryLoaded()) return;
    const startup = setTimeout(() => autoSync(t), 1500);
    const periodic = setInterval(() => autoSync(t), 10 * 60_000);
    return () => {
      clearTimeout(startup);
      clearInterval(periodic);
    };
  });
  // 本机的连续改动合并成一次。切换自动同步或目标也会清除排队中的定时器。
  let previous = untracked(libraryRevision);
  effect(() => {
    const t = target();
    const revision = libraryRevision();
    if (revision === previous) return;
    previous = revision;
    if (!t?.auto) return;
    const change = setTimeout(() => autoSync(t), 15_000);
    return () => clearTimeout(change);
  });
}
