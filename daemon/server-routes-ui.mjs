/**
 * Core UI, health, vendor asset, team progress & project-room routes
 * extracted from `daemon/server.mjs` (`daemon/server-routes-ui.mjs`).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, watch, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { COCKPIT_CLIENT_FILES } from "./cockpit-script.mjs";
import { computeFilesSignature, createHotModuleLoader, isHotReloadableDir } from "./live-hot-loader.mjs";
import { computeLiveUiBuildId, mountLiveShellRoutes } from "./live-shell-route.mjs";
import { renderCornerDecisionHtml, renderPeekHtml } from "./peek-ui.mjs";
import {
  ROOM_UPLOAD_IMAGE_EXTS,
  ROOM_UPLOAD_JSON_LIMIT_BYTES,
  ROOM_UPLOAD_MAX_BYTES,
  ROOM_UPLOAD_MIME_BY_EXT,
  ROOM_UPLOAD_TEXT_EXTS,
  SAFE_UPLOAD_FILE_RE,
  inferRoomUploadExt,
  matchesRoomImageMagic,
  storeRoomAttachmentBuffer,
} from "./project-room.mjs";
import { PROJECT_ROOM_CLIENT_FILES, renderProjectRoom } from "./project-room-page.mjs";
import { renderStandaloneHtml, UI_SOURCE_FILES } from "./standalone-ui.mjs";
import { renderTeamPage } from "./team-page.mjs";
import { renderTeamSwarmPage } from "./team-swarm-page.mjs";
import { mountUiDraftRoutes } from "./ui-draft-store.mjs";
import {
  API_PREFIX,
  VENDOR_MIME,
  checkLocalDaemonAccess,
  headerValue,
  isSameFsPath,
  readJsonBody,
  resolveVendorFile,
  sendHtml,
  sendJson,
} from "./server-helpers.mjs";

const DAEMON_DIR = dirname(fileURLToPath(import.meta.url));
const DISCUSSION_VIEW_FILES = ["thought-view.mjs","thought-view-materials.mjs","thought-view-dialogue.mjs"];
const EXTRA_WATCHED_SOURCE_FILES = Object.freeze([
  ...DISCUSSION_VIEW_FILES,
  "capability-registry.mjs",
  "team-page-client.mjs",
  "peek-attachments.mjs",
]);
const ALL_WATCHED_SOURCE_FILES = Object.freeze([
  ...UI_SOURCE_FILES,
  ...EXTRA_WATCHED_SOURCE_FILES,
]);
const WATCHED_UI_BASENAMES = new Set(
  ALL_WATCHED_SOURCE_FILES.map((rel) => String(rel).replace(/\\/g, "/").split("/").pop()),
);

function hashSourceFiles(baseDir, relFiles) {
  const h = createHash("sha256");
  for (const rel of relFiles) {
    h.update(String(rel));
    h.update("\0");
    try {
      h.update(readFileSync(join(baseDir, String(rel))));
    } catch {
      h.update("missing");
    }
    h.update("\0");
  }
  return h.digest("hex");
}

function createUiRenderers(baseDir, hotReloadEnabled) {
  const resolvedBase = resolve(baseDir || DAEMON_DIR);
  const externalSourceDir = !isSameFsPath(resolvedBase, DAEMON_DIR);
  const loaderEnabled = hotReloadEnabled || externalSourceDir;

  const hotStandaloneRenderer = createHotModuleLoader({
    baseDir: resolvedBase,
    entryRel: "standalone-ui.mjs",
    depFiles: [
      "standalone-ui.mjs",
      "cockpit-styles-tokens.mjs",
      "cockpit-styles.mjs",
      "cockpit-styles-base.mjs",
      "cockpit-styles-views.mjs",
      "cockpit-styles-live.mjs",
      "cockpit-script.mjs",
      "cockpit-script-views.mjs",
      "ui-error-humanizer.mjs",
    ],
    clientScriptFiles: COCKPIT_CLIENT_FILES,
    fallback: renderStandaloneHtml,
    enabled: loaderEnabled,
    loadInitialFromBaseDir: externalSourceDir,
    extract: (mod) => (typeof mod?.renderStandaloneHtml === "function" ? mod.renderStandaloneHtml : null),
  });
  const hotProjectRoomRenderer = createHotModuleLoader({
    baseDir: resolvedBase,
    entryRel: "project-room-page.mjs",
    depFiles: [
      "project-room-page.mjs",
      "project-room-styles.mjs",
      "ui-error-humanizer.mjs",
      ...DISCUSSION_VIEW_FILES,
      "mobile-report-panel.mjs",
      "cockpit-styles-tokens.mjs",
      ...PROJECT_ROOM_CLIENT_FILES,
    ],
    fallback: renderProjectRoom,
    enabled: loaderEnabled,
    loadInitialFromBaseDir: externalSourceDir,
    extract: (mod) => (typeof mod?.renderProjectRoom === "function" ? mod.renderProjectRoom : null),
  });
  const hotTeamRenderer = createHotModuleLoader({
    baseDir: resolvedBase,
    entryRel: "team-page.mjs",
    depFiles: ["team-page.mjs", "team-page-client.mjs", "cockpit-styles-tokens.mjs"],
    fallback: renderTeamPage,
    enabled: loaderEnabled,
    loadInitialFromBaseDir: externalSourceDir,
    extract: (mod) => (typeof mod?.renderTeamPage === "function" ? mod.renderTeamPage : null),
  });
  const hotTeamSwarmRenderer = createHotModuleLoader({
    baseDir: resolvedBase,
    entryRel: "team-swarm-page.mjs",
    depFiles: ["team-swarm-page.mjs", "ui-error-humanizer.mjs", "cockpit-styles-tokens.mjs"],
    fallback: renderTeamSwarmPage,
    enabled: loaderEnabled,
    loadInitialFromBaseDir: externalSourceDir,
    extract: (mod) => (typeof mod?.renderTeamSwarmPage === "function" ? mod.renderTeamSwarmPage : null),
  });
  const hotPeekRenderer = createHotModuleLoader({
    baseDir: resolvedBase,
    entryRel: "peek-ui.mjs",
    depFiles: ["peek-ui.mjs", "peek-attachments.mjs", "cockpit-styles-tokens.mjs"],
    fallback: { renderPeekHtml, renderCornerDecisionHtml },
    enabled: loaderEnabled,
    loadInitialFromBaseDir: externalSourceDir,
    extract: (mod) => (
      typeof mod?.renderPeekHtml === "function" && typeof mod?.renderCornerDecisionHtml === "function"
        ? { renderPeekHtml: mod.renderPeekHtml, renderCornerDecisionHtml: mod.renderCornerDecisionHtml }
        : null
    ),
  });

  return {
    hotStandaloneRenderer,
    hotProjectRoomRenderer,
    hotTeamRenderer,
    hotTeamSwarmRenderer,
    hotPeekRenderer,
  };
}

const defaultProjectRoomRenderer = createHotModuleLoader({
  baseDir: DAEMON_DIR,
  entryRel: "project-room-page.mjs",
  depFiles: [
    "project-room-page.mjs",
    "project-room-styles.mjs",
    "ui-error-humanizer.mjs",
    "thought-view.mjs",
    "mobile-report-panel.mjs",
    "cockpit-styles-tokens.mjs",
    ...PROJECT_ROOM_CLIENT_FILES,
  ],
  fallback: renderProjectRoom,
  extract: (mod) => (typeof mod?.renderProjectRoom === "function" ? mod.renderProjectRoom : null),
});

const FAVICON_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#1F6F5B"/><path d="M9 11h14v3H12.5v3.5h9v3h-9V24H23v3H9V11z" fill="#F7F7F5"/></svg>',
  "utf8",
);

const STRICT_PAGE_CSP =
  "default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

/**
 * Mount daemon-native health, standalone console UI, live thin-shell, `/team`,
 * `/peek`, `/corner-decision`, and `/vendor/*` routes.
 */
export function mountCoreUiRoutes(webServer, ctx) {
  const {
    exoHome = "",
    version,
    uiBuildId,
    startedAtMs,
    sourceDir: explicitSourceDir,
    hotReload: explicitHotReload,
    watchDebounceMs: explicitWatchDebounceMs,
    getHost,
    getPort,
    getOrigin,
    getApiBase,
    getUiUrl,
    getHotOrgans,
    getActiveWorkspaceDir,
    listWorkspaces,
    resolveWorkspaceEntrySync,
    emitDaemonEvent,
    onUiBuildIdChanged,
    refreshCapabilityRegistry,
  } = ctx;

  const sourceDir = typeof explicitSourceDir === "string" && explicitSourceDir.trim()
    ? resolve(explicitSourceDir.trim())
    : DAEMON_DIR;
  const externalSourceDir = !isSameFsPath(sourceDir, DAEMON_DIR);
  const hotReloadEnabled = typeof explicitHotReload === "boolean"
    ? explicitHotReload
    : isHotReloadableDir(sourceDir);
  const watchDebounceMs = Math.max(30, Number(explicitWatchDebounceMs) || 220);

  const {
    hotStandaloneRenderer,
    hotProjectRoomRenderer,
    hotTeamRenderer,
    hotTeamSwarmRenderer,
    hotPeekRenderer,
  } = createUiRenderers(sourceDir, hotReloadEnabled);

  const disposers = [];
  const initialExtraDigest = hotReloadEnabled
    ? hashSourceFiles(sourceDir, EXTRA_WATCHED_SOURCE_FILES)
    : "";
  let cachedLiveBuildId = (!externalSourceDir && String(uiBuildId || "").trim())
    || computeLiveUiBuildId({ sourceDir });
  let lastEmittedBuildId = cachedLiveBuildId;
  let cachedLiveSig = hotReloadEnabled
    ? computeFilesSignature(sourceDir, ALL_WATCHED_SOURCE_FILES).sig
    : "";

  const getLiveUiBuildId = () => {
    if (!hotReloadEnabled) return cachedLiveBuildId;
    const nextSig = computeFilesSignature(sourceDir, ALL_WATCHED_SOURCE_FILES).sig;
    if (nextSig !== cachedLiveSig) {
      cachedLiveSig = nextSig;
      const baseBuildId = computeLiveUiBuildId({ sourceDir });
      const extraDigest = hashSourceFiles(sourceDir, EXTRA_WATCHED_SOURCE_FILES);
      cachedLiveBuildId = extraDigest === initialExtraDigest
        ? baseBuildId
        : createHash("sha256").update(`${baseBuildId}\0${extraDigest}`).digest("hex").slice(0, 8);
    }
    return cachedLiveBuildId;
  };

  // Preserve last known good HTML per render key so transient mid-save syntax errors in
  // cockpit-client/*.js or UI templates never break or white-screen active pages.
  const lastGoodHtmlCache = new Map();
  const rememberGoodHtml = (key, html) => {
    if (typeof html === "string" && html.length > 0) {
      if (lastGoodHtmlCache.size > 32 && !lastGoodHtmlCache.has(key)) {
        const oldest = lastGoodHtmlCache.keys().next().value;
        if (oldest !== undefined) lastGoodHtmlCache.delete(oldest);
      }
      lastGoodHtmlCache.set(key, html);
    }
  };

  async function renderStandaloneHtmlSafe(meta, res = null) {
    const cacheKey = `standalone:${meta.embeddedHost || "web"}:${meta.workspaceDir || ""}`;
    const renderFn = await hotStandaloneRenderer.getLatest();
    if (!hotStandaloneRenderer.isClientHealthy()) {
      const fallbackHtml = lastGoodHtmlCache.get(cacheKey);
      if (fallbackHtml) {
        res?.setHeader?.("x-exoskeleton-hot-fallback", "1");
        return fallbackHtml;
      }
    }
    try {
      const html = String(renderFn(meta));
      if (hotStandaloneRenderer.isClientHealthy()) {
        rememberGoodHtml(cacheKey, html);
      }
      return html;
    } catch {
      const fallbackHtml = lastGoodHtmlCache.get(cacheKey);
      if (fallbackHtml) {
        res?.setHeader?.("x-exoskeleton-hot-fallback", "1");
        return fallbackHtml;
      }
      return String(renderStandaloneHtml(meta));
    }
  }

  // Watch UI & capability copy source files on disk so dev edits hot-apply without restarting the daemon.
  // Disabled automatically in packaged/production builds (`hotReloadEnabled === false`) for zero overhead.
  if (hotReloadEnabled && typeof emitDaemonEvent === "function" && process.env.EXO_DISABLE_UI_WATCH !== "1") {
    let watchTimer = null;
    const changedFiles = new Set();
    const resolveUiUpdateTargets = (files) => {
      const targets = new Set();
      if (!files.length) return ["all"];
      for (const f of files) {
        if (!f || f === "cockpit-styles-tokens.mjs") {
          targets.add("all");
        } else if (
          f === "project-room-page.mjs"
          || f === "project-room-styles.mjs"
          || f === "mobile-report-panel.mjs"
          || f === "thought-view.mjs"
          || f === "thought-view-materials.mjs"
          || f.startsWith("project-room-client/")
          || PROJECT_ROOM_CLIENT_FILES.some((rel) => rel.endsWith("/" + f))
        ) {
          targets.add("rooms");
        } else if (f === "team-swarm-page.mjs") {
          targets.add("swarm");
        } else if (f === "team-page.mjs" || f === "team-page-client.mjs") {
          targets.add("team");
        } else if (f === "peek-ui.mjs" || f === "peek-attachments.mjs") {
          targets.add("peek");
        } else {
          targets.add("cockpit");
        }
      }
      return targets.has("all") ? ["all"] : [...targets];
    };
    const resolveHotChangeKind = (files) => {
      const hasCatalog = files.includes("capability-registry.mjs");
      const hasUi = files.some((f) => f && f !== "capability-registry.mjs");
      if (hasCatalog && hasUi) return "all";
      if (hasCatalog) return "catalog";
      return "ui";
    };
    const onUiFileEvent = (_eventType, fileName) => {
      const base = fileName ? String(fileName).replace(/\\/g, "/").split("/").pop() : "";
      if (base && !WATCHED_UI_BASENAMES.has(base) && !base.endsWith(".js")) return;
      if (base) changedFiles.add(base);
      if (watchTimer) clearTimeout(watchTimer);
      watchTimer = setTimeout(async () => {
        watchTimer = null;
        const files = [...changedFiles];
        changedFiles.clear();
        const nextBuildId = getLiveUiBuildId();
        await Promise.all([
          hotStandaloneRenderer.getLatest(),
          hotProjectRoomRenderer.getLatest(),
          hotTeamRenderer.getLatest(),
          hotTeamSwarmRenderer.getLatest(),
          hotPeekRenderer.getLatest(),
          typeof refreshCapabilityRegistry === "function"
            ? Promise.resolve(refreshCapabilityRegistry()).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (nextBuildId && nextBuildId !== lastEmittedBuildId) {
          lastEmittedBuildId = nextBuildId;
          try { onUiBuildIdChanged?.(nextBuildId); } catch { /* ignore */ }
          const payload = {
            uiBuildId: nextBuildId,
            file: files[files.length - 1] || base || "",
            files,
            targets: resolveUiUpdateTargets(files),
            kind: resolveHotChangeKind(files),
            at: new Date().toISOString(),
          };
          emitDaemonEvent("ui.updated", payload);
          emitDaemonEvent("ui.hot_changed", payload);
        }
      }, watchDebounceMs);
      watchTimer.unref?.();
    };
    for (const watchDir of [sourceDir, join(sourceDir, "cockpit-client")]) {
      if (!existsSync(watchDir)) continue;
      try {
        const w = watch(watchDir, { persistent: false }, onUiFileEvent);
        w.on?.("error", () => {});
        disposers.push(() => {
          if (watchTimer) { clearTimeout(watchTimer); watchTimer = null; }
          try { w.close(); } catch { /* ignore */ }
        });
      } catch { /* ignore if watcher unavailable */ }
    }
  }

  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/health",
      auth: "anonymous",
      handler: (req, res) => {
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          pid: process.pid,
          version,
          uiBuildId: getLiveUiBuildId(),
          uptimeSec: Math.max(0, Math.round((Date.now() - startedAtMs) / 100) / 10),
          projectTeam: getHotOrgans().has("project-team") ? 1 : 0,
          host: getHost(),
          port: getPort(),
          origin: getOrigin(),
          apiBase: getApiBase(),
          uiUrl: getUiUrl(),
          standalone: true,
        });
      },
    }),
  );

  const renderUiHandler = async (req, res) => {
    if ((req.method || "GET").toUpperCase() !== "GET") {
      res.setHeader("allow", "GET");
      sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
      return;
    }
    let uiWorkspaceDir = getActiveWorkspaceDir();
    try {
      const qWs = new URL(req.url || "/", "http://127.0.0.1").searchParams.get("workspaceDir")?.trim() || "";
      if (qWs) uiWorkspaceDir = resolveWorkspaceEntrySync({ workspaceDir: qWs }).workspaceDir;
    } catch { /* keep active workspace on invalid UI query */ }
    const html = await renderStandaloneHtmlSafe({
      version,
      buildId: getLiveUiBuildId(),
      apiPrefix: API_PREFIX,
      workspaceDir: uiWorkspaceDir,
      port: getPort(),
    }, res);
    sendHtml(res, 200, html);
  };

  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/favicon.ico",
      auth: "anonymous",
      handler: (req, res) => {
        const method = (req.method || "GET").toUpperCase();
        if (method !== "GET" && method !== "HEAD") {
          res.setHeader("allow", "GET, HEAD");
          sendJson(res, 405, { ok: false, error: `Method ${method} not allowed` });
          return;
        }
        res.statusCode = 200;
        res.setHeader("content-type", "image/svg+xml; charset=utf-8");
        res.setHeader("cache-control", "public, max-age=86400");
        res.setHeader("content-length", String(FAVICON_SVG.byteLength));
        res.end(method === "HEAD" ? undefined : FAVICON_SVG);
      },
    }),
  );

  disposers.push(webServer.register({ kind: "exact", path: "/", auth: "anonymous", handler: renderUiHandler }));
  disposers.push(webServer.register({ kind: "exact", path: "/index.html", auth: "anonymous", handler: renderUiHandler }));

  const liveShell = mountLiveShellRoutes(webServer, {
    version,
    apiPrefix: API_PREFIX,
    checkAccess: checkLocalDaemonAccess,
    renderHtml: (meta) => hotStandaloneRenderer.getSync()(meta),
    renderHtmlAsync: (meta) => renderStandaloneHtmlSafe(meta),
    getBuildId: () => getLiveUiBuildId(),
    getPort,
    getOrigin,
    getActiveWorkspaceDir,
    resolveWorkspaceDir: (ws) => resolveWorkspaceEntrySync({ workspaceDir: ws }).workspaceDir,
    sendJson,
  });
  disposers.push(() => liveShell.dispose());

  const uiDrafts = mountUiDraftRoutes(webServer, {
    exoHome,
    emitEvent: emitDaemonEvent,
    checkAccess: checkLocalDaemonAccess,
  });
  disposers.push(() => uiDrafts.dispose());

  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/team",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader("allow", "GET");
          sendJson(res, 405, { ok: false, error: "进度页只允许读取。" });
          return;
        }
        const params = new URL(req.url || "/", "http://127.0.0.1").searchParams;
        const allWs = params.getAll("workspaceDir");
        const workspaces = listWorkspaces();
        let resolvedWs = "";
        if (allWs.length === 0) {
          const activeWs = getActiveWorkspaceDir();
          if (activeWs && workspaces.some((w) => isSameFsPath(w, activeWs))) {
            resolvedWs = activeWs;
          } else if (workspaces.length > 0) {
            resolvedWs = workspaces[0];
          }
        } else if (allWs.length === 1 && allWs[0] && workspaces.some((w) => isSameFsPath(w, allWs[0]))) {
          resolvedWs = allWs[0];
        }
        if (!resolvedWs) {
          sendJson(res, 404, { ok: false, error: "请从已挂载项目进入协作进度页。" });
          return;
        }
        const ids = params.getAll("ticketId");
        if (ids.length > 1 || (ids.length && !/^[\w][\w.-]{0,119}$/.test(ids[0]))) {
          sendJson(res, 400, { ok: false, error: "请只选择一张有效的工单。" });
          return;
        }
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("Content-Security-Policy", ROOM_PAGE_CSP);
        const renderTeamFn = await hotTeamRenderer.getLatest();
        const teamCacheKey = `team:${allWs.length === 0 ? resolvedWs : ""}`;
        let teamHtml;
        try {
          teamHtml = String(renderTeamFn(allWs.length === 0 ? { defaultWorkspaceDir: resolvedWs } : undefined));
          rememberGoodHtml(teamCacheKey, teamHtml);
        } catch {
          teamHtml = lastGoodHtmlCache.get(teamCacheKey) || renderTeamPage(allWs.length === 0 ? { defaultWorkspaceDir: resolvedWs } : undefined);
        }
        sendHtml(res, 200, teamHtml);
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/swarm",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader("allow", "GET");
          sendJson(res, 405, { ok: false, error: "多人协作页只允许读取。" });
          return;
        }
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("Content-Security-Policy", ROOM_PAGE_CSP);
        const renderSwarmFn = await hotTeamSwarmRenderer.getLatest();
        const swarmBuildId = getLiveUiBuildId();
        let swarmHtml;
        try {
          swarmHtml = String(renderSwarmFn({ buildId: swarmBuildId }));
          rememberGoodHtml("swarm", swarmHtml);
        } catch {
          swarmHtml = lastGoodHtmlCache.get("swarm") || renderTeamSwarmPage({ buildId: swarmBuildId });
        }
        sendHtml(res, 200, swarmHtml);
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/peek",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        const peekMod = await hotPeekRenderer.getLatest();
        let html;
        try {
          html = String(peekMod.renderPeekHtml({ version, apiPrefix: API_PREFIX }));
          rememberGoodHtml("peek", html);
        } catch {
          html = lastGoodHtmlCache.get("peek") || renderPeekHtml({ version, apiPrefix: API_PREFIX });
        }
        sendHtml(res, 200, html);
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/corner-decision",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        const peekMod = await hotPeekRenderer.getLatest();
        let html;
        try {
          html = String(peekMod.renderCornerDecisionHtml({ version, apiPrefix: API_PREFIX }));
          rememberGoodHtml("corner-decision", html);
        } catch {
          html = lastGoodHtmlCache.get("corner-decision") || renderCornerDecisionHtml({ version, apiPrefix: API_PREFIX });
        }
        sendHtml(res, 200, html);
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "prefix",
      path: "/vendor/",
      auth: "anonymous",
      handler: (req, res) => {
        const method = (req.method || "GET").toUpperCase();
        if (method !== "GET" && method !== "HEAD") {
          res.setHeader("allow", "GET, HEAD");
          sendJson(res, 405, { ok: false, error: `Method ${method} not allowed` });
          return;
        }
        const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
        const fileName = decodeURIComponent(pathname.slice("/vendor/".length));
        const fullPath = resolveVendorFile(fileName);
        if (!fullPath) {
          sendJson(res, 404, { ok: false, error: `Vendor asset not found: ${fileName}` });
          return;
        }
        const buf = readFileSync(fullPath);
        const mime = VENDOR_MIME[extname(fullPath).toLowerCase()] || "application/octet-stream";
        res.statusCode = 200;
        res.setHeader("content-type", mime);
        res.setHeader("cache-control", "public, max-age=86400");
        res.setHeader("content-length", String(buf.byteLength));
        res.end(method === "HEAD" ? undefined : buf);
      },
    }),
  );

  return {
    liveShell,
    uiDrafts,
    getLiveUiBuildId,
    hotReloadEnabled,
    hotProjectRoomRenderer,
    dispose() {
      for (const fn of disposers.splice(0)) {
        try { fn(); } catch { /* ignore */ }
      }
    },
  };
}

const ROOM_PAGE_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

function buildContentDisposition(mode, fallbackFileName, requestedName = "") {
  const cleanReq = typeof requestedName === "string"
    ? requestedName.replace(/[\x00-\x1f\x7f\\/"]/g, "_").trim().slice(0, 140)
    : "";
  const chosen = cleanReq || fallbackFileName;
  const asciiFallback = chosen.replace(/[^\x20-\x7e]/g, "_").replace(/["\\;]/g, "_") || fallbackFileName;
  const utf8Part = chosen !== asciiFallback ? `; filename*=UTF-8''${encodeURIComponent(chosen)}` : "";
  return `${mode}; filename="${asciiFallback}"${utf8Part}`;
}

/**
 * Mount `/rooms` page, `/api/exoskeleton/project-room` JSON endpoint, and
 * loopback-only room image/file attachment upload & read routes.
 */
export function mountProjectRoomRoutes(webServer, { group, exoHome = "", hotProjectRoomRenderer = defaultProjectRoomRenderer }) {
  const disposers = [];
  const uploadDir = exoHome ? join(exoHome, "room-uploads") : "";

  if (uploadDir) {
    disposers.push(
      webServer.register({
        kind: "exact",
        path: "/api/exoskeleton/project-room/upload",
        auth: "anonymous",
        async handler(req, res) {
          res.setHeader("Cache-Control", "no-store");
          const gate = checkLocalDaemonAccess(req);
          if (!gate.ok) return sendJson(res, gate.status, { ok: false, error: gate.error });
          if ((req.method || "GET").toUpperCase() !== "POST") {
            res.setHeader("Allow", "POST");
            return sendJson(res, 405, { ok: false, error: "上传附件请使用 POST。" });
          }
          const reqOrigin = headerValue(req, "origin");
          const site = headerValue(req, "sec-fetch-site");
          if ((reqOrigin && new URL(reqOrigin).host !== headerValue(req, "host")) || (site && !["same-origin", "none"].includes(site))) {
            return sendJson(res, 403, { ok: false, error: "请从本机群聊页上传附件。" });
          }
          let body;
          try {
            body = await readJsonBody(req, ROOM_UPLOAD_JSON_LIMIT_BYTES);
          } catch {
            return sendJson(res, 400, { ok: false, error: "无法读取附件内容（单文件上限 20MB）。" });
          }
          const rawName = typeof body?.name === "string" ? body.name.replace(/[\x00-\x1f\\/]/g, "_").trim().slice(0, 140) : "";
          const rawMime = typeof body?.mime === "string" ? body.mime.trim().toLowerCase() : "";
          const rawB64 = typeof body?.dataBase64 === "string" ? body.dataBase64.replace(/^data:[^;]+;base64,/i, "").trim() : "";
          if (!rawB64) return sendJson(res, 400, { ok: false, error: "附件内容为空。" });
          const ext = inferRoomUploadExt(rawName, rawMime);
          if (!ext || !Object.hasOwn(ROOM_UPLOAD_MIME_BY_EXT, ext)) {
            return sendJson(res, 415, { ok: false, error: "暂不支持该文件格式（支持常见图片、PDF、Markdown、TXT、JSON、代码、CDXML、Office 文档及压缩包）。" });
          }
          const buf = Buffer.from(rawB64, "base64");
          if (!buf.length || buf.length > ROOM_UPLOAD_MAX_BYTES) {
            return sendJson(res, 413, { ok: false, error: "单文件大小须在 1 字节至 20MB 之间。" });
          }
          const stored = storeRoomAttachmentBuffer({
            exoHome,
            buf,
            name: rawName || (`贴图${ext}`),
            ext,
          });
          if (!stored.ok) {
            return sendJson(res, stored.status || 500, { ok: false, error: stored.error });
          }
          return sendJson(res, 200, {
            ok: true,
            attachment: stored.attachment,
          });
        },
      }),
    );

    disposers.push(
      webServer.register({
        kind: "prefix",
        path: "/api/exoskeleton/project-room/upload/",
        auth: "anonymous",
        async handler(req, res) {
          const gate = checkLocalDaemonAccess(req);
          if (!gate.ok) return sendJson(res, gate.status, { ok: false, error: gate.error });
          if ((req.method || "GET").toUpperCase() !== "GET") {
            res.setHeader("Allow", "GET");
            return sendJson(res, 405, { ok: false, error: "只支持读取附件。" });
          }
          const parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
          const pathname = parsedUrl.pathname;
          const fileName = pathname.slice("/api/exoskeleton/project-room/upload/".length);
          if (!SAFE_UPLOAD_FILE_RE.test(fileName)) {
            return sendJson(res, 400, { ok: false, error: "附件名称无效。" });
          }
          const ext = extname(fileName).toLowerCase();
          if (!Object.hasOwn(ROOM_UPLOAD_MIME_BY_EXT, ext)) {
            return sendJson(res, 404, { ok: false, error: "附件不存在。" });
          }
          const targetPath = join(uploadDir, fileName);
          if (!existsSync(targetPath)) return sendJson(res, 404, { ok: false, error: "附件不存在。" });
          try {
            const buf = readFileSync(targetPath);
            const wantDownload = parsedUrl.searchParams.get("download") === "1";
            const requestedName = parsedUrl.searchParams.get("name") || "";
            let contentType = ROOM_UPLOAD_MIME_BY_EXT[ext] || "application/octet-stream";
            let canInline = false;
            if (ROOM_UPLOAD_IMAGE_EXTS.has(ext)) {
              if (matchesRoomImageMagic(buf, ext)) {
                canInline = !wantDownload;
              } else {
                contentType = "application/octet-stream";
                canInline = false;
              }
            } else if (ext === ".pdf") {
              contentType = "application/pdf";
              canInline = !wantDownload;
            } else if (ROOM_UPLOAD_TEXT_EXTS.has(ext)) {
              contentType = "text/plain; charset=utf-8";
              canInline = !wantDownload;
            } else {
              canInline = false;
            }
            res.statusCode = 200;
            res.setHeader("Content-Type", contentType);
            res.setHeader("Content-Length", String(buf.length));
            res.setHeader("Cache-Control", "private, max-age=3600");
            res.setHeader("X-Content-Type-Options", "nosniff");
            res.setHeader(
              "Content-Disposition",
              buildContentDisposition(canInline ? "inline" : "attachment", fileName, requestedName),
            );
            res.end(buf);
          } catch {
            return sendJson(res, 500, { ok: false, error: "读取附件失败。" });
          }
        },
      }),
    );
  }

  let lastGoodRoomHtml = "";
  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/rooms",
      auth: "anonymous",
      async handler(req, res) {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) return sendJson(res, gate.status, { ok: false, error: gate.error });
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader("Allow", "GET");
          return sendJson(res, 405, { ok: false, error: "群聊页只允许读取。" });
        }
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("Content-Security-Policy", ROOM_PAGE_CSP);
        const renderRoomFn = await hotProjectRoomRenderer.getLatest();
        let html;
        try {
          html = String(renderRoomFn());
          lastGoodRoomHtml = html;
        } catch {
          html = lastGoodRoomHtml || renderProjectRoom();
        }
        return sendHtml(res, 200, html);
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/project-room",
      auth: "anonymous",
      async handler(req, res) {
        res.setHeader("Cache-Control", "no-store");
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) return sendJson(res, gate.status, { ok: false, error: gate.error });
        if (req.method !== "POST") {
          res.setHeader("Allow", "POST");
          return sendJson(res, 405, { ok: false, error: "请通过群聊入口访问。" });
        }
        if (!/^application\/json(?:\s*;|$)/i.test(headerValue(req, "content-type") || "")) {
          return sendJson(res, 415, { ok: false, error: "群聊只接受 JSON 请求。" });
        }
        const reqOrigin = headerValue(req, "origin");
        const site = headerValue(req, "sec-fetch-site");
        if ((reqOrigin && new URL(reqOrigin).host !== headerValue(req, "host")) || (site && !["same-origin", "none"].includes(site))) {
          return sendJson(res, 403, { ok: false, error: "请从本机群聊页访问。" });
        }
        let input;
        try {
          input = await readJsonBody(req);
        } catch {
          return sendJson(res, 400, { ok: false, error: "无法读取群聊请求。" });
        }
        if ((reqOrigin || site) && (input?.actor !== undefined || input?.sessionId !== undefined)) {
          return sendJson(res, 403, { ok: false, error: "会话身份仅限原宿主命令行使用。" });
        }
        try {
          const result = await group.run(input);
          return sendJson(res, result.ok ? 200 : (result.status || 400), result);
        } catch {
          return sendJson(res, 503, { ok: false, error: "无法确认群聊结果，请先回读原群记录。" });
        }
      },
    }),
  );

  return {
    dispose() {
      for (const fn of disposers.splice(0)) {
        try { fn(); } catch { /* ignore */ }
      }
    },
  };
}
