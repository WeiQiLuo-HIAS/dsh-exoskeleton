import { cards, digest } from "./common.mjs";
import { basis } from "./coordination.mjs";
import { reviewState } from "./review-state.mjs";

export const findingType = "exo.project-finding.v1";
const short = (s, size = 180) => String(s ?? "").slice(0, size);
const current = (entry, card) => card.column !== "in-progress" && entry.ticketId === card.ticketId && entry.createdAt === card.createdAt &&
  entry.testedVersion === card.deliveryVersion;
const lastOf = c => c.column !== "in-progress" && c.deliveryVersion && c.lastVerification?.testedVersion === c.deliveryVersion && !c.lastVerification?.staleForCurrentVersion
  ? c.lastVerification : null;

export function reports(api, ticketId) {
  return api.timeline.readAll().filter(e => e.data?.protocol === findingType && (!ticketId || e.topic === ticketId))
    .map(e => ({ ...e.data.finding, id: e.id, at: e.recordedAt, actor: e.actor }));
}

export function blocking(facts, card) {
  const list = facts.filter(f => current(f, card));
  return list.filter(f => f.stage === "blocked" && !list.some(x => x.resolves === f.id && x.stage === "resolved" && x.actor === f.actor));
}

function inspectCard(api, s, item, facts, letters, claims, receipts) {
  const last = lastOf(item);
  const active = facts.filter(f => current(f, item));
  const blocks = blocking(active, item);
  const linked = letters.filter(d => d.ticketId === item.ticketId && d.ticketCreatedAt === item.createdAt &&
    d.deliveryVersion === item.deliveryVersion);
  const owners = claims.filter(c => c.ticketId === item.ticketId);
  const actual = [...new Set(owners.map(o => o.actor))];
  const recent = active.at(-1);
  const latest = linked.at(-1);
  const pending = s.questions?.filter(q => q.ticketId === item.ticketId) || [];
  const lastReceipt = receipts.findLast(e => e.topic === item.ticketId && e.data.createdAt === item.createdAt &&
    e.data.deliveryVersion === item.deliveryVersion);
  const directionChanged = !!lastReceipt && lastReceipt.data.basisRef !== basis(api.team, s, item.nodeId);
  const blocked = !!(pending.length || blocks.length || last?.verdict === "fail" || last?.verdict === "blocked" || directionChanged);
  let phase, next;
  if (pending.length) [phase, next] = ["等待决定", "查阅工单问题与所见版本，等待有权决定的人作答。"];
  else if (item.column === "in-progress") [phase, next] = [item.deliveryVersion ? "返工中" : "开发中",
    item.deliveryVersion ? "对照上版失败证据修正，提交新的版本号。" : "核对认领、蓝图与交付范围，提交成品和使用说明。"];
  else if (item.column === "backlog") [phase, next] = [item.held ? "暂存" : "待启动", "先看依赖和协商记录，确认接手后开始。"];
  else if (directionChanged) [phase, next] = ["方向已更新", "保留历史结论，核对变更后重新交付。"];
  else if (item.column === "done") [phase, next] = [item.requireHumanDecision && !item.humanDecision ? "待机主决定" : "看板已结单",
    "查详细工单的 currentPass 与原件状态，确认当前版本是否有效。"];
  else if (last?.verdict === "fail") [phase, next] = ["独立验收失败", "查看同版失败报告，返工后交新版。"];
  else if (blocks.length) [phase, next] = ["收到阻塞报告", "先核对初步阻塞与原件。记录正式失败并返工，或由报告者补充解除证据。"];
  else if (last?.verdict === "blocked" || last?.verdict === "unverified") [phase, next] = ["未完成验收", "核对上次未覆盖范围，补齐条件后独立复验。"];
  else if (recent) [phase, next] = [recent.stage === "started" ? "对端已开工" : "有初步报告", "查看该版初步记录，仍需独立验收。"];
  else if (latest?.readConfirmed) [phase, next] = ["已签收，待验收", "等待对方报告工作进展或独立验收。"];
  else if (latest) [phase, next] = ["邀请待签收", "按原投递号查询回执，不重复发送。"];
  else [phase, next] = ["待独立验收", "查看交付原件和使用说明，独立实测当前版本。"];
  // Closing today's participant ticket should not lead a new reader straight
  // back to an unrelated parked backlog. Active tasks still come first.
  const score = (item.column === "done" ? (item.executionMode === "participants" ? 2 : 0) : item.held ? 1 : 10) +
    (item.executionMode === "participants" && !item.held && item.column !== "done" ? 40 : 0) +
    (item.column === "in-review" ? 5 : 0) + (blocked && !item.held && item.column !== "done" ? 20 : 0);
  const m = item.lastVerification;
  const review=reviewState(item,directionChanged?{directionCurrent:false}:undefined);
  if(review.state==="awaiting_retest"&&!blocked&&phase==="待独立验收"){
    next=review.label+"。请独立核对本版 "+item.deliveryVersion+"，不沿用旧结论。";
  }
  // The review gate is host-scoped. A different session on the delivering
  // host is still not an independent reviewer.
  const submittedHere = item.column === "in-review" && typeof item.deliveredBy === "string" &&
    !!api.actor && item.deliveredBy.trim().toLowerCase() === api.actor;
  if (submittedHere && !pending.length && !directionChanged && last?.verdict !== "fail") {
    const note = review.state === "awaiting_retest" ? review.label + "。" : "";
    if (blocks.length) {
      next = "本端已交卷，先核对原报告。由原报告者补充解除证据，或由另一端独立复核后决定是否返工。";
    } else if (last?.verdict === "blocked" || last?.verdict === "unverified") {
      next = "本端已交卷，请核对尚未覆盖的范围，补齐条件后由另一端独立复验。";
    } else {
      next = note + "本端已交卷，由另一端独立验收。" + (latest && !latest.readConfirmed
        ? "按原投递号查签收，勿重复发送。"
        : recent || latest ? "查看已有回执和报告，等候独立结论。" : "核对已有分工和邀请，避免重复投递。");
    }
  }
  return { reviewState:review, score, item, phase, next, submittedHere, blocked, active, blocks, pending, linked, latest, actual, directionChanged, lastReceipt,
    conclusion: m ? { verdict: m.verdict, testedVersion: m.testedVersion, actor: m.actor,
      historical: !last || item.column === "in-progress" || directionChanged, id: m.id } : null };
}

// No inferred result from a discussion, delivery, heartbeat or the board column.
// The small status call intentionally does not read or hash project files.
export function overview(api, s, selection = {}) {
  const all = api.timeline.readAll();
  const facts = reports(api);
  const claims = [...api.team.claims.values()];
  const letters = api.letters?.() || [];
  const receipts = all.filter(e => e.data?.protocol === "exo.project-delivery.v1");
  const ranked = cards(s).filter(c => (!selection.nodeId || c.nodeId === selection.nodeId) &&
    (!selection.ticketId || c.ticketId === selection.ticketId))
    .map(c => inspectCard(api, s, c, facts, letters, claims, receipts))
    .sort((a, b) => b.score - a.score ||
      String(b.item.lastVerification?.at || b.item.createdAt)
        .localeCompare(String(a.item.lastVerification?.at || a.item.createdAt)));
  const tail = all.at(-1);
  const activityRef = digest(JSON.stringify([tail?.id, tail?.seq, api.team.ref, s.blueprint?.version,
    s.previews?.currentVersionId, s.previews?.versions?.length, letters, claims.map(c => c.id),
    ranked.map(r => [r.item.ticketId, r.item.column, r.item.deliveryVersion, r.item.held,
      r.item.lastVerification?.id, r.phase, r.actual, r.pending.map(x => x.questionId)])])).slice(0, 24);
  // Keep the project change cursor independent of the reader. Claim views
  // deliberately omit session ids. Join to the original events only here.
  const mine = new Set();
  if (api.sessionId && claims.length) for (const e of api.team.events || []) {
    const claim = api.team.claims.get(e.id);
    if (claim && claim.actor === api.actor && e.actor === api.actor &&
        e.data?.participantSessionId === api.sessionId) mine.add(claim.ticketId);
  }
  for (const r of ranked) {
    r.claimedHere = !r.item.held && r.item.column === "in-progress" && mine.has(r.item.ticketId);
    // Within each work mode: an unresolved obstacle (+20) outranks my work
    // (+10), then independent reviews (+5). My own unblocked deliveries wait.
    if (r.claimedHere) r.score += 10;
    if (r.submittedHere && !r.blocked && !r.item.held) r.score -= 4;
  }
  ranked.sort((a,b) => b.score - a.score);
  const hit = ranked[0];
  const summary = { activeTicketId: hit?.item.ticketId || null, deliveryVersion: hit?.item.deliveryVersion ?? null,
    claimedHere: !!hit?.claimedHere, submittedHere: !!hit?.submittedHere,
    claimedTicketIds: ranked.filter(r => r.claimedHere).map(r => r.item.ticketId),
    openFindingCount: ranked.reduce((n, r) => n + (r.item.column === "in-review" ? r.blocks.length : 0), 0),
    blocked: !!hit?.blocked, activityRef, phase: hit?.phase || "暂无工单",
    reviewState:hit?.reviewState||null,
    next: hit?.next || "核对本项目方向、蓝图与最新提议。", latestProjectSeq: tail?.seq ?? 0,
    candidates: ranked.filter(r => r.score === hit?.score).slice(0, 8)
      .map(r => ({ ticketId: r.item.ticketId, title: short(r.item.title, 120), phase: r.phase, reviewState:r.reviewState })),
    pendingReviews: ranked.filter(r => r.item.column === "in-review").slice(0, 8)
      .map(r => ({ ticketId: r.item.ticketId, version: r.item.deliveryVersion, phase: r.phase, reviewState:r.reviewState,
        submittedHere:r.submittedHere, blocked: r.blocked })) };
  return { summary, ranked, facts, recentActivity: all.slice(-6).map(e => ({ id: e.id, seq: e.seq, actor: e.actor,
    kind: e.kind, topic: e.topic, at: e.recordedAt, summary: short(e.summary) })) };
}

export function handover(view, t) {
  const r = view.ranked[0];
  if (!r) return { fact: "没有匹配的工单。", next: view.summary.next, evidence: [] };
  const c = r.item;
  // Editing the old file is expected during rework. Until a new submission
  // arrives the previous verdict stays historical, not a new review failure.
  const changed = t && t.column !== "in-progress" && t.meta.deliveryVersion && t.integrity !== "matched";
  const phase = changed ? "原件状态未确认" : t?.currentPass ? "同版独立验收有效" : r.phase;
  const version = c.deliveryVersion || null;
  const finding = r.blocks.at(-1);
  const fileReason = changed && ({changed:"交付原件内容与交卷时的记录不符。",
    unavailable:"当前无法读取交付原件。",unbound:"本次交付缺少可核对的原件记录。"}[t.integrity] || "未能核对本版原件。");
  // Leave the complete review document intact. Exclude the renderer metadata
  // and separately displayed sections only from this short, visible reason.
  const excerpt = (t?.meta.lastVerification?.report || t?.reviewMd || "")
    .replace(/^verdict: [^\r\n]*\r?\nmissing_blocks: [^\r\n]*\r?\n\s*/, "")
    .split(/\r?\n## (?:本单以外或另验的范围|蓝图滑坡核查与缺口评估)\s*(?:\r?\n|$)/,1)[0].trim();
  const blocker = fileReason || finding?.summary || r.pending[0]?.question ||
    (r.directionChanged ? "交付依据已变" : r.blocked ? short(excerpt || phase, 320) : null);
  const next = changed ? "原件缺失或已变化，先查实再次交付。" : t?.currentPass
    ? (t.meta.requireHumanDecision && !t.meta.humanDecision ? "仍需机主本人作决定。" : "保留同版验收记录。") : r.next;
  return {
    reviewState:t?.reviewState||r.reviewState,
    fact: [c.ticketId, short(c.title, 120), version || "尚未交卷", phase,
      (t?.reviewState||r.reviewState)?.state==="awaiting_retest"?r.reviewState.label:null].filter(Boolean).join(" · "), phase, next,
    ticketId: c.ticketId, ticketRef: t?.ticketRef, deliveryVersion: version,
    claimedHere:r.claimedHere, submittedHere:r.submittedHere,
    lastConclusion: t?.stale && r.conclusion ? { ...r.conclusion, historical: true } : r.conclusion,
    blocker, blocked: !!(changed || r.blocked), owners: r.actual, deliveredBy: c.deliveredBy || null,
    lastReporter: r.active.at(-1)?.actor || null, responsibility: r.actual.length ? r.actual.join("、") : "暂无有效认领",
    integrity: t?.integrity || "not-checked", currentPass: t?.currentPass === true,
    findings: r.active.slice(-8), previousFindings: view.facts.filter(f => f.ticketId === c.ticketId && f.createdAt === c.createdAt &&
      !current(f, c)).slice(-5), deliveries: r.linked.slice(-6),
    evidence: { nodeId: c.nodeId, ticketId: c.ticketId, receiptId: r.lastReceipt?.id || null,
      deliveryHash: t?.submittedSha256 || null, previewVersionId: t?.deliveryPreview?.versionId || null,
      reviewId: c.lastVerification?.id || null, findingId: finding?.id || r.active.at(-1)?.id || null,
      source: "project-team.resume(ticketId)，展开 ticket.usageGuideMd、reviewMd、deliveryHistory 与 handover.findings" },
  };
}
