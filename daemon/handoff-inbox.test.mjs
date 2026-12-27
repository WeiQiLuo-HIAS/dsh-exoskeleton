// Only fake host callbacks, temporary mailboxes and in-process route handlers.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { mountHandoffInboxRoutes } from "./handoff-inbox.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { resolve, promise };
}

function scenario(name, exercise) {
  test(name, async () => {
    const base = await realpath(tmpdir());
    const exoHome = await mkdtemp(join(base, "exo-handoff-"));
    const workspaceDir = join(exoHome, "target"), sessionId = "session-b";
    const tape = join(exoHome, "tape"), path = join(tape, "handoff-inbox.json");
    const query = { workspaceDir, sessionId, markRead: false, includeAcked: true };
    const body = { fromHost: "codex", fromSessionId: "sender-a", targetWorkspaceDir: workspaceDir,
      targetSessionId: sessionId, title: "交接", message: "正文", idempotencyKey: "one" };
    const opened = [];
    const start = (options = {}) => {
      const routes = new Map();
      const api = mountHandoffInboxRoutes({
        register(route) { routes.set(route.path, route.handler); return () => routes.delete(route.path); },
      }, {
        exoHome, checkAccess: req => req.allowed ? { ok: true } : { ok: false, status: 403, error: "拒绝" },
        readJsonBody: async req => req.body, sendJson: (res, status, data) => Object.assign(res, { status, data }),
        ...options,
      });
      opened.push(api);
      api.request = async (name, data, allowed = true) => {
        const path = "/api/exoskeleton/bus/" + name, get = name === "inbox" || name === "handoff/status", res = {};
        await routes.get(path)({ allowed, method: get ? "GET" : "POST", body: data,
          url: path + (get ? "?" + new URLSearchParams(data) : "") }, res);
        return res;
      };
      return api;
    };
    try {
      await mkdir(tape);
      await exercise({ start, path, body, query, workspaceDir, sessionId,
        disk: async () => JSON.parse(await readFile(path, "utf8")) });
    } finally {
      for (const api of opened) api.dispose();
      if (dirname(exoHome) === base) await rm(exoHome, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

scenario("并发同号跨过项目解析只直投一次，直投中的签收与完整回复不会被覆盖", async ({ start, body, query, disk }) => {
  const entered = deferred(), finish = deferred(), calls = [];
  const api = start({
    resolveWorkspace: async ({ workspaceDir }) => ({ ok: true, workspaceDir }),
    tryLiveDeliver: async note => {
      calls.push(note);
      entered.resolve();
      if (calls.length === 1) await finish.promise;
      return { delivered: true, sessionId: note.targetSessionId, workspaceDir: note.targetWorkspaceDir };
    },
  });
  const first = api.sendHandoff(body), repeat = api.sendHandoff(body);
  try {
    await entered.promise;
    const second = await repeat;
    assert.equal(second.idempotent, true);
    assert.equal(calls.length, 1);
    assert.equal(second.noteId, calls[0].noteId);
    assert.equal(second.liveDeliveryState, "unknown");
    assert.equal((await disk()).notes[0].noteId, second.noteId);
    const wrong = api.ackHandoff({ ...query, noteId: second.noteId, sessionId: "other" });
    assert.equal(wrong.reason, "recipient_mismatch");
    const read = api.listInbox({ ...query, noteId: second.noteId, markRead: true });
    assert.equal(read.notes[0].deliveryStatus, "read");
    assert.equal(read.unreadCount, 0);
    assert.equal(read.unackedCount, 1);
    const reply = "证".repeat(599) + "尾";
    assert.equal(api.ackHandoff({ ...query, actor: "antigravity", noteId: second.noteId, reply }).note.ackReply, reply);
  } finally { finish.resolve(); }
  const result = await first;
  assert.equal(result.deliveryStatus, "acked");
  assert.equal(result.liveDeliveryState, "delivered");
  assert.equal((await disk()).notes[0].ackReply, "证".repeat(599) + "尾");
  assert.equal(api.ackHandoff({ ...query, noteId: result.noteId, reply: "新证据" }).alreadyAcked, true);
  assert.equal(calls.length, 1);
});

scenario("列表保持只读，直连按号打开只改变所选便笺", async ({ start, body, query, disk }) => {
  const api = start();
  const first = await api.sendHandoff(body);
  const second = await api.sendHandoff({ ...body, idempotencyKey: "two", message: "第二封" });
  const single = { workspaceDir: query.workspaceDir, sessionId: query.sessionId, noteId: first.noteId };
  assert.equal(api.listInbox({ workspaceDir: query.workspaceDir, sessionId: query.sessionId }).unreadCount, 2);
  assert.equal(api.listInbox({ ...query, markRead: true }).unreadCount, 2);
  assert.equal((await api.request("inbox", { ...query, markRead: "1" })).data.unreadCount, 2);
  for (const markRead of ["no", "false", "0", ""]) {
    assert.equal((await api.request("inbox", { ...single, markRead })).data.notes[0].readAt, null);
  }
  assert.ok((await disk()).notes.every(n => !n.readAt));
  const opened = await api.request("inbox", { ...single, markRead: "1" });
  assert.equal(opened.status, 200);
  assert.equal(opened.data.notes[0].deliveryStatus, "read");
  assert.equal(opened.data.notes[0].ackedAt, null);
  const saved = (await disk()).notes;
  assert.equal(saved.find(n => n.noteId === first.noteId).readAt, opened.data.notes[0].readAt);
  assert.equal(saved.find(n => n.noteId === second.noteId).readAt, null);
  assert.equal(api.listInbox(query).unreadCount, 1);
});

scenario("直连按号核对收件宿主与会话，已签收原件须明确回读", async ({ start, body, query, disk }) => {
  const api = start();
  const { noteId } = await api.sendHandoff({ ...body, targetHostId: "antigravity" });
  const who = { workspaceDir: query.workspaceDir, sessionId: query.sessionId, hostId: "antigravity", noteId };
  for (const wrong of [{ sessionId: "" }, { sessionId: "other" }, { hostId: "codex" }, { noteId: "missing" }]) {
    const missing = await api.request("inbox", { ...who, ...wrong, markRead: true });
    assert.equal(missing.status, 404);
    assert.equal(missing.data.reason, "note_not_found");
    assert.deepEqual(missing.data.notes, []);
  }
  const noHost = { workspaceDir: query.workspaceDir, sessionId: query.sessionId, noteId };
  assert.equal((await api.request("inbox", noHost)).data.notes[0].message, body.message);
  assert.equal((await api.request("inbox", { ...noHost, markRead: true })).status, 409);
  for (const identity of [{}, { actor: "codex" }, { hostId: "antigravity", actor: "codex" },
      { actor: "antigravity", ackedBy: "codex" }]) {
    const denied = await api.request("handoff/ack", { ...noHost, ...identity });
    assert.equal(denied.status, 409);
    assert.equal(denied.data.reason, "recipient_mismatch");
  }
  assert.equal((await disk()).notes[0].readAt, null);
  const opened = await api.request("inbox", { ...who, markRead: true });
  assert.equal(opened.data.notes[0].deliveryStatus, "read");
  const ack = await api.request("handoff/ack", who);
  assert.equal(ack.data.note.ackedBy, "antigravity");
  assert.equal(ack.data.note.ackedSessionId, query.sessionId);
  assert.equal(api.listInbox(who).count, 0);
  const hidden = await api.request("inbox", who);
  assert.equal(hidden.status, 404);
  assert.match(hidden.data.error, /includeAcked=true/);
  const original = await api.request("inbox", { ...who, includeAcked: true });
  assert.equal(original.data.notes[0].message, body.message);
  assert.equal(original.data.notes[0].deliveryStatus, "acked");
  const project = await api.sendHandoff({ ...body, targetSessionId: "", idempotencyKey: "project" });
  const byId = { noteId: project.noteId, sessionId: query.sessionId };
  const missingProject = await api.request("inbox", byId);
  assert.equal(missingProject.status, 404);
  assert.match(missingProject.data.error, /项目目录/);
  assert.equal((await api.request("inbox", { ...byId, workspaceDir: query.workspaceDir })).data.count, 1);
});

scenario("宿主调用处中断并重挂，离线原项目仍按原号回读，旧回调不能覆盖新签收", async ({ start, body, query, disk }) => {
  const entered = deferred(), finish = deferred();
  let calls = 0;
  const original = start({ tryLiveDeliver: async () => {
    calls++; entered.resolve(); await finish.promise;
    return { delivered: true, sessionId: query.sessionId };
  } });
  const job = original.sendHandoff(body);
  try {
    await entered.promise;
    const row = (await disk()).notes[0];
    assert.equal(row.message, body.message);
    assert.equal(row.liveDeliveryState, "unknown");
    original.dispose();
    const resumed = start({ tryLiveDeliver: () => { calls++; }, resolveWorkspace: async () => ({ ok: false }) });
    const replay = await resumed.sendHandoff({ ...body, tryLiveWake: true });
    assert.equal(replay.noteId, row.noteId);
    assert.equal(replay.idempotent, true);
    assert.equal(replay.deliveryStatus, "queued_in_inbox");
    assert.equal(replay.liveDeliveryState, "unknown");
    assert.equal(resumed.ackHandoff({ ...query, noteId: row.noteId, reply: "回读确认" }).ok, true);
  } finally { finish.resolve(); }
  await job;
  assert.equal((await disk()).notes[0].ackReply, "回读确认");
  assert.equal(calls, 1);
});

scenario("首次写盘失败不触发直投，末次写盘失败保留原件并允许同号补存证据", async ({ start, path, body, disk }) => {
  let calls = 0;
  const api = start({ tryLiveDeliver: async () => {
    calls++;
    await rename(path, path + ".saved");
    await mkdir(path);
    return { delivered: false, reason: "本次未确认，原始诊断 " + "甲".repeat(400) + "结束" };
  } });
  await mkdir(path);
  assert.equal((await api.sendHandoff(body)).reason, "inbox_unavailable");
  assert.equal(calls, 0);
  await rmdir(path);
  const result = await api.sendHandoff(body);
  assert.equal(result.ok, true);
  assert.equal(result.liveReceiptPersisted, false);
  assert.ok(result.liveDeliveryReason.endsWith("结束"));
  await rmdir(path);
  await rename(path + ".saved", path);
  assert.equal((await disk()).notes[0].noteId, result.noteId);
  const replay = await api.sendHandoff(body);
  assert.equal(replay.idempotent, true);
  assert.equal(replay.liveDeliveryReason, result.liveDeliveryReason);
  assert.equal((await disk()).notes[0].liveDeliveryReason, result.liveDeliveryReason);
  assert.equal(calls, 1);
});

scenario("存档损坏时不把历史当空箱覆盖，不直投", async ({ start, body, path }) => {
  let calls = 0;
  for (const corrupt of ['{"notes":[', '{"schemaVersion":2,"notes":[]}', '{"notes":"bad"}']) {
    await writeFile(path, corrupt);
    const api = start({ tryLiveDeliver: () => { calls++; } });
    assert.equal((await api.sendHandoff(body)).status, 503);
    assert.equal((await api.request("inbox", {})).status, 503);
    assert.equal(await readFile(path, "utf8"), corrupt);
    api.dispose();
  }
  assert.equal(calls, 0);
});

scenario("真实 relay 的 126 位请求号、长路径和附件保持完整，队列重试不变为直投", async ({ start, body, query }) => {
  let calls = 0;
  const api = start({ tryLiveDeliver: () => { calls++; } });
  const key = "relay:" + "k".repeat(119);
  const title = "项目".repeat(100);
  const attachment = "文".repeat(420) + "/终稿.txt";
  const input = { ...body, title, idempotencyKey: key + "1", tryLiveWake: false,
    message: "文".repeat(99999) + "尾", attachments: [attachment] };
  const a = await api.sendHandoff(input);
  const b = await api.sendHandoff({ ...input, idempotencyKey: key + "2" });
  assert.equal(a.note.idempotencyKey, key + "1");
  assert.notEqual(a.noteId, b.noteId);
  assert.equal(a.note.title, title);
  assert.equal(a.note.message, input.message);
  assert.equal(a.note.attachments[0], attachment);
  assert.ok(a.copyableSummary.includes(attachment));
  const replay = await api.sendHandoff({ ...input, tryLiveWake: true });
  assert.equal(replay.noteId, a.noteId);
  assert.equal(replay.liveDeliveryState, "not_requested");
  for (const delta of [{ title: "另一件事" }, { attachments: ["另一份"] }, { fromSessionId: "其他" },
      { fromHost: "other" }, { targetSessionId: "other" }, { artifactVersion: "v2" }]) {
    const denied = await api.sendHandoff({ ...input, ...delta });
    assert.equal(denied.reason, "idempotency_key_conflict");
    assert.equal(denied.note, undefined);
  }
  assert.equal((await api.sendHandoff({ ...body, attachments: Array(13).fill("x") })).reason, "invalid_attachments");
  assert.equal((await api.sendHandoff({ ...body, message: input.message + "+" })).status, 413);
  assert.equal((await api.sendHandoff({ ...body, requestId: "other" })).status, 400);
  assert.equal(api.listInbox(query).count, 2);
  assert.equal(calls, 0);
});

scenario("有效旧记录仍可回读，待签收件不会被历史数量上限挤掉，过期已签收号不会再投", async ({ start, body, path, query }) => {
  const expired = Array.from({ length: 201 }, (_, i) => ({
    ...body, noteId: "old-" + i, idempotencyKey: "key-" + i, deliveryStatus: "acked",
    ackedAt: new Date(1700000000000 + i).toISOString(),
  }));
  const pending = { ...body, noteId: "pending", deliveryStatus: "queued_in_inbox", liveDeliveryReason: "原始未确认" };
  const truncated = { ...pending, noteId: "short", idempotencyKey: "X".repeat(119) + "…" };
  await writeFile(path, JSON.stringify({ schemaVersion: 1, notes: [pending, truncated, ...expired] }));
  let calls = 0;
  const first = start({ tryLiveDeliver: () => { calls++; } });
  assert.equal((await first.sendHandoff(body)).noteId, "pending");
  assert.equal((await first.sendHandoff({ ...body, idempotencyKey: "X".repeat(121) })).status, 409);
  await first.sendHandoff({ ...body, idempotencyKey: "fresh", tryLiveWake: false });
  first.dispose();
  const reopened = start({ tryLiveDeliver: () => { calls++; } });
  assert.equal((await reopened.sendHandoff(body)).liveDeliveryReason, "原始未确认");
  assert.equal((await reopened.request("inbox", { ...query, noteId: "pending" })).data.notes[0].message, body.message);
  assert.equal((await reopened.sendHandoff({ ...body, idempotencyKey: "key-0" })).reason, "expired_receipt");
  assert.equal(reopened.listInbox(query).notes.filter(n => n.deliveryStatus === "acked").length, 200);
  assert.equal(calls, 0);
});

scenario("宿主只受理、错目标、明确送达和签收分别核对，HTTP 只查所选原件", async ({ start, body, query }) => {
  const replies = [
    { delivered: true, hostId: "ag" },
    { delivered: true, hostId: "ag", sessionId: "other" },
    { delivered: true, hostId: "ag", sessionId: query.sessionId, workspaceDir: query.workspaceDir },
  ];
  const api = start({ tryLiveDeliver: () => replies.shift(), emitEvent: () => { throw Error("UI offline"); } });
  assert.equal((await api.request("handoff", body, false)).status, 403);
  for (const state of ["accepted", "unknown", "delivered"]) {
    const result = await api.request("handoff", { ...body, idempotencyKey: state, targetHostId: "ag" });
    assert.equal(result.status, 200);
    const row = result.data;
    assert.equal(row.liveDeliveryState, state);
    assert.equal(row.deliveryStatus, state === "delivered" ? "delivered_live" : "queued_in_inbox");
    assert.equal(row.note.ackedAt, null);
    const one = { ...query, noteId: row.noteId };
    const read = await api.request("inbox", one);
    assert.equal(read.data.count, 1);
    assert.equal(read.data.notes[0].noteId, row.noteId);
    assert.equal(read.data.notes[0].readAt, null);
    assert.equal((await api.request("inbox", { ...one, sessionId: "other" })).data.count, 0);
    const ack = await api.request("handoff/ack", { ...one, actor: "ag", reply: "核对过" });
    assert.equal(ack.data.note.deliveryStatus, "acked");
    assert.equal(ack.data.note.liveDeliveryState, state);
  }
  assert.equal(replies.length, 0);
});

scenario("发件会话可按原号只读便笺状态，不会标读、重投或串到另一发件人",async({start,body,query,disk})=>{
  let calls=0;
  const opts={tryLiveDeliver:async()=>{calls++;return {delivered:false};}};
  const api=start(opts);
  const sent=await api.sendHandoff({...body,tryLiveWake:false});
  const from={fromHost:body.fromHost,fromSessionId:body.fromSessionId};
  const lookup={...from,noteId:sent.noteId};
  const check=async (params,expected)=> {
    const r=await api.request("handoff/status",params);
    assert.equal(r.status,expected);return r.data;
  };
  const before=await disk();
  const status=await check(lookup,200);
  assert.equal(status.liveDeliveryState,"not_requested");
  assert.ok(!status.opened && !status.acknowledged && !status.message);
  for(const wrong of [{fromHost:"dsh"},{fromSessionId:"other"},{workspaceDir:"else"},{idempotencyKey:"two"}])
    await check({...lookup,...wrong},404);
  await check(from,400);
  await check({...lookup,fromSessionId:""},400);
  assert.deepEqual(await disk(),before);
  api.listInbox({...query,noteId:sent.noteId,markRead:true});
  const opened=await check(lookup,200);
  assert.ok(opened.opened&&!opened.acknowledged);
  assert.equal(api.ackHandoff({...query,noteId:sent.noteId,actor:"antigravity",reply:"按第二版执行"}).ok,true);
  api.dispose();
  const resumed=start(opts);
  const answer=await resumed.request("handoff/status",{...from,idempotencyKey:body.idempotencyKey});
  assert.equal(answer.data.noteId,sent.noteId);
  assert.equal(answer.data.acknowledged,true);
  assert.equal(answer.data.ackReply,"按第二版执行");
  assert.equal(calls,0);
});
