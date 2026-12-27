#!/usr/bin/env node
// Current host identity only. A room member may read, discuss and acknowledge.
// Inviting or waking other sessions is deliberately not available here.
import { connect, workspace, check, only } from "../shells/codex/runtime.mjs";
import { sameWorkspace } from "../core/shared-text-ws.mjs";

const actions = {
  projects: [],
  history: ["workspaceDir", "cursor", "messageId", "sentRequestId"],
  context: ["workspaceDir"],
  send: ["workspaceDir", "text", "requestId", "replyTo", "needsHuman", "milestone", "threadId", "refMessageId", "refVersionId", "placement"],
  reply: ["workspaceDir", "text", "requestId", "replyTo", "needsHuman", "milestone", "threadId", "refMessageId", "refVersionId", "placement"],
  ack: ["workspaceDir", "messageId", "summary", "requestId"],
};
const help = {
  usage: "node scripts/exo-room.mjs <动作>，通过标准输入传 UTF-8 JSON 对象。先用 projects 确认本会话的群。",
  scope: "总群用 @all，项目群用群列表中的绝对 workspaceDir。必须在实际 Codex 或反重力会话内调用，不能代签、邀请或点名触发。",
  actions,
  history: "首次不传 cursor，随后用 nextCursor 读更早消息。也可只传 workspaceDir 和 messageId 查本群单条完整原件。context 读最新接班资料。",
  write: "send 发布群讨论，reply 回复原消息，ack 只确认本人已读。每次写入须传稳定 requestId，重试沿用原号和原文。",
};

async function run(action) {
  if (!action || ["--help", "-h", "help"].includes(action)) return help;
  check(process.argv.length === 3 && Object.hasOwn(actions, action), "仅接受群动作名，参数通过标准输入提供。");
  const ag = process.env.ANTIGRAVITY_CONVERSATION_ID?.trim();
  const codex = process.env.CODEX_THREAD_ID?.trim();
  check(!!ag !== !!codex, "需要唯一的原会话身份，请在发起工作的 Codex 或反重力会话中调用。");
  const sessionId = ag || codex;
  check(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(sessionId), "未取得有效的原会话编号。");
  let raw = "";
  process.stdin.setEncoding("utf8");
  if (!process.stdin.isTTY || action !== "projects") {
    for await (const chunk of process.stdin) {
      check(raw.length + chunk.length <= 65536, "输入过长，请缩短消息。");
      raw += chunk;
    }
  }
  let args;
  try { args = JSON.parse(raw.replace(/^\uFEFF/, "").trim() || "{}"); }
  catch { throw Error("标准输入需要有效的 UTF-8 JSON 对象。"); }
  only(args, actions[action]);
  if (action !== "projects" && args.workspaceDir !== "@all" && !/^group-[a-z0-9]{4,32}$/.test(String(args.workspaceDir || ""))) args.workspaceDir = await workspace(args.workspaceDir);
  const required = name => check(typeof args[name] === "string" && args[name].trim() && !args[name].includes("\0"),
    "缺少有效的 " + name);
  if (action === "history" && Object.hasOwn(args,"messageId")) {
    required("messageId");
    check(!Object.hasOwn(args,"cursor"), "查一条原件时不能同时翻页。");
  }
  if (["send", "reply", "ack"].includes(action)) required("requestId");
  if (action === "send" || action === "reply") {
    required("text");
    check(args.text.length <= 6000, "单条群消息至多 6000 字。");
    if (action === "reply" || Object.hasOwn(args, "replyTo")) required("replyTo");
  }
  if (action === "ack") {
    required("messageId");
    required("summary");
  }
  const api = await connect();
  const result = await api("/api/exoskeleton/project-room", {
    ...args, action: action === "reply" ? "send" : action, actor: ag ? "antigravity" : "codex", sessionId,
  });
  check(result?.ok === true, "群服务未确认操作，请查原群记录。");
  if (action === "history") {
    check(sameWorkspace(result.workspaceDir, args.workspaceDir), "群历史与所选群不符。");
    if (args.messageId) check(result.messages?.length === 1 && result.messages[0]?.id === args.messageId,
      "原件与所选消息不符，请重新核对。");
  }
  return result;
}

try { console.log(JSON.stringify(await run(process.argv[2]))); }
catch (error) { console.error(error.message); process.exitCode = 1; }
