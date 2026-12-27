/**
 * DSH webServer HTTP/SSE handler adapters for dsh-workbench-v2.
 * Delegates state, surface actions, tool invocation, part toggles, config, and model refresh.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { computeShellHash, normalizeRoleModelEntry, normalizeRoleModels, readUserConfig, writeUserConfig } from "./host-config.js";
import { normalizeWorkspaceKey, resolveMainWorkspace } from "./workspace-pool.js";

const REMOTE_APPROVALS_MIRROR_KEY = Symbol.for("dsh-workbench-v2.remote-approvals");

function listFallbackPendingApprovals(workspaceDir) {
  const mirror = globalThis[REMOTE_APPROVALS_MIRROR_KEY];
  if (!(mirror instanceof Map)) return [];
  const targetKey = workspaceDir ? normalizeWorkspaceKey(workspaceDir) : "";
  const out = [];
  for (const item of mirror.values()) {
    if (!item || item.status !== "pending") continue;
    if (item.triageStage === "coordinator") continue;
    if (targetKey) {
      const itemKey = typeof item.workspaceDir === "string" && item.workspaceDir.trim()
        ? normalizeWorkspaceKey(item.workspaceDir)
        : "";
      if (!itemKey || itemKey !== targetKey) continue;
    }
    out.push({
      approvalId: item.approvalId,
      sessionId: item.sessionId,
      ...(item.roleId ? { roleId: item.roleId } : {}),
      ...(item.ticketId ? { ticketId: item.ticketId } : {}),
      ...(item.workspaceDir ? { workspaceDir: item.workspaceDir } : {}),
      toolName: item.toolName,
      reason: item.reason,
      createdAt: item.createdAt,
      expiresAt: item.expiresAt ?? "",
    });
  }
  return out;
}

function sendJsonRes(res, status, body) {
  res.statusCode = status;
  res.setHeader?.("content-type", "application/json; charset=utf-8");
  res.setHeader?.("cache-control", "no-store");
  res.end?.(JSON.stringify(body));
}

async function readJsonReqBody(req) {
  if (req?.body !== undefined) {
    const parsed = typeof req.body === "string" ? (req.body.trim() ? JSON.parse(req.body) : {}) : req.body;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Request body must be a JSON object");
    return parsed;
  }
  let text = "";
  let bytes = 0;
  for await (const chunk of req) {
    const part = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    bytes += Buffer.byteLength(part, "utf8");
    if (bytes > 2 * 1024 * 1024) throw new Error("Request body too large");
    text += part;
  }
  const parsed = text.trim() ? JSON.parse(text) : {};
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Request body must be a JSON object");
  return parsed;
}

function listFsRoots() {
  if (process.platform !== "win32") return ["/"];
  const roots = [];
  for (let code = 65; code <= 90; code += 1) {
    const drive = `${String.fromCharCode(code)}:\\`;
    try {
      if (existsSync(drive)) roots.push(drive);
    } catch { /* ignore inaccessible drive */ }
  }
  return roots.length > 0 ? roots : ["C:\\"];
}

function buildQuickPaths() {
  const home = homedir();
  const quickPaths = [{ label: "用户主目录", path: home }];
  for (const [label, sub] of [["桌面", "Desktop"], ["文档", "Documents"]]) {
    const p = join(home, sub);
    try {
      if (existsSync(p) && statSync(p).isDirectory()) quickPaths.push({ label, path: p });
    } catch { /* ignore */ }
  }
  return quickPaths;
}

function listDirectoriesPayload(rawPath, activeWorkspaceDir) {
  const roots = listFsRoots();
  const quickPaths = buildQuickPaths();
  const requested = typeof rawPath === "string" ? rawPath.trim() : "";
  if (process.platform === "win32" && requested.toLowerCase() === "drives") {
    return {
      ok: true,
      path: "drives",
      parent: "",
      roots,
      quickPaths,
      entries: roots.map((r) => ({ name: r, path: r })),
    };
  }
  let targetDir = requested ? resolve(requested) : "";
  if (!targetDir) {
    const activeParent = typeof activeWorkspaceDir === "string" && activeWorkspaceDir.trim() ? dirname(resolve(activeWorkspaceDir.trim())) : "";
    try {
      if (activeParent && existsSync(activeParent) && statSync(activeParent).isDirectory()) targetDir = activeParent;
    } catch { /* ignore */ }
    if (!targetDir) targetDir = homedir();
  }
  let isDir = false;
  try { isDir = existsSync(targetDir) && statSync(targetDir).isDirectory(); } catch { isDir = false; }
  if (!isDir) {
    return { ok: false, status: 400, error: `目录不存在或不可访问：${targetDir}`, roots, quickPaths };
  }
  const entries = [];
  try {
    for (const dirent of readdirSync(targetDir, { withFileTypes: true })) {
      const fullPath = join(targetDir, dirent.name);
      let dirFlag = false;
      try {
        dirFlag = dirent.isDirectory() || (dirent.isSymbolicLink() && statSync(fullPath).isDirectory());
      } catch {
        dirFlag = false;
      }
      if (dirFlag) entries.push({ name: dirent.name, path: fullPath });
    }
  } catch { /* skip unreadable directory */ }
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const rawParent = dirname(targetDir);
  const parent = rawParent === targetDir ? (process.platform === "win32" ? "drives" : "") : rawParent;
  return { ok: true, path: targetDir, parent, roots, quickPaths, entries };
}

function parseModelCatalogFilter(rawCatalog) {
  if (!rawCatalog) return null;
  const blockedProviders = new Set();
  const allowedProviders = new Set();
  const blockedModels = new Set();
  let sawProviderPresence = false;

  // DSH 0.3.0-rc.2 `modelController.catalog()` shape:
  // `{ default, routableProviders: string[], groups: [{ id, name, models: [...] }], failures: [{ id, name, message }] }`
  if (
    typeof rawCatalog === "object" &&
    !Array.isArray(rawCatalog) &&
    (Array.isArray(rawCatalog.groups) || Array.isArray(rawCatalog.routableProviders) || Array.isArray(rawCatalog.failures))
  ) {
    for (const pid of Array.isArray(rawCatalog.routableProviders) ? rawCatalog.routableProviders : []) {
      if (typeof pid === "string" && pid.trim()) {
        sawProviderPresence = true;
        allowedProviders.add(pid.trim());
      }
    }
    for (const group of Array.isArray(rawCatalog.groups) ? rawCatalog.groups : []) {
      const pid = typeof group?.id === "string" ? group.id.trim() : "";
      if (!pid) continue;
      const models = Array.isArray(group.models) ? group.models : [];
      if (models.length > 0) {
        sawProviderPresence = true;
        allowedProviders.add(pid);
      }
      for (const m of models) {
        const mid = typeof m?.id === "string" ? m.id.trim() : "";
        if (!mid) continue;
        if (m.configured === false || m.available === false || m.routable === false || m.enabled === false || m.disabled === true) {
          blockedModels.add(`${pid}/${mid}`);
        }
      }
    }
    for (const fail of Array.isArray(rawCatalog.failures) ? rawCatalog.failures : []) {
      const pid = typeof fail?.id === "string" ? fail.id.trim() : "";
      if (pid && !allowedProviders.has(pid)) blockedProviders.add(pid);
    }
    return { blockedProviders, allowedProviders, blockedModels, sawProviderPresence };
  }

  const items = Array.isArray(rawCatalog)
    ? rawCatalog
    : Array.isArray(rawCatalog.providers) || Array.isArray(rawCatalog.models) || Array.isArray(rawCatalog.entries)
      ? [...(Array.isArray(rawCatalog.providers) ? rawCatalog.providers : []), ...(Array.isArray(rawCatalog.models) ? rawCatalog.models : []), ...(Array.isArray(rawCatalog.entries) ? rawCatalog.entries : [])]
      : (typeof rawCatalog === "object" ? Object.entries(rawCatalog).map(([id, val]) => (val && typeof val === "object" ? { id, ...val } : { id, available: val })) : []);
  if (!items.length) return null;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const provider = typeof item.provider === "string" && item.provider.trim()
      ? item.provider.trim()
      : (typeof item.providerId === "string" && item.providerId.trim()
        ? item.providerId.trim()
        : (typeof item.id === "string" && !item.model && !item.modelId ? item.id.trim() : ""));
    const modelId = typeof item.model === "string" && item.model.trim()
      ? item.model.trim()
      : (typeof item.modelId === "string" && item.modelId.trim()
        ? item.modelId.trim()
        : (provider && typeof item.id === "string" && item.id !== provider ? item.id.trim() : ""));
    const unroutable =
      item.configured === false ||
      item.available === false ||
      item.routable === false ||
      item.enabled === false ||
      item.disabled === true;
    if (provider) {
      if (modelId) {
        if (unroutable) blockedModels.add(`${provider}/${modelId}`);
        else { sawProviderPresence = true; allowedProviders.add(provider); }
      } else if (unroutable) {
        blockedProviders.add(provider);
      } else {
        sawProviderPresence = true;
        allowedProviders.add(provider);
      }
    }
  }
  return { blockedProviders, allowedProviders, blockedModels, sawProviderPresence };
}

function parseMaxWorkers(value) {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.floor(value);
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.trim());
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  }
  return undefined;
}

/** Disk truth for "this workspace already has a bound coordinator". Never mutates anything. */
function readBoundHostSessionId(wsDir) {
  if (typeof wsDir !== "string" || !wsDir.trim()) return "";
  try {
    const raw = JSON.parse(readFileSync(join(wsDir, ".workbench", "sessions.json"), "utf8").replace(/^\uFEFF/, ""));
    return raw && typeof raw.hostSessionId === "string" ? raw.hostSessionId.trim() : "";
  } catch {
    return "";
  }
}

export function createWebServerHandlers({
  pool,
  config,
  configPath,
  pkgRoot = "",
  loaderDir = "",
  bootShellHash = "",
  buildBootOpts,
  resolveApiBase,
  syncRuntimeEndpoint,
  resolveSessionRuntime,
  hostBridge,
  llmAdapterHandles,
  getLastHostSessionId,
  setLastHostSessionId,
  hostCtx,
}) {
  /** First paint must never read an empty shell while the kernel is still booting. */
  const awaitEntryReady = async (entry) => {
    if (entry?.startPromise) {
      try { await entry.startPromise; } catch { /* boot failure surfaces as empty state below */ }
    }
    return entry;
  };

  /** Disk hash of the built browser bundle; the kernel owns the implementation when reachable. */
  const clientBundleHash = () => {
    try {
      const fromKernel = pool.primary?.loader?.getKernel?.()?.getClientBundleHash?.();
      if (typeof fromKernel === "string") return fromKernel;
    } catch { /* fall through */ }
    return "";
  };

  /** shellDirty is only true when both fingerprints are real and actually differ. */
  const shellFingerprint = () => {
    const disk = computeShellHash(loaderDir);
    return {
      shellHash: bootShellHash,
      diskShellHash: disk,
      shellDirty: Boolean(bootShellHash) && Boolean(disk) && bootShellHash !== disk,
    };
  };

  /** Tell every open page that newer UI code is on disk; the client swaps it in place. */
  const broadcastClientReload = (reason) => {
    const payload = {
      event: "client.reload",
      clientBundleHash: clientBundleHash(),
      reason: String(reason || "manual"),
      at: new Date().toISOString(),
    };
    const reached = typeof pool.emitAll === "function" ? pool.emitAll("client.reload", payload) : 0;
    return { ...payload, reached };
  };

  return {
    ...(hostCtx ? { ctx: hostCtx } : {}),
    getState: async (_req, url) => {
      const entry = pool.resolveEntryForUrl(url);
      await awaitEntryReady(entry);
      const k = entry.loader.getKernel();
      const state = k?.getState ? k.getState() : { workspaceDir: pool.getActiveWorkspaceDir(), panels: [], parts: [] };
      if (state && typeof state === "object" && !Array.isArray(state.pendingApprovals)) {
        state.pendingApprovals = listFallbackPendingApprovals(state.workspaceDir || entry.workspaceDir);
      }
      return state;
    },
    listParts: async (_req, url) => {
      const entry = pool.resolveEntryForUrl(url);
      await awaitEntryReady(entry);
      return entry.loader.getKernel()?.listParts?.() ?? [];
    },
    handleSurface: (body, _req, url) =>
      pool.resolveEntryForUrl(url).loader.callTool(
        "wb_surface",
        { ...(body && typeof body === "object" ? body : {}), force: body?.force === true },
        { actor: "ui", role: "coordinator" },
      ),
    invokeTool: async (body, _req, url) => {
      const wsDir = typeof body.workspaceDir === "string" ? body.workspaceDir : url?.searchParams?.get("workspaceDir") || undefined;
      const sid = typeof body.sessionId === "string" ? body.sessionId : url?.searchParams?.get("sessionId") || undefined;
      const target = pool.resolveEntry({ workspaceDir: wsDir, sessionId: sid });
      await awaitEntryReady(target);
      const name = typeof body.name === "string" && body.name.trim()
        ? body.name.trim()
        : (typeof body.tool === "string" ? body.tool.trim() : "");
      const rawArgs = body.args && typeof body.args === "object" && !Array.isArray(body.args)
        ? body.args
        : (body.payload && typeof body.payload === "object" && !Array.isArray(body.payload) ? body.payload : {});
      const args = rawArgs;
      const actor = typeof body.actor === "string" ? body.actor : "external";
      const k = target.loader.getKernel?.();
      const boundRole = sid && typeof k?.resolveRoleForSession === "function" ? k.resolveRoleForSession(sid) : undefined;
      let role;
      let roleId;
      if (boundRole) {
        role = boundRole.category;
        roleId = boundRole.id;
      } else if (body.role !== undefined || body.roleId !== undefined) {
        role = typeof body.role === "string" ? body.role.trim() : "";
        roleId = typeof body.roleId === "string" && body.roleId.trim() ? body.roleId.trim() : undefined;
      } else {
        role = "coordinator";
      }
      return {
        ok: true,
        workspaceDir: target.workspaceDir,
        data: await target.loader.callTool(name, args, { actor, role, ...(roleId ? { roleId } : {}), ...(sid ? { sessionId: sid } : {}) }),
      };
    },
    onClientsChanged: (count) => pool.setActiveClients(count),
    emitEvent: (event, payload, url) => {
      const chassis = pool.resolveEntryForUrl(url).loader.getKernel()?.getChassis?.();
      if (chassis && typeof chassis.emit === "function") chassis.emit(event, payload);
    },
    onEvent: (listener) =>
      pool.subscribeAllEvents((ev, payload, wsDir) => listener(ev, payload, wsDir ? normalizeWorkspaceKey(wsDir) : "")),
    resolveWorkspaceKey: (url) => normalizeWorkspaceKey(pool.resolveEntryForUrl(url).workspaceDir),
    extraRoutes: () => {
      const primaryRoutes = pool.primary.loader.getKernel()?.getRoutes?.() ?? [];
      const mapped = primaryRoutes.map((route) => ({
        suffix: route.suffix,
        ...(route.kind ? { kind: route.kind } : {}),
        handler: async (routeCtx) => {
          const entry = pool.resolveEntryForUrl(routeCtx.url);
          await awaitEntryReady(entry);
          const targetKernel = entry.loader.getKernel();
          const matched = targetKernel?.getRoutes?.().find((r) => r.suffix === route.suffix);
          if (matched) return matched.handler(routeCtx);
          return route.handler(routeCtx);
        },
      }));
      if (!mapped.some((r) => r.suffix === "/fs-dirs")) {
        mapped.push({
          suffix: "/fs-dirs",
          kind: "exact",
          handler: async ({ req, res, url }) => {
            const method = String(req?.method ?? "GET").toUpperCase();
            if (method === "GET") {
              const rawPath = url?.searchParams?.get("path") ?? "";
              const out = listDirectoriesPayload(rawPath, pool.getActiveWorkspaceDir());
              sendJsonRes(res, out.ok ? 200 : (out.status || 400), out);
              return;
            }
            if (method === "POST") {
              const body = await readJsonReqBody(req);
              const action = typeof body.action === "string" ? body.action.trim().toLowerCase() : "list";
              if (action === "mkdir") {
                const rawPath = typeof body.path === "string" ? body.path.trim() : "";
                const parentPath = typeof body.parentPath === "string" ? body.parentPath.trim() : "";
                const name = typeof body.name === "string" ? body.name.trim() : "";
                let targetPath = "";
                if (rawPath) {
                  targetPath = resolve(rawPath);
                } else if (parentPath && name) {
                  if (name === "." || name === ".." || /[\\/]/.test(name)) {
                    sendJsonRes(res, 400, { ok: false, error: "目录名称不能包含路径分隔符或上级跳转" });
                    return;
                  }
                  targetPath = join(resolve(parentPath), name);
                } else {
                  sendJsonRes(res, 400, { ok: false, error: "创建目录需要提供 path 或 parentPath + name" });
                  return;
                }
                mkdirSync(targetPath, { recursive: true });
                if (!statSync(targetPath).isDirectory()) {
                  sendJsonRes(res, 400, { ok: false, error: `路径不是有效目录：${targetPath}` });
                  return;
                }
                sendJsonRes(res, 200, { ok: true, path: targetPath });
                return;
              }
              const rawPath = typeof body.path === "string" ? body.path : "";
              const out = listDirectoriesPayload(rawPath, pool.getActiveWorkspaceDir());
              sendJsonRes(res, out.ok ? 200 : (out.status || 400), out);
              return;
            }
            res.setHeader?.("allow", "GET, POST");
            sendJsonRes(res, 405, { ok: false, error: `Method ${method} not allowed` });
          },
        });
      }
      return mapped;
    },
    getConfig: async () => {
      // First paint may race the kernel boot; the disk hash must reflect a booted kernel's view.
      await awaitEntryReady(pool.primary);
      const llmSvc = hostBridge.resolveLlmService();
      const mc = hostBridge.resolveModelController?.();
      const sc = hostBridge.resolveSessionController?.();
      const readCatalog = typeof mc?.catalog === "function"
        ? () => mc.catalog()
        : (typeof sc?.modelCatalog === "function" ? () => sc.modelCatalog() : null);
      let rawCatalog = null;
      let catalogFilter = null;
      if (readCatalog) {
        try {
          rawCatalog = await Promise.race([
            Promise.resolve(readCatalog()),
            new Promise((resolveTimeout) => setTimeout(() => resolveTimeout(null), 1500)),
          ]);
          catalogFilter = parseModelCatalogFilter(rawCatalog);
        } catch { rawCatalog = null; catalogFilter = null; }
      }
      // Reuse model lists already resolved by DSH 0.3.0-rc.2 `modelController.catalog().groups`
      // so `/config` avoids calling `llm.listModels()` twice per provider.
      const preloadedModelsByProvider = new Map();
      if (rawCatalog && typeof rawCatalog === "object" && Array.isArray(rawCatalog.groups)) {
        for (const g of rawCatalog.groups) {
          const gid = typeof g?.id === "string" ? g.id.trim() : "";
          if (gid && Array.isArray(g.models)) preloadedModelsByProvider.set(gid, g.models);
        }
      }
      let hostLlmProviders = [];
      const registeredModelsCount = {};
      const availableModelGroups = [];
      try {
        if (typeof llmSvc?.listProviders === "function") hostLlmProviders = llmSvc.listProviders();
        const orderedProviders = [];
        const seenProviders = new Set();
        for (const p of Array.isArray(hostLlmProviders) ? hostLlmProviders : []) {
          const pid = typeof p === "string" ? p.trim() : typeof p?.id === "string" ? p.id.trim() : "";
          const pname = typeof p === "object" && typeof p?.name === "string" ? p.name.trim() : pid;
          if (!pid || seenProviders.has(pid)) continue;
          if (catalogFilter && !llmAdapterHandles.has(pid)) {
            if (catalogFilter.blockedProviders.has(pid)) continue;
            if (catalogFilter.sawProviderPresence && !catalogFilter.allowedProviders.has(pid)) continue;
          }
          seenProviders.add(pid);
          orderedProviders.push({ id: pid, name: pname || pid });
        }
        for (const pid of llmAdapterHandles.keys()) {
          if (typeof pid !== "string" || !pid.trim() || seenProviders.has(pid)) continue;
          seenProviders.add(pid);
          orderedProviders.push({ id: pid, name: pid });
        }
        if ((preloadedModelsByProvider.size > 0 || typeof llmSvc?.listModels === "function") && orderedProviders.length > 0) {
          const results = await Promise.all(
            orderedProviders.map(async (prov) => {
              if (preloadedModelsByProvider.has(prov.id)) {
                return { prov, list: preloadedModelsByProvider.get(prov.id) };
              }
              if (typeof llmSvc?.listModels !== "function") return { prov, list: [] };
              try {
                const list = await Promise.race([
                  Promise.resolve(llmSvc.listModels(prov.id)),
                  new Promise((resolve) => setTimeout(() => resolve([]), 1500)),
                ]);
                return { prov, list: Array.isArray(list) ? list : [] };
              } catch {
                return { prov, list: [] };
              }
            }),
          );
          for (const { prov, list } of results) {
            if (llmAdapterHandles.has(prov.id)) registeredModelsCount[prov.id] = list.length;
            const validModels = [];
            for (const m of list) {
              if (!m || typeof m.id !== "string" || !m.id.trim()) continue;
              const id = m.id.trim();
              if (catalogFilter?.blockedModels.has(`${prov.id}/${id}`)) continue;
              const name = typeof m.name === "string" && m.name.trim() ? m.name.trim() : id;
              const badgeText = m.badge && typeof m.badge.text === "string" && m.badge.text.trim() ? m.badge.text.trim() : "";
              validModels.push({ provider: prov.id, id, name, ...(badgeText ? { badge: badgeText } : {}) });
            }
            if (validModels.length > 0) {
              availableModelGroups.push({
                provider: prov.id,
                providerName: prov.name || prov.id,
                models: validModels,
              });
            }
          }
        }
      } catch { /* ignore */ }
      const userCfg = readUserConfig(configPath);
      const rt = resolveSessionRuntime();
      const unavailableModels = typeof rt?.getRejectedModels === "function" ? rt.getRejectedModels() : [];
      const shell = shellFingerprint();
      const roleConfinementProbe = typeof hostBridge.probeRoleConfinement === "function"
        ? hostBridge.probeRoleConfinement()
        : undefined;
      return {
        ...userCfg,
        maxConcurrentWorkers: userCfg.maxConcurrentWorkers ?? config.maxConcurrentWorkers ?? 2,
        workspaceDir: pool.getActiveWorkspaceDir(),
        activeWorkspaces: pool.listWorkspaces(),
        lastSessionId: getLastHostSessionId(),
        sessionControllerReady: Boolean(rt),
        llmReady: Boolean(llmSvc && typeof llmSvc.registerAdapter === "function"),
        ...(roleConfinementProbe ? { roleConfinementReady: roleConfinementProbe.ok, roleConfinementProbe } : {}),
        registeredLlmProviders: [...llmAdapterHandles.keys()],
        registeredModelsCount,
        availableModelGroups,
        unavailableModels,
        hostLlmProviders,
        llmSyncErrors: hostBridge.getLastLlmSyncErrors(),
        apiBase: resolveApiBase(),
        configPath,
        /* Two-tier hot swap: the bundle can always be replaced in place; the shell cannot. */
        ...shell,
        clientBundleHash: clientBundleHash(),
      };
    },
    async togglePart(body) {
      const partId = typeof body.partId === "string" ? body.partId.trim() : "";
      const enabled = Boolean(body.enabled);
      if (!partId) throw new Error("partId is required");
      const cur = readUserConfig(configPath);
      const set = new Set(cur.disabledParts);
      if (enabled) set.delete(partId); else set.add(partId);
      const next = { ...cur, disabledParts: [...set] };
      writeUserConfig(configPath, next);
      await pool.reloadAll((wsDir) => buildBootOpts(wsDir, next, wsDir === pool.primary.workspaceDir));
      const k = pool.resolveEntry().loader.getKernel();
      broadcastClientReload(`part-toggle:${partId}`);
      return { ok: true, partId, enabled, parts: k ? k.listParts() : [] };
    },
    async updateConfig(body) {
      const cur = readUserConfig(configPath);
      const maxWorkers = parseMaxWorkers(body.maxConcurrentWorkers);
      const next = {
        ...cur,
        ...(body.roleModels && typeof body.roleModels === "object" ? { roleModels: normalizeRoleModels(body.roleModels) } : {}),
        ...(Array.isArray(body.externalRouters) ? { externalRouters: body.externalRouters } : {}),
        ...(typeof body.workspaceDir === "string" && body.workspaceDir.trim() ? { workspaceDir: body.workspaceDir.trim() } : {}),
        ...(maxWorkers !== undefined ? { maxConcurrentWorkers: maxWorkers } : {}),
      };
      if (next.workspaceDir) {
        pool.setActiveWorkspaceDir(next.workspaceDir);
        syncRuntimeEndpoint?.();
      }
      writeUserConfig(configPath, next);
      await pool.reloadAll((wsDir) => buildBootOpts(wsDir, next, wsDir === pool.primary.workspaceDir));
      if (body.seedDropin === true) pool.resolveEntry().loader.getKernel()?.seedDropinExamples?.();
      broadcastClientReload("config-updated");
      return { ok: true, config: next, workspaceDir: pool.getActiveWorkspaceDir() };
    },
    /**
     * Human/CLI reload entry: report staleness, hot-swap the browser bundle, or refuse honestly.
     * A process restart is deliberately NOT performed here — that belongs to host-reloader.
     */
    async reloadHost(body, _request, url) {
      const previewKey = name => /^dry[-_ ]?run$/i.test(name.trim());
      if ((body !== undefined && (!body || typeof body !== "object" || Array.isArray(body))) ||
          Object.keys(body || {}).some(k => k !== "dryRun" && previewKey(k)) ||
          [...(url?.searchParams?.keys() ?? [])].some(previewKey) ||
          (body?.dryRun !== undefined && typeof body.dryRun !== "boolean")) {
        return { ok: false, executed: false, error: "invalid-dry-run", detail: "预演请在 JSON 正文传入布尔值 dryRun，未执行操作。" };
      }
      const raw = typeof body?.mode === "string" ? body.mode.trim().toLowerCase() : "auto";
      if ((body?.mode !== undefined && typeof body.mode !== "string") ||
          !["auto", "hot", "restart", "status", "cancel"].includes(raw)) {
        return { ok: false, executed: false, error: "invalid-reload-mode", detail: "请选择 auto、hot、restart、status 或 cancel。" };
      }
      const mode = raw;
      const shell = shellFingerprint();
      const hash = clientBundleHash();
      if (body?.dryRun === true) {
        // This route is also installed when the restart controller is absent.
        // Do not even emit reload.status for a preview.
        const hot = mode === "hot" || (mode === "auto" && !shell.shellDirty);
        const plan = { mode, ...shell, dryRunVersion: 1, dryRun: true, executed: false, action: "preview",
          scope: "all-workspaces", clientBundleHash: hash, hotReady: Boolean(hash),
          kernelReloadAvailable: Boolean(configPath && typeof pool.reloadAll === "function"),
          broadcast: false, kernelReloaded: false, tier: hot ? "hot" : null,
          warnings: ["此入口只支持工作区和网页热更新，无法更新中枢常驻的项目协作模块。"] };
        if (mode === "status") return { ...plan, ok: true };
        if (mode === "cancel") return { ...plan, ok: false, cancelled: false,
          error: "备用入口无法确认或取消主机重启，请从原主机查看状态。" };
        if (!hot) return { ...plan, ok: false, tier: "restart", needsHostReloader: true,
          error: "备用入口无法预演主机重启，请使用 host-reloader。" };
        if (!hash) return { ...plan, ok: false, error: "尚未找到网页构建产物，无法热更新。" };
        return { ...plan, ok: true };
      }
      if (mode === "status") {
        const status = { ok: true, mode, dryRunVersion: 1, clientBundleHash: hash, ...shell, hotReady: Boolean(hash) };
        try { pool.emitAll?.("reload.status", { event: "reload.status", ...status, at: new Date().toISOString() }); } catch { /* best effort */ }
        return status;
      }
      if (mode === "hot" || (mode === "auto" && !shell.shellDirty)) {
        if (!hash) return { ok: false, mode, ...shell, error: "磁盘上还没有构建产物：请先跑 npm run build" };
        if (configPath) {
          const diskCfg = readUserConfig(configPath);
          await pool.reloadAll((wsDir) => buildBootOpts(wsDir, diskCfg, wsDir === pool.primary.workspaceDir));
        }
        const sent = broadcastClientReload(mode === "hot" ? "manual-hot" : "auto-hot");
        return { ok: true, mode, ...shell, clientBundleHash: hash, kernelReloaded: Boolean(configPath), broadcast: true, reached: sent.reached, at: sent.at };
      }
      if (mode === "restart") {
        return {
          ok: false, mode, ...shell, clientBundleHash: hash, needsHostReloader: true,
          error: "进程重启由 host-reloader（双空闲静默自启）提供，本入口只报告状态、不抢焦点也不强杀宿主",
        };
      }
      if (mode === "cancel") {
        return { ok: false, mode, ...shell, error: "当前没有待执行的静默重启" };
      }
      // auto + shellDirty: the only honest answer is "a restart is needed, and it is not ours to do".
      return {
        ok: false, mode, ...shell, clientBundleHash: hash, needsHostReloader: true,
        error: "静态外壳已变更（shellDirty），仅热更浏览器包不足以生效；请等 host-reloader 在双空闲后静默自启",
      };
    },
    async refreshModels(body, _req, url) {
      if (configPath) {
        const diskCfg = readUserConfig(configPath);
        await pool.reloadAll((wsDir) => buildBootOpts(wsDir, diskCfg, wsDir === pool.primary.workspaceDir));
      }
      const target = pool.resolveEntry({
        workspaceDir: typeof body?.workspaceDir === "string" ? body.workspaceDir : url?.searchParams?.get("workspaceDir") || undefined,
        sessionId: typeof body?.sessionId === "string" ? body.sessionId : url?.searchParams?.get("sessionId") || undefined,
      });
      const kernel = target.loader.getKernel();
      const profileId = typeof body?.profileId === "string" && body.profileId.trim() ? body.profileId.trim() : undefined;
      const counts = (await kernel?.refreshExternalModels?.(profileId)) ?? {};
      return { ok: true, counts };
    },
    async bindProject(body, _req, url) {
      const rt = resolveSessionRuntime();
      const wantSpawn = body?.spawn === true || body?.reincarnate === true;
      const rawSid = typeof body?.sessionId === "string" && body.sessionId.trim() ? body.sessionId.trim() : "";
      const urlWs = url?.searchParams?.get?.("workspaceDir")?.trim() || "";
      const explicitWs = typeof body?.workspaceDir === "string" && body.workspaceDir.trim()
        ? body.workspaceDir.trim()
        : urlWs;
      let isExternal = !wantSpawn && (body?.external === true || rawSid.startsWith("external:"));
      let liveAgent = !wantSpawn && !isExternal ? hostBridge.findLiveAgent(rawSid || undefined) : null;
      const liveSid = typeof liveAgent?.session?.id === "string" && liveAgent.session.id.trim() ? liveAgent.session.id.trim() : "";
      const liveCwd = resolveMainWorkspace(liveAgent?.session?.cwd ?? liveAgent?.session?.header?.cwd);
      // findLiveAgent may fall back to another live session; only trust its cwd when it is truly ours.
      const liveAgentMatches = !rawSid || (typeof liveAgent?.session?.id === "string" && liveAgent.session.id.trim() === rawSid);
      // Without an explicit workspaceDir the bind may only re-target the currently active
      // project; a session whose liveCwd points elsewhere must not silently hijack another one.
      const requestedWs = explicitWs ? resolveMainWorkspace(explicitWs) : pool.getActiveWorkspaceDir();

      let sid = "";
      let force = body?.force === true;
      let coordModel;
      let previousSessionId = null;

      if (wantSpawn) {
        if (!rt || typeof rt.spawn !== "function") {
          throw new Error("宿主会话控制器（sessionController）尚未就绪，无法自动拉起主控会话");
        }
        previousSessionId = readBoundHostSessionId(requestedWs) || null;
        const diskCfg = configPath ? readUserConfig(configPath) : null;
        coordModel = normalizeRoleModelEntry(diskCfg?.roleModels?.coordinator ?? config?.roleModels?.coordinator);
        const wsName = requestedWs.split(/[\\/]+/).filter(Boolean).pop() || "工作区";
        const title = typeof body?.title === "string" && body.title.trim()
          ? body.title.trim()
          : (previousSessionId ? `[主控转生] ${wsName}` : `[主控] ${wsName}`);
        const spawned = await rt.spawn({
          roleId: "coordinator",
          cwd: requestedWs,
          title,
          ...(coordModel ? { model: coordModel } : {}),
        });
        const spawnedSid = typeof spawned?.sessionId === "string" ? spawned.sessionId.trim() : "";
        if (!spawnedSid) throw new Error("自动创建主控会话未返回有效 sessionId");
        sid = spawnedSid;
        isExternal = false;
        force = true;
        liveAgent = hostBridge.findLiveAgent(sid);
      } else {
        sid = isExternal
          ? (rawSid || "external:client")
          : (rawSid || liveSid || getLastHostSessionId() || `dsh-human-${Date.now()}`);
      }

      // Read-only protection: a plain /bind must never steal an existing coordinator or silently
      // cross project boundaries. Takeover requires an explicit force:true.
      const boundHost = readBoundHostSessionId(requestedWs);
      const crossProject = !wantSpawn && !explicitWs && liveAgentMatches && Boolean(liveCwd) &&
        normalizeWorkspaceKey(liveCwd) !== normalizeWorkspaceKey(requestedWs);
      if (!force && ((boundHost && boundHost !== sid) || crossProject)) {
        return {
          ok: false,
          blocked: true,
          reason: "already_bound",
          hostSessionId: boundHost || null,
          workspaceDir: requestedWs,
        };
      }
      const wsDir = pool.setActiveWorkspaceDir(requestedWs);
      const entry = pool.ensureWorkspace(wsDir);
      if (entry.startPromise) await entry.startPromise;
      const kernel = entry.loader.getKernel();
      if (rt) kernel?.getChassis?.()?.registerRuntime?.(rt);
      if (!isExternal) setLastHostSessionId(sid);
      pool.bindSessionWorkspace(sid, wsDir);
      syncRuntimeEndpoint?.();
      const orch = kernel?.getOrchestrator?.();
      if (!orch) throw new Error("会话编排零件（session-orchestrator）未启用");
      const res = await orch.ensure({ sessionId: sid, ...(coordModel ? { model: coordModel } : {}) });
      if (!liveAgent && !isExternal) liveAgent = hostBridge.findLiveAgent(sid);
      const confinement = liveAgent
        ? hostBridge.applyConfinementOnce(kernel, liveAgent, "coordinator")
        : { applied: false, alreadyConfined: false, denied: [], skipped: [] };

      const recoverySummary = typeof res?.recoverySummary === "string" ? res.recoverySummary : "";
      if (wantSpawn) {
        const customPrompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
        if (typeof rt.send === "function" && (customPrompt || body?.wake === true)) {
          const wsName = wsDir.split(/[\\/]+/).filter(Boolean).pop() || "工作区";
          const wakeText = customPrompt || (previousSessionId
            ? `[主控转生交接] 你是刚转生接棒的新主控会话（上下文全新干净，旧会话已归档）。当前台面磁盘恢复摘要：${recoverySummary || "空白开局"}。请用两三句话向用户报到并确认当前台面进度。`
            : `[主控就位] 已为工程 ${wsName} 自动开启主控会话（台面状态：${recoverySummary || "空白开局"}）。请简短报到。`);
          try { await rt.send(sid, wakeText, "queue"); } catch { /* best-effort */ }
        }

        try {
          pool.emitAll?.("coordinator.reincarnated", {
            event: "coordinator.reincarnated",
            sessionId: sid,
            previousSessionId,
            workspaceDir: wsDir,
            recoverySummary,
            reason: typeof body?.reason === "string" && body.reason.trim()
              ? body.reason.trim()
              : (previousSessionId ? "reincarnate" : "spawn"),
            at: new Date().toISOString(),
          });
        } catch { /* best-effort broadcast */ }
      }

      return {
        ok: res.ok,
        external: isExternal,
        sessionId: sid,
        workspaceDir: wsDir,
        sessionControllerReady: Boolean(rt),
        confined: {
          applied: Boolean(confinement.applied),
          alreadyConfined: Boolean(confinement.alreadyConfined),
          deniedCount: Array.isArray(confinement.denied) ? confinement.denied.length : 0,
        },
        ...(wantSpawn ? {
          spawned: true,
          reincarnated: Boolean(previousSessionId),
          previousSessionId,
          recoverySummary,
        } : {}),
        result: res,
      };
    },
  };
}
