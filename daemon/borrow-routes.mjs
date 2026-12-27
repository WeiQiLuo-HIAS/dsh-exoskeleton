/**
 * Cross-host capability borrow bus (`daemon/borrow-routes.mjs`).
 * Pure Node ESM, zero external dependencies, strictly <= 320 LOC.
 */
import { hasSelection, explicitHostReply } from "./host-execution.mjs";
import { normalizeLoopbackUrl } from "../core/shared-http.mjs";
import { cleanStr as cleanStrShared } from "../core/shared-text-ws.mjs";
export { normalizeLoopbackUrl };
const API_PREFIX = "/api/workbench-v2", DEFAULT_TIMEOUT_MS = 15_000, MIN_TIMEOUT_MS = 500, MAX_TIMEOUT_MS = 45_000;
const TEMPLATE_PATH = "shells/examples/borrow-bridge-template.mjs", GUIDE_PATH = "shells/ECOSYSTEM_REUSE_KIT.md";
const BACKBONE_CAPABILITIES = Object.freeze([
  { id: "memory.threeTrack", label: "我的记忆检索", description: "本机纯文本记忆库，毫秒级三轨无向量搜索，跨软件共享同一份记忆。" },
  { id: "mobile.companion", label: "连接手机", description: "局域网与远程直连手机 ShellMind，支持后台副屏文字采集与双向记忆同步。" },
  { id: "workspace.sandboxUndo", label: "工作区沙盒与撤销修改", description: "独立隔离工作区、多类型成品预览验收，以及无损一键撤销改动。" },
  { id: "surface.taskGlass", label: "实时任务进度面板", description: "按需展开任务阶段、并行进度、真实心跳与刚产出的半成品痕迹。" },
]);
const cleanStr = (v, max = 180) => cleanStrShared(v, max);

/** Normalize explicit `provides` or conservatively derive from capabilities + valid loopback callbackUrl. */
export function normalizeProvides(rawProvides, { capabilities = [], callbackUrl = "" } = {}) {
  const safeCallback = normalizeLoopbackUrl(callbackUrl);
  const capSet = new Set(Array.isArray(capabilities) ? capabilities : []);
  if (Array.isArray(rawProvides)) {
    const seen = new Set();
    const out = [];
    for (const item of rawProvides.slice(0, 32)) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const id = cleanStr(item.id, 80);
      if (!id || seen.has(id)) continue;
      const hasRawEp = typeof item.endpoint === "string" && item.endpoint.trim().length > 0;
      const safeEp = hasRawEp ? normalizeLoopbackUrl(item.endpoint) : "";
      if (hasRawEp && !safeEp) continue;
      const rawMode = typeof item.mode === "string" ? item.mode.trim().toLowerCase() : "";
      const mode = rawMode === "rpc" || rawMode === "command" ? rawMode : (safeEp ? "rpc" : "command");
      if (mode === "rpc" && !safeEp) continue;
      if (mode === "command" && !safeCallback && !safeEp) continue;
      seen.add(id);
      out.push({
        id,
        label: cleanStr(item.label, 80) || id,
        description: cleanStr(item.description, 200),
        mode,
        ...(safeEp ? { endpoint: safeEp } : {}),
      });
    }
    return out;
  }
  if (!safeCallback) return [];
  const derived = [
    { id: "host.delegate", label: "跨宿主任务委托", description: "将任务转交给该在线宿主处理。", mode: "command" },
  ];
  if (capSet.has("guard.cuaGuard") || capSet.has("host.cuaGuard")) {
    derived.push({ id: "desktop.cua", label: "桌面操控与礼貌让路护栏", description: "借助该宿主执行桌面操作并遵守人工键鼠让路保护。", mode: "command" });
  }
  return derived;
}

export function isShellCallable(shell) {
  if (!shell || shell.connected === false) return false;
  if (normalizeLoopbackUrl(shell.callbackUrl)) return true;
  return Array.isArray(shell.provides)
    && shell.provides.some((p) => p && p.mode === "rpc" && Boolean(normalizeLoopbackUrl(p.endpoint)));
}

function buildEcosystemGuides(borrowableMap) {
  const hasAny = (...ids) => ids.some((id) => (borrowableMap.get(id)?.providers?.length ?? 0) > 0);
  const hasRpc = [...borrowableMap.values()].some((e) => e.providers.some((p) => p.mode === "rpc"));
  return [
    { capability: "browser.control", label: "操控浏览器与调试网页", availableNow: hasAny("browser.control"), recommendedRoute: "优先使用当前宿主自带的浏览器插件或插件市场中的官方 Chrome DevTools 插件。", howToUse: "在宿主插件市场启用官方浏览器/DevTools 插件，或用示范薄桥把本机浏览器脚本挂到外骨骼总线。", guidePath: GUIDE_PATH },
    { capability: "desktop.control", label: "操控电脑桌面软件", availableNow: hasAny("desktop.control", "desktop.cua"), recommendedRoute: "优先向已在线且支持桌面操控的宿主（如 DSH）借力，或使用现成桌面自动化 MCP 插件。", howToUse: "如果 DSH 已打开并在线，直接通过 bus/borrow 借用 desktop.cua 或 host.delegate。", guidePath: GUIDE_PATH },
    { capability: "mobile.companion", label: "连接与操控手机", availableNow: true, provider: "exoskeleton-backbone", recommendedRoute: "直接使用外骨骼脊柱自带的手机连接能力（配合手机端 ShellMind），无需另装重复插件。", howToUse: "在反重力调用 exo_exec(op=mobile_status/mobile)，或在 DSH 调用 wb_mobile。", guidePath: "shells/REMOTE_RELAY_KIT.md" },
    { capability: "host.delegate", label: "跨宿主委托任务", availableNow: hasAny("host.delegate"), recommendedRoute: "电脑上同时打开多个桌面 AI 软件时，直接把擅长某类工作的任务委托给另一款在线宿主。", howToUse: "先查 capabilities/directory 确认目标宿主在线且 callable 为 true，再调 bus/borrow 委托任务。", guidePath: GUIDE_PATH },
    { capability: "custom.cli", label: "接入本机命令行、脚本或本地工具", availableNow: hasRpc, recommendedRoute: "用几十行零依赖本地回环薄桥把现成命令或脚本挂上总线，本机所有 AI 软件立刻共用。", howToUse: `照着 ${TEMPLATE_PATH} 改写处理函数并启动，向 /shell/register 声明 provides 与 rpc 回环地址即可。`, guidePath: GUIDE_PATH, templatePath: TEMPLATE_PATH },
  ];
}

function findEcosystemGuide(guides, capability) {
  const key = cleanStr(capability, 80);
  if (key === "desktop.cua") return guides.find((g) => g.capability === "desktop.control") || guides[guides.length - 1];
  return guides.find((g) => g.capability === key) || guides.find((g) => g.capability === "custom.cli") || guides[0];
}

export function buildBorrowDirectory(connectedShells = [], opts = {}) {
  const hostCallableOverride = typeof opts?.isHostCallable === "function" ? opts.isHostCallable : null;
  const hosts = [];
  const borrowableMap = new Map();
  for (const shell of Array.isArray(connectedShells) ? connectedShells : []) {
    if (!shell || shell.connected === false) continue;
    const baseCallable = isShellCallable(shell);
    const callable = Boolean(baseCallable || (hostCallableOverride ? hostCallableOverride(shell) : false));
    const provides = Array.isArray(shell.provides) ? shell.provides.map((p) => ({ ...p })) : [];
    hosts.push({
      hostId: shell.hostId,
      hostName: shell.hostName || shell.hostId,
      callable,
      capabilities: Array.isArray(shell.capabilities) ? shell.capabilities.slice() : [],
      provides,
      updatedAt: shell.updatedAt || "",
    });
    if (!baseCallable) continue;
    for (const p of provides) {
      if (!p?.id) continue;
      let entry = borrowableMap.get(p.id);
      if (!entry) {
        entry = { capability: p.id, label: p.label || p.id, description: p.description || "", providers: [] };
        borrowableMap.set(p.id, entry);
      }
      entry.providers.push({ hostId: shell.hostId, hostName: shell.hostName || shell.hostId, mode: p.mode || "command" });
    }
  }
  const borrowable = [...borrowableMap.values()].sort((a, b) => a.capability.localeCompare(b.capability));
  return { ok: true, backbone: BACKBONE_CAPABILITIES.map((b) => ({ ...b })), hosts, borrowable, ecosystemGuides: buildEcosystemGuides(borrowableMap) };
}

function resolveBorrowTarget(connectedShells, { capability, targetHostId, fromHost, resolveLoopbackCommandUrl }) {
  const online = (Array.isArray(connectedShells) ? connectedShells : []).filter((s) => s && s.connected !== false);
  const pickFromShell = (shell) => {
    const provides = Array.isArray(shell.provides) ? shell.provides : [];
    const exact = capability ? provides.find((p) => p.id === capability) : null;
    if (exact) {
      if (exact.mode === "rpc") {
        const url = normalizeLoopbackUrl(exact.endpoint);
        if (url) return { shell, mode: "rpc", targetUrl: url, capability: exact.id };
      }
      const cmdUrl = resolveLoopbackCommandUrl(exact.endpoint || shell.callbackUrl);
      if (cmdUrl) return { shell, mode: "command", targetUrl: cmdUrl, capability: exact.id };
    }
    if (!capability || capability === "host.delegate") {
      const cmdUrl = resolveLoopbackCommandUrl(shell.callbackUrl);
      if (cmdUrl) return { shell, mode: "command", targetUrl: cmdUrl, capability: capability || "host.delegate" };
      if (!capability && provides.length === 1 && provides[0].mode === "rpc") {
        const url = normalizeLoopbackUrl(provides[0].endpoint);
        if (url) return { shell, mode: "rpc", targetUrl: url, capability: provides[0].id };
      }
    }
    return null;
  };
  if (targetHostId) {
    const found = online.find((s) => s.hostId === targetHostId);
    if (!found) return { ok: false, reason: "no_provider" };
    if (!isShellCallable(found)) return { ok: false, reason: "not_callable", matchedHost: found };
    const hit = pickFromShell(found);
    return hit ? { ok: true, ...hit } : { ok: false, reason: "no_provider", matchedHost: found };
  }
  const callableOthers = online.filter((s) => isShellCallable(s) && (!fromHost || s.hostId !== fromHost));
  for (const shell of callableOthers) {
    if (!(shell.provides || []).some((p) => p.id === capability)) continue;
    const hit = pickFromShell(shell);
    if (hit) return { ok: true, ...hit };
  }
  if (capability === "host.delegate") {
    for (const shell of callableOthers) {
      const hit = pickFromShell(shell);
      if (hit) return { ok: true, ...hit };
    }
  }
  return { ok: false, reason: "no_provider" };
}

export function mountBorrowRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") throw new TypeError("mountBorrowRoutes requires WebServer.register()");
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const getConnectedShells = typeof opts.getConnectedShells === "function" ? opts.getConnectedShells : () => [];
  const resolveLoopbackCommandUrl = typeof opts.resolveLoopbackCommandUrl === "function" ? opts.resolveLoopbackCommandUrl : () => "";
  const postLocalCommand = opts.postLocalCommand;
  const getRemoteToken = typeof opts.getRemoteToken === "function" ? opts.getRemoteToken : () => "";
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const checkExecutionAllowed = typeof opts.checkExecutionAllowed === "function" ? opts.checkExecutionAllowed : () => ({ allowed: true, reason: "", message: "" });
  const evaluatePolicy = typeof opts.evaluatePolicy === "function" ? opts.evaluatePolicy : null;
  const resolveHostCallable = typeof opts.resolveHostCallable === "function" ? opts.resolveHostCallable : null;
  const { readJsonBody, sendJson } = opts;

  async function buildDirectoryWithLiveCallable(shells) {
    if (!resolveHostCallable) return buildBorrowDirectory(shells);
    const overrides = new Map();
    for (const s of Array.isArray(shells) ? shells : []) {
      if (!s || s.connected === false || isShellCallable(s)) continue;
      try {
        const live = await Promise.resolve(resolveHostCallable(s));
        if (live === true) overrides.set(s.hostId, true);
      } catch { /* ignore */ }
    }
    return buildBorrowDirectory(shells, {
      isHostCallable: (s) => overrides.get(s.hostId) === true,
    });
  }

  const disposers = [
    webServer.register({
      kind: "exact",
      path: `${API_PREFIX}/capabilities/directory`,
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader?.("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        sendJson(res, 200, await buildDirectoryWithLiveCallable(getConnectedShells()));
      },
    }),
    webServer.register({
      kind: "exact",
      path: `${API_PREFIX}/bus/borrow`,
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "POST") {
          res.setHeader?.("allow", "POST");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        let body;
        try { body = await readJsonBody(req); } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          return;
        }
        const capability = cleanStr(body.capability, 80);
        const targetHostId = cleanStr(body.targetHostId, 80);
        const fromHost = cleanStr(body.fromHost, 80);
        const task = typeof body.task === "string" ? body.task.trim() : "";
        const action = cleanStr(body.action, 80);
        const args = body.args && typeof body.args === "object" && !Array.isArray(body.args) ? body.args : {};
        const dryRun = body.dryRun === true;
        const idempotent = body.idempotent === true;
        const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(Number(body.timeoutMs) || DEFAULT_TIMEOUT_MS)));
        if (!capability && !targetHostId) {
          sendJson(res, 400, { ok: false, error: "请至少提供 capability 或 targetHostId。" });
          return;
        }
        const connectedShells = getConnectedShells();
        const directory = buildBorrowDirectory(connectedShells);
        const match = resolveBorrowTarget(connectedShells, { capability, targetHostId, fromHost, resolveLoopbackCommandUrl });
        if (!match.ok) {
          const ecosystemGuide = findEcosystemGuide(directory.ecosystemGuides, capability || "host.delegate");
          const message = match.reason === "not_callable"
            ? `目标宿主「${match.matchedHost?.hostName || targetHostId}」当前在线，但没有开放可回环调用接口，暂时无法直接借力。${ecosystemGuide.recommendedRoute}`
            : `当前没有可借用「${capability || targetHostId}」的其他在线宿主。${ecosystemGuide.recommendedRoute}`;
          if (!dryRun) emitEvent("bus.borrow", { ok: false, borrowed: false, reason: match.reason, capability, targetHostId, fromHost, at: new Date().toISOString() });
          sendJson(res, 200, { ok: false, borrowed: false, reason: match.reason, capability, targetHostId, onlineHosts: directory.hosts, ecosystemGuide, message });
          return;
        }
        const provider = { hostId: match.shell.hostId, hostName: match.shell.hostName || match.shell.hostId };
        const safeTargetUrl = normalizeLoopbackUrl(match.targetUrl);
        if (!safeTargetUrl) {
          sendJson(res, 200, { ok: false, borrowed: false, reason: "not_callable", capability: match.capability, targetHostId: provider.hostId, onlineHosts: directory.hosts, ecosystemGuide: findEcosystemGuide(directory.ecosystemGuides, match.capability), message: "目标回环地址无效，已拒绝转发。" });
          return;
        }
        const messaging = ["session.sendMessage","session.sendSelected","chat.sendMessage"].includes(match.capability);
        const addressed = args.sessionId || args.targetSessionId || args.conversationId ||
          body.sessionId || body.targetSessionId || body.conversationId;
        if (messaging && (match.mode !== "rpc" || (addressed && (!targetHostId ||
            !args.sessionId || [args.targetSessionId, args.conversationId, body.sessionId, body.targetSessionId,
              body.conversationId].some(id => id && id !== args.sessionId))))) {
          sendJson(res,422,{ok:false,borrowed:false,reason:"target_not_forwardable",retrySafe:false,
            error:"这条借用路径无法保留指定的宿主与会话。请用 send_session 并提供 targetHostId 和 targetSessionId。"});
          return;
        }
        if (hasSelection(body) || (match.mode!=="rpc" && hasSelection(args))) {
          sendJson(res,422,{ok:false,borrowed:false,reason:"selection_unsupported",retrySafe:false,
            error:"这项借用能力未声明顶层模型或思考档位选择，未调用接收端。"});
          return;
        }
        if (dryRun) {
          sendJson(res, 200, { ok: true, borrowed: false, dryRun: true, capability: match.capability, provider, mode: match.mode, targetUrl: safeTargetUrl, idempotent, retrySafe: idempotent });
          return;
        }
        const safetyGate = checkExecutionAllowed({ readOnly: !messaging && idempotent });
        if (!safetyGate.allowed) {
          emitEvent("bus.borrow", { ok: false, borrowed: false, blocked: true, reason: safetyGate.reason, capability: match.capability, providerHostId: provider.hostId, fromHost: fromHost || "exoskeleton", at: new Date().toISOString() });
          sendJson(res, 200, { ok: false, borrowed: false, blocked: true, reason: safetyGate.reason, retrySafe: false, capability: match.capability, provider, mode: match.mode, error: safetyGate.message, message: safetyGate.message });
          return;
        }
        if (evaluatePolicy && body.bypassPolicy !== true) {
          const polGate = evaluatePolicy({ project: cleanStr(body.project, 120), provider: provider.hostId, capability: match.capability, extraCost: body.extraCost === true, estimatedCost: typeof body.estimatedCost === "number" ? body.estimatedCost : undefined, priceUnknown: body.priceUnknown === true, isExternalShare: body.isExternalShare === true, model: cleanStr(args.model, 100) });
          if (polGate && polGate.allowed === false) {
            emitEvent("policy.blocked", { channel: "bus_borrow", capability: match.capability, providerHostId: provider.hostId, reason: polGate.reason, at: new Date().toISOString() });
            sendJson(res, 403, { ok: false, borrowed: false, blocked: true, blockedByPolicy: true, reason: polGate.reason, retrySafe: false, capability: match.capability, provider, mode: match.mode, error: polGate.message, message: polGate.message });
            return;
          }
        }
        if (match.mode === "command" && !task) {
          sendJson(res, 400, { ok: false, error: "command 模式委托任务需要提供非空的 task。" });
          return;
        }
        if (match.mode === "rpc" && !action && !task) {
          sendJson(res, 400, { ok: false, error: "rpc 模式调用需要至少提供 action 或 task。" });
          return;
        }
        const startedAt = Date.now();
        try {
          const forwarded = match.mode === "rpc"
            ? await postLocalCommand(safeTargetUrl, { capability: match.capability, action: action || "run", args, task, idempotent, fromHost: fromHost || "exoskeleton" }, "", timeoutMs)
            : await postLocalCommand(safeTargetUrl, { channel: "exo-borrow", senderId: fromHost || "exoskeleton", capability: match.capability, text: task, idempotent, waitMs: Math.max(MIN_TIMEOUT_MS, timeoutMs - 1000) }, getRemoteToken(), timeoutMs);
          const raw = forwarded.data && typeof forwarded.data === "object" ? forwarded.data : {};
          // A private response must not reappear under data or in the failure event.
          const nonpublic = obj => obj?.private || obj?.internal || obj?.hidden || obj?.visible === false;
          const restricted = nonpublic(raw) || nonpublic(raw.data);
          const payload = restricted ? {ok:raw.ok !== false} : raw;
          const reply = explicitHostReply(payload);
          const ok = forwarded.status >= 200 && forwarded.status < 300 && payload.ok !== false;
          const elapsedMs = Date.now() - startedAt;
          emitEvent("bus.borrow", { ok, borrowed: ok, capability: match.capability, providerHostId: provider.hostId, providerHostName: provider.hostName, mode: match.mode, idempotent, fromHost: fromHost || "exoskeleton", elapsedMs, ...(ok ? {} : { error: String(payload.error || reply || `HTTP ${forwarded.status}`) }), at: new Date().toISOString() });
          sendJson(res, 200, {
            ok, borrowed: ok, capability: match.capability, provider, mode: match.mode, idempotent, elapsedMs,
            ...(ok && reply ? {reply,replyConfirmed:true} :
              {replyConfirmed:false,...(ok?{note:"接收端已受理，未返回公开答复。"}:{})}),
            ...(restricted ? {} : {data:payload}),
            ...(ok ? {} : { reason: "provider_error", retrySafe: idempotent, error: String(payload.error || reply || `HTTP ${forwarded.status}`) }),
          });
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          const errCode = err && typeof err === "object" ? String(err.code || "") : "";
          const isTimeout = errCode === "ETIMEDOUT" || /超时|timeout|aborted/i.test(error);
          const reason = isTimeout ? "provider_timeout" : "provider_unreachable";
          const retrySafe = idempotent;
          const elapsedMs = Date.now() - startedAt;
          const guardHint = retrySafe ? "" : "（该操作可能有副作用，已标记 retrySafe=false 禁止自动重放）";
          emitEvent("bus.borrow", { ok: false, borrowed: false, reason, idempotent, retrySafe, capability: match.capability, providerHostId: provider.hostId, providerHostName: provider.hostName, mode: match.mode, fromHost: fromHost || "exoskeleton", elapsedMs, error, at: new Date().toISOString() });
          sendJson(res, 200, { ok: false, borrowed: false, reason, idempotent, retrySafe, capability: match.capability, provider, mode: match.mode, elapsedMs, error: `未能连上 ${provider.hostName}：${error}${guardHint}` });
        }
      },
    }),
  ];
  return { dispose() { while (disposers.length) { try { disposers.pop()?.(); } catch {} } } };
}
