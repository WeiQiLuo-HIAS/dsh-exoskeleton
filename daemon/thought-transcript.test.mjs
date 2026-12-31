import assert from "node:assert/strict";
import { transcript } from "./thought-transcript.mjs";
import { makeTopic, addPost, publishFirst } from "./thought-topic.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

function discussion() {
  const question = "出门前怎么核对？";
  const input = { kind: "dialogue_input", alias: "同伴 甲", text: "只看第三张。" };
  const answer = { kind: "dialogue_answer", alias: "同伴 乙", text: "先问收件人。", proof: "内部凭据" };
  return {
    id: "t", question, title: "出门前", redlines: "不发群",
    seats: [{ key: "私有来源" }], conclusion: { summary: "仅显示一次" },
    posts: [
      { seq: 1, kind: "question", text: question, alias: "楼主" },
      { seq: 2, ...input, receipt: "私有凭据", attachments: [{ name: "私有附件" }] },
      { seq: 3, ...answer, parentSeq: 2, sourceId: "内部来源" },
      { seq: 4, alias: "楼主", kind: "conclusion", text: "仅显示一次" },
      { seq: 5, ...input },
      { seq: 6, ...answer, parentSeq: 5, detail: "  第一行\r\n" + "原样".repeat(80001) + "\n" },
    ],
  };
}

test("原题固定，改口和相同原话逐楼保留，长明细不截断，不带身份、投递或附件记录", () => {
  const t = discussion();
  const result = transcript(t);
  assert.deepEqual(result, {
    ok: true, topicId: "t", title: t.title, question: t.question, redlines: t.redlines, latestSeq: 6, throughSeq: 6,
    entries: [
      { seq: 2, authorLabel: "同伴 甲", kind: "dialogue_input", text: "只看第三张。" },
      { seq: 3, authorLabel: "同伴 乙", kind: "dialogue_answer", text: "先问收件人。", replySeq: 2 },
      { seq: 4, authorLabel: "楼主", kind: "conclusion", text: "仅显示一次" },
      { seq: 5, authorLabel: "同伴 甲", kind: "dialogue_input", text: "只看第三张。" },
      { seq: 6, authorLabel: "同伴 乙", kind: "dialogue_answer", text: "先问收件人。", replySeq: 5, detail: t.posts[5].detail },
    ],
  });
});

test("只看指定楼层仍保留原题与跨页引用，不允许非法范围意外读全帖", () => {
  const t = discussion();
  const page = transcript(t, { afterSeq: 2, throughSeq: 4 });
  assert.deepEqual(page.entries.map(p => p.seq), [3, 4]);
  assert.equal(page.entries[0].replySeq, 2);
  assert.equal(page.question, t.question);
  assert.equal(page.latestSeq, 6);
  assert.equal(page.throughSeq, 4);
  assert.deepEqual(transcript(t, { afterSeq: page.throughSeq }).entries.map(p => p.seq), [5, 6]);
  assert.deepEqual(transcript(t, { throughSeq: 1 }).entries, []);
  assert.deepEqual(transcript(t, { afterSeq: 6 }).entries, []);
  for (const [afterSeq, throughSeq] of [[-1, 4], [3, 2], [0, 0], [0, 7], [1.5, 2], ["1", 2], [null, 6], [0, null]])
    assert.throws(() => transcript(t, { afterSeq, throughSeq }), { errorCode: "invalid_range" });
});

test("独立首答公开前只读取到原题，公开后只显示同帖化名", () => {
  const t = makeTopic("thread", {
    question: "改哪张？", anonymous: true, blindFirstRound: true,
    seats: ["first", "second"].map(sessionId => ({ host: "sandbox", sessionId, label: "身份" + sessionId })),
  }, "human");
  addPost(t, "sandbox:first", { text: "左边。", requestId: "one" });
  assert.deepEqual(transcript(t).entries, []);
  assert.doesNotMatch(JSON.stringify(transcript(t)), /左边|身份|first|sandbox/);
  publishFirst(t, true);
  assert.deepEqual(transcript(t).entries, [{ seq: 2, authorLabel: t.seats[0].alias, kind: "post", text: "左边。" }]);
});
