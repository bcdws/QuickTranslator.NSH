import { expect, open, test, type OpenOptions } from "nsh/test";

async function launch(options: OpenOptions = {}) {
  const app = await open("./App.tsx", { platform: "windows", ...options });
  await app.reopen();
  await app.press("id:open-settings");
  return app;
}

test("设置分区首次从顶部开始，再次进入恢复滚动位置和未应用的草稿", async () => {
  const app = await launch();
  await app.press("id:nav-ai");
  await app.press("id:ai-prompts-toggle");
  await app.press("id:ai-advanced-toggle");
  await app.clear("id:max-tokens-input");
  await app.type("id:max-tokens-input", "12");
  expect(app.enabled("id:ai-apply")).toBe(false);
  await app.scroll("id:settings-scroll", 400);
  await app.wait(400);
  const y = app.layout("id:endpoint-input")!.y;
  expect(y).toBeLessThan(0);
  expect(app.layout("id:ai-apply")?.clipped).toBe(false);
  expect(app.layout("id:ai-cancel")?.clipped).toBe(false);
  await app.press("id:nav-sync");
  expect(app.layout("id:sync-repo")?.clipped).toBe(false);
  await app.press("id:nav-ai");
  await app.wait(400);
  expect(app.value("id:max-tokens-input")).toBe("12");
  expect(Math.abs(app.layout("id:endpoint-input")!.y - y)).toBeLessThan(3);
  await app.press("id:ai-cancel");
  expect(app.value("id:max-tokens-input")).toBe("2000");
});

test("窗口关闭可返回编辑，也可以明确丢弃多个分区的草稿", async () => {
  const app = await launch();
  await app.press("id:nav-providers");
  await app.press("id:provider-config-baidu");
  await app.type("id:baidu-appid", "draft");
  expect(app.enabled("id:baidu-apply")).toBe(false);
  await app.press("id:provider-config-ai");
  await app.type("id:endpoint-input", "https://example.com/v1");
  app.onDialog(() => "取消");
  await app.window("settings").pressClose();
  expect(app.windowIds()).toContain("settings");
  expect(app.value("id:endpoint-input")).toBe("https://example.com/v1");
  await app.press("id:nav-providers");
  expect(app.value("id:baidu-appid")).toBe("draft");
  app.onDialog(() => "放弃更改");
  await app.window("settings").pressClose();
  expect(app.windowIds()).not.toContain("settings");
  await app.press("id:open-settings");
  await app.press("id:nav-ai");
  expect(app.value("id:endpoint-input")).toBe("");
  await app.press("id:nav-providers");
  await app.press("id:provider-config-baidu");
  expect(app.value("id:baidu-appid")).toBe("");
});

test("AI 提示词与高级设置默认折叠，重置可撤销，最大 Token 无效时不可应用", async () => {
  const app = await launch();
  await app.press("id:nav-ai");
  expect(app.count("id:prompt-input")).toBe(0);
  expect(app.count("id:max-tokens-input")).toBe(0);
  await app.press("id:ai-prompts-toggle");
  const original = app.value("id:prompt-input");
  await app.clear("id:prompt-input");
  await app.type("id:prompt-input", "local template");
  await app.press("id:ai-reset-prompt");
  expect(app.value("id:prompt-input")).toBe(original);
  await app.press("id:ai-reset-prompt");
  expect(app.value("id:prompt-input")).toBe("local template");
  await app.press("id:ai-advanced-toggle");
  await app.clear("id:max-tokens-input");
  await app.type("id:max-tokens-input", "abc");
  await app.press("text:用量统计");
  await app.press("text:配置");
  expect(app.value("id:max-tokens-input")).toBe("abc");
  expect(app.enabled("id:ai-apply")).toBe(false);
  await app.press("id:ai-cancel");
  expect(app.value("id:prompt-input")).toBe(original);
  expect(app.value("id:max-tokens-input")).toBe("2000");
});

test("从应用菜单退出时可以取消并保留草稿", async () => {
  const app = await launch();
  await app.press("id:nav-ai");
  await app.type("id:endpoint-input", "https://model.example.com/v1");
  app.onDialog(() => "取消");
  await app.quitRequest();
  expect(app.quit()).toBe(false);
  expect(app.value("id:endpoint-input")).toBe("https://model.example.com/v1");
  expect(app.dialogs().length).toBe(1);
});

test("清空已应用的模型接口会将截图识别切回本地，取消则保持原配置", async () => {
  const app = await launch();
  await app.press("id:nav-ai");
  await app.type("id:endpoint-input", "https://model.example.com/v1");
  await app.press("id:ai-apply");
  await app.press("id:nav-capture");
  await app.press("role:tab[AI 识图]");
  expect(app.accessibility("role:tab[AI 识图]")?.selected).toBe(true);
  await app.press("id:nav-ai");
  await app.clear("id:endpoint-input");
  await app.press("id:ai-cancel");
  await app.press("id:nav-capture");
  expect(app.accessibility("role:tab[AI 识图]")?.selected).toBe(true);
  await app.press("id:nav-ai");
  await app.clear("id:endpoint-input");
  await app.press("id:ai-apply");
  await app.press("id:nav-capture");
  expect(app.accessibility("role:tab[本地模型]")?.selected).toBe(true);
});

test("测试连接用短消息，不带提示词，未应用时查询仍用原来的配置", async () => {
  const url = "https://model.example.com/v1";
  const app = await launch({ network: {
    [`POST ${url}/chat/completions`]: {
      status: 200,
      headers: { "content-type": "text/event-stream" },
      body: 'data: {"choices":[{"delta":{"content":"n|苹果"}}]}\n\ndata: [DONE]\n\n',
    },
  } });
  await app.press("id:nav-ai");
  await app.type("id:endpoint-input", url);
  await app.press("id:ai-prompts-toggle");
  await app.clear("id:prompt-input");
  await app.type("id:prompt-input", "private template");
  await app.press("id:ai-test");
  await app.waitFor("text:连接成功，模型已回复。");
  const requests = () => app.requests().filter((r) => r.url.startsWith(url));
  expect(requests().length).toBe(1);
  expect(requests()[0].body!.includes("private template")).toBe(false);
  await app.type("id:query-input", "apple");
  await app.press("id:query-button");
  await app.waitFor("text:第 1 次查询");
  expect(requests().length).toBe(1);
  await app.type("id:apikey-input", "fake");
  expect(app.count("id:ai-test-result")).toBe(0);
  await app.press("id:ai-apply");
  await app.press("id:query-button");
  await app.waitFor("id:result-ai");
  expect(requests().length).toBe(2);
  expect(requests()[1].body!).toContain("private template");
});

test("无可用翻译服务时可跳到设置，重新开启后可以重试", async () => {
  const app = await launch({ network: {
    "POST *://m.youdao.com/translate": { status: 200, body: '<div id="translateResult"><li>铅笔</li></div>' },
  } });
  await app.press("id:nav-providers");
  expect(app.count("id:provider-baidu")).toBe(0);
  await app.press("id:provider-youdao");
  await app.waitFor("id:providers-unavailable");
  await app.window("settings").pressClose();
  await app.type("id:query-input", "pencil");
  await app.press("id:query-button");
  await app.waitFor("id:service-action");
  await app.press("id:service-action");
  await app.press("id:provider-youdao");
  expect(app.count("id:providers-unavailable")).toBe(0);
  await app.press("id:service-action");
  await app.waitFor("text:铅笔");
});

test("长文本弹框缺少模型时给出直达入口", async () => {
  const app = await open("./test/PopupHarness.tsx", { platform: "windows", clipboard: "example ".repeat(21) });
  await app.press("id:open-popup");
  await app.waitFor("id:service-action");
  await app.press("id:service-action");
  await app.waitFor("id:endpoint-input");
});

test("字号和宽度即时预览，未配置接口时识图保持本地并可直达模型", async () => {
  const app = await launch();
  await app.press("id:nav-appearance");
  await app.press("role:tab[窄]");
  const narrow = app.layout("id:popup-preview")!.width;
  await app.press("role:tab[宽]");
  expect(app.layout("id:popup-preview")!.width).toBeGreaterThan(narrow);
  const lineHeight = app.layout("id:preview-definition")!.height;
  await app.press("role:tab[特大]");
  expect(app.layout("id:preview-definition")!.height).toBeGreaterThan(lineHeight);
  await app.press("id:nav-capture");
  await app.press("role:tab[AI 识图]");
  await app.waitFor("id:shot-configure-ai");
  expect(app.accessibility("role:tab[本地模型]")?.selected).toBe(true);
  await app.press("id:shot-configure-ai");
  await app.waitFor("id:endpoint-input");
});
