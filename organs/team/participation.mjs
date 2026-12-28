import { check, digest, only, text } from "./common.mjs";
import { basis, projectTeam } from "./coordination.mjs";
import { evaluatePassValidity, inspectDelivery, verifyRecord } from "./files.mjs";
import { blocking, findingType, reports } from "./handover.mjs";
import { checkAttachment, preview } from "./project.mjs";
import { readTicket } from "./resume.mjs";

const request = v => check(typeof v === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(v), "需提供稳定的 requestId");
const normalize = x => Array.isArray(x) ? x.map(normalize) :
  x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map(k => [k, normalize(x[k])])) : x;
const fingerprint = v => digest(JSON.stringify(normalize(v)));
const sameCaller = (api, e, key) => e.actor === api.actor && e.data?.requestId === key &&
  (e.data.participantSessionId || "") === (api.sessionId || "");

// Use the same evidence as work.review and resume, including for a direct
// wb_review. Do not turn an attempted review into a repair of the timeline.
export async function checkParticipantPass({ workspaceDir, board, timeline, ticketId, meta, usageGuideMd, actor,
  testedVersion, environment, operations, coveredScope, blueprintCheck }) {
  const api = { timeline: { readAll: () => timeline.readAll() } };
  const ticket = { ticketId, meta, usageGuideMd };
  const info = verifyRecord(api, ticket, await inspectDelivery(workspaceDir, meta, usageGuideMd));
  if (info.previewRef) {
    await checkAttachment(api, { workspaceDir, previews: board.loadLivePreview() }, info);
  }
  const events = timeline.readAll();
  const snapshot = { timeline: { readAll: () => events } };
  const scope = events.find(e => e.topic === ticketId && e.data?.protocol === "exo.review-scope.v1"
    && e.data.createdAt === meta.createdAt);
  const state = { workspaceDir, blueprint: board.load() };
  const result = evaluatePassValidity({
    column: "in-review", verdict: "pass", deliveryState: meta.deliveryState,
    deliveryVersion: meta.deliveryVersion, deliveredBy: meta.deliveredBy, testedVersion,
    reviewerActor: actor, integrity: info.integrity,
    directionCurrent: info.basisRef === basis(projectTeam(snapshot.timeline, workspaceDir), state, meta.nodeId),
    requiredScope: scope?.data.requiredScope || [], coveredScope,
    openBlockingCount: blocking(reports(snapshot, ticketId), meta).length,
    blueprintCheck, requireBlueprintCheck: true,
  });
  check(result.valid, result.reasons[0] || "不满足独立验收通过条件");
  check(environment && operations?.length && coveredScope?.length, "请写明验收环境、实操步骤和已覆盖范围。");
}

export function checkInvite(a) {
  only(a, ["targetHostId", "targetSessionId", "requestId", "wake", "message", "allowReply"]);
  check(a.allowReply === undefined || typeof a.allowReply === "boolean", "回传选择无效");
  request(a.requestId);
  check(["antigravity", "codex"].includes(a.targetHostId) && typeof a.targetSessionId === "string" &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(a.targetSessionId), "指定收件宿主和完整原会话号");
  if (a.message !== undefined) text(a.message, "message", 4000);
  check(a.wake === undefined || a.wake === "existing",
    "新发信必须请求插入原会话。仅留草稿请用 discuss，不会把旧 queue 许可改为唤醒。回信才可选择 queue。");
}

export function checkRecipient(api, a) {
  check(["codex", "antigravity", "dsh"].includes(api.actor), "需要真实的已连接宿主身份");
  check(typeof api.sessionId === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(api.sessionId),
    "请从原会话发起项目协作");
  check(!(a.targetHostId === api.actor && a.targetSessionId === api.sessionId),
    "无需向当前同一会话发信");
  check(typeof api.relay?.sendProject === "function", "当前中枢缺少项目发信入口，请先更新。");
}

export async function sendProjectMessage(api, a) {
  checkInvite(a);
  checkRecipient(api, a);
  const message = text(a.message, "message", 4000);
  api.assertCurrent();
  const out = await api.relay.sendProject({
    targetHostId: a.targetHostId, targetSessionId: a.targetSessionId, fromHost: api.actor,
    fromSessionId: api.sessionId, workspaceDir: api.ws, mode: "existing", message,
    title: "项目协作", allowReply: a.allowReply === true,
    idempotencyKey: "project-" + fingerprint([api.ws, api.actor, api.sessionId, a.requestId]),
  });
  const d = out.delivery;
  check(out.ok && d?.deliveryId && d.deliveryId === out.deliveryId &&
    d.targetSessionId === a.targetSessionId && d.targetHostId === a.targetHostId &&
    d.fromSessionId === api.sessionId && d.fromHost === api.actor && d.workspaceDir === api.ws &&
    d.message === message && d.messageSha256 === digest(message),
    out.error || "未核实原件，请按原请求号查询，不要重新发信。");
  return { deliveryId: d.deliveryId, targetHostId: d.targetHostId, targetSessionId: d.targetSessionId,
    deliveryStatus: d.deliveryStatus, wake: d.wake, replay: !!out.idempotent, allowReply: !!d.allowReply,
    readConfirmed: !!(d.ackedAt && d.ackEvidence && d.ackedBy === d.targetHostId && d.ackedSessionId === d.targetSessionId) };
}

export async function invite(api, s, ticketId, ticketRef, a) {
  checkInvite(a);
  checkRecipient(api, a);
  const t = await readTicket(api, s, text(ticketId, "ticketId", 120));
  const m = t.meta;
  check(t.ticketRef === ticketRef, "工单已更新，请重新核对后再邀请");
  check(m.executionMode === "participants" && t.column === "in-review" && m.deliveryState === "delivered" &&
    m.deliveryVersion && t.integrity === "matched" && t.directionCurrent, "仅可邀请复核当前已交卷且文件、依据匹配的版本");
  check(m.deliveredBy === api.actor && a.targetHostId !== api.actor, "请由交付端邀请另一宿主独立验收");
  const link = { ticketId, ticketCreatedAt: m.createdAt, deliveryVersion: m.deliveryVersion,
    deliverySha256: t.sha256, basisRef: t.basisRef };
  const message = ["外骨骼项目独立验收邀请", "项目 " + api.ws,
    "工单 " + ticketId + " · 交付 " + m.deliveryVersion, "文件清单校验值 " + t.sha256,
    "请先读取 project-team 的 resume(ticketId)，核对版本和说明。签收仅代表读到本信，初步发现用 finding，正式验收用 review。",
    a.message?.trim()].filter(Boolean).join("\n");
  api.assertCurrent();
  const out = await api.relay.sendProject({
    targetHostId: a.targetHostId, targetSessionId: a.targetSessionId,
    workspaceDir: api.ws, artifactVersion: m.deliveryVersion, mode: "existing",
    ...(a.allowReply === true ? { allowReply: true } : {}),
    fromHost: api.actor, fromSessionId: api.sessionId, message,
    title: ticketId + " · " + m.deliveryVersion + " 独立验收",
    idempotencyKey: "review-" + fingerprint([api.ws, api.actor, api.sessionId, a.requestId]),
  }, link);
  check(out.ok && out.targetSessionId === a.targetSessionId, out.error || "投递状态未确认，请先用原工单号回读");
  const saved = api.letters().find(d => d.deliveryId === out.deliveryId && d.ticketId === ticketId &&
    d.deliveryVersion === m.deliveryVersion && d.deliverySha256 === t.sha256);
  check(saved, "未确认邀请绑定，先回读工单，勿重复发送");
  return { ...saved, targetSessionId: a.targetSessionId, wake: out.wake, replay: !!out.idempotent };
}

// A directed invitation belongs to one delivery, not to the entire host.
// Older, uninvited work retains the normal independent-review protocol.
export function receiptForReview(api, t, deliveryId) {
  const m = t.meta;
  const linked = api.letters().filter(d => d.ticketId === t.ticketId &&
    d.ticketCreatedAt === m.createdAt && d.deliveryVersion === m.deliveryVersion);
  if (!linked.length && deliveryId === undefined) return;
  const id = deliveryId === undefined ? undefined : text(deliveryId, "deliveryId", 100);
  const mine = linked.findLast(d => d.readConfirmed && d.targetHostId === api.actor &&
    (!id || d.deliveryId === id) && api.sessionId &&
    api.relay.projectInbox({ workspaceDir: api.ws, actor: api.actor, sessionId: api.sessionId,
      deliveryId: d.deliveryId }).some(x => x.ticketId === t.ticketId && x.deliveryVersion === m.deliveryVersion &&
        x.targetSessionId === api.sessionId && x.ackedAt));
  check(mine, "请在本工单原收件会话先核对原文并签收本版邀请。换人时请交付端另行邀请新的收件会话。");
  return mine.deliveryId;
}

export async function finding(api, s, input) {
  only(input, ["ticketId", "ticketRef", "requestId", "testedVersion", "stage", "summary", "deliveryId",
    "evidenceVersionId", "resolves"]);
  const { requestId, stage, evidenceVersionId, resolves } = input;
  request(requestId);
  check(["started", "observed", "blocked", "resolved"].includes(stage), "stage 应为 started、observed、blocked 或 resolved");
  const fp = fingerprint(input);
  const existing = api.timeline.readAll().find(e => e.data?.protocol === findingType && sameCaller(api, e, requestId));
  if (existing) {
    check(existing.data.fingerprint === fp, "同一 finding 请求号的内容已改变");
    return { ...existing.data.finding, id: existing.id, actor: existing.actor, replay: true };
  }
  const t = await readTicket(api, s, text(input.ticketId, "ticketId", 120));
  const m = t.meta;
  check(t.column === "in-review" && t.ticketRef === input.ticketRef && m.executionMode === "participants" &&
    m.deliveryState === "delivered" && input.testedVersion && m.deliveryVersion === input.testedVersion,
    "需当前参与者工单的待验版本和最新 ticketRef");
  check(m.deliveredBy && m.deliveredBy !== api.actor, "开发端只能写自测讨论，初步复验由另一端记录");
  const deliveryId = receiptForReview(api, t, input.deliveryId);
  let evidence;
  if (evidenceVersionId !== undefined) {
    const file = await preview(api, s, text(evidenceVersionId, "evidenceVersionId", 100));
    check(file.integrity === "matched", "证据必须是本项目冻结的可读版本");
    evidence = { versionId: file.versionId, sha256: file.sha256 };
  }
  if (stage === "resolved") {
    const open = blocking(reports(api, t.ticketId), m);
    check(open.some(f => f.id === resolves && f.actor === api.actor), "只能解除本端报告的同版阻塞");
    const original = api.timeline.readAll().find(e => e.id === resolves);
    check(!original?.data?.participantSessionId || original.data.participantSessionId === api.sessionId, "请原报告会话解除阻塞");
  } else check(resolves === undefined, "只有 resolved 可指定 resolves");
  const record = { ticketId: t.ticketId, createdAt: m.createdAt, testedVersion: m.deliveryVersion,
    stage, summary: text(input.summary, "summary", 1600), deliveryId, evidence, resolves,
    integrity: t.integrity, directionCurrent: t.directionCurrent };
  api.assertCurrent();
  const e = api.timeline.append({ actor: api.actor, kind: "ticket", topic: t.ticketId,
    summary: "初步记录 · " + stage + " · " + record.summary.slice(0, 200),
    data: { protocol: findingType, requestId, fingerprint: fp, finding: record, participantSessionId: api.sessionId } });
  check(reports(api, t.ticketId).some(x => x.id === e.id), "记录未确认，先回读");
  api.emit?.("project-team.updated", { workspaceDir: api.ws, action: "finding", id: e.id, actor: api.actor });
  return { ...record, id: e.id, actor: api.actor };
}

// Optional blueprints request IDs use compact receipts in the same project.
// Older callers can keep their previous payload. A replay is labelled historical.
export async function applyPlan(api, action, params, execute, work = false) {
  const { requestId, ...args } = params;
  if (requestId === undefined) {
    const result=await execute(args);
    // Legacy submit/review calls without a request id have no replay receipt.
    // Give their authenticated participant a minimal activity trace as well.
    if (work && api.sessionId && ["submit","review"].includes(action) && result?.ticketId && result?.deliveryVersion) {
      const projection={ticketId:result.ticketId,deliveryVersion:result.deliveryVersion};
      if (action==="review" && result.lastVerification) {
        const {id,verdict,testedVersion,actor}=result.lastVerification;
        projection.lastVerification={id,verdict,testedVersion,actor};
      }
      try {
        api.timeline.append({actor:api.actor,kind:"sync",topic:projection.ticketId,
          summary:action==="submit"?"原会话提交验收":"原会话登记独立验收",
          data:{protocol:"exo.work-activity.v1",operation:action,participantSessionId:api.sessionId,result:projection}});
      } catch {
        return {...result,activityNotice:"工单操作已完成，未能附加会话工作记录。请按原件核对，勿重复提交。"};
      }
    }
    return result;
  }
  request(requestId);
  const protocol = work ? "exo.ticket-receipt.v1" : "exo.plan-receipt.v1";
  const fp = fingerprint({ action, args, directionRef: api.team.ref });
  const old = api.timeline.readAll().find(e => e.data?.protocol === protocol && sameCaller(api, e, requestId));
  if (old) {
    check(old.data.fingerprint === fp, "请求号已关联不同内容或方向");
    return { workspaceDir: api.ws, ...old.data.result, replay: true, receiptId: old.id, refreshRequired: true };
  }
  const result = await execute(args);
  const receipt = {};
  for (const field of ["version", "versionId", "id", "nodeRef", "currentVersionId", "previewUrl",
    "ticketId", "column", "ticketRef", "deliveryVersion", "questionId", "sha256", "previewRef", "invitation", "requiredScope"])
    if (result[field] !== undefined) receipt[field] = result[field];
  if (result.lastVerification) {
    const { id, verdict, testedVersion, actor } = result.lastVerification;
    receipt.lastVerification = { id, verdict, testedVersion, actor };
  }
  if (result.node?.id) receipt.nodeId = result.node.id;
  const event = { actor: api.actor, kind: "sync", topic: receipt.ticketId || receipt.nodeId || "project-team",
    summary: (work ? "工单" : "蓝图") + "写入回执 · " + action, data: { protocol, operation:action, requestId, fingerprint: fp,
      directionRef: api.team.ref, participantSessionId: api.sessionId, result: receipt } };
  let e;
  try {
    e = api.timeline.append(event);
  } catch (error) {
    // An append can throw after the journal write. Never repeat the business action.
    if (!work || !["submit", "review"].includes(action)) throw error;
    try {
      e = api.timeline.readAll().findLast(entry => entry.data?.protocol === protocol &&
        sameCaller(api, entry, requestId) && entry.data.fingerprint === fp);
    } catch { /* preserve the completed ticket result even if the journal is offline */ }
    if (!e) return { ...result, requestId, receiptState: "unknown", refreshRequired: true,
      activityNotice: "工单操作已完成，未核实请求回执。请用原请求号查 request_status，再按工单回读，勿重复提交。" };
  }
  return { ...result, receiptId: e.id };
}
