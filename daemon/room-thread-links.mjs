/**
 * Lightweight Room Thread Links Store (`daemon/room-thread-links.mjs`).
 *
 * Pure Node ESM, zero external dependencies, completely isolated from existing room files.
 *
 * Core guarantees:
 *  - Atomically persists lightweight thread links to `<exoHome>/room-thread-links.json`.
 *  - Groups any root message, its direct/indirect `replyTo` chain, manually included side messages
 *    (and their follow-up replies), minus manually excluded messages, in original chronological order.
 *  - NEVER mutates original messages, NEVER reposts messages, and NEVER triggers any wake/notification.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const ROOM_THREAD_LINKS_SCHEMA = "exo.room-thread-links.v1";
export const ROOM_THREAD_LINKS_FILENAME = "room-thread-links.json";

export const MAINLINE_SUMMARY_KINDS = Object.freeze([
  "counterexample",
  "reversal",
  "blocker",
  "needs_owner",
  "decision",
  "progress",
]);

const MAINLINE_KIND_ALIASES = Object.freeze({
  counterexample: "counterexample",
  反例: "counterexample",
  reversal: "reversal",
  改判: "reversal",
  blocker: "blocker",
  受阻: "blocker",
  needs_owner: "needs_owner",
  待机主拍板: "needs_owner",
  decision: "decision",
  定案: "decision",
  progress: "progress",
  进展: "progress",
});

function cleanText(raw, maxLen = 4000) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("\0")) return "";
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function cleanId(raw, maxLen = 160) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen || /[\x00-\x1f\x7f]/.test(trimmed)) return "";
  return trimmed;
}

function nowIso(raw) {
  if (typeof raw === "string" && raw.trim() && Number.isFinite(Date.parse(raw))) {
    return new Date(Date.parse(raw)).toISOString();
  }
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return new Date(raw).toISOString();
  }
  return new Date().toISOString();
}

export function normalizeWorkspaceDir(raw) {
  const s = cleanText(raw, 512);
  if (!s) return "";
  if (s === "@all" || /^group-[a-z0-9_-]{3,64}$/i.test(s)) return s;
  return resolve(s).replace(/[\\/]+$/, "");
}

export function normalizeWorkspaceKey(raw) {
  const norm = normalizeWorkspaceDir(raw);
  if (!norm) return "";
  if (norm === "@all" || /^group-[a-z0-9_-]{3,64}$/i.test(norm)) return norm.toLowerCase();
  const unified = norm.replace(/\\/g, "/");
  return process.platform === "win32" ? unified.toLowerCase() : unified;
}

export function deriveThreadId(workspaceDir, rootMessageId) {
  const wsKey = normalizeWorkspaceKey(workspaceDir);
  const rootId = cleanId(rootMessageId);
  if (!wsKey || !rootId) return "";
  const digest = createHash("sha256")
    .update(`room-thread-link-v1\0${wsKey}\0${rootId}`)
    .digest("hex")
    .slice(0, 12);
  return `thr-${digest}`;
}

function linkKeyOf(workspaceKey, rootMessageId) {
  return `${workspaceKey}\0${rootMessageId}`;
}

function messageIdOf(msg) {
  if (!msg || typeof msg !== "object") return "";
  return cleanId(msg.id ?? msg.messageId ?? "");
}

function replyToOf(msg) {
  if (!msg || typeof msg !== "object") return "";
  return cleanId(msg.replyTo ?? msg.refMessageId ?? msg.replyToMessageId ?? msg.inReplyTo ?? "");
}

function messageTimestampMs(msg) {
  if (!msg || typeof msg !== "object") return NaN;
  const candidate = msg.createdAt ?? msg.at ?? msg.timestamp ?? msg.recordedAt;
  if (typeof candidate === "number" && Number.isFinite(candidate)) return candidate;
  if (typeof candidate === "string" && candidate.trim()) {
    const parsed = Date.parse(candidate);
    if (Number.isFinite(parsed)) return parsed;
  }
  return NaN;
}

function messageTimestampIso(msg) {
  const ms = messageTimestampMs(msg);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

function messagePreviewOf(msg, maxLen = 120) {
  if (!msg || typeof msg !== "object") return "";
  const raw = typeof msg.text === "string" ? msg.text : (typeof msg.body === "string" ? msg.body : "");
  const singleLine = raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  if (singleLine) {
    return singleLine.length > maxLen ? `${singleLine.slice(0, Math.max(1, maxLen - 1))}…` : singleLine;
  }
  if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
    return `（附件 ${msg.attachments.length} 项）`;
  }
  return "";
}

function messageAuthorOf(msg) {
  if (!msg || typeof msg !== "object") return "";
  if (msg.anonymous === true || msg.isAnonymous === true) {
    const alias = cleanText(msg.anonymousAlias || "", 80);
    if (alias) return alias;
  }
  return cleanText(msg.from || msg.actor || msg.authorName || msg.displayName || "", 80);
}

function normalizeMainlineKind(raw) {
  const s = cleanText(raw, 64);
  if (!s) return "";
  const lower = s.toLowerCase();
  return MAINLINE_KIND_ALIASES[s] || MAINLINE_KIND_ALIASES[lower] || "";
}

function atomicWriteJson(filePath, payload) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  try {
    writeFileSync(tmpPath, text, "utf8");
    try {
      renameSync(tmpPath, filePath);
    } catch (err) {
      // Windows antivirus/indexer can transiently lock a freshly replaced target.
      if (process.platform === "win32" && err && (err.code === "EPERM" || err.code === "EACCES" || err.code === "EBUSY")) {
        writeFileSync(filePath, text, "utf8");
        try { rmSync(tmpPath, { force: true }); } catch { /* ignore cleanup */ }
      } else {
        throw err;
      }
    }
  } catch (err) {
    try { rmSync(tmpPath, { force: true }); } catch { /* ignore cleanup */ }
    throw err;
  }
}

function cloneRecord(rec) {
  if (!rec) return null;
  return {
    threadId: rec.threadId,
    workspaceDir: rec.workspaceDir,
    rootMessageId: rec.rootMessageId,
    title: rec.title,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    included: rec.included.map(item => ({
      messageId: item.messageId,
      addedBy: item.addedBy,
      addedAt: item.addedAt,
      ...(item.note ? { note: item.note } : {}),
    })),
    excluded: rec.excluded.map(item => ({
      messageId: item.messageId,
      removedBy: item.removedBy,
      removedAt: item.removedAt,
    })),
    mainlineNotes: rec.mainlineNotes.map(item => ({
      noteId: item.noteId,
      summaryMessageId: item.summaryMessageId,
      kind: item.kind,
      summary: item.summary,
      actor: item.actor,
      at: item.at,
    })),
  };
}

function cloneMessage(msg) {
  return structuredClone(msg);
}

/**
 * Create a lightweight room thread links store.
 *
 * @param {{
 *   exoHome?: string;
 *   filePath?: string;
 * }} [options]
 */
export function createRoomThreadLinksStore(options = {}) {
  const filePath = cleanText(options.filePath || "", 1024)
    || (cleanText(options.exoHome || "", 1024)
      ? join(cleanText(options.exoHome, 1024), ROOM_THREAD_LINKS_FILENAME)
      : "");

  /** @type {Map<string, any>} */
  const records = new Map();

  function sanitizeRecord(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const workspaceDir = normalizeWorkspaceDir(raw.workspaceDir);
    const workspaceKey = normalizeWorkspaceKey(workspaceDir);
    const rootMessageId = cleanId(raw.rootMessageId);
    if (!workspaceKey || !rootMessageId) return null;

    const threadId = cleanId(raw.threadId) || deriveThreadId(workspaceDir, rootMessageId);
    const title = cleanText(raw.title || "", 200);
    const createdAt = nowIso(raw.createdAt);
    const updatedAt = nowIso(raw.updatedAt || createdAt);

    const includedSeen = new Set();
    const included = [];
    for (const entry of Array.isArray(raw.included) ? raw.included : []) {
      if (!entry || typeof entry !== "object") continue;
      const messageId = cleanId(entry.messageId);
      if (!messageId || messageId === rootMessageId || includedSeen.has(messageId)) continue;
      includedSeen.add(messageId);
      const note = cleanText(entry.note || "", 500);
      included.push({
        messageId,
        addedBy: cleanText(entry.addedBy || "", 120) || "unknown",
        addedAt: nowIso(entry.addedAt),
        ...(note ? { note } : {}),
      });
    }

    const excludedSeen = new Set();
    const excluded = [];
    for (const entry of Array.isArray(raw.excluded) ? raw.excluded : []) {
      if (!entry || typeof entry !== "object") continue;
      const messageId = cleanId(entry.messageId);
      if (!messageId || messageId === rootMessageId || includedSeen.has(messageId) || excludedSeen.has(messageId)) {
        continue;
      }
      excludedSeen.add(messageId);
      excluded.push({
        messageId,
        removedBy: cleanText(entry.removedBy || "", 120) || "unknown",
        removedAt: nowIso(entry.removedAt),
      });
    }

    const noteSeen = new Set();
    const mainlineNotes = [];
    for (const entry of Array.isArray(raw.mainlineNotes) ? raw.mainlineNotes : []) {
      if (!entry || typeof entry !== "object") continue;
      const noteId = cleanId(entry.noteId) || `mln-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      if (noteSeen.has(noteId)) continue;
      const summary = cleanText(entry.summary || "", 1000);
      const kind = normalizeMainlineKind(entry.kind) || "progress";
      if (!summary) continue;
      noteSeen.add(noteId);
      mainlineNotes.push({
        noteId,
        summaryMessageId: cleanId(entry.summaryMessageId || ""),
        kind,
        summary,
        actor: cleanText(entry.actor || "", 120) || "unknown",
        at: nowIso(entry.at),
      });
    }

    return {
      threadId,
      workspaceDir,
      workspaceKey,
      rootMessageId,
      title,
      createdAt,
      updatedAt,
      included,
      excluded,
      mainlineNotes,
    };
  }

  function loadFromDisk() {
    if (!filePath || !existsSync(filePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      const list = Array.isArray(parsed.threads) ? parsed.threads : [];
      for (const raw of list) {
        const rec = sanitizeRecord(raw);
        if (!rec) continue;
        records.set(linkKeyOf(rec.workspaceKey, rec.rootMessageId), rec);
      }
    } catch {
      // Ignore corrupt file on startup rather than crashing the host daemon.
    }
  }

  function persistToDisk() {
    if (!filePath) return;
    const threads = [...records.values()]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.threadId.localeCompare(b.threadId))
      .map(cloneRecord);
    atomicWriteJson(filePath, {
      schema: ROOM_THREAD_LINKS_SCHEMA,
      version: 1,
      updatedAt: new Date().toISOString(),
      threads,
    });
  }

  function getOrCreateRecord(workspaceDir, rootMessageId, { title, at } = {}) {
    const normWs = normalizeWorkspaceDir(workspaceDir);
    const wsKey = normalizeWorkspaceKey(normWs);
    const key = linkKeyOf(wsKey, rootMessageId);
    let rec = records.get(key);
    const stamp = nowIso(at);
    if (!rec) {
      rec = {
        threadId: deriveThreadId(normWs, rootMessageId),
        workspaceDir: normWs,
        workspaceKey: wsKey,
        rootMessageId,
        title: cleanText(title || "", 200),
        createdAt: stamp,
        updatedAt: stamp,
        included: [],
        excluded: [],
        mainlineNotes: [],
      };
      records.set(key, rec);
    } else if (typeof title === "string" && title.trim()) {
      rec.title = cleanText(title, 200);
      rec.updatedAt = stamp;
    }
    return rec;
  }

  function includeMessage(input = {}) {
    const workspaceDir = normalizeWorkspaceDir(input.workspaceDir);
    const rootMessageId = cleanId(input.rootMessageId);
    const messageId = cleanId(input.messageId);
    const addedBy = cleanText(input.addedBy || "", 120);
    const note = cleanText(input.note || "", 500);
    const title = typeof input.title === "string" ? cleanText(input.title, 200) : "";

    if (!workspaceDir) {
      return { ok: false, status: 400, code: "INVALID_WORKSPACE", error: "需要有效的 workspaceDir" };
    }
    if (!rootMessageId) {
      return { ok: false, status: 400, code: "INVALID_ROOT_MESSAGE", error: "需要有效的 rootMessageId" };
    }
    if (!messageId) {
      return { ok: false, status: 400, code: "INVALID_MESSAGE_ID", error: "需要有效的 messageId" };
    }
    if (!addedBy) {
      return { ok: false, status: 400, code: "INVALID_ACTOR", error: "需要填写操作人 addedBy" };
    }

    const at = nowIso(input.at);
    const rec = getOrCreateRecord(workspaceDir, rootMessageId, { title, at });

    if (messageId === rootMessageId) {
      rec.updatedAt = at;
      persistToDisk();
      return {
        ok: true,
        status: 200,
        threadId: rec.threadId,
        alreadyIncluded: true,
        record: cloneRecord(rec),
        sideEffects: { mutatedMessages: false, triggeredNotifications: 0 },
      };
    }

    // Re-including an excluded message removes it from excluded first.
    rec.excluded = rec.excluded.filter(item => item.messageId !== messageId);

    const existing = rec.included.find(item => item.messageId === messageId);
    let alreadyIncluded = false;
    if (existing) {
      alreadyIncluded = true;
      if (note) existing.note = note;
      existing.addedBy = addedBy;
      existing.addedAt = at;
    } else {
      rec.included.push({
        messageId,
        addedBy,
        addedAt: at,
        ...(note ? { note } : {}),
      });
    }
    rec.updatedAt = at;
    persistToDisk();

    return {
      ok: true,
      status: 200,
      threadId: rec.threadId,
      alreadyIncluded,
      record: cloneRecord(rec),
      sideEffects: { mutatedMessages: false, triggeredNotifications: 0 },
    };
  }

  function excludeMessage(input = {}) {
    const workspaceDir = normalizeWorkspaceDir(input.workspaceDir);
    const rootMessageId = cleanId(input.rootMessageId);
    const messageId = cleanId(input.messageId);
    const removedBy = cleanText(input.removedBy || "", 120);

    if (!workspaceDir) {
      return { ok: false, status: 400, code: "INVALID_WORKSPACE", error: "需要有效的 workspaceDir" };
    }
    if (!rootMessageId) {
      return { ok: false, status: 400, code: "INVALID_ROOT_MESSAGE", error: "需要有效的 rootMessageId" };
    }
    if (!messageId) {
      return { ok: false, status: 400, code: "INVALID_MESSAGE_ID", error: "需要有效的 messageId" };
    }
    if (!removedBy) {
      return { ok: false, status: 400, code: "INVALID_ACTOR", error: "需要填写操作人 removedBy" };
    }
    if (messageId === rootMessageId) {
      return {
        ok: false,
        status: 400,
        code: "CANNOT_EXCLUDE_ROOT",
        error: "根消息不能从当前轻量线索中移出",
      };
    }

    const at = nowIso(input.at);
    const rec = getOrCreateRecord(workspaceDir, rootMessageId, { at });
    rec.included = rec.included.filter(item => item.messageId !== messageId);

    const existing = rec.excluded.find(item => item.messageId === messageId);
    let alreadyExcluded = false;
    if (existing) {
      alreadyExcluded = true;
      existing.removedBy = removedBy;
      existing.removedAt = at;
    } else {
      rec.excluded.push({
        messageId,
        removedBy,
        removedAt: at,
      });
    }
    rec.updatedAt = at;
    persistToDisk();

    return {
      ok: true,
      status: 200,
      threadId: rec.threadId,
      alreadyExcluded,
      record: cloneRecord(rec),
      sideEffects: { mutatedMessages: false, triggeredNotifications: 0 },
    };
  }

  function setThreadTitle(input = {}) {
    const workspaceDir = normalizeWorkspaceDir(input.workspaceDir);
    const rootMessageId = cleanId(input.rootMessageId);
    const title = cleanText(input.title || "", 200);
    if (!workspaceDir) {
      return { ok: false, status: 400, code: "INVALID_WORKSPACE", error: "需要有效的 workspaceDir" };
    }
    if (!rootMessageId) {
      return { ok: false, status: 400, code: "INVALID_ROOT_MESSAGE", error: "需要有效的 rootMessageId" };
    }
    if (!title) {
      return { ok: false, status: 400, code: "INVALID_TITLE", error: "需要非空的线索标题 title" };
    }
    const at = nowIso(input.at);
    const rec = getOrCreateRecord(workspaceDir, rootMessageId, { title, at });
    rec.title = title;
    rec.updatedAt = at;
    persistToDisk();
    return {
      ok: true,
      status: 200,
      threadId: rec.threadId,
      record: cloneRecord(rec),
    };
  }

  function recordMainlineSummary(input = {}) {
    const workspaceDir = normalizeWorkspaceDir(input.workspaceDir);
    const rootMessageId = cleanId(input.rootMessageId);
    const summaryMessageId = cleanId(input.summaryMessageId || "");
    const kind = normalizeMainlineKind(input.kind);
    const summary = cleanText(input.summary || "", 1000);
    const actor = cleanText(input.actor || "", 120);
    const title = typeof input.title === "string" ? cleanText(input.title, 200) : "";

    if (!workspaceDir) {
      return { ok: false, status: 400, code: "INVALID_WORKSPACE", error: "需要有效的 workspaceDir" };
    }
    if (!rootMessageId) {
      return { ok: false, status: 400, code: "INVALID_ROOT_MESSAGE", error: "需要有效的 rootMessageId" };
    }
    if (!kind) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_SUMMARY_KIND",
        error: `kind 必须为以下类型之一：${MAINLINE_SUMMARY_KINDS.join(", ")}`,
      };
    }
    if (!summary) {
      return { ok: false, status: 400, code: "INVALID_SUMMARY", error: "需要非空的进展摘要 summary" };
    }
    if (!actor) {
      return { ok: false, status: 400, code: "INVALID_ACTOR", error: "需要填写记录人 actor" };
    }

    const at = nowIso(input.at);
    const rec = getOrCreateRecord(workspaceDir, rootMessageId, { title, at });
    const note = {
      noteId: `mln-${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      summaryMessageId,
      kind,
      summary,
      actor,
      at,
    };
    rec.mainlineNotes.push(note);
    rec.updatedAt = at;
    persistToDisk();

    return {
      ok: true,
      status: 200,
      threadId: rec.threadId,
      note: { ...note },
      record: cloneRecord(rec),
      sideEffects: { mutatedMessages: false, triggeredNotifications: 0 },
    };
  }

  function getThreadLink(input = {}) {
    const wsKey = normalizeWorkspaceKey(input.workspaceDir);
    const rootMessageId = cleanId(input.rootMessageId);
    if (!wsKey || !rootMessageId) return null;
    const rec = records.get(linkKeyOf(wsKey, rootMessageId));
    return cloneRecord(rec);
  }

  function resolveThread(input = {}) {
    const workspaceDir = normalizeWorkspaceDir(input.workspaceDir);
    const wsKey = normalizeWorkspaceKey(workspaceDir);
    const rootMessageId = cleanId(input.rootMessageId);
    const includeSubReplies = input.includeSubReplies !== false;
    const rawMessages = Array.isArray(input.messages) ? input.messages : [];

    if (!workspaceDir) {
      return { ok: false, status: 400, code: "INVALID_WORKSPACE", error: "需要有效的 workspaceDir" };
    }
    if (!rootMessageId) {
      return { ok: false, status: 400, code: "INVALID_ROOT_MESSAGE", error: "需要有效的 rootMessageId" };
    }

    const rec = records.get(linkKeyOf(wsKey, rootMessageId)) || null;
    const threadId = rec?.threadId || deriveThreadId(workspaceDir, rootMessageId);

    /** @type {Map<string, { msg: any, index: number, ts: number }>} */
    const byId = new Map();
    /** @type {Map<string, string[]>} */
    const childrenByParent = new Map();

    for (let i = 0; i < rawMessages.length; i += 1) {
      const msg = rawMessages[i];
      const id = messageIdOf(msg);
      if (!id || byId.has(id)) continue;
      byId.set(id, { msg, index: i, ts: messageTimestampMs(msg) });
      const parentId = replyToOf(msg);
      if (parentId) {
        let bucket = childrenByParent.get(parentId);
        if (!bucket) {
          bucket = [];
          childrenByParent.set(parentId, bucket);
        }
        bucket.push(id);
      }
    }

    const excludedSet = new Set((rec?.excluded || []).map(x => x.messageId));
    excludedSet.delete(rootMessageId);

    const includedEntries = rec?.included || [];
    const includedIds = includedEntries.map(x => x.messageId);
    const excludedIds = [...excludedSet];

    /** @type {Map<string, string>} */
    const origins = new Map();
    const selectedIds = new Set();

    function collectReplies(startId, directOrigin, deepOrigin) {
      const directChildren = childrenByParent.get(startId) || [];
      const queue = [];
      for (const childId of directChildren) {
        if (excludedSet.has(childId) || selectedIds.has(childId)) continue;
        selectedIds.add(childId);
        origins.set(childId, directOrigin);
        if (includeSubReplies) queue.push(childId);
      }
      while (queue.length > 0) {
        const cur = queue.shift();
        const nextChildren = childrenByParent.get(cur) || [];
        for (const childId of nextChildren) {
          if (excludedSet.has(childId) || selectedIds.has(childId)) continue;
          selectedIds.add(childId);
          origins.set(childId, deepOrigin);
          queue.push(childId);
        }
      }
    }

    const rootEntry = byId.get(rootMessageId) || null;
    if (rootEntry) {
      selectedIds.add(rootMessageId);
      origins.set(rootMessageId, "root");
    }
    // Always traverse replyTo edges anchored at rootMessageId even if root itself was clipped from the window.
    collectReplies(rootMessageId, "direct_reply", "sub_reply");

    const missingIncludedIds = [];
    for (const incId of includedIds) {
      if (excludedSet.has(incId)) continue;
      if (!byId.has(incId)) {
        missingIncludedIds.push(incId);
        continue;
      }
      if (!selectedIds.has(incId)) {
        selectedIds.add(incId);
        origins.set(incId, "included");
      }
      // Pull direct follow-up replies (and deeper replies when includeSubReplies=true) under each included message.
      collectReplies(incId, "included_reply", "included_reply");
    }

    const orderedEntries = [...selectedIds]
      .map(id => byId.get(id))
      .filter(Boolean)
      .sort((a, b) => {
        const aHasTs = Number.isFinite(a.ts);
        const bHasTs = Number.isFinite(b.ts);
        if (aHasTs && bHasTs && a.ts !== b.ts) return a.ts - b.ts;
        return a.index - b.index;
      });

    const resolvedMessages = orderedEntries.map(entry => cloneMessage(entry.msg));
    const messageIds = orderedEntries.map(entry => messageIdOf(entry.msg));
    const originsObj = {};
    let replyCount = 0;
    let includedResolvedCount = 0;
    for (const id of messageIds) {
      const origin = origins.get(id) || "root";
      originsObj[id] = origin;
      if (origin === "direct_reply" || origin === "sub_reply") replyCount += 1;
      if (origin === "included" || origin === "included_reply") includedResolvedCount += 1;
    }

    return {
      ok: true,
      status: 200,
      threadId,
      workspaceDir,
      rootMessageId,
      title: rec?.title || cleanText(input.title || "", 200),
      rootFound: Boolean(rootEntry),
      messages: resolvedMessages,
      messageIds,
      origins: originsObj,
      includedMessageIds: includedIds,
      excludedMessageIds: excludedIds,
      missingIncludedIds,
      mainlineNotes: (rec?.mainlineNotes || []).map(item => ({ ...item })),
      stats: {
        totalCount: resolvedMessages.length,
        replyCount,
        includedCount: includedResolvedCount,
        excludedCount: excludedIds.length,
        filteredOutCount: Math.max(0, byId.size - resolvedMessages.length),
      },
      sideEffects: {
        mutatedMessages: false,
        triggeredNotifications: 0,
      },
    };
  }

  function listThreads(input = {}) {
    const workspaceDir = normalizeWorkspaceDir(input.workspaceDir);
    const wsKey = normalizeWorkspaceKey(workspaceDir);
    const rawMessages = Array.isArray(input.messages) ? input.messages : [];

    if (!workspaceDir) {
      return { ok: false, status: 400, code: "INVALID_WORKSPACE", error: "需要有效的 workspaceDir" };
    }

    const byId = new Map();
    for (const msg of rawMessages) {
      const id = messageIdOf(msg);
      if (id && !byId.has(id)) byId.set(id, msg);
    }

    const items = [];
    for (const rec of records.values()) {
      if (rec.workspaceKey !== wsKey) continue;
      const rootMsg = byId.get(rec.rootMessageId) || null;
      const resolved = rawMessages.length > 0
        ? resolveThread({
            workspaceDir: rec.workspaceDir,
            rootMessageId: rec.rootMessageId,
            messages: rawMessages,
            includeSubReplies: true,
          })
        : null;

      let latestMessageAt = "";
      if (resolved && resolved.messages.length > 0) {
        for (let i = resolved.messages.length - 1; i >= 0; i -= 1) {
          const iso = messageTimestampIso(resolved.messages[i]);
          if (iso) {
            latestMessageAt = iso;
            break;
          }
        }
      }

      const latestUpdatedMs = Math.max(
        Date.parse(rec.updatedAt) || 0,
        Date.parse(latestMessageAt) || 0,
      );
      const updatedAt = latestUpdatedMs > 0 ? new Date(latestUpdatedMs).toISOString() : rec.updatedAt;
      const mainlineNotes = rec.mainlineNotes.map(n => ({ ...n }));

      items.push({
        threadId: rec.threadId,
        workspaceDir: rec.workspaceDir,
        rootMessageId: rec.rootMessageId,
        title: rec.title,
        rootPreview: messagePreviewOf(rootMsg, 120),
        rootAuthor: messageAuthorOf(rootMsg),
        rootAt: messageTimestampIso(rootMsg),
        rootFound: Boolean(rootMsg),
        messageCount: resolved ? resolved.messages.length : (1 + rec.included.length),
        includedCount: rec.included.length,
        excludedCount: rec.excluded.length,
        includedMessageIds: rec.included.map(x => x.messageId),
        excludedMessageIds: rec.excluded.map(x => x.messageId),
        createdAt: rec.createdAt,
        linkUpdatedAt: rec.updatedAt,
        latestMessageAt,
        updatedAt,
        mainlineNotes,
        latestMainlineNote: mainlineNotes.length > 0 ? mainlineNotes[mainlineNotes.length - 1] : null,
      });
    }

    items.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)
      || a.threadId.localeCompare(b.threadId));

    return {
      ok: true,
      status: 200,
      workspaceDir,
      count: items.length,
      threads: items,
    };
  }

  loadFromDisk();

  return {
    filePath,
    deriveThreadId,
    resolveThread,
    includeMessage,
    excludeMessage,
    setThreadTitle,
    getThreadLink,
    recordMainlineSummary,
    listThreads,
  };
}
