import { existsSync, mkdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { KnowledgeHit, PartDefinition, PartEnv, WorkbenchChassis } from "../../core/contracts.ts";
import { computeCorpusStats, ftsSearch, multiTermLikeSearch, type CorpusDirRef } from "./fts.ts";
import {
  appendJournalEntry,
  normalizeVaultWorkspaceKey,
  pushJsonlDocs,
  readBootSnapshot,
  type BootSnapshotOptions,
  type DocRow,
  type JournalEntry,
  type JournalInput,
} from "./journal.ts";
import { appendScratchNote, readScratchNotes, resolveScratchDir, searchScratchNotes, type ScratchNoteInput } from "./scratch-notes.ts";
import { registerVaultTool } from "./tool.ts";
import {
  buildBootDirectoryCard,
  clipText,
  detectOverviewFile,
  extractDocTitle,
  listBuiltinMemoryFiles,
  listVaultFiles,
  loadVaultMounts,
  MEMORY_SOURCE,
  normalizeCorpusDirs,
  readTextFile,
  readVaultDoc,
  removeVaultMount,
  saveVaultDoc,
  saveVaultMount,
  toggleVaultMount,
  walkFiles,
  type SaveVaultMountInput,
  type VaultMount,
} from "./vault-registry.ts";
import { registerVaultRoutes } from "./vault-route.ts";

export { normalizeVaultWorkspaceKey, type BootSnapshotOptions, type JournalEntry, type JournalInput } from "./journal.ts";
export * from "./vault-registry.ts";

const DEFAULT_TOP_K = 8;
export type CorpusDir = CorpusDirRef;

/** Plain-text personal memory + three-track local mounts + transient notes + disposable SQLite FTS5 trigram index. */
export function createKnowledgeVault(opts: { memoryDir: string; corpusDirs?: CorpusDir[]; workspaceDir?: string; scratchDir?: string }) {
  const memoryDir = opts.memoryDir;
  const corpusDirs = opts.corpusDirs ?? [];
  const workspaceDir = opts.workspaceDir;
  const defaultWorkspaceKey = normalizeVaultWorkspaceKey(workspaceDir);
  const scratchDir = opts.scratchDir ?? resolveScratchDir(workspaceDir, memoryDir);
  const indexPath = join(memoryDir, "index.sqlite");
  let db: DatabaseSync | undefined;
  let lastFingerprint = "";
  let opChain: Promise<void> = Promise.resolve();

  const serialized = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = opChain.then(fn, fn);
    opChain = run.then(() => undefined, () => undefined);
    return run;
  };
  const listMounts = (): VaultMount[] => loadVaultMounts(memoryDir, corpusDirs, workspaceDir);
  const activeCorpusRefs = (): CorpusDirRef[] =>
    listMounts().filter((m) => m.enabled).map((m) => ({ id: m.id, name: m.name, dir: m.dir }));

  function closeHandle(handle?: DatabaseSync): void {
    const target = handle ?? db;
    if (!target) return;
    if (target === db) db = undefined;
    try { target.close(); } catch { /* close is idempotent */ }
  }
  function pushFile(out: DocRow[], full: string, group: string, locator: string): void {
    const text = readTextFile(full);
    if (text !== undefined) out.push({ group, title: extractDocTitle(text, basename(full).replace(/\.[^.]+$/, "")), body: text, locator });
  }
  function collectDocs(): DocRow[] {
    mkdirSync(memoryDir, { recursive: true });
    const out: DocRow[] = [];
    pushFile(out, join(memoryDir, "USER.md"), MEMORY_SOURCE, "USER.md");
    walkFiles(join(memoryDir, "wiki"), (full, rel) => { if (/\.(md|txt)$/i.test(full)) pushFile(out, full, MEMORY_SOURCE, `wiki/${rel}`); });
    walkFiles(join(memoryDir, "lessons"), (full, rel) => { if (/\.(md|txt)$/i.test(full)) pushFile(out, full, MEMORY_SOURCE, `lessons/${rel}`); });
    pushJsonlDocs(memoryDir, out, "journal.jsonl");
    pushJsonlDocs(memoryDir, out, "lessons.jsonl");
    for (const corpus of activeCorpusRefs()) {
      walkFiles(corpus.dir, (full, rel) => { if (/\.(md|txt)$/i.test(full)) pushFile(out, full, corpus.id, rel); });
    }
    return out;
  }

  function openIndexDb(): DatabaseSync {
    mkdirSync(memoryDir, { recursive: true });
    const handle = db ?? new DatabaseSync(indexPath);
    db = handle;
    handle.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = DELETE; PRAGMA synchronous = NORMAL;");
    return handle;
  }

  function rebuildIndexSync(): void {
    const handle = openIndexDb();
    try {
      handle.exec("CREATE TABLE IF NOT EXISTS docs (id INTEGER PRIMARY KEY, source_group TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, locator TEXT NOT NULL)");
      handle.exec("CREATE TABLE IF NOT EXISTS index_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
      let useFts = true;
      try { handle.exec("CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(title, body, content='docs', content_rowid='id', tokenize=trigram)"); }
      catch { useFts = false; }
      const insertDoc = handle.prepare("INSERT INTO docs (source_group, title, body, locator) VALUES (?, ?, ?, ?)");
      const insertFts = useFts ? handle.prepare("INSERT INTO docs_fts (rowid, title, body) VALUES (?, ?, ?)") : undefined;
      const upsertMeta = handle.prepare("INSERT OR REPLACE INTO index_meta (key, value) VALUES (?, ?)");
      handle.exec("BEGIN IMMEDIATE");
      try {
        handle.exec("DELETE FROM docs");
        if (useFts) {
          try { handle.exec("INSERT INTO docs_fts(docs_fts) VALUES('delete-all')"); }
          catch {
            handle.exec("DROP TABLE IF EXISTS docs_fts; CREATE VIRTUAL TABLE docs_fts USING fts5(title, body, content='docs', content_rowid='id', tokenize=trigram)");
          }
        }
        for (const doc of collectDocs()) {
          const result = insertDoc.run(doc.group, doc.title, doc.body, doc.locator);
          insertFts?.run(result.lastInsertRowid, doc.title, doc.body);
        }
        const fp = computeCorpusStats(memoryDir, activeCorpusRefs()).fingerprint;
        upsertMeta.run("fingerprint", fp);
        handle.exec("COMMIT");
        lastFingerprint = fp;
      } catch (error) {
        try { handle.exec("ROLLBACK"); } catch { /* ignore */ }
        throw error;
      }
    } finally { closeHandle(handle); }
  }

  function indexNeedsRebuild(): boolean {
    if (!existsSync(indexPath)) return true;
    const stats = computeCorpusStats(memoryDir, activeCorpusRefs());
    try { if (stats.maxMtimeMs > statSync(indexPath).mtimeMs) return true; } catch { return true; }
    if (lastFingerprint) return stats.fingerprint !== lastFingerprint;
    const handle = openIndexDb();
    try {
      const row = handle.prepare("SELECT value FROM index_meta WHERE key = 'fingerprint'").get() as { value?: string } | undefined;
      if (row?.value === stats.fingerprint) { lastFingerprint = stats.fingerprint; return false; }
      return true;
    } catch { return true; } finally { closeHandle(handle); }
  }

  const rebuildIndex = (): Promise<void> => serialized(async () => rebuildIndexSync());

  const query = (q: string, queryOpts: { topK?: number; sourceGroup?: string } = {}): Promise<KnowledgeHit[]> =>
    serialized(async () => {
      const term = (q ?? "").trim();
      if (!term) return [];
      const topK = Math.min(50, Math.max(1, Math.floor(queryOpts.topK ?? DEFAULT_TOP_K) || DEFAULT_TOP_K));
      const sg = queryOpts.sourceGroup;
      if (sg === "transient" || sg === "transient.notes") return searchScratchNotes(scratchDir, term, { topK });
      if (indexNeedsRebuild()) rebuildIndexSync();
      const handle = openIndexDb();
      let dbHits: KnowledgeHit[];
      try {
        const fts = ftsSearch(handle, term, topK, sg);
        dbHits = fts.length > 0 ? fts : multiTermLikeSearch(handle, term, topK, sg);
      } finally { closeHandle(handle); }
      if (!sg) {
        const scratchHits = searchScratchNotes(scratchDir, term, { topK });
        if (scratchHits.length > 0) {
          return [...dbHits, ...scratchHits].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, topK);
        }
      }
      return dbHits;
    });

  const getBootSnapshot = async (snapOpts: BootSnapshotOptions = {}) => readBootSnapshot(memoryDir, defaultWorkspaceKey, snapOpts);
  const appendJournal = async (entry: JournalInput): Promise<JournalEntry> => appendJournalEntry(memoryDir, defaultWorkspaceKey, entry);
  const appendNote = async (entry: ScratchNoteInput) => appendScratchNote(scratchDir, entry);
  const readNotes = async () => readScratchNotes(scratchDir);
  const getWikiIndex = async (): Promise<string> => {
    const entries: Array<[string, string]> = [];
    walkFiles(join(memoryDir, "wiki"), (full, rel) => {
      if (/\.(md|txt)$/i.test(full)) entries.push([`wiki/${rel}`, extractDocTitle(readTextFile(full) ?? "", rel.replace(/\.[^.]+$/, ""))]);
    });
    entries.sort(([a], [b]) => a.localeCompare(b));
    return entries.map(([rel, title]) => `- ${rel} — ${title}`).join("\n");
  };
  const listMountFiles = (mountId: string) => {
    const cleanId = mountId.trim();
    if (cleanId === MEMORY_SOURCE) return { mountId: MEMORY_SOURCE, name: "个人记忆与沉淀 (wiki)", overviewFile: "USER.md", files: listBuiltinMemoryFiles(memoryDir) };
    const found = listMounts().find((m) => m.id === cleanId);
    if (!found) throw new Error(`未找到知识或资产挂载项：${cleanId}`);
    return { mountId: found.id, name: found.name, overviewFile: detectOverviewFile(found.dir, found.overviewFile), files: listVaultFiles(found) };
  };
  const readDoc = (mountId: string, relPath?: string, maxChars?: number) => readVaultDoc(listMounts(), memoryDir, mountId, relPath, maxChars);
  const saveDoc = async (mountId: string, relPath: string, content: string) => {
    const res = saveVaultDoc(listMounts(), memoryDir, mountId, relPath, content);
    await rebuildIndex();
    return res;
  };
  const saveMount = async (input: SaveVaultMountInput) => {
    const saved = saveVaultMount(memoryDir, input, { corpusDirs, workspaceDir });
    await rebuildIndex();
    return saved;
  };
  const toggleMount = async (id: string, enabled: boolean) => {
    const updated = toggleVaultMount(memoryDir, id, enabled, { corpusDirs, workspaceDir });
    if (updated) await rebuildIndex();
    return updated;
  };
  const removeMount = async (id: string) => {
    const removed = removeVaultMount(memoryDir, id, { corpusDirs, workspaceDir });
    if (removed) await rebuildIndex();
    return removed;
  };

  return {
    getBootSnapshot, appendJournal, appendNote, readNotes, rebuildIndex, query, getWikiIndex,
    listMounts, listMountFiles, readDoc, saveDoc, saveMount, toggleMount, removeMount,
    close: () => closeHandle(),
  };
}

/** Single self-describing part: three-track knowledge/asset vault + dual-ledger personal memory. */
export const knowledgeVaultPart: PartDefinition = {
  id: "knowledge-vault",
  name: "知识与资产库",
  summary: "三轨本地知识与资产库（能力资产卡 / 思维知识库 / 原典样板库）与双账本纯文本记忆：按需整篇通读、开机极薄目录名片、支持全文检索与可视化挂载管理。",
  requires: [],
  provides: [
    "tool:wb_vault", "knowledge:memory", "knowledge:corpus", "panel:knowledge-vault",
    "route:/vault", "route:/vault/mount", "route:/vault/toggle", "route:/vault/doc",
  ],
  standalone: true,
  async mount(chassis: WorkbenchChassis, env: PartEnv) {
    const corpusDirs = normalizeCorpusDirs(env.config.corpusDirs);
    const memoryDir = typeof env.config.memoryDir === "string" && env.config.memoryDir.trim()
      ? env.config.memoryDir : join(env.homeDir, "memory");
    const vault = createKnowledgeVault({ memoryDir, corpusDirs, workspaceDir: env.workspaceDir });
    registerVaultTool(chassis, vault, {
      onChanged: (payload) => chassis.emit("vault.changed", { ...payload, at: new Date().toISOString() }),
    });
    registerVaultRoutes(chassis, vault, memoryDir);
    chassis.registerPanel({
      id: "knowledge-vault",
      title: "我的资料库",
      group: "core",
      icon: "📚",
      whenToShow: "管理自己的参考资料、写作经验库与原典样板文件夹，或随时翻看其中文档时",
      defaultSize: { w: 460, h: 480 },
      minSize: { w: 320, h: 260 },
      render: (ctx) => ({ panelId: "knowledge-vault", ctx }),
    });
    chassis.contributeState?.("vault", () => ({ mounts: vault.listMounts() }));
    chassis.contributeBootMemory?.(async () => {
      const snap = await vault.getBootSnapshot({
        userMaxChars: 2_000, journalMaxChars: 2_200, windowHours: 168, workspaceDir: env.workspaceDir,
      });
      const parts: string[] = [];
      if (snap.userMd.trim()) parts.push(`个人偏好与规范（USER.md）：\n${snap.userMd.trim()}`);
      if (snap.recentJournal.trim()) parts.push(`近期经验日志（journal）：\n${snap.recentJournal.trim()}`);
      const memBlock = parts.length > 0 ? clipText(`[长期记忆与近期经验（启动冻结快照）]\n${parts.join("\n\n")}`, 3_900) : "";
      const card = buildBootDirectoryCard(vault.listMounts(), 1_400);
      return clipText([memBlock, card].filter(Boolean).join("\n\n"), 5_400);
    });
    chassis.registerKnowledge({
      id: MEMORY_SOURCE, name: "Personal Memory", kind: "memory",
      getIndex: () => vault.getWikiIndex(),
      query: (q, sourceOpts) => vault.query(q, { topK: sourceOpts?.topK, sourceGroup: MEMORY_SOURCE }),
    });
    for (const corpus of corpusDirs) {
      chassis.registerKnowledge({
        id: corpus.id, name: corpus.name, kind: "corpus",
        query: (q, sourceOpts) => vault.query(q, { topK: sourceOpts?.topK, sourceGroup: corpus.id }),
      });
    }
    let qaChain: Promise<void> = Promise.resolve();
    const offQa = chassis.on("qa.reviewed", (payload) => {
      if (!payload || typeof payload !== "object") return;
      const rec = payload as Record<string, unknown>;
      const lessonEv = rec.lessonEvent as { summary?: unknown } | undefined;
      const summary = typeof lessonEv?.summary === "string" ? lessonEv.summary.trim() : "";
      if (!summary) return;
      const ticketId = typeof rec.ticketId === "string" && rec.ticketId.trim() ? rec.ticketId.trim() : "qa-lesson";
      const verdict = typeof rec.verdict === "string" && rec.verdict.trim() ? rec.verdict.trim() : "review";
      const ws = typeof rec.workspaceDir === "string" && rec.workspaceDir.trim() ? rec.workspaceDir.trim() : env.workspaceDir;
      qaChain = qaChain
        .then(() => vault.appendJournal({ topic: ticketId, summary, tags: ["qa-lesson", verdict], workspaceKey: ws }))
        .then(() => vault.rebuildIndex())
        .catch(() => {});
    });
    const onAbort = () => { offQa(); vault.close(); };
    if (chassis.signal.aborted) onAbort();
    else chassis.signal.addEventListener("abort", onAbort, { once: true });
  },
};
