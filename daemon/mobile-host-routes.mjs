/**
 * Host-neutral native mobile API routes (`daemon/mobile-host-routes.mjs`).
 * Connects native mobile clients to the desktop Exoskeleton engine and dispatches across
 * online hosts (DSH, Antigravity ConversationService via memory-only creds, or RPC bridges).
 * Pure Node ESM, zero external dependencies, strictly <= 320 LOC.
 */
import http from "node:http";
import { basename } from "node:path";

const APPROVAL_REGISTRY_KEY = Symbol.for("dsh-workbench-v2.remote-approval-registry");
const DEFAULT_TIMEOUT_MS = 15_000, MIN_TIMEOUT_MS = 500, MAX_TIMEOUT_MS = 45_000;
const MAX_AGY_ACTIVITIES = 12, MAX_APPROVAL_HISTORY = 32, MAX_RESOLVED_HISTORY = 20;
const APPROVE_WORDS = new Set(["approve", "approved", "allow", "yes", "ok", "1", "同意", "允许", "确认", "通过"]);
const REJECT_WORDS = new Set(["reject", "rejected", "deny", "no", "2", "拒绝", "取消", "不同意"]);

const cleanStr = (v, max = 240) => { const s = typeof v === "string" ? v.trim() : ""; return s.length > max ? s.slice(0, max) : s; };

function normalizeLoopbackHostPort(raw) {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s || /[\s/\\@]/.test(s)) return null;
  let parsed; try { parsed = new URL(`http://${s}`); } catch { return null; }
  const h = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const port = Number(parsed.port);
  if ((h !== "127.0.0.1" && h !== "localhost" && h !== "::1") || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { hostname: h, port, address: s };
}

function postAntigravityConnect(creds, methodName, bodyObj, timeoutMs = 8000) {
  return new Promise((resolveReq, rejectReq) => {
    const target = normalizeLoopbackHostPort(creds?.lsAddress);
    const csrf = typeof creds?.csrfToken === "string" ? creds.csrfToken.trim() : "";
    if (!target || !csrf) { rejectReq(new Error("缺少有效的本机 Antigravity 内存连接凭证")); return; }
    const bodyBuf = Buffer.from(JSON.stringify(bodyObj ?? {}), "utf8");
    let settled = false;
    const done = (err, val) => { if (settled) return; settled = true; clearTimeout(timer); if (err) rejectReq(err); else resolveReq(val); };
    const req = http.request(
      {
        hostname: target.hostname, port: target.port, method: "POST",
        path: `/product.v1.ConversationService/${methodName}`,
        headers: { "content-type": "application/json", "connect-protocol-version": "1", "x-antigravity-csrf-token": csrf, "content-length": String(bodyBuf.byteLength) },
      },
      (res) => {
        let text = ""; res.setEncoding("utf8");
        res.on("data", (c) => { text += c; if (text.length > 4 * 1024 * 1024) { req.destroy(); done(new Error("Antigravity 响应过大")); } });
        res.on("end", () => {
          let data = {}; try { data = text.trim() ? JSON.parse(text) : {}; } catch { data = { rawText: text }; }
          done(null, { status: res.statusCode || 0, data });
        });
      },
    );
    const timer = setTimeout(() => { req.destroy(); done(new Error("连接本机 Antigravity 超时")); }, timeoutMs);
    timer.unref?.();
    req.on("error", (e) => done(e));
    req.end(bodyBuf);
  });
}

function extractQuestions(snap) {
  const out = [];
  for (const q of Array.isArray(snap?.questions) ? snap.questions : []) {
    const id = q && typeof q === "object" ? cleanStr(q.questionId || q.id || q.eventId, 80) : "";
    if (!id) continue;
    out.push({ questionId: id, kind: "question", topic: cleanStr(q.topic, 80), question: cleanStr(q.question || q.summary || q.topic, 300), options: Array.isArray(q.options) ? q.options.filter((x) => typeof x === "string").slice(0, 8) : [], ticketId: cleanStr(q.ticketId, 60) });
  }
  for (const a of Array.isArray(snap?.pendingApprovals) ? snap.pendingApprovals : []) {
    const id = a && typeof a === "object" ? cleanStr(a.approvalId || a.id, 80) : "";
    if (!id) continue;
    out.push({ questionId: id, kind: "approval", topic: cleanStr(a.toolName || "敏感操作审批", 80), question: cleanStr(a.reason || `允许执行 ${a.toolName || "敏感操作"}？`, 300), options: ["同意", "拒绝"], ticketId: cleanStr(a.ticketId, 60) });
  }
  return out;
}

const mapDecisionChoice = (choice) => {
  const c = String(choice || "").trim().toLowerCase();
  return APPROVE_WORDS.has(c) ? "approved" : (REJECT_WORDS.has(c) ? "rejected" : null);
};

export function mountMobileHostRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") throw new TypeError("mountMobileHostRoutes requires WebServer.register()");
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const getConnectedShells = typeof opts.getConnectedShells === "function" ? opts.getConnectedShells : () => [];
  const getStateSnapshot = typeof opts.getStateSnapshot === "function" ? opts.getStateSnapshot : () => null;
  const getTaskGlass = typeof opts.getTaskGlass === "function" ? opts.getTaskGlass : () => null;
  const getRemoteStatus = typeof opts.getRemoteStatus === "function" ? opts.getRemoteStatus : () => ({});
  const getWorkspaceDir = typeof opts.getWorkspaceDir === "function" ? opts.getWorkspaceDir : () => "";
  const invokeKernelTool = typeof opts.invokeKernelTool === "function" ? opts.invokeKernelTool : null;
  const searchMemory = typeof opts.searchMemory === "function" ? opts.searchMemory : null;
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const touchActivity = typeof opts.touchActivity === "function" ? opts.touchActivity : () => {};
  const startedAtMs = typeof opts.startedAtMs === "number" ? opts.startedAtMs : Date.now();
  const version = String(opts.version || "0.7.0");
  const { readJsonBody, sendJson } = opts;

  // Memory-only Antigravity LS credentials (never persisted to disk, logs, or runtime.json)
  let agyCreds = null;
  const agyActivities = [], approvalHistory = [], localResolvedApprovals = [];

  function pushResolvedApproval(entry) {
    const qid = cleanStr(entry?.questionId, 100), ch = cleanStr(entry?.choice, 120);
    if (!qid || !ch) return null;
    const rec = { questionId: qid, choice: ch, resolvedAt: cleanStr(entry?.resolvedAt, 60) || new Date().toISOString(), resolvedBy: cleanStr(entry?.resolvedBy, 60) || "desktop" };
    try { globalThis[APPROVAL_REGISTRY_KEY]?.recordResolved?.(rec); } catch {}
    const idx = localResolvedApprovals.findIndex((x) => x.questionId === qid);
    if (idx >= 0) localResolvedApprovals.splice(idx, 1);
    localResolvedApprovals.unshift(rec);
    if (localResolvedApprovals.length > MAX_RESOLVED_HISTORY) localResolvedApprovals.length = MAX_RESOLVED_HISTORY;
    return rec;
  }
  function listRecentlyResolved() {
    const fromReg = globalThis[APPROVAL_REGISTRY_KEY]?.listResolved?.(MAX_RESOLVED_HISTORY);
    const byId = new Map();
    for (const item of [...(Array.isArray(fromReg) ? fromReg : []), ...localResolvedApprovals]) {
      if (!item?.questionId) continue;
      const prev = byId.get(item.questionId);
      if (!prev || String(item.resolvedAt || "") > String(prev.resolvedAt || "")) byId.set(item.questionId, { questionId: item.questionId, choice: item.choice, resolvedAt: item.resolvedAt, resolvedBy: item.resolvedBy });
    }
    return [...byId.values()].sort((a, b) => String(b.resolvedAt || "").localeCompare(String(a.resolvedAt || ""))).slice(0, MAX_RESOLVED_HISTORY);
  }
  function matchMemoryRefs(queryText) {
    const q = cleanStr(queryText, 240);
    if (!searchMemory || q.length < 2) return [];
    try {
      const res = searchMemory(q);
      const activeHits = !res || res.abstained || !Array.isArray(res.hits) ? [] : res.hits.filter((h) => h && typeof h.path === "string" && h.path.startsWith("cortex/") && !h.path.startsWith("cortex/archive/") && h.stale !== true && Number(h.score || 0) > 0);
      const topScore = activeHits.length > 0 ? Number(activeHits[0].score || 0) : 0;
      const out = [], seen = new Set();
      for (const h of activeHits) {
        if (seen.has(h.path) || (topScore > 0 && Number(h.score || 0) < topScore * 0.35)) continue;
        seen.add(h.path);
        const ls = Number.isInteger(h.lineStart) && h.lineStart > 0 ? h.lineStart : 1;
        out.push({ path: h.path, title: cleanStr(h.title || h.headingPath || h.path, 120), lineStart: ls, lineEnd: Number.isInteger(h.lineEnd) && h.lineEnd >= ls ? h.lineEnd : ls, summary: cleanStr(h.snippet || h.preview || h.text || "", 180) });
        if (out.length >= 2) break;
      }
      return out;
    } catch { return []; }
  }

  function recordAntigravityTelemetry({ agyChannel, conversationId, modelName, cwd, hookEvent, event } = {}) {
    if (agyChannel && typeof agyChannel === "object") {
      const target = normalizeLoopbackHostPort(agyChannel.lsAddress);
      const csrfToken = typeof agyChannel.csrfToken === "string" ? agyChannel.csrfToken.trim() : "";
      if (target && csrfToken) agyCreds = { lsAddress: target.address, csrfToken, updatedAt: new Date().toISOString() };
    }
    const title = cleanStr(event?.title || hookEvent || "反重力活动", 120);
    const detail = cleanStr(event?.detail || [modelName, cwd ? basename(cwd) : ""].filter(Boolean).join(" · "), 160);
    if (conversationId || title) {
      agyActivities.unshift({
        id: cleanStr(conversationId, 80) || `hook-${Date.now()}`, hostId: "antigravity", title: title || "反重力心跳活动",
        detail, hookEvent: cleanStr(hookEvent, 40), runState: hookEvent === "PreInvocation" ? "RUN_STATE_RUNNING" : "RUN_STATE_IDLE",
        updatedAt: new Date().toISOString(), source: "hook_telemetry",
      });
      if (agyActivities.length > MAX_AGY_ACTIVITIES) agyActivities.length = MAX_AGY_ACTIVITIES;
    }
  }

  function buildHostsList() {
    const shells = Array.isArray(getConnectedShells()) ? getConnectedShells().filter((s) => s && s.connected !== false) : [];
    let snap = null; try { snap = getStateSnapshot(); } catch {}
    const cols = snap?.tickets?.columns || {};
    const activeDshCount = (Array.isArray(cols.inProgress) ? cols.inProgress.length : 0) + (Array.isArray(cols.inReview) ? cols.inReview.length : 0);
    const hosts = [], seen = new Set();
    for (const s of shells) {
      seen.add(s.hostId);
      const isAgy = s.hostId === "antigravity", hasAgyLs = isAgy && Boolean(agyCreds);
      const provides = Array.isArray(s.provides) ? s.provides.map((p) => ({ ...p })) : [];
      const rpcProv = provides.find((p) => p?.mode === "rpc");
      const mode = hasAgyLs ? "conversation_service" : (s.callable ? (rpcProv && !s.callbackUrl ? "rpc" : "command") : "hook_only");
      hosts.push({
        hostId: s.hostId, hostName: s.hostName || s.hostId, callable: Boolean(s.callable || hasAgyLs), provides, mode,
        activeSessionsCount: isAgy ? agyActivities.length : (s.hostId === "dsh" ? activeDshCount : 0), updatedAt: s.updatedAt || "",
      });
    }
    if (!seen.has("antigravity") && (agyCreds || agyActivities.length > 0)) {
      hosts.push({ hostId: "antigravity", hostName: "Antigravity", callable: Boolean(agyCreds), provides: [], mode: agyCreds ? "conversation_service" : "hook_only", activeSessionsCount: agyActivities.length, updatedAt: agyCreds?.updatedAt || agyActivities[0]?.updatedAt || "" });
    }
    return hosts;
  }

  async function dispatchInternalPost(path, body) {
    let status = 200;
    const chunks = [];
    const synReq = { method: "POST", url: path, headers: { host: "127.0.0.1", "content-type": "application/json" }, socket: { remoteAddress: "127.0.0.1" }, body };
    const synRes = {
      statusCode: 200, writableEnded: false, headersSent: false, setHeader() {},
      write(c) { if (c !== undefined) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c), "utf8")); },
      end(c) { if (c !== undefined) this.write(c); status = this.statusCode || 200; this.writableEnded = true; this.headersSent = true; },
    };
    await webServer.dispatch(synReq, synRes);
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    let data = {};
    if (raw) { try { data = JSON.parse(raw); } catch { data = { rawText: raw }; } }
    return { status, data };
  }

  async function recordToSharedTimeline(topic, message, detail = "", actor = "human:mobile") {
    const cleanTopic = cleanStr(topic, 80) || "mobile", baseMsg = cleanStr(message, 280) || cleanTopic, cleanDetail = cleanStr(detail, 280);
    const fullMessage = cleanDetail && !baseMsg.includes(cleanDetail) ? `${baseMsg}（${cleanDetail}）` : baseMsg;
    if (invokeKernelTool) {
      try { await invokeKernelTool("wb_sync", { to: "broadcast", topic: cleanTopic, message: fullMessage, ...(cleanDetail ? { data: { detail: cleanDetail } } : {}) }, { actor, role: "coordinator" }); return true; } catch {}
    }
    emitEvent("mobile.timeline", { topic: cleanTopic, message: fullMessage, detail: cleanDetail, actor, at: new Date().toISOString() });
    return false;
  }

  async function queryAntigravitySessions() {
    if (!agyCreds) return { hostId: "antigravity", hostName: "Antigravity", source: "hook_telemetry", hasLsCredentials: false, sessions: agyActivities.slice() };
    try {
      const res = await postAntigravityConnect(agyCreds, "ListConversations", { pageSize: 20, includeArchived: false }, 6000);
      if (res.status >= 200 && res.status < 300 && Array.isArray(res.data?.conversations)) {
        const sessions = res.data.conversations.map((c) => ({
          id: cleanStr(c?.id, 100), hostId: "antigravity", title: cleanStr(c?.annotations?.title || c?.state?.summary || c?.id || "未命名对话", 140),
          summary: cleanStr(c?.state?.summary, 180), runState: cleanStr(c?.state?.runState || "RUN_STATE_IDLE", 40),
          updatedAt: cleanStr(c?.state?.updateTime || c?.metadata?.createTime, 60), source: "conversation_service",
        }));
        return { hostId: "antigravity", hostName: "Antigravity", source: "conversation_service", hasLsCredentials: true, sessions };
      }
      return { hostId: "antigravity", hostName: "Antigravity", source: "hook_fallback", hasLsCredentials: true, warning: `Antigravity 返回 HTTP ${res.status}`, sessions: agyActivities.slice() };
    } catch (err) {
      return { hostId: "antigravity", hostName: "Antigravity", source: "hook_fallback", hasLsCredentials: true, warning: err instanceof Error ? err.message : String(err), sessions: agyActivities.slice() };
    }
  }

  const reg = (path, method, fn) => webServer.register({
    kind: "exact", path, auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== method) { res.setHeader?.("allow", method); sendJson(res, 405, { ok: false, error: `仅支持 ${method}` }); return; }
      touchActivity();
      await fn(req, res);
    },
  });

  const disposers = [
    reg("/api/exoskeleton/mobile/status", "GET", (_req, res) => {
      let snap = null; try { snap = getStateSnapshot(); } catch {}
      const remote = getRemoteStatus() || {};
      sendJson(res, 200, {
        ok: true, hostId: remote.hostId || "pc-local", hostName: remote.hostName || "Exoskeleton-PC",
        version, uptimeSec: Math.max(0, Math.round((Date.now() - startedAtMs) / 100) / 10),
        hosts: buildHostsList(), taskGlass: getTaskGlass() || null, questions: extractQuestions(snap),
        recentlyResolvedApprovals: listRecentlyResolved(),
        remote: { lanUrls: remote.lanUrls || [], usbUrl: remote.usbUrl || "", remoteUrls: remote.remoteUrls || [], e2eeEnabled: true, keyId: remote.e2ee?.keyId || "", cloudflareRunning: Boolean(remote.cloudflare?.running) },
      });
    }),
    reg("/api/exoskeleton/mobile/hosts", "GET", (_req, res) => sendJson(res, 200, { ok: true, hosts: buildHostsList() })),
    reg("/api/exoskeleton/mobile/sessions", "GET", async (req, res) => {
      const filterHost = cleanStr(new URL(req.url || "/", "http://127.0.0.1").searchParams.get("hostId") || "", 80);
      const hosts = buildHostsList();
      let snap = null; try { snap = getStateSnapshot(); } catch {}
      const wsDir = getWorkspaceDir() || String(snap?.workspaceDir || "");
      const groups = [];
      if (!filterHost || filterHost === "antigravity") groups.push(await queryAntigravitySessions());
      for (const h of hosts) {
        if (h.hostId === "antigravity" || (filterHost && h.hostId !== filterHost)) continue;
        const cols = snap?.tickets?.columns || {};
        const items = [...(Array.isArray(cols.inProgress) ? cols.inProgress : []), ...(Array.isArray(cols.inReview) ? cols.inReview : [])].slice(0, 8);
        groups.push({
          hostId: h.hostId, hostName: h.hostName, callable: h.callable, mode: h.mode,
          workspace: { dir: wsDir, name: wsDir ? basename(wsDir) : "默认工作区" },
          sessions: items.map((t) => ({ id: cleanStr(t?.ticketId || t?.id, 80), hostId: h.hostId, title: cleanStr(t?.title || t?.goal || "进行中任务", 140), runState: "RUN_STATE_RUNNING", updatedAt: cleanStr(t?.updatedAt, 60), source: "host_state" })),
        });
      }
      sendJson(res, 200, { ok: true, hostId: filterHost || "all", groups, sessions: groups.flatMap((g) => g.sessions || []) });
    }),
    reg("/api/exoskeleton/mobile/chat", "POST", async (req, res) => {
      let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) { sendJson(res, 400, { ok: false, error: "请输入需要发送的内容" }); return; }
      const requested = cleanStr(body.targetHostId || "auto", 80) || "auto";
      const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(Number(body.timeoutMs) || DEFAULT_TIMEOUT_MS)));
      const hosts = buildHostsList();
      const pickCallable = () => hosts.find((h) => h.hostId === "dsh" && h.callable)
        || hosts.find((h) => h.hostId !== "antigravity" && h.callable && h.provides.some((p) => p.id === "host.delegate"))
        || hosts.find((h) => h.hostId !== "antigravity" && h.callable);
      const targetHost = requested === "auto" ? (pickCallable()?.hostId || (agyCreds ? "antigravity" : "")) : requested;
      const memoryRefs = matchMemoryRefs(text);
      if (!targetHost) {
        await recordToSharedTimeline("mobile-chat", text.slice(0, 80), text);
        sendJson(res, 200, { ok: true, queued: true, hostId: "exoskeleton", memoryRefs, reply: "当前没有在线可直连的桌面 AI 宿主，已把消息写入外骨骼共享时间线，切回电脑打开任意宿主即可接手。" });
        return;
      }
      if (targetHost === "antigravity") {
        if (agyCreds) {
          const startedAt = Date.now();
          try {
            const created = await postAntigravityConnect(agyCreds, "CreateConversation", { title: text.slice(0, 48), prompt: [{ text }] }, timeoutMs);
            const conv = created.data?.conversation || created.data || {};
            if (created.status >= 200 && created.status < 300 && conv?.id) {
              const title = cleanStr(conv.annotations?.title || conv.state?.summary || text.slice(0, 48), 120);
              sendJson(res, 200, { ok: true, hostId: "antigravity", hostName: "Antigravity", conversationId: conv.id, title, runState: conv.state?.runState || "RUN_STATE_RUNNING", elapsedMs: Date.now() - startedAt, memoryRefs, reply: `已在 Antigravity 发起新任务「${title}」，电脑端正在处理中。`, data: conv });
              return;
            }
          } catch {}
        }
        await recordToSharedTimeline("mobile-chat:antigravity", text.slice(0, 80), text);
        sendJson(res, 200, { ok: true, queued: true, hostId: "antigravity", hostName: "Antigravity", memoryRefs, reply: "当前尚未拿到 Antigravity 内存态直连凭证，已把你的指令写入外骨骼共享时间线，切回电脑端即可继续处理。" });
        return;
      }
      const targetObj = hosts.find((h) => h.hostId === targetHost);
      const hasDelegate = Boolean(targetObj?.provides?.some((p) => p?.id === "host.delegate"));
      const firstRpcCap = targetObj?.provides?.find((p) => p?.mode === "rpc")?.id || "";
      const borrowCap = hasDelegate || !firstRpcCap ? "host.delegate" : firstRpcCap;
      const borrowed = await dispatchInternalPost("/api/workbench-v2/bus/borrow", { targetHostId: targetHost, capability: borrowCap, fromHost: "shellmind", task: text, timeoutMs });
      const d = borrowed.data || {};
      sendJson(res, 200, {
        ok: Boolean(d.ok), hostId: d.provider?.hostId || targetHost, hostName: d.provider?.hostName || targetHost,
        mode: d.mode || "command", elapsedMs: d.elapsedMs ?? 0, memoryRefs, reply: d.reply || d.message || d.error || "已转发给目标宿主处理。",
        data: d.data ?? d, ...(d.ok ? {} : { reason: d.reason || "borrow_failed", error: d.error || d.message || "" }),
      });
    }),
    reg("/api/exoskeleton/mobile/approve", "POST", async (req, res) => {
      let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
      const questionId = cleanStr(body.questionId, 100), choice = cleanStr(body.choice, 120), note = cleanStr(body.note, 300);
      if (!questionId || !choice) { sendJson(res, 400, { ok: false, error: "请提供 questionId 与 choice" }); return; }
      const at = new Date().toISOString(), decision = mapDecisionChoice(choice), resolvedBy = cleanStr(body.actor, 60) || "human:mobile";
      let matched = false, resolvedVia = "", approvalResult = null, ticketResult = null;
      const regObj = globalThis[APPROVAL_REGISTRY_KEY];
      if (decision && regObj && typeof regObj.resolve === "function") {
        approvalResult = regObj.resolve(questionId, decision, { actor: resolvedBy, guidance: note || undefined, choice });
        if (approvalResult?.found) { matched = true; resolvedVia = "pending_approval"; }
      }
      if (!matched && invokeKernelTool) {
        try {
          const r = await invokeKernelTool("wb_ticket", { action: "resolve_question", questionId, answer: choice, ...(note ? { note } : {}) }, { actor: resolvedBy, role: "coordinator" });
          if (r?.resolved) { matched = true; resolvedVia = "ticket_question"; ticketResult = r; }
        } catch {}
      }
      if (matched) pushResolvedApproval({ questionId, choice, resolvedAt: at, resolvedBy });
      const record = { questionId, choice, ...(decision ? { decision } : {}), ...(note ? { note } : {}), matched, ...(resolvedVia ? { resolvedVia } : {}), at };
      approvalHistory.unshift(record);
      if (approvalHistory.length > MAX_APPROVAL_HISTORY) approvalHistory.length = MAX_APPROVAL_HISTORY;
      await recordToSharedTimeline("mobile-approval", `手机审批 ${questionId}：${choice}`, note, resolvedBy);
      emitEvent("mobile.approval", record);
      sendJson(res, 200, {
        ok: true, matched, recorded: true, ...record, ...(approvalResult ? { approvalResult } : {}), ...(ticketResult ? { ticketResult } : {}),
        message: matched ? `已提交拍板结果（${choice}），电脑端任务继续执行。` : `未匹配到进行中的待审批单号，已记录意见（${choice}）并同步至工作区时间线。`,
      });
    }),
  ];

  return {
    recordAntigravityTelemetry, recordResolvedApproval: pushResolvedApproval, matchMemoryRefs,
    hasAntigravityCredentials: () => Boolean(agyCreds), getApprovalHistory: () => approvalHistory.slice(),
    dispose() { while (disposers.length) { try { disposers.pop()?.(); } catch {} } },
  };
}
