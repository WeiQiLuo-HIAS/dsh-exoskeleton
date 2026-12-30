import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import { STALE_HINT, createSandboxGuardAndSubpageProxy } from "./subpage-guard.js";

const ALLOWED_PREFIXES = ["/api/exoskeleton/", "/api/workbench-v2/"];
const MAX_CONCURRENT_RPC = 12;

let canOpenLinks = false;
let canCallTools = true;
let canSendMessage = false;
let cachedUiUrl = "";
let inFlightRpcCount = 0;
const rpcQueue = [];

const app = new App({ name: "外骨骼", version: "0.7.0" }, {});

function parseRpcPayload(result) {
  if (!result || typeof result !== "object") return null;
  if (result.structuredContent && typeof result.structuredContent === "object") return result.structuredContent;
  for (const blk of Array.isArray(result.content) ? result.content : []) {
    if (blk?.type === "text" && typeof blk.text === "string") {
      const s = blk.text.trim();
      if (s.startsWith("{") && s.endsWith("}")) {
        try { return JSON.parse(s); } catch { /* ignore */ }
      }
    }
  }
  return null;
}

function isStaleBridgeMessage(text) {
  const s = String(text || "");
  return s.includes("未知的面板操作") || /unknown\s+(panel\s+)?action/i.test(s);
}

function enqueueServerToolCall(params) {
  return new Promise((resolveCall, rejectCall) => {
    const runNext = () => {
      if (inFlightRpcCount >= MAX_CONCURRENT_RPC || rpcQueue.length === 0) return;
      const job = rpcQueue.shift();
      inFlightRpcCount += 1;
      Promise.resolve()
        .then(() => app.callServerTool(job.params))
        .then(job.resolve, job.reject)
        .finally(() => { inFlightRpcCount -= 1; runNext(); });
    };
    rpcQueue.push({ params, resolve: resolveCall, reject: rejectCall });
    runNext();
  });
}

function resolveBridgePath(input) {
  const clean = String(typeof input === "string" ? input : (input?.url || "")).trim();
  if (!clean) return "";
  try {
    const parsed = new URL(clean, "https://exoskeleton.invalid");
    if (parsed.origin !== "https://exoskeleton.invalid") return "";
    if (parsed.pathname === "/health" || ALLOWED_PREFIXES.some((pre) => parsed.pathname.startsWith(pre))) {
      return `${parsed.pathname}${parsed.search}`;
    }
  } catch { /* ignore */ }
  return "";
}

function parseRequestBody(rawBody) {
  if (rawBody === undefined || rawBody === null) return undefined;
  if (typeof rawBody === "string") {
    const s = rawBody.trim();
    if (!s) return undefined;
    try { return JSON.parse(s); } catch { return { rawText: rawBody }; }
  }
  return typeof rawBody === "object" ? rawBody : undefined;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload ?? {}), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

const hostReadyPromise = (async () => {
  try {
    await app.connect();
    const caps = app.getHostCapabilities?.() || {};
    canOpenLinks = Boolean(caps.openLinks);
    canCallTools = caps.serverTools !== undefined ? Boolean(caps.serverTools) : true;
    canSendMessage = Boolean(caps.message);
    syncHostContext(app.getHostContext?.());
    return true;
  } catch {
    return false;
  }
})();

const sandboxGuard = createSandboxGuardAndSubpageProxy({
  hostReadyPromise,
  getCanCallTools: () => canCallTools,
  getCachedUiUrl: () => cachedUiUrl,
  setCachedUiUrl: (url) => { cachedUiUrl = String(url || ""); },
  enqueueServerToolCall,
  parseRpcPayload,
  isStaleBridgeMessage,
});

function syncHostContext(ctx) {
  if (!ctx || typeof ctx !== "object") return;
  if (ctx.theme === "dark" || ctx.theme === "light") {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute("data-theme", ctx.theme);
    window.dispatchEvent(new CustomEvent("exo-host-theme", { detail: { theme: ctx.theme } }));
    sandboxGuard.broadcastThemeToProxiedFrames(ctx.theme);
  }
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
  if (ctx.safeAreaInsets && document.body) {
    const { top = 0, right = 0, bottom = 0, left = 0 } = ctx.safeAreaInsets;
    if (top || right || bottom || left) document.body.style.padding = `${top}px ${right}px ${bottom}px ${left}px`;
  }
}

app.onhostcontextchanged = (ctx) => syncHostContext(ctx);
app.ontoolresult = (result) => {
  const payload = parseRpcPayload(result);
  if (typeof payload?.daemon?.uiUrl === "string" && payload.daemon.uiUrl) cachedUiUrl = payload.daemon.uiUrl;
  if (typeof window.__EXO_TRIGGER_REFRESH__ === "function") void window.__EXO_TRIGGER_REFRESH__();
  sandboxGuard.confirmFirstPaintIfReady();
};

window.__EXO_HOST_READY__ = hostReadyPromise;

window.__EXO_HOST_OPEN_LINK__ = async (url) => {
  const target = String(url || "").trim();
  if (!target) return false;
  await hostReadyPromise;
  if (canOpenLinks) {
    try {
      const res = await app.openLink({ url: target });
      if (!res?.isError) return true;
    } catch { /* fallback below */ }
  }
  try {
    if (target.startsWith("exo://")) window.location.href = target;
    else window.open(target, "_blank", "noopener");
    return true;
  } catch {
    return false;
  }
};

window.__EXO_HOST_SEND_MESSAGE__ = async (text) => {
  const clean = String(text || "").trim();
  if (!clean) return { ok: false, reason: "empty" };
  await hostReadyPromise;
  if (!canSendMessage || typeof app.sendMessage !== "function") return { ok: false, reason: "unsupported" };
  try {
    const res = await app.sendMessage({ role: "user", content: [{ type: "text", text: clean }] });
    return res?.isError ? { ok: false, reason: "rejected" } : { ok: true, mode: "sent" };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err || "error") };
  }
};

const nativeFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;

window.fetch = async (input, init = {}) => {
  const path = resolveBridgePath(input);
  if (!path) return nativeFetch ? nativeFetch(input, init) : jsonResponse({ ok: false, error: "离线沙箱不支持外部请求" }, 503);
  await hostReadyPromise;
  if (!canCallTools) return jsonResponse({ ok: false, error: "当前视图未开放服务端工具调用能力" }, 503);
  const method = String(init?.method || (typeof input === "object" && input?.method) || "GET").trim().toUpperCase();
  const body = parseRequestBody(init?.body);
  try {
    const res = await enqueueServerToolCall({
      name: "exo_app_rpc",
      arguments: { action: "daemon_http", method, path, ...(body !== undefined ? { body } : {}) },
    });
    const sc = parseRpcPayload(res);
    const errText = sc?.error || res?.content?.[0]?.text || "";
    if (res?.isError && isStaleBridgeMessage(errText)) {
      sandboxGuard.showStaleBridgeBanner();
      return jsonResponse({ ok: false, staleBridge: true, error: STALE_HINT }, 503);
    }
    const status = typeof sc?.__httpStatus === "number" ? sc.__httpStatus : (res?.isError ? 500 : 200);
    const data = sc && Object.prototype.hasOwnProperty.call(sc, "__httpData")
      ? sc.__httpData
      : (sc !== null ? sc : { ok: !res?.isError, error: errText || undefined });
    if (path === "/health" && typeof data?.uiUrl === "string" && data.uiUrl) cachedUiUrl = data.uiUrl;
    return jsonResponse(data, status);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || "");
    if (isStaleBridgeMessage(msg)) {
      sandboxGuard.showStaleBridgeBanner();
      return jsonResponse({ ok: false, staleBridge: true, error: STALE_HINT }, 503);
    }
    return jsonResponse({ ok: false, error: msg || "本机中枢通讯暂不可用" }, 503);
  }
};

window.EventSource = class SandboxEventSource {
  constructor(url) { this.url = String(url || ""); this.readyState = 1; }
  addEventListener() {}
  removeEventListener() {}
  dispatchEvent() { return false; }
  close() { this.readyState = 2; }
};

sandboxGuard.start();
