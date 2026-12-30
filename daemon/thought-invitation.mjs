import { clean, fingerprint, requireThat as check } from "./thought-store.mjs";

// Direct insertion into an original session can carry just the message,
// without any delivery metadata. A title can be the first line of a private
// question. Only a deliberately returned summary belongs in the envelope.
export function invitationMessage(postRef, summary) {
  if(!postRef)throw Error("没有可核对的帖号，未发出通知。");
  const address="外骨骼「一起想想」的「"+postRef+"」";
  return summary===undefined
    ? "邀请你参与讨论。请在当前会话按帖号打开"+address+"，可以发言、查证或跳过。本帖不会逐条通知。"
    : address+"有了结论。可在当前会话按帖号查看原帖。\n"+summary;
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
