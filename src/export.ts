// 导出收藏：CSV（单词、发音、释义、分类、上下文、窗口、收藏时间）或易读的 TXT，
// 写到 ${dataDir}/exports/，再在资源管理器中选中该文件。
import { mkdir, writeFile } from "fs/promises";
import { openPath } from "nsh/desktop";
import { join } from "path";
import { MASTERY_LABEL } from "./lemma";
import { masteryOfStar, type Star } from "./store/library";
import { dataFile, formatTime, localDay, pad } from "./util";

export type ExportFormat = "csv" | "txt";

function csvCell(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(stars: Star[]): string {
  const header = ["单词", "发音", "释义", "分类", "掌握程度", "上下文", "窗口", "收藏时间"];
  const rows = stars.map((s) =>
    [
      s.word,
      s.pronounce,
      s.explain,
      s.termType === "word" ? "单词" : "句子",
      MASTERY_LABEL[masteryOfStar(s)],
      s.context,
      s.title,
      formatTime(s.createdAt),
    ]
      .map(csvCell)
      .join(",")
  );
  // BOM：Excel 按 UTF-8 打开中文不乱码
  return "﻿" + [header.join(","), ...rows].join("\r\n") + "\r\n";
}

export function toTxt(stars: Star[]): string {
  const blocks = stars.map((s) => {
    const lines = [`${s.word}${s.pronounce ? `  ${s.pronounce}` : ""}`];
    if (s.explain) lines.push(s.explain);
    if (s.context) lines.push(`上下文：${s.context}`);
    if (s.title) lines.push(`来源：${s.title}`);
    lines.push(`收藏时间：${formatTime(s.createdAt)}`);
    return lines.join("\r\n");
  });
  return blocks.join("\r\n\r\n" + "-".repeat(40) + "\r\n\r\n") + "\r\n";
}

/** 写出导出文件，返回完整路径 */
export async function exportStars(stars: Star[], format: ExportFormat): Promise<string> {
  const folder = dataFile("exports");
  if (!folder) throw new Error("没有数据目录");
  await mkdir(folder, { recursive: true });
  const now = new Date();
  const stamp = `${localDay(now).replaceAll("-", "")}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const path = join(folder, `收藏-${stamp}.${format}`);
  await writeFile(path, format === "csv" ? toCsv(stars) : toTxt(stars));
  return path;
}

/** 在资源管理器中打开文件夹；失败静默 */
export const openFolder = (path: string) => void openPath(path).catch(() => {});
