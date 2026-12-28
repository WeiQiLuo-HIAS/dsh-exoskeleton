import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { liveSteer } from "./live-steer.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("PostToolUse 与 PreToolUse 双钩子持续模式实时引导：精准注入未读消息、跨钩子共用 4 秒节流与哈希去重且不写明文", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-codex-livesteer-"));
  const exoHome = join(root, "exo");
  const dataDir = join(root, "plugin-data");
  const sid = "aaaa1111-2222-4333-8444-55556666bbbb";
  try {
    await mkdir(join(exoHome, "tape"), { recursive: true });
    const now = Date.now();
    await writeFile(
      join(exoHome, "tape", "mobile-codex-receipts.json"),
      JSON.stringify({
        version: 2,
        rows: [
          {
            id: "SD-live-room-1",
            sid,
            prompt: "【外骨骼群消息 SD-live-room-1】\n请优先停下手头旧分支，先看最新接口文档",
            at: new Date(now - 5000).toISOString(),
            outcome: "waiting_host",
          },
          {
            id: "SD-already-steered",
            sid,
            prompt: "【外骨骼群消息 SD-already-steered】\n已经直达本轮，绝不可被 Hook 重复注入",
            at: new Date(now - 4500).toISOString(),
            outcome: "inserted",
          },
          {
            id: "SD-reply-lost",
            sid,
            prompt: "【外骨骼群消息 SD-reply-lost】\n已发出但丢回包，绝不可换路重发",
            at: new Date(now - 4200).toISOString(),
            outcome: "unknown",
          },
          {
            id: "SD-user-queued",
            sid,
            prompt: "【ShellMind 手机来信 SD-user-queued】\n用户显式排队项，不经 Hook 重复注入",
            at: new Date(now - 4100).toISOString(),
            outcome: "queued",
          },
          {
            id: "SD-other-session",
            sid: "11111111-2222-3333-4444-555555555555",
            prompt: "别串台给其他会话",
            at: new Date(now - 2000).toISOString(),
            outcome: "waiting_host",
          },
        ],
      }),
      "utf8",
    );

    const pendingDeliveries = [
      {
        deliveryId: "SD-relay-2",
        targetSessionId: sid,
        fromHost: "antigravity",
        title: "多人协作直插",
        message: "新需求已同步，请直接接力实现",
        createdAt: new Date(now - 3000).toISOString(),
      },
    ];

    const api = async (path) => {
      assert.ok(path.includes(encodeURIComponent(sid)));
      return { ok: true, deliveries: pendingDeliveries };
    };

    // 1. First PreToolUse receives both unread messages with hookEventName = PreToolUse
    const out1 = await liveSteer(
      { hook_event_name: "PreToolUse", session_id: sid, tool_name: "shell" },
      { api, dataDir, exoHome, nowMs: now },
    );
    const ctx1 = out1?.hookSpecificOutput?.additionalContext || "";
    assert.equal(out1?.hookSpecificOutput?.hookEventName, "PreToolUse");
    assert.doesNotMatch(ctx1, /PreToolUse/);
    assert.doesNotMatch(ctx1, /SD-live-room-1/);
    assert.match(ctx1, /先看最新接口文档/);
    assert.doesNotMatch(ctx1, /SD-relay-2/);
    assert.match(ctx1, /新需求已同步/);
    assert.doesNotMatch(ctx1, /别串台|SD-already-steered|SD-reply-lost|SD-user-queued/);

    // 2. PostToolUse within shared 4s throttle window -> returns {} immediately without re-injecting
    const out2 = await liveSteer(
      { hook_event_name: "PostToolUse", session_id: sid, tool_name: "shell" },
      { api, dataDir, exoHome, nowMs: now + 1500 },
    );
    assert.deepEqual(out2, {});

    // 3. PostToolUse after 4s throttle window with no new messages -> deduplicated, returns {}
    const out3 = await liveSteer(
      { hook_event_name: "PostToolUse", session_id: sid, tool_name: "shell" },
      { api, dataDir, exoHome, nowMs: now + 5000 },
    );
    assert.deepEqual(out3, {});

    // 4. After another 4s window with a brand-new message -> PostToolUse delivers ONLY the new one
    pendingDeliveries.push({
      deliveryId: "SD-relay-3",
      targetSessionId: sid,
      fromHost: "antigravity",
      title: "追加修正",
      message: "请改用透明复用桥接口",
      createdAt: new Date(now + 8000).toISOString(),
    });
    const out4 = await liveSteer(
      { hook_event_name: "PostToolUse", session_id: sid, tool_name: "shell" },
      { api, dataDir, exoHome, nowMs: now + 9500 },
    );
    const ctx4 = out4?.hookSpecificOutput?.additionalContext || "";
    assert.equal(out4?.hookSpecificOutput?.hookEventName, "PostToolUse");
    assert.doesNotMatch(ctx4, /PostToolUse/);
    assert.doesNotMatch(ctx4, /SD-relay-3/);
    assert.match(ctx4, /请改用透明复用桥接口/);
    assert.doesNotMatch(ctx4, /SD-live-room-1|SD-relay-2/);

    // 5. Unsupported hook events are ignored cleanly
    const ignored = await liveSteer(
      { hook_event_name: "Stop", session_id: sid },
      { api, dataDir, exoHome, nowMs: now + 20000 },
    );
    assert.deepEqual(ignored, {});

    // 6. Verify state file stores only hashes (zero plaintext message or sessionId)
    const files = await readdir(join(dataDir, "live-steer"));
    assert.equal(files.length, 1);
    const stateRaw = await readFile(join(dataDir, "live-steer", files[0]), "utf8");
    assert.doesNotMatch(stateRaw, /先看最新接口文档|新需求已同步|透明复用桥|aaaa1111/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("忙时连续 10 封未读分批按游标递送，仅标记已实际交付项进 seen，绝不因截断吞掉剩余条目", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-codex-livesteer-batch-"));
  const exoHome = join(root, "exo");
  const dataDir = join(root, "plugin-data");
  const sid = "aaaa1111-2222-4333-8444-55556666bbbb";
  try {
    const now = Date.now();
    const tenDeliveries = Array.from({ length: 10 }, (_, i) => ({
      deliveryId: `SD-burst-${String(i + 1).padStart(2, "0")}`,
      targetSessionId: sid,
      fromHost: "antigravity",
      title: `连续消息 #${i + 1}`,
      message: `第 ${i + 1} 封协作内容：` + "甲".repeat(300),
      createdAt: new Date(now - (10 - i) * 1000).toISOString(),
    }));
    const api = async () => ({ ok: true, deliveries: tenDeliveries });

    // Batch 1: delivers items 1..5, leaves 6..10 unmarked
    const b1 = await liveSteer(
      { hook_event_name: "PreToolUse", session_id: sid },
      { api, dataDir, exoHome, nowMs: now, pollIntervalMs: 0 },
    );
    const ctx1 = b1?.hookSpecificOutput?.additionalContext || "";
    for (let i = 1; i <= 5; i++) assert.match(ctx1, new RegExp(`第 ${i} 封协作内容`));
    for (let i = 6; i <= 10; i++) assert.doesNotMatch(ctx1, new RegExp(`第 ${i} 封协作内容`));
    assert.match(ctx1, /还有 5 条消息稍后送达/);

    // Batch 2: delivers items 6..10 with zero drops and zero duplicates
    const b2 = await liveSteer(
      { hook_event_name: "PostToolUse", session_id: sid },
      { api, dataDir, exoHome, nowMs: now + 5000, pollIntervalMs: 0 },
    );
    const ctx2 = b2?.hookSpecificOutput?.additionalContext || "";
    for (let i = 6; i <= 10; i++) assert.match(ctx2, new RegExp(`第 ${i} 封协作内容`));
    for (let i = 1; i <= 5; i++) assert.doesNotMatch(ctx2, new RegExp(`第 ${i} 封协作内容`));

    // Batch 3: all 10 delivered -> returns empty {}
    const b3 = await liveSteer(
      { hook_event_name: "PostToolUse", session_id: sid },
      { api, dataDir, exoHome, nowMs: now + 10000, pollIntervalMs: 0 },
    );
    assert.deepEqual(b3, {});
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
