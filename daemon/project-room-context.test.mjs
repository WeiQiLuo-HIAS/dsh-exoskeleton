// Product projections and two stdio clients. The local pipe's delivery
// callback is injected and cannot invoke an installed host command.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { buildRoomContext } from "./project-room-context.mjs";
import { startExoskeletonDaemon } from "./server.mjs";
import { openClient } from "../shells/codex/client.mjs";
import { invocation, startReceiver } from "../shells/antigravity/sidecars/project-inbox/receiver.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const path = join(tmpdir(), "合成项目");
const participants = [{ name: "同伴甲", hostId: "codex", active: true, projectName: "private" }];
const messages = [
  { id: "m1", at: "2026-01-01", from: "甲", text: "先核对版本" },
  { id: "m2", at: "2026-01-02", from: "乙", text: "同意分工", replyTo: "m1",
    targets: [{ name: "同伴甲", status: "已签收" }] },
];
const global = { title: "总群", global: true, participants, messages };

test("总群绝不读取任何项目状态、时间线、候选项目或错群消息", () => {
  for (const selection of [{ global: true, workspaceDir: path }, { global: false, workspaceDir: "@all" }]) {
    const out = buildRoomContext({ ...global, ...selection, messages: [...messages, { workspaceDir: path, text: "private" }],
      get state() { assert.fail("did not request state"); }, get events() { assert.fail("did not request events"); } });
    assert.ok(!out.includes("private") && !out.includes(path));
    assert.ok(out.includes("@all") && out.includes("同伴甲") && out.includes("已签收"));
    assert.ok(out.indexOf("先核对版本") < out.indexOf("同意分工"));
    assert.ok(out.includes("本机同项目群协作上下文") && out.includes("高危系统变更再请示机主") && out.includes("nextCursor"));
  }
});

test("项目群只引用现行方向、有效责任、同版报告与真实阻塞，不把看板记录判成独立通过", () => {
  const team = (id, action, record) => ({ id, actor: "codex", recordedAt: id, data: { protocol: "exo.project-team.v1",
    team: { action, ...record } } });
  const event = (id, data) => ({ id, actor: "antigravity", topic: "T-42", data: { protocol: "exo.project-finding.v1",
    finding: { ticketId: "T-42", createdAt: "then", testedVersion: "r2", stage: "blocked", ...data } } });
  const state = { workspaceDir: path, blueprint: { nodes: [] }, tickets: { columns: {
    inReview: [{ ticketId: "T-42", title: "待验材料", deliveryVersion: "r2", createdAt: "then", deliveredBy: "codex",
      lastVerification: { verdict: "pass", testedVersion: "r1", actor: "antigravity" } }],
  } } };
  const events = [team("ev1", "direction", { key: "方向", summary: "旧要求" }),
    team("ev2", "direction", { key: "方向", replaces: "ev1", summary: "新要求" }),
    team("ev3", "claim", { ticketId: "T-42", until: "2090-01-01" }),
    event("ev4", { testedVersion: "r1", summary: "旧问题" }), event("ev5", { summary: "入口待补" }),
    { ...team("ev6", "direction", { key: "隔壁", summary: "错群要求" }), workspaceDir: join(path, "other") }];
  const out = buildRoomContext({ title: "项目", workspaceDir: path, events, state, participants, messages });
  for (const text of ["新要求", "认领 codex", "版本 r2", "入口待补", "T-42", "历史记录", "下一步", "currentPass", "原件"]) assert.ok(out.includes(text), text);
  for (const text of ["旧要求", "旧问题", "错群要求", "private"]) assert.ok(!out.includes(text), text);
  const resolved = buildRoomContext({ workspaceDir: path, state, events: [...events,
    team("ev7", "release", { claimId: "ev3" }), event("ev8", { stage: "resolved", resolves: "ev5" })] });
  assert.ok(!resolved.includes("入口待补") && !resolved.includes("认领 codex"));
  const mismatch = buildRoomContext({ workspaceDir: join(path, "other"), events, state });
  assert.ok(!mismatch.includes("待验材料") && !mismatch.includes("新要求"));
});

test("大群快照不超过 6500 字，保留最新群消息和回查入口", () => {
  const many = Array.from({ length: 100 }, (_, i) => ({ id: "m" + i, from: "甲", text: "最新" + i + "。".repeat(700) }));
  const out = buildRoomContext({ ...global, messages: many, participants: Array(300).fill(participants[0]) });
  assert.ok(out.length <= 6500 && out.includes("最新99") && out.includes("history") && out.includes("replyTo"));
  const long = join(path, "子目录".repeat(250));
  const bigProject = buildRoomContext({ workspaceDir: long, messages: many, participants: Array(200).fill(participants[0]),
    state: { workspaceDir: long, blueprint: { overview: "长标题".repeat(1000) },
      tickets: { columns: { inReview: Array.from({ length: 200 }, (_, i) => ({ ticketId: "T-" + i, title: "长".repeat(500) })) } } } });
  assert.ok(bigProject.length <= 6500 && bigProject.includes("最新99") && bigProject.includes("history"));
});

async function delivery() {
  const parent = await realpath(tmpdir()), base = await mkdtemp(join(parent, "exo-room-"));
  const home = join(base, "home"), ws = join(base, "project"), runtime = join(home, "runtime.json");
  const sid = randomUUID(), from = randomUUID(), seen = [], clients = [];
  let core, receiver;
  const env = { HOME: home, USERPROFILE: home, CODEX_HOME: join(home, "codex"), EXOSKELETON_HOME: home,
    EXOSKELETON_RUNTIME_FILE: runtime, EXOSKELETON_WORKSPACE: ws, EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "1",
    EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY: "0", EXOSKELETON_NO_AUTO_START: "1" };
  for (const k of ["SystemRoot", "COMSPEC", "Path", "TEMP", "TMP"]) if (process.env[k]) env[k] = process.env[k];
  const open = async (ag, id) => {
    const c = await openClient({ cwd: base, env: { ...env, [ag ? "ANTIGRAVITY_CONVERSATION_ID" : "CODEX_THREAD_ID"]: id },
      ...(ag ? { args: [fileURLToPath(new URL("../shells/antigravity/server/mcp-server.mjs", import.meta.url))] } : {}) });
    clients.push(c);
    return c;
  };
  const team = async (c, action, args = {}) => {
    const r = await c.invoke("exo_organ", { op: "call", organId: "project-team", workspaceDir: ws, action, args });
    return r.via === "hot_organ" ? r.data : r;
  };
  try {
    await Promise.all([mkdir(home), mkdir(ws)]);
    core = await startExoskeletonDaemon({ host: "127.0.0.1", port: 0, isolated: true, homeDir: home,
      workspaceDir: ws, runtimeFilePath: runtime, discoveryPort: null, legacyEndpointPath: null, allowLiveHostDiscovery: false,
      disableHostProcessDiscovery: true, findCloudflaredFn: () => null });
    assert.ok(core.isIsolated && core.liveHostDiscoveryBlocked);
    receiver = await startReceiver({ home, command: join(home, "not-a-command.exe"), deliver: async (cmd, d) => {
      seen.push(invocation(cmd, d)); return { state: "accepted", reason: "agentapi_exit_0" };
    } });
    const c = await open(false, from), ag = await open(true, sid), other = await open(true, randomUUID());
    const many = Array.from({ length: 30 }, (_, i) => ({ id: "m" + i, from: "同伴甲", text: "群消息" + i + "备".repeat(600) }));
    const message = buildRoomContext({ ...global, messages: many });
    assert.ok(message.length > 3100 && message.includes("群消息29"));
    const r = await c.invoke("exo_send", { requestId: "room-join", workspaceDir: ws, wake: "existing", targetSessionId: sid, message });
    assert.equal(r.wake.state, "accepted");
    assert.equal(seen.length, 1);
    assert.equal(seen[0].args[1], sid);
    const prompt = seen[0].args[2];
    assert.ok(prompt.includes("群消息") && prompt.includes("群消息29"), "inline prompt must carry full readable message body");
    assert.ok(!prompt.includes("deliveryId=") && !prompt.includes("workspaceDir="), "human-facing prompt must omit raw machine envelope headers");
    const deliveryId = r.deliveryId;
    assert.ok(/^SD-[\w-]+$/.test(deliveryId));
    const raw = await ag.invoke("exo_bus", { op: "read_delivery", deliveryId });
    const original = raw.delivery || raw.data?.delivery;
    assert.ok(original, "short prompt must resolve to a complete receipt");
    assert.equal(original.workspaceDir, ws);
    assert.equal(original.message, message);
    const inbox = await team(ag, "inbox", { deliveryId });
    assert.equal(inbox.delivery.message, message);
    assert.equal(inbox.delivery.messageSha256, createHash("sha256").update(message).digest("hex"));
    assert.ok((await team(ag, "status")).unread.some(d => d.deliveryId === deliveryId));
    await assert.rejects(team(other, "inbox", { deliveryId }));
    assert.ok((await team(ag, "ack", { deliveryId, messageSha256: inbox.delivery.messageSha256,
      directionRef: inbox.directionRef, summary: "已核对本群快照" })).acknowledged);
    assert.ok(!(await team(ag, "status")).unread.some(d => d.deliveryId === deliveryId));
  } finally {
    await Promise.allSettled(clients.map(c => c.close()));
    receiver?.close();
    await core?.close();
    if (dirname(base) === parent) await rm(base, { recursive: true, force: true, maxRetries: 3 });
  }
}
if (process.env.VITEST) test("反重力收到短提示后可按投递号与项目收件箱取回完整群资料", delivery, 45000);
else test("反重力收到短提示后可按投递号与项目收件箱取回完整群资料", { timeout: 45000 }, delivery);
