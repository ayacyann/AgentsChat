import type { Route } from "./engines";
import type { Thread } from "./sessions";
import type { Job, Project } from "./projects/schema";
import { phases } from "./projects/schema.ts";

function safeFilename(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return cleaned || "agentschat-export";
}

function downloadMarkdown(filename: string, content: string): boolean {
  try {
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename.endsWith(".md") ? filename : `${filename}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

export function formatSoloMarkdown(
  thread: Thread,
  titleOf: (route: Route) => string,
): string {
  const heading = thread.title?.trim() || (thread.mode === "team" ? "双模型协作记录" : "单聊对话记录");
  const lines: string[] = [
    `# ${heading}`,
    "",
    `> 导出时间：${new Date().toLocaleString("zh-CN")}`,
    "",
  ];
  for (const row of thread.rows) {
    if (row.kind === "runtime") continue;
    if (row.kind === "user" || (!row.model && !row.extra)) {
      lines.push("## 用户", "", row.text.trim(), "");
      continue;
    }
    const route = row.extra ?? (row.model ? thread.slots[row.model] : undefined);
    const speaker = route ? titleOf(route) : "助手";
    const stage = row.stage ? ` · ${row.stage}` : "";
    lines.push(`## ${speaker}${stage}`, "", row.text.trim(), "");
  }
  return lines.join("\n");
}

export function formatProjectMarkdown(
  project: Project,
  job: Job,
  history: readonly Job[] = [],
): string {
  const v = job.view;
  const lines: string[] = [
    `# ${project.name} · ${job.spec.title}`,
    "",
    `- 状态：${phases[v.status] || v.status}`,
    `- 项目目录：\`${project.path}\``,
    `- 导出时间：${new Date().toLocaleString("zh-CN")}`,
    "",
    "## 目标",
    "",
    job.spec.goal.trim(),
    "",
  ];
  if (v.summary?.trim()) {
    lines.push("## 交付摘要", "", v.summary.trim(), "");
  }
  if (v.changes.length) {
    lines.push("## 文件变更", "");
    for (const c of v.changes) {
      lines.push(`- \`${c.nature}\` \`${c.path}\` (${c.bytes} bytes)`);
    }
    lines.push("");
  }
  if (v.cells.length) {
    lines.push("## 任务记录", "");
    v.cells.forEach((cell, i) => {
      const member = job.spec.members[cell.model - 1];
      lines.push(`### #${i + 1} ${cell.title} (${member?.label || "未指定"} · ${cell.state})`, "");
      const latest = cell.responses?.filter((r) => r.kind === "reply").slice(-1)[0];
      if (latest?.text.trim()) {
        lines.push(latest.text.trim(), "");
      }
    });
  }
  if (history.length) {
    lines.push(`## 历史轮次 (${history.length})`, "");
    history.forEach((item, idx) => {
      lines.push(`- 第 ${idx + 1} 轮：${item.spec.title} · ${phases[item.view.status] || item.view.status}`);
    });
    lines.push("");
  }
  return lines.join("\n");
}

export function exportSoloMarkdown(thread: Thread, titleOf: (route: Route) => string): boolean {
  const name = safeFilename(thread.title?.trim() || thread.rows[0]?.text?.slice(0, 32) || "chat");
  return downloadMarkdown(`${name}.md`, formatSoloMarkdown(thread, titleOf));
}

export function exportProjectMarkdown(
  project: Project,
  job: Job,
  history: readonly Job[] = [],
): boolean {
  const name = safeFilename(`${project.name}-${job.spec.title}`);
  return downloadMarkdown(`${name}.md`, formatProjectMarkdown(project, job, history));
}
