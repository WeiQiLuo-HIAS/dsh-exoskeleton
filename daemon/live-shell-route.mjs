/**
 * Live Thin-Shell HTML Route & Unified Navigation Helper (`daemon/live-shell-route.mjs`).
 *
 * Exposes same-origin read-only `GET /api/exoskeleton/ui/shell-html` so host thin shells
 * (Antigravity, desktop, future hosts) always fetch the live single-source workbench UI
 * rendered by `daemon/standalone-ui.mjs`, without embedding host-specific bridge code.
 * Also exports unified top-bar navigation definitions & render helpers so all hosts share
 * consistent entry links to 待办拍板 (`/`), 项目群聊 (`/rooms`), 协作进度 (`/team`),
 * 成品画板 (`preview`), and 手机与更新 (`mobile`).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeUiBuildId, renderStandaloneHtml, UI_SOURCE_FILES } from "./standalone-ui.mjs";

export const LIVE_SHELL_ROUTE_PATH = "/api/exoskeleton/ui/shell-html";
export const LIVE_SHELL_NAV_ROUTE_PATH = "/api/exoskeleton/ui/nav";
export const LIVE_SHELL_BRIDGE_ANCHOR = "<!--EXOSKELETON_BRIDGE_SLOT-->";

const UI_SOURCE_DIR = dirname(fileURLToPath(import.meta.url));

const VALID_HOST_RE = /^[a-z0-9._-]{1,40}$/i;
const NON_EMBEDDED_HOSTS = new Set(["", "standalone", "browser", "web"]);

/**
 * Canonical unified human-facing navigation entries shared across desktop, web, and thin shells.
 */
export const UNIFIED_NAV_LINKS = Object.freeze([
  Object.freeze({
    id: "home",
    label: "待办拍板",
    shortLabel: "待办",
    description: "当前需要人工决定的问题、真实分歧与核心记忆提案签收",
    kind: "view",
    target: "home",
    path: "/",
    requiresWorkspace: false,
  }),
  Object.freeze({
    id: "rooms",
    label: "项目群聊",
    shortLabel: "群聊",
    description: "多方项目群消息、按身份点名与回执核对",
    kind: "route",
    target: "/rooms",
    path: "/rooms",
    requiresWorkspace: false,
  }),
  Object.freeze({
    id: "team",
    label: "协作进度",
    shortLabel: "进度",
    description: "只读协作方向、工单状态与提交验收记录",
    kind: "route",
    target: "/team",
    path: "/team",
    requiresWorkspace: true,
  }),
  Object.freeze({
    id: "preview",
    label: "成品画板",
    shortLabel: "画板",
    description: "可视化交付物实时预览、版本对比与批注",
    kind: "view",
    target: "preview",
    path: "/index.html#preview",
    requiresWorkspace: false,
  }),
  Object.freeze({
    id: "mobile",
    label: "手机与更新",
    shortLabel: "手机",
    description: "手机 ShellMind 配对连接、电脑汇报送达与同签更新管理",
    kind: "modal",
    target: "pairModal",
    path: "/index.html#mobile",
    requiresWorkspace: false,
  }),
]);

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function defaultSendJson(res, status, body) {
  if (!res || res.writableEnded) return;
  res.statusCode = status;
  res.setHeader?.("content-type", "application/json; charset=utf-8");
  res.setHeader?.("cache-control", "no-store");
  res.end?.(JSON.stringify(body));
}

function normalizeOrigin(rawOrigin) {
  return typeof rawOrigin === "string" ? rawOrigin.trim().replace(/\/+$/, "") : "";
}

/**
 * Compute a fresh 8-char hex UI build fingerprint from current on-disk UI sources.
 * Matches `daemon/standalone-ui.mjs`'s hash layout so build IDs stay consistent across routes.
 */
export function computeLiveUiBuildId(opts = {}) {
  if (opts.useCached === true) {
    return computeUiBuildId();
  }
  const sourceDir = typeof opts.sourceDir === "string" && opts.sourceDir.trim()
    ? opts.sourceDir.trim()
    : UI_SOURCE_DIR;
  const files = Array.isArray(opts.sourceFiles) && opts.sourceFiles.length > 0
    ? opts.sourceFiles
    : UI_SOURCE_FILES;
  const h = createHash("sha256");
  for (const name of files) {
    h.update(String(name));
    h.update("\0");
    try {
      h.update(readFileSync(join(sourceDir, String(name))));
    } catch {
      h.update("missing");
    }
    h.update("\0");
  }
  return h.digest("hex").slice(0, 8);
}

/**
 * Build a direct URL (relative or absolute when `origin` is provided) for a unified entry view.
 * @param {"home"|"rooms"|"team"|"preview"|"mobile"} view
 * @param {{ origin?: string; workspaceDir?: string }} [opts]
 */
export function resolveUnifiedEntryUrl(view, opts = {}) {
  const cleanView = String(view || "home").trim().toLowerCase();
  const base = normalizeOrigin(opts.origin);
  const ws = typeof opts.workspaceDir === "string" ? opts.workspaceDir.trim() : "";
  const wsQuery = ws ? `workspaceDir=${encodeURIComponent(ws)}` : "";

  if (cleanView === "rooms") {
    return `${base}/rooms${wsQuery ? `?${wsQuery}` : ""}`;
  }
  if (cleanView === "team") {
    return `${base}/team${wsQuery ? `?${wsQuery}` : ""}`;
  }
  if (cleanView === "preview") {
    const qs = wsQuery ? `?viewTab=preview&${wsQuery}` : "?viewTab=preview";
    return `${base}/index.html${qs}#preview`;
  }
  if (cleanView === "mobile") {
    const qs = wsQuery ? `?viewTab=connect&${wsQuery}` : "?viewTab=connect";
    return `${base}/index.html${qs}#mobile`;
  }
  return `${base}/${wsQuery ? `?${wsQuery}` : ""}`;
}

/**
 * Resolve concrete hrefs and metadata for all unified navigation entries.
 * @param {{ origin?: string; workspaceDir?: string; embedded?: boolean }} [opts]
 */
export function buildUnifiedNavLinks(opts = {}) {
  const origin = normalizeOrigin(opts.origin);
  const workspaceDir = typeof opts.workspaceDir === "string" ? opts.workspaceDir.trim() : "";
  const embedded = Boolean(opts.embedded);

  return UNIFIED_NAV_LINKS.map((item) => {
    const href = resolveUnifiedEntryUrl(item.id, { origin, workspaceDir });
    const disabled = Boolean(item.requiresWorkspace && !workspaceDir);
    return {
      ...item,
      href,
      disabled,
      openInNewTab: item.kind === "route" && !embedded,
      ...(item.kind === "modal" ? { modalId: item.target } : {}),
    };
  });
}

/**
 * Render semantic, zero-dependency topbar navigation HTML ready to mount in `standalone-ui.mjs`.
 * @param {{ origin?: string; workspaceDir?: string; embedded?: boolean; activeId?: string }} [opts]
 */
export function renderUnifiedNavHtml(opts = {}) {
  const activeId = typeof opts.activeId === "string" ? opts.activeId.trim().toLowerCase() : "";
  const links = buildUnifiedNavLinks(opts);
  const itemsHtml = links
    .map((item) => {
      const isActive = item.id === activeId;
      const cls = `unified-nav-link${isActive ? " is-active" : ""}${item.disabled ? " is-disabled" : ""}`;
      if (item.kind === "modal") {
        return `<button type="button" class="${cls}" data-unified-nav="${escapeHtml(item.id)}" data-open-modal="${escapeHtml(item.target)}" title="${escapeHtml(item.description)}">${escapeHtml(item.label)}</button>`;
      }
      if (item.kind === "view") {
        return `<button type="button" class="${cls}" data-unified-nav="${escapeHtml(item.id)}" data-jump-view="${escapeHtml(item.target)}" title="${escapeHtml(item.description)}">${escapeHtml(item.label)}</button>`;
      }
      const targetAttr = item.openInNewTab ? ` target="_blank" rel="noopener noreferrer"` : "";
      const disabledAttr = item.disabled ? ` aria-disabled="true"` : "";
      return `<a class="${cls}" data-unified-nav="${escapeHtml(item.id)}" href="${escapeHtml(item.href)}"${targetAttr}${disabledAttr} title="${escapeHtml(item.description)}">${escapeHtml(item.label)}</a>`;
    })
    .join("");
  return `<nav class="unified-topbar-nav" id="unifiedTopbarNav" aria-label="统一工作台直达入口">${itemsHtml}</nav>`;
}

/**
 * Mount same-origin read-only live UI routes onto the daemon's `webServer`.
 *
 * Wiring into `daemon/server.mjs`:
 * ```js
 * const liveShell = mountLiveShellRoutes(webServer, {
 *   version,
 *   apiPrefix: API_PREFIX,
 *   checkAccess: checkLocalDaemonAccess,
 *   getBuildId: () => computeLiveUiBuildId(),
 *   getPort: () => actualPort,
 *   getOrigin: () => origin,
 *   getActiveWorkspaceDir: () => pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
 *   resolveWorkspaceDir: (ws) => resolveWorkspaceEntrySync({ workspaceDir: ws }).workspaceDir,
 *   sendJson,
 * });
 * daemonDisposers.push(() => liveShell.dispose());
 * ```
 */
export function mountLiveShellRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountLiveShellRoutes requires webServer.register()");
  }

  const checkAccess = typeof opts.checkAccess === "function"
    ? opts.checkAccess
    : () => ({ ok: true, status: 200, error: "" });
  const sendJson = typeof opts.sendJson === "function" ? opts.sendJson : defaultSendJson;
  const renderHtml = typeof opts.renderHtml === "function" ? opts.renderHtml : renderStandaloneHtml;
  const renderHtmlAsync = typeof opts.renderHtmlAsync === "function" ? opts.renderHtmlAsync : null;
  const getBuildId = typeof opts.getBuildId === "function"
    ? opts.getBuildId
    : () => computeLiveUiBuildId();
  const getVersion = typeof opts.getVersion === "function"
    ? opts.getVersion
    : () => String(opts.version || "0.7.0");
  const getApiPrefix = typeof opts.getApiPrefix === "function"
    ? opts.getApiPrefix
    : () => String(opts.apiPrefix || "/api/workbench-v2");
  const getPort = typeof opts.getPort === "function"
    ? opts.getPort
    : () => (Number.isInteger(opts.port) ? opts.port : 0);
  const getOrigin = typeof opts.getOrigin === "function"
    ? opts.getOrigin
    : () => normalizeOrigin(opts.origin || "");
  const getActiveWorkspaceDir = typeof opts.getActiveWorkspaceDir === "function"
    ? opts.getActiveWorkspaceDir
    : () => String(opts.workspaceDir || "");
  const resolveWorkspaceDir = typeof opts.resolveWorkspaceDir === "function"
    ? opts.resolveWorkspaceDir
    : (ws) => String(ws || "").trim();

  function resolveWorkspaceSafely(rawWs) {
    const fallback = String(getActiveWorkspaceDir() || "").trim();
    const clean = typeof rawWs === "string" ? rawWs.trim() : "";
    if (!clean) return fallback;
    try {
      const resolved = resolveWorkspaceDir(clean);
      return typeof resolved === "string" && resolved.trim() ? resolved.trim() : fallback;
    } catch {
      return fallback;
    }
  }

  function prepareShellRenderParams(params = {}) {
    const rawHost = typeof params.host === "string" ? params.host.trim() : "";
    if (rawHost && !VALID_HOST_RE.test(rawHost)) {
      const err = new Error(`无效的宿主标识 host：${rawHost}`);
      err.status = 400;
      throw err;
    }
    const hostLower = rawHost.toLowerCase();
    const embeddedHost = NON_EMBEDDED_HOSTS.has(hostLower) ? "" : hostLower;
    const workspaceDir = resolveWorkspaceSafely(params.workspaceDir);
    const buildId = String(getBuildId() || "").trim() || computeLiveUiBuildId();
    const version = String(getVersion() || "0.7.0").trim() || "0.7.0";
    const apiPrefix = String(getApiPrefix() || "/api/workbench-v2").trim() || "/api/workbench-v2";
    const port = Number(getPort()) || 0;
    const theme = params.theme === "dark" || params.theme === "light" ? params.theme : "";
    return {
      embeddedHost,
      workspaceDir,
      buildId,
      theme,
      renderMeta: {
        version,
        buildId,
        apiPrefix,
        workspaceDir,
        port,
        ...(embeddedHost ? { embeddedHost } : {}),
        bridgeScriptHtml: LIVE_SHELL_BRIDGE_ANCHOR,
      },
    };
  }

  function finalizeRenderedHtml(rawHtml, prepared) {
    let html = String(rawHtml);
    if (prepared.theme) {
      html = html.replace(/(<html\b[^>]*\bdata-theme=")(?:light|dark)(")/i, `$1${prepared.theme}$2`);
    }
    return {
      html,
      buildId: prepared.buildId,
      host: prepared.embeddedHost || "standalone",
      workspaceDir: prepared.workspaceDir,
      bridgeAnchor: LIVE_SHELL_BRIDGE_ANCHOR,
    };
  }

  function renderShellHtml(params = {}) {
    const prepared = prepareShellRenderParams(params);
    return finalizeRenderedHtml(renderHtml(prepared.renderMeta), prepared);
  }

  async function renderShellHtmlAsync(params = {}) {
    const prepared = prepareShellRenderParams(params);
    const rawHtml = renderHtmlAsync
      ? await renderHtmlAsync(prepared.renderMeta)
      : await renderHtml(prepared.renderMeta);
    return finalizeRenderedHtml(rawHtml, prepared);
  }

  const disposers = [];

  disposers.push(
    webServer.register({
      kind: "exact",
      path: LIVE_SHELL_ROUTE_PATH,
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate?.ok) {
          sendJson(res, gate?.status || 403, { ok: false, error: gate?.error || "拒绝访问" });
          return;
        }
        const method = String(req?.method || "GET").toUpperCase();
        if (method !== "GET" && method !== "HEAD") {
          res.setHeader?.("allow", "GET, HEAD");
          sendJson(res, 405, { ok: false, error: `实时薄壳页面接口仅支持只读 GET/HEAD，不支持 ${method}` });
          return;
        }

        const parsedUrl = new URL(req?.url || LIVE_SHELL_ROUTE_PATH, "http://127.0.0.1");
        const host = parsedUrl.searchParams.get("host") || "";
        const workspaceDir = parsedUrl.searchParams.get("workspaceDir") || "";
        const theme = (parsedUrl.searchParams.get("theme") || "").trim().toLowerCase();

        let rendered;
        try {
          rendered = await renderShellHtmlAsync({ host, workspaceDir, theme });
        } catch (err) {
          const status = typeof err?.status === "number" ? err.status : 500;
          sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
          return;
        }

        if (res.writableEnded) return;
        res.statusCode = 200;
        res.setHeader?.("content-type", "text/html; charset=utf-8");
        res.setHeader?.("cache-control", "no-store");
        res.setHeader?.("referrer-policy", "no-referrer");
        res.setHeader?.("x-exoskeleton-ui-build", rendered.buildId);
        res.setHeader?.("x-exoskeleton-ui-host", rendered.host);
        res.setHeader?.("x-exoskeleton-bridge-anchor", rendered.bridgeAnchor);
        res.end?.(method === "HEAD" ? undefined : rendered.html);
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: LIVE_SHELL_NAV_ROUTE_PATH,
      auth: "anonymous",
      handler: (req, res) => {
        const gate = checkAccess(req);
        if (!gate?.ok) {
          sendJson(res, gate?.status || 403, { ok: false, error: gate?.error || "拒绝访问" });
          return;
        }
        const method = String(req?.method || "GET").toUpperCase();
        if (method !== "GET" && method !== "HEAD") {
          res.setHeader?.("allow", "GET, HEAD");
          sendJson(res, 405, { ok: false, error: `导航元数据接口仅支持 GET/HEAD，不支持 ${method}` });
          return;
        }
        const parsedUrl = new URL(req?.url || LIVE_SHELL_NAV_ROUTE_PATH, "http://127.0.0.1");
        const rawHost = (parsedUrl.searchParams.get("host") || "").trim().toLowerCase();
        const embedded = Boolean(rawHost && !NON_EMBEDDED_HOSTS.has(rawHost));
        const workspaceDir = resolveWorkspaceSafely(parsedUrl.searchParams.get("workspaceDir") || "");
        const links = buildUnifiedNavLinks({
          origin: getOrigin(),
          workspaceDir,
          embedded,
        });
        if (method === "HEAD") {
          res.statusCode = 200;
          res.setHeader?.("content-type", "application/json; charset=utf-8");
          res.setHeader?.("cache-control", "no-store");
          res.end?.();
          return;
        }
        sendJson(res, 200, {
          ok: true,
          buildId: String(getBuildId() || "").trim() || computeLiveUiBuildId(),
          workspaceDir,
          embedded,
          links,
        });
      },
    }),
  );

  return {
    routePath: LIVE_SHELL_ROUTE_PATH,
    navRoutePath: LIVE_SHELL_NAV_ROUTE_PATH,
    getBuildId,
    renderShellHtml,
    buildNavLinks: (extra = {}) => buildUnifiedNavLinks({
      origin: getOrigin(),
      workspaceDir: resolveWorkspaceSafely(extra.workspaceDir),
      embedded: Boolean(extra.embedded),
    }),
    dispose() {
      for (const dispose of disposers.splice(0)) {
        try { dispose?.(); } catch { /* ignore */ }
      }
    },
  };
}
