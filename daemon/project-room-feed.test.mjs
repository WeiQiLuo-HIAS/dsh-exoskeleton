const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import {
  indexProject,
  isSystemApprovalSyncEvent,
  isWorkflowWakeupLetter,
  keyOf,
  makeFeed,
  makePeople,
  validRoomAddress,
} from "./project-room-feed.mjs";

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

test("filters mobile/desktop approval sync receipts and workflow wakeup letters while preserving real collaboration", () => {
  const ws = "/tmp/nmr-engine";
  const peerSid = other;
  const events = [
    {
      id: "ev-mobile-approval",
      kind: "sync",
      actor: "human:mobile",
      topic: "mobile-approval",
      to: "broadcast",
      recordedAt: "2026-12-30T12:40:00.000Z",
      summary: "手机审批 Q-mya2l67u-16t4: 审核通过，放行纯净 Bruker 交付并归档正面案例",
      data: { detail: "审核通过" },
    },
    {
      id: "ev-desktop-approval",
      kind: "sync",
      actor: "human:cockpit",
      topic: "remote.approval",
      to: "broadcast",
      recordedAt: "2026-12-30T12:41:00.000Z",
      summary: "桌面审批 Q-abc123：继续执行",
      data: {},
    },
    {
      id: "ev-question-resolved",
      kind: "sync",
      actor: "human",
      topic: "question.resolved",
      to: "broadcast",
      recordedAt: "2026-12-30T12:42:00.000Z",
      summary: "问题已确认",
      data: { questionId: "Q-999" },
    },
    {
      id: "ev-workflow-topic",
      kind: "sync",
      actor: "human",
      topic: "workflow:nmr-curation-loop",
      to: "broadcast",
      recordedAt: "2026-12-30T12:43:00.000Z",
      summary: "workflow:nmr-curation-loop: 已确认通过",
      data: {},
    },
    {
      id: "ev-real-team",
      kind: "sync",
      actor: "antigravity",
      recordedAt: "2026-12-30T12:44:00.000Z",
      data: {
        protocol: "exo.project-team.v1",
        participantSessionId: sid,
        team: { action: "discuss", note: "真正的多智能体协作记录" },
      },
    },
    {
      id: "ev-real-dialogue",
      kind: "sync",
      actor: "codex",
      topic: "dialogue.chat",
      to: "broadcast",
      recordedAt: "2026-12-30T12:45:00.000Z",
      summary: "正常角色对话内容",
      data: {},
    },
  ];
  const letters = [
    {
      deliveryId: "wf-letter-1",
      fromHost: "exoskeleton-workflow",
      targetHostId: "antigravity",
      targetSessionId: sid,
      workspaceDir: ws,
      idempotencyKey: "wf-wakeup-run1-r1-abc",
      createdAt: "2026-12-30T11:17:00.000Z",
      message: "【工作流人工拍板通知】审核通过放行（approve_finish）\n工作流：核磁精修",
    },
    {
      deliveryId: "wf-letter-2",
      fromHost: "antigravity",
      fromSessionId: peerSid,
      targetHostId: "antigravity",
      targetSessionId: sid,
      workspaceDir: ws,
      createdAt: "2026-12-30T11:18:00.000Z",
      message: "【工作流人类拍板通知】请继续执行下一步",
    },
    {
      deliveryId: "wf-letter-3",
      fromHost: "antigravity",
      fromSessionId: peerSid,
      targetHostId: "antigravity",
      targetSessionId: sid,
      workspaceDir: ws,
      createdAt: "2026-12-30T11:19:00.000Z",
      message: "【工作流确认通知】已完成门禁校验",
    },
    {
      deliveryId: "wf-letter-meta",
      fromHost: "antigravity",
      fromSessionId: peerSid,
      targetHostId: "antigravity",
      targetSessionId: sid,
      workspaceDir: ws,
      metadata: { workflowWakeup: true },
      createdAt: "2026-12-30T11:20:00.000Z",
      message: "工作流唤醒元数据测试",
    },
    {
      deliveryId: "real-letter-1",
      fromHost: "codex",
      fromSessionId: peerSid,
      targetHostId: "antigravity",
      targetSessionId: sid,
      workspaceDir: ws,
      createdAt: "2026-12-30T12:46:00.000Z",
      title: "跨会话协作",
      message: "这是一条正常用户/协作跨会话信件",
    },
  ];

  assert.equal(isSystemApprovalSyncEvent(events[0]), true);
  assert.equal(isSystemApprovalSyncEvent(events[5]), false);
  assert.equal(isWorkflowWakeupLetter(letters[0]), true);
  assert.equal(isWorkflowWakeupLetter(letters[1]), true);
  assert.equal(isWorkflowWakeupLetter(letters[2]), true);
  assert.equal(isWorkflowWakeupLetter(letters[3]), true);
  assert.equal(isWorkflowWakeupLetter(letters[4]), false);

  const people = makePeople();
  indexProject(ws, [], [letters[0]], people);
  assert.equal(people.map.size, 0, "workflow wakeup letter must not fabricate project room membership");

  const feed = makeFeed({
    workspaceDir: ws,
    events,
    letters,
    people,
    roomEvents: [posted],
  });
  const ids = feed.map(m => m.id);
  assert.equal(ids.includes("ev-mobile-approval"), false);
  assert.equal(ids.includes("ev-desktop-approval"), false);
  assert.equal(ids.includes("ev-question-resolved"), false);
  assert.equal(ids.includes("ev-workflow-topic"), false);
  assert.equal(ids.includes("wf-letter-1"), false);
  assert.equal(ids.includes("wf-letter-2"), false);
  assert.equal(ids.includes("wf-letter-3"), false);
  assert.equal(ids.includes("wf-letter-meta"), false);

  assert.equal(ids.includes("m1"), true);
  assert.equal(ids.includes("ev-real-team"), true);
  assert.equal(ids.includes("ev-real-dialogue"), true);
  assert.equal(ids.includes("real-letter-1"), true);
});
