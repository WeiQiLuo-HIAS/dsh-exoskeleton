// End-to-end HTTP integration tests for project-room attachment upload/download,
// attachment-only room messaging (with absolute path in invitationBody), and
// Codex background-receive GET/POST endpoints.
// Purely isolated: ephemeral loopback HTTP port 0 + temp exoHome. NEVER mutates
// real ~/.exoskeleton, real Codex Desktop, user CODEX_CLI_PATH, or port 18956.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { createCodexReconnectWatcher, mountCodexBackgroundReceiveRoutes } from "./codex-reconnect-watcher.mjs";
import { createProjectRoom } from "./project-room.mjs";
import { invitationBody } from "./project-room-delivery.mjs";
import { keyOf } from "./project-room-feed.mjs";
import { checkLocalDaemonAccess, createHttpWebServerAdapter, readJsonBody, sendJson } from "./server-helpers.mjs";
import { mountProjectRoomRoutes } from "./server-routes-ui.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { reserveClaim, transitionClaim } from "../shells/codex/delivery-claim.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

// Valid minimal 1x1 transparent PNG bytes
const SAMPLE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

function rawHttpRequest({ port, method = "GET", path = "/", headers = {}, body = null }) {
  return new Promise((resolveReq, rejectReq) => {
    const payload = body == null ? null : (Buffer.isBuffer(body) ? body : Buffer.from(String(body), "utf8"));
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method,
        path,
        headers: {
          host: `127.0.0.1:${port}`,
          ...(payload ? { "content-length": String(payload.length) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          let json = null;
          try {
            json = JSON.parse(buf.toString("utf8"));
          } catch {}
          resolveReq({
            status: res.statusCode || 0,
            headers: res.headers,
            buffer: buf,
            text: buf.toString("utf8"),
            json,
          });
        });
      },
    );
    req.on("error", rejectReq);
    if (payload) req.write(payload);
    req.end();
  });
}

async function bootIsolatedRoomAndBgServer() {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-upload-bg-"));
  const wsDir = join(exoHome, "workspace-demo");
  await mkdir(wsDir, { recursive: true });

  const codexSid = randomUUID();
  const codexMemberId = keyOf("codex", codexSid);
  const timelineEvents = [
    {
      id: randomUUID(),
      actor: "codex",
      kind: "sync",
      recordedAt: new Date().toISOString(),
      data: {
        protocol: "exo.project-team.v1",
        participantSessionId: codexSid,
        team: { action: "discuss", note: "成员已加入工作区" },
      },
    },
  ];
  const deliveredToCodex = [];
  const emittedEvents = [];

  const relay = mountSessionRelayRoutes(
    { register: () => () => {} },
    { exoHome, allowWake: () => ({ allowed: false }), getAntigravityApi: () => null, codexReturnEnabled: false },
  );
  const relayFacade = {
    listAllSessions: async () => ({ sessions: [] }),
    roomLetters: (ws) => relay.roomLetters(ws),
    getFullDelivery: (args) => relay.getFullDelivery(args),
    ackDelivery: (args) => relay.ackDelivery(args),
    sendToSession: async (args) => relay.sendToSession({ ...args, wake: "queue" }),
  };

  let flushCalls = 0;
  const codexMobileStub = {
    entryAvailable: true,
    listCodexMobile: async () => ({
      ok: true,
      directoryComplete: true,
      sessions: [
        {
          hostId: "codex",
          id: codexSid,
          sessionId: codexSid,
          workspaceDir: wsDir,
          title: "Codex 测试成员",
          runState: "RUN_STATE_IDLE",
          updatedAt: new Date().toISOString(),
        },
      ],
    }),
    deliverCodexRoom: async (payload) => {
      deliveredToCodex.push(payload);
      return {
        ok: true,
        hostId: "codex",
        sessionId: payload.sessionId,
        workspaceDir: wsDir,
        requestId: payload.requestId,
        deliveryId: `SD-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`,
        wakeState: "inserted",
        deliveryStatus: "inserted",
        completed: false,
      };
    },
    markCodexRoomConsumed: () => ({ updated: 0, deliveryIds: [] }),
    flushClaimableRoomDeliveries: async () => {
      flushCalls += 1;
      return { attempted: 0, handedOff: 0, stillWaiting: 0, unconfirmed: 0 };
    },
  };

  const group = createProjectRoom({
    exoHome,
    workspaces: () => ({ workspaces: [{ workspaceDir: wsDir, name: "演示项目", isActive: true }] }),
    getRelay: () => relayFacade,
    getCodex: () => codexMobileStub,
    allowed: () => true,
    scriptPath: join(exoHome, "exo-room.mjs"),
    emitEvent: (ev, data) => emittedEvents.push({ ev, data }),
    resolveProject: async (workspaceDir) => ({
      workspaceDir,
      ok: true,
      kernel: {
        getState: () => ({ workspaceDir, blueprint: { nodes: [] } }),
        getChassis: () => ({
          timeline: {
            readAll: () => structuredClone(timelineEvents),
            append: (e) => timelineEvents.push(structuredClone({ ...e, id: randomUUID(), recordedAt: new Date().toISOString() })),
          },
        }),
      },
    }),
  });

  let syntheticBridgeMeta = null;
  const watcher = createCodexReconnectWatcher({
    exoHome,
    codexMobile: codexMobileStub,
    emitEvent: (ev, data) => emittedEvents.push({ ev, data }),
    readMeta: () => syntheticBridgeMeta,
    pollIntervalMs: 0,
    enableWatch: false,
  });

  const webServer = createHttpWebServerAdapter();
  const roomRoutes = mountProjectRoomRoutes(webServer, { group, exoHome });
  const bgRoutes = mountCodexBackgroundReceiveRoutes(webServer, {
    exoHome,
    codexMobile: codexMobileStub,
    watcher,
    checkLocalAccess: checkLocalDaemonAccess,
    readJsonBody,
    sendJson,
    emitEvent: (ev, data) => emittedEvents.push({ ev, data }),
  });

  const httpServer = http.createServer((req, res) => {
    void webServer.dispatch(req, res);
  });
  await new Promise((resolveListen, rejectListen) => {
    httpServer.once("error", rejectListen);
    httpServer.listen(0, "127.0.0.1", () => resolveListen());
  });
  const addr = httpServer.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  webServer.setAddress("127.0.0.1", port);

  return {
    exoHome,
    wsDir,
    port,
    codexSid,
    codexMemberId,
    deliveredToCodex,
    emittedEvents,
    getFlushCalls: () => flushCalls,
    setSyntheticBridgeMeta: (m) => { syntheticBridgeMeta = m; },
    async close() {
      watcher.dispose();
      bgRoutes.dispose();
      roomRoutes.dispose();
      relay.dispose();
      await new Promise((resolveClose) => httpServer.close(() => resolveClose()));
      await rm(exoHome, { recursive: true, force: true });
    },
  };
}

test("POST/GET /api/exoskeleton/project-room/upload — valid PNG, security rejections, and attachment-only room send", { timeout: 25_000 }, async () => {
  const ctx = await bootIsolatedRoomAndBgServer();
  try {
    // 1. Valid PNG base64 upload
    const up = await rawHttpRequest({
      port: ctx.port,
      method: "POST",
      path: "/api/exoskeleton/project-room/upload",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "diagram.png",
        mime: "image/png",
        dataBase64: `data:image/png;base64,${SAMPLE_PNG.toString("base64")}`,
      }),
    });
    assert.equal(up.status, 200);
    assert.equal(up.json?.ok, true);
    const att = up.json?.attachment;
    assert.ok(att, "response must include attachment metadata");
    assert.match(att.id, /^att-/);
    assert.equal(att.name, "diagram.png");
    assert.equal(att.kind, "image");
    assert.equal(att.mime, "image/png");
    assert.equal(att.size, SAMPLE_PNG.length);
    assert.ok(isAbsolute(att.path), "attachment path must be absolute");
    assert.ok(att.url.startsWith("/api/exoskeleton/project-room/upload/"));
    assert.ok(existsSync(att.path), "uploaded PNG must exist on disk");
    assert.equal(Buffer.compare(await readFile(att.path), SAMPLE_PNG), 0, "disk bytes must match PNG exactly");

    // 2. GET <url> returns exact PNG bytes with image/png and X-Content-Type-Options: nosniff
    const dl = await rawHttpRequest({ port: ctx.port, method: "GET", path: att.url });
    assert.equal(dl.status, 200);
    assert.equal(dl.headers["content-type"], "image/png");
    assert.equal(dl.headers["x-content-type-options"], "nosniff");
    assert.equal(Buffer.compare(dl.buffer, SAMPLE_PNG), 0, "downloaded PNG bytes must match uploaded PNG exactly");

    // 3. Reject unsupported extension (.exe)
    const badExt = await rawHttpRequest({
      port: ctx.port,
      method: "POST",
      path: "/api/exoskeleton/project-room/upload",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "payload.exe",
        mime: "application/x-msdownload",
        dataBase64: Buffer.from("MZ-fake-binary").toString("base64"),
      }),
    });
    assert.equal(badExt.status, 415);
    assert.equal(badExt.json?.ok, false);

    // 4. Reject path traversal (both raw ../../secret.txt and URL-encoded variants)
    const canarySecret = "TOP_SECRET_CANARY_" + randomBytes(8).toString("hex");
    await writeFile(join(ctx.exoHome, "secret.txt"), canarySecret, "utf8");
    for (const traversalPath of [
      "/api/exoskeleton/project-room/upload/../../secret.txt",
      "/api/exoskeleton/project-room/upload/../secret.txt",
      "/api/exoskeleton/project-room/upload/%2e%2e%2fsecret.txt",
      "/api/exoskeleton/project-room/upload/%2e%2e%2f%2e%2e%2fsecret.txt",
      "/api/exoskeleton/project-room/upload/..%5csecret.txt",
    ]) {
      const travRes = await rawHttpRequest({ port: ctx.port, method: "GET", path: traversalPath });
      assert.ok(
        travRes.status === 400 || travRes.status === 404,
        `path traversal ${traversalPath} must return 400 or 404 (got ${travRes.status})`,
      );
      assert.ok(!travRes.text.includes(canarySecret), `path traversal ${traversalPath} leaked secret file!`);
    }

    // 5. Reject empty payload
    const emptyPayload = await rawHttpRequest({
      port: ctx.port,
      method: "POST",
      path: "/api/exoskeleton/project-room/upload",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "empty.png", mime: "image/png", dataBase64: "" }),
    });
    assert.equal(emptyPayload.status, 400);
    assert.equal(emptyPayload.json?.ok, false);

    const emptyObj = await rawHttpRequest({
      port: ctx.port,
      method: "POST",
      path: "/api/exoskeleton/project-room/upload",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(emptyObj.status, 400);
    assert.equal(emptyObj.json?.ok, false);

    // 6. Reject oversized >10MB upload
    const oversizedBuf = Buffer.alloc(10 * 1024 * 1024 + 64, 0x42);
    const oversizedRes = await rawHttpRequest({
      port: ctx.port,
      method: "POST",
      path: "/api/exoskeleton/project-room/upload",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "huge.png",
        mime: "image/png",
        dataBase64: oversizedBuf.toString("base64"),
      }),
    });
    assert.equal(oversizedRes.status, 413);
    assert.equal(oversizedRes.json?.ok, false);

    // 6b. Regression: >15MB JSON body padded with a non-dataBase64 field (while dataBase64 itself
    //     is a tiny valid 1x1 PNG) MUST be rejected directly by streaming readJsonBody cap (400/413),
    //     never buffered past 15MB or parsed into a 200 OK upload!
    const uploadsBefore = await readdir(join(ctx.exoHome, "room-uploads"));
    const hugePadPayload = Buffer.concat([
      Buffer.from(`{"name":"tiny.png","mime":"image/png","dataBase64":${JSON.stringify(SAMPLE_PNG.toString("base64"))},"pad":"`),
      Buffer.alloc(16 * 1024 * 1024, 0x61), // 16MB of "a" (> 15MB streaming limit)
      Buffer.from('"}'),
    ]);
    const hugePadResp = await fetch(`http://127.0.0.1:${ctx.port}/api/exoskeleton/project-room/upload`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: hugePadPayload,
    });
    const hugePadText = await hugePadResp.text();
    const hugePadJson = JSON.parse(hugePadText);
    assert.ok(
      hugePadResp.status === 400 || hugePadResp.status === 413,
      `>15MB padded JSON must be stream-rejected with 400 or 413 (got ${hugePadResp.status}: ${hugePadText})`,
    );
    assert.equal(hugePadJson?.ok, false);
    const uploadsAfter = await readdir(join(ctx.exoHome, "room-uploads"));
    assert.equal(uploadsAfter.length, uploadsBefore.length, "stream-rejected oversized JSON must not write any file to disk");

    // 7. Send room message with attachments: [att] and EMPTY text -> succeeds, persists attachments,
    //    and invitationBody includes absolute local `path` so Agents can read_file directly!
    const sendRes = await rawHttpRequest({
      port: ctx.port,
      method: "POST",
      path: "/api/exoskeleton/project-room",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "send",
        workspaceDir: ctx.wsDir,
        targets: [ctx.codexMemberId],
        text: "",
        attachments: [att],
        requestId: `req-att-${randomUUID().slice(0, 8)}`,
      }),
    });
    assert.equal(sendRes.status, 200, `attachment-only send failed: ${sendRes.text}`);
    assert.equal(sendRes.json?.ok, true);
    const sentMsg = sendRes.json?.message;
    assert.ok(sentMsg?.id);
    assert.equal(sentMsg.attachments?.length, 1);
    assert.equal(sentMsg.attachments[0].id, att.id);
    assert.equal(sentMsg.attachments[0].path, att.path);
    assert.equal(sentMsg.attachments[0].url, att.url);
    assert.equal(sentMsg.attachments[0].kind, "image");

    // Verify persisted in room history
    const histRes = await rawHttpRequest({
      port: ctx.port,
      method: "POST",
      path: "/api/exoskeleton/project-room",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "history", workspaceDir: ctx.wsDir }),
    });
    assert.equal(histRes.status, 200);
    const persisted = histRes.json?.messages?.find((m) => m.id === sentMsg.id);
    assert.ok(persisted, "attachment message must persist in room history");
    assert.equal(persisted.attachments?.length, 1);
    assert.equal(persisted.attachments[0].path, att.path);

    // Verify delivered invitationBody stays pure human-readable while structured payload keeps absolute local path
    assert.equal(ctx.deliveredToCodex.length, 1, "message should be dispatched to target Codex member");
    assert.ok(
      ctx.deliveredToCodex[0].text.includes("附件：diagram.png（图片）"),
      `dispatched invitationBody must include readable attachment name, got:\n${ctx.deliveredToCodex[0].text}`,
    );
    assert.ok(
      !ctx.deliveredToCodex[0].text.includes(att.path),
      "dispatched invitationBody must not leak raw absolute path into human bubble",
    );
    assert.equal(
      ctx.deliveredToCodex[0].attachments?.[0]?.path,
      att.path,
      "structured delivery payload must retain absolute local path for Agent read_file",
    );

    const directRendered = invitationBody(
      { message: sentMsg, snapshot: "", ws: ctx.wsDir, roomTitle: "演示项目", scriptPath: join(ctx.exoHome, "exo-room.mjs") },
      "codex",
    );
    assert.match(directRendered, /^机主 在「演示项目」给你发来消息：\n/);
    assert.ok(directRendered.includes("附件：diagram.png（图片）"));
    assert.ok(!directRendered.includes(att.path));
  } finally {
    await ctx.close();
  }
});

test("GET/POST /api/exoskeleton/codex/background-receive — summary, pendingCount, flush trigger, and invalid action 400", { timeout: 25_000 }, async () => {
  const ctx = await bootIsolatedRoomAndBgServer();
  let authServer = null;
  try {
    // Seed 2 pending claimable items so pendingCount is authentically non-zero
    const sid = randomUUID();
    for (let i = 0; i < 2; i += 1) {
      const id = `SD-bg-${i}-${randomBytes(4).toString("hex")}`;
      reserveClaim(ctx.exoHome, { deliveryId: id, sessionId: sid, roomId: ctx.wsDir, eventId: `room-bg-${i}` });
      transitionClaim(ctx.exoHome, id, { state: "claimable", sessionId: sid, reason: "offline" });
    }

    // 1. GET returns clean human summary + { ok, enabled, running, pendingCount }
    const getOffline = await rawHttpRequest({
      port: ctx.port,
      method: "GET",
      path: "/api/exoskeleton/codex/background-receive",
    });
    assert.equal(getOffline.status, 200);
    assert.equal(getOffline.json?.ok, true);
    assert.equal(typeof getOffline.json?.enabled, "boolean");
    assert.equal(getOffline.json?.running, false);
    assert.equal(getOffline.json?.pendingCount, 2);
    assert.equal(typeof getOffline.json?.summary, "string");
    assert.ok(getOffline.json.summary.trim().length > 6, "summary must be a clean human-readable message");
    assert.doesNotMatch(getOffline.json.summary, /Error:|stack|ENOENT|undefined/i);

    // 2. When a live loopback bridge responds to auth, GET reports running: true
    const token = randomBytes(24).toString("hex");
    authServer = createNetServer((sock) => {
      let buf = "";
      sock.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        const nl = buf.indexOf("\n");
        if (nl === -1) return;
        try {
          const msg = JSON.parse(buf.slice(0, nl));
          sock.write(`${JSON.stringify({ type: "auth_result", ok: msg?.type === "auth" && msg?.token === token })}\n`);
        } catch {
          sock.write(`${JSON.stringify({ type: "auth_result", ok: false })}\n`);
        }
      });
    });
    await new Promise((r) => authServer.listen(0, "127.0.0.1", r));
    const bridgePort = authServer.address().port;
    const runtimeDir = join(ctx.exoHome, "runtime");
    await mkdir(runtimeDir, { recursive: true });
    await writeFile(
      join(runtimeDir, "codex-bridge.json"),
      JSON.stringify({ version: 1, pid: process.pid, host: "127.0.0.1", port: bridgePort, token, startedAt: new Date().toISOString() }),
      "utf8",
    );

    const getOnline = await rawHttpRequest({
      port: ctx.port,
      method: "GET",
      path: "/api/exoskeleton/codex/background-receive",
    });
    assert.equal(getOnline.status, 200);
    assert.equal(getOnline.json?.ok, true);
    assert.equal(getOnline.json?.running, true);
    assert.equal(getOnline.json?.pendingCount, 2);
    assert.match(getOnline.json?.summary || "", /已连通/);

    // 3. POST { action: "flush" } triggers watcher flush cleanly
    ctx.setSyntheticBridgeMeta({ pid: process.pid, port: bridgePort, startedAt: "2026-12-28T07:05:00.000Z" });
    const flushRes = await rawHttpRequest({
      port: ctx.port,
      method: "POST",
      path: "/api/exoskeleton/codex/background-receive",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "flush" }),
    });
    assert.equal(flushRes.status, 200);
    assert.equal(flushRes.json?.ok, true);
    assert.equal(flushRes.json?.action, "flush");
    assert.equal(flushRes.json?.result?.bridgeOnline, true);
    assert.equal(flushRes.json?.result?.pending, 2);
    assert.equal(ctx.getFlushCalls(), 1, "POST { action: 'flush' } must invoke watcher -> flushClaimableRoomDeliveries");

    // 4. Invalid action returns 400
    const badAction = await rawHttpRequest({
      port: ctx.port,
      method: "POST",
      path: "/api/exoskeleton/codex/background-receive",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "self_destruct" }),
    });
    assert.equal(badAction.status, 400);
    assert.equal(badAction.json?.ok, false);
    assert.ok(typeof badAction.json?.error === "string" && badAction.json.error.length > 0);

    // 5. Unsupported HTTP method returns 405
    const badMethod = await rawHttpRequest({
      port: ctx.port,
      method: "DELETE",
      path: "/api/exoskeleton/codex/background-receive",
    });
    assert.equal(badMethod.status, 405);
    assert.equal(badMethod.headers.allow, "GET, POST");
  } finally {
    if (authServer) await new Promise((r) => authServer.close(r));
    await ctx.close();
  }
});
