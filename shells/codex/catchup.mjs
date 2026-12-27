// Both native and legacy callers must verify the same project before reading a ticket.
import { isAbsolute } from "node:path";
import { check as ensure, projectKey } from "./runtime.mjs";

export async function catchup(invoke, input, actor, opts = {}) {
  const hasSession = opts.hasSession !== false;
  const { projectKey: requested, ticketId } = input;
  ensure(Object.keys(input).every(k=>["projectKey","ticketId"].includes(k)),
    "catchup 只接收 projectKey 和可选 ticketId。未指定时只列项目。");
  ensure(requested === undefined || (typeof requested === "string" && /^[a-f0-9]{16}$/.test(requested)),
    "请使用 discover 给出的完整项目指纹。");
  ensure(ticketId === undefined || (requested && typeof ticketId === "string" && /^T-\d{4,}$/.test(ticketId)),
    "需要项目指纹和明确的工单号。");
  const index = await invoke("discover", {}, null);
  ensure(index?.ok!==false && Array.isArray(index?.workspaces), "未取得挂载项目清单。");
  const projects = index.workspaces.map(p => {
    ensure(p && typeof p.workspaceDir==="string" && isAbsolute(p.workspaceDir), "项目清单缺少绝对路径。");
    const key=projectKey(p.workspaceDir);
    ensure(!Object.hasOwn(p,"projectKey") || p.projectKey===key, "项目指纹不一致，请重新发现。");
    return { name:p.name, workspaceDir:p.workspaceDir, projectKey:key };
  });
  if (!requested) return { phase:"select", projects, readOnly:true,
    next:"核对项目名、目录和原信指纹，再将 {projectKey,ticketId?} 传入 catchup。未选择项目，未签收。" };
  const selected=projects.filter(x=>x.projectKey===requested);
  ensure(selected.length===1,"项目指纹不唯一或未挂载。请先执行空参数 catchup，禁止猜选目录。");
  ensure(actor, "原会话身份不可用。请从发起工作的原会话调用，未切换项目。");
  const { workspaceDir }=selected[0];
  const detail=await invoke("resume", ticketId ? { ticketId } : {}, workspaceDir);
  const scopeOk = hasSession
    ? detail?.alignmentScope === "session"
    : (detail?.alignmentScope === "session" || detail?.alignmentScope === "host");
  ensure(detail?.ok!==false && detail?.actor===actor && scopeOk && detail.workspaceDir===workspaceDir,
    "未核对到同一个项目和实际会话，接班中止。");
  const t=detail.ticket;
  if(ticketId)ensure(t?.ticketId===ticketId,"未核对到指定工单，请用原项目的 resume 确认。");
  // Resume is the single consistent snapshot, including status, direction and receipt pointers.
  const unread=Array.isArray(detail.unread)?detail.unread:[];
  // Replacing an old key preserves its original Map position. The latest
  // direction is identified by the timeline, not the order of that Map.
  const latest=detail.attention?.directionId;
  const directions=Array.isArray(detail.directions)?[...detail.directions]:[];
  directions.sort((a,b)=>Number(a.id===latest)-Number(b.id===latest) ||
    String(a.at||"").localeCompare(String(b.at||"")));
  // Only the focused card has had its files inspected by resume. Keep other
  // cards at their actual scope and project that inspection onto the focus.
  const hand=detail.handover, summary=detail.handoverSummary;
  let handoverSummary=summary;
  if (hand?.ticketId) {
    ensure(hand.ticketId===summary?.activeTicketId && (!ticketId || ticketId===hand.ticketId) &&
      (hand.deliveryVersion??null)===(summary.deliveryVersion??null),
      "交接信息与当前工单或版本不一致，请重新核对。");
    const {phase,next,blocked}=hand;
    const current=row=>row.ticketId===hand.ticketId;
    handoverSummary={...summary,phase,next,blocked,
      candidates:summary.candidates?.map(row=>current(row)?{...row,phase}:row),
      pendingReviews:summary.pendingReviews?.map(row=>current(row)?{...row,phase,blocked}:row)};
  }
  return { phase:"ready", ...selected[0], actor, alignmentScope:detail.alignmentScope,
    sessionIdentity: hasSession ? "session" : "shared_mcp_host", readOnly:true,
    directionRef:detail.directionRef, aligned:detail.aligned, needsAlignment:detail.needsAlignment,
    directionCount:directions.length,
    directions:directions.slice(-4).map(({id,key,nodeId,at,summary})=>({id,key,nodeId,at,summary})),
    activityRef:detail.activityRef, handoverSummary, handoverUrl:detail.handoverUrl,
    unreadCount:detail.unreadCount, attention:detail.attention?.summary,
    unread:unread.slice(0,12).map(({deliveryId,fromHost,createdAt})=>({deliveryId,fromHost,createdAt})),
    ...(ticketId ? {ticket:{ticketId,column:t.column,ticketRef:t.ticketRef,deliveryVersion:t.meta?.deliveryVersion,
      integrity:t.integrity, directionCurrent:t.directionCurrent,currentPass:t.currentPass,stale:t.stale}} : {}),
    next:{action:"resume",stdin:{workspaceDir,...(ticketId?{ticketId}:{})}},
    note:"只读摘要。"+(directions.length>4?"共 "+directions.length+" 项方向，当前仅列最近 4 项。":"")+
      "完整方向和工单请读 resume，来信按原号 inbox 查原件。未签收、未对齐、未写工单。" };
}
