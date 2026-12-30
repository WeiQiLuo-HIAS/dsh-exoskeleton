import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  CLAIM_PROVENANCE_FILENAME,
  createClaimProvenanceStore,
  projectAnchorForViewer,
  toThoughtAttachmentRef,
} from "./claim-provenance.mjs";
import {
  ROOM_THREAD_LINKS_FILENAME,
  createRoomThreadLinksStore,
  deriveThreadId,
} from "./room-thread-links.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

function withTempHome(fn) {
  return async () => {
    const root = resolve(tmpdir());
    const exoHome = mkdtempSync(join(root, "exo-hive-foundation-"));
    const workspaceDir = join(exoHome, "workspace-chem-hive");
    mkdirSync(workspaceDir, { recursive: true });
    try {
      await fn({ exoHome, workspaceDir });
    } finally {
      if (dirname(exoHome) === root) {
        rmSync(exoHome, { recursive: true, force: true, maxRetries: 3 });
      }
    }
  };
}

function deepFreeze(value) {
  if (!value || typeof value !== "object") return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key]);
  }
  return value;
}

function assertZeroIdentityLeak(serialized, label) {
  assert.ok(!serialized.includes("机主"), `${label} 不得出现「机主」: ${serialized}`);
  assert.ok(!serialized.includes('"owner"'), `${label} 不得出现 "owner": ${serialized}`);
  assert.ok(!serialized.includes("selfAnonymous"), `${label} 不得出现 selfAnonymous: ${serialized}`);
  assert.ok(!serialized.includes("ownerAnonymous"), `${label} 不得出现 ownerAnonymous: ${serialized}`);
  assert.ok(!serialized.includes('"anonymous"'), `${label} 不得出现 anonymous 字段: ${serialized}`);
  assert.ok(!serialized.includes("isAnonymous"), `${label} 不得出现 isAnonymous 字段: ${serialized}`);
  assert.ok(!serialized.includes("anonymousAlias"), `${label} 不得出现 anonymousAlias 字段: ${serialized}`);
  assert.ok(!serialized.includes("anonymousId"), `${label} 不得出现 anonymousId 字段: ${serialized}`);
  assert.ok(!serialized.includes("realFrom"), `${label} 不得出现 realFrom 字段: ${serialized}`);
  assert.ok(!serialized.includes("isOwner"), `${label} 不得出现 isOwner 字段: ${serialized}`);
  assert.ok(!serialized.includes("匿名机主"), `${label} 不得出现「匿名机主」: ${serialized}`);
}

test(
  "场景 1（过滤并行施工、找齐零散讨论且零重复唤醒）：精确归集 1+4+1+1=7 条讨论、排除 3 条化学施工、支持移出/回加/带回主线并跨重启完整保留",
  withTempHome(async ({ exoHome, workspaceDir }) => {
    // 构造真实群聊时间线：机主提问 + 4 条直接回复 + 穿插的 3 条化学引擎施工 + 旁边单独发的 5 点 + 下面 1 条对 5 点的补充
    const rawTimeline = deepFreeze([
      {
        id: "msg-root-q",
        at: "2026-04-20T09:00:00.000Z",
        from: "机主",
        fromId: "owner",
        text: "蜂巢思维第一步怎么把零散讨论和原句追踪先打牢？",
      },
      {
        id: "msg-chem-1",
        at: "2026-04-20T09:01:00.000Z",
        from: "ChemSmith 施工员",
        fromId: "ag-chem",
        text: "[化学引擎施工] 已修复弯箭贝塞尔控制点偏移，准备跑回归。",
      },
      {
        id: "msg-r1",
        at: "2026-04-20T09:02:00.000Z",
        from: "观察员",
        fromId: "codex-obs",
        replyTo: "msg-root-q",
        text: "直接按原消息号查讨论串现在会得 0 条，需要围绕原消息做轻量线索集。",
      },
      {
        id: "msg-r2",
        at: "2026-04-20T09:03:00.000Z",
        from: "架构师",
        fromId: "ag-arch",
        replyTo: "msg-root-q",
        text: "同意，不要建重型独立子房间，原话必须留在原处。",
      },
      {
        id: "msg-chem-2",
        at: "2026-04-20T09:04:00.000Z",
        from: "ChemSmith 施工员",
        fromId: "ag-chem",
        replyTo: "msg-chem-1",
        text: "[化学引擎施工] CDXML 导出检查通过，准备验证 PNG 截图。",
      },
      {
        id: "msg-r3",
        at: "2026-04-20T09:05:00.000Z",
        from: "测试员",
        fromId: "dsh-qa",
        replyTo: "msg-root-q",
        text: "把零散消息放进来或移出时，不能重发消息，也不能再触发一轮群唤醒。",
      },
      {
        id: "msg-r4",
        at: "2026-04-20T09:06:00.000Z",
        from: "记录员",
        fromId: "codex-scribe",
        replyTo: "msg-root-q",
        text: "带回主线时只要一句关键进展（反例/改判/受阻/待机主拍板）。",
      },
      {
        id: "msg-ag-5pts",
        at: "2026-04-20T09:07:00.000Z",
        from: "反重力",
        fromId: "ag-main",
        // 单独发送，没有 replyTo 指向 msg-root-q
        text: "单独补 5 点：1. 线索轻量归集 2. 精确引用 3. 原作者更正 4. 反向查影响 5. 有效要求快照。",
      },
      {
        id: "msg-chem-3",
        at: "2026-04-20T09:08:00.000Z",
        from: "ChemSmith 施工员",
        fromId: "ag-chem",
        text: "[化学引擎施工] 糖环 3D 球体图例已完成对齐。",
      },
      {
        id: "msg-ag-5pts-followup",
        at: "2026-04-20T09:09:00.000Z",
        from: "反重力",
        fromId: "ag-main",
        replyTo: "msg-ag-5pts",
        text: "补充第 5 点：目标会变，旧要求不能误伤早先按旧要求答复的人。",
      },
    ]);

    const snapshotBefore = JSON.stringify(rawTimeline);
    const store = createRoomThreadLinksStore({ exoHome });
    const expectedThreadId = deriveThreadId(workspaceDir, "msg-root-q");
    assert.match(expectedThreadId, /^thr-[a-f0-9]{12}$/);
    assert.equal(deriveThreadId(workspaceDir, "msg-root-q"), expectedThreadId);

    // 1) 未手动放进任何旁路消息前，直接围绕 rootMessageId 就能找齐 1 + 4 = 5 条
    const initial = store.resolveThread({
      workspaceDir,
      rootMessageId: "msg-root-q",
      messages: rawTimeline,
    });
    assert.equal(initial.ok, true);
    assert.equal(initial.threadId, expectedThreadId);
    assert.deepEqual(initial.messageIds, ["msg-root-q", "msg-r1", "msg-r2", "msg-r3", "msg-r4"]);
    assert.equal(initial.sideEffects.mutatedMessages, false);
    assert.equal(initial.sideEffects.triggeredNotifications, 0);

    // 2) 把反重力单独发的 5 点「也放进来」；下面的补充“目标会变”自动通过 replyTo 链一并带入！
    const incRes = store.includeMessage({
      workspaceDir,
      rootMessageId: "msg-root-q",
      messageId: "msg-ag-5pts",
      addedBy: "owner",
      note: "反重力单独整理的 5 点设计要点",
      title: "蜂巢思维第一步底座设计",
    });
    assert.equal(incRes.ok, true);
    assert.equal(incRes.threadId, expectedThreadId);
    assert.equal(incRes.sideEffects.mutatedMessages, false);
    assert.equal(incRes.sideEffects.triggeredNotifications, 0);

    // 原子落盘文件存在且格式完整
    const persistedPath = join(exoHome, ROOM_THREAD_LINKS_FILENAME);
    assert.equal(existsSync(persistedPath), true);

    const resolved = store.resolveThread({
      workspaceDir,
      rootMessageId: "msg-root-q",
      messages: rawTimeline,
    });
    assert.equal(resolved.ok, true);
    assert.equal(resolved.title, "蜂巢思维第一步底座设计");
    assert.deepEqual(resolved.messageIds, [
      "msg-root-q",
      "msg-r1",
      "msg-r2",
      "msg-r3",
      "msg-r4",
      "msg-ag-5pts",
      "msg-ag-5pts-followup",
    ]);
    assert.equal(resolved.messages.length, 7);
    assert.equal(resolved.origins["msg-root-q"], "root");
    assert.equal(resolved.origins["msg-r1"], "direct_reply");
    assert.equal(resolved.origins["msg-ag-5pts"], "included");
    assert.equal(resolved.origins["msg-ag-5pts-followup"], "included_reply");
    // 3 条化学施工消息全部干净排除
    for (const chemId of ["msg-chem-1", "msg-chem-2", "msg-chem-3"]) {
      assert.ok(!resolved.messageIds.includes(chemId), `不应混入无关化学施工消息 ${chemId}`);
    }
    assert.equal(resolved.stats.filteredOutCount, 3);

    // 验证原消息数组与每条原消息零修改（加上 deepFreeze 保护）
    assert.equal(JSON.stringify(rawTimeline), snapshotBefore);
    // 修改返回结果也不会污染原始数组
    resolved.messages[0].text = "MUTATED_BY_CALLER";
    assert.equal(rawTimeline[0].text, "蜂巢思维第一步怎么把零散讨论和原句追踪先打牢？");

    // 3) 校验「移出关联」与不可移出根消息保护
    const badExcludeRoot = store.excludeMessage({
      workspaceDir,
      rootMessageId: "msg-root-q",
      messageId: "msg-root-q",
      removedBy: "owner",
    });
    assert.equal(badExcludeRoot.ok, false);
    assert.equal(badExcludeRoot.status, 400);

    const exRes = store.excludeMessage({
      workspaceDir,
      rootMessageId: "msg-root-q",
      messageId: "msg-r2",
      removedBy: "owner",
    });
    assert.equal(exRes.ok, true);
    assert.equal(exRes.sideEffects.triggeredNotifications, 0);

    const afterExclude = store.resolveThread({
      workspaceDir,
      rootMessageId: "msg-root-q",
      messages: rawTimeline,
    });
    assert.equal(afterExclude.messages.length, 6);
    assert.ok(!afterExclude.messageIds.includes("msg-r2"));

    // 再把 msg-r2 放回来，恢复完整 7 条
    const reInclude = store.includeMessage({
      workspaceDir,
      rootMessageId: "msg-root-q",
      messageId: "msg-r2",
      addedBy: "owner",
    });
    assert.equal(reInclude.ok, true);

    // 4) 记录带回主线的关键进展并检查 listThreads
    const mainlineRes = store.recordMainlineSummary({
      workspaceDir,
      rootMessageId: "msg-root-q",
      summaryMessageId: "msg-mainline-1",
      kind: "needs_owner",
      summary: "底座两模块先零耦合独立落地，待机主拍板第二步挂载入口。",
      actor: "观察员",
      at: "2026-04-20T09:15:00.000Z",
    });
    assert.equal(mainlineRes.ok, true);
    assert.equal(mainlineRes.note.kind, "needs_owner");

    // 5) 模拟进程重启：重新创建 store 实例，验证持久化数据完整恢复
    const restarted = createRoomThreadLinksStore({ exoHome });
    const resolvedAfterRestart = restarted.resolveThread({
      workspaceDir,
      rootMessageId: "msg-root-q",
      messages: rawTimeline,
    });
    assert.deepEqual(resolvedAfterRestart.messageIds, [
      "msg-root-q",
      "msg-r1",
      "msg-r2",
      "msg-r3",
      "msg-r4",
      "msg-ag-5pts",
      "msg-ag-5pts-followup",
    ]);
    assert.equal(resolvedAfterRestart.title, "蜂巢思维第一步底座设计");
    assert.equal(resolvedAfterRestart.mainlineNotes.length, 1);
    assert.equal(resolvedAfterRestart.mainlineNotes[0].summaryMessageId, "msg-mainline-1");

    const listed = restarted.listThreads({ workspaceDir, messages: rawTimeline });
    assert.equal(listed.ok, true);
    assert.equal(listed.count, 1);
    assert.equal(listed.threads[0].threadId, expectedThreadId);
    assert.equal(listed.threads[0].messageCount, 7);
    assert.ok(listed.threads[0].rootPreview.includes("蜂巢思维第一步"));
    assert.equal(listed.threads[0].mainlineNotes.length, 1);
    assert.equal(listed.threads[0].latestMainlineNote.kind, "needs_owner");
  }),
);

test(
  "场景 2（“软件没提醒”跨楼更正 + 精准反查不影响同条其他结论）：原作者更正保留原句、越权 403 拒绝、按 sectionKey 精准标过期、人工确认后不自动改结论",
  withTempHome(async ({ exoHome, workspaceDir }) => {
    const store = createClaimProvenanceStore({ exoHome });

    // 创建锚点 A（「软件没提醒」对应 Nu）和锚点 B（金磷键判断）
    const anchorARes = store.createAnchor({
      workspaceDir,
      kind: "message_quote",
      messageId: "msg-101",
      quote: "这里 Nu 进攻时软件没提醒价态异常，所以直接沿用了默认写法。",
      charStart: 0,
      charEnd: 31,
      authorId: "ag-writer",
      authorName: "反重力主笔",
      createdBy: "codex-obs",
      createdAt: "2026-04-20T10:00:00.000Z",
    });
    assert.equal(anchorARes.ok, true);
    const anchorAId = anchorARes.anchorId;

    const anchorBRes = store.createAnchor({
      workspaceDir,
      kind: "message_quote",
      messageId: "msg-102",
      quote: "Au-P 配位键采用实线配位表示，键角保持线性 180°。",
      authorId: "ag-chem",
      authorName: "化学专家",
      createdBy: "codex-obs",
      createdAt: "2026-04-20T10:01:00.000Z",
    });
    assert.equal(anchorBRes.ok, true);
    const anchorBId = anchorBRes.anchorId;
    assert.notEqual(anchorAId, anchorBId);

    // 同一条旧汇总 summary-1 的两个小节分别引用锚点 A 和锚点 B
    const citNu = store.registerCitation({
      workspaceDir,
      consumerKind: "summary",
      consumerId: "summary-1",
      consumerLabel: "上午复盘汇总 #1",
      sectionKey: "nu_warning",
      anchorId: anchorAId,
      citedAt: "2026-04-20T10:05:00.000Z",
    });
    assert.equal(citNu.ok, true);
    assert.equal(citNu.citation.stale, false);

    const citAuP = store.registerCitation({
      workspaceDir,
      consumerKind: "summary",
      consumerId: "summary-1",
      consumerLabel: "上午复盘汇总 #1",
      sectionKey: "au_p_bond",
      anchorId: anchorBId,
      citedAt: "2026-04-20T10:05:00.000Z",
    });
    assert.equal(citAuP.ok, true);
    assert.equal(citAuP.citation.stale, false);

    // 同时登记一个下游任务也引用了锚点 A
    const citTask = store.registerCitation({
      workspaceDir,
      consumerKind: "task",
      consumerId: "task-nu-check",
      consumerLabel: "核查 Nu 警告逻辑工单",
      sectionKey: "root_cause",
      anchorId: anchorAId,
      citedAt: "2026-04-20T10:06:00.000Z",
    });
    assert.equal(citTask.ok, true);

    // 跨过两条无关弯箭讨论锚点（互不干扰）
    const curved1 = store.createAnchor({
      workspaceDir,
      kind: "message_quote",
      messageId: "msg-103",
      quote: "弯箭弧度稍微调高 6px 会更清爽。",
      authorId: "ag-chem",
      authorName: "化学专家",
      createdBy: "ag-chem",
    });
    const curved2 = store.createAnchor({
      workspaceDir,
      kind: "message_quote",
      messageId: "msg-104",
      quote: "双头弯箭箭头尖端已对齐到孤对电子位置。",
      authorId: "ag-chem",
      authorName: "化学专家",
      createdBy: "ag-chem",
    });
    assert.equal(curved1.ok, true);
    assert.equal(curved2.ok, true);

    // 给锚点 A 补入试写证据与正式记录缺失说明
    const ev1 = store.appendNote({
      anchorId: anchorAId,
      type: "evidence",
      actorId: "codex-obs",
      actorName: "观察员",
      sourceMessageId: "msg-105",
      attachmentRef: {
        filePath: "logs/nu-dryrun-r10.log",
        version: "r10",
        sha256: "sha-log-r10",
      },
      text: "试写日志显示软件当时确实弹出了 Nu 价态提示，但原对话里没有留存截图与正式记录。",
      at: "2026-04-20T10:20:00.000Z",
    });
    assert.equal(ev1.ok, true);
    assert.equal(ev1.noteSeq, 1);

    const disputeNote = store.appendNote({
      anchorId: anchorAId,
      type: "dispute",
      actorId: "dsh-qa",
      actorName: "独立复核",
      sourceMessageId: "msg-106",
      text: "实测复现路径里软件有给出警告，原句“软件没提醒”与实测日志不符。",
      at: "2026-04-20T10:22:00.000Z",
    });
    assert.equal(disputeNote.ok, true);
    assert.equal(disputeNote.noteSeq, 2);

    // 校验越权红线：非原作者（也非机主）提交 correction 必须直接 403 拒绝，且不递增 noteSeq
    const forbiddenCorr = store.appendNote({
      anchorId: anchorAId,
      type: "correction",
      actorId: "dsh-qa",
      actorName: "独立复核",
      isOwner: false,
      text: "我替他改成软件其实有提醒。",
    });
    assert.equal(forbiddenCorr.ok, false);
    assert.equal(forbiddenCorr.status, 403);
    assert.equal(forbiddenCorr.code, "FORBIDDEN");
    assert.equal(store.getAnchor(anchorAId).noteSeq, 2);
    assert.equal(store.getAnchor(anchorAId).corrected, false);

    // 原作者本人提交 correction 成功：原句绝不覆盖删除，只挂 corrected + latestCorrectionNoteId + 新说明
    const authorCorr = store.appendNote({
      anchorId: anchorAId,
      type: "correction",
      actorId: "ag-writer",
      actorName: "反重力主笔",
      sourceMessageId: "msg-107",
      text: "本人更正：复查日志后确认软件当时确实提醒了 Nu 价态，是我漏看了折叠日志且正式记录缺失。",
      at: "2026-04-20T10:25:00.000Z",
    });
    assert.equal(authorCorr.ok, true);
    assert.equal(authorCorr.noteSeq, 3);

    const anchorAfter = store.getAnchor(anchorAId);
    assert.equal(anchorAfter.quote, "这里 Nu 进攻时软件没提醒价态异常，所以直接沿用了默认写法。");
    assert.equal(anchorAfter.corrected, true);
    assert.equal(anchorAfter.latestCorrectionNoteId, authorCorr.note.noteId);
    assert.equal(anchorAfter.latestCorrectionText, authorCorr.note.text);
    assert.equal(anchorAfter.notes.length, 3);

    // 从锚点 A 反向查找所有受影响结论：精准定位 summary-1/nu_warning 和 task-nu-check，且带完整变更差异
    const affectedA = store.findAffectedByAnchor(anchorAId);
    assert.equal(affectedA.ok, true);
    assert.equal(affectedA.totalCitations, 2);
    assert.equal(affectedA.staleCount, 2);
    const affectedSummary = affectedA.affected.find(x => x.consumerId === "summary-1");
    assert.ok(affectedSummary);
    assert.equal(affectedSummary.sectionKey, "nu_warning");
    assert.equal(affectedSummary.stale, true);
    assert.equal(affectedSummary.hasNewEvidence, true);
    assert.equal(affectedSummary.hasNewDispute, true);
    assert.equal(affectedSummary.hasNewCorrection, true);
    assert.deepEqual(
      affectedSummary.updates.map(u => u.type),
      ["evidence", "dispute", "correction"],
    );

    // 审查整条旧汇总 summary-1：只有 nu_warning 节 stale=true，同条里的 au_p_bond 节依然 stale=false 不受任何影响！
    const inspected = store.inspectConsumerCitations({
      consumerKind: "summary",
      consumerId: "summary-1",
    });
    assert.equal(inspected.ok, true);
    assert.equal(inspected.hasStaleCitations, true);
    assert.equal(inspected.staleCount, 1);
    assert.deepEqual(inspected.staleSections, ["nu_warning"]);
    assert.deepEqual(inspected.freshSections, ["au_p_bond"]);
    assert.equal(inspected.bySection.nu_warning.stale, true);
    assert.equal(inspected.bySection.nu_warning.updates.length, 3);
    assert.equal(inspected.bySection.au_p_bond.stale, false);
    assert.equal(inspected.bySection.au_p_bond.updates.length, 0);

    // 校验不能提前预签未来的版本号
    const badAck = store.acknowledgeCitationUpdate({
      citationId: citNu.citationId,
      reviewedUpToSeq: 99,
      reviewedBy: "codex-obs",
    });
    assert.equal(badAck.ok, false);
    assert.equal(badAck.status, 400);

    // 人工核对后确认已阅到 seq=3：不自动改原结论，仅清除该引用的 stale 标记
    const ackRes = store.acknowledgeCitationUpdate({
      citationId: citNu.citationId,
      reviewedUpToSeq: 3,
      reviewedBy: "codex-obs",
      reviewNote: "已人工核对原作者更正与试写日志，待另起新汇总修订。",
    });
    assert.equal(ackRes.ok, true);
    assert.equal(ackRes.autoModifiedConclusion, false);
    assert.equal(ackRes.citation.stale, false);
    assert.equal(ackRes.citation.reviewedUpToSeq, 3);

    // 重启后验证：summary-1 的两个小节都已无过期提示，而未人工确认的 task-nu-check 仍保持 stale=true
    assert.equal(existsSync(join(exoHome, CLAIM_PROVENANCE_FILENAME)), true);
    const restarted = createClaimProvenanceStore({ exoHome });
    const inspectedAfterRestart = restarted.inspectConsumerCitations({
      consumerKind: "summary",
      consumerId: "summary-1",
    });
    assert.equal(inspectedAfterRestart.hasStaleCitations, false);
    assert.equal(inspectedAfterRestart.staleCount, 0);

    const taskAfterRestart = restarted.inspectConsumerCitations({
      consumerKind: "task",
      consumerId: "task-nu-check",
    });
    assert.equal(taskAfterRestart.hasStaleCitations, true);
    assert.equal(taskAfterRestart.staleCount, 1);
  }),
);

test(
  "场景 3（图片圈选与版本绑定不张冠李戴 + 要求演进不替旧人背错 + 匿名锚点零泄密）",
  withTempHome(async ({ exoHome, workspaceDir }) => {
    const store = createClaimProvenanceStore({ exoHome });

    // 3A. 图片圈选与 sha256 版本强绑定：旧图 sha-v1 框选批注绝不串到新图 sha-v2；
    // region 统一采用 { x, y, width, height }（兼容输入 { x, y, w, h } 自动归一化），
    // 且 toThoughtAttachmentRef 干净投影且严禁透出本机绝对 path！
    const badRegion = store.createAnchor({
      workspaceDir,
      kind: "image_region",
      attachmentId: "att-v1",
      fileName: "scheme-preview.png",
      sha256: "sha-v1",
      region: { x: 0.8, y: 0.2, width: 0.5, height: 0.2 }, // 超出 0~1 归一化边界
      authorId: "owner",
    });
    assert.equal(badRegion.ok, false);
    assert.equal(badRegion.status, 400);

    // 传入兼容写法 { x, y, w, h } 并夹带本机 path，验证自动归一化为 { x, y, width, height } 且绝不透出 path
    const imgV1Anchor = store.createAnchor({
      workspaceDir,
      kind: "image_region",
      messageId: "msg-img-1",
      attachmentId: "att-v1",
      fileName: "scheme-preview.png",
      sha256: "sha-v1",
      url: "/api/exoskeleton/project-room/upload/abc123456789.png",
      mime: "image/png",
      size: 24576,
      path: "C:\\Users\\secret\\scheme-preview.png",
      region: { x: 0.12, y: 0.25, w: 0.3, h: 0.18 },
      caption: "旧图右上角这块反应条件字体偏小且重叠。",
      authorId: "owner",
      authorName: "机主",
      createdBy: "owner",
    });
    assert.equal(imgV1Anchor.ok, true);
    assert.deepEqual(imgV1Anchor.anchor.region, { x: 0.12, y: 0.25, width: 0.3, height: 0.18 });
    assert.equal("path" in imgV1Anchor.anchor, false);

    // 直接使用标准写法 { x, y, width, height } 且测试恶意本地 file:// url 会被剥离
    const imgV1Standard = store.createAnchor({
      workspaceDir,
      kind: "image_region",
      messageId: "msg-img-1b",
      attachmentId: "att-v1-b",
      fileName: "scheme-detail.webp",
      sha256: "sha-v1-b",
      url: "file:///C:/Users/secret/scheme-detail.webp",
      region: { x: 0.1, y: 0.1, width: 0.25, height: 0.25 },
      authorId: "owner",
    });
    assert.equal(imgV1Standard.ok, true);
    assert.deepEqual(imgV1Standard.anchor.region, { x: 0.1, y: 0.1, width: 0.25, height: 0.25 });

    // 验证 toThoughtAttachmentRef 导出函数与实例方法输出完全对齐前端协议且零本地 path 泄露
    const thoughtRef = toThoughtAttachmentRef(imgV1Anchor.anchor);
    assert.deepEqual(thoughtRef, {
      id: "att-v1",
      url: "/api/exoskeleton/project-room/upload/abc123456789.png",
      sha256: "sha-v1",
      name: "scheme-preview.png",
      mime: "image/png",
      kind: "image",
      size: 24576,
      region: { x: 0.12, y: 0.25, width: 0.3, height: 0.18 },
      messageId: "msg-img-1",
      anchorId: imgV1Anchor.anchorId,
    });
    assert.equal("path" in thoughtRef, false);
    assert.ok(!JSON.stringify(thoughtRef).includes("C:\\\\Users"));
    assert.deepEqual(store.toThoughtAttachmentRef(imgV1Anchor.anchorId), thoughtRef);

    // 验证恶意 file:// URL 在投影时被清空、不透出任何本地路径
    const sanitizedThoughtRef = store.toThoughtAttachmentRef(imgV1Standard.anchorId);
    assert.equal(sanitizedThoughtRef.url, "");
    assert.equal(sanitizedThoughtRef.mime, "image/webp");
    assert.equal(sanitizedThoughtRef.kind, "image");
    assert.equal("path" in sanitizedThoughtRef, false);
    assert.ok(!JSON.stringify(sanitizedThoughtRef).includes("secret"));

    // 换新图 sha-v2 后查询：旧图批注牢牢挂在 sha-v1，绝不张冠李戴到 sha-v2
    const onOldImg = store.listAnchors({ workspaceDir, kind: "image_region", sha256: "sha-v1" });
    assert.equal(onOldImg.count, 1);
    assert.equal(onOldImg.anchors[0].anchorId, imgV1Anchor.anchorId);
    assert.deepEqual(onOldImg.anchors[0].region, { x: 0.12, y: 0.25, width: 0.3, height: 0.18 });

    const onNewImg = store.listAnchors({ workspaceDir, kind: "image_region", sha256: "sha-v2" });
    assert.equal(onNewImg.count, 0);

    // 3B. 文件版本绑定：第 10 轮存档 vs 第 11 轮存档各自回到当时那份
    const fileR10 = store.createAnchor({
      workspaceDir,
      kind: "file_version",
      filePath: "reports/round-archive.md",
      version: "round-10",
      sha256: "sha-file-r10",
      lineStart: 12,
      lineEnd: 28,
      excerpt: "第 10 轮存档：初始路线方案",
      authorId: "codex-obs",
      authorName: "观察员",
    });
    const fileR11 = store.createAnchor({
      workspaceDir,
      kind: "file_version",
      filePath: "reports/round-archive.md",
      version: "round-11",
      sha256: "sha-file-r11",
      lineStart: 12,
      lineEnd: 30,
      excerpt: "第 11 轮存档：修订后路线方案",
      authorId: "codex-obs",
      authorName: "观察员",
    });
    assert.equal(fileR10.ok, true);
    assert.equal(fileR11.ok, true);
    assert.equal(store.listAnchors({ workspaceDir, filePath: "reports/round-archive.md", version: "round-10" }).count, 1);
    assert.equal(store.listAnchors({ workspaceDir, filePath: "reports/round-archive.md", version: "round-11" }).count, 1);

    // 3C. 要求连续演进：“下午演示” → “现场画、可延期” → “补原图、区分模型与软件”
    const req1 = store.createAnchor({
      workspaceDir,
      kind: "message_quote",
      messageId: "msg-req-1",
      quote: "今天下午演示，先准备一份可展示的样稿即可。",
      topicKey: "demo-delivery",
      isRequirement: true,
      requirementLabel: "初版演示要求",
      authorId: "owner",
      authorName: "机主",
      createdBy: "owner",
      createdAt: "2026-04-20T08:00:00.000Z",
      effectiveAt: "2026-04-20T08:00:00.000Z",
    });
    assert.equal(req1.ok, true);

    // 早先同事在 08:30 基于当时唯一有效的 req1 给出推荐样稿的答复
    const earlyReplyCitation = store.registerCitation({
      workspaceDir,
      consumerKind: "room_message",
      consumerId: "msg-early-sample-reply",
      consumerLabel: "早先基于下午演示推荐样稿的答复",
      sectionKey: "sample_draft_plan",
      anchorId: req1.anchorId,
      citedAt: "2026-04-20T08:30:00.000Z",
    });
    assert.equal(earlyReplyCitation.ok, true);

    // 校验权限红线：非机主试图提交 requirement_change 必须 403 拒绝！
    const forbiddenReqChange = store.appendNote({
      anchorId: req1.anchorId,
      type: "requirement_change",
      actorId: "ag-writer",
      actorName: "反重力主笔",
      isOwner: false,
      text: "我自己把演示改到明天。",
    });
    assert.equal(forbiddenReqChange.ok, false);
    assert.equal(forbiddenReqChange.status, 403);
    assert.equal(forbiddenReqChange.code, "FORBIDDEN");

    // 10:00 机主正式将要求变更为“现场画、可延期”（取代旧要求“下午演示”）
    const req2 = store.createAnchor({
      workspaceDir,
      kind: "message_quote",
      messageId: "msg-req-2",
      quote: "改成现场实时绘制验证，不再交提前样稿，时间可延期。",
      topicKey: "demo-delivery",
      isRequirement: true,
      requirementLabel: "第二版现场画要求",
      supersedesAnchorIds: [req1.anchorId],
      authorId: "owner",
      authorName: "机主",
      createdBy: "owner",
      createdAt: "2026-04-20T10:00:00.000Z",
      effectiveAt: "2026-04-20T10:00:00.000Z",
    });
    assert.equal(req2.ok, true);

    // 11:30 机主在 req2 基础上再补要求变更“补原图、区分模型与软件”，并附带最新原图版本 sha-v2（叠加生效，不废止“现场画、可延期”）
    const req3Note = store.appendNote({
      anchorId: req2.anchorId,
      type: "requirement_change",
      actorId: "owner",
      actorName: "机主",
      isOwner: true,
      supersedesPrevious: false, // 补充叠加在“现场画、可延期”之上
      sourceMessageId: "msg-req-3",
      effectiveAt: "2026-04-20T11:30:00.000Z",
      at: "2026-04-20T11:30:00.000Z",
      attachmentRef: {
        kind: "image_region",
        attachmentId: "att-v2",
        fileName: "scheme-original-v2.png",
        sha256: "sha-v2",
        label: "最新标准原图 v2",
      },
      text: "补充要求：必须补全原始参考图，并且把模型推理问题与软件自身缺陷明确区分记录。",
    });
    assert.equal(req3Note.ok, true);
    assert.equal(req3Note.note.retroactiveFault, false);

    // 新同事在 12:00 进来，拉取当前有效要求快照：
    // 1) 应只包含当前仍有效的要求（“现场画、可延期” + “补原图、区分模型与软件”）和最新原图 v2；
    // 2) 绝不把已被取代的“下午演示/提前样稿”夹带进 activeRequirements！
    const currentSnapshot = store.getEffectiveRequirementSnapshot({
      workspaceDir,
      topicKey: "demo-delivery",
    });
    assert.equal(currentSnapshot.ok, true);
    assert.equal(currentSnapshot.activeCount, 2);
    const activeTexts = currentSnapshot.activeRequirements.map(r => r.text).join("\n");
    assert.ok(activeTexts.includes("现场实时绘制"));
    assert.ok(activeTexts.includes("区分记录"));
    assert.ok(!activeTexts.includes("今天下午演示"), "被取代的旧要求不得混入当前有效要求清单");
    assert.equal(currentSnapshot.supersededCount, 1);
    assert.equal(currentSnapshot.supersededRequirements[0].anchorId, req1.anchorId);
    assert.equal(currentSnapshot.keyArtifacts.length, 1);
    assert.equal(currentSnapshot.keyArtifacts[0].sha256, "sha-v2");

    // 核查早先 08:30 发言的历史生效上下文：当时生效的正是 req1，后续 10:00/11:30 的改要求归类在 laterChanges，绝不误扣旧人错责！
    const historicalSnapshot = store.getEffectiveRequirementSnapshot({
      workspaceDir,
      topicKey: "demo-delivery",
      asOf: "2026-04-20T08:30:00.000Z",
    });
    assert.equal(historicalSnapshot.ok, true);
    assert.equal(historicalSnapshot.activeCount, 1);
    assert.equal(historicalSnapshot.activeRequirements[0].anchorId, req1.anchorId);
    assert.equal(historicalSnapshot.supersededCount, 0);
    assert.equal(historicalSnapshot.laterChanges.length, 2);
    // 早先引用本身也保存了当时生效上下文快照
    const earlyInspect = store.inspectConsumerCitations({
      consumerKind: "room_message",
      consumerId: "msg-early-sample-reply",
    });
    assert.equal(earlyInspect.citations[0].effectiveContext.requirementStatusAtCitation, "active");
    assert.equal(earlyInspect.citations[0].effectiveContext.anchorEffectiveAt, "2026-04-20T08:00:00.000Z");

    // 3D. 匿名锚点严守零泄密红线：对普通成员视图零「机主」/「owner」/匿名元字段泄露，对机主本人视图可见自标
    const anonAnchorRes = store.createAnchor({
      workspaceDir,
      kind: "message_quote",
      messageId: "msg-anon-1",
      quote: "这里别先急着下结论，先把原始日志和截图版本对上再说。",
      authorId: "owner",
      authorName: "机主",
      createdBy: "owner",
      createdByName: "机主",
      isAnonymous: true,
      anonymousId: "anon-4821",
      anonymousAlias: "同伴 4821",
    });
    assert.equal(anonAnchorRes.ok, true);

    // 匿名机主本人再对自己的匿名锚点补一条更正说明
    const anonCorr = store.appendNote({
      anchorId: anonAnchorRes.anchorId,
      type: "correction",
      actorId: "owner",
      actorName: "机主",
      isOwner: true,
      text: "补充一点：截图版本也要顺手带上哈希，方便后面排查。",
    });
    assert.equal(anonCorr.ok, true);

    const rawAnchor = store.getAnchor(anonAnchorRes.anchorId, { isOwnerView: true });
    assert.equal(rawAnchor.authorId, "owner");
    assert.equal(rawAnchor.authorName, "机主");
    assert.equal(rawAnchor.isAnonymous, true);
    assert.equal(rawAnchor.anonymousAlias, "同伴 4821");

    const publicView = projectAnchorForViewer(rawAnchor, { isOwnerView: false });
    assert.equal(publicView.authorId, "anon-4821");
    assert.equal(publicView.authorName, "同伴 4821");
    assert.equal(publicView.createdBy, "anon-4821");
    assert.equal(publicView.createdByName, "同伴 4821");
    assert.equal(publicView.notes[0].actorId, "anon-4821");
    assert.equal(publicView.notes[0].actorName, "同伴 4821");
    assertZeroIdentityLeak(JSON.stringify(publicView), "普通成员视图下的匿名锚点");

    // 通过 getAnchor / listAnchors 传 isOwnerView: false 同样 100% 零泄密
    const publicViaGet = store.getAnchor(anonAnchorRes.anchorId, { isOwnerView: false });
    assertZeroIdentityLeak(JSON.stringify(publicViaGet), "getAnchor(isOwnerView=false)");

    const publicViaList = store.listAnchors({
      workspaceDir,
      messageId: "msg-anon-1",
      isOwnerView: false,
    });
    assert.equal(publicViaList.count, 1);
    assertZeroIdentityLeak(JSON.stringify(publicViaList.anchors[0]), "listAnchors(isOwnerView=false)");

    // 跨重启验证持久化文件可完整还原全部锚点、引用、要求演进与匿名投影
    const rawDisk = JSON.parse(readFileSync(join(exoHome, CLAIM_PROVENANCE_FILENAME), "utf8"));
    assert.ok(Array.isArray(rawDisk.anchors) && rawDisk.anchors.length >= 6);
    const restarted = createClaimProvenanceStore({ exoHome });
    const snapAfterRestart = restarted.getEffectiveRequirementSnapshot({
      workspaceDir,
      topicKey: "demo-delivery",
    });
    assert.equal(snapAfterRestart.activeCount, 2);
    assert.equal(snapAfterRestart.supersededCount, 1);
    assert.equal(snapAfterRestart.keyArtifacts[0].sha256, "sha-v2");
    const anonPublicAfterRestart = restarted.getAnchor(anonAnchorRes.anchorId, { isOwnerView: false });
    assertZeroIdentityLeak(JSON.stringify(anonPublicAfterRestart), "重启后普通成员视图匿名锚点");

    // 3E. 组合锚点（同时引用原句 + 图片圈选）与反向引用在普通视图下的匿名零泄密
    const compositeAnchor = restarted.createAnchor({
      workspaceDir,
      targets: [
        {
          kind: "message_quote",
          messageId: "msg-anon-2",
          quote: "请对照框选里的催化剂配体再核对一遍。",
        },
        {
          kind: "image_region",
          messageId: "msg-anon-2",
          attachmentId: "att-v2",
          fileName: "scheme-original-v2.png",
          sha256: "sha-v2",
          url: "/api/exoskeleton/project-room/upload/def987654321.png",
          mime: "image/png",
          size: 40960,
          region: { x: 0.4, y: 0.3, width: 0.2, height: 0.15 },
        },
      ],
      authorId: "owner",
      authorName: "机主",
      createdBy: "owner",
      isAnonymous: true,
      anonymousId: "anon-4821",
      anonymousAlias: "同伴 4821",
    });
    assert.equal(compositeAnchor.ok, true);
    assert.equal(compositeAnchor.anchor.kind, "composite");

    const compositeRef = restarted.toThoughtAttachmentRef(compositeAnchor.anchorId);
    assert.deepEqual(compositeRef, {
      id: "att-v2",
      url: "/api/exoskeleton/project-room/upload/def987654321.png",
      sha256: "sha-v2",
      name: "scheme-original-v2.png",
      mime: "image/png",
      kind: "image",
      size: 40960,
      region: { x: 0.4, y: 0.3, width: 0.2, height: 0.15 },
      messageId: "msg-anon-2",
      anchorId: compositeAnchor.anchorId,
    });

    const anonCite = restarted.registerCitation({
      workspaceDir,
      consumerKind: "thought_conclusion",
      consumerId: "thought-topic-1",
      consumerLabel: "一起想想结论 #1",
      sectionKey: "ligand_check",
      anchorId: compositeAnchor.anchorId,
    });
    assert.equal(anonCite.ok, true);
    const affectedPublic = restarted.findAffectedByAnchor(compositeAnchor.anchorId, { isOwnerView: false });
    assert.equal(affectedPublic.ok, true);
    assertZeroIdentityLeak(JSON.stringify(affectedPublic), "findAffectedByAnchor(isOwnerView=false)");
  }),
);
