/**
 * Single-source-of-truth Exocortex store & immutable append-only tape (`cortex/store.mjs`).
 *
 * Manages `<homeDir>/`:
 *  - `cortex/00_INDEX.md` (< 400 tokens L0 world map)
 *  - `cortex/canon/identity.md` (physically read-only to non-human/unconfirmed writes)
 *  - `cortex/domains/*.md`, `cortex/playbooks/*.md`, `cortex/archive/`
 *  - `tape/events-YYYY-MM.jsonl` (append-only immutable events) & `tape/blobs/<file_id>.txt`
 *  - `cache/` (100% derived disposable index + tree + pending proposals)
 */
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseFrontmatter, serializeFrontmatter } from "./chunker.mjs";
import { buildPrefixSafeEnvelope, externalizeLargeOutput, maskOldToolOutputs } from "./context-hygiene.mjs";
import { atomicWriteFile, atomicWriteJson, listFilesRecursive, normalizeRelativePath, resolveWithin, tryGitAutoCommit } from "./fs-utils.mjs";
import { createSearchSpine } from "./search-spine.mjs";
import { buildCardsSnapshot, buildWorldMapFile, importLegacySnapshot, updateCardStaleness } from "./store-views.mjs";
import { configureSync, getSyncStatus, restoreFromSync, runSync } from "./sync.mjs";

const DEFAULT_IDENTITY_MD = `---
title: 个人底色与铁律
status: active
protected: true
---
# 个人底色与协作原则

- 平实客观、直奔事实与结论，落盘文档只写确认后的正面认知。
- 关键架构与核心铁律由人类拍板确认，后台整理只提建议不静默覆写。
`;

function normalizeCortexRelPath(rawPath) {
  const clean = normalizeRelativePath(rawPath);
  return clean.startsWith("cortex/") ? clean.slice("cortex/".length) : clean;
}

/**
 * Create a unified local Exocortex controller bound to `homeDir`.
 * @param {{ homeDir: string; legacyMemoryDir?: string }} options
 */
export function createExocortex({ homeDir, legacyMemoryDir } = {}) {
  if (!homeDir || typeof homeDir !== "string" || !homeDir.trim()) {
    throw new Error("createExocortex requires a non-empty homeDir");
  }
  const rootDir = resolve(homeDir.trim());
  const cortexDir = join(rootDir, "cortex");
  const canonDir = join(cortexDir, "canon");
  const domainsDir = join(cortexDir, "domains");
  const playbooksDir = join(cortexDir, "playbooks");
  const archiveDir = join(cortexDir, "archive");
  const tapeDir = join(rootDir, "tape");
  const blobsDir = join(tapeDir, "blobs");
  const cacheDir = join(rootDir, "cache");
  const viewsDir = join(cacheDir, "views");
  const proposalsPath = join(viewsDir, "pending-proposals.json");

  for (const d of [cortexDir, canonDir, domainsDir, playbooksDir, archiveDir, tapeDir, blobsDir, cacheDir, viewsDir]) {
    mkdirSync(d, { recursive: true });
  }
  if (!existsSync(join(canonDir, "identity.md"))) {
    atomicWriteFile(join(canonDir, "identity.md"), DEFAULT_IDENTITY_MD);
  }

  const spine = createSearchSpine({ homeDir: rootDir, cortexDir, tapeDir, cacheDir });

  function readProposals() {
    if (!existsSync(proposalsPath)) return [];
    try {
      const parsed = JSON.parse(readFileSync(proposalsPath, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeProposals(list) {
    mkdirSync(viewsDir, { recursive: true });
    atomicWriteJson(proposalsPath, list);
  }

  function rebuildWorldMap() {
    const res = buildWorldMapFile(cortexDir);
    spine.markDirty();
    return res;
  }

  if (!existsSync(join(cortexDir, "00_INDEX.md"))) {
    rebuildWorldMap();
  }

  function propose(opts = {}) {
    if (opts.untrusted === true) {
      return {
        ok: false,
        blocked: true,
        reason: "untrusted_blocked",
        error: "外部不可信文本已物理拦截，禁止直接写入正面认知层（可追加至 tape/ 原始事实流）。",
      };
    }

    const mode = String(opts.mode || "upsert").trim().toLowerCase();
    const relInside = normalizeCortexRelPath(opts.path || "");
    if (relInside === "00_INDEX.md") throw new Error("00_INDEX.md is auto-generated and cannot be edited directly");
    if (relInside.startsWith("archive/")) throw new Error("Use markStale() to move superseded documents into archive/");
    if (mode === "archive") {
      return markStale({ path: relInside, reason: opts.reason, supersededBy: opts.supersededBy, actor: opts.actor, confirmed: opts.confirmed });
    }

    const { absPath } = resolveWithin(cortexDir, relInside);
    const fullRel = `cortex/${relInside}`;
    const actor = String(opts.actor || "agent").trim().toLowerCase();
    const confirmed = opts.confirmed === true;
    const isCanon = relInside.startsWith("canon/");

    const existingRaw = existsSync(absPath) ? readFileSync(absPath, "utf8") : "";
    let nextContent = "";
    if (mode === "patch") {
      const oldText = typeof opts.oldText === "string" ? opts.oldText : "";
      const newText = typeof opts.newText === "string" ? opts.newText : (typeof opts.content === "string" ? opts.content : "");
      if (!existingRaw) throw new Error(`Cannot patch missing file: ${fullRel}`);
      if (!oldText || !existingRaw.includes(oldText)) throw new Error(`Patch target not found in ${fullRel}`);
      nextContent = existingRaw.replace(oldText, newText);
    } else if (mode === "append") {
      const addition = typeof opts.content === "string" ? opts.content.trim() : "";
      if (!addition) throw new Error("content is required for append mode");
      nextContent = existingRaw ? `${existingRaw.trimEnd()}\n\n${addition}\n` : `${addition}\n`;
    } else {
      const rawBody = typeof opts.content === "string" ? opts.content : "";
      if (!rawBody.trim()) throw new Error("content is required");
      nextContent = rawBody.endsWith("\n") ? rawBody : `${rawBody}\n`;
    }

    if (opts.envFingerprint || opts.domain || opts.tags || opts.preconditions || opts.sourceRef) {
      const parsed = parseFrontmatter(nextContent);
      const mergedMeta = {
        ...parsed.meta,
        ...(opts.domain ? { domain: String(opts.domain) } : {}),
        ...(opts.envFingerprint ? { envFingerprint: String(opts.envFingerprint) } : {}),
        ...(Array.isArray(opts.tags) && opts.tags.length > 0 ? { tags: opts.tags.map(String) } : {}),
        ...(opts.preconditions ? { preconditions: String(opts.preconditions) } : {}),
        ...(opts.sourceRef ? { sourceRef: String(opts.sourceRef) } : {}),
        updatedAt: new Date().toISOString(),
      };
      nextContent = `${serializeFrontmatter(mergedMeta)}${parsed.body.replace(/^\n+/, "")}`;
    }

    if (isCanon && !(actor === "human" && confirmed)) {
      const proposals = readProposals();
      const proposal = {
        proposalId: `prop-${Date.now()}-${randomUUID().slice(0, 6)}`,
        targetPath: fullRel,
        mode,
        actor,
        reason: String(opts.reason || "提议更新核心底色/铁律"),
        proposedContent: nextContent,
        createdAt: new Date().toISOString(),
        status: "pending",
      };
      proposals.push(proposal);
      writeProposals(proposals);
      return {
        ok: true,
        status: "pending_approval",
        requiresHumanApproval: true,
        path: fullRel,
        proposal,
        message: "canon/ 核心铁律区对非人类写入物理只读，已存入待确认提案队列等待人工审批。",
      };
    }

    atomicWriteFile(absPath, nextContent);
    rebuildWorldMap();
    const git = tryGitAutoCommit(cortexDir, `cortex(${mode}): ${relInside}`, [relInside, "00_INDEX.md"]);
    spine.syncIndex(false);
    return { ok: true, status: "applied", path: fullRel, mode, git };
  }

  function resolveProposal(proposalId, { decision = "approve", actor = "human", confirmed = true } = {}) {
    const proposals = readProposals();
    const idx = proposals.findIndex((p) => p.proposalId === proposalId);
    if (idx < 0) throw new Error(`Proposal not found: ${proposalId}`);
    const prop = proposals[idx];
    if (decision === "reject") {
      prop.status = "rejected";
      prop.resolvedAt = new Date().toISOString();
      writeProposals(proposals);
      return { ok: true, status: "rejected", proposal: prop };
    }
    if (actor !== "human" || confirmed !== true) {
      throw new Error("Approving canon proposal requires human explicit confirmation");
    }
    const applied = propose({
      path: prop.targetPath, content: prop.proposedContent, mode: "upsert",
      actor: "human", confirmed: true, reason: prop.reason,
    });
    prop.status = "approved";
    prop.resolvedAt = new Date().toISOString();
    writeProposals(proposals);
    return { ok: true, status: "approved", proposal: prop, applied };
  }

  function markStale({ path: rawPath, cardId, id, stale = true, reason = "", supersededBy = "", actor = "human", confirmed = false } = {}) {
    const targetPath = [rawPath, cardId, id].find((v) => typeof v === "string" && v.trim()) || "";
    return updateCardStaleness({
      cortexDir,
      path: targetPath,
      stale: stale !== false,
      reason,
      supersededBy,
      actor,
      confirmed,
      onMutated: (msg, relPaths) => {
        rebuildWorldMap();
        const git = tryGitAutoCommit(cortexDir, msg, relPaths);
        spine.syncIndex(false);
        return git;
      },
    });
  }

  function appendTape(event = {}) {
    const text = typeof event.text === "string" ? event.text.trim() : "";
    if (!text) throw new Error("tape event text is required");
    const recordedAt = typeof event.recordedAt === "string" && event.recordedAt.trim()
      ? event.recordedAt.trim()
      : new Date().toISOString();
    const month = /^\d{4}-\d{2}/.test(recordedAt) ? recordedAt.slice(0, 7) : new Date().toISOString().slice(0, 7);
    const record = {
      id: typeof event.id === "string" && event.id.trim() ? event.id.trim() : `ev-${Date.now()}-${randomUUID().slice(0, 8)}`,
      recordedAt,
      source: typeof event.source === "string" && event.source.trim() ? event.source.trim() : "local",
      domain: typeof event.domain === "string" && event.domain.trim() ? event.domain.trim() : "general",
      sessionId: typeof event.sessionId === "string" && event.sessionId.trim() ? event.sessionId.trim() : `${month}-default`,
      text,
      files: Array.isArray(event.files) ? event.files.filter((x) => typeof x === "string" && x.trim()) : [],
      untrusted: event.untrusted === true,
    };
    const fileName = `events-${month}.jsonl`;
    mkdirSync(tapeDir, { recursive: true });
    appendFileSync(join(tapeDir, fileName), `${JSON.stringify(record)}\n`, "utf8");
    spine.markDirty();
    return { ok: true, tapeFile: `tape/${fileName}`, event: record };
  }

  function importLegacyMemory(legacyDir) {
    return importLegacySnapshot({
      cortexDir,
      legacyDir,
      onImported: () => { spine.markDirty(); spine.syncIndex(false); },
    });
  }

  function getCards(opts = {}) {
    return buildCardsSnapshot({
      cortexDir,
      blobsDir,
      spine,
      pendingProposals: readProposals().filter((p) => p.status === "pending"),
      envFingerprint: opts.envFingerprint,
    });
  }

  if (legacyMemoryDir && existsSync(legacyMemoryDir)) {
    if (listFilesRecursive(join(domainsDir, "legacy")).length === 0) {
      importLegacyMemory(legacyMemoryDir);
    }
  }

  return {
    homeDir: rootDir,
    cortexDir,
    tapeDir,
    cacheDir,
    rebuildWorldMap,
    propose,
    resolveProposal,
    listPendingProposals: () => readProposals().filter((p) => p.status === "pending"),
    markStale,
    appendTape,
    importLegacyMemory,
    getCards,
    search: (o) => spine.search(o),
    readRange: (o) => spine.readRange(o),
    getTree: (o) => spine.getTree(o),
    recordFeedback: (loc, outcome) => spine.recordFeedback(loc, outcome),
    syncIndex: (force) => spine.syncIndex(force),
    rebuildCache: () => spine.rebuildCache(),
    getStats: () => spine.getStats(),
    close: () => spine.close(),
    externalizeLargeOutput: (o) => externalizeLargeOutput({ homeDir: rootDir, ...o }),
    maskOldToolOutputs,
    buildPrefixSafeEnvelope: (o) => buildPrefixSafeEnvelope({ homeDir: rootDir, ...o }),
    getSyncStatus: () => getSyncStatus(rootDir),
    configureSync: (o) => configureSync(rootDir, o),
    runSync: (o) => runSync(rootDir, o),
    restoreFromSync: (o) => {
      const res = restoreFromSync(rootDir, o);
      if (res.ok) { rebuildWorldMap(); spine.syncIndex(true); }
      return res;
    },
  };
}
