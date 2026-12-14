/** Native wb_vault tool exposing three-track vault (catalog/read/save_doc) + dual-ledger memory. */
import type { KnowledgeHit, WorkbenchChassis } from "../../core/contracts.ts";
import type { ScratchNote } from "./scratch-notes.ts";
import {
  detectOverviewFile,
  MEMORY_SOURCE,
  type VaultDocResult,
  type VaultFileEntry,
  type VaultMount,
  type VaultSaveResult,
} from "./vault-registry.ts";

export interface VaultController {
  query: (q: string, opts?: { topK?: number; sourceGroup?: string }) => Promise<KnowledgeHit[]>;
  appendJournal: (entry: { topic: string; summary: string; tags?: string[]; workspaceKey?: string }) => Promise<unknown>;
  appendNote: (entry: { title: string; content: string; tags?: string[]; ttlHours?: number }) => Promise<ScratchNote>;
  readNotes: () => Promise<ScratchNote[]>;
  rebuildIndex: () => Promise<void>;
  getWikiIndex: () => Promise<string>;
  getBootSnapshot: () => Promise<{ userMd: string; recentJournal: string; totalChars: number }>;
  listMounts: () => VaultMount[];
  listMountFiles: (mountId: string) => { mountId: string; name: string; overviewFile?: string; files: VaultFileEntry[] };
  readDoc: (mountId: string, relPath?: string, maxChars?: number) => VaultDocResult;
  saveDoc: (mountId: string, relPath: string, content: string) => Promise<VaultSaveResult>;
}

export function registerVaultTool(
  chassis: WorkbenchChassis,
  vault: VaultController,
  opts: { onChanged?: (payload: { action: string; mountId?: string; path?: string }) => void } = {},
): void {
  chassis.registerTool({
    name: "wb_vault",
    description:
      "三轨知识与资产库工具（能力资产卡 / 思维知识库 / 原典样板库）与双账本纯文本记忆：支持 catalog 查看挂载目录与文件、read 整篇通读总览或资产卡、save_doc 沉淀新资产卡/知识文档、search 全文检索、write 写经验日志或短期临时便签。",
    roles: ["coordinator", "worker", "qa"],
    parameters: {
      action: {
        type: "string",
        description:
          "操作类型：catalog（列出挂载库或某库文件） | read（整篇通读总览/文档） | save_doc（沉淀结构化 .md/.txt 文档） | search（全文检索） | write（写经验日志或临时便签） | read_notes（读临时便签） | index（索引摘要）。",
        required: true,
      },
      mountId: {
        type: "string",
        description: "挂载库 ID（catalog/read/save_doc 使用；save_doc 省略时默认 builtin.memory 写入 wiki/）。",
      },
      path: {
        type: "string",
        description: "库内相对路径（read 省略时自动读总览入口 00_*.md/README.md；save_doc 必填，如 assets/my-tool.md）。",
      },
      content: { type: "string", description: "文档正文 Markdown/纯文本（action=save_doc 时必填）。" },
      maxChars: { type: "number", description: "整篇通读字符上限（action=read 时可选，默认 24000）。" },
      query: { type: "string", description: "检索关键词（action=search 时必填）。" },
      topK: { type: "number", description: "最多返回命中条数（action=search 时可选，默认 8）。" },
      sourceGroup: { type: "string", description: "按知识源 ID 过滤（action=search 时可选）。" },
      topic: { type: "string", description: "简短主题或便签标题（action=write 时必填）。" },
      summary: { type: "string", description: "正文经验教训、决策摘要或便签内容（action=write 时必填）。" },
      tags: { type: "array", description: "可选标签字符串数组（action=write 时使用）。", items: { type: "string" } },
      ttlHours: { type: "number", description: "可选：临时便签过期小时数（> 0 或 scope=\"transient\" 时写入短期便签账本，默认 24 小时）。" },
      scope: { type: "string", description: "可选：写入范围 longterm（默认，长期日志） | transient（短期临时便签，不污染启动 KV 缓存）。" },
    },
    async execute(args, callCtx) {
      const action = typeof args.action === "string" ? args.action.trim() : "";
      if (action === "catalog") {
        const mountId = typeof args.mountId === "string" ? args.mountId.trim() : "";
        if (mountId) {
          const listing = vault.listMountFiles(mountId);
          return { ...listing, count: listing.files.length };
        }
        const mounts = vault.listMounts().map((m) => ({
          id: m.id,
          name: m.name,
          kind: m.kind,
          summary: m.summary,
          dir: m.dir,
          enabled: m.enabled,
          source: m.source ?? "user",
          overviewFile: detectOverviewFile(m.dir, m.overviewFile) ?? "",
        }));
        return { count: mounts.length, mounts };
      }
      if (action === "read") {
        const mountId = typeof args.mountId === "string" ? args.mountId.trim() : "";
        if (!mountId) throw new Error("wb_vault(read) 需要提供 mountId（可先用 catalog 查看，或传 builtin.memory）");
        const relPath = typeof args.path === "string" && args.path.trim()
          ? args.path.trim()
          : (typeof args.relPath === "string" && args.relPath.trim() ? args.relPath.trim() : undefined);
        const maxChars = typeof args.maxChars === "number" && Number.isFinite(args.maxChars) ? args.maxChars : undefined;
        return vault.readDoc(mountId, relPath, maxChars);
      }
      if (action === "save_doc") {
        const mountId = typeof args.mountId === "string" && args.mountId.trim() ? args.mountId.trim() : MEMORY_SOURCE;
        const relPath = (typeof args.path === "string" ? args.path : typeof args.relPath === "string" ? args.relPath : "").trim();
        const content = (typeof args.content === "string" ? args.content : typeof args.summary === "string" ? args.summary : "").trim();
        if (!relPath || !content) throw new Error("wb_vault(save_doc) 需要非空的 path 与 content");
        const saved = await vault.saveDoc(mountId, relPath, content);
        opts.onChanged?.({ action: "save_doc", mountId: saved.mountId, path: saved.path });
        return { saved: true, ...saved };
      }
      if (action === "search") {
        const q = typeof args.query === "string" ? args.query.trim() : "";
        if (!q) throw new Error("wb_vault(search) 需要非空的 query 检索词");
        const topK = typeof args.topK === "number" && Number.isFinite(args.topK) ? args.topK : undefined;
        const sourceGroup = typeof args.sourceGroup === "string" && args.sourceGroup.trim() ? args.sourceGroup.trim() : undefined;
        const hits = await vault.query(q, { topK, sourceGroup });
        return { query: q, count: hits.length, hits };
      }
      if (action === "write") {
        const topic = (typeof args.topic === "string" ? args.topic : typeof args.title === "string" ? args.title : "").trim();
        const summary = (typeof args.summary === "string" ? args.summary : typeof args.content === "string" ? args.content : "").trim();
        if (!topic || !summary) throw new Error("wb_vault(write) 需要非空的 topic 与 summary");
        const tags = Array.isArray(args.tags) ? args.tags.filter((t): t is string => typeof t === "string") : [];
        const rawTtl = typeof args.ttlHours === "number" && Number.isFinite(args.ttlHours) ? args.ttlHours : undefined;
        const scope = args.scope === "transient" ? "transient" : "longterm";
        if (scope === "transient" || (rawTtl !== undefined && rawTtl > 0)) {
          const note = await vault.appendNote({
            title: topic, content: summary, tags, ttlHours: rawTtl !== undefined && rawTtl > 0 ? rawTtl : 24,
          });
          return { written: true, scope: "transient", note };
        }
        const entry = await vault.appendJournal({ topic, summary, tags, workspaceKey: callCtx.workspaceDir });
        await vault.rebuildIndex();
        return { written: true, scope: "longterm", entry };
      }
      if (action === "read_notes") {
        const notes = await vault.readNotes();
        return { count: notes.length, notes };
      }
      if (action === "index") {
        const [wikiIndex, snapshot] = await Promise.all([vault.getWikiIndex(), vault.getBootSnapshot()]);
        return { wikiIndex, snapshot, mounts: vault.listMounts() };
      }
      throw new Error(`未知的 wb_vault 操作类型：${action}`);
    },
  });
}
