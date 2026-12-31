// A participant can address peers in their own project through project-team.
// Only the in-process adapter may attach this symbol. Neither JSON nor a mobile
// payload can supply an authenticated project participant or a callback.
import { check, only, digest } from "./common.mjs";
import { priorContacts, roomMessageId } from "./room-attention.mjs";

const capability=Symbol("project-participant-address");
const valid=p=>typeof p?.id==="string" && /^p-[a-f0-9]{22}$/.test(p.id);
export function recipientRows(notify) {
  only(notify,["mode","recipients"]);
  const rows=notify.recipients;
  check(notify.mode==="insert" && Array.isArray(rows) && rows.length>=1 && rows.length<=4 &&
    Object.keys(notify).every(k=>["mode","recipients"].includes(k)),
    "请用 to 指定一至四位本群同伴。旧 notify 需 mode=insert 和 recipients。");
  const selections=Array.from(rows,item=>{
    const row=typeof item==="string"?{id:item}:item;
    only(row,["id","ref","confirmAfter"]);
    check(valid(row) && Object.keys(row).every(k=>["id","ref","confirmAfter"].includes(k)),
      "notify.recipients 需本群成员编号或原 address。按名字点名请用 to。");
    const {id,ref,confirmAfter}=row;
    if (Object.hasOwn(row,"ref")) check(typeof ref==="string" && /^[a-f0-9]{32}$/.test(ref),
      "成员地址无效，请重新核对原 address。");
    if (Object.hasOwn(row,"confirmAfter")) check(roomMessageId(confirmAfter),"请核对上一条点名原件号。");
    return {id,...(ref?{ref}:{}),...(confirmAfter?{confirmAfter}:{})};
  });
  check(new Set(selections.map(p=>p.id)).size===selections.length,"同一成员只能点名一次。");
  return selections;
}
export function forParticipant(api,action,global,notify) {
  const sending=notify!==undefined;
  if(sending) check(action==="room_send" && !global && api.ws!=="@all","只可点名当前项目群或自建群内的同伴。");
  if(global || (action!=="room_history" && !sending))return {};
  return { [capability]:{
    actor:api.actor,sessionId:api.sessionId,ws:api.ws,directionRef:api.directionRef,
    selections:sending?recipientRows(notify):null,
    previous:()=>priorContacts(api),
    assertCurrent:()=>api.assertCurrent(),
  }};
}
export function addressing(input,me,members,enabled) {
  const auth=input[capability];
  if(!auth || input.workspaceDir==="@all" || input.workspaceDir!==auth.ws ||
      input.actor!==auth.actor || input.sessionId!==auth.sessionId) return null;
  const ids=new Map();
  if(enabled)for(const p of members){
    if (p.id===me || !valid(p) || !p.canSend)continue;
    // Bind only to the selected peers, so unrelated arrivals do not invalidate
    // a draft. Never include the host's native path or private title in a hint.
    const ref=digest(JSON.stringify(["project-room-v1",auth.ws,auth.directionRef,me,p.id,
      p.hostId,p.sid,p.nativeDir||"",p.workspaceDir||""])).slice(0,32);
    ids.set(p.id,{id:p.id,ref});
  }
  const selections=auth.selections;
  let previous;
  const prior=id=>(previous??=auth.previous()).get(id);
  return {
    address:id=>ids.get(id), selections, targetIds:selections?.map(row=>row.id),
    prior,
    verify(){
      // A bare member ID still needs a live match in this room. A supplied
      // address pins the original binding and must never fall back to ID only.
      check(enabled && selections && selections.every(({id,ref})=>ids.has(id) && (!ref || ids.get(id).ref===ref)),
        "成员、项目或方向已变化，未发出。请重新查本群并明确点名。");
      auth.assertCurrent();
    },
  };
}
