/**
 * Comprehensive reliability regression tests for mobile visible history across
 * Antigravity and Codex (Worker D2):
 *  1. Zero HTTP 409 `stale_source` during active transcript appends, mtime flushes,
 *     trailing partial JSON lines, and atomic truncation/replacement retries.
 *  2. `truncated_fields` recovery from same-directory `transcript_full.jsonl`
 *     (by `step_index` and by line index, bounded to 120KB), graceful excerpt fallback,
 *     strict symlink/hardlink rejection, and unified `USER_SOURCES` handling.
 *  3. Pending mobile delivery merge & deduplication into native history for both
 *     Antigravity (mounted & standalone) and Codex.
 *  4. Codex persistent `app-server --stdio` channel reuse (single spawn across
 *     metadata + history + receipts), idle auto-reap, crash/timeout recovery,
 *     concurrent queueing, and graceful truncation for >64k chars / >384KB replies.
 */
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  appendFile,
  link,
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createAgVisibleSource } from "./ag-visible-source.mjs";
import { getSessionHistory } from "./session-visible-history.mjs";
import {
  closeCodexReadChannels,
  readCodexHistory,
  readCodexMobile,
} from "./codex-mobile-read.mjs";
import { createCodexMobile } from "./codex-mobile.mjs";

const cleanup = (t, fn) => (t.after ? t.after(fn) : t.onTestFinished(fn));
const line = JSON.stringify;
const userRow = (content, extra = {}) => ({ type: "USER_INPUT", source: "USER_EXPLICIT", content, ...extra });
const modelRow = (response, extra = {}) => ({ type: "PLANNER_RESPONSE", source: "MODEL", response, ...extra });

async function agFixture(t, sourceOpts = {}) {
  const base = await mkdtemp(join(tmpdir(), "exo-rel-ag-"));
  cleanup(t, () => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const root = join(base, ".gemini");
  const exoHome = join(base, "hub");
  const workspaceDir = join(base, "project-main");
  const sessionId = randomUUID();
  const logDir = join(root, "antigravity", "brain", sessionId, ".system_generated", "logs");
  for (const d of [exoHome, workspaceDir, logDir]) await mkdir(d, { recursive: true });
  const transcriptPath = join(logDir, "transcript.jsonl");
  const fullPath = join(logDir, "transcript_full.jsonl");
  const source = createAgVisibleSource({
    exoHome,
    root,
    workspaces: () => [workspaceDir],
    isKnownSession: id => id === sessionId,
    ...sourceOpts,
  });
  const target = { hostId: "antigravity", sessionId, workspaceDir };
  return { base, root, exoHome, workspaceDir, sessionId, logDir, transcriptPath, fullPath, source, target };
}

// ============================================================================
// 1. Antigravity active append / mtime / partial JSON / truncation retry
// ============================================================================

test("1a/1b/1c: active append growth, mtime flush, and trailing partial JSON never return 409 stale_source", async t => {
  let hookMode = "append";
  let hookHits = 0;
  const { transcriptPath, source, target, workspaceDir } = await agFixture(t, {
    _retryDelaysMs: [10, 20, 30],
    _onBeforeAfterStat: async ({ path }) => {
      hookHits++;
      if (hookMode === "append") {
        // Simulate live Antigravity writing a new line + an unfinished partial JSON line mid-read
        await appendFile(path, "\n" + line(modelRow("刚追加的新一句")) + "\n{\"type\":\"PLANNER_RESPONSE\",\"respo", "utf8");
      } else if (hookMode === "mtime") {
        const now = new Date(Date.now() + 5000);
        await utimes(path, now, now);
      }
    },
  });

  await writeFile(
    transcriptPath,
    [line(userRow("第一轮问题")), line(modelRow("第一轮回答"))].join("\n") + "\n",
    "utf8",
  );

  // Mid-read append growth -> valid snapshot of pre-append content, zero 409
  const snap1 = await getSessionHistory(target, { dirs: [workspaceDir], readAgHistory: source.read });
  assert.equal(snap1.ok, true);
  assert.equal(snap1.scope, "native");
  assert.deepEqual(snap1.messages.map(m => m.text), ["第一轮问题", "第一轮回答"]);
  assert.equal(hookHits, 1);

  // Subsequent read sees newly appended complete line and safely ignores trailing partial JSON fragment
  hookMode = "mtime";
  const snap2 = await getSessionHistory(target, { dirs: [workspaceDir], readAgHistory: source.read });
  assert.equal(snap2.ok, true);
  assert.equal(snap2.scope, "native");
  assert.deepEqual(snap2.messages.map(m => m.text), ["第一轮问题", "第一轮回答", "刚追加的新一句"]);
  assert.equal(hookHits, 2);

  // High-frequency concurrent append writer + repeated readers -> zero 409 errors
  hookMode = "none";
  await writeFile(transcriptPath, line(userRow("并发基准")) + "\n", "utf8");
  const writer = (async () => {
    for (let i = 0; i < 15; i++) {
      await appendFile(transcriptPath, `{"type":"PLANNER_RESPONSE","source":"MODEL","response":"并发块-${i}`);
      await delay(2);
      await appendFile(transcriptPath, `"}\n`);
    }
  })();
  const readerResults = [];
  for (let i = 0; i < 12; i++) {
    readerResults.push(await source.read(target));
    await delay(2);
  }
  await writer;
  assert.ok(readerResults.every(r => r && r.ok === true), JSON.stringify(readerResults.filter(r => !r?.ok)));
  const finalSnap = await source.read(target);
  assert.equal(finalSnap.ok, true);
  assert.equal(finalSnap.rows.at(-1).text, "并发块-14");
});

test("1d/1e: transient truncation/replacement retries and recovers, while symlink/hardlink stays immediately refused", async t => {
  let attempts = 0;
  const { transcriptPath, logDir, source, target } = await agFixture(t, {
    _retryDelaysMs: [15, 30, 45],
    _onBeforeAfterStat: async ({ attempt, path }) => {
      attempts++;
      if (attempt === 0) {
        // Simulate atomic file replacement/truncation on the first read pass
        const tmp = path + ".replacing";
        await writeFile(tmp, line(userRow("替换后的新快照")) + "\n", "utf8");
        await rename(tmp, path);
      }
    },
  });

  await writeFile(
    transcriptPath,
    [line(userRow("初始较长行".repeat(20))), line(modelRow("初始回答".repeat(20)))].join("\n") + "\n",
    "utf8",
  );

  const recovered = await source.read(target);
  assert.equal(recovered.ok, true);
  assert.deepEqual(recovered.rows.map(r => r.text), ["替换后的新快照"]);
  assert.equal(attempts, 2);

  // Hard link still fails immediately with stale_source (no retry bypass)
  const hardAlias = join(logDir, "transcript.hardlink");
  await link(transcriptPath, hardAlias);
  attempts = 0;
  const hardBlocked = await source.read(target);
  assert.equal(hardBlocked.ok, false);
  assert.equal(hardBlocked.reason, "stale_source");
  assert.equal(attempts, 0);
  await rm(hardAlias);
});

// ============================================================================
// 2. `truncated_fields` recovery from `transcript_full.jsonl` & USER_SOURCES
// ============================================================================

test("2a/2b/2c: truncated_fields recovers full text by step_index & line index, caps >120KB cleanly, and restores attachments", async t => {
  const { exoHome, transcriptPath, fullPath, source, target, workspaceDir } = await agFixture(t);
  const hashDir = "d".repeat(64);
  const attDir = join(exoHome, "tape", "mobile-attachments", hashDir);
  await mkdir(attDir, { recursive: true });
  const attFile = join(attDir, "0-abcd1234abcd1234.png");
  await writeFile(attFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

  const fullUserBody = `这是用户发出的超长需求开头。\n${"详细技术背景说明。".repeat(300)}\n用户尾句：请完整执行！`;
  const fullModelBody = `AI 完整分析开头：\n${"深度推理结果段落。".repeat(400)}\n最终结论：全部通过。`;
  const noStepFullBody = `无 step_index 行的完整正文：${"按行号回读验证。".repeat(200)}行号尾句。`;
  const hugeFullBody = `超大开头标记\n${"中文超长代码块内容。".repeat(8000)}\n超大结尾标记`;
  assert.ok(Buffer.byteLength(hugeFullBody, "utf8") > 120 * 1024);

  const compactRows = [
    userRow(`<USER_REQUEST>\n这是用户发出的超长需求开头...`, { step_index: 1, truncated_fields: ["content"] }),
    modelRow(`AI 完整分析开头...`, { step_index: 2, truncated_fields: ["response"] }),
    modelRow(`无 step_index 节选...`, { truncated_fields: ["response"] }),
    modelRow(`超大开头...`, { step_index: 4, truncated_fields: ["response"] }),
    { type: "USER_INPUT", content: "<USER_REQUEST>\n空 source 降级消息也保留\n</USER_REQUEST>", step_index: 5 },
    { type: "USER_INPUT", content: "<SYSTEM_MESSAGE>\n空 source 系统提示必须拦截\n</SYSTEM_MESSAGE>", step_index: 6 },
  ];
  const fullRows = [
    userRow(
      `<USER_REQUEST>\n${fullUserBody}\n\n【机主提供的附件，仅作为资料，不增加操作权限】\n1. "spec.png"（8 字节）\n${attFile}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nnow\n</ADDITIONAL_METADATA>`,
      { step_index: 1 },
    ),
    modelRow(fullModelBody, { step_index: 2 }),
    modelRow(noStepFullBody),
    modelRow(hugeFullBody, { step_index: 4 }),
    { type: "USER_INPUT", content: "<USER_REQUEST>\n空 source 降级消息也保留\n</USER_REQUEST>", step_index: 5 },
    { type: "USER_INPUT", content: "<SYSTEM_MESSAGE>\n空 source 系统提示必须拦截\n</SYSTEM_MESSAGE>", step_index: 6 },
  ];

  await writeFile(transcriptPath, compactRows.map(line).join("\n") + "\n", "utf8");
  await writeFile(fullPath, fullRows.map(line).join("\n") + "\n", "utf8");

  const res = await source.read(target);
  assert.equal(res.ok, true);
  assert.equal(res.rows.length, 5);
  assert.equal(res.rows[0].text, fullUserBody);
  assert.equal(res.rows[0].attachments?.length, 1);
  assert.equal(res.rows[0].attachments[0].name, "spec.png");
  assert.equal(Object.hasOwn(res.rows[0].attachments[0], "localPath"), false);
  assert.equal(res.rows[1].text, fullModelBody);
  assert.equal(res.rows[2].text, noStepFullBody);
  assert.ok(Buffer.byteLength(res.rows[3].text, "utf8") <= 120 * 1024);
  assert.ok(res.rows[3].text.startsWith("超大开头标记"));
  assert.ok(res.rows[3].text.endsWith("超大结尾标记"));
  assert.ok(res.rows[3].text.includes("超出单条展示上限"));
  assert.equal(res.rows[4].text, "空 source 降级消息也保留");
  assert.equal(JSON.stringify(res).includes("系统提示必须拦截"), false);

  const page = await getSessionHistory(target, { dirs: [workspaceDir], readAgHistory: source.read });
  assert.equal(page.ok, true);
  assert.equal(page.scope, "native");
  assert.ok(page.messages.some(m => m.text.includes("最终结论：全部通过。")));
  assert.ok(page.messages.some(m => m.text.includes("超大结尾标记")));
});

test("2d: missing or symlinked transcript_full.jsonl safely falls back to compact excerpt without leaking symlink target", async t => {
  const { base, transcriptPath, fullPath, source, target } = await agFixture(t);
  const secretFile = join(base, "secret.jsonl");
  await writeFile(secretFile, line(modelRow("TOP_SECRET_OUTSIDE_DIR", { step_index: 1 })) + "\n", "utf8");
  await writeFile(
    transcriptPath,
    [
      line(userRow("<USER_REQUEST>\n用户长文节选片段", { step_index: 1, truncated_fields: ["content"] })),
      line(modelRow("AI 长回复节选片段", { step_index: 2, truncated_fields: ["response"] })),
    ].join("\n") + "\n",
    "utf8",
  );

  // Case 1: transcript_full.jsonl does not exist -> keeps cleaned excerpt with notice
  const withoutFull = await source.read(target);
  assert.equal(withoutFull.ok, true);
  assert.equal(withoutFull.rows.length, 2);
  assert.ok(withoutFull.rows[0].text.startsWith("用户长文节选片段"));
  assert.ok(withoutFull.rows[0].text.includes("节选"));
  assert.equal(withoutFull.rows[0].text.includes("<USER_REQUEST>"), false);
  assert.ok(withoutFull.rows[1].text.startsWith("AI 长回复节选片段"));
  assert.ok(withoutFull.rows[1].text.includes("节选"));

  // Case 2: transcript_full.jsonl is a symlink pointing outside -> strictly ignored, still falls back cleanly
  try {
    await symlink(secretFile, fullPath, "file");
  } catch {
    // Windows without Developer Mode may forbid file symlink creation; test hardlink instead
    await link(secretFile, fullPath);
  }
  const withUnsafeFull = await source.read(target);
  assert.equal(withUnsafeFull.ok, true);
  assert.equal(withUnsafeFull.rows.length, 2);
  assert.equal(JSON.stringify(withUnsafeFull).includes("TOP_SECRET_OUTSIDE_DIR"), false);
  assert.ok(withUnsafeFull.rows[0].text.startsWith("用户长文节选片段"));
});

test("2e: >24MiB full transcript recovers both ancient step_index (via binary search) and tail steps (incl. chunk-spanning, attachments, >120KB cap, no-LF)", async t => {
  const { exoHome, transcriptPath, fullPath, source, target } = await agFixture(t);
  const hashDir = "f".repeat(64);
  const attDir = join(exoHome, "tape", "mobile-attachments", hashDir);
  await mkdir(attDir, { recursive: true });
  const attFile = join(attDir, "0-9988776655443322.png");
  await writeFile(attFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

  const tailUserBody = `尾部大文件用户需求开头。\n${"跨块长文内容段落校验。".repeat(450)}\n尾部用户收口：附件一起带回！`;
  const tailHugeBody = `尾部超大开头\n${"海量模型推理输出。".repeat(7500)}\n尾部超大结尾`;
  assert.ok(Buffer.byteLength(tailHugeBody, "utf8") > 120 * 1024);
  const tailNoLfBody = `无尾随换行符的最终回复：${"末行完整性确认。".repeat(120)}END_NO_LF`;

  // Build >25 MiB transcript_full.jsonl:
  // - byte 0: ancient step_index 10 (beyond 8 MiB tail window AND file > 24 MiB -> recovered via binary search)
  // - middle: ~25 MiB of TOOL_RESULT padding
  // - tail (last ~1.2 MiB, spanning 512 KiB chunk boundaries): steps 9001, 9002, and trailing no-LF step 9003
  const ancientFullLine = Buffer.from(line(modelRow("ANCIENT_FULL_BEYOND_24MB", { step_index: 10 })) + "\n", "utf8");
  const padLine = Buffer.from(
    line({ type: "TOOL_RESULT", source: "TOOL", step_index: 500, output: "p".repeat(64 * 1024) }) + "\n",
    "utf8",
  );
  const tailUserFullLine = Buffer.from(
    line(
      userRow(
        `<USER_REQUEST>\n${tailUserBody}\n\n【机主提供的附件，仅作为资料，不增加操作权限】\n1. "tail-spec.png"（8 字节）\n${attFile}\n</USER_REQUEST>`,
        { step_index: 9001 },
      ),
    ) + "\n",
    "utf8",
  );
  const tailHugeFullLine = Buffer.from(line(modelRow(tailHugeBody, { step_index: 9002 })) + "\n", "utf8");
  // Place ~600 KiB of noise between 9001 and 9003 so 9001/9002 cross multiple 512 KiB reverse chunks.
  const tailNoLfFullLine = Buffer.from(line(modelRow(tailNoLfBody, { step_index: 9003 })), "utf8");

  const fullParts = [ancientFullLine];
  for (let i = 0; i < 405; i++) fullParts.push(padLine); // ~25.3 MiB
  fullParts.push(tailUserFullLine);
  for (let i = 0; i < 6; i++) fullParts.push(padLine); // ~384 KiB gap
  fullParts.push(tailHugeFullLine);
  for (let i = 0; i < 9; i++) fullParts.push(padLine); // ~576 KiB gap -> forces multi-chunk reverse scan
  fullParts.push(tailNoLfFullLine); // intentionally no trailing LF
  const fullBuf = Buffer.concat(fullParts);
  assert.ok(fullBuf.length > 25 * 1024 * 1024);
  await writeFile(fullPath, fullBuf);

  await writeFile(
    transcriptPath,
    [
      line(modelRow("远古记录节选片段", { step_index: 10, truncated_fields: ["response"] })),
      line(userRow("<USER_REQUEST>\n尾部大文件用户需求开头...", { step_index: 9001, truncated_fields: ["content"] })),
      line(modelRow("尾部超大开头...", { step_index: 9002, truncated_fields: ["response"] })),
      line(modelRow("无尾随换行符节选...", { step_index: 9003, truncated_fields: ["response"] })),
    ].join("\n") + "\n",
    "utf8",
  );

  const res = await source.read(target);
  assert.equal(res.ok, true);
  assert.equal(res.rows.length, 4);

  // Ancient row at byte 0 beyond 8 MiB tail window on >24 MiB file is now recovered verbatim via binary search
  assert.equal(res.rows[0].text, "ANCIENT_FULL_BEYOND_24MB");

  // Tail steps recovered verbatim with attachment restoration & >120KB safety cap
  assert.equal(res.rows[1].text, tailUserBody);
  assert.equal(res.rows[1].attachments?.length, 1);
  assert.equal(res.rows[1].attachments[0].name, "tail-spec.png");
  assert.equal(Object.hasOwn(res.rows[1].attachments[0], "localPath"), false);
  assert.equal(JSON.stringify(res).includes(attFile), false);

  assert.ok(Buffer.byteLength(res.rows[2].text, "utf8") <= 120 * 1024);
  assert.ok(res.rows[2].text.startsWith("尾部超大开头"));
  assert.ok(res.rows[2].text.endsWith("尾部超大结尾"));
  assert.ok(res.rows[2].text.includes("超出单条展示上限"));

  assert.equal(res.rows[3].text, tailNoLfBody);
});

test("2f: medium <=24MiB transcript_full.jsonl falls back to bounded forward scan for early step_index and line-index misses", async t => {
  const { transcriptPath, fullPath, source, target } = await agFixture(t);
  const earlyStepBody = "中文件开头按 step_index 回退恢复的完整正文。";
  const earlyLineBody = "中文件开头无 step_index 按行号回退恢复的完整正文。";
  const tailStepBody = "中文件末尾经尾扫直接命中的完整正文。";

  const padLine = Buffer.from(
    line({ type: "TOOL_RESULT", source: "TOOL", step_index: 50, output: "m".repeat(64 * 1024) }) + "\n",
    "utf8",
  );
  const compactParts = [
    Buffer.from(line(modelRow("开头 step 节选...", { step_index: 20, truncated_fields: ["response"] })) + "\n", "utf8"),
    Buffer.from(line(modelRow("开头行号节选...", { truncated_fields: ["response"] })) + "\n", "utf8"),
  ];
  const fullParts = [
    Buffer.from(line(modelRow(earlyStepBody, { step_index: 20 })) + "\n", "utf8"),
    Buffer.from(line(modelRow(earlyLineBody)) + "\n", "utf8"),
  ];
  // ~9.5 MiB padding (> 8 MiB tail window, <= 24 MiB forward fallback cap)
  for (let i = 0; i < 152; i++) {
    fullParts.push(padLine);
    compactParts.push(Buffer.from(line({ type: "TOOL_RESULT", source: "TOOL", step_index: 50, output: "ok" }) + "\n", "utf8"));
  }
  fullParts.push(Buffer.from(line(modelRow(tailStepBody, { step_index: 200 })) + "\n", "utf8"));
  compactParts.push(Buffer.from(line(modelRow("末尾 step 节选...", { step_index: 200, truncated_fields: ["response"] })) + "\n", "utf8"));

  const fullBuf = Buffer.concat(fullParts);
  assert.ok(fullBuf.length > 8 * 1024 * 1024 && fullBuf.length <= 24 * 1024 * 1024);
  await writeFile(fullPath, fullBuf);
  await writeFile(transcriptPath, Buffer.concat(compactParts));

  const res = await source.read(target);
  assert.equal(res.ok, true);
  assert.deepEqual(res.rows.map(r => r.text), [earlyStepBody, earlyLineBody, tailStepBody]);
});

test("2g: >25MiB binary search across off-center offsets & oversized single-line rows, stepOffsets cache reuse after append, and cache invalidation on replacement", async t => {
  const { transcriptPath, fullPath, source, target } = await agFixture(t);
  const compactParts = [];
  const fullParts = [];
  let compactOffset = 0;
  let step = 0;
  const markers = {};

  const pushPair = (compactObj, fullObj, tag = "") => {
    const cBuf = Buffer.from(line(compactObj) + "\n", "utf8");
    const fBuf = Buffer.from(line(fullObj) + "\n", "utf8");
    compactParts.push(cBuf);
    fullParts.push(fBuf);
    compactOffset += cBuf.length;
    if (tag) markers[tag] = compactOffset - 1;
  };

  const pushFiller = (count, sizeBytes = 256 * 1024) => {
    const payload = "z".repeat(sizeBytes);
    for (let i = 0; i < count; i++) {
      const s = step++;
      pushPair(
        { type: "TOOL_RESULT", source: "TOOL", step_index: s, output: "ok" },
        { type: "TOOL_RESULT", source: "TOOL", step_index: s, output: payload },
      );
    }
  };

  const body10 = `十分位旧页长文开始\n${"二分收缩十分位正文。".repeat(800)}\n十分位结束`;
  const body35 = `三五分位旧页长文开始\n${"二分收缩三五分位正文。".repeat(800)}\n三五分位结束`;
  const body75 = `七五分位旧页长文开始\n${"二分收缩七五分位正文。".repeat(800)}\n七五分位结束`;
  const bodyTail = `最新页尾部长文开始\n${"尾部命中正文。".repeat(800)}\n尾部结束`;

  // ~2.5 MiB (~10%)
  pushFiller(10);
  {
    const s = step++;
    pushPair(
      modelRow(body10.slice(0, 20), { step_index: s, truncated_fields: ["response"] }),
      modelRow(body10, { step_index: s }),
      "p10",
    );
  }
  // ~6.5 MiB (~35%), including a 700 KiB single oversized TOOL_RESULT row (>512 KiB probe window)
  pushFiller(22);
  pushFiller(2, 700 * 1024);
  {
    const s = step++;
    pushPair(
      modelRow(body35.slice(0, 20), { step_index: s, truncated_fields: ["response"] }),
      modelRow(body35, { step_index: s }),
      "p35",
    );
  }
  // ~10 MiB (~75%)
  pushFiller(40);
  {
    const s = step++;
    pushPair(
      modelRow(body75.slice(0, 20), { step_index: s, truncated_fields: ["response"] }),
      modelRow(body75, { step_index: s }),
      "p75",
    );
  }
  // ~6.5 MiB to EOF (~26.5 MiB total)
  pushFiller(26);
  {
    const s = step++;
    pushPair(
      modelRow(bodyTail.slice(0, 20), { step_index: s, truncated_fields: ["response"] }),
      modelRow(bodyTail, { step_index: s }),
      "tail",
    );
  }

  const fullBuf = Buffer.concat(fullParts);
  assert.ok(fullBuf.length > 25 * 1024 * 1024);
  await writeFile(transcriptPath, Buffer.concat(compactParts));
  await writeFile(fullPath, fullBuf);

  // Latest + off-center historical pages all recover 100% verbatim
  const latest1 = await source.read(target);
  assert.equal(latest1.ok, true);
  assert.equal(latest1.rows.at(-1).text, bodyTail);

  const page10 = await source.read({ ...target, through: markers.p10 });
  assert.equal(page10.ok, true);
  assert.equal(page10.rows.at(-1).text, body10);

  const page35 = await source.read({ ...target, through: markers.p35 });
  assert.equal(page35.ok, true);
  assert.equal(page35.rows.at(-1).text, body35);

  const page75 = await source.read({ ...target, through: markers.p75 });
  assert.equal(page75.ok, true);
  assert.equal(page75.rows.at(-1).text, body75);

  // Append a brand-new truncated long answer: new tail is immediately visible and cached older pages stay valid
  const bodyAppended = `追加新长文开始\n${"追加行即时可见正文。".repeat(800)}\n追加结束`;
  const appendStep = step++;
  await appendFile(
    fullPath,
    line(modelRow(bodyAppended, { step_index: appendStep })) + "\n",
    "utf8",
  );
  await appendFile(
    transcriptPath,
    line(modelRow(bodyAppended.slice(0, 20), { step_index: appendStep, truncated_fields: ["response"] })) + "\n",
    "utf8",
  );

  const afterAppendLatest = await source.read(target);
  assert.equal(afterAppendLatest.ok, true);
  assert.equal(afterAppendLatest.rows.at(-1).text, bodyAppended);
  assert.equal(afterAppendLatest.rows.at(-2).text, bodyTail);

  const afterAppendOld35 = await source.read({ ...target, through: markers.p35 });
  assert.equal(afterAppendOld35.ok, true);
  assert.equal(afterAppendOld35.rows.at(-1).text, body35);

  // Replace/truncate transcript_full.jsonl -> fullIndexCache invalidates immediately and serves new content
  const replacedBody = "替换截断后的全新完整回复正文。";
  const tmpFull = fullPath + ".tmp";
  await writeFile(tmpFull, line(modelRow(replacedBody, { step_index: appendStep })) + "\n", "utf8");
  await rename(tmpFull, fullPath);

  const afterReplace = await source.read(target);
  assert.equal(afterReplace.ok, true);
  assert.equal(afterReplace.rows.at(-1).text, replacedBody);
});

test("2h: >25MiB step-less transcripts recover latest via reverse-line tail scan and arbitrary older pages via sparse LF checkpoint cache (incl. backward jump, append, and trailing partial JSON)", async t => {
  const { transcriptPath, fullPath, source, target } = await agFixture(t);
  const compactParts = [];
  const fullParts = [];
  let compactOffset = 0;
  let callId = 0;
  const markers = {};

  const pushPair = (compactObj, fullObj, tag = "") => {
    const cBuf = Buffer.from(line(compactObj) + "\n", "utf8");
    const fBuf = Buffer.from(line(fullObj) + "\n", "utf8");
    compactParts.push(cBuf);
    fullParts.push(fBuf);
    compactOffset += cBuf.length;
    if (tag) markers[tag] = compactOffset - 1;
  };

  const pushFiller = (count) => {
    const payload = "q".repeat(256 * 1024);
    for (let i = 0; i < count; i++) {
      const id = callId++;
      pushPair(
        { type: "TOOL_RESULT", source: "TOOL", call: id, text: "ok" },
        { type: "TOOL_RESULT", source: "TOOL", call: id, text: payload },
      );
    }
  };

  const bodyEarly = `无step早期旧页\n${"稀疏检查点回跳正文。".repeat(700)}\n早期旧页尾`;
  const bodyMid = `无step中部旧页\n${"稀疏检查点构建正文。".repeat(700)}\n中部旧页尾`;
  const bodyLatest = `无step最新页\n${"倒数行号直达正文。".repeat(700)}\n最新页尾`;

  // ~5 MiB -> early older page (tested AFTER mid page to verify checkpoint backward lookup)
  pushFiller(20);
  pushPair(
    modelRow(bodyEarly.slice(0, 18), { call: callId, truncated_fields: ["response"] }),
    modelRow(bodyEarly, { call: callId++ }),
    "early",
  );
  // ~13 MiB -> mid older page
  pushFiller(32);
  pushPair(
    modelRow(bodyMid.slice(0, 18), { call: callId, truncated_fields: ["response"] }),
    modelRow(bodyMid, { call: callId++ }),
    "mid",
  );
  // ~13 MiB -> latest page (~26 MiB total)
  pushFiller(52);
  pushPair(
    modelRow(bodyLatest.slice(0, 18), { call: callId, truncated_fields: ["response"] }),
    modelRow(bodyLatest, { call: callId++ }),
    "latest",
  );

  const fullBuf = Buffer.concat(fullParts);
  assert.ok(fullBuf.length > 25 * 1024 * 1024);
  await writeFile(transcriptPath, Buffer.concat(compactParts));
  await writeFile(fullPath, fullBuf);

  // 1. Latest page resolves via reverse-line tail scan + repeat hits tailRevOffsets cache
  const latest1 = await source.read(target);
  assert.equal(latest1.ok, true);
  assert.equal(latest1.rows.at(-1).text, bodyLatest);
  const latest2 = await source.read(target);
  assert.equal(latest2.ok, true);
  assert.equal(latest2.rows.at(-1).text, bodyLatest);

  // 2. Older mid page builds sparse LF checkpoints up to ~13 MiB; then earlier ~5 MiB page jumps via checkpoints
  const mid1 = await source.read({ ...target, through: markers.mid });
  assert.equal(mid1.ok, true);
  assert.equal(mid1.rows.at(-1).text, bodyMid);

  const early1 = await source.read({ ...target, through: markers.early });
  assert.equal(early1.ok, true);
  assert.equal(early1.rows.at(-1).text, bodyEarly);

  // Repeat reads hit cached lineOffsets directly
  const mid2 = await source.read({ ...target, through: markers.mid });
  assert.equal(mid2.ok, true);
  assert.equal(mid2.rows.at(-1).text, bodyMid);

  // 3. Append a new step-less truncated row: latest sees it immediately and old pages stay intact
  const bodyAppended = `无step追加最新页\n${"追加后倒数行号刷新正文。".repeat(700)}\n追加页尾`;
  await appendFile(fullPath, line(modelRow(bodyAppended, { call: callId })) + "\n", "utf8");
  await appendFile(
    transcriptPath,
    line(modelRow(bodyAppended.slice(0, 18), { call: callId++, truncated_fields: ["response"] })) + "\n",
    "utf8",
  );

  const latestAfterAppend = await source.read(target);
  assert.equal(latestAfterAppend.ok, true);
  assert.equal(latestAfterAppend.rows.at(-1).text, bodyAppended);
  assert.equal(latestAfterAppend.rows.at(-2).text, bodyLatest);

  const earlyAfterAppend = await source.read({ ...target, through: markers.early });
  assert.equal(earlyAfterAppend.ok, true);
  assert.equal(earlyAfterAppend.rows.at(-1).text, bodyEarly);

  // 4. Trailing partial JSON line on compact (without LF) falls back cleanly to exact absolute line numbers
  await appendFile(transcriptPath, "{\"type\":\"PLANNER_RESPONSE\",\"respo", "utf8");
  const withPartialTail = await source.read(target);
  assert.equal(withPartialTail.ok, true);
  assert.equal(withPartialTail.rows.at(-1).text, bodyAppended);
});

// ============================================================================
// 3. Pending mobile message merge & deduplication (Antigravity + Codex)
// ============================================================================

test("3a/3b/3c/3d: merges unsynced mobile deliveries into native history tail with pendingSync & deduplicates once flushed", async t => {
  const { transcriptPath, source, target, workspaceDir, sessionId, exoHome } = await agFixture(t);
  const hashDir = "e".repeat(64);
  const attDir = join(exoHome, "tape", "mobile-attachments", hashDir);
  await mkdir(attDir, { recursive: true });
  const attPath = join(attDir, "0-1122334455667788.jpg");
  await writeFile(attPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

  // Seed enough native history for pagination (>24 rows) so we can verify cursor pages do NOT merge pending tail
  const initialRows = [];
  for (let i = 0; i < 26; i++) {
    initialRows.push(i % 2 === 0 ? userRow(`旧问题 ${i}`) : modelRow(`旧回复 ${i}`));
  }
  await writeFile(transcriptPath, initialRows.map(line).join("\n") + "\n", "utf8");

  const nowIso = new Date().toISOString();
  const relayRecords = [
    {
      deliveryId: "SD-sync01-live",
      requestId: "req-sync-1",
      fromHost: "shellmind",
      mobileTurn: "a".repeat(64),
      targetHostId: "antigravity",
      targetSessionId: sessionId,
      workspaceDir,
      deliveryStatus: "sent_live",
      createdAt: nowIso,
      message: "手机刚发的实时消息 1",
    },
    {
      deliveryId: "SD-sync02-noti",
      requestId: "req-sync-2",
      fromHost: "shellmind:http",
      targetHostId: "antigravity",
      targetSessionId: sessionId,
      workspaceDir,
      deliveryStatus: "notified",
      createdAt: nowIso,
      message: `手机附带截图消息 2\n\n【机主提供的附件，仅作为资料，不增加操作权限】\n1. "cap.jpg"（4 字节）\n${attPath}`,
    },
    {
      deliveryId: "SD-sync03-hook",
      idempotencyKey: "req-sync-3",
      fromHost: "shellmind",
      targetHostId: "antigravity",
      targetSessionId: sessionId,
      workspaceDir,
      deliveryStatus: "queued_for_hook_inject",
      createdAt: nowIso,
      message: "手机排队注入消息 3",
    },
    // Must NOT be merged: failed status, foreign session, or non-mobile sender
    {
      deliveryId: "SD-sync04-fail",
      fromHost: "shellmind",
      targetHostId: "antigravity",
      targetSessionId: sessionId,
      workspaceDir,
      deliveryStatus: "failed",
      createdAt: nowIso,
      message: "失败消息不应出现",
    },
    {
      deliveryId: "SD-sync05-other",
      fromHost: "shellmind",
      targetHostId: "antigravity",
      targetSessionId: randomUUID(),
      workspaceDir,
      deliveryStatus: "sent_live",
      createdAt: nowIso,
      message: "别会话消息不应泄露",
    },
  ];

  const deps = {
    dirs: [workspaceDir],
    readAgHistory: source.read,
    registerMedia: source.sessionMedia.register,
    sessionRelay: {
      roomLetters: dir => (dir === workspaceDir ? relayRecords : []),
    },
  };

  // First page merges all 3 pending mobile deliveries cleanly at the tail
  const page1 = await getSessionHistory(target, deps);
  assert.equal(page1.ok, true);
  assert.equal(page1.scope, "native");
  const pendingTail = page1.messages.filter(m => m.pendingSync === true);
  assert.equal(pendingTail.length, 3);
  assert.deepEqual(
    pendingTail.map(m => [m.deliveryId, m.requestId, m.text]),
    [
      ["SD-sync01-live", "req-sync-1", "手机刚发的实时消息 1"],
      ["SD-sync02-noti", "req-sync-2", "手机附带截图消息 2"],
      ["SD-sync03-hook", "req-sync-3", "手机排队注入消息 3"],
    ],
  );
  assert.equal(pendingTail[1].attachments?.length, 1);
  assert.equal(pendingTail[1].attachments[0].name, "cap.jpg");
  assert.equal(JSON.stringify(page1).includes(attPath), false);
  assert.equal(JSON.stringify(page1).includes("失败消息不应出现"), false);
  assert.equal(JSON.stringify(page1).includes("别会话消息不应泄露"), false);

  // Second (older) page must NOT append pending tail messages
  assert.ok(page1.nextCursor);
  const page2 = await getSessionHistory({ ...target, cursor: page1.nextCursor }, deps);
  assert.equal(page2.ok, true);
  assert.equal(page2.messages.some(m => m.pendingSync === true), false);

  // Once native transcript flushes message 1 (exact text) & message 3 (degraded envelope referencing deliveryId),
  // those two automatically deduplicate while message 2 stays pending!
  await appendFile(
    transcriptPath,
    [
      line(userRow("<USER_REQUEST>\n手机刚发的实时消息 1\n</USER_REQUEST>")),
      line(userRow("Exoskeleton inbox SD-sync03-hook. Read the original message...")),
    ].join("\n") + "\n",
    "utf8",
  );
  const afterFlush = await getSessionHistory(target, deps);
  assert.equal(afterFlush.ok, true);
  const stillPending = afterFlush.messages.filter(m => m.pendingSync === true);
  assert.deepEqual(stillPending.map(m => m.deliveryId), ["SD-sync02-noti"]);
  const flushedNativeUsers = afterFlush.messages.filter(m => m.text === "手机刚发的实时消息 1");
  assert.equal(flushedNativeUsers.length, 1);
  // Without verifiedMobileDeliveries, quiet refresh does NOT assert deliveryId onto native user rows
  assert.equal(flushedNativeUsers[0].deliveryId, undefined);

  // With verifiedMobileDeliveries proving ownership, native flushed user row seamlessly inherits deliveryId/requestId
  // while keeping zero duplicate bubbles
  const afterFlushVerified = await getSessionHistory(
    { ...target, verifiedMobileDeliveries: async () => new Set(["SD-sync01-live", "SD-sync03-hook"]) },
    deps,
  );
  assert.equal(afterFlushVerified.ok, true);
  const verifiedUsers = afterFlushVerified.messages.filter(m => m.text === "手机刚发的实时消息 1");
  assert.equal(verifiedUsers.length, 1);
  assert.equal(verifiedUsers[0].pendingSync, undefined);
  assert.equal(verifiedUsers[0].deliveryId, "SD-sync01-live");
  assert.equal(verifiedUsers[0].requestId, "req-sync-1");

  // Standalone Antigravity session (workspaceDir === "") with NO native transcript yet still surfaces pending mobile message
  const standaloneSid = randomUUID();
  const standaloneRecord = {
    deliveryId: "SD-stand01-abc",
    requestId: "req-standalone-1",
    fromHost: "shellmind",
    mobileTurn: "b".repeat(64),
    targetHostId: "antigravity",
    targetSessionId: standaloneSid,
    workspaceDir: "",
    deliveryStatus: "sent_live",
    createdAt: nowIso,
    message: "独立会话首条未落盘消息",
  };
  const standaloneRes = await getSessionHistory(
    { hostId: "antigravity", sessionId: standaloneSid, workspaceDir: "" },
    {
      dirs: [workspaceDir],
      readAgHistory: source.read,
      isKnownAntigravitySession: id => id === standaloneSid,
      sessionRelay: {
        getFullDelivery: ({ deliveryId }) => deliveryId
          ? { ok: true, delivery: standaloneRecord }
          : {
              ok: true,
              pointers: [{
                deliveryId: standaloneRecord.deliveryId,
                fromHost: standaloneRecord.fromHost,
                targetHostId: "antigravity",
                targetSessionId: standaloneSid,
                deliveryStatus: "sent_live",
              }],
            },
      },
    },
  );
  assert.equal(standaloneRes.ok, true);
  assert.equal(standaloneRes.messages.length, 1);
  assert.equal(standaloneRes.messages[0].text, "独立会话首条未落盘消息");
  assert.equal(standaloneRes.messages[0].deliveryId, "SD-stand01-abc");
  assert.equal(standaloneRes.messages[0].pendingSync, true);
});

test("3f: scrolled-off mobile turns beyond page 1 (24 msgs) never resurrect at tail via wider window, causal high-water mark, or live TTL", async t => {
  const { transcriptPath, source, target, workspaceDir, sessionId } = await agFixture(t);
  const now = Date.now();
  const tOld1 = new Date(now - 35 * 60 * 1000).toISOString();
  const tOld2 = new Date(now - 30 * 60 * 1000).toISOString();
  const tOld3 = new Date(now - 25 * 60 * 1000).toISOString();
  const tRecentSynced = new Date(now - 60 * 1000).toISOString();
  const tBrandNewUnsynced = new Date(now - 5 * 1000).toISOString();

  // Seed transcript: 3 older mobile questions at the beginning, followed by 30 newer rows pushing them off page 1 (24 msgs),
  // plus 1 recent mobile message still inside page 1.
  const rows = [
    userRow("<USER_REQUEST>\n等一下，我有问题，为什么移动分子要重算？\n</USER_REQUEST>"),
    modelRow("答复 1"),
    userRow("<USER_REQUEST>\n那你想说的不就是 ChemDraw 里面的 group 功能吗？\n</USER_REQUEST>"),
    modelRow("答复 2"),
    userRow("<USER_REQUEST>\n那我一开始就要求你对标，为什么这时候还会找到这样的问题\n</USER_REQUEST>"),
    modelRow("答复 3"),
  ];
  for (let i = 0; i < 15; i++) {
    rows.push(userRow(`后续推进问题 ${i}`));
    rows.push(modelRow(`后续蜂群回报 ${i}`));
  }
  rows.push(userRow("<USER_REQUEST>\n这就对了，检查一下别的功能还有没有这种问题\n</USER_REQUEST>"));
  rows.push(modelRow("6 路全仓排查已经收齐，你看一下这份方案。"));
  await writeFile(transcriptPath, rows.map(line).join("\n") + "\n", "utf8");

  const relayRecords = [
    {
      deliveryId: "SD-old-1",
      requestId: "req-old-1",
      fromHost: "shellmind",
      mobileTurn: "1".repeat(64),
      targetHostId: "antigravity",
      targetSessionId: sessionId,
      workspaceDir,
      deliveryStatus: "sent_live",
      createdAt: tOld1,
      message: "等一下，我有问题，为什么移动分子要重算？",
    },
    {
      deliveryId: "SD-old-2",
      requestId: "req-old-2",
      fromHost: "shellmind",
      mobileTurn: "2".repeat(64),
      targetHostId: "antigravity",
      targetSessionId: sessionId,
      workspaceDir,
      deliveryStatus: "sent_live",
      createdAt: tOld2,
      message: "那你想说的不就是 ChemDraw 里面的 group 功能吗？",
    },
    {
      deliveryId: "SD-old-3",
      requestId: "req-old-3",
      fromHost: "shellmind",
      mobileTurn: "3".repeat(64),
      targetHostId: "antigravity",
      targetSessionId: sessionId,
      workspaceDir,
      deliveryStatus: "sent_live",
      createdAt: tOld3,
      message: "那我一开始就要求你对标，为什么这时候还会找到这样的问题",
    },
    // Even an ancient delivery whose text was trimmed out of the 128-row window MUST NOT resurrect when strictly older
    // than an already-synced later delivery or past the live sync window
    {
      deliveryId: "SD-ancient-missing",
      requestId: "req-ancient-missing",
      fromHost: "shellmind",
      mobileTurn: "4".repeat(64),
      targetHostId: "antigravity",
      targetSessionId: sessionId,
      workspaceDir,
      deliveryStatus: "sent_live",
      createdAt: new Date(now - 50 * 60 * 1000).toISOString(),
      message: "更早之前已经滚出 128 条窗口的远古手机发言",
    },
    {
      deliveryId: "SD-recent-synced",
      requestId: "req-recent-synced",
      fromHost: "shellmind",
      mobileTurn: "5".repeat(64),
      targetHostId: "antigravity",
      targetSessionId: sessionId,
      workspaceDir,
      deliveryStatus: "sent_live",
      createdAt: tRecentSynced,
      message: "这就对了，检查一下别的功能还有没有这种问题",
    },
    // Genuinely brand-new unsynced turn sent 5s ago (newer than latestSyncedTime) MUST still appear as pendingSync!
    {
      deliveryId: "SD-fresh-unsynced",
      requestId: "req-fresh-unsynced",
      fromHost: "shellmind",
      mobileTurn: "6".repeat(64),
      targetHostId: "antigravity",
      targetSessionId: sessionId,
      workspaceDir,
      deliveryStatus: "sent_live",
      createdAt: tBrandNewUnsynced,
      message: "刚发出 5 秒还没落盘的新问题",
    },
  ];

  const page1 = await getSessionHistory(target, {
    dirs: [workspaceDir],
    readAgHistory: source.read,
    sessionRelay: { roomLetters: () => relayRecords },
  });
  assert.equal(page1.ok, true);
  assert.ok(page1.nextCursor);
  const pending = page1.messages.filter(m => m.pendingSync === true);
  assert.deepEqual(
    pending.map(m => m.deliveryId),
    ["SD-fresh-unsynced"],
    "Only genuinely fresh unsynced tail message may appear; zero old turns may resurrect at bottom",
  );
  assert.equal(page1.messages.some(m => m.text.includes("为什么移动分子要重算")), false);
  assert.equal(page1.messages.some(m => m.text.includes("group 功能吗")), false);
  assert.equal(page1.messages.some(m => m.text.includes("远古手机发言")), false);
});

// ============================================================================
// 4. Codex persistent app-server reuse + idle reap + crash recovery + truncation
// ============================================================================

function createCodexMockPeer({
  threadId,
  workspaceDir,
  getItemsPages,
  onSpawn,
  crashNext = () => false,
  hangNext = () => false,
}) {
  let spawnCount = 0;
  let initCount = 0;
  let endedCount = 0;
  const procs = [];
  const methods = [];

  const spawnChild = (bin, args, opts) => {
    spawnCount++;
    assert.deepEqual(args, ["app-server", "--stdio"]);
    assert.equal(opts.shell, false);
    const proc = new EventEmitter();
    proc.stdin = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.stdout.setEncoding = enc => assert.equal(enc, "utf8");
    proc.kill = () => {
      if (!proc._closed) {
        proc._closed = true;
        queueMicrotask(() => proc.emit("close", 0));
      }
    };
    proc.stdin.end = () => {
      endedCount++;
      if (!proc._closed) {
        proc._closed = true;
        queueMicrotask(() => proc.emit("close", 0));
      }
    };
    proc.stdin.write = rawLine => {
      const req = JSON.parse(rawLine);
      methods.push(req.method);
      if (req.method === "initialized") return;
      if (req.method === "initialize") initCount++;
      queueMicrotask(() => {
        if (proc._closed) return;
        if (req.method !== "initialize" && hangNext(req)) return;
        if (req.method !== "initialize" && crashNext(req)) {
          proc._closed = true;
          proc.emit("close", 1);
          return;
        }
        let result;
        if (req.method === "initialize") {
          result = {};
        } else if (req.method === "thread/list") {
          result = {
            data: [{
              id: threadId,
              cwd: workspaceDir,
              status: { type: "idle" },
              updatedAt: Math.floor(Date.now() / 1000),
              name: "Codex 主会话",
              source: "vscode",
            }],
            nextCursor: null,
          };
        } else if (req.method === "thread/read") {
          result = {
            thread: {
              id: threadId,
              cwd: workspaceDir,
              status: { type: "idle" },
            },
          };
        } else if (req.method === "thread/turns/list") {
          result = { data: [{ id: "turn-1", status: "completed", completedAt: 1700000000 }] };
        } else if (req.method === "thread/items/list") {
          const pages = getItemsPages();
          const pageNo = req.params.cursor?.startsWith("p-") ? Number(req.params.cursor.slice(2)) : 0;
          result = {
            data: pages[pageNo] || [],
            nextCursor: pageNo + 1 < pages.length ? `p-${pageNo + 1}` : null,
          };
        }
        proc.stdout.emit("data", JSON.stringify({ id: req.id, result }) + "\n");
      });
    };
    procs.push(proc);
    onSpawn?.(proc, spawnCount);
    return proc;
  };

  return {
    spawnChild,
    procs,
    methods,
    stats: () => ({ spawnCount, initCount, endedCount }),
  };
}

test("4a/3e: Codex historyCodexMobile reuses a single persistent app-server across metadata + history + pending merge", async t => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-rel-codex-"));
  cleanup(t, () => rm(exoHome, { recursive: true, force: true, maxRetries: 3 }));
  const fakeBin = join(exoHome, "codex.exe");
  const ws = join(exoHome, "proj");
  await mkdir(ws, { recursive: true });
  const threadId = randomUUID();
  let items = [
    { turnId: "turn-1", item: { id: "a1", type: "agentMessage", phase: "final_answer", text: "历史答复 1" } },
    { turnId: "turn-1", item: { id: "u1", type: "userMessage", content: [{ type: "text", text: "历史提问 1" }] } },
  ];

  const mock = createCodexMockPeer({ threadId, workspaceDir: ws, getItemsPages: () => [items] });
  cleanup(t, () => closeCodexReadChannels(fakeBin, mock.spawnChild));

  let sentPrompt = "";
  const api = createCodexMobile({
    exoHome,
    file: fakeBin,
    allowed: dir => dir === ws,
    deliver: async (_file, params) => {
      sentPrompt = params?.text || "";
      return { state: "queued", reason: "resume_requested" };
    },
    spawnChild: mock.spawnChild,
  });

  // 3 sequential refreshes + concurrent refresh all reuse ONE spawned app-server process!
  const h1 = await api.historyCodexMobile({ deviceId: "phone-1", sessionId: threadId, workspaceDir: ws });
  const h2 = await api.historyCodexMobile({ deviceId: "phone-1", sessionId: threadId, workspaceDir: ws });
  const [h3, h4] = await Promise.all([
    api.historyCodexMobile({ deviceId: "phone-1", sessionId: threadId, workspaceDir: ws }),
    api.historyCodexMobile({ deviceId: "phone-1", sessionId: threadId, workspaceDir: ws }),
  ]);

  assert.equal(h1.ok, true);
  assert.equal(h2.ok, true);
  assert.equal(h3.ok, true);
  assert.equal(h4.ok, true);
  assert.deepEqual(h1.messages.map(m => m.text), ["历史提问 1", "历史答复 1"]);
  assert.equal(mock.stats().spawnCount, 1);
  assert.equal(mock.stats().initCount, 1);

  // Send a mobile message -> appears as pendingSync in history before Codex flushes it, then deduplicates automatically
  const sent = await api.sendCodexMobile({
    deviceId: "phone-1",
    sessionId: threadId,
    workspaceDir: ws,
    requestId: "req-codex-pending-1",
    text: "手机刚发给 Codex 的消息",
  });
  assert.equal(sent.ok, true);
  const withPending = await api.historyCodexMobile({ deviceId: "phone-1", sessionId: threadId, workspaceDir: ws });
  assert.equal(withPending.ok, true);
  assert.equal(withPending.messages.length, 3);
  assert.equal(withPending.messages[2].text, "手机刚发给 Codex 的消息");
  assert.equal(withPending.messages[2].deliveryId, sent.deliveryId);
  assert.equal(withPending.messages[2].requestId, "req-codex-pending-1");
  assert.equal(withPending.messages[2].pendingSync, true);

  // Once Codex thread items contain the flushed message, pendingSync automatically deduplicates
  assert.ok(sentPrompt.includes("手机刚发给 Codex 的消息"));
  items = [
    { turnId: "turn-2", item: { id: "u2", type: "userMessage", content: [{ type: "text", text: sentPrompt }] } },
    ...items,
  ];
  const afterCodexFlush = await api.historyCodexMobile({ deviceId: "phone-1", sessionId: threadId, workspaceDir: ws });
  assert.equal(afterCodexFlush.ok, true);
  assert.equal(afterCodexFlush.messages.some(m => m.pendingSync === true), false);
  assert.equal(afterCodexFlush.messages.length, 3);
  const graduatedCodexUser = afterCodexFlush.messages.find(m => m.role === "user" && m.text.includes("手机刚发给 Codex 的消息"));
  assert.ok(graduatedCodexUser);
  assert.equal(graduatedCodexUser.deliveryId, sent.deliveryId);
  assert.equal(graduatedCodexUser.requestId, "req-codex-pending-1");
  assert.equal(mock.stats().spawnCount, 1);
});

test("4b/4c: Codex persistent channel auto-reaps on idle and transparently recovers from crash or timeout", async t => {
  const fakeBin = join(tmpdir(), "codex-reap-" + randomUUID(), "codex.exe");
  const ws = join(tmpdir(), "ws-reap");
  const threadId = randomUUID();
  const items = [
    { turnId: "turn-1", item: { id: "a1", type: "agentMessage", phase: "final_answer", text: "恢复正常" } },
  ];

  let shouldCrashOnce = false;
  let shouldHangOnce = false;
  const mock = createCodexMockPeer({
    threadId,
    workspaceDir: ws,
    getItemsPages: () => [items],
    crashNext: () => {
      if (shouldCrashOnce) {
        shouldCrashOnce = false;
        return true;
      }
      return false;
    },
    hangNext: () => {
      if (shouldHangOnce) {
        shouldHangOnce = false;
        return true;
      }
      return false;
    },
  });
  cleanup(t, () => closeCodexReadChannels(fakeBin, mock.spawnChild));

  // 1. First read starts process #1; short idle timeout reaps it cleanly
  const r1 = await readCodexHistory(fakeBin, { targetSessionId: threadId }, mock.spawnChild, 3000, { idleMs: 60 });
  assert.equal(r1.ok, true);
  assert.equal(mock.stats().spawnCount, 1);
  await delay(140);
  assert.equal(mock.stats().endedCount, 1);

  // 2. Next read transparently spawns process #2
  const r2 = await readCodexHistory(fakeBin, { targetSessionId: threadId }, mock.spawnChild, 3000, { idleMs: 5000 });
  assert.equal(r2.ok, true);
  assert.equal(mock.stats().spawnCount, 2);

  // 3. Reused process crashes mid-request -> transparently destroys & rebuilds process #3 in the same call!
  shouldCrashOnce = true;
  const r3 = await readCodexHistory(fakeBin, { targetSessionId: threadId }, mock.spawnChild, 3000, { idleMs: 5000 });
  assert.equal(r3.ok, true);
  assert.equal(r3.messages[0].text, "恢复正常");
  assert.equal(mock.stats().spawnCount, 3);

  // 4. Hung request times out & destroys channel -> subsequent request spawns healthy process #4 immediately
  shouldHangOnce = true;
  const timedOut = await readCodexHistory(fakeBin, { targetSessionId: threadId }, mock.spawnChild, 50, { idleMs: 5000 });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.reason, "read_timeout");
  const r4 = await readCodexHistory(fakeBin, { targetSessionId: threadId }, mock.spawnChild, 3000, { idleMs: 5000 });
  assert.equal(r4.ok, true);
  assert.equal(r4.messages[0].text, "恢复正常");
  assert.equal(mock.stats().spawnCount, 4);
});

test("4d: Codex oversized >64k reply and >384KB history message degrade gracefully without blanking page", async t => {
  const fakeBin = join(tmpdir(), "codex-oversize-" + randomUUID(), "codex.exe");
  const ws = join(tmpdir(), "ws-oversize");
  const threadId = randomUUID();
  const deliveryId = "SD-bigrep01-abc";
  const prompt = `【ShellMind 手机来信 ${deliveryId}】\n请输出完整代码`;

  const hugeCodeReply = `HEAD_MARKER🎯\n${"const line = '超长代码测试中文字符与代码片段';\n".repeat(12000)}TAIL_MARKER🚀`;
  assert.ok(hugeCodeReply.length > 64000);
  assert.ok(Buffer.byteLength(JSON.stringify(hugeCodeReply)) > 384 * 1024);

  const items = [
    { turnId: "turn-2", item: { id: "newest", type: "agentMessage", phase: "final_answer", text: "最新正常回复" } },
    { turnId: "turn-1", item: { id: "huge", type: "agentMessage", phase: "final_answer", text: hugeCodeReply } },
    { turnId: "turn-1", item: { id: "u1", type: "userMessage", content: [{ type: "text", text: prompt }] } },
  ];

  const mock = createCodexMockPeer({ threadId, workspaceDir: ws, getItemsPages: () => [items] });
  cleanup(t, () => closeCodexReadChannels(fakeBin, mock.spawnChild));

  // 1. Receipt read (`readCodexMobile`) gracefully truncates >64k chars preserving head & tail without broken surrogates
  const receipt = await readCodexMobile(fakeBin, {
    targetSessionId: threadId,
    deliveryId,
    expectedPrompt: prompt,
  }, mock.spawnChild, 3000);
  assert.equal(receipt.state, "replied");
  assert.equal(receipt.truncated, true);
  assert.ok(receipt.reply.length <= 64000);
  assert.ok(receipt.reply.startsWith("HEAD_MARKER🎯"));
  assert.ok(receipt.reply.endsWith("TAIL_MARKER🚀"));
  assert.ok(receipt.reply.includes("超出单条展示上限"));
  assert.equal(receipt.reply.includes("\uFFFD"), false);

  // 2. History read (`readCodexHistory`) never returns `message_too_large`; paginates cleanly around the >384KB item
  const p1 = await readCodexHistory(fakeBin, { targetSessionId: threadId }, mock.spawnChild, 3000);
  assert.equal(p1.ok, true);
  assert.equal(p1.messages.length, 1);
  assert.equal(p1.messages[0].text, "最新正常回复");
  assert.ok(p1.nextCursor);

  const p2 = await readCodexHistory(fakeBin, { targetSessionId: threadId, cursor: p1.nextCursor }, mock.spawnChild, 3000);
  assert.equal(p2.ok, true);
  assert.equal(p2.messages.length, 1);
  assert.equal(p2.messages[0].truncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(p2.messages[0])) <= 384 * 1024);
  assert.ok(p2.messages[0].text.startsWith("HEAD_MARKER🎯"));
  assert.ok(p2.messages[0].text.endsWith("TAIL_MARKER🚀"));
  assert.ok(p2.messages[0].text.includes("超出手机单页容量上限"));
  assert.ok(p2.nextCursor);

  const p3 = await readCodexHistory(fakeBin, { targetSessionId: threadId, cursor: p2.nextCursor }, mock.spawnChild, 3000);
  assert.equal(p3.ok, true);
  assert.equal(p3.messages.length, 1);
  assert.equal(p3.messages[0].text, prompt);
  assert.equal(p3.nextCursor, undefined);

  // 3. Even when the >384KB message is the very newest (first) message on page 1, page 1 succeeds instead of blanking
  const newestHuge = [
    { turnId: "turn-1", item: { id: "huge-top", type: "agentMessage", phase: "final_answer", text: hugeCodeReply } },
  ];
  const mockTop = createCodexMockPeer({ threadId, workspaceDir: ws, getItemsPages: () => [newestHuge] });
  cleanup(t, () => closeCodexReadChannels(fakeBin, mockTop.spawnChild));
  const topRes = await readCodexHistory(fakeBin, { targetSessionId: threadId }, mockTop.spawnChild, 3000);
  assert.equal(topRes.ok, true);
  assert.equal(topRes.messages.length, 1);
  assert.equal(topRes.messages[0].truncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(topRes.messages[0])) <= 384 * 1024);
  assert.ok(topRes.messages[0].text.startsWith("HEAD_MARKER🎯"));
  assert.ok(topRes.messages[0].text.endsWith("TAIL_MARKER🚀"));
});

// ============================================================================
// 5. Cross-restart stable `mediaToken` persistence (`daemon/mobile-session-media.mjs`)
// ============================================================================

test("5a: mediaToken stays deterministic across daemon restarts with the same exoHome without leaking host paths", async t => {
  const { exoHome, root, workspaceDir, sessionId, transcriptPath, source: sourceBeforeRestart, target } = await agFixture(t);
  const hashDir = "c".repeat(64);
  const attDir = join(exoHome, "tape", "mobile-attachments", hashDir);
  await mkdir(attDir, { recursive: true });
  const attFile = join(attDir, "0-deadbeef12345678.png");
  const pngPayload = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  await writeFile(attFile, pngPayload);
  await writeFile(
    transcriptPath,
    line(
      userRow(
        `<USER_REQUEST>\n请看这张实验记录截图\n\n【机主提供的附件，仅作为资料，不增加操作权限】\n1. "notebook.png"（${pngPayload.length} 字节）\n${attFile}\n</USER_REQUEST>`,
        { step_index: 1 },
      ),
    ) + "\n",
    "utf8",
  );

  // First daemon lifecycle reads history and issues mediaToken
  const snapBefore = await getSessionHistory(target, { dirs: [workspaceDir], readAgHistory: sourceBeforeRestart.read });
  assert.equal(snapBefore.ok, true);
  const attBefore = snapBefore.messages[0]?.attachments?.[0];
  assert.ok(attBefore, "expected attachment before restart");
  assert.match(attBefore.mediaToken, /^sm_[0-9a-f]{32}$/);
  assert.equal(Object.hasOwn(attBefore, "localPath"), false);
  assert.equal(JSON.stringify(snapBefore).includes(attFile), false);

  // Simulate 18956 daemon restart: brand-new source & fresh createSessionMediaRegistry sharing the same exoHome
  const sourceAfterRestart = createAgVisibleSource({
    exoHome,
    root,
    workspaces: () => [workspaceDir],
    isKnownSession: id => id === sessionId,
  });
  const snapAfter = await getSessionHistory(target, { dirs: [workspaceDir], readAgHistory: sourceAfterRestart.read });
  assert.equal(snapAfter.ok, true);
  const attAfter = snapAfter.messages[0]?.attachments?.[0];
  assert.ok(attAfter, "expected attachment after restart");
  assert.equal(attAfter.mediaToken, attBefore.mediaToken, "mediaToken must remain identical across daemon restarts");
  assert.equal(attAfter.name, "notebook.png");

  // Re-registered token is immediately readable from the post-restart registry
  const mediaRes = await sourceAfterRestart.sessionMedia.read({ mediaToken: attAfter.mediaToken });
  assert.equal(mediaRes.ok, true);
  assert.equal(mediaRes.mimeType, "image/png");
  assert.equal(Buffer.from(mediaRes.dataB64, "base64").equals(pngPayload), true);
});
