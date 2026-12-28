/**
 * Cross-state Main Window activation & lifecycle controller (`apps/desktop/src/window-lifecycle.mjs`).
 *
 * Pure dependency-injected orchestration (zero hard Electron import) so both unit tests
 * and the real Electron main process share the exact same 5-state activation logic:
 *  1. Minimized -> restore()
 *  2. Off-screen bounds (e.g. disconnected external monitor) -> recenter into primary workArea
 *  3. Already visible but occluded by a fullscreen app -> temporary pop-up-menu alwaysOnTop pulse
 *     (restoring original alwaysOnTop flag after ~120ms) + moveTop() + show() + focus() + app.focus({ steal: true })
 *  4. Newly created window -> reveal on ready-to-show, did-fail-load, or 1000ms fallback timer (never stuck hidden)
 *  5. Peek-to-main handoff -> activate mainWindow BEFORE hiding peekWindow with an opening-guard window
 *     so peekWindow blur never drops Windows foreground permission mid-transition.
 */

export function resolveMainWindowCloseBehavior({
  isQuitting = false,
  closeToTray = true,
  forceQuit = false,
  action = "close",
} = {}) {
  if (action === "hide") {
    return {
      shouldQuit: false,
      shouldDestroy: false,
      shouldHide: true,
      preventDefault: true,
      reason: "hide_preserve_state",
    };
  }
  if (isQuitting === true || forceQuit === true) {
    return {
      shouldQuit: true,
      shouldDestroy: false,
      shouldHide: false,
      preventDefault: false,
      reason: "explicit_quit",
    };
  }
  if (closeToTray !== false) {
    return {
      shouldQuit: false,
      shouldDestroy: false,
      shouldHide: true,
      preventDefault: true,
      reason: "close_to_tray_preserve_state",
    };
  }
  return {
    shouldQuit: false,
    shouldDestroy: false,
    shouldHide: false,
    preventDefault: false,
    reason: "close_window_only",
  };
}

export function isBoundsVisibleOnDisplays(
  bounds,
  displays,
  { minOverlapPx = 80, minTopVisiblePx = 32 } = {},
) {
  if (!bounds || typeof bounds !== "object") return false;
  const bx = Number(bounds.x);
  const by = Number(bounds.y);
  const bw = Number(bounds.width);
  const bh = Number(bounds.height);
  if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bw) || !Number.isFinite(bh) || bw <= 0 || bh <= 0) {
    return false;
  }
  const list = Array.isArray(displays) ? displays.filter((d) => d && d.workArea) : [];
  if (list.length === 0) return true;

  const reqOverlapX = Math.min(minOverlapPx, Math.max(1, bw));
  const reqOverlapY = Math.min(minOverlapPx, Math.max(1, bh));
  const titleBarBottom = by + Math.min(44, bh);

  for (const display of list) {
    const wa = display.workArea;
    if (!wa) continue;
    const wx = Number(wa.x) || 0;
    const wy = Number(wa.y) || 0;
    const ww = Number(wa.width) || 0;
    const wh = Number(wa.height) || 0;
    if (ww <= 0 || wh <= 0) continue;

    const overlapX = Math.min(bx + bw, wx + ww) - Math.max(bx, wx);
    const overlapY = Math.min(by + bh, wy + wh) - Math.max(by, wy);
    const topOverlapY = Math.min(titleBarBottom, wy + wh) - Math.max(by, wy);

    if (
      overlapX >= reqOverlapX
      && overlapY >= reqOverlapY
      && topOverlapY >= Math.min(minTopVisiblePx, bh)
    ) {
      return true;
    }
  }
  return false;
}

export function computeCenteredBoundsOnWorkArea(workArea, { width = 1180, height = 780 } = {}) {
  const wa = workArea && typeof workArea === "object"
    ? workArea
    : { x: 0, y: 0, width: 1280, height: 800 };
  const waX = Number(wa.x) || 0;
  const waY = Number(wa.y) || 0;
  const waW = Math.max(320, Number(wa.width) || 1280);
  const waH = Math.max(320, Number(wa.height) || 800);

  const safeW = Math.max(320, Math.min(waW, Math.round(Number(width) || 1180)));
  const safeH = Math.max(320, Math.min(waH, Math.round(Number(height) || 780)));
  const x = waX + Math.round((waW - safeW) / 2);
  const y = waY + Math.round((waH - safeH) / 2);
  return { x, y, width: safeW, height: safeH };
}

export function ensureWindowOnScreen(
  win,
  screenApi,
  { fallbackWidth = 1180, fallbackHeight = 780 } = {},
) {
  if (!win || win.isDestroyed?.() || !screenApi) return false;
  let displays = [];
  let primary = null;
  try {
    displays = typeof screenApi.getAllDisplays === "function" ? screenApi.getAllDisplays() : [];
    primary = typeof screenApi.getPrimaryDisplay === "function" ? screenApi.getPrimaryDisplay() : displays[0] || null;
  } catch {
    return false;
  }
  if ((!Array.isArray(displays) || displays.length === 0) && primary) {
    displays = [primary];
  }
  if (!primary?.workArea) return false;

  let bounds;
  try {
    bounds = win.getBounds?.();
  } catch {
    return false;
  }
  if (isBoundsVisibleOnDisplays(bounds, displays)) {
    return false;
  }

  try {
    if (win.isMaximized?.()) {
      win.unmaximize?.();
    }
  } catch {
    // ignore
  }
  const centered = computeCenteredBoundsOnWorkArea(primary.workArea, {
    width: bounds?.width || fallbackWidth,
    height: bounds?.height || fallbackHeight,
  });
  try {
    win.setBounds?.(centered);
    return true;
  } catch {
    return false;
  }
}

export function createMainWindowLifecycle(deps = {}) {
  const {
    screen,
    app,
    coreManager,
    createWindow,
    getMainWindow,
    hidePeekWindow,
    isPeekVisible,
    onMainActivated,
    isHeadlessSilentMode = () => false,
    fallbackWidth = 1180,
    fallbackHeight = 780,
    topPulseMs = 120,
    readyFallbackMs = 1000,
    peekGuardMs = 400,
    now = () => Date.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (t) => clearTimeout(t),
  } = deps;

  let openingMainUntil = 0;
  let inFlightOpenPromise = null;
  const pulseStateByWin = new WeakMap();

  function extendOpeningGuard(ms) {
    const target = now() + Math.max(0, Number(ms) || 0);
    if (target > openingMainUntil) openingMainUntil = target;
  }

  function isOpeningMainGuardActive() {
    return now() < openingMainUntil;
  }

  function clearTopPulse(win, { restore = false } = {}) {
    if (!win) return;
    const state = pulseStateByWin.get(win);
    if (!state) return;
    if (state.timer) {
      clearTimer(state.timer);
      state.timer = null;
    }
    pulseStateByWin.delete(win);
    if (restore && !win.isDestroyed?.()) {
      try {
        win.setAlwaysOnTop?.(state.originalAlwaysOnTop);
      } catch {
        // ignore
      }
    }
  }

  function bringMainWindowToFront(win, opts = {}) {
    if (!win || win.isDestroyed?.()) {
      return { ok: false, reason: "destroyed" };
    }

    const silent = Boolean(isHeadlessSilentMode()) && opts.forceActivate !== true;
    if (silent) {
      return { ok: true, skippedFocus: true, restored: false, recentered: false };
    }

    let restored = false;
    try {
      if (win.isMinimized?.()) {
        win.restore?.();
        restored = true;
      }
    } catch {
      // ignore
    }

    const recentered = ensureWindowOnScreen(win, screen, {
      fallbackWidth,
      fallbackHeight,
    });

    // Preserve the true baseline alwaysOnTop state across rapid repeated clicks
    const existingPulse = pulseStateByWin.get(win);
    let originalAlwaysOnTop = false;
    if (existingPulse) {
      originalAlwaysOnTop = existingPulse.originalAlwaysOnTop;
      if (existingPulse.timer) {
        clearTimer(existingPulse.timer);
        existingPulse.timer = null;
      }
    } else {
      try {
        originalAlwaysOnTop = Boolean(win.isAlwaysOnTop?.());
      } catch {
        originalAlwaysOnTop = false;
      }
    }

    try {
      if (!win.isVisible?.()) {
        win.show?.();
      }
    } catch {
      // ignore
    }

    // Reliable Windows 11 foreground pull above fullscreen third-party apps:
    // brief pop-up-menu alwaysOnTop pulse -> moveTop -> show -> focus -> app.focus(steal) -> restore alwaysOnTop
    try {
      win.setAlwaysOnTop?.(true, "pop-up-menu");
    } catch {
      try {
        win.setAlwaysOnTop?.(true);
      } catch {
        // ignore
      }
    }

    try {
      win.moveTop?.();
    } catch {
      // ignore
    }
    try {
      win.show?.();
    } catch {
      // ignore
    }
    try {
      win.focus?.();
    } catch {
      // ignore
    }
    try {
      app?.focus?.({ steal: true });
    } catch {
      // ignore
    }

    const pulseEntry = {
      originalAlwaysOnTop,
      timer: null,
    };
    pulseStateByWin.set(win, pulseEntry);

    if (!existingPulse && typeof win.once === "function") {
      win.once("closed", () => {
        clearTopPulse(win, { restore: false });
      });
    }

    const restoreTimer = setTimer(() => {
      const current = pulseStateByWin.get(win);
      if (!current || current !== pulseEntry) return;
      pulseStateByWin.delete(win);
      if (!win.isDestroyed?.()) {
        try {
          win.setAlwaysOnTop?.(originalAlwaysOnTop);
        } catch {
          // ignore
        }
      }
    }, Math.max(20, Number(topPulseMs) || 120));
    restoreTimer?.unref?.();
    pulseEntry.timer = restoreTimer;

    try {
      onMainActivated?.(win);
    } catch {
      // ignore
    }

    return {
      ok: true,
      restored,
      recentered,
      originalAlwaysOnTop,
      alwaysOnTopPulseMs: Math.max(20, Number(topPulseMs) || 120),
    };
  }

  function hidePeekAfterMainShown(win, opts = {}) {
    if (opts.hidePeek === false) return false;
    if (!isPeekVisible?.()) return false;
    try {
      hidePeekWindow?.();
    } catch {
      // ignore
    }
    const silent = Boolean(isHeadlessSilentMode()) && opts.forceActivate !== true;
    if (!silent && win && !win.isDestroyed?.()) {
      try {
        win.moveTop?.();
      } catch {
        // ignore
      }
      try {
        win.focus?.();
      } catch {
        // ignore
      }
    }
    return true;
  }

  async function resolveLatestOrigin() {
    if (!coreManager) return "";
    if (typeof coreManager.ensureCoreStarted === "function") {
      try {
        const info = await coreManager.ensureCoreStarted();
        if (info && typeof info.origin === "string" && info.origin.trim()) {
          return info.origin.trim();
        }
      } catch {
        // fallback to last known origin if available
      }
    }
    return String(coreManager.getCoreOrigin?.() || "").trim();
  }

  async function openMainWindowFromShellInternal(opts = {}) {
    extendOpeningGuard(Math.max(peekGuardMs, 600));

    const origin = await resolveLatestOrigin();
    const explicitUrl = typeof opts.url === "string" && opts.url.trim() ? opts.url.trim() : "";
    const targetUrl = explicitUrl || (origin ? `${origin}/` : "");
    if (!targetUrl) {
      return { ok: false, error: "本地外骨骼核心尚未就绪，请稍后再试。" };
    }

    const existing = getMainWindow?.();
    if (existing && !existing.isDestroyed?.()) {
      let currentUrl = "";
      try {
        currentUrl = String(existing.webContents?.getURL?.() || "");
      } catch {
        currentUrl = "";
      }
      const needsReloadUrl = Boolean(
        (explicitUrl && currentUrl !== explicitUrl)
        || !currentUrl
        || currentUrl.startsWith("data:")
        || (origin && !currentUrl.startsWith(origin)),
      );
      if (needsReloadUrl) {
        try {
          void existing.loadURL?.(targetUrl);
        } catch {
          // ignore
        }
      }

      extendOpeningGuard(peekGuardMs);
      const front = bringMainWindowToFront(existing, { forceActivate: opts.forceActivate });
      const peekHidden = hidePeekAfterMainShown(existing, opts);
      return {
        ok: true,
        created: false,
        reloadedUrl: needsReloadUrl,
        origin,
        url: targetUrl,
        peekHidden,
        front,
        window: existing,
      };
    }

    // Creating a fresh main window: guard peekWindow blur until mainWindow reveals (or fallback fires)
    const silent = Boolean(isHeadlessSilentMode()) && opts.forceActivate !== true;
    extendOpeningGuard(readyFallbackMs + peekGuardMs);

    const win = createWindow({
      ...opts,
      origin,
      url: targetUrl,
      deferLoad: true,
    });
    if (!win || win.isDestroyed?.()) {
      return { ok: false, error: "未能创建外骨骼主窗口。" };
    }

    let revealed = false;
    let fallbackTimer = null;
    let resolveReveal;
    const revealPromise = new Promise((res) => {
      resolveReveal = res;
    });

    const clearFallback = () => {
      if (fallbackTimer) {
        clearTimer(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const revealOnce = (trigger) => {
      if (revealed) return;
      revealed = true;
      clearFallback();
      if (win.isDestroyed?.()) {
        resolveReveal({ ok: false, trigger, reason: "destroyed" });
        return;
      }
      extendOpeningGuard(peekGuardMs);
      const front = bringMainWindowToFront(win, { forceActivate: opts.forceActivate });
      const peekHidden = hidePeekAfterMainShown(win, opts);
      resolveReveal({ ok: true, trigger, peekHidden, front });
    };

    if (!silent) {
      win.once?.("ready-to-show", () => revealOnce("ready-to-show"));
      win.webContents?.on?.("did-fail-load", (_e, code, _desc, _validatedUrl, isMainFrame) => {
        if (code === -3 || isMainFrame === false) return;
        revealOnce("did-fail-load");
      });
      fallbackTimer = setTimer(() => revealOnce("fallback-timeout"), Math.max(100, Number(readyFallbackMs) || 1000));
      fallbackTimer?.unref?.();
    } else {
      resolveReveal({ ok: true, trigger: "silent", peekHidden: false, front: { ok: true, skippedFocus: true } });
    }

    win.once?.("closed", () => {
      clearFallback();
      clearTopPulse(win, { restore: false });
      if (!revealed) {
        revealed = true;
        resolveReveal({ ok: false, trigger: "closed", reason: "closed" });
      }
    });

    try {
      void win.loadURL?.(targetUrl);
    } catch {
      if (!silent) revealOnce("load-error");
    }

    let revealResult = null;
    if (opts.waitUntilRevealed && !silent) {
      revealResult = await revealPromise;
    }

    return {
      ok: true,
      created: true,
      reloadedUrl: true,
      origin,
      url: targetUrl,
      window: win,
      revealPromise,
      revealResult,
    };
  }

  async function openMainWindowFromShell(opts = {}) {
    if (inFlightOpenPromise) {
      try {
        await inFlightOpenPromise;
      } catch {
        // proceed to fresh attempt
      }
    }
    const run = openMainWindowFromShellInternal(opts);
    inFlightOpenPromise = run;
    try {
      return await run;
    } finally {
      if (inFlightOpenPromise === run) {
        inFlightOpenPromise = null;
      }
    }
  }

  return {
    bringMainWindowToFront,
    openMainWindowFromShell,
    isOpeningMainGuardActive,
    getOpeningMainUntil: () => openingMainUntil,
    ensureWindowOnScreen: (win) => ensureWindowOnScreen(win, screen, { fallbackWidth, fallbackHeight }),
    clearTopPulse,
  };
}
