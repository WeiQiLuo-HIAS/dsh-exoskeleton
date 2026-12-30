/**
 * Exoskeleton Desktop Shell main process (`apps/desktop/src/main.mjs`).
 *
 * Native Electron 35+ shell providing:
 *  - Single-instance lock & managed single-instance Core Daemon reuse/spawn
 *  - Frameless Mica/translucent Main Window (hides cleanly on close-to-tray, preserving renderer state)
 *  - Translucent draggable right-edge floating tab (click or drag-in to peek)
 *  - Frameless translucent Peek Window (`Alt+Space` / blur & Esc auto-hide)
 *  - Bottom-right Corner Decision popup (adaptive 6s visible / 15s hidden polling, auto-hide when resolved)
 *  - 4-state live System Tray icon (idle / busy / pending / stopped) with 4-item menu
 *  - Packaged-only auto-launch setting & SHA-256 verified GitHub Releases update check
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  powerMonitor,
  screen,
  shell,
  Tray,
} from "electron";
import { createCoreManager, resolveDesktopIsolation } from "./core-manager.mjs";
import { renderAppIconPng } from "./icons.mjs";
import { createDesktopSettingsStore, normalizeShortcut } from "./settings-store.mjs";
import { checkForDesktopUpdate } from "./updater.mjs";
import { createDecisionIslandManager } from "./decision-island-manager.mjs";
import { createMainWindowLifecycle, resolveMainWindowCloseBehavior } from "./window-lifecycle.mjs";

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(SRC_DIR, "..");
const PRELOAD_PATH = join(SRC_DIR, "preload.mjs");
const EDGE_TAB_PRELOAD_PATH = join(SRC_DIR, "edge-tab-preload.mjs");
const EDGE_TAB_HTML_PATH = join(SRC_DIR, "edge-tab.html");

function readDesktopVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(DESKTOP_ROOT, "package.json"), "utf8"));
    return typeof pkg?.version === "string" && pkg.version.trim() ? pkg.version.trim() : "0.7.0";
  } catch {
    return "0.7.0";
  }
}

const APP_VERSION = readDesktopVersion();
const IS_SMOKE_MODE = process.env.EXO_DESKTOP_SMOKE === "1" || process.argv.includes("--smoke");
const E2E_SCENARIO = typeof process.env.EXO_DESKTOP_E2E_SCENARIO === "string"
  ? process.env.EXO_DESKTOP_E2E_SCENARIO.trim()
  : "";
const IS_E2E_MODE = Boolean(E2E_SCENARIO);
const IS_INTERACTIVE_E2E_MODE = E2E_SCENARIO === "peek-open-main-and-buttons";
const CAPTURE_DIR = typeof process.env.EXO_DESKTOP_CAPTURE_DIR === "string"
  ? process.env.EXO_DESKTOP_CAPTURE_DIR.trim()
  : "";
const IS_CAPTURE_MODE = Boolean(CAPTURE_DIR) && !IS_E2E_MODE;
const HAS_ISOLATED_ARG = process.argv.includes("--isolated");
const isolation = resolveDesktopIsolation(
  { isolated: HAS_ISOLATED_ARG || IS_SMOKE_MODE || IS_CAPTURE_MODE || IS_E2E_MODE },
  process.env,
);

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(["http:", "https:", "exo:"]);
const MAIN_WIDTH = 1180;
const MAIN_HEIGHT = 780;
const MAIN_MIN_WIDTH = 440;
const MAIN_MIN_HEIGHT = 620;
const EDGE_TAB_WIDTH = 22;
const EDGE_TAB_HEIGHT = 86;
const PEEK_WIDTH = 420;
const PEEK_HEIGHT = 540;
const CORNER_WIDTH = 370;
const CORNER_HEIGHT = 230;
const POLL_INTERVAL_VISIBLE_MS = 6000;
const POLL_INTERVAL_HIDDEN_MS = 15000;
const POLL_IMMEDIATE_MIN_GAP_MS = 800;
const PEEK_BLUR_LOCK_MAX_MS = 60_000;

function isSafeExternalUrl(raw) {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return false;
  try {
    const u = new URL(s);
    return ALLOWED_EXTERNAL_PROTOCOLS.has(u.protocol.toLowerCase());
  } catch {
    return false;
  }
}

function getThemeName() {
  return nativeTheme.shouldUseDarkColors ? "dark" : "light";
}

function getMainBgColor() {
  return nativeTheme.shouldUseDarkColors ? "#0f1115" : "#f7f8fa";
}

function buildAppIconImage(size = 64, status = "idle") {
  const png = renderAppIconPng(size, { status });
  return nativeImage.createFromBuffer(png);
}

const trayIconCache = new Map();
function getTrayIcon(status) {
  const key = ["idle", "busy", "pending", "stopped"].includes(status) ? status : "idle";
  if (trayIconCache.has(key)) return trayIconCache.get(key);
  const img = nativeImage.createEmpty();
  img.addRepresentation({ scaleFactor: 1, width: 16, height: 16, buffer: renderAppIconPng(16, { status: key }) });
  img.addRepresentation({ scaleFactor: 2, width: 32, height: 32, buffer: renderAppIconPng(32, { status: key }) });
  trayIconCache.set(key, img);
  return img;
}

function showSimpleNotification(title, body) {
  try {
    if (Notification.isSupported()) {
      const n = new Notification({ title, body, silent: true });
      n.show();
    }
  } catch {
    // ignore
  }
}

function extractPendingItems(mobileStatus) {
  const map = new Map();
  const questions = Array.isArray(mobileStatus?.questions) ? mobileStatus.questions : [];
  const approvals = Array.isArray(mobileStatus?.pendingApprovals) ? mobileStatus.pendingApprovals : [];
  for (const item of [...questions, ...approvals]) {
    if (!item || typeof item !== "object") continue;
    const id = String(item.questionId || item.approvalId || item.id || item.eventId || "").trim();
    if (id && !map.has(id)) map.set(id, item);
  }
  return [...map.keys()];
}

function detectBusyFromMobileStatus(mobileStatus) {
  if (!mobileStatus || typeof mobileStatus !== "object") return false;
  const tg = mobileStatus.taskGlass;
  if (tg && typeof tg === "object") {
    const state = String(tg.status || tg.state || "").toLowerCase();
    if (["running", "active", "working", "in_progress", "busy"].includes(state)) return true;
    if (Array.isArray(tg.activeTasks) && tg.activeTasks.length > 0) return true;
  }
  const hosts = Array.isArray(mobileStatus.hosts) ? mobileStatus.hosts : [];
  for (const h of hosts) {
    if (Number(h?.activeSessionsCount || 0) > 0) return true;
  }
  return false;
}

function detectEmergencyStopped(safetyStatus) {
  if (!safetyStatus || typeof safetyStatus !== "object") return false;
  return Boolean(safetyStatus.halted === true || safetyStatus.emergencyStopped === true);
}

// Single-instance lock (skipped in isolated / smoke test mode so it never collides with user instance)
if (isolation.isIsolated) {
  try {
    const isolatedUserData = join(isolation.exoHome, "electron-userdata");
    mkdirSync(isolatedUserData, { recursive: true });
    app.setPath("userData", isolatedUserData);
  } catch {
    // ignore
  }
} else {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    process.exit(0);
  }
}

if (process.platform === "win32") {
  app.setAppUserModelId("io.github.exoskeleton.desktop");
}

const settingsStore = createDesktopSettingsStore(isolation.exoHome);
const coreManager = createCoreManager({
  isPackaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  desktopRoot: DESKTOP_ROOT,
  desktopVersion: APP_VERSION,
  homeDir: isolation.exoHome,
  runtimeFilePath: isolation.runtimeFilePath,
  isolated: isolation.isIsolated,
});

let mainWindow = null;
let edgeTabWindow = null;
let peekWindow = null;
let cornerWindow = null;
let decisionIsland = null;
let tray = null;

let isQuitting = false;
let pollTimer = null;
let pollScheduledAtMs = 0;
let pollScheduledDelayMs = 0;
let pollInFlightPromise = null;
let lastPollCompletedAt = 0;
let pollingStarted = false;
let currentShortcut = "";
let lastPeekBlurHideAt = 0;
let peekBlurLockDepth = 0;
let peekBlurLockUntil = 0;
let cornerPendingIds = [];
const dismissedPendingIds = new Set();
let lastSuspendAtMs = 0;
let lastResumeHandledAtMs = 0;
let resumeRecoveryInFlight = null;
let powerMonitorDisposer = null;

const liveState = {
  online: null,
  status: "idle", // "idle" | "busy" | "pending" | "stopped"
  emergencyStopped: false,
  pendingCount: 0,
  busy: false,
};

function getWindowIcon() {
  return buildAppIconImage(64, "idle");
}

function isFileProtocolUrl(raw) {
  return typeof raw === "string" && /^file:/i.test(raw.trim());
}

function attachSafeNavigation(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isFileProtocolUrl(url) && isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, targetUrl) => {
    const rawUrl = typeof targetUrl === "string" ? targetUrl.trim() : "";
    // Never let dragging a local image/PDF/file onto the window navigate to file:// and wipe the shell.
    if (isFileProtocolUrl(rawUrl)) {
      event.preventDefault();
      return;
    }
    const coreOrigin = coreManager.getCoreOrigin();
    if (coreOrigin && rawUrl.startsWith(coreOrigin)) return;
    if (rawUrl.startsWith("data:text/html")) return;
    event.preventDefault();
    if (isSafeExternalUrl(rawUrl)) {
      void shell.openExternal(rawUrl);
    }
  });
  win.webContents.on("will-frame-navigate", (event) => {
    const rawUrl = typeof event?.url === "string" ? event.url.trim() : "";
    if (isFileProtocolUrl(rawUrl)) {
      event.preventDefault();
    }
  });
}

function applyMicaIfSupported(win) {
  if (process.platform !== "win32" || !win || win.isDestroyed()) return;
  try {
    if (typeof win.setBackgroundMaterial === "function") {
      win.setBackgroundMaterial("mica");
    }
  } catch {
    // Safe fallback on Windows 10 or unsupported GPU/DWM environments
  }
}

function buildStatusTooltip() {
  if (liveState.status === "stopped") return "外骨骼 · 已全部停下";
  if (liveState.status === "pending") return `外骨骼 · 有 ${liveState.pendingCount} 项待确认`;
  if (liveState.status === "busy") return "外骨骼 · 正在处理任务";
  return "外骨骼 · 待命中";
}

function pushEdgeTabState() {
  if (!edgeTabWindow || edgeTabWindow.isDestroyed()) return;
  try {
    edgeTabWindow.webContents.send("exo:edge-tab:state", {
      theme: getThemeName(),
      status: liveState.status,
      tooltip: buildStatusTooltip(),
    });
  } catch {
    // ignore
  }
}

function buildThemePayload() {
  return {
    theme: getThemeName(),
    shouldUseDarkColors: nativeTheme.shouldUseDarkColors,
  };
}

function pushPeekLiveStatus(targetWin = peekWindow) {
  if (!targetWin || targetWin.isDestroyed()) return;
  if (typeof liveState.online !== "boolean") return;
  try {
    targetWin.webContents.send("exo:status-changed", {
      online: liveState.online,
      status: liveState.status,
      emergencyStopped: Boolean(liveState.emergencyStopped),
      pendingCount: Number(liveState.pendingCount) || 0,
      busy: Boolean(liveState.busy),
      coreOrigin: coreManager.getCoreOrigin() || "",
    });
  } catch {
    // ignore
  }
}

function pushThemeToWindow(targetWin) {
  if (!targetWin || targetWin.isDestroyed()) return;
  try {
    targetWin.webContents.send("exo:theme-changed", buildThemePayload());
  } catch {
    // ignore
  }
}

function broadcastThemeChange() {
  for (const win of [mainWindow, peekWindow, cornerWindow]) {
    pushThemeToWindow(win);
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.setBackgroundColor(getMainBgColor());
    } catch {
      // ignore
    }
  }
  pushEdgeTabState();
  decisionIsland?.updateTheme?.(getThemeName());
}

function computeEdgeTabBounds(yRatio = settingsStore.get().edgeTabYRatio) {
  const workArea = screen.getPrimaryDisplay().workArea;
  const x = workArea.x + workArea.width - EDGE_TAB_WIDTH;
  const minY = workArea.y + 12;
  const maxY = Math.max(minY, workArea.y + workArea.height - EDGE_TAB_HEIGHT - 12);
  const rawY = Math.round(workArea.y + workArea.height * yRatio - EDGE_TAB_HEIGHT / 2);
  const y = Math.max(minY, Math.min(maxY, rawY));
  return { x, y, width: EDGE_TAB_WIDTH, height: EDGE_TAB_HEIGHT };
}

function computePeekBounds() {
  const display = edgeTabWindow && !edgeTabWindow.isDestroyed()
    ? screen.getDisplayMatching(edgeTabWindow.getBounds())
    : screen.getPrimaryDisplay();
  const wa = display.workArea;
  let anchorY = wa.y + Math.round(wa.height * settingsStore.get().edgeTabYRatio);
  let anchorLeft = wa.x + wa.width - 14;
  if (edgeTabWindow && !edgeTabWindow.isDestroyed() && edgeTabWindow.isVisible()) {
    const eb = edgeTabWindow.getBounds();
    anchorY = eb.y + Math.round(eb.height / 2);
    anchorLeft = eb.x;
  }
  const x = Math.max(wa.x + 12, anchorLeft - PEEK_WIDTH - 10);
  const maxY = Math.max(wa.y + 12, wa.y + wa.height - PEEK_HEIGHT - 12);
  const y = Math.max(wa.y + 12, Math.min(maxY, anchorY - Math.round(PEEK_HEIGHT / 2)));
  return { x, y, width: PEEK_WIDTH, height: PEEK_HEIGHT };
}

function computeCornerBounds() {
  const wa = screen.getPrimaryDisplay().workArea;
  const x = Math.max(wa.x + 12, wa.x + wa.width - CORNER_WIDTH - 16);
  const y = Math.max(wa.y + 12, wa.y + wa.height - CORNER_HEIGHT - 16);
  return { x, y, width: CORNER_WIDTH, height: CORNER_HEIGHT };
}

function isSilentAutomationMode() {
  return Boolean(IS_SMOKE_MODE || IS_CAPTURE_MODE || (IS_E2E_MODE && !IS_INTERACTIVE_E2E_MODE));
}

function createMainWindow(opts = {}) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (!opts.deferLoad) {
      bringMainWindowToFront(mainWindow, { forceActivate: opts.forceActivate });
    }
    return mainWindow;
  }

  const origin = typeof opts.origin === "string" && opts.origin
    ? opts.origin
    : coreManager.getCoreOrigin();
  const bgColor = typeof opts.backgroundColor === "string" && opts.backgroundColor
    ? opts.backgroundColor
    : getMainBgColor();
  const targetUrl = typeof opts.url === "string" && opts.url
    ? opts.url
    : (origin ? `${origin}/` : "");

  const win = new BrowserWindow({
    width: MAIN_WIDTH,
    height: MAIN_HEIGHT,
    minWidth: MAIN_MIN_WIDTH,
    minHeight: MAIN_MIN_HEIGHT,
    frame: false,
    show: false,
    skipTaskbar: isSilentAutomationMode(),
    title: "外骨骼",
    icon: getWindowIcon(),
    backgroundColor: bgColor,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      additionalArguments: [`--exo-version=${APP_VERSION}`],
    },
  });

  mainWindow = win;
  if (!IS_CAPTURE_MODE && !IS_E2E_MODE) {
    applyMicaIfSupported(win);
  }
  attachSafeNavigation(win);

  if (!opts.deferLoad) {
    let revealedDirect = false;
    let directFallbackTimer = null;
    const revealDirect = () => {
      if (revealedDirect) return;
      revealedDirect = true;
      if (directFallbackTimer) {
        clearTimeout(directFallbackTimer);
        directFallbackTimer = null;
      }
      if (!win.isDestroyed()) {
        bringMainWindowToFront(win, { forceActivate: opts.forceActivate });
      }
    };
    win.once("ready-to-show", revealDirect);
    if (!isSilentAutomationMode() || opts.forceActivate) {
      directFallbackTimer = setTimeout(revealDirect, 1000);
      directFallbackTimer.unref?.();
    }
    win.once("closed", () => {
      if (directFallbackTimer) {
        clearTimeout(directFallbackTimer);
        directFallbackTimer = null;
      }
    });
  }

  win.on("close", (event) => {
    const decision = resolveMainWindowCloseBehavior({
      isQuitting,
      closeToTray: settingsStore.get().closeToTray,
      action: "close",
    });
    if (decision.preventDefault) {
      event.preventDefault();
      // Hide main window cleanly to preserve renderer state (drafts, scroll, expanded sections)
      // while tray, edge tab, core daemon, and mobile channel remain alive.
      if (decision.shouldHide && !win.isDestroyed()) {
        win.hide();
      }
    }
  });

  win.on("show", () => {
    triggerImmediateStatusPoll();
  });

  win.on("restore", () => {
    triggerImmediateStatusPoll();
  });

  win.on("minimize", () => {
    rescheduleStatusPollCadence();
  });

  win.on("hide", () => {
    rescheduleStatusPollCadence();
  });

  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
    rescheduleStatusPollCadence();
  });

  let reconnectTimer = null;
  const clearReconnectTimer = () => {
    if (reconnectTimer) {
      clearInterval(reconnectTimer);
      reconnectTimer = null;
    }
  };
  win.on("closed", clearReconnectTimer);
  win.webContents.on("did-finish-load", () => {
    const curUrl = win.webContents.getURL() || "";
    const activeOrigin = coreManager.getCoreOrigin() || origin;
    if (activeOrigin && curUrl.startsWith(activeOrigin)) clearReconnectTimer();
  });

  win.webContents.on("did-fail-load", (_e, code, desc, validatedUrl, isMainFrame) => {
    if (code === -3 || isMainFrame === false || win.isDestroyed()) return;
    if (typeof validatedUrl === "string" && validatedUrl.startsWith("data:")) return;
    let retryPath = "/";
    try {
      if (typeof validatedUrl === "string" && /^https?:\/\//i.test(validatedUrl)) {
        const parsed = new URL(validatedUrl);
        retryPath = `${parsed.pathname || "/"}${parsed.search || ""}${parsed.hash || ""}`;
      }
    } catch {
      retryPath = "/";
    }
    const fallback = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><title>外骨骼</title>
<style>body{margin:0;font-family:"Microsoft YaHei UI",system-ui,sans-serif;background:${getMainBgColor()};color:${nativeTheme.shouldUseDarkColors ? "#eef0f4" : "#15181e"};display:flex;align-items:center;justify-content:center;height:100vh;padding:24px;box-sizing:border-box}
.card{max-width:420px;line-height:1.7}h2{margin:0 0 8px;font-size:18px;font-weight:600}p{margin:0 0 8px;opacity:.8;font-size:14px}.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#10b981;margin-right:8px;animation:pulse 1.2s ease-in-out infinite}@keyframes pulse{0%,100%{opacity:.3}50%{opacity:1}}</style></head>
<body><div class="card"><h2><span class="dot"></span>正在自动重连本机外骨骼…</h2><p>核心服务刚刚重载（${String(desc || code).replace(/</g, "&lt;")}），连上后会自动进入工作台，无需手动点击。</p></div></body></html>`;
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(fallback)}`);
    if (!opts.deferLoad && (!isSilentAutomationMode() || opts.forceActivate)) {
      bringMainWindowToFront(win, { forceActivate: opts.forceActivate });
    }
    if (!reconnectTimer) {
      let probing = false;
      reconnectTimer = setInterval(async () => {
        if (win.isDestroyed()) { clearReconnectTimer(); return; }
        if (probing) return;
        probing = true;
        try {
          let activeOrigin = coreManager.getCoreOrigin() || origin;
          if (activeOrigin) {
            const res = await fetch(`${activeOrigin}/health`, { signal: AbortSignal.timeout(1200) }).catch(() => null);
            if (res?.ok && !win.isDestroyed()) {
              clearReconnectTimer();
              void win.loadURL(`${activeOrigin}${retryPath}`);
              return;
            }
          }
          const refreshed = await coreManager?.ensureCoreStarted?.().catch(() => null);
          if (refreshed?.origin && !win.isDestroyed()) {
            clearReconnectTimer();
            void win.loadURL(`${refreshed.origin}${retryPath}`);
          }
        } catch {
          // retry on next tick
        } finally {
          probing = false;
        }
      }, 700);
      reconnectTimer.unref?.();
    }
  });

  if (!opts.deferLoad && targetUrl) {
    void win.loadURL(targetUrl);
  }
  return win;
}

const mainWindowLifecycle = createMainWindowLifecycle({
  screen,
  app,
  coreManager,
  createWindow: (opts) => createMainWindow({ ...opts, deferLoad: true }),
  getMainWindow: () => mainWindow,
  hidePeekWindow: () => hidePeekWindow(),
  isPeekVisible: () => Boolean(peekWindow && !peekWindow.isDestroyed() && peekWindow.isVisible()),
  onMainActivated: () => triggerImmediateStatusPoll(),
  isHeadlessSilentMode: () => isSilentAutomationMode(),
  fallbackWidth: MAIN_WIDTH,
  fallbackHeight: MAIN_HEIGHT,
  topPulseMs: 120,
  readyFallbackMs: 1000,
  peekGuardMs: 400,
});

function bringMainWindowToFront(win, opts = {}) {
  return mainWindowLifecycle.bringMainWindowToFront(win, opts);
}

function openMainWindowFromShell(opts = {}) {
  return mainWindowLifecycle.openMainWindowFromShell(opts);
}

async function openKitsInMainWindow() {
  const res = await openMainWindowFromShell({
    source: "tray-kits",
    hidePeek: true,
    waitUntilRevealed: true,
    forceActivate: IS_INTERACTIVE_E2E_MODE,
  });
  const win = res?.window;
  if (!res?.ok || !win || win.isDestroyed()) return res;
  const triggerOpen = () => {
    if (win.isDestroyed()) return;
    void win.webContents.executeJavaScript(`(() => {
      let tries = 0;
      const attempt = () => {
        const btn = document.querySelector('[data-open-kits]');
        if (btn) { btn.click(); return; }
        if (++tries < 40) setTimeout(attempt, 150);
      };
      attempt();
    })();`).catch(() => {});
  };
  if (win.webContents.isLoading()) {
    win.webContents.once("did-finish-load", triggerOpen);
  } else {
    triggerOpen();
  }
  return res;
}

function createEdgeTabWindow() {
  if (edgeTabWindow && !edgeTabWindow.isDestroyed()) {
    if (settingsStore.get().edgeTabVisible && !IS_SMOKE_MODE) {
      edgeTabWindow.setBounds(computeEdgeTabBounds());
      edgeTabWindow.showInactive();
    }
    pushEdgeTabState();
    return edgeTabWindow;
  }

  const bounds = computeEdgeTabBounds();
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    title: "外骨骼侧边标签",
    webPreferences: {
      preload: EDGE_TAB_PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  edgeTabWindow = win;
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  win.once("ready-to-show", () => {
    if (!win.isDestroyed() && settingsStore.get().edgeTabVisible && !IS_SMOKE_MODE) {
      win.showInactive();
    }
    pushEdgeTabState();
  });

  win.on("closed", () => {
    if (edgeTabWindow === win) edgeTabWindow = null;
  });

  win.webContents.once("did-finish-load", () => {
    pushEdgeTabState();
  });

  void win.loadFile(EDGE_TAB_HTML_PATH);
  return win;
}

function setEdgeTabVisibility(visible) {
  const next = settingsStore.update({ edgeTabVisible: Boolean(visible) });
  if (next.edgeTabVisible) {
    const win = createEdgeTabWindow();
    if (win && !win.isDestroyed() && !IS_SMOKE_MODE) {
      win.setBounds(computeEdgeTabBounds(next.edgeTabYRatio));
      win.showInactive();
    }
  } else if (edgeTabWindow && !edgeTabWindow.isDestroyed()) {
    edgeTabWindow.hide();
  }
  return next;
}

function ensurePeekWindow() {
  if (peekWindow && !peekWindow.isDestroyed()) return peekWindow;

  const bounds = computePeekBounds();
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    hasShadow: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    title: "外骨骼快捷对话",
    icon: getWindowIcon(),
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      additionalArguments: [`--exo-version=${APP_VERSION}`],
    },
  });

  peekWindow = win;
  win.setAlwaysOnTop(true, "pop-up-menu");
  attachSafeNavigation(win);

  win.on("blur", () => {
    if (IS_CAPTURE_MODE) return;
    if (win.isDestroyed() || !win.isVisible()) return;
    if (mainWindowLifecycle.isOpeningMainGuardActive()) return;
    if (peekBlurLockDepth > 0 && Date.now() < peekBlurLockUntil) return;
    lastPeekBlurHideAt = Date.now();
    win.hide();
  });

  win.webContents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.key === "Escape") {
      event.preventDefault();
      hidePeekWindow();
    }
  });

  win.on("show", () => {
    triggerImmediateStatusPoll();
  });

  win.on("hide", () => {
    rescheduleStatusPollCadence();
  });

  win.on("closed", () => {
    if (peekWindow === win) peekWindow = null;
    rescheduleStatusPollCadence();
  });

  win.webContents.on("did-finish-load", () => {
    if (win.isDestroyed()) return;
    if (!IS_CAPTURE_MODE) {
      pushThemeToWindow(win);
    }
    pushPeekLiveStatus(win);
  });

  const origin = coreManager.getCoreOrigin();
  if (origin) {
    void win.loadURL(`${origin}/peek?theme=${getThemeName()}`);
  }
  return win;
}

async function showPeekWindow(dropPayload = null) {
  let origin = coreManager.getCoreOrigin();
  if (!origin) {
    const started = await coreManager.ensureCoreStarted().catch(() => null);
    origin = started?.origin || coreManager.getCoreOrigin();
  }
  if (!origin) return null;
  const win = ensurePeekWindow();
  const targetUrl = `${origin}/peek?theme=${getThemeName()}`;
  const currentUrl = win.webContents.getURL();
  if (!currentUrl || !currentUrl.startsWith(`${origin}/peek`)) {
    void win.loadURL(targetUrl);
  }
  peekBlurLockDepth = 0;
  peekBlurLockUntil = 0;
  win.setBounds(computePeekBounds());
  try { win.setAlwaysOnTop(true, "pop-up-menu"); } catch {}
  try { win.moveTop?.(); } catch {}
  win.show();
  win.focus();

  if (!win.webContents.isLoading()) {
    if (!IS_CAPTURE_MODE) {
      pushThemeToWindow(win);
    }
    pushPeekLiveStatus(win);
  }

  if (dropPayload && dropPayload.kind === "drop") {
    const deliver = () => {
      if (win.isDestroyed()) return;
      try {
        win.webContents.send("exo:peek-drop", dropPayload);
      } catch {
        // ignore
      }
    };
    if (win.webContents.isLoading()) {
      win.webContents.once("did-finish-load", deliver);
    } else {
      deliver();
    }
  }
  return win;
}

function hidePeekWindow() {
  peekBlurLockDepth = 0;
  peekBlurLockUntil = 0;
  if (peekWindow && !peekWindow.isDestroyed() && peekWindow.isVisible()) {
    lastPeekBlurHideAt = Date.now();
    peekWindow.hide();
  }
}

function setPeekBlurLocked(locked) {
  if (locked) {
    peekBlurLockDepth = Math.min(8, peekBlurLockDepth + 1);
    peekBlurLockUntil = Date.now() + PEEK_BLUR_LOCK_MAX_MS;
  } else {
    peekBlurLockDepth = 0;
    peekBlurLockUntil = 0;
  }
  return { ok: true, locked: peekBlurLockDepth > 0 };
}

function togglePeekWindow({ fromEdgeTab = false } = {}) {
  if (peekWindow && !peekWindow.isDestroyed() && peekWindow.isVisible()) {
    hidePeekWindow();
    return false;
  }
  // Prevent hide-then-immediately-reopen jitter when clicking Edge Tab while Peek was focused
  if (fromEdgeTab && Date.now() - lastPeekBlurHideAt < 220) {
    return false;
  }
  void showPeekWindow();
  return true;
}

function showCornerDecisionWindow() {
  const origin = coreManager.getCoreOrigin();
  if (!origin || IS_SMOKE_MODE) return;

  if (!cornerWindow || cornerWindow.isDestroyed()) {
    const bounds = computeCornerBounds();
    const win = new BrowserWindow({
      ...bounds,
      frame: false,
      transparent: true,
      hasShadow: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      title: "外骨骼待确认",
      icon: getWindowIcon(),
      webPreferences: {
        preload: PRELOAD_PATH,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        additionalArguments: [`--exo-version=${APP_VERSION}`],
      },
    });
    cornerWindow = win;
    win.setAlwaysOnTop(true, "pop-up-menu");
    attachSafeNavigation(win);
    win.once("ready-to-show", () => {
      if (!win.isDestroyed() && cornerPendingIds.length > 0) {
        win.setBounds(computeCornerBounds());
        win.showInactive();
      }
    });
    win.on("hide", () => {
      rescheduleStatusPollCadence();
    });
    win.on("closed", () => {
      if (cornerWindow === win) cornerWindow = null;
      rescheduleStatusPollCadence();
    });
    void win.loadURL(`${origin}/corner-decision?theme=${getThemeName()}`);
    return;
  }

  cornerWindow.setBounds(computeCornerBounds());
  void cornerWindow.loadURL(`${origin}/corner-decision?theme=${getThemeName()}`);
  if (!cornerWindow.isVisible()) {
    cornerWindow.showInactive();
  }
}

function hideCornerDecisionWindow({ destroy = false } = {}) {
  if (!cornerWindow || cornerWindow.isDestroyed()) return;
  cornerWindow.hide();
  if (destroy) {
    const ref = cornerWindow;
    cornerWindow = null;
    setImmediate(() => {
      if (!ref.isDestroyed()) ref.destroy();
    });
  }
}

function dismissCornerDecision() {
  for (const id of cornerPendingIds) dismissedPendingIds.add(id);
  hideCornerDecisionWindow({ destroy: false });
}

function updateTrayAppearance() {
  if (!tray || tray.isDestroyed()) return;
  tray.setImage(getTrayIcon(liveState.status));
  tray.setToolTip(buildStatusTooltip());

  const menu = Menu.buildFromTemplate([
    {
      label: "打开外骨骼",
      click: () => {
        void openMainWindowFromShell({ source: "tray-menu", hidePeek: true });
      },
    },
    {
      label: "离线教具（论文去 AI 味教程）",
      click: () => {
        void openKitsInMainWindow();
      },
    },
    {
      label: "复制手机连接码与链接",
      click: () => {
        void copyMobilePairInfo();
      },
    },
    {
      label: "开机自动启动",
      type: "checkbox",
      checked: Boolean(settingsStore.get().autoLaunch),
      click: (menuItem) => {
        const res = applyAutoLaunchSetting(Boolean(menuItem.checked));
        showSimpleNotification(
          "外骨骼",
          res.autoLaunch
            ? (res.appliedToSystem
              ? "已开启开机自动启动，重启电脑后会自动保持核心与手机 5G 连通。"
              : "已开启开机自动启动（安装版生效）。")
            : "已关闭开机自动启动。",
        );
      },
    },
    {
      label: liveState.emergencyStopped ? "恢复运行" : "全部停下",
      click: () => {
        void toggleEmergencyStop();
      },
    },
    {
      label: "彻底退出",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createAppTray() {
  if (tray && !tray.isDestroyed()) return tray;
  tray = new Tray(getTrayIcon(liveState.status));
  tray.on("click", () => {
    void openMainWindowFromShell({ source: "tray-click", hidePeek: true });
  });
  updateTrayAppearance();
  return tray;
}

async function copyMobilePairInfo() {
  try {
    const res = await coreManager.fetchCoreJson("/api/workbench-v2/mobile/pair-uri", { timeoutMs: 4000 });
    if (!res.ok || !res.data?.ok) {
      showSimpleNotification("外骨骼", "暂时未能获取手机连接码，请稍后再试。");
      return { ok: false, error: res.data?.error || "获取配对信息失败" };
    }
    const code = String(res.data.pairCode || res.data.payload?.pairCode || "").trim();
    const uri = String(res.data.pairUri || "").trim();
    const lines = [];
    if (code) lines.push(`连接码：${code}`);
    if (uri) lines.push(`配对链接：${uri}`);
    const text = lines.join("\n") || uri || code;
    if (!text) {
      showSimpleNotification("外骨骼", "当前暂无可用的手机连接信息。");
      return { ok: false, error: "无可用连接信息" };
    }
    clipboard.writeText(text);
    showSimpleNotification("外骨骼", code ? `已复制手机连接码 ${code} 与配对链接` : "已复制手机配对链接");
    return { ok: true, pairCode: code, pairUri: uri };
  } catch {
    showSimpleNotification("外骨骼", "暂时无法联系本机外骨骼核心。");
    return { ok: false, error: "核心暂不可达" };
  }
}

async function toggleEmergencyStop() {
  if (liveState.safetyBusy) return;
  liveState.safetyBusy = true;
  const stop = !liveState.emergencyStopped;
  const endpoint = stop ? "/api/exoskeleton/safety/stop" : "/api/exoskeleton/safety/resume";
  const payload = stop
    ? { actor: "desktop-tray", reason: "用户通过桌面托盘触发全部停下" }
    : { actor: "desktop-tray" };
  try {
    const receipt = await coreManager.fetchCoreJson(endpoint, { method: "POST", body: payload, timeoutMs: 4000 });
    if (!receipt?.ok || receipt.data?.ok !== true || receipt.data.halted !== stop) {
      showSimpleNotification("外骨骼", stop ? "未确认暂停，请立即检查主窗口。" : "未确认恢复，请检查主窗口。");
      return;
    }
    // A failed status poll must not turn a confirmed stop into a resume.
    liveState.safetyRevision = (liveState.safetyRevision || 0) + 1;
    liveState.online = true;
    liveState.emergencyStopped = stop;
    liveState.status = stop ? "stopped" : (liveState.pendingCount ? "pending" : (liveState.busy ? "busy" : "idle"));
    updateTrayAppearance();
    pushEdgeTabState();
    pushPeekLiveStatus();
    await pollCoreStatusOnce({ force: true });
    const message = liveState.emergencyStopped !== stop
      ? "运行状态已变化，请打开主窗口核对。"
      : (stop ? "已暂停自动执行，你可以随时恢复运行。" : "已恢复自动执行。");
    showSimpleNotification("外骨骼", message);
  } catch {
    showSimpleNotification("外骨骼", "操作结果未确认，请打开主窗口核对。");
  } finally {
    liveState.safetyBusy = false;
  }
}

function isAnyInteractiveWindowVisible() {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) {
    return true;
  }
  if (peekWindow && !peekWindow.isDestroyed() && peekWindow.isVisible()) {
    return true;
  }
  if (cornerWindow && !cornerWindow.isDestroyed() && cornerWindow.isVisible()) {
    return true;
  }
  return false;
}

function hasActiveDecisionIslandCards() {
  try {
    const st = decisionIsland?.getState?.();
    if (st && Number(st.count) > 0 && st.mode !== "hidden") return true;
  } catch {
    // ignore
  }
  return liveState.pendingCount > 0 || cornerPendingIds.length > 0;
}

function getAdaptivePollIntervalMs() {
  return (isAnyInteractiveWindowVisible() || hasActiveDecisionIslandCards())
    ? POLL_INTERVAL_VISIBLE_MS
    : POLL_INTERVAL_HIDDEN_MS;
}

function clearStatusPollTimer() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  pollScheduledAtMs = 0;
  pollScheduledDelayMs = 0;
}

function scheduleNextStatusPoll(delayMs = getAdaptivePollIntervalMs()) {
  if (isQuitting || !pollingStarted) return;
  clearStatusPollTimer();
  const safeDelay = Math.max(500, Math.round(Number(delayMs) || POLL_INTERVAL_VISIBLE_MS));
  pollScheduledAtMs = Date.now();
  pollScheduledDelayMs = safeDelay;
  pollTimer = setTimeout(() => {
    pollTimer = null;
    pollScheduledAtMs = 0;
    pollScheduledDelayMs = 0;
    void pollCoreStatusOnce().finally(() => {
      scheduleNextStatusPoll();
    });
  }, safeDelay);
  pollTimer.unref?.();
}

function rescheduleStatusPollCadence() {
  if (isQuitting || !pollingStarted || pollInFlightPromise) return;
  const targetDelay = getAdaptivePollIntervalMs();
  if (!pollTimer) {
    scheduleNextStatusPoll(targetDelay);
    return;
  }
  const elapsed = Math.max(0, Date.now() - pollScheduledAtMs);
  const remaining = Math.max(0, pollScheduledDelayMs - elapsed);
  if (targetDelay > pollScheduledDelayMs) {
    scheduleNextStatusPoll(Math.max(1000, targetDelay - elapsed));
  } else if (remaining > targetDelay) {
    scheduleNextStatusPoll(Math.max(500, targetDelay - elapsed));
  }
}

function triggerImmediateStatusPoll({ minGapMs = POLL_IMMEDIATE_MIN_GAP_MS, force = false } = {}) {
  if (isQuitting || !pollingStarted) return;
  if (!force && pollInFlightPromise) return;
  const now = Date.now();
  if (!force && lastPollCompletedAt > 0 && now - lastPollCompletedAt < minGapMs) {
    rescheduleStatusPollCadence();
    return;
  }
  clearStatusPollTimer();
  void pollCoreStatusOnce({ force }).finally(() => {
    scheduleNextStatusPoll();
  });
}

async function pollCoreStatusOnce({ force = false } = {}) {
  if (!coreManager.getCoreOrigin()) return;
  if (!force && pollInFlightPromise) return pollInFlightPromise;
  const run = (async () => {
    const revision = liveState.safetyRevision;
    try {
      const [mobRes, safetyRes] = await Promise.all([
        coreManager.fetchCoreJson("/api/exoskeleton/mobile/status", { timeoutMs: 3000 }).catch(() => null),
        coreManager.fetchCoreJson("/api/exoskeleton/safety/status", { timeoutMs: 3000 }).catch(() => null),
      ]);

      if (revision !== liveState.safetyRevision) return;
      const mobData = mobRes?.ok && mobRes.data?.ok !== false ? mobRes.data : null;
      const safetyData = safetyRes?.ok && safetyRes.data?.ok !== false ? safetyRes.data : null;
      const online = Boolean(mobData || safetyData);
      const known = typeof safetyData?.halted === "boolean" || typeof safetyData?.emergencyStopped === "boolean";
      const emergencyStopped = known ? detectEmergencyStopped(safetyData) : liveState.emergencyStopped;
      const pendingIds = mobData ? extractPendingItems(mobData) : cornerPendingIds;
      const busy = mobData ? detectBusyFromMobileStatus(mobData) : liveState.busy;

      const nextStatus = emergencyStopped
        ? "stopped"
        : (pendingIds.length > 0 ? "pending" : (busy ? "busy" : "idle"));

      const statusChanged =
        online !== liveState.online
        || nextStatus !== liveState.status
        || emergencyStopped !== liveState.emergencyStopped
        || pendingIds.length !== liveState.pendingCount;

      liveState.online = online;
      liveState.status = nextStatus;
      liveState.emergencyStopped = emergencyStopped;
      liveState.pendingCount = pendingIds.length;
      liveState.busy = busy;

      if (statusChanged) {
        updateTrayAppearance();
        pushEdgeTabState();
        pushPeekLiveStatus();
      }

      if (!mobData) return;
      // Corner decision auto-show on new IDs, auto-hide when resolved everywhere
      const prevSet = new Set(cornerPendingIds);
      cornerPendingIds = pendingIds;

      if (pendingIds.length === 0) {
        dismissedPendingIds.clear();
        if (cornerWindow && !cornerWindow.isDestroyed()) {
          hideCornerDecisionWindow({ destroy: true });
        }
        return;
      }

      // Prune dismissed IDs that are no longer active
      const activeSet = new Set(pendingIds);
      for (const oldId of [...dismissedPendingIds]) {
        if (!activeSet.has(oldId)) dismissedPendingIds.delete(oldId);
      }

      const hasFreshUndismissed = pendingIds.some((id) => !dismissedPendingIds.has(id) && !prevSet.has(id));
      if (hasFreshUndismissed && !decisionIsland?.isActive?.()) {
        showCornerDecisionWindow();
      }
    } catch {
      // Keep last known state silently on transient hiccup
    } finally {
      lastPollCompletedAt = Date.now();
    }
  })();
  pollInFlightPromise = run;
  try {
    await run;
  } finally {
    if (pollInFlightPromise === run) pollInFlightPromise = null;
  }
}

function startStatusPolling() {
  pollingStarted = true;
  clearStatusPollTimer();
  void pollCoreStatusOnce().finally(() => {
    scheduleNextStatusPoll();
  });
}

function broadcastSystemResume(payload) {
  for (const win of [mainWindow, peekWindow, cornerWindow]) {
    if (!win || win.isDestroyed()) continue;
    try {
      win.webContents.send("exo:system-resume", payload);
    } catch {
      // ignore closed/navigating frame
    }
  }
}

async function probeAndHealCoreAfterResume(timeoutMs = 2500) {
  let activeOrigin = coreManager.getCoreOrigin() || "";
  let healthy = false;
  let recovered = false;

  if (activeOrigin) {
    try {
      const res = await fetch(`${activeOrigin}/health`, {
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
      if (res?.ok) healthy = true;
    } catch {
      healthy = false;
    }
  }

  if (!healthy) {
    try {
      const started = await coreManager.ensureCoreStarted();
      if (started?.origin) {
        activeOrigin = started.origin;
        const verify = await fetch(`${activeOrigin}/health`, {
          signal: AbortSignal.timeout(timeoutMs),
          cache: "no-store",
        }).catch(() => null);
        healthy = Boolean(verify?.ok);
        recovered = healthy;
      }
    } catch {
      healthy = false;
    }
  }

  return { healthy, recovered, coreOrigin: activeOrigin };
}

async function handleSystemResume(reason = "resume") {
  if (isQuitting) return;
  const now = Date.now();
  if (resumeRecoveryInFlight) return resumeRecoveryInFlight;
  if (lastResumeHandledAtMs > 0 && now - lastResumeHandledAtMs < 1500) return;
  lastResumeHandledAtMs = now;
  const sleptMs = lastSuspendAtMs > 0 ? Math.max(0, now - lastSuspendAtMs) : 0;

  const task = (async () => {
    const probe = await probeAndHealCoreAfterResume(2500);
    const payload = {
      reason,
      sleptMs,
      healthy: probe.healthy,
      recovered: probe.recovered,
      coreOrigin: probe.coreOrigin,
      at: new Date().toISOString(),
    };
    liveState.online = probe.healthy;
    if (probe.healthy && probe.coreOrigin && mainWindow && !mainWindow.isDestroyed()) {
      const curUrl = mainWindow.webContents.getURL() || "";
      if (curUrl.startsWith("data:")) {
        void mainWindow.loadURL(`${probe.coreOrigin}/`);
      }
    }
    broadcastSystemResume(payload);
    if (pollingStarted) {
      triggerImmediateStatusPoll({ force: true, minGapMs: 0 });
    }
    return payload;
  })();

  resumeRecoveryInFlight = task;
  try {
    return await task;
  } finally {
    if (resumeRecoveryInFlight === task) resumeRecoveryInFlight = null;
  }
}

function installPowerMonitorSelfHeal() {
  if (powerMonitorDisposer || !powerMonitor || typeof powerMonitor.on !== "function") return;
  const onSuspend = () => {
    lastSuspendAtMs = Date.now();
    clearStatusPollTimer();
  };
  const onResume = () => {
    void handleSystemResume("resume");
  };
  const onUnlockScreen = () => {
    void handleSystemResume("unlock-screen");
  };
  powerMonitor.on("suspend", onSuspend);
  powerMonitor.on("resume", onResume);
  powerMonitor.on("unlock-screen", onUnlockScreen);
  powerMonitorDisposer = () => {
    try { powerMonitor.removeListener("suspend", onSuspend); } catch {}
    try { powerMonitor.removeListener("resume", onResume); } catch {}
    try { powerMonitor.removeListener("unlock-screen", onUnlockScreen); } catch {}
    powerMonitorDisposer = null;
  };
}

function getAutoLaunchState() {
  const stored = Boolean(settingsStore.get().autoLaunch);
  const canApplyToSystem = Boolean(app.isPackaged && !isolation.isIsolated);
  let systemEnabled = stored;
  if (canApplyToSystem && typeof app.getLoginItemSettings === "function") {
    try {
      const loginInfo = app.getLoginItemSettings({ args: ["--silent-start"] });
      if (typeof loginInfo?.openAtLogin === "boolean") {
        systemEnabled = loginInfo.openAtLogin;
      }
    } catch {
      // Fallback to persisted store value
    }
  }
  const enabled = canApplyToSystem ? systemEnabled : stored;
  return {
    ok: true,
    enabled,
    autoLaunch: enabled,
    appliedToSystem: canApplyToSystem,
    isPackaged: Boolean(app.isPackaged),
  };
}

function broadcastAutoLaunchChange(payload) {
  for (const win of [mainWindow, peekWindow]) {
    if (!win || win.isDestroyed()) continue;
    try {
      win.webContents.send("exo:auto-launch-changed", payload);
    } catch {
      // ignore
    }
  }
}

function applyAutoLaunchSetting(enabled) {
  const next = settingsStore.update({ autoLaunch: Boolean(enabled) });
  // Only modify OS login item in packaged production builds; never touch startup entries during tests/dev
  const canApplyToSystem = Boolean(app.isPackaged && !isolation.isIsolated);
  if (canApplyToSystem) {
    try {
      app.setLoginItemSettings({
        openAtLogin: next.autoLaunch,
        openAsHidden: true,
        args: ["--silent-start"],
      });
    } catch {
      // ignore unsupported platform error
    }
  }
  updateTrayAppearance();
  const result = {
    ok: true,
    enabled: next.autoLaunch,
    autoLaunch: next.autoLaunch,
    appliedToSystem: canApplyToSystem,
    isPackaged: Boolean(app.isPackaged),
  };
  broadcastAutoLaunchChange(result);
  return result;
}

function sanitizeDialogFilters(rawFilters) {
  if (!Array.isArray(rawFilters)) return undefined;
  const cleaned = [];
  for (const item of rawFilters.slice(0, 12)) {
    if (!item || typeof item !== "object") continue;
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim().slice(0, 64) : "文件";
    const exts = Array.isArray(item.extensions)
      ? item.extensions
        .map((ext) => String(ext || "").trim().replace(/^\.+/, ""))
        .filter((ext) => ext === "*" || /^[a-zA-Z0-9_-]{1,16}$/.test(ext))
        .slice(0, 24)
      : [];
    if (exts.length > 0) cleaned.push({ name, extensions: exts });
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

function readUserPickedTextFile(filePath, maxBytes = 512 * 1024) {
  const limit = Math.max(4096, Math.min(1024 * 1024, Number(maxBytes) || 512 * 1024));
  const stat = statSync(filePath);
  if (!stat.isFile()) {
    return { textRead: false, textError: "所选路径不是普通文件" };
  }
  if (stat.size > limit) {
    return { textRead: false, textError: `文件超过 ${Math.round(limit / 1024)} KB，请拆分段落或直接复制正文粘贴` };
  }
  const buf = readFileSync(filePath);
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i += 1) {
    if (buf[i] === 0) {
      return { textRead: false, textError: "该文件不是纯文本文档（如 Word / PDF），请复制其中段落粘贴到输入框" };
    }
  }
  return { textRead: true, content: buf.toString("utf8").replace(/^\uFEFF/, ""), byteLength: buf.length };
}

function registerPeekShortcut(rawAccelerator) {
  const nextAcc = normalizeShortcut(rawAccelerator, "");
  if (!nextAcc) {
    return { ok: false, error: "快捷键格式不能为空", shortcut: currentShortcut };
  }
  const previous = currentShortcut;
  if (previous) {
    try {
      globalShortcut.unregister(previous);
    } catch {
      // ignore
    }
  }
  try {
    const ok = globalShortcut.register(nextAcc, () => {
      togglePeekWindow();
    });
    if (!ok) {
      if (previous) {
        try {
          globalShortcut.register(previous, () => {
            togglePeekWindow();
          });
        } catch {
          // ignore
        }
      }
      return { ok: false, error: `快捷键 ${nextAcc} 已被其他软件占用，请换一个组合`, shortcut: previous };
    }
    currentShortcut = nextAcc;
    settingsStore.update({ shortcut: nextAcc });
    return { ok: true, shortcut: nextAcc };
  } catch {
    if (previous) {
      try {
        globalShortcut.register(previous, () => {
          togglePeekWindow();
        });
      } catch {
        // ignore
      }
    }
    return { ok: false, error: `快捷键格式不受支持：${nextAcc}`, shortcut: previous };
  }
}

async function runUpdateCheckAndNotify() {
  const result = await checkForDesktopUpdate({ currentVersion: APP_VERSION });
  if (result.ok && result.hasUpdate && mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send("exo:update-available", result);
    } catch {
      // ignore
    }
  }
  return result;
}

function registerIpcHandlers() {
  ipcMain.handle("exo:window:minimize", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.minimize();
    return { ok: true };
  });

  ipcMain.handle("exo:window:toggle-maximize", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return { ok: false, maximized: false };
    if (win.isMaximized()) {
      win.unmaximize();
      return { ok: true, maximized: false };
    }
    win.maximize();
    return { ok: true, maximized: true };
  });

  ipcMain.handle("exo:window:close-to-tray", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) {
      win.hide();
    }
    return { ok: true, action: "hidden", preservedState: true };
  });

  ipcMain.handle("exo:window:close", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const decision = resolveMainWindowCloseBehavior({
      isQuitting,
      closeToTray: settingsStore.get().closeToTray,
      action: "close",
    });
    if (win && !win.isDestroyed()) {
      if (decision.shouldHide) {
        win.hide();
      } else {
        win.close();
      }
    }
    return {
      ok: true,
      action: decision.shouldHide ? "hidden_to_tray" : "closed",
      preservedState: Boolean(decision.shouldHide),
      quit: false,
    };
  });

  ipcMain.handle("exo:window:quit", (event, rawOpts) => {
    const forceQuit = Boolean(rawOpts && typeof rawOpts === "object" && rawOpts.force === true);
    const decision = resolveMainWindowCloseBehavior({
      isQuitting,
      closeToTray: settingsStore.get().closeToTray,
      forceQuit,
      action: "close",
    });
    if (decision.shouldQuit) {
      isQuitting = true;
      setImmediate(() => app.quit());
      return { ok: true, action: "quit", quit: true };
    }
    const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    if (win && !win.isDestroyed()) {
      if (decision.shouldHide) {
        win.hide();
      } else {
        win.close();
      }
    }
    return {
      ok: true,
      action: decision.shouldHide ? "hidden_to_tray" : "closed",
      preservedState: Boolean(decision.shouldHide),
      quit: false,
    };
  });

  ipcMain.handle("exo:window:open-main", async () => {
    const res = await openMainWindowFromShell({
      source: "peek-ipc",
      hidePeek: true,
      waitUntilRevealed: true,
      forceActivate: IS_INTERACTIVE_E2E_MODE,
    });
    return {
      ok: Boolean(res?.ok),
      created: Boolean(res?.created),
      reloadedUrl: Boolean(res?.reloadedUrl),
      origin: res?.origin || "",
      ...(res?.error ? { error: res.error } : {}),
    };
  });

  ipcMain.handle("exo:peek:toggle", () => ({ ok: true, visible: togglePeekWindow() }));
  ipcMain.handle("exo:peek:hide", () => {
    hidePeekWindow();
    return { ok: true };
  });
  ipcMain.handle("exo:peek:set-blur-lock", (_event, locked) => setPeekBlurLocked(Boolean(locked)));
  ipcMain.handle("exo:corner:dismiss", () => {
    dismissCornerDecision();
    return { ok: true };
  });

  ipcMain.handle("exo:shell:open-external", async (_event, rawUrl) => {
    if (!isSafeExternalUrl(rawUrl)) {
      return { ok: false, error: "仅支持打开 http、https 或 exo 链接" };
    }
    try {
      await shell.openExternal(String(rawUrl).trim());
      return { ok: true };
    } catch {
      return { ok: false, error: "未能打开外部链接" };
    }
  });

  ipcMain.handle("exo:clipboard:write", (_event, text) => {
    clipboard.writeText(String(text ?? ""));
    return { ok: true };
  });

  ipcMain.handle("exo:settings:get", () => ({
    ...settingsStore.get(),
    version: APP_VERSION,
    isPackaged: app.isPackaged,
    coreOrigin: coreManager.getCoreOrigin(),
  }));

  ipcMain.handle("exo:settings:set-auto-launch", (_event, enabled) => applyAutoLaunchSetting(enabled));
  ipcMain.handle("exo-desktop:get-auto-launch", () => getAutoLaunchState());
  ipcMain.handle("exo-desktop:set-auto-launch", (_event, enabled) => applyAutoLaunchSetting(enabled));

  ipcMain.handle("exo-desktop:pick-directory", async (event, rawOpts) => {
    try {
      const opts = rawOpts && typeof rawOpts === "object" ? rawOpts : {};
      const win = BrowserWindow.fromWebContents(event.sender);
      const dialogOpts = {
        title: typeof opts.title === "string" && opts.title.trim() ? opts.title.trim().slice(0, 80) : "选择文件夹",
        properties: ["openDirectory", "createDirectory"],
      };
      if (typeof opts.defaultPath === "string" && opts.defaultPath.trim()) {
        dialogOpts.defaultPath = opts.defaultPath.trim().slice(0, 600);
      }
      if (typeof opts.buttonLabel === "string" && opts.buttonLabel.trim()) {
        dialogOpts.buttonLabel = opts.buttonLabel.trim().slice(0, 32);
      }
      const res = (win && !win.isDestroyed())
        ? await dialog.showOpenDialog(win, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);
      if (res.canceled || !Array.isArray(res.filePaths) || !res.filePaths[0]) {
        return { ok: true, canceled: true, path: "" };
      }
      const pickedPath = String(res.filePaths[0]);
      return { ok: true, canceled: false, path: pickedPath, fileName: basename(pickedPath) };
    } catch {
      return { ok: false, canceled: true, path: "", error: "未能打开系统文件夹选择器" };
    }
  });

  ipcMain.handle("exo-desktop:pick-file", async (event, rawOpts) => {
    try {
      const opts = rawOpts && typeof rawOpts === "object" ? rawOpts : {};
      const win = BrowserWindow.fromWebContents(event.sender);
      const dialogOpts = {
        title: typeof opts.title === "string" && opts.title.trim() ? opts.title.trim().slice(0, 80) : "选择文件",
        properties: ["openFile"],
      };
      if (typeof opts.defaultPath === "string" && opts.defaultPath.trim()) {
        dialogOpts.defaultPath = opts.defaultPath.trim().slice(0, 600);
      }
      if (typeof opts.buttonLabel === "string" && opts.buttonLabel.trim()) {
        dialogOpts.buttonLabel = opts.buttonLabel.trim().slice(0, 32);
      }
      const filters = sanitizeDialogFilters(opts.filters);
      if (filters) dialogOpts.filters = filters;
      const res = (win && !win.isDestroyed())
        ? await dialog.showOpenDialog(win, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);
      if (res.canceled || !Array.isArray(res.filePaths) || !res.filePaths[0]) {
        return { ok: true, canceled: true, path: "" };
      }
      const pickedPath = String(res.filePaths[0]);
      const out = { ok: true, canceled: false, path: pickedPath, fileName: basename(pickedPath) };
      if (opts.readText === true) {
        try {
          Object.assign(out, readUserPickedTextFile(pickedPath, opts.maxBytes));
        } catch {
          out.textRead = false;
          out.textError = "未能读取所选文件内容";
        }
      }
      return out;
    } catch {
      return { ok: false, canceled: true, path: "", error: "未能打开系统文件选择器" };
    }
  });
  ipcMain.handle("exo:settings:set-edge-tab-visible", (_event, visible) => ({
    ok: true,
    settings: setEdgeTabVisibility(visible),
  }));
  ipcMain.handle("exo:settings:set-shortcut", (_event, accelerator) => registerPeekShortcut(accelerator));
  ipcMain.handle("exo:update:check", () => runUpdateCheckAndNotify());

  // Edge Tab dedicated channels
  ipcMain.on("exo:edge-tab:toggle-peek", () => {
    togglePeekWindow({ fromEdgeTab: true });
  });

  ipcMain.on("exo:edge-tab:open-peek-drop", (_event, payload) => {
    void showPeekWindow(payload && typeof payload === "object" ? payload : null);
  });

  ipcMain.on("exo:edge-tab:move-y", (_event, screenY) => {
    if (!edgeTabWindow || edgeTabWindow.isDestroyed() || !Number.isFinite(screenY)) return;
    const wa = screen.getPrimaryDisplay().workArea;
    const minY = wa.y + 12;
    const maxY = Math.max(minY, wa.y + wa.height - EDGE_TAB_HEIGHT - 12);
    const nextY = Math.max(minY, Math.min(maxY, Math.round(screenY - EDGE_TAB_HEIGHT / 2)));
    edgeTabWindow.setBounds({
      x: wa.x + wa.width - EDGE_TAB_WIDTH,
      y: nextY,
      width: EDGE_TAB_WIDTH,
      height: EDGE_TAB_HEIGHT,
    });
  });

  ipcMain.on("exo:edge-tab:commit-y", () => {
    if (!edgeTabWindow || edgeTabWindow.isDestroyed()) return;
    const wa = screen.getPrimaryDisplay().workArea;
    const b = edgeTabWindow.getBounds();
    const ratio = (b.y + b.height / 2 - wa.y) / Math.max(1, wa.height);
    settingsStore.update({ edgeTabYRatio: ratio });
  });

  ipcMain.on("exo:edge-tab:context-menu", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const menu = Menu.buildFromTemplate([
      { label: "展开快捷对话", click: () => { void showPeekWindow(); } },
      { label: "打开主窗口", click: () => { void openMainWindowFromShell({ source: "edge-tab-menu", hidePeek: true }); } },
      { type: "separator" },
      { label: "暂时隐藏到托盘", click: () => setEdgeTabVisibility(false) },
    ]);
    menu.popup({ window: win || undefined });
  });
}

app.on("second-instance", () => {
  void openMainWindowFromShell({ source: "second-instance", hidePeek: true });
});

app.on("window-all-closed", () => {
  // Keep alive in system tray & edge tab unless user explicitly clicked quit
  if (isQuitting) app.quit();
});

let cleanedUp = false;
function performGracefulShutdown(exitCode = 0) {
  isQuitting = true;
  if (cleanedUp) return;
  cleanedUp = true;

  pollingStarted = false;
  clearStatusPollTimer();
  try {
    powerMonitorDisposer?.();
  } catch {
    // ignore
  }
  try {
    globalShortcut.unregisterAll();
  } catch {
    // ignore
  }
  try {
    decisionIsland?.dispose?.();
  } catch {
    // ignore
  }
  decisionIsland = null;
  for (const win of [cornerWindow, peekWindow, edgeTabWindow, mainWindow]) {
    if (win && !win.isDestroyed()) {
      try {
        win.destroy();
      } catch {
        // ignore
      }
    }
  }
  cornerWindow = null;
  peekWindow = null;
  edgeTabWindow = null;
  mainWindow = null;

  if (tray && !tray.isDestroyed()) {
    try {
      tray.destroy();
    } catch {
      // ignore
    }
  }
  tray = null;

  const hardExitTimer = setTimeout(() => {
    app.exit(exitCode);
  }, 3000);
  hardExitTimer.unref?.();

  void coreManager.stopManagedCore().finally(() => {
    clearTimeout(hardExitTimer);
    app.exit(exitCode);
  });
}

app.on("before-quit", (event) => {
  isQuitting = true;
  if (cleanedUp) return;
  event.preventDefault();
  performGracefulShutdown(0);
});

async function runAutomatedCaptureMode(core) {
  const outDir = resolve(CAPTURE_DIR);
  mkdirSync(outDir, { recursive: true });

  const consoleErrors = [];
  const pageErrors = [];
  const preloadErrors = [];
  const crashes = [];
  const shots = [];

  const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

  function attachCaptureObservers(win, tag) {
    win.webContents.on("console-message", (...args) => {
      // Compatible with both Electron 35+ (details object) and legacy (event, level, message, line, sourceId)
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
      if (isError) {
        consoleErrors.push({ tag, message, sourceId, line });
      }
    });
    win.webContents.on("preload-error", (_e, p, err) => {
      preloadErrors.push({ tag, path: p, error: err instanceof Error ? err.message : String(err) });
    });
    win.webContents.on("render-process-gone", (_e, details) => {
      crashes.push({ tag, reason: details?.reason || "unknown", exitCode: details?.exitCode ?? null });
    });
  }

  async function installPageErrorHook(win) {
    await win.webContents.executeJavaScript(`(() => {
      if (window.__EXO_CAP_ERR_HOOKED__) return;
      window.__EXO_CAP_ERR_HOOKED__ = true;
      window.__EXO_CAP_PAGE_ERRORS__ = [];
      window.addEventListener("error", (ev) => {
        window.__EXO_CAP_PAGE_ERRORS__.push(String(ev.message || (ev.error && ev.error.message) || "unknown error"));
      });
      window.addEventListener("unhandledrejection", (ev) => {
        const r = ev.reason;
        window.__EXO_CAP_PAGE_ERRORS__.push(String((r && r.message) || r || "unhandledrejection"));
      });
    })();`).catch(() => {});
  }

  async function collectPageErrors(win, tag) {
    try {
      const list = await win.webContents.executeJavaScript("window.__EXO_CAP_PAGE_ERRORS__ || []");
      if (Array.isArray(list)) {
        for (const msg of list) pageErrors.push({ tag, message: String(msg) });
      }
    } catch {
      // ignore
    }
  }

  function waitLoadFinish(win, timeoutMs = 12_000) {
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

  async function waitForCondition(win, jsExpr, timeoutMs = 10_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (win.isDestroyed()) return false;
      try {
        const ok = await win.webContents.executeJavaScript(`Boolean(${jsExpr})`);
        if (ok) return true;
      } catch {
        // retry
      }
      await sleepMs(150);
    }
    return false;
  }

  async function waitFramesAndCapture(win, filename, tag) {
    await win.webContents.executeJavaScript(
      "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))",
    ).catch(() => {});
    await sleepMs(380);
    const img = await win.webContents.capturePage();
    const png = img.toPNG();
    const filePath = join(outDir, filename);
    writeFileSync(filePath, png);
    const size = img.getSize();
    shots.push({ tag, filename, path: filePath, bytes: png.byteLength, width: size.width, height: size.height });
    return filePath;
  }

  const origin = core.origin;
  const cleanupWindows = [];
  let fatalError = "";

  try {
    // 1. Main Window: first-run light mode
    const mWin = createMainWindow({
      url: `${origin}/?theme=light`,
      backgroundColor: "#f7f8fa",
    });
    cleanupWindows.push(mWin);
    attachCaptureObservers(mWin, "main");
    await waitLoadFinish(mWin, 12_000);
    await installPageErrorHook(mWin);
    await waitForCondition(
      mWin,
      `document.documentElement.getAttribute("data-theme") === "light" && document.querySelector("[data-open-kits]")`,
      10_000,
    );
    mWin.showInactive();
    await sleepMs(600);
    await waitFramesAndCapture(mWin, "01_desktop_main_firstrun_light.png", "main_firstrun_light");

    // 2. Main Window: open offline built-in kits modal & run offline de-AI slop check
    await mWin.webContents.executeJavaScript(`(() => {
      const btn = document.querySelector('[data-open-kits]');
      if (btn) btn.click();
    })();`);
    await waitForCondition(
      mWin,
      `document.getElementById("kitsModal")?.classList.contains("open") && !document.getElementById("kitsSlopCard")?.classList.contains("hidden") && (document.getElementById("kitsDocContent")?.textContent || "").length > 60`,
      10_000,
    );
    const sampleDraft = [
      "综上所述，本研究旨在深度赋能并全方位探索催化反应机制的演进规律。",
      "首先，值得注意的是，该策略在很大程度上展现了显著的优势——这不仅打破了传统方法的局限性，而且为未来的研究开辟了新的视野！",
      "其次，总而言之，实验结果充分印证了该方案的卓越性能，具有里程碑式的重要意义。",
    ].join("\n\n");
    await mWin.webContents.executeJavaScript(`(() => {
      const ta = document.getElementById("kitsSlopInput");
      if (ta) {
        ta.value = ${JSON.stringify(sampleDraft)};
        ta.dispatchEvent(new Event("input", { bubbles: true }));
      }
      const runBtn = document.getElementById("kitsSlopRunBtn");
      if (runBtn) runBtn.click();
    })();`);
    await waitForCondition(
      mWin,
      `!document.getElementById("kitsSlopResult")?.classList.contains("hidden") && (document.getElementById("kitsSlopResult")?.textContent || "").includes("共检查")`,
      10_000,
    );
    await mWin.webContents.executeJavaScript(`(() => {
      const body = document.querySelector(".kits-modal-body");
      if (body) body.scrollTop = body.scrollHeight;
    })();`);
    await sleepMs(350);
    await waitFramesAndCapture(mWin, "02_desktop_kits_modal_light.png", "kits_modal_light");
    await collectPageErrors(mWin, "main");
    mWin.hide();
    mWin.destroy();

    // 3. Peek Window: dark mode translucent glass
    const pWin = new BrowserWindow({
      width: PEEK_WIDTH,
      height: PEEK_HEIGHT,
      frame: false,
      transparent: true,
      hasShadow: true,
      resizable: false,
      skipTaskbar: true,
      show: false,
      title: "外骨骼快捷对话",
      icon: getWindowIcon(),
      webPreferences: {
        preload: PRELOAD_PATH,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        additionalArguments: [`--exo-version=${APP_VERSION}`],
      },
    });
    cleanupWindows.push(pWin);
    attachCaptureObservers(pWin, "peek");
    await pWin.loadURL(`${origin}/peek?theme=dark`);
    await installPageErrorHook(pWin);
    await waitForCondition(
      pWin,
      `document.documentElement.getAttribute("data-theme") === "dark" && document.documentElement.getAttribute("data-desktop-app") === "1"`,
      8_000,
    );
    pWin.center();
    pWin.showInactive();
    await sleepMs(450);
    await waitFramesAndCapture(pWin, "03_desktop_peek_window_dark.png", "peek_window_dark");
    await collectPageErrors(pWin, "peek");
    pWin.hide();
    pWin.destroy();

    // 4. Corner Decision Window: light mode with a real pending question in isolated core
    const qRes = await coreManager.fetchCoreJson("/api/workbench-v2/tool", {
      method: "POST",
      body: {
        name: "wb_ticket",
        args: {
          action: "open_question",
          topic: "改稿前自动备份确认",
          question: "即将对《第三章_结果与讨论.docx》执行去 AI 味儿改写，是否先保存原始版本以便随时一键退回？",
          options: ["同意并留备份", "先看差异", "暂不改动"],
        },
      },
      timeoutMs: 5000,
    });
    if (!qRes.ok || !qRes.data?.ok) {
      throw new Error(`创建隔离待确认事项失败: ${JSON.stringify(qRes)}`);
    }

    const cWin = new BrowserWindow({
      width: CORNER_WIDTH,
      height: CORNER_HEIGHT,
      frame: false,
      transparent: true,
      hasShadow: true,
      resizable: false,
      skipTaskbar: true,
      show: false,
      title: "外骨骼待确认",
      icon: getWindowIcon(),
      webPreferences: {
        preload: PRELOAD_PATH,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        additionalArguments: [`--exo-version=${APP_VERSION}`],
      },
    });
    cleanupWindows.push(cWin);
    attachCaptureObservers(cWin, "corner");
    await cWin.loadURL(`${origin}/corner-decision?theme=light`);
    await installPageErrorHook(cWin);
    await waitForCondition(
      cWin,
      `(document.getElementById("qTitle")?.textContent || "").includes("改稿前自动备份确认") && document.querySelectorAll("#qActs button").length >= 2`,
      10_000,
    );
    cWin.setBounds(computeCornerBounds());
    cWin.showInactive();
    await sleepMs(450);
    await waitFramesAndCapture(cWin, "04_desktop_corner_decision_light.png", "corner_decision_light");
    await collectPageErrors(cWin, "corner");
    cWin.hide();
    cWin.destroy();
  } catch (err) {
    fatalError = err instanceof Error ? err.stack || err.message : String(err);
  } finally {
    for (const w of cleanupWindows) {
      if (w && !w.isDestroyed()) {
        try { w.destroy(); } catch {}
      }
    }
  }

  const ok = Boolean(
    !fatalError
      && shots.length === 4
      && shots.every((s) => s.bytes > 2000)
      && consoleErrors.length === 0
      && pageErrors.length === 0
      && preloadErrors.length === 0
      && crashes.length === 0,
  );
  const report = {
    ok,
    electronVersion: process.versions.electron,
    appVersion: APP_VERSION,
    isolated: isolation.isIsolated,
    exoHome: isolation.exoHome,
    coreOrigin: origin,
    shots,
    consoleErrors,
    pageErrors,
    preloadErrors,
    crashes,
    ...(fatalError ? { fatalError } : {}),
  };
  try {
    writeFileSync(join(outDir, "capture-report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  } catch {
    // ignore
  }
  console.log(`[EXO_DESKTOP_CAPTURE] ${JSON.stringify(report)}`);
  performGracefulShutdown(ok ? 0 : 1);
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  installPowerMonitorSelfHeal();
  nativeTheme.on("updated", () => broadcastThemeChange());
  screen.on("display-metrics-changed", () => {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
      mainWindowLifecycle.ensureWindowOnScreen(mainWindow);
    }
    if (edgeTabWindow && !edgeTabWindow.isDestroyed()) {
      edgeTabWindow.setBounds(computeEdgeTabBounds());
    }
    if (cornerWindow && !cornerWindow.isDestroyed() && cornerWindow.isVisible()) {
      cornerWindow.setBounds(computeCornerBounds());
    }
    decisionIsland?.reposition?.();
  });

  const core = await coreManager.ensureCoreStarted();
  liveState.online = Boolean(core?.origin);
  const settings = settingsStore.get();

  if (app.isPackaged && !isolation.isIsolated) {
    applyAutoLaunchSetting(settings.autoLaunch);
  }

  if (IS_E2E_MODE) {
    const { runDesktopE2eScenario } = await import("./e2e-runner.mjs");
    await runDesktopE2eScenario({
      scenario: E2E_SCENARIO,
      captureDir: CAPTURE_DIR || join(isolation.exoHome, "e2e-shots"),
      reportFile: process.env.EXO_E2E_REPORT_FILE?.trim() || "",
      fakeHome: process.env.EXO_E2E_FAKE_HOME?.trim() || "",
      app,
      BrowserWindow,
      screen,
      core,
      coreManager,
      isolation,
      appVersion: APP_VERSION,
      createMainWindow,
      openMainWindowFromShell,
      bringMainWindowToFront,
      showPeekWindow,
      hidePeekWindow,
      getMainWindow: () => mainWindow,
      getPeekWindow: () => peekWindow,
      performGracefulShutdown,
    });
    return;
  }

  if (IS_CAPTURE_MODE) {
    await runAutomatedCaptureMode(core);
    return;
  }

  createAppTray();
  if (settings.edgeTabVisible) {
    createEdgeTabWindow();
  }
  registerPeekShortcut(settings.shortcut || "Alt+Space");
  startStatusPolling();
  decisionIsland = createDecisionIslandManager({
    BrowserWindow,
    clipboard,
    ipcMain,
    nativeTheme,
    screen,
    coreManager,
    openMainWindow: () => openMainWindowFromShell({ source: "decision-island", hidePeek: true }),
    resourcesPath: process.resourcesPath,
    disabled: IS_SMOKE_MODE || IS_CAPTURE_MODE || IS_E2E_MODE,
  });
  void decisionIsland.start();

  const silentStart = process.argv.includes("--silent-start");
  if (!silentStart) {
    await openMainWindowFromShell({ source: "startup", hidePeek: false });
  }

  if (IS_SMOKE_MODE) {
    const preloadErrors = [];
    for (const w of [mainWindow, edgeTabWindow]) {
      if (!w || w.isDestroyed()) continue;
      w.webContents.on("preload-error", (_e, p, err) => {
        preloadErrors.push({ path: p, error: err instanceof Error ? err.message : String(err) });
      });
    }

    const waitReady = (win, timeoutMs = 4000) => new Promise((resolveWait) => {
      if (!win || win.isDestroyed()) { resolveWait("destroyed"); return; }
      if (!win.webContents.isLoading()) { resolveWait("loaded"); return; }
      const done = (tag) => { clearTimeout(t); resolveWait(tag); };
      const t = setTimeout(() => done("timeout"), timeoutMs);
      win.webContents.once("did-finish-load", () => done("did-finish-load"));
      win.webContents.once("did-fail-load", () => done("did-fail-load"));
    });

    const evalWithTimeout = (win, code, timeoutMs = 3000) => Promise.race([
      win.webContents.executeJavaScript(code),
      new Promise((r) => setTimeout(() => r("__EVAL_TIMEOUT__"), timeoutMs)),
    ]);

    const mainLoadState = await waitReady(mainWindow, 5000);
    const edgeLoadState = await waitReady(edgeTabWindow, 3000);

    let bridgeOk = false;
    let bridgeKeys = [];
    let edgeBridgeOk = false;
    let edgeKeys = [];
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        const res = await evalWithTimeout(
          mainWindow,
          "window.__EXO_DESKTOP__ ? Object.keys(window.__EXO_DESKTOP__) : []",
        );
        if (Array.isArray(res)) {
          bridgeKeys = res;
          bridgeOk = [
            "isDesktopApp",
            "minimizeWindow",
            "toggleMaximizeWindow",
            "toggleMaximize",
            "closeToTray",
            "hideToEdge",
            "openMainWindow",
            "togglePeekWindow",
            "hidePeekWindow",
            "dismissCornerDecision",
            "openExternal",
            "copyText",
            "getSettings",
            "setAutoLaunch",
            "setEdgeTabVisible",
            "setShortcut",
            "checkForUpdate",
            "onThemeChanged",
          ].every((k) => bridgeKeys.includes(k));
        }
      } catch {
        bridgeOk = false;
      }
    }
    if (edgeTabWindow && !edgeTabWindow.isDestroyed()) {
      try {
        const res = await evalWithTimeout(
          edgeTabWindow,
          "window.__EXO_EDGE_TAB__ ? Object.keys(window.__EXO_EDGE_TAB__) : []",
        );
        if (Array.isArray(res)) {
          edgeKeys = res;
          edgeBridgeOk = edgeKeys.includes("togglePeek") && edgeKeys.includes("moveY");
        }
      } catch {
        edgeBridgeOk = false;
      }
    }
    const summary = {
      ok: Boolean(core?.origin && bridgeOk && edgeBridgeOk && preloadErrors.length === 0),
      electronVersion: process.versions.electron,
      appVersion: APP_VERSION,
      isolated: isolation.isIsolated,
      coreOrigin: core.origin,
      coreReused: Boolean(core.reused),
      trayCreated: Boolean(tray && !tray.isDestroyed()),
      edgeTabCreated: Boolean(edgeTabWindow && !edgeTabWindow.isDestroyed()),
      mainLoadState,
      edgeLoadState,
      edgeBridgeOk,
      edgeKeys,
      bridgeOk,
      bridgeKeysCount: bridgeKeys.length,
      preloadErrors,
      liveStatus: liveState.status,
    };
    const outFile = process.env.EXO_DESKTOP_SMOKE_OUT?.trim();
    if (outFile) {
      try { writeFileSync(outFile, JSON.stringify(summary, null, 2), "utf8"); } catch {}
    }
    console.log(`[EXO_DESKTOP_SMOKE] ${JSON.stringify(summary)}`);
    performGracefulShutdown(summary.ok ? 0 : 1);
    return;
  }

  // Gentle background update check 15s after launch in normal interactive mode
  if (!isolation.isIsolated) {
    const updateTimer = setTimeout(() => {
      void runUpdateCheckAndNotify();
    }, 15_000);
    updateTimer.unref?.();
  }
}).catch((err) => {
  console.error("[exoskeleton-desktop] 启动失败:", err instanceof Error ? err.stack || err.message : String(err));
  isQuitting = true;
  app.exit(1);
});
