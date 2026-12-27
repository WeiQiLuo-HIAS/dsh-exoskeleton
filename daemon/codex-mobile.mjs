// Only available to paired mobile clients. Reuse the selected thread,
// preserve the current account and never invent a substitute conversation.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, existsSync, lstatSync, readFileSync, writeFileSync, renameSync } from "node:fs";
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
const unavailable = () => fail("codex_unavailable","电脑尚未确认当前 Codex 账号的原会话，请检查登录或刷新列表。",503);
// Local metadata may say notLoaded while the desktop is still working.
const runState = status => status === "active" ? "RUN_STATE_RUNNING" :
  status === "idle" ? "RUN_STATE_IDLE" : status === "systemError" ? "RUN_STATE_ERROR" : "RUN_STATE_UNKNOWN";

export function createCodexMobile({exoHome, allowed, file=installedCodex(), call=codexLocal,
  deliver=deliverCodex, read=history.readCodexMobile, readHistory=history.readCodexHistory} = {}) {
  const folder = join(exoHome, "tape");
  const db = join(folder, "mobile-codex-receipts.json");
  let rows = [], locked = false;
  if (existsSync(db)) {
    try {
      const st = lstatSync(db);
      if (!st.isFile() || st.nlink !== 1 || st.size > 16*1024*1024) throw Error();
      const prior = JSON.parse(readFileSync(db,"utf8"));
      if (prior.version !== 1 || !Array.isArray(prior.rows)) throw Error();
      rows = prior.rows;
    } catch { locked = true; }
  }
  const save = () => {
    mkdirSync(folder,{recursive:true,mode:0o700});
    const tmp = db + "." + randomBytes(8).toString("hex") + ".tmp";
    const kept = rows.slice(-128);
    writeFileSync(tmp, JSON.stringify({version:1,rows:kept}), {flag:"wx",mode:0o600});
    renameSync(tmp, db);
    rows = kept;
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
  async function listCodexMobile({workspaceDir=""}={}) {
    try { return file ? {ok:true,...await metadata(workspaceDir)} : unavailable(); }
    catch { return unavailable(); }
  }
  const selected = async ({deviceId,sessionId,workspaceDir,allowCrossWorkspace=false}) => {
    if (!validDevice(deviceId) || !uuid.test(sessionId)) return;
    if (workspaceDir && !isAbsolute(workspaceDir)) return;
    const [t] = (await metadata(workspaceDir || "", sessionId)).sessions;
    if (t && (!workspaceDir || same(t.workspaceDir,workspaceDir))) return t;
    // Desktop/room relay may address an explicit Codex thread UUID while passing the active
    // project workspaceDir, whereas Codex desktop chats often live under Documents\Codex\...
    if (workspaceDir && allowCrossWorkspace) {
      const [direct] = (await metadata("", sessionId)).sessions;
      if (direct && direct.id === sessionId) return direct;
    }
  };
  async function historyCodexMobile(input) {
    try {
      const t = await selected(input);
      if (!t || !readHistory) return unavailable();
      const r = await readHistory(file,{targetSessionId:t.id,cursor:input.cursor||undefined});
      return r?.ok ? {ok:true,hostId:"codex",sessionId:t.id,workspaceDir:t.workspaceDir,messages:r.messages,
        ...(r.nextCursor?{nextCursor:r.nextCursor}:{})} : fail("history_unavailable","暂未取到该会话的可见历史，请刷新。",503);
    } catch { return unavailable(); }
  }
  const result = (row, r) => {
    const complete = r?.state === "replied" && !!r.reply?.trim();
    const partial = !complete && r?.partial === true && !!r.reply?.trim();
    const base={hostId:"codex",sessionId:row.sid,workspaceDir:row.dir,requestId:row.key,deliveryId:row.id,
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
    if (checking.has(row.id)) return checking.get(row.id);
    const job=Promise.resolve().then(()=>read(file,{targetSessionId:row.sid,deliveryId:row.id,expectedPrompt:row.prompt}))
      .then(r=>result(row,r),()=>result(row)).finally(()=>checking.delete(row.id));
    checking.set(row.id,job);
    return job;
  }
  async function readCodexMobile(input) {
    try {
      const t=await selected(input);
      if (!t) return unavailable();
      const row=rows.findLast(x=>x.device===deviceKey(input.deviceId) && x.sid===t.id && same(t.workspaceDir,x.dir) &&
        (!input.requestId || input.requestId===x.key) && (!input.deliveryId || input.deliveryId===x.id));
      if (!row) return fail("not_found","本设备在该原会话没有对应的投递。",404);
      return await check(row);
    } catch { return unavailable(); }
  }
  async function sendCodexMobile(input) {
    const {sessionId,deviceId,requestId:key,text,timeoutMs}=input;
    if (locked || !validDevice(deviceId) || !uuid.test(sessionId) || !idOk(key) ||
        typeof text!=="string" || !text.trim() || text.length>14000 || text.includes("\0"))
      return fail("invalid_input","请在原设备选择会话并发送 1 到 14000 字的文本。",400);
    try {
      const t = await selected(input);
      if (!t) return unavailable();
      const device=deviceKey(deviceId), fp=digest(JSON.stringify([sessionId,t.workspaceDir,text]));
      const prior = rows.find(x=>x.device===device && x.key===key);
      if (prior) return prior.fp===fp ? await check(prior) : fail("request_conflict","同一编号已用于其他内容或会话，未再次发送。");
      if (typeof allowed !== "function" || allowed(t.workspaceDir)!==true)
        return fail("paused","已暂停执行或当前策略不允许发信。",403);
      if (ongoing.has(sessionId)) return fail("busy","上一条正在交给原会话，请先查看进度。");
      const id="SD-"+Date.now().toString(36)+"-"+randomBytes(5).toString("hex");
      const origin = deviceId === "desktop:peek" ? "外骨骼桌面来信" :
        deviceId.startsWith("room:") ? "外骨骼群消息" : "ShellMind 手机来信";
      const prompt="【"+origin+" "+id+"】\n"+text.trim();
      const row={id,sid:sessionId,dir:t.workspaceDir,key,fp,device,prompt,outcome:"attempting",at:new Date().toISOString()};
      rows.push(row);
      save(); // The reservation survives a disconnect or a process restart.
      ongoing.set(sessionId,id);
      try {
        const r=await deliver(file,{sessionId,text:prompt,mode:"insert"});
        row.outcome=r?.state||"unknown";
        row.reason=r?.reason;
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
  return {entryAvailable:!!file,listCodexMobile,historyCodexMobile,sendCodexMobile,readCodexMobile};
}
