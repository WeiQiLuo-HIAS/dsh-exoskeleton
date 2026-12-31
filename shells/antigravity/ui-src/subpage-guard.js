const RECOVERY_OVERLAY_ID = "exoAntiBlankGuard";
const STALE_BANNER_ID = "exoStaleBridgeBanner";
export const STALE_HINT = "外骨骼后台插件还是旧进程，请在左侧 Plugins 关开一次即可完成热更新。";
const FIRST_PAINT_WATCHDOG_MS = 3500;
const SUBPAGE_EXACT_PATHS = new Set(["/rooms", "/team", "/swarm", "/swarm/", "/peek"]);
const SUBPAGE_PREFIX_PATHS = [
  "/api/workbench-v2/preview",
  "/api/exoskeleton/preview",
  "/api/exoskeleton/extensions/view",
  "/api/exoskeleton/ui/",
  "/api/exoskeleton/project-room/upload/",
  "/api/exoskeleton/mobile/files/download",
];

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isDarkThemeActive() {
  try {
    const attr = document.documentElement?.getAttribute("data-theme");
    if (attr === "dark") return true;
    if (attr === "light") return false;
    return Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
  } catch {
    return false;
  }
}

export function createSandboxGuardAndSubpageProxy({
  hostReadyPromise,
  getCanCallTools,
  getCachedUiUrl,
  setCachedUiUrl,
  enqueueServerToolCall,
  parseRpcPayload,
  isStaleBridgeMessage,
}) {
  let firstPaintConfirmed = false;
  let fatalStartupError = "";
  let watchdogTimer = null;
  let paintObserver = null;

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
      const uiUrl = getCachedUiUrl();
      if (uiUrl) {
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "btn-mini";
        openBtn.textContent = "打开独立网页";
        openBtn.addEventListener("click", () => { void window.__EXO_HOST_OPEN_LINK__?.(uiUrl); });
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

  const proxiedFrames = new Set();
  const frameLoadSeq = new WeakMap();
  const frameRawSrcMap = new WeakMap();

  function hasVisibleWorkbenchContent() {
    if (!document.body) return false;
    if (document.documentElement?.getAttribute("data-exoskeleton-offline-shell") === "1") return true;
    const guardEl = document.getElementById(RECOVERY_OVERLAY_ID);
    const candidates = document.querySelectorAll(
      "main, #centerPane, #appShell, .app-shell, .stage-view, .cockpit-shell, .topbar, .sidebar, .card, h1, button",
    );
    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i];
      if (!el || (guardEl && guardEl.contains(el))) continue;
      const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (style && (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")) continue;
      const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
      if (rect && rect.width >= 24 && rect.height >= 16) {
        const txt = (el.innerText || el.textContent || "").trim();
        if (txt.length > 0) return true;
      }
    }
    let rawText = "";
    for (let i = 0; i < document.body.childNodes.length; i += 1) {
      const node = document.body.childNodes[i];
      if (!node || node === guardEl) continue;
      const tag = node.nodeName ? node.nodeName.toUpperCase() : "";
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") continue;
      rawText += (node.textContent || "").trim();
      if (rawText.length >= 12) break;
    }
    if (rawText.length >= 12) {
      const bodyRect = typeof document.body.getBoundingClientRect === "function"
        ? document.body.getBoundingClientRect()
        : null;
      if (!bodyRect || bodyRect.height >= 40) return true;
    }
    return false;
  }

  function dismissAntiBlankOverlay() {
    const existing = document.getElementById(RECOVERY_OVERLAY_ID);
    if (existing) existing.remove();
  }

  function confirmFirstPaintIfReady() {
    if (hasVisibleWorkbenchContent()) {
      firstPaintConfirmed = true;
      fatalStartupError = "";
      if (watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null; }
      if (paintObserver) {
        try { paintObserver.disconnect(); } catch { /* ignore */ }
        paintObserver = null;
      }
      dismissAntiBlankOverlay();
      return true;
    }
    return false;
  }

  async function resolveDesktopUiUrl() {
    const cached = getCachedUiUrl();
    if (cached) return cached;
    try {
      const resp = await window.fetch("/health");
      if (resp && resp.ok) {
        const data = await resp.json().catch(() => null);
        if (typeof data?.uiUrl === "string" && data.uiUrl.trim()) {
          setCachedUiUrl(data.uiUrl.trim());
          return data.uiUrl.trim();
        }
        if (typeof data?.origin === "string" && data.origin.trim()) {
          const url = `${data.origin.trim().replace(/\/+$/, "")}/`;
          setCachedUiUrl(url);
          return url;
        }
      }
    } catch { /* ignore */ }
    return "";
  }

  function resolveSubpageTarget(rawUrl) {
    const clean = String(rawUrl || "").trim();
    if (!clean || /^(?:javascript|data|blob|about):/i.test(clean)) return null;
    try {
      const parsed = new URL(clean, "https://exoskeleton.invalid");
      if (parsed.origin !== "https://exoskeleton.invalid") {
        const cached = getCachedUiUrl();
        if (!cached) return null;
        if (parsed.origin !== new URL(cached).origin) return null;
      }
      const p = parsed.pathname;
      const allowedExact = SUBPAGE_EXACT_PATHS.has(p);
      const allowedPrefix = SUBPAGE_PREFIX_PATHS.some((pre) => (
        pre.endsWith("/") ? p.startsWith(pre) : (p === pre || p.startsWith(`${pre}/`))
      ));
      if (!allowedExact && !allowedPrefix) return null;
      return {
        rawUrl: clean,
        pathname: p,
        search: parsed.search || "",
        hash: parsed.hash || "",
        path: `${p}${parsed.search || ""}`,
      };
    } catch {
      return null;
    }
  }

  function broadcastThemeToProxiedFrames(theme) {
    proxiedFrames.forEach((frame) => {
      if (!frame || !frame.isConnected) { proxiedFrames.delete(frame); return; }
      try { frame.contentWindow?.postMessage({ type: "exo:theme", theme }, "*"); } catch { /* ignore */ }
    });
  }

  function buildSubframeBridgeScript(target) {
    const metaJson = JSON.stringify({
      rawUrl: target.rawUrl,
      pathname: target.pathname,
      search: target.search,
      hash: target.hash,
      theme: document.documentElement?.getAttribute("data-theme") || "light",
    }).replace(/</g, "\\u003c");

    return `<script data-exo-subframe-bridge="1">(function(){
var META=${metaJson};
window.__EXO_SUBFRAME_BRIDGE__=true;
window.__EXO_SUBFRAME_META__=META;
window.__EXO_HOST_READY__=Promise.resolve(true);
try{if(META.theme)document.documentElement.setAttribute("data-theme",META.theme);}catch(e){}
try{if(META.hash&&window.location&&window.location.hash!==META.hash)window.location.hash=META.hash;}catch(e){}
var seq=0;
var pending=new Map();
function normalizePath(input){
  var raw=typeof input==="string"?input:(input&&typeof input.url==="string"?input.url:"");
  var s=String(raw||"").trim();
  if(!s)return "";
  try{
    var u=new URL(s,"https://exoskeleton.invalid");
    if(u.origin!=="https://exoskeleton.invalid")return "";
    if(u.pathname==="/health"||u.pathname.indexOf("/api/exoskeleton/")===0||u.pathname.indexOf("/api/workbench-v2/")===0){
      return u.pathname+u.search;
    }
  }catch(e){}
  return "";
}
window.addEventListener("message",function(ev){
  var d=ev&&ev.data;
  if(!d||typeof d!=="object")return;
  if(d.__exoSubframeRpcReply===true&&pending.has(d.id)){
    var item=pending.get(d.id);
    pending.delete(d.id);
    clearTimeout(item.timer);
    if(d.error&&!d.hasResponse){item.reject(new Error(String(d.error)));}
    else{item.resolve(new Response(d.bodyText||"",{status:d.status||200,headers:{"content-type":d.contentType||"application/json; charset=utf-8"}}));}
    return;
  }
  if(d.type==="exo:theme"&&(d.theme==="dark"||d.theme==="light")){
    try{document.documentElement.setAttribute("data-theme",d.theme);}catch(e){}
  }
});
var nativeFetch=typeof window.fetch==="function"?window.fetch.bind(window):null;
window.fetch=function(input,init){
  var path=normalizePath(input);
  if(!path){
    return nativeFetch?nativeFetch(input,init):Promise.resolve(new Response("{}",{status:503,headers:{"content-type":"application/json"}}));
  }
  var method=String((init&&init.method)||(typeof input==="object"&&input&&input.method)||"GET").toUpperCase();
  var body=init&&init.body!==undefined?init.body:undefined;
  if(body!==undefined&&typeof body!=="string"){try{body=JSON.stringify(body);}catch(e){body=undefined;}}
  var id="sf_"+(++seq)+"_"+Date.now();
  return new Promise(function(resolve,reject){
    var timer=setTimeout(function(){
      pending.delete(id);
      resolve(new Response(JSON.stringify({ok:false,error:"子页面请求超时"}),{status:504,headers:{"content-type":"application/json"}}));
    },30000);
    pending.set(id,{resolve:resolve,reject:reject,timer:timer});
    try{window.parent.postMessage({__exoSubframeRpc:true,id:id,kind:"fetch",path:path,method:method,body:body},"*");}
    catch(err){
      clearTimeout(timer);pending.delete(id);
      resolve(new Response(JSON.stringify({ok:false,error:String(err&&err.message||"桥接通信失败")}),{status:503,headers:{"content-type":"application/json"}}));
    }
  });
};
window.__EXO_HOST_OPEN_LINK__=function(url){
  try{window.parent.postMessage({__exoSubframeRpc:true,kind:"openLink",url:String(url||"")},"*");return Promise.resolve(true);}catch(e){return Promise.resolve(false);}
};
window.EventSource=function SandboxSubframeEventSource(url){
  this.url=String(url||"");this.readyState=1;
  this.addEventListener=function(){};this.removeEventListener=function(){};
  this.dispatchEvent=function(){return false;};this.close=function(){this.readyState=2;};
};
})();</${"script"}>`;
  }

  function injectSubframeBridgeIntoHtml(html, target) {
    const bridgeTag = buildSubframeBridgeScript(target);
    const headOpen = /<head\b[^>]*>/i.exec(html);
    if (headOpen) {
      const pos = headOpen.index + headOpen[0].length;
      return `${html.slice(0, pos)}\n${bridgeTag}\n${html.slice(pos)}`;
    }
    const headClose = /<\/head>/i.exec(html);
    if (headClose) return `${html.slice(0, headClose.index)}${bridgeTag}\n${html.slice(headClose.index)}`;
    return `<!doctype html><html><head><meta charset="utf-8" />${bridgeTag}</head><body>${html}</body></html>`;
  }

  function renderSubframeStatusHtml({ title, message, showRetry = true, openUrl = "" }) {
    const dark = isDarkThemeActive();
    const bg = dark ? "#161816" : "#faf9f6";
    const card = dark ? "#1f221e" : "#ffffff";
    const line = dark ? "#303530" : "#e3e1da";
    const ink = dark ? "#ecebe7" : "#1c1b18";
    const sub = dark ? "#a7ada5" : "#575b55";
    const accent = dark ? "#2c8266" : "#1e6b52";
    const openBtnHtml = openUrl
      ? `<button type="button" id="openExtBtn" style="padding:6px 12px;border-radius:7px;border:1px solid ${line};background:transparent;color:${ink};font-size:12px;cursor:pointer;">打开独立窗口查看</button>`
      : "";
    const retryBtnHtml = showRetry
      ? `<button type="button" id="retrySubBtn" style="padding:6px 12px;border-radius:7px;border:1px solid ${accent};background:${accent};color:#fff;font-size:12px;cursor:pointer;">重试加载</button>`
      : "";
    const safeOpen = JSON.stringify(String(openUrl || "")).replace(/</g, "\\u003c");
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;background:${bg};color:${ink};font:13px/1.6 "Microsoft YaHei UI","Segoe UI",system-ui,sans-serif}.box{max-width:380px;width:100%;background:${card};border:1px solid ${line};border-radius:10px;padding:16px 18px}h3{margin:0 0 6px;font-size:14px;font-weight:600}p{margin:0 0 12px;color:${sub};word-break:break-word}.row{display:flex;gap:8px;flex-wrap:wrap}</style></head><body><div class="box"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(message)}</p><div class="row">${retryBtnHtml}${openBtnHtml}</div></div><script>(function(){var r=document.getElementById("retrySubBtn");if(r)r.addEventListener("click",function(){window.parent.postMessage({__exoSubframeRpc:true,kind:"retry"},"*");});var o=document.getElementById("openExtBtn");if(o)o.addEventListener("click",function(){window.parent.postMessage({__exoSubframeRpc:true,kind:"openLink",url:${safeOpen}},"*");});})();</${"script"}></body></html>`;
  }

  function renderSubframeImageHtml(dataUri, title) {
    const dark = isDarkThemeActive();
    const bg = dark ? "#141513" : "#f7f6f2";
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><title>${escapeHtml(title)}</title><style>html,body{margin:0;padding:12px;min-height:100vh;box-sizing:border-box;background:${bg};display:flex;align-items:center;justify-content:center}img{max-width:100%;max-height:calc(100vh - 24px);object-fit:contain;border-radius:6px}</style></head><body><img src="${escapeHtml(dataUri)}" alt="${escapeHtml(title)}" /></body></html>`;
  }

  async function loadSubpageIntoIframe(frame, target) {
    if (!frame || !target) return;
    proxiedFrames.add(frame);
    frameRawSrcMap.set(frame, target.rawUrl);
    const seq = (frameLoadSeq.get(frame) || 0) + 1;
    frameLoadSeq.set(frame, seq);
    try { frame.setAttribute("data-exo-proxy-src", target.rawUrl); } catch { /* ignore */ }

    await hostReadyPromise;
    if (frameLoadSeq.get(frame) !== seq) return;
    const cached = getCachedUiUrl();
    if (!getCanCallTools()) {
      frame.srcdoc = renderSubframeStatusHtml({
        title: "当前视图暂未开放子页代理",
        message: "请点击下方按钮在独立桌面外骨骼中打开此页面。",
        showRetry: false,
        openUrl: cached ? `${cached.replace(/\/+$/, "")}${target.path}` : "",
      });
      return;
    }

    try {
      const res = await enqueueServerToolCall({
        name: "exo_app_rpc",
        arguments: { action: "daemon_subpage", method: "GET", path: target.path },
      });
      if (frameLoadSeq.get(frame) !== seq) return;
      const sc = parseRpcPayload(res);
      if (typeof sc?.uiUrl === "string" && sc.uiUrl) setCachedUiUrl(sc.uiUrl);
      const baseUi = getCachedUiUrl();
      const openUrl = baseUi ? `${baseUi.replace(/\/+$/, "")}${target.path}${target.hash}` : "";

      if (res?.isError || !sc || sc.ok === false) {
        const errMsg = sc?.error || res?.content?.[0]?.text || `子页返回异常（HTTP ${sc?.status || 502}）`;
        if (isStaleBridgeMessage(errMsg)) showStaleBridgeBanner();
        frame.srcdoc = renderSubframeStatusHtml({
          title: "子页面暂时未能加载",
          message: String(errMsg),
          showRetry: true,
          openUrl,
        });
        return;
      }

      if (sc.encoding === "data_uri" && typeof sc.dataUri === "string") {
        if (String(sc.mimeType || "").startsWith("image/")) {
          frame.srcdoc = renderSubframeImageHtml(sc.dataUri, target.pathname);
        } else {
          frame.srcdoc = renderSubframeStatusHtml({
            title: "该预览文件需在独立窗口打开",
            message: `文件类型：${sc.mimeType || "二进制资源"}（${sc.bytes || 0} 字节），当前沙箱不支持内联插件渲染。`,
            showRetry: false,
            openUrl,
          });
        }
        return;
      }

      if (sc.encoding === "utf8" && typeof sc.text === "string") {
        const mime = String(sc.mimeType || "");
        if (mime.includes("html") || /<(?:!doctype|html|head|body|div|svg)\b/i.test(sc.text)) {
          frame.srcdoc = injectSubframeBridgeIntoHtml(sc.text, target);
        } else {
          frame.srcdoc = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><style>body{margin:0;padding:14px;font:12.5px/1.6 ui-monospace,Consolas,monospace;white-space:pre-wrap;word-break:break-word;}</style></head><body>${escapeHtml(sc.text)}</body></html>`;
        }
        return;
      }

      frame.srcdoc = renderSubframeStatusHtml({
        title: "子页面内容为空",
        message: "本机中枢未返回可展示的页面内容，请重试或在独立窗口中查看。",
        showRetry: true,
        openUrl,
      });
    } catch (err) {
      if (frameLoadSeq.get(frame) !== seq) return;
      const msg = err instanceof Error ? err.message : String(err || "拉取子页失败");
      const baseUi = getCachedUiUrl();
      frame.srcdoc = renderSubframeStatusHtml({
        title: "子页面连接失败",
        message: msg,
        showRetry: true,
        openUrl: baseUi ? `${baseUi.replace(/\/+$/, "")}${target.path}${target.hash}` : "",
      });
    }
  }

  function retryAllProxiedFrames() {
    proxiedFrames.forEach((frame) => {
      if (!frame || !frame.isConnected) { proxiedFrames.delete(frame); return; }
      const raw = frameRawSrcMap.get(frame);
      const target = raw ? resolveSubpageTarget(raw) : null;
      if (target) void loadSubpageIntoIframe(frame, target);
    });
  }

  function renderAntiBlankRecoveryOverlay(reasonText) {
    const mount = () => {
      if (!document.body) return;
      if (!fatalStartupError && confirmFirstPaintIfReady()) return;
      const dark = isDarkThemeActive();
      const bg = dark ? "#141513" : "#f8f7f4";
      const cardBg = dark ? "#1c1e1b" : "#ffffff";
      const border = dark ? "#2f332e" : "#e3e1da";
      const ink = dark ? "#ecebe7" : "#1c1b18";
      const sub = dark ? "#a7ada5" : "#575b55";
      const accent = dark ? "#2c8266" : "#1e6b52";
      const secondaryBg = dark ? "#252925" : "#f1f0eb";

      let overlay = document.getElementById(RECOVERY_OVERLAY_ID);
      if (!overlay) {
        overlay = document.createElement("div");
        overlay.id = RECOVERY_OVERLAY_ID;
        overlay.setAttribute("role", "alert");
        overlay.style.cssText = [
          "position:fixed", "inset:0", "z-index:2147483646",
          `background:${bg}`, `color:${ink}`,
          "display:flex", "align-items:center", "justify-content:center",
          "padding:20px", "box-sizing:border-box",
          'font-family:"Microsoft YaHei UI","Segoe UI",system-ui,sans-serif',
        ].join(";");
        document.body.appendChild(overlay);
      }

      const detail = escapeHtml(
        reasonText || "外骨骼首屏在 3.5 秒内未完成渲染，可能是本机中枢正在重启或视图沙箱受限。",
      );
      overlay.innerHTML =
        `<div style="width:min(440px,100%);background:${cardBg};border:1px solid ${border};border-radius:12px;padding:20px 22px;line-height:1.65;box-sizing:border-box;">` +
        `<h2 style="margin:0 0 8px;font-size:16px;font-weight:600;color:${ink};">外骨骼界面暂时未能显示</h2>` +
        `<p style="margin:0 0 14px;font-size:13px;color:${sub};word-break:break-word;">${detail}</p>` +
        `<div style="display:flex;gap:8px;flex-wrap:wrap;">` +
        `<button type="button" data-exo-recovery="retry" style="padding:7px 14px;border-radius:8px;border:1px solid ${accent};background:${accent};color:#ffffff;font-size:13px;cursor:pointer;">重试加载</button>` +
        `<button type="button" data-exo-recovery="open-desktop" style="padding:7px 14px;border-radius:8px;border:1px solid ${border};background:${secondaryBg};color:${ink};font-size:13px;cursor:pointer;">打开独立桌面外骨骼</button>` +
        `</div><div data-exo-recovery="status" style="margin-top:10px;font-size:12px;color:${sub};min-height:18px;"></div></div>`;

      const statusEl = overlay.querySelector('[data-exo-recovery="status"]');
      const retryBtn = overlay.querySelector('[data-exo-recovery="retry"]');
      const openBtn = overlay.querySelector('[data-exo-recovery="open-desktop"]');

      if (retryBtn) {
        retryBtn.addEventListener("click", async () => {
          retryBtn.disabled = true;
          if (statusEl) statusEl.textContent = "正在重新探测本机外骨骼中枢并刷新界面…";
          try {
            const resp = await window.fetch("/health");
            const data = resp ? await resp.json().catch(() => null) : null;
            if (data?.ok) {
              if (typeof data.uiUrl === "string" && data.uiUrl) setCachedUiUrl(data.uiUrl);
              if (typeof window.__EXO_TRIGGER_REFRESH__ === "function") {
                await Promise.resolve(window.__EXO_TRIGGER_REFRESH__()).catch(() => {});
              }
              retryAllProxiedFrames();
              if (confirmFirstPaintIfReady()) return;
              if (statusEl) statusEl.textContent = "本机中枢已在线；请重新点击左侧「外骨骼」标签刷新视图，或点击右侧按钮打开独立桌面外骨骼。";
            } else if (statusEl) {
              statusEl.textContent = data?.error ? String(data.error) : "本机外骨骼中枢仍未响应，请先启动外骨骼后再重试。";
            }
          } catch (err) {
            if (statusEl) statusEl.textContent = err instanceof Error ? err.message : "重新探测失败，请检查本机外骨骼是否已启动。";
          } finally {
            retryBtn.disabled = false;
          }
        });
      }

      if (openBtn) {
        openBtn.addEventListener("click", async () => {
          openBtn.disabled = true;
          if (statusEl) statusEl.textContent = "正在获取独立桌面外骨骼地址…";
          try {
            const targetUrl = await resolveDesktopUiUrl();
            if (!targetUrl) {
              if (statusEl) statusEl.textContent = "当前未能读取本机中枢地址，请先在本机启动外骨骼中枢后再打开。";
              return;
            }
            const opened = await window.__EXO_HOST_OPEN_LINK__?.(targetUrl);
            if (statusEl) statusEl.textContent = opened ? `已尝试打开独立桌面外骨骼（${targetUrl}）。` : `请手动在浏览器打开：${targetUrl}`;
          } finally {
            openBtn.disabled = false;
          }
        });
      }
    };
    if (document.readyState === "loading" && !document.body) {
      document.addEventListener("DOMContentLoaded", mount, { once: true });
    } else {
      mount();
    }
  }

  function handleGlobalFatalError(rawReason) {
    const text = String(rawReason || "").trim();
    if (!text) return;
    if (firstPaintConfirmed && hasVisibleWorkbenchContent()) return;
    fatalStartupError = text.slice(0, 240);
    renderAntiBlankRecoveryOverlay(`界面运行遇到未捕获异常：${fatalStartupError}`);
  }

  function findProxiedFrameBySource(sourceWindow) {
    if (!sourceWindow) return null;
    for (const frame of proxiedFrames) {
      if (!frame || !frame.isConnected) { proxiedFrames.delete(frame); continue; }
      if (frame.contentWindow === sourceWindow) return frame;
    }
    return null;
  }

  function installMessageRelay() {
    window.addEventListener("message", async (ev) => {
      const data = ev?.data;
      if (!data || typeof data !== "object" || data.__exoSubframeRpc !== true) return;
      const sourceFrame = findProxiedFrameBySource(ev.source);
      if (!sourceFrame) return;

      if (data.kind === "retry") {
        const raw = frameRawSrcMap.get(sourceFrame);
        const target = raw ? resolveSubpageTarget(raw) : null;
        if (target) void loadSubpageIntoIframe(sourceFrame, target);
        return;
      }
      if (data.kind === "openLink") {
        const rawUrl = String(data.url || "").trim();
        if (rawUrl) void window.__EXO_HOST_OPEN_LINK__?.(rawUrl);
        return;
      }
      if (data.kind === "fetch" && typeof data.id === "string") {
        try {
          const resp = await window.fetch(String(data.path || ""), {
            method: String(data.method || "GET"),
            ...(data.body !== undefined ? { body: data.body } : {}),
          });
          const bodyText = await resp.text();
          ev.source.postMessage({
            __exoSubframeRpcReply: true,
            id: data.id,
            hasResponse: true,
            status: resp.status,
            contentType: resp.headers?.get?.("content-type") || "application/json; charset=utf-8",
            bodyText,
          }, "*");
        } catch (err) {
          try {
            ev.source.postMessage({
              __exoSubframeRpcReply: true,
              id: data.id,
              hasResponse: false,
              error: err instanceof Error ? err.message : String(err || "fetch failed"),
            }, "*");
          } catch { /* ignore */ }
        }
      }
    });
  }

  function installIframeSrcInterceptor() {
    if (typeof HTMLIFrameElement === "undefined") return;
    const srcDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src");
    if (srcDesc && typeof srcDesc.set === "function" && srcDesc.configurable !== false) {
      Object.defineProperty(HTMLIFrameElement.prototype, "src", {
        configurable: true,
        enumerable: srcDesc.enumerable !== false,
        get() {
          const proxied = frameRawSrcMap.get(this);
          if (proxied) return proxied;
          return typeof srcDesc.get === "function" ? srcDesc.get.call(this) : "";
        },
        set(val) {
          const target = resolveSubpageTarget(val);
          if (target) { void loadSubpageIntoIframe(this, target); return; }
          frameRawSrcMap.delete(this);
          srcDesc.set.call(this, val);
        },
      });
    }

    const origSetAttribute = Element.prototype.setAttribute;
    if (typeof origSetAttribute === "function") {
      Element.prototype.setAttribute = function patchedSetAttribute(name, value) {
        if (this instanceof HTMLIFrameElement && String(name || "").toLowerCase() === "src") {
          const target = resolveSubpageTarget(value);
          if (target) { void loadSubpageIntoIframe(this, target); return; }
          frameRawSrcMap.delete(this);
        }
        return origSetAttribute.call(this, name, value);
      };
    }

    const interceptExistingFrames = () => {
      const iframes = document.querySelectorAll("iframe[src]");
      for (let i = 0; i < iframes.length; i += 1) {
        const f = iframes[i];
        const target = resolveSubpageTarget(f.getAttribute("src"));
        if (target) {
          f.removeAttribute("src");
          void loadSubpageIntoIframe(f, target);
        }
      }
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", interceptExistingFrames, { once: true });
    } else {
      interceptExistingFrames();
    }
  }

  function start() {
    window.addEventListener("error", (ev) => {
      const msg = ev?.error?.message || ev?.message || "";
      if (msg) handleGlobalFatalError(msg);
    });
    window.addEventListener("unhandledrejection", (ev) => {
      const reason = ev?.reason;
      const msg = reason instanceof Error ? reason.message : (typeof reason === "string" ? reason : "");
      if (msg) handleGlobalFatalError(msg);
    });
    if (!confirmFirstPaintIfReady()) {
      if (typeof MutationObserver === "function" && document.documentElement) {
        try {
          paintObserver = new MutationObserver(() => { confirmFirstPaintIfReady(); });
          paintObserver.observe(document.documentElement, { childList: true, subtree: true });
        } catch { /* ignore */ }
      }
      watchdogTimer = setTimeout(() => {
        watchdogTimer = null;
        if (!confirmFirstPaintIfReady()) {
          const reason = fatalStartupError
            ? `界面初始化异常：${fatalStartupError}`
            : "界面在 3.5 秒内未渲染出可见内容，可能是本机中枢正在重启或视图沙箱受限。";
          renderAntiBlankRecoveryOverlay(reason);
        }
      }, FIRST_PAINT_WATCHDOG_MS);
    }
    installMessageRelay();
    installIframeSrcInterceptor();
  }

  return {
    start,
    confirmFirstPaintIfReady,
    broadcastThemeToProxiedFrames,
    retryAllProxiedFrames,
    showStaleBridgeBanner,
  };
}
