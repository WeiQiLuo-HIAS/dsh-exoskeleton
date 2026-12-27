// Two real stdio clients on an isolated core. No host discovery and no native queue executable.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { openClient } from "../shells/codex/client.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const agScript = fileURLToPath(new URL("../shells/antigravity/server/mcp-server.mjs", import.meta.url));

async function run() {
  const root = await realpath(tmpdir());
  const box = await mkdtemp(join(root, "exo-return-"));
  const a = join(box, "甲"), b = join(box, "乙"), home = join(box, "home");
  const runtime = join(home, "runtime.json");
  const from = randomUUID(), to = randomUUID();
  const env = { HOME: home, USERPROFILE: home, CODEX_HOME: join(home, "codex"), EXOSKELETON_HOME: home,
    EXOSKELETON_RUNTIME_FILE: runtime, EXOSKELETON_WORKSPACE: a, EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "1",
    EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY: "0", EXOSKELETON_NO_AUTO_START: "1" };
  for (const k of ["SystemRoot", "COMSPEC", "Path", "TEMP", "TMP"]) if (process.env[k]) env[k] = process.env[k];
  const boot = async () => {
    const core = await startExoskeletonDaemon({ host: "127.0.0.1", port: 0, isolated: true, homeDir: home,
      workspaceDir: a, runtimeFilePath: runtime, discoveryPort: null, legacyEndpointPath: null, allowLiveHostDiscovery: false,
      disableHostProcessDiscovery: true, findCloudflaredFn: () => null });
    assert.ok(core.isIsolated && core.liveHostDiscoveryBlocked);
    return core;
  };
  let core;
  const clients = [];
  const open = async (ag, id) => {
    const c = await openClient({ cwd: box, env: { ...env, [ag ? "ANTIGRAVITY_CONVERSATION_ID" : "CODEX_THREAD_ID"]: id },
      ...(ag ? { args: [agScript] } : {}) });
    clients.push(c);
    return c;
  };
  const team = async (c, action, args = {}, workspaceDir = a) => {
    const r = await c.invoke("exo_organ", { op: "call", organId: "project-team", workspaceDir, action, args });
    return r.via === "hot_organ" ? r.data : r;
  };
  const ack = async (c, deliveryId) => {
    const { directionRef, delivery } = await team(c, "inbox", { deliveryId });
    const result = await team(c, "ack", { deliveryId, messageSha256: delivery.messageSha256, directionRef, summary: "已核对交付依据" });
    assert.equal(result.acknowledged, true);
    return delivery;
  };
  try {
    await Promise.all([home, a, b].map(p => mkdir(p)));
    core = await boot();
    const c = await open(false, from), ag = await open(true, to);
    const outsider = await open(false, randomUUID()), other = await open(true, randomUUID());
    assert.equal((await c.invoke("exo_state", { view: "discover" })).codexReturn.available, false);
    assert.equal(c.tools.find(t => t.name === "exo_send").inputSchema.properties.allowReply.type, "boolean");
    const directionRef = (await team(ag, "status")).directionRef;
    const send = { targetSessionId: to, workspaceDir: a, message: "请按说明复核甲", requestId: "return-1", allowReply: true };
    const letter = await c.invoke("exo_send", send);
    assert.equal(letter.allowReply, true);
    assert.equal(letter.readConfirmed, false);
    const { deliveryId } = letter;
    assert.equal((await team(ag, "status")).unread.find(d => d.deliveryId === deliveryId).allowReply, true);
    const request = { directionRef, deliveryId, message: "已经复核，仅合成回信", requestId: "return-ag-1" };
    // Unapproved ordinary letter also allows direct reply without prior ack or permit file
    const unapproved = await c.invoke("exo_send", { ...send, requestId: "ordinary", allowReply: false });
    const unapprovedReply = await team(ag, "reply", { ...request, deliveryId: unapproved.deliveryId, requestId: "ordinary-reply-1" });
    assert.equal(unapprovedReply.ok, true);
    assert.equal(unapprovedReply.replyTo, unapproved.deliveryId);
    await assert.rejects(team(other, "inbox", { deliveryId }));
    const read = await ack(ag, deliveryId);
    assert.equal(read.message, send.message);
    await assert.rejects(team(other, "reply", request));
    await assert.rejects(team(ag, "reply", { ...request, directionRef: (await team(ag, "status", {}, b)).directionRef }, b));
    await assert.rejects(team(ag, "reply", { ...request, directionRef: "old-direction" }));
    const reply = await team(ag, "reply", request);
    assert.equal(reply.replyTo, deliveryId);
    assert.equal(reply.readConfirmed, false);
    assert.equal(reply.wake.mode, "existing");
    assert.equal(reply.wake.state, "unavailable");
    assert.equal(reply.wake.reason, "codex_missing");
    const receipt = await c.invoke("exo_receipt", { deliveryId, targetSessionId: to });
    assert.equal(receipt.readConfirmed, true);
    assert.equal(receipt.replyDeliveryId, reply.deliveryId);
    const query = { deliveryId: reply.deliveryId };
    await assert.rejects(team(outsider, "inbox", query));
    await assert.rejects(outsider.invoke("exo_inbox", query));
    assert.equal((await c.invoke("exo_inbox", query)).delivery.message, request.message);
    const visible = (await team(c, "status")).unread.filter(d => d.replyTo === deliveryId);
    assert.equal(visible.length, 1);
    await core.close();
    core = await boot();
    const next = await open(true, to), fresh = await open(false, from);
    const repeat = await team(next, "reply", request);
    assert.equal(repeat.replay, true);
    assert.equal(repeat.deliveryId, reply.deliveryId);
    await assert.rejects(team(next, "reply", { ...request, message: "替换内容" }));
    await assert.rejects(team(next, "reply", { ...request, wake: "new" }));
    // Fresh requestId allows follow-up reply on the same original delivery
    const secondReply = await team(next, "reply", { ...request, requestId: "another", message: "二次补充回信" });
    assert.equal(secondReply.ok, true);
    assert.notEqual(secondReply.deliveryId, reply.deliveryId);
    const saved = await ack(fresh, reply.deliveryId);
    assert.equal(saved.replyTo, deliveryId);
    assert.equal(saved.message, request.message);
    assert.ok(!saved.allowReply);
    assert.equal((await team(next, "reply", request)).readConfirmed, true);
    // Original sender can also reply back on the received reply
    const backReply = await team(fresh, "reply", { ...request, deliveryId: reply.deliveryId, requestId: "reply-back-1", message: "收到并继续推进" });
    assert.equal(backReply.ok, true);
    assert.equal((await fresh.invoke("exo_send", send)).replyDeliveryId, secondReply.deliveryId);
    await assert.rejects(outsider.invoke("exo_send", send));
    await assert.rejects(outsider.invoke("exo_receipt", { deliveryId, targetSessionId: to }));
    await assert.rejects(outsider.invoke("exo_inbox", { deliveryId }));
    assert.ok(!(await outsider.invoke("exo_inbox")).pointers.some(d => d.deliveryId === deliveryId));
    assert.ok((await fresh.invoke("exo_inbox")).pointers.some(d => d.deliveryId === deliveryId));
  } finally {
    await Promise.allSettled(clients.map(c => c.close()));
    await core?.close();
    if (dirname(box) === root) await rm(box, { recursive: true, force: true, maxRetries: 3 });
  }
}

const label = "双端 stdio：原会话签收后仅能回传一次，隔离其他项目和会话，重启后不重复且可确认已读";
if (process.env.VITEST) test(label, run, 45000);
else test(label, { timeout: 45000 }, run);
