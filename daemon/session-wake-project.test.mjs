// Original sender through the public Codex stdio interface, real daemon and real local receiver.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { openClient } from "../shells/codex/client.mjs";
import { startReceiver } from "../shells/antigravity/sidecars/project-inbox/receiver.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

async function verifyWake() {
  const tmp = await realpath(tmpdir());
  const box = await mkdtemp(join(tmp, "exo-resume-wake-"));
  const home = join(box, "home"), a = join(box, "a"), b = join(box, "b");
  const runtime = join(home, "runtime.json"), sender = randomUUID(), target = randomUUID();
  const env = { HOME: home, USERPROFILE: home, CODEX_HOME: join(home, "codex"), EXOSKELETON_HOME: home,
    EXOSKELETON_RUNTIME_FILE: runtime, EXOSKELETON_WORKSPACE: a, EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "1",
    EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY: "0", EXOSKELETON_NO_AUTO_START: "1" };
  for (const key of ["SystemRoot", "COMSPEC", "Path", "TMP", "TEMP"]) if (process.env[key]) env[key] = process.env[key];
  const boot = () => startExoskeletonDaemon({ isolated: true, host: "127.0.0.1", port: 0,
    homeDir: home, workspaceDir: a, runtimeFilePath: runtime, discoveryPort: null, legacyEndpointPath: null,
    allowLiveHostDiscovery: false, disableHostProcessDiscovery: true, findCloudflaredFn: () => null });
  let core, receiver;
  const clients = [], calls = [];
  const open = async (sessionId) => {
    const c = await openClient({ cwd: box, env: { ...env, CODEX_THREAD_ID: sessionId } });
    clients.push(c);
    return c;
  };
  const invoke = (c, workspaceDir, action, args = {}) =>
    c.invoke("exo_organ", { op: "call", organId: "project-team", action, workspaceDir, args });
  try {
    await Promise.all([home, a, b].map(d => mkdir(d)));
    core = await boot();
    assert.ok(core.isIsolated && core.liveHostDiscoveryBlocked);
    receiver = await startReceiver({ home, command: join(home, "fake-never-execute"),
      deliver: async (_cmd, d) => { calls.push(d); return { state: "accepted", reason: "agentapi_exit_0" }; } });
    const c = await open(sender);
    const letter = { workspaceDir: a, targetSessionId: target, requestId: "letter-001", message: "模拟项目交接" };
    // Persist an old pre-upgrade letter using the original adapter's key. An
    // updated client retry is not authority to newly wake this recipient.
    const idempotencyKey = "codex-" + createHash("sha256").update(JSON.stringify([a,target,letter.requestId])).digest("hex");
    const legacy = async () => {
      assert.equal(new URL(core.origin).hostname, "127.0.0.1");
      const response = await fetch(core.origin + "/api/exoskeleton/sessions/send", {
        method:"POST", redirect:"error", headers:{ "content-type":"application/json" },
        body:JSON.stringify({ fromHost:"codex", fromSessionId:sender, targetHostId:"antigravity",
          targetSessionId:target, workspaceDir:a, message:letter.message, mode:"existing",
          wake:"queue", queueOnly:true, idempotencyKey }),
      });
      assert.ok(response.ok);
      const sent = await response.json();
      assert.ok(sent.deliveryId && sent.ok);
      return sent;
    };
    const first = await legacy();
    assert.equal(first.wake.state, "not_requested");
    await assert.rejects(c.invoke("exo_send", { ...letter, wake:"queue" }));
    // Same idempotencyKey + same body with wake=existing replays the existing delivery cleanly without 409 or waking
    const replayExisting = await c.invoke("exo_send", letter);
    assert.equal(replayExisting.deliveryId, first.deliveryId);
    assert.equal(calls.length, 0);
    const old = (await invoke(c, a, "status")).directionRef;
    const owner = await invoke(c, a, "direction", { source: "direct-user", key: "test-purpose",
      quote: "仅测试临时项目", summary: "仅测试临时项目", requestId: "change-direction", directionRef: old });
    assert.notEqual(owner.directionRef, old);
    const request = { deliveryId: first.deliveryId, targetSessionId: target, requestId: "wake-001", directionRef: owner.directionRef };
    await assert.rejects(invoke(c, a, "wake", { ...request, directionRef: old }));
    await assert.rejects(invoke(c, b, "wake", { ...request, directionRef: (await invoke(c, b, "status")).directionRef }));
    await assert.rejects(invoke(await open(randomUUID()), a, "wake", request));
    assert.equal(calls.length, 0);
    await core.close();
    core = await boot();
    const fresh = await open(sender);
    const w = await invoke(fresh, a, "wake", request);
    assert.equal(w.wake.state, "accepted");
    assert.equal(w.readConfirmed, false);
    assert.equal(w.deliveryId, first.deliveryId);
    assert.equal((await invoke(fresh, a, "wake", request)).replay, true);
    await core.close();
    core = await boot();
    assert.equal((await invoke(fresh, a, "wake", { ...request, requestId: "wake-002" })).replay, true);
    const prior = await legacy();
    assert.equal(prior.deliveryId, first.deliveryId);
    assert.ok(first.handoffNoteId);
    assert.equal(prior.delivery.handoffNoteId, first.handoffNoteId);
    assert.equal((await fresh.invoke("exo_receipt", { deliveryId:first.deliveryId, targetSessionId:target })).deliveryId, first.deliveryId);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].deliveryId, first.deliveryId);
    assert.equal(calls[0].targetSessionId, target);
    assert.equal(calls[0].workspaceDir, a);
    assert.equal(calls[0].message, letter.message);
  } finally {
    await Promise.allSettled(clients.map(c => c.close()));
    receiver?.close();
    await core?.close();
    if (dirname(box) === tmp) await rm(box, { recursive: true, force: true, maxRetries: 3 });
  }
}
const title = "原项目、原发件会话、当前方向才可唤醒原信，重开两次仍只有一次本机命令";
if (process.env.VITEST) test(title, verifyWake, 45000);
else test(title, { timeout: 45000 }, verifyWake);
