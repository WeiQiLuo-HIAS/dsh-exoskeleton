import { cards, check, only, organ, state, text } from "./common.mjs";
import { ticketDetail } from "./resume.mjs";
import { checkAttachment, findNode, nodeRef, plan, preview, savedPreviews } from "./project.mjs";
import { inspectDelivery, manifest, prepareDeliveryRecord, recordDelivery, stamp } from "./files.mjs";
import { basis } from "./coordination.mjs";
import { checkParticipantPass } from "../../core/participant-review/pass.mjs";
import { restoreRecord } from "../../core/participant-review/records.mjs";
import { acknowledgeOriginal, receiptForReview } from "./participation.mjs";

const actions = {
  dispatch: ["nodeId", "nodeRef", "title", "task", "requireHumanDecision", "requiredScope"],
  start: [],
  submit: ["deliveryVersion", "deliverables", "usageGuide", "preview"],
  rework: ["reason"],
  review: ["deliveryId", "testedVersion", "verdict", "report", "blueprintCheck", "environment",
    "operations", "coveredScope", "uncoveredScope", "missingBlocks", "outsideScope"],
  open_question: ["question", "options"],
};
export const workActions = Object.keys(actions);
const summary = t => ({
  ticketId: t.ticketId, ticketRef: t.ticketRef, column: t.column, nodeId: t.meta.nodeId, title: t.meta.title,
  held: !!t.meta.held, executionMode: t.meta.executionMode, deliveryVersion: t.meta.deliveryVersion, deliveredBy: t.meta.deliveredBy,
  lastVerification: t.meta.lastVerification,
});

function requireQa(s, m) {
  check(!m.skipQa && m.tier !== "errand_no_qa" && !s.roles?.some(r => r.id === m.roleId && r.skipQa),
    "该工单或角色会跳过独立验收，拒绝执行");
}

async function dispatch(api, s, a) {
  const node = findNode(s, text(a.nodeId, "nodeId", 160));
  check(nodeRef(s, node) === a.nodeRef, "项目或蓝图已变化，请用 project-team 的 resume 重新取得 nodeRef");
  const title = text(a.title, "title", 240);
  const requiredScope = list(a.requiredScope, "requiredScope");
  check(new Set(requiredScope).size === requiredScope.length &&
    requiredScope.every(k => k.length <= 120 && !/[\n\r]/.test(k)), "本单必验项请给不重复的单行名称，每项至多 120 字");
  const task = text(a.task, "task") + (requiredScope.length ?
    "\n\n## 本单必验项\n\n" + requiredScope.map(item => "- " + item).join("\n") : "");
  check(task.length <= 16000, "工单正文与必验项合计至多 16000 字");
  const existing = cards(s).find(c => c.nodeId === node.id && c.title === title && c.column !== "done");
  check(!existing, "已有同名未结工单，请回读 " + existing?.ticketId);
  check(a.requireHumanDecision === undefined || typeof a.requireHumanDecision === "boolean", "requireHumanDecision 必须为布尔值");
  requireQa(s, { roleId: "worker.dev" });
  const r = await organ(api, s, "wb_ticket", {
    action: "dispatch", nodeId: node.id, title, task, roleId: "worker.dev", hold: true, skipQa: false, executionMode: "participants",
    requireHumanDecision: !!a.requireHumanDecision,
  });
  const t = await ticketDetail(api, await state(api, s.workspaceDir), r.ticketId);
  check(t.meta.executionMode === "participants" && t.meta.held && t.column === "backlog" && t.meta.nodeId === node.id && t.meta.title === title &&
    t.meta.actor === api.actor && t.ticketMd?.replaceAll('\r\n', '\n').includes(task.replaceAll('\r\n', '\n')), "未确认工单写入，请先查项目看板");
  requireQa(s, t.meta);
  if (requiredScope.length) {
    api.timeline.append({ actor: api.actor, kind: "ticket", topic: t.ticketId,
      summary: "记录本单必验范围 · " + requiredScope.length + " 项",
      data: { protocol: "exo.review-scope.v1", createdAt: t.meta.createdAt, requiredScope } });
  }
  return { ...summary(t), requiredScope };
}

function list(v, field, required = false) {
  if (v === undefined && !required) return [];
  check(Array.isArray(v) && (!required || v.length > 0) && v.length <= 100, "需提供 " + field + " 数组");
  return v.map(x => text(x, field, 2000));
}

async function submit(api, s, t, a) {
  check(t.column === "in-progress", "只能从施工中交卷，请核对是否已提交");
  const version = text(a.deliveryVersion, "deliveryVersion", 80);
  check(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(version), "交付版本号格式无效");
  const old = t.usageGuideMd?.match(/<!-- exo-versions ([\w.,-]+) -->/)?.[1].split(",") || [];
  const versions = new Set([...old, t.meta.deliveryVersion, ...(t.meta.verifications || []).map(v => v.testedVersion)].filter(Boolean));
  check(!versions.has(version), "交付版本已用过，返工需要新版本号");
  const guide = text(a.usageGuide, "usageGuide", 48000);
  check(!guide.includes("<!-- exo-"), "使用说明含有预留校验标记");
  const binding = await manifest(s.workspaceDir, a.deliverables);
  let tag = "";
  if (a.preview !== undefined) {
    only(a.preview, ["versionId", "filePath", "label", "attachment", "kind", "items"]);
    // The board displays the latest available preview when nobody chose one.
    // Compare saved selections, not the display fallback that register can change.
    const { currentVersionId, approvedVersionId } = await savedPreviews(api, s);
    const ref = a.preview;
    const id = ref.filePath !== undefined || ref.attachment !== undefined || ref.items !== undefined
      ? (await plan(api, s.workspaceDir, "preview", { ...ref, op: "register" })).versionId
      : text(ref.versionId, "preview.versionId", 100);
    const refreshed = await state(api, s.workspaceDir);
    const v = await preview(api, refreshed, id);
    check(v.integrity === "matched" && /^[a-zA-Z0-9._-]{1,100}$/.test(id), "未确认本次冻结预览，请回读");
    const after = await savedPreviews(api, refreshed);
    check(after.currentVersionId === currentVersionId && after.approvedVersionId === approvedVersionId,
      "送验期间项目选中或批准的预览已变化，请回读");
    tag = "\n\n<!-- exo-preview " + id + " " + v.sha256 + " -->";
    binding.previewRef = { versionId: id, sha256: v.sha256 };
  }
  versions.add(version);
  const direction = basis(api.team, s, t.meta.nodeId);
  const usageGuide = guide + tag + "\n\n<!-- exo-versions " + [...versions].join(",") +
    " -->\n<!-- exo-basis " + direction + " -->\n" + stamp(version, binding.sha256);
  check(usageGuide.length < 65000, "使用说明和版本记录过长");
  // Persist the binding credential BEFORE moving the ticket column via wb_submit,
  // eliminating any crash window where a moved ticket could be judged unbound.
  prepareDeliveryRecord(api, t, {
    deliveryVersion: version,
    deliveredBy: api.actor,
    basisRef: direction,
    sha256: binding.sha256,
    previewRef: binding.previewRef,
    usageGuide,
  });
  const r = await organ(api, s, "wb_submit", { ticketId: t.ticketId, usageGuide, deliveryVersion: version,
    deliverables: binding.files, dispatchStatus: "delivered" }, "worker");
  check(r.column === "in-review" && !r.acceptedOnly && r.deliveryVersion === version && r.deliveredBy === api.actor,
    "未确认成品进入独立验收，请回读工单");
  return binding;
}

async function review(api, s, t, a) {
  const { meta: m } = t;
  check(t.column === "in-review" && m.deliveryState === "delivered", "尚无待验成品");
  check(m.deliveryVersion && a.testedVersion === m.deliveryVersion, "测试版本与交付版本不符");
  check(m.deliveredBy?.trim() && m.deliveredBy.trim().toLowerCase() !== api.actor, "需独立验收者，开发者不能自签");
  const invitation = receiptForReview(api, t, a.deliveryId, true);
  const verdict = a.verdict;
  check(["pass", "fail", "unverified", "blocked"].includes(verdict), "无效的验收结论");
  const required = verdict === "pass";
  const missingBlocks = list(a.missingBlocks, "missingBlocks");
  const uncoveredScope = list(a.uncoveredScope, "uncoveredScope");
  const coveredScope = list(a.coveredScope, "coveredScope", required);
  const operations = list(a.operations, "operations", required);
  const environment = text(a.environment, "environment");
  const outsideScope = list(a.outsideScope, "outsideScope");
  const mustTest = t.requiredScope || [];
  check(outsideScope.every(k => !mustTest.includes(k) && !coveredScope.includes(k) && !uncoveredScope.includes(k)),
    "单外说明与本单项目重复。已承诺的范围不能移至单外。");
  const report = text(a.report, "report", 48000) + (outsideScope.length
    ? "\n\n## 本单以外或另验的范围\n\n" + outsideScope.map(item => "- " + item).join("\n") : "");
  check(report.length <= 48000, "报告与单外说明合计至多 48000 字");
  let recovered;
  if (required) {
    const blueprintCheck = text(a.blueprintCheck, "blueprintCheck");
    // A standalone or older tool provider may not perform the participant check.
    // Keep this entry point responsible for checking before it invokes wb_review.
    recovered = await checkParticipantPass({
      workspaceDir: s.workspaceDir, timeline: api.timeline, ticketId: t.ticketId, ticketRef: t.ticketRef, meta: m,
      usageGuideMd: t.usageGuideMd, actor: api.actor, testedVersion: a.testedVersion,
      environment, operations, coveredScope, uncoveredScope, missingBlocks, blueprintCheck,
      board: {
        load: () => state(api, s.workspaceDir).blueprint,
        loadLivePreview: () => state(api, s.workspaceDir).previews,
      },
    });
    if (recovered) {
      const current = await ticketDetail(api, state(api, s.workspaceDir), t.ticketId);
      check(current.ticketRef === t.ticketRef, "核对期间工单或使用说明已变更，请重新读取当前交付。");
    }
  }
  await organ(api, s, "wb_review", { ticketId: t.ticketId, testedVersion: m.deliveryVersion, verdict, report,
    environment, operations, coveredScope, uncoveredScope, missingBlocks, blueprintCheck: a.blueprintCheck }, "qa");
  return { recovered, invitation };
}

export async function work(api, ws, input) {
  const { action, ticketId, ticketRef, args: a = {} } = input;
  check(workActions.includes(action), "未知工单操作");
  only(a, actions[action]);
  {
    const s = await state(api, ws);
    if (action !== "open_question") check(s.tools.find(t => t.name === "wb_ticket")?.parameters?.executionMode,
      "本项目仍在使用可能重复派工的旧内核，请先升级看板与调度器");
    if (action === "dispatch") {
      check(ticketId === undefined && ticketRef === undefined, "建单时不能指定已有工单");
      return { workspaceDir: ws, ...await dispatch(api, s, a) };
    }
    const t = await ticketDetail(api, s, text(ticketId, "ticketId", 120));
    check(t.ticketRef === ticketRef, "工单或项目已变化，请用 project-team 的 resume 回读当前 ticketRef");
    const { meta: m } = t;
    requireQa(s, m);
    if (!["start", "open_question"].includes(action)) check(m.executionMode === "participants",
      "此工单由原调度器管理，不能通过项目协作接管");
    let binding, recovered, invitation;
    if (action === "start") {
      check(t.column === "backlog" && !m.workerSessionId && !m.slotId && (m.executionMode === "participants" || m.held || m.actor === api.actor),
        "只允许开始未派发的协作工单，或接手已暂存或本人创建的待办工单");
      await organ(api, s, "wb_ticket", { action, ticketId, executionMode: "participants" }, "worker");
    } else if (action === "submit") binding = await submit(api, s, t, a);
    else if (action === "review") ({ recovered, invitation } = await review(api, s, t, a));
    else if (action === "rework") {
      check(t.column === "in-review", "须从待验工单返工");
      await organ(api, s, "wb_ticket", { action, ticketId, reason: text(a.reason, "reason") });
    } else {
      const question = text(a.question, "question");
      check(t.column !== "done", "工单已结单");
      check(!s.questions?.some(q => q.ticketId === ticketId && q.question === question), "该问题已在待决列表");
      const r = await organ(api, s, "wb_ticket", { action, ticketId, topic: m.nodeId, question,
        options: list(a.options, "options"), artifactVersion: m.deliveryVersion });
      const after = await state(api, ws);
      check(after.questions?.some(q => q.questionId === r.questionId && q.ticketId === ticketId), "未确认问题已记录");
      return { workspaceDir: ws, ...summary(t), questionId: r.questionId, question };
    }
    const after = await ticketDetail(api, await state(api, ws), ticketId);
    check(m.createdAt === after.meta.createdAt && m.nodeId === after.meta.nodeId, "原工单发生变化，请回读");
    if (binding) {
      const info = await inspectDelivery(ws, after.meta, after.usageGuideMd);
      await checkAttachment(api, await state(api, ws), info);
      check(info.previewRef?.sha256 === binding.previewRef?.sha256 &&
        info.previewRef?.versionId === binding.previewRef?.versionId, "未确认本次预览，回读工单后再处理");
      check(after.column === "in-review" && after.meta.deliveryVersion === a.deliveryVersion &&
        info.integrity === "matched" && info.sha256 === binding.sha256, "提交后原件不符，请核对后返工");
      recordDelivery(api, after, info);
    } else if (action === "review") {
      const last = after.meta.lastVerification;
      check(last?.actor === api.actor && last.testedVersion === a.testedVersion && last.verdict === a.verdict &&
        (after.column === "done") === (a.verdict === "pass"), "验收结果与请求不符，请先回读");
      if (recovered) restoreRecord(api, recovered);
    } else check(after.column === "in-progress" && after.meta.executionMode === "participants", "未确认进入施工中，请先回读");
    return { workspaceDir: ws, ...summary(after),
      ...acknowledgeOriginal(api, invitation, "已在原会话复核这版交付。验收结论见工单。"), ...(binding ? { sha256: binding.sha256 } : {}),
      ...(binding?.previewRef ? { previewRef: binding.previewRef } : {}) };
  }
}
