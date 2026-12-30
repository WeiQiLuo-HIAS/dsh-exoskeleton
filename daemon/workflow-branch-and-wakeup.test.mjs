/**
 * Regression suite for:
 *  1. Workflow template branching / forking / base sync (`organs/workflow-branch.mjs`,
 *     `organs/workflow-details.mjs`, `organs/workflow-loop.mjs`).
 *  2. Owner-session tracking via `server-organ-dispatcher.mjs` & `workflow-loop.mjs`.
 *  3. Automatic owner-session wakeup on `POST /api/workbench-v2/workflows/action`
 *     (`submit_human_feedback` & `rollback`) in `daemon/server.mjs`, including:
 *     - explicit `notifySessionId`
 *     - persisted `run.ownerSession`
 *     - exact `workspaceDir` match
 *     - empty-`workspaceDir` title-token fallback (e.g. `nmr-engine` -> "Resume DSH NMR Project Development")
 *     - real `sessionRelay.sendToSession` payload contract compatibility (zero 400/invalid_wake)
 *     - graceful `no_target_session` and `send_failed` degradation (never breaks feedback save).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flushGitQueue } from "../cortex/fs-utils.mjs";
import { createWorkflowLoopOrgan } from "../organs/workflow-loop.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function cleanupLater(t, fn) {
  if (typeof t?.after === "function") t.after(fn);
  else if (typeof t?.onTestFinished === "function") t.onTestFinished(fn);
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { status: res.status, data };
}

test("workflow-loop supports branch / fork with stepOverrides, insertSteps, removeStepIds, auto-ID, and branchDiff", async (t) => {
  const root = makeTempDir("exo-wf-branch-unit-");
  const exoHome = join(root, "exo");
  const wsDir = join(root, "ws");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(wsDir, { recursive: true });
  writeFileSync(join(wsDir, "README.md"), "base\n", "utf8");

  cleanupLater(t, async () => {
    await flushGitQueue(join(exoHome, "cortex")).catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  const organ = createWorkflowLoopOrgan({ exoHome, getWorkspaceDir: () => wsDir });

  // 1. Define shared base workflow template
  const baseDefRes = await organ.invoke("define", {
    definition: {
      id: "engineering-delivery-qa-loop",
      title: "通用工程闭环交付模板",
      description: "蓝图对齐 -> 实现 -> 独立验货 -> 人类拍板",
      domain: "engineering",
      maxRounds: 8,
      stagnationLimit: 3,
      targetFiles: ["README.md"],
      stopRule: { metricKey: "defects", direction: "min" },
      steps: [
        { id: "blueprint", kind: "analyze", title: "蓝图与范围对齐" },
        { id: "implement", kind: "analyze", title: "并行实现改动" },
        { id: "sandbox_qa", kind: "borrow", capability: "qa.runner", action: "run", args: { strict: true, mode: "generic" }, title: "独立沙盘验收" },
        { id: "legacy_audit", kind: "analyze", title: "旧版手工检查项" },
        { id: "human_gate", kind: "human_gate", title: "人类终审拍板", options: ["满意结束", "继续微调下一轮", "回退上一轮"] },
      ],
    },
  });
  assert.equal(baseDefRes.ok, true);

  // 2. Branch with object stepOverrides, insertSteps (after & before & append), removeStepIds, targetFiles, stopRule
  const branched = await organ.invoke("branch", {
    baseWorkflowId: "engineering-delivery-qa-loop",
    id: "chemsmith-delivery-loop",
    title: "ChemSmith 化学绘图工程交付分支",
    domain: "chemistry",
    branchNotes: "增加化学结构校验并替换沙盘验收命令",
    targetFiles: ["src/canvas.ts", "src/export.ts"],
    stopRule: { metricKey: "svgOverlapCount", direction: "min" },
    removeStepIds: ["legacy_audit"],
    stepOverrides: {
      sandbox_qa: {
        title: "ChemSmith 真图渲染与结构式双检",
        args: { mode: "chemsmith-svg" },
      },
      non_existent_step: {
        title: "不存在的步骤应优雅忽略",
      },
    },
    insertSteps: [
      {
        afterStepId: "implement",
        step: { id: "chem_verify", kind: "borrow", capability: "chemsmith.verify", title: "化学价态与立体化学校验" },
      },
      {
        beforeStepId: "human_gate",
        step: { id: "preview_push", kind: "analyze", title: "登记高清反应式预览" },
      },
      {
        step: { id: "post_archive", kind: "analyze", title: "沉淀糖化学母版经验" },
      },
    ],
  });
  assert.equal(branched.ok, true);
  assert.equal(branched.branched, true);
  assert.equal(Object.hasOwn(branched.git || {}, "promise"), false);

  const def = branched.definition;
  assert.equal(def.id, "chemsmith-delivery-loop");
  assert.equal(def.extends, "engineering-delivery-qa-loop");
  assert.equal(def.baseTitle, "通用工程闭环交付模板");
  assert.equal(def.branchNotes, "增加化学结构校验并替换沙盘验收命令");
  assert.deepEqual(def.targetFiles, ["src/canvas.ts", "src/export.ts"]);
  assert.deepEqual(def.stopRule, { metricKey: "svgOverlapCount", direction: "min" });
  assert.deepEqual(
    def.steps.map((s) => s.id),
    ["blueprint", "implement", "chem_verify", "sandbox_qa", "preview_push", "human_gate", "post_archive"],
  );
  const qaStep = def.steps.find((s) => s.id === "sandbox_qa");
  assert.equal(qaStep.title, "ChemSmith 真图渲染与结构式双检");
  assert.deepEqual(qaStep.args, { strict: true, mode: "chemsmith-svg" });
  assert.deepEqual(def.branchDiff, {
    overriddenStepIds: ["sandbox_qa"],
    insertedStepIds: ["chem_verify", "preview_push", "post_archive"],
    removedStepIds: ["legacy_audit"],
    changedTargetFiles: true,
    changedStopRule: true,
  });

  // 3. `fork` alias omitting `id` auto-generates safe valid ID and accepts array form stepOverrides
  const forked = await organ.invoke("fork", {
    extends: "engineering-delivery-qa-loop",
    stepOverrides: [{ id: "implement", title: "NMR FID 迭代减负施工" }],
  });
  assert.equal(forked.ok, true);
  assert.equal(forked.branched, true);
  assert.match(forked.definition.id, /^engineering-delivery-qa-loop-br-[a-z0-9]+/);
  assert.equal(forked.definition.title, "通用工程闭环交付模板（分支）");
  assert.equal(forked.definition.steps.find((s) => s.id === "implement").title, "NMR FID 迭代减负施工");
  assert.deepEqual(forked.definition.targetFiles, ["README.md"]);
  assert.equal(forked.definition.branchDiff.changedTargetFiles, false);
  assert.equal(forked.definition.branchDiff.changedStopRule, false);

  // 4. Error handling: missing base & invalid override kind
  const missingBase = await organ.invoke("branch", { baseWorkflowId: "does-not-exist", id: "bad-child" });
  assert.equal(missingBase.ok, false);
  assert.match(missingBase.error, /未找到父工作流模板：does-not-exist/);

  const badKind = await organ.invoke("branch", {
    baseWorkflowId: "engineering-delivery-qa-loop",
    id: "bad-kind-child",
    stepOverrides: { implement: { kind: "shell_exec" } },
  });
  assert.equal(badKind.ok, false);
  assert.equal(badKind.reason, "invalid_definition");

  // 5. status overview exposes extends, baseTitle, and branchDiff on branched definitions
  const statusOut = await organ.invoke("status", {});
  assert.equal(statusOut.ok, true);
  const chemSummary = statusOut.definitions.find((d) => d.id === "chemsmith-delivery-loop");
  assert.equal(chemSummary.extends, "engineering-delivery-qa-loop");
  assert.equal(chemSummary.baseTitle, "通用工程闭环交付模板");
  assert.deepEqual(chemSummary.branchDiff.removedStepIds, ["legacy_audit"]);
});

test("define with extends rejects circular inheritance (A -> B -> A) and sync_base merges updated base steps cleanly", async (t) => {
  const root = makeTempDir("exo-wf-sync-cycle-");
  const exoHome = join(root, "exo");
  const wsDir = join(root, "ws");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(wsDir, { recursive: true });

  cleanupLater(t, async () => {
    await flushGitQueue(join(exoHome, "cortex")).catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  const organ = createWorkflowLoopOrgan({ exoHome, getWorkspaceDir: () => wsDir });

  // Base A
  const defA = await organ.invoke("define", {
    id: "tpl-a",
    title: "基础模板 A",
    domain: "engineering",
    targetFiles: ["base.txt"],
    stopRule: { metricKey: "score", direction: "max" },
    steps: [
      { id: "s1", kind: "analyze", title: "步骤一" },
      { id: "s2", kind: "analyze", title: "步骤二" },
      { id: "gate", kind: "human_gate", title: "人工验收" },
    ],
  });
  assert.equal(defA.ok, true);

  // Define B extending A
  const defB = await organ.invoke("define", {
    id: "tpl-b",
    extends: "tpl-a",
    title: "子模板 B",
    removeStepIds: ["s2"],
    stepOverrides: { s1: { title: "步骤一（B 定制）" } },
    insertSteps: [{ afterStepId: "s1", step: { id: "b_extra", kind: "analyze", title: "B 专属步骤" } }],
  });
  assert.equal(defB.ok, true);
  assert.equal(defB.definition.extends, "tpl-a");
  assert.deepEqual(defB.definition.steps.map((s) => s.id), ["s1", "b_extra", "gate"]);

  // Self cycle A -> A rejected
  const selfCycle = await organ.invoke("define", { id: "tpl-a", extends: "tpl-a" });
  assert.equal(selfCycle.ok, false);
  assert.match(selfCycle.error, /检测到循环继承/);

  // Mutual cycle A -> B -> A rejected
  const mutualCycle = await organ.invoke("define", { id: "tpl-a", extends: "tpl-b" });
  assert.equal(mutualCycle.ok, false);
  assert.match(mutualCycle.error, /检测到循环继承/);

  // Non-branch template cannot sync_base
  const syncBaseErr = await organ.invoke("sync_base", { workflowId: "tpl-a" });
  assert.equal(syncBaseErr.ok, false);
  assert.equal(syncBaseErr.reason, "not_a_branch");

  // Update base A: add a new mandatory step `security_audit` and update targetFiles
  const updateA = await organ.invoke("define", {
    id: "tpl-a",
    title: "基础模板 A（v2）",
    domain: "engineering",
    targetFiles: ["base.txt", "security.md"],
    stopRule: { metricKey: "score", direction: "max" },
    steps: [
      { id: "s1", kind: "analyze", title: "步骤一" },
      { id: "s2", kind: "analyze", title: "步骤二" },
      { id: "security_audit", kind: "analyze", title: "新增安全扫描步骤" },
      { id: "gate", kind: "human_gate", title: "人工验收" },
    ],
  });
  assert.equal(updateA.ok, true);

  // sync_base on B picks up `security_audit` + updated baseTitle + inherited targetFiles, while preserving B's patch!
  const syncedB = await organ.invoke("sync_base", { workflowId: "tpl-b" });
  assert.equal(syncedB.ok, true);
  assert.equal(syncedB.synced, true);
  assert.equal(syncedB.definition.baseTitle, "基础模板 A（v2）");
  assert.deepEqual(syncedB.definition.targetFiles, ["base.txt", "security.md"]);
  assert.deepEqual(syncedB.definition.steps.map((s) => s.id), ["s1", "b_extra", "security_audit", "gate"]);
  assert.equal(syncedB.definition.steps[0].title, "步骤一（B 定制）");
  assert.deepEqual(syncedB.definition.branchDiff.removedStepIds, ["s2"]);
  assert.deepEqual(syncedB.definition.branchDiff.overriddenStepIds, ["s1"]);
  assert.deepEqual(syncedB.definition.branchDiff.insertedStepIds, ["b_extra"]);

  // Branch C explicitly overrides targetFiles & stopRule -> sync_base preserves C's overrides while pulling `security_audit`
  const defC = await organ.invoke("branch", {
    baseWorkflowId: "tpl-a",
    id: "tpl-c",
    targetFiles: ["custom-c.txt"],
    stopRule: { metricKey: "customMetric", direction: "min" },
  });
  assert.equal(defC.ok, true);
  assert.equal(defC.definition.branchDiff.changedTargetFiles, true);
  assert.equal(defC.definition.branchDiff.changedStopRule, true);

  await organ.invoke("define", {
    id: "tpl-a",
    title: "基础模板 A（v3）",
    domain: "engineering",
    targetFiles: ["base-v3.txt"],
    stopRule: { metricKey: "scoreV3", direction: "max" },
    steps: [
      { id: "s1", kind: "analyze", title: "步骤一" },
      { id: "s2", kind: "analyze", title: "步骤二" },
      { id: "security_audit", kind: "analyze", title: "新增安全扫描步骤" },
      { id: "perf_check", kind: "analyze", title: "新增性能复核" },
      { id: "gate", kind: "human_gate", title: "人工验收" },
    ],
  });
  const syncedC = await organ.invoke("sync_base", { workflowId: "tpl-c" });
  assert.equal(syncedC.ok, true);
  assert.deepEqual(syncedC.definition.targetFiles, ["custom-c.txt"]);
  assert.deepEqual(syncedC.definition.stopRule, { metricKey: "customMetric", direction: "min" });
  assert.ok(syncedC.definition.steps.some((s) => s.id === "perf_check"));
});

test("ownerSession is recorded on start / run_round / request_human_gate and ignores mcp-http", async (t) => {
  const root = makeTempDir("exo-wf-owner-session-");
  const exoHome = join(root, "exo");
  const wsDir = join(root, "ws");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(wsDir, { recursive: true });
  writeFileSync(join(wsDir, "out.txt"), "v0\n", "utf8");

  cleanupLater(t, async () => {
    await flushGitQueue(join(exoHome, "cortex")).catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  const organ = createWorkflowLoopOrgan({ exoHome, getWorkspaceDir: () => wsDir });
  await organ.invoke("define", {
    id: "owner-test-wf",
    title: "会话归属测试",
    targetFiles: ["out.txt"],
    steps: [
      { id: "work", kind: "analyze", title: "干活" },
      { id: "gate", kind: "human_gate", title: "拍板" },
    ],
  });

  // 1. Ignoring "mcp-http" or empty sessionId
  const startedAnon = await organ.invoke("start", {
    workflowId: "owner-test-wf",
    __callerHostId: "mcp-http",
    __callerSessionId: "mcp-http",
  });
  assert.equal(startedAnon.ok, true);
  assert.equal(startedAnon.run.ownerSession, undefined);

  // 2. Recording on start, updating on run_round, and updating on request_human_gate
  const sid1 = "11111111-2222-3333-4444-555555555551";
  const sid2 = "11111111-2222-3333-4444-555555555552";
  const sid3 = "11111111-2222-3333-4444-555555555553";
  const started = await organ.invoke("start", {
    workflowId: "owner-test-wf",
    __callerHostId: "antigravity",
    __callerSessionId: sid1,
  });
  assert.equal(started.ok, true);
  assert.equal(started.run.ownerSession.hostId, "antigravity");
  assert.equal(started.run.ownerSession.sessionId, sid1);

  const runId = started.run.runId;
  writeFileSync(join(wsDir, "out.txt"), "v1\n", "utf8");
  const r1 = await organ.invoke("run_round", {
    runId,
    skipBorrow: true,
    summary: "r1",
    ownerHostId: "codex",
    ownerSessionId: sid2,
  });
  assert.equal(r1.ok, true);
  const stAfterR1 = await organ.invoke("status", { runId });
  assert.equal(stAfterR1.run.ownerSession.hostId, "codex");
  assert.equal(stAfterR1.run.ownerSession.sessionId, sid2);

  const gate = await organ.invoke("request_human_gate", {
    runId,
    summary: "等待拍板",
    __callerHostId: "antigravity",
    __callerSessionId: sid3,
  });
  assert.equal(gate.ok, true);
  const stAfterGate = await organ.invoke("status", { runId });
  assert.equal(stAfterGate.run.ownerSession.hostId, "antigravity");
  assert.equal(stAfterGate.run.ownerSession.sessionId, sid3);
});

test("POST /workflows/action supports branch/sync_base and automatically wakes ownerSession, title-token fallback (nmr-engine), and degrades cleanly on no match / send failure", async (t) => {
  const root = makeTempDir("exo-wf-wakeup-e2e-");
  let daemon = null;
  cleanupLater(t, async () => {
    try { if (daemon) await daemon.close(); } catch { /* ignore */ }
    await flushGitQueue(join(root, "exo-home", "cortex")).catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  const exoHome = join(root, "exo-home");
  const nmrWs = join(root, "projects", "nmr-engine");
  const orphanWs = join(root, "projects", "unmatched-xyz-777");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(nmrWs, { recursive: true });
  mkdirSync(orphanWs, { recursive: true });
  writeFileSync(join(nmrWs, "keep.json"), '{"peaks":[1.2, 3.35]}\n', "utf8");
  writeFileSync(join(orphanWs, "keep.json"), '{"peaks":[]}\n', "utf8");

  daemon = await startExoskeletonDaemon({
    homeDir: exoHome,
    workspaceDir: nmrWs,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
  });
  await daemon.pool.primary?.startPromise;

  // Base workflow template
  const baseDef = await daemon.workflowLoop.invoke("define", {
    definition: {
      id: "generic-curation-loop",
      title: "通用数据精修循环",
      domain: "general",
      maxRounds: 5,
      targetFiles: ["keep.json"],
      steps: [
        { id: "process", kind: "analyze", title: "处理数据" },
        { id: "gate", kind: "human_gate", title: "人类拍板" },
      ],
    },
  });
  assert.equal(baseDef.ok, true);

  // 1. Test POST /workflows/action with `branch` & `sync_base`
  const branchAction = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "branch",
    baseWorkflowId: "generic-curation-loop",
    id: "nmr-curation-branch",
    title: "NMR 谱图精修分支",
    domain: "nmr",
    stepOverrides: { process: { title: "运行 nmr-engine FID 减负并校核积分" } },
  });
  assert.equal(branchAction.status, 200);
  assert.equal(branchAction.data.ok, true);
  assert.equal(branchAction.data.branched, true);
  assert.equal(branchAction.data.definition.extends, "generic-curation-loop");

  const syncAction = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "sync_base",
    workflowId: "nmr-curation-branch",
  });
  assert.equal(syncAction.status, 200);
  assert.equal(syncAction.data.ok, true);
  assert.equal(syncAction.data.synced, true);

  // 2. First verify REAL `/api/exoskeleton/sessions/send` accepts our wakeup payload (zero 400 / invalid_wake)
  const OWNER_UUID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const organStart = await postJson(`${daemon.origin}/api/exoskeleton/organ/call`, {
    organId: "workflow-loop",
    action: "start",
    actor: "antigravity",
    sessionId: OWNER_UUID,
    workspaceDir: nmrWs,
    args: { workflowId: "nmr-curation-branch", goal: "测试真实会话中继投递" },
  });
  assert.equal(organStart.status, 200);
  assert.equal(organStart.data.ok, true);
  const realRelayRunId = organStart.data.data.run.runId;
  assert.equal(organStart.data.data.run.ownerSession.hostId, "antigravity");
  assert.equal(organStart.data.data.run.ownerSession.sessionId, OWNER_UUID);

  writeFileSync(join(nmrWs, "keep.json"), '{"peaks":[1.2, 3.35, 4.1]}\n', "utf8");
  await daemon.workflowLoop.invoke("run_round", {
    runId: realRelayRunId,
    skipBorrow: true,
    summary: "第 1 轮减负完成",
    requestHumanGate: true,
  });

  const realFb = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "submit_human_feedback",
    runId: realRelayRunId,
    decision: "continue",
    feedback: "3.35 ppm 处仍有探头鬼影，请加大衰减后再跑一轮",
  });
  assert.equal(realFb.status, 200);
  assert.equal(realFb.data.ok, true);
  assert.equal(realFb.data.wakeup.attempted, true);
  assert.equal(realFb.data.wakeup.ok, true);
  assert.equal(realFb.data.wakeup.hostId, "antigravity");
  assert.equal(realFb.data.wakeup.sessionId, OWNER_UUID);
  assert.equal(realFb.data.wakeup.matchedBy, "owner_session");
  assert.ok(realFb.data.wakeup.deliveryId);
  const storedRealRun = JSON.parse(readFileSync(join(exoHome, "tape", "workflows", `${realRelayRunId}.json`), "utf8"));
  assert.equal(storedRealRun.lastWakeup.ok, true);
  assert.equal(storedRealRun.lastWakeup.sessionId, OWNER_UUID);

  // 3. Intercept `/api/exoskeleton/sessions` & `/api/exoskeleton/sessions/send` on daemon.webServer
  //    to test all target-selection strategies and exact payload details.
  const NMR_SESSION_UUID = "99999999-8888-4777-8666-555555555555";
  const OTHER_SESSION_UUID = "12121212-3434-4565-8787-909090909090";
  let mockSessionsPayload = {
    ok: true,
    hosts: [
      {
        hostId: "antigravity",
        sessions: [
          {
            id: OTHER_SESSION_UUID,
            hostId: "antigravity",
            title: "ChemSmith Canvas UI Polish",
            workspaceDir: "",
            updatedAt: "2026-12-30T11:10:00.000Z",
          },
          {
            id: NMR_SESSION_UUID,
            hostId: "antigravity",
            title: "Resume DSH NMR Project Development",
            workspaceDir: "",
            updatedAt: "2026-12-30T11:05:00.000Z",
          },
        ],
      },
    ],
  };
  let mockSendFail = false;
  const capturedSends = [];

  const disposeMockSessions = daemon.webServer.register({
    kind: "exact",
    path: "/api/exoskeleton/sessions",
    auth: "anonymous",
    handler: async (_req, res) => {
      res.statusCode = 200;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(mockSessionsPayload));
    },
  });
  const disposeMockSend = daemon.webServer.register({
    kind: "exact",
    path: "/api/exoskeleton/sessions/send",
    auth: "anonymous",
    handler: async (req, res) => {
      const payload = req.body || {};
      capturedSends.push(payload);
      res.setHeader("content-type", "application/json");
      if (mockSendFail) {
        res.statusCode = 503;
        res.end(JSON.stringify({ ok: false, reason: "receiver_offline", error: "目标宿主离线" }));
        return;
      }
      res.statusCode = 200;
      res.end(JSON.stringify({
        ok: true,
        deliveryId: `deliv-mock-${capturedSends.length}`,
        deliveryStatus: "sent_live",
        wake: { state: "accepted" },
      }));
    },
  });
  cleanupLater(t, () => {
    disposeMockSend();
    disposeMockSessions();
  });

  // 3a. Empty-workspaceDir title-token fallback (`nmr-engine` -> `Resume DSH NMR Project Development`)
  const startNoOwner = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "start",
    workflowId: "nmr-curation-branch",
    workspaceDir: nmrWs,
    goal: "测试空工作区标题关键词兜底唤醒",
  });
  assert.equal(startNoOwner.status, 200);
  const nmrRunId = startNoOwner.data.run.runId;
  assert.equal(startNoOwner.data.run.ownerSession, undefined);

  // Round 1 -> human feedback rollback
  writeFileSync(join(nmrWs, "keep.json"), '{"peaks":[1.2, 9.9]}\n', "utf8");
  await daemon.workflowLoop.invoke("run_round", {
    runId: nmrRunId,
    skipBorrow: true,
    summary: "第 1 轮把主峰压低了",
    requestHumanGate: true,
  });

  const fbRollback = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "submit_human_feedback",
    runId: nmrRunId,
    decision: "rollback",
    rollbackToRound: 0,
    feedback: "把真实糖环峰压歪了，退回第 0 轮重来",
  });
  assert.equal(fbRollback.status, 200);
  assert.equal(fbRollback.data.ok, true);
  assert.equal(fbRollback.data.status, "rolled_back");
  assert.equal(fbRollback.data.wakeup.attempted, true);
  assert.equal(fbRollback.data.wakeup.ok, true);
  assert.equal(fbRollback.data.wakeup.hostId, "antigravity");
  assert.equal(fbRollback.data.wakeup.sessionId, NMR_SESSION_UUID);
  assert.equal(fbRollback.data.wakeup.title, "Resume DSH NMR Project Development");
  assert.equal(fbRollback.data.wakeup.matchedBy, "title_token");

  assert.equal(capturedSends.length, 1);
  assert.equal(capturedSends[0].targetHostId, "antigravity");
  assert.equal(capturedSends[0].targetSessionId, NMR_SESSION_UUID);
  assert.equal(capturedSends[0].mode, "existing");
  assert.equal(capturedSends[0].wake, "existing");
  assert.equal(capturedSends[0].fromHost, "exoskeleton-workflow");
  assert.match(capturedSends[0].message, /回退至第 0 轮（rollback）/);
  assert.match(capturedSends[0].message, /把真实糖环峰压歪了/);

  // 3b. Round 2 -> approve_finish triggers approve_finish wakeup copy
  writeFileSync(join(nmrWs, "keep.json"), '{"peaks":[1.2, 3.35]}\n', "utf8");
  await daemon.workflowLoop.invoke("run_round", {
    runId: nmrRunId,
    skipBorrow: true,
    summary: "第 2 轮干净去除鬼影且积分准确",
    requestHumanGate: true,
  });
  const fbApprove = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "submit_human_feedback",
    runId: nmrRunId,
    decision: "approve_finish",
    feedback: "谱图干净，放行归档",
  });
  assert.equal(fbApprove.status, 200);
  assert.equal(fbApprove.data.wakeup.ok, true);
  assert.equal(capturedSends.length, 2);
  assert.match(capturedSends[1].message, /审核通过放行（approve_finish）/);
  assert.match(capturedSends[1].message, /机主已拍板放行，请完成收口与正面经验归档/);

  // 3c. Direct `rollback` action also triggers wakeup; `skipWakeup: true` suppresses wakeup
  const startDirectRb = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "start",
    workflowId: "nmr-curation-branch",
    workspaceDir: nmrWs,
    goal: "测试直接 rollback 唤醒",
  });
  const directRbRunId = startDirectRb.data.run.runId;
  writeFileSync(join(nmrWs, "keep.json"), '{"peaks":[0]}\n', "utf8");
  const rbAction = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "rollback",
    runId: directRbRunId,
    toRound: 0,
    reason: "手动一键回退基线",
  });
  assert.equal(rbAction.status, 200);
  assert.equal(rbAction.data.wakeup.ok, true);
  assert.equal(capturedSends.length, 3);
  assert.match(capturedSends[2].message, /回退至第 0 轮（rollback）/);
  assert.match(capturedSends[2].message, /手动一键回退基线/);

  const rbSkip = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "rollback",
    runId: directRbRunId,
    toRound: 0,
    reason: "静默回退",
    skipWakeup: true,
  });
  assert.equal(rbSkip.status, 200);
  assert.equal(rbSkip.data.wakeup, undefined);
  assert.equal(capturedSends.length, 3);

  // 3d. Send failure still returns HTTP 200 with wakeup.ok === false (never fails feedback save)
  mockSendFail = true;
  const rbSendFail = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "rollback",
    runId: directRbRunId,
    toRound: 0,
    reason: "测试离线降级",
  });
  assert.equal(rbSendFail.status, 200);
  assert.equal(rbSendFail.data.ok, true);
  assert.equal(rbSendFail.data.wakeup.attempted, true);
  assert.equal(rbSendFail.data.wakeup.ok, false);
  assert.equal(rbSendFail.data.wakeup.reason, "send_failed");
  assert.equal(rbSendFail.data.wakeup.detailReason, "receiver_offline");
  mockSendFail = false;

  // 3d-2. Exact workspaceDir match (preferring non-archived most recent) & explicit notifySessionId override
  const WS_ARCHIVED_UUID = "44444444-1111-4222-8333-000000000001";
  const WS_ACTIVE_UUID = "44444444-1111-4222-8333-000000000002";
  const EXPLICIT_UUID = "55555555-1111-4222-8333-000000000009";
  mockSessionsPayload = {
    ok: true,
    hosts: [
      {
        hostId: "codex",
        sessions: [
          {
            id: WS_ARCHIVED_UUID,
            hostId: "codex",
            title: "Archived Orphan Session",
            workspaceDir: orphanWs,
            archived: true,
            updatedAt: "2026-12-30T11:50:00.000Z",
          },
          {
            id: WS_ACTIVE_UUID,
            hostId: "codex",
            title: "Active Orphan Session",
            workspaceDir: orphanWs,
            archived: false,
            updatedAt: "2026-12-30T11:40:00.000Z",
          },
        ],
      },
    ],
  };
  const startWsMatch = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "start",
    workflowId: "generic-curation-loop",
    workspaceDir: orphanWs,
    goal: "测试精确工作区匹配与显式会话覆盖",
  });
  const wsMatchRunId = startWsMatch.data.run.runId;
  const rbWsMatch = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "rollback",
    runId: wsMatchRunId,
    toRound: 0,
    reason: "精确工作区匹配回退",
  });
  assert.equal(rbWsMatch.status, 200);
  assert.equal(rbWsMatch.data.wakeup.ok, true);
  assert.equal(rbWsMatch.data.wakeup.hostId, "codex");
  assert.equal(rbWsMatch.data.wakeup.sessionId, WS_ACTIVE_UUID);
  assert.equal(rbWsMatch.data.wakeup.matchedBy, "workspace_exact");

  const rbExplicit = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "rollback",
    runId: wsMatchRunId,
    toRound: 0,
    reason: "显式指定通知会话",
    notifyHostId: "antigravity",
    notifySessionId: EXPLICIT_UUID,
  });
  assert.equal(rbExplicit.status, 200);
  assert.equal(rbExplicit.data.wakeup.ok, true);
  assert.equal(rbExplicit.data.wakeup.hostId, "antigravity");
  assert.equal(rbExplicit.data.wakeup.sessionId, EXPLICIT_UUID);
  assert.equal(rbExplicit.data.wakeup.matchedBy, "explicit");

  // 3d-3. Spoofed `__callerSessionId` inside organ/call args without real top-level sessionId is stripped
  const spoofStart = await postJson(`${daemon.origin}/api/exoskeleton/organ/call`, {
    organId: "workflow-loop",
    action: "start",
    workspaceDir: orphanWs,
    args: {
      workflowId: "generic-curation-loop",
      __callerHostId: "antigravity",
      __callerSessionId: EXPLICIT_UUID,
    },
  });
  assert.equal(spoofStart.status, 200);
  assert.equal(spoofStart.data.data.run.ownerSession, undefined);

  // Restore empty-matching session list for orphan no_target_session check
  mockSessionsPayload = {
    ok: true,
    hosts: [
      {
        hostId: "antigravity",
        sessions: [
          {
            id: OTHER_SESSION_UUID,
            hostId: "antigravity",
            title: "ChemSmith Canvas UI Polish",
            workspaceDir: "",
            updatedAt: "2026-12-30T11:10:00.000Z",
          },
        ],
      },
    ],
  };

  // 3e. Unmatched workspace & title gracefully reports `no_target_session` and persists run.lastWakeup
  const startOrphan = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "start",
    workflowId: "generic-curation-loop",
    workspaceDir: orphanWs,
    goal: "测试无匹配会话兜底",
  });
  const orphanRunId = startOrphan.data.run.runId;
  const rbOrphan = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "rollback",
    runId: orphanRunId,
    toRound: 0,
    reason: "无会话回退",
  });
  assert.equal(rbOrphan.status, 200);
  assert.equal(rbOrphan.data.ok, true);
  assert.equal(rbOrphan.data.wakeup.attempted, true);
  assert.equal(rbOrphan.data.wakeup.ok, false);
  assert.equal(rbOrphan.data.wakeup.reason, "no_target_session");
  const storedOrphan = JSON.parse(readFileSync(join(exoHome, "tape", "workflows", `${orphanRunId}.json`), "utf8"));
  assert.equal(storedOrphan.lastWakeup.reason, "no_target_session");
});

test("workflow-loop auto_supersede_gate is idempotent, persists running state, resolves gate, blocks conclude bypass, and allows next round", async (t) => {
  const root = makeTempDir("exo-wf-auto-supersede-unit-");
  const exoHome = join(root, "exo");
  const wsDir = join(root, "ws");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(wsDir, { recursive: true });
  writeFileSync(join(wsDir, "out.txt"), "v0\n", "utf8");

  cleanupLater(t, async () => {
    await flushGitQueue(join(exoHome, "cortex")).catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  const emitted = [];
  const resolvedGates = [];
  const organ = createWorkflowLoopOrgan({
    exoHome,
    getWorkspaceDir: () => wsDir,
    emitEvent: (ev, payload) => emitted.push({ ev, payload }),
    openHumanGate: async ({ runId }) => ({ questionId: `Q-GATE-${runId.slice(-4)}` }),
    resolveHumanGate: async (args) => {
      resolvedGates.push(args);
      return { ok: true, resolved: true };
    },
  });

  // Missing run is idempotently skipped (never throws)
  const miss = await organ.invoke("auto_supersede_gate", { runId: "wf-does-not-exist" });
  assert.equal(miss.ok, true);
  assert.equal(miss.skipped, true);
  assert.equal(miss.status, "missing");

  await organ.invoke("define", {
    id: "supersede-unit-wf",
    title: "自动解除等待单测",
    targetFiles: ["out.txt"],
    steps: [
      { id: "work", kind: "analyze", title: "处理" },
      { id: "gate", kind: "human_gate", title: "确认" },
    ],
  });

  const started = await organ.invoke("start", {
    workflowId: "supersede-unit-wf",
    __callerHostId: "antigravity",
    __callerSessionId: "sess-unit-1",
  });
  const runId = started.run.runId;

  // Running (non-waiting) run is idempotently skipped
  const skipRunning = await organ.invoke("auto_supersede_gate", { runId });
  assert.equal(skipRunning.ok, true);
  assert.equal(skipRunning.skipped, true);
  assert.equal(skipRunning.status, "running");

  // Round 1 -> waiting_human
  writeFileSync(join(wsDir, "out.txt"), "v1\n", "utf8");
  const r1 = await organ.invoke("run_round", {
    runId,
    skipBorrow: true,
    summary: "第 1 轮待确认",
    requestHumanGate: true,
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.status, "waiting_human");
  const qid = r1.pendingGate.questionId;
  assert.ok(qid);

  const replyAtIso = "2026-12-30T12:34:56.000Z";
  const sup = await organ.invoke("auto_supersede_gate", {
    runId,
    reason: "user_replied_in_session",
    note: "机主已在原会话直接回复",
    userReplyAt: replyAtIso,
    hostId: "antigravity",
    sessionId: "sess-unit-1",
  });
  assert.equal(sup.ok, true);
  assert.equal(sup.superseded, true);
  assert.equal(sup.previousStatus, "waiting_human");
  assert.equal(sup.status, "running");
  assert.equal(sup.questionId, qid);
  assert.equal(sup.run.pendingGate, null);
  assert.equal(sup.run.lastGateSupersededAt, replyAtIso);
  assert.equal(sup.run.lastGateSupersededNote, "已在原会话继续对话，自动解除等待");
  assert.equal(sup.run.rounds.at(-1).humanFeedback.decision, "superseded_by_session");
  assert.equal(sup.run.rounds.at(-1).humanFeedback.autoSuperseded, true);
  assert.equal(resolvedGates.length, 1);
  assert.equal(resolvedGates[0].questionId, qid);
  assert.ok(emitted.some((e) => e.ev === "workflow.gate_superseded" && e.payload.runId === runId && e.payload.questionId === qid));

  // Second call is idempotent
  const supAgain = await organ.invoke("auto_supersede_gate", { runId });
  assert.equal(supAgain.ok, true);
  assert.equal(supAgain.skipped, true);
  assert.equal(supAgain.status, "running");

  // Reloading from disk via a fresh organ preserves running state & cleared gate
  const reloadedOrgan = createWorkflowLoopOrgan({ exoHome, getWorkspaceDir: () => wsDir });
  const reloadedStatus = await reloadedOrgan.invoke("status", { runId });
  assert.equal(reloadedStatus.ok, true);
  assert.equal(reloadedStatus.run.status, "running");
  assert.equal(reloadedStatus.run.pendingGate, null);
  assert.equal(reloadedStatus.run.lastGateSupersededNote, "已在原会话继续对话，自动解除等待");

  // Auto-superseded gate must NEVER bypass `conclude` human approval guard
  const badConclude = await reloadedOrgan.invoke("conclude", { runId });
  assert.equal(badConclude.ok, false);
  assert.equal(badConclude.blocked, true);
  assert.equal(badConclude.reason, "approval_required");

  // Next round runs normally and clears the stale superseded banner
  writeFileSync(join(wsDir, "out.txt"), "v2\n", "utf8");
  const r2 = await reloadedOrgan.invoke("run_round", { runId, skipBorrow: true, summary: "第 2 轮继续" });
  assert.equal(r2.ok, true);
  assert.equal(r2.round, 2);
  const afterR2 = await reloadedOrgan.invoke("status", { runId });
  assert.equal(afterR2.run.lastGateSupersededNote, undefined);
});

test("server.mjs real-time workflow auto-supersede: sessions/send clears bound waiting_human immediately & GET /workflows reconciles pre-existing NMR Round 2 without touching unrelated runs", async (t) => {
  const root = makeTempDir("exo-wf-auto-supersede-e2e-");
  let daemon = null;
  let sseReq = null;
  const sseEvents = [];

  cleanupLater(t, async () => {
    try { sseReq?.destroy(); } catch { /* ignore */ }
    try { if (daemon) await daemon.close(); } catch { /* ignore */ }
    await flushGitQueue(join(root, "exo-home", "cortex")).catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  const exoHome = join(root, "exo-home");
  const nmrWs = join(root, "projects", "nmr-engine");
  const chemWs = join(root, "projects", "chemsmith");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(nmrWs, { recursive: true });
  mkdirSync(chemWs, { recursive: true });
  writeFileSync(join(nmrWs, "keep.json"), '{"peaks":[1.2, 3.35]}\n', "utf8");
  writeFileSync(join(chemWs, "canvas.json"), '{"ok":true}\n', "utf8");

  const gateOpenedMs = Date.now() - 60_000;
  const userReplyAfterGateMs = Date.now() - 20_000;
  const liveSessions = [
    {
      hostId: "antigravity",
      sessionId: "nmr-native-sess-1",
      title: "Resume DSH NMR Project Development",
      workspaceDir: "",
      updatedAtMs: userReplyAfterGateMs,
      runState: "RUN_STATE_IDLE",
    },
    {
      hostId: "antigravity",
      sessionId: "chem-still-waiting-sess",
      title: "ChemSmith Canvas Polish",
      workspaceDir: chemWs,
      updatedAtMs: gateOpenedMs + 500, // within 1500ms -> still genuinely waiting!
      runState: "RUN_STATE_IDLE",
    },
  ];

  const historyBySession = {
    "nmr-native-sess-1": [
      { id: "u1", role: "user", text: "请处理这组核磁谱图", at: new Date(gateOpenedMs - 10_000).toISOString() },
      { id: "a1", role: "assistant", text: "已发起第 2 轮确认，请核对。", at: new Date(gateOpenedMs).toISOString() },
      { id: "u2", role: "user", text: "3.35 已经干净了，直接打包导出 Bruker 目录吧", at: new Date(userReplyAfterGateMs).toISOString() },
      { id: "a2", role: "assistant", text: "好的，这就打包导出。", at: new Date(userReplyAfterGateMs + 3000).toISOString() },
    ],
    "chem-still-waiting-sess": [
      { id: "cu1", role: "user", text: "帮我优化分子式布局", at: new Date(gateOpenedMs - 5_000).toISOString() },
      { id: "ca1", role: "assistant", text: "已生成新版反应式，等你确认。", at: new Date(gateOpenedMs + 400).toISOString() },
    ],
  };

  daemon = await startExoskeletonDaemon({
    homeDir: exoHome,
    workspaceDir: nmrWs,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
    decisionLiveStateOpts: { replySafetyMarginMs: 0, workflowReconcileIntervalMs: 0 },
    liveDecisionListSessions: async () => liveSessions.slice(),
    liveDecisionReadHistory: async ({ sessionId }) => (
      historyBySession[sessionId]
        ? { ok: true, messages: historyBySession[sessionId].slice() }
        : { ok: false, messages: [] }
    ),
  });
  await daemon.pool.primary?.startPromise;

  // Connect to SSE stream
  const http = await import("node:http");
  await new Promise((resolveConnect) => {
    let buf = "";
    let curEv = "";
    let curData = [];
    sseReq = http.default.get(`${daemon.origin}/api/workbench-v2/events`, (res) => {
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        buf += chunk;
        let idx = buf.indexOf("\n");
        while (idx >= 0) {
          const line = buf.slice(0, idx).replace(/\r$/, "");
          buf = buf.slice(idx + 1);
          if (line === "") {
            if (curEv || curData.length) {
              const raw = curData.join("\n").trim();
              let parsed = raw;
              try { parsed = JSON.parse(raw); } catch { /* ignore */ }
              sseEvents.push({ event: curEv || "message", payload: parsed });
            }
            curEv = "";
            curData = [];
          } else if (line.startsWith("event:")) curEv = line.slice(6).trim();
          else if (line.startsWith("data:")) curData.push(line.slice(5).trim());
          idx = buf.indexOf("\n");
        }
      });
      resolveConnect();
    });
  });

  // Define workflows
  await daemon.workflowLoop.invoke("define", {
    definition: {
      id: "nmr-curation-loop",
      title: "AI 主导核磁原生 MestReNova 精修与结构核对闭环",
      domain: "nmr",
      maxRounds: 5,
      targetFiles: ["keep.json"],
      steps: [{ id: "curate", kind: "analyze", title: "精修" }, { id: "gate", kind: "human_gate", title: "人工确认" }],
    },
  });
  await daemon.workflowLoop.invoke("define", {
    definition: {
      id: "chem-layout-loop",
      title: "ChemSmith 反应式精修",
      domain: "chemistry",
      maxRounds: 5,
      targetFiles: ["canvas.json"],
      steps: [{ id: "layout", kind: "analyze", title: "排版" }, { id: "gate", kind: "human_gate", title: "人工确认" }],
    },
  });

  // Run 1: Pre-existing NMR Round 2 (no ownerSession, older openedAt) — already replied in native Antigravity session
  const nmrStart = await daemon.workflowLoop.invoke("start", { workflowId: "nmr-curation-loop", workspaceDir: nmrWs });
  const nmrRunId = nmrStart.run.runId;
  writeFileSync(join(nmrWs, "keep.json"), '{"peaks":[1.2, 3.35, 5.1]}\n', "utf8");
  await daemon.workflowLoop.invoke("run_round", { runId: nmrRunId, skipBorrow: true, summary: "第 1 轮" });
  writeFileSync(join(nmrWs, "keep.json"), '{"peaks":[1.2, 5.1]}\n', "utf8");
  await daemon.workflowLoop.invoke("run_round", { runId: nmrRunId, skipBorrow: true, summary: "第 2 轮去鬼影", requestHumanGate: true });
  // Backdate pendingGate.openedAt on disk to simulate pre-existing Round 2 gate opened before user replied
  const nmrRunPath = join(exoHome, "tape", "workflows", `${nmrRunId}.json`);
  const nmrDisk = JSON.parse(readFileSync(nmrRunPath, "utf8"));
  nmrDisk.pendingGate.openedAt = new Date(gateOpenedMs).toISOString();
  nmrDisk.updatedAt = new Date(gateOpenedMs).toISOString();
  writeFileSync(nmrRunPath, JSON.stringify(nmrDisk, null, 2), "utf8");

  // Run 2: Bound session run that will be superseded via direct POST /sessions/send
  const boundStart = await daemon.workflowLoop.invoke("start", {
    workflowId: "chem-layout-loop",
    workspaceDir: chemWs,
    __callerHostId: "antigravity",
    __callerSessionId: "chem-direct-send-sess",
  });
  const boundRunId = boundStart.run.runId;
  writeFileSync(join(chemWs, "canvas.json"), '{"ok":true,"v":2}\n', "utf8");
  await daemon.workflowLoop.invoke("run_round", {
    runId: boundRunId,
    skipBorrow: true,
    summary: "第 1 轮布局完成",
    requestHumanGate: true,
  });

  // Run 3: Sibling session in same chemWs that is STILL genuinely waiting -> must NEVER be falsely superseded!
  const stayStart = await daemon.workflowLoop.invoke("start", {
    workflowId: "chem-layout-loop",
    workspaceDir: chemWs,
    __callerHostId: "antigravity",
    __callerSessionId: "chem-still-waiting-sess",
  });
  const stayRunId = stayStart.run.runId;
  writeFileSync(join(chemWs, "canvas.json"), '{"ok":true,"v":3}\n', "utf8");
  await daemon.workflowLoop.invoke("run_round", {
    runId: stayRunId,
    skipBorrow: true,
    summary: "另一会话仍在等待确认",
    requestHumanGate: true,
  });
  const stayRunPath = join(exoHome, "tape", "workflows", `${stayRunId}.json`);
  const stayDisk = JSON.parse(readFileSync(stayRunPath, "utf8"));
  stayDisk.pendingGate.openedAt = new Date(gateOpenedMs).toISOString();
  stayDisk.updatedAt = new Date(gateOpenedMs).toISOString();
  writeFileSync(stayRunPath, JSON.stringify(stayDisk, null, 2), "utf8");

  // 1) User directly replies to Run 2's bound session via POST /api/workbench-v2/sessions/send
  const sendRes = await postJson(`${daemon.apiBase}/sessions/send`, {
    hostId: "antigravity",
    sessionId: "chem-direct-send-sess",
    workspaceDir: chemWs,
    message: "直接把箭头拉长一点就行，不用等我点按钮",
  });
  assert.equal(sendRes.status, 200);
  assert.equal(sendRes.data.ok, true);

  // Verify Run 2 was immediately superseded on disk while sibling Run 3 stays waiting_human
  const boundDiskAfterSend = JSON.parse(readFileSync(join(exoHome, "tape", "workflows", `${boundRunId}.json`), "utf8"));
  assert.equal(boundDiskAfterSend.status, "running");
  assert.equal(boundDiskAfterSend.pendingGate, null);
  assert.equal(boundDiskAfterSend.lastGateSupersededNote, "已在原会话继续对话，自动解除等待");

  // 2) GET /api/exoskeleton/workflows reconciles pre-existing NMR Round 2 (Run 1) via native history
  const wfListRes = await fetch(`${daemon.origin}/api/exoskeleton/workflows`);
  assert.equal(wfListRes.status, 200);
  const wfList = await wfListRes.json();
  assert.equal(wfList.ok, true);
  assert.equal(wfList.waitingHumanCount, 1, "only the genuinely waiting sibling run should remain waiting_human");

  const nmrView = wfList.runs.find((r) => r.runId === nmrRunId);
  const boundView = wfList.runs.find((r) => r.runId === boundRunId);
  const stayView = wfList.runs.find((r) => r.runId === stayRunId);
  assert.equal(nmrView.status, "running", "pre-existing NMR Round 2 must auto-supersede on native reply");
  assert.equal(nmrView.pendingGate, null);
  assert.equal(boundView.status, "running");
  assert.equal(stayView.status, "waiting_human", "genuinely waiting sibling session must NOT be falsely superseded");

  // 3) Overview reflects cleared NMR question & zero resurrection
  const ovRes = await (await fetch(`${daemon.origin}/api/exoskeleton/workspaces/overview`)).json();
  assert.equal(ovRes.ok, true);
  const nmrPending = (ovRes.needHumanByProject || []).find((p) => String(p.workspaceDir || "").toLowerCase() === nmrWs.toLowerCase());
  assert.equal(nmrPending, undefined, "NMR workspace should have 0 pending human items after auto-supersede");

  // 4) SSE emitted workflow.gate_superseded & decision.superseded events
  for (let i = 0; i < 40 && sseEvents.filter((e) => e.event === "workflow.gate_superseded").length < 2; i += 1) {
    await new Promise((r) => setTimeout(r, 25));
  }
  const gateSupEvents = sseEvents.filter((e) => e.event === "workflow.gate_superseded");
  assert.ok(gateSupEvents.some((e) => e.payload.runId === boundRunId));
  assert.ok(gateSupEvents.some((e) => e.payload.runId === nmrRunId));
  assert.ok(sseEvents.some((e) => e.event === "decision.superseded"));
});
