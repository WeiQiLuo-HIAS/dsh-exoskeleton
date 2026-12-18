#!/usr/bin/env node
/**
 * Real headless Chrome (CDP over Node 24 WebSocket) verification for unified single-source UI:
 * `shells/antigravity/ui/app.html` (Antigravity SEP-1865 sandbox) + standalone core daemon console.
 *
 * Starts an isolated `daemon/server.mjs` (never touching `~/.exoskeleton/`), wires the mock
 * SEP-1865 host's `exo_app_rpc(action="daemon_http")` directly to the live isolated daemon,
 * verifies stale-bridge banner regression, light/dark host theme sync, sidebar drawer,
 * dynamic openLink, zero pageerrors/console errors, zero clipped buttons/horizontal overflow,
 * and saves 4 real PNG screenshots.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const SHELL_ROOT = resolve(TEST_DIR, "..");
const REPO_ROOT = resolve(SHELL_ROOT, "..", "..");
const APP_HTML_PATH = join(SHELL_ROOT, "ui", "app.html");
const DAEMON_SERVER_SCRIPT = join(REPO_ROOT, "daemon", "server.mjs");
const SHOTS_DIR = process.env.EXO_SHOTS_DIR
  ? resolve(process.env.EXO_SHOTS_DIR)
  : join(TEST_DIR, ".shots");

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error("未找到本机 Chrome 或 Edge 浏览器可执行文件");
}

function runGitSync(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true" },
  });
}

function buildHostPageHtml(daemonOrigin, daemonUiUrl) {
  const metaJson = JSON.stringify({ origin: daemonOrigin, uiUrl: daemonUiUrl });
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #ffffff; }
  iframe { display: block; border: 0; width: 100%; height: 100%; }
</style>
</head>
<body>
  <iframe id="panel-frame" src="/panel.html"></iframe>
  <script>
    const DAEMON_META = ${metaJson};
    const THEMES = {
      light: {
        theme: "light",
        styles: {
          variables: {
            "--color-background-primary": "#ffffff",
            "--color-background-secondary": "#f7f7f8",
            "--color-background-tertiary": "#eceef1",
            "--color-text-primary": "#111214",
            "--color-text-secondary": "#666a73",
            "--color-text-tertiary": "#9398a2",
            "--color-border-primary": "#e6e8ec",
            "--color-border-secondary": "#d5d9e0"
          }
        }
      },
      dark: {
        theme: "dark",
        styles: {
          variables: {
            "--color-background-primary": "#111215",
            "--color-background-secondary": "#181a1f",
            "--color-background-tertiary": "#262a32",
            "--color-text-primary": "#f2f3f5",
            "--color-text-secondary": "#8d93a0",
            "--color-text-tertiary": "#646a76",
            "--color-border-primary": "#272b33",
            "--color-border-secondary": "#363c47"
          }
        }
      }
    };

    const frame = document.getElementById("panel-frame");
    window.__hostLog = [];
    window.__openedLinks = [];
    window.__sentMessages = [];
    window.__initialized = false;
    window.__simulateStaleShell = false;

    function postToApp(msg) {
      frame.contentWindow.postMessage(msg, "*");
    }

    window.__switchTheme = (mode) => {
      document.body.style.background = mode === "dark" ? "#111215" : "#ffffff";
      postToApp({
        jsonrpc: "2.0",
        method: "ui/notifications/host-context-changed",
        params: THEMES[mode] || THEMES.light
      });
    };

    window.addEventListener("message", async (ev) => {
      const msg = ev.data;
      if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;
      window.__hostLog.push(msg.method || "reply");

      if (msg.method === "ui/initialize") {
        postToApp({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: msg.params?.protocolVersion || "2025-11-21",
            hostInfo: { name: "Antigravity Mock", version: "1.0.0" },
            hostCapabilities: {
              serverTools: {},
              message: { text: {} },
              updateModelContext: { text: {} },
              openLinks: {}
            },
            hostContext: {
              ...THEMES.light,
              platform: "web",
              displayMode: "inline",
              locale: "zh-CN"
            }
          }
        });
        return;
      }

      if (msg.method === "ui/notifications/initialized") {
        window.__initialized = true;
        postToApp({
          jsonrpc: "2.0",
          method: "ui/notifications/tool-input",
          params: { arguments: {} }
        });
        postToApp({
          jsonrpc: "2.0",
          method: "ui/notifications/tool-result",
          params: {
            content: [{ type: "text", text: "ok" }],
            structuredContent: { ok: true, daemon: DAEMON_META }
          }
        });
        return;
      }

      if (msg.method === "tools/call") {
        const args = msg.params?.arguments || {};
        if (window.__simulateStaleShell && args.action === "daemon_http") {
          postToApp({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              isError: true,
              content: [{ type: "text", text: "操作未完成：未知的面板操作：daemon_http" }],
              structuredContent: { ok: false, error: "未知的面板操作：daemon_http" }
            }
          });
          return;
        }
        try {
          const resp = await fetch("/__host_rpc", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(args)
          });
          const rpcResult = await resp.json();
          postToApp({ jsonrpc: "2.0", id: msg.id, result: rpcResult });
        } catch (err) {
          postToApp({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              isError: true,
              content: [{ type: "text", text: String(err?.message || err) }],
              structuredContent: { ok: false, error: String(err?.message || err) }
            }
          });
        }
        return;
      }

      if (msg.method === "ui/open-link") {
        window.__openedLinks.push(String(msg.params?.url || ""));
        postToApp({ jsonrpc: "2.0", id: msg.id, result: {} });
        return;
      }

      if (msg.method === "ui/message") {
        window.__sentMessages.push(msg.params || {});
        postToApp({ jsonrpc: "2.0", id: msg.id, result: {} });
        return;
      }

      if (msg.method === "ui/update-model-context") {
        postToApp({ jsonrpc: "2.0", id: msg.id, result: {} });
      }
    });
  </script>
</body>
</html>`;
}

class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.exceptions = [];
    this.consoleErrors = [];
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", () => res(), { once: true });
      this.ws.addEventListener("error", (e) => rej(new Error(`CDP WS error: ${e.message || e}`)), { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
        else entry.resolve(msg.result);
        return;
      }
      if (msg.method === "Runtime.exceptionThrown") {
        const detail = msg.params?.exceptionDetails;
        this.exceptions.push(detail?.exception?.description || detail?.text || JSON.stringify(detail));
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
        const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        this.consoleErrors.push(txt);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalInPage(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || "eval failed");
    }
    return res?.result?.value;
  }

  async screenshot(filePath) {
    const res = await this.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(filePath, Buffer.from(res.data, "base64"));
  }

  close() {
    try { this.ws?.close(); } catch { /* ignore */ }
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function readReqBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => resolveBody(raw));
    req.on("error", rejectBody);
  });
}

async function forwardDaemonHttp(isolatedDaemon, rpcArgs) {
  const method = String(rpcArgs?.method || "GET").trim().toUpperCase();
  const path = String(rpcArgs?.path || "").trim();
  const allowed = path === "/health" || path.startsWith("/api/exoskeleton/") || path.startsWith("/api/workbench-v2/");
  if (!allowed || path.includes("..") || /%2e/i.test(path)) {
    return {
      isError: true,
      content: [{ type: "text", text: "blocked path" }],
      structuredContent: { ok: false, blocked: true, error: "blocked path" },
    };
  }
  const hasBody = (method === "POST" || method === "PUT" || method === "DELETE") && rpcArgs?.body !== undefined;
  const resp = await fetch(`${isolatedDaemon.origin}${path}`, {
    method,
    headers: {
      accept: "application/json",
      "x-workbench-client": "1",
      ...(hasBody ? { "content-type": "application/json; charset=utf-8" } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(rpcArgs.body) } : {}),
  });
  const text = await resp.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { rawText: text }; }
  if (path === "/health" && data && typeof data === "object" && !Array.isArray(data)) {
    data = { ...data, origin: isolatedDaemon.origin, uiUrl: isolatedDaemon.uiUrl };
  }
  const httpOk = resp.status >= 200 && resp.status < 300;
  const sc = Array.isArray(data)
    ? { ok: httpOk, items: data, data, __httpStatus: resp.status, __httpOk: httpOk, __httpData: data }
    : { ...(data && typeof data === "object" ? data : { data }), __httpStatus: resp.status, __httpOk: httpOk, __httpData: data };
  return {
    content: [{ type: "text", text: "ok" }],
    structuredContent: sc,
  };
}

async function run() {
  assert.ok(existsSync(APP_HTML_PATH), `Missing built HTML: ${APP_HTML_PATH}`);
  assert.ok(existsSync(DAEMON_SERVER_SCRIPT), `Missing daemon server script: ${DAEMON_SERVER_SCRIPT}`);
  const appHtml = readFileSync(APP_HTML_PATH, "utf8");
  mkdirSync(SHOTS_DIR, { recursive: true });

  // 1. Start a live isolated Exoskeleton Core Daemon in a clean non-Git workspace (true first-run state)
  const daemonTmpRoot = mkdtempSync(join(tmpdir(), "exo-unified-ui-verify-"));
  const daemonHome = join(daemonTmpRoot, "exo-home");
  const daemonWs = join(daemonTmpRoot, "workspace");
  mkdirSync(daemonHome, { recursive: true });
  mkdirSync(daemonWs, { recursive: true });
  writeFileSync(join(daemonWs, "README.md"), "# Demo Project\n", "utf8");

  const daemonMod = await import(pathToFileURL(DAEMON_SERVER_SCRIPT).href);
  let isolatedDaemon = null;
  let server = null;
  let chrome = null;
  let cdp = null;
  const profileDir = mkdtempSync(join(tmpdir(), "exo-agy-chrome-"));

  try {
    isolatedDaemon = await daemonMod.startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: daemonHome,
      workspaceDir: daemonWs,
      legacyEndpointPath: null,
      registerSignalHandlers: false,
    });

    // Only register current Antigravity shell (clean first-run: zero assembled cards, zero user memories, zero pending decisions)
    await fetch(`${isolatedDaemon.apiBase}/shell/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        hostId: "antigravity",
        hostName: "Antigravity",
        capabilities: ["ui.embedPane", "ui.globalApp", "mcp.tools", "session.sendMessage"],
      }),
    });

    // 2. Host server wrapping `app.html` with Antigravity CSP + live daemon_http forwarding
    server = http.createServer(async (req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname === "/panel.html") {
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:;",
        });
        res.end(appHtml);
        return;
      }
      if (url.pathname === "/__host_rpc" && req.method === "POST") {
        try {
          const raw = await readReqBody(req);
          const rpcArgs = raw ? JSON.parse(raw) : {};
          const rpcResult = await forwardDaemonHttp(isolatedDaemon, rpcArgs);
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify(rpcResult));
        } catch (err) {
          res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({
            isError: true,
            content: [{ type: "text", text: String(err?.message || err) }],
            structuredContent: { ok: false, error: String(err?.message || err) },
          }));
        }
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(buildHostPageHtml(isolatedDaemon.origin, isolatedDaemon.uiUrl));
    });

    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}/`;

    const chromeExe = findBrowserExecutable();
    chrome = spawn(
      chromeExe,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--remote-debugging-port=0",
        `--user-data-dir=${profileDir}`,
        "--window-size=480,860",
        "about:blank",
      ],
      { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );

    const wsBase = await new Promise((resolveWs, rejectWs) => {
      let buf = "";
      const timer = setTimeout(() => rejectWs(new Error(`Chrome DevTools timeout; stderr=${buf}`)), 12000);
      const onData = (chunk) => {
        buf += String(chunk);
        const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolveWs(m[1]);
        }
      };
      chrome.stderr.on("data", onData);
      chrome.stdout.on("data", onData);
      chrome.once("exit", (code) => {
        clearTimeout(timer);
        rejectWs(new Error(`Chrome exited early (${code}): ${buf}`));
      });
    });

    const debugPort = new URL(wsBase).port;
    const targetsRes = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
    const targets = await targetsRes.json();
    const pageTarget = targets.find((t) => t.type === "page") || targets[0];
    assert.ok(pageTarget?.webSocketDebuggerUrl, "No page target found");

    cdp = new CdpSession(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    const inspectDoc = (inIframe, checkMobileMin = false) => cdp.evalInPage(`(() => {
      const doc = ${inIframe ? 'document.getElementById("panel-frame").contentDocument' : "document"};
      const win = ${inIframe ? 'document.getElementById("panel-frame").contentWindow' : "window"};
      const isVisible = (el) => Boolean(el && el.offsetParent !== null && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0);
      const theme = doc.documentElement.getAttribute("data-theme");
      const embeddedHost = doc.documentElement.getAttribute("data-embedded-host") || "";
      const bg = win.getComputedStyle(doc.body).backgroundColor;
      const bodyFontSize = parseFloat(win.getComputedStyle(doc.body).fontSize || "0");
      const sidebar = doc.getElementById("sidebar");
      const sidebarCollapsed = Boolean(sidebar && sidebar.classList.contains("collapsed"));
      const expandVisible = isVisible(doc.getElementById("expandSidebarBtn"));
      const openStandaloneVisible = isVisible(doc.getElementById("openStandaloneBtn"));
      const composerVisible = isVisible(doc.getElementById("composerDock"));
      const remoteCardVisible = isVisible(doc.getElementById("remoteHostCard"));
      const firstRunVisible = isVisible(doc.getElementById("firstRunPlateau"));
      const tryBtnVisible = isVisible(doc.getElementById("plateauTryBtn"));
      const tryBtnText = doc.getElementById("plateauTryBtn")?.textContent?.trim() || "";
      const veteranVisible = isVisible(doc.getElementById("veteranIdleState"));
      const pendingVisible = isVisible(doc.getElementById("pendingDecisionsCard"));
      const visibleShellMindLinks = [...doc.querySelectorAll("a[data-open-shellmind]")].filter(isVisible).length;
      const controls = [...doc.querySelectorAll("button, a.shellmind-link-btn")].filter((b) => {
        if (!isVisible(b)) return false;
        const r = b.getBoundingClientRect();
        return r.left >= -2 && r.left < win.innerWidth;
      });
      const clipped = [];
      const tooSmall = [];
      for (const b of controls) {
        const r = b.getBoundingClientRect();
        if (b.scrollWidth > b.clientWidth + 2 || r.right > win.innerWidth + 1 || r.width < 12 || r.height < 18) {
          clipped.push({ id: b.id || "", text: b.textContent.trim(), sw: b.scrollWidth, cw: b.clientWidth, right: Math.round(r.right), vw: win.innerWidth });
        }
        if (${checkMobileMin ? "true" : "false"} && r.height < 43.5) {
          tooSmall.push({ id: b.id || "", text: b.textContent.trim(), h: Math.round(r.height) });
        }
      }
      const horizOverflow = doc.documentElement.scrollWidth > doc.documentElement.clientWidth + 1;
      const bodyText = doc.body.innerText || "";
      const hasLegacyCopy = bodyText.includes("去独立台撤回") || bodyText.includes("让 AI 查一下手机状态") || bodyText.includes("洁净盲审");
      const hasColdWaterCards = bodyText.includes("外骨骼监控与记忆台") || bodyText.includes("手机伴侣（ShellMind）");
      const magModules = [...doc.querySelectorAll("[data-mag-module]")].map((el) => el.getAttribute("data-mag-module"));
      const approvalCount = [...doc.querySelectorAll('[data-mobile-approve="1"]')].filter(isVisible).length;
      return {
        theme,
        embeddedHost,
        bg,
        bodyFontSize,
        sidebarCollapsed,
        expandVisible,
        openStandaloneVisible,
        composerVisible,
        remoteCardVisible,
        firstRunVisible,
        tryBtnVisible,
        tryBtnText,
        veteranVisible,
        pendingVisible,
        visibleShellMindLinks,
        buttonCount: controls.length,
        clipped,
        tooSmall,
        horizOverflow,
        scrollWidth: doc.documentElement.scrollWidth,
        clientWidth: doc.documentElement.clientWidth,
        hasLegacyCopy,
        hasColdWaterCards,
        magModules,
        approvalCount,
        bodyTextSample: bodyText.slice(0, 420),
      };
    })()`);

    // ===== Shot 1: 01_first_run_480_light.png (480x860 Light, Clean First-Run Side Pane) =====
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 480,
      height: 860,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await cdp.send("Page.navigate", { url: baseUrl });
    for (let i = 0; i < 60; i += 1) {
      await sleep(140);
      const ready = await cdp.evalInPage(`(() => {
        const doc = document.getElementById("panel-frame")?.contentDocument;
        return Boolean(
          window.__initialized &&
          doc &&
          doc.getElementById("cockpitStream")?.classList.contains("active") &&
          doc.getElementById("firstRunPlateau") &&
          doc.getElementById("plateauTryBtn")
        );
      })()`);
      if (ready) break;
    }
    await sleep(320);

    const shot1 = await inspectDoc(true, false);
    assert.equal(shot1.theme, "light");
    assert.equal(shot1.embeddedHost, "antigravity");
    assert.equal(shot1.sidebarCollapsed, true, "Embedded 480px side pane must collapse sidebar by default");
    assert.equal(shot1.expandVisible, true, "Sidebar drawer menu button must be visible");
    assert.equal(shot1.openStandaloneVisible, true, "Topbar must display '独立网页' button in embedded host");
    assert.equal(shot1.composerVisible, false, "Embedded side pane must hide duplicate bottom #composerDock");
    assert.equal(shot1.remoteCardVisible, false, "First-run side pane must hide top #remoteHostCard by default");
    assert.equal(shot1.firstRunVisible, true, "First-run Great Plateau empty state must be visible");
    assert.equal(shot1.tryBtnVisible, true, "Primary CTA button must be visible");
    assert.equal(shot1.tryBtnText, "让左边的 AI 带我试一次");
    assert.equal(shot1.hasColdWaterCards, false, "Must never render static cold-water monitor/offline-mobile cards");
    assert.equal(shot1.bodyTextSample.includes("未启用 Git"), false, "Must never show cold-water '未启用 Git' card on first run");
    assert.equal(shot1.bodyTextSample.includes("在本机 ShellMind 中打开并导入"), false, "Desktop side pane must never show mobile-only ShellMind link");
    assert.equal(shot1.visibleShellMindLinks, 0, "Zero mobile-only ShellMind launch buttons on desktop");
    assert.equal(shot1.hasLegacyCopy, false);
    assert.deepEqual(shot1.clipped, [], `Clipped controls in 01_first_run_480_light: ${JSON.stringify(shot1.clipped)}`);
    assert.equal(shot1.horizOverflow, false, `Horizontal overflow in 01_first_run_480_light (${shot1.scrollWidth} > ${shot1.clientWidth})`);
    await cdp.screenshot(join(SHOTS_DIR, "01_first_run_480_light.png"));
    console.log("[pass] 1. 01_first_run_480_light.png:", JSON.stringify({ theme: shot1.theme, firstRunVisible: shot1.firstRunVisible, composerVisible: shot1.composerVisible, remoteCardVisible: shot1.remoteCardVisible, clipped: shot1.clipped.length }));

    // ===== Shot 2: 02_first_run_480_dark.png (480x860 Dark, Clean First-Run Side Pane) =====
    await cdp.evalInPage(`window.__switchTheme("dark")`);
    await sleep(280);
    const shot2 = await inspectDoc(true, false);
    assert.equal(shot2.theme, "dark");
    assert.notEqual(shot2.bg, shot1.bg, "Dark theme must switch background color");
    assert.equal(shot2.firstRunVisible, true);
    assert.equal(shot2.composerVisible, false);
    assert.equal(shot2.remoteCardVisible, false);
    assert.deepEqual(shot2.clipped, [], `Clipped controls in 02_first_run_480_dark: ${JSON.stringify(shot2.clipped)}`);
    assert.equal(shot2.horizOverflow, false);
    await cdp.screenshot(join(SHOTS_DIR, "02_first_run_480_dark.png"));
    console.log("[pass] 2. 02_first_run_480_dark.png:", JSON.stringify({ theme: shot2.theme, bg: shot2.bg, firstRunVisible: shot2.firstRunVisible, clipped: shot2.clipped.length }));

    // ===== Real Click Test: SEP-1865 sendMessage from '让左边的 AI 带我试一次' =====
    await cdp.evalInPage(`window.__switchTheme("light")`);
    await sleep(180);
    await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.getElementById("plateauTryBtn").click()`);
    await sleep(260);
    const sentMsgs = await cdp.evalInPage(`window.__sentMessages.slice()`);
    assert.ok(sentMsgs.length >= 1, `Clicking '让左边的 AI 带我试一次' must trigger SEP-1865 ui/message, got ${JSON.stringify(sentMsgs)}`);
    assert.equal(sentMsgs[0].role, "user");
    assert.ok(
      String(sentMsgs[0]?.content?.[0]?.text || "").includes("我刚装好外骨骼"),
      `Unexpected sendMessage text: ${JSON.stringify(sentMsgs[0])}`,
    );
    await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.getElementById("toast")?.classList.remove("show")`);
    console.log("[pass] 2b. SEP-1865 sendMessage verified on primary onboarding CTA click");

    // ===== Shot 3: 03_after_ai_assemble_memory_480_light.png (AI proposes memory + assembles single memory card) =====
    const propResp = await fetch(`${isolatedDaemon.origin}/api/exoskeleton/memory/propose`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "domains/writing-habit.md",
        mode: "upsert",
        actor: "antigravity",
        reason: "记下用户的日常写作与汇报偏好",
        content: "---\ntitle: 汇报与写作习惯\nstatus: active\n---\n平时写汇报和方案直奔结论与下一步行动，少说套话；修改重要文件前自动留快照备份。\n",
      }),
    });
    assert.equal(propResp.status, 200, "memory/propose must succeed");

    const asmResp = await fetch(`${isolatedDaemon.origin}/api/exoskeleton/surface/assemble`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        modules: ["memory"],
        trigger: "agent",
        reason: "已替你记下第一条个人习惯",
      }),
    });
    assert.equal(asmResp.status, 200, "surface/assemble must succeed");

    // Wait for embedded panel auto-poll (or refresh) to materialize the single live memory card
    for (let i = 0; i < 40; i += 1) {
      await sleep(160);
      const ready = await cdp.evalInPage(`(() => {
        const doc = document.getElementById("panel-frame")?.contentDocument;
        const card = doc?.querySelector('[data-mag-module="memory"]');
        return Boolean(card && !doc.getElementById("firstRunPlateau") && (card.innerText || "").includes("汇报与写作习惯"));
      })()`);
      if (ready) break;
    }
    await sleep(360);

    const shot3 = await inspectDoc(true, false);
    assert.equal(shot3.firstRunVisible, false, "First-run empty state must disappear immediately after AI assembles card");
    assert.deepEqual(shot3.magModules, ["memory"], `Expected only the single AI-assembled memory card, got ${JSON.stringify(shot3.magModules)}`);
    assert.ok(shot3.bodyTextSample.includes("汇报与写作习惯"), `Memory card must display newly saved title, got: ${shot3.bodyTextSample}`);
    assert.ok(shot3.bodyTextSample.includes("直奔结论与下一步行动"), `Memory card must display newly saved summary, got: ${shot3.bodyTextSample}`);
    assert.ok(shot3.bodyTextSample.includes("打开记忆柜"), "Memory card must display '打开记忆柜' button");
    assert.equal(shot3.composerVisible, false);
    assert.equal(shot3.visibleShellMindLinks, 0);
    assert.deepEqual(shot3.clipped, [], `Clipped controls in 03_after_ai_assemble_memory_480_light: ${JSON.stringify(shot3.clipped)}`);
    assert.equal(shot3.horizOverflow, false);
    await cdp.screenshot(join(SHOTS_DIR, "03_after_ai_assemble_memory_480_light.png"));
    console.log("[pass] 3. 03_after_ai_assemble_memory_480_light.png:", JSON.stringify({ magModules: shot3.magModules, firstRunVisible: shot3.firstRunVisible, clipped: shot3.clipped.length }));

    // ===== Shot 4: 04_veteran_idle_480_light.png (Dismiss memory card -> Veteran silent companion idle state) =====
    await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.querySelector('[data-mag-dismiss="memory"]').click()`);
    for (let i = 0; i < 30; i += 1) {
      await sleep(140);
      const ready = await cdp.evalInPage(`Boolean(document.getElementById("panel-frame")?.contentDocument?.getElementById("veteranIdleState"))`);
      if (ready) break;
    }
    await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.getElementById("toast")?.classList.remove("show")`);
    await sleep(280);

    const shot4 = await inspectDoc(true, false);
    assert.equal(shot4.veteranVisible, true, "Veteran silent companion idle state must appear when user has memories and zero active cards");
    assert.equal(shot4.firstRunVisible, false, "Veteran user must not regress to first-run onboarding");
    assert.ok(shot4.bodyTextSample.includes("外骨骼安静待命中 · 有进度、待拍板或改动时会自动亮出"), `Unexpected veteran idle text: ${shot4.bodyTextSample}`);
    assert.ok(shot4.bodyTextSample.includes("打开我的记忆"), "Veteran idle must expose memory pill");
    assert.ok(shot4.bodyTextSample.includes("连接手机"), "Veteran idle must expose mobile pill");
    assert.deepEqual(shot4.clipped, [], `Clipped controls in 04_veteran_idle_480_light: ${JSON.stringify(shot4.clipped)}`);
    assert.equal(shot4.horizOverflow, false);
    await cdp.screenshot(join(SHOTS_DIR, "04_veteran_idle_480_light.png"));
    console.log("[pass] 4. 04_veteran_idle_480_light.png:", JSON.stringify({ veteranVisible: shot4.veteranVisible, clipped: shot4.clipped.length }));

    // ===== Additional Functional Regressions (without touching the 4 saved screenshots) =====
    // 4a. Mobile card on desktop hides '在本机 ShellMind 中打开并导入' & shows desktop-usable copy actions
    await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.querySelector('[data-quick-assemble="mobile"]').click()`);
    await sleep(320);
    const mobileCheck = await inspectDoc(true, false);
    assert.ok(mobileCheck.magModules.includes("mobile"), "Clicking '连接手机' pill must assemble mobile card");
    assert.equal(mobileCheck.visibleShellMindLinks, 0, "Desktop mobile card must hide '在本机 ShellMind 中打开并导入'");
    assert.ok(mobileCheck.bodyTextSample.includes("复制配对链接") && mobileCheck.bodyTextSample.includes("复制连接码"), "Desktop mobile card must keep copy-link & copy-code actions");
    console.log("[pass] 4a. Desktop mobile card hides mobile-only deep link & keeps copy actions");

    // 4b. Non-Git undo card hands off to AI via '让 AI 帮我开启备份' -> SEP-1865 sendMessage
    await fetch(`${isolatedDaemon.origin}/api/exoskeleton/surface/assemble`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ modules: ["undo"], dismiss: ["mobile"], trigger: "human" }),
    });
    await cdp.evalInPage(`document.getElementById("panel-frame").contentWindow.__EXO_TRIGGER_REFRESH__()`);
    await sleep(320);
    const undoClickCountBefore = await cdp.evalInPage(`window.__sentMessages.length`);
    const undoBtnExists = await cdp.evalInPage(`(() => {
      const btn = document.getElementById("panel-frame").contentDocument.querySelector('[data-ask-ai="enable-git-backup"]');
      if (btn) btn.click();
      return Boolean(btn && !btn.disabled);
    })()`);
    await sleep(220);
    const undoClickCountAfter = await cdp.evalInPage(`window.__sentMessages.length`);
    assert.equal(undoBtnExists, true, "Non-Git undo card must offer clickable '让 AI 帮我开启备份' button");
    assert.ok(undoClickCountAfter > undoClickCountBefore, "Clicking '让 AI 帮我开启备份' must invoke SEP-1865 sendMessage");
    console.log("[pass] 4b. Non-Git undo card AI handoff button verified");

    // 4c. Standalone pending decision auto-surfaces even with remoteHostCard hidden
    await fetch(`${isolatedDaemon.apiBase}/tool`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "wb_sync",
        args: {
          to: "@human",
          topic: "导出汇总报告",
          message: "是否允许将最新实验数据整理表导出到共享目录？",
          needDecision: true,
          options: ["同意", "拒绝"],
        },
        actor: "coordinator",
        role: "coordinator",
      }),
    });
    await cdp.evalInPage(`document.getElementById("panel-frame").contentWindow.__EXO_TRIGGER_REFRESH__()`);
    await sleep(320);
    const pendingCheck = await inspectDoc(true, false);
    assert.equal(pendingCheck.pendingVisible, true, "Pending decisions card must auto-surface when real questions exist");
    assert.ok(pendingCheck.approvalCount >= 2, `Expected >=2 decision buttons, got ${pendingCheck.approvalCount}`);
    console.log("[pass] 4c. Auto-surfacing pending decisions card verified");

    // 4d. Dynamic '独立网页' openLink & sidebar drawer + stale-bridge banner regression
    await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.getElementById("openStandaloneBtn").click()`);
    await sleep(180);
    const openedLinks = await cdp.evalInPage(`window.__openedLinks.slice()`);
    assert.ok(openedLinks.includes(isolatedDaemon.uiUrl), `Expected openLink(${isolatedDaemon.uiUrl}), got ${JSON.stringify(openedLinks)}`);

    await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.getElementById("expandSidebarBtn").click()`);
    await sleep(200);
    const drawerOpen = await cdp.evalInPage(`!document.getElementById("panel-frame").contentDocument.getElementById("sidebar").classList.contains("collapsed")`);
    assert.equal(drawerOpen, true, "Clicking top-left sidebar button must open drawer");
    await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.getElementById("drawerScrim").click()`);
    await sleep(180);

    await cdp.evalInPage(`window.__simulateStaleShell = true; document.getElementById("panel-frame").contentWindow.__EXO_TRIGGER_REFRESH__();`);
    await sleep(300);
    const staleRes = await cdp.evalInPage(`(() => {
      const doc = document.getElementById("panel-frame").contentDocument;
      const banner = doc.getElementById("exoStaleBridgeBanner");
      const text = banner ? banner.textContent || "" : "";
      const toastText = doc.getElementById("toast")?.textContent || "";
      return {
        visible: Boolean(banner && banner.offsetParent !== null),
        text,
        leakedRaw: text.includes("未知的面板操作") || toastText.includes("未知的面板操作"),
      };
    })()`);
    assert.equal(staleRes.visible, true, "Stale bridge banner must appear when old mcp-server rejects daemon_http");
    assert.ok(staleRes.text.includes("Plugins") && staleRes.text.includes("热更新"), `Unexpected stale banner text: ${staleRes.text}`);
    assert.equal(staleRes.leakedRaw, false, "Must never expose raw '未知的面板操作' error");
    await cdp.evalInPage(`window.__simulateStaleShell = false;`);
    console.log("[pass] 4d. openLink, sidebar drawer & stale-bridge regression verified");

    // 4e. Standalone 1280x860 Desktop keeps bottom #composerDock & sidebar expanded
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 860,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await cdp.send("Page.navigate", { url: `${isolatedDaemon.origin}/?mode=cockpit&theme=light` });
    for (let i = 0; i < 40; i += 1) {
      await sleep(140);
      const ready = await cdp.evalInPage(`Boolean(document.getElementById("cockpitStream")?.classList.contains("active") && document.getElementById("composerDock"))`);
      if (ready) break;
    }
    await sleep(240);
    const standaloneCheck = await inspectDoc(false, false);
    assert.equal(standaloneCheck.theme, "light");
    assert.equal(standaloneCheck.sidebarCollapsed, false, "Standalone 1280px console must expand sidebar by default");
    assert.equal(standaloneCheck.composerVisible, true, "Standalone web console must keep bottom #composerDock");
    assert.equal(standaloneCheck.openStandaloneVisible, false, "Standalone console must not show redundant '独立网页' button");
    assert.deepEqual(standaloneCheck.clipped, [], `Clipped controls in 1280 standalone: ${JSON.stringify(standaloneCheck.clipped)}`);
    assert.equal(standaloneCheck.horizOverflow, false);
    console.log("[pass] 4e. Standalone 1280x860 desktop console verified");

    assert.deepEqual(cdp.exceptions, [], `Uncaught pageerrors: ${JSON.stringify(cdp.exceptions)}`);
    assert.deepEqual(cdp.consoleErrors, [], `Console errors: ${JSON.stringify(cdp.consoleErrors)}`);
    console.log(`[pass] 5. Zero pageerrors, zero console errors. 4 shots saved to: ${SHOTS_DIR}`);
  } finally {
    cdp?.close();
    try { chrome?.kill(); } catch { /* ignore */ }
    if (server) await new Promise((r) => server.close(r));
    if (isolatedDaemon) await isolatedDaemon.close().catch(() => {});
    await sleep(250);
    try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
    try { rmSync(daemonTmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

run().catch((err) => {
  console.error("UI VERIFY FAILED:", err);
  process.exit(1);
});
