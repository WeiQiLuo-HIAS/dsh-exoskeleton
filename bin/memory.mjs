/** Read-only knowledge queries. Never open a document or maintain a separate index in the CLI. */
const HELP = [
  "本机资料只读查询，可加 --json、--workspace <项目绝对目录> 或 --runtime-file <路径>。",
  "  exo memory catalog                 看全部资料库，旧资料库用 --mount <编号> 看文件",
  "  exo memory sources                 只列外部知识源",
  "  exo memory catalog --source <编号> 看指定知识源的文件，sources 也支持 --source",
  "  exo memory tree [--source <编号>]  看文档目录",
  "  exo memory search <关键词> [--source <编号>] [--topK 8]",
  "  exo memory read <路径> [--line-start 1] [--line-end 120] [--max-chars 8000]",
  '可直接读命中的 "external/编号/文件 名.md#L3-9"，也可用 --source <编号> 加相对路径。',
  "旧资料库用 --mount <编号> 从文档开头读取，只支持 --max-chars 限制长度。",
].join("\n");

const OPTIONS = {
  catalog: {}, sources: {}, tree: {},
  search: { topK: "topK" },
  read: { "line-start": "lineStart", "line-end": "lineEnd", "max-chars": "maxChars" },
};
const isText = (value) => typeof value === "string" && value.trim() !== "";

function memoryArgs([op, ...words], flags) {
  if (!Object.hasOwn(OPTIONS, op)) throw new Error("请选择 catalog、sources、tree、search 或 read。");
  const args = { op };
  const allowed = { source: "sourceId", mount: "mountId", workspace: "workspaceDir", ...OPTIONS[op] };
  for (const [key, raw] of Object.entries(flags)) {
    if (["json", "read-only"].includes(key) && raw === true) continue;
    if (!isText(raw)) throw new Error("--" + key + " 需要一个非空参数，不能重复。");
    if (["home", "runtime-file"].includes(key)) continue;
    if (!Object.hasOwn(allowed, key)) throw new Error("memory " + op + " 不支持 --" + key + "。");
    args[allowed[key]] = raw.trim();
  }
  if (args.sourceId && args.mountId) throw new Error("--source 和 --mount 只能选择一个。");
  if (args.sourceId) args.origin = "external_source";
  if (args.mountId) args.origin = "vault_mount";
  const text = words.join(" ").trim();
  if (op === "search") {
    if (!text) throw new Error("请提供检索关键词。");
    args.query = text;
    args.topK ??= "8";
  } else if (op === "read") {
    if (!text) throw new Error("请提供要读取的路径。");
    const locator = text.match(/^(.+)#L(\d+)(?:-(\d+))?$/);
    args.path = locator ? locator[1] : text;
    if (locator) {
      args.lineStart ??= locator[2];
      args.lineEnd ??= locator[3];
    }
  } else if (text) throw new Error("请核对多余参数，运行 exo memory --help 查看用法。");
  for (const name of Object.values(OPTIONS[op])) {
    if (args[name] === undefined) continue;
    if (!/^[1-9]\d*$/.test(args[name]) || !Number.isSafeInteger(Number(args[name]))) {
      throw new Error(name + " 应为正整数。");
    }
    args[name] = Number(args[name]);
  }
  if (args.lineEnd < args.lineStart) throw new Error("结束行不能早于起始行。");
  return args;
}

function readResult(reply, args) {
  if (reply?.error) throw new Error(reply.error.message || String(reply.error));
  const result = reply?.result;
  const content = result?.structuredContent;
  const data = content?.data;
  if (result?.isError || result?.error || content?.ok === false || content?.error || data?.ok === false || data?.error) {
    const err = content?.error || data?.error || result?.error || result?.content?.find?.(c => c.type === "text")?.text;
    throw new Error(err?.message || err || "中枢无法完成资料查询。");
  }
  if (reply?.jsonrpc !== "2.0" || reply.id !== 1 || content?.ok !== true || content.op !== args.op ||
    !["cortex", "wb_vault"].includes(content.backend) || !data) {
    throw new Error("中枢没有返回可核对的资料查询结果。");
  }
  const valid = {
    search: Array.isArray(data.hits),
    tree: Array.isArray(args.mountId ? data.files : data.cortex),
    read: isText(data.path) && typeof data.content === "string",
    catalog: args.origin ? Array.isArray(data.files) : Array.isArray(data.mounts) && Array.isArray(data.sources),
    sources: args.sourceId ? Array.isArray(data.files) : Array.isArray(data.sources),
  };
  if (!valid[args.op]) throw new Error("中枢返回的 " + args.op + " 结果不完整。");
  // Even a legitimate empty result must acknowledge the selected source.
  if (args.origin && (args.origin !== data.origin || (args.sourceId && args.sourceId !== data.sourceId) ||
      (args.mountId && args.mountId !== data.mountId))) {
    throw new Error("中枢未确认指定来源，请核对中枢版本及来源编号。");
  }
  return data;
}

function quote(value) {
  const text = String(value);
  return /^[\p{L}\p{N}_./][\p{L}\p{N}_./-]*$/u.test(text) ? text : "'" + text.replaceAll("'", "''") + "'";
}

function describe(args, data, runtimeFile) {
  const context = (args.workspaceDir ? " --workspace " + quote(args.workspaceDir) : "")
    + (runtimeFile ? " --runtime-file " + quote(runtimeFile) : "");
  const sourceName = row => row.sourceLabel ? "【" + row.sourceLabel + "】" : "";
  const read = row => {
    const mount = row.mountId || args.mountId, source = row.sourceId || args.sourceId;
    const selector = mount ? " --mount " + quote(mount) : source ? " --source " + quote(source) : "";
    if (mount && !row.path && row.locator) return "旧库记录 " + row.locator;
    const path = row.virtualPath || row.path || row.relPath || row.locator;
    const lines = !mount && row.lineStart ? " --line-start " + row.lineStart + (row.lineEnd ? " --line-end " + row.lineEnd : "") : "";
    return "exo memory read " + quote(path) + selector + lines + context;
  };
  if (args.op === "read") {
    const where = data.lineStart ? " · 第 " + data.lineStart + "–" + (data.lineEnd || data.lineStart) + " 行"
      + (data.totalLines ? "，共 " + data.totalLines + " 行" : "") : "";
    // Cortex also sets truncated for a line window. If both limits apply, content already carries its maxChars notice.
    const note = data.truncated && !(data.lineEnd < data.totalLines)
      ? "\n正文已按字符上限截断，可用 --max-chars 调整读取长度。" : "";
    return sourceName(data) + data.path + where + "\n" + data.content + note;
  }
  if (args.op === "search") {
    const items = data.hits.map((h, i) => (i + 1) + ". " + sourceName(h) + (h.title || h.headingPath || "")
      + " " + String(h.snippet || "").slice(0, 110) + "\n   " + read(h));
    return ["检索「" + args.query + "」命中 " + items.length + " 条。", ...items].join("\n");
  }
  if (args.op === "tree" || data.files) {
    const docs = data.files || data.cortex;
    const note = data.truncated ? "（列表已截断）" : "";
    return [docs.length + " 份文档" + note, ...docs.map(f => (f.title ? f.title + "\n  " : "") + read(f))].join("\n");
  }
  const entries = [];
  function entry(row, isSource) {
    const id = isSource ? row.sourceId || row.id : row.mountId || row.id;
    const label = row.label || row.name || id;
    const count = row.fileCount == null ? "" : " · " + row.fileCount + " 份";
    const state = row.enabled === false ? "已停用" : row.exists === false ? "目录不可用" : "";
    const next = "exo memory catalog " + (isSource ? "--source " : "--mount ") + quote(id) + context;
    entries.push((isSource ? "只读知识源 " : "旧资料库 ") + label + count + "\n  " + (state ? id + " · " + state : next));
  }
  for (const row of data.sources) entry(row, true);
  if (args.op === "catalog") {
    for (const row of data.mounts) {
      if (row.origin !== "external_source" && !row.external && !row.sourceId) entry(row, false);
    }
    if (data.vaultUnavailable) entries.push("旧资料库暂不可用。");
  }
  return entries.join("\n") || (args.op === "catalog" ? "暂无已接入的资料库。" : "暂无已接入的外部知识源。");
}

export async function runMemoryCli(pos, flags, { discoverDaemon, requestJson }) {
  if (flags.help || !pos.length) { console.log(HELP); return; }
  try {
    const args = memoryArgs(pos, flags);
    const { origin, runtimeFile } = await discoverDaemon(flags);
    const reply = await requestJson(origin + "/api/exoskeleton/mcp", {
      method: "POST",
      body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "exo_memory", arguments: args } },
    });
    const data = readResult(reply, args);
    const isolated = flags["runtime-file"] || flags.home || process.env.EXOSKELETON_RUNTIME_FILE || process.env.EXOSKELETON_HOME;
    console.log(flags.json ? JSON.stringify(data, null, 2) : describe(args, data, isolated ? runtimeFile : ""));
  } catch (err) {
    if (!flags.json) throw err;
    console.log(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    process.exitCode = 1;
  }
}
