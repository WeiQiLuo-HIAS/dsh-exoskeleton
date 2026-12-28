import { EventEmitter } from "node:events";
import dgram from "node:dgram";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startUnifiedRelayServer } from "../scripts/unified-relay-server.mjs";
import {
  computeKeyId,
  decodePairUri,
  decryptE2eeEnvelope,
  encodePairUri,
  encryptE2eeEnvelope,
} from "./remote-tunnel.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const tempDirs: string[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];
const liveSockets: dgram.Socket[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (liveSockets.length > 0) {
    const s = liveSockets.pop();
    if (!s) continue;
    await new Promise<void>((done) => {
      try { s.close(() => done()); } catch { done(); }
    });
  }
  while (liveDaemons.length > 0) {
    const d = liveDaemons.pop();
    if (d) await d.close().catch(() => {});
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
});

describe("exo-e2ee-v1 cross-platform vector, remote tunnel, 426 guard, pair-uri, and UDP hotspot discovery", () => {
  it("matches deterministic exo-e2ee-v1 request & response test vectors byte-for-byte for Java interoperability", () => {
    const keyBuf = Buffer.from("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f", "hex");
    expect(keyBuf.toString("base64")).toBe("AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=");
    const keyId = computeKeyId(keyBuf);
    expect(keyId).toBe("630dcd29");

    const reqIv = Buffer.from("a0a1a2a3a4a5a6a7a8a9aaab", "hex");
    const reqPlain = { method: "GET", path: "/api/exoskeleton/mobile/status" };
    const reqEnv = encryptE2eeEnvelope({
      keyBuf,
      keyId,
      plaintextObj: reqPlain,
      ts: 1766054400000,
      nonce: "vec-nonce-0001",
      isResponse: false,
      ivBuf: reqIv,
    });
    expect(reqEnv).toEqual({
      v: 1,
      iv: "oKGio6Slpqeoqaqr",
      ct: "nToRSDGjbdtAX6WUQi7i8lLcOGT6lXhOs29W71DODW6hHSKTylY8U3Dxa6pgFubWNG8nPBejOAOZS1Sv4TVqxWcsHZq3K8rl",
      ts: 1766054400000,
      nonce: "vec-nonce-0001",
    });
    expect(decryptE2eeEnvelope({ keyBuf, keyId, envelope: reqEnv, isResponse: false })).toEqual(reqPlain);
    expect(() => decryptE2eeEnvelope({ keyBuf, keyId, envelope: { ...reqEnv, nonce: "tampered" }, isResponse: false })).toThrow();

    const respIv = Buffer.from("b0b1b2b3b4b5b6b7b8b9babb", "hex");
    const respPlain = { status: 200, data: { ok: true, host: "demo-pc" } };
    const respEnv = encryptE2eeEnvelope({
      keyBuf,
      keyId,
      plaintextObj: respPlain,
      ts: 1766054400123,
      nonce: "vec-nonce-0001",
      isResponse: true,
      ivBuf: respIv,
    });
    expect(respEnv).toEqual({
      v: 1,
      iv: "sLGys7S1tre4ubq7",
      ct: "4ncp3425zixlwqWS/XGqpuVIKPAvVa1aNey4hS73lzonI0xJF/ycmsE+zSURyeGXUBC1O4V8Hvfp5ABYvQ2i2Tvu",
      ts: 1766054400123,
      nonce: "vec-nonce-0001",
    });
    expect(decryptE2eeEnvelope({ keyBuf, keyId, envelope: respEnv, isResponse: true })).toEqual(respPlain);
  });

  it("enforces HTTP 426 for remote plaintext requests, dispatches encrypted E2EE requests, blocks replay/drift/traversal, and builds pair-uri & bootstrap-bundle", async () => {
    const root = makeTempDir("exo-e2ee-daemon-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws");
    mkdirSync(wsDir, { recursive: true });

    let sleepStarted = 0;
    let sleepStopped = 0;
    let companionPort = 0;
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
      getCompanionPort: () => companionPort,
      sleepGuardDriver: {
        start() { sleepStarted += 1; },
        stop() { sleepStopped += 1; },
      },
      findCloudflaredFn: () => "",
      networkInterfacesFn: () => ({
        "Wi-Fi": [
          { address: "192.168.70.42", netmask: "255.255.255.0", family: "IPv4", internal: false },
          { address: "240e:3b0:1234::88", netmask: "ffff:ffff:ffff:ffff::", family: "IPv6", internal: false },
        ],
        Tailscale: [
          { address: "100.88.12.34", netmask: "255.192.0.0", family: "IPv4", internal: false },
        ],
      }),
    });
    liveDaemons.push(daemon);

    const remoteCfg = JSON.parse(readFileSync(join(daemon.workbenchHome, "remote-commander.json"), "utf8")) as { token: string };
    const token = remoteCfg.token;
    expect(token.length).toBeGreaterThanOrEqual(16);

    // 1. Remote status: when companionPort=0, loopback-only daemonPort MUST NOT leak into lanUrls; usbUrl stays 127.0.0.1:<daemonPort>
    const stUnboundRes = await fetch(`${daemon.origin}/api/exoskeleton/remote/status`);
    expect(stUnboundRes.status).toBe(200);
    const stUnbound = (await stUnboundRes.json()) as {
      ok: boolean;
      lanUrls: string[];
      usbUrl: string;
      tailscaleUrls: string[];
      ipv6Urls: string[];
      remoteUrls: string[];
      cloudflare: { installed: boolean; running: boolean };
      e2ee: { enabled: boolean; keyId: string };
    };
    expect(stUnbound.ok).toBe(true);
    expect(stUnbound.usbUrl).toBe(`http://127.0.0.1:${daemon.port}`);
    expect(stUnbound.lanUrls).toEqual([]);
    expect(stUnbound.tailscaleUrls).toEqual([]);
    expect(stUnbound.ipv6Urls).toEqual([]);
    expect(daemon.remoteTunnel.getPairMeta().lanUrls).toEqual([]);

    // When companionPort is listening (e.g. 8955), LAN/Tailscale/IPv6 URLs advertise companionPort (never daemonPort), while usbUrl stays daemonPort
    companionPort = 8955;
    const stRes = await fetch(`${daemon.origin}/api/exoskeleton/remote/status`);
    expect(stRes.status).toBe(200);
    const st = (await stRes.json()) as typeof stUnbound;
    expect(st.ok).toBe(true);
    expect(st.usbUrl).toBe(`http://127.0.0.1:${daemon.port}`);
    expect(st.usbUrl).not.toContain(":8955");
    expect(st.lanUrls).toContain("http://192.168.70.42:8955");
    expect(st.lanUrls.some((u) => u.endsWith(`:${daemon.port}`))).toBe(false);
    expect(st.tailscaleUrls).toContain("http://100.88.12.34:8955");
    expect(st.ipv6Urls).toContain("http://[240e:3b0:1234::88]:8955");
    expect(st.cloudflare.installed).toBe(false);
    expect(st.e2ee.enabled).toBe(true);
    expect(st.e2ee.keyId).toMatch(/^[0-9a-f]{8}$/);

    // Stopping companionPort immediately zeroes lanUrls again without leaking daemonPort
    companionPort = 0;
    const stStopped = daemon.remoteTunnel.getRemoteStatus();
    expect(stStopped.lanUrls).toEqual([]);
    expect(daemon.remoteTunnel.getPairMeta().lanUrls).toEqual([]);
    expect(stStopped.usbUrl).toBe(`http://127.0.0.1:${daemon.port}`);

    // 2. pair-uri & bootstrap-bundle match shared contract
    const pairRes = await fetch(`${daemon.origin}/api/workbench-v2/mobile/pair-uri`);
    expect(pairRes.status).toBe(200);
    const pairBody = (await pairRes.json()) as {
      ok: boolean;
      pairUri: string;
      e2eeKey: string;
      keyId: string;
      hostId: string;
      token: string;
      pairCode: string;
    };
    expect(pairBody.ok).toBe(true);
    expect(pairBody.pairUri.startsWith("exo://pair?v=1&d=")).toBe(true);
    const decoded = decodePairUri(pairBody.pairUri) as Record<string, unknown>;
    expect(decoded.v).toBe(1);
    expect(decoded.hostId).toBe(pairBody.hostId);
    expect(decoded.usbUrl).toBe(`http://127.0.0.1:${daemon.port}`);
    expect(decoded.token).toBe(token);
    expect(decoded.e2eeKey).toBe(pairBody.e2eeKey);
    expect(decoded.keyId).toBe(pairBody.keyId);
    expect(String(decoded.pairCode)).toMatch(/^\d{6}$/);
    expect(encodePairUri(decoded)).toBe(pairBody.pairUri);

    const bundleRes = await fetch(`${daemon.origin}/api/workbench-v2/mobile/bootstrap-bundle`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(bundleRes.status).toBe(200);
    const bundleBody = (await bundleRes.json()) as {
      ok: boolean;
      pairUri: string;
      hostId: string;
      e2eeKey: string;
      keyId: string;
      usbUrl: string;
      remoteUrls: string[];
      bootstrapBundle: Record<string, unknown>;
    };
    expect(bundleBody.pairUri).toBe(pairBody.pairUri);
    expect(bundleBody.e2eeKey).toBe(pairBody.e2eeKey);
    expect(bundleBody.keyId).toBe(pairBody.keyId);
    expect(bundleBody.usbUrl).toBe(`http://127.0.0.1:${daemon.port}`);
    expect(bundleBody.bootstrapBundle.apiToken).toBe(token);
    expect(bundleBody.bootstrapBundle.e2eeKey).toBe(pairBody.e2eeKey);

    // 3. Security Iron Law: remote proxy headers hitting plaintext APIs MUST return HTTP 426
    for (const hdr of [
      { "cf-connecting-ip": "198.51.100.8" },
      { "x-forwarded-for": "198.51.100.9" },
      { forwarded: "for=198.51.100.10" },
    ]) {
      const blocked = await fetch(`${daemon.origin}/api/exoskeleton/mobile/status`, {
        headers: { ...hdr, authorization: `Bearer ${token}` },
      });
      expect(blocked.status).toBe(426);
      const bJson = (await blocked.json()) as { ok: boolean; error: string };
      expect(bJson.ok).toBe(false);
      expect(bJson.error).toContain("exo-e2ee-v1");
    }
    // /health remains accessible through remote tunnel
    const healthRemote = await fetch(`${daemon.origin}/health`, { headers: { "cf-connecting-ip": "198.51.100.8" } });
    expect(healthRemote.status).toBe(200);

    // 4. E2EE encrypted request through Cloudflare proxy header succeeds and decrypts response
    const keyBuf = Buffer.from(pairBody.e2eeKey, "base64");
    const keyId = pairBody.keyId;
    const reqTs = Date.now();
    const nonce = "nonce-live-1";
    const encReq = encryptE2eeEnvelope({
      keyBuf,
      keyId,
      plaintextObj: { method: "GET", path: "/api/exoskeleton/mobile/status" },
      ts: reqTs,
      nonce,
    });
    const e2eeRes = await fetch(`${daemon.origin}/api/exoskeleton/v1/e2ee`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "x-exo-enc": "aes-256-gcm-v1",
        "x-exo-key-id": keyId,
        "cf-connecting-ip": "198.51.100.8",
      },
      body: JSON.stringify(encReq),
    });
    expect(e2eeRes.status).toBe(200);
    const respEnv = (await e2eeRes.json()) as { v: number; iv: string; ct: string; ts: number; nonce: string };
    expect(respEnv.nonce).toBe(nonce);
    const decryptedResp = decryptE2eeEnvelope({ keyBuf, keyId, envelope: respEnv, isResponse: true }) as {
      status: number;
      data: { ok: boolean; hostId: string; remote: { e2eeEnabled: boolean } };
    };
    expect(decryptedResp.status).toBe(200);
    expect(decryptedResp.data.ok).toBe(true);
    expect(decryptedResp.data.hostId).toBe(pairBody.hostId);
    expect(decryptedResp.data.remote.e2eeEnabled).toBe(true);
    expect(sleepStarted).toBeGreaterThanOrEqual(1);

    // 5. Replay protection rejects reused nonce with 409
    const replayRes = await fetch(`${daemon.origin}/api/exoskeleton/v1/e2ee`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "x-exo-enc": "aes-256-gcm-v1",
        "x-exo-key-id": keyId,
      },
      body: JSON.stringify(encReq),
    });
    expect(replayRes.status).toBe(409);

    // 6. Expired timestamp (> 5 minutes drift) rejected with 400
    const staleEnv = encryptE2eeEnvelope({
      keyBuf,
      keyId,
      plaintextObj: { method: "GET", path: "/api/exoskeleton/mobile/status" },
      ts: Date.now() - 10 * 60_000,
      nonce: "nonce-stale-1",
    });
    const staleRes = await fetch(`${daemon.origin}/api/exoskeleton/v1/e2ee`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "x-exo-enc": "aes-256-gcm-v1",
        "x-exo-key-id": keyId,
      },
      body: JSON.stringify(staleEnv),
    });
    expect(staleRes.status).toBe(400);

    // 7. Strict E2EE explicit allowlist blocks local-only admin routes (frp, relay/dispatch, extensions, mcp, undo, tool) with encrypted 403
    for (const [idx, [badMethod, badPath, badBody]] of ([
      ["POST", "/api/workbench-v2/tool", { name: "wb_plan" }],
      ["GET", "/api/exoskeleton/remote/frp/server-script", undefined],
      ["POST", "/api/exoskeleton/mobile/relay/dispatch", { deviceId: "p1", commandType: "ping" }],
      ["GET", "/api/exoskeleton/extensions", undefined],
      ["POST", "/api/exoskeleton/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }],
      ["POST", "/api/exoskeleton/undo/revert", {}],
    ] as const).entries()) {
      const badPathEnv = encryptE2eeEnvelope({
        keyBuf,
        keyId,
        plaintextObj: badBody !== undefined ? { method: badMethod, path: badPath, body: badBody } : { method: badMethod, path: badPath },
        ts: Date.now(),
        nonce: `nonce-badpath-${idx + 1}`,
      });
      const badPathRes = await fetch(`${daemon.origin}/api/exoskeleton/v1/e2ee`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
          "x-exo-enc": "aes-256-gcm-v1",
          "x-exo-key-id": keyId,
        },
        body: JSON.stringify(badPathEnv),
      });
      expect(badPathRes.status).toBe(200);
      const badPathDec = decryptE2eeEnvelope({
        keyBuf,
        keyId,
        envelope: (await badPathRes.json()) as Record<string, unknown>,
        isResponse: true,
      }) as { status: number; data: { ok: boolean } };
      expect(badPathDec.status, `E2EE must block ${badPath}`).toBe(403);
      expect(badPathDec.data.ok).toBe(false);
    }

    // 7b. /api/exoskeleton/v1/e2ee/ping stays reachable over remote headers & x-real-ip plaintext hits return 426
    const pingRemote = await fetch(`${daemon.origin}/api/exoskeleton/v1/e2ee/ping`, {
      headers: { "x-real-ip": "198.51.100.11" },
    });
    expect(pingRemote.status).toBe(200);
    const blockedRealIp = await fetch(`${daemon.origin}/api/exoskeleton/mobile/status`, {
      headers: { "x-real-ip": "198.51.100.11", authorization: `Bearer ${token}` },
    });
    expect(blockedRealIp.status).toBe(426);

    // 7c. FRP public URL links cleanly into remoteUrls and exo://pair
    const frpSave = await fetch(`${daemon.origin}/api/exoskeleton/remote/frp/config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: true, serverAddr: "47.100.99.88", serverPort: 7000, remotePort: 18957, localIngressPort: 19858 }),
    });
    expect(frpSave.status).toBe(200);
    const pairWithFrp = (await (await fetch(`${daemon.origin}/api/workbench-v2/mobile/pair-uri`)).json()) as {
      remoteUrls: string[];
      pairUri: string;
    };
    expect(pairWithFrp.remoteUrls).toContain("http://47.100.99.88:18957");
    const decodedFrpPair = decodePairUri(pairWithFrp.pairUri) as { remoteUrls: string[] };
    expect(decodedFrpPair.remoteUrls).toContain("http://47.100.99.88:18957");
    // Disable frp cleanly before next assertions
    await fetch(`${daemon.origin}/api/exoskeleton/remote/frp/config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });

    // 8. Honest cloudflared uninstalled response + custom https URL persistence
    const cfMissing = await fetch(`${daemon.origin}/api/exoskeleton/remote/tunnel`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "start_cloudflare" }),
    });
    const cfMissingBody = (await cfMissing.json()) as { ok: boolean; installed: boolean; installHint: string };
    expect(cfMissingBody.ok).toBe(false);
    expect(cfMissingBody.installed).toBe(false);
    expect(cfMissingBody.installHint).toBe("winget install Cloudflare.cloudflared");

    const setUrlRes = await fetch(`${daemon.origin}/api/exoskeleton/remote/tunnel`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "set_custom_url", url: "https://exo.example.test" }),
    });
    expect(setUrlRes.status).toBe(200);
    const setUrlBody = (await setUrlRes.json()) as { ok: boolean; customRemoteUrl: string; remote: { remoteUrls: string[] } };
    expect(setUrlBody.ok).toBe(true);
    expect(setUrlBody.customRemoteUrl).toBe("https://exo.example.test");
    expect(setUrlBody.remote.remoteUrls[0]).toBe("https://exo.example.test");

    await daemon.close();
    expect(sleepStopped).toBeGreaterThanOrEqual(1);
  }, 20_000);

  it("manages mock cloudflared lifecycle cleanly and answers UDP exo_discover without leaking token or e2eeKey", async () => {
    const root = makeTempDir("exo-udp-cf-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws");
    mkdirSync(wsDir, { recursive: true });

    let killedMockCf = false;
    let capturedCfEnv: Record<string, string | undefined> | null = null;
    const savedProxy = { HTTP_PROXY: process.env.HTTP_PROXY, HTTPS_PROXY: process.env.HTTPS_PROXY, ALL_PROXY: process.env.ALL_PROXY, NO_PROXY: process.env.NO_PROXY };
    process.env.HTTP_PROXY = "http://127.0.0.1:7890";
    process.env.HTTPS_PROXY = "http://127.0.0.1:7890";
    process.env.ALL_PROXY = "socks5://127.0.0.1:7891";
    process.env.NO_PROXY = "127.0.0.1,localhost";
    try {
      const daemon = await startExoskeletonDaemon({
        host: "127.0.0.1",
        port: 0,
        homeDir: exoHome,
        workspaceDir: wsDir,
        runtimeFilePath: join(exoHome, "runtime.json"),
        legacyEndpointPath: null,
        discoveryPort: 0,
        findCloudflaredFn: () => "mock-cloudflared",
        spawnFn: (_bin: string, _args: string[], opts?: { env?: Record<string, string | undefined> }) => {
          capturedCfEnv = { ...(opts?.env || {}) };
          const proc = new EventEmitter() as EventEmitter & { stderr: EventEmitter; stdout: EventEmitter; kill: () => void };
          proc.stderr = new EventEmitter();
          proc.stdout = new EventEmitter();
          proc.kill = () => {
            killedMockCf = true;
            proc.emit("exit", 0);
          };
          setTimeout(() => {
            proc.stderr.emit("data", "INF | https://mock-exo-tunnel.trycloudflare.com |\n");
          }, 30);
          return proc;
        },
        networkInterfacesFn: () => ({
          "Hotspot-Wi-Fi": [
            { address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", internal: false },
            { address: "192.168.70.18", netmask: "255.255.255.0", family: "IPv4", internal: false },
          ],
        }),
      });
      liveDaemons.push(daemon);

      // 1. Start & stop mock cloudflared tunnel (and verify proxy env vars stripped, NO_PROXY preserved)
      const startCf = await fetch(`${daemon.origin}/api/exoskeleton/remote/tunnel`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "start_cloudflare" }),
      });
      const startBody = (await startCf.json()) as { ok: boolean; running: boolean; publicUrl: string };
      expect(startBody.ok).toBe(true);
      expect(startBody.running).toBe(true);
      expect(startBody.publicUrl).toBe("https://mock-exo-tunnel.trycloudflare.com");
      expect(capturedCfEnv).toBeTruthy();
      expect(capturedCfEnv!.HTTP_PROXY).toBeUndefined();
      expect(capturedCfEnv!.HTTPS_PROXY).toBeUndefined();
      expect(capturedCfEnv!.ALL_PROXY).toBeUndefined();
      expect(capturedCfEnv!.NO_PROXY).toBe("127.0.0.1,localhost");

      const stopCf = await fetch(`${daemon.origin}/api/exoskeleton/remote/tunnel`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "stop_cloudflare" }),
      });
      expect(((await stopCf.json()) as { running: boolean }).running).toBe(false);
      expect(killedMockCf).toBe(true);

      // 2. Wait briefly for ephemeral UDP discovery socket to bind, then send exo_discover
      let discPort = 0;
      for (let i = 0; i < 20; i += 1) {
        discPort = daemon.remoteTunnel.getDiscoveryPort();
        if (discPort > 0) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(discPort).toBeGreaterThan(0);

      const client = dgram.createSocket("udp4");
      liveSockets.push(client);
      const ack = await new Promise<Record<string, unknown>>((resolveAck, rejectAck) => {
        const timer = setTimeout(() => rejectAck(new Error("UDP exo_discover timed out")), 3000);
        client.once("message", (msg) => {
          clearTimeout(timer);
          resolveAck(JSON.parse(msg.toString("utf8")) as Record<string, unknown>);
        });
        const probe = Buffer.from(JSON.stringify({ type: "exo_discover", v: 1, nonce: "hotspot-probe-77" }), "utf8");
        client.send(probe, discPort, "127.0.0.1");
      });

      expect(ack.type).toBe("exo_discover_ack");
      expect(ack.v).toBe(1);
      expect(ack.nonce).toBe("hotspot-probe-77");
      expect(ack.e2eeEnabled).toBe(true);
      expect(ack.pairRequired).toBe(true);
      expect(String(ack.keyId)).toMatch(/^[0-9a-f]{8}$/);
      // With companionPort disabled, UDP ack must NOT broadcast fake loopback daemonPort LAN URLs
      expect(ack.port).toBe(0);
      expect(ack.lanUrls).toEqual([]);
      expect(ack.usbUrl).toBe(`http://127.0.0.1:${daemon.port}`);
    // Strict privacy check: discovery ack MUST NEVER contain token or e2eeKey
    expect(ack.token).toBeUndefined();
    expect(ack.e2eeKey).toBeUndefined();
    expect(JSON.stringify(ack)).not.toContain("e2eeKey");
    } finally {
      for (const [k, v] of Object.entries(savedProxy)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  }, 20_000);

  it("auto-starts unified-relay on demand ONLY when explicitly enabled in config and publishes its remoteUrl", async () => {
    const relay = await startUnifiedRelayServer({ host: "127.0.0.1", port: 0 });
    liveDaemons.push({ close: () => relay.close() });

    const root = makeTempDir("exo-unified-autostart-");
    const exoHomeA = join(root, "home-disabled");
    const wsDirA = join(root, "ws-a");
    mkdirSync(wsDirA, { recursive: true });

    // 1. Default (unconfigured): unified-relay MUST NOT auto-start
    const daemonDisabled = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHomeA,
      workspaceDir: wsDirA,
      runtimeFilePath: join(exoHomeA, "runtime.json"),
      legacyEndpointPath: null,
      discoveryPort: null,
      sleepGuardDriver: { start() {}, stop() {} },
    });
    liveDaemons.push(daemonDisabled);
    const stDisabled = await daemonDisabled.relayTransports.status("unified-relay");
    expect(stDisabled.running).toBe(false);
    expect(daemonDisabled.remoteTunnel.getRemoteStatus().remoteUrls).toEqual([]);

    // 2. Explicitly enabled config: daemon auto-starts unified-relay and publishes publicBaseUrl into remoteUrls
    const exoHomeB = join(root, "home-enabled");
    const wsDirB = join(root, "ws-b");
    mkdirSync(wsDirB, { recursive: true });
    const hostId = "pc-autostart-relay-01";
    const daemonEnabled = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHomeB,
      workspaceDir: wsDirB,
      runtimeFilePath: join(exoHomeB, "runtime.json"),
      legacyEndpointPath: null,
      discoveryPort: null,
      sleepGuardDriver: { start() {}, stop() {} },
      unifiedRelayConfig: {
        enabled: true,
        relayUrl: relay.url,
        hostId,
        hostToken: "autostart-host-token-1234567890",
        reconnectDelaysMs: [50, 100],
      },
    });
    liveDaemons.push(daemonEnabled);

    for (let i = 0; i < 40; i += 1) {
      if (relay.isHostOnline(hostId) && daemonEnabled.remoteTunnel.getRemoteStatus().remoteUrls.length > 0) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(relay.isHostOnline(hostId)).toBe(true);
    const expectedPublic = `${relay.url}/tunnel/call/${hostId}`;
    expect(daemonEnabled.remoteTunnel.getRemoteStatus().remoteUrls).toContain(expectedPublic);
    const pingViaRelay = await fetch(`${expectedPublic}/api/exoskeleton/v1/e2ee/ping`);
    expect(pingViaRelay.status).toBe(200);
    const pingBody = (await pingViaRelay.json()) as { ok: boolean; service: string; protocol: string };
    expect(pingBody.ok).toBe(true);
    expect(pingBody.service).toBe("exoskeleton-e2ee");
    expect(pingBody.protocol).toBe("exo-e2ee-v1");
  }, 20_000);
});
