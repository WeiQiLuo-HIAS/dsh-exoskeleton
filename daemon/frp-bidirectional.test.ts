import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildAliyunFrpsInstallScript,
  buildFrpcToml,
  buildFrpsToml,
  buildSshRelayKeeperScript,
  maskAuthToken,
  mountFrpTunnelRoutes,
  normalizeFrpConfig,
} from "./frp-tunnel.mjs";
import { mountMobileRelayRoutes } from "./mobile-relay.mjs";
import {
  decryptE2eeEnvelope,
  encryptE2eeEnvelope,
  mountRemoteTunnelRoutes,
} from "./remote-tunnel.mjs";
import { createHttpWebServerAdapter } from "./server.mjs";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sendJson(res: http.ServerResponse | { statusCode: number; writableEnded: boolean; setHeader?: (k: string, v: string) => void; end: (s: string) => void }, status: number, body: unknown) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader?.("content-type", "application/json; charset=utf-8");
  res.setHeader?.("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: http.IncomingMessage & { body?: unknown }): Promise<Record<string, unknown>> {
  if (req?.body !== undefined) {
    return typeof req.body === "string" ? (JSON.parse(req.body || "{}") as Record<string, unknown>) : (req.body as Record<string, unknown>);
  }
  let text = "";
  for await (const chunk of req) text += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
  return text.trim() ? (JSON.parse(text) as Record<string, unknown>) : {};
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

async function createIntegratedHarness(extraFrpOpts: Record<string, unknown> = {}, extraRelayOpts: Record<string, unknown> = {}) {
  const exoHome = makeTempDir("exo-frp-e2e-");
  const webServer = createHttpWebServerAdapter();
  const token = "exo-test-bearer-token-0123456789abcdef";
  const events: Array<{ name: string; payload: unknown }> = [];
  const publicUrlChanges: string[] = [];
  let daemonPort = 0;

  let frpTunnelRef: ReturnType<typeof mountFrpTunnelRoutes> | null = null;
  const remoteTunnel = mountRemoteTunnelRoutes(webServer, {
    exoHome,
    discoveryPort: null,
    sleepGuardDriver: { start() {}, stop() {} },
    verifyBearerToken: (t: string) => t === token,
    getRemoteToken: () => token,
    getPort: () => daemonPort,
    onE2eeVerified: (info: Record<string, unknown>) => { frpTunnelRef?.recordPairedHostVerified(info); },
    readJsonBody,
    sendJson,
  });

  const frpTunnel = mountFrpTunnelRoutes(webServer, {
    exoHome,
    ingressPort: 0,
    startupWaitMs: 120,
    onPublicUrlChanged: (url: string) => { publicUrlChanges.push(url); },
    emitEvent: (name: string, payload: unknown) => { events.push({ name, payload }); },
    readJsonBody,
    sendJson,
    ...extraFrpOpts,
  });
  frpTunnelRef = frpTunnel;

  const mobileRelay = mountMobileRelayRoutes(webServer, {
    checkAccess: (req: http.IncomingMessage) => {
      const auth = String(req?.headers?.authorization || "");
      if (auth === `Bearer ${token}`) return { ok: true, status: 200, error: "" };
      const addr = String(req?.socket?.remoteAddress || "");
      if (addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1") return { ok: true, status: 200, error: "" };
      return { ok: false, status: 401, error: "unauthorized" };
    },
    emitEvent: (name: string, payload: unknown) => { events.push({ name, payload }); },
    touchActivity: () => remoteTunnel.touchActivity(),
    readJsonBody,
    sendJson,
    ...extraRelayOpts,
  });

  const server = http.createServer((req, res) => {
    if (remoteTunnel.enforceRemoteE2eeGuard(req, res)) return;
    void webServer.dispatch(req, res);
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      daemonPort = typeof addr === "object" && addr ? addr.port : 0;
      webServer.setAddress("127.0.0.1", daemonPort);
      resolveListen();
    });
  });

  cleanups.push(async () => {
    mobileRelay.dispose();
    await frpTunnel.dispose();
    remoteTunnel.dispose();
    await new Promise<void>((done) => server.close(() => done()));
  });

  const keyMeta = remoteTunnel.getKeyMeta();
  const keyBuf = Buffer.from(keyMeta.e2eeKey, "base64");
  let nonceSeq = 0;

  async function e2eeCall(baseUrl: string, method: "GET" | "POST", path: string, body?: Record<string, unknown>) {
    const nonce = `frp-nonce-${Date.now()}-${++nonceSeq}`;
    const env = encryptE2eeEnvelope({
      keyBuf,
      keyId: keyMeta.keyId,
      plaintextObj: body !== undefined ? { method, path, body } : { method, path },
      ts: Date.now(),
      nonce,
    });
    const res = await fetch(`${baseUrl}/api/exoskeleton/v1/e2ee`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "x-exo-enc": "aes-256-gcm-v1",
        "x-exo-key-id": keyMeta.keyId,
      },
      body: JSON.stringify(env),
    });
    expect(res.status).toBe(200);
    const respEnv = (await res.json()) as Record<string, unknown>;
    expect(respEnv.nonce).toBe(nonce);
    return decryptE2eeEnvelope({ keyBuf, keyId: keyMeta.keyId, envelope: respEnv, isResponse: true }) as {
      status: number;
      data: Record<string, unknown>;
    };
  }

  return {
    exoHome,
    token,
    daemonOrigin: `http://127.0.0.1:${daemonPort}`,
    remoteTunnel,
    frpTunnel,
    mobileRelay,
    events,
    publicUrlChanges,
    e2eeCall,
  };
}

describe("frp-tunnel configuration generation, security guards, and Aliyun deployment artifacts", () => {
  it("normalizes config with strong 32-byte random token, derives publicBaseUrl, and blocks injection payloads", () => {
    const base = normalizeFrpConfig({ serverAddr: "47.100.12.34" });
    expect(base.serverPort).toBe(7000);
    expect(base.remotePort).toBe(18957);
    expect(base.useTls).toBe(true);
    expect(base.authToken).toMatch(/^[0-9a-f]{64}$/);
    expect(base.publicBaseUrl).toBe("http://47.100.12.34:18957");
    expect(maskAuthToken(base.authToken)).toContain("••••");
    expect(maskAuthToken(base.authToken)).not.toBe(base.authToken);

    // Preserves existing token when masked value is sent back from UI
    const preserved = normalizeFrpConfig({ serverAddr: "47.100.12.34", authToken: maskAuthToken(base.authToken) }, base);
    expect(preserved.authToken).toBe(base.authToken);

    // Supports IPv6 & customDomain derivation
    const ipv6Cfg = normalizeFrpConfig({ serverAddr: "240e:3b0::99", remotePort: 19999 }, base);
    expect(ipv6Cfg.publicBaseUrl).toBe("http://[240e:3b0::99]:19999");

    const domainCfg = normalizeFrpConfig({ serverAddr: "47.100.12.34", customDomain: "exo.example.com" }, base);
    expect(domainCfg.publicBaseUrl).toBe("https://exo.example.com");

    // Rejects TOML / shell injection attempts
    expect(() => normalizeFrpConfig({ serverAddr: '47.100.1.1"\n[evil]' })).toThrow();
    expect(() => normalizeFrpConfig({ serverAddr: "47.100.1.1; rm -rf /" })).toThrow();
    expect(() => normalizeFrpConfig({ customDomain: "evil.com$(id)" })).toThrow();
    expect(() => normalizeFrpConfig({ authToken: "short" })).toThrow();
  });

  it("generates secure TLS-enabled frpc.toml, least-privilege frps.toml, and Aliyun systemd install script", () => {
    const cfg = normalizeFrpConfig({ enabled: true, serverAddr: "47.100.88.66", serverPort: 7000, remotePort: 18957 });
    const frpcToml = buildFrpcToml(cfg, { localPort: 18958 });
    expect(frpcToml).toContain('serverAddr = "47.100.88.66"');
    expect(frpcToml).toContain("serverPort = 7000");
    expect(frpcToml).toContain("loginFailExit = false");
    expect(frpcToml).toContain('auth.method = "token"');
    expect(frpcToml).toContain(`auth.token = "${cfg.authToken}"`);
    expect(frpcToml).toContain("transport.tls.enable = true");
    expect(frpcToml).toContain('localIP = "127.0.0.1"');
    expect(frpcToml).toContain("localPort = 18958");
    expect(frpcToml).toContain("remotePort = 18957");

    const keeperScript = buildSshRelayKeeperScript({ serverAddr: "47.100.88.66", sshPort: 22, remotePort: 18957, localIngressPort: 18958 });
    expect(keeperScript).toContain("ServerAliveInterval=15");
    expect(keeperScript).toContain("ServerAliveCountMax=3");
    expect(keeperScript).toContain("ExitOnForwardFailure=yes");
    expect(keeperScript).toContain("TCPKeepAlive=yes");
    expect(keeperScript).toContain("buildCleanTunnelEnv");
    expect(keeperScript).toContain("runHealthCheck");

    const frpsToml = buildFrpsToml(cfg);
    expect(frpsToml).toContain("bindPort = 7000");
    expect(frpsToml).toContain(`auth.token = "${cfg.authToken}"`);
    expect(frpsToml).toContain("transport.tls.force = true");
    expect(frpsToml).toContain("{ single = 18957 }");
    // Must never expose an unauthenticated dashboard
    expect(frpsToml).not.toContain("dashboardPort");
    expect(frpsToml).not.toContain("webServer");

    const script = buildAliyunFrpsInstallScript(cfg);
    expect(script).toContain("#!/usr/bin/env bash");
    expect(script).toContain(cfg.authToken);
    expect(script).toContain("chmod 600 /etc/frp/frps.toml");
    expect(script).toContain("exoskeleton-frps.service");
    expect(script).toContain("systemctl enable --now exoskeleton-frps.service");
    expect(script).toContain("TCP 7000");
    expect(script).toContain("TCP 18957");
  });
});

describe("end-to-end FRP ingress 426 guard + bidirectional E2EE (Phone <-> PC) live relay", () => {
  it("blocks plaintext traffic via FRP ingress with HTTP 426 while delivering E2EE PC->Phone commands in <50ms and returning encrypted receipts", async () => {
    const h = await createIntegratedHarness();

    // 1. Save FRP config & verify token is masked on GET and callback fires
    const saveRes = await fetch(`${h.daemonOrigin}/api/exoskeleton/remote/frp/config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: true, serverAddr: "47.100.55.66", serverPort: 7000, remotePort: 18957 }),
    });
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as {
      ok: boolean;
      config: Record<string, unknown>;
      ingress: { listening: boolean; port: number };
    };
    expect(saved.ok).toBe(true);
    expect(saved.config.enabled).toBe(true);
    expect(saved.config.publicBaseUrl).toBe("http://47.100.55.66:18957");
    expect(saved.config.hasAuthToken).toBe(true);
    expect(saved.config.authToken).toBeUndefined();
    expect(saved.ingress.listening).toBe(true);
    expect(saved.ingress.port).toBeGreaterThan(0);
    expect(h.publicUrlChanges).toContain("http://47.100.55.66:18957");

    // Disk persistence check + proxy header block on sensitive endpoints
    const rawDisk = JSON.parse(readFileSync(join(h.exoHome, "frp-config.json"), "utf8")) as { authToken: string };
    expect(rawDisk.authToken).toMatch(/^[0-9a-f]{64}$/);
    const getCfgRes = await fetch(`${h.daemonOrigin}/api/exoskeleton/remote/frp/config`);
    expect(getCfgRes.status).toBe(200);
    const getCfgText = await getCfgRes.text();
    expect(getCfgText).not.toContain(rawDisk.authToken);
    const getCfgJson = JSON.parse(getCfgText) as { ok: boolean; config: { hasAuthToken: boolean; authToken?: string } };
    expect(getCfgJson.ok).toBe(true);
    expect(getCfgJson.config.hasAuthToken).toBe(true);
    expect(getCfgJson.config.authToken).toBeUndefined();

    const scriptLocal = await fetch(`${h.daemonOrigin}/api/exoskeleton/remote/frp/server-script`);
    expect(scriptLocal.status).toBe(200);
    const scriptBody = (await scriptLocal.json()) as { ok: boolean; script: string };
    expect(scriptBody.ok).toBe(true);
    expect(scriptBody.script).toContain(rawDisk.authToken);

    const scriptViaProxy = await fetch(`${h.daemonOrigin}/api/exoskeleton/remote/frp/server-script`, {
      headers: { "x-forwarded-for": "198.51.100.22" },
    });
    expect(scriptViaProxy.status).toBe(426);

    // 2. FRP Ingress 426 hard barrier: plaintext requests hitting the frpc-exposed port MUST return 426
    // even if an attacker forges Host: 127.0.0.1 and supplies a valid Bearer token!
    const ingressOrigin = `http://127.0.0.1:${saved.ingress.port}`;
    for (const [m, p] of [
      ["GET", "/api/exoskeleton/remote/status"],
      ["GET", "/api/exoskeleton/mobile/relay/status"],
      ["GET", "/api/exoskeleton/remote/frp/server-script"],
      ["POST", "/api/exoskeleton/mobile/relay/dispatch"],
    ] as const) {
      const blocked = await fetch(`${ingressOrigin}${p}`, {
        method: m,
        headers: { authorization: `Bearer ${h.token}`, "content-type": "application/json" },
        ...(m === "POST" ? { body: JSON.stringify({ deviceId: "p1", commandType: "ping" }) } : {}),
      });
      expect(blocked.status).toBe(426);
      const bJson = (await blocked.json()) as { ok: boolean; error: string };
      expect(bJson.ok).toBe(false);
      expect(bJson.error).toContain("exo-e2ee-v1");
    }

    // 3. Honest public probe: plaintext /ping proves reachability ONLY (never e2eeVerified=true), unreachable port fails honestly
    const probeOkRes = await fetch(`${h.daemonOrigin}/api/exoskeleton/remote/frp/probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: ingressOrigin, timeoutMs: 2000 }),
    });
    const probeOk = (await probeOkRes.json()) as {
      ok: boolean; reachable: boolean; e2eeVerified: boolean; e2eeRequired: boolean;
      configured: { configured: boolean; updatedAt: string };
      lastReachable: { reachable: boolean; url: string; checkedAt: string; verifiedAt: string };
      pairedHostVerified: { verified: boolean; verifiedAt: string };
    };
    expect(probeOk.ok).toBe(true);
    expect(probeOk.reachable).toBe(true);
    expect(probeOk.e2eeVerified).toBe(false);
    expect(probeOk.e2eeRequired).toBe(true);
    expect(probeOk.configured.configured).toBe(true);
    expect(probeOk.configured.updatedAt).toBeTruthy();
    expect(probeOk.lastReachable.reachable).toBe(true);
    expect(probeOk.lastReachable.url).toBe(ingressOrigin);
    expect(probeOk.lastReachable.verifiedAt).toBeTruthy();
    expect(probeOk.pairedHostVerified.verified).toBe(false);

    const probeFailRes = await fetch(`${h.daemonOrigin}/api/exoskeleton/remote/frp/probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "http://127.0.0.1:1", timeoutMs: 600 }),
    });
    const probeFail = (await probeFailRes.json()) as { ok: boolean; reachable: boolean; error: string };
    expect(probeFail.ok).toBe(false);
    expect(probeFail.reachable).toBe(false);
    expect(probeFail.error.length).toBeGreaterThan(4);

    // 4. Direction A (Phone -> PC over FRP ingress E2EE): query PC status securely & verify pairedHostVerified flips true ONLY after real E2EE decrypt
    const phoneReadPc = await h.e2eeCall(ingressOrigin, "GET", "/api/exoskeleton/remote/status");
    expect(phoneReadPc.status).toBe(200);
    expect(phoneReadPc.data.ok).toBe(true);
    const verifiedStatus = h.frpTunnel.getStatus();
    expect(verifiedStatus.pairedHostVerified.verified).toBe(true);
    expect(verifiedStatus.pairedHostVerified.verifiedAt).toBeTruthy();
    expect(verifiedStatus.pairedHostVerified.via).toBe("frp");

    // 5. Direction B (PC -> Phone over FRP ingress E2EE): instant (<50ms) long-poll wake-up + encrypted receipt
    const pullPromise = h.e2eeCall(
      ingressOrigin,
      "GET",
      "/api/exoskeleton/mobile/relay/pull?deviceId=redmagic-10&deviceName=RedMagic10Pro&waitMs=10000",
    );
    await new Promise((r) => setTimeout(r, 35));

    const dispatchStart = Date.now();
    const dispatchHttpPromise = fetch(`${h.daemonOrigin}/api/exoskeleton/mobile/relay/dispatch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        deviceId: "redmagic-10",
        commandType: "ocr",
        payload: { app: "memo", region: "full" },
        waitForResult: true,
        timeoutMs: 5000,
      }),
    });

    const pullResult = await pullPromise;
    const wakeupMs = Date.now() - dispatchStart;
    expect(wakeupMs).toBeLessThan(50);
    expect(pullResult.status).toBe(200);
    expect(pullResult.data.ok).toBe(true);
    const cmds = pullResult.data.commands as Array<{ commandId: string; commandType: string; payload: Record<string, unknown> }>;
    expect(cmds).toHaveLength(1);
    expect(cmds[0].commandType).toBe("ocr");
    expect(cmds[0].payload).toEqual({ app: "memo", region: "full" });

    // Phone submits encrypted execution receipt back over FRP ingress
    const submitRes = await h.e2eeCall(ingressOrigin, "POST", "/api/exoskeleton/mobile/relay/result", {
      deviceId: "redmagic-10",
      commandId: cmds[0].commandId,
      ok: true,
      result: { text: "会议纪要已识别", confidence: 0.98 },
      blockedBySafetyGuard: false,
    });
    expect(submitRes.status).toBe(200);
    expect(submitRes.data.ok).toBe(true);
    expect(submitRes.data.status).toBe("completed");

    // PC dispatch promise wakes immediately with full receipt
    const dispatchHttp = await dispatchHttpPromise;
    expect(dispatchHttp.status).toBe(200);
    const receipt = (await dispatchHttp.json()) as {
      ok: boolean;
      completed: boolean;
      delivered: boolean;
      blockedBySafetyGuard: boolean;
      result: { text: string };
    };
    expect(receipt.ok).toBe(true);
    expect(receipt.completed).toBe(true);
    expect(receipt.delivered).toBe(true);
    expect(receipt.blockedBySafetyGuard).toBe(false);
    expect(receipt.result.text).toBe("会议纪要已识别");

    // 6. Safety guard redline propagation + auto device selection + cross-device spoofing rejection
    const pull2Promise = h.e2eeCall(ingressOrigin, "GET", "/api/exoskeleton/mobile/relay/pull?deviceId=redmagic-10&waitMs=5000");
    await new Promise((r) => setTimeout(r, 25));
    const guardDispatchPromise = h.mobileRelay.dispatchCommandToMobile("auto", {
      commandType: "background_task",
      payload: { action: "confirm_payment" },
      waitForResult: true,
      timeoutMs: 5000,
    });
    const pull2 = await pull2Promise;
    const cmd2 = (pull2.data.commands as Array<{ commandId: string }>)[0];

    // Wrong deviceId attempting to forge result is rejected with 403
    const spoofed = await h.e2eeCall(ingressOrigin, "POST", "/api/exoskeleton/mobile/relay/result", {
      deviceId: "other-phone",
      commandId: cmd2.commandId,
      ok: true,
    });
    expect(spoofed.status).toBe(403);

    // Real phone reports payment redline safety block
    const guardAck = await h.e2eeCall(ingressOrigin, "POST", "/api/exoskeleton/mobile/relay/result", {
      deviceId: "redmagic-10",
      commandId: cmd2.commandId,
      ok: false,
      blockedBySafetyGuard: true,
      error: "检测到支付界面，已物理冻结操作",
    });
    expect(guardAck.status).toBe(200);
    expect(guardAck.data.status).toBe("blocked");

    const guardReceipt = (await guardDispatchPromise) as { ok: boolean; status: string; blockedBySafetyGuard: boolean };
    expect(guardReceipt.ok).toBe(false);
    expect(guardReceipt.status).toBe("blocked");
    expect(guardReceipt.blockedBySafetyGuard).toBe(true);

    // 7. Relay status & SSE telemetry verification (zero credentials leaked)
    const relayStatusRes = await fetch(`${h.daemonOrigin}/api/exoskeleton/mobile/relay/status`);
    const relayStatus = (await relayStatusRes.json()) as {
      ok: boolean;
      onlineCount: number;
      devices: Array<{ deviceId: string; transport: string; online: boolean }>;
      counts: { completed: number; blocked: number };
    };
    expect(relayStatus.ok).toBe(true);
    expect(relayStatus.onlineCount).toBe(1);
    expect(relayStatus.devices[0].deviceId).toBe("redmagic-10");
    expect(relayStatus.devices[0].transport).toBe("remote_e2ee");
    expect(relayStatus.counts.completed).toBe(1);
    expect(relayStatus.counts.blocked).toBe(1);
    expect(JSON.stringify(relayStatus)).not.toContain(h.token);
    expect(JSON.stringify(relayStatus)).not.toContain(rawDisk.authToken);
    expect(h.events.some((e) => e.name === "mobile.relay.dispatched")).toBe(true);
    expect(h.events.some((e) => e.name === "mobile.relay.result")).toBe(true);
  }, 15_000);

  it("handles queued-before-pull commands, supersedes stale long-poll on reconnect, and returns empty array on timeout", async () => {
    const h = await createIntegratedHarness();
    const ingressPort = await h.frpTunnel.ensureIngressListening(0);
    const ingressOrigin = `http://127.0.0.1:${ingressPort}`;

    // 1. Queued before phone pulls -> drained immediately on next pull
    const queued = await h.mobileRelay.dispatchCommandToMobile("pixel-queued", {
      commandType: "decision_push",
      payload: { questionId: "q-99", title: "是否采用方案 A？" },
    });
    expect(queued.ok).toBe(true);
    expect(queued.deliveredImmediately).toBe(false);

    const drained = await h.e2eeCall(ingressOrigin, "GET", "/api/exoskeleton/mobile/relay/pull?deviceId=pixel-queued&waitMs=2000");
    expect(drained.status).toBe(200);
    const drainedCmds = drained.data.commands as Array<{ commandId: string; commandType: string }>;
    expect(drainedCmds).toHaveLength(1);
    expect(drainedCmds[0].commandId).toBe(queued.commandId);
    expect(drainedCmds[0].commandType).toBe("decision_push");

    // 2. Reconnect supersedes stale hanging long-poll cleanly with replaced=true
    const stalePoll = h.e2eeCall(ingressOrigin, "GET", "/api/exoskeleton/mobile/relay/pull?deviceId=pixel-queued&waitMs=10000");
    await new Promise((r) => setTimeout(r, 25));
    const freshPoll = h.e2eeCall(ingressOrigin, "GET", "/api/exoskeleton/mobile/relay/pull?deviceId=pixel-queued&waitMs=40");

    const [staleRes, freshRes] = await Promise.all([stalePoll, freshPoll]);
    expect(staleRes.status).toBe(200);
    expect(staleRes.data.replaced).toBe(true);
    expect(staleRes.data.commands).toEqual([]);
    expect(freshRes.status).toBe(200);
    expect(freshRes.data.ok).toBe(true);
    expect(freshRes.data.commands).toEqual([]);
  }, 10_000);

  it("A3 regression: keeps onlineCount=0 without real phone traffic, rejects 33rd queued command with HTTP 429, and settles expired counts cleanly (pending=0, failed=32)", async () => {
    let fakeNow = Date.now();
    const h = await createIntegratedHarness({}, { nowFn: () => fakeNow });

    // 0 commands -> onlineCount=0, pending=0, failed=0
    const st0 = h.mobileRelay.getStatus();
    expect(st0.onlineCount).toBe(0);
    expect(st0.counts.pending).toBe(0);
    expect(st0.counts.failed).toBe(0);

    // 1 command to a never-connected device -> onlineCount MUST remain 0 (no fake online!)
    const r1 = await fetch(`${h.daemonOrigin}/api/exoskeleton/mobile/relay/dispatch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceId: "ghost-phone", commandType: "ping", timeoutMs: 2000 }),
    });
    expect(r1.status).toBe(200);
    const st1 = h.mobileRelay.getStatus();
    expect(st1.onlineCount).toBe(0);
    expect(st1.devices[0].online).toBe(false);
    expect(st1.devices[0].lastSeenAt).toBe("");
    expect(st1.counts.pending).toBe(1);

    // Fill remaining 31 slots (total 32) -> all 200
    for (let i = 2; i <= 32; i += 1) {
      const res = await fetch(`${h.daemonOrigin}/api/exoskeleton/mobile/relay/dispatch`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deviceId: "ghost-phone", commandType: "ping", payload: { n: i }, timeoutMs: 2000 }),
      });
      expect(res.status).toBe(200);
    }
    const st32 = h.mobileRelay.getStatus();
    expect(st32.onlineCount).toBe(0);
    expect(st32.counts.pending).toBe(32);

    // 33rd command -> MUST be rejected explicitly with HTTP 429 queue_full, never creating ghost pending!
    const r33 = await fetch(`${h.daemonOrigin}/api/exoskeleton/mobile/relay/dispatch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceId: "ghost-phone", commandType: "ping", payload: { n: 33 }, timeoutMs: 2000 }),
    });
    expect(r33.status).toBe(429);
    const b33 = (await r33.json()) as { ok: boolean; status: string };
    expect(b33.ok).toBe(false);
    expect(b33.status).toBe("queue_full");
    expect(h.mobileRelay.getStatus().counts.pending).toBe(32);

    // Advance virtual clock past timeoutMs -> ALL 32 expire cleanly: pending=0, expired=32, failed=32, onlineCount=0
    fakeNow += 3000;
    const stAfter = h.mobileRelay.getStatus();
    expect(stAfter.onlineCount).toBe(0);
    expect(stAfter.counts.pending).toBe(0);
    expect(stAfter.counts.expired).toBe(32);
    expect(stAfter.counts.failed).toBe(32);
  }, 10_000);

  it("A4 regression: tracks queued -> dispatched -> acked -> completed, updates expired command to late_completed on late result, and records unknown_interrupted", async () => {
    const h = await createIntegratedHarness();
    const ingressPort = await h.frpTunnel.ensureIngressListening(0);
    const ingressOrigin = `http://127.0.0.1:${ingressPort}`;

    // 1. Full reliable lifecycle: queued -> dispatched -> acked -> completed
    const d1 = await h.mobileRelay.dispatchCommandToMobile("phone-a4", {
      commandType: "status", payload: { detail: true }, timeoutMs: 5000,
    });
    expect(d1.ok).toBe(true);
    expect(d1.status).toBe("queued");
    expect(h.mobileRelay.getCommand(d1.commandId)?.status).toBe("queued");

    const pull1 = await h.e2eeCall(ingressOrigin, "GET", "/api/exoskeleton/mobile/relay/pull?deviceId=phone-a4&waitMs=500");
    expect(pull1.status).toBe(200);
    expect(h.mobileRelay.getCommand(d1.commandId)?.status).toBe("dispatched");

    const ackRes = await fetch(`${h.daemonOrigin}/api/exoskeleton/mobile/relay/ack`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${h.token}` },
      body: JSON.stringify({ deviceId: "phone-a4", commandId: d1.commandId }),
    });
    expect(ackRes.status).toBe(200);
    const ackBody = (await ackRes.json()) as { ok: boolean; status: string; ackedAt: string };
    expect(ackBody.ok).toBe(true);
    expect(ackBody.status).toBe("acked");
    expect(ackBody.ackedAt.length).toBeGreaterThan(10);
    expect(h.mobileRelay.getCommand(d1.commandId)?.status).toBe("acked");
    expect(h.events.some((e) => e.name === "mobile.relay.acked")).toBe(true);

    const res1 = await h.e2eeCall(ingressOrigin, "POST", "/api/exoskeleton/mobile/relay/result", {
      deviceId: "phone-a4", commandId: d1.commandId, ok: true, result: { battery: 88 },
    });
    expect(res1.status).toBe(200);
    expect(res1.data.status).toBe("completed");
    expect(h.mobileRelay.getCommand(d1.commandId)?.status).toBe("completed");

    // 2. Timeout -> expired -> late phone result updates SAME record to late_completed preserving result & expiredAt
    const pull2Promise = h.e2eeCall(ingressOrigin, "GET", "/api/exoskeleton/mobile/relay/pull?deviceId=phone-a4&waitMs=5000");
    await new Promise((r) => setTimeout(r, 25));
    const waitExpired = await h.mobileRelay.dispatchCommandToMobile("phone-a4", {
      commandType: "ocr", payload: { doc: "invoice" }, waitForResult: true, timeoutMs: 500,
    });
    const pull2 = await pull2Promise;
    const lateCmdId = (pull2.data.commands as Array<{ commandId: string }>)[0].commandId;
    expect(waitExpired.ok).toBe(false);
    expect(waitExpired.status).toBe("expired");
    expect(h.mobileRelay.getCommand(lateCmdId)?.status).toBe("expired");
    const savedExpiredAt = h.mobileRelay.getCommand(lateCmdId)?.expiredAt;
    expect(savedExpiredAt).toBeTruthy();

    // Phone reconnects and submits the late result for the same commandId
    const lateRes = await h.e2eeCall(ingressOrigin, "POST", "/api/exoskeleton/mobile/relay/result", {
      deviceId: "phone-a4", commandId: lateCmdId, ok: true, result: { text: "发票金额 128 元" },
    });
    expect(lateRes.status).toBe(200);
    expect(lateRes.data.status).toBe("late_completed");
    expect(lateRes.data.late).toBe(true);
    const updatedCmd = h.mobileRelay.getCommand(lateCmdId);
    expect(updatedCmd?.status).toBe("late_completed");
    expect(updatedCmd?.expiredAt).toBe(savedExpiredAt);
    expect(updatedCmd?.lateReceivedAt).toBeTruthy();
    expect(updatedCmd?.result).toEqual({ text: "发票金额 128 元" });

    // 3. unknown_interrupted preserved honestly for human confirmation
    const d3 = await h.mobileRelay.dispatchCommandToMobile("phone-a4", {
      commandType: "background_task", payload: { action: "send_msg" }, timeoutMs: 5000,
    });
    await h.e2eeCall(ingressOrigin, "GET", "/api/exoskeleton/mobile/relay/pull?deviceId=phone-a4&waitMs=500");
    const intrRes = await h.e2eeCall(ingressOrigin, "POST", "/api/exoskeleton/mobile/relay/result", {
      deviceId: "phone-a4", commandId: d3.commandId, ok: false, status: "unknown_interrupted", error: "进程中途被系统回收",
    });
    expect(intrRes.status).toBe(200);
    expect(intrRes.data.status).toBe("unknown_interrupted");
    expect(h.mobileRelay.getCommand(d3.commandId)?.status).toBe("unknown_interrupted");

    const finalSt = h.mobileRelay.getStatus();
    expect(finalSt.counts.completed).toBe(2); // 1 completed + 1 late_completed
    expect(finalSt.counts.lateCompleted).toBe(1);
    expect(finalSt.counts.expired).toBe(0); // transitioned to late_completed
    expect(finalSt.counts.unknownInterrupted).toBe(1);
  }, 15_000);
});

describe("frpc process supervision mocks and zero-leak dispose()", () => {
  it("reports missing frpc honestly, supervises mock start/crash/stop, and cleanly releases pending timers on dispose()", async () => {
    let killed = false;
    let mode: "ok" | "crash" = "ok";
    let spawnCount = 0;

    const h = await createIntegratedHarness({
      findFrpcFn: () => (spawnCount === 0 ? "" : "mock-frpc"),
      spawnFn: () => {
        const proc = new EventEmitter() as EventEmitter & { pid: number; stdout: EventEmitter; stderr: EventEmitter; kill: () => void };
        proc.pid = 43210;
        proc.stdout = new EventEmitter();
        proc.stderr = new EventEmitter();
        proc.kill = () => { killed = true; proc.emit("exit", 0); };
        setTimeout(() => {
          if (mode === "ok") proc.stdout.emit("data", "2026/12/23 [I] [exoskeleton-e2ee] start proxy success\n");
          else {
            proc.stderr.emit("data", "login to server failed: token mismatch\n");
            proc.emit("exit", 1);
          }
        }, 20);
        return proc;
      },
    });

    await fetch(`${h.daemonOrigin}/api/exoskeleton/remote/frp/config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: true, serverAddr: "47.100.1.9" }),
    });

    // 1. Missing binary returns honest uninstalled error
    const missingRes = await fetch(`${h.daemonOrigin}/api/exoskeleton/remote/frp/start`, { method: "POST" });
    const missing = (await missingRes.json()) as { ok: boolean; frpc: { installed: boolean; running: boolean; installHint: string } };
    expect(missing.ok).toBe(false);
    expect(missing.frpc.installed).toBe(false);
    expect(missing.frpc.running).toBe(false);
    expect(missing.frpc.installHint).toContain("frp");

    // 2. Mock start succeeds and writes runtime frpc.toml
    spawnCount = 1;
    const startRes = await fetch(`${h.daemonOrigin}/api/exoskeleton/remote/frp/start`, { method: "POST" });
    const started = (await startRes.json()) as { ok: boolean; frpc: { installed: boolean; running: boolean; pid: number } };
    expect(started.ok).toBe(true);
    expect(started.frpc.running).toBe(true);
    expect(started.frpc.pid).toBe(43210);
    expect(existsSync(join(h.exoHome, "frpc.runtime.toml"))).toBe(true);
    expect(readFileSync(join(h.exoHome, "frpc.runtime.toml"), "utf8")).toContain("transport.tls.enable = true");

    // 3. Stop kills process cleanly
    const stopRes = await fetch(`${h.daemonOrigin}/api/exoskeleton/remote/frp/stop`, { method: "POST" });
    const stopped = (await stopRes.json()) as { ok: boolean; frpc: { running: boolean } };
    expect(stopped.ok).toBe(true);
    expect(stopped.frpc.running).toBe(false);
    expect(killed).toBe(true);

    // 4. Crash on startup reports honest error + logTail
    mode = "crash";
    const crashRes = await fetch(`${h.daemonOrigin}/api/exoskeleton/remote/frp/start`, { method: "POST" });
    const crashed = (await crashRes.json()) as { ok: boolean; error: string; frpc: { running: boolean; logTail: string; lastExitCode: number } };
    expect(crashed.ok).toBe(false);
    expect(crashed.frpc.running).toBe(false);
    expect(crashed.frpc.lastExitCode).toBe(1);
    expect(crashed.frpc.logTail).toContain("token mismatch");

    // 5. Pending long-poll + waitForResult settle cleanly on dispose() without hanging
    const ingressOrigin = `http://127.0.0.1:${h.frpTunnel.getIngressPort()}`;
    const hangingPull = h.e2eeCall(ingressOrigin, "GET", "/api/exoskeleton/mobile/relay/pull?deviceId=phone-dispose&waitMs=25000");
    await new Promise((r) => setTimeout(r, 25));
    const hangingDispatch = h.mobileRelay.dispatchCommandToMobile("phone-other", {
      commandType: "ping",
      waitForResult: true,
      timeoutMs: 25_000,
    });

    h.mobileRelay.dispose();
    await h.frpTunnel.dispose();

    const [pullClosed, dispatchClosed] = await Promise.all([hangingPull, hangingDispatch]);
    expect(pullClosed.status).toBe(200);
    expect(pullClosed.data.closed).toBe(true);
    expect((dispatchClosed as { ok: boolean }).ok).toBe(false);
    expect(h.frpTunnel.getIngressPort()).toBe(0);
  }, 15_000);

  it("blocks out-of-order stale probe replies, rejects generic/campus 200 responses, strips proxy env vars, and restarts crashed frpc with backoff", async () => {
    let releaseSlow: ((val: unknown) => void) | null = null;
    const validPing = { ok: true, service: "exoskeleton-e2ee", protocol: "exo-e2ee-v1", e2eeRequired: true };
    const spawnedEnvs: Array<Record<string, string | undefined>> = [];
    const spawnedProcs: Array<EventEmitter & { pid: number; stdout: EventEmitter; stderr: EventEmitter; kill: () => void }> = [];
    const savedProxyVars = {
      HTTP_PROXY: process.env.HTTP_PROXY,
      HTTPS_PROXY: process.env.HTTPS_PROXY,
      ALL_PROXY: process.env.ALL_PROXY,
      http_proxy: process.env.http_proxy,
      https_proxy: process.env.https_proxy,
      all_proxy: process.env.all_proxy,
      NO_PROXY: process.env.NO_PROXY,
    };

    process.env.HTTP_PROXY = "http://127.0.0.1:7890";
    process.env.HTTPS_PROXY = "http://127.0.0.1:7890";
    process.env.ALL_PROXY = "socks5://127.0.0.1:7891";
    process.env.http_proxy = "http://127.0.0.1:7890";
    process.env.https_proxy = "http://127.0.0.1:7890";
    process.env.all_proxy = "socks5://127.0.0.1:7891";
    process.env.NO_PROXY = "localhost,127.0.0.1";

    try {
      const h = await createIntegratedHarness({
        findFrpcFn: () => "mock-frpc",
        frpcRestartBaseMs: 40,
        frpcRestartMaxMs: 120,
        maxFrpcRestarts: 3,
        fetchFn: async (address: string) => {
          const host = new URL(address).hostname;
          if (host === "generic.invalid") return { status: 200, json: async () => ({ ok: true, service: "generic" }) };
          if (host === "campus-html.invalid") return { status: 200, json: async () => { throw new SyntaxError("Unexpected token <"); } };
          if (host === "campus-null.invalid") return { status: 200, json: async () => null };
          if (host === "slow.invalid") return await new Promise((r) => { releaseSlow = r; });
          if (host === "offline.invalid") throw new Error("network unreachable");
          return { status: 200, json: async () => validPing };
        },
        spawnFn: (_bin: string, _args: string[], opts: { env?: Record<string, string | undefined> }) => {
          spawnedEnvs.push({ ...(opts?.env || {}) });
          const proc = new EventEmitter() as EventEmitter & { pid: number; stdout: EventEmitter; stderr: EventEmitter; kill: () => void };
          proc.pid = 51000 + spawnedProcs.length;
          proc.stdout = new EventEmitter();
          proc.stderr = new EventEmitter();
          proc.kill = () => { proc.emit("exit", 0); };
          spawnedProcs.push(proc);
          setTimeout(() => { proc.stdout.emit("data", "start proxy success\n"); }, 10);
          return proc;
        },
      });

      // 1. Generic 200 JSON, campus 200 HTML, and 200 null must all fail honestly with e2eeVerified=false
      for (const badHost of ["generic.invalid", "campus-html.invalid", "campus-null.invalid"]) {
        const res = await h.frpTunnel.probePublicEndpoint(`https://${badHost}`);
        expect(res.ok).toBe(false);
        expect(res.reachable).toBe(false);
        expect(res.e2eeVerified).toBe(false);
        expect(res.error).toContain("不是外骨骼服务");
      }

      // Valid plaintext /ping sets reachable=true but e2eeVerified MUST remain false
      const pingOk = await h.frpTunnel.probePublicEndpoint("https://valid.invalid");
      expect(pingOk.ok).toBe(true);
      expect(pingOk.reachable).toBe(true);
      expect(pingOk.e2eeVerified).toBe(false);

      // 2. Out-of-order probe reply (slow.invalid resolving AFTER offline.invalid) must NOT overwrite latest probe
      const slowPromise = h.frpTunnel.probePublicEndpoint("https://slow.invalid");
      expect(releaseSlow).toBeTruthy();
      const latest = await h.frpTunnel.probePublicEndpoint("https://offline.invalid");
      expect(latest.reachable).toBe(false);
      releaseSlow!({ status: 200, json: async () => validPing });
      await slowPromise;
      const stAfterRace = h.frpTunnel.getStatus();
      expect(stAfterRace.probe.url).toBe("https://offline.invalid");
      expect(stAfterRace.probe.reachable).toBe(false);
      expect(stAfterRace.lastReachable.url).toBe("https://offline.invalid");
      expect(stAfterRace.lastReachable.reachable).toBe(false);

      // 3. Config change (configGen bump) also blocks in-flight old probe from overwriting state
      releaseSlow = null;
      const slowBeforeCfg = h.frpTunnel.probePublicEndpoint("https://slow.invalid");
      expect(releaseSlow).toBeTruthy();
      await fetch(`${h.daemonOrigin}/api/exoskeleton/remote/frp/config`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: true, serverAddr: "203.0.113.88", remotePort: 18957 }),
      });
      releaseSlow!({ status: 200, json: async () => validPing });
      await slowBeforeCfg;
      expect(h.frpTunnel.getStatus().probe.url).toBe("");
      expect(h.frpTunnel.getStatus().probe.reachable).toBe(false);

      // 4. Start frpc: proxy env vars stripped (NO_PROXY preserved) + unexpected exit triggers backoff restart
      const started = await h.frpTunnel.startFrpc();
      expect(started.body.ok).toBe(true);
      expect(spawnedProcs).toHaveLength(1);
      const env0 = spawnedEnvs[0];
      for (const k of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) {
        expect(env0[k]).toBeUndefined();
      }
      expect(env0.NO_PROXY).toBe("localhost,127.0.0.1");

      // Simulate unexpected runtime crash after successful startup -> should auto-restart with backoff
      spawnedProcs[0].emit("exit", 137);
      await new Promise((r) => setTimeout(r, 120));
      expect(spawnedProcs.length).toBeGreaterThanOrEqual(2);
      expect(h.frpTunnel.getStatus().frpc.running).toBe(true);

      // Manual stop prevents any further restart
      const countBeforeStop = spawnedProcs.length;
      h.frpTunnel.stopFrpc();
      await new Promise((r) => setTimeout(r, 120));
      expect(spawnedProcs.length).toBe(countBeforeStop);
      expect(h.frpTunnel.getStatus().frpc.running).toBe(false);
    } finally {
      for (const [k, v] of Object.entries(savedProxyVars)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  }, 15_000);
});
