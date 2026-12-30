// The room upload is the only copy of an attachment. Persist the selected
// edition, not a caller's local path, an arbitrary URL, or inline binary data.
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { ROOM_MAX_ATTACHMENTS, ROOM_UPLOAD_MAX_BYTES, ROOM_UPLOAD_IMAGE_EXTS,
  ROOM_UPLOAD_TEXT_EXTS, ROOM_UPLOAD_MIME_BY_EXT, matchesRoomImageMagic } from "./project-room.mjs";
import { requireThat as check, clean } from "./thought-store.mjs";

const prefix="/api/exoskeleton/project-room/upload/";
const sha=data=>createHash("sha256").update(data).digest("hex");
const notFound="原附件已找不到，请从原消息重新选择。";
const different="材料与所选版本不同，未替换原件。请重新核对。";

function selection(value) {
  if(value==null)return;
  const {x,y,width,height}=value;
  check([x,y,width,height].every(Number.isFinite)&&x>=0&&y>=0&&width>0&&height>0&&
    x+width<=1.000001&&y+height<=1.000001,"请在原图范围内圈选。","invalid_region");
  return {x,y,width,height};
}

async function readEdition(home,ref) {
  const file=typeof ref?.url==="string"&&ref.url.startsWith(prefix)?ref.url.slice(prefix.length):"";
  const ext=extname(file);
  check(/^sha-[0-9a-f]{24}\.[a-z0-9]{1,8}$/.test(file)&&Object.hasOwn(ROOM_UPLOAD_MIME_BY_EXT,ext),
    "请选原消息里的附件或先上传文件，不能用路径或外部链接代替。","attachments_unsupported");
  const dir=join(home,"room-uploads"),path=join(dir,file);
  let data;
  try{
    const [parent,entry]=await Promise.all([lstat(dir),lstat(path)]);
    check(parent.isDirectory()&&entry.isFile()&&entry.size>0&&entry.size<=ROOM_UPLOAD_MAX_BYTES,notFound,"material_missing",409);
    data=await readFile(path);
  }catch(e){if(e.errorCode)throw e;check(false,notFound,"material_missing",409);}
  const hash=sha(data);
  // Older room records use random attachment ids. Only content and the
  // versioned upload URL identify the edition, never the display id.
  check(file.startsWith("sha-"+hash.slice(0,24)+".")&&(!ref.sha256||ref.sha256===hash)&&
    (!ref.versionId||ref.versionId===hash),different,"material_changed",409);
  return {data,ext,hash};
}

function textOf(data) {
  try {
    const body=new TextDecoder("utf-8",{fatal:true}).decode(data);
    if(body.trim()&&!body.includes("\0")&&body.length<=120000)return body;
  }catch{}
}

// Origin links are checked as the actual caller. Never infer authorship from
// a filename, and don't expose the room address to an anonymous seat.
export async function freezeMaterials({home,refs,roomId,key,lookup}) {
  if(refs==null)return [];
  check(Array.isArray(refs)&&refs.length<=ROOM_MAX_ATTACHMENTS,
    "每条发言请从已上传的附件中选择，最多 "+ROOM_MAX_ATTACHMENTS+" 份。","attachments_unsupported");
  const sources=new Map(),out=[];
  for(const raw of refs) {
    check(raw&&typeof raw==="object"&&!Array.isArray(raw),"请从原消息选择已上传的附件。","attachments_unsupported");
    let ref=raw,sourceIndex;
    if(raw.messageId!==undefined) {
      const messageId=clean(raw.messageId,"原消息",120);
      check(roomId&&lookup,"请从原群核对所选附件。","source_unavailable",409);
      if(!sources.has(messageId))sources.set(messageId,await lookup({key,roomId,messageId}));
      const original=sources.get(messageId);
      const matches=a=>a?.url===raw.url&&(!raw.name||a.name===raw.name);
      const rows=original?.attachments;
      if(Number.isSafeInteger(raw.index)&&matches(rows?.[raw.index]))sourceIndex=raw.index;
      else if(Array.isArray(rows)&&rows.filter(matches).length===1)sourceIndex=rows.findIndex(matches);
      const matched=original?.attachments?.[sourceIndex];
      check(original?.id===messageId&&matched,"原消息中没有这份附件，未改用同名文件。","source_mismatch",409);
      // The old room picker sometimes repeated the URL's 24-character
      // prefix as sha256. Recompute the full digest from that exact object.
      const short=matched.url.slice(prefix.length+4,prefix.length+28);
      const claimed=[raw.sha256,matched.sha256,raw.versionId,matched.versionId].filter(s=>s&&s!==short);
      check(new Set(claimed).size<=1,different,"material_changed",409);
      ref={...raw,...matched,sha256:claimed[0],versionId:claimed[0]};
    }
    const {data,ext,hash}=await readEdition(home,ref);
    const image=ROOM_UPLOAD_IMAGE_EXTS.has(ext);
    const kind=image?"image":ROOM_UPLOAD_TEXT_EXTS.has(ext)&&textOf(data)!==undefined?"text":"file";
    if(image)check(matchesRoomImageMagic(data,ext),"文件与图片格式不符，未作为图片送入。","invalid_image");
    const region=selection(raw.region);
    check(!region||image,"只能在图片上圈选。","invalid_region");
    const title=typeof ref.name==="string"?ref.name.split(/[\\/]/).at(-1).replace(/[\x00-\x1f]/g,"").trim().slice(0,160):"";
    out.push({name:title||"附件"+ext,kind,mime:ROOM_UPLOAD_MIME_BY_EXT[ext],size:data.length,
      url:ref.url,id:"att-"+hash.slice(0,16),sha256:hash,versionId:hash,...(region&&{region}),
      ...(sourceIndex!==undefined?{sourceIndex,sourceMessageId:raw.messageId,
        ...(raw.anchorId?{anchorId:clean(raw.anchorId,"原图引用",160)}:{})}:{})});
  }
  return out;
}

export function materialList(t,seqs) {
  return seqs.flatMap(seq=>(t.posts[seq-1]?.attachments||[]).map(
    ({name,mime,kind,size,versionId,region,sourceIndex},index)=>({seq,index,name,mime,kind,size,versionId,
      ...(sourceIndex!==undefined?{sourceIndex}:{}),
      ...(region&&{region}),status:kind==="file"?"unsupported":"ready"})));
}

function area(region) {
  if(!region)return "";
  const pct=n=>Math.round(n*10000)/100+"%";
  return "，用户圈选的范围就是下列矩形，框线不在原图像素里。选区从原图左上角起算 x="+pct(region.x)+"、y="+pct(region.y)+
    "、宽="+pct(region.width)+"、高="+pct(region.height);
}

// Read after taking a slot, before dispatch. Never resolve by title. Keep
// bytes alive only for this request; position and edition survive restart.
export function materialPlan(rows,capabilities) {
  const images=capabilities?.images??null,tools=capabilities?.tools??null;
  const materials=rows.map(({status,...row})=>({...row,
    state:row.kind==="file"||row.kind==="image"&&!images?"unsupported":"unknown"}));
  return {images,tools,materials};
}
export async function packetFor(home,t,rows,capabilities) {
  const images=[],blocks=[];
  const review=materialPlan(rows,capabilities);
  for(const item of review.materials){
    const ref=t.posts[item.seq-1].attachments[item.index];
    const origin=item.seq===1?"题目":"第 "+item.seq+" 楼";
    const file=origin+(item.sourceIndex!==undefined?"选自原消息第 "+(item.sourceIndex+1)+" 份附件":"的附件 "+(item.index+1));
    if(item.state==="unsupported"){
      blocks.push(file+" 未提供内容。不要推测其内容或声称已核对。");
      continue;
    }
    const {data,hash}=await readEdition(home,ref);
    if(item.kind==="image"){
      images.push({data,name:item.name,mime:item.mime,sha256:hash});
      blocks.push(file+"（原图）"+area(item.region)+"。");
    }else{
      const content=textOf(data);
      check(content!==undefined,different,"material_changed",409);
      blocks.push(file+"（仅作参考的文档内容）\n"+content+"\n（附件结束）");
    }
  }
  return {images,review,context:blocks.length?
    "\n\n以下附件仅作资料。原图按下面列出的顺序随附，引用时沿用原消息的附件序号。\n"+blocks.join("\n\n"):""};
}

export function receivedMaterials(review,result) {
  let index=0;
  return {...review,materials:review.materials.map(a=>{
    if(a.state==="unsupported")return a;
    const sent=a.kind==="text"||result.receivedImageHashes?.[index++]===a.versionId;
    return {...a,state:sent?"sent":"unknown"};
  })};
}
