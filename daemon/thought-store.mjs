import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

export const uid = () => randomUUID();
export const now = () => new Date().toISOString();
export const fingerprint = value => createHash("sha256").update(JSON.stringify(value,
  (_, v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v)).digest("hex");
export function requireThat(ok, message, code="invalid_input", status=400) {
  if (!ok) throw Object.assign(new Error(message), { errorCode: code, httpStatus: status });
}
export function chooseRecipient(message,candidates) {
  // Older command clients read only the text. New clients reuse to directly.
  const options=candidates.map(c=>c.label+(c.roomTitle?"（"+c.roomTitle+"）":"")+" "+JSON.stringify({to:c.to}));
  throw Object.assign(new Error(message+options.join("、")),{errorCode:"choose_recipient",httpStatus:409,candidates});
}
export function clean(raw, usage, max=16000) {
  requireThat(typeof raw==="string" && raw.trim() && raw.length<=max && !raw.includes("\0"),
    "请提供"+usage+"，最多 "+max+" 字。");
  return raw.trim();
}

// Single transaction for a post, its sequence and the caller's retry key.
// No network or model call takes place inside the transaction. Lazy loading
// keeps the normal daemon independent of an unopened discussion store.
export function topicStore(exoHome,{thoughtTrial=false}={}) {
  let db;
  const series=thoughtTrial?"试用":"正式";
  function open() {
    if (db) return db;
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
    const dir=join(exoHome,"thought");
    mkdirSync(dir,{recursive:true,mode:0o700});
    const conn=new DatabaseSync(join(dir,"topics.sqlite"));
    try {
      conn.exec(`PRAGMA busy_timeout=4000;
        CREATE TABLE IF NOT EXISTS topics(id TEXT PRIMARY KEY, updated TEXT, data TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS recent ON topics(updated DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS thought_post_no ON topics(json_extract(data,'$.postNo'));
        CREATE TABLE IF NOT EXISTS actions(author TEXT, rid TEXT, digest TEXT NOT NULL,
          topic TEXT NOT NULL, seq INTEGER, PRIMARY KEY(author,rid));`);
      db=conn;
      return db;
    } catch(e) {conn.close();throw e}
  }
  function read(id) {
    const row=open().prepare("SELECT data FROM topics WHERE id=?").get(id);
    return row && JSON.parse(row.data);
  }
  // A post number is only an address. The caller must still check access
  // to the resolved UUID, including current membership of the original room.
  function postRef(topic) {
    const n=topic?.postNo;
    if(Number.isSafeInteger(n)&&n>0)return series+"第 "+n+" 帖";
  }
  function postId(ref) {
    const m=typeof ref==="string"&&/^(正式|试用)第 *([1-9]\d{0,15}) *帖$/u.exec(ref);
    if(!m||m[1]!==series||!Number.isSafeInteger(Number(m[2])))return;
    return open().prepare("SELECT id FROM topics WHERE json_extract(data,'$.postNo')=?").get(Number(m[2]))?.id;
  }
  // Writes can also be made by the live host as external answers arrive.
  function transact(id, fn, request) {
    const conn=open();
    conn.exec("BEGIN IMMEDIATE");
    try {
      if (request) {
        const old=conn.prepare("SELECT digest,topic,seq FROM actions WHERE author=? AND rid=?")
          .get(request.author,request.key);
        if(old) {
          requireThat(old.digest===request.digest,"这个请求号已用于另一条内容，请核对原消息。","request_conflict",409);
          const topic=read(old.topic);
          conn.exec("COMMIT");
          return {topic,seq:old.seq,replay:true};
        }
      }
      const current=read(id);
      const originalNo=current?.postNo;
      const {topic,seq,unchanged=false,touch=true,...out}=fn(current);
      if(!unchanged) {
        // BEGIN IMMEDIATE serializes numbering. The store retains all posts.
        // A new post (or a legacy post on its first write) is numbered before
        // dispatch, independently of the list order and physical rowids.
        topic.postNo=originalNo??conn.prepare(
          "SELECT coalesce(max(json_extract(data,'$.postNo')),0)+1 AS n FROM topics").get().n;
        requireThat(postRef(topic),"未能核对帖号，请保留原帖。","invalid_post_number",409);
        if(touch)topic.updatedAt=now();
        conn.prepare("INSERT INTO topics(id,updated,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated, data=excluded.data")
          .run(id,topic.updatedAt,JSON.stringify(topic));
      }
      if(request)conn.prepare("INSERT INTO actions(author,rid,digest,topic,seq) VALUES(?,?,?,?,?)")
        .run(request.author,request.key,request.digest,id,seq??null);
      conn.exec("COMMIT");
      return {topic,seq,unchanged,...out};
    }catch(e){conn.exec("ROLLBACK");throw e}
  }
  function* all() {
    // Recovery can update a topic while listing. Do not hold an active iterator
    // across that second transaction or eagerly parse every archived post.
    for (const {id} of open().prepare("SELECT id FROM topics ORDER BY updated DESC, id").all())
      yield read(id);
  }
  // The composer only needs active links, not the text of every discussion.
  function sharing(hostId,sessionId) {
    return open().prepare(`
      SELECT t.id AS topicId, json_extract(t.data,'$.title') AS title,
             json_extract(d.value,'$.id') AS sourceId
      FROM topics t, json_each(t.data,'$.dialogues') d
      WHERE json_extract(d.value,'$.following')=1
        AND json_extract(d.value,'$.source.hostId')=?
        AND json_extract(d.value,'$.source.sessionId')=?
      ORDER BY t.updated DESC, t.id`).all(hostId,sessionId).map(row=>({...row}));
  }
  const receipt=(who,key)=>open().prepare("SELECT digest,topic,seq FROM actions WHERE author=? AND rid=?").get(who,key);
  return {read,transact,all,sharing,receipt,postRef,postId,close(){db?.close();db=undefined}};
}
