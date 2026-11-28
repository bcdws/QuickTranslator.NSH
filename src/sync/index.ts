// 同步控制：读取仓库 → 与本机合并 → 写回本机与仓库（内容不变时不提交）。
// 自动同步：启动时、本机收藏 / 查词变化后 15 秒、每 10 分钟；同一时刻只跑一次。
import { computed, effect, signal, untracked } from "nsh";
import { settings } from "../settings";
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

const target = computed<SyncTarget | null>(() => {
  const s = settings().sync;
  return parseRepo(s.repo) && s.token ? { repo: s.repo, token: s.token, branch: s.branch } : null;
});
export const syncConfigured = () => !!target();

let running: Promise<void> | null = null;

/** 立即同步一次（正在同步时等它完成） */
export function syncNow(): Promise<void> {
  if (running) return running;
  const t = untracked(target);
  if (!t) {
    status.set({ state: "off" });
    return Promise.resolve();
  }
  running = run(t).finally(() => (running = null));
  return running;
}

async function run(t: SyncTarget): Promise<void> {
  status.set({ state: "syncing" });
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const remote = await readRemote(t);
      const local = librarySnapshot();
      const merged = remote ? mergeLibraries(local, remote.data) : mergeLibraries(local, local);
      if (!sameLibrary(merged, local)) applySyncedLibrary(merged);
      const needUpload = !remote || !sameLibrary(merged, remote.data);
      if (needUpload) {
        try {
          await writeRemote(t, merged, remote?.sha, `同步收藏（${merged.stars.length} 个）`);
        } catch (e) {
          if (e instanceof SyncError && e.status === 409) continue; // 别处刚改过：重新读取合并
          throw e;
        }
      }
      status.set({ state: "ok", at: Date.now(), stars: merged.stars.length, uploaded: needUpload });
      return;
    }
    throw new SyncError("多台电脑同时在同步，稍后再试");
  } catch (e) {
    status.set({ state: "error", at: Date.now(), message: String((e as Error)?.message ?? e) });
  }
}

/** 测试连接：仓库存在、私有、可写 */
export function testSyncTarget(): Promise<string> {
  const t = untracked(target);
  if (!t) return Promise.reject(new SyncError("请填写仓库和 Token"));
  return checkRepo(t).then((r) => r.fullName);
}

export function startAutoSync(): void {
  // 仓库或 Token 改了：重新同步（输入停下 1.5 秒后）
  let configTimer: ReturnType<typeof setTimeout> | null = null;
  // 只在同步相关设置变化时触发（其他设置改动不重新同步）
  const configKey = computed(() => JSON.stringify([target(), settings().sync.auto]));
  effect(() => {
    void configKey();
    const t = untracked(target);
    const auto = untracked(() => settings().sync.auto);
    if (configTimer) clearTimeout(configTimer);
    if (!t) {
      untracked(() => status.set({ state: "off" }));
      return;
    }
    if (auto && libraryLoaded()) configTimer = setTimeout(() => void syncNow(), 1500);
  });
  // 本机有改动：15 秒内的连续改动合并成一次
  let changeTimer: ReturnType<typeof setTimeout> | null = null;
  let first = true;
  effect(() => {
    libraryRevision();
    if (first) {
      first = false;
      return;
    }
    if (!untracked(() => settings().sync.auto && syncConfigured())) return;
    if (changeTimer) clearTimeout(changeTimer);
    changeTimer = setTimeout(() => void syncNow(), 15_000);
  });
  setInterval(() => {
    if (untracked(() => settings().sync.auto && syncConfigured())) void syncNow();
  }, 10 * 60_000);
}
