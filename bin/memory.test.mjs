import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const cli = fileURLToPath(new URL("./exo.mjs", import.meta.url));
const source = { sourceId: "guides", origin: "external_source" };
const mount = { mountId: "guides", origin: "vault_mount" };
const path = "external/guides/报到 地点.md";
const rpc = (op, data, backend = "cortex") => ({
  jsonrpc: "2.0", id: 1,
  result: { structuredContent: { ok: true, op, backend, data } },
});
let server, home, runtime, reply;
const calls = [];

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "exo cli memory "));
  runtime = join(home, "runtime.json");
  server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.method === "GET" && req.url === "/health") return res.end('{"ok":true}');
    let raw = "";
    req.setEncoding("utf8");
    for await (const chunk of req) raw += chunk;
    calls.push({ method: req.method, path: req.url, body: raw ? JSON.parse(raw) : null });
    res.end(typeof reply === "string" ? reply : JSON.stringify(reply));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  writeFileSync(runtime, JSON.stringify({ origin: "http://127.0.0.1:" + server.address().port }));
});

afterAll(async () => {
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  if (home) rmSync(home, { recursive: true, force: true });
});

function run(args, response, json = true, homeOnly = false) {
  calls.length = 0;
  reply = response;
  const env = { ...process.env, HOME: home, USERPROFILE: home, EXOSKELETON_HOME: home, EXOSKELETON_RUNTIME_FILE: runtime };
  if (homeOnly) delete env.EXOSKELETON_RUNTIME_FILE;
  return new Promise(resolve => {
    execFile(process.execPath, [cli, "memory", ...args, ...(homeOnly ? [] : ["--runtime-file", runtime]), ...(json ? ["--json"] : [])],
      { cwd: home, env, timeout: 8000, windowsHide: true },
      (e, stdout, stderr) => resolve({ code: e ? e.code || 1 : 0, stdout, stderr }));
  });
}

function sent(args) {
  expect(calls).toEqual([{
    method: "POST", path: "/api/exoskeleton/mcp",
    body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "exo_memory", arguments: args } },
  }]);
}

describe("exo memory via a private loopback JSON-RPC fixture", () => {
  it("explains reading by source and line and refuses mutations without a business request", async () => {
    const h = await run(["--help"], {}, false);
    expect(h.code).toBe(0);
    expect(h.stdout).toContain("catalog --source");
    expect(h.stdout).toContain("--line-start");
    expect(calls).toHaveLength(0);
    for (const args of [["mount_source", "--path", "x"], ["sync"], ["search", "问", "--source"], ["catalog", "--source", "a", "--mount", "a"],
      ["read", path, "--line-start", "4", "--line-end", "2"], ["search", "x", "--topK", "NaN"]]) {
      const r = await run(args, {});
      expect(r.code).toBe(1);
      expect(JSON.parse(r.stdout).ok).toBe(false);
      expect(calls).toHaveLength(0);
    }
  }, 20_000);

  it("preserves separate origins on colliding IDs and lists source files with usable read commands", async () => {
    const ext = { ...source, id: "guides", label: "会务", fileCount: 1 };
    const catalog = { sources: [ext], mounts: [ext, { id: "guides", name: "旧指南", origin: "vault_mount" }] };
    const plain = await run(["catalog"], rpc("catalog", catalog), false, true);
    expect(plain.code).toBe(0);
    expect(plain.stdout.match(/--source guides/g)).toHaveLength(1);
    expect(plain.stdout).toContain("--mount guides");
    expect(plain.stdout).toContain("--runtime-file '" + runtime + "'");
    sent({ op: "catalog" });
    const files = { ...source, files: [{ virtualPath: path, relPath: "报到 地点.md", title: "会务" }] };
    for (const op of ["catalog", "sources"]) {
      const out = await run([op, "--source", "guides"], rpc(op, files), false);
      expect(out.code).toBe(0);
      expect(out.stdout).toContain("exo memory read '" + path + "'");
      expect(out.stdout).toContain("--runtime-file '" + runtime + "'");
      sent({ op, ...source });
    }
    const out = await run(["sources"], rpc("sources", { sources: [ext] }));
    expect(JSON.parse(out.stdout).sources).toEqual([ext]);
    sent({ op: "sources" });
  });

  it("preserves unwrapped search and tree JSON, and only accepts confirmed scoped zero hits", async () => {
    const hit = { path, lineStart: 6, lineEnd: 9, snippet: "签到处" };
    const data = { ok: true, count: 1, hits: [hit] };
    const result = await run(["search", "签到", "安排"], rpc("search", data));
    expect(JSON.parse(result.stdout)).toEqual(data);
    sent({ op: "search", query: "签到 安排", topK: 8 });
    const tree = { ok: true, cortex: [{ path }], tape: [], stats: { cortexDocCount: 1 } };
    expect(JSON.parse((await run(["tree"], rpc("tree", tree))).stdout)).toEqual(tree);
    sent({ op: "tree" });
    const zero = { ...source, hits: [], count: 0 };
    const empty = await run(["search", "无匹配", "--source=guides", "--topK", "3"], rpc("search", zero));
    expect(empty.code).toBe(0);
    expect(JSON.parse(empty.stdout)).toEqual(zero);
    sent({ op: "search", ...source, query: "无匹配", topK: 3 });
    const plain = await run(["search", "签到", "--source", "guides"], rpc("search", { ...source, ...data }), false);
    expect(plain.stdout).toContain("exo memory read '" + path + "'");
    expect(plain.stdout).toContain("--line-start 6 --line-end 9");
  });

  it("passes quoted source paths, locations, workspace and old catalog IDs without losing the selection", async () => {
    const doc = { ...source, path, lineStart: 6, lineEnd: 9, content: "签到处在楼下。" };
    const res = await run(["read", path + "#L6-9", "--source", "guides", "--max-chars", "800", "--workspace", home], rpc("read", doc));
    expect(JSON.parse(res.stdout)).toEqual(doc);
    sent({ op: "read", ...source, path, lineStart: 6, lineEnd: 9, maxChars: 800, workspaceDir: home });
    const human = await run(["read", "--source", "guides", "报到 地点.md", "--line-start", "6", "--line-end", "9"], rpc("read", doc), false);
    expect(human.stdout).toContain("第 6–9 行");
    expect(human.stdout).toContain(doc.content);
    sent({ op: "read", ...source, path: "报到 地点.md", lineStart: 6, lineEnd: 9 });
    const old = { ...mount, files: [{ path: "旧文档.md" }] };
    const catalog = await run(["catalog", "--mount", "guides"], rpc("catalog", old, "wb_vault"), false);
    expect(catalog.stdout).toContain("exo memory read 旧文档.md --mount guides");
    sent({ op: "catalog", ...mount });
    const tree = await run(["tree", "--mount", "guides"], rpc("tree", old, "wb_vault"));
    expect(JSON.parse(tree.stdout)).toEqual(old);
    sent({ op: "tree", ...mount });
  });

  it("labels same-title hits from different libraries and pins the source for each read", async () => {
    const hit = { title: "会务签到", snippet: "报到安排", lineStart: 1, lineEnd: 12 };
    const hits = [
      { ...hit, ...source, path, sourceLabel: "活动手册" },
      { ...hit, sourceId: "equipment", sourceLabel: "设备手册", path: "external/equipment/报到 地点.md" },
    ];
    const res = await run(["search", "会务"], rpc("search", { hits }), false);
    expect(res.stdout).toContain("1. 【活动手册】会务签到 报到安排\n   exo memory read '" + path + "' --source guides");
    expect(res.stdout).toContain("2. 【设备手册】会务签到 报到安排\n   exo memory read 'external/equipment/报到 地点.md' --source equipment");
    sent({ op: "search", query: "会务", topK: 8 });
  });

  it("shows the library and line window without describing a trailing newline as a clipped document", async () => {
    const doc = { ...source, sourceLabel: "活动手册", path, lineStart: 1, lineEnd: 12, totalLines: 13,
      truncated: true, content: Array.from({ length: 12 }, (_, i) => "第 " + (i + 1) + " 项").join("\n") };
    const args = ["read", path, "--line-end", "12"];
    const out = await run(args, rpc("read", doc), false);
    expect(out.stdout).toContain("【活动手册】" + path + " · 第 1–12 行，共 13 行");
    expect(out.stdout).not.toContain("截断");
    expect(JSON.parse((await run(args, rpc("read", doc))).stdout)).toEqual(doc);
    const clipped = { ...doc, content: "甲".repeat(200) + "\n…（已按 maxChars=200 截断）" };
    const limited = await run([...args, "--max-chars", "200"], rpc("read", clipped), false);
    expect(limited.stdout).toContain("已按 maxChars=200 截断");
  });

  it("keeps old vault advice character-based and avoids treating journal references as files", async () => {
    const hits = [{ path: "旧文档.md", lineStart: 2, lineEnd: 5 }, { locator: "journal.jsonl:3" }];
    const list = await run(["search", "签到", "--mount", "guides"], rpc("search", { ...mount, hits }, "wb_vault"), false);
    expect(list.stdout).toContain("exo memory read 旧文档.md --mount guides");
    expect(list.stdout).toContain("旧库记录 journal.jsonl:3");
    expect(list.stdout).not.toContain("--line-");
    const doc = { ...mount, path: "旧文档.md", truncated: true, content: "部分内容", totalChars: 5000 };
    const read = await run(["read", "旧文档.md", "--mount", "guides"], rpc("read", doc, "wb_vault"), false);
    expect(read.stdout).toContain("字符上限截断");
    expect(read.stdout).toContain("--max-chars");
    expect(read.stdout).not.toContain("--line-");
  });

  it.each([
    ["JSON-RPC error", { jsonrpc: "2.0", id: 1, error: { code: -32601, message: "旧中枢" } }, "旧中枢"],
    ["MCP failure", { jsonrpc: "2.0", id: 1, result: { isError: true, content: [{ type: "text", text: "源已停用" }] } }, "源已停用"],
    ["backend failure", rpc("search", { ok: false, error: "无法读取" }), "无法读取"],
    ["old core silently ignoring source", rpc("search", { hits: [] }), "未确认指定来源"],
    ["wrong origin", rpc("search", { ...source, origin: "vault_mount", hits: [] }), "未确认指定来源"],
    ["wrong source ID", rpc("search", { ...source, sourceId: "other", hits: [] }), "未确认指定来源"],
    ["no hits array", rpc("search", { ...source }), "结果不完整"],
    ["corrupt response", "not-json", "没有返回"],
  ])("exits nonzero as JSON without retries on %s", async (_, response, message) => {
    const result = await run(["search", "签到", "--source", "guides"], response);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, error: expect.stringContaining(message) });
    sent({ op: "search", ...source, query: "签到", topK: 8 });
  });
});
