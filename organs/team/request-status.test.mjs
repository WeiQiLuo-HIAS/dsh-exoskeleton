import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TimelineStore } from "../../core/timeline.ts";
import { call } from "../../shells/codex/adapter.mjs";
import { createProjectTeamOrgan, teamReadOnly } from "../project-team.mjs";
import { projectTeam } from "./coordination.mjs";
import { applyPlan } from "./participation.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const actor = "codex", sessionId = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
async function fixture(run) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "request-status-")));
  const ws = join(dir,"a","same"), second = join(dir,"b","same");
  const file = join(ws,".workbench","timeline.jsonl");
  const original = process.env.CODEX_THREAD_ID;
  try {
    for (const path of [ws, second]) mkdirSync(path, {recursive:true});
    const timeline = new TimelineStore(file);
    const foreign = new TimelineStore(join(second,".workbench","timeline.jsonl"));
    let writes = 0, calls = 0, sealed = false;
    const organ = createProjectTeamOrgan({
      version:"test", getOrigin:() => "http://127.0.0.1:1",
      allowWrite:() => { assert.equal(sealed,false); writes++; return {allowed:true}; },
      emit:() => { assert.equal(sealed,false); },
      getRelay:() => ({projectOriginal:q => q.all ? [] : null, projectInbox:() => { assert.equal(sealed,false); return []; }}),
    });
    const invoke = (action,input,opts={}) => {
      const workspaceDir = opts.workspaceDir ?? ws;
      const log = opts.timeline || (workspaceDir === second ? foreign : timeline);
      const kernel = { getChassis:() => ({timeline:log}), getState:() => {
        assert.equal(sealed,false);
        return {workspaceDir,blueprint:{nodes:[]}};
      }};
      return organ.invoke(action, input, { workspaceDir, requestedWs:workspaceDir,
        actor, sessionId, kernel, ...opts });
    };
    const query = (requestId, operation, opts) => invoke("request_status", {requestId,operation}, opts);
    const direction = (id) => invoke("direction", {requestId:id, directionRef:projectTeam(timeline,ws).ref,
      key:id, source:"direct-user", quote:"合成方向", summary:"隔离样例"});
    const save = (action,requestId,result,work) => applyPlan({
      ws, actor, sessionId, timeline, team:projectTeam(timeline,ws)
    },action,{requestId}, async () => {calls++; return result;},work);
    const readOnly = async fn => {
      const previous = readFileSync(file), before = {writes,calls};
      sealed = true;
      try { await fn(); }
      finally {
        sealed = false;
        assert.deepEqual({writes,calls},before);
        assert.deepEqual(readFileSync(file),previous);
      }
    };
    process.env.CODEX_THREAD_ID = sessionId;
    await run({ws,second,file,timeline,query,invoke,save,direction,readOnly});
  } finally {
    if (original === undefined) delete process.env.CODEX_THREAD_ID;
    else process.env.CODEX_THREAD_ID = original;
    rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }
}

test("real ticket, blueprint and coordination receipt writers are queryable by the original session after restart", () =>
  fixture(async ({ws,file,timeline,save,invoke,query,readOnly}) => {
    assert.ok(teamReadOnly.has("request_status"));
    const t = await save("submit","work",{ticketId:"T-0008",deliveryVersion:"V4",column:"in-review",
      invitation:{deliveryId:"SD-001",message:"should stay private"}},true);
    const p = await save("commit","plan",{node:{id:"n8"},nodeRef:"node-R"});
    const c = await invoke("discuss",{requestId:"talk",note:"should stay private",directionRef:projectTeam(timeline,ws).ref});
    const restarted = new TimelineStore(file);
    const old = {readAll:() => restarted.readAll()};
    await readOnly(async () => {
      for (const [id,action,ref,kind] of [["work","submit",t.receiptId,"ticket"],["plan","commit",p.receiptId,"blueprint"],
        ["talk","discuss",c.id,"coordination"]]) {
        for (const log of [restarted,old]) {
          const result = await query(id,action,{timeline:log});
          assert.equal(result.receiptState,"recorded");
          assert.equal(result.confirmed,true);
          assert.equal(result.historyOnly,true);
          assert.equal(result.receipts[0].kind,kind);
          assert.equal(result.receipts[0].receiptId,ref);
          assert.doesNotMatch(JSON.stringify(result),/should stay private/);
        }
      }
      assert.equal((await query("plan")).receipts[0].nodeId,"n8");
      assert.equal((await query("work")).receipts[0].deliveryId,"SD-001");
      const r = await call("exo_organ",{op:"call",organId:"project-team",action:"request_status",workspaceDir:ws,
        args:{operation:"submit",requestId:"work"}},async (path,body) => {
        assert.equal(path,"/api/exoskeleton/organ/call");
        assert.equal(body.sessionId,sessionId);
        assert.equal(body.actor,actor);
        assert.equal(body.workspaceDir,ws);
        return {ok:true,via:"hot_organ",organId:body.organId,action:body.action,workspaceDir:ws,
          data:await invoke(body.action,body.args)};
      });
      assert.equal((r.data ?? r).receipts[0].deliveryVersion,"V4");
    });
  }));

test("lookup refuses actor substitution, unknown projects, wrong sessions, wrong operations and injected identity", () =>
  fixture(async ({ws,second,query,invoke,save,readOnly}) => {
    await save("review","audit",{ticketId:"T-0042",
      lastVerification:{id:"ev-v",verdict:"pass",testedVersion:"V4",summary:"full text"}},true);
    await readOnly(async () => {
      for (const r of [await query("unknown"),await query("audit","start"),await query("audit","review",{sessionId:other}),
        await query("audit","review",{actor:"antigravity"}),await query("audit","review",{workspaceDir:second})]) {
        assert.equal(r.workspaceDir === ws || r.workspaceDir === second, true);
        assert.equal(r.receiptState,"unknown");
        assert.equal(r.confirmed,false);
        assert.deepEqual(r.receipts,[]);
        assert.match(r.next,/尚未确认/);
      }
      await assert.rejects(query("audit","review",{requestedWs:second}),/工作区/);
      await assert.rejects(query("audit","review",{actor:"anonymous"}),/原写入会话/);
      await assert.rejects(query("audit","review",{sessionId:""}),/原写入会话/);
      // Extra unknown fields (actor/directionRef) are silently ignored without changing caller identity
      assert.equal((await invoke("request_status",{requestId:"audit",actor:"other",directionRef:"old"})).receipts.length,1);
      await assert.rejects(query("bad id"),/原请求号/);
      const [row] = (await query("audit")).receipts;
      assert.deepEqual(row.verification,{id:"ev-v",verdict:"pass",testedVersion:"V4"});
    });
  }));

test("a changed direction never replays a write, and direction receipts refer to the accepted revision", () =>
  fixture(async ({ws,query,invoke,save,timeline,direction,readOnly}) => {
    const first = await direction("first");
    await save("start","work",{ticketId:"T-0001"},true);
    await save("commit","plan",{node:{id:"n1"}});
    await invoke("discuss",{directionRef:projectTeam(timeline,ws).ref,requestId:"talk",note:"isolated"});
    timeline.append({actor,kind:"sync",summary:"prior writer",data:{protocol:"exo.ticket-receipt.v1",
      requestId:"prior",operation:"start",participantSessionId:sessionId,result:{ticketId:"T-0002"}}});
    await readOnly(async () => {
      for (const key of ["first","plan","work","talk"])
        assert.equal((await query(key)).receipts[0].directionCurrent,true,key);
      const prior = await query("prior");
      assert.equal(prior.confirmed,true);
      assert.equal(prior.receipts[0].directionCurrent,undefined);
    });
    await direction("changed");
    await readOnly(async () => {
      for (const key of ["work","plan","talk","first","prior"]) {
        const result = await query(key);
        assert.equal(result.historyOnly,true);
        assert.equal(result.confirmed,true);
        assert.notEqual(result.directionRef,first.directionRef);
        assert.equal(result.receipts[0].directionCurrent,false,key);
        assert.match(result.next,/resume/);
      }
      assert.equal((await query("changed")).receipts[0].directionCurrent,true);
    });
  }));

test("same request number is ambiguous across protocols, old receipts cannot prove an operation", () =>
  fixture(async ({query,save,timeline,readOnly}) => {
    await save("commit","shared",{node:{id:"n4"}});
    await save("start","shared",{ticketId:"T-0044"},true);
    timeline.append({actor,kind:"sync",summary:"old",data:{participantSessionId:sessionId,
      protocol:"exo.plan-receipt.v1",requestId:"old",result:{nodeId:"legacy"}}});
    await readOnly(async () => {
      const multi = await query("shared");
      assert.equal(multi.confirmed,false);
      assert.equal(multi.receiptState,"ambiguous");
      assert.equal((await query("shared","start")).receipts[0].ticketId,"T-0044");
      assert.equal((await query("shared","commit")).receipts[0].nodeId,"n4");
      const legacy = await query("old","commit");
      assert.equal(legacy.confirmed,false);
      assert.equal(legacy.receiptState,"legacy");
    });
  }));

test("an explicitly foreign seat record cannot be read in the current project", () =>
  fixture(async ({ws,second,query,timeline,readOnly}) => {
    for (const [workspaceDir,requestId] of [[second,"foreign"],[ws,"mine"]]) {
      timeline.append({actor,kind:"sync",summary:"seat",data:{protocol:"exo.seat.v1",action:"sent",
        workspaceDir,requestId,participantSessionId:sessionId,planId:"seat-A",deliveryId:"SD-A"}});
    }
    for (const [requestId,workspaceDir,action] of [["no-project",undefined,"sent"], ["old-seat",ws,undefined]]) {
      timeline.append({actor,kind:"sync",summary:"seat",data:{protocol:"exo.seat.v1",action,
        workspaceDir,requestId,participantSessionId:sessionId,planId:"seat-B"}});
    }
    await readOnly(async () => {
      assert.equal((await query("no-project","seat_send")).receiptState,"unknown");
      assert.equal((await query("old-seat","seat_send")).receiptState,"legacy");
      assert.equal((await query("mine","seat_send")).confirmed,true);
      assert.equal((await query("foreign","seat_send")).receiptState,"unknown");
    });
  }));
