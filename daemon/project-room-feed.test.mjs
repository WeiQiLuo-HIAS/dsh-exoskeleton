const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import { keyOf, makeFeed, makePeople, validRoomAddress } from "./project-room-feed.mjs";

const sid = "08434d0b-9c00-46f2-bbfc-4749a4b07945";
const other = "2b4871a3-b77f-464b-b67b-fcca294a10d4";
const id = keyOf("antigravity", sid);
const posted = { message: { id: "m1", kind: "group", fromId: "owner", text: "确认收到即可",
  at: "2026-01-01T10:00:00Z", targets: [{ id, status: "投递中", readConfirmed: false }] } };
const received = (receipt) => ({ messageId: "m1", participantId: id, receipt });
const ack = received({ status: "已签收", readConfirmed: true, ackSummary: "本人确认" });
const queue = received({ deliveryId: "d1", status: "已排队", readConfirmed: false });
const signed = { deliveryId: "d1", fromHost: "project-room", targetHostId: "antigravity",
  ackedBy: "antigravity", deliveredToSessionId: sid, targetSessionId: sid, ackedSessionId: sid,
  ackedAt: "2026-01-01T10:00:18Z", ackEvidence: "确实读完" };
function target(events, letters = []) {
  return makeFeed({ people: makePeople(), events: [], roomEvents: [posted, ...events], letters })[0].targets[0];
}

test("DSH session identity and live delivery capability survive subsequent merges", () => {
  const people = makePeople();
  const first = people.add("dsh", "dsh-sess-live-1", "/demo", "", "Live", true);
  first.canSend = true;
  people.add("dsh", "dsh-sess-live-1", "/demo");
  assert.equal(people.map.size, 1);
  assert.equal(people.map.get(first.id).canSend, true);
  assert.equal(validRoomAddress("dsh", "ws:temporary"), false);
  assert.equal(validRoomAddress("dsh", "strm_1234"), false);
  assert.equal(validRoomAddress("codex", "dsh-sess-live-1"), false);
});

test("a fast room acknowledgement survives delayed queue and error receipts", () => {
  const t = target([ack, queue, received({ status: "未确认", error: "timeout" })]);
  assert.equal(t.status, "已签收");
  assert.equal(t.readConfirmed, true);
  assert.equal(t.deliveryId, "d1");
  assert.equal(t.ackSummary, "本人确认");
  assert.equal(t.error, undefined);
  assert.equal(posted.message.targets[0].readConfirmed, false);
});

test("only matching session and explicit evidence can change queued delivery into a read", () => {
  assert.equal(target([queue], [signed]).readConfirmed, true);
  for (const partial of [{ ackedSessionId: other }, { deliveredToSessionId: other }, { ackedBy: "codex" },
      { targetSessionId: other }, { ackEvidence: "" }, { ackedAt: "" }, { fromHost: "outside" }])
    assert.equal(target([queue], [{ ...signed, ...partial }]).readConfirmed, false);
  // Hook injection into the exact target session automatically marks read (no manual double-ack).
  assert.equal(target([queue], [{ ...signed, ackedAt: "", pulledAt: "now", deliveredToSessionId: sid }]).readConfirmed, true);
  assert.equal(target([queue], [{ ...signed, ackedAt: "", pulledAt: "now", deliveredToSessionId: other }]).readConfirmed, false);
});

test("antigravity sessions remain canSend=true even without a bound workspaceDir", () => {
  const people = makePeople();
  const ag = people.add("antigravity", sid, "", "2026-01-01T10:00:00Z", "化学引擎排查", false);
  assert.equal(ag.canSend, true);
});

test("late stronger signed evidence can advance an earlier room ack", () => {
  const t = target([ack, queue], [{ ...signed, ackStatus: "done" }]);
  assert.equal(t.status, "已完成");
  assert.equal(t.readConfirmed, true);
  assert.equal(t.ackSummary, "确实读完");
  assert.equal(t.reply, undefined);
});

test("only the actual target replying counts as read, even with delayed transport results", () => {
  const reply = { message: { id: "m2", fromId: id, kind: "group", at: "2026-01-01T10:02:00Z",
    text: "已复验", targets: [], replyTo: "m1" } };
  assert.equal(target([reply, queue]).readConfirmed, true);
  assert.equal(target([reply, queue]).status, "已回复");
  assert.equal(target([reply, queue]).reply, "已复验");
  assert.equal(target([{ message: { ...reply.message, fromId: "owner" } }, queue]).readConfirmed, false);
});
