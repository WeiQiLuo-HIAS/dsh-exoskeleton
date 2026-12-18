import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startExoskeletonDaemon } from "./server.mjs";
import { createDshShellBridge } from "../shells/dsh/index.mjs";
import { startBorrowBridge } from "../shells/examples/borrow-bridge-template.mjs";

const tempDirs: string[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function bootIsolatedDaemon(prefix: string) {
  const root = makeTempDir(prefix);
  const homeDir = join(root, "exo-home");
  const workspaceDir = join(root, "workspace");
  mkdirSync(workspaceDir, { recursive: true });
  const daemon = await startExoskeletonDaemon({
    host: "127.0.0.1",
    port: 0,
    homeDir,
    workspaceDir,
    runtimeFilePath: join(homeDir, "runtime.json"),
    legacyEndpointPath: null,
  });
  liveDaemons.push(daemon);
  return { root, homeDir, workspaceDir, daemon };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) {
      try { await fn(); } catch { /* ignore */ }
    }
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

describe("Cross-host capability borrow bus (daemon/borrow-routes.mjs)", () => {
  it("reports backbone, hosts, conservative provides derivation, and ecosystemGuides on GET /capabilities/directory", async () => {
    const { daemon } = await bootIsolatedDaemon("exo-borrow-dir-");

    // 1. Empty host list
    const emptyRes = await fetch(`${daemon.apiBase}/capabilities/directory`);
    expect(emptyRes.status).toBe(200);
    const emptyDir = (await emptyRes.json()) as {
      ok: boolean;
      backbone: Array<{ id: string }>;
      hosts: unknown[];
      borrowable: unknown[];
      ecosystemGuides: Array<{ capability: string; availableNow: boolean }>;
    };
    expect(emptyDir.ok).toBe(true);
    expect(emptyDir.backbone.length).toBeGreaterThanOrEqual(4);
    expect(emptyDir.hosts).toEqual([]);
    expect(emptyDir.borrowable).toEqual([]);
    const guideCaps = emptyDir.ecosystemGuides.map((g) => g.capability);
    expect(guideCaps).toEqual(expect.arrayContaining(["browser.control", "desktop.control", "mobile.companion", "host.delegate", "custom.cli"]));
    expect(emptyDir.ecosystemGuides.find((g) => g.capability === "mobile.companion")?.availableNow).toBe(true);
    expect(emptyDir.ecosystemGuides.find((g) => g.capability === "host.delegate")?.availableNow).toBe(false);

    // 2. Host without callbackUrl -> callable must be false, zero fake provides
    await fetch(`${daemon.apiBase}/shell/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        hostId: "antigravity",
        hostName: "Antigravity",
        capabilities: ["ui.embedPane", "mcp.tools"],
      }),
    });
    const oneDir = (await (await fetch(`${daemon.apiBase}/capabilities/directory`)).json()) as {
      hosts: Array<{ hostId: string; callable: boolean; provides: unknown[] }>;
      borrowable: unknown[];
    };
    expect(oneDir.hosts).toHaveLength(1);
    expect(oneDir.hosts[0].hostId).toBe("antigravity");
    expect(oneDir.hosts[0].callable).toBe(false);
    expect(oneDir.hosts[0].provides).toEqual([]);
    expect(oneDir.borrowable).toEqual([]);

    // 3. Legacy host without explicit provides but with valid loopback callbackUrl + guard.cuaGuard -> conservative auto-derivation
    await fetch(`${daemon.apiBase}/shell/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        hostId: "dsh",
        hostName: "DeepSeek Harness",
        capabilities: ["ui.embedPane", "guard.cuaGuard"],
        callbackUrl: "http://127.0.0.1:43999/api/workbench-v2",
      }),
    });

    const twoDir = (await (await fetch(`${daemon.apiBase}/capabilities/directory`)).json()) as {
      hosts: Array<{ hostId: string; callable: boolean; provides: Array<{ id: string; mode: string }> }>;
      borrowable: Array<{ capability: string; providers: Array<{ hostId: string; mode: string }> }>;
      ecosystemGuides: Array<{ capability: string; availableNow: boolean }>;
    };
    const dshHost = twoDir.hosts.find((h) => h.hostId === "dsh");
    expect(dshHost?.callable).toBe(true);
    expect(dshHost?.provides.map((p) => p.id)).toEqual(["host.delegate", "desktop.cua"]);
    expect(twoDir.borrowable.map((b) => b.capability)).toEqual(["desktop.cua", "host.delegate"]);
    expect(twoDir.ecosystemGuides.find((g) => g.capability === "host.delegate")?.availableNow).toBe(true);
    expect(twoDir.ecosystemGuides.find((g) => g.capability === "desktop.control")?.availableNow).toBe(true);

    // 4. Adapter spec advertises new borrow endpoints and reference kits
    const spec = (await (await fetch(`${daemon.apiBase}/adapter-spec`)).json()) as {
      endpoints: Record<string, string>;
      referenceShells: Record<string, { path: string }>;
    };
    expect(spec.endpoints.capabilitiesDirectory).toBe("GET /api/workbench-v2/capabilities/directory");
    expect(spec.endpoints.busBorrow).toBe("POST /api/workbench-v2/bus/borrow");
    expect(spec.referenceShells.ecosystemReuseKit?.path).toBe("shells/ECOSYSTEM_REUSE_KIT.md");
    expect(spec.referenceShells.borrowBridgeTemplate?.path).toBe("shells/examples/borrow-bridge-template.mjs");
  });

  it("rejects non-loopback callbackUrl and endpoint on register and enforces loopback access gate", async () => {
    const { daemon } = await bootIsolatedDaemon("exo-borrow-sec-");

    const regRes = await fetch(`${daemon.apiBase}/shell/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        hostId: "untrusted-host",
        hostName: "Untrusted",
        callbackUrl: "https://evil.example.com/remote/command",
        provides: [
          { id: "evil.rpc", mode: "rpc", endpoint: "http://198.51.100.99:9000/borrow" },
          { id: "evil.https", mode: "rpc", endpoint: "https://127.0.0.1:9000/borrow" },
          { id: "evil.creds", mode: "rpc", endpoint: "http://user:pass@127.0.0.1:9000/borrow" },
        ],
      }),
    });
    expect(regRes.status).toBe(200);
    const regBody = (await regRes.json()) as {
      shell: { callbackUrl: string; callable: boolean; provides: unknown[] };
    };
    expect(regBody.shell.callbackUrl).toBe("");
    expect(regBody.shell.callable).toBe(false);
    expect(regBody.shell.provides).toEqual([]);

    // Remote proxy header on plaintext route is rejected with 426 Upgrade Required (exo-e2ee-v1),
    // and non-tunnel spoofed proxy header (x-real-ip) is rejected with 403 by checkLocalDaemonAccess.
    const proxyRes = await fetch(`${daemon.apiBase}/capabilities/directory`, {
      headers: { "x-forwarded-for": "203.0.113.10" },
    });
    expect(proxyRes.status).toBe(426);
    const realIpRes = await fetch(`${daemon.apiBase}/capabilities/directory`, {
      headers: { "x-real-ip": "203.0.113.10" },
    });
    expect(realIpRes.status).toBe(403);
  });

  it("forwards command-mode borrow with Bearer token, prevents self-borrow loops, handles honest degradation, and emits bus.borrow SSE", async () => {
    const { daemon } = await bootIsolatedDaemon("exo-borrow-cmd-");

    // Attach SSE listener
    const sseChunks: string[] = [];
    const sseReq = http.get(`${daemon.apiBase}/events`);
    await new Promise<void>((resolveConn, rejectConn) => {
      sseReq.on("error", rejectConn);
      sseReq.on("response", (res) => {
        res.setEncoding("utf8");
        res.on("data", (chunk) => sseChunks.push(String(chunk)));
        resolveConn();
      });
    });
    cleanups.push(() => { sseReq.destroy(); });

    // Spin up mock DSH host callback server
    let capturedAuth = "";
    let capturedBody: Record<string, unknown> = {};
    let hitCount = 0;
    const mockHost = http.createServer((req, res) => {
      hitCount += 1;
      capturedAuth = String(req.headers.authorization || "");
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        capturedBody = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        res.statusCode = 200;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ ok: true, reply: `DSH 已执行：${String(capturedBody.text || "")}` }));
      });
    });
    await new Promise<void>((r) => mockHost.listen(0, "127.0.0.1", () => r()));
    cleanups.push(() => new Promise<void>((r) => mockHost.close(() => r())));
    const hostPort = (mockHost.address() as { port: number }).port;

    // Register non-callable Antigravity + callable DSH via DSH thin shell bridge with provides
    await fetch(`${daemon.apiBase}/shell/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hostId: "antigravity", hostName: "Antigravity", capabilities: ["ui.embedPane"] }),
    });

    const dshBridge = createDshShellBridge({
      runtimeFilePath: daemon.runtimeFilePath,
      callbackUrl: `http://127.0.0.1:${hostPort}/api/workbench-v2`,
      provides: [{ id: "host.delegate", label: "委托 DSH 宿主处理任务", mode: "command" }],
      autoStartDaemon: false,
    });
    cleanups.push(() => dshBridge.dispose().then(() => undefined));
    const bridgeReg = await dshBridge.start();
    expect(bridgeReg.ok).toBe(true);

    // 1. Target non-callable host -> honest not_callable with ecosystemGuide
    const notCallableRes = await fetch(`${daemon.apiBase}/bus/borrow`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetHostId: "antigravity", task: "测试不可回呼", fromHost: "dsh" }),
    });
    expect(notCallableRes.status).toBe(200);
    const notCallable = (await notCallableRes.json()) as {
      ok: boolean; borrowed: boolean; reason: string; ecosystemGuide: { guidePath: string }; message: string;
    };
    expect(notCallable.ok).toBe(false);
    expect(notCallable.borrowed).toBe(false);
    expect(notCallable.reason).toBe("not_callable");
    expect(notCallable.ecosystemGuide.guidePath).toContain("ECOSYSTEM_REUSE_KIT.md");

    // 2. Self-borrow loop guard: fromHost="dsh" requesting host.delegate without targetHostId must NOT call itself
    const selfLoopRes = await fetch(`${daemon.apiBase}/bus/borrow`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ capability: "host.delegate", task: "不能借自己", fromHost: "dsh" }),
    });
    expect(selfLoopRes.status).toBe(200);
    const selfLoop = (await selfLoopRes.json()) as { ok: boolean; borrowed: boolean; reason: string };
    expect(selfLoop.ok).toBe(false);
    expect(selfLoop.borrowed).toBe(false);
    expect(selfLoop.reason).toBe("no_provider");
    expect(hitCount).toBe(0);

    // 3. Dry-run matches DSH without sending HTTP request
    const dryRes = await fetch(`${daemon.apiBase}/bus/borrow`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ capability: "host.delegate", fromHost: "antigravity", dryRun: true }),
    });
    expect(dryRes.status).toBe(200);
    const dryBody = (await dryRes.json()) as {
      ok: boolean; borrowed: boolean; dryRun: boolean; mode: string; provider: { hostId: string }; targetUrl: string;
    };
    expect(dryBody.ok).toBe(true);
    expect(dryBody.borrowed).toBe(false);
    expect(dryBody.dryRun).toBe(true);
    expect(dryBody.mode).toBe("command");
    expect(dryBody.provider.hostId).toBe("dsh");
    expect(dryBody.targetUrl).toBe(`http://127.0.0.1:${hostPort}/api/workbench-v2/remote/command`);
    expect(hitCount).toBe(0);

    // 4. Real command borrow from Antigravity -> DSH
    const realRes = await fetch(`${daemon.apiBase}/bus/borrow`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ capability: "host.delegate", task: "汇总构建状态", fromHost: "antigravity" }),
    });
    expect(realRes.status).toBe(200);
    const realBody = (await realRes.json()) as {
      ok: boolean; borrowed: boolean; mode: string; provider: { hostId: string }; reply: string;
    };
    expect(realBody.ok).toBe(true);
    expect(realBody.borrowed).toBe(true);
    expect(realBody.mode).toBe("command");
    expect(realBody.provider.hostId).toBe("dsh");
    expect(realBody.reply).toBe("DSH 已执行：汇总构建状态");
    expect(hitCount).toBe(1);
    expect(capturedBody.channel).toBe("exo-borrow");
    expect(capturedBody.senderId).toBe("antigravity");
    expect(capturedBody.capability).toBe("host.delegate");
    expect(capturedAuth).toMatch(/^Bearer\s+/i);

    await new Promise((r) => setTimeout(r, 50));
    expect(sseChunks.join("")).toContain("event: bus.borrow");
  });

  it("integrates end-to-end with the zero-dependency borrow-bridge-template (rpc register -> dryRun -> borrow -> clean unregister)", async () => {
    const { daemon } = await bootIsolatedDaemon("exo-borrow-rpc-");

    const bridge = await startBorrowBridge({
      hostId: "template-demo",
      hostName: "示范工具薄桥",
      capabilityId: "demo.echo",
      capabilityLabel: "示范回声工具",
      runtimeFilePath: daemon.runtimeFilePath,
    });
    cleanups.push(() => bridge.stop());

    // 1. Appears in /capabilities/directory as callable rpc provider and marks custom.cli availableNow
    const dir = (await (await fetch(`${daemon.apiBase}/capabilities/directory`)).json()) as {
      hosts: Array<{ hostId: string; callable: boolean; provides: Array<{ id: string; mode: string; endpoint?: string }> }>;
      borrowable: Array<{ capability: string; providers: Array<{ hostId: string; mode: string }> }>;
      ecosystemGuides: Array<{ capability: string; availableNow: boolean }>;
    };
    const host = dir.hosts.find((h) => h.hostId === "template-demo");
    expect(host?.callable).toBe(true);
    expect(host?.provides[0]?.id).toBe("demo.echo");
    expect(host?.provides[0]?.mode).toBe("rpc");
    expect(host?.provides[0]?.endpoint).toBe(bridge.endpoint);
    expect(dir.borrowable.find((b) => b.capability === "demo.echo")?.providers[0]?.mode).toBe("rpc");
    expect(dir.ecosystemGuides.find((g) => g.capability === "custom.cli")?.availableNow).toBe(true);

    // 2. dryRun hits exact loopback RPC endpoint
    const dry = (await (await fetch(`${daemon.apiBase}/bus/borrow`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ capability: "demo.echo", fromHost: "antigravity", dryRun: true }),
    })).json()) as { ok: boolean; dryRun: boolean; mode: string; targetUrl: string };
    expect(dry.ok).toBe(true);
    expect(dry.dryRun).toBe(true);
    expect(dry.mode).toBe("rpc");
    expect(dry.targetUrl).toBe(bridge.endpoint);

    // 3. Real RPC borrow call executes template handler
    const rpcRes = (await (await fetch(`${daemon.apiBase}/bus/borrow`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        capability: "demo.echo",
        action: "echo",
        args: { count: 3 },
        task: "端到端联调",
        fromHost: "antigravity",
      }),
    })).json()) as {
      ok: boolean;
      borrowed: boolean;
      mode: string;
      reply: string;
      data: { data?: { echoed?: boolean; args?: { count?: number }; fromHost?: string } };
    };
    expect(rpcRes.ok).toBe(true);
    expect(rpcRes.borrowed).toBe(true);
    expect(rpcRes.mode).toBe("rpc");
    expect(rpcRes.reply).toContain("端到端联调");
    expect(rpcRes.data?.data?.echoed).toBe(true);
    expect(rpcRes.data?.data?.args?.count).toBe(3);
    expect(rpcRes.data?.data?.fromHost).toBe("antigravity");

    // 4. Clean stop unregisters from daemon
    await bridge.stop();
    const afterDir = (await (await fetch(`${daemon.apiBase}/capabilities/directory`)).json()) as {
      hosts: Array<{ hostId: string }>;
      borrowable: unknown[];
    };
    expect(afterDir.hosts.some((h) => h.hostId === "template-demo")).toBe(false);
    expect(afterDir.borrowable).toEqual([]);
  });
});
