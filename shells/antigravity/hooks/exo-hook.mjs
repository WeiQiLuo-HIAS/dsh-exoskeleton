#!/usr/bin/env node
/**
 * Antigravity L1 lifecycle hook runner for Exoskeleton (`shells/antigravity/hooks/exo-hook.mjs`).
 *
 * Pure Node ESM, zero external dependencies, strict protojson camelCase output,
 * fast (< 150ms) and fail-open on every error.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

const STDIN_TIMEOUT_MS = 120;
const TELEMETRY_TIMEOUT_MS = Math.min(500, Math.max(120, Number(process.env.EXOSKELETON_HOOK_TIMEOUT_MS) || 280));
const MAX_WORLD_MAP_CHARS = 1520;
const TRANSCRIPT_TAIL_BYTES = 128 * 1024;
const ADB_REVERSE_RE = /\badb(?:\.exe)?\b[^|;&\n]*\breverse\b/i;
const DIRECT_INTERNAL_PORT_RE =
  /(?:curl|wget|invoke-restmethod|invoke-webrequest|iwr|irm)\b[^|;&\n]*(?:127\.0\.0\.1|localhost|192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[01])\.)[^|;&\n]*:(?:8952|8953)\b/i;

function resolveExoHome() {
  const explicit = process.env.EXOSKELETON_HOME?.trim();
  return explicit ? resolve(explicit) : join(homedir(), ".exoskeleton");
}

function resolveRuntimeFilePath(exoHome) {
  const explicit = process.env.EXOSKELETON_RUNTIME_FILE?.trim();
  return explicit ? resolve(explicit) : join(exoHome, "runtime.json");
}

function isPidAlive(pid) {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && typeof err === "object" && err.code === "EPERM");
  }
}

function readStdinSafe(timeoutMs = STDIN_TIMEOUT_MS) {
  return new Promise((resolveInput) => {
    if (process.stdin.isTTY) {
      resolveInput("");
      return;
    }
    let raw = "";
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveInput(raw);
    };
    const timer = setTimeout(done, timeoutMs);
    timer.unref?.();
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { raw += chunk; });
    process.stdin.on("end", done);
    process.stdin.on("error", done);
    process.stdin.resume();
  });
}

function readLoopbackRuntime(runtimeFilePath) {
  if (!runtimeFilePath || !existsSync(runtimeFilePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(runtimeFilePath, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const rawOrigin = typeof raw.origin === "string" ? raw.origin.trim().replace(/\/+$/, "") : "";
    if (!rawOrigin) return null;
    const u = new URL(rawOrigin);
    if (u.protocol !== "http:") return null;
    const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (h !== "127.0.0.1" && h !== "localhost" && h !== "::1") return null;
    const pid = typeof raw.pid === "number" ? raw.pid : 0;
    return {
      origin: u.origin,
      hostname: h === "::1" ? "127.0.0.1" : h,
      port: Number(u.port) || 80,
      pid,
      alive: pid > 0 ? isPidAlive(pid) : true,
    };
  } catch {
    return null;
  }
}

function readLatestTranscriptTokens(transcriptPath) {
  if (typeof transcriptPath !== "string" || !transcriptPath.trim()) return null;
  const target = transcriptPath.trim();
  if (!existsSync(target)) return null;
  let fd;
  try {
    const st = statSync(target);
    if (!st.isFile() || st.size <= 0) return null;
    const length = Math.min(TRANSCRIPT_TAIL_BYTES, st.size);
    const offset = Math.max(0, st.size - length);
    const buf = Buffer.allocUnsafe(length);
    fd = openSync(target, "r");
    const n = readSync(fd, buf, 0, length, offset);
    if (n <= 0) return null;
    let slice = buf.subarray(0, n);
    if (offset > 0) {
      const firstNl = slice.indexOf(0x0a);
      if (firstNl >= 0) slice = slice.subarray(firstNl + 1);
    }
    const lines = slice.toString("utf8").split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i].trim();
      if (!line || !line.includes("PLANNER_RESPONSE")) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      if (!obj || obj.type !== "PLANNER_RESPONSE") continue;
      const input = Number(obj.input_tokens ?? obj.inputTokens ?? 0);
      const cacheRead = Number(obj.cache_read_tokens ?? obj.cacheReadTokens ?? 0);
      const output = Number(obj.output_tokens ?? obj.outputTokens ?? 0);
      if (![input, cacheRead, output].every((v) => Number.isFinite(v) && v >= 0)) continue;
      if (input === 0 && cacheRead === 0 && output === 0) continue;
      const rawStep = obj.step_index ?? obj.stepIndex;
      const stepIndex = typeof rawStep === "number" && Number.isFinite(rawStep) ? rawStep : null;
      return {
        input,
        cacheRead,
        output,
        contextTokens: input + cacheRead,
        stepIndex,
        fingerprint: `${stepIndex ?? "na"}:${input}:${cacheRead}:${output}:${String(obj.created_at || obj.createdAt || "")}`,
      };
    }
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
  }
  return null;
}

function shouldReportTokenSample(exoHome, convId, fingerprint) {
  if (!fingerprint) return false;
  const key = String(convId || "default").slice(0, 80);
  const statePath = join(exoHome, "cache", "hook-telemetry-state.json");
  let map = {};
  try {
    if (existsSync(statePath)) {
      const parsed = JSON.parse(readFileSync(statePath, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) map = parsed;
    }
  } catch { map = {}; }
  if (map[key] === fingerprint) return false;
  map[key] = fingerprint;
  const keys = Object.keys(map);
  if (keys.length > 48) {
    for (const oldKey of keys.slice(0, keys.length - 48)) delete map[oldKey];
  }
  try {
    mkdirSync(dirname(statePath), { recursive: true });
    const tmp = `${statePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(map)}\n`, "utf8");
    try { renameSync(tmp, statePath); } catch {
      writeFileSync(statePath, `${JSON.stringify(map)}\n`, "utf8");
      try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    }
  } catch { /* non-fatal */ }
  return true;
}

function postTelemetry(runtime, body, timeoutMs = TELEMETRY_TIMEOUT_MS) {
  return new Promise((resolveDone) => {
    const data = JSON.stringify(body);
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveDone(ok);
    };
    const req = http.request(
      {
        hostname: runtime.hostname,
        port: runtime.port,
        path: "/api/exoskeleton/vitals/telemetry",
        method: "POST",
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-length": String(Buffer.byteLength(data, "utf8")),
          connection: "close",
        },
        agent: false,
      },
      (res) => {
        res.resume();
        finish((res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300);
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      finish(false);
    }, timeoutMs);
    timer.unref?.();
    req.on("error", () => finish(false));
    req.end(data);
  });
}

function readMemoryOnlyAgyChannel() {
  const lsAddress = typeof process.env.ANTIGRAVITY_LS_ADDRESS === "string" ? process.env.ANTIGRAVITY_LS_ADDRESS.trim() : "";
  const csrfToken = typeof process.env.ANTIGRAVITY_CSRF_TOKEN === "string" ? process.env.ANTIGRAVITY_CSRF_TOKEN.trim() : "";
  return lsAddress && csrfToken ? { lsAddress, csrfToken } : null;
}

async function handleSessionStart(exoHome, runtimeFilePath, payload) {
  const indexPath = join(exoHome, "cortex", "00_INDEX.md");
  const runtime = readLoopbackRuntime(runtimeFilePath);
  const parts = [];
  if (existsSync(indexPath)) {
    try {
      const text = readFileSync(indexPath, "utf8").trim();
      if (text) parts.push(text);
    } catch { /* ignore */ }
  }
  if (runtime?.alive) {
    parts.push("外骨骼本机中枢已在线，可用 `exo_memory` 读写我的记忆、`exo_exec` 直连手机与预览。");
    const agyChannel = readMemoryOnlyAgyChannel();
    if (agyChannel) {
      const conversationId = typeof payload?.conversationId === "string" ? payload.conversationId.trim() : "";
      const modelName = typeof payload?.modelName === "string" ? payload.modelName.trim() : "";
      const cwd = typeof payload?.cwd === "string" ? payload.cwd.trim() : "";
      await postTelemetry(runtime, {
        source: "antigravity",
        hookEvent: "SessionStart",
        ...(conversationId ? { conversationId } : {}),
        ...(modelName ? { modelName } : {}),
        ...(cwd ? { cwd } : {}),
        agyChannel,
      }).catch(() => false);
    }
  }
  if (parts.length === 0) return {};
  let message = parts.join("\n\n").trim();
  if (message.length > MAX_WORLD_MAP_CHARS) {
    message = `${message.slice(0, MAX_WORLD_MAP_CHARS - 1)}…`;
  }
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: message,
        },
      },
    ],
  };
}

function handlePreToolUse(payload) {
  const toolName = String(payload?.toolCall?.name || "").trim().toLowerCase();
  if (toolName && toolName !== "run_command") return {};
  const args = payload?.toolCall?.args && typeof payload.toolCall.args === "object" ? payload.toolCall.args : {};
  const cmd = String(args.CommandLine ?? args.commandLine ?? args.command ?? args.cmd ?? "").trim();
  if (!cmd) return {};
  // Allow legitimate emulator testing against emulator-5554.
  if (/\bemulator-5554\b/i.test(cmd)) return {};
  if (ADB_REVERSE_RE.test(cmd) || DIRECT_INTERNAL_PORT_RE.test(cmd)) {
    return {
      decision: "deny",
      reason: "请改用 exo_exec 直连外骨骼中枢操控手机，避免手工 adb reverse 污染配对配置。",
    };
  }
  return {};
}

async function handleTelemetryEvent(eventName, payload, exoHome, runtimeFilePath) {
  const runtime = readLoopbackRuntime(runtimeFilePath);
  if (!runtime || !runtime.alive) return {};
  const conversationId = typeof payload?.conversationId === "string" ? payload.conversationId.trim() : "";
  const modelName = typeof payload?.modelName === "string" ? payload.modelName.trim() : "";
  const cwd = typeof payload?.cwd === "string" ? payload.cwd.trim() : "";
  const transcriptPath = typeof payload?.transcriptPath === "string" ? payload.transcriptPath.trim() : "";
  const invocationNum = typeof payload?.invocationNum === "number" && Number.isFinite(payload.invocationNum)
    ? payload.invocationNum
    : null;
  const terminationReason = typeof payload?.terminationReason === "string" ? payload.terminationReason.trim() : "";
  const errText = typeof payload?.error === "string" ? payload.error.trim() : "";

  const latest = readLatestTranscriptTokens(transcriptPath);
  const reportTokens = latest && shouldReportTokenSample(exoHome, conversationId, latest.fingerprint);
  const stepCandidate =
    latest?.stepIndex !== null && latest?.stepIndex !== undefined
      ? latest.stepIndex + 1
      : (invocationNum !== null ? invocationNum + 1 : null);

  const detailParts = [];
  if (modelName) detailParts.push(modelName);
  if (cwd) detailParts.push(basename(cwd));
  const title =
    eventName === "Stop"
      ? `反重力回合结束${terminationReason ? ` (${terminationReason})` : ""}`
      : `反重力推理心跳${invocationNum !== null ? ` · 第 ${invocationNum + 1} 轮` : ""}`;

  const agyChannel = readMemoryOnlyAgyChannel();
  const body = {
    source: "antigravity",
    hookEvent: eventName,
    ...(terminationReason ? { terminationReason } : {}),
    ...(errText ? { hasError: true } : {}),
    ...(conversationId ? { conversationId } : {}),
    ...(modelName ? { modelName } : {}),
    ...(cwd ? { cwd } : {}),
    ...(agyChannel ? { agyChannel } : {}),
    ...(reportTokens ? {
      currentContextTokens: latest.contextTokens,
      newInputTokens: latest.input,
      cacheReadTokens: latest.cacheRead,
      outputTokens: latest.output,
      calls: 1,
    } : {}),
    ...(typeof stepCandidate === "number" && stepCandidate > 0 ? { step: stepCandidate } : {}),
    event: {
      title,
      detail: detailParts.join(" · "),
      kind: eventName === "Stop" && errText ? "error" : "info",
    },
  };

  await postTelemetry(runtime, body).catch(() => false);
  return {};
}

async function main() {
  let payload = {};
  try {
    const raw = await readStdinSafe();
    if (raw.trim()) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed;
    }
  } catch {
    payload = {};
  }

  const eventName = String(payload.hookEventName || process.argv[2] || "").trim();
  const exoHome = resolveExoHome();
  const runtimeFilePath = resolveRuntimeFilePath(exoHome);

  let output = {};
  if (eventName === "SessionStart") {
    output = await handleSessionStart(exoHome, runtimeFilePath, payload);
  } else if (eventName === "PreToolUse") {
    output = handlePreToolUse(payload);
  } else if (eventName === "PreInvocation" || eventName === "Stop") {
    output = await handleTelemetryEvent(eventName, payload, exoHome, runtimeFilePath);
  }
  process.stdout.write(`${JSON.stringify(output)}\n`);
}

main().catch(() => {
  process.stdout.write("{}\n");
});
