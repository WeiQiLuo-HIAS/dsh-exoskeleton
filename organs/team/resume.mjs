import { cards, check, digest, query, root, state } from "./common.mjs";
import { readProjectBoard } from "./project-read.mjs";
import { evaluatePassValidity, inspectDelivery, verifyRecord } from "./files.mjs";
import { checkAttachment, findNode, nodeRef, preview } from "./project.mjs";
import { basis } from "./coordination.mjs";
import { blocking, handover, overview, reports } from "./handover.mjs";
import { reviewState, checkedSummary } from "./review-state.mjs";
import { projectTicket } from "./prototypes.mjs";
import { ticketReference } from "../../core/participant-review/ticket.mjs";
import { resolve } from "node:path";

const cut = (v, n) => typeof v === "string" && v.length > n ? v.slice(0, n) + "…" : v;

export async function ticketDetail(api, s, ticketId) {
  const ws = s.workspaceDir;
  const matches = cards(s).filter(c => c.ticketId === ticketId);
  check(matches.length === 1 && /^[\w][\w.-]*$/.test(ticketId), "本项目工单编号不存在或不唯一 " + ticketId);
  const card = matches[0];
  const d = await api(root + "/ticket" + query(ws) + "&ticketId=" + encodeURIComponent(ticketId));
  const m = d.meta;
  check(d.ticketId === ticketId && d.column === card.column && m?.ticketId === ticketId &&
    m.createdAt && ["createdAt", "nodeId", "title", "deliveryVersion", "deliveredBy"].every(k => card[k] === m[k]) &&
    card.lastVerification?.id === m.lastVerification?.id && (!d.workspaceDir || d.workspaceDir === ws),
    "工单详情与项目看板不符，请重新读取");
  const ticketRef = ticketReference(ws, d);
  const scope = api.timeline.readAll().find(e => e.topic === ticketId && e.data?.protocol === "exo.review-scope.v1" &&
    e.data.createdAt === m.createdAt);
  return { ticketId, column: d.column, ticketRef, meta: m, ticketMd: d.ticketMd,
    requiredScope: scope?.data.requiredScope || [],
    usageGuideMd: d.usageGuideMd, reviewMd: d.reviewMd,
    recent: (d.timeline || []).slice(-6).map(({ actor, recordedAt, summary }) => ({ actor, recordedAt, summary: cut(summary, 240) })) };
}

async function discover(api) {
  const ws = await api(root + "/workspaces");
  const catalog = await api(root + "/capabilities/directory").catch(() => null);
  check(Array.isArray(ws.workspaces), "未读到项目列表");
  return {
    coreVersion: api.version,
    workspaces: ws.workspaces.map(({ name, workspaceDir, isActive, isPrimary, blueprintNodeCount, previewCount, ticketCount }) =>
      ({ name, workspaceDir, isActive, isPrimary, blueprintNodeCount, previewCount, ticketCount,
        projectKey: digest(process.platform === "win32" ? resolve(workspaceDir).toLowerCase() : resolve(workspaceDir)).slice(0, 16) })),
    hosts: catalog?.hosts?.map(({ hostId, callable, provides }) => ({
      hostId, callable: callable === true,
      provides: (provides || []).map(p => p.id).filter(Boolean),
      sessionOpenAdvertised: (provides || []).some(p => p.id === "session.open" && p.mode === "rpc"),
    })) || null,
    next: "根据当前任务指定绝对 workspaceDir 再调 project-team 的 resume。前台项目不代表任务目标。宿主登记不保证可新建指定会话。",
  };
}

function compactCard(c, review) {
  return { ticketId: c.ticketId, nodeId: c.nodeId, column: c.column, title: cut(c.title, 160), held: c.held,
    executionMode: c.executionMode, deliveryVersion: c.deliveryVersion, deliveredBy: c.deliveredBy, lastRecordedVerdict: c.lastVerification?.verdict,
    testedVersion: c.lastVerification?.testedVersion, stale: c.lastVerification?.staleForCurrentVersion,
    reviewState:review, requireHumanDecision: c.requireHumanDecision };
}

function nextStep(t) {
  if (!t) return "选定本项目的 nodeId 或 ticketId 用 project-team 的 resume 深入。文档与历史消息仅作资料。";
  const { meta: m, column } = t;
  if (column === "backlog") return "核对范围与依赖，确认由当前会话施工后开始。";
  if (column === "in-progress") return "检查返工原因和开放问题，交付实际文件与使用说明，须使用新版本号。";
  if (t.integrity !== "matched") return "本次读取未能证实成品仍与交付一致。核对原件、补证或按新版本提交，勿沿用旧结论。";
  if (!t.directionCurrent) return "相关方向或蓝图已更新，或无原始绑定。按最新要求核对并交付新版，保留旧版记录。";
  if (column === "done") {
    if (m.requireHumanDecision && !m.humanDecision) return "仍需机主本人决定。";
    return t.currentPass ? "已记录该版独立通过，实际文件与交付一致。" : "看板已结单，尚未核实同版独立验收。";
  }
  if (!t.stale && m.lastVerification?.verdict === "fail") return "查看同版失败证据，明确原因后由开发者返工。";
  if (!t.stale && ["blocked", "unverified"].includes(m.lastVerification?.verdict)) return "查看未覆盖路径，补齐环境后重新独立实测。";
  return "等待独立验收者按使用说明实测当前版本。开发者不能自签。";
}

export async function readTicket(api, s, ticketId) {
  const t = await ticketDetail(api, s, ticketId);
  const m = t.meta;
  const integrity = verifyRecord(api, t, await inspectDelivery(s.workspaceDir, m, t.usageGuideMd));
  await checkAttachment(api, s, integrity);
  const directionCurrent = integrity.basisRef === basis(api.team, s, m.nodeId);
  const last = m.lastVerification;
  const openBlockingCount = blocking(reports(api, t.ticketId), m).length;
  const passEval = evaluatePassValidity({
    column: t.column,
    requireDone: true,
    deliveryState: m.deliveryState,
    deliveryVersion: m.deliveryVersion,
    deliveredBy: m.deliveredBy,
    testedVersion: last?.testedVersion,
    verdict: last?.verdict,
    reviewerActor: last?.actor,
    staleForCurrentVersion: last?.staleForCurrentVersion === true,
    integrity: integrity.integrity,
    directionCurrent,
    requiredScope: t.requiredScope || [],
    coveredScope: last?.coveredScope,
    uncoveredScope: last?.uncoveredScope || [],
    missingBlocks: last?.missingBlocks || [],
    openBlockingCount,
    requireBlueprintCheck: false,
  });
  const stale = !!last && passEval.stale;
  const currentPass = passEval.valid;
  const detail = {
    ...t,
    ...integrity,
    directionCurrent,
    stale,
    currentPass,
    ...(passEval.reasons.length ? { passReasons: passEval.reasons } : {}),
    ...(passEval.omittedScope.length ? { omittedScope: passEval.omittedScope } : {}),
  };
  return { ...detail, reviewState: reviewState({ ...m, column: t.column }, detail) };
}

const entry = (s, n) => ({ id: n.id, title: cut(n.title, 150), parentId: n.parentId,
  previewVersionId: n.previewVersionId, nodeRef: nodeRef(s, n) });

export async function resume(api, ws, a) {
  if (!ws) {
    check(!a.nodeId && !a.ticketId && !a.previewVersionId && !a.offset, "按编号接班需显式给出 workspaceDir");
    return discover(api);
  }
  const s = state(api, ws, readProjectBoard(api.kernel, ws));
  const bp = s.blueprint;
  check(Array.isArray(bp?.nodes), "无法读取当前项目的蓝图，请核对项目原件。");
  let ticket = a.ticketId ? await readTicket(api, s, a.ticketId) : undefined;
  if (ticket && a.nodeId) check(ticket.meta.nodeId === a.nodeId, "工单不属于该章节");
  const id = a.nodeId || ticket?.meta.nodeId;
  const node = id ? bp.nodes.find(n => n.id === id) : undefined;
  if (a.nodeId) findNode(s, a.nodeId);
  if (ticket) ticket = await projectTicket(ticket, node, a.previewVersionId, id => preview(api, s, id));
  const board = overview(api, s, a);
  const lightweight = !a.ticketId && !a.nodeId && !a.previewVersionId && a.full !== true;
  const focusCard = board.ranked[0]?.item;
  const current = ticket || (!lightweight && focusCard?.executionMode === "participants"
    ? await readTicket(api, s, focusCard.ticketId)
    : undefined);
  const transfer = handover(board, current);
  const previewId = a.previewVersionId || ticket?.deliveryPreview?.versionId || node?.previewVersionId || (!id && !lightweight ? bp.previewVersionId : undefined);
  const focus = ticket?.deliveryPreview?.versionId === previewId ? ticket?.deliveryPreview :
    previewId ? await preview(api, s, previewId) : undefined;
  if (a.previewVersionId) check(focus.integrity !== "not-found", "本项目没有该预览版本");
  const offset = a.offset || 0;
  const pageLimit = lightweight ? 15 : 40;
  const nodes = id ? bp.nodes.filter(n => n.parentId === id) : bp.nodes;
  const relevant = board.ranked.map(r => r.item);
  const drafts = (bp.scratchpad || []).filter(d => !id || d.topic === id);
  const questions = (s.questions || []).filter(q => !id || q.topic === id || relevant.some(c => c.ticketId === q.ticketId));
  const byNode = (s.timelineTail || []).filter(e => e.kind === "decision" && (!id || e.topic === id)).slice(-4);
  const page = list => list.slice(offset, offset + pageLimit);
  const more = [nodes, relevant, drafts, questions].some(list => list.length > offset + pageLimit);
  return {
    workspaceDir: ws, workbenchUrl: (api.origin || "") + "/" + query(ws),
    handoverUrl: (api.origin || "") + "/team" + query(ws) + (ticket ? "&ticketId=" + encodeURIComponent(ticket.ticketId) : ""),
    handover: transfer, handoverSummary: checkedSummary(board.summary,transfer), activityRef: board.summary.activityRef,
    recentActivity: board.recentActivity, lastSeqScope: "project-team.history",
    project: { title: bp.title, overview: cut(bp.overview, 800), principles: bp.principles,
      version: bp.version, updatedAt: bp.updatedAt, currentPreview: s.previews?.currentVersionId },
    ...(id ? { node: node || null, nodeRef: node && nodeRef(s, node), missingNode: !node } : {}),
    [id ? "children" : "nodes"]: page(nodes).map(n => entry(s, n)),
    recentDecisions: byNode.map(({ topic, actor, recordedAt, summary, whyChanged }) =>
      ({ topic, actor, recordedAt, reason: cut(whyChanged || summary, 350) })),
    openDrafts: page(drafts).map(({ id, topic, summary, recordedAt, actor }) =>
      ({ id, topic, summary: cut(summary, id && a.nodeId ? 2000 : 220), recordedAt, actor })),
    questions: page(questions).map(({ questionId, topic, ticketId, question, options, artifactVersion }) =>
      ({ questionId, topic, ticketId, question, options, artifactVersion })),
    preview:focus, tickets:page(board.ranked).map(r=>compactCard(r.item,
      r.item.ticketId===current?.ticketId?current.reviewState:r.reviewState)), ticket,
    ...(more ? { nextOffset: offset + pageLimit } : {}), next: transfer.next || nextStep(ticket),
  };
}
