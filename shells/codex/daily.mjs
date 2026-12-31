import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { isAbsolute, relative, resolve } from "node:path";
import { check, connect, digest, memoryRoute, only, same, text, workspace } from "./runtime.mjs";
import { roomFields, roomWrites } from "./room-actions.mjs";
import { uuid as isUuid } from "./assist-protocol.mjs";

const keys = words => words.split(/\s+/).filter(Boolean);
const properties = words => Object.fromEntries(keys(words).map(k=>[k,{}]));
const keyFields = "requestId idempotencyKey";
const swarm = {
  list:"includeSessions",sessions:"",sync:"roomId",ai_reply:"roomId text alias mentions bindingId eventId",
  task:"roomId title status assignee owner taskId reviewer branch commitSha commit blocked comment note description alias eventId",
  pr:"roomId url title taskId reviewer commit commitSha summary untestedScope alias eventId",
  review:"roomId prId url verdict note comment commit commitSha testedCommitSha alias eventId",
  ack:"roomId alias eventId messageId deliveryId bindingId summary",stop:"roomId reason",interrupt:"roomId reason",
  auto_bind:"roomId alias",auto_join:"inviteUri displayName alias skipBind",
};
const alias={read:"sync",reply:"ai_reply",send:"ai_reply",rooms:"list"};
export const swarmActions = [...Object.keys(swarm), ...Object.keys(alias)];
const coreBoard = {
  wb_ticket: {list:"",snapshot:"",retire:"ticketId ticketIds columns olderThanIso reason supersededBy"},
  wb_plan: {toc:"",discard_draft:"draftId reason",cleanup_drafts:"draftIds topic beforeIso all reason"},
};
export const boardActions = [...Object.keys(coreBoard.wb_ticket), ...Object.keys(coreBoard.wb_plan), "archive","close"];
const extra = "ticketId ticketRef nodeId nodeRef directionRef deliveryId message text note content topic summary title task " +
  "to from question groupId replyTo detail mentionTargets autoReplyTarget attachments keepWorking done " +
  "targetHostId targetSessionId filePath expectedVersion expectedSha256 rule rules reportId " +
  "testedVersion deliveryVersion deliverables usageGuide verdict report environment operations blueprintCheck " +
  "coveredScope uncoveredScope missingBlocks outsideScope versionId postRef topicId scope replySeq tail limit find " +
  "seatId planId confirmed invite requiredScope whyChanged node useBootstrap budgetChars full throughSeq afterSeq beforeSeq offsetSeq offset " +
  "requestIds operation wake preview allowReply claimId minutes global directionRef draftId notify";
export const businessFields = { ...roomFields, ...properties([keyFields,extra,...Object.values(swarm),
  ...Object.values(coreBoard.wb_ticket),...Object.values(coreBoard.wb_plan)].join(" ")) };
export const preferenceOps = ["save_preference","list_preferences"];
export const preferenceFields = properties("rule rules title summary appliesTo category exceptions includeInactive "+keyFields);
const execFields = {
  undo:"undoOp action filePath file files snapshotId mode hash label note",
  preview:"previewOp action html content autoSwitch filePath versionId versionIds label kind items reason keepLatest dedupeByLabel includeApproved replaceSameLabel",
};
const busFields = { directory:"", capabilities:"", manifest:"full", status:"",
  borrow:"capability task targetHostId dryRun payload args timeoutMs" };
export function dailyTools(tool) {
  const make = (name,description,fields) => tool(name,description,{
    op:{type:"string",enum:Object.keys(fields)},workspaceDir:{type:"string"},
    ...properties([...Object.values(fields),keyFields].join(" ")),
  },["op"]);
  return [
    make("exo_exec","改稿前留底用 undo 加 undoOp=snapshot 和 filePath。看效果用 preview 加 previewOp=register、workspaceDir、filePath。列出或恢复备份用 list 或 revert，恢复前核对选中版本。",execFields),
    make("exo_bus","查可用能力用 directory。已获授权再用 borrow 加 capability 和 task，dryRun:true 只预检。",busFields),
  ];
}

function merged(key, left, right) {
  check(left === undefined || right === undefined || isDeepStrictEqual(left,right),key+" 顶层和 args 值冲突，请只保留一份。");
  return left === undefined ? right : left;
}

// Resolve aliases before deciding which operations need a key. Keep the
// supplied key on a retry. Two independent calls always receive distinct IDs.
export function organize(input) {
  const {args: nested = {}, organId: topOrgan, workspaceDir, op, action: topAction, ...flat} = input;
  check(nested && typeof nested === "object" && !Array.isArray(nested), "args 需为对象。");
  only(flat, Object.keys(businessFields));
  const args = { ...nested };
  for (const [k,v] of Object.entries(flat)) args[k]=merged(k,v,args[k]);
  const ws=merged("workspaceDir",workspaceDir,args.workspaceDir);
  delete args.workspaceDir;
  const action=merged("action",topAction,args.action);
  const organ=merged("organId",topOrgan,args.organId);
  const organId=organ===undefined ? "project-team" : organ;
  delete args.action;
  delete args.organId;
  // Legacy status probes sent a display-only actor. Never forward it as identity.
  if (organId==="project-team" && action==="status") delete args.actor;
  for (const k of ["actor","sessionId","hostId","fromHost","fromSessionId","senderKind","__proto__","constructor","prototype"])
    check(!Object.hasOwn(args,k),"身份由宿主提供，不能指定 "+k+"。");
  if (Object.hasOwn(args,"idempotencyKey")) {
    args.requestId=merged("requestId",args.requestId,args.idempotencyKey);
    delete args.idempotencyKey;
  }
  const normalized={organId, action, args, ...(op!==undefined && {op}), ...(ws!==undefined && {workspaceDir:ws})};
  if (organId==="wb_ticket" && ["archive","close"].includes(action)) normalized.action="retire";
  if (organId==="team-swarm") {
    if(Object.hasOwn(alias,action)) normalized.action=alias[action];
    if (["ai_reply","task","pr","review"].includes(normalized.action) && args.eventId!==undefined)
      args.requestId=merged("requestId",args.requestId,args.eventId);
  }
  if (organId==="wb_submit" || organId==="wb_review") {
    const expected=organId.slice(3);
    check(!action || action===expected,organId+" 的动作应为 "+expected);
    normalized.action=expected;
    normalized.organId="project-team";
  }
  if (organId==="wb_ticket" && ["dispatch","start","rework","open_question"].includes(action))
    normalized.organId="project-team";
  return normalized;
}

const teamWrites=new Set(keys("commit overview annotate draft preview artifact_write seat_plan seat_send direction align propose respond discuss claim release dispatch start submit rework review open_question invite finding reply send room_send room_status room_ack"));
export function newRequest(name,a) {
  let target=a, needed=false;
  if (name==="exo_organ") {
    target=a.args;
    if(a.organId==="project-room") needed=roomWrites(a.action);
    else if(a.organId==="thought") needed=["discuss","reply","stop"].includes(a.action);
    else if(a.organId==="team-swarm")needed=!["sync","list","sessions"].includes(a.action);
    else needed=(teamWrites.has(a.action) && !(a.action==="seat_send" && target.planId)) ||
        ["retire","discard_draft","cleanup_drafts"].includes(a.action);
  } else if(name==="exo_send" || name==="exo_open")needed=true;
  else if(name==="exo_memory")needed=a.op==="save_preference";
  else if(name==="exo_exec")needed=(a.previewOp||a.undoOp||a.action||"list")!=="list";
  else if(name==="exo_bus")needed=a.op==="borrow" && a.dryRun!==true;
  if (!needed) return;
  const id=merged("requestId",target.requestId,target.idempotencyKey);
  const requestId=id===undefined?randomUUID():id;
  check(typeof requestId==="string" && /^[A-Za-z0-9._-]{1,100}$/.test(requestId),"请使用原请求编号 requestId，不能留空。");
  target.requestId=requestId;
  delete target.idempotencyKey;
  return requestId;
}

function originSession(required=false) {
  const id=process.env.CODEX_THREAD_ID?.trim();
  check(!process.env.ANTIGRAVITY_CONVERSATION_ID?.trim() && (!required || isUuid(id)),
    "请从 Codex 原会话发起，不能从其他宿主代填身份。");
  return id;
}
export async function swarmCall(action,args,ws,api) {
  check(Object.hasOwn(swarm,action),"不支持的团队动作。");
  const read = ["list","sync","sessions"].includes(action);
  only(args,keys(swarm[action]+(read?"":" requestId")));
  if (keys(swarm[action]).includes("roomId")) text(args.roomId,"roomId",180);
  if (action==="ai_reply") text(args.text,"text");
  const sessionId=originSession(!read);
  api ??= await connect();
  const invoke=async (op,values)=>{
    const res=await api("/api/exoskeleton/organ/call",{
      actor:"codex",...(sessionId && {sessionId}),...(ws && {workspaceDir:ws}),
      organId:"team-swarm",action:op,args:values,
    });
    check(res?.ok===true && res.organId==="team-swarm" && res.action===op && res.data && res.data.ok!==false,
      res?.error || "未核实团队操作。");
    return res.data;
  };
  const values={...args};
  if (action==="task" && values.description!==undefined) {
    values.note=merged("note",values.note,values.description);
    delete values.description;
  }
  if(action==="ack") {
    // The event being read is distinct from this operation's request ID.
    const event=merged("eventId",values.eventId,values.messageId);
    check(Boolean(event)!==Boolean(values.deliveryId),"每次只签收一条，请传 eventId 或 deliveryId。");
    text(event || values.deliveryId,"原件编号",120);
    delete values.messageId;
    delete values.requestId;
    if(event)values.eventId=event;
    const snapshot=await invoke("sync",{roomId:values.roomId});
    const mine=snapshot.room?.bindings?.find(b=>b.sessionId===sessionId && b.hostId==="codex");
    check(mine?.bindingId,"请在已绑定本群的 Codex 原会话签收。");
    values.bindingId=merged("bindingId",values.bindingId,mine.bindingId);
  }
  if(action==="auto_join" || action==="auto_bind") {
    if (action==="auto_join") {
      text(values.inviteUri,"inviteUri",4096);
      values.announce=false;
    }
    if(action==="auto_bind" || values.skipBind!==true) {
      const sessions=(await invoke("sessions",{})).sessions;
      check(sessions?.some(s=>s.hostId==="codex" && s.sessionId===sessionId && (!ws || same(s.workspaceDir,ws))),
        "未找到当前 Codex 会话，不会改绑其他会话。");
      Object.assign(values,{hostId:"codex",sessionId});
    }
  }
  const result=await invoke(action,values);
  const hit=result.snapshot?.room?.roomId || result.room?.roomId;
  check(!args.roomId || !hit || hit===args.roomId,"返回的团队群与目标不一致。");
  if(result.bound) check(result.bound.hostId==="codex" && result.bound.sessionId===sessionId,"绑定结果和原会话不符，请核对。");
  return result;
}

let rpcId=0;
// The daemon persists receipts for restores and cleanup. Always let it resolve
// those, even after a disconnect. Share calls locally only for legacy tools
// without a durable receipt.
const recent = new Map();
async function invokeOnce(api, name, args) {
  const write = (name==="exo_exec" && args.op==="preview" && ["register","switch","approve"].includes(args.previewOp))
    || (name==="exo_bus" && args.op==="borrow" && !args.dryRun)
    || (name==="exo_memory" && args.op==="save_preference");
  if (!write || !args.requestId) return invokeCore(api,name,args);
  const key = JSON.stringify([api.origin,process.env.CODEX_THREAD_ID,args.workspaceDir,args.requestId]);
  const stamp = digest(JSON.stringify([name,args], (_,v) => v && typeof v==="object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v));
  const seen = recent.get(key);
  if (seen) {
    check(seen.stamp===stamp,"同一请求号的操作或内容已变，请核对原请求。");
    check(!seen.unknown,"这次操作没有收到完整回执，请先查看现状，未重复执行。");
    return {...structuredClone(await seen.result),replay:true};
  }
  if (recent.size>=128) {
    const oldest = [...recent].find(([,entry]) => entry.done);
    check(oldest,"仍有操作在执行，请稍后再试。");
    recent.delete(oldest[0]);
  }
  const entry = {stamp,result:invokeCore(api,name,args)};
  recent.set(key,entry);
  try {
    return structuredClone(await entry.result);
  } catch (error) {
    entry.unknown = true;
    delete entry.result;
    throw error;
  } finally {
    entry.done = true;
  }
}

export async function coreTool(name, values, api) {
  const args={...values};
  const {op,organId,action,requestId} = args;
  if (name==="exo_organ") {
    const fields=coreBoard[organId];
    check(fields && Object.hasOwn(fields,action),"当前板面不支持该操作。");
    check(args.workspaceDir,"请指定工单或草稿所属项目。");
    only(args.args, keys(fields[action]+" requestId"));
    if (action==="retire") check(args.args.ticketId || args.args.ticketIds?.length || args.args.columns?.length || args.args.olderThanIso,
      "请明确要归档的工单或范围。");
    if (action==="discard_draft") text(args.args.draftId,"draftId");
    if (action==="cleanup_drafts") check(args.args.draftIds?.length || args.args.topic || args.args.beforeIso || args.args.all===true,
      "请明确要归档的草稿范围。");
    args.op="call";
    const {requestId: key,...business}=args.args;
    if (key!==undefined) args.requestId=key;
    args.args=business;
  } else {
    const fields = name==="exo_bus"?busFields[op]:name==="exo_exec"?execFields[op]:
      op==="save_preference"?"rule rules title summary appliesTo category exceptions":"includeInactive";
    check(typeof fields==="string","未选择可用的操作。");
    only(args, keys(fields+" op workspaceDir "+keyFields));
    if (name==="exo_memory" && op==="save_preference") {
      check(args.rule?.trim() || args.summary?.trim() || args.rules?.length,"请写明机主要求长期记住的规则。");
      args.actor="codex";
    }
    if (name==="exo_bus" && op==="borrow") {
      text(args.capability,"capability");
      check(args.dryRun===undefined || typeof args.dryRun==="boolean","dryRun 应为布尔值。");
      args.fromHost="codex";
    }
    if(name==="exo_exec") {
      const sub=merged("action",args[op+"Op"],action) || "list";
      const valid = op==="undo"?["snapshot","revert","list"]:["register","switch","approve","list","prune","remove"];
      check(valid.includes(sub),"不支持的"+op+"动作");
      check(sub!=="list" || !Object.keys(args).some(k=>!["op","action",op+"Op","workspaceDir",...(op==="undo" && (action || args.undoOp)?["filePath","file"]:[])].includes(k)),
        "请指定 "+op+"Op，未执行写入。");
      if(sub==="revert") check(args.snapshotId || args.hash,"请指定要恢复的备份。");
      if (op==="undo") {
        const single=merged("filePath",args.filePath,args.file);
        if (single!==undefined) {
          text(single,"filePath",4096);
          check(!args.files,"请选择单个文件或 files 数组。");
          check(args.workspaceDir || isAbsolute(single),"相对路径还需要 workspaceDir。");
          args.filePath=single;
          delete args.file;
        }
        if(sub==="revert")check(args.workspaceDir || single,"请指定要恢复的工作区或原文件。");
      }
      if(sub==="snapshot") {
        const paths=args.files??[args.filePath??args.file];
        check(Array.isArray(paths) && paths.length && paths.every(p=>typeof p==="string" && p.trim()),
          "请指定需要备份的文件。");
        check(args.workspaceDir || paths.every(p=>isAbsolute(p)),"相对路径还需要 workspaceDir。");
        const ws=args.workspaceDir || resolve(paths[0],"..");
        for (const p of paths) {
          const rel=relative(resolve(ws),resolve(ws,p));
          check(rel && !isAbsolute(rel) && !/^\.\.(?:[\\/]|$)/.test(rel),"文件不属于同一项目。");
        }
      } else if(op==="preview") check(args.workspaceDir,"请指定预览所属项目。");
      args[op+"Op"]=sub;
      delete args.action;
    }
    if(requestId) args.idempotencyKey=requestId;
  }
  if(args.workspaceDir)args.workspaceDir=await workspace(args.workspaceDir);
  api ??= await connect();
  return invokeOnce(api,name,args);
}

async function invokeCore(api,name,args) {
  const id=++rpcId;
  const reply=await api(memoryRoute,{jsonrpc:"2.0",id,method:"tools/call",params:{name,arguments:args}});
  check(reply?.id===id && reply.jsonrpc==="2.0","中枢返回了另一笔操作的回执。");
  const result=reply.result, payload=result?.structuredContent;
  if (reply.error || result?.isError || !payload || payload.ok===false || payload.data?.ok===false)
    throw Object.assign(Error(reply.error?.message || payload?.error || payload?.data?.error || result?.content?.[0]?.text || "未确认操作结果。"),
      {structuredContent:{...payload,ok:false}});
  const returned=payload.workspaceDir||payload.data?.workspaceDir;
  if (args.workspaceDir && returned) check(same(returned,args.workspaceDir),"中枢回执来自其他项目。");
  return payload;
}

export const isBoardAction = (organId, action) =>
  Object.hasOwn(coreBoard,organId) && Object.hasOwn(coreBoard[organId],action);
