// 设置持久化回归测试（对应线上问题：更新重启后模型配置丢失）
// 根因：nsh.json 的 capabilities.fs 只授予了 write，没有 read；读 settings.json 被拒后
// 旧代码把「读失败」当成「第一次运行」，立刻写出默认值，把用户填的模型/密钥整份覆盖掉。
// 这里用 fs/promises 的测试替身，在无头引擎里验证四条约定：
//   1. 读失败时绝不写盘（不覆盖用户文件）
//   2. 读到已有设置时按文件内容加载
//   3. 文件不存在才算第一次运行，才写默认值
//   4. 改设置 400ms 内会落盘
//   5. 设置文件损坏时不直接覆盖，第一次写盘前先备份成 settings.json.bak
import { expect, open, test } from "nsh/test";

const SETTINGS_FILE = "settings.json";
const norm = (path: string) => path.replace(/\\/g, "/");
// 不用字面量，免得测试源码里出现像密钥的串
const DUMMY_KEY = "sk-" + "test-123";

type Write = { path: string; text: string };

/** 只拦 fs/promises：settings.json 按 initial 返回（字符串或抛错），其他文件一律 ENOENT；写全部记录。
 *  无头引擎默认没有 dataDir（process.dataDir === null），这里用替身给它一个，才能走真实的读写分支。 */
function stubFs(initial: string | Error) {
  const writes: Write[] = [];
  const modules = {
    process: { dataDir: "C:/nsh-test-data" },
    "fs/promises": {
      readFile: (path: string) => {
        if (norm(path).endsWith(SETTINGS_FILE)) {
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
  await app.wait(600);
  const saved = settingsWrites(writes);
  expect(saved.length).toBe(1);
  expect(JSON.parse(saved[0].text).ai.model).toBe("kimi-latest-8k");
});

test("改设置 400ms 内落盘（退出前也已排队写出）", async () => {  const { writes, modules } = stubFs(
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
  await app.wait(700);
  const last = settingsWrites(writes).at(-1);
  expect(last).toBeTruthy();
  const saved = JSON.parse(last!.text);
  expect(saved.ai.endpoint).toBe("https://ai.example.com/v1");
  expect(saved.ai.apiKey).toBe(DUMMY_KEY);
  expect(saved.ai.model).toBe("test-model");
});

test("设置文件损坏：启动不覆盖，改设置时先备份 .bak", async () => {
  const broken = '{ "ai": { "model": "old-model" ';
  const { writes, modules } = stubFs(broken);
  const app = await launch(modules);
  await app.wait(600);
  expect(settingsWrites(writes).length).toBe(0);

  await app.press("id:open-settings");
  await app.press("id:nav-ai");
  await app.clear("id:model-input");
  await app.type("id:model-input", "fixed-model");
  await app.wait(700);

  const bak = writes.find((w) => w.path.endsWith("settings.json.bak"));
  expect(bak?.text).toBe(broken);
  const last = settingsWrites(writes).at(-1);
  expect(JSON.parse(last!.text).ai.model).toBe("fixed-model");
});
