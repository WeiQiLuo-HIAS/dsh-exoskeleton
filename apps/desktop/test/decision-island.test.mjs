#!/usr/bin/env node
/**
 * Unit & integration tests for the Always-on-Top Non-Focusing Decision/Handoff Island
 * (`apps/desktop/test/decision-island.test.mjs`).
 *
 * Verifies:
 *  - Top-right non-obstructing bounds & 28px pill shrinking geometry
 *  - SSE streaming chunk parser (including split multi-line frames)
 *  - 99% noise suppression & quiet-window policy filtering
 *  - Push-away -> 28px micro pill -> expand -> full clear -> 0px hidden lifecycle
 *  - Electron window invariants: `focusable: false`, `show: false`, `skipTaskbar: true`,
 *    `alwaysOnTop: true`, `setAlwaysOnTop(true, "floating")`, strictly `showInactive()` (NEVER `focus()` / `show()`)
 *  - Live SSE event ingestion, clipboard handoff-pack copy, decision submission, and cross-end resolution auto-hide
 */
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { classifyPushCandidate, isResolutionEvent } from "../../../daemon/handoff-pack.mjs";
import { mountMobileHostRoutes } from "../../../daemon/mobile-host-routes.mjs";
import { createHttpWebServerAdapter } from "../../../daemon/server.mjs";
import {
  computeIslandBounds,
  createDecisionIslandController,
  createDecisionIslandManager,
  createSseParser,
  evaluateQuietPolicyGate,
  ISLAND_CARD_WIDTH,
  ISLAND_MARGIN_PX,
  ISLAND_PILL_HEIGHT,
  ISLAND_PILL_WIDTH,
  normalizeReviewCompareChoice,
} from "../src/decision-island-manager.mjs";

test("computeIslandBounds anchors card and 28px pill cleanly to top-right of primary workArea", () => {
  const wa = { x: 0, y: 0, width: 1920, height: 1040 };
  const card = computeIslandBounds(wa, "card", 210);
  assert.equal(card.width, ISLAND_CARD_WIDTH);
  assert.equal(card.height, 210);
  assert.equal(card.x, 1920 - ISLAND_CARD_WIDTH - ISLAND_MARGIN_PX);
  assert.equal(card.y, ISLAND_MARGIN_PX);

  const pill = computeIslandBounds(wa, "pill");
  assert.equal(pill.width, ISLAND_PILL_WIDTH);
  assert.equal(pill.height, ISLAND_PILL_HEIGHT);
  assert.equal(pill.x, 1920 - ISLAND_PILL_WIDTH - ISLAND_MARGIN_PX);
  assert.equal(pill.y, ISLAND_MARGIN_PX);
});

test("createSseParser reconstructs events split across arbitrary chunks", () => {
  const received = [];
  const parser = createSseParser((event, payload) => received.push({ event, payload }));
  parser.push("retry: 1000\n\n: keepalive\n\nevent: task.hand");
  parser.push('off_ready\ndata: {"handoffId":"HF-9","title":"批');
  parser.push('次完工"}\n\nevent: question.resolved\ndata: {"questionId":"q1"}\n\n');

  assert.equal(received.length, 2);
  assert.equal(received[0].event, "task.handoff_ready");
  assert.deepEqual(received[0].payload, { handoffId: "HF-9", title: "批次完工" });
  assert.equal(received[1].event, "question.resolved");
  assert.deepEqual(received[1].payload, { questionId: "q1" });
});

test("evaluateQuietPolicyGate suppresses non-whitelisted pushes during active focus window and allows whitelist", () => {
  const now = Date.parse("2026-12-23T10:00:00Z");
  const quiet = {
    enabled: true,
    untilIso: "2026-12-23T11:00:00Z",
    label: "编曲专注中",
    allowImmediateKinds: ["outage", "critical_error"],
  };

  const normalDecision = evaluateQuietPolicyGate(
    { category: "blocking_decision", card: { subkind: "question" } },
    quiet,
    now,
  );
  assert.equal(normalDecision.allowedNow, false);
  assert.equal(normalDecision.heldByQuietWindow, true);

  const whitelistedDecision = evaluateQuietPolicyGate(
    { category: "blocking_decision", card: { subkind: "outage" } },
    quiet,
    now,
  );
  assert.equal(whitelistedDecision.allowedNow, true);

  const expired = evaluateQuietPolicyGate(
    { category: "blocking_decision", card: { subkind: "question" } },
    quiet,
    Date.parse("2026-12-23T11:05:00Z"),
  );
  assert.equal(expired.allowedNow, true);
});

test("controller suppresses noise, collapses to pill on push-away, hides at 0 items, and auto-hides on cross-end resolution", () => {
  const states = [];
  const ctrl = createDecisionIslandController({
    theme: "dark",
    onChange: (st) => states.push(st),
  });

  assert.equal(ctrl.getState().mode, "hidden");
  assert.equal(ctrl.getState().count, 0);

  // Noise events leave island completely hidden (0px)
  for (const noisy of [
    { event: "heartbeat", payload: {} },
    { event: "review.compared", payload: { compareId: "c1", needsHumanDecision: false, conflicts: [] } },
    { event: "ticket.completed", payload: { ticketId: "T1", autoContinued: true } },
  ]) {
    const r = ctrl.ingestEvent(noisy);
    assert.equal(r.action, "ignored");
  }
  assert.equal(ctrl.getState().mode, "hidden");
  assert.equal(states.length, 0);

  // Blocking decision pops card immediately
  const r1 = ctrl.ingestEvent({
    event: "question.opened",
    payload: {
      questionId: "q-1",
      projectName: "midterm",
      topic: "配色定稿",
      question: "选择瓷白还是暗色？",
      options: ["瓷白", "暗色"],
    },
  });
  assert.equal(r1.action, "shown_card");
  assert.equal(ctrl.getState().mode, "card");
  assert.equal(ctrl.getState().count, 1);

  // Pushing away a blocking decision collapses into the 28px corner pill (item stays queued)
  ctrl.pushAway("q:q-1");
  assert.equal(ctrl.getState().mode, "pill");
  assert.equal(ctrl.getState().count, 1);

  // Clicking the pill expands back to card
  ctrl.expandFromPill();
  assert.equal(ctrl.getState().mode, "card");

  // Cross-end resolution (e.g. approved from ShellMind phone) immediately hides island back to 0px
  const resolved = ctrl.ingestEvent({
    event: "question.resolved",
    payload: { questionId: "q-1", answer: "瓷白" },
  });
  assert.equal(resolved.action, "resolved_removed");
  assert.equal(ctrl.getState().mode, "hidden");
  assert.equal(ctrl.getState().count, 0);

  // Batch handoff ready card pushed away when it is the last item -> 0px hidden immediately
  ctrl.ingestEvent({
    event: "task.handoff_ready",
    payload: {
      handoffId: "hf-8",
      projectName: "dsh-workbench-v2",
      title: "改动包已备好",
      summaryLines: ["改动 4 个文件", "全部单测通过"],
      testSummary: "24/24 过关",
    },
  });
  assert.equal(ctrl.getState().mode, "card");
  ctrl.pushAway("hf:hf-8");
  assert.equal(ctrl.getState().mode, "hidden");
  assert.equal(ctrl.getState().count, 0);
});

test("manager enforces non-focusing Electron window flags, consumes live SSE, copies handoff pack, and submits decisions", async () => {
  // Spin up a real local HTTP server emitting SSE + serving handoff pack & approval endpoints
  const sseClients = new Set();
  const approvedPayloads = [];
  const ackedHandoffs = [];

  const server = http.createServer((req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    if (u.pathname === "/api/workbench-v2/events") {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      res.write("retry: 1000\n\n");
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }
    if (u.pathname === "/api/exoskeleton/workspaces/overview") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, needHumanByProject: [], pendingMemoryProposals: [], quietWindow: { currentlyActive: false } }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/policies") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, quietWindow: { enabled: false, allowImmediateKinds: ["outage"] } }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/handoff/ready") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, items: [] }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/handoff/pack") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, copyText: "# 改动交接包 · demo\n- src/a.mjs\n已脱敏" }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/mobile/approve" || u.pathname === "/api/exoskeleton/handoff/ack-ready") {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        const parsed = body ? JSON.parse(body) : {};
        if (u.pathname.endsWith("/approve")) approvedPayloads.push(parsed);
        else ackedHandoffs.push(parsed);
        res.writeHead(200, { "content-type": "application/json" });
        if (u.pathname.endsWith("/approve")) {
          res.end(JSON.stringify({ ok: true, status: "applied", resolved: true, matched: true }));
        } else {
          res.end(JSON.stringify({ ok: true }));
        }
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;

  // Mock Electron primitives recording exact calls
  const createdWindows = [];
  class FakeBrowserWindow {
    constructor(opts) {
      this.opts = opts;
      this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
      this.visible = Boolean(opts.show);
      this.destroyed = false;
      this.calls = { show: 0, focus: 0, showInactive: 0, hide: 0, alwaysOnTop: [] };
      this.sent = [];
      this._listeners = new Map();
      this.webContents = {
        once: (ev, fn) => {
          if (ev === "did-finish-load") setTimeout(() => fn(), 5);
        },
        send: (ch, data) => this.sent.push({ ch, data }),
      };
      createdWindows.push(this);
    }
    setAlwaysOnTop(flag, level) { this.calls.alwaysOnTop.push({ flag, level }); }
    setVisibleOnAllWorkspaces() {}
    on(ev, fn) { this._listeners.set(ev, fn); }
    loadFile() { return Promise.resolve(); }
    setBounds(b) { this.bounds = { ...b }; }
    show() { this.calls.show += 1; this.visible = true; }
    focus() { this.calls.focus += 1; }
    showInactive() { this.calls.showInactive += 1; this.visible = true; }
    hide() { this.calls.hide += 1; this.visible = false; }
    isVisible() { return this.visible; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.visible = false; }
  }

  const ipcHandlers = new Map();
  const fakeIpcMain = {
    handle: (ch, fn) => ipcHandlers.set(ch, fn),
    removeHandler: (ch) => ipcHandlers.delete(ch),
    on: () => {},
    removeAllListeners: () => {},
  };
  let clipboardText = "";
  const fakeClipboard = { writeText: (t) => { clipboardText = t; } };
  const fakeCoreManager = {
    getCoreOrigin: () => origin,
    fetchCoreJson: async (path, opts = {}) => {
      const resp = await fetch(`${origin}${path}`, {
        method: opts.method || "GET",
        headers: opts.body ? { "content-type": "application/json" } : {},
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
      const data = await resp.json().catch(() => ({}));
      return { ok: resp.ok, status: resp.status, data };
    },
  };

  const manager = createDecisionIslandManager({
    BrowserWindow: FakeBrowserWindow,
    clipboard: fakeClipboard,
    ipcMain: fakeIpcMain,
    nativeTheme: { shouldUseDarkColors: false },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
    coreManager: fakeCoreManager,
    openMainWindow: () => {},
  });

  try {
    await manager.start();
    // Wait briefly for SSE client to connect
    for (let i = 0; i < 40 && sseClients.size === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(sseClients.size, 1, "浮岛管理器应成功连上本机 SSE 事件流");
    assert.equal(createdWindows.length, 0, "无待处理事项时 0 像素不创建/不显示浮窗");

    const emitSse = (event, payload) => {
      const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
      for (const client of sseClients) client.write(frame);
    };

    // 1. Send noise over SSE -> still zero windows
    emitSse("heartbeat", { ts: Date.now() });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(createdWindows.length, 0, "99% 噪音事件不得弹出浮岛");

    // 2. Send task.handoff_ready over SSE -> non-focusing floating island pops up
    emitSse("task.handoff_ready", {
      handoffId: "HF-LIVE-1",
      projectName: "demo",
      title: "第一批改动完成",
      summaryLines: ["改了 3 个核心文件", "36/36 测试通过"],
      testSummary: "36/36 过关",
      workspaceDir: "C:/demo",
    });
    for (let i = 0; i < 40 && createdWindows.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(createdWindows.length, 1);
    const win = createdWindows[0];
    assert.equal(win.opts.focusable, false, "必须设置 focusable: false 绝不抢键盘焦点");
    assert.equal(win.opts.skipTaskbar, true, "必须设置 skipTaskbar: true");
    assert.equal(win.opts.alwaysOnTop, true, "必须置顶");
    assert.equal(win.opts.show, false, "构造时初始必须 show: false");
    assert.ok(win.calls.alwaysOnTop.some((x) => x.flag === true && x.level === "floating"), "必须使用 floating 置顶层");
    assert.equal(win.calls.show, 0, "绝不能调用会抢焦点的 win.show()");
    assert.equal(win.calls.focus, 0, "绝不能调用 win.focus()");
    assert.ok(win.calls.showInactive >= 1, "必须通过 win.showInactive() 展示");

    // 3. Click "复制改动包给外部 AI" via IPC -> copies redacted pack to clipboard
    const copyRes = await ipcHandlers.get("exo:island:copy-pack")(null, {
      cardId: "hf:HF-LIVE-1",
      workspaceDir: "C:/demo",
      projectName: "demo",
    });
    assert.equal(copyRes.ok, true);
    assert.ok(clipboardText.includes("# 改动交接包 · demo"));

    // 4. Send blocking decision over SSE and submit option via IPC
    emitSse("question.opened", {
      questionId: "Q-LIVE-2",
      projectName: "demo",
      topic: "发布确认",
      question: "是否启用新浮岛？",
      options: ["同意继续", "暂缓"],
    });
    for (let i = 0; i < 40 && manager.getState().count < 2; i += 1) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(manager.getState().count, 2);

    const chooseRes = await ipcHandlers.get("exo:island:choose")(null, {
      cardId: "q:Q-LIVE-2",
      subkind: "question",
      questionId: "Q-LIVE-2",
      choice: "同意继续",
    });
    assert.equal(chooseRes.ok, true);
    assert.equal(approvedPayloads.length, 1);
    assert.equal(approvedPayloads[0].questionId, "Q-LIVE-2");
    assert.equal(approvedPayloads[0].choice, "同意继续");

    // 5. Push away remaining handoff card -> queue empties -> window immediately hides back to 0px
    const pushRes = await ipcHandlers.get("exo:island:push-away")(null, {
      cardId: "hf:HF-LIVE-1",
      category: "batch_handoff_ready",
      handoffId: "HF-LIVE-1",
    });
    assert.equal(pushRes.mode, "hidden");
    assert.equal(pushRes.remaining, 0);
    assert.equal(win.visible, false, "全部清空后必须立刻 hide() 回归 0 像素");
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(ackedHandoffs.length, 1);
    assert.equal(ackedHandoffs[0].handoffId, "HF-LIVE-1");
  } finally {
    manager.dispose();
    for (const c of sseClients) {
      try { c.end(); } catch { /* ignore */ }
    }
    await new Promise((r) => server.close(r));
  }
});

test("A1 regression: manager & controller retain pending card on unmatched/conflict/error responses and unconfirmed mobile.approval events", async () => {
  const sseClients = new Set();
  let nextApproveResponse = { httpStatus: 404, body: { ok: false, status: "not_found", resolved: false, matched: false, message: "未找到待决单号" } };

  const server = http.createServer((req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    if (u.pathname === "/api/workbench-v2/events") {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" });
      res.write("retry: 1000\n\n");
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }
    if (u.pathname === "/api/exoskeleton/workspaces/overview") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, needHumanByProject: [], pendingMemoryProposals: [] }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/policies") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, quietWindow: { enabled: false } }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/handoff/ready") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, items: [] }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/mobile/approve") {
      req.resume();
      req.on("end", () => {
        res.writeHead(nextApproveResponse.httpStatus, { "content-type": "application/json" });
        res.end(JSON.stringify(nextApproveResponse.body));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;

  const ipcHandlers = new Map();
  class MinimalWin {
    constructor() {
      this.visible = false;
      this.destroyed = false;
      this.webContents = { once: () => {}, send: () => {} };
    }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    on() {}
    loadFile() { return Promise.resolve(); }
    setBounds() {}
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    isVisible() { return this.visible; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }

  const manager = createDecisionIslandManager({
    BrowserWindow: MinimalWin,
    clipboard: { writeText: () => {} },
    ipcMain: {
      handle: (ch, fn) => ipcHandlers.set(ch, fn),
      removeHandler: (ch) => ipcHandlers.delete(ch),
      on: () => {},
      removeAllListeners: () => {},
    },
    nativeTheme: { shouldUseDarkColors: false },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
    coreManager: {
      getCoreOrigin: () => origin,
      fetchCoreJson: async (path, opts = {}) => {
        const resp = await fetch(`${origin}${path}`, {
          method: opts.method || "GET",
          headers: opts.body ? { "content-type": "application/json" } : {},
          body: opts.body ? JSON.stringify(opts.body) : undefined,
        });
        const data = await resp.json().catch(() => ({}));
        return { ok: resp.ok, status: resp.status, data };
      },
    },
  });

  try {
    await manager.start();
    for (let i = 0; i < 40 && sseClients.size === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }

    const emitSse = (event, payload) => {
      const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
      for (const client of sseClients) client.write(frame);
    };

    emitSse("question.opened", {
      questionId: "review-q",
      projectName: "demo",
      topic: "审核确认",
      question: "是否放行当前方案？",
      options: ["同意", "拒绝"],
    });
    for (let i = 0; i < 40 && manager.getState().count === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(manager.getState().count, 1);

    // 1. Unmatched / conflict / kernel error / legacy unconfirmed 200 responses MUST keep the card
    const badResponses = [
      { httpStatus: 404, body: { ok: false, status: "not_found", resolved: false, matched: false, message: "未找到" } },
      { httpStatus: 409, body: { ok: false, status: "conflict", conflict: true, resolved: false, matched: true, message: "异答冲突" } },
      { httpStatus: 500, body: { ok: false, status: "error", resolved: false, matched: false, message: "内核异常" } },
      { httpStatus: 200, body: { ok: true, matched: false, resolved: false } },
      { httpStatus: 200, body: { ok: true } },
    ];
    for (const bad of badResponses) {
      nextApproveResponse = bad;
      const res = await ipcHandlers.get("exo:island:choose")(null, {
        cardId: "q:review-q",
        subkind: "question",
        questionId: "review-q",
        choice: "同意",
      });
      assert.equal(res.ok, false, `must reject response: ${JSON.stringify(bad)}`);
      assert.equal(manager.getState().count, 1, `card must remain after: ${JSON.stringify(bad)}`);
    }

    // 2. Unconfirmed / failed mobile.approval SSE events MUST NOT clear the card
    for (const badEv of [
      { questionId: "review-q", matched: false, resolved: false, status: "not_found" },
      { questionId: "review-q", conflict: true, resolved: false, status: "conflict" },
      { questionId: "review-q", ok: false, status: "error" },
      { questionId: "review-q" },
    ]) {
      emitSse("mobile.approval", badEv);
    }
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(manager.getState().count, 1, "unconfirmed mobile.approval SSE must never remove card");

    // 3. Authoritative idempotent 200 already_resolved cleanly removes the card
    nextApproveResponse = {
      httpStatus: 200,
      body: { ok: true, status: "already_resolved", resolved: true, matched: true, idempotent: true },
    };
    const okRes = await ipcHandlers.get("exo:island:choose")(null, {
      cardId: "q:review-q",
      subkind: "question",
      questionId: "review-q",
      choice: "同意",
    });
    assert.equal(okRes.ok, true);
    assert.equal(manager.getState().count, 0);
    assert.equal(manager.getState().mode, "hidden");
  } finally {
    manager.dispose();
    for (const c of sseClients) {
      try { c.end(); } catch { /* ignore */ }
    }
    await new Promise((r) => server.close(r));
  }
});

test("A1 in-process regression (GPT scenario): createDecisionIslandController + mountMobileHostRoutes protects review-q on unmatched, conflict, and kernel error", async () => {
  const controller = createDecisionIslandController({
    classifyPushCandidate,
    isResolutionEvent,
  });
  controller.ingestEvent({
    event: "question.opened",
    payload: {
      questionId: "review-q",
      projectName: "demo",
      topic: "双模型分歧定案",
      question: "选择方案 A 还是方案 B？",
      options: ["方案 A", "方案 B"],
    },
  });
  assert.equal(controller.getState().count, 1);

  let mode = "unmatched";
  const emitted = [];
  const webServer = createHttpWebServerAdapter();
  const routes = mountMobileHostRoutes(webServer, {
    disableHostProcessDiscovery: true,
    readJsonBody: async (req) => req.body || {},
    sendJson: (res, status, data) => {
      res.statusCode = status;
      res.body = data;
      res.writableEnded = true;
    },
    emitEvent: (event, payload) => {
      emitted.push({ event, payload });
      controller.ingestEvent({ event, payload });
    },
    resolveQuestionAcrossWorkspaces: async ({ questionId, answer }) => {
      if (mode === "unmatched") {
        return { resolved: false, questionId, answer };
      }
      if (mode === "conflict") {
        return {
          resolved: false,
          conflict: true,
          reason: "already_resolved_different_answer",
          questionId,
          answer,
          existingAnswer: "方案 B",
          hint: "该事项已有不同裁决",
        };
      }
      if (mode === "error") {
        throw new Error("simulated kernel failure");
      }
      if (mode === "idempotent") {
        return {
          resolved: true,
          idempotent: true,
          alreadyResolved: true,
          questionId,
          answer,
        };
      }
      return {
        resolved: true,
        questionId,
        answer,
      };
    },
  });

  async function postApprove(choice) {
    const req = {
      method: "POST",
      url: "/api/exoskeleton/mobile/approve",
      headers: { host: "127.0.0.1" },
      socket: { remoteAddress: "127.0.0.1" },
      body: { questionId: "review-q", choice, actor: "human:desktop-island" },
    };
    const res = { statusCode: 200, writableEnded: false, body: null, setHeader() {}, end() {} };
    await webServer.dispatch(req, res);
    return { status: res.statusCode, data: res.body };
  }

  try {
    // 1. GPT repro: unmatched kernel result -> HTTP 404, ok=false, matched=false, no mobile.approval broadcast, card stays at 1
    mode = "unmatched";
    const rUnmatched = await postApprove("方案 A");
    assert.equal(rUnmatched.status, 404);
    assert.equal(rUnmatched.data?.ok, false);
    assert.equal(rUnmatched.data?.matched, false);
    assert.equal(rUnmatched.data?.resolved, false);
    assert.equal(rUnmatched.data?.status, "not_found");
    assert.equal(emitted.some((e) => e.event === "mobile.approval"), false, "unmatched approval must never emit mobile.approval");
    assert.equal(controller.getState().count, 1, "unmatched approval must keep review-q card in island");

    // 2. Different-answer conflict -> HTTP 409, card stays at 1
    mode = "conflict";
    const rConflict = await postApprove("方案 A");
    assert.equal(rConflict.status, 409);
    assert.equal(rConflict.data?.ok, false);
    assert.equal(rConflict.data?.status, "conflict");
    assert.equal(rConflict.data?.resolved, false);
    assert.equal(controller.getState().count, 1, "conflict must keep review-q card in island");

    // 3. Kernel exception -> HTTP 500 status=error (never disguised as not_found), card stays at 1
    mode = "error";
    const rErr = await postApprove("方案 A");
    assert.equal(rErr.status, 500);
    assert.equal(rErr.data?.ok, false);
    assert.equal(rErr.data?.status, "error");
    assert.equal(rErr.data?.resolved, false);
    assert.equal(controller.getState().count, 1, "kernel error must keep review-q card in island");

    // 4. Same-answer idempotent receipt -> HTTP 200 already_resolved, resolved=true, matched=true
    mode = "idempotent";
    const rIdem = await postApprove("方案 A");
    assert.equal(rIdem.status, 200);
    assert.equal(rIdem.data?.ok, true);
    assert.equal(rIdem.data?.status, "already_resolved");
    assert.equal(rIdem.data?.resolved, true);
    assert.equal(rIdem.data?.matched, true);

    // 5. Authoritative applied resolution -> HTTP 200 applied, emits confirmed mobile.approval -> card clears to 0
    mode = "applied";
    const rApplied = await postApprove("方案 A");
    assert.equal(rApplied.status, 200);
    assert.equal(rApplied.data?.ok, true);
    assert.equal(rApplied.data?.status, "applied");
    assert.equal(rApplied.data?.resolved, true);
    assert.equal(rApplied.data?.matched, true);
    assert.equal(emitted.some((e) => e.event === "mobile.approval" && e.payload?.resolved === true && e.payload?.matched === true), true);
    assert.equal(controller.getState().count, 0);
    assert.equal(controller.getState().mode, "hidden");
  } finally {
    routes.dispose();
  }
});

test("D5 regression 1: dual-model review_conflict resolves via /api/exoskeleton/review-compares/:compareId/resolve with { choice, note, workspaceDir }", async () => {
  assert.equal(normalizeReviewCompareChoice("选方案 A").choice, "adopt_a");
  assert.equal(normalizeReviewCompareChoice("选方案 B").choice, "adopt_b");
  assert.equal(normalizeReviewCompareChoice("折中合并").choice, "merge_compromise");
  assert.equal(normalizeReviewCompareChoice("adopt_b").choice, "adopt_b");

  const resolvedCalls = [];
  const wrongApproveCalls = [];
  const sseClients = new Set();

  const server = http.createServer((req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    if (u.pathname === "/api/workbench-v2/events") {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" });
      res.write("retry: 1000\n\n");
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }
    if (u.pathname === "/api/exoskeleton/workspaces/overview") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, needHumanByProject: [], pendingMemoryProposals: [] }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/policies") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, quietWindow: { enabled: false } }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/handoff/ready") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, items: [] }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/mobile/approve") {
      wrongApproveCalls.push(u.pathname);
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, status: "not_found" }));
      return;
    }
    const m = /^\/api\/exoskeleton\/review-compares\/([^/]+)\/resolve$/.exec(u.pathname);
    if (m && req.method === "POST") {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        const parsed = body ? JSON.parse(body) : {};
        resolvedCalls.push({ compareId: decodeURIComponent(m[1]), body: parsed });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          compareId: decodeURIComponent(m[1]),
          alreadyResolved: false,
          pendingCount: 0,
          resolution: { choice: parsed.choice, note: parsed.note || "" },
        }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const ipcHandlers = new Map();
  class MinimalWin {
    constructor() { this.visible = false; this.destroyed = false; this.webContents = { once: () => {}, send: () => {} }; }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    on() {}
    loadFile() { return Promise.resolve(); }
    setBounds() {}
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    isVisible() { return this.visible; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }

  const manager = createDecisionIslandManager({
    BrowserWindow: MinimalWin,
    clipboard: { writeText: () => {} },
    ipcMain: {
      handle: (ch, fn) => ipcHandlers.set(ch, fn),
      removeHandler: (ch) => ipcHandlers.delete(ch),
      on: () => {},
      removeAllListeners: () => {},
    },
    nativeTheme: { shouldUseDarkColors: false },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
    coreManager: {
      getCoreOrigin: () => origin,
      fetchCoreJson: async (path, opts = {}) => {
        const resp = await fetch(`${origin}${path}`, {
          method: opts.method || "GET",
          headers: opts.body ? { "content-type": "application/json" } : {},
          body: opts.body ? JSON.stringify(opts.body) : undefined,
        });
        const data = await resp.json().catch(() => ({}));
        return { ok: resp.ok, status: resp.status, data };
      },
    },
  });

  try {
    await manager.start();
    for (let i = 0; i < 40 && sseClients.size === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    for (const c of sseClients) {
      c.write(`event: review.compared\ndata: ${JSON.stringify({
        compareId: "cmp-99",
        topic: "路由策略分歧",
        workspaceDir: "C:/repo/demo",
        needsHumanDecision: true,
        conflicts: [{ summary: "A 主张缓存，B 主张直连" }],
      })}\n\n`);
    }
    for (let i = 0; i < 40 && manager.getState().count === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(manager.getState().count, 1);
    assert.equal(manager.getState().items[0].subkind, "review_conflict");

    const res = await ipcHandlers.get("exo:island:choose")(null, {
      cardId: "rc:cmp-99",
      subkind: "review_conflict",
      compareId: "cmp-99",
      workspaceDir: "C:/repo/demo",
      choice: "选方案 A",
    });
    assert.equal(res.ok, true);
    assert.equal(res.choice, "adopt_a");
    assert.equal(wrongApproveCalls.length, 0, "review_conflict must never hit /api/exoskeleton/mobile/approve");
    assert.equal(resolvedCalls.length, 1);
    assert.equal(resolvedCalls[0].compareId, "cmp-99");
    assert.equal(resolvedCalls[0].body.choice, "adopt_a");
    assert.equal(resolvedCalls[0].body.note, "选方案 A");
    assert.equal(resolvedCalls[0].body.workspaceDir, "C:/repo/demo");
    assert.equal(manager.getState().count, 0);
    assert.equal(manager.getState().mode, "hidden");
  } finally {
    manager.dispose();
    for (const c of sseClients) { try { c.end(); } catch {} }
    await new Promise((r) => server.close(r));
  }
});

test("D5 regression 2: last batch_handoff_ready card clears & hides when readyItems snapshot becomes empty, while fetch failure preserves it", () => {
  const notifications = [];
  const ctrl = createDecisionIslandController({
    onChange: (st) => notifications.push(st),
  });

  ctrl.ingestEvent({
    event: "task.handoff_ready",
    payload: {
      handoffId: "hf-last",
      projectName: "demo",
      title: "最后一张交接卡",
      summaryLines: ["全部改动完成"],
    },
  });
  assert.equal(ctrl.getState().count, 1);
  assert.equal(ctrl.getState().mode, "card");

  // Failed ready fetch (`readyLoaded: false`) must NOT mistakenly wipe the local card
  ctrl.syncFromSnapshots({
    overview: { needHumanByProject: [], pendingMemoryProposals: [] },
    readyItems: null,
    overviewLoaded: true,
    readyLoaded: false,
  });
  assert.equal(ctrl.getState().count, 1);
  assert.equal(ctrl.getState().mode, "card");

  // Authoritative empty snapshot (`readyItems: []`) MUST clear the last handoff card and hide the island
  ctrl.syncFromSnapshots({
    overview: { needHumanByProject: [], pendingMemoryProposals: [] },
    readyItems: [],
  });
  assert.equal(ctrl.getState().count, 0, "last handoff card must be cleared when snapshot returns []");
  assert.equal(ctrl.getState().mode, "hidden", "island must transition to hidden once last handoff card clears");
  assert.equal(notifications[notifications.length - 1]?.mode, "hidden");
});

test("D5 regression 3: SSE reconnect dynamically resolves updated coreOrigin and immediately backfills missed questions/compares/handoffs", async () => {
  const sseClients1 = new Set();
  const sseClients2 = new Set();
  let backfillRequestedOnServer2 = 0;

  const server1 = http.createServer((req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    if (u.pathname === "/api/workbench-v2/events") {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" });
      res.write("retry: 1000\n\n");
      sseClients1.add(res);
      req.on("close", () => sseClients1.delete(res));
      return;
    }
    if (u.pathname === "/api/exoskeleton/workspaces/overview") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, needHumanByProject: [], pendingMemoryProposals: [] }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/policies") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, quietWindow: { enabled: false } }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/handoff/ready") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, items: [] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const server2 = http.createServer((req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    if (u.pathname === "/api/workbench-v2/events") {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" });
      res.write("retry: 1000\n\n");
      sseClients2.add(res);
      req.on("close", () => sseClients2.delete(res));
      return;
    }
    if (u.pathname === "/api/exoskeleton/workspaces/overview") {
      backfillRequestedOnServer2 += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        ok: true,
        needHumanByProject: [
          {
            projectName: "demo",
            workspaceDir: "C:/demo",
            questions: [{ questionId: "q-missed", topic: "断线期间漏卡", question: "重连后应立刻补拉出现", options: ["同意", "拒绝"] }],
            reviewConflicts: [{ compareId: "rc-missed", topic: "断线期间分歧", needsHumanDecision: true, conflicts: [{ summary: "冲突 1" }] }],
          },
        ],
        pendingMemoryProposals: [],
      }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/policies") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, quietWindow: { enabled: false } }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/handoff/ready") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        ok: true,
        items: [{ handoffId: "hf-missed", projectName: "demo", title: "断线期间完工卡", summaryLines: ["已就绪"] }],
      }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => server1.listen(0, "127.0.0.1", r));
  await new Promise((r) => server2.listen(0, "127.0.0.1", r));
  const origin1 = `http://127.0.0.1:${server1.address().port}`;
  const origin2 = `http://127.0.0.1:${server2.address().port}`;

  let activeOrigin = origin1;
  let ensureCalls = 0;
  let switchedTo2 = false;

  class MinimalWin {
    constructor() { this.visible = false; this.destroyed = false; this.webContents = { once: () => {}, send: () => {} }; }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    on() {}
    loadFile() { return Promise.resolve(); }
    setBounds() {}
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    isVisible() { return this.visible; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }

  const manager = createDecisionIslandManager({
    BrowserWindow: MinimalWin,
    clipboard: { writeText: () => {} },
    ipcMain: { handle: () => {}, removeHandler: () => {}, on: () => {}, removeAllListeners: () => {} },
    nativeTheme: { shouldUseDarkColors: false },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
    reconnectBaseDelayMs: 40,
    coreManager: {
      getCoreOrigin: () => activeOrigin,
      ensureCoreStarted: async () => {
        ensureCalls += 1;
        if (switchedTo2) activeOrigin = origin2;
        return { ok: true, origin: activeOrigin };
      },
      fetchCoreJson: async (path, opts = {}) => {
        const resp = await fetch(`${activeOrigin}${path}`, {
          method: opts.method || "GET",
          headers: opts.body ? { "content-type": "application/json" } : {},
          body: opts.body ? JSON.stringify(opts.body) : undefined,
        });
        const data = await resp.json().catch(() => ({}));
        return { ok: resp.ok, status: resp.status, data };
      },
    },
  });

  try {
    await manager.start();
    for (let i = 0; i < 40 && sseClients1.size === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(sseClients1.size, 1, "should initially connect SSE to origin1");
    assert.equal(manager.getState().count, 0);

    // Simulate core restarting on a new port (origin2) and dropping old server1 SSE
    switchedTo2 = true;
    for (const c of sseClients1) c.end();
    await new Promise((r) => server1.close(r));

    for (let i = 0; i < 80 && (sseClients2.size === 0 || manager.getState().count < 3); i += 1) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(ensureCalls >= 1, "reconnect must refresh coreOrigin dynamically via ensureCoreStarted/getCoreOrigin");
    assert.equal(sseClients2.size, 1, "SSE must reconnect to the new coreOrigin (origin2)");
    assert.ok(backfillRequestedOnServer2 >= 1, "SSE reconnect must immediately backfill snapshots");
    const ids = manager.getState().items.map((x) => x.id).sort();
    assert.deepEqual(ids, ["hf:hf-missed", "q:q-missed", "rc:rc-missed"], "all missed questions/compares/handoffs must be backfilled after reconnect");
    assert.equal(manager.getState().mode, "card");
  } finally {
    manager.dispose();
    for (const c of sseClients1) { try { c.end(); } catch {} }
    for (const c of sseClients2) { try { c.end(); } catch {} }
    try { await new Promise((r) => server1.close(r)); } catch {}
    await new Promise((r) => server2.close(r));
  }
});

test("Real-time decision state: decision.superseded SSE dismisses card immediately and prevents backfill resurrection", () => {
  const ctrl = createDecisionIslandController({
    classifyPushCandidate,
    isResolutionEvent,
  });

  ctrl.ingestEvent({
    event: "question.opened",
    payload: {
      questionId: "Q-LIVE-SUP",
      projectName: "demo",
      workspaceDir: "C:/repo/demo",
      ownerHostId: "antigravity",
      ownerSessionId: "ag-1",
      topic: "确认继续方式",
      question: "是否直接继续下一步？",
      options: ["继续", "暂停"],
    },
  });
  assert.equal(ctrl.getState().count, 1);
  assert.equal(ctrl.getState().mode, "card");
  assert.equal(ctrl.getState().items[0].ownerHostId, "antigravity");
  assert.equal(ctrl.getState().items[0].ownerSessionId, "ag-1");

  // User replies directly in original session -> server broadcasts decision.superseded
  const res = ctrl.ingestEvent({
    event: "decision.superseded",
    payload: {
      ids: ["q:Q-LIVE-SUP", "Q-LIVE-SUP"],
      cardIds: ["q:Q-LIVE-SUP"],
      questionIds: ["Q-LIVE-SUP"],
      hostId: "antigravity",
      sessionId: "ag-1",
      reason: "user_replied_in_session",
    },
  });
  assert.equal(res.action, "resolved_removed");
  assert.equal(ctrl.getState().count, 0);
  assert.equal(ctrl.getState().mode, "hidden");

  // Stale overview snapshot backfill MUST NOT resurrect the superseded card
  ctrl.syncFromSnapshots({
    overview: {
      needHumanByProject: [{
        projectName: "demo",
        workspaceDir: "C:/repo/demo",
        questions: [{ questionId: "Q-LIVE-SUP", topic: "确认继续方式", question: "是否直接继续下一步？", options: ["继续", "暂停"] }],
        reviewConflicts: [],
      }],
      pendingMemoryProposals: [],
    },
    readyItems: [],
  });
  assert.equal(ctrl.getState().count, 0, "superseded blocking card must not resurrect on snapshot backfill");
  assert.equal(ctrl.getState().mode, "hidden");
});

test("Real-time decision state: manager polls live-check ONLY while blocking cards exist, auto-dismisses on native reply, and stops polling at 0 blocking cards", async () => {
  const sseClients = new Set();
  const liveCheckRequests = [];
  let shouldSupersede = false;

  const server = http.createServer((req, res) => {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    if (u.pathname === "/api/workbench-v2/events") {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" });
      res.write("retry: 1000\n\n");
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }
    if (u.pathname === "/api/exoskeleton/workspaces/overview") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, needHumanByProject: [], pendingMemoryProposals: [] }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/policies") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, quietWindow: { enabled: false } }));
      return;
    }
    if (u.pathname === "/api/exoskeleton/handoff/ready") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, items: [] }));
      return;
    }
    if (u.pathname === "/api/workbench-v2/decisions/live-check" && req.method === "POST") {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        const parsed = body ? JSON.parse(body) : {};
        liveCheckRequests.push(parsed);
        const cards = Array.isArray(parsed.cards) ? parsed.cards : [];
        const supersededIds = shouldSupersede ? cards.map((c) => c.id) : [];
        const activeIds = shouldSupersede ? [] : cards.map((c) => c.id);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, supersededIds, activeIds }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;

  class MinimalWin {
    constructor() { this.visible = false; this.destroyed = false; this.webContents = { once: () => {}, send: () => {} }; }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    on() {}
    loadFile() { return Promise.resolve(); }
    setBounds() {}
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    isVisible() { return this.visible; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }

  const manager = createDecisionIslandManager({
    BrowserWindow: MinimalWin,
    clipboard: { writeText: () => {} },
    ipcMain: { handle: () => {}, removeHandler: () => {}, on: () => {}, removeAllListeners: () => {} },
    nativeTheme: { shouldUseDarkColors: false },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
    liveCheckIntervalMs: 35,
    coreManager: {
      getCoreOrigin: () => origin,
      fetchCoreJson: async (path, opts = {}) => {
        const resp = await fetch(`${origin}${path}`, {
          method: opts.method || "GET",
          headers: opts.body ? { "content-type": "application/json" } : {},
          body: opts.body ? JSON.stringify(opts.body) : undefined,
        });
        const data = await resp.json().catch(() => ({}));
        return { ok: resp.ok, status: resp.status, data };
      },
    },
  });

  try {
    await manager.start();
    for (let i = 0; i < 40 && sseClients.size === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 15));
    }
    const emitSse = (event, payload) => {
      const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
      for (const client of sseClients) client.write(frame);
    };

    // 1. With 0 cards -> zero polling!
    assert.equal(manager.isLiveCheckRunning(), false);
    await new Promise((r) => setTimeout(r, 110));
    assert.equal(liveCheckRequests.length, 0, "0 blocking cards MUST produce 0 live-check requests");

    // 2. With only a batch_handoff_ready card (non-blocking) -> still zero polling!
    emitSse("task.handoff_ready", {
      handoffId: "HF-ONLY",
      projectName: "demo",
      title: "阶段完工",
      summaryLines: ["无需轮询"],
    });
    for (let i = 0; i < 30 && manager.getState().count === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(manager.isLiveCheckRunning(), false, "non-blocking handoff card must not start live-check polling");
    await new Promise((r) => setTimeout(r, 110));
    assert.equal(liveCheckRequests.length, 0, "batch_handoff_ready alone MUST produce 0 live-check requests");

    // 3. Open a blocking_decision card -> live-check starts polling
    emitSse("question.opened", {
      questionId: "Q-NATIVE-1",
      projectName: "demo",
      workspaceDir: "C:/repo/demo",
      ownerHostId: "antigravity",
      ownerSessionId: "ag-native-1",
      topic: "原生回复测试",
      question: "继续当前改动？",
      options: ["继续", "取消"],
    });
    for (let i = 0; i < 40 && liveCheckRequests.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(manager.isLiveCheckRunning(), true, "live-check timer must run while blocking card exists");
    assert.ok(liveCheckRequests.length >= 1, "should have polled /api/workbench-v2/decisions/live-check");
    assert.equal(liveCheckRequests[0].cards.length, 1);
    assert.equal(liveCheckRequests[0].cards[0].id, "q:Q-NATIVE-1");
    assert.equal(manager.getState().items.some((x) => x.id === "q:Q-NATIVE-1"), true);

    // 4. Simulate user directly replying inside native UI -> live-check returns supersededIds
    shouldSupersede = true;
    for (let i = 0; i < 40 && manager.getState().items.some((x) => x.id === "q:Q-NATIVE-1"); i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(manager.getState().items.some((x) => x.id === "q:Q-NATIVE-1"), false, "superseded blocking card must auto-dismiss");
    assert.equal(manager.getState().items.some((x) => x.id === "hf:HF-ONLY"), true, "non-blocking handoff card stays untouched");
    assert.equal(manager.isLiveCheckRunning(), false, "live-check timer MUST stop immediately once blocking count drops to 0");

    // 5. Confirm zero further polling once blocking count is 0
    const countAfterStop = liveCheckRequests.length;
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(liveCheckRequests.length, countAfterStop, "must issue 0 further live-check polls after blocking cards clear");
  } finally {
    manager.dispose();
    for (const c of sseClients) { try { c.end(); } catch {} }
    await new Promise((r) => server.close(r));
  }
});
