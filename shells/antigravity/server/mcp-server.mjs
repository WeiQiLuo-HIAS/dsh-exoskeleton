#!/usr/bin/env node
/**
 * Antigravity L1 Thin Shell MCP Server (`shells/antigravity/server/mcp-server.mjs`).
 *
 * Pure Node ESM, zero external dependencies, strict stdio JSON-RPC 2.0 (stdout is reserved
 * exclusively for JSON-RPC frames; diagnostic messages only go to stderr).
 *
 * Responsibilities:
 *  1. Discover and reuse the single local Exoskeleton Core Daemon via `~/.exoskeleton/runtime.json`
 *     (350ms `/health` probe), or lazily spawn `daemon/server.mjs` when offline.
 *  2. Register `hostId: "antigravity"` with capabilities on connect and unregister cleanly on exit.
 *  3. Expose the SEP-1865 MCP App UI resource (`ui://exoskeleton/panel.html`) and a compact,
 *     orthogonal tool surface (`open_exoskeleton`, `exo_memory`, `exo_exec`, `exo_bus`,
 *     `exo_organ`, and app-only `exo_app_rpc`).
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(SERVER_DIR, "..");
const SERVER_NAME = "exoskeleton-shell-bridge";
const SERVER_VERSION = "0.6.1";
const PANEL_URI = "ui://exoskeleton/panel.html";
const PANEL_MIME = "text/html;profile=mcp-app";
const HOST_ID = "antigravity";
const HOST_NAME = "Antigravity";
const HOST_CAPABILITIES = [
  "ui.embedPane",
  "ui.globalApp",
  "mcp.tools",
  "session.sendMessage",
];
const HEALTH_TIMEOUT_MS = 350;
const START_TIMEOUT_MS = 8000;
const MAX_APP_HTML_BYTES = 10 * 1024 * 1024;
const DEBUG = process.env.EXOSKELETON_MCP_DEBUG === "1";

function logDebug(msg) {
  if (DEBUG) {
    process.stderr.write(`[exoskeleton-mcp] ${msg}\n`);
  }
}

function logError(msg) {
  process.stderr.write(`[exoskeleton-mcp] ${msg}\n`);
}

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token || !token.startsWith("--")) continue;
    const eq = token.indexOf("=");
    const key = eq >= 0 ? token.slice(2, eq) : token.slice(2);
    const val = eq >= 0 ? token.slice(eq + 1) : argv[++i];
    if (val === undefined) continue;
    if (key === "data-dir") out.dataDir = val;
    else if (key === "runtime-file") out.runtimeFile = val;
    else if (key === "home-dir") out.homeDir = val;
    else if (key === "workspace-dir") out.workspaceDir = val;
    else if (key === "repo-root") out.repoRoot = val;
  }
  return out;
}

const CLI = parseCliArgs(process.argv.slice(2));

function resolveExoHome() {
  const explicit = CLI.homeDir || process.env.EXOSKELETON_HOME?.trim();
  if (explicit) return resolve(explicit);
  return join(homedir(), ".exoskeleton");
}

function resolveRuntimeFilePath() {
  const explicit = CLI.runtimeFile || process.env.EXOSKELETON_RUNTIME_FILE?.trim();
  if (explicit) return resolve(explicit);
  return join(resolveExoHome(), "runtime.json");
}

function resolveDefaultWorkspaceDir() {
  return (
    CLI.workspaceDir ||
    process.env.EXOSKELETON_WORKSPACE?.trim() ||
    ""
  );
}

function resolveAppHtmlPath() {
  const override = process.env.EXOSKELETON_APP_HTML?.trim();
  if (override) return resolve(override);
  return join(PLUGIN_ROOT, "ui", "app.html");
}

function readRuntimeFile(runtimeFilePath) {
  if (!existsSync(runtimeFilePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(runtimeFilePath, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const rawOrigin = typeof raw.origin === "string" ? raw.origin.trim().replace(/\/+$/, "") : "";
    const rawApiBase = typeof raw.apiBase === "string" ? raw.apiBase.trim().replace(/\/+$/, "") : "";
    let origin = rawOrigin;
    if (!origin && rawApiBase) {
      try { origin = new URL(rawApiBase).origin; } catch { origin = ""; }
    }
    if (!origin) return null;
    const apiBase = rawApiBase || `${origin}/api/workbench-v2`;
    const uiUrl = typeof raw.uiUrl === "string" && raw.uiUrl.trim() ? raw.uiUrl.trim() : `${origin}/`;
    return { ...raw, origin, apiBase, uiUrl, runtimeFilePath };
  } catch {
    return null;
  }
}

function httpRequestJson(targetUrl, opts = {}) {
  const method = (opts.method || "GET").toUpperCase();
  const timeoutMs = typeof opts.timeoutMs === "number" && opts.timeoutMs > 0 ? opts.timeoutMs : 15000;
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return Promise.reject(new Error(`无效的本地中枢地址：${targetUrl}`));
  }
  if (parsed.protocol !== "http:") {
    return Promise.reject(new Error(`仅支持本机 http 回环访问：${targetUrl}`));
  }

  const bodyStr = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  const headers = {
    accept: "application/json",
    "x-workbench-client": "1",
    ...(bodyStr !== undefined ? { "content-type": "application/json; charset=utf-8", "content-length": String(Buffer.byteLength(bodyStr, "utf8")) } : {}),
    ...(opts.headers || {}),
  };

  return new Promise((resolveReq, rejectReq) => {
    let settled = false;
    const done = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) rejectReq(err);
      else resolveReq(val);
    };

    const req = http.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 80,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers,
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          raw += chunk;
          if (raw.length > 16 * 1024 * 1024) {
            req.destroy();
            done(new Error("中枢返回数据过大（超过 16 MiB）"));
          }
        });
        res.on("end", () => {
          let data = {};
          if (raw.trim()) {
            try {
              data = JSON.parse(raw);
            } catch {
              data = { rawText: raw };
            }
          }
          const status = res.statusCode || 0;
          if (status < 200 || status >= 300) {
            const msg =
              (data && typeof data === "object" && (data.error || data.message)) ||
              `HTTP ${status} (${parsed.pathname})`;
            const err = new Error(String(msg));
            err.status = status;
            err.data = data;
            done(err);
            return;
          }
          done(null, data);
        });
      },
    );

    const timer = setTimeout(() => {
      req.destroy();
      const err = new Error(`请求本地外骨骼中枢超时（${timeoutMs}ms）`);
      err.code = "ETIMEDOUT";
      done(err);
    }, timeoutMs);
    timer.unref?.();

    req.on("error", (err) => done(err));
    if (bodyStr !== undefined) req.write(bodyStr);
    req.end();
  });
}

async function probeHealth(origin, timeoutMs = HEALTH_TIMEOUT_MS) {
  if (!origin) return null;
  try {
    const res = await httpRequestJson(`${origin.replace(/\/+$/, "")}/health`, {
      method: "GET",
      timeoutMs,
    });
    return res && res.ok === true ? res : null;
  } catch {
    return null;
  }
}

function findDaemonLocator() {
  const explicitScript = process.env.EXOSKELETON_DAEMON_SCRIPT?.trim();
  if (explicitScript && existsSync(explicitScript)) {
    const daemonDir = dirname(resolve(explicitScript));
    const ensureScript = join(daemonDir, "ensure-daemon.mjs");
    return {
      serverScript: resolve(explicitScript),
      ensureScript: existsSync(ensureScript) ? ensureScript : "",
    };
  }

  const candidateRoots = [];
  const pushRoot = (p) => {
    if (typeof p === "string" && p.trim()) candidateRoots.push(resolve(p.trim()));
  };
  pushRoot(CLI.repoRoot);
  pushRoot(process.env.EXOSKELETON_REPO_ROOT);
  // Running inside `<repo>/shells/antigravity`
  pushRoot(resolve(PLUGIN_ROOT, "..", ".."));
  // Installed inside `~/.gemini/config/plugins/exoskeleton-shell`
  pushRoot(resolve(PLUGIN_ROOT, "..", "..", "..", "antigravity", "scratch", "dsh-workbench-v2"));
  // Standard home-relative checkout
  pushRoot(join(homedir(), ".gemini", "antigravity", "scratch", "dsh-workbench-v2"));
  // Optional pointer file inside `~/.exoskeleton/repo-root.txt`
  const pointerFile = join(resolveExoHome(), "repo-root.txt");
  if (existsSync(pointerFile)) {
    try {
      pushRoot(readFileSync(pointerFile, "utf8").trim());
    } catch { /* ignore */ }
  }

  for (const root of candidateRoots) {
    const serverScript = join(root, "daemon", "server.mjs");
    const ensureScript = join(root, "daemon", "ensure-daemon.mjs");
    if (existsSync(serverScript)) {
      return {
        serverScript,
        ensureScript: existsSync(ensureScript) ? ensureScript : "",
      };
    }
  }
  return { serverScript: "", ensureScript: "" };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function spawnFallbackDaemon(serverScript, runtimeFilePath, homeDir, workspaceDir) {
  const args = [serverScript, "--runtime-file", runtimeFilePath];
  if (homeDir) args.push("--home-dir", homeDir, "--no-legacy-endpoint");
  if (workspaceDir) args.push("--workspace-dir", workspaceDir);
  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  child.unref();
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(140);
    const info = readRuntimeFile(runtimeFilePath);
    if (info?.origin) {
      const health = await probeHealth(info.origin, HEALTH_TIMEOUT_MS);
      if (health?.ok === true) {
        return { ...info, ...health, reused: false };
      }
    }
  }
  throw new Error(`等待外骨骼独立中枢启动超时（${START_TIMEOUT_MS}ms）`);
}

// Single-instance live daemon state + registration guard.
let cachedDaemon = null;
let registeredOnOrigin = "";
let connectInFlight = null;
let shuttingDown = false;

async function ensureDaemonAndRegister(forceRefresh = false) {
  if (forceRefresh) {
    cachedDaemon = null;
    registeredOnOrigin = "";
  }
  if (cachedDaemon && registeredOnOrigin === cachedDaemon.origin) {
    const alive = await probeHealth(cachedDaemon.origin, HEALTH_TIMEOUT_MS);
    if (alive?.ok === true) {
      cachedDaemon = { ...cachedDaemon, ...alive };
      return cachedDaemon;
    }
    cachedDaemon = null;
    registeredOnOrigin = "";
  }
  if (connectInFlight) return connectInFlight;

  connectInFlight = (async () => {
    const runtimeFilePath = resolveRuntimeFilePath();
    const explicitHome = CLI.homeDir || process.env.EXOSKELETON_HOME?.trim() || "";
    const workspaceDir = resolveDefaultWorkspaceDir();

    // Fast path: probe existing runtime.json within 350ms (works even if plugin is copied standalone).
    let info = null;
    const disk = readRuntimeFile(runtimeFilePath);
    if (disk?.origin) {
      const health = await probeHealth(disk.origin, HEALTH_TIMEOUT_MS);
      if (health?.ok === true) {
        info = { ...disk, ...health, reused: true };
      }
    }

    // Cold path: start standalone daemon via ensure-daemon.mjs (or direct server.mjs fallback).
    if (!info) {
      const locator = findDaemonLocator();
      if (!locator.serverScript) {
        throw new Error(
          "当前本机外骨骼独立中枢未运行，且未能定位 daemon/server.mjs。请先启动外骨骼中枢，或通过环境变量 EXOSKELETON_REPO_ROOT 指向外骨骼仓库目录。",
        );
      }
      if (locator.ensureScript) {
        const mod = await import(pathToFileURL(locator.ensureScript).href);
        if (typeof mod?.ensureExoskeletonDaemon === "function") {
          info = await mod.ensureExoskeletonDaemon({
            runtimeFilePath,
            ...(explicitHome ? { homeDir: resolve(explicitHome), legacyEndpointPath: null } : {}),
            ...(workspaceDir ? { workspaceDir: resolve(workspaceDir) } : {}),
            serverScript: locator.serverScript,
            healthTimeoutMs: HEALTH_TIMEOUT_MS,
            startTimeoutMs: START_TIMEOUT_MS,
          });
        }
      }
      if (!info) {
        info = await spawnFallbackDaemon(
          locator.serverScript,
          runtimeFilePath,
          explicitHome ? resolve(explicitHome) : "",
          workspaceDir ? resolve(workspaceDir) : "",
        );
      }
    }

    cachedDaemon = info;

    // Register Antigravity shell capabilities with the daemon.
    if (!shuttingDown && registeredOnOrigin !== info.origin) {
      try {
        await httpRequestJson(`${info.apiBase}/shell/register`, {
          method: "POST",
          timeoutMs: 2500,
          body: {
            hostId: HOST_ID,
            hostName: HOST_NAME,
            pid: process.pid,
            capabilities: HOST_CAPABILITIES,
          },
        });
        registeredOnOrigin = info.origin;
        logDebug(`registered host=${HOST_ID} on ${info.origin}`);
      } catch (err) {
        logDebug(`shell/register warning: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return cachedDaemon;
  })().finally(() => {
    connectInFlight = null;
  });

  return connectInFlight;
}

async function unregisterShellQuietly() {
  if (!cachedDaemon?.apiBase || !registeredOnOrigin) return;
  const apiBase = cachedDaemon.apiBase;
  registeredOnOrigin = "";
  try {
    await httpRequestJson(`${apiBase}/shell/unregister`, {
      method: "POST",
      timeoutMs: 600,
      body: { hostId: HOST_ID },
    });
  } catch { /* best-effort during shutdown */ }
}

async function daemonFetch(path, opts = {}, retryOnce = true) {
  const daemon = await ensureDaemonAndRegister(false);
  const fullUrl = path.startsWith("http://")
    ? path
    : path.startsWith("/health") || path.startsWith("/api/exoskeleton/")
      ? `${daemon.origin}${path}`
      : `${daemon.apiBase}${path.startsWith("/") ? path : `/${path}`}`;
  try {
    return await httpRequestJson(fullUrl, opts);
  } catch (err) {
    const code = err && typeof err === "object" ? err.code : "";
    if (retryOnce && (code === "ECONNREFUSED" || code === "ECONNRESET" || code === "ETIMEDOUT")) {
      await ensureDaemonAndRegister(true);
      return daemonFetch(path, opts, false);
    }
    throw err;
  }
}

function isNotFoundError(err) {
  return Boolean(err && typeof err === "object" && err.status === 404);
}

async function invokeDaemonTool(name, args = {}, opts = {}) {
  const wsDir = typeof opts.workspaceDir === "string" && opts.workspaceDir.trim()
    ? opts.workspaceDir.trim()
    : resolveDefaultWorkspaceDir();
  const res = await daemonFetch("/tool", {
    method: "POST",
    timeoutMs: opts.timeoutMs || 45000,
    body: {
      name,
      args,
      actor: opts.actor || "antigravity",
      role: opts.role || "coordinator",
      ...(wsDir ? { workspaceDir: wsDir } : {}),
    },
  });
  return res?.data !== undefined ? res.data : res;
}

async function ensureMobileCompanionReady() {
  try {
    const state = await daemonFetch("/state", { method: "GET", timeoutMs: 4000 });
    const hasTool = Array.isArray(state?.tools) && state.tools.some((t) => t?.name === "wb_mobile");
    if (hasTool && state?.mobileCompanion) return { mounted: true, state };
  } catch { /* fall through to install */ }

  try {
    await daemonFetch("/remote/companion/install", {
      method: "POST",
      timeoutMs: 8000,
      body: { force: false },
    });
  } catch (err) {
    logDebug(`companion auto-install note: ${err instanceof Error ? err.message : String(err)}`);
  }
  const nextState = await daemonFetch("/state", { method: "GET", timeoutMs: 4000 }).catch(() => ({}));
  return {
    mounted: Boolean(nextState?.mobileCompanion || (Array.isArray(nextState?.tools) && nextState.tools.some((t) => t?.name === "wb_mobile"))),
    state: nextState,
  };
}

function clipText(str, maxChars = 16000) {
  const s = String(str ?? "");
  if (s.length <= maxChars) return s;
  return `${s.slice(0, maxChars)}\n...（内容过长，已截断至 ${maxChars} 字符）`;
}

function normalizePreviewUrl(origin, rawUrl) {
  const u = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!u) return "";
  if (u.startsWith("http://") || u.startsWith("https://") || u.startsWith("file://")) return u;
  if (u.startsWith("/")) return `${origin}${u}`;
  return `${origin}/${u}`;
}

function summarizePreviews(state, origin) {
  const raw = state?.previews;
  const versions = Array.isArray(raw?.versions) ? raw.versions : [];
  const activeId = typeof raw?.activeVersionId === "string" ? raw.activeVersionId : "";
  return {
    activeVersionId: activeId,
    count: versions.length,
    items: versions.slice(-12).reverse().map((v) => ({
      id: v?.id || "",
      label: v?.label || v?.filePath || v?.id || "未命名预览",
      kind: v?.kind || "web",
      status: v?.approved ? "approved" : (v?.id === activeId ? "active" : "draft"),
      approved: Boolean(v?.approved),
      filePath: v?.filePath || "",
      url: normalizePreviewUrl(origin, v?.url || (v?.id ? `/api/workbench-v2/preview/${encodeURIComponent(v.id)}/` : "")),
      createdAt: v?.createdAt || "",
    })),
  };
}

function summarizeTickets(state) {
  const snap = state?.tickets;
  if (!snap || typeof snap !== "object") {
    return { total: 0, backlog: 0, inProgress: 0, inReview: 0, done: 0, blocked: 0, items: [] };
  }
  const cols = snap.columns && typeof snap.columns === "object" ? snap.columns : {};
  const listFrom = (k) => (Array.isArray(cols[k]) ? cols[k] : []);
  const backlog = listFrom("backlog");
  const inProgress = listFrom("in_progress");
  const inReview = listFrom("in_review");
  const done = listFrom("done");
  const blocked = listFrom("blocked");
  const all = [...inProgress, ...inReview, ...blocked, ...backlog, ...done];
  return {
    total: all.length,
    backlog: backlog.length,
    inProgress: inProgress.length,
    inReview: inReview.length,
    done: done.length,
    blocked: blocked.length,
    items: all.slice(0, 8).map((t) => ({
      id: t?.id || "",
      title: t?.title || t?.goal || t?.id || "未命名任务",
      column: t?.column || "",
      roleId: t?.roleId || "",
      updatedAt: t?.updatedAt || "",
    })),
  };
}

function summarizeMobile(state, mobilePass = null) {
  const mc = state?.mobileCompanion;
  const rc = state?.remoteCommander;
  const precomputedPairCode = mobilePass?.precomputedPairCode || mc?.precomputedPairCode || "";
  const precomputedExpiresAt = mobilePass?.precomputedExpiresAt || mc?.precomputedExpiresAt || "";
  const hostName = mobilePass?.hostName || mc?.hostName || "";
  const lanUrl = mobilePass?.lanUrl || mc?.lanUrl || "";
  const remoteWebUrl = mobilePass?.remoteWebUrl || mc?.remoteWebUrl || rc?.remoteWebUrl || "";
  if (!mc || typeof mc !== "object") {
    return {
      mounted: false,
      status: "uninstalled",
      statusLabel: "待启用手机连接",
      deviceName: "",
      online: false,
      lanListening: false,
      lanPort: 0,
      candidateUrls: [],
      hostName,
      lanUrl,
      remoteWebUrl,
      knownDevices: [],
      pendingPairRequests: [],
      hasActivePairingCode: Boolean(precomputedPairCode),
      pairingCodeExpiresAt: precomputedExpiresAt,
      precomputedPairCode,
      precomputedExpiresAt,
      summary: "连接码已提前算好，打开手机 ShellMind 输入即可无线直连；首次连线后会自动同步无线地址与远程网页入口。",
      recentApps: [],
      savedRecipes: [],
    };
  }
  const link = mc.companionLinkState && typeof mc.companionLinkState === "object" ? mc.companionLinkState : {};
  const dev = mc.mobileDevice && typeof mc.mobileDevice === "object" ? mc.mobileDevice : {};
  const status = String(link.status || (dev.online ? "connected" : "unpaired"));
  const statusMap = {
    connected: "已连接在线",
    reconnecting: "重连中",
    offline: "当前离线",
    unpaired: "尚未配对",
  };
  const manifest = dev.manifest && typeof dev.manifest === "object" ? dev.manifest : {};
  const formatEntry = (x) =>
    typeof x === "string"
      ? x
      : (x && typeof x === "object" ? (x.displayName || x.name || x.title || x.appName || x.app || x.id || "") : "");
  return {
    mounted: true,
    status,
    statusLabel: statusMap[status] || status,
    online: status === "connected" || Boolean(dev.online),
    deviceName: link.deviceName || dev.deviceName || manifest.name || "",
    deviceId: link.deviceId || dev.deviceId || "",
    lanListening: Boolean(mc.lanListening),
    lanPort: Number(mc.lanPort || 0),
    candidateUrls: Array.isArray(mc.candidateUrls) ? mc.candidateUrls.slice(0, 6) : [],
    hostName,
    lanUrl,
    remoteWebUrl,
    knownDevices: Array.isArray(mc.knownDevices)
      ? mc.knownDevices.slice(0, 8).map((d) => ({
          deviceId: d?.deviceId || "",
          deviceName: d?.deviceName || d?.host || d?.deviceId || "未命名手机",
          paired: Boolean(d?.paired),
          online: Boolean(d?.online),
          lastSeenAt: d?.lastSeenAt || "",
        }))
      : [],
    pendingPairRequests: Array.isArray(mc.pendingPairRequests) ? mc.pendingPairRequests.slice(0, 6) : [],
    hasActivePairingCode: Boolean(mc.hasActivePairingCode || precomputedPairCode),
    pairingCodeExpiresAt: mc.pairingCodeExpiresAt || precomputedExpiresAt,
    precomputedPairCode,
    precomputedExpiresAt,
    summary: typeof mc.companionSummary === "string" ? mc.companionSummary : "",
    recentApps: Array.isArray(manifest.recentApps) ? manifest.recentApps.map(formatEntry).filter(Boolean).slice(0, 10) : [],
    savedRecipes: Array.isArray(manifest.savedRecipes) ? manifest.savedRecipes.map(formatEntry).filter(Boolean).slice(0, 10) : [],
    remoteEnabled: Boolean(rc?.enabled),
  };
}

function summarizeVault(state, cortexCards = null) {
  const mounts = Array.isArray(state?.vault?.mounts) ? state.vault.mounts : [];
  const cards = Array.isArray(cortexCards?.cards) ? cortexCards.cards : null;
  const activeCards = cards ? cards.filter((c) => c && !c.stale) : [];
  const pendingProposals = Array.isArray(cortexCards?.pendingProposals) ? cortexCards.pendingProposals : [];
  return {
    backend: cards ? "cortex" : "wb_vault",
    count: cards ? activeCards.length : mounts.length,
    mountCount: mounts.length,
    ...(cards ? {
      cortex: {
        total: cards.length,
        activeCount: activeCards.length,
        pendingProposalCount: pendingProposals.length,
        canonCount: Array.isArray(cortexCards.canon) ? cortexCards.canon.length : 0,
        domainCount: Array.isArray(cortexCards.domains) ? cortexCards.domains.length : 0,
        playbookCount: Array.isArray(cortexCards.playbooks) ? cortexCards.playbooks.length : 0,
        archiveCount: Array.isArray(cortexCards.archive) ? cortexCards.archive.length : 0,
        cards: activeCards.slice(0, 20).map((c) => ({
          id: c.id || c.path || "",
          path: c.path || c.id || "",
          title: c.title || c.path || "未命名记忆",
          summary: c.summary || c.text || "",
          category: c.category || "domain",
          protected: Boolean(c.protected),
          stale: Boolean(c.stale),
          updatedAt: c.updatedAt || "",
        })),
      },
    } : {}),
    mounts: mounts.slice(0, 20).map((m) => ({
      id: m?.id || "",
      name: m?.name || m?.id || "",
      kind: m?.kind || "knowledge",
      summary: m?.summary || "",
      enabled: m?.enabled !== false,
      overviewFile: m?.overviewFile || "",
    })),
  };
}

async function buildUiSnapshot(opts = {}) {
  const daemon = await ensureDaemonAndRegister(opts.forceRefresh === true);
  const wsParam = typeof opts.workspaceDir === "string" && opts.workspaceDir.trim()
    ? `?workspaceDir=${encodeURIComponent(opts.workspaceDir.trim())}`
    : "";

  const [health, caps, state, parts, mobilePass, cortexCards, surfaceState] = await Promise.all([
    daemonFetch("/health", { method: "GET", timeoutMs: 2000 }).catch(() => ({ ok: true, pid: daemon.pid, version: daemon.version })),
    daemonFetch("/capabilities", { method: "GET", timeoutMs: 2500 }).catch(() => ({ ok: true, connectedShells: [], effectiveCapabilities: [] })),
    daemonFetch(`/state${wsParam}`, { method: "GET", timeoutMs: 4000 }).catch(() => ({})),
    daemonFetch(`/parts${wsParam}`, { method: "GET", timeoutMs: 3000 }).catch(() => ([])),
    daemonFetch("/mobile/precomputed-pass", { method: "GET", timeoutMs: 2500 }).catch(() => null),
    daemonFetch("/api/exoskeleton/memory/cards", { method: "GET", timeoutMs: 3000 }).catch(() => null),
    daemonFetch("/api/exoskeleton/surface/state", { method: "GET", timeoutMs: 2500 }).catch(() => null),
  ]);

  const workspaceDir = String(state?.workspaceDir || daemon.activeWorkspaceDir || resolveDefaultWorkspaceDir() || "");
  const partsList = Array.isArray(parts) ? parts : [];
  const enabledParts = partsList.filter((p) => p && p.enabled !== false && p.status !== "disabled");
  const connectedShells = Array.isArray(caps?.connectedShells) ? caps.connectedShells : [];
  const questions = Array.isArray(state?.questions) ? state.questions.slice(0, 8) : [];
  const pendingApprovals = Array.isArray(state?.pendingApprovals) ? state.pendingApprovals.slice(0, 8) : [];

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    tab: typeof opts.tab === "string" && opts.tab.trim() ? opts.tab.trim() : "overview",
    daemon: {
      online: health?.ok === true,
      pid: health?.pid ?? daemon.pid ?? null,
      version: health?.version ?? daemon.version ?? SERVER_VERSION,
      uptimeSec: typeof health?.uptimeSec === "number" ? health.uptimeSec : 0,
      origin: daemon.origin,
      apiBase: daemon.apiBase,
      uiUrl: daemon.uiUrl,
      port: health?.port ?? daemon.port ?? 0,
      reused: Boolean(daemon.reused),
    },
    workspace: {
      dir: workspaceDir,
      name: workspaceDir ? basename(workspaceDir) : "默认工作区",
    },
    shells: connectedShells.map((s) => ({
      hostId: s?.hostId || "",
      hostName: s?.hostName || s?.hostId || "",
      connected: s?.connected !== false,
      capabilities: Array.isArray(s?.capabilities) ? s.capabilities : [],
      updatedAt: s?.updatedAt || "",
    })),
    effectiveCapabilities: Array.isArray(caps?.effectiveCapabilities) ? caps.effectiveCapabilities : [],
    parts: {
      total: partsList.length,
      enabled: enabledParts.length,
      items: partsList.slice(0, 24).map((p) => ({
        id: p?.id || "",
        name: p?.name || p?.id || "",
        summary: p?.summary || "",
        enabled: p?.enabled !== false && p?.status !== "disabled",
      })),
    },
    mobile: summarizeMobile(state, mobilePass),
    previews: summarizePreviews(state, daemon.origin),
    tickets: summarizeTickets(state),
    vault: summarizeVault(state, cortexCards),
    surface: surfaceState && typeof surfaceState === "object" ? surfaceState : null,
    questions: questions.map((q) => ({
      id: q?.id || q?.questionId || "",
      topic: q?.topic || "",
      summary: q?.summary || q?.question || "",
      options: Array.isArray(q?.options) ? q.options : [],
    })),
    pendingApprovals: pendingApprovals.map((a) => ({
      approvalId: a?.approvalId || "",
      toolName: a?.toolName || "",
      reason: a?.reason || "",
      createdAt: a?.createdAt || "",
    })),
  };
}

function okResult(text, structuredContent, extraBlocks = []) {
  return {
    content: [{ type: "text", text }, ...extraBlocks],
    ...(structuredContent !== undefined ? { structuredContent } : {}),
  };
}

function errorResult(message, detail = {}) {
  return {
    isError: true,
    content: [{ type: "text", text: `操作未完成：${message}` }],
    structuredContent: { ok: false, error: message, ...detail },
  };
}

const TOOL_DEFINITIONS = [
  {
    name: "open_exoskeleton",
    title: "外骨骼",
    description:
      "在右侧面板或左侧全局视图打开/刷新外骨骼工作台，查看本地独立中枢状态、已连接宿主、手机 ShellMind 实况、近期预览与本地资料库。所有参数均可选，支持零参 {} 直接打开。",
    inputSchema: {
      type: "object",
      properties: {
        tab: {
          type: "string",
          enum: ["overview", "mobile", "previews", "vault"],
          description: "可选：初始聚焦标签（overview 总览 / mobile 手机 / previews 预览 / vault 资料库）。",
        },
        workspaceDir: {
          type: "string",
          description: "可选：指定查看的工作区绝对路径。",
        },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: PANEL_URI },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "外骨骼", hideFloatingComposer: true },
          { type: "global", title: "外骨骼" },
        ],
      },
    },
  },
  {
    name: "exo_memory",
    title: "我的记忆与本地资料库",
    description:
      "直连本机无向量三轨记忆引擎（优先 /api/exoskeleton/memory/*，连旧中枢报 404 时平滑降级回 wb_vault）：支持多扩词混合搜索(search)、按行精读(read)、目录树浏览(tree)、增量演进/提案(propose)、一键标旧归档(mark_stale)，并兼容旧 catalog/save 操作。",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: ["search", "read", "tree", "propose", "mark_stale", "sync", "catalog", "save"],
          description:
            "操作类型：search（三轨搜索返线索卡）| read（强制行号区间精读）| tree（浏览结构与时间目录树）| propose（增量演进正面认知或提交 canon 提案）| mark_stale（显式标过时移入 archive）| sync（配置/查看/推送/换机恢复记忆同步）| catalog/save（兼容旧资料库操作）。",
        },
        syncAction: {
          type: "string",
          enum: ["status", "configure", "sync", "restore"],
          description: "op=sync 时的同步子动作：status（查看状态，默认）| configure（绑定本地同步目录或私有 Git）| sync（立即同步/推送）| restore（新机拉取复活）。",
        },
        syncMode: {
          type: "string",
          enum: ["local-dir", "git"],
          description: "op=sync 且 syncAction=configure|restore 时的同步模式：local-dir 或 git。",
        },
        targetDir: { type: "string", description: "op=sync（local-dir 模式）时的目标同步目录路径。" },
        remoteUrl: { type: "string", description: "op=sync（git 模式）时的私有 Git 远端地址。" },
        branch: { type: "string", description: "op=sync（git 模式）时的分支名，默认 main。" },
        message: { type: "string", description: "op=sync 推送时的可选提交备注。" },
        query: { type: "string", description: "检索关键词（op=search 或 tree 筛选时使用）。" },
        queries: {
          type: "array",
          items: { type: "string" },
          description: "可选：并联多组同义/概念扩词（op=search 时一次召回多路结果）。",
        },
        domain: { type: "string", description: "可选：按域过滤（如 chemistry / exoskeleton）。" },
        includeArchive: { type: "boolean", description: "可选：是否纳入 archive/ 历史归档通道，默认 false。" },
        includeTape: { type: "boolean", description: "可选：是否联合检索 tape/ 原始事实流，默认 true。" },
        envFingerprint: { type: "string", description: "可选：当前环境指纹（op=search 用于剧本硬失效降权；op=propose 用于记录适用环境）。" },
        mountId: { type: "string", description: "可选：旧资料库挂载 ID（如 builtin.memory，仅在兼容外部资料库或旧中枢降级时使用）。" },
        path: { type: "string", description: "文档相对路径或带行号定位符（如 cortex/domains/exoskeleton.md 或 tape/blobs/xxx.txt）。" },
        lineStart: { type: "number", description: "起始行号（op=read 时可选，默认 1）。" },
        lineEnd: { type: "number", description: "结束行号（op=read 时可选，默认最多读 120 行）。" },
        content: { type: "string", description: "要保存或追加的正文（op=propose / save 时使用）。" },
        mode: {
          type: "string",
          enum: ["upsert", "append", "patch", "archive"],
          description: "演进模式（op=propose 时可选，默认 upsert；patch 需配合 oldText/newText）。",
        },
        oldText: { type: "string", description: "局部替换原文片段（op=propose 且 mode=patch 时必填）。" },
        newText: { type: "string", description: "局部替换新片段（op=propose 且 mode=patch 时使用）。" },
        reason: { type: "string", description: "演进或标过时原因说明（op=propose / mark_stale）。" },
        supersededBy: { type: "string", description: "取代的新文档路径（op=mark_stale 时可选）。" },
        actor: { type: "string", description: "操作主体标识（如 agent / human，canon/ 仅允许 human 显式确认覆写）。" },
        confirmed: { type: "boolean", description: "是否经人类显式确认（canon/ 写入门控）。" },
        topic: { type: "string", description: "写入经验日志或事件流的主题（op=save 且未指定 path 时使用）。" },
        summary: { type: "string", description: "写入经验日志或事件流的内容（op=save 且未指定 path 时使用）。" },
        tags: { type: "array", items: { type: "string" }, description: "可选标签数组。" },
        scope: { type: "string", enum: ["longterm", "transient"], description: "可选：旧版日志范围。" },
        topK: { type: "number", description: "最多返回条数（op=search 时可选，默认 10）。" },
        maxChars: { type: "number", description: "精读字符上限（op=read 时可选，默认 8000）。" },
        sourceGroup: { type: "string", description: "按旧知识源 ID 过滤（降级 wb_vault 时使用）。" },
        workspaceDir: { type: "string", description: "可选：指定工作区目录。" },
      },
      required: ["op"],
      additionalProperties: false,
    },
  },
  {
    name: "exo_exec",
    title: "外骨骼执行与手机直连",
    description:
      "零绕道直连本地外骨骼中枢操控手机 ShellMind（查在线手机、生成 6 位配对码、后台副屏 bg_open/bg_search/bg_snapshot/bg_act_batch/bg_close 等）、管理预览或读取中枢实时状态。",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: ["mobile", "mobile_status", "mobile_pair", "preview", "state"],
          description:
            "操作类型：mobile_status（查在线手机与连接实况）| mobile_pair（生成 6 位配对码或处理配对）| mobile（操控手机后台副屏）| preview（查看/登记/切换/验收预览）| state（读中枢精简状态）。",
        },
        mobileOp: {
          type: "string",
          description:
            "op=mobile 时的手机动作：bg_open / bg_search / bg_scroll_collect / bg_snapshot / bg_act_batch / bg_close / bg_catalog / bg_handoff_human / bg_recipe / delegate_errand（同时兼容 mobile_* 标准名）。",
        },
        app: { type: "string", description: "可选：目标手机应用名称（如 小红书 / 微信 / 美团）。" },
        packageName: { type: "string", description: "可选：目标应用包名。" },
        query: { type: "string", description: "可选：搜索词或目标任务描述（bg_search / bg_scroll_collect / delegate_errand）。" },
        maxPages: { type: "number", description: "可选：翻页采集最大页数（bg_scroll_collect）。" },
        stopKeywords: {
          type: "array",
          items: { type: "string" },
          description: "可选：翻页采集命中即停止的关键词列表（bg_scroll_collect）。",
        },
        goal: { type: "string", description: "可选：外勤任务目标描述（delegate_errand）。" },
        steps: {
          type: "array",
          items: { type: "object", additionalProperties: true },
          description: "可选：批量 UI 操作步骤（bg_act_batch）。",
        },
        recipeId: { type: "string", description: "可选：经验配方 ID（bg_recipe）。" },
        reason: { type: "string", description: "可选：交由机主接管的原因说明（bg_handoff_human）。" },
        includeScreenshot: { type: "boolean", description: "可选：要求回传手机画面截图。" },
        registerPreview: { type: "boolean", description: "可选：把手机截图同步登记到预览。" },
        previewLabel: { type: "string", description: "可选：登记预览时的中文标签。" },
        timeoutMs: { type: "number", description: "可选：等待手机回传超时毫秒（默认 25000，上限 45000）。" },
        pairAction: {
          type: "string",
          enum: ["code", "list", "approve", "reject", "ticket", "discover"],
          description: "op=mobile_pair 时的子动作，默认 code（生成 6 位配对码）。",
        },
        requestId: { type: "string", description: "审批待定手机配对请求时的 requestId（pairAction=approve|reject）。" },
        previewOp: {
          type: "string",
          enum: ["list", "register", "switch", "approve"],
          description: "op=preview 时的子动作，默认 list。",
        },
        filePath: { type: "string", description: "工作区内待预览文件或图集目录路径（previewOp=register）。" },
        versionId: { type: "string", description: "预览版本 ID（previewOp=switch|approve）。" },
        label: { type: "string", description: "预览标题标签（previewOp=register）。" },
        kind: { type: "string", enum: ["web", "images", "markdown", "table"], description: "可选预览类型。" },
        workspaceDir: { type: "string", description: "可选：指定工作区目录。" },
      },
      required: ["op"],
      additionalProperties: true,
    },
  },
  {
    name: "exo_bus",
    title: "外骨骼总线与同步",
    description:
      "查询独立外骨骼中枢的健康状态、已连接宿主与能力协商表，或通过共享时间线发送/读取跨端同步动态。",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: ["status", "capabilities", "sync", "timeline"],
          description: "操作类型：status（中枢与宿主汇总）| capabilities（能力协商明细）| sync（发送跨代理同步消息）| timeline（读取近期时间线与待裁决事项）。",
        },
        to: { type: "string", description: "op=sync 时接收者，如 @coordinator / @human / broadcast。" },
        topic: { type: "string", description: "op=sync 时的简短主题键。" },
        message: { type: "string", description: "op=sync 时的同步正文。" },
        ticketId: { type: "string", description: "可选：关联工单号。" },
        urgent: { type: "boolean", description: "可选：是否紧急提醒。" },
        needDecision: { type: "boolean", description: "可选：是否登记为待拍板问题。" },
        options: { type: "array", items: { type: "string" }, description: "可选：供拍板选择的候选方案。" },
        workspaceDir: { type: "string", description: "可选：指定工作区目录。" },
      },
      required: ["op"],
      additionalProperties: false,
    },
  },
  {
    name: "exo_organ",
    title: "外骨骼零件、功能面板与自适配契约",
    description:
      "按需在桌面指挥面、反重力侧栏与 DSH 侧栏显示或收起功能面板及任务进度（assemble / surface_state），或查看已挂载零件（list）与第三方宿主自适配契约（adapter_spec）。",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: ["list", "adapter_spec", "assemble", "surface_state"],
          description:
            "操作类型：assemble（显示或收起功能面板并更新任务进度）| surface_state（查询当前显示的功能面板与任务进度）| list（列出已挂载零件）| adapter_spec（读取宿主自适配契约）。",
        },
        modules: {
          type: "array",
          items: { type: "string", enum: ["glass", "mobile", "memory", "preview", "undo", "fleet"] },
          description: "op=assemble 时要显示的功能 ID 列表（glass / mobile / memory / preview / undo / fleet）。",
        },
        dismiss: {
          type: "array",
          items: { type: "string", enum: ["glass", "mobile", "memory", "preview", "undo", "fleet"] },
          description: "op=assemble 时要收起的临时功能 ID 列表（已由用户固定的功能不会被 Agent 强制收起）。",
        },
        reason: { type: "string", description: "本次显示或更新原因说明（面向用户的简短中文）。" },
        trigger: { type: "string", enum: ["agent", "auto", "human"], description: "触发来源，默认 agent。" },
        goal: { type: "string", description: "任务进度：当前长任务标题。" },
        attentionState: {
          type: "string",
          enum: ["idle", "hands_off", "need_human", "stalled", "done"],
          description: "任务进度：当前提示状态（idle / hands_off / need_human / stalled / done）。",
        },
        attentionText: { type: "string", description: "任务进度：自定义简短中文状态说明。" },
        lastActionSummary: { type: "string", description: "任务进度：几秒前刚完成的真实动作摘要。" },
        steps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              status: { type: "string", enum: ["done", "in_progress", "pending"] },
              detail: { type: "string" },
              elapsedSec: { type: "number" },
            },
            required: ["title", "status"],
          },
          description: "任务进度：3–5 个大阶段进度列表。",
        },
        lanes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              name: { type: "string" },
              status: { type: "string", enum: ["running", "done", "waiting", "stalled"] },
              step: { type: "string" },
              lastActionAt: { type: "string" },
            },
            required: ["name", "status"],
          },
          description: "任务进度：多路并行分路状态。",
        },
        artifacts: {
          type: "array",
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["file", "test", "preview"] },
              label: { type: "string" },
              detail: { type: "string" },
              path: { type: "string" },
            },
            required: ["kind", "label"],
          },
          description: "任务进度：刚产出的真实半成品痕迹（文件/测试/预览）。",
        },
        taskGlass: { type: "object", description: "可选：嵌套形式的 taskGlass 对象。", additionalProperties: true },
        workspaceDir: { type: "string", description: "可选：指定工作区目录。" },
      },
      required: ["op"],
      additionalProperties: false,
    },
  },
  {
    name: "exo_app_rpc",
    title: "Exoskeleton UI Bridge",
    description: "App-only server RPC used by ui://exoskeleton/panel.html to read live daemon state and run actions without cross-origin iframe fetch.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "snapshot",
            "ensure_daemon",
            "mobile_pair_code",
            "mobile_pair_decide",
            "mobile_install",
            "mobile_op",
            "vault_list",
            "vault_read",
            "vault_search",
            "parts_list",
            "surface_state",
            "surface_assemble",
            "surface_pin",
          ],
        },
        tab: { type: "string" },
        workspaceDir: { type: "string" },
        requestId: { type: "string" },
        decision: { type: "string", enum: ["approve", "reject"] },
        mobileOp: { type: "string" },
        app: { type: "string" },
        query: { type: "string" },
        mountId: { type: "string" },
        path: { type: "string" },
        maxChars: { type: "number" },
        topK: { type: "number" },
      },
      required: ["action"],
      additionalProperties: true,
    },
    _meta: {
      ui: { visibility: ["app"] },
    },
  },
];

async function handleOpenExoskeleton(args = {}) {
  const snap = await buildUiSnapshot({
    tab: typeof args.tab === "string" ? args.tab : "overview",
    workspaceDir: typeof args.workspaceDir === "string" ? args.workspaceDir : undefined,
  });
  const shellNames = snap.shells.map((s) => s.hostName || s.hostId).join("、") || "Antigravity";
  const summary = [
    `已连接外骨骼独立中枢（端口 ${snap.daemon.port}，已接入客户端：${shellNames}）。`,
    `手机状态：${snap.mobile.statusLabel}${snap.mobile.deviceName ? `（${snap.mobile.deviceName}）` : ""}；预览成品 ${snap.previews.count} 项；本地资料库 ${snap.vault.count} 个；已启用零件 ${snap.parts.enabled}/${snap.parts.total} 个。`,
  ].join("\n");
  return okResult(summary, snap);
}

async function handleExoMemory(args = {}) {
  const op = String(args.op || "tree").trim().toLowerCase();
  const wsDir = typeof args.workspaceDir === "string" ? args.workspaceDir : undefined;
  const rawMountId = typeof args.mountId === "string" ? args.mountId.trim() : "";
  const isExternalVaultMount = Boolean(rawMountId && rawMountId !== "builtin.memory");

  if (op === "tree") {
    const qs = new URLSearchParams();
    if (typeof args.domain === "string" && args.domain.trim()) qs.set("domain", args.domain.trim());
    if (typeof args.query === "string" && args.query.trim()) qs.set("query", args.query.trim());
    if (typeof args.includeArchive === "boolean") qs.set("includeArchive", String(args.includeArchive));
    if (typeof args.includeTape === "boolean") qs.set("includeTape", String(args.includeTape));
    if (typeof args.topK === "number") qs.set("topK", String(args.topK));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    try {
      const data = await daemonFetch(`/api/exoskeleton/memory/tree${suffix}`, { method: "GET", timeoutMs: 8000 });
      const docCount = data?.stats?.cortexDocCount ?? (Array.isArray(data?.cortex) ? data.cortex.length : 0);
      const tapeEvents = data?.stats?.tapeEventCount ?? 0;
      return okResult(
        `我的记忆目录：现行文档 ${docCount} 篇，事件记录 ${tapeEvents} 条。\n${clipText(JSON.stringify(data, null, 2), 12000)}`,
        { ok: true, op, backend: "cortex", data },
      );
    } catch (err) {
      if (!isNotFoundError(err)) throw err;
      const data = await invokeDaemonTool(
        "wb_vault",
        { action: "catalog", ...(rawMountId ? { mountId: rawMountId } : {}) },
        { workspaceDir: wsDir },
      );
      return okResult(
        `（旧中枢平滑降级）当前挂载了 ${data?.count ?? 0} 个本地资料库。\n${clipText(JSON.stringify(data, null, 2), 12000)}`,
        { ok: true, op, backend: "wb_vault", data },
      );
    }
  }

  if (op === "catalog") {
    const data = await invokeDaemonTool(
      "wb_vault",
      { action: "catalog", ...(rawMountId ? { mountId: rawMountId } : {}) },
      { workspaceDir: wsDir },
    );
    const text = rawMountId
      ? `资料库 ${rawMountId} 共 ${data?.count ?? 0} 个文件。`
      : `当前挂载了 ${data?.count ?? 0} 个本地资料库。`;
    return okResult(`${text}\n${clipText(JSON.stringify(data, null, 2), 12000)}`, { ok: true, op, backend: "wb_vault", data });
  }

  if (op === "search") {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    const queries = Array.isArray(args.queries)
      ? args.queries.filter((q) => typeof q === "string" && q.trim()).map((q) => q.trim())
      : [];
    if (!query && queries.length === 0) {
      return errorResult("exo_memory(search) 需要提供非空的 query 或 queries 检索词");
    }

    if (!args.sourceGroup && !isExternalVaultMount) {
      try {
        const data = await daemonFetch("/api/exoskeleton/memory/search", {
          method: "POST",
          timeoutMs: 10000,
          body: {
            ...(query ? { query } : {}),
            ...(queries.length > 0 ? { queries } : {}),
            ...(typeof args.domain === "string" && args.domain.trim() ? { domain: args.domain.trim() } : {}),
            ...(typeof args.includeArchive === "boolean" ? { includeArchive: args.includeArchive } : {}),
            ...(typeof args.includeTape === "boolean" ? { includeTape: args.includeTape } : {}),
            ...(typeof args.topK === "number" ? { topK: args.topK } : {}),
            ...(typeof args.envFingerprint === "string" && args.envFingerprint.trim() ? { envFingerprint: args.envFingerprint.trim() } : {}),
          },
        });
        const label = query || queries.join(" / ");
        const header = data?.abstained
          ? `检索「${label}」无可靠命中（已诚实弃权）。`
          : `我的记忆搜索「${label}」命中 ${data?.count ?? 0} 条线索卡（耗时 ${data?.elapsedMs ?? 0}ms）：`;
        return okResult(`${header}\n${clipText(JSON.stringify(data, null, 2), 14000)}`, {
          ok: true,
          op,
          backend: "cortex",
          data,
        });
      } catch (err) {
        if (!isNotFoundError(err)) throw err;
      }
    }

    const fallbackQuery = query || queries[0];
    const data = await invokeDaemonTool(
      "wb_vault",
      {
        action: "search",
        query: fallbackQuery,
        ...(typeof args.topK === "number" ? { topK: args.topK } : {}),
        ...(typeof args.sourceGroup === "string" && args.sourceGroup.trim() ? { sourceGroup: args.sourceGroup.trim() } : {}),
      },
      { workspaceDir: wsDir },
    );
    return okResult(
      `检索「${fallbackQuery}」命中 ${data?.count ?? 0} 条结果：\n${clipText(JSON.stringify(data, null, 2), 14000)}`,
      { ok: true, op, backend: "wb_vault", data },
    );
  }

  if (op === "read") {
    const cleanPath = typeof args.path === "string" ? args.path.trim() : "";
    if (!isExternalVaultMount) {
      try {
        const data = await daemonFetch("/api/exoskeleton/memory/read", {
          method: "POST",
          timeoutMs: 8000,
          body: {
            path: cleanPath || "cortex/00_INDEX.md",
            ...(typeof args.lineStart === "number" ? { lineStart: args.lineStart } : {}),
            ...(typeof args.lineEnd === "number" ? { lineEnd: args.lineEnd } : {}),
            ...(typeof args.maxChars === "number" ? { maxChars: args.maxChars } : {}),
          },
        });
        const body = typeof data?.content === "string" ? data.content : JSON.stringify(data, null, 2);
        return okResult(clipText(body, 24000), { ok: true, op, backend: "cortex", data });
      } catch (err) {
        if (!isNotFoundError(err)) throw err;
      }
    }

    const mountId = rawMountId || "builtin.memory";
    const data = await invokeDaemonTool(
      "wb_vault",
      {
        action: "read",
        mountId,
        ...(cleanPath ? { path: cleanPath } : {}),
        ...(typeof args.maxChars === "number" ? { maxChars: args.maxChars } : {}),
      },
      { workspaceDir: wsDir },
    );
    const body = typeof data?.content === "string" ? data.content : JSON.stringify(data, null, 2);
    return okResult(clipText(body, 24000), { ok: true, op, backend: "wb_vault", data });
  }

  if (op === "propose") {
    const cleanPath = typeof args.path === "string" ? args.path.trim() : "";
    if (!cleanPath) return errorResult("exo_memory(propose) 需要提供目标文档路径 path");
    try {
      const data = await daemonFetch("/api/exoskeleton/memory/propose", {
        method: "POST",
        timeoutMs: 10000,
        body: {
          path: cleanPath,
          ...(typeof args.content === "string" ? { content: args.content } : {}),
          ...(typeof args.mode === "string" ? { mode: args.mode } : {}),
          ...(typeof args.oldText === "string" ? { oldText: args.oldText } : {}),
          ...(typeof args.newText === "string" ? { newText: args.newText } : {}),
          ...(typeof args.domain === "string" ? { domain: args.domain } : {}),
          ...(typeof args.envFingerprint === "string" ? { envFingerprint: args.envFingerprint } : {}),
          ...(Array.isArray(args.tags) ? { tags: args.tags } : {}),
          ...(typeof args.reason === "string" ? { reason: args.reason } : {}),
          ...(typeof args.supersededBy === "string" ? { supersededBy: args.supersededBy } : {}),
          actor: typeof args.actor === "string" && args.actor.trim() ? args.actor.trim() : "antigravity",
          ...(typeof args.confirmed === "boolean" ? { confirmed: args.confirmed } : {}),
        },
      });
      const msg = data?.status === "pending_approval"
        ? `已将对 ${cleanPath} 的修改建议提交到待人类确认队列（提案 ID：${data?.proposal?.proposalId || ""}）。`
        : `已更新我的记忆文档：${data?.path || cleanPath}`;
      return okResult(msg, { ok: true, op, backend: "cortex", data });
    } catch (err) {
      if (!isNotFoundError(err)) throw err;
      const content = typeof args.content === "string" ? args.content : (typeof args.newText === "string" ? args.newText : "");
      if (!content.trim()) return errorResult("旧中枢降级保存文档时需要提供非空的 content");
      const data = await invokeDaemonTool(
        "wb_vault",
        { action: "save_doc", ...(rawMountId ? { mountId: rawMountId } : {}), path: cleanPath, content },
        { workspaceDir: wsDir },
      );
      return okResult(`（旧中枢平滑降级）已保存文档：${data?.path || cleanPath}`, { ok: true, op, backend: "wb_vault", data });
    }
  }

  if (op === "mark_stale") {
    const cleanPath = typeof args.path === "string" ? args.path.trim() : "";
    if (!cleanPath) return errorResult("exo_memory(mark_stale) 需要提供待归档文档路径 path");
    try {
      const data = await daemonFetch("/api/exoskeleton/memory/mark-stale", {
        method: "POST",
        timeoutMs: 8000,
        body: {
          path: cleanPath,
          ...(typeof args.reason === "string" ? { reason: args.reason } : {}),
          ...(typeof args.supersededBy === "string" ? { supersededBy: args.supersededBy } : {}),
          actor: typeof args.actor === "string" && args.actor.trim() ? args.actor.trim() : "human",
          confirmed: args.confirmed === true,
        },
      });
      return okResult(`已将 ${cleanPath} 显式标为过时并移入归档：${data?.archivePath || ""}`, {
        ok: true,
        op,
        backend: "cortex",
        data,
      });
    } catch (err) {
      if (isNotFoundError(err)) {
        return errorResult("当前连接的是旧版外骨骼中枢，暂未挂载本地记忆归档路由（/api/exoskeleton/memory/mark-stale）。");
      }
      throw err;
    }
  }

  if (op === "sync") {
    const syncAction = String(args.syncAction || args.action || "status").trim().toLowerCase();
    try {
      if (syncAction === "status") {
        const data = await daemonFetch("/api/exoskeleton/memory/sync", { method: "GET", timeoutMs: 8000 });
        const summary = data?.configured
          ? `我的记忆同步已配置（模式：${data.mode}，最近状态：${data.lastStatus || "就绪"}）。`
          : "我的记忆尚未配置备份同步目标（可通过 syncAction=configure 绑定本地同步目录或私有 Git 仓库）。";
        return okResult(`${summary}\n${clipText(JSON.stringify(data, null, 2), 8000)}`, {
          ok: true,
          op,
          syncAction,
          backend: "cortex",
          data,
        });
      }
      const syncBody = {
        action: syncAction,
        ...(typeof args.syncMode === "string" && args.syncMode.trim() ? { mode: args.syncMode.trim() } : {}),
        ...(typeof args.targetDir === "string" && args.targetDir.trim() ? { targetDir: args.targetDir.trim() } : {}),
        ...(typeof args.remoteUrl === "string" && args.remoteUrl.trim() ? { remoteUrl: args.remoteUrl.trim() } : {}),
        ...(typeof args.branch === "string" && args.branch.trim() ? { branch: args.branch.trim() } : {}),
        ...(typeof args.message === "string" && args.message.trim() ? { message: args.message.trim() } : {}),
      };
      const data = await daemonFetch("/api/exoskeleton/memory/sync", {
        method: "POST",
        timeoutMs: 20000,
        body: syncBody,
      });
      return okResult(
        `我的记忆同步操作（${syncAction}）已完成：\n${clipText(JSON.stringify(data, null, 2), 8000)}`,
        { ok: true, op, syncAction, backend: "cortex", data },
      );
    } catch (err) {
      if (isNotFoundError(err)) {
        return errorResult("当前连接的是旧版外骨骼中枢，暂未挂载本地记忆同步路由（/api/exoskeleton/memory/sync）。");
      }
      throw err;
    }
  }

  if (op === "save") {
    const hasPath = typeof args.path === "string" && args.path.trim().length > 0;
    if (hasPath) {
      const content = typeof args.content === "string" ? args.content : (typeof args.summary === "string" ? args.summary : "");
      if (!content.trim()) return errorResult("exo_memory(save) 保存文档时需要提供非空的 content");
      if (!isExternalVaultMount) {
        try {
          const data = await daemonFetch("/api/exoskeleton/memory/propose", {
            method: "POST",
            timeoutMs: 10000,
            body: {
              path: args.path.trim(),
              content,
              mode: "upsert",
              actor: typeof args.actor === "string" ? args.actor : "antigravity",
              ...(typeof args.domain === "string" ? { domain: args.domain } : {}),
              ...(Array.isArray(args.tags) ? { tags: args.tags } : {}),
            },
          });
          return okResult(`已保存文档：${data?.path || args.path}`, { ok: true, op, backend: "cortex", data });
        } catch (err) {
          if (!isNotFoundError(err)) throw err;
        }
      }
      const data = await invokeDaemonTool(
        "wb_vault",
        {
          action: "save_doc",
          ...(rawMountId ? { mountId: rawMountId } : {}),
          path: args.path.trim(),
          content,
        },
        { workspaceDir: wsDir },
      );
      return okResult(`已保存文档：${data?.path || args.path}`, { ok: true, op, backend: "wb_vault", data });
    }
    const topic = typeof args.topic === "string" ? args.topic.trim() : "";
    const summary = typeof args.summary === "string" ? args.summary.trim() : (typeof args.content === "string" ? args.content.trim() : "");
    if (!topic || !summary) {
      return errorResult("exo_memory(save) 需要提供 path + content（保存文档）或 topic + summary（记录经验日志）");
    }
    try {
      const data = await daemonFetch("/api/exoskeleton/tape/append", {
        method: "POST",
        timeoutMs: 8000,
        body: {
          source: "antigravity",
          domain: typeof args.domain === "string" && args.domain.trim() ? args.domain.trim() : "general",
          sessionId: topic,
          text: `${topic}：${summary}`,
        },
      });
      return okResult(`已追加记忆事件记录：${topic}`, { ok: true, op, backend: "cortex", data });
    } catch (err) {
      if (!isNotFoundError(err)) throw err;
    }
    const data = await invokeDaemonTool(
      "wb_vault",
      {
        action: "write",
        topic,
        summary,
        ...(Array.isArray(args.tags) ? { tags: args.tags } : {}),
        ...(typeof args.scope === "string" ? { scope: args.scope } : {}),
      },
      { workspaceDir: wsDir },
    );
    return okResult(`已写入资料库日志：${topic}`, { ok: true, op, backend: "wb_vault", data });
  }

  return errorResult(`未知的 exo_memory 操作类型：${op}`);
}

async function handleExoExec(args = {}) {
  const op = String(args.op || "state").trim().toLowerCase();
  const wsDir = typeof args.workspaceDir === "string" ? args.workspaceDir : undefined;

  if (op === "state") {
    const snap = await buildUiSnapshot({ workspaceDir: wsDir });
    return okResult(
      `中枢在线（端口 ${snap.daemon.port}），工作区 ${snap.workspace.name}，手机：${snap.mobile.statusLabel}，预览 ${snap.previews.count} 项，工单 ${snap.tickets.total} 个。`,
      snap,
    );
  }

  if (op === "mobile_status") {
    const ready = await ensureMobileCompanionReady();
    const mobile = summarizeMobile(ready.state);
    const lines = [
      `手机伴侣状态：${mobile.statusLabel}${mobile.deviceName ? `（${mobile.deviceName}）` : ""}`,
      mobile.lanListening ? `无线伴侣局域网端口：${mobile.lanPort}` : "无线伴侣局域网端口尚未监听",
      mobile.summary || "",
    ].filter(Boolean);
    return okResult(lines.join("\n"), { ok: true, op, mounted: ready.mounted, mobile });
  }

  if (op === "mobile_pair") {
    await ensureMobileCompanionReady();
    const pairAction = String(args.pairAction || "code").trim().toLowerCase();

    if (pairAction === "code") {
      const data = await daemonFetch("/remote/mobile/pair/code/generate", { method: "POST", body: {}, timeoutMs: 8000 });
      const code = data?.code || data?.pairingCode || "";
      return okResult(
        code
          ? `已生成 6 位手机配对码：${code}（有效期约 5 分钟）。在手机 ShellMind 中输入该配对码即可连上本机外骨骼中枢。`
          : JSON.stringify(data, null, 2),
        { ok: true, op, pairAction, data },
      );
    }

    if (pairAction === "list") {
      const state = await daemonFetch("/state", { method: "GET", timeoutMs: 4000 });
      const mobile = summarizeMobile(state);
      return okResult(
        `待审批配对请求 ${mobile.pendingPairRequests.length} 条，已知设备 ${mobile.knownDevices.length} 台。`,
        { ok: true, op, pairAction, pendingPairRequests: mobile.pendingPairRequests, knownDevices: mobile.knownDevices },
      );
    }

    if (pairAction === "approve" || pairAction === "reject") {
      const requestId = typeof args.requestId === "string" ? args.requestId.trim() : "";
      if (!requestId) return errorResult(`exo_exec(mobile_pair, ${pairAction}) 需要提供 requestId`);
      const data = await daemonFetch("/remote/mobile/pair/decide", {
        method: "POST",
        body: { requestId, decision: pairAction },
        timeoutMs: 8000,
      });
      return okResult(
        pairAction === "approve" ? `已同意配对请求 ${requestId}。` : `已拒绝配对请求 ${requestId}。`,
        { ok: true, op, pairAction, data },
      );
    }

    if (pairAction === "ticket") {
      const data = await daemonFetch("/remote/ui-ticket", { method: "POST", body: {}, timeoutMs: 6000 });
      return okResult(`已生成手机网页临时配对链接：${data?.url || ""}`, { ok: true, op, pairAction, data });
    }

    if (pairAction === "discover") {
      const data = await daemonFetch("/remote/mobile/discover", { method: "POST", body: {}, timeoutMs: 10000 });
      return okResult(`局域网设备发现结果：\n${clipText(JSON.stringify(data, null, 2), 8000)}`, { ok: true, op, pairAction, data });
    }

    return errorResult(`未知的 pairAction：${pairAction}`);
  }

  if (op === "mobile") {
    const ready = await ensureMobileCompanionReady();
    if (!ready.mounted) {
      return errorResult("本机外骨骼中枢尚未成功挂载无线移动伴侣零件（mobile-companion），请检查中枢零件开关。");
    }
    const mobileOp = typeof args.mobileOp === "string" && args.mobileOp.trim()
      ? args.mobileOp.trim()
      : (typeof args.action === "string" && args.action.trim() ? args.action.trim() : "bg_catalog");

    const passThrough = {};
    for (const key of [
      "goal", "app", "preferFallbackFlash", "packageName", "steps", "recipeId",
      "reason", "ticketId", "readOnly", "includeScreenshot", "registerPreview",
      "previewLabel", "timeoutMs", "allowQueueOffline", "query", "text", "url",
      "maxPages", "stopKeywords",
    ]) {
      if (args[key] !== undefined) passThrough[key] = args[key];
    }
    if (args.extra && typeof args.extra === "object" && !Array.isArray(args.extra)) {
      Object.assign(passThrough, args.extra);
    }

    const data = await invokeDaemonTool(
      "wb_mobile",
      { op: mobileOp, ...passThrough },
      { workspaceDir: wsDir, timeoutMs: Math.min(50000, Math.max(15000, Number(args.timeoutMs) || 35000)) },
    );

    const extraBlocks = [];
    let cleanData = data;
    if (data && typeof data === "object") {
      const rawImages = [];
      if (Array.isArray(data.images)) {
        for (const img of data.images) {
          if (img && typeof img.base64 === "string" && img.base64) {
            rawImages.push({ mimeType: img.mimeType || "image/jpeg", base64: img.base64 });
          }
        }
      } else if (typeof data.screenshotJpegB64 === "string" && data.screenshotJpegB64) {
        rawImages.push({ mimeType: "image/jpeg", base64: data.screenshotJpegB64 });
      }
      if (rawImages.length > 0) {
        const { images: _drop1, screenshotJpegB64: _drop2, _mcpImages: _drop3, ...rest } = data;
        cleanData = { ...rest, imageCount: rawImages.length };
        for (const img of rawImages.slice(0, 3)) {
          extraBlocks.push({ type: "image", data: img.base64, mimeType: img.mimeType });
        }
      }
    }

    const failed = cleanData && typeof cleanData === "object" && cleanData.ok === false;
    const summaryText = failed
      ? `手机执行 ${mobileOp} 未成功：${cleanData.error || cleanData.message || JSON.stringify(cleanData)}`
      : `手机执行 ${mobileOp} 完成：\n${clipText(JSON.stringify(cleanData, null, 2), 14000)}`;
    if (failed) {
      return {
        isError: true,
        content: [{ type: "text", text: summaryText }, ...extraBlocks],
        structuredContent: { ok: false, op, mobileOp, data: cleanData },
      };
    }
    return okResult(summaryText, { ok: true, op, mobileOp, data: cleanData }, extraBlocks);
  }

  if (op === "preview") {
    const previewOp = String(args.previewOp || "list").trim().toLowerCase();
    const daemon = await ensureDaemonAndRegister(false);
    if (previewOp === "list") {
      const wsQuery = wsDir ? `?workspaceDir=${encodeURIComponent(wsDir)}` : "";
      const state = await daemonFetch(`/state${wsQuery}`, { method: "GET", timeoutMs: 4000 });
      const previews = summarizePreviews(state, daemon.origin);
      return okResult(
        previews.count > 0
          ? `当前共有 ${previews.count} 个预览成品：\n${previews.items.map((p) => `- ${p.label} (${p.kind}) → ${p.url}`).join("\n")}`
          : "当前工作区还没有已登记的预览成品。",
        { ok: true, op, previewOp, previews },
      );
    }
    if (["register", "switch", "approve"].includes(previewOp)) {
      const data = await invokeDaemonTool(
        "wb_plan",
        {
          action: "preview",
          op: previewOp,
          ...(args.filePath ? { filePath: String(args.filePath) } : {}),
          ...(args.versionId ? { versionId: String(args.versionId) } : {}),
          ...(args.label ? { label: String(args.label) } : {}),
          ...(args.kind ? { kind: String(args.kind) } : {}),
          ...(Array.isArray(args.items) ? { items: args.items } : {}),
        },
        { workspaceDir: wsDir },
      );
      return okResult(`预览操作 ${previewOp} 已完成：\n${clipText(JSON.stringify(data, null, 2), 8000)}`, { ok: true, op, previewOp, data });
    }
    return errorResult(`未知的 previewOp：${previewOp}`);
  }

  return errorResult(`未知的 exo_exec 操作类型：${op}`);
}

async function handleExoBus(args = {}) {
  const op = String(args.op || "status").trim().toLowerCase();
  const wsDir = typeof args.workspaceDir === "string" ? args.workspaceDir : undefined;

  if (op === "capabilities") {
    const caps = await daemonFetch("/capabilities", { method: "GET", timeoutMs: 3000 });
    const hosts = Array.isArray(caps?.connectedShells)
      ? caps.connectedShells.map((s) => `${s.hostName || s.hostId}(${(s.capabilities || []).join(",")})`).join("；")
      : "无";
    return okResult(`已连接宿主：${hosts || "暂无"}`, caps);
  }

  if (op === "status") {
    const snap = await buildUiSnapshot({ workspaceDir: wsDir });
    const hostList = snap.shells.map((s) => s.hostName || s.hostId).join("、") || "无";
    return okResult(
      `外骨骼中枢在线（PID ${snap.daemon.pid}，端口 ${snap.daemon.port}，已运行 ${snap.daemon.uptimeSec}s）。\n已连接宿主：${hostList}\n独立网页地址：${snap.daemon.uiUrl}`,
      {
        ok: true,
        daemon: snap.daemon,
        workspace: snap.workspace,
        shells: snap.shells,
        effectiveCapabilities: snap.effectiveCapabilities,
      },
    );
  }

  if (op === "sync") {
    const topic = typeof args.topic === "string" ? args.topic.trim() : "";
    const message = typeof args.message === "string" ? args.message.trim() : "";
    if (!topic || !message) return errorResult("exo_bus(sync) 需要提供非空的 topic 和 message");
    const data = await invokeDaemonTool(
      "wb_sync",
      {
        to: typeof args.to === "string" && args.to.trim() ? args.to.trim() : "broadcast",
        topic,
        message,
        ...(args.ticketId ? { ticketId: String(args.ticketId) } : {}),
        ...(typeof args.urgent === "boolean" ? { urgent: args.urgent } : {}),
        ...(typeof args.needDecision === "boolean" ? { needDecision: args.needDecision } : {}),
        ...(Array.isArray(args.options) ? { options: args.options } : {}),
      },
      { workspaceDir: wsDir },
    );
    return okResult(`已向时间线发送同步消息（主题：${topic}）。`, { ok: true, op, data });
  }

  if (op === "timeline") {
    const wsQuery = wsDir ? `?workspaceDir=${encodeURIComponent(wsDir)}` : "";
    const state = await daemonFetch(`/state${wsQuery}`, { method: "GET", timeoutMs: 4000 });
    const rawTimeline = Array.isArray(state?.timelineTail)
      ? state.timelineTail
      : (Array.isArray(state?.timeline) ? state.timeline : []);
    const timeline = rawTimeline.slice(-20).reverse();
    const questions = Array.isArray(state?.questions) ? state.questions : [];
    return okResult(
      `近期时间线 ${timeline.length} 条，待拍板问题 ${questions.length} 条。\n${clipText(JSON.stringify({ timeline, questions }, null, 2), 10000)}`,
      { ok: true, op, timeline, questions },
    );
  }

  return errorResult(`未知的 exo_bus 操作类型：${op}`);
}

async function handleExoOrgan(args = {}) {
  const op = String(args.op || "list").trim().toLowerCase();
  const wsDir = typeof args.workspaceDir === "string" ? args.workspaceDir : undefined;

  if (op === "list") {
    const wsQuery = wsDir ? `?workspaceDir=${encodeURIComponent(wsDir)}` : "";
    const parts = await daemonFetch(`/parts${wsQuery}`, { method: "GET", timeoutMs: 4000 });
    const list = Array.isArray(parts) ? parts : [];
    const enabledCount = list.filter((p) => p && p.enabled !== false && p.status !== "disabled").length;
    const summary = list
      .map((p) => `- ${p.name || p.id} (${p.id})：${p.enabled === false || p.status === "disabled" ? "已停用" : "运行中"}`)
      .join("\n");
    return okResult(
      `外骨骼当前已挂载 ${list.length} 个零件（启用 ${enabledCount} 个）：\n${summary}`,
      { ok: true, op, total: list.length, enabled: enabledCount, parts: list },
    );
  }

  if (op === "adapter_spec") {
    const spec = await daemonFetch("/adapter-spec", { method: "GET", timeoutMs: 4000 });
    return okResult(
      `外骨骼独立中枢自适配契约（schema v${spec?.schemaVersion ?? 1}，地址 ${spec?.runtime?.apiBase || ""}）：\n${clipText(JSON.stringify(spec, null, 2), 12000)}`,
      spec,
    );
  }

  if (op === "surface_state") {
    const data = await daemonFetch("/api/exoskeleton/surface/state", { method: "GET", timeoutMs: 4000 });
    const assembledIds = Array.isArray(data?.assembled) ? data.assembled.map((m) => m.id).join("、") : "";
    const tg = data?.taskGlass || {};
    return okResult(
      `当前显示功能：${assembledIds || "无"}；任务进度状态：${tg.attentionText || tg.attentionState || "idle"}${tg.goal ? `（${tg.goal}）` : ""}。`,
      { ok: true, op, ...data },
    );
  }

  if (op === "assemble") {
    const glassPatch = args.taskGlass && typeof args.taskGlass === "object"
      ? { ...args.taskGlass }
      : {};
    for (const key of ["goal", "attentionState", "attentionText", "lastActionSummary", "lastActionAt", "steps", "lanes", "artifacts"]) {
      if (args[key] !== undefined && glassPatch[key] === undefined) {
        glassPatch[key] = args[key];
      }
    }
    const payload = {
      ...(Array.isArray(args.modules) ? { modules: args.modules } : {}),
      ...(Array.isArray(args.dismiss) ? { dismiss: args.dismiss } : {}),
      ...(typeof args.reason === "string" ? { reason: args.reason } : {}),
      trigger: typeof args.trigger === "string" && args.trigger.trim() ? args.trigger.trim() : "agent",
      ...(Object.keys(glassPatch).length > 0 ? { taskGlass: glassPatch } : {}),
    };
    const data = await daemonFetch("/api/exoskeleton/surface/assemble", {
      method: "POST",
      timeoutMs: 6000,
      body: payload,
    });
    const assembledIds = Array.isArray(data?.assembled) ? data.assembled.map((m) => m.id).join("、") : "";
    return okResult(
      `已更新功能面板状态（当前显示：${assembledIds || "无"}）${data?.taskGlass?.goal ? `，任务进度目标：${data.taskGlass.goal}` : ""}。`,
      { ok: true, op, ...data },
    );
  }

  return errorResult(`未知的 exo_organ 操作类型：${op}`);
}

async function handleExoAppRpc(args = {}) {
  const action = String(args.action || "snapshot").trim().toLowerCase();
  const wsDir = typeof args.workspaceDir === "string" ? args.workspaceDir : undefined;

  if (action === "snapshot" || action === "ensure_daemon") {
    const snap = await buildUiSnapshot({
      tab: typeof args.tab === "string" ? args.tab : "overview",
      workspaceDir: wsDir,
      forceRefresh: action === "ensure_daemon",
    });
    return okResult("ok", snap);
  }

  if (action === "mobile_install") {
    const ready = await ensureMobileCompanionReady();
    const snap = await buildUiSnapshot({ tab: "mobile", workspaceDir: wsDir });
    return okResult(ready.mounted ? "手机连接已启用" : "启用未完成", { ...snap, installed: ready.mounted });
  }

  if (action === "mobile_pair_code") {
    await ensureMobileCompanionReady();
    const data = await daemonFetch("/mobile/precomputed-pass?refresh=1", { method: "GET", timeoutMs: 8000 })
      .catch(() => daemonFetch("/remote/mobile/pair/code/generate", { method: "POST", body: {}, timeoutMs: 8000 }));
    const snap = await buildUiSnapshot({ tab: "mobile", workspaceDir: wsDir });
    return okResult("ok", {
      ok: true,
      code: data?.precomputedPairCode || data?.code || data?.pairingCode || "",
      expiresAt: data?.precomputedExpiresAt || data?.expiresAt || "",
      pairData: data,
      snapshot: snap,
    });
  }

  if (action === "mobile_pair_decide") {
    const requestId = typeof args.requestId === "string" ? args.requestId.trim() : "";
    const decision = args.decision === "reject" ? "reject" : "approve";
    if (!requestId) return errorResult("缺少配对请求编号");
    const data = await daemonFetch("/remote/mobile/pair/decide", {
      method: "POST",
      body: { requestId, decision },
      timeoutMs: 8000,
    });
    const snap = await buildUiSnapshot({ tab: "mobile", workspaceDir: wsDir });
    return okResult("ok", { ok: true, decision, data, snapshot: snap });
  }

  if (action === "mobile_op") {
    return handleExoExec({
      op: "mobile",
      mobileOp: args.mobileOp || "bg_catalog",
      app: args.app,
      query: args.query,
      includeScreenshot: args.includeScreenshot,
      workspaceDir: wsDir,
    });
  }

  if (action === "vault_list") {
    const mountId = typeof args.mountId === "string" ? args.mountId.trim() : "";
    if (!mountId || mountId === "cortex" || mountId === "builtin.memory") {
      try {
        const cardsData = await daemonFetch("/api/exoskeleton/memory/cards", { method: "GET", timeoutMs: 5000 });
        const cards = Array.isArray(cardsData?.cards) ? cardsData.cards : [];
        return okResult("ok", {
          ok: true,
          backend: "cortex",
          data: {
            name: "我的记忆",
            backend: "cortex",
            count: cards.length,
            files: cards.map((c) => ({
              title: c.title || c.path || "未命名记忆",
              relPath: c.path || c.id || "",
              path: c.path || c.id || "",
              summary: c.summary || c.text || "",
              category: c.category || "domain",
              stale: Boolean(c.stale),
              protected: Boolean(c.protected),
            })),
            cards,
            pendingProposals: Array.isArray(cardsData?.pendingProposals) ? cardsData.pendingProposals : [],
          },
        });
      } catch (err) {
        if (!isNotFoundError(err)) throw err;
      }
    }
    const data = await invokeDaemonTool("wb_vault", { action: "catalog", ...(mountId ? { mountId } : {}) }, { workspaceDir: wsDir });
    return okResult("ok", { ok: true, backend: "wb_vault", data });
  }

  if (action === "vault_read") {
    const mountId = typeof args.mountId === "string" && args.mountId.trim() ? args.mountId.trim() : "cortex";
    const docPath = typeof args.path === "string" ? args.path.trim() : "";
    const preferCortex = mountId === "cortex" || mountId === "builtin.memory" || docPath.startsWith("cortex/") || docPath.startsWith("tape/");
    if (preferCortex) {
      try {
        const data = await daemonFetch("/api/exoskeleton/memory/read", {
          method: "POST",
          timeoutMs: 8000,
          body: {
            path: docPath || "cortex/00_INDEX.md",
            maxChars: typeof args.maxChars === "number" ? Math.min(12000, args.maxChars) : 8000,
          },
        });
        return okResult("ok", { ok: true, backend: "cortex", data });
      } catch (err) {
        if (!isNotFoundError(err) && !/not found/i.test(err instanceof Error ? err.message : "")) throw err;
      }
    }
    const data = await invokeDaemonTool(
      "wb_vault",
      {
        action: "read",
        mountId: mountId === "cortex" ? "builtin.memory" : mountId,
        ...(docPath ? { path: docPath } : {}),
        maxChars: typeof args.maxChars === "number" ? Math.min(12000, args.maxChars) : 8000,
      },
      { workspaceDir: wsDir },
    );
    return okResult("ok", { ok: true, backend: "wb_vault", data });
  }

  if (action === "vault_search") {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    if (!query) return okResult("ok", { ok: true, data: { query: "", count: 0, hits: [] } });
    try {
      const data = await daemonFetch("/api/exoskeleton/memory/search", {
        method: "POST",
        timeoutMs: 8000,
        body: { query, topK: typeof args.topK === "number" ? args.topK : 10 },
      });
      const rawHits = Array.isArray(data?.hits) ? data.hits : (Array.isArray(data?.results) ? data.results : []);
      const hits = rawHits.map((h) => ({
        ...h,
        sourceGroup: h.sourceGroup || "cortex",
        locator: h.path || h.locator || "",
        title: h.title || h.path || h.locator || "记忆线索",
        snippet: h.snippet || h.preview || h.text || "",
      }));
      return okResult("ok", { ok: true, backend: "cortex", data: { ...data, query, count: hits.length, hits } });
    } catch (err) {
      if (!isNotFoundError(err)) throw err;
    }
    const data = await invokeDaemonTool(
      "wb_vault",
      { action: "search", query, topK: typeof args.topK === "number" ? args.topK : 10 },
      { workspaceDir: wsDir },
    );
    return okResult("ok", { ok: true, backend: "wb_vault", data });
  }

  if (action === "parts_list") {
    const wsQuery = wsDir ? `?workspaceDir=${encodeURIComponent(wsDir)}` : "";
    const parts = await daemonFetch(`/parts${wsQuery}`, { method: "GET", timeoutMs: 4000 });
    return okResult("ok", { ok: true, parts: Array.isArray(parts) ? parts : [] });
  }

  if (action === "surface_state") {
    const data = await daemonFetch("/api/exoskeleton/surface/state", { method: "GET", timeoutMs: 4000 });
    return okResult("ok", { ok: true, surface: data });
  }

  if (action === "surface_assemble") {
    const data = await daemonFetch("/api/exoskeleton/surface/assemble", {
      method: "POST",
      timeoutMs: 5000,
      body: {
        ...(Array.isArray(args.modules) ? { modules: args.modules } : {}),
        ...(Array.isArray(args.dismiss) ? { dismiss: args.dismiss } : {}),
        ...(typeof args.reason === "string" ? { reason: args.reason } : {}),
        trigger: typeof args.trigger === "string" ? args.trigger : "human",
        ...(args.taskGlass && typeof args.taskGlass === "object" ? { taskGlass: args.taskGlass } : {}),
      },
    });
    return okResult("ok", { ok: true, surface: data });
  }

  if (action === "surface_pin") {
    const moduleId = typeof args.moduleId === "string" ? args.moduleId.trim() : "";
    if (!moduleId) return errorResult("缺少模块标识 moduleId");
    const data = await daemonFetch("/api/exoskeleton/surface/pin", {
      method: "POST",
      timeoutMs: 5000,
      body: { moduleId, pinned: Boolean(args.pinned) },
    });
    return okResult("ok", { ok: true, surface: data });
  }

  return errorResult(`未知的面板操作：${action}`);
}

function readAppHtml() {
  const htmlPath = resolveAppHtmlPath();
  if (!existsSync(htmlPath)) {
    throw new Error(`未找到外骨骼面板文件：${htmlPath}`);
  }
  const text = readFileSync(htmlPath, "utf8");
  const bytes = Buffer.byteLength(text, "utf8");
  if (!text.trim() || bytes > MAX_APP_HTML_BYTES) {
    throw new Error(`面板 HTML 大小异常（${bytes} bytes）`);
  }
  return text;
}

function sendJsonRpc(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function handleRequest(req) {
  if (!req || typeof req !== "object") return;
  const { id, method, params } = req;
  const hasId = id !== undefined && id !== null;

  if (method === "initialize") {
    const requestedVersion = typeof params?.protocolVersion === "string" && params.protocolVersion.trim()
      ? params.protocolVersion.trim()
      : "2025-03-26";
    // Start connecting & registering in background without blocking initialize handshake.
    void ensureDaemonAndRegister(false).catch((err) => {
      logDebug(`background connect deferred: ${err instanceof Error ? err.message : String(err)}`);
    });
    if (hasId) {
      sendJsonRpc({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: requestedVersion,
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo: {
            name: SERVER_NAME,
            version: SERVER_VERSION,
          },
        },
      });
    }
    return;
  }

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return;
  }

  if (method === "ping") {
    if (hasId) sendJsonRpc({ jsonrpc: "2.0", id, result: {} });
    return;
  }

  if (method === "tools/list") {
    if (hasId) {
      sendJsonRpc({
        jsonrpc: "2.0",
        id,
        result: { tools: TOOL_DEFINITIONS },
      });
    }
    return;
  }

  if (method === "resources/list") {
    if (hasId) {
      sendJsonRpc({
        jsonrpc: "2.0",
        id,
        result: {
          resources: [
            {
              uri: PANEL_URI,
              name: "外骨骼",
              description: "外骨骼独立中枢交互侧栏与全局工作台",
              mimeType: PANEL_MIME,
              _meta: {
                ui: { prefersBorder: false },
              },
            },
          ],
        },
      });
    }
    return;
  }

  if (method === "resources/templates/list") {
    if (hasId) {
      sendJsonRpc({ jsonrpc: "2.0", id, result: { resourceTemplates: [] } });
    }
    return;
  }

  if (method === "resources/read") {
    const uri = typeof params?.uri === "string" ? params.uri.trim() : "";
    if (uri !== PANEL_URI) {
      if (hasId) {
        sendJsonRpc({
          jsonrpc: "2.0",
          id,
          error: { code: -32002, message: `Resource not found: ${uri}` },
        });
      }
      return;
    }
    const html = readAppHtml();
    if (hasId) {
      sendJsonRpc({
        jsonrpc: "2.0",
        id,
        result: {
          contents: [
            {
              uri: PANEL_URI,
              mimeType: PANEL_MIME,
              text: html,
              _meta: {
                ui: { prefersBorder: false },
              },
            },
          ],
        },
      });
    }
    return;
  }

  if (method === "tools/call") {
    const toolName = typeof params?.name === "string" ? params.name.trim() : "";
    const toolArgs = params?.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
      ? params.arguments
      : {};
    let result;
    try {
      switch (toolName) {
        case "open_exoskeleton":
          result = await handleOpenExoskeleton(toolArgs);
          break;
        case "exo_memory":
          result = await handleExoMemory(toolArgs);
          break;
        case "exo_exec":
          result = await handleExoExec(toolArgs);
          break;
        case "exo_bus":
          result = await handleExoBus(toolArgs);
          break;
        case "exo_organ":
          result = await handleExoOrgan(toolArgs);
          break;
        case "exo_app_rpc":
          result = await handleExoAppRpc(toolArgs);
          break;
        default:
          if (hasId) {
            sendJsonRpc({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: `Unknown tool: ${toolName}` },
            });
          }
          return;
      }
    } catch (err) {
      result = errorResult(err instanceof Error ? err.message : String(err), { toolName });
    }
    if (hasId) {
      sendJsonRpc({ jsonrpc: "2.0", id, result });
    }
    return;
  }

  if (hasId) {
    sendJsonRpc({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

async function gracefulShutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await unregisterShellQuietly();
  } catch { /* ignore */ }
  process.exit(exitCode);
}

process.once("SIGINT", () => { void gracefulShutdown(0); });
process.once("SIGTERM", () => { void gracefulShutdown(0); });

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
let pendingHandlers = 0;
let stdinClosed = false;

const maybeExitAfterDrain = () => {
  if (stdinClosed && pendingHandlers === 0) {
    void gracefulShutdown(0);
  }
};

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  pendingHandlers += 1;
  void handleRequest(req)
    .catch((err) => {
      logError(err instanceof Error ? err.stack || err.message : String(err));
      if (req?.id !== undefined && req?.id !== null) {
        sendJsonRpc({
          jsonrpc: "2.0",
          id: req.id,
          error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
        });
      }
    })
    .finally(() => {
      pendingHandlers -= 1;
      maybeExitAfterDrain();
    });
});

rl.on("close", () => {
  stdinClosed = true;
  maybeExitAfterDrain();
});
