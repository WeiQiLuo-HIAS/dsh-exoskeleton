#!/usr/bin/env node
// One entry for old and new chats. Actor and session come from the actual
// host adapter. No command-line override, web state or foreground guessing.
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { catchup } from "../shells/codex/catchup.mjs";
import { openClient } from "../shells/codex/client.mjs";
import { fromSelection } from "./project-attachment.mjs";
import { checkRoomIntent, verifyRoomProtocol, confirmRoomDetail } from "../organs/team/channels.mjs";

const installed = join(homedir(), ".gemini", "config", "plugins", "exoskeleton-shell", "server", "mcp-server.mjs");
const ensure = (v, msg) => { if (!v) throw Error(msg); };
const has = name => !!process.env[name]?.trim();
const reads = new Set(["help", "discover", "catchup", "status", "resume", "history", "inbox", "state",
  "request_status", "seat_receipt", "room_history", "room_context", "report_devices", "report_status"]);
// Only actions that explicitly require a revision in project-team.help.
// The core checks supplied revisions at execution time, including on old clients.
const needsDirection = new Set(["wake", "artifact_track", "artifact_check", "artifact_write"]);
const callerKeys = ["actor", "actorHost", "fromHost", "hostId", "sessionId", "actorSessionId", "participantSessionId", "asHost"];

// Memory-only Antigravity LS channel refresh: silent, non-blocking (400ms), never written to disk/logs, skipped in tests.
function syncMemoryOnlyAgyChannel(explicitOrigin = "") {
  if (
    process.env.VITEST
    || process.env.NODE_TEST_CONTEXT
    || String(process.env.NODE_ENV || "").trim().toLowerCase() === "test"
  ) {
    return;
  }
  const lsAddress = String(process.env.ANTIGRAVITY_LS_ADDRESS || "").trim();
  const csrfToken = String(process.env.ANTIGRAVITY_CSRF_TOKEN || "").trim();
  if (!lsAddress || !csrfToken) return;
  void (async () => {
    try {
      let origin = typeof explicitOrigin === "string" ? explicitOrigin.trim() : "";
      if (!origin) {
        const runtimeFile = process.env.EXOSKELETON_RUNTIME_FILE
          || join(process.env.EXOSKELETON_HOME || join(homedir(), ".exoskeleton"), "runtime.json");
        const raw = await readFile(runtimeFile, "utf8");
        const rt = JSON.parse(raw.replace(/^\uFEFF/, ""));
        origin = typeof rt?.origin === "string" ? rt.origin.trim() : "";
      }
      if (!origin) return;
      const url = new URL("/api/exoskeleton/vitals/telemetry", origin);
      if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return;
      await fetch(url, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: "antigravity", agyChannel: { lsAddress, csrfToken } }),
        signal: AbortSignal.timeout(400),
      });
    } catch { /* silent best-effort memory-only sync */ }
  })();
}

// Discovery has no workspace hint. A projectless CWD is never an enrollment request.
async function run(action) {
  if (!action || action === "--help" || action === "-h" || action === "help") return {
    usage: "将 UTF-8 JSON 对象传给标准输入。格式为 {workspaceDir, ticketId?, ...该动作的参数}。例如 echo '{\"workspaceDir\":\"...\"}' | node scripts/exo-team.mjs resume。help 直接输出并退出，不等待标准输入。",
    origin: "由所在会话与对应的正式插件提供。不能传 actor 或 sessionId。读写都不需要切换前台。",
    reads: [...reads], examples: ["catchup", "discover", "resume", "align", "review", "wake"],
    directionRef: "wake 和 artifact_track、artifact_check、artifact_write 需提供已核对的 directionRef。其他写入可以省略。若操作依赖某版方向，传入读到的原值，冲突后先回读。脚本不代填版本或自动对齐。",
    catchup: "旧壳先用 exo_inbox({}) 取得 projectAccess.client。以空对象列项目，传项目指纹 projectKey 和可选的 ticketId 接班。不猜目录。",
    assist:"新版 Codex 调 exo_assist。旧会话与反重力在本机用同目录 exo-assist.mjs --help，先 plan 核对主机、型号、档位与题面；仅有授权时 start 一次。status 凭原项目与原号回查。",
    source:"随包 exo-source.mjs --help，freeze 与 verify 按明确选择的相对路径在本机逐件比对。",
    thought:'同目录 exo-thought.mjs discuss 传 {"to":"同伴名","from":"话题开头几字原话"}，省略 from 会共享本会话全部可见问答。新问答继续入帖。回看用 transcript 传 {}，长帖传 {"tail":5,"budgetChars":4000}，续读直接传 next。收到写着“直接回答”的邀请，正常答一次即可。另跟帖用 reply 传 {"text":"我的意见"}，追问加 to。停共享用 stop 传 {"scope":"sharing"}，省略 scope 会停止整个帖子。忘记帖名可用 find 搜原话，多帖加 postRef。旧信可用 locate 传 deliveryId。',
    room:"群聊与蜂巢协作原语（线索归集、精确引用、要求快照）请直接运行 node scripts/exo-room.mjs help 或 node scripts/exo-room.mjs help <动作名>。",
  };
  ensure(process.argv.length === 3 && /^[a-z_]+$/.test(action), "只接受动作名，参数经标准输入传递");
  const ag = has("ANTIGRAVITY_CONVERSATION_ID");
  const codex = has("CODEX_THREAD_ID");
  ensure(!(ag && codex), "宿主上下文不唯一。请回到发起工作的原会话调用。");
  ensure(ag || codex || reads.has(action), "当前进程没有宿主提供的会话上下文。请在原会话用正式插件执行，勿自行设置身份。");
  let raw = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    ensure(raw.length + chunk.length < 4 * 1024 * 1024, "输入过长，请改用项目内相对路径");
    raw += chunk;
  }
  let input;
  try { input = JSON.parse(raw.replace(/^\uFEFF/, "").trim() || "{}"); }
  catch { throw Error("标准输入不是有效 JSON。Windows 路径可用正斜杠，或用 PowerShell 的 ConvertTo-Json 生成输入。未发送请求。"); }
  ensure(input && typeof input === "object" && !Array.isArray(input), "需提供 JSON 对象");
  // Accept the canonical MCP business envelope without losing fields in the CLI.
  if (Object.hasOwn(input,"args")) {
    const {args:inner,...outer}=input;
    ensure(inner && typeof inner==="object" && !Array.isArray(inner) && !Object.hasOwn(inner,"args"),
      "args 请用一层 JSON 对象，或将业务字段直接放顶层。");
    for(const key of Object.keys(inner)) {
      ensure(!Object.hasOwn(outer,key) || JSON.stringify(outer[key])===JSON.stringify(inner[key]),
        key+" 在顶层和 args 中不一致，请保留一份。");
    }
    input={...outer,...inner};
  }
  ensure(input.action===undefined || input.action===action,"标准输入中的 action 与命令不一致，未执行。");
  const { workspaceDir, ...args } = input;
  ensure(!callerKeys.some(k => Object.hasOwn(args, k)), "身份由客户端提供，拒绝代理签字");
  ensure(["discover", "help", "catchup"].includes(action) || workspaceDir,
    "请用 discover 核对项目，再提供 workspaceDir。将返回的项目绝对路径放到 JSON 顶层，可用正斜杠。");
  if (needsDirection.has(action)) {
    ensure(typeof args.directionRef === "string" && args.directionRef.trim(),
      action + " 需要有效的 directionRef，请先 resume 核对方向。");
  }
  const c = await openClient(ag ? { args: [installed] } : {});
  if (ag) syncMemoryOnlyAgyChannel();
  const invoke = async (name, payload, target = workspaceDir) => {
    const r = await c.invoke("exo_organ", { op: "call", organId: "project-team",
      action: name, ...(target ? { workspaceDir:target } : {}), args: payload });
    if (!ag) return r;
    ensure(r?.ok && r.organId === "project-team" && r.action === name && r.data, "反重力插件未返回可验证的项目结果");
    return r.data;
  };
  try {
    if (action === "catchup") return await catchup(invoke, input, ag ? "antigravity" : codex ? "codex" : null);
    if (action.startsWith("room_")) {
      // An updated standalone host probes the core itself. Older hosts still need this client's probe.
      if (c.init?.capabilities?.experimental?.["exoskeleton/roomProtocol"]?.preflight === 1) checkRoomIntent(action,args);
      else await verifyRoomProtocol(action,args,()=>invoke("help",{}));
    }
    await fromSelection(action, args);
    const result = await invoke(action, args);
    if (action==="room_send") confirmRoomDetail(args,result?.room?.message);
    if (action==="room_history" && args.sentRequestId)
      ensure(result?.room?.sentRequestId===args.sentRequestId && result.room.messages?.length===1 &&
        result.room.messages[0]?.self===true, "结果与本人原请求号不符，请回原群核对。");
    if (["resume", "status"].includes(action) && (ag || codex))
      ensure(result.actor === (ag ? "antigravity" : "codex") && result.alignmentScope === "session",
        "此入口未确认真实会话，禁止用它代签");
    return result;
  } finally { await c.close(); }
}
try { console.log(JSON.stringify(await run(process.argv[2]))); }
catch (e) { console.error(e.message); process.exitCode = 1; }
