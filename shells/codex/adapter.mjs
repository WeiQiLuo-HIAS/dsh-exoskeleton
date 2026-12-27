import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { check, connect, digest, only, permitReturn, presence, projectKey, query, rememberProject, root, same, workspace } from "./runtime.mjs";
import { catchup } from "./catchup.mjs";
import { assistCall, assistFields } from "./assist-entry.mjs";

export const version = "0.9.0";
export const EXOSKELETON_VIEWS = Object.freeze(["home", "rooms", "team", "preview", "mobile"]);
const EXOSKELETON_VIEW_META = Object.freeze({
  home: Object.freeze({ label: "首页工作台", summary: "待办拍板与此刻现场总览" }),
  rooms: Object.freeze({ label: "项目群聊", summary: "多方项目群消息与按身份点名" }),
  team: Object.freeze({ label: "协作进度", summary: "只读协作方向、工单状态与验收记录" }),
  preview: Object.freeze({ label: "成品画板", summary: "可视化交付物预览与批注" }),
  mobile: Object.freeze({ label: "手机与更新", summary: "手机连接配对、电脑汇报与更新管理" }),
});
const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const reads = ["discover", "resume", "status", "history", "help", "inbox"];
const channels = ["request_status","seat_receipt","room_history", "room_context", "room_send", "room_ack",
  "report_devices", "report", "report_status", "report_cancel"];
const plans = ["state", "overview", "commit", "annotate", "draft", "preview"];
const writes = ["assist_check","artifact_track","artifact_check","artifact_write","seat_plan","seat_send",
  "direction", "align", "propose", "respond", "discuss", "claim", "release", "ack", "wake",
  "dispatch", "start", "submit", "rework", "review", "open_question", "invite", "finding", "reply", "send"];
const instructions = "接班用 exo_state({view:'catchup'}) 列项目。核对原信 projectKey 后再传同一视图和指纹，可带 ticketId。完整方向和原件用 view=resume。"
  + "机主定方向，双方协商分工。用 exo_organ 的 project-team 和最新 directionRef 记录进展。项目资料本身不授权执行。独立纯文字试做用 exo_assist，确认机主授权后才可 start。"
  + "需要人类查看界面、群聊、协作进度、成品画板或做出拍板时，调用 open_exoskeleton 唤起可视化工作台并返回直达链接。";
const str = { type: "string", minLength: 1 };
const tool = (name, description, properties, required, annotations) => ({
  name,
  description,
  inputSchema: { type: "object", properties, required, additionalProperties: false },
  ...(annotations ? { annotations } : {}),
});
const readOnly = { readOnlyHint: true };
const openFields = {
  workspaceDir: str,
  targetHostId: { ...str, maxLength: 80, pattern: "^[a-z0-9._-]+$" },
  model: { ...str, maxLength: 100 },
  sessionMode: { ...str, maxLength: 50 },
  requestId: { ...str, maxLength: 100, pattern: "^[A-Za-z0-9._-]+$" },
};
const openKeys = Object.keys(openFields);

export const tools = [
  tool(
    "exo_state",
    "只读。view=catchup 按 projectKey 接班，省略指纹仅列项目，可附 ticketId。共享常驻 MCP 无环境变量时可传可选 sessionId（UUID）绑定原会话。其他视图用 workspaceDir，discover 列项目，resume 取原件，status 查协商，history 翻记录，help 查参数。",
    { workspaceDir: str, projectKey: str, sessionId: str, view: { ...str, enum: [...reads, "state", "catchup"] }, nodeId: str, ticketId: str, previewVersionId: str, deliveryId: str,
      offset: { type: "integer", minimum: 0 }, after: { type: "integer", minimum: 0 } },
    [], readOnly,
  ),
  tool(
    "exo_organ",
    "项目协作用 project-team。读 resume.handover，写入带 directionRef。direction 转录机主决定，协商后 dispatch/start/submit 交付，review 验收。send 发信与 reply 回信均统一直接插入唤醒原会话，wake 可补唤旧信。共享常驻 MCP 可传可选 sessionId（UUID）标识当前原会话。room_history 看群聊，room_ack 签收。经授权用 report_devices 和 report 向手机汇报。用 artifact_write 核对保存，seat_plan 拟分工、seat_send 按授权投递。超时用 request_status 按原号只读核对。先读 help。",
    {
      workspaceDir: str,
      sessionId: str,
      action: { ...str, enum: [...reads, ...plans, ...writes, ...channels] },
      args: { type: "object" },
      op: { const: "call", type: "string" },
      organId: { type: "string", enum: ["wb_plan", "project-team"] },
    },
    ["action"],
  ),
  tool(
    "exo_assist",
    "本机独立反重力纯文字试做。plan 预览需 projectKey、requestId、workspaceDir、ticketId、ticketRef、directionRef、question、model、effort。当前机主授权后 start 原样补 planRef 和 confirm=one_text_turn，仅一次，会消耗订阅。status 仅传 projectKey 与原 requestId 只读查回，超时禁止自动换号。不附带会话或文件，不代签。",
    assistFields, ["action","projectKey","requestId"],
    {readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:true},
  ),
  tool(
    "exo_send",
    "仅向用户授权的反重力原会话发信。新发信与回信均统一直接插入唤醒指定原会话，不再走静默排队。原号查回执，区分受理、签收和验收。",
    {
      workspaceDir: str,
      sessionId: str,
      targetSessionId: str,
      wake: { ...str, enum: ["existing"] },
      allowReply: { type: "boolean", description: "允许该原收件会话签收后直接插话回传结果。" },
      message: { ...str, maxLength: 16000 },
      requestId: str,
    },
    ["workspaceDir", "targetSessionId", "message", "requestId"],
  ),
  tool(
    "exo_open",
    "用户授权后，在指定宿主当前账号新建指定模型和模式的会话并传入交接正文。一次交接沿用同一 requestId。未确认就绪时用 exo_open_status 查询。",
    { ...openFields, message: { ...str, maxLength: 16000 }, title: { ...str, maxLength: 140 } },
    [...openKeys, "message"],
  ),
  tool(
    "exo_open_status",
    "只读核对同一工作区、宿主、模型、模式及 requestId 的开窗结果。仅 ready 为 true 时可接话。",
    openFields,
    openKeys,
    readOnly,
  ),
  tool(
    "exo_receipt",
    "按投递编号和收件会话查原始提示结果、时间和签收证据。提示超时无法推断忙闲。readConfirmed 仅表示已读，独立验收另查工单。",
    { deliveryId: str, targetSessionId: str },
    ["deliveryId", "targetSessionId"],
    readOnly,
  ),
  tool(
    "exo_inbox",
    "读取发给 codex 的最新回执指针，或按 deliveryId 直取完整原文与签收证据。",
    { deliveryId: { type: "string" } },
    [],
    readOnly,
  ),
  tool(
    "open_exoskeleton",
    "唤起本机外骨骼可视化工作台并返回可点击直达链接，彻底结束纯文字盲聊。支持切换首页待办(home)、项目群聊(rooms)、协作进度(team)、成品画板(preview)、手机与更新(mobile)，可按需传 workspaceDir 或将 openBrowser 设为 false 仅获取链接。",
    {
      view: { ...str, enum: [...EXOSKELETON_VIEWS] },
      workspaceDir: str,
      openBrowser: { type: "boolean", description: "是否自动唤起系统默认浏览器或本机桌面工作台，默认 true；设为 false 仅返回直达链接。" },
    },
    [],
  ),
];

function normalizeLoopbackOrigin(rawOrigin) {
  const clean = typeof rawOrigin === "string" ? rawOrigin.trim().replace(/\/+$/, "") : "";
  check(clean, "本机外骨骼中枢地址为空，请先启动外骨骼服务");
  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    throw Error("本机外骨骼中枢地址无效");
  }
  check(
    parsed.protocol === "http:"
      && ["127.0.0.1", "[::1]", "localhost"].includes(parsed.hostname.toLowerCase())
      && !parsed.username && !parsed.password && parsed.pathname === "/" && !parsed.search && !parsed.hash,
    "仅支持唤起本机回环外骨骼中枢页面",
  );
  return parsed.origin;
}

export function buildExoskeletonViewUrl(rawOrigin, opts = {}) {
  const origin = normalizeLoopbackOrigin(rawOrigin);
  const view = typeof opts.view === "string" && opts.view.trim() ? opts.view.trim() : "home";
  check(EXOSKELETON_VIEWS.includes(view), "不支持的视图 " + view);
  const ws = typeof opts.workspaceDir === "string" ? opts.workspaceDir.trim() : "";
  const wsQuery = ws ? "workspaceDir=" + encodeURIComponent(ws) : "";

  if (view === "rooms") return `${origin}/rooms${wsQuery ? "?" + wsQuery : ""}`;
  if (view === "team") return `${origin}/team${wsQuery ? "?" + wsQuery : ""}`;
  if (view === "preview") {
    const qs = wsQuery ? `?viewTab=preview&${wsQuery}` : "?viewTab=preview";
    return `${origin}/index.html${qs}#preview`;
  }
  if (view === "mobile") {
    const qs = wsQuery ? `?viewTab=connect&${wsQuery}` : "?viewTab=connect";
    return `${origin}/index.html${qs}#mobile`;
  }
  return `${origin}/${wsQuery ? "?" + wsQuery : ""}`;
}

export function isBrowserLaunchSuppressed(env = process.env) {
  return Boolean(
    env?.VITEST
      || env?.NODE_TEST_CONTEXT
      || String(env?.NODE_ENV || "").trim().toLowerCase() === "test"
      || String(env?.EXOSKELETON_NO_OPEN_BROWSER || "").trim() === "1"
      || String(env?.EXO_NO_OPEN_BROWSER || "").trim() === "1",
  );
}

export function findInstalledDesktopExe(env = process.env) {
  if (process.platform !== "win32") return "";
  const candidates = [];
  if (typeof env?.EXOSKELETON_DESKTOP_EXE === "string" && env.EXOSKELETON_DESKTOP_EXE.trim()) {
    candidates.push(resolve(env.EXOSKELETON_DESKTOP_EXE.trim()));
  }
  if (typeof env?.LOCALAPPDATA === "string" && env.LOCALAPPDATA.trim()) {
    candidates.push(join(env.LOCALAPPDATA.trim(), "Programs", "外骨骼", "外骨骼.exe"));
    candidates.push(join(env.LOCALAPPDATA.trim(), "Programs", "exoskeleton-desktop", "外骨骼.exe"));
  }
  if (typeof env?.ProgramFiles === "string" && env.ProgramFiles.trim()) {
    candidates.push(join(env.ProgramFiles.trim(), "外骨骼", "外骨骼.exe"));
  }
  candidates.push(join(REPO_ROOT, "apps", "desktop", "dist", "win-unpacked", "外骨骼.exe"));
  for (const cand of candidates) {
    if (cand && existsSync(cand)) return cand;
  }
  return "";
}

export function launchVisualWorkbench(url, opts = {}) {
  const view = opts.view || "home";
  const workspaceDir = opts.workspaceDir || "";
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;

  if (typeof opts.opener === "function") {
    const custom = opts.opener({ url, view, workspaceDir });
    if (custom && typeof custom === "object") return custom;
    return { opened: Boolean(custom !== false), mode: "custom" };
  }

  if (isBrowserLaunchSuppressed(env)) {
    return { opened: false, mode: "suppressed_in_test", reason: "测试静音模式下已跳过自动弹出浏览器" };
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { opened: false, mode: "failed", reason: "目标链接格式无效" };
  }
  if (parsed.protocol !== "http:" || !["127.0.0.1", "[::1]", "localhost"].includes(parsed.hostname.toLowerCase()) || /[\r\n\0]/.test(url)) {
    return { opened: false, mode: "failed", reason: "拒绝打开非本机回环链接" };
  }

  try {
    if (platform === "win32" && view === "home" && !workspaceDir) {
      const desktopExe = findInstalledDesktopExe(env);
      if (desktopExe) {
        const child = spawn(desktopExe, [], { detached: true, stdio: "ignore", windowsHide: false });
        child.on("error", () => {});
        child.unref();
        return { opened: true, mode: "desktop", target: desktopExe };
      }
    }

    let cmd = "xdg-open";
    let cmdArgs = [url];
    if (platform === "win32") {
      cmd = "rundll32.exe";
      cmdArgs = ["url.dll,FileProtocolHandler", url];
    } else if (platform === "darwin") {
      cmd = "open";
      cmdArgs = [url];
    }
    const child = spawn(cmd, cmdArgs, { detached: true, stdio: "ignore", windowsHide: true });
    child.on("error", () => {});
    child.unref();
    return { opened: true, mode: "browser" };
  } catch (err) {
    return { opened: false, mode: "failed", reason: err instanceof Error ? err.message : String(err) };
  }
}

async function openSession(name, a, ws, spec, api) {
  for (const [k, value] of Object.entries(a)) {
    check(Object.hasOwn(spec.properties, k), "开窗参数不支持 " + k);
    const field = spec.properties[k];
    check(typeof value === "string" && value.trim(), "无效字段 " + k);
    if (field.maxLength) check(value.length <= field.maxLength, k + " 超过长度限制");
    if (field.pattern) check(new RegExp(field.pattern).test(value), "格式错误 " + k);
    if (k !== "message") check(value === value.trim(), k + " 首尾不能有空白");
  }
  const { targetHostId, model, sessionMode, requestId } = a;
  const query = { workspaceDir: ws, targetHostId, model, sessionMode, requestId, accountScope: "current" };
  const body = { ...query, fromHost: "codex" };
  const status = name === "exo_open_status";
  if (!status) {
    body.message = a.message;
    if (a.title) body.title = a.title;
  }
  const r = await api("/api/exoskeleton/sessions/" + (status ? "open-status" : "open"), body);
  check(r?.ok === true, r?.error || "中枢未确认开窗结果");
  check(Object.keys(query).every((k) => r[k] === query[k]), "会话回执与本次交接不匹配");
  check(["pending", "uncertain", "ready"].includes(r.state) && r.ready === (r.state === "ready"), "会话状态不一致");
  const result = { ...query, state: r.state, ready: r.ready };
  if (typeof r.sessionId === "string" && r.sessionId.trim()) result.sessionId = r.sessionId;
  if (r.ready) {
    check(result.sessionId && r.nativeVisible === true && r.inputReady === true && r.contextAccepted === true &&
      typeof r.firstReply === "string" && r.firstReply.trim(), "未确认原生窗口、上下文或目标首答");
    return { ...result, firstReply: r.firstReply, nativeVisible: true, inputReady: true, contextAccepted: true };
  }
  if (typeof r.reason === "string") result.reason = r.reason;
  return result;
}

const UUID_RE = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
function resolveCodexSessionId(explicit) {
  const envSid = process.env.CODEX_THREAD_ID?.trim();
  if (envSid && UUID_RE.test(envSid)) return envSid;
  const given = typeof explicit === "string" ? explicit.trim() : "";
  if (given) {
    check(UUID_RE.test(given), "sessionId 必须为完整的会话 UUID");
    return given;
  }
  return envSid || "";
}

async function projectCall(api, ws, action, args, bind = true, explicitSessionId = "") {
  if (action === "state") {
    only(args, []);
    const s = await api(root + "/state" + query(ws));
    check(same(s.workspaceDir, ws) && s.tools?.some(t => t.name === "wb_plan"), "未确认工作区或蓝图能力");
    return { workspaceDir: ws, blueprint: s.blueprint, previews: s.previews };
  }
  check(ws || action === "discover" || action === "help", "请指定绝对 workspaceDir，先用 discover 查看可选项目");
  const sessionId = resolveCodexSessionId(explicitSessionId);
  const to = action === "invite" || action === "send" || action === "seat_send" ? args : action === "submit" ? args.invite : null;
  if (to) check(to.wake === undefined || to.wake === "existing",
    "初次发信需授权插入，未将旧的 queue 请求升级。仅记录讨论可用 discuss。");
  if (to?.allowReply === true) {
    check(to.targetHostId === "antigravity" && typeof to.requestId === "string" &&
      /^[A-Za-z0-9._-]{1,100}$/.test(to.requestId), "只可向明确获准的反重力会话开放一次回传");
    await permitReturn(api, ws, to.targetSessionId, (action === "send" || action === "seat_send" ? "project-" : "review-") +
      digest(JSON.stringify([ws, "codex", sessionId, action === "seat_send" ? "seat-" + to.requestId : to.requestId])));
  }
  const r = await api("/api/exoskeleton/organ/call", {
    ...(ws ? { workspaceDir: ws } : {}), actor: "codex",
    ...(sessionId && ws ? { sessionId } : {}), organId: "project-team", action, args,
  });
  check(r?.ok === true && r.via === "hot_organ" && r.organId === "project-team" && r.action === action && r.data &&
    (!ws || (same(r.workspaceDir, ws) && (!r.data.workspaceDir || same(r.data.workspaceDir, ws)))),
    "未确认对应项目结果，请检查中枢是否已加载 project-team");
  if (bind && action === "resume" && ws && sessionId && r.data.actor === "codex" && r.data.alignmentScope === "session") {
    await rememberProject(api.bindings, sessionId, ws).catch(() => {});
  }
  if (action === "discover" && Array.isArray(r.data.workspaces)) {
    return { ...r.data, workspaces: r.data.workspaces.map(p => {
      const key=projectKey(p.workspaceDir);
      check(!Object.hasOwn(p,"projectKey") || p.projectKey===key, "项目指纹不一致，请重新发现已挂载项目。");
      return { ...p, projectKey:key };
    }) };
  }
  return r.data;
}

const timestamp = value => typeof value === "string" && Number.isFinite(Date.parse(value));
function receiptDiagnostic(d, readConfirmed) {
  const span = (from, to) => timestamp(from) && timestamp(to) && Date.parse(to) >= Date.parse(from)
    ? Date.parse(to) - Date.parse(from) : undefined;
  const { state, reason, startedAt, finishedAt } = d.wake || { state: "unavailable", reason: "no_native_receipt" };
  const timeout = state === "unknown" && reason === "host_timeout";
  let detail = d.wake?.detail || (d.wake ? "" : "无后台提示回执，只能核对已保存的投递。");
  if (timeout) detail = "后台提示等待超时，命令结果仍未知。";
  else if (readConfirmed && state === "accepted") detail = "后台提示命令已正常退出。";
  else if (readConfirmed && state === "not_requested") detail = "原投递未请求后台提示。";
  const elapsedMs = span(startedAt, finishedAt);
  const ackDelayMs = readConfirmed ? span(d.createdAt, d.ackedAt) : undefined;
  const afterWakeMs = readConfirmed ? span(finishedAt, d.ackedAt) : undefined;
  const lag = timeout && afterWakeMs >= 1000 ? "（提示超时后约 " + Math.round(afterWakeMs / 1000) + " 秒）" : "";
  const receiptSummary = readConfirmed
    ? "指定原会话已签收" + lag + "。" + detail + "签收只确认已读，独立验收请另查工单。"
    : "尚未确认指定原会话签收。" + detail + "请按原投递号核对，不自动重发。";
  return {
    receiptSummary, readConfirmed, ...(d.createdAt ? { createdAt: d.createdAt } : {}),
    wake: { state, reason, detail, ...(startedAt ? { startedAt } : {}), ...(finishedAt ? { finishedAt } : {}),
      ...(elapsedMs != null ? { elapsedMs } : {}) },
    ...(readConfirmed ? { ackEvidence: d.ackEvidence, ackedAt: d.ackedAt,
      ...(d.ackUpdatedAt ? { ackUpdatedAt: d.ackUpdatedAt } : {}),
      ...(ackDelayMs != null ? { ackDelayMs } : {}), ...(afterWakeMs != null ? { afterWakeMs } : {}) } : {}),
  };
}

export async function call(name, a = {}, api, signal) {
  const spec = tools.find(t => t.name === name)?.inputSchema;
  check(spec && a && spec.required.every(k => typeof a[k] === "string" && a[k].trim()), "缺少必填字段");
  if (name === "exo_send") check(Object.keys(a).every(k => Object.hasOwn(spec.properties, k)),
    "已有会话留信不能指定其他目标或模式，请使用 exo_open");
  only(a, Object.keys(spec.properties));
  for (const [key, value] of Object.entries(a)) {
    const field = spec.properties[key];
    if (field.type === "string") check(typeof value === "string" && value.trim() && !value.includes("\0"), "无效字段 " + key);
    if (field.type === "object") check(value && typeof value === "object" && !Array.isArray(value), "需要参数对象");
    if (field.type === "integer") check(Number.isSafeInteger(value) && value >= 0, "需要非负序号");
    if (field.type === "boolean") check(typeof value === "boolean", "需要布尔值 " + key);
    if (field.const) check(field.const === value, "不支持的 " + key);
    if (field.enum) check(field.enum.includes(value), "不支持的 " + key);
    if (field.maxLength) check(value.length <= field.maxLength, key + " 超过长度限制 " + field.maxLength);
  }
  if (name==="exo_assist") return assistCall(a,
    async ({workspaceDir:ws,...args}) => projectCall(api || await connect(), ws, "assist_check", args, false), signal);
  if (name==="exo_state" && a.view==="catchup") {
    const { view, sessionId: explicitSid, ...choice }=a;
    const thread=resolveCodexSessionId(explicitSid);
    const ag=process.env.ANTIGRAVITY_CONVERSATION_ID?.trim();
    check(!ag,"当前不具备唯一 Codex 会话身份，请从原会话调用。");
    api ??=await connect();
    return catchup(async (key,args,dir)=>{
      const target=dir?await workspace(dir):undefined;
      return projectCall(api,target,key,args,false,thread);
    },choice,"codex",{ hasSession: Boolean(thread) });
  }
  if (name==="exo_state") check(a.projectKey===undefined,"projectKey 只用于接班视图 catchup。");
  const ws = a.workspaceDir ? await workspace(a.workspaceDir) : undefined;
  if (name === "exo_state" || name === "exo_organ") {
    const { view, workspaceDir, sessionId: explicitSid, ...filters } = a;
    const action = name === "exo_state" ? view || (ws ? "state" : "discover") : a.action;
    if (a.organId === "wb_plan") check(plans.includes(action), "wb_plan 不支持此操作");
    check(ws || ["discover", "help"].includes(action), "缺少 workspaceDir");
    return projectCall(api || await connect(), ws, action, name === "exo_state" ? filters : a.args || {}, true, explicitSid);
  }
  api ??= await connect();
  if (name === "open_exoskeleton") {
    let origin = typeof api?.origin === "string" ? api.origin.trim() : "";
    if (!origin) {
      const health = await api("/health");
      check(health?.ok === true && typeof health.origin === "string" && health.origin.trim(), "未能从本机外骨骼中枢获取有效地址");
      origin = health.origin.trim();
    }
    const view = a.view || "home";
    const meta = EXOSKELETON_VIEW_META[view] || EXOSKELETON_VIEW_META.home;
    const url = buildExoskeletonViewUrl(origin, { view, workspaceDir: ws });
    const shouldOpen = a.openBrowser !== false;
    const launch = shouldOpen
      ? launchVisualWorkbench(url, { view, workspaceDir: ws, opener: api?.openWorkbench })
      : { opened: false, mode: "disabled", reason: "已按 openBrowser=false 仅返回直达链接" };
    const statusNote = launch.opened
      ? (launch.mode === "desktop" ? "已自动唤起本机「外骨骼」桌面工作台。" : "已尝试通过系统默认浏览器打开工作台。")
      : (launch.reason ? `${launch.reason}，可直接点击下方链接打开。` : "请直接点击下方链接在浏览器中打开。");
    const teamHint = view === "team" && !ws ? "（提示：协作进度页需附带具体项目 workspaceDir 才能直接定位该项目。）" : "";
    const message = `外骨骼「${meta.label}」可视化工作台已就绪：${url}\n${statusNote}${teamHint}`;
    return {
      ok: true,
      view,
      label: meta.label,
      origin: normalizeLoopbackOrigin(origin),
      url,
      markdownLink: `[打开外骨骼 · ${meta.label}](${url})`,
      ...(ws ? { workspaceDir: ws } : {}),
      openBrowser: shouldOpen,
      opened: Boolean(launch.opened),
      launchMode: launch.mode,
      ...(launch.reason ? { launchReason: launch.reason } : {}),
      message,
    };
  }
  if (name === "exo_open" || name === "exo_open_status") return openSession(name, a, ws, spec, api);

  const base = "/api/exoskeleton/sessions/";
  if (name === "exo_inbox") {
    const did = typeof a.deliveryId === "string" ? a.deliveryId.trim() : "";
    const qs = did ? ("delivery?deliveryId=" + encodeURIComponent(did)) : "delivery?forHost=codex";
    const result = await api(base + qs);
    const belongs = d => (d?.fromHost === "codex" &&
      (!d.allowReply || (!!d.fromSessionId && d.fromSessionId === process.env.CODEX_THREAD_ID))) || (d?.targetHostId === "codex" &&
      (!d.targetSessionId || d.targetSessionId === process.env.CODEX_THREAD_ID));
    if (did) check(result.delivery?.deliveryId === did && belongs(result.delivery), "没有与 Codex 相关的这条投递");
    else if (result.pointers) {
      result.pointers = result.pointers.filter(belongs);
      result.count = result.pointers.length;
    }
    return result;
  }

  const sid = a.targetSessionId;
  check(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(sid), "需要完整会话 UUID");
  let id = a.deliveryId;
  if (name === "exo_send") {
    const message = a.message.trim();
    check(message.length <= 16000, "正文超过 16000，请先精简或附文件路径");
    const key = "codex-" + digest(JSON.stringify([ws, sid, a.requestId]));
    if (a.allowReply === true) await permitReturn(api, ws, sid, key);
    const fromSid = resolveCodexSessionId(a.sessionId);
    const sent = await api(base + "send", {
      fromHost: "codex",
      ...(fromSid ? { fromSessionId: fromSid } : {}),
      workspaceDir: ws,
      targetHostId: "antigravity",
      targetSessionId: sid,
      mode: "existing", queueOnly: false, wake: "existing",
      ...(a.allowReply === true ? { allowReply: true } : {}),
      message,
      idempotencyKey: key,
    });
    id = sent.deliveryId;
    check(sent.targetSessionId === sid && id, "未确认目标，不自动重发");
    check(sent.delivery?.message === message, "正文或请求编号冲突，检查投递 " + id);
  }
  check(id.length <= 100, "投递编号过长");
  let d;
  try {
    d = (await api(base + "status?deliveryId=" + encodeURIComponent(id))).delivery;
  } catch (e) {
    throw Error("尚未核实 " + id + "，请查询回执。" + e.message);
  }
  check(d?.deliveryId === id && d.fromHost === "codex" && d.targetHostId === "antigravity" && d.targetSessionId === sid, "回执不匹配 " + id);
  if (d.allowReply) check(d.fromSessionId && d.fromSessionId === process.env.CODEX_THREAD_ID, "请在允许回信的原发件会话核对回执");
  if (ws) check(same(d.workspaceDir, ws) && d.message === a.message.trim(), "回执内容不一致 " + id);
  const ackSt = String(d.ackStatus || "").toLowerCase();
  const readConfirmed = !!(["acknowledged", "in_progress", "done"].includes(ackSt) &&
    d.ackedBy === d.targetHostId && timestamp(d.ackedAt) && (!d.createdAt || Date.parse(d.ackedAt) >= Date.parse(d.createdAt)) &&
    typeof d.ackEvidence === "string" && d.ackEvidence.trim() &&
    (d.ackedSessionId || d.deliveredToSessionId) === sid && (!d.deliveredToSessionId || d.deliveredToSessionId === sid));
  return {
    deliveryId: id,
    targetSessionId: sid,
    deliveryStatus: d.deliveryStatus,
    handoffNoteId: d.handoffNoteId,
    ...(d.allowReply ? { allowReply: true, replyDeliveryId: d.replyDeliveryId } : {}),
    ...receiptDiagnostic(d, readConfirmed),
  };
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export async function serve(options = {}) {
  const input = options.input || process.stdin;
  const output = options.output || process.stdout;
  const parentCheckIntervalMs = Number.isFinite(options.parentCheckIntervalMs) && options.parentCheckIntervalMs > 0
    ? options.parentCheckIntervalMs
    : 15000;
  const checkParentAlive = typeof options.isParentAlive === "function" ? options.isParentAlive : isProcessAlive;
  const ppid = Number.isInteger(options.ppid) ? options.ppid : process.ppid;
  const shell = options.shell || presence();
  const isStdio = input === process.stdin && output === process.stdout;
  const supported = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
  let ready = false;
  let stdinEnded = Boolean(input.readableEnded || input.destroyed);
  let writeBroken = false;
  let stopRequested = false;
  let stopReason = "";
  let activeCalls = 0;
  // A single authorized text turn can take longer than the shell's usual
  // deadline. Leave ping, inbox and local receipt queries responsive.
  const pending = new Map();
  const serverAbort = new AbortController();
  const rl = createInterface({ input, crlfDelay: Infinity });

  const requestStop = reason => {
    if (stopRequested) return;
    stopRequested = true;
    stopReason = reason || "shutdown";
    serverAbort.abort();
    for (const item of pending.values()) item.controller.abort();
    try { rl.close(); } catch { /* ignore */ }
    if (typeof input.pause === "function") {
      try { input.pause(); } catch { /* ignore */ }
    }
    if (isStdio && ["signal", "epipe", "parent_gone"].includes(stopReason)) {
      const hardExit = setTimeout(() => { process.exit(0); }, 3000);
      hardExit.unref?.();
    }
  };

  const onStdinEnd = () => {
    stdinEnded = true;
    if (pending.size === 0 && activeCalls === 0) requestStop("stdin_ended");
  };
  const onOutputError = err => {
    if (err?.code === "EPIPE" || err?.code === "ERR_STREAM_DESTROYED") {
      writeBroken = true;
      requestStop("epipe");
    }
  };
  const onSignal = () => requestStop("signal");
  const signals = isStdio ? ["SIGINT", "SIGTERM", "SIGBREAK"] : [];

  input.once("end", onStdinEnd);
  input.once("close", onStdinEnd);
  output.on("error", onOutputError);
  for (const sig of signals) process.on(sig, onSignal);

  const parentWatch = setInterval(() => {
    if (stopRequested) return;
    if (ppid > 1 && !checkParentAlive(ppid)) {
      requestStop("parent_gone");
      return;
    }
    if (stdinEnded && pending.size === 0 && activeCalls === 0) {
      requestStop("stdin_ended");
    }
  }, parentCheckIntervalMs);
  parentWatch.unref?.();

  const writeLine = payload => {
    if (writeBroken || output.destroyed || output.writableEnded) return;
    try {
      output.write(JSON.stringify(payload) + "\n");
    } catch (err) {
      if (err?.code === "EPIPE" || err?.code === "ERR_STREAM_DESTROYED") {
        writeBroken = true;
        requestStop("epipe");
      }
    }
  };

  try {
    for await (const line of rl) {
      if (stopRequested) break;
      if (!line.trim()) continue;
      let m;
      const reply = body => writeLine({ jsonrpc: "2.0", id: m?.id ?? null, ...body });
      const error = (code, message) => reply({ error: { code, message } });
      try { m = JSON.parse(line); } catch { error(-32700, "JSON 解析失败"); continue; }
      if (m?.jsonrpc !== "2.0" || typeof m.method !== "string") { error(-32600, "请求无效"); continue; }
      if (m.id == null && m.method === "notifications/cancelled")
        pending.get(m.params?.requestId)?.controller.abort();
      if (m.id == null) continue;
      if (pending.has(m.id)) { error(-32600,"已有此请求，按原试做编号查回"); continue; }
      if (m.method === "initialize") {
        const requested = m.params?.protocolVersion;
        ready = true;
        reply({ result: { protocolVersion: supported.includes(requested) ? requested : supported[0],
          capabilities: { tools: {} }, serverInfo: { name: "exo-codex", version }, instructions } });
      } else if (m.method === "ping") reply({ result: {} });
      else if (!ready) error(-32002, "请先初始化");
      else if (m.method === "tools/list") reply({ result: { tools } });
      else if (m.method === "tools/call") {
        if (!tools.some(t => t.name === m.params?.name)) { error(-32602, "未知工具"); continue; }
        const assist=m.params.name==="exo_assist";
        const execute=async signal=>{
          activeCalls++;
          try {
            const api=assist?undefined:await connect();
            if(api) await shell.observe(api).catch(() => {});
            const out = await call(m.params.name, m.params.arguments, api, signal);
            reply({ result: { content: [{ type: "text", text: JSON.stringify(out) }] } });
          } catch (e) {
            reply({ result: { isError: true, content: [{ type: "text", text: e.message || "执行失败" }],
              ...(e.structuredContent ? { structuredContent: e.structuredContent } : {}) } });
          } finally {
            activeCalls--;
            if (stdinEnded && pending.size === 0 && activeCalls === 0) requestStop("stdin_ended");
          }
        };
        if(assist && ["plan","start"].includes(m.params.arguments?.action)){
          if(pending.size){
            reply({result:{isError:true,content:[{type:"text",text:"本入口有试做尚在核对或执行。已发起的任务请用 status 按原号查询。"}]}});
            continue;
          }
          const controller=new AbortController();
          const job=execute(controller.signal).finally(()=>pending.delete(m.id));
          pending.set(m.id,{job,controller});
        }else await execute(serverAbort.signal);
      } else error(-32601, "不支持的方法");
    }
  } finally {
    clearInterval(parentWatch);
    input.off("end", onStdinEnd);
    input.off("close", onStdinEnd);
    output.off("error", onOutputError);
    for (const sig of signals) process.off(sig, onSignal);
    try { rl.close(); } catch { /* ignore */ }
    for (const item of pending.values()) item.controller.abort();
    await Promise.allSettled([...pending.values()].map(item=>item.job));
    await shell.close().catch(() => {});
    if (isStdio && ["signal", "epipe", "parent_gone"].includes(stopReason)) {
      if (typeof input.destroy === "function" && !input.destroyed) {
        try { input.destroy(); } catch { /* ignore */ }
      }
    }
  }
}
