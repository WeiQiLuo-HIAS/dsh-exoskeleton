/**
 * Desktop Generic Workflow Panel API Regression Suite
 * (`daemon/desktop-workflow-panel.test.mjs`).
 *
 * Covers:
 *  1. `GET /api/workbench-v2/workflows` read-only listing of workflow definitions & runs,
 *     enriched fields (`inCurrentWorkspace`, `workspaceName`, `previewVersionId`,
 *     `previewLabel`, `bestRound`), and priority sorting (`waiting_human` > `running` >
 *     `inCurrentWorkspace` > `updatedAt` desc).
 *  2. `POST /api/workbench-v2/workflows/action` allowlisted actions (`start`,
 *     `submit_human_feedback`, `rollback`, `conclude`, `stop_all`, `status`),
 *     both nested `args` and flat top-level payload compatibility, workspaceDir fallback,
 *     byte-exact rollback, and positive-only long-term memory archival.
 *  3. Strict action allowlist (400), HTTP method enforcement (405), and loopback Origin /
 *     proxy-header rejection (403).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { startExoskeletonDaemon } from "./server.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function cleanupLater(t, fn) {
  if (typeof t?.after === "function") t.after(fn);
  else if (typeof t?.onTestFinished === "function") t.onTestFinished(fn);
}

function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { method: "GET", headers });
  const data = await res.json();
  return { status: res.status, data };
}

async function postJson(url, body, headers = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { status: res.status, data };
}

function openSseCollector(url, wantedEvent) {
  return new Promise((resolveReady, rejectReady) => {
    const events = [];
    let buffer = "";
    const req = http.get(url, { headers: { accept: "text/event-stream" } }, (res) => {
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        buffer += chunk;
        let splitIdx;
        while ((splitIdx = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, splitIdx);
          buffer = buffer.slice(splitIdx + 2);
          let evName = "";
          const dataLines = [];
          for (const line of frame.split(/\r?\n/)) {
            if (line.startsWith("event:")) evName = line.slice(6).trim();
            else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
          }
          if (evName === wantedEvent && dataLines.length > 0) {
            try { events.push(JSON.parse(dataLines.join("\n"))); } catch { /* ignore */ }
          }
        }
      });
      resolveReady({
        events,
        close: () => {
          try { res.destroy(); } catch { /* ignore */ }
          try { req.destroy(); } catch { /* ignore */ }
        },
      });
    });
    req.on("error", (err) => rejectReady(err));
  });
}

test("GET /workflows lists definitions & empty runs, then enriches waiting_human runs with preview matching, bestRound & priority sorting", async (t) => {
  const root = makeTempDir("exo-wf-panel-list-");
  let daemon = null;
  cleanupLater(t, async () => {
    try { if (daemon) await daemon.close(); } catch { /* ignore */ }
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  const exoHome = join(root, "exo-home");
  const primaryWs = join(root, "projects", "alpha-lab");
  const otherWs = join(root, "projects", "beta-lab");
  const badPreviewWs = join(root, "projects", "gamma-corrupt");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(join(primaryWs, ".workbench", "preview"), { recursive: true });
  mkdirSync(join(otherWs, ".workbench", "preview"), { recursive: true });
  mkdirSync(join(badPreviewWs, ".workbench", "preview"), { recursive: true });

  writeFileSync(join(primaryWs, "config.json"), '{"gain":0}\n', "utf8");
  writeFileSync(join(otherWs, "config.json"), '{"gain":10}\n', "utf8");
  writeFileSync(join(badPreviewWs, "config.json"), '{"gain":20}\n', "utf8");
  // Intentionally corrupt versions.json to ensure safe read-only JSON parsing never breaks GET /workflows
  writeFileSync(join(badPreviewWs, ".workbench", "preview", "versions.json"), "{not-valid-json", "utf8");

  // Real preview manifests in both workspaces
  writeFileSync(
    join(primaryWs, ".workbench", "preview", "versions.json"),
    JSON.stringify({
      currentVersionId: "alpha-v2-latest",
      versions: [
        {
          versionId: "alpha-v1-gate",
          label: "第一轮对比图集",
          kind: "images",
          filePath: ".workbench/preview/v1.png",
          registeredAt: "2026-12-29T10:00:00.000Z",
        },
        {
          versionId: "alpha-v2-latest",
          label: "第二轮最新图集",
          kind: "images",
          filePath: ".workbench/preview/v2.png",
          registeredAt: "2026-12-30T05:00:00.000Z",
        },
      ],
    }, null, 2),
    "utf8",
  );
  writeFileSync(
    join(otherWs, ".workbench", "preview", "versions.json"),
    JSON.stringify({
      currentVersionId: "beta-v2",
      versions: [
        {
          versionId: "beta-v1",
          label: "Beta 初版",
          kind: "web",
          filePath: ".workbench/preview/v1.html",
          registeredAt: "2026-12-29T08:00:00.000Z",
        },
        {
          versionId: "beta-v2",
          label: "Beta 最新视图",
          kind: "web",
          filePath: ".workbench/preview/v2.html",
          registeredAt: "2026-12-30T06:00:00.000Z",
        },
      ],
    }, null, 2),
    "utf8",
  );

  daemon = await startExoskeletonDaemon({
    homeDir: exoHome,
    workspaceDir: primaryWs,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
  });

  // 1) Define a generic workflow and verify GET /workflows returns definition list & empty run list
  const defRes = await daemon.workflowLoop.invoke("define", {
    definition: {
      id: "generic-tune-loop",
      title: "通用参数迭代循环",
      description: "零领域硬编码的参数调优与人工验收示例",
      domain: "lab",
      maxRounds: 6,
      targetFiles: ["config.json"],
      stopRule: { metricKey: "error", direction: "min" },
      steps: [
        { id: "analyze", kind: "analyze", title: "评估偏差并更新参数" },
        { id: "gate", kind: "human_gate", title: "阶段人工拍板" },
      ],
    },
  });
  assert.equal(defRes.ok, true);

  const emptyList = await getJson(`${daemon.apiBase}/workflows`);
  assert.equal(emptyList.status, 200);
  assert.equal(emptyList.data.ok, true);
  assert.equal(emptyList.data.definitionCount, 1);
  assert.equal(emptyList.data.runCount, 0);
  assert.equal(emptyList.data.activeRunCount, 0);
  assert.equal(emptyList.data.waitingHumanCount, 0);
  assert.equal(emptyList.data.definitions.length, 1);
  assert.equal(emptyList.data.definitions[0].id, "generic-tune-loop");
  assert.deepEqual(emptyList.data.runs, []);

  // 2) Start runs across both workspaces via POST /workflows/action (flat & nested forms)
  // Run A in otherWs (running, no matching artifactVersion -> falls back to latest preview version)
  const startOther = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "start",
    args: { workflowId: "generic-tune-loop", workspaceDir: otherWs, goal: "跨项目运行对照" },
  });
  assert.equal(startOther.status, 200);
  assert.equal(startOther.data.ok, true);
  const otherRunId = startOther.data.run.runId;

  // Run B in primaryWs (top-level flat fields, omitting workspaceDir to verify active workspace fallback)
  const startPrimary = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "start",
    workflowId: "generic-tune-loop",
    goal: "主项目第 1 轮迭代与拍板",
  });
  assert.equal(startPrimary.status, 200);
  assert.equal(startPrimary.data.ok, true);
  const primaryRunId = startPrimary.data.run.runId;
  assert.equal(startPrimary.data.run.workspaceDir.toLowerCase(), primaryWs.toLowerCase());

  // Advance primaryRun Round 1 and open human gate with explicit artifactVersion matching non-latest preview
  writeFileSync(join(primaryWs, "config.json"), '{"gain":3.5}\n', "utf8");
  const r1 = await daemon.workflowLoop.invoke("run_round", {
    runId: primaryRunId,
    skipBorrow: true,
    summary: "第 1 轮将误差压低至 1.2",
    metrics: { error: 1.2 },
  });
  assert.equal(r1.ok, true);

  const gateRes = await daemon.workflowLoop.invoke("request_human_gate", {
    runId: primaryRunId,
    summary: "请核对第一轮对比图集并决定下一步",
    artifactVersion: "alpha-v1-gate",
  });
  assert.equal(gateRes.ok, true);
  assert.equal(gateRes.status, "waiting_human");

  // Also add a third running run in primaryWs and a fourth run in badPreviewWs to verify sorting & corrupt preview resilience
  const startPrimary2 = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "start",
    workflowId: "generic-tune-loop",
    goal: "主项目运行中对照",
  });
  assert.equal(startPrimary2.status, 200);
  const primaryRunningId = startPrimary2.data.run.runId;

  const startBadPreview = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "start",
    args: { workflowId: "generic-tune-loop", workspaceDir: badPreviewWs, goal: "损坏 preview 清单兜底" },
  });
  assert.equal(startBadPreview.status, 200);
  const badPreviewRunId = startBadPreview.data.run.runId;

  // 3) Verify GET /workflows enriches fields cleanly without mutating stored run files
  const listed = await getJson(`${daemon.apiBase}/workflows?workspaceDir=${encodeURIComponent(primaryWs)}`);
  assert.equal(listed.status, 200);
  assert.equal(listed.data.ok, true);
  assert.equal(listed.data.definitionCount, 1);
  assert.equal(listed.data.runCount, 4);
  assert.equal(listed.data.activeRunCount, 4);
  assert.equal(listed.data.waitingHumanCount, 1);

  // Ordering: waiting_human first -> running in current workspace -> running in other workspaces (updatedAt desc)
  assert.deepEqual(
    listed.data.runs.map((r) => r.runId),
    [primaryRunId, primaryRunningId, badPreviewRunId, otherRunId],
  );

  const waitingRun = listed.data.runs[0];
  assert.equal(waitingRun.status, "waiting_human");
  assert.equal(waitingRun.inCurrentWorkspace, true);
  assert.equal(waitingRun.workspaceName, basename(primaryWs));
  assert.equal(waitingRun.previewVersionId, "alpha-v1-gate");
  assert.equal(waitingRun.previewLabel, "第一轮对比图集");
  assert.equal(waitingRun.bestRound, 1);

  const runningCurrent = listed.data.runs[1];
  assert.equal(runningCurrent.inCurrentWorkspace, true);
  assert.equal(runningCurrent.previewVersionId, "alpha-v2-latest");
  assert.equal(runningCurrent.previewLabel, "第二轮最新图集");
  assert.equal(runningCurrent.bestRound, null);

  const runningBadPreview = listed.data.runs[2];
  assert.equal(runningBadPreview.inCurrentWorkspace, false);
  assert.equal(runningBadPreview.previewVersionId, "");
  assert.equal(runningBadPreview.previewLabel, "");

  const runningOther = listed.data.runs[3];
  assert.equal(runningOther.inCurrentWorkspace, false);
  assert.equal(runningOther.workspaceName, basename(otherWs));
  assert.equal(runningOther.previewVersionId, "beta-v2");
  assert.equal(runningOther.previewLabel, "Beta 最新视图");

  // Stored JSON file on disk must not contain display-only transient fields
  const storedRaw = JSON.parse(readFileSync(join(exoHome, "tape", "workflows", `${primaryRunId}.json`), "utf8"));
  assert.equal("inCurrentWorkspace" in storedRaw, false);
  assert.equal("previewVersionId" in storedRaw, false);
  assert.equal("workspaceName" in storedRaw, false);
});

test("POST /workflows/action drives full lifecycle: continue -> rollback (byte-exact) -> approve_finish -> conclude -> stop_all", async (t) => {
  const root = makeTempDir("exo-wf-panel-actions-");
  let daemon = null;
  let sse = null;
  cleanupLater(t, async () => {
    try { sse?.close?.(); } catch { /* ignore */ }
    try { if (daemon) await daemon.close(); } catch { /* ignore */ }
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  const exoHome = join(root, "exo-home");
  const wsDir = join(root, "workspace");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(wsDir, { recursive: true });

  const targetFile = join(wsDir, "result.txt");
  const V0_BASELINE = "version=0\r\nscore=50\r\n";
  const V1_CLEAN = "version=1\r\nscore=82\r\n";
  const V2_BROKEN = "version=2\r\nBAD_ROUND_NEVER_ARCHIVE\r\nscore=12\r\n";
  const V3_FINAL = "version=3\r\nscore=96\r\n";
  writeFileSync(targetFile, V0_BASELINE, "utf8");

  daemon = await startExoskeletonDaemon({
    homeDir: exoHome,
    workspaceDir: wsDir,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
  });
  await daemon.pool.primary?.startPromise;

  sse = await openSseCollector(`${daemon.apiBase}/events`, "workflow.updated");
  const workflowUpdatedEvents = sse.events;

  const defRes = await daemon.workflowLoop.invoke("define", {
    definition: {
      id: "doc-refine-loop",
      title: "文本迭代验收闭环",
      domain: "writing",
      maxRounds: 5,
      targetFiles: ["result.txt"],
      stopRule: { metricKey: "score", direction: "max" },
      steps: [
        { id: "revise", kind: "analyze", title: "修订文本" },
        { id: "review", kind: "human_gate", title: "人类审核" },
      ],
    },
  });
  assert.equal(defRes.ok, true);

  // Start run via POST /workflows/action
  const startRes = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "start",
    workflowId: "doc-refine-loop",
    goal: "将质量分提升到 95 以上",
  });
  assert.equal(startRes.status, 200);
  assert.equal(startRes.data.ok, true);
  const runId = startRes.data.run.runId;

  // Round 1 -> waiting_human
  writeFileSync(targetFile, V1_CLEAN, "utf8");
  const v1Hash = sha256File(targetFile);
  const r1 = await daemon.workflowLoop.invoke("run_round", {
    runId,
    skipBorrow: true,
    summary: "第 1 轮清理结构",
    metrics: { score: 82 },
    requestHumanGate: true,
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.status, "waiting_human");

  // Guard check: calling conclude while waiting_human must fail cleanly with HTTP 409 (not crash on string run.status)
  const blockedConclude = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "conclude",
    runId,
  });
  assert.equal(blockedConclude.status, 409);
  assert.equal(blockedConclude.data.ok, false);
  assert.equal(blockedConclude.data.blocked, true);

  // 1) submit_human_feedback -> continue
  const fbContinue = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "submit_human_feedback",
    args: { runId, decision: "continue", feedback: "方向正确，继续精修" },
  });
  assert.equal(fbContinue.status, 200);
  assert.equal(fbContinue.data.ok, true);
  assert.equal(fbContinue.data.status, "running");

  // Round 2 (bad round) -> waiting_human
  writeFileSync(targetFile, V2_BROKEN, "utf8");
  const r2 = await daemon.workflowLoop.invoke("run_round", {
    runId,
    skipBorrow: true,
    summary: "第 2 轮改坏",
    metrics: { score: 12 },
    requestHumanGate: true,
  });
  assert.equal(r2.ok, true);
  assert.equal(readFileSync(targetFile, "utf8"), V2_BROKEN);

  // 2) submit_human_feedback -> rollback to Round 1 (byte-exact file restore)
  const fbRollback = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "submit_human_feedback",
    runId,
    decision: "rollback",
    rollbackToRound: 1,
    feedback: "第 2 轮质量退步，退回第 1 轮",
  });
  assert.equal(fbRollback.status, 200);
  assert.equal(fbRollback.data.ok, true);
  assert.equal(fbRollback.data.status, "rolled_back");
  assert.equal(readFileSync(targetFile, "utf8"), V1_CLEAN);
  assert.equal(sha256File(targetFile), v1Hash);

  // Direct status action via POST /workflows/action (read-only: must NOT emit workflow.updated)
  const statusRes = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "status",
    runId,
  });
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.data.ok, true);
  assert.equal(statusRes.data.bestRound, 1);

  // Round 3 -> waiting_human -> approve_finish
  writeFileSync(targetFile, V3_FINAL, "utf8");
  const r3 = await daemon.workflowLoop.invoke("run_round", {
    runId,
    skipBorrow: true,
    summary: "第 3 轮定稿达到 96 分",
    metrics: { score: 96 },
    requestHumanGate: true,
  });
  assert.equal(r3.ok, true);

  // 3) submit_human_feedback -> approve_finish
  const fbApprove = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "submit_human_feedback",
    args: { runId, decision: "approve_finish", feedback: "定稿通过" },
  });
  assert.equal(fbApprove.status, 200);
  assert.equal(fbApprove.data.ok, true);
  assert.equal(fbApprove.data.status, "completed");

  // 4) conclude -> archives positive conclusion to long-term Cortex memory
  const concludeRes = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "conclude",
    args: {
      runId,
      title: "文本精修最终确认结论",
      conclusion: "第 3 轮收敛至 96 分，表达清晰自然，作为最终定稿。",
      bestParams: { targetScore: 96, round: 3 },
    },
  });
  assert.equal(concludeRes.status, 200);
  assert.equal(concludeRes.data.ok, true);
  assert.equal(concludeRes.data.memoryPath, "cortex/domains/writing.md");

  const memFile = join(exoHome, "cortex", "domains", "writing.md");
  assert.equal(existsSync(memFile), true);
  const memText = readFileSync(memFile, "utf8");
  assert.ok(memText.includes("文本精修最终确认结论"));
  assert.ok(memText.includes("第 3 轮收敛至 96 分"));
  assert.equal(memText.includes("BAD_ROUND_NEVER_ARCHIVE"), false);

  // 5) Direct rollback + stop_all on a second run
  const start2 = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "start",
    workflowId: "doc-refine-loop",
    goal: "测试独立回滚与急停",
  });
  assert.equal(start2.status, 200);
  const run2Id = start2.data.run.runId;
  writeFileSync(targetFile, "temp-dirty-change\r\n", "utf8");
  const rb0 = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "rollback",
    runId: run2Id,
    toRound: 0,
    reason: "恢复至启动基线",
  });
  assert.equal(rb0.status, 200);
  assert.equal(rb0.data.ok, true);
  assert.equal(readFileSync(targetFile, "utf8"), V3_FINAL);

  const stopAllRes = await postJson(`${daemon.apiBase}/workflows/action`, {
    action: "stop_all",
    reason: "验证一键急停",
  });
  assert.equal(stopAllRes.status, 200);
  assert.equal(stopAllRes.data.ok, true);
  assert.equal(stopAllRes.data.stoppedAll, true);
  assert.ok(stopAllRes.data.haltedRunIds.includes(run2Id));

  // Wait briefly for in-flight local SSE stream frames to flush
  const deadline = Date.now() + 1000;
  while (workflowUpdatedEvents.length < 8 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 15));
  }

  // Verify workflow.updated daemon events fired for mutating panel actions and omitted read-only status
  const emittedActions = workflowUpdatedEvents.map((e) => e.action);
  assert.equal(emittedActions.includes("status"), false);
  assert.deepEqual(emittedActions, [
    "start",
    "submit_human_feedback",
    "submit_human_feedback",
    "submit_human_feedback",
    "conclude",
    "start",
    "rollback",
    "stop_all",
  ]);
  assert.equal(workflowUpdatedEvents[0].runId, runId);
  assert.equal(workflowUpdatedEvents[0].workflowId, "doc-refine-loop");
  assert.equal(workflowUpdatedEvents[4].runId, runId);
});

test("Workflow panel endpoints reject non-allowlisted actions (400), wrong methods (405), and non-loopback Origin / proxy headers (403/426)", async (t) => {
  const root = makeTempDir("exo-wf-panel-guard-");
  let daemon = null;
  cleanupLater(t, async () => {
    try { if (daemon) await daemon.close(); } catch { /* ignore */ }
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  const exoHome = join(root, "exo-home");
  const wsDir = join(root, "workspace");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(wsDir, { recursive: true });

  daemon = await startExoskeletonDaemon({
    homeDir: exoHome,
    workspaceDir: wsDir,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
  });

  // 1) Non-allowlisted actions return 400
  for (const forbidden of ["define", "run_round", "request_human_gate", "help", "delete_all", ""]) {
    const res = await postJson(`${daemon.apiBase}/workflows/action`, {
      action: forbidden,
      args: {},
    });
    assert.equal(res.status, 400, `Expected 400 for action=${JSON.stringify(forbidden)}`);
    assert.equal(res.data.ok, false);
    assert.equal(res.data.reason, "action_not_allowed");
  }

  // 2) Wrong HTTP methods return 405
  const postToList = await postJson(`${daemon.apiBase}/workflows`, {});
  assert.equal(postToList.status, 405);
  const getToAction = await getJson(`${daemon.apiBase}/workflows/action`);
  assert.equal(getToAction.status, 405);

  // 3) Non-loopback Origin & proxy headers are rejected on both routes
  const badOriginList = await getJson(`${daemon.apiBase}/workflows`, {
    origin: "https://evil.example.com",
  });
  assert.equal(badOriginList.status, 403);
  assert.equal(badOriginList.data.ok, false);

  const badOriginAction = await postJson(
    `${daemon.apiBase}/workflows/action`,
    { action: "status" },
    { origin: "https://evil.example.com" },
  );
  assert.equal(badOriginAction.status, 403);
  assert.equal(badOriginAction.data.ok, false);

  const nullOriginAction = await postJson(
    `${daemon.apiBase}/workflows/action`,
    { action: "status" },
    { origin: "null" },
  );
  assert.equal(nullOriginAction.status, 403);

  const proxyHeaderList = await getJson(`${daemon.apiBase}/workflows`, {
    "x-forwarded-for": "203.0.113.10",
  });
  assert.ok(proxyHeaderList.status === 403 || proxyHeaderList.status === 426);
  assert.equal(proxyHeaderList.data.ok, false);
});

test("POST /workspace/open-file enforces workspace containment, symlink escape protection, executable blocklist, dryRun, and loopback Origin guard", async (t) => {
  const root = makeTempDir("exo-open-file-");
  let daemon = null;
  cleanupLater(t, async () => {
    try { if (daemon) await daemon.close(); } catch { /* ignore */ }
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  const exoHome = join(root, "exo-home");
  const wsDir = join(root, "projects", "demo-lab");
  const outsideDir = join(root, "outside-secret");
  const excludedWsDir = join(root, ".gemini", "config", "plugins", "exoskeleton-shell", "sidecars", "workbench-ui");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(join(wsDir, "jobs", "demo-3p35", "rounds", "r1"), { recursive: true });
  mkdirSync(join(wsDir, "scripts"), { recursive: true });
  mkdirSync(outsideDir, { recursive: true });
  mkdirSync(excludedWsDir, { recursive: true });

  const mnovaPath = join(wsDir, "jobs", "demo-3p35", "rounds", "r1", "review.mnova");
  const keepPath = join(wsDir, "jobs", "demo-3p35", "keep.json");
  const batPath = join(wsDir, "scripts", "evil.bat");
  const ps1Path = join(wsDir, "scripts", "run.ps1");
  const exePath = join(wsDir, "scripts", "app.exe");
  const secretOutsidePath = join(outsideDir, "secret.txt");
  const excludedDocPath = join(excludedWsDir, "readme.txt");

  writeFileSync(mnovaPath, "MNOVA-BINARY-PLACEHOLDER", "utf8");
  writeFileSync(keepPath, '{"keep":[]}\n', "utf8");
  writeFileSync(batPath, "@echo off\r\necho hi\r\n", "utf8");
  writeFileSync(ps1Path, "Write-Host 'hi'\r\n", "utf8");
  writeFileSync(exePath, "MZ", "utf8");
  writeFileSync(secretOutsidePath, "TOP-SECRET", "utf8");
  writeFileSync(excludedDocPath, "internal-plugin-file", "utf8");

  // Create directory junction (works without admin on Windows) and optional file symlink to test escape blocking
  const escapeDirLink = join(wsDir, "jobs", "escape-dir");
  symlinkSync(outsideDir, escapeDirLink, process.platform === "win32" ? "junction" : "dir");
  let hasFileSymlink = false;
  const escapeFileLink = join(wsDir, "jobs", "escape-file.txt");
  try {
    symlinkSync(secretOutsidePath, escapeFileLink, "file");
    hasFileSymlink = true;
  } catch {
    // Non-admin Windows without Developer Mode may disallow file symlinks; directory junction still verifies symlink escape.
  }

  daemon = await startExoskeletonDaemon({
    homeDir: exoHome,
    workspaceDir: wsDir,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
  });

  // 1) Valid workspace data/document files succeed under dryRun: true
  const okMnova = await postJson(`${daemon.apiBase}/workspace/open-file`, {
    workspaceDir: wsDir,
    relPath: "jobs/demo-3p35/rounds/r1/review.mnova",
    dryRun: true,
  });
  assert.equal(okMnova.status, 200);
  assert.equal(okMnova.data.ok, true);
  assert.equal(okMnova.data.dryRun, true);
  assert.equal(okMnova.data.relPath, "jobs/demo-3p35/rounds/r1/review.mnova");
  assert.equal(okMnova.data.fileName, "review.mnova");

  const okJson = await postJson(`${daemon.apiBase}/workspace/open-file`, {
    workspaceDir: wsDir,
    relPath: "jobs\\demo-3p35\\keep.json",
    dryRun: true,
  });
  assert.equal(okJson.status, 200);
  assert.equal(okJson.data.ok, true);
  assert.equal(okJson.data.relPath, "jobs/demo-3p35/keep.json");

  // 2) Path traversal, absolute paths, symlink escapes, directories & missing files are rejected
  for (const badRel of [
    "../outside-secret/secret.txt",
    "jobs/../../outside-secret/secret.txt",
    "..\\outside-secret\\secret.txt",
    secretOutsidePath,
    "/etc/passwd",
    "\\Windows\\win.ini",
    "jobs/demo-3p35/keep.json\u0000.txt",
    "",
  ]) {
    const res = await postJson(`${daemon.apiBase}/workspace/open-file`, {
      workspaceDir: wsDir,
      relPath: badRel,
      dryRun: true,
    });
    assert.ok(res.status === 400 || res.status === 403, `Expected 400/403 for relPath=${JSON.stringify(badRel)}, got ${res.status}`);
    assert.equal(res.data.ok, false);
  }

  const escapeDirRes = await postJson(`${daemon.apiBase}/workspace/open-file`, {
    workspaceDir: wsDir,
    relPath: "jobs/escape-dir/secret.txt",
    dryRun: true,
  });
  assert.equal(escapeDirRes.status, 403);
  assert.equal(escapeDirRes.data.ok, false);
  assert.equal(escapeDirRes.data.reason, "symlink_escape");

  if (hasFileSymlink) {
    const escapeFileRes = await postJson(`${daemon.apiBase}/workspace/open-file`, {
      workspaceDir: wsDir,
      relPath: "jobs/escape-file.txt",
      dryRun: true,
    });
    assert.equal(escapeFileRes.status, 403);
    assert.equal(escapeFileRes.data.reason, "symlink_escape");
  }

  const missingRes = await postJson(`${daemon.apiBase}/workspace/open-file`, {
    workspaceDir: wsDir,
    relPath: "jobs/demo-3p35/not-found.mnova",
    dryRun: true,
  });
  assert.equal(missingRes.status, 404);
  assert.equal(missingRes.data.reason, "file_not_found");

  const dirRes = await postJson(`${daemon.apiBase}/workspace/open-file`, {
    workspaceDir: wsDir,
    relPath: "jobs/demo-3p35",
    dryRun: true,
  });
  assert.equal(dirRes.status, 400);
  assert.equal(dirRes.data.reason, "not_a_file");

  const excludedWsRes = await postJson(`${daemon.apiBase}/workspace/open-file`, {
    workspaceDir: excludedWsDir,
    relPath: "readme.txt",
    dryRun: true,
  });
  assert.equal(excludedWsRes.status, 403);
  assert.equal(excludedWsRes.data.reason, "workspace_excluded");

  // 3) Executable/script extensions blocked for direct open (403 executable_blocked) but allowed for reveal: true
  for (const execRel of ["scripts/evil.bat", "scripts/run.ps1", "scripts/app.exe"]) {
    const directRes = await postJson(`${daemon.apiBase}/workspace/open-file`, {
      workspaceDir: wsDir,
      relPath: execRel,
      reveal: false,
      dryRun: true,
    });
    assert.equal(directRes.status, 403, `Expected 403 executable_blocked for ${execRel}`);
    assert.equal(directRes.data.ok, false);
    assert.equal(directRes.data.reason, "executable_blocked");

    const revealRes = await postJson(`${daemon.apiBase}/workspace/open-file`, {
      workspaceDir: wsDir,
      relPath: execRel,
      reveal: true,
      dryRun: true,
    });
    assert.equal(revealRes.status, 200, `Expected reveal: true allowed for ${execRel}`);
    assert.equal(revealRes.data.ok, true);
    assert.equal(revealRes.data.reveal, true);
  }

  // 4) Wrong HTTP method (405) & non-loopback Origin (403) rejected
  const getMethod = await getJson(`${daemon.apiBase}/workspace/open-file`);
  assert.equal(getMethod.status, 405);

  const badOrigin = await postJson(
    `${daemon.apiBase}/workspace/open-file`,
    { workspaceDir: wsDir, relPath: "jobs/demo-3p35/keep.json", dryRun: true },
    { origin: "https://evil.example.com" },
  );
  assert.equal(badOrigin.status, 403);
  assert.equal(badOrigin.data.ok, false);

  const nullOrigin = await postJson(
    `${daemon.apiBase}/workspace/open-file`,
    { workspaceDir: wsDir, relPath: "jobs/demo-3p35/keep.json", dryRun: true },
    { origin: "null" },
  );
  assert.equal(nullOrigin.status, 403);
  assert.equal(nullOrigin.data.ok, false);
});

test("GET /sessions/history skips lookupSessionWorkspace full-fleet scan for standalone antigravity and coalesces concurrent polls", async (t) => {
  const root = makeTempDir("exo-hist-coalesce-");
  let daemon = null;
  cleanupLater(t, async () => {
    try { if (daemon) await daemon.close(); } catch { /* ignore */ }
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  const exoHome = join(root, "exo-home");
  const wsDir = join(root, "workspace");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(wsDir, { recursive: true });

  daemon = await startExoskeletonDaemon({
    homeDir: exoHome,
    workspaceDir: wsDir,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
  });

  // Fire 4 identical concurrent requests without workspaceDir for standalone Antigravity session
  const url = `${daemon.apiBase}/sessions/history?hostId=antigravity&sessionId=standalone-no-ws-test&limit=40`;
  const started = Date.now();
  const responses = await Promise.all([
    getJson(url),
    getJson(url),
    getJson(url),
    getJson(url),
  ]);
  const elapsedMs = Date.now() - started;

  assert.ok(elapsedMs < 5000, `Standalone antigravity history should resolve quickly without fleet scan (took ${elapsedMs}ms)`);
  for (const r of responses) {
    assert.equal(r.status, responses[0].status);
    assert.deepEqual(r.data, responses[0].data);
  }
});
