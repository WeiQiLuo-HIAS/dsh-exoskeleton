// A discussion can start in an existing conversation. The native addresses
// and message identities stay on its private link, never on a public floor.
import { isAbsolute } from "node:path";
import { clean, fingerprint, uid, requireThat as check } from "./thought-store.mjs";
import { aliasFor, append, owner, presenter, seatName, sealedRound, stopFollowing } from "./thought-topic.mjs";
import { readDialogue, readDiscussion, readInvitedReply } from "./thought-dialogue-source.mjs";
import { hostName, keyOf } from "./project-room-feed.mjs";

const address = s => s.hostId + ":" + s.sessionId;
const supportedHosts = ["codex","antigravity","dsh"];
const linked = (t, source) => t.dialogues?.find(d => address(d.source) === address(source));
const changed = "问答或本帖参与者有变化，请重新查看要分享的原话。";
const active = t => t && !sealedRound(t) && !["paused","stopped","concluded"].includes(t.state);
export const dialogueWrite = action => action === "dialogue_share" || action === "dialogue_stop" || action === "stop_sharing";

function selection(raw) {
  const hostId = clean(raw?.hostId, "会话来源", 80);
  const sessionId = clean(raw?.sessionId, "原会话", 180);
  const workspaceDir = raw.workspaceDir ? clean(raw.workspaceDir, "原会话所在目录", 2048) : "";
  check(supportedHosts.includes(hostId) && (!workspaceDir || isAbsolute(workspaceDir)),
    "请选择能读取完整原话的本机会话。", "dialogue_unavailable");
  return { hostId, sessionId, workspaceDir, label: raw.label ? clean(raw.label,"会话名称",300) : hostId };
}
function requireOwner(t, key, reader) {
  check(key === owner, "请由本人在帖子里选择要分享的私聊。", "owner_only",403);
  check(!sealedRound(t), "等独立首答公开后再带入私聊。", "blind_pending",409);
  check(reader, "当前还不能读原会话。", "dialogue_unavailable",503);
}
export function sharingLinks(store,key,source) {
  check(key===owner,"请从私聊窗口查看正在共享的对话。","owner_only",403);
  const {hostId,sessionId}=selection(source);
  return {ok:true,links:store.sharing(hostId,sessionId)};
}
function audience(t) {
  const names = t.seats.map(s => t.anonymous ? s.alias : s.label);
  if (t.creator !== owner && !presenter(t,t.creator)) names.unshift("本帖发起人");
  return names;
}
function previewRef(t, source, latest) {
  const d = linked(t,source);
  return fingerprint([t.id, t.seats.map(s=>s.id), t.anonymous, t.revealed, source, latest,
    d?.generation, !!d?.following]);
}
function present(turn, known) {
  return {id:turn.id, inputs:turn.inputs.map(({text})=>({text})), answer:{text:turn.answer.text},
    ...(known.has(turn.id) ? {shared:true} : {})};
}
function appendTurns(t, d, turns) {
  const known = new Set(d.recorded);
  let seq;
  for (const turn of turns) {
    if (known.has(turn.id)) continue;
    d.lastQuestionSeq=t.posts.length+1;
    let parentSeq;
    for (const input of turn.inputs) {
      const p = append(t, {kind:"dialogue_input", text:input.text, alias:d.asker, anonymous:t.anonymous,
        ...(parentSeq ? {parentSeq} : {})});
      parentSeq = p.seq;
      seq ??= p.seq;
    }
    append(t, {kind:"dialogue_answer", text:turn.answer.text, alias:d.speaker, anonymous:t.anonymous, parentSeq});
    d.recorded.push(turn.id);
    known.add(turn.id);
  }
  return seq;
}
function createSource(t, source) {
  const id = uid(), key = address(source);
  // A non-member's private session title need not travel with their answer.
  const name=hostName(source.hostId);
  const used=new Set([...(t.dialogues||[]).map(d=>d.speaker),...t.seats.map(s=>s.label)]);
  let speaker=t.anonymous?aliasFor(t,key):presenter(t,key)?.label;
  if(!speaker) {
    speaker=name;
    for(let i=2;used.has(speaker);i++)speaker=name+" ("+i+")";
  }
  const d = {id, source, speaker, asker:t.anonymous ? aliasFor(t,owner) : "机主", recorded:[]};
  (t.dialogues ??= []).push(d);
  return d;
}

// A person can start at any visible line. A participating assistant already
// knows which conversation it is in and only needs a few words of the opener.
export async function conversation(input, key, reader) {
  const preview = input.action === "conversation";
  if (key !== owner) check(!preview && !input.source, "请从你正在参与的对话发起。", "own_session", 403);
  const split = key.indexOf(":");
  const source = selection(key === owner ? input.source :
    {hostId:key.slice(0,split),sessionId:key.slice(split+1)});
  const {lines,incomplete} = await readDiscussion({...source, from:input.from, messageId:input.messageId}, reader);
  if (preview) return {ok:true, lines, incomplete, participantId:keyOf(source.hostId,source.sessionId)};
  check(lines.length, "这条对话里还没有可讨论的原话。", "empty_conversation");
  const first = lines[0];
  const useOriginal = !input.question || input.question.trim() === first.text.trim();
  return {source, lines, useOriginal, incomplete,
    question:useOriginal ? first.text : input.question};
}

function appendLines(t,d,lines) {
  const parents=new Map(d.cursor?[[d.cursor,d.lastSeq]]:[]);
  // A correction can arrive after the preceding answer was saved. Its
  // parent is still the original question, never the most recent post.
  if(d.lastQuestionId)parents.set(d.lastQuestionId,d.lastQuestionSeq);
  for(const line of lines) {
    const parentSeq=parents.get(line.parentId);
    const p=append(t,{kind:line.user?"dialogue_input":"dialogue_answer", text:line.text,
      alias:line.user ? d.asker : d.speaker, anonymous:t.anonymous, ...(parentSeq?{parentSeq}:{})});
    parents.set(line.id,p.seq);
    if(line.user){d.lastQuestionId=line.id;d.lastQuestionSeq=p.seq;}
    else d.answerCount++;
    d.cursor=line.id;
    d.lastSeq=p.seq;
  }
}

// Write the source before the first invitation takes its snapshot. If the
// opening question is itself the first user message it occupies just floor 1.
export function startDiscussion(t,{source,lines,useOriginal,incomplete}) {
  const d=createSource(t,source);
  t.discussion=true;
  d.live=true;
  // Keep the original extent for an idempotent receipt, even after new
  // answers arrive or more participants join. Text stays in the posts.
  t.opening={first:useOriginal?1:2,count:lines.length,seats:t.seats.length,incomplete:!!incomplete};
  d.answerCount=0;
  d.following=true;
  if(incomplete)d.gap="原会话有部分内容未读到，已保留读到的原话。";
  d.generation=uid();
  if(useOriginal) {
    const first=lines[0];
    t.posts[0].alias=d.asker;
    t.posts[0].text=t.question=first.text;
    d.cursor=first.id;
    d.lastQuestionId=first.id;
    d.lastQuestionSeq=d.lastSeq=1;
  }
  appendLines(t,d,useOriginal?lines.slice(1):lines);
}

// Re-read the selected native rows. Neither the browser nor an agent supplies
// transcripts. A late answer must never silently expand a user's selection.
export async function planDialogue(t,key,input,reader) {
  if (input.action === "dialogue_stop" || input.action === "stop_sharing") {
    const own=input.action==="stop_sharing";
    if(own) check(key!==owner && t.discussion && t.creator===key,
      "请从发起这场讨论的原会话停止共享。","not_manager",403);
    else check(key===owner,"请由本人在帖子里停止共享。","owner_only",403);
    const id=own?t.dialogues?.find(d=>d.live&&address(d.source)===key)?.id
      :clean(input.sourceId,"正在跟进的会话",120);
    return row => {
      const d = row.dialogues?.find(d=>d.id===id);
      check(d, "本帖没有这条会话。", "dialogue_not_found",404);
      stopFollowing(row,id);
    };
  }
  requireOwner(t,key,reader);
  const source = selection(input.source);
  check(!linked(t,source)?.live,"这段原话已在本帖，直接接着聊即可。","already_linked",409);
  if (input.action === "dialogue_preview") {
    const page = await readDialogue({...source, beforeId:input.beforeId}, reader);
    const d = linked(t,source), known = new Set(d?.recorded);
    return {ok:true,topicId:t.id,anonymous:t.anonymous,audience:audience(t),sourceId:d?.id,
      following:!!d?.following,canFollow:active(t) && !d?.following && !input.beforeId && !!page.turns.length && !page.incomplete,
      previewRef:previewRef(t,source,page.turns.at(-1)?.id), turns:page.turns.map(p=>present(p,known)),
      ...(page.incomplete ? {incomplete:true} : {}), nextBeforeId:page.nextBeforeId};
  }
  const list = input.turnIds ?? [], follow = input.follow === true;
  check(Array.isArray(list) && list.every(id=>typeof id==="string" && id) && (list.length || follow),
    "请选择完整问答，或从现在起跟进这条会话。");
  const ids = new Set(list);
  // UI sends selected ids oldest first. Results are always taken in source order.
  const page = await readDialogue({...source, ...(list.length ? {throughId:list[0]} : {limit:1})}, reader);
  const latest = page.turns.at(-1)?.id;
  const chosen = page.turns.filter(p=>ids.has(p.id));
  check(latest && chosen.length===ids.size && (!follow || !page.incomplete),changed,"dialogue_changed",409);
  return row => {
    requireOwner(row,key,reader);
    check(input.previewRef === previewRef(row,source,latest), changed, "dialogue_changed",409);
    const d = linked(row,source) || createSource(row,source);
    const seq = appendTurns(row,d,chosen);
    if (follow && !d.following) {
      check(active(row), "请先恢复讨论，或先补充一轮新问答。","dialogue_closed",409);
      d.cursor = latest;
      d.generation = uid();
      d.following = true;
    }
    return seq;
  };
}

export function dialogueControls(t) {
  return {supportedHosts:[...supportedHosts],sources:(t.dialogues||[]).map(d=>({id:d.id,label:t.anonymous||d.source.label===d.source.hostId||d.source.label===d.speaker?d.speaker:d.speaker+" · "+d.source.label,following:!!d.following,
    ...(d.live?{live:true,hostId:d.source.hostId,sessionId:d.source.sessionId,
      ...(!t.anonymous&&!d.following&&d.source.workspaceDir?{workspaceDir:d.source.workspaceDir}:{})}:{}),
    count:d.answerCount??d.recorded.length, lastQuestionSeq:d.lastQuestionSeq, ...((d.notice||d.gap) ? {notice:d.notice||d.gap} : {})}))};
}

// Use existing session signals and reads. There is no timer, summarizer, or
// model call here. Unopened threads catch up on the first read after restart.
export function createDialogueSync({store, reader, notify, closed, currentMember}) {
  const pending = new Map(), watching = new Map(), lastMessage = new Map();
  // A named colleague's ordinary final answer belongs to exactly one invitation.
  // Their conversation never becomes a second ongoing source of private text.
  function links(t) {
    if(!t?.discussion)return t?.dialogues||[];
    return [...t.dialogues,...t.seats.filter(s=>s.key).map(s=>({
      id:s.id,source:{hostId:s.host,sessionId:s.sessionId},following:!!s.answerFor,
      generation:s.id+":"+s.answerFor?.hash,answerFor:s.answerFor
    }))];
  }
  function watch(t) {
    if (!reader || !t?.dialogues || closed()) return;
    for (const d of links(t)) {
      const key = address(d.source);
      if (!d.following || !active(t)) {
        const posts = watching.get(key);
        posts?.delete(t.id);
        if (posts && !posts.size) { watching.delete(key); lastMessage.delete(key); }
      } else {
        if (!watching.has(key)) watching.set(key,new Set());
        watching.get(key).add(t.id);
      }
    }
  }
  async function collectAnswer(id,link) {
    const topic=store.read(id),seat=topic?.seats.find(s=>s.id===link.id);
    if(!active(topic)||!seat?.answerFor||!await currentMember(topic,topic.creator,seat))return;
    const reply=await readInvitedReply({...link.source,invitationHash:link.answerFor.hash},reader).catch(()=>null);
    if(!reply||closed())return;
    const result=store.transact(id,t=>{
      const s=t.seats.find(s=>s.id===link.id);
      if(!active(t)||s?.state!=="invited"||s.answerFor?.hash!==link.answerFor.hash)
        return {topic:t,unchanged:true};
      append(t,{kind:"post",alias:seatName(t,s),text:reply.text,anonymous:t.anonymous,
        baseCutoffSeq:s.answerFor.cutoff,invitationThroughSeq:s.answerFor.cutoff});
      s.state="answered";delete s.answerFor;
      return {topic:t};
    });
    if(!result.unchanged){watch(result.topic);notify(id);}
  }
  async function collect(id, link) {
    if(link.answerFor)return collectAnswer(id,link);
    let page, notice;
    try {
      page = link.live ? await readDiscussion({...link.source,after:link.cursor},reader)
        : await readDialogue({...link.source,afterId:link.cursor},reader);
    }
    catch (error) {
      notice = error.errorCode==="dialogue_source_changed" || error.errorCode==="dialogue_incomplete"
        ? "上次原话与现在的记录无法连续核对，未自动补入。请停止跟进后重新选择。"
        : "暂时读不到新答复。下次打开帖子时会再核对。";
    }
    if (closed() || (!(page?.lines || page?.turns)?.length && notice===link.notice && (!page?.incomplete||link.gap))) return;
    const change = store.transact(id,t=>{
      const d = t?.dialogues?.find(s=>s.id===link.id);
      if (!active(t) || !d?.following || d.generation!==link.generation || d.cursor!==link.cursor)
        return {topic:t,unchanged:true};
      d.notice = notice;
      if(page?.incomplete)d.gap="原会话有部分内容未读到，已保留读到的原话。";
      if (page?.lines?.length) appendLines(t,d,page.lines);
      if (page?.turns?.length) {
        appendTurns(t,d,page.turns);
        d.cursor = page.turns.at(-1).id;
      }
      return {topic:t,touch:!notice};
    });
    if (!change.unchanged) notify(id);
  }
  function sync(id,link,signal) {
    const key=link.generation, prior=pending.get(key);
    if(prior) {
      // Readers can share the current result. A signal may describe a new
      // answer that arrived *after* that read took its snapshot.
      if(signal)prior.again=true;
      return prior.done;
    }
    const job={};
    pending.set(key,job);
    job.done=(async()=>{
      try {
        while(link&&!closed()) {
          job.again=false;
          await collect(id,link);
          if(!job.again||closed())break;
          const current=store.read(id);
          link=active(current)&&links(current).find(d=>d.following&&d.generation===key);
        }
      }finally {pending.delete(key);}
    })();
    return job.done;
  }
  async function refresh(t,signalKey) {
    watch(t);
    if (!reader || !active(t) || closed()) return t;
    const sources=links(t).filter(s=>s.following&&(!signalKey||address(s.source)===signalKey));
    if(!sources.length)return t;
    await Promise.all(sources.map(link=>sync(t.id,link,signalKey)));
    check(!closed(),"议题服务已关闭。");
    return store.read(t.id);
  }
  function sessionChanged(hostId,sessionId,messageId) {
    const key = hostId+":"+sessionId, ids = watching.get(key);
    if (!ids || closed()) return;
    if (messageId && lastMessage.get(key)===messageId) return;
    if (messageId) lastMessage.set(key,messageId);
    for (const id of ids) {
      // Session pushes are hints only. A failed read leaves the cursor intact.
      Promise.resolve().then(()=>!closed() && refresh(store.read(id),key)).catch(()=>{});
    }
  }
  return {refresh,watch,sessionChanged};
}
