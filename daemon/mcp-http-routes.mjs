/**
 * Standard L2 Streamable-HTTP JSON-RPC 2.0 MCP endpoint (`daemon/mcp-http-routes.mjs`).
 * Exposes the 4 fixed orthogonal primitives (`exo_memory`, `exo_exec`, `exo_bus`, `exo_organ`)
 * at `POST /api/exoskeleton/mcp` for zero-config clients (Cursor, Claude Desktop, etc.).
 * Pure Node ESM, zero external dependencies, strictly <= 260 LOC.
 */
import { randomUUID } from "node:crypto";

const MCP_PATH = "/api/exoskeleton/mcp";
const SERVER_NAME = "exoskeleton-core-mcp";
const STAGE1_THRESHOLD_CHARS = 12288;

export const MCP_HTTP_TOOLS = Object.freeze([
  {
    name: "exo_memory",
    description: "读写本机三轨无向量记忆：search(检索/支持盲审)、probe(隔离只读历史钻取)、read(按行精读)、tree(目录树)、propose(演进/提案)、mark_stale(标过时归档)、sync(换机同步)、hygiene(4阶上下文减脂)、handoff(生成洁净切窗包)。",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["search", "probe", "read", "tree", "propose", "mark_stale", "sync", "hygiene", "handoff"] },
        query: { type: "string" }, queries: { type: "array", items: { type: "string" } },
        path: { type: "string" }, lineStart: { type: "number" }, lineEnd: { type: "number" }, maxChars: { type: "number" },
        since: { type: "string" }, until: { type: "string" }, project: { type: "string" }, maxHits: { type: "number" },
        blindReview: { type: "boolean" }, whitelist: { type: "array", items: { type: "string" } },
        content: { type: "string" }, mode: { type: "string" }, domain: { type: "string" }, reason: { type: "string" },
        syncAction: { type: "string" }, syncMode: { type: "string" }, targetDir: { type: "string" }, remoteUrl: { type: "string" },
        messages: { type: "array", items: { type: "object" } }, goal: { type: "string" },
        invariants: { type: "array", items: { type: "string" } }, confirmedFacts: { type: "array", items: { type: "string" } },
        nextActions: { type: "array", items: { type: "string" } }, topK: { type: "number" },
      },
      required: ["op"],
      additionalProperties: true,
    },
  },
  {
    name: "exo_exec",
    description: "直连本机外骨骼中枢查看状态(state)、手机伴侣状态(mobile_status)、配对码(mobile_pair)、后台操控手机(mobile)或管理预览(preview)。",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["state", "mobile_status", "mobile_pair", "mobile", "preview"] },
        mobileOp: { type: "string" }, pairAction: { type: "string" }, previewOp: { type: "string" },
        app: { type: "string" }, query: { type: "string" }, filePath: { type: "string" }, label: { type: "string" },
      },
      required: ["op"],
      additionalProperties: true,
    },
  },
  {
    name: "exo_bus",
    description: "查询中枢健康状态(status)、能力明细(capabilities)、可借能力目录(directory)、跨宿主借力(borrow)或读写共享时间线(sync/timeline)。",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["status", "capabilities", "directory", "borrow", "sync", "timeline"] },
        capability: { type: "string" }, targetHostId: { type: "string" }, task: { type: "string" },
        action: { type: "string" }, args: { type: "object" }, dryRun: { type: "boolean" }, idempotent: { type: "boolean" },
        topic: { type: "string" }, message: { type: "string" }, to: { type: "string" },
      },
      required: ["op"],
      additionalProperties: true,
    },
  },
  {
    name: "exo_organ",
    description: "列出已挂载零件(list)、调用扩展器官或工具(call)、按需装配功能面板(assemble/surface_state，含新手首次破冰时按需求现场点亮对应单张卡片)或读取自适配契约(adapter_spec)。",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["list", "call", "adapter_spec", "assemble", "surface_state"] },
        organId: { type: "string" }, action: { type: "string" }, args: { type: "object" }, idempotent: { type: "boolean" },
        modules: { type: "array", items: { type: "string" } }, dismiss: { type: "array", items: { type: "string" } },
        reason: { type: "string" }, taskGlass: { type: "object" },
      },
      required: ["op"],
      additionalProperties: true,
    },
  },
]);

const okTool = (text, structuredContent) => ({ content: [{ type: "text", text }], structuredContent });
const errTool = (msg, detail = {}) => ({ isError: true, content: [{ type: "text", text: `操作未完成：${msg}` }], structuredContent: { ok: false, error: msg, ...detail } });

export function mountMcpHttpRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") throw new TypeError("mountMcpHttpRoutes requires WebServer.register()");
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const cortex = opts.cortex;
  const invokeKernelTool = typeof opts.invokeKernelTool === "function" ? opts.invokeKernelTool : null;
  const callOrgan = typeof opts.callOrgan === "function" ? opts.callOrgan : null;
  const getCapabilities = typeof opts.getCapabilities === "function" ? opts.getCapabilities : () => ({ ok: true, connectedShells: [] });
  const getAdapterSpec = typeof opts.getAdapterSpec === "function" ? opts.getAdapterSpec : () => ({ ok: true });
  const getStateSnapshot = typeof opts.getStateSnapshot === "function" ? opts.getStateSnapshot : () => ({});
  const version = String(opts.version || "0.7.0");
  const { readJsonBody, sendJson } = opts;

  async function dispatchInternal(method, path, body) {
    let status = 200;
    const chunks = [];
    const synReq = { method, url: path, headers: { host: "127.0.0.1", "content-type": "application/json" }, socket: { remoteAddress: "127.0.0.1" }, ...(body !== undefined ? { body } : {}) };
    const synRes = {
      statusCode: 200, writableEnded: false, headersSent: false, setHeader() {},
      write(c) { if (c !== undefined) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c), "utf8")); },
      end(c) { if (c !== undefined) this.write(c); status = this.statusCode || 200; this.writableEnded = true; this.headersSent = true; },
    };
    await webServer.dispatch(synReq, synRes);
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    let data = {};
    if (raw) { try { data = JSON.parse(raw); } catch { data = { rawText: raw }; } }
    return { status, data };
  }

  function applyStage1Guard(toolName, args, result) {
    if (!cortex || !result || !Array.isArray(result.content)) return result;
    if (toolName === "exo_memory" && args?.op === "read" && String(args?.path || "").startsWith("tape/blobs/")) return result;
    let lastBlob = null;
    const nextContent = result.content.map((blk) => {
      if (blk?.type !== "text" || typeof blk.text !== "string" || Buffer.byteLength(blk.text, "utf8") <= STAGE1_THRESHOLD_CHARS) return blk;
      const ext = cortex.externalizeLargeOutput({ content: blk.text, label: toolName, source: "mcp_http", thresholdChars: STAGE1_THRESHOLD_CHARS });
      if (!ext?.externalized) return blk;
      lastBlob = { fileId: ext.fileId, path: ext.relativePath, bytes: ext.bytes, lineCount: ext.lineCount };
      const head = blk.text.slice(0, 600);
      return { type: "text", text: `${head}\n...\n${ext.pointer}\nHTTP 读取：GET /api/exoskeleton/memory/blobs/${ext.fileId}` };
    });
    if (!lastBlob) return { ...result, content: nextContent };
    const sc = result.structuredContent && typeof result.structuredContent === "object" ? { ...result.structuredContent, externalizedBlob: lastBlob } : { externalizedBlob: lastBlob };
    return { ...result, content: nextContent, structuredContent: sc };
  }

  async function runTool(name, args = {}) {
    const op = String(args.op || "").trim().toLowerCase();
    if (name === "exo_memory") {
      if (!cortex) return errTool("本地记忆引擎未就绪");
      if (op === "tree") { const d = cortex.getTree(args); return okTool(JSON.stringify(d, null, 2), { ok: true, op, backend: "cortex", data: d }); }
      if (op === "search") { const d = cortex.search(args); return okTool(JSON.stringify(d, null, 2), { ok: true, op, backend: "cortex", data: d }); }
      if (op === "probe") { const d = cortex.probeHistory(args); return okTool(d.summary || JSON.stringify(d, null, 2), { ok: true, op, backend: "cortex", data: d }); }
      if (op === "read") { const d = cortex.readRange({ path: args.path || "cortex/00_INDEX.md", lineStart: args.lineStart, lineEnd: args.lineEnd, maxChars: args.maxChars }); return okTool(d.content || "", { ok: true, op, backend: "cortex", data: d }); }
      if (op === "propose") { const d = cortex.propose(args); return okTool(d.message || `已更新 ${d.path || args.path}`, { ok: !d.blocked, op, backend: "cortex", data: d }); }
      if (op === "save") {
        const cleanPath = typeof args.path === "string" ? args.path.trim() : "";
        if (cleanPath) {
          const content = typeof args.content === "string" ? args.content : String(args.summary || "");
          if (!content.trim()) return errTool("exo_memory(save) 保存文档时需要提供非空的 content");
          const d = cortex.propose({ ...args, path: cleanPath, content, mode: "upsert" });
          return okTool(`已保存文档：${d.path || cleanPath}`, { ok: !d.blocked, op, backend: "cortex", data: d });
        }
        const topic = typeof args.topic === "string" ? args.topic.trim() : "";
        const summary = typeof args.summary === "string" ? args.summary.trim() : String(args.content || "").trim();
        if (!topic || !summary) return errTool("exo_memory(save) 需要提供 path + content 或 topic + summary");
        const d = cortex.appendTape({ source: args.actor || "mcp_http", domain: args.domain || "general", sessionId: topic, text: `${topic}：${summary}` });
        return okTool(`已追加记忆事件记录：${topic}`, { ok: true, op, backend: "cortex", data: d });
      }
      if (op === "mark_stale") { const d = cortex.markStale({ ...args, actor: args.actor || "human", confirmed: args.confirmed === true }); return okTool(d.ok ? `已归档 ${args.path}` : (d.error || "操作受阻"), { ok: d.ok !== false, op, backend: "cortex", data: d }); }
      if (op === "hygiene") { const d = cortex.runContextHygiene(args); return okTool(`已完成上下文减脂，累计节省 ${d.totalSavedTokens} tokens。`, d); }
      if (op === "handoff") { const d = cortex.buildCleanLoopHandoff(args); return okTool(d.handoffPrompt, d); }
      if (op === "sync") {
        const act = String(args.syncAction || args.action || "status").trim().toLowerCase();
        const d = act === "configure" ? cortex.configureSync({ mode: args.syncMode || args.mode, targetDir: args.targetDir, remoteUrl: args.remoteUrl, branch: args.branch })
          : act === "sync" ? cortex.runSync(args) : act === "restore" ? cortex.restoreFromSync(args) : cortex.getSyncStatus();
        return okTool(JSON.stringify(d, null, 2), { ok: d.ok !== false, op, syncAction: act, backend: "cortex", data: d });
      }
      return errTool(`未知的 exo_memory 操作：${op}`);
    }
    if (name === "exo_exec") {
      if (op === "state") { const s = getStateSnapshot() || {}; return okTool(`工作区：${s.workspaceDir || ""}`, { ok: true, op, state: s }); }
      if (op === "mobile_status") { const r = await dispatchInternal("GET", "/api/exoskeleton/mobile/status"); return okTool(JSON.stringify(r.data, null, 2), r.data); }
      if (op === "mobile_pair") { const r = await dispatchInternal("GET", "/api/workbench-v2/mobile/pair-uri"); return okTool(`6位连接码：${r.data?.pairCode || ""}\n配对链接：${r.data?.pairUri || ""}`, r.data); }
      if (op === "mobile" && invokeKernelTool) {
        const { op: _o, mobileOp, ...rest } = args;
        const d = await invokeKernelTool("wb_mobile", { op: mobileOp || "bg_catalog", ...rest }, { actor: "mcp-http", role: "coordinator" });
        return okTool(JSON.stringify(d, null, 2), { ok: d?.ok !== false, op, data: d });
      }
      if (op === "preview" && invokeKernelTool) {
        const previewOp = String(args.previewOp || "list").trim().toLowerCase();
        const d = await invokeKernelTool("wb_plan", { action: "preview", op: previewOp, ...(args.filePath ? { filePath: args.filePath } : {}), ...(args.versionId ? { versionId: args.versionId } : {}), ...(args.label ? { label: args.label } : {}), ...(args.kind ? { kind: args.kind } : {}), ...(Array.isArray(args.items) ? { items: args.items } : {}) }, { actor: "mcp-http", role: "coordinator" });
        return okTool(JSON.stringify(d, null, 2), { ok: true, op, previewOp, data: d });
      }
      return errTool(`未知或不可用的 exo_exec 操作：${op}`);
    }
    if (name === "exo_bus") {
      if (op === "status") { const h = await dispatchInternal("GET", "/health"); const c = getCapabilities(); return okTool(`中枢在线（端口 ${h.data?.port || 0}）`, { ok: true, health: h.data, capabilities: c }); }
      if (op === "capabilities") { const c = getCapabilities(); return okTool(JSON.stringify(c, null, 2), c); }
      if (op === "directory") { const r = await dispatchInternal("GET", "/api/workbench-v2/capabilities/directory"); return okTool(JSON.stringify(r.data, null, 2), r.data); }
      if (op === "borrow") {
        const r = await dispatchInternal("POST", "/api/workbench-v2/bus/borrow", { ...args, fromHost: args.fromHost || "mcp-http" });
        const d = r.data || {};
        if (d.ok === false && d.reason !== "no_provider" && d.reason !== "not_callable") return errTool(d.error || d.reply || d.message || "借力未成功", d);
        return okTool(d.reply || d.message || d.error || JSON.stringify(d), d);
      }
      if (op === "sync" && invokeKernelTool) {
        const d = await invokeKernelTool("wb_sync", { to: args.to || "broadcast", topic: args.topic, message: args.message, ...(args.ticketId ? { ticketId: args.ticketId } : {}), ...(typeof args.urgent === "boolean" ? { urgent: args.urgent } : {}), ...(typeof args.needDecision === "boolean" ? { needDecision: args.needDecision } : {}), ...(Array.isArray(args.options) ? { options: args.options } : {}) }, { actor: "mcp-http", role: "coordinator" });
        return okTool(`已写入共享时间线（主题：${args.topic}）`, { ok: true, op, data: d });
      }
      if (op === "timeline") { const s = getStateSnapshot() || {}; const tail = Array.isArray(s.timelineTail) ? s.timelineTail.slice(-20) : []; return okTool(JSON.stringify({ timeline: tail, questions: s.questions || [] }, null, 2), { ok: true, op, timeline: tail, questions: s.questions || [] }); }
      return errTool(`未知的 exo_bus 操作：${op}`);
    }
    if (name === "exo_organ") {
      if (op === "list") {
        const r = await dispatchInternal("GET", "/api/workbench-v2/parts");
        const parts = Array.isArray(r.data) ? r.data : [];
        const enabled = parts.filter((p) => p && p.enabled !== false && p.status !== "disabled").length;
        return okTool(`已挂载 ${parts.length} 个零件（启用 ${enabled} 个）`, { ok: true, op, total: parts.length, enabled, parts });
      }
      if (op === "adapter_spec") { const spec = getAdapterSpec(); return okTool(JSON.stringify(spec, null, 2), spec); }
      if (op === "surface_state") { const r = await dispatchInternal("GET", "/api/exoskeleton/surface/state"); return okTool(JSON.stringify(r.data, null, 2), r.data); }
      if (op === "assemble") { const r = await dispatchInternal("POST", "/api/exoskeleton/surface/assemble", args); return okTool("已更新功能面板状态。", r.data); }
      if (op === "call" && callOrgan) { const d = await callOrgan(args); return d?.ok === false ? errTool(d.error || "扩展器官调用失败", d) : okTool(d?.reply || JSON.stringify(d, null, 2), d); }
      return errTool(`未知的 exo_organ 操作：${op}`);
    }
    return null;
  }

  async function handleRpcMessage(msg) {
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } };
    const { id, method, params } = msg;
    const hasId = id !== undefined && id !== null;
    if (method === "notifications/initialized" || method === "notifications/cancelled") return null;
    if (method === "initialize") {
      const protocolVersion = typeof params?.protocolVersion === "string" && params.protocolVersion.trim() ? params.protocolVersion.trim() : "2025-03-26";
      return hasId ? { jsonrpc: "2.0", id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: SERVER_NAME, version } } } : null;
    }
    if (method === "ping") return hasId ? { jsonrpc: "2.0", id, result: {} } : null;
    if (method === "tools/list") return hasId ? { jsonrpc: "2.0", id, result: { tools: MCP_HTTP_TOOLS } } : null;
    if (method === "tools/call") {
      const toolName = typeof params?.name === "string" ? params.name.trim() : "";
      const toolArgs = params?.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? params.arguments : {};
      if (!MCP_HTTP_TOOLS.some((t) => t.name === toolName)) return hasId ? { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown tool: ${toolName}` } } : null;
      try { return hasId ? { jsonrpc: "2.0", id, result: applyStage1Guard(toolName, toolArgs, await runTool(toolName, toolArgs)) } : null; }
      catch (err) { return hasId ? { jsonrpc: "2.0", id, result: errTool(err instanceof Error ? err.message : String(err), { toolName }) } : null; }
    }
    return hasId ? { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } } : null;
  }

  const dispose = webServer.register({
    kind: "exact", path: MCP_PATH, auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if (String(req.method || "GET").toUpperCase() !== "POST") {
        res.setHeader?.("allow", "POST");
        sendJson(res, 405, { ok: false, error: "Streamable-HTTP MCP 端点仅支持 POST JSON-RPC 2.0 请求" });
        return;
      }
      let payload;
      try { payload = await readJsonBody(req); } catch (err) { sendJson(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: err instanceof Error ? err.message : "Parse error" } }); return; }
      res.setHeader?.("mcp-session-id", String(req?.headers?.["mcp-session-id"] || "").trim() || `exo-mcp-${randomUUID().slice(0, 8)}`);
      const reply = await handleRpcMessage(payload);
      if (!reply) { res.statusCode = 202; res.end(); return; }
      sendJson(res, 200, reply);
    },
  });
  return { dispose };
}
