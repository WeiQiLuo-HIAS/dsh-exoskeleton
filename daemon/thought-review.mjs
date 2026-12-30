import { requireThat as check, fingerprint } from "./thought-store.mjs";
import { rethinkBasis, seatName } from "./thought-topic.mjs";
import { materialList } from "./thought-materials.mjs";

// Reopening an independent answer must not assume that two identically named
// seats share a history. Use the internal seat of that exact answer only.
export function followUp(t,seq) {
  if(!Number.isSafeInteger(seq)||seq<1)return;
  const post=t.posts[seq-1];
  if(!post?.reviewSeat||!Array.isArray(post.inputSeqs)||!["opinion","rethink"].includes(post.kind))return;
  check(!t.posts.some(p=>p.reviewSeq===seq),"这次回答已有补充，请从最新回答继续。","already_reviewed",409);
  const seat=t.seats.find(s=>!s.key&&s.id===post.reviewSeat);
  if(!seat)return;
  const covered=new Set(post.reviewedSeqs||post.inputSeqs);
  return {seat,post,covered};
}

export function independentInputs(t,job,input) {
  const {inputSeqs,optionalSeqs}=rethinkBasis(t);
  const extra=input.conditionSeqs===undefined?[]:input.conditionSeqs;
  const allowed=new Set([...inputSeqs,...optionalSeqs]);
  check(Array.isArray(extra)&&extra.every(seq=>allowed.has(seq)),
    "请从本帖已公开的发言或查证结果中选择补充条件，不能带入模型旧稿或结论。","invalid_condition");
  const selected=[...new Set([...inputSeqs,...extra])].sort((a,b)=>a-b);
  if(input.reviewSeq===undefined){job.inputSeqs=selected;return;}
  const prior=followUp(t,input.reviewSeq);
  check(prior&&job.seats.length===1&&job.seats[0]===prior.seat.id,"请从原来的独立回答补看。","invalid_review");
  job.newInputSeqs=selected.filter(n=>!prior.covered.has(n));
  check(job.newInputSeqs.length,"上次回答后没有新增条件。还可选入需要补看的发言。","no_changes",409);
  job.reviewSeq=prior.post.seq;
  job.inputSeqs=[1,prior.post.seq,...job.newInputSeqs];
  job.reviewedSeqs=[...new Set([...prior.covered,...job.newInputSeqs])];
  if(input.repeatMaterials!==undefined){
    const keys=new Set();
    check(Array.isArray(input.repeatMaterials),"请在本人原答中选择要再次附上的材料。","invalid_material");
    job.repeatMaterials=input.repeatMaterials.map(item=>{
      const {seq,index}=item||{};
      const k=seq+":"+index;
      check(prior.covered.has(seq)&&Number.isSafeInteger(index)&&t.posts[seq-1].attachments?.[index]&&!keys.has(k),
        "请只选择这位参与者上次核对过的原件，不要重复选择。","invalid_material");
      keys.add(k);
      return {seq,index};
    });
  }
}
export const included=(t,job)=>job.inputSeqs||t.posts.slice(0,job.cutoff).map(p=>p.seq);
export function fileInputs(t,job) {
  const repeated=(job.repeatMaterials||[]).map(({seq,index})=>materialList(t,[seq])[index]);
  return repeated.concat(materialList(t,job.newInputSeqs||included(t,job)));
}

export async function capabilitiesFor(driver,seat,needsImages=true) {
  if(seat.key)return {existing:true};
  if(!driver?.capabilities)return {images:null,tools:null};
  const caps=await driver.capabilities({model:seat.model,effort:seat.effort,needsImages});
  const known=value=>typeof value==="boolean"?value:null;
  return {images:known(caps?.images),tools:known(caps?.tools)};
}

// The adapter describes its own limits. Count only originals it will receive,
// before starting any of the selected seats. Never send a partial image list.
function imageSizeCheck(limits,images,alias) {
  if(!limits||!images.length)return;
  const {singleBytes,totalBytes}=limits;
  const size=n=>n>=1048576?Number((n/1048576).toFixed(2))+" MiB":n+" 字节";
  const total=images.reduce((sum,item)=>sum+item.size,0);
  if(singleBytes)check(!images.some(item=>item.size>singleBytes),
    alias+" 每张图最多能接收 "+size(singleBytes)+"，请重新选图。","image_too_large",413);
  if(totalBytes)check(total<=totalBytes,alias+" 每次最多能接收 "+size(totalBytes)+" 图片，这次共 "+size(total)+"。请减少选图或换一位参与者。","image_too_large",413);
}

// Only immutable posts and the actual selection matter. A concurrent unrelated
// reply cannot invalidate a blind preview; a newly included condition must.
function scope(t,job) {
  return {topic:t.id,mode:job.action,reviewSeq:job.reviewSeq,seqs:included(t,job),
    seats:job.seats,invited:job.invited,reporter:job.reporter,reviewRunId:job.reviewRunId,repeat:job.repeatMaterials,
    pending:job.inputSeqs?undefined:job.pending};
}
export function confirmPreview(t,job,ref,plan) {
  if(ref===undefined){
    // A text-only page may be older than a photo just added on another device.
    // Check the outgoing selection inside the write transaction, not the UI flag.
    check(!job.seats.length||!fileInputs(t,job).length,
      "本次包含附件，请先核对本轮材料再发送。","review_required",409);
    return;
  }
  check(plan&&ref===plan.preview.reviewRef&&plan.selection===fingerprint(scope(t,job)),
    "条件、参与者或材料已有变化，请先重新看这次要交出去的内容。","review_changed",409);
  job.capabilities=plan.capabilities;
}

export async function previewOf(t,job,hosts) {
  const ids=[...job.seats,...job.invited];
  const materials=fileInputs(t,job);
  const previousMaterials=job.reviewSeq?materialList(t,[...followUp(t,job.reviewSeq).covered]):[];
  const images=materials.filter(item=>item.kind==="image");
  const seats=await Promise.all(ids.map(async id=>{
    const seat=t.seats.find(s=>s.id===id);
    const driver=hosts.get(seat.host);
    const caps=await capabilitiesFor(driver,seat,images.length>0).catch(()=>null);
    check(caps,"暂时没有核对到参与者能否接图，请稍后再看。","capability_unknown",409);
    if(caps.images)imageSizeCheck(driver.imageLimits,images,seatName(t,seat));
    return {alias:seatName(t,seat),seatId:id,...caps,
      ...(job.action==="run"&&!seat.key&&seat.perspective?{perspective:seat.perspective}:{})};
  }));
  const capabilities=Object.fromEntries(seats.map(({seatId,alias,perspective,...flags})=>[seatId,flags]));
  const selection=fingerprint(scope(t,job));
  const reviewRef=fingerprint([selection,materials,capabilities]);
  if(t.anonymous)seats.sort((a,b)=>a.alias.localeCompare(b.alias));
  return {selection,capabilities,preview:{inputSeqs:included(t,job),mode:job.action,includesDetail:!job.inputSeqs,
    ...(job.reporter?{reporterAlias:seats.find(s=>s.seatId===job.reporter).alias}:{}),
    ...(!job.inputSeqs&&job.pending?.length?{pending:job.pending}:{}),
    ...(job.newInputSeqs?{newInputSeqs:job.newInputSeqs,previousMaterials}:{}),seats,materials,reviewRef}};
}
