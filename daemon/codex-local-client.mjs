import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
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
  let buf = Buffer.alloc(0);
  return {
    push(chunk) {
      const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      if (piece.length === 0) return;
      buf = buf.length === 0 ? piece : Buffer.concat([buf, piece]);
      if (buf.length > MAX_FRAME_BYTES) {
        buf = Buffer.alloc(0);
        onOverflow?.();
        return;
      }
      let offset = 0;
      let nl;
      while ((nl = buf.indexOf(0x0a, offset)) !== -1) {
        let end = nl;
        if (end > offset && buf[end - 1] === 0x0d) end -= 1;
        const line = buf.subarray(offset, end).toString("utf8");
        offset = nl + 1;
        onLine(line);
      }
      if (offset > 0) {
        buf = offset < buf.length ? Buffer.from(buf.subarray(offset)) : Buffer.alloc(0);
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

/**
 * Read and validate `<exoHome>/runtime/codex-bridge.json`, verifying PID liveness
 * and loopback-only binding.
 */
export function readCodexBridgeMeta(exoHome = defaultExoHome()) {
  if (typeof exoHome !== "string" || !exoHome.trim()) return null;
  const metaFile = join(exoHome, "runtime", "codex-bridge.json");
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(metaFile, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || parsed.version !== 1) return null;
  const host = typeof parsed.host === "string" && parsed.host.trim() ? parsed.host.trim() : "127.0.0.1";
  if (!LOOPBACK_HOSTS.has(host)) return null;
  if (!Number.isInteger(parsed.pid) || !isPidAlive(parsed.pid)) return null;
  if (!Number.isInteger(parsed.port) || parsed.port <= 0 || parsed.port > 65535) return null;
  if (typeof parsed.token !== "string" || parsed.token.length < 16) return null;
  return {
    version: 1,
    pid: parsed.pid,
    codexPid: Number.isInteger(parsed.codexPid) ? parsed.codexPid : null,
    host,
    port: parsed.port,
    token: parsed.token,
    codexBin: typeof parsed.codexBin === "string" ? parsed.codexBin : "",
    startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : "",
    metaFile,
  };
}

function makeMuxConnectError(reason) {
  return Object.assign(Error(reason), { muxConnectFailure: true });
}

function openAuthenticatedMuxSocket({
  exoHome = defaultExoHome(),
  timeout = 3000,
  subscribe = false,
  connectFn = createConnection,
  onNotification = null,
  onClose = null,
  onError = null,
} = {}) {
  const meta = readCodexBridgeMeta(exoHome);
  if (!meta) return Promise.reject(makeMuxConnectError("mux_bridge_offline"));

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

/**
 * Tier 1: Execute a JSON-RPC session directly against the live shared Codex Desktop
 * `app-server` via the local authenticated Mux Bridge (~1ms, zero cold spawn).
 */
export async function codexMuxCall(operation, {
  exoHome = defaultExoHome(),
  timeout = 7000,
  connectFn = createConnection,
} = {}) {
  const conn = await openAuthenticatedMuxSocket({
    exoHome,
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
      throw Object.assign(Error(initErr?.message || "mux_init_failed"), { muxConnectFailure: true });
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
  onEvent = null,
  onClose = null,
  onError = null,
  timeout = 3500,
  connectFn = createConnection,
} = {}) {
  const conn = await openAuthenticatedMuxSocket({
    exoHome,
    timeout,
    subscribe: true,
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
  preferMux = true,
  connectFn = createConnection,
  spawnChild = spawn,
} = {}) {
  if (preferMux !== false) {
    try {
      return await codexMuxCall(operation, { exoHome, timeout, connectFn });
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
      return call(file, op, { live: true, timeout, exoHome });
    }
    try {
      return await codexMuxCall(op, { exoHome, timeout, connectFn });
    } catch (err) {
      if (!err?.muxConnectFailure) throw err;
      if (file && isAbsolute(file)) {
        return codexLocal(file, op, { live: true, timeout, exoHome, preferMux: false });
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
      return call(file, op, { live: true, timeout, exoHome });
    }
    try {
      return await codexMuxCall(op, { exoHome, timeout, connectFn });
    } catch (err) {
      if (!err?.muxConnectFailure) throw err;
      if (file && isAbsolute(file)) {
        return codexLocal(file, op, { live: true, timeout, exoHome, preferMux: false });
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
// Tier 1: Shared Codex Desktop Mux Bridge (`turn/steer` or `thread/resume` + `turn/start`)
// Tier 2: Official future Windows `app-server proxy`
// Tier 3: Zero-config `codex queue` + silent `codex://threads/wake/<threadId>` (honestly returns `queued`, NEVER `inserted`)
// Tier 4: In-flight `PreToolUse` + `PostToolUse` hooks (`shells/codex/hooks/live-steer.mjs`)
export async function deliverCodex(
  file,
  { sessionId, text, mode = "insert", effort },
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
  if (
    !file || !isAbsolute(file) ||
    !UUID_RE.test(sessionId) ||
    typeof text !== "string" || !text.trim() || text.length > 16000 || text.includes("\0") ||
    !["queue", "insert"].includes(mode) ||
    (cleanEffort && !EFFORT_RE.test(cleanEffort))
  ) {
    return { state: "rejected", reason: "invalid_target" };
  }

  let submitted = false;
  let steerFallbackReason = "";
  let submittedReason = "steer_unconfirmed";

  if (mode === "insert") {
    try {
      const live = await call(file, async (rpc, ctx) => {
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
            submitted = true;
            submittedReason = "steer_unconfirmed";
            const clientUserMessageId = randomUUID();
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
                };
              }
              throw err;
            }
            return ans?.turnId === expectedTurnId
              ? { state: "inserted", reason: isMux ? "mux_turn_steer" : "turn_steer", turnId: expectedTurnId }
              : { state: "unknown", reason: "turn_changed" };
          }
          steerFallbackReason = "no_in_progress_turn";
        } else {
          steerFallbackReason = "thread_not_active";
        }

        // Thread is idle or has no inProgress turn: attempt live thread/resume + turn/start directly.
        let resumed = false;
        try {
          await rpc("thread/resume", { threadId: sessionId });
          resumed = true;
        } catch {
          return null;
        }
        if (resumed) {
          submitted = true;
          submittedReason = "turn_start_unconfirmed";
          const startParams = {
            threadId: sessionId,
            input: [{ type: "text", text, text_elements: [] }],
            clientUserMessageId: randomUUID(),
            ...(cleanEffort ? { effort: cleanEffort } : {}),
          };
          const started = await rpc("turn/start", startParams);
          const startedTurnId = extractTurnId(started);
          return startedTurnId
            ? { state: "inserted", reason: isMux ? "mux_turn_start" : "turn_start", turnId: startedTurnId }
            : { state: "unknown", reason: "turn_start_unconfirmed" };
        }
        return null;
      }, { live: true, timeout: 4500, exoHome, preferMux });
      if (live) return live;
    } catch (e) {
      if (submitted) {
        return { state: e?.message === "rpc_rejected" ? "rejected" : "unknown", reason: submittedReason };
      }
      const em = String(e?.message || "");
      steerFallbackReason = /app-server-control\.sock|10050|ENOENT|ECONNREFUSED/i.test(em)
        ? "codex_control_socket_offline"
        : (em.includes("timeout") ? "codex_proxy_timeout" : "codex_proxy_unavailable");
    }
  }

  // Tier 3: Honest native queue + silent official wake deeplink (never claims `inserted`).
  const queueResult = await new Promise((resolve) => {
    const args = ["queue", "--thread", sessionId, "--message", text];
    if (mode === "insert") args.push("--resume");
    let child, timer, settled = false, warning = false, started = false;
    const finish = (state, reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ state, reason, ...(steerFallbackReason ? { steerFallbackReason } : {}) });
    };
    try {
      child = spawnChild(file, args, { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
      child.once("spawn", () => { started = true; });
      for (const stream of [child.stdout, child.stderr]) {
        if (!stream) continue;
        let tail = "";
        stream.setEncoding("utf8");
        stream.on("data", (chunk) => {
          const v = tail + chunk;
          if (/warn|fail|unable|not running|not resum|cannot|could not|error:|unsuccessful|resume[^\r\n]{0,40}(?:denied|unavailable|skipped)|警告|失败|无法|未恢复/i.test(v)) {
            warning = true;
          }
          tail = v.slice(-128);
        });
      }
      child.once("error", () => finish(started ? "unknown" : "unavailable", "queue_error"));
      child.once("close", (code) => {
        if (code !== 0) return finish("unknown", "queue_nonzero");
        if (warning) return finish("queued_warning", mode === "insert" ? "resume_unconfirmed" : "queue_unconfirmed");
        finish("queued", mode === "insert" ? "resume_requested" : "queue_only");
      });
      timer = setTimeout(() => {
        finish("unknown", "queue_timeout");
        try { child.kill(); } catch {}
      }, queueTimeout);
    } catch {
      finish("unavailable", "cannot_start");
    }
  });

  if (mode === "insert" && queueResult.state === "queued") {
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
        return {
          ...queueResult,
          state: "queued",
          reason: "wake_deeplink_requested",
        };
      }
    }
  }

  return queueResult;
}
