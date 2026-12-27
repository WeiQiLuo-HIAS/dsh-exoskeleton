// The authenticated shell supplies the identity. A participant can publish a
// discussion or acknowledge its own copy, never act as the machine owner.
import { check, only } from "./common.mjs";
import { forParticipant } from "./room-address.mjs";
export const channelReads = ["room_history", "room_context", "report_devices", "report_status"];
export const channelWrites = ["room_send", "room_ack", "report", "report_cancel"];
const fields = {
  room_history: ["global", "cursor", "messageId"], room_context: ["global"],
  room_send: ["global", "notify", "text", "replyTo", "requestId"], room_ack: ["global", "messageId", "summary", "requestId"],
  report_devices: [], report_status: ["deviceId", "reportId"], report_cancel: ["deviceId", "reportId"],
  report: ["deviceId", "reportId", "title", "text", "updateSha256"],
};
const names = { report_devices: "devices", report_status: "status", report_cancel: "cancel", report: "queue" };
const TRUSTED_DEVICE_ACTORS = new Set(["antigravity", "codex", "dsh", "mcp-http"]);
const TRUSTED_SESSIONLESS_ROOM_ACTORS = new Set(["antigravity", "codex", "mcp-http"]);
const ROOM_READ_ACTIONS = new Set(["room_history", "room_context"]);
export async function participantChannel(api, action, params, { room, report }) {
  const { actor, sessionId, ws } = api;
  const cleanSessionId = typeof sessionId === "string" ? sessionId.trim() : "";
  const isSessionlessRoomRead = !cleanSessionId && ROOM_READ_ACTIONS.has(action) && TRUSTED_SESSIONLESS_ROOM_ACTORS.has(actor);
  if (action === "report_devices") {
    check(TRUSTED_DEVICE_ACTORS.has(actor),
      "请在已接入项目的受信任入口查看已配对手机。");
  } else if (isSessionlessRoomRead) {
    // Trusted resident local MCP entry (Antigravity / mcp-http) read-only observer
  } else {
    check(["antigravity", "codex", "dsh"].includes(actor) && !!cleanSessionId,
      "请在已接入项目的原会话使用群聊和手机汇报。");
  }
  only(params, fields[action]);
  const allowedKeys = new Set(fields[action] || []);
  const cleanParams = Object.fromEntries(Object.entries(params).filter(([k]) => allowedKeys.has(k)));
  if (channelWrites.includes(action)) api.assertCurrent();
  if (action.startsWith("room_")) {
    check(typeof room === "function", "当前中枢未接入群聊。");
    const { global = false, notify, ...args } = cleanParams;
    check(typeof global === "boolean", "global=true 进入总群，否则只看当前项目。");
    const addressCap = cleanSessionId ? forParticipant(api, action, global, notify) : {};
    const result = await room({
      ...args,
      ...addressCap,
      actor,
      ...(cleanSessionId ? { sessionId: cleanSessionId } : {}),
      workspaceDir: global ? "@all" : ws,
      action: action.slice(5),
    }, isSessionlessRoomRead ? { trustedReadOnlyObserver: true } : undefined);
    check(result.ok, result.error || "未确认群聊结果。");
    if (action==="room_history" && !global && !cleanParams.messageId) {
      const choices=result.participants?.filter(p=>p.address).length??0;
      return {room:{...result,contact:{choices,guide:choices?
        "room_send 默认发布共享讨论。直接提醒时请明确选择一至四位同伴，将所选 participants[].address 原样放入 notify.recipients，另传 notify.mode=insert。回复默认不唤醒。":
        "当前没有可直接点名的同伴。请核对本项目、群成员及宿主目录。可以发普通共享讨论。"}}};
    }
    if (action==="room_send") {
      const n=result.message?.targets?.length??0;
      return {room:{...result,deliveryMode:n?"addressed":"shared",recipientCount:n,
        deliveryNote:n?"已记录点名，请逐人核对投递与签收。":"已写入群讨论。未主动唤醒其他会话。"}};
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
