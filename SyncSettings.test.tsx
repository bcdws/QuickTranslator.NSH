// 只用模拟网络。即使拒绝提示出现，也要核对实际请求没有读写词库。
import { expect, open, test, type App, type OpenOptions } from "nsh/test";

const repo = "me/vocab";
const api = `https://api.github.com/repos/${repo}`;
const contents = `${api}/contents/quick-translator/library.json`;
const info = { full_name: repo, private: true, default_branch: "main", permissions: { push: true } };
const requests = (app: App) => app.requests().filter((request) => request.url.startsWith(api));

async function editSync(network: Exclude<OpenOptions["network"], "live">) {
  const app = await open("./App.tsx", { platform: "windows", clock: {}, network });
  await app.reopen();
  await app.press("id:open-settings");
  await app.press("id:nav-sync");
  await app.type("id:sync-repo", repo);
  await app.type("id:sync-token", "test-token");
  return app;
}

test("同步草稿：输入、切换分区和测试均不触发词库同步，修改分支后需重新测试", async () => {
  const app = await editSync({
    [`GET ${api}`]: { body: info },
    [`GET ${api}/branches/missing`]: { status: 404 },
  });
  await app.press("id:sync-auto");
  await app.press("id:nav-general");
  await app.clock!.fastForward(2000);
  await app.press("id:nav-sync");
  expect(app.value("id:sync-repo")).toBe(repo);
  expect(requests(app).length).toBe(0);
  expect(app.enabled("id:sync-apply")).toBe(false);
  await app.press("id:sync-test");
  await app.waitFor(`text:可以同步到私有仓库 ${repo}`);
  await app.clock!.fastForward(2000);
  expect(requests(app).map((r) => r.url)).toEqual([api]);
  expect(app.enabled("id:sync-apply")).toBe(true);
  await app.type("id:sync-branch", "missing");
  expect(app.count("id:sync-test-result")).toBe(0);
  expect(app.enabled("id:sync-apply")).toBe(false);
  await app.press("id:sync-test");
  await app.waitFor("text:找不到指定分支，请检查分支名称或留空使用默认分支");
  expect(app.enabled("id:sync-apply")).toBe(false);
  await app.press("id:sync-cancel");
  expect(app.value("id:sync-repo")).toBe("");
  expect(app.count("id:sync-now")).toBe(0);
});

test("通过测试后仓库变为公开，自动与手动同步都只检查仓库信息", async () => {
  let isPrivate = true;
  const app = await editSync({
    [`GET ${api}`]: () => ({ body: { ...info, private: isPrivate } }),
    [`GET ${contents}`]: { status: 404 },
    [`PUT ${contents}`]: { status: 201, body: { content: { sha: "unexpected" } } },
  });
  await app.press("id:sync-auto");
  await app.press("id:sync-test");
  await app.waitFor(`text:可以同步到私有仓库 ${repo}`);
  isPrivate = false;
  await app.press("id:sync-apply");
  await app.clock!.fastForward(2000);
  await app.waitUntil(() => app.accessibility("id:sync-status")?.name.includes("公开仓库") ?? false);
  expect(requests(app).map((r) => r.url)).toEqual([api, api]);
  await app.press("id:sync-now");
  await app.waitUntil(() => app.accessibility("id:sync-status")?.name.includes("公开仓库") ?? false);
  expect(requests(app).map((r) => r.url)).toEqual([api, api, api]);
});

test("只读仓库不能应用", async () => {
  const app = await editSync({
    [`GET ${api}`]: { body: { ...info, permissions: { push: false } } },
  });
  await app.press("id:sync-test");
  await app.waitFor("text:Token 只有读取权限，需要 Contents 读写");
  expect(app.enabled("id:sync-apply")).toBe(false);
  expect(requests(app).map((r) => r.url)).toEqual([api]);
});

test("更换 Token 后忽略旧测试的迟到结果", async () => {
  const app = await editSync({ [`GET ${api}`]: { body: info, delay: 3000 } });
  await app.press("id:sync-test");
  expect(requests(app).length).toBe(1);
  await app.type("id:sync-token", "-new");
  await app.clock!.fastForward(4000);
  expect(app.count("id:sync-test-result")).toBe(0);
  expect(app.enabled("id:sync-apply")).toBe(false);
  expect(app.enabled("id:sync-test")).toBe(true);
});

test("断开连接会取消正在读取的词库，迟到的 404 不会触发上传", async () => {
  const app = await editSync({
    [`GET ${api}`]: { body: info },
    [`GET ${contents}`]: { status: 404, delay: 3000 },
  });
  await app.press("id:sync-test");
  await app.waitFor(`text:可以同步到私有仓库 ${repo}`);
  await app.press("id:sync-apply");
  await app.press("id:sync-now");
  await app.waitUntil(() => requests(app).some((r) => r.url === contents));
  app.onDialog(() => "断开");
  await app.press("id:sync-disconnect");
  await app.clock!.fastForward(4000);
  expect(app.count("id:sync-now")).toBe(0);
  expect(requests(app).some((r) => r.method === "PUT")).toBe(false);
});

test("关闭自动同步时取消已经排队的词库变更和定期同步", async () => {
  const app = await editSync({
    [`GET ${api}`]: { body: info },
    [`GET ${contents}`]: { status: 404 },
    [`PUT ${contents}`]: { status: 201, body: { content: { sha: "created" } } },
  });
  await app.press("id:sync-auto");
  await app.press("id:sync-test");
  await app.waitFor(`text:可以同步到私有仓库 ${repo}`);
  await app.press("id:sync-apply");
  await app.clock!.fastForward(2000);
  await app.waitUntil(() => app.accessibility("id:sync-status")?.name.startsWith("上次同步") ?? false);
  const count = requests(app).length;
  await app.type("id:query-input", "example");
  await app.press("id:query-button");
  await app.waitFor("text:第 1 次查询");
  await app.press("id:sync-auto");
  await app.press("id:sync-apply");
  await app.clock!.fastForward(11 * 60_000);
  expect(requests(app).length).toBe(count);
});
