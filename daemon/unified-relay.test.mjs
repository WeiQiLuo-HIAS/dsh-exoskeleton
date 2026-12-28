/**
 * End-to-End Integration Test Suite for Unified Relay, Pluggable Transports & IM Bridges
 * (`daemon/unified-relay.test.mjs`).
 *
 * Run with: `node --test daemon/unified-relay.test.mjs`
 * Zero mocks on core protocols: real single-port HTTP/WS/SSE server, real Node 24 native WebSocket
 * reverse tunnel, real `remote-tunnel.mjs` 426 guard + AES-256-GCM E2EE, real on-disk SQLite
 * zero-knowledge byte inspection, real community plugin discovery, and real HTTP webhook anti-echo stress.
 */
import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { readJsonBody, sendJson } from "../core/shared-http.mjs";
import {
  isAllowedTunnelMethod as isServerAllowedMethod,
  isAllowedTunnelPath as isServerAllowedPath,
  startUnifiedRelayServer,
} from "../scripts/unified-relay-server.mjs";
import {
  createUnifiedRelayClient,
  isAllowedTunnelMethod as isClientAllowedMethod,
  isAllowedTunnelPath as isClientAllowedPath,
} from "./unified-relay-client.mjs";
import {
  computeKeyId,
  decryptE2eeEnvelope,
  encryptE2eeEnvelope,
  mountRemoteTunnelRoutes,
} from "./remote-tunnel.mjs";
import {
  computeClientHelloAuthTag,
  createE2eeStreamServer,
  decryptStreamFrame,
  deriveStreamKeys,
  encryptStreamFrame,
  verifyHelloOkAuthTag,
} from "./e2ee-stream.mjs";
import {
  createCloudE2eeSwarmChannel,
  decryptSwarmPayload,
  encryptSwarmPayload,
  generateRoomCredentials,
} from "./swarm-channel-adapter.mjs";
import { createRelayTransportRegistry } from "./relay-transport-adapter.mjs";
import {
  createImBridgeHub,
  createImBridgeRegistry,
  mountImBridgeRoutes,
  TRUST_MODE_NOTICES,
  TRUST_MODES,
} from "./im-bridge-adapter.mjs";
import { createOneBotQqBridge } from "../shells/examples/im-bridges/onebot-qq.mjs";
import { createGenericWebhookBridge } from "../shells/examples/im-bridges/webhook-generic.mjs";

const tempDirs = [];
const cleanups = [];

function makeTempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createMiniWebServer() {
  const exactRoutes = new Map();
  const prefixRoutes = [];
  return {
    register(route) {
      if (route.kind === "prefix") {
        prefixRoutes.push(route);
        return () => {
          const i = prefixRoutes.indexOf(route);
          if (i >= 0) prefixRoutes.splice(i, 1);
        };
      }
      exactRoutes.set(route.path, route);
      return () => exactRoutes.delete(route.path);
    },
    async dispatch(req, res) {
      let pathname = "/";
      try { pathname = new URL(req.url || "/", "http://127.0.0.1").pathname; } catch {}
      const exact = exactRoutes.get(pathname);
      if (exact) {
        await exact.handler(req, res);
        return;
      }
      for (const route of prefixRoutes) {
        if (pathname.startsWith(route.path)) {
          await route.handler(req, res);
          return;
        }
      }
      sendJson(res, 404, { ok: false, error: `Not found: ${pathname}` });
    },
  };
}

async function startHttpServer(handler) {
  const srv = http.createServer(handler);
  await new Promise((ok, fail) => {
    srv.once("error", fail);
    srv.listen(0, "127.0.0.1", () => ok());
  });
  const port = srv.address().port;
  const close = () => new Promise((done) => {
    srv.closeIdleConnections?.();
    srv.closeAllConnections?.();
    srv.close(() => done());
  });
  cleanups.push(close);
  return { server: srv, port, url: `http://127.0.0.1:${port}`, close };
}

async function startLocalExoskeletonHost({ exoHome, remoteToken }) {
  const webServer = createMiniWebServer();
  let port = 0;

  // Business endpoints protected behind E2EE / 426 guard
  webServer.register({
    kind: "exact",
    path: "/api/exoskeleton/v1/e2ee/ping",
    auth: "anonymous",
    handler: (req, res) => {
      sendJson(res, 200, { ok: true, service: "exoskeleton-e2ee", protocol: "exo-e2ee-v1", e2eeRequired: true });
    },
  });
  webServer.register({
    kind: "exact",
    path: "/api/exoskeleton/mobile/status",
    auth: "anonymous",
    handler: (req, res) => {
      sendJson(res, 200, {
        ok: true,
        secretPlan: "TOP_SECRET_LAB_DATA_7788",
        viaHeader: req.headers["x-exo-via"] || "",
      });
    },
  });
  webServer.register({
    kind: "exact",
    path: "/api/exoskeleton/safety/stop",
    auth: "anonymous",
    handler: (req, res) => {
      sendJson(res, 200, { ok: true, emergencyStopped: true, ts: Date.now() });
    },
  });
  webServer.register({
    kind: "exact",
    path: "/api/workbench-v2/mobile/slow-upload",
    auth: "anonymous",
    handler: async (req, res) => {
      const body = await readJsonBody(req, 1024 * 1024).catch(() => ({}));
      const delayMs = Number(body.delayMs) || 320;
      await new Promise((r) => setTimeout(r, delayMs));
      sendJson(res, 200, { ok: true, receivedBytes: String(body.blob || "").length, delayMs });
    },
  });

  const remoteTunnel = mountRemoteTunnelRoutes(webServer, {
    exoHome,
    hostName: "Test-Chem-PC",
    discoveryPort: -1,
    getPort: () => port,
    getRemoteToken: () => remoteToken,
    verifyBearerToken: (tok) => tok === remoteToken,
    checkLocalAccess: () => ({ ok: true, status: 200, error: "" }),
    readJsonBody,
    sendJson,
    sleepGuardDriver: { start() {}, stop() {} },
    findCloudflaredFn: () => "",
    networkInterfacesFn: () => ({}),
  });
  cleanups.push(() => remoteTunnel.dispose());

  const seenRawHeaders = [];
  const httpSrv = await startHttpServer((req, res) => {
    seenRawHeaders.push({
      url: req.url,
      viaUnified: req.headers["x-exo-via-unified-relay"] || "",
      via: req.headers["x-exo-via"] || "",
      e2eePassThrough: req.headers["x-exo-e2ee"] || "",
    });
    if (remoteTunnel.enforceRemoteE2eeGuard(req, res)) return;
    void webServer.dispatch(req, res);
  });
  port = httpSrv.port;

  return {
    port,
    url: httpSrv.url,
    keyMeta: remoteTunnel.getKeyMeta(),
    seenRawHeaders,
    close: async () => {
      remoteTunnel.dispose();
      await httpSrv.close();
    },
  };
}

after(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    try { await fn(); } catch {}
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

describe("Unified Cloud Relay + Pluggable Transports + IM Bridges End-to-End", () => {
  it("runs single-port dual-channel relay: 426 guard, AES-256-GCM tunnel, priority control lane, reconnect, and v1/v2 zero-knowledge swarm rooms", async () => {
    const root = makeTempDir("exo-unified-relay-e2e-");
    const dbPath = join(root, "relay.sqlite");
    const exoHome = join(root, "exo-home");
    mkdirSync(exoHome, { recursive: true });

    const observedFrames = [];
    const relay = await startUnifiedRelayServer({
      host: "127.0.0.1",
      port: 0,
      dbPath,
      wsPingIntervalMs: 10_000,
      maxBulkConcurrency: 2,
      onTunnelFrame: (info) => observedFrames.push(JSON.stringify(info)),
    });
    cleanups.push(() => relay.close());

    // 1. Public /health probe exposes capabilities without leaking hosts or rooms
    const healthRes = await fetch(`${relay.url}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.deepEqual(health, {
      ok: true,
      service: "exo-unified-relay",
      version: 2,
      capabilities: ["host_e2ee_tunnel", "swarm_e2ee_rooms"],
      e2ee: "aes-256-gcm-v1",
    });

    // Unregistered host on an allowed path returns crisp 404 JSON
    const missingRes = await fetch(`${relay.url}/tunnel/call/unregistered-pc/api/exoskeleton/v1/e2ee/ping`);
    assert.equal(missingRes.status, 404);
    const missingBody = await missingRes.json();
    assert.equal(missingBody.ok, false);
    assert.equal(missingBody.code, "HOST_NOT_FOUND");

    // 2. Start real local Exoskeleton host with real 426 guard & E2EE gateway
    const remoteToken = `exo-remote-tok-${randomBytes(12).toString("hex")}`;
    const localHost = await startLocalExoskeletonHost({ exoHome, remoteToken });
    const hostId = "pc-lab-node-01";
    const hostToken = `host-secret-${randomBytes(16).toString("hex")}`;

    const tunnelClient = createUnifiedRelayClient({
      relayUrl: relay.url,
      hostId,
      hostToken,
      localPort: localHost.port,
      reconnectDelaysMs: [60, 120, 240],
      maxBulkConcurrency: 2,
    });
    cleanups.push(() => tunnelClient.stop());
    tunnelClient.start();
    await tunnelClient.waitUntilConnected(5000);
    assert.equal(relay.isHostOnline(hostId), true);

    // Wrong token hijack attempt MUST be rejected and NOT kick out the legitimate host
    await assert.rejects(
      () => new Promise((resolveWs, rejectWs) => {
        const badWs = new WebSocket(`${relay.url.replace("http://", "ws://")}/tunnel/host/${hostId}`, {
          headers: { Authorization: "Bearer wrong-token-0000000000000000" },
        });
        badWs.addEventListener("open", () => { badWs.close(); resolveWs(); });
        badWs.addEventListener("error", () => rejectWs(new Error("rejected")));
      }),
    );
    assert.equal(relay.isHostOnline(hostId), true);

    // 3A-0. Strict tunnel path & method allowlist (rejects `/`, `/api/internal`, traversal, and non-allowed methods)
    for (const blockedPath of [
      "/",
      "/health",
      "/api/internal",
      "/api/exoskeleton/../secret",
      "/api/exoskeleton/%2e%2e/secret",
    ]) {
      const blockedRes = await fetch(`${relay.url}/tunnel/call/${hostId}${blockedPath}`);
      assert.equal(blockedRes.status, 403, `expected 403 for blocked path ${blockedPath}`);
      const blockedJson = await blockedRes.json();
      assert.equal(blockedJson.code, "TUNNEL_PATH_FORBIDDEN");
      assert.equal(isServerAllowedPath(blockedPath), false);
      assert.equal(isClientAllowedPath(blockedPath), false);
    }
    const badMethodRes = await fetch(`${relay.url}/tunnel/call/${hostId}/api/exoskeleton/v1/e2ee/ping`, {
      method: "PATCH",
    });
    assert.equal(badMethodRes.status, 405);
    assert.equal((await badMethodRes.json()).code, "TUNNEL_METHOD_NOT_ALLOWED");
    assert.equal(isServerAllowedMethod("PATCH"), false);
    assert.equal(isClientAllowedMethod("PATCH"), false);
    assert.equal(isClientAllowedPath("/api/exoskeleton/v1/e2ee"), true);
    assert.equal(isClientAllowedPath("/api/workbench-v2/state"), true);

    // 3A. Mobile sends PLAINTEXT request on an allowlisted path -> MUST still be blocked by local 426 guard!
    const plainRes = await fetch(`${relay.url}/tunnel/call/${hostId}/api/exoskeleton/mobile/status`, {
      method: "GET",
      headers: { Authorization: `Bearer ${remoteToken}` },
    });
    assert.equal(plainRes.status, 426);
    const plainJson = await plainRes.json();
    assert.equal(plainJson.ok, false);
    assert.match(plainJson.error, /exo-e2ee-v1/);
    assert.equal(localHost.seenRawHeaders.at(-1).viaUnified, "1");
    assert.equal(localHost.seenRawHeaders.at(-1).via, "unified-relay");

    // 3B. Mobile sends AES-256-GCM E2EE request over tunnel -> decrypted & executed on PC, relay sees ciphertext only
    const keyBuf = Buffer.from(localHost.keyMeta.e2eeKey, "base64");
    const keyId = computeKeyId(keyBuf);
    const reqNonce = `nonce-${randomUUID()}`;
    const encReq = encryptE2eeEnvelope({
      keyBuf,
      keyId,
      plaintextObj: { method: "GET", path: "/api/exoskeleton/mobile/status" },
      ts: Date.now(),
      nonce: reqNonce,
    });

    const e2eeRes = await fetch(`${relay.url}/tunnel/call/${hostId}/api/exoskeleton/v1/e2ee`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${remoteToken}`,
        "x-exo-enc": "aes-256-gcm-v1",
        "x-exo-e2ee": "aes-256-gcm-v1",
        "x-exo-key-id": keyId,
      },
      body: JSON.stringify(encReq),
    });
    assert.equal(e2eeRes.status, 200);
    const encRespBody = await e2eeRes.json();
    const decResp = decryptE2eeEnvelope({ keyBuf, keyId, envelope: encRespBody, isResponse: true });
    assert.equal(decResp.status, 200);
    assert.equal(decResp.data.ok, true);
    assert.equal(decResp.data.secretPlan, "TOP_SECRET_LAB_DATA_7788");
    // Verify custom header passthrough reached local host intact
    assert.equal(localHost.seenRawHeaders.at(-1).e2eePassThrough, "aes-256-gcm-v1");

    // Verify relay NEVER saw plaintext secret or inner business route
    const allRelayTraffic = observedFrames.join("\n");
    assert.equal(allRelayTraffic.includes("TOP_SECRET_LAB_DATA_7788"), false);
    assert.equal(allRelayTraffic.includes("secretPlan"), false);

    // 3C. Two-lane anti-blocking: slow bulk uploads MUST NOT block priority control / emergency stop
    const bulkBlob = "B".repeat(96 * 1024);
    const makeSlowUpload = (idx) => {
      const nonce = `slow-${idx}-${randomUUID()}`;
      const env = encryptE2eeEnvelope({
        keyBuf,
        keyId,
        plaintextObj: {
          method: "POST",
          path: "/api/workbench-v2/mobile/slow-upload",
          body: { delayMs: 320, blob: bulkBlob },
        },
        ts: Date.now(),
        nonce,
      });
      return fetch(`${relay.url}/tunnel/call/${hostId}/api/exoskeleton/v1/e2ee`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${remoteToken}`,
          "x-exo-enc": "aes-256-gcm-v1",
          "x-exo-key-id": keyId,
        },
        body: JSON.stringify(env),
      }).then(async (r) => ({ status: r.status, doneAt: Date.now(), body: await r.json() }));
    };

    const bulkPromises = [makeSlowUpload(1), makeSlowUpload(2), makeSlowUpload(3)];
    await new Promise((r) => setTimeout(r, 25));

    const priorityStart = Date.now();
    const stopNonce = `stop-${randomUUID()}`;
    const stopEnv = encryptE2eeEnvelope({
      keyBuf,
      keyId,
      plaintextObj: { method: "POST", path: "/api/exoskeleton/safety/stop", body: {} },
      ts: Date.now(),
      nonce: stopNonce,
    });
    const [pingRes, stopRes] = await Promise.all([
      fetch(`${relay.url}/tunnel/call/${hostId}/api/exoskeleton/v1/e2ee/ping`)
        .then(async (r) => ({ status: r.status, doneAt: Date.now(), body: await r.json() })),
      fetch(`${relay.url}/tunnel/call/${hostId}/api/exoskeleton/v1/e2ee`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${remoteToken}`,
          "x-exo-enc": "aes-256-gcm-v1",
          "x-exo-key-id": keyId,
          "x-exo-priority": "high",
        },
        body: JSON.stringify(stopEnv),
      }).then(async (r) => ({ status: r.status, doneAt: Date.now(), body: await r.json() })),
    ]);

    const bulkResults = await Promise.all(bulkPromises);
    assert.equal(pingRes.status, 200);
    assert.equal(stopRes.status, 200);
    const decStop = decryptE2eeEnvelope({ keyBuf, keyId, envelope: stopRes.body, isResponse: true });
    assert.equal(decStop.data.emergencyStopped, true);
    const earliestBulkDone = Math.min(...bulkResults.map((b) => b.doneAt));
    assert.ok(pingRes.doneAt < earliestBulkDone, `priority ping (${pingRes.doneAt - priorityStart}ms) must finish before slow bulk`);
    assert.ok(stopRes.doneAt < earliestBulkDone, `priority stop (${stopRes.doneAt - priorityStart}ms) must finish before slow bulk`);
    assert.ok(bulkResults.every((b) => b.status === 200));

    // 3D. Forced disconnect triggers automatic exponential-backoff reconnect; offline host returns 502
    relay.disconnectHost(hostId);
    // Reconnect quickly with configured 60ms delay
    await new Promise((r) => setTimeout(r, 220));
    assert.equal(relay.isHostOnline(hostId), true);
    const afterReconnectPing = await fetch(`${relay.url}/tunnel/call/${hostId}/api/exoskeleton/v1/e2ee/ping`);
    assert.equal(afterReconnectPing.status, 200);

    // Graceful stop -> subsequent call returns crisp 502 HOST_OFFLINE
    await tunnelClient.stop();
    await new Promise((r) => setTimeout(r, 40));
    const offlineRes = await fetch(`${relay.url}/tunnel/call/${hostId}/api/exoskeleton/v1/e2ee/ping`);
    assert.equal(offlineRes.status, 502);
    const offlineJson = await offlineRes.json();
    assert.equal(offlineJson.ok, false);
    assert.equal(offlineJson.code, "HOST_OFFLINE");

    // 4. Same single-port relay concurrently runs Multi-Person E2EE Swarm Rooms (v1 compat + v2 true zero-knowledge)
    // 4A. v1 compatibility via unmodified `createCloudE2eeSwarmChannel` + real SSE stream
    const v1Creds = generateRoomCredentials({ roomName: "双信道联调群", relayUrl: relay.url });
    const v1Channel = createCloudE2eeSwarmChannel(v1Creds);
    await v1Channel.ensureReady({ createIfMissing: true });

    const sseReceived = [];
    const sseReady = new Promise((resolveReady) => {
      const unsub = v1Channel.subscribe(
        (ev) => sseReceived.push(ev),
        { onStatus: (st) => { if (st === "connected") resolveReady(); } },
      );
      cleanups.push(() => unsub());
    });
    await sseReady;

    await v1Channel.append({
      eventId: "v1-ev-001",
      kind: "chat",
      senderId: "alice",
      senderName: "Alice",
      mentions: ["Codex"],
      payload: { text: "V1_SECRET_SYNTHESIS_ROUTE_4422" },
    });

    await new Promise((resolveWait, rejectWait) => {
      const deadline = Date.now() + 3000;
      const tick = () => {
        if (sseReceived.length >= 1) return resolveWait();
        if (Date.now() > deadline) return rejectWait(new Error("等待 v1 SSE 推送超时"));
        setTimeout(tick, 25);
      };
      tick();
    });
    assert.equal(sseReceived[0].payload.text, "V1_SECRET_SYNTHESIS_ROUTE_4422");

    // 4B. True Zero-Knowledge v2 room: senderName, kind, and @mentions are encrypted inside cipher
    const v2Creds = generateRoomCredentials({ roomName: "真零知识实验室群", relayUrl: relay.url });
    const createV2 = await fetch(`${relay.url}/api/swarm/rooms`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${v2Creds.roomToken}` },
      body: JSON.stringify({ roomId: v2Creds.roomId, roomToken: v2Creds.roomToken, roomName: "room-opaque-ref" }),
    });
    assert.equal(createV2.status, 200);

    const v2EventId = "v2-opaque-ev-001";
    const v2InnerEnvelope = {
      kind: "chat",
      senderId: "chemist-alice-internal",
      senderName: "SECRET_CHEMIST_ALICE",
      senderKind: "human",
      mentions: ["SECRET_MENTION_BOB"],
      payload: { text: "SECRET_CATALYST_FORMULA_9981" },
    };
    const v2Cipher = encryptSwarmPayload(v2Creds.roomKey, v2InnerEnvelope, v2EventId);

    // Intentionally pass extra plaintext metadata fields to verify server strips & refuses to persist them in v2 mode
    const postV2 = await fetch(`${relay.url}/api/swarm/events`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${v2Creds.roomToken}` },
      body: JSON.stringify({
        roomId: v2Creds.roomId,
        eventId: v2EventId,
        envelopeVersion: 2,
        senderId: "LEAK_SENDER_ID",
        senderName: "LEAK_SENDER_NICKNAME",
        kind: "chat",
        mentions: ["LEAK_MENTION_TARGET"],
        cipher: v2Cipher,
      }),
    });
    assert.equal(postV2.status, 200);
    const postV2Json = await postV2.json();
    assert.equal(postV2Json.event.envelopeVersion, 2);
    assert.equal(postV2Json.event.opaque, true);
    assert.equal("senderName" in postV2Json.event, false);
    assert.equal("mentions" in postV2Json.event, false);

    // Fetch v2 event back and decrypt full metadata + prose locally
    const listV2 = await fetch(`${relay.url}/api/swarm/events?roomId=${encodeURIComponent(v2Creds.roomId)}`, {
      headers: { authorization: `Bearer ${v2Creds.roomToken}` },
    });
    const listV2Json = await listV2.json();
    assert.equal(listV2Json.events.length, 1);
    const decryptedV2 = decryptSwarmPayload(v2Creds.roomKey, listV2Json.events[0].cipher);
    assert.deepEqual(decryptedV2, v2InnerEnvelope);

    // Close relay to flush WAL and inspect raw SQLite bytes on disk: ZERO plaintext prose OR v2 metadata!
    await relay.close();
    const rawDbChunks = [readFileSync(dbPath)];
    if (existsSync(`${dbPath}-wal`)) rawDbChunks.push(readFileSync(`${dbPath}-wal`));
    const rawDbText = Buffer.concat(rawDbChunks).toString("latin1");

    for (const forbidden of [
      "V1_SECRET_SYNTHESIS_ROUTE_4422",
      "SECRET_CATALYST_FORMULA_9981",
      "SECRET_CHEMIST_ALICE",
      "SECRET_MENTION_BOB",
      "LEAK_SENDER_ID",
      "LEAK_SENDER_NICKNAME",
      "LEAK_MENTION_TARGET",
    ]) {
      assert.equal(rawDbText.includes(forbidden), false, `SQLite raw bytes must NOT contain plaintext: ${forbidden}`);
    }
  });

  it("discovers all 5 built-in RelayTransportRegistry peer drivers + zero-code community transports/*.json plugins", async () => {
    const root = makeTempDir("exo-transport-reg-");
    const exoHome = join(root, "exo-home");
    mkdirSync(join(exoHome, "transports"), { recursive: true });

    // Start a real relay + a real community plugin health endpoint
    const relay = await startUnifiedRelayServer({ host: "127.0.0.1", port: 0 });
    cleanups.push(() => relay.close());

    const communityEndpoint = await startHttpServer((req, res) => {
      sendJson(res, 200, { ok: true, plugin: "community-mesh-tunnel" });
    });

    // Drop community plugin manifest without modifying core code
    writeFileSync(
      join(exoHome, "transports", "community-mesh.json"),
      JSON.stringify({
        id: "community-mesh",
        label: "社区自定义网状隧道",
        description: "零改源码通过 transports/*.json 挂载的社区传输层",
        healthUrl: `${communityEndpoint.url}/health`,
        publicBaseUrl: communityEndpoint.url,
      }),
      "utf8",
    );

    const registry = createRelayTransportRegistry({
      exoHome,
      findFrpcFn: () => "",
      findCloudflaredFn: () => "",
      networkInterfacesFn: () => ({
        "Wi-Fi": [{ address: "192.168.50.88", netmask: "255.255.255.0", family: "IPv4", internal: false }],
        Tailscale: [{ address: "100.77.88.99", netmask: "255.192.0.0", family: "IPv4", internal: false }],
      }),
    });
    cleanups.push(() => registry.stopAll());

    const ids = registry.list().map((d) => d.id);
    for (const expected of ["unified-relay", "ssh-reverse", "frp", "cloudflared", "direct-lan-ipv6", "community-mesh"]) {
      assert.ok(ids.includes(expected), `missing driver: ${expected}`);
    }

    const detected = await registry.detectAll({ relayUrl: relay.url, localPort: 18956, exoHome });
    const byId = Object.fromEntries(detected.map((d) => [d.id, d]));
    assert.equal(byId["unified-relay"].available, true);
    assert.equal(byId["direct-lan-ipv6"].available, true);
    assert.equal(byId["community-mesh"].available, true);
    assert.equal(byId["community-mesh"].builtin, false);

    // Start & verify unified-relay through the uniform registry API
    const startedUnified = await registry.start("unified-relay", {
      relayUrl: relay.url,
      hostId: "reg-test-pc",
      hostToken: "registry-host-token-1234567890",
      localPort: communityEndpoint.port,
    });
    assert.equal(startedUnified.mode, "unified-relay");
    assert.equal(startedUnified.publicBaseUrl, `${relay.url}/tunnel/call/reg-test-pc`);
    const unifiedSt = await registry.status("unified-relay");
    assert.equal(unifiedSt.running, true);
    await registry.stop("unified-relay");
    assert.equal((await registry.status("unified-relay")).running, false);

    // Start & verify community plugin through the exact same registry API
    const startedCommunity = await registry.start("community-mesh");
    assert.equal(startedCommunity.mode, "community:community-mesh");
    assert.equal((await registry.status("community-mesh")).running, true);
    await registry.stop("community-mesh");
  });

  it("bridges OneBot QQ + Generic Webhook + community im-bridges/*.json with CQ:at, anti-false-wakeup, and 0-loop anti-echo", async () => {
    const root = makeTempDir("exo-im-bridge-e2e-");
    const exoHome = join(root, "exo-home");
    mkdirSync(join(exoHome, "im-bridges"), { recursive: true });

    // Verify all 3 explicit trust tiers exist with honest notices
    assert.deepEqual([...TRUST_MODES], ["native_e2ee", "opaque_transport", "plaintext_im_bridge"]);
    assert.match(TRUST_MODE_NOTICES.plaintext_im_bridge, /明文/);

    // 1. Real mock OneBot v11 HTTP server
    const oneBotSent = [];
    let nextQqMsgId = 9000;
    const oneBotSrv = await startHttpServer(async (req, res) => {
      const body = await readJsonBody(req);
      nextQqMsgId += 1;
      oneBotSent.push({ url: req.url, auth: req.headers.authorization || "", body, msgId: nextQqMsgId });
      sendJson(res, 200, { status: "ok", retcode: 0, data: { message_id: nextQqMsgId } });
    });

    // 2. Real mock Generic Webhook server
    const webhookSent = [];
    let nextWhMsgId = 5000;
    const webhookSrv = await startHttpServer(async (req, res) => {
      const body = await readJsonBody(req);
      nextWhMsgId += 1;
      webhookSent.push({ url: req.url, body, msgId: `wh-${nextWhMsgId}` });
      sendJson(res, 200, { ok: true, externalMsgId: `wh-${nextWhMsgId}` });
    });

    // 3. Community zero-code JSON IM bridge manifest
    writeFileSync(
      join(exoHome, "im-bridges", "feishu-community.json"),
      JSON.stringify({
        id: "feishu-community",
        name: "社区飞书 Webhook 桥",
        trustMode: "plaintext_im_bridge",
        outboundUrl: `${webhookSrv.url}/feishu`,
        secret: "feishu-secret-1234",
        payloadTemplate: { msg_type: "text", content: { text: "{{formattedText}}" } },
      }),
      "utf8",
    );

    const roomInbox = [];
    const deliveryReceipts = [];
    let hubRef = null;
    const registry = createImBridgeRegistry();

    const qqSecret = "qq-hmac-secret-999";
    const qqAccessToken = "qq-access-token-888";
    const qqAdapter = createOneBotQqBridge({
      id: "onebot-qq",
      apiBaseUrl: oneBotSrv.url,
      accessToken: qqAccessToken,
      webhookSecret: qqSecret,
      groupId: 778899,
      botSelfId: 10000,
      aliasMap: { "10086": "小蓝", "20088": "阿哲" },
    });
    const whAdapter = createGenericWebhookBridge({
      id: "webhook-generic",
      name: "通用团队 Webhook",
      webhookUrl: `${webhookSrv.url}/generic`,
      webhookSecret: "wh-secret-777",
    });

    registry.register(qqAdapter);
    registry.register(whAdapter);

    hubRef = createImBridgeHub({
      exoHome,
      registry,
      echoTtlMs: 120_000,
      onDeliveryReceipt: (r) => deliveryReceipts.push(r),
      onRoomMessage: async (msg) => {
        roomInbox.push(msg);
        // Simulate real room fan-out back across bridges (MUST NOT bounce back to originating adapter!)
        await hubRef.broadcastOutgoing(msg.roomId, {
          eventId: `relay-${msg.externalMsgId}`,
          senderName: msg.senderName,
          text: msg.text,
          origin: msg.origin,
        });
      },
    });

    // Community JSON bridge auto-loaded alongside built-in registered adapters
    assert.ok(registry.get("feishu-community"));
    assert.equal(registry.get("feishu-community").trustMode, "plaintext_im_bridge");

    const roomId = "room-chem-collab";
    hubRef.bindRoom({ roomId, adapterId: "onebot-qq", externalRoomId: "778899" });
    hubRef.bindRoom({ roomId, adapterId: "webhook-generic", externalRoomId: "chan-general" });

    // Mount real HTTP routes and interact strictly via real HTTP fetch
    const webServer = createMiniWebServer();
    mountImBridgeRoutes(webServer, { hub: hubRef, sendJson });
    const bridgeHttp = await startHttpServer((req, res) => { void webServer.dispatch(req, res); });

    const signQq = (rawJson) => `sha1=${createHmac("sha1", qqSecret).update(rawJson, "utf8").digest("hex")}`;

    // A. Invalid HMAC-SHA1 signature MUST be rejected (401)
    const badSigBody = JSON.stringify({
      post_type: "message",
      message_type: "group",
      group_id: 778899,
      message_id: 101,
      user_id: 20088,
      raw_message: "hello",
    });
    const badSigRes = await fetch(`${bridgeHttp.url}/api/exoskeleton/rooms/${roomId}/im-bridge/onebot-qq/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature": "sha1=0000000000000000000000000000000000000000",
        authorization: `Bearer ${qqAccessToken}`,
      },
      body: badSigBody,
    });
    assert.equal(badSigRes.status, 401);

    // B. Inbound OneBot [CQ:at,qq=10086] -> parsed to @小蓝 mention; plaintext `@all` NOT promoted; NO bounce back to QQ!
    const qqInboundPayload = JSON.stringify({
      post_type: "message",
      message_type: "group",
      self_id: 10000,
      group_id: 778899,
      message_id: 202,
      user_id: 20088,
      sender: { card: "阿哲" },
      raw_message: "[CQ:at,qq=10086] 请帮我看下核磁谱图，另外别在正文里手打 @all",
    });
    const qqInRes = await fetch(`${bridgeHttp.url}/api/exoskeleton/rooms/${roomId}/im-bridge/onebot-qq/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature": signQq(qqInboundPayload),
        authorization: `Bearer ${qqAccessToken}`,
      },
      body: qqInboundPayload,
    });
    assert.equal(qqInRes.status, 200);
    const qqInJson = await qqInRes.json();
    assert.equal(qqInJson.accepted, true);
    assert.equal(roomInbox.length, 1);
    assert.deepEqual(roomInbox[0].mentions, ["小蓝"]);
    assert.equal(roomInbox[0].mentionSource, "structured");
    assert.equal(roomInbox[0].origin, "im:onebot-qq");
    assert.match(roomInbox[0].text, /@小蓝/);
    // Origin loop guard: QQ must NOT receive its own message back, while generic webhook DOES receive cross-bridge forward
    assert.equal(oneBotSent.length, 0);
    assert.equal(webhookSent.length, 1);

    // C. Plaintext `@all` / `@所有人` without structured CQ:at MUST produce 0 wakeup mentions
    const casualAllPayload = JSON.stringify({
      post_type: "message",
      message_type: "group",
      self_id: 10000,
      group_id: 778899,
      message_id: 203,
      user_id: 20088,
      sender: { card: "阿哲" },
      raw_message: "大家只是贴了一段文档里面写了 @all 和 @所有人 不要误触发",
    });
    const casualRes = await fetch(`${bridgeHttp.url}/api/exoskeleton/rooms/${roomId}/im-bridge/onebot-qq/webhook`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature": signQq(casualAllPayload),
        authorization: `Bearer ${qqAccessToken}`,
      },
      body: casualAllPayload,
    });
    assert.equal(casualRes.status, 200);
    assert.equal(roomInbox.length, 2);
    assert.deepEqual(roomInbox[1].mentions, []);
    assert.equal(roomInbox[1].mentionSource, "none");

    // D. Outbound Exoskeleton message with `@小蓝` -> converted to `[CQ:at,qq=10086]`, sent once to QQ & Webhook
    const outEventId = "exo-ev-777";
    const broadcastRes = await hubRef.broadcastOutgoing(roomId, {
      eventId: outEventId,
      senderName: "小绿AI",
      text: "@小蓝 核磁峰值已核对完成",
    });
    assert.equal(broadcastRes.ok, true);
    assert.equal(oneBotSent.length, 1);
    assert.equal(oneBotSent[0].body.message, "[小绿AI] [CQ:at,qq=10086] 核磁峰值已核对完成");
    const returnedQqMsgId = oneBotSent[0].msgId;
    const inboxCountBeforeEcho = roomInbox.length;
    const oneBotCountBeforeEcho = oneBotSent.length;
    const webhookCountBeforeEcho = webhookSent.length;

    // E. Anti-Echo Loop Stress Test: repeatedly push back the same outbound message 3 times (same ID + new ID same text)
    const echoPayloads = [
      // Echo #1: exact externalMsgId returned by OneBot
      {
        post_type: "message",
        message_type: "group",
        group_id: 778899,
        message_id: returnedQqMsgId,
        user_id: 99999,
        sender: { nickname: "转发机器人" },
        raw_message: "[小绿AI] [CQ:at,qq=10086] 核磁峰值已核对完成",
      },
      // Echo #2: different externalMsgId, same normalized text (fingerprint layer catches it!)
      {
        post_type: "message",
        message_type: "group",
        group_id: 778899,
        message_id: returnedQqMsgId + 555,
        user_id: 99999,
        sender: { nickname: "转发机器人" },
        raw_message: "[小绿AI] @小蓝 核磁峰值已核对完成",
      },
      // Echo #3: replay of externalMsgId again
      {
        post_type: "message",
        message_type: "group",
        group_id: 778899,
        message_id: returnedQqMsgId,
        user_id: 99999,
        sender: { nickname: "转发机器人" },
        raw_message: "[小绿AI] [CQ:at,qq=10086] 核磁峰值已核对完成",
      },
    ];

    for (const payloadObj of echoPayloads) {
      const raw = JSON.stringify(payloadObj);
      const echoRes = await fetch(`${bridgeHttp.url}/api/exoskeleton/rooms/${roomId}/im-bridge/onebot-qq/webhook`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-signature": signQq(raw),
          authorization: `Bearer ${qqAccessToken}`,
        },
        body: raw,
      });
      assert.equal(echoRes.status, 200);
      const echoJson = await echoRes.json();
      assert.equal(echoJson.echoBlocked, true);
      assert.equal(echoJson.receiptUpdated, true);
      assert.equal(echoJson.matchedEventId, outEventId);
    }

    // Echo on generic webhook side too (same externalMsgId returned by webhookSrv)
    const lastWh = webhookSent.at(-1);
    const whEchoRes = await fetch(`${bridgeHttp.url}/api/exoskeleton/rooms/${roomId}/im-bridge/webhook-generic/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-webhook-secret": "wh-secret-777" },
      body: JSON.stringify({
        externalRoomId: "chan-general",
        externalMsgId: lastWh.msgId,
        senderId: "bot",
        senderName: "WebhookBot",
        text: lastWh.body.text,
      }),
    });
    assert.equal(whEchoRes.status, 200);
    const whEchoJson = await whEchoRes.json();
    assert.equal(whEchoJson.echoBlocked, true);

    // STRICT ASSERTION: ZERO room re-emissions & ZERO outbound echo loops!
    assert.equal(roomInbox.length, inboxCountBeforeEcho);
    assert.equal(oneBotSent.length, oneBotCountBeforeEcho);
    assert.equal(webhookSent.length, webhookCountBeforeEcho);
    assert.ok(deliveryReceipts.some((r) => r.eventId === outEventId && r.adapterId === "onebot-qq"));
    const deliveryRec = hubRef.getDeliveryRecord(roomId, "onebot-qq", outEventId);
    assert.ok(deliveryRec && deliveryRec.echoConfirmedAt > 0);

    // F. Inspect GET /api/exoskeleton/im-bridges & summary_only redaction on community feishu-community bridge
    const bindRes = await fetch(`${bridgeHttp.url}/api/exoskeleton/rooms/${roomId}/im-bridge/feishu-community/bind`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ externalRoomId: "oc_feishu_1", syncMode: "summary_only" }),
    });
    assert.equal(bindRes.status, 200);
    const listRes = await fetch(`${bridgeHttp.url}/api/exoskeleton/im-bridges`);
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.protocol, "exo-im-bridge-v1");
    assert.ok(listJson.adapters.some((a) => a.id === "feishu-community"));

    await hubRef.broadcastOutgoing(roomId, {
      eventId: "exo-secret-summary-test",
      senderName: "测试员",
      text: "请不要泄露 sk-abcdef1234567890secret 密钥",
      skipAdapters: ["onebot-qq", "webhook-generic"],
    });
    const feishuPost = webhookSent.find((w) => w.url === "/feishu");
    assert.ok(feishuPost, "community feishu bridge should have received outbound POST");
    assert.equal(feishuPost.body.msg_type, "text");
    assert.equal(feishuPost.body.content.text.includes("sk-abcdef1234567890secret"), false);
    assert.match(feishuPost.body.content.text, /\[已脱敏凭据\]/);

    // G. Persistent dedup map survives service restarts & >120s delayed deliveries (0 duplicate inbox / 0 echo loops)
    const dedupFilePath = hubRef.getDedupPath();
    assert.equal(dedupFilePath, join(exoHome, "im-bridges", "dedup-map.json"));
    assert.equal(existsSync(dedupFilePath), true);
    const persistedJson = JSON.parse(readFileSync(dedupFilePath, "utf8"));
    assert.ok(persistedJson.entries.some((e) => e.adapterId === "onebot-qq" && e.externalMsgId === String(returnedQqMsgId) && e.eventId === outEventId));

    // Simulate full daemon restart 10 minutes later (far beyond 120s sliding window, empty in-memory maps!)
    const restartedNow = Date.now() + 10 * 60 * 1000;
    const restartedInbox = [];
    const restartedReceipts = [];
    const restartedRegistry = createImBridgeRegistry();
    restartedRegistry.register(qqAdapter);
    const restartedHub = createImBridgeHub({
      exoHome,
      registry: restartedRegistry,
      echoTtlMs: 120_000,
      nowFn: () => restartedNow,
      onRoomMessage: (m) => restartedInbox.push(m),
      onDeliveryReceipt: (r) => restartedReceipts.push(r),
    });
    // Ensure loadCommunityBridges did not choke on dedup-map.json
    const reloadSummary = restartedHub.loadCommunityBridges(exoHome);
    assert.equal(reloadSummary.errors.length, 0);
    restartedHub.bindRoom({ roomId, adapterId: "onebot-qq", externalRoomId: "778899" });

    // 1) Delayed outbound echo after restart -> still recognized as echo (0 inbox, receipt updated!)
    const lateEchoRaw = JSON.stringify({
      post_type: "message",
      message_type: "group",
      group_id: 778899,
      message_id: returnedQqMsgId,
      user_id: 99999,
      sender: { nickname: "延迟回声" },
      raw_message: "即使文本变了仅凭持久化 ID 也认出是同一条外发",
    });
    const lateEchoRes = await restartedHub.handleInboundWebhook({
      roomId,
      adapterId: "onebot-qq",
      req: { headers: { "x-signature": signQq(lateEchoRaw), authorization: `Bearer ${qqAccessToken}` } },
      body: JSON.parse(lateEchoRaw),
      rawBody: Buffer.from(lateEchoRaw, "utf8"),
    });
    assert.equal(lateEchoRes.echoBlocked, true);
    assert.equal(lateEchoRes.matchedEventId, outEventId);
    assert.equal(restartedReceipts.length, 1);

    // 2) Delayed inbound retry of message_id=202 after restart -> recognized as duplicate (0 duplicate room messages!)
    const lateRetryRes = await restartedHub.handleInboundWebhook({
      roomId,
      adapterId: "onebot-qq",
      req: { headers: { "x-signature": signQq(qqInboundPayload), authorization: `Bearer ${qqAccessToken}` } },
      body: JSON.parse(qqInboundPayload),
      rawBody: Buffer.from(qqInboundPayload, "utf8"),
    });
    assert.equal(lateRetryRes.duplicate, true);
    assert.equal(restartedInbox.length, 0);

    // H. Out-of-order echo arrival (webhook arrives BEFORE sendOutgoing resolves) + FIFO maxEntries cap
    const oooHome = makeTempDir("exo-im-ooo-");
    let resolveSlowSend;
    const oooRegistry = createImBridgeRegistry();
    oooRegistry.register({
      id: "ooo-bridge",
      name: "乱序测试桥",
      trustMode: "plaintext_im_bridge",
      verifyInbound: () => ({ ok: true }),
      parseIncoming: (b) => b,
      sendOutgoing: () => new Promise((res) => { resolveSlowSend = res; }),
      capabilities: () => ({ supportsMentions: false, supportsAttachments: false, supportsThread: false }),
    });
    const oooInbox = [];
    const oooHub = createImBridgeHub({
      exoHome: oooHome,
      registry: oooRegistry,
      maxDedupEntries: 3,
      onRoomMessage: (m) => oooInbox.push(m),
    });
    oooHub.bindRoom({ roomId: "r-ooo", adapterId: "ooo-bridge", externalRoomId: "ext-1" });

    // Fire outbound send without awaiting yet
    const sendPromise = oooHub.broadcastOutgoing("r-ooo", {
      eventId: "ev-ooo-1",
      senderName: "主机",
      text: "乱序消息测试内容",
    });
    // Platform pushes echo BEFORE HTTP send response even returns!
    const earlyEcho = await oooHub.handleInboundWebhook({
      roomId: "r-ooo",
      adapterId: "ooo-bridge",
      req: { headers: {} },
      body: { externalRoomId: "ext-1", externalMsgId: "ext-msg-ooo-99", senderId: "bot", senderName: "bot", text: "[主机] 乱序消息测试内容", mentions: [] },
    });
    assert.equal(earlyEcho.echoBlocked, true);
    assert.equal(earlyEcho.matchedEventId, "ev-ooo-1");
    assert.equal(oooInbox.length, 0);
    // Now slow send finishes and returns the same externalMsgId -> merges cleanly without duplicating
    resolveSlowSend({ ok: true, externalMsgId: "ext-msg-ooo-99" });
    await sendPromise;
    assert.equal(oooHub.getDedupSize(), 1);

    // FIFO trim verification: add 4 more inbound messages under maxDedupEntries=3 -> disk keeps latest 3
    for (let i = 1; i <= 4; i += 1) {
      await oooHub.handleInboundWebhook({
        roomId: "r-ooo",
        adapterId: "ooo-bridge",
        req: { headers: {} },
        body: { externalRoomId: "ext-1", externalMsgId: `fifo-${i}`, senderId: "u1", senderName: "U", text: `msg ${i}`, mentions: [] },
      });
    }
    assert.equal(oooHub.getDedupSize(), 3);
    const fifoSaved = JSON.parse(readFileSync(oooHub.getDedupPath(), "utf8"));
    assert.deepEqual(fifoSaved.entries.map((e) => e.externalMsgId), ["fifo-2", "fifo-3", "fifo-4"]);
  });

  it("handles seamless host replacement, >64KB RFC 6455 extended-length frames, and HTTP long-poll fallback", async () => {
    const relay = await startUnifiedRelayServer({ host: "127.0.0.1", port: 0 });
    cleanups.push(() => relay.close());

    // Local echo server that verifies remote markers & echoes body length
    const localEcho = await startHttpServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const buf = Buffer.concat(chunks);
      sendJson(res, 200, {
        ok: true,
        bytes: buf.length,
        viaUnified: req.headers["x-exo-via-unified-relay"] || "",
      });
    });

    const hostId = "pc-replace-test";
    const hostToken = "replace-host-token-1234567890";

    // Client 1 connects
    const c1 = createUnifiedRelayClient({ relayUrl: relay.url, hostId, hostToken, localPort: localEcho.port, reconnectDelaysMs: [5000] });
    cleanups.push(() => c1.stop());
    c1.start();
    await c1.waitUntilConnected(5000);

    // Client 2 connects with the SAME hostToken -> seamlessly replaces Client 1 without losing online state
    const c2 = createUnifiedRelayClient({ relayUrl: relay.url, hostId, hostToken, localPort: localEcho.port, reconnectDelaysMs: [5000] });
    cleanups.push(() => c2.stop());
    c2.start();
    await c2.waitUntilConnected(5000);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(relay.isHostOnline(hostId), true);

    // Send a 300KB payload (>64KB uint16 threshold -> exercises RFC 6455 64-bit extended frame length!)
    const bigPayload = Buffer.alloc(300 * 1024, 0x61);
    const bigRes = await fetch(`${relay.url}/tunnel/call/${hostId}/api/workbench-v2/mobile/upload`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: bigPayload,
    });
    assert.equal(bigRes.status, 200);
    const bigJson = await bigRes.json();
    assert.equal(bigJson.bytes, 300 * 1024);
    assert.equal(bigJson.viaUnified, "1");

    await c1.stop();
    await c2.stop();

    // HTTP Long-Poll Fallback (for proxies that strip WebSocket upgrades)
    const pollHostId = "pc-poll-fallback";
    const pollToken = "poll-host-token-1234567890";
    const pollPromise = fetch(`${relay.url}/tunnel/host/${pollHostId}/poll?waitMs=4000`, {
      method: "POST",
      headers: { authorization: `Bearer ${pollToken}` },
    }).then((r) => r.json());

    await new Promise((r) => setTimeout(r, 40));
    const callPromise = fetch(`${relay.url}/tunnel/call/${pollHostId}/api/exoskeleton/v1/e2ee/ping`);

    const polled = await pollPromise;
    assert.equal(polled.ok, true);
    assert.equal(polled.frames.length, 1);
    const reqFrame = polled.frames[0];
    assert.equal(reqFrame.path, "/api/exoskeleton/v1/e2ee/ping");

    const replyRes = await fetch(`${relay.url}/tunnel/host/${pollHostId}/reply`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${pollToken}` },
      body: JSON.stringify({
        reqId: reqFrame.reqId,
        status: 200,
        headers: { "content-type": "application/json" },
        bodyB64: Buffer.from(JSON.stringify({ ok: true, via: "http-long-poll" }), "utf8").toString("base64"),
      }),
    });
    assert.equal(replyRes.status, 200);

    const mobileResp = await callPromise;
    assert.equal(mobileResp.status, 200);
    assert.deepEqual(await mobileResp.json(), { ok: true, via: "http-long-poll" });
  });

  it("detects blackhole heartbeat pongTimeout, closes stale socket, and reconnects automatically", async () => {
    const events = [];
    let attempt = 0;
    const closedSockets = [];

    class FakeBlackholeWs extends EventTarget {
      static OPEN = 1;
      static CLOSED = 3;
      constructor(url) {
        super();
        this.url = url;
        this.readyState = FakeBlackholeWs.OPEN;
        this.attemptIndex = ++attempt;
        this.sent = [];
        queueMicrotask(() => {
          this.dispatchEvent(new Event("open"));
        });
      }
      send(raw) {
        this.sent.push(raw);
        let msg = null;
        try { msg = JSON.parse(raw); } catch {}
        // First connection is a network blackhole (drops all pings, never replies pong).
        // Second connection replies pong normally.
        if (this.attemptIndex >= 2 && msg?.type === "ping") {
          queueMicrotask(() => {
            if (this.readyState === FakeBlackholeWs.OPEN) {
              this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "pong", ts: Date.now() }) }));
            }
          });
        }
      }
      close(code, reason) {
        this.readyState = FakeBlackholeWs.CLOSED;
        closedSockets.push({ attemptIndex: this.attemptIndex, code, reason });
        // Intentionally do NOT emit "close" immediately on blackhole socket to prove timeout handler does not hang.
      }
    }

    const client = createUnifiedRelayClient({
      relayUrl: "http://127.0.0.1:18960",
      hostId: "pc-pong-timeout",
      hostToken: "pong-timeout-host-token-123456",
      localPort: 18956,
      pingIntervalMs: 35,
      pongTimeoutMs: 90,
      reconnectDelaysMs: [30, 60],
      WebSocketImpl: FakeBlackholeWs,
      onStatus: (st) => events.push(st.state),
    });
    cleanups.push(() => client.stop());

    client.start();
    await client.waitUntilConnected(1000);
    assert.equal(attempt, 1);

    // Wait for pongTimeout to fire and trigger reconnect to attempt #2
    await new Promise((resolveWait, rejectWait) => {
      const deadline = Date.now() + 2000;
      const tick = () => {
        if (attempt >= 2 && client.status().connected && client.status().heartbeatTimeouts >= 1) return resolveWait();
        if (Date.now() > deadline) return rejectWait(new Error(`expected heartbeat timeout reconnect, got attempt=${attempt}, status=${JSON.stringify(client.status())}`));
        setTimeout(tick, 20);
      };
      tick();
    });

    assert.ok(closedSockets.some((c) => c.attemptIndex === 1 && c.reason === "heartbeat_timeout"));
    assert.ok(events.includes("reconnecting"));
    assert.ok(client.status().heartbeatTimeouts >= 1);
    assert.equal(client.status().connected, true);

    // Hold open > 150ms on healthy connection #2 to verify normal pong prevents spurious timeouts
    const timeoutsBefore = client.status().heartbeatTimeouts;
    await new Promise((r) => setTimeout(r, 160));
    assert.equal(client.status().heartbeatTimeouts, timeoutsBefore);
    assert.equal(client.status().connected, true);
    await client.stop();
  });

  it("forwards /api/exoskeleton/v1/e2ee/stream WebSocket upgrade end-to-end through unified relay with strict path & auth enforcement", async () => {
    const observedFrames = [];
    const relay = await startUnifiedRelayServer({
      host: "127.0.0.1",
      port: 0,
      onTunnelFrame: (info) => observedFrames.push(JSON.stringify(info)),
    });
    cleanups.push(() => relay.close());

    const remoteToken = `stream-bearer-${randomBytes(12).toString("hex")}`;
    const e2eeKeyBuf = randomBytes(32);
    const e2eeKeyB64 = e2eeKeyBuf.toString("base64");
    const keyId = computeKeyId(e2eeKeyBuf);

    const e2eeStream = createE2eeStreamServer({
      getKeyMeta: () => ({ keyBuf: e2eeKeyBuf, e2eeKey: e2eeKeyB64, keyId }),
      verifyBearerToken: (tok) => tok === remoteToken,
      pingIntervalMs: 0,
    });
    cleanups.push(() => e2eeStream.dispose());

    const localHostSrv = await startHttpServer((_req, res) => {
      sendJson(res, 426, { ok: false, error: "exo-e2ee-v1 required" });
    });
    e2eeStream.attachUpgradeHandler(localHostSrv.server);

    const hostId = "pc-stream-relay-01";
    const hostToken = `stream-host-tok-${randomBytes(12).toString("hex")}`;
    const tunnelClient = createUnifiedRelayClient({
      relayUrl: relay.url,
      hostId,
      hostToken,
      localPort: localHostSrv.port,
      reconnectDelaysMs: [60, 120],
    });
    cleanups.push(() => tunnelClient.stop());
    tunnelClient.start();
    await tunnelClient.waitUntilConnected(3000);

    const wsRelayBase = relay.url.replace("http://", "ws://");

    // 1. Disallowed WS path MUST be rejected (403)
    await assert.rejects(
      () => new Promise((ok, fail) => {
        const badPathWs = new WebSocket(`${wsRelayBase}/tunnel/call/${hostId}/api/exoskeleton/other/ws`, {
          headers: { Authorization: `Bearer ${remoteToken}` },
        });
        badPathWs.addEventListener("open", () => { badPathWs.close(); ok(); });
        badPathWs.addEventListener("error", () => fail(new Error("forbidden")));
      }),
    );

    // 2. Wrong Bearer token MUST be rejected by local e2ee-stream (401 propagated)
    await assert.rejects(
      () => new Promise((ok, fail) => {
        const badAuthWs = new WebSocket(`${wsRelayBase}/tunnel/call/${hostId}/api/exoskeleton/v1/e2ee/stream`, {
          headers: { Authorization: "Bearer wrong-token" },
        });
        badAuthWs.addEventListener("open", () => { badAuthWs.close(); ok(); });
        badAuthWs.addEventListener("error", () => fail(new Error("unauthorized")));
      }),
    );

    // 3. Valid Bearer token completes full RFC 6455 + HKDF/GCM E2EE handshake & encrypted ping/pong over unified relay
    const mobileWs = new WebSocket(`${wsRelayBase}/tunnel/call/${hostId}/api/exoskeleton/v1/e2ee/stream`, {
      headers: { Authorization: `Bearer ${remoteToken}` },
    });
    cleanups.push(() => { try { mobileWs.close(); } catch {} });

    await new Promise((ok, fail) => {
      mobileWs.addEventListener("open", () => ok(), { once: true });
      mobileWs.addEventListener("error", () => fail(new Error("mobile stream failed to open")), { once: true });
    });

    const deviceId = "phone-stream-01";
    const clientNonceB64 = randomBytes(32).toString("base64");
    const clientAuthTagB64 = computeClientHelloAuthTag({ keyBuf: e2eeKeyBuf, clientNonceB64, deviceId });

    const nextMsg = () => new Promise((resolveMsg, rejectMsg) => {
      const timer = setTimeout(() => rejectMsg(new Error("stream message timeout")), 3000);
      mobileWs.addEventListener("message", (ev) => {
        clearTimeout(timer);
        resolveMsg(JSON.parse(String(ev.data)));
      }, { once: true });
    });

    const helloOkPromise = nextMsg();
    mobileWs.send(JSON.stringify({ type: "hello", v: 1, deviceId, keyId, clientNonceB64, clientAuthTagB64 }));
    const helloOk = await helloOkPromise;
    assert.equal(helloOk.type, "hello_ok");
    const keys = deriveStreamKeys({ keyBuf: e2eeKeyBuf, clientNonce: clientNonceB64, serverNonce: helloOk.serverNonceB64 });
    assert.equal(verifyHelloOkAuthTag({ s2cKey: keys.s2cKey, clientNonceB64, serverNonceB64: helloOk.serverNonceB64, deviceId, authTagB64: helloOk.authTagB64 }), true);

    const pongPromise = nextMsg();
    const encPing = encryptStreamFrame({
      keyBuf: keys.c2sKey,
      direction: "c2s",
      seq: 1,
      deviceId,
      payloadObj: { type: "ping", ts: 123456789, secretTag: "STREAM_SECRET_MARKER_9911" },
    });
    mobileWs.send(JSON.stringify(encPing));
    const encPong = await pongPromise;
    const decPong = decryptStreamFrame({ keyBuf: keys.s2cKey, direction: "s2c", deviceId, envelope: encPong });
    assert.equal(decPong.payload.type, "pong");
    assert.equal(decPong.payload.ts, 123456789);

    // Zero-knowledge check: relay never saw inner encrypted payload marker
    assert.equal(observedFrames.join("\n").includes("STREAM_SECRET_MARKER_9911"), false);
    mobileWs.close(1000, "done");
  });
});
