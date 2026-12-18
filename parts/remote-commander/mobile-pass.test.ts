import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createKernel } from "../../core/kernel.ts";
import {
  ensurePrecomputedPairCode,
  PAIR_CODE_RENEW_THRESHOLD_MS,
  PAIR_CODE_TTL_MS,
  remoteCommanderPart,
} from "./index.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function invokeRoute(
  kernel: Awaited<ReturnType<typeof createKernel>>,
  suffix: string,
  opts: {
    method?: string;
    query?: string;
    headers?: Record<string, string>;
    remoteAddress?: string;
    body?: unknown;
  } = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  const route = (kernel.getChassis().getRoutes?.() ?? []).find((r) => r.suffix === suffix);
  if (!route) throw new Error(`Route not found: ${suffix}`);
  let bodyText = "";
  const res = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    setHeader(k: string, v: string) {
      this.headers[k.toLowerCase()] = v;
    },
    end(chunk?: string) {
      bodyText = chunk || "";
    },
  };
  const q = opts.query ? (opts.query.startsWith("?") ? opts.query : `?${opts.query}`) : "";
  await route.handler({
    req: {
      method: opts.method || "GET",
      headers: opts.headers || {},
      socket: { remoteAddress: opts.remoteAddress ?? "127.0.0.1" },
      ...(opts.body !== undefined ? { body: opts.body } : {}),
    },
    res,
    url: new URL(`http://127.0.0.1:49152/api/workbench-v2${suffix}${q}`),
  });
  return {
    status: res.statusCode,
    json: bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : {},
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe("mobile precomputed pass, remote-web-url validation, and bootstrap-bundle", () => {
  it("precomputes a 6-digit code on startup and smoothly renews in-place when nearing expiry", () => {
    const t0 = 1_750_000_000_000;
    const first = ensurePrecomputedPairCode({ now: t0, forceNew: true });
    expect(first.code).toMatch(/^\d{6}$/);
    expect(first.expiresInSec).toBe(Math.round(PAIR_CODE_TTL_MS / 1000));

    // Mid-window query keeps exact same code and expiry
    const mid = ensurePrecomputedPairCode({ now: t0 + 60_000 });
    expect(mid.code).toBe(first.code);
    expect(mid.expiresAt).toBe(first.expiresAt);
    expect(mid.renewed).toBe(false);

    // Near-expiry query (remaining <= threshold) smoothly extends same code without changing digits
    const nearExpiry = t0 + PAIR_CODE_TTL_MS - Math.floor(PAIR_CODE_RENEW_THRESHOLD_MS / 2);
    const extended = ensurePrecomputedPairCode({ now: nearExpiry });
    expect(extended.code).toBe(first.code);
    expect(Date.parse(extended.expiresAt)).toBeGreaterThan(Date.parse(first.expiresAt));
    expect(extended.renewed).toBe(true);

    // After full expiry, rotates to a fresh 6-digit code
    const afterExpiry = Date.parse(extended.expiresAt) + 5_000;
    const rotated = ensurePrecomputedPairCode({ now: afterExpiry });
    expect(rotated.code).toMatch(/^\d{6}$/);
    expect(rotated.renewed).toBe(true);
  });

  it("exposes /mobile/status, /mobile/precomputed-pass, validates /mobile/remote-web-url, and guards /mobile/bootstrap-bundle", async () => {
    const ws = makeTempDir("wb-mobile-pass-ws-");
    const homeDir = makeTempDir("wb-mobile-pass-home-");
    const kernel = await createKernel({
      workspaceDir: ws,
      homeDir,
      parts: [remoteCommanderPart],
      config: { apiBase: "http://127.0.0.1:49152/api/workbench-v2" },
    });

    try {
      // 1. Precomputed pass is ready immediately without clicking generate
      const passRes = await invokeRoute(kernel, "/mobile/precomputed-pass");
      expect(passRes.status).toBe(200);
      expect(passRes.json.ok).toBe(true);
      expect(String(passRes.json.precomputedPairCode)).toMatch(/^\d{6}$/);
      expect(Date.parse(String(passRes.json.precomputedExpiresAt))).toBeGreaterThan(Date.now());
      expect(typeof passRes.json.hostName).toBe("string");
      expect(String(passRes.json.hostName).length).toBeGreaterThan(0);
      expect(String(passRes.json.lanUrl)).toMatch(/^http:\/\/[^/]+:\d+$/);
      expect(passRes.json.remoteWebUrl).toBe("");

      // 2. /mobile/status returns matching precomputed pass fields
      const statusRes = await invokeRoute(kernel, "/mobile/status");
      expect(statusRes.status).toBe(200);
      expect(statusRes.json.ok).toBe(true);
      expect(statusRes.json.precomputedPairCode).toBe(passRes.json.precomputedPairCode);
      expect(statusRes.json.hostName).toBe(passRes.json.hostName);
      expect(statusRes.json.lanUrl).toBe(passRes.json.lanUrl);
      expect(statusRes.json.remoteWebUrl).toBe("");

      // 3. Explicit refresh rotates to a new code
      const refreshRes = await invokeRoute(kernel, "/mobile/precomputed-pass", { query: "refresh=1" });
      expect(refreshRes.status).toBe(200);
      expect(String(refreshRes.json.precomputedPairCode)).toMatch(/^\d{6}$/);
      expect(refreshRes.json.precomputedPairCode).not.toBe(passRes.json.precomputedPairCode);

      // 4. POST /mobile/remote-web-url rejects non-https, invalid URLs, and non-loopback peers
      for (const badUrl of ["http://example.com/chat", "javascript:alert(1)", "not-a-url", "ftp://example.com"]) {
        const badRes = await invokeRoute(kernel, "/mobile/remote-web-url", {
          method: "POST",
          body: { remoteWebUrl: badUrl },
        });
        expect(badRes.status).toBe(400);
        expect(badRes.json.ok).toBe(false);
      }

      const tokenRes = await invokeRoute(kernel, "/remote/token", { method: "POST", body: { action: "reveal" } });
      const apiToken = String(tokenRes.json.token);
      expect(apiToken.length).toBeGreaterThanOrEqual(16);

      const nonLoopbackWrite = await invokeRoute(kernel, "/mobile/remote-web-url", {
        method: "POST",
        remoteAddress: "192.168.10.25",
        headers: { authorization: `Bearer ${apiToken}` },
        body: { remoteWebUrl: "https://remote.example.test/session" },
      });
      expect(nonLoopbackWrite.status).toBe(403);

      const proxyWrite = await invokeRoute(kernel, "/mobile/remote-web-url", {
        method: "POST",
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "203.0.113.9" },
        body: { remoteWebUrl: "https://remote.example.test/session" },
      });
      expect(proxyWrite.status).toBe(401);

      const proxyBearerWrite = await invokeRoute(kernel, "/mobile/remote-web-url", {
        method: "POST",
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "203.0.113.9", authorization: `Bearer ${apiToken}` },
        body: { remoteWebUrl: "https://remote.example.test/session" },
      });
      expect(proxyBearerWrite.status).toBe(403);

      // Valid https:// remoteWebUrl is saved and returned across pass + status + bootstrap-bundle
      const saveRes = await invokeRoute(kernel, "/mobile/remote-web-url", {
        method: "POST",
        body: { remoteWebUrl: "https://remote.example.test/app" },
      });
      expect(saveRes.status).toBe(200);
      expect(saveRes.json.remoteWebUrl).toBe("https://remote.example.test/app");

      // 5. GET /mobile/bootstrap-bundle requires loopback or valid Bearer token
      const unauthBundle = await invokeRoute(kernel, "/mobile/bootstrap-bundle", {
        remoteAddress: "192.168.10.99",
      });
      expect(unauthBundle.status).toBe(401);
      expect(unauthBundle.json.bootstrapBundle).toBeUndefined();

      const badTokBundle = await invokeRoute(kernel, "/mobile/bootstrap-bundle", {
        remoteAddress: "192.168.10.99",
        headers: { authorization: "Bearer wrong-token" },
      });
      expect(badTokBundle.status).toBe(401);

      const loopbackBundle = await invokeRoute(kernel, "/mobile/bootstrap-bundle");
      expect(loopbackBundle.status).toBe(200);
      expect(loopbackBundle.json.ok).toBe(true);
      expect(loopbackBundle.json.bootstrapBundle).toEqual({
        hostName: saveRes.json.hostName,
        lanUrl: saveRes.json.lanUrl,
        apiToken,
        remoteWebUrl: "https://remote.example.test/app",
        precomputedPairCode: saveRes.json.precomputedPairCode,
      });

      const bearerBundle = await invokeRoute(kernel, "/mobile/bootstrap-bundle", {
        remoteAddress: "192.168.10.99",
        headers: { authorization: `Bearer ${apiToken}` },
      });
      expect(bearerBundle.status).toBe(200);
      expect(bearerBundle.json.bootstrapBundle).toEqual(loopbackBundle.json.bootstrapBundle);

      // Clearing remoteWebUrl with empty string works cleanly
      const clearRes = await invokeRoute(kernel, "/mobile/remote-web-url", {
        method: "POST",
        body: { remoteWebUrl: "" },
      });
      expect(clearRes.status).toBe(200);
      expect(clearRes.json.remoteWebUrl).toBe("");
    } finally {
      await kernel.dispose();
    }
  });

  it("persists and shares the exact same 6-digit pairing code across processes via pair-code-session.json", () => {
    const sharedHome = makeTempDir("wb-pair-code-shared-");
    const stateFilePath = join(sharedHome, "pair-code-session.json");
    const t0 = 1_760_000_000_000;

    // Process A generates a fresh code and persists it to disk
    const procA = ensurePrecomputedPairCode({ now: t0, forceNew: true, stateFilePath });
    expect(procA.code).toMatch(/^\d{6}$/);

    // Simulate Process B with empty globalThis in-memory store reading from the same shared file
    const storeSym = Symbol.for("dsh-workbench-v2.mobile-pair-code-store");
    const hubSym = Symbol.for("dsh-workbench-v2.mobile-companion.hub");
    (globalThis as Record<symbol, unknown>)[storeSym] = { session: null, lastInvalidatedCode: "" };
    (globalThis as Record<symbol, unknown>)[hubSym] = { pairingCodeSession: null };

    const procB = ensurePrecomputedPairCode({ now: t0 + 10_000, stateFilePath });
    expect(procB.code).toBe(procA.code);
    expect(procB.expiresAt).toBe(procA.expiresAt);
    expect(procB.renewed).toBe(false);

    // Process B rotates the code; Process A (with stale in-memory code) picks up Process B's new disk truth
    const rotatedB = ensurePrecomputedPairCode({ now: t0 + 15_000, forceNew: true, stateFilePath });
    expect(rotatedB.code).toMatch(/^\d{6}$/);
    expect(rotatedB.code).not.toBe(procA.code);

    (globalThis as Record<symbol, unknown>)[storeSym] = {
      session: { code: procA.code, createdAt: new Date(t0).toISOString(), expiresAt: t0 + PAIR_CODE_TTL_MS, failedAttempts: 0, maxAttempts: 5 },
      lastInvalidatedCode: "",
    };
    const procAAfterRotate = ensurePrecomputedPairCode({ now: t0 + 20_000, stateFilePath });
    expect(procAAfterRotate.code).toBe(rotatedB.code);
  });
});
