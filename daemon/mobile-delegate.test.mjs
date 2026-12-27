// Exercise the registered HTTP handler without binding a port. Only the native
// client is injected. Receipt persistence and attachment staging use a temp home.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCodexMobile } from "./codex-mobile.mjs";
import { mountMobileDelegateRoute } from "./mobile-delegate.mjs";
import { createCortexAccessChecker, createHttpWebServerAdapter } from "./server-helpers.mjs";
import { createMaterialStore } from "./session-material.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const endpoint = "/api/exoskeleton/mobile/delegate-session";
const sid = randomUUID(), other = randomUUID();
const workspaceDir = join(tmpdir(), "项目", "共同课题"), native = join(tmpdir(), "原生", "工作目录");
const target = { targetHostId: "codex", targetSessionId: sid, workspaceDir };
const byKey = key => ({ ...target, action: "receipt", idempotencyKey: key, requestId: key });
const send = key => ({ ...target, idempotencyKey: key, requestId: key, instruction: "核对这次提交", waitForReply: false });
const digest = raw => createHash("sha256").update(raw).digest("hex");
const phone = "paired-test-a", second = "paired-test-b";

function mount(options) {
  const router = createHttpWebServerAdapter();
  mountMobileDelegateRoute(router, {
    checkAccess: createCortexAccessChecker({ verifyToken: t => [phone, second].includes(t) }),
    getRelay: () => { throw Error("Codex 不应改投中继"); }, ...options,
  });
  return async (method, data, bearer = phone, envelope = true) => {
    const req = { method, url: endpoint, exoAuthenticatedEnvelope: envelope,
      socket: { remoteAddress: "127.0.0.1" }, headers: { authorization: "Bearer " + bearer } };
    if (method === "GET") req.url += "?" + new URLSearchParams(data);
    else req.body = JSON.stringify(data);
    const res = { setHeader() {}, end(value) { this.body = JSON.parse(value); this.writableEnded = true; } };
    await router.dispatch(req, res);
    return { code: res.statusCode, ...res.body };
  };
}

function isolated(name, run) {
  test(name, async () => {
    const exoHome = await mkdtemp(join(tmpdir(), "delegate-route-"));
    const materialStore = createMaterialStore({ exoHome });
    const sent = [], checked = [], calls = [];
    const make = () => createCodexMobile({
      exoHome, file: join(exoHome, "never-run.exe"), allowed: dir => [workspaceDir, native].includes(dir),
      call: async (_file, op) => op(async (method, params) => {
        assert.equal(method, "thread/list");
        calls.push(params);
        return { data: [sid, other].map(id => ({ id, cwd: native, status: { type: "idle" }, updatedAt: 1700000000 })) };
      }),
      deliver: async (_file, input) => { sent.push(input); return { state: "inserted" }; },
      read: async (_file, input) => {
        checked.push(input);
        return { state: "replied", reply: "原件 " + input.deliveryId };
      },
    });
    try { await run({ sent, checked, calls, make, materialStore }); }
    finally { await rm(exoHome, { recursive: true, force: true, maxRetries: 3 }); }
  });
}

isolated("两封同线程来信重启后可用第一封原号查回，GET 与 POST 均使用手机原件", async ({ make, sent, checked, calls }) => {
  const first = mount({ codexMobile: make() });
  const a = await first("POST", send("dlg_one"));
  const b = await first("POST", send("dlg_two"));
  assert.equal(a.code, 200);
  assert.equal(a.state, "accepted");
  assert.equal(a.completed, false);
  assert.equal(a.readConfirmed, false);
  assert.equal(a.replyPreview, "");
  assert.equal(a.workspaceDir, workspaceDir);
  assert.equal(a.nativeWorkspaceDir, native);
  assert.ok(a.deliveryId && b.deliveryId && a.deliveryId !== b.deliveryId);
  const restarted = mount({ codexMobile: make() });
  for (const [method, query] of [
    ["GET", byKey("dlg_one")],
    ["POST", { ...byKey("dlg_one"), deliveryId: a.deliveryId }],
    ["GET", { hostId: "codex", sessionId: sid, workspaceDir, deliveryId: a.deliveryId }],
  ]) {
    const r = await restarted(method, query);
    assert.equal(r.code, 200);
    assert.equal(r.deliveryId, a.deliveryId);
    assert.equal(r.requestId, "dlg_one");
    assert.equal(r.state, "replied");
    assert.equal(r.replyPreview, "原件 " + a.deliveryId);
    assert.equal(r.workspaceDir, workspaceDir);
    assert.equal(r.nativeWorkspaceDir, native);
  }
  assert.equal((await restarted("POST", send("dlg_one"))).deliveryId, a.deliveryId);
  assert.equal(sent.length, 2);
  assert.ok(checked.length >= 3 && checked.every(row => row.expectedPrompt === sent[0].text));
  assert.ok(calls.every(params => !params.cwd || params.cwd === native));
});

isolated("手机、线程、目录、编号、查询别名不一致都不能拿到另一封", async ({ make, checked, sent }) => {
  const request = mount({ codexMobile: make() });
  const a = await request("POST", { ...send("dlg_a"), deviceId: "one" });
  const b = await request("POST", { ...send("dlg_b"), deviceId: "one" });
  assert.equal(a.code, 200);
  const q = { ...byKey("dlg_a"), deviceId: "one" };
  for (const [delta, auth] of [
    [{ deliveryId: b.deliveryId }], [{ targetSessionId: other }], [{ workspaceDir: native }],
    [{ deviceId: "two" }], [{}, second], [{ idempotencyKey: "dlg_b" }], [{ hostId: "dsh" }],
    [{ sessionId: other }], [{ requestId: "", idempotencyKey: "" }], [{ targetSessionId: "" }],
  ]) {
    for (const method of ["POST", "GET"]) {
      const out = await request(method, { ...q, ...delta }, auth);
      assert.ok([400, 404, 409, 503].includes(out.code));
      assert.equal(out.reply, undefined);
      assert.equal(out.delivery, undefined);
    }
  }
  assert.equal((await request("GET", q, "unpaired")).code, 401);
  assert.equal((await request("POST", { ...send("dlg_a"), deviceId: "one", instruction: "改了正文" })).code, 409);
  assert.equal(checked.length, 0);
  assert.equal(sent.length, 2);
});

test("只读查询不传原生目录，队列、部分回复和已读证据分别表达，入口缺失不改投", async () => {
  const inputs = [], relayCalls = [];
  const base = { ok: true, hostId: "codex", sessionId: sid, workspaceDir: native,
    projectWorkspaceDir: workspaceDir, requestId: "dlg_x", deliveryId: "SD-x" };
  const getRelay = () => { relayCalls.push(true); return {}; };
  const request = mount({ getRelay, codexMobile: {
    sendCodexMobile: input => { inputs.push(input); return { ...base, queued: true, deliveryStatus: "queued_codex" }; },
    readCodexMobile: input => { inputs.push(input); return { ...base, partial: true, reply: "半段", completed: true }; },
  } });
  const a = await request("POST", { ...send("dlg_x"), waitForReply: true });
  assert.equal(a.state, "queued");
  assert.equal(a.readConfirmed, false);
  const b = await request("GET", byKey("dlg_x"));
  assert.equal(b.state, "in_progress");
  assert.equal(b.replyPreview, "半段");
  assert.equal(b.completed, false);
  assert.equal(inputs[0].workspaceDir, "");
  assert.equal(inputs[0].timeoutMs, 15000);
  assert.equal(inputs[1].deviceId, inputs[0].deviceId);
  assert.equal(Object.hasOwn(inputs[1], "workspaceDir"), false);
  assert.ok(inputs.every(i => i.projectWorkspaceDir === workspaceDir));
  const offline = mount({ getRelay, codexMobile: null });
  assert.equal((await offline("GET", byKey("dlg_x"))).code, 503);
  assert.equal((await offline("POST", send("dlg_x"))).code, 503);
  const wrong = mount({ getRelay, codexMobile: { readCodexMobile: () => ({ ...base, deliveryId: "SD-wrong", reply: "另一封" }) } });
  const no = await wrong("POST", { ...byKey("dlg_x"), deliveryId: "SD-x" });
  assert.equal(no.code, 409);
  assert.equal(no.reply, undefined);
  assert.equal(relayCalls.length, 0);
});

isolated("同项目原话及提交版本核对后转交，真实分块证据随原号恢复", async ({ make, materialStore, sent }) => {
  const requestId = "dlg_ref", uploadId = randomUUID(), data = Buffer.from("测试附件");
  const file = { slot: 0, name: "p.txt", mimeType: "text/plain", size: data.length, sha256: digest(data) };
  const receipt = materialStore.chunk({ ...file, action: "chunk", hostId: "codex", sessionId: sid, workspaceDir,
    requestId, uploadId, offset: 0, dataB64: data.toString("base64") }, "http:" + digest(phone));
  assert.equal(receipt.complete, true);
  const history = [
    { id: "ref-a", kind: "group", refVersionId: "v1", replyTo: "source" },
    { id: "source", kind: "submit", record: { type: "submit", version: "v1", origin: "event" } },
    { id: "loop", kind: "group", refVersionId: "v1", replyTo: "loop" },
  ];
  const projectRoom = async input => ({ ok: input.action === "history", workspaceDir,
    messages: history.filter(m => m.id === input.messageId) });
  const request = mount({ codexMobile: make(), projectRoom, materialStore });
  const body = { ...send(requestId), refMessageId: "ref-a", refVersionId: "v1", strictVersionBinding: true,
    versionLock: true, uploadId, attachments: [file] };
  for (const delta of [
    { refMessageId: "missing" }, { refMessageId: "loop" }, { refMessageId: "" }, { refVersionId: "v2" },
    { workspaceDir: native }, { uploadId: randomUUID() }, { attachments: [{ ...file, sha256: digest("wrong") }] },
    { attachments: [], attachmentsAccepted: true, acceptedAttachmentCount: 1 }, { attachmentUris: ["content://x"] },
  ]) assert.equal((await request("POST", { ...body, ...delta })).ok, false);
  assert.equal((await request("POST", body, phone, false)).code, 403);
  assert.equal((await request("POST", body, second)).ok, false);
  assert.equal(sent.length, 0);
  const a = await request("POST", body);
  assert.equal(a.code, 200);
  assert.equal(sent.length, 1);
  assert.ok(["v1", "ref-a", "p.txt", body.instruction].every(part => sent[0].text.includes(part)));
  const resumed = mount({ codexMobile: make() });
  const b = await resumed("GET", { ...byKey(requestId), refVersionId: "v1" });
  for (const r of [a, b]) {
    assert.equal(r.deliveryId, a.deliveryId);
    assert.equal(r.refMessageId, "ref-a");
    assert.equal(r.refVersionId, "v1");
    assert.equal(r.uploadId, uploadId);
    assert.equal(r.attachmentsAccepted, true);
    assert.equal(r.acceptedAttachmentCount, 1);
  }
  assert.equal((await resumed("GET", { ...byKey(requestId), refVersionId: "v2" })).code, 409);
  assert.equal((await resumed("GET", { ...byKey(requestId), refMessageId: "source" })).code, 409);
  assert.equal(sent.length, 1);
});

test("仅有旧中继时不改投反重力或 DSH，其他宿主仍核对原投递号", async () => {
  const sent = [], looked = [];
  const d = { targetHostId: "example-host", targetSessionId: sid, workspaceDir, fromHost: "shellmind",
    idempotencyKey: "dlg_ag", deliveryId: "SD-1", wake: { state: "accepted" }, deliveryStatus: "sent_live" };
  const request = mount({ getRelay: () => ({
    sendToSession: input => { sent.push(input); return { ok: true, delivery: d }; },
    getDeliveryStatus: input => { looked.push(input); return { ok: true, delivery: d }; },
  }) });
  for (const targetHostId of ["antigravity", "dsh"]) {
    assert.equal((await request("POST", { ...send("dlg_ag"), targetHostId })).code, 503);
    assert.equal((await request("GET", { ...byKey("dlg_ag"), targetHostId, deliveryId: d.deliveryId })).code, 503);
  }
  assert.equal(sent.length + looked.length, 0);
  const a = await request("POST", { ...send("dlg_ag"), targetHostId: d.targetHostId });
  assert.equal(a.state, "accepted");
  assert.equal(a.readConfirmed, false);
  assert.equal(sent[0].wake, undefined);
  const q = { ...byKey("dlg_ag"), targetHostId: d.targetHostId };
  assert.equal((await request("GET", q)).code, 400);
  assert.equal(looked.length, 0);
  assert.equal((await request("POST", { ...q, deliveryId: "SD-bad" })).code, 409);
  Object.assign(d, { ackedAt: new Date().toISOString(), ackedBy: d.targetHostId, ackedSessionId: sid,
    ackEvidence: "已核对原话", ackStatus: "acknowledged" });
  const b = await request("GET", { ...q, deliveryId: d.deliveryId });
  assert.equal(b.readConfirmed, true);
  assert.equal(b.state, "acknowledged");
  assert.equal(looked.at(-1).deliveryId, d.deliveryId);
  assert.equal(sent.length, 1);
});
