import { now, uid, requireThat as check } from "./thought-store.mjs";

// Only playRound advances a completed review to "report". A timeout while
// still reviewing, or a later round, cannot borrow another round's answers.
const unfinished = run => run?.phase === "report" &&
  ["partial", "paused", "stopped"].includes(run.state);

function missingReport(t) {
  if (t.job || t.state === "concluded" || (t.blind && !t.opened)) return;
  const last = t.runs?.at(-1);
  if (!unfinished(last)) return;
  const review = last.action === "retry_report"
    ? t.runs.findLast(r => r.action !== "retry_report") : last;
  if (!unfinished(review) || review.action !== "conclude") return;
  if (last !== review && (last.reviewRunId !== review.id || last.reporter !== review.reporter)) return;
  const { reviewedUpToSeq: through, cutoff, answers, reporter } = review;
  if (!Number.isSafeInteger(through) || through < 1 ||
      !Number.isSafeInteger(cutoff) || cutoff <= through || cutoff > t.posts.length) return;
  const seat = t.seats.find(s => s.id === reporter);
  if (!seat || seat.key || seat.sealed || !review.seats?.includes(reporter)) return;
  // A reviewer may have passed. Count only the published replies actually
  // recorded for this review, not every participant or every earlier post.
  const replies = t.posts.slice(through, cutoff)
    .filter(p => p.kind === "challenge" && p.baseCutoffSeq === through);
  if (!answers || replies.length !== answers || answers > review.seats.length) return;
  const since = t.posts.slice(through);
  if (t.conclusion?.seq > through || since.some(p => p.kind === "conclusion")) return;
  const hasNewInputAfterReview = !!review.hasNewInputAfterReview ||
    since.some(p => p.kind !== "challenge") ||
    (review.pendingCount != null && review.pendingCount !== t.pendingVerifications.length) ||
    t.pendingVerifications.some(v => v.startedAt > review.startedAt);
  return { review, seat, hasNewInputAfterReview };
}

// Safe for display in an anonymous discussion. Never expose the original
// reporter key, model or the private execution record.
export function reportContinuation(t) {
  const found = missingReport(t);
  if (!found) return;
  const { review, hasNewInputAfterReview } = found;
  const notice = t.calls >= t.budget.maxCalls ? "本帖调用次数已用完，仍可自行整理结论。" :
    t.state === "stopped" ? "恢复讨论后可只补最后的汇总。" : undefined;
  return {
    reviewedUpToSeq: review.reviewedUpToSeq, readUpToSeq: t.posts.length,
    reviewCount: review.answers, hasNewInputAfterReview,
    available: !notice, ...(notice && { notice }),
  };
}

// Called inside the same transaction as the idempotent request receipt.
// The original round already counted. The dispatcher's runOne charges one
// call only when it actually starts the missing report.
export function prepareReport(t, input, hosts) {
  check(!t.job, "本轮仍在进行，请先查看进度。", "in_progress", 409);
  check(t.state !== "stopped", "请先恢复讨论。", "stopped", 409);
  const found = missingReport(t);
  check(found, "当前没有可单独补写的汇总，请查看本帖最新进度。", "no_pending_report", 409);
  const { review, seat, hasNewInputAfterReview } = found;
  check(input.reviewedUpToSeq === undefined || input.reviewedUpToSeq === review.reviewedUpToSeq,
    "审阅范围已经变化，请刷新后再决定。", "review_changed", 409);
  check(input.readUpToSeq === undefined || input.readUpToSeq === t.posts.length,
    "讨论已有新发言，请看过新增内容再补汇总。", "new_posts", 409);
  check(!input.reporterSeat || input.reporterSeat === seat.id,
    "补汇总沿用原汇报者。如需换人，请另行安排。", "reporter_changed", 409);
  check(hosts.has(seat.host), "原汇报者暂不可用，已保留之前的意见。", "unavailable", 409);
  check(t.calls + 1 <= t.budget.maxCalls, "本帖调用次数已用完，仍可自行整理结论。", "budget_exhausted", 409);
  const job = {
    id: uid(), action: "retry_report", phase: "report", startedAt: now(),
    seats: [seat.id], invited: [], reporter: seat.id, reviewRunId: review.id,
    reviewedUpToSeq: review.reviewedUpToSeq, hasNewInputAfterReview,
    cutoff: t.posts.length, pending: t.pendingVerifications.map(v => v.summary),
  };
  t.state = "concluding";
  t.lastNotice = "";
  t.job = job;
  seat.state = "waiting";
  delete seat.error;
  delete seat.failureCode;
  delete seat.evidence;
  return job;
}
