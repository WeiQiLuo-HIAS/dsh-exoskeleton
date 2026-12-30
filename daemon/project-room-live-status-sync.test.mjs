import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createProjectRoom } from "./project-room.mjs";
import { renderProjectRoom } from "./project-room-page.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const DAEMON_DIR = dirname(fileURLToPath(import.meta.url));

async function postJson(origin, path, body) {
  const res = await fetch(`${origin}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function getJson(origin, path) {
  const res = await fetch(`${origin}${path}`);
  return { status: res.status, data: await res.json() };
}

test("端到端竞态复现：T+0.8s 缓存 IDLE -> T+2.1s PreInvocation + 自动已读 -> 立即拉 history 必须拿到 RUN_STATE_RUNNING，同时联动 Task Glass、算力治理与子助手报备", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-room-live-sync-"));
  const exoHome = join(root, "exo-home");
  const wsDir = join(root, "proj-room-sync");
  const brainDir = join(root, "brain");
  const agSid = "55e8a448-c559-476b-b87d-788fa365d3f1";
  const txFile = join(brainDir, agSid, ".system_generated", "logs", "transcript.jsonl");
  await mkdir(join(wsDir, ".workbench"), { recursive: true });
  await mkdir(dirname(txFile), { recursive: true });
  await writeFile(
    txFile,
    [
      JSON.stringify({ type: "USER_INPUT", step_index: 1, content: "复现群聊状态卡死问题", status: "DONE" }),
      JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 2, status: "DONE", content: "初始空闲态" }),
    ].join("\n") + "\n",
    "utf8",
  );

  const daemon = await startExoskeletonDaemon({
    host: "127.0.0.1",
    port: 0,
    homeDir: exoHome,
    workspaceDir: wsDir,
    antigravityBrainDir: brainDir,
    runtimeFilePath: join(exoHome, "runtime.json"),
    legacyEndpointPath: null,
    isolated: true,
    hotReload: false,
  });

  try {
    // 0. Create a custom group containing this Antigravity session
    const ov = await postJson(daemon.origin, "/api/exoskeleton/project-room", {
      action: "projects",
      summary: "overview",
    });
    assert.equal(ov.status, 200);
    const agEntry = (ov.data.directory || []).find((d) => d.hostId === "antigravity");
    assert.ok(agEntry, "Antigravity session must appear in room directory from brain_live");
    const created = await postJson(daemon.origin, "/api/exoskeleton/project-room", {
      action: "create_group",
      title: "活态竞态复现群",
      memberIds: [agEntry.id],
      requestId: "req-create-live-sync",
    });
    assert.equal(created.data.ok, true);
    const roomId = created.data.workspaceDir;

    // 1. T+0.8s: owner pulls history -> primes 3.2s catalogCache with IDLE state
    const hIdle = await postJson(daemon.origin, "/api/exoskeleton/project-room", {
      action: "history",
      workspaceDir: roomId,
    });
    assert.equal(hIdle.data.ok, true);
    const pIdle = hIdle.data.participants.find((p) => p.id === agEntry.id);
    assert.equal(pIdle?.busy, false);
    assert.equal(pIdle?.runState, "RUN_STATE_IDLE");

    // Resource governor initially reports 0 real running sessions (NOT hardcoded 1!)
    const rgIdle = await getJson(daemon.origin, "/api/exoskeleton/resources/status");
    assert.equal(rgIdle.data.cap.activeSessions, 0);

    // 2. Owner sends a targeted message to this Antigravity session
    const sent = await postJson(daemon.origin, "/api/exoskeleton/project-room", {
      action: "send",
      workspaceDir: roomId,
      targets: [agEntry.id],
      text: "请帮我深度排查一下状态同步竞态",
      requestId: "req-send-1",
      waitForDeliveries: false,
    });
    assert.equal(sent.data.ok, true);
    const msgId = sent.data.message.id;

    // Re-prime catalogCache as IDLE right before PreInvocation arrives (simulating T+0.8s cache hit)
    const hBeforeHook = await postJson(daemon.origin, "/api/exoskeleton/project-room", {
      action: "history",
      workspaceDir: roomId,
    });
    assert.equal(hBeforeHook.data.participants.find((p) => p.id === agEntry.id)?.runState, "RUN_STATE_IDLE");

    // 3. T+2.1s (well inside 3.2s cache TTL!): PreInvocation telemetry + agent opens history (auto-read)
    const telPre = await postJson(daemon.origin, "/api/exoskeleton/vitals/telemetry", {
      source: "antigravity",
      hookEvent: "PreInvocation",
      conversationId: agSid,
      cwd: wsDir,
      stepIdx: 3,
      invocationNum: 1,
      modelName: "gemini-4-pro",
    });
    assert.equal(telPre.data.ok, true);

    const agentRead = await postJson(daemon.origin, "/api/exoskeleton/project-room", {
      action: "history",
      workspaceDir: roomId,
      actor: "antigravity",
      sessionId: agSid,
      messageId: msgId,
    });
    assert.equal(agentRead.data.ok, true);

    // 4. IMMEDIATELY (0ms later, still well within 3.2s!) owner pulls history -> MUST see busy:true / RUN_STATE_RUNNING!
    const hRunning = await postJson(daemon.origin, "/api/exoskeleton/project-room", {
      action: "history",
      workspaceDir: roomId,
    });
    const pRunning = hRunning.data.participants.find((p) => p.id === agEntry.id);
    assert.equal(pRunning?.busy, true, "catalogCache must have been invalidated immediately on PreInvocation/auto-read");
    assert.equal(pRunning?.runState, "RUN_STATE_RUNNING");
    assert.equal(pRunning?.phase, "waiting_llm");
    assert.equal(pRunning?.activityText, "正在深度思考");
    const targetReceipt = hRunning.data.messages.find((m) => m.id === msgId)?.targets?.find((t) => t.id === agEntry.id);
    assert.equal(targetReceipt?.readConfirmed, true);

    // Resource governor now reports 1 real running session, and Task Glass is hands_off
    const rgRunning = await getJson(daemon.origin, "/api/exoskeleton/resources/status");
    assert.equal(rgRunning.data.cap.activeSessions, 1);
    const surfRunning = await getJson(daemon.origin, "/api/exoskeleton/surface/state");
    assert.equal(surfRunning.data.taskGlass.attentionState, "hands_off");

    // 5. Stop(fullyIdle: false) -> keeps RUN_STATE_RUNNING + background_task + Task Glass stays hands_off (NOT done!)
    await postJson(daemon.origin, "/api/exoskeleton/vitals/telemetry", {
      source: "antigravity",
      hookEvent: "Stop",
      fullyIdle: false,
      conversationId: agSid,
      cwd: wsDir,
      terminationReason: "NO_TOOL_CALL",
    });
    const hBg = await postJson(daemon.origin, "/api/exoskeleton/project-room", {
      action: "history",
      workspaceDir: roomId,
    });
    const pBg = hBg.data.participants.find((p) => p.id === agEntry.id);
    assert.equal(pBg?.busy, true);
    assert.equal(pBg?.runState, "RUN_STATE_RUNNING");
    assert.equal(pBg?.phase, "background_task");
    assert.equal(pBg?.activityText, "后台任务/子助手运行中");
    const surfBg = await getJson(daemon.origin, "/api/exoskeleton/surface/state");
    assert.equal(surfBg.data.taskGlass.attentionState, "hands_off", "Stop(fullyIdle:false) must NOT prematurely flip Task Glass to done");

    // 6. Stop(fullyIdle: true) -> immediately flips back to RUN_STATE_IDLE + Task Glass done + resource activeSessions 0
    await postJson(daemon.origin, "/api/exoskeleton/vitals/telemetry", {
      source: "antigravity",
      hookEvent: "Stop",
      fullyIdle: true,
      conversationId: agSid,
      cwd: wsDir,
      terminationReason: "DONE",
    });
    const hDone = await postJson(daemon.origin, "/api/exoskeleton/project-room", {
      action: "history",
      workspaceDir: roomId,
    });
    const pDone = hDone.data.participants.find((p) => p.id === agEntry.id);
    assert.equal(pDone?.busy, false);
    assert.equal(pDone?.runState, "RUN_STATE_IDLE");
    const surfDone = await getJson(daemon.origin, "/api/exoskeleton/surface/state");
    assert.equal(surfDone.data.taskGlass.attentionState, "done");
    const rgDone = await getJson(daemon.origin, "/api/exoskeleton/resources/status");
    assert.equal(rgDone.data.cap.activeSessions, 0);

    // 7. resource-governor /announce by sessionId blends subagent presence into project-room member live state
    const ann = await postJson(daemon.origin, "/api/exoskeleton/resources/announce", {
      harness: "antigravity",
      sessionId: agSid,
      subagents: 2,
      workload: "network_wait",
      label: "文献批量核查",
      ttlMs: 60_000,
    });
    assert.equal(ann.data.ok, true);
    // Invalidate room cache via a fresh read or wait? Trigger direct history after invalidate/event:
    const hAnn = await postJson(daemon.origin, "/api/exoskeleton/project-room", {
      action: "history",
      workspaceDir: roomId,
    });
    const pAnn = hAnn.data.participants.find((p) => p.id === agEntry.id);
    assert.equal(pAnn?.busy, true);
    assert.equal(pAnn?.phase, "background_task");
    assert.match(pAnn?.activityText || "", /文献批量核查/);
  } finally {
    await daemon.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("project-room 显式 invalidateCatalogCache() 可在 3.2s TTL 内立即刷新成员状态，绝不返回陈旧 IDLE", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-room-cache-inval-"));
  const ws = join(root, "proj-c");
  const agSid = "66e8a448-c559-476b-b87d-788fa365d3f2";
  let currentSession = {
    id: agSid,
    title: "反重力主控",
    workspaceDir: ws,
    runState: "RUN_STATE_IDLE",
    phase: "idle",
    statusText: "待命中",
    updatedAt: new Date().toISOString(),
  };

  const room = createProjectRoom({
    exoHome: root,
    workspaces: () => ({ workspaces: [{ workspaceDir: ws, name: "演示项目", isActive: true }] }),
    resolveProject: () => ({ workspaceDir: ws, kernel: { getState: () => ({}) }, timeline: { readAll: () => [], append: () => {} } }),
    getRelay: () => ({
      listAllSessions: async ({ hostId }) => hostId === "antigravity"
        ? { ok: true, sessions: [{ ...currentSession }] }
        : { ok: true, sessions: [] },
      ackDelivery: () => {},
      getFullDelivery: () => ({}),
    }),
    getCodex: () => ({ entryAvailable: false }),
    allowed: () => true,
    scriptPath: join(root, "scripts", "exo-room.mjs"),
    emitEvent: () => {},
  });

  try {
    const ov = await room.run({ action: "projects", summary: "overview" });
    const pid = ov.directory[0].id;
    const cg = await room.run({ action: "create_group", title: "缓存失效测试群", memberIds: [pid], requestId: "cg-cache-1" });
    const gid = cg.workspaceDir;

    const h1 = await room.run({ action: "history", workspaceDir: gid });
    assert.equal(h1.participants[0].runState, "RUN_STATE_IDLE");

    // Flip upstream session state within 3.2s cache window and call invalidateCatalogCache()
    currentSession = {
      ...currentSession,
      runState: "RUN_STATE_RUNNING",
      phase: "running_tool",
      statusText: "正在执行工具：run_command",
      toolName: "run_command",
    };
    room.invalidateCatalogCache();

    const h2 = await room.run({ action: "history", workspaceDir: gid });
    assert.equal(h2.participants[0].busy, true);
    assert.equal(h2.participants[0].runState, "RUN_STATE_RUNNING");
    assert.equal(h2.participants[0].phase, "running_tool");
    assert.equal(h2.participants[0].toolName, "run_command");
    assert.equal(h2.participants[0].activityText, "正在执行工具：run_command");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("前端真源一致性：10-hosts-and-sessions.js 优先渲染 s.statusText，project-room-page.mjs 的 messageRenderSig 感知 runState/phase/activityText 变化并实时刷新 DOM", async () => {
  // Part A: Verify 10-hosts-and-sessions.js renders s.statusText first and falls back cleanly when empty
  const hostsJs = await readFile(join(DAEMON_DIR, "cockpit-client", "10-hosts-and-sessions.js"), "utf8");
  assert.match(hostsJs, /s\.statusText/, "10-hosts-and-sessions.js must read s.statusText");
  let capturedBoxHtml = "";
  const sandbox = {
    state: {
      surface: { taskGlass: { lanes: [] } },
      roomNeedsHuman: [],
      sessionHosts: [
        {
          hostId: "antigravity",
          hostName: "Antigravity",
          online: true,
          sessionCount: 2,
          sessions: [
            {
              id: "s-1",
              sessionId: "s-1",
              hostId: "antigravity",
              title: "排查状态同步",
              runState: "RUN_STATE_RUNNING",
              phase: "running_tool",
              statusText: "正在执行工具：run_command",
              projectName: "外骨骼",
            },
            {
              id: "s-2",
              sessionId: "s-2",
              hostId: "antigravity",
              title: "普通任务",
              runState: "RUN_STATE_RUNNING",
              statusText: "",
            },
          ],
        },
      ],
      shells: [],
      mobileOnline: false,
      webAiSessions: [],
      handoffInbox: [],
      reviewCompares: [],
      topicTasks: [],
      thoughtTopics: [],
    },
    $: (id) => (id === "sidebarSessionsBox" ? { set innerHTML(v) { capturedBoxHtml = String(v); }, get innerHTML() { return capturedBoxHtml; } } : null),
    escapeHtml: (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    currentMobileConnection: () => ({ online: false }),
    document: { getElementById: () => null },
  };
  vm.runInNewContext(hostsJs, sandbox);
  sandbox.renderSidebarSessions();
  assert.ok(capturedBoxHtml.includes("正在执行工具：run_command"), "sidebar must render backend s.statusText");
  assert.ok(capturedBoxHtml.includes("正在运行处理任务"), "sidebar must fall back cleanly when s.statusText is empty");
  const lanes = sandbox.getMergedCollabLanes();
  assert.equal(lanes.find((l) => l.targetSessionId === "s-1")?.step, "正在执行工具：run_command");
  assert.equal(lanes.find((l) => l.targetSessionId === "s-2")?.step, "正在运行处理任务");

  // Part B: Verify project-room-page.mjs messageRenderSig tracks runState/phase/statusText/activityText and live-reply-strip displays fine-grained text
  const html = renderProjectRoom();
  assert.match(html, /p\.runState,\s*p\.phase,\s*p\.liveState,\s*p\.statusText,\s*p\.activityText/);
  assert.match(html, /selfDescriptive\s*\?\s*act\s*:\s*\("正在干活："\s*\+\s*act\)/);

  // Extract messageRenderSig & verify signature strictly changes across IDLE -> waiting_llm -> running_tool
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(scriptMatch, "rendered room page must include client script");
  const sigFnMatch = scriptMatch[1].match(/function messageRenderSig\(m, latestTargetedId\) \{[\s\S]*?\n  \}/);
  assert.ok(sigFnMatch, "must locate messageRenderSig function");

  const mockRoom = {
    participants: [
      {
        id: "p-1",
        active: true,
        busy: false,
        runState: "RUN_STATE_IDLE",
        phase: "idle",
        liveState: "replied",
        statusText: "待命中",
        activityText: "在线空闲",
        toolName: "",
        typicalReplySec: null,
      },
    ],
    activeWork: [],
  };
  const msg = {
    id: "room-m-1",
    at: new Date().toISOString(),
    kind: "group",
    from: "机主",
    fromId: "owner",
    self: true,
    text: "查一下状态",
    targets: [{ id: "p-1", name: "反重力", status: "已读", readConfirmed: true, at: new Date().toISOString() }],
  };
  const sigCtx = {
    room: mockRoom,
    messages: [msg],
    codexBgState: { loaded: true, enabled: false, running: false, busy: false },
    isSelfAnonMessage: () => false,
    cleanExposedUuid: (s) => s,
    humanSenderName: (f) => f,
    findMemberById: () => null,
    resolveLiveMember: () => null,
    resolveMessageAuthorLabel: (_m, _s, f) => f,
    isSafeUploadUrl: () => false,
  };
  vm.runInNewContext(sigFnMatch[0], sigCtx);

  const sigIdle = sigCtx.messageRenderSig(msg, msg.id);
  mockRoom.participants[0] = {
    ...mockRoom.participants[0],
    busy: true,
    runState: "RUN_STATE_RUNNING",
    phase: "waiting_llm",
    liveState: "working",
    statusText: "正在深度思考",
    activityText: "正在深度思考",
  };
  const sigThinking = sigCtx.messageRenderSig(msg, msg.id);
  assert.notEqual(sigThinking, sigIdle, "messageRenderSig MUST change when member moves IDLE -> waiting_llm");

  mockRoom.participants[0] = {
    ...mockRoom.participants[0],
    phase: "running_tool",
    statusText: "正在执行工具：run_command",
    activityText: "正在执行工具：run_command",
    toolName: "run_command",
  };
  const sigTool = sigCtx.messageRenderSig(msg, msg.id);
  assert.notEqual(sigTool, sigThinking, "messageRenderSig MUST change when member moves waiting_llm -> running_tool");
});
