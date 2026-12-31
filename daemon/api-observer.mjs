/**
 * Standalone OpenAI / OpenAI-Compatible API Observer (`daemon/api-observer.mjs`).
 *
 * Launches real local `codex.exe app-server` instances inside strictly isolated
 * per-profile `CODEX_HOME` directories (`<exoHome>/api-profiles/<id>/codex-home`),
 * never touching `~/.codex` and never placing `CODEX_HOME` in `%TEMP%`.
 *
 * Security invariants:
 *  - Plaintext `apiKey` is persisted ONLY in `<exoHome>/api-profiles/<id>/secret.json`
 *    (mode 0o600) and `<exoHome>/api-profiles/<id>/codex-home/auth.json` (mode 0o600).
 *  - Never returned in HTTP responses, `profiles.json`, `sessions.json`, logs, or room messages.
 */
import { spawn as defaultSpawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { atomicWriteJson, readJsonSafe } from "../core/shared-fs.mjs";
import { readJsonBody as readJsonBodyDefault, sendJson as sendJsonDefault } from "../core/shared-http.mjs";
import { keyOf } from "./project-room-feed.mjs";

export const API_OBSERVER_HOST_ID = "api-observer";
export const API_OBSERVER_HOST_NAME = "API 观察员";

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_MODEL = "gpt-5.4-mini";
const DEFAULT_WIRE_API = "responses";
const DEFAULT_SANDBOX = "read-only";
const ALLOWED_WIRE_APIS = new Set(["responses", "chat"]);
const ALLOWED_SANDBOXES = new Set(["read-only", "workspace-write"]);
const PROFILE_ID_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/i;
const SESSION_ID_RE = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_RPC_TIMEOUT_MS = 30_000;
const DEFAULT_TURN_TIMEOUT_MS = 180_000;
const DEFAULT_TEST_TIMEOUT_MS = 10_000;
const MAX_HISTORY_MESSAGES = 400;
const MAX_PREVIEW_CHARS = 80;

const SAFE_BASE_ENV_KEYS_WIN = [
  "SystemRoot",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "ComSpec",
  "PATHEXT",
  "PATH",
  "Path",
  "TEMP",
  "TMP",
  "LOCALAPPDATA",
  "APPDATA",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "PROGRAMFILES",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "CommonProgramFiles",
  "OS",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
];

const SAFE_BASE_ENV_KEYS_POSIX = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LC_ALL",
  "TMPDIR",
  "TERM",
];

const PROXY_AND_TLS_ENV_KEYS = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "all_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
];

function cleanStr(val, max = 300) {
  const s = typeof val === "string" ? val.trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function previewText(raw, max = MAX_PREVIEW_CHARS) {
  if (typeof raw !== "string") return "";
  const flat = raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  if (!flat) return "";
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

export function maskApiKey(rawKey) {
  const key = typeof rawKey === "string" ? rawKey.trim() : "";
  if (!key) return "";
  if (key.length <= 4) return "****";
  if (key.length < 10) return `***${key.slice(-2)}`;
  const prefix = key.startsWith("sk-") ? "sk-" : key.slice(0, 3);
  return `${prefix}...${key.slice(-4)}`;
}

function sanitizeSecrets(rawText, secrets) {
  let out = typeof rawText === "string" ? rawText : String(rawText ?? "");
  if (!out || !secrets) return out;
  for (const secret of secrets) {
    if (typeof secret !== "string" || secret.length < 6) continue;
    if (out.includes(secret)) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  return out;
}

function escapeTomlString(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"');
}

function normalizeBaseUrl(raw) {
  const candidate = typeof raw === "string" && raw.trim() ? raw.trim() : DEFAULT_BASE_URL;
  if (/[\x00-\x1f\x7f]/.test(candidate) || candidate.length > 500) {
    return { ok: false, error: "baseUrl 包含非法字符或过长" };
  }
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: "baseUrl 不是有效的 URL，请输入 http:// 或 https:// 地址" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "baseUrl 仅支持 https:// 或 http:// 协议" };
  }
  const normalized = candidate.replace(/\/+$/, "");
  return { ok: true, value: normalized };
}

function isLoopbackUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return h === "127.0.0.1" || h === "localhost" || h === "::1";
  } catch {
    return false;
  }
}

function writePrivateFile(filePath, content) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    writeFileSync(tmpPath, content, { encoding: "utf8", mode: 0o600 });
    try {
      renameSync(tmpPath, filePath);
    } catch {
      writeFileSync(filePath, content, { encoding: "utf8", mode: 0o600 });
    }
    try { chmodSync(filePath, 0o600); } catch { /* Windows best-effort */ }
  } finally {
    try { rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
  }
}

function isRegularFile(p) {
  try {
    return Boolean(p && existsSync(p) && statSync(p).isFile());
  } catch {
    return false;
  }
}

/**
 * Detect local `codex.exe` binary in strict priority order:
 *   1. explicit `codexBin`
 *   2. `%LOCALAPPDATA%\OpenAI\Codex\bin\*\codex.exe` (newest mtime first)
 *   3. `~/.codex/plugins/.plugin-appserver/codex.exe` (or `codex` on POSIX)
 *   4. `codex.exe` / `codex` in `PATH`
 */
export function detectCodexBinary(explicitBin = "") {
  const explicit = typeof explicitBin === "string" ? explicitBin.trim() : "";
  if (explicit) {
    if (isRegularFile(explicit)) return resolve(explicit);
    return "";
  }

  const localAppData = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
  const binRoot = join(localAppData, "OpenAI", "Codex", "bin");
  if (existsSync(binRoot)) {
    try {
      const entries = readdirSync(binRoot, { withFileTypes: true });
      const candidates = [];
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        const exePath = join(binRoot, ent.name, "codex.exe");
        if (!isRegularFile(exePath)) continue;
        let mtimeMs = 0;
        try { mtimeMs = statSync(exePath).mtimeMs || 0; } catch {}
        candidates.push({ exePath, name: ent.name, mtimeMs });
      }
      candidates.sort((a, b) => (b.mtimeMs - a.mtimeMs) || b.name.localeCompare(a.name));
      if (candidates.length > 0) return candidates[0].exePath;
    } catch { /* ignore unreadable dir */ }
  }

  const pluginAppServerDir = join(homedir(), ".codex", "plugins", ".plugin-appserver");
  for (const name of process.platform === "win32" ? ["codex.exe", "codex"] : ["codex", "codex.exe"]) {
    const p = join(pluginAppServerDir, name);
    if (isRegularFile(p)) return p;
  }

  const rawPath = process.env.PATH || process.env.Path || "";
  if (rawPath) {
    const dirs = rawPath.split(delimiter).map((d) => d.trim()).filter(Boolean);
    const names = process.platform === "win32" ? ["codex.exe", "codex.cmd", "codex"] : ["codex", "codex.exe"];
    for (const dir of dirs) {
      for (const name of names) {
        const candidate = join(dir, name);
        if (isRegularFile(candidate)) return candidate;
      }
    }
  }
  return "";
}

function buildCodexConfigToml({ model, baseUrl, wireApi }) {
  const safeWire = ALLOWED_WIRE_APIS.has(wireApi) ? wireApi : DEFAULT_WIRE_API;
  return [
    `model = "${escapeTomlString(model)}"`,
    `model_provider = "openai_custom"`,
    `check_for_update_on_startup = false`,
    `[analytics]`,
    `enabled = false`,
    `[model_providers.openai_custom]`,
    `name = "OpenAI Compatible"`,
    `base_url = "${escapeTomlString(baseUrl)}"`,
    `env_key = "OPENAI_API_KEY"`,
    `wire_api = "${safeWire}"`,
  ].join("\n") + "\n";
}

function buildSafeChildEnv({ codexHome, apiKey, baseUrl }) {
  const keys = process.platform === "win32" ? SAFE_BASE_ENV_KEYS_WIN : SAFE_BASE_ENV_KEYS_POSIX;
  const env = {};
  for (const k of keys) {
    if (typeof process.env[k] === "string" && process.env[k] !== "") {
      env[k] = process.env[k];
    }
  }
  if (!isLoopbackUrl(baseUrl)) {
    for (const k of PROXY_AND_TLS_ENV_KEYS) {
      if (typeof process.env[k] === "string" && process.env[k] !== "") {
        env[k] = process.env[k];
      }
    }
  } else {
    env.NO_PROXY = "127.0.0.1,localhost,::1";
    env.no_proxy = "127.0.0.1,localhost,::1";
  }
  env.CODEX_HOME = codexHome;
  env.OPENAI_API_KEY = apiKey;
  return env;
}

function extractItemText(item) {
  if (!item || typeof item !== "object") return "";
  if (typeof item.text === "string" && item.text.trim()) return item.text;
  if (Array.isArray(item.content)) {
    const parts = [];
    for (const part of item.content) {
      if (!part) continue;
      if (typeof part === "string" && part) parts.push(part);
      else if (typeof part.text === "string" && part.text) parts.push(part.text);
      else if (typeof part.output_text === "string" && part.output_text) parts.push(part.output_text);
    }
    const joined = parts.join("");
    if (joined.trim()) return joined;
  }
  return "";
}

function isAgentMessageItem(item) {
  if (!item || typeof item !== "object") return false;
  const t = String(item.type || "").toLowerCase();
  return t === "agentmessage" || t === "agent_message" || (t === "message" && item.role === "assistant");
}

function createCodexAppServerClient({
  codexBin,
  spawnArgsPrefix = [],
  workspaceDir,
  codexHome,
  apiKey,
  baseUrl,
  spawnFn = defaultSpawn,
  rpcTimeoutMs = DEFAULT_RPC_TIMEOUT_MS,
  redact = (s) => s,
}) {
  const args = [
    ...(Array.isArray(spawnArgsPrefix) ? spawnArgsPrefix : []),
    "app-server",
    "--listen",
    "stdio://",
    "--forced-login-method",
    "api",
  ];
  const env = buildSafeChildEnv({ codexHome, apiKey, baseUrl });
  const child = spawnFn(codexBin, args, {
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    cwd: workspaceDir,
    env,
  });

  let closed = false;
  let nextRpcId = 1;
  let stdoutBuf = "";
  let stderrTail = "";
  const pendingRpc = new Map();
  const notificationListeners = new Set();

  const rejectAllPending = (err) => {
    for (const [id, entry] of pendingRpc.entries()) {
      clearTimeout(entry.timer);
      pendingRpc.delete(id);
      entry.reject(err);
    }
  };

  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk) => {
    stderrTail = `${stderrTail}${chunk}`.slice(-2000);
  });

  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk) => {
    stdoutBuf += chunk;
    let idx;
    while ((idx = stdoutBuf.indexOf("\n")) >= 0) {
      const line = stdoutBuf.slice(0, idx).trim();
      stdoutBuf = stdoutBuf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg && Object.hasOwn(msg, "id") && msg.id !== null && msg.id !== undefined && !msg.method) {
        const entry = pendingRpc.get(msg.id);
        if (entry) {
          clearTimeout(entry.timer);
          pendingRpc.delete(msg.id);
          if (msg.error) {
            const errMsg = redact(msg.error?.message || JSON.stringify(msg.error));
            entry.reject(new Error(`codex app-server RPC 错误: ${errMsg}`));
          } else {
            entry.resolve(msg.result);
          }
        }
        continue;
      }
      if (msg && typeof msg.method === "string") {
        for (const fn of notificationListeners) {
          try { fn(msg); } catch { /* isolate listener */ }
        }
      }
    }
  });

  child.on("error", (err) => {
    closed = true;
    rejectAllPending(new Error(`启动 codex app-server 失败: ${redact(err?.message || String(err))}`));
  });

  child.on("exit", (code, signal) => {
    closed = true;
    const detail = stderrTail ? ` (${redact(stderrTail.trim().slice(-240))})` : "";
    const err = new Error(`codex app-server 已退出 (code=${code ?? "null"}, signal=${signal ?? "null"})${detail}`);
    rejectAllPending(err);
    for (const fn of notificationListeners) {
      try { fn({ method: "__process_exit__", params: { code, signal, error: err } }); } catch {}
    }
  });

  const writeLine = (obj) => {
    if (closed || !child.stdin || child.stdin.destroyed || !child.stdin.writable) {
      throw new Error("codex app-server 进程未运行");
    }
    child.stdin.write(`${JSON.stringify(obj)}\n`);
  };

  const rpc = (method, params = {}, timeoutMs = rpcTimeoutMs) => {
    if (closed) return Promise.reject(new Error("codex app-server 进程已关闭"));
    const id = nextRpcId++;
    return new Promise((resolveRpc, rejectRpc) => {
      const timer = setTimeout(() => {
        pendingRpc.delete(id);
        rejectRpc(new Error(`codex app-server 调用 ${method} 超时 (${timeoutMs}ms)`));
      }, Math.max(1000, timeoutMs));
      timer.unref?.();
      pendingRpc.set(id, { resolve: resolveRpc, reject: rejectRpc, timer });
      try {
        writeLine({ id, method, params });
      } catch (err) {
        clearTimeout(timer);
        pendingRpc.delete(id);
        rejectRpc(err);
      }
    });
  };

  const notify = (method, params = undefined) => {
    writeLine(params === undefined ? { method } : { method, params });
  };

  const initialize = async () => {
    const res = await rpc("initialize", {
      clientInfo: {
        name: "exo_api_observer",
        title: "Exoskeleton API Observer",
        version: "1",
      },
      capabilities: { experimentalApi: true },
    });
    notify("initialized");
    return res;
  };

  const startThread = async ({ model, sandbox, rolePrompt }) => {
    const res = await rpc("thread/start", {
      model,
      cwd: workspaceDir,
      sandbox: sandbox || DEFAULT_SANDBOX,
      approvalPolicy: "never",
      ...(rolePrompt ? { developerInstructions: rolePrompt } : {}),
    });
    const threadId = res?.thread?.id || res?.threadId || res?.id || "";
    if (!threadId || typeof threadId !== "string") {
      throw new Error("codex app-server thread/start 未返回有效 thread.id");
    }
    return { threadId, raw: res };
  };

  const resumeThread = async ({ threadId, model, sandbox, rolePrompt }) => {
    const res = await rpc("thread/resume", {
      threadId,
      cwd: workspaceDir,
      model,
      sandbox: sandbox || DEFAULT_SANDBOX,
      approvalPolicy: "never",
      ...(rolePrompt ? { developerInstructions: rolePrompt } : {}),
    });
    const resumedId = res?.thread?.id || res?.threadId || threadId;
    return { threadId: resumedId, raw: res };
  };

  const runTurn = async ({ threadId, promptText, timeoutMs = DEFAULT_TURN_TIMEOUT_MS }) => {
    if (closed) throw new Error("codex app-server 进程已关闭");
    let turnId = "";
    const deltaByItem = new Map();
    const completedTexts = [];
    let settled = false;

    return new Promise((resolveTurn, rejectTurn) => {
      let timer = null;
      const cleanup = () => {
        if (timer) { clearTimeout(timer); timer = null; }
        notificationListeners.delete(onNotification);
      };
      const finish = (err, text) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) rejectTurn(err);
        else resolveTurn({ text: String(text || "").trim(), turnId });
      };

      const onNotification = (msg) => {
        if (msg.method === "__process_exit__") {
          finish(msg.params?.error || new Error("codex app-server 回合中意外退出"));
          return;
        }
        const params = msg.params || {};
        if (params.threadId && params.threadId !== threadId) return;

        if (msg.method === "item/agentMessage/delta") {
          if (turnId && params.turnId && params.turnId !== turnId) return;
          const itemKey = String(params.itemId || "default");
          const delta = typeof params.delta === "string" ? params.delta : "";
          if (delta) deltaByItem.set(itemKey, (deltaByItem.get(itemKey) || "") + delta);
          return;
        }

        if (msg.method === "item/completed") {
          if (turnId && params.turnId && params.turnId !== turnId) return;
          const item = params.item;
          if (isAgentMessageItem(item)) {
            const text = extractItemText(item);
            if (text) completedTexts.push(text);
          }
          return;
        }

        if (msg.method === "turn/completed") {
          const turn = params.turn || {};
          if (turnId && turn.id && turn.id !== turnId) return;
          if (turn.status === "failed" || turn.error) {
            const rawErr = typeof turn.error === "string"
              ? turn.error
              : (turn.error?.message || JSON.stringify(turn.error || "turn failed"));
            finish(new Error(`观察员回合执行失败: ${redact(rawErr)}`));
            return;
          }
          let finalText = "";
          if (Array.isArray(turn.items)) {
            const agentTexts = turn.items.filter(isAgentMessageItem).map(extractItemText).filter(Boolean);
            if (agentTexts.length > 0) finalText = agentTexts[agentTexts.length - 1];
          }
          if (!finalText && completedTexts.length > 0) {
            finalText = completedTexts[completedTexts.length - 1];
          }
          if (!finalText && deltaByItem.size > 0) {
            finalText = [...deltaByItem.values()].join("");
          }
          finish(null, finalText);
        }
      };

      notificationListeners.add(onNotification);
      timer = setTimeout(() => {
        finish(new Error(`观察员思考超时 (${Math.round(timeoutMs / 1000)}s)`));
      }, Math.max(2000, timeoutMs));
      timer.unref?.();

      rpc("turn/start", {
        threadId,
        input: [{ type: "text", text_elements: [], text: promptText }],
      })
        .then((res) => {
          turnId = res?.turn?.id || res?.turnId || "";
          if (res?.turn?.status === "completed") {
            const items = Array.isArray(res.turn.items) ? res.turn.items : [];
            const agentTexts = items.filter(isAgentMessageItem).map(extractItemText).filter(Boolean);
            if (agentTexts.length > 0) finish(null, agentTexts[agentTexts.length - 1]);
          } else if (res?.turn?.status === "failed" || res?.turn?.error) {
            const rawErr = typeof res.turn.error === "string"
              ? res.turn.error
              : (res.turn.error?.message || "turn failed");
            finish(new Error(`观察员回合启动失败: ${redact(rawErr)}`));
          }
        })
        .catch((err) => finish(err));
    });
  };

  const close = () => {
    if (closed) return;
    closed = true;
    rejectAllPending(new Error("codex app-server 已停止"));
    notificationListeners.clear();
    try { child.stdin?.end(); } catch {}
    try { child.kill(); } catch {}
  };

  return {
    child,
    get alive() { return !closed && child.exitCode === null && !child.killed; },
    initialize,
    startThread,
    resumeThread,
    runTurn,
    close,
  };
}

export function createApiObserverManager(opts = {}) {
  const exoHome = typeof opts.exoHome === "string" && opts.exoHome.trim()
    ? resolve(opts.exoHome.trim())
    : resolve(join(homedir(), ".exoskeleton"));
  const rootDir = join(exoHome, "api-profiles");
  const profilesFile = join(rootDir, "profiles.json");
  const sessionsFile = join(rootDir, "sessions.json");
  const historyDir = join(rootDir, "history");

  const explicitCodexBin = typeof opts.codexBin === "string" ? opts.codexBin.trim() : "";
  const spawnArgsPrefix = Array.isArray(opts.codexSpawnArgsPrefix) ? opts.codexSpawnArgsPrefix.slice() : [];
  const spawnFn = typeof opts.spawnFn === "function" ? opts.spawnFn : defaultSpawn;
  const fetchImpl = typeof opts.fetchImpl === "function" ? opts.fetchImpl : globalThis.fetch;
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const getActiveWorkspaceDir = typeof opts.getActiveWorkspaceDir === "function" ? opts.getActiveWorkspaceDir : () => "";
  const onJoinRoom = typeof opts.onJoinRoom === "function" ? opts.onJoinRoom : null;
  const onPostRoomReply = typeof opts.onPostRoomReply === "function" ? opts.onPostRoomReply : null;
  const idleTimeoutMs = Number.isFinite(Number(opts.idleTimeoutMs)) && Number(opts.idleTimeoutMs) > 0
    ? Number(opts.idleTimeoutMs)
    : DEFAULT_IDLE_TIMEOUT_MS;
  const rpcTimeoutMs = Number.isFinite(Number(opts.rpcTimeoutMs)) && Number(opts.rpcTimeoutMs) > 0
    ? Number(opts.rpcTimeoutMs)
    : DEFAULT_RPC_TIMEOUT_MS;
  const turnTimeoutMs = Number.isFinite(Number(opts.turnTimeoutMs)) && Number(opts.turnTimeoutMs) > 0
    ? Number(opts.turnTimeoutMs)
    : DEFAULT_TURN_TIMEOUT_MS;

  const knownSecrets = new Set();
  const redact = (s) => sanitizeSecrets(s, knownSecrets);

  const profileDir = (id) => join(rootDir, id);
  const secretFile = (id) => join(profileDir(id), "secret.json");
  const codexHomeDir = (id) => join(profileDir(id), "codex-home");
  const historyFile = (sessionId) => join(historyDir, `${sessionId}.json`);

  const readSecretKey = (profileId) => {
    const parsed = readJsonSafe(secretFile(profileId), null);
    const key = typeof parsed?.apiKey === "string" ? parsed.apiKey.trim() : "";
    if (key) knownSecrets.add(key);
    return key;
  };

  const sanitizeProfile = (p) => ({
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    model: p.model,
    wireApi: p.wireApi,
    sandbox: p.sandbox,
    rolePrompt: p.rolePrompt || "",
    hasApiKey: Boolean(p.hasApiKey),
    apiKeyHint: p.apiKeyHint || "",
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  });

  const profiles = new Map();
  const sessions = new Map();
  // Active runtime processes per sessionId: { client, idleTimer, activeTurns, resumedCount }
  const runtimes = new Map();
  // Per-session serialized turn queue (independent of runtime lifecycle to avoid concurrent resume races)
  const sessionQueues = new Map();

  const loadState = () => {
    const pData = readJsonSafe(profilesFile, null);
    const rawProfiles = Array.isArray(pData?.profiles) ? pData.profiles : [];
    for (const raw of rawProfiles) {
      if (!raw || typeof raw.id !== "string" || !PROFILE_ID_RE.test(raw.id)) continue;
      const key = readSecretKey(raw.id);
      profiles.set(raw.id, sanitizeProfile({
        ...raw,
        baseUrl: raw.baseUrl || DEFAULT_BASE_URL,
        model: raw.model || DEFAULT_MODEL,
        wireApi: ALLOWED_WIRE_APIS.has(raw.wireApi) ? raw.wireApi : DEFAULT_WIRE_API,
        sandbox: ALLOWED_SANDBOXES.has(raw.sandbox) ? raw.sandbox : DEFAULT_SANDBOX,
        hasApiKey: Boolean(key),
        apiKeyHint: key ? maskApiKey(key) : (raw.apiKeyHint || ""),
        createdAt: raw.createdAt || new Date().toISOString(),
        updatedAt: raw.updatedAt || new Date().toISOString(),
      }));
    }

    const sData = readJsonSafe(sessionsFile, null);
    const rawSessions = Array.isArray(sData?.sessions) ? sData.sessions : [];
    for (const raw of rawSessions) {
      if (!raw || typeof raw.sessionId !== "string" || !SESSION_ID_RE.test(raw.sessionId)) continue;
      sessions.set(raw.sessionId, {
        id: raw.sessionId,
        sessionId: raw.sessionId,
        hostId: API_OBSERVER_HOST_ID,
        profileId: raw.profileId || "",
        profileName: raw.profileName || "",
        title: raw.title || `API 观察员 · ${raw.model || DEFAULT_MODEL}`,
        model: raw.model || DEFAULT_MODEL,
        sandbox: ALLOWED_SANDBOXES.has(raw.sandbox) ? raw.sandbox : DEFAULT_SANDBOX,
        rolePrompt: raw.rolePrompt || "",
        workspaceDir: raw.workspaceDir || "",
        roomId: raw.roomId || "",
        participantId: raw.participantId || keyOf(API_OBSERVER_HOST_ID, raw.sessionId),
        runState: "RUN_STATE_IDLE",
        statusText: "",
        lastMessagePreview: raw.lastMessagePreview || "",
        messageCount: Number.isFinite(Number(raw.messageCount)) ? Math.max(0, Math.floor(Number(raw.messageCount))) : 0,
        createdAt: raw.createdAt || new Date().toISOString(),
        updatedAt: raw.updatedAt || new Date().toISOString(),
      });
    }
  };
  loadState();

  const persistProfiles = () => {
    atomicWriteJson(profilesFile, {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      profiles: [...profiles.values()].map(sanitizeProfile),
    });
  };

  const sanitizeSession = (s) => {
    const rt = runtimes.get(s.sessionId);
    return {
      id: s.sessionId,
      sessionId: s.sessionId,
      hostId: API_OBSERVER_HOST_ID,
      profileId: s.profileId,
      profileName: s.profileName,
      title: s.title,
      model: s.model,
      sandbox: s.sandbox,
      workspaceDir: s.workspaceDir,
      roomId: s.roomId || "",
      participantId: s.participantId || keyOf(API_OBSERVER_HOST_ID, s.sessionId),
      runState: s.runState || "RUN_STATE_IDLE",
      statusText: s.statusText || "",
      lastMessagePreview: s.lastMessagePreview || "",
      messageCount: s.messageCount || 0,
      processAlive: Boolean(rt?.client?.alive),
      updatedAt: s.updatedAt,
    };
  };

  const persistSessions = () => {
    atomicWriteJson(sessionsFile, {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      sessions: [...sessions.values()].map((s) => ({
        id: s.sessionId,
        sessionId: s.sessionId,
        hostId: API_OBSERVER_HOST_ID,
        profileId: s.profileId,
        profileName: s.profileName,
        title: s.title,
        model: s.model,
        sandbox: s.sandbox,
        rolePrompt: s.rolePrompt || "",
        workspaceDir: s.workspaceDir,
        roomId: s.roomId || "",
        participantId: s.participantId || keyOf(API_OBSERVER_HOST_ID, s.sessionId),
        lastMessagePreview: s.lastMessagePreview || "",
        messageCount: s.messageCount || 0,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      })),
    });
  };

  const readSessionHistoryList = (sessionId) => {
    const parsed = readJsonSafe(historyFile(sessionId), null);
    return Array.isArray(parsed?.messages) ? parsed.messages : [];
  };

  const appendHistoryMessage = (sessionId, entry) => {
    const list = readSessionHistoryList(sessionId);
    const msg = {
      id: entry.id || `obs-${randomUUID().slice(0, 12)}`,
      role: entry.role === "user" ? "user" : "assistant",
      phase: entry.phase || (entry.role === "user" ? "user" : "final_answer"),
      text: redact(String(entry.text || "")),
      at: entry.at || new Date().toISOString(),
      ...(entry.roomId ? { roomId: entry.roomId } : {}),
      ...(entry.roomMessageId ? { roomMessageId: entry.roomMessageId } : {}),
      ...(entry.error ? { error: true } : {}),
    };
    list.push(msg);
    const trimmed = list.length > MAX_HISTORY_MESSAGES ? list.slice(-MAX_HISTORY_MESSAGES) : list;
    mkdirSync(historyDir, { recursive: true, mode: 0o700 });
    atomicWriteJson(historyFile(sessionId), {
      schemaVersion: 1,
      sessionId,
      updatedAt: msg.at,
      messages: trimmed,
    });
    const session = sessions.get(sessionId);
    if (session) {
      session.messageCount = trimmed.length;
      session.lastMessagePreview = previewText(msg.text);
      session.updatedAt = msg.at;
      persistSessions();
    }
    return msg;
  };

  const syncProfileCodexHome = (profile, apiKey) => {
    const cHome = codexHomeDir(profile.id);
    mkdirSync(cHome, { recursive: true, mode: 0o700 });
    writePrivateFile(
      join(cHome, "config.toml"),
      buildCodexConfigToml({
        model: profile.model,
        baseUrl: profile.baseUrl,
        wireApi: profile.wireApi,
      }),
    );
    writePrivateFile(
      join(cHome, "auth.json"),
      `${JSON.stringify({ OPENAI_API_KEY: apiKey }, null, 2)}\n`,
    );
  };

  const getCodexBinary = () => detectCodexBinary(explicitCodexBin);

  const stopRuntimeOnly = (sessionId) => {
    const rt = runtimes.get(sessionId);
    if (!rt) return;
    if (rt.idleTimer) {
      clearTimeout(rt.idleTimer);
      rt.idleTimer = null;
    }
    try { rt.client?.close(); } catch {}
    runtimes.delete(sessionId);
  };

  const scheduleIdleShutdown = (sessionId) => {
    const rt = runtimes.get(sessionId);
    if (!rt) return;
    if (rt.idleTimer) {
      clearTimeout(rt.idleTimer);
      rt.idleTimer = null;
    }
    if (rt.activeTurns > 0) return;
    rt.idleTimer = setTimeout(() => {
      const cur = runtimes.get(sessionId);
      if (!cur || cur.activeTurns > 0) return;
      stopRuntimeOnly(sessionId);
    }, idleTimeoutMs);
    rt.idleTimer.unref?.();
  };

  const ensureRuntimeForSession = async (session) => {
    const existing = runtimes.get(session.sessionId);
    if (existing?.client?.alive) {
      if (existing.idleTimer) {
        clearTimeout(existing.idleTimer);
        existing.idleTimer = null;
      }
      return existing;
    }
    stopRuntimeOnly(session.sessionId);

    const profile = profiles.get(session.profileId);
    if (!profile) {
      throw new Error(`找不到观察员关联的配置 ${session.profileId}，请重新配置后再试`);
    }
    const apiKey = readSecretKey(profile.id);
    if (!apiKey) {
      throw new Error("观察员关联的 API 密钥缺失，请在配置中重新填写 apiKey");
    }
    const codexBin = getCodexBinary();
    if (!codexBin) {
      throw new Error("本机未检测到 codex.exe，无法启动独立 API 观察员");
    }
    syncProfileCodexHome(profile, apiKey);

    const client = createCodexAppServerClient({
      codexBin,
      spawnArgsPrefix,
      workspaceDir: session.workspaceDir,
      codexHome: codexHomeDir(profile.id),
      apiKey,
      baseUrl: profile.baseUrl,
      spawnFn,
      rpcTimeoutMs,
      redact,
    });

    try {
      await client.initialize();
      await client.resumeThread({
        threadId: session.sessionId,
        model: session.model || profile.model,
        sandbox: session.sandbox || profile.sandbox,
        rolePrompt: session.rolePrompt ?? profile.rolePrompt,
      });
    } catch (err) {
      client.close();
      throw err;
    }

    const rt = {
      client,
      idleTimer: null,
      activeTurns: 0,
      resumedCount: (existing?.resumedCount || 0) + 1,
    };
    runtimes.set(session.sessionId, rt);
    return rt;
  };

  const emitSessionsUpdated = (reason, extra = {}) => {
    try {
      emitEvent("sessions.updated", {
        hostId: API_OBSERVER_HOST_ID,
        reason,
        at: new Date().toISOString(),
        ...extra,
      });
    } catch { /* ignore */ }
  };

  // --- Public Manager API ---

  function getStatus() {
    const codexBinary = getCodexBinary();
    return {
      ok: true,
      hostId: API_OBSERVER_HOST_ID,
      codexAvailable: Boolean(codexBinary),
      codexBinary: codexBinary || "",
      profiles: [...profiles.values()].map(sanitizeProfile),
      sessions: [...sessions.values()]
        .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
        .map(sanitizeSession),
    };
  }

  function listSessions({ workspaceDir = "" } = {}) {
    const codexBinary = getCodexBinary();
    const normTarget = typeof workspaceDir === "string" && workspaceDir.trim()
      ? resolve(workspaceDir.trim()).replace(/[\\/]+$/, "").toLowerCase()
      : "";
    const list = [...sessions.values()]
      .filter((s) => {
        if (!normTarget || !s.workspaceDir) return true;
        return resolve(s.workspaceDir).replace(/[\\/]+$/, "").toLowerCase() === normTarget;
      })
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
      .map(sanitizeSession);
    const models = [...profiles.values()].map((p) => ({
      id: p.model,
      label: `${p.name} (${p.model})`,
      provider: p.id,
    }));
    return {
      hostId: API_OBSERVER_HOST_ID,
      hostName: API_OBSERVER_HOST_NAME,
      codexAvailable: Boolean(codexBinary),
      online: Boolean(codexBinary),
      callable: list.length > 0,
      sessionCount: list.length,
      models,
      sessions: list,
    };
  }

  function saveProfile(body = {}) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { ok: false, status: 400, error: "配置参数必须为 JSON 对象" };
    }
    const rawId = typeof body.id === "string" ? body.id.trim() : "";
    if (rawId && !PROFILE_ID_RE.test(rawId)) {
      return { ok: false, status: 400, error: "profile id 只能包含字母、数字、短横线或下划线（2~64 字符）" };
    }
    const id = rawId || `prof-${randomUUID().slice(0, 12)}`;
    const existing = profiles.get(id) || null;

    const rawBase = body.baseUrl !== undefined ? body.baseUrl : (existing?.baseUrl || DEFAULT_BASE_URL);
    const baseCheck = normalizeBaseUrl(rawBase);
    if (!baseCheck.ok) {
      return { ok: false, status: 400, error: baseCheck.error };
    }

    const rawModel = body.model !== undefined
      ? String(body.model || "").trim()
      : (existing?.model || DEFAULT_MODEL);
    const model = rawModel || DEFAULT_MODEL;
    if (/[\x00-\x1f\x7f]/.test(model) || model.length > 120) {
      return { ok: false, status: 400, error: "model 名称无效或过长（最多 120 字符）" };
    }

    const rawWire = body.wireApi !== undefined
      ? String(body.wireApi || "").trim().toLowerCase()
      : (existing?.wireApi || "");
    const inferWireForBase = (urlStr) => {
      try {
        const host = new URL(urlStr).hostname.toLowerCase();
        if (host === "api.openai.com" || host.endsWith(".openai.com")) return DEFAULT_WIRE_API;
        return "chat";
      } catch {
        return DEFAULT_WIRE_API;
      }
    };
    const wireApi = (rawWire && rawWire !== "auto") ? rawWire : inferWireForBase(baseCheck.baseUrl);
    if (!ALLOWED_WIRE_APIS.has(wireApi)) {
      return { ok: false, status: 400, error: `wireApi 仅支持 responses 或 chat，收到：${wireApi}` };
    }

    const rawSandbox = body.sandbox !== undefined
      ? String(body.sandbox || "").trim().toLowerCase()
      : (existing?.sandbox || DEFAULT_SANDBOX);
    const sandbox = rawSandbox || DEFAULT_SANDBOX;
    if (!ALLOWED_SANDBOXES.has(sandbox)) {
      return { ok: false, status: 400, error: `sandbox 仅支持 read-only 或 workspace-write，收到：${sandbox}` };
    }

    const rawRole = body.rolePrompt !== undefined
      ? String(body.rolePrompt ?? "")
      : (existing?.rolePrompt || "");
    if (rawRole.includes("\0") || rawRole.length > 8000) {
      return { ok: false, status: 400, error: "rolePrompt 不能包含空字节且不超过 8000 字符" };
    }

    const rawName = body.name !== undefined
      ? cleanStr(String(body.name || ""), 80)
      : (existing?.name || "");
    const name = rawName || `API 观察员 · ${model}`;

    const providedKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    let finalApiKey = providedKey;
    if (!finalApiKey) {
      if (!existing) {
        return { ok: false, status: 400, error: "新建 API 观察员配置时必须提供非空的 apiKey" };
      }
      finalApiKey = readSecretKey(id);
      if (!finalApiKey) {
        return { ok: false, status: 400, error: "原配置未保存有效 apiKey，请重新提供 apiKey" };
      }
    }
    if (/[\x00-\x1f\x7f]/.test(finalApiKey) || finalApiKey.length > 512) {
      return { ok: false, status: 400, error: "apiKey 格式无效" };
    }
    knownSecrets.add(finalApiKey);

    const nowIso = new Date().toISOString();
    const record = sanitizeProfile({
      id,
      name,
      baseUrl: baseCheck.value,
      model,
      wireApi,
      sandbox,
      rolePrompt: rawRole.trim(),
      hasApiKey: true,
      apiKeyHint: maskApiKey(finalApiKey),
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    });

    writePrivateFile(
      secretFile(id),
      `${JSON.stringify({ apiKey: finalApiKey, updatedAt: nowIso }, null, 2)}\n`,
    );
    syncProfileCodexHome(record, finalApiKey);
    profiles.set(id, record);
    persistProfiles();

    // Restart idle runtimes tied to this profile so next turn picks up updated config
    if (existing) {
      for (const s of sessions.values()) {
        if (s.profileId === id) {
          s.profileName = record.name;
          const rt = runtimes.get(s.sessionId);
          if (rt && rt.activeTurns === 0) stopRuntimeOnly(s.sessionId);
        }
      }
      persistSessions();
    }

    emitSessionsUpdated("profile_saved", { profileId: id });
    return { ok: true, profile: sanitizeProfile(record) };
  }

  function deleteProfile(rawId) {
    const id = typeof rawId === "string" ? rawId.trim() : "";
    if (!id || !PROFILE_ID_RE.test(id)) {
      return { ok: false, status: 400, error: "请提供有效的 profile id" };
    }
    if (!profiles.has(id)) {
      return { ok: false, status: 404, error: `未找到配置：${id}` };
    }
    for (const s of [...sessions.values()]) {
      if (s.profileId === id) {
        stopRuntimeOnly(s.sessionId);
        sessions.delete(s.sessionId);
        try { rmSync(historyFile(s.sessionId), { force: true }); } catch {}
      }
    }
    profiles.delete(id);
    persistProfiles();
    persistSessions();
    try { rmSync(profileDir(id), { recursive: true, force: true }); } catch {}
    emitSessionsUpdated("profile_deleted", { profileId: id });
    return { ok: true, deletedId: id };
  }

  async function testProfile(body = {}) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { ok: false, status: 400, error: "测试参数必须为 JSON 对象" };
    }
    const profileId = typeof body.profileId === "string" ? body.profileId.trim() : "";
    const existing = profileId ? profiles.get(profileId) : null;
    if (profileId && !existing) {
      return { ok: false, status: 404, error: `未找到配置：${profileId}` };
    }

    const rawBase = (typeof body.baseUrl === "string" && body.baseUrl.trim())
      ? body.baseUrl.trim()
      : (existing?.baseUrl || DEFAULT_BASE_URL);
    const baseCheck = normalizeBaseUrl(rawBase);
    if (!baseCheck.ok) {
      return { ok: false, status: 400, error: baseCheck.error };
    }

    const rawModel = (typeof body.model === "string" && body.model.trim())
      ? body.model.trim()
      : (existing?.model || DEFAULT_MODEL);

    const providedKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    const apiKey = providedKey || (existing ? readSecretKey(existing.id) : "");
    if (!apiKey) {
      return { ok: false, status: 400, error: "测试连接需要提供 apiKey 或有效的 profileId" };
    }
    knownSecrets.add(apiKey);

    const targetUrl = `${baseCheck.value}/models`;
    const t0 = Date.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), DEFAULT_TEST_TIMEOUT_MS);
    timer.unref?.();

    try {
      const resp = await fetchImpl(targetUrl, {
        method: "GET",
        headers: {
          authorization: `Bearer ${apiKey}`,
          accept: "application/json",
        },
        signal: ac.signal,
      });
      const latencyMs = Math.max(0, Date.now() - t0);
      const rawText = await resp.text();
      let parsed = null;
      try { parsed = rawText.trim() ? JSON.parse(rawText) : null; } catch {}

      if (!resp.ok) {
        const remoteErr = parsed?.error?.message || parsed?.message || rawText.slice(0, 200) || `HTTP ${resp.status}`;
        const safeErr = redact(String(remoteErr));
        return {
          ok: false,
          httpStatus: 200,
          status: resp.status,
          latencyMs,
          baseUrl: baseCheck.value,
          models: [],
          modelFound: false,
          message: `接口返回 HTTP ${resp.status}：${safeErr}`,
          error: safeErr,
        };
      }

      const rawList = Array.isArray(parsed?.data)
        ? parsed.data
        : (Array.isArray(parsed?.models) ? parsed.models : []);
      const models = [];
      const seen = new Set();
      for (const item of rawList) {
        const mid = typeof item === "string"
          ? item.trim()
          : (typeof item?.id === "string" ? item.id.trim() : (typeof item?.name === "string" ? item.name.trim() : ""));
        if (!mid || seen.has(mid)) continue;
        seen.add(mid);
        models.push(mid);
        if (models.length >= 200) break;
      }
      const modelFound = Boolean(rawModel && models.includes(rawModel));
      return {
        ok: true,
        status: resp.status,
        latencyMs,
        baseUrl: baseCheck.value,
        models,
        modelFound,
        message: modelFound
          ? `连接成功（${latencyMs}ms），已确认模型 ${rawModel} 可用（共返回 ${models.length} 个模型）。`
          : `连接成功（${latencyMs}ms，共返回 ${models.length} 个模型），未在列表中显式发现 ${rawModel}，部分中转站仍可直接调用该模型。`,
      };
    } catch (err) {
      const latencyMs = Math.max(0, Date.now() - t0);
      const isAbort = err?.name === "AbortError";
      const safeErr = isAbort ? "请求超时（超过 10 秒未响应）" : redact(err?.message || String(err));
      return {
        ok: false,
        httpStatus: 200,
        status: 0,
        latencyMs,
        baseUrl: baseCheck.value,
        models: [],
        modelFound: false,
        message: `连接失败：${safeErr}`,
        error: safeErr,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function launchSession(body = {}) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { ok: false, status: 400, error: "启动参数必须为 JSON 对象" };
    }
    const profileId = typeof body.profileId === "string" ? body.profileId.trim() : "";
    const profile = profileId ? profiles.get(profileId) : null;
    if (!profile) {
      return { ok: false, status: 404, error: profileId ? `未找到配置：${profileId}` : "缺少 profileId" };
    }
    const apiKey = readSecretKey(profile.id);
    if (!apiKey) {
      return { ok: false, status: 400, error: "该配置尚未保存有效 apiKey，请先更新配置" };
    }

    const rawWs = typeof body.workspaceDir === "string" && body.workspaceDir.trim()
      ? body.workspaceDir.trim()
      : String(getActiveWorkspaceDir() || "").trim();
    if (!rawWs || !isAbsolute(rawWs) || rawWs.includes("\0")) {
      return { ok: false, status: 400, error: "需要提供有效的绝对目录路径 workspaceDir" };
    }
    const workspaceDir = resolve(rawWs);
    try {
      if (!existsSync(workspaceDir) || !statSync(workspaceDir).isDirectory()) {
        return { ok: false, status: 400, error: `工作区目录不存在：${workspaceDir}` };
      }
    } catch {
      return { ok: false, status: 400, error: `无法访问工作区目录：${workspaceDir}` };
    }

    const sandbox = body.sandbox !== undefined && String(body.sandbox).trim()
      ? String(body.sandbox).trim().toLowerCase()
      : profile.sandbox;
    if (!ALLOWED_SANDBOXES.has(sandbox)) {
      return { ok: false, status: 400, error: `sandbox 仅支持 read-only 或 workspace-write` };
    }

    const rolePrompt = body.rolePrompt !== undefined
      ? String(body.rolePrompt ?? "").trim()
      : profile.rolePrompt;
    if (rolePrompt.includes("\0") || rolePrompt.length > 8000) {
      return { ok: false, status: 400, error: "rolePrompt 不能包含空字节且不超过 8000 字符" };
    }

    const codexBin = getCodexBinary();
    if (!codexBin) {
      return { ok: false, status: 503, reason: "codex_unavailable", error: "本机未找到 codex.exe，无法启动独立 API 观察员" };
    }

    syncProfileCodexHome(profile, apiKey);

    const client = createCodexAppServerClient({
      codexBin,
      spawnArgsPrefix,
      workspaceDir,
      codexHome: codexHomeDir(profile.id),
      apiKey,
      baseUrl: profile.baseUrl,
      spawnFn,
      rpcTimeoutMs,
      redact,
    });

    let threadId = "";
    try {
      await client.initialize();
      const started = await client.startThread({
        model: profile.model,
        sandbox,
        rolePrompt,
      });
      threadId = started.threadId;
    } catch (err) {
      client.close();
      return {
        ok: false,
        status: 502,
        reason: "codex_launch_failed",
        error: redact(err instanceof Error ? err.message : String(err)),
      };
    }

    if (!SESSION_ID_RE.test(threadId)) {
      client.close();
      return { ok: false, status: 502, reason: "invalid_thread_id", error: "codex app-server 未返回标准 UUID 会话编号" };
    }

    const nowIso = new Date().toISOString();
    const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
    const title = cleanStr(body.title, 100) || `${profile.name} · ${profile.model}`;
    const participantId = keyOf(API_OBSERVER_HOST_ID, threadId);

    const session = {
      id: threadId,
      sessionId: threadId,
      hostId: API_OBSERVER_HOST_ID,
      profileId: profile.id,
      profileName: profile.name,
      title,
      model: profile.model,
      sandbox,
      rolePrompt,
      workspaceDir,
      roomId,
      participantId,
      runState: "RUN_STATE_IDLE",
      statusText: "已就绪",
      lastMessagePreview: "",
      messageCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    sessions.set(threadId, session);
    runtimes.set(threadId, {
      client,
      idleTimer: null,
      activeTurns: 0,
      resumedCount: 0,
    });
    persistSessions();
    scheduleIdleShutdown(threadId);

    let joinedRoom = false;
    let joinRoomError = "";
    if (roomId && onJoinRoom) {
      const noticeText = (typeof body.joinNotice === "string" && body.joinNotice.trim())
        ? body.joinNotice.trim().slice(0, 600)
        : `已作为独立 API 观察员（${profile.name} / ${profile.model}，${sandbox === "workspace-write" ? "读写" : "只读"}沙箱）加入本群，随时可 @ 我协助核查代码或审阅方案。`;
      try {
        const jr = await onJoinRoom({
          roomId,
          sessionId: threadId,
          participantId,
          workspaceDir,
          profile: sanitizeProfile(profile),
          session: sanitizeSession(session),
          noticeText,
        });
        joinedRoom = Boolean(jr?.ok && jr?.joinedRoom !== false);
        if (!joinedRoom && jr?.error) joinRoomError = String(jr.error);
      } catch (err) {
        joinRoomError = redact(err instanceof Error ? err.message : String(err));
      }
    }

    emitSessionsUpdated("session_launched", { sessionId: threadId, profileId: profile.id, roomId });
    return {
      ok: true,
      session: sanitizeSession(session),
      participantId,
      joinedRoom,
      ...(joinRoomError ? { joinRoomError } : {}),
    };
  }

  function stopSession(body = {}) {
    const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
    if (!sessionId) {
      return { ok: false, status: 400, error: "缺少 sessionId" };
    }
    const remove = body.remove === true;
    const existed = sessions.has(sessionId);
    stopRuntimeOnly(sessionId);
    if (!existed) {
      return { ok: false, status: 404, error: `未找到观察员会话：${sessionId}` };
    }
    if (remove) {
      sessions.delete(sessionId);
      try { rmSync(historyFile(sessionId), { force: true }); } catch {}
    } else {
      const s = sessions.get(sessionId);
      if (s) {
        s.runState = "RUN_STATE_IDLE";
        s.statusText = "已停止（下次发消息自动恢复）";
        s.updatedAt = new Date().toISOString();
      }
    }
    persistSessions();
    emitSessionsUpdated("session_stopped", { sessionId, removed: remove });
    return { ok: true, sessionId, removed: remove };
  }

  function getHistory({ sessionId = "", limit = 40 } = {}) {
    const sid = typeof sessionId === "string" ? sessionId.trim() : "";
    if (!sid) {
      return { ok: false, status: 400, error: "缺少 sessionId", messages: [] };
    }
    const session = sessions.get(sid);
    if (!session) {
      return { ok: false, status: 404, reason: "session_not_found", error: `未找到观察员会话：${sid}`, messages: [] };
    }
    const cap = Number.isInteger(Number(limit)) && Number(limit) > 0 ? Math.min(200, Math.floor(Number(limit))) : 40;
    const allMsgs = readSessionHistoryList(sid);
    const messages = allMsgs.length > cap ? allMsgs.slice(-cap) : allMsgs;
    return {
      ok: true,
      hostId: API_OBSERVER_HOST_ID,
      sessionId: sid,
      workspaceDir: session.workspaceDir,
      scope: "native",
      session: sanitizeSession(session),
      totalCount: allMsgs.length,
      messages,
    };
  }

  async function executeTurnInternal(session, { promptText, roomId, roomMessageId, timeoutMs }) {
    const sid = session.sessionId;
    const runJob = async () => {
      let activeRt;
      try {
        activeRt = await ensureRuntimeForSession(session);
      } catch (err) {
        const safeErr = redact(err instanceof Error ? err.message : String(err));
        const errReply = `观察员恢复失败：${safeErr}`;
        appendHistoryMessage(sid, {
          role: "assistant",
          phase: "final_answer",
          text: errReply,
          error: true,
          ...(roomId ? { roomId } : {}),
          ...(roomMessageId ? { roomMessageId } : {}),
        });
        session.runState = "RUN_STATE_IDLE";
        session.statusText = "恢复会话失败";
        session.updatedAt = new Date().toISOString();
        persistSessions();
        emitSessionsUpdated("turn_failed", { sessionId: sid, error: safeErr });
        if (roomId && onPostRoomReply) {
          try {
            await onPostRoomReply({ roomId, sessionId: sid, replyTo: roomMessageId || "", text: errReply });
          } catch { /* ignore */ }
        }
        return { ok: false, error: safeErr, reply: errReply };
      }

      activeRt.activeTurns += 1;
      if (activeRt.idleTimer) {
        clearTimeout(activeRt.idleTimer);
        activeRt.idleTimer = null;
      }
      session.runState = "RUN_STATE_RUNNING";
      session.statusText = "正在独立思考与核查…";
      session.updatedAt = new Date().toISOString();
      persistSessions();
      emitSessionsUpdated("turn_started", { sessionId: sid });

      try {
        const res = await activeRt.client.runTurn({
          threadId: sid,
          promptText,
          timeoutMs: timeoutMs || turnTimeoutMs,
        });
        const replyText = redact(res.text || "").trim() || "（观察员已完成处理，但未返回文本内容）";
        appendHistoryMessage(sid, {
          role: "assistant",
          phase: "final_answer",
          text: replyText,
          ...(roomId ? { roomId } : {}),
          ...(roomMessageId ? { roomMessageId } : {}),
        });
        session.runState = "RUN_STATE_IDLE";
        session.statusText = "";
        session.updatedAt = new Date().toISOString();
        persistSessions();
        emitSessionsUpdated("turn_completed", { sessionId: sid });

        if (roomId && onPostRoomReply) {
          try {
            await onPostRoomReply({
              roomId,
              sessionId: sid,
              replyTo: roomMessageId || "",
              text: replyText,
            });
          } catch { /* non-fatal room reply failure */ }
        }
        return { ok: true, reply: replyText, turnId: res.turnId || "" };
      } catch (err) {
        const safeErr = redact(err instanceof Error ? err.message : String(err));
        const errReply = `观察员处理失败：${safeErr}`;
        appendHistoryMessage(sid, {
          role: "assistant",
          phase: "final_answer",
          text: errReply,
          error: true,
          ...(roomId ? { roomId } : {}),
          ...(roomMessageId ? { roomMessageId } : {}),
        });
        session.runState = "RUN_STATE_IDLE";
        session.statusText = "上次执行异常";
        session.updatedAt = new Date().toISOString();
        persistSessions();
        emitSessionsUpdated("turn_failed", { sessionId: sid, error: safeErr });

        if (roomId && onPostRoomReply) {
          try {
            await onPostRoomReply({
              roomId,
              sessionId: sid,
              replyTo: roomMessageId || "",
              text: errReply,
            });
          } catch { /* ignore */ }
        }
        return { ok: false, error: safeErr, reply: errReply };
      } finally {
        const curRt = runtimes.get(sid);
        if (curRt) {
          curRt.activeTurns = Math.max(0, curRt.activeTurns - 1);
          if (curRt.activeTurns === 0) scheduleIdleShutdown(sid);
        }
      }
    };

    const prevQueue = sessionQueues.get(sid) || Promise.resolve();
    const task = prevQueue.catch(() => {}).then(runJob);
    const tail = task.catch(() => {});
    sessionQueues.set(sid, tail);
    tail.finally(() => {
      if (sessionQueues.get(sid) === tail) sessionQueues.delete(sid);
    });
    return task;
  }

  async function sendMessage(body = {}) {
    const sid = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
    const text = typeof body.text === "string"
      ? body.text.trim()
      : (typeof body.message === "string" ? body.message.trim() : "");
    if (!sid) {
      return { ok: false, status: 400, reason: "missing_session_id", error: "缺少 sessionId" };
    }
    if (!text) {
      return { ok: false, status: 400, reason: "missing_message", error: "缺少要发送的消息正文" };
    }
    const session = sessions.get(sid);
    if (!session) {
      return { ok: false, status: 404, reason: "session_not_found", error: `未找到观察员会话：${sid}` };
    }
    const profile = profiles.get(session.profileId);
    if (!profile) {
      return { ok: false, status: 409, reason: "profile_missing", error: "该观察员关联的 API 配置已被删除" };
    }

    const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
    const roomMessageId = typeof body.roomMessageId === "string" ? body.roomMessageId.trim() : "";
    const isJoinOnly = body.roomMessageKind === "join";
    const waitForReply = body.waitForReply === true;
    const reqTimeoutMs = Number.isFinite(Number(body.timeoutMs)) && Number(body.timeoutMs) > 0
      ? Number(body.timeoutMs)
      : turnTimeoutMs;

    if (roomId && !session.roomId) {
      session.roomId = roomId;
    }

    // Record user message immediately so sidebar/history reflects it right away
    appendHistoryMessage(sid, {
      role: "user",
      phase: "user",
      text,
      ...(roomId ? { roomId } : {}),
      ...(roomMessageId ? { roomMessageId } : {}),
    });

    // Room join notices confirm membership immediately without spending an LLM turn
    if (isJoinOnly) {
      session.updatedAt = new Date().toISOString();
      persistSessions();
      emitSessionsUpdated("room_joined", { sessionId: sid, roomId });
      return {
        ok: true,
        sessionId: sid,
        hostId: API_OBSERVER_HOST_ID,
        workspaceDir: session.workspaceDir,
        model: session.model,
        readConfirmed: true,
        state: "acknowledged",
        completed: true,
      };
    }

    session.runState = "RUN_STATE_RUNNING";
    session.statusText = "已接单，正在独立思考…";
    session.updatedAt = new Date().toISOString();
    persistSessions();
    emitSessionsUpdated("message_accepted", { sessionId: sid, roomId });

    const bgPromise = Promise.resolve().then(() =>
      executeTurnInternal(session, {
        promptText: text,
        roomId,
        roomMessageId,
        timeoutMs: reqTimeoutMs,
      }),
    );
    bgPromise.catch(() => {});

    if (waitForReply) {
      const outcome = await bgPromise;
      if (!outcome.ok) {
        return {
          ok: false,
          status: 502,
          reason: "turn_failed",
          sessionId: sid,
          hostId: API_OBSERVER_HOST_ID,
          workspaceDir: session.workspaceDir,
          model: session.model,
          error: outcome.error,
          reply: outcome.reply,
        };
      }
      return {
        ok: true,
        sessionId: sid,
        hostId: API_OBSERVER_HOST_ID,
        workspaceDir: session.workspaceDir,
        model: session.model,
        readConfirmed: true,
        state: "replied",
        completed: true,
        reply: outcome.reply,
      };
    }

    return {
      ok: true,
      sessionId: sid,
      hostId: API_OBSERVER_HOST_ID,
      workspaceDir: session.workspaceDir,
      model: session.model,
      readConfirmed: true,
      state: "in_progress",
      completed: false,
    };
  }

  function isProcessAlive(sessionId) {
    return Boolean(runtimes.get(sessionId)?.client?.alive);
  }

  function dispose() {
    for (const sid of [...runtimes.keys()]) {
      stopRuntimeOnly(sid);
    }
  }

  return {
    hostId: API_OBSERVER_HOST_ID,
    getStatus,
    listSessions,
    saveProfile,
    deleteProfile,
    testProfile,
    launchSession,
    stopSession,
    sendMessage,
    getHistory,
    isProcessAlive,
    dispose,
  };
}

export function mountApiObserverRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountApiObserverRoutes requires WebServer.register()");
  }
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const readJsonBody = typeof opts.readJsonBody === "function" ? opts.readJsonBody : readJsonBodyDefault;
  const sendJson = typeof opts.sendJson === "function" ? opts.sendJson : sendJsonDefault;

  const manager = createApiObserverManager(opts);
  const prefixes = ["/api/workbench-v2/api-observers", "/api/exoskeleton/api-observers"];
  const disposers = [];

  const registerBoth = (suffix, methods, handler) => {
    const allowed = Array.isArray(methods) ? methods : [methods];
    for (const prefix of prefixes) {
      disposers.push(
        webServer.register({
          kind: "exact",
          path: `${prefix}${suffix}`,
          auth: "anonymous",
          handler: async (req, res) => {
            const gate = checkAccess(req);
            if (!gate.ok) {
              sendJson(res, gate.status, { ok: false, error: gate.error });
              return;
            }
            const method = (req.method || "GET").toUpperCase();
            if (!allowed.includes(method)) {
              res.setHeader?.("allow", allowed.join(", "));
              sendJson(res, 405, { ok: false, error: `仅支持 ${allowed.join(" / ")}` });
              return;
            }
            await handler(req, res, method);
          },
        }),
      );
    }
  };

  // 1. GET /api/*/api-observers
  registerBoth("", ["GET"], async (_req, res) => {
    sendJson(res, 200, manager.getStatus());
  });

  // 2. POST /api/*/api-observers/profiles (and DELETE compatible)
  registerBoth("/profiles", ["POST", "DELETE"], async (req, res, method) => {
    if (method === "DELETE") {
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      let id = sp.get("id") || "";
      if (!id) {
        try {
          const body = await readJsonBody(req);
          id = typeof body?.id === "string" ? body.id : "";
        } catch { /* ignore empty delete body */ }
      }
      const out = manager.deleteProfile(id);
      sendJson(res, out.ok ? 200 : (out.status || 400), out);
      return;
    }
    let body;
    try { body = await readJsonBody(req); } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      return;
    }
    const out = manager.saveProfile(body);
    sendJson(res, out.ok ? 200 : (out.status || 400), out);
  });

  // 3. POST|DELETE /api/*/api-observers/profiles/delete
  registerBoth("/profiles/delete", ["POST", "DELETE"], async (req, res) => {
    const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
    let id = sp.get("id") || "";
    if (!id) {
      let body;
      try { body = await readJsonBody(req); } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      id = typeof body?.id === "string" ? body.id : "";
    }
    const out = manager.deleteProfile(id);
    sendJson(res, out.ok ? 200 : (out.status || 400), out);
  });

  // 4. POST /api/*/api-observers/profiles/test
  registerBoth("/profiles/test", ["POST"], async (req, res) => {
    let body;
    try { body = await readJsonBody(req); } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      return;
    }
    const out = await manager.testProfile(body);
    const httpStatus = out.ok ? 200 : (out.httpStatus || out.status || 400);
    const { httpStatus: _hs, ...cleanOut } = out;
    sendJson(res, httpStatus, cleanOut);
  });

  // 5. POST /api/*/api-observers/launch
  registerBoth("/launch", ["POST"], async (req, res) => {
    let body;
    try { body = await readJsonBody(req); } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      return;
    }
    const out = await manager.launchSession(body);
    sendJson(res, out.ok ? 200 : (out.status || 400), out);
  });

  // 6. POST /api/*/api-observers/stop
  registerBoth("/stop", ["POST"], async (req, res) => {
    let body;
    try { body = await readJsonBody(req); } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      return;
    }
    const out = manager.stopSession(body);
    sendJson(res, out.ok ? 200 : (out.status || 400), out);
  });

  // 7. POST /api/*/api-observers/send
  registerBoth("/send", ["POST"], async (req, res) => {
    let body;
    try { body = await readJsonBody(req); } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      return;
    }
    const out = await manager.sendMessage(body);
    sendJson(res, out.ok ? 200 : (out.status || 400), out);
  });

  // 8. GET /api/*/api-observers/history?sessionId=...&limit=40
  registerBoth("/history", ["GET"], async (req, res) => {
    const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
    const sessionId = sp.get("sessionId") || "";
    const limit = Number(sp.get("limit") || 40);
    const out = manager.getHistory({ sessionId, limit });
    sendJson(res, out.ok ? 200 : (out.status || 400), out);
  });

  return {
    ...manager,
    dispose() {
      while (disposers.length) {
        try { disposers.pop()?.(); } catch {}
      }
      manager.dispose();
    },
  };
}
