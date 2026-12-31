// Isolated project and real stdio/IPC. The receiver records attempts only.
// No installed host, plugin, desktop, network service or model is used.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { openClient } from "../../shells/codex/client.mjs";
import { startReceiver } from "../../shells/antigravity/sidecars/project-inbox/receiver.mjs";
import { startExoskeletonDaemon } from "../../daemon/server.mjs";
import { keyOf } from "../../daemon/project-room-feed.mjs";
const file=rel=>fileURLToPath(new URL("../../"+rel,import.meta.url));
export async function withRoomClients(run,{codexMobile}={}){
  const root=await realpath(await mkdtemp(join(tmpdir(),"exo-room-attn-")));
  const home=join(root,"home"),a=join(root,"A","同名"),b=join(root,"B","同名");
  const runtime=join(home,"runtime.json"),distDir=join(root,"dist");
  const clients=[],attempts=[],shared=randomUUID(),id=randomUUID();
  let daemon,receiver;
  const receiverState={timeout:false};
  try{
    for(const dir of [a,b,home])await mkdir(dir,{recursive:true});
    await build({entryPoints:[file("core/entry.ts")],outfile:join(distDir,"kernel.mjs"),bundle:true,
      target:"node24",platform:"node",format:"esm",external:["node:*"]});
    const boot=()=>startExoskeletonDaemon({host:"127.0.0.1",port:0,isolated:true,homeDir:home,workspaceDir:a,distDir,
      ...(codexMobile ? {codexMobile,agGeminiRoot:join(home,".gemini")} : {}),
      runtimeFilePath:runtime,legacyEndpointPath:null,discoveryPort:null,allowLiveHostDiscovery:false,
      disableHostProcessDiscovery:true,findCloudflaredFn:()=>null,frpOptions:{findFrpcFn:()=>""}});
    daemon=await boot();
    assert.ok(daemon.isIsolated && daemon.liveHostDiscoveryBlocked);
    assert.equal(new URL(daemon.origin).hostname,"127.0.0.1");
    receiver=await startReceiver({home,command:join(home,"never-run-this-fixture"),
      deliver:async(_,record)=>{
        attempts.push(record);
        return receiverState.timeout?{state:"unknown",reason:"host_timeout"}:{state:"accepted",reason:"agentapi_exit_0"};
      }});
    async function participant(actor,sid){
      const ag=actor==="antigravity";
      const env={[ag?"ANTIGRAVITY_CONVERSATION_ID":"CODEX_THREAD_ID"]:sid,EXOSKELETON_HOME:home,
        EXOSKELETON_RUNTIME_FILE:runtime,EXOSKELETON_WORKSPACE:a,EXOSKELETON_NO_AUTO_START:"1",
        EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY:"1",EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY:"0",
        HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,CODEX_HOME:join(home,".codex"),
        TMP:root,TEMP:root,TMPDIR:root,NODE_ENV:"test"};
      for(const k of ["windir","SystemRoot","SystemDrive","COMSPEC","PATHEXT"])if(process.env[k])env[k]=process.env[k];
      const c=await openClient({cwd:root,env,...(ag?{args:[file("shells/antigravity/server/mcp-server.mjs")]}:{})});
      clients.push(c);
      const run=async(action,args={},workspaceDir=a)=>{
        const result=await c.invoke("exo_organ",{op:"call",organId:"project-team",workspaceDir,action,args});
        return result.via==="hot_organ"?result.data:result;
      };
      return Object.assign(run,{id:keyOf(actor,sid),sid,client:c});
    }
    const from=await participant("codex",id),peer=await participant("codex",shared);
    const to=await participant("antigravity",shared),third=await participant("antigravity",randomUUID());
    return await run({a,b,home,daemon,attempts,receiverState,from,peer,to,third});
  }finally{
    for(const c of clients)await c.close();
    receiver?.close();
    await daemon?.close();
    await rm(root,{recursive:true,force:true,maxRetries:3});
  }
}
