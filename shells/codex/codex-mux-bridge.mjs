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
import { createConnection, createServer } from "node:net";
import { homedir } from "node:os";
import { basename, delimiter, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WINDOWS = process.platform === "win32";
const MAX_LINE_BYTES = 32 * 1024 * 1024;
const AUTH_TIMEOUT_MS = 5000;
const ORPHAN_EXO_TTL_MS = 60_000;
const DEFAULT_EXO_REQUEST_TIMEOUT_MS = 120_000;
const DEFAULT_POINTER_PROBE_TIMEOUT_MS = 500;
const MAX_ACTIVE_SESSIONS = 64;
const UUID_RE = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);
const EXO_ID_PREFIX = "exo_mux_";
const EXO_ID_PREFIX_BUF = Buffer.from(EXO_ID_PREFIX, "utf8");
const INIT_METHOD_BUF = Buffer.from('"initialize', "utf8");
const METHOD_FIELD_BUF = Buffer.from('"method"', "utf8");
const NEWLINE_BUF = Buffer.from("\n");
const NON_NULL_ID_HEAD_RE = /^\s*\{\s*(?:"jsonrpc"\s*:\s*"2\.0"\s*,\s*)?"id"\s*:\s*(?:-?\d|")/;
const TOP_METHOD_HEAD_RE = /^\s*\{\s*(?:"jsonrpc"\s*:\s*"2\.0"\s*,\s*)?(?:"id"\s*:\s*(?:-?\d+|"(?:[^"\\]|\\.)*")\s*,\s*)?"method"\s*:\s*"([^"]+)"/;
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

export function bridgeRegistryDir(exoHome = defaultExoHome()) {
  return join(exoHome, "runtime", "codex-bridges");
}

export function bridgeInstanceMetaPath(exoHome = defaultExoHome(), pid = process.pid) {
  return join(bridgeRegistryDir(exoHome), `bridge-${pid}.json`);
}

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function isDirectMain(metaUrl) {
  if (import.meta.main === true) return true;
  if (!process.argv[1]) return false;
  const selfPath = canonicalReal(fileURLToPath(metaUrl));
  const entryPath = canonicalReal(process.argv[1]);
  return Boolean(selfPath && entryPath && selfPath === entryPath);
}

function inferBridgeIdentity(argv, env = process.env, explicitRole, explicitKind) {
  const args = Array.isArray(argv) ? argv.map((x) => String(x ?? "")) : [];
  const hasDesktopMarkers = args.some((a) => (
    a === "--analytics-default-enabled"
    || a === "--plugin-mcp-launch-cwd"
    || a === "--mcp-launch-cwd"
    || a.startsWith("--analytics-client-name")
  ));
  const envRole = typeof env?.EXO_BRIDGE_ROLE === "string" ? env.EXO_BRIDGE_ROLE.trim().toLowerCase() : "";
  const envKind = typeof env?.EXO_BRIDGE_KIND === "string" ? env.EXO_BRIDGE_KIND.trim().toLowerCase() : "";
  const role = (typeof explicitRole === "string" && explicitRole.trim())
    || envRole
    || (hasDesktopMarkers ? "primary" : "instance");
  const kind = (typeof explicitKind === "string" && explicitKind.trim())
    || envKind
    || (hasDesktopMarkers ? "desktop" : "app-server");
  return { role, kind };
}

function parseBridgeMetaFile(filePath) {
  try {
    const raw = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || parsed.version !== 1) return null;
    const host = typeof parsed.host === "string" && parsed.host.trim() ? parsed.host.trim() : "127.0.0.1";
    if (!LOOPBACK_HOSTS.has(host)) return null;
    if (!Number.isInteger(parsed.pid) || parsed.pid <= 0) return null;
    if (!Number.isInteger(parsed.port) || parsed.port <= 0 || parsed.port > 65535) return null;
    if (typeof parsed.token !== "string" || parsed.token.length < 16) return null;
    return { ...parsed, host };
  } catch {
    return null;
  }
}

export function probeBridgeMeta(meta, timeoutMs = DEFAULT_POINTER_PROBE_TIMEOUT_MS, connectFn = createConnection) {
  return new Promise((resolveProbe) => {
    if (!meta || !Number.isInteger(meta.port) || meta.port <= 0 || typeof meta.token !== "string") {
      return resolveProbe(false);
    }
    const host = typeof meta.host === "string" && meta.host.trim() ? meta.host.trim() : "127.0.0.1";
    if (!LOOPBACK_HOSTS.has(host)) return resolveProbe(false);
    let settled = false;
    let buf = "";
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.destroy(); } catch {}
      resolveProbe(ok);
    };
    let socket;
    try {
      socket = connectFn({ host, port: meta.port });
    } catch {
      return resolveProbe(false);
    }
    const timer = setTimeout(() => finish(false), Math.max(80, Number(timeoutMs) || DEFAULT_POINTER_PROBE_TIMEOUT_MS));
    timer.unref?.();
    socket.once("connect", () => {
      try {
        socket.write(`${JSON.stringify({ type: "auth", token: meta.token })}\n`);
      } catch {
        finish(false);
      }
    });
    socket.setEncoding?.("utf8");
    socket.on("data", (chunk) => {
      buf += String(chunk);
      const nl = buf.indexOf("\n");
      if (nl === -1) return;
      try {
        const msg = JSON.parse(buf.slice(0, nl));
        finish(msg?.type === "auth_result" && msg?.ok === true);
      } catch {
        finish(false);
      }
    });
    socket.once("error", () => finish(false));
    socket.once("close", () => finish(false));
  });
}

function listSurvivingRegistryMetas(exoHome, { excludePid = null, excludeToken = "", pruneDead = true } = {}) {
  const dir = bridgeRegistryDir(exoHome);
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const alive = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/^bridge-\d+\.json$/i.test(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    const parsed = parseBridgeMetaFile(fullPath);
    if (!parsed) continue;
    if (excludePid !== null && parsed.pid === excludePid && (!excludeToken || parsed.token === excludeToken)) {
      continue;
    }
    if (!isPidAlive(parsed.pid)) {
      if (pruneDead) {
        try { unlinkSync(fullPath); } catch {}
      }
      continue;
    }
    alive.push({ ...parsed, metaFile: fullPath });
  }
  alive.sort((a, b) => {
    const aPrimary = a.role === "primary" || a.kind === "desktop" ? 0 : 1;
    const bPrimary = b.role === "primary" || b.kind === "desktop" ? 0 : 1;
    if (aPrimary !== bPrimary) return aPrimary - bPrimary;
    const aTs = Date.parse(a.startedAt || "") || Number.MAX_SAFE_INTEGER;
    const bTs = Date.parse(b.startedAt || "") || Number.MAX_SAFE_INTEGER;
    return aTs - bTs;
  });
  return alive;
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
 * O(N) byte-safe NDJSON chunk-queue line framer.
 * Scans only each newly arrived chunk for 0x0A (`\n`) without rescanning or
 * repeatedly copying buffered prefix chunks, preserving exact multi-byte UTF-8
 * boundaries and enforcing `MAX_LINE_BYTES`.
 */
export function createLineFramer(onLine, onOverflow) {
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
        if (pendingBytes + segLen + 1 > MAX_LINE_BYTES) {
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
        onLine(lineBuf);
      }
      if (start < piece.length) {
        const tailLen = piece.length - start;
        if (pendingBytes + tailLen > MAX_LINE_BYTES) {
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
    flush() {
      if (pendingBytes > 0) {
        let lineBuf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, pendingBytes);
        chunks = [];
        pendingBytes = 0;
        if (lineBuf.length > 0 && lineBuf[lineBuf.length - 1] === 0x0d) {
          lineBuf = lineBuf.subarray(0, lineBuf.length - 1);
        }
        if (lineBuf.length > 0) onLine(lineBuf);
      }
    },
  };
}

function startsWithNonNullId(lineBuf) {
  if (lineBuf.length < 7) return false;
  const head = lineBuf.subarray(0, Math.min(lineBuf.length, 128)).toString("latin1");
  return NON_NULL_ID_HEAD_RE.test(head);
}

function isNonInitHeadMethod(lineBuf) {
  if (lineBuf.length < 14) return false;
  const head = lineBuf.subarray(0, Math.min(lineBuf.length, 160)).toString("latin1");
  const m = TOP_METHOD_HEAD_RE.exec(head);
  return Boolean(m && m[1] !== "initialize" && m[1] !== "initialized");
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

function safeWriteLineBuf(stream, lineBuf) {
  if (!stream || stream.destroyed || stream.writableEnded) return false;
  try {
    stream.cork?.();
    stream.write(lineBuf);
    stream.write(NEWLINE_BUF);
    stream.uncork?.();
    return true;
  } catch {
    try { stream.uncork?.(); } catch {}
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

function isBridgeMetaOwned(metaFile, expectedPid, expectedToken) {
  const parsed = parseBridgeMetaFile(metaFile);
  return Boolean(parsed && parsed.pid === expectedPid && parsed.token === expectedToken);
}

function syncPromoteOrClearPrimaryPointer(exoHome, metaFile, expectedPid, expectedToken) {
  if (!isBridgeMetaOwned(metaFile, expectedPid, expectedToken)) return false;
  const survivors = listSurvivingRegistryMetas(exoHome, {
    excludePid: expectedPid,
    excludeToken: expectedToken,
    pruneDead: true,
  });
  if (survivors.length > 0) {
    const { metaFile: _mf, ...nextMeta } = survivors[0];
    try {
      writeBridgeMetaAtomic(metaFile, nextMeta);
      return true;
    } catch { /* fall through to unlink if promotion fails */ }
  }
  return removeBridgeMetaIfOwned(metaFile, expectedPid, expectedToken);
}

async function asyncPromoteOrClearPrimaryPointer(
  exoHome,
  metaFile,
  expectedPid,
  expectedToken,
  probeTimeoutMs = DEFAULT_POINTER_PROBE_TIMEOUT_MS,
) {
  if (!isBridgeMetaOwned(metaFile, expectedPid, expectedToken)) return false;
  const survivors = listSurvivingRegistryMetas(exoHome, {
    excludePid: expectedPid,
    excludeToken: expectedToken,
    pruneDead: true,
  });
  for (const cand of survivors) {
    if (await probeBridgeMeta(cand, probeTimeoutMs)) {
      if (!isBridgeMetaOwned(metaFile, expectedPid, expectedToken)) return false;
      const { metaFile: _mf, ...nextMeta } = cand;
      try {
        writeBridgeMetaAtomic(metaFile, nextMeta);
        return true;
      } catch {
        break;
      }
    }
  }
  return removeBridgeMetaIfOwned(metaFile, expectedPid, expectedToken);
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
  instancePid = process.pid,
  ppid = process.ppid,
  role,
  kind,
  activeSessionIds = [],
  exoRequestTimeoutMs = DEFAULT_EXO_REQUEST_TIMEOUT_MS,
  pointerProbeTimeoutMs = DEFAULT_POINTER_PROBE_TIMEOUT_MS,
} = {}) {
  const realBin = codexBin || resolveRealCodexBin({ env });
  const metaFile = bridgeMetaPath(exoHome);
  const registryDir = bridgeRegistryDir(exoHome);
  const instanceMetaFile = bridgeInstanceMetaPath(exoHome, instancePid);
  const identity = inferBridgeIdentity(argv, env, role, kind);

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
  let subscribedClientCount = 0;
  let metaRef = null;
  let sessionSyncTimer = null;
  const activeSessionSet = new Set();
  for (const sid of Array.isArray(activeSessionIds) ? activeSessionIds : []) {
    if (typeof sid === "string" && UUID_RE.test(sid.trim())) activeSessionSet.add(sid.trim());
  }
  const desktopInitIds = new Set();
  const waitingInitCallers = []; // { target: "desktop" | "exo", client?, origId }
  const pendingExoRequests = new Map(); // muxId -> { client, origId, method, timer, createdAt }
  const orphanedExoIds = new Map(); // muxId -> cleanup timer (blocks late replies from disconnected clients)
  const clients = new Set();
  let hostEndTimer = null;

  const persistActiveSessions = () => {
    if (closed || !metaRef) return;
    metaRef.activeSessionIds = [...activeSessionSet];
    try {
      writeBridgeMetaAtomic(instanceMetaFile, metaRef);
      if (isBridgeMetaOwned(metaFile, instancePid, token)) {
        writeBridgeMetaAtomic(metaFile, metaRef);
      }
    } catch { /* best-effort metadata refresh */ }
  };

  const trackActiveSession = (threadId) => {
    if (typeof threadId !== "string") return;
    const clean = threadId.trim();
    if (!UUID_RE.test(clean)) return;
    if (activeSessionSet.has(clean)) {
      // Refresh recency order without rewriting disk unnecessarily
      activeSessionSet.delete(clean);
      activeSessionSet.add(clean);
      return;
    }
    activeSessionSet.add(clean);
    while (activeSessionSet.size > MAX_ACTIVE_SESSIONS) {
      const oldest = activeSessionSet.values().next().value;
      activeSessionSet.delete(oldest);
    }
    if (metaRef && !sessionSyncTimer && !closed) {
      sessionSyncTimer = setTimeout(() => {
        sessionSyncTimer = null;
        persistActiveSessions();
      }, 250);
      sessionSyncTimer.unref?.();
    }
  };

  const setClientSubscribed = (client, next) => {
    const prev = Boolean(client.authenticated && client.subscribed);
    client.subscribed = Boolean(next);
    const curr = Boolean(client.authenticated && client.subscribed);
    if (prev !== curr) {
      subscribedClientCount += curr ? 1 : -1;
      if (subscribedClientCount < 0) subscribedClientCount = 0;
    }
  };

  const trackOrphanedExoId = (muxId) => {
    if (orphanedExoIds.has(muxId)) return;
    const t = setTimeout(() => {
      orphanedExoIds.delete(muxId);
    }, ORPHAN_EXO_TTL_MS);
    t.unref?.();
    orphanedExoIds.set(muxId, t);
  };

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

  // Forward a single line from codex.exe stdout with Zero-Parse Fast Paths
  const codexStdoutFramer = createLineFramer(
    (lineBuf) => {
      if (closed || lineBuf.length === 0) return;

      const hasExoInFlight = pendingExoRequests.size > 0 || orphanedExoIds.size > 0;
      const needDesktopInit = desktopInitIds.size > 0;
      const hasSubscribedClients = subscribedClientCount > 0;

      // Fast Path 1: No in-flight exo_mux_ requests, no pending Desktop initialize,
      // and no subscribed clients -> direct O(1) pass-through with zero decode/JSON.parse.
      if (!hasExoInFlight && !needDesktopInit && !hasSubscribedClients) {
        safeWriteLineBuf(hostOutput, lineBuf);
        return;
      }

      // Fast Path 2: No pending Desktop initialize and no subscribed clients,
      // and line does not contain `exo_mux_` -> cannot match any Exoskeleton request.
      if (!needDesktopInit && !hasSubscribedClients && lineBuf.indexOf(EXO_ID_PREFIX_BUF) === -1) {
        safeWriteLineBuf(hostOutput, lineBuf);
        return;
      }

      // Fast Path 3: Subscribed clients exist, no Desktop initialize pending, and line
      // cannot match an Exoskeleton response -> skip JSON.parse on responses/server requests
      // (which have a non-null `id` or lack `"method"`), forwarding byte-for-byte to Desktop.
      if (
        !needDesktopInit
        && hasSubscribedClients
        && (!hasExoInFlight || lineBuf.indexOf(EXO_ID_PREFIX_BUF) === -1)
        && (startsWithNonNullId(lineBuf) || lineBuf.indexOf(METHOD_FIELD_BUF) === -1)
      ) {
        safeWriteLineBuf(hostOutput, lineBuf);
        return;
      }

      const text = lineBuf.toString("utf8");
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        // Non-JSON diagnostic line on stdout: pass through transparently to Desktop
        safeWriteLineBuf(hostOutput, lineBuf);
        return;
      }

      if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
        safeWriteLineBuf(hostOutput, lineBuf);
        return;
      }

      const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined && msg.id !== null;
      const hasMethod = typeof msg.method === "string" && msg.method.length > 0;

      // Case 1: ServerRequest (both `id` and `method`) -> exclusively to Desktop
      if (hasId && hasMethod) {
        safeWriteLineBuf(hostOutput, lineBuf);
        return;
      }

      // Case 2: Notification (`method` without `id`) -> 100% to Desktop + mirror to subscribed Exoskeleton clients
      if (!hasId && hasMethod) {
        if (msg.params?.threadId) trackActiveSession(msg.params.threadId);
        safeWriteLineBuf(hostOutput, lineBuf);
        if (subscribedClientCount > 0) {
          for (const client of clients) {
            if (client.authenticated && client.subscribed) {
              safeWriteLineBuf(client.socket, lineBuf);
            }
          }
        }
        return;
      }

      // Case 3: Response (`id` without `method`)
      if (hasId && !hasMethod) {
        // Strictly isolate any Exoskeleton-prefixed response ID so it NEVER leaks to Desktop
        if (typeof msg.id === "string" && msg.id.startsWith(EXO_ID_PREFIX)) {
          const orphanTimer = orphanedExoIds.get(msg.id);
          if (orphanTimer) {
            clearTimeout(orphanTimer);
            orphanedExoIds.delete(msg.id);
          }
          const pending = pendingExoRequests.get(msg.id);
          if (pending) {
            if (pending.timer) clearTimeout(pending.timer);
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
            if (pending.client && !pending.client.closed) {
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
        safeWriteLineBuf(hostOutput, lineBuf);
        return;
      }

      // Fallback: unknown JSON shape -> pass through to Desktop
      safeWriteLineBuf(hostOutput, lineBuf);
    },
    () => { /* overflow guard */ },
  );

  if (child.stdout) {
    child.stdout.on("data", (chunk) => codexStdoutFramer.push(chunk));
  }

  // Forward Desktop stdin -> codex.exe stdin transparently (Zero-Parse Fast Path)
  const hostInputFramer = createLineFramer(
    (lineBuf) => {
      if (closed || lineBuf.length === 0) return;
      if (
        (codexInitialized && (isNonInitHeadMethod(lineBuf) || lineBuf.indexOf(INIT_METHOD_BUF) === -1))
        || lineBuf.indexOf(INIT_METHOD_BUF) === -1
      ) {
        safeWriteLineBuf(child.stdin, lineBuf);
        return;
      }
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
      safeWriteLineBuf(child.stdin, lineBuf);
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
          setClientSubscribed(client, Boolean(msg.subscribe));
          safeWriteJsonLine(socket, {
            type: "auth_result",
            ok: true,
            pid: instancePid,
            ppid,
            codexPid: child.pid ?? null,
            role: identity.role,
            kind: identity.kind,
            activeSessionIds: [...activeSessionSet],
            initialized: codexInitialized,
          });
          return;
        }

        // Bridge control frames
        if (typeof msg.type === "string" && !msg.method) {
          if (msg.type === "subscribe") {
            setClientSubscribed(client, true);
            safeWriteJsonLine(socket, { type: "subscribed", ok: true });
          } else if (msg.type === "unsubscribe") {
            setClientSubscribed(client, false);
            safeWriteJsonLine(socket, { type: "unsubscribed", ok: true });
          } else if (msg.type === "ping") {
            safeWriteJsonLine(socket, {
              type: "pong",
              ts: Date.now(),
              pid: instancePid,
              role: identity.role,
              kind: identity.kind,
              activeSessionIds: [...activeSessionSet],
            });
          }
          return;
        }

        // JSON-RPC frames from authenticated Exoskeleton client
        const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined && msg.id !== null;
        const hasMethod = typeof msg.method === "string" && msg.method.length > 0;
        if (!hasMethod) return;
        if (msg.params?.threadId) trackActiveSession(msg.params.threadId);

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
          const reqTimeout = Number(exoRequestTimeoutMs);
          let reqTimer = null;
          if (Number.isFinite(reqTimeout) && reqTimeout > 0) {
            reqTimer = setTimeout(() => {
              const timedOut = pendingExoRequests.get(muxId);
              if (!timedOut) return;
              pendingExoRequests.delete(muxId);
              trackOrphanedExoId(muxId);
              const errPayload = { code: -32000, message: "exo_request_timeout" };
              if (timedOut.method === "initialize") {
                flushWaitingInit(null, errPayload);
              }
              if (timedOut.client && !timedOut.client.closed) {
                safeWriteJsonLine(timedOut.client.socket, { id: timedOut.origId, error: errPayload });
              }
            }, reqTimeout);
            reqTimer.unref?.();
          }
          pendingExoRequests.set(muxId, {
            client,
            origId: msg.id,
            method: msg.method,
            timer: reqTimer,
            createdAt: Date.now(),
          });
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
      setClientSubscribed(client, false);
      client.closed = true;
      clearTimeout(authTimer);
      clients.delete(client);
      // Drop pending references for this client while keeping orphaned muxIds tracked
      // so late responses with EXO_ID_PREFIX are still strictly blocked from Desktop.
      for (const [muxId, pending] of pendingExoRequests) {
        if (pending.client === client) {
          if (pending.method === "initialize") {
            pending.client = null;
          } else {
            if (pending.timer) clearTimeout(pending.timer);
            pendingExoRequests.delete(muxId);
            trackOrphanedExoId(muxId);
          }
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
    pid: instancePid,
    ppid,
    codexPid: child.pid ?? null,
    host: bindHost,
    port,
    token,
    codexBin: realBin,
    role: identity.role,
    kind: identity.kind,
    activeSessionIds: [...activeSessionSet],
    startedAt: new Date().toISOString(),
  };
  metaRef = meta;

  // Always write this instance's dedicated registry file (`codex-bridges/bridge-<pid>.json`)
  writeBridgeMetaAtomic(instanceMetaFile, meta);

  // Backward-compatible primary pointer (`codex-bridge.json`):
  // NEVER overwrite a living, healthy primary desktop bridge!
  let shouldUpdatePrimaryPointer = true;
  const existingPrimary = parseBridgeMetaFile(metaFile);
  if (existingPrimary && isPidAlive(existingPrimary.pid)) {
    const existingHealthy = await probeBridgeMeta(existingPrimary, pointerProbeTimeoutMs);
    if (existingHealthy) {
      shouldUpdatePrimaryPointer = false;
    }
  }
  if (shouldUpdatePrimaryPointer) {
    writeBridgeMetaAtomic(metaFile, meta);
  }

  let exitResolve;
  const exitPromise = new Promise((res) => { exitResolve = res; });

  const shutdown = async (exitCode = 0) => {
    if (closed) return;
    closed = true;
    if (hostEndTimer) {
      clearTimeout(hostEndTimer);
      hostEndTimer = null;
    }
    if (sessionSyncTimer) {
      clearTimeout(sessionSyncTimer);
      sessionSyncTimer = null;
    }
    if (hostInput) {
      hostInput.off("data", onHostData);
      hostInput.off("end", onHostEnd);
    }
    waitingInitCallers.length = 0;
    for (const client of [...clients]) {
      setClientSubscribed(client, false);
      client.closed = true;
      try { client.socket.destroy(); } catch {}
    }
    clients.clear();
    subscribedClientCount = 0;
    for (const pending of pendingExoRequests.values()) {
      if (pending.timer) clearTimeout(pending.timer);
    }
    pendingExoRequests.clear();
    for (const timer of orphanedExoIds.values()) clearTimeout(timer);
    orphanedExoIds.clear();
    try { await new Promise((r) => server.close(() => r())); } catch {}
    // Always remove our own dedicated instance file; only clear/promote primary pointer if owned by us.
    removeBridgeMetaIfOwned(instanceMetaFile, instancePid, token);
    await asyncPromoteOrClearPrimaryPointer(exoHome, metaFile, instancePid, token, pointerProbeTimeoutMs);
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
    instanceMetaFile,
    registryDir,
    child,
    server,
    exitPromise,
    getPendingExoRequestCount: () => pendingExoRequests.size,
    close: () => shutdown(0),
    cleanupMeta: () => {
      removeBridgeMetaIfOwned(instanceMetaFile, instancePid, token);
      syncPromoteOrClearPrimaryPointer(exoHome, metaFile, instancePid, token);
    },
  };
}

// CLI entrypoint (Node 20/22+ compatible)
if (isDirectMain(import.meta.url)) {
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
