// Exercise the actual daemon wiring, including the original kernel route used
// internally by project-team. No host, persistent library or fixed port needed.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const suite = process.env.VITEST ? await import("vitest") : await import("node:test");
const ticketUrl = "/api/workbench-v2/ticket";
const overviewUrl = "/api/exoskeleton/workspaces/overview";
const booksUrl = "/api/exoskeleton/memory/playbooks";
const temp = realpathSync(tmpdir());
const previous = new Map();
let box, a, b, unmounted, daemon;

async function boot() {
  box = mkdtempSync(join(temp, "exo-ia-http-"));
  const home = join(box, "profile"), exo = join(box, "exo"), runtime = join(exo, "runtime.json");
  a = join(box, "项目甲"), b = join(box, "项目乙"), unmounted = join(box, "未挂载");
  for (const dir of [home, exo, a, b, unmounted]) mkdirSync(dir);
  const env = {
    HOME: home, USERPROFILE: home, CODEX_HOME: join(home, "codex"), DSH_HOME: join(home, "dsh"),
    DSH_WORKBENCH_HOME: join(exo, "workbench-v2"), EXOSKELETON_HOME: exo,
    EXOSKELETON_RUNTIME_FILE: runtime, EXOSKELETON_WORKSPACE: a, EXOSKELETON_NO_AUTO_START: "1",
    EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "1", EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY: "0",
  };
  for (const [key, value] of Object.entries(env)) {
    previous.set(key, process.env[key]);
    process.env[key] = value;
  }
  const { startExoskeletonDaemon } = await import("./server.mjs");
  daemon = await startExoskeletonDaemon({
    host: "127.0.0.1", port: 0, isolated: true, homeDir: exo, workspaceDir: a, runtimeFilePath: runtime,
    legacyEndpointPath: null, discoveryPort: null, registerSignalHandlers: false,
    allowLiveHostDiscovery: false, disableHostProcessDiscovery: true, findCloudflaredFn: () => null,
  });
  assert.ok(daemon.isIsolated && daemon.liveHostDiscoveryBlocked);
  assert.equal(daemon.legacyEndpointPath, null);
  assert.equal(new URL(daemon.origin).hostname, "127.0.0.1");
  assert.ok(daemon.port > 0);
}

async function cleanup() {
  try { await daemon?.close(); }
  finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (box && dirname(box) === temp) rmSync(box, { recursive: true, force: true, maxRetries: 4 });
  }
}

if (process.env.VITEST) {
  suite.beforeAll(boot, 60000);
  suite.afterAll(cleanup, 30000);
} else {
  suite.before(boot, { timeout: 60000 });
  suite.after(cleanup, { timeout: 30000 });
}

async function request(path, body, status = 200) {
  const res = await fetch(daemon.origin + path, {
    redirect: "error", signal: AbortSignal.timeout(15000),
    ...(body === undefined ? {} : {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }),
  });
  const data = await res.json();
  assert.equal(res.status, status, path + " " + (data.error || ""));
  if (status >= 400) assert.equal(data.ok, false);
  else assert.notEqual(data.ok, false, data.error);
  return data;
}

suite.test("open-api lists the same ticket, project overview and playbook routes", async () => {
  const { endpoints } = await request("/api/exoskeleton/open-api");
  for (const [method, path] of [["GET", ticketUrl], ["GET", overviewUrl], ["GET", booksUrl], ["POST", booksUrl],
    ["POST", "/api/exoskeleton/memory/search"], ["POST", "/api/exoskeleton/memory/read"], ["GET", "/api/exoskeleton/memory/tree"]]) {
    assert.ok(endpoints.some(e => e.method === method && e.path === path), method + " " + path);
  }
  assert.ok(!endpoints.some(e => e.path === "/api/exoskeleton/cortex/search"));
  assert.match(endpoints.find(e => e.path === booksUrl && e.method === "POST").summary, /playbook.*role/);
});

suite.test("playbook create, update and delete immediately change daemon search results", async () => {
  const { endpoints } = await request("/api/exoskeleton/open-api");
  const api = endpoints.find(e => e.category === "memory" && e.path.endsWith("/search"));
  assert.equal(api.method, "POST");
  const search = async query => (await request(api.path, { query, includeTape: false })).hits;
  const body = "先核对琥珀石，再写周报。";
  const { item, path } = await request(booksUrl, {
    action: "create", kind: "role", title: "样本核对", summary: "检查样本编号", appliesTo: ["周报"], body,
  });
  const url = booksUrl + "?" + new URLSearchParams({ path });
  assert.equal((await request(url)).item.body, body);
  assert.ok((await request(booksUrl)).items.some(i => i.path === path && i.version === item.version));
  assert.ok((await search("琥珀石")).some(hit => hit.path === path));
  assert.ok((await search("样本核对")).some(hit => hit.path === path));
  const edit = { action: "update", path, version: item.version, kind: "playbook", body: "先核对蓝宝石，再写周报。" };
  const updated = (await request(booksUrl, edit)).item;
  assert.notEqual(updated.version, item.version);
  assert.equal((await request(url)).item.body, edit.body);
  assert.ok((await search("蓝宝石")).some(hit => hit.path === path && hit.snippet.includes("蓝宝石")));
  assert.ok(!(await search("琥珀石")).some(hit => hit.path === path && hit.snippet.includes("琥珀石")));
  await request(booksUrl, { action: "delete", path, version: item.version }, 409);
  assert.equal((await request(booksUrl, { action: "delete", path, version: updated.version })).deleted, true);
  await request(url, undefined, 404);
  assert.ok(!(await search("蓝宝石")).some(hit => hit.path === path));
});

async function team(workspaceDir, action, args, actor = "ia-fixture") {
  const result = await request("/api/exoskeleton/organ/call", {
    organId: "project-team", action, workspaceDir, actor, args: { requestId: "ia-" + action, ...args },
  });
  assert.equal(result.ok, true, result.error);
  return result.data;
}

const nodeId = "chapter";
const ticketId = "T-0001";
const query = values => ticketUrl + "?" + new URLSearchParams(values);
const detail = async workspace => (await request(query({ workspace, ticketId }))).ticket;

async function dispatch(ws, title) {
  const { nodeRef, directionRef } = await team(ws, "commit", {
    node: { id: nodeId, title, summary: "检查隔离项目的样本文件" }, whyChanged: "建立临时章节",
  });
  const card = await team(ws, "dispatch", { directionRef, nodeId, nodeRef, title, task: "核对原文 " + title });
  assert.equal(card.ticketId, ticketId);
  assert.equal(card.held, true);
  return card;
}

function snapshot(ws) {
  return readdirSync(ws, { recursive: true }).sort().map(name => {
    const path = join(ws, name), stat = statSync(path);
    return stat.isFile() ? [name, stat.mtimeMs, readFileSync(path)] : [name];
  });
}

async function tickets() {
  // A remains held, while B gets a real delivery and an independent blocked report.
  await dispatch(a, "甲项目工单");
  const pending = await dispatch(b, "乙项目工单");
  const ref = card => ({ ticketId, ticketRef: card.ticketRef, directionRef: card.directionRef });
  const active = await team(b, "start", ref(pending));
  writeFileSync(join(b, "result.txt"), "乙样本");
  const delivery = await team(b, "submit", {
    ...ref(active), deliveryVersion: "v1", deliverables: ["result.txt"], usageGuide: "核对乙样本和编号",
  });
  await team(b, "review", {
    ...ref(delivery), testedVersion: "v1", verdict: "blocked", report: "缺少对照样本",
    environment: "隔离项目", operations: ["查看乙样本"], missingBlocks: ["核对对照样本"],
  }, "ia-reviewer");

  const before = [snapshot(a), snapshot(b)];
  const mounted = daemon.pool.listWorkspaces().sort();
  const selected = daemon.pool.getActiveWorkspaceDir();
  assert.deepEqual(mounted, [a, b].sort());
  const [first, second] = await Promise.all([detail(a), detail(b)]);
  assert.equal(first.ticketId, second.ticketId);
  assert.equal(first.title, "甲项目工单");
  assert.equal(second.title, "乙项目工单");
  assert.equal(first.held, true);
  assert.equal(second.reviewState.state, "blocked");
  assert.equal(second.directionCurrent, true);
  for (const [ws, ticket] of [[a, first], [b, second]]) {
    // Side Peek sends the explicit target plus the desk's workspace hint.
    const panel = await request(query({ workspace: ws, workspaceDir: ws.replaceAll("\\", "/"), ticketId }));
    assert.deepEqual(panel.ticket, ticket);
    const original = await request(query({ workspaceDir: ws, ticketId }));
    assert.equal(original.meta.title, ticket.title);
    assert.equal(original.column, ticket.column);
    assert.ok(Array.isArray(original.timeline) && Array.isArray(original.liveFeed));
    for (const [field, file] of [["ticketMd", "ticket.md"], ["usageGuideMd", "usage-guide.md"], ["reviewMd", "review.md"]]) {
      const path = join(ws, ".workbench", "tickets", ticket.column, ticketId, file);
      assert.equal(ticket[field], existsSync(path) ? readFileSync(path, "utf8") : null);
      assert.equal(original[field], ticket[field]);
    }
  }
  assert.match(second.usageGuideMd, /核对乙样本和编号/);
  assert.match(second.reviewMd, /缺少对照样本/);
  for (const values of [
    { workspace: "", ticketId }, { workspace: "relative", ticketId }, { workspace: a, ticketId: "../T-0001" },
    { workspace: a }, { workspace: a, workspaceDir: b, ticketId }, { workspace: a, sessionId: "x", ticketId },
    [["workspace", a], ["workspace", b], ["ticketId", ticketId]],
    [["workspace", a], ["workspaceDir", a], ["workspaceDir", a], ["ticketId", ticketId]],
    { workspace: a, workspaceDir: a + "/fake/..", ticketId },
    [["workspace", a], ["ticketId", ticketId], ["ticketId", "T-0002"]],
  ]) await request(query(values), undefined, 400);
  await request(query({ workspace: b, ticketId }), {}, 405);
  await request(query({ workspace: b, ticketId: "T-9999" }), undefined, 404);
  await request(query({ workspace: unmounted, ticketId }), undefined, 404);
  assert.deepEqual(daemon.pool.listWorkspaces().sort(), mounted);
  assert.equal(daemon.pool.getActiveWorkspaceDir(), selected);
  assert.deepEqual(snapshot(unmounted), []);
  assert.deepEqual([snapshot(a), snapshot(b)], before);

  const overview = await request(overviewUrl);
  const project = (data, ws) => data.projects.find(p => p.workspaceDir === ws);
  assert.equal(project(overview, a).blockedCount, 1);
  assert.equal(project(overview, b).blockedCount, 1);
  assert.equal(project(overview, b).inReviewCount, 1);
  assert.equal(overview.longHorizonSummary.totalBlocked, 2);
  assert.equal(overview.longHorizonSummary.totalStaleInReview, 0);
  const resume = await request("/api/exoskeleton/project/resume?" + new URLSearchParams({ workspaceDir: a }));
  assert.ok(resume.nextSuggestedActions.some(action => action.includes("甲项目工单")));
  assert.ok(!resume.nextSuggestedActions.some(action => action.includes("没有阻塞项")));
  await team(b, "direction", {
    directionRef: delivery.directionRef, nodeId, key: "样本数量", source: "direct-user",
    quote: "隔离测试改为核对两份样本", summary: "本章核对两份样本",
  });
  const changed = await request(overviewUrl);
  assert.equal(project(changed, a).staleInReviewCount, 0);
  assert.equal(project(changed, b).staleInReviewCount, 1);
  assert.equal(changed.longHorizonSummary.totalStaleInReview, 1);
  assert.match(changed.summaryLine, /待验收 1 项，其中 1 项需重验/);
  assert.deepEqual(project(changed, b).inReviewTicketIds, [ticketId]);
  assert.deepEqual(project(changed, b).staleInReviewTicketIds, [ticketId]);
  const old = await detail(b);
  assert.equal(old.directionCurrent, false);
  assert.equal(old.stale, true);
  assert.equal(old.reviewState.state, "basis_changed");
  assert.equal(old.reviewState.currentDirection.quote, "隔离测试改为核对两份样本");
  assert.equal(old.reviewState.currentDirection.summary, "本章核对两份样本");
  assert.equal(old.reviewMd, second.reviewMd);
  assert.equal(old.ticketMd, second.ticketMd);
  assert.equal((await detail(a)).reviewState.currentDirection, undefined);
}

const label = "HTTP ticket reads stay scoped, preserve legacy documents and agree with blocking and changed directions";
if (process.env.VITEST) suite.test(label, tickets, 60000);
else suite.test(label, { timeout: 60000 }, tickets);
