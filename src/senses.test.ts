import { expect, test } from "nsh/test";
import { mergeSenses, parseAiSenses, posKey, posLabel } from "./senses";

test("AI 义项解析：词性行分组，其他行作为备注", () => {
  const r = parseAiSenses("n. 上下文；语境\nn. 背景；环境\n本句：这里指语言环境\n- v. 记录（动词用法）");
  expect(r.groups).toEqual([
    { pos: "n", senses: ["上下文", "语境", "背景", "环境"] },
    { pos: "v", senses: ["记录（动词用法）"] },
  ]);
  expect(r.notes).toEqual(["本句：这里指语言环境"]);
});

test("结构化管道行：同一词性并成一组，行内分号拆多条，本句行进备注", () => {
  const r = parseAiSenses("n|上下文\nn|语境\n本句|这里指语言环境");
  expect(r.groups).toEqual([{ pos: "n", senses: ["上下文", "语境"] }]);
  expect(r.notes).toEqual(["本句：这里指语言环境"]);
  const multi = parseAiSenses("adj|深的；纵深的；深奥的");
  expect(multi.groups).toEqual([{ pos: "adj", senses: ["深的", "纵深的", "深奥的"] }]);
});

test("新提示词的 ctx 行：显示为「本句：…」，不当作义项（ctx 也是 1–6 个字母，不能被词性规则吞掉）", () => {
  const r = parseAiSenses("ctx|这里指计算机的内存\nn|记忆；记忆力\nn|存储器");
  expect(r.notes).toEqual(["本句：这里指计算机的内存"]);
  expect(r.groups).toEqual([{ pos: "n", senses: ["记忆", "记忆力", "存储器"] }]);
});

test("标音行：sound|… 单独取出，不当作词性 / 义项", () => {
  const r = parseAiSenses("sound|克伦西\nctx|这里指货币\nn|货币\nn|流通");
  expect(r.sound).toBe("克伦西");
  expect(r.notes).toEqual(["本句：这里指货币"]);
  expect(r.groups).toEqual([{ pos: "n", senses: ["货币", "流通"] }]);
  expect(r.entries).toEqual([]);
});

test("模型把标音写成「单词|标音」也认：义项之前、标签不是词性、后面全是汉字", () => {
  const r = parseAiSenses("response|瑞斯旁斯\nctx|这里指接口返回的结构\nn|回答；反应");
  expect(r.sound).toBe("瑞斯旁斯");
  expect(r.notes).toEqual(["本句：这里指接口返回的结构"]);
  expect(r.groups).toEqual([{ pos: "n", senses: ["回答", "反应"] }]);
  // 词性标签、义项之后的行、非汉字的值都不当标音
  expect(parseAiSenses("n|苹果").sound).toBe("");
  expect(parseAiSenses("n|苹果\nfoo|富").sound).toBe("");
  expect(parseAiSenses("apple|an apple").sound).toBe("");
});

test("中文词语：py 拼音行，pos|英文|音标|标音 是英文译法（去掉音标两边的斜杠）", () => {
  const r = parseAiSenses("py|huò bì\nn|currency|/ˈkɜːrənsi/|克伦西\nn|money|ˈmʌni|马尼");
  expect(r.pinyin).toBe("huò bì");
  expect(r.entries).toEqual([
    { pos: "n", word: "currency", ipa: "ˈkɜːrənsi", sound: "克伦西" },
    { pos: "n", word: "money", ipa: "ˈmʌni", sound: "马尼" },
  ]);
  expect(r.groups).toEqual([]);
  expect(r.notes).toEqual([]);
});

test("同一词性不相邻、写法不同（n / noun）也并成一组，按第一次出现的顺序", () => {
  const r = parseAiSenses("n|货币\nadj|通用的\nnoun|流通期");
  expect(r.groups).toEqual([
    { pos: "n", senses: ["货币", "流通期"] },
    { pos: "adj", senses: ["通用的"] },
  ]);
});

test("词性标签带中文：n 名词 / v 动词 / adj 形容词", () => {
  expect(posLabel("n.(名词)")).toBe("n 名词");
  expect(posLabel("v.")).toBe("v 动词");
  expect(posLabel("adj")).toBe("adj 形容词");
  expect(posLabel("xyz")).toBe("xyz");
});

test("词性归一：名词/noun/N. 视为同一类", () => {
  expect(posKey("n.(名词)")).toBe("n");
  expect(posKey("Noun")).toBe("n");
  expect(posKey("adj.")).toBe("adj");
  expect(posKey("形容词")).toBe("adj");
  expect(posKey("xyz")).toBe("xyz");
});

test("合并义项：同词性追加、忽略大小写与标点去重、词典里没有的词性不追加", () => {
  const merged = mergeSenses(
    [{ pos: "n.(名词)", senses: ["来龙去脉", "背景", "范围"] }],
    [
      { pos: "n", senses: ["背景", "上下文", "（计算机）上下文"] },
      { pos: "v", senses: ["记录"] },
    ]
  );
  expect(merged).toEqual([{ pos: "n.(名词)", senses: ["来龙去脉", "背景", "范围", "上下文", "（计算机）上下文"] }]);
});

test("每个词性：普通 4 条 + AI 3 条，最多 7 条", () => {
  const merged = mergeSenses(
    [{ pos: "n.(名词)", senses: ["一", "二", "三", "四"] }],
    [{ pos: "n", senses: ["五", "六", "七", "八"] }],
    { maxPerGroup: 7, maxExtraPerGroup: 3 }
  );
  expect(merged).toEqual([{ pos: "n.(名词)", senses: ["一", "二", "三", "四", "五", "六", "七"] }]);
});

test("词典为空时保留 AI 义项，并遵守每组上限", () => {
  const merged = mergeSenses([], [{ pos: "n", senses: Array.from({ length: 12 }, (_, i) => `义项${i}`) }], {
    maxPerGroup: 8,
  });
  expect(merged[0].senses.length).toBe(8);
});

test("AI 义项与词典义项重复时不再追加（深处/深渊/深刻的/深的）", () => {
  const merged = mergeSenses(
    [
      { pos: "n", senses: ["海，海渊，大洋", "深处，深渊", "深度", "正当中"] },
      { pos: "adj", senses: ["深的，有…深的", "深刻的，深奥的", "深沉的"] },
    ],
    [
      { pos: "n", senses: ["深处", "深渊", "深水处"] },
      { pos: "adj", senses: ["深刻的", "深的"] },
    ],
    { maxPerGroup: 7, maxExtraPerGroup: 3 }
  );
  expect(merged).toEqual([
    { pos: "n", senses: ["海，海渊，大洋", "深处，深渊", "深度", "正当中"] },
    { pos: "adj", senses: ["深的，有…深的", "深刻的，深奥的", "深沉的"] },
  ]);
});

test("近义义项不再追加（深入地/深深地、深海/海，海渊，大洋），真正新的仍保留（难懂的）", () => {
  const merged = mergeSenses(
    [
      { pos: "adv", senses: ["迟，晚", "深深地", "在深处，至深处", "在内心深处，在心底"] },
      { pos: "n", senses: ["海，海渊，大洋", "深处，深渊", "深度", "正当中"] },
      { pos: "adj", senses: ["深的，有…深的", "深刻的，深奥的", "深沉的"] },
    ],
    [
      { pos: "adv", senses: ["深入地"] },
      { pos: "n", senses: ["深海"] },
      { pos: "adj", senses: ["难懂的"] },
    ],
    { maxPerGroup: 7, maxExtraPerGroup: 3 }
  );
  expect(merged).toEqual([
    { pos: "adv", senses: ["迟，晚", "深深地", "在深处，至深处", "在内心深处，在心底"] },
    { pos: "n", senses: ["海，海渊，大洋", "深处，深渊", "深度", "正当中"] },
    { pos: "adj", senses: ["深的，有…深的", "深刻的，深奥的", "深沉的", "难懂的"] },
  ]);
});
