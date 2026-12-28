/**
 * Core UI, health, vendor asset, team progress & project-room routes
 * extracted from `daemon/server.mjs` (`daemon/server-routes-ui.mjs`).
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { computeLiveUiBuildId, mountLiveShellRoutes } from "./live-shell-route.mjs";
import { renderCornerDecisionHtml, renderPeekHtml } from "./peek-ui.mjs";
import { renderProjectRoom } from "./project-room-page.mjs";
import { renderStandaloneHtml, UI_SOURCE_FILES } from "./standalone-ui.mjs";
import { renderTeamPage } from "./team-page.mjs";
import { renderTeamSwarmPage } from "./team-swarm-page.mjs";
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
const WATCHED_UI_BASENAMES = new Set(
  UI_SOURCE_FILES.map((rel) => String(rel).replace(/\\/g, "/").split("/").pop()),
);

function mtimeSignature(relFiles) {
  let sig = "";
  for (const rel of relFiles) {
    try {
      sig += `${rel}:${Math.trunc(statSync(join(DAEMON_DIR, rel)).mtimeMs)}|`;
    } catch {
      sig += `${rel}:0|`;
    }
  }
  return sig;
}

function createHotModuleRenderer(entryRel, exportName, fallbackFn, depFiles = [entryRel]) {
  const fullPath = join(DAEMON_DIR, entryRel);
  let lastSig = mtimeSignature(depFiles);
  let currentFn = fallbackFn;
  let pendingLoad = null;

  async function refreshIfNeeded() {
    const nextSig = mtimeSignature(depFiles);
    if (nextSig === lastSig) return currentFn;
    if (pendingLoad) return pendingLoad;
    pendingLoad = (async () => {
      try {
        const modUrl = `${pathToFileURL(fullPath).href}?v=${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const mod = await import(modUrl);
        if (typeof mod?.[exportName] === "function") {
          currentFn = mod[exportName];
          lastSig = nextSig;
        }
      } catch {
        // Keep last known good renderer on transient mid-save syntax error.
      } finally {
        pendingLoad = null;
      }
      return currentFn;
    })();
    return pendingLoad;
  }

  return {
    getSync: () => currentFn,
    getLatest: refreshIfNeeded,
  };
}

const hotStandaloneRenderer = createHotModuleRenderer(
  "standalone-ui.mjs",
  "renderStandaloneHtml",
  renderStandaloneHtml,
  ["standalone-ui.mjs", "cockpit-styles-tokens.mjs", "cockpit-styles.mjs", "cockpit-script.mjs", "cockpit-script-views.mjs"],
);
const hotProjectRoomRenderer = createHotModuleRenderer(
  "project-room-page.mjs",
  "renderProjectRoom",
  renderProjectRoom,
  ["project-room-page.mjs", "mobile-report-panel.mjs", "cockpit-styles-tokens.mjs"],
);
const hotTeamRenderer = createHotModuleRenderer(
  "team-page.mjs",
  "renderTeamPage",
  renderTeamPage,
  ["team-page.mjs"],
);
const hotTeamSwarmRenderer = createHotModuleRenderer(
  "team-swarm-page.mjs",
  "renderTeamSwarmPage",
  renderTeamSwarmPage,
  ["team-swarm-page.mjs", "cockpit-styles-tokens.mjs"],
);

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
    version,
    uiBuildId,
    startedAtMs,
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
  } = ctx;

  const disposers = [];
  let cachedLiveBuildId = String(uiBuildId || "").trim() || computeLiveUiBuildId();
  let cachedLiveSig = mtimeSignature(UI_SOURCE_FILES);
  const getLiveUiBuildId = () => {
    const nextSig = mtimeSignature(UI_SOURCE_FILES);
    if (nextSig !== cachedLiveSig) {
      cachedLiveSig = nextSig;
      cachedLiveBuildId = computeLiveUiBuildId();
    }
    return cachedLiveBuildId;
  };

  // Watch UI source files on disk so frontend edits hot-apply without restarting the daemon.
  if (typeof emitDaemonEvent === "function" && process.env.EXO_DISABLE_UI_WATCH !== "1") {
    let watchTimer = null;
    const changedFiles = new Set();
    const resolveUiUpdateTargets = (files) => {
      const targets = new Set();
      if (!files.length) return ["all"];
      for (const f of files) {
        if (!f || f === "cockpit-styles-tokens.mjs") {
          targets.add("all");
        } else if (f === "project-room-page.mjs" || f === "mobile-report-panel.mjs") {
          targets.add("rooms");
        } else if (f === "team-swarm-page.mjs") {
          targets.add("swarm");
        } else if (f === "team-page.mjs") {
          targets.add("team");
        } else if (f === "peek-ui.mjs") {
          targets.add("peek");
        } else {
          targets.add("cockpit");
        }
      }
      return targets.has("all") ? ["all"] : [...targets];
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
        const prevBuildId = cachedLiveBuildId;
        const nextBuildId = getLiveUiBuildId();
        await Promise.all([
          hotStandaloneRenderer.getLatest(),
          hotProjectRoomRenderer.getLatest(),
          hotTeamRenderer.getLatest(),
          hotTeamSwarmRenderer.getLatest(),
        ]);
        if (nextBuildId && nextBuildId !== prevBuildId) {
          emitDaemonEvent("ui.updated", {
            uiBuildId: nextBuildId,
            file: files[files.length - 1] || base || "",
            files,
            targets: resolveUiUpdateTargets(files),
            at: new Date().toISOString(),
          });
        }
      }, 220);
      watchTimer.unref?.();
    };
    for (const watchDir of [DAEMON_DIR, join(DAEMON_DIR, "cockpit-client")]) {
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
    const renderFn = await hotStandaloneRenderer.getLatest();
    const html = renderFn({
      version,
      buildId: getLiveUiBuildId(),
      apiPrefix: API_PREFIX,
      workspaceDir: uiWorkspaceDir,
      port: getPort(),
    });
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
    getBuildId: () => getLiveUiBuildId(),
    getPort,
    getOrigin,
    getActiveWorkspaceDir,
    resolveWorkspaceDir: (ws) => resolveWorkspaceEntrySync({ workspaceDir: ws }).workspaceDir,
    sendJson,
  });
  disposers.push(() => liveShell.dispose());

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
        sendHtml(res, 200, renderTeamFn(allWs.length === 0 ? { defaultWorkspaceDir: resolvedWs } : undefined));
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
        sendHtml(res, 200, renderSwarmFn());
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/peek",
      auth: "anonymous",
      handler: (req, res) => {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        sendHtml(res, 200, renderPeekHtml({ version, apiPrefix: API_PREFIX }));
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/corner-decision",
      auth: "anonymous",
      handler: (req, res) => {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        sendHtml(res, 200, renderCornerDecisionHtml({ version, apiPrefix: API_PREFIX }));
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
    dispose() {
      for (const fn of disposers.splice(0)) {
        try { fn(); } catch { /* ignore */ }
      }
    },
  };
}

const ROOM_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
const ROOM_PAGE_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
const ROOM_UPLOAD_MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".cdxml": "application/xml; charset=utf-8",
  ".cdx": "application/octet-stream",
};
const ROOM_UPLOAD_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
function matchesImageMagic(buf, ext) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  if (ext === ".png") return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  if (ext === ".jpg" || ext === ".jpeg") return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === ".gif") return buf.length >= 6 && (buf.subarray(0, 6).toString("ascii") === "GIF87a" || buf.subarray(0, 6).toString("ascii") === "GIF89a");
  if (ext === ".webp") return buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP";
  return false;
}
const SAFE_UPLOAD_FILE_RE = /^[a-z0-9_-]{8,64}\.[a-z0-9]{1,8}$/i;

/**
 * Mount `/rooms` page, `/api/exoskeleton/project-room` JSON endpoint, and
 * loopback-only room image/file attachment upload & read routes.
 */
export function mountProjectRoomRoutes(webServer, { group, exoHome = "" }) {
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
            body = await readJsonBody(req, 15 * 1024 * 1024);
          } catch {
            return sendJson(res, 400, { ok: false, error: "无法读取附件内容（单文件上限 10MB）。" });
          }
          const rawName = typeof body?.name === "string" ? body.name.replace(/[\x00-\x1f\\/]/g, "_").trim().slice(0, 140) : "";
          const rawMime = typeof body?.mime === "string" ? body.mime.trim().toLowerCase() : "";
          const rawB64 = typeof body?.dataBase64 === "string" ? body.dataBase64.replace(/^data:[^;]+;base64,/i, "").trim() : "";
          if (!rawB64) return sendJson(res, 400, { ok: false, error: "附件内容为空。" });
          let ext = extname(rawName).toLowerCase();
          if (!ext || !ROOM_UPLOAD_MIME_BY_EXT[ext]) {
            if (rawMime.includes("png")) ext = ".png";
            else if (rawMime.includes("jpeg") || rawMime.includes("jpg")) ext = ".jpg";
            else if (rawMime.includes("webp")) ext = ".webp";
            else if (rawMime.includes("gif")) ext = ".gif";
            else if (rawMime.includes("pdf")) ext = ".pdf";
            else if (rawMime.includes("json")) ext = ".json";
            else if (rawMime.includes("markdown")) ext = ".md";
            else if (rawMime.includes("text/plain")) ext = ".txt";
          }
          if (!ext || !ROOM_UPLOAD_MIME_BY_EXT[ext]) {
            return sendJson(res, 415, { ok: false, error: "暂不支持该文件格式（支持 png/jpg/webp/gif/pdf/md/txt/json/csv/cdxml/cdx）。" });
          }
          const buf = Buffer.from(rawB64, "base64");
          if (!buf.length || buf.length > ROOM_UPLOAD_MAX_BYTES) {
            return sendJson(res, 413, { ok: false, error: "单文件大小须在 1 字节至 10MB 之间。" });
          }
          const contentSha = createHash("sha256").update(buf).digest("hex");
          const id = `att-${contentSha.slice(0, 16)}`;
          const safeFile = `sha-${contentSha.slice(0, 24)}${ext}`;
          const filePath = join(uploadDir, safeFile);
          try {
            mkdirSync(uploadDir, { recursive: true, mode: 0o700 });
            if (!existsSync(filePath)) {
              try {
                writeFileSync(filePath, buf, { flag: "wx", mode: 0o600 });
              } catch (e) {
                if (e?.code !== "EEXIST") throw e;
              }
            }
          } catch {
            return sendJson(res, 500, { ok: false, error: "保存附件失败，请检查本机磁盘权限。" });
          }
          const displayName = rawName || (`贴图${ext}`);
          const realImage = ROOM_UPLOAD_IMAGE_EXTS.has(ext) && matchesImageMagic(buf, ext);
          const kind = realImage ? "image" : "file";
          return sendJson(res, 200, {
            ok: true,
            attachment: {
              id,
              sha256: contentSha,
              name: displayName,
              kind,
              mime: realImage ? ROOM_UPLOAD_MIME_BY_EXT[ext] : "application/octet-stream",
              size: buf.length,
              path: filePath,
              url: `/api/exoskeleton/project-room/upload/${safeFile}`,
            },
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
          const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
          const fileName = pathname.slice("/api/exoskeleton/project-room/upload/".length);
          if (!SAFE_UPLOAD_FILE_RE.test(fileName)) {
            return sendJson(res, 400, { ok: false, error: "附件名称无效。" });
          }
          const ext = extname(fileName).toLowerCase();
          const mime = ROOM_UPLOAD_MIME_BY_EXT[ext];
          if (!mime) return sendJson(res, 404, { ok: false, error: "附件不存在。" });
          const targetPath = join(uploadDir, fileName);
          if (!existsSync(targetPath)) return sendJson(res, 404, { ok: false, error: "附件不存在。" });
          try {
            const buf = readFileSync(targetPath);
            res.statusCode = 200;
            res.setHeader("Content-Type", mime);
            res.setHeader("Content-Length", String(buf.length));
            res.setHeader("Cache-Control", "private, max-age=3600");
            res.setHeader("X-Content-Type-Options", "nosniff");
            if (!ROOM_UPLOAD_IMAGE_EXTS.has(ext) && ext !== ".pdf") {
              res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
            }
            res.end(buf);
          } catch {
            return sendJson(res, 500, { ok: false, error: "读取附件失败。" });
          }
        },
      }),
    );
  }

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
        return sendHtml(res, 200, renderRoomFn());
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
