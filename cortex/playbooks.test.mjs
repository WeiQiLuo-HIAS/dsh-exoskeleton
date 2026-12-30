import assert from "node:assert/strict";
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mountCortexRoutes } from "../daemon/cortex-routes.mjs";
import { parseFrontmatter } from "./chunker.mjs";
import { createExocortex } from "./store.mjs";

const { test: register } = process.env.VITEST ? await import("vitest") : await import("node:test");
const test = process.env.VITEST
  ? (name, run) => register(name, ctx => run({ after: fn => ctx.onTestFinished(fn), diagnostic: console.warn }))
  : register;
const endpoint = "/api/exoskeleton/memory/playbooks";
const sample = {
  action: "create", title: "校对草稿", summary: "收到初稿后核对来源", kind: "role",
  appliesTo: ["组会", "周报"], body: "先核对琥珀石，再核对引文。\n\n保留原件。\n",
};

function isolated(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "exo-playbooks-")));
  const homeDir = join(root, "home");
  const previous = process.env.EXOSKELETON_HOME;
  process.env.EXOSKELETON_HOME = homeDir;
  let cortex;
  t.after(() => {
    cortex?.close();
    if (previous === undefined) delete process.env.EXOSKELETON_HOME;
    else process.env.EXOSKELETON_HOME = previous;
    rmSync(root, { recursive: true, force: true, maxRetries: 4 });
  });
  function reopen() {
    cortex?.close();
    cortex = createExocortex({ homeDir });
    return cortex;
  }
  return { root, homeDir, cortex: reopen(), reopen, folder: join(homeDir, "cortex", "playbooks") };
}

// Real HTTP requests to the mounted handlers only, without starting a daemon,
// discovering hosts, or reaching any persistent home directory.
async function listen(t, cortex) {
  const handlers = new Map();
  const dispose = mountCortexRoutes({
    register({ path, handler }) {
      handlers.set(path, handler);
      return () => handlers.delete(path);
    },
  }, { cortex });
  const server = createServer((req, res) => {
    const handle = handlers.get(req.url.split("?")[0]);
    if (handle) void handle(req, res);
    else res.writeHead(404).end();
  });
  t.after(async () => {
    dispose();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  return async (body, { path, status = 200, url = endpoint, headers, method } = {}) => {
    const res = await fetch(origin + url + (path === undefined ? "" : "?path=" + encodeURIComponent(path)), {
      method: method || (body ? "POST" : "GET"),
      headers: { "content-type": "application/json", ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json();
    assert.equal(res.status, status, JSON.stringify(data));
    assert.equal(data.ok, status === 200);
    if (!data.ok) assert.ok(data.error);
    return data;
  };
}

test("HTTP creates, reads, edits and deletes the same Chinese document visible in tree/search/read", async (t) => {
  const { homeDir, cortex } = isolated(t);
  const request = await listen(t, cortex);
  const mapPath = join(cortex.cortexDir, "00_INDEX.md");
  const mapBefore = readFileSync(mapPath);
  assert.deepEqual((await request()).items, []);
  const base = "/api/exoskeleton/memory/";
  const tree = async () => (await request(null, { url: base + "tree" })).cortex;
  const search = async (query) => (await request({ query, includeTape: false }, { url: base + "search" })).hits;
  await tree();
  const { path, item } = await request(sample);
  assert.equal(path, "cortex/playbooks/校对草稿.md");
  assert.equal(item.body, sample.body);
  const original = readFileSync(join(homeDir, path), "utf8");
  const { meta, body } = parseFrontmatter(original);
  for (const key of ["kind", "title", "appliesTo", "summary"]) assert.deepEqual(meta[key], sample[key]);
  assert.equal(body, sample.body);
  const listed = (await request()).items;
  assert.equal(listed.length, 1);
  assert.equal(listed[0].version, item.version);
  assert.equal("body" in listed[0], false);
  assert.deepEqual((await request(null, { path })).item, item);
  assert.ok((await tree()).some((doc) => doc.path === path));
  assert.ok((await search("琥珀石")).some((hit) => hit.path === path));
  await request({ ...sample, body: "也不能覆盖" }, { status: 409 });
  assert.equal(readFileSync(join(homeDir, path), "utf8"), original);

  const edit = {
    action: "update", path, version: item.version, kind: "playbook",
    title: "证据留存", body: "先核对蓝宝石，再核对引文。\n\n保留原件。\n",
  };
  const changed = (await request(edit)).item;
  assert.notEqual(changed.version, item.version);
  assert.equal(changed.path, path);
  assert.equal(changed.summary, sample.summary);
  assert.deepEqual(changed.appliesTo, sample.appliesTo);
  assert.equal((await tree()).find((d) => d.path === path).title, edit.title);
  assert.ok((await search("蓝宝石")).some((hit) => hit.path === path && hit.snippet.includes("蓝宝石")));
  assert.ok(!(await search("琥珀石")).some((hit) => hit.path === path && hit.snippet.includes("琥珀石")));
  assert.ok((await request({ path }, { url: base + "read" })).content.endsWith(edit.body));
  await request(edit, { status: 409 });
  await request({ action: "delete", path, version: item.version }, { status: 409 });
  assert.deepEqual((await request(null, { path })).item, changed);

  assert.equal((await request({ action: "delete", path, version: changed.version })).deleted, true);
  assert.ok(!existsSync(join(homeDir, path)));
  assert.ok(!(await tree()).some((d) => d.path === path));
  assert.ok(!(await search("蓝宝石")).some((hit) => hit.path === path));
  await request(null, { path, status: 404 });
  await request(edit, { status: 404 });
  await request({ action: "delete", path }, { status: 404 });
  assert.deepEqual(readFileSync(mapPath), mapBefore);
});

test("old Markdown, custom frontmatter, comments and scope names survive edits and restarts", (t) => {
  const { cortex, folder, reopen } = isolated(t);
  const path = "cortex/playbooks/手工稿.md";
  const extra = "# 来源不可更改\nsourceRef: 引文第 3 页\nenvFingerprint: node24-win\ntags:\n  - 取证\ncustom:\n  mode: strict";
  writeFileSync(join(folder, "手工稿.md"), "---\n" + extra + "\nappliesTo:\n  - 初稿 # 初次记录\n---\n# 检查原件\n正文");
  writeFileSync(join(folder, "无头部.md"), "# 旧稿\n旧格式内容");
  const old = cortex.getPlaybook(path).item;
  assert.equal(old.kind, "playbook");
  assert.equal(old.title, "检查原件");
  assert.deepEqual(old.appliesTo, ["初稿"]);
  assert.equal(cortex.getPlaybook("cortex/playbooks/无头部.md").item.body, "# 旧稿\n旧格式内容");
  const appliesTo = ["A,B", "引文 1:3", '路径 "蓝色"'];
  const result = cortex.changePlaybook({ action: "update", path, title: '校对 "A" # 1', appliesTo });
  assert.equal(result.ok, true);
  assert.equal(result.item.body, old.body);
  assert.deepEqual(result.item.appliesTo, appliesTo);
  const raw = readFileSync(join(folder, "手工稿.md"), "utf8");
  assert.ok(raw.includes(extra));
  assert.ok(raw.includes("# 初次记录"));
  assert.ok(!raw.includes("- 初稿"));
  const restarted = reopen();
  assert.deepEqual(restarted.getPlaybook(path).item, result.item);
  assert.equal(restarted.listPlaybooks().items.length, 2);
  const entry = restarted.getTree().cortex.find((d) => d.path === path);
  assert.equal(entry.title, result.item.title);
  assert.deepEqual(entry.appliesTo, appliesTo);
  assert.ok(restarted.search({ query: "检查原件" }).hits.some((h) => h.path === path));
  assert.equal(restarted.changePlaybook({ action: "delete", path }).ok, true);
  assert.equal(reopen().getPlaybook(path).status, 404);
  assert.equal(readFileSync(join(folder, "无头部.md"), "utf8"), "# 旧稿\n旧格式内容");
});

test("changing only title or scope is searchable immediately and after restart", (t) => {
  const { cortex, reopen } = isolated(t);
  const { path, item } = cortex.changePlaybook(sample);
  const hasHit = (ctx, query) => ctx.search({ query, includeTape: false }).hits.some((hit) => hit.path === path);
  assert.equal(hasHit(cortex, "松鼠档案"), false);
  const renamed = cortex.changePlaybook({ action: "update", path, version: item.version, title: "松鼠档案" });
  assert.equal(renamed.item.body, sample.body);
  assert.ok(hasHit(cortex, "松鼠档案"));
  assert.equal(hasHit(cortex, "磁光校准"), false);
  const scoped = cortex.changePlaybook({
    action: "update", path, version: renamed.item.version, appliesTo: ["磁光校准"],
  });
  assert.equal(scoped.item.body, sample.body);
  assert.ok(hasHit(cortex, "磁光校准"));
  const restarted = reopen();
  assert.ok(hasHit(restarted, "松鼠档案"));
  assert.ok(hasHit(restarted, "磁光校准"));
});

test("invalid inputs, unrelated paths, browser origins, links and protected documents stay isolated", async (t) => {
  const { cortex, folder, root } = isolated(t);
  const request = await listen(t, cortex);
  const identity = join(cortex.cortexDir, "canon", "identity.md");
  const before = readFileSync(identity);
  const external = join(root, "外部.md");
  writeFileSync(external, "不得修改");
  mkdirSync(join(folder, "nested"));
  writeFileSync(join(folder, "nested", "private.md"), "嵌套目录");
  writeFileSync(join(folder, "hidden.md"), "---\nprotected: true\n---\n受保护文件");
  writeFileSync(join(folder, "notes.txt"), "其他文件");
  writeFileSync(join(folder, "other.md"), "---\nkind: unrelated\n---\n其他原件");
  linkSync(identity, join(folder, "hard.md"));
  try { symlinkSync(external, join(folder, "alias.md"), "file"); }
  catch (e) {
    if (process.platform !== "win32" || e.code !== "EPERM") throw e;
    t.diagnostic("Windows 不允许创建文件符号链接，仍测试硬链接和目录联接。");
  }
  const names = readdirSync(folder);
  assert.deepEqual((await request()).items, []);
  for (const path of [
    "", "cortex/canon/identity.md", "external/kb/a.md", "cortex/playbooks/../canon/identity.md",
    "cortex/playbooks/..\\canon\\identity.md", "cortex/playbooks/.hidden.md",
    "cortex/playbooks/%2e%2e%2fescape.md", "cortex/playbooks/nested/private.md", "cortex/playbooks/notes.txt",
    "cortex/playbooks/name.md:stream.md", "cortex/playbooks/CON.md", "C:\\temp\\a.md", "/tmp/a.md",
  ]) {
    await request(null, { path, status: 400 });
    await request({ ...sample, path }, { status: 400 });
    await request({ action: "update", path, body: "修改" }, { status: 400 });
    await request({ action: "delete", path }, { status: 400 });
  }
  for (const name of ["hard.md", "alias.md", "hidden.md", "other.md"].filter((n) => names.includes(n))) {
    const path = "cortex/playbooks/" + name;
    await request(null, { path, status: 403 });
    await request({ action: "update", path, body: "修改" }, { status: 403 });
    await request({ action: "delete", path }, { status: 403 });
  }
  for (const patch of [
    { action: "save" }, { kind: "canon" }, { title: " " }, { title: "注入\n---" }, { summary: false },
    { body: "" }, { body: 1 }, { appliesTo: "全部" }, { appliesTo: [3] }, { appliesTo: ["\n"] },
  ]) await request({ ...sample, ...patch }, { status: 400 });
  await request(sample, { headers: { origin: "https://other.invalid" }, status: 403 });
  await request(null, { headers: { "x-forwarded-for": "127.0.0.1" }, status: 403 });
  await request(null, { method: "DELETE", status: 405 });
  assert.deepEqual(readdirSync(folder), names);
  assert.equal(readFileSync(external, "utf8"), "不得修改");
  assert.deepEqual(readFileSync(identity), before);

  renameSync(folder, join(cortex.cortexDir, "saved-folder"));
  symlinkSync(join(cortex.cortexDir, "canon"), folder, process.platform === "win32" ? "junction" : "dir");
  await request(null, { status: 403 });
  await request(sample, { status: 403 });
  await request({ action: "delete", path: "cortex/playbooks/identity.md" }, { status: 403 });
  assert.deepEqual(readFileSync(identity), before);
  assert.deepEqual(readdirSync(join(cortex.cortexDir, "canon")), ["identity.md"]);
});

test("hot updates change just the edited file and preserve both external entries and pending work", (t) => {
  const { root, cortex } = isolated(t);
  const source = join(root, "handbook");
  mkdirSync(source);
  writeFileSync(join(source, "old.md"), "# 参考资料\n外部知识");
  assert.equal(cortex.addSource({ path: source, label: "参考资料" }).ok, true);
  const before = cortex.getTree();
  assert.equal(before.stats.externalDocCount, 1);
  const cache = join(cortex.cacheDir, "tree-index.json");
  // A full rescan would discover this second file. It must appear only
  // after we explicitly run the normal refresh below.
  writeFileSync(join(source, "new.md"), "# 暂未检索的外部文件");
  const created = cortex.changePlaybook(sample);
  assert.equal(created.ok, true);
  const path = created.path;
  const edited = cortex.changePlaybook({ action: "update", path, body: "新稿：月光石" });
  assert.equal(edited.ok, true);
  const cached = JSON.parse(readFileSync(cache, "utf8"));
  assert.equal(cached.stats.externalDocCount, 1);
  assert.ok(cached.cortex.some((d) => d.path === path && d.sections[0].summary.includes("月光石")));
  assert.ok(cortex.search({ query: "月光石" }).hits.some((hit) => hit.path === path));
  assert.equal(cortex.getTree().stats.externalDocCount, 1);
  assert.ok(cortex.getTree().cortex.some((d) => d.external && d.path.endsWith("/old.md")));
  assert.equal(cortex.changePlaybook({ action: "delete", path }).ok, true);
  assert.equal(cortex.getTree().stats.externalDocCount, 1);
  assert.equal(cortex.getTree().stats.cortexDocCount, before.stats.cortexDocCount);
  cortex.syncIndex(true);
  assert.equal(cortex.getTree().stats.externalDocCount, 2);
  assert.equal(readFileSync(join(source, "old.md"), "utf8"), "# 参考资料\n外部知识");

  cortex.appendTape({ text: "另一条待处理的变更", domain: "notes" });
  assert.equal(cortex.changePlaybook(sample).ok, true);
  assert.equal(cortex.getTree().stats.tapeEventCount, 1);
});

test("blind review hides the list and blocks direct access without losing saved work", (t) => {
  const { cortex } = isolated(t);
  const { path, item } = cortex.changePlaybook(sample);
  cortex.setBlindReview({ enabled: true, whitelist: [path] });
  assert.deepEqual(cortex.listPlaybooks(), { ok: true, blindReview: true, items: [] });
  assert.equal(cortex.getPlaybook(path).status, 403);
  assert.equal(cortex.changePlaybook({ action: "delete", path }).status, 403);
  assert.equal(cortex.changePlaybook(sample).status, 403);
  assert.ok(!cortex.getTree().cortex.some((d) => d.path === path));
  assert.ok(!cortex.search({ query: "琥珀石" }).hits.some((h) => h.path === path));
  cortex.setBlindReview({ enabled: false });
  assert.deepEqual(cortex.getPlaybook(path).item, item);
});

test("a failed derived tree write does not hide a saved document, and the next read repairs it", (t) => {
  const { cortex } = isolated(t);
  cortex.getTree();
  const cache = join(cortex.cacheDir, "tree-index.json");
  renameSync(cache, join(cortex.cacheDir, "previous-tree.json"));
  mkdirSync(cache);
  const saved = cortex.changePlaybook(sample);
  assert.equal(saved.ok, true);
  assert.equal(cortex.getPlaybook(saved.path).item.body, sample.body);
  assert.equal(cortex.listPlaybooks().items.length, 1);
  rmSync(cache, { recursive: true });
  assert.ok(cortex.getTree().cortex.some((d) => d.path === saved.path));
  assert.ok(cortex.search({ query: "琥珀石" }).hits.some((h) => h.path === saved.path));
});
