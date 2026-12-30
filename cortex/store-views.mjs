/**
 * World-map L0 generator, read-only legacy memory importer, and glass-cabinet card view builder
 * (`cortex/store-views.mjs`).
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseFrontmatter, serializeFrontmatter } from "./chunker.mjs";
import {
  atomicWriteFile, ensureGitRepo, estimateTokens, listFilesRecursive, normalizeRelativePath, resolveWithin, sha256, tryGitAutoCommit,
} from "./fs-utils.mjs";
import { loadSources, scanExternalSourceFiles } from "./sources.mjs";

export function firstSummaryLine(markdown) {
  const { body } = parseFrontmatter(markdown);
  for (const raw of body.replace(/\r\n/g, "\n").split("\n")) {
    const s = raw.trim();
    if (!s || s === "---") continue;
    const clean = s.replace(/^#{1,6}\s+/, "").trim();
    if (clean) return clean.length > 56 ? `${clean.slice(0, 55)}…` : clean;
  }
  return "正面认知文档";
}

/** Rebuild `<homeDir>/cortex/00_INDEX.md` strictly under 400 tokens for prefix caching. */
export function buildWorldMapFile(cortexDir) {
  const files = listFilesRecursive(
    cortexDir,
    (rel) => /\.md$/i.test(rel) && rel !== "00_INDEX.md" && !rel.startsWith("archive/"),
  );
  const canonList = files.filter((f) => f.relPath.startsWith("canon/"));
  const domainList = files.filter((f) => f.relPath.startsWith("domains/"));
  const playbookList = files.filter((f) => f.relPath.startsWith("playbooks/"));
  const otherList = files.filter(
    (f) => !f.relPath.startsWith("canon/") && !f.relPath.startsWith("domains/") && !f.relPath.startsWith("playbooks/"),
  );

  const lines = [
    "# 我的记忆目录",
    "",
    "按需用 `exo_memory(search|tree|read)` 下钻，不整篇塞入上下文。",
    "",
  ];

  const appendGroup = (heading, groupFiles) => {
    if (groupFiles.length === 0) return;
    lines.push(`## ${heading}`);
    for (const f of groupFiles) {
      let summary = "";
      try { summary = firstSummaryLine(readFileSync(f.absPath, "utf8")); } catch { summary = f.relPath; }
      const candidate = `- \`${f.relPath}\`: ${summary}`;
      if (estimateTokens([...lines, candidate].join("\n")) >= 380) {
        lines.push(`- …其余 ${groupFiles.length} 项请用目录树查看`);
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
  atomicWriteFile(join(cortexDir, "00_INDEX.md"), out);
  return { path: "cortex/00_INDEX.md", tokens: estimateTokens(out), content: out };
}

/** Read-only lossless snapshot import from legacy `~/.dsh/memory/` without modifying source files. */
export function importLegacySnapshot({ cortexDir, legacyDir, onImported }) {
  if (!legacyDir || typeof legacyDir !== "string" || !existsSync(legacyDir)) {
    return { ok: false, importedCount: 0, skippedCount: 0, files: [], error: "legacyMemoryDir not found" };
  }
  const srcRoot = resolve(legacyDir);
  const files = listFilesRecursive(srcRoot, (rel) => /\.(md|markdown|txt)$/i.test(rel));
  const imported = [];
  let skippedCount = 0;

  for (const f of files) {
    let raw = "";
    try { raw = readFileSync(f.absPath, "utf8"); } catch { continue; }
    const targetRel = `domains/legacy/${f.relPath.replace(/\.txt$/i, ".md")}`;
    const { absPath } = resolveWithin(cortexDir, targetRel);
    const parsed = parseFrontmatter(raw);
    const wrapped = `${serializeFrontmatter({
      ...parsed.meta,
      domain: parsed.meta.domain || "legacy",
      importedFrom: f.relPath,
      status: "active",
    })}${parsed.body.replace(/^\n+/, "")}`;
    if (existsSync(absPath)) {
      try {
        if (sha256(readFileSync(absPath, "utf8")) === sha256(wrapped)) {
          skippedCount += 1;
          continue;
        }
      } catch { /* overwrite snapshot */ }
    }
    atomicWriteFile(absPath, wrapped);
    imported.push(`cortex/${targetRel}`);
  }

  for (const jf of listFilesRecursive(srcRoot, (rel) => /\.jsonl$/i.test(rel))) {
    let raw = "";
    try { raw = readFileSync(jf.absPath, "utf8"); } catch { continue; }
    const activeByKey = new Map();
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let rec;
      try { rec = JSON.parse(line); } catch { continue; }
      const key = String(rec.key || rec.id || "").trim();
      const act = String(rec.action || "save").toLowerCase();
      if (act === "delete" || act === "forget") { if (key) activeByKey.delete(key); continue; }
      const text = String(rec.text || rec.summary || rec.content || "").trim();
      if (text) activeByKey.set(key || `item-${activeByKey.size + 1}`, { key, text, tags: Array.isArray(rec.tags) ? rec.tags : [] });
    }
    if (activeByKey.size === 0) continue;
    const targetRel = `domains/legacy/${jf.relPath.replace(/\.jsonl$/i, ".md")}`;
    const { absPath } = resolveWithin(cortexDir, targetRel);
    const bodyLines = ["# DSH 历史迁移记忆", ""];
    for (const entry of activeByKey.values()) {
      const tagStr = entry.tags.length ? ` [${entry.tags.join(", ")}]` : "";
      bodyLines.push(`- ${entry.key ? `**${entry.key}**：` : ""}${entry.text}${tagStr}`);
    }
    const wrapped = `${serializeFrontmatter({ title: "DSH 历史迁移记忆", domain: "legacy", importedFrom: jf.relPath, status: "active" })}${bodyLines.join("\n")}\n`;
    if (existsSync(absPath)) {
      try { if (sha256(readFileSync(absPath, "utf8")) === sha256(wrapped)) { skippedCount += 1; continue; } } catch {}
    }
    atomicWriteFile(absPath, wrapped);
    imported.push(`cortex/${targetRel}`);
  }

  if (imported.length > 0) {
    buildWorldMapFile(cortexDir);
    ensureGitRepo(cortexDir); tryGitAutoCommit(cortexDir, `cortex(import): legacy snapshot (${imported.length} files)`);
    if (typeof onImported === "function") onImported();
  }
  return { ok: true, sourceDir: srcRoot, importedCount: imported.length, skippedCount, files: imported };
}

function toFlatCard(card, category) {
  const updatedAt = typeof card.updatedAt === "string" ? card.updatedAt : "";
  const parsedMs = updatedAt ? Date.parse(updatedAt) : Number.NaN;
  const status = String(card.status || (category === "archive" ? "archived" : "active"));
  const title = String(card.title || "");
  const summary = String(card.summary || "");
  return {
    ...card,
    id: card.path,
    path: card.path,
    title,
    summary,
    text: summary || title,
    category,
    domain: typeof card.domain === "string" ? card.domain : "",
    status,
    stale: Boolean(category === "archive" || status === "archived" || status === "stale" || card.stale === true),
    updatedAt,
    updatedAtMs: Number.isFinite(parsedMs) ? parsedMs : 0,
  };
}

/** Build plain-language glass-cabinet memory cards + pending proposals + stats for Desktop/Mobile UI. */
export function buildCardsSnapshot({ cortexDir, blobsDir, spine, pendingProposals, envFingerprint = "" }) {
  spine.syncIndex(false);
  const activeEnvFp = typeof envFingerprint === "string" ? envFingerprint.trim() : "";
  const mdFiles = listFilesRecursive(cortexDir, (rel) => /\.md$/i.test(rel) && rel !== "00_INDEX.md");
  const utilMap = spine.getUtilityMapForPaths(mdFiles.map((f) => `cortex/${f.relPath}`));

  const canon = [];
  const domains = [];
  const playbooks = [];
  const archive = [];

  for (const f of mdFiles) {
    let raw = "";
    try { raw = readFileSync(f.absPath, "utf8"); } catch { continue; }
    const { meta, body } = parseFrontmatter(raw);
    const fullPath = `cortex/${f.relPath}`;
    const lines = raw.replace(/\r\n/g, "\n").split("\n");
    const titleMatch = body.match(/^#\s+(.+)$/m);
    const docEnvFp = typeof meta.envFingerprint === "string" ? meta.envFingerprint.trim() : "";
    const status = f.relPath.startsWith("archive/") ? "archived" : String(meta.status || "active");
    const updatedAt = String(
      meta.updatedAt || meta.archivedAt || (f.mtimeMs > 0 ? new Date(f.mtimeMs).toISOString() : ""),
    );
    const card = {
      path: fullPath,
      title: String(meta.title || (titleMatch ? titleMatch[1].trim() : f.relPath)),
      summary: firstSummaryLine(raw),
      domain: String(
        meta.domain ||
          (f.relPath.startsWith("canon/") ? "canon" : f.relPath.startsWith("playbooks/") ? "playbooks" : "general"),
      ),
      status,
      protected: f.relPath.startsWith("canon/"),
      lineCount: lines.length,
      updatedAt,
      envFingerprint: docEnvFp,
      stale: Boolean(status === "stale" || (activeEnvFp && docEnvFp && docEnvFp !== activeEnvFp)),
      supersededBy: String(meta.supersededBy || ""),
      utilityQ: Number((utilMap.get(fullPath) ?? 0.5).toFixed(4)),
    };
    if (f.relPath.startsWith("archive/")) archive.push(card);
    else if (f.relPath.startsWith("canon/")) canon.push(card);
    else if (f.relPath.startsWith("playbooks/")) playbooks.push(card);
    else domains.push(card);
  }

  const cards = [
    ...canon.map((c) => toFlatCard(c, "canon")),
    ...domains.map((c) => toFlatCard(c, "domain")),
    ...playbooks.map((c) => toFlatCard(c, "playbook")),
    ...archive.map((c) => toFlatCard(c, "archive")),
  ];

  const stats = spine.getStats();
  const blobCount = listFilesRecursive(blobsDir).length;
  const worldMapRaw = existsSync(join(cortexDir, "00_INDEX.md")) ? readFileSync(join(cortexDir, "00_INDEX.md"), "utf8") : "";
  const homeDir = dirname(resolve(cortexDir));
  const mountedSources = loadSources(homeDir);
  const enabledSources = mountedSources.filter((s) => s.enabled !== false);
  const externalDocCount = enabledSources.reduce((acc, s) => acc + scanExternalSourceFiles(s.path).files.length, 0);

  return {
    ok: true,
    cards,
    canon,
    domains,
    playbooks,
    archive,
    pendingProposals,
    externalSourcesSummary: {
      mountedCount: mountedSources.length,
      enabledCount: enabledSources.length,
      docCount: externalDocCount,
    },
    stats: {
      ...stats,
      docCount: canon.length + domains.length + playbooks.length,
      archiveCount: archive.length,
      blobCount,
      pendingProposalCount: pendingProposals.length,
      worldMapTokens: estimateTokens(worldMapRaw),
      externalSourceCount: enabledSources.length,
      externalDocCount,
    },
  };
}

function stripCortexPrefix(rawPath) {
  const clean = normalizeRelativePath(rawPath);
  return clean.startsWith("cortex/") ? clean.slice("cortex/".length) : clean;
}

/** Archive an active cortex card (`stale: true`) or safely restore an archived/stale card (`stale: false`). */
export function updateCardStaleness({
  cortexDir, path: rawPath, stale = true, reason = "", supersededBy = "", actor = "human", confirmed = false, onMutated,
}) {
  let relInside = stripCortexPrefix(rawPath || "");
  if (relInside === "00_INDEX.md") throw new Error("Cannot archive auto-generated 00_INDEX.md");

  if (stale === false) {
    if (!relInside.startsWith("archive/")) {
      const activeTarget = resolveWithin(cortexDir, relInside);
      if (existsSync(activeTarget.absPath)) {
        const parsed = parseFrontmatter(readFileSync(activeTarget.absPath, "utf8"));
        if (parsed.meta.status === "stale") {
          if (relInside.startsWith("canon/") && !(actor === "human" && confirmed === true)) {
            return { ok: false, requiresHumanApproval: true, error: "canon/ 铁律文档需人类显式确认后才可恢复。" };
          }
          const updatedAt = new Date().toISOString();
          const nextMeta = { ...parsed.meta, status: "active", updatedAt };
          delete nextMeta.staleReason;
          atomicWriteFile(activeTarget.absPath, `${serializeFrontmatter(nextMeta)}${parsed.body.replace(/^\n+/, "")}`);
          const git = typeof onMutated === "function" ? onMutated(`cortex(restore): ${relInside}`, [relInside, "00_INDEX.md"]) : undefined;
          return { ok: true, status: "active", stale: false, path: `cortex/${relInside}`, updatedAt, git };
        }
        return { ok: true, status: "active", stale: false, path: `cortex/${relInside}`, alreadyActive: true };
      }
      const fallbackArchive = `archive/${relInside}`;
      if (!existsSync(resolveWithin(cortexDir, fallbackArchive).absPath)) {
        throw new Error(`Document not found: cortex/${relInside}`);
      }
      relInside = fallbackArchive;
    }

    const archivedSrc = resolveWithin(cortexDir, relInside);
    if (!existsSync(archivedSrc.absPath)) throw new Error(`Document not found: cortex/${relInside}`);
    const parsed = parseFrontmatter(readFileSync(archivedSrc.absPath, "utf8"));
    let restoreRel = relInside.slice("archive/".length);
    if (typeof parsed.meta.originalPath === "string" && parsed.meta.originalPath.trim()) {
      try {
        const candidate = stripCortexPrefix(parsed.meta.originalPath);
        if (candidate && candidate !== "00_INDEX.md" && !candidate.startsWith("archive/")) restoreRel = candidate;
      } catch { /* fallback to archive-stripped relative path */ }
    }
    if (!restoreRel || restoreRel === "00_INDEX.md" || restoreRel.startsWith("archive/")) {
      throw new Error(`Invalid restore target for cortex/${relInside}`);
    }
    if (restoreRel.startsWith("canon/") && !(actor === "human" && confirmed === true)) {
      return { ok: false, requiresHumanApproval: true, error: "canon/ 铁律文档需人类显式确认后才可恢复。" };
    }
    const dest = resolveWithin(cortexDir, restoreRel);
    if (existsSync(dest.absPath)) throw new Error(`Restore target already exists: cortex/${restoreRel}`);
    const restoredAt = new Date().toISOString();
    const restoreMeta = { ...parsed.meta, status: "active", updatedAt: restoredAt };
    delete restoreMeta.archivedAt;
    delete restoreMeta.originalPath;
    delete restoreMeta.staleReason;
    delete restoreMeta.supersededBy;
    atomicWriteFile(dest.absPath, `${serializeFrontmatter(restoreMeta)}${parsed.body.replace(/^\n+/, "")}`);
    rmSync(archivedSrc.absPath, { force: true });
    const git = typeof onMutated === "function"
      ? onMutated(`cortex(restore): ${restoreRel}`, [relInside, restoreRel, "00_INDEX.md"])
      : undefined;
    return {
      ok: true, status: "active", stale: false, path: `cortex/${restoreRel}`,
      restoredFrom: `cortex/${relInside}`, updatedAt: restoredAt, git,
    };
  }

  if (relInside.startsWith("archive/")) throw new Error(`Already archived: cortex/${relInside}`);
  if (relInside.startsWith("canon/") && !(actor === "human" && confirmed === true)) {
    return { ok: false, requiresHumanApproval: true, error: "canon/ 铁律文档需人类显式确认后才可归档。" };
  }
  const { absPath } = resolveWithin(cortexDir, relInside);
  if (!existsSync(absPath)) throw new Error(`Document not found: cortex/${relInside}`);

  const parsed = parseFrontmatter(readFileSync(absPath, "utf8"));
  const archivedAt = new Date().toISOString();
  const archiveMeta = {
    ...parsed.meta,
    status: "archived",
    originalPath: `cortex/${relInside}`,
    archivedAt,
    ...(supersededBy ? { supersededBy: String(supersededBy) } : {}),
    ...(reason ? { staleReason: String(reason) } : {}),
  };
  let archiveRel = `archive/${relInside}`;
  let dest = resolveWithin(cortexDir, archiveRel);
  if (existsSync(dest.absPath)) {
    archiveRel = `archive/${relInside.replace(/\.md$/i, "")}.${archivedAt.replace(/[:.]/g, "-")}.md`;
    dest = resolveWithin(cortexDir, archiveRel);
  }
  atomicWriteFile(dest.absPath, `${serializeFrontmatter(archiveMeta)}${parsed.body.replace(/^\n+/, "")}`);
  rmSync(absPath, { force: true });
  const git = typeof onMutated === "function"
    ? onMutated(`cortex(archive): ${relInside}`, [relInside, archiveRel, "00_INDEX.md"])
    : undefined;
  return {
    ok: true, status: "archived", stale: true, path: `cortex/${archiveRel}`,
    originalPath: `cortex/${relInside}`, archivePath: `cortex/${archiveRel}`,
    supersededBy: String(supersededBy || ""), archivedAt, git,
  };
}
