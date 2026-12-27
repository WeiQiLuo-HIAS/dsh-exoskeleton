import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isPidAlive } from "../core/shared-runtime.mjs";
import { testHostEnv } from "../scripts/test-support/host-env.mjs";
import { transportError } from "../shells/codex/diagnostics.mjs";
import { probeDaemonHealth } from "./ensure-daemon.mjs";
import { querySingleInstanceGate } from "./single-instance-gate.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const entry = new URL("./ensure-daemon.mjs", import.meta.url);
const script = fileURLToPath(entry);
const doctor = fileURLToPath(new URL("../shells/codex/client.mjs", import.meta.url));
const team = fileURLToPath(new URL("../scripts/exo-team.mjs", import.meta.url));

async function fixture(run) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "exo-recover-")));
  const ws = join(root, "测试 workspace");
  const runtime = join(root, "state", "current.json");
  const env = testHostEnv(root, { EXOSKELETON_RUNTIME_FILE: runtime, EXOSKELETON_WORKSPACE: ws });
  mkdirSync(ws);
  mkdirSync(join(root, "state"));
  const write = value => writeFileSync(runtime, typeof value === "string" ? value : JSON.stringify(value), "utf8");
  const read = () => JSON.parse(readFileSync(runtime, "utf8").replace(/^\uFEFF/, ""));
  function node(args, input = "", extras = {}) {
    return new Promise(resolve => {
      const child = execFile(process.execPath, args,
        { env: { ...env, ...extras }, cwd: root, windowsHide: true, timeout: 55000 },
        (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout: stdout.trim(), stderr: stderr.trim() }));
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    });
  }
  const command = (...args) => node([script, ...args]);
  // Only stop the daemon owning this fresh, isolated instance gate.
  async function stop() {
    const gate = await querySingleInstanceGate(root);
    if (!gate) return;
    assert.equal(gate.runtimeFilePath, runtime);
    assert.ok(gate.pid > 0 && gate.pid !== process.pid);
    process.kill(gate.pid, "SIGTERM");
    for (let i = 0; i < 100 && isPidAlive(gate.pid); i++) await wait(40);
    assert.ok(!isPidAlive(gate.pid));
  }
  try { await run({ root, ws, runtime, read, write, command, node, stop }); }
  finally {
    await stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function withServer(handler, run) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try { await run("http://127.0.0.1:" + server.address().port); }
  finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
function failure(response, reason) {
  assert.equal(response.code, 1, JSON.stringify(response));
  assert.equal(response.stdout, "");
  const v = JSON.parse(response.stderr);
  assert.equal(v.ok, false);
  assert.equal(v.reason, reason);
  assert.ok(v.message);
}

test("import has no startup effect, help and typos do not read requests", async () => fixture(async f => {
  const imported = await f.node(["--input-type=module", "-e", "import " + JSON.stringify(entry.href)]);
  assert.deepEqual(imported, { code: 0, stdout: "", stderr: "" });
  assert.match((await f.command("--help")).stdout, /不重放/);
  failure(await f.node([script, "submit"], '{"ticketId":"sample"}'), "usage");
  assert.equal(existsSync(f.runtime), false);
  assert.equal(await querySingleInstanceGate(f.root), null);
}));

test("corrupt, ambiguous and non-local runtime are left intact", async () => fixture(async f => {
  for (const [value, reason] of [
    ["{", "invalid_runtime"],
    [{ pid: process.pid, apiBase: "http://127.0.0.1:2345/api" }, "invalid_runtime"],
    [{ pid: process.pid, origin: "http://127.0.0.1:2345", port: 3210 }, "invalid_runtime"],
    [{ pid: process.pid, origin: "http://192.0.2.77:1234" }, "invalid_origin"],
    [{ pid: process.pid, origin: "http://user:secret@127.0.0.1:2000" }, "invalid_origin"],
    [{ pid: process.pid, origin: "http://127.0.0.1:2345/path" }, "invalid_origin"],
  ]) {
    f.write(value);
    const before = readFileSync(f.runtime);
    const result = await f.command();
    failure(result, reason);
    assert.doesNotMatch(result.stderr, /secret/);
    assert.deepEqual(readFileSync(f.runtime), before);
    assert.equal(await querySingleInstanceGate(f.root), null);
  }
}));

test("only GET health, no redirects or replay; refuse stale identities even if HTTP succeeds", async () => fixture(async f => {
  const calls = [];
  let mode = "ok";
  await withServer((req, res) => {
    calls.push([req.method, req.url]);
    const origin = "http://" + req.headers.host;
    if (mode === "redirect") { res.writeHead(302, { location: origin + "/wrong" }); res.end(); return; }
    if (mode === "changed") f.write({ origin, pid: process.pid + 1 });
    res.end(JSON.stringify({ ok: true, pid: mode === "pid" ? process.pid + 1 : process.pid,
      origin: mode === "origin" ? origin + "/wrong" : origin, shells: ["do-not-print"] }));
  }, async origin => {
    for (mode of ["ok", "pid", "origin", "changed", "redirect"]) {
      f.write("\uFEFF" + JSON.stringify({ origin, pid: process.pid }));
      const result = await f.node([script], '{"action":"submit","requestId":"do-not-print"}');
      if (mode === "ok") {
        assert.equal(result.code, 0);
        assert.deepEqual(JSON.parse(result.stdout), { ok: true, state: "reused", pid: process.pid, origin });
      } else failure(result, mode === "redirect" ? "not_ready" : "unverified");
      assert.doesNotMatch(JSON.stringify(result), /do-not-print/);
      assert.equal(await querySingleInstanceGate(f.root), null);
    }
  });
  assert.deepEqual(calls, Array(5).fill(["GET", "/health"]));
}));

test("a running but unresponsive holder is not replaced", async () => fixture(async f => {
  let calls = 0;
  await withServer(() => { calls++; }, async origin => {
    const prior = { pid: process.pid, origin };
    f.write(prior);
    failure(await f.command(), "not_ready");
    assert.deepEqual(f.read(), prior);
    assert.equal(calls, 1);
    assert.equal(await querySingleInstanceGate(f.root), null);
  });
}), 15000);

test("refusal with a live PID, or a missing previous project, does not trigger fallback", async () => fixture(async f => {
  let origin;
  await withServer(() => {}, async url => { origin = url; });
  f.write({ pid: process.pid, origin });
  failure(await f.command(), "not_ready");
  const departed = Number((await f.node(["-p", "process.pid"])).stdout);
  assert.ok(departed > 0 && !isPidAlive(departed));
  f.write({ pid: departed, origin, activeWorkspaceDir: join(f.root, "missing") });
  failure(await f.command(), "missing_workspace");
  assert.equal(await querySingleInstanceGate(f.root), null);
}));

test("health refusal suggests the existing command, other stages stay distinct", () => {
  const refused = Object.assign(new Error(), { code: "ECONNREFUSED" });
  const msg = transportError(refused, { health: true });
  assert.match(msg.message, /node daemon\/ensure-daemon\.mjs/);
  assert.equal(msg.structuredContent.writeOutcome, "not_sent");
  assert.doesNotMatch(transportError({ name: "TimeoutError" }, { health: true }).message, /ensure-daemon/);
  const lost = transportError(refused, { action: "submit", args: { requestId: "once" } });
  assert.equal(lost.structuredContent.writeOutcome, "unknown");
  assert.deepEqual(lost.structuredContent.lookup.args, { operation: "submit", requestId: "once" });
  assert.doesNotMatch(lost.message, /ensure-daemon/);
});

test("isolated real CLI starts once, reuses and restores original origin and workspace after exit", async () => fixture(async f => {
  const results = await Promise.all([f.command(), f.command()]);
  const rows = results.map(r => { assert.equal(r.code, 0, JSON.stringify(r)); return JSON.parse(r.stdout); });
  assert.deepEqual(rows.map(r => r.state).sort(), ["reused", "started"]);
  const prior = f.read();
  assert.equal(prior.activeWorkspaceDir, f.ws);
  assert.equal(existsSync(join(f.root, "runtime.json")), false);
  assert.ok(rows.every(r => r.ok && r.pid === prior.pid && r.origin === prior.origin));
  assert.equal((await probeDaemonHealth(prior.origin))?.pid, prior.pid);
  assert.equal(JSON.parse((await f.command()).stdout).state, "reused");
  await f.stop();
  f.write(prior); // deterministic crash residue even on systems with graceful SIGTERM
  const offline = await f.node([doctor, "--doctor"]);
  assert.notEqual(offline.code, 0);
  assert.match(offline.stdout + offline.stderr, /ensure-daemon\.mjs/);
  const restored = await f.node([script], "", { EXOSKELETON_WORKSPACE: f.root });
  assert.equal(restored.code, 0, JSON.stringify(restored));
  const result = JSON.parse(restored.stdout);
  assert.equal(result.state, "started");
  assert.equal(result.origin, prior.origin);
  assert.notEqual(result.pid, prior.pid);
  assert.equal(f.read().activeWorkspaceDir, f.ws);
  assert.equal((await f.node([doctor, "--doctor"])).code, 0);
  const resumed = await f.node([team, "resume"], JSON.stringify({ workspaceDir: f.ws }));
  assert.equal(resumed.code, 0, resumed.stderr);
  assert.equal(JSON.parse(resumed.stdout).workspaceDir, f.ws);
}), 115000);
