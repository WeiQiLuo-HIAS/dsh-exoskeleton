// The authenticated shell supplies the identity. A participant can publish a
// discussion or acknowledge its own copy, never act as the machine owner.
import { check, only } from "./common.mjs";
import { forParticipant } from "./room-address.mjs";
export const channelReads = ["room_history", "room_context", "report_devices", "report_status"];
export const channelWrites = ["room_send", "room_ack", "room_status", "report", "report_cancel"];
const fields = {
  room_history: ["global", "groupId", "cursor", "messageId", "sentRequestId", "threadId", "participantsOnly"], room_context: ["global", "groupId"],
  room_send: ["global", "groupId", "notify", "text", "detail", "replyTo", "requestId", "needsHuman", "milestone",
    "threadId", "refMessageId", "refVersionId", "placement", "nextWork",
    "autoReplyTarget", "keepWorking", "done", "attachments", "mentionTargets"],
  room_ack: ["global", "groupId", "messageId", "summary", "requestId"],
  room_status: ["global", "groupId", "scope", "task", "etaMinutes", "etaText", "requestId"],
  report_devices: [], report_status: ["deviceId", "reportId"], report_cancel: ["deviceId", "reportId"],
  report: ["deviceId", "reportId", "title", "text", "updateSha256"],
};
const names = { report_devices: "devices", report_status: "status", report_cancel: "cancel", report: "queue" };
const TRUSTED_DEVICE_ACTORS = new Set(["antigravity", "codex", "dsh", "mcp-http"]);
const TRUSTED_SESSIONLESS_ROOM_ACTORS = new Set(["antigravity", "codex", "mcp-http"]);
export const canObserveProject = actor => TRUSTED_SESSIONLESS_ROOM_ACTORS.has(actor);
const ROOM_READ_ACTIONS = new Set(["room_history", "room_context"]);
// The room owns its timeline and both rosters. A JSON request cannot produce
// this binding. Resolve addresses only after checking both memberships there.
const customScope = Symbol("member-of-project-and-group");
export const customRoomScope = input => input[customScope];
const identityKeys = ["actor","actorHost","fromHost","hostId","sessionId","actorSessionId","fromSessionId","participantSessionId",
  "targetSessionId","targetHostId","asHost","workspaceDir","projectDir"];
// The shared only() tolerates extra metadata. Validate selectors before that
// metadata is stripped, since a default history read can open an entire page.
const selectors = ["detail","participantsOnly","groupId","global","sentRequestId","messageId","cursor","requestId","replyTo",
  "refMessageId","refVersionId","threadId","placement","notify",
  "autoReplyTarget","keepWorking","done","attachments","mentionTargets"];
const protocolFields = {detail:"roomDetail",participantsOnly:"participantsOnly",threadId:"threadHistory",groupId:"customGroupId",sentRequestId:"sentRequestId",notify:"projectAddresses"};
export function checkRoomIntent(action, params) {
  const has = key => Object.hasOwn(params,key);
  check(!identityKeys.some(has), "身份与项目由原会话入口提供，不能覆盖。");
  check(!has("roomId"), "project-team 请用 groupId 指定自建群，不能传 roomId。");
  check(!has("action") || params.action===action, "群动作与外层 action 不一致。");
  check(!has("args") && !has("payload"), "请将群参数放在同一个对象中，不能嵌套 args 或 payload。");
  const targets=["targets","targetIds","participantId","mentionSessionIds","mentions","mentionIds","recipients","recipientRefs","requireAddressed","broadcast","targetHostId","targetSessionId"];
  if (targets.some(has)) throw new Error("点名未发送。请先用 room_history 取本群 participants[].address，再把选中的完整对象放进 notify.recipients，指定 notify.mode=insert。");
  if (action==="room_send" && !has("text") && !has("attachments")) throw new Error("room_send 需 text 和 requestId。正文写名字不会点名。");
  if (action==="room_history") check(!has("requestId"), "按本人已发请求号回查请传 sentRequestId。");
  for (const key of selectors) {
    if (has(key)) check(fields[action]?.includes(key), action+" 不支持 "+key+"，请核对群动作。");
  }
  for (const key of ["autoReplyTarget", "keepWorking", "done"]) {
    if (has(key)) check(typeof params[key] === "boolean", key + " 须为布尔值。");
  }
  if (has("mentionTargets")) {
    check(Array.isArray(params.mentionTargets) && params.mentionTargets.length >= 1 && params.mentionTargets.length <= 4 &&
      params.mentionTargets.every(id => typeof id === "string" && /^p-[a-f0-9]{22}$/.test(id)),
      "mentionTargets 须为 1 至 4 位本群成员编号。");
  }
  if (has("attachments")) {
    check(Array.isArray(params.attachments) && params.attachments.length <= 6, "单条消息最多附带 6 个附件。");
  }
  if (has("global")) check(typeof params.global==="boolean", "global=true 进入总群。");
  if (has("groupId")) check(!params.global && typeof params.groupId==="string" && /^group-[a-z0-9]{4,32}$/.test(params.groupId),
    "请使用自建群 groupId，不能与总群混用。");
  if (action==="room_history") check(["sentRequestId","messageId","cursor"].filter(has).length<=1,
    "sentRequestId、messageId 和 cursor 只能选一项。");
  if (has("participantsOnly")) check(params.participantsOnly === true &&
    !["threadId","messageId","sentRequestId","cursor"].some(has), "只查成员时请勿混用消息筛选。");
  if (action==="room_history" && has("threadId"))
    check(!has("messageId") && !has("sentRequestId"), "按讨论串查阅时请勿混用单条原件号。");
  for (const key of ["sentRequestId","messageId","cursor","replyTo","refMessageId","threadId"]) {
    if (has(key)) check(typeof params[key]==="string" && params[key].trim() && !params[key].includes("\0"), "无效的 "+key);
  }
  if (has("notify")) {
    check(!params.global, "总群不支持同伴点名。");
    checkAddressShape(params.notify);
  }
}

// Probe once per operation. Checking the response alone cannot undo either
// a post in the default room or a read receipt already written by an old core.
export async function verifyRoomProtocol(action, params, getHelp) {
  checkRoomIntent(action,params);
  const required=Object.keys(protocolFields).filter(key=>Object.hasOwn(params,key) &&
    (key!=="threadId" || action==="room_history") && (key!=="detail" || String(params.detail??"").trim()));
  if (!required.length) return;
  const protocol=(await getHelp())?.roomProtocol;
  for (const key of required) check(protocol?.[protocolFields[key]]===true,
    key==="detail"?"当前项目通道未确认支持技术明细。正文和明细尚未送出，请先更新中枢。":
    "当前中枢未声明支持 "+key+"，本次未操作。请核对中枢版本。");
}

export function confirmRoomDetail(params,message) {
  if(typeof params.detail==="string" && params.detail.trim())
    check(message?.detail===params.detail,"群消息已有回执，技术明细未核对一致。请用 sentRequestId 查原号，勿重发。");
}

function checkAddressShape(notify) {
  const exactly=(obj,keys)=>obj && typeof obj==="object" && !Array.isArray(obj) && Object.keys(obj).every(k=>keys.includes(k));
  check(exactly(notify,["mode","recipients"]) && Array.isArray(notify.recipients) &&
    notify.recipients.every(r=>exactly(r,["id","ref","confirmAfter"])),
    "请使用本群 participants[].address 原件点名。将包含 id 和 ref 的完整对象放入 notify.recipients，不能只传成员编号或名字。");
}
export async function participantChannel(api, action, params, { room, report }) {
  const { actor, sessionId, ws } = api;
  const cleanSessionId = typeof sessionId === "string" ? sessionId.trim() : "";
  const isSessionlessRoomRead = !cleanSessionId && ROOM_READ_ACTIONS.has(action) && canObserveProject(actor);
  if (action === "report_devices") {
    check(TRUSTED_DEVICE_ACTORS.has(actor),
      "请在已接入项目的受信任入口查看已配对手机。");
  } else if (isSessionlessRoomRead) {
    // Public project events only. No participant identity is inferred.
  } else {
    check(["antigravity", "codex", "dsh"].includes(actor) && !!cleanSessionId,
      "请在已接入项目的原会话使用群聊和手机汇报。");
  }
  only(params, fields[action]);
  if (action.startsWith("room_")) checkRoomIntent(action,params);
  const allowedKeys = new Set(fields[action] || []);
  const cleanParams = Object.fromEntries(Object.entries(params).filter(([k]) => allowedKeys.has(k)));
  if (channelWrites.includes(action)) api.assertCurrent();
  if (action.startsWith("room_")) {
    check(typeof room === "function", "当前中枢未接入群聊。");
    const { global = false, groupId, notify, ...args } = cleanParams;
    if (groupId) check(cleanSessionId, "自建群需由已加入的原会话指定群编号。");
    const addressCap = groupId ? {
      [customScope]: { project:ws, bind:timeline=>forParticipant({
        ...api, ws:groupId, timeline, relay:null, directionRef:JSON.stringify([ws,api.directionRef]),
      },action,false,notify) },
    } : cleanSessionId ? forParticipant(api, action, global, notify) : {};
    const result = await room({
      ...args,
      ...addressCap,
      ...(notify!==undefined ? {requireAddressed:true} : {}),
      actor,
      ...(cleanSessionId ? { sessionId: cleanSessionId } : {}),
      workspaceDir: groupId || (global ? "@all" : ws),
      action: action.slice(5),
    }, isSessionlessRoomRead ? { trustedReadOnlyObserver: true } : undefined);
    check(result.ok, result.error || "未确认群聊结果。");
    if (action==="room_history" && !global && !cleanParams.messageId && !cleanParams.sentRequestId &&
        !result.invitationOnly && !isSessionlessRoomRead) {
      const choices=result.participants?.filter(p=>p.address).length??0;
      return {room:{...result,contact:{choices,guide:choices?
        "普通讨论和回复不唤醒，正文写名字也不会点名。明确提醒一至四位同伴时将所选 participants[].address 原样放入 notify.recipients，另传 notify.mode=insert。按 sentRequestId 查本人原件。":
        "当前没有可直接点名的同伴。请核对群成员及宿主目录。普通讨论不会唤醒，无需签收。"}}};
    }
    if (action==="room_send") {
      confirmRoomDetail(args,result.message);
      const n=result.message?.targets?.length??0;
      const waiting=Array.isArray(result.waitingHostTargets) && result.waitingHostTargets.length > 0;
      return {room:{...result,deliveryMode:n?"addressed":"shared",recipientCount:n,
        ...(waiting ? { notDelivered: true } : {}),
        roomLookup:{action:"room_history",args:{sentRequestId:args.requestId,
          ...(groupId?{groupId}:global?{global:true}:{})}},
        deliveryNote:result.deliveryNote || (n?"已记录点名，请按原请求号用 sentRequestId 核对每人投递与签收。":
          "已写入群讨论，未主动唤醒其他会话。正文写名字不会点名，无需签收。需要回应时请回复原消息。")}};
    }
    return { room: result };
  }
  check(typeof report === "function", "当前中枢未接入手机汇报。");
  // Keep raw params for mobile release/report so security-sensitive extra keys (e.g. spoofed update/url/sessionId)
  // are strictly rejected by the report handler instead of silently stripped.
  const result = await report({ ...params, action: names[action] }, { hostId: actor, sessionId: cleanSessionId, workspaceDir: ws });
  check(result.ok, result.error || "未核实汇报状态。");
  return { report: result };
}
