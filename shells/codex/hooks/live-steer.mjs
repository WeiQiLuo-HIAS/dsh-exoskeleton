import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  beginHookClaim,
  commitHookClaim,
  releaseHookClaim,
  STALE_CLAIMING_TTL_MS,
} from "../delivery-claim.mjs";
import { connect } from "../runtime.mjs";

const POLL_INTERVAL_MS = 4000;
const FRESH_WINDOW_MS = 3 * 60 * 60 * 1000;
const MAX_SEEN_IDS = 120;
const MAX_INJECT_CHARS = 5000;
const CONNECT_FAST_TIMEOUT_MS = 450;
const SUPPORTED_EVENTS = new Set(["PreToolUse", "PostToolUse"]);
const WINDOWS = process.platform === "win32";

const sha256 = (s) => createHash("sha256").update(String(s || ""), "utf8").digest("hex");

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export function isDirectMain(metaUrl = import.meta.url, argv1 = process.argv[1]) {
  if (metaUrl === import.meta.url && import.meta.main === true) return true;
  if (typeof argv1 !== "string" || !argv1.trim()) return false;
  try {
    const selfPath = realpathSync(fileURLToPath(metaUrl));
    const entryPath = realpathSync(resolve(argv1));
    return WINDOWS ? selfPath.toLowerCase() === entryPath.toLowerCase() : selfPath === entryPath;
  } catch {
    const selfPath = resolve(fileURLToPath(metaUrl));
    const entryPath = resolve(argv1);
    return WINDOWS ? selfPath.toLowerCase() === entryPath.toLowerCase() : selfPath === entryPath;
  }
}

async function readJsonSafe(filePath) {
  try {
    const raw = (await readFile(filePath, "utf8")).replace(/^\uFEFF/, "");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Fast, non-blocking daemon connect helper for Hooks:
 * immediately returns `null` in <1ms when `runtime.json` is absent or its PID is dead,
 * and caps live `connect()` latency to `timeoutMs` so Hooks never stall Codex tools.
 */
export async function connectFast({
  exoHome = process.env.EXOSKELETON_HOME || join(homedir(), ".exoskeleton"),
  runtimeFile = process.env.EXOSKELETON_RUNTIME_FILE || join(exoHome, "runtime.json"),
  connectFn = connect,
  timeoutMs = CONNECT_FAST_TIMEOUT_MS,
} = {}) {
  const runtime = await readJsonSafe(runtimeFile);
  if (!runtime || typeof runtime !== "object" || typeof runtime.origin !== "string" || !runtime.origin.trim()) {
    return null;
  }
  if (Number.isInteger(runtime.pid) && !isPidAlive(runtime.pid)) {
    return null;
  }
  let timer = null;
  try {
    const timeoutPromise = new Promise((resolveTimeout) => {
      timer = setTimeout(() => resolveTimeout(null), Math.max(50, Number(timeoutMs) || CONNECT_FAST_TIMEOUT_MS));
      timer.unref?.();
    });
    const api = await Promise.race([
      Promise.resolve().then(() => connectFn()).catch(() => null),
      timeoutPromise,
    ]);
    return typeof api === "function" ? api : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function readPendingCodexReceipts(exoHome, sessionId, nowMs) {
  const filePath = join(exoHome, "tape", "mobile-codex-receipts.json");
  const parsed = await readJsonSafe(filePath);
  if (!parsed || !Array.isArray(parsed.rows)) return [];
  const out = [];
  for (const r of parsed.rows) {
    if (!r || r.sid !== sessionId || r.expired === true || r.settledAt !== undefined) continue;
    if (typeof r.id !== "string" || !r.id || typeof r.prompt !== "string" || !r.prompt.trim()) continue;
    const atMs = Date.parse(r.at || "");
    if (Number.isFinite(atMs) && nowMs - atMs > FRESH_WINDOW_MS) continue;
    // Never treat already-inserted, response-lost (`unknown`/`attempting`), failed, or
    // already natively queued rows as unlisted Hook candidates. Explicit `turn_changed`
    // rejections rolled back to `claimable` in the ledger remain eligible via ledger state.
    out.push({
      id: r.id,
      source: "codex-room-or-mobile",
      at: r.at || "",
      text: r.prompt.trim(),
      outcome: typeof r.outcome === "string" ? r.outcome : "",
      claimableIfUnlisted: r.outcome === "waiting_host",
    });
  }
  return out;
}

async function readPendingRelayDeliveries(api, sessionId, nowMs) {
  if (typeof api !== "function") return [];
  try {
    const res = await api(
      `/api/exoskeleton/sessions/delivery?forHost=codex&forSessionId=${encodeURIComponent(sessionId)}&includeAcked=false`,
    );
    // Support both canonical `res.pointers` (session-relay) and legacy/test `res.deliveries`.
    const rawList = [];
    const seenIds = new Set();
    const pushList = (arr) => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        if (!item || typeof item !== "object") continue;
        const id = typeof item.deliveryId === "string" ? item.deliveryId.trim() : "";
        if (!id || seenIds.has(id)) continue;
        seenIds.add(id);
        rawList.push(item);
      }
    };
    pushList(res?.pointers);
    pushList(res?.deliveries);
    if (!rawList.length && res?.delivery && typeof res.delivery === "object") {
      pushList([res.delivery]);
    }

    const out = [];
    for (const d of rawList) {
      if (!d || typeof d.deliveryId !== "string" || !d.deliveryId) continue;
      if (d.ackedAt || d.ackStatus === "acknowledged") continue;
      if (d.targetSessionId && d.targetSessionId !== sessionId) continue;
      // Skip items already directly inserted into the live turn or unconfirmed in-flight.
      if (["inserted", "replied", "unconfirmed", "queued_codex", "queued_warning"].includes(d.deliveryStatus)) continue;
      if (d.wake?.state && ["inserted", "unknown", "queued", "queued_warning"].includes(d.wake.state)) continue;

      let body = typeof d.message === "string" ? d.message.trim() : "";
      let title = typeof d.title === "string" ? d.title.trim() : "";
      if (!body) {
        // Pointer entries carry `summary`; fetch full delivery message best-effort, else fall back to summary.
        try {
          const detail = await api(
            `/api/exoskeleton/sessions/delivery?deliveryId=${encodeURIComponent(d.deliveryId)}`,
          );
          const full = detail?.delivery;
          if (full && full.deliveryId === d.deliveryId) {
            if (full.ackedAt || full.ackStatus === "acknowledged") continue;
            if (["inserted", "replied", "unconfirmed", "queued_codex", "queued_warning"].includes(full.deliveryStatus)) continue;
            if (typeof full.message === "string" && full.message.trim()) body = full.message.trim();
            if (!title && typeof full.title === "string" && full.title.trim()) title = full.title.trim();
          }
        } catch { /* fall back to pointer summary */ }
      }
      if (!body && typeof d.summary === "string") {
        body = d.summary.trim();
      }
      if (!body) continue;
      const atMs = Date.parse(d.createdAt || d.updatedAt || "");
      if (Number.isFinite(atMs) && nowMs - atMs > FRESH_WINDOW_MS) continue;
      out.push({
        id: d.deliveryId,
        source: d.fromHost ? `from:${d.fromHost}` : "session-relay",
        at: d.createdAt || d.updatedAt || "",
        title,
        text: body,
        claimableIfUnlisted: true,
      });
    }
    return out;
  } catch {
    return [];
  }
}

function writeStdoutAndFlush(text) {
  return new Promise((resolveWrite, rejectWrite) => {
    const onError = (err) => {
      process.stdout.off("error", onError);
      rejectWrite(err);
    };
    process.stdout.once("error", onError);
    process.stdout.write(text, "utf8", (err) => {
      process.stdout.off("error", onError);
      if (err) rejectWrite(err);
      else resolveWrite(true);
    });
  });
}

/**
 * Codex official `PreToolUse` + `PostToolUse` live-steer hook for Persistent / long-running turns.
 * - Performs local throttle check BEFORE connecting to the daemon (zero stall when throttled or offline).
 * - Claims ONLY genuinely unclaimed (`claimable` or expired `claiming`) deliveries via two-phase lease:
 *   holds `claiming` until output is written & flushed, then commits to `claimed` (never drops messages
 *   if the hook process exits before stdout finishes flushing).
 */
export async function liveSteer(payload, {
  api = null,
  connectApi = null,
  dataDir = "",
  exoHome = process.env.EXOSKELETON_HOME || join(homedir(), ".exoskeleton"),
  nowMs = Date.now(),
  pollIntervalMs = POLL_INTERVAL_MS,
  staleClaimingMs = STALE_CLAIMING_TTL_MS,
  writeOutput = null,
  releaseOnWriteError = false,
} = {}) {
  const event = payload?.hook_event_name;
  const sessionId = typeof payload?.session_id === "string" ? payload.session_id.trim() : "";
  if (!SUPPORTED_EVENTS.has(event) || !sessionId || !dataDir || !isAbsolute(dataDir)) return {};

  // 1. Local throttle check FIRST — never call `connect()` inside the throttle window!
  const stateDir = join(dataDir, "live-steer");
  const statePath = join(stateDir, `${sha256(sessionId)}.json`);
  const prev = (await readJsonSafe(statePath)) || { lastCheckMs: 0, seenHashes: [] };
  const lastCheckMs = Number(prev.lastCheckMs || 0);
  if (pollIntervalMs > 0 && nowMs - lastCheckMs < pollIntervalMs) return {};

  // 2. Lazily resolve daemon API only after passing local throttle check.
  let resolvedApi = typeof api === "function" ? api : null;
  if (!resolvedApi && typeof connectApi === "function") {
    try {
      const maybeApi = await connectApi();
      if (typeof maybeApi === "function") resolvedApi = maybeApi;
    } catch {
      resolvedApi = null;
    }
  }

  const seenSet = new Set(Array.isArray(prev.seenHashes) ? prev.seenHashes.filter((x) => typeof x === "string") : []);
  const [receipts, deliveries] = await Promise.all([
    readPendingCodexReceipts(exoHome, sessionId, nowMs),
    readPendingRelayDeliveries(resolvedApi, sessionId, nowMs),
  ]);

  const candidates = [];
  const mergedIds = new Set();
  for (const item of [...receipts, ...deliveries]) {
    if (mergedIds.has(item.id)) continue;
    mergedIds.add(item.id);
    const idHash = sha256(item.id);
    if (seenSet.has(idHash)) continue;
    candidates.push({ ...item, _idHash: idHash });
  }

  const persistState = async () => {
    const nextState = {
      lastCheckMs: nowMs,
      seenHashes: [...seenSet].slice(-MAX_SEEN_IDS),
    };
    try {
      await mkdir(stateDir, { recursive: true });
      await writeFile(statePath, JSON.stringify(nextState), "utf8");
    } catch { /* best-effort state persist */ }
  };

  if (!candidates.length) {
    await persistState();
    return {};
  }

  const formatChunk = (item) => {
    let body = item.text;
    // Only unwrap a legacy receipt's own envelope. Never rewrite quoted IDs or user text.
    if (item.source === "codex-room-or-mobile") {
      for (const origin of ["外骨骼群消息", "外骨骼桌面来信", "ShellMind 手机来信"]) {
        const prefix = `【${origin} ${item.id}】\n`;
        if (body.startsWith(prefix)) {
          body = body.slice(prefix.length);
          break;
        }
      }
    }
    return body.length > 2200 ? `${body.slice(0, 2200)}\n…（内容较长，可查看原消息）` : body;
  };

  // 3. Phase 1: hold `claiming` lease BEFORE emitting stdout (never commit `claimed` early).
  const claimer = `hook:${event}`;
  const { delivered, blocks, remaining, leaseToken } = beginHookClaim(exoHome, {
    sessionId,
    candidates,
    claimer,
    maxItems: 5,
    maxChars: MAX_INJECT_CHARS,
    formatChunk,
    staleClaimingMs,
    nowMs,
  });

  if (!delivered.length) {
    await persistState();
    return {};
  }

  const out = {
    hookSpecificOutput: {
      hookEventName: event,
      additionalContext: blocks.join("\n\n") + (remaining > 0 ? `\n\n还有 ${remaining} 条消息稍后送达。` : ""),
    },
  };

  const deliveredIds = delivered.map((item) => item.id);

  // 4. Phase 2: if a writer is supplied (e.g. CLI stdout flush), write & flush FIRST;
  //    only commit `claimed` and persist `seenHashes` after confirmed output!
  if (typeof writeOutput === "function") {
    let wroteOk = false;
    try {
      wroteOk = (await writeOutput(out)) !== false;
    } catch (err) {
      if (releaseOnWriteError) {
        try {
          releaseHookClaim(exoHome, {
            sessionId,
            deliveryIds: deliveredIds,
            leaseToken,
            reason: "hook_output_aborted",
            nowMs,
          });
        } catch {}
      }
      throw err;
    }
    if (!wroteOk) {
      if (releaseOnWriteError) {
        try {
          releaseHookClaim(exoHome, {
            sessionId,
            deliveryIds: deliveredIds,
            leaseToken,
            reason: "hook_output_not_flushed",
            nowMs,
          });
        } catch {}
      }
      return {};
    }
  }

  commitHookClaim(exoHome, {
    sessionId,
    deliveryIds: deliveredIds,
    claimer,
    leaseToken,
    nowMs,
  });
  for (const item of delivered) {
    seenSet.add(item._idHash);
  }
  await persistState();

  return out;
}

if (isDirectMain(import.meta.url)) {
  const timer = setTimeout(() => process.exit(0), 2150);
  timer.unref?.();
  try {
    let text = "";
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) {
      text += chunk;
      if (text.length > 1048576) throw Error("payload too large");
    }
    if (process.env.PLUGIN_DATA) {
      const payload = JSON.parse(text);
      const exoHome = process.env.EXOSKELETON_HOME || join(homedir(), ".exoskeleton");
      let wroteAny = false;
      const out = await liveSteer(payload, {
        connectApi: () => connectFast({ exoHome }),
        dataDir: process.env.PLUGIN_DATA,
        exoHome,
        writeOutput: async (result) => {
          wroteAny = true;
          return writeStdoutAndFlush(`${JSON.stringify(result)}\n`);
        },
      });
      if (!wroteAny) {
        await writeStdoutAndFlush(`${JSON.stringify(out)}\n`);
      }
    }
  } catch { /* Never block Codex tool execution */ }
  finally { clearTimeout(timer); }
}
