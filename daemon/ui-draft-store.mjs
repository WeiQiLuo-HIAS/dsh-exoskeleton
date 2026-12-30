/**
 * Unified Cross-Surface Input Draft Store & HTTP/SSE Contract (`daemon/ui-draft-store.mjs`).
 *
 * Pure Node ESM, zero external dependencies:
 *  - Atomically persists drafts to `<exoHome>/ui-drafts.json` (survives daemon 18956 restarts
 *    and desktop shell shutdowns).
 *  - Enforces Last-Write-Wins (`updatedAt`) monotonicity + recent-clear tombstones so stale
 *    in-flight network packets never clobber newer typing or resurrect already-sent drafts.
 *  - Broadcasts `draft.updated` over the daemon's existing SSE event stream.
 *  - Exposes a tiny zero-dependency browser helper (`GET /api/exoskeleton/drafts/client.js`)
 *    so `/rooms`, `/swarm`, and Codex / host plugins can wire full sync in ~20 lines.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  atomicWriteJson,
  checkLocalDaemonAccess,
  readJsonBody,
  sendJson,
} from "./server-helpers.mjs";

export const UI_DRAFTS_ROUTE_PATH = "/api/exoskeleton/drafts";
export const UI_DRAFTS_CLIENT_SCRIPT_PATH = "/api/exoskeleton/drafts/client.js";

export const MAX_DRAFT_TEXT_BYTES = 128 * 1024;
export const MAX_DRAFT_META_BYTES = 8 * 1024;
export const MAX_DRAFT_SCOPES = 100;
export const MAX_DRAFT_TOMBSTONES = 200;
export const MAX_SCOPE_KEY_LENGTH = 180;
export const MAX_CLIENT_ID_LENGTH = 120;

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

export function normalizeScopeKey(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_SCOPE_KEY_LENGTH) return "";
  if (CONTROL_CHAR_RE.test(trimmed)) return "";
  return trimmed;
}

function normalizeClientId(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.replace(CONTROL_CHAR_RE, "").slice(0, MAX_CLIENT_ID_LENGTH);
}

function normalizeTimestamp(raw, fallbackNow = Date.now()) {
  if (raw === undefined || raw === null || raw === "") return fallbackNow;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return NaN;
  return Math.floor(n);
}

function sanitizeMeta(raw) {
  if (raw === undefined || raw === null) return { ok: true, meta: undefined };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "meta 必须为普通 JSON 对象" };
  }
  let serialized;
  try {
    serialized = JSON.stringify(raw);
  } catch {
    return { ok: false, error: "meta 无法序列化为 JSON" };
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_DRAFT_META_BYTES) {
    return { ok: false, error: `meta 体积不能超过 ${MAX_DRAFT_META_BYTES} 字节` };
  }
  const parsed = JSON.parse(serialized);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: true, meta: undefined };
  }
  return { ok: true, meta: Object.keys(parsed).length > 0 ? parsed : undefined };
}

function hasSubstantiveMeta(meta) {
  if (!meta || typeof meta !== "object") return false;
  if (Array.isArray(meta.attachments) && meta.attachments.length > 0) return true;
  if (Array.isArray(meta.files) && meta.files.length > 0) return true;
  if (Array.isArray(meta.images) && meta.images.length > 0) return true;
  if (typeof meta.title === "string" && meta.title.trim().length > 0) return true;
  return false;
}

function sameJsonValue(a, b) {
  if (a === b) return true;
  try {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  } catch {
    return false;
  }
}

function cloneDraft(entry) {
  if (!entry) return null;
  return {
    scopeKey: entry.scopeKey,
    text: entry.text,
    updatedAt: entry.updatedAt,
    clientId: entry.clientId,
    revision: entry.revision,
    ...(entry.meta !== undefined ? { meta: JSON.parse(JSON.stringify(entry.meta)) } : {}),
  };
}

/**
 * Create an atomic file-backed (or in-memory when `exoHome` is omitted) UI draft store.
 * @param {{
 *   exoHome?: string;
 *   filePath?: string;
 *   emitEvent?: (eventName: string, payload: unknown) => void;
 *   maxScopes?: number;
 *   maxTextBytes?: number;
 * }} [options]
 */
export function createUiDraftStore(options = {}) {
  const filePath = typeof options.filePath === "string" && options.filePath.trim()
    ? options.filePath.trim()
    : (typeof options.exoHome === "string" && options.exoHome.trim()
      ? join(options.exoHome.trim(), "ui-drafts.json")
      : "");
  const emitEvent = typeof options.emitEvent === "function" ? options.emitEvent : () => {};
  const maxScopes = Number.isInteger(options.maxScopes) && options.maxScopes > 0
    ? options.maxScopes
    : MAX_DRAFT_SCOPES;
  const maxTextBytes = Number.isInteger(options.maxTextBytes) && options.maxTextBytes > 0
    ? options.maxTextBytes
    : MAX_DRAFT_TEXT_BYTES;

  /** @type {Map<string, { scopeKey: string; text: string; updatedAt: number; clientId: string; revision: number; meta?: Record<string, unknown> }>} */
  const drafts = new Map();
  /** @type {Map<string, { updatedAt: number; revision: number; clientId: string }>} */
  const clearedTombstones = new Map();

  function loadFromDisk() {
    if (!filePath || !existsSync(filePath)) return;
    try {
      const raw = JSON.parse(readFileSync(filePath, "utf8"));
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
      const srcDrafts = raw.drafts && typeof raw.drafts === "object" && !Array.isArray(raw.drafts)
        ? raw.drafts
        : {};
      for (const [k, item] of Object.entries(srcDrafts)) {
        const scopeKey = normalizeScopeKey(item?.scopeKey || k);
        if (!scopeKey || !item || typeof item !== "object") continue;
        const text = typeof item.text === "string" ? item.text : "";
        if (Buffer.byteLength(text, "utf8") > maxTextBytes) continue;
        const metaRes = sanitizeMeta(item.meta);
        if (!metaRes.ok) continue;
        if (!text && !hasSubstantiveMeta(metaRes.meta)) continue;
        const updatedAt = normalizeTimestamp(item.updatedAt, 0);
        if (!Number.isFinite(updatedAt)) continue;
        const revision = Number.isInteger(item.revision) && item.revision > 0 ? item.revision : 1;
        drafts.set(scopeKey, {
          scopeKey,
          text,
          updatedAt,
          clientId: normalizeClientId(item.clientId),
          revision,
          ...(metaRes.meta ? { meta: metaRes.meta } : {}),
        });
      }
      const srcCleared = raw.cleared && typeof raw.cleared === "object" && !Array.isArray(raw.cleared)
        ? raw.cleared
        : {};
      for (const [k, item] of Object.entries(srcCleared)) {
        const scopeKey = normalizeScopeKey(k);
        if (!scopeKey || !item || typeof item !== "object") continue;
        const updatedAt = normalizeTimestamp(item.updatedAt, 0);
        if (!Number.isFinite(updatedAt) || updatedAt <= 0) continue;
        const revision = Number.isInteger(item.revision) && item.revision > 0 ? item.revision : 1;
        clearedTombstones.set(scopeKey, {
          updatedAt,
          revision,
          clientId: normalizeClientId(item.clientId),
        });
      }
      pruneLimits();
    } catch {
      /* corrupt or mid-write file should never crash daemon startup */
    }
  }

  function pruneLimits() {
    if (drafts.size > maxScopes) {
      const sorted = [...drafts.values()].sort((a, b) => (b.updatedAt - a.updatedAt) || (b.revision - a.revision));
      const keep = new Set(sorted.slice(0, maxScopes).map((d) => d.scopeKey));
      for (const key of [...drafts.keys()]) {
        if (!keep.has(key)) drafts.delete(key);
      }
    }
    if (clearedTombstones.size > MAX_DRAFT_TOMBSTONES) {
      const sorted = [...clearedTombstones.entries()].sort((a, b) => b[1].updatedAt - a[1].updatedAt);
      const keep = new Set(sorted.slice(0, MAX_DRAFT_TOMBSTONES).map(([k]) => k));
      for (const key of [...clearedTombstones.keys()]) {
        if (!keep.has(key)) clearedTombstones.delete(key);
      }
    }
  }

  function persistToDisk() {
    if (!filePath) return;
    const draftsObj = {};
    for (const [k, v] of drafts.entries()) {
      draftsObj[k] = cloneDraft(v);
    }
    const clearedObj = {};
    for (const [k, v] of clearedTombstones.entries()) {
      clearedObj[k] = {
        updatedAt: v.updatedAt,
        revision: v.revision,
        clientId: v.clientId,
      };
    }
    atomicWriteJson(filePath, {
      version: 1,
      updatedAt: Date.now(),
      drafts: draftsObj,
      cleared: clearedObj,
    });
  }

  function nextRevisionFor(scopeKey) {
    const curDraft = drafts.get(scopeKey);
    const curCleared = clearedTombstones.get(scopeKey);
    return Math.max(curDraft?.revision || 0, curCleared?.revision || 0) + 1;
  }

  function get(rawScopeKey) {
    const scopeKey = normalizeScopeKey(rawScopeKey);
    if (!scopeKey) {
      return { ok: false, status: 400, error: "scopeKey 不能为空或包含非法字符" };
    }
    const existing = drafts.get(scopeKey) || null;
    const tomb = clearedTombstones.get(scopeKey) || null;
    return {
      ok: true,
      status: 200,
      scopeKey,
      draft: cloneDraft(existing),
      clearedAt: tomb ? tomb.updatedAt : 0,
      serverTime: Date.now(),
    };
  }

  function list() {
    const items = [...drafts.values()]
      .sort((a, b) => (b.updatedAt - a.updatedAt) || (b.revision - a.revision))
      .map(cloneDraft);
    const byScope = {};
    for (const item of items) byScope[item.scopeKey] = item;
    return {
      ok: true,
      status: 200,
      drafts: items,
      byScope,
      count: items.length,
      serverTime: Date.now(),
    };
  }

  function remove(input = {}) {
    const scopeKey = normalizeScopeKey(input.scopeKey);
    if (!scopeKey) {
      return { ok: false, status: 400, error: "scopeKey 不能为空或包含非法字符" };
    }
    const now = Date.now();
    const updatedAt = normalizeTimestamp(input.updatedAt, now);
    if (!Number.isFinite(updatedAt)) {
      return { ok: false, status: 400, error: "updatedAt 必须为有效时间戳（毫秒）" };
    }
    const force = input.force === true;
    const clientId = normalizeClientId(input.clientId);
    const existing = drafts.get(scopeKey) || null;
    const tomb = clearedTombstones.get(scopeKey) || null;

    if (!force && existing && updatedAt < existing.updatedAt) {
      return {
        ok: true,
        status: 200,
        applied: false,
        stale: true,
        cleared: false,
        scopeKey,
        draft: cloneDraft(existing),
        clearedAt: tomb ? tomb.updatedAt : 0,
      };
    }

    const effectiveClearedAt = Math.max(updatedAt, existing ? existing.updatedAt : 0, tomb ? tomb.updatedAt : 0);
    const hadDraft = drafts.delete(scopeKey);
    const revision = nextRevisionFor(scopeKey);
    clearedTombstones.set(scopeKey, { updatedAt: effectiveClearedAt, revision, clientId });
    pruneLimits();
    persistToDisk();

    if (hadDraft || force || !tomb || effectiveClearedAt > tomb.updatedAt) {
      try {
        emitEvent("draft.updated", {
          scopeKey,
          text: "",
          cleared: true,
          updatedAt: effectiveClearedAt,
          clientId,
          revision,
        });
      } catch { /* isolate SSE emission failures */ }
    }

    return {
      ok: true,
      status: 200,
      applied: true,
      cleared: true,
      scopeKey,
      updatedAt: effectiveClearedAt,
      clientId,
      revision,
      draft: null,
      clearedAt: effectiveClearedAt,
    };
  }

  function put(input = {}) {
    const scopeKey = normalizeScopeKey(input.scopeKey);
    if (!scopeKey) {
      return { ok: false, status: 400, error: "scopeKey 不能为空或包含非法字符" };
    }
    if (input.text !== undefined && input.text !== null && typeof input.text !== "string") {
      return { ok: false, status: 400, error: "text 必须为字符串" };
    }
    const text = typeof input.text === "string" ? input.text : "";
    const textBytes = Buffer.byteLength(text, "utf8");
    if (textBytes > maxTextBytes) {
      return {
        ok: false,
        status: 413,
        error: `单条草稿超出上限（最大 ${Math.round(maxTextBytes / 1024)}KB）`,
      };
    }
    const now = Date.now();
    const updatedAt = normalizeTimestamp(input.updatedAt, now);
    if (!Number.isFinite(updatedAt)) {
      return { ok: false, status: 400, error: "updatedAt 必须为有效时间戳（毫秒）" };
    }
    const metaCheck = sanitizeMeta(input.meta);
    if (!metaCheck.ok) {
      return { ok: false, status: 400, error: metaCheck.error };
    }
    const meta = metaCheck.meta;
    const force = input.force === true;
    const clientId = normalizeClientId(input.clientId);

    // Empty text with no substantive attachment/title metadata acts as a clear.
    if (text.length === 0 && !hasSubstantiveMeta(meta)) {
      return remove({ scopeKey, updatedAt, clientId, force });
    }

    const existing = drafts.get(scopeKey) || null;
    const tomb = clearedTombstones.get(scopeKey) || null;

    if (!force) {
      if (existing && updatedAt < existing.updatedAt) {
        return {
          ok: true,
          status: 200,
          applied: false,
          stale: true,
          scopeKey,
          draft: cloneDraft(existing),
          clearedAt: tomb ? tomb.updatedAt : 0,
        };
      }
      if (!existing && tomb && updatedAt < tomb.updatedAt) {
        return {
          ok: true,
          status: 200,
          applied: false,
          stale: true,
          cleared: true,
          scopeKey,
          draft: null,
          clearedAt: tomb.updatedAt,
        };
      }
    }

    if (
      !force
      && existing
      && updatedAt === existing.updatedAt
      && text === existing.text
      && sameJsonValue(meta, existing.meta)
    ) {
      return {
        ok: true,
        status: 200,
        applied: false,
        unchanged: true,
        scopeKey,
        draft: cloneDraft(existing),
        clearedAt: tomb ? tomb.updatedAt : 0,
      };
    }

    const revision = nextRevisionFor(scopeKey);
    const nextEntry = {
      scopeKey,
      text,
      updatedAt,
      clientId,
      revision,
      ...(meta ? { meta } : {}),
    };
    drafts.set(scopeKey, nextEntry);
    clearedTombstones.delete(scopeKey);
    pruneLimits();
    persistToDisk();

    try {
      emitEvent("draft.updated", {
        scopeKey,
        text,
        cleared: false,
        updatedAt,
        clientId,
        revision,
        ...(meta ? { meta } : {}),
      });
    } catch { /* isolate SSE emission failures */ }

    return {
      ok: true,
      status: 200,
      applied: true,
      scopeKey,
      draft: cloneDraft(nextEntry),
      clearedAt: 0,
    };
  }

  loadFromDisk();

  return {
    filePath,
    get,
    list,
    put,
    remove,
    reload: loadFromDisk,
  };
}

/**
 * Tiny zero-dependency browser helper served at `GET /api/exoskeleton/drafts/client.js`
 * so `/rooms`, `/swarm`, Codex plugins, and future webviews can connect to unified draft
 * sync + offline continuation in ~20 lines without pulling in any external package.
 */
export function renderDraftSyncClientScript() {
  return `(function (root) {
  "use strict";
  if (root.ExoDraftSync && root.ExoDraftSync.version === 1) return;

  var STORAGE_KEY = "exoskeleton.ui.drafts.v1";
  var DEFAULT_ENDPOINT = "/api/exoskeleton/drafts";

  function makeClientId(prefix) {
    return String(prefix || "exo-client") + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }

  function resolveStorage(customStorage) {
    if (customStorage && typeof customStorage.getItem === "function" && typeof customStorage.setItem === "function") {
      return customStorage;
    }
    if (root.__EXO_DRAFT_STORAGE__ && typeof root.__EXO_DRAFT_STORAGE__.getItem === "function") {
      return root.__EXO_DRAFT_STORAGE__;
    }
    try {
      if (root.localStorage && typeof root.localStorage.getItem === "function") return root.localStorage;
    } catch (e) {}
    var mem = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
      setItem: function (k, v) { mem[k] = String(v); },
      removeItem: function (k) { delete mem[k]; }
    };
  }

  function createDraftSync(opts) {
    var cfg = opts && typeof opts === "object" ? opts : {};
    var endpoint = String(cfg.endpoint || DEFAULT_ENDPOINT).replace(/\\/+$/, "");
    var clientId = String(cfg.clientId || makeClientId(cfg.clientPrefix || "exo-ui"));
    var storageKey = String(cfg.storageKey || STORAGE_KEY);
    var storage = resolveStorage(cfg.storage);
    var debounceMs = typeof cfg.debounceMs === "number" && cfg.debounceMs >= 20 ? cfg.debounceMs : 120;
    var fetchImpl = typeof cfg.fetch === "function" ? cfg.fetch : (typeof root.fetch === "function" ? root.fetch.bind(root) : null);

    var cache = {};
    var bindings = {};

    function loadAll() {
      try {
        var raw = storage.getItem(storageKey);
        if (!raw) return {};
        var parsed = JSON.parse(raw);
        return (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ? parsed : {};
      } catch (e) {
        return {};
      }
    }

    function saveAll() {
      try {
        var keys = Object.keys(cache);
        if (keys.length > 100) {
          keys.sort(function (a, b) {
            return Number((cache[b] && cache[b].updatedAt) || 0) - Number((cache[a] && cache[a].updatedAt) || 0);
          });
          var trimmed = {};
          for (var i = 0; i < 100; i += 1) trimmed[keys[i]] = cache[keys[i]];
          cache = trimmed;
        }
        storage.setItem(storageKey, JSON.stringify(cache));
      } catch (e) {}
    }

    cache = loadAll();

    function getRecord(scopeKey) {
      var rec = cache[scopeKey];
      return (rec && typeof rec === "object") ? rec : { text: "", updatedAt: 0, clearedAt: 0, dirty: false, meta: undefined };
    }

    function setRecord(scopeKey, patch) {
      var next = Object.assign({}, getRecord(scopeKey), patch || {});
      cache[scopeKey] = next;
      saveAll();
      return next;
    }

    function nextMonotonicTs(scopeKey) {
      var rec = getRecord(scopeKey);
      var prev = Math.max(Number(rec.updatedAt) || 0, Number(rec.clearedAt) || 0);
      return Math.max(Date.now(), prev + 1);
    }

    function requestJson(url, init) {
      if (!fetchImpl) return Promise.resolve({ ok: false, status: 0, data: null });
      return fetchImpl(url, init).then(function (res) {
        return res.text().then(function (txt) {
          var data = null;
          try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
          return { ok: res.ok, status: res.status, data: data };
        });
      }).catch(function () {
        return { ok: false, status: 0, data: null };
      });
    }

    function applyToBinding(binding, payload) {
      if (!binding || !payload) return;
      if (binding.isComposing) {
        binding.pendingRemote = payload;
        return;
      }
      var nextText = payload.cleared ? "" : String(payload.text || "");
      var nextTs = Number(payload.updatedAt) || Date.now();
      setRecord(binding.scopeKey, {
        text: nextText,
        updatedAt: payload.cleared ? 0 : nextTs,
        clearedAt: payload.cleared ? nextTs : 0,
        dirty: false,
        meta: payload.cleared ? undefined : payload.meta
      });
      if (typeof binding.onApply === "function") {
        binding.onApply(nextText, payload);
      } else if (binding.input && binding.input.value !== nextText) {
        binding.input.value = nextText;
      }
    }

    function pushScope(scopeKey) {
      var rec = getRecord(scopeKey);
      if (!rec.dirty) return Promise.resolve({ ok: true, skipped: true });
      var ts = Number(rec.updatedAt) || Number(rec.clearedAt) || Date.now();
      var isClear = !rec.text && (!rec.meta || !rec.meta.title);
      if (isClear) {
        var delUrl = endpoint + "?scopeKey=" + encodeURIComponent(scopeKey) + "&updatedAt=" + encodeURIComponent(String(ts)) + "&clientId=" + encodeURIComponent(clientId);
        return requestJson(delUrl, {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ scopeKey: scopeKey, updatedAt: ts, clientId: clientId })
        }).then(function (res) {
          if (res.ok && res.data && res.data.ok) {
            var latest = getRecord(scopeKey);
            if (Math.max(Number(latest.updatedAt) || 0, Number(latest.clearedAt) || 0) <= ts) {
              setRecord(scopeKey, { dirty: false });
            }
          }
          return res;
        });
      }
      return requestJson(endpoint, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scopeKey: scopeKey,
          text: String(rec.text || ""),
          updatedAt: ts,
          clientId: clientId,
          meta: rec.meta
        })
      }).then(function (res) {
        if (!res.ok || !res.data || res.data.ok === false) return res;
        var latest = getRecord(scopeKey);
        if (res.data.stale && res.data.draft && Number(res.data.draft.updatedAt) > Number(latest.updatedAt || 0)) {
          var b = bindings[scopeKey];
          if (b) applyToBinding(b, Object.assign({ cleared: false }, res.data.draft));
          else setRecord(scopeKey, { text: res.data.draft.text || "", updatedAt: res.data.draft.updatedAt, dirty: false, meta: res.data.draft.meta });
        } else if (Number(latest.updatedAt || 0) <= ts) {
          setRecord(scopeKey, { dirty: false });
        }
        return res;
      });
    }

    function reconcileScope(scopeKey) {
      var cleanKey = String(scopeKey || "").trim();
      if (!cleanKey) return Promise.resolve();
      var binding = bindings[cleanKey];
      var local = getRecord(cleanKey);
      if (binding && local.text && binding.input && !binding.input.value) {
        if (typeof binding.onApply === "function") binding.onApply(local.text, { scopeKey: cleanKey, text: local.text, updatedAt: local.updatedAt, meta: local.meta, localInit: true });
        else binding.input.value = local.text;
      }
      return requestJson(endpoint + "?scopeKey=" + encodeURIComponent(cleanKey), { method: "GET" }).then(function (res) {
        if (!res.ok || !res.data || res.data.ok === false) return res;
        var latestLocal = getRecord(cleanKey);
        var localTs = Math.max(Number(latestLocal.updatedAt) || 0, Number(latestLocal.clearedAt) || 0);
        var remote = res.data.draft || null;
        var remoteTs = remote ? (Number(remote.updatedAt) || 0) : 0;
        var remoteClearedAt = Number(res.data.clearedAt) || 0;
        var curBinding = bindings[cleanKey];

        if (remote && remoteTs > localTs) {
          if (curBinding) applyToBinding(curBinding, Object.assign({ cleared: false }, remote));
          else setRecord(cleanKey, { text: remote.text || "", updatedAt: remoteTs, clearedAt: 0, dirty: false, meta: remote.meta });
          return res;
        }
        if (!remote && remoteClearedAt > localTs && (latestLocal.text || (curBinding && curBinding.input && curBinding.input.value))) {
          if (curBinding) applyToBinding(curBinding, { scopeKey: cleanKey, text: "", cleared: true, updatedAt: remoteClearedAt });
          else setRecord(cleanKey, { text: "", updatedAt: 0, clearedAt: remoteClearedAt, dirty: false, meta: undefined });
          return res;
        }
        if ((latestLocal.dirty || localTs > Math.max(remoteTs, remoteClearedAt)) && localTs > 0) {
          setRecord(cleanKey, { dirty: true });
          return pushScope(cleanKey);
        }
        return res;
      });
    }

    function flushDirty() {
      var keys = Object.keys(cache);
      var tasks = [];
      for (var i = 0; i < keys.length; i += 1) {
        if (cache[keys[i]] && cache[keys[i]].dirty) tasks.push(pushScope(keys[i]));
      }
      return Promise.all(tasks);
    }

    function handleSseEvent(payload) {
      if (!payload || typeof payload !== "object") return;
      var scopeKey = String(payload.scopeKey || "").trim();
      if (!scopeKey) return;
      if (payload.clientId && payload.clientId === clientId) return;
      var incomingTs = Number(payload.updatedAt) || 0;
      var local = getRecord(scopeKey);
      var localTs = Math.max(Number(local.updatedAt) || 0, Number(local.clearedAt) || 0);
      if (payload.cleared === true) {
        if (incomingTs < localTs) return;
      } else if (incomingTs <= localTs) {
        return;
      }
      var binding = bindings[scopeKey];
      if (binding) {
        applyToBinding(binding, payload);
      } else if (payload.cleared === true) {
        setRecord(scopeKey, { text: "", updatedAt: 0, clearedAt: incomingTs, dirty: false, meta: undefined });
      } else {
        setRecord(scopeKey, { text: String(payload.text || ""), updatedAt: incomingTs, clearedAt: 0, dirty: false, meta: payload.meta });
      }
    }

    function clearScope(scopeKey) {
      var cleanKey = String(scopeKey || "").trim();
      if (!cleanKey) return Promise.resolve();
      var b = bindings[cleanKey];
      if (b && b.timer) { clearTimeout(b.timer); b.timer = null; }
      if (b) b.pendingRemote = null;
      var ts = nextMonotonicTs(cleanKey);
      setRecord(cleanKey, { text: "", updatedAt: 0, clearedAt: ts, dirty: true, meta: undefined });
      return pushScope(cleanKey);
    }

    function bindInput(bindOpts) {
      var bCfg = bindOpts && typeof bindOpts === "object" ? bindOpts : {};
      var scopeKey = String(bCfg.scopeKey || "").trim();
      var input = bCfg.input || null;
      if (!scopeKey || !input) return { dispose: function () {} };

      var entry = {
        scopeKey: scopeKey,
        input: input,
        getMeta: typeof bCfg.getMeta === "function" ? bCfg.getMeta : null,
        onApply: typeof bCfg.onApply === "function" ? bCfg.onApply : null,
        isComposing: false,
        pendingRemote: null,
        timer: null
      };
      bindings[scopeKey] = entry;

      function scheduleSync() {
        var val = String(input.value || "");
        var ts = nextMonotonicTs(scopeKey);
        var meta = entry.getMeta ? entry.getMeta() : undefined;
        setRecord(scopeKey, { text: val, updatedAt: val ? ts : 0, clearedAt: val ? 0 : ts, dirty: true, meta: meta });
        if (entry.timer) clearTimeout(entry.timer);
        if (entry.isComposing) return;
        entry.timer = setTimeout(function () {
          entry.timer = null;
          pushScope(scopeKey);
        }, debounceMs);
      }

      function onCompStart() { entry.isComposing = true; }
      function onCompEnd() {
        entry.isComposing = false;
        if (entry.pendingRemote) {
          var pending = entry.pendingRemote;
          entry.pendingRemote = null;
          var local = getRecord(scopeKey);
          var localTs = Math.max(Number(local.updatedAt) || 0, Number(local.clearedAt) || 0);
          if (pending.cleared ? (Number(pending.updatedAt) >= localTs) : (Number(pending.updatedAt) > localTs)) {
            applyToBinding(entry, pending);
            return;
          }
        }
        scheduleSync();
      }

      input.addEventListener("input", scheduleSync);
      input.addEventListener("compositionstart", onCompStart);
      input.addEventListener("compositionend", onCompEnd);
      reconcileScope(scopeKey);

      return {
        scopeKey: scopeKey,
        reconcile: function () { return reconcileScope(scopeKey); },
        clear: function () { return clearScope(scopeKey); },
        dispose: function () {
          if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
          input.removeEventListener("input", scheduleSync);
          input.removeEventListener("compositionstart", onCompStart);
          input.removeEventListener("compositionend", onCompEnd);
          if (bindings[scopeKey] === entry) delete bindings[scopeKey];
        }
      };
    }

    function handleReconnect() {
      return flushDirty().then(function () {
        var activeKeys = Object.keys(bindings);
        return Promise.all(activeKeys.map(function (k) { return reconcileScope(k); }));
      });
    }

    return {
      clientId: clientId,
      bindInput: bindInput,
      reconcileScope: reconcileScope,
      clearScope: clearScope,
      flushDirty: flushDirty,
      handleSseEvent: handleSseEvent,
      handleReconnect: handleReconnect
    };
  }

  root.ExoDraftSync = {
    version: 1,
    create: createDraftSync,
    makeClientId: makeClientId
  };
})(typeof window !== "undefined" ? window : globalThis);
`;
}

/**
 * Mount unified draft HTTP endpoints (`GET`/`PUT`/`DELETE /api/exoskeleton/drafts`
 * and `GET /api/exoskeleton/drafts/client.js`) onto the daemon's `webServer`.
 */
export function mountUiDraftRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountUiDraftRoutes requires webServer.register()");
  }
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : checkLocalDaemonAccess;
  const store = opts.store || createUiDraftStore({
    exoHome: opts.exoHome,
    filePath: opts.filePath,
    emitEvent: opts.emitEvent,
  });
  const clientScriptText = renderDraftSyncClientScript();
  const clientScriptBuf = Buffer.from(clientScriptText, "utf8");
  const disposers = [];

  disposers.push(
    webServer.register({
      kind: "exact",
      path: UI_DRAFTS_ROUTE_PATH,
      auth: "anonymous",
      async handler(req, res) {
        const gate = checkAccess(req);
        if (!gate?.ok) {
          sendJson(res, gate?.status || 403, { ok: false, error: gate?.error || "拒绝访问" });
          return;
        }
        const method = String(req?.method || "GET").toUpperCase();
        const parsedUrl = new URL(req?.url || UI_DRAFTS_ROUTE_PATH, "http://127.0.0.1");

        if (method === "GET") {
          const hasScopeParam = parsedUrl.searchParams.has("scopeKey");
          if (hasScopeParam) {
            const result = store.get(parsedUrl.searchParams.get("scopeKey") || "");
            sendJson(res, result.status, result);
            return;
          }
          const listed = store.list();
          sendJson(res, listed.status, listed);
          return;
        }

        if (method === "PUT") {
          let body;
          try {
            body = await readJsonBody(req, MAX_DRAFT_TEXT_BYTES + MAX_DRAFT_META_BYTES + 16 * 1024);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err || "Invalid JSON");
            const status = /too large/i.test(msg) ? 413 : 400;
            sendJson(res, status, { ok: false, error: status === 413 ? "请求体过大，单条草稿上限 128KB" : "请求体必须为合法 JSON 对象" });
            return;
          }
          const result = store.put(body);
          sendJson(res, result.status, result);
          return;
        }

        if (method === "DELETE") {
          let body = {};
          const queryScopeKey = parsedUrl.searchParams.get("scopeKey") || "";
          const queryClientId = parsedUrl.searchParams.get("clientId") || "";
          const queryUpdatedAt = parsedUrl.searchParams.get("updatedAt") || "";
          const queryForce = parsedUrl.searchParams.get("force") === "1" || parsedUrl.searchParams.get("force") === "true";
          const hasBodyStream = Boolean(req?.body !== undefined || Number(req?.headers?.["content-length"] || 0) > 0 || req?.headers?.["transfer-encoding"]);
          if (hasBodyStream) {
            try {
              body = await readJsonBody(req, 32 * 1024);
            } catch {
              sendJson(res, 400, { ok: false, error: "请求体必须为合法 JSON 对象" });
              return;
            }
          }
          const result = store.remove({
            scopeKey: body.scopeKey !== undefined ? body.scopeKey : queryScopeKey,
            clientId: body.clientId !== undefined ? body.clientId : queryClientId,
            updatedAt: body.updatedAt !== undefined ? body.updatedAt : (queryUpdatedAt || undefined),
            force: body.force === true || queryForce,
          });
          sendJson(res, result.status, result);
          return;
        }

        res.setHeader?.("Allow", "GET, PUT, DELETE");
        sendJson(res, 405, { ok: false, error: `草稿同步接口仅支持 GET / PUT / DELETE，不支持 ${method}` });
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: UI_DRAFTS_CLIENT_SCRIPT_PATH,
      auth: "anonymous",
      handler(req, res) {
        const gate = checkAccess(req);
        if (!gate?.ok) {
          sendJson(res, gate?.status || 403, { ok: false, error: gate?.error || "拒绝访问" });
          return;
        }
        const method = String(req?.method || "GET").toUpperCase();
        if (method !== "GET" && method !== "HEAD") {
          res.setHeader?.("Allow", "GET, HEAD");
          sendJson(res, 405, { ok: false, error: `Method ${method} not allowed` });
          return;
        }
        res.statusCode = 200;
        res.setHeader?.("content-type", "application/javascript; charset=utf-8");
        res.setHeader?.("cache-control", "no-store");
        res.setHeader?.("content-length", String(clientScriptBuf.byteLength));
        res.end?.(method === "HEAD" ? undefined : clientScriptBuf);
      },
    }),
  );

  return {
    routePath: UI_DRAFTS_ROUTE_PATH,
    clientScriptPath: UI_DRAFTS_CLIENT_SCRIPT_PATH,
    store,
    dispose() {
      for (const fn of disposers.splice(0)) {
        try { fn(); } catch { /* ignore */ }
      }
    },
  };
}
