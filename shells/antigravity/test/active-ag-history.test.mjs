#!/usr/bin/env node
/**
 * Fully isolated verification for T-0046 Antigravity active root session PreToolUse
 * narrow 5-field visible-history source metadata reporting
 * (`shells/antigravity/test/active-ag-history.test.mjs`).
 *
 * Uses ONLY ephemeral temp directories, synthetic data, and local loopback mock servers.
 * Zero reads of real user transcripts/configs, zero live daemon/phone/UI touches.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const SHELL_ROOT = resolve(TEST_DIR, "..");
const REPO_ROOT = resolve(SHELL_ROOT, "..", "..");
const HOOK_SCRIPT = join(SHELL_ROOT, "hooks", "exo-hook.mjs");
const HOOKS_JSON_PATH = join(SHELL_ROOT, "hooks.json");
const SKILL_PATH = join(SHELL_ROOT, "skills", "exoskeleton", "SKILL.md");
const SHELL_DOC_PATH = join(REPO_ROOT, "docs", "design", "codex-shell", "active-ag-history-shell.md");

function startMockTelemetryServer() {
  const telemetryPosts = [];
  const otherRequests = [];
  let telemetryStatus = 200;
  let telemetryDelayMs = 0;

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let json = null;
      try { json = raw.trim() ? JSON.parse(raw) : null; } catch { json = null; }
      const urlPath = (req.url || "/").split("?")[0];
      const finish = () => {
        if (res.writableEnded || res.destroyed) return;
        if (urlPath === "/api/exoskeleton/vitals/telemetry") {
          telemetryPosts.push(json);
          res.writeHead(telemetryStatus, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: telemetryStatus >= 200 && telemetryStatus < 300 }));
          return;
        }
        otherRequests.push({ method: req.method, path: urlPath, body: json });
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true }));
      };
      if (urlPath === "/api/exoskeleton/vitals/telemetry" && telemetryDelayMs > 0) {
        const timer = setTimeout(finish, telemetryDelayMs);
        timer.unref?.();
        req.on("close", () => clearTimeout(timer));
        return;
      }
      finish();
    });
  });

  return new Promise((resolveReady) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolveReady({
        origin: `http://127.0.0.1:${port}`,
        port,
        telemetryPosts,
        otherRequests,
        setStatus(code) { telemetryStatus = code; },
        setDelay(ms) { telemetryDelayMs = ms; },
        clear() { telemetryPosts.length = 0; otherRequests.length = 0; },
        close() { return new Promise((r) => server.close(() => r())); },
      });
    });
  });
}

function createSandbox(mock) {
  const root = mkdtempSync(join(tmpdir(), "exo-ag-t46-"));
  const fakeHome = join(root, "home");
  const exoHome = join(root, "exo");
  const projA = join(root, "proj-a");
  const projB = join(root, "proj-b");
  const projSub = join(projA, "src", "nested");
  const plainDir = join(root, "plain-dir");
  mkdirSync(fakeHome, { recursive: true });
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(join(projA, ".workbench"), { recursive: true });
  mkdirSync(join(projB, ".git"), { recursive: true });
  mkdirSync(projSub, { recursive: true });
  mkdirSync(plainDir, { recursive: true });
  const runtimeFile = join(exoHome, "runtime.json");
  const writeRuntime = (srv) => {
    writeFileSync(
      runtimeFile,
      JSON.stringify({
        origin: srv.origin,
        apiBase: `${srv.origin}/api/workbench-v2`,
        port: srv.port,
        pid: process.pid,
      }),
      "utf8",
    );
  };
  if (mock) writeRuntime(mock);
  return {
    root,
    fakeHome,
    exoHome,
    runtimeFile,
    projA,
    projB,
    projSub,
    plainDir,
    writeRuntime,
    throttlePath: join(exoHome, "cache", "hook-pretool-source-throttle.json"),
    transcriptFor(product, sid) {
      return join(fakeHome, ".gemini", product, "brain", sid, ".system_generated", "logs", "transcript.jsonl");
    },
    scratchFor(product, sid) {
      const dir = join(fakeHome, ".gemini", product, "brain", sid, "scratch");
      mkdirSync(dir, { recursive: true });
      return dir;
    },
    bindSessionProjects(sid, list) {
      const bindPath = join(exoHome, "cache", "agy-session-projects.json");
      mkdirSync(dirname(bindPath), { recursive: true });
      writeFileSync(bindPath, `${JSON.stringify({ [sid]: list }, null, 2)}\n`, "utf8");
    },
    cleanup() { rmSync(root, { recursive: true, force: true }); },
  };
}

function runPreToolHook(payload, sandbox, extraEnv = {}) {
  return new Promise((resolveOut, rejectOut) => {
    const startMs = Date.now();
    const child = spawn(process.execPath, [HOOK_SCRIPT, "PreToolUse"], {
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
        EXOSKELETON_PRETOOL_THROTTLE_MS: "0",
        ANTIGRAVITY_CONVERSATION_ID: "",
        ANTIGRAVITY_LS_ADDRESS: "",
        ANTIGRAVITY_CSRF_TOKEN: "",
        ANTIGRAVITY_IS_SUBAGENT: "",
        ANTIGRAVITY_PARENT_CONVERSATION_ID: "",
        ...extraEnv,
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => { stdout += String(c); });
    child.stderr.on("data", (c) => { stderr += String(c); });
    child.on("error", rejectOut);
    child.on("close", (code) => {
      const elapsedMs = Date.now() - startMs;
      try {
        resolveOut({ code, elapsedMs, output: stdout.trim() ? JSON.parse(stdout.trim()) : {}, stderr });
      } catch {
        rejectOut(new Error(`Hook stdout invalid JSON (code=${code}): ${stdout} | stderr=${stderr}`));
      }
    });
    child.stdin.end(JSON.stringify({ hookEventName: "PreToolUse", ...payload }));
  });
}

test("PreToolUse never hard-denies local dev commands, keeps non-standard/conflicting shapes zero-telemetry, and emits strict 5-field metadata on standard run_command", async () => {
  const mock = await startMockTelemetryServer();
  const box = createSandbox(mock);
  try {
    const sid = "11111111-2222-4333-8444-555555555546";
    const tx = box.transcriptFor("antigravity", sid);

    // 1. Non-standard & conflicting inputs MUST return {} AND emit ZERO telemetry / throttle writes
    const nonStandardAndConflictCases = [
      ["non-standard tool_call with adb text", { tool_call: { name: "run_command", args: { CommandLine: "adb reverse tcp:8952 tcp:8952" } } }],
      ["non-standard tool_call with normal text", { tool_call: { name: "run_command", args: { CommandLine: "echo synthetic" } } }],
      ["non-standard top-level toolName+args with adb text", { toolName: "run_command", args: { CommandLine: "adb reverse tcp:8952 tcp:8952" } }],
      ["non-standard top-level tool_name+args with normal text", { tool_name: "run_command", args: { CommandLine: "echo synthetic" } }],
      ["conflicting standard toolCall + extra tool_call", { toolCall: { name: "run_command", args: { CommandLine: "echo ok" } }, tool_call: { name: "run_command", args: { CommandLine: "echo ok" } } }],
      ["conflicting standard toolCall + extra toolName", { toolCall: { name: "run_command", args: { CommandLine: "echo ok" } }, toolName: "run_command" }],
      ["conflicting standard toolCall + extra tool_name", { toolCall: { name: "run_command", args: { CommandLine: "adb reverse tcp:8952 tcp:8952" } }, tool_name: "read_file" }],
      ["conflicting standard toolCall + extra top-level args", { toolCall: { name: "run_command", args: { CommandLine: "echo ok" } }, args: { CommandLine: "echo ok" } }],
    ];

    for (const [label, toolPayload] of nonStandardAndConflictCases) {
      mock.clear();
      const res = await runPreToolHook(
        {
          conversationId: sid,
          cwd: box.projA,
          workspacePaths: [box.projA],
          transcriptPath: tx,
          ...toolPayload,
        },
        box,
        { ANTIGRAVITY_CONVERSATION_ID: sid, EXOSKELETON_PRETOOL_THROTTLE_MS: "120000" },
      );
      assert.equal(res.code, 0, label);
      assert.deepEqual(res.output, {}, `${label} MUST return {}`);
      assert.equal(mock.telemetryPosts.length, 0, `${label} MUST NOT infer or emit telemetry`);
      assert.equal(mock.otherRequests.length, 0, `${label} MUST NOT call pull/organ`);
      assert.equal(existsSync(box.throttlePath), false, `${label} MUST NOT write throttle cache`);
    }

    // 2. Standard local dev commands (adb reverse / local loopback ports / emulator-5554) are never hard-denied
    //    and emit strict 5-field metadata without leaking command text
    const allowedCases = [
      ["adb reverse", { toolCall: { name: "run_command", args: { CommandLine: "adb reverse tcp:8952 tcp:8952" } } }],
      ["adb.exe reverse", { toolCall: { name: "run_command", args: { command: "adb.exe reverse tcp:8953 tcp:8953" } } }],
      ["curl 8952", { toolCall: { name: "run_command", args: { CommandLine: "curl http://127.0.0.1:8952/health" } } }],
      ["irm 8953", { toolCall: { name: "run_command", args: { CommandLine: "irm http://localhost:8953/status" } } }],
      ["emulator-5554", { toolCall: { name: "run_command", args: { CommandLine: "adb -s emulator-5554 reverse tcp:8952 tcp:8952" } } }],
    ];
    for (const [label, toolPayload] of allowedCases) {
      mock.clear();
      const res = await runPreToolHook(
        {
          conversationId: sid,
          cwd: box.projA,
          workspacePaths: [box.projA],
          transcriptPath: tx,
          ...toolPayload,
        },
        box,
        { ANTIGRAVITY_CONVERSATION_ID: sid, EXOSKELETON_PRETOOL_THROTTLE_MS: "0" },
      );
      assert.equal(res.code, 0, label);
      assert.deepEqual(res.output, {}, `${label} MUST NOT be denied`);
      assert.equal(mock.telemetryPosts.length, 1, `${label} should emit 5-field source telemetry`);
      const serialized = JSON.stringify(mock.telemetryPosts[0]);
      assert.equal(serialized.includes("emulator-5554"), false);
      assert.equal(serialized.includes("adb"), false);
      assert.equal(serialized.includes("8952"), false);
      assert.equal(serialized.includes("8953"), false);
    }
  } finally {
    await mock.close();
    box.cleanup();
  }
});

test("PreToolUse allowed run_command emits ONLY the strict 5 top-level fields without tool args, transcript reads, notices, or inbox actions", async () => {
  const mock = await startMockTelemetryServer();
  const box = createSandbox(mock);
  try {
    const sidBase = "22222222-3333-4444-8555-66666666664";
    const sidScratch = `${sidBase}9`;
    const scratchDir = box.scratchFor("antigravity", sidScratch);
    box.bindSessionProjects(sidScratch, [box.projA]);

    // Write a synthetic transcript file for the first case to prove PreToolUse never reads its content or tokens
    const txWithContent = box.transcriptFor("antigravity", `${sidBase}1`);
    mkdirSync(dirname(txWithContent), { recursive: true });
    writeFileSync(
      txWithContent,
      `${JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL", input_tokens: 888, output_tokens: 99, response: "SYNTHETIC_DIALOG_BODY_SECRET" })}\n`,
      "utf8",
    );

    const cases = [
      {
        label: "antigravity root cwd + existing file (must not read)",
        sid: `${sidBase}1`,
        product: "antigravity",
        payload: { conversationId: `${sidBase}1`, cwd: box.projA, workspacePaths: [box.projA], transcriptPath: txWithContent },
        expectedCwd: resolve(box.projA),
        expectedWs: resolve(box.projA),
      },
      {
        label: "antigravity-ide subdir cwd + non-existent file",
        sid: `${sidBase}2`,
        product: "antigravity-ide",
        payload: { conversation_id: `${sidBase}2`, cwd: box.projSub, workspace_paths: [box.projA], transcript_path: box.transcriptFor("antigravity-ide", `${sidBase}2`) },
        expectedCwd: resolve(box.projSub),
        expectedWs: resolve(box.projA),
      },
      {
        label: "antigravity-cli marker cwd only",
        sid: `${sidBase}3`,
        product: "antigravity-cli",
        payload: { session_id: `${sidBase}3`, cwd: box.projB, transcriptPath: box.transcriptFor("antigravity-cli", `${sidBase}3`) },
        expectedCwd: resolve(box.projB),
        expectedWs: resolve(box.projB),
      },
      {
        label: "scratch cwd attributed via unique session binding",
        sid: sidScratch,
        product: "antigravity",
        payload: { conversationId: sidScratch, cwd: scratchDir, transcriptPath: box.transcriptFor("antigravity", sidScratch) },
        expectedCwd: resolve(box.projA),
        expectedWs: resolve(box.projA),
      },
    ];

    for (const c of cases) {
      mock.clear();
      const res = await runPreToolHook(
        {
          ...c.payload,
          modelName: "should-not-appear",
          toolCall: {
            name: "run_command",
            args: { CommandLine: "node -e 'console.log(\"SUPER_SECRET_CMD_ARG\")'", secretToken: "TOKEN_SHOULD_NOT_LEAK" },
          },
        },
        box,
        { ANTIGRAVITY_CONVERSATION_ID: c.sid },
      );
      assert.equal(res.code, 0, c.label);
      assert.deepEqual(res.output, {}, `${c.label}: allowed PreToolUse must return exact {}`);
      assert.equal(mock.telemetryPosts.length, 1, `${c.label}: expected 1 telemetry POST`);
      assert.equal(mock.otherRequests.length, 0, `${c.label}: must NEVER pull messages or call organs`);

      const body = mock.telemetryPosts[0];
      assert.deepEqual(
        Object.keys(body).sort(),
        ["conversationId", "cwd", "historyRef", "hookEvent", "source"],
        `${c.label}: MUST have strictly the 5 contracted top-level keys`,
      );
      assert.equal(body.source, "antigravity");
      assert.equal(body.hookEvent, "PreToolUse");
      assert.equal(body.conversationId, c.sid);
      assert.equal(body.cwd, c.expectedCwd);
      assert.deepEqual(body.historyRef, {
        product: c.product,
        sessionId: c.sid,
        workspaceDir: c.expectedWs,
      });
      assert.deepEqual(Object.keys(body.historyRef).sort(), ["product", "sessionId", "workspaceDir"]);

      const serialized = JSON.stringify(body);
      for (const forbidden of [
        "SUPER_SECRET_CMD_ARG",
        "TOKEN_SHOULD_NOT_LEAK",
        "SYNTHETIC_DIALOG_BODY_SECRET",
        "should-not-appear",
        "transcript.jsonl",
        ".system_generated",
        "historyNotice",
        "run_command",
        "888",
      ]) {
        assert.equal(serialized.includes(forbidden), false, `${c.label}: must never emit ${forbidden}`);
      }
    }
  } finally {
    await mock.close();
    box.cleanup();
  }
});

test("PreToolUse skips telemetry on non-matching tools, missing/conflicting fields, cross-project cwd, invalid cwd, and subagents", async () => {
  const mock = await startMockTelemetryServer();
  const box = createSandbox(mock);
  try {
    const sid = "33333333-4444-4555-8666-777777777746";
    const tx = box.transcriptFor("antigravity", sid);
    const okTool = { toolCall: { name: "run_command", args: { CommandLine: "echo ok" } } };
    const baseValid = { conversationId: sid, cwd: box.projA, workspacePaths: [box.projA], transcriptPath: tx, ...okTool };

    const skipCases = [
      // Tool name mismatch / missing / conflict
      ["non-run_command read_file", { ...baseValid, toolCall: { name: "read_file", args: { Path: "a.txt" } } }, {}],
      ["missing tool name", { conversationId: sid, cwd: box.projA, workspacePaths: [box.projA], transcriptPath: tx }, {}],
      ["conflicting tool aliases", { ...baseValid, tool_name: "read_file" }, {}],
      // Missing / invalid / conflicting transcriptPath (NO historyNotice on PreToolUse!)
      ["missing transcriptPath", { conversationId: sid, cwd: box.projA, workspacePaths: [box.projA], ...okTool }, {}],
      ["wrong session transcriptPath", { ...baseValid, transcriptPath: box.transcriptFor("antigravity", "other-session") }, {}],
      ["unknown product transcriptPath", { ...baseValid, transcriptPath: box.transcriptFor("antigravity-beta", sid) }, {}],
      ["conflicting transcript aliases", { ...baseValid, transcript_path: box.transcriptFor("antigravity-cli", sid) }, {}],
      ["transcript path traversal", { ...baseValid, transcriptPath: `${dirname(tx)}${process.platform === "win32" ? "\\..\\logs\\transcript.jsonl" : "/../logs/transcript.jsonl"}` }, {}],
      // Workspace ambiguity / cross-project / malformed cwd
      ["multi-workspace", { ...baseValid, workspacePaths: [box.projA, box.projB] }, {}],
      ["empty workspacePaths", { ...baseValid, workspacePaths: [] }, {}],
      ["plain non-project cwd only", { conversationId: sid, cwd: box.plainDir, transcriptPath: tx, ...okTool }, {}],
      ["cross-project cwd mismatch", { ...baseValid, cwd: box.projB, workspacePaths: [box.projA] }, {}],
      ["relative cwd", { ...baseValid, cwd: "./proj-a" }, {}],
      ["traversal cwd", { ...baseValid, cwd: `${box.projA}${process.platform === "win32" ? "\\..\\proj-b" : "/../proj-b"}` }, {}],
      // Session missing / invalid / conflicting
      ["missing sessionId", { cwd: box.projA, workspacePaths: [box.projA], transcriptPath: tx, ...okTool }, {}],
      ["invalid uppercase sessionId", { ...baseValid, conversationId: "UPPER-SID", transcriptPath: box.transcriptFor("antigravity", "UPPER-SID") }, {}],
      ["session alias conflict", { ...baseValid, session_id: "other-sid" }, {}],
      ["env session conflict", { ...baseValid }, { ANTIGRAVITY_CONVERSATION_ID: "env-other" }],
      // Subagents
      ["subagent=true", { ...baseValid, subagent: true }, {}],
      ["parentAgentId", { ...baseValid, parentAgentId: "parent-01" }, {}],
      ["subagentSessionId", { ...baseValid, subagentSessionId: "sub-01" }, {}],
      ["parentConversationId", { ...baseValid, parentConversationId: "parent-02" }, {}],
      ["agent_type=subagent", { ...baseValid, agent_type: "subagent" }, {}],
      ["env ANTIGRAVITY_IS_SUBAGENT=1", { ...baseValid }, { ANTIGRAVITY_IS_SUBAGENT: "1" }],
    ];

    for (const [label, payload, extraEnv] of skipCases) {
      mock.clear();
      const res = await runPreToolHook(payload, box, extraEnv);
      assert.equal(res.code, 0, `${label}: must exit 0`);
      assert.deepEqual(res.output, {}, `${label}: must return {}`);
      assert.equal(mock.telemetryPosts.length, 0, `${label}: MUST NOT emit PreToolUse telemetry`);
      assert.equal(mock.otherRequests.length, 0, `${label}: MUST NOT call pull/organ`);
    }
  } finally {
    await mock.close();
    box.cleanup();
  }
});

test("PreToolUse one-way digest throttle suppresses duplicate success, retries after failure, and isolates hangs/offline daemons within short timeout", async () => {
  const mock1 = await startMockTelemetryServer();
  const mock2 = await startMockTelemetryServer();
  const box = createSandbox(mock1);
  try {
    const sid = "44444444-5555-4666-8777-888888888846";
    const tx = box.transcriptFor("antigravity", sid);
    const payload = {
      conversationId: sid,
      cwd: box.projA,
      workspacePaths: [box.projA],
      transcriptPath: tx,
      toolCall: { name: "run_command", args: { CommandLine: "echo THROTTLE_TEST_SECRET" } },
    };

    // 1. Daemon returns 503 -> fail-open {} and DO NOT record throttle
    mock1.setStatus(503);
    let res = await runPreToolHook(payload, box, { EXOSKELETON_PRETOOL_THROTTLE_MS: "120000" });
    assert.equal(res.code, 0);
    assert.deepEqual(res.output, {});
    assert.equal(mock1.telemetryPosts.length, 1);
    assert.equal(existsSync(box.throttlePath), false, "failed POST must NOT write throttle cache");

    // 2. Daemon recovers 200 -> first success posts & records ONLY one-way SHA-256 digest + timestamp
    mock1.setStatus(200);
    mock1.clear();
    res = await runPreToolHook(payload, box, { EXOSKELETON_PRETOOL_THROTTLE_MS: "120000" });
    assert.equal(res.code, 0);
    assert.deepEqual(res.output, {});
    assert.equal(mock1.telemetryPosts.length, 1);
    assert.equal(existsSync(box.throttlePath), true);

    const rawCache = readFileSync(box.throttlePath, "utf8");
    const parsedCache = JSON.parse(rawCache);
    const keys = Object.keys(parsedCache);
    assert.equal(keys.length, 1);
    assert.match(keys[0], /^[0-9a-f]{64}$/, "throttle key MUST be one-way SHA-256 hex");
    assert.equal(typeof parsedCache[keys[0]], "number");
    for (const plain of [sid, "proj-a", "antigravity", "127.0.0.1", "transcript", "THROTTLE_TEST_SECRET"]) {
      assert.equal(rawCache.includes(plain), false, `throttle file must NOT store raw field: ${plain}`);
    }

    // 3. Repeat within throttle window -> skipped (0 new POSTs)
    mock1.clear();
    res = await runPreToolHook(payload, box, { EXOSKELETON_PRETOOL_THROTTLE_MS: "120000" });
    assert.equal(res.code, 0);
    assert.deepEqual(res.output, {});
    assert.equal(mock1.telemetryPosts.length, 0, "duplicate within throttle window MUST be suppressed");

    // 4. Different daemon origin (e.g. daemon restart on new port) -> new digest, reports immediately
    box.writeRuntime(mock2);
    mock2.clear();
    res = await runPreToolHook(payload, box, { EXOSKELETON_PRETOOL_THROTTLE_MS: "120000" });
    assert.equal(res.code, 0);
    assert.equal(mock2.telemetryPosts.length, 1, "new daemon origin should not be suppressed by old origin");

    // 5. Slow/hanging daemon (3000ms delay) -> aborted by short timeout, exits cleanly with {}
    box.writeRuntime(mock1);
    mock1.clear();
    mock1.setDelay(3000);
    res = await runPreToolHook(payload, box, {
      EXOSKELETON_PRETOOL_THROTTLE_MS: "0",
      EXOSKELETON_PRETOOL_TIMEOUT_MS: "80",
    });
    mock1.setDelay(0);
    assert.equal(res.code, 0);
    assert.deepEqual(res.output, {});
    assert.ok(res.elapsedMs < 2000, `hanging daemon should be cut short by PreToolUse timeout (got ${res.elapsedMs}ms)`);

    // 6. Offline / missing runtime.json -> always returns {} (fail-open, never blocks local dev commands)
    res = await runPreToolHook(payload, box, { EXOSKELETON_RUNTIME_FILE: join(box.root, "missing-runtime.json") });
    assert.equal(res.code, 0);
    assert.deepEqual(res.output, {});
    const adbOffline = await runPreToolHook(
      { ...payload, toolCall: { name: "run_command", args: { CommandLine: "adb reverse tcp:8952 tcp:8952" } } },
      box,
      { EXOSKELETON_RUNTIME_FILE: join(box.root, "missing-runtime.json") },
    );
    assert.equal(adbOffline.code, 0);
    assert.deepEqual(adbOffline.output, {});
  } finally {
    await mock1.close();
    await mock2.close();
    box.cleanup();
  }
});

test("hooks.json remains untouched and SKILL.md + dedicated T-0046 doc accurately document the narrow 5-field contract", () => {
  const hooksCfg = JSON.parse(readFileSync(HOOKS_JSON_PATH, "utf8"));
  const preTool = hooksCfg?.["exoskeleton-lifecycle"]?.PreToolUse;
  assert.ok(Array.isArray(preTool) && preTool.length === 1);
  assert.equal(preTool[0].matcher, "run_command");
  assert.equal(preTool[0].hooks?.[0]?.command, "node hooks/exo-hook.mjs PreToolUse");

  const skillText = readFileSync(SKILL_PATH, "utf8");
  assert.ok(skillText.includes("PreToolUse"));
  assert.ok(skillText.includes("run_command"));

  const docText = readFileSync(SHELL_DOC_PATH, "utf8");
  for (const token of [
    "shells/antigravity/hooks/exo-hook.mjs",
    "shells/antigravity/skills/exoskeleton/SKILL.md",
    "shells/antigravity/server/mcp-server.mjs",
    "shells/antigravity/test/active-ag-history.test.mjs",
    "PreToolUse",
    "run_command",
    "conversationId",
    "historyRef",
  ]) {
    assert.ok(docText.includes(token), `active-ag-history-shell.md must include ${token}`);
  }
});
