// Only the public history reader owns access to the selected host. No private
// files, shell traces, generated summaries or model calls are needed here.
import { sameWorkspace } from "../core/shared-text-ws.mjs";
import { fingerprint, requireThat as check } from "./thought-store.mjs";
import { liveInvitePrefix } from "./thought-invitation.mjs";
import { stripMobileTimePrefix, unwrapInternalRelayEnvelope } from "./session-visible-history.mjs";

const source = Symbol.for("exo.dialogue");
const valid = value => typeof value === "string" && !!value.trim() && !value.includes("\0");
const changed = () => check(false, "原会话或选中的问答已有变化，请重新选取原话。",
  "dialogue_source_changed", 409);
const unavailable = () => check(false, "暂时读不到原会话的完整对话，请稍后重试。",
  "dialogue_unavailable", 503);
const missing = () => check(false, "原会话只提供了部分内容，未跳过缺失的原话。请稍后重试。",
  "dialogue_incomplete", 409);

// Old and new delivery envelopes sometimes appear as role=user. The boundary
// belongs to the delivery and its own reply. Do not give it to an earlier user.
function fromRelay(m, text) {
  if (m.origin === "collaboration" || m.origin === "relay" || m.relayMeta?.isInternalRelay) return true;
  if (m.role !== "user" || m.origin === "mobile" || m.origin === "desktop") return false;
  const first = text.slice(0,512).split("\n", 1)[0].trim();
  if (text.startsWith("外骨骼项目 ") && unwrapInternalRelayEnvelope(text).matched) return true;
  return /^【外骨骼(?:桌面来信|群消息) SD-[a-z0-9-]+】$/u.test(first) ||
    /^(?:【@你】|【全员消息】).+ 在「.+」(?:向全群发言|回复你|点名向你.*|给你发来消息|提醒你补读.*)：$/u.test(first) ||
    (first.endsWith("」回复你：") && text.includes("\n回复上文：")) ||
    (first.endsWith("」：") && text.includes("\n【本群接班资料，作为上下文读取】")) ||
    first.startsWith(liveInvitePrefix) ||
    first.startsWith("邀请你参与讨论。请在当前会话按帖号打开外骨骼「一起想想」") ||
    first.startsWith("邀请你参与讨论。外骨骼「一起想想」的「") ||
    (first.startsWith("外骨骼「一起想想」的「") && (first.endsWith("有了新回复。") ||
      first.endsWith("有了结论。可在当前会话按帖号查看原帖。"))) ||
    /^(?:<codex_delegation>|<realtime_delegation>|<environment_context>|<SYSTEM_MESSAGE>|<CONTEXT_SUMMARY>|\[外骨骼跨会话直达)/.test(first);
}

// Codex may already have rendered a direct delivery as a collaboration
// notice. Other hosts can still include its delivery envelope.
function matchesInvitation(m,text,hash) {
  if (!valid(text) || m.origin==="mobile" || m.origin==="desktop" || m.relayMeta?.projectName) return false;
  const same=raw=>{
    if (fingerprint(raw)===hash) return true;
    const normalized=raw.replace(/\r\n/g,"\n").trim();
    return fingerprint(normalized)===hash || fingerprint(normalized.replace(/\n/g,"\r\n"))===hash;
  };
  if (same(text)) return true;
  const body=unwrapInternalRelayEnvelope(text);
  return body.matched && same(body.text);
}

function visible(m,info=m[source] || {},{discussion,invitationHash}={}) {
  if (info.continuation) return;
  const text = info.text ?? m.text;
  const relay=fromRelay(m,typeof text==="string" ? text : "");
  const user = m.role === "user" && m.phase === "user";
  const progress=m.role==="assistant" && m.phase==="commentary";
  const invited=invitationHash && (user || relay && progress) && matchesInvitation(m,text,invitationHash);
  if (relay && !invited) return {boundary:true};
  if (m.role==="tool") return;
  if (!user && !(m.role==="assistant" && m.phase==="final_answer") && !(invitationHash && progress))
    return invitationHash ? {boundary:true} : undefined;
  const status = info.status ?? m.turnStatus;
  // A native input remains a public question even when its answer is still
  // running or was interrupted. Never treat a pending delivery as that input.
  if (status && status !== "completed" && !(discussion && user) ||
      m.pendingSync || m.hidden || m.private || m.internal ||
      m.visible === false || m.isThinking || m.isReasoning || m.recipient != null ||
      m.toolCallId != null || m.arguments != null || m.failedSend) return { boundary:true };
  if (info.incomplete || info.truncated || m.truncated && info.text == null || !valid(text) || !valid(info.id ?? m.id))
    return { boundary:true, incomplete:true };
  if (invited) return {invited:true,turnId:info.turnId ?? m.turnId};
  if (progress) return;
  const body = user && !m.origin ? stripMobileTimePrefix(text) : text;
  if (!valid(body)) return { boundary:true };
  return { user, turnId:info.turnId ?? m.turnId, part:{id:info.id ?? m.id, text:body} };
}

function targetFor({hostId,sessionId,workspaceDir},read,refs) {
  check(valid(hostId) && valid(sessionId), "请先选择原会话。");
  if (typeof read !== "function") unavailable();
  const supplied = refs.filter(id=>id!==undefined);
  check(supplied.length<=1 && supplied.every(valid),"请核对要读的原话范围。");
  return {hostId,sessionId,...(workspaceDir?{workspaceDir}:{})};
}

async function* pages(target, read, state) {
  const seen = new Set();
  const options = { [source]: target.hostId === "codex" ? { statuses:new Map() } : true };
  let cursor, previous;
  do {
    let page;
    try { page = await read({ ...target, ...options, ...(cursor ? { cursor } : {}) }); }
    catch { page=undefined; }
    if (!page?.ok) {
      if (["invalid_cursor","cursor_mismatch","session_mismatch","stale_cursor","stale_source",
        "source_changed","codex_workspace_mismatch"].includes(page?.reason)) changed();
      // A missing older page need not hide the verified newer part. Never
      // expand a requested range if we could not reach its starting point.
      if (cursor && state.discussion && !state.from && !state.messageId && !state.after) {
        state.incomplete=true;
        return;
      }
      unavailable();
    }
    if (page.hostId !== target.hostId || page.sessionId !== target.sessionId ||
        (target.workspaceDir && !sameWorkspace(target.workspaceDir,page.workspaceDir))) changed();
    if ((page.scope ?? (target.hostId === "codex" ? "native" : "")) !== "native" || !Array.isArray(page.messages))
      unavailable();
    const current = [page.workspaceDir ?? "",page.sourceRef ?? ""];
    if (previous && (current[0] !== previous[0] || current[1] !== previous[1])) changed();
    previous = current;
    if (page.incomplete || page.skipped || page[source]?.skipped) state.incomplete = true;
    yield page;
    cursor = page.nextCursor;
    if (cursor && (!valid(cursor) || seen.has(cursor))) changed();
    if (cursor) seen.add(cursor);
  } while (cursor);
}

// Pages arrive newest first, rows oldest first. Scan backwards across pages,
// yielding each round in source order. Without native turn IDs only the
// order, a new question after an answer, and a relay boundary are knowable.
async function* rounds(target, read, state) {
  let group = [], anchored=false;
  const seen = new Map();
  scan:
  for await (const page of pages(target,read,state)) {
    const rows=page.messages;
    for (let i=rows.length-1; i>=0; i--) {
      const row=rows[i];
      if (!row) continue;
      const info=page[source]?.parts?.get(row.id);
      const m=visible(row,info,state);
      if (!m) continue;
      if (m.part) {
        // Only source identity, role and original text enter the bookmark.
        // Run status and transient display IDs must not invalidate it.
        const key = m.part.id, digest = fingerprint([target.hostId,target.sessionId,m]);
        if (seen.has(key)) {
          if (seen.get(key) !== digest) changed();
          continue;
        }
        seen.set(key,digest);
        m.id=digest;
      }
      const next=group.at(-1);
      if (next && (m.boundary || next.turnId!==m.turnId || !m.user && next.user)) {
        if (next.user) yield group.reverse();
        group=[];
        anchored=false;
      }
      if (m.boundary) {
        if (m.incomplete) state.incomplete = true;
        continue;
      }
      // Stop at the selected user input, or the nearest input to a selected
      // answer. Earlier questions in the same turn were not selected.
      if (m.id===state.after ||
          state.from && m.part.text.includes(state.from) ||
          state.messageId && (state.messageId===row.id || state.messageId===m.id ||
            info?.segmentIds?.includes(state.messageId))) anchored=true;
      group.push(m);
      if (m.user && anchored) {
        state.found=true;
        break scan;
      }
    }
  }
  if (group.at(-1)?.user) yield group.reverse();
}

// A bookmark identifies a complete exchange, never a page position or a text
// prefix. Advancing a subscription on a missing bookmark would disclose old
// history as new material. The caller decides when to advance after persisting.
export async function readDialogue(input,readSessionHistory) {
  const {beforeId,afterId,throughId,limit=8}=input;
  const target=targetFor(input,readSessionHistory,[beforeId,afterId,throughId]);
  check(Number.isSafeInteger(limit) && limit>0,"请核对要读的原话范围。");
  const turns = [], state = {};
  let found = !(beforeId || afterId || throughId), nextBeforeId;
  for await (const round of rounds(target,readSessionHistory,state)) {
    // Preserve the original complete-exchange format and bookmark exactly.
    const firstAnswer=round.findIndex(m=>!m.user);
    if (firstAnswer<0) continue;
    const parts={inputs:round.slice(0,firstAnswer).map(m=>m.part),answer:round[firstAnswer].part};
    const pair={id:fingerprint([target.hostId,target.sessionId,parts]),...parts};
    if (beforeId && !found) {
      if (pair.id === beforeId) found = true;
      continue;
    }
    if (pair.id === afterId) { found=true;break; }
    if (!afterId && !throughId && turns.length === limit) {
      nextBeforeId=turns.at(-1).id;
      break;
    }
    turns.push(pair);
    if (pair.id === throughId) { found=true;break; }
  }
  if (!found) changed();
  if (afterId && state.incomplete) missing();
  return { turns:turns.reverse(), ...(nextBeforeId?{nextBeforeId}:{}), ...(state.incomplete?{incomplete:true}:{}) };
}

// A desktop click or an exact quote starts at its question. Subsequent reads
// instead resume after one persisted line, even if that round was unfinished.
export async function readDiscussion(input,reader) {
  const {from,messageId,after,preview=false}=input;
  const target=targetFor(input,reader,[from,messageId,after]);
  check(typeof preview==="boolean" && !(preview && (from || messageId || after)),
    "请分开查看最近的对话和读取指定的原话。");
  const state={discussion:true,from,after,messageId}, groups=[];
  let hasEarlier=false;
  for await (const round of rounds(target,reader,state)) {
    if (preview && groups.length===8) { hasEarlier=true; break; }
    let parentId;
    const lines=round.map(({id,user,part})=>{
      const line={id,text:part.text,user,...(parentId?{parentId}:{})};
      if (user) parentId=id;
      return line;
    });
    const at=after && state.found ? lines.findIndex(line=>line.id===after) : -1;
    groups.push(at<0 ? lines : lines.slice(at+1));
  }
  if (after && !state.found) changed();
  check(!(from || messageId) || state.found,"没有在这条会话中找到对应的原话。","dialogue_not_found",404);
  return {lines:groups.reverse().flat(),...(hasEarlier?{hasEarlier:true}:{}),
    ...(state.incomplete?{incomplete:true}:{})};
}

// The invitation and answer may straddle a history page, especially when
// many progress messages intervene. Continue a pending answer across that
// edge until its input is found. Do not attach the next private answer.
export async function readInvitedReply(input,reader) {
  if (!/^[0-9a-f]{64}$/.test(input?.invitationHash)) return;
  const state={invitationHash:input.invitationHash};
  try {
    const target=targetFor(input,reader,[]);
    let answer;
    for await (const page of pages(target,reader,state)) {
      if (state.incomplete) return;
      for (let i=page.messages.length-1;i>=0;i--) {
        const row=page.messages[i];
        if (!row) return;
        const m=visible(row,page[source]?.parts?.get(row.id),state);
        if (!m) continue;
        if (m.invited) {
          if (answer && answer.turnId===m.turnId && (target.hostId!=="codex" || valid(m.turnId)))
            return {text:answer.part.text};
          return;
        }
        answer=m.part && !m.user ? m : undefined;
      }
      if (!answer) return;
    }
  } catch { /* A missing native record cannot stand in for a reply. */ }
}
