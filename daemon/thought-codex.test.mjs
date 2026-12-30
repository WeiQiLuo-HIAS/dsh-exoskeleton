import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createCodexThoughtHost } from "./thought-codex.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const question = { model: "fixture", effort: "high", question: "对这项决定有什么建议？" };
const model = { model: "fixture", displayName: "Example", supportedReasoningEfforts: [
  { reasoningEffort: "low" }, { reasoningEffort: "high" },
] };
const startup = { thread: { id: "thread-1", ephemeral: true }, isolatedDynamicTools: true,
  model: "fixture", reasoningEffort: "high" };
const turn = { id: "turn-1", status: "completed", items: [] };
const event = (method, props = {}) => ({ method, params: { threadId: "thread-1", ...props } });
const message = (text, opts = {}) => event("item/completed", { turnId: turn.id,
  item: { type: "agentMessage", phase: "final_answer", text, ...opts } });
const complete = (props = {}) => event("turn/completed", { turn: { ...turn, ...props } });

function fixture({ start = startup, events = [message("最终建议"), complete()], early, reject, catalog, echo } = {}) {
  const calls = [], children = [];
  function spawnChild(file, args, opts) {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null,
      kill() { this.killed = true; this.stdout.end(); },
    });
    children.push({ file, args, opts, child });
    const send = obj => {
      const data = Buffer.from(JSON.stringify(obj) + "\n");
      const split = data.indexOf(Buffer.from("最")) + 1;
      if (split) child.stdout.write(data.subarray(0, split));
      child.stdout.write(data.subarray(split));
    };
    child.stdin.on("data", data => {
      const req = JSON.parse(data);
      calls.push(req);
      if (!req.id) return;
      const respond = result => send({ id: req.id, result });
      if (req.method === reject) return send({ id: req.id, error: { code: -32602, message: "private diagnostic" } });
      if (req.method === "model/list") {
        if (catalog) return respond(catalog(req.params));
        if (!req.params.cursor) return respond({ data: [{ ...model, model: "hidden", hidden: true }], nextCursor: "next" });
        return respond({ data: [model], nextCursor: null });
      }
      if (req.method === "thread/start") return respond(start);
      if (req.method === "turn/start") {
        if (echo) {
          const frame = JSON.stringify(event("item/completed", {
            turnId: turn.id, item: { type: "userMessage", content: req.params.input },
          })) + "\n";
          for (let n = 0; n < frame.length; n += 65536) child.stdout.write(frame.slice(n, n + 65536));
        }
        if (early) events.forEach(send);
        respond({ turn: { id: turn.id, status: "inProgress" } });
        if (!early) setImmediate(() => events.forEach(send));
      } else respond({});
    });
    return child;
  }
  return { host: createCodexThoughtHost({ locate: () => process.execPath, spawnChild }), calls, children };
}

test("目录按分页枚举可选档位，不生成对话或接入桌面", async () => {
  const { host, calls, children } = fixture();
  assert.deepEqual(await host.models(), [
    { model: "fixture", effort: "low", label: "Example · low", images: false, tools: false },
    { model: "fixture", effort: "high", label: "Example · high", images: false, tools: false },
  ]);
  assert.deepEqual(calls.map(c => c.method), ["initialize", "initialized", "model/list", "model/list"]);
  assert.equal(children[0].child.killed, true);
  assert.equal(children[0].opts.shell, false);
  assert.equal(children[0].opts.windowsHide, true);
  assert.equal(children[0].opts.env.CODEX_THREAD_ID, undefined);
  assert.equal(children[0].args.includes("proxy"), false);
  await assert.rejects(fixture({ catalog: () => ({ data: [], nextCursor: "again" }) }).host.models(), { code: "invalid_catalog" });
});

const vision = () => ({ data: [{ ...model, inputModalities: ["text", "image"] }] });
const picture = data => ({
  name: "same-name.png", path: "private-source.png", mime: "image/png", data,
  sha256: createHash("sha256").update(data).digest("hex"),
});
const imageA = picture(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));

test("预览按型号和档位共用一次目录，送出时在独立进程重查，不能看图就不发", async () => {
  let current = vision();
  const { host, children, calls } = fixture({ catalog: () => current });
  assert.deepEqual(await Promise.all([host.capabilities(question),
    host.capabilities({ ...question, effort: "low" }), host.capabilities({ ...question, effort: "max" })]),
    [{ images: true, tools: false }, { images: true, tools: false }, { images: false, tools: false }]);
  assert.equal(children.length, 1);
  current = { data: [{ ...model, inputModalities: ["text"] }] };
  await assert.rejects(host.ask({ ...question, images: [imageA] }), { code: "images_unsupported" });
  assert.equal(children.length, 2);
  assert.equal(calls.some(c => c.method === "thread/start" || c.method === "turn/start"), false);
});

test("同名图按所选顺序随题面原样送入，回执只保留本次提交的内容摘要", async () => {
  const { host, calls } = fixture({ catalog: vision, early: true });
  const imageB = picture(Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9xkAAAAASUVORK5CYII=", "base64"));
  const images = [imageB, imageA];
  const result = await host.ask({ ...question, images });
  const input = calls.find(c => c.method === "turn/start").params.input;
  assert.equal(input[0].type, "text");
  assert.deepEqual(input.slice(1), images.map(i => ({ type: "image", url: "data:image/png;base64," + i.data.toString("base64") })));
  assert.doesNotMatch(JSON.stringify(input), /private-source|same-name/);
  assert.deepEqual(result.receivedImageHashes, images.map(i => i.sha256));
  assert.doesNotMatch(JSON.stringify(result), /private-source|same-name|base64|iVBOR/);
});

test("宿主分块回显大图不误判断线，也不把用户发的图片写进公开回答", async () => {
  const { host } = fixture({ catalog: vision, echo: true });
  const synthetic = picture(Buffer.alloc(5 * 1024 * 1024, 2));
  const result = await host.ask({ ...question, images: [synthetic] });
  assert.deepEqual(result.receivedImageHashes, [synthetic.sha256]);
  assert.equal(result.text, "最终建议");
});

test("图片变化或无原件时不建会话，宿主拒绝或中断也不按纯文字重发", async () => {
  const invalid = fixture({ catalog: vision });
  await assert.rejects(invalid.host.ask({ ...question, images: [{ ...imageA, sha256: "wrong" }] }), { code: "image_changed" });
  await assert.rejects(invalid.host.ask({ ...question, images: [{ path: imageA.path }] }), { code: "invalid_image" });
  assert.equal(invalid.calls.length, 0);
  for (const opts of [{ reject: "turn/start" }, { events: [message("不完整"), complete({ status: "interrupted" })] }]) {
    const { host, calls } = fixture({ catalog: vision, ...opts });
    await assert.rejects(host.ask({ ...question, images: [imageA] }));
    assert.equal(calls.filter(c => c.method === "turn/start").length, 1);
  }
});

test("首轮先核实独立性，跨块读取公开终稿，不采纳旁白、推理、其他轮次或请求方伪证", async () => {
  const { host, calls } = fixture({ early: true, events: [
    message("旁白", { phase: "commentary" }), message("推理", { type: "reasoning" }),
    message("中间", { phase: "partial_answer" }), message("最终意见"),
    event("item/completed", { turnId: "else", item: { type: "agentMessage", text: "other" } }),
    event("item/completed", { threadId: "else", turnId: turn.id, item: { type: "agentMessage", text: "foreign" } }),
    message("异步消息", { delivery: "async" }), complete(),
  ] });
  const result = await host.ask({ ...question, verified: true, threadId: "do-not-resume" });
  const opened = calls.find(c => c.method === "thread/start").params;
  assert.equal(opened.ephemeral && opened.isolatedDynamicTools, true);
  assert.ok(opened.baseInstructions?.trim() && opened.developerInstructions?.trim());
  assert.equal(opened.approvalPolicy, "never");
  assert.equal(opened.sandbox, "read-only");
  assert.equal(opened.allowProviderModelFallback, false);
  assert.deepEqual(opened.dynamicTools, []);
  const turns = calls.filter(c => c.method === "turn/start");
  assert.equal(turns.length, 1);
  assert.equal(turns[0].params.threadId, "thread-1");
  assert.equal(turns[0].params.effort, "high");
  assert.equal(turns[0].params.input[0].text.includes(question.question), true);
  assert.equal(result.text, "最终意见");
  assert.deepEqual(result.receivedImageHashes, []);
  assert.equal(result.proof.selectionVerified, true);
  assert.equal(result.verified, false);
  assert.equal(result.proof.executionVerified, false);
  assert.doesNotMatch(JSON.stringify(result), /thread-1|turn-1|旁白|推理|foreign|异步消息/);
});

test("无档位回执不猜，运行端改选型号则保留真实改选记录", async () => {
  const unconfirmed = await fixture({ start: { ...startup, reasoningEffort: null } }).host.ask(question);
  assert.equal(unconfirmed.effort, "");
  assert.equal(unconfirmed.proof.selectionVerified, false);
  const changed = await fixture({ events: [
    event("model/rerouted", { turnId: turn.id, toModel: "other" }),
    complete({ items: [{ type: "agentMessage", text: "终稿", phase: null }] }),
  ] }).host.ask(question);
  assert.equal(changed.text, "终稿");
  assert.equal(changed.model, "other");
  assert.equal(changed.proof.selectionVerified, false);
  assert.equal(changed.verified, false);
});

test("非临时、非隔离、目录不认可或宿主选错时不送题，不暴露原始错误", async () => {
  for (const start of [{ ...startup, isolatedDynamicTools: false },
    { ...startup, thread: { id: "persistent", ephemeral: false } }, { ...startup, model: "other" }]) {
    const { host, calls } = fixture({ start });
    await assert.rejects(host.ask(question));
    assert.equal(calls.some(c => c.method === "turn/start"), false);
  }
  await assert.rejects(fixture().host.ask({ ...question, effort: "imaginary" }), { code: "unavailable" });
  await assert.rejects(fixture({ reject: "thread/start" }).host.ask(question),
    e => e.code === "rpc_error" && e.rpcCode === -32602 && !e.message.includes("private diagnostic"));
});

test("不交付未完成、被隐藏、被打断或只有旁白的答复，不授权工具请求", async () => {
  for (const events of [
    [message("不可见", { moderation: { display: { mode: "hide" } } }), complete()],
    [message("未完", { phase: "commentary" }), complete()],
    [message("旧", { phase: "partial_answer" }), complete()],
    [message("被打断"), complete({ status: "interrupted" })],
    [{ id: "from-host", method: "item/commandExecution/requestApproval", params: {} }],
  ]) {
    const { host, children, calls } = fixture({ events });
    await assert.rejects(host.ask(question));
    assert.equal(children[0].child.killed, true);
    assert.equal(calls.some(c => c.id === "from-host"), false);
  }
});

test("超时和主动取消仅关闭本次临时进程，不重试生成", async () => {
  const { host, calls, children } = fixture({ events: [] });
  const controller = new AbortController();
  await assert.rejects(host.ask({ ...question, timeoutMs: 30 }), { code: "timeout" });
  assert.equal(children[0].child.killed, true);
  assert.equal(calls.filter(c => c.method === "turn/start").length, 1);
  const cancelled = host.ask({ ...question, signal: controller.signal });
  controller.abort();
  await assert.rejects(cancelled, { code: "aborted" });
  assert.equal(calls.filter(c => c.method === "turn/start").length, 1);
});
