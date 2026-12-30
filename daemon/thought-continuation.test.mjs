import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reportContinuation, prepareReport } from "./thought-continuation.mjs";
import { createThoughtService } from "./thought-service.mjs";
import { makeTopic, append, summarize } from "./thought-topic.mjs";
import { stopJob } from "./thought-round.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const participants = [
  { host: "first", model: "a-private", effort: "low" },
  { host: "second", model: "b-private", effort: "medium" },
];
const hosts = new Map(participants.map(s => [s.host, {}]));

// Fields written before resumable reports existed. In particular, old runs
// have no pendingCount, continuation ID or per-seat list of completed tasks.
function oldReport() {
  const t = makeTopic("example", {
    question: "如何判断软件有没有看对原图？", participants, anonymous: true,
    budget: { maxRounds: 2, maxCalls: 7 },
  }, "human");
  append(t, { kind: "rethink", text: "先核对输入" });
  append(t, { kind: "rethink", text: "看输出有没有变化" });
  append(t, { kind: "challenge", baseCutoffSeq: 3, text: "图名可能相同" });
  append(t, { kind: "challenge", baseCutoffSeq: 3, text: "变化也可能是无关项" });
  const seats = t.seats.map(s => s.id);
  Object.assign(t, { state: "paused", calls: 5, rounds: 2 });
  t.runs.push({ id: "old", action: "conclude", seats, reporter: seats[1],
    phase: "report", state: "paused", cutoff: 5, answers: 2, reviewedUpToSeq: 3,
    startedAt: "2026-12-28T01:02:03.000Z", hasNewInputAfterReview: false });
  return t;
}

test("旧记录沿用原审阅和原汇报者。补汇总可以再次中断，新增条件不能冒充旧审阅看过的材料", () => {
  const t = oldReport();
  assert.deepEqual(reportContinuation(t), { reviewedUpToSeq: 3, readUpToSeq: 5,
    reviewCount: 2, hasNewInputAfterReview: false, available: true });
  const original = structuredClone(t.posts);
  const one = prepareReport(t, {}, hosts);
  assert.equal(one.phase, "report");
  assert.equal(one.action, "retry_report");
  assert.deepEqual(one.seats, [t.seats[1].id]);
  assert.deepEqual(one.invited, []);
  assert.equal(one.reporter, t.seats[1].id);
  assert.equal(t.rounds, 2);
  assert.equal(t.calls, 5);
  assert.equal(reportContinuation(t), undefined);
  assert.throws(() => prepareReport(t, {}, hosts), { errorCode: "in_progress" });
  stopJob(t, "paused");
  append(t, { kind: "direction", text: "从空白画布开始" });
  const two = prepareReport(t, { reviewedUpToSeq: 3 }, hosts);
  assert.equal(two.reviewedUpToSeq, 3);
  assert.equal(two.cutoff, 6);
  assert.equal(two.hasNewInputAfterReview, true);
  assert.deepEqual(t.posts.slice(0, 5), original);
  assert.notEqual(one.id, two.id);
});

test("旧记录中的新增待查项即使没有单独发楼，也进入本次汇总并标出尚未审阅", () => {
  const t = oldReport();
  t.pendingVerifications.push({ summary: "是否为同名图片", startedAt: "2026-12-28T01:03:00.000Z" });
  assert.equal(reportContinuation(t).hasNewInputAfterReview, true);
  const job = prepareReport(t, {}, hosts);
  assert.deepEqual(job.pending, ["是否为同名图片"]);
});

test("准备补汇总时刚插入一楼，不把用户尚未确认的新话发出去", () => {
  const t = oldReport();
  const { readUpToSeq, reviewedUpToSeq } = reportContinuation(t);
  append(t, { kind: "fact", text: "先看另一张图" });
  const before = structuredClone(t);
  assert.throws(() => prepareReport(t, { reviewedUpToSeq, readUpToSeq }, hosts),
    { errorCode: "new_posts", httpStatus: 409 });
  assert.deepEqual(t, before);
  const current = reportContinuation(t);
  const job = prepareReport(t, { reviewedUpToSeq, readUpToSeq: current.readUpToSeq }, hosts);
  assert.equal(job.cutoff, 6);
  assert.equal(job.reviewedUpToSeq, 3);
  assert.equal(job.hasNewInputAfterReview, true);
});

test("审阅未齐、已有手动结论、已进入新一轮或汇报者失效，不可跳过审阅直接整理", () => {
  for (const change of [
    t => { t.runs[0].phase = "challenge"; },
    t => { t.runs[0].state = "done"; },
    t => { delete t.runs[0].reviewedUpToSeq; },
    t => { t.posts[3].baseCutoffSeq = 2; },
    t => { t.posts[4].kind = "opinion"; },
    t => { t.runs.push({ action: "rethink", phase: "rethink", state: "done" }); },
    t => { t.seats.pop(); },
    t => { t.runs[0].reporter = "unknown"; },
    t => { t.seats[1].key = "existing:someone"; },
    t => {
      summarize(t, "已人工补完", 5, "楼主");
      append(t, { kind: "post", text: "旧结论之后另有人追问" });
    },
  ]) {
    const t = oldReport();
    change(t);
    assert.equal(reportContinuation(t), undefined);
    assert.throws(() => prepareReport(t, {}, hosts), { errorCode: "no_pending_report" });
  }
});

test("过期操作、换汇报者、缺少宿主、调用次数用完均不派发，不改变旧记录", () => {
  const t = oldReport();
  const old = structuredClone(t);
  assert.throws(() => prepareReport(t, { reviewedUpToSeq: 1 }, hosts), { errorCode: "review_changed" });
  assert.throws(() => prepareReport(t, { reporterSeat: t.seats[0].id }, hosts), { errorCode: "reporter_changed" });
  assert.throws(() => prepareReport(t, {}, new Map()), { errorCode: "unavailable" });
  assert.deepEqual(t, old);
  t.calls = t.budget.maxCalls;
  assert.equal(reportContinuation(t).available, false);
  assert.throws(() => prepareReport(t, {}, hosts), { errorCode: "budget_exhausted" });
  assert.equal(t.job, undefined);
});

test("重开服务后同号只补一次汇总，之前的四份答复不重做，新要求不追算给原审阅人", async () => {
  const exoHome = mkdtempSync(join(tmpdir(), "exo-report-"));
  const calls = [];
  const drivers = new Map(participants.map(({ host, model, effort }) => [host, {
    ask: async ({ question }) => {
      calls.push({ model, question });
      if (calls.length === 5) throw Object.assign(new Error(), { name: "TimeoutError" });
      return { model, effort, text: "意见 " + calls.length };
    },
  }]));
  const open = () => createThoughtService({ exoHome, hosts: drivers });
  let service = open();
  async function ok(input) {
    const response = await service.run(input);
    assert.equal(response.ok, true, response.error);
    return response;
  }
  try {
    const { topicId } = await ok({ action: "create", requestId: "start", question: "如何现场展示？",
      participants, anonymous: true, budget: { maxRounds: 2, maxCalls: 6 } });
    await ok({ action: "rethink", topicId, requestId: "independent" });
    await service.settle(topicId);
    await ok({ action: "conclude", topicId, requestId: "report" });
    await service.settle(topicId);
    assert.equal(calls.length, 5);
    service.close();
    service = open();
    const old = await ok({ action: "read", topicId });
    assert.equal(old.topic.reportContinuation.reviewCount, 2);
    assert.equal(old.topic.calls, 5);
    assert.equal(old.latestSeq, 5);
    assert.doesNotMatch(JSON.stringify(old.topic.reportContinuation), /a-private|b-private/);
    await ok({ action: "post", topicId, requestId: "change", text: "现场从白纸开始", asOwner: true });
    const retry = { action: "retry_report", topicId, requestId: "finish", reviewedUpToSeq: 3, readUpToSeq: 6 };
    const outdated = await service.run({ ...retry, readUpToSeq: old.latestSeq });
    assert.equal(outdated.errorCode, "new_posts");
    assert.equal(calls.length, 5);
    const both = await Promise.all([ok(retry), ok(retry)]);
    assert.equal(both.filter(x => x.replay).length, 1);
    await service.settle(topicId);
    const saved = await ok({ action: "read", topicId });
    // A later condition adds a shortcut to the earlier opinions. Compare
    // everything retained, independently of that live display affordance.
    const original = ({canFollowUp, ...post}) => post;
    assert.deepEqual(saved.floors.slice(0, 5).map(original), old.floors.map(original));
    assert.deepEqual(saved.floors.filter(p=>p.canFollowUp).map(p=>p.seq), [2,3]);
    assert.equal(saved.state, "concluded");
    assert.equal(saved.topic.reportContinuation, undefined);
    assert.equal(saved.topic.notice, undefined);
    assert.equal(saved.topic.calls, 6);
    assert.equal(saved.topic.rounds, 2);
    assert.equal(saved.conclusion.reviewedUpToSeq, 3);
    assert.equal(saved.conclusion.readUpToSeq, 6);
    assert.equal(saved.conclusion.hasNewInputAfterReview, true);
    assert.equal(saved.conclusion.summary, "意见 6");
    assert.equal(calls[5].model, calls[4].model);
    for (const part of ["意见 1", "意见 2", "意见 3", "意见 4", "现场从白纸开始"])
      assert.ok(calls[5].question.includes(part));
    assert.equal((await ok(retry)).replay, true);
    assert.equal((await service.run({ ...retry, requestId: "duplicate" })).ok, false);
    assert.equal(calls.length, 6);
  } finally {
    service.close();
    rmSync(exoHome, { recursive: true, force: true, maxRetries: 3 });
  }
});
