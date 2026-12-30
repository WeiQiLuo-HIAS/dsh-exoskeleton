// One independent turn. Keep text on the normal CLI, route images only
// through the isolated ACP client after an exact catalog selection.
import { spawn } from "node:child_process";
import { createTextHost, invoke } from "../shells/codex/assist-host.mjs";
import { must } from "../shells/codex/assist-protocol.mjs";
import { createImageClient, imageLimits } from "./thought-antigravity-image.mjs";

function catalog(listing) {
  const entries = new Map();
  for (const line of listing.split(/\r?\n/)) {
    const [model, label] = line.split("\t").map(s => s.trim());
    if (!model || !label || model.startsWith("-") || /\s/.test(model)) continue;
    // Keep the complete executable ID. Some models have no separate effort.
    const effort = /-(none|low|medium|high|xhigh|max)$/.exec(model)?.[1] || "";
    entries.set(model, { model, effort, label, images: null, tools: false });
  }
  must(entries.size, "反重力没有返回可选择的型号，请检查本机模型目录。");
  return [...entries.values()];
}

// Unlike the general assist command, a participant can be stopped mid-turn.
// Terminate only our own isolated child. Never attach to another conversation.
function runTurn(exe, args, { cwd, env, input, signal, onLine }) {
  signal.throwIfAborted();
  return new Promise(resolve => {
    const child = spawn(exe, args, {
      cwd, env, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "ignore"],
    });
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let pending = "", closed = false;
    function finish(exit, failure) {
      if (closed) return;
      closed = true;
      signal.removeEventListener("abort", abort);
      if (failure && child.exitCode == null) child.kill();
      pending = "";
      resolve({ exit, failure });
    }
    const abort = () => finish(null, "aborted");
    const read = chunk => {
      if (closed) return;
      try {
        pending += decoder.decode(chunk, { stream: chunk !== undefined });
        let end;
        while ((end = pending.indexOf("\n")) !== -1) {
          const line = pending.slice(0, end).trim();
          pending = pending.slice(end + 1);
          if (line && !onLine(line)) return finish(null, "unexpected_stream");
        }
        if (pending.length > 2 * 1024 * 1024) return finish(null, "output_limit");
        if (!chunk && pending.trim() && !onLine(pending)) finish(null, "unexpected_stream");
      } catch {
        finish(null, "stream_error");
      }
    };
    child.once("error", () => finish(null, "host_error"));
    child.stdin.once("error", () => finish(null, "write_error"));
    child.stdout.once("error", () => finish(null, "stream_error"));
    child.stdout.on("data", read);
    child.once("close", code => {
      read();
      finish(code, null);
    });
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) return abort();
    child.stdin.end(input);
  });
}

// Catalog lookups are shared across concurrent seats. A cancelled seat can
// leave immediately without aborting another seat's read-only lookup.
function untilAbort(promise, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export function createAntigravityThoughtHost({ locate, list = invoke, run = runTurn, spawnImage } = {}) {
  let loading, cached, executable, expires = 0;
  const imageClient = createImageClient(spawnImage);
  const cli = createTextHost({ locate, async run(exe, args, options) {
    const result = await list(exe, args, options);
    executable = exe;
    return result;
  } });
  async function models() {
    if (Date.now() >= expires) {
      loading ??= cli.models().then(catalog).then(rows => {
        cached = rows;
        expires = Date.now() + 60_000;
      }).finally(() => { loading = undefined; });
      await loading;
    }
    return cached.map(row => ({ ...row }));
  }

  async function capabilities({ model, effort, needsImages = true } = {}) {
    if (!needsImages) return { images: null, tools: false };
    if (!model || (!spawnImage && process.platform !== "win32"))
      return { images: false, tools: false };
    const picked = (await models()).find(row => row.model === model && (effort == null || row.effort === effort));
    return { images: await imageClient.supports(executable, picked), tools: false };
  }
  async function ask({ model, effort, question, signal, timeoutMs = 180_000, images = [] }) {
    if (!Array.isArray(images))
      throw Object.assign(new Error("图片材料应按顺序提供。"), { code: "invalid_image" });
    if (images.length && !spawnImage && process.platform !== "win32")
      throw Object.assign(new Error("此系统未接入反重力独立图片复核。"), { code: "images_unsupported" });
    must(typeof question === "string" && question.trim(), "请提供这位参与者要看的题面。");
    must(Number.isSafeInteger(timeoutMs) && timeoutMs > 0, "请给出有效的思考时限。");
    const deadline = Date.now() + timeoutMs;
    const timer = AbortSignal.timeout(timeoutMs);
    const stop = signal ? AbortSignal.any([signal, timer]) : timer;
    stop.throwIfAborted();
    const rows = await untilAbort(models(), stop);
    const picked = rows.find(row => row.model === model);
    must(picked && (effort == null || effort === picked.effort),
      "本机反重力目录没有这组型号和档位，未改用其他型号。");
    if (images.length) return imageClient.ask(executable, picked, question, images, stop);
    let finalModel = "", finalEffort = "";
    const host = createTextHost({ locate, async run(exe, args, options) {
      stop.throwIfAborted();
      // When both the executable ID and catalog label name the level, the
      // selected variant already sets it. Some releases reject a second
      // --effort. Older catalogs without a variant label keep the flag.
      const variant = picked.effort && picked.label.toLowerCase().endsWith("(" + picked.effort + ")");
      if (!picked.effort || variant) args.splice(args.indexOf("--effort"), 2);
      args[args.indexOf("--print-timeout") + 1] = Math.max(1, deadline - Date.now()) + "ms";
      return run(exe, args, { ...options, signal: stop, onLine(line) {
        const event = JSON.parse(line);
        const record = event?.[event.event];
        if (event.event === "result") {
          finalModel = record?.model || event.model || "";
          finalEffort = record?.effort || event.effort || "";
        }
        // Host-default seats pass no --effort. An explicit default return
        // is useful evidence, not a conflict with an absent request.
        if (!picked.effort && (event.effort || record?.effort)) {
          delete event.effort;
          if (record) delete record.effort;
          return options.onLine(JSON.stringify(event));
        }
        return options.onLine(line);
      } });
    } });
    const receipt = await host.ask({ model, effort: picked.effort, question });
    stop.throwIfAborted();
    must(receipt.state === "answered", "反重力未返回可公开的独立回答（" + receipt.reason + "）。");
    // A selected ID, even with an effort suffix, is not execution evidence.
    return {
      text: receipt.answer,
      receivedImageHashes: [],
      model: finalModel,
      effort: finalEffort,
      verified: finalModel === model && !!picked.effort && finalEffort === picked.effort,
      proof: {
        runRef: receipt.runRef, answerSha256: receipt.answerSha256,
        selectedModel: receipt.selectedModel, selectedEffort: receipt.selectedEffort,
      },
    };
  }
  return { models, capabilities, imageLimits, ask };
}
