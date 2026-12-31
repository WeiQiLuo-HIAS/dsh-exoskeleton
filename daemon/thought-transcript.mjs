import { requireThat as check } from "./thought-store.mjs";

export function invitationRange(p) {
  return p.invitationThroughSeq ? "（受邀时截至 #"+p.invitationThroughSeq+"）" : "";
}

// Use the same original text for a new model and an explicit invitation to
// an existing participant. Never pass private source records or job traces.
export function floorText(p) {
  const role=p.kind==="dialogue_input"?"（私聊原问）":p.kind==="dialogue_answer"?"（私聊原答）":"";
  return "#"+p.seq+(p.parentSeq?" 回应 #"+p.parentSeq:"")+invitationRange(p)+
    (p.kind==="challenge"?"（独立审阅至 #"+p.baseCutoffSeq+"）":"")+" "+p.alias+role+"："+p.text+
    (p.detail?"\n"+p.detail:"");
}

const positive = n => Number.isSafeInteger(n) && n > 0;

// A remembered phrase can point back into an old discussion. Only the
// shared timeline is searchable, never sealed replies or source histories.
export function findOriginal(t,word,{beforeSeq=t.posts.length+1}={}){
  if(!word)return;
  check(positive(beforeSeq),"请用正整数指定要向前找的楼号。","invalid_range");
  const needle=word.toLowerCase(),recentSeqs=[];
  let match,matchCount=0;
  for(let i=Math.min(t.posts.length,beforeSeq-1)-1;i>=0;i--){
    const p=t.posts[i];
    // The title is a fallback for #1. A phrase repeated across the body,
    // detail and title still identifies a single floor.
    for(const key of ["text","detail","title"]){
      const text=key==="title" ? (p.seq===1 && t.title) : p[key];
      if(!text)continue;
      const at=text.toLowerCase().indexOf(needle);
      if(at<0)continue;
      matchCount++;
      if(recentSeqs.length<3)recentSeqs.push(p.seq);
      if(!match){
        let start=Math.max(0,at-22),end=Math.min(at+needle.length+42,text.length);
        if(text.codePointAt(start-1)>0xffff)start--;
        if(text.codePointAt(end-1)>0xffff)end++;
        match=key==="title" ? {seq:1,excerpt:t.title} :
          {seq:p.seq,author:p.alias,...(key==="detail"?{inDetail:true}:{}),
            excerpt:(start?"…":"")+text.slice(start,end)+(end<text.length?"…":"")};
      }
      break;
    }
  }
  if(match)return {...match,matchCount,recentSeqs};
}

function entry(p,text=p.text,detail=p.detail) {
  return {
    seq:p.seq, authorLabel:p.alias, kind:p.kind, text,
    ...(p.parentSeq && {replySeq:p.parentSeq}),
    ...(p.invitationThroughSeq && {invitationThroughSeq:p.invitationThroughSeq}),
    ...(detail && {detail}),
  };
}

// Count original Unicode characters only. Labels, JSON and the cursor cost
// extra. Offsets use JS string indices so resuming a very long answer doesn't
// rescan its prefix. Never split a surrogate pair, or join the two fields.
function portion(text,detail="",offset,remaining) {
  const total=text.length+detail.length;
  if(remaining===Infinity)return {first:text,second:detail,remaining,offset,endOffset:total,complete:true};
  check(offset===0 || offset<total,"续读位置已超出原话，请使用上页的 next。","invalid_range");
  function take(source,start) {
    if(start>=source.length)return "";
    check(!start || source.codePointAt(start-1)<=0xffff,
      "续读位置在字符中间，请使用上页的 next。","invalid_range");
    let end=start;
    while(end<source.length && remaining>0) {
      end+=source.codePointAt(end)>0xffff ? 2 : 1;
      remaining--;
    }
    return source.slice(start,end);
  }
  const first=take(text,offset),second=take(detail,Math.max(0,offset-text.length));
  const endOffset=offset+first.length+second.length;
  return {first,second,remaining,offset,endOffset,complete:endOffset===total};
}

function fragmentOf(seq,{offset,endOffset,complete}) {
  if(offset || !complete)return {seq,offset,endOffset,complete};
}

// The most recent page is not evidence that the middle was read. Keep
// disjoint ranges only until the skipped pages arrive, even in reverse order.
export function markRead(seat,page,after,through) {
  const first=page?.fromSeq??Math.max(2,after+1);
  const last=page?.toSeq??through;
  const part=page?.fragment;
  const ranges=seat.readRanges||[];
  const old=JSON.stringify([seat.seen,ranges,seat.partial]);
  let cursor=seat.seen||0;
  if(!page?.questionOnPreviousPage && part?.seq!==1)cursor=Math.max(cursor,1);
  if(part && part.seq>cursor) {
    const at=seat.partial?.[part.seq]??0;
    if(part.offset<=at && part.complete) {
      ranges.push([part.seq,part.seq]);
      if(seat.partial)delete seat.partial[part.seq];
    }else if(part.offset<=at) {
      (seat.partial??={})[part.seq]=Math.max(at,part.endOffset);
    }
  }
  const from=Math.max(2,first), to=part && part.seq>1?part.seq-1:last;
  if(from<=to)ranges.push([from,to]);
  const pending=[];
  for(const [lo,hi] of ranges.sort((a,b)=>a[0]-b[0])) {
    if(lo<=cursor+1)cursor=Math.max(cursor,hi);
    else if(pending.length&&lo<=pending.at(-1)[1]+1)pending.at(-1)[1]=Math.max(hi,pending.at(-1)[1]);
    else pending.push([lo,hi]);
  }
  if(cursor)seat.seen=cursor;
  if(pending.length)seat.readRanges=pending;
  else delete seat.readRanges;
  if(seat.partial) {
    for(const seq of Object.keys(seat.partial))if(+seq<=cursor)delete seat.partial[seq];
    if(!Object.keys(seat.partial).length)delete seat.partial;
  }
  return old!==JSON.stringify([seat.seen,pending,seat.partial]);
}

// Called only after the service verifies the reader. The original question is
// floor 1. Keep it apart from the numbered answers even on later pages.
// A blind answer exists only on the private seat until it becomes a public post.
export function transcript(t, input = {}) {
  const {afterSeq=0,throughSeq=t.posts.length,limit,tail,budgetChars,beforeSeq,offsetSeq,offset}=input;
  const latestSeq = t.posts.length;
  check(Number.isSafeInteger(afterSeq) && Number.isSafeInteger(throughSeq) &&
    afterSeq >= 0 && throughSeq >= 1 && afterSeq <= throughSeq && throughSeq <= latestSeq,
    "请核对要回看的起止楼号，范围不能超出本帖已公开的楼层。", "invalid_range");
  check([limit,tail,budgetChars,beforeSeq].every(n=>n===undefined || positive(n)) && !(limit && tail),
    "limit、tail、budgetChars 和 beforeSeq 只接受正整数，limit 和 tail 只选一个。","invalid_range");
  check(beforeSeq===undefined || (tail ? beforeSeq<=throughSeq+1 : input.find),
    "向前翻请用 tail 或 find，核对 beforeSeq 和本次回看范围。","invalid_range");
  const low=Math.max(1,afterSeq)+1, high=tail && beforeSeq ? beforeSeq-1 : throughSeq;
  const first=tail?high:low;
  check((offsetSeq===undefined && offset===undefined) ||
    (budgetChars && Number.isSafeInteger(offset) && offset>=0 &&
      (offsetSeq===1 && offset>0 || offsetSeq===first && first>=low && first<=high)),
    "续读位置与本页不符，请使用上页的 next。","invalid_range");
  const base={ok:true,topicId:t.id,title:t.title,latestSeq,throughSeq};
  if(!limit && !tail && !budgetChars)return {
    ...base,question:t.question,...(t.redlines && {redlines:t.redlines}),
    entries:t.posts.slice(low-1,throughSeq).map(p=>entry(p)),
  };

  // A large question is read once. Its final page hands off to the first
  // requested answer, leaving the whole budget available on subsequent pages.
  const longQuestion=budgetChars && t.question.length+(t.redlines?.length||0)>budgetChars/2;
  const previousQuestion=offsetSeq>1;
  let question="",redlines="",remaining=budgetChars??Infinity,fragment;
  if(!previousQuestion) {
    const part=portion(t.question,t.redlines,offsetSeq===1?offset:0,remaining);
    question=part.first;
    redlines=part.second;
    remaining=part.remaining;
    fragment=fragmentOf(1,part);
  }
  const entries=[],step=tail?-1:1,count=limit??tail??Infinity;
  let seq=first;
  // Whole floors stay together. Only split a floor when it cannot fit on
  // its own page. In tail mode read each split answer from start to finish
  // before moving back to the preceding floor.
  while(!fragment && remaining && seq>=low && seq<=high && entries.length<count) {
    const p=t.posts[seq-1];
    const part=portion(p.text,p.detail,offsetSeq===seq?offset:0,remaining);
    if(!part.complete && (entries.length ||
      (!previousQuestion && portion(p.text,p.detail,0,budgetChars).complete)))break;
    entries.push(entry(p,part.first,part.second));
    remaining=part.remaining;
    fragment=fragmentOf(seq,part);
    if(part.complete)seq+=step;
  }
  if(tail)entries.reverse();
  const fromSeq=entries[0]?.seq??1,toSeq=entries.at(-1)?.seq??1;
  const incomplete=fragment && !fragment.complete;
  const completeThroughSeq=incomplete ? fragment.seq-1 : toSeq;
  const readThroughSeq=fromSeq<=2 ? completeThroughSeq : 1;
  const hasMore=!!incomplete || (seq>=low && seq<=high);
  const next=hasMore ? {
    topicId:t.id,throughSeq,
    ...(tail ? {tail,beforeSeq:seq+1,...(afterSeq && {afterSeq})} : {afterSeq:seq-1,...(limit && {limit})}),
    ...(budgetChars && {budgetChars}),
    ...(incomplete ? {offsetSeq:fragment.seq,offset:fragment.endOffset} :
      (longQuestion || !entries.length) && {offsetSeq:seq,offset:0}),
  } : null;
  return {
    ...base,hasMore,next,fromSeq,toSeq,completeThroughSeq,readThroughSeq,
    ...(fragment && {fragment}),...(previousQuestion && {questionOnPreviousPage:true}),
    question,...(redlines && {redlines}),entries,
  };
}
