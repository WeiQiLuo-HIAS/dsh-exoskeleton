// Transparent Stdio JSON-RPC Multiplexing Bridge for Codex Desktop (`app-server`).
// Preserves 100% of official Desktop stdio/MCP/CUA capabilities while exposing an
// authenticated loopback NDJSON control channel for Exoskeleton real-time steer/interrupt/events.
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { basename, delimiter, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WINDOWS = process.platform === "win32";
const MAX_LINE_BYTES = 32 * 1024 * 1024;
const AUTH_TIMEOUT_MS = 5000;
const EXO_ID_PREFIX = "exo_mux_";
const LAUNCHER_BASENAME = "exo-codex-bridge.exe";

const GLOBAL_VALUE_FLAGS = new Set([
  "-c",
  "--config",
  "-p",
  "--profile",
  "-C",
  "--cd",
  "-m",
  "--model",
  "-a",
  "--ask-for-approval",
  "-s",
  "--sandbox",
  "--add-dir",
  "--color",
  "--output-schema",
  "--enable",
  "--disable",
]);

const APP_SERVER_VALUE_FLAGS = new Set([
  "--listen",
  "--ws-auth",
  "--ws-token-file",
  "--ws-shared-secret",
  "--analytics-client-name",
  "--analytics-client-version",
  "-c",
  "--config",
  "-p",
  "--profile",
  "-C",
  "--cd",
  "-m",
  "--model",
  "--enable",
  "--disable",
]);

const APP_SERVER_MULTI_VALUE_FLAGS = new Map([
  ["--plugin-mcp-launch-cwd", 3],
  ["--mcp-launch-cwd", 3],
]);

const APP_SERVER_SUBCOMMANDS = new Set([
  "proxy",
  "daemon",
  "generate-json-schema",
  "generate-ts",
  "help",
]);

const DEFAULT_BRIDGE_SCRIPT = fileURLToPath(import.meta.url);

export function defaultExoHome(env = process.env) {
  return (env.EXOSKELETON_HOME && env.EXOSKELETON_HOME.trim()) || join(homedir(), ".exoskeleton");
}

export function bridgeMetaPath(exoHome = defaultExoHome()) {
  return join(exoHome, "runtime", "codex-bridge.json");
}

function canonical(filePath) {
  if (typeof filePath !== "string" || !filePath.trim()) return "";
  const resolved = resolve(filePath.trim());
  return WINDOWS ? resolved.toLowerCase() : resolved;
}

function canonicalReal(filePath) {
  const base = canonical(filePath);
  if (!base) return "";
  try {
    const real = realpathSync(filePath);
    return WINDOWS ? real.toLowerCase() : real;
  } catch {
    return base;
  }
}

function isRegularFile(filePath) {
  try {
    return lstatSync(filePath).isFile();
  } catch {
    return false;
  }
}

function buildSelfSet(env, extraSelfPaths = []) {
  const selfSet = new Set();
  const add = (p) => {
    if (typeof p !== "string" || !p.trim()) return;
    selfSet.add(canonical(p));
    selfSet.add(canonicalReal(p));
  };
  add(DEFAULT_BRIDGE_SCRIPT);
  if (process.argv[1]) add(process.argv[1]);
  if (env?.EXO_CODEX_BRIDGE_LAUNCHER) add(env.EXO_CODEX_BRIDGE_LAUNCHER);
  for (const p of extraSelfPaths) add(p);
  return selfSet;
}

function isSelfCandidate(candidate, selfSet) {
  if (!candidate) return true;
  const c1 = canonical(candidate);
  const c2 = canonicalReal(candidate);
  if (selfSet.has(c1) || selfSet.has(c2)) return true;
  for (const name of [basename(c1).toLowerCase(), basename(c2).toLowerCase()]) {
    if (name === LAUNCHER_BASENAME || name === "codex-mux-bridge.mjs") return true;
  }
  return false;
}

/**
 * Discover the authentic official `codex.exe` binary while strictly refusing
 * any path that resolves back to this bridge or its launcher wrapper.
 */
export function resolveRealCodexBin({ env = process.env, selfPaths = [] } = {}) {
  const selfSet = buildSelfSet(env, selfPaths);

  // 1. Explicit override via EXO_REAL_CODEX_BIN
  const explicit = typeof env.EXO_REAL_CODEX_BIN === "string" ? env.EXO_REAL_CODEX_BIN.trim() : "";
  if (explicit) {
    if (!isAbsolute(explicit)) {
      throw new Error(`EXO_REAL_CODEX_BIN must be an absolute path: ${explicit}`);
    }
    if (isSelfCandidate(explicit, selfSet)) {
      throw new Error(`EXO_REAL_CODEX_BIN points to codex-mux-bridge itself: ${explicit}`);
    }
    if (!isRegularFile(explicit)) {
      throw new Error(`EXO_REAL_CODEX_BIN does not exist or is not a file: ${explicit}`);
    }
    return resolve(explicit);
  }

  const candidates = [];

  // 2. Priority on Windows: %LOCALAPPDATA%\OpenAI\Codex\bin\<latest>\codex.exe
  if (WINDOWS && typeof env.LOCALAPPDATA === "string" && isAbsolute(env.LOCALAPPDATA)) {
    const binRoot = join(env.LOCALAPPDATA, "OpenAI", "Codex", "bin");
    try {
      const entries = readdirSync(binRoot, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith("."))
        .map((e) => {
          const full = join(binRoot, e.name, "codex.exe");
          try {
            const st = lstatSync(full);
            return st.isFile() ? { path: full, mtimeMs: st.mtimeMs } : null;
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const item of entries) candidates.push(item.path);
    } catch { /* ignore */ }
  }

  // 3. Fallback: WindowsApps packaged Codex resources & plugin app-server cache
  if (WINDOWS) {
    const progFiles = env.ProgramFiles || "C:\\Program Files";
    const winApps = join(progFiles, "WindowsApps");
    try {
      const pkgDirs = readdirSync(winApps, { withFileTypes: true })
        .filter((e) => e.isDirectory() && /^OpenAI\.Codex_/i.test(e.name))
        .map((e) => join(winApps, e.name, "app", "resources", "codex.exe"));
      for (const p of pkgDirs) candidates.push(p);
    } catch { /* WindowsApps may not be listable without elevation */ }

    const userHome = env.USERPROFILE || homedir();
    if (userHome && isAbsolute(userHome)) {
      candidates.push(join(userHome, ".codex", "plugins", ".plugin-appserver", "codex.exe"));
    }
  }

  // 4. Fallback: search PATH entries (strictly skipping bridge/launcher)
  const exeName = WINDOWS ? "codex.exe" : "codex";
  const pathVal = env.PATH || env.Path || "";
  for (const rawDir of pathVal.split(delimiter)) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, "$1");
    if (!dir || !isAbsolute(dir)) continue;
    candidates.push(join(dir, exeName));
  }

  const tried = new Set();
  for (const cand of candidates) {
    const norm = canonical(cand);
    if (!norm || tried.has(norm)) continue;
    tried.add(norm);
    if (isSelfCandidate(cand, selfSet)) continue;
    if (isRegularFile(cand)) return resolve(cand);
  }

  throw new Error("real_codex_not_found");
}

/**
 * Enable transparent JSON-RPC multiplexing ONLY when `argv` invokes `app-server`
 * over stdio (default or explicit `--listen stdio` / `--listen stdio://`).
 * All other subcommands (`exec-server`, `queue`, `doctor`, `git-credential`,
 * `--version`, `app-server proxy`, `app-server daemon`, `--listen ws://...`) pass through raw.
 */
export function shouldEnableMux(argv) {
  if (!Array.isArray(argv) || argv.length === 0) return false;

  let appServerIndex = -1;
  for (let i = 0; i < argv.length; i++) {
    const token = String(argv[i] ?? "");
    if (token === "--") break;
    if (token === "-h" || token === "--help" || token === "-V" || token === "--version") {
      return false;
    }
    if (token.startsWith("-")) {
      if (GLOBAL_VALUE_FLAGS.has(token) && !token.includes("=")) {
        i += 1;
      }
      continue;
    }
    // First positional token is the subcommand
    if (token === "app-server") {
      appServerIndex = i;
    }
    break;
  }

  if (appServerIndex === -1) return false;

  let listenValue = null;
  for (let i = appServerIndex + 1; i < argv.length; i++) {
    const token = String(argv[i] ?? "");
    if (token === "--") break;
    if (token === "-h" || token === "--help" || token === "-V" || token === "--version") {
      return false;
    }
    if (token === "--listen") {
      listenValue = i + 1 < argv.length ? String(argv[i + 1] ?? "") : "";
      i += 1;
      continue;
    }
    if (token.startsWith("--listen=")) {
      listenValue = token.slice("--listen=".length);
      continue;
    }
    if (APP_SERVER_MULTI_VALUE_FLAGS.has(token)) {
      i += APP_SERVER_MULTI_VALUE_FLAGS.get(token);
      continue;
    }
    if (token.startsWith("-")) {
      if (APP_SERVER_VALUE_FLAGS.has(token) && !token.includes("=")) {
        i += 1;
      }
      continue;
    }
    // Positional token after `app-server` (e.g., `proxy`, `daemon`, `generate-json-schema`)
    if (APP_SERVER_SUBCOMMANDS.has(token)) {
      return false;
    }
  }

  if (listenValue !== null) {
    const norm = listenValue.trim().toLowerCase();
    if (norm !== "stdio" && norm !== "stdio://") {
      return false;
    }
  }

  return true;
}

/**
 * Byte-safe NDJSON line framer. Splits strictly on 0x0A (`\n`) at the Buffer level
 * so multi-byte UTF-8 sequences split across chunks are never corrupted.
 */
export function createLineFramer(onLine, onOverflow) {
  let buf = Buffer.alloc(0);
  return {
    push(chunk) {
      const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      if (piece.length === 0) return;
      buf = buf.length === 0 ? piece : Buffer.concat([buf, piece]);
      if (buf.length > MAX_LINE_BYTES) {
        buf = Buffer.alloc(0);
        onOverflow?.();
        return;
      }
      let offset = 0;
      let nl;
      while ((nl = buf.indexOf(0x0a, offset)) !== -1) {
        let end = nl;
        if (end > offset && buf[end - 1] === 0x0d) end -= 1;
        const lineBuf = buf.subarray(offset, end);
        offset = nl + 1;
        onLine(lineBuf);
      }
      if (offset > 0) {
        buf = offset < buf.length ? Buffer.from(buf.subarray(offset)) : Buffer.alloc(0);
      }
    },
    flush() {
      if (buf.length > 0) {
        let end = buf.length;
        if (buf[end - 1] === 0x0d) end -= 1;
        const lineBuf = buf.subarray(0, end);
        buf = Buffer.alloc(0);
        if (lineBuf.length > 0) onLine(lineBuf);
      }
    },
  };
}

function safeWrite(stream, data) {
  if (!stream || stream.destroyed || stream.writableEnded) return false;
  try {
    stream.write(data);
    return true;
  } catch {
    return false;
  }
}

function safeWriteJsonLine(stream, obj) {
  return safeWrite(stream, `${JSON.stringify(obj)}\n`);
}

function constantTimeTokenMatch(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string") return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

function writeBridgeMetaAtomic(metaFile, meta) {
  const dir = resolve(metaFile, "..");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${metaFile}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(tmp, JSON.stringify(meta, null, 2), { encoding: "utf8", mode: 0o600, flag: "wx" });
  try {
    renameSync(tmp, metaFile);
  } catch (err) {
    try { unlinkSync(tmp); } catch {}
    throw err;
  }
}

function removeBridgeMetaIfOwned(metaFile, expectedPid, expectedToken) {
  try {
    const raw = readFileSync(metaFile, "utf8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(raw);
    if (parsed?.pid === expectedPid && parsed?.token === expectedToken) {
      unlinkSync(metaFile);
      return true;
    }
  } catch { /* already removed or unreadable */ }
  return false;
}

/**
 * Pass-through execution for non-mux Codex CLI subcommands.
 */
export function runPassthrough(codexBin, argv, { spawnFn = spawn, env = process.env } = {}) {
  return new Promise((resolveExit, rejectExit) => {
    const child = spawnFn(codexBin, argv, {
      stdio: "inherit",
      shell: false,
      env,
      windowsHide: true,
    });
    child.once("error", rejectExit);
    child.once("exit", (code, signal) => {
      if (typeof code === "number") resolveExit(code);
      else if (signal) resolveExit(128);
      else resolveExit(1);
    });
  });
}

/**
 * Start the transparent Stdio JSON-RPC Multiplexing Bridge.
 */
export async function startCodexMuxBridge({
  codexBin,
  argv = ["app-server"],
  exoHome = defaultExoHome(),
  env = process.env,
  spawnFn = spawn,
  hostInput = process.stdin,
  hostOutput = process.stdout,
  hostError = process.stderr,
  bindHost = "127.0.0.1",
  bindPort = 0,
  token = randomBytes(32).toString("hex"),
} = {}) {
  const realBin = codexBin || resolveRealCodexBin({ env });
  const metaFile = bridgeMetaPath(exoHome);

  // Strip recursion helper from child env if desired, keep everything Desktop passed intact
  const childEnv = { ...env };
  const child = spawnFn(realBin, argv, {
    stdio: ["pipe", "pipe", "pipe"],
    shell: false,
    env: childEnv,
    windowsHide: true,
  });

  if (child.stderr && hostError) {
    child.stderr.on("data", (chunk) => safeWrite(hostError, chunk));
  }

  let closed = false;
  let muxSeq = 0;
  let cachedInitResult = null;
  let codexInitialized = false;
  let initInFlight = false;
  const desktopInitIds = new Set();
  const waitingInitCallers = []; // { target: "desktop" | "exo", client?, origId }
  const pendingExoRequests = new Map(); // muxId -> { client, origId, method }
  const clients = new Set();
  let hostEndTimer = null;

  const flushWaitingInit = (result, error) => {
    initInFlight = false;
    while (waitingInitCallers.length > 0) {
      const waiter = waitingInitCallers.shift();
      const payload = error ? { id: waiter.origId, error } : { id: waiter.origId, result };
      if (waiter.target === "desktop") {
        safeWriteJsonLine(hostOutput, payload);
      } else if (waiter.client && !waiter.client.closed) {
        safeWriteJsonLine(waiter.client.socket, payload);
      }
    }
  };

  // Forward a single line from codex.exe stdout
  const codexStdoutFramer = createLineFramer(
    (lineBuf) => {
      if (closed || lineBuf.length === 0) return;
      const text = lineBuf.toString("utf8");
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        // Non-JSON diagnostic line on stdout: pass through transparently to Desktop
        safeWrite(hostOutput, Buffer.concat([lineBuf, Buffer.from("\n")]));
        return;
      }

      if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
        safeWrite(hostOutput, Buffer.concat([lineBuf, Buffer.from("\n")]));
        return;
      }

      const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined && msg.id !== null;
      const hasMethod = typeof msg.method === "string" && msg.method.length > 0;

      // Case 1: ServerRequest (both `id` and `method`) -> exclusively to Desktop
      if (hasId && hasMethod) {
        safeWrite(hostOutput, Buffer.concat([lineBuf, Buffer.from("\n")]));
        return;
      }

      // Case 2: Notification (`method` without `id`) -> 100% to Desktop + mirror to subscribed Exoskeleton clients
      if (!hasId && hasMethod) {
        const rawLine = Buffer.concat([lineBuf, Buffer.from("\n")]);
        safeWrite(hostOutput, rawLine);
        for (const client of clients) {
          if (client.authenticated && client.subscribed) {
            safeWrite(client.socket, rawLine);
          }
        }
        return;
      }

      // Case 3: Response (`id` without `method`)
      if (hasId && !hasMethod) {
        // Strictly isolate any Exoskeleton-prefixed response ID so it NEVER leaks to Desktop
        if (typeof msg.id === "string" && msg.id.startsWith(EXO_ID_PREFIX)) {
          const pending = pendingExoRequests.get(msg.id);
          if (pending) {
            pendingExoRequests.delete(msg.id);
            if (pending.method === "initialize") {
              if (!msg.error && msg.result !== undefined) {
                cachedInitResult = msg.result;
                codexInitialized = true;
                flushWaitingInit(msg.result, null);
              } else {
                flushWaitingInit(null, msg.error || { code: -32603, message: "initialize_failed" });
              }
            }
            if (!pending.client.closed) {
              safeWriteJsonLine(pending.client.socket, { ...msg, id: pending.origId });
            }
          }
          return;
        }

        // Desktop response: snoop initialize result (read-only cache), forward byte-for-byte to Desktop
        const idKey = JSON.stringify(msg.id);
        if (desktopInitIds.has(idKey)) {
          desktopInitIds.delete(idKey);
          if (!msg.error && msg.result !== undefined) {
            cachedInitResult = msg.result;
            codexInitialized = true;
            flushWaitingInit(msg.result, null);
          } else {
            flushWaitingInit(null, msg.error || { code: -32603, message: "initialize_failed" });
          }
        }
        safeWrite(hostOutput, Buffer.concat([lineBuf, Buffer.from("\n")]));
        return;
      }

      // Fallback: unknown JSON shape -> pass through to Desktop
      safeWrite(hostOutput, Buffer.concat([lineBuf, Buffer.from("\n")]));
    },
    () => { /* overflow guard */ },
  );

  if (child.stdout) {
    child.stdout.on("data", (chunk) => codexStdoutFramer.push(chunk));
  }

  // Forward Desktop stdin -> codex.exe stdin transparently (preserving raw IDs and UTF-8)
  const hostInputFramer = createLineFramer(
    (lineBuf) => {
      if (closed || lineBuf.length === 0) return;
      const text = lineBuf.toString("utf8");
      try {
        const msg = JSON.parse(text);
        if (msg && typeof msg === "object" && !Array.isArray(msg)) {
          const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined && msg.id !== null;
          if (msg.method === "initialize" && hasId) {
            if (cachedInitResult !== null) {
              safeWriteJsonLine(hostOutput, { id: msg.id, result: cachedInitResult });
              return;
            }
            if (initInFlight) {
              waitingInitCallers.push({ target: "desktop", origId: msg.id });
              return;
            }
            initInFlight = true;
            desktopInitIds.add(JSON.stringify(msg.id));
          } else if (msg.method === "initialized" && !hasId) {
            if (codexInitialized) return;
            codexInitialized = true;
          }
        }
      } catch { /* pass through raw even if malformed */ }
      safeWrite(child.stdin, Buffer.concat([lineBuf, Buffer.from("\n")]));
    },
    () => { /* overflow guard */ },
  );

  const onHostData = (chunk) => hostInputFramer.push(chunk);
  const onHostEnd = () => {
    hostInputFramer.flush();
    // When Desktop closes its stdio pipe, wind down child & bridge cleanly
    try { child.stdin?.end?.(); } catch {}
    if (!closed && !hostEndTimer) {
      hostEndTimer = setTimeout(() => {
        if (!closed) void shutdown(0);
      }, 3000);
      hostEndTimer.unref?.();
    }
  };

  if (hostInput) {
    hostInput.on("data", onHostData);
    hostInput.once("end", onHostEnd);
    hostInput.once("error", () => {});
  }

  // Local loopback TCP NDJSON server for Exoskeleton clients
  const server = createServer((socket) => {
    socket.setNoDelay(true);
    const client = {
      socket,
      authenticated: false,
      subscribed: false,
      closed: false,
    };
    clients.add(client);

    const authTimer = setTimeout(() => {
      if (!client.authenticated && !client.closed) {
        safeWriteJsonLine(socket, { type: "auth_result", ok: false, error: "auth_timeout" });
        socket.destroy();
      }
    }, AUTH_TIMEOUT_MS);
    authTimer.unref?.();

    const framer = createLineFramer(
      (lineBuf) => {
        if (closed || client.closed || lineBuf.length === 0) return;
        let msg;
        try {
          msg = JSON.parse(lineBuf.toString("utf8"));
        } catch {
          if (!client.authenticated) {
            safeWriteJsonLine(socket, { type: "auth_result", ok: false, error: "invalid_json" });
            socket.destroy();
          }
          return;
        }
        if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
          if (!client.authenticated) {
            safeWriteJsonLine(socket, { type: "auth_result", ok: false, error: "invalid_frame" });
            socket.destroy();
          }
          return;
        }

        // First frame must be auth
        if (!client.authenticated) {
          if (msg.type !== "auth" || !constantTimeTokenMatch(msg.token, token)) {
            safeWriteJsonLine(socket, { type: "auth_result", ok: false, error: "unauthorized" });
            socket.destroy();
            return;
          }
          clearTimeout(authTimer);
          client.authenticated = true;
          client.subscribed = Boolean(msg.subscribe);
          safeWriteJsonLine(socket, {
            type: "auth_result",
            ok: true,
            pid: process.pid,
            codexPid: child.pid ?? null,
            initialized: codexInitialized,
          });
          return;
        }

        // Bridge control frames
        if (typeof msg.type === "string" && !msg.method) {
          if (msg.type === "subscribe") {
            client.subscribed = true;
            safeWriteJsonLine(socket, { type: "subscribed", ok: true });
          } else if (msg.type === "unsubscribe") {
            client.subscribed = false;
            safeWriteJsonLine(socket, { type: "unsubscribed", ok: true });
          } else if (msg.type === "ping") {
            safeWriteJsonLine(socket, { type: "pong", ts: Date.now() });
          }
          return;
        }

        // JSON-RPC frames from authenticated Exoskeleton client
        const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined && msg.id !== null;
        const hasMethod = typeof msg.method === "string" && msg.method.length > 0;
        if (!hasMethod) return;

        // Deduplicate `initialize` / `initialized` when app-server is already initialized or initializing
        if (msg.method === "initialize" && hasId) {
          if (cachedInitResult !== null) {
            safeWriteJsonLine(socket, { id: msg.id, result: cachedInitResult });
            return;
          }
          if (initInFlight) {
            waitingInitCallers.push({ target: "exo", client, origId: msg.id });
            return;
          }
          initInFlight = true;
        }
        if (msg.method === "initialized" && !hasId) {
          if (codexInitialized) return;
          codexInitialized = true;
          safeWriteJsonLine(child.stdin, msg);
          return;
        }

        if (hasId) {
          const muxId = `${EXO_ID_PREFIX}${++muxSeq}`;
          pendingExoRequests.set(muxId, { client, origId: msg.id, method: msg.method });
          safeWriteJsonLine(child.stdin, { ...msg, id: muxId });
        } else {
          // Notification from Exoskeleton client
          safeWriteJsonLine(child.stdin, msg);
        }
      },
      () => {
        socket.destroy();
      },
    );

    socket.on("data", (chunk) => framer.push(chunk));
    const cleanupClient = () => {
      if (client.closed) return;
      client.closed = true;
      clearTimeout(authTimer);
      clients.delete(client);
      // Drop pending references for this client (responses with EXO_ID_PREFIX are still blocked from Desktop)
      for (const [muxId, pending] of pendingExoRequests) {
        if (pending.client === client) {
          pendingExoRequests.delete(muxId);
        }
      }
    };
    socket.once("close", cleanupClient);
    socket.once("error", cleanupClient);
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(bindPort, bindHost, () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : bindPort;
  const meta = {
    version: 1,
    pid: process.pid,
    codexPid: child.pid ?? null,
    host: bindHost,
    port,
    token,
    codexBin: realBin,
    startedAt: new Date().toISOString(),
  };

  writeBridgeMetaAtomic(metaFile, meta);

  let exitResolve;
  const exitPromise = new Promise((res) => { exitResolve = res; });

  const shutdown = async (exitCode = 0) => {
    if (closed) return;
    closed = true;
    if (hostEndTimer) {
      clearTimeout(hostEndTimer);
      hostEndTimer = null;
    }
    if (hostInput) {
      hostInput.off("data", onHostData);
      hostInput.off("end", onHostEnd);
    }
    waitingInitCallers.length = 0;
    for (const client of [...clients]) {
      client.closed = true;
      try { client.socket.destroy(); } catch {}
    }
    clients.clear();
    pendingExoRequests.clear();
    try { await new Promise((r) => server.close(() => r())); } catch {}
    removeBridgeMetaIfOwned(metaFile, process.pid, token);
    try { child.stdin?.end?.(); } catch {}
    if (child.exitCode === null && child.signalCode === null) {
      try { child.kill(); } catch {}
    }
    exitResolve(exitCode);
  };

  child.once("error", () => { void shutdown(1); });
  child.once("close", (code, signal) => {
    codexStdoutFramer.flush();
    const finalCode = typeof code === "number" ? code : (signal ? 128 : 0);
    void shutdown(finalCode);
  });
  child.stdin?.once?.("error", () => {});

  return {
    meta,
    metaFile,
    child,
    server,
    exitPromise,
    close: () => shutdown(0),
    cleanupMeta: () => removeBridgeMetaIfOwned(metaFile, process.pid, token),
  };
}

// CLI entrypoint
if (import.meta.main) {
  const args = process.argv.slice(2);
  let realBin;
  try {
    realBin = resolveRealCodexBin({ env: process.env });
  } catch (err) {
    process.stderr.write(`[exo-codex-bridge] ${err?.message || err}\n`);
    process.exit(1);
  }

  if (!shouldEnableMux(args)) {
    runPassthrough(realBin, args)
      .then((code) => process.exit(code))
      .catch((err) => {
        process.stderr.write(`[exo-codex-bridge] passthrough failed: ${err?.message || err}\n`);
        process.exit(1);
      });
  } else {
    let bridge = null;
    const onExitSync = () => {
      try { bridge?.cleanupMeta(); } catch {}
    };
    process.once("exit", onExitSync);

    const onSignal = () => {
      if (bridge) {
        bridge.close().finally(() => process.exit(0));
      } else {
        process.exit(0);
      }
    };
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);

    startCodexMuxBridge({
      codexBin: realBin,
      argv: args,
      exoHome: defaultExoHome(process.env),
    })
      .then((instance) => {
        bridge = instance;
        return instance.exitPromise;
      })
      .then((code) => {
        process.off("exit", onExitSync);
        process.off("SIGINT", onSignal);
        process.off("SIGTERM", onSignal);
        process.exit(code);
      })
      .catch((err) => {
        onExitSync();
        process.stderr.write(`[exo-codex-bridge] failed to start mux bridge: ${err?.message || err}\n`);
        process.exit(1);
      });
  }
}
