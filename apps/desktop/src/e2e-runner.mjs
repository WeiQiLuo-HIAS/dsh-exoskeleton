/**
 * Controlled real-Electron black-box E2E verification runner (`apps/desktop/src/e2e-runner.mjs`).
 *
 * Loaded lazily ONLY when `EXO_DESKTOP_E2E_SCENARIO` is explicitly set.
 * Never fabricates data or bypasses real DOM clicks, real filesystem writes, or real HTTP loops.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { join, resolve } from "node:path";

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

function assertCond(cond, msg, assertions) {
  assertions.push({ ok: Boolean(cond), check: msg });
  if (!cond) {
    throw new Error(`断言失败：${msg}`);
  }
}

function requestLoopback(urlString, { method = "GET", timeoutMs = 4000 } = {}) {
  return new Promise((resolveReq, rejectReq) => {
    const u = new URL(urlString);
    const req = http.request(
      {
        hostname: u.hostname,
        port: Number(u.port) || 80,
        path: `${u.pathname}${u.search}`,
        method,
        headers: { accept: "application/json" },
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (c) => { raw += c; });
        res.on("end", () => {
          let data = null;
          try { data = raw.trim() ? JSON.parse(raw) : null; } catch { data = { raw }; }
          resolveReq({ ok: (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300, status: res.statusCode || 0, data });
        });
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      rejectReq(new Error(`loopback 请求超时: ${urlString}`));
    }, timeoutMs);
    timer.unref?.();
    req.on("error", (err) => {
      clearTimeout(timer);
      rejectReq(err);
    });
    req.on("close", () => clearTimeout(timer));
    req.end();
  });
}

function forceKillTree(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return;
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill.exe", ["/PID", String(n), "/T", "/F"], {
        stdio: "ignore",
        timeout: 3000,
        windowsHide: true,
      });
      return;
    } catch {
      // fallback
    }
  }
  try { process.kill(n, "SIGKILL"); } catch {}
}

function buildSanitizedNoNodePathEnv(fakeHome, fakeExoHome, installedModulePath) {
  const clean = {};
  for (const [k, v] of Object.entries(process.env)) {
    const low = k.toLowerCase();
    if (low === "path" || low === "dsh_home" || low === "electron_run_as_node") continue;
    if (low === "userprofile" || low === "home" || low === "appdata" || low === "localappdata") continue;
    if (low === "homedrive" || low === "homepath" || low === "exoskeleton_home" || low === "exoskeleton_runtime_file") continue;
    clean[k] = v;
  }
  clean.PATH = "";
  clean.USERPROFILE = fakeHome;
  clean.HOME = fakeHome;
  clean.APPDATA = join(fakeHome, "AppData", "Roaming");
  clean.LOCALAPPDATA = join(fakeHome, "AppData", "Local");
  clean.EXOSKELETON_HOME = fakeExoHome;
  clean.EXOSKELETON_RUNTIME_FILE = join(fakeExoHome, "runtime.json");
  clean.EXO_MOCK_DSH_MODULE = installedModulePath;
  clean.EXO_MOCK_DSH_EXO_HOME = fakeExoHome;
  if (process.platform === "win32" && /^[A-Za-z]:/.test(fakeHome)) {
    clean.HOMEDRIVE = fakeHome.slice(0, 2);
    clean.HOMEPATH = fakeHome.slice(2) || "\\";
  }
  return clean;
}

const MOCK_DSH_CHILD_SOURCE = `
import http from "node:http";
import { pathToFileURL } from "node:url";

const modulePath = process.env.EXO_MOCK_DSH_MODULE || "";
const exoHome = process.env.EXO_MOCK_DSH_EXO_HOME || "";
const receivedCommands = [];

const { createDshShellBridge } = await import(pathToFileURL(modulePath).href);

let bridge = null;

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  if (req.method === "GET" && urlPath === "/__stats") {
    res.statusCode = 200;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: true, receivedCommands }));
    return;
  }
  if (req.method === "POST" && urlPath === "/__shutdown") {
    res.statusCode = 200;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: true, shuttingDown: true }));
    setImmediate(async () => {
      try { if (bridge) await bridge.dispose(); } catch {}
      try { server.close(); } catch {}
      process.exit(0);
    });
    return;
  }
  if (req.method === "POST" && urlPath === "/api/workbench-v2/remote/command") {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      let body = {};
      try { body = raw.trim() ? JSON.parse(raw) : {}; } catch {}
      const text = String(body.text || "").trim();
      receivedCommands.push({
        at: new Date().toISOString(),
        path: urlPath,
        channel: body.channel || "",
        senderId: body.senderId || "",
        text,
      });
      console.log("[MOCK_DSH_CMD] " + JSON.stringify({ text }));
      const reply = "已收到你的请求：「" + text + "」。DeepSeek Harness 已通过本机外骨骼联通并读取离线论文去 AI 味儿教具，请直接粘贴要修改的段落，我会逐句改自然并列出删掉的套话。";
      res.statusCode = 200;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ ok: true, reply }));
    });
    return;
  }
  res.statusCode = 404;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.end(JSON.stringify({ ok: false, error: "not_found" }));
});

await new Promise((resolveListen, rejectListen) => {
  server.once("error", rejectListen);
  server.listen(0, "127.0.0.1", resolveListen);
});

const addr = server.address();
const port = typeof addr === "object" && addr ? addr.port : 0;
const callbackUrl = "http://127.0.0.1:" + port + "/api/workbench-v2/remote/command";

bridge = createDshShellBridge({
  homeDir: exoHome,
  callbackUrl,
});

const reg = await bridge.register();
console.log("[MOCK_DSH_READY] " + JSON.stringify({
  ok: Boolean(reg && reg.ok && reg.connected),
  port,
  callbackUrl,
  pid: process.pid,
  nodeExec: process.execPath,
  pathEnv: String(process.env.PATH || ""),
  modulePath,
  reg,
}));

if (!reg || !reg.ok || !reg.connected) {
  try { server.close(); } catch {}
  process.exit(2);
}

const onTerm = async () => {
  try { if (bridge) await bridge.dispose(); } catch {}
  try { server.close(); } catch {}
  process.exit(0);
};
process.on("SIGTERM", onTerm);
process.on("SIGINT", onTerm);
`;

async function spawnMockDshProcess({ packagedNodePath, fakeHome, fakeExoHome, installedModulePath }) {
  const scriptPath = join(fakeHome, "mock-dsh-host.mjs");
  writeFileSync(scriptPath, MOCK_DSH_CHILD_SOURCE, "utf8");
  const childEnv = buildSanitizedNoNodePathEnv(fakeHome, fakeExoHome, installedModulePath);
  const child = spawn(packagedNodePath, [scriptPath], {
    cwd: fakeHome,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let stdoutBuf = "";
  let stderrBuf = "";
  let readyPayload = null;
  let exited = false;
  let exitCode = null;

  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk) => {
    stdoutBuf += String(chunk);
    for (const line of stdoutBuf.split(/\r?\n/)) {
      const idx = line.indexOf("[MOCK_DSH_READY] ");
      if (idx >= 0 && !readyPayload) {
        try {
          readyPayload = JSON.parse(line.slice(idx + "[MOCK_DSH_READY] ".length));
        } catch {
          // wait for full line
        }
      }
    }
  });
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk) => {
    stderrBuf += String(chunk);
  });
  child.once("exit", (code) => {
    exited = true;
    exitCode = code;
  });

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (readyPayload) {
      return {
        child,
        ready: readyPayload,
        async getStats() {
          const r = await requestLoopback(`http://127.0.0.1:${readyPayload.port}/__stats`, { method: "GET" });
          return r.data;
        },
        async shutdown() {
          if (exited) return;
          try {
            await requestLoopback(`http://127.0.0.1:${readyPayload.port}/__shutdown`, { method: "POST", timeoutMs: 2500 });
          } catch {
            // fallback kill
          }
          const stopDeadline = Date.now() + 3000;
          while (!exited && Date.now() < stopDeadline) {
            await sleepMs(100);
          }
          if (!exited) {
            try { child.kill("SIGKILL"); } catch {}
            if (child.pid) forceKillTree(child.pid);
          }
        },
      };
    }
    if (exited) {
      throw new Error(`模拟 DSH 子进程提前退出 (code=${exitCode}):\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`);
    }
    await sleepMs(100);
  }

  try { child.kill("SIGKILL"); } catch {}
  if (child.pid) forceKillTree(child.pid);
  throw new Error(`等待模拟 DSH 子进程握手超时:\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`);
}

export async function runDesktopE2eScenario({
  scenario,
  captureDir,
  reportFile,
  fakeHome,
  app,
  BrowserWindow,
  screen,
  core,
  coreManager,
  isolation,
  appVersion,
  createMainWindow,
  openMainWindowFromShell,
  showPeekWindow,
  hidePeekWindow,
  getMainWindow,
  getPeekWindow,
  performGracefulShutdown,
}) {
  const outDir = resolve(captureDir);
  mkdirSync(outDir, { recursive: true });

  const assertions = [];
  const shots = [];
  const consoleErrors = [];
  const pageErrors = [];
  const preloadErrors = [];
  const crashes = [];
  const details = {};

  function attachObservers(win, tag) {
    win.webContents.on("console-message", (...args) => {
      let isError = false;
      let message = "";
      let sourceId = "";
      let line = 0;
      if (args.length === 1 && args[0] && typeof args[0] === "object") {
        const d = args[0];
        isError = d.level === "error" || d.level === 3;
        message = String(d.message || "");
        sourceId = String(d.sourceId || "");
        line = Number(d.lineNumber || 0);
      } else {
        const level = args[1];
        isError = level === "error" || level >= 3;
        message = String(args[2] || "");
        line = Number(args[3] || 0);
        sourceId = String(args[4] || "");
      }
      if (isError) consoleErrors.push({ tag, message, sourceId, line });
    });
    win.webContents.on("preload-error", (_e, p, err) => {
      preloadErrors.push({ tag, path: p, error: err instanceof Error ? err.message : String(err) });
    });
    win.webContents.on("render-process-gone", (_e, info) => {
      crashes.push({ tag, reason: info?.reason || "unknown", exitCode: info?.exitCode ?? null });
    });
  }

  function waitLoadFinish(win, timeoutMs = 15_000) {
    return new Promise((resolveWait, rejectWait) => {
      if (!win || win.isDestroyed()) { rejectWait(new Error("窗口已销毁")); return; }
      if (!win.webContents.isLoading()) { resolveWait(); return; }
      const onFinish = () => { clearTimeout(t); win.webContents.off("did-fail-load", onFail); resolveWait(); };
      const onFail = (_e, code, desc) => {
        if (code === -3) return;
        clearTimeout(t);
        win.webContents.off("did-finish-load", onFinish);
        rejectWait(new Error(`页面加载失败 (${code}): ${desc}`));
      };
      const t = setTimeout(() => {
        win.webContents.off("did-finish-load", onFinish);
        win.webContents.off("did-fail-load", onFail);
        rejectWait(new Error("等待页面加载超时"));
      }, timeoutMs);
      win.webContents.once("did-finish-load", onFinish);
      win.webContents.once("did-fail-load", onFail);
    });
  }

  async function installPageErrorHook(win) {
    await win.webContents.executeJavaScript(`(() => {
      if (window.__EXO_E2E_ERR_HOOKED__) return;
      window.__EXO_E2E_ERR_HOOKED__ = true;
      window.__EXO_E2E_PAGE_ERRORS__ = [];
      window.addEventListener("error", (ev) => {
        window.__EXO_E2E_PAGE_ERRORS__.push(String(ev.message || (ev.error && ev.error.message) || "unknown error"));
      });
      window.addEventListener("unhandledrejection", (ev) => {
        const r = ev.reason;
        window.__EXO_E2E_PAGE_ERRORS__.push(String((r && r.message) || r || "unhandledrejection"));
      });
    })();`).catch(() => {});
  }

  async function collectPageErrors(win, tag) {
    try {
      const list = await win.webContents.executeJavaScript("window.__EXO_E2E_PAGE_ERRORS__ || []");
      if (Array.isArray(list)) {
        for (const msg of list) pageErrors.push({ tag, message: String(msg) });
      }
    } catch {
      // ignore
    }
  }

  async function waitForCondition(win, jsExpr, timeoutMs = 10_000, pollMs = 120) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (win.isDestroyed()) return false;
      try {
        const ok = await win.webContents.executeJavaScript(`Boolean(${jsExpr})`);
        if (ok) return true;
      } catch {
        // retry
      }
      await sleepMs(pollMs);
    }
    return false;
  }

  async function captureShot(win, filename, tag) {
    await win.webContents.executeJavaScript(
      "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))",
    ).catch(() => {});
    await sleepMs(420);
    const img = await win.webContents.capturePage();
    const png = img.toPNG();
    const filePath = join(outDir, filename);
    writeFileSync(filePath, png);
    const size = img.getSize();
    shots.push({ tag, filename, path: filePath, bytes: png.byteLength, width: size.width, height: size.height });
    return filePath;
  }

  async function readDomSnapshot(win) {
    return win.webContents.executeJavaScript(`(() => {
      const isVisible = (el) => {
        if (!el) return false;
        const st = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return st.display !== "none" && st.visibility !== "hidden" && r.width > 0 && r.height > 0;
      };
      const dock = document.getElementById("composerDock");
      const dockSt = dock ? window.getComputedStyle(dock) : null;
      const dockRect = dock ? dock.getBoundingClientRect() : null;
      const dot = document.getElementById("hostStatusDot");
      const dotSt = dot ? window.getComputedStyle(dot) : null;
      const statusText = document.getElementById("hostStatusText");
      const plateau = document.getElementById("firstRunPlateau");
      const connectBtn = document.getElementById("desktopConnectAiBtn");
      const recheckBtn = document.getElementById("recheckLiveAiBtn");
      const agentCard = document.getElementById("desktopAgentPromptCard");
      const agentPrompt = document.getElementById("universalAgentPromptText");
      const kitsBtn = document.querySelector("[data-open-kits]");
      const customDirBtn = document.getElementById("toggleCustomDirBtn");
      const customDirPanel = document.getElementById("customDirPanel");
      const directBrainBtn = document.getElementById("toggleDirectBrainBtn");
      const directBrainPanel = document.getElementById("directBrainInlinePanel");
      const directBrainInput = document.getElementById("directBrainKeyInput");
      const streamMsgs = document.getElementById("streamMessages");
      return {
        isDesktopBridge: Boolean(window.__EXO_DESKTOP__ && window.__EXO_DESKTOP__.isDesktopApp),
        documentHidden: Boolean(document.hidden),
        bodyText: document.body ? String(document.body.innerText || "") : "",
        emptyKind: plateau ? String(plateau.getAttribute("data-empty-kind") || "") : "",
        hasPlateauAmberDot: Boolean(plateau && plateau.querySelector(".status-dot.amber")),
        composerDock: {
          exists: Boolean(dock),
          hiddenClass: Boolean(dock && dock.classList.contains("hidden")),
          display: dockSt ? dockSt.display : "",
          height: dockRect ? Math.round(dockRect.height) : 0,
          visible: isVisible(dock),
        },
        hostStatusDot: {
          exists: Boolean(dot),
          className: dot ? String(dot.className || "") : "",
          bgColor: dotSt ? dotSt.backgroundColor : "",
        },
        hostStatusText: statusText ? String(statusText.textContent || "").trim() : "",
        connectBtn: {
          exists: Boolean(connectBtn),
          visible: isVisible(connectBtn),
          text: connectBtn ? String(connectBtn.textContent || "").trim() : "",
        },
        recheckBtn: {
          exists: Boolean(recheckBtn),
          visible: isVisible(recheckBtn),
          text: recheckBtn ? String(recheckBtn.textContent || "").trim() : "",
        },
        agentCard: {
          exists: Boolean(agentCard),
          visible: isVisible(agentCard),
          text: agentCard ? String(agentCard.innerText || "") : "",
          promptText: agentPrompt ? String(agentPrompt.textContent || "") : "",
        },
        kitsBtn: {
          exists: Boolean(kitsBtn),
          visible: isVisible(kitsBtn),
          text: kitsBtn ? String(kitsBtn.textContent || "").trim() : "",
        },
        customDirBtn: {
          exists: Boolean(customDirBtn),
          visible: isVisible(customDirBtn),
          text: customDirBtn ? String(customDirBtn.textContent || "").trim() : "",
        },
        customDirPanelVisible: isVisible(customDirPanel),
        directBrainBtn: {
          exists: Boolean(directBrainBtn),
          visible: isVisible(directBrainBtn),
          text: directBrainBtn ? String(directBrainBtn.textContent || "").trim() : "",
        },
        directBrainPanelVisible: isVisible(directBrainPanel),
        directBrainInputVisible: isVisible(directBrainInput),
        streamText: streamMsgs ? String(streamMsgs.innerText || "") : "",
      };
    })();`);
  }

  let mWin = null;
  let occluderWin = null;
  let pWin = null;
  let mockDsh = null;
  let fatalError = "";

  const waitHostCond = async (fn, timeoutMs = 4000, pollMs = 40) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await fn()) return true;
      } catch {
        // retry
      }
      await sleepMs(pollMs);
    }
    return false;
  };

  try {
    assertCond(Boolean(isolation.isIsolated), "运行在严格隔离模式 (isolated=true)", assertions);
    assertCond(Boolean(core?.origin && core.origin.startsWith("http://127.0.0.1:")), `随包隔离核心启动在线 (${core?.origin})`, assertions);

    if (scenario === "peek-open-main-and-buttons") {
      // ===== 隔离真 Electron 实测：全按钮交互 + 遮挡窗/最小化/离屏/销毁重建 4 态实壳拉起 =====
      const initRes = await openMainWindowFromShell({
        url: `${core.origin}/?theme=light`,
        backgroundColor: "#f7f8fa",
        source: "e2e-init",
        hidePeek: false,
        forceActivate: true,
        waitUntilRevealed: true,
      });
      assertCond(Boolean(initRes?.ok && initRes.window), "初始主窗口通过 openMainWindowFromShell 拉起成功", assertions);
      mWin = initRes.window;
      attachObservers(mWin, "main-initial");
      await waitLoadFinish(mWin, 15_000);
      await installPageErrorHook(mWin);
      await sleepMs(260);
      assertCond(mWin.isVisible() && !mWin.isAlwaysOnTop(), "初始主窗口可见且临时置顶脉冲已自动恢复 false", assertions);

      // 创建真实遮挡窗口模拟全屏第三方软件压在 mainWindow 上方
      const wa = screen.getPrimaryDisplay().workArea;
      occluderWin = new BrowserWindow({
        x: wa.x,
        y: wa.y,
        width: wa.width,
        height: wa.height,
        frame: false,
        show: false,
        backgroundColor: "#111827",
        title: "模拟全屏遮挡应用",
      });
      await occluderWin.loadURL("data:text/html;charset=utf-8,%3Chtml%3E%3Cbody%20style%3D%22background%3A%23111827%3Bcolor%3A%23fff%3Bfont-family%3Asans-serif%3Bpadding%3A32px%22%3E%E6%A8%A1%E6%8B%9F%E5%85%A8%E5%B1%8F%E5%BA%94%E7%94%A8%3C%2Fbody%3E%3C%2Fhtml%3E");
      occluderWin.show();
      occluderWin.focus();
      const occFocused = await waitHostCond(() => !occluderWin.isDestroyed() && occluderWin.isFocused() && !mWin.isFocused(), 3000);
      assertCond(occFocused && mWin.isVisible() && !mWin.isMinimized(), "现场复现：主窗口已可见但被全屏遮挡窗压在底层失焦", assertions);

      // 弹出真实悬浮窗 peekWindow
      pWin = await showPeekWindow();
      assertCond(Boolean(pWin && !pWin.isDestroyed()), "悬浮窗 peekWindow 创建并弹出成功", assertions);
      attachObservers(pWin, "peek");
      await waitLoadFinish(pWin, 12_000);
      await installPageErrorHook(pWin);
      const peekReady = await waitForCondition(
        pWin,
        `Boolean(document.getElementById("openMainBtn") && document.getElementById("hintPhoneBtn") && document.getElementById("hintHabitBtn") && document.getElementById("stopBtn") && window.__EXO_DESKTOP__)`,
        8000,
      );
      assertCond(peekReady, "悬浮窗完整渲染所有交互按钮且注入 __EXO_DESKTOP__", assertions);

      // 1) 真点击「记住一条习惯」
      await pWin.webContents.executeJavaScript(`(() => { document.getElementById("hintHabitBtn").click(); })();`);
      const habitState = await pWin.webContents.executeJavaScript(`(() => {
        const el = document.getElementById("msgInput");
        return { value: el.value, focused: document.activeElement === el, selStart: el.selectionStart, selEnd: el.selectionEnd };
      })();`);
      assertCond(
        habitState.value === "帮我记住一条习惯：" && habitState.focused && habitState.selStart === habitState.value.length,
        `点击「记住一条习惯」自动填入前缀并把光标聚焦在末尾 (${JSON.stringify(habitState)})`,
        assertions,
      );
      await pWin.webContents.executeJavaScript(`(() => { document.getElementById("msgInput").value = ""; })();`);

      // 2) 真点击「连手机」
      await pWin.webContents.executeJavaScript(`(() => { document.getElementById("hintPhoneBtn").click(); })();`);
      const phoneReplied = await waitForCondition(
        pWin,
        `(() => {
          const txt = document.getElementById("feed")?.innerText || "";
          return txt.includes("ShellMind") && Boolean(document.querySelector("#feed .btn-pri"));
        })()`,
        6000,
      );
      assertCond(phoneReplied, "点击「连手机」在悬浮窗内给出真实配对指引与复制按钮（无静默吞错）", assertions);
      await pWin.webContents.executeJavaScript(`(() => { const b = document.querySelector("#feed .btn-pri"); if (b) b.click(); })();`);
      const copiedOk = await waitForCondition(
        pWin,
        `(document.querySelector("#feed .btn-pri")?.textContent || "").includes("已复制")`,
        2000,
      );
      assertCond(copiedOk, "点击配对卡片「复制」按钮成功写入剪贴板并切换为「已复制」", assertions);

      // 3) 真点击「停下」
      await pWin.webContents.executeJavaScript(`(() => { document.getElementById("stopBtn").click(); })();`);
      const stopReplied = await waitForCondition(
        pWin,
        `(document.getElementById("feed")?.innerText || "").includes("已暂停自动执行")`,
        6000,
      );
      assertCond(stopReplied, "点击「停下」获得后端确认并提示「已暂停自动执行」", assertions);
      const safetyAfterStop = await coreManager.fetchCoreJson("/api/exoskeleton/safety/status", { timeoutMs: 3000 });
      assertCond(safetyAfterStop?.ok && safetyAfterStop.data?.halted === true, "核心安全状态真实切换为 halted=true", assertions);
      await coreManager.fetchCoreJson("/api/exoskeleton/safety/resume", {
        method: "POST",
        body: { actor: "e2e-cleanup" },
        timeoutMs: 3000,
      });

      // 4) 验证添加附件 blur 锁与真实文本附件拖入/移除
      const blurLockRes = await pWin.webContents.executeJavaScript(`(async () => {
        const a = await window.__EXO_DESKTOP__.setPeekBlurLocked(true);
        const b = await window.__EXO_DESKTOP__.setPeekBlurLocked(false);
        return { locked: a?.locked, unlocked: b?.locked };
      })();`);
      assertCond(blurLockRes.locked === true && blurLockRes.unlocked === false, "添加附件 blur 锁 IPC 开关生效", assertions);
      pWin.webContents.send("exo:peek-drop", {
        kind: "drop",
        files: [{ name: "note.txt", type: "text/plain", size: 12, content: "测试附件正文" }],
      });
      const attShown = await waitForCondition(
        pWin,
        `(document.getElementById("attachmentSummary")?.textContent || "").includes("1 件附件已读取") && document.querySelectorAll("#attBar .att-chip").length === 1`,
        4000,
      );
      assertCond(attShown, "悬浮窗附件投递正常渲染芯片与已读计数", assertions);
      await pWin.webContents.executeJavaScript(`(() => { document.querySelector("#attBar .att-chip button")?.click(); })();`);
      const attCleared = await waitForCondition(
        pWin,
        `document.querySelectorAll("#attBar .att-chip").length === 0`,
        2000,
      );
      assertCond(attCleared, "点击附件移除按钮可清空附件", assertions);

      // 5) 核心场景 A：主窗口被全屏遮挡窗压在底层时，真点击悬浮窗「打开完整窗口」
      occluderWin.show();
      occluderWin.focus();
      await sleepMs(100);
      await showPeekWindow();
      await waitHostCond(() => pWin.isVisible() && pWin.isFocused(), 2500);
      await pWin.webContents.executeJavaScript(`(() => { document.getElementById("openMainBtn").click(); })();`);
      const pulledAboveOccluder = await waitHostCond(
        () => !mWin.isDestroyed() && mWin.isVisible() && !mWin.isMinimized() && mWin.isFocused() && !pWin.isVisible(),
        3500,
      );
      assertCond(pulledAboveOccluder, "场景 A（压在全屏遮挡窗底下）：真点击「打开完整窗口」后主窗口拉起并获焦、悬浮窗自动收回", assertions);
      await sleepMs(260);
      assertCond(!mWin.isAlwaysOnTop(), "场景 A：临时 alwaysOnTop 脉冲在 ~120ms 后自动恢复 false，不常驻遮挡其他软件", assertions);

      // 6) 核心场景 B：主窗口最小化时，从悬浮窗真点击「打开完整窗口」
      mWin.minimize();
      const minimized = await waitHostCond(() => mWin.isMinimized(), 2500);
      assertCond(minimized, "场景 B 前置：主窗口已最小化", assertions);
      await showPeekWindow();
      await waitHostCond(() => pWin.isVisible() && pWin.isFocused(), 2500);
      await pWin.webContents.executeJavaScript(`(() => { document.getElementById("openMainBtn").click(); })();`);
      const restoredFromMin = await waitHostCond(
        () => !mWin.isDestroyed() && !mWin.isMinimized() && mWin.isVisible() && mWin.isFocused() && !pWin.isVisible(),
        3500,
      );
      assertCond(restoredFromMin, "场景 B（最小化态）：真点击「打开完整窗口」后自动还原并置前获焦", assertions);
      await sleepMs(260);
      assertCond(!mWin.isAlwaysOnTop(), "场景 B：alwaysOnTop 恢复 false", assertions);

      // 7) 核心场景 C：主窗口离屏坐标时，从悬浮窗真点击「打开完整窗口」
      if (mWin.isMaximized()) mWin.unmaximize();
      mWin.setBounds({ x: -6000, y: -6000, width: 1000, height: 700 });
      await sleepMs(80);
      await showPeekWindow();
      await waitHostCond(() => pWin.isVisible() && pWin.isFocused(), 2500);
      await pWin.webContents.executeJavaScript(`(() => { document.getElementById("openMainBtn").click(); })();`);
      const recenteredOk = await waitHostCond(() => {
        if (mWin.isDestroyed() || !mWin.isVisible() || !mWin.isFocused() || pWin.isVisible()) return false;
        const b = mWin.getBounds();
        return b.x >= wa.x - 20 && b.y >= wa.y - 20 && b.x < wa.x + wa.width && b.y < wa.y + wa.height;
      }, 3500);
      const afterBounds = mWin.getBounds();
      assertCond(recenteredOk, `场景 C（离屏坐标态）：自动迁回主屏可见区域并置前获焦 (${JSON.stringify(afterBounds)})`, assertions);
      await sleepMs(260);
      assertCond(!mWin.isAlwaysOnTop(), "场景 C：alwaysOnTop 恢复 false", assertions);

      // 8) 核心场景 D：主窗口已关闭销毁（模拟关到托盘释放渲染进程），压着遮挡窗从悬浮窗真点击「打开完整窗口」
      await collectPageErrors(mWin, "main-initial");
      mWin.destroy();
      const destroyedOk = await waitHostCond(() => !getMainWindow(), 2500);
      assertCond(destroyedOk, "场景 D 前置：旧主窗口已销毁（模拟关到托盘）", assertions);
      occluderWin.show();
      occluderWin.focus();
      await sleepMs(100);
      await showPeekWindow();
      await waitHostCond(() => pWin.isVisible() && pWin.isFocused(), 2500);
      await pWin.webContents.executeJavaScript(`(() => { document.getElementById("openMainBtn").click(); })();`);
      const recreatedOk = await waitHostCond(() => {
        const nw = getMainWindow();
        return Boolean(nw && !nw.isDestroyed() && nw.isVisible() && nw.isFocused() && !pWin.isVisible());
      }, 5000);
      mWin = getMainWindow();
      assertCond(recreatedOk && Boolean(mWin), "场景 D（关闭销毁后新建态）：真点击「打开完整窗口」后新建主窗口自动顶到遮挡窗上方获焦、浮窗收回", assertions);
      attachObservers(mWin, "main-recreated");
      await waitLoadFinish(mWin, 12_000);
      await installPageErrorHook(mWin);
      await sleepMs(260);
      assertCond(!mWin.isAlwaysOnTop(), "场景 D：新建主窗口 alwaysOnTop 恢复 false", assertions);

      await collectPageErrors(pWin, "peek");
      await collectPageErrors(mWin, "main-recreated");
      details.peekOpenMain = {
        recenteredBounds: afterBounds,
        finalMainVisible: mWin.isVisible(),
        finalMainFocused: mWin.isFocused(),
        finalMainAlwaysOnTop: mWin.isAlwaysOnTop(),
        finalPeekVisible: pWin.isVisible(),
      };
    } else {
      mWin = createMainWindow({
        url: `${core.origin}/?theme=light`,
        backgroundColor: "#f7f8fa",
      });
      attachObservers(mWin, scenario);
      await waitLoadFinish(mWin, 15_000);
      await installPageErrorHook(mWin);
      mWin.showInactive();
      await sleepMs(500);

      if (scenario === "dsh-3act") {
      // ===== 第 1 幕：模拟已装 DSH 但未装外骨骼（含假旧残留 config.json）=====
      const s1Ready = await waitForCondition(
        mWin,
        `document.querySelector('#firstRunPlateau[data-empty-kind="desktop-discover"]') && document.getElementById("desktopConnectAiBtn")`,
        12_000,
      );
      assertCond(s1Ready, "S1 首屏完成探测并进入 DSH 待安装态 (desktop-discover)", assertions);
      await sleepMs(350);

      const snap1 = await readDomSnapshot(mWin);
      details.s1 = {
        emptyKind: snap1.emptyKind,
        hostStatusDot: snap1.hostStatusDot,
        hostStatusText: snap1.hostStatusText,
        composerDock: snap1.composerDock,
        connectBtn: snap1.connectBtn,
        kitsBtn: snap1.kitsBtn,
        agentPromptSnippet: snap1.agentCard.promptText.slice(0, 360),
      };

      const legacyCfgPath = join(fakeHome, ".dsh", "workbench-v2", "config.json");
      assertCond(existsSync(legacyCfgPath), "S1 假旧残留 .dsh/workbench-v2/config.json 确实存在且未触发误判", assertions);
      assertCond(snap1.isDesktopBridge, "S1 已注入原生桌面桥 __EXO_DESKTOP__", assertions);
      assertCond(!snap1.bodyText.includes("已经连好"), "S1 页面正文绝不包含「已经连好」", assertions);
      assertCond(
        snap1.composerDock.exists && snap1.composerDock.hiddenClass && snap1.composerDock.display === "none" && snap1.composerDock.height === 0,
        "S1 底部 #composerDock 物理隐藏",
        assertions,
      );
      assertCond(
        /\b(muted|amber|red)\b/.test(snap1.hostStatusDot.className) && !snap1.hostStatusText.includes("已连上"),
        `S1 左下角非绿灯 (${snap1.hostStatusDot.className} / ${snap1.hostStatusText})`,
        assertions,
      );
      assertCond(snap1.bodyText.includes("DeepSeek Harness (DSH)"), "S1 页面清晰显示 DeepSeek Harness (DSH)", assertions);
      assertCond(
        snap1.connectBtn.exists && snap1.connectBtn.visible && snap1.connectBtn.text.includes("一键装进") && snap1.connectBtn.text.includes("DeepSeek Harness (DSH)"),
        `S1 一键安装按钮可见 (${snap1.connectBtn.text})`,
        assertions,
      );
      assertCond(
        snap1.agentCard.exists
          && snap1.agentCard.visible
          && snap1.agentCard.promptText.includes(core.origin)
          && snap1.agentCard.promptText.includes("AGENTS.md")
          && snap1.agentCard.promptText.includes("ADAPTER_KIT.md")
          && !snap1.agentCard.promptText.includes("https://github.com")
          && !snap1.bodyText.includes("https://github.com"),
        "S1 万能 AI 口令含本机 origin 与本地 AGENTS.md / ADAPTER_KIT.md 路径且不含 github.com",
        assertions,
      );
      assertCond(
        snap1.kitsBtn.exists && snap1.kitsBtn.visible && snap1.kitsBtn.text.includes("免联网打开内置教具"),
        "S1 显示「免联网打开内置教具」入口",
        assertions,
      );

      await captureShot(mWin, "S1_fresh_dsh_uninstalled.png", "S1_fresh_dsh_uninstalled");

      // ===== 第 2 幕：真实 DOM .click() 点击「一键装进 DeepSeek Harness (DSH)」=====
      await mWin.webContents.executeJavaScript(`(() => {
        const btn = document.getElementById("desktopConnectAiBtn");
        if (!btn) throw new Error("找不到 #desktopConnectAiBtn");
        btn.click();
      })();`);

      const s2Ready = await waitForCondition(
        mWin,
        `document.querySelector('#firstRunPlateau[data-empty-kind="desktop-pending-restart"]') && document.getElementById("recheckLiveAiBtn")`,
        12_000,
      );
      assertCond(s2Ready, "S2 真实点击后自动进入琥珀色等重启态 (desktop-pending-restart)", assertions);
      await sleepMs(400);

      // 磁盘真实写入断言
      const profileDir = join(fakeHome, ".dsh", "profiles", "desktop");
      const profileEntries = readdirSync(profileDir);
      const backupFiles = profileEntries.filter((f) => /^package\.json\.exo-backup-.*\.json$/.test(f));
      assertCond(backupFiles.length >= 1, `S2 磁盘生成了原配置备份 (${backupFiles.join(", ")})`, assertions);

      const updatedPkg = JSON.parse(readFileSync(join(profileDir, "package.json"), "utf8"));
      const bundles = updatedPkg?.dsh?.profile?.bundles;
      assertCond(
        updatedPkg?.dependencies?.["@deepseek-ai/dsh-base"] === "1.0.0"
          && typeof updatedPkg?.dependencies?.["dsh-exoskeleton"] === "string"
          && updatedPkg.dependencies["dsh-exoskeleton"].startsWith("link:")
          && Array.isArray(bundles)
          && bundles.includes("@deepseek-ai/dsh-base")
          && bundles.includes("dsh-exoskeleton"),
        "S2 package.json 保留原有 @deepseek-ai/dsh-base 并新增 dsh-exoskeleton 依赖与 bundle",
        assertions,
      );

      const linkedModDir = join(profileDir, "node_modules", "dsh-exoskeleton");
      const requiredLinkedFiles = ["cordis.patch.yml", join("loader", "index.js"), join("dist", "kernel.mjs"), "AGENTS.md"];
      for (const rel of requiredLinkedFiles) {
        const p = join(linkedModDir, rel);
        const readable = existsSync(p) && readFileSync(p).byteLength > 0;
        assertCond(readable, `S2 node_modules/dsh-exoskeleton/${rel.replace(/\\/g, "/")} 联接可读且非空`, assertions);
      }

      const snap2 = await readDomSnapshot(mWin);
      details.s2 = {
        emptyKind: snap2.emptyKind,
        backupFiles,
        dshDep: updatedPkg?.dependencies?.["dsh-exoskeleton"],
        bundles,
        hostStatusDot: snap2.hostStatusDot,
        hostStatusText: snap2.hostStatusText,
        composerDock: snap2.composerDock,
        recheckBtn: snap2.recheckBtn,
      };

      assertCond(!snap2.bodyText.includes("已经连好"), "S2 页面正文依然绝不包含「已经连好」", assertions);
      assertCond(snap2.hasPlateauAmberDot && snap2.bodyText.includes("重启一次"), "S2 主卡片显示琥珀色等重启提示（「重启一次」）", assertions);
      assertCond(
        snap2.recheckBtn.exists && snap2.recheckBtn.visible && snap2.recheckBtn.text.includes("我重启好了，重新检查"),
        `S2 显示「我重启好了，重新检查」按钮 (${snap2.recheckBtn.text})`,
        assertions,
      );
      assertCond(
        /\bamber\b/.test(snap2.hostStatusDot.className) && snap2.hostStatusText.includes("等待") && !snap2.hostStatusText.includes("已连上"),
        `S2 左下角为琥珀色等待重启 (${snap2.hostStatusDot.className} / ${snap2.hostStatusText})`,
        assertions,
      );
      assertCond(
        snap2.composerDock.exists && snap2.composerDock.hiddenClass && snap2.composerDock.display === "none" && snap2.composerDock.height === 0,
        "S2 底部假输入框 #composerDock 依然物理隐藏",
        assertions,
      );

      await captureShot(mWin, "S2_after_install_dsh_pending_restart.png", "S2_after_install_dsh_pending_restart");

      // ===== 第 3 幕：清空全局 PATH，用随包 node.exe 导入已安装的 DSH 插件并握手上线 + 真实对话 =====
      const packagedNodePath = app.isPackaged
        ? join(process.resourcesPath, "runtime", process.platform === "win32" ? "node.exe" : "node")
        : core.nodeBinary;
      assertCond(existsSync(packagedNodePath), `S3 成品随包 node.exe 存在 (${packagedNodePath})`, assertions);

      const installedDshBridgeEntry = join(linkedModDir, "shells", "dsh", "index.mjs");
      assertCond(existsSync(installedDshBridgeEntry), `S3 已装入的 shells/dsh/index.mjs 存在 (${installedDshBridgeEntry})`, assertions);

      mockDsh = await spawnMockDshProcess({
        packagedNodePath,
        fakeHome,
        fakeExoHome: isolation.exoHome,
        installedModulePath: installedDshBridgeEntry,
      });
      assertCond(mockDsh.ready.ok === true, "S3 模拟 DSH 子进程通过 createDshShellBridge 握手注册成功", assertions);
      assertCond(mockDsh.ready.pathEnv === "", "S3 模拟 DSH 子进程已彻底清空全局 PATH (PATH=\"\")", assertions);
      assertCond(
        resolve(mockDsh.ready.nodeExec).toLowerCase() === resolve(packagedNodePath).toLowerCase(),
        `S3 模拟 DSH 子进程确由随包 node.exe 运行 (${mockDsh.ready.nodeExec})`,
        assertions,
      );

      const handshakeAt = Date.now();
      const autoGreen = await waitForCondition(
        mWin,
        `(() => {
          const dot = document.getElementById("hostStatusDot");
          const txt = (document.getElementById("hostStatusText")?.textContent || "").trim();
          const dock = document.getElementById("composerDock");
          const dockSt = dock ? window.getComputedStyle(dock) : null;
          const dockRect = dock ? dock.getBoundingClientRect() : null;
          const isGreenDot = Boolean(dot && dot.className.trim() === "status-dot");
          const isDockVisible = Boolean(dock && !dock.classList.contains("hidden") && dockSt && dockSt.display !== "none" && dockRect && dockRect.height > 20);
          return isGreenDot && txt.includes("DeepSeek Harness") && txt.includes("已连上") && isDockVisible;
        })()`,
        6000,
        100,
      );
      const autoDetectMs = Date.now() - handshakeAt;
      assertCond(autoGreen && autoDetectMs <= 6000, `S3 无需手工刷新，${autoDetectMs}ms 内自动感应切到绿灯态并亮出输入框 (<= 6000ms)`, assertions);

      const snap3PreChat = await readDomSnapshot(mWin);
      assertCond(
        snap3PreChat.hostStatusDot.className.trim() === "status-dot"
          && snap3PreChat.hostStatusText.includes("DeepSeek Harness")
          && snap3PreChat.composerDock.visible,
        `S3 绿灯与输入框状态核验通过 (${snap3PreChat.hostStatusText}, bg=${snap3PreChat.hostStatusDot.bgColor})`,
        assertions,
      );

      // 在底部 #desktopInput 真实输入并点击发送
      const testPrompt = "帮我检查一段论文的 AI 味儿";
      await mWin.webContents.executeJavaScript(`(() => {
        const input = document.getElementById("desktopInput");
        const btn = document.getElementById("sendBtn");
        if (!input || !btn) throw new Error("找不到 #desktopInput 或 #sendBtn");
        input.focus();
        input.value = ${JSON.stringify(testPrompt)};
        input.dispatchEvent(new Event("input", { bubbles: true }));
        btn.click();
      })();`);

      const chatReplied = await waitForCondition(
        mWin,
        `(() => {
          const txt = document.getElementById("streamMessages")?.innerText || "";
          return txt.includes(${JSON.stringify(testPrompt)}) && txt.includes("DeepSeek Harness 已通过本机外骨骼联通并读取离线论文去 AI 味儿教具");
        })()`,
        10_000,
        120,
      );
      assertCond(chatReplied, "S3 真实消息转发到模拟 DSH 并收回真实回复渲染在对话气泡中", assertions);

      const dshStats = await mockDsh.getStats();
      assertCond(
        Array.isArray(dshStats?.receivedCommands)
          && dshStats.receivedCommands.length === 1
          && dshStats.receivedCommands[0].text === testPrompt,
        `S3 模拟 DSH 后端确收 1 条真实指令 (${JSON.stringify(dshStats?.receivedCommands || [])})`,
        assertions,
      );

      const snap3Post = await readDomSnapshot(mWin);
      details.s3 = {
        packagedNodePath,
        mockDshPid: mockDsh.ready.pid,
        mockDshPort: mockDsh.ready.port,
        autoDetectMs,
        hostStatusDot: snap3Post.hostStatusDot,
        hostStatusText: snap3Post.hostStatusText,
        composerDock: snap3Post.composerDock,
        receivedCommands: dshStats?.receivedCommands || [],
      };

      await captureShot(mWin, "S3_dsh_live_green_and_real_chat.png", "S3_dsh_live_green_and_real_chat");
    } else if (scenario === "empty-machine") {
      // ===== 第 4 幕：模拟纯裸机（无 DSH / 无 Antigravity / 无其他 AI 软件）=====
      const s4Ready = await waitForCondition(
        mWin,
        `document.querySelector('#firstRunPlateau[data-empty-kind="desktop-agent-handoff"]') && document.getElementById("desktopAgentPromptCard")`,
        12_000,
      );
      assertCond(s4Ready, "S4 裸机首屏自动进入万能 AI 引导态 (desktop-agent-handoff)", assertions);
      await sleepMs(350);

      const snap4 = await readDomSnapshot(mWin);
      details.s4 = {
        emptyKind: snap4.emptyKind,
        hostStatusDot: snap4.hostStatusDot,
        hostStatusText: snap4.hostStatusText,
        composerDock: snap4.composerDock,
        kitsBtn: snap4.kitsBtn,
        customDirBtn: snap4.customDirBtn,
        customDirPanelVisible: snap4.customDirPanelVisible,
        directBrainBtn: snap4.directBrainBtn,
        directBrainPanelVisible: snap4.directBrainPanelVisible,
        directBrainInputVisible: snap4.directBrainInputVisible,
        agentPromptSnippet: snap4.agentCard.promptText.slice(0, 360),
      };

      assertCond(snap4.isDesktopBridge, "S4 已注入原生桌面桥 __EXO_DESKTOP__", assertions);
      assertCond(!snap4.bodyText.includes("已经连好"), "S4 页面正文绝不包含「已经连好」", assertions);
      assertCond(
        snap4.composerDock.exists && snap4.composerDock.hiddenClass && snap4.composerDock.display === "none" && snap4.composerDock.height === 0,
        "S4 底部 #composerDock 物理隐藏",
        assertions,
      );
      assertCond(
        /\bmuted\b/.test(snap4.hostStatusDot.className) && !snap4.hostStatusText.includes("已连上"),
        `S4 左下角为未连接灰灯 (${snap4.hostStatusDot.className} / ${snap4.hostStatusText})`,
        assertions,
      );
      assertCond(
        snap4.agentCard.exists
          && snap4.agentCard.visible
          && snap4.agentCard.text.includes("把这句话直接发给你的 AI")
          && snap4.agentCard.promptText.includes(core.origin)
          && snap4.agentCard.promptText.includes("AGENTS.md")
          && snap4.agentCard.promptText.includes("ADAPTER_KIT.md")
          && !snap4.agentCard.promptText.includes("https://github.com")
          && !snap4.bodyText.includes("https://github.com"),
        "S4 第一眼醒目呈现「把这句话直接发给你的 AI」万能口令（含本机接入口与离线教具路径，不含 github.com）",
        assertions,
      );
      assertCond(
        snap4.kitsBtn.exists && snap4.kitsBtn.visible && snap4.kitsBtn.text.includes("免联网打开内置教具"),
        "S4 显示「免联网打开内置教具」入口",
        assertions,
      );
      assertCond(
        snap4.customDirBtn.exists && snap4.customDirBtn.visible && snap4.customDirBtn.text.includes("手动指定目录") && !snap4.customDirPanelVisible,
        "S4 显示「手动指定目录」入口且表单默认折叠",
        assertions,
      );
      assertCond(
        snap4.directBrainBtn.exists
          && snap4.directBrainBtn.visible
          && snap4.directBrainBtn.text.includes("粘贴接入密码")
          && !snap4.directBrainPanelVisible
          && !snap4.directBrainInputVisible,
        "S4 「粘贴接入密码」入口温和次级且默认折叠，不逼迫用户填 Key",
        assertions,
      );

      await captureShot(mWin, "S4_empty_machine_universal_guide.png", "S4_empty_machine_universal_guide");
      } else {
        throw new Error(`未知的 E2E 场景: ${scenario}`);
      }

      await collectPageErrors(mWin, scenario);
    }
  } catch (err) {
    fatalError = err instanceof Error ? err.stack || err.message : String(err);
  } finally {
    if (mockDsh) {
      await mockDsh.shutdown().catch(() => {});
      mockDsh = null;
    }
    for (const w of [occluderWin, pWin, mWin]) {
      if (w && !w.isDestroyed()) {
        try { w.hide(); } catch {}
        try { w.destroy(); } catch {}
      }
    }
  }

  const expectedShots = scenario === "dsh-3act" ? 3 : (scenario === "peek-open-main-and-buttons" ? 0 : 1);
  const ok = Boolean(
    !fatalError
      && assertions.length > 0
      && assertions.every((a) => a.ok)
      && shots.length === expectedShots
      && shots.every((s) => s.bytes > 5000)
      && consoleErrors.length === 0
      && pageErrors.length === 0
      && preloadErrors.length === 0
      && crashes.length === 0,
  );

  const report = {
    ok,
    scenario,
    isPackaged: Boolean(app.isPackaged),
    electronVersion: process.versions.electron,
    appVersion,
    resourcesPath: process.resourcesPath || "",
    isolated: isolation.isIsolated,
    exoHome: isolation.exoHome,
    fakeHome,
    coreOrigin: core?.origin || "",
    coreNodeBinary: core?.nodeBinary || "",
    coreDaemonScript: core?.daemonScript || "",
    coreReused: Boolean(core?.reused),
    assertions,
    shots,
    details,
    consoleErrors,
    pageErrors,
    preloadErrors,
    crashes,
    ...(fatalError ? { fatalError } : {}),
  };

  if (reportFile) {
    try {
      mkdirSync(resolve(reportFile, ".."), { recursive: true });
      writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    } catch {
      // ignore
    }
  }
  console.log(`[EXO_DESKTOP_E2E] ${JSON.stringify(report)}`);
  performGracefulShutdown(ok ? 0 : 1);
}
