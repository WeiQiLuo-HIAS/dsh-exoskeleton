// Production Codex transparent bridge reconnect watcher & one-click
// "允许后台接收" (background-receive) HTTP endpoint.
// Watches `<exoHome>/runtime/codex-bridges/` and `<exoHome>/runtime/codex-bridge.json`,
// probes live bridge connectivity before claiming, and enforces exponential + per-session
// backoff so failed deliveries never enter a tight 150ms self-excitation loop.
import { mkdirSync, watch } from "node:fs";
import { join } from "node:path";
import {
  bridgeRegistryDir,
  probeCodexBridgeMeta,
  readCodexBridgeMeta,
  selectHealthyCodexBridge,
} from "./codex-local-client.mjs";
import { listClaimableIds, readClaimRecord } from "../shells/codex/delivery-claim.mjs";
import { disableMuxBridge, enableMuxBridge, getMuxBridgeStatus } from "../shells/codex/codex-mux-setup.mjs";

const DEFAULT_BACKOFF_STEPS_MS = [1000, 2000, 4000, 8000, 15000];
const DEFAULT_PROBE_TIMEOUT_MS = 1200;

export function createCodexReconnectWatcher({
  exoHome,
  codexMobile,
  emitEvent = () => {},
  readMeta = readCodexBridgeMeta,
  probeBridge = null,
  pollIntervalMs = 4000,
  probeTimeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
  backoffStepsMs = DEFAULT_BACKOFF_STEPS_MS,
  nowFn = () => Date.now(),
  enableWatch = true,
} = {}) {
  let disposed = false;
  let flushing = false;
  let pendingRescan = false;
  let lastBridgeKey = "";
  let globalFailures = 0;
  let globalNextRetryAt = 0;
  const sessionBackoff = new Map(); // sessionId -> { failures, nextRetryAt }
  const watchers = [];
  let timer = null;
  let debounceTimer = null;

  const steps = Array.isArray(backoffStepsMs) && backoffStepsMs.length > 0
    ? backoffStepsMs.map((n) => Math.max(10, Number(n) || 1000))
    : DEFAULT_BACKOFF_STEPS_MS;

  const backoffForFailures = (failures) => {
    const idx = Math.max(0, Math.min(steps.length - 1, failures - 1));
    return steps[idx];
  };

  const resetAllBackoff = () => {
    globalFailures = 0;
    globalNextRetryAt = 0;
    sessionBackoff.clear();
  };

  const bumpGlobalBackoff = (now) => {
    globalFailures += 1;
    const delayMs = backoffForFailures(globalFailures);
    globalNextRetryAt = now + delayMs;
    return delayMs;
  };

  const bumpSessionBackoff = (sid, now) => {
    if (!sid) return 0;
    const prev = sessionBackoff.get(sid) || { failures: 0, nextRetryAt: 0 };
    const failures = prev.failures + 1;
    const delayMs = backoffForFailures(failures);
    sessionBackoff.set(sid, { failures, nextRetryAt: now + delayMs });
    return delayMs;
  };

  const keyFromMeta = (meta) => {
    if (!meta) return "";
    return `${meta.pid}:${meta.port}:${meta.startedAt || ""}`;
  };

  const currentBridgeKey = () => keyFromMeta(readMeta(exoHome));

  const probeLiveBridge = async () => {
    // Explicit probe override (for callers or unit tests)
    if (typeof probeBridge === "function") {
      const meta = readMeta(exoHome);
      if (!meta) return { online: false, meta: null, key: "" };
      try {
        const res = await probeBridge(meta);
        const ok = res === true || res?.ok === true;
        return ok ? { online: true, meta, key: keyFromMeta(meta) } : { online: false, meta, key: "" };
      } catch {
        return { online: false, meta, key: "" };
      }
    }

    // Default production path: scan multi-instance registry + legacy pointer and
    // run a real lightweight TCP/auth liveness probe BEFORE attempting any claim!
    if (readMeta === readCodexBridgeMeta) {
      const { selected } = await selectHealthyCodexBridge(exoHome, {
        timeout: probeTimeoutMs,
        pruneStale: true,
      });
      if (!selected) return { online: false, meta: null, key: "" };
      return { online: true, meta: selected, key: keyFromMeta(selected) };
    }

    // Custom `readMeta` injection: probe over TCP if it supplies a real auth token;
    // otherwise honor lightweight synthetic test stubs directly.
    const meta = readMeta(exoHome);
    if (!meta) return { online: false, meta: null, key: "" };
    if (typeof meta.token === "string" && meta.token.length >= 16 && Number.isInteger(meta.port) && meta.port > 0) {
      const probe = await probeCodexBridgeMeta(meta, { timeout: probeTimeoutMs });
      if (!probe.ok) return { online: false, meta, key: "" };
    }
    return { online: true, meta, key: keyFromMeta(meta) };
  };

  const nextBackoffDelayMs = (now) => {
    let soonest = Number.POSITIVE_INFINITY;
    if (globalNextRetryAt > now) {
      soonest = Math.min(soonest, globalNextRetryAt - now);
    }
    for (const entry of sessionBackoff.values()) {
      if (entry.nextRetryAt > now) {
        soonest = Math.min(soonest, entry.nextRetryAt - now);
      }
    }
    return Number.isFinite(soonest) ? soonest : 0;
  };

  const scheduleCheck = (reason, delayMs = 150) => {
    if (disposed) return;
    const effectiveDelay = Math.max(150, Number(delayMs) || 150);
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void checkAndFlush(reason);
    }, effectiveDelay);
    debounceTimer.unref?.();
  };

  async function checkAndFlush(reason = "poll") {
    if (disposed || !codexMobile || typeof codexMobile.flushClaimableRoomDeliveries !== "function") {
      return { checked: false, flushed: null };
    }
    if (flushing) {
      pendingRescan = true;
      return { checked: false, queuedRescan: true, flushed: null };
    }

    // Lightweight liveness probe FIRST — never claim when the control bridge is unreachable.
    const live = await probeLiveBridge();
    const key = live.online ? live.key : "";
    const cameOnline = Boolean(key && key !== lastBridgeKey);
    const wentOffline = Boolean(!key && lastBridgeKey);
    if (cameOnline) {
      lastBridgeKey = key;
      resetAllBackoff();
      try { emitEvent("shell.updated", { hostId: "codex", bridgeOnline: true, reason }); } catch {}
    } else if (wentOffline) {
      lastBridgeKey = "";
      try { emitEvent("shell.updated", { hostId: "codex", bridgeOnline: false, reason }); } catch {}
      return { checked: true, bridgeOnline: false, flushed: null };
    }
    if (!key) return { checked: true, bridgeOnline: false, flushed: null };

    const now = nowFn();
    const bypassBackoff = cameOnline || reason === "manual_flush";
    if (bypassBackoff) {
      resetAllBackoff();
    } else if (globalNextRetryAt > now) {
      return {
        checked: false,
        backedOff: true,
        retryAfterMs: globalNextRetryAt - now,
        bridgeOnline: true,
        flushed: null,
      };
    }

    const pending = listClaimableIds(exoHome);
    if (!pending.length) {
      if (globalFailures > 0 || sessionBackoff.size > 0) resetAllBackoff();
      return { checked: true, bridgeOnline: true, cameOnline, pending: 0, flushed: null };
    }

    // Collect per-session backoff exclusions so one unhealthy session never stalls healthy ones
    // and never causes tight retry loops.
    const skipSessionIds = [];
    if (!bypassBackoff && sessionBackoff.size > 0) {
      for (const [sid, entry] of sessionBackoff) {
        if (entry.nextRetryAt > now) skipSessionIds.push(sid);
      }
    }
    if (skipSessionIds.length > 0) {
      const skipSet = new Set(skipSessionIds);
      let hasEligiblePending = false;
      for (const did of pending) {
        const rec = readClaimRecord(exoHome, did);
        if (!rec?.sessionId || !skipSet.has(rec.sessionId)) {
          hasEligiblePending = true;
          break;
        }
      }
      if (!hasEligiblePending) {
        const retryAfterMs = nextBackoffDelayMs(now);
        return {
          checked: false,
          backedOff: true,
          retryAfterMs,
          bridgeOnline: true,
          pending: pending.length,
          flushed: null,
        };
      }
    }

    flushing = true;
    let appliedBackoffDelay = 0;
    try {
      const res = await codexMobile.flushClaimableRoomDeliveries(
        skipSessionIds.length > 0 ? { skipSessionIds } : {},
      );
      const afterNow = nowFn();
      if (res) {
        if (Array.isArray(res.handedOffSessionIds)) {
          for (const sid of res.handedOffSessionIds) sessionBackoff.delete(sid);
        }
        if (res.bridgeOffline === true) {
          appliedBackoffDelay = bumpGlobalBackoff(afterNow);
        } else if (Array.isArray(res.waitingSessionIds) && res.waitingSessionIds.length > 0) {
          for (const sid of res.waitingSessionIds) {
            const d = bumpSessionBackoff(sid, afterNow);
            if (d > appliedBackoffDelay) appliedBackoffDelay = d;
          }
          if (res.handedOff === 0) {
            // Avoid rapid self-excitation when every attempted session waited
            const gDelay = bumpGlobalBackoff(afterNow);
            if (gDelay > appliedBackoffDelay) appliedBackoffDelay = gDelay;
          } else {
            globalFailures = 0;
            globalNextRetryAt = 0;
          }
        } else if (res.stillWaiting > 0 && res.handedOff === 0) {
          appliedBackoffDelay = bumpGlobalBackoff(afterNow);
        } else if (res.handedOff > 0 && res.stillWaiting === 0) {
          globalFailures = 0;
          globalNextRetryAt = 0;
        }
      }
      if (res && (res.handedOff > 0 || res.unconfirmed > 0)) {
        try {
          emitEvent("room.updated", {
            workspaceDir: "@all",
            reason: "codex_reconnect_flush",
            handedOff: res.handedOff,
            stillWaiting: res.stillWaiting,
            unconfirmed: res.unconfirmed,
            at: new Date().toISOString(),
          });
        } catch {}
      }
      return {
        checked: true,
        bridgeOnline: true,
        cameOnline,
        pending: pending.length,
        ...(appliedBackoffDelay > 0 ? { backoffMs: appliedBackoffDelay } : {}),
        flushed: res,
      };
    } catch {
      appliedBackoffDelay = bumpGlobalBackoff(nowFn());
      return {
        checked: true,
        bridgeOnline: true,
        cameOnline,
        pending: pending.length,
        backoffMs: appliedBackoffDelay,
        flushed: null,
      };
    } finally {
      flushing = false;
      if (pendingRescan && !disposed) {
        pendingRescan = false;
        const waitMs = Math.max(150, appliedBackoffDelay, nextBackoffDelayMs(nowFn()));
        scheduleCheck("rescan_after_flush", waitMs);
      }
    }
  }

  if (enableWatch && exoHome) {
    const watchTargets = [
      { dir: join(exoHome, "runtime"), filter: (name) => !name || name.includes("codex-bridge") },
      { dir: bridgeRegistryDir(exoHome), filter: (name) => !name || name.startsWith("bridge-") },
    ];
    for (const target of watchTargets) {
      try {
        mkdirSync(target.dir, { recursive: true });
        const w = watch(target.dir, (_eventType, filename) => {
          const name = filename ? String(filename) : "";
          if (target.filter(name)) {
            scheduleCheck("fs_watch");
          }
        });
        w.unref?.();
        watchers.push(w);
      } catch { /* polling fallback covers environments where fs.watch fails */ }
    }
  }

  if (pollIntervalMs > 0) {
    timer = setInterval(() => {
      void checkAndFlush("poll");
    }, pollIntervalMs);
    timer.unref?.();
  }

  // Kick an initial non-blocking check right after boot
  scheduleCheck("boot");

  return {
    checkAndFlush,
    isBridgeOnline: () => Boolean(lastBridgeKey || currentBridgeKey()),
    getBackoffState: () => ({
      globalFailures,
      globalNextRetryAt,
      sessions: Object.fromEntries(sessionBackoff.entries()),
    }),
    dispose() {
      disposed = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      if (timer) clearInterval(timer);
      for (const w of watchers) {
        try { w?.close?.(); } catch {}
      }
      watchers.length = 0;
    },
  };
}

function summarizeFourLayerStatus({ configured, enabled, bridgeOnline, targetReachable, deliveryState }) {
  if (bridgeOnline) {
    if (targetReachable === false) {
      return {
        statusCode: "target_unreachable",
        summary: "控制桥已连通，但当前目标会话不可达（可能已关闭、归档或不接受直接输入）。",
      };
    }
    if (deliveryState === "waiting_host") {
      return {
        statusCode: "bridge_online_pending_delivery",
        summary: "Codex 控制桥已连通，正在续投待处理消息。",
      };
    }
    return {
      statusCode: "ready",
      summary: "Codex 后台接收已连通，闲置和忙时均可直接送达原会话。",
    };
  }
  if (!configured || !enabled) {
    return {
      statusCode: "not_configured",
      summary: "尚未开启后台接收，闲置中的 Codex 会话暂无法后台自动唤醒。",
    };
  }
  return {
    statusCode: "bridge_offline_or_restart_required",
    summary: "后台接收配置已开启，但控制桥当前离线（首次开启请重开 Codex 桌面端，或检查主桌面桥是否退出）。",
  };
}

export function mountCodexBackgroundReceiveRoutes(webServer, {
  exoHome,
  codexMobile,
  watcher,
  checkLocalAccess,
  readJsonBody,
  sendJson,
  emitEvent = () => {},
} = {}) {
  const disposeFns = [];

  const accessAllowed = (access) => !access || access.ok === true || access.allowed === true;

  const parseQuery = (req) => {
    try {
      const u = new URL(req?.url || "/", "http://127.0.0.1");
      return {
        sessionId: (u.searchParams.get("sessionId") || "").trim(),
        deliveryId: (u.searchParams.get("deliveryId") || "").trim(),
      };
    } catch {
      return { sessionId: "", deliveryId: "" };
    }
  };

  const handleGet = async (req, res) => {
    const access = checkLocalAccess?.(req);
    if (!accessAllowed(access)) {
      return sendJson(res, access.status || 403, { ok: false, error: access.error || "仅限本机访问。" });
    }
    try {
      const { sessionId, deliveryId } = parseQuery(req);
      const st = await getMuxBridgeStatus({ exoHome, sessionId, deliveryId });
      const pendingCount = listClaimableIds(exoHome, sessionId ? { sessionId } : {}).length;
      const configured = Boolean(st?.configured);
      const bridgeOnline = Boolean(st?.bridgeOnline ?? st?.runtime?.running);
      const targetReachable = st?.targetReachable ?? null;
      const deliveryState = st?.deliveryState ?? (pendingCount > 0 ? "waiting_host" : "idle");
      const enabled = Boolean(st?.enabled);
      const { statusCode, summary } = summarizeFourLayerStatus({
        configured,
        enabled,
        bridgeOnline,
        targetReachable,
        deliveryState,
      });
      return sendJson(res, 200, {
        ok: true,
        enabled,
        configured,
        running: bridgeOnline,
        bridgeOnline,
        targetReachable,
        deliveryState,
        layers: {
          configured,
          bridgeOnline,
          targetReachable,
          deliveryState,
        },
        statusCode,
        restartRequired: enabled && !bridgeOnline,
        pendingCount,
        activeBridgeCount: Number(st?.activeBridgeCount || 0),
        codexAvailable: Boolean(st?.realCodexBin),
        summary,
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : "读取后台接收状态失败。" });
    }
  };

  const handlePost = async (req, res) => {
    const access = checkLocalAccess?.(req);
    if (!accessAllowed(access)) {
      return sendJson(res, access.status || 403, { ok: false, error: access.error || "仅限本机访问。" });
    }
    let body = {};
    try { body = await readJsonBody(req); } catch { body = {}; }
    const action = typeof body?.action === "string" ? body.action.trim().toLowerCase() : "enable";
    try {
      if (action === "flush") {
        const flushed = watcher ? await watcher.checkAndFlush("manual_flush") : null;
        return sendJson(res, 200, { ok: true, action: "flush", result: flushed });
      }
      if (action === "disable") {
        const out = await disableMuxBridge({ exoHome, force: body?.force === true });
        if (!out?.ok) return sendJson(res, 409, { ok: false, ...out });
        emitEvent("shell.updated", { hostId: "codex", bridgeConfigured: false });
        return sendJson(res, 200, {
          ok: true,
          enabled: false,
          configured: false,
          bridgeOnline: false,
          targetReachable: null,
          deliveryState: "idle",
          layers: { configured: false, bridgeOnline: false, targetReachable: null, deliveryState: "idle" },
          restartRequired: true,
          summary: "已关闭后台接收，下次重开 Codex 生效。",
        });
      }
      if (action !== "enable") {
        return sendJson(res, 400, { ok: false, error: "仅支持 enable、disable 或 flush。" });
      }
      const out = await enableMuxBridge({ exoHome });
      if (!out?.ok) {
        return sendJson(res, 409, { ok: false, reason: out?.reason || "enable_failed", error: out?.error || "开启后台接收失败。" });
      }
      const st = await getMuxBridgeStatus({ exoHome });
      const bridgeOnline = Boolean(st?.bridgeOnline ?? st?.runtime?.running);
      const pendingCount = listClaimableIds(exoHome).length;
      const deliveryState = st?.deliveryState ?? (pendingCount > 0 ? "waiting_host" : "idle");
      if (bridgeOnline && watcher) {
        void watcher.checkAndFlush("post_enable");
      }
      emitEvent("shell.updated", { hostId: "codex", bridgeConfigured: true, bridgeOnline });
      return sendJson(res, 200, {
        ok: true,
        enabled: true,
        configured: true,
        running: bridgeOnline,
        bridgeOnline,
        targetReachable: null,
        deliveryState,
        layers: {
          configured: true,
          bridgeOnline,
          targetReachable: null,
          deliveryState,
        },
        restartRequired: !bridgeOnline,
        pendingCount,
        activeBridgeCount: Number(st?.activeBridgeCount || 0),
        summary: bridgeOnline
          ? "Codex 后台接收已连通，后续消息可直接送达。"
          : "已配置「允许后台接收」，不会打断当前对话；你方便时正常重开一次 Codex 桌面端即永久生效。",
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : "操作失败。" });
    }
  };

  const dispatch = async (req, res) => {
    const method = (req.method || "GET").toUpperCase();
    if (method === "GET") return handleGet(req, res);
    if (method === "POST") return handlePost(req, res);
    res.setHeader("Allow", "GET, POST");
    return sendJson(res, 405, { ok: false, error: "仅支持 GET 或 POST。" });
  };

  if (typeof webServer?.register === "function") {
    disposeFns.push(
      webServer.register({
        kind: "exact",
        path: "/api/exoskeleton/codex/background-receive",
        auth: "anonymous",
        handler: dispatch,
      }),
    );
  } else if (typeof webServer?.route === "function") {
    disposeFns.push(webServer.route("GET", "/api/exoskeleton/codex/background-receive", handleGet));
    disposeFns.push(webServer.route("POST", "/api/exoskeleton/codex/background-receive", handlePost));
  } else if (typeof webServer?.addRoute === "function") {
    disposeFns.push(webServer.addRoute("GET", "/api/exoskeleton/codex/background-receive", handleGet));
    disposeFns.push(webServer.addRoute("POST", "/api/exoskeleton/codex/background-receive", handlePost));
  }

  return {
    dispose() {
      for (const fn of disposeFns) {
        try { fn?.(); } catch {}
      }
    },
  };
}
