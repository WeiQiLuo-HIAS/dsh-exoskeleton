// Unified, cross-process atomic handoff claim ledger shared by:
//   - daemon/codex-mobile.mjs (direct delivery & reconciliation)
//   - daemon/project-room.mjs (room history read, ack, and reply)
//   - daemon/session-relay.mjs (explicit ack)
//   - shells/codex/hooks/live-steer.mjs (PreToolUse / PostToolUse hook pickup)
//
// Zero third-party dependencies so it runs both inside the daemon and inside
// the standalone installed Codex plugin cache. Stores metadata only (never
// message plaintext).
import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const LEDGER_VERSION = 1;
const MAX_ENTRIES = 1200;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const STALE_LOCK_MS = 5000;
const DEAD_PID_GRACE_MS = 200;
const LOCK_WAIT_LIMIT_MS = 1600;
export const STALE_CLAIMING_TTL_MS = 60 * 1000;
const LOCK_CREATE_FLAGS = fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY;
const RETRYABLE_WIN_LOCK_CODES = new Set(["EEXIST", "EPERM", "EACCES", "EBUSY"]);
const VALID_STATES = new Set([
  "claiming",
  "claimable",
  "claimed",
  "handed_off",
  "unconfirmed",
  "queued",
  "replied",
  "failed",
]);

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms) {
  const wait = Math.max(1, Math.min(200, Math.floor(ms)));
  try {
    Atomics.wait(SLEEP_BUF, 0, 0, wait);
  } catch {
    const end = Date.now() + wait;
    while (Date.now() < end) { /* fallback spin */ }
  }
}

export function claimLedgerPath(exoHome) {
  return join(exoHome, "tape", "codex-handoff-claims.json");
}

function lockFilePath(exoHome) {
  return join(exoHome, "tape", "codex-handoff-claims.lock");
}

function inspectLockFile(lockPath) {
  try {
    const st = statSync(lockPath);
    let parsed = null;
    try {
      const raw = readFileSync(lockPath, "utf8").trim();
      if (raw) parsed = JSON.parse(raw);
    } catch { /* partially written or unreadable */ }
    return {
      exists: true,
      mtimeMs: st.mtimeMs,
      pid: Number.isInteger(parsed?.pid) ? parsed.pid : null,
      token: typeof parsed?.token === "string" ? parsed.token : "",
      at: Number.isFinite(Number(parsed?.at)) ? Number(parsed.at) : st.mtimeMs,
    };
  } catch (err) {
    if (err?.code === "ENOENT") return { exists: false };
    return { exists: true, mtimeMs: Date.now(), pid: null, token: "", at: Date.now(), unreadable: true };
  }
}

function isLockInfoStale(info, nowMs, staleLockMs) {
  if (!info || !info.exists || info.unreadable) return false;
  const age = nowMs - Math.min(info.mtimeMs, info.at);
  if (age > staleLockMs) return true;
  if (info.pid !== null && !isPidAlive(info.pid) && age > DEAD_PID_GRACE_MS) return true;
  return false;
}

function unlinkWithWinRetry(filePath) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      unlinkSync(filePath);
      return true;
    } catch (err) {
      if (err?.code === "ENOENT") return true;
      if (err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "EACCES") {
        sleepSync(10 * (attempt + 1));
        continue;
      }
      return false;
    }
  }
  return false;
}

function releaseOwnedLockFile(lockPath, expectedToken, expectedPid = process.pid) {
  const info = inspectLockFile(lockPath);
  if (!info.exists) return true;
  // Strictly refuse to unlink a lock now owned by another process/acquisition.
  if (info.token && info.token !== expectedToken) return false;
  if (!info.token && info.pid !== null && info.pid !== expectedPid) return false;
  return unlinkWithWinRetry(lockPath);
}

/**
 * Reclaim a genuinely stale lock file under an exclusive `.reclaim` coordinator lock,
 * eliminating the classic check-then-unlink TOCTOU race where two waiters unlink a
 * freshly acquired lock belonging to a third winner.
 */
function tryReclaimStaleLock(lockPath, expectedToken, nowMs, staleLockMs) {
  const reclaimPath = `${lockPath}.reclaim`;
  const reclaimToken = `${process.pid}-${nowMs}-${randomBytes(6).toString("hex")}`;
  let rfd = null;
  try {
    rfd = openSync(reclaimPath, LOCK_CREATE_FLAGS, 0o600);
    try {
      writeFileSync(rfd, JSON.stringify({ pid: process.pid, token: reclaimToken, at: nowMs }), "utf8");
    } catch {}
    try { closeSync(rfd); } catch {}
    rfd = null;
  } catch (err) {
    if (err?.code === "EEXIST") {
      const rInfo = inspectLockFile(reclaimPath);
      if (isLockInfoStale(rInfo, nowMs, staleLockMs)) {
        unlinkWithWinRetry(reclaimPath);
      }
    }
    return false;
  }

  try {
    // Re-inspect inside the `.reclaim` critical section before unlinking.
    const latest = inspectLockFile(lockPath);
    if (!latest.exists) return false;
    if (expectedToken && latest.token && latest.token !== expectedToken) {
      // Someone else already acquired a brand-new lock: NEVER touch it!
      return false;
    }
    if (!isLockInfoStale(latest, Date.now(), staleLockMs)) {
      return false;
    }
    return unlinkWithWinRetry(lockPath);
  } finally {
    if (rfd !== null) {
      try { closeSync(rfd); } catch {}
    }
    releaseOwnedLockFile(reclaimPath, reclaimToken, process.pid);
  }
}

export function withClaimLock(exoHome, fn, {
  waitLimitMs = LOCK_WAIT_LIMIT_MS,
  staleLockMs = STALE_LOCK_MS,
} = {}) {
  if (typeof exoHome !== "string" || !exoHome.trim()) return fn(null);
  const tapeDir = join(exoHome, "tape");
  mkdirSync(tapeDir, { recursive: true, mode: 0o700 });
  const lockPath = lockFilePath(exoHome);
  const lockToken = `${process.pid}-${Date.now()}-${randomBytes(8).toString("hex")}`;
  const deadline = Date.now() + Math.max(50, Number(waitLimitMs) || LOCK_WAIT_LIMIT_MS);
  const staleMs = Math.max(100, Number(staleLockMs) || STALE_LOCK_MS);
  let acquired = false;

  while (true) {
    let fd = null;
    try {
      fd = openSync(lockPath, LOCK_CREATE_FLAGS, 0o600);
      try {
        writeFileSync(fd, JSON.stringify({ pid: process.pid, token: lockToken, at: Date.now() }), "utf8");
      } finally {
        try { closeSync(fd); } catch {}
        fd = null;
      }
      acquired = true;
      break;
    } catch (err) {
      if (fd !== null) {
        try { closeSync(fd); } catch {}
      }
      if (!RETRYABLE_WIN_LOCK_CODES.has(err?.code)) throw err;
      const now = Date.now();
      if (err?.code === "EEXIST") {
        const info = inspectLockFile(lockPath);
        if (!info.exists) continue;
        if (isLockInfoStale(info, now, staleMs)) {
          if (tryReclaimStaleLock(lockPath, info.token, now, staleMs)) {
            continue;
          }
        }
      }
      if (Date.now() >= deadline) {
        // Stale or contended lock timeout: break cleanly without corrupting disk
        throw Error("claim_lock_timeout");
      }
      sleepSync(10 + Math.floor(Math.random() * 14));
    }
  }
  try {
    return fn(claimLedgerPath(exoHome));
  } finally {
    if (acquired) {
      releaseOwnedLockFile(lockPath, lockToken, process.pid);
    }
  }
}

function readLedgerRaw(filePath) {
  try {
    const st = lstatSync(filePath);
    if (!st.isFile() || st.nlink !== 1) return { version: LEDGER_VERSION, entries: {} };
    const parsed = JSON.parse(readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
    if (!parsed || typeof parsed !== "object" || typeof parsed.entries !== "object" || Array.isArray(parsed.entries)) {
      return { version: LEDGER_VERSION, entries: {} };
    }
    return { version: LEDGER_VERSION, entries: { ...parsed.entries } };
  } catch {
    return { version: LEDGER_VERSION, entries: {} };
  }
}

function writeLedgerAtomic(filePath, ledger, nowMs = Date.now()) {
  const entries = ledger.entries || {};
  const list = Object.entries(entries);
  if (list.length > MAX_ENTRIES) {
    list.sort((a, b) => Number(a[1]?.updatedAt || 0) - Number(b[1]?.updatedAt || 0));
    const cutoff = nowMs - RETENTION_MS;
    const pruned = {};
    const keepStart = Math.max(0, list.length - MAX_ENTRIES);
    for (let i = 0; i < list.length; i++) {
      const [id, rec] = list[i];
      const active = rec?.state === "claimable" || rec?.state === "claiming" || rec?.state === "unconfirmed";
      if (i >= keepStart || (active && Number(rec?.updatedAt || 0) >= cutoff)) {
        pruned[id] = rec;
      }
    }
    ledger = { version: LEDGER_VERSION, entries: pruned };
  }
  const bytes = JSON.stringify(ledger);
  const tmp = `${filePath}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(tmp, bytes, { flag: "wx", mode: 0o600 });
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      renameSync(tmp, filePath);
      return;
    } catch (err) {
      lastErr = err;
      if (err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "EACCES") {
        sleepSync(15 * (attempt + 1));
        continue;
      }
      break;
    }
  }
  try { unlinkSync(tmp); } catch {}
  throw lastErr;
}

function normalizeStr(v, max = 200) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function isStaleClaiming(rec, nowMs, staleClaimingMs) {
  if (!rec || rec.state !== "claiming") return false;
  const ttl = Number(staleClaimingMs);
  if (!Number.isFinite(ttl) || ttl <= 0) return false;
  const ts = Number(rec.updatedAt || rec.createdAt || 0);
  return Number.isFinite(ts) && ts > 0 && (nowMs - ts) >= ttl;
}

function matchesEventKey(rec, roomId, eventId, sessionId) {
  if (!rec || !eventId || !sessionId) return false;
  if (rec.sessionId !== sessionId || rec.eventId !== eventId) return false;
  if (roomId && rec.roomId && rec.roomId !== roomId) return false;
  return true;
}

/**
 * Look up an existing non-failed claim by deliveryId or stable (roomId, eventId, sessionId).
 */
export function findExistingClaim(exoHome, { deliveryId = "", roomId = "", eventId = "", sessionId = "" } = {}) {
  if (!exoHome) return null;
  const ledger = readLedgerRaw(claimLedgerPath(exoHome));
  if (deliveryId && ledger.entries[deliveryId]) {
    return ledger.entries[deliveryId];
  }
  if (eventId && sessionId) {
    for (const rec of Object.values(ledger.entries)) {
      if (rec?.state !== "failed" && matchesEventKey(rec, roomId, eventId, sessionId)) {
        return rec;
      }
    }
  }
  return null;
}

/**
 * Atomically reserve a delivery in `claiming` state before attempting direct host transport.
 * If the exact stable (roomId, eventId, sessionId) already has a non-failed claim,
 * returns `{ reserved: false, existing }` so callers reuse it instead of creating a second handoff.
 */
export function reserveClaim(exoHome, {
  deliveryId,
  sessionId,
  roomId = "",
  eventId = "",
  source = "room",
  clientUserMessageId = "",
  nowMs = Date.now(),
} = {}) {
  const id = normalizeStr(deliveryId, 120);
  const sid = normalizeStr(sessionId, 120);
  if (!exoHome || !id || !sid) return { reserved: false, existing: null };
  const cleanRoom = normalizeStr(roomId, 260);
  const cleanEvent = normalizeStr(eventId, 160);
  return withClaimLock(exoHome, (filePath) => {
    const ledger = readLedgerRaw(filePath);
    if (ledger.entries[id]) {
      return { reserved: false, existing: ledger.entries[id] };
    }
    if (cleanEvent) {
      for (const rec of Object.values(ledger.entries)) {
        if (rec?.state !== "failed" && matchesEventKey(rec, cleanRoom, cleanEvent, sid)) {
          return { reserved: false, existing: rec };
        }
      }
    }
    const record = {
      deliveryId: id,
      sessionId: sid,
      ...(cleanRoom ? { roomId: cleanRoom } : {}),
      ...(cleanEvent ? { eventId: cleanEvent } : {}),
      source: normalizeStr(source, 40) || "room",
      state: "claiming",
      claimedBy: "",
      ...(clientUserMessageId ? { clientUserMessageId: normalizeStr(clientUserMessageId, 120) } : {}),
      createdAt: nowMs,
      updatedAt: nowMs,
    };
    ledger.entries[id] = record;
    writeLedgerAtomic(filePath, ledger, nowMs);
    return { reserved: true, record };
  });
}

/**
 * Transition an existing delivery claim safely. Late transport outcomes never
 * downgrade an already `replied`, `claimed`, or `handed_off` record.
 */
export function transitionClaim(exoHome, deliveryId, {
  state,
  claimedBy = "",
  turnId = "",
  clientUserMessageId = "",
  reason = "",
  sessionId = "",
  roomId = "",
  eventId = "",
  source = "room",
  allowFrom = null,
  nowMs = Date.now(),
} = {}) {
  const id = normalizeStr(deliveryId, 120);
  if (!exoHome || !id || !VALID_STATES.has(state)) return null;
  return withClaimLock(exoHome, (filePath) => {
    const ledger = readLedgerRaw(filePath);
    let rec = ledger.entries[id];
    if (!rec) {
      if (!sessionId) return null;
      rec = {
        deliveryId: id,
        sessionId: normalizeStr(sessionId, 120),
        ...(roomId ? { roomId: normalizeStr(roomId, 260) } : {}),
        ...(eventId ? { eventId: normalizeStr(eventId, 160) } : {}),
        source: normalizeStr(source, 40) || "room",
        state: "claiming",
        claimedBy: "",
        createdAt: nowMs,
        updatedAt: nowMs,
      };
    }
    if (Array.isArray(allowFrom) && allowFrom.length && !allowFrom.includes(rec.state)) {
      return rec;
    }
    // Terminal / stronger state guards: late responses cannot revert consumed handoffs.
    if (rec.state === "replied" && state !== "replied") return rec;
    if ((rec.state === "claimed" || rec.state === "handed_off") &&
        (state === "claimable" || state === "claiming" || state === "unconfirmed")) {
      return rec;
    }
    rec.state = state;
    if (state === "claimable") {
      rec.claimedBy = "";
      delete rec.claimLeaseToken;
    } else if (claimedBy) {
      rec.claimedBy = normalizeStr(claimedBy, 80);
    }
    if (state !== "claiming") {
      delete rec.claimLeaseToken;
    }
    if (turnId) rec.turnId = normalizeStr(turnId, 120);
    if (clientUserMessageId) rec.clientUserMessageId = normalizeStr(clientUserMessageId, 120);
    if (reason) rec.reason = normalizeStr(reason, 120);
    if (state === "claimed" || state === "handed_off") {
      if (!rec.claimedAt) rec.claimedAt = nowMs;
    }
    if (state === "replied") rec.repliedAt = nowMs;
    rec.updatedAt = nowMs;
    ledger.entries[id] = rec;
    writeLedgerAtomic(filePath, ledger, nowMs);
    return rec;
  });
}

/**
 * Mark deliveries consumed when the original Codex session reads the room,
 * explicitly acks, or posts a reply referencing the original event.
 */
export function markConsumedByRoom(exoHome, {
  sessionId = "",
  deliveryIds = [],
  eventIds = [],
  roomId = "",
  state = "claimed",
  by = "room:history",
  nowMs = Date.now(),
} = {}) {
  const sid = normalizeStr(sessionId, 120);
  const nextState = state === "replied" ? "replied" : "claimed";
  const dIds = [...new Set((Array.isArray(deliveryIds) ? deliveryIds : []).map((x) => normalizeStr(x, 120)).filter(Boolean))];
  const eIds = [...new Set((Array.isArray(eventIds) ? eventIds : []).map((x) => normalizeStr(x, 160)).filter(Boolean))];
  const cleanRoom = normalizeStr(roomId, 260);
  if (!exoHome || !sid || (!dIds.length && !eIds.length)) return { updated: 0, deliveryIds: [] };
  return withClaimLock(exoHome, (filePath) => {
    const ledger = readLedgerRaw(filePath);
    const touched = [];
    const eSet = new Set(eIds);
    const dSet = new Set(dIds);

    for (const [id, rec] of Object.entries(ledger.entries)) {
      if (!rec || rec.sessionId !== sid) continue;
      const hitDelivery = dSet.has(id);
      const hitEvent = Boolean(rec.eventId && eSet.has(rec.eventId) && (!cleanRoom || !rec.roomId || rec.roomId === cleanRoom));
      if (!hitDelivery && !hitEvent) continue;
      if (nextState === "replied") {
        if (rec.state !== "replied") {
          const wasUnclaimed = rec.state === "claimable" || rec.state === "claiming";
          rec.state = "replied";
          rec.repliedAt = nowMs;
          if (!rec.claimedBy || wasUnclaimed) rec.claimedBy = normalizeStr(by, 80);
          rec.updatedAt = nowMs;
          touched.push(id);
        }
      } else {
        // Read/ack claims unclaimed pending deliveries; never downgrades handed_off/replied.
        if (rec.state === "claimable" || rec.state === "claiming") {
          rec.state = "claimed";
          rec.claimedBy = normalizeStr(by, 80);
          rec.claimedAt = nowMs;
          rec.updatedAt = nowMs;
          touched.push(id);
        }
      }
    }

    // If a deliveryId was explicitly known to the room (e.g. legacy pre-ledger record),
    // record it so Hook will not deliver a second copy.
    for (const id of dIds) {
      if (ledger.entries[id]) continue;
      ledger.entries[id] = {
        deliveryId: id,
        sessionId: sid,
        ...(cleanRoom ? { roomId: cleanRoom } : {}),
        ...(eIds.length === 1 ? { eventId: eIds[0] } : {}),
        source: "room",
        state: nextState,
        claimedBy: normalizeStr(by, 80),
        claimedAt: nowMs,
        ...(nextState === "replied" ? { repliedAt: nowMs } : {}),
        createdAt: nowMs,
        updatedAt: nowMs,
      };
      touched.push(id);
    }

    if (touched.length) writeLedgerAtomic(filePath, ledger, nowMs);
    return { updated: touched.length, deliveryIds: touched };
  });
}

/**
 * Phase 1 of two-phase Hook pickup: atomically reserve up to `maxItems` pending
 * candidates within `maxChars` in `claiming` state (with a unique `leaseToken`).
 * Callers MUST write & flush stdout first, then call `commitHookClaim` to finalize
 * as `claimed`. If the process aborts before stdout flush, the lease remains
 * `claiming` and is safely reclaimed once `staleClaimingMs` expires (zero lost messages).
 */
export function beginHookClaim(exoHome, {
  sessionId,
  candidates = [],
  claimer = "hook:PreToolUse",
  maxItems = 5,
  maxChars = 5000,
  formatChunk,
  staleClaimingMs = STALE_CLAIMING_TTL_MS,
  leaseToken = `hook-${process.pid}-${Date.now()}-${randomBytes(6).toString("hex")}`,
  nowMs = Date.now(),
} = {}) {
  const sid = normalizeStr(sessionId, 120);
  if (!exoHome || !sid || !Array.isArray(candidates) || !candidates.length) {
    return { delivered: [], blocks: [], remaining: 0, leaseToken: "" };
  }
  const cleanLease = normalizeStr(leaseToken, 120) || `hook-${process.pid}-${nowMs}-${randomBytes(6).toString("hex")}`;
  return withClaimLock(exoHome, (filePath) => {
    const ledger = readLedgerRaw(filePath);
    const eligible = [];
    const seenIds = new Set();

    for (const item of candidates) {
      const id = normalizeStr(item?.id, 120);
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      const rec = ledger.entries[id];
      if (rec) {
        if (rec.sessionId && rec.sessionId !== sid) continue;
        if (rec.state !== "claimable" && !isStaleClaiming(rec, nowMs, staleClaimingMs)) continue;
      } else if (item.claimableIfUnlisted !== true) {
        continue;
      }
      eligible.push({ ...item, id });
    }

    if (!eligible.length) {
      return { delivered: [], blocks: [], remaining: 0, leaseToken: "" };
    }

    const delivered = [];
    const blocks = [];
    let budget = Math.max(500, Number(maxChars) || 5000);
    const cap = Math.max(1, Number(maxItems) || 5);

    for (const item of eligible) {
      if (delivered.length >= cap) break;
      const chunk = typeof formatChunk === "function" ? formatChunk(item) : String(item.text || "");
      if (chunk.length > budget && blocks.length > 0) break;
      budget -= chunk.length;
      blocks.push(chunk);
      delivered.push(item);

      const existing = ledger.entries[item.id];
      ledger.entries[item.id] = {
        ...(existing || {
          deliveryId: item.id,
          sessionId: sid,
          source: normalizeStr(item.source, 40) || "hook",
          createdAt: nowMs,
        }),
        sessionId: sid,
        state: "claiming",
        claimedBy: normalizeStr(claimer, 80),
        claimLeaseToken: cleanLease,
        updatedAt: nowMs,
      };
    }

    if (delivered.length) {
      writeLedgerAtomic(filePath, ledger, nowMs);
    }

    return {
      delivered,
      blocks,
      remaining: Math.max(0, eligible.length - delivered.length),
      leaseToken: delivered.length ? cleanLease : "",
    };
  });
}

/**
 * Phase 2 of two-phase Hook pickup: commit leased `claiming` deliveries to `claimed`
 * ONLY after stdout output has been written and flushed cleanly.
 */
export function commitHookClaim(exoHome, {
  sessionId,
  deliveryIds = [],
  claimer = "hook:PreToolUse",
  leaseToken = "",
  nowMs = Date.now(),
} = {}) {
  const sid = normalizeStr(sessionId, 120);
  const ids = [...new Set((Array.isArray(deliveryIds) ? deliveryIds : []).map((x) => normalizeStr(x, 120)).filter(Boolean))];
  const cleanLease = normalizeStr(leaseToken, 120);
  if (!exoHome || !sid || !ids.length) return { committed: 0, deliveryIds: [] };
  return withClaimLock(exoHome, (filePath) => {
    const ledger = readLedgerRaw(filePath);
    const committed = [];
    for (const id of ids) {
      const rec = ledger.entries[id];
      if (!rec || rec.sessionId !== sid || rec.state !== "claiming") continue;
      if (cleanLease && rec.claimLeaseToken && rec.claimLeaseToken !== cleanLease) continue;
      rec.state = "claimed";
      rec.claimedBy = normalizeStr(claimer, 80) || rec.claimedBy || "hook";
      rec.claimedAt = nowMs;
      rec.updatedAt = nowMs;
      delete rec.claimLeaseToken;
      committed.push(id);
    }
    if (committed.length) {
      writeLedgerAtomic(filePath, ledger, nowMs);
    }
    return { committed: committed.length, deliveryIds: committed };
  });
}

/**
 * Release leased `claiming` deliveries back to `claimable` when stdout output
 * fails before confirmation. Only releases entries still matching `leaseToken`.
 */
export function releaseHookClaim(exoHome, {
  sessionId,
  deliveryIds = [],
  leaseToken = "",
  reason = "hook_output_failed",
  nowMs = Date.now(),
} = {}) {
  const sid = normalizeStr(sessionId, 120);
  const ids = [...new Set((Array.isArray(deliveryIds) ? deliveryIds : []).map((x) => normalizeStr(x, 120)).filter(Boolean))];
  const cleanLease = normalizeStr(leaseToken, 120);
  if (!exoHome || !sid || !ids.length) return { released: 0, deliveryIds: [] };
  return withClaimLock(exoHome, (filePath) => {
    const ledger = readLedgerRaw(filePath);
    const released = [];
    for (const id of ids) {
      const rec = ledger.entries[id];
      if (!rec || rec.sessionId !== sid || rec.state !== "claiming") continue;
      if (cleanLease && rec.claimLeaseToken && rec.claimLeaseToken !== cleanLease) continue;
      rec.state = "claimable";
      rec.claimedBy = "";
      rec.reason = normalizeStr(reason, 120) || "hook_output_failed";
      rec.updatedAt = nowMs;
      delete rec.claimLeaseToken;
      released.push(id);
    }
    if (released.length) {
      writeLedgerAtomic(filePath, ledger, nowMs);
    }
    return { released: released.length, deliveryIds: released };
  });
}

/**
 * Atomically pick and claim up to `maxItems` pending candidates within `maxChars`
 * for a Codex Hook callback (`PreToolUse` / `PostToolUse`).
 * Pass `holdLease: true` to stay in `claiming` until `commitHookClaim` is called.
 */
export function claimPendingForHook(exoHome, {
  sessionId,
  candidates = [],
  claimer = "hook:PreToolUse",
  maxItems = 5,
  maxChars = 5000,
  formatChunk,
  staleClaimingMs = STALE_CLAIMING_TTL_MS,
  holdLease = false,
  leaseToken,
  nowMs = Date.now(),
} = {}) {
  if (holdLease) {
    return beginHookClaim(exoHome, {
      sessionId,
      candidates,
      claimer,
      maxItems,
      maxChars,
      formatChunk,
      staleClaimingMs,
      leaseToken,
      nowMs,
    });
  }
  const sid = normalizeStr(sessionId, 120);
  if (!exoHome || !sid || !Array.isArray(candidates) || !candidates.length) {
    return { delivered: [], blocks: [], remaining: 0 };
  }
  return withClaimLock(exoHome, (filePath) => {
    const ledger = readLedgerRaw(filePath);
    const eligible = [];
    const seenIds = new Set();

    for (const item of candidates) {
      const id = normalizeStr(item?.id, 120);
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      const rec = ledger.entries[id];
      if (rec) {
        if (rec.sessionId && rec.sessionId !== sid) continue;
        if (rec.state !== "claimable" && !isStaleClaiming(rec, nowMs, staleClaimingMs)) continue;
      } else if (item.claimableIfUnlisted !== true) {
        continue;
      }
      eligible.push({ ...item, id });
    }

    if (!eligible.length) {
      return { delivered: [], blocks: [], remaining: 0 };
    }

    const delivered = [];
    const blocks = [];
    let budget = Math.max(500, Number(maxChars) || 5000);
    const cap = Math.max(1, Number(maxItems) || 5);

    for (const item of eligible) {
      if (delivered.length >= cap) break;
      const chunk = typeof formatChunk === "function" ? formatChunk(item) : String(item.text || "");
      if (chunk.length > budget && blocks.length > 0) break;
      budget -= chunk.length;
      blocks.push(chunk);
      delivered.push(item);

      const existing = ledger.entries[item.id];
      const next = {
        ...(existing || {
          deliveryId: item.id,
          sessionId: sid,
          source: normalizeStr(item.source, 40) || "hook",
          createdAt: nowMs,
        }),
        sessionId: sid,
        state: "claimed",
        claimedBy: normalizeStr(claimer, 80),
        claimedAt: nowMs,
        updatedAt: nowMs,
      };
      delete next.claimLeaseToken;
      ledger.entries[item.id] = next;
    }

    if (delivered.length) {
      writeLedgerAtomic(filePath, ledger, nowMs);
    }

    return {
      delivered,
      blocks,
      remaining: Math.max(0, eligible.length - delivered.length),
    };
  });
}

/**
 * Reclaim abandoned `claiming` leases left behind by crashed or restarted
 * processes once they exceed `staleClaimingMs` (default 60s).
 * Strictly touches ONLY `state === "claiming"` records — never downgrades
 * `handed_off`, `claimed`, `replied`, `unconfirmed`, `queued`, or `failed`.
 */
export function reclaimStaleClaiming(exoHome, {
  sessionId = "",
  staleClaimingMs = STALE_CLAIMING_TTL_MS,
  nowMs = Date.now(),
} = {}) {
  if (!exoHome) return { reclaimed: 0, deliveryIds: [] };
  const ttl = Number(staleClaimingMs);
  if (!Number.isFinite(ttl) || ttl <= 0) return { reclaimed: 0, deliveryIds: [] };
  const sid = normalizeStr(sessionId, 120);
  const preview = readLedgerRaw(claimLedgerPath(exoHome));
  const hasStale = Object.values(preview.entries).some(
    (rec) => (!sid || rec?.sessionId === sid) && isStaleClaiming(rec, nowMs, ttl),
  );
  if (!hasStale) return { reclaimed: 0, deliveryIds: [] };

  return withClaimLock(exoHome, (filePath) => {
    const ledger = readLedgerRaw(filePath);
    const reclaimedIds = [];
    for (const [id, rec] of Object.entries(ledger.entries)) {
      if (sid && rec?.sessionId !== sid) continue;
      if (!isStaleClaiming(rec, nowMs, ttl)) continue;
      rec.state = "claimable";
      rec.claimedBy = "";
      delete rec.claimLeaseToken;
      if (!rec.reason) rec.reason = "stale_claiming_reclaimed";
      rec.updatedAt = nowMs;
      reclaimedIds.push(id);
    }
    if (reclaimedIds.length) {
      writeLedgerAtomic(filePath, ledger, nowMs);
    }
    return { reclaimed: reclaimedIds.length, deliveryIds: reclaimedIds };
  });
}

/**
 * Atomically claim the next `claimable` delivery (or an expired stale `claiming`
 * lease) for a session when the host reconnects, transitioning into `claiming`
 * so Hooks and reconnect flush never deliver the same item concurrently.
 */
export function tryBeginReconnectClaim(exoHome, deliveryId, {
  sessionId,
  by = "direct:reconnect",
  staleClaimingMs = STALE_CLAIMING_TTL_MS,
  nowMs = Date.now(),
} = {}) {
  const id = normalizeStr(deliveryId, 120);
  const sid = normalizeStr(sessionId, 120);
  if (!exoHome || !id || !sid) return false;
  return withClaimLock(exoHome, (filePath) => {
    const ledger = readLedgerRaw(filePath);
    const rec = ledger.entries[id];
    if (!rec || rec.sessionId !== sid) return false;
    if (rec.state !== "claimable" && !isStaleClaiming(rec, nowMs, staleClaimingMs)) return false;
    rec.state = "claiming";
    rec.claimedBy = normalizeStr(by, 80);
    rec.updatedAt = nowMs;
    writeLedgerAtomic(filePath, ledger, nowMs);
    return true;
  });
}

export function listClaimableIds(exoHome, {
  sessionId = "",
  staleClaimingMs = STALE_CLAIMING_TTL_MS,
  nowMs = Date.now(),
} = {}) {
  if (!exoHome) return [];
  const sid = normalizeStr(sessionId, 120);
  try {
    reclaimStaleClaiming(exoHome, { sessionId: sid, staleClaimingMs, nowMs });
  } catch { /* fallback to current ledger view if lock is momentarily contended */ }
  const ledger = readLedgerRaw(claimLedgerPath(exoHome));
  return Object.values(ledger.entries)
    .filter((rec) => rec && rec.state === "claimable" && (!sid || rec.sessionId === sid))
    .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0))
    .map((rec) => rec.deliveryId);
}

export function readClaimRecord(exoHome, deliveryId) {
  if (!exoHome || !deliveryId) return null;
  const ledger = readLedgerRaw(claimLedgerPath(exoHome));
  return ledger.entries[deliveryId] || null;
}
