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

async function vaultRegistry(invoke) {
  const { mounts } = await invoke({ action: "catalog" });
  if (!Array.isArray(mounts)) throw new Error("旧资料库目录不可用");
  return mounts;
}

async function vaultDirectory(invoke, mountId) {
  if (mountId === "builtin.memory") return;
  const mounts = (await vaultRegistry(invoke)).filter(m => m.id === mountId);
  if (mounts.length !== 1 || mounts[0].enabled === false) throw new Error("旧资料库不存在、重名或已停用");
  return mounts[0].dir;
}

async function catalog(cortex, invoke, op, origin) {
  const oldOnly = origin === VAULT;
  const current = oldOnly ? { sources: [], totals: {} } : checked(cortex.listSources());
  let legacy = [], vaultUnavailable = false;
  if (op === "catalog" && origin !== EXTERNAL) {
    try {
      legacy = (await vaultRegistry(invoke)).map(({ id, name, kind, enabled }) =>
        ({ id, ...vaultRef(id), name, kind, enabled }));
    }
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

function vaultPath(value, mountId) {
  const raw = clean(value).replace(/\\/g, "/");
  const parts = raw.split("/").filter(p => p && p !== ".");
  const path = parts.join("/");
  if (!path || raw.startsWith("/") || /[:\0]/.test(raw) || parts.some(p => /^\.\.\s*$/.test(p)) || externalPath(path)) {
    throw new Error("旧资料库只接受库内相对路径");
  }
  if (mountId === "builtin.memory" && !/^(?:USER\.md|(?:wiki|lessons)\/.+)$/.test(path)) {
    throw new Error("builtin.memory 仅允许读取 USER.md、wiki/* 或 lessons/*");
  }
  return path;
}

function vaultReadRequest(args, mountId) {
  let path = "", anchor;
  for (const raw of [args.path, args.virtualPath, args.locator, args.relPath]) {
    if (raw === undefined || raw === "") continue;
    const value = clean(raw);
    const loc = value.match(/#L(\d+)(?:-(\d+))?$/);
    const file = vaultPath(loc ? value.slice(0, loc.index) : value, mountId);
    if ((path && file !== path) || (loc && anchor && loc[0] !== anchor[0])) throw new Error("旧资料库路径或行定位符不一致");
    path = file;
    if (loc) anchor = loc;
  }
  if (!anchor && args.lineStart === undefined && args.lineEnd === undefined) return { path };
  // Match readBoundedRange's locator precedence, inclusive 1-based lines and 120-line default.
  const start = anchor && (args.lineStart === undefined || args.lineStart === 1) ? anchor[1] : args.lineStart;
  const first = Math.max(1, Math.floor(Number(start) || 1));
  const last = Math.max(first, Math.floor(Number(args.lineEnd ?? anchor?.[2]) || first + 119));
  const cap = Math.max(200, Math.min(32000, Math.floor(Number(args.maxChars) || 8000)));
  return { path, range: { first, last, cap } };
}

const prefix = (text, cap) => text.slice(0, cap).replace(/[\uD800-\uDBFF]$/, "");

function sliceVaultDoc(doc, { first, last, cap }) {
  const raw = doc.content.replace(/\r\n/g, "\n");
  // Count all lines without allocating an array per document or joining an unbounded range.
  let totalLines = 1, begin = 0, end = raw.length;
  for (let i = raw.indexOf("\n"); i >= 0; i = raw.indexOf("\n", i + 1)) {
    if (totalLines < first) begin = i + 1;
    if (totalLines === last) end = i;
    totalLines++;
  }
  const lineStart = Math.min(first, totalLines);
  let lineEnd = Math.min(last, totalLines);
  let content = raw.slice(begin, end);
  const clipped = content.length > cap;
  if (clipped) {
    content = prefix(content, cap).replace(/\n$/, "");
    lineEnd = lineStart + content.split("\n").length - 1;
    content += "\n…（已按 maxChars=" + cap + " 截断）";
  }
  // A Markdown heading can itself be a very long line.
  const title = typeof doc.title === "string" ? prefix(doc.title, cap) : undefined;
  return { ...doc, ok: true, title, content, lineStart, lineEnd, totalLines, truncated: clipped || lineEnd < totalLines };
}

async function readVault(invoke, args, mountId, directory) {
  const { path, range } = vaultReadRequest(args, mountId);
  const read = async (file, maxChars) => {
    const doc = await invoke({ action: "read", mountId, path: file, maxChars });
    const actual = vaultPath(doc.path, mountId);
    if (doc.mountId !== mountId || (doc.source && doc.source !== mountId) || doc.sourceId || doc.external || (doc.origin && doc.origin !== VAULT)
        || (file && actual !== file) || typeof doc.content !== "string") {
      throw new Error("旧资料库返回的文档与请求来源或路径不一致");
    }
    const { content, title, totalChars, truncated } = doc;
    return { ...vaultRef(mountId), path: actual, title, content, totalChars, truncated };
  };
  const doc = await read(path, range ? undefined : args.maxChars);
  if (!range) return doc;
  if (/\.(png|jpe?g|webp)$/i.test(doc.path)) throw new Error("图片资产不支持按行读取");
  // Legacy wb_vault reads prefixes. Never infer EOF or line counts from a partial result.
  if (!Number.isSafeInteger(doc.totalChars) || doc.totalChars < doc.content.length
      || (doc.truncated && doc.totalChars === doc.content.length)) {
    throw new Error("旧资料库未提供有效正文总长度，无法核对行号");
  }
  if (!doc.truncated && doc.totalChars === doc.content.length) return sliceVaultDoc(doc, range);
  if (await vaultDirectory(invoke, mountId) !== directory) throw new Error("旧资料库挂载已变化，请重新读取");
  const full = await read(doc.path, doc.totalChars);
  if (full.truncated || full.totalChars !== doc.totalChars || full.content.length !== doc.totalChars
      || !full.content.startsWith(doc.content)) {
    throw new Error("旧资料库正文仍被截断或已变化，无法核对行号，请重新读取");
  }
  return sliceVaultDoc(full, range);
}

async function fromVault(invoke, op, args, { mountId }) {
  const directory = await vaultDirectory(invoke, mountId);
  if (op === "read") return readVault(invoke, args, mountId, directory);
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
  const result = await invoke({ action: "catalog", mountId });
  if (result.mountId !== mountId) throw new Error("旧资料库返回的 mountId 不一致");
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
  const rangedVault = data.origin === VAULT && data.lineStart !== undefined;
  const display = (external || rangedVault) && text.length > 6000
    ? prefix(text, 6000) + "\n…（仅缩短展示，完整结果见 structuredContent.data）" : text;
  return okTool(display, { ok: true, op, backend, data });
}
