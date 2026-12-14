import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { KnowledgeSource, PanelProvider, RouteHandler, WorkbenchChassis } from "../../core/contracts.ts";
import {
  buildBootDirectoryCard,
  createKnowledgeVault,
  knowledgeVaultPart,
  loadVaultMounts,
  removeVaultMount,
  saveVaultMount,
  toggleVaultMount,
} from "./index.ts";
import { appendScratchNote, readScratchNotes } from "./scratch-notes.ts";

type Vault = ReturnType<typeof createKnowledgeVault>;

const roots: string[] = [];
let vault: Vault | undefined;

function setup(withCorpus = false) {
  const root = mkdtempSync(join(tmpdir(), "knowledge-vault-"));
  roots.push(root);
  const memoryDir = join(root, "memory");
  const corpusDir = join(root, "chem-notes");
  mkdirSync(memoryDir, { recursive: true });
  if (withCorpus) mkdirSync(corpusDir, { recursive: true });
  const instance = createKnowledgeVault({
    memoryDir,
    corpusDirs: withCorpus ? [{ id: "chem-notes", name: "Chem Notes", dir: corpusDir }] : undefined,
  });
  vault = instance;
  return { vault: instance, root, memoryDir, corpusDir };
}

afterEach(() => {
  vault?.close();
  vault = undefined;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("getBootSnapshot", () => {
  it("keeps only the last 48h of journal and respects character budgets", async () => {
    const { vault, memoryDir } = setup();
    const now = new Date("2026-02-01T12:00:00.000Z");
    writeFileSync(join(memoryDir, "USER.md"), "U".repeat(120), "utf8");
    writeFileSync(
      join(memoryDir, "journal.jsonl"),
      [
        { topic: "old", summary: "seventy-three hours old", recordedAt: "2026-01-29T11:00:00.000Z" },
        { topic: "edge", summary: "forty-seven hours old", recordedAt: "2026-01-30T13:00:00.000Z" },
        { topic: "recent", summary: "two hours old", recordedAt: "2026-02-01T10:00:00.000Z" },
      ].map((entry) => JSON.stringify(entry)).join("\n") + "\n",
      "utf8",
    );

    const snap = await vault.getBootSnapshot({ now, userMaxChars: 50, journalMaxChars: 400, windowHours: 48 });

    expect(snap.userMd).toHaveLength(50);
    expect(snap.recentJournal).toContain("edge");
    expect(snap.recentJournal).toContain("recent");
    expect(snap.recentJournal).not.toContain("seventy-three");
    expect(snap.recentJournal.length).toBeLessThanOrEqual(400);
    expect(snap.totalChars).toBe(snap.userMd.length + snap.recentJournal.length);
  });

  it("keeps the newest journal lines when the journal budget is tight", async () => {
    const { vault, memoryDir } = setup();
    const now = new Date();
    const entries = Array.from({ length: 8 }, (_, index) => ({
      topic: `topic-${index}`,
      summary: "x".repeat(80),
      recordedAt: new Date(now.getTime() - index * 60_000).toISOString(),
    }));
    writeFileSync(join(memoryDir, "journal.jsonl"), entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");

    const snap = await vault.getBootSnapshot({ now, userMaxChars: 0, journalMaxChars: 200 });

    expect(snap.userMd).toBe("");
    expect(snap.recentJournal.length).toBeLessThanOrEqual(200);
    expect(snap.recentJournal).toContain("topic-0");
    expect(snap.recentJournal).not.toContain("topic-7");
  });
});

describe("appendJournal", () => {
  it("appends JSONL to disk and never rewrites USER.md", async () => {
    const { vault, memoryDir } = setup();
    const userPath = join(memoryDir, "USER.md");
    writeFileSync(userPath, "# Profile\nStable preferences.\n", "utf8");
    const before = readFileSync(userPath, "utf8");

    const first = await vault.appendJournal({ topic: "NMR", summary: "Assigned the 1H spectrum", tags: ["chem"] });
    await vault.appendJournal({ topic: "Rotovap", summary: "Dry the sample", recordedAt: "2026-01-01T00:00:00.000Z" });

    expect(first.recordedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(first.tags).toEqual(["chem"]);
    const lines = readFileSync(join(memoryDir, "journal.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ topic: "NMR", summary: "Assigned the 1H spectrum", tags: ["chem"] });
    expect(lines[1].recordedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(readFileSync(userPath, "utf8")).toBe(before);
  });
});

describe("index and query", () => {
  it("rebuilds the FTS5 index and retrieves English, Chinese, journal, and corpus notes", async () => {
    const { vault, memoryDir, corpusDir } = setup(true);
    mkdirSync(join(memoryDir, "wiki"), { recursive: true });
    writeFileSync(join(memoryDir, "USER.md"), "# User\nConcise chemistry notes.\n");
    writeFileSync(join(memoryDir, "wiki", "nmr.md"), "# 核磁共振\nNMR spectroscopy notes: chemical shifts in ppm.\n");
    writeFileSync(join(memoryDir, "wiki", "unnamed.md"), "no markdown heading here\n");
    writeFileSync(join(corpusDir, "rotovap.md"), "# Rotovap\nRemove solvent under reduced pressure.\n");
    await vault.appendJournal({ topic: "NMR assignment", summary: "Assigned the aromatic protons", tags: ["nmr"] });

    await vault.rebuildIndex();
    expect(existsSync(join(memoryDir, "index.sqlite"))).toBe(true);

    const english = await vault.query("NMR");
    expect(english.length).toBeGreaterThan(0);
    expect(english.some((hit) => hit.snippet.toLowerCase().includes("nmr"))).toBe(true);
    expect(english.every((hit) => hit.source === "builtin.memory")).toBe(true);

    const chinese = await vault.query("核磁共振");
    expect(chinese.some((hit) => hit.locator === "wiki/nmr.md")).toBe(true);
    expect(chinese.some((hit) => hit.snippet.includes("核磁共振"))).toBe(true);

    const corpus = await vault.query("rotovap", { sourceGroup: "chem-notes" });
    expect(corpus.length).toBeGreaterThan(0);
    expect(corpus.every((hit) => hit.source === "chem-notes")).toBe(true);

    const journal = await vault.query("aromatic");
    expect(journal.some((hit) => hit.locator === "journal.jsonl:1")).toBe(true);

    const wiki = await vault.getWikiIndex();
    expect(wiki).toContain("wiki/nmr.md — 核磁共振");
    expect(wiki).toContain("unnamed.md — unnamed");
  });

  it("auto-rebuilds a deleted index on the next query", async () => {
    const { vault, memoryDir } = setup();
    mkdirSync(join(memoryDir, "wiki"), { recursive: true });
    writeFileSync(join(memoryDir, "wiki", "chem.md"), "# Chem\nNuclear magnetic resonance shifts.\n");
    await vault.rebuildIndex();

    rmSync(join(memoryDir, "index.sqlite"));
    expect(existsSync(join(memoryDir, "index.sqlite"))).toBe(false);

    const hits = await vault.query("resonance");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].locator).toBe("wiki/chem.md");
    expect(existsSync(join(memoryDir, "index.sqlite"))).toBe(true);
  });
});

describe("knowledgeVaultPart", () => {
  it("registers builtin.memory plus one source per corpus dir and closes on abort", async () => {
    const controller = new AbortController();
    const root = mkdtempSync(join(tmpdir(), "knowledge-mount-"));
    roots.push(root);
    const homeDir = join(root, "home");
    mkdirSync(join(homeDir, "memory", "wiki"), { recursive: true });
    mkdirSync(join(root, "corpus"), { recursive: true });
    writeFileSync(join(homeDir, "memory", "wiki", "alpha.md"), "# Alpha\nHello from the wiki.\n");
    writeFileSync(join(root, "corpus", "note.txt"), "Rotovap solvent removal.\n");

    const sources: KnowledgeSource[] = [];
    const tools: Array<{ name: string; execute: (args: Record<string, unknown>, ctx: any) => Promise<unknown> }> = [];
    const chassis = {
      signal: controller.signal,
      timeline: {} as WorkbenchChassis["timeline"],
      registerPanel: () => {},
      registerRole: () => {},
      registerIsolation: () => {},
      registerKnowledge: (source: KnowledgeSource) => sources.push(source),
      registerTool: (tool: any) => tools.push(tool),
      emit: () => {},
      on: () => () => {},
      getPanels: () => [],
      getRoles: () => [],
      getIsolations: () => [],
      getKnowledgeSources: () => sources,
      getTools: () => tools as any,
    } as WorkbenchChassis;

    await knowledgeVaultPart.mount(chassis, {
      workspaceDir: root,
      homeDir,
      config: { corpusDirs: [{ id: "chem", name: "Chem", dir: join(root, "corpus") }] },
    });

    expect(sources.map((source) => [source.id, source.kind])).toEqual([
      ["builtin.memory", "memory"],
      ["chem", "corpus"],
    ]);
    expect(await sources[0].getIndex?.()).toContain("wiki/alpha.md");
    const memoryHits = await sources[0].query("Hello");
    expect(memoryHits.some((hit) => hit.locator === "wiki/alpha.md")).toBe(true);
    const corpusHits = await sources[1].query("Rotovap");
    expect(corpusHits.some((hit) => hit.source === "chem")).toBe(true);

    const vaultTool = tools.find((t) => t.name === "wb_vault");
    expect(vaultTool).toBeDefined();
    await vaultTool!.execute({ action: "write", topic: "acp-lesson", summary: "Always inject MCP per-session" }, { workspaceDir: root });
    const searchRes = (await vaultTool!.execute({ action: "search", query: "per-session" }, { workspaceDir: root })) as { count: number; hits: Array<{ snippet: string }> };
    expect(searchRes.count).toBeGreaterThan(0);
    expect(searchRes.hits[0].snippet).toMatch(/per.*session/i);

    controller.abort();
  });

  it("supports wb_vault dual-ledger ttlHours transient notes, auto-archives expired notes, and never pollutes USER.md", async () => {
    const controller = new AbortController();
    const root = mkdtempSync(join(tmpdir(), "knowledge-dual-"));
    roots.push(root);
    const homeDir = join(root, "home");
    const wsDir = join(root, "ws");
    mkdirSync(join(homeDir, "memory"), { recursive: true });
    mkdirSync(wsDir, { recursive: true });
    writeFileSync(join(homeDir, "memory", "USER.md"), "# User\nGlobal stable prefs.\n", "utf8");

    const tools: Array<{ name: string; execute: (args: Record<string, unknown>, ctx: any) => Promise<unknown> }> = [];
    let bootProvider: (() => Promise<string>) | undefined;
    const chassis = {
      signal: controller.signal,
      timeline: {} as WorkbenchChassis["timeline"],
      registerPanel: () => {},
      registerRole: () => {},
      registerIsolation: () => {},
      registerKnowledge: () => {},
      registerTool: (tool: any) => tools.push(tool),
      contributeBootMemory: (fn: () => Promise<string>) => { bootProvider = fn; },
      emit: () => {},
      on: () => () => {},
      getPanels: () => [],
      getRoles: () => [],
      getIsolations: () => [],
      getKnowledgeSources: () => [],
      getTools: () => tools as any,
    } as unknown as WorkbenchChassis;

    await knowledgeVaultPart.mount(chassis, { workspaceDir: wsDir, homeDir, config: {} });
    const vaultTool = tools.find((t) => t.name === "wb_vault")!;

    const written = (await vaultTool.execute(
      { action: "write", topic: "temp-token", summary: "Use port 18888 during debug", ttlHours: 2, tags: ["tmp"] },
      { workspaceDir: wsDir },
    )) as { written: boolean; scope: string; note: { id: string } };
    expect(written).toMatchObject({ written: true, scope: "transient" });
    expect(existsSync(join(wsDir, ".workbench", "memory", "scratch-notes.jsonl"))).toBe(true);

    // USER.md and bootMemory must remain untouched by transient notes.
    expect(readFileSync(join(homeDir, "memory", "USER.md"), "utf8")).toBe("# User\nGlobal stable prefs.\n");
    const boot = await bootProvider!();
    expect(boot).toContain("Global stable prefs");
    expect(boot).not.toContain("18888");

    const readRes = (await vaultTool.execute({ action: "read_notes" }, { workspaceDir: wsDir })) as { count: number; notes: Array<{ title: string }> };
    expect(readRes.count).toBe(1);
    expect(readRes.notes[0].title).toBe("temp-token");

    const searchRes = (await vaultTool.execute({ action: "search", query: "18888" }, { workspaceDir: wsDir })) as { count: number; hits: Array<{ source: string }> };
    expect(searchRes.count).toBe(1);
    expect(searchRes.hits[0].source).toBe("transient.notes");

    // Expired note gets archived cleanly on read/search.
    const scratchDir = join(wsDir, ".workbench", "memory");
    appendScratchNote(scratchDir, {
      title: "stale-note",
      content: "expired secret 99999",
      ttlHours: 1,
      now: new Date(Date.now() - 3 * 3_600_000),
    });
    const remaining = readScratchNotes(scratchDir);
    expect(remaining.map((n) => n.title)).toEqual(["temp-token"]);
    const archived = readFileSync(join(scratchDir, "scratch-archive.jsonl"), "utf8");
    expect(archived).toContain("stale-note");
    const afterExpireSearch = (await vaultTool.execute({ action: "search", query: "99999" }, { workspaceDir: wsDir })) as { count: number };
    expect(afterExpireSearch.count).toBe(0);

    controller.abort();
  });

  it("auto-reindexes when manual edits advance file mtimeMs and scopes bootMemory lessons by workspace", async () => {
    const { root, memoryDir } = setup();
    const wsA = join(root, "proj-a");
    const wsB = join(root, "proj-b");
    mkdirSync(join(memoryDir, "wiki"), { recursive: true });
    writeFileSync(join(memoryDir, "USER.md"), "# User\nGlobal rule.\n", "utf8");
    writeFileSync(join(memoryDir, "wiki", "notes.md"), "# Notes\nInitial content.\n", "utf8");

    const vaultA = createKnowledgeVault({ memoryDir, workspaceDir: wsA });
    const vaultB = createKnowledgeVault({ memoryDir, workspaceDir: wsB });
    try {
      await vaultA.rebuildIndex();
      // Manually edit wiki/notes.md with a strictly newer mtimeMs than index.sqlite
      writeFileSync(join(memoryDir, "wiki", "notes.md"), "# Notes\nUpdated manualxylophone insight.\n", "utf8");
      const future = new Date(Date.now() + 5_000);
      utimesSync(join(memoryDir, "wiki", "notes.md"), future, future);

      const hits = await vaultA.query("manualxylophone");
      expect(hits.some((h) => h.locator === "wiki/notes.md")).toBe(true);

      await vaultA.appendJournal({ topic: "T-A", summary: "Lesson alpha only", tags: ["qa-lesson"] });
      await vaultB.appendJournal({ topic: "T-B", summary: "Lesson beta only", tags: ["qa-lesson"] });

      const snapA = await vaultA.getBootSnapshot();
      expect(snapA.userMd).toContain("Global rule");
      expect(snapA.recentJournal).toContain("Lesson alpha only");
      expect(snapA.recentJournal).not.toContain("Lesson beta only");
    } finally {
      vaultA.close();
      vaultB.close();
    }
  });
});

describe("three-track vault registry, boot card, tools, and HTTP routes", () => {
  function createMockChassis(controller: AbortController) {
    const tools: Array<{ name: string; execute: (args: Record<string, unknown>, ctx: any) => Promise<unknown> }> = [];
    const panels: PanelProvider[] = [];
    const routes = new Map<string, RouteHandler>();
    const emitted: Array<{ event: string; payload: unknown }> = [];
    const stateContrib = new Map<string, () => unknown>();
    let bootProvider: (() => Promise<string>) | undefined;
    const chassis = {
      signal: controller.signal,
      timeline: {} as WorkbenchChassis["timeline"],
      registerPanel: (p: PanelProvider) => panels.push(p),
      registerRole: () => {},
      registerIsolation: () => {},
      registerKnowledge: () => {},
      registerTool: (tool: any) => tools.push(tool),
      registerRoute: (suffix: string, handler: RouteHandler) => { routes.set(suffix, handler); },
      contributeState: (key: string, fn: () => unknown) => { stateContrib.set(key, fn); },
      contributeBootMemory: (fn: () => Promise<string>) => { bootProvider = fn; },
      emit: (event: string, payload: unknown) => emitted.push({ event, payload }),
      on: () => () => {},
      getPanels: () => panels,
      getRoles: () => [],
      getIsolations: () => [],
      getKnowledgeSources: () => [],
      getTools: () => tools as any,
    } as unknown as WorkbenchChassis;
    return { chassis, tools, panels, routes, emitted, stateContrib, getBootProvider: () => bootProvider };
  }

  async function invokeRoute(handler: RouteHandler, opts: { method?: string; url?: string; body?: unknown } = {}) {
    let statusCode = 200;
    const headers: Record<string, string> = {};
    let rawBody = "";
    const req = { method: opts.method ?? "GET", ...(opts.body !== undefined ? { body: opts.body } : {}) };
    const res = {
      get statusCode() { return statusCode; },
      set statusCode(v: number) { statusCode = v; },
      setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = v; },
      end: (chunk?: string) => { if (chunk) rawBody += chunk; },
    };
    await handler({ req, res, url: new URL(opts.url ?? "http://127.0.0.1/vault") });
    return { status: statusCode, headers, json: rawBody ? JSON.parse(rawBody) : null };
  }

  it("persists three-track mounts, respects priority over legacy corpusDirs, and builds thin boot directory card", () => {
    const root = mkdtempSync(join(tmpdir(), "vault-registry-"));
    roots.push(root);
    const memoryDir = join(root, "memory");
    const assetDir = join(root, "my-assets");
    const kbDir = join(root, "my-kb");
    const exDir = join(root, "my-exemplars");
    for (const d of [memoryDir, assetDir, kbDir, exDir]) mkdirSync(d, { recursive: true });
    writeFileSync(join(assetDir, "00_能力资产总览.md"), "# 能力资产总览\n复用清单。\n", "utf8");
    writeFileSync(join(kbDir, "README.md"), "# 思维库\n方法论。\n", "utf8");
    writeFileSync(join(exDir, "index.md"), "# 原典样板\n范例。\n", "utf8");

    expect(buildBootDirectoryCard([])).toBe("");

    const savedA = saveVaultMount(memoryDir, {
      id: "cards", name: "前端能力卡", dir: assetDir, kind: "asset-card", summary: "做界面前先核对组件",
    });
    const savedK = saveVaultMount(memoryDir, {
      id: "kb-main", name: "设计哲学库", dir: kbDir, kind: "knowledge", summary: "架构评审前必看",
    });
    saveVaultMount(memoryDir, {
      id: "ex-demo", name: "原典范例", dir: exDir, kind: "exemplar", summary: "写新模块可照抄结构",
    });
    expect(savedA.source).toBe("user");
    expect(savedK.kind).toBe("knowledge");

    // Legacy corpusDirs pointing to the same dir as user mount is deduplicated (user wins).
    const merged = loadVaultMounts(memoryDir, [{ id: "legacy-kb", name: "Legacy", dir: kbDir }]);
    expect(merged.map((m) => m.id)).toEqual(["cards", "kb-main", "ex-demo"]);

    const card = buildBootDirectoryCard(merged);
    expect(card).toContain("🧩 能力资产卡");
    expect(card).toContain("📖 思维知识库");
    expect(card).toContain("🗂️ 原典样板库");
    expect(card).toContain("00_能力资产总览.md");
    expect(card).toContain("README.md");
    expect(card).toContain("index.md");
    expect(card).toContain("wb_vault(action='read')");

    // Toggle off filters out of boot card; remove drops from persisted registry.
    toggleVaultMount(memoryDir, "ex-demo", false);
    const afterToggle = loadVaultMounts(memoryDir);
    expect(afterToggle.find((m) => m.id === "ex-demo")?.enabled).toBe(false);
    expect(buildBootDirectoryCard(afterToggle)).not.toContain("ex-demo");

    expect(removeVaultMount(memoryDir, "ex-demo")).toBe(true);
    expect(loadVaultMounts(memoryDir).some((m) => m.id === "ex-demo")).toBe(false);
  });

  it("auto-discovers workspace docs/assets, .workbench/assets, and docs/knowledge_base and persists disabling", () => {
    const root = mkdtempSync(join(tmpdir(), "vault-autodiscover-"));
    roots.push(root);
    const memoryDir = join(root, "memory");
    const wsDir = join(root, "workspace");
    mkdirSync(memoryDir, { recursive: true });
    mkdirSync(join(wsDir, "docs", "assets"), { recursive: true });
    mkdirSync(join(wsDir, ".workbench", "assets"), { recursive: true });
    mkdirSync(join(wsDir, "docs", "knowledge_base"), { recursive: true });
    writeFileSync(join(wsDir, "docs", "assets", "00_资产卡.md"), "# 资产卡\n", "utf8");
    writeFileSync(join(wsDir, "docs", "knowledge_base", "00_知识总览.md"), "# 知识总览\n", "utf8");

    const discovered = loadVaultMounts(memoryDir, [], wsDir);
    expect(discovered.map((m) => [m.id, m.kind, m.source])).toEqual([
      ["auto.docs-assets", "asset-card", "auto"],
      ["auto.workbench-assets", "asset-card", "auto"],
      ["auto.docs-knowledge-base", "knowledge", "auto"],
    ]);

    // Disabling an auto mount persists across reload.
    toggleVaultMount(memoryDir, "auto.docs-assets", false, { workspaceDir: wsDir });
    const afterDisable = loadVaultMounts(memoryDir, [], wsDir);
    expect(afterDisable.find((m) => m.id === "auto.docs-assets")?.enabled).toBe(false);
    expect(buildBootDirectoryCard(afterDisable)).not.toContain("auto.docs-assets");
    expect(buildBootDirectoryCard(afterDisable)).toContain("auto.docs-knowledge-base");

    // Removing an auto mount keeps it dismissed across reload.
    expect(removeVaultMount(memoryDir, "auto.workbench-assets", { workspaceDir: wsDir })).toBe(true);
    expect(loadVaultMounts(memoryDir, [], wsDir).some((m) => m.id === "auto.workbench-assets")).toBe(false);
  });

  it("supports wb_vault catalog, whole-doc read, save_doc with reindex, and blocks path escapes", async () => {
    const controller = new AbortController();
    const root = mkdtempSync(join(tmpdir(), "vault-tool-"));
    roots.push(root);
    const homeDir = join(root, "home");
    const wsDir = join(root, "ws");
    const memoryDir = join(homeDir, "memory");
    mkdirSync(join(wsDir, "docs", "assets"), { recursive: true });
    mkdirSync(join(wsDir, "docs", "assets", "node_modules", "ignored"), { recursive: true });
    writeFileSync(join(wsDir, "docs", "assets", "00_总览卡片.md"), "# 能力总览\n完整整篇内容：包含全部关键接口细节。\n", "utf8");
    writeFileSync(join(wsDir, "docs", "assets", "node_modules", "ignored", "junk.md"), "# Ignored\n", "utf8");
    writeFileSync(join(root, "secret.txt"), "TOP SECRET OUTSIDE MOUNT\n", "utf8");

    const mock = createMockChassis(controller);
    await knowledgeVaultPart.mount(mock.chassis, { workspaceDir: wsDir, homeDir, config: {} });
    const vaultTool = mock.tools.find((t) => t.name === "wb_vault")!;

    expect(mock.panels.some((p) => p.id === "knowledge-vault" && p.group === "core")).toBe(true);

    // catalog lists auto-discovered workspace assets, skipping node_modules
    const catalog = (await vaultTool.execute({ action: "catalog" }, { workspaceDir: wsDir })) as {
      count: number; mounts: Array<{ id: string; overviewFile: string }>;
    };
    expect(catalog.count).toBe(1);
    expect(catalog.mounts[0]).toMatchObject({ id: "auto.docs-assets", overviewFile: "00_总览卡片.md" });

    const filesRes = (await vaultTool.execute({ action: "catalog", mountId: "auto.docs-assets" }, { workspaceDir: wsDir })) as {
      files: Array<{ path: string }>;
    };
    expect(filesRes.files.map((f) => f.path)).toEqual(["00_总览卡片.md"]);

    // whole-doc read auto-resolves overview file without chunking
    const doc = (await vaultTool.execute({ action: "read", mountId: "auto.docs-assets" }, { workspaceDir: wsDir })) as {
      path: string; title: string; content: string; truncated: boolean;
    };
    expect(doc).toMatchObject({ path: "00_总览卡片.md", title: "能力总览", truncated: false });
    expect(doc.content).toContain("完整整篇内容");

    // save_doc writes into builtin.memory/wiki/, emits vault.changed, and is immediately searchable & readable
    const saved = (await vaultTool.execute(
      { action: "save_doc", path: "assets/new-card.md", content: "# 新能力卡片\n独家关键字：quasarbridge2026。\n" },
      { workspaceDir: wsDir },
    )) as { saved: boolean; mountId: string; path: string };
    expect(saved).toMatchObject({ saved: true, mountId: "builtin.memory", path: "wiki/assets/new-card.md" });
    expect(existsSync(join(memoryDir, "wiki", "assets", "new-card.md"))).toBe(true);
    expect(mock.emitted.some((e) => e.event === "vault.changed")).toBe(true);

    const readSaved = (await vaultTool.execute(
      { action: "read", mountId: "builtin.memory", path: "wiki/assets/new-card.md" },
      { workspaceDir: wsDir },
    )) as { title: string; content: string };
    expect(readSaved.title).toBe("新能力卡片");
    expect(readSaved.content).toContain("quasarbridge2026");

    const searchSaved = (await vaultTool.execute(
      { action: "search", query: "quasarbridge2026" },
      { workspaceDir: wsDir },
    )) as { count: number; hits: Array<{ locator: string }> };
    expect(searchSaved.count).toBeGreaterThan(0);
    expect(searchSaved.hits.some((h) => h.locator === "wiki/assets/new-card.md")).toBe(true);

    // Boot memory includes the thin directory card
    const boot = await mock.getBootProvider()!();
    expect(boot).toContain("[外骨骼知识与资产目录名片]");
    expect(boot).toContain("auto.docs-assets");

    // Path escape and invalid extension are strictly rejected
    await expect(vaultTool.execute({ action: "read", mountId: "auto.docs-assets", path: "../../../secret.txt" }, { workspaceDir: wsDir }))
      .rejects.toThrow(/逃逸|越界/);
    await expect(vaultTool.execute({ action: "read", mountId: "builtin.memory", path: "vault-mounts.json" }, { workspaceDir: wsDir }))
      .rejects.toThrow(/仅允许读取/);
    await expect(vaultTool.execute({ action: "save_doc", path: "../escape.md", content: "# Bad" }, { workspaceDir: wsDir }))
      .rejects.toThrow(/逃逸|越界/);
    await expect(vaultTool.execute({ action: "save_doc", path: "assets/bad.exe", content: "binary" }, { workspaceDir: wsDir }))
      .rejects.toThrow(/\.md|\.txt/);

    controller.abort();
  });

  it("exposes /vault, /vault/mount, /vault/toggle, and /vault/doc HTTP routes end-to-end", async () => {
    const controller = new AbortController();
    const root = mkdtempSync(join(tmpdir(), "vault-routes-"));
    roots.push(root);
    const homeDir = join(root, "home");
    const wsDir = join(root, "ws");
    const customDir = join(root, "custom-exemplars");
    mkdirSync(wsDir, { recursive: true });
    mkdirSync(customDir, { recursive: true });
    writeFileSync(join(customDir, "00_样板总览.md"), "# 样板总览\n标准项目样板正文。\n", "utf8");
    writeFileSync(join(customDir, "detail.md"), "# 细则\n详细步骤说明。\n", "utf8");

    const mock = createMockChassis(controller);
    await knowledgeVaultPart.mount(mock.chassis, { workspaceDir: wsDir, homeDir, config: {} });

    const getVault = mock.routes.get("/vault")!;
    const postMount = mock.routes.get("/vault/mount")!;
    const postToggle = mock.routes.get("/vault/toggle")!;
    const getDoc = mock.routes.get("/vault/doc")!;
    expect([getVault, postMount, postToggle, getDoc].every(Boolean)).toBe(true);

    // 1. Initial GET /vault
    const initRes = await invokeRoute(getVault);
    expect(initRes.status).toBe(200);
    expect(initRes.json.mounts).toEqual([]);
    expect(initRes.json.kinds).toHaveLength(3);

    // Method check 405
    const wrongMethod = await invokeRoute(getVault, { method: "POST" });
    expect(wrongMethod.status).toBe(405);

    // 2. POST /vault/mount
    const mounted = await invokeRoute(postMount, {
      method: "POST",
      body: { id: "my-ex", name: "我的样板库", dir: customDir, kind: "exemplar", summary: "参考结构时整篇通读" },
    });
    expect(mounted.status).toBe(200);
    expect(mounted.json.ok).toBe(true);
    expect(mounted.json.mounts).toHaveLength(1);
    expect(mounted.json.mounts[0]).toMatchObject({
      id: "my-ex", exists: true, fileCount: 2, overviewFile: "00_样板总览.md", enabled: true,
    });
    expect(mock.emitted.some((e) => e.event === "vault.changed")).toBe(true);

    // 3. GET /vault/doc (auto overview & explicit path & escape rejection)
    const overviewDoc = await invokeRoute(getDoc, { url: "http://127.0.0.1/vault/doc?mountId=my-ex" });
    expect(overviewDoc.status).toBe(200);
    expect(overviewDoc.json).toMatchObject({ mountId: "my-ex", path: "00_样板总览.md", title: "样板总览", truncated: false });
    expect(overviewDoc.json.content).toContain("标准项目样板正文");

    const detailDoc = await invokeRoute(getDoc, { url: "http://127.0.0.1/vault/doc?mountId=my-ex&path=detail.md" });
    expect(detailDoc.status).toBe(200);
    expect(detailDoc.json.content).toContain("详细步骤说明");

    const escapedDoc = await invokeRoute(getDoc, { url: "http://127.0.0.1/vault/doc?mountId=my-ex&path=../../etc/passwd" });
    expect(escapedDoc.status).toBe(400);

    // 4. POST /vault/toggle (disable, then remove)
    const toggled = await invokeRoute(postToggle, { method: "POST", body: { id: "my-ex", enabled: false } });
    expect(toggled.status).toBe(200);
    expect(toggled.json.mounts[0].enabled).toBe(false);
    expect((mock.stateContrib.get("vault")?.() as { mounts: Array<{ enabled: boolean }> }).mounts[0].enabled).toBe(false);

    const removed = await invokeRoute(postToggle, { method: "POST", body: { id: "my-ex", remove: true } });
    expect(removed.status).toBe(200);
    expect(removed.json.mounts).toEqual([]);

    controller.abort();
  });
});
