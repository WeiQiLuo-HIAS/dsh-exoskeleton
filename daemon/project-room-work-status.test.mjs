import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProjectRoom } from "./project-room.mjs";
import { renderProjectRoom } from "./project-room-page.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("群成员非短程任务性质与预计用时声明：status 独立声明、reply 附带 nextWork、自动结单、显式 done 结单与重启持久", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-room-work-status-"));
  const ws = join(root, "proj-a");
  const agSid = "11111111-1111-4111-8111-111111111111";
  const codexSid = "22222222-2222-4222-8222-222222222222";
  const events = [];

  const makeRoom = () => createProjectRoom({
    exoHome: root,
    workspaces: () => ({ workspaces: [{ workspaceDir: ws, name: "演示项目", isActive: true }] }),
    resolveProject: () => ({ workspaceDir: ws, kernel: { getState: () => ({}) }, timeline: { readAll: () => [], append: () => {} } }),
    getRelay: () => ({
      listAllSessions: async ({ hostId }) => hostId === "antigravity"
        ? { ok: true, sessions: [{ id: agSid, title: "反重力主控", workspaceDir: ws, active: true }] }
        : { ok: true, sessions: [] },
      ackDelivery: () => {},
      getFullDelivery: () => ({}),
    }),
    getCodex: () => ({
      entryAvailable: true,
      listCodexMobile: async () => ({
        ok: true,
        sessions: [{ id: codexSid, title: "Codex 开发", workspaceDir: ws, active: true }],
      }),
    }),
    allowed: () => true,
    scriptPath: join(root, "scripts", "exo-room.mjs"),
    emitEvent: (name, data) => events.push({ name, data }),
  });

  try {
    const room = makeRoom();

    // 1. Create a custom group containing both sessions
    const ov = await room.run({ action: "projects", summary: "overview" });
    const memberIds = ov.directory.map((d) => d.id);
    assert.equal(memberIds.length, 2);
    const created = await room.run({ action: "create_group", title: "双端联调群", memberIds, requestId: "cg-1" });
    assert.equal(created.ok, true);
    const gid = created.workspaceDir;

    // 2. Agent declares a long-running task via action="status" (no noisy chat bubble added!)
    const st1 = await room.run({
      action: "status",
      workspaceDir: gid,
      actor: "antigravity",
      sessionId: agSid,
      scope: "long",
      task: "跑全量双端回归与真浏览器截图复核",
      etaMinutes: 8,
      etaText: "约 6~8 分钟",
      requestId: "st-req-1",
    });
    assert.equal(st1.ok, true);
    assert.equal(st1.workStatus.scope, "long");
    assert.equal(st1.workStatus.scopeLabel, "长程任务");
    assert.equal(st1.workStatus.etaMinutes, 8);
    assert.equal(st1.workStatus.done, false);

    // Idempotent replay with same requestId
    const st1Replay = await room.run({
      action: "status",
      workspaceDir: gid,
      actor: "antigravity",
      sessionId: agSid,
      scope: "long",
      task: "跑全量双端回归与真浏览器截图复核",
      etaMinutes: 8,
      etaText: "约 6~8 分钟",
      requestId: "st-req-1",
    });
    assert.equal(st1Replay.ok, true);
    assert.equal(st1Replay.replay, true);

    // Owner history sees activeWork & participant workDeclaration & busy=true, without adding extra chat message
    const h1 = await room.run({ action: "history", workspaceDir: gid });
    assert.equal(h1.ok, true);
    assert.equal(h1.messages.length, 1); // only the system create_group message
    assert.equal(h1.activeWork.length, 1);
    assert.equal(h1.activeWork[0].scope, "long");
    assert.equal(h1.activeWork[0].task, "跑全量双端回归与真浏览器截图复核");
    const agPart = h1.participants.find((p) => p.hostId === "antigravity");
    assert.equal(agPart.busy, true);
    assert.equal(agPart.liveState, "working");
    assert.ok(agPart.activityText.includes("长程任务"));
    assert.ok(events.some((e) => e.name === "room.updated" && e.data.reason === "work_status"));

    // 3. Codex sends a message with attached nextWork (one-shot speech + medium task declaration)
    const msgWithWork = await room.run({
      action: "send",
      workspaceDir: gid,
      actor: "codex",
      sessionId: codexSid,
      text: "先同步结论，接下来我继续跑扩展回放。",
      nextWork: { scope: "medium", task: "运行 room_replay.py --extended 12 项验收", etaMinutes: 3 },
      requestId: "cx-msg-1",
    });
    assert.equal(msgWithWork.ok, true);
    assert.equal(msgWithWork.message.nextWork.scope, "medium");
    assert.equal(msgWithWork.message.nextWork.messageId, msgWithWork.message.id);
    assert.equal(msgWithWork.message.nextWork.etaText, "约 3 分钟");

    // Restart persistence check: fresh room instance still sees both active work declarations
    const freshRoom = makeRoom();
    const h2 = await freshRoom.run({ action: "history", workspaceDir: gid });
    assert.equal(h2.activeWork.length, 2);

    // 4. Antigravity posts final result without nextWork -> automatically finishes its declaration!
    const agDoneMsg = await freshRoom.run({
      action: "send",
      workspaceDir: gid,
      actor: "antigravity",
      sessionId: agSid,
      text: "全量回归和真浏览器截图全部通过。",
      requestId: "ag-done-1",
    });
    assert.equal(agDoneMsg.ok, true);
    const h3 = await freshRoom.run({ action: "history", workspaceDir: gid });
    assert.equal(h3.activeWork.length, 1);
    assert.equal(h3.activeWork[0].hostId, "codex");

    // 5. Codex explicitly marks scope="done" -> activeWork clears cleanly
    const cxDone = await freshRoom.run({
      action: "status",
      workspaceDir: gid,
      actor: "codex",
      sessionId: codexSid,
      scope: "done",
      requestId: "cx-done-1",
    });
    assert.equal(cxDone.ok, true);
    assert.equal(cxDone.workStatus.done, true);
    const h4 = await freshRoom.run({ action: "history", workspaceDir: gid });
    assert.equal(h4.activeWork, undefined);

    // 6. Invalid scope / missing task rejected cleanly
    const badScope = await freshRoom.run({
      action: "status",
      workspaceDir: gid,
      actor: "codex",
      sessionId: codexSid,
      scope: "forever",
      task: "x",
      requestId: "bad-1",
    });
    assert.equal(badScope.ok, false);
    assert.equal(badScope.status, 400);

    const missingTask = await freshRoom.run({
      action: "status",
      workspaceDir: gid,
      actor: "codex",
      sessionId: codexSid,
      scope: "medium",
      requestId: "bad-2",
    });
    assert.equal(missingTask.ok, false);
    assert.equal(missingTask.status, 400);

    // 7. Rendered room HTML includes #workStatusBar and work-decl-box support
    const html = renderProjectRoom();
    assert.ok(html.includes('id="workStatusBar"'));
    assert.ok(html.includes("renderActiveWorkBar"));
    assert.ok(html.includes("work-decl-box"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
