// R2 regression suite: pure-human direct delivery, zero-config readable identities
// with historical dynamic projection, zero-arg/indexed auto-reply (Codex joint test #2),
// optional detail pass-through, and clean human-facing roomRecords.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { appendFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createProjectRoom } from "./project-room.mjs";
import { dispatchRoom, invitationBody } from "./project-room-delivery.mjs";
import { keyOf } from "./project-room-feed.mjs";
import { roomRecords } from "./project-room-records.mjs";
import { participantChannel } from "../organs/team/channels.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const scriptPath = fileURLToPath(new URL("../scripts/exo-room.mjs", import.meta.url));
const now = () => new Date().toISOString();

const SHORT_HEX_RE = /\b[a-f0-9]{6,}[…\.]{1,3}[a-f0-9]{2,}\b/i;
const UUID_RE = /\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b/i;
const ROOM_ID_RE = /\broom-[a-f0-9-]{8,}\b/i;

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

test("R2-1: invitationBody 首尾零十六进制/UUID/脚本路径，保留正文与可选 detail，绝不误洗用户正文，底层结构化参数 100% 完整", async () => {
  // User-authored text containing intentional UUID & path MUST NOT be scrubbed!
  const userText = "请帮我核对 11112222-3333-4444-8555-66667777aaaa 对应的配置文件 C:/demo/spec.md，结论很明确。";
  const detail = "涉及位置：\n- daemon/project-room.mjs:120-165\n- daemon/project-room-feed.mjs:40-98";
  const absAttachment = "C:/Users/demo/.exoskeleton/room-uploads/sha-abcdef0123456789abcdef01.png";

  const rendered = invitationBody({
    message: {
      id: "room-11111111-2222-4333-8444-555555555555",
      kind: "group",
      fromId: "p-1111111111111111111111",
      from: "Codex · aaaa1111…bbbb",
      replyTo: "room-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      text: userText,
      detail,
      attachments: [{ id: "att-1", name: "设计图.png", kind: "image", path: absAttachment }],
    },
    snapshot: "",
    replyPreview: "反重力 · 11112222…aaaa: 先确认一下人机分离方案再动手",
    ws: "group-deadbeef",
    global: false,
    isCustomGroup: true,
    roomTitle: "架构联调群",
    scriptPath: "C:/Users/demo/project/scripts/exo-room.mjs",
  }, "codex");

  const lines = rendered.split("\n");
  assert.equal(lines[0], "【@你】Codex 在「架构联调群」回复你：");
  assert.equal(lines[1], userText, "User/agent authored body must remain verbatim without regex scrubbing");
  assert.ok(rendered.includes("回复上文：反重力：先确认一下人机分离方案再动手"));
  assert.ok(rendered.includes(`附件：设计图.png（图片，本机路径：${absAttachment}）`));
  assert.ok(rendered.includes("补充技术明细："));
  assert.ok(rendered.includes(detail));

  // Outside userText & attachment local path, zero machine headers, hex IDs, UUIDs, or script paths
  const shellOnly = rendered.replace(userText, "").replace(absAttachment, "");
  assert.doesNotMatch(shellOnly, /\[外骨骼群聊|exo-room\.mjs|node\s+"/);
  assert.doesNotMatch(shellOnly, SHORT_HEX_RE);
  assert.doesNotMatch(shellOnly, UUID_RE);
  assert.doesNotMatch(shellOnly, ROOM_ID_RE);
  assert.doesNotMatch(shellOnly, /group-deadbeef/);

  // Verify dispatchRoom preserves full structured parameters for Codex and Relay
  const codexCalls = [];
  const relayCalls = [];
  const msgObj = {
    id: "room-99999999-8888-4777-8666-555555555555",
    kind: "group",
    fromId: "owner",
    from: "机主",
    replyTo: "room-00000000-1111-4222-8333-444444444444",
    text: "请核对设计图",
    detail,
    attachments: [{ id: "att-1", name: "设计图.png", kind: "image", path: absAttachment }],
  };
  await dispatchRoom(
    { hostId: "codex", id: "p-cx", sid: "11111111-1111-4111-8111-111111111111", canSend: true, nativeDir: "C:/proj" },
    { message: msgObj, snapshot: "", replyPreview: "机主：上文", ws: "group-deadbeef", request: "req-1", global: false, isCustomGroup: true, roomTitle: "架构联调群" },
    {
      allowed: () => true,
      scriptPath,
      getCodex: () => ({
        deliverCodexRoom: async payload => {
          codexCalls.push(payload);
          return { ok: true, hostId: "codex", sessionId: payload.sessionId, deliveryId: "cx-1", wakeState: "inserted", readConfirmed: true };
        },
      }),
    },
  );
  assert.equal(codexCalls.length, 1);
  assert.equal(codexCalls[0].roomId, "group-deadbeef");
  assert.equal(codexCalls[0].roomMessageId, msgObj.id);
  assert.equal(codexCalls[0].replyTo, msgObj.replyTo);
  assert.equal(codexCalls[0].detail, detail);
  assert.equal(codexCalls[0].attachments[0].path, absAttachment);
  assert.match(codexCalls[0].text, /^【@你】机主 在「架构联调群」回复你：\n请核对设计图/);

  await dispatchRoom(
    { hostId: "antigravity", id: "p-ag", sid: "22222222-2222-4222-8222-222222222222", canSend: true, workspaceDir: "C:/proj" },
    { message: msgObj, snapshot: "", replyPreview: "", ws: "@all", request: "req-2", global: true, isCustomGroup: false, roomTitle: "总群" },
    {
      allowed: () => true,
      scriptPath,
      getRelay: () => ({
        sendToSession: async payload => {
          relayCalls.push(payload);
          return { ok: true, targetHostId: "antigravity", targetSessionId: payload.targetSessionId, deliveryId: "ag-1", deliveryStatus: "sent_live" };
        },
      }),
    },
  );
  assert.equal(relayCalls.length, 1);
  assert.equal(relayCalls[0].roomId, "@all");
  assert.equal(relayCalls[0].roomMessageId, msgObj.id);
  assert.equal(relayCalls[0].replyTo, msgObj.replyTo);
  assert.equal(relayCalls[0].attachments[0].path, absAttachment);
  assert.match(relayCalls[0].message, /^【@你】机主 在「总群」回复你：\n请核对设计图/);
});

test("R2-2: 零配置可读身份优先级、同名稳定消歧、零短十六进制后缀，以及历史老消息动态回映", async () => {
  const root = await realpath(tmpdir());
  const home = await mkdtemp(join(root, "exo-r2-ident-"));
  const wsExo = join(home, "exo-work");
  const wsChem = join(home, "ChemSmith");
  await mkdir(join(wsExo, ".workbench"), { recursive: true });
  await mkdir(join(wsChem, ".workbench"), { recursive: true });
  await writeFile(join(wsExo, ".workbench", "blueprint.json"), JSON.stringify({ projectName: "外骨骼" }));
  await writeFile(join(wsChem, ".workbench", "blueprint.json"), JSON.stringify({ projectName: "ChemSmith" }));

  const sidTitled = "11112222-1111-4111-8111-66667777aaaa";
  const sidProjOnly = "aaaa1111-2222-4222-8222-22222222bbbb";
  const sidBare1 = "aaaa1111-3333-4333-8333-333333333333";
  const sidBare2 = "bbbb2222-4444-4444-8444-444444444444";
  const sidDupA = "cccc3333-5555-4555-8555-555555555555";
  const sidDupB = "dddd4444-6666-4666-8666-666666666666";
  const sidOffline = "eeee5555-7777-4777-8777-777777777777";

  const idTitled = keyOf("antigravity", sidTitled);
  const idProjOnly = keyOf("codex", sidProjOnly);
  const idBare1 = keyOf("antigravity", sidBare1);
  const idBare2 = keyOf("antigravity", sidBare2);
  const idDupA = keyOf("codex", sidDupA);
  const idDupB = keyOf("codex", sidDupB);
  const idOffline = keyOf("codex", sidOffline);

  const catalog = [
    // Priority 1: genuine title (long title gets compacted <= 18 chars)
    { hostId: "antigravity", id: sidTitled, title: "外骨骼独立审计与架构复核终版", workspaceDir: wsExo, updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    // Priority 2: heartbeat noise title -> falls back to projectName + host
    { hostId: "codex", id: sidProjOnly, title: "NO_TOOL_CALL", workspaceDir: wsChem, updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    // Priority 3 + 4: no title & no project -> bare host + numeric disambiguation (2)
    { hostId: "antigravity", id: sidBare1, title: "", workspaceDir: "", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    { hostId: "antigravity", id: sidBare2, title: "heartbeat", workspaceDir: "", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    // Priority 4: same title across two projects -> disambiguated by project name
    { hostId: "codex", id: sidDupA, title: "架构讨论", workspaceDir: wsExo, updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    { hostId: "codex", id: sidDupB, title: "架构讨论", workspaceDir: wsChem, updatedAt: now(), runState: "RUN_STATE_RUNNING" },
  ];

  // Seed legacy @all history containing old short-hex display names for both live and offline sessions
  await mkdir(join(home, "tape"), { recursive: true });
  const legacyRows = [
    {
      id: randomUUID(),
      recordedAt: "2026-12-27T10:00:00.000Z",
      kind: "sync",
      actor: "antigravity",
      topic: "project-room",
      data: {
        protocol: "exo.project-room.v1",
        message: {
          id: "room-legacy-1",
          at: "2026-12-27T10:00:00.000Z",
          from: "反重力 · 11112222…aaaa",
          fromId: idTitled,
          kind: "group",
          title: "点名",
          text: "这是历史发出的老消息",
          broadcast: false,
          targets: [{ id: idProjOnly, name: "Codex · aaaa1111…bbbb", status: "已读", readConfirmed: true }],
        },
      },
    },
    {
      id: randomUUID(),
      recordedAt: "2026-12-27T10:05:00.000Z",
      kind: "sync",
      actor: "codex",
      topic: "project-room",
      data: {
        protocol: "exo.project-room.v1",
        message: {
          id: "room-legacy-2",
          at: "2026-12-27T10:05:00.000Z",
          from: "Codex · eeee5555…7777",
          fromId: idOffline,
          kind: "group",
          title: "讨论",
          text: "来自已下线历史会话的发言",
          broadcast: false,
          targets: [],
        },
      },
    },
  ];
  await appendFile(join(home, "tape", "all-room.jsonl"), legacyRows.map(r => JSON.stringify(r)).join("\n") + "\n", "utf8");

  const deliveredPayloads = [];
  const room = createProjectRoom({
    exoHome: home,
    workspaces: () => ({
      workspaces: [
        { workspaceDir: wsExo, name: "外骨骼", isActive: true },
        { workspaceDir: wsChem, name: "ChemSmith", isActive: false },
      ],
    }),
    resolveProject: async workspaceDir => ({
      ok: true,
      workspaceDir,
      kernel: {
        getState: () => ({ workspaceDir, blueprint: { nodes: [] } }),
        getChassis: () => ({ timeline: { readAll: () => [], append: () => {} } }),
      },
    }),
    getRelay: () => ({
      listAllSessions: async ({ hostId }) => ({ ok: true, sessions: catalog.filter(s => s.hostId === hostId) }),
      roomLetters: () => [],
      getFullDelivery: () => ({}),
      ackDelivery: () => ({ ok: true }),
      sendToSession: async args => {
        deliveredPayloads.push(args);
        return { ok: true, targetHostId: args.targetHostId, targetSessionId: args.targetSessionId, deliveryId: "ag-" + randomUUID().slice(0, 6), deliveryStatus: "sent_live" };
      },
    }),
    getCodex: () => ({
      entryAvailable: true,
      listCodexMobile: async () => ({ ok: true, sessions: catalog.filter(s => s.hostId === "codex") }),
      deliverCodexRoom: async payload => {
        deliveredPayloads.push(payload);
        return { ok: true, hostId: "codex", sessionId: payload.sessionId, deliveryId: "cx-" + randomUUID().slice(0, 6), wakeState: "inserted", readConfirmed: true };
      },
    }),
    allowed: () => true,
    scriptPath,
  });

  try {
    const hist = await room.run({ action: "history", workspaceDir: "@all" });
    assert.equal(hist.ok, true);
    const byId = new Map(hist.participants.map(p => [p.id, p]));

    // Zero short-hex suffix on ANY participant name
    for (const p of hist.participants) {
      assert.doesNotMatch(p.name, SHORT_HEX_RE, `Participant name leaked short hex: ${p.name}`);
      assert.doesNotMatch(p.name, /#[a-f0-9]{4}/i, `Participant name leaked hex tag: ${p.name}`);
    }

    // Priority 1: genuine title + host, compacted
    assert.match(byId.get(idTitled).name, /^反重力 · 外骨骼独立审计/);
    assert.ok(byId.get(idTitled).name.length <= 25);

    // Priority 2: project name + host
    assert.equal(byId.get(idProjOnly).name, "Codex · ChemSmith");

    // Priority 3 + 4: bare host + stable numeric disambiguation
    const bareNames = [byId.get(idBare1).name, byId.get(idBare2).name].sort();
    assert.deepEqual(bareNames, ["反重力", "反重力 (2)"]);

    // Priority 4: same title across projects -> disambiguated by project name
    assert.equal(byId.get(idDupA).name, "Codex · 架构讨论（外骨骼）");
    assert.equal(byId.get(idDupB).name, "Codex · 架构讨论（ChemSmith）");

    // Historical dynamic projection for live & offline legacy messages
    const m1 = hist.messages.find(m => m.id === "room-legacy-1");
    assert.equal(m1.fromId, idTitled);
    assert.equal(m1.from, byId.get(idTitled).name);
    assert.equal(m1.targets[0].id, idProjOnly);
    assert.equal(m1.targets[0].name, "Codex · ChemSmith");

    const m2 = hist.messages.find(m => m.id === "room-legacy-2");
    assert.equal(m2.fromId, idOffline);
    assert.equal(m2.from, "Codex（历史会话）");
    assert.doesNotMatch(m2.from, SHORT_HEX_RE);

    // projects(overview) lastFrom also dynamically cleaned
    const ov = await room.run({ action: "projects", summary: "overview" });
    const allRow = ov.projects.find(p => p.workspaceDir === "@all");
    assert.equal(allRow.lastFrom, "Codex（历史会话）");
    for (const d of ov.directory) {
      assert.doesNotMatch(d.name, SHORT_HEX_RE);
    }

    // Replying to a legacy message generates clean replyPreview without room-UUID or short hex
    const replySend = await room.run({
      action: "send",
      workspaceDir: "@all",
      targets: [idProjOnly],
      replyTo: "room-legacy-1",
      text: "确认收到，继续推进",
      requestId: "r2-clean-preview",
    });
    assert.equal(replySend.ok, true);
    const deliveredText = deliveredPayloads.at(-1).text;
    assert.match(deliveredText, /^【@你】机主 在「总群」回复你：\n确认收到，继续推进\n回复上文：/);
    assert.doesNotMatch(deliveredText, SHORT_HEX_RE);
    assert.doesNotMatch(deliveredText, /room-legacy-1/);
  } finally {
    if (dirname(home) === root) await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("R2-3 (Codex 联验题 #2): 连收话题 A（旧）与话题 B（新）后，无参 reply 精准回 B，幂等重试不重发，index:2 精准回旧话题 A，零串台且支持 detail", async () => {
  const root = await realpath(tmpdir());
  const home = await mkdtemp(join(root, "exo-r2-autoreply-"));
  const projA = join(home, "proj-a");
  const runtimeFile = join(home, "runtime.json");
  await mkdir(projA, { recursive: true });

  const agSid = "aaaaaaaa-1111-4111-8111-111111111111";
  const peer1Sid = "11111111-2222-4222-8222-222222222222";
  const peer2Sid = "22222222-3333-4333-8333-333333333333";

  const agId = keyOf("antigravity", agSid);
  const peer1Id = keyOf("codex", peer1Sid);
  const peer2Id = keyOf("codex", peer2Sid);

  const projectEvents = [
    { id: randomUUID(), workspaceDir: projA, actor: "antigravity", kind: "sync", recordedAt: now(), data: { protocol: "exo.project-team.v1", participantSessionId: agSid, team: { action: "align", note: "加入项目甲" } } },
    { id: randomUUID(), workspaceDir: projA, actor: "codex", kind: "sync", recordedAt: now(), data: { protocol: "exo.project-team.v1", participantSessionId: peer1Sid, team: { action: "align", note: "加入项目甲" } } },
    { id: randomUUID(), workspaceDir: projA, actor: "codex", kind: "sync", recordedAt: now(), data: { protocol: "exo.project-team.v1", participantSessionId: peer2Sid, team: { action: "align", note: "加入项目甲" } } },
  ];
  const sentToCodex = [];
  const catalog = [
    { hostId: "antigravity", id: agSid, title: "外骨骼主控", workspaceDir: projA, updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    { hostId: "codex", id: peer1Sid, title: "Codex 一号", workspaceDir: projA, updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    { hostId: "codex", id: peer2Sid, title: "Codex 二号", workspaceDir: projA, updatedAt: now(), runState: "RUN_STATE_RUNNING" },
  ];

  const room = createProjectRoom({
    exoHome: home,
    workspaces: () => ({ workspaces: [{ workspaceDir: projA, name: "项目甲", isActive: true }] }),
    resolveProject: async workspaceDir => ({
      ok: true,
      workspaceDir,
      kernel: {
        getState: () => ({ workspaceDir, blueprint: { nodes: [] } }),
        getChassis: () => ({
          timeline: {
            readAll: () => structuredClone(projectEvents),
            append: e => projectEvents.push(structuredClone({ ...e, id: randomUUID(), recordedAt: now(), workspaceDir })),
          },
        }),
      },
    }),
    getRelay: () => ({
      listAllSessions: async ({ hostId }) => ({ ok: true, sessions: catalog.filter(s => s.hostId === hostId) }),
      roomLetters: () => [],
      getFullDelivery: () => ({}),
      ackDelivery: () => ({ ok: true }),
      sendToSession: async args => ({
        ok: true,
        targetHostId: args.targetHostId,
        targetSessionId: args.targetSessionId,
        deliveryId: "ag-" + randomUUID().slice(0, 6),
        deliveryStatus: "sent_live",
      }),
    }),
    getCodex: () => ({
      entryAvailable: true,
      listCodexMobile: async () => ({ ok: true, sessions: catalog.filter(s => s.hostId === "codex") }),
      deliverCodexRoom: async payload => {
        sentToCodex.push(payload);
        return { ok: true, hostId: "codex", sessionId: payload.sessionId, deliveryId: "cx-" + randomUUID().slice(0, 6), wakeState: "inserted", readConfirmed: true };
      },
    }),
    allowed: () => true,
    scriptPath,
  });

  let origin = "";
  const server = createServer(async (req, res) => {
    const send = (code, obj) => {
      res.statusCode = code;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(obj));
    };
    if (req.url === "/health" && req.method === "GET") return send(200, { ok: true, pid: process.pid, origin });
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
        return send(200, { ok: true, via: "hot_organ", organId: "project-team", action: "help", workspaceDir: body.workspaceDir, data: {
          roomProtocol: { customGroupId: true, sentRequestId: true, projectAddresses: true, roomDetail:true,
            to:true,mentionTargets:true,autoReplyTarget:true,attachments:true,keepWorking:true,done:true } } });
      }
      const api = { actor: body.actor, sessionId: body.sessionId, ws: body.workspaceDir, directionRef: "d1", team: { latest: false, confirmedSessions: new Set() }, assertCurrent: () => {} };
      const out = await participantChannel(api, body.action, body.args || {}, { room: input => room.run(input) });
      return send(200, { ok: true, via: "hot_organ", organId: "project-team", action: body.action, workspaceDir: body.workspaceDir, data: { actor: body.actor, workspaceDir: body.workspaceDir, ...out } });
    }
    return send(404, { ok: false, error: "not_found" });
  });

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  await writeFile(runtimeFile, JSON.stringify({ pid: process.pid, origin }));

  const env = {
    HOME: home,
    USERPROFILE: home,
    EXOSKELETON_HOME: home,
    EXOSKELETON_RUNTIME_FILE: runtimeFile,
    EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY: "0",
    EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "1",
    ANTIGRAVITY_CONVERSATION_ID: agSid,
  };
  for (const k of ["SystemRoot", "COMSPEC", "Path", "TEMP", "TMP"]) {
    if (process.env[k]) env[k] = process.env[k];
  }

  try {
    // Create a custom group for Topic B so Topic A (project room) & Topic B (custom group) even span different rooms!
    const cg = await room.run({ action: "create_group", title: "新话题专群", memberIds: [agId, peer2Id], requestId: "cg-r2" });
    assert.equal(cg.ok, true);
    const gidB = cg.workspaceDir;

    // 1. Topic A (older) addressed to Antigravity by peer1 in Project A
    const msgA = await room.run({
      action: "send",
      workspaceDir: projA,
      actor: "codex",
      sessionId: peer1Sid,
      mentionTargets: [agId],
      text: "话题A：请核对旧版迁移脚本的边界条件",
      requestId: "topic-a-1",
    });
    assert.equal(msgA.ok, true);

    await new Promise(r => setTimeout(r, 15));

    // 2. Topic B (newer) addressed to Antigravity by peer2 in Custom Group B
    const msgB = await room.run({
      action: "send",
      workspaceDir: gidB,
      actor: "codex",
      sessionId: peer2Sid,
      mentionTargets: [agId],
      text: "话题B：请确认今天发布窗口的时间安排",
      requestId: "topic-b-1",
    });
    assert.equal(msgB.ok, true);

    // 3. `exo-room.mjs pending` lists #1 = Topic B (newer), #2 = Topic A (older)
    const pendRes = await runCli("pending", {}, { env, cwd: home });
    assert.equal(pendRes.code, 0, pendRes.err);
    const pendJson = JSON.parse(pendRes.out);
    assert.equal(pendJson.ok, true);
    assert.equal(pendJson.count, 2);
    assert.equal(pendJson.unrepliedCount, 2);
    assert.equal(pendJson.items[0].index, 1);
    assert.equal(pendJson.items[0].messageId, msgB.message.id);
    assert.equal(pendJson.items[0].workspaceDir, gidB);
    assert.equal(pendJson.items[0].roomTitle, "新话题专群");
    assert.match(pendJson.items[0].preview, /话题B/);
    assert.equal(pendJson.items[1].index, 2);
    assert.equal(pendJson.items[1].messageId, msgA.message.id);
    assert.equal(pendJson.items[1].workspaceDir, projA);
    assert.match(pendJson.items[1].preview, /话题A/);
    for (const item of pendJson.items) {
      assert.doesNotMatch(item.from, SHORT_HEX_RE);
    }

    // 4. Zero-arg `reply({ text, detail })` automatically targets #1 (Topic B) in gidB and notifies peer2!
    const beforeDeliveries = sentToCodex.length;
    const replyB = await runCli("reply", {
      text: "收到话题B，发布窗口定在今晚 20:00。",
      detail: "校验项：\n1. 核心单测全绿\n2. 灰度节点监控正常",
    }, { env, cwd: home });
    assert.equal(replyB.code, 0, replyB.err);
    const replyBJson = JSON.parse(replyB.out);
    assert.equal(replyBJson.ok, true);
    assert.equal(replyBJson.workspaceDir, gidB);
    assert.equal(replyBJson.message.replyTo, msgB.message.id);
    assert.equal(replyBJson.message.detail, "校验项：\n1. 核心单测全绿\n2. 灰度节点监控正常");
    assert.equal(replyBJson.repliedTo.index, 1);
    assert.equal(replyBJson.repliedTo.messageId, msgB.message.id);
    assert.equal(sentToCodex.length, beforeDeliveries + 1);
    assert.equal(sentToCodex.at(-1).sessionId, peer2Sid);
    assert.ok(sentToCodex.at(-1).text.includes("补充技术明细："));
    assert.ok(sentToCodex.at(-1).text.includes("核心单测全绿"));

    // 5. Identical retry of zero-arg `reply` produces deterministic requestId -> idempotent replay, zero duplicate sends!
    const retryB = await runCli("reply", {
      text: "收到话题B，发布窗口定在今晚 20:00。",
      detail: "校验项：\n1. 核心单测全绿\n2. 灰度节点监控正常",
    }, { env, cwd: home });
    assert.equal(retryB.code, 0, retryB.err);
    const retryBJson = JSON.parse(retryB.out);
    assert.equal(retryBJson.replay, true);
    assert.equal(retryBJson.message.id, replyBJson.message.id);
    assert.equal(sentToCodex.length, beforeDeliveries + 1, "Idempotent retry must not dispatch twice");

    // 6. `reply({ index: 2, text })` accurately replies to older Topic A in projA and notifies peer1 (zero cross-talk)!
    const replyA = await runCli("reply", {
      index: 2,
      text: "补回话题A：旧版迁移脚本已补齐空目录边界保护。",
    }, { env, cwd: home });
    assert.equal(replyA.code, 0, replyA.err);
    const replyAJson = JSON.parse(replyA.out);
    assert.equal(replyAJson.ok, true);
    assert.equal(replyAJson.workspaceDir, projA);
    assert.equal(replyAJson.message.replyTo, msgA.message.id);
    assert.equal(replyAJson.repliedTo.index, 2);
    assert.equal(replyAJson.repliedTo.messageId, msgA.message.id);
    assert.equal(sentToCodex.length, beforeDeliveries + 2);
    assert.equal(sentToCodex.at(-1).sessionId, peer1Sid, "Index 2 reply must notify peer1, never cross-talk to peer2");
    assert.equal(sentToCodex.at(-1).roomId, projA);

    // 7. `pending` now marks both replied (unrepliedCount === 0) while preserving stable history
    const pendAfter = await runCli("pending", {}, { env, cwd: home });
    assert.equal(pendAfter.code, 0, pendAfter.err);
    const pendAfterJson = JSON.parse(pendAfter.out);
    assert.equal(pendAfterJson.unrepliedCount, 0);
    assert.equal(pendAfterJson.items[0].replied, true);
    assert.equal(pendAfterJson.items[1].replied, true);

    // 8. History in gidB preserves `detail` intact for both owner and peer
    const histB = await room.run({ action: "history", workspaceDir: gidB });
    const persistedReplyB = histB.messages.find(m => m.id === replyBJson.message.id);
    assert.equal(persistedReplyB.detail, "校验项：\n1. 核心单测全绿\n2. 灰度节点监控正常");
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    if (dirname(home) === root) await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("R2-4: roomRecords 正面 title/body 零工单号/版本串/64位哈希，同时 record 对象保留完整结构化凭据", () => {
  const sha = "a".repeat(64);
  const dispatchEvt = {
    id: "e-dispatch",
    kind: "ticket",
    topic: "T-0082",
    actor: "antigravity",
    recordedAt: "2026-12-28T01:00:00.000Z",
    summary: "派单摘要",
    data: {
      action: "dispatch",
      roomRecord: {
        schema: "exo.room-record.v1",
        type: "dispatch",
        previewVersionId: "proto-v3",
        text: "请完成大群可读性改造与单测验证。",
      },
    },
  };
  const submitOrig = {
    id: "e-submit-orig",
    kind: "ticket",
    topic: "T-0082",
    actor: "codex",
    recordedAt: "2026-12-28T02:00:00.000Z",
    summary: "交付摘要",
    data: {
      action: "submit",
      deliveryVersion: "pilot-1228-15ea5523",
      roomRecord: {
        schema: "exo.room-record.v1",
        type: "submit",
        version: "pilot-1228-15ea5523",
        previewVersionId: "proto-v4",
        text: "已完成所有模块修改，核心用例全部通过。",
      },
    },
  };
  const submitReceipt = {
    id: "e-submit-receipt",
    kind: "ticket",
    topic: "T-0082",
    actor: "codex",
    recordedAt: "2026-12-28T02:00:01.000Z",
    summary: "交付存证",
    data: {
      protocol: "exo.project-delivery.v1",
      deliveryVersion: "pilot-1228-15ea5523",
      sha256: sha,
      previewRef: { versionId: "proto-v4" },
    },
  };
  const reviewPass = {
    id: "e-review-pass",
    kind: "ticket",
    topic: "T-0082",
    actor: "antigravity",
    recordedAt: "2026-12-28T03:00:00.000Z",
    summary: "QA pass",
    data: {
      testedVersion: "pilot-1228-15ea5523",
      verdict: "pass",
      roomRecord: {
        schema: "exo.room-record.v1",
        type: "review",
        version: "pilot-1228-15ea5523",
        verificationId: "ver-20261228-0091",
        previewVersionId: "proto-v4",
        text: "独立实测全项通过，无回归。",
      },
    },
  };
  const reviewFail = {
    id: "e-review-fail",
    kind: "ticket",
    topic: "T-0083",
    actor: "antigravity",
    recordedAt: "2026-12-28T03:05:00.000Z",
    summary: "QA fail",
    data: {
      testedVersion: "pilot-1228-deadbeef",
      verdict: "fail",
      roomRecord: {
        schema: "exo.room-record.v1",
        type: "review",
        version: "pilot-1228-deadbeef",
        verificationId: "ver-20261228-0092",
        text: "发现边界空值未处理，需退回修复。",
      },
    },
  };

  const map = roomRecords([dispatchEvt, submitOrig, submitReceipt, reviewPass, reviewFail]);
  assert.equal(map.has(submitOrig), false, "Duplicate original submit event should collapse into receipt");

  const d = map.get(dispatchEvt);
  assert.equal(d.title, "派单");
  assert.equal(d.body, "请完成大群可读性改造与单测验证。");
  assert.equal(d.record.ticketId, "T-0082");
  assert.equal(d.record.previewVersionId, "proto-v3");

  const s = map.get(submitReceipt);
  assert.equal(s.title, "正式交付");
  assert.equal(s.body, "已完成所有模块修改，核心用例全部通过。");
  assert.equal(s.record.ticketId, "T-0082");
  assert.equal(s.record.version, "pilot-1228-15ea5523");
  assert.equal(s.record.previewVersionId, "proto-v4");
  assert.equal(s.record.sha256, sha);

  const rp = map.get(reviewPass);
  assert.equal(rp.title, "独立验收 · 通过");
  assert.equal(rp.body, "独立实测全项通过，无回归。");
  assert.equal(rp.record.ticketId, "T-0082");
  assert.equal(rp.record.version, "pilot-1228-15ea5523");
  assert.equal(rp.record.verificationId, "ver-20261228-0091");
  assert.equal(rp.record.verdict, "pass");

  const rf = map.get(reviewFail);
  assert.equal(rf.title, "独立验收 · 未通过");
  assert.equal(rf.body, "发现边界空值未处理，需退回修复。");
  assert.equal(rf.record.ticketId, "T-0083");
  assert.equal(rf.record.verdict, "fail");

  // Front-facing title/body must be 100% free of ticket IDs, version strings, 64-char sha256, and machine labels
  for (const item of [d, s, rp, rf]) {
    const surface = item.title + "\n" + item.body;
    assert.doesNotMatch(surface, /T-0082|T-0083|pilot-1228-|ver-20261228-|proto-v[34]|验收编号|交付摘要|送验原型|派单时原型/);
    assert.doesNotMatch(surface, /[a-f0-9]{64}/i);
  }
});
