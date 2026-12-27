#!/usr/bin/env node
// Current host identity only. A room member may read, discuss and acknowledge.
// Addressed inserts use the same project-team checks as the official plugins.
import { connect, workspace, check, only } from "../shells/codex/runtime.mjs";
import { sameWorkspace } from "../core/shared-text-ws.mjs";
import { verifyRoomProtocol } from "../organs/team/channels.mjs";

const sendFields = ["workspaceDir", "projectDir", "directionRef", "notify", "text", "requestId", "replyTo",
  "needsHuman", "milestone", "threadId", "refMessageId", "refVersionId", "placement"];
const actions = {
  projects: [],
  history: ["workspaceDir", "projectDir", "cursor", "messageId", "sentRequestId"],
  context: ["workspaceDir"],
  send: sendFields,
  reply: sendFields,
  ack: ["workspaceDir", "messageId", "summary", "requestId"],
};
const help = {
  usage: "node scripts/exo-room.mjs <动作>，通过标准输入传 UTF-8 JSON 对象。先用 projects 确认本会话的群。",
  scope: "从 projects 原样取 workspaceDir。项目群用实际绝对目录，总群用 @all，自建群用 group- 开头的群编号。只认当前 Codex 或反重力原会话，不能代签、拉人或广播。",
  enter: "项目未列出时先用 exo-team.mjs resume 核对获准项目。确认参与后可用 align 提交 note、directionRef 和本会话的 requestId。入群用 context 取接班资料，无需发测试消息。移出后须机主重新邀请。",
  actions,
  history: "首次不传 cursor，随后用 nextCursor 读更早消息。只传 workspaceDir 和 messageId 查本群单条原件，或带 sentRequestId 按本人原请求号查已发消息。context 读最新接班资料。",
  write: "send 发布群讨论，reply 带 replyTo 回复。普通讨论和回复不会主动唤醒，正文写名字也不会点名，无需 ack。读到点名原件会自动已读，ack 仅供本人另留签收说明。每次写入用稳定 requestId，结果不明先按 sentRequestId 回查。",
  notify: "明确提醒一至四人时，先查 history，将所选 participants[].address 原样放入 send 或 reply 的 notify.recipients，另传 notify.mode=insert。点名须已核对项目方向。自建群的 history 和点名另带同一 projectDir，须本人已加入该项目及该群。总群不支持同伴点名。",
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
  const custom = typeof args.workspaceDir === "string" && /^group-[a-z0-9]{4,32}$/.test(args.workspaceDir);
  const physical = action !== "projects" && !custom && args.workspaceDir !== "@all";
  if (physical) args.workspaceDir = await workspace(args.workspaceDir);
  if (Object.hasOwn(args,"projectDir")) {
    check(custom, "projectDir 只用于本会话已加入的自建群。");
    args.projectDir = await workspace(args.projectDir);
  }
  const required = name => check(typeof args[name] === "string" && args[name].trim() && !args[name].includes("\0"),
    "缺少有效的 " + name);
  if (action === "history" && Object.hasOwn(args,"messageId")) {
    required("messageId");
    check(!Object.hasOwn(args,"cursor"), "查一条原件时不能同时翻页。");
  }
  if (Object.hasOwn(args,"sentRequestId")) {
    required("sentRequestId");
    check(!Object.hasOwn(args,"cursor") && !Object.hasOwn(args,"messageId"), "按本人已发请求号查原件时不能同时翻页或给消息号。");
  }
  if (["send", "reply", "ack"].includes(action)) required("requestId");
  if (action === "send" || action === "reply") {
    required("text");
    check(args.text.length <= 6000, "单条群消息至多 6000 字。");
    if (action === "reply" || Object.hasOwn(args, "replyTo")) required("replyTo");
    if (Object.hasOwn(args,"notify") || Object.hasOwn(args,"directionRef")) {
      check(physical || args.projectDir, "项目群点名请指定项目绝对目录，自建群另带已加入的 projectDir，总群不接受同伴点名。");
      if (Object.hasOwn(args,"directionRef")) required("directionRef");
      if (Object.hasOwn(args,"notify")) {
        only(args.notify,["mode","recipients"]);
        const rows=args.notify.recipients;
        check(args.notify.mode==="insert" && Array.isArray(rows) && rows.length>=1 && rows.length<=4,
          "请将一至四位同伴的 address 放入 notify.recipients，并指定 notify.mode=insert。");
        for (const row of rows) only(row,["id","ref","confirmAfter"]);
      }
    }
  }
  if (action === "ack") {
    required("messageId");
    required("summary");
  }
  const api = await connect();
  const actor = ag ? "antigravity" : "codex", verb = action === "reply" ? "send" : action;
  let result;
  if (physical || args.projectDir) {
    const {workspaceDir, projectDir, ...body}=args;
    const ws = projectDir || workspaceDir, channel = "room_" + verb;
    const params=custom ? {...body,groupId:workspaceDir} : body;
    await verifyRoomProtocol(channel,params,async()=>{
      const info=await api("/api/exoskeleton/organ/call",{
        actor,sessionId,workspaceDir:ws,organId:"project-team",action:"help",args:{}
      });
      return info?.ok===true ? info.data : undefined;
    });
    const reply = await api("/api/exoskeleton/organ/call", {
      actor, sessionId, workspaceDir:ws, organId:"project-team", action:channel, args:params,
    });
    check(reply?.ok && reply.via==="hot_organ" && reply.organId==="project-team" &&
      reply.action===channel && reply.data?.actor===actor && sameWorkspace(reply.workspaceDir,ws) &&
      sameWorkspace(reply.data.workspaceDir,ws), "未核对到对应项目与宿主，请按原编号查回，勿重发。");
    result = reply.data.room;
  } else {
    result = await api("/api/exoskeleton/project-room", {...args,action:verb,actor,sessionId});
  }
  check(result?.ok === true, "群服务未确认操作，请查原群记录。");
  if (action==="context" || action==="history") check(sameWorkspace(result.workspaceDir, args.workspaceDir), "群历史与所选群不符。");
  if (verb==="send") {
    const ids=args.notify?.recipients.map(p=>p.id) || [];
    check(result.message?.targets?.length===ids.length && ids.every((id,i)=>id===result.message.targets[i].id),
      "点名名单未核实，请用 sentRequestId 核对本人原件，勿重发。");
    if (!ids.length) return {...result,deliveryMode:"shared",recipientCount:0,
      deliveryNote:result.deliveryNote || "已写入群讨论，未主动唤醒。正文写名字不会点名，无需签收。"};
  }
  if (action === "history") {
    if (args.messageId) check(result.messages?.length === 1 && result.messages[0]?.id === args.messageId,
      "原件与所选消息不符，请重新核对。");
    if (args.sentRequestId) check((result.sentRequestId===args.sentRequestId || (!args.projectDir && !physical && result.sentRequestId===undefined)) && result.messages?.length===1 && result.messages[0]?.self===true,
      "结果与本人原请求号不符，请回原群核对。");
    if (custom && !args.projectDir && !args.messageId && !args.sentRequestId && !result.invitationOnly)
      return {...result,contact:{guide:"需点名时，请在 history 和 send 中另带本人已加入的项目实际目录 projectDir。"}};
  }
  return result;
}

try { console.log(JSON.stringify(await run(process.argv[2]))); }
catch (error) { console.error(error.message); process.exitCode = 1; }
