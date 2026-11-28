// 导出收藏（旧版 StarsViewModel.Export）：CSV（单词、发音、释义、分类、上下文、来源、收藏时间）或易读的 TXT。
// NSH 没有「另存为」对话框：写到 ${dataDir}/exports/，再在资源管理器中选中该文件。
import process from "process";
import { run } from "process";
import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { MASTERY_LABEL } from "./lemma";
import { masteryOfStar, type Star } from "./store/library";

export type ExportFormat = "csv" | "txt";

const pad = (n: number) => String(n).padStart(2, "0");
export function formatTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function csvCell(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(stars: Star[]): string {
  const header = ["单词", "发音", "释义", "分类", "掌握程度", "上下文", "程序", "窗口", "收藏时间"];
  const rows = stars.map((s) =>
    [
      s.word,
      s.pronounce,
      s.explain,
      s.termType === "word" ? "单词" : "句子",
      MASTERY_LABEL[masteryOfStar(s)],
      s.context,
      s.app,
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
    if (s.app || s.title) lines.push(`来源：${[s.app, s.title].filter(Boolean).join(" · ")}`);
    lines.push(`收藏时间：${formatTime(s.createdAt)}`);
    return lines.join("\r\n");
  });
  return blocks.join("\r\n\r\n" + "-".repeat(40) + "\r\n\r\n") + "\r\n";
}

/** 写出导出文件，返回完整路径 */
export async function exportStars(stars: Star[], format: ExportFormat): Promise<string> {
  const dir = process.dataDir;
  if (!dir) throw new Error("没有数据目录");
  const folder = join(dir, "exports");
  await mkdir(folder, { recursive: true });
  const now = new Date();
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const path = join(folder, `收藏-${stamp}.${format}`);
  await writeFile(path, format === "csv" ? toCsv(stars) : toTxt(stars));
  return path;
}

/** 在资源管理器中选中文件（Windows）；失败静默 */
export function revealInExplorer(path: string): void {
  run("cmd.exe", ["/c", "explorer", `/select,${path.replace(/\//g, "\\")}`], { timeoutMs: 8000 }).catch(() => {});
}

/** 打开文件夹 */
export function openFolder(path: string): void {
  run("cmd.exe", ["/c", "explorer", path.replace(/\//g, "\\")], { timeoutMs: 8000 }).catch(() => {});
}
