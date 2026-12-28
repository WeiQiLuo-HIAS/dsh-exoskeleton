#!/usr/bin/env node
/**
 * Comprehensive verification suite for:
 *  1. Pure 5-state Main Window lifecycle & peek->open-main ordering (`window-lifecycle.mjs`):
 *     - Newly created window (ready-to-show)
 *     - Already visible but occluded by a fullscreen app (pop-up-menu alwaysOnTop pulse -> auto restore false,
 *       including rapid double-click pulse safety)
 *     - Minimized window (restore -> front)
 *     - Off-screen bounds after monitor disconnect (auto-recenter into primary workArea)
 *     - Slow load / did-fail-load 1000ms fallback reveal (never stuck invisible)
 *     - Core restart port change URL resync (and zero redundant reload when origin unchanged)
 *     - Peek blur guard & exact ordering: activate mainWindow BEFORE hiding peekWindow
 *  2. Peek UI script & error-fallback behavior (`daemon/peek-ui.mjs`)
 *  3. Isolated real Electron shell test (`--isolated`, temp `EXOSKELETON_HOME`, never touches user PID or 18956):
 *     - Real fullscreen occluder window covering visible mainWindow
 *     - Real DOM clicks on 「记住一条习惯」「连手机」「停下」「添加附件」「打开完整窗口」
 *     - Real window focus, visibility, alwaysOnTop auto-restore, minimized/off-screen/recreated states, 0 errors
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  computeCenteredBoundsOnWorkArea,
  createMainWindowLifecycle,
  ensureWindowOnScreen,
  isBoundsVisibleOnDisplays,
  resolveMainWindowCloseBehavior,
} from "../src/window-lifecycle.mjs";
import { renderCornerDecisionHtml, renderPeekHtml } from "../../../daemon/peek-ui.mjs";
import vm from "node:vm";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(TEST_DIR, "..");

function createFakeTimers() {
  let nowMs = 1000;
  let nextId = 1;
  const tasks = new Map();
  return {
    now: () => nowMs,
    setTimer(fn, ms) {
      const id = nextId++;
      tasks.set(id, { id, at: nowMs + Math.max(0, Number(ms) || 0), fn });
      return { id, unref() {} };
    },
    clearTimer(handle) {
      if (handle && typeof handle === "object") tasks.delete(handle.id);
    },
    advance(ms) {
      const target = nowMs + ms;
      while (true) {
        let next = null;
        for (const t of tasks.values()) {
          if (t.at <= target && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) {
            next = t;
          }
        }
        if (!next) break;
        tasks.delete(next.id);
        nowMs = next.at;
        next.fn();
      }
      nowMs = target;
    },
    pendingCount: () => tasks.size,
  };
}

function createMockWindow(log, {
  name = "main",
  visible = false,
  minimized = false,
  maximized = false,
  alwaysOnTop = false,
  bounds = { x: 100, y: 80, width: 1180, height: 780 },
  url = "",
} = {}) {
  const emitter = new EventEmitter();
  const webContentsEmitter = new EventEmitter();
  let destroyed = false;
  let curVisible = visible;
  let curMinimized = minimized;
  let curMaximized = maximized;
  let curAlwaysOnTop = alwaysOnTop;
  let curFocused = false;
  let curBounds = { ...bounds };
  let curUrl = url;

  const win = {
    on: emitter.on.bind(emitter),
    once: emitter.once.bind(emitter),
    emit: emitter.emit.bind(emitter),
    isDestroyed: () => destroyed,
    isVisible: () => curVisible,
    isMinimized: () => curMinimized,
    isMaximized: () => curMaximized,
    isAlwaysOnTop: () => curAlwaysOnTop,
    isFocused: () => curFocused,
    getBounds: () => ({ ...curBounds }),
    setBounds(b) {
      curBounds = { ...b };
      log.push(`${name}.setBounds(${b.x},${b.y},${b.width},${b.height})`);
    },
    unmaximize() {
      curMaximized = false;
      log.push(`${name}.unmaximize`);
    },
    restore() {
      curMinimized = false;
      log.push(`${name}.restore`);
    },
    show() {
      curVisible = true;
      log.push(`${name}.show`);
    },
    hide() {
      curVisible = false;
      curFocused = false;
      log.push(`${name}.hide`);
    },
    focus() {
      curFocused = true;
      log.push(`${name}.focus`);
    },
    moveTop() {
      log.push(`${name}.moveTop`);
    },
    setAlwaysOnTop(flag, level) {
      curAlwaysOnTop = Boolean(flag);
      log.push(`${name}.setAlwaysOnTop(${Boolean(flag)}${level ? `,${level}` : ""})`);
    },
    loadURL(nextUrl) {
      curUrl = nextUrl;
      log.push(`${name}.loadURL(${nextUrl})`);
      return Promise.resolve();
    },
    destroy() {
      destroyed = true;
      curVisible = false;
      curFocused = false;
      emitter.emit("closed");
    },
    webContents: {
      on: webContentsEmitter.on.bind(webContentsEmitter),
      once: webContentsEmitter.once.bind(webContentsEmitter),
      emit: webContentsEmitter.emit.bind(webContentsEmitter),
      getURL: () => curUrl,
    },
  };
  return win;
}

test("geometry helpers detect off-screen bounds and recenter cleanly inside primary workArea", () => {
  const displays = [
    { workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
    { workArea: { x: 1920, y: 0, width: 1920, height: 1040 } },
  ];
  assert.equal(isBoundsVisibleOnDisplays({ x: 100, y: 80, width: 1180, height: 780 }, displays), true);
  assert.equal(isBoundsVisibleOnDisplays({ x: 2050, y: 120, width: 1180, height: 780 }, displays), true);
  // Disconnected secondary display coordinates
  assert.equal(isBoundsVisibleOnDisplays({ x: 2050, y: 120, width: 1180, height: 780 }, [displays[0]]), false);
  // Negative off-screen coordinates
  assert.equal(isBoundsVisibleOnDisplays({ x: -3000, y: -2000, width: 1180, height: 780 }, [displays[0]]), false);
  // Titlebar dragged above top edge
  assert.equal(isBoundsVisibleOnDisplays({ x: 200, y: -100, width: 1180, height: 780 }, [displays[0]]), false);

  const centered = computeCenteredBoundsOnWorkArea({ x: 0, y: 0, width: 1366, height: 728 }, { width: 1600, height: 900 });
  assert.deepEqual(centered, { x: 0, y: 0, width: 1366, height: 728 });

  const log = [];
  const offWin = createMockWindow(log, { maximized: true, bounds: { x: -4000, y: 100, width: 1180, height: 780 } });
  const moved = ensureWindowOnScreen(offWin, {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
    getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }],
  });
  assert.equal(moved, true);
  assert.equal(offWin.isMaximized(), false);
  assert.deepEqual(offWin.getBounds(), { x: 370, y: 130, width: 1180, height: 780 });
});

test("5-state lifecycle: already-visible occluded window pulls to front before hiding peek, restores alwaysOnTop=false even on rapid double-click", async () => {
  const timers = createFakeTimers();
  const log = [];
  let peekVisible = true;
  const mainWin = createMockWindow(log, {
    name: "main",
    visible: true,
    minimized: false,
    alwaysOnTop: false,
    url: "http://127.0.0.1:18956/",
  });

  const lifecycle = createMainWindowLifecycle({
    screen: {
      getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
      getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }],
    },
    app: { focus: (opts) => log.push(`app.focus(${JSON.stringify(opts)})`) },
    coreManager: {
      getCoreOrigin: () => "http://127.0.0.1:18956",
      ensureCoreStarted: async () => ({ ok: true, origin: "http://127.0.0.1:18956" }),
    },
    createWindow: () => { throw new Error("should reuse existing mainWindow"); },
    getMainWindow: () => mainWin,
    isPeekVisible: () => peekVisible,
    hidePeekWindow: () => {
      peekVisible = false;
      log.push("peek.hide");
    },
    onMainActivated: () => log.push("onMainActivated"),
    now: timers.now,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  const res = await lifecycle.openMainWindowFromShell({ source: "peek-ipc", hidePeek: true });
  assert.equal(res.ok, true);
  assert.equal(res.created, false);
  assert.equal(res.reloadedUrl, false, "must not reload existing main window when origin did not change");
  assert.equal(peekVisible, false);
  assert.equal(lifecycle.isOpeningMainGuardActive(), true, "openingMainUntil guard must protect peek blur during handoff");

  // Verify exact order: main activation & alwaysOnTop pulse happen strictly BEFORE peek.hide
  const pulseIdx = log.indexOf("main.setAlwaysOnTop(true,pop-up-menu)");
  const moveTopIdx = log.indexOf("main.moveTop");
  const focusIdx = log.indexOf("main.focus");
  const appFocusIdx = log.indexOf('app.focus({"steal":true})');
  const peekHideIdx = log.indexOf("peek.hide");
  assert.ok(pulseIdx >= 0 && moveTopIdx > pulseIdx && focusIdx > moveTopIdx && appFocusIdx > focusIdx);
  assert.ok(peekHideIdx > appFocusIdx, `peek.hide must run AFTER mainWindow activation (log=${log.join(" -> ")})`);
  assert.equal(mainWin.isAlwaysOnTop(), true, "mainWindow should be briefly elevated during 120ms pulse");

  // Rapid second click during the 120ms pulse must preserve baseline originalAlwaysOnTop=false
  timers.advance(50);
  await lifecycle.openMainWindowFromShell({ source: "peek-ipc", hidePeek: true });
  assert.equal(mainWin.isAlwaysOnTop(), true);
  timers.advance(80);
  assert.equal(mainWin.isAlwaysOnTop(), true, "timer reset on second click should not expire early");
  timers.advance(50);
  assert.equal(mainWin.isAlwaysOnTop(), false, "alwaysOnTop MUST restore to false after pulse ends");
});

test("5-state lifecycle: minimized, off-screen, and core port change all recover cleanly", async () => {
  const timers = createFakeTimers();
  const log = [];
  let origin = "http://127.0.0.1:41002";
  const mainWin = createMockWindow(log, {
    name: "main",
    visible: true,
    minimized: true,
    bounds: { x: -5000, y: -5000, width: 1180, height: 780 },
    url: "http://127.0.0.1:41001/",
  });

  const lifecycle = createMainWindowLifecycle({
    screen: {
      getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
      getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }],
    },
    app: { focus: () => {} },
    coreManager: {
      getCoreOrigin: () => origin,
      ensureCoreStarted: async () => ({ ok: true, origin }),
    },
    createWindow: () => { throw new Error("unexpected create"); },
    getMainWindow: () => mainWin,
    isPeekVisible: () => false,
    hidePeekWindow: () => {},
    now: timers.now,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  const res = await lifecycle.openMainWindowFromShell({ source: "tray-click" });
  assert.equal(res.ok, true);
  assert.equal(res.reloadedUrl, true, "changed core origin must trigger loadURL to latest origin");
  assert.equal(mainWin.webContents.getURL(), "http://127.0.0.1:41002/");
  assert.equal(mainWin.isMinimized(), false, "minimized main window must be restored");
  assert.equal(res.front.restored, true);
  assert.equal(res.front.recentered, true);
  assert.deepEqual(mainWin.getBounds(), { x: 370, y: 130, width: 1180, height: 780 });
  timers.advance(130);
  assert.equal(mainWin.isAlwaysOnTop(), false);
});

test("5-state lifecycle: newly created window reveals on ready-to-show, did-fail-load, or 1000ms fallback (never permanently hidden)", async () => {
  // Subcase A: ready-to-show fires normally at 180ms
  {
    const timers = createFakeTimers();
    const log = [];
    let mainWin = null;
    let peekVisible = true;
    const lifecycle = createMainWindowLifecycle({
      screen: {
        getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
        getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }],
      },
      app: { focus: () => log.push("app.focus") },
      coreManager: {
        getCoreOrigin: () => "http://127.0.0.1:18956",
        ensureCoreStarted: async () => ({ ok: true, origin: "http://127.0.0.1:18956" }),
      },
      createWindow: () => {
        mainWin = createMockWindow(log, { name: "newMain", visible: false });
        return mainWin;
      },
      getMainWindow: () => mainWin,
      isPeekVisible: () => peekVisible,
      hidePeekWindow: () => { peekVisible = false; log.push("peek.hide"); },
      now: timers.now,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    });

    const openPromise = lifecycle.openMainWindowFromShell({ source: "peek-ipc", hidePeek: true, waitUntilRevealed: true });
    await Promise.resolve();
    await Promise.resolve();
    assert.ok(mainWin, "new main window should be created");
    assert.equal(peekVisible, true, "peekWindow must stay alive until new mainWindow is ready to take foreground");
    assert.equal(lifecycle.isOpeningMainGuardActive(), true);

    timers.advance(180);
    mainWin.emit("ready-to-show");
    const res = await openPromise;
    assert.equal(res.ok, true);
    assert.equal(res.created, true);
    assert.equal(res.revealResult.trigger, "ready-to-show");
    assert.equal(mainWin.isVisible(), true);
    assert.equal(peekVisible, false);
    assert.ok(log.indexOf("newMain.focus") < log.indexOf("peek.hide"));
    timers.advance(130);
    assert.equal(mainWin.isAlwaysOnTop(), false);
  }

  // Subcase B: ready-to-show never fires (slow load) -> 1000ms fallback reveals window reliably
  {
    const timers = createFakeTimers();
    const log = [];
    let mainWin = null;
    let peekVisible = true;
    const lifecycle = createMainWindowLifecycle({
      screen: {
        getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
        getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }],
      },
      app: { focus: () => {} },
      coreManager: {
        getCoreOrigin: () => "http://127.0.0.1:18956",
        ensureCoreStarted: async () => ({ ok: true, origin: "http://127.0.0.1:18956" }),
      },
      createWindow: () => {
        mainWin = createMockWindow(log, { name: "slowMain", visible: false });
        return mainWin;
      },
      getMainWindow: () => mainWin,
      isPeekVisible: () => peekVisible,
      hidePeekWindow: () => { peekVisible = false; log.push("peek.hide"); },
      now: timers.now,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    });

    const openPromise = lifecycle.openMainWindowFromShell({ source: "peek-ipc", hidePeek: true, waitUntilRevealed: true });
    await Promise.resolve();
    await Promise.resolve();
    timers.advance(999);
    assert.equal(mainWin.isVisible(), false);
    timers.advance(1);
    const res = await openPromise;
    assert.equal(res.revealResult.trigger, "fallback-timeout");
    assert.equal(mainWin.isVisible(), true, "1000ms fallback timer must prevent permanently invisible window");
    assert.equal(peekVisible, false);
    timers.advance(130);
    assert.equal(mainWin.isAlwaysOnTop(), false);
  }

  // Subcase C: did-fail-load triggers immediate reveal onto reconnect page
  {
    const timers = createFakeTimers();
    const log = [];
    let mainWin = null;
    const lifecycle = createMainWindowLifecycle({
      screen: {
        getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
        getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }],
      },
      app: { focus: () => {} },
      coreManager: {
        getCoreOrigin: () => "http://127.0.0.1:18956",
        ensureCoreStarted: async () => ({ ok: true, origin: "http://127.0.0.1:18956" }),
      },
      createWindow: () => {
        mainWin = createMockWindow(log, { name: "failMain", visible: false });
        return mainWin;
      },
      getMainWindow: () => mainWin,
      isPeekVisible: () => false,
      hidePeekWindow: () => {},
      now: timers.now,
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    });

    const openPromise = lifecycle.openMainWindowFromShell({ source: "tray", waitUntilRevealed: true });
    await Promise.resolve();
    await Promise.resolve();
    mainWin.webContents.emit("did-fail-load", {}, -102, "ERR_CONNECTION_REFUSED", "http://127.0.0.1:18956/", true);
    const res = await openPromise;
    assert.equal(res.revealResult.trigger, "did-fail-load");
    assert.equal(mainWin.isVisible(), true);
    timers.advance(130);
    assert.equal(mainWin.isAlwaysOnTop(), false);
  }
});

test("peek-ui HTML compiles cleanly, stays concise, and handles openMain/phone/stop error feedback without silent drops", () => {
  const html = renderPeekHtml({ apiPrefix: "/api/workbench-v2" });
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 2);
  for (const code of scripts) {
    assert.doesNotThrow(() => new Function(code));
  }
  assert.ok(html.includes("openMainWindow"));
  assert.ok(html.includes("未能拉起完整窗口"));
  assert.ok(html.includes("复制配对链接"));
  assert.ok(html.includes("setPeekBlurLocked"));
  assert.ok(html.includes("onThemeChanged"), "peek-ui must subscribe to live exo:theme-changed updates");
  assert.ok(html.includes("peekStatusDot") && html.includes("peekStatusText"), "peek-ui must render real status dot & label");
  assert.ok(html.includes("/health") && html.includes("/api/exoskeleton/safety/status"), "peek-ui must bind live status to /health and safety/status");
  assert.ok(html.includes("safety.emergency_stop") && html.includes("safety.resumed"), "peek-ui must listen for real-time safety SSE events");

  const cornerHtml = renderCornerDecisionHtml({ apiPrefix: "/api/workbench-v2" });
  assert.ok(cornerHtml.includes("onThemeChanged"), "corner-decision must also subscribe to exo:theme-changed");
});

test("D5 regression: close-to-tray & hide preserve renderer state (no destroy/no quit), re-opening hidden window shows instantaneously without reload", async () => {
  // 1. Pure close/hide policy checks
  const onXDefault = resolveMainWindowCloseBehavior({ isQuitting: false, closeToTray: true, forceQuit: false, action: "close" });
  assert.equal(onXDefault.shouldHide, true);
  assert.equal(onXDefault.shouldDestroy, false);
  assert.equal(onXDefault.shouldQuit, false);
  assert.equal(onXDefault.preventDefault, true);

  const onHideBtn = resolveMainWindowCloseBehavior({ isQuitting: false, closeToTray: false, forceQuit: false, action: "hide" });
  assert.equal(onHideBtn.shouldHide, true);
  assert.equal(onHideBtn.shouldDestroy, false);
  assert.equal(onHideBtn.shouldQuit, false);

  const onExplicitQuit = resolveMainWindowCloseBehavior({ isQuitting: true, closeToTray: true, forceQuit: false, action: "close" });
  assert.equal(onExplicitQuit.shouldQuit, true);
  assert.equal(onExplicitQuit.preventDefault, false);

  const onForceQuit = resolveMainWindowCloseBehavior({ isQuitting: false, closeToTray: true, forceQuit: true, action: "close" });
  assert.equal(onForceQuit.shouldQuit, true);

  // 2. Hidden mainWindow re-opened via openMainWindowFromShell must reuse existing window without loadURL reload
  const timers = createFakeTimers();
  const log = [];
  const hiddenMainWin = createMockWindow(log, {
    name: "main",
    visible: false,
    minimized: false,
    url: "http://127.0.0.1:18956/",
  });
  const lifecycle = createMainWindowLifecycle({
    screen: {
      getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
      getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }],
    },
    app: { focus: (o) => log.push(`app.focus(${JSON.stringify(o)})`) },
    coreManager: {
      getCoreOrigin: () => "http://127.0.0.1:18956",
      ensureCoreStarted: async () => ({ ok: true, origin: "http://127.0.0.1:18956" }),
    },
    createWindow: () => { throw new Error("must not recreate hidden main window"); },
    getMainWindow: () => hiddenMainWin,
    isPeekVisible: () => false,
    hidePeekWindow: () => {},
    now: timers.now,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });

  const reopen = await lifecycle.openMainWindowFromShell({ source: "tray-click" });
  assert.equal(reopen.ok, true);
  assert.equal(reopen.created, false, "hidden window must be reused, not recreated");
  assert.equal(reopen.reloadedUrl, false, "hidden window must preserve renderer state without reloading URL");
  assert.equal(hiddenMainWin.isVisible(), true);
  assert.equal(hiddenMainWin.isFocused(), true);
  timers.advance(130);
  assert.equal(hiddenMainWin.isAlwaysOnTop(), false);

  // 3. Static contract checks on main.mjs & preload.mjs
  const mainSrc = readFileSync(join(DESKTOP_ROOT, "src", "main.mjs"), "utf8");
  const preloadSrc = readFileSync(join(DESKTOP_ROOT, "src", "preload.mjs"), "utf8");
  const closeHandlerMatch = mainSrc.match(/win\.on\("close",\s*\(event\)\s*=>\s*\{[\s\S]*?\}\);/);
  assert.ok(closeHandlerMatch, "main.mjs should attach close listener on mainWindow");
  assert.ok(!closeHandlerMatch[0].includes("win.destroy("), "mainWindow close handler must NOT call win.destroy()");
  assert.ok(mainSrc.includes('label: "彻底退出"'), "tray menu must offer explicit 彻底退出");
  assert.ok(!preloadSrc.includes("closeWindow: quitApp"), "preload closeWindow must not alias directly to quitApp");
  assert.ok(preloadSrc.includes("onStatusChanged"), "preload must expose onStatusChanged for live peek status");
});

test("D5 regression: /peek theme init script responds dynamically to exo:theme-changed instead of locking ?theme= forever", () => {
  const html = renderPeekHtml({ apiPrefix: "/api/workbench-v2" });
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const themeInitCode = scripts[0];

  const attrs = new Map();
  let themeCb = null;
  const ctx = {
    location: { search: "?theme=light", origin: "http://127.0.0.1:18956" },
    document: {
      documentElement: {
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => attrs.get(k) || null,
      },
    },
    window: null,
  };
  ctx.window = {
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    addEventListener: () => {},
    __EXO_DESKTOP__: {
      onThemeChanged: (cb) => { themeCb = cb; return () => {}; },
    },
  };
  vm.runInNewContext(themeInitCode, ctx);

  assert.equal(attrs.get("data-theme"), "light", "initial theme follows ?theme=light");
  assert.equal(attrs.get("data-desktop-app"), "1");
  assert.equal(typeof themeCb, "function", "must register __EXO_DESKTOP__.onThemeChanged listener");

  // Live switch light -> dark -> light via IPC callback
  themeCb({ theme: "dark", shouldUseDarkColors: true });
  assert.equal(attrs.get("data-theme"), "dark", "must live-switch to dark on exo:theme-changed");

  themeCb({ theme: "light", shouldUseDarkColors: false });
  assert.equal(attrs.get("data-theme"), "light", "must live-switch back to light on exo:theme-changed");
});

test("D5 regression: /peek live status indicator binds to /health, /safety/status, and SSE (no permanent fake green dot)", async () => {
  const html = renderPeekHtml({ apiPrefix: "/api/workbench-v2" });
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const mainScript = scripts[1];

  const makeEl = (id = "") => {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    return {
      id,
      style: {},
      value: "",
      textContent: "",
      innerHTML: "",
      title: "",
      disabled: false,
      hidden: false,
      readOnly: false,
      scrollTop: 0,
      scrollHeight: 0,
      files: [],
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) || null,
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
        contains: (c) => classes.has(c),
      },
      addEventListener: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      emit: (ev, arg) => {
        for (const fn of listeners.get(ev) || []) fn(arg);
      },
      replaceChildren: () => {},
      appendChild: () => {},
      append: () => {},
      focus: () => {},
      click: () => {},
      setSelectionRange: () => {},
    };
  };

  const elements = new Map();
  for (const id of [
    "feed", "emptyHint", "msgInput", "sendBtn", "attBar", "dropMask",
    "openMainBtn", "stopBtn", "hintPhoneBtn", "hintHabitBtn",
    "peekStatusDot", "peekStatusText", "peekBrand",
    "materialChoice", "materialTarget", "materialHelp",
    "attachmentSummary", "quickHints", "reloadTargets", "filePicker", "pickFiles",
  ]) {
    elements.set(id, makeEl(id));
  }
  elements.get("peekStatusDot").setAttribute("data-status", "checking");
  elements.get("peekStatusText").setAttribute("data-status", "checking");

  let mockHealthOk = true;
  let mockHalted = false;
  let createdEs = null;
  let statusIpcCb = null;

  class FakeEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      this.closed = false;
      createdEs = this;
    }
    addEventListener(ev, fn) {
      if (!this.listeners.has(ev)) this.listeners.set(ev, []);
      this.listeners.get(ev).push(fn);
    }
    emit(ev, data = {}) {
      for (const fn of this.listeners.get(ev) || []) fn({ data: JSON.stringify(data) });
    }
    close() { this.closed = true; }
  }

  const winListeners = new Map();
  const docListeners = new Map();
  const fakeWindow = {
    addEventListener: (ev, fn) => {
      if (!winListeners.has(ev)) winListeners.set(ev, []);
      winListeners.get(ev).push(fn);
    },
    __EXO_DESKTOP__: {
      onStatusChanged: (cb) => { statusIpcCb = cb; return () => {}; },
    },
  };
  const ctx = {
    window: fakeWindow,
    document: {
      hidden: false,
      getElementById: (id) => elements.get(id) || null,
      createElement: () => makeEl(),
      addEventListener: (ev, fn) => {
        if (!docListeners.has(ev)) docListeners.set(ev, []);
        docListeners.get(ev).push(fn);
      },
    },
    Option: function Option(text, value) { return { text, value }; },
    EventSource: FakeEventSource,
    setTimeout,
    clearTimeout,
    crypto: globalThis.crypto,
    fetch: async (url) => {
      if (url === "/health") {
        if (!mockHealthOk) throw new Error("ECONNREFUSED");
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
      }
      if (url === "/api/exoskeleton/safety/status") {
        if (!mockHealthOk) throw new Error("ECONNREFUSED");
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, halted: mockHalted, executionAllowed: !mockHalted }) };
      }
      return { ok: false, status: 404, text: async () => "{}" };
    },
  };

  vm.runInNewContext(mainScript, ctx);
  await new Promise((r) => setTimeout(r, 30));

  const dot = elements.get("peekStatusDot");
  const txt = elements.get("peekStatusText");
  const stopBtn = elements.get("stopBtn");

  // 1. Healthy & running -> online green
  assert.equal(dot.getAttribute("data-status"), "online");
  assert.equal(txt.textContent, "在线");
  assert.equal(stopBtn.textContent, "停下");
  assert.ok(createdEs && createdEs.url === "/api/workbench-v2/events");

  // 2. Real-time SSE safety.emergency_stop -> immediate stopped red (no fake green)
  mockHalted = true;
  createdEs.emit("safety.emergency_stop", { halted: true });
  assert.equal(dot.getAttribute("data-status"), "stopped");
  assert.equal(txt.textContent, "已停下");
  assert.equal(stopBtn.textContent, "恢复");

  // 3. Real-time SSE safety.resumed -> back to online
  mockHalted = false;
  createdEs.emit("safety.resumed", { halted: false });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(dot.getAttribute("data-status"), "online");
  assert.equal(txt.textContent, "在线");

  // 4. Core goes offline -> /health fails -> offline (never fake green)
  mockHealthOk = false;
  createdEs.onerror?.();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(dot.getAttribute("data-status"), "offline");
  assert.equal(txt.textContent, "离线");
  assert.equal(stopBtn.disabled, true);

  // 5. IPC status-changed callback also updates immediately
  assert.equal(typeof statusIpcCb, "function");
  mockHealthOk = true;
  statusIpcCb({ online: true, emergencyStopped: true, status: "stopped" });
  assert.equal(dot.getAttribute("data-status"), "stopped");
  assert.equal(txt.textContent, "已停下");

  // 6. beforeunload closes SSE cleanly
  for (const fn of winListeners.get("beforeunload") || []) fn();
  assert.equal(createdEs.closed, true);
});

test("real isolated Electron shell: peek buttons + fullscreen occluder / minimized / off-screen / recreated open-main", { timeout: 60_000 }, () => {
  const electronBin = join(
    DESKTOP_ROOT,
    "node_modules",
    "electron",
    "dist",
    process.platform === "win32" ? "electron.exe" : "electron",
  );
  assert.ok(existsSync(electronBin), `未找到本地测试 Electron 二进制：${electronBin}`);

  const tmpRoot = mkdtempSync(join(tmpdir(), "exo-desktop-peek-e2e-"));
  const tempHome = join(tmpRoot, "exo-home");
  const reportFile = join(tmpRoot, "report.json");
  mkdirSync(tempHome, { recursive: true });

  try {
    const run = spawnSync(electronBin, [".", "--isolated"], {
      cwd: DESKTOP_ROOT,
      env: {
        ...process.env,
        EXOSKELETON_HOME: tempHome,
        EXOSKELETON_RUNTIME_FILE: join(tempHome, "runtime.json"),
        EXO_DESKTOP_E2E_SCENARIO: "peek-open-main-and-buttons",
        EXO_E2E_REPORT_FILE: reportFile,
      },
      encoding: "utf8",
      timeout: 55_000,
      windowsHide: false,
    });

    const combined = `${run.stdout || ""}\n${run.stderr || ""}`;
    assert.ok(existsSync(reportFile), `未生成真实隔离 Electron 测试报告 (exit=${run.status}):\n${combined}`);
    const report = JSON.parse(readFileSync(reportFile, "utf8"));
    assert.equal(report.isolated, true, "必须运行在严格隔离模式");
    assert.equal(report.ok, true, `真实隔离 Electron 实测失败:\n${JSON.stringify(report, null, 2)}\n输出:\n${combined}`);
    assert.equal(run.status, 0, `Electron 退出码非 0: ${run.status}\n${combined}`);
    assert.equal(report.consoleErrors.length, 0, `存在 consoleErrors: ${JSON.stringify(report.consoleErrors)}`);
    assert.equal(report.pageErrors.length, 0, `存在 pageErrors: ${JSON.stringify(report.pageErrors)}`);
    assert.equal(report.preloadErrors.length, 0, `存在 preloadErrors: ${JSON.stringify(report.preloadErrors)}`);
    assert.equal(report.crashes.length, 0, `存在 crashes: ${JSON.stringify(report.crashes)}`);
    assert.ok(report.assertions.length >= 16, `断言数量不足: ${report.assertions.length}`);
    console.log(
      `[real-electron-peek-e2e] PASS (${report.assertions.length} assertions, electron v${report.electronVersion}, origin=${report.coreOrigin}, final=${JSON.stringify(report.details.peekOpenMain)})`,
    );
  } finally {
    try { rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
});
