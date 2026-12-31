import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createProjectRoom } from "./project-room.mjs";
import { invitationBody } from "./project-room-delivery.mjs";
import { keyOf } from "./project-room-feed.mjs";
import { participantChannel } from "../organs/team/channels.mjs";
import { buildRefAttachment, parseEta, resolveTarget } from "../scripts/exo-room.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const scriptPath = fileURLToPath(new URL("../scripts/exo-room.mjs", import.meta.url));
const now = () => new Date().toISOString();

function runCli(cmd, body, { env, cwd }) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [scriptPath, cmd], {
      env,
      cwd,
      windowsHide: true,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    proc.stdout.setEncoding("utf8");
    proc.stderr.setEncoding("utf8");
    proc.stdout.on("data", c => { out += c; });
    proc.stderr.on("data", c => { err += c; });
    proc.stdin.on("error", () => {});
    proc.once("error", reject);
    proc.once("close", code => resolve({ code, out, err }));
    proc.stdin.end(JSON.stringify(body));
  });
}

async function createRoomHarness() {
  const root = await realpath(tmpdir());
  const home = await mkdtemp(join(root, "exo-room-ergo-"));
  const projA = join(home, "proj-a");
  const projB = join(home, "proj-b");
  const runtimeFile = join(home, "runtime.json");
  await mkdir(projA, { recursive: true });
  await mkdir(projB, { recursive: true });

  const agSid = "aaaaaaaa-1111-4111-8111-111111111111";
  const codexASid = "bbbb1111-2222-4222-8222-222222222222";
  const codexBSid = "02b3c89c-3333-4333-8333-333333333333";
  const codexCSid = "03c4d9ad-4444-4444-8444-444444444444";

  const agId = keyOf("antigravity", agSid);
  const codexAId = keyOf("codex", codexASid);
  const codexBId = keyOf("codex", codexBSid);
  const codexCId = keyOf("codex", codexCSid);

  const projectEvents = new Map([[projA, []], [projB, []]]);
  const sentToRelay = [];
  const sentToCodex = [];
  const emittedEvents = [];
  let codexReplyFactory = (payload) => ({
    ok: true,
    hostId: "codex",
    sessionId: payload.sessionId,
    deliveryId: "cx-" + randomUUID().slice(0, 8),
    wakeState: "inserted",
    readConfirmed: true,
  });

  const catalog = [
    { hostId: "antigravity", id: agSid, title: "反重力主控", workspaceDir: projA, updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    { hostId: "codex", id: codexASid, title: "Codex A", workspaceDir: projA, updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    { hostId: "codex", id: codexBSid, title: "Codex B", workspaceDir: projA, updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    { hostId: "codex", id: codexCSid, title: "Codex C", workspaceDir: projB, updatedAt: now(), runState: "RUN_STATE_RUNNING" },
  ];

  const relay = {
    listAllSessions: async ({ hostId }) => ({
      ok: true,
      sessions: catalog.filter(s => s.hostId === hostId),
    }),
    roomLetters: () => [],
    getFullDelivery: () => ({}),
    ackDelivery: () => ({ ok: true }),
    sendToSession: async (args) => {
      sentToRelay.push(args);
      const deliveryId = "ag-" + randomUUID().slice(0, 8);
      return {
        ok: true,
        targetHostId: args.targetHostId,
        targetSessionId: args.targetSessionId,
        deliveryId,
        delivery: {
          deliveryId,
          targetHostId: args.targetHostId,
          targetSessionId: args.targetSessionId,
          deliveryStatus: "sent_live",
          createdAt: now(),
        },
      };
    },
  };

  const codex = {
    entryAvailable: true,
    listCodexMobile: async () => ({
      ok: true,
      sessions: catalog.filter(s => s.hostId === "codex"),
    }),
    deliverCodexRoom: async (payload) => {
      sentToCodex.push(payload);
      return codexReplyFactory(payload);
    },
    sendCodexMobile: async (payload) => {
      sentToCodex.push(payload);
      return codexReplyFactory(payload);
    },
  };

  const room = createProjectRoom({
    exoHome: home,
    workspaces: () => ({
      workspaces: [
        { workspaceDir: projA, name: "项目甲", isActive: true },
        { workspaceDir: projB, name: "项目乙", isActive: false },
      ],
    }),
    resolveProject: async (workspaceDir) => {
      const list = projectEvents.get(workspaceDir) || [];
      const timeline = {
        readAll: () => structuredClone(list),
        append: (e) => list.push(structuredClone({ ...e, id: randomUUID(), recordedAt: now(), workspaceDir })),
      };
      return {
        ok: true,
        workspaceDir,
        kernel: {
          getState: () => ({ workspaceDir, blueprint: { nodes: [] } }),
          getChassis: () => ({ timeline }),
        },
      };
    },
    getRelay: () => relay,
    getCodex: () => codex,
    allowed: () => true,
    scriptPath,
    emitEvent: (name, data) => emittedEvents.push({ name, data }),
  });

  // Enroll members in project A via project-team align events
  for (const [actor, sid] of [["antigravity", agSid], ["codex", codexASid], ["codex", codexBSid]]) {
    projectEvents.get(projA).push({
      id: randomUUID(),
      workspaceDir: projA,
      actor,
      kind: "sync",
      recordedAt: now(),
      data: { protocol: "exo.project-team.v1", participantSessionId: sid, team: { action: "align", note: "已加入项目甲" } },
    });
  }
  projectEvents.get(projB).push({
    id: randomUUID(),
    workspaceDir: projB,
    actor: "codex",
    kind: "sync",
    recordedAt: now(),
    data: { protocol: "exo.project-team.v1", participantSessionId: codexCSid, team: { action: "align", note: "已加入项目乙" } },
  });

  let origin = "";
  const server = createServer(async (req, res) => {
    const send = (code, obj) => {
      res.statusCode = code;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(obj));
    };
    if (req.url === "/health" && req.method === "GET") {
      return send(200, { ok: true, pid: process.pid, origin });
    }
    let raw = "";
    req.setEncoding("utf8");
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    if (req.url === "/api/exoskeleton/project-room") {
      const result = await room.run(body);
      return send(result.ok ? 200 : (result.status || 400), result);
    }
    if (req.url === "/api/exoskeleton/organ/call") {
      if (body.action === "help") {
        return send(200, {
          ok: true,
          via: "hot_organ",
          organId: "project-team",
          action: "help",
          workspaceDir: body.workspaceDir,
          data: { roomProtocol: { participantsOnly:true,threadHistory:true,customGroupId: true, sentRequestId: true, projectAddresses: true,
            roomDetail:true,to:true,mentionTargets:true,autoReplyTarget:true,attachments:true,keepWorking:true,done:true } },
        });
      }
      try {
        const api = {
          actor: body.actor,
          sessionId: body.sessionId,
          ws: body.workspaceDir,
          directionRef: "dir-1",
          team: { latest: false, confirmedSessions: new Set() },
          assertCurrent: () => {},
        };
        const out = await participantChannel(api, body.action, body.args || {}, { room: input => room.run(input) });
        return send(200, {
          ok: true,
          via: "hot_organ",
          organId: "project-team",
          action: body.action,
          workspaceDir: body.workspaceDir,
          data: { actor: body.actor, workspaceDir: body.workspaceDir, ...out },
        });
      } catch (e) {
        return send(400, { ok: false, error: e.message });
      }
    }
    return send(404, { ok: false, error: "not_found" });
  });

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  await writeFile(runtimeFile, JSON.stringify({ pid: process.pid, origin }));

  const baseEnv = {
    HOME: home,
    USERPROFILE: home,
    EXOSKELETON_HOME: home,
    EXOSKELETON_RUNTIME_FILE: runtimeFile,
    EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY: "0",
    EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "1",
  };
  for (const k of ["SystemRoot", "COMSPEC", "Path", "TEMP", "TMP"]) {
    if (process.env[k]) baseEnv[k] = process.env[k];
  }

  const cliAs = (actor, cmd, payload) => {
    const idEnv = actor === "antigravity"
      ? { ANTIGRAVITY_CONVERSATION_ID: agSid }
      : { CODEX_THREAD_ID: actor === "codexB" ? codexBSid : actor === "codexC" ? codexCSid : codexASid };
    return runCli(cmd, payload, { env: { ...baseEnv, ...idEnv }, cwd: home });
  };

  return {
    root, home, projA, projB, origin, room,
    agSid, codexASid, codexBSid, codexCSid,
    agId, codexAId, codexBId, codexCId,
    sentToRelay, sentToCodex, emittedEvents,
    setCodexReplyFactory(fn) { codexReplyFactory = fn; },
    cliAs,
    async close() {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      if (dirname(home) === root) await rm(home, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

test("精简来信卡片：300 字常规消息 < 800 字（较 5950 字样板缩减 > 85%），join 仍保留接班快照，附件直出绝对路径", async () => {
  const sample300 = "请帮我核对右侧面板的布局收敛方案，我们现在要把输入栏默认压成单行，把群管理入口收进设置按钮，同时确保贴图与拖拽上传按需出现，不挤占半屏消息区高度。".repeat(4).slice(0, 300);
  const absImg = "C:/demo/room-uploads/att-demo01.png";
  const regular = invitationBody({
    message: {
      id: "room-abc12345",
      kind: "group",
      fromId: "p-1234567890123456789012",
      from: "Codex · bbbb1111…2222",
      text: sample300,
      attachments: [{ id: "att-1", name: "layout.png", kind: "image", path: absImg }],
    },
    snapshot: "",
    replyPreview: "机主: 先看右边再定稿",
    ws: "group-abcd1234",
    global: false,
    isCustomGroup: true,
    roomTitle: "交互优化群",
    scriptPath: "C:/exo/scripts/exo-room.mjs",
  }, "antigravity");

  assert.ok(regular.length < 550, `Expected compact pure-human invitationBody < 550 chars, got ${regular.length}`);
  assert.ok((1 - regular.length / 5950) > 0.90, `Expected > 90% reduction vs 5950-char bloat, got ${regular.length}`);
  assert.match(regular, /^【@你】Codex 在「交互优化群」回复你：\n/);
  assert.ok(regular.includes(`附件：layout.png（图片，本机路径：${absImg}）`), "Attachment line must expose readable name and local path for Agent read_file");
  assert.ok(regular.includes("回复上文：机主: 先看右边再定稿") || regular.includes("回复上文：机主：先看右边再定稿"));
  assert.doesNotMatch(regular, /\[外骨骼群聊|exo-room\.mjs|room-abc12345|bbbb1111…2222|group-abcd1234/);
  assert.doesNotMatch(regular, /本群接班资料/);

  const joinSnapshot = "【项目背景】\n" + "历史讨论上下文摘要。".repeat(40);
  const joinCard = invitationBody({
    message: {
      id: "room-join0001",
      kind: "join",
      fromId: "owner",
      from: "机主",
      text: "邀请 Codex · bbbb1111…2222 加入本群，并交接当前上下文。",
    },
    snapshot: joinSnapshot,
    ws: "group-abcd1234",
    global: false,
    isCustomGroup: true,
    roomTitle: "交互优化群",
    scriptPath: "C:/exo/scripts/exo-room.mjs",
  }, "codex");

  assert.ok(joinCard.includes("【本群接班资料，作为上下文读取】"));
  assert.ok(joinCard.includes(joinSnapshot));

  // Verify end-to-end delivery from createProjectRoom omits 5KB snapshot on regular replies
  const h = await createRoomHarness();
  try {
    const cg = await h.room.run({
      action: "create_group",
      title: "瘦身实测群",
      memberIds: [h.agId, h.codexAId],
      requestId: "cg-slim",
    });
    const realImg = join(h.home, "spec.png");
    await writeFile(realImg, Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      "base64",
    ));
    const sent = await h.room.run({
      action: "send",
      workspaceDir: cg.workspaceDir,
      targets: [h.codexAId],
      text: sample300,
      attachments: [{ id: "att-2", name: "spec.png", kind: "image", path: realImg }],
      requestId: "slim-msg-1",
    });
    assert.equal(sent.ok, true);
    assert.equal(h.sentToCodex.length, 1);
    const storedPath = sent.message.attachments?.[0]?.path;
    assert.ok(storedPath && storedPath.includes("room-uploads"), "Attachment must be ingested into room-uploads");
    const deliveredText = h.sentToCodex[0].text;
    assert.ok(deliveredText.length < 600, `Delivered room card too long: ${deliveredText.length}`);
    assert.ok(deliveredText.includes(`附件：spec.png（图片，本机路径：${storedPath}）`));
    assert.equal(h.sentToCodex[0].attachments?.[0]?.path, storedPath, "Structured payload must keep absolute attachment path");
    assert.doesNotMatch(deliveredText, /本群接班资料/);
  } finally {
    await h.close();
  }
});

test("reply 省略 workspaceDir 与 requestId 时自动找群、自动通知原作者并保持 keepWorking；done 显式结单与静默结单", async () => {
  const h = await createRoomHarness();
  try {
    const cg = await h.room.run({
      action: "create_group",
      title: "回复与结单群",
      memberIds: [h.agId, h.codexAId],
      requestId: "cg-reply-done",
    });
    const gid = cg.workspaceDir;

    // 1. Antigravity declares active work via `doing`
    const doingRes = await h.cliAs("antigravity", "doing", {
      workspaceDir: gid,
      task: "验证新方案与回归测试",
      eta: "5m",
    });
    assert.equal(doingRes.code, 0, doingRes.err);
    const doingJson = JSON.parse(doingRes.out);
    assert.equal(doingJson.ok, true);
    assert.equal(doingJson.workStatus.scope, "medium");
    assert.equal(doingJson.workStatus.etaMinutes, 5);

    // 2. Codex posts a peer message in the custom group
    const peerMsg = await h.room.run({
      action: "send",
      workspaceDir: gid,
      actor: "codex",
      sessionId: h.codexASid,
      text: "请先试一下单行输入栏方案，看看有没有回归。",
      requestId: "cx-ask-1",
    });
    assert.equal(peerMsg.ok, true);
    const beforeCodexDeliveries = h.sentToCodex.length;

    // 3. Antigravity calls `reply` with ONLY { replyTo, text } (no workspaceDir, no requestId!)
    const replyRes = await h.cliAs("antigravity", "reply", {
      replyTo: peerMsg.message.id,
      text: "我先试一下，正在跑对照测试。",
    });
    assert.equal(replyRes.code, 0, replyRes.err);
    const replyJson = JSON.parse(replyRes.out);
    assert.equal(replyJson.ok, true);
    assert.equal(replyJson.workspaceDir, gid);
    assert.equal(replyJson.deliveryMode, "addressed");
    assert.equal(replyJson.recipientCount, 1);
    assert.equal(replyJson.message.targets[0].id, h.codexAId);
    assert.equal(replyJson.message.keepWorking, true);
    assert.equal(h.sentToCodex.length, beforeCodexDeliveries + 1, "Peer author must be notified automatically");

    // Active work MUST remain open because intermediate reply sets keepWorking: true
    const histAfterReply = await h.room.run({ action: "history", workspaceDir: gid });
    assert.equal(histAfterReply.activeWork?.length, 1);
    assert.equal(histAfterReply.activeWork[0].participantId, h.agId);

    // 4. `reply` with quiet: true does NOT auto-notify peer author
    const quietRes = await h.cliAs("antigravity", "reply", {
      replyTo: peerMsg.message.id,
      text: "顺手补一条静默记录。",
      quiet: true,
    });
    assert.equal(quietRes.code, 0, quietRes.err);
    const quietJson = JSON.parse(quietRes.out);
    assert.equal(quietJson.deliveryMode, "shared");
    assert.equal(quietJson.recipientCount, 0);
    assert.equal(h.sentToCodex.length, beforeCodexDeliveries + 1);

    // 5. `done` with text (omitting workspaceDir & requestId) notifies author and closes active work
    const doneRes = await h.cliAs("antigravity", "done", {
      replyTo: peerMsg.message.id,
      text: "对照测试全部通过，已经收口。",
    });
    assert.equal(doneRes.code, 0, doneRes.err);
    const doneJson = JSON.parse(doneRes.out);
    assert.equal(doneJson.ok, true);
    assert.equal(doneJson.message.done, true);
    assert.equal(doneJson.message.targets[0].id, h.codexAId);
    assert.equal(h.sentToCodex.length, beforeCodexDeliveries + 2);

    const histAfterDone = await h.room.run({ action: "history", workspaceDir: gid });
    assert.equal(histAfterDone.activeWork, undefined, "done with text must close active work");

    // 6. `done` without text silently closes active work without spamming chat
    const doing2 = await h.cliAs("antigravity", "doing", {
      workspaceDir: gid,
      task: "整理文档备注",
      eta: "15分钟",
    });
    assert.equal(doing2.code, 0, doing2.err);
    assert.equal(JSON.parse(doing2.out).workStatus.scope, "long");
    assert.equal(JSON.parse(doing2.out).workStatus.etaMinutes, 15);

    const msgCountBeforeSilentDone = (await h.room.run({ action: "history", workspaceDir: gid })).messages.length;
    const silentDone = await h.cliAs("antigravity", "done", { workspaceDir: gid });
    assert.equal(silentDone.code, 0, silentDone.err);
    assert.equal(JSON.parse(silentDone.out).workStatus.done, true);

    const histAfterSilentDone = await h.room.run({ action: "history", workspaceDir: gid });
    assert.equal(histAfterSilentDone.activeWork, undefined);
    assert.equal(histAfterSilentDone.messages.length, msgCountBeforeSilentDone, "Silent done must not add chat spam");

    // 7. `reply` with done: true returns workClosed: true and clear workNote to avoid duplicate done calls
    await h.cliAs("antigravity", "doing", { workspaceDir: gid, task: "一步回复并结单", eta: "3m" });
    const replyDone = await h.cliAs("antigravity", "reply", {
      replyTo: peerMsg.message.id,
      text: "已完成并在本条回复直接结单。",
      done: true,
    });
    assert.equal(replyDone.code, 0, replyDone.err);
    const replyDoneJson = JSON.parse(replyDone.out);
    assert.equal(replyDoneJson.ok, true);
    assert.equal(replyDoneJson.workClosed, true);
    assert.match(replyDoneJson.workNote, /已同时结单/);
    const histAfterReplyDone = await h.room.run({ action: "history", workspaceDir: gid });
    assert.equal(histAfterReplyDone.activeWork, undefined);
  } finally {
    await h.close();
  }
});

test("buildRefAttachment 严拒不存在/空文件/目录，并校验图片魔数防伪装扩展名", async () => {
  const root = await realpath(tmpdir());
  const home = await mkdtemp(join(root, "exo-ref-magic-"));
  try {
    // 1. Missing file must be rejected cleanly (never forge a mutable path attachment)
    await assert.rejects(
      buildRefAttachment(join(home, "nonexistent.png"), { exoHome: home }),
      /不存在或不是普通文件/,
    );
    // 2. Directory must be rejected
    await assert.rejects(
      buildRefAttachment(home, { exoHome: home }),
      /不存在或不是普通文件/,
    );
    // 3. Empty 0-byte file must be rejected
    const emptyFile = join(home, "empty.txt");
    await writeFile(emptyFile, Buffer.alloc(0));
    await assert.rejects(
      buildRefAttachment(emptyFile, { exoHome: home }),
      /1 字节至 20MB/,
    );
    // 4. Plain text disguised as .png must downgrade honestly to kind="file", mime="application/octet-stream"
    const fakePng = join(home, "disguised.png");
    await writeFile(fakePng, Buffer.from("普通文本不是图片"));
    const fakeAtt = await buildRefAttachment(fakePng, { exoHome: home });
    assert.equal(fakeAtt.kind, "file");
    assert.equal(fakeAtt.mime, "application/octet-stream");
    assert.notEqual(fakeAtt.path, fakePng);
  } finally {
    if (dirname(home) === root) await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("doing 精准解析紧凑 ETA 字符串（5m / 15分钟 / 约3分钟 / 1h / 90s / 范围）", () => {
  assert.deepEqual(parseEta({ eta: "2m" }), { scope: "short", etaMinutes: 2, etaText: "约 2 分钟" });
  assert.deepEqual(parseEta({ eta: "90s" }), { scope: "short", etaMinutes: 1.5, etaText: "约 90 秒" });
  assert.deepEqual(parseEta({ eta: "5m" }), { scope: "medium", etaMinutes: 5, etaText: "约 5 分钟" });
  assert.deepEqual(parseEta({ eta: "10min" }), { scope: "medium", etaMinutes: 10, etaText: "约 10 分钟" });
  assert.deepEqual(parseEta({ eta: "约3分钟" }), { scope: "medium", etaMinutes: 3, etaText: "约3分钟" });
  assert.deepEqual(parseEta({ eta: "15分钟" }), { scope: "long", etaMinutes: 15, etaText: "约 15 分钟" });
  assert.deepEqual(parseEta({ eta: "1h" }), { scope: "long", etaMinutes: 60, etaText: "约 1 小时" });
  assert.deepEqual(parseEta({ eta: "6~8分钟" }), { scope: "medium", etaMinutes: 8, etaText: "6~8分钟" });
  assert.deepEqual(parseEta({}), { scope: "medium" });
  assert.deepEqual(parseEta({ eta: "5m", scope: "long" }), { scope: "long", etaMinutes: 5, etaText: "约 5 分钟" });
});

test("pass 模糊目标解析与 2 行精简转发，遇歧义干净报错列出候选且不误发", async () => {
  // Unit-level fuzzy & ambiguity checks (including Chinese name substrings)
  const selfId = "p-0000000000000000000000";
  const roster = [
    { id: selfId, hostId: "antigravity", name: "反重力 · 主控", self: true, canSend: true },
    { id: "p-1111111111111111111111", hostId: "antigravity", name: "反重力 · 化学合成", sessionHint: "aaaa1111…1111", canSend: true },
    { id: "p-2222222222222222222222", hostId: "antigravity", name: "反重力 · 化学分析", sessionHint: "bbbb2222…2222", canSend: true },
    { id: "p-3333333333333333333333", hostId: "codex", name: "Codex · bbbb1111…2222", sessionHint: "bbbb1111…2222", canSend: true },
  ];
  assert.equal(resolveTarget(roster, "合成", selfId).target?.id, "p-1111111111111111111111");
  assert.equal(resolveTarget(roster, "bbbb1111", selfId).target?.id, "p-3333333333333333333333");
  assert.equal(resolveTarget(roster, "codex", selfId).target?.id, "p-3333333333333333333333");
  const ambig = resolveTarget(roster, "化学", selfId);
  assert.equal(ambig.ok, false);
  assert.equal(ambig.ambiguous, true);
  assert.equal(ambig.candidates.length, 2);
  assert.match(ambig.error, /化学合成/);
  assert.match(ambig.error, /化学分析/);

  // End-to-end CLI `pass` without workspaceDir or requestId
  const h = await createRoomHarness();
  try {
    const cg = await h.room.run({
      action: "create_group",
      title: "转发实测群",
      memberIds: [h.agId, h.codexAId, h.codexBId],
      requestId: "cg-pass",
    });
    const gid = cg.workspaceDir;
    const longOriginal = "这是机主给出的一段详细需求说明，包含多处背景和边界约束。".repeat(30);
    const orig = await h.room.run({
      action: "send",
      workspaceDir: gid,
      text: longOriginal,
      requestId: "owner-long-1",
    });
    assert.equal(orig.ok, true);

    // Ambiguous target "codex" (both codexA and codexB are in room) must fail cleanly without sending
    const badPass = await h.cliAs("antigravity", "pass", {
      messageId: orig.message.id,
      to: "codex",
      note: "请复核",
    });
    assert.notEqual(badPass.code, 0);
    assert.match(badPass.err, /匹配到多位成员/);
    assert.equal(h.sentToCodex.length, 0);

    // Unambiguous session prefix "bbbb1111" resolves room automatically and forwards compact 2-line pointer
    const okPass = await h.cliAs("antigravity", "pass", {
      messageId: orig.message.id,
      to: "bbbb1111",
      note: "请重点看边界约束",
    });
    assert.equal(okPass.code, 0, okPass.err);
    const passJson = JSON.parse(okPass.out);
    assert.equal(passJson.ok, true);
    assert.equal(passJson.workspaceDir, gid);
    assert.equal(passJson.forwardedFrom, orig.message.id);
    assert.equal(passJson.target.id, h.codexAId);
    assert.equal(passJson.message.replyTo, orig.message.id);
    assert.equal(passJson.message.targets.length, 1);
    assert.equal(passJson.message.targets[0].id, h.codexAId);
    const lines = passJson.message.text.split("\n");
    assert.equal(lines.length, 2, "Forward pointer must be a crisp 2-line message");
    assert.ok(passJson.message.text.length < 300, `Forward message should not copy full history (${passJson.message.text.length} chars)`);
    assert.ok(passJson.message.text.includes(orig.message.id));
    assert.equal(h.sentToCodex.length, 1);
    assert.equal(h.sentToCodex[0].sessionId, h.codexASid);
  } finally {
    await h.close();
  }
});

test("discuss 明确选择自建群与总群、自动匹配唯一项目群、附带 refPath 指针并返回回链锚点", async () => {
  const h = await createRoomHarness();
  try {
    // Custom group has ONLY ag + codexA
    const cg = await h.room.run({
      action: "create_group",
      title: "双人专群",
      memberIds: [h.agId, h.codexAId],
      requestId: "cg-discuss",
    });
    const gid = cg.workspaceDir;

    // Create a real temp image file as refPath
    const refFile = join(h.home, "right-panel.png");
    const v2Bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x02]);
    const v3Bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x03]);
    const v2Sha = createHash("sha256").update(v2Bytes).digest("hex");
    await writeFile(refFile, v2Bytes);

    // Multiple shared rooms must not silently choose the audience.
    const ambiguous = await h.cliAs("antigravity", "discuss", {to:"bbbb1111",topic:"不要猜哪个群"});
    assert.notEqual(ambiguous.code, 0);
    assert.equal(h.sentToCodex.length, 0);
    const d1 = await h.cliAs("antigravity", "discuss", {
      to: "bbbb1111",
      topic: "讨论右边栏压缩方案",
      refPath: refFile,
      quote: "按第二张，只看右边",
      workspaceDir: gid, requestId: "discuss-ref-v2",
    });
    assert.equal(d1.code, 0, d1.err);
    const j1 = JSON.parse(d1.out);
    assert.equal(j1.ok, true);
    assert.equal(j1.workspaceDir, gid, "Must honor explicitly selected group");
    assert.equal(j1.target.id, h.codexAId);
    assert.ok(j1.messageId.startsWith("room-"));
    assert.ok(j1.roomAnchor.includes("双人专群"));
    assert.ok(j1.roomAnchor.includes(j1.messageId));
    assert.ok(j1.roomAnchor.includes("/rooms?workspaceDir="));
    assert.deepEqual(j1.waitingHostTargets, []);
    assert.equal(j1.message.attachments.length, 1);
    const att1 = j1.message.attachments[0];
    assert.equal(att1.kind, "image");
    assert.equal(att1.id, `att-${v2Sha.slice(0, 16)}`);
    assert.equal(att1.sha256, v2Sha);
    assert.notEqual(att1.path, refFile, "Attachment path must be immutable content-addressed copy, not mutable working copy");
    assert.ok(att1.path.includes(`sha-${v2Sha.slice(0, 24)}.png`));
    assert.ok(h.sentToCodex.at(-1).text.includes(`附件：right-panel.png（图片，本机路径：${att1.path}）`), "Wake text should list readable attachment name and local path");
    assert.equal(h.sentToCodex.at(-1).attachments?.[0]?.path, att1.path, "Structured payload must carry immutable attachment path for read_file");

    // 1b. Retrying discuss(refPath) with same requestId must be idempotent (replay: true)
    const d1Retry = await h.cliAs("antigravity", "discuss", {
      to: "bbbb1111",
      topic: "讨论右边栏压缩方案",
      refPath: refFile,
      quote: "按第二张，只看右边",
      workspaceDir: gid, requestId: "discuss-ref-v2",
    });
    assert.equal(d1Retry.code, 0, d1Retry.err);
    const j1Retry = JSON.parse(d1Retry.out);
    assert.equal(j1Retry.ok, true);
    assert.equal(j1Retry.replay, true);
    assert.equal(j1Retry.messageId, j1.messageId);

    // 1c. Overwriting refFile with v3 must NOT mutate the v2 attachment referenced by j1
    await writeFile(refFile, v3Bytes);
    const savedBytes = await readFile(att1.path);
    assert.deepEqual(savedBytes, v2Bytes, "Immutable attachment must still return v2 bytes after refPath is overwritten to v3");

    // 2. codexB is NOT in custom group, IS in shared project A and @all -> MUST prefer shared project A!
    const d2 = await h.cliAs("antigravity", "discuss", {
      to: "02b3c89c",
      topic: "项目甲接口对齐",
    });
    assert.equal(d2.code, 0, d2.err);
    const j2 = JSON.parse(d2.out);
    assert.equal(j2.ok, true);
    assert.equal(j2.workspaceDir, h.projA, "Must prefer shared project room over @all");
    assert.equal(j2.target.id, h.codexBId);
    assert.ok(j2.roomAnchor.includes(j2.messageId));

    // 3. codexC is ONLY in project B (self is NOT in project B), both are active in @all -> only an explicit @all can publish there.
    const d3 = await h.cliAs("antigravity", "discuss", {
      workspaceDir: "@all", to: "03c4d9ad",
      topic: "跨项目请教一个协议细节",
    });
    assert.equal(d3.code, 0, d3.err);
    const j3 = JSON.parse(d3.out);
    assert.equal(j3.ok, true);
    assert.equal(j3.workspaceDir, "@all", "Must fall back to @all when no custom or project room is shared");
    assert.equal(j3.target.id, h.codexCId);
  } finally {
    await h.close();
  }
});

test("ask 一键举手请机主拍板且不误关活跃工作；waiting_host 在 CLI 与 room_send 通道均显性告警", async () => {
  const h = await createRoomHarness();
  try {
    const cg = await h.room.run({
      action: "create_group",
      title: "拍板与告警群",
      memberIds: [h.agId, h.codexAId],
      requestId: "cg-ask-wait",
    });
    const gid = cg.workspaceDir;

    // Declare active work first
    const d = await h.cliAs("antigravity", "doing", { workspaceDir: gid, task: "对比两套方案", eta: "8m" });
    assert.equal(d.code, 0, d.err);

    // Peer posts message
    const peer = await h.room.run({
      action: "send",
      workspaceDir: gid,
      actor: "codex",
      sessionId: h.codexASid,
      text: "两个方案各有利弊，建议让机主拍板。",
      requestId: "cx-wait-origin",
    });

    // `ask` omits workspaceDir & requestId, sets needsHuman + keepWorking
    const askRes = await h.cliAs("antigravity", "ask", {
      replyTo: peer.message.id,
      text: "方案 A 省事，方案 B 更彻底，请机主拍板选哪条？",
      milestone: "方案定案",
    });
    assert.equal(askRes.code, 0, askRes.err);
    const askJson = JSON.parse(askRes.out);
    assert.equal(askJson.ok, true);
    assert.equal(askJson.message.needsHuman, true);
    assert.equal(askJson.message.keepWorking, true);
    assert.equal(askJson.message.milestone, "方案定案");
    assert.ok(h.emittedEvents.some(e => e.name === "room.needs_human"));
    const hist = await h.room.run({ action: "history", workspaceDir: gid });
    assert.equal(hist.activeWork?.length, 1, "ask must keep active work open");

    // Simulate Codex returning waiting_host (idle session without background receive enabled)
    h.setCodexReplyFactory((payload) => ({
      ok: true,
      hostId: "codex",
      sessionId: payload.sessionId,
      deliveryId: "cx-wait-" + randomUUID().slice(0, 6),
      wakeState: "waiting_host",
      deliveryStatus: "waiting_host",
    }));

    // 1. CLI `reply` surfaces prominent notDelivered + waitingHostTargets + honest deliveryNote
    const waitReply = await h.cliAs("antigravity", "reply", {
      replyTo: peer.message.id,
      text: "我已补好证据，请你复核。",
    });
    assert.equal(waitReply.code, 0, waitReply.err);
    const waitJson = JSON.parse(waitReply.out);
    assert.equal(waitJson.ok, true);
    assert.equal(waitJson.notDelivered, true);
    assert.equal(waitJson.waitingHostTargets.length, 1);
    assert.equal(waitJson.waitingHostTargets[0].id, h.codexAId);
    assert.match(waitJson.deliveryNote, /尚未送进对方会话|允许后台接收/);

    // 2. CLI `discuss` also surfaces waiting_host honestly
    const waitDiscuss = await h.cliAs("antigravity", "discuss", {
      to: "bbbb1111",
      workspaceDir: gid, topic: "确认上线前清单",
    });
    assert.equal(waitDiscuss.code, 0, waitDiscuss.err);
    const waitDiscussJson = JSON.parse(waitDiscuss.out);
    assert.equal(waitDiscussJson.notDelivered, true);
    assert.equal(waitDiscussJson.waitingHostTargets.length, 1);
    assert.match(waitDiscussJson.deliveryNote, /尚未送进对方会话|允许后台接收/);

    // 3. `organs/team/channels.mjs` room_send accepts new optional fields & preserves waiting_host warning
    const noteFile = join(h.home, "note.md");
    await writeFile(noteFile, "channel attachment note\n", "utf8");
    const chanRes = await participantChannel(
      {
        actor: "antigravity",
        sessionId: h.agSid,
        ws: h.projA,
        directionRef: "dir-1",
        team: { latest: false, confirmedSessions: new Set() },
        assertCurrent: () => {},
      },
      "room_send",
      {
        text: "通过项目通道直接点名且附带新字段",
        requestId: "chan-ergo-1",
        keepWorking: true,
        mentionTargets: [h.codexAId],
        attachments: [{ id: "att-ch", name: "note.md", kind: "file", path: noteFile }],
      },
      { room: input => h.room.run(input) },
    );
    assert.equal(chanRes.room.ok, true);
    assert.equal(chanRes.room.notDelivered, true);
    assert.equal(chanRes.room.waitingHostTargets.length, 1);
    assert.equal(chanRes.room.waitingHostTargets[0].id, h.codexAId);
    assert.match(chanRes.room.deliveryNote, /尚未送进对方会话/);
    assert.equal(chanRes.room.message.keepWorking, true);
    assert.equal(chanRes.room.message.attachments.length, 1);
  } finally {
    await h.close();
  }
});
