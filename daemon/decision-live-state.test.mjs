#!/usr/bin/env node
/**
 * Unit & integration tests for Real-Time Decision State & Auto-Dismiss on Direct Session Reply
 * (`daemon/decision-live-state.test.mjs`).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flushGitQueue } from "../cortex/fs-utils.mjs";
import {
  createDecisionLiveState,
  extractCardTargetContext,
  findSupersededWorkflowRuns,
  isHumanSessionReplySource,
  matchSessionsForCard,
  matchSessionsForWorkflowRun,
  normalizeSessionsList,
  summarizeSessionMessages,
} from "./decision-live-state.mjs";
import {
  classifyPushCandidate,
  filterOverviewPendingDecisions,
  isResolutionEvent,
} from "./handoff-pack.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function cleanupLater(t, fn) {
  if (typeof t?.after === "function") t.after(fn);
  else if (typeof t?.onTestFinished === "function") t.onTestFinished(fn);
}

test("isHumanSessionReplySource distinguishes human replies from system/agent relays", () => {
  assert.equal(isHumanSessionReplySource("human:desktop"), true);
  assert.equal(isHumanSessionReplySource("shellmind:stream"), true);
  assert.equal(isHumanSessionReplySource("shellmind"), true);
  assert.equal(isHumanSessionReplySource("mobile:ios"), true);
  assert.equal(isHumanSessionReplySource("", { mobileTurn: "tok123" }), true);

  assert.equal(isHumanSessionReplySource("exoskeleton-workflow"), false);
  assert.equal(isHumanSessionReplySource("workflow-loop"), false);
  assert.equal(isHumanSessionReplySource("project-room"), false);
  assert.equal(isHumanSessionReplySource("codex"), false);
  assert.equal(isHumanSessionReplySource("antigravity"), false);
  assert.equal(isHumanSessionReplySource(""), false);
});

test("handoff-pack preserves ownerHostId/ownerSessionId on blocking cards and recognizes decision.superseded", () => {
  const res = classifyPushCandidate({
    event: "question.opened",
    payload: {
      questionId: "Q-OWN-1",
      workspaceDir: "C:/repo/demo",
      ownerHostId: "antigravity",
      ownerSessionId: "sess-ag-1",
      runId: "wf-run-1",
      workflowId: "demo-loop",
      topic: "确认配色",
      question: "采用瓷白还是深灰？",
      options: ["瓷白", "深灰"],
      createdAt: "2026-12-30T10:00:00.000Z",
    },
  });
  assert.equal(res.shouldPush, true);
  assert.equal(res.category, "blocking_decision");
  assert.equal(res.card.ownerHostId, "antigravity");
  assert.equal(res.card.ownerSessionId, "sess-ag-1");
  assert.equal(res.card.runId, "wf-run-1");
  assert.equal(res.card.workflowId, "demo-loop");
  assert.equal(res.card.sinceMs, Date.parse("2026-12-30T10:00:00.000Z"));

  const sup = isResolutionEvent({
    event: "decision.superseded",
    payload: {
      ids: ["q:Q-OWN-1", "Q-OWN-1"],
      cardIds: ["q:Q-OWN-1"],
      questionIds: ["Q-OWN-1"],
      reason: "user_replied_in_session",
    },
  });
  assert.equal(sup.resolved, true);
  assert.equal(sup.kind, "decision.superseded");
  assert.deepEqual(sup.ids, ["q:Q-OWN-1", "Q-OWN-1"]);

  // Failed / explicit false must never dismiss
  assert.equal(
    isResolutionEvent({ event: "decision.superseded", payload: { ok: false, cardIds: ["q:Q-OWN-1"] } }).resolved,
    false,
  );
});

test("recordUserSessionReply enforces session isolation, safety margin, and workspace fallback", () => {
  let now = 1_700_000_010_000;
  const live = createDecisionLiveState({ nowFn: () => now });

  const cardOwnedS1 = {
    id: "q:Q-S1",
    questionId: "Q-S1",
    category: "blocking_decision",
    workspaceDir: "C:/repo/alpha",
    ownerHostId: "antigravity",
    ownerSessionId: "sess-1",
    sinceMs: 1_700_000_000_000,
  };
  const cardOwnedS2 = {
    id: "q:Q-S2",
    questionId: "Q-S2",
    category: "blocking_decision",
    workspaceDir: "C:/repo/alpha",
    ownerHostId: "antigravity",
    ownerSessionId: "sess-2",
    sinceMs: 1_700_000_000_000,
  };
  const cardWorkspaceOnly = {
    id: "q:Q-WS",
    questionId: "Q-WS",
    category: "blocking_decision",
    workspaceDir: "C:/repo/alpha",
    sinceMs: 1_700_000_000_000,
  };
  const cardTooNew = {
    id: "q:Q-NEW",
    questionId: "Q-NEW",
    category: "blocking_decision",
    workspaceDir: "C:/repo/alpha",
    ownerHostId: "antigravity",
    ownerSessionId: "sess-1",
    sinceMs: 1_700_000_009_800, // only 200ms before reply -> inside 500ms safety margin
  };
  const cardHandoff = {
    id: "hf:HF-1",
    handoffId: "HF-1",
    category: "batch_handoff_ready",
    workspaceDir: "C:/repo/alpha",
    sinceMs: 1_700_000_000_000,
  };

  const reply = live.recordUserSessionReply({
    hostId: "antigravity",
    sessionId: "sess-1",
    workspaceDir: "C:/repo/alpha",
    atMs: now,
    source: "desktop_sessions_send",
    pendingCards: [cardOwnedS1, cardOwnedS2, cardWorkspaceOnly, cardTooNew, cardHandoff],
  });

  assert.equal(reply.superseded, true);
  assert.deepEqual(reply.cardIds.sort(), ["q:Q-S1", "q:Q-WS"]);
  assert.deepEqual(reply.questionIds.sort(), ["Q-S1", "Q-WS"]);
  assert.equal(live.isCardSuperseded(cardOwnedS1), true);
  assert.equal(live.isCardSuperseded(cardWorkspaceOnly), true);
  assert.equal(live.isCardSuperseded(cardOwnedS2), false, "sibling session S2 card must NOT be dismissed by reply in S1");
  assert.equal(live.isCardSuperseded(cardTooNew), false, "card created within 500ms safety margin must NOT self-invalidate");
  assert.equal(live.isCardSuperseded(cardHandoff), false, "non-blocking handoff card must NOT be superseded");
});

test("checkLiveBlockingCards detects native replies via baseline even WITHOUT per-message timestamps, and never falsely dismisses agent turn wrap-up", async () => {
  let now = 1_700_000_005_000;
  const live = createDecisionLiveState({ nowFn: () => now });

  const card = {
    id: "q:Q-AG-1",
    questionId: "Q-AG-1",
    category: "blocking_decision",
    workspaceDir: "C:/repo/project",
    ownerHostId: "antigravity",
    ownerSessionId: "ag-sess-1",
    sinceMs: 1_700_000_000_000,
  };

  let sessionUpdatedAtMs = 1_700_000_001_000;
  let sessionRunning = true; // Agent is still wrapping up the turn that opened the gate
  let messages = [
    { id: "m1", role: "user", phase: "user", text: "帮我重构一下浮窗状态" },
    { id: "m2", role: "assistant", phase: "commentary", text: "已发起确认卡片，等待你确认。" },
  ];
  let historyReadCalls = 0;

  const makeSessions = () => [{
    hostId: "antigravity",
    sessionId: "ag-sess-1",
    workspaceDir: "C:/repo/project",
    updatedAtMs: sessionUpdatedAtMs,
    runState: sessionRunning ? "RUN_STATE_RUNNING" : "RUN_STATE_IDLE",
  }];
  const readSessionHistory = async () => {
    historyReadCalls += 1;
    return { ok: true, messages: messages.slice() };
  };

  // Round 1: initial live check captures baseline; agent is still running -> MUST stay active
  const r1 = await live.checkLiveBlockingCards({
    cards: [card],
    sessions: makeSessions(),
    readSessionHistory,
  });
  assert.deepEqual(r1.activeIds, ["q:Q-AG-1"]);
  assert.deepEqual(r1.supersededIds, []);
  assert.equal(historyReadCalls, 1);

  // Round 2: agent finishes its same turn and emits more assistant text (updatedAtMs grows!) -> MUST NOT dismiss!
  now += 4000;
  sessionUpdatedAtMs = 1_700_000_008_000;
  sessionRunning = false;
  messages = [
    ...messages,
    { id: "m3", role: "assistant", phase: "final_answer", text: "请看右上角卡片点击确认即可继续。" },
  ];
  const r2 = await live.checkLiveBlockingCards({
    cards: [card],
    sessions: makeSessions(),
    readSessionHistory,
  });
  assert.deepEqual(r2.activeIds, ["q:Q-AG-1"], "assistant wrap-up text must NEVER falsely dismiss blocking card");
  assert.deepEqual(r2.supersededIds, []);
  assert.equal(historyReadCalls, 2);

  // Round 3: session stays idle with unchanged updatedAtMs -> cached/skipped, zero extra history read!
  now += 4000;
  const r3 = await live.checkLiveBlockingCards({
    cards: [card],
    sessions: makeSessions(),
    readSessionHistory,
  });
  assert.deepEqual(r3.activeIds, ["q:Q-AG-1"]);
  assert.equal(historyReadCalls, 2, "unchanged idle session must skip redundant history reads");

  // Round 4: user replies directly in native Antigravity UI (NO timestamp on message!) -> MUST auto-dismiss!
  now += 4000;
  sessionUpdatedAtMs = 1_700_000_016_000;
  sessionRunning = true;
  messages = [
    ...messages,
    { id: "m4", role: "user", phase: "user", text: "先别管那个了，直接帮我把按钮颜色改浅一点" },
  ];
  const r4 = await live.checkLiveBlockingCards({
    cards: [card],
    sessions: makeSessions(),
    readSessionHistory,
  });
  assert.deepEqual(r4.supersededIds, ["q:Q-AG-1"]);
  assert.deepEqual(r4.activeIds, []);
  assert.equal(r4.newlySuperseded.length, 1);
  assert.equal(r4.newlySuperseded[0].reason, "history_user_count_increased");
  assert.equal(live.isCardSuperseded(card), true);
});

test("checkLiveBlockingCards detects sliding-window fingerprint change when userMsgCount stays constant", async () => {
  let now = 1_700_000_020_000;
  const live = createDecisionLiveState({ nowFn: () => now });
  const card = {
    id: "q:Q-WIN-1",
    questionId: "Q-WIN-1",
    category: "blocking_decision",
    workspaceDir: "C:/repo/win",
    ownerHostId: "codex",
    ownerSessionId: "cx-1",
    sinceMs: 1_700_000_000_000,
  };

  live.recordCardBaseline("q:Q-WIN-1", {
    hostId: "codex",
    sessionId: "cx-1",
    userMsgCount: 2,
    lastUserMsgFingerprint: "u2|继续执行第一步",
    lastUserMsgText: "继续执行第一步",
    sinceMs: 1_700_000_000_000,
    sessionUpdatedAtMs: 1_700_000_001_000,
  });

  // Sliding history window still has 2 user messages, but the latest user message changed
  const r = await live.checkLiveBlockingCards({
    cards: [card],
    sessions: [{
      hostId: "codex",
      sessionId: "cx-1",
      workspaceDir: "C:/repo/win",
      updatedAtMs: 1_700_000_018_000,
      runState: "RUN_STATE_RUNNING",
    }],
    readSessionHistory: async () => ({
      ok: true,
      messages: [
        { id: "u2", role: "user", text: "继续执行第一步" },
        { id: "u3", role: "user", text: "改一下思路，换成方案 B" },
      ],
    }),
  });
  assert.deepEqual(r.supersededIds, ["q:Q-WIN-1"]);
  assert.equal(r.newlySuperseded[0].reason, "history_last_user_message_changed");
});

test("checkLiveBlockingCards detects timestamped post-gate user reply on first check and stays conservative on history error", async () => {
  const now = 1_700_000_030_000;
  const live = createDecisionLiveState({ nowFn: () => now });

  const card1 = {
    id: "q:Q-TS-1",
    questionId: "Q-TS-1",
    category: "blocking_decision",
    workspaceDir: "C:/repo/ts",
    ownerHostId: "dsh",
    ownerSessionId: "dsh-1",
    sinceMs: 1_700_000_000_000,
  };
  const card2 = {
    id: "q:Q-ERR-1",
    questionId: "Q-ERR-1",
    category: "blocking_decision",
    workspaceDir: "C:/repo/err",
    ownerHostId: "dsh",
    ownerSessionId: "dsh-2",
    sinceMs: 1_700_000_000_000,
  };

  const sessions = [
    { hostId: "dsh", sessionId: "dsh-1", workspaceDir: "C:/repo/ts", updatedAtMs: 1_700_000_025_000, runState: "RUN_STATE_IDLE" },
    { hostId: "dsh", sessionId: "dsh-2", workspaceDir: "C:/repo/err", updatedAtMs: 1_700_000_025_000, runState: "RUN_STATE_RUNNING" },
  ];

  const r = await live.checkLiveBlockingCards({
    cards: [card1, card2],
    sessions,
    readSessionHistory: async ({ sessionId }) => {
      if (sessionId === "dsh-1") {
        return {
          ok: true,
          messages: [
            { role: "user", text: "旧问题", at: new Date(1_699_999_990_000).toISOString() },
            { role: "user", text: "算了不用确认，继续做测试吧", at: new Date(1_700_000_015_000).toISOString() },
          ],
        };
      }
      return { ok: false, error: "temporary_read_error", messages: [] };
    },
  });

  assert.deepEqual(r.supersededIds, ["q:Q-TS-1"]);
  assert.deepEqual(r.activeIds, ["q:Q-ERR-1"], "read failure must NOT falsely dismiss pending card");
});

test("filterOverviewPendingDecisions removes superseded items and updates counts cleanly", () => {
  const live = createDecisionLiveState({ nowFn: () => 1_700_000_010_000 });
  live.recordUserSessionReply({
    hostId: "antigravity",
    sessionId: "sess-1",
    workspaceDir: "C:/repo/demo",
    atMs: 1_700_000_010_000,
    pendingCards: [{
      id: "q:Q-GONE",
      questionId: "Q-GONE",
      category: "blocking_decision",
      workspaceDir: "C:/repo/demo",
      ownerHostId: "antigravity",
      ownerSessionId: "sess-1",
      sinceMs: 1_700_000_000_000,
    }],
  });

  const filtered = filterOverviewPendingDecisions(
    {
      ok: true,
      needHumanCount: 2,
      projects: [{ workspaceDir: "C:/repo/demo", projectName: "demo", pendingCount: 2 }],
      needHumanByProject: [{
        workspaceDir: "C:/repo/demo",
        projectName: "demo",
        questions: [
          { questionId: "Q-GONE", topic: "已回复跳过", question: "旧问题", ownerHostId: "antigravity", ownerSessionId: "sess-1" },
          { questionId: "Q-STAY", topic: "仍在等待", question: "新问题", ownerHostId: "antigravity", ownerSessionId: "sess-2" },
        ],
        reviewConflicts: [],
      }],
      pendingMemoryProposals: [],
    },
    (item) => live.isCardSuperseded(item),
  );

  assert.equal(filtered.needHumanCount, 1);
  assert.equal(filtered.projects[0].pendingCount, 1);
  assert.equal(filtered.needHumanByProject.length, 1);
  assert.deepEqual(filtered.needHumanByProject[0].questions.map((q) => q.questionId), ["Q-STAY"]);
});

test("server.mjs integration: live-check detects native UI reply, emits decision.superseded SSE, and prevents resurrection in overview/live", async (t) => {
  const root = makeTempDir("exo-live-decision-srv-");
  const exoHome = join(root, "exo");
  const wsDir = join(root, "ws");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(wsDir, { recursive: true });

  let nativeUpdatedAtMs = Date.now() - 20_000;
  let nativeMessages = [
    { id: "n1", role: "user", phase: "user", text: "请帮我跑一遍方案" },
    { id: "n2", role: "assistant", phase: "commentary", text: "已发起人工确认。" },
  ];

  const daemon = await startExoskeletonDaemon({
    host: "127.0.0.1",
    port: 0,
    homeDir: exoHome,
    workspaceDir: wsDir,
    isolated: true,
    decisionLiveStateOpts: { replySafetyMarginMs: 0 },
    liveDecisionListSessions: async () => [{
      hostId: "antigravity",
      sessionId: "ag-native-99",
      workspaceDir: wsDir,
      updatedAtMs: nativeUpdatedAtMs,
      runState: "RUN_STATE_IDLE",
    }],
    liveDecisionReadHistory: async ({ sessionId }) => (
      sessionId === "ag-native-99"
        ? { ok: true, messages: nativeMessages.slice() }
        : { ok: false, messages: [] }
    ),
  });

  const sseEvents = [];
  let sseReq = null;

  cleanupLater(t, async () => {
    try { sseReq?.destroy(); } catch { /* ignore */ }
    await daemon.close().catch(() => {});
    await flushGitQueue(join(exoHome, "cortex")).catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  // Connect to real SSE stream to verify real-time `decision.superseded` broadcast
  await new Promise((resolveConnect) => {
    let buf = "";
    let curEv = "";
    let curData = [];
    sseReq = http.get(`${daemon.origin}/api/workbench-v2/events`, (res) => {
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
              try { parsed = JSON.parse(raw); } catch { /* keep raw */ }
              sseEvents.push({ event: curEv || "message", payload: parsed });
            }
            curEv = "";
            curData = [];
          } else if (line.startsWith("event:")) {
            curEv = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            curData.push(line.slice(5).trim());
          }
          idx = buf.indexOf("\n");
        }
      });
      resolveConnect();
    });
  });

  // 1. Open a real pending question in workspace kernel
  const kernel = daemon.pool.primary.loader.getKernel();
  const deferRes = await kernel.handleTool(
    "wb_ticket",
    {
      action: "defer",
      topic: "确认架构方案",
      question: "继续采用方案 A 还是切换方案 B？",
      options: ["方案 A", "方案 B"],
    },
    { actor: "antigravity", role: "coordinator" },
  );
  const qid = deferRes?.questionId || deferRes?.data?.questionId || "";
  assert.ok(qid, `expected real questionId from wb_ticket defer, got: ${JSON.stringify(deferRes)}`);

  // Verify overview & live list initially contain the pending question
  const ovBefore = await (await fetch(`${daemon.origin}/api/exoskeleton/workspaces/overview`)).json();
  assert.equal(ovBefore.ok, true);
  assert.equal(ovBefore.needHumanCount, 1);

  const liveBefore = await (await fetch(`${daemon.origin}/api/workbench-v2/decisions/live`)).json();
  assert.equal(liveBefore.ok, true);
  assert.equal(liveBefore.count, 1);
  assert.deepEqual(liveBefore.activeIds, [`q:${qid}`]);

  // 2. First live-check establishes baseline (no new user message yet) -> card stays active
  const cardPayload = {
    id: `q:${qid}`,
    questionId: qid,
    category: "blocking_decision",
    workspaceDir: wsDir,
    sinceMs: Date.now() - 5000,
  };
  const check1 = await (await fetch(`${daemon.origin}/api/workbench-v2/decisions/live-check`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cards: [cardPayload] }),
  })).json();
  assert.equal(check1.ok, true);
  assert.deepEqual(check1.activeIds, [`q:${qid}`]);
  assert.deepEqual(check1.supersededIds, []);

  // 3. Simulate user directly replying inside native Antigravity UI (no timestamp on message)
  nativeUpdatedAtMs = Date.now() + 2000;
  nativeMessages = [
    ...nativeMessages,
    { id: "n3", role: "user", phase: "user", text: "先跳过这个确认，直接帮我补几个单测" },
  ];

  const check2 = await (await fetch(`${daemon.origin}/api/workbench-v2/decisions/live-check`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cards: [cardPayload] }),
  })).json();
  assert.equal(check2.ok, true);
  assert.deepEqual(check2.supersededIds, [`q:${qid}`]);
  assert.deepEqual(check2.activeIds, []);

  // 4. Verify SSE `decision.superseded` was broadcast
  for (let i = 0; i < 40 && !sseEvents.some((e) => e.event === "decision.superseded"); i += 1) {
    await new Promise((r) => setTimeout(r, 25));
  }
  const supEvent = sseEvents.find((e) => e.event === "decision.superseded");
  assert.ok(supEvent, "expected SSE decision.superseded broadcast after native reply detection");
  assert.ok(supEvent.payload.cardIds.includes(`q:${qid}`));

  // 5. Verify overview & /decisions/live filter out the superseded question so it NEVER resurrects on refresh/reconnect
  const ovAfter = await (await fetch(`${daemon.origin}/api/exoskeleton/workspaces/overview`)).json();
  assert.equal(ovAfter.ok, true);
  assert.equal(ovAfter.needHumanCount, 0, "superseded question must NOT resurrect in workspaces/overview");
  assert.equal(ovAfter.needHumanByProject.length, 0);

  const liveAfter = await (await fetch(`${daemon.origin}/api/workbench-v2/decisions/live?fast=1`)).json();
  assert.equal(liveAfter.ok, true);
  assert.equal(liveAfter.count, 0);
});

test("summarizeSessionMessages merges segmented turns and ignores assistant/system messages", () => {
  const ctx = extractCardTargetContext({
    id: "q:Q-SEG",
    questionId: "Q-SEG",
    question: "请确认是否继续？",
    sinceMs: 1000,
  });
  const summary = summarizeSessionMessages([
    { id: "a1", role: "assistant", text: "你好" },
    { id: "s1", role: "user", system: true, text: "系统注入" },
    { id: "w1", role: "user", text: "【工作流人工拍板通知】审核通过" },
    { id: "u1", role: "user", text: "【分段 1/2】\n前半段内容" },
    { id: "u2", role: "user", text: "【分段 2/2】\n后半段内容" },
  ], ctx);
  assert.equal(summary.userMsgCount, 1);
  assert.ok(summary.lastUserMsgText.includes("前半段内容后半段内容"));

  const sessions = normalizeSessionsList({
    hosts: [{ hostId: "antigravity", sessions: [{ id: "s1", workspaceDir: "C:/Repo/App", updatedAt: "2026-12-30T10:00:00Z" }] }],
  });
  assert.equal(matchSessionsForCard(extractCardTargetContext({ id: "q:1", workspaceDir: "c:\\repo\\app" }), sessions).length, 1);
});

test("server.mjs integration: POST /api/workbench-v2/sessions/send immediately emits decision.superseded and filters overview without breaking handoff ready items", async (t) => {
  const root = makeTempDir("exo-live-decision-send-");
  const exoHome = join(root, "exo");
  const wsDir = join(root, "ws");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(wsDir, { recursive: true });

  const daemon = await startExoskeletonDaemon({
    host: "127.0.0.1",
    port: 0,
    homeDir: exoHome,
    workspaceDir: wsDir,
    isolated: true,
    decisionLiveStateOpts: { replySafetyMarginMs: 0 },
  });

  const sseEvents = [];
  let sseReq = null;

  cleanupLater(t, async () => {
    try { sseReq?.destroy(); } catch { /* ignore */ }
    await daemon.close().catch(() => {});
    await flushGitQueue(join(exoHome, "cortex")).catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  // Subscribe to SSE stream
  await new Promise((resolveConnect) => {
    let buf = "";
    let curEv = "";
    let curData = [];
    sseReq = http.get(`${daemon.origin}/api/workbench-v2/events`, (res) => {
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
              try { parsed = JSON.parse(raw); } catch { /* keep raw */ }
              sseEvents.push({ event: curEv || "message", payload: parsed });
            }
            curEv = "";
            curData = [];
          } else if (line.startsWith("event:")) {
            curEv = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            curData.push(line.slice(5).trim());
          }
          idx = buf.indexOf("\n");
        }
      });
      resolveConnect();
    });
  });

  // 1. Open a pending question AND emit a non-blocking handoff-ready item in the same workspace
  const kernel = daemon.pool.primary.loader.getKernel();
  const deferRes = await kernel.handleTool(
    "wb_ticket",
    {
      action: "defer",
      topic: "直接回复自动取消测试",
      question: "是否保留旧接口？",
      options: ["保留", "删除"],
    },
    { actor: "antigravity", role: "coordinator" },
  );
  const qid = deferRes?.questionId || deferRes?.data?.questionId || "";
  assert.ok(qid);

  const hfRes = await (await fetch(`${daemon.origin}/api/exoskeleton/handoff/emit-ready`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      workspaceDir: wsDir,
      title: "阶段改动已就绪",
      summaryLines: ["已完成 2 个文件改动"],
    }),
  })).json();
  assert.equal(hfRes.ok, true);

  // 2. User sends another reply directly to the session via POST /api/workbench-v2/sessions/send
  //    (even when target host falls back to queued delivery, sessions/send returns ok: true)
  const sendResp = await fetch(`${daemon.origin}/api/workbench-v2/sessions/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      hostId: "antigravity",
      sessionId: "sess-direct-reply-1",
      workspaceDir: wsDir,
      message: "先不用管旧接口了，直接帮我把新按钮加上",
    }),
  });
  const sendJson = await sendResp.json();
  assert.equal(sendResp.status, 200, `expected 200 from sessions/send, got ${sendResp.status}: ${JSON.stringify(sendJson)}`);
  assert.equal(sendJson.ok, true);

  // 3. SSE must immediately emit `decision.superseded` for the blocking question
  for (let i = 0; i < 40 && !sseEvents.some((e) => e.event === "decision.superseded"); i += 1) {
    await new Promise((r) => setTimeout(r, 25));
  }
  const supEvents = sseEvents.filter((e) => e.event === "decision.superseded");
  assert.equal(supEvents.length, 1, "must emit exactly one decision.superseded SSE without duplicates");
  assert.ok(supEvents[0].payload.questionIds.includes(qid));
  assert.equal(supEvents[0].payload.reason, "user_replied_in_session");

  // 4. Overview must no longer show the superseded blocking question, while non-blocking handoff ready remains intact
  const ov = await (await fetch(`${daemon.origin}/api/exoskeleton/workspaces/overview`)).json();
  assert.equal(ov.needHumanCount, 0);
  const ready = await (await fetch(`${daemon.origin}/api/exoskeleton/handoff/ready`)).json();
  assert.equal(ready.ok, true);
  assert.equal(ready.count, 1, "non-blocking handoff ready item must NOT be dismissed by user reply");
});

test("findSupersededWorkflowRuns handles instant memory reply, timestamped native reply, anchor-based pre-existing reply, and strict anti-false-positive guards", async () => {
  let now = 1_700_000_100_000;
  const gateAt = 1_700_000_000_000;
  const live = createDecisionLiveState({ nowFn: () => now });

  // Record direct user reply to sess-mem-1 AFTER gateAt + 500
  live.recordUserSessionReply({
    hostId: "antigravity",
    sessionId: "sess-mem-1",
    workspaceDir: "C:/repo/a",
    atMs: gateAt + 5_000,
    source: "desktop_sessions_send",
  });

  const runs = [
    // 1. Instant memory path match
    {
      runId: "wf-mem-hit",
      workflowId: "demo-loop",
      workspaceDir: "C:/repo/a",
      ownerSession: { hostId: "antigravity", sessionId: "sess-mem-1" },
      status: "waiting_human",
      currentRound: 1,
      pendingGate: { questionId: "Q-MEM", round: 1, openedAt: new Date(gateAt).toISOString() },
    },
    // 2. Sibling session in SAME workspace -> strict isolation, must NOT supersede!
    {
      runId: "wf-mem-sibling",
      workflowId: "demo-loop",
      workspaceDir: "C:/repo/a",
      ownerSession: { hostId: "antigravity", sessionId: "sess-mem-2" },
      status: "waiting_human",
      currentRound: 1,
      pendingGate: { questionId: "Q-SIB", round: 1, openedAt: new Date(gateAt).toISOString() },
    },
    // 3. Pre-existing NMR run without ownerSession, matched conservatively by standalone title_token + timestamped reply
    {
      runId: "wf-nmr-r2",
      workflowId: "nmr-curation",
      domain: "nmr",
      workspaceDir: "C:/projects/nmr-engine",
      status: "waiting_human",
      currentRound: 2,
      pendingGate: { questionId: "Q-NMR-2", round: 2, openedAt: new Date(gateAt).toISOString(), summary: "第 2 轮去鬼影结果" },
    },
    // 4. Pre-existing run WITHOUT per-message timestamps, but assistant anchor mentions runId followed by human reply
    {
      runId: "wf-anchor-nots",
      workflowId: "paper-loop",
      workspaceDir: "C:/projects/thesis",
      ownerSession: { hostId: "antigravity", sessionId: "sess-thesis-1" },
      status: "waiting_human",
      currentRound: 1,
      pendingGate: { questionId: "Q-THESIS", round: 1, openedAt: new Date(gateAt).toISOString() },
    },
    // 5. Session updatedAtMs <= gateRequestedAtMs + 1500 -> NEVER falsely supersede!
    {
      runId: "wf-too-early",
      workflowId: "early-loop",
      workspaceDir: "C:/projects/early",
      ownerSession: { hostId: "antigravity", sessionId: "sess-early-1" },
      status: "waiting_human",
      currentRound: 1,
      pendingGate: { questionId: "Q-EARLY", round: 1, openedAt: new Date(gateAt).toISOString() },
    },
    // 6. Only workflow wakeup prompt (starts with 【工作流) after gate -> NEVER falsely supersede!
    {
      runId: "wf-wakeup-only",
      workflowId: "wake-loop",
      workspaceDir: "C:/projects/wake",
      ownerSession: { hostId: "antigravity", sessionId: "sess-wake-1" },
      status: "waiting_human",
      currentRound: 1,
      pendingGate: { questionId: "Q-WAKE", round: 1, openedAt: new Date(gateAt).toISOString() },
    },
  ];

  const sessions = [
    { hostId: "antigravity", sessionId: "sess-mem-2", workspaceDir: "C:/repo/a", updatedAtMs: gateAt + 500, runState: "RUN_STATE_IDLE" },
    // Unrelated session bound to another workspace containing "NMR" in title -> must NOT match via title_token
    { hostId: "antigravity", sessionId: "sess-unrelated-ws", title: "NMR Unrelated Workspace", workspaceDir: "C:/projects/other-ws", updatedAtMs: gateAt + 50_000, runState: "RUN_STATE_IDLE" },
    // Standalone Antigravity session (empty workspaceDir) uniquely matching NMR
    { hostId: "antigravity", sessionId: "sess-nmr-standalone", title: "Resume DSH NMR Project Development", workspaceDir: "", updatedAtMs: gateAt + 30_000, runState: "RUN_STATE_IDLE" },
    { hostId: "antigravity", sessionId: "sess-thesis-1", workspaceDir: "C:/projects/thesis", updatedAtMs: gateAt + 40_000, runState: "RUN_STATE_IDLE" },
    { hostId: "antigravity", sessionId: "sess-early-1", workspaceDir: "C:/projects/early", updatedAtMs: gateAt + 1_200, runState: "RUN_STATE_IDLE" },
    { hostId: "antigravity", sessionId: "sess-wake-1", workspaceDir: "C:/projects/wake", updatedAtMs: gateAt + 20_000, runState: "RUN_STATE_IDLE" },
  ];

  // Verify title_token never steals sessions bound to another workspace
  const nmrMatches = matchSessionsForWorkflowRun(runs[2], normalizeSessionsList(sessions));
  assert.deepEqual(nmrMatches.map((s) => s.sessionId), ["sess-nmr-standalone"]);

  const histories = {
    "sess-mem-2": [{ role: "user", text: "旧问题" }, { role: "assistant", text: "等待你确认" }],
    "sess-nmr-standalone": [
      { role: "user", text: "跑第 2 轮", at: new Date(gateAt - 5_000).toISOString() },
      { role: "user", text: "可以了，直接导出结果", at: new Date(gateAt + 25_000).toISOString() },
    ],
    "sess-thesis-1": [
      { role: "user", text: "润色引言" },
      { role: "assistant", text: "已完成第 1 轮（wf-anchor-nots），请确认" },
      { role: "user", text: "把第二段再改短一点" },
      { role: "assistant", text: "好的，正在精简第二段。" },
    ],
    "sess-early-1": [
      { role: "user", text: "先改一下" },
      { role: "assistant", text: "已发起确认（wf-too-early）" },
      { role: "user", text: "同秒脏数据不应该触发" },
    ],
    "sess-wake-1": [
      { role: "user", text: "开始吧", at: new Date(gateAt - 4_000).toISOString() },
      { role: "user", text: "【工作流人工拍板通知】系统提醒", at: new Date(gateAt + 15_000).toISOString() },
    ],
  };

  const res = await findSupersededWorkflowRuns({
    runs,
    sessions,
    state: live,
    readSessionHistory: async ({ sessionId }) => ({ ok: true, messages: histories[sessionId] || [] }),
  });

  const hitIds = res.supersededRuns.map((r) => r.runId).sort();
  assert.deepEqual(hitIds, ["wf-anchor-nots", "wf-mem-hit", "wf-nmr-r2"]);
  assert.equal(res.supersededRuns.find((r) => r.runId === "wf-nmr-r2").reason, "history_user_reply_timestamp");
  assert.equal(res.supersededRuns.find((r) => r.runId === "wf-anchor-nots").reason, "history_user_after_gate_anchor");
});

test("server.mjs integration: POST /decisions/live-check reconciles waiting_human workflow gate when native session receives a new untimestamped user reply", async (t) => {
  const root = makeTempDir("exo-live-wf-check-");
  const exoHome = join(root, "exo");
  const wsDir = join(root, "ws");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(wsDir, { recursive: true });

  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(wsDir, "draft.md"), "v0\n", "utf8");

  let nativeUpdatedAtMs = Date.now() - 10_000;
  let nativeMessages = [
    { id: "m1", role: "user", text: "开始第一轮润色" },
    { id: "m2", role: "assistant", text: "已发起人工确认，等待反馈。" },
  ];

  const daemon = await startExoskeletonDaemon({
    host: "127.0.0.1",
    port: 0,
    homeDir: exoHome,
    workspaceDir: wsDir,
    isolated: true,
    decisionLiveStateOpts: { replySafetyMarginMs: 0, workflowReconcileIntervalMs: 0 },
    liveDecisionListSessions: async () => [{
      hostId: "antigravity",
      sessionId: "ag-wf-live-77",
      workspaceDir: wsDir,
      updatedAtMs: nativeUpdatedAtMs,
      runState: "RUN_STATE_IDLE",
    }],
    liveDecisionReadHistory: async ({ sessionId }) => (
      sessionId === "ag-wf-live-77"
        ? { ok: true, messages: nativeMessages.slice() }
        : { ok: false, messages: [] }
    ),
  });

  cleanupLater(t, async () => {
    await daemon.close().catch(() => {});
    await flushGitQueue(join(exoHome, "cortex")).catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  await daemon.workflowLoop.invoke("define", {
    definition: {
      id: "live-check-wf",
      title: "实时核验工作流",
      targetFiles: ["draft.md"],
      steps: [{ id: "edit", kind: "analyze", title: "润色" }, { id: "gate", kind: "human_gate", title: "确认" }],
    },
  });
  const started = await daemon.workflowLoop.invoke("start", {
    workflowId: "live-check-wf",
    workspaceDir: wsDir,
    __callerHostId: "antigravity",
    __callerSessionId: "ag-wf-live-77",
  });
  const runId = started.run.runId;
  writeFileSync(join(wsDir, "draft.md"), "v1\n", "utf8");
  const r1 = await daemon.workflowLoop.invoke("run_round", {
    runId,
    skipBorrow: true,
    summary: "第 1 轮完成",
    requestHumanGate: true,
  });
  const qid = r1.pendingGate.questionId;
  assert.ok(qid);

  // Check 1: establishes baseline -> workflow stays waiting_human
  const check1 = await (await fetch(`${daemon.origin}/api/workbench-v2/decisions/live-check`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cards: [{ id: `q:${qid}`, questionId: qid, workspaceDir: wsDir, ownerHostId: "antigravity", ownerSessionId: "ag-wf-live-77" }] }),
  })).json();
  assert.equal(check1.ok, true);
  assert.deepEqual(check1.activeIds, [`q:${qid}`]);

  const wfBefore = await (await fetch(`${daemon.origin}/api/workbench-v2/workflows`)).json();
  assert.equal(wfBefore.waitingHumanCount, 1);

  // User replies directly in native Antigravity UI without per-message timestamp
  nativeUpdatedAtMs = Date.now() + 5000;
  nativeMessages = [
    ...nativeMessages,
    { id: "m3", role: "user", text: "好的，顺便把第三段也精简掉" },
  ];

  // Check 2: live-check auto-supersedes BOTH the floating card AND the workflow waiting_human gate!
  const check2 = await (await fetch(`${daemon.origin}/api/workbench-v2/decisions/live-check`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cards: [{ id: `q:${qid}`, questionId: qid, workspaceDir: wsDir, ownerHostId: "antigravity", ownerSessionId: "ag-wf-live-77" }] }),
  })).json();
  assert.equal(check2.ok, true);
  assert.deepEqual(check2.supersededIds, [`q:${qid}`]);
  assert.deepEqual(check2.supersededWorkflowRunIds, [runId]);

  const wfAfter = await (await fetch(`${daemon.origin}/api/workbench-v2/workflows`)).json();
  assert.equal(wfAfter.waitingHumanCount, 0);
  assert.equal(wfAfter.runs[0].status, "running");
  assert.equal(wfAfter.runs[0].pendingGate, null);
});
