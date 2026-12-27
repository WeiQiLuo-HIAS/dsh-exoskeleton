/** Resolve exactly one room member after an explicit owner tap. This operation does not read a conversation. */
import { isAbsolute } from "node:path";
import { sameWorkspace } from "../core/shared-text-ws.mjs";
import { keyOf, validRoomAddress, letterReceipt } from "./project-room-feed.mjs";
import { inProject } from "./project-room-records.mjs";
import { sameProject } from "./mobile-session-target.mjs";

const failure = (reason, error, status=409) => ({ok:false,status,reason,error});
const names = { codex:"Codex", antigravity:"反重力", dsh:"DSH" };
const allowed = new Set(["action","workspaceDir","participantId","messageId"]);
const customGroupId = value => typeof value === "string" && /^group-[a-z0-9]{4,32}$/.test(value);
const directory = value => typeof value === "string" && value.trim()===value && value.length<=400 &&
  isAbsolute(value) && !/[\u0000-\u001f]/.test(value) && !value.split(/[\\/]/).includes("..");
const unavailable = () => failure("member_unavailable","暂时无法核对这位成员的原会话，请刷新成员列表。");
const conflicting = () => failure("member_ambiguous","这位成员有多条不同的来源，请从对应软件的会话列表核对。");

// A recipient label alone can be created by a sender. A project fallback
// needs a contribution or signature made by the actual AG conversation.
function projectSources(p,scopes) {
  const dirs=[];
  for (const [ws,g] of scopes || []) {
    if (ws==="@all" || !directory(ws) || dirs.some(dir=>sameProject(dir,ws))) continue;
    const participated=g.participantEvents.some(e=>inProject(ws,e) && e.actor===p.hostId &&
      e.data?.protocol==="exo.project-team.v1" && e.data.participantSessionId===p.sid && e.data.team?.action);
    const letter=g.letters.some(d=>inProject(ws,d) && d.fromHost!=="project-room" &&
      ((d.fromHost===p.hostId && d.fromSessionId===p.sid && d.replyTo) ||
       (d.targetHostId===p.hostId && d.targetSessionId===p.sid && letterReceipt(d).readConfirmed)));
    const spoke=g.records.some(d=>(d.message?.kind==="group" && d.message.fromId===p.id) ||
      (d.receipt?.readConfirmed && d.participantId===p.id));
    if (participated || letter || spoke) dirs.push(ws);
  }
  return dirs;
}

export function roomConversation(input, {owner, members, hosts, messages, workspaceDir,scopes}) {
  if (!owner) return failure("owner_required","只有机主可以打开成员私聊。",403);
  const validInputWs = input?.workspaceDir === "@all" || customGroupId(input?.workspaceDir) || directory(input?.workspaceDir);
  if (input?.action!=="conversation" || Object.keys(input).some(k=>!allowed.has(k)) ||
      !validInputWs || !sameWorkspace(workspaceDir, input.workspaceDir) || !/^p-[a-f0-9]{22}$/.test(input.participantId) ||
      typeof input.participantId!=="string" || (Object.hasOwn(input,"messageId") &&
        (typeof input.messageId!=="string" || !/^[\w.:-]{1,120}$/.test(input.messageId))))
    return failure("invalid_member","请点选本群的一位成员。",400);
  const {participantId,messageId}=input;
  const matched=members.filter(m=>m.id===participantId);
  if (matched.length!==1) return unavailable();
  const p=matched[0], sid=p.sid, hostId=p.hostId;
  if (!validRoomAddress(hostId,sid) || keyOf(hostId,sid)!==participantId) return unavailable();
  if (messageId) {
    const rows=messages.filter(m=>m.id===messageId);
    if (rows.length!==1 || (rows[0].fromId!==participantId && !rows[0].targets.some(t=>t.id===participantId)))
      return failure("member_mismatch","该消息没有这位发件人或收件人，请重新选择。");
  }

  const refs=hosts.filter(s=>s?.hostId===hostId && (s.id===sid || s.sessionId===sid || s.conversationId===sid));
  const dirs=[];
  for (const s of refs) {
    if (s.source==="host_state" || s.reportedSource==="host_state" || s.archived===true ||
        [s.status,s.runState].some(v=>/^(?:RUN_STATE_)?ARCHIVED$/i.test(v||""))) return unavailable();
    if ((s.reportedHost!=null && s.reportedHost!==hostId) ||
        [s.id,s.sourceId,s.sessionId,s.conversationId].some(value=>value!=null && value!==sid) ||
        (s.workspaceDir && !directory(s.workspaceDir)) ||
        [s.cwd,s.sourceDirectory].some(d=>d!=null && (!directory(d) || !sameProject(s.workspaceDir,d)))) return conflicting();
    if (s.workspaceDir && !dirs.some(d=>sameProject(d,s.workspaceDir))) dirs.push(s.workspaceDir);
  }
  if (dirs.length>1) return conflicting();
  let dir=dirs[0], source="session";
  // The AG project receiver can still identify a session between native presence signals.
  // Only use this fallback for an actual, unique project association, never a label.
  if (!dir && hostId==="antigravity") {
    const projectDirs=projectSources(p,scopes);
    if (projectDirs.length>1) return conflicting();
    dir=projectDirs[0];
    source="project";
  }
  if (!dir) return unavailable();
  return {ok:true,workspaceDir,participantId,...(messageId?{messageId}:{}),
    ...(source==="project"?{notice:"仅由该原会话的项目记录定位，当前在线和收件能力尚未确认。"}:{}),
    source,otherWorkspace:workspaceDir!=="@all" && !customGroupId(workspaceDir) && !sameProject(dir,workspaceDir),
    conversation:{ hostId,sessionId:sid,workspaceDir:dir,
      title:(String(p.title||"").replace(/[\r\n\t]/g," ").trim() || names[hostId]+" · "+sid.slice(0,8)).slice(0,120) }};
}
