import {
  App,
  McpUiOpenLinkResultSchema,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

const app = new App({ name: "外骨骼", version: "0.7.0" }, {});

const CAP_LABELS = {
  "ui.embedPane": "右侧栏内嵌",
  "ui.sidePane": "右侧栏内嵌",
  "ui.globalApp": "左侧全局视图",
  "ui.inputDock": "输入框轻提示",
  "mcp.tools": "工具直连",
  "session.sendMessage": "发消息到对话",
  "chat.sendMessage": "发消息到对话",
  "chat.attachContext": "贴到下条消息",
  "host.spawnSession": "多助手并发",
  "host.confineTools": "安全权限隔离",
  "host.cuaGuard": "桌面鼠键防护",
};

const KIND_LABELS = {
  web: "网页",
  images: "图集",
  markdown: "文档",
  table: "表格",
  assets: "能力资产卡",
  knowledge: "思维知识库",
  exemplars: "原典样板库",
  memory: "个人记忆",
  canon: "核心原则",
  domain: "领域认知",
  playbook: "参考剧本",
  archive: "已归档",
};

const state = {
  tab: "overview",
  loading: true,
  busyAction: "",
  error: "",
  connected: false,
  snapshot: null,
  pairCode: "",
  pairExpiresAt: "",
  vaultQuery: "",
  vaultHits: null,
  selectedMountId: "",
  mountFiles: null,
  readingDoc: null,
  canSend: false,
  canAttachCtx: false,
  canOpenLinks: false,
  canCallTools: true,
  toastTimer: null,
  deckOpen: false,
  surface: null,
  seenAssembled: {},
  mobileHosts: null,
  mobileQuestions: null,
  selectedHostId: "auto",
  remoteDraft: "",
  remoteReplies: [],
  pairUri: "",
  approvingIds: {},
  memorySync: null,
  syncMode: "local-dir",
  syncTarget: "",
  openRefKeys: {},
  markedStalePaths: {},
  markingStalePaths: {},
  safety: null,
  blindReview: null,
  memoryAssistNote: "",
  staleShellWarning: "",
  daemonHttpUnsupported: false,
};

const STALE_SHELL_HINT =
  "外骨骼后台插件还是旧进程，在左侧 Plugins 关一下再开即可秒级热更新，或直接点右上角「独立网页」立刻使用全部新功能。";

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatUptime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  return `${h} 小时 ${m % 60} 分`;
}

function showToast(msg, durationMs = 2400) {
  const el = $("toast");
  if (!el) return;
  el.textContent = String(msg || "");
  el.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.classList.remove("show");
  }, durationMs);
}

function applyHostStyling(ctx) {
  if (!ctx || typeof ctx !== "object") return;
  if (ctx.theme === "dark" || ctx.theme === "light") {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  if (ctx.styles?.css?.fonts) {
    applyHostFonts(ctx.styles.css.fonts);
  }
  if (ctx.safeAreaInsets) {
    const ins = ctx.safeAreaInsets;
    document.body.style.padding = `${ins.top || 0}px ${ins.right || 0}px ${ins.bottom || 0}px ${ins.left || 0}px`;
  }
}

function syncCapabilities() {
  const caps = app.getHostCapabilities?.() || {};
  state.canSend = Boolean(caps.message);
  state.canAttachCtx = Boolean(caps.updateModelContext);
  state.canOpenLinks = Boolean(caps.openLinks);
  state.canCallTools = caps.serverTools !== undefined ? Boolean(caps.serverTools) : true;
}

function parseToolResultPayload(result) {
  if (!result || typeof result !== "object") return null;
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent;
  }
  const blocks = Array.isArray(result.content) ? result.content : [];
  for (const b of blocks) {
    if (b?.type === "text" && typeof b.text === "string") {
      const t = b.text.trim();
      if (t.startsWith("{") && t.endsWith("}")) {
        try {
          return JSON.parse(t);
        } catch { /* ignore */ }
      }
    }
  }
  return null;
}

async function callAppRpc(action, params = {}) {
  if (!state.canCallTools) {
    throw new Error("当前视图未开放服务端工具调用能力");
  }
  const res = await app.callServerTool({
    name: "exo_app_rpc",
    arguments: { action, ...params },
  });
  const payload = parseToolResultPayload(res);
  if (res?.isError || payload?.ok === false) {
    const msg = payload?.error || res?.content?.[0]?.text || "操作失败";
    const err = new Error(String(msg));
    err.payload = payload;
    throw err;
  }
  return payload || {};
}

function isUnknownRpcActionError(err) {
  const msg = err instanceof Error ? err.message : String(err || "");
  return msg.includes("未知的面板操作") || /unknown\s+(panel\s+)?action/i.test(msg);
}

function triggerStaleShellNotice() {
  state.staleShellWarning = STALE_SHELL_HINT;
  renderTopStatus();
  const err = new Error(STALE_SHELL_HINT);
  err.isStaleShell = true;
  return err;
}

async function callCoreApi(method, path, body, fallbackAction, fallbackArgs = {}) {
  const upperMethod = String(method || "GET").trim().toUpperCase();
  if (!state.daemonHttpUnsupported) {
    try {
      const res = await callAppRpc("daemon_http", {
        method: upperMethod,
        path,
        ...(upperMethod === "POST" && body !== undefined ? { body } : {}),
      });
      if (state.staleShellWarning) {
        state.staleShellWarning = "";
        renderTopStatus();
      }
      return res;
    } catch (err) {
      if (!isUnknownRpcActionError(err)) throw err;
      state.daemonHttpUnsupported = true;
    }
  }
  if (fallbackAction) {
    try {
      return await callAppRpc(fallbackAction, fallbackArgs);
    } catch (err) {
      if (!isUnknownRpcActionError(err)) throw err;
    }
  }
  throw triggerStaleShellNotice();
}

function normalizeUiHits(rawHits) {
  return (Array.isArray(rawHits) ? rawHits : []).map((h) => ({
    ...h,
    sourceGroup: h?.sourceGroup || "cortex",
    locator: h?.path || h?.locator || "",
    path: h?.path || h?.locator || "",
    title: h?.title || h?.path || h?.locator || "记忆线索",
    snippet: h?.snippet || h?.preview || h?.text || "",
  }));
}

function handleUiError(err) {
  if (err && err.isStaleShell) {
    showToast("后台插件还是旧进程，请按上方提示操作", 3200);
    return;
  }
  if (isUnknownRpcActionError(err)) {
    triggerStaleShellNotice();
    showToast("后台插件还是旧进程，请按上方提示操作", 3200);
    return;
  }
  const hint = err?.payload?.installHint ? `（安装命令：${err.payload.installHint}）` : "";
  showToast(`${err instanceof Error ? err.message : String(err)}${hint}`);
}

async function refreshSnapshot(force = false) {
  state.loading = true;
  state.error = "";
  if (force) {
    state.daemonHttpUnsupported = false;
    state.staleShellWarning = "";
  }
  render();
  try {
    const snap = await callAppRpc(force ? "ensure_daemon" : "snapshot", { tab: state.tab });
    if (snap && snap.daemon) {
      state.snapshot = snap;
      if (snap.surface && typeof snap.surface === "object") state.surface = snap.surface;
      if (Array.isArray(snap.mobileHosts)) state.mobileHosts = snap.mobileHosts;
      if (typeof snap.mobile?.pairUri === "string" && snap.mobile.pairUri.startsWith("exo://pair")) {
        state.pairUri = snap.mobile.pairUri;
      }
      if (snap.memorySync && typeof snap.memorySync === "object") {
        state.memorySync = snap.memorySync;
        if (snap.memorySync.configured && !state.syncTarget) {
          state.syncMode = snap.memorySync.mode === "git" ? "git" : "local-dir";
          state.syncTarget = snap.memorySync.mode === "git" ? (snap.memorySync.remoteUrl || "") : (snap.memorySync.targetDir || "");
        }
      }
      if (snap.safety && typeof snap.safety === "object") state.safety = snap.safety;
      if (snap.blindReview && typeof snap.blindReview === "object") state.blindReview = snap.blindReview;
      state.error = "";
    }
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
  } finally {
    state.loading = false;
    render();
  }
}

async function openExternalOrPane(uri, tabType = "browserView") {
  const target = String(uri || "").trim();
  if (!target) {
    showToast("当前没有可打开的地址");
    return;
  }
  try {
    const res = await app.request(
      {
        method: "com.google.antigravity/toggle-aux-pane",
        params: { tabType, uri: target },
      },
      McpUiOpenLinkResultSchema,
    );
    if (!res?.isError) {
      showToast("已在右侧新标签打开");
      return;
    }
  } catch {
    // Host returned -32601 or surface has no aux pane; fall back to openLink.
  }

  if (target.startsWith("http://") || target.startsWith("https://")) {
    if (state.canOpenLinks) {
      try {
        const opened = await app.openLink({ url: target });
        if (!opened?.isError) {
          showToast("已在浏览器中打开");
          return;
        }
      } catch { /* fall through */ }
    }
  }
  showToast(`已准备好地址：${target}`);
}

async function sendToConversation(promptText) {
  const text = String(promptText || "").trim();
  if (!text) return;
  if (!state.canSend) {
    showToast("当前为全局独立视图，请切回对话侧栏后再直接发送给 AI");
    return;
  }
  try {
    const res = await app.sendMessage({
      role: "user",
      content: [{ type: "text", text }],
    });
    if (res?.isError) {
      showToast("发送未成功，请稍后再试");
      return;
    }
    showToast("已发送到当前对话");
  } catch {
    showToast("当前对话暂不可接收消息");
  }
}

async function attachContextToConversation(label, text) {
  const body = String(text || "").trim();
  if (!body) return;
  if (!state.canAttachCtx) {
    showToast("当前视图不支持附加对话上下文");
    return;
  }
  try {
    await app.updateModelContext({
      content: [
        {
          type: "text",
          text: body,
          _meta: {
            "com.google.antigravity/ui": { label: String(label || "外骨骼参考资料") },
          },
        },
      ],
    });
    showToast(`已贴到下条消息：${label}`);
  } catch {
    showToast("附加到下条消息失败");
  }
}

function renderTopStatus() {
  const pill = $("status-pill");
  const statusText = $("status-text");
  const errBanner = $("error-banner");
  const errText = $("error-text");
  const snap = state.snapshot;

  if (state.error) {
    pill.className = "pill danger";
    statusText.textContent = "连接受阻";
    errBanner.classList.remove("hidden");
    errText.textContent = state.error;
  } else if (snap?.daemon?.online) {
    pill.className = "pill ok";
    statusText.textContent = `在线 · 端口 ${snap.daemon.port || "-"}`;
    errBanner.classList.add("hidden");
  } else if (state.loading) {
    pill.className = "pill";
    statusText.textContent = "连接中";
    errBanner.classList.add("hidden");
  } else {
    pill.className = "pill warn";
    statusText.textContent = "等待中枢";
    errBanner.classList.add("hidden");
  }

  const staleBanner = $("stale-shell-banner");
  const staleText = $("stale-shell-text");
  if (staleBanner && staleText) {
    if (state.staleShellWarning) {
      staleBanner.classList.remove("hidden");
      staleText.textContent = state.staleShellWarning;
    } else {
      staleBanner.classList.add("hidden");
    }
  }

  const mCount = $("count-mobile");
  const pCount = $("count-previews");
  const vCount = $("count-vault");
  const dCount = $("deck-count");
  const dBtn = $("btn-deck");
  const surf = state.surface || snap?.surface || null;
  const asmLen = Array.isArray(surf?.assembled) ? surf.assembled.length : 0;
  if (mCount) mCount.textContent = snap?.mobile?.online ? "1" : "";
  if (pCount) pCount.textContent = snap?.previews?.count ? String(snap.previews.count) : "";
  if (vCount) vCount.textContent = snap?.vault?.count ? String(snap.vault.count) : "";
  if (dCount) dCount.textContent = asmLen > 0 ? String(asmLen) : "";
  if (dBtn) dBtn.setAttribute("aria-expanded", state.deckOpen ? "true" : "false");

  const stopBtn = $("btn-safety-stop");
  const stopTxt = $("safety-stop-text");
  const safeObj = state.safety || snap?.safety || null;
  const halted = Boolean(safeObj?.halted || safeObj?.budgetTripped);
  if (stopBtn && stopTxt) {
    stopBtn.classList.toggle("danger-outline", halted);
    stopBtn.classList.toggle("ghost", !halted);
    stopBtn.disabled = state.busyAction === "safety";
    stopTxt.textContent = safeObj?.halted ? "恢复运行" : (safeObj?.budgetTripped ? "预算恢复" : "急停");
    stopBtn.title = halted ? (safeObj?.blockReason || "当前已急停，点击恢复") : "紧急暂停所有自动修改与派发";
  }

  renderDeckDrawer();

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    const active = btn.dataset.tab === state.tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
}

const FALLBACK_CATALOG = [
  { id: "glass", title: "任务进度", summary: "实时查看当前任务阶段进度、并行状态与产出", available: true, lockedReason: "" },
  { id: "mobile", title: "连接手机", summary: "局域网直连手机后台执行与屏幕回传", available: true, lockedReason: "" },
  { id: "memory", title: "我的记忆", summary: "跨端搜索、沉淀与确认个人记忆", available: true, lockedReason: "" },
  { id: "preview", title: "预览", summary: "网页原型、图集与表格直接预览与验收", available: true, lockedReason: "" },
  { id: "undo", title: "撤销修改", summary: "未提交改动自动备份与一键版本撤回", available: true, lockedReason: "" },
  { id: "fleet", title: "任务协作图", summary: "多助手并行进度与实时协作记录", available: true, lockedReason: "" },
];

function getActiveSurface() {
  return state.surface || state.snapshot?.surface || null;
}

function isGlassActive(tg) {
  if (!tg || typeof tg !== "object") return false;
  return Boolean(
    (tg.attentionState && tg.attentionState !== "idle") ||
    tg.goal ||
    (Array.isArray(tg.steps) && tg.steps.length > 0) ||
    (Array.isArray(tg.lanes) && tg.lanes.length > 0) ||
    (Array.isArray(tg.artifacts) && tg.artifacts.length > 0)
  );
}

function formatAgoText(iso, secHint) {
  let sec = typeof secHint === "number" && Number.isFinite(secHint) ? Math.max(0, Math.floor(secHint)) : null;
  if (iso) {
    const t = Date.parse(iso);
    if (Number.isFinite(t)) sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  }
  if (sec === null) return { sec: null, text: "等待首个动作" };
  if (sec < 60) return { sec, text: `${sec} 秒前` };
  const m = Math.floor(sec / 60);
  return { sec, text: m < 60 ? `${m} 分 ${sec % 60} 秒前` : `${Math.floor(m / 60)} 小时前` };
}

function renderDeckDrawer() {
  const box = $("deck-drawer");
  if (!box) return;
  if (!state.deckOpen) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  box.classList.remove("hidden");
  const surf = getActiveSurface();
  const catalog = Array.isArray(surf?.catalog) && surf.catalog.length > 0 ? surf.catalog : FALLBACK_CATALOG;
  const assembled = catalog.filter((c) => c.assembled);
  const available = catalog.filter((c) => !c.assembled);
  box.innerHTML = `
    <div class="card-head">
      <span class="card-title">功能面板</span>
      <button type="button" class="btn sm ghost" data-action="close-deck">关闭</button>
    </div>
    <div class="row-sub">需要时自动显示，也可以手动固定或收起</div>
    <div>
      <div class="deck-sec-label">当前显示（${assembled.length}）</div>
      <div class="list">
        ${assembled.length > 0
          ? assembled.map((m) => `
            <div class="deck-row">
              <div class="deck-row-main">
                <div class="deck-row-title">${escapeHtml(m.title)}</div>
                <div class="deck-row-sub">${escapeHtml(m.lockedReason || m.summary)}</div>
              </div>
              <div class="mag-controls">
                <button type="button" class="btn sm ${m.pinned ? "primary" : "ghost"}" data-action="surface-pin" data-id="${escapeHtml(m.id)}" data-pinned="${m.pinned ? "1" : "0"}">${m.pinned ? "已固定" : "固定"}</button>
                <button type="button" class="btn sm ghost" data-action="surface-dismiss" data-id="${escapeHtml(m.id)}">收起</button>
              </div>
            </div>`).join("")
          : '<div class="empty">当前未展开面板，需要时自动显示，也可以手动点击下方功能显示。</div>'}
      </div>
    </div>
    <div>
      <div class="deck-sec-label">可按需显示</div>
      <div class="list">
        ${available.map((m) => {
          const locked = m.available === false;
          return `
            <div class="deck-row ${locked ? "locked" : "available"}">
              <div class="deck-row-main">
                <div class="deck-row-title">${escapeHtml(m.title)}</div>
                <div class="deck-row-sub">${escapeHtml(locked && m.lockedReason ? m.lockedReason : m.summary)}</div>
              </div>
              <button type="button" class="btn sm" data-action="surface-assemble" data-id="${escapeHtml(m.id)}">${locked ? "查看" : "显示"}</button>
            </div>`;
        }).join("")}
      </div>
    </div>
  `;
}

function renderAssembledSection(snap) {
  const surf = getActiveSurface();
  if (!surf) return "";
  const assembled = Array.isArray(surf.assembled) ? surf.assembled : [];
  const tg = surf.taskGlass || {};
  const glassEntry = assembled.find((m) => m.id === "glass") || null;
  const subEntries = assembled.filter((m) => m.id !== "glass");
  const showGlass = Boolean(glassEntry || isGlassActive(tg));
  if (!showGlass && subEntries.length === 0) {
    state.seenAssembled = {};
    return "";
  }

  const nextSeen = {};
  const blocks = [];

  if (showGlass) {
    const snapCls = state.seenAssembled.glass ? "" : " snap-in";
    nextSeen.glass = true;
    const ago = formatAgoText(tg.lastActionAt, tg.secondsSinceLastAction);
    const stalled = tg.attentionState === "stalled" || (tg.attentionState === "hands_off" && ago.sec !== null && ago.sec > 60);
    const effState = stalled ? "stalled" : (tg.attentionState || "idle");
    const effText = stalled ? "已停顿，可能在等待响应" : (tg.attentionText || "当前空闲待命");
    const pillCls = effState === "hands_off" ? "ok" : (effState === "need_human" || effState === "stalled" ? "warn" : "");
    const steps = Array.isArray(tg.steps) ? tg.steps : [];
    const lanes = Array.isArray(tg.lanes) ? tg.lanes : [];
    const arts = Array.isArray(tg.artifacts) ? tg.artifacts : [];
    const pulseTxt = tg.lastActionSummary ? `${ago.text} · ${tg.lastActionSummary}` : ago.text;
    const pinned = Boolean(glassEntry?.pinned);

    blocks.push(`
      <section class="mag-card glass-card${effState === "stalled" || effState === "need_human" ? " warn-border" : ""}${snapCls}" data-mag-module="glass">
        <div class="card-head">
          <span class="pill ${pillCls}"><span class="dot"></span>${escapeHtml(effText)}</span>
          <div class="mag-controls">
            <button type="button" class="btn sm ${pinned ? "" : "ghost"}" data-action="surface-pin" data-id="glass" data-pinned="${pinned ? "1" : "0"}">${pinned ? "已固定" : "固定"}</button>
            <button type="button" class="btn sm ghost" data-action="surface-dismiss" data-id="glass">收起</button>
          </div>
        </div>
        <div class="glass-goal">${escapeHtml(tg.goal || glassEntry?.reason || "任务进度")}</div>
        <div class="glass-pulse${stalled ? " stalled" : ""}">${escapeHtml(pulseTxt)}</div>
        ${steps.length > 0 ? `
          <div class="glass-steps">
            ${steps.map((s) => `
              <div class="glass-step ${escapeHtml(s.status || "pending")}">
                <span style="display:inline-flex;align-items:center;gap:6px;min-width:0"><i class="glass-step-dot"></i><span>${escapeHtml(s.title)}</span></span>
                <span class="tab-count">${escapeHtml([s.detail, typeof s.elapsedSec === "number" ? `${s.elapsedSec}s` : ""].filter(Boolean).join(" · "))}</span>
              </div>`).join("")}
          </div>` : ""}
        ${lanes.length > 0 ? `
          <div class="list">
            ${lanes.map((l) => {
              const lAgo = formatAgoText(l.lastActionAt, l.secondsSinceLastAction);
              const lStall = l.status === "stalled" || (l.status === "running" && lAgo.sec !== null && lAgo.sec > 60);
              const lCls = lStall ? "stalled" : (l.status || "running");
              const lbl = lCls === "waiting" ? "等拍板" : (lCls === "stalled" ? "已停顿" : (lCls === "done" ? "已完成" : "进行中"));
              return `
                <div class="glass-lane ${escapeHtml(lCls)}">
                  <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>${escapeHtml(l.name)}</b> · ${escapeHtml(l.step || "")}</span>
                  <span class="tag">${escapeHtml(lbl)} · ${escapeHtml(lAgo.text)}</span>
                </div>`;
            }).join("")}
          </div>` : ""}
        ${arts.length > 0 ? `
          <div class="glass-arts">
            ${arts.map((a) => `
              <span class="glass-art">
                <span class="tag">${escapeHtml(a.kind === "test" ? "测试" : (a.kind === "preview" ? "预览" : "文件"))}</span>
                <span>${escapeHtml(a.label)}</span>
                ${a.detail ? `<span class="tab-count">${escapeHtml(a.detail)}</span>` : ""}
              </span>`).join("")}
          </div>` : ""}
      </section>
    `);
  }

  const labelMap = { mobile: "连接手机", memory: "我的记忆", preview: "预览", undo: "撤销修改", fleet: "任务协作图" };
  for (const entry of subEntries) {
    const snapCls = state.seenAssembled[entry.id] ? "" : " snap-in";
    nextSeen[entry.id] = true;
    const pinned = Boolean(entry.pinned);
    let desc = entry.reason || "";
    let goBtn = "";
    if (entry.id === "mobile") {
      desc = snap.mobile?.online ? `${snap.mobile.deviceName || "已配对手机"}在线就绪` : "手机连同一 Wi-Fi 自动亮起";
      goBtn = `<button type="button" class="btn sm" data-action="goto-mobile">前往手机</button>`;
    } else if (entry.id === "memory") {
      desc = `生效记忆 ${snap.vault?.count ?? 0} 条，可随时检索与审阅`;
      goBtn = `<button type="button" class="btn sm" data-action="goto-vault">查看记忆</button>`;
    } else if (entry.id === "preview") {
      desc = `已登记预览成品 ${snap.previews?.count ?? 0} 项`;
      goBtn = `<button type="button" class="btn sm" data-action="goto-previews">查看预览</button>`;
    } else if (entry.id === "undo") {
      desc = "支持安全备份未提交改动或无损撤回历史提交";
      goBtn = `<button type="button" class="btn sm" data-action="open-web-undo">去独立台撤回</button>`;
    } else if (entry.id === "fleet") {
      desc = `进行中 ${snap.tickets?.inProgress ?? 0} · 待审 ${snap.tickets?.inReview ?? 0}`;
    }
    blocks.push(`
      <section class="mag-card${snapCls}" data-mag-module="${escapeHtml(entry.id)}">
        <div class="card-head">
          <span class="card-title">${escapeHtml(labelMap[entry.id] || entry.id)}</span>
          <div class="mag-controls">
            <button type="button" class="btn sm ${pinned ? "" : "ghost"}" data-action="surface-pin" data-id="${escapeHtml(entry.id)}" data-pinned="${pinned ? "1" : "0"}">${pinned ? "已固定" : "固定"}</button>
            <button type="button" class="btn sm ghost" data-action="surface-dismiss" data-id="${escapeHtml(entry.id)}">收起</button>
          </div>
        </div>
        <div class="row-sub">${escapeHtml(desc)}</div>
        ${goBtn ? `<div class="actions-row">${goBtn}</div>` : ""}
      </section>
    `);
  }

  state.seenAssembled = nextSeen;
  return blocks.join("");
}

function isSafePairUri(uri) {
  return typeof uri === "string" && uri.trim().startsWith("exo://pair");
}

function getEffectivePairUri(snap) {
  if (isSafePairUri(state.pairUri)) return state.pairUri.trim();
  const fromSnap = snap?.mobile?.pairUri;
  if (isSafePairUri(fromSnap)) return fromSnap.trim();
  return "";
}

function getEffectiveHosts(snap) {
  if (Array.isArray(state.mobileHosts)) return state.mobileHosts;
  if (Array.isArray(snap?.mobileHosts)) return snap.mobileHosts;
  const shells = Array.isArray(snap?.shells) ? snap.shells : [];
  return shells.map((s) => ({
    hostId: s.hostId || "",
    hostName: s.hostName || s.hostId || "",
    callable: Boolean(s.callable),
    mode: s.callable ? "command" : "hook_only",
  }));
}

function collectUnifiedQuestions(snap) {
  const out = [];
  const seen = new Set();
  const push = (q) => {
    const id = String(q?.questionId || q?.id || "").trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    const opts = Array.isArray(q.options) && q.options.length > 0 ? q.options : ["同意", "拒绝"];
    out.push({
      questionId: id,
      kind: q.kind || "question",
      topic: String(q.topic || "待确认事项"),
      question: String(q.question || q.summary || q.topic || "请确认下一步操作"),
      options: opts.slice(0, 6),
    });
  };
  if (Array.isArray(state.mobileQuestions)) {
    for (const q of state.mobileQuestions) push(q);
  }
  if (Array.isArray(snap?.questions)) {
    for (const q of snap.questions) {
      push({ questionId: q?.id || q?.questionId, kind: "question", topic: q?.topic, question: q?.summary || q?.question, options: q?.options });
    }
  }
  if (Array.isArray(snap?.pendingApprovals)) {
    for (const a of snap.pendingApprovals) {
      push({
        questionId: a?.approvalId || a?.id,
        kind: "approval",
        topic: a?.toolName || "敏感操作审批",
        question: a?.reason || `允许执行 ${a?.toolName || "敏感操作"}？`,
        options: ["同意", "拒绝"],
      });
    }
  }
  return out;
}

function formatHostOptionLabel(h) {
  const id = String(h?.hostId || "").toLowerCase();
  let name = h?.hostName || h?.hostId || "在线 AI";
  if (id === "dsh") name = "DSH";
  else if (id === "antigravity") name = "Antigravity（反重力）";
  const tag = h?.callable ? "可直连" : "在线";
  return `${name} · ${tag}`;
}

function renderCrossHostControlCard(snap) {
  const hosts = getEffectiveHosts(snap);
  const questions = collectUnifiedQuestions(snap);
  const pairUri = getEffectivePairUri(snap);
  const safeHref = pairUri || "exo://pair";
  const sending = state.busyAction === "mobile-chat";
  const refreshing = state.busyAction === "mobile-hosts";

  const hasSelected = state.selectedHostId === "auto" || hosts.some((h) => h.hostId === state.selectedHostId);
  const currentHostId = hasSelected ? state.selectedHostId : "auto";
  const hostOptions = [
    `<option value="auto"${currentHostId === "auto" ? " selected" : ""}>自动选择（优先在线 AI 软件）</option>`,
    ...hosts
      .filter((h) => h && h.hostId)
      .map((h) => `<option value="${escapeHtml(h.hostId)}"${currentHostId === h.hostId ? " selected" : ""}>${escapeHtml(formatHostOptionLabel(h))}</option>`),
  ].join("");

  const approvalsHtml = questions.length > 0
    ? `
      <div class="list" id="remote-approvals-list">
        ${questions.map((q) => {
          const busy = Boolean(state.approvingIds[q.questionId]);
          const dis = busy ? `disabled aria-disabled="true"` : "";
          return `
            <div class="remote-approval-item" data-question-id="${escapeHtml(q.questionId)}">
              <div class="card-head">
                <span class="row-title">${escapeHtml(q.topic)}</span>
                <span class="pill warn">${q.kind === "approval" ? "审批确认" : "等你拍板"}</span>
              </div>
              <div class="row-sub">${escapeHtml(q.question)}</div>
              <div class="actions-row">
                ${q.options.map((opt, idx) => `
                  <button type="button" class="btn sm ${idx === 0 ? "primary" : ""}" data-action="mobile-approve" data-id="${escapeHtml(q.questionId)}" data-choice="${escapeHtml(opt)}" ${dis}>${escapeHtml(busy ? "提交中..." : opt)}</button>
                `).join("")}
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `
    : "";

  const repliesHtml = state.remoteReplies.length > 0
    ? `
      <div class="list" id="remote-replies-list">
        ${state.remoteReplies.slice(0, 4).map((r, rIdx) => {
          const refs = Array.isArray(r.memoryRefs) ? r.memoryRefs : [];
          const refKey = `rr-${rIdx}`;
          const refOpen = Boolean(state.openRefKeys[refKey]);
          const refsHtml = refs.length > 0
            ? `
              <div class="mem-refs-wrap">
                <div class="actions-row">
                  <button type="button" class="btn sm ghost" data-action="toggle-memory-refs" data-key="${refKey}">参考了 ${refs.length} 条记忆</button>
                </div>
                ${refOpen ? `
                  <div class="mem-refs-list">
                    ${refs.map((ref) => {
                      const p = String(ref?.path || "");
                      const marked = Boolean(p && state.markedStalePaths[p]);
                      const busy = Boolean(p && state.markingStalePaths[p]);
                      const range = ref?.lineStart ? `L${ref.lineStart}${ref.lineEnd && ref.lineEnd !== ref.lineStart ? `-L${ref.lineEnd}` : ""}` : "";
                      return `
                        <div class="mem-ref-row${marked ? " stale" : ""}">
                          <div class="row-main">
                            <div class="row-title">${escapeHtml(ref?.title || p || "记忆条目")}${range ? ` <span class="tag">${escapeHtml(range)}</span>` : ""}</div>
                            <div class="row-sub">${escapeHtml(p)}${ref?.summary ? ` · ${escapeHtml(ref.summary)}` : ""}</div>
                          </div>
                          <button type="button" class="btn sm" data-action="mark-ref-stale" data-path="${escapeHtml(p)}" ${(marked || busy || !p) ? 'disabled aria-disabled="true"' : ""}>${marked ? "已标过时" : (busy ? "处理中..." : "标为过时")}</button>
                        </div>
                      `;
                    }).join("")}
                  </div>
                ` : ""}
              </div>
            `
            : "";
          return `
            <div class="remote-reply-item">
              <div class="remote-reply-head">
                <span><b>${escapeHtml(r.hostName || r.hostId || "外骨骼")}</b> · ${escapeHtml(r.queued ? "已记入共享记录" : (r.ok ? "已直连回复" : "执行提示"))}</span>
                <span>${escapeHtml(r.time || "")}</span>
              </div>
              <div class="row-sub">指令：${escapeHtml(r.text)}</div>
              <div class="remote-reply-body">${escapeHtml(r.reply)}</div>
              ${refsHtml}
            </div>
          `;
        }).join("")}
      </div>
    `
    : "";

  return `
    <section class="card" id="cross-host-control-card">
      <div class="card-head">
        <span class="card-title">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          给其他 AI 发指令
        </span>
        <span class="pill ${hosts.length > 0 ? "ok" : ""}">${hosts.length > 0 ? `${hosts.length} 个 AI 在线` : "自动选择就绪"}</span>
      </div>
      <div class="row-sub">选定电脑上在线的 AI 软件直接发指令，或直接拍板待确认事项。</div>
      <div class="remote-select-row">
        <select id="remote-host-select" class="select-input" aria-label="选择目标 AI 软件">${hostOptions}</select>
        <button type="button" class="btn sm ghost" data-action="refresh-hosts" ${refreshing ? `disabled aria-disabled="true"` : ""}>${refreshing ? "刷新中..." : "刷新列表"}</button>
      </div>
      <form id="remote-chat-form" class="remote-chat-form">
        <input id="remote-chat-input" class="input" type="text" value="${escapeHtml(state.remoteDraft)}" placeholder="输入要发给电脑在线 AI 的指令..." autocomplete="off" />
        <button type="submit" class="btn sm primary" ${sending ? `disabled aria-disabled="true"` : ""}>${sending ? "发送中..." : "发送指令"}</button>
      </form>
      ${approvalsHtml}
      ${repliesHtml}
      <div class="shellmind-launch-row">
        <a class="btn sm" id="overview-launch-shellmind" href="${escapeHtml(safeHref)}" data-action="launch-shellmind">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2" width="10" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>
          <span>唤起本机 ShellMind</span>
        </a>
      </div>
    </section>
  `;
}

function renderOverview(snap) {
  const shells = Array.isArray(snap.shells) ? snap.shells : [];
  const tickets = snap.tickets || {};
  const parts = snap.parts || {};
  const mobile = snap.mobile || {};
  const previews = snap.previews || {};

  const shellsHtml = shells.length > 0
    ? shells.map((s) => {
        const capTags = (s.capabilities || []).map((c) => `<span class="tag">${escapeHtml(CAP_LABELS[c] || c)}</span>`).join("");
        return `
          <div class="row-item">
            <div class="row-main">
              <div class="row-title">${escapeHtml(s.hostName || s.hostId)}</div>
              <div class="tags">${capTags || '<span class="tag">基础直连</span>'}</div>
            </div>
            <span class="pill ok"><span class="dot"></span>已接入</span>
          </div>
        `;
      }).join("")
    : '<div class="empty">当前尚未记录已接入的客户端</div>';

  const recentTasks = Array.isArray(tickets.items) && tickets.items.length > 0
    ? tickets.items.slice(0, 4).map((t) => `
        <div class="row-item">
          <div class="row-main">
            <div class="row-title">${escapeHtml(t.title)}</div>
            <div class="row-sub">${escapeHtml(t.id)} · ${escapeHtml(t.column || "进行中")}</div>
          </div>
        </div>
      `).join("")
    : '<div class="empty">当前没有正在推进的后台工单</div>';

  const quickActions = [];
  if (state.canSend) {
    quickActions.push(`<button type="button" class="btn sm primary" data-action="ask-mobile">让 AI 查一下手机状态</button>`);
    quickActions.push(`<button type="button" class="btn sm" data-action="ask-vault">让 AI 检索本地资料库</button>`);
  }
  if (state.canAttachCtx) {
    quickActions.push(`<button type="button" class="btn sm" data-action="attach-status">把中枢状态贴到下条消息</button>`);
  }
  quickActions.push(`<button type="button" class="btn sm ghost" data-action="goto-mobile">前往手机连接</button>`);

  return `
    ${renderCrossHostControlCard(snap)}

    ${renderAssembledSection(snap)}

    <section class="card">
      <div class="card-head">
        <span class="card-title">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
          本地中枢状态
        </span>
        <span class="pill">${escapeHtml(snap.workspace?.name || "默认工作区")}</span>
      </div>
      <div class="metrics">
        <div class="metric">
          <div class="metric-label">运行时长</div>
          <div class="metric-value">${escapeHtml(formatUptime(snap.daemon?.uptimeSec))}</div>
        </div>
        <div class="metric">
          <div class="metric-label">手机连接</div>
          <div class="metric-value">${escapeHtml(mobile.statusLabel || "待启用")}</div>
        </div>
        <div class="metric">
          <div class="metric-label">已装零件</div>
          <div class="metric-value">${escapeHtml(`${parts.enabled ?? 0} / ${parts.total ?? 0}`)}</div>
        </div>
        <div class="metric">
          <div class="metric-label">预览成品</div>
          <div class="metric-value">${escapeHtml(`${previews.count ?? 0} 项`)}</div>
        </div>
      </div>
      <div class="actions-row">${quickActions.join("")}</div>
    </section>

    <div class="grid-2">
      <section class="card">
        <div class="card-head">
          <span class="card-title">
            <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>
            共享同一中枢的客户端
          </span>
          <span class="pill">${shells.length} 个</span>
        </div>
        <div class="list">${shellsHtml}</div>
      </section>

      <section class="card">
        <div class="card-head">
          <span class="card-title">
            <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
            近期工作动态
          </span>
          <span class="pill">进行中 ${tickets.inProgress ?? 0} · 待审 ${tickets.inReview ?? 0}</span>
        </div>
        <div class="list">${recentTasks}</div>
      </section>
    </div>
  `;
}

async function copyTextToClipboard(text) {
  const clean = String(text || "").trim();
  if (!clean) return false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(clean);
      return true;
    } catch { /* fall back to execCommand */ }
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = clean;
    ta.setAttribute("readonly", "readonly");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = Boolean(document.execCommand && document.execCommand("copy"));
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function renderMobile(snap) {
  const m = snap.mobile || {};
  const isOnline = Boolean(m.online);
  const offlineHint = "手机连上同一 Wi-Fi 后自动亮起";
  const pillClass = isOnline ? "ok" : (m.status === "reconnecting" ? "warn" : "");
  const devices = Array.isArray(m.knownDevices) ? m.knownDevices : [];
  const pending = Array.isArray(m.pendingPairRequests) ? m.pendingPairRequests : [];

  const activePairCode = String(state.pairCode || m.precomputedPairCode || "").trim();
  const safePairHref = getEffectivePairUri(snap) || "exo://pair";
  const launchShellMindBtn = `
    <div class="shellmind-launch-row">
      <a class="btn sm" id="mobile-launch-shellmind" href="${escapeHtml(safePairHref)}" data-action="launch-shellmind">
        <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2" width="10" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>
        <span>在本机 ShellMind 中打开并导入</span>
      </a>
    </div>
  `;
  const pairCodeHtml = activePairCode
    ? `
      <div class="pair-box" id="mobile-pair-box">
        <div>
          <div class="row-sub">一码全包直连 · 或在手机输入 6 位连接码</div>
          <div class="pair-code" id="mobile-pair-code">${escapeHtml(activePairCode)}</div>
        </div>
        <div class="actions-row">
          <button type="button" class="btn sm primary" data-action="copy-pair-uri" ${state.busyAction === "pair-uri" ? "disabled aria-disabled=\"true\"" : ""}>${state.busyAction === "pair-uri" ? "生成中..." : "复制配对链接"}</button>
          <button type="button" class="btn sm" data-action="copy-pair-code" data-code="${escapeHtml(activePairCode)}">复制连接码</button>
          <button type="button" class="btn sm" data-action="mobile-pair-code" ${state.busyAction === "pair" ? "disabled aria-disabled=\"true\"" : ""}>${state.busyAction === "pair" ? "更换中..." : "换一个码"}</button>
        </div>
        ${launchShellMindBtn}
      </div>
    `
    : `
      <div class="pair-box" id="mobile-pair-box">
        <div>
          <div class="row-sub">一码全包直连 · 或等待 6 位连接码准备完成</div>
          <div class="pair-code" id="mobile-pair-code">------</div>
        </div>
        <div class="actions-row">
          <button type="button" class="btn sm primary" data-action="copy-pair-uri" ${state.busyAction === "pair-uri" ? "disabled aria-disabled=\"true\"" : ""}>${state.busyAction === "pair-uri" ? "生成中..." : "复制配对链接"}</button>
          <button type="button" class="btn sm" data-action="copy-pair-code" data-code="" disabled aria-disabled="true">复制连接码</button>
          <button type="button" class="btn sm" data-action="mobile-pair-code" ${state.busyAction === "pair" ? "disabled aria-disabled=\"true\"" : ""}>${state.busyAction === "pair" ? "读取中..." : "刷新 6 位连接码"}</button>
        </div>
        ${launchShellMindBtn}
      </div>
    `;

  const rem = m.remote || null;
  const cf = rem?.cloudflare || {};
  const remoteDescParts = [];
  if (rem?.keyId) remoteDescParts.push(`加密指纹 ${rem.keyId}`);
  remoteDescParts.push(`异地直连(Tailscale) ${rem?.tailscaleCount > 0 ? `已发现 ${rem.tailscaleCount} 条` : "未启用"}`);
  remoteDescParts.push(`公网直连(IPv6) ${rem?.ipv6Count > 0 ? `已发现 ${rem.ipv6Count} 条` : "未发现"}`);
  remoteDescParts.push(`免费加密通道 ${cf.running ? "运行中" : (cf.installed ? "就绪" : "未安装")}`);
  const remoteCardHtml = `
    <section class="card" id="mobile-remote-card">
      <div class="card-head">
        <span class="card-title">出门加密通道</span>
        <span class="pill ${cf.running || (rem?.remoteUrlCount > 0) ? "ok" : ""}">${cf.running ? "通道运行中" : (rem?.remoteUrlCount > 0 ? "远程就绪" : "局域网模式")}</span>
      </div>
      <div class="row-sub">${escapeHtml(remoteDescParts.join(" · "))}</div>
      <div class="actions-row">
        <button type="button" class="btn sm ${cf.running ? "" : "primary"}" data-action="mobile-tunnel-toggle" data-running="${cf.running ? "1" : "0"}" ${state.busyAction === "tunnel" ? "disabled aria-disabled=\"true\"" : ""}>${state.busyAction === "tunnel" ? "处理中..." : (cf.running ? "关闭免费加密通道" : "开启免费加密通道")}</button>
        <button type="button" class="btn sm ghost" data-action="copy-pair-uri">同步配对链接</button>
      </div>
    </section>
  `;

  const pendingHtml = pending.length > 0
    ? `
      <section class="card">
        <div class="card-head">
          <span class="card-title">待确认的手机连接请求</span>
          <span class="pill warn">${pending.length} 条</span>
        </div>
        <div class="list">
          ${pending.map((p) => `
            <div class="row-item">
              <div class="row-main">
                <div class="row-title">${escapeHtml(p.deviceName || p.deviceId || "新手机")}</div>
                <div class="row-sub">${escapeHtml(p.peerIp || "局域网设备")}</div>
              </div>
              <div class="actions-row">
                <button type="button" class="btn sm primary" data-action="pair-approve" data-id="${escapeHtml(p.requestId)}">同意连接</button>
                <button type="button" class="btn sm" data-action="pair-reject" data-id="${escapeHtml(p.requestId)}">拒绝</button>
              </div>
            </div>
          `).join("")}
        </div>
      </section>
    `
    : "";

  const devicesHtml = devices.length > 0
    ? devices.map((d) => `
        <div class="row-item">
          <div class="row-main">
            <div class="row-title">${escapeHtml(d.deviceName || d.deviceId)}</div>
            <div class="row-sub">${d.paired ? "已配对设备" : "尚未完成配对"}</div>
          </div>
          <span class="pill ${d.online ? "ok" : ""}">${d.online ? "在线" : "离线"}</span>
        </div>
      `).join("")
    : '<div class="empty">还没有已配对的手机。在手机 ShellMind 里输入上方 6 位连接码或插数据线连一次电脑即可自动同步无线与远程通道。</div>';

  const disabledAttr = isOnline ? "" : `disabled aria-disabled="true" title="${escapeHtml(offlineHint)}"`;
  const mobileActions = [];
  if (!m.mounted) {
    mobileActions.push(`<button type="button" class="btn sm" data-action="mobile-install">立即启用手机模块</button>`);
  }
  mobileActions.push(`<button type="button" class="btn sm" data-action="ask-phone-shot" data-requires-mobile="1" ${disabledAttr}>查看手机屏幕</button>`);
  mobileActions.push(`<button type="button" class="btn sm" data-action="ask-phone-search" data-requires-mobile="1" ${disabledAttr}>后台执行</button>`);
  mobileActions.push(`<button type="button" class="btn sm" data-action="ask-phone-push" data-requires-mobile="1" ${disabledAttr}>推送文件</button>`);

  const statusSubText = isOnline
    ? (m.deviceName ? `当前设备：${m.deviceName} · 已在线就绪，可直接远程操控。` : "手机已在线就绪，可直接查看屏幕、后台执行或推送文件。")
    : `${m.deviceName ? `上次设备：${m.deviceName} · ` : ""}${offlineHint}`;

  return `
    <section class="card" id="mobile-control-card" data-mobile-online="${isOnline ? "true" : "false"}">
      <div class="card-head">
        <span class="card-title">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2" width="10" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>
          手机伴侣（ShellMind）
        </span>
        <span class="pill ${pillClass}"><span class="dot"></span>${escapeHtml(m.statusLabel || "待连接")}</span>
      </div>
      <div class="row-sub${isOnline ? "" : " offline-hint"}" id="mobile-status-sub">${escapeHtml(statusSubText)}</div>
      <div class="actions-row">${mobileActions.join("")}</div>
      ${pairCodeHtml}
    </section>

    ${remoteCardHtml}

    ${pendingHtml}

    <section class="card">
      <div class="card-head">
        <span class="card-title">已记录设备</span>
        <span class="pill">${devices.length} 台</span>
      </div>
      <div class="list">${devicesHtml}</div>
    </section>
  `;
}

function renderPreviews(snap) {
  const items = Array.isArray(snap.previews?.items) ? snap.previews.items : [];
  const listHtml = items.length > 0
    ? items.map((item) => `
        <div class="row-item">
          <div class="row-main">
            <div class="row-title">${escapeHtml(item.label)}</div>
            <div class="row-sub">${escapeHtml(KIND_LABELS[item.kind] || item.kind)} · ${item.approved ? "已验收通过" : "待查看"}</div>
          </div>
          <div class="actions-row">
            <button type="button" class="btn sm primary" data-action="open-preview" data-url="${escapeHtml(item.url)}">打开预览</button>
            ${state.canSend ? `<button type="button" class="btn sm" data-action="ask-preview" data-label="${escapeHtml(item.label)}">提修改意见</button>` : ""}
          </div>
        </div>
      `).join("")
    : `<div class="empty">当前工作区还没有预览成品。让 AI 生成网页、图片集或表格并登记后，会直接出现在这里。</div>`;

  return `
    ${renderCrossHostControlCard(snap)}

    ${renderAssembledSection(snap)}

    <section class="card">
      <div class="card-head">
        <span class="card-title">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/></svg>
          预览成品与验收台
        </span>
        <span class="pill">${items.length} 项</span>
      </div>
      <div class="list">${listHtml}</div>
    </section>
  `;
}

function renderVault(snap) {
  const cortex = snap.vault?.cortex || null;
  const cortexCards = Array.isArray(cortex?.cards) ? cortex.cards : [];
  const mounts = Array.isArray(snap.vault?.mounts) ? snap.vault.mounts : [];
  const cortexHtml = cortex
    ? `
      <section class="card">
        <div class="card-head">
          <span class="card-title">我的记忆</span>
          <span class="pill ok">${cortex.activeCount ?? cortexCards.length} 篇生效${cortex.pendingProposalCount ? ` · ${cortex.pendingProposalCount} 待确认` : ""}</span>
        </div>
        <div class="list">
          ${cortexCards.length > 0
            ? cortexCards.slice(0, 10).map((c) => `
                <div class="row-item">
                  <div class="row-main">
                    <div class="row-title">${escapeHtml(c.title || c.path)}</div>
                    <div class="row-sub">${escapeHtml(KIND_LABELS[c.category] || c.category || "记忆")}${c.summary ? ` · ${escapeHtml(c.summary)}` : ""}</div>
                  </div>
                  <button type="button" class="btn sm" data-action="vault-read" data-mount="cortex" data-path="${escapeHtml(c.path || c.id || "")}">阅读</button>
                </div>
              `).join("")
            : '<div class="empty">我的记忆已就绪，聊几句沉淀经验后会自动呈现。</div>'}
        </div>
      </section>
    `
    : "";
  const mountsHtml = mounts.length > 0
    ? mounts.map((m) => `
        <div class="row-item">
          <div class="row-main">
            <div class="row-title">${escapeHtml(m.name || m.id)}</div>
            <div class="row-sub">${escapeHtml(KIND_LABELS[m.kind] || m.kind)}${m.summary ? ` · ${escapeHtml(m.summary)}` : ""}</div>
          </div>
          <div class="actions-row">
            <button type="button" class="btn sm" data-action="vault-browse" data-mount="${escapeHtml(m.id)}">看文件</button>
            <button type="button" class="btn sm ghost" data-action="vault-read" data-mount="${escapeHtml(m.id)}" data-path="">读总览</button>
          </div>
        </div>
      `).join("")
    : '<div class="empty">当前尚未挂载额外的本地资料文件夹，仍可直接搜索我的记忆。</div>';

  const hitsHtml = Array.isArray(state.vaultHits)
    ? `
      <section class="card">
        <div class="card-head">
          <span class="card-title">检索结果（${state.vaultHits.length}）</span>
          <button type="button" class="btn sm ghost" data-action="vault-clear-search">清除</button>
        </div>
        <div class="list">
          ${state.vaultHits.length > 0
            ? state.vaultHits.map((h) => `
                <div class="row-item">
                  <div class="row-main">
                    <div class="row-title">${escapeHtml(h.title || h.locator || "命中片段")}</div>
                    <div class="row-sub">${escapeHtml(h.snippet || h.preview || h.locator || "")}</div>
                  </div>
                  <button type="button" class="btn sm" data-action="vault-read" data-mount="${escapeHtml(h.sourceGroup || "cortex")}" data-path="${escapeHtml(h.path || h.locator || "")}">打开</button>
                </div>
              `).join("")
            : '<div class="empty">没有找到相关内容，可以换个关键词试试。</div>'}
        </div>
      </section>
    `
    : "";

  const filesHtml = state.mountFiles
    ? `
      <section class="card">
        <div class="card-head">
          <span class="card-title">${escapeHtml(state.mountFiles.name || state.selectedMountId)} · 文件清单</span>
          <button type="button" class="btn sm ghost" data-action="vault-close-files">收起</button>
        </div>
        <div class="list">
          ${(state.mountFiles.files || []).slice(0, 18).map((f) => `
            <div class="row-item">
              <div class="row-main">
                <div class="row-title">${escapeHtml(f.title || f.relPath || f.path || f)}</div>
                <div class="row-sub">${escapeHtml(f.relPath || f.path || "")}</div>
              </div>
              <button type="button" class="btn sm" data-action="vault-read" data-mount="${escapeHtml(state.selectedMountId)}" data-path="${escapeHtml(f.relPath || f.path || "")}">阅读</button>
            </div>
          `).join("") || '<div class="empty">这个目录下暂时没有可读文档</div>'}
        </div>
      </section>
    `
    : "";

  const docHtml = state.readingDoc
    ? `
      <section class="doc-viewer">
        <div class="card-head">
          <span class="card-title">${escapeHtml(state.readingDoc.title || state.readingDoc.path || "文档内容")}</span>
          <div class="actions-row">
            ${state.canAttachCtx ? `<button type="button" class="btn sm primary" data-action="attach-doc">贴到下条消息</button>` : ""}
            <button type="button" class="btn sm ghost" data-action="close-doc">关闭</button>
          </div>
        </div>
        <pre class="doc-pre">${escapeHtml(state.readingDoc.content || "")}</pre>
      </section>
    `
    : "";

  const syncInfo = state.memorySync || snap.memorySync || null;
  const syncMode = state.syncMode === "git" ? "git" : "local-dir";
  const syncTargetVal = state.syncTarget || (syncInfo?.configured ? (syncInfo.mode === "git" ? (syncInfo.remoteUrl || "") : (syncInfo.targetDir || "")) : "");
  const syncBusy = state.busyAction === "memory-sync";
  const syncMetaParts = [];
  if (syncInfo?.configured) {
    syncMetaParts.push(syncInfo.mode === "git" ? `私有 Git：${syncInfo.remoteUrl || ""}` : `同步目录：${syncInfo.targetDir || ""}`);
  } else {
    syncMetaParts.push("尚未绑定本地同步目录或私有 Git 仓库");
  }
  if (syncInfo?.gitInitialized) syncMetaParts.push(`本地留档${syncInfo.gitHead ? ` (${syncInfo.gitHead})` : "已启用"}`);
  if (syncInfo?.lastSummary) syncMetaParts.push(syncInfo.lastSummary);
  const memorySyncCardHtml = `
    <section class="card" id="memory-sync-card">
      <div class="card-head">
        <span class="card-title">换机与备份同步</span>
        <span class="pill ${syncInfo?.configured ? "ok" : ""}">${syncInfo?.configured ? (syncInfo.mode === "git" ? "Git 已绑定" : "目录已绑定") : "未配置"}</span>
      </div>
      <div class="row-sub">${escapeHtml(syncMetaParts.join(" · "))}</div>
      <form id="memory-sync-form" class="sync-form">
        <select id="memory-sync-mode" class="select-input" aria-label="选择记忆同步方式">
          <option value="local-dir"${syncMode === "local-dir" ? " selected" : ""}>本地同步目录（网盘 / U 盘 / NAS）</option>
          <option value="git"${syncMode === "git" ? " selected" : ""}>私有 Git 仓库</option>
        </select>
        <input id="memory-sync-target" class="input" type="text" value="${escapeHtml(syncTargetVal)}" placeholder="${syncMode === "git" ? "填写私有 Git 仓库地址" : "填写本地同步目录路径"}" autocomplete="off" />
        <div class="actions-row">
          <button type="submit" class="btn sm" ${syncBusy ? 'disabled aria-disabled="true"' : ""}>${syncBusy ? "处理中..." : "保存设置"}</button>
          <button type="button" class="btn sm primary" data-action="memory-sync-now" ${(syncBusy || !syncInfo?.configured) ? 'disabled aria-disabled="true"' : ""}>${syncBusy ? "同步中..." : "立即同步"}</button>
        </div>
      </form>
    </section>
  `;

  const blindObj = state.blindReview || snap.blindReview || { enabled: false };
  const blindEnabled = Boolean(blindObj.enabled);
  const assistBusy = state.busyAction === "mem-assist";
  return `
    ${renderCrossHostControlCard(snap)}

    ${renderAssembledSection(snap)}

    <section class="card">
      <div class="card-head">
        <span class="card-title">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
          我的记忆与资料库
        </span>
        <button type="button" class="btn sm ghost" data-action="vault-browse" data-mount="cortex">全部记忆</button>
      </div>
      <form id="vault-search-form" class="search-bar">
        <input id="vault-search-input" class="input" type="search" value="${escapeHtml(state.vaultQuery)}" placeholder="搜索我的记忆、经验笔记或资料..." />
        <button type="submit" class="btn sm primary">搜索</button>
      </form>
      <div class="actions-row">
        <button type="button" class="btn sm ${blindEnabled ? "primary" : "ghost"}" data-action="toggle-blind-review" title="临时屏蔽旧方案与历史记录，只按核心原则重新客观审视" ${assistBusy ? 'disabled aria-disabled="true"' : ""}>${blindEnabled ? "屏蔽旧思路：开" : "屏蔽旧思路：关"}</button>
        <button type="button" class="btn sm" data-action="memory-smart-search" title="换用近义词重新搜索我的记忆" ${assistBusy ? 'disabled aria-disabled="true"' : ""}>换词帮找</button>
        <button type="button" class="btn sm ghost" data-action="memory-compile" title="本地只读整理近期记录，提炼要点且绝不改写原文件" ${assistBusy ? 'disabled aria-disabled="true"' : ""}>整理最近记录</button>
      </div>
      ${state.memoryAssistNote ? `<div class="row-sub">${escapeHtml(state.memoryAssistNote)}</div>` : ""}
    </section>

    ${docHtml}
    ${hitsHtml}
    ${filesHtml}
    ${cortexHtml}
    ${memorySyncCardHtml}

    <section class="card">
      <div class="card-head">
        <span class="card-title">已挂载资料目录</span>
        <span class="pill">${mounts.length} 个</span>
      </div>
      <div class="list">${mountsHtml}</div>
    </section>
  `;
}

function render() {
  renderTopStatus();
  const root = $("view-root");
  if (!root) return;

  if (!state.snapshot) {
    root.innerHTML = state.loading
      ? `<div class="empty">正在连接本机外骨骼中枢...</div>`
      : `<div class="empty">尚未拿到外骨骼状态，点击右上角「刷新」重试连接。</div>`;
    return;
  }

  if (state.tab === "mobile") root.innerHTML = renderMobile(state.snapshot);
  else if (state.tab === "previews") root.innerHTML = renderPreviews(state.snapshot);
  else if (state.tab === "vault") root.innerHTML = renderVault(state.snapshot);
  else root.innerHTML = renderOverview(state.snapshot);
}

async function handleActionClick(target, ev) {
  const btn = target.closest("[data-action]");
  if (!btn || btn.disabled) return;
  const action = btn.dataset.action;

  try {
    if (action === "refresh-hosts") {
      state.busyAction = "mobile-hosts";
      render();
      try {
        const res = await callCoreApi("GET", "/api/exoskeleton/mobile/status", undefined, "mobile_hosts");
        if (Array.isArray(res?.hosts)) state.mobileHosts = res.hosts;
        if (Array.isArray(res?.questions)) state.mobileQuestions = res.questions;
        showToast("已刷新在线 AI 软件列表");
      } finally {
        state.busyAction = "";
        render();
      }
      return;
    }
    if (action === "mobile-approve") {
      const questionId = String(btn.dataset.id || "").trim();
      const choice = String(btn.dataset.choice || "").trim();
      if (!questionId || !choice || state.approvingIds[questionId]) return;
      state.approvingIds[questionId] = true;
      render();
      try {
        const res = await callCoreApi(
          "POST",
          "/api/exoskeleton/mobile/approve",
          { questionId, choice },
          "mobile_approve",
          { questionId, choice, tab: state.tab },
        );
        if (res?.snapshot?.daemon) {
          state.snapshot = res.snapshot;
          if (Array.isArray(res.snapshot.mobileHosts)) state.mobileHosts = res.snapshot.mobileHosts;
        } else if (state.snapshot) {
          if (Array.isArray(state.snapshot.questions)) {
            state.snapshot.questions = state.snapshot.questions.filter((q) => String(q?.id || q?.questionId || "") !== questionId);
          }
          if (Array.isArray(state.snapshot.pendingApprovals)) {
            state.snapshot.pendingApprovals = state.snapshot.pendingApprovals.filter((a) => String(a?.approvalId || a?.id || "") !== questionId);
          }
        }
        if (Array.isArray(state.mobileQuestions)) {
          state.mobileQuestions = state.mobileQuestions.filter((q) => String(q?.questionId || "") !== questionId);
        }
        showToast(res?.message || `已提交拍板：${choice}`);
      } finally {
        delete state.approvingIds[questionId];
        render();
      }
      return;
    }
    if (action === "launch-shellmind") {
      let uri = getEffectivePairUri(state.snapshot);
      if (!uri) {
        ev?.preventDefault?.();
        state.busyAction = "pair-uri";
        render();
        try {
          const res = await callCoreApi("GET", "/api/workbench-v2/mobile/pair-uri", undefined, "mobile_pair_uri");
          const fetched = String(res?.pairUri || "").trim();
          if (isSafePairUri(fetched)) {
            state.pairUri = fetched;
            uri = fetched;
          }
        } finally {
          state.busyAction = "";
          render();
        }
      }
      if (!uri) {
        showToast("未能生成配对链接，请刷新后重试");
        return;
      }
      const copied = await copyTextToClipboard(uri);
      if (state.canOpenLinks) {
        ev?.preventDefault?.();
        try {
          await app.openLink({ url: uri });
        } catch {
          try { window.location.href = uri; } catch { /* ignore */ }
        }
      } else if (ev?.defaultPrevented) {
        try { window.location.href = uri; } catch { /* ignore */ }
      }
      showToast(copied ? "已尝试唤起本机 ShellMind，并已复制配对链接备用" : "已尝试唤起本机 ShellMind");
      return;
    }
    if (action === "goto-mobile") {
      state.tab = "mobile";
      render();
      return;
    }
    if (action === "goto-previews") {
      state.tab = "previews";
      render();
      return;
    }
    if (action === "goto-vault") {
      state.tab = "vault";
      render();
      return;
    }
    if (action === "open-web-undo") {
      await openExternalOrPane(state.snapshot?.daemon?.uiUrl || "", "browserView");
      return;
    }
    if (action === "close-deck") {
      state.deckOpen = false;
      renderDeckDrawer();
      renderTopStatus();
      return;
    }
    if (action === "surface-assemble") {
      const id = btn.dataset.id || "";
      if (!id) return;
      const body = { modules: [id], trigger: "human", reason: "从反重力侧栏打开" };
      const res = await callCoreApi("POST", "/api/exoskeleton/surface/assemble", body, "surface_assemble", body);
      const surf = res?.surface || (res?.catalog || res?.assembled ? res : null);
      if (surf) state.surface = surf;
      showToast("已显示该功能");
      render();
      return;
    }
    if (action === "surface-dismiss") {
      const id = btn.dataset.id || "";
      if (!id) return;
      const body = { dismiss: [id], trigger: "human" };
      const res = await callCoreApi("POST", "/api/exoskeleton/surface/assemble", body, "surface_assemble", body);
      const surf = res?.surface || (res?.catalog || res?.assembled ? res : null);
      if (surf) state.surface = surf;
      showToast("已收起该功能");
      render();
      return;
    }
    if (action === "surface-pin") {
      const id = btn.dataset.id || "";
      const nextPin = btn.dataset.pinned !== "1";
      if (!id) return;
      const body = { moduleId: id, pinned: nextPin };
      const res = await callCoreApi("POST", "/api/exoskeleton/surface/pin", body, "surface_pin", body);
      const surf = res?.surface || (res?.catalog || res?.assembled ? res : null);
      if (surf) state.surface = surf;
      showToast(nextPin ? "已固定模块" : "已取消固定");
      render();
      return;
    }
    if (action === "ask-mobile") {
      await sendToConversation("请调用 exo_exec(op='mobile_status') 检查当前手机 ShellMind 连接状态并告诉我下一步。");
      return;
    }
    if (action === "ask-vault") {
      await sendToConversation("请调用 exo_memory(op='tree') 列出我的记忆目录树，帮我看看有哪些现行记忆与资料。");
      return;
    }
    if (action === "attach-status") {
      const s = state.snapshot;
      const summary = [
        `外骨骼中枢状态：在线（端口 ${s?.daemon?.port || "-"}，工作区 ${s?.workspace?.name || "-"}）`,
        `已接入客户端：${(s?.shells || []).map((x) => x.hostName || x.hostId).join("、") || "Antigravity"}`,
        `手机 ShellMind：${s?.mobile?.statusLabel || "未知"}${s?.mobile?.deviceName ? `（${s.mobile.deviceName}）` : ""}`,
        `预览成品：${s?.previews?.count ?? 0} 项；本地资料库：${s?.vault?.count ?? 0} 个`,
      ].join("\n");
      await attachContextToConversation("外骨骼当前状态", summary);
      return;
    }
    if (action === "mobile-install") {
      const res = await callCoreApi("POST", "/api/workbench-v2/remote/companion/install", { force: false }, "mobile_install");
      if (res?.daemon) state.snapshot = res;
      else await refreshSnapshot(false);
      showToast("手机连接模块已启用");
      render();
      return;
    }
    if (action === "mobile-pair-code") {
      state.busyAction = "pair";
      render();
      try {
        const res = await callCoreApi("GET", "/api/workbench-v2/mobile/precomputed-pass?refresh=1", undefined, "mobile_pair_code");
        state.pairCode = res.code || res.precomputedPairCode || "";
        state.pairExpiresAt = res.expiresAt || res.precomputedExpiresAt || "";
        if (res.snapshot?.daemon) state.snapshot = res.snapshot;
        showToast(state.pairCode ? `已生成 6 位配对码：${state.pairCode}` : "已刷新配对状态");
      } finally {
        state.busyAction = "";
        render();
      }
      return;
    }
    if (action === "pair-approve" || action === "pair-reject") {
      const requestId = btn.dataset.id || "";
      const decision = action === "pair-approve" ? "approve" : "reject";
      const res = await callCoreApi(
        "POST",
        "/api/workbench-v2/remote/mobile/pair/decide",
        { requestId, decision },
        "mobile_pair_decide",
        { requestId, decision },
      );
      if (res.snapshot?.daemon) state.snapshot = res.snapshot;
      else void refreshSnapshot(false);
      showToast(decision === "approve" ? "已同意该手机连接" : "已拒绝该连接请求");
      render();
      return;
    }
    if (action === "copy-pair-uri") {
      state.busyAction = "pair-uri";
      render();
      try {
        const res = await callCoreApi("GET", "/api/workbench-v2/mobile/pair-uri", undefined, "mobile_pair_uri");
        const uri = String(res?.pairUri || "").trim();
        if (!uri) {
          showToast("未能生成配对链接，请刷新后重试");
          return;
        }
        if (isSafePairUri(uri)) state.pairUri = uri;
        const copied = await copyTextToClipboard(uri);
        showToast(copied ? "已复制一码全包配对链接" : "已生成配对链接");
      } finally {
        state.busyAction = "";
        render();
      }
      return;
    }
    if (action === "mobile-tunnel-toggle") {
      const running = btn.dataset.running === "1";
      const tunnelAction = running ? "stop_cloudflare" : "start_cloudflare";
      state.busyAction = "tunnel";
      render();
      try {
        const res = await callCoreApi(
          "POST",
          "/api/exoskeleton/remote/tunnel",
          { action: tunnelAction },
          "mobile_tunnel",
          { tunnelAction },
        );
        if (res?.snapshot?.daemon) state.snapshot = res.snapshot;
        else void refreshSnapshot(false);
        if (res?.ok !== false) {
          showToast(running ? "已关闭免费加密通道" : "免费加密通道已开启，请重新复制配对链接");
        } else {
          const hint = res?.installHint ? `（安装命令：${res.installHint}）` : "";
          showToast(`${res?.error || "隧道操作未完成"}${hint}`);
        }
      } finally {
        state.busyAction = "";
        render();
      }
      return;
    }
    if (action === "copy-pair-code") {
      const code = String(btn.dataset.code || state.pairCode || state.snapshot?.mobile?.precomputedPairCode || "").trim();
      if (!code) {
        showToast("连接码正在准备，请稍候");
        return;
      }
      const copied = await copyTextToClipboard(code);
      showToast(copied ? `已复制连接码 ${code}` : `连接码：${code}`);
      return;
    }
    if (action === "ask-phone-search") {
      if (!state.snapshot?.mobile?.online) {
        showToast("手机尚未在线，手机连上同一 Wi-Fi 后自动亮起");
        return;
      }
      await sendToConversation("请直接通过 exo_exec(op='mobile') 在手机 ShellMind 后台副屏帮我查一下应用信息，不要绕道 DSH 或执行 adb reverse。");
      return;
    }
    if (action === "ask-phone-shot") {
      if (!state.snapshot?.mobile?.online) {
        showToast("手机尚未在线，手机连上同一 Wi-Fi 后自动亮起");
        return;
      }
      await sendToConversation("请通过 exo_exec(op='mobile', mobileOp='bg_snapshot', includeScreenshot=true) 截取一张手机后台副屏画面发给我看。");
      return;
    }
    if (action === "ask-phone-push") {
      if (!state.snapshot?.mobile?.online) {
        showToast("手机尚未在线，手机连上同一 Wi-Fi 后自动亮起");
        return;
      }
      await sendToConversation("请通过外骨骼把当前工作区最近生成的成果文件推送到在线手机 ShellMind。");
      return;
    }
    if (action === "open-preview") {
      await openExternalOrPane(btn.dataset.url || "", "browserView");
      return;
    }
    if (action === "ask-preview") {
      const label = btn.dataset.label || "当前预览成品";
      await sendToConversation(`我刚看了外骨骼预览里的「${label}」，请帮我继续优化这部分内容：`);
      return;
    }
    if (action === "vault-browse") {
      const mountId = btn.dataset.mount || "builtin.memory";
      const isCortex = !mountId || mountId === "cortex" || mountId === "builtin.memory";
      const res = isCortex
        ? await callCoreApi("GET", "/api/exoskeleton/memory/cards", undefined, "vault_list", { mountId })
        : await callCoreApi("POST", "/api/workbench-v2/tool", { name: "wb_vault", args: { action: "catalog", mountId }, actor: "antigravity", role: "coordinator" }, "vault_list", { mountId });
      state.selectedMountId = mountId;
      if (isCortex && Array.isArray(res?.cards)) {
        state.mountFiles = {
          name: "我的记忆",
          backend: "cortex",
          count: res.cards.length,
          cards: res.cards,
          files: res.cards.map((c) => ({
            title: c.title || c.path || "未命名记忆",
            relPath: c.path || c.id || "",
            path: c.path || c.id || "",
            summary: c.summary || c.text || "",
          })),
        };
      } else {
        state.mountFiles = res?.data || { name: mountId, files: [] };
      }
      render();
      return;
    }
    if (action === "vault-close-files") {
      state.mountFiles = null;
      render();
      return;
    }
    if (action === "vault-clear-search") {
      state.vaultHits = null;
      state.vaultQuery = "";
      render();
      return;
    }
    if (action === "vault-read") {
      const mountId = btn.dataset.mount || "builtin.memory";
      const docPath = btn.dataset.path || "";
      const preferCortex = mountId === "cortex" || mountId === "builtin.memory" || docPath.startsWith("cortex/") || docPath.startsWith("tape/");
      const res = preferCortex
        ? await callCoreApi("POST", "/api/exoskeleton/memory/read", { path: docPath || "cortex/00_INDEX.md", maxChars: 6000 }, "vault_read", { mountId, path: docPath, maxChars: 6000 })
        : await callCoreApi("POST", "/api/workbench-v2/tool", { name: "wb_vault", args: { action: "read", mountId, ...(docPath ? { path: docPath } : {}), maxChars: 6000 }, actor: "antigravity", role: "coordinator" }, "vault_read", { mountId, path: docPath, maxChars: 6000 });
      const d = res?.data && typeof res.data === "object" ? res.data : (res || {});
      state.readingDoc = {
        mountId,
        path: d.path || docPath || "总览",
        title: d.title || d.path || docPath || mountId,
        content: d.content || "",
      };
      render();
      return;
    }
    if (action === "close-doc") {
      state.readingDoc = null;
      render();
      return;
    }
    if (action === "toggle-memory-refs") {
      const key = String(btn.dataset.key || "");
      if (key) {
        state.openRefKeys[key] = !state.openRefKeys[key];
        render();
      }
      return;
    }
    if (action === "mark-ref-stale") {
      const docPath = String(btn.dataset.path || "").trim();
      if (!docPath || state.markedStalePaths[docPath] || state.markingStalePaths[docPath]) return;
      state.markingStalePaths[docPath] = true;
      render();
      try {
        const body = { path: docPath, actor: "human", confirmed: true, reason: "从反重力回复脚印标为过时" };
        await callCoreApi("POST", "/api/exoskeleton/memory/mark-stale", body, "memory_mark_stale", { path: docPath, confirmed: true, reason: body.reason });
        state.markedStalePaths[docPath] = true;
        showToast("已将该记忆标为过时并移入归档");
      } finally {
        delete state.markingStalePaths[docPath];
        render();
      }
      return;
    }
    if (action === "memory-sync-now") {
      state.busyAction = "memory-sync";
      render();
      try {
        const res = await callCoreApi("POST", "/api/exoskeleton/memory/sync", { action: "sync" }, "memory_sync", { syncAction: "sync" });
        if (res?.sync) state.memorySync = res.sync;
        else {
          const st = await callCoreApi("GET", "/api/exoskeleton/memory/sync", undefined, "memory_sync", { syncAction: "status" }).catch(() => null);
          if (st) state.memorySync = st.sync || st;
        }
        showToast("记忆已立即同步完成");
      } finally {
        state.busyAction = "";
        render();
      }
      return;
    }
    if (action === "toggle-blind-review") {
      const next = !Boolean((state.blindReview || state.snapshot?.blindReview)?.enabled);
      const reason = next ? "反重力面板开启屏蔽旧思路" : "反重力面板关闭屏蔽旧思路";
      state.busyAction = "mem-assist";
      render();
      try {
        const res = await callCoreApi(
          "POST",
          "/api/exoskeleton/memory/blind-review",
          { enabled: next, actor: "human", reason },
          "memory_blind_review",
          { enabled: next, reason },
        );
        const br = res?.blindReview || (typeof res?.enabled === "boolean" ? res : null);
        if (br) state.blindReview = br;
        state.memoryAssistNote = next ? "已开启屏蔽旧思路：临时屏蔽旧方案与历史日志，仅按核心原则重新客观审视。" : "已关闭屏蔽旧思路，恢复全部记忆检索。";
        showToast(next ? "已开启屏蔽旧思路" : "已关闭屏蔽旧思路");
      } finally {
        state.busyAction = "";
        render();
      }
      return;
    }
    if (action === "memory-smart-search") {
      const input = $("vault-search-input");
      const q = String(input?.value || state.vaultQuery || "").trim();
      if (!q) {
        showToast("请先输入检索关键词，再点换词帮找");
        return;
      }
      state.vaultQuery = q;
      state.busyAction = "mem-assist";
      render();
      try {
        const body = { query: q, forceExpand: true, topK: 10 };
        const res = await callCoreApi("POST", "/api/exoskeleton/memory/smart-search", body, "memory_smart_search", body);
        const d = res?.data && typeof res.data === "object" ? res.data : (res || {});
        state.vaultHits = normalizeUiHits(d.hits);
        const kws = Array.isArray(d.expandedKeywords) && d.expandedKeywords.length > 0 ? d.expandedKeywords.join("、") : "无额外扩词";
        const modeTxt = d.mode === "fast_model" ? "快模型扩词" : "本地同义扩词";
        state.memoryAssistNote = `${modeTxt}（${kws}）：命中 ${state.vaultHits.length} 条。`;
        showToast(`换词帮找命中 ${state.vaultHits.length} 条`);
      } finally {
        state.busyAction = "";
        render();
      }
      return;
    }
    if (action === "memory-compile") {
      state.busyAction = "mem-assist";
      render();
      try {
        const res = await callCoreApi("POST", "/api/exoskeleton/memory/compile", {}, "memory_compile", {});
        const c = res?.compile || res || {};
        state.memoryAssistNote = `整理最近记录完成：扫描 ${c.scannedEvents || 0} 条记录，新提取 ${c.extractedCount || 0} 条要点（原文件零改动）。`;
        showToast("最近记录整理已完成");
      } finally {
        state.busyAction = "";
        render();
      }
      return;
    }
    if (action === "attach-doc" && state.readingDoc) {
      await attachContextToConversation(
        state.readingDoc.title,
        `[外骨骼资料库 · ${state.readingDoc.mountId}/${state.readingDoc.path}]\n${state.readingDoc.content}`,
      );
    }
  } catch (err) {
    handleUiError(err);
  }
}

document.addEventListener("click", (ev) => {
  const tabBtn = ev.target.closest?.(".tab-btn");
  if (tabBtn && tabBtn.dataset.tab) {
    state.tab = tabBtn.dataset.tab;
    render();
    return;
  }
  if (ev.target.closest?.("#btn-safety-stop")) {
    if (state.busyAction === "safety") return;
    const safeObj = state.safety || state.snapshot?.safety || null;
    const halted = Boolean(safeObj?.halted || safeObj?.budgetTripped);
    state.busyAction = "safety";
    renderTopStatus();
    void callCoreApi(
      "POST",
      halted ? "/api/exoskeleton/safety/resume" : "/api/exoskeleton/safety/stop",
      halted ? { actor: "human", resetSessionBudget: true } : { reason: "反重力面板一键急停", actor: "human" },
      halted ? "safety_resume" : "safety_stop",
      halted ? { resetSessionBudget: true } : { reason: "反重力面板一键急停" },
    )
      .then((res) => {
        const safe = res?.safety || (typeof res?.halted === "boolean" ? res : null);
        if (safe) state.safety = safe;
        showToast(halted ? "已恢复正常运行" : "已紧急全停，所有自动修改与派发已暂停");
      })
      .catch(handleUiError)
      .finally(() => { state.busyAction = ""; renderTopStatus(); });
    return;
  }
  if (ev.target.closest?.("#btn-deck")) {
    state.deckOpen = !state.deckOpen;
    renderTopStatus();
    if (state.deckOpen && !getActiveSurface()) {
      void callCoreApi("GET", "/api/exoskeleton/surface/state", undefined, "surface_state").then((res) => {
        const surf = res?.surface || (res?.catalog || res?.assembled ? res : null);
        if (surf) state.surface = surf;
        render();
      }).catch(() => {});
    }
    return;
  }
  if (ev.target.closest?.("#btn-stale-open-web")) {
    const url = state.snapshot?.daemon?.uiUrl || "";
    void openExternalOrPane(url, "browserView");
    return;
  }
  if (ev.target.closest?.("#btn-stale-dismiss")) {
    state.staleShellWarning = "";
    renderTopStatus();
    return;
  }
  if (ev.target.closest?.("#btn-refresh")) {
    void refreshSnapshot(false);
    return;
  }
  if (ev.target.closest?.("#btn-retry")) {
    void refreshSnapshot(true);
    return;
  }
  if (ev.target.closest?.("#btn-open-web")) {
    const url = state.snapshot?.daemon?.uiUrl || "";
    void openExternalOrPane(url, "browserView");
    return;
  }
  void handleActionClick(ev.target, ev);
});

document.addEventListener("change", (ev) => {
  if (ev.target?.id === "remote-host-select") {
    state.selectedHostId = String(ev.target.value || "auto");
  } else if (ev.target?.id === "memory-sync-mode") {
    state.syncMode = ev.target.value === "git" ? "git" : "local-dir";
    render();
  }
});

document.addEventListener("input", (ev) => {
  if (ev.target?.id === "remote-chat-input") {
    state.remoteDraft = String(ev.target.value || "");
  } else if (ev.target?.id === "memory-sync-target") {
    state.syncTarget = String(ev.target.value || "");
  }
});

document.addEventListener("submit", (ev) => {
  if (ev.target?.id === "remote-chat-form") {
    ev.preventDefault();
    if (state.busyAction === "mobile-chat") return;
    const input = $("remote-chat-input");
    const select = $("remote-host-select");
    const text = String(input?.value || state.remoteDraft || "").trim();
    if (!text) {
      showToast("请先输入要发送的指令");
      return;
    }
    const targetHostId = String(select?.value || state.selectedHostId || "auto");
    state.selectedHostId = targetHostId;
    state.busyAction = "mobile-chat";
    render();
    void callCoreApi(
      "POST",
      "/api/exoskeleton/mobile/chat",
      { targetHostId, text, timeoutMs: 15000 },
      "mobile_chat",
      { targetHostId, text },
    )
      .then((res) => {
        state.remoteDraft = "";
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, "0");
        const mm = String(now.getMinutes()).padStart(2, "0");
        const ss = String(now.getSeconds()).padStart(2, "0");
        state.remoteReplies.unshift({
          hostId: res?.hostId || targetHostId,
          hostName: res?.hostName || res?.hostId || "外骨骼中枢",
          text,
          reply: String(res?.reply || res?.message || "已送达处理。"),
          memoryRefs: Array.isArray(res?.memoryRefs) ? res.memoryRefs : [],
          queued: Boolean(res?.queued),
          ok: res?.ok !== false,
          time: `${hh}:${mm}:${ss}`,
        });
        if (state.remoteReplies.length > 6) state.remoteReplies.length = 6;
        showToast(res?.queued ? "已记入外骨骼共享记录" : `已收到 ${res?.hostName || res?.hostId || "AI 软件"} 回复`);
      })
      .catch(handleUiError)
      .finally(() => {
        state.busyAction = "";
        render();
      });
    return;
  }
  if (ev.target?.id === "memory-sync-form") {
    ev.preventDefault();
    if (state.busyAction === "memory-sync") return;
    const modeEl = $("memory-sync-mode");
    const targetEl = $("memory-sync-target");
    const mode = modeEl?.value === "git" ? "git" : "local-dir";
    const target = String(targetEl?.value || state.syncTarget || "").trim();
    if (!target) {
      showToast(mode === "git" ? "请填写私有 Git 仓库地址" : "请填写本地同步目录路径");
      return;
    }
    state.syncMode = mode;
    state.syncTarget = target;
    state.busyAction = "memory-sync";
    render();
    const rpcArgs = mode === "git"
      ? { syncAction: "configure", mode: "git", remoteUrl: target }
      : { syncAction: "configure", mode: "local-dir", targetDir: target };
    const httpBody = mode === "git"
      ? { action: "configure", mode: "git", remoteUrl: target }
      : { action: "configure", mode: "local-dir", targetDir: target };
    void callCoreApi("POST", "/api/exoskeleton/memory/sync", httpBody, "memory_sync", rpcArgs)
      .then((res) => {
        if (res?.sync) state.memorySync = res.sync;
        else if (res?.ok) state.memorySync = res;
        showToast("换机同步设置已保存");
      })
      .catch(handleUiError)
      .finally(() => {
        state.busyAction = "";
        render();
      });
    return;
  }
  if (ev.target?.id !== "vault-search-form") return;
  ev.preventDefault();
  const input = $("vault-search-input");
  const q = String(input?.value || "").trim();
  state.vaultQuery = q;
  if (!q) {
    state.vaultHits = null;
    render();
    return;
  }
  void callCoreApi("POST", "/api/exoskeleton/memory/search", { query: q, topK: 10 }, "vault_search", { query: q, topK: 10 })
    .then((res) => {
      const d = res?.data && typeof res.data === "object" ? res.data : (res || {});
      state.vaultHits = normalizeUiHits(d.hits ?? d.results);
      render();
    })
    .catch(handleUiError);
});

// Register all lifecycle handlers BEFORE await app.connect() so no host notification is missed.
app.ontoolinput = ({ arguments: args } = {}) => {
  if (args && typeof args.tab === "string" && ["overview", "mobile", "previews", "vault"].includes(args.tab)) {
    state.tab = args.tab;
  }
  state.loading = true;
  render();
};

app.ontoolresult = (result) => {
  const payload = parseToolResultPayload(result);
  if (payload && payload.daemon) {
    state.snapshot = payload;
    if (payload.surface && typeof payload.surface === "object") state.surface = payload.surface;
    if (Array.isArray(payload.mobileHosts)) state.mobileHosts = payload.mobileHosts;
    if (typeof payload.mobile?.pairUri === "string" && payload.mobile.pairUri.startsWith("exo://pair")) {
      state.pairUri = payload.mobile.pairUri;
    }
    if (payload.memorySync && typeof payload.memorySync === "object") {
      state.memorySync = payload.memorySync;
    }
    if (payload.safety && typeof payload.safety === "object") state.safety = payload.safety;
    if (payload.blindReview && typeof payload.blindReview === "object") state.blindReview = payload.blindReview;
    if (typeof payload.tab === "string" && ["overview", "mobile", "previews", "vault"].includes(payload.tab)) {
      state.tab = payload.tab;
    }
    state.error = "";
    state.loading = false;
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  applyHostStyling(ctx);
};

async function boot() {
  render();
  try {
    await app.connect();
    state.connected = true;
    syncCapabilities();
    applyHostStyling(app.getHostContext());
    if (!state.snapshot) {
      await refreshSnapshot(false);
    } else {
      render();
    }
  } catch (err) {
    state.loading = false;
    state.error = err instanceof Error ? err.message : "未能与软件完成界面连接";
    render();
  }
}

void boot();
