import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { listenIsolatedHttp } from "../daemon/isolated-http.mjs";
import { createThoughtService } from "../daemon/thought-service.mjs";
import { invokeThought, thoughtPath } from "../daemon/thought-routes.mjs";
import { run } from "./exo-thought.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("帮助给出凭原帖号一次读取的入口", async () => {
  const help = await run("help");
  assert.ok(help.actions.includes("transcript"));
  assert.match(help.transcript, /postRef.*afterSeq.*throughSeq/);
});

// The trial CLI discovers its runtime relative to the script. Use a copy so
// that even an erroneous request cannot reach the user's trial or main service.
test("凭来信一次读到原问原答。同号试用帖、正式帖和未受邀会话互不串读", { timeout: 20_000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), "thought-transcript-"));
  const scripts = join(home, "scripts"), script = join(scripts, "exo-thought.mjs");
  const reader = randomUUID(), calls = [], resources = [];
  const open = async thoughtTrial => {
    const exoHome = thoughtTrial ? join(home, ".workbench", "thought-trial") : home;
    const service = createThoughtService({ exoHome, thoughtTrial });
    let runtime;
    const server = createServer(async (req, res) => {
      if (req.url === "/health") return res.end(JSON.stringify({ ok: true, ...runtime }));
      if (req.url !== thoughtPath || req.method !== "POST") return res.writeHead(404).end();
      let body = "";
      req.setEncoding("utf8");
      for await (const c of req) body += c;
      const input = JSON.parse(body);
      calls.push({ thoughtTrial, ...input });
      const result = await invokeThought(service, input);
      res.statusCode = result.httpStatus || 200;
      res.end(JSON.stringify(result));
    });
    resources.push({ service, server });
    await listenIsolatedHttp(server);
    runtime = { pid: process.pid, origin: "http://127.0.0.1:" + server.address().port, thoughtTrial };
    const question = thoughtTrial ? "试用问题" : "正式问题";
    const created = await service.run({ action: "create", requestId: "create", question, title: "同名",
      participants: [{ host: "codex", sessionId: reader, label: "参与者" }] });
    assert.equal(created.ok, true, created.error);
    const { topicId } = created;
    const posted = await service.run({ action: "post", requestId: "post", topicId, replySeq: 1, text: "原话" });
    assert.equal(posted.ok, true, posted.error);
    await writeFile(join(exoHome, "runtime.json"), JSON.stringify(runtime));
    return topicId;
  };
  const cli = (input, sessionId = reader) => new Promise((resolve, reject) => {
    const env = { HOME: home, USERPROFILE: home, EXOSKELETON_HOME: home, CODEX_THREAD_ID: sessionId };
    for (const k of ["SystemRoot", "COMSPEC", "Path", "TEMP", "TMP"]) if (process.env[k]) env[k] = process.env[k];
    const child = spawn(process.execPath, [script, "transcript"], { cwd: home, windowsHide: true, env });
    let out = "", err = "";
    child.stdout.setEncoding("utf8").on("data", c => { out += c; });
    child.stderr.setEncoding("utf8").on("data", c => { err += c; });
    child.stdin.on("error", () => {});
    child.on("error", reject);
    child.on("close", code => resolve({ code, out, err }));
    child.stdin.end(JSON.stringify(input));
  });
  try {
    for (const file of ["scripts/exo-thought.mjs", ...["runtime", "diagnostics", "assist-local", "assist-protocol"]
      .map(name => "shells/codex/" + name + ".mjs")]) {
      const target = join(home, file);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(new URL("../" + file, import.meta.url), target);
    }
    const main = await open(false), trial = await open(true);
    const first = await cli({ postRef: "正式第1帖" });
    assert.equal(first.code, 0, first.err);
    const loaded = JSON.parse(first.out);
    assert.equal(loaded.topicId, main);
    assert.equal(loaded.question, "正式问题");
    assert.deepEqual(loaded.entries.map(p => [p.seq, p.replySeq, p.text]), [[2, 1, "原话"]]);
    assert.equal(first.out.split("原话").length, 2);
    assert.deepEqual(calls, [{ thoughtTrial: false, action: "transcript", postRef: "正式第 1 帖", actor: "codex", sessionId: reader,limit:40,budgetChars:6000 }]);
    const second = await cli({ postRef: "试用第 1 帖", throughSeq: 1 });
    assert.equal(second.code, 0, second.err);
    assert.equal(JSON.parse(second.out).topicId, trial);
    assert.deepEqual(JSON.parse(second.out).entries, []);
    const another = await cli({ topicId: trial, afterSeq: 1, useBootstrap: true });
    assert.equal(another.code, 0, another.err);
    assert.equal(JSON.parse(another.out).question, "试用问题");
    assert.equal(JSON.parse(another.out).entries[0].text, "原话");
    const refused = await cli({ postRef: "正式第 1 帖" }, randomUUID());
    assert.notEqual(refused.code, 0);
    assert.doesNotMatch(refused.out + refused.err, /原话|正式问题|试用问题/);
    for (const bad of [
      { postRef: "试用第 1 帖", useBootstrap: false }, { postRef: "正式第 1 帖", topicId: main },
      { postRef: "第 1 帖" }, { postRef: "正式第 1 帖", sessionId: reader },
    ]) assert.notEqual((await cli(bad)).code, 0);
    assert.deepEqual(calls.map(c => c.thoughtTrial), [false, true, true, false]);
  } finally {
    for (const { service, server } of resources) {
      await new Promise(resolve => server.close(resolve));
      service.close();
    }
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
});
