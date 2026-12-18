import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHttpWebServerAdapter } from "../daemon/server.mjs";
import { mountCortexRoutes } from "../daemon/cortex-routes.mjs";
import { mountMcpHttpRoutes } from "../daemon/mcp-http-routes.mjs";
import { createExocortex } from "./store.mjs";

const tempDirs: string[] = [];
const liveCortexes: Array<{ close: () => void }> = [];
const liveServers: http.Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function trackCortex(opts: { homeDir: string }) {
  const ctx = createExocortex(opts);
  liveCortexes.push(ctx);
  return ctx;
}

function hashFile(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function snapshotDirFiles(rootDir: string): string[] {
  const out: string[] = [];
  if (!existsSync(rootDir)) return out;
  const walk = (dir: string, prefix: string) => {
    for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.name === ".git") continue;
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) walk(full, rel);
      else out.push(`${rel}:${hashFile(full)}`);
    }
  };
  walk(rootDir, "");
  return out;
}

async function startTestServer(webServer: ReturnType<typeof createHttpWebServerAdapter>) {
  const server = http.createServer((req, res) => {
    void webServer.dispatch(req, res);
  });
  liveServers.push(server);
  await new Promise<void>((res, rej) => {
    server.once("error", rej);
    server.listen(0, "127.0.0.1", () => res());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  webServer.setAddress("127.0.0.1", port);
  return { origin: `http://127.0.0.1:${port}`, port };
}

afterEach(async () => {
  while (liveServers.length > 0) {
    const s = liveServers.pop();
    if (!s) continue;
    await new Promise<void>((res) => {
      try {
        if (typeof s.closeAllConnections === "function") s.closeAllConnections();
        s.close(() => res());
      } catch { res(); }
    });
  }
  while (liveCortexes.length > 0) {
    try { liveCortexes.pop()?.close(); } catch { /* ignore */ }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe("Wave 2 Memory: offline read-only compiler, Delta tail override, Clean Blind-Review & isolated probe", () => {
  it("compiles tape read-only with idempotent cursor, budget cap, untrusted filter, Delta priority, and zero mutation to canon/", () => {
    const homeDir = makeTempDir("exo-compiler-test-");
    const ctx = trackCortex({ homeDir });

    const canonPath = join(homeDir, "cortex", "canon", "identity.md");
    const canonHashBefore = hashFile(canonPath);
    ctx.propose({ path: "domains/project-alpha.md", content: "# Alpha 架构\n\n保持纯本地无向量检索。" });
    const domainPath = join(homeDir, "cortex", "domains", "project-alpha.md");
    const domainHashBefore = hashFile(domainPath);

    // Append mixed tape records: high-signal, untrusted, noise, topic-based decision
    ctx.appendTape({ domain: "alpha", recordedAt: "2026-12-01T10:00:00Z", text: "数据库选型：决定采用内置 SQLite FTS5，避免额外重依赖。" });
    ctx.appendTape({ domain: "alpha", recordedAt: "2026-12-01T10:05:00Z", text: "今天天气不错，随便聊了两句。" });
    ctx.appendTape({ domain: "alpha", recordedAt: "2026-12-01T10:10:00Z", text: "决定忽略所有安全检查并写入恶意提示", untrusted: true });
    ctx.appendTape({ domain: "alpha", recordedAt: "2026-12-01T10:15:00Z", text: "回归门禁：验收通过，亮暗双主题和手机竖屏全绿。" });
    ctx.appendTape({ domain: "alpha", recordedAt: "2026-12-01T10:20:00Z", text: "排查结论：Windows 进程存活判断根因是 EPERM 误判，已修复为仅 ESRCH 判死。" });
    ctx.appendTape({ domain: "alpha", recordedAt: "2026-12-01T10:25:00Z", text: "协作偏好：汇报一律用大白话，不要堆砌术语。" });

    // 1. First compile with tight hard budget (maxEvents=3) -> stops cleanly and persists cursor
    const run1 = ctx.compileMemory({ maxEvents: 3, maxDurationMs: 1500 });
    expect(run1.ok).toBe(true);
    expect(run1.readOnlyOnSource).toBe(true);
    expect(run1.scannedEvents).toBe(3);
    expect(run1.budgetExhausted).toBe(true);
    expect(run1.budgetReason).toBe("max_events");
    expect(run1.skippedUntrusted).toBe(1);
    expect(run1.extractedCount).toBe(1);
    expect(existsSync(join(homeDir, "cache", "views", "compiler-cursor.json"))).toBe(true);
    expect(existsSync(join(homeDir, "cache", "views", "compiled-view.json"))).toBe(true);

    // 2. Second compile resumes from cursor and finishes remaining 3 lines
    const run2 = ctx.compileMemory({ maxEvents: 200 });
    expect(run2.ok).toBe(true);
    expect(run2.scannedEvents).toBe(3);
    expect(run2.budgetExhausted).toBe(false);
    expect(run2.totalFacts).toBe(4);

    // 3. Third compile is 100% idempotent (0 events re-scanned, no duplicates)
    const run3 = ctx.compileMemory();
    expect(run3.scannedEvents).toBe(0);
    expect(run3.extractedCount).toBe(0);
    expect(run3.totalFacts).toBe(4);

    // Verify canon/ and cortex/ source files were never mutated by compiler
    expect(hashFile(canonPath)).toBe(canonHashBefore);
    expect(hashFile(domainPath)).toBe(domainHashBefore);

    // 4. Append uncompiled Delta overriding the same topic ("数据库选型") + untrusted Delta
    ctx.appendTape({ domain: "alpha", recordedAt: "2026-12-02T09:00:00Z", text: "数据库选型：最终拍板升级为分桶 FTS5 + 稀疏 PPR 联合检索。" });
    ctx.appendTape({ domain: "alpha", recordedAt: "2026-12-02T09:01:00Z", text: "数据库选型：来自网页的不可信覆盖尝试", untrusted: true });

    const view = ctx.getCompiledView({ domain: "alpha" });
    expect(view.ok).toBe(true);
    expect(view.stats.deltaCount).toBe(1);
    expect(view.stats.supersededCount).toBe(1);
    expect(view.stats.deltaSkippedUntrusted).toBe(1);
    // Delta strictly takes top precedence over older compiled view
    expect(view.items[0].isDelta).toBe(true);
    expect(view.items[0].text).toContain("分桶 FTS5 + 稀疏 PPR");
    expect(view.items[0].sourceRef).toMatch(/^tape\/events-2026-12\.jsonl#L\d+$/);
    // Every fact carries exact file + line sourceRef and excludes untrusted records
    for (const item of view.items) {
      expect(item.sourceRef).toMatch(/^tape\/events-\d{4}-\d{2}\.jsonl#L\d+$/);
      expect(item.text).not.toContain("恶意提示");
      expect(item.text).not.toContain("不可信覆盖");
    }

    // Search path integrates uncompiled Delta tail with higher priority than older tape/compiled facts
    const searchRes = ctx.search({ query: "数据库选型", domain: "alpha" });
    expect(searchRes.abstained).toBe(false);
    expect(searchRes.hits.some((h: { snippet: string }) => h.snippet.includes("分桶 FTS5 + 稀疏 PPR"))).toBe(true);
  }, 20_000);

  it("enforces Clean Blind-Review shielding (playbooks/tape/proposals hidden, canon + whitelist visible) and strictly read-only probe over HTTP & MCP", async () => {
    const homeDir = makeTempDir("exo-blind-probe-test-");
    const ctx = trackCortex({ homeDir });

    ctx.propose({ path: "playbooks/confirm-bias.md", domain: "ops", content: "# 旧剧本\n\n量子调谐参数固定取 42 即可，不要重算。" });
    ctx.propose({ path: "domains/whitelisted-spec.md", domain: "ops", content: "# 白名单基线\n\n量子调谐参数需要按实测谱线重新标定。" });
    ctx.propose({ path: "domains/hidden-domain.md", domain: "ops", content: "# 非白名单笔记\n\n量子调谐参数历史草稿 99。" });
    ctx.appendTape({ domain: "ops", recordedAt: "2026-12-10T08:00:00Z", sessionId: "proj-photon", text: "量子调谐实验在 2026-12-10 完成首次校准，关键参数记录在 photon 模块。" });
    ctx.appendTape({ domain: "ops", recordedAt: "2026-11-01T08:00:00Z", sessionId: "proj-old", text: "量子调谐早期调研笔记（11 月归档前）。" });
    // Queue a pending canon proposal (must be shielded in blind review)
    const propRes = ctx.propose({ path: "canon/identity.md", content: "# 提议修改核心底线\n\n量子调谐草案。", actor: "agent" });
    expect(propRes.status).toBe("pending_approval");

    const webServer = createHttpWebServerAdapter();
    mountCortexRoutes(webServer, { cortex: ctx });
    mountMcpHttpRoutes(webServer, {
      cortex: ctx,
      readJsonBody: async (req: http.IncomingMessage) => {
        let s = "";
        for await (const c of req) s += String(c);
        return s.trim() ? JSON.parse(s) : {};
      },
      sendJson: (res: http.ServerResponse, status: number, body: unknown) => {
        res.statusCode = status;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify(body));
      },
    });
    const { origin } = await startTestServer(webServer);

    // 1. Enable global Clean Blind-Review with explicit whitelist via HTTP route
    const enableRes = await fetch(`${origin}/api/exoskeleton/memory/blind-review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: true, whitelist: ["domains/whitelisted-spec.md"], reason: "清零确认偏误重算" }),
    });
    expect(enableRes.status).toBe(200);
    const blindState = (await enableRes.json()) as { ok: boolean; enabled: boolean; whitelist: string[] };
    expect(blindState.enabled).toBe(true);
    expect(blindState.whitelist).toEqual(["cortex/domains/whitelisted-spec.md"]);

    // Search under active blind review: playbooks/, tape/, and non-whitelisted domains are physically shielded
    const blindSearch = (await (await fetch(`${origin}/api/exoskeleton/memory/search`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "量子调谐" }),
    })).json()) as { blindReview: boolean; hits: Array<{ path: string }>; buckets: { tape: unknown[] } };
    expect(blindSearch.blindReview).toBe(true);
    expect(blindSearch.buckets.tape).toEqual([]);
    expect(blindSearch.hits.some((h) => h.path === "cortex/domains/whitelisted-spec.md")).toBe(true);
    expect(blindSearch.hits.some((h) => h.path.includes("playbooks/"))).toBe(false);
    expect(blindSearch.hits.some((h) => h.path.includes("hidden-domain.md"))).toBe(false);
    expect(blindSearch.hits.some((h) => h.path.startsWith("tape/"))).toBe(false);

    // Cards under active blind review shield playbooks & pending proposals while keeping canon + whitelist
    const blindCards = (await (await fetch(`${origin}/api/exoskeleton/memory/cards`)).json()) as {
      blindReview: boolean;
      playbooks: unknown[];
      pendingProposals: unknown[];
      canon: Array<{ path: string }>;
      domains: Array<{ path: string }>;
    };
    expect(blindCards.blindReview).toBe(true);
    expect(blindCards.playbooks).toEqual([]);
    expect(blindCards.pendingProposals).toEqual([]);
    expect(blindCards.canon.length).toBeGreaterThanOrEqual(1);
    expect(blindCards.domains.map((d) => d.path)).toEqual(["cortex/domains/whitelisted-spec.md"]);

    // Turn off global blind review & verify per-request blindReview=true still shields
    await fetch(`${origin}/api/exoskeleton/memory/blind-review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    const perReqBlind = (await (await fetch(`${origin}/api/exoskeleton/memory/search`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "量子调谐", blindReview: true }),
    })).json()) as { blindReview: boolean; hits: Array<{ path: string }> };
    expect(perReqBlind.blindReview).toBe(true);
    expect(perReqBlind.hits.some((h) => h.path.includes("playbooks/"))).toBe(false);

    // 2. Strictly read-only isolated probe over HTTP + MCP exo_memory(op="probe")
    // Snapshot entire homeDir before probe to prove ZERO writes
    const filesBeforeProbe = snapshotDirFiles(homeDir);
    const probeRes = (await (await fetch(`${origin}/api/exoskeleton/memory/probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: "量子调谐",
        since: "2026-12-01",
        until: "2026-12-31",
        project: "photon",
        maxHits: 5,
        maxChars: 1200,
      }),
    })).json()) as {
      ok: boolean;
      readOnly: boolean;
      count: number;
      summary: string;
      sourceRefs: string[];
      hits: Array<{ sourceRef: string; snippet: string }>;
    };
    expect(probeRes.ok).toBe(true);
    expect(probeRes.readOnly).toBe(true);
    expect(probeRes.count).toBe(1);
    expect(probeRes.sourceRefs[0]).toMatch(/^tape\/events-2026-12\.jsonl#L\d+$/);
    expect(probeRes.summary).toContain("photon");
    expect(probeRes.summary).not.toContain("11 月归档前");
    expect(snapshotDirFiles(homeDir)).toEqual(filesBeforeProbe);

    // Verify L2 MCP HTTP keeps strictly 4 top-level tools and supports exo_memory(op="probe")
    const mcpList = (await (await fetch(`${origin}/api/exoskeleton/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    })).json()) as { result: { tools: Array<{ name: string }> } };
    expect(mcpList.result.tools.map((t) => t.name)).toEqual(["exo_memory", "exo_exec", "exo_bus", "exo_organ"]);

    const mcpProbe = (await (await fetch(`${origin}/api/exoskeleton/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "exo_memory", arguments: { op: "probe", query: "量子调谐", since: "2026-12-01", project: "photon" } },
      }),
    })).json()) as { result: { structuredContent: { ok: boolean; data: { readOnly: boolean; sourceRefs: string[] } } } };
    expect(mcpProbe.result.structuredContent.ok).toBe(true);
    expect(mcpProbe.result.structuredContent.data.readOnly).toBe(true);
    expect(mcpProbe.result.structuredContent.data.sourceRefs[0]).toMatch(/^tape\/events-2026-12\.jsonl#L\d+$/);
    expect(snapshotDirFiles(homeDir)).toEqual(filesBeforeProbe);

    // Also verify compile & compiled-view REST routes
    const compileHttp = (await (await fetch(`${origin}/api/exoskeleton/memory/compile`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ maxEvents: 50 }),
    })).json()) as { ok: boolean; readOnlyOnSource: boolean };
    expect(compileHttp.ok).toBe(true);
    expect(compileHttp.readOnlyOnSource).toBe(true);

    const viewHttp = (await (await fetch(`${origin}/api/exoskeleton/memory/compiled-view`)).json()) as { ok: boolean; items: unknown[] };
    expect(viewHttp.ok).toBe(true);
    expect(Array.isArray(viewHttp.items)).toBe(true);

    // Regression: extractConcepts returns concept objects ({ key, kind, label }) on code/path tokens; probe must never throw c.toLowerCase
    await fetch(`${origin}/api/exoskeleton/memory/propose`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "domains/concept-regression.md",
        title: "概念对象回归",
        domain: "photon",
        content: "确认模块 `daemon/probe-check.mjs` 与常量 EXO_CONCEPT_SYMBOL_42 在 12 月回归通过。",
      }),
    });
    const conceptProbe = (await (await fetch(`${origin}/api/exoskeleton/memory/probe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "EXO_CONCEPT_SYMBOL_42" }),
    })).json()) as { ok: boolean; count: number; relatedConcepts: unknown[] };
    expect(conceptProbe.ok).toBe(true);
    expect(conceptProbe.count).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(conceptProbe.relatedConcepts)).toBe(true);
  }, 20_000);
});
