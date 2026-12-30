import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { createAntigravityThoughtHost } from "./thought-antigravity.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const request = { model: "sample-low", effort: "low", question: "看看这个\n/test 示例" };
const locate = async () => process.execPath;
const list = async () => ({
  exit: 0, text: "Fetching available models...\r\nsample-low\tSample (Low)\r\nsample-base\tDefault\r\n",
});

function answer(options, model, resultFields = {}, extra = []) {
  const id = randomUUID();
  const emit = (event, entry) => options.onLine(JSON.stringify({ event, conversation_id: id, [event]: entry }));
  emit("init", { permission_mode: "request-review", model });
  emit("step_update", { step_type: "thinking", text: "private-reasoning" });
  for (const record of extra) emit("step_update", record);
  emit("result", { status: "SUCCESS", num_turns: 1, response: "这是公开结论", ...resultFields });
  return { exit: 0, failure: null };
}

test("按目录点名，独立并发仅各发一题，公开回答与实际型号证明分离", async () => {
  let lookups = 0;
  const dirs = new Set();
  const host = createAntigravityThoughtHost({ locate, list: () => { lookups++; return list(); },
    run: async (exe, args, options) => {
      assert.equal(exe, process.execPath);
      assert.deepEqual(await readdir(options.cwd), []);
      dirs.add(options.cwd);
      assert.ok(!Object.keys(options.env).some(key => /^(CODEX|ANTIGRAVITY|EXOSKELETON)/i.test(key)));
      assert.equal(args[args.indexOf("--model") + 1], request.model);
      assert.ok(!args.includes("--effort"));
      assert.equal(args[args.indexOf("--mode") + 1], "plan");
      assert.ok(args.includes("--disable-slash-commands") && args.includes("--sandbox"));
      assert.ok(!args.includes("--conversation") && !args.includes("--continue"));
      assert.equal(options.input.trim().split("\n").length, 1);
      assert.ok(JSON.parse(options.input).message.content.endsWith(request.question));
      return answer(options, request.model);
    } });
  const [a,b] = await Promise.all([host.ask(request), host.ask(request)]);
  assert.equal(lookups, 1);
  assert.equal(dirs.size, 2);
  assert.notEqual(a.proof.runRef, b.proof.runRef);
  assert.equal(a.text, "这是公开结论");
  assert.deepEqual(a.receivedImageHashes, []);
  assert.equal(a.verified, false);
  assert.equal(a.model, "");
  assert.equal(a.effort, "");
  assert.equal(a.proof.selectedModel, request.model);
  assert.equal(a.proof.selectedEffort, null);
  assert.doesNotMatch(JSON.stringify(a), /private-reasoning|\/test/);
});

test("目录枚举的完整型号只传一次，保留实际型号和档位回执，不将目录当成执行证明", async () => {
  const model = "gemini-4-hydrogen-low";
  let calls = 0;
  const host = createAntigravityThoughtHost({ locate,
    list: async () => ({exit:0, text:model + "\tGemini Hydrogen (Low)\n"}),
    run: async (_exe, args, options) => {
      calls++;
      assert.equal(args[args.indexOf("--model")+1], model);
      assert.ok(!args.includes("--effort"));
      return answer(options, model, { model });
    } });
  await assert.rejects(host.ask({ ...request, model, effort:"high" }), /未改用/);
  const actual = await host.ask({ ...request, model });
  assert.equal(calls, 1);
  assert.equal(actual.model, model);
  assert.equal(actual.effort, "");
  assert.equal(actual.verified, false);
  assert.equal(actual.proof.selectedEffort, null);
});

test("旧目录未声明固定档位时沿用独立 --effort，宿主拒绝时不再自动试一次", async () => {
  let calls = 0;
  const host = createAntigravityThoughtHost({ locate,
    list: async () => ({exit:0, text:request.model + "\tSample\n"}),
    run: async (_exe, args) => {
      calls++;
      assert.equal(args[args.indexOf("--model")+1], request.model);
      assert.equal(args[args.indexOf("--effort")+1], "low");
      return {exit:1, failure:"host_exit"};
    } });
  await assert.rejects(host.ask(request), /host_exit/);
  assert.equal(calls, 1);
});

test("目录无独立档位时不注入 --effort，拒绝不匹配的指定档位", async () => {
  let calls = 0;
  const host = createAntigravityThoughtHost({ locate, list,
    run: async (_exe, args, options) => {
      calls++;
      assert.ok(!args.includes("--effort"));
      return answer(options, "sample-base", { model: "sample-base", effort: "medium" });
    } });
  const entries = await host.models();
  assert.deepEqual(entries[1], { model: "sample-base", effort: "", label: "Default", images: null, tools: false });
  entries[1].effort = "high";
  await assert.rejects(host.ask({ ...request, model: "sample-base", effort: "high" }), /未改用/);
  await assert.rejects(host.ask({ ...request, effort: "high" }), /未改用/);
  await assert.rejects(host.ask({ ...request, model: "missing" }), /未改用/);
  const actual = await host.ask({ model: "sample-base", question: "问题" });
  assert.equal(actual.effort, "medium");
  assert.equal(actual.verified, false);
  assert.equal(calls, 1);
});

test("未核实反重力正式接图入口时，不会只递题面或转投已有会话", async () => {
  let calls = 0;
  const host = createAntigravityThoughtHost({ locate, list, run: () => { calls++; } });
  assert.deepEqual(await host.capabilities(request), { images: false, tools: false });
  await assert.rejects(host.ask({ ...request, images: [{ mime: "image/png", data: Buffer.from("example") }] }),
    { code: "images_unsupported" });
  assert.equal(calls, 0);
});

test("仅接受本轮已核对的公开结果，拒绝混入工具、错档或隐私正文", async () => {
  const host = (overrides = {}, extra = []) => createAntigravityThoughtHost({ locate, list,
    run: async (_exe, _args, options) => answer(options, request.model,
      { model: request.model, effort: request.effort, ...overrides }, extra) });
  const exact = await host().ask(request);
  assert.equal(exact.verified, true);
  assert.equal(exact.model, request.model);
  assert.equal(exact.effort, request.effort);
  for (const bad of [{ effort:"high" }, { model:"different" }, { private:true }, { phase:"reasoning" }])
    await assert.rejects(host(bad).ask(request), /未返回可公开/);
  await assert.rejects(host({}, [{ step_type:"agent_response", tool_name:"tool" }]).ask(request), /non_text_step/);
});

test("取消单席不会取消别人的目录读取，执行中的席位也能取消", async () => {
  const controller = new AbortController();
  let release, notify, calls = 0;
  const catalog = new Promise(resolve => { release = resolve; });
  const active = new Promise(resolve => { notify = resolve; });
  const host = createAntigravityThoughtHost({ locate, list: () => catalog,
    run: async (_exe, _args, { signal }) => {
      calls++;
      notify();
      return new Promise(resolve => signal.addEventListener("abort",
        () => resolve({ exit:null, failure:"aborted" }), { once: true }));
    } });
  const other = new AbortController();
  const first = host.ask({ ...request, signal: controller.signal });
  const second = host.ask({ ...request, signal: other.signal });
  controller.abort();
  await assert.rejects(first, { name:"AbortError" });
  release(list());
  await active;
  other.abort();
  await assert.rejects(second, { name:"AbortError" });
  assert.equal(calls, 1);
});

test("达到时限即退出，无自动降档重试", async () => {
  let calls = 0;
  const host = createAntigravityThoughtHost({ locate, list, run: async (_exe, _args, { signal }) => {
    calls++;
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve({ exit:1 }), 5000);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        resolve({ exit:null, failure:"aborted" });
      }, { once: true });
    });
  } });
  await host.models();
  await assert.rejects(host.ask({ ...request, timeoutMs:500 }), { name:"TimeoutError" });
  assert.equal(calls, 1);
});
