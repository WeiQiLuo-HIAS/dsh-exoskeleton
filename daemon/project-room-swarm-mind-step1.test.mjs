// End-to-end integration tests for Hive Mind Step 1:
// - Lightweight room thread links (`thread_view`, `thread_include`, `thread_exclude`, `thread_list`, `thread_mainline`)
// - Version-locked claim provenance & reverse citation tracking (`claim_create`, `claim_note`, `claim_list`,
//   `claim_cite`, `claim_affected`, `claim_ack`, `requirement_snapshot`) via project-room + exo-room CLI + /rooms UI
// - Thought attachment & image region contract (`{ id, url, sha256, name, mime, kind, size, region, messageId }`, zero `path`)
// - Direct CLI fetch hint for long `detail` in delivery notifications & zero-leak anonymous anchor projection
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createClaimProvenanceStore, toThoughtAttachmentRef } from "./claim-provenance.mjs";
import { listenIsolatedHttp } from "./isolated-http.mjs";
import { createProjectRoom } from "./project-room.mjs";
import { invitationBody } from "./project-room-delivery.mjs";
import { keyOf, roomAnonymousIdentity } from "./project-room-feed.mjs";
import { renderProjectRoom } from "./project-room-page.mjs";
import { createHttpWebServerAdapter } from "./server-helpers.mjs";
import { mountProjectRoomRoutes } from "./server-routes-ui.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXO_ROOM_CLI = join(REPO_ROOT, "scripts", "exo-room.mjs");
const EXO_TEAM_CLI = join(REPO_ROOT, "scripts", "exo-team.mjs");
const now = () => new Date().toISOString();

const SAMPLE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

function assertZeroIdentityLeak(serialized, label) {
  assert.ok(!serialized.includes("机主"), `${label} 不得出现「机主」: ${serialized}`);
  assert.ok(!serialized.includes('"owner"'), `${label} 不得出现 "owner": ${serialized}`);
  assert.ok(!serialized.includes("selfAnonymous"), `${label} 不得出现 selfAnonymous: ${serialized}`);
  assert.ok(!serialized.includes("ownerAnonymous"), `${label} 不得出现 ownerAnonymous: ${serialized}`);
  assert.ok(!serialized.includes("isAnonymous"), `${label} 不得出现 isAnonymous: ${serialized}`);
  assert.ok(!serialized.includes("anonymousAlias"), `${label} 不得出现 anonymousAlias: ${serialized}`);
  assert.ok(!serialized.includes("anonymousId"), `${label} 不得出现 anonymousId: ${serialized}`);
  assert.ok(!serialized.includes("isOwner"), `${label} 不得出现 isOwner: ${serialized}`);
}

async function createLiveRoomFixture() {
  const root = resolve(tmpdir());
  const home = mkdtempSync(join(root, "exo-hive-step1-"));
  const wsDir = join(home, "chem-hive-proj");
  mkdirSync(wsDir, { recursive: true });

  const agSid = randomUUID();
  const cxSid = randomUUID();
  const dshSid = "dsh-hive-01";
  const ids = {
    ag: keyOf("antigravity", agSid),
    cx: keyOf("codex", cxSid),
    dsh: keyOf("dsh", dshSid),
  };
  const sids = { agSid, cxSid, dshSid };

  const events = [
    {
      id: randomUUID(),
      actor: "antigravity",
      kind: "sync",
      recordedAt: now(),
      data: { protocol: "exo.project-team.v1", participantSessionId: agSid, team: { action: "discuss", note: "反重力已就位" } },
    },
    {
      id: randomUUID(),
      actor: "codex",
      kind: "sync",
      recordedAt: now(),
      data: { protocol: "exo.project-team.v1", participantSessionId: cxSid, team: { action: "discuss", note: "观察员已就位" } },
    },
  ];
  const relaySent = [];
  const codexSent = [];
  const catalog = [
    { id: agSid, hostId: "antigravity", workspaceDir: wsDir, title: "反重力主笔", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    { id: cxSid, hostId: "codex", workspaceDir: wsDir, title: "Codex观察员", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    { id: dshSid, hostId: "dsh", workspaceDir: wsDir, title: "DSH复核员", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
  ];

  let relay = null;
  let group = null;
  let webServer = null;
  let routes = null;
  let httpServer = null;
  let port = 0;
  const runtimeFile = join(home, "runtime.json");

  const startOrRestart = async () => {
    if (httpServer) {
      routes?.dispose();
      relay?.dispose();
      httpServer.closeAllConnections?.();
      await new Promise(r => httpServer.close(r));
    }
    relay = mountSessionRelayRoutes(
      { register: () => () => {} },
      { exoHome: home, allowWake: () => ({ allowed: false }), getAntigravityApi: () => null, codexReturnEnabled: false },
    );
    const relayFacade = {
      listAllSessions: async ({ hostId }) => ({ ok: true, directoryComplete: true, sessions: catalog.filter(x => x.hostId === hostId) }),
      roomLetters: ws => relay.roomLetters(ws),
      getFullDelivery: args => relay.getFullDelivery(args),
      ackDelivery: args => relay.ackDelivery(args),
      sendToSession: async args => {
        relaySent.push(structuredClone(args));
        if (args.targetHostId === "dsh") {
          return { ok: true, ...args, deliveryStatus: "sent_live", deliveryId: "SD-dsh-" + randomBytes(4).toString("hex") };
        }
        return relay.sendToSession({ ...args, wake: "queue" });
      },
    };
    const codexFacade = {
      entryAvailable: true,
      listCodexMobile: async () => ({ ok: true, directoryComplete: true, sessions: catalog.filter(x => x.hostId === "codex") }),
      deliverCodexRoom: async payload => {
        codexSent.push(structuredClone(payload));
        return {
          ok: true,
          hostId: "codex",
          sessionId: payload.sessionId,
          workspaceDir: wsDir,
          deliveryId: "SD-cx-" + randomBytes(4).toString("hex"),
          wakeState: "inserted",
          deliveryStatus: "inserted",
          completed: false,
        };
      },
      markCodexRoomConsumed: () => ({ updated: 0, deliveryIds: [] }),
    };
    group = createProjectRoom({
      exoHome: home,
      workspaces: () => ({ workspaces: [{ workspaceDir: wsDir, name: "蜂巢协同群", isActive: true }] }),
      getRelay: () => relayFacade,
      getCodex: () => codexFacade,
      allowed: () => true,
      scriptPath: EXO_ROOM_CLI,
      resolveProject: async workspaceDir => ({
        workspaceDir,
        ok: true,
        kernel: {
          getState: () => ({ workspaceDir, blueprint: { nodes: [] } }),
          getChassis: () => ({
            timeline: {
              readAll: () => structuredClone(events),
              append: e => events.push(structuredClone({ ...e, id: randomUUID(), recordedAt: now() })),
            },
          }),
        },
      }),
    });
    webServer = createHttpWebServerAdapter();
    routes = mountProjectRoomRoutes(webServer, { group, exoHome: home });
    httpServer = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/health") {
        const origin = `http://127.0.0.1:${port}`;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, pid: process.pid, origin, version: "test", projectTeam: true }));
        return;
      }
      void webServer.dispatch(req, res);
    });
    await listenIsolatedHttp(httpServer, "127.0.0.1");
    port = httpServer.address().port;
    webServer.setAddress("127.0.0.1", port);
    writeFileSync(runtimeFile, JSON.stringify({ origin: `http://127.0.0.1:${port}`, pid: process.pid, port }), "utf8");
  };

  await startOrRestart();

  const cliAs = (who, action, args) => new Promise((resolveCli, rejectCli) => {
    const env = { ...process.env, EXOSKELETON_HOME: home, EXOSKELETON_RUNTIME_FILE: runtimeFile };
    delete env.ANTIGRAVITY_CONVERSATION_ID;
    delete env.CODEX_THREAD_ID;
    if (who === "antigravity") env.ANTIGRAVITY_CONVERSATION_ID = agSid;
    else env.CODEX_THREAD_ID = cxSid;
    const child = spawn(process.execPath, [EXO_ROOM_CLI, action], { cwd: wsDir, env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", d => { out += d.toString("utf8"); });
    child.stderr.on("data", d => { err += d.toString("utf8"); });
    child.on("error", rejectCli);
    child.on("close", code => {
      let json = null;
      try { json = JSON.parse(out); } catch {}
      resolveCli({ code, out, err, json });
    });
    child.stdin.end(JSON.stringify(args || {}));
  });

  return {
    home,
    wsDir,
    ids,
    sids,
    get group() { return group; },
    relaySent,
    codexSent,
    cliAs,
    restart: startOrRestart,
    async close() {
      routes?.dispose();
      relay?.dispose();
      httpServer?.closeAllConnections?.();
      await new Promise(r => httpServer.close(r));
      if (dirname(home) === root) rmSync(home, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

test("场景 1（全链路 project-room + exo-room CLI）：4 条回复 + 旁边单独 5 点 + 补充归集同一线索，滤掉并行化学施工，零唤醒且跨重启留存", { timeout: 30000 }, async () => {
  const f = await createLiveRoomFixture();
  try {
    const postOwner = async (text, replyTo = undefined, reqId) => {
      const res = await f.group.run({
        action: "send",
        workspaceDir: f.wsDir,
        text,
        ...(replyTo ? { replyTo } : {}),
        requestId: reqId,
      });
      assert.equal(res.ok, true);
      return res.message.id;
    };
    const postAgent = async (actor, sid, text, replyTo = undefined, reqId) => {
      const res = await f.group.run({
        action: "send",
        workspaceDir: f.wsDir,
        actor,
        sessionId: sid,
        text,
        ...(replyTo ? { replyTo } : {}),
        requestId: reqId,
      });
      assert.equal(res.ok, true);
      return res.message.id;
    };

    const rootId = await postOwner("蜂巢思维第一步怎么打牢线索归集和精确引用？", undefined, "s1-root");
    const chem1 = await postAgent("antigravity", f.sids.agSid, "[化学施工] 修复弯箭控制点", undefined, "s1-chem1");
    const r1 = await postAgent("codex", f.sids.cxSid, "回复 1：围绕原消息建轻量线索集", rootId, "s1-r1");
    const r2 = await postAgent("antigravity", f.sids.agSid, "回复 2：原话不动，不要重发", rootId, "s1-r2");
    const chem2 = await postAgent("antigravity", f.sids.agSid, "[化学施工] 糖环图例校验", chem1, "s1-chem2");
    const r3 = await postAgent("codex", f.sids.cxSid, "回复 3：零重复唤醒很关键", rootId, "s1-r3");
    const r4 = await postAgent("antigravity", f.sids.agSid, "回复 4：带回主线只留一句结论", rootId, "s1-r4");
    const side5 = await postAgent("antigravity", f.sids.agSid, "旁边单独补 5 点设计原则", undefined, "s1-side5");
    const chem3 = await postAgent("antigravity", f.sids.agSid, "[化学施工] CDXML 导出完成", undefined, "s1-chem3");
    const side5Follow = await postAgent("antigravity", f.sids.agSid, "补充第 5 点：目标演进不误伤旧人", side5, "s1-side5-f");

    const wakesBefore = f.codexSent.length + f.relaySent.length;

    // 观察员通过真实 exo-room CLI 将旁路 5 点放进同一线索，并记录一句带回主线的结论
    const inc = await f.cliAs("codex", "thread_include", {
      workspaceDir: f.wsDir,
      rootMessageId: rootId,
      messageId: side5,
      title: "蜂巢第一步设计",
      note: "反重力单独补充的 5 点",
    });
    assert.equal(inc.code, 0, inc.err);
    assert.equal(inc.json?.ok, true);

    const view = await f.cliAs("codex", "thread_view", {
      workspaceDir: f.wsDir,
      rootMessageId: rootId,
    });
    assert.equal(view.code, 0, view.err);
    assert.equal(view.json?.ok, true);
    assert.deepEqual(view.json.messageIds, [rootId, r1, r2, r3, r4, side5, side5Follow]);
    for (const chemId of [chem1, chem2, chem3]) {
      assert.ok(!view.json.messageIds.includes(chemId), `并行化学施工 ${chemId} 不得混入本线索`);
    }
    assert.equal(view.json.stats.totalCount, 7);
    assert.equal(view.json.stats.replyCount, 4);
    assert.equal(view.json.stats.includedCount, 2);
    assert.ok(view.json.stats.filteredOutCount >= 3, "并行化学施工与早先无关消息应被滤除");
    assert.equal(f.codexSent.length + f.relaySent.length, wakesBefore, "线索归集/放入/查看全过程必须零唤醒");

    // 移出与主线进展摘要 + 重启持久验证
    const ex = await f.cliAs("codex", "thread_exclude", {
      workspaceDir: f.wsDir,
      rootMessageId: rootId,
      messageId: r2,
    });
    assert.equal(ex.code, 0, ex.err);
    const ml = await f.cliAs("codex", "thread_mainline", {
      workspaceDir: f.wsDir,
      rootMessageId: rootId,
      kind: "decision",
      summary: "线索归集与精确引用先挂载到现有群聊，不建重型子房间。",
    });
    assert.equal(ml.code, 0, ml.err);

    await f.restart();
    const listAfter = await f.cliAs("codex", "thread_list", { workspaceDir: f.wsDir });
    assert.equal(listAfter.code, 0, listAfter.err);
    assert.equal(listAfter.json.count, 1);
    assert.equal(listAfter.json.threads[0].messageCount, 6);
    assert.equal(listAfter.json.threads[0].latestMainlineNote.kind, "decision");
    assert.equal(f.codexSent.length + f.relaySent.length, wakesBefore, "全过程保持零唤醒");
  } finally {
    await f.close();
  }
});

test("场景 2（“软件没提醒”跨楼证据 + 作者本人更正 + 反查旧汇总仅标 nu_warning 依据有更新 + 要求快照与匿名零泄密）", { timeout: 30000 }, async () => {
  const f = await createLiveRoomFixture();
  try {
    // 反重力主笔发两条判断，机主发一条匿名讨论，观察员发一条汇总消息同时引用前两条
    const msgNu = (await f.group.run({
      action: "send",
      workspaceDir: f.wsDir,
      actor: "antigravity",
      sessionId: f.sids.agSid,
      text: "这里 Nu 进攻时软件没提醒价态异常。",
      requestId: "s2-nu",
    })).message;
    const msgAuP = (await f.group.run({
      action: "send",
      workspaceDir: f.wsDir,
      actor: "antigravity",
      sessionId: f.sids.agSid,
      text: "Au-P 配位键采用实线 180° 表示。",
      requestId: "s2-aup",
    })).message;
    const msgSummary = (await f.group.run({
      action: "send",
      workspaceDir: f.wsDir,
      actor: "codex",
      sessionId: f.sids.cxSid,
      text: "复盘汇总：1) Nu 报错缺提醒；2) Au-P 实线配位。",
      requestId: "s2-sum",
    })).message;

    // 观察员经 CLI 为两条原话建立锚点，并把 msgSummary 的 nu_warning 和 au_p_bond 两个小节分别绑定
    const ancNu = await f.cliAs("codex", "claim_create", {
      workspaceDir: f.wsDir,
      kind: "message_quote",
      messageId: msgNu.id,
      quote: "这里 Nu 进攻时软件没提醒价态异常。",
    });
    assert.equal(ancNu.code, 0, ancNu.err);
    const ancAuP = await f.cliAs("codex", "claim_create", {
      workspaceDir: f.wsDir,
      kind: "message_quote",
      messageId: msgAuP.id,
      quote: "Au-P 配位键采用实线 180° 表示。",
    });
    assert.equal(ancAuP.code, 0, ancAuP.err);

    const citNu = await f.cliAs("codex", "claim_cite", {
      workspaceDir: f.wsDir,
      consumerKind: "room_message",
      consumerId: msgSummary.id,
      consumerLabel: "复盘汇总 #1",
      sectionKey: "nu_warning",
      anchorId: ancNu.json.anchorId,
    });
    assert.equal(citNu.code, 0, citNu.err);
    const citAuP = await f.cliAs("codex", "claim_cite", {
      workspaceDir: f.wsDir,
      consumerKind: "room_message",
      consumerId: msgSummary.id,
      consumerLabel: "复盘汇总 #1",
      sectionKey: "au_p_bond",
      anchorId: ancAuP.json.anchorId,
    });
    assert.equal(citAuP.code, 0, citAuP.err);

    // 观察员跨楼补证据与异议，但试图越权提交 correction 必须被 403 拒绝！
    const evRes = await f.cliAs("codex", "claim_note", {
      workspaceDir: f.wsDir,
      anchorId: ancNu.json.anchorId,
      type: "evidence",
      text: "试写日志显示软件有弹 Nu 警告，原对话缺失正式留存记录。",
    });
    assert.equal(evRes.code, 0, evRes.err);

    const forbidden = await f.group.run({
      action: "claim_note",
      workspaceDir: f.wsDir,
      actor: "codex",
      sessionId: f.sids.cxSid,
      anchorId: ancNu.json.anchorId,
      type: "correction",
      text: "越权替别人更正",
    });
    assert.equal(forbidden.ok, false);
    assert.equal(forbidden.status, 403);

    // 原作者反重力本人通过 CLI 提交更正成功
    const corrRes = await f.cliAs("antigravity", "claim_note", {
      workspaceDir: f.wsDir,
      anchorId: ancNu.json.anchorId,
      type: "correction",
      text: "本人更正：日志确实有 Nu 提醒，是我漏看了折叠输出。",
    });
    assert.equal(corrRes.code, 0, corrRes.err);

    // 从锚点反查旧汇总 + 查整条旧汇总引用：仅 nu_warning 标 stale，au_p_bond 完好不受影响
    const aff = await f.cliAs("codex", "claim_affected", {
      workspaceDir: f.wsDir,
      anchorId: ancNu.json.anchorId,
    });
    assert.equal(aff.code, 0, aff.err);
    assert.equal(aff.json.staleCount, 1);
    assert.equal(aff.json.affected[0].sectionKey, "nu_warning");

    const sumInspect = await f.cliAs("codex", "claim_affected", {
      workspaceDir: f.wsDir,
      consumerKind: "room_message",
      consumerId: msgSummary.id,
    });
    assert.equal(sumInspect.code, 0, sumInspect.err);
    assert.deepEqual(sumInspect.json.staleSections, ["nu_warning"]);
    assert.deepEqual(sumInspect.json.freshSections, ["au_p_bond"]);

    // 校验 history 自动投影 claimAnchors 与 staleCitations，且原汇总文本一字未改
    const hist = await f.group.run({ action: "history", workspaceDir: f.wsDir, actor: "codex", sessionId: f.sids.cxSid });
    const nuInHist = hist.messages.find(m => m.id === msgNu.id);
    assert.equal(nuInHist.claimAnchors[0].corrected, true);
    assert.equal(nuInHist.claimAnchors[0].evidenceCount, 1);
    const sumInHist = hist.messages.find(m => m.id === msgSummary.id);
    assert.equal(sumInHist.text, "复盘汇总：1) Nu 报错缺提醒；2) Au-P 实线配位。");
    assert.equal(sumInHist.staleCitations.length, 1);
    assert.equal(sumInHist.staleCitations[0].sectionKey, "nu_warning");

    // 人工确认后调 claim_ack 清除 stale，原消息不变
    const ack = await f.cliAs("codex", "claim_ack", {
      workspaceDir: f.wsDir,
      citationId: citNu.json.citationId,
      reviewedUpToSeq: 2,
      reviewNote: "已核对作者更正",
    });
    assert.equal(ack.code, 0, ack.err);
    assert.equal(ack.json.autoModifiedConclusion, false);
    const histAfterAck = await f.group.run({ action: "history", workspaceDir: f.wsDir, actor: "codex", sessionId: f.sids.cxSid });
    assert.equal(histAfterAck.messages.find(m => m.id === msgSummary.id).staleCitations, undefined);

    // 要求快照与匿名锚点零泄密检验
    const req1 = await f.group.run({
      action: "claim_create",
      workspaceDir: f.wsDir,
      kind: "message_quote",
      messageId: msgNu.id,
      quote: "下午演示先给样稿",
      topicKey: "demo-req",
      isRequirement: true,
    });
    const req2 = await f.group.run({
      action: "claim_create",
      workspaceDir: f.wsDir,
      kind: "message_quote",
      messageId: msgAuP.id,
      quote: "改成现场画、可延期",
      topicKey: "demo-req",
      isRequirement: true,
      supersedesAnchorIds: [req1.anchorId],
    });
    assert.equal(req1.ok, true);
    assert.equal(req2.ok, true);
    const snap = await f.cliAs("codex", "requirement_snapshot", { workspaceDir: f.wsDir, topicKey: "demo-req" });
    assert.equal(snap.code, 0, snap.err);
    assert.equal(snap.json.activeCount, 1);
    assert.ok(snap.json.activeRequirements[0].text.includes("现场画"));
    assert.ok(!snap.json.activeRequirements.some(r => r.text.includes("下午演示")));

    // 匿名消息建锚点 + 机主匿名更正 -> 对普通 AI 零“机主”/owner 泄露
    const anonMsg = (await f.group.run({
      action: "send",
      workspaceDir: f.wsDir,
      anonymous: true,
      text: "匿名盲评：先对齐日志再下结论。",
      requestId: "s2-anon-1",
    })).message;
    const expectedAnon = roomAnonymousIdentity(f.wsDir, f.home);
    const anonAnc = await f.group.run({
      action: "claim_create",
      workspaceDir: f.wsDir,
      kind: "message_quote",
      messageId: anonMsg.id,
      quote: "匿名盲评：先对齐日志再下结论。",
    });
    assert.equal(anonAnc.ok, true);
    const anonCorr = await f.group.run({
      action: "claim_note",
      workspaceDir: f.wsDir,
      anchorId: anonAnc.anchorId,
      type: "correction",
      text: "补充：日志和截图哈希一并附齐。",
    });
    assert.equal(anonCorr.ok, true);

    const cxClaimList = await f.cliAs("codex", "claim_list", { workspaceDir: f.wsDir, messageId: anonMsg.id });
    assert.equal(cxClaimList.code, 0, cxClaimList.err);
    assert.equal(cxClaimList.json.anchors[0].authorName, expectedAnon.anonymousAlias);
    assertZeroIdentityLeak(JSON.stringify(cxClaimList.json), "AI claim_list 匿名锚点");
    const cxHistAnon = await f.group.run({ action: "history", workspaceDir: f.wsDir, messageId: anonMsg.id, actor: "codex", sessionId: f.sids.cxSid });
    assertZeroIdentityLeak(JSON.stringify(cxHistAnon), "AI history 匿名锚点投影");
  } finally {
    await f.close();
  }
});

class MiniEl {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attrs = new Map();
    this.dataset = {};
    this.style = {};
    this._text = "";
    this._className = "";
    this.id = "";
    this.type = "";
    this.value = "";
    this.href = "";
    this.src = "";
    this.alt = "";
    this.title = "";
    this.hidden = false;
    this.disabled = false;
    this.open = false;
    this.scrollTop = 0;
    this.scrollHeight = 400;
    this.clientHeight = 400;
    this.options = [];
    this.eventListeners = new Map();
    this.onclick = null;
    this.onchange = null;
    this.oninput = null;
    this.onkeydown = null;
    this.onsubmit = null;
    this.onclose = null;
  }
  get isConnected() { return true; }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] ?? null; }
  get nextSibling() { const s = this.parentNode?.children; return s ? (s[s.indexOf(this) + 1] ?? null) : null; }
  remove() { const p = this.parentNode; if (!p) return; const i = p.children.indexOf(this); if (i >= 0) p.children.splice(i, 1); this.parentNode = null; }
  insertBefore(node, before) { if (node === before) return; node.remove(); const i = before ? this.children.indexOf(before) : this.children.length; node.parentNode = this; this.children.splice(i < 0 ? this.children.length : i, 0, node); }
  replaceWith(node) { if (node === this) return; this.parentNode?.insertBefore(node, this); this.remove(); }
  get className() { return this._className; }
  set className(v) { this._className = String(v || ""); }
  get classList() {
    const tokens = () => this._className.split(/\s+/).filter(Boolean);
    const set = arr => { this._className = [...new Set(arr)].join(" "); };
    return {
      add: (...xs) => set([...tokens(), ...xs]),
      remove: (...xs) => set(tokens().filter(t => !xs.includes(t))),
      contains: x => tokens().includes(x),
      toggle: (x, f) => { const h = tokens().includes(x); const w = f === undefined ? !h : Boolean(f); if (w) set([...tokens(), x]); else set(tokens().filter(t => t !== x)); return w; },
    };
  }
  get textContent() { return this.children.length ? this._text + this.children.map(c => c.textContent).join("") : this._text; }
  set textContent(v) { this.children = []; this._text = v == null ? "" : String(v); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === "id") this.id = String(v); if (k === "class") this._className = String(v); if (k === "value") this.value = String(v); if (k.startsWith("data-")) { this.dataset[k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = String(v); } }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  removeAttribute(k) { this.attrs.delete(k); }
  append(...nodes) { for (const n of nodes) { if (typeof n === "string") { const t = new MiniEl("#text"); t.textContent = n; t.parentNode = this; this.children.push(t); } else if (n) { n.parentNode = this; this.children.push(n); } } }
  replaceChildren(...nodes) { this.children = []; this._text = ""; this.options = []; this.append(...nodes); }
  add(opt) { this.options.push(opt); this.append(opt); }
  showModal() { this.open = true; }
  close() { this.open = false; this.onclose?.(); this.dispatchEvent("close", {}); }
  focus() {}
  scrollIntoView() {}
  getBoundingClientRect() { return { left: 100, top: 50, width: 400, height: 200, right: 500, bottom: 250 }; }
  contains(other) { return other === this || this.children.some(c => c.contains(other)); }
  addEventListener(ev, fn) { const a = this.eventListeners.get(ev) || []; a.push(fn); this.eventListeners.set(ev, a); }
  removeEventListener(ev, fn) { const a = this.eventListeners.get(ev) || []; this.eventListeners.set(ev, a.filter(f => f !== fn)); }
  dispatchEvent(ev, data = {}) {
    const type = typeof ev === "string" ? ev : ev?.type;
    const payload = typeof ev === "string" ? { type, preventDefault() {}, stopPropagation() {}, ...data } : ev;
    for (const fn of this.eventListeners.get(type) || []) fn(payload);
  }
  click() { if (!this.disabled) { this.onclick?.({ preventDefault() {}, stopPropagation() {} }); this.dispatchEvent("click", {}); } }
  querySelectorAll(sel) {
    const out = [];
    const match = n => {
      if (sel === "button") return n.tagName === "BUTTON";
      if (sel === "textarea") return n.tagName === "TEXTAREA";
      if (sel === "select") return n.tagName === "SELECT";
      if (sel === "article[data-msg-id]") return n.tagName === "ARTICLE" && !!n.dataset.msgId;
      if (sel.startsWith(".")) return n.classList.contains(sel.slice(1));
      return n.tagName.toLowerCase() === sel.toLowerCase();
    };
    const walk = n => { for (const c of n.children) { if (match(c)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

test("场景 3（长明细直取命令 + 原图框选传 openThoughtTopic 契约零 path + 纯图空 question + 前端接着聊/证据/依据有更新全链路）", { timeout: 30000 }, async () => {
  // 3A. 长 detail 唤醒正文必须附带可直接执行的 history 直取命令
  const longDetail = "详细实验记录行。\n".repeat(40);
  const wakeBody = invitationBody({
    message: {
      id: "room-long-detail-01",
      kind: "group",
      fromId: "owner",
      from: "机主",
      text: "请核对长实验日志。",
      detail: longDetail,
      targets: [{ id: "p-1" }],
    },
    snapshot: "",
    ws: "group-chemhive",
    global: false,
    isCustomGroup: true,
    roomTitle: "蜂巢协同群",
  }, "codex");
  assert.ok(wakeBody.includes("另附技术明细"));
  assert.ok(
    wakeBody.includes(`'{"workspaceDir":"group-chemhive","messageId":"room-long-detail-01"}' | node scripts/exo-room.mjs history`),
    `长明细通知应带可执行直取命令，实际：\n${wakeBody}`,
  );

  // 3B. 前端契约与交互验证
  const html = renderProjectRoom();
  assert.ok(!html.includes("仅引用这条消息的文字"), "必须彻底删除旧的「仅引用文字」提示文案");
  assert.ok(html.includes('id="threadFilterBar"'));
  assert.doesNotMatch(html, /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|setInterval)\b/);
  assert.doesNotMatch(html, /https?:\/\//i);
  assert.doesNotMatch(html, /\p{Extended_Pictographic}/u);

  const scriptMatch = html.match(/<script>\((function projectRoomClient\(\)[\s\S]*?)\)\(\);\(function mobileReportClient/);
  assert.ok(scriptMatch);

  const byId = new Map();
  const ids = [
    ["viewBadge", "span"], ["themeToggle", "button"], ["openReport", "button"], ["team", "a"], ["home", "a"],
    ["sidebar", "aside"], ["switch", "select"], ["toggleSidebar", "button"], ["filter", "input"], ["sideScroll", "div"],
    ["allCount", "span"], ["channelAll", "div"], ["customCount", "span"], ["createGroupBtn", "button"], ["customChannels", "div"],
    ["projectCount", "span"], ["channels", "div"], ["memberCount", "span"], ["directRoster", "div"],
    ["chatView", "div"], ["title", "h2"], ["summary", "span"], ["clock", "small"], ["invite", "button"],
    ["roomUiUpdateBtn", "button"], ["roomMenuBtn", "button"], ["roomMenu", "div"], ["members", "button"],
    ["catchupBtn", "button"], ["topCreateGroupBtn", "button"], ["renameGroupBtn", "button"], ["dissolveGroupBtn", "button"],
    ["refresh", "button"], ["catchupBar", "div"], ["workStatusBar", "div"], ["notice", "div"], ["threadFilterBar", "div"],
    ["feed", "div"], ["earlier", "button"], ["list", "div"], ["empty", "div"], ["composer", "form"], ["composerResizer", "div"],
    ["mentionPopup", "div"], ["reply", "div"], ["quote", "small"], ["replyModeToggle", "button"], ["cancelReply", "button"],
    ["directoryNotice", "div"], ["directoryText", "span"], ["retryDirectory", "button"],
    ["unknownMentionNotice", "div"], ["unknownMentionText", "span"], ["unknownMentionPick", "button"], ["unknownMentionForce", "button"],
    ["attachmentList", "div"], ["activeMentionsBar", "div"], ["mode", "select"], ["text", "textarea"],
    ["attachInput", "input"], ["attachBtn", "button"], ["pick", "button"], ["excludeBtn", "button"], ["excludePopup", "div"],
    ["anonBadgeBtn", "button"], ["count", "span"],
    ["send", "button"], ["sendSplitBtn", "button"], ["sendModeMenu", "div"],
    ["modeOptAll", "button"], ["modeOptSilent", "button"], ["modeOptAnonymous", "button"], ["modeOptAnonymousState", "span"],
    ["directView", "div"], ["backToRoom", "button"], ["directAvatar", "button"], ["directTitle", "h2"],
    ["directSub", "small"], ["reloadDirect", "button"], ["directBody", "div"],
    ["avatarContextMenu", "div"],
    ["roomDropOverlay", "div"], ["roomDropTitle", "div"], ["roomDropSub", "div"],
    ["dialog", "dialog"], ["caption", "h2"], ["cancel", "button"], ["explain", "p"],
    ["contextPreview", "div"], ["dialogFilters", "div"], ["people", "div"], ["confirm", "button"],
    ["attachmentViewerDialog", "dialog"], ["attViewerExt", "span"], ["attViewerTitle", "h3"], ["attViewerMeta", "span"],
    ["attViewerClose", "button"], ["attViewerBody", "div"], ["attViewerStatus", "span"], ["attViewerActions", "div"],
    ["reportPanel", "dialog"], ["thoughtPanel", "dialog"], ["embeddedRosterBtn", "button"], ["embeddedScrim", "div"], ["embeddedReportBtn", "button"],
  ];
  for (const [id, tag] of ids) { const e = new MiniEl(tag); e.id = id; byId.set(id, e); }
  byId.get("threadFilterBar").hidden = true;
  byId.get("directView").hidden = true;
  byId.get("mode").value = "all";
  for (const v of ["all", "target", "silent"]) { const o = new MiniEl("option"); o.value = v; byId.get("mode").add(o); }

  const ws = "group-uithought01";
  const imgSha = createHash("sha256").update(SAMPLE_PNG).digest("hex");
  const imgAtt = {
    id: "att-img-01",
    sha256: imgSha,
    name: "compare_final.png",
    kind: "image",
    mime: "image/png",
    size: 4096,
    path: "C:\\Users\\secret\\.exoskeleton\\room-uploads\\sha-" + imgSha.slice(0, 24) + ".png",
    url: "/api/exoskeleton/project-room/upload/sha-" + imgSha.slice(0, 24) + ".png",
  };
  const txtSha = createHash("sha256").update("notes-txt-v1").digest("hex");
  const imgSame1Sha = createHash("sha256").update("same-name-img-1").digest("hex");
  const imgSame2Sha = createHash("sha256").update("same-name-img-2").digest("hex");
  const mixedTxtAtt = {
    id: "att-mix-txt-0",
    sha256: txtSha,
    name: "notes.txt",
    kind: "file",
    mime: "text/plain",
    size: 1024,
    path: "C:\\Users\\secret\\.exoskeleton\\room-uploads\\sha-" + txtSha.slice(0, 24) + ".txt",
    url: "/api/exoskeleton/project-room/upload/sha-" + txtSha.slice(0, 24) + ".txt",
  };
  const sameImg1Att = {
    id: "att-mix-img-1",
    sha256: imgSame1Sha,
    name: "compare_final.png",
    kind: "image",
    mime: "image/png",
    size: 2048,
    path: "C:\\Users\\secret\\.exoskeleton\\room-uploads\\sha-" + imgSame1Sha.slice(0, 24) + ".png",
    url: "/api/exoskeleton/project-room/upload/sha-" + imgSame1Sha.slice(0, 24) + ".png",
  };
  const sameImg2Att = {
    id: "att-mix-img-2",
    sha256: imgSame2Sha,
    name: "compare_final.png",
    kind: "image",
    mime: "image/png",
    size: 3072,
    path: "C:\\Users\\secret\\.exoskeleton\\room-uploads\\sha-" + imgSame2Sha.slice(0, 24) + ".png",
    url: "/api/exoskeleton/project-room/upload/sha-" + imgSame2Sha.slice(0, 24) + ".png",
  };
  let currentParticipants = [];
  let staleAcked = false;
  let includedSide = false;
  const apiCalls = [];
  const thoughtCalls = [];

  const baseMessages = () => [
    {
      id: "m-img-only",
      at: now(),
      kind: "group",
      from: "机主",
      fromId: "owner",
      self: true,
      text: "[发送了 1 个附件：compare_final.png]",
      attachments: [imgAtt],
      targets: [],
    },
    {
      id: "m-chem-noise",
      at: now(),
      kind: "group",
      from: "反重力 · 主笔",
      fromId: "p-1111111111111111111111",
      text: "[化学施工] 弯箭调整中",
      targets: [],
    },
    {
      id: "m-nu-orig",
      at: now(),
      kind: "group",
      from: "反重力 · 主笔",
      fromId: "p-1111111111111111111111",
      replyTo: "m-img-only",
      text: "这里 Nu 进攻软件没提醒。",
      claimAnchors: [
        {
          anchorId: "anc-nu-1",
          kind: "message_quote",
          quote: "这里 Nu 进攻软件没提醒。",
          corrected: true,
          evidenceCount: 1,
          disputeCount: 0,
          correctionCount: 1,
          requirementChangeCount: 0,
          notes: [
            { noteId: "n1", type: "evidence", actorName: "观察员", text: "日志显示有提醒", at: now() },
            { noteId: "n2", type: "correction", actorName: "反重力 · 主笔", text: "本人更正：漏看了折叠日志", at: now() },
          ],
        },
      ],
      targets: [],
    },
    {
      id: "m-old-summary",
      at: now(),
      kind: "group",
      from: "Codex · 观察员",
      fromId: "p-2222222222222222222222",
      text: "上午复盘汇总",
      ...(!staleAcked
        ? {
            staleCitations: [
              {
                citationId: "cit-nu-1",
                sectionKey: "nu_warning",
                anchorId: "anc-nu-1",
                badge: "依据已由原作者更正",
                currentNoteSeq: 2,
                updates: [{ noteId: "n2", type: "correction", actorName: "反重力 · 主笔", text: "本人更正：漏看了折叠日志" }],
                anchor: { quote: "这里 Nu 进攻软件没提醒。" },
              },
            ],
          }
        : {}),
      targets: [],
    },
    {
      id: "m-mixed-same-name",
      at: now(),
      kind: "group",
      from: "机主",
      fromId: "owner",
      self: true,
      text: "附上说明 TXT 与两张同名对比图",
      attachments: [mixedTxtAtt, sameImg1Att, sameImg2Att],
      targets: [],
    },
  ];

  const fetchImpl = async (reqUrl, init) => {
    const u = String(reqUrl);
    if (u.includes("/mobile/report-desk")) return { ok: true, json: async () => ({ ok: true, devices: [], reports: [] }) };
    if (u.includes("/codex/background-receive")) return { ok: true, json: async () => ({ ok: true, enabled: true, running: true }) };
    const body = JSON.parse(init?.body || "{}");
    apiCalls.push(body);
    if (body.action === "projects") {
      return { ok: true, json: async () => ({ ok: true, projects: [{ workspaceDir: ws, title: "蜂巢前端群", isCustomGroup: true }], directory: [] }) };
    }
    if (body.action === "history") {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          workspaceDir: ws,
          title: "蜂巢前端群",
          isCustomGroup: true,
          participants: currentParticipants,
          candidates: [],
          directoryNote: "本机未发现 Codex 入口，可向其他可用会话群发。",
          messages: baseMessages(),
        }),
      };
    }
    if (body.action === "thread_view") {
      const idsInThread = includedSide ? ["m-img-only", "m-nu-orig", "m-old-summary"] : ["m-img-only", "m-nu-orig"];
      const all = baseMessages();
      return {
        ok: true,
        json: async () => ({
          ok: true,
          threadId: "thr-1234567890ab",
          rootMessageId: body.rootMessageId,
          messageIds: idsInThread,
          messages: all.filter(m => idsInThread.includes(m.id)),
        }),
      };
    }
    if (body.action === "thread_include") {
      includedSide = true;
      return { ok: true, json: async () => ({ ok: true, threadId: "thr-1234567890ab" }) };
    }
    if (body.action === "claim_create") {
      return { ok: true, json: async () => ({ ok: true, anchorId: "anc-img-new" }) };
    }
    if (body.action === "claim_ack") {
      staleAcked = true;
      return { ok: true, json: async () => ({ ok: true, autoModifiedConclusion: false }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  const docObj = {
    documentElement: new MiniEl("html"),
    hidden: false,
    activeElement: null,
    getElementById: id => byId.get(id) ?? null,
    createElement: tag => new MiniEl(tag),
    createTextNode: t => { const n = new MiniEl("#text"); n.textContent = t; return n; },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const winObj = {
    location: { href: "http://127.0.0.1:18956/rooms?workspaceDir=" + encodeURIComponent(ws), origin: "http://127.0.0.1:18956" },
    innerWidth: 1200,
    innerHeight: 800,
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    fetch: fetchImpl,
    openThoughtTopic: (topicId, question, source) => {
      thoughtCalls.push({ topicId, question, source });
    },
  };
  winObj.self = winObj; winObj.top = winObj; winObj.parent = winObj;

  vm.runInNewContext(`(${scriptMatch[1]})();`, {
    window: winObj,
    document: docObj,
    location: winObj.location,
    history: { replaceState: () => {} },
    URL, URLSearchParams,
    Option: function Option(t, v) { const n = new MiniEl("option"); n.textContent = t; n.value = v; return n; },
    AbortController, AbortSignal,
    crypto: { randomUUID },
    fetch: fetchImpl,
    setTimeout: (fn, ms, ...rest) => { const t = setTimeout(fn, ms, ...rest); t.unref?.(); return t; },
    clearTimeout,
    getSelection: () => ({ toString: () => "" }),
    navigator: { clipboard: { writeText: async () => {} } },
    console,
  });

  const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 12)); };
  await flush();

  // 0. 0 成员群防误导提示 + 「一起想想」位于消息头右上角（紧邻「回复」，绝不上下重复）
  assert.equal(byId.get("directoryNotice").hidden, false);
  assert.ok(
    byId.get("directoryText").textContent.includes("当前群内暂无常驻成员")
      && byId.get("directoryText").textContent.includes("无需先拉人进群"),
    "0 成员群应清晰提示可直接点一起想想且无需先拉人",
  );
  assert.ok(!byId.get("directoryText").textContent.includes("可向其他可用会话群发"), "0 成员群绝不能再用群发提示误导用户");

  // 1. 纯图消息点消息头右上角「一起想想（免拉群）」：question 为 ""，attachments 带全契约字段与 0-based index 且严禁透出 path
  const articles = byId.get("list").querySelectorAll("article[data-msg-id]");
  assert.equal(articles.length, 5);
  assert.equal(articles[0].querySelectorAll(".ask-thought").length, 1, "每条消息只允许 1 个「一起想想」按钮，绝不上下重复");
  const headActions0 = articles[0].querySelector(".msg-head-actions");
  assert.ok(headActions0, "消息头右上角应包含 .msg-head-actions");
  const headBtns0 = headActions0.querySelectorAll("button");
  const replyIdx0 = headBtns0.findIndex(b => b.textContent === "回复");
  const askIdx0 = headBtns0.findIndex(b => b.className.includes("ask-thought"));
  assert.ok(replyIdx0 >= 0 && askIdx0 === replyIdx0 + 1, "「一起想想」应紧挨在消息头右上角「回复」旁");
  const askImgBtn = headBtns0[askIdx0];
  assert.equal(askImgBtn.textContent, "一起想想（免拉群）", "0 成员群文案应提示免拉群");
  assert.ok(askImgBtn.title.includes("无需先拉群成员"));
  assert.equal(articles[0].querySelector(".msg-quiet-actions")?.querySelectorAll(".ask-thought").length || 0, 0, "消息底部不应重复渲染「一起想想」");
  askImgBtn.click();
  assert.equal(thoughtCalls.length, 1);
  assert.equal(thoughtCalls[0].topicId, "");
  assert.equal(thoughtCalls[0].question, "", "纯图消息一起想想的 question 必须为空字符串");
  assert.equal(thoughtCalls[0].source.clientKind, "room");
  assert.equal(thoughtCalls[0].source.roomId, ws);
  assert.equal(thoughtCalls[0].source.messageId, "m-img-only");
  assert.equal(thoughtCalls[0].source.attachments.length, 1);
  const sentAtt = JSON.parse(JSON.stringify(thoughtCalls[0].source.attachments[0]));
  assert.deepEqual(sentAtt, {
    id: imgAtt.id,
    url: imgAtt.url,
    sha256: imgAtt.sha256,
    name: imgAtt.name,
    mime: "image/png",
    kind: "image",
    size: 4096,
    index: 0,
    messageId: "m-img-only",
  });
  assert.equal("path" in sentAtt, false, "传给 openThoughtTopic 的附件绝不可包含本机 path");

  // 2. 点开原图灯箱 -> 开启「框选区域」 -> 拖拽画出归一化矩形 -> 点击「带选区一起想想」
  articles[0].querySelector(".msg-img-link").click();
  assert.equal(byId.get("attachmentViewerDialog").open, true);
  const selectBtn = byId.get("attViewerActions").querySelectorAll("button").find(b => b.textContent === "框选区域");
  assert.ok(selectBtn);
  selectBtn.click();
  const stage = byId.get("attViewerBody").querySelector(".att-viewer-stage");
  assert.ok(stage);
  // img rect mock: left=100, top=50, width=400, height=200 -> (140,70)-(300,150) => x=0.1, y=0.1, width=0.4, height=0.4
  stage.dispatchEvent("mousedown", { clientX: 140, clientY: 70 });
  stage.dispatchEvent("mousemove", { clientX: 300, clientY: 150 });
  stage.dispatchEvent("mouseup", { clientX: 300, clientY: 150 });

  const regionThoughtBtn = byId.get("attViewerActions").querySelectorAll("button").find(b => b.textContent === "带选区一起想想");
  assert.ok(regionThoughtBtn, "框选完成后应出现「带选区一起想想」按钮");
  regionThoughtBtn.click();
  assert.equal(thoughtCalls.length, 2);
  assert.equal(thoughtCalls[1].question, "");
  assert.deepEqual(JSON.parse(JSON.stringify(thoughtCalls[1].source.attachments[0].region)), { x: 0.1, y: 0.1, width: 0.4, height: 0.4 });
  assert.equal("path" in thoughtCalls[1].source.attachments[0], false, "带选区附件绝不可透出本机 path");

  // 再框选一次点击「记为精确标注/提异议」 -> 保存调用 claim_create(kind: "image_region")
  articles[0].querySelector(".msg-img-link").click();
  byId.get("attViewerActions").querySelectorAll("button").find(b => b.textContent === "框选区域").click();
  const stage2 = byId.get("attViewerBody").querySelector(".att-viewer-stage");
  stage2.dispatchEvent("mousedown", { clientX: 200, clientY: 100 });
  stage2.dispatchEvent("mouseup", { clientX: 300, clientY: 150 });
  byId.get("attViewerActions").querySelectorAll("button").find(b => b.textContent === "记为精确标注/提异议").click();
  assert.equal(byId.get("dialog").open, true);
  byId.get("people").querySelector("textarea").value = "右上角箭头位置偏低";
  byId.get("confirm").click();
  await flush();
  const imgClaimCall = apiCalls.find(c => c.action === "claim_create" && c.kind === "image_region");
  assert.ok(imgClaimCall);
  assert.deepEqual(JSON.parse(JSON.stringify(imgClaimCall.region)), { x: 0.25, y: 0.25, width: 0.25, height: 0.25 });
  assert.equal(imgClaimCall.sha256, imgSha);
  assert.equal(imgClaimCall.attachmentIndex, 0);

  // 2.5 同名两张图 + 前置 TXT（全部附件 0=notes.txt, 1=compare_final.png#1, 2=compare_final.png#2）：
  // 整条「一起想想」按原消息全部附件顺序带出 index: 0, 1, 2；
  // 图片卡片文件名行就近按钮「用此图一起想想」点第 2 张同名图直接带出 index: 2 且不误开灯箱；
  // 只点开第二张同名图进入「带原图一起想想」「带选区一起想想」「精确标注」均精确带出 index: 2（绝不误报成 0 或 1，且零 path）
  const mixedArticle = byId.get("list").querySelectorAll("article[data-msg-id]")[4];
  assert.equal(mixedArticle.dataset.msgId, "m-mixed-same-name");
  mixedArticle.querySelector(".ask-thought").click();
  const mixedAllCall = thoughtCalls[thoughtCalls.length - 1];
  assert.equal(mixedAllCall.source.attachments.length, 3);
  assert.deepEqual(
    mixedAllCall.source.attachments.map(a => ({ id: a.id, index: a.index, hasPath: "path" in a })),
    [
      { id: mixedTxtAtt.id, index: 0, hasPath: false },
      { id: sameImg1Att.id, index: 1, hasPath: false },
      { id: sameImg2Att.id, index: 2, hasPath: false },
    ],
  );

  // 点击第 2 张同名图卡片文件名同排的「用此图一起想想」：直接传 index: 2、零 path，且不误打开灯箱
  const metaRows = mixedArticle.querySelectorAll(".msg-img-meta");
  assert.equal(metaRows.length, 2, "混合附件消息应渲染 2 张图片卡片的文件名行");
  const inlineImgThoughtBtns = metaRows.map(r => r.querySelector(".msg-img-thought")).filter(Boolean);
  assert.equal(inlineImgThoughtBtns.length, 2, "每张图片卡片的文件名行都应有就近「用此图一起想想」按钮");
  assert.equal(inlineImgThoughtBtns[1].textContent, "用此图一起想想");
  byId.get("attachmentViewerDialog").open = false;
  inlineImgThoughtBtns[1].click();
  assert.equal(byId.get("attachmentViewerDialog").open, false, "点「用此图一起想想」不得误触发大图灯箱");
  const quickSecondImgCall = thoughtCalls[thoughtCalls.length - 1];
  assert.equal(quickSecondImgCall.question, "");
  assert.equal(quickSecondImgCall.source.attachments.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(quickSecondImgCall.source.attachments[0])), {
    id: sameImg2Att.id,
    url: sameImg2Att.url,
    sha256: sameImg2Att.sha256,
    name: "compare_final.png",
    mime: "image/png",
    kind: "image",
    size: 3072,
    index: 2,
    messageId: "m-mixed-same-name",
  });
  assert.equal("path" in quickSecondImgCall.source.attachments[0], false);

  const mixedImgBtns = mixedArticle.querySelectorAll(".msg-img-link");
  assert.equal(mixedImgBtns.length, 2, "混合附件消息应渲染 2 张图片预览卡片");
  // 只点开第二张同名图（全部附件数组中为 0-based index 2）-> 点「带原图一起想想」
  mixedImgBtns[1].click();
  const wholeThoughtBtn = byId.get("attViewerActions").querySelectorAll("button").find(b => b.textContent === "带原图一起想想");
  assert.ok(wholeThoughtBtn, "未框选时应可点「带原图一起想想」");
  wholeThoughtBtn.click();
  const secondWholeCall = thoughtCalls[thoughtCalls.length - 1];
  assert.equal(secondWholeCall.question, "");
  assert.equal(secondWholeCall.source.attachments.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(secondWholeCall.source.attachments[0])), {
    id: sameImg2Att.id,
    url: sameImg2Att.url,
    sha256: sameImg2Att.sha256,
    name: "compare_final.png",
    mime: "image/png",
    kind: "image",
    size: 3072,
    index: 2,
    messageId: "m-mixed-same-name",
  });
  assert.equal("path" in secondWholeCall.source.attachments[0], false);

  // 再点开第二张同名图 -> 框选区域 -> 「带选区一起想想」精确传 index: 2 + region
  mixedImgBtns[1].click();
  byId.get("attViewerActions").querySelectorAll("button").find(b => b.textContent === "框选区域").click();
  const stageMixed = byId.get("attViewerBody").querySelector(".att-viewer-stage");
  stageMixed.dispatchEvent("mousedown", { clientX: 140, clientY: 90 });
  stageMixed.dispatchEvent("mouseup", { clientX: 260, clientY: 150 });
  byId.get("attViewerActions").querySelectorAll("button").find(b => b.textContent === "带选区一起想想").click();
  const secondRegionCall = thoughtCalls[thoughtCalls.length - 1];
  assert.equal(secondRegionCall.source.attachments.length, 1);
  assert.equal(secondRegionCall.source.attachments[0].id, sameImg2Att.id);
  assert.equal(secondRegionCall.source.attachments[0].sha256, sameImg2Att.sha256);
  assert.equal(secondRegionCall.source.attachments[0].index, 2, "PDF 后的第二张同名图原始 0-based index 必须为 2");
  assert.deepEqual(JSON.parse(JSON.stringify(secondRegionCall.source.attachments[0].region)), { x: 0.1, y: 0.2, width: 0.3, height: 0.3 });
  assert.equal("path" in secondRegionCall.source.attachments[0], false);

  // 校验 claim-provenance 底座 createAnchor + toThoughtAttachmentRef 对 attachmentIndex -> index 的透传与向后兼容
  const provTmp = mkdtempSync(join(resolve(tmpdir()), "exo-prov-idx-"));
  try {
    const store = createClaimProvenanceStore({ exoHome: provTmp });
    const withIdx = store.createAnchor({
      workspaceDir: ws,
      kind: "image_region",
      messageId: "m-mixed-same-name",
      attachmentId: sameImg2Att.id,
      attachmentIndex: 2,
      fileName: sameImg2Att.name,
      sha256: sameImg2Att.sha256,
      url: sameImg2Att.url,
      mime: "image/png",
      size: 3072,
      region: { x: 0.1, y: 0.2, width: 0.3, height: 0.3 },
    });
    assert.equal(withIdx.ok, true);
    assert.equal(withIdx.anchor.attachmentIndex, 2);
    const refWithIdx = toThoughtAttachmentRef(withIdx.anchor);
    assert.equal(refWithIdx.index, 2);
    assert.equal(refWithIdx.id, sameImg2Att.id);
    assert.equal("path" in refWithIdx, false);

    const withoutIdx = store.createAnchor({
      workspaceDir: ws,
      kind: "image_region",
      messageId: "m-img-only",
      attachmentId: imgAtt.id,
      fileName: imgAtt.name,
      sha256: imgAtt.sha256,
      url: imgAtt.url,
      region: { x: 0.1, y: 0.1, width: 0.4, height: 0.4 },
    });
    assert.equal(withoutIdx.ok, true);
    const refWithoutIdx = toThoughtAttachmentRef(withoutIdx.anchor);
    assert.equal("index" in refWithoutIdx, false, "未传 attachmentIndex 时保持向后兼容");
  } finally {
    rmSync(provTmp, { recursive: true, force: true });
  }

  // 3. 原句更正/证据微条 + 淡橙色「依据有更新」角标 + 点击「已核对知晓」调用 claim_ack
  const liveArticles = byId.get("list").querySelectorAll("article[data-msg-id]");
  assert.ok(liveArticles[2].textContent.includes("作者已更正 · 1 条证据"));
  const staleBtn = liveArticles[3].querySelector(".stale-cite-badge");
  assert.ok(staleBtn && staleBtn.textContent.includes("依据有更新"));
  staleBtn.click();
  assert.equal(byId.get("dialog").open, true);
  assert.ok(byId.get("people").textContent.includes("nu_warning"));
  byId.get("people").querySelectorAll("button").find(b => b.textContent === "已核对知晓").click();
  await flush();
  assert.ok(apiCalls.some(c => c.action === "claim_ack" && c.citationId === "cit-nu-1"));
  assert.equal(byId.get("list").querySelector(".stale-cite-badge"), null, "核对知晓后角标应消除");

  // 4. 点击「接着聊」进入轻量线索视图（过滤并行施工），再点「把旁边消息也放进来」收入 m-old-summary
  const threadBtn = byId.get("list").querySelectorAll("article[data-msg-id]")[0].querySelectorAll("button").find(b => b.textContent === "接着聊");
  assert.ok(threadBtn);
  threadBtn.click();
  await flush();
  assert.equal(byId.get("threadFilterBar").hidden, false);
  assert.ok(byId.get("threadFilterBar").textContent.includes("仅看该话题 · 共 2 条"));
  assert.equal(byId.get("list").querySelectorAll("article[data-msg-id]").length, 2, "无关并行施工应被过滤");

  byId.get("threadFilterBar").querySelectorAll("button").find(b => b.textContent === "把相关消息归到这一条").click();
  const includeBtns = byId.get("list").querySelectorAll(".thread-pick-btn");
  assert.ok(includeBtns.length >= 1, "挑选模式下旁路消息应出现 + 放进本线 按钮");
  includeBtns[includeBtns.length - 1].click();
  await flush();
  assert.ok(apiCalls.some(c => c.action === "thread_include" && c.rootMessageId === "m-img-only"));
  assert.ok(byId.get("threadFilterBar").textContent.includes("已含 3 条"));

  // 5. 当群内有常驻成员后刷新，「一起想想（免拉群）」切回常态「一起想想」
  byId.get("threadFilterBar").querySelectorAll("button").find(b => b.textContent === "返回全群").click();
  currentParticipants = [{ id: "p-1111111111111111111111", hostId: "antigravity", name: "反重力主笔", canSend: true, active: true }];
  byId.get("refresh").click();
  await flush();
  assert.equal(
    byId.get("list").querySelectorAll("article[data-msg-id]")[0].querySelector(".ask-thought").textContent,
    "一起想想",
    `notice=${byId.get("notice").textContent} lastCalls=${JSON.stringify(apiCalls.slice(-4))} refreshDisabled=${byId.get("refresh").disabled}`,
  );
});

test("场景 4（盲测自发现体验修复）：exo-room/exo-team help 不阻塞悬空 stdin、help <action> 精简用法、claim_create 合法枚举与 label 不串味、claim_note 先验 type 再查锚点", { timeout: 30000 }, async () => {
  // 1. 显式保持 stdin 管道打开不关闭（模拟 Windows PowerShell 非 TTY 不喂 stdin），必须在超时前立即退出码 0
  const runHelpWithHangingStdin = (scriptFile, args) => new Promise((resolveCli, rejectCli) => {
    const env = { ...process.env };
    delete env.ANTIGRAVITY_CONVERSATION_ID;
    delete env.CODEX_THREAD_ID;
    const child = spawn(process.execPath, [scriptFile, ...args], {
      cwd: REPO_ROOT,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let out = "", err = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill("SIGKILL"); } catch {}
      rejectCli(new Error(`${scriptFile} ${args.join(" ")} 阻塞等待 stdin 超时未退出`));
    }, 5000);
    child.stdout.on("data", d => { out += d.toString("utf8"); });
    child.stderr.on("data", d => { err += d.toString("utf8"); });
    child.on("error", e => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectCli(e);
    });
    child.on("close", code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let json = null;
      try { json = JSON.parse(out); } catch {}
      resolveCli({ code, out, err, json });
    });
    // 故意不调用 child.stdin.end()，验证 help 绝不读取/阻塞 stdin
  });

  const roomHelp = await runHelpWithHangingStdin(EXO_ROOM_CLI, ["help"]);
  assert.equal(roomHelp.code, 0, roomHelp.err);
  assert.ok(roomHelp.json?.hiveMind?.threads && roomHelp.json?.hiveMind?.claims && roomHelp.json?.hiveMind?.requirements);
  const roomHelpStr = JSON.stringify(roomHelp.json);
  for (const token of ["message_quote", "image_region", "file_version", "composite", "evidence", "dispute", "correction", "requirement_change", "requirement_snapshot"]) {
    assert.ok(roomHelpStr.includes(token), `exo-room help 应包含 ${token}`);
  }

  const createHelp = await runHelpWithHangingStdin(EXO_ROOM_CLI, ["help", "claim_create"]);
  assert.equal(createHelp.code, 0, createHelp.err);
  assert.equal(createHelp.json?.action, "claim_create");
  assert.ok(JSON.stringify(createHelp.json).includes("message_quote"));
  assert.ok(JSON.stringify(createHelp.json).includes("image_region"));
  assert.ok(JSON.stringify(createHelp.json).includes("file_version"));
  assert.ok(JSON.stringify(createHelp.json).includes("composite"));

  const noteHelp = await runHelpWithHangingStdin(EXO_ROOM_CLI, ["help", "claim_note"]);
  assert.equal(noteHelp.code, 0, noteHelp.err);
  assert.equal(noteHelp.json?.action, "claim_note");
  for (const t of ["evidence", "dispute", "correction", "requirement_change"]) {
    assert.ok(JSON.stringify(noteHelp.json).includes(t));
  }

  const teamHelp = await runHelpWithHangingStdin(EXO_TEAM_CLI, ["help"]);
  assert.equal(teamHelp.code, 0, teamHelp.err);
  assert.ok(teamHelp.json?.usage && Array.isArray(teamHelp.json?.reads), "exo-team help 应立即输出合法 JSON");

  // 2. claim_create 非法 kind 报错给出完整合法枚举；普通锚点 label 不串味为 requirementLabel；claim_note 先验 type 再查 anchorId
  const f = await createLiveRoomFixture();
  try {
    const msgId = (await f.group.run({
      action: "send",
      workspaceDir: f.wsDir,
      text: "测试锚点与附注报错自发现",
      requestId: "s4-msg-1",
    })).message.id;

    // 非法 kind -> 列出全部合法 kind 值
    const badKind = await f.group.run({
      action: "claim_create",
      workspaceDir: f.wsDir,
      kind: "quote_text",
      messageId: msgId,
      quote: "测试",
    });
    assert.equal(badKind.ok, false);
    assert.equal(badKind.status, 400);
    for (const validKind of ["message_quote", "image_region", "file_version", "composite"]) {
      assert.ok(badKind.error.includes(validKind), `非法 kind 报错应列出 ${validKind}：${badKind.error}`);
    }

    // composite 缺 targets -> 清晰指导
    const badComposite = await f.group.run({
      action: "claim_create",
      workspaceDir: f.wsDir,
      kind: "composite",
    });
    assert.equal(badComposite.ok, false);
    assert.ok(badComposite.error.includes("targets") && badComposite.error.includes("message_quote"));

    // 普通锚点传 label -> 落为 label，绝不串味为 requirementLabel
    const normalAnchor = await f.group.run({
      action: "claim_create",
      workspaceDir: f.wsDir,
      kind: "message_quote",
      messageId: msgId,
      quote: "测试锚点与附注报错自发现",
      label: "普通核查标签",
    });
    assert.equal(normalAnchor.ok, true);
    assert.equal(normalAnchor.anchor.isRequirement, false);
    assert.equal(normalAnchor.anchor.label, "普通核查标签");
    assert.equal(normalAnchor.anchor.requirementLabel, undefined, "普通锚点传 label 绝不可落成 requirementLabel");

    // 正式要求锚点传 label -> 仍向后兼容写入 requirementLabel
    const reqAnchor = await f.group.run({
      action: "claim_create",
      workspaceDir: f.wsDir,
      kind: "message_quote",
      messageId: msgId,
      quote: "测试锚点与附注报错自发现",
      isRequirement: true,
      topicKey: "s4-req",
      label: "机主正式要求标签",
    });
    assert.equal(reqAnchor.ok, true);
    assert.equal(reqAnchor.anchor.isRequirement, true);
    assert.equal(reqAnchor.anchor.requirementLabel, "机主正式要求标签");

    // claim_note 对不存在的 anchorId 传错 type -> 优先返回合法 type 枚举错误（400），而不是 404
    const badNoteViaRoom = await f.group.run({
      action: "claim_note",
      workspaceDir: f.wsDir,
      anchorId: "anc-not-exists-9999",
      type: "wrong_type",
      text: "说明",
    });
    assert.equal(badNoteViaRoom.ok, false);
    assert.equal(badNoteViaRoom.status, 400, "传错 type 时应先报 400 合法枚举而非 404 未找到锚点");
    for (const validType of ["evidence", "dispute", "correction", "requirement_change"]) {
      assert.ok(badNoteViaRoom.error.includes(validType), `非法 type 报错应列出 ${validType}：${badNoteViaRoom.error}`);
    }

    // 直接测底座 store.appendNote 同样先校验 type 再查 anchorId
    const directStore = createClaimProvenanceStore({ exoHome: f.home });
    const badNoteDirect = directStore.appendNote({
      anchorId: "anc-not-exists-9999",
      type: "wrong_type",
      text: "说明",
      actorId: "owner",
    });
    assert.equal(badNoteDirect.ok, false);
    assert.equal(badNoteDirect.status, 400);
    assert.equal(badNoteDirect.code, "INVALID_NOTE_TYPE");
    for (const validType of ["evidence", "dispute", "correction", "requirement_change"]) {
      assert.ok(badNoteDirect.error.includes(validType));
    }
  } finally {
    await f.close();
  }
});
