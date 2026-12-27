// Exercise the JSON-RPC and REST handlers in memory. No socket, native receiver or live client.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { mountMcpHttpRoutes } from "./mcp-http-routes.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { createOrganDispatcher } from "./server-organ-dispatcher.mjs";
import { readJsonBody, sendJson } from "./server-helpers.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const io = { readJsonBody, sendJson };

function fixture() {
  const routes = new Map();
  const web = {
    register({ path, handler }) {
      routes.set(path, handler);
      return () => routes.delete(path);
    },
    dispatch(req, res) {
      return routes.get(req.url.split("?")[0])(req, res);
    },
  };
  const mcp = mountMcpHttpRoutes(web, io);
  const bus = async args => {
    let response;
    const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "exo_bus", arguments: args } };
    await web.dispatch({ method: "POST", url: "/api/exoskeleton/mcp", body }, {
      setHeader() {}, end(text) { response = JSON.parse(text); },
    });
    assert.equal(response.error, undefined);
    return response.result;
  };
  return { bus, web, mcp };
}

test("HTTP MCP retains original project, recipient, sender and receipt filters across the relay", async () => {
  const base = await realpath(tmpdir());
  const home = await mkdtemp(join(base, "exo-bridge-"));
  const a = join(home, "样本 甲"), b = join(home, "样本 乙");
  const { web, bus, mcp } = fixture();
  const relay = mountSessionRelayRoutes(web, { ...io, exoHome: home, codexReturnEnabled: false });
  const sender = randomUUID(), target = randomUUID();
  try {
    await Promise.all([mkdir(a), mkdir(b)]);
    const send = { op: "send_session", mode: "existing", wake: "queue", workspaceDir: a,
      targetHostId: "antigravity", targetSessionId: target, fromHost: "codex", fromSessionId: sender,
      message: "仅供甲核对", idempotencyKey: "original-1" };
    const sent = await bus(send);
    const { deliveryId, ackStatus, delivery } = sent.structuredContent;
    assert.ok(deliveryId && !sent.isError);
    assert.ok(sent.content[0].text.includes(deliveryId));
    assert.equal(ackStatus, "unacked");
    assert.equal(delivery.fromSessionId, sender);
    assert.equal(delivery.targetSessionId, target);
    const status = { op: "session_status", deliveryId, targetHostId: "antigravity", targetSessionId: target, workspaceDir: a };
    assert.equal((await bus(status)).structuredContent.delivery.deliveryId, deliveryId);
    for (const change of [{ targetSessionId: sender }, { targetHostId: "codex" }, { workspaceDir: b },
      { deliveryId: "SD-synthetic-missing" }, { conversationId: sender }]) {
      const failed = await bus({ ...status, ...change });
      assert.equal(failed.isError, true);
      assert.equal(failed.structuredContent.ok, false);
    }
    const read = { op: "read_delivery", workspaceDir: a, forHost: "antigravity", forSessionId: target, includeAcked: false };
    const ids = async filter => (await bus({ ...read, ...filter })).structuredContent.pointers.map(d => d.deliveryId);
    assert.deepEqual(await ids(), [deliveryId]);
    assert.deepEqual(await ids({ forSessionId: sender }), []);
    assert.deepEqual(await ids({ forHost: "codex", forSessionId: sender }), [deliveryId]);
    assert.deepEqual(await ids({ workspaceDir: b }), []);
    assert.equal((await bus({ ...read, deliveryId, workspaceDir: b })).isError, true);
    const ack = { op: "ack_delivery", deliveryId, workspaceDir: a, actor: "antigravity", sessionId: target, summary: "本人已读" };
    assert.equal((await bus({ ...ack, sessionId: sender })).isError, true);
    assert.equal((await bus(ack)).structuredContent.ackStatus, "acknowledged");
    assert.deepEqual(await ids(), []);
    assert.deepEqual(await ids({ includeAcked: true }), [deliveryId]);
    assert.equal((await bus({ ...read, deliveryId })).structuredContent.delivery.message, send.message);
  } finally {
    relay.dispose();
    mcp.dispose();
    if (dirname(home) === base) await rm(home, { recursive: true, force: true });
  }
});

test("An HTTP 200 negative receipt and a different original both surface as MCP errors", async () => {
  const { web, bus, mcp } = fixture();
  let reply = { ok: false, error: "未确认", reason: "not_found" };
  web.register({ path: "/api/exoskeleton/sessions/status", handler: (_req, res) => sendJson(res, 200, reply) });
  const request = { op: "session_status", deliveryId: "SD-original-1" };
  const failed = await bus(request);
  assert.equal(failed.isError, true);
  assert.equal(failed.structuredContent.reason, "not_found");
  reply = { ok: true, delivery: { deliveryId: "SD-another-1" } };
  const other = await bus(request);
  assert.equal(other.isError, true);
  assert.equal(other.structuredContent.reason, "delivery_mismatch");
  mcp.dispose();
});

test("A host-only team call never borrows the busiest, most recent or only active session", async () => {
  const workspaceDir = join(tmpdir(), "project");
  const active = randomUUID(), actual = randomUUID();
  let lists = 0;
  const seen = [];
  const team = { meta: { id: "project-team" }, invoke(action, args, ctx) {
    seen.push({ action, args, ctx });
    if (action === "reply" && !ctx.sessionId) throw Error("请由原会话回信。");
    return { alignmentScope: ctx.sessionId ? "session" : "host" };
  } };
  const other = { meta: { id: "other" } };
  const { invokeOrganCall } = createOrganDispatcher({
    organsRegistry: { projectTeamOrgan: team, hotOrgans: new Map([[team.meta.id, team]]),
      warRoomOrgan: other, workflowLoopOrgan: other, adaptiveSwarmOrgan: other },
    resolveWorkspaceEntry: async hint => ({ ok: true, workspaceDir: hint.workspaceDir }),
    getSafety: () => null,
    getSessionRelay: () => ({ listAllSessions: async () => {
      lists++;
      return { sessions: [{ id: active, hostId: "antigravity", workspaceDir, runState: "RUN_STATE_RUNNING" }] };
    } }),
  });
  const request = { organId: "project-team", actor: "antigravity", workspaceDir, args: {} };
  for (const action of ["status", "resume", "room_history", "align"]) {
    const result = await invokeOrganCall({ ...request, action });
    assert.equal(result.data.alignmentScope, "host");
    if (action === "status" || action === "resume") assert.match(result.data.sessionHint, /projectAccess\.client/);
    assert.equal(seen.at(-1).ctx.sessionId, undefined);
  }
  const denied = await invokeOrganCall({ ...request, action: "reply" });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /projectAccess\.client/);
  const valid = await invokeOrganCall({ ...request, action: "reply", sessionId: actual });
  assert.equal(valid.ok, true);
  assert.equal(seen.at(-1).ctx.sessionId, actual);
  assert.equal(seen.at(-1).ctx.workspaceDir, workspaceDir);
  assert.equal(lists, 0);
});
