// Unit regression tests for team-swarm MCP/core safety & ergonomics:
// 1. Native + alias field mapping (owner/assignee, commitSha/commit, note/comment, eventId/requestId) with conflict rejection
// 2. MCP task/pr/review/reply always record senderKind="ai" bound to the caller's real session binding (never human owner)
// 3. Bound session cannot spoof another session's alias
// 4. ackDelivery requires a single eventId/deliveryId and refuses bulk alias-only acking across multiple events
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTeamSwarmManager } from "./team-swarm.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("team-swarm enforces session-bound AI identity, single-event ack, and alias/native field mapping with conflict check", async () => {
  const exoHome = mkdtempSync(join(tmpdir(), "exo-swarm-ergo-"));
  const mgr = createTeamSwarmManager({ exoHome });
  try {
    const created = await mgr.createRoom({ mode: "local_only", roomName: "跨机安全测试群", displayName: "机主" });
    const roomId = created.room.roomId;
    const sidAg = randomUUID();
    const sidCx = randomUUID();

    await mgr.bindAiSession({ roomId, hostId: "antigravity", sessionId: sidAg, alias: "反重力一号", title: "AG窗" });
    await mgr.bindAiSession({ roomId, hostId: "codex", sessionId: sidCx, alias: "Codex二号", title: "CX窗" });

    // 1. Bound session posting AI reply auto-resolves its own alias and rejects spoofing another session's alias
    const rAuto = await mgr.postMessage({
      roomId,
      senderKind: "ai",
      callerHostId: "antigravity",
      callerSessionId: sidAg,
      text: "按绑定会话自动认名",
    });
    assert.equal(rAuto.ok, true);
    assert.equal(rAuto.event.senderKind, "ai");
    assert.equal(rAuto.event.senderName, "反重力一号");

    await assert.rejects(
      () => mgr.postMessage({
        roomId,
        senderKind: "ai",
        callerHostId: "antigravity",
        callerSessionId: sidAg,
        alias: "Codex二号",
        text: "试图冒充另一个绑定会话",
      }),
      /不能冒用其他别名/,
    );

    // 2. task / pr / review with senderKind="ai" + bound session record AI identity (NOT human owner)
    //    and preserve both native fields and aliases (rejecting conflicting pairs)
    const snapTask = await mgr.upsertTask({
      roomId,
      senderKind: "ai",
      callerHostId: "codex",
      callerSessionId: sidCx,
      title: "验证字段对齐",
      assignee: "小王",
      commit: "abc1234",
      comment: "别名备注",
      status: "doing",
      requestId: "ev-task-1",
    });
    const taskEv = snapTask.events.find((e) => e.eventId === "ev-task-1");
    assert.ok(taskEv);
    assert.equal(taskEv.senderKind, "ai");
    assert.equal(taskEv.senderName, "Codex二号");
    assert.equal(taskEv.payload.owner, "小王");
    assert.equal(taskEv.payload.commitSha, "abc1234");
    assert.equal(taskEv.payload.note, "别名备注");

    await assert.rejects(
      () => mgr.upsertTask({
        roomId,
        senderKind: "ai",
        title: "冲突测试",
        owner: "甲",
        assignee: "乙",
      }),
      /值不一致/,
    );

    const prUrl = "https://github.com/example/demo/pull/42";
    const snapPr = await mgr.registerPr({
      roomId,
      senderKind: "ai",
      callerHostId: "antigravity",
      callerSessionId: sidAg,
      url: prUrl,
      commit: "deadbeef",
      summary: "登记 PR",
      requestId: "ev-pr-1",
    });
    const prEv = snapPr.events.find((e) => e.eventId === "ev-pr-1");
    assert.equal(prEv.senderKind, "ai");
    assert.equal(prEv.senderName, "反重力一号");
    assert.equal(prEv.payload.commitSha, "deadbeef");

    const snapRev = await mgr.submitPrReview({
      roomId,
      senderKind: "ai",
      callerHostId: "codex",
      callerSessionId: sidCx,
      prId: prUrl,
      verdict: "pass",
      commit: "deadbeef",
      comment: "复验通过",
      requestId: "ev-rev-1",
    });
    const revEv = snapRev.events.find((e) => e.eventId === "ev-rev-1");
    assert.equal(revEv.senderKind, "ai");
    assert.equal(revEv.senderName, "Codex二号");
    assert.equal(revEv.payload.testedCommitSha, "deadbeef");
    assert.equal(revEv.payload.note, "复验通过");

    // 3. ackDelivery MUST require eventId or deliveryId (refuses alias-only bulk ack)
    await assert.rejects(
      () => mgr.ackDelivery({
        roomId,
        alias: "反重力一号",
        summary: "试图按别名批量签收",
      }),
      /必须指定单条事件/,
    );

    // Acking one specific eventId only marks that single event, leaving another event untouched
    const evA = await mgr.postMessage({ roomId, senderKind: "human", text: "消息A @反重力一号" });
    const evB = await mgr.postMessage({ roomId, senderKind: "human", text: "消息B @反重力一号" });
    const ackOne = await mgr.ackDelivery({
      roomId,
      eventId: evA.event.eventId,
      callerHostId: "antigravity",
      callerSessionId: sidAg,
      summary: "仅签收消息A",
    });
    assert.equal(ackOne.ok, true);
    assert.equal(ackOne.receipts.length, 1);
    assert.equal(ackOne.receipts[0].eventId, evA.event.eventId);
    const snapAfter = mgr.getRoomSnapshot(roomId);
    const recB = snapAfter.wakeLog.find((w) => w.eventId === evB.event.eventId);
    if (recB) assert.notEqual(recB.readConfirmed, true);
  } finally {
    mgr.dispose?.();
    try { rmSync(exoHome, { recursive: true, force: true }); } catch {}
  }
});
