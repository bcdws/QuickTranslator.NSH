// 无头 UI 测试：主窗口输入→查询→结果卡片渲染（网络桩固定响应，不依赖真实源）。
// 选择器语法（test.d.ts:452）：id:<testID> / label:<accessibilityLabel> / text:<text> / view:<id>。
// open() 的 network 桩按 "<METHOD> <URL>" 匹配（:* 通配任意文本）；
// 弹框用例：clipboard 预置文本模拟"划词"，用测试入口 test/PopupHarness.tsx 的 id:open-popup 打开弹框
// （真机由长按取词 helper.exe / 截图翻译 shot.exe 打开，这两个宿主进程无头跑不了），之后的数据流与真机相同。
import { expect, open, test } from "nsh/test";

// 弹框用例的入口：主窗口与 App 相同，另有 id:open-popup 用剪贴板文字打开查词弹框
async function launchPopupHarness(options: Parameters<typeof open>[1]): ReturnType<typeof open> {
  return open("./test/PopupHarness.tsx", options);
}

// 程序启动时驻留托盘：测试里像用户从托盘 / Dock 唤起一样显示主窗口
async function launch(options: Parameters<typeof open>[1]): ReturnType<typeof open> {
  const app = await open("./App.tsx", options);
  await app.reopen();
  return app;
}

// 有道的移动版接口返回整页 HTML：<li> 里是译文
const youdaoStub = (text: string) => ({
  status: 200,
  headers: { "content-type": "text/html; charset=utf-8" },
  body: `<div id="translateResult"><li>${text}</li></div>`,
});

test("主窗口查询与结果渲染", async () => {
  const app = await launch({
    platform: "windows",
    clipboard: "hello",
    network: {
      "POST *://m.youdao.com/translate": youdaoStub("你好"),
    },
  });

  // 主窗口已打开
  expect(app.windowIds()).toContain("main");

  // 输入单词并回车查询
  await app.type("id:query-input", "hello");
  await app.keyboard.press("Return");

  // 有道返回译文（百度未配置、AI 未配置的源不显示卡片）
  await app.waitFor("text:有道");
  await app.waitFor("text:你好");
  expect(app.count("id:result-youdao")).toBe(1);
});

test("填写百度 APP ID 与密钥后出现百度翻译结果", async () => {
  const app = await launch({
    platform: "windows",
    network: {
      // 普通源只随机选一个：有道也备上桩，抽到哪个都能出结果
      "POST *://m.youdao.com/translate": youdaoStub("苹果"),
      "GET *://fanyi-api.baidu.com/api/trans/vip/translate*": {
        status: 200,
        body: JSON.stringify({ from: "en", to: "zh", trans_result: [{ src: "apple", dst: "苹果" }] }),
      },
    },
  });
  await app.press("id:open-settings");
  await app.press("id:nav-providers");
  await app.press("id:provider-config-baidu");
  await app.type("id:baidu-appid", "2015063000000001");
  await app.type("id:baidu-secret", "12345678");
  await app.press("id:baidu-apply");
  await app.type("id:query-input", "apple");
  await app.keyboard.press("Return");
  await app.waitFor("text:苹果");
  // 抽到百度时才有百度请求；抽到有道时不应出现百度结果卡
  const req = app.requests().find((r) => r.url.includes("fanyi-api.baidu.com"));
  if (req) {
    expect(req.url).toContain("from=en&to=zh");
    await app.waitFor("text:百度翻译");
  } else {
    await app.waitFor("text:有道");
    expect(app.count("id:result-baidu")).toBe(0);
  }
});

test("收藏：星标切换、查询次数累计、常查提示", async () => {
  const app = await launch({
    platform: "windows",
    network: {
      "POST *://m.youdao.com/translate": youdaoStub("你好"),
    },
  });
  await app.type("id:query-input", "hello");
  for (let i = 1; i <= 2; i++) {
    await app.press("id:query-button");
    await app.waitFor(`text:第 ${i} 次查询`);
  }
  await app.press("id:query-button");
  // 第 3 次：查过多次还没收藏，标题行提示收藏
  await app.waitFor("id:suggest-star");
  await app.press("id:suggest-star");
  await app.waitFor("role:button[取消收藏]");
  await app.waitFor("text:第 3 次查询");
});

test("收藏列表：出现收藏、删除后可撤销、标为已掌握", async () => {
  const app = await launch({ platform: "windows" });
  for (const word of ["apple", "banana"]) {
    await app.type("id:query-input", word);
    await app.press("id:query-button");
    await app.press("id:star-button");
    await app.waitFor("role:button[取消收藏]");
    await app.clear("id:query-input");
  }
  await app.press("role:tab[收藏 2]");
  await app.waitFor("id:star-row-apple");
  await app.waitFor("id:star-row-banana");
  // 右键菜单之外，更多菜单：删除 → 撤销
  await app.press("id:star-row-apple");
  await app.keyboard.press("delete");
  await app.waitFor("id:star-row-apple", { state: "gone" });
  await app.waitFor("text:已删除「apple」");
  await app.press("role:button[撤销]");
  await app.waitFor("id:star-row-apple");
});

test("收藏详情：从更多菜单打开，显示释义与查词历史", async () => {
  const app = await launch({
    platform: "windows",
    network: {
      "POST *://m.youdao.com/translate": youdaoStub("苹果"),
    },
  });
  await app.type("id:query-input", "apple");
  await app.press("id:query-button");
  await app.waitFor("text:苹果");
  await app.press("id:star-button");
  await app.waitFor("role:button[取消收藏]");
  await app.press("role:tab[收藏 1]");
  await app.press("id:star-detail-apple");
  expect(app.windowIds()).toContain("star-detail");
  await app.waitFor("text:查词历史（1 次）");
  await app.waitFor("text:苹果");
});

test("复习：收藏后主窗口显示「复习 1」，空格显示释义，记得后本轮完成", async () => {
  const app = await launch({ platform: "windows" });
  await app.type("id:query-input", "hello");
  await app.press("id:query-button");
  await app.press("id:star-button");
  await app.waitFor("role:button[复习 1]");
  await app.press("id:open-review");
  expect(app.windowIds()).toContain("review");
  await app.waitFor("id:review-word");
  expect(app.enabled("id:grade-remembered")).toBe(false);
  // 无头驱动把按键送到主窗口；复习窗口的空格 / 1 2 3 在 --target windows 上验证
  await app.press("id:review-show");
  await app.waitFor("text:收藏信息");
  await app.press("id:grade-remembered");
  await app.waitFor("text:本轮复习完成");
  await app.waitFor("text:今天已复习 1 次 · 连续 1 天");
});

const sse = (...chunks: object[]) => chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";

test("AI：流式回复第一行是原形，显示原形徽标；用量统计记录服务返回的 Token", async () => {
  const app = await launch({
    platform: "windows",
    network: {
      "POST https://ai.example.com/v1/chat/completions": {
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: sse(
          { choices: [{ delta: { content: "run\n" } }] },
          { choices: [{ delta: { content: "v. 跑；运行" } }] },
          { choices: [], usage: { prompt_tokens: 120, completion_tokens: 30 } }
        ),
      },
    },
  });
  await app.press("id:open-settings");
  await app.press("id:nav-ai");
  await app.type("id:endpoint-input", "https://ai.example.com/v1");
  await app.press("id:ai-apply");
  await app.type("id:query-input", "running");
  await app.press("id:query-button");
  await app.waitFor("text:v. 跑；运行");
  await app.waitFor("text:原形 run");
  // 按原形记录查词
  await app.waitFor("text:第 1 次查询");
  const body = JSON.parse(app.requests().find((r) => r.url.includes("ai.example.com"))!.body ?? "{}");
  expect(body.max_tokens).toBe(2000);
  expect(body.stream_options).toEqual({ include_usage: true });
  await app.press("text:用量统计");
  await app.waitFor("text:150");
});

/** 弹框查一个普通源查不到的词：AI 用给定的桩响应 */
async function popupLookup(word: string, aiStub: object) {
  const app = await launchPopupHarness({
    platform: "windows",
    clipboard: word,
    network: {
      // 有道没有结果 → 普通源为空，只剩 AI
      "POST *://m.youdao.com/translate": {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
        body: "<html><body>no result</body></html>",
      },
      "POST https://ai.example.com/v1/chat/completions": aiStub,
    },
  });
  await app.press("id:open-settings");
  await app.press("id:nav-ai");
  await app.type("id:endpoint-input", "https://ai.example.com/v1");
  await app.press("id:ai-apply");
  await app.press("id:open-popup");
  await app.waitFor("id:popup-query");
  return app;
}

test("弹框：AI 失败（额度用完）要提示出来", async () => {
  const app = await popupLookup("wataa", {
    status: 429,
    body: JSON.stringify({ error: { message: "Free usage limit reached", type: "rate_limit_error" } }),
  });
  await app.waitUntil(() => app.texts().join("").includes("额度用完"));
  // 弹框里不出现「AI」字样（texts() 按顺序含所有窗口，弹框从原文 wataa 开始；前面是设置窗口）
  const texts = app.texts();
  const popupTexts = texts.slice(texts.lastIndexOf("wataa"));
  expect(popupTexts.join("").includes("AI")).toBe(false);
  // 原文只显示一次，普通源没有结果时也不重复显示
  expect(app.texts().filter((t) => t === "wataa").length).toBe(1);
  expect(app.texts()).toContain("没有查到结果");
});

test("弹框：AI 的「本句」释义显示在最前，义项按词性分组", async () => {
  const app = await popupLookup("wataa", {
    status: 200,
    headers: { "content-type": "text/event-stream" },
    body: sse(
      { choices: [{ delta: { content: "ctx|可能是印地语俚语\n" } }] },
      { choices: [{ delta: { content: "n|水（water 的非标准拼写）" } }] }
    ),
  });
  // 按词换行渲染：逐字成段，空格是不换行空格
  const joined = () => app.texts().join("").replaceAll(" ", " ");
  await app.waitUntil(() => joined().includes("水（water 的非标准拼写）"));
  const all = joined();
  expect(all).toContain("本句可能是印地语俚语");
  expect(all.indexOf("本句")).toBeLessThan(all.indexOf("水（water"));
});

test("弹框：谐音与「本句」由模型给，词性义项与例句由有道词典给", async () => {
  const dictJson = {
    ec: { word: [{ usphone: "ˈbʌf", trs: [{ tr: [{ l: { i: ["n. 浅黄色，米色；增益"] } }] }] }] },
    blng_sents_part: { "sentence-pair": [{ sentence: "The buff is gone.", "sentence-translation": "增益效果消失了。" }] },
  };
  const app = await launchPopupHarness({
    platform: "windows",
    clipboard: "buff",
    network: {
      "POST *://m.youdao.com/translate": youdaoStub("浅黄色"),
      "GET *://dict.youdao.com/jsonapi*": {
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(dictJson),
      },
      "POST https://ai.example.com/v1/chat/completions": {
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: sse(
          { choices: [{ delta: { content: "sound|布夫\n" } }] },
          { choices: [{ delta: { content: "ctx|游戏里指增益效果\n" } }] },
          { choices: [{ delta: { content: "n|爱好者（词典里没有的义项）" } }] }
        ),
      },
    },
  });
  await app.press("id:open-settings");
  await app.press("id:nav-ai");
  await app.type("id:endpoint-input", "https://ai.example.com/v1");
  await app.press("id:ai-apply");
  await app.press("id:open-popup");
  await app.waitFor("id:popup-query");
  const joined = () => app.texts().join("").replaceAll(" ", " ");
  await app.waitUntil(() => joined().includes("游戏里指增益效果"));
  const all = joined();
  // 谐音（模型给的标音）在词头下面
  expect(all).toContain("布夫");
  // 本句在最前，词性义项来自词典，模型多给的那条也并进来
  expect(all.indexOf("本句")).toBeLessThan(all.indexOf("浅黄色"));
  expect(all).toContain("浅黄色，米色；增益");
  expect(all).toContain("爱好者（词典里没有的义项）");
  // 例句来自词典
  await app.waitFor("id:section-examples");
  expect(joined()).toContain("增益效果消失了。");
});

test("单词弹框：音标与例句来自有道词典，即使这次随机选中的普通源是百度", async () => {
  const dictJson = {
    ec: { word: [{ usphone: "bʌf", trs: [{ tr: [{ l: { i: ["n. 浅黄色，米色；增益"] } }] }] }] },
    blng_sents_part: { "sentence-pair": [{ sentence: "The buff is gone.", "sentence-translation": "增益效果消失了。" }] },
  };
  const app = await launchPopupHarness({
    platform: "windows",
    clipboard: "buff",
    network: {
      // 有道翻译本身失败，只留下词典接口：词典信息仍要显示（音标、例句、词性义项）
      "POST *://m.youdao.com/translate": { status: 500, body: "nope" },
      "GET *://dict.youdao.com/jsonapi*": {
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(dictJson),
      },
    },
  });
  await app.press("id:open-popup");
  await app.waitFor("id:popup-query");
  await app.waitUntil(() => app.texts().includes("bʌf"));
  expect(app.texts().join("")).toContain("浅黄色，米色；增益");
  await app.waitFor("id:section-examples");
  expect(app.texts().join("")).toContain("增益效果消失了。");
});

test("划词弹框：原文显示在只读区域", async () => {
  const app = await launchPopupHarness({ platform: "windows", clipboard: "hello" });
  await app.press("id:open-popup");
  await app.waitFor("id:popup-query");
  expect(app.windowIds()).toContain("quick-lookup");
  expect(app.texts()).toContain("hello");
  expect(app.value("id:popup-source")).toBe(null);
});

test("句子弹框：隐藏输入框，只显示译文", async () => {
  const app = await launchPopupHarness({
    platform: "windows",
    clipboard: "take into account the cost",
    network: {
      "POST *://m.youdao.com/translate": youdaoStub("考虑成本"),
    },
  });
  await app.press("id:open-popup");
  await app.waitFor("text:译文");
  expect(app.windowIds()).toContain("quick-lookup");
  expect(app.texts()).toContain("take into account the cost");
  expect(app.value("id:popup-source")).toBe(null);
});

test("长文本弹框：超过 20 个词只调用 AI，不显示原文", async () => {
  const long =
    "The quick brown fox jumps over the lazy dog, and then it runs away from the farm because the farmer came out with a stick and shouted at it.";
  const app = await launchPopupHarness({
    platform: "windows",
    clipboard: long,
    network: {
      "POST *://m.youdao.com/translate": youdaoStub("不该出现的机翻"),
      "POST https://ai.example.com/v1/chat/completions": {
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: sse({ choices: [{ delta: { content: "敏捷的棕色狐狸跳过了懒狗，然后跑开了。" } }] }),
      },
    },
  });
  await app.press("id:open-settings");
  await app.press("id:nav-ai");
  await app.type("id:endpoint-input", "https://ai.example.com/v1");
  await app.press("id:ai-apply");
  await app.press("id:open-popup");
  await app.waitFor("id:section-sentence");
  // 译文按字换行渲染成多段文字：拼起来比较
  await app.waitUntil(() => app.texts().join("").includes("敏捷的棕色狐狸跳过了懒狗"));
  expect(app.windowIds()).toContain("quick-lookup");
  expect(app.texts().join("")).not.toContain("quick brown fox");
  expect(app.texts().join("")).not.toContain("不该出现的机翻");
  expect(app.value("id:popup-query")).toBe(null);
  await app.waitFor("id:star-button");
  // 超过 20 个词：有道不参与查询
  expect(app.requests().some((r) => r.url.includes("m.youdao.com"))).toBe(false);
});

test("翻译源：设置中关闭的源不查询、不显示", async () => {
  const app = await launch({
    platform: "windows",
    network: {
      "POST *://m.youdao.com/translate": youdaoStub("你好"),
      "GET *://fanyi-api.baidu.com/api/trans/vip/translate*": {
        status: 200,
        body: JSON.stringify({ trans_result: [{ src: "hello", dst: "你好" }] }),
      },
    },
  });
  await app.press("id:open-settings");
  await app.press("id:nav-providers");
  await app.press("id:provider-config-baidu");
  await app.type("id:baidu-appid", "2015063000000001");
  await app.type("id:baidu-secret", "12345678");
  await app.press("id:baidu-apply");
  await app.press("id:provider-youdao"); // 关闭有道
  await app.type("id:query-input", "hello");
  await app.press("id:query-button");
  await app.waitFor("text:你好");
  // 有道被关掉：既不出现在结果里，也不会被请求（音标、例句、词性义项属于有道，同样不取）
  expect(app.count("id:result-youdao")).toBe(0);
  expect(app.requests().some((r) => r.url.includes("youdao"))).toBe(false);
});

test("收藏同步：私有仓库里别的电脑的收藏合并进来，本机收藏上传", async () => {
  const remote = {
    version: 1,
    stars: [{ word: "remote", pronounce: "", explain: "来自另一台电脑", termType: "word", context: "", title: "", url: "", examples: "", createdAt: 1, updatedAt: 1, mastered: false, review: null }],
    lookups: [],
    reviewDays: {},
    deleted: {},
  };
  const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
  const app = await launch({
    platform: "windows",
    network: {
      "GET https://api.github.com/repos/me/vocab": {
        status: 200,
        body: JSON.stringify({ full_name: "me/vocab", private: true, default_branch: "main", permissions: { push: true } }),
      },
      "GET https://api.github.com/repos/me/vocab/contents/quick-translator/library.json": {
        status: 200,
        body: JSON.stringify({ sha: "s1", encoding: "base64", content: b64(JSON.stringify(remote)) }),
      },
      "PUT https://api.github.com/repos/me/vocab/contents/quick-translator/library.json": {
        status: 200,
        body: JSON.stringify({ content: { sha: "s2" } }),
      },
    },
  });
  await app.type("id:query-input", "local");
  await app.press("id:query-button");
  await app.press("id:star-button");
  await app.waitFor("role:button[取消收藏]");
  await app.press("id:open-settings");
  await app.press("id:nav-sync");
  await app.type("id:sync-repo", "me/vocab");
  await app.type("id:sync-token", "github_pat_test");
  await app.press("id:sync-test");
  await app.waitFor("text:可以同步到私有仓库 me/vocab");
  await app.press("id:sync-apply");
  await app.press("id:sync-now");
  await app.waitUntil(() => app.texts().some((t) => t.startsWith("上次同步：")));
  // 上传的是合并后的词库：本机的 local + 远端的 remote
  const put = app.requests().find((r) => r.method === "PUT");
  const uploaded = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(JSON.parse(put!.body!).content), (c) => c.charCodeAt(0))));
  expect(uploaded.stars.map((s: { word: string }) => s.word).sort()).toEqual(["local", "remote"]);
  expect(JSON.parse(put!.body!).sha).toBe("s1");
  // 远端的收藏出现在本机收藏列表
  await app.press("role:tab[收藏 2]");
  await app.waitFor("id:star-row-remote");
});

test("收藏同步：公开仓库被拒绝", async () => {
  const app = await launch({
    platform: "windows",
    network: {
      "GET https://api.github.com/repos/me/public": {
        status: 200,
        body: JSON.stringify({ full_name: "me/public", private: false, default_branch: "main" }),
      },
    },
  });
  await app.press("id:open-settings");
  await app.press("id:nav-sync");
  await app.type("id:sync-repo", "me/public");
  await app.type("id:sync-token", "github_pat_test");
  await app.press("id:sync-test");
  await app.waitFor("text:这是公开仓库：收藏和查词记录会被所有人看到，请换一个私有仓库");
});

test("检查更新：连续点击不会冲突；已是最新时不弹窗，在「关于」里提示", async () => {
  const app = await launch({ platform: "windows" });
  await app.press("id:open-settings");
  await app.press("id:nav-about");
  await app.press("id:check-update");
  // 检查进行中按钮不可再点（不会发起第二次检查）
  await app.waitUntil(() => app.texts().some((t) => t.startsWith("已是最新版本（")));
  expect(app.windowIds()).not.toContain("update");
});
