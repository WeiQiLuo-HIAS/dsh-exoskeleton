// One implementation of each ordinary request, exercised via three public MCP clients.
// Each case gets a fresh daemon, profile and non-project desktop. No live host or relay.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { startExoskeletonDaemon } from "../../daemon/server.mjs";
import { testHostEnv } from "../../scripts/test-support/host-env.mjs";
import { openClient } from "../../shells/codex/client.mjs";
import { startBorrowBridge } from "../../shells/examples/borrow-bridge-template.mjs";

const { test, before, after, beforeAll, afterAll } = process.env.VITEST ? await import("vitest") : await import("node:test");
const questions = [
  "记住以后写报告别用感叹号，也别用英文缩写",
  "改我桌面上这份报告前先帮我留个底，万一改乱了能退回去",
  "把你刚做好的这份网页/效果图推到外骨骼预览里给我看一眼",
  "去咱们这个项目的群里汇报一下进度，顺便叫上 Codex 来看一眼",
  "把咱们刚才聊的那几句拉给 Codex 一起讨论一下",
  "我刚才在聊天里已经换方案了，把任务面板上那个旧工单和旧草稿清一下",
  "帮我看看外骨骼里有哪些能用的工具/能力，或者借个其他软件帮我干活",
];
// Questions 4 and 5 need separate tests of recipient identity and sharing scope.
const source = path => fileURLToPath(new URL("../../" + path, import.meta.url));
const temp = await realpath(tmpdir());
let suite, distDir;
const json = async path => JSON.parse(await readFile(path, "utf8"));

(beforeAll ?? before)(async () => {
  suite = await mkdtemp(join(temp, "exo-everyday-"));
  distDir = join(suite, "dist");
  await build({ entryPoints: [source("core/entry.ts")], bundle: true, platform: "node", format: "esm",
    target: "node24", external: ["node:*"], outfile: join(distDir, "kernel.mjs") });
}, 30000);
(afterAll ?? after)(async () => {
  if (suite && dirname(suite) === temp) await rm(suite, { recursive: true, force: true, maxRetries: 5 });
});

function httpClient(origin) {
  let id = 0;
  const rpc = async (method, params) => {
    const response = await fetch(origin + "/api/exoskeleton/mcp", {
      method: "POST", headers: { "content-type": "application/json" }, redirect: "error",
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    assert.equal(response.status, 200);
    const { result, error } = await response.json();
    assert.ok(result && !result.isError, error?.message ?? result?.content?.[0]?.text);
    return result;
  };
  const invoke = async (name, args) => (await rpc("tools/call", { name, arguments: args })).structuredContent;
  return { rpc, invoke };
}

// A successful raw tools/call is not sufficient if a standards-based client
// would reject the short form based on the preceding tools/list response.
function checkDeclaration(host, tools, name, args) {
  const schema = tools.find(tool => tool.name === name)?.inputSchema;
  const prefix = host + " " + name;
  assert.ok(schema, prefix + " 缺少输入声明");
  for (const key of schema.required ?? []) {
    assert.ok(Object.hasOwn(args, key), prefix + " 仍要求 " + key);
  }
  for (const [key, value] of Object.entries(args)) {
    const field = schema.properties?.[key];
    assert.ok(field, prefix + " 未声明 " + key);
    if (field.enum) assert.ok(field.enum.includes(value), prefix + " 未列出 " + key + "=" + value);
    if (field.const !== undefined) assert.equal(value, field.const);
  }
}

async function exercise(host, check) {
  const root = await mkdtemp(join(suite, "case-"));
  const home = join(root, "home"), ws = join(root, "项目"), desktop = join(root, "临时桌面");
  await Promise.all([home, ws, desktop].map(path => mkdir(path)));
  // The local snapshot store reads process.env even in an isolated daemon.
  const scoped = { EXOSKELETON_HOME: home, EXOSKELETON_WORKSPACE: ws,
    EXOSKELETON_SNAPSHOT_DIR: join(home, "local-snapshots"), EXOSKELETON_RUNTIME_FILE: join(home, "runtime.json") };
  const previous = Object.keys(scoped).map(k => [k, process.env[k]]);
  const profile = testHostEnv(home, scoped);
  const session = randomUUID();
  let client, core;
  const launch = async () => {
    core = await startExoskeletonDaemon({
      host: "127.0.0.1", port: 0, distDir, isolated: true,
      homeDir: home, runtimeFilePath: profile.EXOSKELETON_RUNTIME_FILE,
      workspaceDir: ws, legacyEndpointPath: null, discoveryPort: null,
      disableHostProcessDiscovery: true, allowLiveHostDiscovery: false, findCloudflaredFn: () => null,
    });
    assert.ok(core.isIsolated && core.liveHostDiscoveryBlocked);
    const origin = core.origin;
    assert.equal(new URL(origin).hostname, "127.0.0.1");
    const http = httpClient(origin);
    if (host === "Codex") {
      client = await openClient({ cwd: root, env: { ...profile, CODEX_THREAD_ID: session } });
    } else if (host === "反重力") {
      client = await openClient({ cwd: root, args: [source("shells/antigravity/server/mcp-server.mjs")],
        env: { ...profile, ANTIGRAVITY_CONVERSATION_ID: session } });
    }
    return http;
  };
  try {
    Object.assign(process.env, scoped);
    let http=await launch();
    const origin=core.origin;
    const tools = client?.tools ?? (await http.rpc("tools/list", {})).tools;
    const issued = new Set();
    const invoke = async (name, args) => {
      checkDeclaration(host, tools, name, args);
      const result = await (client ?? http).invoke(name, args);
      assert.ok(result && result.ok !== false, result?.error);
      const action = args.action ?? args.undoOp ?? args.previewOp ?? args.op;
      if (host === "Codex" && ["save_preference", "snapshot", "revert", "register", "retire", "discard_draft"].includes(action)) {
        assert.ok(result.requestId && !issued.has(result.requestId), "独立保存应返回自己的请求号");
        issued.add(result.requestId);
      }
      return result;
    };
    // A new process has no in-memory result cache. Use the original number
    // and session after both the temporary client and daemon have exited.
    const retry = async (name, args) => {
      assert.ok(args.requestId, host + " 未返回原请求编号");
      await client?.close();
      client=undefined;
      await core.close();
      core=undefined;
      http=await launch();
      return (client ?? http).invoke(name, args);
    };
    await check({ invoke, http: http.invoke, ws, home, desktop, origin, apiBase: core.apiBase, retry });
  } finally {
    try {
      try { await client?.close(); } finally { await core?.close(); }
    } finally {
      for (const [key, value] of previous) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }
}

async function rememberStyle({ invoke, home }) {
  const rule = "以后写报告别用感叹号，也别用英文缩写";
  const save = () => invoke("exo_memory", { op: "save_preference", rule });
  const saved = await save();
  assert.match(saved.id, /^[\w-]+$/);
  assert.deepEqual(saved.preference.rules, [rule]);
  assert.equal(saved.preference.active, true);
  const repeated = await save();
  assert.equal(repeated.id, saved.id);
  assert.equal(repeated.deduplicated, true);
  const list = await invoke("exo_memory", { op: "list_preferences" });
  assert.deepEqual(list.preferences.map(p => p.id), [saved.id]);
  const stored = await json(join(home, "cortex", "preferences", saved.id + ".json"));
  assert.deepEqual(stored.rules, [rule]);
  assert.equal(stored.active, true);
}

async function backupReport({ invoke, desktop, ws, home, retry }) {
  const name = "阶段报告.md", filePath = join(desktop, name);
  const original = Buffer.from("\ufeff# 原稿\r\n请保留这行。\r\n");
  const other = join(desktop, "旁稿.md"), decoy = join(ws, name);
  await writeFile(filePath, original);
  await writeFile(other, "旁稿");
  await writeFile(decoy, "项目里的同名文件");
  const { snapshot } = await invoke("exo_exec", { op: "undo", undoOp: "snapshot", filePath });
  assert.equal(snapshot.workspaceDir, desktop);
  assert.ok(snapshot.snapshotId);
  assert.deepEqual(snapshot.files.map(f => f.relPath), [name]);
  assert.equal(snapshot.files[0].sha256, createHash("sha256").update(original).digest("hex"));
  assert.equal((await readdir(join(home, "local-snapshots"))).length, 1);
  const listed = await invoke("exo_exec", { op: "undo", undoOp: "list", filePath });
  assert.equal(listed.workspaceDir, desktop);
  assert.deepEqual(listed.snapshots.map(s => s.snapshotId), [snapshot.snapshotId]);
  await writeFile(filePath, "改乱了");
  await writeFile(other, "旁稿的独立修改");
  const revert = snapshotId => invoke("exo_exec", { op: "undo", undoOp: "revert", filePath, snapshotId });
  const restored = await revert(snapshot.snapshotId);
  assert.equal(restored.restoredSnapshotId, snapshot.snapshotId);
  assert.deepEqual(await readFile(filePath), original);
  assert.ok(restored.safetySnapshotId);
  if (retry) {
    await writeFile(filePath, "还原后人又补了一段");
    const receipt = await retry("exo_exec", { op: "undo", undoOp: "revert", filePath,
      snapshotId: snapshot.snapshotId, requestId: restored.requestId });
    assert.equal(await readFile(filePath, "utf8"), "还原后人又补了一段");
    assert.equal(receipt.replay, true);
    assert.equal(receipt.safetySnapshotId, restored.safetySnapshotId);
  }
  await revert(restored.safetySnapshotId);
  assert.equal(await readFile(filePath, "utf8"), "改乱了");
  assert.equal(await readFile(other, "utf8"), "旁稿的独立修改");
  assert.equal(await readFile(decoy, "utf8"), "项目里的同名文件");
  assert.deepEqual((await readdir(desktop)).sort(), [name, "旁稿.md"].sort());
}

async function previewPage({ invoke, origin, ws }) {
  const filePath = "效果图.html", label = "报告封面效果";
  const html = '<!doctype html><meta charset="utf-8"><h1>报告封面 ' + randomUUID() + "</h1>";
  await writeFile(join(ws, filePath), html);
  const saved = await invoke("exo_exec", { op: "preview", previewOp: "register", workspaceDir: ws, filePath, kind: "html", label });
  const { versionId, previewUrl } = saved.data;
  assert.ok(versionId && previewUrl);
  assert.ok(saved.data.autoSwitched && saved.data.currentVersionId === versionId);
  const url = new URL(previewUrl);
  assert.equal(url.origin, origin);
  assert.equal(url.searchParams.get("workspaceDir"), ws);
  assert.equal(url.searchParams.get("versionId"), versionId);
  const response = await fetch(url, { redirect: "error" });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/i);
  assert.equal(await response.text(), html);
  const { previews } = await invoke("exo_exec", { op: "preview", previewOp: "list", workspaceDir: ws });
  const versions = previews.versions ?? previews.items;
  assert.deepEqual(versions.map(v => [v.versionId, v.label, v.filePath]), [[versionId, label, filePath]]);
  assert.equal(await readFile(join(ws, filePath), "utf8"), html);

  // The gallery has no separate primary path. Check both original image
  // contents as well as the current version after switching away from HTML.
  const pixels = [
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  ].map(text => Buffer.from(text, "base64"));
  await Promise.all(pixels.map((bytes, i) => writeFile(join(ws, i + ".png"), bytes)));
  const items = [{ path: join(ws, "0.png"), label: "甲" }, { path: "1.png", label: "乙" }];
  const gallery = await invoke("exo_exec", { op: "preview", previewOp: "register", workspaceDir: ws, items, label: "两张效果图" });
  const id = gallery.data.versionId;
  assert.ok(id && id !== versionId && gallery.data.autoSwitched);
  assert.equal(gallery.data.currentVersionId, id);
  const updated = await invoke("exo_exec", { op: "preview", previewOp: "list", workspaceDir: ws });
  assert.equal(updated.previews.currentVersionId, id);
  const itemUrl = new URL(gallery.data.previewUrl);
  assert.equal(itemUrl.origin, origin);
  assert.equal(itemUrl.searchParams.get("versionId"), id);
  for (const [i, bytes] of pixels.entries()) {
    itemUrl.searchParams.set("item", String(i));
    const image = await fetch(itemUrl, { redirect: "error" });
    assert.equal(image.status, 200);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), bytes);
  }
}

async function clearOldPlan({ invoke, http, ws, retry }) {
  // Seed two similar tasks through the public kernel interface. The client
  // under test must find its targets from the visible board and draft list.
  const organ = caller => async (organId, action, fields = {}) => {
    const result = await caller("exo_organ", { organId, action, workspaceDir: ws, ...fields });
    assert.equal(result.workspaceDir, ws);
    return result.data;
  };
  const seed = organ(http), act = organ(invoke);
  const board = join(ws, ".workbench"), tickets = join(board, "tickets");
  const draftLog = join(board, "timeline.jsonl");
  for (const name of ["旧方案", "新方案"]) {
    await seed("wb_ticket", "quick", { title: "报告封面" + name, goal: "实现" + name });
    await seed("wb_plan", "draft", { topic: "报告封面", summary: "讨论" + name });
  }
  const list = () => act("wb_ticket", "list"), toc = () => act("wb_plan", "toc");
  const { columns } = await list(), { drafts } = await toc();
  assert.equal(columns.backlog.length, 2);
  assert.equal(drafts.length, 2);
  const ticketId = columns.backlog.find(t => t.title === "报告封面旧方案").ticketId;
  const keptId = columns.backlog.find(t => t.title === "报告封面新方案").ticketId;
  const draftId = drafts.find(d => d.summary === "讨论旧方案").id;
  const keptDraft = drafts.find(d => d.summary === "讨论新方案").id;
  assert.ok(ticketId && draftId && keptId && keptDraft);
  const packet = (column, id) => readFile(join(tickets, column, id, "ticket.md"));
  const original = await packet("backlog", ticketId), kept = await packet("backlog", keptId);
  const history = await readFile(draftLog, "utf8");
  const retired = await act("wb_ticket", "retire", { ticketId });
  assert.deepEqual(retired.retired, [ticketId]);
  assert.equal((await toc()).draftCount, 2);
  const decision = await act("wb_plan", "discard_draft", { draftId });
  assert.ok(decision.discarded && decision.draftId === draftId);
  const current = await list();
  assert.equal(current.archivedCount, 1);
  assert.deepEqual(Object.values(current.columns).flat().map(t => t.ticketId), [keptId]);
  assert.deepEqual((await toc()).drafts.map(d => d.id), [keptDraft]);
  assert.deepEqual(await packet("archived", ticketId), original);
  assert.deepEqual(await packet("backlog", keptId), kept);
  assert.equal((await json(join(tickets, "archived", ticketId, "meta.json"))).retiredFrom, "backlog");
  const log = await readFile(draftLog, "utf8");
  assert.ok(log.startsWith(history));
  const events = log.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.ok(events.some(e => e.kind === "draft" && e.id === draftId && e.summary === "讨论旧方案"));
  assert.deepEqual(events.filter(e => e.data?.discarded).map(e => e.data.closedDraftId), [draftId]);
  if (retry) {
    const clear = { organId: "wb_plan", action: "cleanup_drafts", workspaceDir: ws, all: true };
    const first = await invoke("exo_organ", clear);
    assert.equal((await toc()).draftCount, 0);
    await seed("wb_plan", "draft", { topic: "改口", summary: "清理后新写的草稿" });
    const replay = await retry("exo_organ", { ...clear, requestId: first.requestId });
    assert.equal(replay.requestId, first.requestId);
    assert.equal(replay.replay, true);
    assert.deepEqual((await toc()).drafts.map(d => d.summary), ["清理后新写的草稿"]);
  }
}

async function findCapabilities({ invoke, origin, apiBase }) {
  const lookup = () => invoke("exo_bus", { op: "directory" });
  const directory = await lookup();
  assert.ok(directory.backbone.some(item => item.id === "workspace.sandboxUndo" && item.label));
  assert.ok(directory.backbone.some(item => item.id === "memory.threeTrack" && item.label));
  assert.ok(Array.isArray(directory.hosts));
  assert.deepEqual(directory.borrowable, []);
  const delegate = directory.ecosystemGuides.find(guide => guide.capability === "host.delegate");
  assert.equal(delegate.availableNow, false);
  assert.ok(delegate.howToUse);
  // Register a local test-only capability. Looking it up must never execute it.
  assert.equal(new URL(apiBase).origin, origin);
  let calls = 0;
  const bridge = await startBorrowBridge({ daemonApiBase: apiBase, hostId: "sample-cli",
    capabilityId: "sample.inspect", handler: () => { calls++; return { ok: true }; } });
  try {
    const available = await lookup();
    const provider = available.borrowable.find(b => b.capability === bridge.capabilityId);
    assert.deepEqual(provider.providers.map(p => p.hostId), [bridge.hostId]);
    assert.equal(available.ecosystemGuides.find(g => g.capability === "custom.cli").availableNow, true);
    assert.equal(calls, 0);
  } finally {
    await bridge.stop();
  }
  assert.deepEqual((await lookup()).borrowable, []);
}

for (const host of ["中枢 HTTP", "反重力", "Codex"]) {
  for (const [n, check] of [[1, rememberStyle], [2, backupReport], [3, previewPage], [6, clearOldPlan], [7, findCapabilities]]) {
    const name = host + " " + n + " 「" + questions[n - 1] + "」";
    const run = () => exercise(host, check);
    if (process.env.VITEST) test(name, run, 45000);
    else test(name, { timeout: 45000 }, run);
  }
}
