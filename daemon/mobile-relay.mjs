/**
 * Bidirectional public-network command relay for PC -> Mobile control over `exo-e2ee-v1`
 * (`daemon/mobile-relay.mjs`).
 * Reliable state machine: queued -> dispatched -> acked -> completed | failed | blocked | expired | late_completed | late_failed | unknown_interrupted.
 * Pure Node ESM, zero external dependencies, strictly <= 320 LOC.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createReportEvents } from "./mobile-report-events.mjs";
import { createReportDesk, registerReportDesk } from "./mobile-report-desk.mjs";
import { atomicWriteJson, headerValue } from "./e2ee-codec.mjs";
import { cleanStr as cleanStrShared } from "../core/shared-text-ws.mjs";

const MAX_WAIT_MS = 25_000, DEFAULT_WAIT_MS = 20_000, DEFAULT_CMD_TIMEOUT_MS = 15_000, MAX_CMD_TIMEOUT_MS = 60_000, MIN_CMD_TIMEOUT_MS = 500;
const ONLINE_TTL_MS = 90_000, MAX_PENDING_PER_DEVICE = 32, MAX_HISTORY = 80, MAX_DEVICES = 32;
const SAFE_ID_RE = /^[a-zA-Z0-9._:@-]{1,80}$/, SAFE_CMD_TYPE_RE = /^[a-zA-Z0-9._-]{1,48}$/;
const FINAL_RECEIPT_STATES = new Set(["completed", "failed", "blocked", "late_completed", "late_failed", "unknown_interrupted"]);
const EMULATOR_HINT_RE = /(?:^|[\s._:/-])(?:sdk_gphone\w*|sdk_phone\w*|emulator(?:-\d+)?|generic_x86(?:_64)?|goldfish|ranchu|vbox86p?|genymotion|bluestacks)|android\s+sdk\s+built\s+for/i;

const cleanStr = (v, max = 160) => cleanStrShared(v, max);
const clampInt = (v, min, max, fb) => { const n = Number(v); return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fb; };
const hasRemoteProxyHdr = (req) => Boolean(headerValue(req, "x-forwarded-for") || headerValue(req, "x-real-ip") || headerValue(req, "cf-connecting-ip") || headerValue(req, "forwarded") || headerValue(req, "x-exo-via"));

export function isEmulatorDevice(deviceName = "", deviceId = "") {
  const combined = `${String(deviceName || "")} ${String(deviceId || "")}`.trim();
  if (!combined) return false;
  return EMULATOR_HINT_RE.test(combined);
}

function deviceSortTier(dev) {
  const online = Boolean(dev?.online);
  const emu = Boolean(dev?.isEmulator);
  if (online && !emu) return 3;
  if (online && emu) return 2;
  if (!online && !emu) return 1;
  return 0;
}

function parseIsoMs(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string" || !raw.trim()) return 0;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

export function compareMobileDevices(a, b) {
  const tierDiff = deviceSortTier(b) - deviceSortTier(a);
  if (tierDiff !== 0) return tierDiff;
  const prefDiff = Number(Boolean(b?.preferred)) - Number(Boolean(a?.preferred));
  if (prefDiff !== 0) return prefDiff;
  const streamDiff = Number(Boolean(b?.streaming)) - Number(Boolean(a?.streaming));
  if (streamDiff !== 0) return streamDiff;
  const pollDiff = Number(Boolean(b?.polling)) - Number(Boolean(a?.polling));
  if (pollDiff !== 0) return pollDiff;
  const msDiff = parseIsoMs(b?.lastSeenAt) - parseIsoMs(a?.lastSeenAt);
  if (msDiff !== 0) return msDiff;
  return String(b?.lastSeenAt || "").localeCompare(String(a?.lastSeenAt || ""));
}

export function mountMobileRelayRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") throw new TypeError("mountMobileRelayRoutes requires WebServer.register()");
  const checkLocalAccess = typeof opts.checkLocalAccess === "function" ? opts.checkLocalAccess : () => ({ ok: true, status: 200, error: "" });
  const checkMobileAccess = typeof opts.checkMobileAccess === "function" ? opts.checkMobileAccess : (typeof opts.checkAccess === "function" ? opts.checkAccess : checkLocalAccess);
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const touchActivity = typeof opts.touchActivity === "function" ? opts.touchActivity : () => {};
  const getE2eeStream = typeof opts.getE2eeStream === "function" ? opts.getE2eeStream : () => null;
  const nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();
  const maxQueuePerDevice = clampInt(opts.maxQueuePerDevice, 1, 256, MAX_PENDING_PER_DEVICE);
  const exoHome = typeof opts.exoHome === "string" && opts.exoHome.trim() ? opts.exoHome.trim() : "";
  const devicesStorePath = exoHome ? join(exoHome, "mobile-devices.json") : "";
  const { readJsonBody, sendJson } = opts;

  let disposed = false;
  const devices = new Map(), pullWaiters = new Map(), commandsById = new Map(), resultWaiters = new Map(), completedHistory = [];

  function persistDevices() {
    if (!devicesStorePath) return;
    try {
      const payload = {
        version: 1,
        updatedAt: new Date(nowFn()).toISOString(),
        devices: [...devices.values()].map((d) => ({
          deviceId: d.deviceId,
          deviceName: d.deviceName || d.deviceId,
          appVersion: d.appVersion || "",
          transport: d.transport || "remote_e2ee",
          isEmulator: Boolean(d.isEmulator),
          lastSeenAt: d.lastSeenAt || "",
          preferred: Boolean(d.preferred),
        })),
      };
      atomicWriteJson(devicesStorePath, payload);
    } catch { /* non-fatal persistence */ }
  }

  function loadPersistedDevices() {
    if (!devicesStorePath || !existsSync(devicesStorePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(devicesStorePath, "utf8"));
      const rows = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.devices) ? parsed.devices : []);
      let seenPreferred = false;
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const id = cleanStr(row.deviceId, 80);
        if (!id || !SAFE_ID_RE.test(id)) continue;
        const name = cleanStr(row.deviceName, 80) || id;
        const lastSeenAt = cleanStr(row.lastSeenAt, 60);
        const preferred = row.preferred === true && !seenPreferred;
        if (preferred) seenPreferred = true;
        devices.set(id, {
          deviceId: id,
          deviceName: name,
          appVersion: cleanStr(row.appVersion, 32),
          transport: cleanStr(row.transport, 32) || "remote_e2ee",
          isEmulator: row.isEmulator === true || isEmulatorDevice(name, id),
          lastSeenMs: parseIsoMs(lastSeenAt),
          lastSeenAt,
          preferred,
          queue: [],
          _persistedAt: lastSeenAt,
        });
        if (devices.size >= MAX_DEVICES) break;
      }
    } catch { /* ignore corrupted ledger */ }
  }
  loadPersistedDevices();

  const getLiveStreamDevices = () => {
    const st = getE2eeStream?.()?.getStatus?.();
    return Array.isArray(st?.devices) ? st.devices.filter((d) => d && d.connected === true) : [];
  };
  const isDeviceOnline = (dev, now = nowFn()) => Boolean(dev && (pullWaiters.has(dev.deviceId) || (dev.lastSeenMs > 0 && (now - dev.lastSeenMs) <= ONLINE_TTL_MS)));

  function ensureDevice(deviceId, meta = {}) {
    const id = cleanStr(deviceId, 80), now = nowFn(), touched = meta.touch !== false;
    let rec = devices.get(id);
    let dirty = false;
    const incomingName = cleanStr(meta.deviceName, 80);
    const incomingVer = cleanStr(meta.appVersion, 32);
    const incomingTransport = cleanStr(meta.transport, 32);
    if (!rec) {
      if (devices.size >= MAX_DEVICES) {
        const victim = [...devices.values()].filter((d) => !pullWaiters.has(d.deviceId) && d.queue.length === 0)
          .sort((a, b) => Number(a.preferred) - Number(b.preferred) || Number(b.isEmulator) - Number(a.isEmulator) || a.lastSeenMs - b.lastSeenMs)[0];
        if (victim) devices.delete(victim.deviceId);
        else { const oldestKey = devices.keys().next().value; if (oldestKey) devices.delete(oldestKey); }
      }
      const name = incomingName || id;
      const lastSeenAt = touched ? new Date(now).toISOString() : "";
      rec = {
        deviceId: id,
        deviceName: name,
        appVersion: incomingVer,
        transport: incomingTransport || "remote_e2ee",
        isEmulator: meta.isEmulator === true || isEmulatorDevice(name, id),
        lastSeenMs: touched ? now : 0,
        lastSeenAt,
        preferred: meta.preferred === true,
        queue: [],
        _persistedAt: lastSeenAt,
      };
      devices.set(id, rec);
      dirty = true;
    } else {
      if (incomingName && incomingName !== rec.deviceName && (incomingName !== id || rec.deviceName === id)) {
        rec.deviceName = incomingName;
        dirty = true;
      }
      if (incomingVer && incomingVer !== rec.appVersion) {
        rec.appVersion = incomingVer;
        dirty = true;
      }
      if (incomingTransport && incomingTransport !== rec.transport) {
        rec.transport = incomingTransport;
        dirty = true;
      }
      const nextEmu = meta.isEmulator === true || isEmulatorDevice(rec.deviceName, rec.deviceId);
      if (nextEmu !== rec.isEmulator) {
        rec.isEmulator = nextEmu;
        dirty = true;
      }
      if (touched) {
        const nextIso = new Date(now).toISOString();
        rec.lastSeenMs = now;
        rec.lastSeenAt = nextIso;
        if (rec._persistedAt !== nextIso) {
          rec._persistedAt = nextIso;
          dirty = true;
        }
      }
    }
    if (dirty) persistDevices();
    return rec;
  }

  function touchDevice(deviceId, meta = {}) {
    const id = cleanStr(deviceId, 80);
    if (!id || !SAFE_ID_RE.test(id)) return null;
    const rec = ensureDevice(id, { ...meta, touch: true });
    return {
      deviceId: rec.deviceId,
      deviceName: rec.deviceName,
      ...(rec.appVersion ? { appVersion: rec.appVersion } : {}),
      transport: rec.transport,
      isEmulator: Boolean(rec.isEmulator),
      preferred: Boolean(rec.preferred),
      lastSeenAt: rec.lastSeenAt,
    };
  }

  function collectDeviceSnapshots(now = nowFn()) {
    const list = [];
    const streamById = new Map(getLiveStreamDevices().map((d) => [d.deviceId, d]));
    for (const dev of devices.values()) {
      const sDev = streamById.get(dev.deviceId);
      streamById.delete(dev.deviceId);
      const polling = pullWaiters.has(dev.deviceId);
      const streaming = Boolean(sDev);
      const online = streaming || isDeviceOnline(dev, now);
      const streamSeenMs = parseIsoMs(sDev?.lastSeenAt);
      const latestSeenAt = streamSeenMs > dev.lastSeenMs ? (sDev?.lastSeenAt || dev.lastSeenAt) : (dev.lastSeenAt || sDev?.lastSeenAt || "");
      const appVersion = cleanStr(sDev?.appVersion || dev.appVersion, 32);
      const isEmulator = Boolean(dev.isEmulator || isEmulatorDevice(dev.deviceName, dev.deviceId));
      list.push({
        deviceId: dev.deviceId,
        deviceName: dev.deviceName || dev.deviceId,
        ...(appVersion ? { appVersion } : {}),
        transport: streaming ? "e2ee_stream" : (dev.transport || "remote_e2ee"),
        isEmulator,
        online,
        polling,
        streaming,
        preferred: Boolean(dev.preferred),
        lastSeenAt: latestSeenAt,
        pendingCommands: dev.queue.length,
      });
    }
    for (const sDev of streamById.values()) {
      const name = cleanStr(sDev.deviceName, 80) || sDev.deviceId;
      list.push({
        deviceId: sDev.deviceId,
        deviceName: name,
        ...(sDev.appVersion ? { appVersion: cleanStr(sDev.appVersion, 32) } : {}),
        transport: "e2ee_stream",
        isEmulator: isEmulatorDevice(name, sDev.deviceId),
        online: true,
        polling: false,
        streaming: true,
        preferred: false,
        lastSeenAt: sDev.lastSeenAt || "",
        pendingCommands: 0,
      });
    }
    list.sort(compareMobileDevices);
    return list;
  }

  function settleResultWaiter(commandId, receipt) { const w = resultWaiters.get(commandId); if (!w) return; resultWaiters.delete(commandId); clearTimeout(w.timer); w.resolve(receipt); }
  function removeFromQueue(dev, commandId) { if (!dev || !dev.queue.length) return; const idx = dev.queue.findIndex((c) => c.commandId === commandId); if (idx >= 0) dev.queue.splice(idx, 1); }

  const snapshotCommand = (cmd) => ({
    commandId: cmd.commandId, deviceId: cmd.deviceId, commandType: cmd.commandType, status: cmd.status,
    ok: Boolean(cmd.ok), blockedBySafetyGuard: Boolean(cmd.blockedBySafetyGuard),
    ...(cmd.result !== undefined ? { result: cmd.result } : {}), ...(cmd.error ? { error: cmd.error } : {}),
    createdAt: cmd.createdAt, ...(cmd.dispatchedAt ? { dispatchedAt: cmd.dispatchedAt } : {}), ...(cmd.ackedAt ? { ackedAt: cmd.ackedAt } : {}),
    ...(cmd.expiredAt ? { expiredAt: cmd.expiredAt } : {}), ...(cmd.lateReceivedAt ? { lateReceivedAt: cmd.lateReceivedAt, late: true } : {}),
    ...(cmd.completedAt ? { completedAt: cmd.completedAt } : {}),
  });

  function upsertHistory(cmd) {
    const entry = snapshotCommand(cmd), idx = completedHistory.findIndex((h) => h.commandId === cmd.commandId);
    if (idx >= 0) completedHistory[idx] = entry; else completedHistory.unshift(entry);
    if (completedHistory.length > MAX_HISTORY) completedHistory.length = MAX_HISTORY;
    if (commandsById.size > MAX_HISTORY * 4) {
      for (const [id, rec] of commandsById) { if (FINAL_RECEIPT_STATES.has(rec.status)) commandsById.delete(id); if (commandsById.size <= MAX_HISTORY * 2) break; }
    }
  }

  function markExpired(cmd, now = nowFn()) {
    if (cmd.status !== "queued" && cmd.status !== "dispatched" && cmd.status !== "acked") return;
    const nowIso = new Date(now).toISOString();
    removeFromQueue(devices.get(cmd.deviceId), cmd.commandId);
    cmd.status = "expired"; cmd.expiredAt = nowIso; cmd.completedAt = nowIso;
    cmd.error = cmd.dispatchedAt || cmd.ackedAt ? "等待手机执行回执超时" : "指令在等待手机拉取前已过期";
    upsertHistory(cmd);
    settleResultWaiter(cmd.commandId, { ok: false, status: "expired", delivered: Boolean(cmd.dispatchedAt || cmd.ackedAt), completed: false, timedOut: true, commandId: cmd.commandId, deviceId: cmd.deviceId, commandType: cmd.commandType, expiredAt: nowIso, error: cmd.error });
  }

  function pruneAllExpired() {
    const now = nowFn();
    for (const cmd of commandsById.values()) if ((cmd.status === "queued" || cmd.status === "dispatched" || cmd.status === "acked") && cmd.expiresAtMs <= now) markExpired(cmd, now);
    for (const dev of devices.values()) dev.queue = dev.queue.filter((c) => c.status === "queued" && c.expiresAtMs > now);
  }

  function drainPendingForDevice(dev, maxCount = 8) {
    pruneAllExpired();
    if (dev.queue.length === 0) return [];
    const batch = dev.queue.splice(0, maxCount), nowIso = new Date(nowFn()).toISOString();
    for (const cmd of batch) { cmd.status = "dispatched"; cmd.dispatchedAt = nowIso; }
    return batch.map((c) => ({ commandId: c.commandId, commandType: c.commandType, payload: c.payload, createdAt: c.createdAt }));
  }

  function resolveTargetDeviceId(rawDeviceId) {
    const clean = cleanStr(rawDeviceId, 80);
    if (clean && clean.toLowerCase() !== "auto") { if (!SAFE_ID_RE.test(clean)) throw new Error("deviceId 格式无效"); return clean; }
    const active = collectDeviceSnapshots(nowFn()).filter((d) => d.online);
    if (active.length > 0) return active[0].deviceId;
    throw new Error("当前没有通过公网中转在线的手机设备，请先指定 deviceId 或确认手机已连上");
  }

  async function dispatchCommandToMobile(deviceId, command = {}, callOpts = {}) {
    if (disposed) return { ok: false, delivered: false, completed: false, error: "中转通道已关闭" };
    const targetId = resolveTargetDeviceId(deviceId);
    const commandType = cleanStr(command.commandType || command.type, 48);
    if (!commandType || !SAFE_CMD_TYPE_RE.test(commandType)) throw new Error("请提供合法的 commandType（如 status / background_task / ocr / decision_push / ping）");
    const payload = command.payload && typeof command.payload === "object" && !Array.isArray(command.payload) ? command.payload : {};
    if (commandType.toLowerCase() === "progress_report" &&
        (Object.hasOwn(payload, "update") || Object.hasOwn(payload, "updateSha256")))
      throw new Error("更新卡只能从汇报面板或原项目会话选择已核验的发布版本。");
    const timeoutMs = clampInt(callOpts.timeoutMs ?? command.timeoutMs, MIN_CMD_TIMEOUT_MS, MAX_CMD_TIMEOUT_MS, DEFAULT_CMD_TIMEOUT_MS);
    const waitForResult = Boolean(callOpts.waitForResult ?? command.waitForResult);
    pruneAllExpired();

    const stream = getE2eeStream?.();
    const liveStreamDev = stream && typeof stream.sendRelayCommand === "function" ? getLiveStreamDevices().find((d) => d.deviceId === targetId) : null;
    if (liveStreamDev) {
      const now = nowFn(), createdAt = new Date(now).toISOString(), commandId = `cmd_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      ensureDevice(targetId, { transport: "e2ee_stream", touch: true });
      const rec = { commandId, deviceId: targetId, commandType, payload, status: "dispatched", createdAt, createdMs: now, expiresAtMs: now + timeoutMs, dispatchedAt: createdAt, ackedAt: "", expiredAt: "", lateReceivedAt: "", completedAt: "", ok: false, result: undefined, error: "", blockedBySafetyGuard: false };
      commandsById.set(commandId, rec);
      emitEvent("mobile.relay.dispatched", { deviceId: targetId, commandId, commandType, status: "dispatched", transport: "e2ee_stream", deliveredImmediately: true, createdAt });
      try {
        const res = await stream.sendRelayCommand(targetId, { commandId, commandType, payload, timeoutMs }, { waitForResult, waitForAck: !waitForResult, timeoutMs, ackTimeoutMs: Math.min(timeoutMs, 3000) });
        if (res && res.delivered !== false) {
          if (res.ackedAt && !rec.ackedAt) rec.ackedAt = res.ackedAt;
          if (!waitForResult && res.acked && rec.status === "dispatched") { rec.status = "acked"; rec.ackedAt = rec.ackedAt || new Date(nowFn()).toISOString(); }
          else if (waitForResult && !FINAL_RECEIPT_STATES.has(rec.status)) {
            if (res.timedOut) { markExpired(rec, nowFn()); }
            else { rec.ok = Boolean(res.ok); rec.blockedBySafetyGuard = Boolean(res.blockedBySafetyGuard); rec.result = res.result; rec.error = cleanStr(res.error, 400); rec.status = cleanStr(res.status, 40) || (rec.ok ? "completed" : "failed"); rec.completedAt = res.completedAt || new Date(nowFn()).toISOString(); upsertHistory(rec); }
          }
          return { ...res, commandId, deviceId: targetId, commandType, status: rec.status, transport: "e2ee_stream", deliveredImmediately: true, createdAt };
        }
      } catch { /* fall through seamlessly to HTTP long-poll queue */ }
      commandsById.delete(commandId);
    }

    const dev = ensureDevice(targetId, { touch: false });
    if (dev.queue.length >= maxQueuePerDevice) {
      return { ok: false, httpStatus: 429, status: "queue_full", deviceId: targetId, queueSize: dev.queue.length, maxQueuePerDevice, error: `该设备待派发队列已满（上限 ${maxQueuePerDevice} 条），请稍后重试` };
    }
    const now = nowFn(), createdAt = new Date(now).toISOString(), commandId = `cmd_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const rec = { commandId, deviceId: targetId, commandType, payload, status: "queued", createdAt, createdMs: now, expiresAtMs: now + timeoutMs, dispatchedAt: "", ackedAt: "", expiredAt: "", lateReceivedAt: "", completedAt: "", ok: false, result: undefined, error: "", blockedBySafetyGuard: false };
    commandsById.set(commandId, rec); dev.queue.push(rec);

    let deliveredImmediately = false;
    const waiter = pullWaiters.get(targetId);
    if (waiter) { pullWaiters.delete(targetId); const batch = drainPendingForDevice(dev, 8); if (batch.length > 0) { deliveredImmediately = true; waiter.resolve(batch); } }
    emitEvent("mobile.relay.dispatched", { deviceId: targetId, commandId, commandType, status: rec.status, deliveredImmediately, createdAt });
    if (!waitForResult) return { ok: true, commandId, deviceId: targetId, commandType, status: rec.status, deliveredImmediately, createdAt };

    return new Promise((resolveWait) => {
      const timer = setTimeout(() => {
        resultWaiters.delete(commandId); markExpired(rec, nowFn());
        resolveWait({ ok: false, status: rec.status, commandId, deviceId: targetId, commandType, delivered: deliveredImmediately || Boolean(rec.dispatchedAt || rec.ackedAt), completed: false, timedOut: true, expiredAt: rec.expiredAt, elapsedMs: Math.max(0, nowFn() - now), error: rec.error || "等待手机执行回执超时" });
      }, timeoutMs);
      timer.unref?.();
      resultWaiters.set(commandId, { timer, resolve: (receipt) => resolveWait({ ...receipt, elapsedMs: Math.max(0, nowFn() - now) }) });
    });
  }

  function acknowledgeCommand(body = {}) {
    const commandId = cleanStr(body.commandId, 80);
    if (!commandId) return { status: 400, body: { ok: false, error: "缺少 commandId" } };
    const rec = commandsById.get(commandId);
    if (!rec) return { status: 404, body: { ok: false, error: `未找到对应的指令记录：${commandId}` } };
    const deviceId = cleanStr(body.deviceId, 80);
    if (deviceId && deviceId !== rec.deviceId) return { status: 403, body: { ok: false, error: "deviceId 与该指令归属设备不匹配" } };
    ensureDevice(rec.deviceId, { transport: "remote_e2ee", touch: true });
    if (rec.status === "acked" || rec.status === "expired" || FINAL_RECEIPT_STATES.has(rec.status)) {
      return { status: 200, body: { ok: true, commandId, deviceId: rec.deviceId, status: rec.status, ackedAt: rec.ackedAt || "", idempotent: true } };
    }
    removeFromQueue(devices.get(rec.deviceId), commandId);
    const ackedAt = cleanStr(body.receivedAt, 60) || new Date(nowFn()).toISOString();
    rec.status = "acked"; rec.ackedAt = ackedAt; if (!rec.dispatchedAt) rec.dispatchedAt = ackedAt;
    emitEvent("mobile.relay.acked", { deviceId: rec.deviceId, commandId, commandType: rec.commandType, ackedAt });
    return { status: 200, body: { ok: true, commandId, deviceId: rec.deviceId, status: "acked", ackedAt } };
  }

  function submitCommandResult(body = {}) {
    const commandId = cleanStr(body.commandId, 80);
    if (!commandId) return { status: 400, body: { ok: false, error: "缺少 commandId" } };
    const rec = commandsById.get(commandId);
    if (!rec) return { status: 404, body: { ok: false, error: `未找到对应的指令记录：${commandId}` } };
    const deviceId = cleanStr(body.deviceId, 80);
    if (deviceId && deviceId !== rec.deviceId) return { status: 403, body: { ok: false, error: "deviceId 与该指令归属设备不匹配" } };
    ensureDevice(rec.deviceId, { transport: "remote_e2ee", touch: true });
    if (FINAL_RECEIPT_STATES.has(rec.status)) return { status: 200, body: { ok: true, commandId, deviceId: rec.deviceId, status: rec.status, idempotent: true } };
    removeFromQueue(devices.get(rec.deviceId), commandId);
    const wasExpired = rec.status === "expired", reportedStatus = cleanStr(body.status, 40).toLowerCase();
    const blockedBySafetyGuard = body.blockedBySafetyGuard === true, isUnknownInterrupted = reportedStatus === "unknown_interrupted";
    const ok = !blockedBySafetyGuard && !isUnknownInterrupted && body.ok === true, nowIso = new Date(nowFn()).toISOString();

    rec.ok = ok; rec.blockedBySafetyGuard = blockedBySafetyGuard; rec.result = body.result;
    rec.error = cleanStr(body.error, 400) || (blockedBySafetyGuard ? "触发手机端安全/支付红线守卫，已拦截执行" : (isUnknownInterrupted ? "手机执行途中进程中断，结局未知，请人工确认" : ""));
    rec.status = isUnknownInterrupted ? "unknown_interrupted" : (blockedBySafetyGuard ? "blocked" : (wasExpired ? (ok ? "late_completed" : "late_failed") : (ok ? "completed" : "failed")));
    if (wasExpired) rec.lateReceivedAt = nowIso;
    rec.completedAt = nowIso;
    upsertHistory(rec);

    const receipt = { ok, commandId, deviceId: rec.deviceId, commandType: rec.commandType, delivered: true, completed: !isUnknownInterrupted, status: rec.status, ...(wasExpired ? { late: true, expiredAt: rec.expiredAt, lateReceivedAt: nowIso } : {}), ...(rec.result !== undefined ? { result: rec.result } : {}), ...(rec.error ? { error: rec.error } : {}), blockedBySafetyGuard, completedAt: nowIso };
    settleResultWaiter(commandId, receipt); emitEvent("mobile.relay.result", receipt);
    return { status: 200, body: { ok: true, commandId, deviceId: rec.deviceId, status: rec.status, ...(wasExpired ? { late: true, expiredAt: rec.expiredAt, lateReceivedAt: nowIso } : {}), recorded: true } };
  }

  function getStatus() {
    pruneAllExpired();
    const now = nowFn();
    const list = collectDeviceSnapshots(now);
    let pending = 0, dispatched = 0, acked = 0, completed = 0, lateCompleted = 0, failed = 0, expired = 0, blocked = 0, unknownInterrupted = 0;
    for (const cmd of commandsById.values()) {
      if (cmd.status === "queued") pending += 1;
      else if (cmd.status === "dispatched") dispatched += 1;
      else if (cmd.status === "acked") acked += 1;
      else if (cmd.status === "completed") completed += 1;
      else if (cmd.status === "late_completed") { completed += 1; lateCompleted += 1; }
      else if (cmd.status === "blocked") blocked += 1;
      else if (cmd.status === "expired") { expired += 1; failed += 1; }
      else if (cmd.status === "unknown_interrupted") { unknownInterrupted += 1; failed += 1; }
      else if (cmd.status === "failed" || cmd.status === "late_failed") failed += 1;
    }
    const activeDevice = list.find((d) => d.online) || null;
    const preferredDevice = list.find((d) => d.preferred) || null;
    return {
      ok: true,
      onlineCount: list.filter((d) => d.online).length,
      activeDevice,
      preferredDeviceId: preferredDevice?.deviceId || "",
      devices: list,
      counts: { pending, queued: pending, dispatched, acked, completed, lateCompleted, failed, expired, blocked, unknownInterrupted },
      recentCompleted: completedHistory.slice(0, 20),
      serverTime: new Date(now).toISOString(),
    };
  }

  function pruneEmulators() {
    pruneAllExpired();
    const now = nowFn();
    const streamOnlineIds = new Set(getLiveStreamDevices().map((d) => d.deviceId));
    const removedIds = [];
    for (const [id, dev] of [...devices.entries()]) {
      const online = streamOnlineIds.has(id) || isDeviceOnline(dev, now);
      const emu = Boolean(dev.isEmulator || isEmulatorDevice(dev.deviceName, dev.deviceId));
      if (!online && emu) {
        devices.delete(id);
        removedIds.push(id);
      }
    }
    if (removedIds.length > 0) {
      persistDevices();
      emitEvent("mobile.relay.devices_pruned", { removedCount: removedIds.length, removedIds });
    }
    const st = getStatus();
    return { ok: true, removedCount: removedIds.length, removedIds, devices: st.devices };
  }

  function removeDevice(rawDeviceId) {
    const cleanId = cleanStr(rawDeviceId, 80);
    if (!cleanId) return { ok: false, status: 400, error: "缺少 deviceId" };
    const existed = devices.delete(cleanId);
    const waiter = pullWaiters.get(cleanId);
    if (waiter) {
      pullWaiters.delete(cleanId);
      try { waiter.resolve([], { removed: true }); } catch {}
    }
    if (existed) {
      persistDevices();
      emitEvent("mobile.relay.device_removed", { deviceId: cleanId });
    }
    const st = getStatus();
    return { ok: true, status: 200, removed: existed, deviceId: cleanId, devices: st.devices };
  }

  function setPreferredDevice(rawDeviceId) {
    const cleanId = cleanStr(rawDeviceId, 80);
    if (!cleanId || !SAFE_ID_RE.test(cleanId)) return { ok: false, status: 400, error: "缺少合法的 deviceId" };
    let target = devices.get(cleanId);
    if (!target) {
      const liveStream = getLiveStreamDevices().find((d) => d.deviceId === cleanId);
      if (liveStream) {
        target = ensureDevice(cleanId, {
          deviceName: cleanStr(liveStream.deviceName, 80) || cleanId,
          appVersion: cleanStr(liveStream.appVersion, 32),
          transport: "e2ee_stream",
          touch: true,
        });
      }
    }
    if (!target) return { ok: false, status: 404, error: `未找到指定的手机设备：${cleanId}` };
    for (const dev of devices.values()) dev.preferred = dev.deviceId === cleanId;
    persistDevices();
    emitEvent("mobile.relay.device_selected", { deviceId: cleanId });
    const st = getStatus();
    return {
      ok: true,
      status: 200,
      preferredDeviceId: cleanId,
      device: st.devices.find((d) => d.deviceId === cleanId) || null,
      devices: st.devices,
    };
  }

  function touchFromMobileRequest(req) {
    if (!req) return;
    let deviceId = cleanStr(headerValue(req, "x-exo-device-id") || headerValue(req, "x-device-id"), 80);
    let deviceName = cleanStr(headerValue(req, "x-exo-device-name"), 80);
    let appVersion = cleanStr(headerValue(req, "x-exo-app-version"), 32);
    try {
      const u = new URL(req.url || "/", "http://127.0.0.1");
      if (!deviceId) deviceId = cleanStr(u.searchParams.get("deviceId") || "", 80);
      if (!deviceName) deviceName = cleanStr(u.searchParams.get("deviceName") || "", 80);
      if (!appVersion) appVersion = cleanStr(u.searchParams.get("appVersion") || "", 32);
    } catch {}
    if (!deviceId || !SAFE_ID_RE.test(deviceId)) return;
    touchDevice(deviceId, {
      ...(deviceName ? { deviceName } : {}),
      ...(appVersion ? { appVersion } : {}),
      transport: req.exoAuthenticatedEnvelope === true ? "remote_e2ee" : "mobile_http",
    });
  }

  const regMobilePost = (path, handlerFn) => webServer.register({
    kind: "exact", path, auth: "anonymous",
    handler: async (req, res) => {
      const g = checkMobileAccess(req); if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
      if ((req.method || "GET").toUpperCase() !== "POST") { res.setHeader?.("allow", "POST"); sendJson(res, 405, { ok: false, error: "仅支持 POST" }); return; }
      touchActivity();
      touchFromMobileRequest(req);
      let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
      const out = handlerFn(body); sendJson(res, out.status, out.body);
    },
  });

  const regLocalDevicePost = (path, handlerFn) => webServer.register({
    kind: "exact", path, auth: "anonymous",
    handler: async (req, res) => {
      if (hasRemoteProxyHdr(req)) { sendJson(res, 403, { ok: false, error: "设备台账管理仅限本机电脑端调用" }); return; }
      const g = checkLocalAccess(req); if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
      if ((req.method || "GET").toUpperCase() !== "POST") { res.setHeader?.("allow", "POST"); sendJson(res, 405, { ok: false, error: "仅支持 POST" }); return; }
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
      const out = handlerFn(body || {});
      sendJson(res, out?.status || (out?.ok === false ? 400 : 200), out);
    },
  });

  const reports = createReportEvents({ exoHome: opts.exoHome, getE2eeStream, nowFn });
  const desk = createReportDesk({ exoHome: opts.exoHome, getE2eeStream, reports, nowFn, getUpgrade: opts.getFirstUpgrade });
  const reportConnected = (id, version, source) => {
    reports.wake(id, version, source);
    // A verified legacy pull may precede the authenticated stream. Surface its
    // version hint only after the same device pairs. Never infer report support.
    if (source !== "disconnected") {
      try {
        touchDevice(id, {
          ...(version ? { appVersion: version } : {}),
          transport: source === "stream" || source === "connected" ? "e2ee_stream" : "remote_e2ee",
        });
      } catch {}
      try { desk.remember(id, reports.currentVersion?.(id) || version); } catch {}
    }
  };
  const disposers = [
    registerReportDesk(webServer, { checkLocalAccess: opts.checkLocalAccess, sendJson, readJsonBody, run: desk.run }),
    webServer.register({
      kind: "exact", path: "/api/exoskeleton/mobile/report", auth: "anonymous",
      handler: async (req, res) => {
        if (!opts.checkLocalAccess || hasRemoteProxyHdr(req)) { sendJson(res, 403, { ok: false, error: "仅本机可发起进度汇报。" }); return; }
        const g = checkLocalAccess(req); if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        if (req.method !== "POST") { res.setHeader?.("allow", "POST"); sendJson(res, 405, { ok: false, error: "仅支持 POST" }); return; }
        let body; try { body = await readJsonBody(req); } catch { sendJson(res, 400, { ok: false, error: "请输入有效汇报。" }); return; }
        if (body && Object.hasOwn(body, "update")) {
          sendJson(res, 400, { ok: false, error: "请通过汇报面板选择已核验的发布版本。" }); return;
        }
        const result = await reports.report(body);
        try { desk.note(body?.action === "followup" && result.body?.update ? { ...body, update: result.body.update } : body, result); } catch { /* index failure must not cause redelivery */ }
        sendJson(res, result.status, result.body);
      },
    }),
    webServer.register({
      kind: "exact", path: "/api/exoskeleton/mobile/relay/dispatch", auth: "anonymous",
      handler: async (req, res) => {
        if (hasRemoteProxyHdr(req)) { sendJson(res, 403, { ok: false, error: "指令下发仅限本机电脑端调用" }); return; }
        const g = checkLocalAccess(req); if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "POST") { res.setHeader?.("allow", "POST"); sendJson(res, 405, { ok: false, error: "仅支持 POST" }); return; }
        let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
        try { const out = await dispatchCommandToMobile(body.deviceId, { commandType: body.commandType || body.type, payload: body.payload, timeoutMs: body.timeoutMs, waitForResult: body.waitForResult === true }); sendJson(res, out.httpStatus || 200, out); }
        catch (e) { sendJson(res, 400, { ok: false, error: e instanceof Error ? e.message : String(e) }); }
      },
    }),
    regLocalDevicePost("/api/exoskeleton/mobile/relay/devices/prune", () => pruneEmulators()),
    regLocalDevicePost("/api/exoskeleton/mobile/relay/devices/remove", (body) => removeDevice(body.deviceId)),
    regLocalDevicePost("/api/exoskeleton/mobile/relay/devices/select", (body) => setPreferredDevice(body.deviceId)),
    webServer.register({
      kind: "exact", path: "/api/exoskeleton/mobile/relay/pull", auth: "anonymous",
      handler: async (req, res) => {
        const g = checkMobileAccess(req); if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") { res.setHeader?.("allow", "GET"); sendJson(res, 405, { ok: false, error: "仅支持 GET" }); return; }
        touchActivity();
        const u = new URL(req.url || "/", "http://127.0.0.1"), deviceId = cleanStr(u.searchParams.get("deviceId") || "", 80);
        if (!deviceId || !SAFE_ID_RE.test(deviceId)) { sendJson(res, 400, { ok: false, error: "缺少合法的 deviceId 参数" }); return; }
        const waitMs = clampInt(u.searchParams.get("waitMs"), 0, MAX_WAIT_MS, DEFAULT_WAIT_MS);
        const dev = ensureDevice(deviceId, { deviceName: u.searchParams.get("deviceName") || "", appVersion: u.searchParams.get("appVersion") || "", transport: "remote_e2ee", touch: true });
        if (req.exoAuthenticatedEnvelope === true && u.searchParams.has("appVersion"))
          reportConnected(deviceId, u.searchParams.get("appVersion"), "poll");
        const prev = pullWaiters.get(deviceId); if (prev) { pullWaiters.delete(deviceId); prev.resolve([], { replaced: true }); }
        const immediate = drainPendingForDevice(dev, 8);
        if (immediate.length > 0 || waitMs === 0 || disposed) { sendJson(res, 200, { ok: true, deviceId, commands: immediate, serverTime: new Date(nowFn()).toISOString() }); return; }
        await new Promise((done) => {
          let settled = false;
          const finish = (commands, extra = {}) => {
            if (settled) return; settled = true; clearTimeout(timer);
            if (typeof res.off === "function") res.off("close", onResClose); else if (typeof res.removeListener === "function") res.removeListener("close", onResClose);
            if (pullWaiters.get(deviceId) === waiterObj) pullWaiters.delete(deviceId);
            if (!res.writableEnded) sendJson(res, 200, { ok: true, deviceId, commands, ...extra, serverTime: new Date(nowFn()).toISOString() });
            done();
          };
          const onResClose = () => { if (settled || res.writableEnded) return; settled = true; clearTimeout(timer); if (pullWaiters.get(deviceId) === waiterObj) pullWaiters.delete(deviceId); done(); };
          const timer = setTimeout(() => finish([]), waitMs); timer.unref?.();
          const waiterObj = { resolve: finish, timer }; pullWaiters.set(deviceId, waiterObj);
          if (typeof res.on === "function") res.on("close", onResClose);
        });
      },
    }),
    regMobilePost("/api/exoskeleton/mobile/relay/ack", acknowledgeCommand),
    regMobilePost("/api/exoskeleton/mobile/relay/result", submitCommandResult),
    webServer.register({
      kind: "exact", path: "/api/exoskeleton/mobile/relay/status", auth: "anonymous",
      handler: (req, res) => {
        const g = checkMobileAccess(req); if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") { res.setHeader?.("allow", "GET"); sendJson(res, 405, { ok: false, error: "仅支持 GET" }); return; }
        touchFromMobileRequest(req);
        sendJson(res, 200, getStatus());
      },
    }),
    webServer.register({
      kind: "exact", path: "/api/exoskeleton/mobile/devices", auth: "anonymous",
      handler: (req, res) => {
        const g = checkMobileAccess(req); if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") { res.setHeader?.("allow", "GET"); sendJson(res, 405, { ok: false, error: "仅支持 GET" }); return; }
        touchFromMobileRequest(req);
        sendJson(res, 200, getStatus());
      },
    }),
  ];

  return {
    dispatchCommandToMobile, acknowledgeCommand, submitCommandResult,
    touchDevice, pruneEmulators, removeDevice, setPreferredDevice,
    reportConnected, reportOpened: reports.opened, reportDesk: desk.run,
    recordInstallation: desk.recordInstallation,
    getCommand: (id) => { pruneAllExpired(); const rec = commandsById.get(cleanStr(id, 80)); return rec ? snapshotCommand(rec) : null; },
    getStatus,
    dispose() {
      disposed = true;
      for (const [id, w] of [...pullWaiters.entries()]) { pullWaiters.delete(id); w.resolve([], { closed: true }); }
      for (const [cmdId, w] of [...resultWaiters.entries()]) { resultWaiters.delete(cmdId); clearTimeout(w.timer); w.resolve({ ok: false, commandId: cmdId, delivered: false, completed: false, error: "中转通道已关闭" }); }
      while (disposers.length) { try { disposers.pop()?.(); } catch {} }
    },
  };
}
