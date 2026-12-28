/** Read-only projection. No filesystem lookup, mutable ticket path or review filename is used for history. */
import { isAbsolute, relative } from "node:path";

const safeId = v => typeof v === "string" && /^[\w.-]{1,120}$/.test(v) ? v : "";
const same = (ws, v) => !v || (typeof ws === "string" && typeof v === "string" && isAbsolute(ws) &&
  isAbsolute(v) && !relative(ws, v));
export function inProject(ws, row) {
  return row && ws !== "@all" && same(ws, row.workspaceDir) && same(ws, row.data?.workspaceDir) &&
    [row, row.data].every(r => !r || (!r.private && !r.mobileTurn && !r.mobileReply && !r.mobileDirect &&
      !r.pairedMobileTurn && r.replyChannel !== "paired_mobile" && r.visibility !== "private"));
}

const delivery = "exo.project-delivery.v1";
const decision = { pass: "通过", fail: "未通过", blocked: "受阻", unverified: "未核实" };
const kinds = { dispatch: "派单", submit: "正式交付", review: "独立验收" };
function kindOf(e) {
  if (e.kind !== "ticket" || !safeId(e.topic)) return;
  const d = e.data || {};
  if (d.ticketId && d.ticketId !== e.topic) return;
  if (d.protocol === delivery) return "submit";
  if (d.protocol) return;
  if (["dispatch", "quick"].includes(d.action)) return "dispatch";
  if (["submit", "complete"].includes(d.action)) return "submit";
  if (/^QA\b/.test(e.summary || "")) return "review";
}

function source(type, d) {
  const r = d.roomRecord;
  if (r?.schema !== "exo.room-record.v1" || r.type !== type || typeof r.text !== "string" ||
      !r.text.trim() || r.text.length > 88000) return;
  const version = type === "submit" ? d.deliveryVersion : type === "review" ? d.testedVersion : undefined;
  if (version && r.version !== version) return;
  return r;
}
const byVersion = e => JSON.stringify([e.topic, e.data?.deliveryVersion]);

// A project-team submission has an operational event and then a manifest receipt.
// Retain the receipt's historical id without displaying the same submission twice.
// Ambiguous/reused versions are never stitched together.
export function roomRecords(events) {
  const result = new Map(), originals = new Map(), receipts = new Map();
  for (const e of events) {
    const d = e.data || {}, type = kindOf(e);
    if (type !== "submit" || !safeId(d.deliveryVersion)) continue;
    const key = byVersion(e), table = d.protocol === delivery ? receipts : originals;
    table.set(key, table.has(key) ? null : e);
  }
  for (const e of events) {
    const type = kindOf(e);
    if (!type) continue;
    const d = e.data || {};
    let record = source(type, d);
    if (type === "submit" && safeId(d.deliveryVersion)) {
      const key = byVersion(e), first = originals.get(key), last = receipts.get(key);
      if (first && last && first.actor === last.actor && first.recordedAt <= last.recordedAt) {
        if (e === first) continue;
        if (e === last) record = source(type, first.data);
      }
    }
    const ticketId = safeId(e.topic);
    const version = safeId(type === "submit" ? d.deliveryVersion : type === "review" ? d.testedVersion : "");
    const preview = safeId(d.protocol === delivery ? d.previewRef?.versionId : record?.previewVersionId);
    const check = safeId(record?.verificationId);
    const verdict = type === "review" && Object.hasOwn(decision, d.verdict) ? decision[d.verdict] : "";
    const title = [kinds[type], verdict].filter(Boolean).join(" · ");
    const manifest = d.protocol === delivery && /^[a-f0-9]{64}$/.test(d.sha256 || "") ? d.sha256 : "";
    const summaryText = !record && typeof e.summary === "string" ? e.summary.trim() : "";
    const body = [
      record ? record.text : summaryText,
      !record && "这条历史事件仅有摘要。当前工单可另行回查。",
      record?.excerpted && "〔原文较长，以上为节选。〕",
    ].filter(Boolean).join("\n") || title;
    result.set(e, { type, title, body, record: {
      type, origin: !record ? "summary" : record.excerpted ? "excerpt" : "event",
      ...(ticketId ? { ticketId } : {}),
      ...(version ? { version } : {}), ...(preview ? { previewVersionId: preview } : {}),
      ...(check ? { verificationId: check } : {}), ...(manifest ? { sha256: manifest } : {}),
      ...(verdict ? { verdict: d.verdict } : {}),
    } });
  }
  return result;
}
