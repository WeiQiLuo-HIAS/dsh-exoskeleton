// Resolve lost responses from this session's append-only receipt records.
// A missing record is inconclusive. Looking up a receipt never calls a writer.
import { check, only, same } from "./common.mjs";

const kinds = new Map([
  ["exo.ticket-receipt.v1","ticket"], ["exo.plan-receipt.v1","blueprint"],
  ["exo.project-team.v1","coordination"], ["exo.project-finding.v1","finding"],
  ["exo.seat.v1","seat"],
]);
function receipt(event,api,latest) {
  const d = event.data, kind = kinds.get(d.protocol);
  const op = kind === "coordination" ? d.team?.action || null : kind === "finding" ? "finding" :
    kind === "seat" ? (d.action === "plan" ? "seat_plan" : d.action === "sent" ? "seat_send" : null) :
    d.operation || null;
  const details = d.result || d.team || d.finding || d;
  const fields = ["ticketId","column","deliveryVersion","ticketRef","nodeId","versionId","nodeRef",
    "currentVersionId","previewRef","questionId","planId","deliveryId","stage","testedVersion"];
  // A direction records the revision it replaced. For older receipts without
  // a basis, a later decision proves a change, but absence proves nothing.
  const directionCurrent = kind === "coordination" && op === "direction" ? event === latest :
    d.directionRef ? d.directionRef === api.directionRef :
    latest && latest.seq > event.seq ? false : undefined;
  const out = {kind,operation:op,receiptId:event.id,at:event.recordedAt,directionCurrent};
  for (const key of fields) if (typeof details[key] === "string") out[key] = details[key];
  if (typeof details.invitation?.deliveryId === "string") out.deliveryId = details.invitation.deliveryId;
  if (details.lastVerification) {
    const { id,verdict,testedVersion } = details.lastVerification;
    out.verification = {id,verdict,testedVersion};
  }
  return out;
}

function lookup(ids, operation) {
  return {action:"request_status", args:{...ids, ...(operation ? {operation} : {})}};
}

function summarize(requestId, matches, busy, operation) {
  const confirmed = matches.length === 1 && !!matches[0].operation;
  const receiptState = confirmed ? "recorded" : matches.length > 1 ? "ambiguous" :
    matches.length ? "legacy" : "unknown";
  const next = confirmed ? "已找到同号操作的历史回执。请用 resume 查当前版本，不要重做。"
    : receiptState === "legacy" ? "旧回执缺少动作标记。按原工单或蓝图回读当前状态。"
    : receiptState === "ambiguous" ? "同号有多条记录，请指定 operation 并核对原工单。"
    : "尚未确认落盘。查询未发送或重复执行任何动作，请核对原工单与版本。";
  const result = {requestId,receiptState,confirmed,receipts:matches,historyOnly:true,next};
  if (busy && receiptState === "unknown") {
    result.lookup = lookup({requestId}, operation);
    result.next = "项目仍有操作未返回。未查到回执不等于失败，勿重发。核对原操作名，待前序操作返回后再按原号查一次 " +
      JSON.stringify(result.lookup) + "。新版工单本身不能证明这次请求已落盘。";
  } else if (busy && confirmed) {
    result.next = "项目仍有操作未返回。已找到这笔历史回执，勿重发。待前序操作返回后再用 resume 核对当前版本。";
  }
  return result;
}

export function receivedRequest(api,input) {
  only(input,["requestId","requestIds","operation"]);
  const {requestId,requestIds,operation} = input;
  check(["codex","antigravity","dsh"].includes(api.actor) && typeof api.sessionId === "string" &&
    !!api.sessionId.trim(),"请在原写入会话核对本人的请求号。");
  const batch = requestIds !== undefined;
  check(!batch || requestId === undefined,"请用 requestId 查单号，或用 requestIds 查一组原请求号，二者只传一个。");
  const ids = batch ? requestIds : [requestId];
  check(Array.isArray(ids) && ids.length && Array.from(ids).every(id =>
    typeof id === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(id)),
    "请用原请求号。单笔传 requestId，多笔传非空字符串数组 requestIds。");
  check(operation === undefined || typeof operation === "string" && /^[a-z_]{1,48}$/.test(operation),
    "如指定 operation 请填写原动作名。");
  const events = api.timeline.readAll();
  const latest = events.findLast(e => e.data?.protocol === "exo.project-team.v1" && e.data.team?.action === "direction");
  const groups = new Map(ids.map(id => [id, []]));
  for (const event of events) {
    const d = event.data;
    const matches = groups.get(d?.requestId);
    if (!matches || event.actor !== api.actor || d.participantSessionId !== api.sessionId || !kinds.has(d.protocol)) continue;
    // Seat receipts always carry the project, unlike historical plan records.
    if ((d.protocol === "exo.seat.v1" || d.workspaceDir !== undefined) &&
        !(typeof d.workspaceDir === "string" && same(api.ws,d.workspaceDir))) continue;
    const row = receipt(event,api,latest);
    if (!operation || !row.operation || row.operation === operation) matches.push(row);
  }
  const busy = api.projectBusy === true;
  if (!batch) return summarize(requestId,groups.get(requestId),busy,operation);
  const results = Array.from(groups, ([id,rows]) => summarize(id,rows,busy,operation));
  const pending = results.filter(r => r.receiptState === "unknown").map(r => r.requestId);
  const out = {historyOnly:true,results,
    next:"按 results 逐笔核对历史回执，勿重发。" + (busy ? "待前序操作返回后再用" : "用") + " resume 查当前版本和验收结果。"};
  if (busy && pending.length) {
    out.lookup = lookup({requestIds:pending},operation);
    out.next = "项目仍有操作未返回。请逐笔查看 results。未查到不等于失败，勿重发。前序操作返回后按 lookup 回查未确认的原号，再用 resume 查当前版本。";
  }
  return out;
}
