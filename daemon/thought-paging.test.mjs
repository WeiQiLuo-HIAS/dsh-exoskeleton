import assert from "node:assert/strict";
import { transcript, findOriginal, floorText } from "./thought-transcript.mjs";
import { discussionInvitation } from "./thought-invitation.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

function thread(count=220,question="原问") {
  const posts=Array.from({length:count},(_,i)=>i
    ? {seq:i+1,kind:"post",alias:"同伴甲",text:"回答 "+(i+1),parentSeq:i}
    : {seq:1,kind:"question",alias:"楼主",text:question});
  return {id:"topic",title:"标题",question,posts};
}
function pages(t,args) {
  const result=[];
  do {
    const view=transcript(t,args);
    result.push(view);
    assert.ok(result.length<1000,"续读必须向前推进");
    assert.equal(view.hasMore,!!view.next);
    assert.equal(view.throughSeq,result[0].throughSeq);
    if(view.next) {
      assert.equal(view.next.topicId,t.id);
      assert.equal(view.next.throughSeq,view.throughSeq);
      assert.ok(Object.keys(view).indexOf("next")<Object.keys(view).indexOf("question"));
    }
    args=JSON.parse(JSON.stringify(view.next));
  } while(args);
  return result;
}

for(const reverse of [false,true]) {
  const mode=reverse?"尾读向前":"正序向后";
  test(mode+"翻完 220 楼，追加的新楼不进入本次范围",()=>{
    const t=thread(),originals=transcript(t).entries;
    const first=transcript(t,reverse?{tail:7}:{limit:7});
    assert.deepEqual(first.entries,reverse?originals.slice(-7):originals.slice(0,7));
    assert.equal(first.readThroughSeq,reverse?1:8);
    assert.deepEqual([first.fromSeq,first.toSeq],reverse?[214,220]:[2,8]);
    t.posts.push({seq:221,text:"下一轮的新回复",kind:"post",alias:"楼主"});
    const rest=pages(t,first.next);
    assert.ok(rest.every(v=>v.latestSeq===221 && v.throughSeq===220));
    const all=[first,...rest];
    assert.ok(all.every(v=>v.question===t.question && v.entries.length<=7 && v.completeThroughSeq===v.toSeq));
    assert.deepEqual((reverse?all.reverse():all).flatMap(v=>v.entries),originals);
  });

  test(mode+"分片续读，超长原问、要求、单楼与明细逐字拼回",()=>{
    const t=thread(5,"  开头\r\n"+"原问🍵".repeat(9300)+"\n结尾  ");
    t.redlines="保持原样\n"+"要求".repeat(2400);
    t.posts[3].text="  长答\n"+"甲😀乙".repeat(41000)+"\n";
    t.posts[3].detail="\r\n"+"说明".repeat(3800)+"  ";
    t.posts[3].invitationThroughSeq=2;
    const budgetChars=1021;
    const all=pages(t,{...(reverse?{tail:2}:{limit:2}),budgetChars});
    assert.equal(all[0].readThroughSeq,0);
    assert.equal(all[0].next.offsetSeq,1);
    assert.equal(all.map(p=>p.question).join(""),t.question);
    assert.equal(all.map(p=>p.redlines||"").join(""),t.redlines);
    const restored=new Map();
    for(const page of all) {
      const fields=[page.question,page.redlines,...page.entries.flatMap(e=>[e.text,e.detail])].filter(Boolean);
      assert.ok(fields.every(s=>s.isWellFormed()));
      assert.ok(fields.reduce((sum,s)=>sum+[...s].length,0)<=budgetChars);
      if(page.fragment && !page.fragment.complete) {
        assert.equal(page.next.offsetSeq,page.fragment.seq);
        assert.equal(page.next.offset,page.fragment.endOffset);
        assert.equal(page.completeThroughSeq,page.fragment.seq-1);
      }
      if(page.entries.length)assert.equal(page.questionOnPreviousPage,true);
      for(const e of page.entries) {
        const prev=restored.get(e.seq);
        const next={...e,text:(prev?.text||"")+e.text};
        if(prev?.detail || e.detail)next.detail=(prev?.detail||"")+(e.detail||"");
        restored.set(e.seq,next);
      }
    }
    assert.deepEqual([...restored.values()].sort((a,b)=>a.seq-b.seq),transcript(t).entries);
  });
}

test("只取指定区间，尾读不跨过下界，空页和一字预算也能读完",()=>{
  const t=thread(8,"🍵");
  const all=pages(t,{tail:2,afterSeq:3,throughSeq:7});
  assert.deepEqual(all.map(p=>p.entries.map(e=>e.seq)),[[6,7],[4,5]]);
  assert.ok(all.every(p=>p.readThroughSeq===1));
  assert.deepEqual(transcript(t,{limit:1,afterSeq:8}).entries,[]);
  assert.equal(transcript(t,{tail:1,throughSeq:1}).hasMore,false);
  const tiny=pages(t,{budgetChars:1,throughSeq:2});
  assert.equal(tiny[0].question,"🍵");
  assert.equal(tiny.flatMap(p=>p.entries).map(e=>e.text).join(""),"回答 2");
  assert.equal(tiny.at(-1).readThroughSeq,2);
});

test("单楼原话能单独放下时留给下一页整楼，短题不挤掉原答",()=>{
  const t=thread(4,"标题");
  t.posts[1].text="一二三四五六七八九";
  const all=pages(t,{budgetChars:10});
  assert.deepEqual(all[0].entries,[]);
  assert.deepEqual(all[1].entries.map(e=>e.text),[t.posts[1].text]);
  assert.deepEqual(all.flatMap(v=>v.entries),transcript(t).entries);
  assert.ok(all.every(v=>!v.fragment));
});

test("非正整数、冲突方向或错误分片位置均不能意外读全帖",()=>{
  const t=thread(3,"🍵原问");
  const invalid=args=>assert.throws(()=>transcript(t,args),{errorCode:"invalid_range"});
  for(const key of ["limit","tail","budgetChars","beforeSeq"])
    for(const n of [-1,0,1.2,null,"2",Number.MAX_SAFE_INTEGER+1])invalid({[key]:n});
  invalid({limit:1,tail:2});
  invalid({tail:1,beforeSeq:7});
  invalid({offset:1,offsetSeq:2});
  for(const cursor of [{offset:1},{offsetSeq:1},{offsetSeq:1,offset:1},{offsetSeq:2,offset:90},
    {offsetSeq:3,offset:0},{offsetSeq:2,offset:-1},{offsetSeq:2,offset:"2"}])
    invalid({budgetChars:2,...cursor});
});

test("同楼多次命中只计一次，给最近三处，按楼号向前查，不暴露任何未公开记录",()=>{
  const t=thread(6,"ABC abc");
  t.title="Abc 标题";
  t.seats=[{sealed:{text:"机密 ABC"}}];
  t.dialogues=[{source:{label:"机密 ABC"}}];
  t.posts[1].text=t.posts[1].detail="ABC";
  t.posts[3].text="abc 之后";
  t.posts[4].detail="从这里找到 AbC";
  t.posts[5].proof="机密 ABC";
  assert.deepEqual(findOriginal(t,"abc"),{seq:5,author:"同伴甲",inDetail:true,excerpt:"从这里找到 AbC",
    matchCount:4,recentSeqs:[5,4,2]});
  assert.deepEqual(findOriginal(t,"ABC",{beforeSeq:4}),{seq:2,author:"同伴甲",excerpt:"ABC",
    matchCount:2,recentSeqs:[2,1]});
  assert.deepEqual(findOriginal(t,"标题"),{seq:1,excerpt:t.title,matchCount:1,recentSeqs:[1]});
  assert.equal(findOriginal(t,"abc",{beforeSeq:1}),undefined);
  assert.equal(findOriginal(t,"机密"),undefined);
  assert.throws(()=>findOriginal(t,"abc",{beforeSeq:0}),{errorCode:"invalid_range"});
  t.posts[5].text="🍵"+"甲".repeat(21)+"短语"+"乙".repeat(41)+"😀";
  assert.equal(findOriginal(t,"短语").excerpt,t.posts[5].text);
});

test("受邀时的范围和原引用并存，长信仅留可复制的原帖读取参数",()=>{
  const t=thread(4,"消息正文");
  t.title="私密标题";
  t.discussion=true;
  t.job={action:"run",cutoff:3};
  t.posts[2].invitationThroughSeq=1;
  const postRef="试用第 18 帖";
  const item=transcript(t).entries[1];
  assert.equal(item.replySeq,2);
  assert.equal(item.invitationThroughSeq,1);
  assert.match(floorText(t.posts[2]),/回应 #2.*受邀时截至 #1/);
  for(const [host,limit] of [["antigravity",4000],["codex",14000]]) {
    const send=()=>discussionInvitation(t,postRef,host);
    t.posts[1].text="正文";
    t.posts[1].text+="长".repeat(limit-send().length);
    assert.equal(send().length,limit);
    assert.match(send(),/受邀时截至 #1/);
    t.posts[1].text+="长";
    const note=send();
    assert.ok(note.length<4000);
    assert.doesNotMatch(note,/私密标题|正文|同伴甲|回答 [34]/);
    const args=JSON.parse(note.match(/transcript (\{[^}]+\})/)[1]);
    assert.deepEqual(args,{postRef,throughSeq:3,budgetChars:6000,limit:40});
    const received=pages(t,args).flatMap(page=>page.entries);
    assert.equal(received.filter(e=>e.seq===2).map(e=>e.text).join(""),t.posts[1].text);
    assert.deepEqual(received.at(-1),item);
    assert.ok(received.every(e=>e.seq<=3));
    assert.match(note,/next.*transcript/);
  }
});
