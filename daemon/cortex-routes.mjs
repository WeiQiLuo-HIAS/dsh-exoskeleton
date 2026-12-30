/**
 * Exocortex HTTP route module (`daemon/cortex-routes.mjs`).
 *
 * Mounts clean REST endpoints under `/api/exoskeleton/memory/*` and `/api/exoskeleton/tape/*`
 * onto any `WebServer` adapter implementing `register({ kind, path, auth, handler }) => dispose`.
 * Pure Node ESM, zero external dependencies.
 */

import {
  headerValue,
  isLoopbackAddress,
  isLoopbackHostHeader,
  readJsonBody as readJsonBodyShared,
  sendJson,
} from "../core/shared-http.mjs";

const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;
const readJsonBody = (req) => readJsonBodyShared(req, MAX_JSON_BODY_BYTES);

function isPrivateOrLoopbackAddress(rawAddr) {
  const clean = String(rawAddr || "").trim().replace(/%\S+$/, "").replace(/^::ffff:/i, "").toLowerCase();
  if (!clean) return false;
  if (clean === "127.0.0.1" || clean === "::1" || clean.startsWith("fe80:") || clean.startsWith("fc") || clean.startsWith("fd")) {
    return true;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;
  if (a === 127 || a === 10 || (a === 192 && b === 168)) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return a === 169 && b === 254;
}

function defaultCheckLocalAccess(req, verifyBearerToken) {
  if (req?.socket === undefined && req?.connection === undefined && req?.headers === undefined) {
    return { ok: true, status: 200, error: "" };
  }
  for (const proxy of ["x-forwarded-for", "x-real-ip", "forwarded"]) {
    if (headerValue(req, proxy)) {
      return { ok: false, status: 403, error: `禁止通过代理头 (${proxy}) 访问本地记忆接口` };
    }
  }
  const rawAddr = String(req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? "").trim();
  const auth = headerValue(req, "authorization");
  if (/^Bearer\s+/i.test(auth) && typeof verifyBearerToken === "function") {
    if (rawAddr && !isPrivateOrLoopbackAddress(rawAddr)) {
      return { ok: false, status: 403, error: "仅允许本机或局域网私有网段访问本地记忆接口" };
    }
    const token = auth.replace(/^Bearer\s+/i, "").trim();
    if (verifyBearerToken(token)) {
      return { ok: true, status: 200, error: "" };
    }
    return { ok: false, status: 401, error: "访问密钥无效，请重新配对后再同步记忆" };
  }
  if (rawAddr && !isLoopbackAddress(rawAddr)) {
    return { ok: false, status: 403, error: "仅允许本机回环地址访问本地记忆接口" };
  }
  const host = headerValue(req, "host");
  if (host && !isLoopbackHostHeader(host)) {
    return { ok: false, status: 403, error: "非法 Host 请求头" };
  }
  const origin = headerValue(req, "origin");
  if (origin) {
    if (origin === "null") return { ok: false, status: 403, error: "禁止来自 null 来源的请求" };
    let parsed;
    try { parsed = new URL(origin); } catch { return { ok: false, status: 403, error: "非法 Origin 请求头" }; }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, status: 403, error: "不支持的 Origin 协议" };
    }
    if (host && parsed.host.toLowerCase() !== host.toLowerCase()) {
      return { ok: false, status: 403, error: "跨源请求已被本地记忆安全网关拦截" };
    }
    if (!host && !isLoopbackHostHeader(parsed.host)) {
      return { ok: false, status: 403, error: "非本机来源请求已被拦截" };
    }
  }
  return { ok: true, status: 200, error: "" };
}

function parseBoolParam(val, fallback) {
  if (val === null || val === undefined || val === "") return fallback;
  const low = String(val).trim().toLowerCase();
  if (low === "1" || low === "true" || low === "yes") return true;
  if (low === "0" || low === "false" || low === "no") return false;
  return fallback;
}

function resolveDefaultMobileProposeBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const hasExplicitPath = body.path !== undefined && body.path !== null && !(typeof body.path === "string" && body.path.trim() === "");
  if (hasExplicitPath) return body;
  const rawContent = typeof body.content === "string" && body.content.trim()
    ? body.content.trim()
    : (typeof body.summary === "string" && body.summary.trim() ? body.summary.trim() : "");
  if (!rawContent) return body;
  const rawDomain = typeof body.domain === "string" ? body.domain.trim().toLowerCase() : "";
  const slug = rawDomain.replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  const safePath = slug ? `domains/${slug}.md` : "domains/mobile-notes.md";
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) : "";
  const formattedContent = title && !rawContent.startsWith("#") && !rawContent.startsWith("---")
    ? `## ${title}\n${rawContent}`
    : rawContent;
  return {
    ...body,
    path: safePath,
    mode: typeof body.mode === "string" && body.mode.trim() ? body.mode.trim() : "append",
    content: formattedContent,
    ...(typeof body.actor === "string" && body.actor.trim() ? {} : { actor: "human" }),
  };
}

function resolveMarkStaleCardPath(body) {
  let raw = "";
  for (const key of ["path", "cardId", "id"]) {
    const val = body?.[key];
    if (typeof val === "string" && val.trim()) {
      raw = val.trim();
      break;
    }
  }
  if (!raw || /[\0\r\n:?#]/.test(raw) || raw.startsWith("/") || raw.startsWith("\\") || /^[a-zA-Z]:/.test(raw)) {
    return "";
  }
  const parts = raw.replace(/\\/g, "/").split("/");
  if (parts.some((seg) => !seg || seg === "." || seg === "..")) return "";
  const rel = parts[0] === "cortex" ? parts.slice(1).join("/") : parts.join("/");
  if (!rel || rel === "00_INDEX.md" || !/^(canon|domains|playbooks|archive)\/.+\.md$/i.test(rel)) return "";
  const base = rel.slice(rel.lastIndexOf("/") + 1);
  if (!base || base.toLowerCase() === ".md") return "";
  return `cortex/${rel}`;
}

/**
 * Mount all Exocortex REST routes onto `webServer`.
 *
 * @param {{ register: Function }} webServer
 * @param {{ cortex: any; ensureAuth?: (req: any, res: any) => boolean | Promise<boolean> | { ok: boolean; status?: number; error?: string } }} deps
 * @returns {() => void} composite disposer
 */
export function mountCortexRoutes(webServer, { cortex, ensureAuth, verifyBearerToken, onCortexActivity } = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountCortexRoutes requires a WebServer with register()");
  }
  if (!cortex) {
    throw new TypeError("mountCortexRoutes requires a cortex instance");
  }

  async function runAuth(req, res) {
    if (typeof ensureAuth === "function") {
      const verdict = await ensureAuth(req, res);
      if (res.writableEnded) return false;
      if (verdict === false) {
        sendJson(res, 403, { ok: false, error: "Forbidden" });
        return false;
      }
      if (verdict && typeof verdict === "object" && verdict.ok === false) {
        sendJson(res, verdict.status || 403, { ok: false, error: verdict.error || "Forbidden" });
        return false;
      }
      return true;
    }
    const gate = defaultCheckLocalAccess(req, verifyBearerToken);
    if (!gate.ok) {
      sendJson(res, gate.status, { ok: false, error: gate.error });
      return false;
    }
    return true;
  }

  function registerEndpoint(path, allowedMethods, handler) {
    const methods = new Set(allowedMethods.map((m) => m.toUpperCase()));
    return webServer.register({
      kind: "exact",
      path,
      auth: "anonymous",
      handler: async (req, res) => {
        const ok = await runAuth(req, res);
        if (!ok) return;
        const method = String(req.method || "GET").toUpperCase();
        if (!methods.has(method)) {
          res.setHeader("allow", [...methods].join(", "));
          sendJson(res, 405, { ok: false, error: `Method ${method} not allowed` });
          return;
        }
        try {
          await handler(req, res, method);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const isClientErr = /required|not found|traversal|invalid|cannot|must (not )?be|already archived|already exists|patch target|missing|disabled|只读外部知识源|不能将外骨骼|找不到该文件夹|不是文件夹|敏感系统目录|非法控制字符|请填写需要接入/i.test(msg);
          sendJson(res, isClientErr ? 400 : 500, { ok: false, error: msg });
        }
      },
    });
  }

  const disposers = [];

  // 1. POST /api/exoskeleton/memory/search
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/search", ["POST"], async (req, res) => {
      const body = await readJsonBody(req);
      const sourceId = typeof body.sourceId === "string" && body.sourceId.trim() ? body.sourceId.trim() : undefined;
      const result = cortex.search({
        query: body.query,
        queries: Array.isArray(body.queries) ? body.queries : undefined,
        domain: body.domain,
        ...(sourceId ? { sourceId } : {}),
        includeArchive: body.includeArchive === true,
        includeTape: sourceId ? false : body.includeTape !== false,
        topK: body.topK,
        envFingerprint: body.envFingerprint,
        ...(typeof body.blindReview === "boolean" ? { blindReview: body.blindReview } : {}),
        ...(Array.isArray(body.whitelist) ? { whitelist: body.whitelist } : {}),
      });
      sendJson(res, 200, result);
    }),
  );

  // 2. POST /api/exoskeleton/memory/read
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/read", ["POST"], async (req, res) => {
      const body = await readJsonBody(req);
      const result = cortex.readRange({
        path: body.path,
        lineStart: body.lineStart,
        lineEnd: body.lineEnd,
        maxChars: body.maxChars,
      });
      sendJson(res, 200, result);
    }),
  );

  // 3. GET /api/exoskeleton/memory/tree
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/tree", ["GET"], async (req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const domain = url.searchParams.get("domain") || undefined;
      const sourceId = url.searchParams.get("sourceId") || undefined;
      const query = url.searchParams.get("query") || undefined;
      const includeArchive = parseBoolParam(url.searchParams.get("includeArchive"), false);
      const includeTape = sourceId ? false : parseBoolParam(url.searchParams.get("includeTape"), true);
      const topKRaw = url.searchParams.get("topK");
      const blindParam = url.searchParams.get("blindReview");
      const result = cortex.getTree({
        domain,
        ...(sourceId ? { sourceId } : {}),
        query,
        includeArchive,
        includeTape,
        ...(topKRaw ? { topK: Number(topKRaw) } : {}),
        ...(blindParam !== null ? { blindReview: parseBoolParam(blindParam, false) } : {}),
      });
      sendJson(res, 200, result);
    }),
  );

  // 4. POST /api/exoskeleton/memory/propose
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/propose", ["POST"], async (req, res) => {
      const rawBody = await readJsonBody(req);
      const body = resolveDefaultMobileProposeBody(rawBody);
      const result = cortex.propose(body);
      if (typeof onCortexActivity === "function" && !result.blocked) {
        try { onCortexActivity({ action: "propose", path: result.path || body.path || "", status: result.status || "updated", result }); } catch { /* ignore */ }
      }
      sendJson(res, result.blocked ? 403 : 200, result);
    }),
  );

  // 4b. POST /api/exoskeleton/memory/proposals/decide
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/proposals/decide", ["POST"], async (req, res) => {
      const body = await readJsonBody(req);
      const proposalId = typeof body.proposalId === "string" ? body.proposalId.trim() : "";
      if (!proposalId) {
        sendJson(res, 400, { ok: false, error: "proposalId is required" });
        return;
      }
      const result = cortex.resolveProposal(proposalId, {
        decision: body.decision === "reject" ? "reject" : "approve",
        actor: body.actor || "human",
        confirmed: body.confirmed === true,
      });
      if (result.status === "conflict") {
        sendJson(res, 409, result);
        return;
      }
      if (typeof onCortexActivity === "function" && result?.ok !== false && !result.alreadyResolved) {
        try { onCortexActivity({ action: "decide", path: result.path || "", status: body.decision === "reject" ? "rejected" : "approved", result }); } catch { /* ignore */ }
      }
      sendJson(res, 200, result);
    }),
  );

  // 5. GET /api/exoskeleton/memory/cards
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/cards", ["GET"], async (req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const envFingerprint = url.searchParams.get("envFingerprint") || "";
      const blindParam = url.searchParams.get("blindReview");
      sendJson(res, 200, cortex.getCards({
        envFingerprint,
        ...(blindParam !== null ? { blindReview: parseBoolParam(blindParam, false) } : {}),
      }));
    }),
  );

  // 6. POST /api/exoskeleton/memory/mark-stale
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/mark-stale", ["POST"], async (req, res) => {
      const body = await readJsonBody(req);
      const rawTarget = [body?.path, body?.cardId, body?.id].find((v) => typeof v === "string" && v.trim()) || "";
      if (/^\/?external\//i.test(rawTarget.trim().replace(/\\/g, "/"))) {
        const blocked = cortex.markStale({ path: rawTarget.trim() });
        sendJson(res, 403, blocked);
        return;
      }
      const cardPath = resolveMarkStaleCardPath(body);
      if (!cardPath) {
        sendJson(res, 400, { ok: false, error: "Missing or invalid cortex card path" });
        return;
      }
      const result = cortex.markStale({
        path: cardPath,
        stale: parseBoolParam(body.stale, true),
        reason: body.reason,
        supersededBy: body.supersededBy,
        actor: body.actor || "human",
        confirmed: body.confirmed === true,
      });
      sendJson(res, result.ok === false ? (result.requiresHumanApproval ? 403 : 400) : 200, result);
    }),
  );

  // 7. POST /api/exoskeleton/memory/feedback
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/feedback", ["POST"], async (req, res) => {
      const body = await readJsonBody(req);
      const result = cortex.recordFeedback(body.locator, body.outcome);
      sendJson(res, 200, result);
    }),
  );

  // 8. POST /api/exoskeleton/tape/append
  disposers.push(
    registerEndpoint("/api/exoskeleton/tape/append", ["POST"], async (req, res) => {
      const body = await readJsonBody(req);
      const result = cortex.appendTape(body);
      sendJson(res, 200, result);
    }),
  );

  // 9. GET | POST /api/exoskeleton/memory/sync
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/sync", ["GET", "POST"], async (req, res, method) => {
      if (method === "GET") {
        sendJson(res, 200, cortex.getSyncStatus());
        return;
      }
      const body = await readJsonBody(req);
      const action = String(body.action || "sync").trim().toLowerCase();
      if (action === "status") {
        sendJson(res, 200, cortex.getSyncStatus());
        return;
      }
      if (action === "configure") {
        sendJson(res, 200, cortex.configureSync(body));
        return;
      }
      if (action === "restore") {
        const result = cortex.restoreFromSync(body);
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }
      const result = cortex.runSync(body);
      sendJson(res, result.ok ? 200 : 400, result);
    }),
  );

  // 10. POST /api/exoskeleton/memory/hygiene (4-stage deterministic context hygiene or Stage-1 externalize)
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/hygiene", ["POST"], async (req, res) => {
      const body = await readJsonBody(req);
      if (String(body.action || "").trim().toLowerCase() === "externalize" || (typeof body.content === "string" && !Array.isArray(body.messages))) {
        const ext = cortex.externalizeLargeOutput({
          content: body.content,
          label: typeof body.label === "string" && body.label.trim() ? body.label.trim() : "tool_output",
          thresholdChars: typeof body.thresholdChars === "number" ? body.thresholdChars : undefined,
          source: typeof body.source === "string" && body.source.trim() ? body.source.trim() : "tool",
        });
        sendJson(res, 200, { ok: true, ...ext });
        return;
      }
      const result = cortex.runContextHygiene({
        messages: Array.isArray(body.messages) ? body.messages : [],
        ...(typeof body.externalizeThresholdChars === "number" ? { externalizeThresholdChars: body.externalizeThresholdChars } : {}),
        ...(typeof body.keepRecentTurns === "number" ? { keepRecentTurns: body.keepRecentTurns } : {}),
        ...(typeof body.minBatchTokens === "number" ? { minBatchTokens: body.minBatchTokens } : {}),
        ...(typeof body.minMessageTokens === "number" ? { minMessageTokens: body.minMessageTokens } : {}),
        includePrefixEnvelope: body.includePrefixEnvelope === true,
        ...(Array.isArray(body.invariants) ? { invariants: body.invariants } : {}),
      });
      sendJson(res, 200, result);
    }),
  );

  // 11. POST /api/exoskeleton/memory/handoff (Stage-4 clean-loop handoff packet + tape anchor)
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/handoff", ["POST"], async (req, res) => {
      const body = await readJsonBody(req);
      const result = cortex.buildCleanLoopHandoff({
        goal: body.goal,
        invariants: Array.isArray(body.invariants) ? body.invariants : [],
        confirmedFacts: Array.isArray(body.confirmedFacts) ? body.confirmedFacts : [],
        nextActions: Array.isArray(body.nextActions) ? body.nextActions : [],
        openQuestions: Array.isArray(body.openQuestions) ? body.openQuestions : [],
        domain: body.domain,
        sessionId: body.sessionId,
        tapeAnchorId: body.tapeAnchorId,
      });
      sendJson(res, 200, result);
    }),
  );

  // 12. GET /api/exoskeleton/memory/blobs/:id (bounded safe read of Stage-1 externalized blob)
  disposers.push(
    webServer.register({
      kind: "prefix",
      path: "/api/exoskeleton/memory/blobs/",
      auth: "anonymous",
      handler: async (req, res) => {
        const ok = await runAuth(req, res);
        if (!ok) return;
        const method = String(req.method || "GET").toUpperCase();
        if (method !== "GET") {
          res.setHeader("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${method} not allowed` });
          return;
        }
        const url = new URL(req.url || "/", "http://127.0.0.1");
        const rawTail = url.pathname.slice("/api/exoskeleton/memory/blobs/".length);
        if (!rawTail || rawTail.includes("/")) {
          sendJson(res, 400, { ok: false, error: "无效的 file_id 路径" });
          return;
        }
        let decodedId = "";
        try { decodedId = decodeURIComponent(rawTail); } catch { sendJson(res, 400, { ok: false, error: "无效的 file_id 编码" }); return; }
        const lineStart = url.searchParams.get("lineStart");
        const lineEnd = url.searchParams.get("lineEnd");
        const maxChars = url.searchParams.get("maxChars");
        const result = cortex.readExternalizedBlob({
          fileId: decodedId,
          ...(lineStart ? { lineStart: Number(lineStart) } : {}),
          ...(lineEnd ? { lineEnd: Number(lineEnd) } : {}),
          ...(maxChars ? { maxChars: Number(maxChars) } : {}),
        });
        sendJson(res, result.ok ? 200 : (result.status || 400), result);
      },
    }),
  );

  // 13. POST /api/exoskeleton/memory/compile (offline read-only tape compiler with hard budget)
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/compile", ["POST"], async (req, res) => {
      const body = await readJsonBody(req);
      const result = cortex.compileMemory({
        ...(typeof body.maxEvents === "number" ? { maxEvents: body.maxEvents } : {}),
        ...(typeof body.maxDurationMs === "number" ? { maxDurationMs: body.maxDurationMs } : {}),
      });
      sendJson(res, 200, result);
    }),
  );

  // 14. GET /api/exoskeleton/memory/compiled-view (stable compiled view + live unconsumed Delta tail)
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/compiled-view", ["GET"], async (req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const domain = url.searchParams.get("domain") || undefined;
      const category = url.searchParams.get("category") || undefined;
      const maxDeltaRaw = url.searchParams.get("maxDeltaEvents");
      sendJson(res, 200, cortex.getCompiledView({
        domain,
        category,
        ...(maxDeltaRaw ? { maxDeltaEvents: Number(maxDeltaRaw) } : {}),
      }));
    }),
  );

  // 15. GET | POST /api/exoskeleton/memory/blind-review (global Clean Blind-Review state machine)
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/blind-review", ["GET", "POST"], async (req, res, method) => {
      if (method === "GET") {
        sendJson(res, 200, cortex.getBlindReview());
        return;
      }
      const body = await readJsonBody(req);
      const result = cortex.setBlindReview({
        ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
        ...(Array.isArray(body.whitelist) ? { whitelist: body.whitelist } : {}),
        ...(typeof body.reason === "string" ? { reason: body.reason } : {}),
        ...(typeof body.actor === "string" ? { actor: body.actor } : {}),
      });
      sendJson(res, 200, result);
    }),
  );

  // 16. POST /api/exoskeleton/memory/probe (isolated strictly read-only history drilldown)
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/probe", ["POST"], async (req, res) => {
      const body = await readJsonBody(req);
      const result = cortex.probeHistory({
        query: body.query,
        queries: Array.isArray(body.queries) ? body.queries : undefined,
        since: body.since,
        until: body.until,
        project: body.project,
        domain: body.domain,
        maxHits: body.maxHits,
        maxChars: body.maxChars,
        ...(typeof body.blindReview === "boolean" ? { blindReview: body.blindReview } : {}),
        ...(Array.isArray(body.whitelist) ? { whitelist: body.whitelist } : {}),
      });
      sendJson(res, 200, result);
    }),
  );

  // 17. GET | POST /api/exoskeleton/memory/preferences (long-term inheritable preferences)
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/preferences", ["GET", "POST"], async (req, res, method) => {
      if (method === "GET") {
        const url = new URL(req.url || "/", "http://127.0.0.1");
        const includeInactive = parseBoolParam(url.searchParams.get("includeInactive"), false);
        const includePaused = parseBoolParam(url.searchParams.get("includePaused"), false);
        sendJson(res, 200, cortex.listPreferences({ includeInactive, includePaused }));
        return;
      }
      const body = await readJsonBody(req);
      if (body.action === "update_scope") {
        const result = cortex.updatePreferenceScope({
          id: body.id || body.preferenceId,
          appliesTo: body.appliesTo,
          ...(typeof body.title === "string" && body.title.trim() ? { title: body.title } : {}),
        });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }
      if (body.action === "pause" || body.action === "resume") {
        const result = cortex.setPreferencePaused({ id: body.id, paused: body.action === "pause" });
        sendJson(res, result.ok ? 200 : 400, result);
        return;
      }
      if (body.action === "revoke" || body.revoke === true) {
        sendJson(res, 200, cortex.revokePreference(body));
        return;
      }
      sendJson(res, 200, cortex.savePreference(body));
    }),
  );

  // 17b. A path returned by this endpoint also works with memory/read, tree and search.
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/playbooks", ["GET", "POST"], async (req, res, method) => {
      let result;
      if (method === "GET") {
        const params = new URL(req.url || "/", "http://127.0.0.1").searchParams;
        result = params.has("path") ? cortex.getPlaybook(params.get("path")) : cortex.listPlaybooks();
      } else {
        const body = await readJsonBody(req);
        result = cortex.changePlaybook(body);
      }
      sendJson(res, result.ok ? 200 : result.status, result);
    }),
  );

  // 18. POST /api/exoskeleton/memory/ephemeral (single-run isolated facts in tape/ephemeral)
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/ephemeral", ["POST"], async (req, res) => {
      const body = await readJsonBody(req);
      sendJson(res, 200, cortex.saveEphemeralFacts(body));
    }),
  );

  // 19. POST /api/exoskeleton/memory/recall-recipe ("照上次的来，这次换成...")
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/recall-recipe", ["POST"], async (req, res) => {
      const body = await readJsonBody(req);
      sendJson(res, 200, cortex.recallRecipe(body));
    }),
  );

  // 20. GET | POST /api/exoskeleton/memory/sources (read-only external knowledge sources management)
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/sources", ["GET", "POST"], async (req, res, method) => {
      if (method === "GET") {
        sendJson(res, 200, cortex.listSources());
        return;
      }
      const body = await readJsonBody(req);
      const action = String(body.action || "add").trim().toLowerCase();
      if (action === "list") {
        sendJson(res, 200, cortex.listSources());
        return;
      }
      if (action === "add") {
        const result = cortex.addSource({
          path: body.path,
          label: body.label,
          kind: body.kind,
          enabled: body.enabled !== false,
          autoDiscovered: body.autoDiscovered === true,
          id: body.id,
        });
        sendJson(res, 200, result);
        return;
      }
      if (action === "toggle") {
        const targetId = typeof body.id === "string" && body.id.trim()
          ? body.id.trim()
          : (typeof body.sourceId === "string" ? body.sourceId.trim() : "");
        const result = cortex.toggleSource(targetId, body.enabled);
        sendJson(res, 200, result);
        return;
      }
      if (action === "remove") {
        const targetId = typeof body.id === "string" && body.id.trim()
          ? body.id.trim()
          : (typeof body.sourceId === "string" ? body.sourceId.trim() : "");
        const result = cortex.removeSource(targetId);
        sendJson(res, 200, result);
        return;
      }
      if (action === "mount_batch") {
        const result = cortex.mountDiscoveredSources(Array.isArray(body.items) ? body.items : []);
        sendJson(res, 200, result);
        return;
      }
      if (action === "files") {
        const targetId = typeof body.id === "string" && body.id.trim()
          ? body.id.trim()
          : (typeof body.sourceId === "string" ? body.sourceId.trim() : "");
        const result = cortex.listSourceFiles(targetId);
        sendJson(res, 200, result);
        return;
      }
      sendJson(res, 400, { ok: false, error: `Unsupported sources action: ${action}` });
    }),
  );

  // 21. POST /api/exoskeleton/memory/sources/discover (whole-machine generic knowledge discovery)
  disposers.push(
    registerEndpoint("/api/exoskeleton/memory/sources/discover", ["POST"], async (req, res) => {
      const body = await readJsonBody(req);
      const result = cortex.discoverSources({
        ...(typeof body.userHome === "string" && body.userHome.trim() ? { userHome: body.userHome.trim() } : {}),
        ...(Array.isArray(body.extraSearchRoots) ? { extraSearchRoots: body.extraSearchRoots } : {}),
      });
      sendJson(res, 200, result);
    }),
  );

  return () => {
    for (const dispose of disposers) {
      try { dispose(); } catch { /* ignore */ }
    }
    disposers.length = 0;
  };
}
