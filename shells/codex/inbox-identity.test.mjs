import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { call } from "./adapter.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const owner = "11111111-1111-4111-8111-111111111111";
const peer = "22222222-2222-4222-8222-222222222222";
const other = "33333333-3333-4333-8333-333333333333";
const received = {
  deliveryId: "SD-received", fromHost: "antigravity", fromSessionId: peer,
  targetHostId: "codex", targetSessionId: owner, message: "合成来信正文",
  createdAt: "2026-01-01T00:00:00Z", ackedAt: "2026-01-01T00:00:01Z",
  ackStatus: "acknowledged", ackedBy: "codex", ackedSessionId: owner, ackEvidence: "合成签收证据",
};
const sent = {
  ...received, deliveryId: "SD-sent", fromHost: "codex", fromSessionId: owner,
  targetHostId: "antigravity", targetSessionId: peer, ackedBy: "antigravity", ackedSessionId: peer,
};
const hostReceived = { ...received, deliveryId: "SD-host-in", targetSessionId: "", ackedSessionId: "" };
const hostSent = { ...sent, deliveryId: "SD-host-out", fromSessionId: "" };
const local = { ...sent, deliveryId: "SD-local", targetHostId: "codex", ackedBy: "codex",
  replyDeliveryId: "SD-followup" };
const localLegacy = { ...local, deliveryId: "SD-legacy", fromSessionId: undefined };
const localUnread = { ...local, deliveryId: "SD-unread", deliveryStatus: "notified", deliveredToSessionId: peer,
  ackStatus: "unacked", ackedAt: null, ackedBy: "", ackedSessionId: "", ackEvidence: "", replyDeliveryId: undefined };
const directed = [received, sent, local, localUnread, localLegacy];
const byId = ({ deliveryId }) => ({ deliveryId });
const receipt = ({ deliveryId, targetSessionId }) => ({ deliveryId, targetSessionId });

// The synthetic relay deliberately returns other sessions' records. The adapter
// must enforce its own boundary even if an older relay omits the session filter.
async function asThread(thread, run) {
  const saved = process.env.CODEX_THREAD_ID;
  if (thread) process.env.CODEX_THREAD_ID = thread;
  else delete process.env.CODEX_THREAD_ID;
  const rows = [...directed, hostReceived, hostSent];
  const api = async (path, body) => {
    assert.equal(body, undefined);
    const { pathname, searchParams } = new URL(path, "http://mock.invalid");
    assert.match(pathname, /^\/api\/exoskeleton\/sessions\/(delivery|status)$/);
    if (pathname.endsWith("/delivery")) {
      assert.equal(searchParams.get("forHost"), "codex");
      assert.equal(searchParams.get("forSessionId"), thread?.trim() || null);
    }
    const id = searchParams.get("deliveryId");
    if (id) return { ok: true, delivery: rows.find(d => d.deliveryId === id) };
    return { ok: true, pointers: rows.map(d => ({ ...d })), count: rows.length,
      projectAccess: { client: "scripts/exo-team.mjs" } };
  };
  try { await run((tool, args) => call(tool, args, api)); }
  finally {
    if (saved === undefined) delete process.env.CODEX_THREAD_ID;
    else process.env.CODEX_THREAD_ID = saved;
  }
}

test("共享入口提示原会话回查，定向信件不泄露正文、证据或会话号", () => asThread(null, async invoke => {
  const guide = expected => error => {
    assert.match(error.message, expected);
    assert.doesNotMatch(error.message, /没有与 Codex|回执不匹配|合成来信正文|合成签收证据/);
    assert.ok(!error.message.includes(owner) && !error.message.includes(peer));
    return true;
  };
  for (const row of directed) {
    await assert.rejects(invoke("exo_inbox", byId(row)),
      guide(/共享入口.*原会话.*projectAccess\.client.*exo-team\.mjs.*inbox.*workspaceDir.*deliveryId/));
    await assert.rejects(invoke("exo_receipt", receipt(row)),
      guide(/共享入口.*原会话.*client\.mjs"? exo_receipt.*deliveryId.*targetSessionId/));
  }
  const list = await invoke("exo_inbox", {});
  assert.deepEqual(list.pointers.map(d => d.deliveryId), [hostReceived.deliveryId, hostSent.deliveryId]);
  assert.equal(list.count, 2);
  assert.match(list.sessionHint, /共享入口/);
  assert.doesNotMatch(list.sessionHint, /exo_receipt/);
  assert.equal(list.projectAccess.client, "scripts/exo-team.mjs");
}));

test("宿主级原件与原发件回执仍可回读", () => asThread(null, async invoke => {
  for (const row of [hostReceived, hostSent])
    assert.equal((await invoke("exo_inbox", byId(row))).delivery.message, row.message);
  const proof = await invoke("exo_receipt", receipt(hostSent));
  assert.equal(proof.readConfirmed, true);
  assert.equal(proof.ackEvidence, hostSent.ackEvidence);
}));

test("原会话可读收发原件和有效回执，目标错配仍拒绝", () => asThread(owner, async invoke => {
  for (const row of [received, sent]) {
    assert.equal((await invoke("exo_inbox", byId(row))).delivery.deliveryId, row.deliveryId);
    const proof = await invoke("exo_receipt", receipt(row));
    assert.equal(proof.readConfirmed, true);
    assert.equal(proof.ackEvidence, row.ackEvidence);
    await assert.rejects(invoke("exo_receipt", { ...receipt(row), targetSessionId: other }), /回执不匹配/);
  }
  assert.equal((await invoke("exo_inbox", {})).sessionHint, undefined);
}));

test("其他会话不能凭原号和目标会话号取信或查回执", () => asThread(other, async invoke => {
  for (const row of directed) {
    await assert.rejects(invoke("exo_inbox", byId(row)), /当前 Codex 会话不匹配/);
    await assert.rejects(invoke("exo_receipt", receipt(row)), /回执不匹配|原发件会话/);
  }
  const list = await invoke("exo_inbox", {});
  assert.ok(!list.pointers.some(d => directed.some(row => row.deliveryId === d.deliveryId)));
}));

test("同宿主发件人能查本人回执，投递号、收件人、发件身份缺一不可", () => asThread(" " + owner + " ", async invoke => {
  assert.equal((await invoke("exo_inbox", byId(local))).delivery.message, local.message);
  const proof = await invoke("exo_receipt", receipt(local));
  assert.equal(proof.readConfirmed, true);
  assert.equal(proof.ackEvidence, local.ackEvidence);
  assert.equal(proof.replyDeliveryId, local.replyDeliveryId);
  assert.equal(proof.readOriginal, undefined);
  await assert.rejects(invoke("exo_receipt", { ...receipt(local), targetSessionId: other }), /回执不匹配/);
  await assert.rejects(invoke("exo_receipt", receipt(localLegacy)), /回执不匹配/);
  await assert.rejects(invoke("exo_inbox", byId(localLegacy)), /当前 Codex 会话不匹配/);
  await assert.rejects(call("exo_receipt", receipt(local), async () => ({ delivery: localUnread })), /回执不匹配/);
}));

test("同宿主收件人仍按本人收件规则查原文及签收", () => asThread(peer, async invoke => {
  for (const row of [local, localLegacy]) {
    const proof = await invoke("exo_receipt", receipt(row));
    assert.equal(proof.readConfirmed, true);
    assert.deepEqual(proof.readOriginal, { tool: "exo_inbox", arguments: byId(row) });
    assert.equal((await invoke("exo_inbox", byId(row))).delivery.message, row.message);
    await assert.rejects(invoke("exo_receipt", { ...receipt(row), targetSessionId: owner }), /回执不匹配/);
  }
}));

test("同宿主已投递未读，两端均不报签收", async () => {
  for (const thread of [owner, peer]) await asThread(thread, async invoke => {
    const proof = await invoke("exo_receipt", receipt(localUnread));
    assert.equal(proof.deliveryStatus, "notified");
    assert.equal(proof.readConfirmed, false);
    assert.equal(proof.ackEvidence, undefined);
  });
});

test("同宿主回执支持不扩大 exo_send 的发信目标", () => asThread(" " + owner + " ", async () => {
  const workspaceDir = await realpath(process.cwd());
  const args = { workspaceDir, targetSessionId: peer, message: local.message, requestId: "synthetic-send" };
  const unexpected = () => assert.fail("拒绝前不应查询中枢");
  await assert.rejects(call("exo_send", { ...args, targetHostId: "codex" }, unexpected), /不能指定其他目标/);
  const api = async (path, body) => {
    if (path.endsWith("/send")) {
      assert.equal(body.targetHostId, "antigravity");
      assert.equal(body.fromSessionId, owner);
      return { ...receipt(local), delivery: local };
    }
    return { delivery: { ...local, workspaceDir } };
  };
  await assert.rejects(call("exo_send", args, api), /回执不匹配/);
}));

test("不接受参数冒充原会话", async () => {
  const unexpected = () => assert.fail("拒绝前不应查询中枢");
  for (const sessionId of ["sessionId", "forSessionId", "actorSessionId"]) {
    await assert.rejects(call("exo_inbox", { ...byId(received), [sessionId]: owner }, unexpected), /不支持的参数/);
    await assert.rejects(call("exo_receipt", { ...receipt(received), [sessionId]: owner }, unexpected), /不支持的参数/);
  }
});
