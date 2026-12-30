import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, unlinkSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

const UUID_RE = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const EFFORT_RE = /^[a-z0-9_-]{1,40}$/i;
const WAKE_DEEPLINK_RE = /^codex:\/\/threads\/wake\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const EXPECTED_TURN_MISMATCH_RE = /expected\s+active\s+turn\s+id\b[^]*?\bbut\s+found\s+([^\s"'`,;)}\]]+)/i;
const MAX_FRAME_BYTES = 6 * 1024 * 1024;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);
const CLIENT_INFO = { name: "exo_shellmind", title: "ShellMind", version: "0.8.0" };

function defaultExoHome(env = process.env) {
  return (env.EXOSKELETON_HOME && env.EXOSKELETON_HOME.trim()) || join(homedir(), ".exoskeleton");
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function createBufferLineFramer(onLine, onOverflow) {
  let chunks = [];
  let pendingBytes = 0;
  return {
    push(chunk) {
      const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      if (piece.length === 0) return;
      let start = 0;
      let nl;
      while ((nl = piece.indexOf(0x0a, start)) !== -1) {
        const segLen = nl - start;
        if (pendingBytes + segLen + 1 > MAX_FRAME_BYTES) {
          chunks = [];
          pendingBytes = 0;
          onOverflow?.();
          return;
        }
        let lineBuf;
        if (chunks.length === 0) {
          let end = nl;
          if (end > start && piece[end - 1] === 0x0d) end -= 1;
          lineBuf = piece.subarray(start, end);
        } else {
          if (segLen > 0) chunks.push(piece.subarray(start, nl));
          lineBuf = Buffer.concat(chunks, pendingBytes + segLen);
          chunks = [];
          pendingBytes = 0;
          if (lineBuf.length > 0 && lineBuf[lineBuf.length - 1] === 0x0d) {
            lineBuf = lineBuf.subarray(0, lineBuf.length - 1);
          }
        }
        start = nl + 1;
        onLine(lineBuf.toString("utf8"));
      }
      if (start < piece.length) {
        const tailLen = piece.length - start;
        if (pendingBytes + tailLen > MAX_FRAME_BYTES) {
          chunks = [];
          pendingBytes = 0;
          onOverflow?.();
          return;
        }
        const tail = start === 0 ? piece : Buffer.from(piece.subarray(start));
        chunks.push(tail);
        pendingBytes += tailLen;
      }
    },
  };
}

function makeRpcError(errObj) {
  const err = Error("rpc_rejected");
  if (errObj && typeof errObj === "object") {
    if (errObj.code !== undefined) err.code = errObj.code;
    if (typeof errObj.message === "string") err.rpcMessage = errObj.message;
    if (errObj.data !== undefined) err.rpcData = errObj.data;
  }
  return err;
}

function parseExpectedTurnMismatch(err) {
  const text = String(err?.rpcMessage || err?.message || "");
  const m = EXPECTED_TURN_MISMATCH_RE.exec(text);
  return m && m[1] ? m[1].trim() : "";
}

function extractTurnId(started) {
  if (!started || typeof started !== "object") return "";
  if (typeof started.turn?.id === "string" && started.turn.id.trim()) return started.turn.id.trim();
  if (typeof started.turnId === "string" && started.turnId.trim()) return started.turnId.trim();
  return "";
}

export function bridgeRegistryDir(exoHome = defaultExoHome()) {
  return join(exoHome, "runtime", "codex-bridges");
}

function parseSingleBridgeMeta(metaFile, { pruneStale = true, isPrimaryPointer = false } = {}) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(metaFile, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || parsed.version !== 1) return null;
  const host = typeof parsed.host === "string" && parsed.host.trim() ? parsed.host.trim() : "127.0.0.1";
  if (!LOOPBACK_HOSTS.has(host)) return null;
  if (!Number.isInteger(parsed.pid) || parsed.pid <= 0) return null;
  if (!isPidAlive(parsed.pid)) {
    if (pruneStale) {
      try { unlinkSync(metaFile); } catch {}
    }
    return null;
  }
  if (!Number.isInteger(parsed.port) || parsed.port <= 0 || parsed.port > 65535) return null;
  if (typeof parsed.token !== "string" || parsed.token.length < 16) return null;
  const activeSessionIds = Array.isArray(parsed.activeSessionIds)
    ? parsed.activeSessionIds.filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim())
    : [];
  return {
    version: 1,
    pid: parsed.pid,
    ppid: Number.isInteger(parsed.ppid) ? parsed.ppid : null,
    codexPid: Number.isInteger(parsed.codexPid) ? parsed.codexPid : null,
    host,
    port: parsed.port,
    token: parsed.token,
    codexBin: typeof parsed.codexBin === "string" ? parsed.codexBin : "",
    role: typeof parsed.role === "string" ? parsed.role : "",
    kind: typeof parsed.kind === "string" ? parsed.kind : "",
    activeSessionIds,
    startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : "",
    metaFile,
    isPrimaryPointer,
  };
}

/**
 * Scan `<exoHome>/runtime/codex-bridges/bridge-*.json` plus legacy
 * `<exoHome>/runtime/codex-bridge.json`, prune stale dead-PID entries, and rank
 * live bridge instances by target session match -> primary role -> earliest start.
 */
export function listCodexBridgeMetas(
  exoHome = defaultExoHome(),
  { threadId = "", sessionId = "", pruneStale = true } = {},
) {
  if (typeof exoHome !== "string" || !exoHome.trim()) return [];
  const targetSession = (typeof threadId === "string" && threadId.trim())
    || (typeof sessionId === "string" && sessionId.trim())
    || "";

  const byKey = new Map();
  const keyOf = (m) => `${m.pid}:${m.host}:${m.port}:${m.token}`;

  const primaryFile = join(exoHome, "runtime", "codex-bridge.json");
  const primaryMeta = parseSingleBridgeMeta(primaryFile, { pruneStale, isPrimaryPointer: true });
  const primaryKey = primaryMeta ? keyOf(primaryMeta) : "";
  if (primaryMeta) {
    byKey.set(primaryKey, primaryMeta);
  }

  const regDir = bridgeRegistryDir(exoHome);
  try {
    const entries = readdirSync(regDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !/^bridge-\d+\.json$/i.test(entry.name)) continue;
      const fullPath = join(regDir, entry.name);
      const parsed = parseSingleBridgeMeta(fullPath, { pruneStale, isPrimaryPointer: false });
      if (!parsed) continue;
      const k = keyOf(parsed);
      const existing = byKey.get(k);
      if (existing) {
        // Merge fresher registry metadata while retaining primary pointer flag
        byKey.set(k, {
          ...existing,
          ...parsed,
          isPrimaryPointer: existing.isPrimaryPointer || parsed.isPrimaryPointer,
          activeSessionIds: parsed.activeSessionIds.length ? parsed.activeSessionIds : existing.activeSessionIds,
        });
      } else {
        byKey.set(k, parsed);
      }
    }
  } catch { /* registry dir may not exist yet */ }

  const metas = [...byKey.values()];
  metas.sort((a, b) => {
    if (targetSession) {
      const aMatch = a.activeSessionIds.includes(targetSession) ? 0 : 1;
      const bMatch = b.activeSessionIds.includes(targetSession) ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
    }
    const aPrimaryPtr = a.isPrimaryPointer ? 0 : 1;
    const bPrimaryPtr = b.isPrimaryPointer ? 0 : 1;
    if (aPrimaryPtr !== bPrimaryPtr) return aPrimaryPtr - bPrimaryPtr;
    const aPrimaryRole = (a.role === "primary" || a.kind === "desktop") ? 0 : 1;
    const bPrimaryRole = (b.role === "primary" || b.kind === "desktop") ? 0 : 1;
    if (aPrimaryRole !== bPrimaryRole) return aPrimaryRole - bPrimaryRole;
    const aTs = Date.parse(a.startedAt || "") || Number.MAX_SAFE_INTEGER;
    const bTs = Date.parse(b.startedAt || "") || Number.MAX_SAFE_INTEGER;
    return aTs - bTs;
  });

  return metas;
}

/**
 * Lightweight TCP + auth liveness probe for a single bridge metadata entry.
 */
export function probeCodexBridgeMeta(meta, { timeout = 1200, connectFn = createConnection } = {}) {
  return new Promise((resolveProbe) => {
    if (!meta || !Number.isInteger(meta.port) || meta.port <= 0 || typeof meta.token !== "string") {
      return resolveProbe({ ok: false, error: "invalid_meta" });
    }
    const host = typeof meta.host === "string" && meta.host.trim() ? meta.host.trim() : "127.0.0.1";
    if (!LOOPBACK_HOSTS.has(host)) return resolveProbe({ ok: false, error: "non_loopback" });
    const startedAt = Date.now();
    let settled = false;
    let buf = "";
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.destroy(); } catch {}
      resolveProbe({ ...result, rttMs: Date.now() - startedAt });
    };
    let socket;
    try {
      socket = connectFn({ host, port: meta.port });
    } catch (err) {
      return resolveProbe({ ok: false, error: err?.code || err?.message || "connect_threw" });
    }
    const timer = setTimeout(() => finish({ ok: false, error: "probe_timeout" }), Math.max(80, Number(timeout) || 1200));
    timer.unref?.();
    socket.once("connect", () => {
      try {
        socket.write(`${JSON.stringify({ type: "auth", token: meta.token })}\n`);
      } catch {
        finish({ ok: false, error: "auth_write_failed" });
      }
    });
    socket.setEncoding?.("utf8");
    socket.on("data", (chunk) => {
      buf += String(chunk);
      const nl = buf.indexOf("\n");
      if (nl === -1) return;
      try {
        const msg = JSON.parse(buf.slice(0, nl));
        if (msg?.type === "auth_result" && msg?.ok === true) {
          finish({
            ok: true,
            pid: msg.pid ?? meta.pid,
            codexPid: msg.codexPid ?? meta.codexPid ?? null,
            initialized: Boolean(msg.initialized),
            role: msg.role || meta.role || "",
            kind: msg.kind || meta.kind || "",
            activeSessionIds: Array.isArray(msg.activeSessionIds) ? msg.activeSessionIds : meta.activeSessionIds,
          });
        } else {
          finish({ ok: false, error: msg?.error || "unauthorized" });
        }
      } catch {
        finish({ ok: false, error: "invalid_json" });
      }
    });
    socket.once("error", (err) => finish({ ok: false, error: err?.code || "socket_error" }));
    socket.once("close", () => finish({ ok: false, error: "socket_closed" }));
  });
}

/**
 * Select the best live AND TCP/auth healthy bridge from `<exoHome>/runtime/codex-bridges/`
 * and `<exoHome>/runtime/codex-bridge.json`.
 */
export async function selectHealthyCodexBridge(
  exoHome = defaultExoHome(),
  { threadId = "", sessionId = "", timeout = 1200, connectFn = createConnection, pruneStale = true } = {},
) {
  const candidates = listCodexBridgeMetas(exoHome, { threadId, sessionId, pruneStale });
  const probed = [];
  let selected = null;
  for (const meta of candidates) {
    const res = await probeCodexBridgeMeta(meta, { timeout, connectFn });
    const entry = {
      ...meta,
      healthy: res.ok === true,
      probeError: res.ok ? null : (res.error || "probe_failed"),
      rttMs: res.rttMs,
      ...(Array.isArray(res.activeSessionIds) ? { activeSessionIds: res.activeSessionIds } : {}),
    };
    probed.push(entry);
    if (!selected && entry.healthy) {
      selected = entry;
      // If we are routing to a specific thread/session and this bridge already matches it, stop early.
      const targetSession = (typeof threadId === "string" && threadId.trim()) || (typeof sessionId === "string" && sessionId.trim()) || "";
      if (!targetSession || entry.activeSessionIds.includes(targetSession)) {
        // Still probe no further for fast path
        break;
      }
    }
  }
  return { selected, bridges: probed };
}

/**
 * Read and validate the best live bridge metadata across multi-instance registry
 * (`codex-bridges/bridge-*.json`) and legacy `codex-bridge.json`, verifying PID
 * liveness and loopback-only binding.
 */
export function readCodexBridgeMeta(
  exoHome = defaultExoHome(),
  { threadId = "", sessionId = "", pruneStale = true } = {},
) {
  const metas = listCodexBridgeMetas(exoHome, { threadId, sessionId, pruneStale });
  return metas.length > 0 ? metas[0] : null;
}

function makeMuxConnectError(reason) {
  return Object.assign(Error(reason), { muxConnectFailure: true, bridgeOffline: true });
}

function openSingleMuxSocket(meta, {
  timeout = 3000,
  subscribe = false,
  strictDesktop = false,
  connectFn = createConnection,
  onNotification = null,
  onClose = null,
  onError = null,
} = {}) {
  return new Promise((resolveConn, rejectConn) => {
    let settled = false;
    let closed = false;
    let authed = false;
    let subscribed = !subscribe;
    let nextId = 0;
    const jobs = new Map();

    const socket = connectFn({ host: meta.host, port: meta.port });
    socket.setNoDelay?.(true);

    const failConnect = (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(connectTimer);
      close(reason);
      rejectConn(makeMuxConnectError(reason));
    };

    const close = (reason = "disconnected") => {
      if (closed) return;
      closed = true;
      clearTimeout(connectTimer);
      for (const j of jobs.values()) j.reject(Error(reason));
      jobs.clear();
      try { socket.destroy(); } catch {}
      if (settled) onClose?.(reason);
    };

    const send = (obj) => {
      if (closed || socket.destroyed || socket.writableEnded) return false;
      try {
        socket.write(`${JSON.stringify(obj)}\n`);
        return true;
      } catch {
        return false;
      }
    };

    const rpc = (method, params) => new Promise((resolveRpc, rejectRpc) => {
      if (closed) return rejectRpc(Error("disconnected"));
      const id = ++nextId;
      jobs.set(id, { resolve: resolveRpc, reject: rejectRpc });
      if (!send({ id, method, params })) {
        jobs.delete(id);
        rejectRpc(Error("disconnected"));
      }
    });

    const connectTimer = setTimeout(() => failConnect("mux_connect_timeout"), timeout);
    connectTimer.unref?.();

    const framer = createBufferLineFramer(
      (line) => {
        if (closed || !line) return;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          if (!settled) return failConnect("mux_invalid_json");
          return close("invalid_json");
        }
        if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;

        if (!authed) {
          if (msg.type === "auth_result" && msg.ok === true) {
            if (strictDesktop && (msg.pid !== meta.pid || msg.codexPid !== meta.codexPid
              || msg.kind !== "desktop" || msg.initialized !== true)) {
              return failConnect("mux_desktop_not_verified");
            }
            authed = true;
            if (subscribe) {
              if (!send({ type: "subscribe" })) return failConnect("mux_subscribe_write_failed");
            } else {
              settled = true;
              clearTimeout(connectTimer);
              resolveConn({ meta, socket, rpc, send, close });
            }
          } else {
            failConnect(msg.error ? `mux_auth_failed:${msg.error}` : "mux_auth_failed");
          }
          return;
        }

        if (!subscribed) {
          if (msg.type === "subscribed" && msg.ok === true) {
            subscribed = true;
            settled = true;
            clearTimeout(connectTimer);
            resolveConn({ meta, socket, rpc, send, close });
            return;
          }
          if (msg.type === "auth_result" && msg.ok === false) {
            return failConnect("mux_auth_failed");
          }
          // Notifications arriving right as subscribe completes can still be delivered
        }

        const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined && msg.id !== null;
        const hasMethod = typeof msg.method === "string" && msg.method.length > 0;

        if (!hasId && hasMethod) {
          try { onNotification?.(msg); } catch {}
          return;
        }
        if (hasId && !hasMethod && jobs.has(msg.id)) {
          const job = jobs.get(msg.id);
          jobs.delete(msg.id);
          if (msg.error) job.reject(makeRpcError(msg.error));
          else job.resolve(msg.result);
        }
      },
      () => {
        if (!settled) failConnect("mux_frame_overflow");
        else close("frame_overflow");
      },
    );

    socket.once("connect", () => {
      if (!send({ type: "auth", token: meta.token })) {
        failConnect("mux_auth_write_failed");
      }
    });
    socket.on("data", (chunk) => framer.push(chunk));
    socket.once("error", (err) => {
      if (!settled) {
        failConnect(err?.code ? `mux_socket_error:${err.code}` : "mux_socket_error");
      } else {
        onError?.(err);
        close("socket_error");
      }
    });
    socket.once("close", () => {
      if (!settled) failConnect("mux_socket_closed");
      else close("disconnected");
    });
  });
}

async function openAuthenticatedMuxSocket({
  exoHome = defaultExoHome(),
  threadId = "",
  sessionId = "",
  timeout = 3000,
  subscribe = false,
  strictDesktop = false,
  connectFn = createConnection,
  onNotification = null,
  onClose = null,
  onError = null,
} = {}) {
  const candidates = listCodexBridgeMetas(exoHome, { threadId, sessionId, pruneStale: !strictDesktop })
    .filter(meta => !strictDesktop || meta.kind === "desktop");
  if (strictDesktop && candidates.length > 1) throw makeMuxConnectError("mux_desktop_ambiguous");
  if (!candidates.length) {
    throw makeMuxConnectError("mux_bridge_offline");
  }
  let lastErr = null;
  const perAttemptTimeout = candidates.length > 1
    ? Math.max(300, Math.min(timeout, Math.floor(timeout / Math.min(candidates.length, 3))))
    : timeout;
  for (const meta of candidates) {
    try {
      return await openSingleMuxSocket(meta, {
        timeout: perAttemptTimeout,
        subscribe,
        strictDesktop,
        connectFn,
        onNotification,
        onClose,
        onError,
      });
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || makeMuxConnectError("mux_bridge_offline");
}

/**
 * Tier 1: Execute a JSON-RPC session directly against the live shared Codex Desktop
 * `app-server` via the local authenticated Mux Bridge (~1ms, zero cold spawn).
 */
export async function codexMuxCall(operation, {
  exoHome = defaultExoHome(),
  threadId = "",
  sessionId = "",
  timeout = 7000,
  connectFn = createConnection,
} = {}) {
  const conn = await openAuthenticatedMuxSocket({
    exoHome,
    threadId,
    sessionId,
    timeout: Math.min(timeout, 2500),
    subscribe: false,
    connectFn,
  });
  let opTimer = null;
  try {
    opTimer = setTimeout(() => conn.close("timeout"), timeout);
    opTimer.unref?.();
    try {
      await conn.rpc("initialize", {
        clientInfo: CLIENT_INFO,
        capabilities: { experimentalApi: true },
      });
      conn.send({ method: "initialized" });
    } catch (initErr) {
      throw Object.assign(Error(initErr?.message || "mux_init_failed"), { muxConnectFailure: true, bridgeOffline: true });
    }
    return await operation(conn.rpc, { transport: "mux", meta: conn.meta });
  } finally {
    if (opTimer) clearTimeout(opTimer);
    conn.close();
  }
}

/**
 * Subscribe to real-time JSON-RPC notifications mirrored from the shared Codex Desktop
 * `app-server` via the local authenticated Mux Bridge.
 */
export async function subscribeCodexMuxEvents({
  exoHome = defaultExoHome(),
  threadId = "",
  sessionId = "",
  onEvent = null,
  onClose = null,
  onError = null,
  timeout = 3500,
  strictDesktop = false,
  connectFn = createConnection,
} = {}) {
  const conn = await openAuthenticatedMuxSocket({
    exoHome,
    threadId,
    sessionId,
    timeout,
    subscribe: true,
    strictDesktop,
    connectFn,
    onNotification: onEvent,
    onClose,
    onError,
  });
  return {
    meta: conn.meta,
    pid: conn.meta.pid,
    codexPid: conn.meta.codexPid,
    port: conn.meta.port,
    rpc: conn.rpc,
    close: () => conn.close("client_closed"),
  };
}

// Tier 1 (Mux Bridge) -> Tier 2 (official `app-server proxy`) / read-only stdio fallback.
// A fresh read connection never resumes, forks or starts a turn.
export async function codexLocal(file, operation, {
  live = false,
  timeout = 7000,
  exoHome = defaultExoHome(),
  threadId = "",
  sessionId = "",
  preferMux = true,
  connectFn = createConnection,
  spawnChild = spawn,
} = {}) {
  if (preferMux !== false) {
    try {
      return await codexMuxCall(operation, { exoHome, threadId, sessionId, timeout, connectFn });
    } catch (err) {
      if (!err?.muxConnectFailure) throw err;
    }
  }

  if (!file || !isAbsolute(file)) throw Error("no_client");
  const child = spawnChild(
    file,
    live ? ["app-server", "proxy"] : ["app-server", "--listen", "stdio://"],
    { windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"] },
  );
  let next = 0, closed = false, stderrTail = "";
  const jobs = new Map();
  function stop(reason) {
    if (closed) return;
    closed = true;
    const errMsg = reason || (stderrTail.trim() ? `disconnected:${stderrTail.trim().slice(0, 180)}` : "disconnected");
    for (const j of jobs.values()) j.reject(Error(errMsg));
    jobs.clear();
    try { child.stdin?.end?.(); } catch {}
    if (child.exitCode === null) { try { child.kill(); } catch {} }
  }
  const timer = setTimeout(() => stop("timeout"), timeout);
  timer.unref?.();
  child.once("error", () => stop("spawn_error"));
  child.once("close", () => stop());
  child.stdin?.once?.("error", () => stop());
  if (child.stderr) {
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderrTail = (stderrTail + chunk).slice(-320); });
  }
  const framer = createBufferLineFramer(
    (line) => {
      if (closed || !line) return;
      let r;
      try { r = JSON.parse(line); } catch { return stop(); }
      if (r.method || !jobs.has(r.id)) return;
      const j = jobs.get(r.id);
      jobs.delete(r.id);
      if (r.error) j.reject(makeRpcError(r.error));
      else j.resolve(r.result);
    },
    () => stop("frame_overflow"),
  );
  child.stdout?.on("data", (data) => {
    if (!closed) framer.push(data);
  });
  const send = (x) => child.stdin.write(JSON.stringify(x) + "\n");
  const rpc = (method, params) => new Promise((resolve, reject) => {
    if (closed) return reject(Error("disconnected"));
    const id = ++next;
    jobs.set(id, { resolve, reject });
    send({ id, method, params });
  });
  try {
    await rpc("initialize", { clientInfo: CLIENT_INFO, capabilities: { experimentalApi: true } });
    send({ method: "initialized" });
    return await operation(rpc, { transport: live ? "proxy" : "stdio" });
  } finally { clearTimeout(timer); stop(); }
}

/**
 * Pause or update Persistent/Goal mode explicitly via `thread/goal/set`,
 * strictly separated from `turn/interrupt` and passive stream disconnect.
 */
export async function pauseCodexGoal(
  {
    sessionId,
    status = "paused",
    origin = "user",
    exoHome = defaultExoHome(),
    timeout = 4500,
    file = null,
  } = {},
  { call = null, connectFn = createConnection } = {},
) {
  if (typeof sessionId !== "string" || !UUID_RE.test(sessionId)) {
    return { ok: false, state: "rejected", reason: "invalid_target" };
  }
  const cleanStatus = typeof status === "string" && status.trim() ? status.trim() : "paused";
  if (!/^[a-z0-9_-]{1,32}$/i.test(cleanStatus)) {
    return { ok: false, state: "rejected", reason: "invalid_target" };
  }
  const runLive = async (op) => {
    if (typeof call === "function") {
      return call(file, op, { live: true, timeout, exoHome, sessionId });
    }
    try {
      return await codexMuxCall(op, { exoHome, sessionId, timeout, connectFn });
    } catch (err) {
      if (!err?.muxConnectFailure) throw err;
      if (file && isAbsolute(file)) {
        return codexLocal(file, op, { live: true, timeout, exoHome, sessionId, preferMux: false });
      }
      throw err;
    }
  };
  try {
    const res = await runLive(async (rpc, ctx) => {
      const result = await rpc("thread/goal/set", { threadId: sessionId, status: cleanStatus, origin });
      return {
        ok: true,
        state: cleanStatus,
        reason: ctx?.transport === "mux" ? "mux_goal_set" : "goal_set",
        ...(result && typeof result === "object" ? { result } : {}),
      };
    });
    return res;
  } catch (err) {
    if (err?.muxConnectFailure) {
      return { ok: false, state: "unavailable", reason: "mux_bridge_offline" };
    }
    if (err?.message === "rpc_rejected") {
      return {
        ok: false,
        state: "rejected",
        reason: "goal_set_rejected",
        ...(err.rpcMessage ? { detail: err.rpcMessage } : {}),
      };
    }
    return { ok: false, state: "unknown", reason: "goal_set_failed" };
  }
}

/**
 * Interrupt an active Codex turn via Tier 1 Mux Bridge (or injected live RPC),
 * optionally pausing Persistent/Goal mode via `thread/goal/set(paused)`.
 */
export async function interruptCodexTurn(
  {
    sessionId,
    turnId = "",
    pauseGoal = false,
    exoHome = defaultExoHome(),
    timeout = 4500,
    file = null,
  } = {},
  { call = null, connectFn = createConnection } = {},
) {
  if (typeof sessionId !== "string" || !UUID_RE.test(sessionId)) {
    return { ok: false, state: "rejected", reason: "invalid_target" };
  }
  const requestedTurnId = typeof turnId === "string" ? turnId.trim() : "";
  if (turnId !== "" && turnId != null && (!requestedTurnId || /[\x00-\x1f]/.test(requestedTurnId))) {
    return { ok: false, state: "rejected", reason: "invalid_target" };
  }

  const runLive = async (op) => {
    if (typeof call === "function") {
      return call(file, op, { live: true, timeout, exoHome, sessionId });
    }
    try {
      return await codexMuxCall(op, { exoHome, sessionId, timeout, connectFn });
    } catch (err) {
      if (!err?.muxConnectFailure) throw err;
      if (file && isAbsolute(file)) {
        return codexLocal(file, op, { live: true, timeout, exoHome, sessionId, preferMux: false });
      }
      throw err;
    }
  };

  try {
    return await runLive(async (rpc, ctx) => {
      const isMux = ctx?.transport === "mux";
      let targetTurnId = requestedTurnId;

      if (!targetTurnId) {
        const turns = await rpc("thread/turns/list", {
          threadId: sessionId,
          sortDirection: "desc",
          limit: 1,
          itemsView: "notLoaded",
        });
        const latest = turns?.data?.[0];
        if (latest?.id && latest.status === "inProgress") {
          targetTurnId = latest.id;
        }
      }

      if (!targetTurnId) {
        let goalPaused = false;
        if (pauseGoal) {
          try {
            await rpc("thread/goal/set", { threadId: sessionId, status: "paused", origin: "user" });
            goalPaused = true;
          } catch {}
        }
        return {
          ok: Boolean(pauseGoal && goalPaused),
          state: "idle",
          reason: "no_active_turn",
          ...(pauseGoal ? { goalPaused } : {}),
        };
      }

      let interruptResult;
      try {
        interruptResult = await rpc("turn/interrupt", { threadId: sessionId, turnId: targetTurnId });
      } catch (err) {
        const foundTurnId = parseExpectedTurnMismatch(err);
        if (foundTurnId && foundTurnId !== targetTurnId) {
          return {
            ok: false,
            state: "unknown",
            reason: "turn_changed",
            expectedTurnId: targetTurnId,
            activeTurnId: foundTurnId,
          };
        }
        throw err;
      }

      let goalPaused;
      if (pauseGoal) {
        try {
          await rpc("thread/goal/set", { threadId: sessionId, status: "paused", origin: "user" });
          goalPaused = true;
        } catch {
          goalPaused = false;
        }
      }

      return {
        ok: true,
        state: "interrupted",
        reason: isMux ? "mux_turn_interrupt" : "turn_interrupt",
        turnId: targetTurnId,
        ...(pauseGoal ? { goalPaused } : {}),
        ...(interruptResult && typeof interruptResult === "object" ? { result: interruptResult } : {}),
      };
    });
  } catch (err) {
    if (err?.muxConnectFailure) {
      return { ok: false, state: "unavailable", reason: "mux_bridge_offline" };
    }
    if (err?.message === "rpc_rejected") {
      return {
        ok: false,
        state: "rejected",
        reason: "interrupt_rejected",
        ...(err.rpcMessage ? { detail: err.rpcMessage } : {}),
      };
    }
    return { ok: false, state: "unknown", reason: "interrupt_failed" };
  }
}

function triggerWindowsWakeDeepLink(url, spawnChild, timeoutMs = 2500) {
  if (!WAKE_DEEPLINK_RE.test(url)) return Promise.resolve({ ok: false, reason: "invalid_deeplink" });
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = (ok, reason) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ ok, ...(reason ? { reason } : {}) });
    };
    try {
      const child = spawnChild(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-Command",
          `Start-Process -WindowStyle Hidden -FilePath '${url}'`,
        ],
        { windowsHide: true, shell: false, stdio: "ignore" },
      );
      child.once("error", () => finish(false, "deeplink_spawn_error"));
      child.once("close", (code) => finish(code === 0, code === 0 ? undefined : "deeplink_nonzero"));
      timer = setTimeout(() => {
        try { child.unref?.(); } catch {}
        finish(true, "deeplink_dispatched");
      }, Math.max(200, Number(timeoutMs) || 2500));
      timer.unref?.();
    } catch {
      finish(false, "deeplink_cannot_start");
    }
  });
}

// Four-tier honest delivery chain:
// - `mode: "direct"` (automated room/collaboration handoff): structurally NEVER invokes `codex queue`.
//   Uses Tier 1/2 shared host control channel (`turn/steer` when active, `thread/resume` + `turn/start`
//   when idle). If the host control channel is unavailable before submission, returns `waiting_host`
//   honestly so the unified claim ledger can hand it off via Hook or reconnect without touching the
//   user's native input queue.
// - `mode: "insert"` / `"queue"` (explicit user-initiated direct message or manual queue):
//   Tier 1: Shared Codex Desktop Mux Bridge (`turn/steer` or `thread/resume` + `turn/start`)
//   Tier 2: Official future Windows `app-server proxy`
//   Tier 3: Zero-config `codex queue` + silent `codex://threads/wake/<threadId>` (honestly returns `queued`, NEVER `inserted`)
//   Tier 4: In-flight `PreToolUse` + `PostToolUse` hooks (`shells/codex/hooks/live-steer.mjs`)
export async function deliverCodex(
  file,
  { sessionId, text, mode = "insert", effort, clientUserMessageId: requestedClientMsgId },
  {
    call = codexLocal,
    spawnChild = spawn,
    queueTimeout = 8500,
    exoHome = defaultExoHome(),
    preferMux = true,
    openDeepLink,
    deepLinkTimeout = 2500,
    platform = process.platform,
  } = {},
) {
  const cleanEffort = effort === undefined || effort === null ? "" : String(effort).trim();
  const cleanClientMsgId = typeof requestedClientMsgId === "string" && requestedClientMsgId.trim() && requestedClientMsgId.trim().length <= 120 && !/[\x00-\x1f]/.test(requestedClientMsgId)
    ? requestedClientMsgId.trim()
    : "";
  if (
    !file || !isAbsolute(file) ||
    !UUID_RE.test(sessionId) ||
    typeof text !== "string" || !text.trim() || text.length > 16000 || text.includes("\0") ||
    !["queue", "insert", "direct"].includes(mode) ||
    (cleanEffort && !EFFORT_RE.test(cleanEffort))
  ) {
    return { state: "rejected", reason: "invalid_target" };
  }

  const directOnly = mode === "direct";
  let submitted = false;
  let steerFallbackReason = "";
  let submittedReason = "steer_unconfirmed";
  let submittedClientMsgId = "";
  let bridgeConfirmedOffline = false;
  let reachedBridge = false;

  if (mode === "insert" || directOnly) {
    try {
      const live = await call(file, async (rpc, ctx) => {
        reachedBridge = true;
        const isMux = ctx?.transport === "mux";
        const { thread } = await rpc("thread/read", { threadId: sessionId, includeTurns: false });
        if (thread?.id !== sessionId || thread.canAcceptDirectInput === false) {
          return { state: "rejected", reason: "no_direct_input" };
        }

        if (thread.status?.type === "active") {
          const r = await rpc("thread/turns/list", {
            threadId: sessionId,
            sortDirection: "desc",
            limit: 1,
            itemsView: "notLoaded",
          });
          const turn = r?.data?.[0];
          if (turn?.id && turn.status === "inProgress") {
            const clientUserMessageId = cleanClientMsgId || randomUUID();
            submitted = true;
            submittedReason = "steer_unconfirmed";
            submittedClientMsgId = clientUserMessageId;
            const expectedTurnId = turn.id;
            let ans;
            try {
              ans = await rpc("turn/steer", {
                threadId: sessionId,
                expectedTurnId,
                input: [{ type: "text", text, text_elements: [] }],
                clientUserMessageId,
              });
            } catch (err) {
              const foundTurnId = parseExpectedTurnMismatch(err);
              if (foundTurnId && foundTurnId !== expectedTurnId) {
                // Never blindly re-steer into a newly switched turn: return `turn_changed` honestly.
                return {
                  state: "unknown",
                  reason: "turn_changed",
                  expectedTurnId,
                  activeTurnId: foundTurnId,
                  ...(cleanClientMsgId ? { clientUserMessageId } : {}),
                };
              }
              throw err;
            }
            return ans?.turnId === expectedTurnId
              ? {
                state: "inserted",
                reason: isMux ? "mux_turn_steer" : "turn_steer",
                turnId: expectedTurnId,
                ...(cleanClientMsgId ? { clientUserMessageId } : {}),
              }
              : {
                state: "unknown",
                reason: "turn_changed",
                ...(cleanClientMsgId ? { clientUserMessageId } : {}),
              };
          }
          steerFallbackReason = "no_in_progress_turn";
        } else {
          steerFallbackReason = "thread_not_active";
        }

        // Thread is idle or has no inProgress turn: attempt live thread/resume (metadata-only via excludeTurns:true
        // so 200MB+ long sessions resume in ~10ms without overflowing line buffers) + turn/start directly.
        let resumed = false;
        try {
          await rpc("thread/resume", { threadId: sessionId, excludeTurns: true });
          resumed = true;
        } catch (resumeErr) {
          const msg = String(resumeErr?.message || "");
          const unknownParam = resumeErr?.code === -32602 || /unknown field|excludeTurns|invalid params/i.test(msg);
          if (unknownParam) {
            try {
              await rpc("thread/resume", { threadId: sessionId });
              resumed = true;
            } catch (fallbackErr) {
              if (/timeout/i.test(String(fallbackErr?.message || ""))) steerFallbackReason = "thread_resume_timeout";
              return null;
            }
          } else {
            if (/timeout/i.test(msg)) steerFallbackReason = "thread_resume_timeout";
            return null;
          }
        }
        if (resumed) {
          const clientUserMessageId = cleanClientMsgId || randomUUID();
          submitted = true;
          submittedReason = "turn_start_unconfirmed";
          submittedClientMsgId = clientUserMessageId;
          const startParams = {
            threadId: sessionId,
            input: [{ type: "text", text, text_elements: [] }],
            clientUserMessageId,
            ...(cleanEffort ? { effort: cleanEffort } : {}),
          };
          const started = await rpc("turn/start", startParams);
          const startedTurnId = extractTurnId(started);
          return startedTurnId
            ? {
              state: "inserted",
              reason: isMux ? "mux_turn_start" : "turn_start",
              turnId: startedTurnId,
              ...(cleanClientMsgId ? { clientUserMessageId } : {}),
            }
            : {
              state: "unknown",
              reason: "turn_start_unconfirmed",
              ...(cleanClientMsgId ? { clientUserMessageId } : {}),
            };
        }
        return null;
      }, { live: true, timeout: 4500, exoHome, sessionId, preferMux });
      if (live) return live;
    } catch (e) {
      if (submitted) {
        return {
          state: e?.message === "rpc_rejected" ? "rejected" : "unknown",
          reason: submittedReason,
          ...(cleanClientMsgId && submittedClientMsgId ? { clientUserMessageId: submittedClientMsgId } : {}),
        };
      }
      const em = String(e?.message || "");
      const isSocketOffline = Boolean(
        e?.muxConnectFailure
        || e?.bridgeOffline
        || /app-server-control\.sock|mux_bridge_offline|mux_connect_timeout|mux_socket_error|mux_socket_closed|10050|ENOENT|ECONNREFUSED|spawn_error/i.test(em),
      );
      if (!reachedBridge && isSocketOffline) {
        bridgeConfirmedOffline = true;
      }
      steerFallbackReason = /app-server-control\.sock|mux_bridge_offline|10050|ENOENT|ECONNREFUSED/i.test(em)
        ? "codex_control_socket_offline"
        : (em.includes("timeout") ? "codex_proxy_timeout" : "codex_proxy_unavailable");
    }
  }

  // Structural boundary: automated direct-only callers (rooms & cross-session collaboration)
  // NEVER hold queue capability and NEVER write to Codex's user input queue.
  if (directOnly) {
    return {
      state: "waiting_host",
      reason: steerFallbackReason || (reachedBridge ? "thread_not_ready" : "codex_control_socket_offline"),
      ...(bridgeConfirmedOffline ? { bridgeOffline: true } : {}),
    };
  }

  // Tier 3: Honest native queue + silent official wake deeplink (never claims `inserted`).
  const queueResult = await new Promise((resolve) => {
    const args = ["queue", "--thread", sessionId, "--message", text];
    if (mode === "insert") args.push("--resume");
    let child, timer, settled = false, started = false;
    let stdoutBuf = "", stderrBuf = "";
    const appendCapped = (prev, chunk) => {
      const next = prev + chunk;
      return next.length > 8192 ? next.slice(0, 4096) + "\n" + next.slice(-4096) : next;
    };
    const finish = (state, reason, extra = {}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ state, reason, ...extra, ...(steerFallbackReason ? { steerFallbackReason } : {}) });
    };
    try {
      child = spawnChild(file, args, { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
      child.once("spawn", () => { started = true; });
      if (child.stdout) {
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk) => { stdoutBuf = appendCapped(stdoutBuf, chunk); });
      }
      if (child.stderr) {
        child.stderr.setEncoding("utf8");
        child.stderr.on("data", (chunk) => { stderrBuf = appendCapped(stderrBuf, chunk); });
      }
      child.once("error", () => finish(started ? "unknown" : "unavailable", "queue_error"));
      child.once("close", (code) => {
        if (code !== 0) return finish("unknown", "queue_nonzero");
        const combined = `${stdoutBuf}\n${stderrBuf}`;
        const targetLower = sessionId.toLowerCase();
        const echoedThreads = [...combined.matchAll(/\b(?:for|resume)\s+thread\s+([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\b/gi)]
          .map((m) => String(m[1] || "").toLowerCase());
        if (echoedThreads.some((id) => id !== targetLower)) {
          return finish("unknown", "queue_target_mismatch", { queueConfirmed: false });
        }
        const hasWarning = /warn|fail|unable|not running|not resum|cannot|could not|error:|unsuccessful|resume[^\r\n]{0,40}(?:denied|unavailable|skipped)|警告|失败|无法|未恢复/i.test(combined);
        if (!hasWarning) {
          return finish("queued", mode === "insert" ? "resume_requested" : "queue_only", { queueConfirmed: true });
        }
        // Official Codex CLI (`codex queue --resume`) prints:
        //   "Warning: message was queued, but could not resume thread <id>: ..."
        //   and/or "Queued message <id> for thread <id>."
        // Distinguish confirmed enqueue for the exact requested sessionId + failed CLI resume
        // (eligible for one body-less wake) from ambiguous queue warnings (must NOT wake).
        const queueFailed = /failed to queue|cannot queue|could not queue|unable to queue|queue[^\r\n]{0,30}(?:unknown|failed|error|denied)/i.test(combined);
        const explicitQueued = /\bmessage was queued\b|\bqueued message\b[^\r\n]*\bfor thread\b/i.test(combined);
        const targetEchoOk = echoedThreads.length === 0 || echoedThreads.every((id) => id === targetLower);
        const resumeOnlyWarn = mode === "insert" && explicitQueued && !queueFailed && targetEchoOk
          && /(?:could not|failed to|unable to|cannot)\s+resume|resume[^\r\n]{0,40}(?:unsuccessful|unavailable|denied|failed|error)|未恢复|恢复失败/i.test(combined);
        if (resumeOnlyWarn) {
          return finish("queued_warning", "resume_unconfirmed", {
            queueConfirmed: true,
            resumeWarning: true,
          });
        }
        finish("queued_warning", mode === "insert" ? "resume_unconfirmed" : "queue_unconfirmed", {
          queueConfirmed: false,
        });
      });
      timer = setTimeout(() => {
        finish("unknown", "queue_timeout");
        try { child.kill(); } catch {}
      }, queueTimeout);
    } catch {
      finish("unavailable", "cannot_start");
    }
  });

  // Only fire a single body-less wake deeplink when enqueue is explicitly confirmed
  // (clean `queued`, or official `message was queued, but could not resume thread` warning).
  // Never re-enqueue and never wake ambiguous/unconfirmed queue warnings.
  const canWakeAfterQueue = mode === "insert" && (
    queueResult.state === "queued"
    || (queueResult.state === "queued_warning" && queueResult.queueConfirmed === true && queueResult.resumeWarning === true)
  );
  if (canWakeAfterQueue) {
    const deepLinkUrl = `codex://threads/wake/${sessionId}`;
    const shouldWake = typeof openDeepLink === "function" || platform === "win32";
    if (shouldWake) {
      const invokeWake = typeof openDeepLink === "function"
        ? openDeepLink
        : ((url) => triggerWindowsWakeDeepLink(url, spawnChild, deepLinkTimeout));
      let wakeOk = false;
      try {
        const res = await invokeWake(deepLinkUrl);
        wakeOk = res !== false && res?.ok !== false;
      } catch {
        wakeOk = false;
      }
      if (wakeOk) {
        const { queueConfirmed: _qc, resumeWarning: hadResumeWarn, ...cleanBase } = queueResult;
        return {
          ...cleanBase,
          state: "queued",
          reason: hadResumeWarn ? "wake_deeplink_requested_after_resume_warning" : "wake_deeplink_requested",
          ...(hadResumeWarn ? { resumeWarning: true } : {}),
        };
      }
    }
  }

  const { queueConfirmed: _qc2, resumeWarning: _rw2, ...cleanResult } = queueResult;
  return cleanResult;
}

/**
 * Capability-restricted direct delivery adapter for automated room / collaboration
 * dispatches. Structurally cannot invoke `codex queue` or touch the user input bar.
 */
export function deliverCodexDirect(
  file,
  { sessionId, text, effort, clientUserMessageId },
  options = {},
) {
  return deliverCodex(
    file,
    { sessionId, text, mode: "direct", effort, clientUserMessageId },
    options,
  );
}
