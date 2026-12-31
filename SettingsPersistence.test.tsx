import { expect, open, test } from "nsh/test";
import { readSettings } from "./src/settings/schema";

const SETTINGS_FILE = "settings.json";
const norm = (path: string) => path.replace(/\\/g, "/");
// 不用字面量，免得测试源码里出现像密钥的串
const DUMMY_KEY = "sk-" + "test-123";

test("旧版空仓库不自动开启同步，保留已有连接的自动同步偏好", () => {
  const connected = { repo: "me/words", token: "dummy" };
  expect(readSettings({ sync: { repo: "", token: "", auto: true } }).sync.auto).toBe(false);
  expect(readSettings({ sync: { ...connected, auto: true } }).sync.auto).toBe(true);
  expect(readSettings({ sync: { ...connected, auto: false } }).sync.auto).toBe(false);
  expect(readSettings({ sync: connected }).sync.auto).toBe(true);
});

type Write = { path: string; text: string };

/** 无头引擎没有数据目录，用虚拟路径和文件系统记录每次写入和备份。 */
function stubFs(initial: string | Error) {
  const writes: Write[] = [];
  const state = { initial, failWrite: false, failBackup: false };
  const modules = {
    process: { dataDir: "C:/nsh-test-data" },
    "fs/promises": {
      readFile: (path: string) => {
        if (norm(path).endsWith(SETTINGS_FILE)) {
          if (state.initial instanceof Error) throw state.initial;
          return state.initial;
        }
        throw Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });
      },
      writeFile: (path: string, text: string) => {
        if (state.failWrite && norm(path).endsWith(SETTINGS_FILE)) throw new Error("disk full");
        writes.push({ path: norm(path), text: String(text) });
      },
      rename: (from: string, to: string) => {
        if (state.failBackup || !norm(from).endsWith(SETTINGS_FILE)) throw new Error("access denied");
        writes.push({ path: norm(to), text: String(state.initial) });
      },
      mkdir: () => undefined,
    },
  };
  return { writes, modules, state };
}

const settingsWrites = (writes: Write[]) => writes.filter((w) => w.path.endsWith(SETTINGS_FILE));

/** 和用户一样：程序驻留托盘，从托盘唤起主窗口 */
async function launch(modules: ReturnType<typeof stubFs>["modules"]) {
  const app = await open("./App.tsx", { platform: "windows", modules });
  await app.reopen();
  return app;
}

test("读设置被拒（ERR_ACCESS_DENIED）时不覆盖磁盘上的文件", async () => {
  const denied = Object.assign(new Error("filesystem read is not granted by capabilities.fs.read"), {
    code: "ERR_ACCESS_DENIED",
  });
  const { writes, modules } = stubFs(denied);
  const app = await launch(modules);
  await app.wait(600); // 给旧实现里“写默认值”的路径留出时间
  expect(settingsWrites(writes).length).toBe(0);
});

test("已有设置会加载：模型、端点、密钥都在", async () => {
  const { modules } = stubFs(
    JSON.stringify({ ai: { endpoint: "https://ai.example.com/v1", apiKey: DUMMY_KEY, model: "persist-me" } }),
  );
  const app = await launch(modules);
  await app.press("id:open-settings");
  await app.press("id:nav-ai");
  await app.waitFor("id:model-input");
  expect(app.value("id:model-input")).toBe("persist-me");
  expect(app.value("id:endpoint-input")).toBe("https://ai.example.com/v1");
  expect(app.value("id:apikey-input")).toBe(DUMMY_KEY);
});

test("文件不存在才算第一次运行，并写出默认设置", async () => {
  const { writes, modules } = stubFs(
    Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" }),
  );
  const app = await launch(modules);
  await app.waitUntil(() => settingsWrites(writes).length > 0);
  await app.wait(600); // 只写一次，不会再写
  const saved = settingsWrites(writes);
  expect(saved.length).toBe(1);
  expect(JSON.parse(saved[0].text).ai.model).toBe("kimi-latest-8k");
});

test("输入模型草稿不写入，应用后才保存", async () => {
  const { writes, modules } = stubFs(
    Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" }),
  );
  const app = await launch(modules);
  await app.press("id:open-settings");
  await app.press("id:nav-ai");
  await app.clear("id:endpoint-input");
  await app.clear("id:apikey-input").catch(() => {});
  await app.clear("id:model-input");
  await app.type("id:endpoint-input", "https://ai.example.com/v1");
  await app.type("id:apikey-input", DUMMY_KEY);
  await app.type("id:model-input", "test-model");
  await app.wait(500);
  expect(settingsWrites(writes).length).toBe(1);
  await app.press("id:ai-apply");
  await app.waitUntil(() => settingsWrites(writes).length > 1); // 防抖后才写盘，机器忙时会更久
  const last = settingsWrites(writes).at(-1);
  expect(last).toBeTruthy();
  const saved = JSON.parse(last!.text);
  expect(saved.ai.endpoint).toBe("https://ai.example.com/v1");
  expect(saved.ai.apiKey).toBe(DUMMY_KEY);
  expect(saved.ai.model).toBe("test-model");
});

test("读取失败后保护原文件，重试成功加载原配置", async () => {
  const { writes, modules, state } = stubFs(new Error("access denied"));
  const app = await launch(modules);
  await app.press("id:open-settings");
  await app.waitFor("id:settings-read-error");
  expect(app.count("id:review-reminder")).toBe(0);
  await app.press("id:settings-reload");
  expect(settingsWrites(writes).length).toBe(0);
  state.initial = JSON.stringify({ ai: { model: "saved-model", apiKey: DUMMY_KEY } });
  await app.press("id:settings-reload");
  await app.press("id:nav-ai");
  expect(app.value("id:model-input")).toBe("saved-model");
  expect(app.value("id:apikey-input")).toBe(DUMMY_KEY);
  expect(settingsWrites(writes).length).toBe(0);
});

test("损坏配置必须先确认重建，备份失败不覆盖，成功才写入新设置", async () => {
  const broken = '{ "ai": { "model": "old-model" ';
  const { writes, modules, state } = stubFs(broken);
  const app = await launch(modules);
  await app.press("id:open-settings");
  await app.waitFor("id:settings-read-error");
  app.onDialog(() => "取消");
  await app.press("id:settings-rebuild");
  expect(settingsWrites(writes).length).toBe(0);
  state.failBackup = true;
  app.onDialog(() => "备份并重建");
  await app.press("id:settings-rebuild");
  await app.waitUntil(() => app.accessibility("id:settings-read-error")?.name.includes("无法备份") ?? false);
  expect(settingsWrites(writes).length).toBe(0);
  state.failBackup = false;
  await app.press("id:settings-rebuild");
  await app.waitFor("id:review-reminder");
  const changes = writes.filter((w) => w.path.includes("settings.json"));
  expect(changes[0].path.endsWith(".bak")).toBe(true);
  expect(changes[0].text).toBe(broken);
  expect(JSON.parse(changes[1].text).ai.model).toBe("kimi-latest-8k");
});

test("写入失败跨页提示，重试时保存内存中已生效的更改", async () => {
  const { writes, modules, state } = stubFs("{}");
  const app = await launch(modules);
  state.failWrite = true;
  await app.press("id:open-settings");
  await app.press("id:review-reminder");
  await app.waitFor("id:settings-save-error");
  await app.press("id:nav-ai");
  await app.press("id:ai-prompts-toggle");
  await app.scroll("id:settings-scroll", 400);
  expect(app.layout("id:settings-save-retry")?.clipped).toBe(false);
  state.failWrite = false;
  await app.press("id:settings-save-retry");
  await app.waitFor("id:settings-save-error", { state: "gone" });
  expect(JSON.parse(settingsWrites(writes).at(-1)!.text).reviewReminder).toBe(false);
});

test("保留自定义旧提示词前缀及已有同步偏好，无接口时截图回退至本地", async () => {
  const prompt = "你是英汉互译词典助手，请按我的格式输出。";
  const { modules, writes } = stubFs(JSON.stringify({
    ai: { prompt }, sync: { repo: "me/example", token: "test", auto: false }, shot: { ocr: "ai" },
  }));
  const app = await launch(modules);
  await app.press("id:open-settings");
  await app.press("id:review-reminder");
  await app.waitUntil(() => settingsWrites(writes).length > 0);
  const saved = JSON.parse(settingsWrites(writes).at(-1)!.text);
  expect(saved.ai.prompt).toBe(prompt);
  expect(saved.sync.auto).toBe(false);
  expect(saved.shot.ocr).toBe("local");
});
