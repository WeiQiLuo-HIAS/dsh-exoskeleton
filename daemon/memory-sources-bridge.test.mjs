// Synthetic local data only. Start a private loopback daemon or dispatch its MCP handler in memory.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createExocortex } from "../cortex/store.mjs";
import { mountMcpHttpRoutes } from "./mcp-http-routes.mjs";
import { readJsonBody, sendJson } from "./server-helpers.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

async function isolated(run) {
  const base = await realpath(tmpdir());
  const box = await mkdtemp(join(base, "exo-mcp-sources-"));
  try { await run(box); }
  finally {
    if (dirname(box) === base) await rm(box, { recursive: true, force: true, maxRetries: 4 });
  }
}

async function put(path, text) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, "utf8");
}

function success(result, op, backend = "cortex") {
  assert.ok(!result.isError, result.content?.[0]?.text);
  const sc = result.structuredContent;
  assert.equal(sc.ok, true);
  assert.equal(sc.op, op);
  assert.equal(sc.backend, backend);
  assert.equal(sc.externalizedBlob, undefined);
  return sc.data;
}

function failed(result) {
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.ok, false);
  assert.doesNotMatch(result.content[0].text, /已保存文档|已更新|已归档/);
}

test("隔离中枢的目录、定向检索和行定位区分同名外部源与旧资料库", { timeout: 60000 }, async () => isolated(async box => {
  const homeDir = join(box, "home"), workspaceDir = join(box, "ws");
  const legacy = join(box, "legacy"), first = join(box, "first"), other = join(box, "other");
  const memoryDir = join(homeDir, "workbench-v2", "memory");
  const rel = "chapter/说明.md", path = "external/shared/" + rel;
  const firstText = "# 甲章\nAlphaOriginal933\n新源第三行\n";
  const secondText = "# 乙章\nBetaOriginal933\n另一份第三行\n";
  const oldText = "# 旧版\nVaultOriginal933\n旧库第三行\n";
  const longText = "原件正文".repeat(2500);
  await mkdir(workspaceDir);
  await put(join(memoryDir, "vault-mounts.json"), JSON.stringify({ mounts: [
    { id: "shared", name: "同名手册", dir: legacy, enabled: true },
    { id: "disabled", name: "旧库已停用", dir: join(box, "old-disabled"), enabled: false },
  ] }));
  await put(join(memoryDir, "USER.md"), "仅旧库的内置文档");
  await put(join(first, rel), firstText);
  await put(join(first, "long.markdown"), longText);
  await put(join(other, rel), secondText);
  await put(join(legacy, rel), oldText);
  await put(join(box, "old-disabled", rel), "不可见的旧文档");
  const core = await startExoskeletonDaemon({
    host: "127.0.0.1", port: 0, homeDir, workspaceDir, isolated: true, runtimeFilePath: join(homeDir, "runtime.json"),
    legacyEndpointPath: null, discoveryPort: null, allowLiveHostDiscovery: false, disableHostProcessDiscovery: true,
    findCloudflaredFn: () => null,
  });
  try {
    assert.ok(core.isIsolated && core.liveHostDiscoveryBlocked);
    const post = async (route, body) => {
      const res = await fetch(core.origin + "/api/exoskeleton/" + route, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await res.json();
      assert.equal(res.status, 200, JSON.stringify(data));
      return data;
    };
    let seq = 0;
    const rpc = async (method, params) => {
      const data = await post("mcp", { jsonrpc: "2.0", id: ++seq, method, params });
      assert.equal(data.error, undefined);
      return data.result;
    };
    const call = (op, args = {}) => rpc("tools/call", { name: "exo_memory", arguments: { op, workspaceDir, ...args } });
    const get = async (op, args, backend) => success(await call(op, args), op, backend);
    const source = { sourceId: "shared" }, mount = { mountId: "shared" };
    const scoped = async (op, args = {}, legacy = false) => {
      const scope = legacy ? mount : source;
      const data = await get(op, { ...scope, ...args }, legacy ? "wb_vault" : "cortex");
      assert.equal(data.origin, legacy ? "vault_mount" : "external_source");
      assert.equal(data[legacy ? "mountId" : "sourceId"], "shared");
      return data;
    };
    const { tools } = await rpc("tools/list");
    assert.deepEqual(tools.map(t => t.name), ["exo_memory", "exo_exec", "exo_bus", "exo_organ"]);
    for (const key of ["catalog", "sources"]) assert.ok(tools[0].inputSchema.properties.op.enum.includes(key));
    for (const [id, dir] of [["shared", first], ["other", other]]) {
      const added = await post("memory/sources", { action: "add", id, path: dir, label: "同名手册" });
      assert.equal(added.source.id, id);
    }
    const catalog = await get("catalog");
    assert.equal(catalog.count, catalog.mounts.length);
    assert.deepEqual(catalog.mounts.filter(m => m.id === "shared").map(m => m.origin).sort(), ["external_source", "vault_mount"]);
    assert.ok(catalog.sources.find(s => s.id === "shared").idCollisionWithVault);
    assert.equal(JSON.stringify(catalog).includes(JSON.stringify(box).slice(1, -1)), false);
    const sources = await get("sources");
    assert.equal(sources.count, 2);
    assert.ok(sources.mounts.every(m => m.origin === "external_source"));
    for (const [origin, backend] of [["external_source", "cortex"], ["vault_mount", "wb_vault"]]) {
      const limited = await get("catalog", { origin }, backend);
      assert.equal(limited.origin, origin);
      assert.ok(limited.mounts.length && limited.mounts.every(m => m.origin === origin));
    }
    for (const op of ["catalog", "sources"]) {
      const listing = await scoped(op);
      assert.ok(listing.files.some(f => f.virtualPath === path));
      assert.ok(listing.files.every(f => f.readOnly && f.sourceId === "shared"));
    }
    assert.ok((await scoped("catalog", {}, true)).files.some(f => f.path === rel));
    assert.equal((await scoped("read", { path: rel }, true)).content, oldText);
    assert.equal((await get("read", { mountId: "builtin.memory", path: "USER.md" }, "wb_vault")).content, "仅旧库的内置文档");
    const oldHits = await scoped("search", { query: "VaultOriginal933" }, true);
    assert.ok(oldHits.hits.some(h => h.source === "shared" && h.locator === rel && h.path === rel));
    assert.equal((await scoped("search", { query: "UnknownPhrase984572" }, true)).count, 0);
    for (const range of [{ lineStart: 1 }, { lineEnd: 2 }, { path: rel + "#L2-3" }]) {
      const result = await call("read", { ...mount, path: rel, ...range });
      failed(result);
      assert.match(result.content[0].text, /旧资料库不支持按行读取/);
    }
    const tree = await scoped("tree", { query: "甲章" });
    assert.deepEqual(tree.tape, []);
    assert.ok(tree.cortex.some(d => d.path === path));
    assert.ok([...tree.cortex, ...tree.matches].every(d => d.sourceId === "shared" && !d.originPath));
    const found = await scoped("search", { query: "AlphaOriginal933" });
    const hit = found.hits.find(h => h.path === path);
    assert.ok(hit && hit.locator.startsWith(path + "#L"));
    assert.equal((await scoped("search", { query: "UnknownPhrase984572" })).count, 0);
    assert.ok((await scoped("search", { query: "BetaOriginal933" })).hits.every(h => h.sourceId === "shared"));
    assert.ok((await get("search", { query: "BetaOriginal933" })).hits.some(h => h.sourceId === "other"));
    assert.ok((await get("tree")).cortex.some(d => d.sourceId === "other"));
    const original = await get("read", { path: hit.locator });
    assert.equal(original.sourceId, "shared");
    assert.equal(original.origin, "external_source");
    assert.equal(original.originPath, undefined);
    assert.match(original.content, /AlphaOriginal933/);
    const read = await scoped("read", { path: rel, lineStart: 2, lineEnd: 3 });
    assert.equal(read.content, "AlphaOriginal933\n新源第三行");
    assert.equal((await get("read", { path: path + "#L2-3" })).content, read.content);
    assert.equal((await get("read", { sourceId: "other", path: rel + "#L3-3" })).content, "另一份第三行");
    const blobs = join(homeDir, "tape", "blobs");
    const before = await readdir(blobs);
    const long = await get("read", { path: "external/shared/long.markdown", maxChars: 20000 });
    assert.equal(long.content, longText);
    assert.deepEqual(await readdir(blobs), before);

    for (const args of [
      { ...source }, { ...source, ...mount, path: rel }, { ...source, path: "external/other/" + rel },
      { ...source, path: "../other/" + rel }, { ...source, path: rel, origin: "vault_mount" },
      { ...mount, path }, { mountId: "disabled", path: rel }, { sourceId: "", path: rel },
      { sourceId: "unmounted", path: rel }, { origin: "external_source", path: rel },
    ]) failed(await call("read", args));
    for (const op of ["save", "propose", "mark_stale"]) {
      for (const target of [{ path }, { ...source, path: rel }, { ...mount, path }, { origin: "external_source", path: rel }]) {
        const result = await call(op, { ...target, content: "不应写入", confirmed: true, actor: "human" });
        failed(result);
        assert.equal(result.structuredContent.readOnly, true);
      }
    }
    failed(await call("mark_stale", { cardId: path }));
    assert.equal(await readFile(join(first, rel), "utf8"), firstText);
    assert.equal(await readFile(join(legacy, rel), "utf8"), oldText);
    assert.equal(await readFile(join(other, rel), "utf8"), secondText);
    assert.equal((await get("read")).path, "cortex/00_INDEX.md");

    for (const action of ["toggle", "remove"]) {
      await post("memory/sources", { action, ...source, enabled: false });
      for (const op of ["catalog", "sources", "tree", "search", "read"]) {
        failed(await call(op, { ...source, query: "AlphaOriginal933", ...(op === "read" ? { path: rel } : {}) }));
      }
      const link = await call("read", { path });
      failed(link);
      assert.match(link.content[0].text, action === "toggle" ? /同名手册.*已停用/ : /来源未登记/);
      assert.equal((await scoped("read", { path: rel }, true)).content, oldText);
      assert.ok(!(await get("tree")).cortex.some(d => d.sourceId === "shared"));
      assert.ok(!(await get("search", { query: "AlphaOriginal933" })).hits.some(h => h.sourceId === "shared"));
    }
  } finally { await core.close(); }
}));

function inMemoryMcp(cortex, invokeKernelTool) {
  let handler;
  const mcp = mountMcpHttpRoutes({ register(route) { handler = route.handler; return () => {}; } }, {
    readJsonBody, sendJson, cortex, invokeKernelTool,
  });
  const call = async args => {
    let reply;
    const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "exo_memory", arguments: args } };
    await handler({ method: "POST", body }, { setHeader() {}, end(raw) { reply = JSON.parse(raw); } });
    return reply.result;
  };
  return { mcp, call };
}

test("旧资料库不可用时新源目录可用，明确指定旧库不能回落", async () => isolated(async box => {
  const cortex = createExocortex({ homeDir: join(box, "home") });
  const { mcp, call } = inMemoryMcp(cortex, async () => { throw new Error("旧库不可用"); });
  try {
    await put(join(box, "manual", "README.md"), "# 独立手册");
    cortex.addSource({ id: "manual", path: join(box, "manual") });
    const catalog = success(await call({ op: "catalog" }), "catalog");
    assert.equal(catalog.vaultUnavailable, true);
    assert.deepEqual(catalog.mounts.map(m => m.sourceId), ["manual"]);
    failed(await call({ op: "catalog", mountId: "manual" }));
    const files = success(await call({ op: "catalog", sourceId: "manual" }), "catalog");
    assert.equal(files.files[0].virtualPath, "external/manual/README.md");
  } finally { mcp.dispose(); cortex.close(); }
}));

test("旧引擎漏筛不能伪装为没有命中，保存偏好的 origin 与资料库无关", async () => {
  const wrong = { sourceId: "other", path: "external/other/doc.md", snippet: "错库内容" };
  const { mcp, call } = inMemoryMcp({
    listSources: () => ({ sources: [{ id: "chosen", enabled: true }] }),
    search: () => ({ hits: [wrong] }),
    getTree: () => ({ cortex: [], matches: [wrong] }),
    savePreference: args => ({ ok: true, id: args.origin, preference: { title: "原有功能" } }),
  }, async (_, args) => args.action === "catalog"
    ? { mounts: [{ id: "chosen" }] }
    : { hits: [{ source: "other", locator: "doc.md", snippet: "错库内容" }] });
  try {
    for (const req of [{ op: "tree", sourceId: "chosen" }, { op: "search", sourceId: "chosen" },
      { op: "search", mountId: "chosen" }]) {
      const result = await call({ ...req, query: "总览" });
      failed(result);
      assert.doesNotMatch(JSON.stringify(result), /错库内容/);
    }
    const preference = await call({ op: "save_preference", origin: "meeting" });
    assert.equal(preference.structuredContent.id, "meeting");
  } finally { mcp.dispose(); }
});
