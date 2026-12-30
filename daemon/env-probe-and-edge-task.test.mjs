#!/usr/bin/env node
/**
 * Comprehensive tests for:
 *  1. Antigravity MCP App anti-blank watchdog & same-origin subpage srcdoc proxy (`mcp-server.mjs` + `bridge.bundle.js`).
 *  2. Sidecar `proxy.mjs` safe daemon cwd/env isolation & host webview Origin compatibility.
 *  3. Orthogonal read-only edge environment probe (`daemon/env-probe.mjs` + `GET /api/exoskeleton/probe/env`).
 *  4. Active mobile self-update broadcast (`update_available`), verified ADB silent install + relaunch (`adb-push`),
 *     and Desktop -> Phone Edge Compute task dispatch / pending pull / result report / long-poll retrieval.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { PLUGIN_CONSISTENCY_FILES, runEnvironmentProbe } from "./env-probe.mjs";
import { createMobileUpdate, minVersionCode, packageName, pushVerifiedUpdateViaAdb, releaseDir, UPDATE_DOWNLOAD_ROUTE } from "./mobile-update.mjs";
import { mountMobileHostRoutes } from "./mobile-host-routes.mjs";
import { createHttpWebServerAdapter, readJsonBody, sendJson } from "./server-helpers.mjs";
import {
  buildSafeDaemonEnv,
  isAllowedOrigin,
  isPluginOrSidecarDir,
  resolveSafeDaemonCwd,
} from "../shells/antigravity/sidecars/workbench-ui/proxy.mjs";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "..");
const MCP_SERVER_SCRIPT = join(REPO_ROOT, "shells", "antigravity", "server", "mcp-server.mjs");
const BRIDGE_BUNDLE_PATH = join(REPO_ROOT, "shells", "antigravity", "ui", "bridge.bundle.js");

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

function createPublishedApkFixture(t, extraManifest = {}) {
  const exoHome = mkdtempSync(join(tmpdir(), "exo-dd-fixture-"));
  t.after(() => { try { rmSync(exoHome, { recursive: true, force: true }); } catch {} });
  const dir = releaseDir(exoHome);
  mkdirSync(dir, { recursive: true });
  const apkBytes = Buffer.from("PK\x03\x04SYNTHETIC-VERIFIED-SHELLMIND-APK-PAYLOAD");
  const digest = sha256(apkBytes);
  const apkPath = join(dir, `${digest}.apk`);
  writeFileSync(apkPath, apkBytes);
  const manifest = {
    packageName,
    versionCode: minVersionCode + 5,
    versionName: "4.8.0",
    sha256: digest,
    size: apkBytes.length,
    certificateSha256: "a".repeat(64),
    signatureVerified: true,
    notes: "支持主动自更新与本地算力协同",
    publishedAt: "2026-12-30T05:00:00.000Z",
    ...extraManifest,
  };
  writeFileSync(join(dir, "current.json"), JSON.stringify(manifest), "utf8");
  return { exoHome, dir, apkBytes, apkPath, digest, manifest };
}

function createMountedRoutesFixture(t, extraOpts = {}) {
  const { exoHome, apkPath, digest, manifest } = createPublishedApkFixture(t);
  const updater = createMobileUpdate({ exoHome, preferLite: false });
  const webServer = createHttpWebServerAdapter();
  const emittedEvents = [];
  const realtimeNotifications = [];

  const mounted = mountMobileHostRoutes(webServer, {
    exoHome,
    isIsolated: true,
    disableHostProcessDiscovery: true,
    mobileUpdate: updater.run,
    checkAccess: (req) => {
      const auth = String(req?.headers?.authorization || "").trim();
      if (!auth) return { ok: true, status: 200, error: "" };
      if (auth === "Bearer paired-phone-token") return { ok: true, status: 200, error: "" };
      return { ok: false, status: 401, error: "访问密钥无效" };
    },
    getConnectedShells: () => [
      { hostId: "antigravity", hostName: "Antigravity", connected: true, callable: true, capabilities: ["ui.globalApp"] },
    ],
    getRemoteStatus: () => ({
      hostId: "pc-test",
      hostName: "Test-PC",
      usbUrl: "http://127.0.0.1:18956",
      lanUrls: ["http://192.168.1.10:18956"],
      remoteUrls: ["https://frp.example.invalid"],
      e2ee: { keyId: "kid-test-1" },
    }),
    emitEvent: (name, payload) => emittedEvents.push({ name, payload }),
    notifyMobileRealtime: async (entry) => {
      realtimeNotifications.push(entry);
      return { delivered: true, notifiedDevices: [entry.deviceId || "phone-online-1"] };
    },
    readJsonBody,
    sendJson,
    ...extraOpts,
  });
  t.after(() => mounted.dispose());

  async function dispatch({
    method = "GET",
    url = "/",
    headers = {},
    body = undefined,
    remoteAddress = "127.0.0.1",
    exoAuthenticatedEnvelope = false,
  }) {
    const bodyText = body === undefined ? null : JSON.stringify(body);
    const reqHeaders = { host: "127.0.0.1:18956", ...headers };
    if (bodyText !== null && !reqHeaders["content-type"]) {
      reqHeaders["content-type"] = "application/json; charset=utf-8";
    }
    const req = Readable.from(bodyText !== null ? [Buffer.from(bodyText, "utf8")] : []);
    req.method = method;
    req.url = url;
    req.headers = reqHeaders;
    req.socket = { remoteAddress };
    req.exoAuthenticatedEnvelope = exoAuthenticatedEnvelope;
    let statusCode = 200;
    const respHeaders = {};
    const chunks = [];
    const resListeners = new Map();
    const res = {
      statusCode: 200,
      writableEnded: false,
      headersSent: false,
      setHeader(k, v) { respHeaders[String(k).toLowerCase()] = v; },
      writeHead(code, hdrs = {}) {
        statusCode = code;
        this.statusCode = code;
        this.headersSent = true;
        for (const [k, v] of Object.entries(hdrs)) respHeaders[String(k).toLowerCase()] = v;
      },
      write(chunk) {
        if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      },
      end(chunk) {
        if (chunk !== undefined) this.write(chunk);
        statusCode = this.statusCode || statusCode;
        this.writableEnded = true;
        this.headersSent = true;
      },
      on(ev, fn) {
        if (!resListeners.has(ev)) resListeners.set(ev, new Set());
        resListeners.get(ev).add(fn);
      },
      off(ev, fn) {
        resListeners.get(ev)?.delete(fn);
      },
    };
    await webServer.dispatch(req, res);
    const raw = Buffer.concat(chunks).toString("utf8");
    let data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
    return { status: statusCode, headers: respHeaders, data, raw };
  }

  return { exoHome, apkPath, digest, manifest, updater, mounted, emittedEvents, realtimeNotifications, dispatch };
}

class StdioMcpClient {
  constructor(scriptPath, env) {
    this.nextId = 1;
    this.pending = new Map();
    this.stdoutNoise = [];
    this.stderrLines = [];
    this.child = spawn(process.execPath, [scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: {
        ...process.env,
        ANTIGRAVITY_LS_ADDRESS: "",
        ANTIGRAVITY_CSRF_TOKEN: "",
        ANTIGRAVITY_CONVERSATION_ID: "",
        EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "1",
        ...env,
      },
    });
    this.rl = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
    this.rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg;
      try { msg = JSON.parse(trimmed); } catch { this.stdoutNoise.push(line); return; }
      if (msg && typeof msg.id === "number" && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) entry.reject(new Error(`RPC ${msg.error.code}: ${msg.error.message}`));
        else entry.resolve(msg.result);
      }
    });
    this.child.stderr.on("data", (chunk) => this.stderrLines.push(String(chunk)));
  }

  request(method, params = {}, timeoutMs = 10_000) {
    const id = this.nextId++;
    return new Promise((resolveReq, rejectReq) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectReq(new Error(`Timeout on ${method}: ${this.stderrLines.join("")}`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolveReq, reject: rejectReq, timer });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  async close() {
    if (this.child.exitCode !== null) return;
    await new Promise((done) => {
      const t = setTimeout(() => { try { this.child.kill("SIGKILL"); } catch {} done(); }, 3000);
      this.child.once("exit", () => { clearTimeout(t); done(); });
      try { this.child.stdin.end(); } catch {}
    });
  }
}

describe("1. Antigravity MCP App anti-blank watchdog & daemon_subpage proxy", () => {
  it("bridge.bundle.js embeds anti-blank watchdog + srcdoc subframe proxy with zero forbidden literals", () => {
    assert.ok(existsSync(BRIDGE_BUNDLE_PATH), "bridge.bundle.js must exist");
    const bundle = readFileSync(BRIDGE_BUNDLE_PATH, "utf8");
    assert.ok(bundle.includes("exoAntiBlankGuard"), "must embed anti-blank recovery overlay");
    assert.ok(bundle.includes("重试加载"), "recovery overlay must include retry button");
    assert.ok(bundle.includes("打开独立桌面外骨骼"), "recovery overlay must include open desktop button");
    assert.ok(bundle.includes("unhandledrejection"), "must catch unhandled promise rejections");
    assert.ok(bundle.includes("daemon_subpage"), "must proxy subpages via exo_app_rpc daemon_subpage");
    assert.ok(bundle.includes("__exoSubframeRpc"), "must bridge child iframe fetch & postMessage");
    assert.ok(bundle.includes("srcdoc"), "must render proxied subpages through iframe.srcdoc");
    assert.equal(bundle.includes("localStorage"), false, "must not touch localStorage");
    assert.equal(bundle.includes("http://127.0.0.1"), false, "must not hardcode loopback URL");
    assert.equal(/[\u{1F300}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}]/u.test(bundle), false, "must contain zero colored emoji");
  });

  it("exo_app_rpc(daemon_subpage) proxies /rooms HTML and preview PNG as data URI while blocking unsafe paths", async (t) => {
    const tmpRoot = mkdtempSync(join(tmpdir(), "exo-subpage-rpc-"));
    t.after(() => { try { rmSync(tmpRoot, { recursive: true, force: true }); } catch {} });
    const png1x1 = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );

    let port = 0;
    let origin = "";
    const server = http.createServer((req, res) => {
      const u = new URL(req.url || "/", origin || "http://127.0.0.1");
      if (u.pathname === "/health") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, pid: process.pid, version: "0.7.0", port, origin, apiBase: `${origin}/api/workbench-v2`, uiUrl: `${origin}/` }));
        return;
      }
      if (u.pathname.startsWith("/api/workbench-v2/shell/")) {
        req.resume();
        req.on("end", () => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        });
        return;
      }
      if (u.pathname === "/rooms") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end("<!doctype html><html><head><title>Rooms</title></head><body><main>Project Rooms Live</main></body></html>");
        return;
      }
      if (u.pathname === "/api/workbench-v2/preview" && u.searchParams.get("versionId") === "img1") {
        res.writeHead(200, { "content-type": "image/png" });
        res.end(png1x1);
        return;
      }
      if (u.pathname === "/api/workbench-v2/preview" && u.searchParams.get("versionId") === "huge") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end("X".repeat(64 * 1024));
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "not found" }));
    });
    await new Promise((ok, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", ok); });
    t.after(async () => { server.closeAllConnections?.(); await new Promise((done) => server.close(done)); });
    port = server.address().port;
    origin = `http://127.0.0.1:${port}`;

    const runtimeFile = join(tmpRoot, "runtime.json");
    writeFileSync(runtimeFile, JSON.stringify({ origin, apiBase: `${origin}/api/workbench-v2`, uiUrl: `${origin}/`, pid: process.pid }), "utf8");

    const client = new StdioMcpClient(MCP_SERVER_SCRIPT, {
      EXOSKELETON_HOME: tmpRoot,
      EXOSKELETON_RUNTIME_FILE: runtimeFile,
      EXOSKELETON_NO_AUTO_START: "1",
    });
    t.after(() => client.close());

    await client.request("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "subpage-test", version: "1.0" } });

    // Verify resources/list _meta.ui
    const resList = await client.request("resources/list", {});
    const panelRes = (resList.resources || []).find((r) => r.uri === "ui://exoskeleton/panel.html");
    assert.equal(panelRes?._meta?.ui?.prefersBorder, false);
    assert.deepEqual(panelRes?._meta?.ui?.csp?.frameDomains, []);

    // Fetch /rooms HTML
    const roomsRpc = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "daemon_subpage", path: "/rooms?embedded=1&theme=dark" },
    });
    assert.notEqual(roomsRpc.isError, true);
    assert.equal(roomsRpc.structuredContent?.encoding, "utf8");
    assert.match(String(roomsRpc.structuredContent?.text || ""), /Project Rooms Live/);

    // Fetch preview image as data URI
    const imgRpc = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "daemon_subpage", path: "/api/workbench-v2/preview?versionId=img1" },
    });
    assert.notEqual(imgRpc.isError, true);
    assert.equal(imgRpc.structuredContent?.encoding, "data_uri");
    assert.ok(String(imgRpc.structuredContent?.dataUri || "").startsWith("data:image/png;base64,"));

    // Enforce maxBytes guard
    const hugeRpc = await client.request("tools/call", {
      name: "exo_app_rpc",
      arguments: { action: "daemon_subpage", path: "/api/workbench-v2/preview?versionId=huge", maxBytes: 16 * 1024 },
    });
    assert.equal(hugeRpc.isError, true);

    // Block unsafe paths & non-GET methods
    for (const bad of [
      { action: "daemon_subpage", path: "/etc/passwd" },
      { action: "daemon_subpage", path: "/api/exoskeleton/safety/status" },
      { action: "daemon_subpage", path: "/api/workbench-v2/preview-evil" },
      { action: "daemon_subpage", path: "/rooms/../secret" },
      { action: "daemon_subpage", path: "/rooms/%2e%2e/secret" },
      { action: "daemon_subpage", path: "//evil.example/rooms" },
      { action: "daemon_subpage", method: "POST", path: "/rooms" },
    ]) {
      const blocked = await client.request("tools/call", { name: "exo_app_rpc", arguments: bad });
      assert.equal(blocked.isError, true, `must block ${JSON.stringify(bad)}`);
      assert.equal(blocked.structuredContent?.blocked, true, `must mark blocked=true for ${JSON.stringify(bad)}`);
    }
    assert.equal(client.stdoutNoise.length, 0);
  });
});

describe("2. Sidecar proxy.mjs safe daemon cwd & webview Origin hardening", () => {
  it("always resolves safe daemon cwd to homedir and strips plugin workspace pollution from env", () => {
    const safeCwd = resolveSafeDaemonCwd();
    assert.equal(safeCwd, resolve(homedir()));
    assert.equal(isPluginOrSidecarDir(safeCwd), false);

    const sidecarPath = join(REPO_ROOT, "shells", "antigravity", "sidecars", "workbench-ui");
    const installedPluginPath = join(homedir(), ".gemini", "config", "plugins", "exoskeleton-shell", "sidecars", "workbench-ui");
    assert.equal(isPluginOrSidecarDir(sidecarPath), true);
    assert.equal(isPluginOrSidecarDir(installedPluginPath), true);
    assert.equal(isPluginOrSidecarDir(join(homedir(), "my-real-project")), false);

    const cleanEnv = buildSafeDaemonEnv({
      EXOSKELETON_WORKSPACE: sidecarPath,
      PWD: installedPluginPath,
      INIT_CWD: sidecarPath,
      PATH: process.env.PATH || "",
    });
    assert.equal(cleanEnv.ELECTRON_RUN_AS_NODE, "1");
    assert.equal(cleanEnv.EXOSKELETON_WORKSPACE, undefined);
    assert.equal(cleanEnv.PWD, undefined);
    assert.equal(cleanEnv.INIT_CWD, undefined);

    const preservedEnv = buildSafeDaemonEnv({
      EXOSKELETON_WORKSPACE: join(homedir(), "real-chem-project"),
    });
    assert.equal(preservedEnv.EXOSKELETON_WORKSPACE, join(homedir(), "real-chem-project"));
  });

  it("allows legitimate Antigravity host webview origins while rejecting external or null origins", () => {
    for (const origin of [
      "http://127.0.0.1:18956",
      "http://localhost:5173",
      "plugin://exoskeleton-shell",
      "vscode-webview://abc123",
      "antigravity://workbench",
      "antigravity-webview://sidecar-1",
      "agy-webview://pane-2",
      "electron://host",
      "app://antigravity",
    ]) {
      assert.equal(isAllowedOrigin({ headers: { origin } }), true, `expected allowed origin: ${origin}`);
    }
    for (const origin of [
      "null",
      "https://evil.example",
      "http://evil.example:18956",
      "javascript:alert(1)",
      "data:text/html,hi",
    ]) {
      assert.equal(isAllowedOrigin({ headers: { origin } }), false, `expected rejected origin: ${origin}`);
    }
  });
});

describe("3. Orthogonal read-only env-probe.mjs + GET /api/exoskeleton/probe/env", () => {
  it("runs all 4 probes in parallel, detects plugin drift, parses USB/wireless ADB, and bounds slow probes", async (t) => {
    const tmpRoot = mkdtempSync(join(tmpdir(), "exo-env-probe-"));
    t.after(() => { try { rmSync(tmpRoot, { recursive: true, force: true }); } catch {} });
    const srcDir = join(tmpRoot, "src-plugin");
    const dstDir = join(tmpRoot, "dst-plugin");
    for (const rel of PLUGIN_CONSISTENCY_FILES) {
      const content = rel === "plugin.json" ? JSON.stringify({ name: "exoskeleton-shell", version: "0.7.0" }) : `// ${rel}\n`;
      mkdirSync(dirname(join(srcDir, rel)), { recursive: true });
      mkdirSync(dirname(join(dstDir, rel)), { recursive: true });
      writeFileSync(join(srcDir, rel), content, "utf8");
      writeFileSync(join(dstDir, rel), content, "utf8");
    }

    const mockExec = async (_bin, args) => {
      assert.equal(args[0], "devices");
      return {
        ok: true,
        code: 0,
        stdout: [
          "List of devices attached",
          "USB12345678\tdevice product:husky model:Pixel_8_Pro device:husky",
          "192.168.1.88:5555\tdevice model:Mi_14",
          "UNAUTH999\tunauthorized",
        ].join("\n"),
        stderr: "",
        error: "",
      };
    };

    const res1 = await runEnvironmentProbe({
      inProcess: true,
      exoHome: tmpRoot,
      version: "0.7.0",
      startedAtMs: Date.now() - 5000,
      pluginSourceDir: srcDir,
      pluginInstalledDir: dstDir,
      getConnectedShells: () => [{ hostId: "antigravity", hostName: "Antigravity", connected: true, callable: true }],
      getRemoteStatus: () => ({
        usbUrl: "http://127.0.0.1:18956",
        lanUrls: ["http://192.168.1.5:18956"],
        remoteUrls: ["https://frp.demo.invalid"],
        e2ee: { keyId: "k1" },
      }),
      probeReachableFn: async (channel) => ({ reachable: channel !== "frp", latencyMs: 4, reason: channel === "frp" ? "refused" : "ok" }),
      adbPath: "E:\\Android\\Sdk\\platform-tools\\adb.exe",
      execFn: mockExec,
      timeoutMs: 1200,
    });

    assert.equal(res1.ok, true);
    assert.equal(res1.daemon.healthy, true);
    assert.equal(res1.daemon.version, "0.7.0");
    assert.equal(res1.antigravityPlugin.consistent, true);
    assert.equal(res1.antigravityPlugin.matchedFilesCount, PLUGIN_CONSISTENCY_FILES.length);
    assert.equal(res1.hostsAndMobile.connectedHostCount, 1);
    assert.equal(res1.hostsAndMobile.channels.usb.reachable, true);
    assert.equal(res1.hostsAndMobile.channels.lan.reachable, true);
    assert.equal(res1.hostsAndMobile.channels.frp.reachable, false);
    assert.equal(res1.adb.available, true);
    assert.equal(res1.adb.authorizedCount, 2);
    assert.equal(res1.adb.unauthorizedCount, 1);
    assert.equal(res1.adb.usbCount, 1);
    assert.equal(res1.adb.wirelessCount, 1);

    // Mutate one installed file -> probe must flag mismatch immediately
    writeFileSync(join(dstDir, "ui/bridge.bundle.js"), "// drifted content\n", "utf8");
    const res2 = await runEnvironmentProbe({
      inProcess: true,
      exoHome: tmpRoot,
      pluginSourceDir: srcDir,
      pluginInstalledDir: dstDir,
      skipNetworkProbe: true,
      // Simulate slow hung adb to prove 1.5s independent timeout isolation
      execFn: () => new Promise(() => {}),
      timeoutMs: 200,
    });
    assert.equal(res2.antigravityPlugin.consistent, false);
    assert.ok(res2.antigravityPlugin.mismatchedFiles.some((m) => m.file === "ui/bridge.bundle.js"));
    assert.equal(res2.adb.timedOut, true);
    assert.equal(res2.daemon.healthy, true);
  });

  it("GET /api/exoskeleton/probe/env enforces strict loopback-only access", async (t) => {
    const fx = createMountedRoutesFixture(t, {
      probeOverrides: {
        skipNetworkProbe: true,
        execFn: async () => ({ ok: true, code: 0, stdout: "List of devices attached\n", stderr: "", error: "" }),
      },
    });

    const okLocal = await fx.dispatch({ method: "GET", url: "/api/exoskeleton/probe/env" });
    assert.equal(okLocal.status, 200);
    assert.equal(okLocal.data?.ok, true);
    assert.equal(okLocal.data?.daemon?.healthy, true);

    const denyRemoteIp = await fx.dispatch({
      method: "GET",
      url: "/api/exoskeleton/probe/env",
      remoteAddress: "192.168.1.99",
    });
    assert.equal(denyRemoteIp.status, 403);

    const denyBearer = await fx.dispatch({
      method: "GET",
      url: "/api/exoskeleton/probe/env",
      headers: { authorization: "Bearer paired-phone-token" },
    });
    assert.equal(denyBearer.status, 403);

    const denyProxyHdr = await fx.dispatch({
      method: "GET",
      url: "/api/exoskeleton/probe/env",
      headers: { "x-forwarded-for": "1.2.3.4" },
    });
    assert.equal(denyProxyHdr.status, 403);
  });
});

describe("4. Active Self-Update Broadcast + ADB Silent Push + Desktop -> Phone Edge Compute", () => {
  it("publish broadcasts update_available to paired phones and rejects non-loopback callers", async (t) => {
    const fx = createMountedRoutesFixture(t);

    // Direct module publish listener verification
    const seenDirect = [];
    fx.updater.onUpdatePublished((payload) => seenDirect.push(payload));
    const directPub = await fx.updater.publish();
    assert.equal(directPub.ok, true);
    assert.equal(seenDirect.length, 1);
    assert.equal(seenDirect[0].event, "update_available");
    assert.equal(seenDirect[0].downloadRoute, UPDATE_DOWNLOAD_ROUTE);
    assert.equal(seenDirect[0].sha256, fx.digest);

    // Route-level publish/register broadcast (loopback only)
    const deniedPhone = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/update/publish",
      headers: { authorization: "Bearer paired-phone-token" },
      body: {},
    });
    assert.equal(deniedPhone.status, 403);

    const pubRes = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/update/publish",
      body: { notes: "新增手机本地 OCR 边缘计算引擎" },
    });
    assert.equal(pubRes.status, 200);
    assert.equal(pubRes.data?.ok, true);
    assert.equal(pubRes.data?.broadcasted, true);
    assert.equal(pubRes.data?.update?.versionCode, fx.manifest.versionCode);
    assert.equal(pubRes.data?.update?.downloadRoute, "/api/exoskeleton/mobile/update");
    assert.equal(pubRes.data?.update?.sha256, fx.digest);
    assert.equal(pubRes.data?.update?.notes, "新增手机本地 OCR 边缘计算引擎");
    assert.ok(fx.emittedEvents.some((e) => e.name === "update_available" && e.payload.sha256 === fx.digest));
    assert.ok(fx.realtimeNotifications.some((n) => n.commandType === "update_available" && n.payload.sha256 === fx.digest));

    // Register alias works identically
    const regRes = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/update/register",
      body: {},
    });
    assert.equal(regRes.status, 200);
    assert.equal(regRes.data?.broadcasted, true);
  });

  it("adb-push installs only verified registered APK via adb install -r and relaunches ShellMind", async (t) => {
    const adbCalls = [];
    const mockAdbExec = async (_bin, args) => {
      adbCalls.push(args);
      if (args[0] === "devices") {
        return { ok: true, code: 0, stdout: "List of devices attached\nUSB001\tdevice\n192.168.1.9:5555\tdevice\n", stderr: "", error: "" };
      }
      if (args[2] === "install" && args[3] === "-r") {
        return { ok: true, code: 0, stdout: "Performing Streamed Install\nSuccess\n", stderr: "", error: "" };
      }
      if (args[2] === "shell" && args[3] === "monkey") {
        return { ok: true, code: 0, stdout: "Events injected: 1\n", stderr: "", error: "" };
      }
      return { ok: false, code: 1, stdout: "", stderr: "unexpected command", error: "unexpected" };
    };

    const fx = createMountedRoutesFixture(t, { adbPath: "adb", adbExecFn: mockAdbExec });

    // Reject phone Bearer token
    const denyPhone = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/update/adb-push",
      headers: { authorization: "Bearer paired-phone-token" },
      body: {},
    });
    assert.equal(denyPhone.status, 403);

    // Reject arbitrary caller-provided APK path
    const denyCustomApk = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/update/adb-push",
      body: { apkPath: "C:\\temp\\unverified.apk" },
    });
    assert.equal(denyCustomApk.status, 400);
    assert.equal(denyCustomApk.data?.reason, "custom_apk_forbidden");

    // Push to wireless ADB serial explicitly
    const okWireless = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/update/adb-push",
      body: { serial: "192.168.1.9:5555" },
    });
    assert.equal(okWireless.status, 200);
    assert.equal(okWireless.data?.ok, true);
    assert.equal(okWireless.data?.serial, "192.168.1.9:5555");
    assert.equal(okWireless.data?.transport, "wireless");
    assert.equal(okWireless.data?.launched, true);
    assert.equal(okWireless.data?.release?.sha256, fx.digest);
    assert.ok(adbCalls.some((a) => a[0] === "-s" && a[1] === "192.168.1.9:5555" && a[2] === "install" && a[3] === "-r" && a[4] === fx.apkPath));
    assert.ok(adbCalls.some((a) => a[0] === "-s" && a[1] === "192.168.1.9:5555" && a[3] === "monkey" && a[5] === packageName));

    // Tamper APK bytes -> verification MUST fail with 409 and never invoke adb install
    const callCountBefore = adbCalls.length;
    writeFileSync(fx.apkPath, Buffer.alloc(fx.manifest.size, 0xff));
    const tampered = await pushVerifiedUpdateViaAdb({
      exoHome: fx.exoHome,
      preferLite: false,
      adbPath: "adb",
      execFn: mockAdbExec,
    });
    assert.equal(tampered.ok, false);
    assert.equal(tampered.status, 409);
    assert.equal(tampered.reason, "release_verification_failed");
    assert.equal(adbCalls.length, callCountBefore, "must not run adb when APK SHA-256 verification fails");
  });

  it("completes full Desktop -> Phone Edge Compute lifecycle with strict security gates & long-poll wakeup", async (t) => {
    const fx = createMountedRoutesFixture(t);

    // 1. Security checks: phone Bearer cannot create/read desktop edge-task; unauthenticated local cannot pull/report phone routes
    const denyCreateByPhone = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/edge-task",
      headers: { authorization: "Bearer paired-phone-token" },
      body: { kind: "ocr", payload: { imageRef: "a.png" } },
    });
    assert.equal(denyCreateByPhone.status, 403);

    const denyPendingWithoutPair = await fx.dispatch({
      method: "GET",
      url: "/api/exoskeleton/mobile/edge-tasks/pending",
    });
    assert.equal(denyPendingWithoutPair.status, 403);
    assert.equal(denyPendingWithoutPair.data?.reason, "pair_required");

    // 2. Reject invalid kind
    const badKind = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/edge-task",
      body: { kind: "shell_exec", payload: {} },
    });
    assert.equal(badKind.status, 400);
    assert.equal(badKind.data?.reason, "invalid_kind");

    // 3. Desktop Agent dispatches OCR edge task
    const created = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/edge-task",
      body: {
        taskId: "edge-ocr-001",
        deviceId: "phone-pixel-8",
        kind: "ocr",
        payload: { imageId: "scan-12.png", language: "zh-CN" },
        timeoutMs: 15_000,
      },
    });
    assert.equal(created.status, 200);
    assert.equal(created.data?.ok, true);
    assert.equal(created.data?.taskId, "edge-ocr-001");
    assert.equal(created.data?.status, "pending");
    assert.equal(created.data?.notifiedRealtime, true);
    assert.ok(
      fx.realtimeNotifications.some(
        (n) => n.commandType === "edge_task" && n.payload?.taskId === "edge-ocr-001" && n.payload?.engine === "PhoneEdgeWorkerEngine",
      ),
    );

    // Duplicate taskId rejected with 409
    const dup = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/edge-task",
      body: { taskId: "edge-ocr-001", kind: "ocr", payload: {} },
    });
    assert.equal(dup.status, 409);

    // 4. Another device cannot pull a device-pinned task; matching paired phone pulls & claims it
    const otherPull = await fx.dispatch({
      method: "GET",
      url: "/api/exoskeleton/mobile/edge-tasks/pending?deviceId=other-phone",
      headers: { authorization: "Bearer paired-phone-token" },
    });
    assert.equal(otherPull.status, 200);
    assert.equal(otherPull.data?.tasks?.length, 0);

    const matchedPull = await fx.dispatch({
      method: "GET",
      url: "/api/exoskeleton/mobile/edge-tasks/pending?deviceId=phone-pixel-8",
      headers: { authorization: "Bearer paired-phone-token" },
    });
    assert.equal(matchedPull.status, 200);
    assert.equal(matchedPull.data?.tasks?.length, 1);
    assert.equal(matchedPull.data?.tasks?.[0]?.taskId, "edge-ocr-001");
    assert.equal(matchedPull.data?.tasks?.[0]?.kind, "ocr");
    assert.equal(matchedPull.data?.tasks?.[0]?.status, "dispatched");

    // Second pull returns empty (already claimed)
    const secondPull = await fx.dispatch({
      method: "GET",
      url: "/api/exoskeleton/mobile/edge-tasks/pending?deviceId=phone-pixel-8",
      headers: { authorization: "Bearer paired-phone-token" },
    });
    assert.equal(secondPull.status, 200);
    assert.equal(secondPull.data?.tasks?.length, 0);

    // 5. Desktop starts long-poll GET /edge-task/edge-ocr-001?waitMs=3000 while phone asynchronously submits result
    const denyPollByPhone = await fx.dispatch({
      method: "GET",
      url: "/api/exoskeleton/mobile/edge-task/edge-ocr-001",
      headers: { authorization: "Bearer paired-phone-token" },
    });
    assert.equal(denyPollByPhone.status, 403);

    const longPollPromise = fx.dispatch({
      method: "GET",
      url: "/api/exoskeleton/mobile/edge-task/edge-ocr-001?waitMs=3000",
    });

    // Reject unauthenticated result submission and mismatched deviceId
    const unauthReport = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/edge-tasks/edge-ocr-001/result",
      body: { ok: true, result: { text: "spoof" } },
    });
    assert.equal(unauthReport.status, 403);

    const wrongDeviceReport = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/edge-tasks/edge-ocr-001/result",
      headers: { authorization: "Bearer paired-phone-token" },
      body: { deviceId: "other-phone", ok: true, result: { text: "spoof" } },
    });
    assert.equal(wrongDeviceReport.status, 403);

    // Valid paired phone reports structured OCR result
    const reported = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/edge-tasks/edge-ocr-001/result",
      headers: { authorization: "Bearer paired-phone-token" },
      body: {
        deviceId: "phone-pixel-8",
        ok: true,
        result: { text: "核磁积分闭环校验通过", confidence: 0.98 },
        metrics: { engine: "mlkit-ocr-v2", elapsedMs: 142 },
      },
    });
    assert.equal(reported.status, 200);
    assert.equal(reported.data?.ok, true);
    assert.equal(reported.data?.status, "completed");
    assert.equal(reported.data?.recorded, true);

    // Desktop long-poll resolves immediately with structured result
    const polled = await longPollPromise;
    assert.equal(polled.status, 200);
    assert.equal(polled.data?.ok, true);
    assert.equal(polled.data?.task?.status, "completed");
    assert.equal(polled.data?.task?.result?.text, "核磁积分闭环校验通过");
    assert.equal(polled.data?.task?.metrics?.elapsedMs, 142);

    // Idempotent duplicate result submission returns 200 idempotent: true
    const dupReport = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/edge-tasks/edge-ocr-001/result",
      headers: { authorization: "Bearer paired-phone-token" },
      body: { deviceId: "phone-pixel-8", ok: true, result: { text: "changed" } },
    });
    assert.equal(dupReport.status, 200);
    assert.equal(dupReport.data?.idempotent, true);
  });

  it("supports all 5 allowed edge task kinds and marks expired + late results cleanly", async (t) => {
    let fakeNow = 1_700_000_000_000;
    const fx = createMountedRoutesFixture(t, { nowFn: () => fakeNow });

    for (const kind of ["ocr", "image_prep", "doc_extract", "app_inspect", "local_assistant"]) {
      const res = await fx.dispatch({
        method: "POST",
        url: "/api/exoskeleton/mobile/edge-task",
        body: { kind, payload: { testKind: kind }, timeoutMs: 2000 },
      });
      assert.equal(res.status, 200, `kind=${kind} must succeed`);
      assert.equal(res.data?.kind, kind);
    }

    // Create short-lived task and advance fake clock past expiry
    const shortRes = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/edge-task",
      body: { taskId: "edge-expire-1", kind: "doc_extract", payload: {}, timeoutMs: 1000 },
    });
    assert.equal(shortRes.status, 200);

    fakeNow += 2500;
    const expiredPoll = await fx.dispatch({
      method: "GET",
      url: "/api/exoskeleton/mobile/edge-task/edge-expire-1",
    });
    assert.equal(expiredPoll.status, 200);
    assert.equal(expiredPoll.data?.task?.status, "expired");

    // Late result arrives after timeout -> recorded as late_completed
    const lateRes = await fx.dispatch({
      method: "POST",
      url: "/api/exoskeleton/mobile/edge-tasks/edge-expire-1/result",
      headers: { authorization: "Bearer paired-phone-token" },
      body: { ok: true, result: { pages: 3 } },
    });
    assert.equal(lateRes.status, 200);
    assert.equal(lateRes.data?.status, "late_completed");
    assert.equal(lateRes.data?.late, true);
  });
});
