import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { connect } from "../runtime.mjs";

const POLL_INTERVAL_MS = 4000;
const FRESH_WINDOW_MS = 3 * 60 * 60 * 1000;
const MAX_SEEN_IDS = 120;
const MAX_INJECT_CHARS = 5000;
const SUPPORTED_EVENTS = new Set(["PreToolUse", "PostToolUse"]);

const sha256 = (s) => createHash("sha256").update(String(s || ""), "utf8").digest("hex");

async function readJsonSafe(filePath) {
  try {
    const raw = (await readFile(filePath, "utf8")).replace(/^\uFEFF/, "");
    return JSON.parse(raw);
  } catch {
    return null;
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
    out.push({
      id: r.id,
      source: "codex-room-or-mobile",
      at: r.at || "",
      text: r.prompt.trim(),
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
    const list = Array.isArray(res?.deliveries) ? res.deliveries : (res?.delivery ? [res.delivery] : []);
    const out = [];
    for (const d of list) {
      if (!d || typeof d.deliveryId !== "string" || !d.deliveryId || d.ackedAt) continue;
      if (d.targetSessionId && d.targetSessionId !== sessionId) continue;
      const body = typeof d.message === "string" ? d.message.trim() : "";
      if (!body) continue;
      const atMs = Date.parse(d.createdAt || "");
      if (Number.isFinite(atMs) && nowMs - atMs > FRESH_WINDOW_MS) continue;
      out.push({
        id: d.deliveryId,
        source: d.fromHost ? `from:${d.fromHost}` : "session-relay",
        at: d.createdAt || "",
        title: typeof d.title === "string" ? d.title.trim() : "",
        text: body,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Codex official `PreToolUse` + `PostToolUse` live-steer hook for Persistent / long-running turns.
 * Reads unread Exoskeleton room/cross-session messages for this exact session_id and injects
 * them once via `hookSpecificOutput.additionalContext`, sharing a 4s throttle and hash-only state.
 */
export async function liveSteer(payload, {
  api = null,
  dataDir = "",
  exoHome = process.env.EXOSKELETON_HOME || join(homedir(), ".exoskeleton"),
  nowMs = Date.now(),
  pollIntervalMs = POLL_INTERVAL_MS,
} = {}) {
  const event = payload?.hook_event_name;
  const sessionId = typeof payload?.session_id === "string" ? payload.session_id.trim() : "";
  if (!SUPPORTED_EVENTS.has(event) || !sessionId || !dataDir || !isAbsolute(dataDir)) return {};

  const stateDir = join(dataDir, "live-steer");
  const statePath = join(stateDir, `${sha256(sessionId)}.json`);
  const prev = (await readJsonSafe(statePath)) || { lastCheckMs: 0, seenHashes: [] };
  const lastCheckMs = Number(prev.lastCheckMs || 0);
  if (pollIntervalMs > 0 && nowMs - lastCheckMs < pollIntervalMs) return {};

  const seenSet = new Set(Array.isArray(prev.seenHashes) ? prev.seenHashes.filter((x) => typeof x === "string") : []);
  const [receipts, deliveries] = await Promise.all([
    readPendingCodexReceipts(exoHome, sessionId, nowMs),
    readPendingRelayDeliveries(api, sessionId, nowMs),
  ]);

  const fresh = [];
  const mergedIds = new Set();
  for (const item of [...receipts, ...deliveries]) {
    if (mergedIds.has(item.id)) continue;
    mergedIds.add(item.id);
    const idHash = sha256(item.id);
    if (seenSet.has(idHash)) continue;
    seenSet.add(idHash);
    fresh.push(item);
  }

  const nextState = {
    lastCheckMs: nowMs,
    seenHashes: [...seenSet].slice(-MAX_SEEN_IDS),
  };
  try {
    await mkdir(stateDir, { recursive: true });
    await writeFile(statePath, JSON.stringify(nextState), "utf8");
  } catch { /* best-effort state persist */ }

  if (!fresh.length) return {};

  const blocks = [];
  let budget = MAX_INJECT_CHARS;
  for (const item of fresh.slice(-5)) {
    const head = item.title ? `--- [${item.id}] ${item.title} (${item.source}) ---` : `--- [${item.id}] (${item.source}) ---`;
    const body = item.text.length > 2200 ? `${item.text.slice(0, 2200)}\n…（长文已截断，完整原文请用 exo_inbox / exo-room 读取）` : item.text;
    const chunk = `${head}\n${body}`;
    if (chunk.length > budget && blocks.length > 0) break;
    budget -= chunk.length;
    blocks.push(chunk);
  }

  return {
    hookSpecificOutput: {
      hookEventName: event,
      additionalContext: [
        `【外骨骼持续模式实时插话引导 · 刚收到 ${fresh.length} 条新消息】`,
        ...blocks,
        `（说明：你正在持续模式运行，以上消息已通过官方 ${event} 钩子实时直达，无需等待排队栏人工点击「引导」。请结合当前手头进度优先响应或消化，并按正文指引签收/回群。）`,
      ].join("\n\n"),
    },
  };
}

if (import.meta.main) {
  const timer = setTimeout(() => process.exit(0), 2150);
  try {
    let text = "";
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) {
      text += chunk;
      if (text.length > 1048576) throw Error("payload too large");
    }
    if (process.env.PLUGIN_DATA) {
      let api = null;
      try { api = await connect(); } catch {}
      const out = await liveSteer(JSON.parse(text), {
        api,
        dataDir: process.env.PLUGIN_DATA,
      });
      console.log(JSON.stringify(out));
    }
  } catch { /* Never block Codex tool execution */ }
  finally { clearTimeout(timer); }
}
