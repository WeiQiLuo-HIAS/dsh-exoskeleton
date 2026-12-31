// Only the trusted receipt owner supplies the target and original queued prompt.
// Never enumerate threads, resume work, or read Codex storage directly.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { readCodexWakeMessage } from "./codex-return.mjs";

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const letter = /^SD-[a-z0-9]{6,16}-[a-z0-9]{1,12}$/;
const MAX_FRAME = 12 * 1024 * 1024;
const MAX_CODEX_REPLY_CHARS = 64000;
const maxPageBytes = 384 * 1024;
export const DEFAULT_CODEX_READ_TIMEOUT_MS = 15000;
export const DEFAULT_CODEX_IDLE_MS = 90000;

const normalize = text => text.replace(/\r\n/g, "\n").trim();
const fail = reason => ({ state: "unavailable", reason });
const phases = new Set(["final_answer", "commentary", "partial_answer"]);
const threadStates = new Set(["idle", "active", "notLoaded", "systemError"]);
const turnStates = new Set(["inProgress", "completed", "failed", "interrupted"]);
const normalizeFileKey = file => (process.platform === "win32" ? file.toLowerCase() : file);
const RETRYABLE_REUSED_REASONS = new Set(["client_closed", "write_failed", "cannot_start"]);

function safeHeadSlice(str, len) {
  if (len <= 0) return "";
  let end = Math.min(len, str.length);
  if (end > 0 && end < str.length && /[\uD800-\uDBFF]/.test(str[end - 1])) end--;
  return str.slice(0, end);
}

function safeTailSlice(str, len) {
  if (len <= 0) return "";
  let start = Math.max(0, str.length - len);
  if (start > 0 && start < str.length && /[\uDC00-\uDFFF]/.test(str[start])) start++;
  return str.slice(start);
}

export function truncateCodexReplyText(text, maxChars = MAX_CODEX_REPLY_CHARS) {
  if (typeof text !== "string" || text.length <= maxChars) {
    return { text: typeof text === "string" ? text : "", truncated: false };
  }
  const notice = `\n\n……（本条回复共 ${text.length} 字，超出单条展示上限，已保留前后文，完整内容请在电脑原会话查看）……\n\n`;
  if (maxChars <= notice.length + 32) {
    const shortNotice = "\n……（正文已截断）";
    const head = safeHeadSlice(text, Math.max(0, maxChars - shortNotice.length));
    return { text: head + shortNotice, truncated: true };
  }
  const avail = maxChars - notice.length;
  const headLen = Math.floor(avail * 0.7);
  const tailLen = avail - headLen;
  const head = safeHeadSlice(text, headLen);
  const tail = safeTailSlice(text, tailLen);
  return { text: `${head}${notice}${tail}`, truncated: true };
}

function slicePrefixByJsonBytes(str, maxBytes) {
  if (maxBytes <= 0 || !str) return "";
  if (Buffer.byteLength(JSON.stringify(str)) <= maxBytes) return str;
  let lo = 0;
  let hi = str.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const candidate = safeHeadSlice(str, mid);
    if (Buffer.byteLength(JSON.stringify(candidate)) <= maxBytes) lo = mid;
    else hi = mid - 1;
  }
  return safeHeadSlice(str, lo);
}

function sliceSuffixByJsonBytes(str, maxBytes) {
  if (maxBytes <= 0 || !str) return "";
  if (Buffer.byteLength(JSON.stringify(str)) <= maxBytes) return str;
  let lo = 0;
  let hi = str.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const candidate = safeTailSlice(str, mid);
    if (Buffer.byteLength(JSON.stringify(candidate)) <= maxBytes) lo = mid;
    else hi = mid - 1;
  }
  return safeTailSlice(str, lo);
}

function fitHistoryMessageToPageBudget(message, budgetBytes = maxPageBytes) {
  const initialBytes = Buffer.byteLength(JSON.stringify(message));
  if (initialBytes <= budgetBytes) {
    return { message, bytes: initialBytes };
  }
  const totalChars = message.text.length;
  const totalKb = Math.max(1, Math.round(initialBytes / 1024));
  const notice = `\n\n……（本条消息共 ${totalChars} 字 / 约 ${totalKb} KB，超出手机单页容量上限，已保留前后文，完整内容请在电脑原会话查看）……\n\n`;
  const shellBytes = Buffer.byteLength(JSON.stringify({ ...message, text: "", truncated: true }));
  const noticeBytes = Buffer.byteLength(JSON.stringify(notice));
  const textBudget = Math.max(512, budgetBytes - shellBytes - noticeBytes - 64);
  const headBudget = Math.floor(textBudget * 0.7);
  const tailBudget = Math.max(128, textBudget - headBudget);
  let head = slicePrefixByJsonBytes(message.text, headBudget);
  let tail = sliceSuffixByJsonBytes(message.text, tailBudget);
  let candidate = { ...message, text: `${head}${notice}${tail}`, truncated: true };
  let bytes = Buffer.byteLength(JSON.stringify(candidate));
  // Safety shrink loop in case JSON escaping boundaries fluctuate by a few bytes.
  while (bytes > budgetBytes && (head.length > 64 || tail.length > 64)) {
    head = safeHeadSlice(head, Math.floor(head.length * 0.9));
    tail = safeTailSlice(tail, Math.floor(tail.length * 0.9));
    candidate = { ...message, text: `${head}${notice}${tail}`, truncated: true };
    bytes = Buffer.byteLength(JSON.stringify(candidate));
  }
  return { message: candidate, bytes };
}

// Persistent stdio app-server channel pool:
// - Keyed by (spawnChild reference -> normalized file path) so production reuses a single
//   warm process per Codex binary, while injected test mocks stay completely isolated per mock
//   and still share a single process across repeated calls using the same mock.
const channelPools = new WeakMap();
const liveChannels = new Set();

function getPoolForSpawn(spawnChild) {
  let pool = channelPools.get(spawnChild);
  if (!pool) {
    pool = new Map();
    channelPools.set(spawnChild, pool);
  }
  return pool;
}

class PersistentCodexReadChannel {
  constructor(file, spawnChild, idleMs = DEFAULT_CODEX_IDLE_MS) {
    this.file = file;
    this.fileKey = normalizeFileKey(file);
    this.spawnChild = spawnChild;
    this.idleMs = Number.isFinite(idleMs) && idleMs > 0 ? idleMs : DEFAULT_CODEX_IDLE_MS;
    this.proc = null;
    this.closed = false;
    this.dead = false;
    this.initialized = false;
    this.seq = 0;
    this.buffer = "";
    this.active = null;
    this.queue = [];
    this.idleTimer = null;
    this.killTimer = null;
    liveChannels.add(this);
  }

  _removeFromPool() {
    liveChannels.delete(this);
    const pool = channelPools.get(this.spawnChild);
    if (pool && pool.get(this.fileKey) === this) {
      pool.delete(this.fileKey);
    }
  }

  _clearIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  _armIdleTimer() {
    this._clearIdleTimer();
    if (this.dead || this.active || this.queue.length > 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.destroy("idle_timeout");
    }, this.idleMs);
    this.idleTimer.unref?.();
  }

  _ensureProcess() {
    if (this.proc) return true;
    if (this.dead) return false;
    let proc;
    try {
      proc = this.spawnChild(this.file, ["app-server", "--stdio"], {
        windowsHide: true,
        shell: false,
        stdio: ["pipe", "pipe", "ignore"],
      });
    } catch {
      this.destroy("cannot_start");
      return false;
    }
    this.proc = proc;
    proc.once("close", () => {
      this.closed = true;
      clearTimeout(this.killTimer);
      this.killTimer = null;
      this.destroy("client_closed");
    });
    proc.once("error", () => {
      this.destroy("cannot_start");
    });
    proc.stdin.on("error", () => {
      this.destroy("write_failed");
    });
    proc.stdout.on("error", () => {
      this.destroy("read_failed");
    });
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", data => {
      if (this.dead) return;
      const active = this.active;
      if (active) {
        active.bytes += Buffer.byteLength(data);
        if (active.bytes > 3 * MAX_FRAME) {
          this.destroy("read_limit");
          return;
        }
      }
      this.buffer += data;
      let cut;
      while (!this.dead && (cut = this.buffer.indexOf("\n")) >= 0) {
        if (cut > MAX_FRAME) {
          this.destroy("read_limit");
          return;
        }
        const line = this.buffer.slice(0, cut).trim();
        this.buffer = this.buffer.slice(cut + 1);
        if (!line) continue;
        let rpc;
        try {
          rpc = JSON.parse(line);
        } catch {
          this.destroy("invalid_response");
          return;
        }
        if (this.active) {
          this.active.onRpc(rpc);
        }
      }
      if (!this.dead && this.buffer.length > MAX_FRAME) {
        this.destroy("read_limit");
      }
    });
    return true;
  }

  _write(payload) {
    if (this.dead || !this.proc) return false;
    try {
      this.proc.stdin.write(JSON.stringify(payload) + "\n");
      return true;
    } catch {
      this.destroy("write_failed");
      return false;
    }
  }

  destroy(reason = "closed") {
    if (this.dead) return;
    this.dead = true;
    this._clearIdleTimer();
    this._removeFromPool();
    this.buffer = "";
    const cur = this.active;
    this.active = null;
    if (cur) cur.abort(reason);
    const waiting = this.queue.splice(0, this.queue.length);
    for (const item of waiting) {
      item.requeue();
    }
    const proc = this.proc;
    this.proc = null;
    if (proc && !this.closed) {
      try { proc.stdin.end(); } catch {}
      this.killTimer = setTimeout(() => {
        this.killTimer = null;
        try { proc.kill?.(); } catch {}
      }, 450);
      this.killTimer.unref?.();
    }
  }

  _drain() {
    if (this.dead || this.active) return;
    const next = this.queue.shift();
    if (!next) {
      this._armIdleTimer();
      return;
    }
    this._clearIdleTimer();
    next.start();
  }

  run(timeoutMs, runner) {
    return new Promise((resolveRun, rejectRun) => {
      if (this.dead) {
        rejectRun({ requeue: true });
        return;
      }
      this._clearIdleTimer();
      const entry = {
        requeue: () => rejectRun({ requeue: true }),
        start: () => {
          if (this.dead) {
            rejectRun({ requeue: true });
            return;
          }
          const wasInitialized = this.initialized;
          let finished = false;
          let pendingRpc = null;
          let timer = null;

          const finish = (outcome, { destroyReason = null } = {}) => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            timer = null;
            const waiter = pendingRpc;
            pendingRpc = null;
            if (this.active === session) this.active = null;
            if (destroyReason && !this.dead) {
              this.destroy(destroyReason);
            }
            if (waiter) waiter.reject(new ChannelAbortError(destroyReason || "aborted"));
            resolveRun({ outcome, wasInitialized });
            if (!this.dead) this._drain();
          };

          const session = {
            bytes: 0,
            onRpc: rpc => {
              if (finished || !pendingRpc) return;
              if (rpc?.id !== pendingRpc.id || rpc.method) return;
              const waiter = pendingRpc;
              pendingRpc = null;
              waiter.resolve(rpc);
            },
            abort: reason => {
              finish({ ok: false, transportError: reason });
            },
          };

          this.active = session;
          timer = setTimeout(() => {
            finish({ ok: false, transportError: "read_timeout" }, { destroyReason: "read_timeout" });
          }, timeoutMs);
          timer.unref?.();

          if (!this._ensureProcess()) {
            // destroy("cannot_start") already aborted `session` if it was active
            finish({ ok: false, transportError: "cannot_start" });
            return;
          }

          const rpcRequest = (method, params) => new Promise((resolveRpc, rejectRpc) => {
            if (finished || this.dead) return rejectRpc(new ChannelAbortError("client_closed"));
            const id = ++this.seq;
            pendingRpc = { id, resolve: resolveRpc, reject: rejectRpc };
            if (!this._write({ id, method, params })) {
              if (pendingRpc && pendingRpc.id === id) pendingRpc = null;
              rejectRpc(new ChannelAbortError("write_failed"));
            }
          });

          const notify = (method, params = {}) => {
            if (finished || this.dead) return false;
            return this._write({ method, params });
          };

          (async () => {
            try {
              if (!this.initialized) {
                const initRpc = await rpcRequest("initialize", {
                  clientInfo: { name: "exo_mobile_read", title: "Exoskeleton", version: "0.6.0" },
                  capabilities: null,
                });
                if (finished) return;
                if (initRpc.error || !initRpc.result) {
                  const reason = initRpc.error?.code === -32601 ? "unsupported_client" : "read_failed";
                  return finish({ ok: false, transportError: reason }, { destroyReason: reason });
                }
                if (!notify("initialized", {})) return;
                this.initialized = true;
              }
              const value = await runner({
                rpc: rpcRequest,
                destroy: reason => {
                  if (!this.dead) this.destroy(reason);
                },
              });
              finish({ ok: true, value });
            } catch (err) {
              if (err instanceof ChannelAbortError) {
                finish({ ok: false, transportError: err.reason });
              } else {
                finish({ ok: false, error: err });
              }
            }
          })();
        },
      };

      this.queue.push(entry);
      if (!this.active) this._drain();
    });
  }
}

class ChannelAbortError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

function getOrCreateChannel(file, spawnChild, idleMs) {
  const pool = getPoolForSpawn(spawnChild);
  const key = normalizeFileKey(file);
  let channel = pool.get(key);
  if (!channel || channel.dead) {
    channel = new PersistentCodexReadChannel(file, spawnChild, idleMs);
    pool.set(key, channel);
  }
  return channel;
}

async function runOnReadChannel(file, spawnChild, timeoutMs, idleMs, runner) {
  let retriedAfterReusedDrop = false;
  for (let hop = 0; hop < 4; hop++) {
    const channel = getOrCreateChannel(file, spawnChild, idleMs);
    try {
      const { outcome, wasInitialized } = await channel.run(timeoutMs, runner);
      if (
        !outcome.ok
        && outcome.transportError
        && wasInitialized
        && !retriedAfterReusedDrop
        && RETRYABLE_REUSED_REASONS.has(outcome.transportError)
      ) {
        retriedAfterReusedDrop = true;
        continue;
      }
      return outcome;
    } catch (signal) {
      if (signal && signal.requeue === true) continue;
      throw signal;
    }
  }
  return { ok: false, transportError: "client_closed" };
}

export function closeCodexReadChannels(file, spawnChild) {
  if (file && spawnChild) {
    const pool = channelPools.get(spawnChild);
    const ch = pool?.get(normalizeFileKey(file));
    if (ch) ch.destroy("manual_close");
    return;
  }
  const targetKey = typeof file === "string" && file ? normalizeFileKey(file) : "";
  for (const ch of [...liveChannels]) {
    if (spawnChild && ch.spawnChild !== spawnChild) continue;
    if (targetKey && ch.fileKey !== targetKey) continue;
    ch.destroy("manual_close");
  }
}

/**
 * Execute an arbitrary read-only JSON-RPC sequence on the shared persistent
 * `codex app-server --stdio` channel for `file` (used by `codex-mobile.mjs` metadata
 * lookups so `metadata + history` reuse the exact same warm process).
 */
export async function callCodexReadChannel(
  file,
  operation,
  spawnChild = spawn,
  timeoutMs = DEFAULT_CODEX_READ_TIMEOUT_MS,
  options = {},
) {
  if (typeof file !== "string" || !isAbsolute(file)) throw Error("no_client");
  const outcome = await runOnReadChannel(
    file,
    spawnChild,
    timeoutMs,
    options?.idleMs ?? DEFAULT_CODEX_IDLE_MS,
    async ({ rpc, destroy }) => {
      const invoke = async (method, params) => {
        const res = await rpc(method, params);
        if (res.error) {
          if (res.error.code === -32601) destroy("unsupported_client");
          const err = Error("rpc_rejected");
          if (res.error.code !== undefined) err.code = res.error.code;
          if (typeof res.error.message === "string") err.rpcMessage = res.error.message;
          throw err;
        }
        return res.result;
      };
      return operation(invoke, { transport: "persistent_stdio" });
    },
  );
  if (outcome.ok) return outcome.value;
  if (outcome.error) throw outcome.error;
  throw Error(outcome.transportError || "read_failed");
}

// The old receipt window may drop the plaintext, never part of a prompt.
// Keep the same line-ending/outer-whitespace rules for both representations.
export function promptDigest(text) {
  return createHash("sha256").update(JSON.stringify(normalize(text))).digest("hex");
}
export function isDeliveryPrompt(text, deliveryId, format) {
  if (typeof text !== "string" || text.length > 100000 || !letter.test(deliveryId)) return false;
  const prompt = normalize(text);
  if (format === "plain") return prompt.length > 0;
  if (format === "dated") return /^(来自电脑|来自手机) · [^\n]+\n./s.test(prompt);
  return ["ShellMind 手机来信", "外骨骼桌面来信", "外骨骼群消息"].some(origin =>
    prompt.startsWith("【" + origin + " " + deliveryId + "】\n"));
}
function matches(item, receipt, turnId) {
  if (receipt.turn && receipt.turn !== turnId) return false;
  const parts = item.content;
  if (!Array.isArray(parts) || !parts.length ||
      !parts.every(p => p?.type === "text" && typeof p.text === "string")) return false;
  const text = parts.map(p => p.text).join("");
  if (receipt.plain) {
    // A steer may share its turn and body with another delivery.
    // A new turn, unlike a steer, has its own server-issued identity.
    if (item.clientUserMessageId != null) {
      if (item.clientUserMessageId !== receipt.deliveryId) return false;
    } else if (item.id !== receipt.deliveryId && !(receipt.startsTurn && receipt.turn === turnId)) return false;
    return promptDigest(text) === receipt.digest;
  }
  return receipt.prompt !== undefined ? normalize(text) === receipt.prompt :
    isDeliveryPrompt(text, receipt.deliveryId, receipt.format) && promptDigest(text) === receipt.digest;
}

function displayableAgent(item) {
  const mod = item.moderation;
  return item.type === "agentMessage" && (item.delivery == null || item.delivery === "async") && !mod?.moderated &&
    (!mod?.display || mod.display.mode === "show") && (phases.has(item.phase) || item.phase == null) &&
    typeof item.text === "string";
}

function visible(item) {
  return displayableAgent(item) && item.text.trim();
}

// Items arrive newest first. Keep only the segment between two user inputs
// in the same turn, even if its messages and input arrive on different pages.
function scan(receipt) {
  const startTurn = receipt.plain && receipt.startsTurn && receipt.turn;
  let candidate, turn, message, finalMessage, laterInput;
  const visit = entry => {
    const { turnId, item } = entry || {};
    if (!item || typeof turnId !== "string" || !turnId) return fail("invalid_items");
    if (startTurn && turnId !== startTurn) return candidate;
    if (turn !== turnId) {
      turn = turnId;
      message = finalMessage = null;
      laterInput = false;
    }

    if (item.type === "agentMessage") {
      // A hidden answer must never expose a different, older answer. Empty
      // visible messages, tool output and reasoning are not independent replies.
      if (finalMessage) return;
      if (!displayableAgent(item)) {
        finalMessage = { hidden: true };
        message ||= finalMessage;
      } else if (item.text.trim() && (!message || item.phase === "final_answer" || item.phase == null)) {
        const part = { phase: item.phase, text: item.text };
        message ||= part;
        if (item.phase === "final_answer" || item.phase == null) finalMessage = part;
      }
      return;
    }
    if (item.type !== "userMessage") return;
    const segment = matches(item, receipt, turnId) ? { turnId, message, finalMessage, laterInput } : undefined;
    message = finalMessage = null;
    laterInput = true;
    if (!startTurn) return segment;
    // Only the oldest input can be the turn/start reservation. A later
    // identical steer must not inherit its identity, including across pages.
    candidate = segment;
  };
  visit.finish = () => candidate;
  return visit;
}

// A read-only app-server can report an ongoing desktop turn as interrupted
// without an end time. Only a confirmed header may set the session state.
function confirmedStatus(turn, threadStatus) {
  if (!turnStates.has(turn?.status)) return undefined;
  if (threadStatus === "notLoaded" && turn.status === "interrupted" && turn.completedAt == null) return undefined;
  return turn.status;
}

function scanItems({ message: latest, finalMessage, laterInput }, header, threadStatus) {
  if (!header) return fail("turn_unconfirmed");
  const { status: turnStatus } = header;
  const uncertain = !confirmedStatus(header, threadStatus);
  if (turnStatus === "failed" || (turnStatus === "interrupted" && !uncertain)) {
    return { state: "failed", reason: "turn_" + turnStatus, turnStatus };
  }
  // Later progress remains progress while the target turn is still active.
  const message = turnStatus === "completed" ? finalMessage || latest : latest;
  if (message?.hidden) return { state: "unavailable", reason: "reply_not_visible", turnStatus };
  const final = message && (message.phase === "final_answer" || (turnStatus === "completed" && !message.phase));
  if (turnStatus === "completed" && !final) {
    return { state: "completed", noReply: true, reason: laterInput ? "later_input" : "no_final_answer", turnStatus };
  }
  if (!message) return { state: "pending", reason: laterInput ? "later_input" :
    uncertain ? "turn_unconfirmed" : "awaiting_reply", turnStatus };
  // Leading indentation and trailing line breaks may be part of Markdown.
  const bounded = truncateCodexReplyText(message.text, MAX_CODEX_REPLY_CHARS);
  const reply = bounded.text;
  return final
    ? { state: "replied", reason: "final_answer", turnStatus, reply, ...(bounded.truncated ? { truncated: true } : {}) }
    : { state: "pending", partial: true, reason: "progress", turnStatus, reply, ...(bounded.truncated ? { truncated: true } : {}) };
}

// app-server summary omits queued inputs inside an existing turn. Read only
// headers for turn status, then page recent items until the exact input.
export function readCodexMobile(file, d, spawnChild = spawn, timeoutMs = DEFAULT_CODEX_READ_TIMEOUT_MS, options = {}) {
  if (typeof file !== "string" || !isAbsolute(file)) return Promise.resolve(fail("codex_missing"));
  const { targetSessionId: threadId, deliveryId, expectedPrompt, expectedPromptDigest } = d || {};
  const full = expectedPrompt !== undefined;
  if (typeof threadId !== "string" || typeof deliveryId !== "string" || !uuid.test(threadId) ||
      !letter.test(deliveryId) || (full
        ? expectedPromptDigest !== undefined || !isDeliveryPrompt(expectedPrompt, deliveryId, d.promptFormat)
        : typeof expectedPromptDigest !== "string" || !/^[a-f0-9]{64}$/.test(expectedPromptDigest))) {
    return Promise.resolve({ state: "rejected", reason: "invalid_receipt" });
  }
  const receipt = d.promptFormat === "plain"
    ? {plain:true, deliveryId, turn:d.expectedTurnId, startsTurn:d.startsTurn === true,
       digest: full ? promptDigest(expectedPrompt) : expectedPromptDigest}
    : full ? { prompt: normalize(expectedPrompt), turn: d.expectedTurnId }
      : { deliveryId, digest: expectedPromptDigest, format: d.promptFormat, turn: d.expectedTurnId };
  return readClient(file, threadId, receipt, null, spawnChild, timeoutMs, options);
}

async function readClient(file, threadId, receipt, history, spawnChild, timeoutMs, options = {}) {
  let threadStatus, latestTurnStatus;
  const wrap = res => ({
    ...res,
    ...(threadStatus ? { threadStatus } : {}),
    ...(latestTurnStatus ? { latestTurnStatus } : {}),
  });

  const outcome = await runOnReadChannel(
    file,
    spawnChild,
    timeoutMs,
    options?.idleMs ?? DEFAULT_CODEX_IDLE_MS,
    async ({ rpc, destroy }) => {
      // A dropped warm channel may restart this read from page one. Never
      // combine an earlier connection's reply candidate with the retry.
      threadStatus = latestTurnStatus = undefined;
      const visit = receipt && scan(receipt);
      const dialogue = history?.dialogue;
      const statuses = dialogue?.statuses || new Map();
      const cursors = new Set();
      let pages = 0;

      const checkRpc = res => {
        if (res.error || !res.result) {
          const reason = res.error?.code === -32601 ? "unsupported_client" : "read_failed";
          destroy(reason);
          return { err: fail(reason) };
        }
        return { result: res.result };
      };

      const readRes = checkRpc(await rpc("thread/read", { threadId, includeTurns: false }));
      if (readRes.err) return readRes.err;
      if (readRes.result.thread?.id !== threadId) return { state: "rejected", reason: "wrong_thread" };
      const type = readRes.result.thread.status?.type;
      if (threadStates.has(type)) threadStatus = type;

      // Item pages and turn headers have independent cursors. Only fetch
      // older headers once the exact input has been identified.
      const turnCursors = new Set();
      let turnCursor = dialogue?.next;
      const headerPage = async () => {
        if (turnCursors.has(turnCursor) || turnCursors.size >= 12) return fail("turn_unconfirmed");
        turnCursors.add(turnCursor);
        const turnsRes = checkRpc(await rpc("thread/turns/list", {
          threadId,
          limit: 64,
          sortDirection: "desc",
          itemsView: "notLoaded",
          ...(turnCursor ? { cursor: turnCursor } : {}),
        }));
        if (turnsRes.err) return turnsRes.err;
        if (!Array.isArray(turnsRes.result.data)) return fail("invalid_result");
        for (const turn of turnsRes.result.data) {
          if (typeof turn?.id === "string" && turnStates.has(turn.status) && !statuses.has(turn.id)) {
            statuses.set(turn.id, { status: turn.status, completedAt: turn.completedAt });
          }
        }
        if (turnCursors.size === 1) latestTurnStatus = confirmedStatus(turnsRes.result.data[0], threadStatus);
        turnCursor = typeof turnsRes.result.nextCursor === "string" ? turnsRes.result.nextCursor : undefined;
        if (dialogue) Object.assign(dialogue, { loaded: true, next: turnCursor });
      };
      if (dialogue) {
        if (!dialogue.loaded) {
          const error = await headerPage();
          if (error) return error;
        }
      } else if (history?.live) {
        // The head of a conversation can be newer than the selected receipt.
        // Do not load transcripts or fail the history if an older host lacks
        // the optional status operation.
        const head = await rpc("thread/turns/list", {
          threadId, limit: 1, sortDirection: "desc", itemsView: "notLoaded",
        });
        if (!head.error) latestTurnStatus = confirmedStatus(head.result?.data?.[0], threadStatus);
      } else if (!history) {
        const error = await headerPage();
        if (error) return error;
      }
      const resolveSegment = async segment => {
        if (!segment) return { state: "pending", reason: "prompt_not_seen" };
        if (segment.state === "unavailable") return segment;
        while (!statuses.has(segment.turnId) && turnCursor) {
          const error = await headerPage();
          if (error) return error;
        }
        return scanItems(segment, statuses.get(segment.turnId), threadStatus);
      };

      let cursor = history ? history.cursor : undefined;
      while (true) {
        if (history && pages >= 12) return history.done(cursor);
        if (pages >= 12 || (cursor && cursors.has(cursor))) {
          return { state: "pending", reason: "history_limit" };
        }
        pages++;
        const currentCursor = cursor;
        if (cursor) cursors.add(cursor);

        const listRes = checkRpc(await rpc("thread/items/list", {
          threadId,
          sortDirection: "desc",
          limit: 80,
          ...(cursor ? { cursor } : {}),
        }));
        if (listRes.err) return listRes.err;
        if (!Array.isArray(listRes.result.data)) return fail("invalid_result");

        if (history) {
          // Read each header page at most once per private-dialogue lookup.
          // In particular a stopped turn must not be paired to the next reply.
          if (dialogue) {
            const last = listRes.result.data.findLast(row =>
              row?.item?.type === "userMessage" || row?.item?.type === "agentMessage");
            while (last && turnCursor && !statuses.has(last.turnId)) {
              const error = await headerPage();
              if (error) return error;
            }
          }
          const page = history.page(listRes.result.data, currentCursor);
          if (page) return page;
          if (typeof listRes.result.nextCursor === "string" && listRes.result.nextCursor) {
            cursor = listRes.result.nextCursor;
            continue;
          }
          return history.done();
        }

        for (const entry of listRes.result.data) {
          const segment = visit(entry);
          if (segment) return resolveSegment(segment);
        }
        if (typeof listRes.result.nextCursor === "string" && listRes.result.nextCursor) {
          cursor = listRes.result.nextCursor;
          continue;
        }
        if (listRes.result.nextCursor != null && listRes.result.nextCursor !== "") return fail("invalid_result");
        return resolveSegment(visit.finish());
      }
    },
  );

  if (outcome.ok) return wrap(outcome.value);
  return wrap(fail(outcome.transportError || "read_failed"));
}

// Keep opaque upstream cursors in memory for a short time. No message content
// is cached. A cursor for one selected thread cannot read any other thread.
const bookmarks = new Map();
const historyError = reason => ({ ok: false, messages: [], reason });
// Use the exact timestamp emitted by sendCodexMobile, including the suffix
// used for multiple sends within one second. Never edit the stored prompt.
const datedHeader = /^来自(手机|电脑) · \d{4}\/\d{1,2}\/\d{1,2} \d{1,2}:\d{2}:\d{2}(?: · 第\d+条)?\r?\n/u;
const roomHeader = /^【(?:@你|全员消息)】([^\r\n]{1,120}) 在「([^\r\n]{1,200})」(?:向全群发言|回复你|点名向你(?:等 \d+ 人)?(?:回复|发来消息))：\r?\n/u;
const sourceDigest = Symbol.for("exo.codex.sourceDigest");

function presentInput(id, text) {
  const relay = readCodexWakeMessage(text);
  if (relay) {
    const from = relay.relayMeta.fromHost;
    const label = { antigravity: "反重力", codex: "Codex", dsh: "DSH" }[from.toLowerCase()];
    const sourceLabel = typeof label === "string" ? label : from;
    return { id, role: "assistant", phase: "commentary", origin: "collaboration", sourceLabel,
      text: relay.text, relayMeta: { ...relay.relayMeta, senderName: sourceLabel } };
  }
  const room = roomHeader.exec(text);
  if (room) {
    const [, senderName, projectName] = room;
    const body = text.slice(room[0].length).replace(
      /^另附技术明细，取完整原件与明细：'\{[^\r\n]+\}' \| node scripts\/exo-room\.mjs history\r?$/mu,
      "另附技术明细，可在原群查看。");
    return { id, role: "assistant", phase: "commentary", origin: "collaboration", sourceLabel: senderName,
      text: body, relayMeta: { isInternalRelay: true, senderName, projectName } };
  }
  const dated = datedHeader.exec(text);
  const msg = { id, role: "user", phase: "user", text };
  if (dated && text.slice(dated[0].length).trim()) {
    msg.text = text.slice(dated[0].length);
    msg.origin = dated[1] === "手机" ? "mobile" : "desktop";
    msg.sourceLabel = dated[1];
  }
  return msg;
}

export function publicInput(id, item, text) {
  const msg = presentInput(id, text);
  if (typeof item.clientUserMessageId === "string" && letter.test(item.clientUserMessageId)) {
    msg.deliveryId = item.clientUserMessageId;
  }
  // For local matching before the JSON boundary. Never send a hash to the UI.
  msg[sourceDigest] = promptDigest(text);
  return msg;
}

function publicMessage({ turnId, item }) {
  if (typeof turnId !== "string" || typeof item?.id !== "string" || !item.id) return null;
  const id = createHash("sha256").update(JSON.stringify([turnId, item.id])).digest("hex").slice(0, 24);
  if (item.type === "userMessage" && Array.isArray(item.content)) {
    const text = item.content.filter(p => p?.type === "text" && typeof p.text === "string").map(p => p.text).join("");
    if (text.trim()) return publicInput(id, item, text);
  }
  if (!visible(item)) return null;
  return { id, role: "assistant", phase: !item.phase || item.phase === "final_answer" ? "final_answer" : "commentary", text: item.text };
}

export async function readCodexHistory(file, d, spawnChild = spawn, timeoutMs = DEFAULT_CODEX_READ_TIMEOUT_MS, options = {}) {
  if (typeof file !== "string" || !isAbsolute(file)) return historyError("codex_missing");
  const { targetSessionId: threadId, cursor } = d || {};
  const key = Symbol.for("exo.dialogue"), dialogue = d?.[key];
  if (typeof threadId !== "string" || !uuid.test(threadId)) return historyError("invalid_thread");
  const prior = bookmarks.get(cursor);
  if (cursor != null && cursor !== "" && (!prior || prior.threadId !== threadId || prior.until <= Date.now())) {
    return historyError("invalid_cursor");
  }
  let anchor = prior?.anchor, size = 0, final = prior?.final;
  const messages = [], seen = new Set();
  const done = (position, resumeAt) => {
    if (anchor) return historyError("stale_cursor");
    const out = { ok: true, messages: messages.reverse() };
    if (position || resumeAt) {
      while (bookmarks.size >= 256) bookmarks.delete(bookmarks.keys().next().value);
      out.nextCursor = randomUUID();
      bookmarks.set(out.nextCursor, { threadId, position, anchor: resumeAt, final, until: Date.now() + 30 * 60000 });
    }
    return out;
  };
  const page = (rows, position) => {
    for (const row of rows) {
      const rawMessage = publicMessage(row);
      if (anchor && anchor !== rawMessage?.id) continue;
      if (row.turnId !== final?.turnId || row.item?.type === "userMessage") final = undefined;
      if (!rawMessage || seen.has(rawMessage.id)) continue;
      anchor = undefined;
      // Newest first. Suppress only a repeat in the same answer segment.
      // An independent update or an identical answer to another user is real.
      if (final && rawMessage.phase === "commentary" && promptDigest(rawMessage.text) === final.digest) continue;
      const fitted = fitHistoryMessageToPageBudget(rawMessage, maxPageBytes);
      const message = fitted.message;
      if (dialogue) {
        const status = dialogue.statuses.get(row.turnId)?.status;
        message[key] = { turnId: row.turnId, status, incomplete: !status,
          ...(message.truncated ? { text: rawMessage.text } : {}) };
      }
      const bytes = fitted.bytes;
      if (messages.length === 24 || size + bytes > maxPageBytes) {
        if (!messages.length) {
          // Even in pathological edge cases, keep a truncated message rather than blanking the whole page.
          size += bytes;
          seen.add(message.id);
          messages.push(message);
          return done(position, undefined);
        }
        return done(position, message.id);
      }
      if (message.phase === "final_answer") final = { turnId: row.turnId, digest: promptDigest(rawMessage.text) };
      size += bytes;
      seen.add(message.id);
      messages.push(message);
    }
  };
  const live = !prior && options.includeRunState === true;
  const result = await readClient(file, threadId, null, { page, done, cursor: prior?.position, live, dialogue }, spawnChild, timeoutMs, options);
  if (result.ok !== true) return historyError(result.reason || "read_failed");
  const { messages: items, nextCursor } = result;
  return { ok: true, messages: items, ...(nextCursor ? { nextCursor } : {}),
    ...(live && result.threadStatus ? { threadStatus: result.threadStatus } : {}),
    ...(live && result.latestTurnStatus ? { latestTurnStatus: result.latestTurnStatus } : {}) };
}
