#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { startSwarmRelayServer } from "../scripts/swarm-relay-server.mjs";
import { createTeamSwarmManager, extractMentionsFromText } from "./team-swarm.mjs";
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
    // 1. Mention parser sanity
    assert.deepEqual(extractMentionsFromText("让 @小罗的助手 和 @小周的Codex 一起看下，或者 @全员AI"), [
      "小罗的助手",
      "小周的Codex",
      "全员AI",
    ]);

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

    // Bind each teammate's real local AI session
    await mgrA.bindAiSession({ roomId, hostId: "antigravity", sessionId: "ag-session-a", alias: "小罗的助手" });
    await mgrB.bindAiSession({ roomId, hostId: "codex", sessionId: "codex-session-b", alias: "小周的Codex" });
    await mgrC.bindAiSession({ roomId, hostId: "dsh", sessionId: "dsh-session-c", alias: "小张的DSH" });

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
