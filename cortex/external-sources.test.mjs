import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createExocortex, discoverLocalKnowledgeSources, loadSources, scanExternalSourceFiles } from "./index.mjs";
import { mountCortexRoutes } from "../daemon/cortex-routes.mjs";
import { createHttpWebServerAdapter } from "../daemon/server.mjs";

const { afterEach, describe, it } = process.env.VITEST ? await import("vitest") : await import("node:test");
const tempDirs = [];
const liveServers = [];

function makeTempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeText(filePath, text) {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, text, "utf8");
}

async function startTestServer(cortex) {
  const webServer = createHttpWebServerAdapter();
  const dispose = mountCortexRoutes(webServer, { cortex });
  const server = http.createServer((req, res) => {
    void webServer.dispatch(req, res);
  });
  liveServers.push({ server, dispose });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  webServer.setAddress("127.0.0.1", port);
  return { origin: `http://127.0.0.1:${port}`, port };
}

afterEach(async () => {
  while (liveServers.length > 0) {
    const item = liveServers.pop();
    try { item.dispose(); } catch { /* ignore */ }
    await new Promise((resolve) => {
      try {
        if (typeof item.server.closeAllConnections === "function") item.server.closeAllConnections();
        item.server.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe("External read-only knowledge sources, discovery, indexing, and REST API", () => {
  it("enforces hygiene fences (markdown-only, size <= 512KB, excluded dirs, secret filenames, max 400 files)", () => {
    const kbDir = makeTempDir("exo-hygiene-kb-");
    writeText(join(kbDir, "01_guide.md"), "# 有效指南\n包含正常笔记。");
    writeText(join(kbDir, "sub", "02_notes.markdown"), "# 二级笔记\n支持 markdown 后缀。");
    writeText(join(kbDir, "ignored.txt"), "not markdown");
    writeText(join(kbDir, "verified_nmr_cases.jsonl"), "{\"id\":1,\"solvent\":\"CDCl3\"}\n");
    writeText(join(kbDir, "node_modules", "pkg", "README.md"), "# should skip node_modules");
    writeText(join(kbDir, ".git", "info.md"), "# should skip .git");
    writeText(join(kbDir, "dist", "bundle.md"), "# should skip dist");
    writeText(join(kbDir, "cache", "tmp.md"), "# should skip cache");
    writeText(join(kbDir, "qa-artifacts", "report.md"), "# should skip qa-artifacts");
    writeText(join(kbDir, ".env.md"), "# secret env");
    writeText(join(kbDir, "api-secret-notes.md"), "# secret filename");
    writeText(join(kbDir, "oauth_token.md"), "# token filename");
    writeText(join(kbDir, "credentials-backup.md"), "# credential filename");
    writeText(join(kbDir, "auth.json"), "{\"token\":\"123\"}");
    writeText(join(kbDir, "huge.md"), `# Oversize\n${"x".repeat(520 * 1024)}`);

    const scan = scanExternalSourceFiles(kbDir);
    assert.deepEqual(
      scan.files.map((f) => f.relPath),
      ["01_guide.md", "sub/02_notes.markdown"],
    );
    assert.equal(scan.truncated, false);

    // Verify 400 files cap
    const bigDir = makeTempDir("exo-cap-kb-");
    for (let i = 0; i < 405; i += 1) {
      writeText(join(bigDir, `doc-${String(i).padStart(3, "0")}.md`), `# Doc ${i}\nbody`);
    }
    const bigScan = scanExternalSourceFiles(bigDir);
    assert.equal(bigScan.files.length, 400);
    assert.equal(bigScan.totalMatched, 405);
    assert.equal(bigScan.truncated, true);
  });

  it("blocks self-loop cortex paths, sensitive dirs, and non-directory paths", () => {
    const homeDir = makeTempDir("exo-home-guard-");
    const cortex = createExocortex({ homeDir });
    try {
      assert.throws(() => cortex.addSource({ path: join(homeDir, "cortex") }), /重复索引/);
      assert.throws(() => cortex.addSource({ path: join(homeDir, "cortex", "domains") }), /重复索引/);
      assert.throws(() => cortex.addSource({ path: homeDir }), /重复索引/);
      assert.throws(() => cortex.addSource({ path: join(homeDir, "does-not-exist-xyz") }), /找不到该文件夹/);

      const singleFile = join(makeTempDir("exo-file-"), "a.md");
      writeText(singleFile, "# file");
      assert.throws(() => cortex.addSource({ path: singleFile }), /不是文件夹/);

      const sshDir = join(makeTempDir("exo-sens-"), ".ssh");
      mkdirSync(sshDir, { recursive: true });
      assert.throws(() => cortex.addSource({ path: sshDir }), /敏感系统目录/);
    } finally {
      cortex.close();
    }
  });

  it("indexes external sources in FTS/tree, supports bounded read-only reads, hard-blocks writes, and cleans orphans on disable/remove", () => {
    const homeDir = makeTempDir("exo-home-idx-");
    const extDir = makeTempDir("exo-ext-thesis-");
    const docPath = join(extDir, "chapters", "nmr-checklist.md");
    const originalContent = [
      "---",
      "title: 核磁精修核对清单",
      "tags: [NMR, 糖化学]",
      "---",
      "# 核磁精修核对清单",
      "",
      "## 鬼影峰排查",
      "检查异头碳耦合常数与罕见溶剂残留特征信号 AlphaBetaGamma99。",
      "",
      "## 交付规范",
      "确认无误后仅保留纯净目录。",
    ].join("\n");
    writeText(docPath, originalContent);
    writeText(join(extDir, "my-secret.md"), "# SecretAlphaBetaGamma99\nshould never be indexed");

    const cortex = createExocortex({ homeDir });
    try {
      const added = cortex.addSource({
        path: extDir,
        label: "论文写作知识库",
        kind: "kb_dir",
      });
      assert.equal(added.ok, true);
      assert.equal(added.source.label, "论文写作知识库");
      assert.equal(added.source.fileCount, 1);

      const persisted = loadSources(homeDir);
      assert.equal(persisted.length, 1);
      const srcId = persisted[0].id;

      // Track 1 + 2 + 3 unified search finds external doc with read-only metadata
      const searchRes = cortex.search({ query: "AlphaBetaGamma99 鬼影峰" });
      assert.equal(searchRes.abstained, false);
      const hit = searchRes.hits.find((h) => h.path === `external/${srcId}/chapters/nmr-checklist.md`);
      assert.ok(hit, "expected external source hit in unified search");
      assert.equal(hit.external, true);
      assert.equal(hit.readOnly, true);
      assert.equal(hit.sourceId, srcId);
      assert.equal(hit.sourceLabel, "论文写作知识库");
      assert.equal(
        searchRes.hits.some((h) => h.path.includes("my-secret.md")),
        false,
        "secret file must never enter search index",
      );

      // Track 2 tree index includes external source metadata
      const tree = cortex.getTree({ query: "核磁精修" });
      const extTreeDoc = tree.cortex.find((d) => d.path === `external/${srcId}/chapters/nmr-checklist.md`);
      assert.ok(extTreeDoc);
      assert.equal(extTreeDoc.external, true);
      assert.equal(extTreeDoc.sourceLabel, "论文写作知识库");
      assert.equal(extTreeDoc.originPath, docPath);

      // Bounded read-only reading (including #Lstart-end locator)
      const readRes = cortex.readRange({ path: `external/${srcId}/chapters/nmr-checklist.md#L5-9` });
      assert.equal(readRes.ok, true);
      assert.equal(readRes.readOnly, true);
      assert.equal(readRes.external, true);
      assert.equal(readRes.sourceId, srcId);
      assert.equal(readRes.sourceLabel, "论文写作知识库");
      assert.equal(readRes.originPath, docPath);
      assert.equal(readRes.lineStart, 5);
      assert.equal(readRes.lineEnd, 9);
      assert.ok(readRes.content.includes("AlphaBetaGamma99"));

      // Path traversal & secret file read defenses
      assert.throws(() => cortex.readRange({ path: `external/${srcId}/../../etc/passwd` }), /Invalid external source path|traversal/i);
      assert.throws(() => cortex.readRange({ path: `external/${srcId}/my-secret.md` }), /not readable/i);

      // Hard-block all write/propose/patch/archive/markStale mutations targeting external/...
      for (const mode of ["upsert", "append", "patch", "archive"]) {
        const blocked = cortex.propose({
          path: `external/${srcId}/chapters/nmr-checklist.md`,
          mode,
          content: "mutated",
          oldText: "鬼影峰",
          newText: "篡改",
          actor: "human",
          confirmed: true,
        });
        assert.equal(blocked.ok, false);
        assert.equal(blocked.blocked, true);
        assert.equal(blocked.readOnly, true);
        assert.match(blocked.error, /只读外部知识源/);
      }
      const blockedStale = cortex.markStale({
        path: `external/${srcId}/chapters/nmr-checklist.md`,
        actor: "human",
        confirmed: true,
      });
      assert.equal(blockedStale.ok, false);
      assert.equal(blockedStale.blocked, true);
      assert.match(blockedStale.error, /只读外部知识源/);
      assert.equal(readFileSync(docPath, "utf8"), originalContent, "original external file must remain untouched");

      // Disable source -> immediately purged from search, tree, and readRange
      const disabled = cortex.toggleSource(srcId, false);
      assert.equal(disabled.ok, true);
      assert.equal(disabled.source.enabled, false);
      const afterDisable = cortex.search({ query: "AlphaBetaGamma99" });
      assert.equal(afterDisable.hits.some((h) => h.path.startsWith(`external/${srcId}/`)), false);
      assert.throws(() => cortex.readRange({ path: `external/${srcId}/chapters/nmr-checklist.md` }), /disabled/i);

      // Re-enable -> immediately searchable again
      cortex.toggleSource(srcId, true);
      const afterReenable = cortex.search({ query: "AlphaBetaGamma99" });
      assert.ok(afterReenable.hits.some((h) => h.path === `external/${srcId}/chapters/nmr-checklist.md`));

      // Remove source -> purged from index & registry, original file on disk completely intact
      const removed = cortex.removeSource(srcId);
      assert.equal(removed.ok, true);
      assert.equal(loadSources(homeDir).length, 0);
      const afterRemove = cortex.search({ query: "AlphaBetaGamma99" });
      assert.equal(afterRemove.hits.some((h) => h.path.startsWith(`external/${srcId}/`)), false);
      assert.equal(existsSync(docPath), true);
      assert.equal(readFileSync(docPath, "utf8"), originalContent);
    } finally {
      cortex.close();
    }
  });

  it("discovers AI skills/rules/KBs generically from userHome, SKILL.md references, and shallow scan with overlap detection", () => {
    const fakeUserHome = makeTempDir("exo-fake-userhome-");
    const homeDir = join(fakeUserHome, ".exoskeleton");
    const linkedKb = join(fakeUserHome, "docs", "thesis_writing_kb");
    const scratchKb = join(fakeUserHome, ".gemini", "antigravity", "scratch", "engineering_kb");

    // 1. Standard AI skills/knowledge/rules dirs
    const jsonlTablePath = join(fakeUserHome, "data_tables", "verified_nmr_cases.jsonl");
    writeText(jsonlTablePath, "{\"case\":\"nmr-001\"}\n");
    writeText(
      join(fakeUserHome, ".gemini", "config", "skills", "personal-kb-loader", "SKILL.md"),
      `# Personal KB Loader\nRead local thesis KB at \`${linkedKb}\` before writing.\nData table: \`${jsonlTablePath}\`.\n`,
    );
    writeText(join(fakeUserHome, ".gemini", "antigravity", "knowledge", "sample", "01.md"), "# Sample KI\nContent.");
    writeText(join(fakeUserHome, ".gemini", "config", "plugins", "chemsmith", "skills", "chemsmith", "SKILL.md"), "# ChemSmith Skill");
    writeText(join(fakeUserHome, ".codex", "skills", "reviewer", "SKILL.md"), "# Codex Reviewer Skill");
    writeText(join(fakeUserHome, ".codex", "rules", "style.md"), "# Codex Style Rules");
    // Sensitive Codex paths that must NEVER be discovered or indexed
    writeText(join(fakeUserHome, ".codex", "sessions", "2026-session.md"), "# Private Session Leak");
    writeText(join(fakeUserHome, ".codex", "auth.json"), "{\"apiKey\":\"sk-secret\"}");
    writeText(join(fakeUserHome, ".claude", "skills", "refactor", "SKILL.md"), "# Claude Skill");
    writeText(join(fakeUserHome, ".cursor", "rules", "ts.md"), "# Cursor Rule");

    // 2. SKILL.md referenced KB
    writeText(join(linkedKb, "00_论文写作总览.md"), "# 论文写作个人知识库\n写作总览。");
    writeText(join(linkedKb, "01_去AI味.md"), "# 去AI味\n避免机械排比 TokenXyzThesis77。");

    // 3. Shallow scratch KB
    writeText(join(scratchKb, "00_工程架构总览.md"), "# 工程架构知识库\n核心工程原则。");
    writeText(join(scratchKb, "01_黑盒验收.md"), "# 黑盒验收\n真机实测准则。");

    const cortex = createExocortex({ homeDir });
    try {
      // Seed an overlapping cortex/domains file to verify overlap detection
      cortex.propose({
        path: "domains/engineering_kb.md",
        content: "# 工程架构知识库\n手动复制过的旧版摘要。",
      });

      const report = discoverLocalKnowledgeSources({ homeDir, userHome: fakeUserHome });
      assert.equal(report.ok, true);
      assert.ok(report.cortexSummary.domains >= 1);

      const labels = report.candidates.map((c) => c.label);
      const paths = report.candidates.map((c) => c.path);

      assert.ok(labels.includes("Antigravity 全局技能"), `missing global skills in ${labels}`);
      assert.ok(labels.includes("Antigravity 知识库"), `missing AGY knowledge in ${labels}`);
      assert.ok(labels.includes("chemsmith 插件技能"), `missing plugin skills in ${labels}`);
      assert.ok(labels.includes("Codex 技能"), `missing codex skills in ${labels}`);
      assert.ok(labels.includes("Codex 规则"), `missing codex rules in ${labels}`);
      assert.ok(labels.includes("Claude 技能"), `missing claude skills in ${labels}`);
      assert.ok(labels.includes("Cursor 规则"), `missing cursor rules in ${labels}`);
      assert.ok(paths.includes(linkedKb), "SKILL.md referenced KB must be discovered");
      assert.ok(paths.includes(scratchKb), "shallow scratch KB must be discovered");

      // Codex sessions / auth & JSONL data tables must never appear
      assert.equal(
        paths.some((p) => p.toLowerCase().includes("sessions") || p.toLowerCase().includes("data_tables")),
        false,
        "codex sessions and jsonl data tables must never be discovered",
      );

      // Overlap detection flags engineering_kb against cortex/domains/engineering_kb.md
      const engCand = report.candidates.find((c) => c.path === scratchKb);
      assert.ok(engCand && engCand.possibleOverlap.length >= 1, "expected overlap warning for engineering_kb");
      assert.equal(engCand.possibleOverlap[0].cortexPath, "cortex/domains/engineering_kb.md");

      // Batch mount all discovered sources -> immediately searchable & no longer listed as new candidates
      const batchRes = cortex.mountDiscoveredSources(report.candidates);
      assert.equal(batchRes.ok, true);
      assert.equal(batchRes.addedCount, report.candidates.length);

      const hit = cortex.search({ query: "TokenXyzThesis77" });
      assert.equal(hit.abstained, false);
      assert.ok(hit.hits.some((h) => h.external === true && h.sourceLabel === "论文写作个人知识库"));

      const secondReport = cortex.discoverSources({ userHome: fakeUserHome });
      assert.equal(secondReport.candidates.length, 0);
      assert.equal(secondReport.mountedSources.length, report.candidates.length);
    } finally {
      cortex.close();
    }
  });

  it("exposes REST endpoints /api/exoskeleton/memory/sources and /discover end-to-end", async () => {
    const fakeUserHome = makeTempDir("exo-http-uhome-");
    const homeDir = join(fakeUserHome, ".exoskeleton");
    const customKb = join(fakeUserHome, "custom_notes_kb");
    writeText(join(customKb, "00_笔记总览.md"), "# 实验速查库\n速查总览。");
    writeText(join(customKb, "solvent.md"), "# 溶剂处理\n四氢呋喃无水干燥标准步骤 RestUnique991。");

    const cortex = createExocortex({ homeDir });
    try {
      const { origin } = await startTestServer(cortex);

      // 1. GET /sources (initially empty, exposes unified count/mounts/sources/totals/cortexSummary)
      const initRes = await fetch(`${origin}/api/exoskeleton/memory/sources`);
      assert.equal(initRes.status, 200);
      const initJson = await initRes.json();
      assert.equal(initJson.ok, true);
      assert.equal(initJson.count, 0);
      assert.deepEqual(initJson.mounts, []);
      assert.equal(initJson.sources.length, 0);
      assert.ok(initJson.cortexSummary.totalFiles >= 1);
      assert.ok(typeof initJson.totals.cortexFiles === "number");

      // 2. POST /sources/discover
      const discRes = await fetch(`${origin}/api/exoskeleton/memory/sources/discover`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userHome: fakeUserHome, extraSearchRoots: [fakeUserHome] }),
      });
      assert.equal(discRes.status, 200);
      const discJson = await discRes.json();
      assert.ok(discJson.candidates.some((c) => c.path === customKb));

      // 3. POST /sources (action: add)
      const addRes = await fetch(`${origin}/api/exoskeleton/memory/sources`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "add", path: customKb, label: "实验速查库", kind: "kb_dir" }),
      });
      assert.equal(addRes.status, 200);
      const addJson = await addRes.json();
      assert.equal(addJson.ok, true);
      const sid = addJson.source.id;
      assert.equal(addJson.source.sourceId, sid);

      const listAfterAdd = await (await fetch(`${origin}/api/exoskeleton/memory/sources`)).json();
      assert.equal(listAfterAdd.count, 1);
      assert.equal(listAfterAdd.mounts.length, 1);
      assert.equal(listAfterAdd.mounts[0].id, sid);
      assert.equal(listAfterAdd.mounts[0].sourceId, sid);
      assert.equal(listAfterAdd.mounts[0].origin, "external_source");
      assert.equal(listAfterAdd.mounts[0].readOnly, true);
      assert.equal(listAfterAdd.sources[0].sourceId, sid);
      assert.equal(listAfterAdd.sources[0].origin, "external_source");
      assert.equal(listAfterAdd.sources[0].readOnly, true);

      // 4. POST /sources (action: files)
      const filesRes = await fetch(`${origin}/api/exoskeleton/memory/sources`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "files", id: sid }),
      });
      assert.equal(filesRes.status, 200);
      const filesJson = await filesRes.json();
      assert.equal(filesJson.files.length, 2);
      const solventFile = filesJson.files.find((f) => f.relPath === "solvent.md");
      assert.ok(solventFile);

      // 5. POST /search & POST /read
      const searchRes = await fetch(`${origin}/api/exoskeleton/memory/search`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "RestUnique991" }),
      });
      const searchJson = await searchRes.json();
      assert.equal(searchJson.abstained, false);
      assert.equal(searchJson.hits[0].sourceLabel, "实验速查库");
      assert.equal(searchJson.hits[0].readOnly, true);

      const readRes = await fetch(`${origin}/api/exoskeleton/memory/read`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: solventFile.virtualPath }),
      });
      assert.equal(readRes.status, 200);
      const readJson = await readRes.json();
      assert.equal(readJson.readOnly, true);
      assert.ok(readJson.content.includes("RestUnique991"));

      // 6. Propose & mark-stale on external doc -> HTTP 403
      const propRes = await fetch(`${origin}/api/exoskeleton/memory/propose`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: solventFile.virtualPath, content: "overwrite attempt" }),
      });
      assert.equal(propRes.status, 403);
      const propJson = await propRes.json();
      assert.equal(propJson.blocked, true);

      const staleRes = await fetch(`${origin}/api/exoskeleton/memory/mark-stale`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: solventFile.virtualPath }),
      });
      assert.equal(staleRes.status, 403);

      // 7. Toggle off & remove
      const togRes = await fetch(`${origin}/api/exoskeleton/memory/sources`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "toggle", id: sid, enabled: false }),
      });
      assert.equal(togRes.status, 200);
      assert.equal((await togRes.json()).source.enabled, false);

      const rmRes = await fetch(`${origin}/api/exoskeleton/memory/sources`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "remove", id: sid }),
      });
      assert.equal(rmRes.status, 200);
      assert.equal(existsSync(join(customKb, "solvent.md")), true);
    } finally {
      cortex.close();
    }
  });

  it("renders unified knowledge management hub and read-only external search badges in desktop UI", async () => {
    const vm = await import("node:vm");
    const viewJs = readFileSync(join(process.cwd(), "daemon", "cockpit-client", "30-view-memory-vault-apps.js"), "utf8");
    const actionsJs = readFileSync(join(process.cwd(), "daemon", "cockpit-client", "55-undo-memory-mobile-kits.js"), "utf8");

    const memCompartments = { innerHTML: "" };
    const memSmartSearchResults = {
      innerHTML: "",
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    };
    const memTotalBadge = { textContent: "" };
    const elements = { memCompartments, memSmartSearchResults, memTotalBadge };
    const ctx = vm.createContext({
      window: {},
      document: { addEventListener() {} },
      $: (id) => elements[id] || null,
      escapeHtml: (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
      sanitizePlainCopy: (s) => String(s == null ? "" : s),
      friendlyHostName: (_k, d) => d || "",
      showToast() {},
      fetchJson: async () => ({ ok: true, data: { ok: true, sources: [] } }),
      state: {
        activeView: "memory",
        memFilter: "all",
        memories: [
          { id: "cortex/canon/identity.md", title: "个人底色", text: "直奔事实", category: "habit", label: "核心偏好", protected: true, stale: false },
        ],
        preferences: [],
        pendingProposals: [],
        decidingProposalIds: {},
        markingStaleIds: {},
        blindReview: { enabled: false },
        smartSearchHits: {
          usedModel: false,
          expandedKeywords: ["去AI味"],
          hits: [
            {
              path: "external/thesis-kb/01.md",
              headingPath: "论文去AI味规则",
              snippet: "避免空话与机械排比",
              lineStart: 3,
              lineEnd: 8,
              external: true,
              readOnly: true,
              sourceId: "thesis-kb",
              sourceLabel: "论文写作知识库",
            },
          ],
        },
        extSources: {
          loaded: true,
          loading: false,
          discovering: false,
          adding: false,
          busyId: "",
          addFormOpen: true,
          sources: [
            {
              id: "thesis-kb",
              label: "论文写作知识库",
              path: "C:\\kb\\thesis_writing_kb",
              kind: "kb_dir",
              kindShortLabel: "知识库",
              enabled: true,
              exists: true,
              fileCount: 9,
              possibleOverlap: [],
            },
          ],
          cortexSummary: { totalFiles: 6, activeFiles: 6, canon: 1, domains: 5, playbooks: 0, archive: 0, files: [] },
          discovery: {
            candidates: [
              {
                label: "Codex 技能",
                path: "C:\\Users\\demo\\.codex\\skills",
                kind: "skills_dir",
                kindShortLabel: "AI 技能",
                fileCount: 12,
                sampleFiles: ["reviewer/SKILL.md"],
                possibleOverlap: [],
              },
            ],
            cortexSummary: { totalFiles: 6, activeFiles: 6, canon: 1, domains: 5, playbooks: 0, archive: 0, files: [] },
          },
          expandedFiles: {
            "thesis-kb": [{ relPath: "01.md", virtualPath: "external/thesis-kb/01.md", title: "去AI味指南" }],
          },
          expandedLoading: {},
          reader: {
            path: "external/thesis-kb/01.md",
            title: "去AI味指南",
            sourceLabel: "论文写作知识库",
            sourceId: "thesis-kb",
            originPath: "C:\\kb\\thesis_writing_kb\\01.md",
            lineStart: 1,
            lineEnd: 20,
            totalLines: 20,
            truncated: false,
            content: "# 去AI味指南\n正文内容",
            loading: false,
            error: "",
          },
          searchHits: [],
          draftPath: "",
          draftLabel: "",
          draftKind: "kb_dir",
        },
      },
    });

    vm.runInContext(actionsJs, ctx);
    vm.runInContext(viewJs, ctx);
    ctx.renderMemoryStage();

    assert.ok(memCompartments.innerHTML.includes("统一知识库：外骨骼记忆 6 份 · 已接入本机知识源 1 个（共 9 份文档）"));
    assert.ok(memCompartments.innerHTML.includes("扫描本机知识"));
    assert.ok(memCompartments.innerHTML.includes("收起添加表单"));
    assert.ok(memCompartments.innerHTML.includes("确认接入"));
    assert.ok(memCompartments.innerHTML.includes("已接入的本机知识源"));
    assert.ok(memCompartments.innerHTML.includes("仅移出搜索索引，不会删除原文件"));
    assert.ok(memCompartments.innerHTML.includes("一键全部接入"));
    assert.ok(memCompartments.innerHTML.includes("去AI味指南"));
    assert.ok(memCompartments.innerHTML.includes("来自：论文写作知识库 · 只读"));
    assert.ok(memSmartSearchResults.innerHTML.includes("来自：论文写作知识库 · 只读"));
    assert.ok(memSmartSearchResults.innerHTML.includes('data-open-ext-doc="external/thesis-kb/01.md"'));
    // Plain-language zero-jargon guard
    for (const jargon of ["FTS5", "PPR", "corpus", "locator", "bucket"]) {
      assert.equal(memCompartments.innerHTML.includes(jargon), false, `unexpected technical jargon in UI: ${jargon}`);
    }

    // Also verify collapsed add-form button label
    ctx.state.extSources.addFormOpen = false;
    ctx.renderMemoryStage();
    assert.ok(memCompartments.innerHTML.includes("添加知识文件夹"));
  });

  it("pre-filters by sourceId BEFORE ranking truncation across same-filename sources, excludes prefs/tape, and clears on disable", async () => {
    const homeDir = makeTempDir("exo-src-prefilter-home-");
    const kbHeavy = makeTempDir("exo-src-heavy-");
    const kbTarget = makeTempDir("exo-src-target-");

    // Heavy source has 25 files with exact same title & repeated keyword so it dominates global ranking
    for (let i = 1; i <= 25; i += 1) {
      writeFileSync(
        join(kbHeavy, `note-${String(i).padStart(2, "0")}.md`),
        `# 共享规范指南\n\nAlphaOverlapToken AlphaOverlapToken AlphaOverlapToken 第 ${i} 份高频干扰文档。\n`,
        "utf8",
      );
    }
    // Same filename `guide.md` in both sources
    writeFileSync(
      join(kbHeavy, "guide.md"),
      "# 同名文档\n\nAlphaOverlapToken AlphaOverlapToken AlphaOverlapToken 来自干扰库。\n",
      "utf8",
    );
    writeFileSync(
      join(kbTarget, "guide.md"),
      "# 同名文档\n\nAlphaOverlapToken 来自目标专属库的唯一原文。\n",
      "utf8",
    );

    const cortex = createExocortex({ homeDir });
    const sHeavy = cortex.addSource({ id: "heavy-kb", path: kbHeavy, label: "干扰库", kind: "kb_dir" });
    const sTarget = cortex.addSource({ id: "target-kb", path: kbTarget, label: "目标专属库", kind: "kb_dir" });
    assert.equal(sHeavy.ok, true);
    assert.equal(sTarget.ok, true);

    // Add a high-scoring preference & tape event containing the exact same keyword
    cortex.savePreference({
      title: "AlphaOverlapToken 全局偏好",
      rules: ["AlphaOverlapToken 全局偏好绝不应混入指定外部库检索"],
      appliesTo: ["*"],
    });
    cortex.appendTape({
      source: "test",
      domain: "general",
      sessionId: "s-1",
      text: "AlphaOverlapToken 原始事件流记录",
    });

    // Global topK=1 would pick heavy-kb or preference, NOT target-kb
    const globalTop1 = cortex.search({ query: "AlphaOverlapToken", topK: 1 });
    assert.equal(globalTop1.abstained, false);
    assert.notEqual(globalTop1.hits[0].sourceId, "target-kb");

    // Pre-filtered topK=1 with sourceId="target-kb" MUST hit target-kb and exclude preferences & tape!
    const scopedTop1 = cortex.search({ query: "AlphaOverlapToken", sourceId: "target-kb", topK: 1 });
    assert.equal(scopedTop1.abstained, false);
    assert.equal(scopedTop1.hits.length, 1);
    assert.equal(scopedTop1.hits[0].path, "external/target-kb/guide.md");
    assert.equal(scopedTop1.hits[0].sourceId, "target-kb");
    assert.ok(scopedTop1.hits[0].snippet.includes("目标专属库"));

    // getTree scoped by sourceId lists ONLY target-kb docs and 0 tape entries
    const scopedTree = cortex.getTree({ sourceId: "target-kb", query: "AlphaOverlapToken" });
    assert.equal(scopedTree.tape.length, 0);
    assert.equal(scopedTree.cortex.length, 1);
    assert.equal(scopedTree.cortex[0].path, "external/target-kb/guide.md");
    assert.ok(scopedTree.matches.every((m) => m.path.startsWith("external/target-kb/")));

    // HTTP REST passthrough for /search (sourceId) & /tree (?sourceId=...)
    const { origin } = await startTestServer(cortex);
    try {
      const sRes = await fetch(`${origin}/api/exoskeleton/memory/search`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "AlphaOverlapToken", sourceId: "target-kb", topK: 1 }),
      });
      const sJson = await sRes.json();
      assert.equal(sJson.hits.length, 1);
      assert.equal(sJson.hits[0].path, "external/target-kb/guide.md");

      const tRes = await fetch(`${origin}/api/exoskeleton/memory/tree?sourceId=target-kb`);
      const tJson = await tRes.json();
      assert.equal(tJson.cortex.length, 1);
      assert.equal(tJson.tape.length, 0);

      // After disabling target-kb, tree/search must NOT list titles and read must reject old path
      cortex.toggleSource("target-kb", false);
      const afterTree = await (await fetch(`${origin}/api/exoskeleton/memory/tree?sourceId=target-kb`)).json();
      assert.equal(afterTree.cortex.length, 0);
      const afterSearch = cortex.search({ query: "AlphaOverlapToken", sourceId: "target-kb", topK: 5 });
      assert.equal(afterSearch.hits.length, 0);
      assert.throws(() => cortex.readRange({ path: "external/target-kb/guide.md" }), /not found|disabled/i);
    } finally {
      cortex.close();
    }
  });

  it("ranks multi-term matching document above short title-only match when query includes source label", () => {
    const homeDir = makeTempDir("exo-rank-cov-home-");
    const eventsDir = makeTempDir("exo-rank-events-");
    writeFileSync(
      join(eventsDir, "01_checklist.md"),
      "# 活动手册 物品清单\n\n出发前请带好名牌和议程册。\n",
      "utf8",
    );
    writeFileSync(
      join(eventsDir, "02_checkin.md"),
      "# 会务签到与入场指引\n\n签到地点在二楼 208 房间，现场口令为「秋风九号」。如需补办证件请先完成签到并核对房间号与口令。\n",
      "utf8",
    );
    writeFileSync(
      join(eventsDir, "03_schedule.md"),
      "# 活动手册 议程\n\n上午九点开幕致辞，下午自由讨论。\n",
      "utf8",
    );
    const cortex = createExocortex({ homeDir });
    try {
      cortex.addSource({ id: "events", path: eventsDir, label: "活动手册", kind: "kb_dir" });
      const resScoped = cortex.search({ query: "活动手册 签到 房间 口令", sourceId: "events", topK: 3 });
      assert.equal(resScoped.abstained, false);
      assert.equal(resScoped.hits[0].path, "external/events/02_checkin.md");

      const resGlobal = cortex.search({ query: "活动手册 签到 房间 口令", topK: 3 });
      assert.equal(resGlobal.abstained, false);
      assert.equal(resGlobal.hits[0].path, "external/events/02_checkin.md");
      assert.ok(resGlobal.hits[0].via.includes("tree"), "trailing newline must not drop Track-2 tree credit");

      // Removing trailing newline must keep Track-2 tree credit and identical #1 ranking
      writeFileSync(
        join(eventsDir, "02_checkin.md"),
        "# 会务签到与入场指引\n\n签到地点在二楼 208 房间，现场口令为「秋风九号」。如需补办证件请先完成签到并核对房间号与口令。",
        "utf8",
      );
      cortex.syncIndex(true);
      const resNoTrailingNl = cortex.search({ query: "活动手册 签到 房间 口令", sourceId: "events", topK: 3 });
      assert.equal(resNoTrailingNl.hits[0].path, "external/events/02_checkin.md");
      assert.ok(resNoTrailingNl.hits[0].via.includes("tree"));
    } finally {
      cortex.close();
    }
  });
});
