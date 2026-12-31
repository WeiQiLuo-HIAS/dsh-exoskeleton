#!/usr/bin/env node
// The CLI transports a single operation from the original host session.
// The service owns access, attribution, idempotency and all model execution.
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, only, text, thoughtClient, thoughtReceipt, thoughtRequest, thoughtTranscriptFields } from "../shells/codex/runtime.mjs";
import { origin } from "../shells/codex/assist-local.mjs";

const readOnly = new Set(["list", "read", "transcript", "models", "check","preview","locate"]);
const participants = ["participants", "seats", "preset", "autoRun", "reporterSeat", "reporterSessionId"];
const postFields = ["text", "detail", "replySeq", "parentSeq", "anonymous", "baseCutoffSeq", "fact", "verificationId","attachments"];
const fields = {
  discuss: ["to", "from", "question"], reply: [...postFields,"to"],
  list: ["workspaceDir", "status", "originSessionId", "limit","topicId","find"], read: ["afterSeq"], models: [], check: [],locate:["topicId","deliveryId","postRef"],
  transcript: thoughtTranscriptFields,
  preview:["mode","conditionSeqs","seatIds","reviewSeq","repeatMaterials","reviewedUpToSeq","readUpToSeq","reporterSeat","summarizerSeats"],
  retry_report:["reviewedUpToSeq","readUpToSeq","reviewRef"],
  create: ["question", "title", "redlines", "workspaceDir", "origin", "budget", "anonymous",
    "blindFirstRound", "blind","attachments", ...participants],
  post: postFields,
  invite: participants, run: ["seatIds","reviewRef"], rethink: ["seatIds","conditionSeqs","reviewSeq","repeatMaterials","reviewRef"],
  conclude: ["seatIds", "summarizerSeats", "reporterSeat", "summary", "readUpToSeq", "counterEvidence", "unresolvedItems","reviewRef"],
  pause: [], resume: [], stop: ["scope"], reveal: [], unseal: [], verify: ["summary"], pass: [], notify: ["seatIds"], return: [],
};
const help = {
  usage: "node scripts/exo-thought.mjs <动作>，用标准输入传 UTF-8 JSON。留在原会话即可，无需指定自己。",
  discuss: '邀请同伴用 discuss 传 {"to":"基米","from":"话题开头几字原话"}。找不到就不发。省略 from 会共享本会话全部可见问答。新问答继续入帖，停共享见 stop。',
  transcript: '回看用 transcript 传 {}。长帖传 {"tail":5,"budgetChars":4000}，把返回的 next 原样传给 transcript 续读。多帖加 postRef 或 topicId。可用 afterSeq 和 throughSeq 指定范围。',
  reply: '收到写着“直接回答”的邀请，在本会话正常答一次即可。另跟帖用 reply 传 {"text":"我的意见"}。发起人追问时加 to 指定帖内同伴，回看用 transcript。',
  stop: '停共享用 stop 传 {"scope":"sharing"}，只停止我发起的原话共享，仍可跟帖。省略 scope 会停止整个帖子。',
  paging: '默认从头读原话，长帖按页返回，有 next 就照传。full:true 一次取全。limit 从前往后读，tail 从末尾往前读，二选一。budgetChars 限制每页原文字数。用 find 搜原话，想找更早的命中，用同一句 find 和上次的 match.seq 作 beforeSeq。试用帖号自动选试用服务。',
  inviteByName: 'discuss 可加 question 指明重点。to 也可用成员编号、{hostId,sessionId,label?} 或多人数组。重名时核对 candidates 的 label 和 roomTitle，把所选 to 原样传回。只邀请指定的人，不发群。',
  shared: '用 fromPreview、sharedCount、invitedLabels 核对共享起点、条数和受邀人。incomplete 为 true 表示原话有缺漏。停止共享后核对 sharingStopped 为 true。',
  actions: ["help", ...Object.keys(fields)],
  materials:"create 或 post 传 attachments。可从原群带 origin.roomId 和 [{messageId,url,name,sha256,index?,region?}]，index 从 0 起，region 用 x,y,width,height 占整图比例。preview 传 topicId，mode 选 rethink、run、conclude 或 retry_report，确认后将同样的选项和 preview.reviewRef 传给对应动作。看图、用工具、实际送入的材料分开显示。",
  recover:'只查地址可用 locate 传 {"postRef":"正式第 12 帖"}，完整帖号取自来信，按返回的 read 参数查状态。旧信可单传 topicId 或原 deliveryId，不按题名猜。汇总中断有 reportContinuation 时，可用 retry_report 带 reviewedUpToSeq 和 readUpToSeq 只补最后一步。',
  start: 'create 给 question 即可发帖。可选 anonymous、blindFirstRound、redlines、budget 或 preset="pair"。autoRun=true 可立即召集。涉及向临时模型交出附件时先保存，核对 preview 后再 run。首轮独立作答会看完整题面，后续才知道的条件请留到下一步。',
  followUp:"只请原答者补看时，preview 和 rethink 都带 reviewSeq（原回答楼号）。可用 conditionSeqs 选普通跟帖。旧附件默认不重发，需看原件时从 preview.previousMaterials 选 repeatMaterials:[{seq,index}]，沿用该条的 index，再次核对 preview 并传最新 reviewRef。",
  people: "models 看实际型号。create 带 origin.roomId，create 或 invite 的 participants 用 {kind:'existing_session',hostId,participantId} 选原群成员，reporterSeat 传成员 id 指定汇报者。也可用已有的真实 sessionId 和 reporterSessionId。临时模型用 {host,model,effort,perspective}。",
  read: "list 找帖子。read 传 topicId，增量传 afterSeq，full=true 看原始结果。后续操作沿用 topicId。",
  talk: "post 传 text，引用某楼加 replySeq。补充预算等条件时由发起人同时传 fact=true。verify 写 summary 留待查项，查完 post 带 verificationId。只旁听可 pass。",
  rethink: "独立重想只带原题、题目要求和明确补充的条件。read 的 rethinkBasis 列出默认带入的正文楼号 inputSeqs，普通发言 optionalSeqs 默认不带。需要第 4 楼时由发起人另传 conditionSeqs:[4]，仅本次加入正文。答复的 inputSeqs 记录实际带入的楼号，baseCutoffSeq 只表示取材时全帖到哪一楼。",
  drive: "run 开始讨论，notify 只提醒原会话，均可用 seatIds 选人。waiting 表示已排队，running 表示开始调用，均用 read 查进度，无需重发。pause 或 stop 暂停调用，resume 恢复讨论，unseal 提前公开首答。",
  finish: "conclude 传 summary 和 readUpToSeq 保存本人读完后的结论，或不传二者让所选模型复核与汇报。open 是讨论开放，concluded 表示已保存结论。return 送回发起处。reveal 结帖后揭晓身份。",
  receipt: "写入可给稳定 requestId。结果不明用 check 只传原 requestId 回查，勿重发。使用隔离试用实例时，各操作均明确传 useBootstrap=true，不会转发到其他实例。",
};


async function readInput() {
  if (process.stdin.isTTY) return {};
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "";
  try {
    for await (const chunk of process.stdin) raw += decoder.decode(chunk, { stream: true });
    return JSON.parse((raw + decoder.decode()).trim() || "{}");
  } catch { throw Error("请用标准输入传入 UTF-8 JSON 对象。"); }
}

// The service exposes both mobile and desktop projections. Don't send a
// model the same thread three times, or echo the entire thread after a post.
export function concise(action, data, args, useBootstrap) {
  if (action === "models" || action === "list" || action === "transcript" || action==="preview") return data;
  const { topicId, postRef, title, state = data.status, latestSeq, seq, replay, delivery, recorded, openUrl } = data;
  if (action === "discuss" || action === "reply" || action === "stop_sharing") {
    const receipt = thoughtReceipt(action, data, data.requestId || args.requestId);
    if (action !== "stop_sharing")
      receipt.next = { action:"reply", ...(postRef ? {postRef} : {topicId, ...(useBootstrap && {useBootstrap:true})}) };
    return receipt;
  }
  const out = { ok: true, topicId, ...(postRef && {postRef}), title, state, latestSeq, seq, replay, delivery, recorded, openUrl,
    requestId: data.requestId || args.requestId };
  if (!topicId) return out;
  const t = data.topic || {};
  if (!delivery && t.delivery) out.delivery = t.delivery;
  const floors = action === "read" ? data.floors || t.posts || [] : undefined;
  if (floors) {
    out.floors = floors.map(({ authorLabel, replySeq, ...post }) => ({
      ...post, ...(authorLabel !== post.alias && {authorLabel}), ...(replySeq !== post.parentSeq && {replySeq}),
    }));
    if (t.redlines) out.redlines = t.redlines;
  }
  if (t.notice) out.notice = t.notice;
  if (t.historyNotice) out.historyNotice=t.historyNotice;
  if (t.reportContinuation) out.reportContinuation=t.reportContinuation;
  if (t.progress) {
    out.progress = t.progress;
    const {waiting,running}=t.progress;
    out.stateHint = "本轮已受理，"+waiting+" 位排队，"+running+" 位已开始调用。稍后用 read 核对，无需再次发起。";
  } else if (state==="open") {
    out.stateHint = t.blindPending ? "首答仍在封存，尚未结帖。" :
      data.conclusion?.stale ? "有新信息未纳入上次结论。" : "讨论开放，尚未保存结论。需要汇总时用 conclude。";
  } else if (state==="concluded" && data.conclusion?.seq && !data.conclusion.stale) {
    out.stateHint = "结论已保存在第 "+data.conclusion.seq+" 楼。";
  }
  if (t.rethinkBasis) {
    out.rethinkBasis = t.rethinkBasis;
    const example=t.rethinkBasis.optionalSeqs.at(-1);
    if (example && !t.progress && state==="open") out.rethinkHint = "下次独立重想默认带原题、题目要求和 inputSeqs 中的正文。optionalSeqs 中的留言默认不带入。若第 "+example+" 楼是本次补充条件，请给 rethink 加 conditionSeqs:["+example+"]。";
  }
  if (floors?.some(p=>p.inputSeqs)) out.inputHint = "答复的 inputSeqs 列出实际带入的正文楼号。baseCutoffSeq 只是取材时全帖的最后楼号。";
  if (t.blindPending != null) out.blindPending = t.blindPending;
  if (t.anonymous != null) out.anonymous = t.anonymous;
  if (t.revealed) out.revealed = true;
  if (t.canManage) out.canManage = true;
  if (t.budget) Object.assign(out, { budget:t.budget, calls:t.calls, rounds:t.rounds });
  const seats = data.participants || t.participants || t.seats;
  if (seats?.length)
    out.participants = seats.map(({ id, status, ...seat }) => ({
      ...seat, ...(id !== seat.seatId && {id}), ...(status !== seat.state && {status}),
    }));
  if (data.pendingVerifications?.length) out.pendingVerifications = data.pendingVerifications;
  if (data.conclusion) {
    const { summary, ...rest } = data.conclusion;
    out.conclusion = floors?.some(p => p.seq === rest.seq) || args.afterSeq >= rest.seq
      ? rest : { ...rest, summary };
  }
  // Never advance past unseen or sealed entries, including gaps in a page.
  let cursor = args.afterSeq ?? 0;
  for (const p of floors || []) {
    if (p.seq !== cursor + 1) break;
    cursor = p.seq;
  }
  out.next = { action:"read", topicId, ...(useBootstrap && { useBootstrap:true }),
    ...(floors && cursor && { afterSeq:cursor }) };
  return out;
}

export async function run(action, input) {
  if (!action || ["help", "-h", "--help"].includes(action)) return help;
  check(Object.hasOwn(fields, action), "请用 help 查看议题动作。");
  const raw = input ?? await readInput();
  const byRef = ["transcript", "reply", "post", "stop"].includes(action);
  const needsTopic = !byRef && !["list", "models", "check", "create", "locate", "discuss"].includes(action);
  const write = !readOnly.has(action);
  only(raw, [...fields[action], "action", "useBootstrap", "full", ...(byRef ? ["topicId","postRef"] : needsTopic ? ["topicId"] : []),
    ...(write || action === "check" ? ["requestId"] : [])]);
  const { action: supplied, full = false, ...params } = raw;
  check(supplied === undefined || supplied === action, "参数中的动作与命令行不一致。");
  check(typeof full === "boolean", "full 只接受布尔值。");
  const {action: operation, args, useBootstrap} = thoughtRequest(action, {...params,full});
  const { actor } = origin(process.env);
  const sessionId = actor === "codex" ? process.env.CODEX_THREAD_ID : process.env.ANTIGRAVITY_CONVERSATION_ID;
  // invokeThought binds the actual host and session to the return address.
  if (args.origin !== undefined) only(args.origin, ["clientKind", "roomId", "messageId", "versionId"]);
  if (needsTopic) check(typeof args.topicId === "string" && args.topicId.trim(), "请传 topicId，可用 list 找回。");
  if (action === "discuss") {
    check(args.to!=null && (!Array.isArray(args.to)||args.to.length),"请用 to 指定要一起讨论的同伴。");
    if (args.from !== undefined) text(args.from, "from", 24000);
    if (args.question !== undefined) text(args.question, "question", 24000);
  }
  if (action==="locate"){
    const {locateTopic}=await import("../daemon/thought-locator.mjs");
    return locateTopic({topicId:args.topicId,deliveryId:args.deliveryId,postRef:args.postRef,actor,sessionId});
  }
  if(args.attachments!==undefined)check(Array.isArray(args.attachments)&&args.attachments.length,
    "请带入选中的原附件，纯文字可省略 attachments。");
  if (write && !Object.hasOwn(args, "requestId")) args.requestId = "thought-" + randomUUID();
  if (write || action === "check")
    check(typeof args.requestId === "string" && args.requestId.trim(), "请传原 requestId。");
  const api = await thoughtClient(useBootstrap);
  if(args.attachments||args.reviewRef!==undefined||args.reviewSeq!==undefined||args.repeatMaterials!==undefined||action==="retry_report"){
    const help=await api({action:"help"});
    check(action==="retry_report"?help.retryReport===true:help.materials===true,
      "这个中枢尚不支持本次材料核对或补看，未发出请求。请更新后再试。");
    if(args.repeatMaterials!==undefined)check(help.repeatMaterials===true,
      "当前中枢还不能按选择补发原件。本次未发起复核，请更新后再试。");
  }else if (action==="rethink" && args.conditionSeqs?.length) {
    const help=await api({action:"help"});
    check(help.conditionSeqs===true,"当前中枢还不能按楼号带入补充条件。此次未发起复核，请在更新中枢后再试。");
  }
  let result;
  try {
    result = await api({ action: operation === "reply" ? "post" : operation, ...args, actor, sessionId });
  } catch (error) {
    const reason = error.structuredContent?.reason;
    if (reason === "rejected"){
      if(action==="read"&&error.structuredContent.status===404)
        throw Error(error.message+" 可用 locate 加原 topicId 只读查找正式与试用入口。");
      throw error;
    }
    if (!write) {
      if (reason) throw Error("本次议题查询未确认，请稍后按原参数重读。");
      throw error;
    }
    const lookup = { requestId:args.requestId, ...(useBootstrap && { useBootstrap:true }) };
    throw Error("本次写入结果待确认。" +
      " 请先用 node scripts/exo-thought.mjs check 回查，标准输入为 " + JSON.stringify(lookup) + "，勿重复发起。");
  }
  return full ? result : concise(operation, result, args, useBootstrap);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    check(process.argv.length <= 3, "请将参数作为 UTF-8 JSON 从标准输入传入。");
    console.log(JSON.stringify(await run(process.argv[2])));
  } catch (error) {
    console.error(error.message);
    if (error.structuredContent?.candidates)
      console.log(JSON.stringify({...error.structuredContent, error:error.message}));
    process.exitCode = 1;
  }
}
