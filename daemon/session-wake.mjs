// On-demand local transport. Never creates another conversation, changes the
// foreground or starts a plugin. The receiving host owns the command.
import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

const outcomes = {
  ready: ["agentapi_present"],
  accepted: ["agentapi_exit_0"],
  rejected: ["agentapi_nonzero", "unverified_delivery", "invalid_target"],
  unknown: ["host_timeout", "host_disconnected"],
  unavailable: ["agentapi_missing", "cannot_start"],
};
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const unavailable = reason => ({ state: "unavailable", reason });
const unknown = reason => ({ state: "unknown", reason });
const cacheDir = home => join(home, "cache", "receivers");
const MAX_IPC_BODY = 4200;
// Keep even a fully escaped string under the receiver's 64 KiB frame and
// the native argument limit. Never dispatch a chopped user instruction.
export const DIRECT_BODY_LIMIT = 9000;
function wakeBody(delivery,body) {
  if (!delivery.directAsUser) return body.slice(0,MAX_IPC_BODY);
  if (body.length<=DIRECT_BODY_LIMIT) return body;
  return "ShellMind 手机长信 "+delivery.deliveryId+"，正文共 "+body.length+
    " 个字符。请先用 exo_bus("+JSON.stringify({op:"read_delivery",deliveryId:delivery.deliveryId})+
    ") 查本次原件全文后再处理。此提示不代替用户原话。";
}

export function receiverInfo(home) {
  try {
    const f = join(cacheDir(home), "antigravity.json");
    if (statSync(f).size > 2048) return null;
    const d = JSON.parse(readFileSync(f, "utf8"));
    if (d.v !== 1 || typeof d.id !== "string" || !uuid.test(d.id)) return null;
    const address = process.platform === "win32" ? "\\\\.\\pipe\\exo-inbox-" + d.id : join(tmpdir(), "exo-" + d.id + ".sock");
    return d.address === address ? { address, id: d.id } : null;
  } catch { return null; }
}

function request(receiver, delivery) {
  const { address, id } = receiver;
  const rawMsg = typeof delivery?.message === "string" && !delivery.message.includes("\0") ? delivery.message : "";
  const q = delivery ? {
    op: "notify",
    attempt: delivery.wake?.attempt || randomUUID(),
    deliveryId: delivery.deliveryId,
    targetSessionId: delivery.targetSessionId,
    ...(delivery.workspaceDir ? { workspaceDir: delivery.workspaceDir } : {}),
    ...(delivery.fromHost ? { fromHost: delivery.fromHost } : {}),
    ...(delivery.title ? { title: delivery.title } : {}),
    ...(rawMsg ? { message: wakeBody(delivery, rawMsg), messageLength: rawMsg.length,
      ...(delivery.directAsUser && rawMsg.length>DIRECT_BODY_LIMIT ? {noticeOnly:true} : {}) } : {}),
    ...(delivery.directAsUser === true ? { directAsUser: true } : {}),
    ...(delivery.model ? { model: delivery.model } : {}),
    ...(delivery.ticketLink?.ticketId ? { ticketId: delivery.ticketLink.ticketId } : {}),
  } : { op: "probe" };
  return new Promise(resolve => {
    let socket, raw = "", sent = false, done = false;
    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket?.destroy();
      resolve(result);
    };
    const failed = () => finish(sent && delivery ? unknown("receiver_disconnected") : unavailable("receiver_offline"));
    const timer = setTimeout(failed, delivery ? 18000 : 650);
    try {
      socket = createConnection(address);
      socket.once("error", failed);
      socket.once("close", failed);
      socket.once("connect", () => {
        sent = true;
        socket.write(JSON.stringify({ v: 1, id, ...q }) + "\n");
      });
      socket.setEncoding("utf8");
      socket.on("data", part => {
        if ((raw += part).length > 4096) return failed();
        if (!raw.includes("\n")) return;
        try {
          const r = JSON.parse(raw);
          if (r.v !== 1 || r.id !== id || !Object.hasOwn(outcomes, r.state) ||
              !outcomes[r.state].includes(r.reason) || (delivery && r.state === "ready") ||
              (!delivery && !["ready", "unavailable"].includes(r.state))) return failed();
          finish({ state: r.state, reason: r.reason });
        } catch { failed(); }
      });
    } catch { failed(); }
  });
}

export async function probeReceiver(home) {
  const receiver = receiverInfo(home);
  const r = receiver ? await request(receiver) : unavailable("receiver_not_loaded");
  return { hostId: "antigravity", ready: r.state === "ready", ...r, detail: explainWake(r) };
}

export function beginWake({ targetSessionId, workspaceDir, idempotencyKey }) {
  if (!uuid.test(targetSessionId)) return unavailable("uuid_required");
  const ws = workspaceDir ?? "";
  if (typeof ws !== "string" || (ws !== "" && !isAbsolute(ws))) return unavailable("workspace_required");
  if (!idempotencyKey) return unavailable("request_id_required");
  return { state: "attempting", attempt: randomUUID(), startedAt: new Date().toISOString() };
}

export async function requestWake(home, delivery) {
  const receiver = receiverInfo(home);
  if (!receiver) return unavailable("receiver_not_loaded");
  if (!uuid.test(delivery?.targetSessionId || "")) return unavailable("uuid_required");
  return await request(receiver, delivery);
}

export function explainWake(wake) {
  switch (wake?.state) {
    case "ready": return "反重力后台收件进程可用。指定会话是否接受，需以实际投递和回执核对。";
    case "attempting": return "正在请求原会话接收。请查同一投递的回执。";
    case "skipped": return wake.reason === "paused" ? "当前已暂停，未请求后台唤醒。" : "本条投递已被拉取，未额外唤醒。";
    case "accepted": return "反重力发信命令已正常退出，等待指定会话签收。";
    case "unknown": return wake.reason === "host_timeout" ? "后台提示等待超时，命令结果仍未知。请按原投递号核对签收，不自动重发。" :
      "后台提示结果未知。请查原投递，不自动重发。";
    case "rejected": return "原会话提示未获确认。保留投递，未改投其他会话。";
    case "unavailable":
      if (wake.reason === "agentapi_missing") return "接收进程未取得桌面宿主的 agentapi。当前仅能留信。";
      if (wake.reason === "workspace_required") return "后台提示需要指定项目的绝对路径。当前仅留信。";
      if (wake.reason === "uuid_required") return "后台提示需要完整会话编号。当前仅留信。";
      if (wake.reason === "request_id_required") return "后台提示需要稳定请求号。当前仅留信。";
      if (wake.reason === "receiver_not_loaded") return "反重力桌面插件的后台收件进程尚未加载。当前仅能留信。";
      return "后台收件暂不可用。原会话下次进入回合时可查收。";
    default: return "仅留信，等待原会话下次查收。";
  }
}
