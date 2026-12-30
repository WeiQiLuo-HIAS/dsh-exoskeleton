import { isAbsolute } from "node:path";

const HELP = [
  "exo ticket T-0001 --workspace <项目绝对目录> [--json]",
  "只读该项目的工单、使用说明与验收原文。--json 保留完整字段和校验凭据。",
].join("\n");

function displayTicket(t) {
  const column = { backlog: "待开始", "in-progress": "进行中", "in-review": "待验收", done: "已完成" };
  // The project-team API reserves these trailing machine comments for its
  // delivery binding. Keep authors' Markdown intact, including other comments.
  const guide = t.usageGuideMd?.replace(/(?:\r?\n+<!-- exo-(?:preview|versions|basis|files-v1) [^\r\n]* -->)+\s*$/, "");
  const changed = t.deliveryVersion && t.directionCurrent === false;
  const decision = t.reviewState?.currentDirection;
  const requirement = decision?.quote || decision?.summary;
  return [
    t.title || t.ticketId,
    [column[t.column] || t.column, t.held && "已暂停", t.reviewState?.label,
      t.reworkCount && "返工 " + t.reworkCount + " 次"].filter(Boolean).join(" · "),
    changed && requirement && "本章最近决定\n" + requirement,
    changed && t.reviewState?.chapterSummary && t.reviewState.chapterSummary !== requirement &&
      "当前章节说明\n" + t.reviewState.chapterSummary,
    changed && "请先核对最新要求。以下是原工单和当时的记录。",
    t.ticketMd,
    t.deliverables?.length && "交付文件\n" + t.deliverables.map(p => "  " + p).join("\n"),
    guide && "使用说明\n" + guide,
    t.reviewMd && (changed || t.reviewState?.historical ? "历史验收记录\n" : "验收记录\n") + t.reviewMd,
  ].filter(Boolean).join("\n\n");
}

export async function runTicketCli(args, flags, { discoverDaemon, requestJson }) {
  if (flags.help) return console.log(HELP);
  for (const key of Object.keys(flags)) {
    if (!["workspace", "json", "runtime-file", "home"].includes(key) || flags[key] === null) {
      throw new Error("请核对 --" + key + "，运行 exo ticket --help 查看用法。");
    }
  }
  const [ticketId] = args;
  const workspace = flags.workspace;
  if (args.length !== 1 || !/^T-\d{4,}$/.test(ticketId) || ticketId.length > 120) {
    throw new Error("请指定一张工单，如 T-0001。");
  }
  if (!workspace || !isAbsolute(workspace) || workspace.split(/[\\/]/).includes("..")) {
    throw new Error("请用 --workspace 指定已挂载项目的绝对目录。");
  }
  const { apiBase } = await discoverDaemon(flags);
  const result = await requestJson(apiBase + "/ticket?" + new URLSearchParams({ workspace, ticketId }));
  if (result?.ok !== true || result.ticket?.ticketId !== ticketId) {
    throw new Error(result?.error || "未收到该工单的详情，请核对中枢版本与项目。");
  }
  console.log(flags.json ? JSON.stringify(result, null, 2) : displayTicket(result.ticket));
}
