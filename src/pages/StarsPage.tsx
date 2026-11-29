// 主窗口「收藏」：按掌握程度筛选（全部 / 新词 / 学习中 / 已掌握 / 常查），按类型筛选（单词 / 句子），
// 搜索（Ctrl+F，Enter 直接查词），虚拟列表，多选（Ctrl 点选、Shift 连选、Ctrl+A、Esc），
// 标为已掌握、删除（可撤销）。旧版对应：Views/Stars.xaml + StarsViewModel。
// 动效：筛选下划线滑动（Tabs）；首次进入前 10 行波浪上浮；行悬停底色；删除后底部轻提示滑入。
import { computed, createMotion, keymap, signal, untracked, List, Text, View, type PressEvent } from "nsh";
import { Menu as NativeMenu, Window } from "nsh/desktop";
import { speak } from "../audio";
import {
  Badge,
  Button,
  Empty,

  IconButton,
  ListRow,
  Menu,
  MenuItem,
  Tabs,
  TextField,
  createToaster,
  motion,
  type IconName,
} from "../ui";
import {
  allStars,
  frequentUnstarred,
  keyOf,
  libraryLoaded,
  libraryLoadError,
  allLookups,
  masteryOfStar,
  removeStars,
  restoreStars,
  setMastered,
  type Star,
} from "../store/library";
import { MASTERY_LABEL, type Mastery } from "../lemma";
import { MasteryBadge, NextReview, nextReviewText } from "../components/Mastery";
import { lookupInMain, openDetail } from "../store/nav";
import { exportStars, revealInExplorer, type ExportFormat } from "../export";
import { READING_SERIF } from "../ui/fonts";

type MasteryFilter = "all" | Mastery | "frequent";
type TypeFilter = "all" | "word" | "sentence";

/** 有道发音（美式），和旧版一致；失败记日志 */
export function playWord(word: string) {
  void speak(word);
}

interface RowAction {
  /** 稳定的 id（测试与 key 用） */
  id: string;
  label: string;
  icon: IconName;
  destructive?: boolean;
  run: () => void;
}

export function StarsPage() {
  const filter = signal<MasteryFilter>("all");
  const typeFilter = signal<TypeFilter>("all");
  const query = signal("");
  const searchOpen = signal(false);
  const selected = signal<Set<string>>(new Set());
  let anchor: string | null = null;
  const toaster = createToaster();
  // 首次进入的波浪只播一次；之后创建的行（滚动、筛选）直接显示
  let waved = false;
  setTimeout(() => (waved = true), 800);

  // 每个词的查询次数（一次遍历查词记录）
  const lookupCounts = computed(() => {
    const m = new Map<string, number>();
    for (const l of allLookups()) m.set(keyOf(l.word), (m.get(keyOf(l.word)) ?? 0) + 1);
    return m;
  });

  const matchesQuery = (s: Star) => {
    const q = query().trim().toLowerCase();
    return !q || s.word.toLowerCase().includes(q) || s.explain.toLowerCase().includes(q);
  };

  const rows = computed(() =>
    allStars().filter(
      (s) =>
        (filter() === "all" || filter() === "frequent" || masteryOfStar(s) === filter()) &&
        (typeFilter() === "all" || s.termType === typeFilter()) &&
        matchesQuery(s)
    )
  );
  const frequent = computed(() => {
    const q = query().trim().toLowerCase();
    return frequentUnstarred().filter((f) => !q || f.word.toLowerCase().includes(q));
  });

  const counts = computed(() => {
    const c = { all: 0, new: 0, learning: 0, mastered: 0 };
    for (const s of allStars()) {
      c.all++;
      c[masteryOfStar(s)]++;
    }
    return c;
  });

  // ---------- 选择 ----------
  const isSelected = (word: string) => selected().has(keyOf(word));
  const clearSelection = () => {
    selected.set(new Set());
    anchor = null;
  };
  function pressRow(star: Star, e: PressEvent) {
    const k = keyOf(star.word);
    if (e.modifiers.shift && anchor) {
      const list = rows();
      const a = list.findIndex((s) => keyOf(s.word) === anchor);
      const b = list.findIndex((s) => keyOf(s.word) === k);
      if (a >= 0 && b >= 0) {
        const [from, to] = a < b ? [a, b] : [b, a];
        selected.set(new Set(list.slice(from, to + 1).map((s) => keyOf(s.word))));
        return;
      }
    }
    if (e.modifiers.control || e.modifiers.platform) {
      const next = new Set(selected());
      if (next.has(k)) next.delete(k);
      else next.add(k);
      selected.set(next);
      anchor = k;
      return;
    }
    anchor = k;
    selected.set(new Set([k]));
    if (e.clickCount >= 2 || e.clickCount === 0) openDetail(star.word);
  }

  // ---------- 操作 ----------
  function remove(words: string[]) {
    const removed = removeStars(words);
    clearSelection();
    if (!removed.length) return;
    toaster.show({
      icon: "trash",
      text: removed.length === 1 ? `已删除「${removed[0].word}」` : `已删除 ${removed.length} 项`,
      action: { label: "撤销", onPress: () => restoreStars(removed) },
    }, { timeout: 5000 });
  }

  /** 页面宽度：窄于 420pt 时行尾只留「详情 / 掌握 / 删除」 */
  const pageWidth = signal(Number.POSITIVE_INFINITY);
  const compact = () => pageWidth() < 420;

  function actionsFor(star: Star): RowAction[] {
    const mastered = masteryOfStar(star) === "mastered" && star.mastered;
    return [
      { id: "lookup", label: "查询", icon: "search", run: () => lookupInMain(star.word) },
      { id: "detail", label: "详情", icon: "bookOpen", run: () => openDetail(star.word) },
      { id: "speak", label: "发音", icon: "volume", run: () => playWord(star.word) },
      mastered
        ? { id: "mastered", label: "取消已掌握", icon: "rotateCcw", run: () => setMastered([star.word], false) }
        : { id: "mastered", label: "标为已掌握（不再复习）", icon: "circleCheck", run: () => setMastered([star.word], true) },
      { id: "delete", label: "删除", icon: "trash", destructive: true, run: () => remove([star.word]) },
    ];
  }

  // ---------- 键盘 ----------
  keymap.bind(
    {
      "mod+f": () => searchOpen.set(true),
      "mod+a": () => selected.set(new Set(untracked(rows).map((s) => keyOf(s.word)))),
      escape: () => {
        if (selected().size) clearSelection();
        else if (query()) query.set("");
        else if (searchOpen()) searchOpen.set(false);
        else Window.get("main")?.close();
      },
      delete: () => {
        if (selected().size) remove(untracked(rows).filter((s) => isSelected(s.word)).map((s) => s.word));
      },
    },
    { when: "notEditing" }
  );

  const tabOptions = () => [
    { value: "all", label: "全部", count: counts().all },
    { value: "new", label: MASTERY_LABEL.new, count: counts().new },
    { value: "learning", label: MASTERY_LABEL.learning, count: counts().learning },
    { value: "mastered", label: MASTERY_LABEL.mastered, count: counts().mastered },
    { value: "frequent", label: "常查", count: frequent().length },
  ];

  const selectedWords = () => rows().filter((s) => isSelected(s.word)).map((s) => s.word);

  function doExport(format: ExportFormat, only?: string[]) {
    const keys = only ? new Set(only.map(keyOf)) : null;
    const list = keys ? rows().filter((s) => keys.has(keyOf(s.word))) : rows();
    if (!list.length) return;
    exportStars(list, format)
      .then((path) =>
        toaster.show(
          { icon: "download", text: `已导出 ${list.length} 个词条`, action: { label: "打开位置", onPress: () => revealInExplorer(path) } },
          { timeout: 6000 }
        )
      )
      .catch((e: unknown) => toaster.show({ icon: "circleAlert", tone: "destructive", text: `导出失败：${String((e as Error)?.message ?? e)}` }));
  }

  const exportMenu = (only?: () => string[]) => (
    <Menu align="end" trigger={<Button size="sm" variant="ghost" icon="download" label="导出" disabled={!rows().length} />}>
      <MenuItem label="导出为 CSV（Excel）" onSelect={() => doExport("csv", only?.())} />
      <MenuItem label="导出为 TXT" onSelect={() => doExport("txt", only?.())} />
    </Menu>
  );

  return (
    <View class="flex-1" onLayout={(e) => pageWidth.set(e.bounds.size.width)}>
      {/* 顶栏：掌握程度标签 + 类型筛选 + 搜索 */}
      <View class="px-4 pt-2">
        <Tabs
          accessibilityLabel="按掌握程度筛选"
          options={tabOptions()}
          value={filter()}
          onChange={(v) => {
            filter.set(v as MasteryFilter);
            clearSelection();
          }}
          trailing={
            <View class="flex-row items-center gap-0.5 pb-1">
              <Menu
                align="end"
                trigger={
                  <IconButton
                    size="sm"
                    icon="filter"
                    label="按类型筛选"
                    tone={typeFilter() === "all" ? "muted" : "primary"}
                    selected={typeFilter() !== "all"}
                  />
                }
              >
                <MenuItem label="全部类型" checked={typeFilter() === "all"} onSelect={() => typeFilter.set("all")} />
                <MenuItem label="单词" checked={typeFilter() === "word"} onSelect={() => typeFilter.set("word")} />
                <MenuItem label="句子" checked={typeFilter() === "sentence"} onSelect={() => typeFilter.set("sentence")} />
              </Menu>
              <IconButton
                testID="stars-search-toggle"
                size="sm"
                icon={searchOpen() ? "x" : "search"}
                tone="muted"
                label={searchOpen() ? "关闭搜索（Esc）" : "搜索（Ctrl+F）"}
                onPress={() => {
                  if (searchOpen()) query.set("");
                  searchOpen.update((v) => !v);
                }}
              />
            </View>
          }
        />
      </View>
      <If when={searchOpen()}>
        <View class="px-4 pt-2">
          <TextField
            testID="stars-search"
            size="sm"
            icon="search"
            autoFocus
            value={query()}
            onChange={(v) => query.set(v)}
            onSubmit={(t) => t.trim() && lookupInMain(t.trim())}
            placeholder="搜索，Enter 查词"
          />
        </View>
      </If>

      {/* 读词库失败：提示本次改动不会保存（不覆盖磁盘上的词库） */}
      <If when={libraryLoadError()}>
        <View class="mx-3 mt-2 rounded-(--radius) border border-destructive/40 bg-destructive/10 px-3 py-2">
          <Text testID="library-load-error" class="text-xs text-destructive">
            {libraryLoadError()}
          </Text>
        </View>
      </If>

      {/* 列表 */}
      <If when={filter() !== "frequent"}>
        <If
          when={rows().length}
          else={
            <If when={libraryLoaded()}>
              <If
                when={query().trim()}
                else={<Empty icon="star" tone="star" title="还没有收藏" description="查词时点标题栏的星标即可收藏，之后会出现在复习中" />}
              >
                <Empty
                  icon="search"
                  title={`没有找到「${query().trim()}」`}
                  action={<Button size="sm" icon="search" label="查词" onPress={() => lookupInMain(query().trim())} />}
                />
              </If>
            </If>
          }
        >
          <List
            testID="stars-list"
            each={rows()}
            keyExtractor={(s) => keyOf(s.word)}
            estimatedItemSize={52}
            class="flex-1"
            contentClass="px-2 py-2"
          >
            {(star, index) => {
              const enter = createMotion(waved || motion.motionOff() ? {} : { enter: motion.riseIn(motion.waveDelay(index())) });
              return (
                <View style={enter.style}>
                  <ListRow
                    testID={`star-row-${star().word}`}
                    accessibilityLabel={star().word}
                    selected={isSelected(star().word)}
                    onPress={(e) => pressRow(star(), e)}
                    onContextMenu={(e) =>
                      void NativeMenu.popup(
                        actionsFor(star()).map((a) => ({ label: a.label, onSelect: a.run })),
                        e.pagePosition
                      )
                    }
                  >
                    <View class="flex-1 gap-0.5">
                      <View class="flex-row items-baseline gap-2">
                        <Text class="text-foreground" style={{ fontFamily: READING_SERIF, fontSize: 16, lineHeight: 22, numberOfLines: 1 }}>
                          {star().word}
                        </Text>
                        <Text class="text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
                          {star().pronounce}
                        </Text>
                      </View>
                      <Text class="text-xs text-muted-foreground" style={{ numberOfLines: 1 }}>
                        {star().explain.replace(/\s*\n\s*/g, "；")}
                      </Text>
                    </View>
                    {/* 固定宽度的状态列：阶段标签 + 下一次复习 / 查询次数 */}
                    <View class="w-28 items-end gap-1">
                      <MasteryBadge star={star()} />
                      <If
                        when={nextReviewText(star())}
                        else={
                          <If when={(lookupCounts().get(keyOf(star().word)) ?? 0) > 0}>
                            <Text class="text-xs text-muted-foreground tabular-nums">查过 {lookupCounts().get(keyOf(star().word))} 次</Text>
                          </If>
                        }
                      >
                        <NextReview star={star()} />
                      </If>
                    </View>
                    {/* 行内操作：直接可点的图标按钮，悬停显示说明（右键菜单里也有同样的操作）；
                        页面窄于 420pt 时收起「查询」「发音」，给单词和释义留出宽度 */}
                    <View class="flex-row items-center">
                      <Each of={actionsFor(star()).filter((a) => !compact() || (a.id !== "lookup" && a.id !== "speak"))} key={(a) => a.id}>
                        {(a) => (
                          <IconButton
                            size="sm"
                            testID={`star-${a().id}-${star().word}`}
                            icon={a().icon}
                            tone="muted"
                            label={a().label}
                            onPress={a().run}
                          />
                        )}
                      </Each>
                    </View>
                  </ListRow>
                </View>
              );
            }}
          </List>
        </If>
      </If>

      {/* 常查未收藏 */}
      <If when={filter() === "frequent"}>
        <If when={frequent().length} else={<Empty icon="history" title="没有常查的词" description="查过 3 次以上、还没收藏的词会列在这里" />}>
          <List each={frequent()} keyExtractor={(f) => keyOf(f.word)} estimatedItemSize={44} class="flex-1" contentClass="px-2 py-2">
            {(item) => (
              <ListRow accessibilityLabel={item().word} onPress={() => lookupInMain(item().word)}>
                <Text class="flex-1 text-foreground" style={{ fontFamily: READING_SERIF, fontSize: 15, lineHeight: 20 }}>{item().word}</Text>
                <Badge tone="frequent" label={`查过 ${item().count} 次`} />
                <IconButton size="sm" icon="star" tone="muted" label="打开查词，在查词中收藏" onPress={() => lookupInMain(item().word)} />
              </ListRow>
            )}
          </List>
        </If>
      </If>

      {/* 底栏：条数，或多选时的批量操作 */}
      <View class="h-10 flex-row items-center gap-2 border-t border-border px-4">
        <If
          when={selected().size >= 2}
          else={
            <>
              <Text class="flex-1 text-xs text-muted-foreground">
                {filter() === "frequent" ? `${frequent().length} 个常查词` : `共 ${rows().length} 条`}
              </Text>
              {filter() !== "frequent" ? exportMenu() : null}
            </>
          }
        >
          <Text class="flex-1 text-xs text-foreground">已选 {selected().size} 项</Text>
          <Button size="sm" variant="ghost" icon="circleCheck" label="标为已掌握" onPress={() => setMastered(selectedWords(), true)} />
          <Button size="sm" variant="ghost" icon="rotateCcw" label="取消已掌握" onPress={() => setMastered(selectedWords(), false)} />
          {exportMenu(selectedWords)}
          <Button size="sm" variant="ghost" icon="trash" label="删除" onPress={() => remove(selectedWords())} />
          <IconButton size="sm" icon="x" tone="muted" label="取消选择（Esc）" onPress={clearSelection} />
        </If>
      </View>
      <toaster.Host />
    </View>
  );
}

