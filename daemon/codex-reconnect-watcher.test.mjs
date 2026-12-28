import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCodexReconnectWatcher } from "./codex-reconnect-watcher.mjs";
import { reserveClaim, transitionClaim } from "../shells/codex/delivery-claim.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("生产重连监听器：Codex 透明桥从离线切为在线时自动调用 flushClaimableRoomDeliveries 并广播 room.updated", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-reconnect-watch-"));
  try {
    const sid = randomUUID();
    reserveClaim(exoHome, { deliveryId: "SD-wait-0001", sessionId: sid, roomId: "group-demo", eventId: "room-1" });
    transitionClaim(exoHome, "SD-wait-0001", { state: "claimable", sessionId: sid, reason: "codex_control_socket_offline" });

    let bridgeMeta = null;
    let flushCalls = 0;
    const events = [];
    const watcher = createCodexReconnectWatcher({
      exoHome,
      codexMobile: {
        flushClaimableRoomDeliveries: async () => {
          flushCalls += 1;
          transitionClaim(exoHome, "SD-wait-0001", { state: "handed_off", sessionId: sid, claimedBy: "direct:reconnect" });
          return { attempted: 1, handedOff: 1, stillWaiting: 0, unconfirmed: 0 };
        },
      },
      emitEvent: (ev, payload) => events.push({ ev, payload }),
      readMeta: () => bridgeMeta,
      pollIntervalMs: 0,
      enableWatch: false,
    });

    try {
      // Offline -> zero flush
      const r1 = await watcher.checkAndFlush("test_offline");
      assert.equal(r1.bridgeOnline, false);
      assert.equal(flushCalls, 0);

      // Bridge comes online -> automatically flushes pending claimable item and emits shell.updated + room.updated
      bridgeMeta = { pid: 12345, port: 45678, startedAt: "2026-12-28T07:00:00.000Z" };
      const r2 = await watcher.checkAndFlush("test_online");
      assert.equal(r2.bridgeOnline, true);
      assert.equal(r2.cameOnline, true);
      assert.equal(flushCalls, 1);
      assert.equal(r2.flushed.handedOff, 1);
      assert.ok(events.some((e) => e.ev === "shell.updated" && e.payload.bridgeOnline === true));
      assert.ok(events.some((e) => e.ev === "room.updated" && e.payload.reason === "codex_reconnect_flush"));

      // Next check with 0 pending -> does not spuriously flush again
      const r3 = await watcher.checkAndFlush("test_idle");
      assert.equal(r3.pending, 0);
      assert.equal(flushCalls, 1);
    } finally {
      watcher.dispose();
    }
  } finally {
    await rm(exoHome, { recursive: true, force: true });
  }
});
