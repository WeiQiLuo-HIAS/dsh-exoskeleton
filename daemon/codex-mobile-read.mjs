// Only the trusted receipt owner supplies the target and original queued prompt.
// Never enumerate threads, resume work, or read Codex storage directly.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const letter = /^SD-[a-z0-9]{6,16}-[a-z0-9]{1,12}$/;
const MAX_FRAME = 12 * 1024 * 1024;
const normalize = text => text.replace(/\r\n/g, "\n").trim();
const fail = reason => ({ state: "unavailable", reason });
const phases = new Set(["final_answer", "commentary", "partial_answer"]);
const threadStates = new Set(["idle", "active", "notLoaded", "systemError"]);
const turnStates = new Set(["inProgress", "completed", "failed", "interrupted"]);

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
  const parts = item.content;
  if (!Array.isArray(parts) || !parts.length ||
      !parts.every(p => p?.type === "text" && typeof p.text === "string")) return false;
  const text = parts.map(p => p.text).join("");
  if (receipt.plain) {
    if (receipt.turn && receipt.turn !== turnId) return false;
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

function visible(item) {
  const mod = item.moderation;
  return item.type === "agentMessage" && (item.delivery == null || item.delivery === "async") && !mod?.moderated &&
    (!mod?.display || mod.display.mode === "show") && (phases.has(item.phase) || item.phase == null) &&
    typeof item.text === "string" && item.text.trim();
}

// Items arrive newest first. A later input, another turn, or a hidden answer
// prevents unrelated content becoming the reply to an older receipt.
function scan(receipt) {
  const visit = scanItems(receipt);
  if (!receipt.plain || !receipt.startsTurn || !receipt.turn) return visit;
  // Items are newest first. Only the oldest input of this turn can be the
  // turn/start reservation. A later identical steer must not take its reply.
  let candidate;
  const firstInput = (entry, statuses, threadStatus) => {
    if (entry.turnId !== receipt.turn) return candidate;
    if (entry.item?.type !== "userMessage") return visit(entry, statuses, threadStatus);
    candidate = visit(entry, statuses, threadStatus);
    visit.endInput();
  };
  firstInput.finish = () => candidate;
  return firstInput;
}

function scanItems(receipt) {
  let turn, message, boundary;
  const visit = ({ turnId, item }, statuses, threadStatus) => {
    if (!item || typeof turnId !== "string") return fail("invalid_items");
    if (turn !== turnId) {
      turn = turnId;
      message = null;
      boundary = false;
    }
    if (item.type === "agentMessage" && !message) {
      message = visible(item) ? { phase: item.phase, text: item.text } : { hidden: true };
    }
    if (item.type !== "userMessage") return;
    if (!matches(item, receipt, turnId)) {
      visit.endInput();
      return;
    }
    const header = statuses.get(turn);
    if (!header) return fail("turn_unconfirmed");
    const { status: turnStatus, completedAt } = header;
    // A second read-only app-server can mark an ongoing desktop turn as
    // interrupted without a completion timestamp. Do not claim it stopped.
    const uncertain = threadStatus === "notLoaded" && turnStatus === "interrupted" && completedAt == null;
    if (turnStatus === "failed" || (turnStatus === "interrupted" && !uncertain)) {
      return { state: "failed", reason: "turn_" + turnStatus, turnStatus };
    }
    if (message?.hidden) return { state: "unavailable", reason: "reply_not_visible", turnStatus };
    if (!message) return { state: "pending", reason: boundary ? "later_input" :
      uncertain ? "turn_unconfirmed" : "awaiting_reply", turnStatus };
    const final = message.phase === "final_answer" || (turnStatus === "completed" && !message.phase);
    if (!final && turnStatus === "completed") return { state: "pending", reason: "no_final_answer", turnStatus };
    // Leading indentation and trailing line breaks may be part of Markdown.
    const reply = message.text;
    if (reply.length > 64000) return { state: "unavailable", reason: "reply_too_large", turnStatus };
    return final ? { state: "replied", reason: "final_answer", turnStatus, reply }
      : { state: "pending", partial: true, reason: "progress", turnStatus, reply };
  };
  visit.endInput = () => { message = null; boundary = true; };
  return visit;
}

// app-server summary omits queued inputs inside an existing turn. Read only
// headers for turn status, then page recent items until the exact input.
export function readCodexMobile(file, d, spawnChild = spawn, timeoutMs = 8500) {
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
    : full ? { prompt: normalize(expectedPrompt) } : { deliveryId, digest: expectedPromptDigest, format:d.promptFormat };
  return readClient(file, threadId, scan(receipt), null, spawnChild, timeoutMs);
}

function readClient(file, threadId, visit, history, spawnChild, timeoutMs) {
  return new Promise(resolve => {
    let proc, timer, killTimer, closed = false, done = false;
    let buffer = "", bytes = 0, id = 0, pages = 0, threadStatus, latestTurnStatus, currentCursor;
    const statuses = new Map(), cursors = new Set();
    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      buffer = "";
      if (proc && !closed) {
        try { proc.stdin.end(); } catch {}
        killTimer = setTimeout(() => { try { proc.kill(); } catch {} }, 450);
        killTimer.unref?.();
      }
      resolve({ ...result, ...(threadStatus ? { threadStatus } : {}), ...(latestTurnStatus ? { latestTurnStatus } : {}) });
    };
    const write = payload => proc.stdin.write(JSON.stringify(payload) + "\n");
    const request = (method, params) => write({ id: ++id, method, params });
    const next = cursor => {
      if (history && pages >= 12) return finish(history.done(cursor));
      if (pages >= 12 || (cursor && cursors.has(cursor))) return finish({ state: "pending", reason: "history_limit" });
      pages++;
      currentCursor = cursor;
      if (cursor) cursors.add(cursor);
      request("thread/items/list", { threadId, sortDirection: "desc", limit: 80, ...(cursor ? { cursor } : {}) });
    };
    const receive = rpc => {
      if (rpc?.id !== id || rpc.method) return;
      if (rpc.error || !rpc.result) return finish(fail(rpc.error?.code === -32601 ? "unsupported_client" : "read_failed"));
      const { result } = rpc;
      if (id === 1) {
        write({ method: "initialized", params: {} });
        request("thread/read", { threadId, includeTurns: false });
      } else if (id === 2) {
        if (result.thread?.id !== threadId) return finish({ state: "rejected", reason: "wrong_thread" });
        const type = result.thread.status?.type;
        if (threadStates.has(type)) threadStatus = type;
        if (history) return next(history.cursor);
        request("thread/turns/list", { threadId, limit: 64, sortDirection: "desc", itemsView: "notLoaded" });
      } else if (!Array.isArray(result.data)) return finish(fail("invalid_result"));
      else if (history) {
        const page = history.page(result.data, currentCursor);
        if (page) return finish(page);
        if (typeof result.nextCursor === "string" && result.nextCursor) return next(result.nextCursor);
        finish(history.done());
      }
      else if (id === 3) {
        for (const turn of result.data) {
          if (typeof turn?.id === "string" && turnStates.has(turn.status)) {
            statuses.set(turn.id, { status: turn.status, completedAt: turn.completedAt });
          }
        }
        latestTurnStatus = statuses.get(result.data[0]?.id)?.status;
        next();
      } else {
        for (const entry of result.data) {
          const answer = visit(entry, statuses, threadStatus);
          if (answer) return finish(answer);
        }
        if (typeof result.nextCursor === "string" && result.nextCursor) next(result.nextCursor);
        else finish(visit.finish?.() ?? { state: "pending", reason: "prompt_not_seen" });
      }
    };
    try {
      proc = spawnChild(file, ["app-server", "--stdio"], {
        windowsHide: true, shell: false, stdio: ["pipe", "pipe", "ignore"],
      });
      timer = setTimeout(() => finish(fail("read_timeout")), timeoutMs);
      proc.once("close", () => { closed = true; clearTimeout(killTimer); finish(fail("client_closed")); });
      proc.once("error", () => finish(fail("cannot_start")));
      proc.stdin.on("error", () => finish(fail("write_failed")));
      proc.stdout.on("error", () => finish(fail("read_failed")));
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", data => {
        if (done) return;
        bytes += Buffer.byteLength(data);
        if (bytes > 3 * MAX_FRAME) return finish(fail("read_limit"));
        buffer += data;
        let cut;
        while (!done && (cut = buffer.indexOf("\n")) >= 0) {
          if (cut > MAX_FRAME) return finish(fail("read_limit"));
          const line = buffer.slice(0, cut).trim();
          buffer = buffer.slice(cut + 1);
          if (!line) continue;
          try { receive(JSON.parse(line)); } catch { finish(fail("invalid_response")); }
        }
        if (buffer.length > MAX_FRAME) finish(fail("read_limit"));
      });
      request("initialize", { clientInfo: { name: "exo_mobile_read", title: "Exoskeleton", version: "0.6.0" }, capabilities: null });
    } catch { finish(fail("cannot_start")); }
  });
}

// Keep opaque upstream cursors in memory for a short time. No message content
// is cached. A cursor for one selected thread cannot read any other thread.
const bookmarks = new Map();
const historyError = reason => ({ ok: false, messages: [], reason });
const maxPageBytes = 384 * 1024;
function publicMessage({ turnId, item }) {
  if (typeof turnId !== "string" || typeof item?.id !== "string" || !item.id) return null;
  const id = createHash("sha256").update(JSON.stringify([turnId, item.id])).digest("hex").slice(0, 24);
  if (item.type === "userMessage" && Array.isArray(item.content)) {
    const text = item.content.filter(p => p?.type === "text" && typeof p.text === "string").map(p => p.text).join("");
    if (text.trim()) return { id, role: "user", phase: "user", text };
  }
  if (!visible(item)) return null;
  return { id, role: "assistant", phase: !item.phase || item.phase === "final_answer" ? "final_answer" : "commentary", text: item.text };
}

export async function readCodexHistory(file, d, spawnChild = spawn, timeoutMs = 8500) {
  if (typeof file !== "string" || !isAbsolute(file)) return historyError("codex_missing");
  const { targetSessionId: threadId, cursor } = d || {};
  if (typeof threadId !== "string" || !uuid.test(threadId)) return historyError("invalid_thread");
  const prior = bookmarks.get(cursor);
  if (cursor != null && cursor !== "" && (!prior || prior.threadId !== threadId || prior.until <= Date.now())) {
    return historyError("invalid_cursor");
  }
  let anchor = prior?.anchor, size = 0;
  const messages = [], seen = new Set();
  const done = (position, resumeAt) => {
    if (anchor) return historyError("stale_cursor");
    const out = { ok: true, messages: messages.reverse() };
    if (position || resumeAt) {
      while (bookmarks.size >= 256) bookmarks.delete(bookmarks.keys().next().value);
      out.nextCursor = randomUUID();
      bookmarks.set(out.nextCursor, { threadId, position, anchor: resumeAt, until: Date.now() + 30 * 60000 });
    }
    return out;
  };
  const page = (rows, position) => {
    for (const row of rows) {
      const message = publicMessage(row);
      if (!message || seen.has(message.id)) continue;
      if (anchor && anchor !== message.id) continue;
      anchor = undefined;
      const bytes = Buffer.byteLength(JSON.stringify(message));
      if (messages.length === 24 || size + bytes > maxPageBytes) {
        if (!messages.length) return historyError("message_too_large");
        return done(position, message.id);
      }
      size += bytes;
      seen.add(message.id);
      messages.push(message);
    }
  };
  const result = await readClient(file, threadId, null, { page, done, cursor: prior?.position }, spawnChild, timeoutMs);
  if (result.ok !== true) return historyError(result.reason || "read_failed");
  const { messages: items, nextCursor } = result;
  return { ok: true, messages: items, ...(nextCursor ? { nextCursor } : {}) };
}
