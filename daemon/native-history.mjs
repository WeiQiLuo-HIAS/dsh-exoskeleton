// Return only renderable chat rows. A page token binds the same public row
// and segment to its host, original session and exact workspace.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { sameWorkspace as sameWs } from "../core/shared-text-ws.mjs";
const hash = v => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0,28);
const refused = (reason = "cursor_mismatch") => ({ok:false,status:409,reason,messages:[],
  error:"记录来源或页面位置已变化。请重新选择这个原会话，不会显示其他会话。"});
const limit = 288 * 1024;
const positive = n => Number.isSafeInteger(n) && n >= 0;
const publicFields = v => !v || (!v.hidden && !v.internal && !v.private && v.visible !== false && !v.isThinking &&
  !v.isReasoning && v.recipient == null && v.arguments == null && v.toolCallId == null &&
  (v.channel == null || ["user","assistant","final","commentary"].includes(v.channel)) &&
  (v.visibility == null || ["visible","public","user"].includes(v.visibility)));
const ATTACHMENT_KINDS = new Set(["image", "pdf", "audio", "file"]);
const ATTACHMENT_KEYS = new Set(["name", "kind", "sizeBytes", "mediaToken"]);
const MEDIA_TOKEN_RE = /^sm_[0-9a-f]{32}$/;

function parsePublicAttachments(raw) {
  if (raw === undefined) return { valid: true, list: undefined };
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 16) return { valid: false, list: undefined };
  const list = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { valid: false, list: undefined };
    for (const k of Object.keys(item)) {
      if (!ATTACHMENT_KEYS.has(k)) return { valid: false, list: undefined };
    }
    if (
      typeof item.name !== "string" || !item.name.trim() || item.name.length > 240
      || /[\0\r\n\\/]/.test(item.name) || item.name.includes("..")
    ) {
      return { valid: false, list: undefined };
    }
    if (typeof item.kind !== "string" || !ATTACHMENT_KINDS.has(item.kind)) {
      return { valid: false, list: undefined };
    }
    if (typeof item.mediaToken !== "string" || !MEDIA_TOKEN_RE.test(item.mediaToken)) {
      return { valid: false, list: undefined };
    }
    if (item.sizeBytes !== undefined && (!Number.isSafeInteger(item.sizeBytes) || item.sizeBytes <= 0)) {
      return { valid: false, list: undefined };
    }
    list.push({
      name: item.name.trim(),
      kind: item.kind,
      ...(item.sizeBytes !== undefined ? { sizeBytes: item.sizeBytes } : {}),
      mediaToken: item.mediaToken,
    });
  }
  return { valid: true, list };
}

const isChat = row => row && positive(row.pos) && typeof row.text === "string" && !!row.text.trim() &&
  !row.text.includes("\0") && publicFields(row) && publicFields(row.metadata) &&
  parsePublicAttachments(row.attachments).valid &&
  ((row.role === "user" && row.phase === "user") ||
  (row.role === "assistant" && ["commentary","final_answer"].includes(row.phase)));

function segments(text) {
  if (Buffer.byteLength(JSON.stringify(text)) <= 80*1024) return [text];
  const parts = [];
  let start = 0;
  // At most 6 bytes per escaped UTF-16 code unit. Don't split a surrogate pair.
  while (start < text.length) {
    let end = Math.min(start+13000,text.length);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end-1])) end--;
    parts.push(text.slice(start,end));start=end;
  }
  return parts;
}

async function readParts(reader, {hostId,sessionId,workspaceDir,dialogue}, through) {
  let packet;
  try { packet=await reader({hostId,sessionId,workspaceDir,...(through != null ? {through} : {})}); }
  catch {return through == null ? null : refused();}
  if (!packet || packet.ok !== true) {
    if (["session_mismatch","invalid_target","stale_source"].includes(packet?.reason)) return refused(packet.reason);
    return through == null ? null : refused();
  }
  const matchesWs = (workspaceDir === "" && packet.workspaceDir === "") ||
    (workspaceDir !== "" && isAbsolute(workspaceDir) && isAbsolute(packet.workspaceDir) &&
      sameWs(workspaceDir, packet.workspaceDir));
  if (packet.sessionId !== sessionId || packet.hostId !== hostId || typeof packet.workspaceDir !== "string" ||
      !matchesWs ||
      !Array.isArray(packet.rows) || packet.rows.length > 128) return refused("session_mismatch");
  const origin = [hostId,sessionId,workspaceDir];
  if (packet.sourceRef != null) {
    if (typeof packet.sourceRef !== "string" || !packet.sourceRef || packet.sourceRef.length > 128) return refused();
    origin.push(packet.sourceRef);
  }
  let prior=-1;
  const parts=[];
  for (const row of packet.rows) {
    const rowWsMismatch = row.workspaceDir != null && (
      workspaceDir === ""
        ? row.workspaceDir !== ""
        : !(typeof row.workspaceDir === "string" && isAbsolute(row.workspaceDir) && sameWs(row.workspaceDir, workspaceDir))
    );
    if (!isChat(row) || row.pos <= prior || through != null && row.pos > through ||
        row.sessionId != null && row.sessionId !== sessionId || row.hostId != null && row.hostId !== hostId ||
        rowWsMismatch)
      return refused("session_mismatch");
    prior=row.pos;
    const { list: attachments } = parsePublicAttachments(row.attachments);
    const key=hash(attachments
      ? [origin,row.pos,row.role,row.phase,row.text,attachments]
      : [origin,row.pos,row.role,row.phase,row.text]);
    const all=segments(row.text);
    const source=Symbol.for("exo.dialogue");
    const original=dialogue&&{id:hash([origin,row.pos,row.role,row.phase]),text:row.text,
      ...(all.length>1 ? {segmentIds:[]} : {}),
      ...(row.turnId ? {turnId:row.turnId} : {}),...(row.truncated ? {truncated:true} : {}),...row[source]};
    for (const [index,text] of all.entries()) {
      const id=hash([key,index]);
      // A discussion can start at any displayed segment of this original.
      // Segment IDs stay on the private in-process page metadata.
      original?.segmentIds?.push(id);
      const part = all.length > 1 ? "【分段 " + (index+1) + "/" + all.length + "】\n" : "";
      parts.push({
        ...(dialogue ? {original:index===all.length-1 ? original : { continuation:true }} : {}),
        cursor:"native."+row.pos+"."+index+"."+id,
        msg:{
          id,
          role:row.role,
          phase:row.phase,
          text:part+text,
          ...(index === 0 && attachments ? {attachments} : {}),
        },
      });
    }
  }
  return {ok:true,parts,sourceRef:packet.sourceRef,skipped:!!packet.skipped,earlier:packet.earlier===true,directMode:packet.directMode===true};
}

export async function nativeHistoryPage({hostId,sessionId,workspaceDir,cursor,limit:pageLimit},reader,opts={}) {
  if (cursor && !cursor.startsWith("native.")) return null;
  if (!reader) return cursor ? refused() : null;
  const anchor = cursor ? /^native\.(\d{1,16})\.(\d{1,7})\.([a-f0-9]{28})$/.exec(cursor) : null;
  if (cursor && (!anchor || !positive(Number(anchor[1])))) return refused();
  const maxItems = Number.isInteger(pageLimit) && pageLimit > 0 ? Math.min(100, pageLimit) : 24;
  const target = {hostId,sessionId,workspaceDir,dialogue:opts.dialogue===true};
  const through = anchor ? Number(anchor[1]) : undefined;
  let packet = await readParts(reader,target,through);
  if (!packet?.ok) return packet;
  let parts = packet.parts;
  let end = cursor ? parts.findIndex(p=>p.cursor === cursor) : parts.length;
  if (end < 0) return refused();
  if (!cursor && !parts.length) return null;
  // Two large adjacent messages need not fit in the same host packet. Validate
  // the cursor against the first packet before requesting the preceding range.
  if (end === 0 && packet.earlier && through > 0) {
    const older = await readParts(reader,target,through-1);
    if (!older?.ok) return older || refused();
    if (older.sourceRef !== packet.sourceRef) return refused("stale_source");
    packet = {...older,skipped:packet.skipped || older.skipped};
    parts = packet.parts;
    end = parts.length;
  }
  let start=end, bytes=0;
  while (start && end-start < maxItems) {
    const n = Buffer.byteLength(JSON.stringify(parts[start-1].msg));
    if (n + bytes > limit) break;
    bytes+=n;start--;
  }
  const selected=parts.slice(start,end);
  const messages=selected.map(p=>p.msg);
  const hasPrevious=start>0 || packet.earlier === true;
  if (typeof opts?.onReadWindow === "function") {
    try {
      opts.onReadWindow({
        allMessages: parts.slice(0, end).map(p => p.msg),
        hasPrevious,
        hasEarlier: packet.earlier === true,
      });
    } catch { /* best-effort diagnostic hook */ }
  }
  return {ok:true,hostId,sessionId,workspaceDir,scope:"native",messages,
    // Pending mobile merge and relay decoration may clone individual rows.
    // Bind the original text to stable message IDs, outside the JSON page.
    ...(target.dialogue ? {[Symbol.for("exo.dialogue")]:{skipped:packet.skipped,
      parts:new Map(selected.map(p=>[p.msg.id,p.original]))}} : {}),
    notice:packet.directMode && hostId==="antigravity"
      ? "反重力 · 原会话实时记录" + (packet.skipped ? "（部分过长或损坏行未显示）" : "") + (end===0 ? " · 已到开头" : "")
      : (hostId==="dsh"?"DSH":"反重力")+" · 来自所选原会话的可见文字。"+
        (packet.skipped ? "部分过长或不完整的记录未显示。" : "")+
        (end===0 ? "已到本次可读范围的开头。" : ""),
    ...(hasPrevious && messages.length ? {nextCursor:parts[start].cursor} : {})};
}
