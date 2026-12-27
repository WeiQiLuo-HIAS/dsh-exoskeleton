// Only available to paired mobile clients. Reuse the selected thread,
// preserve the current account and never invent a substitute conversation.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, lstatSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { installedCodex } from "./codex-return.mjs";
import { codexLocal, deliverCodex } from "./codex-local-client.mjs";
import * as history from "./codex-mobile-read.mjs";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const idOk = x => typeof x === "string" && x.length > 0 && x.length <= 120 && x.trim() === x && !/[\x00-\x1f]/.test(x);
const digest = s => createHash("sha256").update(s).digest("hex");
const same = (a,b) => !!(a && b && isAbsolute(a) && isAbsolute(b) && !relative(a,b));
const fail = (reason,error,status=409) => ({ok:false,status,reason,error});
const deviceKey = d => digest("shellmind:codex:" + d);
const validDevice = d => typeof d === "string" && !!d.trim() && d.length <= 512;
const unavailable = () => fail("codex_unavailable","暂时读不到本机 Codex 会话目录，请检查桌面端连接后刷新。",503);
const matchesProject = (a,b) => !a && !b || same(a,b);
const receiptWindow = 128, storeLimit = 16 * 1024 * 1024;
const hex = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const expired = row => ({
  ...fail("expired_receipt","本次投递已结案，近期回执已过期。请回看原会话，不要重发。"),
  hostId:"codex",sessionId:row.sid,workspaceDir:row.dir,requestId:row.key,deliveryId:row.id,
  ...(row.project ? {projectWorkspaceDir:row.project}:{}),completed:false,queued:false,partial:false,
});
function delegateFields(v) {
  if (!v) return;
  const fields = {};
  for (const name of ["refMessageId","refVersionId","uploadId"])
    if (typeof v[name]==="string" && v[name]) fields[name]=v[name];
  if (v.attachmentsAccepted===true && Number.isSafeInteger(v.acceptedAttachmentCount) && v.acceptedAttachmentCount>0) {
    fields.attachmentsAccepted=true;
    fields.acceptedAttachmentCount=v.acceptedAttachmentCount;
  }
  return Object.keys(fields).length ? fields : undefined;
}

function loadReceipts(db) {
  let st;
  try { st = lstatSync(db); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
  if (!st.isFile() || st.nlink !== 1 || st.size > storeLimit) throw Error("invalid receipt store");
  const {version, rows, checksum} = JSON.parse(readFileSync(db,"utf8"));
  if (![1,2].includes(version) || !Array.isArray(rows) ||
      (version === 2 ? checksum !== digest(JSON.stringify(rows)) : checksum !== undefined))
    throw Error("invalid receipt store");
  const ids = new Set(), keys = new Set();
  for (const r of rows) {
    const key = r.device + ":" + r.key;
    if (!hex(r.device) || !idOk(r.key) || !hex(r.fp) || typeof r.sid !== "string" || !uuid.test(r.sid) ||
        typeof r.id !== "string" || !/^SD-[a-z0-9]{6,16}-[a-z0-9]{1,12}$/.test(r.id) ||
        !isAbsolute(r.dir) || (r.project !== undefined && !isAbsolute(r.project)) ||
        ids.has(r.id) || keys.has(key) ||
        JSON.stringify(delegateFields(r.delegateReceipt)) !== JSON.stringify(r.delegateReceipt))
      throw Error("invalid receipt binding");
    ids.add(r.id);
    keys.add(key);
    if (version === 1 && (r.expired !== undefined || r.promptHash !== undefined || r.settledAt !== undefined))
      throw Error("invalid legacy receipt");
    if (r.expired === true && r.prompt === undefined && r.promptHash === undefined && r.settledAt === undefined) continue;
    if (r.expired !== undefined || !idOk(r.outcome) ||
        (r.settledAt !== undefined && !Number.isSafeInteger(r.settledAt)) ||
        (r.prompt === undefined ? !hex(r.promptHash) :
          r.promptHash !== undefined || !history.isDeliveryPrompt(r.prompt,r.id)))
      throw Error("invalid receipt prompt");
  }
  return rows;
}
// Local metadata may say notLoaded while the desktop is still working.
const runState = status => status === "active" ? "RUN_STATE_RUNNING" :
  status === "idle" ? "RUN_STATE_IDLE" : status === "systemError" ? "RUN_STATE_ERROR" : "RUN_STATE_UNKNOWN";

export function createCodexMobile({exoHome, allowed, file=installedCodex(), call=codexLocal,
  deliver=deliverCodex, read=history.readCodexMobile, readHistory=history.readCodexHistory} = {}) {
  const folder = join(exoHome, "tape");
  const db = join(folder, "mobile-codex-receipts.json");
  let rows = [], locked = false;
  try { rows = loadReceipts(db); } catch { locked = true; }
  const save = () => {
    // The key binding never expires. Only the most recent plaintext and
    // settled lookups have a window. A late answer gets a fresh window too.
    const retire = new Set(rows.filter(r=>r.settledAt !== undefined)
      .sort((a,b)=>a.settledAt-b.settledAt).slice(0,-receiptWindow));
    const updates = [];
    const packed = rows.map((r,i)=>{
      let patch;
      if (retire.has(r)) {
        patch={expired:true,prompt:undefined,promptHash:undefined,settledAt:undefined,
          outcome:undefined,reason:undefined,at:undefined};
      } else if (i < rows.length-receiptWindow && r.prompt !== undefined) {
        patch={promptHash:history.promptDigest(r.prompt),prompt:undefined};
      } else return r;
      updates.push([r,patch]);
      return {...r,...patch};
    });
    const bytes = JSON.stringify({version:2,rows:packed,checksum:digest(JSON.stringify(packed))});
    if (Buffer.byteLength(bytes) > storeLimit) throw Error("receipt store full");
    mkdirSync(folder,{recursive:true,mode:0o700});
    const tmp = db + "." + randomBytes(8).toString("hex") + ".tmp";
    writeFileSync(tmp, bytes, {flag:"wx",mode:0o600});
    try { renameSync(tmp, db); } catch (e) { try { unlinkSync(tmp); } catch {} throw e; }
    // Keep in-flight object references. A failed write must not retire a row.
    for (const [row,patch] of updates) Object.assign(row,patch);
  };
  const ongoing = new Map(), checking = new Map();
  const metadata = async (workspaceDir,sessionId) => {
    if (!file || (sessionId && !uuid.test(sessionId)) || (workspaceDir && !isAbsolute(workspaceDir)))
      return {sessions:[],directoryComplete:false};
    const rows=new Map(),seenCwd=new Map(),conflicts=new Set();
    let incompleteRow=false;
    const consume=page=>{
      if (!Array.isArray(page?.data)) throw Error("invalid page");
      for (const t of page.data) {
        if (typeof t?.id!=="string" || !uuid.test(t.id)) { incompleteRow=true;continue; }
        if ((sessionId&&t.id!==sessionId) ||
            t.parentThreadId || t.attachedToThreadId || t.ephemeral || t.archived || t.canAcceptDirectInput===false ||
            typeof t.cwd!=="string" || !isAbsolute(t.cwd) ||
            t.source?.subAgent || String(t.source||"").startsWith("subAgent") || conflicts.has(t.id)) continue;
        const knownCwd=seenCwd.get(t.id);
        if (knownCwd && !same(knownCwd,t.cwd)) { conflicts.add(t.id);rows.delete(t.id);continue; }
        if (!knownCwd) seenCwd.set(t.id,t.cwd);
        if (workspaceDir && !same(workspaceDir,t.cwd)) continue;
        if (rows.has(t.id)) continue;
        const at=new Date(Number(t.updatedAt||0)*1000);
        rows.set(t.id,{hostId:"codex",id:t.id,sessionId:t.id,workspaceDir:t.cwd,
          title:(String(t.name||"").trim()||"Codex · "+t.id.slice(0,8)).slice(0,160),
          runState:runState(t.status?.type),updatedAt:Number.isFinite(+at)?at.toISOString():""});
      }
    };
    let complete=await call(file,async rpc=>{
      const seen=new Set();
      let cursor;
      const fallbackRead = async () => {
        if (!sessionId || rows.has(sessionId) || conflicts.has(sessionId)) return false;
        try {
          const res = await rpc("thread/read", { threadId: sessionId, includeTurns: false });
          const t = res?.thread ?? (res && typeof res === "object" && typeof res.id === "string" ? res : null);
          if (t && t.id === sessionId) consume({ data: [t] });
          return rows.has(sessionId);
        } catch {
          return false;
        }
      };
      // Include all non-archived local threads rather than restricting to currentAccountOnly.
      // When targeting an explicit sessionId, fall back to thread/read if thread/list misses it.
      for (let page=0;page<64;page++) {
        let result;
        try {
          const exactFirst = Boolean(sessionId && page === 0);
          result=await rpc("thread/list",{currentAccountOnly:false,archived:false,
            sortKey:"updated_at",sortDirection:"desc",limit:exactFirst?1:80,
            ...(exactFirst?{includedThreadIds:[sessionId]}:{}), ...(workspaceDir?{cwd:workspaceDir}:{}),
            ...(cursor?{cursor}:{})});
          consume(result);
        } catch (e) {
          if (!page) {
            if (await fallbackRead()) return true;
            throw e;
          }
          return (await fallbackRead()) || false;
        }
        cursor=result.nextCursor;
        if (sessionId && rows.has(sessionId)) return true;
        if (cursor==null) {
          if (sessionId && !rows.has(sessionId) && !conflicts.has(sessionId)) await fallbackRead();
          return true;
        }
        if (typeof cursor!=="string" || !cursor.trim() || cursor.length>8192 || seen.has(cursor)) {
          return (await fallbackRead()) || false;
        }
        seen.add(cursor);
      }
      return (await fallbackRead()) || false;
    });
    // Single-page transports must pass the same projection. Never expose raw
    // thread records (previews, source fields, etc.) to directory consumers.
    if (Array.isArray(complete?.data)) {
      consume(complete);
      complete=complete.nextCursor==null;
    }
    const directoryComplete=complete===true && !conflicts.size && !incompleteRow;
    return {sessions:[...rows.values()],directoryComplete,
      ...(!directoryComplete?{warning:"Codex 目录未读完，请刷新后再次核对成员。"}:{})};
  };
  const codexListInTest = Boolean(
    process.env?.VITEST
    || String(process.env?.NODE_ENV || "").trim().toLowerCase() === "test"
    || process.env?.NODE_TEST_CONTEXT,
  );
  const codexListTtlMs = codexListInTest ? 0 : 4000;
  const codexListCache = new Map(); // workspaceDir -> { at, value, inFlight }
  async function listCodexMobile({workspaceDir="", forceRefresh=false}={}) {
    if (!file) return unavailable();
    const key = typeof workspaceDir === "string" ? workspaceDir.trim() : "";
    const now = Date.now();
    const cur = codexListCache.get(key);
    if (!forceRefresh) {
      if (cur?.inFlight) return cur.inFlight;
      if (codexListTtlMs > 0 && cur?.value && now - cur.at < codexListTtlMs) return cur.value;
    }
    const p = Promise.resolve().then(async () => {
      try { return {ok:true,...await metadata(workspaceDir)}; }
      catch { return unavailable(); }
    }).then((val) => {
      if (codexListTtlMs > 0 && val?.ok !== false) {
        codexListCache.set(key, { at: Date.now(), value: val, inFlight: null });
      } else {
        const latest = codexListCache.get(key);
        if (latest?.inFlight === p) codexListCache.delete(key);
      }
      return val;
    });
    codexListCache.set(key, { at: cur?.at || 0, value: cur?.value || null, inFlight: p });
    return p;
  }
  // The native directory pins a selected thread. A project is a separate delivery scope:
  // the owner can ask a thread born in new-chat to work in another directory.
  const selected = async ({deviceId,sessionId,workspaceDir,projectWorkspaceDir}) => {
    if (!validDevice(deviceId) || typeof sessionId!=="string" || !uuid.test(sessionId) ||
        [workspaceDir,projectWorkspaceDir].some(x=>x!=null && x!=="" &&
          (typeof x!=="string" || x.includes("\0") || !isAbsolute(x))))
      return fail("invalid_target","请选择原会话并提供有效的绝对目录。",400);
    if (!file) return unavailable();
    const page=await metadata("", sessionId);
    const t=page.sessions.find(x=>x.id===sessionId);
    if (!t) return page.directoryComplete
      ? fail("codex_thread_missing","未找到可接收输入的指定原会话，请刷新列表并核对是否已归档。",404)
      : fail("codex_directory_incomplete","目录不完整或同号会话目录冲突，暂时无法核实目标。",503);
    if (workspaceDir && !same(t.workspaceDir,workspaceDir))
      return fail("codex_workspace_mismatch","原会话的工作目录与所选目录不符，请刷新该会话。");
    return t;
  };
  async function historyCodexMobile(input) {
    try {
      const t = await selected(input);
      if (t.ok===false) return t;
      if (!readHistory) return unavailable();
      const r = await readHistory(file,{targetSessionId:t.id,cursor:input.cursor||undefined});
      return r?.ok ? {ok:true,hostId:"codex",sessionId:t.id,workspaceDir:t.workspaceDir,messages:r.messages,
        ...(r.nextCursor?{nextCursor:r.nextCursor}:{})} : fail("history_unavailable","暂未取到该会话的可见历史，请刷新。",503);
    } catch { return unavailable(); }
  }
  const result = (row, r) => {
    const complete = r?.state === "replied" && !!r.reply?.trim();
    const partial = !complete && r?.partial === true && !!r.reply?.trim();
    const base={hostId:"codex",sessionId:row.sid,workspaceDir:row.dir,requestId:row.key,deliveryId:row.id,
      ...(row.project ? {projectWorkspaceDir:row.project}:{}),
      ...(row.delegateReceipt ? {delegateReceipt:row.delegateReceipt}:{}),
      wakeState:row.outcome,completed:complete,partial,queued:!complete};
    if (complete || partial) return {ok:true,...base,deliveryStatus:complete ? "replied":"in_progress",reply:r.reply};
    if (["rejected","unavailable"].includes(row.outcome) || r?.state === "failed")
      return {...base,...fail("codex_rejected","原会话没有接受本次请求，请检查桌面端并按原投递核对。"),queued:false};
    if (r?.state === "pending" && r?.reason !== "prompt_not_found" && r?.turnStatus)
      return {ok:true,...base,deliveryStatus:"in_progress",reply:"已在原会话看到本条消息，尚待回复。"};
    const queued = ["queued","queued_warning"].includes(row.outcome);
    return {ok:true,...base,queued,deliveryStatus:queued ? "queued_codex" : row.outcome==="inserted"?"inserted":"unconfirmed",
      reply:row.outcome==="inserted"?"已插入正在进行的会话，等候回复。" : queued ?
        (row.outcome==="queued_warning" ? "已排入原会话，宿主未确认恢复。":"已排入原会话，尚未确认执行。") :
        "尚未核实投递，请查原号，不要重发。"};
  };
  async function check(row) {
    if (row.expired) return expired(row);
    if (checking.has(row.id)) return checking.get(row.id);
    const lookup={targetSessionId:row.sid,deliveryId:row.id,
      ...(row.prompt ? {expectedPrompt:row.prompt} : {expectedPromptDigest:row.promptHash})};
    const job=Promise.resolve().then(()=>read(file,lookup))
      .then(r=>{
        const answer=result(row,r);
        if (!row.expired && row.settledAt === undefined && (answer.completed || r?.state === "failed")) {
          row.settledAt=Date.now();
          // Losing a cleanup write keeps the original reservation readable.
          try { save(); } catch { delete row.settledAt; }
        }
        return answer;
      },()=>result(row)).finally(()=>checking.delete(row.id));
    checking.set(row.id,job);
    return job;
  }
  async function readCodexMobile(input) {
    if (locked) return fail("receipt_store_unavailable","无法读取本机投递记录，请保留原号并检查存档。",503);
    try {
      const t=await selected(input);
      if (t.ok===false) return t;
      const device=deviceKey(input.deviceId);
      const row=rows.findLast(x=>x.device===device && x.sid===t.id && same(t.workspaceDir,x.dir) &&
        matchesProject(x.project,input.projectWorkspaceDir) &&
        (!input.requestId || input.requestId===x.key) && (!input.deliveryId || input.deliveryId===x.id));
      if (!row) return fail("not_found","本设备在该原会话没有对应的投递。",404);
      return await check(row);
    } catch { return unavailable(); }
  }
  async function sendCodexMobile(input) {
    const {sessionId,deviceId,requestId:key,text,timeoutMs}=input;
    if (locked) return fail("receipt_store_unavailable","无法读取本机投递记录，未发出新消息。请核对原件。",503);
    if (!validDevice(deviceId) || !uuid.test(sessionId) || !idOk(key) ||
        typeof text!=="string" || !text.trim() || text.length>14000 || text.includes("\0"))
      return fail("invalid_input","请在原设备选择会话并发送 1 到 14000 字的文本。",400);
    try {
      const t = await selected(input);
      if (t.ok===false) return t;
      const project=input.projectWorkspaceDir || "";
      const delegateReceipt=delegateFields(input.delegateReceipt);
      const device=deviceKey(deviceId), fp=digest(JSON.stringify([sessionId,t.workspaceDir,text]));
      const prior = rows.find(x=>x.device===device && x.key===key);
      if (prior) return prior.fp===fp && matchesProject(prior.project,project)
        && JSON.stringify(prior.delegateReceipt)===JSON.stringify(delegateReceipt)
        ? await check(prior) : fail("request_conflict","同一编号已用于其他项目、版本、内容或会话，未再次发送。");
      if (typeof allowed !== "function" || allowed(t.workspaceDir)!==true ||
          (project && !same(project,t.workspaceDir) && allowed(project)!==true))
        return fail("paused","已暂停执行或当前策略不允许发信。",403);
      if (ongoing.has(sessionId)) return fail("busy","上一条正在交给原会话，请先查看进度。");
      const id="SD-"+Date.now().toString(36)+"-"+randomBytes(5).toString("hex");
      const origin = deviceId === "desktop:peek" ? "外骨骼桌面来信" :
        deviceId.startsWith("room:") ? "外骨骼群消息" : "ShellMind 手机来信";
      const prompt="【"+origin+" "+id+"】\n"+text.trim();
      const row={id,sid:sessionId,dir:t.workspaceDir,key,fp,device,prompt,outcome:"attempting",at:new Date().toISOString(),
        ...(project ? {project}:{}),...(delegateReceipt ? {delegateReceipt}:{})};
      rows.push(row);
      // Never submit without the durable reservation. A failed preflight
      // must not turn into a phantom success on this process's next retry.
      try { save(); } catch {
        rows.pop();
        return fail("receipt_store_unavailable","无法保存投递原号，本次未发送。请检查本机存档。",503);
      }
      ongoing.set(sessionId,id);
      try {
        const r=await deliver(file,{sessionId,text:prompt,mode:"insert"});
        row.outcome=r?.state||"unknown";
        row.reason=r?.reason;
        if (["unavailable","rejected"].includes(row.outcome)) row.settledAt=Date.now();
      } catch { row.outcome="unknown"; }
      finally { ongoing.delete(sessionId); save(); }
      if (["unavailable","rejected"].includes(row.outcome)) return result(row);
      const stop=Date.now()+Math.min(85000, Math.max(0, Number(timeoutMs)||0));
      let answer=result(row), gap=950;
      while (Date.now()+gap+950<stop) {
        await delay(gap);
        answer=await check(row);
        if (!answer.ok || answer.completed || answer.partial) break;
        gap=Math.min(4500,gap*1.7);
      }
      return answer;
    } catch { return fail("codex_uncertain","尚未核实投递，请保留原编号并查回复，不要另发。",503); }
  }
  async function checkCodexTarget(input) {
    if (locked) return fail("receipt_store_unavailable","无法读取本机投递记录，请保留原号并检查存档。",503);
    try {
      const t=await selected(input);
      if (t.ok===false) return t;
      if (typeof allowed!=="function" || !allowed(t.workspaceDir) ||
          (input.projectWorkspaceDir && !same(input.projectWorkspaceDir,t.workspaceDir) && !allowed(input.projectWorkspaceDir)))
        return fail("paused","已暂停执行或当前策略不允许发信。",403);
      return {ok:true,sessionId:t.id,workspaceDir:t.workspaceDir};
    } catch { return unavailable(); }
  }
  return {entryAvailable:!!file,listCodexMobile,historyCodexMobile,sendCodexMobile,readCodexMobile,checkCodexTarget};
}
