import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectBrainTranscriptLiveState, scanAntigravityBrainSessions } from "./mobile-host-routes.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("inspectBrainTranscriptLiveState：从 transcript.jsonl 尾部精准区分运行中各阶段与真实空闲，杜绝把活跃会话误报为空闲", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-agy-live-state-"));
  const sid = "00e8a448-c559-476b-b87d-788fa365d3fa";
  const logsDir = join(root, sid, ".system_generated", "logs");
  const file = join(logsDir, "transcript.jsonl");
  await mkdir(logsDir, { recursive: true });

  const writeLines = async (rows) => {
    const body = rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
    await writeFile(file, body, "utf8");
    return stat(file);
  };

  try {
    // 1. After USER_INPUT or SYSTEM_MESSAGE -> RUN_STATE_RUNNING (waiting for LLM)
    let st = await writeLines([
      { type: "USER_INPUT", content: "检查化学引擎并复刻论文图", status: "DONE" },
      { type: "SYSTEM_MESSAGE", content: "外骨骼来信直达", status: "DONE" },
    ]);
    let res = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, Date.now());
    assert.equal(res.runState, "RUN_STATE_RUNNING");
    assert.match(res.statusText, /正在思考/);

    // 2. PLANNER_RESPONSE with tool_calls -> RUN_STATE_RUNNING (calling tools)
    st = await writeLines([
      { type: "USER_INPUT", content: "检查化学引擎", status: "DONE" },
      { type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [{ name: "read_file" }, { name: "run_command" }] },
    ]);
    res = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, Date.now());
    assert.equal(res.runState, "RUN_STATE_RUNNING");
    assert.match(res.statusText, /调用工具/);

    // 3. Parallel tools partially completed -> RUN_STATE_RUNNING (parallel tools)
    st = await writeLines([
      { type: "USER_INPUT", content: "检查化学引擎", status: "DONE" },
      { type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [{ name: "read_file" }, { name: "run_command" }] },
      { type: "GENERIC", status: "DONE", content: "file content" },
    ]);
    res = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, Date.now());
    assert.equal(res.runState, "RUN_STATE_RUNNING");
    assert.match(res.statusText, /并行执行工具/);

    // 4. Final PLANNER_RESPONSE DONE with no tool_calls and no running bg task -> RUN_STATE_IDLE
    st = await writeLines([
      { type: "USER_INPUT", content: "检查化学引擎", status: "DONE" },
      { type: "PLANNER_RESPONSE", status: "DONE", content: "全部完成。" },
    ]);
    res = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, Date.now());
    assert.equal(res.runState, "RUN_STATE_IDLE");

    // 5. Final PLANNER_RESPONSE DONE while a background task has not yet finished -> RUN_STATE_RUNNING
    st = await writeLines([
      { type: "USER_INPUT", content: "跑长任务", status: "DONE" },
      { type: "GENERIC", status: "RUNNING", content: "Tool is running as a background task with task id: conv/task-99" },
      { type: "PLANNER_RESPONSE", status: "DONE", content: "后台已在跑，等待唤醒。" },
    ]);
    res = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, Date.now());
    assert.equal(res.runState, "RUN_STATE_RUNNING");
    assert.match(res.statusText, /后台任务/);

    // 6. scanAntigravityBrainSessions propagates live RUN_STATE_RUNNING + statusText directly
    const scanned = scanAntigravityBrainSessions(root);
    assert.equal(scanned.scanned, true);
    assert.equal(scanned.sessions.length, 1);
    assert.equal(scanned.sessions[0].runState, "RUN_STATE_RUNNING");
    assert.match(scanned.sessions[0].statusText, /后台任务/);

    // 7. Stale transcript (> 15 min old) safely decays to RUN_STATE_IDLE
    const staleRes = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs - 20 * 60 * 1000, Date.now());
    assert.equal(staleRes.runState, "RUN_STATE_IDLE");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
