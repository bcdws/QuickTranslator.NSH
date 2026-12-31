// 词库持久化回归测试（对应线上风险：读 library.json 失败后被当成空词库，下一次保存整份覆盖用户收藏）
// 根因同设置丢失：nsh.json 的 capabilities.fs 只授予 write 时读会被拒；旧实现 catch 掉所有读错误后
// 仍照常保存，于是空词库（或同步合并结果）把磁盘上的收藏、查词记录全部盖掉。
// 约定：
//   1. 读失败时绝不写盘（用户这次新收藏也不保存，宁可少存也不能覆盖）
//   2. 读到已有词库时按文件内容加载
//   3. 文件损坏时不直接覆盖，第一次写盘前先备份成 library.json.bak
// 退出前 flush（App.tsx 的 quit 监听）在无头引擎里跑不完：quit 一开始，宿主就不再应答 fs 调用
// （实测日志 `[library] 保存失败：host.call("fs/promises#mkdir"): the embedding app did not answer`），
// 所以这里不断言退出路径；真实桌面由 NSH 等待 quit 监听返回的 promise（最多 200ms）。
import { expect, open, test } from "nsh/test";

const LIB = "library.json";
const norm = (path: string) => path.replace(/\\/g, "/");

type Write = { path: string; text: string };

/** 只拦 fs/promises：library.json 按 initial 返回（字符串或抛错），其他文件（settings.json 等）一律 ENOENT。 */
function stubFs(initial: string | Error) {
  const writes: Write[] = [];
  const modules = {
    process: { dataDir: "C:/nsh-test-data" },
    "fs/promises": {
      readFile: (path: string) => {
        if (norm(path).endsWith(LIB)) {
          if (initial instanceof Error) throw initial;
          return initial;
        }
        throw Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });
      },
      writeFile: (path: string, text: string) => {
        writes.push({ path: norm(path), text: String(text) });
      },
      mkdir: () => undefined,
    },
  };
  return { writes, modules };
}

const libWrites = (writes: Write[]) => writes.filter((w) => w.path.endsWith(LIB));
const lastLib = (writes: Write[]) => {
  const all = libWrites(writes);
  return all.length ? (JSON.parse(all.at(-1)!.text) as { stars: { word: string }[] }) : null;
};

async function launch(modules: ReturnType<typeof stubFs>["modules"]) {
  const app = await open("./App.tsx", { platform: "windows", modules });
  await app.reopen();
  return app;
}

/** 和用户一样：在查词页输入、查询、点星标收藏 */
async function star(app: Awaited<ReturnType<typeof launch>>, word: string) {
  await app.press("role:tab[查词]");
  await app.type("id:query-input", word);
  await app.press("id:query-button");
  await app.waitFor("id:star-button");
  await app.press("id:star-button");
  await app.waitFor("role:button[取消收藏]");
}

const apple = {
  word: "apple",
  pronounce: "",
  explain: "苹果",
  termType: "word",
  context: "",
  title: "",
  url: "",
  examples: "",
  createdAt: 1,
  updatedAt: 1,
  mastered: false,
  review: null,
};

const EMPTY = JSON.stringify({ version: 1, stars: [], lookups: [], reviewDays: {}, deleted: {} });

test("读词库被拒时不写盘，并在收藏页提示这次改动不会保存", async () => {
  const denied = Object.assign(new Error("filesystem read is not granted by capabilities.fs.read"), {
    code: "ERR_ACCESS_DENIED",
  });
  const { writes, modules } = stubFs(denied);
  const app = await launch(modules);
  await star(app, "banana");
  await app.wait(900);
  expect(libWrites(writes).length).toBe(0);

  await app.press("role:tab[收藏 1]");
  await app.waitFor("id:library-load-error");
});

test("已有词库会加载；再次收藏后写盘不丢原有收藏", async () => {
  const { writes, modules } = stubFs(JSON.stringify({ version: 1, stars: [apple], lookups: [], reviewDays: {}, deleted: {} }));
  const app = await launch(modules);
  await app.press("role:tab[收藏 1]");
  await app.waitFor("id:star-row-apple");

  await star(app, "banana");
  await app.waitUntil(() => !!lastLib(writes)?.stars.some((s) => s.word === "banana"));
  const saved = lastLib(writes);
  expect(saved).toBeTruthy();
  const words = saved!.stars.map((s) => s.word).sort();
  expect(words).toEqual(["apple", "banana"]);
});

test("词库文件损坏：启动不覆盖，收藏时先备份 .bak 再写新文件", async () => {
  const broken = '{ "stars": [ { "word": "apple" ';
  const { writes, modules } = stubFs(broken);
  const app = await launch(modules);
  await app.wait(800);
  expect(libWrites(writes).length).toBe(0);

  await star(app, "banana");
  await app.waitUntil(() => !!lastLib(writes)?.stars.some((s) => s.word === "banana"));

  const bak = writes.find((w) => w.path.endsWith("library.json.bak"));
  expect(bak?.text).toBe(broken);
  const saved = lastLib(writes);
  expect(saved!.stars.map((s) => s.word)).toEqual(["banana"]);
});

test("删除收藏 500ms 后落盘，记录进 deleted", async () => {
  const { writes, modules } = stubFs(JSON.stringify({ version: 1, stars: [apple], lookups: [], reviewDays: {}, deleted: {} }));
  const app = await launch(modules);
  await app.press("role:tab[收藏 1]");
  await app.waitFor("id:star-row-apple");
  await app.press("id:star-row-apple");
  await app.keyboard.press("delete");
  await app.waitFor("id:star-row-apple", { state: "gone" });
  await app.waitUntil(() => lastLib(writes)?.stars.length === 0);
  const saved = lastLib(writes) as unknown as { stars: { word: string }[]; deleted: Record<string, number> };
  expect(saved).toBeTruthy();
  expect(saved.stars.length).toBe(0);
  expect(typeof saved.deleted.apple).toBe("number");
});
