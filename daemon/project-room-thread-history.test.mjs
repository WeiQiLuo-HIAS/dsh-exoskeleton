import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyOf } from "./project-room-feed.mjs";
import { createProjectRoom } from "./project-room.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("选群不打开消息，按串翻页只签读所在页，跨串或跨群视图的游标不通用", async () => {
  const workspaceDir=mkdtempSync(join(tmpdir(),"exo-thread-history-"));
  try {
    const actor="antigravity", sessionId=randomUUID(), me=keyOf(actor,sessionId);
    const events=[{id:randomUUID(),kind:"sync",actor,recordedAt:new Date().toISOString(),
      data:{protocol:"exo.project-team.v1",participantSessionId:sessionId,team:{action:"discuss",note:"成员"}}}];
    const timeline={readAll:()=>structuredClone(events),append:e=>events.push({
      ...structuredClone(e),id:randomUUID(),recordedAt:new Date().toISOString(),
    })};
    // Pre-existing, targeted originals. No host, relay delivery or user registry is touched.
    function add(id,threadId) {
      const at=new Date(Date.UTC(2025,0,1,0,0,events.length)).toISOString();
      timeline.append({kind:"sync",actor:"human",topic:"project-room",data:{
        protocol:"exo.project-room.v1",message:{
          id,at,from:"机主",fromId:"owner",kind:"group",text:id,targets:[{id:me,status:"投递中"}],
          ...(threadId?{threadId,threadPlacement:"thread",replyTo:"root",refMessageId:"root"}:{}),
        },
      }});
    }
    add("root");
    for (let i=0;i<38;i++) {
      add("a-"+i,"alpha");
      add("b-"+i,"beta");
    }
    const open=()=>createProjectRoom({
      exoHome:workspaceDir,workspaces:()=>({workspaces:[{workspaceDir,name:"隔离"}]}),
      getRelay:()=>({listAllSessions:async()=>({sessions:[]}),roomLetters:()=>[]}),
      getCodex:()=>null,allowed:()=>true,scriptPath:join(workspaceDir,"exo-room.mjs"),
      resolveProject:async()=>({ok:true,workspaceDir,kernel:{
        getState:()=>({workspaceDir,blueprint:{nodes:[]}}),getChassis:()=>({timeline}),
      }}),
    });
    let room=open();
    const read=data=>room.run({workspaceDir,action:"history",actor,sessionId,...data});
    const seen=()=>events.filter(e=>e.data?.receipt?.autoRead).map(e=>e.data.messageId);
    const roster=await read({participantsOnly:true});
    assert.equal(roster.participantsOnly,true);
    assert.ok(roster.participants.some(p=>p.id===me));
    assert.equal("messages" in roster,false);
    assert.equal((await read({participantsOnly:true,sessionId:randomUUID()})).status,403);
    assert.equal((await read({threadId:"alpha",sessionId:randomUUID()})).status,403);
    for (const bad of [{threadId:""},{threadId:"alpha",messageId:"root"},
      {threadId:"alpha",sentRequestId:"request"},{participantsOnly:true,threadId:"alpha"},
      {participantsOnly:true,cursor:"invalid"},{participantsOnly:false}])
      assert.equal((await read(bad)).status,400);
    assert.deepEqual((await read({threadId:"missing"})).messages,[]);
    assert.deepEqual(seen(),[]);
    const recent=await read({threadId:"alpha"});
    assert.equal(recent.threadId,"alpha");
    const expected=Array.from({length:36},(_,i)=>"a-"+(i+2));
    assert.deepEqual(recent.messages.map(m=>m.id),expected);
    assert.ok(recent.messages.every(m=>m.replyTo==="root" && m.refMessageId==="root"));
    assert.deepEqual(seen(),expected);
    const cursor=recent.nextCursor;
    assert.ok(cursor);
    room=open();
    add("a-38","alpha");
    assert.equal((await read({cursor})).ok,false);
    assert.equal((await read({cursor,threadId:"beta"})).ok,false);
    const older=await read({cursor,threadId:"alpha"});
    assert.deepEqual(older.messages.map(m=>m.id),["a-0","a-1"]);
    assert.equal(older.nextCursor,undefined);
    assert.deepEqual(seen(),[...expected,"a-0","a-1"]);
    assert.equal((await read({messageId:"root"})).messages[0].id,"root");
    assert.deepEqual(seen(),[...expected,"a-0","a-1","root"]);
    const quick={action:"send",workspaceDir,replyTo:"a-0",text:"补一句",broadcast:false,requestId:"plain-reply"};
    const sent=await room.run(quick);
    assert.equal(sent.ok,true,sent.error);
    assert.equal((await room.run(quick)).replay,true);
    const resumed=await read({threadId:"alpha"});
    assert.equal(resumed.messages.at(-1).id,sent.message.id);
    assert.equal(resumed.messages.filter(m=>m.text==="补一句").length,1);
  } finally {
    rmSync(workspaceDir,{recursive:true,force:true});
  }
});
