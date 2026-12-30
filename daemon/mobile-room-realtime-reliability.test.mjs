import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  computeClientHelloAuthTag,
  computeWsAccept,
  createWsFrameParser,
  decryptStreamFrame,
  deriveStreamKeys,
  E2EE_STREAM_PATH,
  encodeWsClose,
  encodeWsFrame,
  encryptStreamFrame,
  verifyHelloOkAuthTag,
} from "./e2ee-stream.mjs";
import { createE2eeStreamHandlers } from "./e2ee-stream-handlers.mjs";
import { keyOf, protocol } from "./project-room-feed.mjs";
import { createProjectRoom } from "./project-room.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const now = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeRoomFixture(opts = {}) {
  const home = mkdtempSync(join(tmpdir(), "exo-room-realtime-"));
  const ws = join(home, "proj-alpha");
  mkdirSync(ws, { recursive: true });
  const agSid = randomUUID();
  const cxSid = randomUUID();
  const dshSid = "dsh-sess-rt-1";
  const ids = {
    ag: keyOf("antigravity", agSid),
    cx: keyOf("codex", cxSid),
    dsh: keyOf("dsh", dshSid),
  };
  const state = {
    home,
    ws,
    agSid,
    cxSid,
    dshSid,
    ids,
    emitted: [],
    catalogCalls: { codex: 0, antigravity: 0, dsh: 0 },
    dshDelayMs: 0,
    dshTitle: "DSH 初始标题",
    codexCatalogOverride: null,
    dshCatalogOverride: null,
    events: new Map([[ws, []]]),
  };

  const relayStore = mountSessionRelayRoutes(
    { register: () => () => {} },
    { exoHome: home, allowWake: () => ({ allowed: false }), getAntigravityApi: () => null, codexReturnEnabled: false },
  );

  const relayFacade = {
    listAllSessions: async ({ hostId }) => {
      if (hostId === "dsh") {
        state.catalogCalls.dsh += 1;
        if (state.dshDelayMs > 0) await sleep(state.dshDelayMs);
        if (state.dshCatalogOverride) return state.dshCatalogOverride;
        return {
          ok: true,
          sessions: [{ id: dshSid, hostId: "dsh", workspaceDir: ws, title: state.dshTitle, updatedAt: now(), runState: "RUN_STATE_RUNNING" }],
        };
      }
      state.catalogCalls.antigravity += 1;
      return {
        ok: true,
        sessions: [{ id: agSid, hostId: "antigravity", workspaceDir: ws, title: "反重力主控", updatedAt: now(), runState: "RUN_STATE_RUNNING" }],
      };
    },
    roomLetters: (dir) => relayStore.roomLetters(dir),
    getFullDelivery: (args) => relayStore.getFullDelivery(args),
    ackDelivery: (args) => relayStore.ackDelivery(args),
    sendToSession: async (args) => {
      if (args.targetHostId === "dsh") {
        return { ok: true, ...args, deliveryStatus: "sent_live", deliveryId: "SD-dsh-" + randomUUID().slice(0, 8) };
      }
      return relayStore.sendToSession({ ...args, wake: "queue" });
    },
  };

  const codexFacade = {
    entryAvailable: true,
    listCodexMobile: async () => {
      state.catalogCalls.codex += 1;
      if (state.codexCatalogOverride) return state.codexCatalogOverride;
      return {
        ok: true,
        sessions: [{ id: cxSid, hostId: "codex", workspaceDir: ws, title: "Codex 主控", updatedAt: now(), runState: "RUN_STATE_RUNNING" }],
      };
    },
    deliverCodexRoom: async (payload) => ({
      ok: true,
      hostId: "codex",
      sessionId: payload.sessionId,
      deliveryId: "SD-cx-" + randomUUID().slice(0, 8),
      wakeState: "inserted",
      readConfirmed: true,
    }),
  };

  const buildRoom = (roomOpts = {}) =>
    createProjectRoom({
      exoHome: home,
      workspaces: () => ({ workspaces: [{ workspaceDir: ws, name: "实时可靠性演示", isActive: true }] }),
      resolveProject: async (workspaceDir) => ({
        ok: true,
        workspaceDir,
        kernel: {
          getState: () => ({ workspaceDir, blueprint: { nodes: [] } }),
          getChassis: () => ({
            timeline: {
              readAll: () => structuredClone(state.events.get(workspaceDir) || []),
              append: (e) => state.events.get(workspaceDir).push(structuredClone({ ...e, id: randomUUID(), recordedAt: now() })),
            },
          }),
        },
      }),
      getRelay: () => relayFacade,
      getCodex: () => codexFacade,
      allowed: () => true,
      scriptPath: join(home, "exo-room.mjs"),
      emitEvent: (ev, data) => state.emitted.push({ ev, data }),
      ...opts,
      ...roomOpts,
    });

  state.room = buildRoom();
  state.restart = (roomOpts = {}) => {
    state.room = buildRoom(roomOpts);
    return state.room;
  };
  state.cleanup = async () => {
    await state.room?.awaitDeliveries?.();
    relayStore.dispose();
    rmSync(home, { recursive: true, force: true });
  };
  return state;
}

async function connectEncryptedStream(port, { keyBuf, keyId, bearerToken, deviceId }) {
  const wsKey = randomBytes(16).toString("base64");
  const expectedAccept = computeWsAccept(wsKey);

  const rawClient = await new Promise((resolveConn, rejectConn) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    let upgraded = false;
    let headerBuf = Buffer.alloc(0);
    const frameQueue = [];
    const frameWaiters = [];
    const parser = createWsFrameParser({
      requireMask: false,
      onProtocolError: () => {},
      onFrame: (frame) => {
        const w = frameWaiters.shift();
        if (w) w(frame);
        else frameQueue.push(frame);
      },
    });
    socket.on("error", (err) => { if (!upgraded) rejectConn(err); });
    socket.on("connect", () => {
      socket.write([
        `GET ${E2EE_STREAM_PATH} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${wsKey}`,
        "Sec-WebSocket-Version: 13",
        `Authorization: Bearer ${bearerToken}`,
        "", "",
      ].join("\r\n"));
    });
    socket.on("data", (chunk) => {
      if (upgraded) { parser(chunk); return; }
      headerBuf = Buffer.concat([headerBuf, chunk]);
      const idx = headerBuf.indexOf("\r\n\r\n");
      if (idx < 0) return;
      const headStr = headerBuf.subarray(0, idx).toString("utf8");
      const rest = headerBuf.subarray(idx + 4);
      const [statusLine, ...hdrLines] = headStr.split("\r\n");
      if (!statusLine.includes("101")) {
        rejectConn(new Error(`WS upgrade failed: ${statusLine}`));
        socket.destroy();
        return;
      }
      const acceptLine = hdrLines.find((l) => l.toLowerCase().startsWith("sec-websocket-accept:"));
      const gotAccept = acceptLine ? acceptLine.split(":").slice(1).join(":").trim() : "";
      if (gotAccept !== expectedAccept) {
        rejectConn(new Error(`Bad Sec-WebSocket-Accept: ${gotAccept}`));
        socket.destroy();
        return;
      }
      upgraded = true;
      if (rest.length > 0) parser(rest);
      resolveConn({
        socket,
        sendText: (t) => socket.write(encodeWsFrame(0x1, Buffer.from(t, "utf8"), { mask: true })),
        nextFrame: (timeoutMs = 5000) => {
          if (frameQueue.length > 0) return Promise.resolve(frameQueue.shift());
          return new Promise((res, rej) => {
            const t = setTimeout(() => rej(new Error("Timed out waiting for WS frame")), timeoutMs);
            t.unref?.();
            frameWaiters.push((f) => { clearTimeout(t); res(f); });
          });
        },
        close: () => {
          try { if (!socket.destroyed) socket.write(encodeWsClose(1000, "bye", { mask: true })); } catch {}
          try { socket.end(); } catch {}
          try { socket.destroy(); } catch {}
        },
      });
    });
  });

  const clientNonce = randomBytes(16);
  const clientNonceB64 = clientNonce.toString("base64");
  const clientAuthTagB64 = computeClientHelloAuthTag({ keyBuf, clientNonceB64, deviceId });
  rawClient.sendText(JSON.stringify({
    type: "hello",
    v: 1,
    deviceId,
    keyId,
    clientNonceB64,
    clientAuthTagB64,
  }));

  const helloFrame = await rawClient.nextFrame();
  const helloOk = JSON.parse(helloFrame.payload.toString("utf8"));
  assert.equal(helloOk.type, "hello_ok");
  const { c2sKey, s2cKey } = deriveStreamKeys({ keyBuf, clientNonce, serverNonce: helloOk.serverNonceB64 });
  assert.equal(verifyHelloOkAuthTag({
    s2cKey,
    clientNonceB64,
    serverNonceB64: helloOk.serverNonceB64,
    deviceId,
    authTagB64: helloOk.authTagB64,
  }), true);

  let clientSeq = 0;
  let lastServerSeq = 0;
  const buffered = [];
  const nextEncrypted = async (timeoutMs = 5000) => {
    if (buffered.length > 0) return buffered.shift();
    while (true) {
      const f = await rawClient.nextFrame(timeoutMs);
      if (f.opcode === 0x9) {
        rawClient.socket.write(encodeWsFrame(0xa, f.payload, { mask: true }));
        continue;
      }
      if (f.opcode === 0xa) continue;
      const env = JSON.parse(f.payload.toString("utf8"));
      const dec = decryptStreamFrame({ keyBuf: s2cKey, direction: "s2c", deviceId, envelope: env });
      assert.ok(dec.seq > lastServerSeq);
      lastServerSeq = dec.seq;
      return dec;
    }
  };

  return {
    sendEncrypted(payloadObj) {
      const seq = ++clientSeq;
      const env = encryptStreamFrame({ keyBuf: c2sKey, direction: "c2s", seq, deviceId, payloadObj });
      rawClient.sendText(JSON.stringify(env));
      return seq;
    },
    async waitForPayload(predicate, timeoutMs = 5000) {
      const deadline = Date.now() + timeoutMs;
      const skipped = [];
      try {
        while (Date.now() < deadline) {
          const item = await nextEncrypted(Math.max(200, deadline - Date.now()));
          if (predicate(item.payload)) return item;
          skipped.push(item);
        }
        throw new Error(`Timed out waiting for stream payload (saw: ${skipped.map((x) => JSON.stringify(x.payload)).join(" | ")})`);
      } finally {
        if (skipped.length > 0) buffered.unshift(...skipped);
      }
    },
    close: rawClient.close,
  };
}

// =============================================================================
// 1. clientRequestId / requestId + 严格递增 seq 持久化、幂等重放与隐私隔离
// =============================================================================
test("群聊消息持久化 clientRequestId/requestId 与严格单调递增 seq，跨重启可按 requestId 精确匹配且严守匿名/跨成员零泄密", async () => {
  const f = makeRoomFixture();
  try {
    const cg = await f.room.run({
      action: "create_group",
      title: "手机群聊可靠性群",
      memberIds: [f.ids.ag, f.ids.cx],
      requestId: "cg-rel-1",
    });
    assert.equal(cg.ok, true);
    const gid = cg.workspaceDir;
    assert.equal(cg.message.seq, 1, "建群系统消息应赋予 seq=1");

    // 非法控制字符 requestId 必须被 400 拦截
    const badReq = await f.room.run({
      action: "send",
      workspaceDir: gid,
      targets: [f.ids.cx],
      text: "控制字符测试",
      requestId: "bad\nreq\x00id",
    });
    assert.equal(badReq.ok, false);
    assert.equal(badReq.status, 400);

    // 机主发送实名消息
    const s1 = await f.room.run({
      action: "send",
      workspaceDir: gid,
      targets: [f.ids.cx],
      text: "手机端第一条群消息",
      requestId: "mob-req-alpha-01",
      waitForDeliveries: true,
    });
    assert.equal(s1.ok, true);
    assert.equal(s1.requestId, "mob-req-alpha-01");
    assert.equal(s1.message.requestId, "mob-req-alpha-01");
    assert.equal(s1.message.clientRequestId, "mob-req-alpha-01");
    assert.equal(s1.message.seq, 2);
    assert.equal(s1.roomSeq, 2);

    // 机主发送匿名消息（requestId 含敏感字样，用于验证 AI 视角零泄密）
    const s2 = await f.room.run({
      action: "send",
      workspaceDir: gid,
      targets: [f.ids.cx],
      text: "盲评意见：检查缓存粒度",
      anonymous: true,
      requestId: "owner-secret-req-02",
      waitForDeliveries: true,
    });
    assert.equal(s2.ok, true);
    assert.equal(s2.message.requestId, "owner-secret-req-02");
    assert.equal(s2.message.clientRequestId, "owner-secret-req-02");
    assert.equal(s2.message.seq, 3);
    assert.equal(s2.roomSeq, 3);

    // AI 成员回复（带自己的 requestId）
    const s3 = await f.room.run({
      action: "send",
      workspaceDir: gid,
      actor: "codex",
      sessionId: f.cxSid,
      text: "收到，马上排查",
      replyTo: s1.message.id,
      requestId: "cx-own-req-03",
      waitForDeliveries: true,
    });
    assert.equal(s3.ok, true);
    assert.equal(s3.message.requestId, "cx-own-req-03");
    assert.equal(s3.message.seq, 4);

    // 幂等重放：原 requestId + 同内容返回原 seq / requestId 且不新造消息
    const replay = await f.room.run({
      action: "send",
      workspaceDir: gid,
      targets: [f.ids.cx],
      text: "手机端第一条群消息",
      requestId: "mob-req-alpha-01",
      waitForDeliveries: true,
    });
    assert.equal(replay.ok, true);
    assert.equal(replay.replay, true);
    assert.equal(replay.message.id, s1.message.id);
    assert.equal(replay.message.seq, 2);
    assert.equal(replay.message.requestId, "mob-req-alpha-01");

    // 同 requestId 改正文被拒绝（保持外层幂等哈希与 fingerprint 语义不变）
    const tamper = await f.room.run({
      action: "send",
      workspaceDir: gid,
      targets: [f.ids.cx],
      text: "篡改后的正文",
      requestId: "mob-req-alpha-01",
    });
    assert.equal(tamper.ok, false);

    // 重启服务后，history 完整留存 requestId/clientRequestId 与严格递增 seq
    f.restart();
    const ownerHist = await f.room.run({ action: "history", workspaceDir: gid });
    assert.equal(ownerHist.ok, true);
    assert.equal(ownerHist.roomSeq, 4);
    assert.deepEqual(ownerHist.messages.map((m) => m.seq), [1, 2, 3, 4]);
    const matchedPhoneMsg = ownerHist.messages.find((m) => m.requestId === "mob-req-alpha-01");
    assert.ok(matchedPhoneMsg, "手机端必须能按 requestId 在 history 中精确匹配到原消息");
    assert.equal(matchedPhoneMsg.id, s1.message.id);
    assert.equal(matchedPhoneMsg.clientRequestId, "mob-req-alpha-01");

    // AI 视角：绝不泄露机主/匿名/他人的 clientRequestId，仅保留 AI 自己发出的 requestId
    const cxHist = await f.room.run({ action: "history", workspaceDir: gid, actor: "codex", sessionId: f.cxSid });
    assert.equal(cxHist.ok, true);
    assert.equal(cxHist.roomSeq, 4);
    const cxSerialized = JSON.stringify(cxHist);
    assert.ok(!cxSerialized.includes("owner-secret-req-02"), "匿名消息的 requestId 绝不能泄露给 AI");
    assert.ok(!cxSerialized.includes("mob-req-alpha-01"), "他人消息的 requestId 不应暴露给无关 AI");
    const cxOwnMsg = cxHist.messages.find((m) => m.id === s3.message.id);
    assert.equal(cxOwnMsg?.requestId, "cx-own-req-03", "AI 自己发的消息应保留自己的 requestId");

    // 另一位 AI（Antigravity）也看不到 Codex 或机主的 requestId
    const agHist = await f.room.run({ action: "history", workspaceDir: gid, actor: "antigravity", sessionId: f.agSid });
    assert.equal(agHist.ok, true);
    assert.ok(!JSON.stringify(agHist).includes("cx-own-req-03"));
    assert.ok(!JSON.stringify(agHist).includes("owner-secret-req-02"));

    // 确认 room.updated 事件携带精简元数据（含 roomId、roomSeq、messageId、from）且匿名事件 from 不泄露机主
    const sendEvs = f.emitted.filter((e) => e.ev === "room.updated" && e.data?.reason === "send");
    assert.ok(sendEvs.some((e) => e.data.roomId === gid && e.data.roomSeq === 2 && e.data.messageId === s1.message.id));
    const anonSendEv = sendEvs.find((e) => e.data.messageId === s2.message.id);
    assert.ok(anonSendEv, "匿名发送也应触发 room.updated");
    assert.equal(anonSendEv.data.roomSeq, 3);
    assert.ok(!String(anonSendEv.data.from || "").includes("机主"), "匿名 room.updated 事件的 from 绝不可泄露机主");
  } finally {
    await f.cleanup();
  }
});

// =============================================================================
// 2. 历史老日志无 seq 兼容序号 + 新旧混合严格单调递增 + sinceSeq 增量拉取
// =============================================================================
test("历史老日志无 seq 自动按日志顺序稳定赋兼容序号，新消息续接递增且支持 sinceSeq 增量拉取", async () => {
  const f = makeRoomFixture();
  try {
    // 直接往 @all 日志写入 2 条不带 seq、不带 clientRequestId 的历史旧记录
    const logDir = join(f.home, "tape");
    mkdirSync(logDir, { recursive: true });
    const allLogPath = join(logDir, "all-room.jsonl");
    const legacy1 = {
      id: "ev-legacy-1",
      recordedAt: "2026-01-01T10:00:00.000Z",
      kind: "sync",
      actor: "human",
      topic: "project-room",
      summary: "历史消息一",
      data: {
        protocol,
        request: "legacy-hash-1",
        fingerprint: "legacy-fp-1",
        message: {
          id: "room-legacy-1",
          at: "2026-01-01T10:00:00.000Z",
          from: "机主",
          fromId: "owner",
          kind: "group",
          title: "讨论",
          broadcast: false,
          text: "历史消息一",
          targets: [],
        },
      },
    };
    const legacy2 = {
      id: "ev-legacy-2",
      recordedAt: "2026-01-01T10:01:00.000Z",
      kind: "sync",
      actor: "human",
      topic: "project-room",
      summary: "历史消息二",
      data: {
        protocol,
        request: "legacy-hash-2",
        fingerprint: "legacy-fp-2",
        message: {
          id: "room-legacy-2",
          at: "2026-01-01T10:01:00.000Z",
          from: "机主",
          fromId: "owner",
          kind: "group",
          title: "讨论",
          broadcast: false,
          text: "历史消息二",
          targets: [],
        },
      },
    };
    writeFileSync(allLogPath, [JSON.stringify(legacy1), JSON.stringify(legacy2)].join("\n") + "\n", "utf8");

    f.restart();
    const hLegacy = await f.room.run({ action: "history", workspaceDir: "@all" });
    assert.equal(hLegacy.ok, true);
    assert.equal(hLegacy.roomSeq, 2);
    assert.deepEqual(hLegacy.messages.map((m) => [m.id, m.seq]), [
      ["room-legacy-1", 1],
      ["room-legacy-2", 2],
    ]);

    // 发送两条新消息，必须续接 seq = 3, 4 且持久化到磁盘
    const n1 = await f.room.run({
      action: "send",
      workspaceDir: "@all",
      targets: [],
      text: "新消息三",
      requestId: "new-req-3",
    });
    const n2 = await f.room.run({
      action: "send",
      workspaceDir: "@all",
      targets: [],
      text: "新消息四",
      requestId: "new-req-4",
    });
    assert.equal(n1.ok, true);
    assert.equal(n2.ok, true);
    assert.equal(n1.message.seq, 3);
    assert.equal(n2.message.seq, 4);

    // 验证磁盘日志已真实写入 seq 与 clientRequestId
    const diskRows = readFileSync(allLogPath, "utf8").trim().split(/\r?\n/).map((line) => JSON.parse(line));
    const diskNew = diskRows.filter((r) => r.data?.message?.id === n1.message.id || r.data?.message?.id === n2.message.id);
    assert.deepEqual(diskNew.map((r) => [r.data.clientRequestId, r.data.message.seq]), [
      ["new-req-3", 3],
      ["new-req-4", 4],
    ]);

    // 重启后全量与 sinceSeq 增量读取一致
    f.restart();
    const hAll = await f.room.run({ action: "history", workspaceDir: "@all" });
    assert.equal(hAll.roomSeq, 4);
    assert.deepEqual(hAll.messages.map((m) => m.seq), [1, 2, 3, 4]);

    const delta2 = await f.room.run({ action: "history", workspaceDir: "@all", sinceSeq: 2 });
    assert.equal(delta2.ok, true);
    assert.equal(delta2.roomSeq, 4);
    assert.equal(delta2.sinceSeq, 2);
    assert.deepEqual(delta2.messages.map((m) => [m.seq, m.requestId]), [
      [3, "new-req-3"],
      [4, "new-req-4"],
    ]);

    const deltaAtTip = await f.room.run({ action: "history", workspaceDir: "@all", sinceSeq: 4 });
    assert.equal(deltaAtTip.ok, true);
    assert.equal(deltaAtTip.roomSeq, 4);
    assert.deepEqual(deltaAtTip.messages, []);

    // 非法 sinceSeq 或参数冲突均返回 400
    assert.equal((await f.room.run({ action: "history", workspaceDir: "@all", sinceSeq: -1 })).status, 400);
    assert.equal((await f.room.run({ action: "history", workspaceDir: "@all", sinceSeq: 1, messageId: n1.message.id })).status, 400);
  } finally {
    await f.cleanup();
  }
});

// =============================================================================
// 3. 慢外部目录 SWR 解耦：history 与手机群发秒返 + 异步后台刷新 + 安全红线不退化
// =============================================================================
test("外部宿主目录变慢时 SWR 立即返回 30s 内快照并异步刷新，不拖死群聊 history 与手机群发，且无快照时守住 directoryWarning 安全红线", async () => {
  const f = makeRoomFixture({
    hostQueryTimeoutMs: 2500,
    catalogFreshTtlMs: 60,
    catalogStaleTtlMs: 30_000,
    catalogStaleWaitMs: 160,
  });
  try {
    const cg = await f.room.run({
      action: "create_group",
      title: "慢目录抗压群",
      memberIds: [f.ids.ag, f.ids.dsh],
      requestId: "cg-swr-1",
    });
    assert.equal(cg.ok, true);
    const gid = cg.workspaceDir;

    // 1. 首次健康读取，建立 30s SWR 快照
    const warm = await f.room.run({ action: "history", workspaceDir: gid });
    assert.equal(warm.ok, true);
    assert.equal(warm.directoryWarning, undefined);
    assert.equal(warm.participants.length, 2);

    // 2. 越过 60ms 热缓存窗口，模拟 DSH 目录查询突然变慢到 1200ms 且改了标题
    await sleep(90);
    const callsBeforeSlow = f.catalogCalls.dsh;
    f.dshDelayMs = 1200;
    f.dshTitle = "DSH 后台刷新后新标题";

    // history 必须走 SWR 零等待秒返快照，并在后台发起异步刷新
    const tHist0 = Date.now();
    const fastHist = await f.room.run({ action: "history", workspaceDir: gid });
    const histMs = Date.now() - tHist0;
    assert.equal(fastHist.ok, true);
    assert.equal(fastHist.participants.length, 2);
    assert.ok(histMs < 350, `SWR history 必须秒返不被慢目录卡住，实际耗时 ${histMs}ms`);
    assert.ok(f.catalogCalls.dsh > callsBeforeSlow, "SWR 命中后必须在后台触发异步刷新");

    // 手机定向发送群消息也不被慢宿主拖死
    const tDirect0 = Date.now();
    const fastDirect = await f.room.run({
      action: "send",
      workspaceDir: gid,
      targets: [f.ids.ag],
      text: "慢宿主期间定向发消息不能超时",
      requestId: "swr-direct-1",
      waitForDeliveries: false,
    });
    const directMs = Date.now() - tDirect0;
    assert.equal(fastDirect.ok, true);
    assert.ok(directMs < 500, `慢宿主期间定向发群消息不能阻塞，实际耗时 ${directMs}ms`);

    // 手机全群发送（有 30s 健康快照兜底）在有界等待后回退快照完成发送，绝不干等 1200ms+/2500ms
    const tBcast0 = Date.now();
    const fastBcast = await f.room.run({
      action: "send",
      workspaceDir: gid,
      broadcast: true,
      targets: [f.ids.ag, f.ids.dsh],
      text: "慢宿主期间全群消息也不能拖超时",
      requestId: "swr-bcast-1",
      waitForDeliveries: false,
    });
    const bcastMs = Date.now() - tBcast0;
    assert.equal(fastBcast.ok, true);
    assert.ok(bcastMs < 1050, `慢宿主期间手机全群发应有界返回而不拖死，实际耗时 ${bcastMs}ms`);

    // 等后台慢刷新完成后，恢复快速查询并验证新快照生效
    await sleep(1300);
    f.dshDelayMs = 0;
    const afterBg = await f.room.run({ action: "history", workspaceDir: gid });
    assert.equal(afterBg.ok, true);
    const dshMember = afterBg.participants.find((p) => p.id === f.ids.dsh);
    assert.match(dshMember?.name || "", /后台刷新后新标题/);

    // 3. 安全红线回归：冷启动无快照 + 目录不完整时，仍必须报 directoryWarning 且阻止 broadcast
    f.dshCatalogOverride = { ok: true, sessions: [], hosts: [{ hostId: "dsh", warning: "目录未读完" }] };
    f.restart({ hostQueryTimeoutMs: 2500, catalogFreshTtlMs: 60, catalogStaleTtlMs: 30_000, catalogStaleWaitMs: 160 });
    const warnHist = await f.room.run({ action: "history", workspaceDir: gid });
    assert.match(warnHist.directoryWarning || "", /DSH/);
    const blockedBcast = await f.room.run({
      action: "send",
      workspaceDir: gid,
      broadcast: true,
      targets: [f.ids.ag, f.ids.dsh],
      text: "目录不完整时全群发必须被拦截",
      requestId: "swr-bcast-blocked",
    });
    assert.equal(blockedBcast.ok, false);
    assert.equal(blockedBcast.status, 409);
    assert.equal(blockedBcast.reason, "directory_incomplete");

    // 目录恢复后，下一次 history 立即清除 directoryWarning
    f.dshCatalogOverride = null;
    const healedHist = await f.room.run({ action: "history", workspaceDir: gid });
    assert.equal(healedHist.directoryWarning, undefined);
  } finally {
    await f.cleanup();
  }
});

// =============================================================================
// 4. E2EE Stream forwardDaemonEventToStream: 精准载荷、路径/配对安全过滤、去抖防风暴
// =============================================================================
test("forwardDaemonEventToStream 精准推送 room.updated 与 session.updated/session.reply_ready，严守授权路径、已配对在线过滤与防风暴合并", async () => {
  const allowedWs = "C:\\repo\\authorized-proj";
  const pushed = [];
  const fakeStream = {
    getStatus: () => ({
      ok: true,
      connectedCount: 2,
      devices: [
        { deviceId: "phone-paired-online", connected: true, paired: true },
        { deviceId: "phone-unpaired-online", connected: true, paired: false },
        { deviceId: "phone-paired-offline", connected: false, paired: true },
      ],
    }),
    isPairedDevice: (id) => id === "phone-paired-online",
    pushDecisionSync: (target, payload) => pushed.push({ target, payload }),
  };

  const handlers = createE2eeStreamHandlers({
    getActiveWorkspaceDir: () => allowedWs,
    buildWorkspacesPayload: () => ({
      activeWorkspaceDir: allowedWs,
      workspaces: [{ workspaceDir: allowedWs, name: "授权项目" }],
    }),
    realtimeCoalesceMs: 80,
  });

  try {
    // 1. 未授权路径与路径穿越必须被静默拦截，绝不外泄
    handlers.forwardDaemonEventToStream(fakeStream, "room.updated", {
      workspaceDir: "C:\\Users\\secret\\private-vault",
      roomSeq: 5,
      messageId: "m-unauth",
      from: "机主",
      reason: "send",
    });
    handlers.forwardDaemonEventToStream(fakeStream, "room.updated", {
      workspaceDir: "C:\\repo\\authorized-proj\\..\\secret",
      roomSeq: 6,
      reason: "send",
    });
    assert.equal(pushed.length, 0, "未授权路径和穿越路径绝不可推送");

    // 2. 合法授权项目 + 虚拟群的 room.updated 精准安全载荷 + 防风暴合并
    for (let seq = 10; seq <= 19; seq += 1) {
      handlers.forwardDaemonEventToStream(fakeStream, "room.updated", {
        workspaceDir: allowedWs,
        roomId: allowedWs,
        roomSeq: seq,
        messageId: `room-msg-${seq}`,
        from: "机主",
        reason: seq === 10 ? "send" : "receipt",
        at: `2026-12-29T12:00:${String(seq).padStart(2, "0")}.000Z`,
        secretToken: "MUST_NOT_LEAK",
        text: "正文不应塞入精简事件",
      });
    }
    // 首条 0ms 立即推送，仅推给已配对在线设备
    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].target, "phone-paired-online");
    assert.deepEqual(pushed[0].payload, {
      action: "room.updated",
      eventName: "room.updated",
      workspaceDir: allowedWs,
      roomId: allowedWs,
      roomSeq: 10,
      messageId: "room-msg-10",
      from: "机主",
      at: "2026-12-29T12:00:10.000Z",
      reason: "send",
    });
    assert.ok(!JSON.stringify(pushed[0].payload).includes("MUST_NOT_LEAK"));
    assert.equal(pushed[0].payload.questionId, undefined, "不得携带审批卡字段误触老客户端");

    // 等 80ms 合并窗口结束，9 次连续风暴合并为 1 条尾推且 roomSeq 推进到最新 19
    await sleep(130);
    assert.equal(pushed.length, 2, "10 次风暴应合并为前缘 1 条 + 尾推 1 条");
    assert.equal(pushed[1].target, "phone-paired-online");
    assert.equal(pushed[1].payload.roomSeq, 19);
    assert.equal(pushed[1].payload.eventName, "room.updated");

    // 3. 虚拟自建群 group-abcd1234 允许推送
    handlers.forwardDaemonEventToStream(fakeStream, "room.updated", {
      workspaceDir: "group-abcd1234",
      roomSeq: 3,
      messageId: "m-custom-3",
      from: "同伴 1234",
      reason: "send",
    });
    assert.equal(pushed.length, 3);
    assert.equal(pushed[2].payload.roomId, "group-abcd1234");
    assert.equal(pushed[2].payload.from, "同伴 1234");

    // 4. session.updated / session.reply_ready 推送、跳过 project-room 防双重风暴、隐藏内部 phone- 哈希、回复升级立即下推
    const beforeSess = pushed.length;
    // 来自 project-room 的投递事件不重复刷 session.updated
    handlers.forwardDaemonEventToStream(fakeStream, "session.message_injected", {
      fromHost: "project-room",
      targetHostId: "antigravity",
      targetSessionId: "ag-s1",
      deliveryId: "SD-room-1",
      ackStatus: "acknowledged",
    });
    assert.equal(pushed.length, beforeSess, "project-room 投递不应引发 session.updated 双重风暴");

    // 普通单聊注入 -> session.updated，且内部 phone- 哈希不泄露为 requestId
    handlers.forwardDaemonEventToStream(fakeStream, "session.message_injected", {
      fromHost: "shellmind",
      targetHostId: "antigravity",
      targetSessionId: "ag-s1",
      deliveryId: "SD-mob-1",
      idempotencyKey: "phone-0123456789abcdef",
      ackStatus: "acknowledged",
      at: "2026-12-29T12:01:00.000Z",
    });
    assert.equal(pushed.length, beforeSess + 1);
    assert.deepEqual(pushed.at(-1).payload, {
      action: "session.updated",
      eventName: "session.updated",
      hostId: "antigravity",
      sessionId: "ag-s1",
      deliveryId: "SD-mob-1",
      state: "acknowledged",
      at: "2026-12-29T12:01:00.000Z",
    });

    // 同窗口内回复就绪升级 -> 立刻下推 session.reply_ready（绝不滞后）
    handlers.forwardDaemonEventToStream(fakeStream, "session.reply_ready", {
      hostId: "antigravity",
      sessionId: "ag-s1",
      deliveryId: "SD-mob-1",
      requestId: "req-chat-99",
      state: "replied",
      at: "2026-12-29T12:01:01.000Z",
    });
    assert.equal(pushed.length, beforeSess + 2);
    assert.deepEqual(pushed.at(-1).payload, {
      action: "session.reply_ready",
      eventName: "session.reply_ready",
      hostId: "antigravity",
      sessionId: "ag-s1",
      deliveryId: "SD-mob-1",
      requestId: "req-chat-99",
      state: "replied",
      at: "2026-12-29T12:01:01.000Z",
    });

    // 同一签名立刻重复触发 -> 去重不重复推
    handlers.forwardDaemonEventToStream(fakeStream, "session.reply_ready", {
      hostId: "antigravity",
      sessionId: "ag-s1",
      deliveryId: "SD-mob-1",
      requestId: "req-chat-99",
      state: "replied",
      at: "2026-12-29T12:01:01.000Z",
    });
    assert.equal(pushed.length, beforeSess + 2);
  } finally {
    handlers.dispose();
  }
});

// =============================================================================
// 5. 端到端集成（真实 server.mjs + 真实 E2EE WebSocket）：群聊发信与会话回复实时下推
// =============================================================================
test("端到端真实 daemon + E2EE WebSocket：发送群消息实时下推 room.updated（带 roomSeq/messageId），会话回复实时下推 session.reply_ready", async () => {
  const root = mkdtempSync(join(tmpdir(), "exo-room-ws-e2e-"));
  const exoHome = join(root, "exo-home");
  const ws1 = join(root, "ws-e2e");
  mkdirSync(ws1, { recursive: true });

  const mockDsh = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      res.setHeader("content-type", "application/json; charset=utf-8");
      if (req.method === "GET" && req.url === "/api/workbench-v2/host/sessions") {
        res.end(JSON.stringify({
          ok: true,
          sessions: [{ id: "dsh-e2e-1", title: "端到端实时推送会话", workspaceDir: ws1, runState: "RUN_STATE_IDLE", model: "deepseek-flash" }],
          models: [{ provider: "deepseek", id: "deepseek-flash", label: "DS Flash" }],
        }));
        return;
      }
      if (req.method === "POST" && req.url === "/api/workbench-v2/host/sessions/send") {
        const body = raw.trim() ? JSON.parse(raw) : {};
        res.end(JSON.stringify({
          ok: true,
          hostId: "dsh",
          sessionId: String(body.sessionId || "dsh-e2e-1"),
          deliveryId: body.deliveryId,
          workspaceDir: ws1,
          created: false,
          reply: "DSH 实时回复：已收到并处理",
        }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ ok: false }));
    });
  });

  await new Promise((r) => mockDsh.listen(0, "127.0.0.1", r));
  const dshPort = mockDsh.address().port;

  const daemon = await startExoskeletonDaemon({
    host: "127.0.0.1",
    port: 0,
    isolated: true,
    discoveryPort: null,
    allowLiveHostDiscovery: false,
    disableHostProcessDiscovery: true,
    findCloudflaredFn: () => null,
    frpOptions: { findFrpcFn: () => "" },
    homeDir: exoHome,
    workspaceDir: ws1,
    runtimeFilePath: join(exoHome, "runtime.json"),
    legacyEndpointPath: null,
  });

  let phone;
  try {
    const regRes = await fetch(`${daemon.apiBase}/shell/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        hostId: "dsh",
        hostName: "DeepSeek Harness",
        callbackUrl: `http://127.0.0.1:${dshPort}/api/workbench-v2`,
        provides: [
          { id: "session.list", mode: "rpc", endpoint: `http://127.0.0.1:${dshPort}/api/workbench-v2/host/sessions` },
          { id: "session.sendMessage", mode: "rpc", endpoint: `http://127.0.0.1:${dshPort}/api/workbench-v2/host/sessions/send` },
        ],
      }),
    });
    assert.equal(regRes.status, 200);

    const pairBody = await (await fetch(`${daemon.origin}/api/workbench-v2/mobile/pair-uri`)).json();
    const port = new URL(daemon.origin).port;
    phone = await connectEncryptedStream(Number(port), {
      keyBuf: Buffer.from(pairBody.e2eeKey, "base64"),
      keyId: pairBody.keyId,
      bearerToken: pairBody.token,
      deviceId: "phone-e2e-realtime",
    });

    // 1. 通过真实 HTTP /api/exoskeleton/project-room 发群消息 -> 手机加密流实时收到 room.updated
    const sendRes = await fetch(`${daemon.origin}/api/exoskeleton/project-room`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "send",
        workspaceDir: ws1,
        targets: [],
        text: "端到端实时推送测试消息",
        requestId: "e2e-room-req-1",
      }),
    });
    assert.equal(sendRes.status, 200);
    const sendBody = await sendRes.json();
    assert.equal(sendBody.ok, true);
    assert.equal(sendBody.message.requestId, "e2e-room-req-1");
    assert.equal(sendBody.message.seq, 1);
    assert.equal(sendBody.roomSeq, 1);

    const roomPush = await phone.waitForPayload(
      (p) => p.type === "decision.sync" && p.eventName === "room.updated" && p.messageId === sendBody.message.id,
      4000,
    );
    assert.equal(roomPush.payload.roomSeq, 1);
    assert.equal(roomPush.payload.reason, "send");
    assert.equal(roomPush.payload.from, "机主");

    // 2. 通过真实 sessionRelay 发单聊给 DSH 并获得回复 -> 手机加密流实时收到 session.reply_ready
    const relaySend = await fetch(`${daemon.origin}/api/exoskeleton/sessions/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetHostId: "dsh",
        targetSessionId: "dsh-e2e-1",
        workspaceDir: ws1,
        mode: "existing",
        fromHost: "shellmind",
        idempotencyKey: "e2e-chat-req-77",
        message: "汇报当前状态",
        waitForReply: true,
      }),
    });
    assert.equal(relaySend.status, 200);
    const relayBody = await relaySend.json();
    assert.equal(relayBody.ok, true);

    const replyPush = await phone.waitForPayload(
      (p) => p.type === "decision.sync" && p.eventName === "session.reply_ready" && p.hostId === "dsh" && p.sessionId === "dsh-e2e-1",
      4000,
    );
    assert.equal(replyPush.payload.state, "replied");
    assert.equal(replyPush.payload.deliveryId, relayBody.deliveryId);
    assert.equal(replyPush.payload.requestId, "e2e-chat-req-77");
  } finally {
    phone?.close();
    await daemon.close();
    await new Promise((r) => { mockDsh.closeAllConnections?.(); mockDsh.close(r); });
    rmSync(root, { recursive: true, force: true });
  }
});
