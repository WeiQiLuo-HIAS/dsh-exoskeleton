/**
 * Claim Provenance, Version-Locked Anchors & Reverse Citation Tracking (`daemon/claim-provenance.mjs`).
 *
 * Pure Node ESM, zero external dependencies, completely isolated from existing daemon files.
 *
 * Shared primitive for group rooms, independent reviews, drafts, thought conclusions, and tasks:
 *  1. Immutable, version-locked anchors (`message_quote`, `image_region`, `file_version`, or combined).
 *  2. Strictly typed follow-up notes (`evidence`, `dispute`, `correction`, `requirement_change`)
 *     that NEVER overwrite or delete the original quote, with strict 403 permission guards and
 *     zero-leak anonymous projection (`projectAnchorForViewer`).
 *  3. Reverse citation tracking (`registerCitation`, `findAffectedByAnchor`, `inspectConsumerCitations`,
 *     `acknowledgeCitationUpdate`) with per-section staleness detection and zero auto-overwrite.
 *  4. Effective requirement snapshot (`getEffectiveRequirementSnapshot`) that serves active requirements
 *     and canonical artifacts without leaking superseded rules or retroactively blaming older replies.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const CLAIM_PROVENANCE_SCHEMA = "exo.claim-provenance.v1";
export const CLAIM_PROVENANCE_FILENAME = "claim-provenance.json";

export const ANCHOR_KINDS = Object.freeze([
  "message_quote",
  "image_region",
  "file_version",
  "composite",
]);

export const TARGET_KINDS = Object.freeze([
  "message_quote",
  "image_region",
  "file_version",
]);

export const NOTE_TYPES = Object.freeze([
  "evidence",
  "dispute",
  "correction",
  "requirement_change",
]);

export const CONSUMER_KINDS = Object.freeze([
  "room_message",
  "summary",
  "thought_conclusion",
  "draft",
  "task",
]);

const ANCHOR_KIND_GUIDE =
  "message_quote（消息摘录：需 messageId、quote）" +
  " | image_region（图片选区：需 attachmentId、fileName、sha256，可选 region、attachmentIndex）" +
  " | file_version（文件版本片段：需 filePath 以及 version 或 sha256）" +
  " | composite（复合锚点：需非空 targets 数组，每项 kind 为 message_quote / image_region / file_version）";

const NOTE_TYPE_GUIDE =
  "evidence（补证据） | dispute（提异议） | correction（仅原作者或机主更正/撤回） | requirement_change（仅机主登记要求变更）";

const ANON_ID_RE = /^anon-\d{4}$/;
const SENSITIVE_OWNER_WORDS_RE = /(?:机主|老板|管理员|owner|admin|匿名)/i;
const FORBIDDEN_PUBLIC_KEYS = Object.freeze([
  "isAnonymous",
  "anonymous",
  "anonymousId",
  "anonymousAlias",
  "selfAnonymous",
  "ownerAnonymous",
  "realFrom",
  "realAuthorId",
  "realAuthorName",
  "isOwner",
  "isAnonymousActor",
]);

function cleanText(raw, maxLen = 8000) {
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

function parseIso(raw, fallback = new Date().toISOString()) {
  if (typeof raw === "string" && raw.trim() && Number.isFinite(Date.parse(raw))) {
    return new Date(Date.parse(raw)).toISOString();
  }
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return new Date(raw).toISOString();
  }
  return fallback;
}

function normalizeWorkspaceDir(raw) {
  const s = cleanText(raw, 512);
  if (!s) return "";
  if (s === "@all" || /^group-[a-z0-9_-]{3,64}$/i.test(s)) return s;
  return resolve(s).replace(/[\\/]+$/, "");
}

function normalizeWorkspaceKey(raw) {
  const norm = normalizeWorkspaceDir(raw);
  if (!norm) return "";
  if (norm === "@all" || /^group-[a-z0-9_-]{3,64}$/i.test(norm)) return norm.toLowerCase();
  const unified = norm.replace(/\\/g, "/");
  return process.platform === "win32" ? unified.toLowerCase() : unified;
}

function normalizeFilePath(raw) {
  const s = cleanText(raw, 512);
  if (!s) return "";
  return s.replace(/\\/g, "/");
}

const MIME_BY_EXT = Object.freeze({
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".pdf": "application/pdf",
  ".md": "text/markdown",
  ".txt": "text/plain",
  ".json": "application/json",
  ".cdxml": "chemical/x-cdxml",
});

function inferMimeFromFileName(fileName) {
  const clean = cleanText(fileName || "", 260).toLowerCase();
  const dot = clean.lastIndexOf(".");
  if (dot < 0) return "image/png";
  const ext = clean.slice(dot);
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

function sanitizeAttachmentUrl(raw) {
  const s = cleanText(raw || "", 1024);
  if (!s) return "";
  // Never allow native filesystem paths, UNC paths, Windows drive letters, or file:// URLs.
  if (/^(?:[a-zA-Z]:[\\/]|\\\\|file:|data:|javascript:)/i.test(s)) return "";
  if (s.includes("\\") || s.includes("..")) return "";
  if (s.startsWith("/api/") || /^https?:\/\/[^\s]+$/i.test(s)) return s;
  return "";
}

function sanitizeAttachmentSize(raw) {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 0) return NaN;
  return n;
}

function sanitizeAttachmentIndex(raw) {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw === "boolean") return NaN;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 0) return NaN;
  return n;
}

function normalizeRegionObject(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const x = Number(raw.x);
  const y = Number(raw.y);
  const width = Number(raw.width ?? raw.w);
  const height = Number(raw.height ?? raw.h);
  if (![x, y, width, height].every(Number.isFinite)) return null;
  return { x, y, width, height };
}

function deriveAnonymousIdentity(workspaceKey, seed = "") {
  const digest = createHash("sha256")
    .update(`claim-provenance-anon-v1\0${workspaceKey}\0${seed}`)
    .digest("hex");
  const code = String((Number.parseInt(digest.slice(0, 8), 16) % 9000) + 1000);
  return {
    anonymousId: `anon-${code}`,
    anonymousAlias: `同伴 ${code}`,
  };
}

function sanitizeAnonymousIdentity(rawId, rawAlias, workspaceKey, seed = "") {
  const fallback = deriveAnonymousIdentity(workspaceKey, seed);
  const anonymousId = typeof rawId === "string" && ANON_ID_RE.test(rawId.trim())
    ? rawId.trim()
    : fallback.anonymousId;
  const candidateAlias = cleanText(rawAlias || "", 64);
  const anonymousAlias = candidateAlias && !SENSITIVE_OWNER_WORDS_RE.test(candidateAlias)
    ? candidateAlias
    : `同伴 ${anonymousId.slice(5)}`;
  return { anonymousId, anonymousAlias };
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

function validateRegion(raw) {
  if (raw === undefined || raw === null) return { ok: true, region: undefined };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "region 必须为 { x, y, width, height } 对象" };
  }
  const hasWidth = raw.width !== undefined && raw.width !== null;
  const hasW = raw.w !== undefined && raw.w !== null;
  const hasHeight = raw.height !== undefined && raw.height !== null;
  const hasH = raw.h !== undefined && raw.h !== null;

  const x = Number(raw.x);
  const y = Number(raw.y);
  const width = Number(hasWidth ? raw.width : raw.w);
  const height = Number(hasHeight ? raw.height : raw.h);

  if (hasWidth && hasW && Math.abs(Number(raw.width) - Number(raw.w)) > 1e-9) {
    return { ok: false, error: "region 同时传入了 width 与 w 且数值不一致" };
  }
  if (hasHeight && hasH && Math.abs(Number(raw.height) - Number(raw.h)) > 1e-9) {
    return { ok: false, error: "region 同时传入了 height 与 h 且数值不一致" };
  }
  if (![x, y, width, height].every(Number.isFinite)) {
    return { ok: false, error: "region 的 x, y, width, height 必须为有效数字" };
  }
  if (x < 0 || x > 1 || y < 0 || y > 1 || width <= 0 || width > 1 || height <= 0 || height > 1) {
    return { ok: false, error: "region 坐标必须归一化在 0~1 范围内且宽高大于 0" };
  }
  if (x + width > 1.000001 || y + height > 1.000001) {
    return { ok: false, error: "region 超出图片归一化边界 [0, 1]" };
  }
  return { ok: true, region: { x, y, width, height } };
}

function validateSingleTarget(rawTarget) {
  if (!rawTarget || typeof rawTarget !== "object" || Array.isArray(rawTarget)) {
    return { ok: false, error: "引用目标必须为对象" };
  }
  const kind = cleanId(rawTarget.kind, 40);
  if (!TARGET_KINDS.includes(kind)) {
    if (kind === "composite") {
      return {
        ok: false,
        error: `composite 复合锚点需要传入非空 targets 数组，数组每项的 kind 须为以下之一：${TARGET_KINDS.join(", ")}。全部合法 kind：${ANCHOR_KINDS.join(", ")}（${ANCHOR_KIND_GUIDE}）`,
      };
    }
    return {
      ok: false,
      error: `不支持的锚点类型：${rawTarget.kind || "(空)"}。合法 kind 必须为以下之一：${ANCHOR_KINDS.join(", ")}（${ANCHOR_KIND_GUIDE}）`,
    };
  }

  if (kind === "message_quote") {
    const messageId = cleanId(rawTarget.messageId);
    const quote = cleanText(rawTarget.quote, 8000);
    if (!messageId) return { ok: false, error: "message_quote 锚点需要有效的 messageId" };
    if (!quote) return { ok: false, error: "message_quote 锚点需要非空的原句 quote" };

    const out = { kind, messageId, quote };
    if (rawTarget.charStart !== undefined && rawTarget.charStart !== null) {
      const charStart = Number(rawTarget.charStart);
      if (!Number.isInteger(charStart) || charStart < 0) {
        return { ok: false, error: "charStart 必须为非负整数" };
      }
      out.charStart = charStart;
    }
    if (rawTarget.charEnd !== undefined && rawTarget.charEnd !== null) {
      const charEnd = Number(rawTarget.charEnd);
      if (!Number.isInteger(charEnd) || charEnd < 0) {
        return { ok: false, error: "charEnd 必须为非负整数" };
      }
      if (out.charStart !== undefined && charEnd < out.charStart) {
        return { ok: false, error: "charEnd 不能小于 charStart" };
      }
      out.charEnd = charEnd;
    }
    return { ok: true, target: out };
  }

  if (kind === "image_region") {
    const attachmentId = cleanId(rawTarget.attachmentId);
    const fileName = cleanText(rawTarget.fileName || rawTarget.name || "", 260);
    const sha256 = cleanId(rawTarget.sha256, 128);
    if (!attachmentId) return { ok: false, error: "image_region 锚点需要有效的 attachmentId" };
    if (!fileName) return { ok: false, error: "image_region 锚点需要有效的 fileName" };
    if (!sha256) return { ok: false, error: "image_region 锚点需要绑定图片版本指纹 sha256" };

    const regCheck = validateRegion(rawTarget.region);
    if (!regCheck.ok) return { ok: false, error: regCheck.error };

    const size = sanitizeAttachmentSize(rawTarget.size);
    if (size !== undefined && !Number.isFinite(size)) {
      return { ok: false, error: "size 必须为非负整数" };
    }
    const rawIdx = rawTarget.attachmentIndex !== undefined ? rawTarget.attachmentIndex : rawTarget.index;
    const attachmentIndex = sanitizeAttachmentIndex(rawIdx);
    if (attachmentIndex !== undefined && !Number.isFinite(attachmentIndex)) {
      return { ok: false, error: "attachmentIndex 必须为非负整数" };
    }

    const messageId = cleanId(rawTarget.messageId || "");
    const url = sanitizeAttachmentUrl(rawTarget.url || "");
    const mime = cleanText(rawTarget.mime || "", 120) || inferMimeFromFileName(fileName);
    const attachmentKind = cleanId(rawTarget.attachmentKind || rawTarget.mediaKind || "", 40)
      || (mime.startsWith("image/") ? "image" : "file");
    const note = cleanText(rawTarget.quote || rawTarget.caption || rawTarget.label || "", 2000);
    return {
      ok: true,
      target: {
        kind,
        ...(messageId ? { messageId } : {}),
        attachmentId,
        fileName,
        sha256,
        ...(url ? { url } : {}),
        mime,
        attachmentKind,
        ...(size !== undefined ? { size } : {}),
        ...(attachmentIndex !== undefined ? { attachmentIndex } : {}),
        ...(regCheck.region ? { region: regCheck.region } : {}),
        ...(note ? { caption: note } : {}),
      },
    };
  }

  // kind === "file_version"
  const filePath = normalizeFilePath(rawTarget.filePath);
  const version = cleanId(rawTarget.version || "", 120);
  const sha256 = cleanId(rawTarget.sha256 || "", 128);
  if (!filePath) return { ok: false, error: "file_version 锚点需要有效的 filePath" };
  if (!version && !sha256) {
    return { ok: false, error: "file_version 锚点至少需要提供 version 或 sha256 以锁定具体文件版本" };
  }

  const out = {
    kind,
    filePath,
    ...(version ? { version } : {}),
    ...(sha256 ? { sha256 } : {}),
  };
  if (rawTarget.lineStart !== undefined && rawTarget.lineStart !== null) {
    const lineStart = Number(rawTarget.lineStart);
    if (!Number.isInteger(lineStart) || lineStart < 1) {
      return { ok: false, error: "lineStart 必须为正整数" };
    }
    out.lineStart = lineStart;
  }
  if (rawTarget.lineEnd !== undefined && rawTarget.lineEnd !== null) {
    const lineEnd = Number(rawTarget.lineEnd);
    if (!Number.isInteger(lineEnd) || lineEnd < 1) {
      return { ok: false, error: "lineEnd 必须为正整数" };
    }
    if (out.lineStart !== undefined && lineEnd < out.lineStart) {
      return { ok: false, error: "lineEnd 不能小于 lineStart" };
    }
    out.lineEnd = lineEnd;
  }
  const excerpt = cleanText(rawTarget.quote || rawTarget.excerpt || "", 4000);
  if (excerpt) out.excerpt = excerpt;
  return { ok: true, target: out };
}

function sanitizeAttachmentRef(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "string") {
    const ref = cleanText(raw, 260);
    return ref ? { ref } : undefined;
  }
  if (typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out = {};
  const attachmentId = cleanId(raw.attachmentId || "");
  const fileName = cleanText(raw.fileName || "", 260);
  const filePath = normalizeFilePath(raw.filePath || "");
  const version = cleanId(raw.version || "", 120);
  const sha256 = cleanId(raw.sha256 || "", 128);
  const kind = cleanId(raw.kind || "", 40);
  const label = cleanText(raw.label || "", 240);
  if (attachmentId) out.attachmentId = attachmentId;
  if (fileName) out.fileName = fileName;
  if (filePath) out.filePath = filePath;
  if (version) out.version = version;
  if (sha256) out.sha256 = sha256;
  if (kind) out.kind = kind;
  if (label) out.label = label;
  return Object.keys(out).length > 0 ? out : undefined;
}

function stripForbiddenPublicKeys(obj) {
  if (!obj || typeof obj !== "object") return obj;
  for (const key of FORBIDDEN_PUBLIC_KEYS) {
    delete obj[key];
  }
  return obj;
}

function maskOwnerIdentityIfNeeded(idValue, nameValue, fallbackId, fallbackAlias) {
  const idLower = typeof idValue === "string" ? idValue.trim().toLowerCase() : "";
  const isOwnerLikeId = idLower === "owner" || idLower === "human" || idLower === "机主";
  const isOwnerLikeName = typeof nameValue === "string" && /(?:机主|owner)/i.test(nameValue);
  return {
    id: isOwnerLikeId ? fallbackId : idValue,
    name: (isOwnerLikeId || isOwnerLikeName) ? fallbackAlias : nameValue,
  };
}

/**
 * Project an anchor for a given viewer perspective.
 *
 * When `isOwnerView` is false (ordinary member / AI view), an anonymous anchor NEVER exposes
 * "owner", "机主", or any internal anonymity metadata keys (`isAnonymous`, `anonymousAlias`, etc.).
 *
 * @param {any} anchor
 * @param {{ isOwnerView?: boolean }} [options]
 */
export function projectAnchorForViewer(anchor, options = {}) {
  if (!anchor || typeof anchor !== "object") return null;
  const isOwnerView = options?.isOwnerView === true;
  const copy = structuredClone(anchor);

  if (isOwnerView) {
    return copy;
  }

  const isAnonAnchor = copy.isAnonymous === true;
  const anonId = copy.anonymousId || deriveAnonymousIdentity(copy.workspaceKey || "", copy.anchorId || "").anonymousId;
  const anonAlias = (copy.anonymousAlias && !SENSITIVE_OWNER_WORDS_RE.test(copy.anonymousAlias))
    ? copy.anonymousAlias
    : `同伴 ${anonId.slice(5)}`;
  const realAuthorId = copy.authorId || "";

  if (isAnonAnchor) {
    copy.authorId = anonId;
    copy.authorName = anonAlias;
    if (copy.createdBy === realAuthorId || copy.createdBy === "owner" || copy.createdBy === "human" || copy.createdBy === "机主") {
      copy.createdBy = anonId;
      if (copy.createdByName !== undefined) copy.createdByName = anonAlias;
    } else if (copy.createdByName && /(?:机主|owner)/i.test(copy.createdByName)) {
      copy.createdByName = anonAlias;
    }
  }

  if (Array.isArray(copy.notes)) {
    copy.notes = copy.notes.map(note => {
      const n = { ...note };
      const shouldMaskNote = n.isAnonymousActor === true
        || (isAnonAnchor && (n.actorId === realAuthorId || n.actorId === "owner" || n.actorId === "human" || n.actorId === "机主"));
      if (shouldMaskNote) {
        const noteAnonId = n.anonymousId && ANON_ID_RE.test(n.anonymousId) ? n.anonymousId : anonId;
        const noteAnonAlias = n.anonymousAlias && !SENSITIVE_OWNER_WORDS_RE.test(n.anonymousAlias)
          ? n.anonymousAlias
          : `同伴 ${noteAnonId.slice(5)}`;
        n.actorId = noteAnonId;
        n.actorName = noteAnonAlias;
      } else if (isAnonAnchor) {
        const masked = maskOwnerIdentityIfNeeded(n.actorId, n.actorName, anonId, anonAlias);
        n.actorId = masked.id;
        n.actorName = masked.name;
      }
      stripForbiddenPublicKeys(n);
      return n;
    });
  }

  if (Array.isArray(copy.targets)) {
    copy.targets = copy.targets.map(t => stripForbiddenPublicKeys({ ...t }));
  }

  delete copy.workspaceKey;
  stripForbiddenPublicKeys(copy);
  return copy;
}

/**
 * Project an `image_region` anchor (or composite anchor containing an `image_region` target)
 * into the frontend/thought attachment reference shape.
 *
 * Security guarantee: NEVER emits any native local filesystem `path` or `filePath`.
 *
 * @param {any} anchor
 * @param {{ url?: string; mime?: string; kind?: string; size?: number }} [overrides]
 */
export function toThoughtAttachmentRef(anchor, overrides = {}) {
  if (!anchor || typeof anchor !== "object") return null;
  const targets = Array.isArray(anchor.targets) ? anchor.targets : [];
  const imgTarget = anchor.kind === "image_region"
    ? (targets.find(t => t && t.kind === "image_region") || anchor)
    : targets.find(t => t && t.kind === "image_region");
  if (!imgTarget || !cleanId(imgTarget.attachmentId || "") || !cleanId(imgTarget.sha256 || "")) {
    return null;
  }

  const id = cleanId(imgTarget.attachmentId);
  const sha256 = cleanId(imgTarget.sha256, 128);
  const name = cleanText(imgTarget.fileName || imgTarget.name || "", 260) || "图片";
  const url = sanitizeAttachmentUrl(overrides?.url ?? imgTarget.url ?? anchor.url ?? "");
  const mime = cleanText(overrides?.mime || imgTarget.mime || anchor.mime || "", 120)
    || inferMimeFromFileName(name);
  const kind = cleanId(overrides?.kind || imgTarget.attachmentKind || anchor.attachmentKind || "", 40)
    || (mime.startsWith("image/") ? "image" : "file");
  const rawSize = overrides?.size ?? imgTarget.size ?? anchor.size;
  const parsedSize = sanitizeAttachmentSize(rawSize);
  const size = Number.isFinite(parsedSize) ? parsedSize : 0;
  const rawIndex = overrides?.index ?? overrides?.attachmentIndex
    ?? imgTarget.attachmentIndex ?? imgTarget.index
    ?? anchor.attachmentIndex ?? anchor.index;
  const parsedIndex = sanitizeAttachmentIndex(rawIndex);
  const index = Number.isFinite(parsedIndex) ? parsedIndex : undefined;
  const region = normalizeRegionObject(imgTarget.region || anchor.region);
  const messageId = cleanId(imgTarget.messageId || anchor.messageId || "");
  const anchorId = cleanId(anchor.anchorId || "");

  return {
    id,
    url,
    sha256,
    name,
    mime,
    kind,
    size,
    ...(index !== undefined ? { index } : {}),
    ...(region ? { region } : {}),
    ...(messageId ? { messageId } : {}),
    ...(anchorId ? { anchorId } : {}),
  };
}

function summarizeBadge(pendingNotes) {
  if (!pendingNotes.length) return "";
  if (pendingNotes.some(n => n.type === "correction")) return "依据已由原作者更正";
  if (pendingNotes.some(n => n.type === "requirement_change")) return "依据对应要求已变更";
  if (pendingNotes.some(n => n.type === "dispute")) return "依据有新增异议或反例";
  if (pendingNotes.some(n => n.type === "evidence")) return "依据有新增证据补充";
  return "依据有更新";
}

function evaluateCitation(citation, anchor, { isOwnerView = true } = {}) {
  const projectedAnchor = anchor ? projectAnchorForViewer(anchor, { isOwnerView }) : null;
  const baselineSeq = Math.max(
    citation.citedAtNoteSeq || 0,
    citation.reviewedUpToSeq ?? (citation.citedAtNoteSeq || 0),
  );
  const currentNoteSeq = anchor ? anchor.noteSeq : baselineSeq;
  const rawPendingNotes = anchor
    ? anchor.notes.filter(n => n.seq > baselineSeq)
    : [];
  const projectedNotes = projectedAnchor && Array.isArray(projectedAnchor.notes)
    ? projectedAnchor.notes.filter(n => n.seq > baselineSeq)
    : rawPendingNotes.map(n => ({ ...n }));
  const stale = currentNoteSeq > baselineSeq;

  return {
    citationId: citation.citationId,
    workspaceDir: citation.workspaceDir,
    consumerKind: citation.consumerKind,
    consumerId: citation.consumerId,
    consumerLabel: citation.consumerLabel,
    sectionKey: citation.sectionKey,
    anchorId: citation.anchorId,
    citedAt: citation.citedAt,
    citedAtNoteSeq: citation.citedAtNoteSeq,
    reviewedUpToSeq: citation.reviewedUpToSeq,
    reviewedAt: citation.reviewedAt,
    reviewedBy: citation.reviewedBy,
    ...(citation.reviewNote ? { reviewNote: citation.reviewNote } : {}),
    ...(citation.effectiveContext ? { effectiveContext: structuredClone(citation.effectiveContext) } : {}),
    baselineSeq,
    currentNoteSeq,
    stale,
    badge: summarizeBadge(projectedNotes),
    hasNewCorrection: projectedNotes.some(n => n.type === "correction"),
    hasNewDispute: projectedNotes.some(n => n.type === "dispute"),
    hasNewEvidence: projectedNotes.some(n => n.type === "evidence"),
    hasNewRequirementChange: projectedNotes.some(n => n.type === "requirement_change"),
    updates: projectedNotes,
    anchor: projectedAnchor,
  };
}

/**
 * Create a claim provenance & reverse citation store.
 *
 * @param {{
 *   exoHome?: string;
 *   filePath?: string;
 * }} [options]
 */
export function createClaimProvenanceStore(options = {}) {
  const filePath = cleanText(options.filePath || "", 1024)
    || (cleanText(options.exoHome || "", 1024)
      ? join(cleanText(options.exoHome, 1024), CLAIM_PROVENANCE_FILENAME)
      : "");

  /** @type {Map<string, any>} */
  const anchors = new Map();
  /** @type {Map<string, any>} */
  const citations = new Map();

  function loadFromDisk() {
    if (!filePath || !existsSync(filePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;

      for (const raw of Array.isArray(parsed.anchors) ? parsed.anchors : []) {
        if (!raw || typeof raw !== "object" || !cleanId(raw.anchorId)) continue;
        const workspaceDir = normalizeWorkspaceDir(raw.workspaceDir);
        const workspaceKey = normalizeWorkspaceKey(workspaceDir);
        if (!workspaceKey) continue;
        const loaded = {
          ...structuredClone(raw),
          workspaceDir,
          workspaceKey,
          noteSeq: Number.isInteger(raw.noteSeq) && raw.noteSeq >= 0 ? raw.noteSeq : (Array.isArray(raw.notes) ? raw.notes.length : 0),
          notes: Array.isArray(raw.notes) ? structuredClone(raw.notes) : [],
        };
        if (loaded.region) {
          const normReg = normalizeRegionObject(loaded.region);
          if (normReg) loaded.region = normReg;
        }
        if (Array.isArray(loaded.targets)) {
          for (const t of loaded.targets) {
            if (t && t.region) {
              const normReg = normalizeRegionObject(t.region);
              if (normReg) t.region = normReg;
            }
          }
        }
        anchors.set(raw.anchorId, loaded);
      }

      for (const raw of Array.isArray(parsed.citations) ? parsed.citations : []) {
        if (!raw || typeof raw !== "object" || !cleanId(raw.citationId)) continue;
        const workspaceDir = normalizeWorkspaceDir(raw.workspaceDir);
        const workspaceKey = normalizeWorkspaceKey(workspaceDir);
        if (!workspaceKey) continue;
        citations.set(raw.citationId, {
          ...structuredClone(raw),
          workspaceDir,
          workspaceKey,
        });
      }
    } catch {
      // Safe fallback to empty store if file is unreadable or corrupt.
    }
  }

  function persistToDisk() {
    if (!filePath) return;
    const anchorList = [...anchors.values()]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.anchorId.localeCompare(b.anchorId))
      .map(a => {
        const copy = structuredClone(a);
        delete copy.workspaceKey;
        return copy;
      });
    const citationList = [...citations.values()]
      .sort((a, b) => a.citedAt.localeCompare(b.citedAt) || a.citationId.localeCompare(b.citationId))
      .map(c => {
        const copy = structuredClone(c);
        delete copy.workspaceKey;
        return copy;
      });

    atomicWriteJson(filePath, {
      schema: CLAIM_PROVENANCE_SCHEMA,
      version: 1,
      updatedAt: new Date().toISOString(),
      anchors: anchorList,
      citations: citationList,
    });
  }

  function nextAnchorId() {
    let id = "";
    do {
      id = `anc-${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    } while (anchors.has(id));
    return id;
  }

  function nextCitationId() {
    let id = "";
    do {
      id = `cit-${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    } while (citations.has(id));
    return id;
  }

  function createAnchor(input = {}) {
    const workspaceDir = normalizeWorkspaceDir(input.workspaceDir);
    const workspaceKey = normalizeWorkspaceKey(workspaceDir);
    if (!workspaceDir) {
      return { ok: false, status: 400, code: "INVALID_WORKSPACE", error: "需要有效的 workspaceDir" };
    }

    const targets = [];
    if (Array.isArray(input.targets) && input.targets.length > 0) {
      const requestedKind = cleanId(input.kind || "", 40);
      if (input.kind !== undefined && input.kind !== null && input.kind !== "" && !ANCHOR_KINDS.includes(requestedKind)) {
        return {
          ok: false,
          status: 400,
          code: "INVALID_TARGET",
          error: `不支持的锚点类型：${input.kind}。合法 kind 必须为以下之一：${ANCHOR_KINDS.join(", ")}（${ANCHOR_KIND_GUIDE}）`,
        };
      }
      for (const rawT of input.targets) {
        const checked = validateSingleTarget(rawT);
        if (!checked.ok) {
          return { ok: false, status: 400, code: "INVALID_TARGET", error: checked.error };
        }
        targets.push(checked.target);
      }
    } else {
      const checked = validateSingleTarget(input);
      if (!checked.ok) {
        return { ok: false, status: 400, code: "INVALID_TARGET", error: checked.error };
      }
      targets.push(checked.target);
    }

    const primaryTarget = targets[0];
    const kind = targets.length > 1
      ? (ANCHOR_KINDS.includes(input.kind) ? input.kind : "composite")
      : primaryTarget.kind;

    const createdAt = parseIso(input.createdAt);
    const effectiveAt = input.effectiveAt !== undefined ? parseIso(input.effectiveAt, createdAt) : createdAt;
    const createdBy = cleanText(input.createdBy || input.authorId || "", 120) || "unknown";
    const createdByName = cleanText(input.createdByName || input.authorName || "", 120);
    const authorId = cleanText(input.authorId || input.createdBy || "", 120);
    const authorName = cleanText(input.authorName || "", 120);
    const topicKey = cleanId(input.topicKey || "", 120);
    const isAnonymous = input.isAnonymous === true || input.anonymous === true;
    const isRequirement = input.isRequirement === true;
    const label = cleanText(input.label || "", 200);
    const requirementLabel = isRequirement
      ? cleanText(input.requirementLabel || input.label || "", 200)
      : cleanText(input.requirementLabel || "", 200);

    const anchorId = nextAnchorId();
    const anonIdentity = isAnonymous
      ? sanitizeAnonymousIdentity(input.anonymousId, input.anonymousAlias, workspaceKey, `${authorId}:${anchorId}`)
      : null;

    const supersedesIds = Array.isArray(input.supersedesAnchorIds)
      ? [...new Set(input.supersedesAnchorIds.map(id => cleanId(id)).filter(Boolean))]
      : [];
    for (const oldId of supersedesIds) {
      const oldAnchor = anchors.get(oldId);
      if (!oldAnchor || oldAnchor.workspaceKey !== workspaceKey) {
        return {
          ok: false,
          status: 404,
          code: "SUPERSEDED_ANCHOR_NOT_FOUND",
          error: `要取代的旧要求锚点不存在：${oldId}`,
        };
      }
    }

    const artifacts = [];
    for (const ref of Array.isArray(input.artifacts) ? input.artifacts : []) {
      const cleanRef = sanitizeAttachmentRef(ref);
      if (cleanRef) artifacts.push(cleanRef);
    }
    for (const t of targets) {
      if (t.kind === "image_region") {
        artifacts.push({
          kind: "image_region",
          attachmentId: t.attachmentId,
          fileName: t.fileName,
          sha256: t.sha256,
        });
      } else if (t.kind === "file_version") {
        artifacts.push({
          kind: "file_version",
          filePath: t.filePath,
          ...(t.version ? { version: t.version } : {}),
          ...(t.sha256 ? { sha256: t.sha256 } : {}),
        });
      }
    }

    const record = {
      anchorId,
      workspaceDir,
      workspaceKey,
      kind,
      targets,
      // Expose primary target fields at top level for ergonomic access without mutating originals.
      ...(primaryTarget.messageId ? { messageId: primaryTarget.messageId } : {}),
      ...(primaryTarget.quote ? { quote: primaryTarget.quote } : {}),
      ...(primaryTarget.charStart !== undefined ? { charStart: primaryTarget.charStart } : {}),
      ...(primaryTarget.charEnd !== undefined ? { charEnd: primaryTarget.charEnd } : {}),
      ...(primaryTarget.attachmentId ? { attachmentId: primaryTarget.attachmentId } : {}),
      ...(primaryTarget.fileName ? { fileName: primaryTarget.fileName } : {}),
      ...(primaryTarget.sha256 ? { sha256: primaryTarget.sha256 } : {}),
      ...(primaryTarget.url ? { url: primaryTarget.url } : {}),
      ...(primaryTarget.mime ? { mime: primaryTarget.mime } : {}),
      ...(primaryTarget.attachmentKind ? { attachmentKind: primaryTarget.attachmentKind } : {}),
      ...(primaryTarget.size !== undefined ? { size: primaryTarget.size } : {}),
      ...(primaryTarget.attachmentIndex !== undefined ? { attachmentIndex: primaryTarget.attachmentIndex } : {}),
      ...(primaryTarget.region ? { region: { ...primaryTarget.region } } : {}),
      ...(primaryTarget.caption ? { caption: primaryTarget.caption } : {}),
      ...(primaryTarget.filePath ? { filePath: primaryTarget.filePath } : {}),
      ...(primaryTarget.version ? { version: primaryTarget.version } : {}),
      ...(primaryTarget.lineStart !== undefined ? { lineStart: primaryTarget.lineStart } : {}),
      ...(primaryTarget.lineEnd !== undefined ? { lineEnd: primaryTarget.lineEnd } : {}),
      ...(primaryTarget.excerpt ? { excerpt: primaryTarget.excerpt } : {}),
      ...(authorId ? { authorId } : {}),
      ...(authorName ? { authorName } : {}),
      ...(isAnonymous
        ? {
            isAnonymous: true,
            anonymousId: anonIdentity.anonymousId,
            anonymousAlias: anonIdentity.anonymousAlias,
          }
        : { isAnonymous: false }),
      ...(topicKey ? { topicKey } : {}),
      ...(label ? { label } : {}),
      ...(requirementLabel ? { requirementLabel } : {}),
      isRequirement,
      requirementStatus: isRequirement ? "active" : null,
      supersedesAnchorIds: supersedesIds,
      supersededByAnchorId: null,
      supersededByNoteId: null,
      supersededAt: null,
      artifacts,
      createdAt,
      createdBy,
      ...(createdByName ? { createdByName } : {}),
      effectiveAt,
      noteSeq: 0,
      notes: [],
      corrected: false,
      latestCorrectionNoteId: null,
      latestCorrectionText: null,
      correctedAt: null,
      hasDispute: false,
      hasRequirementChange: false,
    };

    anchors.set(anchorId, record);

    // Mark superseded older requirements while retaining all original text and effective timestamps.
    for (const oldId of supersedesIds) {
      const oldAnchor = anchors.get(oldId);
      if (oldAnchor) {
        oldAnchor.isRequirement = true;
        oldAnchor.requirementStatus = "superseded";
        oldAnchor.supersededByAnchorId = anchorId;
        oldAnchor.supersededAt = effectiveAt;
      }
    }

    persistToDisk();
    return {
      ok: true,
      status: 201,
      anchorId,
      anchor: projectAnchorForViewer(record, { isOwnerView: input.isOwnerView !== false }),
    };
  }

  function getAnchor(anchorId, options = {}) {
    const id = cleanId(anchorId);
    if (!id) return null;
    const record = anchors.get(id);
    if (!record) return null;
    const isOwnerView = options?.isOwnerView !== false;
    return projectAnchorForViewer(record, { isOwnerView });
  }

  function anchorMatchesFilter(record, filter) {
    if (filter.workspaceKey && record.workspaceKey !== filter.workspaceKey) return false;
    if (filter.kind && record.kind !== filter.kind && !record.targets.some(t => t.kind === filter.kind)) {
      return false;
    }
    if (filter.topicKey && record.topicKey !== filter.topicKey) return false;
    if (filter.messageId) {
      const hit = record.messageId === filter.messageId
        || record.targets.some(t => t.messageId === filter.messageId);
      if (!hit) return false;
    }
    if (filter.attachmentId) {
      const hit = record.attachmentId === filter.attachmentId
        || record.targets.some(t => t.attachmentId === filter.attachmentId);
      if (!hit) return false;
    }
    if (filter.sha256) {
      const hit = record.sha256 === filter.sha256
        || record.targets.some(t => t.sha256 === filter.sha256);
      if (!hit) return false;
    }
    if (filter.filePath) {
      const normPath = normalizeFilePath(filter.filePath);
      const hit = record.filePath === normPath
        || record.targets.some(t => t.filePath === normPath);
      if (!hit) return false;
    }
    if (filter.version) {
      const hit = record.version === filter.version
        || record.targets.some(t => t.version === filter.version);
      if (!hit) return false;
    }
    return true;
  }

  function listAnchors(filter = {}) {
    const workspaceKey = filter.workspaceDir ? normalizeWorkspaceKey(filter.workspaceDir) : "";
    const isOwnerView = filter.isOwnerView !== false;
    const normalizedFilter = {
      workspaceKey,
      kind: cleanId(filter.kind || "", 40),
      topicKey: cleanId(filter.topicKey || "", 120),
      messageId: cleanId(filter.messageId || ""),
      attachmentId: cleanId(filter.attachmentId || ""),
      sha256: cleanId(filter.sha256 || "", 128),
      filePath: cleanText(filter.filePath || "", 512),
      version: cleanId(filter.version || "", 120),
    };

    const items = [];
    for (const record of anchors.values()) {
      if (!anchorMatchesFilter(record, normalizedFilter)) continue;
      items.push(projectAnchorForViewer(record, { isOwnerView }));
    }
    items.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.anchorId.localeCompare(b.anchorId));

    return {
      ok: true,
      status: 200,
      count: items.length,
      anchors: items,
    };
  }

  function appendNote(input = {}) {
    const anchorId = cleanId(input.anchorId);
    const type = cleanId(input.type, 40);
    const text = cleanText(input.text, 8000);
    const actorId = cleanText(input.actorId || "", 120);
    const actorName = cleanText(input.actorName || "", 120) || actorId;
    const isOwner = input.isOwner === true;

    if (!NOTE_TYPES.includes(type)) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_NOTE_TYPE",
        error: `附注类型必须为以下之一：${NOTE_TYPES.join(", ")}（${NOTE_TYPE_GUIDE}）`,
      };
    }
    if (!anchorId) {
      return { ok: false, status: 400, code: "INVALID_ANCHOR_ID", error: "需要有效的 anchorId" };
    }
    if (!text) {
      return { ok: false, status: 400, code: "INVALID_TEXT", error: "附注内容 text 不能为空" };
    }
    if (!actorId) {
      return { ok: false, status: 400, code: "INVALID_ACTOR", error: "需要提供操作人 actorId" };
    }

    const record = anchors.get(anchorId);
    if (!record) {
      return { ok: false, status: 404, code: "ANCHOR_NOT_FOUND", error: `未找到锚点：${anchorId}` };
    }

    // Strict permission guards:
    //  - correction: only the original author (`actorId === anchor.authorId`) or owner (`isOwner === true`).
    //  - requirement_change: ONLY owner (`isOwner === true`).
    if (type === "correction") {
      const isOriginalAuthor = Boolean(record.authorId) && actorId === record.authorId;
      if (!isOriginalAuthor && !isOwner) {
        return {
          ok: false,
          status: 403,
          code: "FORBIDDEN",
          error: "越权操作：仅原作者本人或机主可提交更正/撤回说明（其他人请使用 dispute 提异议或 evidence 补证据）",
        };
      }
    }

    if (type === "requirement_change") {
      if (!isOwner) {
        return {
          ok: false,
          status: 403,
          code: "FORBIDDEN",
          error: "越权操作：仅机主可登记要求变更",
        };
      }
    }

    const at = parseIso(input.at);
    const effectiveAt = type === "requirement_change"
      ? parseIso(input.effectiveAt, at)
      : undefined;
    const sourceMessageId = cleanId(input.sourceMessageId || "");
    const attachmentRef = sanitizeAttachmentRef(input.attachmentRef);
    const artifacts = [];
    for (const ref of Array.isArray(input.artifacts) ? input.artifacts : []) {
      const cleanRef = sanitizeAttachmentRef(ref);
      if (cleanRef) artifacts.push(cleanRef);
    }
    if (attachmentRef) artifacts.push(attachmentRef);

    const supersedesPrevious = type === "requirement_change"
      ? input.supersedesPrevious !== false
      : false;
    const supersedesIds = Array.isArray(input.supersedesAnchorIds)
      ? [...new Set(input.supersedesAnchorIds.map(id => cleanId(id)).filter(Boolean))]
      : [];

    const seq = record.noteSeq + 1;
    const noteId = `note-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const isAnonActor = input.isAnonymousActor === true
      || (record.isAnonymous === true && (actorId === record.authorId || actorId === "owner"));

    const note = {
      noteId,
      seq,
      type,
      at,
      actorId,
      actorName,
      ...(sourceMessageId ? { sourceMessageId } : {}),
      ...(attachmentRef ? { attachmentRef } : {}),
      ...(artifacts.length > 0 ? { artifacts } : {}),
      ...(effectiveAt ? { effectiveAt } : {}),
      ...(type === "requirement_change"
        ? {
            supersedesPrevious,
            retroactiveFault: false,
            faultBoundaryNote: "新要求自生效时间点起适用，不追究此前按旧要求作答的责任。",
          }
        : {}),
      ...(isAnonActor
        ? {
            isAnonymousActor: true,
            anonymousId: record.anonymousId || deriveAnonymousIdentity(record.workspaceKey, actorId).anonymousId,
            anonymousAlias: record.anonymousAlias || `同伴 ${(record.anonymousId || "0000").slice(-4)}`,
          }
        : {}),
      text,
    };

    record.noteSeq = seq;
    record.notes.push(note);

    if (type === "correction") {
      record.corrected = true;
      record.latestCorrectionNoteId = noteId;
      record.latestCorrectionText = text;
      record.correctedAt = at;
    } else if (type === "dispute") {
      record.hasDispute = true;
    } else if (type === "requirement_change") {
      record.isRequirement = true;
      record.hasRequirementChange = true;
      if (supersedesPrevious) {
        record.requirementStatus = "superseded";
        record.supersededByNoteId = noteId;
        record.supersededAt = effectiveAt;
      }
      for (const oldId of supersedesIds) {
        const oldAnchor = anchors.get(oldId);
        if (oldAnchor && oldAnchor.workspaceKey === record.workspaceKey && oldAnchor.anchorId !== record.anchorId) {
          oldAnchor.isRequirement = true;
          oldAnchor.requirementStatus = "superseded";
          oldAnchor.supersededByNoteId = noteId;
          oldAnchor.supersededAt = effectiveAt;
        }
      }
    }

    persistToDisk();

    const projectedAnchor = projectAnchorForViewer(record, { isOwnerView: input.isOwnerView !== false });
    const projectedNote = projectedAnchor.notes.find(n => n.noteId === noteId) || { ...note };

    return {
      ok: true,
      status: 201,
      anchorId,
      noteSeq: record.noteSeq,
      note: projectedNote,
      anchor: projectedAnchor,
    };
  }

  function registerCitation(input = {}) {
    const workspaceDir = normalizeWorkspaceDir(input.workspaceDir);
    const workspaceKey = normalizeWorkspaceKey(workspaceDir);
    const consumerKind = cleanId(input.consumerKind, 40);
    const consumerId = cleanId(input.consumerId);
    const consumerLabel = cleanText(input.consumerLabel || consumerId, 240);
    const sectionKey = cleanId(input.sectionKey || "", 120);
    const anchorId = cleanId(input.anchorId);

    if (!workspaceDir) {
      return { ok: false, status: 400, code: "INVALID_WORKSPACE", error: "需要有效的 workspaceDir" };
    }
    if (!CONSUMER_KINDS.includes(consumerKind)) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_CONSUMER_KIND",
        error: `consumerKind 必须为以下之一：${CONSUMER_KINDS.join(", ")}`,
      };
    }
    if (!consumerId) {
      return { ok: false, status: 400, code: "INVALID_CONSUMER_ID", error: "需要有效的 consumerId" };
    }
    if (!anchorId) {
      return { ok: false, status: 400, code: "INVALID_ANCHOR_ID", error: "需要有效的 anchorId" };
    }

    const anchor = anchors.get(anchorId);
    if (!anchor) {
      return { ok: false, status: 404, code: "ANCHOR_NOT_FOUND", error: `未找到被引用的锚点：${anchorId}` };
    }
    if (anchor.workspaceKey !== workspaceKey) {
      return {
        ok: false,
        status: 400,
        code: "WORKSPACE_MISMATCH",
        error: "引用登记的 workspaceDir 与锚点归属群不一致",
      };
    }

    const citedAtNoteSeq = input.citedAtNoteSeq !== undefined && input.citedAtNoteSeq !== null
      ? Number(input.citedAtNoteSeq)
      : anchor.noteSeq;
    if (!Number.isInteger(citedAtNoteSeq) || citedAtNoteSeq < 0) {
      return { ok: false, status: 400, code: "INVALID_NOTE_SEQ", error: "citedAtNoteSeq 必须为非负整数" };
    }

    const citedAt = parseIso(input.citedAt);
    const effectiveContext = input.effectiveContext && typeof input.effectiveContext === "object"
      ? structuredClone(input.effectiveContext)
      : {
          capturedAt: citedAt,
          anchorEffectiveAt: anchor.effectiveAt,
          anchorNoteSeqAtCitation: citedAtNoteSeq,
          requirementStatusAtCitation: anchor.requirementStatus,
        };

    // Deduplicate identical (consumerKind, consumerId, sectionKey, anchorId) registrations.
    for (const existing of citations.values()) {
      if (
        existing.workspaceKey === workspaceKey
        && existing.consumerKind === consumerKind
        && existing.consumerId === consumerId
        && existing.sectionKey === sectionKey
        && existing.anchorId === anchorId
      ) {
        existing.consumerLabel = consumerLabel;
        persistToDisk();
        return {
          ok: true,
          status: 200,
          alreadyRegistered: true,
          citationId: existing.citationId,
          citation: evaluateCitation(existing, anchor, { isOwnerView: input.isOwnerView !== false }),
        };
      }
    }

    const citationId = nextCitationId();
    const entry = {
      citationId,
      workspaceDir,
      workspaceKey,
      consumerKind,
      consumerId,
      consumerLabel,
      sectionKey,
      anchorId,
      citedAt,
      citedAtNoteSeq,
      reviewedUpToSeq: citedAtNoteSeq,
      reviewedAt: null,
      reviewedBy: null,
      reviewNote: "",
      effectiveContext,
    };

    citations.set(citationId, entry);
    persistToDisk();

    return {
      ok: true,
      status: 201,
      alreadyRegistered: false,
      citationId,
      citation: evaluateCitation(entry, anchor, { isOwnerView: input.isOwnerView !== false }),
    };
  }

  function findAffectedByAnchor(anchorId, options = {}) {
    const id = cleanId(anchorId);
    if (!id) {
      return { ok: false, status: 400, code: "INVALID_ANCHOR_ID", error: "需要有效的 anchorId" };
    }
    const anchor = anchors.get(id);
    if (!anchor) {
      return { ok: false, status: 404, code: "ANCHOR_NOT_FOUND", error: `未找到锚点：${id}` };
    }
    const isOwnerView = options?.isOwnerView !== false;

    const affected = [];
    for (const entry of citations.values()) {
      if (entry.anchorId !== id) continue;
      affected.push(evaluateCitation(entry, anchor, { isOwnerView }));
    }
    affected.sort((a, b) => Number(b.stale) - Number(a.stale)
      || a.citedAt.localeCompare(b.citedAt)
      || a.citationId.localeCompare(b.citationId));

    const staleConsumers = affected.filter(item => item.stale);

    return {
      ok: true,
      status: 200,
      anchorId: id,
      anchor: projectAnchorForViewer(anchor, { isOwnerView }),
      currentNoteSeq: anchor.noteSeq,
      totalCitations: affected.length,
      staleCount: staleConsumers.length,
      affected,
      staleConsumers,
    };
  }

  function inspectConsumerCitations(input = {}) {
    const consumerKind = cleanId(input.consumerKind, 40);
    const consumerId = cleanId(input.consumerId);
    const sectionFilter = input.sectionKey !== undefined ? cleanId(input.sectionKey, 120) : null;
    const isOwnerView = input.isOwnerView !== false;

    if (!CONSUMER_KINDS.includes(consumerKind)) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_CONSUMER_KIND",
        error: `consumerKind 必须为以下之一：${CONSUMER_KINDS.join(", ")}`,
      };
    }
    if (!consumerId) {
      return { ok: false, status: 400, code: "INVALID_CONSUMER_ID", error: "需要有效的 consumerId" };
    }

    const items = [];
    for (const entry of citations.values()) {
      if (entry.consumerKind !== consumerKind || entry.consumerId !== consumerId) continue;
      if (sectionFilter !== null && entry.sectionKey !== sectionFilter) continue;
      const anchor = anchors.get(entry.anchorId) || null;
      items.push(evaluateCitation(entry, anchor, { isOwnerView }));
    }

    items.sort((a, b) => a.sectionKey.localeCompare(b.sectionKey)
      || a.citedAt.localeCompare(b.citedAt)
      || a.citationId.localeCompare(b.citationId));

    const bySection = {};
    for (const item of items) {
      const key = item.sectionKey || "_default";
      if (!bySection[key]) {
        bySection[key] = {
          sectionKey: item.sectionKey,
          stale: false,
          staleCount: 0,
          citations: [],
          updates: [],
        };
      }
      bySection[key].citations.push(item);
      if (item.stale) {
        bySection[key].stale = true;
        bySection[key].staleCount += 1;
        bySection[key].updates.push(...item.updates);
      }
    }

    const staleItems = items.filter(x => x.stale);
    const staleSections = [...new Set(staleItems.map(x => x.sectionKey).filter(Boolean))];
    const freshSections = [...new Set(
      Object.values(bySection)
        .filter(sec => !sec.stale && sec.sectionKey)
        .map(sec => sec.sectionKey),
    )];

    return {
      ok: true,
      status: 200,
      consumerKind,
      consumerId,
      totalCitations: items.length,
      staleCount: staleItems.length,
      hasStaleCitations: staleItems.length > 0,
      citations: items,
      staleSections,
      freshSections,
      bySection,
    };
  }

  function acknowledgeCitationUpdate(input = {}) {
    const citationId = cleanId(input.citationId);
    if (!citationId) {
      return { ok: false, status: 400, code: "INVALID_CITATION_ID", error: "需要有效的 citationId" };
    }
    const entry = citations.get(citationId);
    if (!entry) {
      return { ok: false, status: 404, code: "CITATION_NOT_FOUND", error: `未找到引用记录：${citationId}` };
    }
    const anchor = anchors.get(entry.anchorId);
    if (!anchor) {
      return { ok: false, status: 404, code: "ANCHOR_NOT_FOUND", error: `引用关联的锚点不存在：${entry.anchorId}` };
    }

    const targetSeq = input.reviewedUpToSeq !== undefined && input.reviewedUpToSeq !== null
      ? Number(input.reviewedUpToSeq)
      : anchor.noteSeq;

    if (!Number.isInteger(targetSeq) || targetSeq < 0) {
      return { ok: false, status: 400, code: "INVALID_NOTE_SEQ", error: "reviewedUpToSeq 必须为非负整数" };
    }
    if (targetSeq > anchor.noteSeq) {
      return {
        ok: false,
        status: 400,
        code: "FUTURE_SEQ_NOT_ALLOWED",
        error: `reviewedUpToSeq (${targetSeq}) 不能超过当前锚点最新版本序号 (${anchor.noteSeq})`,
      };
    }

    const currentReviewed = Math.max(entry.citedAtNoteSeq || 0, entry.reviewedUpToSeq ?? 0);
    if (targetSeq < currentReviewed) {
      return {
        ok: false,
        status: 400,
        code: "SEQ_CANNOT_REWIND",
        error: `reviewedUpToSeq (${targetSeq}) 不能回退到已确认版本 (${currentReviewed}) 之前`,
      };
    }

    entry.reviewedUpToSeq = targetSeq;
    entry.reviewedAt = parseIso(input.reviewedAt);
    entry.reviewedBy = cleanText(input.reviewedBy || "", 120) || "reviewer";
    if (typeof input.reviewNote === "string" && input.reviewNote.trim()) {
      entry.reviewNote = cleanText(input.reviewNote, 500);
    }

    persistToDisk();

    // Only marks the citation update as reviewed; NEVER auto-edits conclusions or auto-adjudicates.
    return {
      ok: true,
      status: 200,
      citationId,
      autoModifiedConclusion: false,
      citation: evaluateCitation(entry, anchor, { isOwnerView: input.isOwnerView !== false }),
    };
  }

  function getEffectiveRequirementSnapshot(input = {}) {
    const workspaceDir = normalizeWorkspaceDir(input.workspaceDir);
    const workspaceKey = normalizeWorkspaceKey(workspaceDir);
    const topicKey = cleanId(input.topicKey || "", 120);
    const isOwnerView = input.isOwnerView !== false;
    const asOfMs = input.asOf !== undefined && input.asOf !== null
      ? Date.parse(parseIso(input.asOf, ""))
      : Number.POSITIVE_INFINITY;

    if (!workspaceDir) {
      return { ok: false, status: 400, code: "INVALID_WORKSPACE", error: "需要有效的 workspaceDir" };
    }

    const requirementAnchors = [];
    for (const record of anchors.values()) {
      if (record.workspaceKey !== workspaceKey) continue;
      if (topicKey && record.topicKey !== topicKey) continue;
      const isReq = record.isRequirement === true || record.hasRequirementChange === true;
      if (!isReq) continue;
      requirementAnchors.push(record);
    }

    requirementAnchors.sort((a, b) => (Date.parse(a.effectiveAt) || 0) - (Date.parse(b.effectiveAt) || 0)
      || a.createdAt.localeCompare(b.createdAt)
      || a.anchorId.localeCompare(b.anchorId));

    const activeRequirements = [];
    const supersededRequirements = [];
    const laterChanges = [];
    const activeArtifactsMap = new Map();
    const evolution = [];

    function registerArtifact(ref, sourceAnchorId, sourceNoteId = null) {
      if (!ref || typeof ref !== "object") return;
      const key = JSON.stringify([
        ref.kind || "",
        ref.attachmentId || "",
        ref.filePath || "",
        ref.version || "",
        ref.sha256 || "",
        ref.fileName || "",
      ]);
      if (!activeArtifactsMap.has(key)) {
        activeArtifactsMap.set(key, {
          ...structuredClone(ref),
          sourceAnchorId,
          ...(sourceNoteId ? { sourceNoteId } : {}),
        });
      }
    }

    for (const record of requirementAnchors) {
      const projected = projectAnchorForViewer(record, { isOwnerView });
      const anchorEffMs = Date.parse(record.effectiveAt) || Date.parse(record.createdAt) || 0;
      const reqNotes = record.notes.filter(n => n.type === "requirement_change");
      const projectedReqNotes = projected.notes.filter(n => n.type === "requirement_change");

      if (anchorEffMs > asOfMs) {
        laterChanges.push({
          kind: "requirement_anchor",
          anchorId: record.anchorId,
          effectiveAt: record.effectiveAt,
          text: projected.quote || projected.caption || projected.excerpt || "",
          supersedesAnchorIds: [...(record.supersedesAnchorIds || [])],
        });
        for (let i = 0; i < reqNotes.length; i += 1) {
          const rawNote = reqNotes[i];
          const viewNote = projectedReqNotes[i] || rawNote;
          laterChanges.push({
            kind: "requirement_change",
            anchorId: record.anchorId,
            noteId: rawNote.noteId,
            effectiveAt: rawNote.effectiveAt || rawNote.at,
            text: viewNote.text,
          });
        }
        continue;
      }

      const anchorText = projected.quote || projected.caption || projected.excerpt || "";
      evolution.push({
        kind: "requirement_anchor",
        anchorId: record.anchorId,
        effectiveAt: record.effectiveAt,
        status: record.requirementStatus || "active",
        text: anchorText,
        supersedesAnchorIds: [...(record.supersedesAnchorIds || [])],
      });

      // Evaluate whether this anchor was superseded externally (by another anchor or another anchor's note) on or before `asOfMs`.
      const supersededMs = record.supersededAt ? Date.parse(record.supersededAt) : Number.POSITIVE_INFINITY;
      const supersededByOwnNote = Boolean(
        record.supersededByNoteId && reqNotes.some(n => n.noteId === record.supersededByNoteId),
      );
      const supersededByExternalAtAsOf = Boolean(
        (record.supersededByAnchorId || (record.supersededByNoteId && !supersededByOwnNote))
        && Number.isFinite(supersededMs)
        && supersededMs <= asOfMs,
      );

      // Partition requirement_change notes attached to this anchor by `asOfMs`.
      const applicableNotes = [];
      for (let i = 0; i < reqNotes.length; i += 1) {
        const rawNote = reqNotes[i];
        const viewNote = projectedReqNotes[i] || rawNote;
        const nEffMs = Date.parse(rawNote.effectiveAt || rawNote.at) || 0;
        if (nEffMs <= asOfMs) {
          applicableNotes.push({ raw: rawNote, view: viewNote, effMs: nEffMs });
          evolution.push({
            kind: "requirement_change",
            anchorId: record.anchorId,
            noteId: rawNote.noteId,
            effectiveAt: rawNote.effectiveAt || rawNote.at,
            supersedesPrevious: rawNote.supersedesPrevious !== false,
            text: viewNote.text,
          });
        } else {
          laterChanges.push({
            kind: "requirement_change",
            anchorId: record.anchorId,
            noteId: rawNote.noteId,
            effectiveAt: rawNote.effectiveAt || rawNote.at,
            text: viewNote.text,
          });
        }
      }

      // Determine whether the base anchor text itself is still active at `asOfMs`.
      const supersededByNoteAtAsOf = applicableNotes.some(item => item.raw.supersedesPrevious !== false);
      const baseSuperseded = supersededByExternalAtAsOf || supersededByNoteAtAsOf;

      if (baseSuperseded) {
        supersededRequirements.push({
          anchorId: record.anchorId,
          effectiveAt: record.effectiveAt,
          supersededAt: supersededByExternalAtAsOf
            ? record.supersededAt
            : applicableNotes.find(item => item.raw.supersedesPrevious !== false)?.raw.effectiveAt || record.supersededAt,
          supersededByAnchorId: supersededByExternalAtAsOf ? record.supersededByAnchorId : null,
          supersededByNoteId: supersededByNoteAtAsOf
            ? applicableNotes.find(item => item.raw.supersedesPrevious !== false)?.raw.noteId || null
            : (supersededByExternalAtAsOf ? record.supersededByNoteId : null),
          text: anchorText,
          anchor: projected,
        });
      } else {
        activeRequirements.push({
          source: "anchor",
          anchorId: record.anchorId,
          effectiveAt: record.effectiveAt,
          topicKey: record.topicKey || "",
          label: record.requirementLabel || record.label || "",
          text: anchorText,
          artifacts: structuredClone(record.artifacts || []),
          anchor: projected,
        });
        for (const art of record.artifacts || []) {
          registerArtifact(art, record.anchorId);
        }
      }

      // Among applicable `requirement_change` notes on this anchor:
      // a later note with `supersedesPrevious !== false` supersedes earlier notes on the same anchor.
      let lastReplacingIdx = -1;
      for (let i = 0; i < applicableNotes.length; i += 1) {
        if (applicableNotes[i].raw.supersedesPrevious !== false) {
          lastReplacingIdx = i;
        }
      }

      for (let i = 0; i < applicableNotes.length; i += 1) {
        const item = applicableNotes[i];
        const noteSuperseded = supersededByExternalAtAsOf || (lastReplacingIdx > i);
        if (noteSuperseded) {
          supersededRequirements.push({
            anchorId: record.anchorId,
            noteId: item.raw.noteId,
            effectiveAt: item.raw.effectiveAt || item.raw.at,
            supersededAt: supersededByExternalAtAsOf
              ? record.supersededAt
              : (applicableNotes[lastReplacingIdx]?.raw.effectiveAt || applicableNotes[lastReplacingIdx]?.raw.at || null),
            text: item.view.text,
            note: item.view,
          });
        } else {
          const noteArtifacts = structuredClone(item.raw.artifacts || []);
          activeRequirements.push({
            source: "requirement_change",
            anchorId: record.anchorId,
            noteId: item.raw.noteId,
            effectiveAt: item.raw.effectiveAt || item.raw.at,
            topicKey: record.topicKey || "",
            label: record.requirementLabel || record.label || "",
            text: item.view.text,
            artifacts: noteArtifacts,
            note: item.view,
            anchor: projected,
          });
          for (const art of noteArtifacts) {
            registerArtifact(art, record.anchorId, item.raw.noteId);
          }
        }
      }
    }

    // Also include non-requirement image/file canonical artifacts explicitly attached as active evidence on active requirement anchors.
    activeRequirements.sort((a, b) => (Date.parse(a.effectiveAt) || 0) - (Date.parse(b.effectiveAt) || 0));
    supersededRequirements.sort((a, b) => (Date.parse(a.effectiveAt) || 0) - (Date.parse(b.effectiveAt) || 0));
    laterChanges.sort((a, b) => (Date.parse(a.effectiveAt) || 0) - (Date.parse(b.effectiveAt) || 0));
    evolution.sort((a, b) => (Date.parse(a.effectiveAt) || 0) - (Date.parse(b.effectiveAt) || 0));

    return {
      ok: true,
      status: 200,
      workspaceDir,
      topicKey,
      asOf: Number.isFinite(asOfMs) ? new Date(asOfMs).toISOString() : null,
      activeCount: activeRequirements.length,
      supersededCount: supersededRequirements.length,
      activeRequirements,
      supersededRequirements,
      keyArtifacts: [...activeArtifactsMap.values()],
      laterChanges,
      evolution,
      retroactiveFaultPolicy: "早先基于当时有效要求作出的回答仅对应当时生效上下文，不因后续要求变更而被误判错责。",
    };
  }

  function toThoughtAttachmentRefFromStore(anchorOrId, overrides = {}) {
    const target = typeof anchorOrId === "string" ? anchors.get(cleanId(anchorOrId)) : anchorOrId;
    return toThoughtAttachmentRef(target, overrides);
  }

  loadFromDisk();

  return {
    filePath,
    projectAnchorForViewer,
    toThoughtAttachmentRef: toThoughtAttachmentRefFromStore,
    createAnchor,
    getAnchor,
    listAnchors,
    appendNote,
    registerCitation,
    findAffectedByAnchor,
    inspectConsumerCitations,
    acknowledgeCitationUpdate,
    getEffectiveRequirementSnapshot,
  };
}
