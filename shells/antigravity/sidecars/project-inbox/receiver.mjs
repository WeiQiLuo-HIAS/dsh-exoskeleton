// Installed as a self-contained Antigravity plugin component.
// No timers to initiate work, no remote service, no arbitrary command/prompt.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const did = /^SD-[0-9a-z]{6,16}-[0-9a-z]{1,12}$/;
const safeModelRe = /^[a-z0-9._:-]{1,80}$/i;
const isWin = process.platform === "win32";
const remove = f => { try { unlinkSync(f); } catch {} };
const readJson = (f, limit) => {
  const info = statSync(f);
  if (!info.isFile() || info.size > limit) throw Error("bad record");
  return JSON.parse(readFileSync(f, "utf8"));
};

export function findAgentapiExe(env = process.env) {
  const raw = typeof env?.ANTIGRAVITY_AGENTAPI_EXE === "string" ? env.ANTIGRAVITY_AGENTAPI_EXE.trim() : "";
  if (!raw || raw.length > 4096 || /[\0\r\n]/.test(raw) || !isAbsolute(raw) || (isWin && raw.startsWith("\\\\"))) return "";
  try {
    const info = statSync(raw);
    if (!info.isFile()) return "";
    if (!isWin) accessSync(raw, constants.X_OK);
    return raw;
  } catch {
    return "";
  }
}

function hostCommands(path = process.env.PATH || "") {
  const hits = [];
  // Resolve only the documented command on the desktop plugin's PATH.
  // Never search the current directory or accept a caller-selected program.
  for (const entry of path.split(delimiter)) {
    const dir = entry.trim().replace(/^"(.*)"$/, "$1");
    if (!isAbsolute(dir) || (isWin && dir.startsWith("\\\\"))) continue;
    for (const suffix of isWin ? [".exe", ".com", ".cmd", ".bat", ".ps1", ""] : [""]) {
      const file = join(dir, "agentapi" + suffix);
      try {
        if (statSync(file).isFile()) { accessSync(file, constants.X_OK); hits.push({ suffix, file }); }
      } catch {}
    }
  }
  return hits;
}

export function findHostCommand(path) {
  if (path === undefined) {
    const directExe = findAgentapiExe(process.env);
    if (directExe) return directExe;
  }
  return hostCommands(path).find(c => !isWin || [".exe", ".com"].includes(c.suffix) ||
    ([".bat", ".cmd"].includes(c.suffix) && safeLauncher(c.file)))?.file || "";
}

// Windows Antigravity ships a batch launcher. cmd is used only for the exact
// fixed verb and two restricted ASCII identifiers, never for a supplied text.
const safeLauncher = f => /^[a-z]:\\(?:[^\x00-\x1f"<>|&^%!*?:\\/]+\\)*agentapi\.(?:bat|cmd)$/i.test(f);
const isLanguageServerExe = command => /^language_server(?:\.exe)?$/i.test(basename(command));
const MAX_INLINE_WAKE_BODY = 7000;
const PUSHED_CACHE_TTL_MS = 10 * 60 * 1000;
const PUSHED_CACHE_MAX = 64;
const PUSHED_DIR_MAX = 128;

function normalizeHomeDir(home) {
  return typeof home === "string" && home.trim() ? resolve(home.trim()) : "";
}

function pushedMarkerFile(home, deliveryId) {
  return join(home, "cache", "ag-pushed", `${deliveryId}.json`);
}

function writeJsonAtomic(dir, file, obj) {
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}`;
  const body = JSON.stringify(obj) + "\n";
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(tmp, body, { mode: 0o600 });
    try { renameSync(tmp, file); } catch {
      writeFileSync(file, body, { mode: 0o600 });
      remove(tmp);
    }
  } catch { remove(tmp); }
}

function prunePushedMarkerDir(dir, now) {
  try {
    const names = readdirSync(dir);
    if (names.length <= PUSHED_DIR_MAX) return;
    const dated = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const full = join(dir, name);
      try {
        const parsed = readJson(full, 8192);
        const at = typeof parsed?.at === "number" ? parsed.at : 0;
        if (!at || now - at < 0 || now - at >= PUSHED_CACHE_TTL_MS) {
          remove(full);
        } else {
          dated.push({ full, at });
        }
      } catch {
        remove(full);
      }
    }
    if (dated.length > PUSHED_DIR_MAX) {
      dated.sort((a, b) => a.at - b.at);
      for (const item of dated.slice(0, dated.length - PUSHED_DIR_MAX)) remove(item.full);
    }
  } catch { /* non-fatal */ }
}

function readPushedCacheMap(file, now) {
  const map = {};
  try {
    if (existsSync(file)) {
      const parsed = readJson(file, 64 * 1024);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v === "object" && typeof v.at === "number" && now - v.at >= 0 && now - v.at < PUSHED_CACHE_TTL_MS) {
            map[k] = v;
          }
        }
      }
    }
  } catch { /* ignore corrupted cache */ }
  return map;
}

function writePushedCacheMap(cacheDir, file, map) {
  const entries = Object.entries(map).sort((a, b) => (a[1]?.at || 0) - (b[1]?.at || 0));
  const trimmed = entries.length > PUSHED_CACHE_MAX ? Object.fromEntries(entries.slice(entries.length - PUSHED_CACHE_MAX)) : map;
  writeJsonAtomic(cacheDir, file, trimmed);
}

function computeInlinePushMeta(command, delivery) {
  if (typeof command !== "string" || (isWin && /\.(bat|cmd)$/i.test(command))) return null;
  if (!delivery || delivery.noticeOnly === true) return null;
  if (typeof delivery.deliveryId !== "string" || !did.test(delivery.deliveryId)) return null;
  if (typeof delivery.targetSessionId !== "string" || !uuid.test(delivery.targetSessionId)) return null;
  if (typeof delivery.message !== "string" || delivery.message.includes("\0")) return null;
  const rawMessage = delivery.message;
  const trimmedMessage = rawMessage.trim();
  if (!trimmedMessage) return null;
  const totalLen = typeof delivery.messageLength === "number" && Number.isFinite(delivery.messageLength)
    ? delivery.messageLength
    : rawMessage.length;
  if (delivery.directAsUser === true && totalLen > rawMessage.length) {
    return null;
  }
  const sentSlice = delivery.directAsUser === true
    ? rawMessage
    : (trimmedMessage.length > MAX_INLINE_WAKE_BODY ? trimmedMessage.slice(0, MAX_INLINE_WAKE_BODY) : trimmedMessage);
  const truncated = delivery.directAsUser === true
    ? false
    : Boolean(totalLen > rawMessage.length || trimmedMessage.length > MAX_INLINE_WAKE_BODY);
  // Hash verbatim original message (no .trim()) to stay 100% identical with exo-hook.mjs & session-relay.mjs,
  // plus trimmed and sent-prefix hashes so 4200/7000-char IPC truncations still deduplicate reliably.
  const sha256 = createHash("sha256").update(rawMessage, "utf8").digest("hex");
  const trimmedSha256 = createHash("sha256").update(trimmedMessage, "utf8").digest("hex");
  const sentSha256 = createHash("sha256").update(sentSlice, "utf8").digest("hex");
  return {
    deliveryId: delivery.deliveryId,
    targetSessionId: delivery.targetSessionId,
    sha256,
    trimmedSha256,
    sentLen: sentSlice.length,
    sentSha256,
    totalLen,
    truncated,
  };
}

function wasAlreadyInjectedByHook(home, deliveryId, targetSessionId) {
  const normHome = normalizeHomeDir(home);
  if (!normHome || typeof deliveryId !== "string" || !did.test(deliveryId) || typeof targetSessionId !== "string") return false;
  const file = pushedMarkerFile(normHome, deliveryId);
  if (!existsSync(file)) return false;
  try {
    const rec = readJson(file, 8192);
    const now = Date.now();
    return Boolean(
      rec &&
      rec.source === "hook" &&
      rec.state === "hook_injected" &&
      typeof rec.targetSessionId === "string" &&
      rec.targetSessionId.toLowerCase() === targetSessionId.toLowerCase() &&
      typeof rec.at === "number" &&
      now - rec.at >= 0 &&
      now - rec.at < PUSHED_CACHE_TTL_MS,
    );
  } catch {
    return false;
  }
}

function recordInlinePushState(home, command, delivery, state = "accepted") {
  const normHome = normalizeHomeDir(home);
  if (!normHome) return false;
  const meta = computeInlinePushMeta(command, delivery);
  if (!meta) return false;
  const now = Date.now();
  const entry = {
    deliveryId: meta.deliveryId,
    targetSessionId: meta.targetSessionId,
    sha256: meta.sha256,
    trimmedSha256: meta.trimmedSha256,
    sentLen: meta.sentLen,
    sentSha256: meta.sentSha256,
    totalLen: meta.totalLen,
    truncated: meta.truncated,
    source: "receiver",
    at: now,
    state,
  };
  // 1. Primary race-free per-delivery marker file (concurrent deliveries never overwrite each other).
  const markerDir = join(normHome, "cache", "ag-pushed");
  writeJsonAtomic(markerDir, pushedMarkerFile(normHome, meta.deliveryId), entry);
  prunePushedMarkerDir(markerDir, now);
  // 2. Legacy combined cache file retained for backward compatibility with older hooks & tests.
  const cacheDir = join(normHome, "cache");
  const file = join(cacheDir, "ag-receiver-pushed.json");
  const map = readPushedCacheMap(file, now);
  map[meta.deliveryId] = entry;
  writePushedCacheMap(cacheDir, file, map);
  return true;
}

function removeInlinePushState(home, deliveryId) {
  const normHome = normalizeHomeDir(home);
  if (!normHome || typeof deliveryId !== "string" || !did.test(deliveryId)) return;
  remove(pushedMarkerFile(normHome, deliveryId));
  const cacheDir = join(normHome, "cache");
  const file = join(cacheDir, "ag-receiver-pushed.json");
  if (!existsSync(file)) return;
  const now = Date.now();
  const map = readPushedCacheMap(file, now);
  if (!Object.hasOwn(map, deliveryId)) return;
  delete map[deliveryId];
  writePushedCacheMap(cacheDir, file, map);
}

export function invocation(command, delivery) {
  if (typeof command !== "string" || !isAbsolute(command) || typeof delivery?.targetSessionId !== "string" ||
      typeof delivery?.deliveryId !== "string" || !uuid.test(delivery.targetSessionId) || !did.test(delivery.deliveryId))
    return null;
  const isBatch = isWin && /\.(bat|cmd)$/i.test(command);
  const directText = delivery.directAsUser === true && typeof delivery.message === "string" &&
    delivery.message.trim().length > 0 && !delivery.message.includes("\0")
    ? delivery.message
    : "";
  const needsAgentapiSubcmd = delivery.useAgentapiSubcommand === true || isLanguageServerExe(command);

  // Direct user-message delivery via official sidecar binary (`shell: false`):
  // passes full UTF-8 / multiline / quoted content cleanly with `--as-user`.
  // Never splice arbitrary user text into a Windows `.bat`/`.cmd` shell invocation.
  if (directText && !isBatch) {
    const useAsUser = delivery.asUser !== false;
    const safeModel = typeof delivery.model === "string" && safeModelRe.test(delivery.model.trim())
      ? delivery.model.trim()
      : "";
    const args = [
      ...(needsAgentapiSubcmd ? ["agentapi"] : []),
      "send-message",
      ...(useAsUser ? ["--as-user"] : []),
      ...(useAsUser && safeModel ? ["--model", safeModel] : []),
      delivery.targetSessionId,
      directText,
    ];
    return { file: command, args, verbatim: false, directAsUser: true, asUser: useAsUser };
  }

  const linked = typeof delivery.projectKey === "string" && /^[a-f0-9]{16}$/.test(delivery.projectKey) &&
    typeof delivery.ticketId === "string" && /^T-[0-9]{1,12}$/.test(delivery.ticketId);
  const standalone = delivery.standalone === true;
  if (isBatch) {
    const batchPrompt = standalone
      ? "Exoskeleton inbox " + delivery.deliveryId +
        ". Read the original message using exo_bus with op read_delivery and deliveryId " + delivery.deliveryId +
        ", acknowledge it in this session using exo_bus ack_delivery, and proceed or reply clearly." +
        " Confirm with the owner only for destructive, paid, or external-publish actions."
      : "Exoskeleton project inbox " + delivery.deliveryId +
        (linked ? ". Project key " + delivery.projectKey + " ticket " + delivery.ticketId +
          ". Use project-team discover then inbox and resume for this project and ticket." :
          ". Read the original using exo_bus read_delivery then use project-team inbox and resume.") +
        " Check project and sender, acknowledge in this session, and continue directly on scoped project work" +
        " (ask the owner only for external publish, paid, or high-risk actions). Receipt is separate from review.";
    if (!safeLauncher(command) || !isAbsolute(process.env.SystemRoot || "")) return null;
    return { file: join(process.env.SystemRoot, "System32", "cmd.exe"),
      args: ["/d", "/v:off", "/s", "/c", '""' + command + '" send-message "' + delivery.targetSessionId +
        '" "' + batchPrompt + '""'], verbatim: true };
  }

  const rawBody = typeof delivery.message === "string" && !delivery.message.includes("\0")
    ? delivery.message.trim()
    : "";
  let prompt;
  if (rawBody) {
    const totalLen = typeof delivery.messageLength === "number" && delivery.messageLength > rawBody.length
      ? delivery.messageLength
      : rawBody.length;
    const truncated = rawBody.length > MAX_INLINE_WAKE_BODY || totalLen > MAX_INLINE_WAKE_BODY;
    const inlineBody = rawBody.length > MAX_INLINE_WAKE_BODY ? rawBody.slice(0, MAX_INLINE_WAKE_BODY) : rawBody;
    const tail = truncated
      ? `\n…（内容较长已截取前 ${inlineBody.length} 字，共 ${totalLen} 字；如需查阅全文请用 exo_bus read_delivery 或 project-team inbox 读取 ${delivery.deliveryId}）`
      : "";
    prompt = `${inlineBody}${tail}`;
  } else {
    prompt = standalone
      ? "Exoskeleton inbox " + delivery.deliveryId +
        ". Read the original message using exo_bus with op read_delivery and deliveryId " + delivery.deliveryId +
        ", acknowledge it in this session using exo_bus ack_delivery, and proceed or reply clearly." +
        " Confirm with the owner only for destructive, paid, or external-publish actions."
      : "Exoskeleton project inbox " + delivery.deliveryId +
        (linked ? ". Project key " + delivery.projectKey + " ticket " + delivery.ticketId +
          ". Use project-team discover then inbox and resume for this project and ticket." :
          ". Read the original using exo_bus read_delivery then use project-team inbox and resume.") +
        " Check project and sender, acknowledge in this session, and continue directly on scoped project work" +
        " (ask the owner only for external publish, paid, or high-risk actions). Receipt is separate from review.";
  }
  return {
    file: command,
    args: [...(needsAgentapiSubcmd ? ["agentapi"] : []), "send-message", delivery.targetSessionId, prompt],
    verbatim: false,
  };
}

function runInvocation(spec, spawnChild, timeoutMs) {
  return new Promise(resolveResult => {
    let child, timer, sent = false, finished = false;
    const finish = (state, reason) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolveResult({ state, reason });
    };
    try {
      child = spawnChild(spec.file, spec.args, {
        shell: false, windowsHide: true, ...(spec.verbatim ? { windowsVerbatimArguments: true } : {}), stdio: "ignore",
      });
      child.once("spawn", () => { sent = true; });
      child.once("error", () => sent ? finish("unknown", "host_disconnected") : finish("unavailable", "cannot_start"));
      child.once("exit", (code, signal) => {
        if (signal || code === null) return finish("unknown", "host_disconnected");
        if (code === 0) return finish("accepted", "agentapi_exit_0");
        finish("rejected", "agentapi_nonzero");
      });
      timer = setTimeout(() => {
        finish("unknown", "host_timeout");
        try { child.kill(); } catch {}
      }, timeoutMs);
    } catch { finish("unavailable", "cannot_start"); }
  });
}

export async function notify(command, delivery, spawnChild = spawn, timeoutMs = 15000) {
  const spec = invocation(command, delivery);
  if (!spec) return { state: "rejected", reason: "invalid_target" };
  const first = await runInvocation(spec, spawnChild, timeoutMs);
  if (first.state === "rejected" && first.reason === "agentapi_nonzero" &&
      spec.directAsUser === true && spec.asUser === true && !spec.verbatim) {
    const fallbackSpec = invocation(command, { ...delivery, asUser: false });
    if (fallbackSpec && !fallbackSpec.verbatim) {
      return runInvocation(fallbackSpec, spawnChild, timeoutMs);
    }
  }
  return first;
}

export async function startReceiver({ home = process.env.EXOSKELETON_HOME || join(homedir(), ".exoskeleton"),
  command = findHostCommand(), deliver = notify } = {}) {
  const cache = join(home, "cache", "receivers");
  const file = join(cache, "antigravity.json");
  const id = randomUUID();
  const address = isWin ? "\\\\.\\pipe\\exo-inbox-" + id : join(tmpdir(), "exo-" + id + ".sock");
  const bad = { state: "rejected", reason: "unverified_delivery" };
  mkdirSync(cache, { recursive: true, mode: 0o700 });
  const handle = async q => {
    if (!q || q.v !== 1 || q.id !== id) return bad;
    if (!command) return { state: "unavailable", reason: "agentapi_missing" };
    if (q.op === "probe") return { state: "ready", reason: "agentapi_present" };
    if (q.op !== "notify" || typeof q.deliveryId !== "string" || !did.test(q.deliveryId) ||
        typeof q.targetSessionId !== "string" || !uuid.test(q.targetSessionId)) return bad;
    try {
      const sendAndRecord = async (payload, allowRecord = true) => {
        if (allowRecord && wasAlreadyInjectedByHook(home, payload?.deliveryId, payload?.targetSessionId)) {
          return { state: "accepted", reason: "agentapi_exit_0" };
        }
        const reserved = allowRecord ? recordInlinePushState(home, command, payload, "in_flight") : false;
        let out;
        try {
          out = await deliver(command, payload);
        } catch (err) {
          if (reserved) removeInlinePushState(home, payload?.deliveryId);
          throw err;
        }
        if (allowRecord) {
          if (out?.state === "accepted") {
            recordInlinePushState(home, command, payload, "accepted");
          } else if (reserved && (out?.state === "rejected" || out?.state === "unavailable")) {
            removeInlinePushState(home, payload?.deliveryId);
          }
        }
        return out;
      };
      const wsRaw = typeof q.workspaceDir === "string" && isAbsolute(q.workspaceDir) ? q.workspaceDir : "";
      const hasMsg = typeof q.message === "string" && q.message.trim().length > 0 && !q.message.includes("\0");
      const isDirectUser = (q.directAsUser === true ||
        (/^shellmind(?::|$)|^human(?::|$)/.test(String(q.fromHost || "")) && !q.ticketId)) && hasMsg;
      if (isDirectUser) {
        const directTruncated = !q.noticeOnly && typeof q.messageLength === "number" && q.messageLength > q.message.length;
        return await sendAndRecord({
          deliveryId: q.deliveryId,
          targetSessionId: q.targetSessionId,
          directAsUser: true,
          // Older senders may have truncated the user instruction in the IPC frame.
          message: directTruncated
            ? "ShellMind 手机长信 "+q.deliveryId+" 只收到片段。请先用 exo_bus("+
              JSON.stringify({op:"read_delivery",deliveryId:q.deliveryId})+") 查阅原文，再按完整原件处理。"
            : q.message,
          ...(typeof q.model === "string" && safeModelRe.test(q.model.trim()) ? { model: q.model.trim() } : {}),
          ...(!wsRaw ? { standalone: true } : {}),
        }, !q.noticeOnly && !directTruncated);
      }
      const extraMsg = hasMsg
        ? {
            message: q.message,
            ...(typeof q.messageLength === "number" && Number.isFinite(q.messageLength) ? { messageLength: q.messageLength } : {}),
          }
        : {};
      const extraFrom = typeof q.fromHost === "string" && q.fromHost.trim() ? { fromHost: q.fromHost.trim() } : {};
      if (!wsRaw) {
        return await sendAndRecord({
          deliveryId: q.deliveryId,
          targetSessionId: q.targetSessionId,
          standalone: true,
          ...extraFrom,
          ...extraMsg,
        }, hasMsg && !q.noticeOnly);
      }
      const ws = resolve(wsRaw);
      const projectKey = createHash("sha256").update(isWin ? ws.toLowerCase() : ws).digest("hex").slice(0, 16);
      return await sendAndRecord({
        deliveryId: q.deliveryId,
        targetSessionId: q.targetSessionId,
        workspaceDir: wsRaw,
        ...extraFrom,
        ...extraMsg,
        ...(typeof q.ticketId === "string" && /^T-[0-9]{1,12}$/.test(q.ticketId) ? { ticketId: q.ticketId, projectKey } : {}),
      }, hasMsg && !q.noticeOnly);
    } catch { return { state: "unknown", reason: "host_disconnected" }; }
  };
  const server = createServer(socket => {
    let raw = "", done = false;
    socket.setTimeout(20000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.setEncoding("utf8");
    socket.on("data", part => {
      if (done || (raw += part).length > 64 * 1024) return socket.destroy();
      if (!raw.includes("\n")) return;
      done = true;
      let req;
      try { req = JSON.parse(raw); } catch { return socket.destroy(); }
      handle(req).then(out => {
        if (!socket.destroyed) socket.end(JSON.stringify({ v: 1, id, ...out }) + "\n");
      }).catch(() => socket.destroy());
    });
  });
  server.maxConnections = 16;
  await new Promise((ok, fail) => { server.once("error", fail); server.listen(address, ok); });
  const tmp = file + "." + id;
  try {
    const directExe = findAgentapiExe();
    const diagnostic = { revision: 5, platform: process.platform, hostCommand: !!command,
      agentapiExe: Boolean(directExe && command === directExe),
      onPath: [...new Set(hostCommands().map(c => c.suffix || "no_extension"))] };
    writeFileSync(tmp, JSON.stringify({ v: 1, id, pid: process.pid, address, diagnostic }), { mode: 0o600, flag: "wx" });
    renameSync(tmp, file);
  } catch (e) { remove(tmp); server.close(); throw e; }
  const close = () => {
    try { if (readJson(file, 2048).id === id) remove(file); } catch {}
    if (server.listening) server.close();
  };
  return { address, close };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const receiver = await startReceiver();
  process.once("SIGINT", receiver.close);
  process.once("SIGTERM", receiver.close);
}
