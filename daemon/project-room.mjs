import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { normalizeWorkspaceKey, sameWorkspace } from "../core/shared-text-ws.mjs";
import { addressing } from "../organs/team/room-address.mjs";
import { canObserveProject, customRoomScope } from "../organs/team/channels.mjs";
import { actions as projectActions } from "../organs/team/coordination.mjs";
import { sharedRoomRow } from "../organs/team/room-attention.mjs";
import { basename, join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { audienceChange, digest, dispatchRoom, invitationOutcomes, proof } from "./project-room-delivery.mjs";
import { buildRoomContext } from "./project-room-context.mjs";
import { roomConversation } from "./project-room-conversation.mjs";
import { duringRead } from "./mobile-workspace-read.mjs";
import { inProject } from "./project-room-records.mjs";
import { validRoomAddress, hash, keyOf, person, indexProject, makePeople, makeFeed, letterReceipt, protocol } from "./project-room-feed.mjs";
import { bindVersionLockedReference } from "./room-thread-contract.mjs";
import { filterHumanVisibleWorkspaces, isNoiseProjectLabel, resolveHumanProjectName, sanitizeHumanSessionTitle } from "./workspace-display.mjs";

const all = "@all";
const CUSTOM_GROUP_RE = /^group-[a-z0-9]{4,32}$/;
const isCustomGroupId = ws => typeof ws === "string" && CUSTOM_GROUP_RE.test(ws);
const isVirtualWs = ws => ws === all || isCustomGroupId(ws);
const enterProject = "在原会话用 project-team.resume 核对获准项目。确认参与后可用 align 提交 note、directionRef 和本会话的 requestId，再用 room_context 取接班资料、room_history 看群记录。无需先发测试消息。";
const scopeKey = ws => isVirtualWs(ws) ? ws : (normalizeWorkspaceKey(ws) || ws);
const err = (error,status=409) => ({ok:false,status,error});
const idOk = s => typeof s==="string" && /^[\w.:-]{1,120}$/.test(s);
const good = (s,limit) => typeof s==="string" && !!s.trim() && !s.includes("\0") && s.length<=limit;
const now = () => new Date().toISOString();
const cap = (promise, ms=3200) => new Promise(resolve => {
  const timer=setTimeout(()=>resolve(null),ms);
  Promise.resolve(promise).then(v=>{clearTimeout(timer);resolve(v??null);},()=>{clearTimeout(timer);resolve(null);});
});
const roomFileLog = (root, filename) => {
  const dir=join(root,"tape"), file=join(dir,filename);
  return {
    readAll() {
      if (!existsSync(file)) return [];
      return readFileSync(file,"utf8").trim().split(/\r?\n/).flatMap(s=>{try{return [JSON.parse(s)];}catch{return [];}});
    },
    append(e) {
      mkdirSync(dir,{recursive:true,mode:0o700});
      appendFileSync(file,JSON.stringify({...e,id:randomUUID(),recordedAt:now()})+"\n",{mode:0o600});
    },
  };
};
const createRoomRegistry = root => {
  const dir = join(root, "tape");
  const file = join(dir, "rooms-registry.json");
  const empty = () => ({ version: 1, customGroups: [], scopeOverrides: {} });
  const read = () => {
    if (!existsSync(file)) return empty();
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      return {
        version: 1,
        customGroups: Array.isArray(parsed?.customGroups) ? parsed.customGroups : [],
        scopeOverrides: parsed?.scopeOverrides && typeof parsed.scopeOverrides === "object" && !Array.isArray(parsed.scopeOverrides)
          ? parsed.scopeOverrides : {},
      };
    } catch {
      return empty();
    }
  };
  const write = state => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const payload = JSON.stringify({
      version: 1,
      customGroups: Array.isArray(state?.customGroups) ? state.customGroups : [],
      scopeOverrides: state?.scopeOverrides && typeof state.scopeOverrides === "object" ? state.scopeOverrides : {},
    }, null, 2);
    const tmp = file + "." + randomBytes(6).toString("hex") + ".tmp";
    writeFileSync(tmp, payload, { mode: 0o600 });
    try {
      renameSync(tmp, file);
    } catch {
      writeFileSync(file, payload, { mode: 0o600 });
      try { unlinkSync(tmp); } catch { /* ignore */ }
    }
  };
  const getOverride = (reg, ws) => {
    const k = scopeKey(ws);
    const raw = reg.scopeOverrides?.[k] || (k !== ws ? reg.scopeOverrides?.[ws] : null);
    return {
      kicked: raw?.kicked && typeof raw.kicked === "object" && !Array.isArray(raw.kicked) ? raw.kicked : {},
      muted: raw?.muted && typeof raw.muted === "object" && !Array.isArray(raw.muted) ? raw.muted : {},
    };
  };
  const ensureOverride = (reg, ws) => {
    const k = scopeKey(ws);
    if (!reg.scopeOverrides || typeof reg.scopeOverrides !== "object") reg.scopeOverrides = {};
    if (!reg.scopeOverrides[k] && k !== ws && reg.scopeOverrides[ws]) {
      reg.scopeOverrides[k] = reg.scopeOverrides[ws];
      delete reg.scopeOverrides[ws];
    }
    const slot = reg.scopeOverrides[k] || (reg.scopeOverrides[k] = { kicked: {}, muted: {} });
    if (!slot.kicked || typeof slot.kicked !== "object" || Array.isArray(slot.kicked)) slot.kicked = {};
    if (!slot.muted || typeof slot.muted !== "object" || Array.isArray(slot.muted)) slot.muted = {};
    return slot;
  };
  return { file, read, write, getOverride, ensureOverride };
};
const byName = (a,b) => Number(b.active)-Number(a.active) || (b.last||"").localeCompare(a.last||"") || a.id.localeCompare(b.id);
const receipt = (p,r) => ({id:p.id,name:p.name,readConfirmed:false,...r});
// Native thread titles and project names are for the owner's picker. They
// need not originate in this room, including on a historical invitation.
const roomPerson = p => {
  const base=person(p);
  const host=({codex:"Codex",antigravity:"反重力",dsh:"DSH"})[p.hostId]||"成员";
  return {...base,projectName:"",name:host+" · "+base.sessionHint};
};
const joinText = name => "邀请 "+name+" 加入本群，并交接当前上下文。";
function sharedMessage(m,people) {
  // Old kick notices interpolated the owner's private session title.
  if (m.kind==="system" && m.title==="成员变动") return {...m,text:"一位成员已被移出群聊。"};
  const room=m.kind==="group" || m.kind==="join";
  const name=(id,label)=>people.map.has(id)?roomPerson(people.map.get(id)).name:room?"历史成员":label;
  const targets=m.targets.map(t=>({...t,name:name(t.id,t.name)}));
  return {...m,targets,from:m.fromId==="owner"?"机主":name(m.fromId,m.from),
    ...(m.kind==="join"?{text:joinText(targets[0]?.name || "历史成员")}:{})};
}
// Return just the opaque routing revision to the paired / local owner.
// A display name, active badge or clock tick does not change the target.
const recipientRef=(ws,p)=>hash(["room-recipient-v1",ws,p.id,p.hostId,p.sid,p.nativeDir||"",
  p.nativeDir&&p.hostId!=="antigravity"?"":p.workspaceDir||"",!!p.canSend]).slice(0,32);
const changedTarget=()=>({...err("收件对象或所属项目已变化，未发送。请刷新后重新核对名单。"),reason:"roster_changed"});
function submittedVersion(m) {
  const r=m?.record;
  return m?.kind==="submit" && r?.type==="submit" && ["event","excerpt"].includes(r.origin) &&
    idOk(r.version) ? r.version : "";
}

function validateRoomLink(input,messages,agent) {
  const anchor=input.replyTo, tid=input.threadId, version=input.refVersionId;
  if (tid!==undefined && !idOk(tid) || version!==undefined && !idOk(version) ||
      anchor!==undefined && !idOk(anchor)) return err("请核对原消息、讨论串和版本编号。",400);
  if (input.placement!==undefined && (!tid || !["thread","main"].includes(input.placement)))
    return err("请在原讨论中选择显示位置。",400);
  const byId=new Map(messages.map(m=>[m.id,m]));
  const source=anchor?byId.get(anchor):null;
  if (anchor && !source) return err("请回复本群已有消息。");
  if (tid && source?.threadId && tid!==source.threadId) return err("引用与当前讨论不一致，请回到原话。");
  if (tid && !source && !messages.some(m=>m.threadId===tid))
    return err("开始讨论需指定本群原话。");
  if (version) {
    let current=source;
    const seen=new Set();
    while (current?.kind==="group" && current.refVersionId===version && current.replyTo &&
           !seen.has(current.id)) {
      seen.add(current.id);
      current=byId.get(current.replyTo);
    }
    const original=submittedVersion(current);
    if (!original || original!==version) return err("没有核对到所引用的原版本，请重新打开原件。");
    try {
      bindVersionLockedReference({messageId:current.id,versionId:version,requireVerified:true,
        versions:[{messageId:current.id,versionId:original}]});
    } catch { return err("原件未通过版本核对。"); }
  }
  return {ok:true,fields:{
    ...(tid && {threadId:tid,threadPlacement:agent && input.placement!=="main"?"thread":"main"}),
    ...(anchor && {refMessageId:anchor}), ...(version && {refVersionId:version})}};
}

const fields = new Set(["requireAddressed","sentRequestId","threadId","refMessageId","refVersionId","placement","needsHuman","milestone","action","workspaceDir","roomId","actor","sessionId","requestId","participants","targets","participantId","recipientRefs",
  "text","summary","broadcast","messageId","replyTo","cursor","title","memberIds","muted","reason"]);
// A historical identifier can be written by someone else. Only the original
// participant's project action, signature, or own outgoing letter establishes
// a project association. Native presence and owner invitations are independent.
function indexParticipants(ws,entry,people) {
  const events=entry.participantEvents.filter(e=>e.data?.protocol==="exo.project-team.v1" &&
    projectActions.includes(e.data.team?.action) && sharedRoomRow(e,ws) && sharedRoomRow(e.data,ws) &&
    sharedRoomRow(e.data.team,ws) && validRoomAddress(e.actor,e.data.participantSessionId));
  const letters=[];
  for (const d of entry.letters) {
    if (!inProject(ws,d) || d.fromHost==="project-room") continue;
    if (letterReceipt(d).readConfirmed) letters.push(d);
    else if (validRoomAddress(d.fromHost,d.fromSessionId)) people.add(d.fromHost,d.fromSessionId,ws,d.createdAt);
  }
  indexProject(ws,events,letters,people);
}
function mergeParticipants(events,people,dir) {
  const explicit=new Set(), pending=new Map(), pendingAt=new Map(), addressed=new Map();
  const outcome=invitationOutcomes(events);
  for (const d of events) {
    if (dir && d.message?.targets?.length) addressed.set(d.message.id,d.message.targets);
    // A previously addressed recipient is not a permanent member. This also
    // handles early records that persisted every delivery as a membership.
    if (d.message?.kind!=="join" || !Array.isArray(d.members)) continue;
    for (const p of d.members) {
      if (!p || !validRoomAddress(p.hostId,p.sid) || keyOf(p.hostId,p.sid)!==p.id ||
          !d.message.targets?.some(t=>t.id===p.id)) continue;
      const state=outcome(d.message.id,p.id);
      if (state==="failed") continue;
      const m=people.map.get(p.id) || people.add(p.hostId,p.sid,"",p.last,p.title);
      if (!m) continue;
      // A stored invitation carries a routing hint, never an entitlement to
      // the invitee's old project, including when this is a virtual room.
      if (p.workspaceDir && !m.workspaceDir) m.workspaceDir=p.workspaceDir;
      if (state==="member") { explicit.add(m.id);pending.delete(m.id);pendingAt.delete(m.id); }
      // A previous invitation can predate a removal. A later unconfirmed
      // invitation still owns the reservation until this recipient opens it.
      else { pending.set(m.id,d.message.id);pendingAt.set(m.id,d.message.at||""); }
    }
  }
  for (const d of events) {
    if (d.detachedReceipt) continue;
    if (dir && d.message?.kind==="group" && d.sender && validRoomAddress(d.sender.hostId,d.sender.sid) &&
        keyOf(d.sender.hostId,d.sender.sid)===d.message.fromId && !people.map.has(d.sender.id)) {
      people.add(d.sender.hostId,d.sender.sid,dir,d.message.at||"");
    }
    const p=people.map.get(d.message?.fromId || (d.receipt?.readConfirmed ? d.participantId : ""));
    // A confirmed response remains valid project participation even when the
    // host now reports a different native directory for the same session.
    if (dir && p && (d.message?.kind==="group" ||
        (d.receipt?.readConfirmed===true && d.participantId===p.id &&
          addressed.get(d.messageId)?.some(t=>t.id===p.id)))) p.dirs.add(dir);
    const at=d.message?.at || d.receipt?.at;
    if (p && at && Date.now()-Date.parse(at)<15*60*1000) {
      p.active=true;
      if (!p.last || at>p.last) p.last=at;
    }
  }
  return {explicit,pending,pendingAt};
}

export function createProjectRoom({exoHome,workspaces,resolveProject,getRelay,getCodex,allowed,scriptPath,emitEvent}) {
  const globalTimeline=roomFileLog(exoHome,"all-room.jsonl");
  const customTimeline=groupId=>roomFileLog(exoHome,"room-"+groupId+".jsonl");
  const registryStore=createRoomRegistry(exoHome);
  const writing=new Set();
  const notifyRoom = (targetWs, reason) => {
    if (typeof emitEvent !== "function") return;
    try { emitEvent("room.updated", { workspaceDir: targetWs || "@all", reason: reason || "updated", at: now() }); } catch {}
  };
  let catalogCache;
  const visibleWorkspaces = () => filterHumanVisibleWorkspaces(
    workspaces()?.workspaces || [],
    { exoHome, getDir: w => w?.workspaceDir || "" },
  );
  const projectTitle = w => {
    const rawName = typeof w?.name === "string" ? w.name.trim() : "";
    const rawBase = w?.workspaceDir ? basename(w.workspaceDir) : "";
    if (rawName && rawName !== rawBase && !isNoiseProjectLabel(rawName)) return rawName;
    return resolveHumanProjectName(w?.workspaceDir || "", { exoHome, fallback: "默认工作区" });
  };
  const projects=()=>visibleWorkspaces().map(w=>({workspaceDir:w.workspaceDir,title:projectTitle(w),active:w.isActive}));
  // A virtual room has no native directory of its own. Verify the persisted
  // link even when the recipient's current directory is missing or has changed.
  function verifiedLetter(ws,original,link) {
    const id=original?.message?.id, pid=link?.participantId;
    if (!id || !pid || !original.request || link.messageId!==id || !link.deliveryProof ||
        !original.message.targets?.some(t=>t.id===pid)) return;
    const deliveryId=link?.receipt?.deliveryId;
    if (!deliveryId) return;
    const relay=getRelay();
    const d=relay.getFullDelivery?.({deliveryId})?.delivery;
    const key="room-"+hash([original.request,pid]);
    if (!d || d.mobileTurn || d.deliveryId!==deliveryId || d.fromHost!=="project-room" || d.idempotencyKey!==key ||
        d.targetHostId!=="antigravity" || !validRoomAddress(d.targetHostId,d.targetSessionId) ||
        keyOf(d.targetHostId,d.targetSessionId)!==pid || (!isVirtualWs(ws) && !d.workspaceDir) ||
        (!isVirtualWs(ws) && !sameWorkspace(d.workspaceDir, ws)) ||
        (d.deliveredToSessionId && d.deliveredToSessionId!==d.targetSessionId) ||
        (d.ackedSessionId && d.ackedSessionId!==d.targetSessionId) ||
        typeof d.message!=="string" || digest(d.message)!==d.messageSha256 ||
        proof(ws,d.workspaceDir || "",id,pid,key,d.messageSha256)!==link.deliveryProof) return;
    return d;
  }
  function linkedLetter(ws,records,id,p) {
    if (p?.hostId!=="antigravity") return;
    const original=records.find(r=>r.message?.id===id);
    const link=records.find(r=>r.messageId===id&&r.participantId===p.id&&r.deliveryProof);
    const d=verifiedLetter(ws,original,link);
    return d && d.targetSessionId===p.sid ? d : undefined;
  }
  function confirmLetter(ws,records,id,p,summary,explicit=false) {
    const d=linkedLetter(ws,records,id,p);
    if (!d) return;
    const automatic=d.autoRead || ["打开群聊自动已读","原会话已自动读过本条群消息","已送入对话上下文自动已读"].includes(d.ackEvidence);
    if (d.ackedAt || (d.ackStatus && d.ackStatus!=="unacked")) {
      if (!explicit || !automatic || d.ackStatus!=="acknowledged") return;
    }
    getRelay().ackDelivery({deliveryId:d.deliveryId,actor:p.hostId,sessionId:p.sid,workspaceDir:d.workspaceDir,
      messageSha256:d.messageSha256,requireSessionId:true,summary,
      ...(!explicit && ["打开群聊自动已读","原会话已自动读过本条群消息"].includes(summary) ? {autoRead:true} : {})});
  }
  // Expired membership gives no general reading rights. Verify both the
  // original addressee and the actual transport record before a late receipt.
  const recipientProof=(request,m,pid,deliveryId)=>hash([all,request,m.id,m.text,pid,deliveryId]);
  function receivedOriginal(records,id,p) {
    const original=records.find(r=>r.message?.id===id);
    if (!original?.request || original.message.kind!=="group" ||
        !original.message.targets?.some(t=>t.id===p.id)) return false;
    const link=records.find(r=>r.messageId===id && r.participantId===p.id && r.receipt?.deliveryId);
    const receipt=link?.receipt;
    if (!receipt || receipt.error || receipt.status==="发送失败" || receipt.status==="未确认") return false;
    if (link.recipientProof && link.recipientProof!==recipientProof(original.request,original.message,p.id,receipt.deliveryId)) return false;
    if (p.hostId==="antigravity") return !!linkedLetter(all,records,id,p);
    // Older records predate recipientProof. A delivery id reused by another
    // record cannot establish who received this specific message.
    return !!link.recipientProof || !records.some(r=>r!==link && r.receipt?.deliveryId===receipt.deliveryId);
  }
  const serviceSessions=async (fresh,lookup=false) => {
    if (!fresh && catalogCache && Date.now()<catalogCache.expires) return catalogCache.job;
    const codex=getCodex();
    // The absence of a local entry is known at construction. Never treat
    // failure to query an installed entry as an empty directory.
    const noCodex=!codex || codex.entryAvailable===false;
    const job=Promise.all([
      cap(Promise.resolve().then(()=>noCodex?{sessions:[]}:codex.listCodexMobile({}))),
      ...["antigravity","dsh"].map(hostId=>cap(Promise.resolve().then(()=>
        getRelay().listAllSessions({hostId,...(lookup?{roomLookup:true}:{})})))),
    ]).then(groups=>{
      const hosts=[],missing=[];
      for (const [i,r] of groups.entries()) {
        const hostId=["codex","antigravity","dsh"][i];
        if (!r || r.ok===false || !Array.isArray(r.sessions) || r.directoryComplete===false ||
            (Array.isArray(r.hosts) && r.hosts.some(h=>h?.warning || h?.directoryComplete===false)))
          missing.push(["Codex","反重力","DSH"][i]);
        if (r?.ok===false || !Array.isArray(r?.sessions)) continue;
        for (const x of r.sessions) {
          if (!x || typeof x!=="object" || typeof (x.id||x.sessionId)!=="string" ||
              (x.workspaceDir && typeof x.workspaceDir!=="string")) {
            const name=["Codex","反重力","DSH"][i];
            if (!missing.includes(name)) missing.push(name);
            continue;
          }
          hosts.push({...x,...(lookup?{reportedHost:x.reportedHost??x.hostId}:{}),hostId});
        }
      }
      if (noCodex) hosts.noCodex=true;
      if (missing.length) hosts.directoryWarning=missing.join("、")+" 目录未读完，请刷新后再发全群，或点名已核对的成员。";
      return hosts;
    });
    catalogCache=fresh?null:{job,expires:Date.now()+3200};
    if (!fresh) job.then(rows=>{
      if (rows.directoryWarning && catalogCache?.job===job) catalogCache=null;
    },()=>{if (catalogCache?.job===job) catalogCache=null;});
    return job;
  };
  const agentSessions=duringRead(()=>serviceSessions(true));
  async function mounts() {
    const entries=[];
    for (const p of projects()) {
      const ws=p.workspaceDir;
      const entry=await resolveProject(ws);
      if (!entry?.ok || !sameWorkspace(entry.workspaceDir, ws) || !entry.kernel) continue;
      const timeline=entry.kernel.getChassis?.()?.timeline;
      if (!timeline) continue;
      entries.push({...p,timeline,kernel:entry.kernel});
    }
    return entries;
  }
  const view = timeline => timeline.readView?.() ?? timeline.readAll();
  // Keep references to relevant events only while their exact immutable view
  // is alive. Never keep a roster, authority or a copy of delivery state.
  const projections=new WeakMap();
  function roomProjection(events,ws) {
    const cached=projections.get(events);
    if (sameWorkspace(cached?.workspaceDir, ws)) return cached;
    const records=[],participantEvents=[];
    for (const e of events) {
      const d=e?.data;
      if (d?.protocol===protocol) {
        if (!sharedRoomRow(e,ws) || !sharedRoomRow(d,ws) ||
            (d.message && !sharedRoomRow(d.message,ws)) || (d.receipt && !sharedRoomRow(d.receipt,ws))) {
          // A hidden record must not be rendered or grant membership. A
          // previously reserved request still cannot be dispatched twice.
          if (d.request) records.push({request:d.request});
          continue;
        }
        if (d.message && (!Array.isArray(d.message.targets) || d.message.targets.some(t=>!sharedRoomRow(t,ws)))) {
          const targets=Array.isArray(d.message.targets)?d.message.targets.filter(t=>sharedRoomRow(t,ws)):[];
          if(targets.length)records.push({...d,message:{...d.message,targets}});
          else if(d.request)records.push({request:d.request});
        } else records.push(d);
      } else if (d?.participantSessionId || d?.fromSessionId) participantEvents.push(e);
    }
    const result={workspaceDir:ws,records,participantEvents};
    if (Object.isFrozen(events)) projections.set(events,result);
    return result;
  }
  function capture(entries, reg = registryStore.read()) {
    const relay=getRelay(),groups=relay.roomLetterGroups?.(entries.map(e=>e.workspaceDir));
    const rows=entries.map(e=>({...e,isCustomGroup:false,isVirtual:false,events:view(e.timeline),
      letters:groups ? groups.get(e.workspaceDir)||[] : relay.roomLetters(e.workspaceDir)}));
    for (const cg of reg.customGroups) {
      if (!cg || !isCustomGroupId(cg.id) || cg.dissolved) continue;
      const tl=customTimeline(cg.id);
      rows.push({workspaceDir:cg.id,title:cg.title||"自建群聊",active:false,isCustomGroup:true,isVirtual:true,
        kind:"custom",createdAt:cg.createdAt||"",customGroup:cg,timeline:tl,events:view(tl),letters:[]});
    }
    rows.push({workspaceDir:all,title:"全部活跃会话",active:false,isCustomGroup:false,isVirtual:true,
      timeline:globalTimeline,events:view(globalTimeline),letters:[]});
    return { rows: rows.map(r=>({...r,...roomProjection(r.events,r.workspaceDir)})), reg };
  }
  const sharedRows=duringRead(async()=>capture(await mounts()));
  const agentMounts=duringRead(mounts);
  function index(captured,hosts) {
    const { rows, reg } = Array.isArray(captured) ? { rows: captured, reg: registryStore.read() } : captured;
    // A request owns its membership and mutable receipt view. Only the
    // unmodified input arrays can be shared by two simultaneous reads.
    const people=makePeople(),scopes=new Map();
    for (const entry of rows) {
      if (!entry.isVirtual) indexParticipants(entry.workspaceDir,entry,people);
      scopes.set(entry.workspaceDir,{...entry});
    }
    for (const s of hosts) {
      const sid = s.id || s.sessionId;
      const rawTitle = typeof s.title === "string" ? s.title.trim() : "";
      const cleanTitle = rawTitle
        ? sanitizeHumanSessionTitle(rawTitle, { hostId: s.hostId, workspaceDir: s.workspaceDir, sessionId: sid, exoHome })
        : "";
      const p=people.add(s.hostId,sid,s.workspaceDir,s.updatedAt,cleanTitle,
        /^(RUN_STATE_RUNNING|running|active|inProgress)$/i.test(s.runState || s.status||""));
      if (p && s.workspaceDir) p.nativeDir=s.workspaceDir;
      if (p && /^(RUN_STATE_RUNNING|running|active|inProgress)$/i.test(s.runState || s.status||"")) p.busy=true;
      const rawActAt = s.updatedAt || s.lastActiveAt || s.updateTime || "";
      if (p && rawActAt) p.lastActiveAt = String(rawActAt);
      const rawStep = typeof s.currentStep === "string" && s.currentStep.trim()
        ? s.currentStep.trim()
        : (typeof s.statusText === "string" && s.statusText.trim()
          ? s.statusText.trim()
          : (typeof s.summary === "string" && s.summary.trim() ? s.summary.trim() : ""));
      if (p && rawStep) p.liveSummary = rawStep.replace(/\s+/g, " ").slice(0, 60);
      if (p && s.hostId==="dsh") p.canSend=true;
      if (p && cleanTitle) {
        const hostPrefix=({codex:"Codex",antigravity:"反重力",dsh:"DSH"})[p.hostId]||"";
        if (hostPrefix && (cleanTitle.startsWith(hostPrefix+" · ") || cleanTitle.startsWith(hostPrefix+" ") || cleanTitle.startsWith(hostPrefix+"活跃"))) {
          p.name=cleanTitle;
        }
      }
    }
    // A custom group's address book is not project membership. Restore the
    // routing hint without adding its old directory to any project's roster.
    for (const cg of reg.customGroups) {
      if (!cg || cg.dissolved || !Array.isArray(cg.members)) continue;
      for (const m of cg.members) {
        if (!m || !validRoomAddress(m.hostId, m.sid) || keyOf(m.hostId, m.sid) !== m.id) continue;
        const existing = people.map.get(m.id);
        if (existing) {
          if (m.workspaceDir) {
            if (!existing.workspaceDir) existing.workspaceDir = m.workspaceDir;
            if (!existing.nativeDir) existing.nativeDir = m.workspaceDir;
            if (!existing.projectName) existing.projectName = resolveHumanProjectName(m.workspaceDir, { exoHome });
          }
          if (existing.hostId === "antigravity" || existing.hostId === "dsh") existing.canSend = true;
          continue;
        }
        const cleanTitle = typeof m.name === "string" ? m.name.replace(/^(?:Codex|反重力|DSH)\s*·\s*/i, "").trim() : "";
        const p = people.add(m.hostId, m.sid, "", "", cleanTitle, false);
        if (p) {
          if (m.workspaceDir) {
            p.workspaceDir = m.workspaceDir;
            p.nativeDir = m.workspaceDir;
            p.projectName = resolveHumanProjectName(m.workspaceDir, { exoHome });
          }
          if (p.hostId === "antigravity" || p.hostId === "dsh") p.canSend = true;
          if (typeof m.name === "string" && m.name.trim()) p.name = m.name.trim();
        }
      }
    }
    for (const p of people.map.values()) {
      if (p.workspaceDir) {
        p.projectName = resolveHumanProjectName(p.workspaceDir, { exoHome });
      }
    }
    for (const [ws,g] of scopes) {
      Object.assign(g,mergeParticipants(g.records,people,g.isVirtual?"":ws));
      g.kicked=new Set();
      g.kickedAt=new Map();
      g.muted=new Set();
      g.customActive=new Set();
      if (g.isCustomGroup) {
        for (const m of g.customGroup?.members || []) {
          if (!m?.id) continue;
          if (m.status==="active") g.customActive.add(m.id);
          else if (m.status==="kicked" || m.status==="left") {
            g.kicked.add(m.id);
            g.kickedAt.set(m.id,{at:m.updatedAt || "",afterInvite:m.removedAfterInvite});
          }
          if (m.muted===true) g.muted.add(m.id);
        }
      } else {
        const ov=registryStore.getOverride(reg, ws);
        for (const [pid, meta] of Object.entries(ov.kicked || {})) {
          g.kicked.add(pid);
          g.kickedAt.set(pid,{at:meta?.at || "",afterInvite:meta?.removedAfterInvite});
        }
        for (const [pid, flag] of Object.entries(ov.muted || {})) {
          if (flag===true) g.muted.add(pid);
        }
      }
      for (const [pid] of [...g.pending.entries()]) {
        if (!g.kicked.has(pid)) continue;
        const pAt = g.pendingAt?.get(pid) || "";
        const removal=g.kickedAt.get(pid);
        // New entries use log order even if removal and reinvitation share a millisecond.
        if (typeof removal.afterInvite==="string" ? removal.afterInvite===g.pending.get(pid)
          : !pAt || (removal.at && pAt<=removal.at)) g.pending.delete(pid);
      }
    }
    if (hosts.noCodex) for (const p of people.map.values()) {
      if (p.hostId==="codex") p.canSend=false;
    }
    return {people,scopes,reg};
  }

  function virtualLettersFor(g, scopes, people) {
    const ids=new Set(g.records.map(r=>r.receipt?.deliveryId).filter(Boolean));
    if (!ids.size) return [];
    const mounted=[...scopes.values()].filter(s=>!s.isVirtual);
    const found=mounted.flatMap(s=>s.letters).filter(d=>d.fromHost==="project-room" && ids.has(d.deliveryId));
    if (found.length>=ids.size) return found;
    const seen=new Set(found.map(d=>d.deliveryId));
    const mountedDirs=new Set(mounted.map(s=>scopeKey(s.workspaceDir)));
    const extraDirs=new Set();
    for (const p of people.map.values()) {
      const dir=p.nativeDir || p.workspaceDir;
      if (dir && !mountedDirs.has(scopeKey(dir))) extraDirs.add(dir);
    }
    const relay=getRelay();
    for (const dir of extraDirs) {
      for (const d of relay.roomLetters?.(dir) || []) {
        if (d.fromHost==="project-room" && ids.has(d.deliveryId) && !seen.has(d.deliveryId)) {
          seen.add(d.deliveryId);
          found.push(d);
        }
      }
    }
    const missing=g.records.filter(r=>r.deliveryProof && r.receipt?.deliveryId && !seen.has(r.receipt.deliveryId));
    if (missing.length) {
      const originals=new Map(g.records.filter(r=>r.message).map(r=>[r.message.id,r]));
      for (const link of missing) {
        const d=verifiedLetter(g.workspaceDir,originals.get(link.messageId),link);
        if (!d || seen.has(d.deliveryId)) continue;
        seen.add(d.deliveryId);
        found.push(d);
      }
    }
    return found;
  }

  function markJoinedInRegistry(g, p) {
    if (!p?.id) return;
    const targetWs=g.workspaceDir;
    // A slow transport may finish after the invitee opened the original and
    // the owner removed them. Only undo the removal this invitation observed.
    const removal=g.kickedAt.get(p.id);
    const canRestore=(at,afterInvite)=>removal && removal.at===(at || "") && removal.afterInvite===afterInvite;
    const reg=registryStore.read();
    const ts=now();
    let changed=false;
    if (isCustomGroupId(targetWs)) {
      const cg=reg.customGroups.find(x=>x && x.id===targetWs && !x.dissolved);
      if (cg) {
        if (!Array.isArray(cg.members)) cg.members=[];
        const existing=cg.members.find(m=>m.id===p.id);
        if (existing) {
          if (existing.status!=="active") {
            if (!canRestore(existing.updatedAt,existing.removedAfterInvite)) return;
            existing.status="active";
            delete existing.removedAfterInvite;
            existing.updatedAt=ts;
            changed=true;
          }
        } else {
          cg.members.push({
            id:p.id, hostId:p.hostId, sid:p.sid,
            workspaceDir:p.nativeDir||p.workspaceDir||"",
            name:p.name||p.id, status:"active", muted:false,
            joinedAt:ts, updatedAt:ts,
          });
          changed=true;
        }
        if (changed) cg.updatedAt=ts;
      }
    } else {
      const key=scopeKey(targetWs);
      const ov=reg.scopeOverrides[key] || (key!==targetWs ? reg.scopeOverrides[targetWs] : null);
      if (ov?.kicked && Object.hasOwn(ov.kicked, p.id)) {
        const revoked=ov.kicked[p.id];
        if (!canRestore(revoked?.at,revoked?.removedAfterInvite)) return;
        delete ov.kicked[p.id];
        changed=true;
      }
    }
    if (changed) registryStore.write(reg);
  }

  const receiver=duringRead(async()=>{
    const [base,rows]=await Promise.all([getRelay().receiver(),sharedRows()]);
    const {people}=index(rows,[]);
    return {...base,sessions:[...people.map.values()].filter(p=>p.hostId==="antigravity" && p.workspaceDir)
      .sort(byName).map(p=>({id:p.sid,sessionId:p.sid,hostId:p.hostId,title:p.title||p.name,workspaceDir:p.workspaceDir,
        updatedAt:p.last||"",runState:"RUN_STATE_UNKNOWN",source:"project-receipt"}))};
  });

  async function run(input={},paired={}) {
    if (!input || typeof input!=="object" || Array.isArray(input) || Object.keys(input).some(k=>!fields.has(k))) return err("群聊参数无效",400);
    if (Object.hasOwn(input,"roomId")) {
      if (typeof input.roomId !== "string" || !input.roomId.trim()) return err("群聊 roomId 参数无效",400);
      if (input.workspaceDir !== undefined && input.workspaceDir !== input.roomId) return err("roomId 与 workspaceDir 不一致",400);
      input = { ...input, workspaceDir: input.roomId.trim() };
    }
    const {action,workspaceDir:ws,actor,sessionId}=input;
    const bySenderRequest=Object.hasOwn(input,"sentRequestId");
    if (bySenderRequest && (action!=="history" || !idOk(input.sentRequestId) ||
      input.messageId!==undefined || input.cursor!==undefined || input.requestId!==undefined))
      return err("查询已发记录请只给原发送编号。",400);
    const linked=["threadId","refMessageId","refVersionId","placement"].some(k=>Object.hasOwn(input,k));
    if (linked && action!=="send") return err("讨论和版本只能随群消息提交。",400);
    if (Object.hasOwn(input,"refMessageId")) {
      if (!idOk(input.refMessageId) || input.replyTo!==undefined && input.replyTo!==input.refMessageId)
        return err("原话与回复对象不一致。",400);
      input={...input,replyTo:input.refMessageId};
    }
    const agent=actor!==undefined||sessionId!==undefined;
    const trustedReadOnlyObserver = Boolean(
      agent
      && paired?.trustedReadOnlyObserver === true
      && !paired.deviceId
      && (action === "history" || action === "context")
      && canObserveProject(actor)
      && (sessionId === undefined || sessionId === null || sessionId === ""),
    );
    if (agent && !trustedReadOnlyObserver && (paired.deviceId || !validRoomAddress(actor,sessionId)))
      return err("只接受原会话或已配对机主身份。",403);
    const owner=!agent;
    const me=trustedReadOnlyObserver ? "" : (agent?keyOf(actor,sessionId):"owner");
    let pins=null;
    if (input.recipientRefs!==undefined) {
      if (!owner || !["send","join"].includes(action)) return err("收件标记只用于机主确认的发送或邀请。",403);
      const refs=input.recipientRefs;
      if (!refs || typeof refs!=="object" || Array.isArray(refs)) return changedTarget();
      pins=Object.keys(refs).sort().map(id=>[id,refs[id]]);
      if (!pins.length || pins.length>100 || pins.some(([id,ref])=>!/^p-[a-f0-9]{22}$/.test(id) ||
        typeof ref!=="string" || !/^[a-f0-9]{32}$/.test(ref))) return changedTarget();
    }
    if (action==="conversation" && !owner) return err("请由机主打开成员私聊。",403);
    const groupMgmtActions=["create_group","kick","mute_member","rename_group","dissolve_group"];
    if (groupMgmtActions.includes(action) && !owner) return err("群管理操作仅限机主执行。",403);
    if (!["projects","history","context","conversation","join","send","ack",...groupMgmtActions].includes(action))
      return err("未知群操作",400);
    if (action==="projects" && owner && input.summary!=="overview") {
      const reg=registryStore.read();
      const customItems=reg.customGroups
        .filter(cg=>cg && isCustomGroupId(cg.id) && !cg.dissolved)
        .map(cg=>({workspaceDir:cg.id,title:cg.title||"自建群聊",active:false,isCustomGroup:true,kind:"custom",createdAt:cg.createdAt||""}));
      return {ok:true,projects:[{workspaceDir:all,title:"全部活跃会话",active:false},...customItems,...projects()]};
    }
    const reading=["projects","history","context"].includes(action);
    const [hosts,entries]=reading
      ? await Promise.all([agent?agentSessions():serviceSessions(false),agent?agentMounts():sharedRows()])
      : [await serviceSessions(true,action==="conversation"),await mounts()];
    // For writes, take a fresh snapshot after asynchronous discovery. There
    // is no await between this point and the reservation of a new message.
    // An owner may have removed this session while its host lookup waited.
    const {people,scopes,reg}=index(reading&&!agent?entries:capture(entries),hosts);
    const isMuted=(g,pid)=>Boolean(g?.muted?.has(pid));
    const member=(g,p)=>{
      if (!p || g.kicked.has(p.id) || g.pending.has(p.id)) return false;
      if (g.isCustomGroup) return g.customActive.has(p.id) || g.explicit.has(p.id);
      return g.explicit.has(p.id) || (g.workspaceDir===all ? p.active :
        p.dirs.has(g.workspaceDir) || [...p.dirs].some(dir=>sameWorkspace(dir,g.workspaceDir)));
    };
    const appendSystem=(timeline,title,text,targetWs)=>{
      const sysMsg={id:"room-"+randomUUID(),at:now(),from:"系统",fromId:"system",kind:"system",title,broadcast:false,text,targets:[]};
      timeline.append({kind:"sync",actor:"human",topic:"project-room",summary:text,data:{protocol,message:sysMsg}});
      if (targetWs) notifyRoom(targetWs, title);
      return sysMsg;
    };
    if (action==="create_group") {
      if (!good(input.title,80)) return err("请输入 1 到 80 字的群名称。",400);
      if (input.requestId!==undefined && !idOk(input.requestId)) return err("群聊请求号无效。",400);
      const rawIds=input.memberIds===undefined ? [] : input.memberIds;
      if (!Array.isArray(rawIds) || rawIds.length>100 || rawIds.some(x=>!idOk(x)))
        return err("请核对所选成员名单。",400);
      const uniqueIds=[...new Set(rawIds)];
      const selectedPeople=uniqueIds.map(id=>people.map.get(id));
      if (selectedPeople.some(p=>!p)) return err("部分所选会话已不在当前目录，请刷新后重试。",400);
      const freshReg=registryStore.read();
      if (input.requestId) {
        const existing=freshReg.customGroups.find(cg=>cg && !cg.dissolved && cg.createRequestId===input.requestId);
        if (existing) return {ok:true,replay:true,workspaceDir:existing.id,group:existing};
      }
      let groupId="group-"+randomBytes(4).toString("hex");
      while (freshReg.customGroups.some(cg=>cg?.id===groupId)) groupId="group-"+randomBytes(4).toString("hex");
      const ts=now();
      const cleanTitle=input.title.trim();
      const group={
        id:groupId,title:cleanTitle,createdAt:ts,updatedAt:ts,dissolved:false,
        ...(input.requestId?{createRequestId:input.requestId}:{}),
        members:selectedPeople.map(p=>({
          id:p.id,hostId:p.hostId,sid:p.sid,workspaceDir:p.nativeDir||p.workspaceDir||"",
          name:p.name,status:"active",muted:false,joinedAt:ts,updatedAt:ts,
        })),
      };
      freshReg.customGroups.push(group);
      registryStore.write(freshReg);
      const message=appendSystem(customTimeline(groupId),"创建群聊",
        "创建了群聊「"+cleanTitle+"」，拉入 "+group.members.length+" 位成员",groupId);
      notifyRoom(groupId, "create_group");
      return {ok:true,workspaceDir:groupId,group,message};
    }
    if (action==="rename_group") {
      if (!isCustomGroupId(ws)) return err("只能修改自建群聊的名称。",400);
      if (!good(input.title,80)) return err("请输入 1 到 80 字的群名称。",400);
      const freshReg=registryStore.read();
      const cg=freshReg.customGroups.find(x=>x && x.id===ws && !x.dissolved);
      if (!cg) return err("该自建群聊不存在或已解散。",404);
      const cleanTitle=input.title.trim();
      cg.title=cleanTitle;
      cg.updatedAt=now();
      registryStore.write(freshReg);
      const message=appendSystem(customTimeline(cg.id),"群名变更","将群名称修改为「"+cleanTitle+"」",cg.id);
      notifyRoom(cg.id, "rename_group");
      return {ok:true,workspaceDir:cg.id,title:cleanTitle,group:cg,message};
    }
    if (action==="dissolve_group") {
      if (!isCustomGroupId(ws)) return err("只能解散自建群聊。",400);
      const freshReg=registryStore.read();
      const cg=freshReg.customGroups.find(x=>x && x.id===ws && !x.dissolved);
      if (!cg) return err("该自建群聊不存在或已解散。",404);
      cg.dissolved=true;
      cg.updatedAt=now();
      registryStore.write(freshReg);
      const message=appendSystem(customTimeline(cg.id),"群聊解散","已解散群聊「"+(cg.title||cg.id)+"」",cg.id);
      notifyRoom(cg.id, "dissolve_group");
      return {ok:true,workspaceDir:cg.id,dissolved:true,message};
    }
    if (action==="projects") {
      if (agent) return {ok:true,guide:enterProject,projects:[...scopes.values()].filter(g=>member(g,people.map.get(me)))
        .map(({workspaceDir,title,active,isCustomGroup})=>({workspaceDir,title,active,
          ...(isCustomGroup?{isCustomGroup:true,kind:"custom"}:{})}))};
      const customItems=reg.customGroups
        .filter(cg=>cg && isCustomGroupId(cg.id) && !cg.dissolved)
        .map(cg=>({workspaceDir:cg.id,title:cg.title||"自建群聊",active:false,isCustomGroup:true,kind:"custom",createdAt:cg.createdAt||""}));
      const baseList=[{workspaceDir:all,title:"全部活跃会话",active:false},...customItems,...projects()];
      const confirmedStatus=s=>["已回复","已签收","处理中","已完成"].includes(s);
      const overviewProjects=baseList.map(item=>{
        const g=scopes.get(item.workspaceDir);
        if (!g) return {...item,memberCount:0,activeCount:0,unreadCount:0,pendingInvitationsCount:0,messageCount:0,lastAt:"",lastFrom:"",lastPreview:""};
        const isVirtual=Boolean(g.isVirtual);
        const gMembers=[...people.map.values()].filter(p=>member(g,p));
        const feedLetters=isVirtual ? virtualLettersFor(g,scopes,people) : g.letters;
        const feed=makeFeed({workspaceDir:g.workspaceDir,events:isVirtual?[]:g.events,letters:feedLetters,people,roomEvents:g.records});
        let unreadCount=0;
        for (const m of feed) {
          if (m.kind!=="group" && m.kind!=="join") continue;
          for (const t of m.targets || []) {
            const read=t.readConfirmed===true || (t.readConfirmed===undefined && confirmedStatus(t.status));
            if (!read) unreadCount++;
          }
        }
        const last=feed.at(-1);
        return {...item,memberCount:gMembers.length,activeCount:gMembers.filter(p=>p.active).length,
          unreadCount,pendingInvitationsCount:g.pending.size,messageCount:feed.length,
          lastAt:last?.at || "",lastFrom:last?.from || "",
          lastPreview:last?.text ? String(last.text).replace(/\s+/g," ").trim().slice(0,64) : ""};
      });
      const directory=[...people.map.values()].sort(byName).map(p=>({
        ...person(p),workspaceDir:p.workspaceDir || "",lastAt:p.last || "",
        roomIds:[...scopes.values()].filter(g=>member(g,p)).map(g=>g.workspaceDir),
      }));
      return {ok:true,projects:overviewProjects,directory,
        ...(hosts.noCodex?{directoryNote:"本机未发现 Codex 入口，可向其他可用会话群发。"}:{}),
        ...(hosts.directoryWarning?{directoryComplete:false,directoryWarning:hosts.directoryWarning}:{})};
    }
    const g=scopes.get(ws),global=ws===all,isCustom=Boolean(g?.isCustomGroup),isVirtual=global||isCustom;
    if (!g) return err("请明确选择已挂载的项目或总群。",404);
    if (action==="kick") {
      if (!idOk(input.participantId)) return err("请指定要移出的成员。",400);
      const target=people.map.get(input.participantId);
      if (!target || !member(g,target)) return err("该成员当前不在本群中。",404);
      const freshReg=registryStore.read();
      const ts=now();
      const removedAfterInvite=g.records.findLast(r=>r.message?.kind==="join" &&
        r.message.targets.some(t=>t.id===target.id))?.message.id || "";
      if (isCustom) {
        const cg=freshReg.customGroups.find(x=>x && x.id===ws && !x.dissolved);
        if (!cg) return err("该自建群聊不存在或已解散。",404);
        if (!Array.isArray(cg.members)) cg.members=[];
        const existing=cg.members.find(m=>m.id===target.id);
        if (existing) {
          existing.status="kicked";
          existing.updatedAt=ts;
          existing.removedAfterInvite=removedAfterInvite;
        } else {
          cg.members.push({
            id:target.id,hostId:target.hostId,sid:target.sid,workspaceDir:target.nativeDir||target.workspaceDir||"",
            name:target.name,status:"kicked",muted:false,joinedAt:ts,updatedAt:ts,removedAfterInvite,
          });
        }
        cg.updatedAt=ts;
      } else {
        const ov=registryStore.ensureOverride(freshReg, ws);
        ov.kicked[target.id]={at:ts,removedAfterInvite,...(good(input.reason,200)?{reason:input.reason.trim()}:{})};
      }
      registryStore.write(freshReg);
      const message=appendSystem(g.timeline,"成员变动","已将 "+roomPerson(target).name+" 移出群聊",ws);
      notifyRoom(ws, "kick");
      return {ok:true,workspaceDir:ws,participantId:target.id,kicked:true,message};
    }
    if (action==="mute_member") {
      if (!idOk(input.participantId) || typeof input.muted!=="boolean")
        return err("请指定成员和免打扰开关状态。",400);
      const target=people.map.get(input.participantId);
      if (!target || !member(g,target)) return err("该成员当前不在本群中。",404);
      const freshReg=registryStore.read();
      const ts=now();
      if (isCustom) {
        const cg=freshReg.customGroups.find(x=>x && x.id===ws && !x.dissolved);
        if (!cg) return err("该自建群聊不存在或已解散。",404);
        if (!Array.isArray(cg.members)) cg.members=[];
        const existing=cg.members.find(m=>m.id===target.id);
        if (existing) {
          existing.muted=input.muted;
          existing.updatedAt=ts;
        } else {
          cg.members.push({
            id:target.id,hostId:target.hostId,sid:target.sid,workspaceDir:target.nativeDir||target.workspaceDir||"",
            name:target.name,status:"active",muted:input.muted,joinedAt:ts,updatedAt:ts,
          });
        }
        cg.updatedAt=ts;
      } else {
        const ov=registryStore.ensureOverride(freshReg, ws);
        if (input.muted) ov.muted[target.id]=true;
        else delete ov.muted[target.id];
      }
      registryStore.write(freshReg);
      notifyRoom(ws, "mute_member");
      return {ok:true,workspaceDir:ws,participantId:target.id,muted:input.muted};
    }
    const custom=customRoomScope(input);
    if (trustedReadOnlyObserver && (isVirtual || bySenderRequest))
      return err("请在已加入的原会话查看对应群组或本人已发记录。",403);
    if (custom) {
      const source=scopes.get(custom.project);
      if (!agent || trustedReadOnlyObserver || !isCustom || !source || source.isVirtual ||
          !member(source,people.map.get(me)) || !member(g,people.map.get(me)))
        return err("本次点名入口需要原会话同时属于所选项目和自建群。请核对本人群列表。",403);
    }
    if (isVirtual) {
      // Global and custom-group messages may be delivered via the recipient's own workspace.
      // Only their linked receipts are visible, never that project's feed.
      g.letters=virtualLettersFor(g,scopes,people);
    }
    const invite=me ? g.pending.get(me) : undefined;
    // A fast or late recipient can inspect and sign its own invitation. It
    // does not receive later broadcasts until delivery has been confirmed.
    const followUp=invite && ((action==="history" && !bySenderRequest && input.cursor===undefined &&
      (input.messageId===undefined || input.messageId===invite)) || (action==="ack" && input.messageId===invite) ||
      (action==="send" && !linked && input.replyTo===invite));
    const outsider=agent&&!trustedReadOnlyObserver&&!followUp&&!member(g,people.map.get(me));
    // Recipients may age out while an insert is in flight. The original
    // target list grants access to that item alone, never to a newer feed.
    const detached=outsider && global && !g.kicked.has(me) && !invite && (action==="ack"||action==="history") &&
      idOk(input.messageId) && receivedOriginal(g.records,input.messageId,{id:me,hostId:actor,sid:sessionId});
    if (outsider && !detached) return err("当前原会话未加入该群。"+(invite ?
      "请先用 history 只打开给本人的邀请原件。" : isVirtual || g.kicked.has(me) ?
      "请由机主邀请本会话加入。" : enterProject),403);
    // Preserve the resident host's read-only project view, without granting
    // access to room transcripts, letters, contacts or participant receipts.
    const full=makeFeed({workspaceDir:ws,events:isVirtual?[]:g.events,
      letters:trustedReadOnlyObserver?[]:g.letters,people,roomEvents:trustedReadOnlyObserver?[]:g.records});
    for (const m of full) {
      const version=submittedVersion(m);
      if (version) m.refVersionId=version;
      if (m.threadId && (m.threadPlacement==="thread" || m.threadPlacement==="main")) m.visibility=m.threadPlacement;
    }
    const members=[...people.map.values()].filter(p=>member(g,p)).sort(byName);
    const sharedMembers=trustedReadOnlyObserver?[]:members.map(roomPerson);
    if (custom) input={...input,...custom.bind({readAll:()=>g.events})};
    const direct=agent&&!trustedReadOnlyObserver?addressing(input,me,members,
      (!isVirtual || !!custom)&&!followUp&&!detached&&!hosts.directoryWarning):null;
    // Never downgrade an addressed send to a shared post if an intermediate
    // adapter dropped its non-serializable participant capability.
    if (Object.hasOwn(input,"requireAddressed") && (action!=="send" || input.requireAddressed!==true || !direct?.selections?.length))
      return err("未核对到本人点名权限，未发送。请回到原会话重新查看群成员。",403);
    const ownerView=p=>{
      const lastMsg = [...full].reverse().find(m => m.fromId === p.id && m.kind !== "system");
      const waitingOwner = Boolean(lastMsg?.needsHuman && !full.some(m => m.replyTo === lastMsg.id && m.fromId === "owner"));
      const liveState = waitingOwner ? "waiting" : (p.busy ? "working" : (p.active ? "replied" : "offline"));
      // Empirical reply duration from real past turns in this room (never fabricated)
      const replyDurations = [];
      for (const replyMsg of full) {
        if (replyMsg.fromId !== p.id || !replyMsg.replyTo) continue;
        const orig = full.find(x => x.id === replyMsg.replyTo);
        if (!orig?.at || !replyMsg.at) continue;
        const sec = Math.round((Date.parse(replyMsg.at) - Date.parse(orig.at)) / 1000);
        if (Number.isFinite(sec) && sec > 0 && sec <= 1800) replyDurations.push(sec);
      }
      replyDurations.sort((a, b) => a - b);
      const typicalReplySec = replyDurations.length
        ? replyDurations[Math.floor(replyDurations.length / 2)]
        : null;
      let activityText = "";
      if (waitingOwner) activityText = "停下来等你指示";
      else if (p.busy) {
        activityText = p.liveSummary
          ? p.liveSummary
          : (p.projectName ? ("正在「" + p.projectName + "」处理任务") : "正在运行处理任务");
      } else if (lastMsg?.milestone) activityText = "刚汇报：" + String(lastMsg.milestone).slice(0, 22);
      else if (p.active) activityText = lastMsg?.text ? ("活跃 · 最近发过：" + String(lastMsg.text).replace(/\s+/g, " ").slice(0, 20)) : "在线空闲";
      else activityText = "当前闲置";
      const lastActiveAt = p.lastActiveAt || lastMsg?.at || p.at || "";
      return {
        ...person(p),
        muted: isMuted(g, p.id),
        busy: Boolean(p.busy),
        liveState,
        activityText,
        ...(lastActiveAt ? { lastActiveAt } : {}),
        ...(typicalReplySec != null ? { typicalReplySec } : {}),
        recipientRef: recipientRef(ws, p),
      };
    };
    const participants=owner?members.map(ownerView):direct?sharedMembers.map(p=>{
      if (p.id===me) return {...p,self:true};
      const address=direct.address(p.id), last=address?direct.prior(p.id):null;
      return address?{...p,address,
        ...(people.map.get(p.id)?.busy?{busy:true}:{}),
        ...(last?{recentUnconfirmed:last,attentionNote:"前件尚未签收，确有不同的新任务再明确提醒。"}:{})}:p;
    }):sharedMembers;
    if (action==="conversation") return roomConversation(input,{owner,members,hosts,messages:full,workspaceDir:ws,scopes});
    let shared;
    const sharedMessages=()=>shared??=full.map(m=>sharedMessage(m,people));
    const messages=owner?full:sharedMessages();
    const context=()=>buildRoomContext({title:g.title,workspaceDir:ws,messages:sharedMessages(),participants:sharedMembers,
      events:isVirtual?[]:g.events,state:isVirtual?null:g.kernel.getState(),global,customGroup:isCustom});
    for (const m of messages) {
      m.self=m.fromId===me;
      if (!m.targets.length) m.broadcast=false;
      for (const t of m.targets) {
        if (t.readConfirmed===undefined) t.readConfirmed=["已回复","已签收","已读","处理中","已完成"].includes(t.status);
      }
    }
    // Only originals actually returned by history are opened here. The context
    // digest is clipped, and posting a message does not open the backlog.
    const autoMarkRead = (targetMessages) => {
      if (!agent || trustedReadOnlyObserver || !me || !Array.isArray(targetMessages)) return;
      const selfPerson = people.map.get(me) || { hostId: actor, sid: sessionId, id: me };
      let markedAny = false;
      for (const m of targetMessages) {
        const t = m?.targets?.find(x => x.id === me);
        if (!t || t.readConfirmed) continue;
        const ts = now();
        try {
          g.timeline.append({
            kind: "sync",
            actor,
            topic: "project-room",
            summary: "已读",
            data: {
              protocol,
              messageId: m.id,
              participantId: me,
              ...(detached ? { detachedReceipt: true } : {}),
              receipt: { status: "已读", readConfirmed: true, at: ts, autoRead: true },
            },
          });
          if (m.kind === "join" && m.id===invite) markJoinedInRegistry(g, selfPerson);
          confirmLetter(ws, g.records, m.id, selfPerson, "打开群聊自动已读");
          t.status = "已读";
          t.readConfirmed = true;
          t.autoRead = true;
          t.at = ts;
          markedAny = true;
        } catch { /* keep read path fail-open */ }
      }
      if (markedAny) notifyRoom(ws, "auto_read");
    };
    if (action==="context") {
      return {ok:true,workspaceDir:ws,context:context()};
    }
    if (action==="history") {
      if (followUp) {
        const m=messages.find(row=>row.id===invite && row.kind==="join" && row.targets.some(t=>t.id===me));
        if (!m) return err("未查到本人的邀请原件，请核对邀请。",403);
        autoMarkRead([m]);
        return {ok:true,workspaceDir:ws,invitationOnly:true,participants:[],candidates:[],
          messages:[{...m,targets:m.targets.filter(t=>t.id===me)}],
          guide:"这里只展示给本人的邀请。入群后用 context 读接班资料，再用 history 查看原件。"};
      }
      if (bySenderRequest) {
        const request=hash([me,paired.deviceId||"",ws,input.sentRequestId]);
        const originals=g.records.filter(r=>r.request===request && r.message?.fromId===me && r.message.kind==="group");
        const m=originals.length===1 ? messages.find(row=>row.id===originals[0].message.id && row.fromId===me) : null;
        if (!m) return err("还未核对到这条已发记录，请稍后查看。",404);
        return {ok:true,workspaceDir:ws,title:g.title,sentRequestId:input.sentRequestId,participants:[],candidates:[],messages:[m]};
      }
      if (input.messageId !== undefined) {
        if (input.cursor !== undefined || !idOk(input.messageId))
          return err("查单条原件请只传本群消息号，不与翻页位置并用。",400);
        const m=messages.find(x=>x.id===input.messageId);
        if (!m) return err("本群没有这条消息，请核对群和消息号。",404);
        autoMarkRead([m]);
        if (detached) return {ok:true,workspaceDir:ws,title:g.title,participants:[],candidates:[],
          detached:true,messages:[{...m,targets:m.targets.filter(t=>t.id===me)}]};
        return {ok:true,workspaceDir:ws,title:g.title,...(isCustom?{isCustomGroup:true,kind:"custom"}:{}),participants,...(owner?{recipientRefsSupported:true}:{}),candidates:[],messages:[m]};
      }
      let end=messages.length;
      if (input.cursor) {
        end=messages.findIndex(m=>cursorFor(ws,m.id)===input.cursor);
        if (end<0) return err("消息位置已变化，请刷新本群。");
      }
      let start=end,size=0;
      while(start>0 && end-start<36) {
        const n=JSON.stringify(messages[start-1]).length;
        if (size+n>182000 && start<end) break;
        size+=n;start--;
      }
      const pageMsgs = messages.slice(start,end);
      autoMarkRead(pageMsgs);
      return {ok:true,workspaceDir:ws,title:g.title,...(isCustom?{isCustomGroup:true,kind:"custom"}:{}),participants,
        ...(owner?{recipientRefsSupported:true}:{}),
        ...(owner&&hosts.noCodex?{directoryNote:"本机未发现 Codex 入口，可向其他可用会话群发。"}:{}),
        ...(owner&&hosts.directoryWarning?{directoryComplete:false,directoryWarning:hosts.directoryWarning}:{}),
        candidates:owner?[...people.map.values()].filter(p=>!g.pending.has(p.id)&&!member(g,p)&&p.canSend).sort(byName).map(ownerView):[],
        pendingInvitations:owner?[...g.pending].map(([id,messageId])=>({...person(people.map.get(id)),messageId})):[],
        messages:pageMsgs,...(start>0?{nextCursor:cursorFor(ws,messages[start].id)}:{})};
    }
    if (!idOk(input.requestId)) return err("群内操作需有效的唯一请求号",400);
    const link=linked?validateRoomLink(input,messages,agent):{ok:true,fields:{}};
    if (!link.ok) return link;
    const request=hash([me,paired.deviceId||"",ws,input.requestId]), fingerprint=hash([action,input.text,input.summary,input.replyTo,
      input.messageId,input.participantId,input.targets,input.broadcast,...(pins?[{pins}]:[]),...(direct?.selections?[direct.selections]:[]),
      ...(linked?[link.fields]:[])]);
    const prior=g.records.find(x=>x.request===request);
    if (prior) {
      if (prior.fingerprint!==fingerprint) return err("同一请求号已用于其他内容，已阻止重复发送。");
      if (action==="ack") return {ok:true,replay:true,acknowledged:true,messageId:prior.messageId};
      const message=messages.find(m=>m.id===prior.message?.id);
      return {ok:true,replay:true,message,partial:!!message?.targets.some(t=>t.error)};
    }
    if (writing.has(request)) return err("正在投递原请求，请刷新群消息。");
    const append=data=>g.timeline.append({kind:"sync",actor:owner?"human":actor,topic:"project-room",
      summary:data.message?.text || data.receipt?.status || "群聊更新",data:{protocol,...data}});
    if (action==="ack") {
      const m=messages.find(x=>x.id===input.messageId), t=m?.targets.find(t=>t.id===me);
      if (agent && m?.kind==="group" && !m.targets.length)
        return err("这是普通群讨论，无需签收。需要回应时请用 reply 或 room_send 带 replyTo 回复原消息。",403);
      if (!agent || !t || !good(input.summary,600)) return err("请由被点名的原会话阅读并签收。",403);
      if (!t.readConfirmed || t.status==="已读") append({request,fingerprint,messageId:m.id,participantId:me,
        ...(detached?{detachedReceipt:true}:{}),
        receipt:{status:"已签收",readConfirmed:true,at:now(),ackSummary:input.summary}});
      if (m.kind==="join" && m.id===invite) markJoinedInRegistry(g, people.map.get(me) || {id:me,hostId:actor,sid:sessionId});
      confirmLetter(ws,g.records,m.id,people.map.get(me)||{hostId:actor,sid:sessionId,id:me},input.summary,true);
      notifyRoom(ws, "ack");
      return {ok:true,acknowledged:true,messageId:m.id};
    }
    const joining=action==="join";
    const broadcast=input.broadcast===true;
    const ids=joining?[input.participantId]:direct?.targetIds||input.targets||[];
    if (!Array.isArray(ids)||new Set(ids).size!==ids.length||ids.some(x=>!idOk(x))||ids.length>100) return err("请核对成员名单。",400);
    if (agent && (joining || broadcast || (ids.length && !direct?.selections) || input.targets!==undefined))
      return err("智能体不可代机主发起点名或拉人。",403);
    if (direct?.selections) {
      if (action!=="send" || (isVirtual && !custom) || input.participantId!==undefined)
        return err("只能在所在项目群或已加入的自建群直接点名。",403);
      try { direct.verify(); } catch(e) {return err(e.message || "请重新核对本项目和成员。");}
    }
    if (input.replyTo && !messages.some(m=>m.id===input.replyTo)) return err("请回复本群已有消息。");
    if (!joining && !good(input.text,6000)) return err("请输入 1 到 6000 字的群消息。",400);
    if (broadcast && joining) return err("邀请与群发请分别确认。",400);
    if (broadcast) {
      if (hosts.directoryWarning) return {...err(hosts.directoryWarning),reason:"directory_incomplete"};
      const activeNonMuted=members.filter(p=>!isMuted(g,p.id));
      const diffAll=audienceChange(ids,members);
      const diffNonMuted=activeNonMuted.length!==members.length ? audienceChange(ids,activeNonMuted) : diffAll;
      const allMutedEmpty=members.length>0 && activeNonMuted.length===0 && ids.length===0;
      if (diffAll && diffNonMuted && !allMutedEmpty) return diffAll;
    }
    const to=ids.map(id=>people.map.get(id));
    if (pins && (pins.length!==ids.length || to.some(p=>!p ||
        input.recipientRefs[p.id]!==recipientRef(ws,p) ||
        (joining ? member(g,p)||g.pending.has(p.id) : !member(g,p)))))
      return changedTarget();
    if (to.some(p=>!p||(!joining&&!member(g,p)))) return err("收件会话不在本群，未发出。");
    if (joining && g.pending.has(to[0].id)) return err("该邀请待核实，请先查看原件，不要重复投递。");
    if (joining && (!to[0].canSend||member(g,to[0]))) return err("该成员已经加入或暂无法联系。");
    if (!allowed(isVirtual?"":ws)) return err("自动执行已暂停或策略暂不允许发送。",403);
    if (joining && !allowed(isVirtual?to[0].nativeDir||to[0].workspaceDir||"":ws,to[0].hostId)) return err("当前策略不允许邀请该宿主。",403);
    const skippedMutedIds=broadcast ? members.filter(p=>isMuted(g,p.id)).map(p=>p.id) : [];
    const deliverTo=broadcast ? to.filter(p=>!isMuted(g,p.id)) : to;
    const needsHuman = input.needsHuman === true;
    const milestone = typeof input.milestone === "string" ? input.milestone.trim().slice(0, 80) : "";
    const id="room-"+randomUUID(), at=now();
    const message={id,at,from:owner?"机主":roomPerson(people.map.get(me)).name,fromId:me,kind:joining?"join":"group",
      title:joining?"邀请入群":needsHuman?(milestone||"待机主指示"):milestone?("里程碑 · "+milestone):broadcast?"全群消息":direct?.selections?"同伴点名":ids.length?"点名":"讨论",broadcast,
      text:joining?joinText(roomPerson(to[0]).name):input.text,
      ...(needsHuman?{needsHuman:true}:{}),...(milestone?{milestone}:{}),
      ...link.fields,...(input.replyTo?{replyTo:input.replyTo}:{}),targets:deliverTo.map(p=>receipt(agent?roomPerson(p):p,{status:"投递中"}))};
    const snapshot=deliverTo.length?context():"";
    writing.add(request);
    try {
      append({request,fingerprint,message,...(agent && !isVirtual ? {sender:{id:me,hostId:actor,sid:sessionId}} : {}),...(joining ? {
        members:to.map(({id,hostId,sid,workspaceDir})=>({id,hostId,sid,workspaceDir})),
      } : {})});
      notifyRoom(ws, joining ? "join" : needsHuman ? "needs_human" : "send");
      if (needsHuman && typeof emitEvent === "function") {
        try {
          emitEvent("room.needs_human", {
            workspaceDir: ws,
            messageId: id,
            from: message.from,
            milestone,
            summary: String(message.text || "").slice(0, 140),
            at,
          });
        } catch {}
      }
      if (agent && input.replyTo) {
        if (input.replyTo===invite) markJoinedInRegistry(g,people.map.get(me));
        confirmLetter(ws,g.records,input.replyTo,people.map.get(me),"原会话已在群内回复 "+id);
      }
      // Virtual rooms have no project to deliver under. A participant's
      // earliest project contribution is not necessarily their native cwd.
      const pending=deliverTo.map(p=>isVirtual && p.hostId==="antigravity" && p.nativeDir
        ? {...p,workspaceDir:p.nativeDir} : p);
      const worker=async()=>{
        while(pending.length) {
          const p=pending.shift();
          let r;
          try {
            r=await dispatchRoom(p,{message,snapshot,ws,request,global,isCustomGroup:isCustom,roomTitle:g.title},{allowed,getRelay,getCodex,scriptPath});
          } catch { r={status:"未确认",error:"暂未确认送达，不自动重发。"}; }
          const {deliveryProof,...delivery}=r;
          const reply=p.hostId==="dsh" && delivery.readConfirmed && delivery.reply ? {
            id:"room-reply-"+hash([ws,id,p.id,delivery.deliveryId]),at:delivery.at,kind:"group",title:"原会话回复",
            from:roomPerson(p).name,fromId:p.id,text:delivery.reply,replyTo:id,targets:[],broadcast:false,
          } : null;
          append({messageId:id,participantId:p.id,receipt:delivery,
            ...(global && !joining && delivery.deliveryId ? {recipientProof:recipientProof(request,message,p.id,delivery.deliveryId)}:{}),
            ...(deliveryProof?{deliveryProof}:{}),...(reply?{message:reply}:{})});
          if (joining && (delivery.readConfirmed || (delivery.deliveryId && !delivery.error && delivery.status!=="未确认"))) {
            markJoinedInRegistry(g, p);
          }
          // A fast recipient can read the room before the transport returns.
          if (deliveryProof) {
            const {records}=roomProjection(view(g.timeline),ws);
            const earlier=records.find(x=>(x.messageId===id&&x.participantId===p.id&&x.receipt?.readConfirmed) ||
              (x.message?.replyTo===id&&x.message?.fromId===p.id));
            if (earlier) {
              if (joining) markJoinedInRegistry(g, p);
              const earlierSummary = earlier.receipt?.ackSummary
                || (earlier.message?.id ? "原会话已在群内回复 " + earlier.message.id : "原会话已自动读过本条群消息");
              confirmLetter(ws,records,id,p,earlierSummary);
              Object.assign(delivery,{status:earlier.receipt ? (earlier.receipt.status || "已读") : "已回复",readConfirmed:true});
            }
          }
          Object.assign(message.targets.find(t=>t.id===p.id),delivery);
          notifyRoom(ws, "receipt");
        }
      };
      await Promise.all(Array.from({length:Math.min(3,deliverTo.length)},worker));
      return {ok:true,message:{...message,self:true,...(message.threadPlacement && {visibility:message.threadPlacement})},partial:message.targets.some(t=>t.error),
        ...(skippedMutedIds.length?{skippedMutedIds}:{})};
    } finally { writing.delete(request); }
  }
  return {run,receiver};
}
const cursorFor=(ws,id)=>hash([ws,id]).slice(0,28);
