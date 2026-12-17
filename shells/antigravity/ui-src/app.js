import {
  App,
  McpUiOpenLinkResultSchema,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

const app = new App({ name: "外骨骼", version: "0.5.0" }, {});

const CAP_LABELS = {
  "ui.embedPane": "右侧栏内嵌",
  "ui.sidePane": "右侧栏内嵌",
  "ui.globalApp": "左侧全局视图",
  "ui.inputDock": "输入框轻提示",
  "mcp.tools": "工具直连",
  "session.sendMessage": "发消息到对话",
  "chat.sendMessage": "发消息到对话",
  "chat.attachContext": "贴上下文胶囊",
  "host.spawnSession": "多代理子会话",
  "host.confineTools": "工具可见面收口",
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
};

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
    throw new Error(String(msg));
  }
  return payload || {};
}

async function refreshSnapshot(force = false) {
  state.loading = true;
  state.error = "";
  render();
  try {
    const snap = await callAppRpc(force ? "ensure_daemon" : "snapshot", { tab: state.tab });
    if (snap && snap.daemon) {
      state.snapshot = snap;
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

  const mCount = $("count-mobile");
  const pCount = $("count-previews");
  const vCount = $("count-vault");
  if (mCount) mCount.textContent = snap?.mobile?.online ? "1" : "";
  if (pCount) pCount.textContent = snap?.previews?.count ? String(snap.previews.count) : "";
  if (vCount) vCount.textContent = snap?.vault?.count ? String(snap.vault.count) : "";

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    const active = btn.dataset.tab === state.tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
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

function renderMobile(snap) {
  const m = snap.mobile || {};
  const pillClass = m.online ? "ok" : (m.status === "reconnecting" ? "warn" : "");
  const devices = Array.isArray(m.knownDevices) ? m.knownDevices : [];
  const pending = Array.isArray(m.pendingPairRequests) ? m.pendingPairRequests : [];

  const pairCodeHtml = state.pairCode
    ? `
      <div class="pair-box">
        <div>
          <div class="row-sub">在手机 ShellMind 输入下方 6 位配对码</div>
          <div class="pair-code">${escapeHtml(state.pairCode)}</div>
        </div>
        <button type="button" class="btn sm" data-action="mobile-pair-code">换一个码</button>
      </div>
    `
    : "";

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
    : '<div class="empty">还没有已配对的手机。点上方「生成 6 位配对码」，在手机 ShellMind 里输入即可无线直连，无需数据线。</div>';

  const mobileActions = [];
  mobileActions.push(
    `<button type="button" class="btn sm primary" data-action="mobile-pair-code" ${state.busyAction === "pair" ? "disabled" : ""}>${state.busyAction === "pair" ? "生成中..." : "生成 6 位配对码"}</button>`,
  );
  if (!m.mounted) {
    mobileActions.push(`<button type="button" class="btn sm" data-action="mobile-install">立即启用手机模块</button>`);
  }
  if (state.canSend) {
    mobileActions.push(`<button type="button" class="btn sm" data-action="ask-phone-search">让 AI 用手机后台查信息</button>`);
    mobileActions.push(`<button type="button" class="btn sm" data-action="ask-phone-shot">截一张手机副屏画面</button>`);
  }

  return `
    <section class="card">
      <div class="card-head">
        <span class="card-title">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2" width="10" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>
          手机伴侣（ShellMind）
        </span>
        <span class="pill ${pillClass}"><span class="dot"></span>${escapeHtml(m.statusLabel || "待连接")}</span>
      </div>
      <div class="row-sub">${escapeHtml(m.deviceName ? `当前设备：${m.deviceName}` : "反重力与本机其他客户端共用同一台手机，无需重复配对或插线映射。")}</div>
      <div class="actions-row">${mobileActions.join("")}</div>
      ${pairCodeHtml}
    </section>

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
  const mounts = Array.isArray(snap.vault?.mounts) ? snap.vault.mounts : [];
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
    : '<div class="empty">当前尚未挂载额外的本地资料文件夹，仍可直接检索内置个人记忆。</div>';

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
                  <button type="button" class="btn sm" data-action="vault-read" data-mount="${escapeHtml(h.sourceGroup || "builtin.memory")}" data-path="${escapeHtml(h.locator || "")}">打开</button>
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

  return `
    <section class="card">
      <div class="card-head">
        <span class="card-title">
          <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
          本地资料库
        </span>
        <button type="button" class="btn sm ghost" data-action="vault-browse" data-mount="builtin.memory">个人记忆</button>
      </div>
      <form id="vault-search-form" class="search-bar">
        <input id="vault-search-input" class="input" type="search" value="${escapeHtml(state.vaultQuery)}" placeholder="搜索经验笔记、资产卡或样板文档..." />
        <button type="submit" class="btn sm primary">搜索</button>
      </form>
    </section>

    ${docHtml}
    ${hitsHtml}
    ${filesHtml}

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

async function handleActionClick(target) {
  const btn = target.closest("[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;

  try {
    if (action === "goto-mobile") {
      state.tab = "mobile";
      render();
      return;
    }
    if (action === "ask-mobile") {
      await sendToConversation("请调用 exo_exec(op='mobile_status') 检查当前手机 ShellMind 连接状态并告诉我下一步。");
      return;
    }
    if (action === "ask-vault") {
      await sendToConversation("请调用 exo_memory(op='catalog') 列出本地外骨骼资料库，帮我看看有哪些可用资料。");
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
      const res = await callAppRpc("mobile_install");
      if (res?.daemon) state.snapshot = res;
      showToast("手机连接模块已启用");
      render();
      return;
    }
    if (action === "mobile-pair-code") {
      state.busyAction = "pair";
      render();
      try {
        const res = await callAppRpc("mobile_pair_code");
        state.pairCode = res.code || "";
        state.pairExpiresAt = res.expiresAt || "";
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
      const res = await callAppRpc("mobile_pair_decide", { requestId, decision });
      if (res.snapshot?.daemon) state.snapshot = res.snapshot;
      showToast(decision === "approve" ? "已同意该手机连接" : "已拒绝该连接请求");
      render();
      return;
    }
    if (action === "ask-phone-search") {
      await sendToConversation("请直接通过 exo_exec(op='mobile') 在手机 ShellMind 后台副屏帮我查一下应用信息，不要绕道 DSH 或执行 adb reverse。");
      return;
    }
    if (action === "ask-phone-shot") {
      await sendToConversation("请通过 exo_exec(op='mobile', mobileOp='bg_snapshot', includeScreenshot=true) 截取一张手机后台副屏画面发给我看。");
      return;
    }
    if (action === "open-preview") {
      await openExternalOrPane(btn.dataset.url || "", "browserView");
      return;
    }
    if (action === "ask-preview") {
      const label = btn.dataset.label || "当前预览成品";
      await sendToConversation(`我刚看了外骨骼预览台里的「${label}」，请帮我继续优化这部分内容：`);
      return;
    }
    if (action === "vault-browse") {
      const mountId = btn.dataset.mount || "builtin.memory";
      const res = await callAppRpc("vault_list", { mountId });
      state.selectedMountId = mountId;
      state.mountFiles = res.data || { name: mountId, files: [] };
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
      const res = await callAppRpc("vault_read", { mountId, path: docPath, maxChars: 6000 });
      const d = res.data || {};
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
    if (action === "attach-doc" && state.readingDoc) {
      await attachContextToConversation(
        state.readingDoc.title,
        `[外骨骼资料库 · ${state.readingDoc.mountId}/${state.readingDoc.path}]\n${state.readingDoc.content}`,
      );
    }
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  }
}

document.addEventListener("click", (ev) => {
  const tabBtn = ev.target.closest?.(".tab-btn");
  if (tabBtn && tabBtn.dataset.tab) {
    state.tab = tabBtn.dataset.tab;
    render();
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
  void handleActionClick(ev.target);
});

document.addEventListener("submit", (ev) => {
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
  void callAppRpc("vault_search", { query: q, topK: 10 })
    .then((res) => {
      state.vaultHits = Array.isArray(res?.data?.hits) ? res.data.hits : [];
      render();
    })
    .catch((err) => {
      showToast(err instanceof Error ? err.message : String(err));
    });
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
    state.error = err instanceof Error ? err.message : "未能与宿主完成界面握手";
    render();
  }
}

void boot();
