import { EventEmitter } from "node:events";
import dgram from "node:dgram";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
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
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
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

    // 1. Remote status discovers LAN, Tailscale, IPv6, and honest cloudflared uninstalled state
    const stRes = await fetch(`${daemon.origin}/api/exoskeleton/remote/status`);
    expect(stRes.status).toBe(200);
    const st = (await stRes.json()) as {
      ok: boolean;
      lanUrls: string[];
      usbUrl: string;
      tailscaleUrls: string[];
      ipv6Urls: string[];
      remoteUrls: string[];
      cloudflare: { installed: boolean; running: boolean };
      e2ee: { enabled: boolean; keyId: string };
    };
    expect(st.ok).toBe(true);
    expect(st.usbUrl).toBe(`http://127.0.0.1:${daemon.port}`);
    expect(st.usbUrl).not.toContain(":8955");
    expect(st.lanUrls.some((u) => u.includes(`192.168.70.42:${daemon.port}`))).toBe(true);
    expect(st.tailscaleUrls.some((u) => u.includes(`100.88.12.34:${daemon.port}`))).toBe(true);
    expect(st.ipv6Urls.some((u) => u.includes(`[240e:3b0:1234::88]:${daemon.port}`))).toBe(true);
    expect(st.cloudflare.installed).toBe(false);
    expect(st.e2ee.enabled).toBe(true);
    expect(st.e2ee.keyId).toMatch(/^[0-9a-f]{8}$/);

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

    // 7. Disallowed inner path / traversal returns encrypted 403
    const badPathEnv = encryptE2eeEnvelope({
      keyBuf,
      keyId,
      plaintextObj: { method: "POST", path: "/api/workbench-v2/tool", body: { name: "wb_plan" } },
      ts: Date.now(),
      nonce: "nonce-badpath-1",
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
    expect(badPathDec.status).toBe(403);
    expect(badPathDec.data.ok).toBe(false);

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
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
      discoveryPort: 0,
      findCloudflaredFn: () => "mock-cloudflared",
      spawnFn: () => {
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

    // 1. Start & stop mock cloudflared tunnel
    const startCf = await fetch(`${daemon.origin}/api/exoskeleton/remote/tunnel`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "start_cloudflare" }),
    });
    const startBody = (await startCf.json()) as { ok: boolean; running: boolean; publicUrl: string };
    expect(startBody.ok).toBe(true);
    expect(startBody.running).toBe(true);
    expect(startBody.publicUrl).toBe("https://mock-exo-tunnel.trycloudflare.com");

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
    expect(typeof ack.port).toBe("number");
    expect(Array.isArray(ack.lanUrls)).toBe(true);
    // Strict privacy check: discovery ack MUST NEVER contain token or e2eeKey
    expect(ack.token).toBeUndefined();
    expect(ack.e2eeKey).toBeUndefined();
    expect(JSON.stringify(ack)).not.toContain("e2eeKey");
  }, 20_000);
});
