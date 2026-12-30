/**
 * Regression suite for:
 *  1. `shells/antigravity/hooks/exo-hook.mjs`:
 *     - discipline bell cooldown (>= 8 effective non-readonly calls AND >= 90s since last bell / update_steps)
 *     - update_steps / update_focus reset
 *     - read-only exemption & post-compaction first-turn read-only protection
 *     - long-conversation reminder cooldown (>= 35 tool calls AND >= 10 min)
 *     - fast `<exoHome>/companion-annotations.json` real-time interrupt injection & per-session dedup
 *  2. `organs/workflow-loop.mjs`:
 *     - `action: "list"` compatibility alias returning `definitions` + `runs`
 *     - stripping `promise` from `git` results on `define` (and `conclude` memoryResult.git)
 *  3. `daemon/ai-discovery-routes.mjs`:
 *     - unified API key pool fallback to `<exoHome>/api-profiles/profiles.json` + `<id>/secret.json`
 *       with `sharedFromApiObserver: true`, source label, zero plaintext key leakage, and working direct-chat.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { flushGitQueue } from "../cortex/fs-utils.mjs";
import { createWorkflowLoopOrgan } from "../organs/workflow-loop.mjs";
import { mountAiDiscoveryRoutes } from "./ai-discovery-routes.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "..");
const HOOK_SCRIPT = join(REPO_ROOT, "shells", "antigravity", "hooks", "exo-hook.mjs");

function cleanupLater(t, fn) {
  if (typeof t?.after === "function") t.after(fn);
  else if (typeof t?.onTestFinished === "function") t.onTestFinished(fn);
}

function createHookSandbox() {
  const root = mkdtempSync(join(tmpdir(), "exo-hook-fixes-"));
  const fakeHome = join(root, "home");
  const exoHome = join(root, "exo");
  const wsA = join(root, "ws-chem");
  const wsB = join(root, "ws-other");
  mkdirSync(fakeHome, { recursive: true });
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(join(wsA, ".git"), { recursive: true });
  mkdirSync(join(wsB, ".git"), { recursive: true });
  return {
    root,
    fakeHome,
    exoHome,
    wsA,
    wsB,
    runtimeFile: join(exoHome, "runtime.json"),
    annotationsFile: join(exoHome, "companion-annotations.json"),
    transcriptFor(sid) {
      const p = join(fakeHome, ".gemini", "antigravity", "brain", sid, ".system_generated", "logs", "transcript.jsonl");
      mkdirSync(dirname(p), { recursive: true });
      return p;
    },
    writeTranscript(sid, rows) {
      const p = this.transcriptFor(sid);
      writeFileSync(p, `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`, "utf8");
      return p;
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true, maxRetries: 6 });
    },
  };
}

function runHook(eventName, payload, sandbox, { nowMs, extraEnv = {} } = {}) {
  return new Promise((resolveOut, rejectOut) => {
    const child = spawn(process.execPath, [HOOK_SCRIPT, eventName], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: {
        ...process.env,
        HOME: sandbox.fakeHome,
        USERPROFILE: sandbox.fakeHome,
        EXOSKELETON_HOME: sandbox.exoHome,
        EXOSKELETON_RUNTIME_FILE: sandbox.runtimeFile,
        EXOSKELETON_WORKSPACE: "",
        EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "1",
        ANTIGRAVITY_CONVERSATION_ID: "",
        ANTIGRAVITY_LS_ADDRESS: "",
        ANTIGRAVITY_CSRF_TOKEN: "",
        ANTIGRAVITY_IS_SUBAGENT: "",
        ANTIGRAVITY_PARENT_CONVERSATION_ID: "",
        ...(Number.isFinite(nowMs) ? { EXOSKELETON_HOOK_NOW_MS: String(nowMs) } : {}),
        ...extraEnv,
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => { stdout += String(c); });
    child.stderr.on("data", (c) => { stderr += String(c); });
    child.on("error", rejectOut);
    child.on("close", (code) => {
      try {
        resolveOut({ code, output: stdout.trim() ? JSON.parse(stdout.trim()) : {}, stderr });
      } catch {
        rejectOut(new Error(`Hook stdout invalid JSON (code=${code}): ${stdout} | stderr=${stderr}`));
      }
    });
    child.stdin.end(JSON.stringify({ hookEventName: eventName, ...payload }));
  });
}

function getInjected(res) {
  return res?.output?.injectSteps?.[0]?.systemMessage?.systemMessage || "";
}

function createSimpleWebServer() {
  const routes = new Map();
  return {
    register(spec) {
      routes.set(spec.path, spec.handler);
      return () => routes.delete(spec.path);
    },
    handle(req, res) {
      const u = new URL(req.url || "/", "http://127.0.0.1");
      const handler = routes.get(u.pathname);
      if (!handler) {
        res.statusCode = 404;
        res.end(JSON.stringify({ ok: false, error: "not_found" }));
        return;
      }
      void handler(req, res);
    },
  };
}

function httpJson(origin, path, method = "GET", payload = undefined) {
  const raw = payload !== undefined ? JSON.stringify(payload) : "";
  return new Promise((resolveReq, rejectReq) => {
    const u = new URL(path, origin);
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method,
        headers: payload !== undefined
          ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(raw, "utf8")) }
          : {},
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolveReq({ status: res.statusCode, body: JSON.parse(text), rawText: text });
        });
        res.on("error", rejectReq);
      },
    );
    req.on("error", rejectReq);
    if (payload !== undefined) req.write(raw);
    req.end();
  });
}

test("exo-hook discipline bell resets on update_steps/update_focus and enforces >=8 effective calls AND >=90s cooldown", async (t) => {
  const box = createHookSandbox();
  cleanupLater(t, () => box.cleanup());

  const sid = "conv-bell-cooldown-01";
  const t0 = 1_760_000_000_000;

  // 1. 7 effective mutating tool calls across 60s -> below 8 calls, strictly silent
  for (let i = 1; i <= 7; i += 1) {
    const res = await runHook("PreInvocation", { conversationId: sid, toolName: "edit_file", invocationNum: i }, box, {
      nowMs: t0 + i * 8_000,
    });
    assert.equal(res.code, 0);
    assert.equal(getInjected(res), "", `call #${i} should stay quiet`);
  }

  // 2. 8th effective call at +70s (< 90s cooldown) -> still quiet because 90s not yet elapsed
  const call8Early = await runHook("PreInvocation", { conversationId: sid, toolName: "write_file", invocationNum: 8 }, box, {
    nowMs: t0 + 70_000,
  });
  assert.equal(getInjected(call8Early), "", "8th call inside 90s cooldown must NOT trigger bell");

  // 3. Agent calls update_steps -> resets effective count to 0 AND refreshes 90s cooldown anchor
  const resetRes = await runHook("PreInvocation", { conversationId: sid, toolName: "update_steps", invocationNum: 9 }, box, {
    nowMs: t0 + 80_000,
  });
  assert.equal(getInjected(resetRes), "", "update_steps itself must stay quiet and reset counters");

  // Even past original t0+95s, only 7 new effective calls after update_steps -> MUST NOT fire
  for (let i = 1; i <= 7; i += 1) {
    const res = await runHook("PreInvocation", { conversationId: sid, toolName: "edit_file", invocationNum: 9 + i }, box, {
      nowMs: t0 + 80_000 + 95_000 + i * 1_000,
    });
    assert.equal(getInjected(res), "", `post-reset call #${i} (<8) must NOT trigger bell`);
  }

  // 4. 8th effective call after update_steps with >= 90s elapsed -> fires [进度纪律敲钟] ONCE
  const bellTime = t0 + 80_000 + 105_000;
  const bellRes = await runHook("PreInvocation", { conversationId: sid, toolName: "run_command", invocationNum: 17 }, box, {
    nowMs: bellTime,
  });
  assert.match(getInjected(bellRes), /\[进度纪律敲钟\]/);

  // 5. Burst of 10 effective calls within 30s after bell -> suppressed by 90s cooldown
  for (let i = 1; i <= 10; i += 1) {
    const res = await runHook("PreInvocation", { conversationId: sid, toolName: "edit_file", invocationNum: 17 + i }, box, {
      nowMs: bellTime + i * 3_000,
    });
    assert.doesNotMatch(getInjected(res), /\[进度纪律敲钟\]/, `burst call #${i} inside 90s cooldown must NOT repeat bell`);
  }

  // 6. Calling update_focus via PostToolUse also resets the accumulated burst counter cleanly
  const focusPost = await runHook("PostToolUse", { conversationId: sid, toolName: "default_api:update_focus" }, box, {
    nowMs: bellTime + 40_000,
  });
  assert.deepEqual(focusPost.output, {});
  const afterFocus = await runHook("PreInvocation", { conversationId: sid, toolName: "edit_file", invocationNum: 28 }, box, {
    nowMs: bellTime + 140_000,
  });
  assert.doesNotMatch(getInjected(afterFocus), /\[进度纪律敲钟\]/, "count reset by update_focus must not fire on 1st call");
});

test("exo-hook exempts read-only exploration and protects first read-only turn after context compaction", async (t) => {
  const box = createHookSandbox();
  cleanupLater(t, () => box.cleanup());

  const sid = "conv-readonly-compaction-01";
  const t0 = 1_760_001_000_000;
  const readOnlyTools = ["read_file", "list_dir", "find_by_name", "grep_search", "view_file", "view_file_outline"];

  // 1. 12 consecutive read-only calls over 4 minutes -> NEVER triggers discipline bell
  for (let i = 0; i < 12; i += 1) {
    const res = await runHook("PreInvocation", {
      conversationId: sid,
      toolName: readOnlyTools[i % readOnlyTools.length],
      invocationNum: i + 1,
    }, box, { nowMs: t0 + i * 20_000 });
    assert.doesNotMatch(getInjected(res), /\[进度纪律敲钟\]/, `read-only tool ${readOnlyTools[i % readOnlyTools.length]} must never trigger bell`);
  }

  // 2. Accumulate 7 mutating calls over 2 minutes (primed right below 8)
  for (let i = 1; i <= 7; i += 1) {
    await runHook("PreInvocation", { conversationId: sid, toolName: "edit_file", invocationNum: 12 + i }, box, {
      nowMs: t0 + 300_000 + i * 20_000,
    });
  }

  // 3. Context compaction occurs in transcript -> first read-only turn after compaction MUST reset & stay silent
  const tx = box.writeTranscript(sid, [
    { step_index: 20, type: "PLANNER_RESPONSE", source: "MODEL", response: "before compact" },
    {
      step_index: 21,
      type: "SYSTEM_MESSAGE",
      source: "SYSTEM",
      created_at: "2026-12-30T09:00:00Z",
      content: "<CONTEXT_SUMMARY>\nCompacted task context\n</CONTEXT_SUMMARY>",
    },
  ]);
  const postCompactRead = await runHook("PreInvocation", {
    conversationId: sid,
    transcriptPath: tx,
    toolName: "read_file",
    invocationNum: 1,
  }, box, { nowMs: t0 + 600_000 });
  assert.doesNotMatch(getInjected(postCompactRead), /\[进度纪律敲钟\]/, "first read-only call after compaction must never trigger bell");

  // Subsequent 1st mutating call after compaction also starts fresh from 1 (never carries pre-compaction 7)
  const postCompactWrite = await runHook("PreInvocation", {
    conversationId: sid,
    transcriptPath: tx,
    toolName: "edit_file",
    invocationNum: 2,
  }, box, { nowMs: t0 + 750_000 });
  assert.doesNotMatch(getInjected(postCompactWrite), /\[进度纪律敲钟\]/, "mutating count must have been reset by compaction");
});

test("exo-hook enforces long-conversation reminder cooldown (>=35 tool calls AND >=10 minutes)", async (t) => {
  const box = createHookSandbox();
  cleanupLater(t, () => box.cleanup());

  const sid = "conv-long-cooldown-01";
  const t0 = 1_760_002_000_000;

  // 1. Calls 1..34 (read-only so bell won't interfere) -> no long-conversation reminder
  for (let i = 1; i <= 34; i += 1) {
    const res = await runHook("PreInvocation", { conversationId: sid, toolName: "read_file", invocationNum: i }, box, {
      nowMs: t0 + i * 1_000,
    });
    assert.doesNotMatch(getInjected(res), /\[长对话防遗忘提醒\]/, `call #${i} (<35) must not trigger long reminder`);
  }

  // 2. Call #35 -> triggers [长对话防遗忘提醒] once
  const tFirst = t0 + 35_000;
  const r35 = await runHook("PreInvocation", { conversationId: sid, toolName: "read_file", invocationNum: 35 }, box, {
    nowMs: tFirst,
  });
  assert.match(getInjected(r35), /\[长对话防遗忘提醒\]/);

  // 3. 36 more calls only 4 minutes later (< 10 min cooldown) -> MUST stay silent
  for (let i = 1; i <= 36; i += 1) {
    const res = await runHook("PreInvocation", { conversationId: sid, toolName: "read_file", invocationNum: 35 + i }, box, {
      nowMs: tFirst + 4 * 60_000 + i * 500,
    });
    assert.doesNotMatch(getInjected(res), /\[长对话防遗忘提醒\]/, `call #${i} inside 10-min cooldown must stay silent`);
  }

  // 4. After 10+ minutes elapsed (and >= 35 calls already accumulated since last reminder) -> triggers cleanly once
  const tSecond = tFirst + 10 * 60_000 + 5_000;
  const rSecond = await runHook("PreInvocation", { conversationId: sid, toolName: "read_file", invocationNum: 72 }, box, {
    nowMs: tSecond,
  });
  assert.match(getInjected(rSecond), /\[长对话防遗忘提醒\]/);

  // 5. Another 15 minutes later with only 10 calls (< 35 threshold) -> MUST stay silent
  for (let i = 1; i <= 10; i += 1) {
    const res = await runHook("PreInvocation", { conversationId: sid, toolName: "read_file", invocationNum: 72 + i }, box, {
      nowMs: tSecond + 15 * 60_000 + i * 1_000,
    });
    assert.doesNotMatch(getInjected(res), /\[长对话防遗忘提醒\]/, "10 calls (<35) even after 15 min must not trigger");
  }
});

test("exo-hook injects unread companion red-pen annotations immediately, filters by workspace, deduplicates per session, and preserves acked=false", async (t) => {
  const box = createHookSandbox();
  cleanupLater(t, () => box.cleanup());

  const sid1 = "conv-companion-01";
  const sid2 = "conv-companion-02";

  // 1. Missing or empty companion-annotations.json -> 0ms skip, silent {}
  const missingRes = await runHook("PreInvocation", { conversationId: sid1, workspaceDir: box.wsA }, box);
  assert.equal(missingRes.code, 0);
  assert.deepEqual(missingRes.output, {});

  writeFileSync(box.annotationsFile, "[]\n", "utf8");
  const emptyRes = await runHook("PreInvocation", { conversationId: sid1, workspaceDir: box.wsA }, box);
  assert.equal(emptyRes.code, 0);
  assert.deepEqual(emptyRes.output, {});

  // 2. Write realistic ChemSmith red-pen annotations (workspace-matched + global + acked + unrelated workspace)
  const payloadAnnotations = [
    {
      id: "ann-acked-00",
      source: "ChemSmith",
      note: "这条已经处理过了，不应该再提醒",
      targetRef: "scheme-0.cdxml",
      workspaceDir: box.wsA,
      acked: true,
      createdAt: "2026-12-30T08:00:00Z",
    },
    {
      id: "ann-other-ws",
      source: "ChemSmith",
      note: "别的项目批注，不应串入当前项目",
      targetRef: "other.cdxml",
      workspaceDir: box.wsB,
      acked: false,
      createdAt: "2026-12-30T09:05:00Z",
    },
    {
      id: "ann-global-01",
      source: "ChemSmith",
      note: "整体字号再调大一档，保持糖环键长统一",
      targetRef: "global-style",
      acked: false,
      createdAt: "2026-12-30T09:08:00Z",
    },
    {
      id: "ann-chem-redpen-01",
      source: "ChemSmith",
      note: "把 C-2 位的 OAc 改成 OBz，箭头上方补上 TMSOTf (0.1 equiv)",
      targetRef: "fig3-glycosylation.cdxml",
      workspaceDir: box.wsA,
      acked: false,
      createdAt: "2026-12-30T09:10:00Z",
    },
  ];
  writeFileSync(box.annotationsFile, `${JSON.stringify(payloadAnnotations, null, 2)}\n`, "utf8");

  // 3. First PreInvocation in sid1 immediately injects both matching unread annotations (workspace-matched first)
  const hit1 = await runHook("PreInvocation", { conversationId: sid1, workspaceDir: box.wsA }, box);
  const msg1 = getInjected(hit1);
  assert.match(msg1, /\[外部画布人类批注提醒\]/);
  assert.match(msg1, /ChemSmith/);
  assert.match(msg1, /把 C-2 位的 OAc 改成 OBz/);
  assert.match(msg1, /fig3-glycosylation\.cdxml/);
  assert.match(msg1, /整体字号再调大一档/);
  assert.doesNotMatch(msg1, /这条已经处理过了/);
  assert.doesNotMatch(msg1, /别的项目批注/);
  assert.ok(
    msg1.indexOf("把 C-2 位的 OAc 改成 OBz") < msg1.indexOf("整体字号再调大一档"),
    "workspace-specific annotation should precede global annotation",
  );

  // 4. Repeat PreInvocation in the SAME session sid1 -> deduplicated (no spam), while source file stays acked=false
  const hitRepeat = await runHook("PreInvocation", { conversationId: sid1, workspaceDir: box.wsA }, box);
  assert.deepEqual(hitRepeat.output, {}, "same session must not be spammed on next step");
  const persisted = JSON.parse(readFileSync(box.annotationsFile, "utf8"));
  assert.equal(persisted.find((x) => x.id === "ann-chem-redpen-01")?.acked, false, "hook must leave acked=false for main logic");

  // 5. Subagent is strictly isolated from companion annotations even when a fresh sessionId is used
  const subRes = await runHook("PreInvocation", { conversationId: sid2, workspaceDir: box.wsA, subagent: true }, box);
  assert.deepEqual(subRes.output, {});

  // 6. Another root session sid2 still sees the unread annotations once
  const hitOtherSession = await runHook("PreInvocation", { conversationId: sid2, workspaceDir: box.wsA }, box);
  assert.match(getInjected(hitOtherSession), /把 C-2 位的 OAc 改成 OBz/);
});

test("workflow-loop supports action='list' alias returning definitions + runs and strips promise from git responses", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "exo-wf-fix-"));
  const exoHome = join(root, "exo");
  const wsDir = join(root, "ws");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(wsDir, { recursive: true });
  writeFileSync(join(wsDir, "draft.md"), "baseline content\n", "utf8");

  cleanupLater(t, async () => {
    await flushGitQueue(join(exoHome, "cortex")).catch(() => {});
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  const organ = createWorkflowLoopOrgan({
    exoHome,
    getWorkspaceDir: () => wsDir,
    writeMemory: ({ path }) => ({
      ok: true,
      path: `cortex/${path}`,
      git: { committed: false, queued: true, reason: "queued_async", promise: Promise.resolve({ committed: true }) },
    }),
  });

  // 1. action="define" returns clean git object without `promise` key
  const defRes = await organ.invoke("define", {
    definition: {
      id: "chem-figure-polish",
      title: "反应式精修循环",
      domain: "chemistry",
      targetFiles: ["draft.md"],
      maxRounds: 4,
      steps: [{ id: "refine", kind: "analyze", title: "精修排版" }],
    },
  });
  assert.equal(defRes.ok, true);
  assert.ok(defRes.git && typeof defRes.git === "object");
  assert.equal(Object.hasOwn(defRes.git, "promise"), false, "define git response must NOT contain promise key");
  assert.equal(JSON.stringify(defRes).includes('"promise"'), false, "serialized define response must not contain promise noise");

  // 2. action="list" works cleanly before any runs exist
  const listBefore = await organ.invoke("list", { workspaceDir: wsDir });
  assert.equal(listBefore.ok, true);
  assert.equal(listBefore.organId, "workflow-loop");
  assert.equal(listBefore.count, 1);
  assert.equal(listBefore.definitionCount, 1);
  assert.equal(listBefore.runCount, 0);
  assert.equal(listBefore.definitions.length, 1);
  assert.equal(listBefore.definitions[0].id, "chem-figure-polish");
  assert.deepEqual(listBefore.runs, []);

  // 3. Start a run, advance & approve, verify action="list" includes both definitions and runs, and conclude strips memoryResult.git.promise
  const started = await organ.invoke("start", { workflowId: "chem-figure-polish", workspaceDir: wsDir, goal: "核对糖环构型" });
  assert.equal(started.ok, true);
  const runId = started.run.runId;

  const listAfter = await organ.invoke("list", { workspaceDir: wsDir });
  assert.equal(listAfter.ok, true);
  assert.equal(listAfter.definitionCount, 1);
  assert.equal(listAfter.runCount, 1);
  assert.equal(listAfter.activeRunCount, 1);
  assert.equal(listAfter.definitions[0].id, "chem-figure-polish");
  assert.equal(listAfter.runs.length, 1);
  assert.equal(listAfter.runs[0].runId, runId);

  // Backward compatibility: list_definitions still works identically
  const legacyDefs = await organ.invoke("list_definitions", {});
  assert.equal(legacyDefs.ok, true);
  assert.equal(legacyDefs.count, 1);

  await organ.invoke("run_round", { runId, skipBorrow: true, summary: "第 1 轮完成", requestHumanGate: true });
  await organ.invoke("submit_human_feedback", { runId, decision: "approve_finish", feedback: "满意" });
  const concluded = await organ.invoke("conclude", { runId, title: "定稿", conclusion: "排版清晰无重叠。" });
  assert.equal(concluded.ok, true);
  assert.equal(Object.hasOwn(concluded.memoryResult.git, "promise"), false, "conclude memoryResult.git must strip promise");
});

test("ai-discovery-routes shares API Observer OpenAI-compatible key pool securely without leaking plaintext keys", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "exo-shared-keypool-"));
  const exoHome = join(root, "exo");
  const homeDir = join(root, "home");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(homeDir, { recursive: true });

  const capturedCalls = [];
  const webServer = createSimpleWebServer();
  const api = mountAiDiscoveryRoutes(webServer, {
    exoHome,
    homeDir,
    fetchFn: async (url, init) => {
      capturedCalls.push({ url, headers: init?.headers || {}, body: JSON.parse(init?.body || "{}") });
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: "共享密钥池直连回复成功。" } }] }),
      };
    },
  });
  const server = http.createServer((req, res) => webServer.handle(req, res));
  const origin = await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen(`http://127.0.0.1:${server.address().port}`));
  });

  cleanupLater(t, async () => {
    api.dispose();
    await new Promise((r) => server.close(() => r()));
    rmSync(root, { recursive: true, force: true, maxRetries: 6 });
  });

  // 1. Neither direct-brain nor api-profiles configured -> configured: false
  const emptyRes = await httpJson(origin, "/api/exoskeleton/desktop/direct-brain");
  assert.equal(emptyRes.status, 200);
  assert.equal(emptyRes.body.configured, false);

  // 2. Seed <exoHome>/api-profiles/profiles.json + <id>/secret.json (plus an older/empty profile to test fallback selection)
  const secretKey = "sk-shared-observer-secret-99887766";
  const profilesDir = join(exoHome, "api-profiles");
  mkdirSync(join(profilesDir, "obs-empty"), { recursive: true });
  mkdirSync(join(profilesDir, "obs-main"), { recursive: true });
  writeFileSync(
    join(profilesDir, "profiles.json"),
    JSON.stringify({
      schemaVersion: 1,
      updatedAt: "2026-12-30T09:00:00.000Z",
      profiles: [
        {
          id: "obs-empty",
          name: "无密钥占位配置",
          baseUrl: "https://empty.example.com/v1",
          model: "gpt-4o-mini",
          hasApiKey: true,
          updatedAt: "2026-12-30T09:30:00.000Z",
        },
        {
          id: "obs-main",
          name: "实验室 OpenAI 代理",
          baseUrl: "https://gateway.lab.example/v1",
          model: "gpt-5.4-mini",
          wireApi: "responses",
          hasApiKey: true,
          updatedAt: "2026-12-30T09:20:00.000Z",
        },
      ],
    }, null, 2),
    "utf8",
  );
  writeFileSync(join(profilesDir, "obs-main", "secret.json"), JSON.stringify({ apiKey: secretKey }), "utf8");

  // 3. GET /direct-brain automatically detects & reuses shared key pool without leaking plaintext key
  const sharedRes = await httpJson(origin, "/api/exoskeleton/desktop/direct-brain");
  assert.equal(sharedRes.status, 200);
  assert.equal(sharedRes.rawText.includes(secretKey), false, "response MUST NEVER expose plaintext apiKey");
  assert.equal(sharedRes.body.ok, true);
  assert.equal(sharedRes.body.configured, true);
  assert.equal(sharedRes.body.sharedFromApiObserver, true);
  assert.equal(sharedRes.body.sharedFromName, "实验室 OpenAI 代理");
  assert.equal(sharedRes.body.baseUrl, "https://gateway.lab.example/v1");
  assert.equal(sharedRes.body.model, "gpt-5.4-mini");
  assert.equal(sharedRes.body.maskedKey, "sk-s****7766");

  // 4. POST /direct-chat works immediately using the shared key pool
  const chatRes = await httpJson(origin, "/api/exoskeleton/desktop/direct-chat", "POST", {
    message: "测试共享密钥直连对话",
  });
  assert.equal(chatRes.status, 200);
  assert.equal(chatRes.rawText.includes(secretKey), false);
  assert.equal(chatRes.body.ok, true);
  assert.equal(chatRes.body.reply, "共享密钥池直连回复成功。");
  assert.equal(capturedCalls.length, 1);
  assert.equal(capturedCalls[0].url, "https://gateway.lab.example/v1/chat/completions");
  assert.equal(capturedCalls[0].headers.authorization, `Bearer ${secretKey}`);
  assert.equal(capturedCalls[0].body.model, "gpt-5.4-mini");

  // 5. Explicit own direct-brain key takes precedence over shared pool; clearing falls back cleanly to shared pool
  const ownKey = "AIzaSyOwnDirectBrainKey00112233";
  const saveOwn = await httpJson(origin, "/api/exoskeleton/desktop/direct-brain", "POST", {
    apiKey: ownKey,
    provider: "gemini",
    model: "gemini-2.5-flash",
  });
  assert.equal(saveOwn.status, 200);
  assert.equal(saveOwn.rawText.includes(ownKey), false);
  assert.equal(saveOwn.body.configured, true);
  assert.equal(saveOwn.body.provider, "gemini");
  assert.equal(saveOwn.body.sharedFromApiObserver, undefined);

  const clearOwn = await httpJson(origin, "/api/exoskeleton/desktop/direct-brain", "POST", { action: "clear" });
  assert.equal(clearOwn.status, 200);
  assert.equal(clearOwn.rawText.includes(secretKey), false);
  assert.equal(clearOwn.body.configured, true);
  assert.equal(clearOwn.body.sharedFromApiObserver, true);
  assert.equal(clearOwn.body.sharedFromName, "实验室 OpenAI 代理");
  assert.equal(existsSync(join(exoHome, "desktop-brain.json")), false);
});
