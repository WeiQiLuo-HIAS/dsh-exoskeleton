import { digest } from "./values.mjs";

export const receiptType = "exo.project-delivery.v1";

const ticketRecord = (e, ticketId, createdAt) => e.data?.protocol === receiptType &&
  e.topic === ticketId && e.data.createdAt === createdAt && e.data.phase !== "pre-submit";
const sameDelivery = (a, b) => a.deliveryVersion === b.deliveryVersion && a.deliveredAt === b.deliveredAt;

function samePreviewRef(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.versionId === b.versionId && a.sha256 === b.sha256;
}

// A compact submit receipt has no guide or direction digest of its own.
// Only an independently computed reference for this exact ticket can bind
// those fields. A work-activity trace or public summary cannot do that.
function matchesSubmitReceipt(events, t, info) {
  if (typeof t.ticketRef !== "string" || !t.ticketRef.trim()) return false;
  return events.some(e => {
    const d = e.data;
    if (e.topic !== t.ticketId || d?.protocol !== "exo.ticket-receipt.v1" || d.operation !== "submit") return false;
    const r = d.result;
    return r?.ticketRef === t.ticketRef && r.deliveryVersion === t.meta.deliveryVersion && r.sha256 === info.sha256
      && (e.actor === undefined || e.actor === t.meta.deliveredBy)
      && (r.ticketId === undefined || r.ticketId === t.ticketId)
      && (r.previewRef === undefined || samePreviewRef(r.previewRef, info.previewRef));
  });
}

function recoverEvidence(events, t, info) {
  const m = t.meta;
  if (info.integrity !== "matched" || !m.deliveryVersion || !m.deliveredAt ||
      !m.deliveredBy || !info.basisRef || !info.sha256) return null;
  const guideSha = digest(t.usageGuideMd);

  // A conflicting pre-submit binding cannot be overridden by a weaker receipt.
  const preSubmit = events.findLast(e =>
    e.data?.protocol === receiptType
    && e.topic === t.ticketId
    && e.data.createdAt === m.createdAt
    && e.data.deliveryVersion === m.deliveryVersion
    && e.data.phase === "pre-submit"
    && !e.data.deliveredAt,
  );
  if (preSubmit) {
    const d = preSubmit.data;
    if (d.sha256 !== info.sha256 || d.basisRef !== info.basisRef ||
        d.guideSha256 !== guideSha || d.deliveredBy !== m.deliveredBy ||
        !samePreviewRef(d.previewRef, info.previewRef)) return null;
  } else if (!matchesSubmitReceipt(events, t, info)) return null;

  const rebuilt = {
    protocol: receiptType,
    ticketId: t.ticketId,
    createdAt: m.createdAt,
    deliveryVersion: m.deliveryVersion,
    deliveredAt: m.deliveredAt,
    deliveredBy: m.deliveredBy,
    ...(info.previewRef ? { previewRef: info.previewRef } : {}),
    basisRef: info.basisRef,
    sha256: info.sha256,
    guideSha256: guideSha,
    reconstructed: true,
  };
  return { rebuilt, source: preSubmit ? "pre-submit" : "ticket-receipt" };
}

export function reconstructDeliveryRecord(api, t, info, allEvents = null) {
  if (!info || info.integrity !== "matched" || !t?.meta?.deliveryVersion) return null;
  return evaluateRecord(api, t, info, allEvents).rebuilt;
}

// Separate newly inferred evidence from persisted history. A saved record can
// itself be marked reconstructed, so that flag alone must never trigger a write.
export function evaluateRecord(api, t, info, allEvents = null) {
  const events = Array.isArray(allEvents) ? allEvents : api.timeline.readAll();
  const records = events
    .filter(e => ticketRecord(e, t.ticketId, t.meta.createdAt))
    .map(e => ({ id: e.id, ...e.data }));
  const m = t.meta;
  const recorded = records.find(e => sameDelivery(e, m));
  const recovery = recorded ? null : recoverEvidence(events, t, info);
  const rebuilt = recovery?.rebuilt || null;
  const current = recorded || rebuilt;
  const result = { ...info, deliveryHistory: records };
  if (rebuilt) {
    records.push(rebuilt);
    result.reconstructed = true;
  }
  if (info.integrity === "matched") {
    if (!current) result.integrity = "unbound";
    else if (current.sha256 !== info.sha256 || current.basisRef !== info.basisRef ||
      current.guideSha256 !== digest(t.usageGuideMd) || current.deliveredBy !== m.deliveredBy ||
      !samePreviewRef(current.previewRef, info.previewRef))
      result.integrity = "changed";
  }
  return { result, rebuilt, reconstructionSource: recovery?.source || null };
}

// Independent review may inspect recoverable evidence but never persist it.
export function verifyRecord(api, t, info) {
  return evaluateRecord(api, t, info).result;
}

// Call only for explicit recovery or after a successful review. The read-only
// evaluation above never invokes this writer, even with a writable timeline.
export function restoreRecord(api, rebuilt) {
  if (!rebuilt) return null;
  if (typeof api.timeline?.append !== "function") return rebuilt;
  try {
    // Nested review entry points may have evaluated the same missing binding.
    // Check the live timeline again after the inner review has completed.
    const existing = api.timeline.readAll?.().find(e =>
      ticketRecord(e, rebuilt.ticketId, rebuilt.createdAt) && sameDelivery(e.data, rebuilt));
    if (existing) return { id: existing.id, ...existing.data };
    const appended = api.timeline.append({
      actor: api.actor || rebuilt.deliveredBy,
      kind: "ticket",
      topic: rebuilt.ticketId,
      summary: "从已持久交付重建 " + rebuilt.ticketId + " " + rebuilt.deliveryVersion + " 的交付绑定凭据",
      data: rebuilt,
    });
    return { id: appended?.id, ...rebuilt };
  } catch {
    return rebuilt;
  }
}

/**
 * Single source of truth for independent-pass validity shared by work.mjs
 * (pre-review pass gate) and resume.mjs (handover currentPass projection).
 */
export function evaluatePassValidity({
  column = "",
  requireDone = false,
  deliveryState = "",
  deliveryVersion = "",
  deliveredBy = "",
  testedVersion = "",
  verdict = "",
  reviewerActor = "",
  staleForCurrentVersion = false,
  integrity = "",
  directionCurrent = false,
  requiredScope = [],
  coveredScope = undefined,
  uncoveredScope = [],
  missingBlocks = [],
  openBlockingCount = 0,
  blueprintCheck = undefined,
  requireBlueprintCheck = false,
} = {}) {
  const reasons = [];
  const mustTest = Array.isArray(requiredScope) ? requiredScope.filter(Boolean) : [];
  const covered = Array.isArray(coveredScope) ? coveredScope.filter(Boolean) : [];
  const uncovered = Array.isArray(uncoveredScope) ? uncoveredScope.filter(Boolean) : [];
  const missing = Array.isArray(missingBlocks) ? missingBlocks.filter(Boolean) : [];

  const versionMatched = Boolean(deliveryVersion && testedVersion && testedVersion === deliveryVersion);
  const stale = Boolean(
    verdict
    && (staleForCurrentVersion === true
      || !versionMatched
      || integrity !== "matched"
      || !directionCurrent
      || column === "in-progress"),
  );

  if (requireDone) {
    if (column !== "done") reasons.push("工单尚未处于已完成列（done）");
  } else {
    if (column !== "in-review" || deliveryState !== "delivered") reasons.push("尚无待验成品");
  }

  if (verdict !== "pass") {
    reasons.push("验收结论不是 pass");
  }
  if (!versionMatched || staleForCurrentVersion === true) {
    reasons.push("测试版本与当前交付版本不符或已标记失效");
  }
  const cleanDeliveredBy = typeof deliveredBy === "string" ? deliveredBy.trim().toLowerCase() : "";
  const cleanReviewer = typeof reviewerActor === "string" ? reviewerActor.trim().toLowerCase() : "";
  if (!cleanDeliveredBy || !cleanReviewer || cleanDeliveredBy === cleanReviewer) {
    reasons.push("需独立验收者，开发者不能自签");
  }
  if (openBlockingCount > 0) {
    reasons.push("同版仍有未解除的初步阻塞，请先核对，或判失败后返工");
  }
  if (missing.length + uncovered.length > 0) {
    reasons.push("尚有未覆盖范围，不可通过。uncoveredScope 只写本单未验。确属单外或另验的事项列入 outsideScope 并说明理由，不能移出本单要求。");
  }
  const omittedScope = mustTest.filter(k => !covered.includes(k));
  if (omittedScope.length > 0) {
    reasons.push("尚未逐项覆盖本单要求，请在 coveredScope 使用原名称并在报告说明证据 · " + omittedScope.join("、"));
  }
  if (requireBlueprintCheck && (typeof blueprintCheck !== "string" || blueprintCheck.trim().length < 10)) {
    reasons.push("需提供蓝图核对证据");
  }
  if (integrity !== "matched") {
    reasons.push("无法核对原件或成品已改变，拒绝通过");
  }
  if (!directionCurrent) {
    reasons.push("此交付所依据的方向或蓝图已变化，请复核并重新交卷");
  }

  return {
    valid: reasons.length === 0 && !stale,
    stale,
    reasons,
    omittedScope,
  };
}
