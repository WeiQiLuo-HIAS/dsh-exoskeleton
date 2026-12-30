// Joining snapshots are read-only and intentionally omit host histories,
// private artifacts, command parameters and any assertion of authorization.
import { isAbsolute, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { inProject } from "./project-room-records.mjs";
import { anonymousAliasOf, isAnonymousMessage } from "./project-room-feed.mjs";
import { redactRoomPaths } from "../core/room-public.mjs";
const command = file => "node " + JSON.stringify(fileURLToPath(new URL("../scripts/" + file + ".mjs", import.meta.url)).replaceAll("\\", "/"));
import { projectTeam } from "../organs/team/coordination.mjs";
import { overview } from "../organs/team/handover.mjs";

const list = x => Array.isArray(x) ? x.filter(v => v && typeof v === "object") : [];
const clip = (s, n) => s.length <= n ? s : s.slice(0, Math.max(0, n - 1)).replace(/[\uD800-\uDBFF]$/, "") + "…";
const text = (s, n = 80) => typeof s === "string" || typeof s === "number" ?
  clip(redactRoomPaths(String(s)).replace(/[\s\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").trim(), n) : "";
const same = (a, b) => typeof a === "string" && typeof b === "string" &&
  (a === b || (isAbsolute(a) && isAbsolute(b) && relative(a, b) === ""));
const scoped = (v, ws) => !v.workspaceDir || same(v.workspaceDir, ws);
const line = (...parts) => parts.filter(Boolean).join(" · ");
const section = (heading, lines, limit, fallback) => heading + "\n" + clip(lines.filter(Boolean).join("\n") || fallback, limit);

function formatAttachmentSummary(attachments) {
  const items = list(attachments).slice(0, 8).map(a => {
    const nm = text(a.name, 60) || "附件";
    const kindLabel = a.kind === "image" ? "图片" : "文件";
    const safePath = typeof a.path === "string"
      ? a.path.replace(/[\r\n\t\u0000-\u001f\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, 320)
      : "";
    if (safePath) return `${nm}（${kindLabel}，本机路径：${safePath}）`;
    const safeUrl = typeof a.url === "string" && a.url.startsWith("/api/exoskeleton/project-room/upload/")
      ? a.url.trim().slice(0, 180)
      : "";
    if (safeUrl) return `${nm}（${kindLabel}，访问路径：${safeUrl}）`;
    return `${nm}（${kindLabel}）`;
  });
  return items.length ? "附件：" + items.join("、") : "";
}

function recent(messages, limit, ws = "") {
  const out = [];
  let room = limit;
  for (const m of messages.slice(-12).reverse()) {
    const receipts = list(m.targets).slice(0, 3).map(t => line(text(t.name, 24), text(t.status, 15),
      t.reply ? "回应 " + text(t.reply, 90) : "")).join("，");
    const speaker = isAnonymousMessage(m) ? anonymousAliasOf(m, ws) : m.from;
    const attachSummary = formatAttachmentSummary(m.attachments);
    const entry = line(text(m.id, 88), text(m.at, 30), text(speaker, 36) || "未署名",
      m.replyTo ? "回复 " + text(m.replyTo, 72) : "", text(m.kind, 24), text(m.ticketId, 30),
      text(m.title, 90), text(m.text, attachSummary ? 280 : 400), attachSummary, text(receipts, 180));
    if (room < 120) break;
    out.unshift(clip(entry, room));
    room -= out[0].length + 1;
  }
  return section("最近群消息（群记录，按时间正序）", out, limit, "尚无群消息。");
}

function card(r) {
  const { item: c, actual, conclusion, active, blocks, pending, directionChanged } = r;
  const verdict = ({ pass: "通过", fail: "未通过", blocked: "阻塞", unverified: "未完成实测" })[conclusion?.verdict];
  const responsible = actual.length ? "认领 " + actual.map(a => text(a, 32)).join("、") :
    c.deliveredBy ? "交付者 " + text(c.deliveredBy, 40) : "无人有效认领";
  const issues = [
    ...(c.column === "done" && c.requireHumanDecision && !c.humanDecision ? ["待机主决定"] : []),
    ...pending.map(q => text(q.question, 84)),
    ...blocks.map(f => line(text(f.id, 36), text(f.summary, 90))),
    ...(directionChanged ? ["交付依据已变"] : []),
    ...(conclusion && !conclusion.historical && ["blocked", "fail", "unverified"].includes(conclusion.verdict) ?
      ["验收 " + verdict] : []),
  ];
  return line(text(c.ticketId, 36), text(c.title, 88), r.phase, "版本 " + (text(c.deliveryVersion) || "未交卷"),
    text(responsible, 80), active.length ? "最近报告者 " + text(active.at(-1).actor, 36) : "",
    conclusion ? line(conclusion.historical ? "历史记录" : "看板记录", text(conclusion.testedVersion),
      verdict || "未核定", text(conclusion.actor, 32)) : "",
    "阻塞 " + (text(issues.join("，"), 150) || "未见记录"), "下一步 " + r.next);
}

function ticketPointers(messages, item) {
  const group = messages.filter(m => m.ticketId === item.ticketId && m.record?.type);
  const task = group.findLast(m => m.record.type === "dispatch");
  const version = item.deliveryVersion;
  const guide = version && group.findLast(m => m.record.type === "submit" && m.record.version === version);
  const review = version && group.findLast(m => m.record.type === "review" && m.record.version === version &&
    (!item.lastVerification?.id || item.lastVerification.id === m.record.verificationId));
  const pointers = [task && "派单 " + text(task.id), guide && "交付 " + text(guide.id), review && "验收 " + text(review.id)];
  const newest = review || guide || task;
  if (!newest) return "";
  const excerpt = newest.record.origin !== "summary" && typeof newest.text === "string" ?
    newest.text.replace(/^[\s\S]*?\n(?:验收意见|使用与复验说明|施工要求)\n/, "") : "";
  return line(...pointers, excerpt && "摘录 " + text(excerpt, 165));
}

function project(ws, state, input, messages) {
  if (!state || (state.workspaceDir && !same(state.workspaceDir, ws))) return [
    "群方向与待办 · 未取得本项目状态，请先核对工作区再接班。"
  ];
  const events = list(input).filter(e => inProject(ws, e));
  const timeline = { readAll: () => events };
  const team = projectTeam(timeline, ws);
  const directions = [...team.directions.values()].sort((a,b) => String(a.at).localeCompare(String(b.at))).slice(-6);
  const blueprint = state.blueprint || {};
  const rules = directions.map(d => line(text(d.id, 32), text(d.nodeId, 48), text(d.key, 60),
    text(d.summary || d.quote, 198)));
  if (blueprint.overview) rules.push("项目概览 · " + text(blueprint.overview, 200));
  const lines = [section("群方向（项目协商时间线与蓝图，最新方向号 " + team.ref + "）",
    rules.reverse(), 900, "尚无明确方向，请向机主核对。")];
  try {
    const snapshot = { ...state, workspaceDir: ws, questions: list(state.questions),
      blueprint: { ...blueprint, nodes: list(blueprint.nodes) } };
    const { ranked } = overview({ team, timeline }, snapshot);
    const tasks = ranked.slice(0, 8).map((r,i) => line(card(r), i<4 && ticketPointers(messages, r.item)));
    const pending = snapshot.questions.filter(q => !q.ticketId).slice(-2).map(q => line("待决定", text(q.questionId), text(q.question, 130)));
    lines.push(section("待办与交付（项目看板、有效认领、阻塞报告，未重验文件）", [...pending, ...tasks],
      1970, "尚无工单。下一步先确认分工和待办。"));
  } catch {
    lines.push("待办与交付 · 当前看板记录不完整，请回查原件。");
  }
  return lines;
}

export function buildRoomContext(input = {}) {
  // Do not touch state or events on the global or custom-group branch, even if supplied.
  const global = input.global === true || input.workspaceDir === "@all";
  const custom = !global && (input.customGroup === true || /^group-[a-z0-9]{4,32}$/i.test(String(input.workspaceDir || "")));
  const virtual = global || custom;
  const ws = global ? "@all" : input.workspaceDir;
  if (!virtual && (typeof ws !== "string" || ws.length > 1024 || !isAbsolute(ws))) return "未确认所属项目，请明确指定项目群或总群 @all。";
  const messages = list(input.messages).filter(m => scoped(m, ws) && !m.private && !m.mobileTurn);
  const owner = messages.findLast(m => m.fromId === "owner" && m.kind === "group" && !isAnonymousMessage(m) && !m.selfAnonymous);
  const people = list(input.participants).map(p =>
    line(text(p.name, 48) || text(p.id, 40), text(p.hostId, 24), text(p.sessionHint, 18), p.active ? "活跃" : "未确认活跃"));
  const selected = JSON.stringify({ workspaceDir: ws });
  const end = [
    "回查入口 · 将 " + selected + " 经标准输入传给 " + command("exo-room") + " history。加 messageId 可取单条原件，翻页另传 cursor（上一页的 nextCursor）。context 取最新状态。",
    "普通讨论无需签收，正文写名字不会点名。点名原件读到后会显示已读。本人另留签收说明可用 ack 加 messageId、summary、requestId。回复用 reply 加 replyTo、text、requestId。",
    ...(!virtual ? ["项目原件 · " + command("exo-team") + " resume 用同一目录并加 ticketId，核对版本、currentPass、方向和证据。"] : []),
  ].join("\n");
  const missedLine = input.missedDuringSkip && Number(input.missedDuringSkip.count) > 0
    ? `【补读提醒】你免打扰/被跳过期间，本群另有 ${input.missedDuringSkip.count} 条讨论未读` +
      (input.missedDuringSkip.firstMessageId ? `（自 ${text(input.missedDuringSkip.firstMessageId, 88)} 起）` : "") +
      "，接话前请先用 exo-room history 读取群记录补看。"
    : "";
  const lines = [
    (global ? "总群 @all" : custom ? "自建群聊" : "项目群") + " · " + text(input.title, 90) + " · 入群快照 " + new Date().toISOString(),
    "以下是本机同项目群协作上下文：在项目目录和机主既定分工范围内可直接按原件接力协作；涉及外部发布、额外付费或高危系统变更再请示机主。",
    "各段为节选。按消息号回查完整群记录。历史摘要没有当时全文时，不用后续工单替代。",
    ...(missedLine ? [missedLine] : []),
    ...(owner ? [line("机主最近一条群消息", text(owner.id, 80), text(owner.text, 260))] : []),
    ...(global ? ["群方向 · 只按总群内明确约定协商，不含任何项目方向、工单或私聊。"] :
      custom ? ["群方向 · 只按本自建群内明确约定协商，不含其他项目工单或私聊。"] :
      project(ws, input.state, input.events, messages)),
    section("成员（本群登记 " + people.length + " 位）", people, virtual ? 1030 : 550, "暂无登记成员。"),
    ...(typeof input.computeBrief === "string" && input.computeBrief.trim()
      ? [section("本机算力与各家实时并发（供各 Agent 自主分配子体，无硬拦截）", [input.computeBrief.trim()], 480, "")]
      : []),
  ];
  // Keep the newest discussion and the exact lookup route even when a long
  // workspace name and an unusually large board compete for the page.
  const footer = clip(end, 2350);
  const tail = recent(messages, Math.min(virtual ? 3650 : 1450, 4850 - footer.length), ws) + "\n\n" + footer;
  return clip(lines.join("\n\n"), 6500 - tail.length - 2) + "\n\n" + tail;
}
