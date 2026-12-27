// Exercise the registered route and real phone reservations across relay
// restarts. Both receiving hosts are local fixtures; no installed CLI runs.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { startReceiver } from "../shells/antigravity/sidecars/project-inbox/receiver.mjs";
import { mountMobileDelegateRoute } from "./mobile-delegate.mjs";
import { createCortexAccessChecker, createHttpWebServerAdapter } from "./server-helpers.mjs";
import { createMaterialStore } from "./session-material.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const endpoint = "/api/exoskeleton/mobile/delegate-session";
const digest = raw => createHash("sha256").update(raw).digest("hex");
const phone = "paired-a", other = "paired-b", refVersionId = "v" + "a".repeat(119);
const refMessageId = "room-submission";

function setupRoute(options) {
  const router = createHttpWebServerAdapter();
  mountMobileDelegateRoute(router, {
    checkAccess: createCortexAccessChecker({ verifyToken: t => t === phone || t === other }),
    ...options,
  });
  return async (method, data, token = phone, encrypted = true) => {
    const req = { method, url: endpoint, exoAuthenticatedEnvelope: encrypted,
      headers: { host: "127.0.0.1", ...(token && { authorization: "Bearer " + token }) },
      socket: { remoteAddress: "127.0.0.1" } };
    if (method === "GET") req.url += "?" + new URLSearchParams(data);
    else req.body = JSON.stringify(data);
    const res = { setHeader() {}, end(raw) { this.body = JSON.parse(raw); this.writableEnded = true; } };
    await router.dispatch(req, res);
    return { code: res.statusCode, ...res.body };
  };
}

async function fixture(hostId, exercise, standalone = false) {
  const base = await realpath(tmpdir());
  const home = await mkdtemp(join(base, "exo-delegate-hosts-"));
  const workspaceDir = standalone ? "" : join(home, "project");
  const sessionId = hostId === "dsh" ? "dsh:sample-1" : randomUUID();
  const target = { targetHostId: hostId, targetSessionId: sessionId, workspaceDir };
  const requestId = "dlg_" + randomUUID(), original = { ...target, idempotencyKey: requestId, requestId };
  const body = { ...original, instruction: "核对指定原件", waitForReply: false };
  const query = { ...original, action: "receipt" };
  const state = { home, hostId, workspaceDir, sessionId, requestId, body, query, calls: [], rooms: [],
    materialStore: createMaterialStore({ exoHome: home }) };
  let receiver, server;
  const shells = [];
  try {
    if (workspaceDir) await mkdir(workspaceDir);
    if (hostId === "antigravity") {
      receiver = await startReceiver({ home, command: join(home, "fixture-never-launched"),
        deliver: async (_file, note) => {
          state.calls.push(note);
          return { state: "accepted", reason: "agentapi_exit_0" };
        } });
    } else {
      server = createServer(async (req, res) => {
        let raw = "";
        req.setEncoding("utf8");
        for await (const part of req) raw += part;
        const call = JSON.parse(raw);
        state.calls.push(call);
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, hostId, sessionId, workspaceDir, deliveryId: call.deliveryId,
          completed: true, state: "replied", reply: "答复 " + call.deliveryId, ...state.override }));
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const rpc = "http://127.0.0.1:" + server.address().port + "/host/sessions/send";
      shells.push({ hostId: "dsh", connected: true, provides: [{ id: "session.sendMessage", mode: "rpc", endpoint: rpc }] });
    }
    state.restart = () => {
      state.relay?.dispose();
      state.relay = mountSessionRelayRoutes({ register: () => () => {} }, {
        exoHome: home, getConnectedShells: () => shells, getAntigravityApi: () => null,
        codexReturnEnabled: false, allowWake: () => ({ allowed: true }),
      });
      state.request = setupRoute({ getRelay: () => state.relay, materialStore: state.materialStore,
        projectRoom: async input => {
          state.rooms.push(input);
          return { ok: input.action === "history" && input.messageId === refMessageId, workspaceDir,
            messages: [{ id: refMessageId, kind: "submit", record: { type: "submit", origin: "event", version: refVersionId } }] };
        } });
    };
    state.restart();
    await exercise(state);
  } finally {
    state.relay?.dispose();
    receiver?.close();
    if (server?.listening) {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    }
    if (dirname(home) === base) await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
}

function stage(c) {
  const bytes = Buffer.from("仅供测试的附件");
  const file = { name: "sample.txt", mimeType: "text/plain", size: bytes.length, slot: 0, sha256: digest(bytes) };
  const uploadId = randomUUID();
  const { hostId, sessionId, workspaceDir, requestId } = c;
  const ack = c.materialStore.chunk({ action: "chunk", ...file, uploadId, hostId, sessionId, workspaceDir,
    requestId, offset: 0, dataB64: bytes.toString("base64") }, "http:" + digest(phone));
  assert.equal(ack.complete, true);
  return { uploadId, attachments: [file] };
}

function denied(r) {
  assert.equal(r.ok, false);
  assert.ok(r.code >= 400);
  assert.equal(r.reply, undefined);
  assert.equal(r.replyPreview, undefined);
  assert.equal(r.attachmentsAccepted, undefined);
  assert.equal(r.delivery, undefined);
}

for (const host of ["antigravity", "dsh"]) {
  test(host + " 首包丢失后按请求号恢复同一版本、上传证明和原答复", () => fixture(host, async c => {
    const material = stage(c);
    const send = { ...c.body, ...material, refMessageId, refVersionId, strictVersionBinding: true, versionLock: true };
    const lookup = { ...c.query, refVersionId }; // Java initially lacks deliveryId, refMessageId and uploadId.
    denied(await c.request("POST", { ...send, refVersionId: "unverified" }));
    denied(await c.request("POST", send, other));
    denied(await c.request("POST", send, phone, false));
    assert.equal(c.calls.length, 0);
    const first = await c.request("POST", send);
    assert.equal(first.code, 200, JSON.stringify(first));
    assert.equal(c.calls.length, 1);
    const delivered = c.calls[0];
    assert.ok([c.body.instruction, refMessageId, refVersionId, "sample.txt"].every(s => delivered.message.includes(s)));
    if (host === "dsh") assert.equal(delivered.pairedMobileTurn, true);
    const historyCount = c.rooms.length;
    c.restart();
    const recovered = await c.request("GET", lookup);
    const viaPost = await c.request("POST", { ...lookup, deliveryId: first.deliveryId });
    assert.equal(c.rooms.length, historyCount);
    for (const result of [first, recovered, viaPost]) {
      assert.equal(result.code, 200, JSON.stringify(result));
      assert.equal(result.hostId, host);
      assert.equal(result.sessionId, c.sessionId);
      assert.equal(result.workspaceDir, c.workspaceDir);
      assert.equal(result.requestId, c.requestId);
      assert.equal(result.deliveryId, delivered.deliveryId);
      assert.equal(result.refMessageId, refMessageId);
      assert.equal(result.refVersionId, refVersionId);
      assert.equal(result.uploadId, material.uploadId);
      assert.equal(result.acceptedAttachmentCount, 1);
      assert.equal(result.attachmentsAccepted, true);
      assert.equal(result.readConfirmed, false);
      assert.equal(result.state, host === "dsh" ? "replied" : "accepted");
      assert.equal(result.replyPreview, host === "dsh" ? "答复 " + first.deliveryId : "");
      assert.equal(result.completed, host === "dsh");
      assert.equal(result.delivery, undefined);
      assert.ok(!JSON.stringify(result).includes(phone));
    }
    for (const patch of [{ refMessageId: "other" }, { refVersionId: "different" }, { uploadId: randomUUID() },
      { deliveryId: "SD-unrelated" }, { workspaceDir: join(c.home, "other") }, { targetSessionId: randomUUID() },
      { targetHostId: host === "dsh" ? "antigravity" : "dsh" }, { requestId: "different" },
      { deviceId: "different" }, { requestId: "", idempotencyKey: "", deliveryId: first.deliveryId }])
      denied(await c.request("GET", { ...lookup, ...patch }));
    denied(await c.request("GET", lookup, other));
    denied(await c.request("GET", lookup, ""));
    denied(await c.request("POST", { ...c.body, instruction: "原号不同内容" }));
    assert.equal((await c.request("POST", send)).deliveryId, first.deliveryId);
    assert.equal(c.calls.length, 1);
  }));

  test(host + " 同号并发只交一次，不同配对和不同查收标记的原件各自独立", () => fixture(host, async c => {
    const [one, duplicate] = await Promise.all([c.request("POST", c.body), c.request("POST", c.body)]);
    assert.equal(one.ok, true);
    assert.equal(duplicate.deliveryId, one.deliveryId);
    assert.equal(c.calls.length, 1);
    const two = await c.request("POST", { ...c.body, instruction: "另一份原件" }, other);
    assert.equal(two.ok, true);
    assert.notEqual(two.deliveryId, one.deliveryId);
    const receiptScope = digest("local-installation");
    const scoped = await c.request("POST", { ...c.body, receiptScope });
    assert.equal(scoped.ok, true);
    assert.notEqual(scoped.deliveryId, one.deliveryId);
    c.restart();
    assert.equal((await c.request("GET", c.query)).deliveryId, one.deliveryId);
    assert.equal((await c.request("GET", c.query, other)).deliveryId, two.deliveryId);
    assert.equal((await c.request("GET", { ...c.query, receiptScope })).deliveryId, scoped.deliveryId);
    denied(await c.request("GET", { ...c.query, deliveryId: one.deliveryId }, other));
    denied(await c.request("GET", { ...c.query, deliveryId: scoped.deliveryId }));
    denied(await c.request("GET", { ...c.query, receiptScope }, phone, false));
    assert.equal(c.calls.length, 3);
  }));
}

test("反重力原 UUID 没有工作目录时，受理、签收、回信和重挂后的查询互相独立", () =>
  fixture("antigravity", async c => {
    const sent = await c.request("POST", c.body);
    assert.equal(sent.state, "accepted");
    assert.equal(sent.readConfirmed, false);
    assert.equal(sent.workspaceDir, "");
    const recipient = { actor: c.hostId, sessionId: c.sessionId, deliveryId: sent.deliveryId, workspaceDir: "" };
    const answer = { ...recipient, requestId: "response-1", message: "原目标的正式答复" };
    assert.equal((await c.relay.replyDelivery(answer)).ok, false);
    c.restart();
    assert.equal((await c.request("GET", c.query)).deliveryId, sent.deliveryId);
    denied(await c.request("GET", { ...c.query, workspaceDir: process.cwd() }));
    assert.equal(c.relay.ackDelivery({ ...recipient, summary: "已核对本条" }).ok, true);
    const ack = await c.request("GET", c.query);
    assert.equal(ack.state, "acknowledged");
    assert.equal(ack.readConfirmed, true);
    assert.equal(ack.completed, false);
    assert.equal((await c.relay.replyDelivery({ ...answer, workspaceDir: c.home })).ok, false);
    const reply = await c.relay.replyDelivery(answer);
    assert.equal(reply.ok, true);
    c.restart();
    const r = await c.request("GET", c.query);
    assert.equal(r.deliveryId, sent.deliveryId);
    assert.equal(r.replyDeliveryId, reply.deliveryId);
    assert.equal(r.state, "replied");
    assert.equal(r.completed, true);
    assert.equal(r.replyPreview, answer.message);
    denied(await c.request("GET", c.query, other));
    assert.equal(c.calls.length, 1);
  }, true));

test("DSH 的部分输出和错误投递号都不会被当作正式答复，也不会重投", () => fixture("dsh", async c => {
  c.override = { partial: true, reply: "不应泄露" };
  const partial = await c.request("POST", c.body);
  assert.equal(partial.ok, true);
  assert.equal(partial.completed, false);
  assert.equal(partial.replyPreview, "");
  c.restart();
  assert.ok(!JSON.stringify(await c.request("GET", c.query)).includes("不应泄露"));
  c.override = { deliveryId: "SD-other", reply: "另一条" };
  const key = { idempotencyKey: "wrong-receipt", requestId: "wrong-receipt" };
  denied(await c.request("POST", { ...c.body, ...key }));
  c.restart();
  denied(await c.request("GET", { ...c.query, ...key }));
  denied(await c.request("POST", { ...c.body, ...key }));
  assert.equal(c.calls.length, 2);
}));

test("旧匿名委派不能按同一个原号换手机再发或认领", () => fixture("antigravity", async c => {
  const legacy = await c.relay.sendToSession({ fromHost: "shellmind", targetHostId: c.hostId,
    targetSessionId: c.sessionId, workspaceDir: c.workspaceDir, idempotencyKey: c.requestId,
    mode: "existing", message: c.body.instruction, queueOnly: true });
  assert.ok(legacy.deliveryId);
  c.restart();
  denied(await c.request("GET", { ...c.query, deliveryId: legacy.deliveryId }));
  denied(await c.request("POST", c.body));
  assert.equal(c.calls.length, 0);
}));
