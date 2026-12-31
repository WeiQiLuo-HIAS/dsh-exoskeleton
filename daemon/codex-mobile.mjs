// Only available to paired mobile clients. Reuse the selected thread,
// preserve the current account and never invent a substitute conversation.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, lstatSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { installedCodex } from "./codex-return.mjs";
import { codexLocal, codexMuxCall, deliverCodex } from "./codex-local-client.mjs";
import * as history from "./codex-mobile-read.mjs";
import {
  findExistingClaim,
  listClaimableIds,
  markConsumedByRoom,
  readClaimRecord,
  reserveClaim,
  transitionClaim,
  tryBeginReconnectClaim,
} from "../shells/codex/delivery-claim.mjs";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const idOk = x => typeof x === "string" && x.length > 0 && x.length <= 120 && x.trim() === x && !/[\x00-\x1f]/.test(x);
const digest = s => createHash("sha256").update(s).digest("hex");
const same = (a,b) => !!(a && b && isAbsolute(a) && isAbsolute(b) && !relative(a,b));
const fail = (reason,error,status=409) => ({ok:false,status,reason,error});
const deviceKey = d => digest("shellmind:codex:" + d);
const desktopSender = d => d === "desktop:peek" || d === "desktop:workbench";
const sourceDigest = Symbol.for("exo.codex.sourceDigest");
const validDevice = d => typeof d === "string" && !!d.trim() && d.length <= 512;
const unavailable = () => fail("codex_unavailable","暂时读不到本机 Codex 会话目录，请检查桌面端连接后刷新。",503);
const matchesProject = (a,b) => !a && !b || same(a,b);
const receiptWindow = 128, storeLimit = 16 * 1024 * 1024;
const hex = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const hasAnswer = r => r?.state === "replied" && !r.partial && typeof r.reply === "string" && !!r.reply.trim();
const turnNotice = status => status === "interrupted" ? "本轮已停止" : status === "failed" ? "本轮执行失败" : "";
const endedWithoutAnswer = r => r?.turnStatus === "completed" && !r.partial && !r.reply &&
  ((r.state === "completed" && r.noReply === true) ||
   (r.state === "pending" && ["later_input", "no_final_answer", "awaiting_reply"].includes(r.reason)));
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

function bindDeliveryTurn(row, result) {
  if (row.promptFormat !== "plain" || result?.state !== "inserted" ||
      typeof result.turnId !== "string" || !result.turnId) return;
  row.deliveryTurn = result.turnId;
  row.startsTurn = ["turn_start", "mux_turn_start"].includes(result.reason);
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
    if (r.receiptState !== undefined && (version !== 2 || r.expired || !Number.isSafeInteger(r.settledAt) ||
        !["replied", "completed_no_reply"].includes(r.receiptState))) throw Error("invalid receipt state");
    if (r.turnFailure !== undefined && (version !== 2 || r.expired || !Number.isSafeInteger(r.settledAt) ||
        !turnNotice(r.turnFailure))) throw Error("invalid turn failure");
    if (r.expired === true && r.prompt === undefined && r.promptHash === undefined && r.settledAt === undefined) continue;
    if (r.expired !== undefined || !idOk(r.outcome) ||
        (r.settledAt !== undefined && !Number.isSafeInteger(r.settledAt)) ||
        (r.prompt === undefined ? !hex(r.promptHash) :
          r.promptHash !== undefined || !history.isDeliveryPrompt(r.prompt,r.id,r.promptFormat)))
      throw Error("invalid receipt prompt");
  }
  return rows;
}
// Local metadata may say notLoaded while the desktop is still working.
const runState = status => status === "active" ? "RUN_STATE_RUNNING" :
  status === "idle" ? "RUN_STATE_IDLE" : status === "systemError" ? "RUN_STATE_ERROR" : "RUN_STATE_UNKNOWN";
function latestState(r) {
  if (r?.latestTurnStatus === "inProgress") return "RUN_STATE_RUNNING";
  if (r?.threadStatus === "systemError" || r?.latestTurnStatus === "failed") return "RUN_STATE_ERROR";
  if (r?.latestTurnStatus === "completed" || r?.latestTurnStatus === "interrupted")
    return "RUN_STATE_IDLE";
  return runState(r?.threadStatus);
}

export function createCodexMobile({
  exoHome,
  allowed,
  file = installedCodex(),
  call,
  deliver = deliverCodex,
  read,
  readHistory,
  spawnChild,
} = {}) {
  const resolvedCall = typeof call === "function"
    ? call
    : async (bin, operation, opts = {}) => {
        if (typeof spawnChild === "function") {
          return history.callCodexReadChannel(bin, operation, spawnChild);
        }
        try {
          return await codexMuxCall(operation, { exoHome, sessionId: opts.sessionId, timeout: opts.timeout ?? 7000 });
        } catch (err) {
          if (!err?.muxConnectFailure) throw err;
        }
        return history.callCodexReadChannel(bin, operation);
      };
  const resolvedRead = typeof read === "function"
    ? read
    : (typeof spawnChild === "function"
      ? (bin, d) => history.readCodexMobile(bin, d, spawnChild)
      : history.readCodexMobile);
  const resolvedReadHistory = readHistory !== undefined ? readHistory :
    (bin, d) => history.readCodexHistory(bin, d, spawnChild, undefined, { includeRunState: true });
  const folder = join(exoHome, "tape");
  const db = join(folder, "mobile-codex-receipts.json");
  let rows = [], locked = false;
  try { rows = loadReceipts(db); } catch { locked = true; }
  // Only the confirmation survives a restart. Keep visible answers off disk
  // and bound their lifetime to the same recent receipt window.
  const answers = new Map();
  const save = () => {
    // The key binding never expires. Only the most recent plaintext and
    // settled lookups have a window. A late answer gets a fresh window too.
    const retire = new Set(rows.filter(r=>r.settledAt !== undefined)
      .sort((a,b)=>a.settledAt-b.settledAt).slice(0,-receiptWindow));
    const updates = [];
    const packed = rows.map((r,i)=>{
      let patch;
      if (retire.has(r)) {
        patch={expired:true,prompt:undefined,promptHash:undefined,settledAt:undefined,receiptState:undefined,
          outcome:undefined,reason:undefined,turnFailure:undefined,at:undefined};
      } else if (i < rows.length-receiptWindow && r.prompt !== undefined &&
          !(r.settledAt === undefined && r.outcome === "waiting_host")) {
        // Never strip plaintext from unclaimed offline-pending (`waiting_host`) room deliveries;
        // only compact already-submitted or settled history rows outside the recent window.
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
    let renamed = false, renameErr;
    for (let attempt = 0; attempt < 4; attempt++) {
      try { renameSync(tmp, db); renamed = true; break; }
      catch (e) {
        renameErr = e;
        if (e?.code === "EPERM" || e?.code === "EBUSY" || e?.code === "EACCES") {
          const end = Date.now() + 15 * (attempt + 1);
          while (Date.now() < end) {}
          continue;
        }
        break;
      }
    }
    if (!renamed) { try { unlinkSync(tmp); } catch {} throw renameErr; }
    // Keep in-flight object references. A failed write must not retire a row.
    for (const [row,patch] of updates) {
      Object.assign(row,patch);
      if (row.expired) answers.delete(row.id);
    }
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
    let complete=await resolvedCall(file,async rpc=>{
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
    }, { sessionId });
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
  const codexSessionCache = new Map(); // sessionId -> { at, session }
  const rememberSessionsInCache = (sessions) => {
    if (codexListTtlMs <= 0 || !Array.isArray(sessions)) return;
    const nowTs = Date.now();
    for (const s of sessions) {
      if (s?.id && s?.workspaceDir) {
        codexSessionCache.set(s.id, { at: nowTs, session: s });
      }
    }
    while (codexSessionCache.size > 256) {
      codexSessionCache.delete(codexSessionCache.keys().next().value);
    }
  };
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
      // A forced refresh can overtake an older directory read.
      if (codexListCache.get(key)?.inFlight !== p) return val;
      if (codexListTtlMs > 0 && val?.ok !== false) {
        codexListCache.set(key, { at: Date.now(), value: val, inFlight: null });
        rememberSessionsInCache(val.sessions);
      } else codexListCache.delete(key);
      return val;
    });
    codexListCache.set(key, { at: cur?.at || 0, value: cur?.value || null, inFlight: p });
    return p;
  }
  // The native directory pins a selected thread. A project is a separate delivery scope:
  // the owner can ask a thread born in new-chat to work in another directory.
  const selected = async ({deviceId,sessionId,workspaceDir,projectWorkspaceDir}, { allowCache = false } = {}) => {
    if (!validDevice(deviceId) || typeof sessionId!=="string" || !uuid.test(sessionId) ||
        [workspaceDir,projectWorkspaceDir].some(x=>x!=null && x!=="" &&
          (typeof x!=="string" || x.includes("\0") || !isAbsolute(x))))
      return fail("invalid_target","请选择原会话并提供有效的绝对目录。",400);
    if (!file) return unavailable();
    if (allowCache && codexListTtlMs > 0) {
      const cached = codexSessionCache.get(sessionId);
      if (cached && Date.now() - cached.at < codexListTtlMs) {
        if (workspaceDir && !same(cached.session.workspaceDir, workspaceDir)) {
          return fail("codex_workspace_mismatch","原会话的工作目录与所选目录不符，请刷新该会话。");
        }
        return cached.session;
      }
    }
    const page=await metadata("", sessionId);
    const t=page.sessions.find(x=>x.id===sessionId);
    if (!t) return page.directoryComplete
      ? fail("codex_thread_missing","未找到可接收输入的指定原会话，请刷新列表并核对是否已归档。",404)
      : fail("codex_directory_incomplete","目录不完整或同号会话目录冲突，暂时无法核实目标。",503);
    if (workspaceDir && !same(t.workspaceDir,workspaceDir))
      return fail("codex_workspace_mismatch","原会话的工作目录与所选目录不符，请刷新该会话。");
    rememberSessionsInCache([t]);
    return t;
  };
  const CODEX_PENDING_OUTCOMES = new Set(["inserted", "queued", "queued_warning", "waiting_host", "sent_live", "notified", "queued_for_hook_inject"]);
  const CODEX_LIVE_OUTCOMES = new Set(["inserted", "sent_live", "notified"]);
  const CODEX_LIVE_PENDING_MAX_AGE_MS = 3 * 60 * 1000;
  const CODEX_QUEUED_PENDING_MAX_AGE_MS = 30 * 60 * 1000;
  const CODEX_PENDING_MAX_AGE_MS = 2 * 60 * 60 * 1000;
  const withoutSourceDigest = message => {
    if (!message || !Object.hasOwn(message, sourceDigest)) return message;
    const { [sourceDigest]: internal, ...visible } = message;
    return visible;
  };
  const mergePendingCodexMessages = (messages, { deviceId, sessionId, workspaceDir, hasPrevious = false, isTail = true }) => {
    const dev = deviceKey(deviceId);
    const nowTs = Date.now();
    const scoped = rows.filter(r => !r.expired && r.device === dev && r.sid === sessionId && same(r.dir, workspaceDir));
    if (!scoped.length) return messages;
    const pendingRows = scoped.filter((r) => {
      if (!isTail || r.settledAt !== undefined) return false;
      if (!CODEX_PENDING_OUTCOMES.has(String(r.outcome || ""))) return false;
      if (typeof r.prompt !== "string" || !r.prompt.trim()) return false;
      const ts = Date.parse(r.at || "") || 0;
      if (ts > 0 && nowTs - ts > CODEX_PENDING_MAX_AGE_MS) return false;
      return true;
    }).sort((a, b) => (Date.parse(a.at || "") || 0) - (Date.parse(b.at || "") || 0)).slice(-12);
    const out = [...messages];
    let mutated = false;
    let bytes = out.reduce((acc, m) => acc + Buffer.byteLength(JSON.stringify(m)), 0);
    // Include settled rows in matching, never in the pending tail. Match the
    // original dated prompt, not its display text, a prefix, or a quoted ID.
    const byId = new Map(), byRequest = new Map(), byPrompt = new Map();
    for (const r of scoped) {
      const hash = r.promptHash || history.promptDigest(r.prompt);
      const entry = { r, hash };
      byId.set(r.id, entry);
      byRequest.set(r.key, entry);
      byPrompt.set(hash, byPrompt.has(hash) ? null : entry);
    }
    const synced = new Set();
    let latestSyncedTs = 0;
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (!m || (m.role !== "user" && m.origin !== "collaboration") || typeof m.text !== "string") continue;
      const hash = m[sourceDigest] || history.promptDigest(m.text);
      const entry = m.deliveryId ? byId.get(m.deliveryId) : m.requestId ? byRequest.get(m.requestId) : byPrompt.get(hash);
      if (!entry || entry.hash !== hash) continue;
      const { r } = entry;
      if (synced.has(r.id) || (m.requestId && m.requestId !== r.key) ||
          (r.promptFormat === "plain" && !m.deliveryId && !m.requestId)) continue;
      synced.add(r.id);
      latestSyncedTs = Math.max(latestSyncedTs, Date.parse(r.at || "") || 0);
      if (m.deliveryId && m.requestId) continue;
      const enriched = { ...m, deliveryId:r.id, requestId:r.key };
      const delta = Buffer.byteLength(JSON.stringify(enriched)) - Buffer.byteLength(JSON.stringify(m));
      if (bytes + delta <= 384 * 1024) {
        out[i] = enriched;
        bytes += delta;
        mutated = true;
      }
    }

    // Never synthesize pending entries on older pages or resurrect earlier pages.
    for (const r of pendingRows) {
      const rowTs = Date.parse(r.at || "") || 0;
      if (synced.has(r.id) || (hasPrevious && rowTs > 0 && rowTs < latestSyncedTs)) continue;
      const maxAge = CODEX_LIVE_OUTCOMES.has(String(r.outcome || ""))
        ? CODEX_LIVE_PENDING_MAX_AGE_MS
        : CODEX_QUEUED_PENDING_MAX_AGE_MS;
      if (hasPrevious && rowTs > 0 && nowTs - rowTs > maxAge) continue;
      if (!hasPrevious && rowTs > 0 && nowTs - rowTs > CODEX_QUEUED_PENDING_MAX_AGE_MS) continue;
      const id = digest(JSON.stringify(["codex-pending", sessionId, r.id])).slice(0, 24);
      const msg = {
        ...history.publicInput(id, {clientUserMessageId:r.id}, r.prompt),
        deliveryId: r.id,
        requestId: r.key,
        pendingSync: true,
      };
      const n = Buffer.byteLength(JSON.stringify(msg));
      if (out.length > 0 && bytes + n > 384 * 1024) break;
      out.push(msg);
      bytes += n;
      mutated = true;
    }
    return mutated ? out : messages;
  };
  // The desktop directory can see a live turn that a separate reader has
  // not loaded. Reuse only a fresh positive observation of this very thread.
  function currentState(r, target) {
    const state = latestState(r);
    if (state !== "RUN_STATE_UNKNOWN" || r?.threadStatus !== "notLoaded" || !target) return state;
    const entry = codexSessionCache.get(target.id);
    const session = !codexListTtlMs ? target :
      entry && Date.now() - entry.at < codexListTtlMs ? entry.session : null;
    return session?.runState === "RUN_STATE_RUNNING" && same(session.workspaceDir, target.workspaceDir)
      ? session.runState : state;
  }
  async function historyCodexMobile(input) {
    try {
      const t = await selected(input, { allowCache: true });
      if (t.ok===false) return t;
      if (!resolvedReadHistory) return unavailable();
      // Only an in-process reader can request native dialogue metadata.
      const key = Symbol.for("exo.dialogue");
      const r = await resolvedReadHistory(file,{targetSessionId:t.id,cursor:input.cursor||undefined,
        ...(input[key] ? { [key]: input[key] } : {})});
      if (!r?.ok) return fail("history_unavailable","暂未取到该会话的可见历史，请刷新。",503);
      const messages = Array.isArray(r.messages)
        ? mergePendingCodexMessages(r.messages, {
            deviceId: input.deviceId,
            sessionId: t.id,
            workspaceDir: t.workspaceDir,
            isTail: !input.cursor,
            hasPrevious: Boolean(r.nextCursor),
          }).map(withoutSourceDigest)
        : r.messages;
      const statusText = !input.cursor && turnNotice(r.latestTurnStatus);
      return {ok:true,hostId:"codex",sessionId:t.id,workspaceDir:t.workspaceDir,messages,
        ...(!input.cursor && (r.threadStatus || r.latestTurnStatus) ? {runState: currentState(r, t)} : {}),
        ...(statusText ? {statusText,latestTurnStatus:r.latestTurnStatus} : {}),
        ...(r.nextCursor?{nextCursor:r.nextCursor}:{})};
    } catch { return unavailable(); }
  }
  const result = (row, r, target) => {
    if (row.expired) return expired(row);
    const complete = !!row.receiptState;
    const partial = !complete && r?.partial === true && typeof r.reply === "string" && !!r.reply.trim();
    const base={hostId:"codex",sessionId:row.sid,workspaceDir:row.dir,requestId:row.key,deliveryId:row.id,
      ...(row.project ? {projectWorkspaceDir:row.project}:{}),
      ...(row.delegateReceipt ? {delegateReceipt:row.delegateReceipt}:{}),
      ...(["idle","active","notLoaded","systemError"].includes(r?.threadStatus) ? {threadStatus:r.threadStatus} : {}),
      ...(["completed","inProgress","interrupted","failed"].includes(r?.latestTurnStatus) ? {latestTurnStatus:r.latestTurnStatus} : {}),
      ...(r?.threadStatus || r?.latestTurnStatus ? {runState: currentState(r, target)} : {}),
      wakeState:row.outcome,completed:complete,partial,queued:false};
    if (row.receiptState === "replied") {
      const answer = answers.get(row.id);
      return {ok:true,...base,deliveryStatus:"replied",reply:answer?.reply || "",
        ...(answer?.truncated ? {truncated:true} : {}),
        ...(hasAnswer(r) ? {} : answer ? {replyCached:true,statusText:"显示上次已确认的回复。"} : {
          replyUnavailable:true,statusText:"此前已收到回复，暂时无法取回原文。请查看原会话或稍后按原号刷新。",
        }),
        ...(r?.reason === "read_timeout" ? {refreshReason:"read_timeout"} : {})};
    }
    if (row.receiptState === "completed_no_reply") {
      return {ok:true,...base,deliveryStatus:"completed_no_reply",noReply:true,reply:"",
        statusText:"本轮已结束，未找到这条消息的单独答复。请查看原会话。"};
    }
    // The prompt reached a real turn. A stopped turn is not a send rejection.
    // Its outcome belongs to this receipt even while a newer turn is running.
    const statusText = turnNotice(row.turnFailure);
    if (statusText) return {...base,...fail("turn_" + row.turnFailure, statusText),
      state:"failed",deliveryStatus:"failed",statusText,partial:false};
    if (partial) return {ok:true,...base,deliveryStatus:"in_progress",reply:r.reply,
      ...(r.truncated ? {truncated:true}:{})};
    if (["rejected","unavailable"].includes(row.outcome) || r?.state === "failed")
      return {...base,...fail("codex_rejected","原会话没有接受本次请求，请检查桌面端并按原投递核对。"),queued:false};
    if (r?.state === "pending" && r?.reason !== "prompt_not_found" && r?.reason !== "prompt_not_seen" && r?.turnStatus)
      return {ok:true,...base,queued:false,deliveryStatus:"in_progress",reply:"已在原会话看到本条消息，尚待回复。"};
    if (row.outcome === "waiting_host")
      return {ok:true,...base,queued:false,deliveryStatus:"waiting_host",
        reply:"等待原会话接入，未写入原生排队。"};
    const queued = ["queued","queued_warning"].includes(row.outcome);
    return {ok:true,...base,queued,deliveryStatus:queued ? "queued_codex" : row.outcome==="inserted"?"inserted":"unconfirmed",
      reply:row.outcome==="inserted"?"已插入正在进行的会话，等候回复。" : queued ?
        (row.outcome==="queued_warning" ? "已排入原会话，宿主未确认恢复。":"已排入原会话，尚未确认执行。") :
        "交接待确认：已发出或未核实宿主回包，请查原号，不要重发。"};
  };
  const isPreSubmitOfflineError = (err) => {
    if (!err) return false;
    if (err.muxConnectFailure === true || err.bridgeOffline === true) return true;
    const em = String(err?.message || err || "");
    return /codex_control_socket_offline|mux_bridge_offline|mux_connect_timeout|mux_socket_error|mux_socket_closed|codex_proxy_timeout|codex_proxy_unavailable|waiting_host|app-server-control\.sock|10050|ECONNREFUSED|ENOENT/i.test(em);
  };
  const isRetryableTurnChange = (r) => Boolean(
    r
    && r.reason === "turn_changed"
    && typeof r.expectedTurnId === "string"
    && r.expectedTurnId
    && typeof r.activeTurnId === "string"
    && r.activeTurnId
    && r.expectedTurnId !== r.activeTurnId,
  );
  const transitionClaimWithRetry = (deliveryId, patch) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        transitionClaim(exoHome, deliveryId, patch);
        return true;
      } catch {
        // Retry transiently contended lock writes so claims never stay stranded in `claiming`.
      }
    }
    return false;
  };
  const syncClaimFromOutcome = (row, r) => {
    const outcome = r?.state || row.outcome || "unknown";
    const reason = r?.reason || row.reason || "";
    if (outcome === "inserted") {
      return transitionClaimWithRetry(row.id, {
        state: "handed_off",
        claimedBy: `direct:${reason || "inserted"}`,
        turnId: r?.turnId || "",
        clientUserMessageId: r?.clientUserMessageId || row.id,
        reason,
        sessionId: row.sid,
      });
    }
    if (outcome === "waiting_host" || isRetryableTurnChange(r)) {
      return transitionClaimWithRetry(row.id, {
        state: "claimable",
        claimedBy: "",
        reason: reason || "waiting_host",
        sessionId: row.sid,
      });
    }
    if (outcome === "queued" || outcome === "queued_warning") {
      return transitionClaimWithRetry(row.id, {
        state: "queued",
        claimedBy: `queue:${reason || outcome}`,
        reason,
        sessionId: row.sid,
      });
    }
    if (outcome === "rejected" || outcome === "unavailable") {
      return transitionClaimWithRetry(row.id, {
        state: "failed",
        reason,
        sessionId: row.sid,
      });
    }
    // Sent but response lost (`unknown` / `steer_unconfirmed`):
    // NEVER release to Hook or queue to avoid duplicate turns.
    return transitionClaimWithRetry(row.id, {
      state: "unconfirmed",
      claimedBy: `direct:${reason || "unconfirmed"}`,
      clientUserMessageId: r?.clientUserMessageId || row.id,
      reason: reason || "unconfirmed",
      sessionId: row.sid,
    });
  };
  function reconcile(row, r, target) {
    if (row.expired) return expired(row);
    const before = row.receiptState;
    const visible = hasAnswer(r);
    let claim;
    if (visible) {
      const bounded = history.truncateCodexReplyText(r.reply);
      answers.set(row.id, {reply:bounded.text, truncated:!!r.truncated || bounded.truncated});
      if (answers.size > receiptWindow) answers.delete(answers.keys().next().value);
      row.receiptState = "replied";
    } else {
      if (r?.reason === "reply_not_visible" || r?.state === "rejected") answers.delete(row.id);
      if (before !== "replied") {
        // Older stores had only settledAt, shared by success and failure.
        // Only this exact reader's confirmed claim proves a visible answer.
        try { claim = readClaimRecord(exoHome, row.id); } catch {}
        if (claim?.deliveryId === row.id && claim.sessionId === row.sid && claim.state === "replied" &&
            claim.claimedBy === "reconcile:replied") row.receiptState = "replied";
        else if (endedWithoutAnswer(r)) row.receiptState = "completed_no_reply";
      }
    }
    const failed = !row.receiptState && r?.state === "failed";
    const oldFailure = row.turnFailure;
    if (row.receiptState) delete row.turnFailure;
    else if (failed && turnNotice(r.turnStatus)) row.turnFailure = r.turnStatus;
    const changed = before !== row.receiptState || oldFailure !== row.turnFailure;
    try {
      if (visible && changed) {
        transitionClaim(exoHome, row.id, { state:"replied", claimedBy:"reconcile:replied", sessionId:row.sid });
      } else if (failed) {
        transitionClaim(exoHome, row.id, { state:"failed", reason:r.reason || "turn_failed", sessionId:row.sid });
      } else if (changed && row.receiptState === "completed_no_reply") {
        transitionClaim(exoHome, row.id, { state:"handed_off", claimedBy:"reconcile:seen_in_thread",
          reason:"completed_no_reply", sessionId:row.sid, allowFrom:["queued","claimable","claiming","unconfirmed"] });
      } else if (!row.receiptState && r?.state === "pending" && r.turnStatus &&
          r.reason !== "prompt_not_found" && r.reason !== "prompt_not_seen" &&
          (!claim || ["unconfirmed","claimable","claiming"].includes(claim.state))) {
        transitionClaim(exoHome, row.id, { state:"handed_off", claimedBy:"reconcile:seen_in_thread",
          reason:r.reason || "in_progress", sessionId:row.sid });
      }
    } catch {}
    if (changed || (failed && row.settledAt === undefined)) {
      row.settledAt = Date.now();
      // A failed housekeeping write must not re-open a completed delivery.
      // The original reservation remains on disk and a later save can retry.
      try { save(); } catch {}
    }
    return result(row, r, target);
  }
  async function check(row, target) {
    if (row.expired) return expired(row);
    if (checking.has(row.id)) return checking.get(row.id);
    const lookup={targetSessionId:row.sid,deliveryId:row.id,
      ...(row.promptFormat === "dated" ? {promptFormat:"dated"} : {}),
      ...(row.promptFormat === "plain" ? {promptFormat:"plain", expectedTurnId:row.deliveryTurn,
        startsTurn:row.startsTurn === true} : {}),
      ...(row.prompt ? {expectedPrompt:row.prompt} : {expectedPromptDigest:row.promptHash})};
    const job=Promise.resolve().then(()=>resolvedRead(file,lookup))
      .then(r=>reconcile(row,r,target),()=>reconcile(row,null)).finally(()=>checking.delete(row.id));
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
      return await check(row,t);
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
      const directOnly = input.directOnly === true || input.deliveryPolicy === "direct_only" || deviceId.startsWith("room:");
      const roomId = typeof input.roomId === "string" ? input.roomId.trim() : "";
      const roomMessageId = typeof input.roomMessageId === "string" ? input.roomMessageId.trim() : "";
      const prior = rows.find(x=>x.device===device && x.key===key);
      if (prior) return prior.fp===fp && matchesProject(prior.project,project)
        && JSON.stringify(prior.delegateReceipt)===JSON.stringify(delegateReceipt)
        ? await check(prior,t) : fail("request_conflict","同一编号已用于其他项目、版本、内容或会话，未再次发送。");
      // Stable (roomId, eventId, targetSessionId) single-handoff guard: even across
      // retries/reconnects/renames, the same room event never creates a second delivery.
      if (directOnly && roomMessageId) {
        const existingClaim = findExistingClaim(exoHome, { roomId, eventId: roomMessageId, sessionId });
        if (existingClaim?.deliveryId) {
          const matchedRow = rows.find(x => x.id === existingClaim.deliveryId && x.sid === sessionId);
          if (matchedRow) return await check(matchedRow,t);
        }
      }
      if (typeof allowed !== "function" || allowed(t.workspaceDir)!==true ||
          (project && !same(project,t.workspaceDir) && allowed(project)!==true))
        return fail("paused","已暂停执行或当前策略不允许发信。",403);
      if (ongoing.has(sessionId)) return fail("busy","上一条正在交给原会话，请先查看进度。");
      const id="SD-"+Date.now().toString(36)+"-"+randomBytes(5).toString("hex");
      const at = new Date().toISOString();
      let prompt = text.trim();
      // Native queue fallback does not preserve RPC item IDs. Use a readable
      // sending time, distinguishing messages in the same second on this thread.
      if (!directOnly) {
        const origin = desktopSender(deviceId) ? "来自电脑" : "来自手机";
        const second = at.slice(0,19);
        const count = rows.filter(r=>r.sid===sessionId && r.at?.startsWith(second)).length;
        const time = new Date(at).toLocaleString("zh-CN",{hour12:false});
        prompt = origin+" · "+time+(count ? " · 第"+(count+1)+"条" : "")+"\n"+prompt;
      }
      const row={id,sid:sessionId,dir:t.workspaceDir,key,fp,device,prompt,outcome:"attempting",at,
        promptFormat:directOnly ? "plain" : "dated",
        ...(project ? {project}:{}),...(delegateReceipt ? {delegateReceipt}:{})};
      rows.push(row);
      // Never submit without the durable reservation. A failed preflight
      // must not turn into a phantom success on this process's next retry.
      try { save(); } catch {
        rows.pop();
        return fail("receipt_store_unavailable","无法保存投递原号，本次未发送。请检查本机存档。",503);
      }
      // Enforce strict per-session FIFO ordering for automated direct-only deliveries:
      // if older claimable items exist for this exact session, drain them FIRST so a
      // newer correction never jumps ahead of an older pending instruction (`2 -> 1`).
      let blockedByOlderWaiting = false;
      if (directOnly) {
        const olderClaimable = listClaimableIds(exoHome, { sessionId });
        if (olderClaimable.length > 0) {
          const drained = await flushClaimableRoomDeliveries({ sessionId });
          if (drained.stillWaiting > 0 || listClaimableIds(exoHome, { sessionId }).length > 0) {
            blockedByOlderWaiting = true;
          }
        }
      }
      let claimSynced = false;
      let reserveRes = null;
      try {
        reserveRes = reserveClaim(exoHome, {
          deliveryId: id,
          sessionId,
          roomId,
          eventId: roomMessageId,
          source: deviceId.startsWith("room:") ? "room" : (directOnly ? "relay" : "mobile"),
          clientUserMessageId: id,
        });
      } catch {
        rows.pop();
        try { save(); } catch {}
        return fail("claim_ledger_busy", "投递账本正忙，本次未发送。请稍后核对原件。", 503);
      }
      if (!reserveRes || reserveRes.reserved !== true) {
        rows.pop();
        try { save(); } catch {}
        const existingId = reserveRes?.existing?.deliveryId;
        const matchedRow = existingId ? rows.find((x) => x.id === existingId && x.sid === sessionId) : null;
        if (matchedRow) return await check(matchedRow,t);
        return fail("duplicate_delivery_claimed", "同一消息已有有效交接记录，未重复投递。");
      }
      if (blockedByOlderWaiting) {
        row.outcome = "waiting_host";
        row.reason = "older_pending_waiting_host";
        claimSynced = syncClaimFromOutcome(row, { state: "waiting_host", reason: "older_pending_waiting_host" });
        if (!claimSynced) {
          transitionClaimWithRetry(row.id, {
            state: "claimable",
            claimedBy: "",
            reason: "older_pending_waiting_host",
            sessionId: row.sid,
            allowFrom: ["claiming"],
          });
        }
        save();
        return result(row);
      }
      ongoing.set(sessionId,id);
      let deliverRes = null;
      try {
        const deliverParams = directOnly
          ? { sessionId, text: prompt, mode: "direct", clientUserMessageId: id }
          : { sessionId, text: prompt, mode: "insert" };
        deliverRes = await deliver(file, deliverParams);
        bindDeliveryTurn(row, deliverRes);
        if (directOnly && (!deliverRes || typeof deliverRes !== "object" || !deliverRes.state)) {
          deliverRes = { state: "waiting_host", reason: "codex_control_socket_offline" };
        }
        if (isRetryableTurnChange(deliverRes)) {
          // Explicit expected-turn mismatch rejection: message was NOT written to any turn.
          // Roll back cleanly to `waiting_host` / `claimable` for safe retry instead of locking `unconfirmed`.
          row.outcome = "waiting_host";
          row.reason = "turn_changed";
        } else {
          row.outcome = deliverRes?.state || "unknown";
          row.reason = deliverRes?.reason;
          if (["unavailable", "rejected"].includes(row.outcome)) row.settledAt = Date.now();
        }
      } catch (err) {
        if (directOnly && isPreSubmitOfflineError(err)) {
          const em = String(err?.message || "");
          row.outcome = "waiting_host";
          row.reason = em.includes("timeout") ? "codex_proxy_timeout" : "codex_control_socket_offline";
          deliverRes = {
            state: "waiting_host",
            reason: row.reason,
            ...(err?.bridgeOffline || err?.muxConnectFailure ? { bridgeOffline: true } : {}),
          };
        } else {
          row.outcome="unknown";
          deliverRes = { state: "unknown", reason: "deliver_threw" };
        }
      } finally {
        ongoing.delete(sessionId);
        claimSynced = syncClaimFromOutcome(row, deliverRes);
        if (!claimSynced && (!deliverRes || deliverRes.state === "waiting_host" || isRetryableTurnChange(deliverRes))) {
          transitionClaimWithRetry(row.id, {
            state: "claimable",
            claimedBy: "",
            reason: row.reason || deliverRes?.reason || "codex_control_socket_offline",
            sessionId: row.sid,
            allowFrom: ["claiming"],
          });
        }
        save();
      }
      if (["unavailable","rejected"].includes(row.outcome)) return result(row);
      const stop=Date.now()+Math.min(85000, Math.max(0, Number(timeoutMs)||0));
      let answer=result(row), gap=950;
      while (!answer.completed && Date.now()+gap+950<stop) {
        await delay(gap);
        answer=await check(row,t);
        if (!answer.ok || answer.completed || answer.partial) break;
        gap=Math.min(4500,gap*1.7);
      }
      return answer;
    } catch { return fail("codex_uncertain","尚未核实投递，请保留原编号并查回复，不要另发。",503); }
  }
  /**
   * Capability-restricted room/collaboration delivery interface.
   * Structurally enforces direct-only delivery with zero access to Codex's user queue.
   */
  async function deliverCodexRoom(input) {
    return sendCodexMobile({ ...input, directOnly: true, deliveryPolicy: "direct_only" });
  }
  /**
   * Synchronize room reads, acks, and replies into the shared claim ledger so
   * Hooks and reconnect flush never re-deliver already opened or replied events.
   */
  function markCodexRoomConsumed({ sessionId, deliveryIds = [], eventIds = [], roomId = "", state = "claimed", by = "room:history" } = {}) {
    try {
      const res = markConsumedByRoom(exoHome, { sessionId, deliveryIds, eventIds, roomId, state, by });
      if (state === "replied" && res.deliveryIds.length) {
        const set = new Set(res.deliveryIds);
        let dirty = false;
        const nowTs = Date.now();
        for (const r of rows) {
          if (r && set.has(r.id) && r.settledAt === undefined && !r.expired) {
            r.settledAt = nowTs;
            dirty = true;
          }
        }
        if (dirty) {
          try { save(); } catch {}
        }
      }
      return res;
    } catch {
      return { updated: 0, deliveryIds: [] };
    }
  }
  /**
   * Re-attempt direct-only handoff for `claimable` room deliveries after a host reconnects.
   * Atomically claims `claimable -> claiming` before sending and never writes to native queue.
   *
   * Per-session FIFO isolation (zero cross-session head-of-line blocking):
   * - If session A returns `waiting_host`, only subsequent items for session A are skipped
   *   in this pass; independent session B continues delivering normally.
   * - Stops the global pass ONLY when the entire control bridge is confirmed offline.
   */
  async function flushClaimableRoomDeliveries({ sessionId = "", skipSessionIds = null } = {}) {
    if (locked || !file) {
      return {
        attempted: 0,
        handedOff: 0,
        stillWaiting: 0,
        unconfirmed: 0,
        waitingSessionIds: [],
        handedOffSessionIds: [],
        bridgeOffline: false,
      };
    }
    const claimableIds = listClaimableIds(exoHome, { sessionId });
    const blockedSessions = new Set(
      skipSessionIds instanceof Set
        ? skipSessionIds
        : (Array.isArray(skipSessionIds) ? skipSessionIds.filter((s) => typeof s === "string" && s) : []),
    );
    const waitingSessions = new Set();
    const handedOffSessions = new Set();
    let attempted = 0, handedOff = 0, stillWaiting = 0, unconfirmed = 0;
    let bridgeOffline = false;

    for (const id of claimableIds) {
      const row = rows.find((r) => r && r.id === id && !r.expired && r.settledAt === undefined && typeof r.prompt === "string");
      if (!row) continue;
      // Preserve strict FIFO ordering within the same target session without blocking other sessions.
      if (blockedSessions.has(row.sid)) continue;
      if (ongoing.has(row.sid)) {
        blockedSessions.add(row.sid);
        continue;
      }
      if (typeof allowed !== "function" || allowed(row.dir) !== true) continue;
      if (!tryBeginReconnectClaim(exoHome, id, { sessionId: row.sid, by: "direct:reconnect" })) continue;
      attempted++;
      ongoing.set(row.sid, id);
      let deliverRes = null;
      try {
        deliverRes = await deliver(file, { sessionId: row.sid, text: row.prompt, mode: "direct", clientUserMessageId: id });
        bindDeliveryTurn(row, deliverRes);
        if (!deliverRes || typeof deliverRes !== "object" || !deliverRes.state) {
          deliverRes = { state: "waiting_host", reason: "codex_control_socket_offline", bridgeOffline: true };
        }
        if (isRetryableTurnChange(deliverRes)) {
          row.outcome = "waiting_host";
          row.reason = "turn_changed";
        } else {
          row.outcome = deliverRes.state;
          row.reason = deliverRes.reason;
          if (["unavailable", "rejected"].includes(row.outcome)) row.settledAt = Date.now();
        }
      } catch (err) {
        if (isPreSubmitOfflineError(err)) {
          const em = String(err?.message || "");
          row.outcome = "waiting_host";
          row.reason = em.includes("timeout") ? "codex_proxy_timeout" : "codex_control_socket_offline";
          deliverRes = {
            state: "waiting_host",
            reason: row.reason,
            ...(err?.bridgeOffline || err?.muxConnectFailure ? { bridgeOffline: true } : {}),
          };
        } else {
          row.outcome = "unknown";
          row.reason = "reconnect_deliver_threw";
          deliverRes = { state: "unknown", reason: "reconnect_deliver_threw" };
        }
      } finally {
        ongoing.delete(row.sid);
        const synced = syncClaimFromOutcome(row, deliverRes);
        if (!synced && (!deliverRes || deliverRes.state === "waiting_host" || isRetryableTurnChange(deliverRes))) {
          transitionClaimWithRetry(row.id, {
            state: "claimable",
            claimedBy: "",
            reason: row.reason || deliverRes?.reason || "codex_control_socket_offline",
            sessionId: row.sid,
            allowFrom: ["claiming"],
          });
        }
        try { save(); } catch {}
      }
      if (row.outcome === "inserted") {
        handedOff++;
        handedOffSessions.add(row.sid);
      } else if (row.outcome === "waiting_host") {
        stillWaiting++;
        blockedSessions.add(row.sid);
        waitingSessions.add(row.sid);
        // Stop global pass ONLY when the entire host control bridge is confirmed offline;
        // single-session waiting_host must NEVER head-of-line block other sessions.
        if (deliverRes?.bridgeOffline === true) {
          bridgeOffline = true;
          break;
        }
      } else if (row.outcome === "unknown") {
        unconfirmed++;
      }
    }
    return {
      attempted,
      handedOff,
      stillWaiting,
      unconfirmed,
      waitingSessionIds: [...waitingSessions],
      handedOffSessionIds: [...handedOffSessions],
      bridgeOffline,
    };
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
  return {
    entryAvailable:!!file,
    listCodexMobile,
    historyCodexMobile,
    sendCodexMobile,
    deliverCodexRoom,
    markCodexRoomConsumed,
    flushClaimableRoomDeliveries,
    readCodexMobile,
    checkCodexTarget,
  };
}
