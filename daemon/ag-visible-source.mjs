// Direct, quarantine-free Antigravity visible history reader.
// Allows reading real transcript.jsonl by sessionId without permanent conflict/pause blacklisting.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import { agVisibleMessage } from "./ag-visible-message.mjs";
import { historyAvailability } from "./history-availability.mjs";
import { createSessionMediaRegistry } from "./mobile-session-media.mjs";
import { isPathWithin, sameWorkspace } from "../core/shared-text-ws.mjs";

const productOrder = ["antigravity", "antigravity-ide", "antigravity-cli"];
const products = new Set(productOrder);
const lifecycle = new Set(["SessionStart", "PreInvocation", "Stop"]);
const safeConversation = s => typeof s === "string" && /^[a-z0-9][a-z0-9._-]{0,119}$/.test(s) &&
  !s.startsWith("strm_") && !s.includes("..") && !s.endsWith(".") &&
  !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(s);
const local = s => typeof s === "string" && s.length <= 4096 && isAbsolute(s) &&
  !/[\0\r\n]/.test(s) && !s.startsWith("\\\\") && !s.startsWith("//") &&
  !s.split(/[\\/]/).includes("..") && (process.platform !== "win32" || /^[a-z]:[\\/][^:]*$/i.test(s));
const same = (a, b) => local(a) && local(b) && sameWorkspace(a, b);
const within = (a, b) => local(a) && local(b) && isPathWithin(a, b);
const project = dir => createHash("sha256").update(process.platform === "win32" ?
  resolve(dir).toLowerCase() : resolve(dir)).digest("hex");
const stale = () => ({ ok: false, reason: "stale_source" });
const maxIndex = 2048;
const maxRow = 2 * 1024 * 1024;
const maxWindow = 4 * 1024 * 1024;
const absoluteText = new TextDecoder("utf-8", { fatal: true });

async function locateOne(root, product, sessionId) {
  const chain = [root, product, "brain", sessionId, ".system_generated", "logs", "transcript.jsonl"];
  let path = root;
  for (const [i, name] of chain.entries()) {
    if (i) path = join(path, name);
    const stat = await lstat(path);
    if (stat.isSymbolicLink() || (i === chain.length - 1 ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory())) {
      return null;
    }
    if (i === chain.length - 1) {
      if (!same(path, await realpath(path))) return null;
      return { path, stat, product };
    }
  }
  return null;
}

async function locateTranscript(root, sessionId, preferredProduct = "") {
  const ordered = preferredProduct && products.has(preferredProduct)
    ? [preferredProduct, ...productOrder.filter(p => p !== preferredProduct)]
    : productOrder;
  let sawUnsafe = false;
  for (const prod of ordered) {
    try {
      const hit = await locateOne(root, prod, sessionId);
      if (hit) return { status: "found", ...hit };
      sawUnsafe = true;
    } catch (e) {
      if (e?.code !== "ENOENT" && e?.code !== "ENOTDIR") sawUnsafe = true;
    }
  }
  return { status: sawUnsafe ? "unsafe" : "missing" };
}

function hasTranscriptSync(root, sessionId, preferredProduct = "") {
  if (!local(root) || !safeConversation(sessionId)) return false;
  const ordered = preferredProduct && products.has(preferredProduct)
    ? [preferredProduct, ...productOrder.filter(p => p !== preferredProduct)]
    : productOrder;
  for (const prod of ordered) {
    if (existsSync(join(root, prod, "brain", sessionId, ".system_generated", "logs", "transcript.jsonl"))) {
      return true;
    }
  }
  return false;
}

const fileMatch = (x, y) => x.isFile() && y.isFile() && x.nlink === 1 && y.nlink === 1 &&
  x.ino === y.ino && x.dev === y.dev && x.birthtimeMs === y.birthtimeMs;

function matches(row, sid, dir, ignoreWorkspace = false) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  for (const k of ["sessionId", "session_id", "conversationId", "conversation_id"]) {
    if (row[k] != null && row[k] !== sid) return false;
  }
  if (!ignoreWorkspace && dir !== "") {
    for (const k of ["workspaceDir", "workspace_dir", "projectDir", "project_dir"]) {
      if (row[k] != null && !same(row[k], dir)) return false;
    }
    for (const k of ["workspacePaths", "workspace_paths"]) {
      if (row[k] != null && (!Array.isArray(row[k]) || row[k].length !== 1 || !same(row[k][0], dir))) return false;
    }
  }
  return true;
}

async function readPage(fd, size, sid, dir, through, ignoreWorkspace = true, registerMedia = null) {
  if (!Number.isSafeInteger(size) || size < 0 || (through !== undefined &&
      (!Number.isSafeInteger(through) || through < 0 || through > size))) return stale();
  let end = through == null ? size : Math.min(size, through + 1);
  const rows = [];
  let skipped = false, bytes = 0, count = 0;
  const packet = earlier => ({
    ok: true,
    rows: rows.reverse(),
    skipped,
    earlier,
    sessionId: sid,
    workspaceDir: dir,
    hostId: "antigravity",
    directMode: true,
  });
  const window = Buffer.allocUnsafe(Math.min(end, maxWindow));
  for (let pass = 0; pass < 8 && end > 0; pass++) {
    const start = Math.max(0, end - maxWindow);
    const buf = window.subarray(0, end - start);
    let done = 0;
    while (done < buf.length) {
      const { bytesRead } = await fd.read(buf, done, buf.length - done, start + done);
      if (!bytesRead) return stale();
      done += bytesRead;
    }
    let right = end === size && buf.at(-1) !== 10 ? buf.length : buf.lastIndexOf(10);
    let nextEnd = start;
    if (right < 0 && start) skipped = true;
    while (right > 0) {
      const left = buf.lastIndexOf(10, right - 1) + 1;
      const payloadEnd = buf[right - 1] === 13 ? right - 1 : right;
      if (!left && start) {
        if (payloadEnd > maxRow) skipped = true;
        else nextEnd = start + right + 1;
        break;
      }
      if (payloadEnd - left > maxRow) skipped = true;
      else if (left < payloadEnd) {
        try {
          const row = JSON.parse(absoluteText.decode(buf.subarray(left, payloadEnd)));
          if (!matches(row, sid, dir, ignoreWorkspace)) skipped = true;
          else {
            const value = agVisibleMessage(row);
            if (value?.text && !value.text.includes("\0")) {
              let attachments;
              if (Array.isArray(value.attachments) && value.attachments.length && typeof registerMedia === "function") {
                const publicList = [];
                for (const att of value.attachments) {
                  const tokenObj = registerMedia({ sessionId: sid, ...att });
                  if (tokenObj) publicList.push(tokenObj);
                }
                if (publicList.length) attachments = publicList;
              }
              const n = Buffer.byteLength(value.text) + (attachments ? Buffer.byteLength(JSON.stringify(attachments)) : 0);
              if (rows.length && bytes + n > 3 * 1024 * 1024) return packet(true);
              bytes += n;
              rows.push({
                pos: start + right,
                role: value.role,
                phase: value.phase,
                text: value.text,
                ...(attachments ? { attachments } : {}),
              });
              if (rows.length === 48) return packet(start + left > 0);
            }
          }
        } catch { skipped = true; }
      }
      right = left - 1;
      if (++count % 256 === 0 || payloadEnd - left > 256 * 1024) await new Promise(resolve => setImmediate(resolve));
    }
    if (!start) return packet(false);
    if (right === 0) nextEnd = start + 1;
    if (rows.length >= 24) return packet(true);
    if (nextEnd >= end) return stale();
    end = nextEnd;
    await new Promise(resolve => setImmediate(resolve));
  }
  if (end && !rows.length) skipped = true;
  return packet(end > 0);
}

export function validActiveSource(body) {
  const ref = body?.historyRef;
  return body?.source === "antigravity" && body.hookEvent === "PreToolUse" &&
    !Array.isArray(body) && Object.keys(body).sort().join(" ") === "conversationId cwd historyRef hookEvent source" &&
    safeConversation(body.conversationId) && local(body.cwd) && body.cwd.trim() === body.cwd &&
    !!ref && typeof ref === "object" && !Array.isArray(ref) &&
    Object.keys(ref).sort().join(" ") === "product sessionId workspaceDir" &&
    products.has(ref.product) && ref.sessionId === body.conversationId && local(ref.workspaceDir) &&
    ref.workspaceDir.trim() === ref.workspaceDir && within(ref.workspaceDir, body.cwd);
}

export function createAgVisibleSource({ exoHome, root, workspaces, isKnownSession, sessionMedia, registerMedia }) {
  const enabled = local(root);
  const mediaRegistry = sessionMedia || createSessionMediaRegistry({
    exoHome: local(exoHome) ? exoHome : "",
    geminiRoot: enabled ? root : "",
  });
  const registerAtt = typeof registerMedia === "function" ? registerMedia : mediaRegistry.register;
  const entries = new Map();
  const mounted = () => {
    try { return (workspaces?.() || []).filter(local); } catch { return []; }
  };

  function upsert(sessionId, product, workspaceDir) {
    const now = Date.now();
    const record = {
      sessionId,
      product: products.has(product) ? product : "antigravity",
      project: local(workspaceDir) ? project(workspaceDir) : "",
      workspaceDir: local(workspaceDir) ? workspaceDir : "",
      at: now,
    };
    entries.delete(sessionId);
    entries.set(sessionId, record);
    if (entries.size > maxIndex) entries.delete(entries.keys().next().value);
    return record;
  }

  function observeActive(input) {
    if (!validActiveSource(input)) return historyAvailability("invalid_reference");
    const { conversationId: sid, historyRef: ref } = input;
    upsert(sid, ref.product, ref.workspaceDir);
    return historyAvailability("registered", Date.now());
  }

  function observe(input = {}) {
    if (!enabled) return historyAvailability("disabled");
    if (input?.hookEvent === "PreToolUse") return observeActive(input);
    const { conversationId: sid, hookEvent, cwd, historyRef: ref } = input;
    if (!lifecycle.has(hookEvent) || !safeConversation(sid)) return historyAvailability("invalid_reference");
    if (!ref) {
      if (local(cwd)) {
        const hit = mounted().find(dir => within(dir, cwd));
        if (hit) upsert(sid, entries.get(sid)?.product || "antigravity", hit);
      }
      return historyAvailability(entries.has(sid) || hasTranscriptSync(root, sid) ? "registered" : "heartbeat_only", Date.now());
    }
    if (!products.has(ref.product) || ref.sessionId !== sid || !local(ref.workspaceDir)) {
      return historyAvailability("invalid_reference");
    }
    // Seamlessly update workspace binding on switch; never quarantine or blacklist.
    upsert(sid, ref.product, ref.workspaceDir);
    return historyAvailability("registered", Date.now());
  }

  function remember(input) {
    return observe(input).state === "registered";
  }

  function describe({ hostId, sessionId, workspaceDir = "" } = {}) {
    if (hostId !== "antigravity" || !safeConversation(sessionId) || (workspaceDir !== "" && !local(workspaceDir))) {
      return historyAvailability("invalid_reference");
    }
    if (!enabled) return historyAvailability("disabled");
    const existing = entries.get(sessionId);
    if (existing || typeof isKnownSession === "function" || hasTranscriptSync(root, sessionId)) {
      return historyAvailability("registered", existing?.at);
    }
    return historyAvailability("unobserved");
  }

  function merge(receiver) {
    if (!entries.size || !Array.isArray(receiver?.sessions)) return receiver;
    const dirs = mounted();
    const byProject = new Map(dirs.map(d => [project(d), d]));
    const sessions = [...receiver.sessions];
    const known = new Set(sessions.map(s => s.sessionId || s.id));
    for (const { sessionId, project: key, workspaceDir, at } of [...entries.values()].reverse()) {
      const dir = byProject.get(key) || workspaceDir;
      if (!dir || known.has(sessionId)) continue;
      sessions.push({
        id: sessionId,
        sessionId,
        hostId: "antigravity",
        source: "project-telemetry",
        workspaceDir: dir,
        title: basename(dir) + " · " + sessionId.slice(0, 8),
        updatedAt: new Date(at).toISOString(),
        runState: "RUN_STATE_UNKNOWN",
      });
    }
    return { ...receiver, sessions };
  }

  async function read({ hostId, sessionId, workspaceDir = "", through } = {}) {
    if (!enabled || hostId !== "antigravity" || !safeConversation(sessionId)) return null;
    if (workspaceDir !== "" && !local(workspaceDir)) return { ok: false, reason: "session_mismatch" };
    const existing = entries.get(sessionId);
    const located = await locateTranscript(root, sessionId, existing?.product || "");
    if (located.status === "missing") return through == null ? null : stale();
    if (located.status === "unsafe") return stale();

    let fd;
    try {
      fd = await open(located.path, "r");
      const stat = await fd.stat();
      if (!fileMatch(located.stat, stat) || !same(located.path, await realpath(located.path))) return stale();
      const result = await readPage(fd, stat.size, sessionId, workspaceDir, through, true, registerAtt);
      const after = await lstat(located.path);
      if (!fileMatch(stat, after) || after.size < stat.size ||
          (after.size === stat.size && after.mtimeMs !== stat.mtimeMs) ||
          !same(located.path, await realpath(located.path))) return stale();
      if (!result.ok) return result;
      const sourceRef = createHash("sha256").update(JSON.stringify([
        located.product,
        sessionId,
        stat.dev,
        stat.ino,
        stat.birthtimeMs,
      ])).digest("hex").slice(0, 28);
      return { ...result, sourceRef };
    } catch (e) {
      return e.code === "ENOENT" && through == null ? null : stale();
    } finally {
      if (fd) await fd.close().catch(() => {});
    }
  }

  return Object.freeze({ remember, observe, describe, read, merge, sessionMedia: mediaRegistry });
}
