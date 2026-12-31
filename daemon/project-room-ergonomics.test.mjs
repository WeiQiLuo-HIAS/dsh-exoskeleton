// Unit regression tests for low-friction project-room `to` addressing, ambiguity candidates,
// directory-incomplete refusal, anti-broadcast guard, soft unconfirmed warning, and exact requestId idempotency.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProjectRoom } from "./project-room.mjs";
import { keyOf } from "./project-room-feed.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const now = () => new Date().toISOString();

function createFixture({ extraCodex = false, codexDirIncomplete = false } = {}) {
  const exoHome = mkdtempSync(join(tmpdir(), "exo-room-ergo-"));
  const wsDir = join(exoHome, "demo-project");
  mkdirSync(wsDir, { recursive: true });

  const agSid = randomUUID();
  const cxSid1 = randomUUID();
  const cxSid2 = randomUUID();
  const ids = {
    ag: keyOf("antigravity", agSid),
    cx1: keyOf("codex", cxSid1),
    cx2: keyOf("codex", cxSid2),
  };

  const timelineEvents = [
    {
      id: randomUUID(),
      actor: "antigravity",
      kind: "sync",
      recordedAt: now(),
      data: { protocol: "exo.project-team.v1", participantSessionId: agSid, team: { action: "discuss", note: "AG就位" } },
    },
    {
      id: randomUUID(),
      actor: "codex",
      kind: "sync",
      recordedAt: now(),
      data: { protocol: "exo.project-team.v1", participantSessionId: cxSid1, team: { action: "discuss", note: "Codex1就位" } },
    },
    ...(extraCodex ? [{
      id: randomUUID(),
      actor: "codex",
      kind: "sync",
      recordedAt: now(),
      data: { protocol: "exo.project-team.v1", participantSessionId: cxSid2, team: { action: "discuss", note: "Codex2就位" } },
    }] : []),
  ];

  const codexSent = [];
  const relay = mountSessionRelayRoutes(
    { register: () => () => {} },
    { exoHome, allowWake: () => ({ allowed: false }), getAntigravityApi: () => null, codexReturnEnabled: false },
  );
  const catalog = [
    { id: agSid, hostId: "antigravity", workspaceDir: wsDir, title: "反重力主控", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    { id: cxSid1, hostId: "codex", workspaceDir: wsDir, title: "Codex一号", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    ...(extraCodex ? [{ id: cxSid2, hostId: "codex", workspaceDir: wsDir, title: "Codex二号", updatedAt: now(), runState: "RUN_STATE_RUNNING" }] : []),
  ];

  const relayFacade = {
    listAllSessions: async ({ hostId }) => ({ ok: true, directoryComplete: true, sessions: catalog.filter((x) => x.hostId === hostId) }),
    roomLetters: (ws) => relay.roomLetters(ws),
    getFullDelivery: (args) => relay.getFullDelivery(args),
    ackDelivery: (args) => relay.ackDelivery(args),
    sendToSession: async (args) => relay.sendToSession({ ...args, wake: "queue" }),
  };
  const codexFacade = {
    entryAvailable: true,
    listCodexMobile: async () => ({
      ok: !codexDirIncomplete,
      directoryComplete: !codexDirIncomplete,
      ...(codexDirIncomplete ? { error: "Codex 目录暂不可用" } : {}),
      sessions: codexDirIncomplete ? [] : catalog.filter((x) => x.hostId === "codex"),
    }),
    deliverCodexRoom: async (payload) => {
      codexSent.push(structuredClone(payload));
      return {
        ok: true,
        hostId: "codex",
        sessionId: payload.sessionId,
        workspaceDir: wsDir,
        deliveryId: "SD-cx-" + randomBytes(4).toString("hex"),
        wakeState: "inserted",
        deliveryStatus: "inserted",
        completed: false,
      };
    },
    markCodexRoomConsumed: () => ({ updated: 0, deliveryIds: [] }),
  };

  const group = createProjectRoom({
    exoHome,
    workspaces: () => ({ workspaces: [{ workspaceDir: wsDir, name: "去官僚测试项目", isActive: true }] }),
    getRelay: () => relayFacade,
    getCodex: () => codexFacade,
    allowed: () => true,
    scriptPath: join(exoHome, "exo-room.mjs"),
    resolveProject: async (workspaceDir) => ({
      workspaceDir,
      ok: true,
      kernel: {
        getState: () => ({ workspaceDir, blueprint: { nodes: [] } }),
        getChassis: () => ({
          timeline: {
            readAll: () => structuredClone(timelineEvents),
            append: (e) => timelineEvents.push(structuredClone({ ...e, id: randomUUID(), recordedAt: now() })),
          },
        }),
      },
    }),
  });

  return {
    group,
    wsDir,
    agSid,
    cxSid1,
    cxSid2,
    ids,
    codexSent,
    cleanup: () => {
      try { rmSync(exoHome, { recursive: true, force: true }); } catch {}
    },
  };
}

test("room `to` addresses unique peer by name, warns softly on unconfirmed repeat, rejects broadcast & unknown, and preserves exact requestId semantics", async () => {
  const fx = createFixture();
  try {
    // 1. Unique name addressing works in 1 step without address.ref or prior align
    const first = await fx.group.run({
      action: "send",
      workspaceDir: fx.wsDir,
      actor: "antigravity",
      sessionId: fx.agSid,
      to: "Codex",
      text: "继续",
      requestId: "req-same-text-1",
      waitForDeliveries: true,
    });
    assert.equal(first.ok, true);
    assert.equal(first.message.targets.length, 1);
    assert.equal(first.message.targets[0].id, fx.ids.cx1);
    assert.equal(fx.codexSent.length, 1);

    // 2. Sending the exact same text "继续" again with a new requestId creates a second distinct message
    //    AND does NOT hard-block on unconfirmed previous mention (only emits soft unconfirmedWarning)
    const second = await fx.group.run({
      action: "send",
      workspaceDir: fx.wsDir,
      actor: "antigravity",
      sessionId: fx.agSid,
      to: "Codex",
      text: "继续",
      requestId: "req-same-text-2",
      waitForDeliveries: true,
    });
    assert.equal(second.ok, true);
    assert.notEqual(second.message.id, first.message.id);
    assert.ok(Array.isArray(second.unconfirmedWarning) && second.unconfirmedWarning.length === 1);
    assert.equal(second.unconfirmedWarning[0].previousMessageId, first.message.id);
    assert.equal(fx.codexSent.length, 2);

    // 3. Retrying with the exact same requestId replays cleanly without duplicating delivery
    const replay = await fx.group.run({
      action: "send",
      workspaceDir: fx.wsDir,
      actor: "antigravity",
      sessionId: fx.agSid,
      to: "Codex",
      text: "继续",
      requestId: "req-same-text-2",
      waitForDeliveries: true,
    });
    assert.equal(replay.ok, true);
    assert.equal(replay.replay, true);
    assert.equal(replay.message.id, second.message.id);
    assert.equal(fx.codexSent.length, 2);

    // 3b. Reusing the same requestId while changing `keepWorking` must be rejected (never silently replayed)
    const changedKeep = await fx.group.run({
      action: "send",
      workspaceDir: fx.wsDir,
      actor: "antigravity",
      sessionId: fx.agSid,
      to: "Codex",
      text: "继续",
      keepWorking: true,
      requestId: "req-same-text-2",
      waitForDeliveries: true,
    });
    assert.equal(changedKeep.ok, false);
    assert.match(changedKeep.error, /同一请求号已用于其他内容/);

    // 3c. Partial name fragment (e.g. "Cod") must NOT auto-guess; returns 409 + candidates
    const partial = await fx.group.run({
      action: "send",
      workspaceDir: fx.wsDir,
      actor: "antigravity",
      sessionId: fx.agSid,
      to: "Cod",
      text: "片段不应静默命中",
      requestId: "req-partial-1",
    });
    assert.equal(partial.ok, false);
    assert.equal(partial.status, 409);
    assert.ok(Array.isArray(partial.candidates) && partial.candidates.some((c) => c.id === fx.ids.cx1));
    assert.equal(fx.codexSent.length, 2);

    // 4. Broadcast keyword in `to` is blocked with 403 (cannot impersonate owner broadcast)
    const broad = await fx.group.run({
      action: "send",
      workspaceDir: fx.wsDir,
      actor: "antigravity",
      sessionId: fx.agSid,
      to: "@全员",
      text: "不应群发",
      requestId: "req-broad-1",
    });
    assert.equal(broad.ok, false);
    assert.equal(broad.status, 403);
    assert.equal(fx.codexSent.length, 2);

    // 5. Missing/non-existent peer returns 409 + candidates and never falls back to broadcast
    const missing = await fx.group.run({
      action: "send",
      workspaceDir: fx.wsDir,
      actor: "antigravity",
      sessionId: fx.agSid,
      to: "已退群的小王",
      text: "找不到的同伴",
      requestId: "req-missing-1",
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.status, 409);
    assert.equal(missing.reason, "recipient_not_found");
    assert.ok(Array.isArray(missing.candidates) && missing.candidates.some((c) => c.id === fx.ids.cx1));
    assert.equal(fx.codexSent.length, 2);
  } finally {
    fx.cleanup();
  }
});

test("room `to` rejects ambiguous duplicate names with candidates and succeeds when disambiguated by member ID", async () => {
  const fx = createFixture({ extraCodex: true });
  try {
    const amb = await fx.group.run({
      action: "send",
      workspaceDir: fx.wsDir,
      actor: "antigravity",
      sessionId: fx.agSid,
      to: "Codex",
      text: "请问哪位看下",
      requestId: "req-amb-1",
    });
    assert.equal(amb.ok, false);
    assert.equal(amb.status, 409);
    assert.equal(amb.reason, "ambiguous_recipient");
    assert.equal(amb.candidates.length, 2);
    assert.equal(fx.codexSent.length, 0);

    const exact = await fx.group.run({
      action: "send",
      workspaceDir: fx.wsDir,
      actor: "antigravity",
      sessionId: fx.agSid,
      to: fx.ids.cx2,
      text: "请二号看下",
      requestId: "req-amb-2",
      waitForDeliveries: true,
    });
    assert.equal(exact.ok, true);
    assert.equal(exact.message.targets.length, 1);
    assert.equal(exact.message.targets[0].id, fx.ids.cx2);
    assert.equal(fx.codexSent.length, 1);
  } finally {
    fx.cleanup();
  }
});

test("room `to` refuses guessing by name when host directory is incomplete", async () => {
  const fx = createFixture({ codexDirIncomplete: true });
  try {
    const inc = await fx.group.run({
      action: "send",
      workspaceDir: fx.wsDir,
      actor: "antigravity",
      sessionId: fx.agSid,
      to: "Codex",
      text: "目录不全不应瞎猜",
      requestId: "req-inc-1",
    });
    assert.equal(inc.ok, false);
    assert.equal(inc.status, 409);
    assert.equal(inc.reason, "directory_incomplete");
    assert.equal(fx.codexSent.length, 0);
  } finally {
    fx.cleanup();
  }
});
