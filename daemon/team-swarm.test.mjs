#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import vm from "node:vm";
import { startSwarmRelayServer } from "../scripts/swarm-relay-server.mjs";
import { createCodexMobile } from "./codex-mobile.mjs";
import { deliverCodex } from "./codex-local-client.mjs";
import { dispatchRoom } from "./project-room-delivery.mjs";
import { createTeamSwarmManager, extractMentionsFromText } from "./team-swarm.mjs";
import { pickBestBindableSession } from "./team-swarm-routes.mjs";
import { decodeSwarmInviteUri, decryptSwarmPayload } from "./swarm-channel-adapter.mjs";
import {
  assertFreshSharedKey,
  mergeUnifiedEvents,
  projectUnifiedRoom,
  selectShareableEvents,
  shouldSurfaceBoard,
} from "./unified-room-projection.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

async function waitFor(predicate, timeoutMs = 4000, stepMs = 40) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return Boolean(predicate());
}

function makeFakeRelay(hostId, sessionId, title) {
  const sent = [];
  return {
    sent,
    async listAllSessions() {
      return {
        hosts: [
          {
            hostId,
            hostName: hostId,
            sessions: [{ sessionId, title, projectName: "dsh-exoskeleton", runState: "RUN_STATE_IDLE" }],
          },
        ],
      };
    },
    async sendToSession(params) {
      sent.push(params);
      return { ok: true, delivered: true, wake: params.wake, hostId: params.hostId, sessionId: params.sessionId };
    },
  };
}

async function run() {
  const root = mkdtempSync(join(tmpdir(), "exo-team-swarm-test-"));
  const relayDir = join(root, "relay-data");
  const homeA = join(root, "home-a");
  const homeB = join(root, "home-b");
  const homeC = join(root, "home-c");
  const daemonHome = join(root, "daemon-home");
  const fakeWs = join(root, "workspace");
  for (const d of [relayDir, homeA, homeB, homeC, daemonHome, fakeWs]) mkdirSync(d, { recursive: true });

  let relayServer = null;
  let mgrA = null;
  let mgrB = null;
  let mgrC = null;
  let daemon = null;
  let oneBotServer = null;

  try {
    // 1. Mention parser sanity (including Chinese quotes, book titles, enumeration comma)
    assert.deepEqual(extractMentionsFromText("让 @小罗的助手 和 @小周的Codex 一起看下，或者 @全员AI"), [
      "小罗的助手",
      "小周的Codex",
      "全员AI",
    ]);
    assert.deepEqual(
      extractMentionsFromText("请「@小罗的助手」、『@AI』、“@小周的Codex”、‘@小张’、《@文档AI》、【@全员AI】一起复核"),
      ["小罗的助手", "AI", "小周的Codex", "小张", "文档AI", "全员AI"],
    );

    // 1b. pickBestBindableSession prefers preferredWorkspaceDir > dsh-workbench-v2 > active session
    const sampleSessions = [
      { hostId: "antigravity", sessionId: "s-other-run", workspaceDir: "C:\\work\\unrelated-proj", projectName: "unrelated-proj", runState: "RUN_STATE_RUNNING" },
      { hostId: "codex", sessionId: "s-exo-idle", workspaceDir: "C:\\work\\dsh-workbench-v2", projectName: "dsh-workbench-v2", runState: "RUN_STATE_IDLE" },
      { hostId: "dsh", sessionId: "s-target-idle", workspaceDir: "C:\\code\\my-app", projectName: "my-app", runState: "RUN_STATE_IDLE" },
    ];
    assert.equal(
      pickBestBindableSession(sampleSessions, { preferredWorkspaceDir: "C:\\code\\my-app" })?.sessionId,
      "s-target-idle",
      "must prioritize preferredWorkspaceDir over unrelated RUNNING sessions",
    );
    assert.equal(
      pickBestBindableSession(sampleSessions)?.sessionId,
      "s-exo-idle",
      "without preferredWorkspaceDir, must prefer dsh-workbench-v2 session over unrelated project",
    );
    assert.equal(
      pickBestBindableSession([
        { hostId: "codex", sessionId: "s-a", workspaceDir: "C:\\work\\alpha", projectName: "alpha", runState: "RUN_STATE_IDLE" },
        { hostId: "dsh", sessionId: "s-b", workspaceDir: "C:\\work\\beta", projectName: "beta", runState: "RUN_STATE_RUNNING" },
      ])?.sessionId,
      "s-b",
      "when neither matches preferred or exo project, must pick active RUNNING session",
    );

    // 2. Start standalone E2EE Swarm Relay Server (simulating self-hosted Aliyun ECS)
    relayServer = await startSwarmRelayServer({ host: "127.0.0.1", port: 0, dataDir: relayDir });
    const healthRes = await fetch(`${relayServer.url}/health`).then((r) => r.json());
    assert.equal(healthRes.ok, true);
    assert.equal(healthRes.service, "exo-swarm-relay");

    const relayA = makeFakeRelay("antigravity", "ag-session-a", "外骨骼开发主会话");
    const relayB = makeFakeRelay("codex", "codex-session-b", "化学引擎与重构");
    const relayC = makeFakeRelay("dsh", "dsh-session-c", "手机端适配会话");

    mgrA = createTeamSwarmManager({ exoHome: homeA, getRelay: () => relayA, getOrigin: () => "http://127.0.0.1:18956" });
    mgrB = createTeamSwarmManager({ exoHome: homeB, getRelay: () => relayB, getOrigin: () => "http://127.0.0.1:18956" });
    mgrC = createTeamSwarmManager({ exoHome: homeC, getRelay: () => relayC, getOrigin: () => "http://127.0.0.1:18956" });

    // 3. 3-person room over live E2EE relay + invite link join
    const created = await mgrA.createRoom({
      roomName: "外骨骼三人真实协作群",
      mode: "cloud_e2ee",
      relayUrl: relayServer.url,
      displayName: "小罗",
    });
    const roomId = created.room.roomId;
    const inviteUri = created.room.inviteUri;
    assert.ok(inviteUri.startsWith("exo-swarm://join?v=1&d="), "must generate compact invite URI");

    await mgrB.joinRoom({ inviteUri, displayName: "小周" });
    await mgrC.joinRoom({ inviteUri, displayName: "小张" });

    // Bind each teammate's real local AI session (explicitly opt-in allowExternalAllWake for shared-room @all test below)
    await mgrA.bindAiSession({ roomId, hostId: "antigravity", sessionId: "ag-session-a", alias: "小罗的助手", allowExternalAllWake: true });
    await mgrB.bindAiSession({ roomId, hostId: "codex", sessionId: "codex-session-b", alias: "小周的Codex", allowExternalAllWake: true });
    await mgrC.bindAiSession({ roomId, hostId: "dsh", sessionId: "dsh-session-c", alias: "小张的DSH", allowExternalAllWake: true });

    // Verify N-person (3 members) visible on board
    assert.ok(await waitFor(() => mgrA.getRoomSnapshot(roomId).board.members.length === 3), "all 3 members should sync over SSE");

    // 4. Free human discussion (0 @mentions -> 0 AI wakes!)
    await mgrA.postMessage({ roomId, text: "先不叫 AI，我们三个先聊下新模块需求：机密关键词ALPHA99" });
    await mgrB.postMessage({ roomId, text: "同意，我觉得移动端断线重连和群聊同步可以先拆两个分支" });
    await mgrC.postMessage({ roomId, text: "我这边负责 PR 交叉验收和真机回测" });

    assert.ok(
      await waitFor(() => mgrC.getRoomSnapshot(roomId).events.filter((e) => e.kind === "chat").length === 3),
      "all 3 human messages should replicate in real time",
    );
    assert.equal(relayA.sent.length, 0, "free human chat must trigger 0 wakes on A");
    assert.equal(relayB.sent.length, 0, "free human chat must trigger 0 wakes on B");
    assert.equal(relayC.sent.length, 0, "free human chat must trigger 0 wakes on C");

    // 5. Verify ZERO plaintext on the relay server SQLite (true E2EE!)
    const db = new DatabaseSync(join(relayDir, "swarm-relay.sqlite"), { readOnly: true });
    const rawRows = db.prepare("SELECT cipher_json FROM events").all();
    db.close();
    assert.ok(rawRows.length >= 3, "relay should persist encrypted envelopes");
    for (const row of rawRows) {
      assert.ok(!String(row.cipher_json).includes("ALPHA99"), "relay SQLite must NEVER contain plaintext");
      assert.ok(!String(row.cipher_json).includes("断线重连"), "relay SQLite must NEVER contain Chinese plaintext");
      const envObj = JSON.parse(String(row.cipher_json));
      assert.equal(envObj.v, 1, "relay SQLite must store v1 AES-256-GCM envelopes");
      assert.ok(typeof envObj.iv === "string" && typeof envObj.ct === "string" && envObj.ct.length > 20, "must store iv + ciphertext");
    }
    console.log("[pass] 1. 3-person E2EE relay sync + zero-knowledge server SQLite + 0-cost free human chat");

    // 6. `@` trigger wakes target teammate's REAL local session via direct-insert with ALL missed context!
    await mgrA.postMessage({ roomId, text: "@小周的Codex @小张的DSH 方案聊定了，请结合你们本地仓库直接给实现拆解" });

    assert.ok(await waitFor(() => relayB.sent.length === 1 && relayC.sent.length === 1), "both mentioned remote AIs should wake");
    assert.equal(relayA.sent.length, 0, "unmentioned AI must remain asleep");

    const wakeB = relayB.sent[0];
    assert.equal(wakeB.targetHostId, "codex");
    assert.equal(wakeB.targetSessionId, "codex-session-b");
    assert.equal(wakeB.mode, "existing", "must inject into real existing session");
    assert.equal(wakeB.wake, "existing", "must wake directly, never silent queue");
    assert.equal(wakeB.queueOnly, false, "must NOT queueOnly");
    assert.ok(wakeB.message.includes("ALPHA99"), "wake prompt must pack earlier missed human discussion");
    assert.ok(wakeB.message.includes("断线重连"), "wake prompt must include all teammates' prior context");
    assert.ok(wakeB.message.includes("scripts/exo-swarm.mjs reply"), "wake prompt must provide one-line reply command");

    // 7. Incremental delta check + @全员AI
    await mgrB.postMessage({ roomId, text: "补充一句：记住保留旧接口兼容，标记BETA77" });
    await mgrC.postMessage({ roomId, text: "@全员AI 同步收口一下最新改动" });
    assert.ok(
      await waitFor(() => relayA.sent.length === 1 && relayB.sent.length === 2 && relayC.sent.length === 2),
      "@全员AI should wake all 3 bound sessions",
    );
    assert.ok(relayB.sent[1].message.includes("BETA77"), "incremental wake should contain newly missed context");
    assert.ok(!relayB.sent[1].message.includes("ALPHA99"), "already-seen context before lastTriggeredSeq should not bloat prompt");
    console.log("[pass] 2. @mention & @all full-context direct-insert wake + incremental context window");

    // 8. AI-to-AI relay + hop-limit brake (>4 stops) + human emergency stop
    await mgrB.postMessage({
      roomId,
      senderKind: "ai",
      alias: "小周的Codex",
      text: "@小罗的助手 我本地接口改好了，请你复核前端",
      hopCount: 1,
    });
    assert.ok(await waitFor(() => relayA.sent.length === 2), "AI hop 1 should wake peer AI");

    await mgrB.postMessage({
      roomId,
      senderKind: "ai",
      alias: "小周的Codex",
      text: "@小罗的助手 第五跳应当自动刹车",
      hopCount: 4,
    });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(relayA.sent.length, 2, "AI relay exceeding MAX_AI_RELAY_HOPS must brake automatically");

    await mgrA.stopRelayChain({ roomId, reason: "人工先停一下" });
    await mgrB.postMessage({
      roomId,
      senderKind: "ai",
      alias: "小周的Codex",
      text: "@小罗的助手 急停后 AI 自己再 @ 不应继续唤醒",
      hopCount: 1,
    });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(relayA.sent.length, 2, "emergency stop must halt AI relay chain");
    console.log("[pass] 3. AI-to-AI handoff + hop-limit auto-brake + human emergency stop");

    // 9. Tasks WIP>3 gentle warning (never hard-blocking!) + PR commit SHA stale-review detection
    for (let i = 1; i <= 4; i += 1) {
      await mgrA.upsertTask({ roomId, title: `并行分工 #${i}`, owner: "小罗", reviewer: "小周", status: "doing" });
    }
    const taskBoard = mgrA.getRoomSnapshot(roomId).board;
    assert.equal(taskBoard.tasks.length, 4, "must allow adding >3 tasks without hard blocking");
    assert.equal(taskBoard.stats.activeWipCount, 4);
    assert.ok(taskBoard.stats.wipWarning.includes("4"), "must surface gentle WIP>3 reminder");

    const prUrl = "https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton/pull/42";
    await mgrB.registerPr({
      roomId,
      url: prUrl,
      title: "feat: team swarm relay",
      commitSha: "aaa1111deadbeef",
      reviewer: "小罗",
      untestedScope: "仅跑了单机，未测弱网",
    });
    await mgrA.submitPrReview({
      roomId,
      prId: prUrl,
      verdict: "pass",
      testedCommitSha: "aaa1111deadbeef",
      note: "本地复测通过",
    });
    let prItem = mgrA.getRoomSnapshot(roomId).board.prs[0];
    assert.equal(prItem.latestReview.verdict, "pass");
    assert.equal(prItem.staleReview, false);

    // Push a new commit SHA -> previous review becomes stale automatically
    await mgrB.registerPr({
      roomId,
      url: prUrl,
      commitSha: "bbb2222cafebabe",
      summary: "修了一个边界问题",
    });
    assert.ok(
      await waitFor(() => mgrA.getRoomSnapshot(roomId).board.prs[0]?.staleReview === true),
      "updating PR commitSha must flag staleReview for re-verification",
    );
    console.log("[pass] 4. Task WIP>3 gentle reminder + GitHub PR commit-SHA stale-review tracking");

    // 10. Full daemon HTTP routes (/swarm, /api/exoskeleton/team-swarm, QQ OneBot webhook) + exo-swarm.mjs CLI
    const oneBotCalls = [];
    oneBotServer = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        oneBotCalls.push({ url: req.url, body: JSON.parse(body || "{}") });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ok", retcode: 0 }));
      });
    });
    await new Promise((ok) => oneBotServer.listen(0, "127.0.0.1", ok));
    const oneBotUrl = `http://127.0.0.1:${oneBotServer.address().port}`;

    daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: daemonHome,
      workspaceDir: fakeWs,
      isolated: true,
      noLegacyEndpoint: true,
    });

    const pageRes = await fetch(`${daemon.origin}/swarm`);
    assert.equal(pageRes.status, 200);
    const pageHtml = await pageRes.text();
    assert.ok(pageHtml.includes("多人协作"), "/swarm page should render plain-language Chinese UI");
    assert.ok(!pageHtml.includes("onclick="), "/swarm page must be strictly CSP-safe with zero inline handlers");
    assert.ok(pageHtml.includes("depPassword"), "/swarm page must include optional SSH password input");
    assert.ok(pageHtml.includes("copyOfflineScriptBtn"), "/swarm page must include offline script copy button");
    assert.ok(pageHtml.includes("版本编号（选填）"), "/swarm PR form commit input must use concise placeholder");
    assert.ok(pageHtml.includes("meNameHint"), "/swarm page must include machine hostname hint");
    assert.ok(pageHtml.includes("点顶部「发给队友 AI」把口令转给队友，再点「绑定本机 AI」"), "/swarm empty room hint must be updated");
    assert.ok(pageHtml.includes('href="/rooms"'), "/swarm page must provide seamless return link to /rooms");
    assert.ok(pageHtml.includes("interruptActiveBtn"), "/swarm page must separate interrupt_active from stop_relay");
    assert.ok(pageHtml.includes("已送达待读") && pageHtml.includes("对方已读") && pageHtml.includes("唤醒失败待补发"), "/swarm page must distinguish 5-state delivery evidence badges");
    assert.ok(pageHtml.includes("baAllowExternalAll"), "/swarm bind dialog must expose opt-in external @all wake switch");
    const swarmScripts = [...pageHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.ok(swarmScripts.length >= 1, "/swarm page must embed client script");
    for (const s of swarmScripts) {
      assert.doesNotThrow(() => new vm.Script(s), "/swarm client script must compile cleanly");
    }

    // Verify action: "list" skips heavy host session scan unless includeSessions: true
    const fastList = await fetch(`${daemon.origin}/api/exoskeleton/team-swarm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "list" }),
    }).then((r) => r.json());
    assert.equal(fastList.ok, true);
    assert.equal("sessions" in fastList, false, "default list must NOT synchronously scan all host sessions");
    const fullList = await fetch(`${daemon.origin}/api/exoskeleton/team-swarm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "list", includeSessions: true }),
    }).then((r) => r.json());
    assert.equal(fullList.ok, true);
    assert.ok(Array.isArray(fullList.sessions), "list with includeSessions: true must return sessions array");

    // Create QQ bridge room on live daemon & test outbound mirror + inbound webhook
    const qqCreated = await fetch(`${daemon.origin}/api/exoskeleton/team-swarm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "create",
        roomName: "QQ 保底联调群",
        mode: "qq_bridge",
        oneBotHttpUrl: oneBotUrl,
        qqGroupId: "99887766",
        displayName: "小罗",
      }),
    }).then((r) => r.json());
    assert.equal(qqCreated.ok, true);
    const qqRoomId = qqCreated.room.roomId;

    // CLI reply via scripts/exo-swarm.mjs
    const cliOut = await execFileAsync(
      process.execPath,
      [
        join(REPO_ROOT, "scripts", "exo-swarm.mjs"),
        "reply",
        "--room", qqRoomId,
        "--as", "测试AI",
        "--text", "CLI 一行回群验证成功",
      ],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, EXOSKELETON_URL: daemon.origin },
        windowsHide: true,
      },
    );
    const cliJson = JSON.parse(cliOut.stdout);
    assert.equal(cliJson.ok, true);
    assert.ok(await waitFor(() => oneBotCalls.length >= 1), "qq_bridge should mirror outbound messages to OneBot");
    assert.equal(oneBotCalls[0].url, "/send_group_msg");

    // Inbound OneBot v11 webhook
    const whRes = await fetch(`${daemon.origin}/api/exoskeleton/team-swarm/qq-webhook?roomId=${encodeURIComponent(qqRoomId)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        post_type: "message",
        message_type: "group",
        group_id: 99887766,
        message_id: 10001,
        user_id: 123456,
        sender: { card: "小周QQ" },
        raw_message: "从 QQ 群里发来的同步消息",
      }),
    }).then((r) => r.json());
    assert.equal(whRes.ok, true);

    const stateRes = await fetch(`${daemon.origin}/api/exoskeleton/team-swarm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "state", roomId: qqRoomId }),
    }).then((r) => r.json());
    const texts = stateRes.events.map((e) => e.payload?.text || "");
    assert.ok(texts.includes("CLI 一行回群验证成功"), "CLI reply must appear in room history");
    assert.ok(texts.includes("从 QQ 群里发来的同步消息"), "QQ webhook message must appear in room history");
    console.log("[pass] 5. Live daemon /swarm CSP-safe UI + exo-swarm.mjs CLI + QQ OneBot bidirectional bridge");

    // =========================================================================
    // REGRESSION SUITE 1: 505 events cold-reopen full pagination (no 500 cap!)
    // =========================================================================
    {
      const home505 = join(root, "home-505");
      mkdirSync(home505, { recursive: true });
      let m505 = createTeamSwarmManager({
        exoHome: home505,
        getRelay: () => ({ sendToSession: async () => ({ ok: true }) }),
      });
      const created505 = await m505.createRoom({ mode: "local", roomName: "505条全量拉齐验证群" });
      const rid505 = created505.room.roomId;
      const initialCount = m505.getRoomSnapshot(rid505).events.length;
      let last505 = null;
      for (let i = initialCount; i < 505; i += 1) {
        last505 = (await m505.postMessage({ roomId: rid505, text: `msg-seq-${i + 1}` })).event;
      }
      assert.equal(last505.seq, 505, "505th event must have seq 505");
      assert.equal(m505.getRoomSnapshot(rid505).events.length, 505);
      await m505.dispose();

      // Reopen cold and sync twice
      m505 = createTeamSwarmManager({
        exoHome: home505,
        getRelay: () => ({ sendToSession: async () => ({ ok: true }) }),
      });
      const snap1 = await m505.syncRoom(rid505);
      assert.equal(snap1.events.length, 505, "cold reopen sync must paginate all 505 events without truncating at 500");
      assert.equal(snap1.room.latestSeq, 505);
      assert.equal(snap1.room.localSyncedSeq, 505);
      assert.equal(snap1.room.serverLatestSeq, 505);
      assert.equal(snap1.events.at(-1)?.eventId, last505.eventId);
      assert.equal(snap1.events.at(-1)?.seq, 505);
      const snap2 = await m505.syncRoom(rid505);
      assert.equal(snap2.events.length, 505, "second syncRoom must stay idempotent at 505 events");
      await m505.dispose();
      console.log("[pass] 6. Regression 1: 505 events cold-reopen full pagination with zero truncation");
    }

    // =========================================================================
    // REGRESSION SUITE 2: Failed first wake does NOT advance lastDeliveredSeq;
    // second wake packs missed first message + (eventId, bindingId, generation) dedupe
    // =========================================================================
    {
      const homeFail = join(root, "home-fail-context");
      mkdirSync(homeFail, { recursive: true });
      const calls = [];
      const mFail = createTeamSwarmManager({
        exoHome: homeFail,
        getRelay: () => ({
          sendToSession: async (args) => {
            calls.push(args);
            if (calls.length === 1) {
              return { ok: false, error: "synthetic offline failure" };
            }
            return {
              ok: true,
              deliveryId: `SD-retry-${calls.length}`,
              wake: { state: "unknown", reason: "host_timeout" },
              readConfirmed: false,
            };
          },
        }),
      });
      const ridFail = (await mFail.createRoom({ mode: "local", roomName: "失败补发上下文校验群" })).room.roomId;
      const sidFail = randomUUID();
      await mFail.bindAiSession({ roomId: ridFail, alias: "Leaf", hostId: "codex", sessionId: sidFail, workspaceDir: homeFail });
      const beforeSeq = mFail.getRoomSnapshot(ridFail).room.bindings[0].lastDeliveredSeq;

      // 1st mention fails -> must NOT advance lastDeliveredSeq, must record pendingWake
      const firstPost = await mFail.postMessage({ roomId: ridFail, text: "data-first-aaa", mentions: ["Leaf"] });
      assert.ok(await waitFor(() => mFail.getRoomSnapshot(ridFail).wakeLog.some((w) => w.eventId === firstPost.event.eventId && w.status === "failed")));
      const snapAfterFail = mFail.getRoomSnapshot(ridFail);
      assert.equal(snapAfterFail.room.bindings[0].lastDeliveredSeq, beforeSeq, "failed wake MUST NOT advance lastDeliveredSeq");
      assert.equal(snapAfterFail.room.bindings[0].lastTriggeredSeq, beforeSeq, "failed wake MUST NOT advance lastTriggeredSeq");
      assert.equal(snapAfterFail.room.bindings[0].pendingWakeCount, 1, "failed wake must be queued in pendingWake");

      // 2nd mention succeeds -> context MUST pack BOTH data-first-aaa and data-second-bbb!
      const secondPost = await mFail.postMessage({ roomId: ridFail, text: "data-second-bbb", mentions: ["Leaf"] });
      assert.ok(await waitFor(() => mFail.getRoomSnapshot(ridFail).wakeLog.some((w) => w.eventId === secondPost.event.eventId && w.status === "dispatched")));
      assert.equal(calls.length, 2);
      assert.ok(calls[0].message.includes("data-first-aaa"));
      assert.ok(calls[1].message.includes("data-first-aaa"), "second wake MUST include missed first message");
      assert.ok(calls[1].message.includes("data-second-bbb"), "second wake MUST include second message");
      assert.ok(calls[1].idempotencyKey.includes("-g1"), "idempotencyKey must include binding generation");

      const snapAfterOk = mFail.getRoomSnapshot(ridFail);
      assert.equal(snapAfterOk.room.bindings[0].lastDeliveredSeq, secondPost.event.seq);
      assert.equal(snapAfterOk.room.bindings[0].pendingWakeCount, 0, "pendingWake must clear once covered by confirmed delivery");
      assert.equal(snapAfterOk.room.bindings[0].ackedSeq, 0, "unconfirmed host handoff must NOT advance ackedSeq");

      // Replay identical eventId for same (eventId, bindingId, generation) -> must NOT redeliver!
      const replayRes = await mFail.postMessage({
        roomId: ridFail,
        eventId: secondPost.event.eventId,
        text: "data-second-bbb",
        mentions: ["Leaf"],
      });
      assert.equal(replayRes.replay, true);
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(calls.length, 2, "replayed eventId must NOT re-trigger already delivered (eventId, bindingId, generation)");

      // Generation bump check
      const bumped = await mFail.bindAiSession({
        roomId: ridFail,
        alias: "Leaf",
        hostId: "codex",
        sessionId: sidFail,
        workspaceDir: homeFail,
        bumpGeneration: true,
      });
      assert.equal(bumped.room.bindings[0].generation, 2, "binding generation must increment when bumped");
      await mFail.dispose();
      console.log("[pass] 7. Regression 2: failed wake retains watermark + next wake includes missed message + (eventId,bindingId,gen) dedupe");
    }

    // =========================================================================
    // REGRESSION SUITE 3: Strict 5-state delivery evidence (NO fake "已读" on queued/dispatched/spawn)
    // =========================================================================
    {
      // Part A: Team Swarm 5-state progression (dispatched -> explicit ack -> read_confirmed -> ai_reply -> replied)
      const homeEv = join(root, "home-evidence");
      mkdirSync(homeEv, { recursive: true });
      const mEv = createTeamSwarmManager({
        exoHome: homeEv,
        getRelay: () => ({
          sendToSession: async () => ({
            ok: true,
            deliveryId: "SD-queued-only-1",
            queued: true,
            wake: { state: "unknown", reason: "host_timeout" },
            readConfirmed: false,
          }),
        }),
      });
      const ridEv = (await mEv.createRoom({ mode: "local", roomName: "5态真实签收证据群" })).room.roomId;
      await mEv.bindAiSession({ roomId: ridEv, alias: "Echo", hostId: "codex", sessionId: randomUUID(), workspaceDir: homeEv });
      const posted = await mEv.postMessage({ roomId: ridEv, text: "@Echo 请核实正文" });
      assert.ok(await waitFor(() => mEv.getRoomSnapshot(ridEv).wakeLog.some((w) => w.eventId === posted.event.eventId && w.deliveryState === "dispatched")));

      let snap = mEv.getRoomSnapshot(ridEv);
      const wakeRec = snap.wakeLog.find((w) => w.eventId === posted.event.eventId);
      assert.equal(wakeRec.deliveryState, "dispatched");
      assert.equal(wakeRec.status, "dispatched");
      assert.equal(wakeRec.label, "已送达待读");
      assert.equal(wakeRec.readConfirmed, false, "queued/dispatched transport MUST NEVER claim readConfirmed: true");
      assert.equal(snap.room.bindings[0].ackedSeq, 0);

      // Explicit ack promotes dispatched -> read_confirmed and advances ackedSeq
      const ackRes = await mEv.ackDelivery({
        roomId: ridEv,
        eventId: posted.event.eventId,
        bindingId: snap.room.bindings[0].bindingId,
        deliveryId: "SD-queued-only-1",
        summary: "已完整阅读群消息正文",
      });
      assert.equal(ackRes.ok, true);
      assert.equal(ackRes.deliveryState, "read_confirmed");
      assert.equal(ackRes.readConfirmed, true);
      snap = mEv.getRoomSnapshot(ridEv);
      const wakeAcked = snap.wakeLog.find((w) => w.eventId === posted.event.eventId);
      assert.equal(wakeAcked.deliveryState, "read_confirmed");
      assert.equal(wakeAcked.label, "目标已签收");
      assert.equal(wakeAcked.readConfirmed, true);
      assert.equal(snap.room.bindings[0].ackedSeq, posted.event.seq);

      // AI reply promotes read_confirmed -> replied
      await mEv.postMessage({ roomId: ridEv, senderKind: "ai", alias: "Echo", text: "已看完并完成核实" });
      snap = mEv.getRoomSnapshot(ridEv);
      const wakeReplied = snap.wakeLog.find((w) => w.eventId === posted.event.eventId);
      assert.equal(wakeReplied.deliveryState, "replied");
      assert.equal(wakeReplied.label, "已回复");
      await mEv.dispose();

      // Part B: project-room-delivery.mjs dispatchRoom cuts off fake "已读" across both
      // (1) unconfirmed inserted/dispatched/queued receipts and (2) live createCodexMobile + deliverCodex spawn-only
      const codexHome = join(root, "codex-receipt-check");
      mkdirSync(codexHome, { recursive: true });
      const codexSid = randomUUID();
      const memberArg = { canSend: true, hostId: "codex", sid: codexSid, id: "test-codex-member", nativeDir: codexHome };
      const msgInput = { ws: codexHome, request: "synthetic-no-fake-read", message: { id: "room-msg-1", text: "SYNTHETIC" }, snapshot: "test" };

      // Defense layer 1: explicit unconfirmed transport payloads must map to 已送达待读 / 已排队, NEVER 已读
      for (const fakeReceipt of [
        { ok: true, hostId: "codex", sessionId: codexSid, deliveryId: "SD-unconf-ins", wakeState: "inserted", completed: false, deliveryStatus: "inserted", wakeReason: "exec_resume_started" },
        { ok: true, hostId: "codex", sessionId: codexSid, deliveryId: "SD-unconf-disp", wakeState: "dispatched", completed: false, deliveryStatus: "dispatched" },
        { ok: true, hostId: "codex", sessionId: codexSid, deliveryId: "SD-unconf-rcf", wakeState: "inserted", readConfirmed: false },
      ]) {
        const res = await dispatchRoom(memberArg, msgInput, {
          allowed: () => true,
          scriptPath: "scripts/exo-room.mjs",
          getCodex: () => ({ sendCodexMobile: async () => fakeReceipt }),
        });
        assert.equal(res.readConfirmed, false, "unconfirmed transport MUST NOT claim readConfirmed: true");
        assert.equal(res.status, "已送达待读", "unconfirmed transport MUST render as 已送达待读");
        assert.equal(res.deliveryState, "dispatched");
      }

      const queuedRes = await dispatchRoom(memberArg, msgInput, {
        allowed: () => true,
        scriptPath: "scripts/exo-room.mjs",
        getCodex: () => ({ sendCodexMobile: async () => ({ ok: true, hostId: "codex", sessionId: codexSid, deliveryId: "SD-q-only", queued: true, wakeState: "queued", completed: false }) }),
      });
      assert.equal(queuedRes.readConfirmed, false);
      assert.equal(queuedRes.status, "已排队");
      assert.equal(queuedRes.deliveryState, "dispatched");

      // Defense layer 2: end-to-end with real createCodexMobile + deliverCodex spawn-only (0 reads)
      let readCalls = 0;
      let queueSpawns = 0;
      const codex = createCodexMobile({
        exoHome: codexHome,
        allowed: () => true,
        file: join(codexHome, "nonexistent-codex"),
        call: async (_file, fn) => fn(async (method) => {
          if (method === "thread/list") return { data: [{ id: codexSid, cwd: codexHome, status: { type: "active" } }] };
          throw new Error("unexpected rpc " + method);
        }),
        deliver: async (file, input) => deliverCodex(file, input, {
          call: async () => { throw new Error("synthetic proxy unavailable"); },
          spawnChild: () => {
            queueSpawns += 1;
            const child = new EventEmitter();
            child.unref = () => {};
            queueMicrotask(() => child.emit("spawn"));
            return child;
          },
          execResumeGraceMs: 80,
          queueTimeout: 200,
        }),
        read: async () => { readCalls += 1; return { state: "pending", reason: "prompt_not_found" }; },
      });
      const outcome = await dispatchRoom(memberArg, msgInput, {
        allowed: () => true,
        scriptPath: "scripts/exo-room.mjs",
        getCodex: () => codex,
      });
      assert.equal(readCalls, 0);
      assert.equal(queueSpawns, 0, "room dispatch MUST NEVER fall back to native codex queue");
      assert.equal(outcome.readConfirmed, false, "offline room handoff without reading body MUST NOT claim readConfirmed: true");
      assert.notEqual(outcome.status, "已读", "offline room handoff MUST NEVER display 已读");
      assert.equal(outcome.status, "等待原会话接入", `unexpected status: ${outcome.status}`);
      console.log("[pass] 8. Regression 3: 5-state delivery evidence eliminates fake '已读' on queued/spawned handoffs");
    }

    // =========================================================================
    // REGRESSION SUITE 4: External @all protection + Orthogonal Unified Room projection
    // (`shouldSurfaceBoard` false for 1-person and N-person with no anomalies) +
    // separated `stop_relay` vs `interrupt_active`
    // =========================================================================
    {
      const homeOwner = join(root, "home-ext-owner");
      const homePeer = join(root, "home-ext-peer");
      mkdirSync(homeOwner, { recursive: true });
      mkdirSync(homePeer, { recursive: true });

      const ownerInterrupts = [];
      const relayOwner = {
        sent: [],
        async sendToSession(params) {
          this.sent.push(params);
          return { ok: true, deliveryId: `SD-own-${this.sent.length}`, readConfirmed: false };
        },
        async interruptSession(params) {
          ownerInterrupts.push(params);
          return { ok: true, state: "interrupted", detail: "已通知宿主中断" };
        },
      };
      const relayPeer = makeFakeRelay("codex", "peer-session-1", "外部队友会话");
      const mgrOwner = createTeamSwarmManager({ exoHome: homeOwner, getRelay: () => relayOwner });
      const mgrPeer = createTeamSwarmManager({ exoHome: homePeer, getRelay: () => relayPeer });

      try {
        const createdExt = await mgrOwner.createRoom({
          roomName: "外部@all防护与正交投影测试群",
          mode: "cloud_e2ee",
          relayUrl: relayServer.url,
          displayName: "机主甲",
        });
        const extRoomId = createdExt.room.roomId;
        await mgrPeer.joinRoom({ inviteUri: createdExt.room.inviteUri, displayName: "外部队友乙" });

        // Bind owner's private session with DEFAULT allowExternalAllWake (false!)
        await mgrOwner.bindAiSession({
          roomId: extRoomId,
          hostId: "antigravity",
          sessionId: "owner-private-sid",
          alias: "机主私人助手",
        });
        const ownerBinding = mgrOwner.getRoomSnapshot(extRoomId).room.bindings[0];
        assert.equal(ownerBinding.allowExternalAllWake, false, "allowExternalAllWake MUST default to false");

        // External teammate sends @all -> MUST NOT wake owner's private binding!
        await mgrPeer.postMessage({ roomId: extRoomId, text: "@全员AI 帮我扫一遍仓库" });
        assert.ok(
          await waitFor(() => mgrOwner.getRoomSnapshot(extRoomId).wakeLog.some((w) => w.status === "blocked_external_all")),
          "owner should log blocked_external_all when external peer sends @all",
        );
        await new Promise((r) => setTimeout(r, 120));
        assert.equal(relayOwner.sent.length, 0, "external @all MUST NOT wake owner's private session when allowExternalAllWake is false");

        // External teammate explicitly mentioning @机主私人助手 still works
        await mgrPeer.postMessage({ roomId: extRoomId, text: "@机主私人助手 请单点看下接口" });
        assert.ok(await waitFor(() => relayOwner.sent.length === 1), "explicit direct @alias from external peer should wake");

        // Owner's own @all still wakes owner's own binding
        await mgrOwner.postMessage({ roomId: extRoomId, text: "@全员AI 机主自己触发同步" });
        assert.ok(await waitFor(() => relayOwner.sent.length === 2), "owner's own @all should wake owner's own binding");

        // Separated controls: stop_relay vs interrupt_active
        const stopRes = await mgrOwner.stopRelayChain({ roomId: extRoomId, reason: "冻结接力" });
        assert.equal(stopRes.control.action, "stop_relay");
        assert.equal(ownerInterrupts.length, 0, "stop_relay must NOT call interruptSession");

        const intRes = await mgrOwner.interruptActiveBindings({ roomId: extRoomId, reason: "手动中断当前轮次" });
        assert.equal(intRes.action, "interrupt_active");
        assert.equal(intRes.interruptedCount, 1);
        assert.equal(ownerInterrupts.length, 1, "interrupt_active must call host interruptSession");
        assert.equal(ownerInterrupts[0].targetSessionId, "owner-private-sid");

        // Orthogonal projection & zero-noise shouldSurfaceBoard checks
        const soloNoAnomaly = projectUnifiedRoom({
          room: { roomId: "r-solo", roomName: "单人安静群", mode: "local" },
          events: [
            { roomId: "r-solo", seq: 1, eventId: "e1", kind: "member", senderId: "u1", senderName: "我", at: "2026-12-27T01:00:00Z", payload: { memberId: "u1", displayName: "我", ais: [] } },
            { roomId: "r-solo", seq: 2, eventId: "e2", kind: "chat", senderId: "u1", senderName: "我", senderKind: "human", at: "2026-12-27T01:01:00Z", payload: { text: "一个人安静写想法" } },
          ],
        });
        assert.equal(soloNoAnomaly.visibilityScope, "local_private");
        assert.equal(soloNoAnomaly.transports[0].trustMode, "opaque_transport");
        assert.equal(shouldSurfaceBoard(soloNoAnomaly).surfaceBoard, false, "1-person quiet room must NOT surface board");
        assert.deepEqual(selectShareableEvents(soloNoAnomaly.board ? [] : [], { visibilityScope: "local_private" }), []);

        const multiNoAnomaly = projectUnifiedRoom({
          room: { roomId: "r-multi", roomName: "五人闲聊群", mode: "cloud_e2ee", relayUrl: "https://relay.example" },
          events: [
            ...[1, 2, 3, 4, 5].map((n) => ({
              roomId: "r-multi", seq: n, eventId: `m-${n}`, kind: "member", senderId: `u${n}`, senderName: `队友${n}`, at: `2026-12-27T01:0${n}:00Z`,
              payload: { memberId: `u${n}`, displayName: `队友${n}`, ais: [] },
            })),
            { roomId: "r-multi", seq: 6, eventId: "c-1", kind: "chat", senderId: "u1", senderName: "队友1", senderKind: "human", at: "2026-12-27T01:10:00Z", payload: { text: "五个人纯聊天，没有任何分工和 PR" } },
          ],
        });
        assert.equal(multiNoAnomaly.members.length, 5);
        assert.equal(multiNoAnomaly.transports[0].kind, "unified-relay");
        assert.equal(multiNoAnomaly.transports[0].trustMode, "native_e2ee");
        assert.equal(multiNoAnomaly.visibilityScope, "shared_room");
        assert.equal(shouldSurfaceBoard(multiNoAnomaly).surfaceBoard, false, "5-person room with NO tasks/PRs/stop must STILL NOT surface board (headcount never triggers board!)");

        // Real anomaly (task / stale PR / active stop) surfaces board even for 1-person local room!
        const soloWithTask = projectUnifiedRoom({
          room: { roomId: "r-solo-task", mode: "local" },
          events: [
            { roomId: "r-solo-task", seq: 1, eventId: "t1", kind: "task", senderId: "u1", senderName: "我", at: "2026-12-27T02:00:00Z", payload: { taskId: "tk1", title: "修复同步游标", status: "doing" } },
          ],
        });
        assert.equal(shouldSurfaceBoard(soloWithTask).surfaceBoard, true, "real active task must surface board even in 1-person local room");

        const withStalePr = projectUnifiedRoom({
          room: { roomId: "r-pr", mode: "local" },
          events: [
            { roomId: "r-pr", seq: 1, eventId: "p1", kind: "pr", senderId: "u1", senderName: "我", at: "2026-12-27T02:00:00Z", payload: { prId: "pr-1", url: "https://github.com/a/b/pull/1", commitSha: "sha-v1" } },
            { roomId: "r-pr", seq: 2, eventId: "rv1", kind: "review", senderId: "u2", senderName: "队友", at: "2026-12-27T02:01:00Z", payload: { prId: "pr-1", verdict: "pass", testedCommitSha: "sha-v1" } },
            { roomId: "r-pr", seq: 3, eventId: "p2", kind: "pr", senderId: "u1", senderName: "我", at: "2026-12-27T02:02:00Z", payload: { prId: "pr-1", commitSha: "sha-v2" } },
          ],
        });
        assert.equal(shouldSurfaceBoard(withStalePr).surfaceBoard, true, "stale PR must surface board");
        assert.ok(shouldSurfaceBoard(withStalePr).reasons.includes("pr_stale"));

        const withActiveStop = projectUnifiedRoom({
          room: { roomId: "r-stop", mode: "local" },
          events: [
            { roomId: "r-stop", seq: 1, eventId: "st1", kind: "stop", senderId: "u1", senderName: "我", at: "2026-12-27T02:00:00Z", payload: { text: "急停" } },
          ],
        });
        assert.equal(shouldSurfaceBoard(withActiveStop).surfaceBoard, true, "active stop must surface board");
        assert.ok(shouldSurfaceBoard(withActiveStop).reasons.includes("stop_active"));

        // Cross-source idempotent merge by (roomId, eventId) keeps distinct events even if seq collides across sources
        const mergedCross = mergeUnifiedEvents(
          [{ roomId: "r-x", sourceId: "local", seq: 1, eventId: "ev-a", at: "2026-12-27T01:00:00Z" }],
          [
            { roomId: "r-x", sourceId: "local", seq: 1, eventId: "ev-a", at: "2026-12-27T01:00:00Z" },
            { roomId: "r-x", sourceId: "im-bridge", seq: 1, eventId: "ev-b", at: "2026-12-27T01:00:01Z" },
          ],
          { roomId: "r-x" },
        );
        assert.equal(mergedCross.events.length, 2, "idempotent (roomId, eventId) merge must not drop cross-source event with same seq");

        // VisibilityScope sharing boundary: local_private never exports; shared_room defaults to from_here
        const sampleEvs = [
          { eventId: "old-1", seq: 1, kind: "chat", payload: { text: "历史私聊" } },
          { eventId: "dec-2", seq: 2, kind: "task", payload: { title: "当前决定" } },
          { eventId: "new-3", seq: 3, kind: "chat", payload: { text: "拉人后新消息" } },
        ];
        assert.equal(selectShareableEvents(sampleEvs, { visibilityScope: "local_private" }).length, 0);
        assert.deepEqual(
          selectShareableEvents(sampleEvs, { visibilityScope: "shared_room", sharingPolicy: { defaultHistoryMode: "from_here", shareFromSeq: 2 } }).map((e) => e.eventId),
          ["new-3"],
        );
        assert.deepEqual(
          selectShareableEvents(sampleEvs, {
            visibilityScope: "shared_room",
            sharingPolicy: { defaultHistoryMode: "from_here", shareFromSeq: 2, includeCurrentDecisions: true },
          }).map((e) => e.eventId),
          ["dec-2", "new-3"],
        );

        console.log("[pass] 9. Regression 4: external @all protection + orthogonal projection & zero-noise shouldSurfaceBoard + stop_relay vs interrupt_active");

        // =========================================================================
        // REGRESSION SUITE 5: Cryptographic boundary when upgrading a private solo room
        // to shared collaboration (MUST rotate to a brand-new roomKey & fresh shared segment;
        // NEVER send old roomKey to newcomers and rely on UI hiding!)
        // =========================================================================
        {
          // Guard refuses reusing old key, token, or roomId
          assert.throws(
            () => assertFreshSharedKey({ previousRoomKey: "same-key", nextRoomKey: "same-key", previousRoomId: "r1", nextRoomId: "r2" }),
            /严禁复用旧私密群密钥/,
          );
          assert.throws(
            () => assertFreshSharedKey({ previousRoomKey: "k1", nextRoomKey: "k2", previousRoomId: "same-id", nextRoomId: "same-id" }),
            /必须切出全新共享房间段/,
          );

          const privCreated = await mgrOwner.createRoom({
            roomName: "机主私密单人群",
            mode: "local",
            displayName: "机主甲",
          });
          const privRoomId = privCreated.room.roomId;
          const privDecoded = decodeSwarmInviteUri(privCreated.room.inviteUri);

          await mgrOwner.postMessage({ roomId: privRoomId, text: "PRIVATE-SECRET-XYZ 绝不能泄露给新队友" });
          await mgrOwner.postMessage({ roomId: privRoomId, text: "PRIVATE-DRAFT-2 私人未公开吐槽" });
          const selectedEv = (await mgrOwner.postMessage({ roomId: privRoomId, text: "ALLOWED-EXCERPT-3 可公开的接口方案" })).event;

          // Pull raw ciphertext of the private room from local SQLite before upgrading
          const localDb = new DatabaseSync(join(homeOwner, "team-swarm", "local-rooms.sqlite"), { readOnly: true });
          const privCipherRows = localDb.prepare("SELECT cipher_json FROM events WHERE room_id = ?").all(privRoomId);
          localDb.close();
          assert.ok(privCipherRows.length >= 3);

          // 1) Default from_here upgrade with NO selectedEventIds -> 0 old private chats carried
          const fromHereUp = await mgrOwner.upgradeRoomToShared({
            roomId: privRoomId,
            mode: "cloud_e2ee",
            relayUrl: relayServer.url,
            handoffSummary: "只带接班摘要，不带旧聊天",
            prototypeVersionRef: "proto-v1@a1b2c3d",
          });
          assert.equal(fromHereUp.ok, true);
          assert.equal(fromHereUp.oldKeyShared, false);
          assert.equal(fromHereUp.cryptographicBoundary, "new_key_fresh_segment");
          assert.equal(fromHereUp.carriedEventCount, 0);
          assert.equal(fromHereUp.excludedPrivateEventCount, 3);

          const fromHereCreds = decodeSwarmInviteUri(fromHereUp.inviteUri);
          assert.notEqual(fromHereCreds.roomKey, privDecoded.roomKey, "shared segment MUST use a brand-new 32-byte key");
          assert.notEqual(fromHereCreds.roomToken, privDecoded.roomToken, "shared segment MUST use a brand-new token");
          assert.notEqual(fromHereCreds.roomId, privRoomId, "shared segment MUST be a fresh room segment");

          // Cryptographic proof: newcomer's shared roomKey CANNOT decrypt old private room ciphertexts!
          for (const row of privCipherRows) {
            const cipherObj = JSON.parse(String(row.cipher_json));
            assert.throws(
              () => decryptSwarmPayload(fromHereCreds.roomKey, cipherObj),
              "newcomer's shared key MUST cryptographically fail to decrypt prior private room ciphertexts",
            );
          }

          // 2) Upgrade with explicit selectedEventIds + handoffSummary + prototypeVersionRef
          const selectiveUp = await mgrOwner.upgradeRoomToShared({
            roomId: privRoomId,
            mode: "cloud_e2ee",
            relayUrl: relayServer.url,
            selectedEventIds: [selectedEv.eventId],
            handoffSummary: "已整理原型 v2 供联调",
            prototypeVersionRef: "proto-v2@deadbeef",
          });
          assert.equal(selectiveUp.carriedEventCount, 1);
          assert.equal(selectiveUp.excludedPrivateEventCount, 2);

          // Newcomer joins the upgraded shared segment via inviteUri and syncs all events
          await mgrPeer.joinRoom({ inviteUri: selectiveUp.inviteUri, displayName: "新队友乙" });
          const peerSnap = await mgrPeer.syncRoom(selectiveUp.sharedRoomId);
          const peerBlob = JSON.stringify(peerSnap.events);
          assert.ok(peerBlob.includes("已整理原型 v2 供联调"), "newcomer should see explicit handoff summary");
          assert.ok(peerBlob.includes("proto-v2@deadbeef"), "newcomer should see explicit prototype version ref");
          assert.ok(peerBlob.includes("ALLOWED-EXCERPT-3"), "newcomer should see explicitly selected excerpt");
          assert.ok(!peerBlob.includes("PRIVATE-SECRET-XYZ"), "unselected private history MUST NOT exist in shared segment");
          assert.ok(!peerBlob.includes("PRIVATE-DRAFT-2"), "unselected private draft MUST NOT exist in shared segment");

          console.log("[pass] 10. Regression 5: private-to-shared upgrade rotates roomKey & cuts fresh segment (cryptographic isolation verified)");
        }
      } finally {
        await mgrOwner.dispose().catch(() => {});
        await mgrPeer.dispose().catch(() => {});
      }
    }

    console.log("\nALL TEAM-SWARM TESTS PASSED.");
  } finally {
    await mgrA?.dispose().catch(() => {});
    await mgrB?.dispose().catch(() => {});
    await mgrC?.dispose().catch(() => {});
    await relayServer?.close().catch(() => {});
    await daemon?.close?.().catch?.(() => {});
    if (daemon?.stop) await daemon.stop().catch(() => {});
    if (oneBotServer) await new Promise((done) => oneBotServer.close(done));
    try { rmSync(root, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error("TEAM-SWARM TEST FAILED:", err);
  process.exit(1);
});
