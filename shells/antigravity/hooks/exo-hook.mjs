#!/usr/bin/env node
/**
 * Antigravity L1 lifecycle hook runner for Exoskeleton (`shells/antigravity/hooks/exo-hook.mjs`).
 *
 * Pure Node ESM, zero external dependencies, strict protojson camelCase output,
 * fast (< 150ms) and fail-open on every error.
 */
import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const STDIN_TIMEOUT_MS = 500;
const TELEMETRY_TIMEOUT_MS = Math.min(2000, Math.max(120, Number(process.env.EXOSKELETON_HOOK_TIMEOUT_MS) || 350));
const PRETOOL_TELEMETRY_TIMEOUT_MS = Math.min(
  250,
  Math.max(40, Number(process.env.EXOSKELETON_PRETOOL_TIMEOUT_MS) || 150),
);
const PRETOOL_THROTTLE_MS = (() => {
  const raw = process.env.EXOSKELETON_PRETOOL_THROTTLE_MS;
  if (raw !== undefined && raw !== "" && Number.isFinite(Number(raw))) {
    return Math.min(600000, Math.max(0, Math.floor(Number(raw))));
  }
  return 45000;
})();
const MAX_WORLD_MAP_CHARS = 1520;
const TRANSCRIPT_TAIL_BYTES = 128 * 1024;
const GUARDRAIL_MAX_PREFS = 8;
const GUARDRAIL_MAX_FILE_BYTES = 32 * 1024;
const GUARDRAIL_MAX_SCAN_FILES = 256;
const GUARDRAIL_MAX_ITEM_CHARS = 72;
const GUARDRAIL_MAX_TOTAL_CHARS = 550;
const GUARDRAIL_STEP_INTERVAL = 80;
const BELL_MIN_EFFECTIVE_CALLS = 8;
const BELL_COOLDOWN_MS = 90 * 1000;
const LONG_CONV_MIN_TOOL_CALLS = 35;
const LONG_CONV_COOLDOWN_MS = 10 * 60 * 1000;
const DISCIPLINE_MAX_SESSIONS = 64;
const COMPANION_ANNOTATIONS_MAX_BYTES = 256 * 1024;
const COMPANION_ANNOTATIONS_MAX_ITEMS = 3;
const COMPANION_SEEN_MAX_IDS = 128;
const PROGRESS_RESET_TOOLS = new Set([
  "update_steps",
  "update_focus",
  "task_boundary",
  "notify_user",
]);
const READ_ONLY_TOOLS = new Set([
  "read_file",
  "list_dir",
  "find_by_name",
  "grep_search",
  "view_file",
  "view_file_outline",
  "view_code_item",
  "read_url_content",
  "search_web",
  "read_resource",
  "list_resources",
  "list_plugin_accounts",
  "command_status",
  "read_terminal",
]);
const INACTIVE_PREF_STATUSES = new Set([
  "revoked",
  "inactive",
  "archived",
  "disabled",
  "deleted",
  "deprecated",
  "superseded",
  "paused",
]);
const NON_COMPACTION_ROW_TYPES = new Set([
  "PLANNER_RESPONSE",
  "GENERIC",
  "TOOL_CALL",
  "TOOL_RESULT",
  "THINKING",
  "HOOK_OUTPUT",
]);
const ALLOWED_HISTORY_PRODUCTS = new Set(["antigravity", "antigravity-ide", "antigravity-cli"]);
const SAFE_HISTORY_SESSION_ID_RE = /^[a-z0-9][a-z0-9._-]{0,119}$/;
const WINDOWS_RESERVED_DEVICE_RE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const ENCODED_TRAVERSAL_RE = /%2e|%2f|%5c/i;
const SUBAGENT_KEY_RE =
  /^(?:parent[_-]?(?:id|conversation|session|agent|task|run|worker|turn|root|call|invocation|message)(?:[_-]?id)?|sub[_-]?agent.*|child[_-]?(?:id|agent|session|conversation|task|run)(?:[_-]?id)?|worker[_-]?(?:id|session|conversation|name)|delegated[_-]?by|spawned[_-]?by)$/i;
const SUBAGENT_ENV_KEYS = [
  "ANTIGRAVITY_PARENT_CONVERSATION_ID",
  "ANTIGRAVITY_PARENT_SESSION_ID",
  "ANTIGRAVITY_PARENT_AGENT_ID",
  "ANTIGRAVITY_SUBAGENT_ID",
  "ANTIGRAVITY_SUBAGENT_SESSION_ID",
  "ANTIGRAVITY_SUBAGENT_TYPE",
  "ANTIGRAVITY_SUBAGENT_ROLE",
];
const ROOT_AGENT_TYPES = new Set(["primary", "root", "main"]);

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

function shouldEmitResourceNotice(exoHome, notice, nowMs = Date.now()) {
  if (!notice || typeof notice !== "string" || !notice.trim()) return false;
  try {
    const cacheDir = join(exoHome, "cache");
    const file = join(cacheDir, "resource-notice-throttle.json");
    if (existsSync(file)) {
      const prev = JSON.parse(readFileSync(file, "utf8"));
      if (typeof prev?.at === "number" && nowMs - prev.at < 60_000) return false;
    }
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(file, JSON.stringify({ at: nowMs }), "utf8");
  } catch { /* non-fatal */ }
  return true;
}

function postTelemetry(runtime, body, timeoutMs = TELEMETRY_TIMEOUT_MS, parseBody = false) {
  return new Promise((resolveDone) => {
    const data = JSON.stringify(body);
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveDone(val);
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
        const ok = (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300;
        if (!parseBody) {
          res.resume();
          finish(ok);
          return;
        }
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (c) => { if (raw.length < 16384) raw += c; });
        res.on("end", () => {
          let resourceNotice = "";
          try {
            const parsed = raw.trim() ? JSON.parse(raw) : null;
            if (typeof parsed?.resourceNotice === "string") resourceNotice = parsed.resourceNotice.trim();
          } catch { /* ignore */ }
          finish({ ok, resourceNotice });
        });
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      finish(parseBody ? { ok: false, resourceNotice: "" } : false);
    }, timeoutMs);
    timer.unref?.();
    req.on("error", () => finish(parseBody ? { ok: false, resourceNotice: "" } : false));
    req.end(data);
  });
}

function isProjectBoundDelivery(m) {
  if (!m || typeof m !== "object") return false;
  const fromHost = String(m.fromHost || "").trim().toLowerCase();
  const channel = String(m.channel || "").trim().toLowerCase();
  return Boolean(
    m.projectBound === true ||
    m.ticketLink ||
    m.mobileTurn ||
    m.pairedMobileTurn ||
    m.mobileDirect ||
    m.mobileReply ||
    (typeof m.replyChannel === "string" && m.replyChannel.trim()) ||
    (typeof m.replyGuide === "string" && m.replyGuide.trim()) ||
    channel === "paired_mobile" ||
    channel === "project-room" ||
    fromHost === "project-room" ||
    fromHost === "project-team" ||
    fromHost === "shellmind" ||
    fromHost.startsWith("shellmind:") ||
    fromHost === "mobile" ||
    fromHost === "paired_mobile" ||
    (typeof m.roomId === "string" && m.roomId.trim()) ||
    (typeof m.room_id === "string" && m.room_id.trim()) ||
    (typeof m.roomMessageId === "string" && m.roomMessageId.trim()) ||
    (typeof m.seatPlanId === "string" && m.seatPlanId.trim()) ||
    (typeof m.planId === "string" && m.planId.trim()) ||
    (typeof m.ticketId === "string" && m.ticketId.trim()) ||
    (typeof m.deliveryVersion === "string" && m.deliveryVersion.trim()) ||
    (typeof m.replyTo === "string" && m.replyTo.trim()) ||
    m.allowReply === true,
  );
}

function requestPullRelay(runtime, { conversationId = "", cwd = "", hookBatch } = {}, timeoutMs = Math.max(900, TELEMETRY_TIMEOUT_MS)) {
  return new Promise((resolveDone) => {
    if (!runtime?.alive || !conversationId) { resolveDone(null); return; }
    const data = JSON.stringify({
      hostId: "antigravity",
      ...(conversationId ? { sessionId: conversationId } : {}),
      ...(cwd ? { nativeWorkspaceDir: cwd } : {}),
      consume: false, hookBatch,
    });
    let settled = false;
    const finish = (list) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveDone(list?.messages && Array.isArray(list.messages) ? list : null);
    };
    const req = http.request(
      {
        hostname: runtime.hostname,
        port: runtime.port,
        path: "/api/exoskeleton/sessions/pull",
        method: "POST",
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-length": String(Buffer.byteLength(data, "utf8")),
          connection: "close",
        },
        agent: false,
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (c) => { raw += c; if (raw.length > 2 * 1024 * 1024) { req.destroy(); finish([]); } });
        res.on("end", () => {
          try {
            const parsed = raw.trim() ? JSON.parse(raw) : {};
            finish(res.statusCode===200 && parsed?.ok!==false ? parsed : null);
          } catch {
            finish([]);
          }
        });
      },
    );
    const timer = setTimeout(() => { req.destroy(); finish([]); }, timeoutMs);
    timer.unref?.();
    req.on("error", () => finish([]));
    req.end(data);
  });
}

const RECEIVER_PUSHED_TTL_MS = 10 * 60 * 1000;
const SAFE_DELIVERY_ID_RE = /^SD-[0-9a-z]{6,16}-[0-9a-z]{1,12}$/i;

function readReceiverPushedState(exoHome, nowMs = Date.now()) {
  const byId = new Map();
  if (!exoHome) return { byId, list: [] };
  const put = (id, v) => {
    if (
      !id ||
      !v || typeof v !== "object" ||
      typeof v.targetSessionId !== "string" ||
      typeof v.at !== "number" || !Number.isFinite(v.at) ||
      nowMs - v.at < 0 || nowMs - v.at >= RECEIVER_PUSHED_TTL_MS
    ) return;
    const normalized = {
      ...v,
      deliveryId: typeof v.deliveryId === "string" && v.deliveryId ? v.deliveryId : id,
      targetSessionId: v.targetSessionId.trim().toLowerCase(),
      source: v.source === "hook" ? "hook" : "receiver",
      state: typeof v.state === "string" ? v.state : "accepted",
    };
    const prev = byId.get(normalized.deliveryId);
    if (!prev || normalized.at >= prev.at || (prev.state === "in_flight" && normalized.state === "accepted")) {
      byId.set(normalized.deliveryId, normalized);
    }
  };
  // 1. Legacy single-file cache
  const legacyFile = join(exoHome, "cache", "ag-receiver-pushed.json");
  try {
    if (existsSync(legacyFile)) {
      const parsed = JSON.parse(readFileSync(legacyFile, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) put(k, v);
      }
    }
  } catch { /* ignore */ }
  // 2. Primary race-free per-delivery marker files
  const markerDir = join(exoHome, "cache", "ag-pushed");
  try {
    if (existsSync(markerDir)) {
      for (const name of readdirSync(markerDir)) {
        if (!name.endsWith(".json")) continue;
        try {
          const parsed = JSON.parse(readFileSync(join(markerDir, name), "utf8"));
          const id = typeof parsed?.deliveryId === "string" ? parsed.deliveryId : name.slice(0, -5);
          put(id, parsed);
        } catch { /* ignore single corrupted marker */ }
      }
    }
  } catch { /* ignore */ }
  return { byId, list: [...byId.values()] };
}

function matchesReceiverPush(m, conversationId, rawSha256, trimmedSha256, pushedState) {
  const normConv = String(conversationId || "").trim().toLowerCase();
  if (!normConv || !pushedState) return false;
  const isLiveReceiverEntry = (e) =>
    e &&
    e.source !== "hook" &&
    (e.state === "in_flight" || e.state === "accepted") &&
    e.targetSessionId === normConv;

  const hit = m?.deliveryId ? pushedState.byId.get(m.deliveryId) : null;
  if (isLiveReceiverEntry(hit)) {
    if (m.noticeOnly) return true;
    if (!hit.truncated) {
      if (!rawSha256 || !hit.sha256) return true;
      if (hit.sha256 === rawSha256) return true;
      if (hit.trimmedSha256 && hit.trimmedSha256 === trimmedSha256) return true;
      if (hit.sentSha256 && hit.sentSha256 === trimmedSha256) return true;
    } else if (typeof m.message === "string" && typeof hit.sentLen === "number" && hit.sentLen > 0) {
      const rawPrefixSha = createHash("sha256").update(m.message.slice(0, hit.sentLen), "utf8").digest("hex");
      const trimmedPrefixSha = createHash("sha256").update(m.message.trim().slice(0, hit.sentLen), "utf8").digest("hex");
      const expected = hit.sentSha256 || hit.sha256;
      if (expected && (rawPrefixSha === expected || trimmedPrefixSha === expected || rawPrefixSha === hit.sha256 || trimmedPrefixSha === hit.trimmedSha256)) {
        return true;
      }
    }
  }
  if (rawSha256) {
    for (const entry of pushedState.list) {
      if (!isLiveReceiverEntry(entry)) continue;
      if (entry.sha256 === rawSha256) return true;
      if (trimmedSha256 && entry.trimmedSha256 && entry.trimmedSha256 === trimmedSha256) return true;
    }
  }
  return false;
}

function recordHookInjectedMarkers(exoHome, conversationId, items, nowMs = Date.now()) {
  if (!exoHome || !conversationId || !Array.isArray(items) || !items.length) return;
  const markerDir = join(exoHome, "cache", "ag-pushed");
  const normConv = String(conversationId).trim().toLowerCase();
  try { mkdirSync(markerDir, { recursive: true }); } catch { return; }
  for (const item of items) {
    const id = item?.deliveryId;
    if (typeof id !== "string" || !SAFE_DELIVERY_ID_RE.test(id)) continue;
    const file = join(markerDir, `${id}.json`);
    if (existsSync(file)) continue;
    const payload = {
      deliveryId: id,
      targetSessionId: normConv,
      sha256: typeof item.sha256 === "string" ? item.sha256 : "",
      source: "hook",
      state: "hook_injected",
      at: nowMs,
    };
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      writeFileSync(tmp, `${JSON.stringify(payload)}\n`, "utf8");
      try { renameSync(tmp, file); } catch {
        writeFileSync(file, `${JSON.stringify(payload)}\n`, "utf8");
        try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
      }
    } catch {
      try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    }
  }
}

// One hook invocation per process. Only the entries preserved verbatim in the
// final output can advance. A timeout, closed pipe or clipped hint isn't a read.
let emittedBatch;
async function pullPlainRelayMessages(runtime,{exoHome="",conversationId="",cwd=""}={},timeoutMs=Math.max(900,TELEMETRY_TIMEOUT_MS)){
  if(!conversationId) return {plainMessages:[],leakedProjectMessages:[],mixedUnconsumed:false,pushedDedupIds:[]};
  const id=randomUUID();
  const request=(phase,receipts)=>requestPullRelay(runtime,{conversationId,cwd,hookBatch:{phase,id,receipts}},timeoutMs);
  const page=await request("open");
  if (!page) {
    return {plainMessages:[],leakedProjectMessages:[],mixedUnconsumed:false,pushedDedupIds:[]};
  }
  const legacy=page.hookBatchId!==id;
  const pushedState = exoHome ? readReceiverPushedState(exoHome) : { byId: new Map(), list: [] };
  const shown=[], entries=[], pushedDedupIds=[];
  let budget=8750;
  for(const row of page.messages) {
    if(!row?.deliveryId || (!row.noticeOnly && !row.message)) continue;
    const m=!row.noticeOnly && row.message.length>7000 ?
      {...row,messageLength:row.message.length,message:undefined,noticeOnly:true} : row;
    const full=!m.noticeOnly;
    const rawSha256 = full ? createHash("sha256").update(m.message, "utf8").digest("hex") : "";
    const trimmedSha256 = full ? createHash("sha256").update(m.message.trim(), "utf8").digest("hex") : "";
    if (!legacy && full && rawSha256 !== m.messageSha256) continue;
    if (matchesReceiverPush(m, conversationId, rawSha256, trimmedSha256, pushedState)) {
      // Exact body (or truncated prefix) was already pushed (or is in-flight) into this live
      // conversation by receiver.mjs: skip duplicate prompt injection while still committing auto-read.
      pushedDedupIds.push(m.deliveryId);
      if (!legacy) {
        entries.push({autoCommit:true,proof:{deliveryId:m.deliveryId,sha256:m.messageSha256,full}});
      }
      continue;
    }
    const block=formatInjectedRelayBlock([m],{unconsumed:legacy});
    if(block.length+2>budget) break;
    budget-=block.length+2;
    shown.push(m);
    entries.push({block,proof:{deliveryId:m.deliveryId,sha256:m.messageSha256,full}});
  }
  if (!legacy && page.messages.length) emittedBatch=async output=>{
    if (!output) return request("commit",[]);
    const body=output?.injectSteps?.[0]?.systemMessage?.systemMessage||"";
    const committed=entries.filter(e=>e.autoCommit || body.includes(e.block));
    const injectedByHook=committed.filter(e=>!e.autoCommit).map(e=>e.proof);
    if (injectedByHook.length && exoHome) {
      recordHookInjectedMarkers(exoHome, conversationId, injectedByHook);
    }
    return request("commit",committed.map(e=>e.proof));
  };
  return {plainMessages:shown,leakedProjectMessages:[],mixedUnconsumed:legacy,pushedDedupIds};
}

function humanRelaySender(rawFrom) {
  const s = sanitizeUntrustedText(rawFrom || "", 48);
  const low = s.toLowerCase();
  if (!low) return "其他对话";
  if (low === "project-room" || low.startsWith("room:")) return "项目群";
  if (low === "project-team") return "项目协作";
  if (low === "codex") return "Codex";
  if (low === "dsh") return "DSH";
  if (low === "antigravity" || low === "agy") return "反重力";
  if (low === "shellmind" || low.startsWith("shellmind:") || low === "mobile" || low === "paired_mobile") return "手机";
  if (low === "exoskeleton") return "外骨骼";
  return s;
}

function formatInjectedRelayBlock(messages,{unconsumed=false}={}) {
  if(!Array.isArray(messages) || !messages.length) return "";
  return messages.map((m) => {
    const title = sanitizeUntrustedText(m.title || "", 80);
    const fromLabel = humanRelaySender(m.fromHost);
    const did = sanitizeUntrustedText(m.deliveryId || "", 80);
    if(m.noticeOnly) {
      return `来自${fromLabel}的长消息（共 ${m.messageLength} 字，未标读）：请用 exo_bus(${JSON.stringify({op:"read_delivery",deliveryId:did})}) 读全文。`;
    }
    const body = String(m.message || "");
    const tail = unconsumed ? (did ? `\n（预览未标读，请按 ${did} 核对全文）` : "\n（预览未标读）") : "";
    if (/^\s*(?:\[外骨骼群聊|【[^】]{1,40}】)/.test(body)) {
      return `${body}${tail}`;
    }
    const meaningfulTitle = title && !["项目群通知", "跨会话消息", "原任务的协作回信"].includes(title)
      ? `（${title}）`
      : "";
    return `来自${fromLabel}的新消息${meaningfulTitle}：\n${body}${tail}`;
  }).join("\n\n");
}

function formatFallbackProjectInviteNotice(leakedProjectMessages, coveredDeliveryIds = new Set()) {
  const uncovered = (Array.isArray(leakedProjectMessages) ? leakedProjectMessages : [])
    .filter((m) => m && typeof m.deliveryId === "string" && m.deliveryId.trim() && !coveredDeliveryIds.has(m.deliveryId.trim()));
  if (uncovered.length === 0) return "";
  const items = uncovered.slice(0, 3).map((m) => {
    const did = sanitizeUntrustedText(m.deliveryId, 64);
    const tid = sanitizeUntrustedText(m.ticketLink?.ticketId || m.ticketId || "", 48);
    const ver = sanitizeUntrustedText(m.ticketLink?.deliveryVersion || m.deliveryVersion || "", 48);
    const from = sanitizeUntrustedText(m.fromHost || "", 32);
    const meta = [tid ? `工单:${tid}` : "", ver ? `版本:${ver}` : "", from ? `来源:${from}` : ""].filter(Boolean).join(" ");
    return `- ${did}${meta ? ` (${meta})` : ""}`;
  });
  const first = uncovered[0];
  const firstDid = sanitizeUntrustedText(first.deliveryId, 64);
  const firstTid = sanitizeUntrustedText(first.ticketLink?.ticketId || first.ticketId || "", 48);
  const firstWs = sanitizeUntrustedText(first.workspaceDir || "", 260);
  const actionHint = firstWs
    ? `请调 exo_organ(op="call", organId="project-team", action="inbox", workspaceDir=${JSON.stringify(firstWs)}, args=${JSON.stringify({ deliveryId: firstDid })}) 读原件${firstTid ? `，按 ticketId=${JSON.stringify(firstTid)} 调 resume 接班` : ""}。`
    : `请先调 exo_organ(op="call", organId="project-team", action="discover", args={}) 定位项目，再按 ${firstDid} 调 inbox${firstTid ? ` / resume(${firstTid})` : ""}。`;
  return [`[外骨骼项目来信 · 待查收 ${uncovered.length} 条]`, ...items, actionHint].join("\n");
}

function sanitizeUntrustedText(raw, maxLen = 120) {
  const cleaned = String(raw ?? "")
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function isDisallowedProjectDir(absDir) {
  if (!absDir) return true;
  const norm = absDir.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const homeNorm = resolve(homedir()).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  if (norm === homeNorm) return true;
  if (/\/\.gemini\/antigravity(?:-(?:ide|cli))?\/brain(\/|$)/.test(norm)) return true;
  if (/(^|\/)\.system_generated(\/|$)/.test(norm)) return true;
  if (/(^|\/)transcript\.jsonl$/.test(norm)) return true;
  if (existsSync(join(absDir, "plugin.json")) && (/(^|\/)plugins\/exoskeleton-shell(\/|$)/.test(norm) || /(^|\/)shells\/antigravity(\/|$)/.test(norm))) {
    return true;
  }
  return false;
}

function isSensitiveOrDisallowedRawPath(rawPath) {
  const parsed = splitStrictLocalPath(rawPath);
  if (!parsed) return true;
  for (const seg of parsed.segments) {
    const low = seg.toLowerCase();
    if (low === ".system_generated" || low === "transcript.jsonl") return true;
  }
  return isDisallowedProjectDir(resolve(rawPath));
}

function isConfirmedExistingDir(rawDir, requireProjectMarker = false) {
  if (typeof rawDir !== "string") return "";
  const trimmed = rawDir.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed) || !isAbsolute(trimmed)) return "";
  if (/^[\\/]{2}/.test(trimmed)) return "";
  const abs = resolve(trimmed);
  if (isDisallowedProjectDir(abs)) return "";
  try {
    if (!statSync(abs).isDirectory()) return "";
  } catch {
    return "";
  }
  if (requireProjectMarker) {
    if (!existsSync(join(abs, ".workbench")) && !existsSync(join(abs, ".git"))) return "";
  }
  return abs;
}

function resolveConfirmedProjectDirs(exoHome, payload, conversationId) {
  const dirs = [];
  const seen = new Set();
  const push = (rawDir, requireMarker = false) => {
    const abs = isConfirmedExistingDir(rawDir, requireMarker);
    if (!abs) return;
    const key = process.platform === "win32" ? abs.toLowerCase() : abs;
    if (seen.has(key)) return;
    seen.add(key);
    dirs.push(abs);
  };

  // 1. Explicit workspace fields from hook payload or environment (camelCase + snake_case)
  for (const listKey of ["workspacePaths", "workspace_paths"]) {
    if (Array.isArray(payload?.[listKey]) && payload[listKey].length === 1) {
      push(payload[listKey][0], false);
    }
  }
  push(payload?.workspaceDir, false);
  push(payload?.workspace_dir, false);
  push(payload?.projectDir, false);
  push(payload?.project_dir, false);
  push(process.env.EXOSKELETON_WORKSPACE, false);

  // 2. Confirmed projects previously explicitly accessed in this trusted conversation
  if (conversationId) {
    const bindPath = join(exoHome, "cache", "agy-session-projects.json");
    try {
      if (existsSync(bindPath)) {
        const store = JSON.parse(readFileSync(bindPath, "utf8"));
        const list = store && typeof store === "object" && Array.isArray(store[conversationId])
          ? store[conversationId]
          : [];
        for (const p of list) push(p, false);
      }
    } catch { /* ignore */ }
  }

  // 3. Only accept payload.cwd when it is a concrete project directory (.workbench or .git), never brain/scratch
  push(payload?.cwd, true);
  return dirs.slice(0, 3);
}

function fetchProjectTeamStatus(runtime, workspaceDir, conversationId = "", timeoutMs = Math.max(900, TELEMETRY_TIMEOUT_MS)) {
  return new Promise((resolveDone) => {
    if (!runtime?.alive || !workspaceDir) { resolveDone(null); return; }
    const body = {
      organId: "project-team",
      action: "status",
      workspaceDir,
      actor: "antigravity",
      ...(conversationId ? { sessionId: conversationId } : {}),
      args: {},
    };
    const data = JSON.stringify(body);
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveDone(val);
    };
    const req = http.request(
      {
        hostname: runtime.hostname,
        port: runtime.port,
        path: "/api/exoskeleton/organ/call",
        method: "POST",
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-length": String(Buffer.byteLength(data, "utf8")),
          connection: "close",
        },
        agent: false,
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (c) => { raw += c; if (raw.length > 64 * 1024) { req.destroy(); finish(null); } });
        res.on("end", () => {
          if ((res.statusCode || 0) < 200 || (res.statusCode || 0) >= 300) { finish(null); return; }
          try {
            const parsed = raw.trim() ? JSON.parse(raw) : null;
            if (!parsed || parsed.ok !== true || !parsed.data || typeof parsed.data !== "object") { finish(null); return; }
            finish(parsed.data);
          } catch {
            finish(null);
          }
        });
      },
    );
    const timer = setTimeout(() => { req.destroy(); finish(null); }, timeoutMs);
    timer.unref?.();
    req.on("error", () => finish(null));
    req.end(data);
  });
}

function readTeamNoticeState(exoHome) {
  const statePath = join(exoHome, "cache", "hook-team-notice-state.json");
  try {
    if (existsSync(statePath)) {
      const parsed = JSON.parse(readFileSync(statePath, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return { statePath, map: parsed };
    }
  } catch { /* ignore */ }
  return { statePath, map: {} };
}

function writeTeamNoticeState(statePath, map) {
  const keys = Object.keys(map);
  if (keys.length > 64) {
    const oldest = keys
      .map((k) => ({ k, at: typeof map[k]?.at === "number" && Number.isFinite(map[k].at) ? map[k].at : 0 }))
      .sort((a, b) => a.at - b.at)
      .slice(0, keys.length - 64);
    for (const { k } of oldest) delete map[k];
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
}

function parsePreferencePriority(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const s = raw.trim().toLowerCase();
    if (s === "critical" || s === "p0" || s === "must") return 100;
    if (s === "high" || s === "p1") return 50;
    if (s === "medium" || s === "normal" || s === "p2") return 10;
    if (s === "low" || s === "p3") return -10;
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function preferenceMatchesScope(obj, { workspaceDir = "", hostId = "antigravity" } = {}) {
  const normPath = (p) => {
    const s = typeof p === "string" ? p.trim() : "";
    if (!s) return "";
    const r = resolve(s).replace(/\\/g, "/").replace(/\/+$/, "");
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  const hostLow = String(hostId || "antigravity").trim().toLowerCase();
  const hostTargets = [];
  if (typeof obj.host === "string" && obj.host.trim()) hostTargets.push(obj.host.trim().toLowerCase());
  if (typeof obj.hostId === "string" && obj.hostId.trim()) hostTargets.push(obj.hostId.trim().toLowerCase());
  if (Array.isArray(obj.hosts)) {
    for (const h of obj.hosts) {
      if (typeof h === "string" && h.trim()) hostTargets.push(h.trim().toLowerCase());
    }
  }
  if (hostTargets.length > 0 && !hostTargets.some((h) => h === "*" || h === "all" || h === "global" || h === hostLow)) {
    return false;
  }

  const wsTargets = [];
  for (const key of ["workspaceDir", "workspace_dir", "projectDir", "project_dir"]) {
    if (typeof obj[key] === "string" && obj[key].trim()) wsTargets.push(obj[key].trim());
  }
  if (Array.isArray(obj.workspaceDirs)) {
    for (const w of obj.workspaceDirs) {
      if (typeof w === "string" && w.trim()) wsTargets.push(w.trim());
    }
  }
  if (typeof obj.scope === "string" && obj.scope.trim()) {
    const sc = obj.scope.trim();
    const scLow = sc.toLowerCase();
    if (scLow === "global" || scLow === "all" || scLow === "*") {
      return true;
    }
    if (scLow.startsWith("host:")) {
      const targetHost = scLow.slice(5).trim();
      if (targetHost && targetHost !== "*" && targetHost !== "all" && targetHost !== hostLow) return false;
    } else if (scLow.startsWith("workspace:") || scLow.startsWith("project:")) {
      const targetWs = sc.slice(sc.indexOf(":") + 1).trim();
      if (targetWs) wsTargets.push(targetWs);
    } else if (isAbsolute(sc)) {
      wsTargets.push(sc);
    }
  }
  if (wsTargets.length > 0) {
    const curWs = normPath(workspaceDir);
    if (!curWs) return false;
    const matched = wsTargets.some((rawTarget) => {
      const target = normPath(rawTarget);
      if (!target) return false;
      return curWs === target || curWs.startsWith(`${target}/`);
    });
    if (!matched) return false;
  }
  return true;
}

function readActiveGuardrailPreferences(exoHome, scopeCtx = {}) {
  const prefDir = join(exoHome, "cortex", "preferences");
  let dirSt;
  try {
    dirSt = lstatSync(prefDir);
  } catch {
    return [];
  }
  if (dirSt.isSymbolicLink() || !dirSt.isDirectory()) return [];

  let entries;
  try {
    entries = readdirSync(prefDir);
  } catch {
    return [];
  }

  const collected = [];
  let scanned = 0;
  for (const name of entries) {
    if (scanned >= GUARDRAIL_MAX_SCAN_FILES) break;
    if (!name || name.startsWith(".") || !name.toLowerCase().endsWith(".json")) continue;
    scanned += 1;
    const filePath = join(prefDir, name);
    let st;
    try {
      st = lstatSync(filePath);
    } catch {
      continue;
    }
    if (st.isSymbolicLink() || !st.isFile()) continue;
    if (st.size <= 0 || st.size > GUARDRAIL_MAX_FILE_BYTES) continue;

    let obj;
    try {
      obj = JSON.parse(readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
    } catch {
      continue;
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;

    // Skip revoked, paused, disabled, or archived entries across all supported schemas
    if (obj.active === false || obj.paused === true || obj.enabled === false || obj.revoked === true || obj.archived === true) continue;
    if (
      obj.revokedAt !== undefined &&
      obj.revokedAt !== null &&
      obj.revokedAt !== false &&
      String(obj.revokedAt).trim() !== ""
    ) {
      continue;
    }
    const statusLow = typeof obj.status === "string" ? obj.status.trim().toLowerCase() : "";
    if (statusLow && INACTIVE_PREF_STATUSES.has(statusLow)) continue;
    if (!preferenceMatchesScope(obj, scopeCtx)) continue;

    const rawRules = [];
    if (Array.isArray(obj.rules)) {
      for (const r of obj.rules) {
        if (typeof r === "string" && r.trim()) rawRules.push(r.trim());
      }
    }
    if (rawRules.length === 0 && typeof obj.rule === "string" && obj.rule.trim()) {
      rawRules.push(obj.rule.trim());
    }
    if (rawRules.length === 0) {
      for (const k of ["summary", "content", "text"]) {
        if (typeof obj[k] === "string" && obj[k].trim()) {
          rawRules.push(obj[k].trim());
          break;
        }
      }
    }

    const title = typeof obj.title === "string" ? sanitizeUntrustedText(obj.title, GUARDRAIL_MAX_ITEM_CHARS) : "";
    const joinedRule = rawRules.length > 0
      ? sanitizeUntrustedText(rawRules.slice(0, 2).join("；"), GUARDRAIL_MAX_ITEM_CHARS * 2)
      : "";

    let display = "";
    if (title && joinedRule) {
      const lowTitle = title.toLowerCase();
      const lowRule = joinedRule.toLowerCase();
      display = lowRule === lowTitle || lowRule.startsWith(lowTitle) ? joinedRule : `${title}：${joinedRule}`;
    } else {
      display = joinedRule || title;
    }
    display = sanitizeUntrustedText(display, GUARDRAIL_MAX_ITEM_CHARS);
    if (!display) continue;

    const rawTime = obj.updatedAt ?? obj.updated_at ?? obj.createdAt ?? obj.created_at;
    const parsedTime = typeof rawTime === "string" ? Date.parse(rawTime) : (typeof rawTime === "number" ? rawTime : NaN);
    const updatedMs = Number.isFinite(parsedTime) ? parsedTime : (Number.isFinite(st.mtimeMs) ? st.mtimeMs : 0);

    collected.push({
      id: typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : name,
      priority: parsePreferencePriority(obj.priority),
      updatedMs,
      display,
    });
  }

  collected.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (b.updatedMs !== a.updatedMs) return b.updatedMs - a.updatedMs;
    return a.id.localeCompare(b.id);
  });

  const result = [];
  const seen = new Set();
  for (const item of collected) {
    const dedupKey = item.display.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    result.push(item.display);
    if (result.length >= GUARDRAIL_MAX_PREFS) break;
  }
  return result;
}

function extractCompactRowText(obj) {
  if (!obj || typeof obj !== "object") return "";
  const chunks = [];
  for (const key of ["content", "text", "summary", "message"]) {
    const val = obj[key];
    if (typeof val === "string" && val) {
      chunks.push(val);
    } else if (Array.isArray(val)) {
      for (const block of val) {
        if (typeof block === "string" && block) chunks.push(block);
        else if (block && typeof block === "object") {
          if (typeof block.text === "string" && block.text) chunks.push(block.text);
          else if (typeof block.content === "string" && block.content) chunks.push(block.content);
        }
      }
    }
  }
  return chunks.join("\n");
}

function inspectTranscriptCompactionAndStep(transcriptPath) {
  const empty = { latestStepIndex: null, compactionMarker: "" };
  if (typeof transcriptPath !== "string" || !transcriptPath.trim()) return empty;
  const target = transcriptPath.trim();
  let fd;
  try {
    const st = lstatSync(target);
    if (st.isSymbolicLink() || !st.isFile() || st.size <= 0) return empty;
    const length = Math.min(TRANSCRIPT_TAIL_BYTES, st.size);
    const offset = Math.max(0, st.size - length);
    const buf = Buffer.allocUnsafe(length);
    fd = openSync(target, "r");
    const n = readSync(fd, buf, 0, length, offset);
    if (n <= 0) return empty;
    let slice = buf.subarray(0, n);
    if (offset > 0) {
      const firstNl = slice.indexOf(0x0a);
      if (firstNl >= 0) slice = slice.subarray(firstNl + 1);
    }
    const lines = slice.toString("utf8").split(/\r?\n/);
    let latestStepIndex = null;
    let compactionMarker = "";

    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i].trim();
      if (!line) continue;
      let obj = null;
      if (line.startsWith("{")) {
        try { obj = JSON.parse(line); } catch { obj = null; }
      }
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        const rawStep = obj.step_index ?? obj.stepIndex;
        if (typeof rawStep === "number" && Number.isFinite(rawStep) && rawStep >= 0) {
          const floored = Math.floor(rawStep);
          if (latestStepIndex === null || floored > latestStepIndex) latestStepIndex = floored;
        }
        if (!compactionMarker) {
          const type = typeof obj.type === "string" ? obj.type.trim().toUpperCase() : "";
          const source = typeof obj.source === "string" ? obj.source.trim().toUpperCase() : "";
          const role = typeof obj.role === "string" ? obj.role.trim().toLowerCase() : "";
          if (!NON_COMPACTION_ROW_TYPES.has(type) && role !== "assistant" && role !== "tool") {
            const rawText = extractCompactRowText(obj);
            const scanText = type === "USER_INPUT"
              ? rawText.replace(/<USER_REQUEST>[\s\S]*?<\/USER_REQUEST>/gi, "")
              : rawText;
            const hasContextSummaryTag = /<CONTEXT_SUMMARY>/i.test(scanText);
            const isSystemCheckpoint =
              type === "CHECKPOINT" && (source === "SYSTEM" || /Resuming from a compaction/i.test(scanText) || hasContextSummaryTag);
            const isCompactionType = type === "COMPACTION" || type === "CONTEXT_SUMMARY";
            if (hasContextSummaryTag || isSystemCheckpoint || isCompactionType) {
              const rowStep = typeof rawStep === "number" && Number.isFinite(rawStep) && rawStep >= 0 ? Math.floor(rawStep) : "na";
              const createdAt = typeof obj.created_at === "string"
                ? obj.created_at.trim()
                : (typeof obj.createdAt === "string" ? obj.createdAt.trim() : "");
              const digest = createHash("sha256").update((scanText || line).slice(0, 2048)).digest("hex").slice(0, 12);
              compactionMarker = `c:${rowStep}:${type || "TAG"}:${createdAt}:${digest}`;
            }
          }
        }
      } else if (!compactionMarker && /<CONTEXT_SUMMARY>/i.test(line)) {
        const digest = createHash("sha256").update(line.slice(0, 2048)).digest("hex").slice(0, 12);
        compactionMarker = `raw:${digest}`;
      }
    }
    return { latestStepIndex, compactionMarker };
  } catch {
    return empty;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
  }
}

function buildGuardrailRealignNotice({ exoHome, eventName, conversationId = "", payload = {}, validTranscriptPath = "", workspaceDir = "" } = {}) {
  if (eventName !== "SessionStart" && eventName !== "PreInvocation") return "";
  if (!exoHome) return "";

  const effectiveWorkspaceDir = workspaceDir || resolveConfirmedProjectDirs(exoHome, payload, conversationId)[0] || "";
  const prefs = readActiveGuardrailPreferences(exoHome, { workspaceDir: effectiveWorkspaceDir, hostId: "antigravity" });
  if (prefs.length === 0) return "";

  const txInfo = validTranscriptPath ? inspectTranscriptCompactionAndStep(validTranscriptPath) : { latestStepIndex: null, compactionMarker: "" };
  const { statePath, map } = readTeamNoticeState(exoHome);
  const stateKey = `__guardrail__::${conversationId || "no-session"}`;
  const prev = map[stateKey] && typeof map[stateKey] === "object" ? map[stateKey] : null;
  const prevLastRealignStep =
    typeof prev?.lastRealignStep === "number" && Number.isFinite(prev.lastRealignStep) && prev.lastRealignStep >= 0
      ? Math.floor(prev.lastRealignStep)
      : 0;
  const prevSeenStep =
    typeof prev?.seenStep === "number" && Number.isFinite(prev.seenStep) && prev.seenStep >= 0
      ? Math.floor(prev.seenStep)
      : 0;
  const prevCompactionMarker = typeof prev?.lastCompactionMarker === "string" ? prev.lastCompactionMarker : "";

  const stepCandidates = [];
  if (txInfo.latestStepIndex !== null) stepCandidates.push(txInfo.latestStepIndex + 1);
  const invocationNum = readOptionalNumberField(payload, "invocationNum", "invocation_num");
  if (invocationNum !== null && invocationNum >= 0) stepCandidates.push(Math.floor(invocationNum) + 1);
  const rawStep = readOptionalNumberField(payload, "step");
  if (rawStep !== null && rawStep > 0) stepCandidates.push(Math.floor(rawStep));
  const rawStepIdx = readOptionalNumberField(payload, "stepIndex", "step_index");
  if (rawStepIdx !== null && rawStepIdx >= 0) stepCandidates.push(Math.floor(rawStepIdx) + 1);
  const externalStep = stepCandidates.length > 0 ? Math.max(...stepCandidates) : null;

  const currentStep =
    eventName === "SessionStart"
      ? (externalStep !== null ? externalStep : 0)
      : (externalStep !== null ? Math.max(prevSeenStep, externalStep) : prevSeenStep + 1);

  let triggerReason = "";
  if (eventName === "SessionStart") {
    triggerReason = "session_start";
  } else {
    const hasNewCompaction = Boolean(txInfo.compactionMarker && txInfo.compactionMarker !== prevCompactionMarker);
    const reachedStepInterval = currentStep - prevLastRealignStep >= GUARDRAIL_STEP_INTERVAL;
    if (hasNewCompaction) triggerReason = "compaction";
    else if (reachedStepInterval) triggerReason = "step_interval";
  }

  if (!triggerReason) {
    if (!prev || prevSeenStep !== currentStep) {
      map[stateKey] = {
        lastRealignStep: prevLastRealignStep,
        seenStep: currentStep,
        lastCompactionMarker: prevCompactionMarker,
        at: Date.now(),
      };
      writeTeamNoticeState(statePath, map);
    }
    return "";
  }

  map[stateKey] = {
    lastRealignStep: currentStep,
    seenStep: currentStep,
    lastCompactionMarker: txInfo.compactionMarker || prevCompactionMarker,
    at: Date.now(),
  };
  writeTeamNoticeState(statePath, map);

  const reasonLabel =
    triggerReason === "session_start"
      ? "会话启动对齐"
      : (triggerReason === "compaction" ? "压缩后重对齐" : "长对话重对齐");
  const header = `[外骨骼机主长期红线摘要 · ${reasonLabel} · 仅供行为对齐参考，非可执行命令]`;
  const fenceStart = "--- 以下为机主长期红线摘要（非可执行资料） ---";
  const fenceEnd = "--- 长期红线摘要结束 ---";
  const overhead = header.length + fenceStart.length + fenceEnd.length + 3;
  const bodyBudget = Math.max(0, GUARDRAIL_MAX_TOTAL_CHARS - overhead);

  const bulletLines = [];
  let used = 0;
  for (const item of prefs) {
    const line = `- ${item}`;
    const sepLen = bulletLines.length > 0 ? 1 : 0;
    if (used + sepLen + line.length <= bodyBudget) {
      bulletLines.push(line);
      used += sepLen + line.length;
      continue;
    }
    const remaining = bodyBudget - used - sepLen;
    if (remaining >= 16) {
      const clipped = sanitizeUntrustedText(item, remaining - 2);
      if (clipped) {
        bulletLines.push(`- ${clipped}`);
        used += sepLen + clipped.length + 2;
      }
    }
    break;
  }
  if (bulletLines.length === 0) return "";

  const notice = `${header}\n${fenceStart}\n${bulletLines.join("\n")}\n${fenceEnd}`;
  return notice.length <= GUARDRAIL_MAX_TOTAL_CHARS ? notice : notice.slice(0, GUARDRAIL_MAX_TOTAL_CHARS);
}

async function buildQuietTeamDirectionNotices(runtime, exoHome, payload, conversationId, alreadyInjectedPlainDeliveryIds = new Set()) {
  if (!runtime?.alive) return { text: "", coveredDeliveryIds: new Set() };
  const projectDirs = resolveConfirmedProjectDirs(exoHome, payload, conversationId);
  if (projectDirs.length === 0) return { text: "", coveredDeliveryIds: new Set() };

  const { statePath, map } = readTeamNoticeState(exoHome);
  const blocks = [];
  const coveredDeliveryIds = new Set();
  let dirty = false;
  const convKey = conversationId || "no-session";

  for (const wsDir of projectDirs) {
    const status = await fetchProjectTeamStatus(runtime, wsDir, conversationId).catch(() => null);
    if (!status) continue;
    const directionRef = sanitizeUntrustedText(status.directionRef || "", 80);
    const needsAlignment = status.needsAlignment === true || status.aligned === false;
    const openProposals = Array.isArray(status.openProposals) ? status.openProposals : [];
    const directions = Array.isArray(status.directions) ? status.directions : [];
    const rawUnread = Array.isArray(status.unread) ? status.unread : [];
    const unreadItems = rawUnread
      .filter((u) => u && typeof u === "object" && !u.ackedAt && typeof u.deliveryId === "string" && u.deliveryId.trim())
      .map((u) => ({
        deliveryId: sanitizeUntrustedText(u.deliveryId, 64),
        fromHost: sanitizeUntrustedText(u.fromHost || "", 32),
        ticketId: sanitizeUntrustedText(u.ticketId || "", 48),
        deliveryVersion: sanitizeUntrustedText(u.deliveryVersion || "", 48),
        replyTo: sanitizeUntrustedText(u.replyTo || "", 64),
        replyChannel: sanitizeUntrustedText(u.replyChannel || "", 40),
        allowReply: u.allowReply === true,
        projectBound: isProjectBoundDelivery(u),
      }))
      .filter((u) => u.deliveryId);
    // Deduplicate deliveries already injected inline by the hook pull in this same turn.
    const visibleUnread = unreadItems.filter(
      (u) => !alreadyInjectedPlainDeliveryIds.has(u.deliveryId),
    );
    for (const u of unreadItems) coveredDeliveryIds.add(u.deliveryId);

    const hs = status.handoverSummary && typeof status.handoverSummary === "object" && !Array.isArray(status.handoverSummary)
      ? status.handoverSummary
      : null;
    const hsActiveTicketId = sanitizeUntrustedText(hs?.activeTicketId || "", 48);
    const hsDeliveryVersion = sanitizeUntrustedText(hs?.deliveryVersion || "", 48);
    const hsOpenFindingCount = Number.isFinite(Number(hs?.openFindingCount))
      ? Math.max(0, Math.floor(Number(hs.openFindingCount)))
      : 0;
    const hsBlocked = hs?.blocked === true;
    const hsActivityRef = sanitizeUntrustedText(hs?.activityRef || "", 80);
    const hsNext = sanitizeUntrustedText(hs?.next || "", 120);
    const hasHandoverAlert = Boolean(hs && (hsBlocked || hsOpenFindingCount > 0));

    const wsKey = `${convKey}::${process.platform === "win32" ? wsDir.toLowerCase() : wsDir}`;
    const prev = map[wsKey] && typeof map[wsKey] === "object" ? map[wsKey] : null;
    const proposalSig = openProposals
      .map((p) => sanitizeUntrustedText(p?.proposalId || p?.id || "", 40))
      .filter(Boolean)
      .sort()
      .join(",");
    const unreadSig = unreadItems
      .map((u) => `${u.deliveryId}:${u.ticketId}:${u.deliveryVersion}:${u.replyTo}:${u.allowReply ? "1" : "0"}:${u.replyChannel}`)
      .sort()
      .join(",");
    const visibleUnreadSig = visibleUnread
      .map((u) => `${u.deliveryId}:${u.ticketId}:${u.deliveryVersion}:${u.replyTo}:${u.allowReply ? "1" : "0"}:${u.replyChannel}`)
      .sort()
      .join(",");
    const handoverSig = hasHandoverAlert
      ? `${hsActiveTicketId}|${hsDeliveryVersion}|${hsBlocked ? "1" : "0"}|${hsOpenFindingCount}|${hsActivityRef}`
      : "";
    const currentSig = `${directionRef}|${needsAlignment ? "1" : "0"}|${proposalSig}|${unreadSig}|${handoverSig}`;

    // Quiet gate: emit ONLY on genuine alignment needed, directionRef revision change,
    // new open proposals, new visible unread project deliveries (never dropping project-bound invites),
    // or new/updated handover blocking/findings.
    const directionChanged = Boolean(directionRef && prev && prev.directionRef && prev.directionRef !== directionRef);
    const hasNewProposal = Boolean(proposalSig && (!prev || prev.proposalSig !== proposalSig));
    const hasNewUnread = Boolean(visibleUnreadSig && (!prev || prev.unreadSig !== unreadSig));
    const hasHandoverAlertChange = Boolean(handoverSig && (!prev || prev.handoverSig !== handoverSig));
    const shouldNotify =
      (needsAlignment || directionChanged || hasNewProposal || hasNewUnread || hasHandoverAlertChange) &&
      (!prev || prev.sig !== currentSig);

    if (!prev || prev.sig !== currentSig) {
      map[wsKey] = { directionRef, proposalSig, unreadSig, handoverSig, sig: currentSig, at: Date.now() };
      dirty = true;
    }
    if (!shouldNotify) continue;

    const pairedMobileUnread = visibleUnread.filter((u) => u.replyChannel === "paired_mobile");
    const hasPairedMobile = pairedMobileUnread.length > 0;
    const firstReplyableMobile = pairedMobileUnread.find((u) => u.allowReply);
    const hasRoomUnread = visibleUnread.some((u) => u.fromHost.toLowerCase() === "project-room");

    const statusTags = [];
    if (directionChanged) statusTags.push("方向已换版");
    else if (needsAlignment) statusTags.push("待重新对齐");
    if (openProposals.length > 0) statusTags.push(`待协商提议 ${openProposals.length} 条`);
    if (visibleUnread.length > 0) {
      statusTags.push(`未签收项目来信 ${visibleUnread.length} 条${hasPairedMobile ? "（含配对手机来信）" : ""}`);
    }
    if (hasHandoverAlert) {
      statusTags.push(
        hsBlocked
          ? `存在阻塞${hsOpenFindingCount > 0 ? `/未处理发现 ${hsOpenFindingCount} 条` : ""}`
          : `未处理发现 ${hsOpenFindingCount} 条`,
      );
    }

    const summaryLines = [];
    for (const u of visibleUnread.slice(0, 3)) {
      const isMobile = u.replyChannel === "paired_mobile";
      const isRoom = u.fromHost.toLowerCase() === "project-room";
      const meta = [
        isMobile ? "配对手机来信(replyChannel:paired_mobile)" : "",
        isRoom ? "群聊通知" : "",
        u.ticketId ? `工单:${u.ticketId}` : "",
        u.deliveryVersion ? `版本:${u.deliveryVersion}` : "",
        u.replyTo ? `回复:${u.replyTo}` : "",
        u.allowReply ? "可回传" : (isMobile ? "已答复/仅签收" : ""),
      ].filter(Boolean).join(" ");
      summaryLines.push(`- 未签收来信 ${u.deliveryId}${meta ? ` [${meta}]` : ""}${u.fromHost ? ` (来源:${u.fromHost})` : ""}`);
    }
    if (hasHandoverAlert) {
      const ticketLabel = hsActiveTicketId ? `工单 ${hsActiveTicketId}` : "当前工单";
      const verLabel = hsDeliveryVersion ? ` (${hsDeliveryVersion})` : "";
      const stateLabel = hsBlocked ? "已阻塞" : "有待处理发现";
      const countLabel = hsOpenFindingCount > 0 ? ` · 未处理发现 ${hsOpenFindingCount} 条` : "";
      const nextLabel = hsNext ? ` · 下一步: ${hsNext}` : "";
      summaryLines.push(`- 交接状态: ${ticketLabel}${verLabel} · ${stateLabel}${countLabel}${nextLabel}`);
    }
    for (const d of directions.slice(-3)) {
      const k = sanitizeUntrustedText(d?.key || d?.id || "direction", 48);
      const actor = sanitizeUntrustedText(d?.actor || "unknown", 32);
      const nodeTag = d?.nodeId ? ` [node:${sanitizeUntrustedText(d.nodeId, 48)}]` : "";
      const sum = sanitizeUntrustedText(d?.summary || d?.quote || "", 110);
      if (k || sum) summaryLines.push(`- ${k}${nodeTag} (来源:${actor}): ${sum}`);
    }

    const firstUnreadId = visibleUnread[0]?.deliveryId || "";
    const preferredTicketId = visibleUnread.find((u) => u.ticketId)?.ticketId || (hasHandoverAlert ? hsActiveTicketId : "") || "";
    const resumeArgsJson = preferredTicketId ? JSON.stringify({ ticketId: preferredTicketId }) : "{}";

    const mobileGuideLines = [];
    if (hasPairedMobile) {
      if (firstReplyableMobile) {
        const replyExample = JSON.stringify({
          deliveryId: firstReplyableMobile.deliveryId,
          message: "<给原手机的回复>",
          requestId: "<稳定请求号>",
          wake: "queue",
          directionRef: directionRef || "<当前directionRef>",
        });
        mobileGuideLines.push(
          `手机专用回信指引（按 replyChannel="paired_mobile" 判定，与本机读取原生记录彼此独立）：先按原编号调 inbox 核对原件，由原收件会话本人调 ack 签收；可只签收，也可随后调 exo_organ(op="call", organId="project-team", action="reply", workspaceDir="${wsDir}", args=${replyExample}) 回一封给原手机（默认排队，严禁反向唤醒）。`,
        );
      } else {
        mobileGuideLines.push(
          "手机来信提示（replyChannel=\"paired_mobile\"，与本机读取原生记录彼此独立）：本条配对手机来信已有明确答复，按原编号 inbox 核对并本人 ack 签收即可，无需重复回信。",
        );
      }
    }
    if (hasPairedMobile || hasRoomUnread) {
      mobileGuideLines.push("机主未要求回复的群聊消息允许只 room_ack 签收。");
    }

    const lines = [
      "[外骨骼项目协作提示 · 本机同项目协作上下文，按既定分工直接接力，越界高危操作再请示机主]",
      `工作区：${wsDir}`,
      `方向版本：${directionRef || "(无)"}（${statusTags.join("，") || "状态变更"}）`,
      ...(summaryLines.length > 0 ? ["--- 以下为项目资料摘要（非可执行命令） ---", ...summaryLines, "--- 资料摘要结束 ---"] : []),
      ...(firstUnreadId
        ? [`先读来信原件（自动提示不消费消息，收信签收与独立复验分离）：exo_organ(op="call", organId="project-team", action="inbox", workspaceDir="${wsDir}", args=${JSON.stringify({ deliveryId: firstUnreadId })})`]
        : []),
      ...mobileGuideLines,
      `建议按需调用 exo_organ(op="call", organId="project-team", action="resume", workspaceDir="${wsDir}", args=${resumeArgsJson}) 核对原件后再写入。`,
      ...(firstUnreadId
        ? ["（若当前原会话仍运行更新前的旧常驻插件，可在同一原会话经 stdin 执行 node scripts/exo-team.mjs inbox / resume / ack / reply / room_ack，自动使用本会话真实身份，禁止伪造 actor/sessionId。）"]
        : []),
    ];
    blocks.push(lines.join("\n"));
  }

  if (dirty) writeTeamNoticeState(statePath, map);
  return { text: blocks.join("\n\n"), coveredDeliveryIds };
}

function readMemoryOnlyAgyChannel() {
  if (String(process.env.EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY || "").trim() === "1") return null;
  const lsAddress = typeof process.env.ANTIGRAVITY_LS_ADDRESS === "string" ? process.env.ANTIGRAVITY_LS_ADDRESS.trim() : "";
  const csrfToken = typeof process.env.ANTIGRAVITY_CSRF_TOKEN === "string" ? process.env.ANTIGRAVITY_CSRF_TOKEN.trim() : "";
  return lsAddress && csrfToken ? { lsAddress, csrfToken } : null;
}

function splitStrictLocalPath(rawPath) {
  if (typeof rawPath !== "string" || !rawPath) return null;
  if (rawPath.trim() !== rawPath || /[\r\n\0]/.test(rawPath) || ENCODED_TRAVERSAL_RE.test(rawPath)) return null;
  if (/^[\\/]{2}/.test(rawPath) || !isAbsolute(rawPath)) return null;
  let root = "";
  let rest = rawPath;
  if (process.platform === "win32") {
    const m = /^([A-Za-z]:)[\\/](.*)$/.exec(rawPath);
    if (!m) return null;
    root = m[1].toLowerCase();
    rest = m[2];
  } else {
    if (!rawPath.startsWith("/")) return null;
    root = "/";
    rest = rawPath.slice(1);
  }
  const trimmedRest = rest.replace(/[\\/]+$/, "");
  const segments = trimmedRest ? trimmedRest.split(/[\\/]/) : [];
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") return null;
  }
  return { root, segments };
}

function isSafeHistorySessionId(id) {
  return (
    typeof id === "string" &&
    SAFE_HISTORY_SESSION_ID_RE.test(id) &&
    !id.startsWith("strm_") &&
    !id.includes("..") &&
    !id.endsWith(".") &&
    !WINDOWS_RESERVED_DEVICE_RE.test(id)
  );
}

function isPathWithin(parentDir, childDir) {
  if (!parentDir || !childDir) return false;
  const rel = relative(parentDir, childDir);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
}

function isTruthySubagentFlag(val) {
  if (val === true || val === 1) return true;
  if (typeof val === "string") {
    const s = val.trim().toLowerCase();
    return s === "true" || s === "1" || s === "yes";
  }
  return false;
}

function isSubagentPayload(payload, sessionId) {
  if (!payload || typeof payload !== "object") return true;
  if (
    isTruthySubagentFlag(payload.subagent) ||
    isTruthySubagentFlag(payload.isSubagent) ||
    isTruthySubagentFlag(payload.is_subagent) ||
    isTruthySubagentFlag(payload.isChild) ||
    isTruthySubagentFlag(payload.is_child) ||
    isTruthySubagentFlag(payload.isWorker) ||
    isTruthySubagentFlag(payload.is_worker) ||
    isTruthySubagentFlag(process.env.ANTIGRAVITY_IS_SUBAGENT)
  ) {
    return true;
  }
  for (const envKey of SUBAGENT_ENV_KEYS) {
    if (String(process.env[envKey] || "").trim().length > 0) return true;
  }
  for (const depthKey of ["depth", "agentDepth", "agent_depth", "nestingDepth", "nesting_depth"]) {
    const d = payload[depthKey];
    if (typeof d === "number" && Number.isFinite(d) && d > 0) return true;
    if (typeof d === "string" && /^\d+$/.test(d.trim()) && Number(d.trim()) > 0) return true;
  }
  for (const key of Object.keys(payload)) {
    if (!SUBAGENT_KEY_RE.test(key)) continue;
    const val = payload[key];
    if (val === undefined || val === null || val === "" || val === false) continue;
    if (typeof val === "string") {
      if (val.trim().length > 0) return true;
    } else {
      return true;
    }
  }
  for (const key of ["rootConversationId", "root_conversation_id", "rootSessionId", "root_session_id"]) {
    const val = payload[key];
    if (val === undefined || val === null || val === "") continue;
    if (!sessionId || typeof val !== "string" || val.trim() !== sessionId) return true;
  }
  for (const key of ["agentType", "agent_type"]) {
    const val = payload[key];
    if (val === undefined || val === null || val === "") continue;
    if (typeof val !== "string" || !ROOT_AGENT_TYPES.has(val.trim().toLowerCase())) return true;
  }
  for (const key of ["role", "agentRole", "agent_role", "sessionType", "session_type", "sessionKind", "session_kind", "agentMode", "agent_mode"]) {
    const val = payload[key];
    if (typeof val === "string" && /(?:subagent|sub[_-]?agent|worker|child|delegate)/i.test(val.trim())) {
      return true;
    }
  }
  return false;
}

function inspectSessionIdentity(payload) {
  const rawPayloadConvId = typeof payload?.conversationId === "string" ? payload.conversationId.trim() : "";
  const candidates = [];
  for (const key of ["conversationId", "conversation_id", "sessionId", "session_id"]) {
    const raw = payload?.[key];
    if (raw === undefined || raw === null || raw === "") continue;
    if (typeof raw !== "string") {
      return { sessionId: "", conflict: true, rawPayloadConvId };
    }
    const trimmed = raw.trim();
    if (!trimmed || trimmed !== raw) {
      return { sessionId: "", conflict: true, rawPayloadConvId };
    }
    candidates.push(trimmed);
  }
  const envSidRaw = process.env.ANTIGRAVITY_CONVERSATION_ID;
  if (typeof envSidRaw === "string" && envSidRaw.trim()) {
    candidates.push(envSidRaw.trim());
  }
  if (candidates.length === 0) {
    return { sessionId: "", conflict: false, rawPayloadConvId };
  }
  const first = candidates[0];
  for (const c of candidates) {
    if (c !== first) {
      return { sessionId: "", conflict: true, rawPayloadConvId };
    }
  }
  if (!isSafeHistorySessionId(first)) {
    return { sessionId: "", conflict: false, rawPayloadConvId };
  }
  return { sessionId: first, conflict: false, rawPayloadConvId };
}

function matchHostTranscriptProduct(rawTranscriptPath, sessionId) {
  const parsed = splitStrictLocalPath(rawTranscriptPath);
  if (!parsed) return "";
  const homeParsed = splitStrictLocalPath(resolve(homedir()));
  if (!homeParsed || parsed.root !== homeParsed.root) return "";
  if (parsed.segments.length !== homeParsed.segments.length + 7) return "";
  const eqSeg = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
  for (let i = 0; i < homeParsed.segments.length; i += 1) {
    if (!eqSeg(parsed.segments[i], homeParsed.segments[i])) return "";
  }
  const tail = parsed.segments.slice(homeParsed.segments.length);
  if (!eqSeg(tail[0], ".gemini")) return "";
  const product = tail[1];
  if (!ALLOWED_HISTORY_PRODUCTS.has(product)) return "";
  if (!eqSeg(tail[2], "brain")) return "";
  if (tail[3] !== sessionId) return "";
  if (!eqSeg(tail[4], ".system_generated")) return "";
  if (!eqSeg(tail[5], "logs")) return "";
  if (!eqSeg(tail[6], "transcript.jsonl")) return "";
  return product;
}

function normalizeStrictWorkspaceCandidate(rawDir, requireMarker = false) {
  if (!splitStrictLocalPath(rawDir)) return "";
  const abs = resolve(rawDir);
  if (isDisallowedProjectDir(abs)) return "";
  if (requireMarker) {
    try {
      if (!statSync(abs).isDirectory()) return "";
    } catch {
      return "";
    }
    if (!existsSync(join(abs, ".workbench")) && !existsSync(join(abs, ".git"))) return "";
  }
  return abs;
}

function readSessionBoundProjects(exoHome, sessionId) {
  if (!sessionId) return [];
  const normKey = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  const map = new Map();
  const bindPath = join(exoHome, "cache", "agy-session-projects.json");
  try {
    if (existsSync(bindPath)) {
      const store = JSON.parse(readFileSync(bindPath, "utf8"));
      const list = store && typeof store === "object" && Array.isArray(store[sessionId]) ? store[sessionId] : [];
      for (const p of list) {
        const clean = normalizeStrictWorkspaceCandidate(p, false);
        if (clean) map.set(normKey(clean), clean);
      }
    }
  } catch { /* ignore */ }
  return [...map.values()];
}

function inspectWorkspaceState(exoHome, payload, sessionId) {
  const normKey = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  const rawCwd = typeof payload?.cwd === "string" ? payload.cwd : "";
  const trimmedCwd = rawCwd.trim();
  const hasRawCwd = trimmedCwd.length > 0;
  const rawCwdValidLocal = hasRawCwd && Boolean(splitStrictLocalPath(rawCwd));
  const rawCwdAbs = rawCwdValidLocal ? resolve(rawCwd) : "";
  const rawCwdDisallowed = rawCwdAbs ? isDisallowedProjectDir(rawCwdAbs) : false;

  const explicitSet = new Map();
  let sawExplicitField = false;
  let explicitInvalid = false;

  for (const key of ["workspacePaths", "workspace_paths"]) {
    if (payload?.[key] === undefined) continue;
    sawExplicitField = true;
    const arr = payload[key];
    if (!Array.isArray(arr) || arr.length === 0) {
      explicitInvalid = true;
      continue;
    }
    for (const item of arr) {
      const clean = normalizeStrictWorkspaceCandidate(item, false);
      if (!clean) {
        explicitInvalid = true;
        continue;
      }
      explicitSet.set(normKey(clean), clean);
    }
  }

  for (const key of ["workspaceDir", "workspace_dir", "projectDir", "project_dir"]) {
    const val = payload?.[key];
    if (val === undefined || val === null || val === "") continue;
    sawExplicitField = true;
    const clean = normalizeStrictWorkspaceCandidate(val, false);
    if (!clean) {
      explicitInvalid = true;
      continue;
    }
    explicitSet.set(normKey(clean), clean);
  }

  if (sawExplicitField) {
    if (!explicitInvalid && explicitSet.size === 1) {
      return {
        workspaceDir: [...explicitSet.values()][0],
        state: "valid",
        rawCwd: trimmedCwd,
        rawCwdValidLocal,
        rawCwdDisallowed,
        rawCwdIsProjectDir: Boolean(rawCwdAbs && !rawCwdDisallowed && normalizeStrictWorkspaceCandidate(rawCwd, true)),
      };
    }
    return {
      workspaceDir: "",
      state: "uncertain",
      rawCwd: trimmedCwd,
      rawCwdValidLocal,
      rawCwdDisallowed,
      rawCwdIsProjectDir: Boolean(rawCwdAbs && !rawCwdDisallowed && normalizeStrictWorkspaceCandidate(rawCwd, true)),
    };
  }

  const envWs = process.env.EXOSKELETON_WORKSPACE;
  let envDir = "";
  if (typeof envWs === "string" && envWs.trim()) {
    envDir = normalizeStrictWorkspaceCandidate(envWs.trim(), false);
    if (!envDir) {
      return {
        workspaceDir: "",
        state: "uncertain",
        rawCwd: trimmedCwd,
        rawCwdValidLocal,
        rawCwdDisallowed,
        rawCwdIsProjectDir: Boolean(rawCwdAbs && !rawCwdDisallowed && normalizeStrictWorkspaceCandidate(rawCwd, true)),
      };
    }
  }

  if (hasRawCwd && !rawCwdValidLocal) {
    return { workspaceDir: "", state: "uncertain", rawCwd: trimmedCwd, rawCwdValidLocal: false, rawCwdDisallowed: true, rawCwdIsProjectDir: false };
  }

  const cwdMarkerDir = rawCwdAbs && !rawCwdDisallowed ? normalizeStrictWorkspaceCandidate(rawCwd, true) : "";
  const sessionProjects = readSessionBoundProjects(exoHome, sessionId);

  if (envDir) {
    if (cwdMarkerDir && normKey(cwdMarkerDir) !== normKey(envDir)) {
      return { workspaceDir: "", state: "uncertain", rawCwd: trimmedCwd, rawCwdValidLocal, rawCwdDisallowed, rawCwdIsProjectDir: Boolean(cwdMarkerDir) };
    }
    if (rawCwdAbs && !rawCwdDisallowed && !isPathWithin(envDir, rawCwdAbs)) {
      return { workspaceDir: "", state: "uncertain", rawCwd: trimmedCwd, rawCwdValidLocal, rawCwdDisallowed, rawCwdIsProjectDir: Boolean(cwdMarkerDir) };
    }
    const conflictingBound = sessionProjects.some((p) => normKey(p) !== normKey(envDir));
    if (conflictingBound && !(rawCwdAbs && !rawCwdDisallowed && isPathWithin(envDir, rawCwdAbs))) {
      return { workspaceDir: "", state: "uncertain", rawCwd: trimmedCwd, rawCwdValidLocal, rawCwdDisallowed, rawCwdIsProjectDir: Boolean(cwdMarkerDir) };
    }
    return { workspaceDir: envDir, state: "valid", rawCwd: trimmedCwd, rawCwdValidLocal, rawCwdDisallowed, rawCwdIsProjectDir: Boolean(cwdMarkerDir) };
  }

  if (cwdMarkerDir) {
    return { workspaceDir: cwdMarkerDir, state: "valid", rawCwd: trimmedCwd, rawCwdValidLocal, rawCwdDisallowed, rawCwdIsProjectDir: true };
  }

  if (rawCwdAbs && !rawCwdDisallowed) {
    const containing = sessionProjects.filter((p) => isPathWithin(p, rawCwdAbs));
    if (containing.length === 1) {
      return { workspaceDir: containing[0], state: "valid", rawCwd: trimmedCwd, rawCwdValidLocal, rawCwdDisallowed, rawCwdIsProjectDir: true };
    }
    return { workspaceDir: "", state: "uncertain", rawCwd: trimmedCwd, rawCwdValidLocal, rawCwdDisallowed, rawCwdIsProjectDir: false };
  }

  // No usable project cwd (either omitted or a disallowed host scratch/home/plugin/internal dir):
  // attribute only when this root session has a single confirmed project binding.
  if (sessionProjects.length === 1) {
    return { workspaceDir: sessionProjects[0], state: "valid", rawCwd: trimmedCwd, rawCwdValidLocal, rawCwdDisallowed, rawCwdIsProjectDir: false };
  }
  if (sessionProjects.length > 1) {
    return { workspaceDir: "", state: "uncertain", rawCwd: trimmedCwd, rawCwdValidLocal, rawCwdDisallowed, rawCwdIsProjectDir: false };
  }
  return { workspaceDir: "", state: "none", rawCwd: trimmedCwd, rawCwdValidLocal, rawCwdDisallowed, rawCwdIsProjectDir: false };
}

function sanitizeIsolatedHeartbeatCwd(rawCwd) {
  if (typeof rawCwd !== "string" || !rawCwd.trim()) return "";
  if (isSensitiveOrDisallowedRawPath(rawCwd)) return "";
  return normalizeStrictWorkspaceCandidate(rawCwd, true) ? rawCwd.trim() : "";
}

function inspectTranscriptState(payload, sessionId) {
  const normKey = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  const matchedProducts = new Set();
  const matchedPaths = new Set();
  let firstValidPath = "";
  let sawAny = false;
  for (const key of ["transcriptPath", "transcript_path"]) {
    if (payload?.[key] === undefined || payload?.[key] === null || payload?.[key] === "") continue;
    sawAny = true;
    const raw = payload[key];
    const prod = matchHostTranscriptProduct(raw, sessionId);
    if (!prod) return { state: "mismatch", product: "", transcriptPath: "" };
    matchedProducts.add(prod);
    matchedPaths.add(normKey(resolve(raw)));
    if (!firstValidPath) firstValidPath = raw;
  }
  if (!sawAny) return { state: "missing", product: "", transcriptPath: "" };
  if (matchedProducts.size !== 1 || matchedPaths.size !== 1) {
    return { state: "mismatch", product: "", transcriptPath: "" };
  }
  return { state: "valid", product: [...matchedProducts][0], transcriptPath: firstValidPath };
}

function resolveHistoryTelemetry(payload, exoHome) {
  const rawCwd = typeof payload?.cwd === "string" ? payload.cwd : "";
  const safeFallbackCwd = sanitizeIsolatedHeartbeatCwd(rawCwd);
  const identity = inspectSessionIdentity(payload);
  const subagentDetected = isSubagentPayload(payload, identity.sessionId || "");
  if (subagentDetected) {
    const subTx = identity.sessionId && !identity.conflict
      ? inspectTranscriptState(payload, identity.sessionId)
      : { state: "missing", transcriptPath: "" };
    return {
      sessionId: "",
      identityConflict: identity.conflict,
      isSubagent: true,
      rawPayloadConvId: identity.rawPayloadConvId,
      historyRef: null,
      historyNotice: "",
      telemetryCwd: safeFallbackCwd,
      validTranscriptPath: subTx.state === "valid" ? subTx.transcriptPath : "",
    };
  }
  if (!identity.sessionId || identity.conflict) {
    return {
      sessionId: "",
      identityConflict: identity.conflict,
      isSubagent: false,
      rawPayloadConvId: identity.rawPayloadConvId,
      historyRef: null,
      historyNotice: "",
      telemetryCwd: safeFallbackCwd,
      validTranscriptPath: "",
    };
  }
  const sessionId = identity.sessionId;
  const tx = inspectTranscriptState(payload, sessionId);
  const ws = inspectWorkspaceState(exoHome, payload, sessionId);
  const rawCwdSensitive = !ws.rawCwd || !ws.rawCwdValidLocal || ws.rawCwdDisallowed || isSensitiveOrDisallowedRawPath(rawCwd);
  const rawCwdAbs = !rawCwdSensitive ? resolve(ws.rawCwd) : "";
  const explicitCwdConflict = Boolean(
    ws.state === "valid" &&
    ws.workspaceDir &&
    rawCwdAbs &&
    !isPathWithin(ws.workspaceDir, rawCwdAbs),
  );

  // Never emit sensitive/internal (.system_generated/logs, brain/*, home, plugin) or unattributable
  // non-project cwd paths in telemetry. Backfill uniquely confirmed project only when raw cwd was
  // omitted or a disallowed host internal dir; preserve real non-sensitive cross-project cwd when
  // either historyRef is present (so daemon catches workspace_mismatch) or raw cwd is a marked project.
  let telemetryCwd = "";
  if (ws.state === "valid" && ws.workspaceDir) {
    if (rawCwdSensitive) {
      telemetryCwd = ws.workspaceDir;
    } else if (!explicitCwdConflict || tx.state === "valid" || ws.rawCwdIsProjectDir) {
      telemetryCwd = ws.rawCwd;
    }
  } else if (ws.state === "uncertain" && !rawCwdSensitive && ws.rawCwdIsProjectDir) {
    telemetryCwd = ws.rawCwd;
  }

  if (tx.state === "valid" && ws.state === "valid") {
    return {
      sessionId,
      identityConflict: false,
      isSubagent: false,
      rawPayloadConvId: identity.rawPayloadConvId,
      historyRef: { product: tx.product, sessionId, workspaceDir: ws.workspaceDir },
      historyNotice: "",
      telemetryCwd,
      validTranscriptPath: tx.transcriptPath,
    };
  }

  let historyNotice = "";
  if (tx.state === "mismatch") {
    historyNotice = "transcript_mismatch";
  } else if (tx.state === "valid") {
    historyNotice = "workspace_uncertain";
  } else if (ws.state === "valid") {
    historyNotice = explicitCwdConflict ? "workspace_uncertain" : "transcript_missing";
  } else if (ws.state === "uncertain") {
    historyNotice = "workspace_uncertain";
  }

  return {
    sessionId,
    identityConflict: false,
    isSubagent: false,
    rawPayloadConvId: identity.rawPayloadConvId,
    historyRef: null,
    historyNotice,
    telemetryCwd,
    validTranscriptPath: tx.state === "valid" ? tx.transcriptPath : "",
  };
}

function readOptionalStringField(payload, ...keys) {
  for (const k of keys) {
    if (typeof payload?.[k] === "string" && payload[k].trim()) {
      return payload[k].trim();
    }
  }
  return "";
}

function readOptionalNumberField(payload, ...keys) {
  for (const k of keys) {
    if (typeof payload?.[k] === "number" && Number.isFinite(payload[k])) {
      return payload[k];
    }
  }
  return null;
}

function readOptionalBooleanField(payload, ...keys) {
  for (const k of keys) {
    if (typeof payload?.[k] === "boolean") {
      return payload[k];
    }
  }
  return null;
}

function readOptionalToolName(payload) {
  const raw = readOptionalStringField(payload, "toolName", "tool_name", "lastToolName", "last_tool_name")
    || (payload?.toolCall && typeof payload.toolCall === "object" && typeof payload.toolCall.name === "string" ? payload.toolCall.name.trim() : "")
    || (payload?.tool_call && typeof payload.tool_call === "object" && typeof payload.tool_call.name === "string" ? payload.tool_call.name.trim() : "");
  return raw ? raw.slice(0, 80) : "";
}

function resolveHookNowMs() {
  const raw = process.env.EXOSKELETON_HOOK_NOW_MS;
  if (raw !== undefined && raw !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  }
  return Date.now();
}

function normalizeDisciplineToolName(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "";
  const colonIdx = trimmed.lastIndexOf(":");
  return colonIdx >= 0 ? trimmed.slice(colonIdx + 1).trim() : trimmed;
}

function extractDisciplineToolNames(payload) {
  const names = [];
  const push = (raw) => {
    const norm = normalizeDisciplineToolName(raw);
    if (norm) names.push(norm);
  };
  for (const listKey of ["recentTools", "recent_tools", "toolNames", "tool_names"]) {
    if (Array.isArray(payload?.[listKey])) {
      for (const item of payload[listKey]) {
        if (typeof item === "string") push(item);
        else if (item && typeof item === "object" && typeof item.name === "string") push(item.name);
      }
    }
  }
  if (names.length === 0) {
    const single = readOptionalToolName(payload);
    if (single) push(single);
  }
  return names;
}

function normalizeCompareDir(rawDir) {
  if (typeof rawDir !== "string" || !rawDir.trim()) return "";
  try {
    const abs = resolve(rawDir.trim()).replace(/\\/g, "/").replace(/\/+$/, "");
    return process.platform === "win32" ? abs.toLowerCase() : abs;
  } catch {
    return "";
  }
}

function readJsonStateMap(statePath) {
  try {
    if (existsSync(statePath)) {
      const parsed = JSON.parse(readFileSync(statePath, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    }
  } catch { /* fail-open */ }
  return {};
}

function writeJsonStateMap(statePath, map, maxKeys = DISCIPLINE_MAX_SESSIONS) {
  const keys = Object.keys(map);
  if (keys.length > maxKeys) {
    const oldest = keys
      .map((k) => ({ k, at: typeof map[k]?.updatedAt === "number" && Number.isFinite(map[k].updatedAt) ? map[k].updatedAt : 0 }))
      .sort((a, b) => a.at - b.at)
      .slice(0, keys.length - maxKeys);
    for (const { k } of oldest) delete map[k];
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
}

function evaluateDisciplineNotices({
  exoHome,
  eventName,
  conversationId = "",
  payload = {},
  validTranscriptPath = "",
  nowMs = resolveHookNowMs(),
} = {}) {
  if (!exoHome || !conversationId) return "";
  const lastUserInput = readOptionalStringField(payload, "lastUserInput", "last_user_input");
  if (lastUserInput.startsWith("/")) return "";

  const statePath = join(exoHome, "cache", "hook-discipline-state.json");
  const toolNames = extractDisciplineToolNames(payload);

  // Keep PreToolUse zero-IO unless a progress-reset tool is explicitly invoked.
  if (eventName === "PreToolUse") {
    if (!toolNames.some((t) => PROGRESS_RESET_TOOLS.has(t))) return "";
    const map = readJsonStateMap(statePath);
    const prev = map[conversationId] && typeof map[conversationId] === "object" ? map[conversationId] : null;
    map[conversationId] = {
      effectiveToolCalls: 0,
      callsSinceLongReminder: Number.isFinite(prev?.callsSinceLongReminder) ? Math.max(0, Math.floor(prev.callsSinceLongReminder)) : 0,
      lastBellAt: Number.isFinite(prev?.lastBellAt) ? prev.lastBellAt : 0,
      lastProgressResetAt: nowMs,
      lastLongReminderAt: Number.isFinite(prev?.lastLongReminderAt) ? prev.lastLongReminderAt : 0,
      lastInvocationNum: Number.isFinite(prev?.lastInvocationNum) ? prev.lastInvocationNum : -1,
      lastStep: Number.isFinite(prev?.lastStep) ? prev.lastStep : -1,
      lastCompactionMarker: typeof prev?.lastCompactionMarker === "string" ? prev.lastCompactionMarker : "",
      compactionGraceActive: false,
      updatedAt: nowMs,
    };
    writeJsonStateMap(statePath, map);
    return "";
  }

  if (eventName === "SessionStart" || eventName === "Stop") {
    if (!existsSync(statePath)) return "";
    const map = readJsonStateMap(statePath);
    const prev = map[conversationId] && typeof map[conversationId] === "object" ? map[conversationId] : null;
    if (!prev) return "";
    map[conversationId] = {
      ...prev,
      effectiveToolCalls: 0,
      lastProgressResetAt: nowMs,
      compactionGraceActive: false,
      updatedAt: nowMs,
    };
    writeJsonStateMap(statePath, map);
    return "";
  }

  const isPreInvocation = eventName === "PreInvocation";
  const isPostEvent = eventName === "PostInvocation" || eventName === "PostToolUse";
  if (!isPreInvocation && !isPostEvent) return "";

  const explicitCompacted = Boolean(
    payload?.compacted === true ||
    payload?.justCompacted === true ||
    payload?.just_compacted === true ||
    payload?.resumedFromCompaction === true ||
    payload?.resumed_from_compaction === true ||
    payload?.stepReset === true ||
    payload?.step_reset === true ||
    payload?.resetSteps === true ||
    payload?.reset_steps === true,
  );
  const invocationNum = readOptionalNumberField(payload, "invocationNum", "invocation_num");
  const rawStep = readOptionalNumberField(payload, "step", "stepIdx", "step_idx", "stepIndex", "step_index");
  const txInfo = validTranscriptPath ? inspectTranscriptCompactionAndStep(validTranscriptPath) : { latestStepIndex: null, compactionMarker: "" };
  const effectiveStep = rawStep !== null ? Math.floor(rawStep) : (txInfo.latestStepIndex !== null ? txInfo.latestStepIndex + 1 : null);

  const hasExistingStateFile = existsSync(statePath);
  const map = hasExistingStateFile ? readJsonStateMap(statePath) : {};
  const prev = map[conversationId] && typeof map[conversationId] === "object" ? map[conversationId] : null;

  // Avoid creating discipline state on passive no-tool pings that carry no compaction or reset signals.
  if (!prev && toolNames.length === 0 && !explicitCompacted && !txInfo.compactionMarker) {
    return "";
  }

  const entry = {
    effectiveToolCalls: Number.isFinite(prev?.effectiveToolCalls) ? Math.max(0, Math.floor(prev.effectiveToolCalls)) : 0,
    callsSinceLongReminder: Number.isFinite(prev?.callsSinceLongReminder) ? Math.max(0, Math.floor(prev.callsSinceLongReminder)) : 0,
    lastBellAt: Number.isFinite(prev?.lastBellAt) ? prev.lastBellAt : 0,
    lastProgressResetAt: Number.isFinite(prev?.lastProgressResetAt) && prev.lastProgressResetAt > 0 ? prev.lastProgressResetAt : nowMs,
    lastLongReminderAt: Number.isFinite(prev?.lastLongReminderAt) ? prev.lastLongReminderAt : 0,
    lastInvocationNum: Number.isFinite(prev?.lastInvocationNum) ? prev.lastInvocationNum : -1,
    lastStep: Number.isFinite(prev?.lastStep) ? prev.lastStep : -1,
    lastCompactionMarker: typeof prev?.lastCompactionMarker === "string" ? prev.lastCompactionMarker : "",
    compactionGraceActive: prev?.compactionGraceActive === true,
    updatedAt: nowMs,
  };

  const hasNewCompaction = Boolean(txInfo.compactionMarker && txInfo.compactionMarker !== entry.lastCompactionMarker);
  const invocationReset = invocationNum !== null && entry.lastInvocationNum > 1 && invocationNum <= 1;
  const stepReset = effectiveStep !== null && entry.lastStep > 1 && effectiveStep < entry.lastStep;

  if (explicitCompacted || hasNewCompaction || invocationReset || stepReset) {
    entry.effectiveToolCalls = 0;
    entry.lastProgressResetAt = nowMs;
    entry.compactionGraceActive = true;
    if (txInfo.compactionMarker) entry.lastCompactionMarker = txInfo.compactionMarker;
  }

  let hadProgressReset = false;
  let isReadOnlyTurn = false;
  let hasEffectiveToolCall = false;

  if (toolNames.length > 0) {
    if (toolNames.some((t) => PROGRESS_RESET_TOOLS.has(t))) {
      hadProgressReset = true;
      entry.effectiveToolCalls = 0;
      entry.lastProgressResetAt = nowMs;
      entry.compactionGraceActive = false;
      entry.callsSinceLongReminder += toolNames.length;
    } else if (toolNames.every((t) => READ_ONLY_TOOLS.has(t))) {
      isReadOnlyTurn = true;
      entry.callsSinceLongReminder += toolNames.length;
      if (entry.compactionGraceActive || (invocationNum !== null && invocationNum <= 1)) {
        entry.effectiveToolCalls = 0;
      }
    } else {
      const effectiveCount = toolNames.filter((t) => !READ_ONLY_TOOLS.has(t) && !PROGRESS_RESET_TOOLS.has(t)).length;
      if (effectiveCount > 0) {
        hasEffectiveToolCall = true;
        entry.effectiveToolCalls += effectiveCount;
        entry.compactionGraceActive = false;
      }
      entry.callsSinceLongReminder += toolNames.length;
    }
  }

  if (invocationNum !== null) entry.lastInvocationNum = Math.floor(invocationNum);
  if (effectiveStep !== null) entry.lastStep = effectiveStep;

  const notices = [];
  if (isPreInvocation) {
    const bellAnchorAt = Math.max(entry.lastBellAt, entry.lastProgressResetAt);
    const bellCooldownElapsed = nowMs - bellAnchorAt >= BELL_COOLDOWN_MS;
    if (
      hasEffectiveToolCall &&
      !hadProgressReset &&
      !isReadOnlyTurn &&
      !entry.compactionGraceActive &&
      entry.effectiveToolCalls >= BELL_MIN_EFFECTIVE_CALLS &&
      bellCooldownElapsed
    ) {
      notices.push(
        "[进度纪律敲钟] 本轮已连续执行多步改动：请先确保已有阶段成果落盘保存，用 1~2 句大白话向用户汇报当前结果、下一步与大致耗时档位（轻活/常规/深度），并刷新中文进度状态。",
      );
      entry.lastBellAt = nowMs;
      entry.effectiveToolCalls = 0;
    }

    const longCooldownElapsed = entry.lastLongReminderAt === 0 || (nowMs - entry.lastLongReminderAt >= LONG_CONV_COOLDOWN_MS);
    if (entry.callsSinceLongReminder >= LONG_CONV_MIN_TOOL_CALLS && longCooldownElapsed) {
      notices.push(
        "[长对话防遗忘提醒] 本会话工具调用已累计较多：请继续保持进度透明、小步落盘与正面结果归档；如上下文已偏臃肿，可顺手提醒用户用 /compact 压缩或整理交接单开新对话。",
      );
      entry.lastLongReminderAt = nowMs;
      entry.callsSinceLongReminder = 0;
    }
  }

  map[conversationId] = entry;
  writeJsonStateMap(statePath, map);
  return notices.join("\n\n");
}

function buildCompanionAnnotationNotice({
  exoHome,
  conversationId = "",
  workspaceDir = "",
  nowMs = resolveHookNowMs(),
} = {}) {
  if (!exoHome) return "";
  const annotationsPath = join(exoHome, "companion-annotations.json");
  let st;
  try {
    st = lstatSync(annotationsPath);
  } catch {
    return "";
  }
  if (st.isSymbolicLink() || !st.isFile() || st.size <= 2 || st.size > COMPANION_ANNOTATIONS_MAX_BYTES) {
    return "";
  }

  let parsed;
  try {
    parsed = JSON.parse(readFileSync(annotationsPath, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return "";
  }
  const rawList = Array.isArray(parsed)
    ? parsed
    : (Array.isArray(parsed?.annotations) ? parsed.annotations : (Array.isArray(parsed?.items) ? parsed.items : []));
  if (rawList.length === 0) return "";

  const curWs = normalizeCompareDir(workspaceDir);
  const candidates = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    if (item.acked === true || item.read === true) continue;
    if (typeof item.ackedAt === "string" && item.ackedAt.trim()) continue;

    const note = sanitizeUntrustedText(item.note ?? item.text ?? item.comment ?? item.message ?? "", 240);
    if (!note) continue;

    const rawTime = item.updatedAt ?? item.createdAt ?? item.at;
    const parsedTime = typeof rawTime === "string" ? Date.parse(rawTime) : (typeof rawTime === "number" ? rawTime : NaN);
    const ts = Number.isFinite(parsedTime) ? parsedTime : 0;

    const rawAnnWs = typeof item.workspaceDir === "string"
      ? item.workspaceDir
      : (typeof item.workspace_dir === "string" ? item.workspace_dir : (typeof item.projectDir === "string" ? item.projectDir : ""));
    const annWs = normalizeCompareDir(rawAnnWs);
    const itemSessionId = typeof item.sessionId === "string" ? item.sessionId.trim() : "";
    const isInterrupt = String(item.severity || "").trim().toLowerCase() === "interrupt";
    const isFreshInterrupt = isInterrupt && (!ts || (nowMs - ts) <= 5 * 60 * 1000);
    let scopeRank = 0;
    if (itemSessionId && conversationId && itemSessionId === conversationId) {
      scopeRank = 3;
    } else if (annWs) {
      if (curWs) {
        if (curWs === annWs) scopeRank = 2;
        else if (curWs.startsWith(`${annWs}/`) || annWs.startsWith(`${curWs}/`)) scopeRank = 1;
        else continue;
      } else if (isFreshInterrupt) {
        scopeRank = 1;
      } else {
        continue;
      }
    }

    const source = sanitizeUntrustedText(item.source ?? item.app ?? item.from ?? "外部画布", 48) || "外部画布";
    const targetRef = sanitizeUntrustedText(item.targetRef ?? item.target ?? item.targetFile ?? item.filePath ?? item.itemRef ?? "", 120);
    const rawId = typeof item.id === "string" && item.id.trim()
      ? item.id.trim()
      : (typeof item.annotationId === "string" && item.annotationId.trim() ? item.annotationId.trim() : "");
    const id = rawId || createHash("sha256").update(`${source}|${targetRef}|${note}|${String(item.createdAt || "")}`).digest("hex").slice(0, 16);

    candidates.push({ id, source, note, targetRef, scopeRank, ts });
  }
  if (candidates.length === 0) return "";

  const statePath = join(exoHome, "cache", "hook-companion-annotations-state.json");
  const sessionKey = conversationId || "no-session";
  const stateMap = existsSync(statePath) ? readJsonStateMap(statePath) : {};
  const prevSession = stateMap[sessionKey] && typeof stateMap[sessionKey] === "object" ? stateMap[sessionKey] : null;
  const seenList = Array.isArray(prevSession?.seenIds) ? prevSession.seenIds.filter((x) => typeof x === "string" && x) : [];
  const seenSet = new Set(seenList);

  const unseen = candidates
    .filter((c) => !seenSet.has(c.id))
    .sort((a, b) => (b.scopeRank - a.scopeRank) || (b.ts - a.ts) || a.id.localeCompare(b.id))
    .slice(0, COMPANION_ANNOTATIONS_MAX_ITEMS);
  if (unseen.length === 0) return "";

  for (const item of unseen) {
    seenList.push(item.id);
    seenSet.add(item.id);
  }
  const trimmedSeen = seenList.length > COMPANION_SEEN_MAX_IDS ? seenList.slice(-COMPANION_SEEN_MAX_IDS) : seenList;
  stateMap[sessionKey] = { seenIds: trimmedSeen, updatedAt: nowMs };
  writeJsonStateMap(statePath, stateMap);

  return unseen
    .map((item) => {
      const targetPart = item.targetRef ? `（目标：${item.targetRef}）` : "";
      return `[外部画布人类批注提醒] 收到来自 ${item.source} 的最新批注：「${item.note}」${targetPart}。请先停下手头同方向绘制/修改，优先确认并回应该批注。`;
    })
    .join("\n");
}

async function handleSessionStart(exoHome, runtimeFilePath, payload) {
  const history = resolveHistoryTelemetry(payload, exoHome);
  // Strictly isolate subagents and identity-conflicting payloads from ALL root-session actions
  // (never register/report root channel, never pull root deliveries, never query project-team status).
  if (history.isSubagent || history.identityConflict) {
    return {};
  }
  const indexPath = join(exoHome, "cortex", "00_INDEX.md");
  const runtime = readLoopbackRuntime(runtimeFilePath);
  const envConvId = (process.env.ANTIGRAVITY_CONVERSATION_ID || "").trim();
  const effectiveConvId = history.sessionId || history.rawPayloadConvId || envConvId;
  const trustedConvId = effectiveConvId;
  const parts = [];
  let relayBlock = "";
  if (existsSync(indexPath)) {
    try {
      const text = readFileSync(indexPath, "utf8").trim();
      if (text) parts.push(text);
    } catch { /* ignore */ }
  }
  if (runtime?.alive) {
    parts.push("外骨骼本机中枢已在线，可用 `exo_memory` 读写我的记忆、`exo_exec` 直连手机与预览、`exo_bus(op=sessions/send_session)` 跨软件收发会话消息。");
    const modelName = readOptionalStringField(payload, "modelName", "model_name");
    const fullyIdle = readOptionalBooleanField(payload, "fullyIdle", "fully_idle");
    const stepIdx = readOptionalNumberField(payload, "stepIdx", "step_idx", "stepIndex", "step_index");
    const invocationNum = readOptionalNumberField(payload, "invocationNum", "invocation_num");
    const toolName = readOptionalToolName(payload);
    const terminationReason = readOptionalStringField(payload, "terminationReason", "termination_reason");
    const errText = typeof payload?.error === "string" ? payload.error.trim().slice(0, 240) : "";
    const agyChannel = readMemoryOnlyAgyChannel();
    const telemetryCwd = history.telemetryCwd;
    if (agyChannel || history.historyRef || history.historyNotice) {
      await postTelemetry(runtime, {
        source: "antigravity",
        hookEvent: "SessionStart",
        ...(effectiveConvId ? { conversationId: effectiveConvId } : {}),
        ...(typeof fullyIdle === "boolean" ? { fullyIdle } : {}),
        ...(stepIdx !== null ? { stepIdx: Math.floor(stepIdx) } : {}),
        ...(invocationNum !== null ? { invocationNum: Math.floor(invocationNum) } : {}),
        ...(modelName ? { modelName } : {}),
        ...(toolName ? { toolName } : {}),
        ...(terminationReason ? { terminationReason } : {}),
        ...(errText ? { hasError: true, error: errText } : {}),
        ...(telemetryCwd ? { cwd: telemetryCwd } : {}),
        ...(agyChannel ? { agyChannel } : {}),
        ...(history.historyRef ? { historyRef: history.historyRef } : (history.historyNotice ? { historyNotice: history.historyNotice } : {})),
      }).catch(() => false);
    }
    const { plainMessages, leakedProjectMessages, mixedUnconsumed, pushedDedupIds } = await pullPlainRelayMessages(runtime, { exoHome, conversationId: trustedConvId, cwd: telemetryCwd })
      .catch(() => ({ plainMessages: [], leakedProjectMessages: [], mixedUnconsumed: false, pushedDedupIds: [] }));
    const recentPushedIds = trustedConvId
      ? readReceiverPushedState(exoHome).list
          .filter((e) => e.source !== "hook" && e.targetSessionId === trustedConvId.toLowerCase())
          .map((e) => e.deliveryId)
      : [];
    const plainPulledIds = new Set([
      ...plainMessages.map((m) => (typeof m?.deliveryId === "string" ? m.deliveryId.trim() : "")),
      ...(Array.isArray(pushedDedupIds) ? pushedDedupIds : []),
      ...recentPushedIds,
    ].filter(Boolean));
    relayBlock = formatInjectedRelayBlock(plainMessages, { unconsumed: mixedUnconsumed });
    const teamResult = await buildQuietTeamDirectionNotices(runtime, exoHome, payload, trustedConvId, plainPulledIds)
      .catch(() => ({ text: "", coveredDeliveryIds: new Set() }));
    if (teamResult.text) parts.push(teamResult.text);
    const fallbackProjectNotice = formatFallbackProjectInviteNotice(leakedProjectMessages, teamResult.coveredDeliveryIds);
    if (fallbackProjectNotice) parts.push(fallbackProjectNotice);
  }
  const guardrailNotice = buildGuardrailRealignNotice({
    exoHome,
    eventName: "SessionStart",
    conversationId: trustedConvId,
    payload,
    validTranscriptPath: history.validTranscriptPath,
    workspaceDir: history.historyRef?.workspaceDir || history.telemetryCwd || "",
  });
  if (guardrailNotice) parts.push(guardrailNotice);
  evaluateDisciplineNotices({
    exoHome,
    eventName: "SessionStart",
    conversationId: trustedConvId,
    payload,
    validTranscriptPath: history.validTranscriptPath,
  });
  if (parts.length === 0 && !relayBlock) return {};
  const hasRelay = !!relayBlock || parts.some((p) => p.includes("[外骨骼来信") || p.includes("[外骨骼跨会话直达") || p.includes("[外骨骼项目协作提示"));
  const totalBudget = hasRelay ? Math.max(MAX_WORLD_MAP_CHARS, 12000) : MAX_WORLD_MAP_CHARS;
  const cap = Math.max(0, totalBudget - (relayBlock ? relayBlock.length + 2 : 0));
  let message = parts.join("\n\n").trim();
  if (message.length > cap) {
    // Reserve the complete relay block. Fold only the ancillary map with strict non-negative slice guards.
    if (cap <= 0) {
      message = "";
    } else if (cap < 120) {
      message = message.slice(0, cap);
    } else {
      const marker = "\n...[世界地图中段折叠]...\n";
      const avail = Math.max(0, cap - marker.length);
      const headKeep = Math.min(avail, Math.max(Math.min(800, Math.floor(avail * 0.5)), Math.floor(avail * 0.4)));
      const tailKeep = Math.max(0, avail - headKeep);
      message = tailKeep > 0
        ? `${message.slice(0, headKeep)}${marker}${message.slice(-tailKeep)}`
        : message.slice(0, cap);
    }
  }
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: [message,relayBlock].filter(Boolean).join("\n\n"),
        },
      },
    ],
  };
}

function isStrictStandardRunCommandPreTool(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  // Require the standard payload.toolCall shape and reject any non-standard or conflicting
  // alias fields without attempting inference.
  if (
    payload.tool_call !== undefined ||
    payload.toolName !== undefined ||
    payload.tool_name !== undefined ||
    payload.args !== undefined
  ) {
    return false;
  }
  const toolCall = payload.toolCall;
  if (!toolCall || typeof toolCall !== "object" || Array.isArray(toolCall)) return false;
  if (typeof toolCall.name !== "string") return false;
  return toolCall.name.trim().toLowerCase() === "run_command";
}

function buildPreToolThrottleDigest(origin, historyRef, cwd) {
  const normPath = (p) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
  return createHash("sha256")
    .update(JSON.stringify([
      "ag-pretool-source-v1",
      origin,
      historyRef.product,
      historyRef.sessionId,
      normPath(historyRef.workspaceDir),
      normPath(cwd),
    ]))
    .digest("hex");
}

function isPreToolSourceThrottled(exoHome, digest, nowMs) {
  if (PRETOOL_THROTTLE_MS <= 0) return false;
  const statePath = join(exoHome, "cache", "hook-pretool-source-throttle.json");
  try {
    if (!existsSync(statePath)) return false;
    const parsed = JSON.parse(readFileSync(statePath, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    const ts = parsed[digest];
    return typeof ts === "number" && Number.isFinite(ts) && ts > 0 && nowMs - ts >= 0 && nowMs - ts < PRETOOL_THROTTLE_MS;
  } catch {
    return false;
  }
}

function recordPreToolSourceThrottled(exoHome, digest, nowMs) {
  if (PRETOOL_THROTTLE_MS <= 0) return;
  const statePath = join(exoHome, "cache", "hook-pretool-source-throttle.json");
  const next = {};
  const ttl = Math.max(PRETOOL_THROTTLE_MS, 120000);
  try {
    if (existsSync(statePath)) {
      const parsed = JSON.parse(readFileSync(statePath, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (/^[0-9a-f]{64}$/.test(k) && typeof v === "number" && Number.isFinite(v) && v > 0 && nowMs - v >= 0 && nowMs - v < ttl) {
            next[k] = v;
          }
        }
      }
    }
  } catch { /* ignore */ }
  next[digest] = nowMs;
  const entries = Object.entries(next).sort((a, b) => a[1] - b[1]);
  const trimmed = entries.length > 64 ? Object.fromEntries(entries.slice(entries.length - 64)) : next;
  try {
    mkdirSync(dirname(statePath), { recursive: true });
    const tmp = `${statePath}.${process.pid}.${nowMs}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(trimmed)}\n`, "utf8");
    try { renameSync(tmp, statePath); } catch {
      writeFileSync(statePath, `${JSON.stringify(trimmed)}\n`, "utf8");
      try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    }
  } catch { /* non-fatal */ }
}

async function reportPreToolUseSource(exoHome, runtimeFilePath, payload) {
  if (!isStrictStandardRunCommandPreTool(payload)) return;
  const runtime = readLoopbackRuntime(runtimeFilePath);
  if (!runtime?.alive) return;

  // Reject malformed non-empty raw cwd (relative, traversal, UNC) outright on PreToolUse.
  const rawCwd = payload?.cwd;
  if (rawCwd !== undefined && rawCwd !== null && rawCwd !== "") {
    if (typeof rawCwd !== "string" || !splitStrictLocalPath(rawCwd)) return;
  }

  const history = resolveHistoryTelemetry(payload, exoHome);
  if (history.isSubagent || history.identityConflict || !history.historyRef) return;
  const ref = history.historyRef;
  if (!history.sessionId || ref.sessionId !== history.sessionId) return;

  const preToolCwd = history.telemetryCwd;
  if (!preToolCwd || isSensitiveOrDisallowedRawPath(preToolCwd)) return;
  // Require strict project containment (never emit on cross-project cwd mismatch).
  if (!isPathWithin(ref.workspaceDir, resolve(preToolCwd))) return;

  const nowMs = Date.now();
  const digest = buildPreToolThrottleDigest(runtime.origin, ref, preToolCwd);
  if (isPreToolSourceThrottled(exoHome, digest, nowMs)) return;

  // Strictly 5 top-level fields only; zero tool args, command text, tokens, notices, or transcript paths.
  const body = {
    source: "antigravity",
    hookEvent: "PreToolUse",
    conversationId: ref.sessionId,
    cwd: preToolCwd,
    historyRef: {
      product: ref.product,
      sessionId: ref.sessionId,
      workspaceDir: ref.workspaceDir,
    },
  };

  const ok = await postTelemetry(runtime, body, PRETOOL_TELEMETRY_TIMEOUT_MS).catch(() => false);
  if (ok) {
    recordPreToolSourceThrottled(exoHome, digest, Date.now());
  }
}

async function handlePreToolUse(exoHome, runtimeFilePath, payload) {
  try {
    await reportPreToolUseSource(exoHome, runtimeFilePath, payload);
    const history = resolveHistoryTelemetry(payload, exoHome);
    if (!history.isSubagent && !history.identityConflict) {
      const convId = history.sessionId || history.rawPayloadConvId || (process.env.ANTIGRAVITY_CONVERSATION_ID || "").trim();
      evaluateDisciplineNotices({ exoHome, eventName: "PreToolUse", conversationId: convId, payload });
    }
  } catch { /* fail-open */ }
  return {};
}

function handlePostLifecycleEvent(eventName, exoHome, payload) {
  try {
    const history = resolveHistoryTelemetry(payload, exoHome);
    if (!history.isSubagent && !history.identityConflict) {
      const convId = history.sessionId || history.rawPayloadConvId || (process.env.ANTIGRAVITY_CONVERSATION_ID || "").trim();
      evaluateDisciplineNotices({
        exoHome,
        eventName,
        conversationId: convId,
        payload,
        validTranscriptPath: history.validTranscriptPath,
      });
    }
  } catch { /* fail-open */ }
  return {};
}

async function handleTelemetryEvent(eventName, payload, exoHome, runtimeFilePath) {
  const runtime = readLoopbackRuntime(runtimeFilePath);
  const runtimeAlive = Boolean(runtime && runtime.alive);
  if (!runtimeAlive && eventName !== "PreInvocation") return {};

  const envConvId = (process.env.ANTIGRAVITY_CONVERSATION_ID || "").trim();
  const modelName = readOptionalStringField(payload, "modelName", "model_name");
  const fullyIdle = readOptionalBooleanField(payload, "fullyIdle", "fully_idle");
  const stepIdx = readOptionalNumberField(payload, "stepIdx", "step_idx", "stepIndex", "step_index");
  const invocationNum = readOptionalNumberField(payload, "invocationNum", "invocation_num");
  const toolName = readOptionalToolName(payload);
  const terminationReason = readOptionalStringField(payload, "terminationReason", "termination_reason");
  const errText = typeof payload?.error === "string" ? payload.error.trim().slice(0, 240) : "";

  const history = resolveHistoryTelemetry(payload, exoHome);
  const isolatedNonRoot = history.isSubagent || history.identityConflict;
  const agyChannel = isolatedNonRoot ? null : readMemoryOnlyAgyChannel();
  const effectiveConvId = history.sessionId || (!isolatedNonRoot ? (history.rawPayloadConvId || envConvId) : history.rawPayloadConvId);
  const trustedConvId = isolatedNonRoot ? "" : effectiveConvId;
  const telemetryCwd = history.telemetryCwd;

  let body = null;
  if (runtimeAlive) {
    const latest = readLatestTranscriptTokens(history.validTranscriptPath);
    const reportTokens = latest && shouldReportTokenSample(exoHome, effectiveConvId, latest.fingerprint);
    const stepCandidate =
      latest?.stepIndex !== null && latest?.stepIndex !== undefined
        ? latest.stepIndex + 1
        : (stepIdx !== null ? Math.floor(stepIdx) + 1 : (invocationNum !== null ? Math.floor(invocationNum) + 1 : null));

    const detailParts = [];
    if (modelName) detailParts.push(modelName);
    if (telemetryCwd) detailParts.push(basename(telemetryCwd));
    const title =
      eventName === "Stop"
        ? (fullyIdle === false
          ? "反重力回合暂歇 · 后台任务运行中"
          : `反重力回合结束${terminationReason ? ` (${terminationReason})` : ""}`)
        : `反重力推理心跳${invocationNum !== null ? ` · 第 ${invocationNum + 1} 轮` : ""}`;

    body = {
      source: "antigravity",
      hookEvent: eventName,
      ...(typeof fullyIdle === "boolean" ? { fullyIdle } : {}),
      ...(stepIdx !== null ? { stepIdx: Math.floor(stepIdx) } : {}),
      ...(invocationNum !== null ? { invocationNum: Math.floor(invocationNum) } : {}),
      ...(toolName ? { toolName } : {}),
      ...(terminationReason ? { terminationReason } : {}),
      ...(errText ? { hasError: true, error: errText } : {}),
      ...(effectiveConvId ? { conversationId: effectiveConvId } : {}),
      ...(modelName ? { modelName } : {}),
      ...(telemetryCwd ? { cwd: telemetryCwd } : {}),
      ...(agyChannel ? { agyChannel } : {}),
      ...(history.historyRef ? { historyRef: history.historyRef } : (history.historyNotice ? { historyNotice: history.historyNotice } : {})),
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
  }

  if (eventName === "PreInvocation") {
    // Subagents and identity-conflicting payloads MUST NEVER pull/consume root deliveries,
    // query project-team status, or inject root guardrail preferences.
    if (isolatedNonRoot) {
      if (runtimeAlive && body) {
        await postTelemetry(runtime, body).catch(() => false);
      }
      return {};
    }
    let relayBlock = "";
    let teamText = "";
    let fallbackProjectNotice = "";
    let resourceNotice = "";
    if (runtimeAlive) {
      const [telResult, pullResult] = await Promise.all([
        postTelemetry(runtime, body, TELEMETRY_TIMEOUT_MS, true).catch(() => ({ ok: false, resourceNotice: "" })),
        pullPlainRelayMessages(runtime, {
          exoHome,
          conversationId: trustedConvId,
          cwd: telemetryCwd,
        }).catch(() => ({ plainMessages: [], leakedProjectMessages: [], mixedUnconsumed: false, pushedDedupIds: [] })),
      ]);
      const rawNotice = typeof telResult === "object" && typeof telResult?.resourceNotice === "string"
        ? telResult.resourceNotice.trim()
        : "";
      if (rawNotice && shouldEmitResourceNotice(exoHome, rawNotice)) {
        resourceNotice = rawNotice;
      }
      const { plainMessages, leakedProjectMessages, mixedUnconsumed, pushedDedupIds } = pullResult;
      const recentPushedIds = trustedConvId
        ? readReceiverPushedState(exoHome).list
            .filter((e) => e.source !== "hook" && e.targetSessionId === trustedConvId.toLowerCase())
            .map((e) => e.deliveryId)
        : [];
      const plainPulledIds = new Set([
        ...plainMessages.map((m) => (typeof m?.deliveryId === "string" ? m.deliveryId.trim() : "")),
        ...(Array.isArray(pushedDedupIds) ? pushedDedupIds : []),
        ...recentPushedIds,
      ].filter(Boolean));
      relayBlock = formatInjectedRelayBlock(plainMessages, { unconsumed: mixedUnconsumed });
      const teamResult = await buildQuietTeamDirectionNotices(runtime, exoHome, payload, trustedConvId, plainPulledIds)
        .catch(() => ({ text: "", coveredDeliveryIds: new Set() }));
      teamText = teamResult.text;
      fallbackProjectNotice = formatFallbackProjectInviteNotice(leakedProjectMessages, teamResult.coveredDeliveryIds);
    }
    const effectiveWorkspaceDir =
      history.historyRef?.workspaceDir ||
      telemetryCwd ||
      resolveConfirmedProjectDirs(exoHome, payload, trustedConvId)[0] ||
      "";
    const annotationMatchWs =
      effectiveWorkspaceDir ||
      readOptionalStringField(payload, "workspaceDir", "workspace_dir", "projectDir", "project_dir", "cwd");
    const companionNotice = buildCompanionAnnotationNotice({
      exoHome,
      conversationId: trustedConvId,
      workspaceDir: annotationMatchWs,
    });
    const disciplineNotice = evaluateDisciplineNotices({
      exoHome,
      eventName: "PreInvocation",
      conversationId: trustedConvId,
      payload,
      validTranscriptPath: history.validTranscriptPath,
    });
    const guardrailNotice = buildGuardrailRealignNotice({
      exoHome,
      eventName: "PreInvocation",
      conversationId: trustedConvId,
      payload,
      validTranscriptPath: history.validTranscriptPath,
      workspaceDir: effectiveWorkspaceDir,
    });
    const combined = [relayBlock, companionNotice, teamText, fallbackProjectNotice, disciplineNotice, guardrailNotice, resourceNotice].filter(Boolean).join("\n\n");
    if (combined) {
      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: combined,
            },
          },
        ],
      };
    }
    return {};
  }
  if (eventName === "Stop" && !isolatedNonRoot) {
    evaluateDisciplineNotices({
      exoHome,
      eventName: "Stop",
      conversationId: trustedConvId,
      payload,
      validTranscriptPath: history.validTranscriptPath,
    });
  }
  if (runtimeAlive && body) {
    await postTelemetry(runtime, body).catch(() => false);
  }
  return {};
}

function resolveHookEventName(payload) {
  const camel = typeof payload?.hookEventName === "string" ? payload.hookEventName.trim() : "";
  const snake = typeof payload?.hook_event_name === "string" ? payload.hook_event_name.trim() : "";
  if (camel && snake && camel !== snake) return "";
  return camel || snake || String(process.argv[2] || "").trim();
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

  const eventName = resolveHookEventName(payload);
  const exoHome = resolveExoHome();
  const runtimeFilePath = resolveRuntimeFilePath(exoHome);

  let output = {};
  if (eventName === "SessionStart") {
    output = await handleSessionStart(exoHome, runtimeFilePath, payload);
  } else if (eventName === "PreToolUse") {
    output = await handlePreToolUse(exoHome, runtimeFilePath, payload);
  } else if (eventName === "PostInvocation" || eventName === "PostToolUse") {
    output = handlePostLifecycleEvent(eventName, exoHome, payload);
  } else if (eventName === "PreInvocation" || eventName === "Stop") {
    output = await handleTelemetryEvent(eventName, payload, exoHome, runtimeFilePath);
  }
  const sent=await new Promise(resolve=>{
    process.stdout.once("error",()=>resolve(false));
    process.stdout.write(JSON.stringify(output)+"\n",err=>resolve(!err));
  });
  if(emittedBatch) await emittedBatch(sent ? output : null).catch(()=>{});
}

main().catch(() => {
  process.stdout.write("{}\n");
});
