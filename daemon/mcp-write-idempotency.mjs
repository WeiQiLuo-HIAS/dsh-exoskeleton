/**
 * Persistent requestId idempotency guard for destructive/stateful local write operations
 * (`daemon/mcp-write-idempotency.mjs`).
 *
 * Covers:
 *   - undo.revert / undo.snapshot
 *   - plan.cleanup_drafts / plan.discard_drafts / plan.discard_draft
 *   - ticket.retire (archive / close)
 *   - preview.remove / preview.prune
 *
 * Guarantees:
 *   1. Same (scope, opKey, requestId) + same payload after success => returns saved receipt (`replay: true`),
 *      NEVER re-executes (prevents a retry of `undo/revert` from overwriting later human edits, or a retry of
 *      `cleanup_drafts(all:true)` / `retire` / `prune` from wiping newly created items).
 *   2. Same (scope, opKey, requestId) + different payload => 409 conflict, never executes.
 *   3. Same (scope, opKey, requestId) while in-flight or previously interrupted (`unknown`) => 409 refusal,
 *      never blindly executes a second time.
 *
 * Pure Node ESM, zero external dependencies.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const MAX_RECORDS = 500;
const VALID_REQ_ID_RE = /^[^\r\n\0]{1,128}$/;

function stableSerialize(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableSerialize(value[k])}`).join(",")}}`;
}

function hashPayload(input) {
  return createHash("sha256").update(stableSerialize(input)).digest("hex");
}

function normScope(scopeKey) {
  const s = typeof scopeKey === "string" ? scopeKey.trim() : "";
  if (!s) return "@default";
  try {
    const abs = resolve(s).replace(/\\/g, "/").replace(/\/+$/, "");
    return process.platform === "win32" ? abs.toLowerCase() : abs;
  } catch {
    return s.toLowerCase();
  }
}

export function validateWriteRequestId(raw) {
  if (raw === undefined) return { provided: false, invalid: false, requestId: "" };
  if (typeof raw !== "string" || !raw.trim() || !VALID_REQ_ID_RE.test(raw.trim())) {
    return { provided: true, invalid: true, requestId: "", error: "requestId 须为 1 至 128 位有效非空字符串。" };
  }
  return { provided: true, invalid: false, requestId: raw.trim() };
}

export function generateWriteRequestId(prefix = "exo-w") {
  return `${prefix}-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

export function createWriteIdempotencyGuard({ exoHome = "" } = {}) {
  const storePath = exoHome ? join(resolve(exoHome), "tape", "mcp-write-receipts.json") : "";
  const inFlight = new Map();
  let records = Object.create(null);

  function loadStore() {
    if (!storePath || !existsSync(storePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(storePath, "utf8"));
      if (parsed && typeof parsed === "object" && parsed.records && typeof parsed.records === "object") {
        records = Object.assign(Object.create(null), parsed.records);
      }
    } catch {
      /* ignore corrupt cache; keep empty in-memory map */
    }
  }

  function saveStore() {
    if (!storePath) return;
    const entries = Object.entries(records);
    if (entries.length > MAX_RECORDS) {
      entries.sort((a, b) => String(a[1]?.updatedAt || "").localeCompare(String(b[1]?.updatedAt || "")));
      const keep = entries.slice(entries.length - MAX_RECORDS);
      records = Object.assign(Object.create(null), Object.fromEntries(keep));
    }
    try {
      mkdirSync(dirname(storePath), { recursive: true });
      const tmp = `${storePath}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmp, `${JSON.stringify({ schemaVersion: 1, records }, null, 2)}\n`, "utf8");
      try {
        renameSync(tmp, storePath);
      } catch {
        writeFileSync(storePath, `${JSON.stringify({ schemaVersion: 1, records }, null, 2)}\n`, "utf8");
        try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
      }
    } catch {
      /* best-effort persistence */
    }
  }

  loadStore();

  async function execute({ requestId: rawReqId, opKey, scopeKey = "", payload = {}, run }) {
    const check = validateWriteRequestId(rawReqId);
    if (check.invalid) {
      return { ok: false, status: 400, reason: "invalid_request_id", error: check.error };
    }
    if (!check.provided) {
      const out = await run();
      return { ok: out?.ok !== false, status: out?.status || (out?.ok === false ? 400 : 200), replay: false, result: out };
    }

    const requestId = check.requestId;
    const scope = normScope(scopeKey);
    const key = `${scope}::${opKey}::${requestId}`;
    const fingerprint = hashPayload({ opKey, scope, payload });

    if (inFlight.has(key)) {
      const activeFp = inFlight.get(key);
      if (activeFp !== fingerprint) {
        return {
          ok: false,
          status: 409,
          reason: "request_id_conflict",
          requestId,
          error: "同一 requestId 正在用于不同参数，已阻止二次执行。",
        };
      }
      return {
        ok: false,
        status: 409,
        reason: "request_in_flight",
        requestId,
        error: "原请求仍在执行中，未二次执行；请稍后核对结果，勿盲目重试。",
      };
    }

    const existing = records[key];
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        return {
          ok: false,
          status: 409,
          reason: "request_id_conflict",
          requestId,
          error: "同一 requestId 已用于其他参数，已阻止二次执行。",
        };
      }
      if (existing.status === "done") {
        const cloned = structuredClone(existing.receipt);
        return { ok: true, status: 200, replay: true, requestId, result: cloned };
      }
      return {
        ok: false,
        status: 409,
        reason: "request_result_unknown",
        requestId,
        error: "原请求上次执行结果未知，已阻止二次执行以防覆盖后续改动；请先核对现场再决定是否使用新 requestId。",
      };
    }

    const nowIso = new Date().toISOString();
    inFlight.set(key, fingerprint);
    records[key] = {
      status: "unknown",
      fingerprint,
      opKey,
      scope,
      requestId,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    saveStore();

    try {
      const out = await run();
      const status = Number(out?.status || (out?.ok === false ? 400 : 200));
      if (out && out.ok === false && status >= 400 && status < 500) {
        delete records[key];
        saveStore();
        return { ok: false, status, replay: false, requestId, result: out };
      }
      if (out && out.ok === false) {
        records[key].updatedAt = new Date().toISOString();
        records[key].lastError = String(out.error || "");
        saveStore();
        return {
          ok: false,
          status: status >= 500 ? status : 500,
          reason: "request_result_unknown",
          requestId,
          error: out.error || "写入结果未知，请核对现场后再决定是否使用新 requestId。",
          result: out,
        };
      }
      records[key] = {
        status: "done",
        fingerprint,
        opKey,
        scope,
        requestId,
        receipt: structuredClone(out),
        createdAt: nowIso,
        updatedAt: new Date().toISOString(),
      };
      saveStore();
      return { ok: true, status: 200, replay: false, requestId, result: out };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const errStatus = Number(err?.status || 0);
      if (errStatus >= 400 && errStatus < 500) {
        delete records[key];
        saveStore();
        return { ok: false, status: errStatus, reason: err?.reason || "validation_error", requestId, error: msg };
      }
      records[key].updatedAt = new Date().toISOString();
      records[key].lastError = msg;
      saveStore();
      return {
        ok: false,
        status: 500,
        reason: "request_result_unknown",
        requestId,
        error: `${msg}（结果未知，同 requestId 重试将被阻止以防二次执行；请先核对现场状态。）`,
      };
    } finally {
      inFlight.delete(key);
    }
  }

  return { execute, storePath };
}
