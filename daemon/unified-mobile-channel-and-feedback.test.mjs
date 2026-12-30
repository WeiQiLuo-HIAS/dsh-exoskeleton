// Comprehensive tests for Unified Mobile Channel (eliminating legacy 8955 split-brain)
// + Field Feedback #1 (companion annotation interrupt bus), #4 (exo_bus sessions filter & sender identity),
// and #5/#6 (unified mobile status, real-device-first ordering, and zombie emulator pruning).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { encryptE2eeEnvelope, decryptE2eeEnvelope } from "./e2ee-codec.mjs";
import { isEmulatorDevice, mountMobileRelayRoutes } from "./mobile-relay.mjs";
import { mountMobileHostRoutes } from "./mobile-host-routes.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const PKG_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const MCP_SERVER_SCRIPT = join(PKG_ROOT, "shells", "antigravity", "server", "mcp-server.mjs");

function makeTestEnv(prefix = "exo-unified-mob") {
  const root = mkdtempSync(join(tmpdir(), `${prefix}-`));
  const home = join(root, "exo-home");
  const wsA = join(root, "proj-alpha");
  const wsB = join(root, "proj-beta");
  const runtimeFile = join(home, "runtime.json");
  mkdirSync(home, { recursive: true });
  mkdirSync(wsA, { recursive: true });
  mkdirSync(wsB, { recursive: true });
  return {
    root,
    home,
    wsA,
    wsB,
    runtimeFile,
    cleanup() {
      rmSync(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
    },
  };
}

function createInMemoryWebServer() {
  const routes = new Map();
  return {
    register(spec) {
      routes.set(spec.path, spec.handler);
      return () => { routes.delete(spec.path); };
    },
    async invoke(method, rawUrl, { body, headers = {}, exoAuthenticatedEnvelope = false } = {}) {
      const parsed = new URL(rawUrl, "http://127.0.0.1");
      const handler = routes.get(parsed.pathname);
      if (!handler) return { status: 404, data: { ok: false, error: `Not found: ${parsed.pathname}` } };
      let status = 200;
      let data = null;
      const req = {
        method,
        url: `${parsed.pathname}${parsed.search}`,
        headers: { host: "127.0.0.1", ...headers },
        socket: { remoteAddress: "127.0.0.1" },
        body,
        exoAuthenticatedEnvelope,
      };
      const res = {
        statusCode: 200,
        writableEnded: false,
        setHeader() {},
      };
      await handler(req, res);
      // sendJson in tests writes onto res._out
      if (res._out) {
        status = res._out.status;
        data = res._out.body;
      }
      return { status, data };
    },
    sendJson(res, status, body) {
      res.statusCode = status;
      res.writableEnded = true;
      res._out = { status, body };
    },
    async readJsonBody(req) {
      return req.body ?? {};
    },
  };
}

function spawnMcpClient({ runtimeFile, homeDir, workspaceDir, extraEnv = {} }) {
  const child = spawn(
    process.execPath,
    [MCP_SERVER_SCRIPT, "--runtime-file", runtimeFile, "--home-dir", homeDir, "--workspace-dir", workspaceDir],
    {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        EXOSKELETON_NO_AUTO_START: "1",
        EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "1",
        ANTIGRAVITY_CONVERSATION_ID: "",
        ...extraEnv,
      },
    },
  );
  const pending = new Map();
  let nextId = 1;
  let stderrBuf = "";
  child.stderr.on("data", (chunk) => { stderrBuf += String(chunk); });
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try { msg = JSON.parse(trimmed); } catch { return; }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve: res } = pending.get(msg.id);
      pending.delete(msg.id);
      res(msg);
    }
  });

  function request(method, params = {}, timeoutMs = 15_000) {
    const id = nextId++;
    return new Promise((resolveReq, rejectReq) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        rejectReq(new Error(`MCP request ${method} timed out (stderr: ${stderrBuf.slice(-400)})`));
      }, timeoutMs);
      pending.set(id, {
        resolve: (msg) => { clearTimeout(timer); resolveReq(msg); },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  async function init() {
    const res = await request("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1.0" } });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    return res;
  }

  async function callTool(name, args = {}, timeoutMs = 15_000) {
    const resp = await request("tools/call", { name, arguments: args }, timeoutMs);
    if (resp.error) throw new Error(`JSON-RPC error: ${resp.error.message}`);
    return resp.result;
  }

  async function close() {
    try { child.stdin.end(); } catch {}
    await new Promise((done) => {
      const t = setTimeout(() => { try { child.kill(); } catch {} done(); }, 1500);
      child.once("exit", () => { clearTimeout(t); done(); });
    });
    rl.close();
  }

  return { init, request, callTool, close, getStderr: () => stderrBuf };
}

test("1. mobile-relay: generic emulator detection, persistence, priority sorting, pruneEmulators & setPreferredDevice", async () => {
  const env = makeTestEnv("exo-relay-ledger");
  try {
    // Generic emulator detection (no hardcoded device IDs)
    assert.equal(isEmulatorDevice("sdk_gphone64_x86_64", "dev-1"), true);
    assert.equal(isEmulatorDevice("Android SDK built for arm64", "dev-2"), true);
    assert.equal(isEmulatorDevice("generic_x86_64", "dev-3"), true);
    assert.equal(isEmulatorDevice("Phone", "emulator-5554"), true);
    assert.equal(isEmulatorDevice("goldfish_x86", "dev-4"), true);
    assert.equal(isEmulatorDevice("ranchu", "dev-5"), true);
    assert.equal(isEmulatorDevice("Xiaomi 14 Ultra", "shellmind-9f8e7d6c"), false);
    assert.equal(isEmulatorDevice("V2307A", "shellmind-real-phone"), false);
    assert.equal(isEmulatorDevice("Pixel 9 Pro", "phone-pixel9"), false);

    let fakeNow = Date.parse("2026-12-30T10:00:00.000Z");
    const ws = createInMemoryWebServer();
    const relay = mountMobileRelayRoutes(ws, {
      exoHome: env.home,
      nowFn: () => fakeNow,
      readJsonBody: ws.readJsonBody,
      sendJson: ws.sendJson,
    });

    // Touch an emulator and an older real phone, then advance time so both become offline
    relay.touchDevice("emu-zombie-1", { deviceName: "sdk_gphone64_x86_64", transport: "remote_e2ee" });
    fakeNow += 5_000;
    relay.touchDevice("real-offline-phone", { deviceName: "Xiaomi 14", transport: "remote_e2ee" });
    fakeNow += 5_000;
    // Emulator seen MORE recently than offline real phone — must STILL rank below offline real phone!
    relay.touchDevice("emu-zombie-2", { deviceName: "Android SDK built for x86", transport: "remote_e2ee" });

    // Advance 3 hours so the first 3 devices are offline (> 90s TTL)
    fakeNow += 3 * 3600 * 1000;

    // Now bring an online emulator and two online real phones online
    relay.touchDevice("emu-online-1", { deviceName: "emulator-5554", transport: "remote_e2ee" });
    fakeNow += 1_000;
    relay.touchDevice("real-phone-a", { deviceName: "V2307A", appVersion: "1.9.0", transport: "remote_e2ee" });
    fakeNow += 1_000;
    relay.touchDevice("real-phone-b", { deviceName: "Pixel 9 Pro", appVersion: "1.9.1", transport: "remote_e2ee" });

    // Verify atomic ledger file exists on disk
    const ledgerPath = join(env.home, "mobile-devices.json");
    assert.equal(existsSync(ledgerPath), true, "mobile-devices.json should be persisted");
    const persisted = JSON.parse(readFileSync(ledgerPath, "utf8"));
    assert.equal(persisted.devices.length, 6);

    // Check strict ordering: online real > online emulator > offline real > offline emulator
    const st1 = relay.getStatus();
    assert.deepEqual(
      st1.devices.map((d) => d.deviceId),
      ["real-phone-b", "real-phone-a", "emu-online-1", "real-offline-phone", "emu-zombie-2", "emu-zombie-1"],
    );
    assert.equal(st1.activeDevice?.deviceId, "real-phone-b");

    // Set preferred device to real-phone-a via HTTP loopback route
    const selRes = await ws.invoke("POST", "/api/exoskeleton/mobile/relay/devices/select", {
      body: { deviceId: "real-phone-a" },
    });
    assert.equal(selRes.status, 200);
    assert.equal(selRes.data.ok, true);
    assert.equal(selRes.data.preferredDeviceId, "real-phone-a");
    assert.equal(relay.getStatus().devices[0].deviceId, "real-phone-a");
    assert.equal(relay.getStatus().devices[0].preferred, true);

    // Remote proxy header must be rejected on device management routes
    const blockedRes = await ws.invoke("POST", "/api/exoskeleton/mobile/relay/devices/prune", {
      headers: { "x-forwarded-for": "1.2.3.4" },
      body: {},
    });
    assert.equal(blockedRes.status, 403);

    // Prune offline emulators via HTTP: removes emu-zombie-1 and emu-zombie-2, keeps emu-online-1 and all real phones!
    const pruneRes = await ws.invoke("POST", "/api/exoskeleton/mobile/relay/devices/prune", { body: {} });
    assert.equal(pruneRes.status, 200);
    assert.equal(pruneRes.data.ok, true);
    assert.equal(pruneRes.data.removedCount, 2);
    assert.deepEqual(new Set(pruneRes.data.removedIds), new Set(["emu-zombie-1", "emu-zombie-2"]));
    assert.deepEqual(
      pruneRes.data.devices.map((d) => d.deviceId),
      ["real-phone-a", "real-phone-b", "emu-online-1", "real-offline-phone"],
    );

    // Remove a specific device via HTTP
    const rmRes = await ws.invoke("POST", "/api/exoskeleton/mobile/relay/devices/remove", {
      body: { deviceId: "emu-online-1" },
    });
    assert.equal(rmRes.status, 200);
    assert.equal(rmRes.data.removed, true);
    assert.equal(rmRes.data.devices.some((d) => d.deviceId === "emu-online-1"), false);

    relay.dispose();

    // Re-mount from disk to verify persistence across daemon restarts
    const ws2 = createInMemoryWebServer();
    const relay2 = mountMobileRelayRoutes(ws2, {
      exoHome: env.home,
      nowFn: () => fakeNow + 10_000,
      readJsonBody: ws2.readJsonBody,
      sendJson: ws2.sendJson,
    });
    const restored = relay2.getStatus();
    assert.deepEqual(
      restored.devices.map((d) => d.deviceId),
      ["real-phone-a", "real-phone-b", "real-offline-phone"],
    );
    assert.equal(restored.devices[0].preferred, true);
    assert.equal(restored.devices[0].online, true);
    relay2.dispose();
  } finally {
    env.cleanup();
  }
});

test("2. unified GET /api/exoskeleton/mobile/status: 4G E2EE online overrides offline legacy 8955 & stale emulator", async () => {
  const env = makeTestEnv("exo-unified-status");
  try {
    const ws = createInMemoryWebServer();
    let e2eeConnected = true;
    let relayDevices = [
      {
        deviceId: "real-phone-4g",
        deviceName: "Xiaomi 14 Pro",
        appVersion: "1.9.2",
        transport: "e2ee_stream",
        isEmulator: false,
        online: true,
        streaming: true,
        polling: false,
        preferred: true,
        lastSeenAt: new Date().toISOString(),
        pendingCommands: 0,
      },
    ];
    let streamDevices = [
      {
        deviceId: "real-phone-4g",
        deviceName: "Xiaomi 14 Pro",
        connected: true,
        lastSeenAt: new Date().toISOString(),
      },
    ];

    const host = mountMobileHostRoutes(ws, {
      exoHome: env.home,
      isIsolated: true,
      disableHostProcessDiscovery: true,
      readJsonBody: ws.readJsonBody,
      sendJson: ws.sendJson,
      getStateSnapshot: () => ({
        workspaceDir: env.wsA,
        mobileCompanion: {
          lanListening: false,
          lanPort: 0,
          companionLinkState: { status: "offline", deviceId: "emu-legacy-8955", deviceName: "sdk_gphone64_x86_64" },
          mobileDevice: { online: false, deviceId: "emu-legacy-8955", deviceName: "sdk_gphone64_x86_64", lastSeenAt: "2026-03-01T00:00:00.000Z" },
          knownDevices: [
            { deviceId: "emu-legacy-8955", deviceName: "sdk_gphone64_x86_64", paired: true, online: false, lastSeenAt: "2026-03-01T00:00:00.000Z" },
          ],
        },
      }),
      getRemoteStatus: () => ({
        hostId: "pc-test",
        hostName: "TestPC",
        lanUrls: [],
        usbUrl: "http://127.0.0.1:18956",
        remoteUrls: ["http://1.2.3.4:18957"],
        frpPublicUrl: "http://1.2.3.4:18957",
        cloudflare: { installed: false, running: false, publicUrl: "", error: "" },
        e2ee: { enabled: true, keyId: "abcd1234" },
      }),
      getE2eeStreamStatus: () => ({
        ok: true,
        connectedCount: e2eeConnected ? streamDevices.length : 0,
        devices: e2eeConnected ? streamDevices : [],
      }),
      getMobileRelayStatus: () => ({
        ok: true,
        onlineCount: relayDevices.filter((d) => d.online).length,
        devices: relayDevices,
      }),
      getFrpStatus: () => ({
        ok: true,
        config: { enabled: true, publicBaseUrl: "http://1.2.3.4:18957" },
        configured: { configured: true, enabled: true, mode: "ssh-relay", publicBaseUrl: "http://1.2.3.4:18957" },
        frpc: { installed: true, running: true, mode: "ssh-relay", error: "" },
        ingress: { listening: false, port: 0, error: "" },
        probe: { checked: true, ok: true, reachable: true },
        lastReachable: { reachable: true },
      }),
    });

    // Case A: legacy 8955 offline + zombie emulator, but 4G E2EE real phone online
    const res1 = await ws.invoke("GET", "/api/exoskeleton/mobile/status");
    assert.equal(res1.status, 200);
    const u1 = res1.data.unifiedMobile;
    assert.ok(u1, "unifiedMobile must be returned");
    assert.equal(u1.online, true);
    assert.equal(u1.onlineCount, 1);
    assert.equal(u1.activeDevice.deviceId, "real-phone-4g");
    assert.equal(u1.activeDevice.isEmulator, false);
    assert.equal(u1.devices[0].deviceId, "real-phone-4g");
    assert.equal(u1.devices[1].deviceId, "emu-legacy-8955");
    assert.equal(u1.devices[1].isEmulator, true);
    assert.match(u1.diagnosis, /真机.*4G\/加密长连接在线/);

    // Alias /api/workbench-v2/mobile/status returns identical unifiedMobile
    const resAlias = await ws.invoke("GET", "/api/workbench-v2/mobile/status");
    assert.equal(resAlias.status, 200);
    assert.equal(resAlias.data.unifiedMobile.online, true);
    assert.equal(resAlias.data.unifiedMobile.activeDevice.deviceId, "real-phone-4g");

    // Case B: tunnel running, but phone disconnected -> actionable diagnosis
    e2eeConnected = false;
    relayDevices = [{ ...relayDevices[0], online: false, streaming: false }];
    streamDevices = [];
    const res2 = await ws.invoke("GET", "/api/exoskeleton/mobile/status?refresh=1");
    assert.equal(res2.status, 200);
    const u2 = res2.data.unifiedMobile;
    assert.equal(u2.online, false);
    assert.equal(u2.tunnel.running, true);
    assert.match(u2.diagnosis, /公网隧道运行正常.*打开 ShellMind 前台/);

    host.dispose();
  } finally {
    env.cleanup();
  }
});

test("3. daemon integration: companion annotations bus (write/filter/64-cap/ack/persist) & E2EE touchDevice", async () => {
  const env = makeTestEnv("exo-companion-e2ee");
  const daemon = await startExoskeletonDaemon({
    host: "127.0.0.1",
    port: 0,
    homeDir: env.home,
    workspaceDir: env.wsA,
    runtimeFilePath: env.runtimeFile,
    legacyEndpointPath: null,
    isolated: true,
  });

  try {
    // 3A. E2EE request carrying deviceId refreshes mobileRelay lastSeenAt automatically
    const pairBundle = await (await fetch(`${daemon.origin}/api/workbench-v2/mobile/pair-uri`)).json();
    const keyBuf = Buffer.from(pairBundle.e2eeKey, "base64");
    const envReq = encryptE2eeEnvelope({
      keyBuf,
      keyId: pairBundle.keyId,
      nonce: `n-${Date.now()}-1`,
      plaintextObj: {
        method: "GET",
        path: "/api/exoskeleton/mobile/status?deviceId=shellmind-4g-real&deviceName=OnePlus+13",
      },
    });
    const e2eeHttp = await fetch(`${daemon.origin}/api/exoskeleton/v1/e2ee`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${pairBundle.token}`,
        "content-type": "application/json",
        "x-exo-enc": "aes-256-gcm-v1",
        "x-exo-key-id": pairBundle.keyId,
      },
      body: JSON.stringify(envReq),
    });
    assert.equal(e2eeHttp.status, 200);
    const respEnv = await e2eeHttp.json();
    const innerResp = decryptE2eeEnvelope({ keyBuf, keyId: pairBundle.keyId, envelope: respEnv, isResponse: true });
    assert.equal(innerResp.status, 200);

    const relayAfterE2ee = daemon.mobileRelay.getStatus();
    const touchedDev = relayAfterE2ee.devices.find((d) => d.deviceId === "shellmind-4g-real");
    assert.ok(touchedDev, "E2EE request with deviceId should touch and record device in mobileRelay");
    assert.equal(touchedDev.online, true);
    assert.equal(touchedDev.deviceName, "OnePlus 13");
    assert.equal(touchedDev.isEmulator, false);

    // 3B. Companion annotation interrupt bus: write, filter by workspaceDir & unreadOnly, ack, persist
    const postA = await fetch(`${daemon.origin}/api/exoskeleton/companion/annotation`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "chemsmith",
        workspaceDir: env.wsA,
        targetRef: "canvas#fig-3b",
        note: "右侧羟基立体构型请改成 β 楔形键",
        severity: "interrupt",
        author: "human",
      }),
    });
    assert.equal(postA.status, 200);
    const annA = await postA.json();
    assert.equal(annA.ok, true);
    assert.equal(annA.unreadCount, 1);
    assert.equal(annA.annotation.source, "chemsmith");

    const postB = await fetch(`${daemon.origin}/api/workbench-v2/companion/annotation`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "mnova",
        workspaceDir: env.wsB,
        targetRef: "spectrum#1H-4.2ppm",
        note: "4.2 ppm 双峰保留，不要滤掉",
        severity: "note",
      }),
    });
    assert.equal(postB.status, 200);
    const annB = await postB.json();
    assert.equal(annB.ok, true);

    // Verify disk persistence
    const annFile = join(env.home, "companion-annotations.json");
    assert.equal(existsSync(annFile), true);

    // Filter by workspaceDir=wsA&unreadOnly=1 -> only annA
    const listA = await (await fetch(`${daemon.origin}/api/exoskeleton/companion/annotations?workspaceDir=${encodeURIComponent(env.wsA)}&unreadOnly=1`)).json();
    assert.equal(listA.ok, true);
    assert.equal(listA.annotations.length, 1);
    assert.equal(listA.annotations[0].id, annA.annotation.id);

    // Ack annA by id
    const ackA = await (await fetch(`${daemon.origin}/api/exoskeleton/companion/annotations/ack`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: [annA.annotation.id] }),
    })).json();
    assert.equal(ackA.ok, true);
    assert.equal(ackA.ackedCount, 1);

    const listAAfterAck = await (await fetch(`${daemon.origin}/api/exoskeleton/companion/annotations?workspaceDir=${encodeURIComponent(env.wsA)}&unreadOnly=1`)).json();
    assert.equal(listAAfterAck.annotations.length, 0);

    // Verify 64-unread cap
    for (let i = 0; i < 68; i += 1) {
      const r = await fetch(`${daemon.origin}/api/exoskeleton/companion/annotation`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: "canvas-tool", workspaceDir: env.wsA, note: `批注 #${i}` }),
      });
      assert.equal(r.status, 200);
    }
    const listAllUnread = await (await fetch(`${daemon.origin}/api/exoskeleton/companion/annotations?unreadOnly=1`)).json();
    assert.equal(listAllUnread.annotations.length, 64, "unread annotations must be capped at 64");
    assert.equal(listAllUnread.annotations[0].note, "批注 #67");

    // Ack all
    const ackAll = await (await fetch(`${daemon.origin}/api/exoskeleton/companion/annotations/ack`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ all: true }),
    })).json();
    assert.equal(ackAll.ok, true);
    assert.equal(ackAll.unreadCount, 0);
  } finally {
    await daemon.close();
    env.cleanup();
  }
});

test("4. mcp-server.mjs end-to-end: unified mobile_status/mobile_pair/mobile, companion alerts, sessions filter & send_session identity", async () => {
  const env = makeTestEnv("exo-mcp-e2e");
  const daemon = await startExoskeletonDaemon({
    host: "127.0.0.1",
    port: 0,
    homeDir: env.home,
    workspaceDir: env.wsA,
    runtimeFilePath: env.runtimeFile,
    legacyEndpointPath: null,
    isolated: true,
  });

  // Seed devices directly via mobileRelay: one offline zombie emulator + one online real phone
  daemon.mobileRelay.touchDevice("emu-stale-99", { deviceName: "sdk_gphone64_x86_64", transport: "remote_e2ee" });
  // Rewrite mobile-devices.json with an ancient timestamp for emu-stale-99, then reload via a fresh touch for real phone
  const ledgerPath = join(env.home, "mobile-devices.json");
  const rawLedger = JSON.parse(readFileSync(ledgerPath, "utf8"));
  for (const d of rawLedger.devices) {
    if (d.deviceId === "emu-stale-99") d.lastSeenAt = "2026-01-01T00:00:00.000Z";
  }
  // Remove & re-inject offline emulator with old lastSeenAt via remove + writing + starting fresh?
  // Simpler: let's add a tiny second daemon? No! In our live daemon, let's test prune via a real offline emulator by creating one via mobile-devices.json before starting!
  await daemon.close();

  // Pre-seed mobile-devices.json with an offline zombie emulator BEFORE starting daemon
  const { atomicWriteJson } = await import("./e2ee-codec.mjs");
  atomicWriteJson(ledgerPath, {
    version: 1,
    updatedAt: new Date().toISOString(),
    devices: [
      {
        deviceId: "emu-zombie-old",
        deviceName: "sdk_gphone64_x86_64",
        appVersion: "1.5.0",
        transport: "remote_e2ee",
        isEmulator: true,
        lastSeenAt: "2026-01-10T00:00:00.000Z",
        preferred: false,
      },
    ],
  });

  const daemon2 = await startExoskeletonDaemon({
    host: "127.0.0.1",
    port: 0,
    homeDir: env.home,
    workspaceDir: env.wsA,
    runtimeFilePath: env.runtimeFile,
    legacyEndpointPath: null,
    isolated: true,
  });

  // Bring online real phone via mobileRelay touch
  daemon2.mobileRelay.touchDevice("real-4g-phone", {
    deviceName: "HONOR Magic6",
    appVersion: "1.9.5",
    transport: "remote_e2ee",
  });

  // Seed one unread companion annotation for wsA
  await fetch(`${daemon2.origin}/api/exoskeleton/companion/annotation`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      source: "chemsmith",
      workspaceDir: env.wsA,
      targetRef: "scheme-2",
      note: "催化量请标 5 mol%",
      severity: "interrupt",
    }),
  });

  // Seed 24 mock sessions on /api/exoskeleton/sessions by overriding the route handler on daemon2.webServer
  const mockSessions = Array.from({ length: 24 }, (_, idx) => ({
    hostId: idx % 2 === 0 ? "antigravity" : "codex",
    hostName: idx % 2 === 0 ? "Antigravity" : "Codex",
    id: `sess-${String(idx + 1).padStart(2, "0")}`,
    title: idx === 17 ? "Glycosylation Synthesis Alpha-Selectivity" : `Routine Workspace Session ${idx + 1}`,
    runState: idx === 0 ? "RUN_STATE_RUNNING" : "RUN_STATE_IDLE",
    workspaceDir: idx === 17 ? env.wsB : env.wsA,
    updatedAt: new Date(Date.now() - idx * 60_000).toISOString(),
  }));
  daemon2.webServer.register({
    kind: "exact",
    path: "/api/exoskeleton/sessions",
    auth: "anonymous",
    handler: (req, res) => {
      res.statusCode = 200;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify({
        ok: true,
        hosts: [
          { hostId: "antigravity", hostName: "Antigravity", online: true, callable: true, sessionCount: 12 },
          { hostId: "codex", hostName: "Codex", online: true, callable: true, sessionCount: 12 },
        ],
        sessions: mockSessions,
      }));
    },
  });

  const capturedSendPayloads = [];
  daemon2.webServer.register({
    kind: "exact",
    path: "/api/exoskeleton/sessions/send",
    auth: "anonymous",
    handler: async (req, res) => {
      let body = req.body;
      if (!body) {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      }
      capturedSendPayloads.push(body);
      res.statusCode = 200;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify({
        ok: true,
        deliveryId: `del_${capturedSendPayloads.length}`,
        deliveryStatus: "queued",
        delivery: { fromHost: body.fromHost, fromSessionId: body.fromSessionId || "" },
        message: "已投递",
      }));
    },
  });

  const mcpWithEnvSid = spawnMcpClient({
    runtimeFile: env.runtimeFile,
    homeDir: env.home,
    workspaceDir: env.wsA,
    extraEnv: { ANTIGRAVITY_CONVERSATION_ID: "conv-env-owner-1234" },
  });
  const mcpWithoutEnvSid = spawnMcpClient({
    runtimeFile: env.runtimeFile,
    homeDir: env.home,
    workspaceDir: env.wsA,
    extraEnv: { ANTIGRAVITY_CONVERSATION_ID: "" },
  });

  try {
    await mcpWithEnvSid.init();
    await mcpWithoutEnvSid.init();

    // 4A. tools/list schema check
    const toolsResp = await mcpWithEnvSid.request("tools/list");
    const tools = toolsResp.result.tools;
    const exoExecTool = tools.find((t) => t.name === "exo_exec");
    const exoBusTool = tools.find((t) => t.name === "exo_bus");
    assert.ok(exoExecTool.inputSchema.properties.pairAction.enum.includes("prune_emulators"));
    assert.ok(exoExecTool.inputSchema.properties.pairAction.enum.includes("select"));
    assert.ok(exoExecTool.inputSchema.properties.pairAction.enum.includes("remove"));
    assert.ok(exoBusTool.inputSchema.properties.limit);
    assert.ok(exoBusTool.inputSchema.properties.query);
    assert.ok(exoBusTool.inputSchema.properties.keyword);
    assert.ok(exoBusTool.inputSchema.properties.fromSessionId);

    // 4B. exo_exec(op="mobile_status"): online=true via mobileRelay even though legacy 8955 is offline
    const mobStatus = await mcpWithEnvSid.callTool("exo_exec", { op: "mobile_status" });
    assert.equal(mobStatus.isError, undefined);
    assert.equal(mobStatus.structuredContent.online, true);
    assert.equal(mobStatus.structuredContent.activeDevice.deviceId, "real-4g-phone");
    assert.equal(mobStatus.structuredContent.devices[0].deviceId, "real-4g-phone");
    assert.equal(mobStatus.structuredContent.devices[0].isEmulator, false);
    assert.equal(mobStatus.structuredContent.devices[1].deviceId, "emu-zombie-old");
    assert.equal(mobStatus.structuredContent.devices[1].isEmulator, true);
    assert.match(mobStatus.content[0].text, /HONOR Magic6/);

    // 4C. exo_exec(op="mobile_pair", pairAction="list"): complete device metadata in text & data.knownDevices
    const pairList = await mcpWithEnvSid.callTool("exo_exec", { op: "mobile_pair", pairAction: "list" });
    const known = pairList.structuredContent.data.knownDevices;
    assert.equal(known.length, 2);
    assert.equal(known[0].deviceId, "real-4g-phone");
    assert.equal(known[0].deviceName, "HONOR Magic6");
    assert.equal(known[0].isEmulator, false);
    assert.equal(known[0].online, true);
    assert.ok(known[0].transport);
    assert.ok(known[0].lastSeenAt);
    assert.equal(typeof known[0].preferred, "boolean");
    assert.match(pairList.content[0].text, /real-4g-phone/);
    assert.match(pairList.content[0].text, /emu-zombie-old/);

    // 4D. exo_exec(op="mobile_pair", pairAction="prune_emulators"): clears offline zombie emulator, keeps real phone
    const pruneCall = await mcpWithEnvSid.callTool("exo_exec", { op: "mobile_pair", pairAction: "prune_emulators" });
    assert.equal(pruneCall.structuredContent.removedCount, 1);
    assert.deepEqual(pruneCall.structuredContent.removedIds, ["emu-zombie-old"]);
    assert.equal(pruneCall.structuredContent.knownDevices.length, 1);
    assert.equal(pruneCall.structuredContent.knownDevices[0].deviceId, "real-4g-phone");

    // 4E. exo_exec(op="mobile") prioritizes mobileRelay and converts screenshot base64 into MCP image block
    const fakeJpegB64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString("base64");
    const pullPromise = fetch(`${daemon2.origin}/api/exoskeleton/mobile/relay/pull?deviceId=real-4g-phone&waitMs=5000`);
    const mobileCallPromise = mcpWithEnvSid.callTool("exo_exec", {
      op: "mobile",
      mobileOp: "bg_snapshot",
      app: "小红书",
      includeScreenshot: true,
      timeoutMs: 8000,
    });
    const pullResp = await (await pullPromise).json();
    assert.equal(pullResp.ok, true);
    assert.equal(pullResp.commands.length, 1);
    const cmd = pullResp.commands[0];
    assert.equal(cmd.commandType, "background_task");
    assert.equal(cmd.payload.op, "bg_snapshot");
    assert.equal(cmd.payload.app, "小红书");
    assert.equal(cmd.payload.includeScreenshot, true);

    // Phone submits execution receipt with screenshotJpegB64
    const submitRes = await fetch(`${daemon2.origin}/api/exoskeleton/mobile/relay/result`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        deviceId: "real-4g-phone",
        commandId: cmd.commandId,
        ok: true,
        result: {
          ok: true,
          pageTitle: "小红书首页",
          screenshotJpegB64: fakeJpegB64,
        },
      }),
    });
    assert.equal(submitRes.status, 200);

    const mobileCallRes = await mobileCallPromise;
    assert.equal(mobileCallRes.isError, undefined);
    assert.equal(mobileCallRes.structuredContent.ok, true);
    assert.equal(mobileCallRes.structuredContent.deviceId, "real-4g-phone");
    const imgBlock = mobileCallRes.content.find((b) => b.type === "image");
    assert.ok(imgBlock, "MCP response must include an image block extracted from relay result");
    assert.equal(imgBlock.data, fakeJpegB64);
    assert.equal(imgBlock.mimeType, "image/jpeg");
    assert.equal(mobileCallRes.structuredContent.data.result.screenshotJpegB64, undefined, "base64 must be stripped from JSON");

    // 4F. exo_exec(op="state") & exo_bus(op="status") highlight pendingCompanionAnnotations at top
    const stateRes = await mcpWithEnvSid.callTool("exo_exec", { op: "state", workspaceDir: env.wsA });
    assert.equal(stateRes.structuredContent.pendingCompanionAnnotations.length, 1);
    assert.match(stateRes.content[0].text.split("\n")[0], /外部伴生画布批注提醒.*chemsmith.*5 mol%/);

    const busStatusRes = await mcpWithEnvSid.callTool("exo_bus", { op: "status", workspaceDir: env.wsA });
    assert.equal(busStatusRes.structuredContent.pendingCompanionAnnotations.length, 1);
    assert.match(busStatusRes.content[0].text.split("\n")[0], /外部伴生画布批注提醒.*chemsmith/);

    // 4G. exo_bus(op="sessions"): default compact limit raised to 20 + explicit limit + case-insensitive query/keyword filter
    const sessDefault = await mcpWithEnvSid.callTool("exo_bus", { op: "sessions" });
    assert.equal(sessDefault.structuredContent.compact, true);
    assert.equal(sessDefault.structuredContent.sessions.length, 20, "compact default limit should be 20");
    assert.equal(sessDefault.structuredContent.totalSessionCount, 24);
    assert.equal(sessDefault.structuredContent.truncated, true);

    const sessQuery = await mcpWithEnvSid.callTool("exo_bus", { op: "sessions", query: "glycosylation" });
    assert.equal(sessQuery.structuredContent.sessions.length, 1);
    assert.equal(sessQuery.structuredContent.sessions[0].id, "sess-18");

    const sessKeywordLimit = await mcpWithEnvSid.callTool("exo_bus", { op: "sessions", keyword: "routine", limit: 5, full: true });
    assert.equal(sessKeywordLimit.structuredContent.compact, false);
    assert.equal(sessKeywordLimit.structuredContent.sessions.length, 5);
    assert.equal(sessKeywordLimit.structuredContent.sessionCount, 23);

    // 4H. exo_bus(op="send_session"): auto-attaches ANTIGRAVITY_CONVERSATION_ID and supports explicit fromSessionId when env unset
    const sendAuto = await mcpWithEnvSid.callTool("exo_bus", {
      op: "send_session",
      targetHostId: "codex",
      targetSessionId: "sess-02",
      message: "请核对实验条件",
    });
    assert.equal(sendAuto.isError, undefined);
    assert.equal(sendAuto.structuredContent.replyHint, undefined);
    assert.equal(capturedSendPayloads[0].fromHost, "antigravity");
    assert.equal(capturedSendPayloads[0].fromSessionId, "conv-env-owner-1234");

    const sendExplicit = await mcpWithoutEnvSid.callTool("exo_bus", {
      op: "send_session",
      targetHostId: "codex",
      targetSessionId: "sess-02",
      fromSessionId: "conv-explicit-9999",
      message: "显式携带原发件会话 ID",
    });
    assert.equal(sendExplicit.isError, undefined);
    assert.equal(sendExplicit.structuredContent.replyHint, undefined);
    assert.equal(capturedSendPayloads[1].fromHost, "antigravity");
    assert.equal(capturedSendPayloads[1].fromSessionId, "conv-explicit-9999");

    // 4I. When no device is online, exo_exec(op="mobile") returns rich unified diagnosis
    await mcpWithEnvSid.callTool("exo_exec", { op: "mobile_pair", pairAction: "remove", deviceId: "real-4g-phone" });
    const mobOffline = await mcpWithEnvSid.callTool("exo_exec", { op: "mobile", mobileOp: "bg_catalog" });
    assert.equal(mobOffline.isError, true);
    assert.match(mobOffline.content[0].text, /诊断：/);
    assert.ok(mobOffline.structuredContent.diagnosis);
  } finally {
    await mcpWithEnvSid.close();
    await mcpWithoutEnvSid.close();
    await daemon2.close();
    env.cleanup();
  }
});
