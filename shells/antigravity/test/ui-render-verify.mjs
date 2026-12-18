#!/usr/bin/env node
/**
 * Real headless Chrome (CDP over Node 24 WebSocket) verification for `shells/antigravity/ui/app.html`.
 *
 * Mounts `ui/app.html` inside an isolated iframe with a real SEP-1865 postMessage mock host bridge,
 * verifies light & dark theme switching via `ui/notifications/host-context-changed`,
 * checks 0 pageerrors, 0 console errors, 0 clipped/overflowing buttons, and saves PNG screenshots.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
const MOBILE_SHOTS_DIR = process.env.EXO_MOBILE_SHOTS_DIR
  ? resolve(process.env.EXO_MOBILE_SHOTS_DIR)
  : SHOTS_DIR;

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

function buildMockSnapshot() {
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    tab: "overview",
    daemon: {
      online: true,
      pid: 24680,
      version: "0.7.0",
      uptimeSec: 1842,
      origin: "http://127.0.0.1:49152",
      apiBase: "http://127.0.0.1:49152/api/workbench-v2",
      uiUrl: "http://127.0.0.1:49152/",
      port: 49152,
      reused: true,
    },
    workspace: {
      dir: "C:\\workspace\\demo-project",
      name: "demo-project",
    },
    shells: [
      {
        hostId: "antigravity",
        hostName: "Antigravity",
        connected: true,
        capabilities: ["ui.embedPane", "ui.globalApp", "mcp.tools", "session.sendMessage"],
      },
      {
        hostId: "dsh",
        hostName: "DeepSeek Harness",
        connected: true,
        capabilities: ["ui.sidePane", "ui.inputDock", "host.spawnSession", "host.cuaGuard"],
      },
    ],
    effectiveCapabilities: ["ui.embedPane", "ui.globalApp", "mcp.tools", "session.sendMessage", "ui.sidePane"],
    parts: { total: 16, enabled: 16, items: [] },
    mobile: {
      mounted: true,
      status: "connected",
      statusLabel: "已连接在线",
      online: true,
      deviceName: "ShellMind · 随身手机",
      lanListening: true,
      lanPort: 8952,
      precomputedPairCode: "482916",
      pairUri: "exo://pair?v=1&demo=1&code=482916",
      knownDevices: [
        { deviceId: "dev-1", deviceName: "ShellMind · 随身手机", paired: true, online: true },
      ],
      pendingPairRequests: [
        { requestId: "req-demo-1", deviceName: "备用平板 ShellMind", peerIp: "203.0.113.48" },
      ],
      summary: "ShellMind（在线）",
    },
    mobileHosts: [
      { hostId: "dsh", hostName: "DeepSeek Harness", callable: true, mode: "command", provides: [{ id: "host.delegate", mode: "command" }] },
      { hostId: "antigravity", hostName: "Antigravity", callable: true, mode: "conversation_service", provides: [] },
    ],
    previews: {
      activeVersionId: "v-1",
      count: 2,
      items: [
        {
          id: "v-1",
          label: "实验数据汇总表（终稿）",
          kind: "table",
          approved: true,
          url: "http://127.0.0.1:49152/api/workbench-v2/preview/v-1/",
        },
        {
          id: "v-2",
          label: "交互式结构示意页",
          kind: "web",
          approved: false,
          url: "http://127.0.0.1:49152/api/workbench-v2/preview/v-2/",
        },
      ],
    },
    tickets: {
      total: 3,
      inProgress: 1,
      inReview: 1,
      done: 1,
      items: [
        { id: "T-0012", title: "同步反重力与 DSH 共享手机连接", column: "进行中" },
        { id: "T-0011", title: "整理三轨资料库检索样板", column: "待验收" },
      ],
    },
    vault: {
      count: 2,
      mounts: [
        { id: "builtin.memory", name: "个人记忆与经验沉淀", kind: "memory", summary: "跨项目偏好、避坑经验与常用笔记", enabled: true },
        { id: "kb-chemistry", name: "科研写作与配图样板库", kind: "exemplars", summary: "规范模板与常用参考文档", enabled: true },
      ],
    },
    questions: [
      {
        id: "q-demo-1",
        topic: "导出实验汇总表",
        summary: "是否将整理好的实验汇总表写入共享预览目录？",
        options: ["同意", "拒绝"],
      },
    ],
    pendingApprovals: [],
    surface: {
      ok: true,
      assembled: [
        { id: "glass", pinned: true, trigger: "agent", reason: "呈现当前任务进度", assembledAt: new Date().toISOString() },
        { id: "undo", pinned: false, trigger: "agent", reason: "提供一键撤销修改", assembledAt: new Date().toISOString() },
      ],
      catalog: [
        { id: "glass", title: "任务进度", summary: "实时查看当前任务阶段进度、并行状态与产出", available: true, lockedReason: "", assembled: true, pinned: true },
        { id: "mobile", title: "连接手机", summary: "局域网直连手机后台执行与屏幕回传", available: true, lockedReason: "", assembled: false, pinned: false },
        { id: "memory", title: "我的记忆", summary: "跨端搜索、沉淀与确认个人记忆", available: true, lockedReason: "", assembled: false, pinned: false },
        { id: "preview", title: "预览", summary: "网页原型、图集与表格同源预览与验收", available: true, lockedReason: "", assembled: false, pinned: false },
        { id: "undo", title: "撤销修改", summary: "未提交改动自动备份与一键版本撤回", available: true, lockedReason: "", assembled: true, pinned: false },
        { id: "fleet", title: "任务协作图", summary: "多助手并行进度与实时协作记录", available: true, lockedReason: "", assembled: false, pinned: false },
      ],
      taskGlass: {
        attentionState: "hands_off",
        attentionText: "正在安静干活，暂时不用你管",
        goal: "核验全端功能面板与任务进度",
        lastActionAt: new Date().toISOString(),
        lastActionSummary: "正在运行全量单测校验",
        secondsSinceLastAction: 2,
        stalled: false,
        steps: [
          { title: "中枢装配态路由", status: "done", detail: "4 条路由", elapsedSec: 12 },
          { title: "反重力与 DSH 同步落地", status: "in_progress", detail: "双态验收中" },
          { title: "同步插件并归档", status: "pending" },
        ],
        lanes: [
          { id: "l1", name: "后端单测", status: "running", step: "校验 SSE 广播", lastActionAt: new Date().toISOString() },
        ],
        artifacts: [
          { kind: "file", label: "daemon/surface-routes.mjs", detail: "已落盘" },
          { kind: "test", label: "Vitest", detail: "运行中" },
        ],
      },
    },
  };
}

function buildHostPageHtml() {
  const snapshotJson = JSON.stringify(buildMockSnapshot());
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
    const SNAPSHOT = ${snapshotJson};
    const THEMES = {
      light: {
        theme: "light",
        styles: {
          variables: {
            "--color-background-primary": "#ffffff",
            "--color-background-secondary": "#f6f7f9",
            "--color-background-tertiary": "#eceef2",
            "--color-text-primary": "#111318",
            "--color-text-secondary": "#4f5766",
            "--color-text-tertiary": "#768092",
            "--color-border-primary": "rgba(17,19,24,0.11)",
            "--color-border-secondary": "rgba(17,19,24,0.20)",
            "--color-ring-primary": "#2563eb"
          }
        }
      },
      dark: {
        theme: "dark",
        styles: {
          variables: {
            "--color-background-primary": "#12141a",
            "--color-background-secondary": "#181b23",
            "--color-background-tertiary": "#222632",
            "--color-text-primary": "#eef1f7",
            "--color-text-secondary": "#a3acbe",
            "--color-text-tertiary": "#7a8499",
            "--color-border-primary": "rgba(238,241,247,0.11)",
            "--color-border-secondary": "rgba(238,241,247,0.22)",
            "--color-ring-primary": "#60a5fa"
          }
        }
      }
    };

    const frame = document.getElementById("panel-frame");
    window.__hostLog = [];
    window.__initialized = false;

    function postToApp(msg) {
      frame.contentWindow.postMessage(msg, "*");
    }

    window.__switchTheme = (mode) => {
      document.body.style.background = mode === "dark" ? "#12141a" : "#ffffff";
      postToApp({
        jsonrpc: "2.0",
        method: "ui/notifications/host-context-changed",
        params: THEMES[mode] || THEMES.light
      });
    };

    window.addEventListener("message", (ev) => {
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
            structuredContent: SNAPSHOT
          }
        });
        return;
      }

      if (msg.method === "tools/call") {
        const args = msg.params?.arguments || {};
        const action = args.action;
        if (window.__simulateStaleShell && action !== "snapshot" && action !== "ensure_daemon") {
          postToApp({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              isError: true,
              content: [{ type: "text", text: "操作未完成：未知的面板操作：" + action }],
              structuredContent: { ok: false, error: "未知的面板操作：" + action }
            }
          });
          return;
        }
        let structuredContent = SNAPSHOT;
        if (action === "daemon_http") {
          const p = String(args.path || "");
          const body = args.body || {};
          if (p.startsWith("/api/workbench-v2/mobile/precomputed-pass")) {
            structuredContent = { ok: true, precomputedPairCode: "482916", precomputedExpiresAt: "2026-12-17T13:00:00Z" };
          } else if (p === "/api/workbench-v2/mobile/pair-uri") {
            structuredContent = { ok: true, pairUri: "exo://pair?v=1&demo=1&code=482916", pairCode: "482916", keyId: "demo" };
          } else if (p === "/api/exoskeleton/mobile/status" || p === "/api/exoskeleton/mobile/hosts") {
            structuredContent = { ok: true, hosts: SNAPSHOT.mobileHosts, questions: SNAPSHOT.questions };
          } else if (p === "/api/exoskeleton/mobile/chat") {
            const targetHost = body.targetHostId || "auto";
            const txt = body.text || "";
            structuredContent = { ok: true, hostId: targetHost === "auto" ? "dsh" : targetHost, hostName: targetHost === "antigravity" ? "Antigravity" : "DSH", reply: "已收到并执行：" + txt };
          } else if (p === "/api/exoskeleton/mobile/approve") {
            const qid = body.questionId || "";
            const choice = body.choice || "同意";
            SNAPSHOT.questions = SNAPSHOT.questions.filter((q) => q.id !== qid);
            structuredContent = { ok: true, matched: true, recorded: true, message: "已提交拍板（" + choice + "）" };
          } else if (p === "/api/exoskeleton/memory/search") {
            structuredContent = { ok: true, query: body.query || "", count: 1, hits: [{ path: "wiki/mobile-guide.md", title: "手机无线连接说明", snippet: "直接通过外骨骼 6 位配对码完成局域网配对，拔线切 4G 后不污染原地址。" }] };
          } else if (p === "/api/exoskeleton/memory/read") {
            structuredContent = { ok: true, path: "wiki/mobile-guide.md", title: "手机无线连接说明", content: "# 手机无线连接说明\\n\\n1. 在外骨骼面板点击生成 6 位配对码。\\n2. 在手机 ShellMind 输入配对码完成绑定。\\n3. 反重力与 DSH 自动共享同一台在线手机。" };
          } else if (p.startsWith("/api/exoskeleton/surface/")) {
            structuredContent = SNAPSHOT.surface;
          } else if (p.startsWith("/api/exoskeleton/safety/")) {
            structuredContent = { ok: true, halted: p.endsWith("/stop"), budgetTripped: false };
          }
        } else if (action === "mobile_pair_code") {
          structuredContent = { ok: true, code: "482916", expiresAt: "2026-12-17T13:00:00Z", snapshot: SNAPSHOT };
        } else if (action === "mobile_pair_uri") {
          structuredContent = { ok: true, pairUri: "exo://pair?v=1&demo=1&code=482916", pairCode: "482916", keyId: "demo" };
        } else if (action === "mobile_hosts") {
          structuredContent = { ok: true, hosts: SNAPSHOT.mobileHosts, questions: SNAPSHOT.questions };
        } else if (action === "mobile_chat") {
          const targetHost = msg.params?.arguments?.targetHostId || "auto";
          const txt = msg.params?.arguments?.text || "";
          structuredContent = { ok: true, hostId: targetHost === "auto" ? "dsh" : targetHost, hostName: targetHost === "antigravity" ? "Antigravity" : "DSH", reply: "已收到并执行：" + txt };
        } else if (action === "mobile_approve") {
          const qid = msg.params?.arguments?.questionId || "";
          const choice = msg.params?.arguments?.choice || "同意";
          SNAPSHOT.questions = SNAPSHOT.questions.filter((q) => q.id !== qid);
          structuredContent = { ok: true, matched: true, recorded: true, message: "已提交拍板（" + choice + "）", snapshot: SNAPSHOT };
        } else if (action === "vault_search") {
          structuredContent = {
            ok: true,
            data: {
              query: msg.params?.arguments?.query || "",
              count: 1,
              hits: [
                {
                  sourceGroup: "builtin.memory",
                  locator: "wiki/mobile-guide.md",
                  title: "手机无线连接说明",
                  snippet: "直接通过外骨骼 6 位配对码完成局域网配对，拔线切 4G 后不污染原地址。"
                }
              ]
            }
          };
        } else if (action === "vault_read") {
          structuredContent = {
            ok: true,
            data: {
              path: "wiki/mobile-guide.md",
              title: "手机无线连接说明",
              content: "# 手机无线连接说明\\n\\n1. 在外骨骼面板点击生成 6 位配对码。\\n2. 在手机 ShellMind 输入配对码完成绑定。\\n3. 反重力与 DSH 自动共享同一台在线手机。"
            }
          };
        } else if (action === "surface_state" || action === "surface_assemble" || action === "surface_pin") {
          structuredContent = { ok: true, surface: SNAPSHOT.surface };
        }
        postToApp({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [{ type: "text", text: "ok" }],
            structuredContent
          }
        });
        return;
      }

      if (msg.method === "ui/message" || msg.method === "ui/update-model-context" || msg.method === "ui/open-link" || msg.method === "com.google.antigravity/toggle-aux-pane") {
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
    this.events = [];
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

async function run() {
  assert.ok(existsSync(APP_HTML_PATH), `Missing built HTML: ${APP_HTML_PATH}`);
  const appHtml = readFileSync(APP_HTML_PATH, "utf8");
  mkdirSync(SHOTS_DIR, { recursive: true });
  mkdirSync(MOBILE_SHOTS_DIR, { recursive: true });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (url.pathname === "/panel.html") {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        // Enforce Antigravity default CSP (`default-src 'none'`, inline script/style only)
        "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:;",
      });
      res.end(appHtml);
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(buildHostPageHtml());
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/`;

  const profileDir = mkdtempSync(join(tmpdir(), "exo-agy-chrome-"));
  const chromeExe = findBrowserExecutable();
  const chrome = spawn(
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

  let cdp = null;
  try {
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
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 480,
      height: 860,
      deviceScaleFactor: 2,
      mobile: false,
    });

    await cdp.send("Page.navigate", { url: baseUrl });
    for (let i = 0; i < 40; i += 1) {
      await sleep(120);
      const ready = await cdp.evalInPage(`
        Boolean(window.__initialized && document.getElementById("panel-frame")?.contentDocument?.getElementById("status-text")?.textContent?.includes("在线"))
      `);
      if (ready) break;
    }

    const inspectFrame = (checkMobileMin = false) => cdp.evalInPage(`(() => {
      const doc = document.getElementById("panel-frame").contentDocument;
      const win = document.getElementById("panel-frame").contentWindow;
      const theme = doc.documentElement.getAttribute("data-theme");
      const bg = win.getComputedStyle(doc.body).backgroundColor;
      const fg = win.getComputedStyle(doc.body).color;
      const bodyFontSize = parseFloat(win.getComputedStyle(doc.body).fontSize || "0");
      const statusText = doc.getElementById("status-text")?.textContent || "";
      const controls = [...doc.querySelectorAll("button, a.btn")].filter((b) => b.offsetParent !== null);
      const clipped = [];
      const tooSmall = [];
      for (const b of controls) {
        const r = b.getBoundingClientRect();
        if (b.scrollWidth > b.clientWidth + 2 || r.right > win.innerWidth + 1 || r.width < 12 || r.height < 18) {
          clipped.push({ text: b.textContent.trim(), sw: b.scrollWidth, cw: b.clientWidth, right: Math.round(r.right), vw: win.innerWidth });
        }
        if (${checkMobileMin ? "true" : "false"} && r.height < 43.5) {
          tooSmall.push({ text: b.textContent.trim(), h: Math.round(r.height) });
        }
      }
      const horizOverflow = doc.documentElement.scrollWidth > doc.documentElement.clientWidth + 1;
      const hasLaunchLink = Boolean(doc.querySelector('a[data-action="launch-shellmind"]')?.getAttribute("href")?.startsWith("exo://pair"));
      return {
        theme,
        bg,
        fg,
        bodyFontSize,
        statusText,
        buttonCount: controls.length,
        clipped,
        tooSmall,
        horizOverflow,
        scrollWidth: doc.documentElement.scrollWidth,
        clientWidth: doc.documentElement.clientWidth,
        hasLaunchLink,
      };
    })()`);

    // 1. Desktop (480x860) Light overview
    const lightOverview = await inspectFrame(false);
    assert.equal(lightOverview.theme, "light");
    assert.ok(lightOverview.statusText.includes("在线"), `unexpected status: ${lightOverview.statusText}`);
    assert.deepEqual(lightOverview.clipped, [], `clipped buttons in light overview: ${JSON.stringify(lightOverview.clipped)}`);
    assert.equal(lightOverview.horizOverflow, false, "horizontal overflow in light overview");
    assert.equal(lightOverview.hasLaunchLink, true, "overview must expose exo://pair ShellMind handoff link");
    await cdp.screenshot(join(SHOTS_DIR, "01-light-overview.png"));
    console.log("[pass] 1. Desktop 480x860 Light overview:", JSON.stringify(lightOverview));

    // 2. Desktop (480x860) Dark overview via real host-context-changed notification
    await cdp.evalInPage(`window.__switchTheme("dark")`);
    await sleep(220);
    const darkOverview = await inspectFrame(false);
    assert.equal(darkOverview.theme, "dark");
    assert.notEqual(darkOverview.bg, lightOverview.bg, "dark theme must update body background");
    assert.deepEqual(darkOverview.clipped, [], `clipped buttons in dark overview: ${JSON.stringify(darkOverview.clipped)}`);
    assert.equal(darkOverview.horizOverflow, false, "horizontal overflow in dark overview");
    await cdp.screenshot(join(SHOTS_DIR, "02-dark-overview.png"));
    console.log("[pass] 2. Desktop 480x860 Dark overview:", JSON.stringify(darkOverview));

    // 3. Desktop Dark mobile tab + generate 6-digit pairing code
    await cdp.evalInPage(`(() => {
      const doc = document.getElementById("panel-frame").contentDocument;
      doc.querySelector('[data-tab="mobile"]').click();
    })()`);
    await sleep(160);
    await cdp.evalInPage(`(() => {
      const doc = document.getElementById("panel-frame").contentDocument;
      doc.querySelector('[data-action="mobile-pair-code"]').click();
    })()`);
    await sleep(260);
    const darkMobile = await inspectFrame(false);
    const hasCode = await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.body.textContent.includes("482916")`);
    assert.equal(hasCode, true, "6-digit pairing code should render");
    assert.deepEqual(darkMobile.clipped, [], `clipped buttons in dark mobile: ${JSON.stringify(darkMobile.clipped)}`);
    assert.equal(darkMobile.horizOverflow, false, "horizontal overflow in dark mobile");
    await cdp.screenshot(join(SHOTS_DIR, "03-dark-mobile.png"));
    console.log("[pass] 3. Desktop 480x860 Dark mobile + pairing code:", JSON.stringify(darkMobile));

    // 4. Desktop Light vault tab + read doc + verify attach button
    await cdp.evalInPage(`window.__switchTheme("light")`);
    await sleep(160);
    await cdp.evalInPage(`(() => {
      const doc = document.getElementById("panel-frame").contentDocument;
      doc.querySelector('[data-tab="vault"]').click();
    })()`);
    await sleep(160);
    await cdp.evalInPage(`(() => {
      const doc = document.getElementById("panel-frame").contentDocument;
      doc.querySelector('[data-action="vault-read"]').click();
    })()`);
    await sleep(260);
    const lightVault = await inspectFrame(false);
    const hasDoc = await cdp.evalInPage(`document.getElementById("panel-frame").contentDocument.body.textContent.includes("贴到下条消息")`);
    assert.equal(hasDoc, true, "vault reader should show attach-to-next-message button");
    assert.deepEqual(lightVault.clipped, [], `clipped buttons in light vault: ${JSON.stringify(lightVault.clipped)}`);
    assert.equal(lightVault.horizOverflow, false, "horizontal overflow in light vault");
    await cdp.screenshot(join(SHOTS_DIR, "04-light-vault.png"));
    console.log("[pass] 4. Desktop 480x860 Light vault + doc reader:", JSON.stringify(lightVault));

    // 4b. Verify graceful stale-shell fallback banner (never exposes raw "未知的面板操作")
    await cdp.evalInPage(`(() => {
      window.__simulateStaleShell = true;
      const doc = document.getElementById("panel-frame").contentDocument;
      doc.getElementById("btn-deck")?.click();
    })()`);
    await sleep(140);
    await cdp.evalInPage(`(() => {
      const doc = document.getElementById("panel-frame").contentDocument;
      doc.querySelector('[data-action="surface-assemble"]')?.click();
    })()`);
    await sleep(220);
    const staleCheck = await cdp.evalInPage(`(() => {
      const doc = document.getElementById("panel-frame").contentDocument;
      const banner = doc.getElementById("stale-shell-banner");
      const text = doc.getElementById("stale-shell-text")?.textContent || "";
      const openBtn = doc.getElementById("btn-stale-open-web");
      const toastText = doc.getElementById("toast")?.textContent || "";
      return {
        visible: Boolean(banner && !banner.classList.contains("hidden")),
        text,
        hasOpenWebBtn: Boolean(openBtn && openBtn.offsetParent !== null),
        leakedRawError: text.includes("未知的面板操作") || toastText.includes("未知的面板操作"),
      };
    })()`);
    assert.equal(staleCheck.visible, true, "stale-shell warning banner must appear when old shell rejects daemon_http & fallback");
    assert.ok(staleCheck.text.includes("外骨骼后台插件还是旧进程") && staleCheck.text.includes("独立网页"), `unexpected stale banner text: ${staleCheck.text}`);
    assert.equal(staleCheck.hasOpenWebBtn, true, "stale-shell banner must expose one-click open-web button");
    assert.equal(staleCheck.leakedRawError, false, "must never expose raw '未知的面板操作' to user");
    await cdp.evalInPage(`(() => {
      window.__simulateStaleShell = false;
      const doc = document.getElementById("panel-frame").contentDocument;
      doc.getElementById("btn-stale-dismiss")?.click();
      doc.getElementById("btn-deck")?.click();
    })()`);
    await sleep(140);
    console.log("[pass] 4b. Stale-shell graceful banner verified (zero raw RPC error leak)");

    // 5. Real Mobile Portrait (390x844) Antigravity Shell: Dark & Light
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await cdp.evalInPage(`(() => {
      const doc = document.getElementById("panel-frame").contentDocument;
      doc.querySelector('[data-tab="overview"]').click();
      const input = doc.getElementById("remote-chat-input");
      if (input) {
        input.value = "查看当前构建进度并汇总";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      doc.getElementById("remote-chat-form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    })()`);
    await sleep(240);

    await cdp.evalInPage(`window.__switchTheme("dark")`);
    await cdp.evalInPage(`document.getElementById("panel-frame")?.contentDocument?.getElementById("toast")?.classList.remove("show")`);
    await sleep(220);
    const agyMobDark = await inspectFrame(true);
    assert.equal(agyMobDark.theme, "dark");
    assert.ok(agyMobDark.bodyFontSize >= 14, `mobile font size too small: ${agyMobDark.bodyFontSize}`);
    assert.deepEqual(agyMobDark.clipped, [], `clipped buttons in 390x844 agy dark: ${JSON.stringify(agyMobDark.clipped)}`);
    assert.deepEqual(agyMobDark.tooSmall, [], `tap targets < 44px in 390x844 agy dark: ${JSON.stringify(agyMobDark.tooSmall)}`);
    assert.equal(agyMobDark.horizOverflow, false, `horizontal overflow in 390x844 agy dark (${agyMobDark.scrollWidth} > ${agyMobDark.clientWidth})`);
    await cdp.screenshot(join(MOBILE_SHOTS_DIR, "03_agy_shell_mobile_dark.png"));
    console.log("[pass] 5a. Mobile 390x844 Agy Shell Dark:", JSON.stringify(agyMobDark));

    await cdp.evalInPage(`window.__switchTheme("light")`);
    await sleep(220);
    const agyMobLight = await inspectFrame(true);
    assert.equal(agyMobLight.theme, "light");
    assert.ok(agyMobLight.bodyFontSize >= 14, `mobile font size too small: ${agyMobLight.bodyFontSize}`);
    assert.deepEqual(agyMobLight.clipped, [], `clipped buttons in 390x844 agy light: ${JSON.stringify(agyMobLight.clipped)}`);
    assert.deepEqual(agyMobLight.tooSmall, [], `tap targets < 44px in 390x844 agy light: ${JSON.stringify(agyMobLight.tooSmall)}`);
    assert.equal(agyMobLight.horizOverflow, false, `horizontal overflow in 390x844 agy light (${agyMobLight.scrollWidth} > ${agyMobLight.clientWidth})`);
    await cdp.screenshot(join(MOBILE_SHOTS_DIR, "04_agy_shell_mobile_light.png"));
    console.log("[pass] 5b. Mobile 390x844 Agy Shell Light:", JSON.stringify(agyMobLight));

    // 6. Real Mobile Portrait (390x844) Standalone Core Daemon Console: Dark & Light
    if (existsSync(DAEMON_SERVER_SCRIPT)) {
      const daemonTmpRoot = mkdtempSync(join(tmpdir(), "exo-standalone-mobile-"));
      const daemonHome = join(daemonTmpRoot, "exo-home");
      const daemonWs = join(daemonTmpRoot, "workspace");
      mkdirSync(daemonHome, { recursive: true });
      mkdirSync(daemonWs, { recursive: true });
      const daemonMod = await import(pathToFileURL(DAEMON_SERVER_SCRIPT).href);
      let isolatedDaemon = null;
      try {
        isolatedDaemon = await daemonMod.startExoskeletonDaemon({
          host: "127.0.0.1",
          port: 0,
          homeDir: daemonHome,
          workspaceDir: daemonWs,
          legacyEndpointPath: null,
          registerSignalHandlers: false,
        });

        // Register realistic online hosts and 1 pending decision so mobile view exercises full unified controls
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
            capabilities: ["ui.embedPane", "mcp.tools"],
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

        const inspectStandalone = () => cdp.evalInPage(`(() => {
          const doc = document;
          const win = window;
          const theme = doc.documentElement.getAttribute("data-theme");
          const bodyFontSize = parseFloat(win.getComputedStyle(doc.body).fontSize || "0");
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
            if (r.height < 43.5) {
              tooSmall.push({ id: b.id || "", text: b.textContent.trim(), h: Math.round(r.height) });
            }
          }
          const horizOverflow = doc.documentElement.scrollWidth > doc.documentElement.clientWidth + 1;
          const hostOpts = [...(doc.getElementById("hostTargetSelect")?.options || [])].map((o) => o.value);
          const hasShellMindLink = [...doc.querySelectorAll('a[data-open-shellmind]')].some(
            (a) => (a.getAttribute("href") || "").startsWith("exo://pair") && a.textContent.includes("在本机 ShellMind 中打开并导入")
          );
          const approvalCount = doc.querySelectorAll('[data-mobile-approve="1"]').length;
          return {
            theme,
            bodyFontSize,
            buttonCount: controls.length,
            clipped,
            tooSmall,
            horizOverflow,
            scrollWidth: doc.documentElement.scrollWidth,
            clientWidth: doc.documentElement.clientWidth,
            hostOpts,
            hasShellMindLink,
            approvalCount,
          };
        })()`);

        // 6a. Standalone Mobile Portrait Dark (390x844)
        await cdp.send("Page.navigate", { url: `${isolatedDaemon.origin}/?mode=cockpit&theme=dark&sidebar=closed` });
        for (let i = 0; i < 40; i += 1) {
          await sleep(150);
          const ready = await cdp.evalInPage(`
            Boolean(
              document.getElementById("cockpitStream")?.classList.contains("active") &&
              (document.getElementById("hostTargetSelect")?.options?.length || 0) >= 2 &&
              document.getElementById("cockpitOpenShellMindLink")?.getAttribute("href")?.startsWith("exo://pair?")
            )
          `);
          if (ready) break;
        }
        await sleep(220);
        const stDark = await inspectStandalone();
        assert.equal(stDark.theme, "dark");
        assert.ok(stDark.bodyFontSize >= 14, `standalone mobile font size too small: ${stDark.bodyFontSize}`);
        assert.ok(stDark.hostOpts.includes("auto") && stDark.hostOpts.includes("dsh"), `unexpected host options: ${JSON.stringify(stDark.hostOpts)}`);
        assert.equal(stDark.hasShellMindLink, true, "standalone mobile view must render exo://pair ShellMind handoff link");
        assert.ok(stDark.approvalCount >= 2, `expected approval buttons, got ${stDark.approvalCount}`);
        assert.deepEqual(stDark.clipped, [], `clipped buttons in 390x844 standalone dark: ${JSON.stringify(stDark.clipped)}`);
        assert.deepEqual(stDark.tooSmall, [], `tap targets < 44px in 390x844 standalone dark: ${JSON.stringify(stDark.tooSmall)}`);
        assert.equal(stDark.horizOverflow, false, `horizontal overflow in 390x844 standalone dark (${stDark.scrollWidth} > ${stDark.clientWidth})`);
        await cdp.screenshot(join(MOBILE_SHOTS_DIR, "01_standalone_mobile_dark.png"));
        console.log("[pass] 6a. Mobile 390x844 Standalone Dark:", JSON.stringify(stDark));

        // 6b. Standalone Mobile Portrait Light (390x844)
        await cdp.send("Page.navigate", { url: `${isolatedDaemon.origin}/?mode=cockpit&theme=light&sidebar=closed` });
        for (let i = 0; i < 40; i += 1) {
          await sleep(150);
          const ready = await cdp.evalInPage(`
            Boolean(
              document.getElementById("cockpitStream")?.classList.contains("active") &&
              (document.getElementById("hostTargetSelect")?.options?.length || 0) >= 2 &&
              document.getElementById("cockpitOpenShellMindLink")?.getAttribute("href")?.startsWith("exo://pair?")
            )
          `);
          if (ready) break;
        }
        await sleep(220);
        const stLight = await inspectStandalone();
        assert.equal(stLight.theme, "light");
        assert.ok(stLight.bodyFontSize >= 14, `standalone mobile font size too small: ${stLight.bodyFontSize}`);
        assert.equal(stLight.hasShellMindLink, true, "standalone mobile light view must render exo://pair ShellMind handoff link");
        assert.deepEqual(stLight.clipped, [], `clipped buttons in 390x844 standalone light: ${JSON.stringify(stLight.clipped)}`);
        assert.deepEqual(stLight.tooSmall, [], `tap targets < 44px in 390x844 standalone light: ${JSON.stringify(stLight.tooSmall)}`);
        assert.equal(stLight.horizOverflow, false, `horizontal overflow in 390x844 standalone light (${stLight.scrollWidth} > ${stLight.clientWidth})`);
        await cdp.screenshot(join(MOBILE_SHOTS_DIR, "02_standalone_mobile_light.png"));
        console.log("[pass] 6b. Mobile 390x844 Standalone Light:", JSON.stringify(stLight));
      } finally {
        if (isolatedDaemon) await isolatedDaemon.close().catch(() => {});
        try { rmSync(daemonTmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    }

    assert.deepEqual(cdp.exceptions, [], `Uncaught pageerrors: ${JSON.stringify(cdp.exceptions)}`);
    assert.deepEqual(cdp.consoleErrors, [], `Console errors: ${JSON.stringify(cdp.consoleErrors)}`);
    console.log(`[pass] 7. Zero pageerrors, zero console errors. Mobile shots saved to: ${MOBILE_SHOTS_DIR}`);
  } finally {
    cdp?.close();
    try { chrome.kill(); } catch { /* ignore */ }
    await new Promise((r) => server.close(r));
    await sleep(250);
    try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

run().catch((err) => {
  console.error("UI VERIFY FAILED:", err);
  process.exit(1);
});
