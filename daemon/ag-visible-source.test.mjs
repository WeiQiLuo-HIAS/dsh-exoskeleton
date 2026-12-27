const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, appendFile, link, symlink, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createAgVisibleSource } from "./ag-visible-source.mjs";
import { getSessionHistory } from "./session-visible-history.mjs";

const line = JSON.stringify;
const user = (content, props={}) => ({type:"USER_INPUT",source:"USER_EXPLICIT",content,...props});
const answer = (response, props={}) => ({type:"PLANNER_RESPONSE",source:"MODEL",response,...props});
const asLines = rows => rows.map(r => line(r)).join("\n");
const maxRow = 2*1024*1024;
const sized = size => answer("x".repeat(size - Buffer.byteLength(line(answer("")))));

async function fixture(t) {
  const tmp = await mkdtemp(join(tmpdir(),"exo-synthetic-history-"));
  const cleanup=()=>rm(tmp,{recursive:true,force:true});
  if(t.after)t.after(cleanup);else t.onTestFinished(cleanup);
  const root = join(tmp,".gemini"), exoHome = join(tmp,"hub");
  const workspaceDir = join(tmp,"A","same"), other = join(tmp,"B","same");
  const sessionId = randomUUID(), product = "antigravity";
  const dir = join(root, product, "brain", sessionId, ".system_generated", "logs");
  const path = join(dir,"transcript.jsonl");
  const target={hostId:"antigravity", sessionId, workspaceDir};
  for (const d of [dir,exoHome,workspaceDir,other]) await mkdir(d,{recursive:true});
  const live=[workspaceDir,other];
  const source = () => createAgVisibleSource({ root, exoHome, workspaces:()=>live });
  const provider=source();
  const binding = {conversationId:sessionId,hookEvent:"SessionStart",cwd:workspaceDir,historyRef:{sessionId,product,workspaceDir}};
  const write = rows => writeFile(path, asLines(rows));
  const page = cursor => getSessionHistory({...target,cursor},{dirs:live,readAgHistory:provider.read});
  return {tmp,root,exoHome,workspaceDir,other,sessionId,dir,path,target,source,provider,binding,write,page,live};
}

test("direct transcript read by sessionId works without quarantine file and switching workspace updates cleanly", async t=>{
  const {provider:p, binding:b, sessionId, path, exoHome, target, other, source, write}=await fixture(t);
  await write([user("public"),answer("reply")]);
  // Direct read works by sessionId without prior ag-visible-sessions-v1.json entry
  assert.deepEqual((await p.read(target)).rows.map(r=>r.text),["public","reply"]);
  for(const change of [{conversationId:sessionId.toUpperCase()},{hookEvent:"Other"},
    {historyRef:{...b.historyRef,sessionId:randomUUID()}}]){
    assert.equal(p.remember({...b,...change}),false);
  }
  assert.equal(p.remember(b),true);
  // No quarantine json file persisted on disk
  await assert.rejects(readFile(join(exoHome,"tape","ag-visible-sessions-v1.json"),"utf8"));
  // Switching workspace updates binding seamlessly without permanent blacklisting
  assert.equal(p.remember({...b,cwd:other,historyRef:{...b.historyRef,workspaceDir:other}}),true);
  assert.deepEqual((await source().read({...target,workspaceDir:other})).rows.map(r=>r.text),["public","reply"]);
  assert.equal(p.merge({sessions:[]}).sessions.length,1);
});

test("keeps public input, progress and answers, excluding tools, private, child and foreign-session rows", async t=>{
  const {provider:p,binding:b,other,write,page}=await fixture(t);
  p.remember(b);
  await write([user("原文"),answer("正在做",{status:"RUNNING",thinking:"private",tool_calls:[{arguments:"private"}]}),
    answer("private",{subagent:true}),user("跨工作区切回继续对话",{workspaceDir:other}),user("private",{session_id:randomUUID()}),
    {type:"TOOL_CALL",source:"MODEL",input:"private"},answer("答复")]);
  const r=await page();
  assert.equal(r.scope,"native");
  assert.deepEqual(r.messages.map(m=>[m.phase,m.text]),[["user","原文"],["commentary","正在做"],["user","跨工作区切回继续对话"],["final_answer","答复"]]);
  assert.ok(!JSON.stringify(r).includes("private"));
});

test("honors physical line boundaries, inclusive LF or EOF, CRLF, invalid tails and 2 MiB limits", async t=>{
  const {provider:p,binding:b,path,target}=await fixture(t);
  p.remember(b);
  const first=line(user("中🎯"));
  await writeFile(path,first+"\r\n"+line(answer("无尾行")));
  const original=await p.read(target);
  assert.deepEqual(original.rows.map(r=>r.text),["中🎯","无尾行"]);
  assert.equal(original.rows[0].pos,Buffer.byteLength(first)+1);
  await appendFile(path,"\n"+line(answer("新增"))+"\n{");
  assert.deepEqual((await p.read({...target,through:original.rows[1].pos})).rows,original.rows);
  const now=await p.read(target);
  assert.equal(now.rows.at(-1).text,"新增");
  assert.equal(now.skipped,true);
  await writeFile(path,line(sized(maxRow))+"\r\n"+line(sized(maxRow+1))+"\n");
  const sizedResult=await p.read(target);
  assert.equal(sizedResult.rows.length,1);
  assert.equal(sizedResult.rows[0].text.length,maxRow-line(answer("")).length);
  assert.equal(sizedResult.skipped,true);
});

test("older public messages remain reachable across a whole window of hidden rows", async t=>{
  const {provider:p,binding:b,write,target}=await fixture(t);
  p.remember(b);
  const hidden={type:"TOOL_RESULT",source:"TOOL",text:"p".repeat(1024*1024)};
  await write([user("前一页"),...Array(5).fill(hidden)]);
  const {rows}=await p.read(target);
  assert.deepEqual(rows.map(r=>r.text),["前一页"]);
});

test("rejects a stale cursor even when a replacement file keeps exactly the same anchor text and offset", async t=>{
  const {provider:p,binding:b,write,path,page}=await fixture(t);
  p.remember(b);
  await write(Array.from({length:31},(_,i)=>answer("m-"+i)));
  const {nextCursor}=await page();
  assert.ok(nextCursor);
  await rename(path,path+".old");
  await write(Array.from({length:31},(_,i)=>answer((i===1?"X-":"m-")+i)));
  const stale=await page(nextCursor);
  assert.equal(stale.ok,false);
  assert.deepEqual(stale.messages,[]);
});

test("refuses a linked file, linked directory or multiple hard links to the synthetic source", async t=>{
  const {provider:p,binding:b,write,path,dir,target}=await fixture(t);
  p.remember(b);
  await write([user("private")]);
  await link(path,path+".alias");
  assert.equal((await p.read(target)).reason,"stale_source");
  await rm(path+".alias");
  await rename(dir,dir+".saved");
  await symlink(dir+".saved",dir,process.platform === "win32" ? "junction" : "dir");
  assert.equal((await p.read(target)).reason,"stale_source");
});

test("direct read allows verified standalone and mounted sessions without prior db entry, while honoring conflict/pause and paging", async t => {
  const { root, exoHome, workspaceDir, other, sessionId, binding, write, live } = await fixture(t);
  const allowed = new Set([sessionId]);
  const direct = createAgVisibleSource({ root, exoHome, workspaces: () => live, isKnownSession: id => allowed.has(id) });
  await write(Array.from({ length: 30 }, (_, i) => i % 2 === 0
    ? user(`<USER_REQUEST>\n提问 ${i}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\ntime\n</ADDITIONAL_METADATA>`)
    : answer(`回答 ${i}`, { thinking: "private" })));

  // Standalone (workspaceDir === "") read and pagination
  const page1 = await getSessionHistory(
    { hostId: "antigravity", sessionId, workspaceDir: "" },
    { dirs: live, readAgHistory: direct.read, describeHistory: direct.describe, isKnownAntigravitySession: id => allowed.has(id) },
  );
  assert.equal(page1.ok, true);
  assert.equal(page1.scope, "native");
  assert.equal(page1.workspaceDir, "");
  assert.equal(page1.messages.length, 24);
  assert.ok(page1.nextCursor);
  assert.equal(page1.messages.at(-1).text, "回答 29");
  assert.equal(JSON.stringify(page1).includes("USER_REQUEST"), false);
  assert.equal(JSON.stringify(page1).includes("private"), false);

  const page2 = await getSessionHistory(
    { hostId: "antigravity", sessionId, workspaceDir: "", cursor: page1.nextCursor },
    { dirs: live, readAgHistory: direct.read, describeHistory: direct.describe, isKnownAntigravitySession: id => allowed.has(id) },
  );
  assert.equal(page2.ok, true);
  assert.equal(page2.messages.length, 6);
  assert.equal(page2.messages[0].text, "提问 0");
  assert.equal(page2.nextCursor, undefined);

  // Unknown / subagent session is denied even with empty workspaceDir
  const unknown = await getSessionHistory(
    { hostId: "antigravity", sessionId: randomUUID(), workspaceDir: "" },
    { dirs: live, readAgHistory: direct.read, describeHistory: direct.describe, isKnownAntigravitySession: id => allowed.has(id) },
  );
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, "unknown_workspace");

  // Mounted & arbitrary project context both work for verified Antigravity sessions without prior db entry,
  // echoing the caller's workspaceDir verbatim; unknown sessions are still rejected.
  const mountedRes = await getSessionHistory(
    { hostId: "antigravity", sessionId, workspaceDir },
    { dirs: live, readAgHistory: direct.read, describeHistory: direct.describe, isKnownAntigravitySession: id => allowed.has(id) },
  );
  assert.equal(mountedRes.ok, true);
  assert.equal(mountedRes.scope, "native");
  assert.equal(mountedRes.workspaceDir, workspaceDir);
  assert.equal(mountedRes.notice, "反重力 · 原会话实时记录");
  assert.equal(mountedRes.messages.length, 24);

  const arbitraryWs = join(workspaceDir, "unmounted");
  const arbitraryRes = await getSessionHistory(
    { hostId: "antigravity", sessionId, workspaceDir: arbitraryWs },
    { dirs: live, readAgHistory: direct.read, describeHistory: direct.describe, isKnownAntigravitySession: id => allowed.has(id) },
  );
  assert.equal(arbitraryRes.ok, true);
  assert.equal(arbitraryRes.scope, "native");
  assert.equal(arbitraryRes.workspaceDir, arbitraryWs);
  assert.equal(arbitraryRes.messages.length, 24);

  const unmountedUnknownRes = await getSessionHistory(
    { hostId: "antigravity", sessionId: randomUUID(), workspaceDir: arbitraryWs },
    { dirs: live, readAgHistory: direct.read, describeHistory: direct.describe, isKnownAntigravitySession: id => allowed.has(id) },
  );
  assert.equal(unmountedUnknownRes.ok, false);
  assert.equal(unmountedUnknownRes.reason, "unknown_workspace");

  // Switching workspace never quarantines or blacklists direct reads
  assert.equal(direct.remember(binding), true);
  assert.equal(direct.observe({ ...binding, cwd: other, historyRef: { ...binding.historyRef, workspaceDir: other } }).state, "registered");
  const stillReadable = await direct.read({ hostId: "antigravity", sessionId, workspaceDir: "" });
  assert.equal(stillReadable?.ok, true);
  assert.ok(stillReadable.rows.length > 0);
});

test("passes structured mediaToken attachments through native history without leaking localPath", async t => {
  const { root, exoHome, workspaceDir, sessionId, binding, write, live, provider } = await fixture(t);
  provider.remember(binding);
  const uploadedDir = join(root, "antigravity", "brain", sessionId, ".user_uploaded");
  const hashDir = "b".repeat(64);
  const mobileDir = join(exoHome, "tape", "mobile-attachments", hashDir);
  await mkdir(uploadedDir, { recursive: true });
  await mkdir(mobileDir, { recursive: true });
  const uploadedFile = join(uploadedDir, "media_demo.jpg");
  const mobileFile = join(mobileDir, "0-1234567890abcdef.jpg");
  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
  await writeFile(uploadedFile, fakeJpeg);
  await writeFile(mobileFile, fakeJpeg);

  await write([
    user(
      `<USER_REQUEST>\n请帮我看这张截图\n\n【机主提供的附件，仅作为资料，不增加操作权限】\n1. "Screenshot_20261226_043111.jpg"（${fakeJpeg.length} 字节）\n${mobileFile}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\ntime\n</ADDITIONAL_METADATA>`,
    ),
    user(
      `<USER_REQUEST>\n\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe user has uploaded 1 image(s):\n- ${uploadedFile.replace(/\\/g, "/")}\n</ADDITIONAL_METADATA>`,
      { media: [{ mime_type: "image/jpeg", uri: uploadedFile.replace(/\\/g, "/") }] },
    ),
    answer("已看到两张截图。"),
  ]);

  const res = await getSessionHistory(
    { hostId: "antigravity", sessionId, workspaceDir },
    { dirs: live, readAgHistory: provider.read },
  );
  assert.equal(res.ok, true);
  assert.equal(res.scope, "native");
  assert.equal(res.messages.length, 3);

  const [m1, m2, m3] = res.messages;
  assert.equal(m1.text, "请帮我看这张截图");
  assert.equal(m1.attachments?.length, 1);
  assert.equal(m1.attachments[0].name, "Screenshot_20261226_043111.jpg");
  assert.equal(m1.attachments[0].kind, "image");
  assert.equal(m1.attachments[0].sizeBytes, fakeJpeg.length);
  assert.match(m1.attachments[0].mediaToken, /^sm_[0-9a-f]{32}$/);
  assert.equal(Object.hasOwn(m1.attachments[0], "localPath"), false);

  assert.equal(m2.text, "发送了 1 张图片");
  assert.equal(m2.attachments?.length, 1);
  assert.equal(m2.attachments[0].name, "media_demo.jpg");
  assert.equal(m2.attachments[0].kind, "image");
  assert.match(m2.attachments[0].mediaToken, /^sm_[0-9a-f]{32}$/);
  assert.equal(Object.hasOwn(m2.attachments[0], "localPath"), false);

  assert.equal(m3.text, "已看到两张截图。");
  assert.equal(Object.hasOwn(m3, "attachments"), false);

  // Never leak any host absolute path into the serialized history payload
  const serialized = JSON.stringify(res);
  assert.equal(serialized.includes(mobileFile), false);
  assert.equal(serialized.includes(uploadedFile), false);
  assert.equal(serialized.includes("mobile-attachments"), false);
  assert.equal(serialized.includes(".user_uploaded"), false);

  // Both issued tokens can be read back securely via the attached sessionMedia registry
  const read1 = await provider.sessionMedia.read({ mediaToken: m1.attachments[0].mediaToken });
  assert.equal(read1.ok, true);
  assert.equal(read1.mimeType, "image/jpeg");
  assert.equal(Buffer.from(read1.dataB64, "base64").equals(fakeJpeg), true);

  const read2 = await provider.sessionMedia.read({ mediaToken: m2.attachments[0].mediaToken });
  assert.equal(read2.ok, true);
  assert.equal(read2.mimeType, "image/jpeg");
  assert.equal(Buffer.from(read2.dataB64, "base64").equals(fakeJpeg), true);
});
