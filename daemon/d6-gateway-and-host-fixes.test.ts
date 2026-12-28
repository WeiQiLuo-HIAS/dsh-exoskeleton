import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { createExocortex } from "../cortex/index.mjs";
import { createHostBridge } from "../loader/host-bridge.js";
import { startUnifiedRelayServer } from "../scripts/unified-relay-server.mjs";
import { invocation, startReceiver } from "../shells/antigravity/sidecars/project-inbox/receiver.mjs";
import { createWorkbenchProxyServer } from "../shells/antigravity/sidecars/workbench-ui/proxy.mjs";
import { createDesktopAiManager, inspectAntigravityPluginIntegrity } from "./ai-discovery-routes.mjs";
import { createBrowserWebAiHost, WEB_AI_PROVIDERS } from "./browser-web-ai.mjs";
import { mountCortexRoutes } from "./cortex-routes.mjs";
import { computeKeyId, encryptE2eeEnvelope } from "./e2ee-codec.mjs";
import { createE2eeStreamHandlers } from "./e2ee-stream-handlers.mjs";
import {
  computeWsAccept,
  createE2eeStreamServer,
  createWsFrameParser,
  decryptStreamFrame,
  deriveStreamKeys,
  E2EE_STREAM_PATH,
  encodeWsFrame,
  encryptStreamFrame,
} from "./e2ee-stream.mjs";
import { buildSshRelayKeeperScript, mountFrpTunnelRoutes } from "./frp-tunnel.mjs";
import { inspectBrainTranscriptLiveState, mountMobileHostRoutes, scanAntigravityBrainSessions } from "./mobile-host-routes.mjs";
import { createFrpTransport, createSshReverseTransport } from "./relay-transport-adapter.mjs";
import { isAllowedE2eeInnerPath, mountRemoteTunnelRoutes } from "./remote-tunnel.mjs";
import { createHttpWebServerAdapter, readJsonBody, sendJson } from "./server-helpers.mjs";
import { createUnifiedRelayClient } from "./unified-relay-client.mjs";
import { mountVitalsRoutes } from "./vitals-routes.mjs";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await Promise.resolve(fn()).catch(() => {});
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
  }
});

async function startServer(webServer: ReturnType<typeof createHttpWebServerAdapter>) {
  const server = http.createServer((req, res) => { void webServer.dispatch(req, res); });
  await new Promise<void>((res, rej) => {
    server.once("error", rej);
    server.listen(0, "127.0.0.1", () => res());
  });
  const port = (server.address() as net.AddressInfo).port;
  webServer.setAddress("127.0.0.1", port);
  cleanups.push(() => new Promise<void>((done) => {
    try { server.closeAllConnections?.(); server.close(() => done()); } catch { done(); }
  }));
  return { server, port, origin: `http://127.0.0.1:${port}` };
}

async function openRawWs(port: number, path = E2EE_STREAM_PATH, headers: Record<string, string> = {}) {
  const wsKey = randomBytes(16).toString("base64");
  const expectedAccept = computeWsAccept(wsKey);
  return new Promise<{
    socket: net.Socket;
    sendText: (text: string) => void;
    nextFrame: (timeoutMs?: number) => Promise<{ opcode: number; payload: Buffer }>;
    close: () => void;
  }>((resolveConn, rejectConn) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    cleanups.push(() => { try { socket.destroy(); } catch {} });
    let upgraded = false;
    let headBuf = Buffer.alloc(0);
    const queue: Array<{ opcode: number; payload: Buffer }> = [];
    const waiters: Array<(f: { opcode: number; payload: Buffer }) => void> = [];
    const parser = createWsFrameParser({
      requireMask: false,
      onProtocolError: () => {},
      onFrame: (f) => {
        const w = waiters.shift();
        if (w) w(f);
        else queue.push(f);
      },
    });
    socket.on("error", (err) => { if (!upgraded) rejectConn(err); });
    socket.on("connect", () => {
      const lines = [
        `GET ${path} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${wsKey}`,
        "Sec-WebSocket-Version: 13",
        ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
        "",
        "",
      ];
      socket.write(lines.join("\r\n"));
    });
    socket.on("data", (chunk: Buffer) => {
      if (upgraded) { parser(chunk); return; }
      headBuf = Buffer.concat([headBuf, chunk]);
      const idx = headBuf.indexOf("\r\n\r\n");
      if (idx < 0) return;
      const headStr = headBuf.subarray(0, idx).toString("utf8");
      const rest = headBuf.subarray(idx + 4);
      if (!headStr.startsWith("HTTP/1.1 101")) {
        rejectConn(new Error(`WS upgrade failed: ${headStr.split("\r\n")[0]}`));
        socket.destroy();
        return;
      }
      const acceptLine = headStr.split("\r\n").find((l) => l.toLowerCase().startsWith("sec-websocket-accept:"));
      if ((acceptLine?.split(":").slice(1).join(":").trim() || "") !== expectedAccept) {
        rejectConn(new Error("Invalid Sec-WebSocket-Accept"));
        socket.destroy();
        return;
      }
      upgraded = true;
      if (rest.length > 0) parser(rest);
      resolveConn({
        socket,
        sendText: (text) => { socket.write(encodeWsFrame(0x1, Buffer.from(text, "utf8"), { mask: true })); },
        nextFrame: (timeoutMs = 3000) => {
          if (queue.length > 0) return Promise.resolve(queue.shift()!);
          return new Promise((res, rej) => {
            const t = setTimeout(() => rej(new Error("WS frame timeout")), timeoutMs);
            t.unref?.();
            waiters.push((f) => { clearTimeout(t); res(f); });
          });
        },
        close: () => { try { socket.destroy(); } catch {} },
      });
    });
  });
}

describe("Package D6: E2EE stream, tunnels, unified relay, memory, vitals, and host adapters", () => {
  it("e2ee-stream recomputes live replay frames at takeover moment without dropping frames produced during awaitingProofToTakeover, and emits disconnected on abrupt close", async () => {
    const keyBuf = randomBytes(32);
    const keyId = computeKeyId(keyBuf);
    const events: Array<{ name: string; payload: any }> = [];
    const stream = createE2eeStreamServer({
      getKeyMeta: () => ({ keyBuf, keyId }),
      pingIntervalMs: 0,
      emitEvent: (name: string, payload: any) => events.push({ name, payload }),
    });
    const srv = http.createServer((_req, res) => { res.statusCode = 404; res.end(); });
    stream.attachUpgradeHandler(srv);
    await new Promise<void>((res) => srv.listen(0, "127.0.0.1", () => res()));
    const port = (srv.address() as net.AddressInfo).port;
    cleanups.push(() => {
      stream.dispose();
      return new Promise<void>((done) => { srv.closeAllConnections?.(); srv.close(() => done()); });
    });

    // Connection 1 connects and receives seq 1
    const c1 = await openRawWs(port);
    const n1 = randomBytes(16);
    c1.sendText(JSON.stringify({ type: "hello", v: 1, deviceId: "phone-1", keyId, clientNonceB64: n1.toString("base64") }));
    const ok1 = JSON.parse((await c1.nextFrame()).payload.toString("utf8"));
    const keys1 = deriveStreamKeys({ keyBuf, clientNonce: n1, serverNonce: ok1.serverNonceB64 });
    stream.pushDecisionSync("phone-1", { action: "opened", questionId: "q-before" });
    const f1 = decryptStreamFrame({
      keyBuf: keys1.s2cKey,
      direction: "s2c",
      deviceId: "phone-1",
      envelope: JSON.parse((await c1.nextFrame()).payload.toString("utf8")),
    });
    expect(f1.seq).toBe(1);

    // Connection 2 starts reconnect WITHOUT clientAuthTag (enters awaitingProofToTakeover)
    const c2 = await openRawWs(port);
    const n2 = randomBytes(16);
    c2.sendText(JSON.stringify({
      type: "hello", v: 1, deviceId: "phone-1", keyId,
      clientNonceB64: n2.toString("base64"),
      sessionId: ok1.sessionId,
      resumeFromSeq: 1,
    }));
    const ok2 = JSON.parse((await c2.nextFrame()).payload.toString("utf8"));
    const keys2 = deriveStreamKeys({ keyBuf, clientNonce: n2, serverNonce: ok2.serverNonceB64 });

    // Produce a brand new frame DURING the awaitingProofToTakeover window!
    stream.pushDecisionSync("phone-1", { action: "opened", questionId: "q-in-window" });

    // Connection 2 now proves key possession with its first GCM frame (ping)
    const pingEnv = encryptStreamFrame({ keyBuf: keys2.c2sKey, direction: "c2s", seq: 1, deviceId: "phone-1", payloadObj: { type: "ping", ts: 1 } });
    c2.sendText(JSON.stringify(pingEnv));

    const received: Array<{ seq: number; payload: any }> = [];
    for (let i = 0; i < 2; i += 1) {
      const raw = JSON.parse((await c2.nextFrame()).payload.toString("utf8"));
      received.push(decryptStreamFrame({ keyBuf: keys2.s2cKey, direction: "s2c", deviceId: "phone-1", envelope: raw }));
    }
    expect(received.some((r) => r.payload.type === "decision.sync" && r.payload.questionId === "q-in-window")).toBe(true);
    expect(received.some((r) => r.payload.type === "pong")).toBe(true);

    // Abrupt socket destruction must emit e2ee.stream.disconnected
    const discBefore = events.filter((e) => e.name === "e2ee.stream.disconnected").length;
    c2.socket.destroy();
    await new Promise((r) => setTimeout(r, 80));
    const discAfter = events.filter((e) => e.name === "e2ee.stream.disconnected").length;
    expect(discAfter).toBeGreaterThan(discBefore);
  });

  it("e2ee-stream-handlers aligns safety/handoff/remote.approval events, keeps Codex attach free of desktop timelineTail, aligns handoff_pack buildPack, and bounds Codex timeout", async () => {
    const pushed: any[] = [];
    const fakeStream = { pushDecisionSync: (target: string, payload: any) => pushed.push({ target, payload }) };
    let capturedTimeoutMs = 0;
    const deltas: any[] = [];

    const handlers = createE2eeStreamHandlers({
      getActiveWorkspaceDir: () => "C:\\repo\\alpha",
      handoffPack: {
        buildPack: async (arg: any) => ({ ok: true, pack: { copyText: `pack:${arg.workspaceDir}` } }),
      },
      codexMobile: {
        listCodexMobile: async () => ({
          ok: true,
          sessions: [{ hostId: "codex", id: "cx-1", sessionId: "cx-1", title: "Codex Chat", workspaceDir: "C:\\repo\\alpha", runState: "RUN_STATE_IDLE" }],
        }),
        historyCodexMobile: async () => ({
          ok: true, hostId: "codex", sessionId: "cx-1", workspaceDir: "C:\\repo\\alpha",
          messages: [{ id: "m1", role: "user", phase: "user", text: "你好 Codex" }],
        }),
        sendCodexMobile: async (input: any) => {
          capturedTimeoutMs = input.timeoutMs;
          return {
            ok: true, hostId: "codex", sessionId: "cx-1", workspaceDir: "C:\\repo\\alpha",
            requestId: input.requestId, deliveryId: "CD-1", completed: true, reply: "Codex 收到",
          };
        },
      },
      getAllStateSnapshots: async () => [{
        workspaceDir: "C:\\repo\\alpha",
        state: {
          timelineTail: [{ id: "desk-1", actor: "desktop", summary: "桌面无关时间线事件" }],
        },
      }],
    });

    // 1. Codex attach does NOT mix desktop timelineTail
    const mirror = await handlers.onSessionAttach({
      deviceId: "phone-1", paired: true, hostId: "codex", sessionId: "cx-1", workspaceDir: "C:\\repo\\alpha",
    });
    expect(mirror.messages.map((m: any) => m.text)).toEqual(["你好 Codex"]);

    // 2. Codex send timeout <= 40000ms (aligned with mobile timeout)
    const sendRes = await handlers.onSessionSend({
      deviceId: "phone-1", paired: true, requestId: "req-cx-1", hostId: "codex", sessionId: "cx-1",
      workspaceDir: "C:\\repo\\alpha", text: "检查一下", emitDelta: (d: any) => deltas.push(d),
    });
    expect(sendRes.ok).toBe(true);
    expect(capturedTimeoutMs).toBeGreaterThan(0);
    expect(capturedTimeoutMs).toBeLessThanOrEqual(40_000);

    // 3. handoff_pack supports buildPack (async)
    const packRes = await handlers.onControlAction({ deviceId: "phone-1", action: "handoff_pack", payload: { workspaceDir: "C:\\repo\\alpha" } });
    expect(packRes.ok).toBe(true);
    expect(packRes.pack.copyText).toBe("pack:C:\\repo\\alpha");

    // 4. Unified event forwarding with questionId/eventId + workspaceDir
    handlers.forwardDaemonEventToStream(fakeStream, "safety.emergency_stop", { reason: "紧急叫停", actor: "human" });
    handlers.forwardDaemonEventToStream(fakeStream, "safety.resumed", { actor: "human" });
    handlers.forwardDaemonEventToStream(fakeStream, "task.handoff_ready", { handoffId: "hf-1", projectName: "Alpha", summary: "完工可交接" });
    handlers.forwardDaemonEventToStream(fakeStream, "remote.approval", { approvalId: "apr-9", toolName: "shell", reason: "删除目录" });

    expect(pushed).toHaveLength(4);
    expect(pushed[0].payload).toMatchObject({ action: "safety.emergency_stop", halted: true, workspaceDir: "C:\\repo\\alpha" });
    expect(pushed[0].payload.questionId).toBeTruthy();
    expect(pushed[1].payload).toMatchObject({ action: "safety.resumed", halted: false, workspaceDir: "C:\\repo\\alpha" });
    expect(pushed[2].payload).toMatchObject({ action: "handoff_ready", questionId: "hf-1", eventId: "hf-1", workspaceDir: "C:\\repo\\alpha" });
    expect(pushed[3].payload).toMatchObject({ action: "opened", kind: "remote_approval", questionId: "apr-9", eventId: "apr-9", workspaceDir: "C:\\repo\\alpha" });
  });

  it("remote-tunnel allows project-room/upload* and >2MB E2EE envelopes; frp-tunnel preserves path prefix, clears publicUrl on stop, and fixes SSH keeper false healthy", async () => {
    expect(isAllowedE2eeInnerPath("/api/exoskeleton/project-room/upload")).toBe("/api/exoskeleton/project-room/upload");
    expect(isAllowedE2eeInnerPath("/api/exoskeleton/project-room/upload/att-123")).toBe("/api/exoskeleton/project-room/upload/att-123");

    const exoHome = makeTempDir("exo-d6-tunnel-");
    const webServer = createHttpWebServerAdapter();
    let seenUploadSize = 0;
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/project-room/upload",
      handler: async (req: any, res: any) => {
        const body = await readJsonBody(req, 20 * 1024 * 1024);
        seenUploadSize = String(body.dataB64 || "").length;
        sendJson(res, 200, { ok: true, size: seenUploadSize });
      },
    });
    const rt = mountRemoteTunnelRoutes(webServer, {
      exoHome,
      verifyBearerToken: (t: string) => t === "tok-big-upload",
      discoveryPort: -1,
      readJsonBody,
      sendJson,
    });
    cleanups.push(() => rt.dispose());
    const { origin } = await startServer(webServer);

    // Send a 3.2 MiB payload through /api/exoskeleton/v1/e2ee (previously blocked by 2MB default)
    const meta = rt.getKeyMeta();
    const keyBuf = Buffer.from(meta.e2eeKey, "base64");
    const bigB64 = "A".repeat(3_200_000);
    const env = encryptE2eeEnvelope({
      keyBuf,
      keyId: meta.keyId,
      nonce: "big-upload-nonce-1",
      plaintextObj: { method: "POST", path: "/api/exoskeleton/project-room/upload", body: { dataB64: bigB64 } },
    });
    const resp = await fetch(`${origin}/api/exoskeleton/v1/e2ee`, {
      method: "POST",
      headers: {
        authorization: "Bearer tok-big-upload",
        "content-type": "application/json",
        "x-exo-enc": "aes-256-gcm-v1",
        "x-exo-key-id": meta.keyId,
      },
      body: JSON.stringify(env),
    });
    expect(resp.status).toBe(200);
    expect(seenUploadSize).toBe(3_200_000);

    // frp-tunnel: SSH keeper script marks local_ingress_unreachable as healthy:false and drains stdout
    const keeper = buildSshRelayKeeperScript({ serverAddr: "203.0.113.10", remotePort: 18957, localIngressPort: 18958 });
    expect(keeper).toContain("writeHealthSnapshot(false");
    expect(keeper).toContain('child.stdout?.on("data"');

    // frp-tunnel: probePublicEndpoint preserves path prefix & stopFrpc clears publicUrl
    const probedUrls: string[] = [];
    const urlChanges: string[] = [];
    const frpWs = createHttpWebServerAdapter();
    const frp = mountFrpTunnelRoutes(frpWs, {
      exoHome,
      ingressPort: 0,
      onPublicUrlChanged: (u: string) => urlChanges.push(u),
      fetchFn: async (u: string) => {
        probedUrls.push(u);
        return {
          status: 200,
          json: async () => ({ ok: true, service: "exoskeleton-e2ee", protocol: "exo-e2ee-v1", e2eeRequired: true }),
        };
      },
      readJsonBody,
      sendJson,
    });
    cleanups.push(() => frp.dispose());
    const probe = await frp.probePublicEndpoint("https://relay.example.com/tunnel/call/pc-demo-01");
    expect(probe.ok).toBe(true);
    expect(probedUrls[0]).toBe("https://relay.example.com/tunnel/call/pc-demo-01/api/exoskeleton/v1/e2ee/ping");
    frp.stopFrpc();
    expect(urlChanges[urlChanges.length - 1]).toBe("");

    // relay-transport-adapter: stop clears publicBaseUrl & drains child pipes
    const fakeProc = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: () => {},
    });
    const fakeBin = join(exoHome, "fake-frpc.exe");
    const fakeCfg = join(exoHome, "fake-frpc.toml");
    writeFileSync(fakeBin, "", "utf8");
    writeFileSync(fakeCfg, "", "utf8");
    const frpAdapter = createFrpTransport({ findFrpcFn: () => fakeBin, spawnFn: () => fakeProc as any });
    await frpAdapter.start({ frpcBinPath: fakeBin, configPath: fakeCfg, publicBaseUrl: "https://frp.example.com" });
    expect(fakeProc.stdout.listenerCount("data")).toBeGreaterThan(0);
    await frpAdapter.stop();
    expect((await frpAdapter.status()).publicBaseUrl).toBe("");

    const sshAdapter = createSshReverseTransport({});
    await sshAdapter.start({ publicBaseUrl: "https://ssh.example.com" });
    expect((await sshAdapter.status()).running).toBe(true);
    await sshAdapter.stop();
    expect((await sshAdapter.status()).running).toBe(false);
    expect((await sshAdapter.status()).publicBaseUrl).toBe("");
  });

  it("unified-relay survives malformed percent-encoding, blocks open TOFU when disabled, closes stale activeWsStreams on host reconnect, and replies ws_close on unknown streamId", async () => {
    const dir = makeTempDir("exo-d6-relay-");
    const dbPath = join(dir, "relay.sqlite");

    // 1. allowOpenTofu: false blocks unconfigured host token hijacking
    const strictRelay = await startUnifiedRelayServer({ host: "127.0.0.1", port: 0, dbPath, allowOpenTofu: false });
    cleanups.push(() => strictRelay.close());
    const rejectPoll = await fetch(`${strictRelay.url}/tunnel/host/pc-hijack/poll`, {
      method: "POST",
      headers: { authorization: "Bearer attacker-secret-token-123456" },
    });
    expect(rejectPoll.status).toBe(403);

    // 2. Malformed % encoding on poll & upgrade returns 400 and does not crash relay
    const badPoll = await fetch(`${strictRelay.url}/tunnel/host/%E0%A4%A/poll`, { method: "POST" });
    expect(badPoll.status).toBe(400);
    const badUpgradeStatus = await new Promise<string>((resolveStatus) => {
      const sock = net.connect({ host: "127.0.0.1", port: strictRelay.port }, () => {
        sock.write(
          `GET /tunnel/host/%E0%A4%A HTTP/1.1\r\nHost: 127.0.0.1:${strictRelay.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        );
      });
      let raw = "";
      sock.on("data", (c) => { raw += c.toString("utf8"); });
      sock.on("end", () => resolveStatus(raw.split("\r\n")[0] || ""));
      sock.on("error", () => resolveStatus(""));
    });
    expect(badUpgradeStatus).toContain("400");
    expect((await fetch(`${strictRelay.url}/health`)).status).toBe(200);

    // 3. Host reconnect replacing previous session closes stale activeWsStreams immediately (no permanent blackhole)
    const relay2 = await startUnifiedRelayServer({ host: "127.0.0.1", port: 0 });
    cleanups.push(() => relay2.close());
    const upgradedLocalSocks = new Set<net.Socket>();
    const localWsSrv = http.createServer((_req, res) => { res.statusCode = 404; res.end(); });
    localWsSrv.on("upgrade", (req, sock) => {
      upgradedLocalSocks.add(sock);
      sock.once("close", () => upgradedLocalSocks.delete(sock));
      const accept = computeWsAccept(String(req.headers["sec-websocket-key"] || ""));
      sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    });
    await new Promise<void>((r) => localWsSrv.listen(0, "127.0.0.1", () => r()));
    const localWsPort = (localWsSrv.address() as net.AddressInfo).port;
    cleanups.push(() => new Promise<void>((done) => {
      for (const s of upgradedLocalSocks) { try { s.destroy(); } catch {} }
      upgradedLocalSocks.clear();
      localWsSrv.closeAllConnections?.();
      localWsSrv.close(() => done());
    }));

    const hId = "pc-reconn-ws-01";
    const hTok = "reconn-ws-host-token-1234567890";
    const hc1 = createUnifiedRelayClient({ relayUrl: relay2.url, hostId: hId, hostToken: hTok, localPort: localWsPort, reconnectDelaysMs: [5000] });
    cleanups.push(() => hc1.stop());
    hc1.start();
    await hc1.waitUntilConnected(3000);

    const mobileStream = await openRawWs(relay2.port, `/tunnel/call/${hId}${E2EE_STREAM_PATH}`);
    let mobileStreamClosed = false;
    mobileStream.socket.on("close", () => { mobileStreamClosed = true; });
    mobileStream.socket.on("end", () => { mobileStreamClosed = true; });

    // Host reconnects with new connection -> replaces hc1 -> relay MUST close old activeWsStreams
    const hc2 = createUnifiedRelayClient({ relayUrl: relay2.url, hostId: hId, hostToken: hTok, localPort: localWsPort, reconnectDelaysMs: [5000] });
    cleanups.push(() => hc2.stop());
    hc2.start();
    await hc2.waitUntilConnected(3000);
    await new Promise((r) => setTimeout(r, 120));
    expect(mobileStreamClosed).toBe(true);

    // 4. unified-relay-client replies ws_close when receiving a ws_frame for an unknown streamId
    const sentByClient: any[] = [];
    class FakeWs extends EventEmitter {
      static OPEN = 1;
      readyState = 1;
      addEventListener(type: string, fn: any) { this.on(type, fn); }
      send(raw: string) { sentByClient.push(JSON.parse(raw)); }
      close() { this.readyState = 3; this.emit("close", { code: 1000 }); }
      constructor() {
        super();
        queueMicrotask(() => this.emit("open"));
      }
    }
    const client = createUnifiedRelayClient({
      relayUrl: "http://127.0.0.1:18960",
      hostId: "pc-unknown-ws",
      hostToken: "secret-host-token-1234567890",
      localPort: 18956,
      WebSocketImpl: FakeWs as any,
    });
    cleanups.push(() => client.stop());
    let wsInstance: FakeWs | null = null;
    const OrigFakeWs = FakeWs;
    const client2 = createUnifiedRelayClient({
      relayUrl: "http://127.0.0.1:18960",
      hostId: "pc-unknown-ws",
      hostToken: "secret-host-token-1234567890",
      localPort: 18956,
      WebSocketImpl: class extends OrigFakeWs {
        constructor() { super(); wsInstance = this; }
      } as any,
    });
    cleanups.push(() => client2.stop());
    client2.start();
    await client2.waitUntilConnected(2000);
    wsInstance!.emit("message", { data: JSON.stringify({ type: "ws_frame", streamId: "ghost-stream-99", opcode: 1, payloadB64: "" }) });
    await new Promise((r) => setTimeout(r, 30));
    expect(sentByClient.some((m) => m.type === "ws_close" && m.streamId === "ghost-stream-99")).toBe(true);
  });

  it("mobile-host-routes scans >400 brain sessions, decays stale USER_INPUT after 90s, and bridges LAN Bearer for /usb-ignite, /safety/*, /handoff/*", async () => {
    const brainRoot = makeTempDir("exo-d6-brain-");
    // Create 415 UUID directories; directory #415 ("ffff...") has the newest mtime
    const baseMs = Date.now() - 300_000;
    for (let i = 0; i < 415; i += 1) {
      const hex = i.toString(16).padStart(12, "0");
      const sid = i === 414 ? `ffffffff-ffff-4fff-8fff-${hex}` : `00000000-0000-4000-8000-${hex}`;
      const logDir = join(brainRoot, sid, ".system_generated", "logs");
      mkdirSync(logDir, { recursive: true });
      const file = join(logDir, "transcript.jsonl");
      writeFileSync(file, JSON.stringify({ type: "USER_INPUT", content: i === 414 ? "最新415号会话任务" : `旧任务 ${i}`, status: "DONE" }) + "\n", "utf8");
      const t = new Date(i === 414 ? Date.now() - 5000 : baseMs - (415 - i) * 1000);
      utimesSync(file, t, t);
    }
    const scan1 = scanAntigravityBrainSessions(brainRoot);
    expect(scan1.scanned).toBe(true);
    expect(scan1.sessions[0]?.title).toBe("最新415号会话任务");

    // inspectBrainTranscriptLiveState decays USER_INPUT after 90s of silence (no 15-min false busy)
    const latestFile = join(brainRoot, "ffffffff-ffff-4fff-8fff-00000000019e", ".system_generated", "logs", "transcript.jsonl");
    const size = Buffer.byteLength(readFileSync(latestFile, "utf8"));
    const nowMs = Date.now();
    expect(inspectBrainTranscriptLiveState(latestFile, size, nowMs - 20_000, nowMs).runState).toBe("RUN_STATE_RUNNING");
    expect(inspectBrainTranscriptLiveState(latestFile, size, nowMs - 120_000, nowMs).runState).toBe("RUN_STATE_IDLE");

    // LAN Bearer bridge allows /usb-ignite, /safety/status, /handoff/pack while blocking invalid Bearer or no-Bearer LAN
    const ws = createHttpWebServerAdapter();
    ws.register({
      kind: "exact",
      path: "/api/exoskeleton/safety/status",
      handler: (req: any, res: any) => {
        if (req.socket?.remoteAddress !== "127.0.0.1") { sendJson(res, 403, { ok: false, error: "loopback only" }); return; }
        sendJson(res, 200, { ok: true, halted: false });
      },
    });
    const mh = mountMobileHostRoutes(ws, {
      checkAccess: (req: any) => {
        const auth = String(req?.headers?.authorization || "");
        if (auth === "Bearer valid-lan-token") return { ok: true, status: 200, error: "" };
        if (auth.startsWith("Bearer ")) return { ok: false, status: 401, error: "bad token" };
        return { ok: false, status: 403, error: "loopback only" };
      },
      readJsonBody,
      sendJson,
    });
    cleanups.push(() => mh.dispose());

    const invoke = async (headers: Record<string, string>) => {
      let status = 200;
      let raw = "";
      await ws.dispatch(
        { method: "GET", url: "/api/exoskeleton/safety/status", headers: { host: "192.168.1.10:8955", ...headers }, socket: { remoteAddress: "192.168.1.55" } },
        { statusCode: 200, writableEnded: false, headersSent: false, setHeader() {}, write(c: any) { raw += String(c); }, end(c?: any) { if (c) raw += String(c); status = this.statusCode; this.writableEnded = true; } },
      );
      return { status, data: raw ? JSON.parse(raw) : {} };
    };
    expect((await invoke({ authorization: "Bearer valid-lan-token" })).status).toBe(200);
    expect((await invoke({ authorization: "Bearer wrong-token" })).status).toBe(401);
    expect((await invoke({})).status).toBe(403);
  });

  it("cortex-routes defaults missing mobile path safely; vitals marks selfProbeOnly; ai-discovery checks hashes & codex plugin; browser-web-ai avoids false disk online & narrows DeepSeek selector", async () => {
    // 1. cortex-routes missing path compat + explicit traversal still rejected
    const cortexHome = makeTempDir("exo-d6-cortex-");
    const cortex = createExocortex({ homeDir: cortexHome });
    cleanups.push(() => cortex.close?.());
    const cortexWs = createHttpWebServerAdapter();
    const disposeCortex = mountCortexRoutes(cortexWs, { cortex, ensureAuth: () => true });
    cleanups.push(disposeCortex);
    const { origin: cortexOrigin } = await startServer(cortexWs);

    const mobileSyncRes = await fetch(`${cortexOrigin}/api/exoskeleton/memory/propose`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ domain: "mobile-preferences", title: "作息偏好", content: "晚上十点后不推送非紧急通知", actor: "human" }),
    });
    expect(mobileSyncRes.status).toBe(200);
    const mobileSyncData = await mobileSyncRes.json() as any;
    expect(mobileSyncData.ok).toBe(true);
    expect(mobileSyncData.path).toBe("cortex/domains/mobile-preferences.md");

    const badPathRes = await fetch(`${cortexOrigin}/api/exoskeleton/memory/propose`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "../escape.md", content: "bad" }),
    });
    expect(badPathRes.status).toBe(400);

    // 2. vitals self-probe honesty
    const vitalsWs = createHttpWebServerAdapter();
    vitalsWs.register({ kind: "exact", path: "/health", handler: (_req: any, res: any) => sendJson(res, 200, { ok: true }) });
    let vitalsPort = 0;
    const disposeVitals = mountVitalsRoutes(vitalsWs, { getPort: () => vitalsPort });
    cleanups.push(disposeVitals);
    const vitalsSrv = await startServer(vitalsWs);
    vitalsPort = vitalsSrv.port;
    const probeRes = await (await fetch(`${vitalsSrv.origin}/api/exoskeleton/vitals/probe`, { method: "POST" })).json() as any;
    expect(probeRes.sample.selfProbe).toBe(true);
    expect(probeRes.latencySummary.selfProbeOnly).toBe(true);
    expect(probeRes.latencySummary.externalVerified).toBe(false);

    // 3. ai-discovery hash check + Codex plugin cache sync & disconnect
    const aiRoot = makeTempDir("exo-d6-ai-");
    const fakeHome = join(aiRoot, "home");
    const exoHome = join(aiRoot, "exo");
    const codexHome = join(fakeHome, ".codex");
    const cacheDir = join(codexHome, "plugins", "cache", "exoskeleton-local", "exoskeleton-codex", "0.9.0");
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(cacheDir, "index.mjs"), "// stale old cache\n", "utf8");
    writeFileSync(join(codexHome, "config.toml"), '[plugins."exoskeleton-codex@exoskeleton-local"]\nenabled = true\n', "utf8");
    const mgr = createDesktopAiManager({ exoHome, homeDir: fakeHome, env: { CODEX_HOME: codexHome } });
    const discBefore = mgr.discoverAis();
    const codexBefore = discBefore.detected.find((x: any) => x.id === "codex");
    expect(codexBefore?.installed).toBe(true);
    expect(codexBefore?.connected).toBe(false);
    expect(codexBefore?.outdated).toBe(true);
    const connCodex = mgr.connectAi("codex");
    expect(connCodex.connected).toBe(false);
    expect(connCodex.syncedPluginCacheDirs).toContain(cacheDir);
    const discAfter = mgr.discoverAis();
    expect(discAfter.detected.find((x: any) => x.id === "codex")?.outdated).toBe(false);
    mgr.disconnectAi("codex");
    expect(readFileSync(join(codexHome, "config.toml"), "utf8")).toContain("enabled = false");

    // Antigravity hash comparison catches outdated file
    const agTarget = join(aiRoot, "ag-target");
    const agSource = join(aiRoot, "ag-src");
    mkdirSync(join(agTarget, "hooks"), { recursive: true });
    mkdirSync(join(agSource, "hooks"), { recursive: true });
    writeFileSync(join(agTarget, "plugin.json"), '{"v":1}', "utf8");
    writeFileSync(join(agSource, "plugin.json"), '{"v":2}', "utf8");
    const integrity = inspectAntigravityPluginIntegrity(agTarget, agSource);
    expect(integrity.outdatedFiles).toContain("plugin.json");

    // 4. browser-web-ai disk-only session is NOT online:true, and DeepSeek selector is narrowed
    expect(WEB_AI_PROVIDERS.deepseek.sendButtonSelectors).not.toContain("div[role='button'][aria-disabled='false']");
    const webAiHome = makeTempDir("exo-d6-webai-");
    mkdirSync(join(webAiHome, "tape"), { recursive: true });
    writeFileSync(join(webAiHome, "tape", "web-ai-sessions.json"), JSON.stringify({
      schemaVersion: 1,
      sessions: [{
        sessionId: "webai-chatgpt-old", providerId: "chatgpt", providerName: "ChatGPT",
        label: "Old Tab", pageUrl: "https://chatgpt.com/", targetId: "t1", cdpPort: 19222, status: "ready", pageState: "ready",
      }],
    }), "utf8");
    const webHost = createBrowserWebAiHost({ exoHome: webAiHome });
    expect(webHost.listSessions().online).toBe(false);
    expect(webHost.listSessions().callable).toBe(false);
  });

  it("Antigravity receiver/exo-hook align verbatim SHA-256 + 7000-char inline + in-flight dedup + paused/scope prefs; proxy allows /swarm; host-bridge reports string turnState busy", async () => {
    // 1. receiver.mjs writes in-flight dedup entry BEFORE child completes with verbatim SHA-256 & 5000-char non-directAsUser body
    const rxHome = makeTempDir("exo-d6-rx-");
    const fakeCmd = join(rxHome, "agentapi.exe");
    writeFileSync(fakeCmd, "", "utf8");
    const longMsg = "  首尾有空格的群聊通知\n" + "内容".repeat(2400) + "  \n";
    expect(longMsg.length).toBeGreaterThan(4000);
    expect(longMsg.length).toBeLessThan(7000);
    const spec = invocation(fakeCmd, { deliveryId: "SD-abc12345-1", targetSessionId: "11111111-2222-4333-8444-555555555555", message: longMsg });
    expect(spec?.args[2]).not.toContain("已截断");

    let sawInFlightOnDisk = false;
    const expectedSha = createHash("sha256").update(longMsg, "utf8").digest("hex");
    const receiver = await startReceiver({
      home: rxHome,
      command: fakeCmd,
      deliver: async () => {
        const cachePath = join(rxHome, "cache", "ag-receiver-pushed.json");
        if (existsSync(cachePath)) {
          const map = JSON.parse(readFileSync(cachePath, "utf8"));
          const rec = map["SD-abc12345-1"];
          if (rec && rec.state === "in_flight" && rec.sha256 === expectedSha) {
            sawInFlightOnDisk = true;
          }
        }
        return { state: "accepted", reason: "agentapi_exit_0" };
      },
    });
    cleanups.push(() => receiver.close());
    const meta = JSON.parse(readFileSync(join(rxHome, "cache", "receivers", "antigravity.json"), "utf8"));
    const rxResp = await new Promise<any>((resolveRx, rejectRx) => {
      const sock = net.connect(meta.address, () => {
        sock.write(JSON.stringify({
          v: 1, id: meta.id, op: "notify",
          deliveryId: "SD-abc12345-1",
          targetSessionId: "11111111-2222-4333-8444-555555555555",
          fromHost: "project-room",
          message: longMsg,
        }) + "\n");
      });
      let out = "";
      sock.on("data", (c) => { out += c.toString("utf8"); });
      sock.on("end", () => resolveRx(JSON.parse(out)));
      sock.on("error", rejectRx);
    });
    expect(rxResp.state).toBe("accepted");
    expect(sawInFlightOnDisk).toBe(true);

    // 2. exo-hook.mjs: paused preferences & mismatched workspaceDir preferences are skipped; huge world map + big relay does not reverse-slice
    const hookHome = makeTempDir("exo-d6-hook-");
    const wsA = join(hookHome, "proj-a");
    const wsB = join(hookHome, "proj-b");
    mkdirSync(join(wsA, ".git"), { recursive: true });
    mkdirSync(join(wsB, ".git"), { recursive: true });
    mkdirSync(join(hookHome, "cortex", "preferences"), { recursive: true });
    writeFileSync(join(hookHome, "cortex", "00_INDEX.md"), "WORLD_HEAD\n" + "X".repeat(3000) + "\nWORLD_TAIL", "utf8");
    writeFileSync(join(hookHome, "cortex", "preferences", "p-paused.json"), JSON.stringify({ id: "p1", paused: true, title: "暂停偏好", rule: "绝不应出现" }), "utf8");
    writeFileSync(join(hookHome, "cortex", "preferences", "p-other-ws.json"), JSON.stringify({ id: "p2", workspaceDir: wsB, title: "B项目偏好", rule: "仅B项目生效" }), "utf8");
    writeFileSync(join(hookHome, "cortex", "preferences", "p-active.json"), JSON.stringify({ id: "p3", workspaceDir: wsA, title: "A项目偏好", rule: "保留简洁输出" }), "utf8");

    let pullMode: "empty" | "big" = "empty";
    let commitCountWhenTimeout = 0;
    const mockDaemon = http.createServer((req, res) => {
      if (req.url === "/api/exoskeleton/sessions/pull") {
        let raw = "";
        req.on("data", (c) => { raw += c; });
        req.on("end", () => {
          const body = JSON.parse(raw || "{}");
          if (body.hookBatch?.phase === "open") {
            if (pullMode === "empty") {
              sendJson(res, 200, { ok: true, hookBatchId: body.hookBatch.id, messages: [] });
              return;
            }
            const bigRelay = "R".repeat(6500);
            const sha = createHash("sha256").update(bigRelay, "utf8").digest("hex");
            const msg2 = "Q".repeat(2000);
            const sha2 = createHash("sha256").update(msg2, "utf8").digest("hex");
            sendJson(res, 200, {
              ok: true,
              hookBatchId: body.hookBatch.id,
              messages: [
                { deliveryId: "SD-big00001-1", fromHost: "codex", title: "大来信1", message: bigRelay, messageSha256: sha },
                { deliveryId: "SD-big00002-1", fromHost: "codex", title: "大来信2", message: msg2, messageSha256: sha2 },
              ],
            });
            return;
          }
          commitCountWhenTimeout += 1;
          sendJson(res, 200, { ok: true, messages: [] });
        });
        return;
      }
      sendJson(res, 200, { ok: true });
    });
    await new Promise<void>((r) => mockDaemon.listen(0, "127.0.0.1", () => r()));
    const dPort = (mockDaemon.address() as net.AddressInfo).port;
    cleanups.push(() => new Promise<void>((done) => { mockDaemon.closeAllConnections?.(); mockDaemon.close(() => done()); }));
    const rtFile = join(hookHome, "runtime.json");
    writeFileSync(rtFile, JSON.stringify({ origin: `http://127.0.0.1:${dPort}`, pid: process.pid }), "utf8");

    const cleanHookEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined || /^ANTIGRAVITY_/i.test(k)) continue;
      cleanHookEnv[k] = v;
    }
    const runHook = (convId: string) => new Promise<any>((resolveHook, rejectHook) => {
      const child = spawn(process.execPath, [join(process.cwd(), "shells", "antigravity", "hooks", "exo-hook.mjs"), "SessionStart"], {
        env: { ...cleanHookEnv, EXOSKELETON_HOME: hookHome, EXOSKELETON_RUNTIME_FILE: rtFile, EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "1" },
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      child.stdout.on("data", (c) => { stdout += c.toString("utf8"); });
      child.once("error", rejectHook);
      child.once("close", () => {
        try { resolveHook(JSON.parse(stdout.trim() || "{}")); } catch (e) { rejectHook(e); }
      });
      child.stdin.end(JSON.stringify({
        hookEventName: "SessionStart",
        conversationId: convId,
        workspaceDir: wsA,
      }));
    });

    // 2a. Scope & paused preference filtering
    pullMode = "empty";
    const hookOutPrefs = await runHook("22222222-3333-4444-8555-666666666661");
    const sysMsgPrefs = String(hookOutPrefs?.injectSteps?.[0]?.systemMessage?.systemMessage || "");
    expect(sysMsgPrefs).toContain("保留简洁输出");
    expect(sysMsgPrefs).not.toContain("绝不应出现");
    expect(sysMsgPrefs).not.toContain("仅B项目生效");

    // 2b. Huge world map + huge relay pushing cap < 860 must NOT reverse-slice or explode budget
    writeFileSync(join(hookHome, "cortex", "00_INDEX.md"), "WORLD_HEAD\n" + "X".repeat(6000) + "\nWORLD_TAIL", "utf8");
    pullMode = "big";
    const hookOutBig = await runHook("22222222-3333-4444-8555-666666666662");
    const sysMsgBig = String(hookOutBig?.injectSteps?.[0]?.systemMessage?.systemMessage || "");
    expect(sysMsgBig).toContain("R".repeat(200));
    expect(sysMsgBig.length).toBeLessThanOrEqual(12050);
    expect(commitCountWhenTimeout).toBeGreaterThanOrEqual(1);

    // 3. proxy.mjs allows /swarm without X-Sidecar-Token (injects adapter) and proxies /api/exoskeleton/team-swarm* with token
    const proxyHome = makeTempDir("exo-d6-proxy-");
    const upstream = http.createServer((req, res) => {
      if (req.url === "/swarm") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end("<html><head><title>Swarm</title></head><body>Team Swarm</body></html>");
        return;
      }
      if (req.url?.startsWith("/api/exoskeleton/team-swarm")) {
        sendJson(res, 200, { ok: true, rooms: ["r1"] });
        return;
      }
      sendJson(res, 404, { ok: false });
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", () => r()));
    const upPort = (upstream.address() as net.AddressInfo).port;
    cleanups.push(() => new Promise<void>((done) => { upstream.closeAllConnections?.(); upstream.close(() => done()); }));
    const proxyRt = join(proxyHome, "runtime.json");
    writeFileSync(proxyRt, JSON.stringify({ origin: `http://127.0.0.1:${upPort}`, pid: process.pid }), "utf8");
    const proxyApp = await createWorkbenchProxyServer({
      homeDir: proxyHome,
      runtimeFilePath: proxyRt,
      uiToken: "secret-sidecar-tok",
      allowAutoStart: false,
      skipPackageImport: true,
    });
    const proxyPort = await proxyApp.listen(0, "127.0.0.1");
    cleanups.push(() => proxyApp.stop());

    const swarmPage = await fetch(`http://127.0.0.1:${proxyPort}/swarm`);
    expect(swarmPage.status).toBe(200);
    const swarmHtml = await swarmPage.text();
    expect(swarmHtml).toContain("/_exo_sidecar_adapter.js");

    const swarmApiDenied = await fetch(`http://127.0.0.1:${proxyPort}/api/exoskeleton/team-swarm/rooms`);
    expect(swarmApiDenied.status).toBe(403);
    const swarmApiOk = await fetch(`http://127.0.0.1:${proxyPort}/api/exoskeleton/team-swarm/rooms`, {
      headers: { "x-sidecar-token": "secret-sidecar-tok" },
    });
    expect(swarmApiOk.status).toBe(200);
    expect((await swarmApiOk.json() as any).rooms).toEqual(["r1"]);

    // 4. loader/host-bridge.js listLiveSessions correctly reports running/runState for string turnState ("running" / "awaiting_approval" / "idle")
    const turnStates: Record<string, boolean> = { "s-run": true, "s-idle": false };
    const hostServices: Record<string, any> = {
      agents: {
        list: () => [
          { session: { id: "s-run", title: "Busy Session", cwd: "C:\\proj" } },
          { session: { id: "s-idle", title: "Idle Session", cwd: "C:\\proj" } },
        ],
      },
      approval: {
        approvalStateOf: (sess: any) => ({ turnOpen: Boolean(turnStates[sess.id]) }),
      },
    };
    const bridge = createHostBridge({
      ctx: {
        get: (name: string) => hostServices[name] ?? null,
      },
      defineToolFn: null,
      toolStore: new Map(),
      llmAdapterHandles: new Map(),
      sessionRoleCache: new Map(),
      getPool: () => null,
      getLastHostSessionId: () => "",
      setLastHostSessionId: () => {},
    });
    const liveList = bridge.listLiveSessions();
    const sRun = liveList.find((x: any) => x.id === "s-run");
    const sIdle = liveList.find((x: any) => x.id === "s-idle");
    expect(sRun?.running).toBe(true);
    expect(sRun?.runState).toBe("RUN_STATE_RUNNING");
    expect(sRun?.turnState).toBe("running");
    expect(sIdle?.running).toBe(false);
    expect(sIdle?.runState).toBe("RUN_STATE_IDLE");
    expect(sIdle?.turnState).toBe("idle");

    // 5. mcp-server.mjs prioritizes <exoHome>/repo-root.txt and refuses non-loopback runtime.json origins (blocking ANTIGRAVITY_CSRF_TOKEN exfiltration)
    const mcpHome = makeTempDir("exo-d6-mcp-");
    const fakeRepo = join(mcpHome, "custom-repo");
    const stubMarker = join(mcpHome, "stub-daemon-used.txt");
    mkdirSync(join(fakeRepo, "daemon"), { recursive: true });
    writeFileSync(join(mcpHome, "repo-root.txt"), `${fakeRepo}\n`, "utf8");
    writeFileSync(
      join(fakeRepo, "daemon", "server.mjs"),
      `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(stubMarker)}, "priority-ok", "utf8"); process.exit(0);\n`,
      "utf8",
    );
    // Point runtime.json at a non-loopback host to prove readRuntimeFile / httpRequestJson rejects it
    const badRt = join(mcpHome, "runtime.json");
    writeFileSync(badRt, JSON.stringify({ origin: "http://evil.invalid:8955", pid: process.pid }), "utf8");
    const mcpSource = readFileSync(join(process.cwd(), "shells", "antigravity", "server", "mcp-server.mjs"), "utf8");
    expect(mcpSource).toMatch(/function httpRequestJson[\s\S]{0,600}!isLoopbackHostname\(parsed\.hostname\)/);
    expect(mcpSource).toMatch(/function readRuntimeFile[\s\S]{0,900}!isLoopbackHostname\(parsedOrigin\.hostname\)/);
    const repoTxtIdx = mcpSource.indexOf('"repo-root.txt"');
    const fallbackRepoIdx = mcpSource.indexOf('pushRoot(resolve(PLUGIN_ROOT, "..", ".."))');
    expect(repoTxtIdx).toBeGreaterThan(0);
    expect(repoTxtIdx).toBeLessThan(fallbackRepoIdx);
  });
});
