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
  const sid = "01a2a78b-c74a-7043-ad81-9defbb436059";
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
            outcome: "queued",
          },
          {
            id: "SD-other-session",
            sid: "11111111-2222-3333-4444-555555555555",
            prompt: "别串台给其他会话",
            at: new Date(now - 2000).toISOString(),
            outcome: "queued",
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
    assert.match(ctx1, /PreToolUse/);
    assert.match(ctx1, /SD-live-room-1/);
    assert.match(ctx1, /先看最新接口文档/);
    assert.match(ctx1, /SD-relay-2/);
    assert.match(ctx1, /新需求已同步/);
    assert.doesNotMatch(ctx1, /别串台/);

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
    assert.match(ctx4, /PostToolUse/);
    assert.match(ctx4, /SD-relay-3/);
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
    assert.doesNotMatch(stateRaw, /先看最新接口文档|新需求已同步|透明复用桥|01a2a78b/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
