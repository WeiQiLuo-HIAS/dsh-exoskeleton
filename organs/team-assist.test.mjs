// A disposable project, both source stdio clients and a fake catalogue/turn.
// Does not launch agy, an installed plugin, a remote host or a real account.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { startExoskeletonDaemon } from "../daemon/server.mjs";
import { openClient } from "../shells/codex/client.mjs";
import { projectKey } from "../shells/codex/runtime.mjs";
import { sha } from "../scripts/assist-protocol.mjs";
const { test }=process.env.VITEST ? await import("vitest") : await import("node:test");
const src=f=>new URL("../"+f,import.meta.url);
const file=f=>fileURLToPath(src(f));
const ref=t=>({ticketId:t.ticketId,ticketRef:t.ticketRef});
function child(script,args,body,env,cwd){
  return new Promise((resolve,reject)=>{
    const c=spawn(process.execPath,[script,...args],{stdio:["pipe","pipe","pipe"],env,cwd,windowsHide:true,timeout:30000});
    let stdout="",stderr="";
    c.stdout.setEncoding("utf8");c.stderr.setEncoding("utf8");
    c.stdout.on("data",s=>stdout+=s);
    c.stderr.on("data",s=>stderr+=s);
    c.once("error",reject);
    c.stdin.on("error",()=>{});
    c.once("close",code=>{
      if(code!==0)return reject(Error(stderr||"合成客户端未成功返回"));
      try{resolve(JSON.parse(stdout));}catch(e){reject(e);}
    });
    c.stdin.end(typeof body==="string"||Buffer.isBuffer(body)?body:JSON.stringify(body));
  });
}

async function exercise(){
  const root=await realpath(await mkdtemp(join(tmpdir(),"exo-team-assist-")));
  const home=join(root,"home"), ws=join(root,"one","试做项目"), other=join(root,"two","试做项目");
  const runtime=join(home,"runtime.json"),distDir=join(root,"dist"), agPath="shells/antigravity/server/mcp-server.mjs";
  const clients=[];
  let core;
  try{
    const cwd=join(root,"caller"), plugin=join(home,".gemini","config","plugins","exoskeleton-shell","server");
    for(const dir of [cwd,plugin,ws,other,join(home,"local"),join(home,"temp")])await mkdir(dir,{recursive:true});
    await writeFile(join(plugin,"mcp-server.mjs"),"import "+JSON.stringify(src(agPath).href)+";\n");
    const ids={codex:randomUUID(),antigravity:randomUUID()};
    function env(actor,id=ids[actor]){
      const safe={HOME:home,USERPROFILE:home,CODEX_HOME:join(home,".codex"),LOCALAPPDATA:join(home,"local"),
        TMP:join(home,"temp"),TEMP:join(home,"temp"),TMPDIR:join(home,"temp"),NODE_ENV:"test",
        EXOSKELETON_HOME:home,EXOSKELETON_RUNTIME_FILE:runtime,EXOSKELETON_WORKSPACE:ws,
        EXOSKELETON_NO_AUTO_START:"1",EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY:"1",EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY:"0"};
      for(const key of ["SystemRoot","SystemDrive","windir","COMSPEC","PATHEXT"])if(process.env[key])safe[key]=process.env[key];
      if(actor)safe[actor==="codex"?"CODEX_THREAD_ID":"ANTIGRAVITY_CONVERSATION_ID"]=id;
      return safe;
    }
    await build({entryPoints:[file("core/entry.ts")],bundle:true,platform:"node",format:"esm",
      target:"node24",external:["node:*"],outfile:join(distDir,"kernel.mjs")});
    core=await startExoskeletonDaemon({host:"127.0.0.1",port:0,isolated:true,distDir,homeDir:home,
      runtimeFilePath:runtime,workspaceDir:ws,legacyEndpointPath:null});
    assert.ok(core.isIsolated&&core.liveHostDiscoveryBlocked);
    assert.equal(new URL(core.origin).hostname,"127.0.0.1");
    async function stdio(actor){
      const client=await openClient({env:env(actor),cwd,...(actor==="antigravity"?{args:[file(agPath)]}:{})});
      clients.push(client);
      return async (action,args={},workspaceDir=ws)=>{
        const r=await client.invoke("exo_organ",{op:"call",organId:"project-team",workspaceDir,action,args});
        return r.via==="hot_organ"?r.data:r;
      };
    }
    const codex=await stdio("codex"),ag=await stdio("antigravity");
    const cli=(actor,action,p,script=file("scripts/exo-assist.mjs"))=>child(script,[action],p,env(actor),cwd);
    const help=await cli(null,"--help",{});
    assert.ok(["projectKey","requestId","ticketRef","directionRef"].every(f=>help.plan.includes(f)));
    assert.match(help.start,/one_text_turn/);
    assert.match(help.project,/align/);
    assert.match(help.readOnly,/不会启动/);
    for(const client of [codex,ag]){
      const guidance=await client("help");
      assert.match(guidance.assist,/exo-assist\.mjs.*assist_check/);
      assert.match(guidance.rooms,/participants\[\]\.address.*notify=.*一至四位.*回复默认不唤醒/);
    }
    await assert.rejects(cli(null,"plan","bad"),/JSON/);
    await assert.rejects(cli(null,"plan",Buffer.from([34,255,34])),/UTF-8/);
    await assert.rejects(cli(null,"plan","a".repeat(65537)),/参数过长/);
    await assert.rejects(child(file("scripts/exo-assist.mjs"),["plan","extra"],{},env(null),cwd),/动作名/);
    await assert.rejects(cli(null,"start",{actor:"codex"}));
    const direction=async (note,id)=>{
      const status=await codex("status");
      return codex("direction",{requestId:id,source:"direct-user",key:"试做",
        quote:note,summary:note,directionRef:status.directionRef,replaces:status.directions.find(d=>d.key==="试做")?.id});
    };
    async function work(where){
      const directionRef=(await codex("status",{},where)).directionRef;
      const put=(action,args)=>codex(action,{directionRef,...args},where);
      await put("commit",{node:{id:"trial",title:"合成自测",summary:"本机限定题面"},whyChanged:"隔离测试"});
      const {nodeRef}=await codex("resume",{nodeId:"trial"},where);
      const backlog=await put("dispatch",{nodeRef,nodeId:"trial",title:"试做测试",task:"仅作合成问题测试"});
      await assert.rejects(put("assist_check",ref(backlog)));
      const active=await put("start",ref(backlog));
      return {...ref(active),directionRef};
    }
    await direction("只准一次合成纯文本试做","direct-one");
    const current=await work(ws);
    const p={workspaceDir:ws,projectKey:projectKey(ws),...current,requestId:"from-codex",
      model:"demo-high",effort:"high",question:"合成题面\n只做文字判断"};
    const call=(c,args=current)=>c("assist_check",args);
    await assert.rejects(call(ag));
    await ag("align",{requestId:"align-ag",note:"核对方向",directionRef:current.directionRef});
    for(const [actor,c] of [["codex",codex],["antigravity",ag]]){
      const r=await call(c);
      assert.equal(r.eligible,true);assert.equal(r.launched,false);
      assert.equal(r.actorRef,sha(JSON.stringify([actor,ids[actor]])));
      assert.equal(r.workspaceDir,ws);
      assert.equal(r.action,"assist_check");
      assert.equal(r.ticketRef,p.ticketRef);
      assert.equal(r.directionRef,p.directionRef);
      assert.ok(!JSON.stringify(r).includes(ids[actor]));
      for(const delta of [{ticketRef:"e".repeat(24)},{directionRef:"e".repeat(24)}])
        await assert.rejects(call(c,{...current,...delta}));
    }
    const policy=async body=>{
      const r=await fetch(core.origin+"/api/exoskeleton/policies",{method:"POST",redirect:"error",
        headers:{"content-type":"application/json"},body:JSON.stringify(body)});
      assert.ok(r.ok);
      assert.equal((await r.json()).ok,true);
    };
    await policy({rule:{id:"fixture-pause",project:"试做项目",mode:"pause_project"}});
    await assert.rejects(call(codex),/暂停|策略/);
    await policy({action:"revoke_rule",ruleId:"fixture-pause"});
    assert.equal((await call(codex)).eligible,true);
    // Unmodified product entry. Both test launches stop at the installed-host
    // gate regardless of any system installation on the machine.
    for(const actor of ["codex","antigravity"])
      await assert.rejects(cli(actor,"plan",p),/只允许在本机正式客户端/);

    // Execute the unmodified CLI in a temporary module tree. Only the two
    // native-client operations are synthetic. Project checks use exo-team.
    const script=join(cwd,"exo-assist.mjs");
    await copyFile(file("scripts/exo-assist.mjs"),script);
    await writeFile(join(cwd,"assist-local.mjs"),"export {runAssist} from "+JSON.stringify(src("scripts/assist-local.mjs").href)+";\n");
    const hostURL=JSON.stringify(src("scripts/assist-host.mjs").href);
    const fixture=[
      "import {createTextHost,checkProject} from "+hostURL+";",
      "import {appendFile} from 'node:fs/promises';",
      "import {randomUUID} from 'node:crypto';",
      "export {checkProject};",
      "export const {ask,models}=createTextHost({locate:async()=>process.execPath,run:async(exe,args,o)=>{",
      "if(Object.keys(o.env).some(k=>/^(CODEX|ANTIGRAVITY|EXOSKELETON|DSH)/.test(k))) throw Error('identity');",
      "if(args[0]==='models')return {text:'demo-high\\tSynthetic\\n',exit:0};",
      "if(!JSON.parse(o.input).message.content.includes('合成题面'))throw Error('stdin');",
      "await appendFile(new URL('count.txt',import.meta.url),'1');",
      "const conversation_id=randomUUID();",
      "const send=(event,e)=>o.onLine(JSON.stringify({event,conversation_id,[event]:e}));",
      "send('init',{model:'demo-high',permission_mode:'request-review'});",
      "send('step_update',{step_type:'thinking',text:'private-trace'});",
      "send('result',{conversation_id,status:'SUCCESS',response:'合成公开答复',num_turns:1});",
      "return {exit:0};}});"
    ];
    await writeFile(join(cwd,"assist-host.mjs"),fixture.join("\n"));
    const count=()=>readFile(join(cwd,"count.txt"),"utf8");
    const before=await codex("status");
    for(const actor of ["codex","antigravity"]){
      const input={...p,requestId:"from-"+actor};
      const preview=await cli(actor,"plan",input,script);
      assert.equal(preview.state,"preview");assert.equal(preview.launched,false);
      assert.equal(preview.actor,actor);
      const go={...input,confirm:"one_text_turn",planRef:preview.planRef};
      const final=await cli(actor,"start",go,script);
      assert.equal(final.state,"answered");
      assert.equal(final.answer,"合成公开答复");
      assert.equal(final.readConfirmed,false);
      assert.equal(final.reviewed,false);
      const status={projectKey:p.projectKey,requestId:go.requestId};
      const receipt=await cli(actor,"status",status);
      assert.equal(receipt.launched,false);
      assert.equal(receipt.replay,true);
      assert.equal(receipt.answer,final.answer);
      assert.deepEqual(await cli(actor,"start",go,script),receipt);
      await assert.rejects(cli(actor==="codex"?"antigravity":"codex","status",status));
    }
    assert.equal(await count(),"11");
    const after=await codex("status");
    assert.equal(before.lastSeq,after.lastSeq);assert.equal(before.directionRef,after.directionRef);
    assert.equal((await codex("resume",{ticketId:p.ticketId})).ticket.ticketRef,p.ticketRef);
    const pending={...p,requestId:"waiting"};
    const preview=await cli("codex","plan",pending,script);
    const go={...pending,confirm:"one_text_turn",planRef:preview.planRef};
    await writeFile(join(ws,"demo.txt"),"version1");
    const submitted=await codex("submit",{...current,deliverables:["demo.txt"],deliveryVersion:"v1",
      usageGuide:"打开合成文件，核对内容及版本。"});
    await assert.rejects(cli("codex","start",go,script));
    await assert.rejects(call(codex));
    const fresh={...ref(submitted),directionRef:current.directionRef};
    assert.equal((await call(ag,fresh)).eligible,true);
    const review={...pending,...fresh};
    const check=await cli("codex","plan",review,script);
    await writeFile(join(ws,"demo.txt"),"changed");
    await assert.rejects(call(ag,fresh));
    await writeFile(join(ws,"demo.txt"),"version1");
    await direction("换方向后旧预览失效","direct-two");
    await assert.rejects(cli("codex","start",{...review,planRef:check.planRef,confirm:"one_text_turn"},script));
    await assert.rejects(call(codex,{...fresh,directionRef:(await codex("status")).directionRef}));
    assert.equal(await count(),"11");
    const empty=await work(other);
    assert.equal(empty.ticketId,current.ticketId);
    assert.notEqual(empty.ticketRef,current.ticketRef);
    await assert.rejects(codex("assist_check",empty,other),/方向.*align/);
    await assert.rejects(cli("codex","plan",{...p,...empty,requestId:"unbound",workspaceDir:other,
      projectKey:projectKey(other)},script),/direction.*align/);
    await codex("direction",{requestId:"other-one",source:"direct-user",key:"试做",quote:"另一项目授权",
      summary:"另一项目授权",directionRef:empty.directionRef},other);
    const otherRef=(await codex("status",{},other)).directionRef;
    assert.equal((await codex("assist_check",{...empty,directionRef:otherRef},other)).eligible,true);
    await assert.rejects(codex("assist_check",{...current,directionRef:otherRef},other),/工单/);
    await assert.rejects(cli("codex","plan",{...p,...empty,directionRef:otherRef,requestId:"wrong-project",
      workspaceDir:other},script),/项目指纹/);
    assert.equal(await count(),"11");
  }finally{
    for(const client of clients)await client.close();
    await core?.close();
    await rm(root,{recursive:true,force:true,maxRetries:3});
  }
}
const name="真实隔离中枢与双端 stdio 核对试做、方向、版本、暂停、原号回读及 CLI";
if(process.env.VITEST)test(name,exercise,90000);
else test(name,{timeout:90000},exercise);
