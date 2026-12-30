// One read contract for Cortex virtual paths and the separate, workspace-bound legacy vault.
import { loadSources, parseExternalPath } from "../cortex/sources.mjs";

const EXTERNAL = "external_source";
const VAULT = "vault_mount";
const READ_OPS = new Set(["catalog", "sources", "tree", "search", "read"]);
const clean = value => typeof value === "string" ? value.trim() : "";
const normalized = value => clean(value).replace(/\\/g, "/").replace(/^(?:\/+|\.\/)+/, "");
const externalPath = value => /^external(?:\/|$)/i.test(normalized(value));
const externalRef = sourceId => ({ origin: EXTERNAL, sourceId, external: true, readOnly: true });
const vaultRef = mountId => ({ origin: VAULT, mountId });

function checked(result) {
  if (!result || result.ok === false || result.blocked) throw new Error(result?.error || "资料查询失败");
  return result;
}

function selection(op, args) {
  for (const key of ["sourceId", "mountId", "origin", "sourceGroup"]) {
    if (args[key] !== undefined && !clean(args[key])) throw new Error(key + " 不能为空");
  }
  const origin = clean(args.origin).toLowerCase();
  if (origin && origin !== EXTERNAL && origin !== VAULT) throw new Error("未知资料来源 origin");
  const group = clean(args.sourceGroup);
  const mountId = clean(args.mountId) || group;
  if (group && (op !== "search" || group !== mountId)) throw new Error("sourceGroup 只用于指定旧库搜索，请核对 mountId");
  const raw = args.path ?? args.virtualPath ?? args.locator ?? args.relPath;
  if (raw !== undefined && typeof raw !== "string") throw new Error("path 必须为字符串");
  let path = clean(raw).replace(/\\/g, "/");
  let sourceId = clean(args.sourceId);
  if (sourceId && !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(sourceId)) throw new Error("无效的 sourceId");
  if (externalPath(path)) {
    const parsed = parseExternalPath(normalized(path));
    if (!parsed || (sourceId && sourceId !== parsed.sourceId)) throw new Error("外部原件路径无效或与 sourceId 不一致");
    sourceId = parsed.sourceId;
    path = parsed.virtualPath;
  } else if (sourceId && op === "read") {
    const parsed = path && parseExternalPath("external/" + sourceId + "/" + path);
    if (!parsed) throw new Error("请提供外部原件相对路径或 external/<sourceId>/<文件名>");
    path = parsed.virtualPath;
  }
  if ((mountId || origin === VAULT) && (sourceId || origin === EXTERNAL || op === "sources")) {
    throw new Error("资料来源冲突，请分别使用 sourceId 或 mountId");
  }
  if (origin && !sourceId && !mountId && op !== "catalog" && op !== "sources") {
    throw new Error("请指定 " + (origin === VAULT ? "mountId" : "sourceId 或完整虚拟路径"));
  }
  return { sourceId, mountId, origin, path };
}

// Do not export physical directories, overlap hints or disabled sources' sample filenames.
function sourceEntry(source) {
  const id = source.sourceId || source.id;
  const { label, kind, enabled, exists, fileCount, truncated } = source;
  return { id, ...externalRef(id), name: label || source.name, label, kind, enabled, exists,
    virtualPrefix: "external/" + id + "/", ...(enabled === false ? {} : { fileCount, truncated }) };
}

async function vaultMounts(invoke) {
  const { mounts } = await invoke({ action: "catalog" });
  if (!Array.isArray(mounts)) throw new Error("旧资料库目录不可用");
  return mounts.map(({ id, name, kind, enabled }) => ({ id, ...vaultRef(id), name, kind, enabled }));
}

async function catalog(cortex, invoke, op, origin) {
  const oldOnly = origin === VAULT;
  const current = oldOnly ? { sources: [], totals: {} } : checked(cortex.listSources());
  let legacy = [], vaultUnavailable = false;
  if (op === "catalog" && origin !== EXTERNAL) {
    try { legacy = await vaultMounts(invoke); }
    catch (err) {
      if (oldOnly) throw err;
      vaultUnavailable = true;
    }
  }
  const ids = new Set(legacy.map(m => m.mountId));
  const sources = current.sources.map(sourceEntry).map(source =>
    ids.has(source.id) ? { ...source, idCollisionWithVault: true } : source);
  const mounts = [...legacy, ...sources];
  return { ok: true, ...(origin ? { origin } : {}), count: mounts.length, mounts, sources, totals: current.totals,
    ...(vaultUnavailable ? { vaultUnavailable: true } : {}) };
}

async function fromVault(invoke, op, args, { mountId, path }) {
  if (op === "read" && (args.lineStart !== undefined || args.lineEnd !== undefined || /#L\d+(?:-\d+)?$/.test(path))) {
    throw new Error("旧资料库不支持按行读取，请去掉行号范围，用 path 和可选的 maxChars 从文档开头读取。");
  }
  // wb_vault's file readers do not themselves check whether a mount has been disabled.
  if (mountId !== "builtin.memory") {
    const mount = (await vaultMounts(invoke)).find(m => m.mountId === mountId);
    if (!mount || mount.enabled === false) throw new Error("旧资料库不存在或已停用");
  }
  const ref = vaultRef(mountId);
  if (op === "search") {
    const query = clean(args.query) || (Array.isArray(args.queries) && args.queries.map(clean).find(Boolean));
    if (!query) throw new Error("请提供旧资料库检索词");
    const result = await invoke({ action: "search", sourceGroup: mountId, query, topK: args.topK });
    const hits = result.hits.map(h => {
      if (h.source !== mountId) throw new Error("旧资料库检索返回了其他来源的结果");
      // The legacy journal also returns line references such as "journal.jsonl:3", not documents.
      return { ...h, ...ref, ...(/\.(md|txt)$/i.test(h.locator) ? { path: h.locator } : {}) };
    });
    return { ...result, ...ref, hits };
  }
  const result = await invoke(op === "read"
    ? { action: "read", mountId, path, maxChars: args.maxChars }
    : { action: "catalog", mountId });
  if (result.mountId !== mountId) throw new Error("旧资料库返回的 mountId 不一致");
  if (op === "read") return { ...result, ...ref };
  const files = result.files.map(f => ({ ...f, ...ref }));
  return { ...result, ...ref, files, count: files.length };
}

function requireEnabled(cortex, sourceId) {
  // Registry only, no full directory enumeration on the search/read hot path.
  const registered = cortex.homeDir ? loadSources(cortex.homeDir) : checked(cortex.listSources()).sources;
  const source = registered.find(s => (s.sourceId || s.id) === sourceId);
  if (!source) throw new Error("这份资料的来源未登记，请从资料库目录核对原链接。");
  if (source.enabled === false) throw new Error("知识源「" + (source.label || sourceId) + "」已停用，重新启用后可沿原链接读取。");
}

function sourceFiles(cortex, sourceId) {
  const result = checked(cortex.listSourceFiles(sourceId));
  const source = sourceEntry(result.source);
  if (source.enabled === false || source.id !== sourceId) throw new Error("外部知识源已停用或与 sourceId 不一致");
  const files = result.files.map(({ virtualPath, relPath, title, sizeBytes, mtimeMs }) => {
    if (parseExternalPath(virtualPath)?.sourceId !== sourceId) throw new Error("外部原件目录不一致");
    return { ...externalRef(sourceId), virtualPath, relPath, title, sizeBytes, mtimeMs };
  });
  return { ok: true, ...externalRef(sourceId), source, files, count: files.length, truncated: result.truncated };
}

function fromCortex(cortex, op, args, { sourceId, path }) {
  const ref = sourceId ? externalRef(sourceId) : {};
  if (sourceId) requireEnabled(cortex, sourceId);
  if (op === "catalog" || op === "sources") return sourceFiles(cortex, sourceId);
  if (op === "read") {
    const { lineStart, lineEnd, maxChars } = args;
    const result = checked(cortex.readRange({ path: path || "cortex/00_INDEX.md", lineStart, lineEnd, maxChars }));
    if (!sourceId) return result;
    const { originPath, ...doc } = result;
    if (doc.sourceId !== sourceId || doc.path !== path.replace(/#L\d+(?:-\d+)?$/, "")) {
      throw new Error("原件与请求的来源或路径不一致");
    }
    return { ...doc, ...ref };
  }
  // Cortex scopes candidates before ranking. Verify its output as well, including empty results.
  const opts = sourceId ? { ...args, sourceId, includeTape: false } : args;
  const result = checked(op === "search" ? cortex.search(opts) : cortex.getTree(opts));
  const visible = rows => rows.map(({ originPath, ...row }) => {
    const id = parseExternalPath(row.path)?.sourceId;
    if ((sourceId && sourceId !== id) || (row.external && !id) || (row.sourceId && row.sourceId !== id)) {
      throw new Error("记忆引擎返回的文档与指定知识源不一致");
    }
    return id ? { ...row, ...externalRef(id) } : row;
  });
  if (op === "search") return { ...result, ...ref, hits: visible(result.hits) };
  if (sourceId && result.tape?.length) throw new Error("指定知识源的目录返回了其他来源的事件");
  const docs = visible(result.cortex);
  return { ...result, ...ref, cortex: docs,
    ...(result.matches ? { matches: visible(result.matches) } : {}),
    ...(sourceId ? { count: docs.length, stats: { cortexDocCount: docs.length, externalDocCount: docs.length,
      archiveDocCount: 0, tapeMonthCount: 0, tapeEventCount: 0 } } : {}) };
}

export async function routeMemorySources(op, args, { cortex, invokeKernelTool, wsCtx, okTool, errTool }) {
  if (!READ_OPS.has(op)) {
    if (!["propose", "save", "mark_stale"].includes(op)) return null;
    const paths = [args.path, args.virtualPath, args.relPath, args.locator, args.cardId, args.id];
    if (args.sourceId !== undefined || clean(args.origin).toLowerCase() === EXTERNAL || paths.some(externalPath)) {
      return errTool("外部知识源只读，不能改写或归档原件。", { op, blocked: true, readOnly: true,
        origin: EXTERNAL, reason: "external_readonly" });
    }
    if (args.mountId !== undefined || clean(args.origin).toLowerCase() === VAULT || args.sourceGroup !== undefined) {
      return errTool("旧资料库只支持查询，不能将此操作转到本机记忆。");
    }
    return null;
  }
  const scope = selection(op, args);
  const invoke = async params => {
    if (!invokeKernelTool) throw new Error("旧资料库未就绪");
    return checked(await invokeKernelTool("wb_vault", params, { actor: "mcp-http", role: "coordinator", ...wsCtx }));
  };
  const backend = scope.mountId || scope.origin === VAULT ? "wb_vault" : "cortex";
  if (!cortex && backend === "cortex") return errTool("本地记忆引擎未就绪");
  const data = scope.mountId ? await fromVault(invoke, op, args, scope)
    : !scope.sourceId && (op === "catalog" || op === "sources") ? await catalog(cortex, invoke, op, scope.origin)
    : fromCortex(cortex, op, args, scope);
  const text = op === "read" ? data.content : JSON.stringify(data, null, 2);
  // Never send large source text through Stage 1's persistent blob fallback.
  const external = data.external || data.sources?.length || data.hits?.some(h => h.external) || data.cortex?.some(d => d.external);
  const display = external && text.length > 6000
    ? text.slice(0, 6000) + "\n…（仅缩短展示，完整结果见 structuredContent.data）" : text;
  return okTool(display, { ok: true, op, backend, data });
}
