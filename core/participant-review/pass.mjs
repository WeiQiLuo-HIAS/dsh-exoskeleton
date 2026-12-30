import { check } from "./values.mjs";
import { checkAttachment, inspectDelivery } from "./delivery.mjs";
import { basis, projectDirections } from "./directions.mjs";
import { evaluatePassValidity, evaluateRecord } from "./records.mjs";

export const findingType = "exo.project-finding.v1";
export const currentFinding = (entry, card) => card.column !== "in-progress" && entry.ticketId === card.ticketId &&
  entry.createdAt === card.createdAt && entry.testedVersion === card.deliveryVersion;

export function reports(api, ticketId) {
  return api.timeline.readAll().filter(e => e.data?.protocol === findingType && (!ticketId || e.topic === ticketId))
    .map(e => ({ ...e.data.finding, id: e.id, at: e.recordedAt, actor: e.actor }));
}

export function blocking(facts, card) {
  const list = facts.filter(f => currentFinding(f, card));
  return list.filter(f => f.stage === "blocked" && !list.some(x => x.resolves === f.id && x.stage === "resolved" && x.actor === f.actor));
}

// Both review entry points run this before writing a report or moving a ticket.
// The board supplies only the blueprint and live preview index for this project.
export async function checkParticipantPass({ workspaceDir, board, timeline, ticketId, ticketRef = "", meta, usageGuideMd, actor,
  testedVersion, environment, operations, coveredScope, blueprintCheck, uncoveredScope = [], missingBlocks = [] }) {
  const delivery = await inspectDelivery(workspaceDir, meta, usageGuideMd);
  if (delivery.previewRef) {
    await checkAttachment({}, { workspaceDir, previews: board.loadLivePreview() }, delivery);
  }

  // Take one snapshot after file I/O. The verifier can reconstruct evidence in
  // memory but has no append capability, even when the caller is a writer.
  const events = timeline.readAll();
  const snapshot = { timeline: { readAll: () => events } };
  const { result: info, rebuilt, reconstructionSource } =
    evaluateRecord(snapshot, { ticketId, ticketRef, meta, usageGuideMd }, delivery);
  const scope = events.find(e => e.topic === ticketId && e.data?.protocol === "exo.review-scope.v1"
    && e.data.createdAt === meta.createdAt);
  const state = { workspaceDir, blueprint: board.load() };
  const result = evaluatePassValidity({
    column: "in-review", verdict: "pass", deliveryState: meta.deliveryState,
    deliveryVersion: meta.deliveryVersion, deliveredBy: meta.deliveredBy, testedVersion,
    reviewerActor: actor, integrity: info.integrity,
    directionCurrent: info.basisRef === basis(projectDirections(events), state, meta.nodeId),
    requiredScope: scope?.data.requiredScope || [], coveredScope, uncoveredScope, missingBlocks,
    openBlockingCount: blocking(reports(snapshot, ticketId), { ...meta, ticketId }).length,
    blueprintCheck, requireBlueprintCheck: true,
  });
  check(result.valid, result.reasons[0] || "不满足独立验收通过条件");
  check(environment && operations?.length && coveredScope?.length, "请写明验收环境、实操步骤和已覆盖范围。");
  // Only the legacy receipt binds the old column and review.md. Its reference
  // will change on successful finalization. Pre-submit evidence stays usable.
  return reconstructionSource === "ticket-receipt" ? rebuilt : null;
}
