/**
 * DSH home/config persistence, manifest tool loading, and native sessionController adapter.
 */
import { randomUUID, createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const CORDIS_ROOT = Symbol.for("cordis.root");

/** Resolve Cordis root context safely without touching the removed string `ctx.root` getter. */
export function getRootCtx(ctx) {
  if (!ctx || typeof ctx !== "object") return null;
  if (ctx[CORDIS_ROOT]) return ctx[CORDIS_ROOT];
  if (typeof ctx.get === "function") return ctx;
  if (Object.prototype.hasOwnProperty.call(ctx, "root")) return ctx.root ?? ctx;
  return ctx;
}

/** Safely look up a host service from Cordis root/current context without triggering missing-inject throws. */
export function getHostService(ctx, name) {
  if (!ctx || !name) return null;
  try {
    const root = getRootCtx(ctx);
    if (root && typeof root.get === "function") {
      const fromRoot = root.get(name);
      if (fromRoot !== undefined && fromRoot !== null) return fromRoot;
    }
  } catch { /* ignore */ }
  try {
    if (typeof ctx.get === "function") {
      const direct = ctx.get(name);
      if (direct !== undefined && direct !== null) return direct;
    }
  } catch { /* ignore */ }
  return null;
}

export function resolveDshRoot(env = process.env) {
  const explicit = env.DSH_HOME?.trim();
  return explicit ? resolve(explicit) : join(homedir(), ".dsh");
}

export function resolveWorkbenchHome(explicitHome, env = process.env) {
  if (typeof explicitHome === "string" && explicitHome.trim()) return resolve(explicitHome.trim());
  const fromEnv = env.DSH_WORKBENCH_HOME?.trim();
  if (fromEnv) return resolve(fromEnv);
  return join(resolveDshRoot(env), "workbench-v2");
}

/**
 * Concatenated sha256 of every `loader/*.js` file: the static shell fingerprint.
 * A disk value that differs from the boot-time value means only a restart can pick it up.
 */
export function computeShellHash(loaderDir) {
  if (typeof loaderDir !== "string" || !loaderDir.trim() || !existsSync(loaderDir)) return "";
  try {
    const files = readdirSync(loaderDir)
      .filter((name) => name.endsWith(".js") && !name.includes(".test."))
      .sort();
    const parts = files.map((name) => `${name}\n${readFileSync(join(loaderDir, name), "utf8").replace(/\r\n/g, "\n")}`);
    if (!parts.length) return "";
    return createHash("sha256").update(parts.join("\n"), "utf8").digest("hex").slice(0, 12);
  } catch {
    return "";
  }
}

export async function loadDefineTool() {
  try {
    const mod = await import("@deepseek-ai/dsh-tools");
    if (typeof mod?.defineTool === "function") return mod.defineTool;
  } catch { /* fallback below */ }
  const resourceDirs = [];
  if (typeof process.resourcesPath === "string" && process.resourcesPath.trim()) resourceDirs.push(process.resourcesPath.trim());
  if (typeof process.execPath === "string" && process.execPath.trim()) resourceDirs.push(join(dirname(process.execPath), "resources"));
  for (const resDir of resourceDirs) {
    for (const seg of ["app.asar", "app.asar.unpacked", "app"]) {
      const entry = join(resDir, seg, "dsh", "node_modules", "@deepseek-ai", "dsh-tools", "lib", "index.js");
      if (!existsSync(entry)) continue;
      try {
        const mod = await import(pathToFileURL(entry).href);
        if (typeof mod?.defineTool === "function") return mod.defineTool;
      } catch { /* try next */ }
    }
  }
  return null;
}

function normalizeArrayItems(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { type: "string" };
  if (Array.isArray(raw.oneOf) && raw.oneOf.length > 0) {
    return { ...raw, oneOf: raw.oneOf.map((branch) => normalizeArrayItems(branch)) };
  }
  const type = typeof raw.type === "string" && raw.type.trim() ? raw.type.trim() : "";
  if (!type || type === "json") return { type: "string" };
  const out = { ...raw, type };
  if (type === "object" && out.additionalProperties === undefined) out.additionalProperties = true;
  if (type === "array") out.items = normalizeArrayItems(out.items);
  return out;
}

export function toDshParameters(params = {}) {
  const out = {};
  for (const [key, spec] of Object.entries(params)) {
    if (!spec || typeof spec !== "object") continue;
    const entry = { type: spec.type, description: spec.description };
    if (spec.required === true) entry.required = true;
    if (spec.type === "array") entry.items = normalizeArrayItems(spec.items);
    if (spec.type === "object") entry.additionalProperties = true;
    out[key] = entry;
  }
  return out;
}

export function readManifestTools(pkgRoot) {
  const manifestPath = join(pkgRoot, "parts-manifest.json");
  if (!existsSync(manifestPath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
    return Array.isArray(parsed.tools) ? parsed.tools : [];
  } catch { return []; }
}

export function normalizeRoleModelEntry(raw) {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const slash = trimmed.indexOf("/");
    if (slash > 0 && slash < trimmed.length - 1) {
      return { provider: trimmed.slice(0, slash).trim(), model: trimmed.slice(slash + 1).trim() };
    }
    return { model: trimmed };
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw) && typeof raw.model === "string" && raw.model.trim()) {
    return {
      ...(typeof raw.provider === "string" && raw.provider.trim() ? { provider: raw.provider.trim() } : {}),
      model: raw.model.trim(),
      ...(typeof raw.reasoningEffort === "string" && raw.reasoningEffort.trim()
        ? { reasoningEffort: raw.reasoningEffort.trim() }
        : {}),
    };
  }
  return undefined;
}

export function normalizeRoleModels(rawMap) {
  if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) return {};
  const out = {};
  for (const [roleId, rawVal] of Object.entries(rawMap)) {
    const cleanRole = typeof roleId === "string" ? roleId.trim() : "";
    if (!cleanRole) continue;
    const normalized = normalizeRoleModelEntry(rawVal);
    if (normalized) out[cleanRole] = normalized;
  }
  return out;
}

export function readUserConfig(configPath) {
  if (!configPath || !existsSync(configPath)) return { disabledParts: [], roleModels: {} };
  try {
    const raw = JSON.parse(readFileSync(configPath, "utf8"));
    const maxWorkers =
      typeof raw.maxConcurrentWorkers === "number" &&
      Number.isFinite(raw.maxConcurrentWorkers) &&
      raw.maxConcurrentWorkers >= 0
        ? Math.floor(raw.maxConcurrentWorkers)
        : undefined;
    return {
      disabledParts: Array.isArray(raw.disabledParts) ? raw.disabledParts.filter((x) => typeof x === "string") : [],
      roleModels: normalizeRoleModels(raw.roleModels),
      ...(maxWorkers !== undefined ? { maxConcurrentWorkers: maxWorkers } : {}),
      externalRouters: Array.isArray(raw.externalRouters) ? raw.externalRouters : undefined,
      corpusDirs: Array.isArray(raw.corpusDirs) ? raw.corpusDirs.filter((x) => typeof x === "string" && x.trim()) : undefined,
      memoryDir: typeof raw.memoryDir === "string" && raw.memoryDir.trim() ? raw.memoryDir.trim() : undefined,
      workspaceDir: typeof raw.workspaceDir === "string" && raw.workspaceDir.trim() ? raw.workspaceDir.trim() : undefined,
    };
  } catch { return { disabledParts: [], roleModels: {} }; }
}

export function writeUserConfig(configPath, data) {
  mkdirSync(dirname(configPath), { recursive: true });
  const tmp = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  renameSync(tmp, configPath);
}

export function isPidAlive(pid) {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && typeof err === "object" && err.code === "EPERM");
  }
}

function readEndpointJson(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function collectLiveInstances(prev, selfPid) {
  const instances = {};
  if (prev?.instances && typeof prev.instances === "object" && !Array.isArray(prev.instances)) {
    for (const [k, v] of Object.entries(prev.instances)) {
      if (!v || typeof v !== "object" || typeof v.apiBase !== "string" || !v.apiBase.trim()) continue;
      const p = typeof v.pid === "number" ? v.pid : Number(k);
      if (Number.isInteger(p) && p > 0 && p !== selfPid && !isPidAlive(p)) continue;
      instances[String(Number.isInteger(p) && p > 0 ? p : k)] = v;
    }
  }
  if (
    prev &&
    typeof prev.apiBase === "string" &&
    prev.apiBase.trim() &&
    typeof prev.pid === "number" &&
    Number.isInteger(prev.pid) &&
    prev.pid > 0 &&
    prev.pid !== selfPid &&
    isPidAlive(prev.pid) &&
    !instances[String(prev.pid)]
  ) {
    instances[String(prev.pid)] = {
      pid: prev.pid,
      apiBase: prev.apiBase,
      ...(typeof prev.origin === "string" ? { origin: prev.origin } : {}),
      workspaces: Array.isArray(prev.workspaces) ? prev.workspaces : [],
      activeWorkspaceDir: typeof prev.activeWorkspaceDir === "string" ? prev.activeWorkspaceDir : "",
      kind: typeof prev.kind === "string" ? prev.kind : "node",
      updatedAt: typeof prev.updatedAt === "string" ? prev.updatedAt : new Date().toISOString(),
    };
  }
  return instances;
}

export function persistRuntimeEndpoint(
  apiBase,
  origin,
  filePath = join(resolveWorkbenchHome(), "runtime-endpoint.json"),
  meta = {},
) {
  if (!apiBase) return;
  try {
    const prev = readEndpointJson(filePath);
    const instances = collectLiveInstances(prev, process.pid);
    const workspaces = Array.isArray(meta?.workspaces)
      ? [...new Set(meta.workspaces.filter((w) => typeof w === "string" && w.trim()).map((w) => resolve(w.trim())))]
      : [];
    const activeWorkspaceDir = typeof meta?.activeWorkspaceDir === "string" && meta.activeWorkspaceDir.trim()
      ? resolve(meta.activeWorkspaceDir.trim())
      : "";
    const kind = typeof meta?.kind === "string" && meta.kind.trim()
      ? meta.kind.trim()
      : (process.versions?.electron ? "electron" : "node");
    const prevSelf = instances[String(process.pid)];
    const sameSelf =
      prev?.apiBase === apiBase &&
      prev?.origin === origin &&
      prev?.pid === process.pid &&
      prevSelf?.apiBase === apiBase &&
      prevSelf?.origin === origin &&
      prevSelf?.activeWorkspaceDir === activeWorkspaceDir &&
      JSON.stringify(prevSelf?.workspaces ?? []) === JSON.stringify(workspaces) &&
      Object.keys(prev?.instances ?? {}).length === Object.keys(instances).length;
    if (sameSelf) return;

    const now = new Date().toISOString();
    instances[String(process.pid)] = {
      pid: process.pid,
      apiBase,
      origin,
      workspaces,
      activeWorkspaceDir,
      kind,
      updatedAt: now,
    };
    mkdirSync(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(
      tmp,
      JSON.stringify({ apiBase, origin, pid: process.pid, updatedAt: now, instances }, null, 2) + "\n",
      "utf8",
    );
    renameSync(tmp, filePath);
  } catch { /* best-effort */ }
}

export function removeRuntimeEndpoint(
  filePath = join(resolveWorkbenchHome(), "runtime-endpoint.json"),
  pid = process.pid,
) {
  try {
    const prev = readEndpointJson(filePath);
    if (!prev) return;
    const instances = collectLiveInstances(prev, pid);
    delete instances[String(pid)];
    const liveList = Object.values(instances).sort((a, b) =>
      String(b?.updatedAt || "").localeCompare(String(a?.updatedAt || "")),
    );
    if (liveList.length === 0) {
      if (prev.pid === pid || !isPidAlive(prev.pid)) {
        rmSync(filePath, { force: true });
      }
      return;
    }
    const top = liveList[0];
    const tmp = `${filePath}.${pid}.${Date.now()}.tmp`;
    writeFileSync(
      tmp,
      JSON.stringify(
        {
          apiBase: top.apiBase,
          ...(top.origin ? { origin: top.origin } : {}),
          pid: top.pid,
          updatedAt: top.updatedAt || new Date().toISOString(),
          instances,
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    renameSync(tmp, filePath);
  } catch { /* best-effort */ }
}

function extractPromptReply(res) {
  if (typeof res === "string") return res.trim();
  if (!res || typeof res !== "object") return "";
  for (const val of [res.reply, res.text, res.output, res.answer, res.message?.text]) {
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  const content = res.content ?? res.message?.content;
  if (typeof content === "string" && content.trim()) return content.trim();
  if (Array.isArray(content)) {
    const joined = content
      .map((b) => (typeof b === "string" ? b : typeof b?.text === "string" ? b.text : ""))
      .filter(Boolean)
      .join("\n")
      .trim();
    if (joined) return joined;
  }
  return "";
}

function extractAssistantReplyFromRecords(records) {
  if (!Array.isArray(records)) return { reply: "", model: undefined, provider: undefined };
  const ordered = records
    .map((rec, idx) => {
      const ev = rec && typeof rec === "object" && rec.event && typeof rec.event === "object" ? rec.event : rec;
      const seq = typeof ev?.seq === "number" ? ev.seq : (typeof rec?.seq === "number" ? rec.seq : null);
      return { rec, idx, seq };
    })
    .sort((a, b) => {
      if (a.seq !== null && b.seq !== null && a.seq !== b.seq) return b.seq - a.seq;
      return a.idx - b.idx;
    });
  for (const { rec } of ordered) {
    if (!rec || typeof rec !== "object") continue;
    const ev = rec.event && typeof rec.event === "object" ? rec.event : rec;
    const evType = ev.type ?? rec.type;
    const msg = ev.data?.message ?? ev.message ?? rec.data?.message ?? (evType === "assistant/message" ? ev.data : undefined);
    if (!msg || typeof msg !== "object") continue;
    const isAssistant = evType === "assistant/message" || msg.role === "assistant";
    if (!isAssistant) continue;
    let reply = "";
    if (Array.isArray(msg.content)) {
      reply = msg.content
        .filter((b) => b && typeof b === "object" && b.type === "text" && typeof b.text === "string")
        .map((b) => b.text)
        .filter((t) => t.trim().length > 0)
        .join("\n\n")
        .trim();
    } else if (typeof msg.content === "string") {
      reply = msg.content.trim();
    }
    if (!reply && typeof msg.text === "string") {
      reply = msg.text.trim();
    }
    if (!reply) continue;
    const src = msg.source && typeof msg.source === "object" ? msg.source : undefined;
    const model = typeof src?.model === "string" && src.model.trim() ? src.model.trim() : undefined;
    const provider = typeof src?.provider === "string" && src.provider.trim() ? src.provider.trim() : undefined;
    return { reply, model, provider };
  }
  return { reply: "", model: undefined, provider: undefined };
}

function extractEventErrorText(ev) {
  if (!ev || typeof ev !== "object") return "";
  const data = ev.data && typeof ev.data === "object" ? ev.data : ev;
  const err = data.error ?? ev.error;
  if (typeof err === "string" && err.trim()) return err.trim();
  if (err && typeof err === "object" && typeof err.message === "string" && err.message.trim()) return err.message.trim();
  const msg = data.message ?? ev.message;
  const content = msg && typeof msg === "object" ? msg.content : data.content ?? ev.content;
  if (typeof content === "string" && content.trim()) return content.trim();
  if (Array.isArray(content)) {
    const joined = content
      .map((b) => (typeof b === "string" ? b : typeof b?.text === "string" ? b.text : ""))
      .filter(Boolean)
      .join(" ")
      .trim();
    if (joined) return joined;
  }
  return typeof data.reason === "string" && data.reason.trim() ? data.reason.trim() : "";
}

function inspectTurnEvents(rawRecords, extraRecords, afterSeq, waitReason) {
  const hasExtra = Array.isArray(extraRecords) && extraRecords.length > 0;
  const combined = [];
  const seenSeqs = new Set();
  for (const rec of [...(Array.isArray(extraRecords) ? extraRecords : []), ...(Array.isArray(rawRecords) ? rawRecords : [])]) {
    if (!rec || typeof rec !== "object") continue;
    const ev = rec.event && typeof rec.event === "object" ? rec.event : rec;
    const seq = typeof ev?.seq === "number" ? ev.seq : (typeof rec?.seq === "number" ? rec.seq : null);
    if (seq !== null) {
      if (typeof afterSeq === "number" && seq <= afterSeq) continue;
      if (seenSeqs.has(seq)) continue;
      seenSeqs.add(seq);
    }
    combined.push({ rec, ev, seq, idx: combined.length });
  }
  combined.sort((a, b) => {
    if (a.seq !== null && b.seq !== null && a.seq !== b.seq) return a.seq - b.seq;
    return a.idx - b.idx;
  });

  let latestAssistantTextOrder = -1;
  let lastToolErrorOrder = -1;
  let lastToolError = "";
  let interrupted = waitReason === "aborted" || waitReason === "cancelled" || waitReason === "interrupted";
  const stepSummaries = [];

  for (let i = 0; i < combined.length; i += 1) {
    const { rec, ev, seq } = combined[i];
    const order = seq !== null ? seq : i;
    const evType = ev.type ?? rec.type ?? "";
    const msg = ev.data?.message ?? ev.message ?? rec.data?.message ?? (evType === "assistant/message" ? ev.data : undefined);

    if (evType === "assistant/message" || msg?.role === "assistant") {
      const hasText = Array.isArray(msg?.content)
        ? msg.content.some((b) => b && typeof b === "object" && b.type === "text" && typeof b.text === "string" && b.text.trim().length > 0)
        : (typeof msg?.content === "string" && msg.content.trim().length > 0) || (typeof msg?.text === "string" && msg.text.trim().length > 0);
      if (hasText) latestAssistantTextOrder = order;
      if (hasExtra && Array.isArray(msg?.content)) {
        for (const b of msg.content) {
          if (b && typeof b === "object" && (b.type === "tool-call" || b.type === "tool_use") && typeof b.name === "string") {
            stepSummaries.push(`call:${b.name}`);
          }
        }
      }
      continue;
    }

    if (evType === "tool/call" || evType === "tool_call") {
      const toolName = String(ev.data?.toolName ?? ev.data?.name ?? ev.toolName ?? ev.name ?? "tool");
      if (hasExtra) stepSummaries.push(`call:${toolName}`);
      continue;
    }

    if (evType === "tool/result" || evType === "tool_result" || evType === "tool/error" || evType === "tool_error") {
      const data = ev.data && typeof ev.data === "object" ? ev.data : ev;
      const toolName = String(data.toolName ?? data.message?.name ?? ev.toolName ?? ev.name ?? "");
      const isErr = Boolean(
        evType === "tool/error" ||
        evType === "tool_error" ||
        data.error !== undefined ||
        data.message?.isError === true ||
        ev.isError === true ||
        ev.error !== undefined ||
        data.ok === false ||
        ev.ok === false,
      );
      if (isErr) {
        const errText = extractEventErrorText(ev) || "工具调用失败";
        lastToolError = toolName ? `${toolName}: ${errText}` : errText;
        lastToolErrorOrder = order;
        stepSummaries.push(`error:${toolName || "tool"}:${lastToolError.slice(0, 80)}`);
      } else if (hasExtra && toolName) {
        stepSummaries.push(`ok:${toolName}`);
      }
      continue;
    }

    if (
      evType === "turn/interrupted" ||
      evType === "turn/cancelled" ||
      evType === "agent/interrupted" ||
      (evType === "turn/end" && (ev.data?.interrupted === true || ["interrupted", "cancelled", "aborted"].includes(String(ev.data?.reason ?? ""))))
    ) {
      interrupted = true;
    }
  }

  const unresolvedToolError = lastToolError && lastToolErrorOrder > latestAssistantTextOrder ? lastToolError : "";
  return {
    lastToolError: unresolvedToolError,
    interrupted,
    stepSummaries: stepSummaries.slice(-10),
  };
}

function isExplicitNotFoundError(err) {
  if (!err || typeof err !== "object") return false;
  const code = String(err.code ?? "").trim();
  const name = String(err.name ?? "").trim();
  const msg = String(err.message ?? "");
  return (
    code === "session/not-found" ||
    code === "SESSION_QUERY_SESSION_NOT_FOUND" ||
    name === "ApiSessionNotFound" ||
    /session\/not-found|SESSION_QUERY_SESSION_NOT_FOUND|not found/i.test(msg)
  );
}

function normalizePathKey(p) {
  if (typeof p !== "string" || !p.trim()) return "";
  const norm = resolve(p.trim()).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? norm.toLowerCase() : norm;
}

async function findMatchingWorkspace(registry, cwd) {
  if (!registry || !cwd) return null;
  const targetKey = normalizePathKey(cwd);
  if (!targetKey) return null;
  try {
    if (typeof registry.resolveByPath === "function") {
      const resolved = await Promise.resolve(registry.resolveByPath(cwd));
      if (resolved && resolved.id) return resolved;
    }
  } catch { /* fallback to findByPath / list */ }
  try {
    if (typeof registry.findByPath === "function") {
      const hit = await Promise.resolve(registry.findByPath(cwd));
      if (hit && hit.id) return hit;
    }
  } catch { /* fallback to list */ }
  let list = [];
  try {
    if (typeof registry.list === "function") list = await Promise.resolve(registry.list());
    else if (typeof registry.getAll === "function") list = await Promise.resolve(registry.getAll());
    else if (Array.isArray(registry.workspaces)) list = registry.workspaces;
    else if (registry.workspaces instanceof Map) list = [...registry.workspaces.values()];
  } catch { list = []; }
  if (!Array.isArray(list)) return null;
  for (const ws of list) {
    if (!ws || typeof ws !== "object") continue;
    const rawPath = ws.path ?? ws.directory ?? ws.root ?? ws.workspaceDir ?? ws.cwd;
    if (typeof rawPath === "string" && normalizePathKey(rawPath) === targetKey) {
      return ws;
    }
  }
  return null;
}

function isAbortSignalLike(value) {
  return Boolean(value && typeof value === "object" && typeof value.aborted === "boolean" && typeof value.addEventListener === "function");
}

function ensureAbortSignal(signal, fallbackTimeoutMs) {
  if (isAbortSignalLike(signal)) return signal;
  const ms = typeof fallbackTimeoutMs === "number" && Number.isFinite(fallbackTimeoutMs) && fallbackTimeoutMs > 0
    ? Math.floor(fallbackTimeoutMs)
    : 60_000;
  return AbortSignal.timeout(ms);
}

async function resolveSupportedReasoningEffort(llmSvc, provider, modelId, requestedEffort) {
  if (!requestedEffort) return undefined;
  if (!llmSvc || typeof llmSvc.resolveModelInfo !== "function" || !provider) return requestedEffort;
  try {
    const info = await Promise.resolve(llmSvc.resolveModelInfo(provider, modelId));
    if (!info || info.reasoning === undefined || info.reasoning === null) return undefined;
    if (Array.isArray(info.reasoning.efforts)) {
      const allowed = info.reasoning.efforts.some((e) => e === requestedEffort || e?.id === requestedEffort);
      if (!allowed) return undefined;
    }
    return requestedEffort;
  } catch {
    return requestedEffort;
  }
}

/** Wrap DSH's native `sessionController` into our generic AgentRuntimeDriver (`dsh.session`). */
export function createDshSessionRuntime(sc, onBeforeCreate, extraServices = {}) {
  if (!sc || typeof sc.create !== "function") return null;
  const readSurfaceEvents = typeof sc.events === "function" ? sc.events.bind(sc) : typeof sc.page === "function" ? sc.page.bind(sc) : null;
  const rejectedModels = new Set();
  return {
    id: "dsh.session",
    name: "DSH 原生会话",
    isAvailable: () => true,
    getRejectedModels: () => Array.from(rejectedModels),
    async spawn(opts) {
      const undoPending = typeof onBeforeCreate === "function" ? onBeforeCreate({ roleId: opts.roleId, cwd: opts.cwd }) : null;
      const registry =
        opts.roleId === "coordinator"
          ? (typeof extraServices?.getWorkspaceRegistry === "function"
              ? extraServices.getWorkspaceRegistry()
              : extraServices?.workspaceRegistry)
          : null;
      const matchedWs = opts.roleId === "coordinator" ? await findMatchingWorkspace(registry, opts.cwd) : null;
      let created;
      try {
        if (matchedWs?.id) {
          try {
            created = await sc.create({ workspaceId: matchedWs.id });
          } catch {
            created = await sc.create({ cwd: opts.cwd });
          }
          if (!created?.sessionId && !created?.id && !created?.session?.id) {
            created = await sc.create({ cwd: opts.cwd });
          }
        } else {
          created = await sc.create({ cwd: opts.cwd });
        }
      } catch (err) {
        if (typeof undoPending === "function") undoPending();
        throw err;
      }
      const sessionId = created?.sessionId ?? created?.id ?? created?.session?.id ?? "";
      if (!sessionId) {
        if (typeof undoPending === "function") undoPending();
        throw new Error("DSH sessionController.create returned no sessionId");
      }
      if (matchedWs && (!Array.isArray(matchedWs.sessionIds) || !matchedWs.sessionIds.includes(sessionId))) {
        try {
          if (typeof matchedWs.attachSession === "function") {
            await Promise.resolve(matchedWs.attachSession(sessionId));
          } else if (typeof registry?.attachSession === "function" && matchedWs.id) {
            await Promise.resolve(registry.attachSession(matchedWs.id, sessionId));
          }
        } catch { /* best-effort workspace sidebar attachment */ }
      }
      if (opts.title && typeof sc.rename === "function") {
        await sc.rename({ sessionId, title: opts.title }).catch(() => {});
      }
      const modelId = typeof opts.model?.model === "string" ? opts.model.model.trim() : "";
      if (modelId && typeof sc.selectModel === "function") {
        const modelKey = opts.model.provider ? `${opts.model.provider}/${modelId}` : modelId;
        const llmSvc = typeof extraServices?.getLlm === "function" ? extraServices.getLlm() : extraServices?.llm;
        const effectiveEffort = await resolveSupportedReasoningEffort(
          llmSvc,
          opts.model.provider,
          modelId,
          opts.model.reasoningEffort,
        );
        const baseReq = {
          sessionId,
          ...(opts.model.provider ? { provider: opts.model.provider } : {}),
          model: modelId,
        };
        try {
          try {
            await sc.selectModel(effectiveEffort ? { ...baseReq, reasoningEffort: effectiveEffort } : baseReq);
          } catch (firstErr) {
            const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
            if (effectiveEffort && /reasoning\s*effort|UNSUPPORTED_REASONING_EFFORT/i.test(firstMsg)) {
              await sc.selectModel(baseReq);
            } else {
              throw firstErr;
            }
          }
          rejectedModels.delete(modelKey);
        } catch (err) {
          rejectedModels.add(modelKey);
          console.warn(
            `[dsh-workbench-v2] selectModel fallback to host default for role "${opts.roleId}" (${modelKey}):`,
            err instanceof Error ? err.message : String(err),
          );
        }
      }
      return { sessionId, driverId: "dsh.session", roleId: opts.roleId };
    },
    async send(sessionId, content, mode = "steer") {
      if (typeof sc.prompt !== "function") return { accepted: false };
      const blocks = [{ type: "text", text: String(content ?? "") }];
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const trySend = (m) =>
        sc.prompt({ requestId: randomUUID(), sessionId, mode: m, content: blocks, clientTimeZone: tz }, AbortSignal.timeout(30_000));
      try {
        const res = await trySend(mode);
        const reply = extractPromptReply(res);
        return reply ? { accepted: true, reply } : { accepted: true };
      } catch (err) {
        if (mode === "steer") {
          const res = await trySend("queue");
          const reply = extractPromptReply(res);
          return reply ? { accepted: true, reply } : { accepted: true };
        }
        throw err;
      }
    },
    async getState(sessionId) {
      if (typeof sc.state !== "function" || !sessionId) return null;
      try {
        const st = await sc.state({ sessionId }, AbortSignal.timeout(5000));
        if (!st || typeof st !== "object") return null;
        return {
          cursor: typeof st.cursor === "number" ? st.cursor : -1,
          active: st.active !== undefined ? Boolean(st.active) : true,
          running: Boolean(st.running),
          queue: Array.isArray(st.queue) ? st.queue : [],
          pendingInput: st.pendingInput ?? null,
        };
      } catch (err) {
        if (isExplicitNotFoundError(err)) {
          return { cursor: -1, active: false, running: false, queue: [], pendingInput: null, notFound: true };
        }
        return { cursor: -1, active: true, running: false, queue: [], pendingInput: null, transientError: true };
      }
    },
    async waitForReply(sessionId, opts = {}) {
      if (typeof sc.wait !== "function") {
        throw new Error("DSH sessionController.wait is unavailable");
      }
      const waitBudgetMs = typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
        ? Math.floor(opts.timeoutMs) + 15_000
        : 120_000;
      const waitSignal = ensureAbortSignal(opts.signal, waitBudgetMs);
      const out = await sc.wait(
        {
          sessionId,
          ...(typeof opts.afterSeq === "number" ? { afterSeq: opts.afterSeq } : {}),
          ...(typeof opts.timeoutMs === "number" ? { timeoutMs: opts.timeoutMs } : {}),
          maxMessages: typeof opts.maxMessages === "number" ? opts.maxMessages : 50,
        },
        waitSignal,
      );
      const rawRecords = Array.isArray(out?.output?.records) ? out.output.records : out?.records;
      const extracted = extractAssistantReplyFromRecords(rawRecords);
      const rawCursor = out?.state?.cursor ?? out?.cursor;
      const cursor = typeof rawCursor === "number" ? rawCursor : (typeof opts.afterSeq === "number" ? opts.afterSeq : -1);
      const reason = typeof out?.reason === "string" ? out.reason : "unknown";
      let extraRecords = null;
      if (readSurfaceEvents && cursor > (typeof opts.afterSeq === "number" ? opts.afterSeq : -1)) {
        try {
          const evSignal = ensureAbortSignal(opts.signal, 10_000);
          const evPage = await readSurfaceEvents({ sessionId, throughSeq: cursor, maxMessages: 50 }, evSignal);
          extraRecords = Array.isArray(evPage?.records) ? evPage.records : null;
        } catch { extraRecords = null; }
      }
      const inspected = inspectTurnEvents(rawRecords, extraRecords, opts.afterSeq, reason);
      const pendingInput = out?.state?.pendingInput ?? out?.pendingInput ?? null;
      return {
        reason,
        cursor,
        reply: extracted.reply,
        model: extracted.model,
        provider: extracted.provider,
        pendingInput,
        ...(inspected.lastToolError ? { lastToolError: inspected.lastToolError } : {}),
        ...(inspected.interrupted ? { interrupted: true } : {}),
        ...(inspected.stepSummaries.length > 0 ? { stepSummaries: inspected.stepSummaries } : {}),
      };
    },
    async renameSession(sessionId, title) {
      const sid = typeof sessionId === "string" ? sessionId.trim() : "";
      const cleanTitle = typeof title === "string" ? title.trim() : "";
      if (!sid || !cleanTitle) return { ok: false, error: "sessionId and title are required" };
      if (typeof sc.rename !== "function") return { ok: false, error: "DSH sessionController.rename is unavailable" };
      try {
        const res = await sc.rename({ sessionId: sid, title: cleanTitle });
        return { ok: true, title: res?.title ?? cleanTitle };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
    async deleteSession(sessionId) {
      const sid = typeof sessionId === "string" ? sessionId.trim() : "";
      if (!sid || /[\\/]/.test(sid) || sid.includes("..")) {
        return { ok: false, error: "invalid sessionId" };
      }
      if (typeof sc.cancel === "function") await sc.cancel({ sessionId: sid }).catch(() => {});
      if (typeof sc.delete === "function") await sc.delete({ sessionId: sid }).catch(() => {});
      else if (typeof sc.remove === "function") await sc.remove({ sessionId: sid }).catch(() => {});
      else if (typeof sc.archive === "function") await sc.archive({ sessionId: sid }).catch(() => {});
      const wc = typeof extraServices?.getWorkspaceController === "function"
        ? extraServices.getWorkspaceController()
        : extraServices?.workspaceController;
      if (wc && typeof wc.archiveSession === "function") {
        await wc.archiveSession({ sessionId: sid, stopActivity: true }).catch(() => {});
      }
      let removedDirs = 0;
      const dshRoot = typeof extraServices?.dshRoot === "string" && extraServices.dshRoot.trim()
        ? extraServices.dshRoot.trim()
        : resolveDshRoot();
      const sessionsRoot = join(dshRoot, "sessions");
      if (existsSync(sessionsRoot)) {
        try {
          for (const proj of readdirSync(sessionsRoot, { withFileTypes: true })) {
            if (!proj.isDirectory()) continue;
            const candidate = join(sessionsRoot, proj.name, sid);
            if (existsSync(candidate)) {
              rmSync(candidate, { recursive: true, force: true });
              removedDirs += 1;
            }
          }
        } catch { /* best-effort */ }
      }
      return { ok: true, removedDirs };
    },
    async stop(sessionId) {
      if (typeof sc.cancel === "function") await sc.cancel({ sessionId }).catch(() => {});
    },
  };
}

/** Read genuine human user messages from host session history since `sinceIso` (for QA Dream Context). */
export async function readRecentHumanMessages(ctx, sessionId, sinceIso, maxChars = 2500) {
  if (!sessionId || typeof sessionId !== "string") return [];
  const sessionsSvc = getHostService(ctx, "sessions");
  if (!sessionsSvc || typeof sessionsSvc.get !== "function") return [];
  let sessionObj;
  try {
    sessionObj = await Promise.resolve(sessionsSvc.get(sessionId));
  } catch {
    return [];
  }
  let rawList = [];
  try {
    if (typeof sessionObj?.readEvents === "function") {
      const read = await Promise.resolve(sessionObj.readEvents());
      if (Array.isArray(read)) rawList = read;
    } else if (typeof sessionObj?.snapshotEvents === "function") {
      const snap = await Promise.resolve(sessionObj.snapshotEvents());
      if (Array.isArray(snap)) rawList = snap;
    } else if (Array.isArray(sessionObj)) {
      rawList = sessionObj;
    } else if (Array.isArray(sessionObj?.events)) {
      rawList = sessionObj.events;
    } else if (Array.isArray(sessionObj?.messages)) {
      rawList = sessionObj.messages;
    }
  } catch {
    rawList = Array.isArray(sessionObj?.events)
      ? sessionObj.events
      : Array.isArray(sessionObj?.messages)
        ? sessionObj.messages
        : [];
  }
  const sinceMs = typeof sinceIso === "string" && sinceIso ? Date.parse(sinceIso) : 0;
  const blockedKinds = new Set(["time-context", "system-reminder", "user-approval", "workbench-sync-pulse"]);
  const out = [];
  let total = 0;

  for (const ev of rawList) {
    if (!ev || typeof ev !== "object") continue;
    const msg = ev.data?.message ?? ev.message ?? (ev.type === "user/message" ? ev.data : undefined);
    const role = ev.role ?? ev.author ?? msg?.role;
    const type = ev.type ?? "";
    if (role !== "user" && type !== "user_message" && type !== "user/message" && type !== "user") continue;
    const srcKind = ev.source?.kind ?? msg?.source?.kind ?? ev.metadata?.source?.kind ?? "";
    if (typeof srcKind === "string" && blockedKinds.has(srcKind)) continue;
    const atStr = typeof ev.at === "string"
      ? ev.at
      : typeof ev.timestamp === "string"
        ? ev.timestamp
        : typeof ev.createdAt === "string"
          ? ev.createdAt
          : typeof msg?.createdAt === "string"
            ? msg.createdAt
            : "";
    const evMs = atStr ? Date.parse(atStr) : NaN;
    if (sinceMs && Number.isFinite(evMs) && evMs <= sinceMs) continue;
    const content = ev.content ?? msg?.content ?? ev.text ?? msg?.text ?? "";
    const text = Array.isArray(content)
      ? content.map((b) => (typeof b === "string" ? b : typeof b?.text === "string" ? b.text : "")).filter(Boolean).join(" ").trim()
      : String(content || "").trim();
    if (!text || text.startsWith("[DSH 外骨骼") || text.startsWith("[DSH 工作台") || text.startsWith("【验收结论】")) continue;
    const clipped = text.length <= 400 ? text : `${text.slice(0, 399)}…`;
    if (total + clipped.length > maxChars) break;
    total += clipped.length;
    out.push({ at: atStr || new Date().toISOString(), text: clipped });
  }
  return out;
}
