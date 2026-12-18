import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

const STALE_BANNER_ID = "exoStaleBridgeBanner";
const STALE_HINT = "外骨骼后台插件还是旧进程，请在左侧 Plugins 关开一次即可完成热更新。";
const ALLOWED_PREFIXES = ["/api/exoskeleton/", "/api/workbench-v2/"];

const app = new App({ name: "外骨骼", version: "0.7.0" }, {});
let canOpenLinks = false;
let canCallTools = true;
let canSendMessage = false;
let cachedUiUrl = "";

function syncHostContext(ctx) {
  if (!ctx || typeof ctx !== "object") return;
  if (ctx.theme === "dark" || ctx.theme === "light") {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute("data-theme", ctx.theme);
    window.dispatchEvent(new CustomEvent("exo-host-theme", { detail: { theme: ctx.theme } }));
  }
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts);
  if (ctx.safeAreaInsets && document.body) {
    const { top = 0, right = 0, bottom = 0, left = 0 } = ctx.safeAreaInsets;
    if (top || right || bottom || left) document.body.style.padding = `${top}px ${right}px ${bottom}px ${left}px`;
  }
}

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

function showStaleBridgeBanner() {
  const mount = () => {
    if (document.getElementById(STALE_BANNER_ID)) return;
    const host = document.getElementById("centerPane") || document.body;
    if (!host) return;
    const bar = document.createElement("div");
    bar.id = STALE_BANNER_ID;
    bar.className = "exo-bridge-banner";
    bar.setAttribute("role", "status");
    const msg = document.createElement("span");
    msg.className = "exo-bridge-banner-text";
    msg.textContent = STALE_HINT;
    const actions = document.createElement("div");
    actions.className = "exo-bridge-banner-actions";
    if (cachedUiUrl) {
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "btn-mini";
      openBtn.textContent = "打开独立网页";
      openBtn.addEventListener("click", () => { void window.__EXO_HOST_OPEN_LINK__?.(cachedUiUrl); });
      actions.appendChild(openBtn);
    }
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn-mini";
    closeBtn.textContent = "知道了";
    closeBtn.addEventListener("click", () => bar.remove());
    actions.appendChild(closeBtn);
    bar.append(msg, actions);
    host.insertBefore(bar, host.firstChild);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, { once: true });
  else mount();
}

function resolveBridgePath(input) {
  const raw = typeof input === "string" ? input : (input?.url || "");
  const clean = String(raw).trim();
  if (!clean) return "";
  try {
    const parsed = new URL(clean, "https://exoskeleton.invalid");
    if (parsed.origin !== "https://exoskeleton.invalid") return "";
    const p = parsed.pathname;
    if (p === "/health" || ALLOWED_PREFIXES.some((pre) => p.startsWith(pre))) {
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

app.onhostcontextchanged = (ctx) => syncHostContext(ctx);
app.ontoolresult = (result) => {
  const payload = parseRpcPayload(result);
  if (typeof payload?.daemon?.uiUrl === "string" && payload.daemon.uiUrl) cachedUiUrl = payload.daemon.uiUrl;
  if (typeof window.__EXO_TRIGGER_REFRESH__ === "function") void window.__EXO_TRIGGER_REFRESH__();
};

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
  if (!canSendMessage || typeof app.sendMessage !== "function") {
    return { ok: false, reason: "unsupported" };
  }
  try {
    const res = await app.sendMessage({
      role: "user",
      content: [{ type: "text", text: clean }],
    });
    if (res?.isError) return { ok: false, reason: "rejected" };
    return { ok: true, mode: "sent" };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err || "error") };
  }
};

const nativeFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;

window.fetch = async (input, init = {}) => {
  const path = resolveBridgePath(input);
  if (!path) {
    return nativeFetch ? nativeFetch(input, init) : jsonResponse({ ok: false, error: "离线沙箱不支持外部请求" }, 503);
  }
  await hostReadyPromise;
  if (!canCallTools) return jsonResponse({ ok: false, error: "当前视图未开放服务端工具调用能力" }, 503);
  const method = String(init?.method || (typeof input === "object" && input?.method) || "GET").trim().toUpperCase();
  const body = parseRequestBody(init?.body);
  try {
    const res = await app.callServerTool({
      name: "exo_app_rpc",
      arguments: { action: "daemon_http", method, path, ...(body !== undefined ? { body } : {}) },
    });
    const sc = parseRpcPayload(res);
    const errText = sc?.error || res?.content?.[0]?.text || "";
    if (res?.isError && isStaleBridgeMessage(errText)) {
      showStaleBridgeBanner();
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
      showStaleBridgeBanner();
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
