import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";

// Use only the installed CLI and its supported local APIs. A fresh read
// connection never resumes, forks or starts a turn.
export async function codexLocal(file, operation, { live = false, timeout = 7000 } = {}) {
  if (!file || !isAbsolute(file)) throw Error("no_client");
  const child = spawn(file, live ? ["app-server","proxy"] : ["app-server","--listen","stdio://"],
    { windowsHide: true, shell: false, stdio: ["pipe","pipe","pipe"] });
  let next = 0, frame = "", closed = false, stderrTail = "";
  const jobs = new Map();
  function stop(reason) {
    if (closed) return;
    closed = true;
    const errMsg = reason || (stderrTail.trim() ? `disconnected:${stderrTail.trim().slice(0, 180)}` : "disconnected");
    for (const j of jobs.values()) j.reject(Error(errMsg));
    jobs.clear();
    child.stdin.end();
    if (child.exitCode === null) { try { child.kill(); } catch {} }
  }
  const timer = setTimeout(() => stop("timeout"), timeout);
  child.once("error", () => stop("spawn_error"));
  child.once("close", () => stop());
  child.stdin.once("error", () => stop());
  if (child.stderr) {
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", chunk => { stderrTail = (stderrTail + chunk).slice(-320); });
  }
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", data => {
    if (closed) return;
    frame += data;
    if (frame.length > 6 * 1024 * 1024) return stop();
    let index;
    while ((index = frame.indexOf("\n")) !== -1) {
      let r;
      try { r = JSON.parse(frame.slice(0,index)); } catch { return stop(); }
      frame = frame.slice(index + 1);
      if (r.method || !jobs.has(r.id)) continue;
      const j = jobs.get(r.id);
      jobs.delete(r.id);
      if (r.error) j.reject(Error("rpc_rejected"));
      else j.resolve(r.result);
    }
  });
  const send = x => child.stdin.write(JSON.stringify(x) + "\n");
  const rpc = (method,params) => new Promise((resolve,reject) => {
    if (closed) return reject(Error("disconnected"));
    const id = ++next;
    jobs.set(id, {resolve,reject});
    send({id,method,params});
  });
  try {
    await rpc("initialize", {clientInfo:{name:"exo_shellmind",title:"ShellMind",version:"0.7.0"}, capabilities:{experimentalApi:true}});
    send({method:"initialized"});
    return await operation(rpc);
  } finally { clearTimeout(timer); stop(); }
}

// Acknowledgement of a native queue is not acknowledgement of the request.
// No fallback after a possible write. Only use the original session ID.
export async function deliverCodex(file, {sessionId,text,mode = "insert"},
  {call=codexLocal,spawnChild=spawn,queueTimeout=8500}={}) {
  if (!file || !isAbsolute(file) || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(sessionId) ||
      typeof text !== "string" || !text.trim() || text.length > 16000 || text.includes("\0") ||
      !["queue","insert"].includes(mode)) return {state:"rejected",reason:"invalid_target"};
  let submitted = false, steerFallbackReason = "";
  if (mode === "insert") {
    try {
      const live = await call(file, async rpc => {
        const {thread} = await rpc("thread/read", {threadId:sessionId,includeTurns:false});
        if (thread?.id !== sessionId || thread.canAcceptDirectInput === false) return {state:"rejected",reason:"no_direct_input"};
        if (thread.status?.type !== "active") { steerFallbackReason = "thread_not_active"; return null; }
        const r = await rpc("thread/turns/list",{threadId:sessionId,sortDirection:"desc",limit:1,itemsView:"notLoaded"});
        const turn = r?.data?.[0];
        if (!turn?.id || turn.status !== "inProgress") { steerFallbackReason = "no_in_progress_turn"; return null; }
        submitted = true;
        const ans = await rpc("turn/steer", {threadId:sessionId,expectedTurnId:turn.id,
          input:[{type:"text",text,text_elements:[]}],clientUserMessageId:randomUUID()});
        return ans?.turnId === turn.id ? {state:"inserted",reason:"turn_steer"} : {state:"unknown",reason:"turn_changed"};
      },{live:true,timeout:4500});
      if (live) return live;
    } catch (e) {
      if (submitted) return {state:e.message === "rpc_rejected" ? "rejected":"unknown", reason:"steer_unconfirmed"};
      const em = String(e?.message || "");
      steerFallbackReason = /app-server-control\.sock|10050|ENOENT|ECONNREFUSED/i.test(em)
        ? "codex_control_socket_offline"
        : (em.includes("timeout") ? "codex_proxy_timeout" : "codex_proxy_unavailable");
    }
  }
  return new Promise(resolve => {
    const args = ["queue","--thread",sessionId,"--message",text];
    if (mode === "insert") args.push("--resume");
    let child, timer, settled = false, warning = false, started = false;
    const finish = (state,reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({state, reason, ...(steerFallbackReason ? { steerFallbackReason } : {})});
    };
    try {
      child = spawnChild(file,args,{windowsHide:true,shell:false,stdio:["ignore","pipe","pipe"]});
      child.once("spawn",()=>{started=true;});
      for (const stream of [child.stdout,child.stderr]) {
        let tail = "";
        stream.setEncoding("utf8");
        stream.on("data", chunk => {
          const v = tail + chunk;
          if (/warn|fail|unable|not running|not resum|cannot|could not|error:|unsuccessful|resume[^\r\n]{0,40}(?:denied|unavailable|skipped)|警告|失败|无法|未恢复/i.test(v)) warning = true;
          tail = v.slice(-128);
        });
      }
      child.once("error",()=>finish(started?"unknown":"unavailable","queue_error"));
      child.once("close", code => {
        if (code !== 0) return finish("unknown","queue_nonzero");
        if (warning) return finish("queued_warning", mode === "insert" ? "resume_unconfirmed" : "queue_unconfirmed");
        finish("queued",mode === "insert" ? "resume_requested" : "queue_only");
      });
      timer = setTimeout(()=>{finish("unknown","queue_timeout");try{child.kill();}catch{}},queueTimeout);
    } catch { finish("unavailable","cannot_start"); }
  });
}
