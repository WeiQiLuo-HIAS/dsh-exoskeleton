import { call } from "./adapter.mjs";
import { mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { mountSessionRelayRoutes } from "../../daemon/session-relay.mjs";

const exoHome = mkdtempSync(join(tmpdir(), "exo-codex-shell-"));
const relay = mountSessionRelayRoutes({ register() { return () => {}; } }, { exoHome });
const api = (path, body) => {
  if (body) return relay.sendToSession(body);
  const sp = new URLSearchParams(path.split("?")[1] || "");
  if (path.includes("/delivery")) {
    return relay.getFullDelivery({ deliveryId: sp.get("deliveryId") || "", forHost: sp.get("forHost") || "" });
  }
  return relay.getDeliveryStatus({ deliveryId: sp.get("deliveryId") || "" });
};

const a = {
  workspaceDir: exoHome,
  targetSessionId: "11111111-1111-4111-8111-111111111111",
  message: "test",
  requestId: "demo",
};
const send = (x) => call("exo_send", { ...a, ...x }, api);
const first = await send({});
assert.equal(first.deliveryStatus, "queued_for_hook_inject");
assert.equal(first.readConfirmed, false);
assert.deepEqual(first, await send({}));
await assert.rejects(send({ message: "changed" }));
const longOk = await send({ requestId: "demo-long", message: "x".repeat(2000) });
assert.equal(longOk.deliveryStatus, "queued_for_hook_inject");
await assert.rejects(send({ requestId: "demo-too-long", message: "x".repeat(16001) }));
const second = await send({ targetSessionId: "22222222-2222-4222-8222-222222222222" });
assert.notEqual(first.deliveryId, second.deliveryId);
await assert.rejects(call("exo_receipt", { deliveryId: second.deliveryId, targetSessionId: a.targetSessionId }, api));

// Pull & inject does NOT mark readConfirmed = true (both `first` and `longOk` queued for targetSessionId)
const pulled = relay.pullPendingForHook({ sessionId: a.targetSessionId });
assert.equal(pulled.count, 2);
const longFull = await call("exo_inbox", { deliveryId: longOk.deliveryId }, api);
assert.equal(longFull.delivery.message.length, 2000);
const receiptArgs = { deliveryId: first.deliveryId, targetSessionId: first.targetSessionId };
const afterInject = await call("exo_receipt", receiptArgs, api);
assert.equal(afterInject.deliveryStatus, "notified");
assert.equal(afterInject.readConfirmed, false);

// Explicit recipient ack with evidence upgrades readConfirmed = true
const acknowledgment={ deliveryId:first.deliveryId,status:"acknowledged",actor:"antigravity",summary:"已读完两份审查文件" };
assert.equal(relay.ackDelivery(acknowledgment).ok,false);
assert.equal((await call("exo_receipt",receiptArgs,api)).readConfirmed,false);
assert.equal(relay.ackDelivery({...acknowledgment,sessionId:a.targetSessionId}).ok,true);
const afterAck = await call("exo_receipt", receiptArgs, api);
assert.equal(afterAck.readConfirmed, true);
assert.equal(afterAck.ackEvidence, "已读完两份审查文件");

// exo_inbox returns concise pointers for codex and full delivery by ID
const inboxPtrs = await call("exo_inbox", {}, api);
assert.equal(inboxPtrs.ok, true);
assert.ok(inboxPtrs.pointers.some((p) => p.deliveryId === first.deliveryId && p.ackStatus === "acknowledged"));

relay.dispose();
console.log("PASS shells/codex offline + ack + inbox tests");
