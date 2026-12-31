import { clean, fingerprint, requireThat as check } from "./thought-store.mjs";
import { floorText, invitationRange } from "./thought-transcript.mjs";

// Direct insertion into an original session can carry just the message,
// without any delivery metadata. A title can be the first line of a private
// question. Do not include it in an ordinary notification or a return.
export function invitationMessage(postRef, summary) {
  if(!postRef)throw Error("没有可核对的帖号，未发出通知。");
  const address="外骨骼「一起想想」的「"+postRef+"」";
  return summary===undefined
    ? "邀请你参与讨论。请在当前会话按帖号打开"+address+"，看原题和逐轮问答。可以引用原话继续讨论、查证或跳过。本帖不会逐条通知。"
    : address+"有了结论。可在当前会话按帖号查看原帖。\n"+summary;
}

export const liveInvitePrefix="一起想想 · 「";
// Existing sessions receive one readable letter. Preserve the turn numbers
// for a later citation without repeating “private question” on every line.
function line(p) {
  const link=p.parentSeq && p.parentSeq!==p.seq-1?" 回应 #"+p.parentSeq:"";
  return "#"+p.seq+link+invitationRange(p)+" "+p.alias+"："+p.text+(p.detail?"\n"+p.detail:"");
}
export function discussionInvitation(topic,postRef,hostId) {
  const note=invitationMessage(postRef);
  const job=topic.job;
  if(job?.action!=="run" || job.inputSeqs || (topic.blind&&!topic.opened))return note;
  const posts=topic.posts.slice(1,job.cutoff);
  if(!topic.discussion&&!posts.some(p=>p.kind==="dialogue_answer"))return note;
  const where="外骨骼「一起想想」的「"+postRef+"」";
  const intro=topic.discussion?liveInvitePrefix+postRef+"」\n":"邀请你参与讨论。"+where+"，截至第 "+job.cutoff+" 楼。";
  // A title can itself be the opening line. Keep the fallback a single
  // address and pin its transcript to the same cutoff as the full letter.
  const args=JSON.stringify({postRef,throughSeq:job.cutoff,budgetChars:6000,limit:40});
  const overflow=intro+"原文较长。请用 transcript "+args+" 读到第 "+job.cutoff+" 楼。"+
    "如有 next，请把它原样传给 transcript 继续读，直到读完。"+
    (topic.discussion?"然后直接回答，答复会留在原帖。":"然后在原帖回答。");
  const limit=topic.discussion && hostId==="codex"?14000:4000;
  let body=intro+(topic.discussion?"直接回答就好，答复会留在原帖。":"以下是已分享的讨论原文，按原题继续讨论即可。")+
    "\n\n#1 "+(topic.discussion?topic.posts[0].alias:"原题")+"："+topic.question+
    (topic.redlines?"\n要求："+topic.redlines:"");
  if(body.length>limit)return overflow;
  for(const p of posts) {
    body+="\n\n"+(topic.discussion && ["dialogue_input","dialogue_answer","post"].includes(p.kind)?line(p):floorText(p));
    if(body.length>limit)return overflow;
  }
  return body;
}

// A delivery is a receipt for the *recipient*. Its key cannot be a normal
// action author ("human" or "host:session"), even if a caller deliberately
// uses the delivery number as their own requestId. Keep the index in the
// same transaction as the invitation or the return of the conclusion.
function address(key, deliveryId) {
  if (typeof key !== "string" || key.indexOf(":") < 1 || key.endsWith(":")) return;
  if (typeof deliveryId !== "string" || !deliveryId.trim() || deliveryId.includes("\0")) return;
  return { author: "thought-inbox-" + fingerprint(key), key: deliveryId };
}

export function deliveryReceipt(key, deliveryId, topicId) {
  const ref = address(key, deliveryId);
  if (ref && topicId) return { ...ref, digest: fingerprint([ref.author, ref.key, topicId]) };
}

// The service rechecks current membership before exposing even a title.
// An old invitation without an exact receipt never falls back to a name.
export function invitedTopicId(store, key, deliveryId) {
  const ref = address(key, deliveryId);
  if (ref) return store.receipt(ref.author, ref.key)?.topic;
}

// A notification can reach its recipient before the relay returns a receipt.
// The printed address works in that window. Neither lookup renders a title
// (which could itself be the private question) or advances the read position.
export async function locateInvitation(store, key, input, accessible) {
  const byPost=input.postRef!==undefined;
  check(key.includes(":")&&input.topicId===undefined&&byPost!==(input.deliveryId!==undefined),
    "请从原会话只传来信中的帖号或投递编号。","invalid_locator",403);
  const postRef=byPost?clean(input.postRef,"来信中的帖号",40):undefined;
  const id=byPost?store.postId(postRef):invitedTopicId(store,key,clean(input.deliveryId,"原投递编号",200));
  const row=id&&store.read(id);
  const topics=row&&await accessible(row,key)
    ? [{topicId:row.id,state:row.state,latestSeq:row.posts.length,updatedAt:row.updatedAt}] : [];
  return {ok:true,...(byPost?{byPost:true,postRef}:{byDelivery:true}),topics};
}
