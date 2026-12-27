#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  buildRelayBaseUrl,
  buildSwarmRelayInstallScript,
  deploySwarmRelayOverSsh,
  parseRemoteResult,
} from "./swarm-deploy.mjs";
import { buildTeammateAiPrompt, createTeamSwarmManager } from "./team-swarm.mjs";
import { mountTeamSwarmRoutes } from "./team-swarm-routes.mjs";
import { createHttpWebServerAdapter } from "./server-helpers.mjs";
import { startSwarmRelayServer } from "../scripts/swarm-relay-server.mjs";
import { startExoskeletonDaemon } from "./server.mjs";
import { parseFlags as parseExoSwarmFlags } from "../scripts/exo-swarm.mjs";
import http from "node:http";

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

function findBashBinary() {
  const candidates = process.platform === "win32"
    ? [
        "C:\\Program Files\\Git\\bin\\bash.exe",
        "C:\\Program Files\\Git\\usr\\bin\\bash.exe",
        "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
      ]
    : ["/bin/bash", "/usr/bin/bash", "bash"];
  for (const c of candidates) {
    if (c === "bash" || existsSync(c)) {
      try {
        execFileSync(c, ["--version"], { stdio: "ignore", windowsHide: true, timeout: 5000 });
        return c;
      } catch {}
    }
  }
  return "";
}

function createMockSpawn(resultsByCall) {
  const calls = [];
  const spawnFn = (bin, args, opts = {}) => {
    const idx = calls.length;
    const spec = resultsByCall[Math.min(idx, resultsByCall.length - 1)];
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    let stdinText = "";
    child.stdin = new Writable({
      write(chunk, _enc, cb) {
        stdinText += chunk.toString("utf8");
        cb();
      },
      final(cb) {
        const record = { bin, args, opts, stdinText };
        if (typeof spec.onSpawn === "function") {
          try { spec.onSpawn(record); } catch (e) { record.hookError = e; }
        }
        calls.push(record);
        setTimeout(() => {
          if (spec.stdout) child.stdout.emit("data", spec.stdout);
          if (spec.stderr) child.stderr.emit("data", spec.stderr);
          child.emit("close", spec.code ?? 0);
        }, 10);
        cb();
      },
    });
    child.kill = () => {};
    return child;
  };
  return { calls, spawnFn };
}

async function run() {
  // 1. Self-contained script embeds relay source (zero GitHub dependency) & Node 24 mirror fallback
  const script = buildSwarmRelayInstallScript({ port: 18960, adminToken: "tok_123456" });
  assert.ok(script.includes("#!/usr/bin/env bash"));
  assert.ok(script.includes("npmmirror.com/mirrors/node"), "must include China mirror for Node 24");
  assert.ok(script.includes("EOF_RELAY_B64"), "must embed relay server source directly without GitHub download");
  assert.ok(!script.includes("raw.githubusercontent.com"), "must NOT depend on GitHub reachability from VPS");
  assert.ok(script.includes("exo-swarm-relay.service"), "must configure systemd auto-start");
  assert.ok(script.includes('--admin-token "tok_123456"'));
  assert.equal(buildRelayBaseUrl("1.2.3.4", 80), "http://1.2.3.4");
  assert.equal(buildRelayBaseUrl("1.2.3.4", 18960), "http://1.2.3.4:18960");
  assert.throws(() => buildSwarmRelayInstallScript({ adminToken: "bad; rm -rf /" }));

  // 1b. Real Bash syntax check (-n) & EXO_DEPLOY_RESULT JSON output regression (P0 fix)
  const bashBin = findBashBinary();
  if (bashBin) {
    const tmpShDir = mkdtempSync(join(tmpdir(), "exo-bash-check-"));
    try {
      const shPath = join(tmpShDir, "install.sh");
      writeFileSync(shPath, script, "utf8");
      await execFileAsync(bashBin, ["-n", shPath], { windowsHide: true });

      const resultLine = script.split(/\r?\n/).find((l) => l.includes("EXO_DEPLOY_RESULT"));
      assert.ok(resultLine && resultLine.includes("printf"), "install script must emit EXO_DEPLOY_RESULT via printf");
      const { stdout: bashOutTrue } = await execFileAsync(
        bashBin,
        ["-c", `RELAY_PORT=18960; PORT80_FREE=true; ${resultLine}`],
        { windowsHide: true },
      );
      const parsedTrue = parseRemoteResult(bashOutTrue);
      assert.equal(parsedTrue.ok, true);
      assert.equal(parsedTrue.port, 18960);
      assert.equal(parsedTrue.port80Free, true, "real Bash output must parse port80Free: true cleanly");

      const { stdout: bashOutFalse } = await execFileAsync(
        bashBin,
        ["-c", `RELAY_PORT=18960; PORT80_FREE=false; ${resultLine}`],
        { windowsHide: true },
      );
      const parsedFalse = parseRemoteResult(bashOutFalse);
      assert.equal(parsedFalse.port80Free, false);
    } finally {
      try { rmSync(tmpShDir, { recursive: true, force: true }); } catch {}
    }
    console.log("[pass] 1. self-contained zero-GitHub install script, real Bash -n check & EXO_DEPLOY_RESULT JSON regression");
  } else {
    console.log("[pass] 1. self-contained zero-GitHub install script & URL builder (bash not installed, skipped live bash check)");
  }

  // 2. SSH deploy succeeds on 18960 when publicly reachable
  const mock1 = createMockSpawn([
    { code: 0, stdout: '[4/4] ok\nEXO_DEPLOY_RESULT {"ok":true,"port":18960,"port80Free":true}\n' },
  ]);
  const res1 = await deploySwarmRelayOverSsh({
    host: "203.0.113.10",
    user: "root",
    relayPort: 18960,
    spawnFn: mock1.spawnFn,
    fetchFn: async (url) => {
      assert.equal(url, "http://203.0.113.10:18960/health");
      return { status: 200, async json() { return { ok: true, service: "exo-swarm-relay" }; } };
    },
  });
  assert.equal(res1.ok, true);
  assert.equal(res1.publicReachable, true);
  assert.equal(res1.port, 18960);
  assert.equal(res1.switchedToPort80, false);
  assert.equal(mock1.calls.length, 1);

  // 3. Automatic port-80 fallback when security group blocks 18960 and port 80 is free
  const mock2 = createMockSpawn([
    { code: 0, stdout: 'EXO_DEPLOY_RESULT {"ok":true,"port":18960,"port80Free":true}\n' },
    { code: 0, stdout: 'EXO_DEPLOY_RESULT {"ok":true,"port":80,"port80Free":false}\n' },
  ]);
  const res2 = await deploySwarmRelayOverSsh({
    host: "203.0.113.11",
    user: "root",
    relayPort: 18960,
    spawnFn: mock2.spawnFn,
    fetchFn: async (url) => {
      if (url.includes(":18960")) throw Object.assign(new Error("timeout"), { name: "AbortError" });
      assert.equal(url, "http://203.0.113.11/health");
      return { status: 200, async json() { return { ok: true, service: "exo-swarm-relay" }; } };
    },
  });
  assert.equal(res2.publicReachable, true);
  assert.equal(res2.port, 80);
  assert.equal(res2.relayUrl, "http://203.0.113.11");
  assert.equal(res2.switchedToPort80, true);
  assert.equal(mock2.calls.length, 2);

  // 4. Honest firewall diagnosis when both ports blocked
  const mock3 = createMockSpawn([
    { code: 0, stdout: 'EXO_DEPLOY_RESULT {"ok":true,"port":18960,"port80Free":false}\n' },
  ]);
  const res3 = await deploySwarmRelayOverSsh({
    host: "203.0.113.12",
    relayPort: 18960,
    spawnFn: mock3.spawnFn,
    fetchFn: async () => { throw Object.assign(new Error("timeout"), { name: "AbortError" }); },
  });
  assert.equal(res3.publicReachable, false);
  assert.equal(res3.needsFirewallPort, 18960);
  assert.ok(res3.summary.includes("TCP 18960"));

  // 4b. SSH password mode via temporary SSH_ASKPASS + special-char preservation + guaranteed shred/cleanup
  const trickyPassword = 'P@ss%w&rd!"\'$!#99';
  let capturedAskPassPath = "";
  let askPassStdoutDuringRun = "";
  const mockPw = createMockSpawn([
    {
      code: 0,
      stdout: 'EXO_DEPLOY_RESULT {"ok":true,"port":18960,"port80Free":false}\n',
      onSpawn(rec) {
        assert.ok(rec.args.includes("BatchMode=no"), "password mode must disable BatchMode=yes");
        assert.equal(rec.opts?.env?.SSH_ASKPASS_REQUIRE, "force");
        assert.ok(rec.opts?.env?.DISPLAY, "password mode must set DISPLAY for SSH_ASKPASS");
        capturedAskPassPath = rec.opts?.env?.SSH_ASKPASS || "";
        assert.ok(capturedAskPassPath && existsSync(capturedAskPassPath), "askpass wrapper must exist during ssh run");
        askPassStdoutDuringRun = process.platform === "win32"
          ? execFileSync("cmd.exe", ["/d", "/s", "/c", capturedAskPassPath], { encoding: "utf8", windowsHide: true })
          : execFileSync(capturedAskPassPath, [], { encoding: "utf8" });
      },
    },
  ]);
  const resPw = await deploySwarmRelayOverSsh({
    host: "203.0.113.13",
    user: "root",
    password: trickyPassword,
    relayPort: 18960,
    spawnFn: mockPw.spawnFn,
    fetchFn: async () => ({ status: 200, async json() { return { ok: true, service: "exo-swarm-relay" }; } }),
  });
  assert.equal(mockPw.calls[0].hookError, undefined);
  assert.equal(resPw.ok, true);
  assert.equal(askPassStdoutDuringRun.replace(/\r?\n$/, ""), trickyPassword, "askpass must emit exact password without mangling special chars");
  assert.ok(!existsSync(capturedAskPassPath), "askpass wrapper must be shredded and removed in finally");
  assert.ok(!existsSync(dirname(capturedAskPassPath)), "askpass temp dir must be removed in finally");
  assert.ok(!JSON.stringify(resPw).includes(trickyPassword), "result must never leak password");

  // 4c. Auth failure returns structured needsPasswordOrWebTerminal: true and redacts password
  const mockAuthFailNoPw = createMockSpawn([
    { code: 255, stderr: "root@203.0.113.14: Permission denied (publickey).\n" },
  ]);
  await assert.rejects(
    () => deploySwarmRelayOverSsh({
      host: "203.0.113.14",
      spawnFn: mockAuthFailNoPw.spawnFn,
    }),
    (err) => err?.needsPasswordOrWebTerminal === true && err?.code === "SSH_AUTH_FAILED" && err.message.includes("复制离线装机脚本"),
  );

  let failAskPassPath = "";
  const mockAuthFailWithPw = createMockSpawn([
    {
      code: 255,
      stderr: `Permission denied for ${trickyPassword}\n`,
      onSpawn(rec) { failAskPassPath = rec.opts?.env?.SSH_ASKPASS || ""; },
    },
  ]);
  await assert.rejects(
    () => deploySwarmRelayOverSsh({
      host: "203.0.113.15",
      password: trickyPassword,
      spawnFn: mockAuthFailWithPw.spawnFn,
    }),
    (err) => err?.needsPasswordOrWebTerminal === true && !err.message.includes(trickyPassword),
  );
  assert.ok(failAskPassPath && !existsSync(dirname(failAskPassPath)), "askpass dir must be shredded even on auth failure");
  console.log("[pass] 2. SSH auto-deploy, port-80 fallback, password SSH_ASKPASS shred & structured auth errors");

  // 5. Teammate AI one-paste invite prompt + CLI `auto-join` end-to-end on live isolated daemon
  const root = mkdtempSync(join(tmpdir(), "exo-swarm-autojoin-"));
  const home = join(root, "home");
  const ws = join(root, "ws");
  mkdirSync(home, { recursive: true });
  mkdirSync(ws, { recursive: true });
  let daemon = null;
  try {
    daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: home,
      workspaceDir: ws,
      isolated: true,
      noLegacyEndpoint: true,
    });

    // Create a local room and inspect generated teammateAiPrompt
    const created = await fetch(`${daemon.origin}/api/exoskeleton/team-swarm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "create", mode: "local", roomName: "零动手演示群", displayName: "发起人" }),
    }).then((r) => r.json());
    assert.equal(created.ok, true);
    assert.ok(created.teammateAiPrompt.includes("runtime.json"), "must prioritize desktop .exe runtime.json HTTP auto_join path");
    assert.ok(created.teammateAiPrompt.includes('"action":"auto_join"'), "must include direct loopback auto_join payload");
    assert.ok(created.teammateAiPrompt.includes("node scripts/exo-swarm.mjs auto-join"));
    assert.ok(created.teammateAiPrompt.includes(created.room.inviteUri));
    assert.ok(created.teammateAiPrompt.includes("这是本机演练群，跨电脑联机请建加密中继群"), "local mode prompt must warn cross-PC teammates");

    const promptDirect = buildTeammateAiPrompt({ roomName: "测试群", inviteUri: created.room.inviteUri, inviterName: "小明", mode: "cloud_e2ee" });
    assert.ok(promptDirect.includes("不要让我自己敲命令"));
    assert.ok(promptDirect.includes("runtime.json"));
    assert.ok(!promptDirect.includes("这是本机演练群"), "cloud_e2ee prompt should not show local-only warning");

    // Verify scripts/exo-swarm.mjs parseFlags boolean flags (--no-bind / --no-announce / --help)
    const parsedFlags = parseExoSwarmFlags(["--invite", "exo-swarm://join?v=1&d=abc", "--no-bind", "--no-announce", "--help"]);
    assert.equal(parsedFlags.invite, "exo-swarm://join?v=1&d=abc");
    assert.equal(parsedFlags["no-bind"], true);
    assert.equal(parsedFlags["no-announce"], true);
    assert.equal(parsedFlags.help, true);

    // Run scripts/exo-swarm.mjs auto-join --no-bind --no-announce via real subprocess
    const quietCli = await execFileAsync(
      process.execPath,
      [
        join(REPO_ROOT, "scripts", "exo-swarm.mjs"),
        "auto-join",
        "--invite", created.room.inviteUri,
        "--me", "静默队友",
        "--no-bind",
        "--no-announce",
      ],
      { cwd: REPO_ROOT, env: { ...process.env, EXOSKELETON_ORIGIN: daemon.origin }, windowsHide: true },
    );
    const quietOut = JSON.parse(quietCli.stdout);
    assert.equal(quietOut.ok, true);
    assert.equal(quietOut.bound, null);
    const quietState = await fetch(`${daemon.origin}/api/exoskeleton/team-swarm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "state", roomId: created.room.roomId }),
    }).then((r) => r.json());
    assert.equal(quietState.events.filter((e) => e.kind === "chat" || e.kind === "ai_reply").length, 0, "--no-announce must suppress join announcement");

    // Run scripts/exo-swarm.mjs --help
    const helpCli = await execFileAsync(
      process.execPath,
      [join(REPO_ROOT, "scripts", "exo-swarm.mjs"), "--help"],
      { cwd: REPO_ROOT, windowsHide: true },
    );
    assert.ok(helpCli.stdout.includes("auto-join"));

    // Run scripts/exo-swarm.mjs auto-join via real subprocess
    const cli = await execFileAsync(
      process.execPath,
      [
        join(REPO_ROOT, "scripts", "exo-swarm.mjs"),
        "auto-join",
        "--invite", created.room.inviteUri,
        "--me", "新队友",
        "--ai-alias", "队友助手",
      ],
      { cwd: REPO_ROOT, env: { ...process.env, EXOSKELETON_ORIGIN: daemon.origin }, windowsHide: true },
    );
    const out = JSON.parse(cli.stdout);
    assert.equal(out.ok, true);
    assert.equal(out.roomId, created.room.roomId);
    assert.equal(out.openUrl, `${daemon.origin}/swarm`);

    // Verify install_script route & CLI --script-only work
    const scriptRoute = await fetch(`${daemon.origin}/api/exoskeleton/team-swarm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "install_script", port: 18960 }),
    }).then((r) => r.json());
    assert.equal(scriptRoute.ok, true);
    assert.ok(scriptRoute.script.includes("printf 'EXO_DEPLOY_RESULT"));

    const scriptCli = await execFileAsync(
      process.execPath,
      [join(REPO_ROOT, "scripts", "deploy-swarm-relay.mjs"), "--script-only", "--port", "18960"],
      { cwd: REPO_ROOT, windowsHide: true },
    );
    assert.ok(scriptCli.stdout.includes("EXO_DEPLOY_RESULT"));

    // 6. Verify deploy_relay route auto-binds best local AI session & surfaces needsPasswordOrWebTerminal
    const routeHome = join(root, "route-home");
    const routeRelayDir = join(root, "route-relay");
    mkdirSync(routeHome, { recursive: true });
    mkdirSync(routeRelayDir, { recursive: true });
    const liveRelay = await startSwarmRelayServer({ host: "127.0.0.1", port: 0, dataDir: routeRelayDir });
    const webServer = createHttpWebServerAdapter();
    const fakeRelay = {
      async listAllSessions() {
        return {
          hosts: [{
            hostId: "codex",
            hostName: "Codex",
            sessions: [
              { sessionId: "s-unrelated", title: "其他项目", workspaceDir: "C:\\other\\app", projectName: "app", runState: "RUN_STATE_RUNNING" },
              { sessionId: "s-exo", title: "外骨骼主会话", workspaceDir: "C:\\work\\dsh-workbench-v2", projectName: "dsh-workbench-v2", runState: "RUN_STATE_IDLE" },
            ],
          }],
        };
      },
      async sendToSession() { return { ok: true }; },
    };
    const mgr = createTeamSwarmManager({ exoHome: routeHome, getRelay: () => fakeRelay });
    let failNextDeploy = false;
    const mounted = mountTeamSwarmRoutes(webServer, {
      teamSwarm: mgr,
      getRelay: () => fakeRelay,
      deployRelayFn: async (opts) => {
        if (failNextDeploy) {
          const e = new Error("SSH 登录认证未通过");
          e.needsPasswordOrWebTerminal = true;
          e.code = "SSH_AUTH_FAILED";
          throw e;
        }
        assert.equal(opts.password, "pw-route-test");
        return {
          ok: true,
          host: opts.host,
          port: 18960,
          relayUrl: liveRelay.url,
          switchedToPort80: false,
          publicReachable: true,
          latencyMs: 5,
          needsFirewallPort: null,
          summary: "部署通过",
        };
      },
    });
    const srv = http.createServer((req, res) => webServer.dispatch(req, res));
    await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
    const routeOrigin = `http://127.0.0.1:${srv.address().port}`;
    try {
      const depOk = await fetch(`${routeOrigin}/api/exoskeleton/team-swarm`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "deploy_relay",
          host: "203.0.113.20",
          password: "pw-route-test",
          roomName: "自动装机建群测试",
          displayName: "小罗",
        }),
      }).then((r) => r.json());
      assert.equal(depOk.ok, true);
      assert.equal(depOk.bound?.sessionId, "s-exo", "deploy_relay must auto-bind best matching local session");
      assert.equal(depOk.snapshot?.room?.bindings?.length, 1);

      failNextDeploy = true;
      const depFailRes = await fetch(`${routeOrigin}/api/exoskeleton/team-swarm`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "deploy_relay", host: "203.0.113.21" }),
      });
      assert.equal(depFailRes.status, 400);
      const depFail = await depFailRes.json();
      assert.equal(depFail.ok, false);
      assert.equal(depFail.needsPasswordOrWebTerminal, true);
      assert.equal(depFail.code, "SSH_AUTH_FAILED");
    } finally {
      await new Promise((done) => srv.close(done));
      mounted.dispose();
      await mgr.dispose().catch(() => {});
      await liveRelay.close().catch(() => {});
    }
    console.log("[pass] 3. Teammate AI one-paste invite prompt, CLI auto-join, --script-only & deploy_relay auto-bind verified end-to-end");
  } finally {
    await daemon?.close?.().catch?.(() => {});
    try { rmSync(root, { recursive: true, force: true }); } catch {}
  }

  console.log("\nALL SWARM DEPLOY & ZERO-HANDS TESTS PASSED.");
}

run().catch((err) => {
  console.error("SWARM DEPLOY TEST FAILED:", err);
  process.exit(1);
});
