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
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseFrontmatter, serializeFrontmatter } from "./chunker.mjs";
import { compileTapeMemory, readCompiledWithDelta } from "./compiler.mjs";
import {
  buildCleanLoopHandoff,
  buildPrefixSafeEnvelope,
  clearOldThinking,
  externalizeLargeOutput,
  maskOldToolOutputs,
  readExternalizedBlob,
  runContextHygiene,
} from "./context-hygiene.mjs";
import { atomicWriteFile, atomicWriteJson, ensureGitRepo, estimateTokens, listFilesRecursive, normalizeRelativePath, resolveWithin, sha256, tryGitAutoCommit } from "./fs-utils.mjs";
import { createPlaybookStore } from "./playbooks.mjs";
import { createPreferenceStore } from "./preferences.mjs";
import {
  filterSearchResultForBlindReview,
  getBlindReviewState,
  isAllowedInBlindReview,
  probeMemoryHistory,
  resolveBlindPolicy,
  setBlindReviewState,
} from "./probe-and-blind.mjs";
import { createSearchSpine } from "./search-spine.mjs";
import {
  addExternalSource,
  discoverLocalKnowledgeSources,
  listExternalSourceFiles,
  listMountedSourcesWithSummary,
  loadSources,
  mountDiscoveredBatch,
  parseExternalPath,
  removeExternalSource,
  toggleExternalSource,
} from "./sources.mjs";
import { buildCardsSnapshot, buildWorldMapFile, firstSummaryLine, importLegacySnapshot, updateCardStaleness } from "./store-views.mjs";
import { configureSync, getSyncStatus, restoreFromSync, runSync } from "./sync.mjs";
import { extractQueryTerms } from "./tokenizer.mjs";

const DEFAULT_IDENTITY_MD = `---
title: 个人底色与铁律
status: active
protected: true
---
# 个人底色与协作原则

- 平实客观、直奔事实与结论，落盘文档只写确认后的正面认知。
- 关键架构与核心铁律由人类拍板确认，后台整理只提建议不静默覆写。
`;

const EXTERNAL_READONLY_ERROR = "该文档来自只读外部知识源，不能直接改写；请去原文件夹修改，或在「外骨骼记忆」里另存一条补充说明。";

function isExternalVirtualPath(rawPath) {
  if (typeof rawPath !== "string") return false;
  const norm = rawPath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  return norm === "external" || norm.startsWith("external/");
}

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
  const prefStore = createPreferenceStore(rootDir);
  const playbookStore = createPlaybookStore({
    cortexDir,
    blindReview: () => getBlindReviewState(rootDir).enabled,
    onChange: (path, raw, mtimeMs) => {
      worldMapEntries = null;
      spine.updateLocalDocument(path, raw, mtimeMs);
    },
  });
  const indexPath = join(cortexDir, "00_INDEX.md");
  const INDEX_SYNC_DEBOUNCE_MS = 60;
  const INDEX_SYNC_MAX_WAIT_MS = 240;
  let pendingSyncTimer = null;
  let pendingSyncFirstAt = 0;
  let worldMapEntries = null; // Map<relPath, summary> for O(1) incremental 00_INDEX.md updates
  let lastWorldMapContent = "";

  function clearPendingIndexSync() {
    if (pendingSyncTimer) {
      clearTimeout(pendingSyncTimer);
      pendingSyncTimer = null;
    }
    pendingSyncFirstAt = 0;
  }

  /** Coalesce burst writes into a single async index sync (reads still auto-sync synchronously on dirty). */
  function scheduleIndexSync() {
    spine.markDirty();
    const now = Date.now();
    if (!pendingSyncFirstAt) pendingSyncFirstAt = now;
    const remainingMax = Math.max(0, INDEX_SYNC_MAX_WAIT_MS - (now - pendingSyncFirstAt));
    const delay = Math.min(INDEX_SYNC_DEBOUNCE_MS, remainingMax);
    if (pendingSyncTimer) {
      clearTimeout(pendingSyncTimer);
      pendingSyncTimer = null;
    }
    pendingSyncTimer = setTimeout(() => {
      pendingSyncTimer = null;
      pendingSyncFirstAt = 0;
      try { spine.syncIndex(false); } catch { /* read path retries synchronously */ }
    }, delay);
    pendingSyncTimer.unref?.();
  }

  function compareWorldMapRelPaths(a, b) {
    const pa = a.split("/");
    const pb = b.split("/");
    const len = Math.min(pa.length, pb.length);
    for (let i = 0; i < len; i += 1) {
      const cmp = pa[i].localeCompare(pb[i]);
      if (cmp !== 0) return cmp;
    }
    return pa.length - pb.length;
  }

  function hydrateWorldMapEntries() {
    const files = listFilesRecursive(
      cortexDir,
      (rel) => /\.md$/i.test(rel) && rel !== "00_INDEX.md" && !rel.startsWith("archive/"),
    );
    const map = new Map();
    for (const f of files) {
      let summary = "";
      try { summary = firstSummaryLine(readFileSync(f.absPath, "utf8")); } catch { summary = f.relPath; }
      map.set(f.relPath, summary);
    }
    worldMapEntries = map;
    return map;
  }

  function writeWorldMapFromEntries(entriesMap) {
    const relPaths = [...entriesMap.keys()].sort(compareWorldMapRelPaths);
    const canonList = relPaths.filter((r) => r.startsWith("canon/"));
    const domainList = relPaths.filter((r) => r.startsWith("domains/"));
    const playbookList = relPaths.filter((r) => r.startsWith("playbooks/"));
    const otherList = relPaths.filter(
      (r) => !r.startsWith("canon/") && !r.startsWith("domains/") && !r.startsWith("playbooks/"),
    );

    const lines = [
      "# 我的记忆目录",
      "",
      "按需用 `exo_memory(search|tree|read)` 下钻，不整篇塞入上下文。",
      "",
    ];

    const appendGroup = (heading, groupRels) => {
      if (groupRels.length === 0) return;
      lines.push(`## ${heading}`);
      for (const relPath of groupRels) {
        const summary = entriesMap.get(relPath) || relPath;
        const candidate = `- \`${relPath}\`: ${summary}`;
        if (estimateTokens([...lines, candidate].join("\n")) >= 380) {
          lines.push(`- …其余 ${groupRels.length} 项请用目录树查看`);
          return;
        }
        lines.push(candidate);
      }
      lines.push("");
    };

    appendGroup("核心铁律 (canon)", canonList);
    appendGroup("我的记忆 (domains)", domainList);
    appendGroup("参考剧本 (playbooks)", playbookList);
    appendGroup("其他正面文档", otherList);

    let out = `${lines.join("\n").trim()}\n`;
    while (estimateTokens(out) >= 400 && lines.length > 3) {
      lines.pop();
      out = `${lines.join("\n").trim()}\n`;
    }
    if (out !== lastWorldMapContent || !existsSync(indexPath)) {
      writeFileSync(indexPath, out, "utf8");
      lastWorldMapContent = out;
    }
    spine.markDirty();
    return { path: "cortex/00_INDEX.md", tokens: estimateTokens(out), content: out };
  }

  function updateWorldMapIncremental({ upsertRel = "", upsertContent = "", deleteRel = "" } = {}) {
    if (!worldMapEntries || !existsSync(indexPath)) {
      hydrateWorldMapEntries();
    }
    if (deleteRel) {
      worldMapEntries.delete(deleteRel);
    }
    if (upsertRel && /\.md$/i.test(upsertRel) && upsertRel !== "00_INDEX.md" && !upsertRel.startsWith("archive/")) {
      worldMapEntries.set(upsertRel, firstSummaryLine(upsertContent));
    }
    return writeWorldMapFromEntries(worldMapEntries);
  }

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
    worldMapEntries = null;
    const res = buildWorldMapFile(cortexDir);
    lastWorldMapContent = res.content;
    spine.markDirty();
    return res;
  }

  if (!existsSync(indexPath)) {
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

    if (isExternalVirtualPath(opts.path)) {
      return {
        ok: false,
        blocked: true,
        readOnly: true,
        reason: "external_readonly",
        error: EXTERNAL_READONLY_ERROR,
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
      nextContent = existingRaw.replace(oldText, () => newText);
    } else if (mode === "append") {
      const addition = typeof opts.content === "string" ? opts.content.trim() : "";
      if (!addition) throw new Error("content is required for append mode");
      nextContent = existingRaw ? `${existingRaw.trimEnd()}\n\n${addition}\n` : `${addition}\n`;
    } else {
      const rawBody = typeof opts.content === "string" ? opts.content : "";
      if (!rawBody.trim()) throw new Error("content is required");
      nextContent = rawBody.endsWith("\n") ? rawBody : `${rawBody}\n`;
    }

    const updateExistingClock = (mode === "append" || mode === "patch") &&
      Boolean(parseFrontmatter(existingRaw).meta.updatedAt);
    if (updateExistingClock || opts.envFingerprint || opts.domain || opts.tags || opts.preconditions || opts.sourceRef) {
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
        baseDigest: existsSync(absPath) ? sha256(existingRaw) : null,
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
    updateWorldMapIncremental({ upsertRel: relInside, upsertContent: nextContent });
    ensureGitRepo(cortexDir);
    const git = tryGitAutoCommit(cortexDir, `cortex(${mode}): ${relInside}`, [relInside, "00_INDEX.md"]);
    scheduleIndexSync();
    return { ok: true, status: "applied", path: fullRel, mode, git };
  }

  function resolveProposal(proposalId, { decision = "approve", actor = "human", confirmed = true } = {}) {
    const proposals = readProposals();
    const idx = proposals.findIndex((p) => p.proposalId === proposalId);
    if (idx < 0) throw new Error(`Proposal not found: ${proposalId}`);
    const prop = proposals[idx];
    if (prop.status === "approved" || prop.status === "rejected") {
      const requested = decision === "reject" ? "rejected" : "approved";
      return requested === prop.status
        ? { ok: true, status: prop.status, alreadyResolved: true, proposal: prop }
        : { ok: false, status: "conflict", error: "该提案已处理，请刷新记忆列表。" };
    }
    if (decision === "reject") {
      prop.status = "rejected";
      prop.resolvedAt = new Date().toISOString();
      writeProposals(proposals);
      return { ok: true, status: "rejected", proposal: prop };
    }
    if (actor !== "human" || confirmed !== true) {
      throw new Error("Approving canon proposal requires human explicit confirmation");
    }
    const { absPath } = resolveWithin(cortexDir, normalizeCortexRelPath(prop.targetPath));
    const actual = existsSync(absPath) ? sha256(readFileSync(absPath, "utf8")) : null;
    // Keep a stale or pre-upgrade proposal pending rather than applying an obsolete snapshot.
    if (actual !== prop.baseDigest) {
      return { ok: false, status: "conflict", error: "原文版本已变更或缺少版本标记，请拒绝旧提案并基于当前原文重新提交。" };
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
    if (isExternalVirtualPath(targetPath)) {
      return {
        ok: false,
        blocked: true,
        readOnly: true,
        reason: "external_readonly",
        error: EXTERNAL_READONLY_ERROR,
      };
    }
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
        ensureGitRepo(cortexDir);
        const git = tryGitAutoCommit(cortexDir, msg, relPaths);
        scheduleIndexSync();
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
      onImported: () => {
        worldMapEntries = null;
        lastWorldMapContent = "";
        clearPendingIndexSync();
        spine.markDirty();
        spine.syncIndex(false);
      },
    });
  }

  function getCards(opts = {}) {
    const blind = resolveBlindPolicy(rootDir, opts);
    const snap = buildCardsSnapshot({
      cortexDir,
      blobsDir,
      spine,
      pendingProposals: blind.active ? [] : readProposals().filter((p) => p.status === "pending"),
      envFingerprint: opts.envFingerprint,
    });
    clearPendingIndexSync();
    if (!blind.active) return { ...snap, blindReview: false };
    const allow = (c) => isAllowedInBlindReview(c?.path || c?.id || "", blind.whitelist);
    const cards = (snap.cards || []).filter(allow);
    return {
      ...snap,
      blindReview: true,
      blindWhitelist: blind.whitelist,
      cards,
      canon: (snap.canon || []).filter(allow),
      domains: (snap.domains || []).filter(allow),
      playbooks: [],
      archive: [],
      pendingProposals: [],
    };
  }

  function searchPreferences(opts = {}, qTerms = []) {
    const rawQuery = typeof opts.query === "string" ? opts.query.trim().toLowerCase() : "";
    const extraQueries = Array.isArray(opts.queries) ? opts.queries.filter((q) => typeof q === "string" && q.trim()).map((q) => q.trim().toLowerCase()) : [];
    const filterDomain = typeof opts.domain === "string" && opts.domain.trim() ? opts.domain.trim().toLowerCase() : "";
    if (filterDomain && filterDomain !== "preferences" && filterDomain !== "general") return [];
    const terms = qTerms.length > 0
      ? qTerms
      : [...new Set([rawQuery, ...extraQueries].filter(Boolean).flatMap(extractQueryTerms).map((t) => t.toLowerCase()))];
    if (terms.length === 0 && !rawQuery) return [];
    const activePrefs = prefStore.listPreferences({ includeInactive: false }).preferences || [];
    const out = [];
    for (const p of activePrefs) {
      if (!p || p.active === false) continue;
      const title = String(p.title || "");
      const rules = Array.isArray(p.rules) ? p.rules : [];
      const applies = Array.isArray(p.appliesTo) ? p.appliesTo : ["*"];
      const blob = `${title} ${rules.join(" ")} ${applies.join(" ")} ${p.category || ""}`.toLowerCase();
      let matchScore = 0;
      if (rawQuery && blob.includes(rawQuery)) matchScore += 0.05;
      for (const q of extraQueries) {
        if (q && blob.includes(q)) matchScore += 0.04;
      }
      for (const t of terms) {
        if (t && t.length >= 2 && blob.includes(t)) matchScore += 0.02;
      }
      if (matchScore <= 0) continue;
      const relPath = `cortex/preferences/${p.id}.json`;
      const snippetText = `${title}${rules.length ? `：${rules.join("；")}` : ""}（适用：${applies.join("、")}）`;
      out.push({
        locator: relPath,
        path: relPath,
        headingPath: `preferences > ${title || p.id}`,
        lineStart: 1,
        lineEnd: 1,
        bucket: "cortex",
        status: "preference",
        domain: "preferences",
        stale: false,
        utilityQ: 0.85,
        snippet: snippetText.length > 240 ? `${snippetText.slice(0, 239)}…` : snippetText,
        score: Number(Math.min(0.95, 0.03 + matchScore).toFixed(5)),
        via: ["preferences"],
      });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  function enrichExternalSearchHits(result) {
    if (!result || !Array.isArray(result.hits) || result.hits.length === 0) return result;
    const hasExt = result.hits.some((h) => h && isExternalVirtualPath(h.path));
    if (!hasExt) return result;
    const byId = new Map(loadSources(rootDir).map((s) => [s.id, s]));
    const nextHits = result.hits.map((h) => {
      if (!h || !isExternalVirtualPath(h.path)) return h;
      const parsed = parseExternalPath(h.path);
      const src = parsed ? byId.get(parsed.sourceId) : null;
      return {
        ...h,
        external: true,
        readOnly: true,
        sourceId: parsed?.sourceId || h.sourceId || "",
        sourceLabel: src?.label || h.sourceLabel || parsed?.sourceId || "外部知识源",
        ...(src?.kind ? { sourceKind: src.kind } : {}),
      };
    });
    return { ...result, hits: nextHits };
  }

  function searchMemory(opts = {}) {
    const blind = resolveBlindPolicy(rootDir, opts);
    if (blind.active) {
      const res = enrichExternalSearchHits(
        filterSearchResultForBlindReview(spine.search({ ...opts, includeTape: false, includeArchive: false }), blind),
      );
      clearPendingIndexSync();
      return res;
    }
    const filterSourceId = typeof opts.sourceId === "string" ? opts.sourceId.trim() : "";
    const base = enrichExternalSearchHits(spine.search(opts));
    clearPendingIndexSync();
    if (filterSourceId) {
      return base;
    }
    const topK = Math.max(1, Math.min(50, Number(opts.topK) || 10));
    const qTerms = [...new Set([opts.query, ...(Array.isArray(opts.queries) ? opts.queries : [])].filter(Boolean).flatMap(extractQueryTerms).map((t) => t.toLowerCase()))];
    const prefCards = searchPreferences(opts, qTerms);
    const hasCompiledView = existsSync(join(viewsDir, "compiler-cursor.json")) || existsSync(join(viewsDir, "compiled-view.json"));
    const baseHits = Array.isArray(base.hits) ? base.hits : [];
    const existingLocs = new Set(baseHits.map((h) => h.locator));
    const newPrefCards = prefCards.filter((c) => !existingLocs.has(c.locator));

    let deltaCards = [];
    let compiledCards = [];
    let compiledMeta = null;
    if (opts.includeTape !== false && (hasCompiledView || opts.includeCompiledDelta === true) && qTerms.length > 0) {
      const view = readCompiledWithDelta(rootDir, { domain: opts.domain, maxDeltaEvents: 80 });
      const matchFact = (f) => {
        const low = String(f.text || "").toLowerCase();
        return qTerms.some((t) => t && low.includes(t));
      };
      const matchedDelta = view.delta.filter(matchFact);
      const matchedCompiled = view.compiled.filter(matchFact);
      if (matchedDelta.length > 0 || matchedCompiled.length > 0) {
        const toCard = (f, score, via) => ({
          locator: f.sourceRef, path: f.filePath, headingPath: `${f.isDelta ? "delta" : "compiled"}/${f.domain}`,
          lineStart: f.lineNumber, lineEnd: f.lineNumber, bucket: "tape", status: f.isDelta ? "delta" : "compiled",
          domain: f.domain, stale: false, utilityQ: f.isDelta ? 0.8 : 0.65, snippet: f.summary,
          score: Number(score.toFixed(5)), via: [via], isDelta: Boolean(f.isDelta),
        });
        const nonCortexHits = baseHits.filter((h) => h.bucket !== "cortex");
        const topNonCortexScore = nonCortexHits[0]?.score || 0.02;
        deltaCards = matchedDelta.slice(0, 4).filter((f) => !existingLocs.has(f.sourceRef))
          .map((f, idx) => toCard(f, topNonCortexScore + 0.015 - idx * 0.001, "delta"));
        compiledCards = matchedCompiled.slice(0, 3).filter((f) => !existingLocs.has(f.sourceRef))
          .map((f, idx) => toCard(f, Math.max(0.005, topNonCortexScore - 0.002 - idx * 0.001), "compiled"));
        compiledMeta = { deltaCount: matchedDelta.length, compiledCount: matchedCompiled.length };
      }
    }

    if (newPrefCards.length === 0 && deltaCards.length === 0 && compiledCards.length === 0) {
      return base;
    }

    const cortexHits = [...baseHits.filter((h) => h.bucket === "cortex"), ...newPrefCards]
      .sort((a, b) => b.score - a.score);
    const nonCortexHits = baseHits.filter((h) => h.bucket !== "cortex");
    const mergedHits = [...cortexHits, ...deltaCards, ...nonCortexHits, ...compiledCards].slice(0, topK);
    const prevCounts = base.bucketCounts || { cortex: 0, tape: 0, archive: 0 };
    return {
      ...base,
      abstained: mergedHits.length === 0,
      ...(mergedHits.length > 0 ? { reason: undefined } : {}),
      count: mergedHits.length,
      hits: mergedHits,
      bucketCounts: {
        cortex: Number(prevCounts.cortex || 0) + newPrefCards.length,
        tape: Number(prevCounts.tape || 0) + deltaCards.length + compiledCards.length,
        archive: Number(prevCounts.archive || 0),
      },
      ...(compiledMeta ? { compiledDelta: compiledMeta } : {}),
    };
  }

  function getMemoryTree(opts = {}) {
    const blind = resolveBlindPolicy(rootDir, opts);
    if (!blind.active) {
      const res = spine.getTree(opts);
      clearPendingIndexSync();
      return res;
    }
    const raw = spine.getTree({ ...opts, includeArchive: false, includeTape: false });
    clearPendingIndexSync();
    const allow = (d) => isAllowedInBlindReview(d?.path || d?.locator || "", blind.whitelist);
    return {
      ...raw,
      blindReview: true,
      blindWhitelist: blind.whitelist,
      cortex: (raw.cortex || []).filter(allow),
      tape: [],
      ...(Array.isArray(raw.matches) ? { matches: raw.matches.filter(allow) } : {}),
    };
  }

  if (legacyMemoryDir && existsSync(legacyMemoryDir)) {
    if (listFilesRecursive(join(domainsDir, "legacy")).length === 0) {
      importLegacyMemory(legacyMemoryDir);
    }
  }

  function syncSourcesImmediately() {
    clearPendingIndexSync();
    spine.markDirty();
    spine.syncIndex(true);
  }

  function listSources() {
    return listMountedSourcesWithSummary(rootDir);
  }

  function discoverSources(opts = {}) {
    return discoverLocalKnowledgeSources({
      homeDir: rootDir,
      ...(opts && typeof opts === "object" ? opts : {}),
    });
  }

  function addSource(opts = {}) {
    const res = addExternalSource(rootDir, opts);
    if (res.ok && res.changed !== false) {
      syncSourcesImmediately();
    }
    return res;
  }

  function toggleSource(id, enabled) {
    const res = toggleExternalSource(rootDir, id, enabled);
    if (res.ok) {
      syncSourcesImmediately();
    }
    return res;
  }

  function removeSource(id) {
    const res = removeExternalSource(rootDir, id);
    if (res.ok) {
      syncSourcesImmediately();
    }
    return res;
  }

  function mountDiscoveredSources(items) {
    const res = mountDiscoveredBatch(rootDir, items);
    if (res.ok && res.addedCount > 0) {
      syncSourcesImmediately();
    }
    return res;
  }

  function listSourceFiles(sourceId) {
    return listExternalSourceFiles(rootDir, sourceId);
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
    search: searchMemory,
    readRange: (o) => spine.readRange(o),
    getTree: getMemoryTree,
    ...playbookStore,
    listSources,
    discoverSources,
    addSource,
    toggleSource,
    removeSource,
    mountDiscoveredSources,
    listSourceFiles,
    compileMemory: (o) => compileTapeMemory(rootDir, o),
    getCompiledView: (o) => readCompiledWithDelta(rootDir, o),
    getBlindReview: () => getBlindReviewState(rootDir),
    setBlindReview: (o) => setBlindReviewState(rootDir, o),
    probeHistory: (o) => probeMemoryHistory(rootDir, o),
    savePreference: (o) => prefStore.savePreference(o),
    updatePreferenceScope: (o) => prefStore.updatePreferenceScope(o),
    setPreferencePaused: (o) => prefStore.setPreferencePaused(o),
    revokePreference: (o) => prefStore.revokePreference(o),
    listPreferences: (o) => prefStore.listPreferences(o),
    saveEphemeralFacts: (o) => prefStore.saveEphemeralFacts(o),
    recallRecipe: (o) => prefStore.recallRecipe(o),
    recordFeedback: (loc, outcome) => spine.recordFeedback(loc, outcome),
    syncIndex: (force) => {
      clearPendingIndexSync();
      return spine.syncIndex(force);
    },
    rebuildCache: () => {
      clearPendingIndexSync();
      return spine.rebuildCache();
    },
    getStats: () => {
      const stats = spine.getStats();
      clearPendingIndexSync();
      return stats;
    },
    close: () => {
      clearPendingIndexSync();
      return spine.close();
    },
    externalizeLargeOutput: (o) => externalizeLargeOutput({ homeDir: rootDir, ...o }),
    readExternalizedBlob: (o) => readExternalizedBlob({ homeDir: rootDir, ...o }),
    clearOldThinking,
    maskOldToolOutputs,
    buildCleanLoopHandoff: (o) => buildCleanLoopHandoff({ ...o, appendTapeFn: appendTape }),
    runContextHygiene: (o) => runContextHygiene({ homeDir: rootDir, ...o }),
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
