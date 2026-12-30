import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { sha } from "../shells/codex/assist-protocol.mjs";
import { createAntigravityThoughtHost } from "./thought-antigravity.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const picture = n => {
  const data = Buffer.from("image-test-" + n);
  return { mime: "image/png", data, sha256: sha(data), name: "C:/private/same-name.png" };
};
const ask = { question: "请独立说明材料。", model: "sample-medium", effort: "medium", images: [picture(2), picture(1)] };

function fixture(options = {}) {
  const log = [], roots = new Set();
  let lists = 0, textTurns = 0;
  const host = createAntigravityThoughtHost({
    locate: async () => process.execPath,
    list: async () => {
      lists++;
      return { exit: 0, text: "sample-medium\tSample (Medium)\nsample-low\tSample (Low)\nsolo\tSolo" };
    },
    run: () => { textTurns++; throw new Error("No text fallback"); },
    spawnImage(_exe, args, { env, cwd, shell, windowsHide }) {
      const root = dirname(cwd);
      assert.ok(!roots.has(root));
      roots.add(root);
      assert.equal(shell, false);
      assert.equal(windowsHide, true);
      assert.deepEqual(args.slice(0, 3), ["acp", "--stdio", "--process-per-session"]);
      assert.ok(args.includes("--sandbox") && args.includes("--include-default-customizations=false"));
      assert.ok(!args.includes("--continue") && !args.includes("--conversation"));
      for (const key of ["USERPROFILE","HOME","APPDATA","LOCALAPPDATA","TMP","TEMP","EXOSKELETON_HOME"])
        assert.ok(env[key].startsWith(root));
      assert.ok(!("ANTIGRAVITY_TOKEN" in env) && !("HTTP_PROXY" in env));
      const name = args[args.indexOf("--agent") + 1];
      const config = readFileSync(join(cwd, ".agents", "agents", name + ".md"), "utf8");
      for (const line of ["excludeDefaultComponents: true", "tools: []", "mcpServers: []", 'commandExecutionPolicy: "off"'])
        assert.ok(config.split("\n").includes(line));
      const marker = config.match(/^DEMO-[0-9a-f]+$/m)[0];
      const sessionId = "temp-" + roots.size;
      const entry = { requests: [], sessionId, marker, grants: [] };
      log.push(entry);
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null,
        kill() { this.exitCode = 1; this.emit("close", 1); },
      });
      child.stdin.once("finish", () => queueMicrotask(() => {
        child.exitCode = options.exit || 0;
        child.stdout.end();
        child.emit("close", child.exitCode);
      }));
      const selected = { model: "other", thought_level: "low", mode: "edit" };
      const choices = () => {
        const field = (id, rows) => ({ id, options: rows, currentValue: selected[id] });
        return [
          field("model", [{ value: "other" }, { group: "test", options: [
            { value: "opaque", name: "Sample" }, { value: "solo", name: "Solo" },
          ] }]),
          ...(selected.model === "opaque" ? [field("thought_level", [
            { value: "low", name: "Low" },
            ...(options.noLevel ? [] : [{ value: "opaque-medium", name: "Medium" }]),
          ])] : []),
          field("mode", [{ value: "edit" }, { value: "plan", name: "Plan" }]),
        ];
      };
      function send(obj) { child.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...obj }) + "\n"); }
      function update(update, id = sessionId) {
        send({ method: "session/update", params: { sessionId: id, update } });
      }
      child.stdin.on("data", chunk => {
        const frame = JSON.parse(chunk);
        if (!frame.method) { entry.grants.push(frame); return; }
        const { method, id, params } = frame;
        entry.requests.push(frame);
        const respond = result => send({ id, result });
        if (method === "initialize")
          return respond({ protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: !options.noImage } } });
        if (method === "session/new") {
          assert.deepEqual(params, { cwd, mcpServers: [] });
          return respond({ sessionId, configOptions: choices(), ...options.session });
        }
        assert.equal(params.sessionId, sessionId);
        if (method === "session/set_config_option") {
          if (!options.ignoreSet) selected[params.configId] = params.value;
          return respond({ configOptions: choices() });
        }
        assert.equal(method, "session/prompt");
        if (options.wait) { options.onPrompt?.(); return; }
        if (options.permission) return send({ method: "session/request_permission", id: 1, params: {} });
        if (options.tool) return update({ sessionUpdate: "tool_call", toolCallId: "none" });
        if (options.drift) {
          selected.thought_level = "low";
          return update({ sessionUpdate: "config_option_update", configOptions: choices() });
        }
        if (options.echo) {
          const event = { method: "session/update", params: { sessionId, update: {
            sessionUpdate: options.echo, content: params.prompt[1],
          } } };
          const frame = JSON.stringify(event) + "\n";
          for (let i = 0; i < frame.length; i += 65521) child.stdout.write(frame.slice(i, i + 65521));
        }
        update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "PRIVATE" } });
        const message = (text, extra) => update({ sessionUpdate: "agent_message_chunk",
          content: { type: "text", text, ...extra } }, options.wrongSession ? "different" : sessionId);
        message((options.noMarker ? "unconfirmed" : marker) + "\n");
        message("我只看见一张图。", options.hidden ? { private: true } : {});
        respond({ stopReason: options.incomplete ? "cancelled" : "end_turn", ...options.result });
      });
      return child;
    },
  });
  function check() {
    assert.equal(textTurns, 0);
    for (const dir of roots) assert.equal(existsSync(dir), false);
  }
  return { host, log, check, lists: () => lists, prompts: () =>
    log.flatMap(child => child.requests.filter(row => row.method === "session/prompt")) };
}

test("反重力预览只走临时会话配置，不发题。同型号并发合并，纯文字不查图片能力", async () => {
  const f = fixture();
  assert.deepEqual(await f.host.capabilities({ ...ask, needsImages: false }), { images: null, tools: false });
  assert.equal(f.lists(), 0);
  await f.host.models();
  assert.equal(f.log.length, 0);
  assert.equal((await f.host.capabilities({ model: ask.model, effort: "high" })).images, false);
  assert.equal(f.log.length, 0);
  const rows = await Promise.all(Array.from({ length: 4 }, () => f.host.capabilities(ask)));
  for (const row of rows) assert.deepEqual(row, { images: true, tools: false });
  assert.equal(f.log.length, 1);
  assert.equal(f.lists(), 1);
  assert.deepEqual(f.log[0].requests.map(r => r.params.configId || r.method),
    ["initialize", "session/new", "model", "thought_level", "mode"]);
  assert.equal((await f.host.capabilities({ model: "solo", effort: "" })).images, true);
  assert.equal(f.log.length, 2);
  assert.equal(f.prompts().length, 0);
  assert.ok(!JSON.stringify(f.log).includes(ask.question));
  f.check();
});

test("同名图按原顺序送入两次独立会话，模型自己数错仍保留公开原答，所选型号不冒充执行证明", async () => {
  const f = fixture();
  await f.host.capabilities(ask);
  const replies = await Promise.all([f.host.ask(ask), f.host.ask(ask)]);
  assert.equal(f.log.length, 3);
  assert.equal(f.prompts().length, 2);
  assert.notEqual(replies[0].proof.runRef, replies[1].proof.runRef);
  for (const [n, reply] of replies.entries()) {
    const child = f.log[n + 1];
    const prompt = child.requests.find(row => row.method === "session/prompt").params.prompt;
    assert.equal(prompt.length, 3);
    assert.ok(prompt[0].text.endsWith(ask.question));
    assert.deepEqual(prompt.slice(1), ask.images.map(img =>
      ({ type: "image", mimeType: img.mime, data: img.data.toString("base64") })));
    assert.ok(!JSON.stringify(prompt).includes(child.marker));
    assert.doesNotMatch(JSON.stringify(prompt), /same-name|private/);
    assert.equal(reply.text, "我只看见一张图。");
    assert.equal(reply.proof.selectedModel, ask.model);
    assert.equal(reply.proof.selectedEffort, ask.effort);
    assert.equal(reply.proof.selectionVerified, true);
    assert.equal(reply.proof.executionVerified, false);
    assert.equal(reply.verified, false);
    assert.deepEqual(reply.receivedImageHashes, ask.images.map(img => img.sha256));
    assert.doesNotMatch(JSON.stringify(reply), /PRIVATE|DEMO-|temp-|same-name/);
  }
  f.check();
});

test("选图不符、工具非空、档位不可选和能力变化都止于发送之前", async () => {
  const f = fixture();
  await assert.rejects(f.host.ask({ ...ask, images: [{ ...picture(1), sha256: picture(2).sha256 }] }),
    { code: "image_changed" });
  assert.equal(f.log.length, 0);
  for (const options of [{ noImage: true }, { noLevel: true }, { ignoreSet: true },
    { session: { tools: ["read"] } }, { session: { agent: "different" } }]) {
    const trial = fixture(options);
    await assert.rejects(trial.host.ask(ask));
    assert.equal(trial.prompts().length, 0);
    trial.check();
  }
  const options = {};
  const changed = fixture(options);
  assert.equal((await changed.host.capabilities(ask)).images, true);
  options.noImage = true;
  await assert.rejects(changed.host.ask(ask), { code: "images_unsupported" });
  assert.equal(changed.prompts().length, 0);
  changed.check();
});

test("仅本次用户图片的分片回显可超过普通消息长度，不记入公开回答", async () => {
  const data = Buffer.alloc(2 * 1024 * 1024, 47);
  const input = { ...ask, images: [{ data, mime: "image/png", sha256: sha(data) }] };
  const f = fixture({ echo: "user_message_chunk" });
  const reply = await f.host.ask(input);
  assert.equal(reply.text, "我只看见一张图。");
  assert.deepEqual(reply.receivedImageHashes, [sha(data)]);
  assert.equal(f.prompts().length, 1);
  f.check();
  const other = fixture({ echo: "agent_thought_chunk" });
  await assert.rejects(other.host.ask(input), { code: "acp_unavailable" });
  assert.equal(other.prompts().length, 1);
  other.check();
});

test("反重力工具请求、串会话、配置漂移、身份未确认、答复不完整或异常退出不签收、不重发", async () => {
  for (const options of [{ permission: true }, { tool: true }, { wrongSession: true }, { drift: true },
    { noMarker: true }, { hidden: true }, { incomplete: true }, { result: { sessionId: "wrong" } }, { exit: 1 }]) {
    const f = fixture(options);
    await assert.rejects(f.host.ask(ask), error => {
      if (options.noMarker) {
        assert.equal(error.code, "image_answer_unconfirmed");
        assert.match(error.message, /图文可能已发送/);
      }
      return true;
    });
    assert.equal(f.prompts().length, 1);
    if (options.permission) assert.equal(f.log[0].grants[0].error.code, -32601);
    f.check();
  }
});

test("反重力请求在等待答复时取消仍清理同一临时目录，不重新派发", async () => {
  const controller = new AbortController();
  const f = fixture({ wait: true, onPrompt: () => queueMicrotask(() => controller.abort()) });
  await assert.rejects(f.host.ask({ ...ask, signal: controller.signal }), { name: "AbortError" });
  assert.equal(f.prompts().length, 1);
  f.check();
});
