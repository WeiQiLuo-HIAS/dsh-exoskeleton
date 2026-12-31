// The mobile caller verifies pairing before invoking this helper. Only the
// selected host, exact session and mounted workspace can contribute messages.
// No host enumeration, raw events, tool details or general project timeline.
import { createHash } from "node:crypto";
import { extractMobileAttachmentsFromText, truncateVisibleTextByBytes } from "./ag-visible-message.mjs";
import { sessionActivity } from "./session-activity.mjs";
import { nativeHistoryPage } from "./native-history.mjs";
import { historyTracker, historyAvailability } from "./history-availability.mjs";
import { sameWorkspace } from "../core/shared-text-ws.mjs";
import { isAbsolute } from "node:path";

const hash = seed => createHash("sha256").update(JSON.stringify(seed)).digest("hex").slice(0, 28);
const validId = s => typeof s === "string" && s.length > 0 && s.length <= 120 &&
  s.trim() === s && !/[\u0000-\u001f]|^(?:ws:|strm_)/.test(s);
const absolute = s => typeof s === "string" && isAbsolute(s) && !s.includes("\0") &&
  !s.split(/[\\/]/).includes("..") && s.trim() === s;
const same = (a, b) => absolute(a) && absolute(b) && sameWorkspace(a, b);
const nonempty = s => typeof s === "string" && !!s.trim();
const fail = (reason, error, status = 409) => ({ ok: false, status, reason, error, messages: [] });
const conflicts = new Set(["source_changed","workspace_mismatch","transcript_mismatch","workspace_uncertain",
  "invalid_reference","unknown_workspace","session_workspace_mismatch","session_host_mismatch"]);
const PENDING_SYNC_STATUSES = new Set(["sent_live", "notified", "queued_for_hook_inject"]);
const DEFAULT_LIVE_PENDING_SYNC_MAX_AGE_MS = 3 * 60 * 1000;
const DEFAULT_QUEUED_PENDING_SYNC_MAX_AGE_MS = 30 * 60 * 1000;
const DEFAULT_PENDING_SYNC_MAX_AGE_MS = 2 * 60 * 60 * 1000;
const MAX_PENDING_SYNC_MERGE = 12;
const MAX_PAGE_BYTES = 384 * 1024;
const MAX_PENDING_TEXT_BYTES = 120 * 1024;
const SEGMENT_HEADER_RE = /^【分段\s+\d+\/\d+】\n/;
const EXCERPT_SUFFIX_RE = /(?:\n\n)?……（(?:本条内容较长，此处为节选预览|正文约[^）]+|正文已截断)）(?:……)?$/;
const MOBILE_TIME_PREFIX_RE = /^(?:\s*来自手机\s*[·•]\s*\d{4}[/-]\d{1,2}[/-]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?\s*)+/;
const INTERNAL_RELAY_RE =
  /^\s*外骨骼项目\s+([^\s（(]+)(?:[（(]([^）)\r\n]*)[）)])?\s*(?:收到来自\s*([^\s的\r\n]+)\s*的协作消息\s*([^\s。（(\r\n]+)|原收件端已有回信\s*([^\s。（(\r\n]+)(?:[（(][^）)\r\n]*?(?:对应原投递\s*([^\s，,）)]+))?[^）)\r\n]*?来自\s*([^\s，,）)]+)[^）)\r\n]*[）)])?)[。.]?\s*(?:\r?\n)+\s*消息正文[：:]\s*(?:\r?\n)?([\s\S]*)$/;
const INTERNAL_RELAY_FOOTER_RE =
  /(?:\r?\n){1,2}\s*请按\s*deliveryId\s*=\s*([^\s，。,；;\r\n]+)[\s\S]*$/;
const INTERNAL_RELAY_TRUNC_NOTE_RE =
  /\r?\n…（正文共\s*\d+\s*字，已截断至前\s*\d+\s*字）\s*$/;

function isMobileOriginDelivery(d) {
  return Boolean(d?.mobileTurn) || /^shellmind(?::|$)/i.test(String(d?.fromHost || ""));
}

function extractPublicRequestId(d) {
  if (validId(d?.requestId)) return d.requestId;
  const key = d?.idempotencyKey;
  if (validId(key) && !key.startsWith("phone-") && !key.startsWith("return-")) return key;
  return "";
}

export function stripMobileTimePrefix(text) {
  if (typeof text !== "string") return "";
  return text.replace(MOBILE_TIME_PREFIX_RE, "");
}

export function unwrapInternalRelayEnvelope(text) {
  if (typeof text !== "string" || !text.includes("外骨骼项目") || !text.includes("消息正文")) {
    return { matched: false, text: typeof text === "string" ? text : "" };
  }
  const normalized = text.replace(/\r\n/g, "\n");
  const m = INTERNAL_RELAY_RE.exec(normalized);
  if (!m) return { matched: false, text };
  const projectHash = (m[1] || "").trim();
  const fromHost = (m[3] || m[7] || "").trim() || "collaborator";
  let deliveryId = (m[4] || m[5] || "").trim();
  const replyTo = (m[6] || "").trim();
  let body = m[8] ?? "";
  const footerMatch = INTERNAL_RELAY_FOOTER_RE.exec(body);
  if (footerMatch) {
    if (!deliveryId && footerMatch[1]) deliveryId = footerMatch[1].trim();
    body = body.slice(0, footerMatch.index);
  }
  if (!deliveryId && !footerMatch) {
    return { matched: false, text };
  }
  body = body.replace(INTERNAL_RELAY_TRUNC_NOTE_RE, "").trim();
  return {
    matched: true,
    text: body || "（内部协作消息）",
    relayMeta: {
      fromHost,
      deliveryId,
      isInternalRelay: true,
      ...(projectHash ? { projectHash } : {}),
      ...(replyTo ? { replyTo } : {}),
    },
  };
}

export function enhanceVisibleMessage(msg) {
  if (!msg || typeof msg !== "object" || typeof msg.text !== "string") return msg;
  const segMatch = SEGMENT_HEADER_RE.exec(msg.text);
  const segPrefix = segMatch ? segMatch[0] : "";
  const bodyCandidate = segPrefix ? msg.text.slice(segPrefix.length) : msg.text;
  const unwrapped = unwrapInternalRelayEnvelope(bodyCandidate);
  if (!unwrapped.matched) return msg;
  return {
    ...msg,
    text: `${segPrefix}${unwrapped.text}`,
    relayMeta: unwrapped.relayMeta,
  };
}

export function enhanceVisibleMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return messages;
  let changed = false;
  const out = messages.map((m) => {
    const next = enhanceVisibleMessage(m);
    if (next !== m) changed = true;
    return next;
  });
  return changed ? out : messages;
}

export function normalizeForDedup(text) {
  if (typeof text !== "string") return "";
  return stripMobileTimePrefix(
    text
      .replace(/\r\n/g, "\n")
      .replace(SEGMENT_HEADER_RE, "")
      .trim(),
  )
    .trim()
    .replace(EXCERPT_SUFFIX_RE, "")
    .trim();
}

function buildLogicalUserMessages(messages) {
  const logical = [];
  if (!Array.isArray(messages)) return logical;
  let segAccum = null;
  const flushAccum = () => {
    if (segAccum) {
      logical.push(segAccum);
      segAccum = null;
    }
  };
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m || m.role !== "user" || typeof m.text !== "string") {
      flushAccum();
      continue;
    }
    const segMatch = /^【分段\s+(\d+)\/(\d+)】\n/.exec(m.text);
    if (segMatch) {
      const idx = Number(segMatch[1]);
      const total = Number(segMatch[2]);
      const piece = m.text.slice(segMatch[0].length);
      if (idx === 1 || !segAccum) {
        flushAccum();
        segAccum = {
          text: piece,
          deliveryId: m.deliveryId,
          requestId: m.requestId,
          attachments: m.attachments,
          indices: [i],
          total,
        };
      } else {
        segAccum.text += piece;
        segAccum.indices.push(i);
      }
      if (idx >= total) flushAccum();
    } else {
      flushAccum();
      logical.push({
        text: m.text,
        deliveryId: m.deliveryId,
        requestId: m.requestId,
        attachments: m.attachments,
        indices: [i],
      });
    }
  }
  flushAccum();
  return logical;
}

function textMatchesDelivered(nativeNorm, candNorm) {
  if (!nativeNorm || !candNorm) return false;
  if (nativeNorm === candNorm) return true;
  const minPrefix = Math.min(40, candNorm.length);
  if (nativeNorm.length >= minPrefix && candNorm.startsWith(nativeNorm)) return true;
  if (candNorm.length >= minPrefix && nativeNorm.startsWith(candNorm)) return true;
  return false;
}

function findSyncedLogicalUser(candidate, logicalUsers) {
  for (let i = logicalUsers.length - 1; i >= 0; i--) {
    const m = logicalUsers[i];
    if (m.deliveryId && m.deliveryId === candidate.deliveryId) return m;
    if (candidate.requestId && m.requestId && m.requestId === candidate.requestId) return m;
    if (typeof m.text === "string" && m.text.includes(candidate.deliveryId)) return m;
    const nativeNorm = normalizeForDedup(m.text);
    if (textMatchesDelivered(nativeNorm, candidate.normBody)) return m;
    if (candidate.normRaw && candidate.normRaw !== candidate.normBody && textMatchesDelivered(nativeNorm, candidate.normRaw)) {
      return m;
    }
    if (
      candidate.hadOnlyAttachments
      && Array.isArray(candidate.attachments)
      && candidate.attachments.length > 0
      && Array.isArray(m.attachments)
      && m.attachments.length === candidate.attachments.length
      && candidate.attachments.every((att, idx) => m.attachments[idx]?.name === att.name)
    ) {
      return m;
    }
  }
  return null;
}

function isAlreadySyncedInMessages(candidate, logicalUsers) {
  return Boolean(findSyncedLogicalUser(candidate, logicalUsers));
}

function mapDeliveryAttachments(parsed, sid, registerMedia) {
  if (!parsed?.hadAttachmentBlock || !Array.isArray(parsed.attachments) || parsed.attachments.length === 0) {
    return undefined;
  }
  const mapped = [];
  for (const att of parsed.attachments) {
    if (typeof registerMedia === "function") {
      const registered = registerMedia({ sessionId: sid, ...att });
      if (registered) mapped.push(registered);
    } else {
      mapped.push({
        name: att.name,
        kind: att.kind,
        ...(att.sizeBytes !== undefined ? { sizeBytes: att.sizeBytes } : {}),
      });
    }
  }
  return mapped.length > 0 ? mapped : undefined;
}

async function collectPendingMobileDeliveries({ host, sid, ws, deps }) {
  const rawRecords = [];
  const seenIds = new Set();
  const pushRecord = (d) => {
    if (!d || typeof d !== "object" || !validId(d.deliveryId) || seenIds.has(d.deliveryId)) return;
    seenIds.add(d.deliveryId);
    rawRecords.push(d);
  };

  if (typeof deps.pendingMobileDeliveries === "function") {
    try {
      const custom = await deps.pendingMobileDeliveries({ hostId: host, sessionId: sid, workspaceDir: ws });
      if (Array.isArray(custom)) {
        for (const d of custom) pushRecord(d);
      }
    } catch { /* best-effort merge */ }
  }

  if (ws !== "" && typeof deps.sessionRelay?.roomLetters === "function") {
    try {
      const all = await deps.sessionRelay.roomLetters(ws);
      if (Array.isArray(all)) {
        for (const d of all) pushRecord(d);
      }
    } catch { /* best-effort merge */ }
  } else if (ws === "" && typeof deps.sessionRelay?.getFullDelivery === "function") {
    try {
      const listed = await deps.sessionRelay.getFullDelivery({
        forHost: host,
        forSessionId: sid,
        workspaceDir: "",
        includeAcked: true,
      });
      const pointers = Array.isArray(listed?.pointers) ? listed.pointers : [];
      const matching = pointers
        .filter((p) =>
          p && validId(p.deliveryId) &&
          p.targetHostId === host &&
          p.targetSessionId === sid &&
          PENDING_SYNC_STATUSES.has(String(p.deliveryStatus || "")) &&
          /^shellmind(?::|$)/i.test(String(p.fromHost || "")),
        )
        .slice(0, MAX_PENDING_SYNC_MERGE);
      for (const ptr of matching) {
        try {
          const full = await deps.sessionRelay.getFullDelivery({
            deliveryId: ptr.deliveryId,
            forHost: host,
            forSessionId: sid,
            workspaceDir: "",
          });
          if (full?.ok && full.delivery) pushRecord(full.delivery);
        } catch { /* skip single lookup error */ }
      }
    } catch { /* best-effort merge */ }
  }

  if (rawRecords.length === 0) return [];

  const maxAgeMs = typeof deps.pendingSyncMaxAgeMs === "number" && Number.isFinite(deps.pendingSyncMaxAgeMs)
    ? Math.max(0, deps.pendingSyncMaxAgeMs)
    : DEFAULT_PENDING_SYNC_MAX_AGE_MS;
  const now = Date.now();
  const candidates = [];

  for (const d of rawRecords) {
    if (side(d, host, sid) !== "received") continue;
    const wsOk = ws === "" ? !d.workspaceDir : same(d.workspaceDir, ws);
    if (!wsOk) continue;
    if (!isMobileOriginDelivery(d)) continue;
    if (!PENDING_SYNC_STATUSES.has(String(d.deliveryStatus || ""))) continue;
    if (!nonempty(d.message) || d.message.includes("\0")) continue;
    const time = Date.parse(d.deliveredAt || d.noticeAt || d.createdAt || "") || 0;
    if (maxAgeMs > 0 && time > 0 && now - time > maxAgeMs) continue;

    const parsed = extractMobileAttachmentsFromText(d.message);
    const publicAttachments = mapDeliveryAttachments(parsed, sid, deps.registerMedia);
    const hadOnlyAttachments = Boolean(parsed.hadAttachmentBlock && !parsed.text.trim() && publicAttachments?.length);
    const rawBody = parsed.hadAttachmentBlock
      ? (parsed.text.trim() || "请查看这次附上的文件")
      : d.message.trim();
    const bounded = truncateVisibleTextByBytes(rawBody, MAX_PENDING_TEXT_BYTES);
    const requestId = extractPublicRequestId(d);

    candidates.push({
      deliveryId: d.deliveryId,
      deliveryStatus: String(d.deliveryStatus || ""),
      alreadyHandled: Boolean(nonempty(d.reply) || d.ackedAt),
      ...(requestId ? { requestId } : {}),
      text: bounded.text,
      ...(bounded.truncated ? { truncated: true } : {}),
      ...(publicAttachments ? { attachments: publicAttachments } : {}),
      hadOnlyAttachments,
      normBody: normalizeForDedup(rawBody),
      normRaw: normalizeForDedup(d.message),
      time,
    });
  }

  candidates.sort((a, b) => a.time - b.time);
  return candidates.slice(-MAX_PENDING_SYNC_MERGE);
}

async function mergePendingMobileMessages(
  messages,
  { host, sid, ws, deps, verifiedDeliveries, allWindowMessages, hasPrevious = false },
) {
  const candidates = await collectPendingMobileDeliveries({ host, sid, ws, deps });
  if (candidates.length === 0) return messages;
  const out = [...messages];
  const pageLogicalUsers = buildLogicalUserMessages(out);
  const widerLogicalUsers = Array.isArray(allWindowMessages) && allWindowMessages.length > messages.length
    ? buildLogicalUserMessages(allWindowMessages)
    : pageLogicalUsers;
  let mutated = false;
  let totalBytes = out.reduce((acc, m) => acc + Buffer.byteLength(JSON.stringify(m)), 0);

  // Pass 1: Match candidates against full readable native window (up to 128 msgs, not just page 1's 24 msgs)
  // so older turns that scrolled onto page 2+ never resurrect at the tail. Also compute the causal
  // high-water mark (`latestSyncedTime`): any candidate strictly older than an already-synced/handled
  // turn on this session is historical, never a still-unsynced tail turn.
  const unmatched = [];
  let latestSyncedTime = 0;
  for (const cand of candidates) {
    const syncedInPage = findSyncedLogicalUser(cand, pageLogicalUsers);
    if (syncedInPage) {
      if (cand.time > latestSyncedTime) latestSyncedTime = cand.time;
      if (
        verifiedDeliveries instanceof Set
        && verifiedDeliveries.has(cand.deliveryId)
        && Array.isArray(syncedInPage.indices)
        && syncedInPage.indices.length > 0
      ) {
        const idx = syncedInPage.indices[0];
        const targetMsg = out[idx];
        if (targetMsg && targetMsg.role === "user" && !targetMsg.deliveryId) {
          const enriched = {
            ...targetMsg,
            deliveryId: cand.deliveryId,
            ...(cand.requestId && !targetMsg.requestId ? { requestId: cand.requestId } : {}),
          };
          const delta = Buffer.byteLength(JSON.stringify(enriched)) - Buffer.byteLength(JSON.stringify(targetMsg));
          if (totalBytes + delta <= MAX_PAGE_BYTES) {
            out[idx] = enriched;
            syncedInPage.deliveryId = enriched.deliveryId;
            if (enriched.requestId) syncedInPage.requestId = enriched.requestId;
            totalBytes += delta;
            mutated = true;
          }
        }
      }
      continue;
    }
    const syncedInWider = widerLogicalUsers !== pageLogicalUsers
      ? findSyncedLogicalUser(cand, widerLogicalUsers)
      : null;
    if (syncedInWider) {
      if (cand.time > latestSyncedTime) latestSyncedTime = cand.time;
      continue;
    }
    if (cand.alreadyHandled) {
      if (cand.time > latestSyncedTime) latestSyncedTime = cand.time;
      continue;
    }
    unmatched.push(cand);
  }

  // Pass 2: Append only genuinely fresh, still-unsynced tail deliveries.
  const now = Date.now();
  const explicitMaxAge = typeof deps.pendingSyncMaxAgeMs === "number" && Number.isFinite(deps.pendingSyncMaxAgeMs)
    ? Math.max(0, deps.pendingSyncMaxAgeMs)
    : null;
  const liveMaxAgeMs = explicitMaxAge !== null ? explicitMaxAge : DEFAULT_LIVE_PENDING_SYNC_MAX_AGE_MS;
  const queuedMaxAgeMs = explicitMaxAge !== null ? explicitMaxAge : DEFAULT_QUEUED_PENDING_SYNC_MAX_AGE_MS;

  for (const cand of unmatched) {
    if (cand.time > 0 && latestSyncedTime > 0 && cand.time < latestSyncedTime) {
      continue;
    }
    const isQueued = cand.deliveryStatus === "queued_for_hook_inject";
    const effMaxAge = isQueued ? queuedMaxAgeMs : liveMaxAgeMs;
    if (effMaxAge > 0 && cand.time > 0 && now - cand.time > effMaxAge) {
      continue;
    }
    const msg = {
      id: hash(["pending-sync", host, sid, ws, cand.deliveryId]),
      role: "user",
      phase: "user",
      text: cand.text,
      deliveryId: cand.deliveryId,
      ...(cand.requestId ? { requestId: cand.requestId } : {}),
      pendingSync: true,
      ...(cand.truncated ? { truncated: true } : {}),
      ...(cand.attachments ? { attachments: cand.attachments } : {}),
    };
    const n = Buffer.byteLength(JSON.stringify(msg));
    if (out.length > 0 && totalBytes + n > MAX_PAGE_BYTES) break;
    out.push(msg);
    totalBytes += n;
    mutated = true;
    pageLogicalUsers.push({
      text: msg.text,
      deliveryId: msg.deliveryId,
      requestId: msg.requestId,
      attachments: msg.attachments,
      indices: [out.length - 1],
    });
  }
  return mutated ? out : messages;
}

function side(d, host, sid) {
  const received = d?.targetHostId === host && (d.targetSessionId || d.deliveredToSessionId) === sid &&
    (!d.deliveredToSessionId || d.deliveredToSessionId === sid) && (!d.ackedSessionId || d.ackedSessionId === sid);
  if (received) return "received";
  if (d?.fromHost === host && d.fromSessionId === sid) return "sent";
}

const signedByRecipient = d => d.ackedAt && nonempty(d.ackEvidence) && d.ackedBy === d.targetHostId &&
  d.targetSessionId && (d.ackedSessionId || d.deliveredToSessionId) === d.targetSessionId &&
  (!d.deliveredToSessionId || d.deliveredToSessionId === d.targetSessionId);

function relayMessages(records, host, sid, add, registerMedia) {
  for (const d of records) {
    if (!validId(d.deliveryId)) continue;
    const inbound = side(d, host, sid) === "received";
    const signed = signedByRecipient(d);
    const ack = signed ? d.ackStatus === "done" ? "已报告完成" : d.ackStatus === "in_progress" ? "处理中" : "已签收" :
      d.reply ? "有返回记录" :
      d.deliveredAt ? "已送达" : "尚未确认签收";
    const from = inbound ? "外骨骼来信" : "本会话发出";
    if (nonempty(d.message)) {
      const parsed = extractMobileAttachmentsFromText(d.message);
      let bodyText = d.message;
      let publicAttachments;
      if (parsed.hadAttachmentBlock && parsed.attachments.length > 0) {
        bodyText = parsed.text || "请查看这次附上的文件";
        const mapped = [];
        for (const att of parsed.attachments) {
          if (typeof registerMedia === "function") {
            const registered = registerMedia({ sessionId: sid, ...att });
            if (registered) mapped.push(registered);
          } else {
            mapped.push({
              name: att.name,
              kind: att.kind,
              ...(att.sizeBytes !== undefined ? { sizeBytes: att.sizeBytes } : {}),
            });
          }
        }
        if (mapped.length > 0) publicAttachments = mapped;
      }
      add(d.deliveryId, "message", d.createdAt, inbound ? "user" : "assistant",
        inbound ? "user" : "final_answer", "【" + from + " · " + ack + "】\n" + bodyText, publicAttachments);
    }
    const time = d.ackUpdatedAt || d.ackedAt || d.deliveredAt || d.createdAt;
    if (nonempty(d.reply)) {
      const summary = host === "antigravity" && d.deliveryStatus === "created_live";
      add(d.deliveryId, "reply", time, inbound ? "assistant" : "user",
        !inbound ? "user" : summary ? "commentary" : "final_answer",
        (summary ? "【反重力返回的回复或摘要】\n" : "【外骨骼回信】\n") + d.reply);
    } else if (signed) {
      add(d.deliveryId, "ack", time, inbound ? "assistant" : "user", inbound ? "commentary" : "user",
        "【签收记录 · " + ack + "】\n" + d.ackEvidence);
    }
  }
}

export async function getSessionHistory(input = {}, deps = {}) {
  const { sessionId: sid, hostId: host, workspaceDir, cursor, limit: rawLimit } = input;
  const pageLimit = Number.isInteger(Number(rawLimit)) && Number(rawLimit) > 0
    ? Math.min(100, Math.floor(Number(rawLimit)))
    : 24;
  if (!validId(sid) || !["antigravity", "dsh"].includes(host)) {
    return fail("invalid_target", "请明确选择反重力或 DSH 的原会话。", 400);
  }
  if (cursor != null && cursor !== "" && !(typeof cursor === "string" && (/^[a-f0-9]{28}$/.test(cursor) || /^native\.\d{1,16}\.\d{1,7}\.[a-f0-9]{28}$/.test(cursor)))) {
    return fail("invalid_cursor", "页码无效，请刷新所选会话。", 400);
  }
  const dirs = Array.isArray(deps.dirs) ? deps.dirs.filter(absolute) : [];
  const matches = dirs.filter(d => same(d, workspaceDir));
  let ws = matches.length === 1 ? matches[0] : undefined;
  let unmountedDsh = false;
  let directAntigravityUnmounted = false;
  if (ws === undefined) {
    const emptyWs = workspaceDir === "" || workspaceDir == null;
    if (host === "antigravity" && (emptyWs || absolute(workspaceDir)) &&
        (deps.allowStandaloneAntigravity === true || typeof deps.isKnownAntigravitySession === "function")) {
      let known = deps.allowStandaloneAntigravity === true;
      if (!known && typeof deps.isKnownAntigravitySession === "function") {
        try { known = Boolean(await deps.isKnownAntigravitySession(sid)); } catch { known = false; }
      }
      if (known) {
        ws = emptyWs ? "" : workspaceDir;
        if (!emptyWs) directAntigravityUnmounted = true;
      }
    } else if (host === "dsh" && absolute(workspaceDir) && typeof deps.sessionRelay?.readDshHistory === "function") {
      unmountedDsh = true;
      ws = workspaceDir;
    }
  }
  if (ws === undefined) return {...fail("unknown_workspace", "无法确认该会话的挂载项目，请重新选择。"),
    historyAccess:historyAvailability("unknown_workspace")};
  const reader = host === "dsh" ? deps.sessionRelay?.readDshHistory : deps.readAgHistory;
  const selected = {hostId:host,sessionId:sid,workspaceDir:ws};
  const tracker = historyTracker(reader,selected,deps.describeHistory);
  const access=tracker.current();
  if(conflicts.has(access.state))
    return {...fail("session_mismatch",access.detail),...selected,scope:"relay",historyAccess:access};
  // A relay cursor cannot attest that the host still belongs to this project.
  // Re-check the original provider. Changing sources needs a fresh first page.
  const relayCursor=cursor && !cursor.startsWith("native.");
  let readWindowMeta = null;
  const page = await nativeHistoryPage(
    {...selected,cursor:relayCursor?undefined:cursor,limit:pageLimit},
    async query=>{
      const packet=await tracker.read(query);
      return packet?.ok===false && conflicts.has(packet.reason)?{ok:false,reason:"session_mismatch"}:packet;
    },
    {
      dialogue:input[Symbol.for("exo.dialogue")] === true,
      onReadWindow: (meta) => { readWindowMeta = meta; },
    },
  );
  if (page) {
    if(relayCursor && page.ok)return {...fail("cursor_mismatch","原生记录现已可用，请刷新所选会话。"),
      historyAccess:historyAvailability("native",Date.now())};
    if ((unmountedDsh || directAntigravityUnmounted) && !page.ok && page.reason === "session_mismatch") {
      return {...fail("unknown_workspace", "无法确认该会话的挂载项目，请重新选择。"),
        historyAccess:historyAvailability("unknown_workspace")};
    }
    let finalPage = page;
    if (page.ok && !cursor && Array.isArray(page.messages)) {
      let verifiedDeliveries;
      if (typeof input.verifiedMobileDeliveries === "function") {
        try {
          const confirmed = await input.verifiedMobileDeliveries();
          if (confirmed instanceof Set && confirmed.size > 0) verifiedDeliveries = confirmed;
        } catch { /* History remains usable without asserted delivery metadata. */ }
      }
      const mergedMessages = await mergePendingMobileMessages(page.messages, {
        host,
        sid,
        ws,
        deps,
        verifiedDeliveries,
        allWindowMessages: readWindowMeta?.allMessages,
        hasPrevious: Boolean(page.nextCursor || readWindowMeta?.hasPrevious),
      });
      if (mergedMessages !== page.messages) {
        finalPage = { ...page, messages: mergedMessages };
      }
    }
    if (finalPage.ok && Array.isArray(finalPage.messages)) {
      const enhanced = enhanceVisibleMessages(finalPage.messages);
      if (enhanced !== finalPage.messages) {
        finalPage = { ...finalPage, messages: enhanced };
      }
    }
    const state=finalPage.ok ? (finalPage.messages?.length ? "native":"no_public_text") :
      (["cursor_mismatch","session_mismatch","stale_source","invalid_target"].includes(finalPage.reason) ? "source_changed":"unverified");
    return {...finalPage,historyAccess:historyAvailability(state,Date.now())};
  }
  if (unmountedDsh || directAntigravityUnmounted) {
    return {...fail("unknown_workspace", "无法确认该会话的挂载项目，请重新选择。"),
      historyAccess:historyAvailability("unknown_workspace")};
  }
  const historyAccess = tracker.current();
  if (ws === "") {
    if (cursor) return fail("cursor_mismatch", "页码与该会话不符或已失效，请刷新。");
    const pendingMessages = await mergePendingMobileMessages([], { host, sid, ws: "", deps });
    return {
      ok: true, hostId: host, sessionId: sid, workspaceDir: "", scope: "relay", historyAccess,
      notice: pendingMessages.length > 0
        ? "已显示刚发往该独立会话的待同步手机消息，原会话落盘后将自动衔接。"
        : "该独立会话暂未读取到公开对话记录。" + historyAccess.detail,
      messages: pendingMessages,
    };
  }
  const rows = [], seen = new Set(), target = [host, sid, ws];
  let verified = new Set();
  const add = (key, part, at, role, phase, text, attachments) => {
    const id = hash([...target, key, part]);
    if (seen.has(id)) return;
    seen.add(id);
    rows.push({ id, role, phase, text, time: Date.parse(at) || 0,
      ...(Array.isArray(attachments) && attachments.length > 0 ? { attachments } : {}),
      ...(part==="message" && role==="user" && verified.has(key) ? {deliveryId:key} : {}) });
  };
  let records = [];
  try {
    const all = await deps.sessionRelay?.roomLetters?.(ws);
    if (Array.isArray(all)) records = all.filter(d => same(d?.workspaceDir, ws) && side(d, host, sid));
  } catch { return fail("relay_unavailable", "暂时无法读取本项目的会话往来。", 503); }
  if (typeof input.verifiedMobileDeliveries==="function" && records.some(d=>d.mobileTurn)) {
    try {
      const confirmed=await input.verifiedMobileDeliveries();
      if (confirmed instanceof Set) verified=new Set(records.filter(d=>d.mobileTurn && d.fromHost==="shellmind" &&
        side(d,host,sid)==="received" && confirmed.has(d.deliveryId)).map(d=>d.deliveryId));
    } catch { /* History remains usable without an asserted delivery link. */ }
  }
  let conversation;
  if (host === "antigravity") {
    try { conversation = await deps.getAntigravityApi?.()?.getConversation?.(sid); } catch {}
    if (conversation && (conversation.id !== sid || (conversation.hostId && conversation.hostId !== host) ||
        (conversation.sessionId && conversation.sessionId !== sid) ||
        (conversation.workspaceDir && !same(conversation.workspaceDir, ws)))) {
      return fail("session_mismatch", "反重力返回的会话或项目与所选目标不一致，请刷新。");
    }
    // Older summaries can lack a workspace. A single letter, even addressed
    // to this session, cannot establish that the unscoped summary belongs here.
    const reciprocal=records.some(d=>validId(d.deliveryId) && side(d,host,sid)==="sent") &&
      records.some(d=>validId(d.deliveryId) && side(d,host,sid)==="received" && signedByRecipient(d));
    if ((!conversation?.workspaceDir && !reciprocal) || conversation?.hidden || conversation?.internal ||
        conversation?.private || conversation?.visible===false ||
        (conversation?.visibility!=null && !["public","visible","user"].includes(conversation.visibility)))
      conversation = undefined;
  }
  const notice = ["仅显示该原会话在所选项目的外骨骼往来，宿主未提供完整对话记录。"];
  notice.push(historyAccess.detail);
  relayMessages(records, host, sid, add, deps.registerMedia);
  // Only the relay fallback includes attributed, shared project activity.
  // Missing data never grants access to a different project's timeline.
  if (typeof deps.projectActivity==="function") {
    try {
      const events=sessionActivity(await deps.projectActivity(ws),selected);
      for(const event of events)add(event.key,"project",event.at,"assistant","commentary",event.text);
      if(events.length)notice.push("含本会话实名登记的项目工作，验收仅代表当时对应的版本。");
    } catch { notice.push("暂时无法核对本会话的项目工作记录。"); }
  }
  if (nonempty(conversation?.summary)) {
    add(sid, "summary", conversation.updateTime || conversation.updatedAt || new Date().toISOString(),
      "assistant", "commentary", "【反重力当前会话摘要，供参考】\n" + conversation.summary);
    notice.push("另附宿主摘要，摘要不能证明本次任务完成。");
  }
  if (!rows.length) notice.push("尚未找到本项目中可核对的会话往来。");
  rows.sort((a, b) => a.time - b.time);
  const end = cursor ? rows.findIndex(m => m.id === cursor) : rows.length;
  if (end < 0) return fail("cursor_mismatch", "页码与该会话不符或已失效，请刷新。");
  const messages = [];
  let bytes = 0;
  for (let i = end - 1; i >= 0 && messages.length < pageLimit; i--) {
    const { time, ...rawItem } = rows[i];
    let item = enhanceVisibleMessage(rawItem);
    let n = Buffer.byteLength(JSON.stringify(item));
    if (n + bytes > MAX_PAGE_BYTES) {
      if (!messages.length) {
        const bounded = truncateVisibleTextByBytes(item.text, Math.max(16 * 1024, MAX_PAGE_BYTES - 4096));
        item = { ...item, text: bounded.text, truncated: true };
        n = Buffer.byteLength(JSON.stringify(item));
      } else {
        break;
      }
    }
    messages.unshift(item);
    bytes += n;
  }
  return { ok: true, hostId: host, sessionId: sid, workspaceDir: ws, scope: "relay", historyAccess, notice: notice.join(""), messages,
    ...(messages.length < end && messages.length ? { nextCursor: messages[0].id } : {}) };
}
