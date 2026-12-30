import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "./adapter.mjs";
import { connect } from "./runtime.mjs";
import { toolTimeout, transportError, transportTimedOut } from "./diagnostics.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const origin = "http://127.0.0.1:1", pid = 1234;
const healthy = {origin,pid,ok:true};
const timeout = () => new DOMException("test timeout","TimeoutError");
const failure = code => Object.assign(new TypeError("test failure"),{cause:{code}});
const response = data => ({ok:true,status:200,json:async () => data});
const submit = {organId:"project-team",op:"call",action:"submit",args:{requestId:"check-01"}};
const expected = { action:"request_status",args:{operation:"submit",requestId:"check-01"} };
const route = "/api/exoskeleton/organ/call";

async function offline(respond,run) {
  const ws = realpathSync(mkdtempSync(join(tmpdir(),"transport-")));
  const runtime = join(ws,"runtime.json");
  const prior = globalThis.fetch;
  const originals = {EXOSKELETON_RUNTIME_FILE:process.env.EXOSKELETON_RUNTIME_FILE,
    CODEX_THREAD_ID:process.env.CODEX_THREAD_ID};
  const seen = [];
  try {
    writeFileSync(runtime,JSON.stringify({origin,pid}));
    process.env.EXOSKELETON_RUNTIME_FILE = runtime;
    process.env.CODEX_THREAD_ID = "11111111-1111-4111-8111-111111111111";
    globalThis.fetch = async (url,opts) => {
      assert.equal(url.origin,origin);
      assert.equal(opts.redirect,"error");
      const body = opts.body ? JSON.parse(opts.body) : undefined;
      seen.push([opts.method || "GET",url.pathname,body?.action]);
      return respond(url.pathname,body,seen.length,ws);
    };
    await run(seen,ws);
  } finally {
    globalThis.fetch = prior;
    for (const [key,value] of Object.entries(originals)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(ws,{recursive:true,force:true,maxRetries:3});
  }
}

test("only the first health timeout is retried, never the submitted operation", async () => {
  for (const problem of [timeout(),failure("ETIMEDOUT"),failure("UND_ERR_CONNECT_TIMEOUT"),
    failure("UND_ERR_HEADERS_TIMEOUT"),failure("UND_ERR_BODY_TIMEOUT")]) {
    await offline((path,body,count,ws) => {
      if (count === 1) throw problem;
      if (path === "/health") return response(healthy);
      return response({ok:true,via:"hot_organ",organId:"project-team",action:body.action,workspaceDir:ws,
        data:{workspaceDir:ws,receiptId:"ev-1"}});
    },async (seen,workspaceDir) => {
      const r = await call("exo_organ",{...submit,workspaceDir});
      assert.equal(r.receiptId,"ev-1");
      assert.deepEqual(seen,[["GET","/health",undefined],["GET","/health",undefined],["POST",route,"submit"]]);
    });
  }
});

test("failed preflight is not sent, a refusal, bad JSON or explicit cancellation is not retried", async () => {
  for (const [problem,count,reason] of [[timeout(),2,"timeout"],[failure("ECONNREFUSED"),1,"refused"],
    [new SyntaxError("bad json"),1,"invalid_response"],[new DOMException("cancel","AbortError"),1,"cancelled"]]) {
    await offline(() => { throw problem; },async (seen,workspaceDir) => {
      await assert.rejects(call("exo_organ",{...submit,workspaceDir}),e => {
        assert.match(e.message,/尚未发出/);
        assert.equal(e.structuredContent.stage,"health");
        assert.equal(e.structuredContent.writeOutcome,"not_sent");
        assert.equal(e.structuredContent.reason,reason);
        assert.equal(e.structuredContent.lookup,undefined);
        return true;
      });
      assert.equal(seen.length,count);
      assert.ok(seen.every(([verb,path]) => verb === "GET" && path === "/health"));
    });
  }
});

test("unready or mismatched health never posts, repeats unverified text or suggests a restart", async () => {
  for (const [res,reason] of [
    [{ok:false,status:503,json:async () => { throw new SyntaxError("html"); }}, "not_ready"],
    [response({ok:false,error:"untrusted content"}), "not_ready"],
    [response({...healthy,pid:999}), "identity_mismatch"],
    [response({...healthy,origin:origin + "/wrong"}), "identity_mismatch"],
  ]) {
    await offline(() => res,async (seen,workspaceDir) => {
      await assert.rejects(call("exo_organ",{...submit,workspaceDir}),e => {
        assert.equal(e.structuredContent.stage,"health");
        assert.equal(e.structuredContent.reason,reason);
        assert.equal(e.structuredContent.writeOutcome,"not_sent");
        assert.match(e.message,/尚未发出.*--doctor.*只读.*暂停写入/);
        if (reason === "not_ready") assert.equal(e.structuredContent.httpStatus,res.status);
        assert.doesNotMatch(e.message,/untrusted content|ensure-daemon/);
        return true;
      });
      assert.deepEqual(seen,[["GET","/health",undefined]]);
    });
  }
});

test("an ambiguous POST result yields one read-only lookup and never reissues the write", async () => {
  let stored;
  await offline((path,body,count,ws) => {
    if (path === "/health") return response(healthy);
    if (body.action === "submit") {
      stored = {...body.args};
      return {ok:true,json:async () => { throw timeout(); }};
    }
    assert.equal(body.action,"request_status");
    assert.equal(body.args.requestId,stored.requestId);
    return response({ok:true,via:"hot_organ",organId:"project-team",action:body.action,workspaceDir:ws,
      data:{workspaceDir:ws,receiptState:"recorded",historyOnly:true}});
  },async (seen,workspaceDir) => {
    let lookup;
    await assert.rejects(call("exo_organ",{...submit,workspaceDir}),e => {
      assert.match(e.message,/写入结果未知/);
      assert.match(e.message,/勿盲目重发/);
      assert.equal(e.structuredContent.stage,"write");
      assert.equal(e.structuredContent.writeOutcome,"unknown");
      lookup = e.structuredContent.lookup;
      assert.deepEqual(lookup,expected);
      return true;
    });
    assert.equal(seen.length,2);
    const result = await call("exo_organ",{...submit,workspaceDir,...lookup});
    assert.equal(result.receiptState,"recorded");
    assert.deepEqual(seen.map(row=>row[2]),[undefined,"submit",undefined,"request_status"]);
  });
});

test("read timeouts keep prior writes undecided, and session send/open each has a specific recovery path", async () => {
  await offline(path => {
    if (path === "/health") return response(healthy);
    throw timeout();
  },async seen => {
    const api = await connect();
    for (const action of ["resume","request_status","report_status","room_history"]) {
      await assert.rejects(api(route,{action,args:{requestId:"check-01"}}),e => {
        assert.equal(e.structuredContent.stage,"read");
        assert.equal(e.structuredContent.writeOutcome,"none");
        assert.equal(e.structuredContent.lookup,undefined);
        assert.match(e.message,/只读/);
        return true;
      });
    }
    await assert.rejects(api("/api/exoskeleton/sessions/open",{requestId:"open"}),/exo_open_status/);
    await assert.rejects(api("/api/exoskeleton/sessions/send",{requestId:"send"}),/原发件会话/);
    assert.equal(seen.length,7);
  });
});

test("资料查询经 MCP POST 超时仍属只读，旧中枢缺少入口时提示更新", async () => {
  const args = {op:"search",query:"笔记"};
  const verify = error => {
    assert.equal(error.structuredContent.stage,"read");
    assert.equal(error.structuredContent.writeOutcome,"none");
    assert.equal(error.structuredContent.reason,"timeout");
    assert.match(error.message,/只读/);
    return true;
  };
  verify(toolTimeout("tools/call",{name:"exo_memory",arguments:args}));
  await offline(path => {
    if (path === "/health") return response(healthy);
    throw timeout();
  },async seen => {
    await assert.rejects(call("exo_memory",args),verify);
    assert.deepEqual(seen,[["GET","/health",undefined],["POST","/api/exoskeleton/mcp",undefined]]);
  });
  await offline(path => path === "/health" ? response(healthy) : {ok:false,status:404},
    async () => assert.rejects(call("exo_memory",{op:"catalog"}),/更新外骨骼中枢/));
});

test("client diagnostics agree for the six legacy blueprint actions and project-team writes", () => {
  const result = (action,requestId="r1",organId="wb_plan") => toolTimeout("tools/call",
    {name:"exo_organ",arguments:{action,organId,args:{requestId}}}).structuredContent;
  assert.equal(result("state").stage,"read");
  for (const action of ["overview","commit","annotate","draft","preview"]) {
    assert.deepEqual(result(action).lookup,{action:"request_status",args:{requestId:"r1",operation:action}},action);
  }
  for (const action of ["submit","review","rework","direction","discuss","seat_plan","seat_send"]) {
    assert.equal(result(action,"r1","project-team").lookup.args.operation,action);
  }
  assert.equal(result("review","bad\nid").lookup,undefined);
  assert.equal(result("submit","").lookup,undefined);
  assert.match(result("report").error,/report_status/);
  assert.match(result("artifact_write").error,/artifact_check/);
  assert.equal(result("request_status").writeOutcome,"none");
  assert.equal(toolTimeout("tools/call",{name:"exo_state"}).structuredContent.stage,"read");
  assert.equal(transportError(new Error("connection lost"),{action:"submit"}).structuredContent.reason,"disconnected");
});

test("the abort signal distinguishes a timed-out response body from caller cancellation", () => {
  const aborted = new DOMException("stopped","AbortError");
  const elapsed = AbortSignal.abort(timeout());
  const cancelled = AbortSignal.abort(aborted);
  assert.equal(transportTimedOut(aborted,elapsed),true);
  assert.equal(transportTimedOut(timeout(),cancelled),false);
  assert.equal(transportTimedOut(failure("ETIMEDOUT"),cancelled),false);
  assert.equal(transportError(aborted,{health:true,signal:elapsed}).structuredContent.reason,"timeout");
  assert.equal(transportError(timeout(),{health:true,signal:cancelled}).structuredContent.reason,"cancelled");
});
