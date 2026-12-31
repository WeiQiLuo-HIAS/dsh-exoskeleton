// Validate the real CLI, including its stdio boundary. A loopback stub only
// captures requests so this suite cannot ever invite, send or wake an agent.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const script = fileURLToPath(new URL("./exo-room.mjs", import.meta.url));
const teamScript = fileURLToPath(new URL("./exo-team.mjs", import.meta.url));

async function check() {
  const root = await realpath(tmpdir()), home = await mkdtemp(join(root, "exo-room-cli-"));
  const runtime = join(home, "runtime.json"), codex = randomUUID(), ag = randomUUID(), seen = [];
  const supported = {customGroupId:true,sentRequestId:true,projectAddresses:true,roomDetail:true,
    to:true,mentionTargets:true,autoReplyTarget:true,attachments:true,keepWorking:true,done:true};
  let origin, protocol = supported;
  const server = createServer(async (req, res) => {
    const send = x => res.end(JSON.stringify(x));
    if (req.url === "/health" && req.method === "GET") return send({ ok: true, pid: process.pid, origin });
    let raw = ""; req.setEncoding("utf8");
    for await (const chunk of req) raw += chunk;
    const d = JSON.parse(raw);
    seen.push({ method: req.method, path: req.url, ...d });
    const team = req.url==="/api/exoskeleton/organ/call";
    if (team && d.action==="help") return send({ok:true,via:"hot_organ",organId:d.organId,action:d.action,
      workspaceDir:d.workspaceDir,data:{roomProtocol:protocol}});
    const args = team ? d.args : d;
    if (args.cursor === "denied") { res.statusCode = 403; return send({ ok: false, error: "非成员" }); }
    if (!team && d.action === "pending") {
      return send({
        ok: true,
        count: 2,
        totalCount: 2,
        unrepliedCount: 2,
        items: [
          { index: 1, messageId: "m-new", workspaceDir: "@all", roomTitle: "总群", from: "机主", preview: "最新话题B", replied: false },
          { index: 2, messageId: "m-old", workspaceDir: "group-ab12cd34", roomTitle: "测试群", from: "Codex", preview: "较早话题A", replied: false },
        ],
      });
    }
    const workspaceDir = args.cursor==="wrong" ? "@all" : args.groupId || d.workspaceDir;
    const targetIds = args.notify?.recipients.map(r=>({id:r.id})) || [];
    const room = {ok:true,workspaceDir,message:{id:"m123",targets:targetIds},
      ...(args.messageId?{messages:[{id:args.messageId==="wrong-id"?"else":args.messageId}]}:{}),
      ...(args.sentRequestId?{sentRequestId:args.sentRequestId,messages:[{id:"m123",self:args.sentRequestId!=="wrong-sender"}]}:{})};
    send(team ? {ok:true,via:"hot_organ",organId:d.organId,action:d.action,workspaceDir:d.workspaceDir,
      data:{actor:d.actor,workspaceDir:d.workspaceDir,room}} : room);
  });
  const base = { HOME: home, USERPROFILE: home, EXOSKELETON_HOME: home, CODEX_HOME: join(home, "codex"),
    EXOSKELETON_WORKSPACE: home, EXOSKELETON_RUNTIME_FILE: runtime,
    EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY: "0", EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "1" };
  for (const k of ["SystemRoot", "COMSPEC", "Path", "TEMP", "TMP"]) if (process.env[k]) base[k] = process.env[k];
  const cli = (cmd, body, env = { CODEX_THREAD_ID: codex }) => new Promise((resolve, reject) => {
    const entry=cmd.startsWith("room_") ? teamScript : script;
    const proc = spawn(process.execPath, [entry, cmd], { env: { ...base, ...env }, cwd: root, windowsHide: true,
      shell: false, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    proc.stdout.on("data", c => { out += c; });
    proc.stderr.on("data", c => { err += c; });
    proc.stdin.on("error", () => {});
    proc.once("error", reject);
    proc.once("close", code => resolve({ code, out, err }));
    proc.stdin.end("\uFEFF" + JSON.stringify(body));
  });
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = "http://127.0.0.1:" + server.address().port;
    await writeFile(runtime, JSON.stringify({ pid: process.pid, origin }));
    const read = { workspaceDir: home };
    const write = { ...read, text: "群讨论\n    代码", requestId: "r1" };
    const address = {id:"p-"+"a".repeat(22),ref:"f".repeat(32)};
    const notify = {mode:"insert",recipients:[address]};
    const custom = {workspaceDir:"group-ab12cd34",projectDir:home};
    for (const [cmd, body, env] of [
      ["history", read, {}], ["history", read, { CODEX_THREAD_ID: codex, ANTIGRAVITY_CONVERSATION_ID: ag }],
      ["history", {}], ["send", { ...write, actor: "human" }], ["projects", { sessionId: ag }],
      ["history",{...read,messageId:""}], ["history",{...read,messageId:"m1",cursor:"p1"}],
      ["history",{...read,sentRequestId:"r1",cursor:"p1"}], ["history",{...read,sentRequestId:"r1",messageId:"m1"}],
      ["room_history",{...read,roomId:custom.workspaceDir}], ["room_send",{...write,roomId:custom.workspaceDir}],
      ["room_history",{...read,sentRequestId:"r1",messageId:"m1"}], ["room_send",{...write,sentRequestId:"r1"}],
      ["send",{...write,sessionId:ag,notify}], ["send",{...write,notify:{...notify,recipients:[{...address,sessionId:ag}]}}],
      ["send",{...write,workspaceDir:"@all",notify}], ["send",{...write,workspaceDir:custom.workspaceDir,notify}],
      ["send",{...write,projectDir:home,notify}], ["send",{...write,notify:{mode:"queue",recipients:[address]}}],
      ["join", { ...read, participantId: "member1" }], ["send", { ...write, targets: ["a"] }],
      ["reply", { ...write, index: 0 }], ["reply", { ...write, replyTo: "m1", index: 1 }],
      ["pending", { limit: 0 }], ["ack", { ...read, summary: "x" }], ["send", { ...write, text: "a".repeat(6001) }],
    ]) assert.notEqual((await cli(cmd, body, env)).code, 0, cmd);
    assert.equal(seen.length, 0);
    // No room call is safe after a missing capability. The old project-team
    // implementation silently substituted the default room or the first page.
    for (const [cmd,body,available,missing] of [
      ["send",{...write,...custom,notify},undefined,"groupId"],
      ["history",{...read,sentRequestId:"r1"},undefined,"sentRequestId"],
      ["room_history",{...read,sentRequestId:"r1"},undefined,"sentRequestId"],
      ["room_send",{...write,groupId:custom.workspaceDir},{customGroupId:"true"},"groupId"],
      ["history",{...custom,sentRequestId:"r1"},{customGroupId:true},"sentRequestId"],
      ["send",{...write,...custom,notify},{customGroupId:true},"notify"],
      ["send",{...write,notify},{...supported,projectAddresses:false},"notify"],
    ]) {
      protocol=available;
      const before=seen.length;
      const refused=await cli(cmd,body);
      assert.notEqual(refused.code,0);
      assert.match(refused.err,new RegExp(missing));
      assert.deepEqual(seen.slice(before).map(r=>r.action),["help"]);
    }
    protocol=supported;
    const original=await cli("room_history",{...read,groupId:custom.workspaceDir,sentRequestId:"r1"});
    assert.equal(original.code,0,original.err);
    assert.equal(JSON.parse(original.out).room.sentRequestId,"r1");
    assert.deepEqual(seen.at(-1).args,{groupId:custom.workspaceDir,sentRequestId:"r1"});
    assert.notEqual((await cli("room_history",{...read,sentRequestId:"wrong-sender"})).code,0);
    const help=JSON.parse((await cli("--help",{})).out);
    assert.match(help.scope,/group-/);
    assert.match(help.enter,/align/);
    assert.match(help.notify,/notify.mode=insert/);
    for (const [cmd, body] of [["projects", {}], ["history", { workspaceDir: "@all", cursor: "c10" }],
      ["history",{workspaceDir:"group-ab12cd34",messageId:"m2"}],
      ["reply",{...write,workspaceDir:"group-ab12cd34",replyTo:"m2",requestId:"custom-reply"}],
      ["history",custom], ["send",{...write,...custom,notify}], ["history",{...custom,sentRequestId:"r1"}],
      ["history",{...read,sentRequestId:"r1"}], ["send",{...write,notify,directionRef:"verified"}],
      ["reply",{...write,notify,replyTo:"m1",requestId:"r-addressed-reply"}],
      ["history",{...read,messageId:"m1"}], ["context", read], ["send", write], ["reply", { ...write, replyTo: "m1", requestId: "r2" }],
      ["ack", { ...read, messageId: "m1", summary: "已核对", requestId: "r3" }]]) {
      const byAg = cmd === "reply" || cmd === "ack";
      const r = await cli(cmd, body, byAg ? { ANTIGRAVITY_CONVERSATION_ID: ag } : { CODEX_THREAD_ID: codex });
      assert.equal(r.code, 0, r.err);
      assert.ok(JSON.parse(r.out).ok);
      const identity={actor:byAg?"antigravity":"codex",sessionId:byAg?ag:codex};
      const action=cmd==="reply"?"send":cmd;
      const expectedBody = cmd === "reply"
        ? { ...body, ...(!body.notify ? { autoReplyTarget: true } : {}), keepWorking: true }
        : body;
      if(expectedBody.workspaceDir===home || expectedBody.projectDir) {
        const {workspaceDir,projectDir,...args}=expectedBody;
        assert.deepEqual(seen.at(-1),{method:"POST",path:"/api/exoskeleton/organ/call",...identity,
          workspaceDir:home,organId:"project-team",action:"room_"+action,args:projectDir?{...args,groupId:workspaceDir}:args});
      } else assert.deepEqual(seen.at(-1), {method:"POST",path:"/api/exoskeleton/project-room",...expectedBody,action,...identity});
    }
    assert.notEqual((await cli("history", { ...read, cursor: "wrong" })).code, 0);
    assert.notEqual((await cli("history", { ...read, messageId: "wrong-id" })).code, 0);
    assert.notEqual((await cli("history", { ...read, sentRequestId:"wrong-sender" })).code, 0);
    assert.match((await cli("history", { ...read, cursor: "denied" })).err, /非成员/);
    // Zero-config pending & auto-reply without replyTo/workspaceDir/requestId
    const pend = await cli("pending", {}, { ANTIGRAVITY_CONVERSATION_ID: ag });
    assert.equal(pend.code, 0, pend.err);
    assert.equal(JSON.parse(pend.out).items.length, 2);
    const autoNew = await cli("reply", { text: "直接回最新话题" }, { ANTIGRAVITY_CONVERSATION_ID: ag });
    assert.equal(autoNew.code, 0, autoNew.err);
    assert.equal(JSON.parse(autoNew.out).repliedTo.messageId, "m-new");
    assert.equal(seen.at(-1).replyTo, "m-new");
    assert.equal(seen.at(-1).workspaceDir, "@all");
    const autoOld = await cli("reply", { index: 2, text: "精准回旧话题" }, { ANTIGRAVITY_CONVERSATION_ID: ag });
    assert.equal(autoOld.code, 0, autoOld.err);
    assert.equal(JSON.parse(autoOld.out).repliedTo.messageId, "m-old");
    assert.equal(seen.at(-1).replyTo, "m-old");
    assert.equal(seen.at(-1).workspaceDir, "group-ab12cd34");
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    if (dirname(home) === root) await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
}
const label = "原会话命令行限定本机、所属群和宿主，支持发布、回复和签收，拒绝冒名或邀请";
if (process.env.VITEST) test(label, check, 45000);
else test(label, { timeout: 45000 }, check);
