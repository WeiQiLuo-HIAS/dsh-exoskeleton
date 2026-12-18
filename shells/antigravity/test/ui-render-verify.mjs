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

      if (msg.method === "ui/message" || msg.method === "ui/update-model-context") {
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

  // 1. Start a live isolated Exoskeleton Core Daemon + real temp Git workspace
  const daemonTmpRoot = mkdtempSync(join(tmpdir(), "exo-unified-ui-verify-"));
  const daemonHome = join(daemonTmpRoot, "exo-home");
  const daemonWs = join(daemonTmpRoot, "workspace");
  mkdirSync(daemonHome, { recursive: true });
  mkdirSync(daemonWs, { recursive: true });
  runGitSync(daemonWs, ["init"]);
  runGitSync(daemonWs, ["config", "user.name", "Exo Verifier"]);
  runGitSync(daemonWs, ["config", "user.email", "verify@local.invalid"]);
  writeFileSync(join(daemonWs, "README.md"), "# Demo Project\n", "utf8");
  runGitSync(daemonWs, ["add", "README.md"]);
  runGitSync(daemonWs, ["commit", "-m", "初始建档"]);
  writeFileSync(join(daemonWs, "summary.md"), "实验数据汇总表 v1\n", "utf8");
  runGitSync(daemonWs, ["add", "summary.md"]);
  runGitSync(daemonWs, ["commit", "-m", "更新实验数据汇总表"]);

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

    // Seed realistic hosts, pending decision, and assembled cards (glass + undo + mobile)
    await fetch(`${isolatedDaemon.apiBase}/shell/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        hostId: "dsh",
        hostName: "DeepSeek Harness",
        capabilities: ["ui.sidePane", "host.spawnSession"],
        callbackUrl: "http://127.0.0.1:18999/api/workbench-v2",
        provides: [{ id: "host.delegate", label: "DSH 委派", mode: "command", endpoint: "http://127.0.0.1:18999/api/workbench-v2" }],
      }),
    });
    await fetch(`${isolatedDaemon.apiBase}/shell/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        hostId: "antigravity",
        hostName: "Antigravity",
        capabilities: ["ui.embedPane", "ui.globalApp", "mcp.tools", "session.sendMessage"],
      }),
    });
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
    await fetch(`${isolatedDaemon.origin}/api/exoskeleton/surface/assemble`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        modules: ["glass", "undo", "memory"],
        trigger: "agent",
        reason: "展示当前协同进度、一键撤销与记忆同步",
        taskGlass: {
          goal: "统一全端外骨骼指挥台前端",
          attentionState: "hands_off",
          attentionText: "正在安静干活，暂时不用你管",
          lastActionSummary: "已直连本机外骨骼独立中枢",
          steps: [
            { title: "挂载单真值核心页面", status: "done", elapsedSec: 4 },
            { title: "核验全视口无溢出无裁剪", status: "in_progress" },
            { title: "产出实拍验收图", status: "pending" },
          ],
          lanes: [
            { id: "lane-1", name: "前端单真值", status: "running", step: "校验亮暗双色与窄栏抽屉" },
          ],
          artifacts: [
            { kind: "file", label: "daemon/standalone-ui.mjs", detail: "单真值源" },
            { kind: "file", label: "shells/antigravity/ui-src/bridge.js", detail: "极薄传输桥" },
          ],
        },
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
      const theme = doc.documentElement.getAttribute("data-theme");
      const embeddedHost = doc.documentElement.getAttribute("data-embedded-host") || "";
      const bg = win.getComputedStyle(doc.body).backgroundColor;
      const bodyFontSize = parseFloat(win.getComputedStyle(doc.body).fontSize || "0");
      const sidebar = doc.getElementById("sidebar");
      const sidebarCollapsed = Boolean(sidebar && sidebar.classList.contains("collapsed"));
      const expandVisible = Boolean(doc.getElementById("expandSidebarBtn") && doc.getElementById("expandSidebarBtn").offsetParent !== null);
      const openStandaloneVisible = Boolean(doc.getElementById("openStandaloneBtn") && doc.getElementById("openStandaloneBtn").offsetParent !== null);
      const controls = [...doc.querySelectorAll("button, a.shellmind-link-btn")].filter((b) => {
        if (b.offsetParent === null) return false;
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.left >= -2 && r.left < win.innerWidth;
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
      const hostOpts = [...(doc.getElementById("hostTargetSelect")?.options || [])].map((o) => o.value);
      const approvalCount = doc.querySelectorAll('[data-mobile-approve="1"]').length;
      const magCards = [...doc.querySelectorAll(".mag-grid > .mag-card")].map((c) => {
        const r = c.getBoundingClientRect();
        return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width) };
      });
      const hasShellMindLink = [...doc.querySelectorAll("a[data-open-shellmind]")].some(
        (a) => (a.getAttribute("href") || "").startsWith("exo://pair")
      );
      return {
        theme,
        embeddedHost,
        bg,
        bodyFontSize,
        sidebarCollapsed,
        expandVisible,
        openStandaloneVisible,
        buttonCount: controls.length,
        clipped,
        tooSmall,
        horizOverflow,
        scrollWidth: doc.documentElement.scrollWidth,
        clientWidth: doc.documentElement.clientWidth,
        hasLegacyCopy,
        hostOpts,
        approvalCount,
        magCards,
        hasShellMindLink,
      };
    })()`);

    // ===== Shot 1: 480x860 Light (Antigravity Side Pane) =====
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
          (doc.getElementById("hostTargetSelect")?.options?.length || 0) >= 2 &&
          doc.querySelectorAll('[data-mobile-approve="1"]').length >= 2 &&
          doc.querySelector('[data-mag-module="glass"]')
        );
      })()`);
      if (ready) break;
    }
    await sleep(280);

    const shot1 = await inspectDoc(true, false);
    assert.equal(shot1.theme, "light");
    assert.equal(shot1.embeddedHost, "antigravity");
    assert.equal(shot1.sidebarCollapsed, true, "Antigravity 480px side pane must collapse sidebar by default");
    assert.equal(shot1.expandVisible, true, "Sidebar drawer menu button must be visible in 480px side pane");
    assert.equal(shot1.openStandaloneVisible, true, "Topbar must display '独立网页' button in embedded host");
    assert.ok(shot1.hostOpts.includes("dsh") && shot1.hostOpts.includes("antigravity"), `Expected live daemon hosts, got ${JSON.stringify(shot1.hostOpts)}`);
    assert.ok(shot1.approvalCount >= 2, `Expected live pending approval buttons, got ${shot1.approvalCount}`);
    assert.equal(shot1.hasShellMindLink, true, "Live exo://pair ShellMind handoff link must be populated");
    assert.equal(shot1.hasLegacyCopy, false, "Legacy split-UI copy must not appear");
    assert.deepEqual(shot1.clipped, [], `Clipped controls in 480 light: ${JSON.stringify(shot1.clipped)}`);
    assert.equal(shot1.horizOverflow, false, `Horizontal overflow in 480 light (${shot1.scrollWidth} > ${shot1.clientWidth})`);
    if (shot1.magCards.length >= 2) {
      assert.equal(shot1.magCards[0].left, shot1.magCards[1].left, "Cards in 480px side pane must stack in single column");
    }
    await cdp.screenshot(join(SHOTS_DIR, "01_agy_pane_480_light.png"));
    console.log("[pass] 1. 01_agy_pane_480_light.png:", JSON.stringify(shot1));

    // Verify dynamic '独立网页' openLink & sidebar drawer slide-out/close without touching screenshot state
    await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.getElementById("openStandaloneBtn").click()`);
    await sleep(180);
    const openedLinks = await cdp.evalInPage(`window.__openedLinks.slice()`);
    assert.ok(openedLinks.includes(isolatedDaemon.uiUrl), `Expected openLink(${isolatedDaemon.uiUrl}), got ${JSON.stringify(openedLinks)}`);
    await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.getElementById("expandSidebarBtn").click()`);
    await sleep(220);
    const drawerOpen = await cdp.evalInPage(`!document.getElementById("panel-frame").contentDocument.getElementById("sidebar").classList.contains("collapsed")`);
    assert.equal(drawerOpen, true, "Clicking top-left sidebar button must open drawer");
    await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.getElementById("drawerScrim").click()`);
    await sleep(220);
    await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.getElementById("toast")?.classList.remove("show")`);

    // ===== Shot 2: 480x860 Dark (Antigravity Side Pane via real host-context-changed) =====
    await cdp.evalInPage(`window.__switchTheme("dark")`);
    await sleep(260);
    const shot2 = await inspectDoc(true, false);
    assert.equal(shot2.theme, "dark");
    assert.notEqual(shot2.bg, shot1.bg, "Dark theme must switch background color");
    assert.equal(shot2.hasLegacyCopy, false);
    assert.deepEqual(shot2.clipped, [], `Clipped controls in 480 dark: ${JSON.stringify(shot2.clipped)}`);
    assert.equal(shot2.horizOverflow, false, `Horizontal overflow in 480 dark (${shot2.scrollWidth} > ${shot2.clientWidth})`);
    await cdp.screenshot(join(SHOTS_DIR, "02_agy_pane_480_dark.png"));
    console.log("[pass] 2. 02_agy_pane_480_dark.png:", JSON.stringify(shot2));

    // ===== Regression Check: Old mcp-server returning "未知的面板操作：daemon_http" =====
    await cdp.evalInPage(`window.__switchTheme("light")`);
    await sleep(160);
    await cdp.evalInPage(`window.__simulateStaleShell = true; document.getElementById("panel-frame").contentDocument.getElementById("refreshHostsBtn").click();`);
    await sleep(260);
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
    await cdp.evalInPage(`(() => {
      window.__simulateStaleShell = false;
      const doc = document.getElementById("panel-frame").contentDocument;
      doc.getElementById("exoStaleBridgeBanner")?.remove();
      doc.getElementById("toast")?.classList.remove("show");
    })()`);
    console.log("[pass] 2b. Stale mcp-server daemon_http regression banner verified");

    // ===== Shot 3: 390x844 Light (Mobile Narrow Portrait inside Antigravity Sandbox) =====
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await sleep(280);
    const shot3 = await inspectDoc(true, true);
    assert.equal(shot3.theme, "light");
    assert.ok(shot3.bodyFontSize >= 14, `Mobile font size too small: ${shot3.bodyFontSize}`);
    assert.equal(shot3.sidebarCollapsed, true);
    assert.equal(shot3.hasLegacyCopy, false);
    assert.deepEqual(shot3.clipped, [], `Clipped controls in 390 light: ${JSON.stringify(shot3.clipped)}`);
    assert.deepEqual(shot3.tooSmall, [], `Tap targets < 44px in 390 light: ${JSON.stringify(shot3.tooSmall)}`);
    assert.equal(shot3.horizOverflow, false, `Horizontal overflow in 390 light (${shot3.scrollWidth} > ${shot3.clientWidth})`);
    await cdp.screenshot(join(SHOTS_DIR, "03_agy_mobile_390_light.png"));
    console.log("[pass] 3. 03_agy_mobile_390_light.png:", JSON.stringify(shot3));

    // ===== Shot 4: 1280x860 Light (Standalone Core Console Desktop) =====
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 860,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await cdp.send("Page.navigate", { url: `${isolatedDaemon.origin}/?mode=cockpit&theme=light` });
    for (let i = 0; i < 60; i += 1) {
      await sleep(140);
      const ready = await cdp.evalInPage(`Boolean(
        document.getElementById("cockpitStream")?.classList.contains("active") &&
        (document.getElementById("hostTargetSelect")?.options?.length || 0) >= 2 &&
        document.querySelectorAll(".mag-grid > .mag-card").length >= 2
      )`);
      if (ready) break;
    }
    await sleep(280);

    const shot4 = await inspectDoc(false, false);
    assert.equal(shot4.theme, "light");
    assert.equal(shot4.sidebarCollapsed, false, "Standalone 1280px console must expand sidebar by default");
    assert.equal(shot4.openStandaloneVisible, false, "Standalone console must not show redundant '独立网页' button");
    assert.equal(shot4.hasLegacyCopy, false);
    assert.deepEqual(shot4.clipped, [], `Clipped controls in 1280 standalone: ${JSON.stringify(shot4.clipped)}`);
    assert.equal(shot4.horizOverflow, false, `Horizontal overflow in 1280 standalone (${shot4.scrollWidth} > ${shot4.clientWidth})`);
    assert.ok(shot4.magCards.length >= 2, `Expected >=2 grid cards in 1280 standalone, got ${shot4.magCards.length}`);
    assert.equal(shot4.magCards[0].top, shot4.magCards[1].top, "Cards in 1280px desktop view must align side-by-side in 2 columns");
    await cdp.screenshot(join(SHOTS_DIR, "04_standalone_1280_light.png"));
    console.log("[pass] 4. 04_standalone_1280_light.png:", JSON.stringify(shot4));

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
