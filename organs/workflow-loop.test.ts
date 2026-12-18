import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { startExoskeletonDaemon } from "../daemon/server.mjs";

const REPO_ROOT = resolve(process.cwd());
const TEMPLATE_BRIDGE_URL = pathToFileURL(join(REPO_ROOT, "shells", "examples", "borrow-bridge-template.mjs")).href;
const ACOUSTIC_WORKFLOW_PATH = join(REPO_ROOT, "shells", "examples", "workflows", "acoustic-tuning-loop.json");

const tempDirs: string[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];
const liveChildren: ChildProcess[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

/** Spawn a REAL separate Node process hosting a borrow bridge built on `borrow-bridge-template.mjs`. */
async function spawnRealAudioBridge(opts: {
  scriptDir: string;
  name: string;
  hostId: string;
  hostName: string;
  capabilityId: string;
  runtimeFilePath: string;
  mode: "measure" | "apply";
}): Promise<ChildProcess> {
  const scriptPath = join(opts.scriptDir, `${opts.name}.mjs`);
  const scriptSource = `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startBorrowBridge } from ${JSON.stringify(TEMPLATE_BRIDGE_URL)};

const mode = ${JSON.stringify(opts.mode)};
function parseProfileMetrics(text) {
  const devMatch = /PeakDeviationDb=([0-9.]+)/.exec(text);
  const boomMatch = /Boom60HzDb=([+-]?[0-9.]+)/.exec(text);
  return {
    peakDeviationDb: devMatch ? Number(devMatch[1]) : 9.2,
    boom60HzDb: boomMatch ? Number(boomMatch[1]) : 8.5,
  };
}

const bridge = await startBorrowBridge({
  hostId: ${JSON.stringify(opts.hostId)},
  hostName: ${JSON.stringify(opts.hostName)},
  capabilityId: ${JSON.stringify(opts.capabilityId)},
  runtimeFilePath: ${JSON.stringify(opts.runtimeFilePath)},
  registerSignalHandlers: true,
  handler: ({ action, args }) => {
    const eqFile = join(String(args.workspaceDir || ""), "eq-profile.txt");
    if (mode === "measure") {
      const content = existsSync(eqFile) ? readFileSync(eqFile, "utf8") : "";
      const metrics = parseProfileMetrics(content);
      return { ok: true, reply: \`测频完成：峰谷偏差 \${metrics.peakDeviationDb} dB\`, metrics, data: { action, metrics } };
    }
    if (typeof args.eqContent === "string") {
      writeFileSync(eqFile, args.eqContent, "utf8");
    }
    const after = existsSync(eqFile) ? readFileSync(eqFile, "utf8") : "";
    const metrics = parseProfileMetrics(after);
    return {
      ok: true,
      reply: \`已写入第 \${args.round || 0} 轮 EQ 配置并复测（峰谷 \${metrics.peakDeviationDb} dB）\`,
      metrics,
      data: { action, eqFile, bytes: Buffer.byteLength(after, "utf8"), metrics },
    };
  },
});
console.log(JSON.stringify({ ready: true, hostId: bridge.hostId, port: bridge.port, capabilityId: bridge.capabilityId }));
`;
  writeFileSync(scriptPath, scriptSource, "utf8");

  const child = spawn(process.execPath, [scriptPath], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  liveChildren.push(child);

  await new Promise<void>((resolveReady, rejectReady) => {
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      rejectReady(new Error(`Bridge ${opts.name} startup timeout. stdout=${stdout} stderr=${stderr}`));
    }, 8000);
    child.stdout?.on("data", (chunk) => {
      stdout += String(chunk);
      if (stdout.includes('"ready":true')) {
        clearTimeout(timer);
        resolveReady();
      }
    });
    child.stderr?.on("data", (chunk) => { stderr += String(chunk); });
    child.once("exit", (code) => {
      clearTimeout(timer);
      rejectReady(new Error(`Bridge ${opts.name} exited early (code=${code}): ${stderr}`));
    });
  });
  return child;
}

async function killChildSafe(child: ChildProcess) {
  if (child.exitCode !== null || child.killed) return;
  try { child.kill("SIGTERM"); } catch { /* ignore */ }
  await new Promise<void>((done) => {
    const t = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch { /* ignore */ }
      done();
    }, 1500);
    child.once("exit", () => { clearTimeout(t); done(); });
  });
}

afterEach(async () => {
  while (liveChildren.length > 0) {
    const c = liveChildren.pop();
    if (c) await killChildSafe(c);
  }
  while (liveDaemons.length > 0) {
    const d = liveDaemons.pop();
    if (d) await d.close().catch(() => {});
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
  }
});

describe("Organ C: Generic workflow-loop black-box E2E (real daemon + real out-of-process borrow bridges)", () => {
  it("runs a real 3-round acoustic tuning loop with out-of-process borrow bridges, mobile Human Gate, byte-exact Round-1 rollback, and positive-only Cortex archival", async () => {
    const root = makeTempDir("exo-workflow-e2e-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "workspace");
    const bridgesDir = join(root, "bridges");
    mkdirSync(wsDir, { recursive: true });
    mkdirSync(bridgesDir, { recursive: true });

    // Initial baseline EQ config file (intentionally using CRLF to verify byte-exact restoration)
    const eqPath = join(wsDir, "eq-profile.txt");
    const V0_BASELINE = "# Room EQ Baseline V0\r\nPreamp: 0.0 dB\r\nPeakDeviationDb=9.2\r\nBoom60HzDb=+8.5\r\n";
    const V1_GOOD = "# Room EQ Round 1 (Good Clean Base)\r\nPreamp: -2.0 dB\r\nFilter 1: ON PK Fc 60 Hz Gain -5.0 dB Q 3.2\r\nPeakDeviationDb=3.4\r\nBoom60HzDb=+2.8\r\n";
    const V2_BAD_DISTORTED = "# BAD_DISTORTION_V2_DO_NOT_ARCHIVE\r\nPreamp: +6.0 dB\r\nFilter 1: ON PK Fc 60 Hz Gain +9.5 dB Q 1.0\r\nPeakDeviationDb=14.8\r\nBoom60HzDb=+15.2\r\n";
    const V3_FINAL_SWEET = "# Room EQ Round 3 (Final Converged)\r\nPreamp: -2.5 dB\r\nFilter 1: ON PK Fc 60 Hz Gain -6.8 dB Q 3.6\r\nFilter 2: ON PK Fc 125 Hz Gain -2.2 dB Q 2.4\r\nPeakDeviationDb=1.4\r\nBoom60HzDb=+0.6\r\n";
    writeFileSync(eqPath, V0_BASELINE, "utf8");

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
    });
    liveDaemons.push(daemon);

    const canonPath = join(exoHome, "cortex", "canon", "identity.md");
    const canonHashBefore = sha256File(canonPath);

    // Verify hot-pluggable organ registration & zero top-level MCP tool bloat (still strictly 4 tools)
    const parts = (await (await fetch(`${daemon.apiBase}/parts`)).json()) as Array<{ id: string }>;
    expect(parts.some((p) => p.id === "workflow-loop")).toBe(true);
    const mcpTools = (await postJson(`${daemon.origin}/api/exoskeleton/mcp`, {
      jsonrpc: "2.0", id: 1, method: "tools/list", params: {},
    })).data as { result: { tools: Array<{ name: string }> } };
    expect(mcpTools.result.tools.map((t) => t.name)).toEqual(["exo_memory", "exo_exec", "exo_bus", "exo_organ"]);

    // Spawn 2 REAL independent bridge processes using borrow-bridge-template.mjs
    await spawnRealAudioBridge({
      scriptDir: bridgesDir, name: "measure-bridge", hostId: "local-audio-meter",
      hostName: "本地测频仪薄桥", capabilityId: "audio.measure_room",
      runtimeFilePath: daemon.runtimeFilePath, mode: "measure",
    });
    await spawnRealAudioBridge({
      scriptDir: bridgesDir, name: "apply-bridge", hostId: "local-eq-writer",
      hostName: "本地 EQ 配置薄桥", capabilityId: "audio.apply_eq",
      runtimeFilePath: daemon.runtimeFilePath, mode: "apply",
    });

    const callWorkflow = async (action: string, args: Record<string, unknown> = {}) => {
      const r = await postJson(`${daemon.origin}/api/exoskeleton/organ/call`, {
        organId: "workflow-loop", action, args,
      });
      return (r.data.data ?? r.data) as Record<string, unknown>;
    };

    // 1. Load public example JSON template, define it (Git-tracked under cortex/workflows/) and start Round 0 baseline
    const publicTemplate = JSON.parse(readFileSync(ACOUSTIC_WORKFLOW_PATH, "utf8")) as Record<string, unknown>;
    const defRes = await callWorkflow("define", { definition: publicTemplate });
    expect(defRes.ok).toBe(true);
    expect(defRes.filePath).toBe("cortex/workflows/acoustic-tuning-loop.json");
    expect(existsSync(join(exoHome, "cortex", "workflows", "acoustic-tuning-loop.json"))).toBe(true);

    const listDefs = await callWorkflow("list_definitions");
    expect(listDefs.ok).toBe(true);
    expect(listDefs.count).toBe(1);

    const startRes = await callWorkflow("start", { workflowId: "acoustic-tuning-loop", goal: "消除 60Hz 轰头并把峰谷偏差收敛到 2 dB 以内" });
    expect(startRes.ok).toBe(true);
    const runId = String((startRes.run as { runId: string }).runId);
    expect(existsSync(join(exoHome, "tape", "workflows", `${runId}.json`))).toBe(true);

    // 2. Round 1: real cross-process bus/borrow calls measure + apply_eq -> writes V1 -> open Human Gate -> visible on mobile/status
    const r1 = await callWorkflow("run_round", {
      runId,
      summary: "第 1 轮削减 60Hz 共振 -5.0 dB，峰谷偏差降至 3.4 dB",
      stepArgs: { apply_eq: { eqContent: V1_GOOD } },
    });
    expect(r1.ok).toBe(true);
    expect(r1.round).toBe(1);
    expect(readFileSync(eqPath, "utf8")).toBe(V1_GOOD);
    const r1Hash = sha256File(eqPath);
    const r1Rec = r1.roundRecord as { metrics: { peakDeviationDb: number }; borrowResults: Array<{ capability: string; ok: boolean }> };
    expect(r1Rec.metrics.peakDeviationDb).toBe(3.4);
    expect(r1Rec.borrowResults.map((b) => b.capability)).toEqual(["audio.measure_room", "audio.apply_eq"]);
    expect(r1Rec.borrowResults.every((b) => b.ok)).toBe(true);

    const gate1 = await callWorkflow("request_human_gate", { runId, summary: "第 1 轮已收敛至 3.4 dB，请皇帝位试听拍板" });
    expect(gate1.ok).toBe(true);
    expect(gate1.status).toBe("waiting_human");
    const q1Id = String((gate1.pendingGate as { questionId: string; queuedInKernel: boolean }).questionId);
    expect((gate1.pendingGate as { queuedInKernel: boolean }).queuedInKernel).toBe(true);

    // Verify ShellMind / desktop unified mobile status queue immediately surfaces this workflow gate card
    const mobileBeforeFb = (await (await fetch(`${daemon.origin}/api/exoskeleton/mobile/status`)).json()) as {
      questions: Array<{ questionId: string; question: string; options: string[] }>;
    };
    const surfaced = mobileBeforeFb.questions.find((q) => q.questionId === q1Id);
    expect(surfaced).toBeTruthy();
    expect(surfaced?.question).toContain("房间或耳机音场与 EQ 循环调校");
    expect(surfaced?.options).toContain("满意结束");

    // Human replies: "60Hz 还有点轰头，继续调"
    const fb1 = await callWorkflow("submit_human_feedback", {
      runId, decision: "continue", feedback: "60Hz 还有点轰头，继续调", actor: "human:shellmind",
    });
    expect(fb1.ok).toBe(true);
    expect(fb1.status).toBe("running");

    // Pending question is cleanly resolved from mobile queue
    const mobileAfterFb = (await (await fetch(`${daemon.origin}/api/exoskeleton/mobile/status`)).json()) as {
      questions: Array<{ questionId: string }>;
    };
    expect(mobileAfterFb.questions.some((q) => q.questionId === q1Id)).toBe(false);

    // 3. Round 2: intentionally tune badly to V2_BAD_DISTORTED -> Human requests rollback to Round 1
    const r2 = await callWorkflow("run_round", {
      runId,
      summary: "第 2 轮误调 60Hz 增益过高导致严重轰头",
      stepArgs: { apply_eq: { eqContent: V2_BAD_DISTORTED } },
      requestHumanGate: true,
    });
    expect(r2.ok).toBe(true);
    expect(r2.round).toBe(2);
    expect(r2.status).toBe("waiting_human");
    expect(readFileSync(eqPath, "utf8")).toBe(V2_BAD_DISTORTED);

    const fb2 = await callWorkflow("submit_human_feedback", {
      runId,
      decision: "rollback",
      rollbackToRound: 1,
      feedback: "第 2 轮调歪太轰头，立即退回第 1 轮好听版本",
      actor: "human:shellmind",
    });
    expect(fb2.ok).toBe(true);
    expect(fb2.status).toBe("rolled_back");
    // Byte-exact 100% disk restoration check
    expect(readFileSync(eqPath, "utf8")).toBe(V1_GOOD);
    expect(sha256File(eqPath)).toBe(r1Hash);

    // 4. Round 3: fine-tune from clean Round-1 state to V3 -> Human approves ("满意结束") -> conclude to Cortex
    const r3 = await callWorkflow("run_round", {
      runId,
      summary: "基于第 1 轮温和加深 60Hz 至 -6.8 dB 并修平 125Hz，峰谷偏差降至 1.4 dB",
      stepArgs: { apply_eq: { eqContent: V3_FINAL_SWEET } },
      requestHumanGate: true,
    });
    expect(r3.ok).toBe(true);
    expect(r3.round).toBe(3);
    expect(r3.bestRound).toBe(3);
    expect(readFileSync(eqPath, "utf8")).toBe(V3_FINAL_SWEET);

    const fb3 = await callWorkflow("submit_human_feedback", {
      runId, choice: "满意结束", feedback: "人声通透、低频干净收紧，定稿保存", actor: "human:shellmind",
    });
    expect(fb3.ok).toBe(true);
    expect(fb3.decision).toBe("approve_finish");
    expect(fb3.status).toBe("completed");

    const concludeRes = await callWorkflow("conclude", {
      runId,
      title: "客厅监听音场最终 EQ 定稿",
      conclusion: "60Hz 衰减 -6.8 dB（Q=3.6）叠加 125Hz 衰减 -2.2 dB（Q=2.4），峰谷偏差稳定在 1.4 dB，低频清晰紧致。",
      bestParams: { preampDb: -2.5, filters: [{ fcHz: 60, gainDb: -6.8, q: 3.6 }, { fcHz: 125, gainDb: -2.2, q: 2.4 }] },
    });
    expect(concludeRes.ok).toBe(true);
    expect(concludeRes.memoryPath).toBe("cortex/domains/acoustics.md");

    const acousticsMdPath = join(exoHome, "cortex", "domains", "acoustics.md");
    expect(existsSync(acousticsMdPath)).toBe(true);
    const acousticsMd = readFileSync(acousticsMdPath, "utf8");
    expect(acousticsMd).toContain("客厅监听音场最终 EQ 定稿");
    expect(acousticsMd).toContain("-6.8");
    // Bad discarded round noise must NEVER pollute domain memory or canon/
    expect(acousticsMd).not.toContain("BAD_DISTORTION_V2");
    expect(sha256File(canonPath)).toBe(canonHashBefore);

    // Cortex search immediately hits the concluded positive memory
    const searchRes = await postJson(`${daemon.origin}/api/exoskeleton/memory/search`, {
      query: "客厅监听音场 60Hz -6.8",
      domain: "acoustics",
    });
    expect(searchRes.status).toBe(200);
    expect(searchRes.data.abstained).toBe(false);
    expect((searchRes.data.hits as Array<{ path: string }>).some((h) => h.path === "cortex/domains/acoustics.md")).toBe(true);
  }, 30_000);

  it("enforces Global Emergency Stop (<1s halt & resume), workspace path-traversal guard, and maxRounds hard cap", async () => {
    const root = makeTempDir("exo-workflow-safety-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "workspace");
    mkdirSync(wsDir, { recursive: true });
    const outsideFile = join(root, "outside-secret.txt");
    writeFileSync(outsideFile, "DO_NOT_TOUCH\n", "utf8");
    writeFileSync(join(wsDir, "params.json"), '{"gain":0}\n', "utf8");

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
    });
    liveDaemons.push(daemon);

    const callWorkflow = async (action: string, args: Record<string, unknown> = {}) => {
      const r = await postJson(`${daemon.origin}/api/exoskeleton/organ/call`, {
        organId: "workflow-loop", action, args,
      });
      return r.data as Record<string, unknown>;
    };

    // 1. Path traversal guard on define / start / run_round
    const badDef = await callWorkflow("define", {
      id: "escape-attempt",
      title: "越界测试",
      targetFiles: ["../outside-secret.txt"],
      steps: [{ id: "s1", kind: "analyze", title: "测试" }],
    });
    expect(badDef.ok).toBe(false);
    expect(badDef.blocked).toBe(true);

    // Valid definition with maxRounds: 2
    const okDef = await callWorkflow("define", {
      id: "safe-loop",
      title: "安全限轮实验",
      domain: "lab",
      maxRounds: 2,
      targetFiles: ["params.json"],
      steps: [{ id: "analyze", kind: "analyze", title: "评估参数" }],
    });
    expect(okDef.ok).toBe(true);

    const badStart = await callWorkflow("start", { workflowId: "safe-loop", targetFiles: ["../outside-secret.txt"] });
    expect(badStart.ok).toBe(false);
    expect(badStart.blocked).toBe(true);
    expect(badStart.reason).toBe("path_outside_workspace");

    const badAbsStart = await callWorkflow("start", { workflowId: "safe-loop", targetFiles: [outsideFile] });
    expect(badAbsStart.ok).toBe(false);
    expect(badAbsStart.blocked).toBe(true);

    // 2. Global Emergency Stop blocks run_round immediately and halts active runs; resume restores execution
    const st = await callWorkflow("start", { workflowId: "safe-loop" });
    expect(st.ok).toBe(true);
    const runId = String(((st.data as { run: { runId: string } }).run).runId);

    const t0 = performance.now();
    const stopRes = await postJson(`${daemon.origin}/api/exoskeleton/safety/stop`, { reason: "工作流急停实测", actor: "human" });
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(stopRes.data.halted).toBe(true);

    // Active run transitioned to halted via abortHook, and read-only status/list still work
    const roStatus = await callWorkflow("status", { runId });
    expect(roStatus.ok).toBe(true);
    expect(((roStatus.data as { run: { status: string } }).run).status).toBe("halted");

    // Non-readonly run_round is immediately blocked during emergency stop
    const blockedRound = await callWorkflow("run_round", { runId, metrics: { loss: 0.5 } });
    expect(blockedRound.ok).toBe(false);
    expect(blockedRound.blocked).toBe(true);
    expect(blockedRound.reason).toBe("emergency_stop");

    // Resume lifts emergency stop -> explicit resume or new run succeeds cleanly
    const resumeRes = await postJson(`${daemon.origin}/api/exoskeleton/safety/resume`, { actor: "human" });
    expect(resumeRes.data.halted).toBe(false);

    const r1 = await callWorkflow("run_round", { runId, resume: true, metrics: { loss: 0.4 }, summary: "恢复后第 1 轮" });
    expect(r1.ok).toBe(true);
    writeFileSync(join(wsDir, "params.json"), '{"gain":999}\n', "utf8");
    const r2 = await callWorkflow("run_round", { runId, metrics: { loss: 0.2 }, summary: "第 2 轮" });
    expect(r2.ok).toBe(true);

    // 3. Hard maxRounds (2) cap prevents round 3 runaway
    const r3 = await callWorkflow("run_round", { runId, metrics: { loss: 0.1 }, summary: "超限第 3 轮" });
    expect(r3.ok).toBe(false);
    expect(r3.blocked).toBe(true);
    expect(r3.reason).toBe("max_rounds_reached");

    // 4. Explicit rollback action to Round 0 baseline + list_runs + overview status
    const rb0 = await callWorkflow("rollback", { runId, toRound: 0, reason: "测试显式回滚至基线" });
    expect(rb0.ok).toBe(true);
    expect(readFileSync(join(wsDir, "params.json"), "utf8")).toBe('{"gain":0}\n');

    const runsList = await callWorkflow("list_runs", { workflowId: "safe-loop" });
    expect(runsList.ok).toBe(true);
    expect(((runsList.data as { count: number }).count)).toBe(1);

    const overview = await callWorkflow("status");
    expect(overview.ok).toBe(true);
    expect(((overview.data as { definitionCount: number; runCount: number }).definitionCount)).toBeGreaterThanOrEqual(1);
    expect(((overview.data as { definitionCount: number; runCount: number }).runCount)).toBeGreaterThanOrEqual(1);

    // Outside file remains 100% untouched
    expect(readFileSync(outsideFile, "utf8")).toBe("DO_NOT_TOUCH\n");
  }, 25_000);
});
