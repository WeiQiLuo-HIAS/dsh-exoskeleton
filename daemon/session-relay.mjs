/**
 * Cross-Harness Unified Session Directory & Targeted Message Relay (`daemon/session-relay.mjs`).
 *
 * Host-neutral protocol for listing real sessions across connected Harnesses (DSH, Antigravity,
 * and any 3rd-party bridge declaring `session.list` / `session.sendMessage`), sending messages to
 * an existing session or creating a live session (with optional model selection like DS Flash),
 * and delivering targeted hook-injections to existing sessions that cannot be externally woken.
 * Pure Node ESM, zero external dependencies.
 */
import { createHash, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { zstdDecompress } from "node:zlib";
import { dshPublicRecord } from "../loader/dsh-visible-history.js";
import { createSessionOpener } from "./session-open.mjs";
import { createMobileTurns } from "./mobile-turns.mjs";
import { roomDshResult } from "./project-room-dsh.mjs";
import { validateHostSelection, requestedExecution, publicExecution, uncertainCreation, confirmedNewReply, explicitHostReply, existingSelectionReceipt, hasSelection } from "./host-execution.mjs";
import { validateDshIntent, confirmedDsh, dshEvidence, dshAttempt, rejectDsh, dshFailure } from "./dsh-delivery.mjs";
import { beginWake, explainWake, probeReceiver, requestWake, DIRECT_BODY_LIMIT } from "./session-wake.mjs";
import { describeCodexReturn, installedCodex, queueCodex, insertProjectCodex, replyPermit } from "./codex-return.mjs";
import { markConsumedByRoom } from "../shells/codex/delivery-claim.mjs";
import { resolveHumanProjectName, sanitizeHumanSessionTitle } from "./workspace-display.mjs";
import http from "node:http";
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { normalizeLoopbackUrl } from "../core/shared-http.mjs";
import { normalizeWorkspaceKey } from "../core/shared-text-ws.mjs";

const zstdDecompressAsync = typeof zstdDecompress === "function" ? promisify(zstdDecompress) : null;
const SAFE_DSH_SESSION_ID = /^[a-zA-Z0-9_.:@-]{1,120}$/;
const MAX_DSH_LOG_COMPRESSED_BYTES = 32 * 1024 * 1024;
const MAX_DSH_LOG_DECOMPRESSED_BYTES = 64 * 1024 * 1024;
const MAX_DSH_PAGE_BYTES = 3 * 1024 * 1024;

function isSafeLocalAbsolute(p) {
  return typeof p === "string" && p.length > 0 && p.length <= 4096 && isAbsolute(p) &&
    !/[\0\r\n]/.test(p) && !p.startsWith("\\\\") && !p.startsWith("//") &&
    !p.split(/[\\/]/).includes("..") && p.trim() === p;
}

const DSH_MTIME_CACHE_TTL_MS = 15_000;
const CLOCK_ECHO_WINDOW_MS = 5_000;

async function resolveDshSessionDiskMtimeIso(dshRoot, sessionId, cacheMap) {
  if (!isSafeLocalAbsolute(dshRoot) || typeof sessionId !== "string" || !SAFE_DSH_SESSION_ID.test(sessionId) || /^(?:ws:|strm_)/i.test(sessionId)) {
    return "";
  }
  const now = Date.now();
  const cached = cacheMap?.get(sessionId);
  if (cached && now - cached.at < DSH_MTIME_CACHE_TTL_MS) {
    return cached.iso;
  }
  let iso = "";
  const sessionsRoot = join(dshRoot, "sessions");
  try {
    const rootStat = await lstat(dshRoot);
    const sessionsStat = await lstat(sessionsRoot);
    if (!rootStat.isSymbolicLink() && rootStat.isDirectory() && !sessionsStat.isSymbolicLink() && sessionsStat.isDirectory()) {
      const buckets = await readdir(sessionsRoot, { withFileTypes: true });
      for (const bucket of buckets.slice(0, 512)) {
        if (!bucket.isDirectory() || bucket.isSymbolicLink() || bucket.name.includes("..")) continue;
        const logPath = join(sessionsRoot, bucket.name, sessionId, "session.v4.jsonl.zstd");
        try {
          const fStat = await lstat(logPath);
          if (!fStat.isSymbolicLink() && fStat.isFile() && fStat.mtimeMs > 0) {
            iso = new Date(fStat.mtimeMs).toISOString();
            break;
          }
        } catch { /* not in this bucket */ }
      }
    }
  } catch { /* ignore */ }
  cacheMap?.set(sessionId, { iso, at: now });
  return iso;
}

async function readVerifiedDshLocalHistory({ dshRoot, listEndpoint, sessionId, workspaceDir, through }) {
  if (!zstdDecompressAsync || !isSafeLocalAbsolute(dshRoot) || !listEndpoint) return null;
  if (typeof sessionId !== "string" || !SAFE_DSH_SESSION_ID.test(sessionId) || /^(?:ws:|strm_)/i.test(sessionId)) return null;
  if (!isSafeLocalAbsolute(workspaceDir)) return null;
  if (through != null && (!Number.isSafeInteger(through) || through < 0)) return { ok: false, reason: "session_mismatch" };

  let liveList;
  try {
    const r = await loopbackJsonRequest(listEndpoint, "GET", undefined, 4500);
    if (r.status < 200 || r.status >= 300 || !Array.isArray(r.data?.sessions)) return null;
    liveList = r.data.sessions;
  } catch { return null; }

  const liveMatches = liveList.filter((s) =>
    s && typeof s === "object" && clean(s.id || s.sessionId, 120) === sessionId &&
    isSafeLocalAbsolute(s.workspaceDir || s.cwd) && normWs(s.workspaceDir || s.cwd) === normWs(workspaceDir));
  if (liveMatches.length !== 1) return null;

  const sessionsRoot = join(dshRoot, "sessions");
  try {
    const rootStat = await lstat(dshRoot);
    const sessionsStat = await lstat(sessionsRoot);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory() || sessionsStat.isSymbolicLink() || !sessionsStat.isDirectory()) return null;
    if (relative(dshRoot, await realpath(dshRoot)) !== "" || relative(sessionsRoot, await realpath(sessionsRoot)) !== "") return null;
  } catch { return null; }

  let buckets;
  try { buckets = await readdir(sessionsRoot, { withFileTypes: true }); } catch { return null; }

  let foundPath = "", foundStat = null;
  for (const bucket of buckets.slice(0, 512)) {
    if (!bucket.isDirectory() || bucket.isSymbolicLink() || bucket.name.includes("..")) continue;
    const bucketDir = join(sessionsRoot, bucket.name);
    const sessionDir = join(bucketDir, sessionId);
    const logPath = join(sessionDir, "session.v4.jsonl.zstd");
    try {
      const bStat = await lstat(bucketDir);
      if (bStat.isSymbolicLink() || !bStat.isDirectory()) continue;
      const sStat = await lstat(sessionDir);
      if (sStat.isSymbolicLink() || !sStat.isDirectory()) continue;
      const fStat = await lstat(logPath);
      if (fStat.isSymbolicLink() || !fStat.isFile() || fStat.nlink !== 1 || fStat.size <= 0 || fStat.size > MAX_DSH_LOG_COMPRESSED_BYTES) continue;
      if (relative(logPath, await realpath(logPath)) !== "") continue;
      foundPath = logPath;
      foundStat = fStat;
      break;
    } catch { /* not in this bucket */ }
  }
  if (!foundPath || !foundStat) return null;

  let text;
  try {
    const compressed = await readFile(foundPath);
    const afterStat = await lstat(foundPath);
    if (afterStat.isSymbolicLink() || !afterStat.isFile() || afterStat.nlink !== 1 ||
        afterStat.ino !== foundStat.ino || afterStat.dev !== foundStat.dev || afterStat.birthtimeMs !== foundStat.birthtimeMs) {
      return { ok: false, reason: "stale_source" };
    }
    const rawBuf = await zstdDecompressAsync(compressed, { maxOutputLength: MAX_DSH_LOG_DECOMPRESSED_BYTES });
    text = new TextDecoder("utf-8", { fatal: true }).decode(rawBuf);
  } catch { return null; }

  const lines = text.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return null;
  let header;
  try { header = JSON.parse(lines[0]); } catch { return null; }
  if (!header || header.type !== "session" || header.id !== sessionId ||
      !isSafeLocalAbsolute(header.cwd) || normWs(header.cwd) !== normWs(workspaceDir)) {
    return { ok: false, reason: "session_mismatch" };
  }

  const allPublic = [];
  let skipped = false;
  for (let i = 1; i < lines.length; i++) {
    let record;
    try { record = JSON.parse(lines[i]); } catch { skipped = true; continue; }
    let pub;
    try { pub = dshPublicRecord(record, sessionId, workspaceDir, true); }
    catch (e) {
      if (e?.message === "session_mismatch") return { ok: false, reason: "session_mismatch" };
      skipped = true;
      continue;
    }
    if (!pub) continue;
    if (through != null && pub.pos > through) continue;
    if (Buffer.byteLength(JSON.stringify(pub)) > MAX_DSH_PAGE_BYTES) { skipped = true; continue; }
    allPublic.push(pub);
  }
  allPublic.sort((a, b) => a.pos - b.pos);
  const selected = [];
  let bytes = 0, earlier = false;
  for (let i = allPublic.length - 1; i >= 0; i--) {
    const row = allPublic[i];
    const n = Buffer.byteLength(JSON.stringify(row));
    if (selected.length >= 40 || (selected.length > 0 && bytes + n > MAX_DSH_PAGE_BYTES)) {
      earlier = true;
      break;
    }
    bytes += n;
    selected.push(row);
  }
  const sourceRef = createHash("sha256")
    .update(JSON.stringify(["dsh-v4", sessionId, normWs(workspaceDir), foundStat.dev, foundStat.ino, foundStat.birthtimeMs]))
    .digest("hex")
    .slice(0, 28);
  return {
    ok: true,
    hostId: "dsh",
    sessionId,
    workspaceDir,
    earlier,
    skipped,
    sourceRef,
    rows: selected.reverse(),
  };
}

const MAX_DELIVERIES = 240;
const MAX_RETIRED_KEYS = 8000;
const EXPIRED_NON_PENDING_MS = 7 * 24 * 60 * 60 * 1000;
const TICKET_TERMINAL_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const WIN_RETRYABLE_FS_CODES = new Set(["EPERM", "EBUSY", "EACCES", "EEXIST"]);
const MAX_FULL_MESSAGE_CHARS = 100_000;
const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_TIMEOUT_MS = 60_000;
const sha256Hex = (s) => createHash("sha256").update(String(s || ""), "utf8").digest("hex");

function sleepBackoffSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { /* short synchronous backoff for transient Windows locks */ }
}

function writeStoreJsonAtomic(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const salt = randomBytes(4).toString("hex");
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${salt}.tmp`;
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  try {
    writeFileSync(tmpPath, serialized, "utf8");
    let lastErr = null;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        renameSync(tmpPath, filePath);
        return;
      } catch (err) {
        lastErr = err;
        if (!WIN_RETRYABLE_FS_CODES.has(err?.code) || attempt === 5) break;
        sleepBackoffSync(Math.min(120, 20 * (attempt + 1)));
      }
    }
    throw lastErr || new Error("写入投递存储失败");
  } finally {
    try { rmSync(tmpPath, { force: true }); } catch { /* ignore temp cleanup failure */ }
  }
}

const clean = (v, max = 300) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const parseSessionTs = (raw) => {
  const s = clean(raw, 80);
  if (!s) return 0;
  const norm = s.replace(/(\.\d{3})\d+([zZ]|[+-]\d{2}:\d{2})$/, "$1$2");
  const ms = Date.parse(norm);
  return Number.isFinite(ms) ? ms : 0;
};
const isAntigravitySubagentSession = (s) => Boolean(clean(s?.metadata?.parentConversationId || s?.parentConversationId, 120));
const sortSessionsByActivity = (list) => {
  if (!Array.isArray(list) || list.length <= 1) return Array.isArray(list) ? list.slice() : [];
  return list
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const ar = clean(a.item?.runState, 40).toUpperCase() === "RUN_STATE_RUNNING" ? 1 : 0;
      const br = clean(b.item?.runState, 40).toUpperCase() === "RUN_STATE_RUNNING" ? 1 : 0;
      if (ar !== br) return br - ar;
      const at = parseSessionTs(a.item?.updatedAt || a.item?.updateTime);
      const bt = parseSessionTs(b.item?.updatedAt || b.item?.updateTime);
      if (at !== bt) return bt - at;
      return a.idx - b.idx;
    })
    .map((x) => x.item);
};
const normWs = (p) => {
  const s = typeof p === "string" ? p.trim() : "";
  return s ? normalizeWorkspaceKey(resolve(s)) : "";
};

function loopbackJsonRequest(urlStr, method = "GET", bodyObj = undefined, timeoutMs = 10_000) {
  return new Promise((resolveReq, rejectReq) => {
    const safe = normalizeLoopbackUrl(urlStr);
    if (!safe) { rejectReq(new Error("仅允许本机 http 回环地址")); return; }
    const u = new URL(safe);
    const bodyBuf = bodyObj !== undefined ? Buffer.from(JSON.stringify(bodyObj), "utf8") : null;
    let settled = false;
    const done = (err, val) => { if (settled) return; settled = true; clearTimeout(timer); if (err) rejectReq(err); else resolveReq(val); };
    const req = http.request(
      {
        hostname: u.hostname.replace(/^\[|\]$/g, ""),
        port: Number(u.port) || 80,
        path: `${u.pathname}${u.search}`,
        method,
        headers: {
          accept: "application/json",
          ...(bodyBuf ? { "content-type": "application/json; charset=utf-8", "content-length": String(bodyBuf.byteLength) } : {}),
        },
        agent: false,
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c) => { text += c; if (text.length > 4 * 1024 * 1024) { req.destroy(); done(new Error("响应体过大")); } });
        res.on("end", () => {
          let data = {};
          try { data = text.trim() ? JSON.parse(text) : {}; } catch { data = { rawText: text }; }
          done(null, { status: res.statusCode || 0, data });
        });
      },
    );
    const timer = setTimeout(() => { req.destroy(); done(new Error("回环请求超时")); }, Math.max(500, timeoutMs));
    timer.unref?.();
    req.on("error", (err) => done(err));
    if (bodyBuf) req.end(bodyBuf);
    else req.end();
  });
}

function readDeliveryStore(filePath) {
  try {
    const {deliveries, retired = []} = JSON.parse(readFileSync(filePath,"utf8"));
    if (!Array.isArray(deliveries) || deliveries.some(d => !d || typeof d.deliveryId!=="string" || !d.deliveryId) ||
        !Array.isArray(retired) || retired.some(hash => typeof hash!=="string" || !/^[a-f0-9]{64}$/.test(hash)))
      throw new Error("invalid delivery store");
    return {deliveries, retired:new Set(retired)};
  } catch (e) {
    return {deliveries:[],retired:new Set(),locked:e?.code!=="ENOENT"};
  }
}

const storeProblem = () => ({ok:false,status:503,reason:"delivery_store_unavailable",
  error:"本机投递记录无法读写。保留原件与请求号，检查本机存档后再查回执，勿重发。"});
// Retire only closed exchanges. A long session can have more than 240 unread
// messages or pending calls. Team and room receipts retain their original links.
// Initial delivery and same-key replay must expose the same route and answer fields.
function codexReceiptFields(d) {
  if (!d.codexRequestId || d.targetHostId!=="codex") return {};
  return {
    ...(d.workspaceDir ? {workspaceDir:d.workspaceDir} : {}),
    ...(d.nativeWorkspaceDir ? {nativeWorkspaceDir:d.nativeWorkspaceDir} : {}),
    completed:d.deliveryStatus==="replied" && !!d.reply,
    partial:d.deliveryStatus==="in_progress" && !!d.reply,
    queued:["queued_codex","queued_warning"].includes(d.deliveryStatus),
  };
}
function retireable(d, nowMs = Date.now()) {
  if (!d || typeof d !== "object") return true;
  if (d.wake?.state === "attempting") return false;
  if (["creation_unconfirmed", "dsh_unconfirmed", "selection_unconfirmed"].includes(d.deliveryStatus)) return false;

  const isDone = d.ackStatus === "done" && !!d.ackedAt && !!d.ackEvidence;
  const isAcked = d.ackStatus === "acknowledged" && !!d.ackedAt;
  const isReplied = d.deliveryStatus === "replied" && !!d.reply;
  const isInjected = d.deliveryStatus === "injected_via_hook" && Boolean(d.ackedAt || d.injectedAt || d.pulledAt);
  const tsRaw = d.ackUpdatedAt || d.ackedAt || d.deliveredAt || d.createdAt || "";
  const tsMs = Date.parse(tsRaw);
  const ageMs = Number.isFinite(tsMs) ? Math.max(0, nowMs - tsMs) : 0;

  // Active ticket/seat links stay in hot storage until terminal AND aged past retention window.
  if (d.ticketLink || d.seatPlanId) {
    return (isDone || isReplied || isAcked) && ageMs >= TICKET_TERMINAL_RETENTION_MS;
  }

  // Standard terminal exchanges retire once outside the hot MAX_DELIVERIES window.
  if (isDone || isReplied) return true;

  // Everyday high-volume deliveries (mobileTurn / replyTo / projectDispatch / project-room / room:* / note-*)
  // retire to the archive log once they reach a confirmed terminal state instead of growing unbounded.
  const isDailyRoutine = Boolean(
    d.mobileTurn
    || d.replyTo
    || d.replyDeliveryId
    || d.projectDispatch
    || d.idempotencyKey?.startsWith("note-")
    || d.fromHost === "project-room"
    || d.fromHost?.startsWith("room:")
    || d.fromHost === "team-swarm",
  );
  if (isDailyRoutine) {
    const mobileClosed = Boolean(d.mobileTurn) && (d.mobileDirect === true || Boolean(d.mobileReply) || isAcked || isInjected);
    const roomClosed = (d.fromHost === "project-room" || d.fromHost?.startsWith("room:") || d.fromHost === "team-swarm")
      && (isAcked || isInjected || (d.deliveryStatus === "sent_live" && d.confirmedTarget === true));
    const routineAcked = isAcked || isInjected;
    if (mobileClosed || roomClosed || routineAcked) return true;
  }

  // Aged-out non-pending records (not waiting in unread hook/inbox queues) can also safely retire.
  const isPendingTodo = d.deliveryStatus === "queued_for_hook_inject"
    || d.deliveryStatus === "queued_in_inbox"
    || d.deliveryStatus === "queued_codex"
    || d.deliveryStatus === "waiting_host";
  if (!isPendingTodo && ageMs >= EXPIRED_NON_PENDING_MS) return true;

  return false;
}

function findProvideEndpoint(shell, capId) {
  const provides = Array.isArray(shell?.provides) ? shell.provides : [];
  const hit = provides.find((p) => p && p.id === capId && p.endpoint);
  return hit ? normalizeLoopbackUrl(hit.endpoint) : "";
}

export function mountSessionRelayRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountSessionRelayRoutes requires WebServer.register()");
  }
  const exoHome = typeof opts.exoHome === "string" && opts.exoHome.trim() ? resolve(opts.exoHome.trim()) : process.cwd();
  const storePath = join(exoHome, "tape", "session-deliveries.json");
  const archivePath = join(exoHome, "tape", "session-deliveries-archive.jsonl");
  const writeStore = typeof opts.writeStoreFile === "function" ? opts.writeStoreFile : writeStoreJsonAtomic;
  const maxHotDeliveries = Number.isSafeInteger(opts.maxDeliveries) && opts.maxDeliveries > 0
    ? opts.maxDeliveries
    : MAX_DELIVERIES;
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const getConnectedShells = typeof opts.getConnectedShells === "function" ? opts.getConnectedShells : () => [];
  const getAntigravityApi = typeof opts.getAntigravityApi === "function" ? opts.getAntigravityApi : () => null;
  const resolveCodexMobile = () => (typeof opts.getCodexMobile === "function" ? opts.getCodexMobile() : opts.codexMobile) || null;
  const resolveBrowserWebAi = () => (typeof opts.getBrowserWebAi === "function" ? opts.getBrowserWebAi() : opts.browserWebAi) || null;
  const resolveApiObserver = () => (typeof opts.getApiObserver === "function" ? opts.getApiObserver() : opts.apiObserver) || null;
  const handoffInbox = opts.handoffInbox || null;
  const evaluatePolicy = typeof opts.evaluatePolicy === "function" ? opts.evaluatePolicy : null;
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const { readJsonBody, sendJson } = opts;

  const tape = readDeliveryStore(storePath);
  let deliveries = tape.deliveries;
  const appendArchive = (rows) => {
    if (!rows.length) return;
    mkdirSync(dirname(archivePath), { recursive: true });
    const archivedAt = new Date().toISOString();
    const lines = rows.map((d) => JSON.stringify({ archivedAt, ...d })).join("\n") + "\n";
    appendFileSync(archivePath, lines, "utf8");
  };
  const save = () => {
    if (tape.locked) throw new Error(storeProblem().error);
    const nowMs = Date.now();
    const cutoff = deliveries.length - maxHotDeliveries;
    const retiredRows = [];
    const nextRetired = new Set(tape.retired);
    let nextDeliveries = deliveries;
    if (cutoff > 0) {
      nextDeliveries = [];
      for (let i = 0; i < deliveries.length; i += 1) {
        const d = deliveries[i];
        if (i < cutoff && retireable(d, nowMs)) {
          retiredRows.push(d);
          if (typeof d.idempotencyKey === "string" && d.idempotencyKey) {
            nextRetired.add(sha256Hex(d.idempotencyKey));
          }
        } else {
          nextDeliveries.push(d);
        }
      }
      if (nextRetired.size > MAX_RETIRED_KEYS) {
        const trimmed = [...nextRetired].slice(-MAX_RETIRED_KEYS);
        nextRetired.clear();
        for (const h of trimmed) nextRetired.add(h);
      }
    }
    if (retiredRows.length) {
      try {
        appendArchive(retiredRows);
      } catch {
        // Keep rows in hot storage if archive append transiently fails, never drop them silently.
        nextDeliveries = deliveries;
        nextRetired.clear();
        for (const h of tape.retired) nextRetired.add(h);
      }
    }
    const payload = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      deliveries: nextDeliveries,
      ...(nextRetired.size ? { retired: [...nextRetired] } : {}),
    };
    try {
      writeStore(storePath, payload);
      deliveries = nextDeliveries;
      tape.deliveries = deliveries;
      tape.retired = nextRetired;
      tape.lastWriteError = null;
    } catch (e) {
      // Transient Windows file lock / I/O jitter must fail ONLY this write and NEVER
      // permanently lock tape.locked = true into an unrecoverable HTTP 503 state.
      const msg = e instanceof Error ? e.message : String(e);
      tape.lastWriteError = msg;
      const errObj = e instanceof Error ? e : new Error(msg);
      errObj.isDeliveryStoreWriteError = true;
      throw errObj;
    }
  };
  const transientWriteFailure = (e) => ({
    ok: false,
    status: 503,
    reason: "delivery_store_write_failed",
    transient: true,
    error: `本次投递记录写盘失败（${e instanceof Error ? e.message : String(e)}），系统未锁死，请稍后重试或复核原件。`,
  });

  // A crash after submission cannot prove that a native turn was never started.
  for (const d of deliveries) if (d.wake?.state === "attempting") {
    d.wake = { ...d.wake, state: "unknown", reason: "core_restarted" };
    d.wake.detail = explainWake(d.wake);
  }
  const receiver = () => probeReceiver(exoHome);
  const returnCommand = opts.codexReturnEnabled === true ? installedCodex() : null;
  const notifyCodex = opts.queueReturn || ((rec, mode) => mode === "existing"
    ? insertProjectCodex(returnCommand, rec) : queueCodex(returnCommand, rec));
  const insertCodex = opts.insertProjectCodex || (rec => insertProjectCodex(returnCommand, rec));
  const pendingProjects = new Set();
  const dshRoot = typeof opts.dshRoot === "string" && isSafeLocalAbsolute(opts.dshRoot) ? opts.dshRoot : "";
  const dshMtimeCache = new Map();
  const hostRpcUpdatedAtTracker = new Map();

  async function sanitizeHostRpcUpdatedAt(hostId, sid, runState, rawUpdatedAt) {
    const cleanRaw = clean(rawUpdatedAt, 60);
    const isBusy = runState === "RUN_STATE_RUNNING" || runState === "RUN_STATE_WAITING_FOR_USER";
    const key = `${hostId}::${sid}`;
    const now = Date.now();
    if (isBusy) {
      const iso = cleanRaw || new Date(now).toISOString();
      hostRpcUpdatedAtTracker.set(key, { lastRealIso: iso, lastRawMs: Date.parse(iso) || now, lastObservedMs: now, clockEchoCount: 0 });
      return iso;
    }

    const rawMs = cleanRaw ? Date.parse(cleanRaw) : Number.NaN;
    const looksLikeNow = Number.isFinite(rawMs) && Math.abs(now - rawMs) <= CLOCK_ECHO_WINDOW_MS;

    // 对 DSH 空闲会话：若未带时间或回报时间紧贴本次查询当下，优先读取原生会话文件真实 mtime 纠偏
    if (hostId === "dsh" && dshRoot && (!cleanRaw || looksLikeNow)) {
      const diskIso = await resolveDshSessionDiskMtimeIso(dshRoot, sid, dshMtimeCache);
      if (diskIso) {
        hostRpcUpdatedAtTracker.set(key, { lastRealIso: diskIso, lastRawMs: rawMs, lastObservedMs: now, clockEchoCount: looksLikeNow ? 1 : 0 });
        return diskIso;
      }
    }

    if (!cleanRaw || !Number.isFinite(rawMs)) {
      return hostRpcUpdatedAtTracker.get(key)?.lastRealIso || "";
    }

    const prev = hostRpcUpdatedAtTracker.get(key);
    // 通用防伪：任意第三方 host_rpc 空闲会话若连续两次回报的时间都紧贴查询时刻且随系统时钟前进，拦截假「刚刚」
    if (looksLikeNow && prev && Number.isFinite(prev.lastRawMs) && rawMs > prev.lastRawMs && (now - prev.lastObservedMs) >= 300) {
      const nextCount = (prev.clockEchoCount || 0) + 1;
      hostRpcUpdatedAtTracker.set(key, { lastRealIso: prev.lastRealIso || "", lastRawMs: rawMs, lastObservedMs: now, clockEchoCount: nextCount });
      return prev.lastRealIso || "";
    }

    hostRpcUpdatedAtTracker.set(key, {
      lastRealIso: looksLikeNow ? (prev?.lastRealIso || "") : cleanRaw,
      lastRawMs: rawMs,
      lastObservedMs: now,
      clockEchoCount: looksLikeNow ? (prev?.clockEchoCount || 0) : 0,
    });
    return cleanRaw;
  }
  async function readDshHistory({sessionId,workspaceDir,through}) {
    const liveDsh = (getConnectedShells() || []).filter(s=>s?.hostId==="dsh" && s.connected!==false);
    const sources = liveDsh.filter(s=>findProvideEndpoint(s,"session.history"));
    if (sources.length > 1) return null;
    if (sources.length === 1) {
      const source=sources[0], endpoint=findProvideEndpoint(source,"session.history");
      const list=findProvideEndpoint(source,"session.list");
      if (!list || endpoint !== list.replace(/\/$/,"")+"/history") return null;
      const r=await loopbackJsonRequest(endpoint,"POST",{sessionId,workspaceDir,...(through==null?{}:{through})},6500);
      if (r.status===409 || r.data?.reason==="session_mismatch") return {ok:false,reason:"session_mismatch"};
      if (r.status===200 && r.data?.ok===true) return r.data;
      if (!dshRoot) return null;
    }
    if (!dshRoot || liveDsh.length !== 1) return null;
    const listEp = findProvideEndpoint(liveDsh[0], "session.list");
    if (!listEp) return null;
    return readVerifiedDshLocalHistory({ dshRoot, listEndpoint: listEp, sessionId, workspaceDir, through });
  }
  async function listAllSessions({ hostId = "", workspaceDir = "", roomLookup = false } = {}) {
    const filterHost = clean(hostId, 80).toLowerCase();
    const filterWs = normWs(workspaceDir);
    const shells = (Array.isArray(getConnectedShells()) ? getConnectedShells() : []).filter((s) => s && s.connected !== false);
    const hosts = [];
    const seenHosts = new Set();

    // 1. Antigravity live conversations via official ConversationService + hook telemetry
    const agyApi = getAntigravityApi();
    const agyShell = shells.find((s) => s.hostId === "antigravity");
    if ((!filterHost || filterHost === "antigravity") && (agyApi || agyShell)) {
      seenHosts.add("antigravity");
      let agyData = { hostId: "antigravity", hostName: "Antigravity", source: "offline", hasLsCredentials: false, sessions: [] };
      if (agyApi && typeof agyApi.listSessions === "function") {
        try { agyData = await agyApi.listSessions(); } catch {}
      }
      const rawAgySessions = (Array.isArray(agyData.sessions) ? agyData.sessions : [])
        .filter((s) => s && !isAntigravitySubagentSession(s) && (!filterWs || !s.workspaceDir || normWs(s.workspaceDir) === filterWs));
      const agyById = new Map();
      for (const s of rawAgySessions) {
        const sid = clean(s.id || s.sessionId, 120);
        if (!sid) continue;
        const prev = agyById.get(sid);
        const prevTs = parseSessionTs(prev?.updatedAt);
        const curTs = parseSessionTs(s.updatedAt);
        if (!prev || curTs >= prevTs) agyById.set(sid, s);
      }
      // An explicit room lookup must see competing rows, including archived
      // ones. The ordinary picker still shows one most recent row per ID.
      const baseSessions = roomLookup ? rawAgySessions : [...agyById.values()];
      const mappedSessions = baseSessions.map((s) => {
        const sid = clean(s.id || s.sessionId, 120);
        const ws = clean(s.workspaceDir || s.cwd, 400);
        const projectName = ws ? resolveHumanProjectName(ws, { exoHome }) : "";
        const phase = clean(s.phase, 40);
        const statusText = clean(s.statusText, 120);
        const toolName = clean(s.toolName, 80);
        const stepIndex = typeof s.stepIndex === "number" && Number.isFinite(s.stepIndex) ? Math.floor(s.stepIndex) : null;
        const phaseSince = clean(s.phaseSince, 60);
        const latestError = clean(s.latestError, 240);
        return {
          ...s,
          id: sid || s.id,
          ...(sid ? { sessionId: s.sessionId || sid } : {}),
          hostId: "antigravity",
          title: sanitizeHumanSessionTitle(s.title || s.name || "", {
            hostId: "antigravity",
            workspaceDir: ws,
            sessionId: sid,
            exoHome,
          }),
          ...(projectName ? { projectName } : {}),
          runState: clean(s.runState || "RUN_STATE_IDLE", 40) || "RUN_STATE_IDLE",
          ...(phase ? { phase } : {}),
          ...(statusText ? { statusText } : {}),
          ...(toolName ? { toolName } : {}),
          ...(stepIndex !== null ? { stepIndex } : {}),
          ...(phaseSince ? { phaseSince } : {}),
          ...(latestError ? { latestError } : {}),
          ...(s.updatedAt || s.updateTime ? { updatedAt: clean(s.updatedAt || s.updateTime, 60) } : {}),
        };
      });
      const sessions = roomLookup ? mappedSessions : sortSessionsByActivity(mappedSessions);
      const existingReceiver = await receiver();
      const agyCallable = Boolean(agyData.hasLsCredentials || agyShell?.callable || existingReceiver?.ready);
      hosts.push({
        hostId: "antigravity",
        hostName: agyData.hostName || "Antigravity",
        online: Boolean(agyShell || agyData.hasLsCredentials || existingReceiver?.ready || sessions.length > 0),
        callable: agyCallable,
        sessionCount: sessions.length,
        supportsCreateLive: Boolean(agyData.hasLsCredentials),
        supportsVerifiedOpen: Boolean(findProvideEndpoint(agyShell, "session.open")),
        supportsExistingDirect: Boolean(existingReceiver?.ready),
        supportsExistingHookInject: true,
        existingReceiver,
        source: agyData.source || "hook_telemetry",
        models: [
          { id: "flash_lite", label: "Flash Lite (极速)" },
          { id: "flash", label: "Flash (均衡快速)" },
          { id: "pro", label: "Pro (深度推理)" },
          { id: "gemini-4-hydrogen-high", label: "Gemini Hydrogen (High)" },
          { id: "gemini-4-neon-high", label: "Gemini Neon (High)" },
        ],
        sessions,
      });
    }

    // 1.5. Codex live threads via injected codexMobile (same source as project-room & mobile)
    const codexMobile = resolveCodexMobile();
    if (
      (!filterHost || filterHost === "codex")
      && !seenHosts.has("codex")
      && codexMobile
      && codexMobile.entryAvailable !== false
      && typeof codexMobile.listCodexMobile === "function"
    ) {
      seenHosts.add("codex");
      let codexRes = null;
      let codexWarning = "";
      try {
        codexRes = await codexMobile.listCodexMobile({ ...(workspaceDir ? { workspaceDir } : {}) });
      } catch (err) {
        codexWarning = err instanceof Error ? err.message : String(err);
      }
      const codexOk = Boolean(codexRes && codexRes.ok !== false && Array.isArray(codexRes.sessions));
      if (!codexWarning && !codexOk) {
        codexWarning = clean(codexRes?.error || "Codex 会话列表暂不可用", 200);
      } else if (!codexWarning && codexRes?.directoryComplete === false) {
        codexWarning = clean(codexRes?.warning || "Codex 目录未读完，请刷新核对。", 200);
      }
      const rawCodex = Array.isArray(codexRes?.sessions) ? codexRes.sessions : [];
      const codexSessions = rawCodex
        .filter((s) => s && typeof s === "object")
        .filter((s) => !filterWs || !s.workspaceDir || normWs(s.workspaceDir) === filterWs)
        .map((s) => {
          const sid = clean(s.id || s.sessionId, 120);
          const ws = clean(s.workspaceDir || s.cwd, 400);
          const projectName = ws ? resolveHumanProjectName(ws, { exoHome }) : "";
          return {
            id: sid,
            sessionId: sid,
            hostId: "codex",
            title: sanitizeHumanSessionTitle(s.title || s.name || "", {
              hostId: "codex",
              workspaceDir: ws,
              sessionId: sid,
              exoHome,
            }),
            workspaceDir: ws,
            ...(projectName ? { projectName } : {}),
            runState: clean(s.runState || "RUN_STATE_UNKNOWN", 40),
            ...(clean(s.phase, 40) ? { phase: clean(s.phase, 40) } : {}),
            ...(clean(s.statusText, 120) ? { statusText: clean(s.statusText, 120) } : {}),
            ...(clean(s.toolName, 80) ? { toolName: clean(s.toolName, 80) } : {}),
            ...(typeof s.stepIndex === "number" && Number.isFinite(s.stepIndex) ? { stepIndex: Math.floor(s.stepIndex) } : {}),
            ...(clean(s.phaseSince, 60) ? { phaseSince: clean(s.phaseSince, 60) } : {}),
            ...(s.updatedAt ? { updatedAt: clean(s.updatedAt, 60) } : {}),
            source: "codex_local",
            ...(roomLookup ? {
              cwd: s.workspaceDir || s.cwd,
              reportedHost: s.hostId || "codex",
              reportedSource: s.source || "codex_local",
              sourceId: s.id || sid,
              sourceDirectory: ws,
            } : {}),
          };
        })
        .filter((s) => s.id);
      const canSendCodex = typeof codexMobile.sendCodexMobile === "function";
      hosts.push({
        hostId: "codex",
        hostName: "Codex",
        online: Boolean(codexOk || codexSessions.length > 0),
        callable: Boolean(canSendCodex && codexSessions.length > 0),
        sessionCount: codexSessions.length,
        supportsCreateLive: false,
        supportsVerifiedOpen: false,
        supportsExistingDirect: Boolean(canSendCodex && codexSessions.length > 0),
        supportsExistingHookInject: false,
        source: "codex_local",
        ...(codexRes?.directoryComplete === false ? { directoryComplete: false } : {}),
        ...(codexWarning ? { warning: codexWarning } : {}),
        models: [],
        sessions: codexSessions,
      });
    }

    // 1.6. Browser Web AI sessions (ChatGPT / Claude / Gemini / DeepSeek / Kimi / Doubao via visible local browser CDP)
    const browserWebAi = resolveBrowserWebAi();
    if ((!filterHost || filterHost === "web-ai") && !seenHosts.has("web-ai") && browserWebAi && typeof browserWebAi.listSessions === "function") {
      seenHosts.add("web-ai");
      const webHost = browserWebAi.listSessions();
      if (webHost && Array.isArray(webHost.sessions) && (webHost.sessions.length > 0 || filterHost === "web-ai")) {
        hosts.push(webHost);
      }
    }

    // 1.7. Open standalone OpenAI/compatible API observer sessions (isolated codex.exe app-server)
    const apiObserver = resolveApiObserver();
    if (
      (!filterHost || filterHost === "api-observer")
      && !seenHosts.has("api-observer")
      && apiObserver
      && typeof apiObserver.listSessions === "function"
    ) {
      seenHosts.add("api-observer");
      let obsHost = null;
      try {
        obsHost = apiObserver.listSessions({ ...(workspaceDir ? { workspaceDir } : {}) });
      } catch {}
      const rawObsSessions = Array.isArray(obsHost?.sessions) ? obsHost.sessions : (Array.isArray(obsHost) ? obsHost : []);
      const obsSessions = rawObsSessions
        .filter((s) => s && typeof s === "object")
        .filter((s) => !filterWs || !s.workspaceDir || normWs(s.workspaceDir) === filterWs)
        .map((s) => {
          const sid = clean(s.id || s.sessionId, 120);
          const ws = clean(s.workspaceDir || s.cwd, 400);
          const projectName = ws ? resolveHumanProjectName(ws, { exoHome }) : "";
          return {
            ...s,
            id: sid,
            sessionId: sid,
            hostId: "api-observer",
            title: clean(s.title || s.name, 140) || `API 观察员 · ${clean(s.model || "API", 60)}`,
            workspaceDir: ws,
            ...(projectName ? { projectName } : {}),
            runState: clean(s.runState || "RUN_STATE_IDLE", 40) || "RUN_STATE_IDLE",
            source: "api_observer",
          };
        })
        .filter((s) => s.id);
      if (obsSessions.length > 0 || filterHost === "api-observer") {
        hosts.push({
          hostId: "api-observer",
          hostName: "API 观察员",
          online: Boolean(obsHost?.codexAvailable !== false),
          callable: obsSessions.length > 0,
          sessionCount: obsSessions.length,
          supportsCreateLive: false,
          supportsVerifiedOpen: false,
          supportsExistingDirect: obsSessions.length > 0,
          supportsExistingHookInject: false,
          source: "api_observer",
          models: Array.isArray(obsHost?.models) ? obsHost.models : [],
          sessions: obsSessions,
        });
      }
    }

    // 2. Every connected Harness declaring `session.list` RPC endpoint (DSH & any 3rd-party bridge)
    for (const shell of shells) {
      if (seenHosts.has(shell.hostId)) continue;
      if (filterHost && shell.hostId.toLowerCase() !== filterHost) continue;
      seenHosts.add(shell.hostId);
      const listEp = findProvideEndpoint(shell, "session.list");
      const sendEp = findProvideEndpoint(shell, "session.sendMessage");
      let sessions = [];
      let models = [];
      let source = "shell_registry";
      let warning = "";
      if (listEp) {
        try {
          const r = await loopbackJsonRequest(listEp, "GET", undefined, 4500);
          if (r.status >= 200 && r.status < 300 && r.data) {
            source = "host_rpc";
            const rawList = Array.isArray(r.data.sessions) ? r.data.sessions : [];
            const filteredRaw = rawList
              .filter((s) => s && typeof s === "object")
              .filter((s) => !filterWs || !s.workspaceDir || normWs(s.workspaceDir) === filterWs);
            const mapped = [];
            for (const s of filteredRaw) {
              const sid = clean(s.id || s.sessionId, 120);
              if (!sid) continue;
              const ws = clean(s.workspaceDir || s.cwd, 400);
              const projectName = ws ? resolveHumanProjectName(ws, { exoHome }) : "";
              const runState = clean(s.runState || (s.running ? "RUN_STATE_RUNNING" : "RUN_STATE_IDLE"), 40);
              const resolvedUpdatedAt = await sanitizeHostRpcUpdatedAt(shell.hostId, sid, runState, s.updatedAt);
              mapped.push({
                id: sid,
                ...(sid ? { sessionId: sid } : {}),
                hostId: shell.hostId,
                title: sanitizeHumanSessionTitle(s.title || s.name || "", {
                  hostId: shell.hostId,
                  workspaceDir: ws,
                  sessionId: sid,
                  exoHome,
                }),
                workspaceDir: ws,
                ...(projectName ? { projectName } : {}),
                runState,
                ...(clean(s.phase, 40) ? { phase: clean(s.phase, 40) } : {}),
                ...(clean(s.statusText, 120) ? { statusText: clean(s.statusText, 120) } : {}),
                ...(clean(s.toolName, 80) ? { toolName: clean(s.toolName, 80) } : {}),
                ...(typeof s.stepIndex === "number" && Number.isFinite(s.stepIndex) ? { stepIndex: Math.floor(s.stepIndex) } : {}),
                ...(clean(s.phaseSince, 60) ? { phaseSince: clean(s.phaseSince, 60) } : {}),
                ...(s.model ? { model: clean(typeof s.model === "string" ? s.model : (s.model.model || s.model.id), 100) } : {}),
                ...(s.roleId ? { roleId: clean(s.roleId, 60) } : {}),
                ...(resolvedUpdatedAt ? { updatedAt: resolvedUpdatedAt } : {}),
                source: "host_rpc",
                ...(roomLookup ? {sessionId:s.sessionId,conversationId:s.conversationId,cwd:s.cwd,
                  reportedHost:s.hostId,reportedSource:s.source,archived:s.archived,status:s.status,
                  sourceId:s.id,sourceDirectory:s.workspaceDir} : {}),
              });
            }
            sessions = mapped;
            const rawModels = Array.isArray(r.data.models) ? r.data.models : [];
            const seenModelKey = new Set();
            for (const m of rawModels) {
              if (!m) continue;
              const isStr = typeof m === "string";
              const mid = clean(isStr ? m : (m.id || m.model), 100);
              if (!mid) continue;
              const prov = isStr ? "" : clean(m.provider || m.providerId || m.providerName || "", 80);
              const dedupKey = `${prov.toLowerCase()}::${mid.toLowerCase()}`;
              if (seenModelKey.has(dedupKey)) continue;
              seenModelKey.add(dedupKey);
              const label = isStr ? mid : clean(m.label || m.name || mid, 120);
              models.push({
                id: mid,
                label,
                ...(prov ? { provider: prov } : {}),
              });
            }
          } else {
            warning = `会话列表接口返回 HTTP ${r.status}`;
          }
        } catch (err) {
          warning = err instanceof Error ? err.message : String(err);
        }
      }
      if (models.length === 0 && shell.callbackUrl) {
        const cfgEp = normalizeLoopbackUrl(`${String(shell.callbackUrl).replace(/\/+$/, "")}/config`);
        if (cfgEp) {
          try {
            const cr = await loopbackJsonRequest(cfgEp, "GET", undefined, 3000);
            const groups = Array.isArray(cr.data?.availableModelGroups) ? cr.data.availableModelGroups : [];
            const seenKey = new Set();
            for (const g of groups) {
              for (const m of Array.isArray(g?.models) ? g.models : []) {
                if (!m?.id) continue;
                const prov = clean(m.provider || g.provider, 80);
                const k = `${prov.toLowerCase()}::${String(m.id).trim().toLowerCase()}`;
                if (seenKey.has(k)) continue;
                seenKey.add(k);
                models.push({
                  ...(prov ? { provider: prov } : {}),
                  id: clean(m.id, 100),
                  label: clean(m.name || m.id, 120) + (g.providerName ? ` (${clean(g.providerName, 40)})` : ""),
                });
              }
            }
          } catch {}
        }
      }
      hosts.push({
        hostId: shell.hostId,
        hostName: shell.hostName || shell.hostId,
        online: true,
        callable: Boolean(sendEp || shell.callable),
        sessionCount: sessions.length,
        supportsCreateLive: Boolean(sendEp),
        supportsVerifiedOpen: Boolean(findProvideEndpoint(shell, "session.open")),
        supportsExistingDirect: Boolean(sendEp),
        supportsExistingHookInject: false,
        source,
        ...(warning ? { warning } : {}),
        models,
        sessions,
      });
    }

    const rawAllSessions = hosts.flatMap((h) => h.sessions || []);
    const allSessions = roomLookup ? rawAllSessions : sortSessionsByActivity(rawAllSessions);
    return { ok: true, hostCount: hosts.length, sessionCount: allSessions.length, hosts, sessions: allSessions };
  }

  // Called from the shared project organ. Supports both cross-host and same-host collaboration.
  async function sendProject(body, ticketLink = null, seatPlanId = "") {
    if (!body?.idempotencyKey || !body.targetHostId || !body.fromHost ||
        !body.targetSessionId || !body.fromSessionId || !body.workspaceDir || body.mode !== "existing")
      return { ok: false, status: 400, error: "需要来自已参与项目的明确原会话。" };
    if (body.targetHostId === "antigravity") {
      return sendToSession({ ...body, mode: "existing", wake: "existing", queueOnly: false }, ticketLink, "", false, seatPlanId);
    }
    if (body.targetHostId === "codex") {
      const key = body.idempotencyKey;
      if (pendingProjects.has(key)) return { ok: false, status: 409, error: "正在处理原投递，请按原请求号回读。" };
      pendingProjects.add(key);
      try {
        return await sendToSession({ ...body, mode: "existing", wake: "existing", queueOnly: false, bypassPolicy: false }, ticketLink, "", true, seatPlanId);
      } finally { pendingProjects.delete(key); }
    }
    return sendToSession({ ...body, mode: "existing", queueOnly: false }, ticketLink, "", false, seatPlanId);
  }
  // A native thread may have a different cwd. Resolve only an exact address,
  // never a project peer, a recent thread or the first connected host.
  async function existingHost(sid, key) {
    const saved = key && deliveries.find(d => d.idempotencyKey === key && d.targetSessionId === sid);
    if (saved?.targetHostId) return saved.targetHostId;
    const { sessions } = await listAllSessions({ roomLookup: true });
    const matches = new Set(sessions.filter(s =>
      (s.sessionId || s.id) === sid && (!s.id || s.id === sid) &&
      (!s.conversationId || s.conversationId === sid) && s.hostId
    ).map(s => s.hostId));
    return matches.size === 1 ? [...matches][0] : "";
  }

  async function sendHandoffToSession(note) {
    const sid = note.targetSessionId;
    if (!sid) return { delivered:false, reason:"便笺已入项目收件箱。没有指定收件会话，未向其他会话直发。" };
    const hostId = note.targetHostId || await existingHost(sid);
    if (!hostId) return { delivered:false, reason:"会话目录未匹配到唯一宿主，原便笺已留在收件箱。" };
    if (opts.allowWake && opts.allowWake()?.allowed !== true)
      return { delivered:false, reason:"当前暂停，原便笺已入箱，未尝试直发。" };
    const target = { hostId, sessionId:sid, workspaceDir:note.targetWorkspaceDir, noteId:note.noteId };
    const letter = await sendToSession({
      targetHostId:hostId, targetSessionId:sid, mode:"existing", workspaceDir:note.targetWorkspaceDir,
      fromHost:note.fromHost, fromSessionId:note.fromSessionId, title:note.title,
      message:note.copyableSummary, artifactVersion:note.artifactVersion,
      idempotencyKey:"note-" + note.noteId,
      ...(hostId === "antigravity" ? { wake:"existing" } : {}),
    }, null, "", false, "", null, {handoffNoteId:note.noteId});
    if (!letter.ok) return { ...target, delivered:false, reason:letter.error || "未确认直投，保留原件。" };
    const row = letter.delivery;
    if (!row || !row.deliveryId || row.targetHostId !== hostId || row.targetSessionId !== sid ||
        row.handoffNoteId !== note.noteId || row.deliveryId !== letter.deliveryId)
      return { ...target, reason:"未取得与原便笺匹配的投递回执。请按原编号回查。" };
    const delivered = row.deliveryStatus === "replied" || row.deliveryStatus === "inserted" ||
      (row.deliveryStatus === "sent_live" && row.confirmedTarget === true);
    return { ...target, deliveryId:row.deliveryId, delivered,
      accepted:row.wake?.state === "accepted" || row.wake?.state === "queued" || row.deliveryStatus === "sent_live",
      reason:delivered ? "已送至指定会话，签收另查。" : "原便笺已入箱，直投尚未确认。请按原号查收。" };
  }

  const writingLetters = new Map();
  async function sendToSession(body = {}, ticketLink = null, replyTo = "", projectDispatch = false, seatPlanId = "", phone = null, replyMeta = null) {
    if (tape.locked) return storeProblem();
    const runSend = async () => {
      try {
        const result = await sendOnce(body, ticketLink, replyTo, projectDispatch, seatPlanId, phone, replyMeta);
        if (!result.ok) return result;
        const row=result.delivery;
        const replayHint=result.idempotent && (body.sessionId || body.targetSessionId || body.conversationId) && hasSelection(body);
        const note=row?.selectionNote || (replayHint ? "本次只回查原投递，未按本次选型重新执行。" : "");
        return note ? {...result,selectionNote:note,selectionApplied:row?.selectionApplied ?? null,
          message:[result.message,note].filter(Boolean).join(" ")} : result;
      } catch (e) {
        if (e?.isDeliveryStoreWriteError) return transientWriteFailure(e);
        throw e;
      }
    };
    // Existing-session transports can await the host before they have a delivery row.
    // Serialize one intent, with no second submit on a concurrent retry.
    const key = body.idempotencyKey;
    if (!key || typeof key !== "string") return runSend();
    if (key.length > 120 || key.trim() !== key)
      return {ok:false,status:400,reason:"invalid_request_id",error:"原请求号需为不超过 120 字的非空文本，不能含首尾空格。"};
    // A durable in-flight row can answer immediately, even while the native
    // notifier is waiting. sendOnce validates ownership before replaying it.
    if (deliveries.some(d=>d.idempotencyKey===key))
      return runSend();
    const pending = writingLetters.get(key);
    const binding = sha256Hex(JSON.stringify([body, ticketLink, replyTo, projectDispatch, seatPlanId, phone?.token]));
    if (pending) {
      if (pending.binding !== binding)
        return {ok:false,status:409,reason:"inflight_conflict",error:"同号投递仍在进行，参数不同。请按原号核对，不要重发。"};
      const result = await pending.job;
      return result.ok ? { ...result, idempotent:true } : result;
    }
    const job=runSend();
    writingLetters.set(key,{job,binding});
    try { return await job; } finally { writingLetters.delete(key); }
  }

  async function sendOnce(body, ticketLink, replyTo, projectDispatch, seatPlanId, phone, replyMeta) {
    function bindReply(row) {
      if (replyMeta?.handoffNoteId) row.handoffNoteId = replyMeta.handoffNoteId;
      if (!replyTo || !replyMeta) return;
      row.replyTo = replyTo;
      row.replyKey = replyMeta.key;
      row.replyRequestId = replyMeta.requestId;
      row.wake = { state:"not_requested", ...row.wake, mode:replyMeta.mode };
      replyMeta.original.replyDeliveryId = row.deliveryId;
    }
    if (body?.sessionMode !== undefined || body?.accountScope !== undefined) {
      return { ok: false, status: 400, reason: "use_verified_open", error: "指定账号范围或运行模式时，请使用专用的新建会话入口。" };
    }
    const rawMsg = typeof body.message === "string" && body.message.trim()
      ? body.message.trim()
      : (typeof body.text === "string" ? body.text.trim() : "");
    if (!rawMsg) return { ok: false, status: 400, reason: "missing_message", error: "请提供需要发送的消息正文 message" };
    if (rawMsg.length > MAX_FULL_MESSAGE_CHARS) {
      return {
        ok: false,
        status: 413,
        reason: "message_too_large",
        error: `消息正文长度（${rawMsg.length} 字）超出单条上限 ${MAX_FULL_MESSAGE_CHARS} 字，已拒绝而非静默截断。`,
      };
    }
    const message = rawMsg;
    const messageSha256 = sha256Hex(message);

    let targetHostId = clean(body.targetHostId || body.hostId, 80);
    const targetSessionId = clean(body.sessionId || body.targetSessionId || body.conversationId, 120);
    const workspaceDir = clean(body.workspaceDir || body.targetWorkspaceDir, 400);
    const artifactVersion = clean(body.artifactVersion, 120);
    if (body.artifactVersion != null && (typeof body.artifactVersion !== "string" || artifactVersion !== body.artifactVersion.trim()))
      return {ok:false,status:400,reason:"invalid_artifact_version",error:"请保留完整的版本号，最多 120 字。未投递。"};
    const projectId = clean(body.projectId, 120);
    const title = clean(body.title, 140);
    const model = clean(body.model, 100);
    const provider = clean(body.provider, 80);
    const fromHost = clean(body.fromHost || body.actor || "exoskeleton", 80) || "exoskeleton";
    const fromSessionId = clean(body.fromSessionId, 120);
    const mode = ["existing", "new", "auto"].includes(String(body.mode || "").toLowerCase())
      ? String(body.mode).toLowerCase()
      : (targetSessionId ? "existing" : "new");
    const waitForReply = body.waitForReply === true;
    const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(2000, Math.floor(Number(body.timeoutMs) || DEFAULT_TIMEOUT_MS)));
    const idemKey = clean(body.idempotencyKey, 120);
    const aliases = [body.sessionId, body.targetSessionId, body.conversationId].filter(Boolean);
    if ([body.targetHostId,body.hostId].some(v => v != null && v !== "" && (typeof v !== "string" || !targetHostId || v.trim() !== targetHostId)) ||
        [body.workspaceDir,body.targetWorkspaceDir].some(v => v != null && v !== "" && (typeof v !== "string" || !workspaceDir || normWs(v) !== normWs(workspaceDir))) ||
        aliases.some(id => typeof id !== "string" || id.trim() !== targetSessionId) ||
        (mode === "new" && targetSessionId) || (mode === "existing" && !targetSessionId)) {
      return { ok: false, status: 400, reason: "target_mismatch", error: "需指定唯一的原会话，新建时不能携带旧会话编号。" };
    }
    if (targetSessionId && !targetHostId) {
      targetHostId = await existingHost(targetSessionId, idemKey);
      if (!targetHostId) return {ok:false,status:409,reason:"target_host_required",
        error:"未能唯一匹配原会话，请从会话列表带上 targetHostId 与 targetSessionId，未投递。"};
    }
    if (body.wake !== undefined && (!["existing", "queue"].includes(body.wake) ||
        !["antigravity", "codex"].includes(targetHostId) || !targetSessionId || (body.wake === "existing" && body.queueOnly === true))) {
      return { ok: false, status: 400, reason: "invalid_wake", error: "请明确反重力或 Codex 已有会话，选择 existing 请求直接唤醒或 queue 仅留信。" };
    }
    const isDirectMobileAg = Boolean(
      targetSessionId &&
      targetHostId === "antigravity" &&
      body.queueOnly !== true &&
      body.wake !== "queue" &&
      body.autoActivateIdle !== false &&
      !ticketLink &&
      /^shellmind(?::|$)|^human(?::|$)/.test(fromHost),
    );
    const wantsWake = Boolean(targetSessionId && targetHostId === "antigravity" && body.queueOnly !== true &&
      (body.wake === "existing" || (body.wake === undefined && (body.autoActivateIdle === true || isDirectMobileAg))));
    const rawWsEmpty = body.workspaceDir === undefined || body.workspaceDir === "";
    if (body.wake === "existing" && (beginWake({ targetSessionId, workspaceDir, idempotencyKey: idemKey }).state !== "attempting" ||
        (!rawWsEmpty && (!workspaceDir || workspaceDir !== body.workspaceDir)) ||
        idemKey !== body.idempotencyKey)) {
      return { ok: false, status: 400, reason: "wake_fields_required", error: "后台提示需要原会话 UUID 和稳定的请求号（如传 workspaceDir 需为绝对路径）。" };
    }

    const shells = (Array.isArray(getConnectedShells()) ? getConnectedShells() : []).filter((s) => s && s.connected !== false);
    const agyApi = getAntigravityApi();

    // Auto-resolve targetHostId if omitted
    let effectiveHostId = targetHostId;
    if (!effectiveHostId) {
      if (model && /deepseek|ds[-_\s]?flash|r1|chat|reasoner/i.test(model)) {
        const dsh = shells.find((s) => s.hostId === "dsh");
        if (dsh) effectiveHostId = "dsh";
      }
      if (!effectiveHostId) {
        const directHost = shells.find((s) => Boolean(findProvideEndpoint(s, "session.sendMessage")));
        if (directHost) effectiveHostId = directHost.hostId;
        else if (agyApi?.hasCredentials?.()) effectiveHostId = "antigravity";
        else if (shells[0]) effectiveHostId = shells[0].hostId;
      }
    }

    const selectionProblem=validateHostSelection(body,{hostId:effectiveHostId,sessionId:targetSessionId});
    if (selectionProblem) return selectionProblem;
    const newAg=effectiveHostId==="antigravity" && !targetSessionId;
    const isDsh=effectiveHostId==="dsh";
    const selectedDsh=isDsh && !!(model || provider);
    if (isDsh) {
      const problem=validateDshIntent(body,{targetSessionId,workspaceDir,idemKey});
      if (problem) return problem;
    }
    const dshBinding=isDsh ? sha256Hex(JSON.stringify([fromHost,fromSessionId,projectId,title,model,provider,mode,
      body.role || "",body.queueOnly===true])) : "";
    const creationBinding=newAg ? sha256Hex(JSON.stringify([fromHost,model,provider,body.requireNativeCreation===true])) : "";
    if (body.requireNativeCreation !== undefined && (body.requireNativeCreation !== true ||
        !newAg || targetHostId!=="antigravity" || mode!=="new" || !idemKey || idemKey!==body.idempotencyKey))
      return {ok:false,status:400,reason:"native_creation_fields",
        error:"请明确指定反重力新会话与原请求号，未创建或转投。"};
    const intentFingerprint = sha256Hex(
      `${effectiveHostId.toLowerCase()}|${targetSessionId}|${normWs(workspaceDir)}|${artifactVersion}|${messageSha256}` +
        (ticketLink ? "|" + JSON.stringify(ticketLink) : "") +
        (body.allowReply === true ? "|return" : "") + (replyTo ? "|reply:" + replyTo : ""),
    );

    if (idemKey) {
      if (tape.retired.has(sha256Hex(idemKey))) return {ok:false,status:409,reason:"receipt_expired",
        idempotent:true,error:"该编号已使用，早期回执已归档。未再次投递，请核对原会话。"};
      const prev = publicExecution(deliveries.find((d) => d.idempotencyKey === idemKey));
      if (prev) {
        if (prev.fromHost !== fromHost || (prev.fromSessionId || "") !== fromSessionId ||
            Boolean(prev.projectDispatch) !== projectDispatch || (prev.replyTo || "") !== replyTo ||
            (prev.seatPlanId || "") !== seatPlanId ||
            JSON.stringify(prev.ticketLink || null) !== JSON.stringify(ticketLink || null)) {
          return {ok:false,status:409,reason:"request_conflict",error:"此编号已用于其他发件会话、工单或通道，请在原会话回查。"};
        }
        if ((prev.mobileTurn || "") !== (phone?.token || "")) {
          return { ok: false, status: 409, reason: "request_conflict", error: "此编号已由另一个投递渠道使用。" };
        }
        const sameTarget = String(prev.targetHostId || "").toLowerCase() === effectiveHostId.toLowerCase()
          && (clean(prev.targetSessionId, 120) === targetSessionId || (!targetSessionId && (prev.transportStatus === "created_live" || prev.deliveryStatus === "created_live")))
          && (normWs(prev.workspaceDir) === normWs(workspaceDir) ||
            (!workspaceDir && prev.nativeWorkspaceDir && !prev.projectWorkspaceDir && normWs(prev.workspaceDir) === normWs(prev.nativeWorkspaceDir)) ||
            (!workspaceDir && prev.dshBinding && prev.dshBinding === dshBinding))
          && (!newAg || !prev.creationBinding || prev.creationBinding===creationBinding)
          && (!isDsh || !prev.dshBinding || prev.dshBinding===dshBinding)
          && (!newAg || (prev.execution?.requestedModel || "") === (model || ""));
        // Before the host creates a session there is no target directory or
        // session to compare. Bind retries to the reserved intent, not a guessed cwd.
        if (newAg && prev.deliveryStatus==="creation_unconfirmed" &&
            prev.targetHostId===effectiveHostId && prev.creationBinding===creationBinding &&
            prev.intentFingerprint===intentFingerprint) return uncertainCreation(prev);
        if (isDsh && dshAttempt(prev) && prev.dshBinding===dshBinding && prev.intentFingerprint===intentFingerprint)
          return dshFailure(prev);
        const sameBody = (prev.messageSha256 || sha256Hex(prev.message || "")) === messageSha256 &&
          (prev.artifactVersion || "") === artifactVersion;
        if (!sameTarget || !sameBody) {
          return {
            ok: false,
            status: 409,
            conflict: true,
            idempotent: false,
            reason: "idempotency_key_conflict",
            idempotencyKey: idemKey,
            existingDeliveryId: prev.deliveryId,
            existingTargetHostId: prev.targetHostId,
            existingTargetSessionId: prev.targetSessionId || "",
            deliveryStatus: "conflict",
            error: `请求编号 ${idemKey} 对应的目标或正文不一致。请核对原投递 ${prev.deliveryId}，不得盲目重发。`,
          };
        }
        return {
          ok: true,
          idempotent: true,
          deliveryId: prev.deliveryId,
          deliveryStatus: prev.deliveryStatus,
          ...(prev.deliveryStatus === "sent_live" ? { activatedLive: true, queued: false } : {}),
          ...(prev.execution ? { execution: prev.execution } : {}),
          ...(prev.dshBinding && prev.model ? { model: prev.model } : {}),
          transportStatus: prev.transportStatus || prev.deliveryStatus,
          ackStatus: prev.ackStatus || (prev.ackedAt ? "acknowledged" : "unacked"),
          targetHostId: prev.targetHostId,
          targetSessionId: prev.targetSessionId,
          ...codexReceiptFields(prev),
          ...(prev.reply ? { reply: prev.reply } : {}),
          delivery: prev,
          ...(prev.wake ? { wake: prev.wake } : {}),
          ...(prev.deliveryStatus==="unconfirmed" ? {queued:false,completed:false} : {}),
          message: prev.deliveryStatus==="unconfirmed"
            ? "已找到原请求，尚未核实宿主是否收到。未重发，请查原会话。"
            : `该跨会话消息已投递过（当前状态：${prev.deliveryStatus}），返回同一回执，未重复发送。`,
        };
      }
    }

    if (!effectiveHostId) {
      return { ok: false, status: 200, reason: "no_target_host", error: "当前没有在线的可投递 AI 宿主，请先启动并连接目标软件。" };
    }

    const policyProject = clean(body.project, 120) || (workspaceDir ? basename(workspaceDir) : "");
    if ((wantsWake || projectDispatch) && opts.allowWake && opts.allowWake()?.allowed !== true)
      return { ok: false, status: 403, reason: "paused", error: "已暂停执行，未尝试唤醒。" };
    if (evaluatePolicy && (wantsWake || body.bypassPolicy !== true)) {
      const pol = evaluatePolicy({
        project: policyProject,
        provider: provider || effectiveHostId,
        model,
        extraCost: body.extraCost === true,
        estimatedCost: typeof body.estimatedCost === "number" ? body.estimatedCost : undefined,
        priceUnknown: body.priceUnknown === true,
        isExternalShare: body.isExternalShare === true,
        modelUnavailable: body.modelUnavailable === true,
        fallbackModel: clean(body.fallbackModel, 100),
      });
      if (pol && pol.allowed === false) {
        emitEvent("policy.blocked", {
          channel: "session_relay",
          targetHostId: effectiveHostId,
          project: policyProject,
          reason: pol.reason || "blocked_by_policy",
          message: pol.message || "操作被用户策略边界拦截",
          at: new Date().toISOString(),
        });
        return {
          ok: false,
          status: 403,
          blocked: true,
          blockedByPolicy: true,
          reason: pol.reason || "blocked_by_policy",
          ...(pol.ruleId ? { ruleId: pol.ruleId } : {}),
          targetHostId: effectiveHostId,
          error: pol.message || "操作被用户当前策略边界拦截",
          message: pol.message || "操作被用户当前策略边界拦截",
        };
      }
    }

    const nowIso = new Date().toISOString();
    const deliveryId = phone?.id || `SD-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const matchedShell = shells.find((s) => s.hostId === effectiveHostId);
    const sendRpcEp = findProvideEndpoint(matchedShell, "session.sendMessage");
    if (body.queueOnly === true && !targetSessionId && (newAg || sendRpcEp))
      return {ok:false,status:400,reason:"creation_queue_conflict",error:"只留信不能启动新会话，请明确指定原会话。"};
    if (!sendRpcEp && !targetSessionId && effectiveHostId !== "antigravity" && (model || provider))
      return {ok:false,status:422,reason:"selection_unsupported",error:"当前目标只能留信，无法保留指定的型号或供应商，未改投。"};
    if (selectedDsh && (!sendRpcEp || findProvideEndpoint(matchedShell,"session.sendSelected")!==sendRpcEp ||
        ticketLink || replyTo || projectDispatch || shells.filter(s=>s.hostId==="dsh").length!==1))
      return {ok:false,status:422,reason:"selection_unsupported",
        error:"当前连接的 DSH 尚不能确认明确选型。请在宿主加载新版外骨骼后再试，未投递或改为留言。"};
    // Persist the intent before the first host call. A pending marker has no message,
    // no workspace or recipient, and cannot be consumed by a hook or a project.
    const pending={deliveryId,fromHost,...(fromSessionId?{fromSessionId}:{}),targetHostId:"antigravity",
      deliveryStatus:"creation_unconfirmed",transportStatus:"creation_unconfirmed",ackStatus:"unacked",
      idempotencyKey:idemKey,intentFingerprint,createdAt:nowIso,creationBinding,execution:requestedExecution(model)};
    if (isDsh && !selectedDsh) {
      delete pending.creationBinding;
      delete pending.execution;
      Object.assign(pending,{targetHostId:"dsh",dshBinding,
        deliveryStatus:"dsh_unconfirmed",transportStatus:"dsh_unconfirmed"});
    }
    if (selectedDsh) {
      delete pending.creationBinding;
      Object.assign(pending,{targetHostId:"dsh",dshBinding,execution:dshEvidence(model,provider),
        deliveryStatus:"selection_unconfirmed",transportStatus:"selection_unconfirmed"});
    }
    const reserveCreation=()=>{
      if ((!newAg && !isDsh) || !idemKey) return;
      deliveries.push(pending);
      try {
        save();
      } catch (e) {
        const idx = deliveries.indexOf(pending);
        if (idx >= 0) deliveries.splice(idx, 1);
        throw e;
      }
    };
    const confirmDelivery=rec=>{
      const i=(newAg || isDsh) && idemKey ? deliveries.indexOf(pending) : -1;
      if (i<0) deliveries.push(rec); else deliveries[i]=rec;
      save();
    };
    const validNewId=s=>typeof s==="string" && s.length>0 && s.length<=120 && s===s.trim() && !/[\x00-\x1f\x7f]/.test(s);


    // Path 1: Host exposes standard `session.sendMessage` RPC endpoint (DSH & 3rd-party bridges)
    if (sendRpcEp && body.queueOnly !== true && !body.requireNativeCreation && !(effectiveHostId === "antigravity" && targetSessionId) && !ticketLink && !replyTo && !projectDispatch) {
      const resolvedModel = model;
      const resolvedProvider = provider;
      try {
        const wantsWorkerTag =
          effectiveHostId === "dsh" &&
          mode === "new" &&
          String(body.role || "").trim().toLowerCase() !== "coordinator" &&
          !message.includes("[ShellMind 随身主脑]") &&
          !/\[DSH 外骨骼工作台 · 角色 /.test(message);
        const rpcMessage = wantsWorkerTag
          ? `[DSH 外骨骼工作台 · 角色 独立执行 (worker.relay)]\n${message}`
          : message;
        const roomTurn=!phone && fromHost==="project-room" && effectiveHostId==="dsh" && mode==="existing";
        reserveCreation();
        const rpcRes = await loopbackJsonRequest(
          sendRpcEp,
          "POST",
          {
            ...(targetSessionId ? { sessionId: targetSessionId } : {}),
            mode,
            message: rpcMessage,
            ...(workspaceDir ? { workspaceDir } : {}),
            ...(title ? { title } : {}),
            ...(resolvedModel ? { model: resolvedModel } : {}),
            ...(resolvedProvider ? { provider: resolvedProvider } : {}),
            waitForReply,
            timeoutMs,
            fromHost,
            ...(phone ? {pairedMobileTurn:true} : {}),
            ...(roomTurn ? {projectRoomTurn:true} : {}),
            ...(fromSessionId ? { fromSessionId } : {}),
            deliveryId,
          },
          timeoutMs + 4000,
        );
        const d = rpcRes.data || {};
        if (selectedDsh && (rpcRes.status<200 || rpcRes.status>=300 ||
            !confirmedDsh(d,{targetSessionId,workspaceDir,model,provider,deliveryId,normWs}))) {
          rejectDsh(pending,d);
          if (idemKey) save();
          return dshFailure(pending,false);
        }
        if (isDsh && !selectedDsh && (rpcRes.status<200 || rpcRes.status>=300 || d.ok!==true ||
            !validNewId(d.sessionId) || (!targetSessionId && d.created!==true))) {
          return dshFailure(pending,false);
        }
        if (rpcRes.status >= 200 && rpcRes.status < 300 && d.ok !== false) {
          if (newAg && (d.created!==true || !validNewId(d.sessionId) ||
              (d.deliveryId && d.deliveryId!==deliveryId) || (d.hostId && d.hostId!==effectiveHostId) ||
              (d.conversationId && d.conversationId!==d.sessionId) || (d.targetSessionId && d.targetSessionId!==d.sessionId)))
            return uncertainCreation(pending,false);
          if (phone && (d.sessionId !== targetSessionId || d.hostId && d.hostId !== effectiveHostId ||
              d.conversationId && d.conversationId !== targetSessionId || d.targetSessionId && d.targetSessionId !== targetSessionId ||
              d.workspaceDir && normWs(d.workspaceDir) !== normWs(workspaceDir) ||
              d.deliveryId && d.deliveryId !== deliveryId)) {
            return {ok:false,status:502,reason:"unexpected_session",error:"原会话未确认本条请求的确切目标，未重投。"};
          }
          if (targetSessionId && (d.created || (d.sessionId && d.sessionId !== targetSessionId) ||
              (d.targetSessionId && d.targetSessionId !== targetSessionId) ||
              (d.conversationId && d.conversationId !== targetSessionId) ||
              (d.hostId && d.hostId !== effectiveHostId) || (d.deliveryId && d.deliveryId !== deliveryId))) {
            return { ok: false, status: 502, reason: "unexpected_session", error: "宿主返回的会话与指定目标不一致，状态未知，不自动重投。" };
          }
          const deliveryStatus = d.created ? "created_live" : "sent_live";
          const phoneReply = !!(phone && d.ok===true && explicitHostReply(d) &&
            (d.state==null || ["replied","completed"].includes(d.state)));
          const roomReceipt=roomTurn ? roomDshResult(d,{sessionId:targetSessionId,workspaceDir,deliveryId}) : undefined;
          const replyText=newAg ? confirmedNewReply(d,deliveryId,d.sessionId) : roomTurn ? roomReceipt.reply : phone ? phoneReply && d.reply : explicitHostReply(d);
          const rec = {
            ...existingSelectionReceipt(body,targetSessionId,isDsh ? "dsh" : "rpc"),
            ...(phone ? {mobileTurn:phone.token,mobileDirect:Boolean(phoneReply)} : {}),
            deliveryId,
            ...(idemKey ? { idempotencyKey: idemKey } : {}),
            fromHost,
            ...(fromSessionId ? { fromSessionId } : {}),
            targetHostId: effectiveHostId,
            targetSessionId: clean(d.sessionId || targetSessionId, 120),
            ...(workspaceDir ? { workspaceDir } : selectedDsh ? {workspaceDir:d.workspaceDir} : {}),
            ...(title ? { title } : {}),
            ...(isDsh ? {dshBinding} : {}),
            ...(newAg ? {execution:requestedExecution(model),creationBinding} :
              selectedDsh ? {execution:dshEvidence(model,provider,d.selection),model:d.selection.model} :
              d.model ? { model: clean(d.model, 100) } : {}),
            message,
            messageLength: message.length,
            messageSha256,
            contentVersion: 1,
            intentFingerprint,
            ...(artifactVersion ? { artifactVersion } : {}),
            deliveryStatus,
            transportStatus: deliveryStatus,
            ackStatus: "unacked",
            ...(replyText ? { reply: String(replyText) } : {}),
            createdAt: nowIso,
            deliveredAt: nowIso,
            touchedTargetFiles: false,
          };
          bindReply(rec);
          if (targetSessionId && d.sessionId === targetSessionId && d.ok === true) rec.confirmedTarget = true;
          confirmDelivery(rec);
          emitEvent("session.message_sent", rec);
          return {
            ok: true,
            idempotent: false,
            deliveryId,
            deliveryStatus,
            targetHostId: effectiveHostId,
            targetSessionId: rec.targetSessionId,
            ...(rec.model ? { model: rec.model } : {}),
            ...(newAg || selectedDsh ? {execution:rec.execution,readConfirmed:false,completed:!!replyText} : {}),
            ...(rec.reply ? { reply: rec.reply } : {}),
            ...(roomReceipt ? {roomReceipt} : {}),
            delivery: rec,
            message: selectedDsh ? (replyText ? "已核对选定会话并收到本次答复。" : "已核对选定会话并投递，尚未确认答复。")+rec.execution.note :
                     newAg ? (replyText ? "新会话已返回对应答复。" : "已新建反重力会话，尚未核实答复。")+rec.execution.note : d.message || (deliveryStatus === "created_live"
              ? `已在 ${matchedShell?.hostName || effectiveHostId} 新建会话 ${rec.targetSessionId} 并送出消息。`
              : `已向 ${matchedShell?.hostName || effectiveHostId} 会话 ${rec.targetSessionId} 实时送出消息。`),
          };
        }
        if (newAg) return uncertainCreation(pending,false);
        return {
          ok: false,
          status: 200,
          reason: d.reason || "host_rpc_failed",
          targetHostId: effectiveHostId,
          error: d.error || d.message || `目标宿主返回 HTTP ${rpcRes.status}`,
        };
      } catch (err) {
        if (newAg) return uncertainCreation(pending,false);
        if (isDsh) return dshFailure(pending,false);
        return {
          ok: false,
          status: 200,
          reason: "host_rpc_error",
          targetHostId: effectiveHostId,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    // Path 1.5: Direct delivery to an existing Codex thread via injected codexMobile
    const codexMobile = resolveCodexMobile();
    if (
      effectiveHostId === "codex"
      && !sendRpcEp
      && !projectDispatch
      && !replyTo
      && !ticketLink
      && body.queueOnly !== true
      && codexMobile
      && codexMobile.entryAvailable !== false
    ) {
      if (!targetSessionId || mode === "new") {
        return {
          ok: false,
          status: 422,
          reason: "codex_create_unsupported",
          targetHostId: "codex",
          error: "Codex 暂不支持自动新建会话，请在会话列表中指定已有的 Codex 活会话发送。",
        };
      }
      if (typeof codexMobile.sendCodexMobile !== "function") {
        return {
          ok: false,
          status: 503,
          reason: "codex_send_unavailable",
          targetHostId: "codex",
          targetSessionId,
          error: "当前本机 Codex 通道暂未开放实时发送接口，未伪造成功。",
        };
      }
      if (opts.allowWake && opts.allowWake()?.allowed !== true) {
        return { ok: false, status: 403, reason: "paused", targetHostId: "codex", targetSessionId, error: "已暂停执行，未向 Codex 发送消息。" };
      }
      const reqKey = idemKey || deliveryId;
      const deviceId = fromHost.startsWith("room:") ? fromHost : "desktop:peek";
      const isAutomatedCollab = fromHost.startsWith("room:") || ["project-room", "team-swarm", "antigravity", "codex", "dsh"].includes(fromHost);
      const useDirectOnly = (isAutomatedCollab || body.deliveryPolicy === "direct_only") && body.wake !== "queue";
      let codexRes;
      try {
        const codexSendPayload = {
          deviceId,
          sessionId: targetSessionId,
          ...(workspaceDir ? { projectWorkspaceDir: workspaceDir } : {}),
          requestId: reqKey,
          text: message,
          ...(useDirectOnly ? { deliveryPolicy: "direct_only" } : {}),
          timeoutMs: waitForReply ? timeoutMs : 0,
        };
        codexRes = (useDirectOnly && typeof codexMobile.deliverCodexRoom === "function")
          ? await codexMobile.deliverCodexRoom(codexSendPayload)
          : await codexMobile.sendCodexMobile(codexSendPayload);
      } catch (err) {
        return {
          ok: false,
          status: 503,
          reason: "codex_send_error",
          targetHostId: "codex",
          targetSessionId,
          error: err instanceof Error ? err.message : "向 Codex 原会话发送时发生异常，请核对原会话状态。",
        };
      }
      if (!codexRes || codexRes.ok !== true) {
        return {
          ok: false,
          status: Number.isInteger(codexRes?.status) ? codexRes.status : 409,
          reason: codexRes?.reason || "codex_send_failed",
          targetHostId: "codex",
          targetSessionId,
          ...(codexRes?.deliveryId ? { deliveryId: codexRes.deliveryId } : {}),
          error: codexRes?.error || "向 Codex 原会话发送未确认成功，请检查 Codex 桌面端状态。",
        };
      }
      const actualDeliveryId = clean(codexRes.deliveryId, 120);
      const nativeWorkspaceDir = clean(codexRes.workspaceDir, 400);
      const actualWs = workspaceDir || nativeWorkspaceDir;
      if (!actualDeliveryId || codexRes.sessionId !== targetSessionId || codexRes.hostId !== "codex" ||
          codexRes.requestId !== reqKey ||
          (codexRes.projectWorkspaceDir && normWs(codexRes.projectWorkspaceDir)!==normWs(workspaceDir))) {
        return {ok:false,status:502,reason:"codex_receipt_mismatch",targetHostId:"codex",targetSessionId,
          error:"未核对到原会话本次投递的回执，请按原号回查，不要重发。"};
      }
      const hasRealReply = Boolean(
        (codexRes.completed === true || codexRes.partial === true) &&
        typeof codexRes.reply === "string" && codexRes.reply.trim()
      );
      const completed = hasRealReply && codexRes.completed === true && codexRes.partial !== true;
      const deliveryStatus = completed ? "replied" : hasRealReply ? "in_progress" :
        (codexRes.wakeState === "inserted" ? "inserted" :
          (["queued_codex","queued_warning","inserted","in_progress","waiting_host","unconfirmed"].includes(codexRes.deliveryStatus)
            ? codexRes.deliveryStatus : codexRes.wakeState === "waiting_host" ? "waiting_host"
            : codexRes.queued===true ? "queued_codex" : "unconfirmed"));
      const rec = {
        ...existingSelectionReceipt(body,targetSessionId),
        deliveryId: actualDeliveryId,
        ...(replyMeta?.handoffNoteId ? {handoffNoteId:replyMeta.handoffNoteId} : {}),
        ...(idemKey ? { idempotencyKey: idemKey } : {}),
        fromHost,
        ...(fromSessionId ? { fromSessionId } : {}),
        targetHostId: "codex",
        targetSessionId,
        ...(actualWs ? { workspaceDir: actualWs } : {}),
        ...(nativeWorkspaceDir ? { nativeWorkspaceDir } : {}),
        codexRequestId: reqKey,
        ...(workspaceDir ? { projectWorkspaceDir: workspaceDir } : {}),
        ...(title ? { title } : {}),
        message,
        messageLength: message.length,
        messageSha256,
        contentVersion: 1,
        intentFingerprint,
        ...(artifactVersion ? { artifactVersion } : {}),
        deliveryStatus,
        transportStatus: deliveryStatus,
        ackStatus: "unacked",
        ...(codexRes.wakeState ? { wake: { state: codexRes.wakeState } } : {}),
        ...(hasRealReply ? { reply: String(codexRes.reply) } : {}),
        createdAt: nowIso,
        ...(hasRealReply || codexRes.wakeState==="inserted" ? {deliveredAt:nowIso} : {}),
        touchedTargetFiles: false,
      };
      deliveries.push(rec);
      save();
      emitEvent("session.message_sent", rec);
      return {
        ok: true,
        idempotent: false,
        deliveryId: rec.deliveryId,
        deliveryStatus,
        transportStatus: deliveryStatus,
        ackStatus: "unacked",
        targetHostId: "codex",
        targetSessionId,
        ...codexReceiptFields(rec),
        ...(rec.wake ? { wake: rec.wake } : {}),
        ...(rec.reply ? { reply: rec.reply } : {}),
        delivery: rec,
        message: deliveryStatus==="unconfirmed"
          ? "已记录原请求号，尚未确认 Codex 收到消息。请按原号查回执，勿重发。" : completed
          ? `已向 Codex 会话 ${targetSessionId} 发送并收到回复。`
          : (hasRealReply && clean(codexRes.reply, 200) || `已投递到 Codex 会话 ${targetSessionId}（状态：${deliveryStatus}）。`),
      };
    }

    // Path 1.6: Direct delivery to a connected Browser Web AI tab via local visible browser CDP
    const browserWebAi = resolveBrowserWebAi();
    if (
      effectiveHostId === "web-ai"
      && !sendRpcEp
      && !projectDispatch
      && !replyTo
      && !ticketLink
      && body.queueOnly !== true
      && browserWebAi
      && typeof browserWebAi.sendMessage === "function"
    ) {
      if (opts.allowWake && opts.allowWake()?.allowed !== true) {
        return { ok: false, status: 403, reason: "paused", targetHostId: "web-ai", targetSessionId, error: "已暂停执行，未向网页 AI 发送消息。" };
      }
      const webRes = await browserWebAi.sendMessage({
        ...(targetSessionId ? { sessionId: targetSessionId } : {}),
        ...(provider || model ? { providerId: provider || model } : {}),
        text: message,
        timeoutMs,
        requestId: idemKey || deliveryId,
      });
      if (!webRes || webRes.ok !== true) {
        return {
          ok: false,
          status: Number.isInteger(webRes?.httpStatus) ? webRes.httpStatus : 200,
          reason: webRes?.reason || webRes?.status || "web_ai_send_failed",
          ...(webRes?.status ? { webAiStatus: webRes.status } : {}),
          ...(webRes?.pageState ? { pageState: webRes.pageState } : {}),
          ...(webRes?.needsHumanAuth ? { needsHumanAuth: true } : {}),
          targetHostId: "web-ai",
          ...(webRes?.sessionId || targetSessionId ? { targetSessionId: webRes?.sessionId || targetSessionId } : {}),
          error: webRes?.error || webRes?.message || "向网页 AI 发送未成功。",
          ...(webRes?.message ? { message: webRes.message } : {}),
        };
      }
      const rec = {
        ...existingSelectionReceipt(body,targetSessionId,"web"),
        deliveryId,
        ...(idemKey ? { idempotencyKey: idemKey } : {}),
        fromHost,
        ...(fromSessionId ? { fromSessionId } : {}),
        targetHostId: "web-ai",
        targetSessionId: clean(webRes.sessionId || targetSessionId, 120),
        ...(workspaceDir ? { workspaceDir } : {}),
        ...(title ? { title } : {}),
        ...(webRes.providerId ? { model: webRes.providerId } : {}),
        message,
        messageLength: message.length,
        messageSha256,
        contentVersion: 1,
        intentFingerprint,
        ...(artifactVersion ? { artifactVersion } : {}),
        deliveryStatus: "replied",
        transportStatus: "replied",
        ackStatus: "unacked",
        ...(webRes.reply ? { reply: String(webRes.reply) } : {}),
        createdAt: nowIso,
        deliveredAt: nowIso,
        touchedTargetFiles: false,
      };
      deliveries.push(rec);
      save();
      emitEvent("session.message_sent", rec);
      return {
        ok: true,
        idempotent: Boolean(webRes.idempotent),
        deliveryId,
        deliveryStatus: "replied",
        transportStatus: "replied",
        ackStatus: "unacked",
        targetHostId: "web-ai",
        targetSessionId: rec.targetSessionId,
        completed: true,
        ...(rec.reply ? { reply: rec.reply } : {}),
        delivery: rec,
        message: `已向网页 AI (${webRes.providerId || "web-ai"}) 发送并收到回复。`,
      };
    }

    // Path 1.7: Direct delivery to an isolated OpenAI/compatible API observer session
    const apiObserver = resolveApiObserver();
    if (
      effectiveHostId === "api-observer"
      && !sendRpcEp
      && !projectDispatch
      && !replyTo
      && !ticketLink
      && body.queueOnly !== true
      && apiObserver
      && typeof apiObserver.sendMessage === "function"
    ) {
      if (!targetSessionId || mode === "new") {
        return {
          ok: false,
          status: 422,
          reason: "api_observer_create_unsupported",
          targetHostId: "api-observer",
          error: "请先通过 API 观察员启动接口创建观察员会话，再指定 sessionId 发送消息。",
        };
      }
      if (opts.allowWake && opts.allowWake()?.allowed !== true) {
        return {
          ok: false,
          status: 403,
          reason: "paused",
          targetHostId: "api-observer",
          targetSessionId,
          error: "已暂停执行，未向 API 观察员发送消息。",
        };
      }
      let obsRes;
      try {
        obsRes = await apiObserver.sendMessage({
          sessionId: targetSessionId,
          text: message,
          fromHost,
          ...(fromSessionId ? { fromSessionId } : {}),
          ...(workspaceDir ? { workspaceDir } : {}),
          ...(body.roomId ? { roomId: body.roomId } : {}),
          ...(body.roomMessageId ? { roomMessageId: body.roomMessageId } : {}),
          ...(body.replyTo ? { replyTo: body.replyTo } : {}),
          ...(body.roomMessageKind ? { roomMessageKind: body.roomMessageKind } : {}),
          waitForReply: body.waitForReply === true,
          timeoutMs,
          requestId: idemKey || deliveryId,
          deliveryId,
        });
      } catch (err) {
        return {
          ok: false,
          status: 503,
          reason: "api_observer_send_error",
          targetHostId: "api-observer",
          targetSessionId,
          error: err instanceof Error ? err.message : "向 API 观察员发送消息失败",
        };
      }
      if (!obsRes || obsRes.ok !== true) {
        return {
          ok: false,
          status: Number.isInteger(obsRes?.status) ? obsRes.status : 400,
          reason: obsRes?.reason || "api_observer_send_failed",
          targetHostId: "api-observer",
          targetSessionId,
          error: obsRes?.error || "向 API 观察员发送未确认成功。",
        };
      }
      const isReplied = obsRes.state === "replied" || (obsRes.completed === true && typeof obsRes.reply === "string" && obsRes.reply.trim().length > 0);
      const isAckOnly = obsRes.state === "acknowledged";
      const deliveryStatus = isReplied ? "replied" : "sent_live";
      const ackStatus = isReplied ? "done" : (isAckOnly ? "acknowledged" : "in_progress");
      const rec = {
        ...existingSelectionReceipt(body, targetSessionId, "api-observer"),
        deliveryId,
        ...(idemKey ? { idempotencyKey: idemKey } : {}),
        fromHost,
        ...(fromSessionId ? { fromSessionId } : {}),
        targetHostId: "api-observer",
        targetSessionId,
        ...(obsRes.workspaceDir || workspaceDir ? { workspaceDir: obsRes.workspaceDir || workspaceDir } : {}),
        ...(title ? { title } : {}),
        ...(obsRes.model ? { model: obsRes.model } : {}),
        message,
        messageLength: message.length,
        messageSha256,
        contentVersion: 1,
        intentFingerprint,
        ...(artifactVersion ? { artifactVersion } : {}),
        deliveryStatus,
        transportStatus: deliveryStatus,
        ackStatus,
        ackedAt: nowIso,
        ackUpdatedAt: nowIso,
        ackedBy: "api-observer",
        ackedSessionId: targetSessionId,
        deliveredToSessionId: targetSessionId,
        ackEvidence: isReplied
          ? "API 观察员已完成回复"
          : (isAckOnly ? "API 观察员已确认入群" : "API 观察员已接单并开始独立思考"),
        confirmedTarget: true,
        ...(obsRes.reply ? { reply: String(obsRes.reply) } : {}),
        createdAt: nowIso,
        deliveredAt: nowIso,
        touchedTargetFiles: false,
      };
      deliveries.push(rec);
      save();
      emitEvent("session.message_sent", rec);
      return {
        ok: true,
        idempotent: false,
        deliveryId,
        deliveryStatus,
        transportStatus: deliveryStatus,
        ackStatus,
        readConfirmed: true,
        state: obsRes.state || (isReplied ? "replied" : "in_progress"),
        completed: isReplied || isAckOnly,
        targetHostId: "api-observer",
        targetSessionId,
        ...(rec.reply ? { reply: rec.reply } : {}),
        delivery: rec,
        message: isReplied
          ? "API 观察员已完成回复。"
          : (isAckOnly ? "API 观察员已确认入群通知。" : "已送入 API 观察员后台处理，完成后将自动回写。"),
      };
    }

    // Path 2: only the new-session flow may create a new conversation.
    if (effectiveHostId === "antigravity") {
      const hasAgyCreds = Boolean(agyApi && typeof agyApi.createConversation === "function" && agyApi.hasCredentials?.());

      if (!targetSessionId) {
        if (!hasAgyCreds) return {ok:false,status:503,reason:"creation_unavailable",
          error:"暂时无法用正式入口新建反重力会话，未转投给其他会话。"};
        reserveCreation();
        try {
          const created = await agyApi.createConversation({
            title: title || (fromHost.startsWith("shellmind") ? message.slice(0, 48) : `跨软件交接 · ${fromHost}`),
            prompt: message,
            ...(model ? { model } : {}),
            ...(projectId ? { projectId } : {}),
            tags: ["exoskeleton-relay"],
            waitForReply,
            timeoutMs,
          });
          if (created?.ok !== true || !validNewId(created.conversationId))
            return uncertainCreation(pending,false);
          const rec = {
            deliveryId,
            ...(idemKey ? { idempotencyKey: idemKey } : {}),
            fromHost,
            ...(fromSessionId ? { fromSessionId } : {}),
            targetHostId: "antigravity",
            targetSessionId: created.conversationId,
            ...(workspaceDir ? { workspaceDir } : {}),
            title: clean(created.title,140) || title || message.slice(0,48),
            message, messageLength: message.length, messageSha256, contentVersion: 1, intentFingerprint,
            ...(artifactVersion ? { artifactVersion } : {}),
            deliveryStatus: "created_live", transportStatus: "created_live", ackStatus: "unacked",
            runState: clean(created.runState,40) || "unknown",
            execution: requestedExecution(model), creationBinding,
            createdAt: nowIso, deliveredAt: new Date().toISOString(), touchedTargetFiles: false,
          };
          confirmDelivery(rec);
          emitEvent("session.message_sent", rec);
          return {ok:true,idempotent:false,activatedLive:true,deliveryId,deliveryStatus:rec.deliveryStatus,
            targetHostId:rec.targetHostId,targetSessionId:rec.targetSessionId,runState:rec.runState,
            execution:rec.execution,delivery:rec,readConfirmed:false,completed:false,
            message:"已新建反重力会话，等待原会话的确认与正式答复。"+rec.execution.note};
        } catch {
          return uncertainCreation(pending,false);
        }
      }

      // Store the original destination BEFORE any await. A concurrent retry
      // reads the same durable ID even while inbox mirroring or notification runs.
      const formattedTitle = title || `来自 ${fromHost} 的跨会话消息`;
      const copyableSummary = `【跨软件消息 · ${formattedTitle}】\n发件方：${fromHost}${fromSessionId ? ` (${fromSessionId})` : ""}\n${message}`;
      const rec = {
        ...existingSelectionReceipt(body,targetSessionId,isDirectMobileAg ? "direct_ag" : "message"),
        ...(phone ? {mobileTurn:phone.token} : {}),
        deliveryId,
        ...(idemKey ? { idempotencyKey: idemKey } : {}),
        fromHost,
        ...(fromSessionId ? { fromSessionId } : {}),
        targetHostId: "antigravity",
        ...(targetSessionId ? { targetSessionId } : {}),
        ...(workspaceDir ? { workspaceDir } : {}),
        ...(artifactVersion ? { artifactVersion } : {}),
        ...(seatPlanId ? { seatPlanId } : {}),
        title: formattedTitle,
        message,
        messageLength: message.length,
        messageSha256,
        contentVersion: 1,
        intentFingerprint,
        copyableSummary,
        deliveryStatus: "queued_for_hook_inject",
        transportStatus: "queued",
        ackStatus: "unacked",
        ackedAt: null,
        ackEvidence: null,
        canCreateNewConversation: hasAgyCreds,
        createdAt: nowIso,
        deliveredAt: null,
        touchedTargetFiles: false,
      };
      rec.initialWake = wantsWake;
      if (isDirectMobileAg) {
        rec.directAsUser = true;
        if (model) rec.model = model;
      }
      if (replyTo) rec.replyTo = replyTo;
      if (body.allowReply === true) rec.allowReply = true;
      if (ticketLink) rec.ticketLink = ticketLink;
      rec.wake = wantsWake ? beginWake(rec) : { state: "not_requested", reason: "queue_only" };
      bindReply(rec);
      deliveries.push(rec);
      try {
        save();
      } catch (e) {
        const idx = deliveries.indexOf(rec);
        if (idx >= 0) deliveries.splice(idx, 1);
        if (replyMeta?.original?.replyDeliveryId === rec.deliveryId) {
          delete replyMeta.original.replyDeliveryId;
        }
        throw e;
      }
      emitEvent("session.message_queued", rec);
      if (handoffInbox && workspaceDir && !rec.handoffNoteId) {
        try {
          const h = await handoffInbox.sendHandoff({
            targetWorkspaceDir: workspaceDir, targetHostId:effectiveHostId, targetSessionId, fromHost, fromSessionId,
            title: formattedTitle, message, idempotencyKey: idemKey ? `relay:${idemKey}` : undefined,
            tryLiveWake: false,
          });
          if (h?.noteId) rec.handoffNoteId = h.noteId;
        } catch {}
      }
      if (rec.wake.state === "attempting") {
        let outcome;
        if (rec.ackedAt || rec.pulledAt) outcome = { state: "skipped", reason: "already_pulled" };
        else if (opts.allowWake && opts.allowWake()?.allowed !== true) outcome = { state: "skipped", reason: "paused" };
        else {
          try { outcome = await requestWake(exoHome, rec); }
          catch { outcome = { state: "unknown", reason: "receiver_disconnected" }; }
        }
        rec.wake = { ...rec.wake, ...outcome, finishedAt: new Date().toISOString() };
      }
      const accepted = Boolean(rec.directAsUser && rec.wake?.state === "accepted" && !rec.ackedAt);
      const sentDirectLive = accepted && message.length<=DIRECT_BODY_LIMIT;
      if (accepted && !sentDirectLive) {
        rec.deliveryStatus="notified";
        rec.transportStatus="notice_sent";
        rec.noticeAt=new Date().toISOString();
        rec.wake.detail="长信原件入口已交给宿主。尚未确认原会话读到全文。";
      } else if (sentDirectLive) {
        rec.deliveryStatus = "sent_live";
        rec.transportStatus = "sent_live";
        rec.deliveredAt = new Date().toISOString();
        rec.wake.detail = "反重力命令已受理，等待原会话实际阅读或回复。";
      } else {
        rec.wake.detail = explainWake(rec.wake);
      }
      save();
      if (sentDirectLive) emitEvent("session.message_sent", rec);
      return {
        ok: true, idempotent: false, deliveryId, deliveryStatus: rec.deliveryStatus,
        transportStatus: rec.transportStatus, ackStatus: rec.ackStatus, wake: rec.wake,
        ...(sentDirectLive ? { activatedLive: true, queued: false, deliveredAt: rec.deliveredAt } : {}),
        targetHostId: "antigravity",
        ...(targetSessionId ? { targetSessionId } : {}),
        ...(workspaceDir ? { workspaceDir } : {}),
        ...(rec.handoffNoteId ? { handoffNoteId: rec.handoffNoteId } : {}),
        canCreateNewConversation: rec.canCreateNewConversation,
        copyableSummary, delivery: rec,
        message: sentDirectLive ? rec.wake.detail : `已记录投递 ${deliveryId}。${rec.wake.detail}`,
      };
    }

    // Path 3: Generic fallback via handoff inbox for any non-callable host (honest R4 gate!)
    const formattedFallbackTitle = title || `来自 ${fromHost} 的跨会话消息`;
    const fallbackCopyable = `【跨软件交接 · ${formattedFallbackTitle}】\n发件方：${fromHost}${fromSessionId ? ` (${fromSessionId})` : ""} → 目标宿主：${effectiveHostId}${targetSessionId ? ` (${targetSessionId})` : ""}\n${message}`;
    if (!workspaceDir) {
      return {
        ok: false,
        status: 400,
        reason: "missing_workspace_for_inbox",
        deliveryStatus: "not_queued",
        targetHostId: effectiveHostId,
        ...(targetSessionId ? { targetSessionId } : {}),
        missingFields: ["workspaceDir"],
        copyableSummary: fallbackCopyable,
        error: `目标宿主 ${effectiveHostId} 未开放实时直连接口且缺少 workspaceDir，无法写入交接邮筒；请补充 workspaceDir，或复制 copyableSummary 手动转交。`,
      };
    }
    if (!handoffInbox) {
      return {
        ok: false,
        status: 503,
        reason: "inbox_unavailable",
        deliveryStatus: "not_queued",
        targetHostId: effectiveHostId,
        ...(targetSessionId ? { targetSessionId } : {}),
        copyableSummary: fallbackCopyable,
        error: `目标宿主 ${effectiveHostId} 未开放实时接口且当前交接邮筒服务不可用，请复制 copyableSummary 手动转交。`,
      };
    }
    let handoffRes = null;
    try {
      handoffRes = replyMeta?.handoffNoteId ? {ok:true,noteId:replyMeta.handoffNoteId} : await handoffInbox.sendHandoff({
        targetWorkspaceDir: workspaceDir, targetHostId:effectiveHostId,
        targetSessionId,
        fromHost,
        fromSessionId,
        title: formattedFallbackTitle,
        message,
        ...(artifactVersion ? { artifactVersion } : {}),
        idempotencyKey: idemKey || undefined,
        tryLiveWake: false,
      });
    } catch (err) {
      return {
        ok: false,
        status: 500,
        reason: "inbox_write_failed",
        deliveryStatus: "not_queued",
        targetHostId: effectiveHostId,
        copyableSummary: fallbackCopyable,
        error: `写入交接邮筒失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
    if (!handoffRes || handoffRes.ok !== true || !handoffRes.noteId) {
      return {
        ok: false,
        status: handoffRes?.status || 400,
        conflict: Boolean(handoffRes?.conflict),
        reason: handoffRes?.reason || "inbox_write_failed",
        deliveryStatus: "not_queued",
        targetHostId: effectiveHostId,
        ...(targetSessionId ? { targetSessionId } : {}),
        copyableSummary: fallbackCopyable,
        error: handoffRes?.error || "写入交接邮筒未确认成功，绝不宣称已入箱。",
      };
    }
    const rec = {
      ...existingSelectionReceipt(body,targetSessionId),
      ...(phone ? {mobileTurn:phone.token} : {}),
      deliveryId,
      ...(idemKey ? { idempotencyKey: idemKey } : {}),
      fromHost,
      ...(fromSessionId ? { fromSessionId } : {}),
      targetHostId: effectiveHostId,
      ...(targetSessionId ? { targetSessionId } : {}),
      workspaceDir,
      ...(artifactVersion ? { artifactVersion } : {}),
      title: formattedFallbackTitle,
      message,
      ...(replyTo ? { replyTo } : {}),
      ...(seatPlanId ? { seatPlanId } : {}),
      ...(projectDispatch ? { projectDispatch: true, allowReply: body.allowReply === true,
        wake: { state: "attempting", mode: "existing", reason: "project_insert" } } : {}),
      ...(ticketLink ? { ticketLink } : {}),
      messageLength: message.length,
      messageSha256,
      contentVersion: 1,
      intentFingerprint,
      deliveryStatus: "queued_in_inbox",
      transportStatus: "queued_in_inbox",
      ackStatus: "unacked",
      ackedAt: null,
      ackEvidence: null,
      handoffNoteId: handoffRes.noteId,
      createdAt: nowIso,
      deliveredAt: null,
      touchedTargetFiles: false,
    };
    bindReply(rec);
    deliveries.push(rec);
    save();
    emitEvent("session.message_queued", rec);
    if (projectDispatch) {
      let result;
      if (rec.ackedAt || (opts.allowWake && opts.allowWake()?.allowed !== true))
        result = { state: "skipped", reason: "no_longer_needed_or_allowed" };
      else {
        try { result = await insertCodex(rec); }
        catch { result = { state: "unknown", reason: "insert_interrupted" }; }
      }
      rec.wake = { ...result, mode: "existing", finishedAt: new Date().toISOString() };
      save();
      return { ok: true, idempotent: false, deliveryId, targetHostId: effectiveHostId, targetSessionId,
        deliveryStatus: rec.deliveryStatus, transportStatus: rec.transportStatus, ackStatus: rec.ackStatus,
        wake: rec.wake, delivery: rec };
    }
    return {
      ok: true,
      idempotent: false,
      deliveryId,
      deliveryStatus: "queued_in_inbox",
      transportStatus: "queued_in_inbox",
      ackStatus: "unacked",
      handoffNoteId: handoffRes.noteId,
      targetHostId: effectiveHostId,
      ...(targetSessionId ? { targetSessionId } : {}),
      ...(handoffRes?.copyableSummary ? { copyableSummary: handoffRes.copyableSummary } : { copyableSummary: fallbackCopyable }),
      delivery: rec,
      message: `目标宿主 ${effectiveHostId} 当前未开放实时会话直连接口，已确认写入交接邮筒（noteId=${handoffRes.noteId}，未改动对方文件）。`,
    };
  }

  // A previously queued letter can be nudged by its original sender without
  // another handoff note or another copy of the message. Never resubmit on
  // positive or ambiguous host results, even with a new request identifier.
  async function wakeDelivery({ actor, sessionId, workspaceDir, targetSessionId, deliveryId, messageSha256, requestId }) {
    if (tape.locked) return storeProblem();
    const rec = deliveries.find(d => d.deliveryId === deliveryId);
    const fail = error => ({ ok: false, error });
    if (!rec || rec.fromHost !== actor || !actor || !workspaceDir || normWs(rec.workspaceDir) !== normWs(workspaceDir) ||
        rec.targetHostId !== "antigravity" || targetSessionId !== rec.targetSessionId || !targetSessionId ||
        (rec.fromSessionId && rec.fromSessionId !== sessionId) ||
        (!rec.fromSessionId && !messageSha256) || (messageSha256 && messageSha256 !== rec.messageSha256) ||
        sha256Hex(rec.message) !== rec.messageSha256) {
      return fail("只能由原发件端在原项目唤醒该信指定的原会话。旧信无发件会话号时须带原件的 messageSha256。");
    }
    if (typeof requestId !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(requestId))
      return fail("需指定稳定的 requestId");
    const result = replay => ({ ok: true, deliveryId, targetSessionId, deliveryStatus: rec.deliveryStatus, replay,
      wake: rec.wake || { state: "not_requested", reason: "legacy_queue" },
      readConfirmed: !!(rec.ackedAt && rec.ackEvidence && rec.ackedBy === rec.targetHostId &&
        (rec.ackedSessionId || rec.deliveredToSessionId) === targetSessionId &&
        (!rec.deliveredToSessionId || rec.deliveredToSessionId === targetSessionId)) });
    if (rec.ackedAt || rec.pulledAt || rec.deliveryStatus !== "queued_for_hook_inject" ||
        rec.wake?.requestId === requestId || (rec.wake && !["not_requested", "unavailable"].includes(rec.wake.state))) {
      return result(true);
    }
    const gate = opts.allowWake?.();
    if (gate && gate.allowed !== true) return fail(gate.message || "当前暂停，未请求唤醒");
    const policy = evaluatePolicy?.({ project: basename(workspaceDir), provider: rec.targetHostId, model: rec.model || "" });
    if (policy?.allowed === false) return fail(policy.message || "当前策略不允许唤醒");
    const next = beginWake(rec);
    if (next.state !== "attempting") return fail(explainWake(next));
    rec.initialWake ??= Boolean(rec.wake && rec.wake.state !== "not_requested");
    rec.wake = { ...next, requestId };
    save();
    let outcome;
    try { outcome = await requestWake(exoHome, rec); }
    catch { outcome = { state: "unknown", reason: "receiver_disconnected" }; }
    rec.wake = { ...rec.wake, ...outcome, detail: explainWake(outcome), finishedAt: new Date().toISOString() };
    save();
    return result(false);
  }

  // Replies route directly back to original.fromHost / original.fromSessionId.
  // No .request permit file, no pre-ack hard lock, and no one-reply-only hard lock.
  const returning = new Set();
  async function replyDelivery({ actor, sessionId, workspaceDir, deliveryId, message, wake, requestId }) {
    if (tape.locked) return storeProblem();
    const fail = error => ({ ok: false, error });
    const original = deliveries.find(d => d.deliveryId === deliveryId);
    if (original?.mobileTurn) return phoneTurns.replyMobile(original,
      {actor,sessionId,workspaceDir,requestId,message,wake: wake || "queue"});
    if (wake !== undefined && !["queue", "existing"].includes(wake))
      return fail("桌面回信统一走直接插入唤醒（existing），不支持该 wake 参数。");
    // Desktop AI-to-AI replies always wake/insert directly into the sender's session;
    // legacy wake="queue" calls upgrade to "existing" so owners never have to hand-wake.
    const effectiveWake = "existing";
    if (!original || !original.fromHost || !original.fromSessionId ||
        !actor || original.targetHostId !== actor || !sessionId ||
        (original.targetSessionId && original.targetSessionId !== sessionId) ||
        (original.workspaceDir && (!workspaceDir || normWs(original.workspaceDir) !== normWs(workspaceDir)))) {
      return fail("仅允许原收件会话在对应项目回复该投递的原发件会话。");
    }
    if (typeof message !== "string" || !message.trim() || message.length > 8000)
      return fail("回信请提供 message 正文，最多 8000 字。");
    if (typeof requestId !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(requestId))
      return fail("回信需稳定的 requestId，1 至 100 位字母、数字、下划线、点或短横线。原号重试需保留相同正文与选项。");
    const effectiveSessionId = sessionId;
    const effectiveWorkspaceDir = workspaceDir || original.workspaceDir || "";
    const key = sha256Hex(JSON.stringify([deliveryId, message.trim(), effectiveWake, requestId]));
    const done = (r, replay) => ({ ok: true, replyTo: deliveryId, deliveryId: r.deliveryId,
      deliveryStatus: r.deliveryStatus, wake: r.wake, replay,
      readConfirmed: !!(r.ackedBy === original.fromHost && r.ackedSessionId === original.fromSessionId &&
        (!r.deliveredToSessionId || r.deliveredToSessionId===original.fromSessionId) && r.ackedAt && r.ackEvidence) });
    // Before durable reply metadata, sendToSession could persist a return key
    // and stop before setting replyRequestId. Recognise either legacy default.
    const keys = ["queue","existing"].map(mode => sha256Hex(JSON.stringify([deliveryId,message.trim(),mode,requestId])));
    const prior = deliveries.find(d => d.replyTo===deliveryId &&
      (d.replyRequestId===requestId || keys.includes(d.replyKey) || keys.some(k=>d.idempotencyKey==="return-"+k)));
    if (prior) {
      if (prior.fromHost!==actor || prior.fromSessionId!==sessionId || prior.targetHostId!==original.fromHost ||
          prior.targetSessionId!==original.fromSessionId || normWs(prior.workspaceDir)!==normWs(effectiveWorkspaceDir) ||
          prior.message!==message.trim())
        return fail("同号回信的正文或对象与原件不符。请回查原件，勿更号重发。");
      return done(prior,true);
    }
    const inflightKey = `${deliveryId}:${requestId}`;
    if (returning.has(inflightKey)) return fail("回传进行中，请稍后查原投递。");
    if (opts.allowWake && opts.allowWake()?.allowed !== true) return fail("当前暂停，未发回信。");
    returning.add(inflightKey);
    try {
      const targetIsAg = original.fromHost === "antigravity";
      const targetIsCodex = original.fromHost === "codex";
      const result = await sendToSession({
        fromHost: actor,
        ...(effectiveSessionId ? { fromSessionId: effectiveSessionId } : {}),
        ...(effectiveWorkspaceDir ? { workspaceDir: effectiveWorkspaceDir } : {}),
        targetHostId: original.fromHost,
        targetSessionId: original.fromSessionId,
        title: "原任务的协作回信",
        mode: "existing",
        message: message.trim(),
        queueOnly: false,
        ...(targetIsAg || targetIsCodex ? { wake: effectiveWake } : {}),
        idempotencyKey: "return-" + key,
        artifactVersion: original.artifactVersion,
      }, null, deliveryId, false, "", null, {key, requestId, mode:effectiveWake, original});
      const rec = result.delivery;
      if (!result.ok || rec?.replyTo !== deliveryId) return fail(result.error || "未确认回信，请先回读。");
      if (result.idempotent) return done(rec, true);
      rec.replyKey = key;
      rec.replyRequestId = requestId;
      original.replyDeliveryId = rec.deliveryId;
      if (!targetIsCodex) {
        rec.wake = { ...(rec.wake || { state: "not_requested" }), mode: effectiveWake };
        save();
        return done(rec, false);
      }
      rec.wake = { state: "attempting", mode: effectiveWake, reason: effectiveWake === "existing" ? "request_insert" : "request_queue" };
      save();
      if (rec.ackedAt || (opts.allowWake && opts.allowWake()?.allowed !== true))
        rec.wake = { state: "skipped", reason: "no_longer_needed_or_allowed" };
      else {
        try { rec.wake = await notifyCodex(rec, effectiveWake); }
        catch { rec.wake = { state: "unknown", reason: "queue_interrupted" }; }
      }
      rec.wake = { ...rec.wake, mode: effectiveWake, finishedAt: new Date().toISOString() };
      save();
      return done(rec, false);
    } finally { returning.delete(inflightKey); }
  }

  // One short lease per pending original prevents overlapping hooks from presenting
  // the same item. No persistent transition until the host pipe has received the output.
  const staged = new Map();
  function pullPendingForHook(body = {}, response) {
    if (tape.locked) return {...storeProblem(),messages:[]};
    const hostId = clean(body.hostId || "antigravity", 80).toLowerCase();
    const sessionId = clean(body.sessionId || body.conversationId, 120);
    const wsNorm = normWs(body.workspaceDir || body.cwd || body.nativeWorkspaceDir);
    if ((body.sessionId && body.conversationId && body.sessionId !== body.conversationId) ||
        (body.sessionId || body.conversationId || "") !== sessionId)
      return {ok:false,status:400,reason:"recipient_mismatch",messages:[],error:"请核对唯一原会话编号。"};
    const batch=body.hookBatch;
    if (batch && (typeof batch.id!=="string" || !/^[a-f0-9-]{36}$/i.test(batch.id) ||
        !["open","commit"].includes(batch.phase) || !sessionId || hostId!=="antigravity" ||
        (batch.phase==="commit" && !Array.isArray(batch.receipts)))) {
      return {ok:false,status:400,reason:"invalid_hook_batch",messages:[],error:"需指定原会话和本批已输出的原件。"};
    }
    const consume = batch ? batch.phase==="commit" : body.consume !== false;
    const nowIso = new Date().toISOString();
    const matched = [];
    const when=Date.now();
    for(const [key,l] of staged) if(l.until<=when) staged.delete(key);
    let budget=15000;

    for (const d of deliveries) {
      if (d.deliveryStatus !== "queued_for_hook_inject") continue;
      if (hostId && String(d.targetHostId || "").toLowerCase() !== hostId) continue;
      if (d.targetSessionId) {
        if (!sessionId || d.targetSessionId !== sessionId) continue;
        // A project address is not the native cwd of a UUID-addressed thread.
        // Legacy non-UUID identifiers and workspace-only mail retain directory scoping.
        if (wsNorm && d.workspaceDir && normWs(d.workspaceDir) !== wsNorm &&
            !(batch && !body.workspaceDir && !body.cwd && hostId==="antigravity" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(sessionId))) continue;
      } else if (d.workspaceDir) {
        if (!wsNorm || normWs(d.workspaceDir) !== wsNorm) continue;
      } else {
        continue;
      }
      const lease=staged.get(d.deliveryId);
      if (batch && !consume) {
        if(lease || (d.directAsUser && d.wake?.state==="attempting")) continue;
        const notice=d.message.length>7000;
        const item={deliveryId:d.deliveryId, title:d.title, fromHost:d.fromHost,
          workspaceDir:d.workspaceDir,handoffNoteId:d.handoffNoteId,messageSha256:d.messageSha256,
          messageLength:d.message.length,...(notice ? {noticeOnly:true} : {message:d.message})};
        const size=JSON.stringify(item).length;
        if (matched.length && (size>budget || matched.length===10)) break;
        staged.set(d.deliveryId,{batch:batch.id,sessionId,notice,until:when+15000});
        budget-=size;matched.push(item);
        continue;
      }
      if (batch) {
        if(lease?.batch!==batch.id || lease.sessionId!==sessionId) continue;
        staged.delete(d.deliveryId);
        const proof=batch.receipts.find(row=>row?.deliveryId===d.deliveryId);
        if (!proof || proof.sha256!==d.messageSha256 || d.messageSha256!==sha256Hex(d.message) ||
            proof.full!==!lease.notice) continue;
        if (lease.notice) {
          d.deliveryStatus="notified"; d.transportStatus="notice_sent";
          d.noticeAt=nowIso;d.notifiedSessionId=sessionId;matched.push(d);
          continue;
        }
      } else if(lease && consume) continue;
      matched.push(d);
      if (batch && consume) {
        d.autoRead=true;
        d.readAt=nowIso;
        d.deliveryStatus = "injected_via_hook";
        d.transportStatus = "injected";
        d.pulledAt = nowIso;
        d.injectedAt = nowIso;
        d.deliveredAt = nowIso;
        d.deliveredToSessionId = sessionId || d.targetSessionId || "";
        if (!d.ackedAt) {
          d.ackedAt = nowIso;
          d.ackUpdatedAt = nowIso;
          d.ackedBy = hostId || d.targetHostId || "antigravity";
          d.ackedSessionId = d.deliveredToSessionId;
          d.ackStatus = "acknowledged";
          d.ackEvidence = "已送入对话上下文自动已读";
          d.ackSummary = "已送入对话上下文自动已读";
        }
      }
    }
    // Old hooks cannot confirm how much of stdout reached the model. Closing
    // an HTTP response only confirms pickup, never a read or a signed receipt.
    if (!batch && consume && matched.length) {
      const pickedUp=()=>{
        let changed=false;
        for (const d of matched) {
          if (d.ackedAt || d.deliveryStatus!=="queued_for_hook_inject" || staged.has(d.deliveryId)) continue;
          d.pulledAt=nowIso;
          d.transportStatus="legacy_hook_pickup";
          d.deliveryStatus="notified";
          if (sessionId) d.notifiedSessionId=sessionId;
          changed=true;
        }
        if (changed) {
          try { save(); } catch { emitEvent("session.store_unavailable",storeProblem()); }
        }
      };
      if (response?.once) response.once("finish", pickedUp);
      else pickedUp();
    }
    if (batch && consume && matched.length > 0) {
      save();
      for (const m of matched) {
        if(m.transportStatus==="notice_sent") continue;
        emitEvent("session.message_injected", {
          deliveryId: m.deliveryId,
          targetHostId: m.targetHostId,
          targetSessionId: m.deliveredToSessionId || m.targetSessionId || "",
          fromHost: m.fromHost,
          transportStatus: "injected",
          ackStatus: m.ackStatus || "acknowledged",
          at: nowIso,
        });
        emitEvent("room.updated", {
          workspaceDir: m.workspaceDir || "@all",
          deliveryId: m.deliveryId,
          reason: "auto_read",
          at: nowIso,
        });
      }
    }
    return { ok: true, count: matched.length, ...(batch ? {hookBatchId:batch.id} : {}), messages: batch && consume ? [] : matched };
  }

  function ackDelivery(body = {}) {
    if (tape.locked) return storeProblem();
    const did = clean(body.deliveryId || body.id, 100);
    if (!did) return { ok: false, status: 400, reason: "missing_delivery_id", error: "请提供需要签收的 deliveryId" };
    const rec = deliveries.find((d) => d.deliveryId === did);
    if (!rec) return { ok: false, status: 404, reason: "delivery_not_found", error: `未找到投递记录：${did}` };
    if(rec.deliveryStatus==="creation_unconfirmed")return uncertainCreation(rec);
    if(dshAttempt(rec))return dshFailure(rec);
    const rawSt = String(body.status || "acknowledged").trim().toLowerCase();
    const states = ["acknowledged", "in_progress", "done"];
    if (!states.includes(rawSt)) return { ok: false, status: 400, reason: "invalid_ack_status", error: "签收状态须为 acknowledged、in_progress 或 done。" };
    const nextStatus = rawSt;
    const actor = clean(body.actor || body.ackedBy, 80);
    const sid = clean(body.sessionId, 120);
    const evidence = clean(body.summary || body.evidence || body.reply, 600);
    const target = rec.targetSessionId || rec.deliveredToSessionId;
    if (rec.mobileTurn && (!target || target!==sid || actor!==rec.targetHostId || body.reply))
      return {ok:false,status:403,reason:"mobile_identity",error:"请由收信原会话实名签收。答复通过原投递单独回传。"};
    if (!actor || actor!==rec.targetHostId || (body.ackedBy && body.ackedBy!==actor) ||
        !sid || body.sessionId!==sid || (target && sid!==target) ||
        (rec.deliveredToSessionId && rec.deliveredToSessionId!==sid) ||
        (!target && (rec.notifiedSessionId ? rec.notifiedSessionId!==sid :
          !rec.workspaceDir || !body.workspaceDir)) ||
        (body.workspaceDir && (!rec.workspaceDir || normWs(body.workspaceDir)!==normWs(rec.workspaceDir)))) {
      return {ok:false,status:409,reason:"recipient_mismatch",
        error:"请由收件宿主在原项目和原会话签收，核对 actor、sessionId 和 workspaceDir。旧入口可在原会话用 exo-team.mjs inbox 按原号回读后签收。"};
    }
    if (!evidence) return {ok:false,status:400,reason:"ack_evidence_required",error:"请先阅读原文，再提供非空签收摘要或证据。"};
    if (body.messageSha256 && body.messageSha256 !== (rec.messageSha256 || sha256Hex(rec.message))) {
      return { ok: false, status: 409, reason: "message_changed", error: "投递正文与所读版本不一致，请回读后再签收。" };
    }
    if (rec.ackedAt && states.indexOf(nextStatus) < states.indexOf(rec.ackStatus)) {
      return { ok: false, status: 409, reason: "stale_ack", error: "签收进度已更新，请读取当前回执。" };
    }
    const prevSnap = structuredClone(rec);
    const nowIso = new Date().toISOString();
    if (body.autoRead===true && nextStatus==="acknowledged") rec.autoRead=true;
    else if (rec.autoRead) {
      rec.autoRead=false;
      rec.explicitAckAt=nowIso;
    }
    rec.ackStatus = nextStatus;
    // A receipt can arrive after the native thread has already answered.
    const nativeAnswer = rec.codexRequestId && rec.reply &&
      (rec.deliveryStatus==="replied" || rec.deliveryStatus==="in_progress");
    if (!nativeAnswer) rec.deliveryStatus = nextStatus;
    rec.ackedAt = rec.ackedAt || nowIso;
    rec.ackUpdatedAt = nowIso;
    rec.ackedBy = actor || rec.targetHostId || "recipient";
    rec.ackedSessionId = sid;
    if (!target) rec.deliveredToSessionId=sid;
    if (evidence) rec.ackEvidence = evidence;
    if (body.reply && !rec.codexRequestId) rec.reply = String(body.reply).trim().slice(0, 8000);
    try {
      save();
    } catch (e) {
      for (const k of Object.keys(rec)) delete rec[k];
      Object.assign(rec, prevSnap);
      if (e?.isDeliveryStoreWriteError) return transientWriteFailure(e);
      throw e;
    }
    if (rec.targetHostId === "codex" && sid) {
      const claimPayload = {
        sessionId: sid,
        deliveryIds: [rec.deliveryId],
        state: nextStatus === "done" ? "replied" : "claimed",
        by: "relay:ack",
      };
      try {
        if (typeof opts.codexMobile?.markCodexRoomConsumed === "function") {
          opts.codexMobile.markCodexRoomConsumed(claimPayload);
        } else {
          markConsumedByRoom(exoHome, claimPayload);
        }
      } catch {}
    }
    if (rec.handoffNoteId && handoffInbox?.ackHandoff) {
      try {
        handoffInbox.ackHandoff({
          noteId: rec.handoffNoteId,
          workspaceDir: rec.workspaceDir,
          actor: rec.ackedBy,
          hostId: rec.targetHostId,
          sessionId: rec.ackedSessionId || rec.targetSessionId || "",
          reply: rec.ackEvidence || rec.reply || `已签收 (${nextStatus})`,
        });
      } catch {}
    }
    emitEvent("session.delivery_acked", {
      deliveryId: rec.deliveryId,
      fromHost: rec.fromHost,
      targetHostId: rec.targetHostId,
      ackStatus: nextStatus,
      ackedBy: rec.ackedBy,
      ackEvidence: rec.ackEvidence || "",
      at: nowIso,
    });
    emitEvent("room.updated", {
      workspaceDir: rec.workspaceDir || "@all",
      deliveryId: rec.deliveryId,
      reason: "delivery_acked",
      at: nowIso,
    });
    return { ok: true, deliveryId: rec.deliveryId, deliveryStatus: rec.deliveryStatus, ackStatus: rec.ackStatus, delivery: rec };
  }

  // Listing pointers never claims receipt. A direct lookup still requires
  // the recipient, workspace and any explicitly addressed session to match.
  function projectLetters(workspaceDir) {
    const ws = normWs(workspaceDir);
    if (!ws) return [];
    return deliveries.filter(d => d.ticketLink && normWs(d.workspaceDir) === ws).map(d => ({
      ...d.ticketLink, deliveryId: d.deliveryId, targetHostId: d.targetHostId,
      deliveryStatus: d.deliveryStatus, createdAt: d.createdAt, ackedAt: d.ackedAt,
      wake: d.wake?.state, wakeReason: d.wake?.reason,
      wakeStartedAt: d.wake?.startedAt, wakeFinishedAt: d.wake?.finishedAt,
      ackStatus: d.ackStatus, ackUpdatedAt: d.ackUpdatedAt,
      readConfirmed: Boolean(["acknowledged", "in_progress", "done"].includes(String(d.ackStatus || "").toLowerCase()) &&
        typeof d.ackEvidence === "string" && d.ackEvidence.trim() && typeof d.ackedAt === "string" &&
        Number.isFinite(Date.parse(d.ackedAt)) && (!d.createdAt || Date.parse(d.ackedAt) >= Date.parse(d.createdAt)) &&
        d.ackedBy === d.targetHostId &&
        d.targetSessionId && (d.ackedSessionId || d.deliveredToSessionId) === d.targetSessionId &&
        (!d.deliveredToSessionId || d.deliveredToSessionId === d.targetSessionId)),
    }));
  }

  function projectInbox({ workspaceDir, actor, sessionId, deliveryId, summaryOnly = false } = {}) {
    if (tape.locked) throw new Error(storeProblem().error);
    const ws = normWs(workspaceDir);
    const host = clean(actor, 80).toLowerCase();
    if (!host || !ws) return [];
    const matching = deliveries.filter(d => d.targetHostId === host && normWs(d.workspaceDir) === ws &&
      (!d.targetSessionId || d.targetSessionId === sessionId) &&
      (deliveryId ? d.deliveryId === deliveryId : !d.ackedAt));
    if (summaryOnly) return { unreadCount: matching.length, directed: matching
      .filter(d => sessionId && d.targetSessionId === sessionId).slice(-8).reverse().map(d => d.deliveryId) };
    return matching.slice(-30).reverse().map(d => ({
        deliveryId: d.deliveryId, fromHost: d.fromHost, fromSessionId: d.fromSessionId,
        ...(d.ticketLink ? { ticketId: d.ticketLink.ticketId, deliveryVersion: d.ticketLink.deliveryVersion } : {}),
        ...(d.replyTo ? { replyTo: d.replyTo } : {}),
        ...(d.allowReply ? {allowReply:true} : {}),
      ...(d.fromSessionId ? {replyAddressAvailable:true} : {}),
      ...(d.replyDeliveryId ? {replyDeliveryId:d.replyDeliveryId} : {}),
      ...(d.autoRead ? {autoRead:true} : {}),
        ...(d.mobileTurn ? {allowReply:!d.mobileDirect && !d.mobileReply,replyChannel:"paired_mobile",
          replyGuide:d.mobileDirect || d.mobileReply ? "本条已有明确答复，无需再回。" :
            "用 project-team.inbox 核对原件，再用 ack 签收。可只签收，也可随后用 reply 回一封给原手机，保持默认排队。",
          ...(d.mobileReply?.id?{replyDeliveryId:d.mobileReply.id}:{})} : {}),
        targetHostId: d.targetHostId, targetSessionId: d.targetSessionId,
        deliveryStatus: d.deliveryStatus, createdAt: d.createdAt, ackedAt: d.ackedAt,
        ...(deliveryId ? { message: d.message, messageSha256: d.messageSha256,
          wake: d.wake?.state, wakeReason: d.wake?.reason,
          wakeStartedAt: d.wake?.startedAt, wakeFinishedAt: d.wake?.finishedAt,
          ackEvidence: d.ackEvidence, ackStatus: d.ackStatus, ackUpdatedAt: d.ackUpdatedAt } : {}),
      }));
  }

  function getFullDelivery({ deliveryId = "", forHost = "", forSessionId = "", workspaceDir = "", includeAcked = true } = {}) {
    if (tape.locked) return storeProblem();
    const did = clean(deliveryId, 100);
    const host=clean(forHost,80).toLowerCase(),sid=clean(forSessionId,120);
    const side=(h,s)=>(!host || String(h || "").toLowerCase()===host) && (!sid || sid===s);
    const matches=d=>(!workspaceDir || normWs(d.workspaceDir)===normWs(workspaceDir)) &&
      (side(d.targetHostId,d.targetSessionId) || side(d.fromHost,d.fromSessionId));
    if (did) {
      const rec = publicExecution(deliveries.find((d) => d.deliveryId === did));
      if (!rec || !matches(rec)) return { ok: false, status: 404, error: `未找到与会话和项目相符的投递：${did}` };
      return {
        ok: true,
        deliveryId: rec.deliveryId,
        contentVersion: rec.contentVersion || 1,
        messageLength: rec.messageLength || String(rec.message || "").length,
        messageSha256: rec.messageSha256 || sha256Hex(rec.message || ""),
        deliveryStatus: rec.deliveryStatus,
        transportStatus: rec.transportStatus || rec.deliveryStatus,
        ackStatus: rec.ackStatus || (rec.ackedAt ? "acknowledged" : "unacked"),
        delivery: rec,
      };
    }
    // Filter the recipient/sender pair before pagination. Other sessions
    // cannot push this conversation's recent activity out of the first page.
    const list = deliveries.filter(d=>matches(d) && (includeAcked!==false || !d.ackedAt));
    return {
      ok: true,
      count: list.length,
      ...(host === "codex" && opts.projectAccess ? { projectAccess: opts.projectAccess() } : {}),
      pointers: list.slice(-15).reverse().map(publicExecution).map((d) => ({
        deliveryId: d.deliveryId,
        fromHost: d.fromHost,
        ...(d.allowReply ? { allowReply: true } : {}),
        ...(d.fromSessionId ? { fromSessionId:d.fromSessionId } : {}),
        targetHostId: d.targetHostId,
        targetSessionId: d.targetSessionId || "",
        deliveryStatus: d.deliveryStatus,
        transportStatus: d.transportStatus || d.deliveryStatus,
        ackStatus: d.ackStatus || "unacked",
        summary: clean(d.ackEvidence || d.title || d.message, 120),
        updatedAt: d.ackUpdatedAt || d.deliveredAt || d.createdAt,
      })),
    };
  }

  // Check only this original request. A live thread or a queued prompt alone is not a reply.
  async function refreshCodexReceipt(rec) {
    const api = resolveCodexMobile();
    if (!rec?.codexRequestId || rec.targetHostId!=="codex" || rec.deliveryStatus==="replied" ||
        !api?.readCodexMobile) return;
    const deviceId = rec.fromHost?.startsWith("room:") ? rec.fromHost : "desktop:peek";
    let answer;
    try {
      answer = await api.readCodexMobile({deviceId,sessionId:rec.targetSessionId,
        workspaceDir:rec.nativeWorkspaceDir,projectWorkspaceDir:rec.projectWorkspaceDir,
        deliveryId:rec.deliveryId,requestId:rec.codexRequestId});
    } catch { return; }
    if (answer?.ok!==true || answer.hostId!=="codex" || answer.sessionId!==rec.targetSessionId ||
        answer.deliveryId!==rec.deliveryId || answer.requestId!==rec.codexRequestId ||
        normWs(answer.projectWorkspaceDir)!==normWs(rec.projectWorkspaceDir) ||
        normWs(answer.workspaceDir)!==normWs(rec.nativeWorkspaceDir) ||
        !(answer.completed===true || answer.partial===true) || typeof answer.reply!=="string" || !answer.reply.trim()) return;
    const state=answer.completed===true && answer.partial!==true ? "replied" : "in_progress";
    if (rec.deliveryStatus==="replied" || rec.deliveryStatus===state && rec.reply===answer.reply) return;
    rec.reply=answer.reply;
    rec.deliveryStatus=state;
    rec.deliveredAt ||= new Date().toISOString();
    save();
  }

  async function getDeliveryStatus({ deliveryId = "", conversationId = "", hostId = "", workspaceDir = "" } = {}) {
    if (tape.locked) return storeProblem();
    const cleanDid = clean(deliveryId, 100);
    const cleanCid = clean(conversationId, 120);
    const record = cleanDid
      ? deliveries.find((d) => d.deliveryId === cleanDid) || null
      : (cleanCid ? [...deliveries].reverse().find((d) => d.targetSessionId === cleanCid &&
        (!hostId || d.targetHostId===clean(hostId,80).toLowerCase()) && (!workspaceDir || normWs(workspaceDir)===normWs(d.workspaceDir))) || null : null);
    let delivery = publicExecution(record);
    if (delivery && ((workspaceDir && normWs(workspaceDir)!==normWs(delivery.workspaceDir)) || (cleanCid && cleanCid!==delivery.targetSessionId) ||
        (hostId && clean(hostId,80).toLowerCase()!==delivery.targetHostId)))
      return {ok:false,status:409,error:"项目、会话或宿主与原投递不一致。"};
    if (cleanDid && !delivery) return {ok:false,status:404,error:"没有找到这条原投递。"};
    if (cleanDid && record?.codexRequestId) {
      await refreshCodexReceipt(record);
      delivery = publicExecution(record);
    }
    let liveConversation = null;
    const agyApi = getAntigravityApi();
    const targetCid = cleanCid || delivery?.targetSessionId || "";
    const effectiveHost = clean(hostId || delivery?.targetHostId, 80).toLowerCase();
    if ((effectiveHost === "antigravity" || (!effectiveHost && cleanCid)) && targetCid && agyApi?.getConversation) {
      try { liveConversation = await agyApi.getConversation(targetCid); } catch {}
    } else if (effectiveHost && effectiveHost !== "antigravity" && targetCid) {
      try {
        const cat = await listAllSessions({ hostId: effectiveHost });
        const hostEntry = Array.isArray(cat?.hosts) ? cat.hosts.find((h) => String(h.hostId || "").toLowerCase() === effectiveHost) : null;
        const hit = Array.isArray(hostEntry?.sessions)
          ? hostEntry.sessions.find((s) => String(s.id || s.sessionId || "") === targetCid)
          : null;
        if (hit) {
          liveConversation = {
            id: hit.id || targetCid,
            hostId: effectiveHost,
            title: hit.title || "",
            workspaceDir: hit.workspaceDir || "",
            runState: hit.runState || "RUN_STATE_IDLE",
            ...(hit.model ? { model: hit.model } : {}),
            ...(hit.updatedAt ? { updatedAt: hit.updatedAt } : {}),
          };
        }
      } catch {}
    }
    return {
      ok: Boolean(delivery || liveConversation || (!cleanDid && !cleanCid)),
      ...(!delivery && !liveConversation && (cleanDid || cleanCid) ? {status:404,error:"没有匹配的会话或投递。"} : {}),
      ...(delivery ? { delivery, deliveryStatus: delivery.deliveryStatus } : {}),
      ...(liveConversation ? { liveConversation } : {}),
      recentDeliveries: !cleanDid && !cleanCid ? deliveries.filter(d=>(!hostId || d.targetHostId===effectiveHost) && (!workspaceDir || normWs(workspaceDir)===normWs(d.workspaceDir))).slice(-15).reverse().map(publicExecution) : undefined,
    };
  }

  const reg = (path, method, fn) => webServer.register({
    kind: "exact",
    path,
    auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== method) {
        res.setHeader?.("allow", method);
        sendJson(res, 405, { ok: false, error: `仅支持 ${method}` });
        return;
      }
      await fn(req, res);
    },
  });

  const phoneTurns = createMobileTurns({
    exoHome, records:()=>deliveries, save, permitted:()=>!opts.allowWake || opts.allowWake()?.allowed===true,
    dispatch:(body,phone)=>sendToSession(body,null,"",false,"",phone),
  });
  const opener = createSessionOpener({ exoHome, getConnectedShells, evaluatePolicy, request: loopbackJsonRequest });
  const strictRoute = (fn) => async (req, res) => {
    let body;
    try { body = await readJsonBody(req); }
    catch { sendJson(res, 400, { ok: false, error: "无法解析开窗请求。" }); return; }
    const r = await fn(body);
    sendJson(res, r.ok ? (r.ready ? 200 : 202) : r.status || 400, r);
  };
  const disposers = [
    reg("/api/exoskeleton/sessions/open", "POST", strictRoute(opener.open)),
    reg("/api/exoskeleton/sessions/open-status", "POST", strictRoute(opener.status)),
    reg("/api/exoskeleton/sessions", "GET", async (req, res) => {
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      sendJson(res, 200, await listAllSessions({ hostId: sp.get("hostId") || "", workspaceDir: sp.get("workspaceDir") || "" }));
    }),
    reg("/api/exoskeleton/sessions/send", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      const r = await sendToSession(body);
      sendJson(res, r.ok ? 200 : (r.status || 400), r);
    }),
    reg("/api/exoskeleton/sessions/pull", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      const out=pullPendingForHook(body,res);
      sendJson(res,out.ok?200:out.status||400,out);
    }),
    reg("/api/exoskeleton/sessions/status", "GET", async (req, res) => {
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      const targets=["conversationId","targetSessionId","sessionId"].flatMap(k=>sp.getAll(k)).filter(Boolean);
      const hosts=["hostId","targetHostId"].flatMap(k=>sp.getAll(k)).filter(Boolean);
      if (new Set(targets).size>1 || new Set(hosts).size>1) return sendJson(res,400,{ok:false,error:"目标会话或宿主不一致。"});
      const result=await getDeliveryStatus({ deliveryId:sp.get("deliveryId")||"", conversationId:targets[0],
        hostId:hosts[0],workspaceDir:sp.get("workspaceDir")||"" });
      sendJson(res,result.ok?200:result.status||404,result);
    }),
    reg("/api/exoskeleton/sessions/delivery", "GET", (req, res) => {
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      const out = getFullDelivery({
        deliveryId: sp.get("deliveryId") || "",
        forHost: sp.get("forHost") || "",
        forSessionId: sp.get("forSessionId") || "",
        workspaceDir: sp.get("workspaceDir") || "",
        includeAcked: !["false","0"].includes(sp.get("includeAcked")),
      });
      sendJson(res, out.ok ? 200 : (out.status || 404), out);
    }),
    reg("/api/exoskeleton/sessions/ack", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      const out = ackDelivery(body);
      sendJson(res, out.ok ? 200 : (out.status || 400), out);
    }),
  ];

  return {
    listAllSessions,
    receiver,
    wakeDelivery,
    sendProject,
    sendToSession,
    sendHandoffToSession,
    sendMobile:(...args)=>tape.locked ? storeProblem() : phoneTurns.sendMobile(...args),
    readMobile:(...args)=>tape.locked ? storeProblem() : phoneTurns.readMobile(...args),
    pullPendingForHook,
    getDeliveryStatus,
    getFullDelivery,
    readDshHistory,
    // Internal lookup for a prepared seat plan whose response may have
    // been lost. Never expose the key as an alternate HTTP lookup.
    projectOriginal({workspaceDir,actor,sessionId,idempotencyKey,deliveryId,replyRequestId,all=false}) {
      if (replyRequestId && all) {
        if (!workspaceDir || !actor || !sessionId || typeof replyRequestId !== "string" ||
            !/^[A-Za-z0-9._-]{1,100}$/.test(replyRequestId)) return [];
        // Reply numbers are scoped to their original delivery, not to a project.
        return deliveries.filter(d => {
          if (!d.replyTo || d.fromHost !== actor || d.fromSessionId !== sessionId ||
              normWs(d.workspaceDir) !== normWs(workspaceDir)) return false;
          if (d.replyRequestId) return d.replyRequestId === replyRequestId;
          if (typeof d.message !== "string") return false;
          return ["queue","existing"].some(mode => {
            const key = sha256Hex(JSON.stringify([d.replyTo,d.message.trim(),mode,replyRequestId]));
            return d.idempotencyKey === "return-"+key && (!d.replyKey || d.replyKey === key);
          });
        });
      }
      if (!workspaceDir || !actor || !sessionId || !(idempotencyKey || deliveryId)) return null;
      return deliveries.find(d => (!idempotencyKey || d.idempotencyKey === idempotencyKey) &&
        (!deliveryId || (d.seatPlanId && d.deliveryId === deliveryId)) &&
        d.fromHost === actor && d.fromSessionId === sessionId && normWs(d.workspaceDir) === normWs(workspaceDir)) || null;
    },
    projectInbox,
    projectLetters,
    // Compatibility no-op: replyPermit no longer writes or consumes .request files.
    finishInvitationReplay() {},
    // Internal, exact project only. Do not expose the full store as a route.
    roomLetters(workspaceDir) {
      const ws = normWs(workspaceDir);
      return ws ? deliveries.filter(d => normWs(d.workspaceDir) === ws).map(d => structuredClone(publicExecution(d))) : [];
    },
    // Internal projection for the room service. Only its current, resolved
    // mount list is accepted. Avoid N full scans and do not expose mutable
    // delivery objects, retry keys, private transport details or file paths.
    roomLetterGroups(mounted) {
      const groups = new Map(), byDir = new Map();
      for (const dir of Array.isArray(mounted) ? mounted : []) {
        if (typeof dir !== "string" || !dir || groups.has(dir)) continue;
        const key = normWs(dir);
        if (!key || byDir.has(key)) continue;
        const rows = [];
        byDir.set(key,rows);
        groups.set(dir,rows);
      }
      if (!byDir.size) return groups;
      for (const d of deliveries) {
        if (dshAttempt(d) || d.mobileTurn || d.deliveryStatus==="creation_unconfirmed") continue; // Private phone correspondence is not room history.
        const rows = byDir.get(normWs(d.workspaceDir));
        if (!rows) continue;
        const row = {};
        for (const k of ["deliveryId","fromHost","fromSessionId","targetHostId","targetSessionId","createdAt",
          "ackedAt","pulledAt","replyTo","message","title","ackStatus","ackedBy","ackedSessionId","deliveredToSessionId",
          "ackUpdatedAt","ackEvidence","replyDeliveryId","deliveryStatus"]) {
          if (typeof d[k] === "string") row[k] = d[k];
        }
        row.ackStatus=publicExecution(d).ackStatus || "unacked";
        if (typeof d.ticketLink?.ticketId === "string") row.ticketLink = {ticketId:d.ticketLink.ticketId};
        if (typeof d.wake?.state === "string") row.wake = {state:d.wake.state};
        rows.push(row);
      }
      return groups;
    },
    codexReturn: () => describeCodexReturn(returnCommand),
    replyDelivery,
    ackDelivery,
    dispose() { while (disposers.length) { try { disposers.pop()?.(); } catch {} } },
  };
}
