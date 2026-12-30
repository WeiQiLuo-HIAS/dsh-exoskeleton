import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const cli = fileURLToPath(new URL("./exo.mjs", import.meta.url));
function run(home, ...args) {
  return new Promise(resolve => execFile(process.execPath, [cli, "ticket", ...args], {
    encoding: "utf8", timeout: 10000,
    env: { ...process.env, EXOSKELETON_HOME: home, EXOSKELETON_RUNTIME_FILE: join(home, "runtime.json") },
  }, (error, out, err) => resolve({ status: error?.code ?? 0, out, err })));
}

test("ticket CLI reads an explicit project over GET and keeps the binding only in JSON", async () => {
  const home = await mkdtemp(join(tmpdir(), "exo-ticket-cli-"));
  const workspace = join(home, "甲 + 乙 #1&2");
  const guide = "用法\n<!-- 作者标注 -->\n\n<!-- exo-basis " + "f".repeat(24) + " -->\n<!-- exo-files-v1 v1 " + "a".repeat(64) + " -->";
  const ticket = {
    title: "补齐旧记录", ticketId: "T-0034", column: "in-review",
    reviewState: { label: "本版待独立验收" }, ticketMd: "原始目标", usageGuideMd: guide,
    reviewMd: "先前的意见", deliverables: ["交付物.md"],
  };
  let response = { ok: true, ticket };
  const calls = [];
  const server = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/health") return res.end('{"ok":true}');
    calls.push([req.method, req.url]);
    res.end(JSON.stringify(response));
  });
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    await writeFile(join(home, "runtime.json"), JSON.stringify({ origin: "http://127.0.0.1:" + server.address().port }));
    const args = [ticket.ticketId, "--workspace", workspace];
    const actual = await run(home, ...args, "--json");
    assert.equal(actual.status, 0, actual.err);
    assert.deepEqual(JSON.parse(actual.out), response);
    const display = await run(home, ...args);
    assert.equal(display.status, 0, display.err);
    for (const term of ["补齐旧记录", "本版待独立验收", "原始目标", "交付物.md", "先前的意见", "作者标注"]) {
      assert.ok(display.out.includes(term), term);
    }
    assert.doesNotMatch(display.out, /exo-basis|exo-files-v1/);
    response = { ok: true, ticket: { ...ticket, directionCurrent: false, deliveryVersion: "v1",
      reviewState: { label: "交付依据已变，需要重新核对", currentDirection: { quote: "到场时间改为六点" } } } };
    const changed = await run(home, ...args);
    assert.equal(changed.status, 0, changed.err);
    assert.match(changed.out, /本章最近决定\n到场时间改为六点[\s\S]*原始目标[\s\S]*历史验收记录\n先前的意见/);
    response = { ok: true, ticket: { ...ticket, ticketId: "T-0035", title: "另一件事" } };
    const wrong = await run(home, ...args);
    assert.notEqual(wrong.status, 0);
    assert.doesNotMatch(wrong.out + wrong.err, /另一件事/);
    assert.equal(calls.length, 4);
    for (const [method, raw] of calls) {
      const url = new URL(raw, "http://127.0.0.1");
      assert.equal(method, "GET");
      assert.equal(url.pathname, "/api/workbench-v2/ticket");
      assert.deepEqual(Object.fromEntries(url.searchParams), { workspace, ticketId: ticket.ticketId });
    }
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await rm(home, { recursive: true, force: true });
  }
});

test("usage and invalid ticket parameters work offline without defaulting to the current project", async () => {
  const home = await mkdtemp(join(tmpdir(), "exo-ticket-args-"));
  try {
    const help = await run(home, "--help");
    assert.equal(help.status, 0);
    assert.match(help.out, /--workspace/);
    for (const args of [
      ["T-0001"], ["T-0001", "--workspace", "."], ["T-0001", "--workspace", home, "--workspace", home],
      ["T-0001", "--workspace", join(home, "tmp") + "/../branch"],
      ["T-0001", "T-0002", "--workspace", home], ["T-0001/..", "--workspace", home],
    ]) {
      const result = await run(home, ...args);
      assert.notEqual(result.status, 0);
      assert.match(result.err, /workspace|工单/);
      assert.doesNotMatch(result.err, /未发现运行中/);
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
