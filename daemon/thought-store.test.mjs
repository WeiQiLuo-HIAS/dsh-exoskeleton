import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { topicStore } from "./thought-store.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("旧帖只读不改号，首次写入才获号。两个连接、事务回滚、物理行号变化都不改变同一帖的地址",()=>{
  const { DatabaseSync }=createRequire(import.meta.url)("node:sqlite");
  const home=mkdtempSync(join(tmpdir(),"thought-address-"));
  const dir=join(home,"thought");
  const edit=fn=>{
    const db=new DatabaseSync(join(dir,"topics.sqlite"));
    try { fn(db); } finally { db.close(); }
  };
  const a=topicStore(home), b=topicStore(home);
  try {
    mkdirSync(dir);
    edit(db=>{
      db.exec("CREATE TABLE topics(id TEXT PRIMARY KEY, updated TEXT, data TEXT NOT NULL)");
      db.prepare("INSERT INTO topics(rowid,id,updated,data) VALUES(77,?,?,?)")
        .run("legacy","2026-01-01",JSON.stringify({id:"legacy"}));
    });
    assert.equal(a.postRef(a.read("legacy")),undefined);
    assert.equal(a.postId("正式第 77 帖"),undefined);
    const create={author:"human",key:"new",digest:"one"};
    const first=a.transact("one",()=>({topic:{id:"one",postNo:77}}),create);
    assert.equal(a.postRef(first.topic),"正式第 1 帖");
    assert.equal(b.transact("duplicate",()=>assert.fail("重放不再新建"),create).topic.id,"one");
    const old=b.transact("legacy",topic=>({topic})).topic;
    assert.equal(b.postRef(old),"正式第 2 帖");
    // Fail after the number has been allocated and the topic written.
    assert.throws(()=>a.transact("rollback",()=>({topic:{id:"rollback"}}),
      {author:"human",key:"abort",digest:null}),/NOT NULL/i);
    assert.equal(b.postId("正式第 3 帖"),undefined);
    const next=b.transact("next",()=>({topic:{id:"next"}})).topic;
    assert.equal(b.postRef(next),"正式第 3 帖");
    a.transact("legacy",topic=>{topic.postNo=12;return {topic};});
    a.close();b.close();
    edit(db=>db.exec("UPDATE topics SET rowid=rowid+1000; VACUUM"));
    assert.deepEqual([first.topic,old,next].map(t=>a.postId(a.postRef(t))),["one","legacy","next"]);
    assert.equal(a.postRef(a.read("legacy")),"正式第 2 帖");
    for(const ref of ["试用第 2 帖","第 2 帖","正式第 02 帖","正式第 2 楼","正式第 1.5 帖","正式第 9007199254740992 帖",2])
      assert.equal(a.postId(ref),undefined);
  } finally {
    a.close();b.close();
    rmSync(home,{recursive:true,force:true,maxRetries:3});
  }
});
