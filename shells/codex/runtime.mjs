import { createHash } from "node:crypto";
import { healthFailure, transportError, transportTimedOut } from "./diagnostics.mjs";
import { mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, isAbsolute, resolve, relative } from "node:path";

export const root = "/api/workbench-v2";
export const memoryRoute = "/api/exoskeleton/mcp";
export const memoryReads = Object.freeze(["catalog", "sources", "tree", "search", "read"]);
export const digest = value => createHash("sha256").update(value).digest("hex");
export const same = (a, b) => typeof a === "string" && isAbsolute(a) && typeof b === "string" && isAbsolute(b) && relative(a, b) === "";
export const query = ws => "?workspaceDir=" + encodeURIComponent(ws);
export const check = (ok, msg) => { if (!ok) throw new Error(msg); };
export function only(obj, fields) {
  check(obj && typeof obj === "object" && !Array.isArray(obj), "需要参数对象");
  for (const key of Object.keys(obj)) check(fields.includes(key), "不支持的参数 " + key);
}
export function text(v, key, max = 16000) {
  check(typeof v === "string" && v.trim() && v.length <= max && !v.includes("\0"), "无效或缺少 " + key);
  return v.trim();
}

export async function workspace(value) {
  check(typeof value === "string" && isAbsolute(value) && value === value.trim() &&
    !/^[\\/]{2}/.test(value) && !value.split(/[\\/]/).includes("..") &&
    (process.platform !== "win32" || /^[a-z]:[\\/]/i.test(value)), "工作区必须为本机绝对路径");
  const ws = resolve(value);
  const dir = await stat(ws).catch(() => null);
  check(dir?.isDirectory(), "工作区必须是可访问的现有目录");
  check(same(await realpath(ws), ws), "请用项目实际路径，勿经由链接");
  return ws;
}

// One call pins one healthy daemon. A later tool call may discover a restarted core.
export async function connect(options) {
  const trial = options?.thoughtTrial === true;
  const file = trial ? fileURLToPath(new URL("../../.workbench/thought-trial/runtime.json", import.meta.url))
    : process.env.EXOSKELETON_RUNTIME_FILE ||
    join(process.env.EXOSKELETON_HOME || join(homedir(), ".exoskeleton"), "runtime.json");
  let runtime, url;
  try {
    runtime = JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
    url = new URL(runtime.origin);
  } catch (error) {
    throw healthFailure(error.code === "ENOENT" ? "missing_runtime" : "invalid_runtime");
  }
  if (url.protocol !== "http:" || !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
      || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw healthFailure("invalid_origin");
  if (trial && (runtime.thoughtTrial !== true || !Number.isSafeInteger(runtime.pid) ||
      url.hostname !== "127.0.0.1" || !url.port || url.port === "18956")) throw healthFailure("invalid_runtime");
  const api = async (path, body, attempt = 0) => {
    const request = new URL(path, url.origin);
    check(request.origin === url.origin, "中枢目标不一致");
    let res, data, memoryUnavailable;
    const health = path === "/health" && !body;
    const memoryRead = path === memoryRoute && body?.method === "tools/call" &&
      body.params?.name === "exo_memory" && memoryReads.includes(body.params.arguments?.op);
    // Both catalog lookups run in parallel but the native hosts can take
    // 20–25 s. A preset may consult them before persisting a create/invite.
    const models = path === "/api/exoskeleton/thought" && (body?.action === "models" ||
      (body?.preset === "pair" && ["create","invite"].includes(body?.action)));
    const signal = AbortSignal.timeout(path === "/health" ? (attempt ? 5000 : 3000) : models ? 30000 : body?.action === "resume" ? 24000 : 15000);
    try {
      res = await fetch(request, {
        redirect: "error", signal,
        ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      memoryUnavailable = memoryRead && [404, 405, 501].includes(res.status);
      if ((health && !res.ok) || memoryUnavailable) {
        // A proxy or an unready holder can return HTML. Preserve the HTTP status
        // without forwarding a page or error text from an unverified listener.
        await res.body?.cancel?.().catch(() => {});
      } else data = await res.json();
    } catch (error) {
      // Only retry the harmless liveness probe. Never replay the business request.
      if (health && !attempt && transportTimedOut(error,signal)) return api(path,undefined,1);
      throw transportError(error,{health,signal,action:body?.action,args:body?.args || body,
        tool:path.endsWith("/sessions/send") ? "exo_send" : undefined,
        opening:path.endsWith("/sessions/open"),read:!body || memoryRead || path.endsWith("/open-status")});
    }
    if (health && (!res.ok || data?.ok !== true || data.data?.isError)) throw healthFailure("not_ready", res.status);
    if (memoryUnavailable) throw Error("中枢缺少资料查询入口，请更新外骨骼中枢。");
    if (memoryRead && !res.ok) {
      throw Error(data?.error?.message || data?.error || "中枢未确认资料查询，HTTP " + res.status);
    }
    if (path === "/api/exoskeleton/organ/call" && body?.organId === "project-team" &&
        body?.action === "artifact_write" && data?.ok === false && data?.data?.artifact?.ok === false &&
        same(body.workspaceDir,data.workspaceDir) && data.action === body.action && data.organId === body.organId) {
      const source = data.data.artifact;
      const fields = ["reason","written","overwriteBlocked","currentVersionId","currentSha256","humanModified",
        "requestId","recoveryFile","cleanupPending"];
      const artifact = Object.fromEntries(fields.filter(k => Object.hasOwn(source,k)).map(k => [k,source[k]]));
      const error = source.error || data.error || "未确认保存结果，先回读原文件。";
      const message = error + (String(error).includes("written=") ? "" : "\n" + JSON.stringify(artifact));
      throw Object.assign(Error(message), {structuredContent:{ok:false,error:message,...artifact,artifact}});
    }
    if (path === "/api/exoskeleton/organ/call" && body?.organId==="project-team" &&
        body.action==="room_send" && data?.ok===false && data.organId===body.organId &&
        data.action===body.action && same(body.workspaceDir,data.workspaceDir) && Array.isArray(data.data?.candidates)) {
      const candidates = data.data.candidates.map(c => ({
        ...Object.fromEntries(["id","label","roomTitle","to","name","hostId"]
          .filter(k=>typeof c?.[k]==="string").map(k=>[k,c[k]])),
        ...(typeof c?.canSend==="boolean" && {canSend:c.canSend}),
      }));
      throw Object.assign(Error(data.error || "请从本群候选中选择收件人。"),{
        structuredContent:{ok:false,reason:"rejected",code:data.data.reason,status:data.data.status||res.status,candidates},
      });
    }
    if (path === "/api/exoskeleton/project-room" && data?.ok===false && Array.isArray(data.candidates)) {
      const candidates=data.candidates.map(({id,name,hostId,canSend})=>({id,name,hostId,canSend}));
      throw Object.assign(Error(data.error || "请核对本群收件人。"),{
        structuredContent:{ok:false,reason:"rejected",code:data.reason,status:data.status||res.status,candidates},
      });
    }
    if (path === "/api/exoskeleton/thought" && (!res.ok || data?.ok !== true)) {
      const rejected = res.status >= 400 && res.status < 500 && data?.ok === false;
      const candidates = rejected && res.status === 409 && Array.isArray(data.candidates)
        ? data.candidates.filter(c => c && typeof c.label === "string" && typeof c.to === "string")
          .map(({label, roomTitle, to}) => ({label, roomTitle:typeof roomTitle === "string" ? roomTitle : "", to}))
        : undefined;
      throw Object.assign(Error(data?.error || "中枢未确认议题结果"), {
        structuredContent: { ok:false, status:res.status, reason:rejected ? "rejected" : "unknown",
          ...(candidates ? {candidates} : {}) },
      });
    }
    check(res.ok && data && data.ok !== false && !data.data?.isError,
      data?.error || data?.message || "中枢未确认 " + res.status);
    return data;
  };
  const h = await api("/health");
  if (trial && h.thoughtTrial !== true) throw healthFailure("identity_mismatch");
  if ((runtime.pid && runtime.pid !== h.pid) || h.origin !== url.origin) throw healthFailure("identity_mismatch");
  return Object.assign(api, { origin: url.origin, pid: h.pid, version: h.version, projectTeam: h.projectTeam,
    bindings: join(dirname(file), "cache", "codex-project-hints") });
}

// Both the CLI and the MCP shell ship this file. Keep the service choice and
// the meaning of "stop sharing" identical even when one is used to continue the other.
export const thoughtTranscriptFields = Object.freeze([
  "afterSeq", "throughSeq", "find", "beforeSeq", "limit", "tail", "budgetChars", "offsetSeq", "offset", "full",
]);
export function thoughtRequest(action, input) {
  const { useBootstrap: requested, scope, full=false, ...args } = input;
  check(requested === undefined || typeof requested === "boolean", "useBootstrap 只接受布尔值。");
  check(scope === undefined || (action === "stop" && scope === "sharing"), "仅停止共享请用 stop 并传 scope='sharing'。");
  let useBootstrap = requested === true;
  if (["transcript","reply","post","stop","locate"].includes(action)) {
    check(args.topicId === undefined || args.postRef === undefined, "请只传完整帖号 postRef 或原议题编号 topicId。");
    if (args.postRef !== undefined) {
      const match = typeof args.postRef === "string" && /^(正式|试用)第 *([1-9]\d{0,15}) *帖$/u.exec(args.postRef.trim());
      check(match && Number.isSafeInteger(Number(match[2])), "请保留来信里的完整帖号，如“正式第 12 帖”。");
      useBootstrap = match[1] === "试用";
      check(requested === undefined || requested === useBootstrap, "帖号和所选服务不符，请核对原帖。");
      args.postRef = match[1] + "第 " + match[2] + " 帖";
    } else if (args.topicId !== undefined) text(args.topicId, "topicId", 120);
  }
  // A host can cut long tool output off before the model sees the last line.
  // Return an ordinary transcript page, with its continuation before any text.
  if(action==="transcript") {
    check(typeof full==="boolean","full 只接受布尔值。");
    if(!full) {
      if(args.limit===undefined && args.tail===undefined)args.limit=40;
      if(args.budgetChars===undefined)args.budgetChars=6000;
    }
  }
  // Older services may ignore unknown fields on stop and stop the entire thread.
  return { action: scope === "sharing" ? "stop_sharing" : action, args, useBootstrap };
}
export async function thoughtClient(useBootstrap, api) {
  api ??= await connect({thoughtTrial:useBootstrap}).catch(error => {
    if (!useBootstrap) throw error;
    throw Error("隔离试用实例尚未就绪，本次未发送。请核对试用实例，保留 useBootstrap=true。");
  });
  return async body => {
    const result = await api("/api/exoskeleton/thought", body);
    check(result?.ok === true, "未确认议题操作结果。");
    if (body.action === "stop_sharing") check(result.sharingStopped === true, "未确认停止共享。");
    // A continuation uses topicId alone, which carries no trial marker.
    if (body.action === "transcript" && useBootstrap && result.next)
      return {...result, next:{...result.next, useBootstrap:true}};
    return result;
  };
}
export function thoughtReceipt(action, result, requestId) {
  const {postRef, topicId, state = result.status, seq, latestSeq, replay,
    sharedCount, fromPreview, invitedLabels, incomplete, sharingStopped} = result;
  return {ok:true, postRef, topicId, state, seq, latestSeq, replay, requestId,
    ...(action === "discuss" && {sharedCount, fromPreview, invitedLabels, incomplete}),
    ...(action === "stop_sharing" && {sharingStopped})};
}

// A projectless conversation may run in a generated folder. Keep only digests of
// confirmed resume pairs. Never use this association to infer a write target.
const projectHash = path => digest(process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path));
export const projectKey = path => projectHash(path).slice(0, 16);

// One local, single-purpose opt-in for an exact pair. No conversation text,
// API credentials or names are saved. HTTP clients alone cannot create it.
export async function permitReturn(api, ws, sid, requestKey) {
  const from = process.env.CODEX_THREAD_ID?.trim();
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  check(api.bindings && ws && uuid.test(from) && uuid.test(sid), "回传需当前 Codex 会话和明确的原收件会话");
  const dir = join(dirname(api.bindings), "codex-return");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  check(same(await realpath(dir), dir), "回传标记目录不能为链接");
  const id = digest(JSON.stringify([requestKey, process.platform === "win32" ? resolve(ws).toLowerCase() : resolve(ws), from, sid]));
  const name = join(dir, id + ".request");
  try { await writeFile(name, id, { flag: "wx", mode: 0o600 }); }
  catch (e) { if (e.code !== "EEXIST" || await readFile(name, "ascii") !== id) throw e; }
}
export async function rememberProject(bindings, sessionId, ws) {
  if (!bindings || !sessionId || !isAbsolute(bindings)) return;
  await mkdir(join(bindings, digest(sessionId), projectHash(ws)), { recursive: true });
}
export async function hintTarget(bindings, sessionId, cwd, projects) {
  if (!Array.isArray(projects)) return;
  const mounted = projects.map(p => p.workspaceDir).filter(p => typeof p === "string" && isAbsolute(p));
  if (mounted.some(p => same(p, cwd))) return cwd;
  if (!bindings || !sessionId || !isAbsolute(bindings)) return;
  const hashes = await readdir(join(bindings, digest(sessionId))).catch(() => []);
  if (hashes.length !== 1) return;
  const matches = mounted.filter(p => projectHash(p) === hashes[0]);
  if (matches.length === 1) return workspace(matches[0]);
}

// A tool client is discoverable, but has no callback endpoint. Never advertise
// native session creation. A second process cannot claim or remove the first.
export function presence() {
  let owner;
  return {
    async observe(api) {
      if (!api.projectTeam || (owner?.pid === api.pid && owner?.origin === api.origin)) return;
      const reg = await api(root + "/shell/register", { hostId: "codex", hostName: "Codex", pid: process.pid,
        ifFree: true, capabilities: ["mcp.tools", "project-team", "session.inbox"], provides: [] });
      if (reg.shell?.pid === process.pid) owner = api;
    },
    async close() {
      if (!owner) return;
      const now = await connect();
      if (owner.pid === now.pid && owner.origin === now.origin)
        await now(root + "/shell/unregister", { hostId: "codex", pid: process.pid });
    },
  };
}
