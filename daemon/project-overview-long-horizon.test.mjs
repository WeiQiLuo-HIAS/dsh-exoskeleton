import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { basis, projectDirections, teamProtocol } from "../core/participant-review/directions.mjs";
import { receiptType } from "../core/participant-review/records.mjs";
import { findingType } from "../core/participant-review/pass.mjs";
import { mountProjectResumeRoutes } from "./project-resume.mjs";

const { test: register } = process.env.VITEST ? await import("vitest") : await import("node:test");
const test = process.env.VITEST
  ? (name, run) => register(name, ctx => run({ after: fn => ctx.onTestFinished(fn) }))
  : register;
const path = "/api/exoskeleton/workspaces/overview";

// Exercise the real route with a private home and board-shaped, in-memory contributions.
function fixture(t) {
  const exoHome = realpathSync(mkdtempSync(join(tmpdir(), "overview-horizon-")));
  const routes = new Map(), rows = [], histories = new Map(), reads = [];
  const web = { register(route) {
    routes.set(route.path, route.handler);
    return () => routes.delete(route.path);
  } };
  const mounted = mountProjectResumeRoutes(web, {
    exoHome,
    getAllStateSnapshots: () => rows,
    listOverviewWorkspaces: () => [...histories.keys()],
    getOverviewEvents: ws => {
      reads.push(ws);
      const data = histories.get(ws);
      if (data instanceof Error) throw data;
      return data;
    },
    sendJson: (res, status, body) => Object.assign(res, { status, body }),
  });
  t.after(() => {
    mounted.dispose();
    rmSync(exoHome, { recursive: true, force: true });
  });
  function project(name) {
    const workspaceDir = join(exoHome, name);
    const columns = { backlog: [], inProgress: [], inReview: [], done: [] };
    const blueprint = { title: name, principles: ["保持兼容"], nodes: [
      { id: "root" }, { id: "dep" }, { id: "focus", parentId: "root", dependsOn: ["dep"] }, { id: "other" },
    ] };
    const state = { workspaceDir, tickets: { columns }, blueprint, questions: [], timelineTail: [] };
    const events = [];
    histories.set(workspaceDir, events);
    rows.push({ workspaceDir, state });
    return { workspaceDir, state, events, columns };
  }
  async function read() {
    const res = {};
    await routes.get(path)({ url: path, method: "GET" }, res);
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    return res.body;
  }
  return { project, read, histories, reads, rows };
}

function direction(p, nodeId) {
  const id = "ev-" + (p.events.length + 1);
  const team = { action: "direction", key: "goal", nodeId, quote: "方向原文不得进入总览", summary: id };
  p.events.push({ id, recordedAt: "2024-01-01", data: { protocol: teamProtocol, team } });
}

function submit(p, ticketId = "T-0001", nodeId = "focus") {
  const card = { ticketId, nodeId, createdAt: "2020-01-01", deliveryVersion: "v1", executionMode: "participants" };
  p.columns.inReview.push(card);
  const basisRef = basis(projectDirections(p.events), p.state, nodeId);
  p.events.push({ topic: ticketId, data: { protocol: receiptType, ticketId, createdAt: card.createdAt,
    deliveryVersion: card.deliveryVersion, deliveredAt: "2021-01-01", basisRef } });
  return card;
}

test("overview compares the exact project, ticket incarnation and delivery against relevant decisions beyond the tail", async t => {
  const { project, read, reads } = fixture(t);
  const a = project("alpha"), b = project("beta"), empty = project("empty");
  for (const p of [a, b]) {
    direction(p, "focus");
    submit(p);
    p.events.push(...Array.from({ length: 50 }, () => ({ kind: "sync" })));
    direction(p, "other");
    p.state.timelineTail = p.events.slice(-40);
  }
  direction(a, "dep");
  const receipt = b.events[1];
  for (const patch of [{ createdAt: "2019-01-01" }, { deliveryVersion: "v0" }, { workspaceDir: a.workspaceDir }]) {
    b.events.splice(1, 0, { ...receipt, data: { ...receipt.data, basisRef: "0".repeat(24), ...patch } });
  }
  const result = await read();
  assert.deepEqual(reads, [a.workspaceDir, b.workspaceDir]);
  assert.deepEqual(result.projects.map(p => [p.workspaceDir, p.inReviewCount, p.staleInReviewCount, p.blockedCount]), [
    [a.workspaceDir, 1, 1, 0], [b.workspaceDir, 1, 0, 0], [empty.workspaceDir, 0, 0, 0],
  ]);
  assert.deepEqual(result.longHorizonSummary, {
    totalActiveProjects: 2, totalInProgress: 0, totalInReview: 2, totalBlocked: 0, totalStaleInReview: 1,
  });
  assert.doesNotMatch(JSON.stringify(result), /方向原文不得进入总览|basisRef|timelineTail/);
  direction(b, "root");
  assert.equal((await read()).longHorizonSummary.totalStaleInReview, 2);
});

test("returning a review to development drops old findings and review flags, while held work stays visible", async t => {
  const { project, read, reads } = fixture(t);
  const p = project("returned"), parked = project("parked");
  const card = submit(p);
  direction(p);
  card.lastVerification = { verdict: "fail", testedVersion: "v1" };
  finding(p, card, "old", "blocked", "reviewer");
  p.columns.inProgress.push(p.columns.inReview.pop());
  p.columns.done.push({ ticketId: "T-0002", held: true });
  parked.columns.backlog.push({ ticketId: "T-0001", held: true, unmetDeps: ["T-0002"] },
    { ticketId: "T-0003" }, { ticketId: "T-0004", unmetDeps: ["T-0003"] });
  const result = await read();
  assert.deepEqual(reads, []);
  assert.equal(result.projects[0].reworkingCount, 1);
  assert.equal(result.projects[0].blockedCount, 0);
  assert.equal(result.projects[1].blockedCount, 2);
  assert.deepEqual(result.longHorizonSummary, {
    totalActiveProjects: 2, totalInProgress: 1, totalInReview: 0, totalBlocked: 2, totalStaleInReview: 0,
  });
});

function finding(p, card, id, stage, actor, resolves, testedVersion = card.deliveryVersion) {
  const { ticketId, createdAt } = card;
  p.events.push({ topic: ticketId, id, actor, data: { protocol: findingType,
    finding: { ticketId, createdAt, stage, resolves, testedVersion } } });
}

test("only open same-version blockers count once per ticket, independently of changed directions", async t => {
  const { project, read } = fixture(t);
  const p = project("reviews");
  const blocked = submit(p), old = submit(p, "T-0002"), pending = submit(p, "T-0003");
  blocked.lastVerification = { verdict: "blocked", testedVersion: "v1" };
  old.lastVerification = { verdict: "blocked", testedVersion: "v0", staleForCurrentVersion: true };
  finding(p, blocked, "f1", "blocked", "reviewer");
  finding(p, old, "f2", "blocked", "reviewer", undefined, "v0");
  finding(p, pending, "f3", "blocked", "reviewer");
  finding(p, pending, "f4", "resolved", "different", "f3");
  assert.equal((await read()).longHorizonSummary.totalBlocked, 2);
  finding(p, pending, "f5", "resolved", "reviewer", "f3");
  assert.equal((await read()).longHorizonSummary.totalBlocked, 1);
  finding(p, blocked, "f6", "resolved", "reviewer", "f1");
  blocked.lastVerification = { verdict: "unverified", testedVersion: "v1" };
  direction(p);
  assert.deepEqual((await read()).longHorizonSummary, {
    totalActiveProjects: 1, totalInProgress: 0, totalInReview: 3, totalBlocked: 0, totalStaleInReview: 3,
  });
});

test("one unbound card does not hide actionable changed or blocked tickets from the same board", async t => {
  const { project, read } = fixture(t);
  const p = project("mixed");
  submit(p);
  direction(p, "focus");
  submit(p, "T-0002");
  p.columns.inReview.push({ ticketId: "T-0003", nodeId: "focus", createdAt: "2020-01-01" });
  p.columns.backlog.push({ ticketId: "T-0004", held: true, unmetDeps: ["T-0003"] });
  const { projects: [item], longHorizonSummary } = await read();
  assert.deepEqual(item.staleInReviewTicketIds, ["T-0001"]);
  assert.deepEqual(item.unverifiedInReviewTicketIds, ["T-0003"]);
  assert.deepEqual(item.blockedTicketIds, ["T-0004"]);
  assert.equal(item.staleInReviewCount, null);
  assert.equal(longHorizonSummary.totalStaleInReview, null);
  assert.equal(longHorizonSummary.totalBlocked, 1);
  assert.match(item.longHorizonError, /1 项需重验，另有 1 项/);
  const other = project("second");
  submit(other);
  direction(other, "root");
  const both = await read();
  assert.equal(both.longHorizonSummary.totalStaleInReview, null);
  assert.match(both.summaryLine, /待验收 4 项，其中 至少 2 项需重验，另有 1 项依据待核对/);
});

test("summary totals are independent of the five recent passes shown for each project", async t => {
  const { project, read, reads } = fixture(t);
  for (const name of ["first", "second"]) {
    const p = project(name);
    for (let i = 1; i <= 8; i++) p.columns.done.push({
      ticketId: "T-000" + i, deliveryVersion: "v1",
      lastVerification: { verdict: "pass", testedVersion: "v1" },
    });
  }
  const result = await read();
  assert.deepEqual(result.projects.map(p => p.verifiedCount), [8, 8]);
  assert.equal(result.continuedOnSchedule.length, 10);
  assert.match(result.summaryLine, /有验收通过记录 16 项/);
  assert.equal(result.longHorizonSummary.totalActiveProjects, 0);
  assert.deepEqual(reads, []);
});

test("empty boards have exact zero counts without reading any timeline", async t => {
  const { project, read, reads } = fixture(t);
  const zero = { totalActiveProjects: 0, totalInProgress: 0, totalInReview: 0, totalBlocked: 0, totalStaleInReview: 0 };
  assert.deepEqual((await read()).longHorizonSummary, zero);
  project("empty");
  const result = await read();
  assert.equal(result.projectCount, 1);
  assert.deepEqual(result.longHorizonSummary, zero);
  assert.deepEqual(reads, []);
});

test("later conflicting receipts cannot erase a changed chapter for an already bound delivery", async t => {
  const { project, read, reads } = fixture(t);
  const p = project("chapters");
  const card = submit(p, "T-0001", "focus");
  submit(p, "T-0002", "other");
  p.state.blueprint.nodes.find(node => node.id === "focus").previewVersionId = "v2";
  assert.equal((await read()).longHorizonSummary.totalStaleInReview, 1);
  const receipt = p.events[0];
  const basisRef = basis(projectDirections(p.events), p.state, "focus");
  p.events.push({ ...receipt, data: { ...receipt.data, phase: "pre-submit", deliveredAt: undefined, basisRef } });
  assert.equal((await read()).longHorizonSummary.totalStaleInReview, 1);
  p.events.push({ ...receipt, data: { ...receipt.data, basisRef } });
  assert.equal((await read()).longHorizonSummary.totalStaleInReview, 1);
  card.deliveryVersion = "v2";
  p.events.push({ ...receipt, data: { ...receipt.data, deliveryVersion: "v2", deliveredAt: "2022-01-01", basisRef } });
  assert.equal((await read()).longHorizonSummary.totalStaleInReview, 0);
  p.state.blueprint.principles.push("全项目新要求");
  assert.equal((await read()).longHorizonSummary.totalStaleInReview, 2);
  assert.equal(reads.length, 5);
});

test("pre-submit alone is inconclusive and a card with deliveredAt requires that exact formal delivery", async t => {
  const { project, read } = fixture(t);
  const p = project("binding");
  const card = submit(p);
  const receipt = p.events.pop();
  p.events.push({ ...receipt, data: { ...receipt.data, phase: "pre-submit", deliveredAt: undefined } });
  assert.equal((await read()).longHorizonSummary.totalStaleInReview, null);
  card.deliveredAt = receipt.data.deliveredAt;
  p.events.push({ ...receipt, data: { ...receipt.data, deliveredAt: "2020-12-31", basisRef: "0".repeat(24) } });
  assert.equal((await read()).longHorizonSummary.totalStaleInReview, null);
  p.events.push(receipt);
  assert.equal((await read()).longHorizonSummary.totalStaleInReview, 0);
  direction(p, "focus");
  assert.equal((await read()).longHorizonSummary.totalStaleInReview, 1);
});

test("missing board columns never imply a measured zero", async t => {
  const { project, read, reads } = fixture(t);
  const p = project("incomplete");
  for (const columns of [{}, { backlog: [], inProgress: [], done: [] }]) {
    p.state.tickets.columns = columns;
    const result = await read();
    assert.ok(result.projects[0].longHorizonError);
    assert.equal(result.projects[0].inReviewCount, null);
    assert.equal(result.longHorizonSummary.totalActiveProjects, null);
    assert.equal(result.longHorizonSummary.totalBlocked, null);
    assert.equal(result.longHorizonSummary.totalStaleInReview, null);
  }
  assert.deepEqual(reads, []);
});

test("missing evidence only invalidates the affected figures and never upgrades an old tail to proof", async t => {
  const { project, read, histories } = fixture(t);
  const p = project("uncertain");
  submit(p);
  p.state.timelineTail = p.events.slice();
  p.events.length = 0;
  let result = await read();
  assert.equal(result.projects[0].staleInReviewCount, null);
  assert.ok(result.projects[0].longHorizonError);
  assert.deepEqual(result.longHorizonSummary, {
    totalActiveProjects: 1, totalInProgress: 0, totalInReview: 1, totalBlocked: 0, totalStaleInReview: null,
  });
  histories.set(p.workspaceDir, p.state.timelineTail);
  p.state.blueprint.nodes = [null];
  result = await read();
  assert.equal(result.longHorizonSummary.totalStaleInReview, null);
  assert.equal(result.longHorizonSummary.totalBlocked, 0);
  assert.equal(result.longHorizonSummary.totalInReview, 1);
  histories.set(p.workspaceDir, new Error("private read failure"));
  result = await read();
  assert.equal(result.projects[0].blockedCount, null);
  assert.equal(result.longHorizonSummary.totalBlocked, null);
  assert.equal(result.longHorizonSummary.totalInReview, 1);
  assert.doesNotMatch(JSON.stringify(result), /private read failure/);
});

test("a missing board or omitted workspace cannot masquerade as an idle project or hide healthy rows", async t => {
  const { project, read, rows } = fixture(t);
  const a = project("ready"), b = project("missing-board"), c = project("unreachable");
  submit(a);
  direction(a, "focus");
  delete b.state.tickets;
  b.state.questions.push({ questionId: "q1", question: "仍待决定" });
  rows.pop();
  const result = await read();
  assert.equal(result.projectCount, 3);
  assert.equal(result.needHumanCount, 1);
  assert.equal(result.projects[0].staleInReviewCount, 1);
  assert.match(result.summaryLine, /至少 1 项需重验/);
  for (const ws of [b.workspaceDir, c.workspaceDir]) {
    const row = result.projects.find(p => p.workspaceDir === ws);
    assert.ok(row.longHorizonError);
    assert.equal(row.inProgressCount, null);
    assert.equal(row.inReviewCount, null);
    assert.equal(row.blockedCount, null);
    assert.equal(row.staleInReviewCount, null);
  }
  assert.deepEqual(result.longHorizonSummary, {
    totalActiveProjects: null, totalInProgress: null, totalInReview: null, totalBlocked: null, totalStaleInReview: null,
  });
});
