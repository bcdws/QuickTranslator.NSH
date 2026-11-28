// 学习阶段的统一展示（收藏列表、复习、收藏详情共用）：
// - 标签是英文（Poppins SemiBold）：New 灰、Learning 蓝、Mastered 琥珀；读屏仍读中文；
// - 学习中的第二行：一根细进度条（复习间隔离 21 天、视为掌握还有多远）+ 下一次复习的时间（到期时加粗）。
import { Text, View } from "nsh";
import { Badge, ProgressBar, type BadgeTone } from "../ui";
import { MASTERED_INTERVAL_MINUTES, MASTERY_LABEL, type Mastery } from "../lemma";
import { masteryOfStar, type Star } from "../store/library";
import { isDue } from "../review";

export const MASTERY_TONE: Record<Mastery, BadgeTone> = { new: "new", learning: "learning", mastered: "mastered" };

/**
 * 离掌握的进度（0–1）：已掌握为 1，新词为 0；学习中按「复习间隔 / 21 天」的平方根
 * （间隔是成倍增长的，线性比例会让前几次复习几乎看不出进展），最少显示 15%。
 * 例：10 分钟 15%，1 天 22%，3 天 38%，9 天 65%。
 */
export function masteryProgress(star: Star): number {
  const m = masteryOfStar(star);
  if (m === "mastered") return 1;
  if (m === "new") return 0;
  const ratio = Math.min(1, (star.review?.intervalMinutes ?? 0) / MASTERED_INTERVAL_MINUTES);
  return Math.max(0.15, Math.sqrt(ratio));
}

/** 下一次复习：「待复习」「明天复习」「3 天后复习」；已掌握 / 新词返回空 */
export function nextReviewText(star: Star, now = Date.now()): string {
  if (masteryOfStar(star) !== "learning" || !star.review) return "";
  if (isDue(star, now)) return "待复习";
  const minutes = Math.max(0, (star.review.dueAt - now) / 60000);
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} 分钟后复习`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} 小时后复习`;
  const days = Math.round(minutes / (24 * 60));
  return days <= 1 ? "明天复习" : `${days} 天后复习`;
}

/** 标签上的英文 */
export const MASTERY_LABEL_EN: Record<Mastery, string> = { new: "New", learning: "Learning", mastered: "Mastered" };

/** 学习阶段标签：英文，读屏读中文名称 */
export function MasteryBadge(props: { star: Star }) {
  const m = () => masteryOfStar(props.star);
  return <Badge script label={MASTERY_LABEL_EN[m()]} accessibilityLabel={MASTERY_LABEL[m()]} tone={MASTERY_TONE[m()]} />;
}

/** 学习中的进度与下一次复习：细进度条 + 「3 天后复习」；到期时文字加粗 */
export function NextReview(props: { star: Star }) {
  const text = () => nextReviewText(props.star);
  const pct = () => Math.round(masteryProgress(props.star) * 100);
  return (
    <View class="flex-row items-center gap-1.5">
      <View class="w-8">
        <ProgressBar size="xs" value={pct()} label={`离掌握 ${pct()}%`} />
      </View>
      <Text
        class="text-xs tabular-nums"
        classList={{ "text-foreground font-medium": text() === "待复习", "text-muted-foreground": text() !== "待复习" }}
        style={{ numberOfLines: 1 }}
      >
        {text()}
      </Text>
    </View>
  );
}
