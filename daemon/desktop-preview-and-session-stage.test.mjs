/**
 * Desktop Backend & Professional Image/Spectrum Gallery Viewer Regression Suite
 * (`daemon/desktop-preview-and-session-stage.test.mjs`).
 *
 * Covers Worker D-A deliverables:
 *  1. Built-in professional zoom/pan/compare image gallery on `/api/workbench-v2/preview`
 *     plus `?raw=1&itemIndex=N` binary streaming & path-traversal rejection.
 *  2. Unified internal/plugin directory exclusion (`isInternalExcludedWorkspaceDir`)
 *     eliminating `workbench-ui` & brain scratch hijacking at boot & runtime.
 *  3. Global recent previews index `GET /api/workbench-v2/previews/recent`.
 *  4. Desktop same-origin multi-harness `GET /api/workbench-v2/sessions/history`,
 *     `POST /api/workbench-v2/sessions/send`, internal relay envelope unwrapping,
 *     mobile timestamp prefix dedup, stale `running -> idle` decay & `lastMessagePreview`.
 *  5. Electron `powerMonitor` suspend/resume/unlock-screen self-heal contract.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startExoskeletonDaemon } from "./server.mjs";
import {
  isInternalExcludedWorkspaceDir,
  renderImageGalleryHtml,
  resolveSafeInitialWorkspaceDir,
  validateExplicitWorkspacePath,
} from "./server-workspace-helpers.mjs";
import {
  enhanceVisibleMessages,
  getSessionHistory,
  normalizeForDedup,
  stripMobileTimePrefix,
  unwrapInternalRelayEnvelope,
} from "./session-visible-history.mjs";
import {
  enrichSessionListEntry,
  formatLastMessagePreview,
  normalizeSessionRunState,
} from "./session-activity.mjs";
import { renderCockpitScript } from "./cockpit-script.mjs";
import { renderCockpitStyles } from "./cockpit-styles.mjs";
import { renderStandaloneHtml } from "./standalone-ui.mjs";
import { listMobileCodex, mobileCodexHistory, mobileCodexTurn } from "./mobile-codex-target.mjs";
import { createE2eeStreamHandlers } from "./e2ee-stream-handlers.mjs";
import { saveProjectAlias } from "./workspace-display.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const DAEMON_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = dirname(DAEMON_DIR);

// Minimal valid 1x1 PNG payloads with distinct color bytes to prove per-item accuracy
const makeTaggedPng = (tagByte) => Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
  0x00, 0x00, 0x00, 0x04, 0x74, 0x45, 0x58, 0x74,
  0x41, 0x00, 0x42, tagByte & 0xff,
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function cleanupLater(t, fn) {
  if (typeof t?.after === "function") t.after(fn);
  else if (typeof t?.onTestFinished === "function") t.onTestFinished(fn);
}

// ============================================================================
// 1. Unified internal directory exclusion & boot fallback
// ============================================================================

test("isInternalExcludedWorkspaceDir blocks plugin/sidecar/brain dirs while preserving real projects & scratch repos", () => {
  const excludedSamples = [
    "C:\\Users\\alice\\.gemini\\config\\plugins\\exoskeleton-shell",
    "C:\\Users\\alice\\.gemini\\config\\plugins\\exoskeleton-shell\\sidecars\\workbench-ui",
    "C:\\Users\\alice\\.gemini\\config\\plugins\\other-plugin\\dist",
    "C:\\work\\dsh-workbench-v2\\shells\\antigravity\\sidecars\\workbench-ui",
    "C:\\work\\dsh-workbench-v2\\shells\\antigravity",
    "C:\\Users\\alice\\.gemini\\antigravity\\brain\\dad5c970-fc4e-46cd-827d-cc23975e0290\\scratch",
    "C:\\Users\\alice\\.gemini\\antigravity\\brain\\dad5c970-fc4e-46cd-827d-cc23975e0290",
    "C:\\Users\\alice\\.exoskeleton\\worktrees\\T-001",
    "/home/user/.gemini/config/plugins/workbench-ui",
    "/repo/shells/antigravity/sidecars/project-inbox",
  ];
  for (const dir of excludedSamples) {
    assert.equal(isInternalExcludedWorkspaceDir(dir), true, `Expected excluded: ${dir}`);
  }

  const allowedSamples = [
    "C:\\Users\\alice\\.gemini\\antigravity\\scratch\\dsh-workbench-v2",
    "C:\\Users\\alice\\.gemini\\antigravity\\scratch\\nmr-engine",
    "D:\\projects\\ChemSmith",
    "/home/dev/work/my-app",
  ];
  for (const dir of allowedSamples) {
    assert.equal(isInternalExcludedWorkspaceDir(dir), false, `Expected allowed: ${dir}`);
  }
});

test("resolveSafeInitialWorkspaceDir & daemon boot never admit workbench-ui into workspaces or activeWorkspaceDir", async (t) => {
  const root = makeTempDir("exo-da-excl-");
  cleanupLater(t, () => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));

  const fakeWorkbenchUi = join(root, ".gemini", "config", "plugins", "exoskeleton-shell", "sidecars", "workbench-ui");
  const fakeBrainScratch = join(root, ".gemini", "antigravity", "brain", randomUUID(), "scratch");
  const realProject = join(root, "real-projects", "nmr-engine");
  mkdirSync(fakeWorkbenchUi, { recursive: true });
  mkdirSync(fakeBrainScratch, { recursive: true });
  mkdirSync(join(realProject, ".workbench"), { recursive: true });
  writeFileSync(join(realProject, ".workbench", "blueprint.json"), JSON.stringify({ projectName: "NMR 谱图引擎" }), "utf8");

  // Direct explicit validation rejects both excluded dirs
  assert.throws(() => validateExplicitWorkspacePath(fakeWorkbenchUi), /内部插件|插件安装目录/);
  assert.throws(() => validateExplicitWorkspacePath(fakeBrainScratch), /内部插件/);

  // Case A: Boot from workbench-ui with NO prior real projects -> workspaces is empty, activeWorkspaceDir is ""
  const homeEmpty = join(root, "exo-home-empty");
  mkdirSync(homeEmpty, { recursive: true });
  const daemonEmpty = await startExoskeletonDaemon({
    homeDir: homeEmpty,
    workspaceDir: fakeWorkbenchUi,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
  });
  cleanupLater(t, () => daemonEmpty.close());

  const wsEmptyRes = await fetch(`${daemonEmpty.apiBase}/workspaces`);
  const wsEmptyJson = await wsEmptyRes.json();
  assert.equal(wsEmptyRes.status, 200);
  assert.equal(wsEmptyJson.ok, true);
  assert.deepEqual(wsEmptyJson.workspaces, []);
  assert.equal(wsEmptyJson.activeWorkspaceDir, "");

  // Attempting POST /workspaces/active with workbench-ui is rejected with 400
  const rejectRes = await fetch(`${daemonEmpty.apiBase}/workspaces/active`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspaceDir: fakeWorkbenchUi }),
  });
  assert.equal(rejectRes.status, 400);

  // Case B: Boot from workbench-ui when a real project exists in project-aliases.json -> auto-falls back to realProject!
  const homeWithReal = join(root, "exo-home-real");
  mkdirSync(homeWithReal, { recursive: true });
  saveProjectAlias(homeWithReal, realProject, "NMR 谱图引擎");
  const resolved = resolveSafeInitialWorkspaceDir(fakeWorkbenchUi, { exoHome: homeWithReal });
  assert.equal(resolved.excludedInput, true);
  assert.equal(resolved.placeholderOnly, false);
  assert.equal(resolved.workspaceDir.toLowerCase(), realProject.toLowerCase());

  const daemonFallback = await startExoskeletonDaemon({
    homeDir: homeWithReal,
    workspaceDir: fakeWorkbenchUi,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
  });
  cleanupLater(t, () => daemonFallback.close());

  const wsRealRes = await fetch(`${daemonFallback.apiBase}/workspaces`);
  const wsRealJson = await wsRealRes.json();
  assert.equal(wsRealJson.ok, true);
  assert.equal(wsRealJson.activeWorkspaceDir.toLowerCase(), realProject.toLowerCase());
  assert.equal(wsRealJson.workspaces.length, 1);
  assert.equal(wsRealJson.workspaces[0].workspaceDir.toLowerCase(), realProject.toLowerCase());
  assert.equal(JSON.stringify(wsRealJson).includes("workbench-ui"), false);
});

// ============================================================================
// 2. Built-in professional image/spectrum gallery viewer & recent previews index
// ============================================================================

test("built-in image gallery serves zoom/pan/compare HTML by default, streams ?raw=1&itemIndex=N safely, and indexes /previews/recent", async (t) => {
  const root = makeTempDir("exo-da-preview-");
  cleanupLater(t, () => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));

  const exoHome = join(root, "exo-home");
  const nmrWs = join(root, "projects", "nmr-engine");
  const chemWs = join(root, "projects", "chemsmith");
  const secretOutside = join(root, "secret.png");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(join(nmrWs, ".workbench", "preview", "spectra-v9"), { recursive: true });
  mkdirSync(join(chemWs, ".workbench", "preview"), { recursive: true });
  writeFileSync(secretOutside, makeTaggedPng(0xff));

  // Create 6 MestReNova spectrum PNGs with unique marker bytes
  const spectrumItems = [];
  const expectedPngs = [];
  for (let i = 0; i < 6; i += 1) {
    const fileName = `0${i + 1}_spectrum_${i === 0 ? "full" : `region_${i}`}.png`;
    const relPath = `.workbench/preview/spectra-v9/${fileName}`;
    const bytes = makeTaggedPng(0x10 + i);
    writeFileSync(join(nmrWs, relPath), bytes);
    expectedPngs.push(bytes);
    spectrumItems.push({ path: relPath, label: `谱图 ${i + 1} · ${fileName}` });
  }

  // Also create an HTML preview in nmrWs to confirm HTML previews stay untouched
  writeFileSync(join(nmrWs, ".workbench", "preview", "report.html"), "<!doctype html><h1>NMR 报告</h1>", "utf8");
  writeFileSync(
    join(nmrWs, ".workbench", "preview", "versions.json"),
    JSON.stringify({
      currentVersionId: "nmr-v9-spectra",
      versions: [
        {
          versionId: "nmr-v9-report",
          label: "文字报告",
          kind: "web",
          filePath: ".workbench/preview/report.html",
          registeredAt: "2026-12-29T08:00:00.000Z",
        },
        {
          versionId: "nmr-v9-spectra",
          label: "v9 去鬼影 6 联谱图",
          kind: "images",
          filePath: ".workbench/preview/spectra-v9",
          items: spectrumItems,
          registeredAt: "2026-12-30T04:30:00.000Z",
        },
      ],
    }, null, 2),
    "utf8",
  );

  // Create a second project's single-image preview registered in project-aliases.json
  const singlePng = makeTaggedPng(0xaa);
  writeFileSync(join(chemWs, ".workbench", "preview", "scheme.png"), singlePng);
  writeFileSync(
    join(chemWs, ".workbench", "preview", "versions.json"),
    JSON.stringify({
      currentVersionId: "chem-scheme-v2",
      versions: [
        {
          versionId: "chem-scheme-v2",
          label: "糖基化路线图 v2",
          kind: "images",
          filePath: ".workbench/preview/scheme.png",
          registeredAt: "2026-12-30T05:00:00.000Z",
        },
      ],
    }, null, 2),
    "utf8",
  );
  saveProjectAlias(exoHome, nmrWs, "NMR 精修引擎");
  saveProjectAlias(exoHome, chemWs, "ChemSmith 化学绘图");

  const daemon = await startExoskeletonDaemon({
    homeDir: exoHome,
    workspaceDir: nmrWs,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
  });
  cleanupLater(t, () => daemon.close());

  // 1. Browser/iframe GET without ?raw=1 returns the zero-dependency professional gallery HTML
  const galleryRes = await fetch(
    `${daemon.apiBase}/preview?versionId=nmr-v9-spectra`,
    { headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8" } },
  );
  assert.equal(galleryRes.status, 200);
  assert.match(galleryRes.headers.get("content-type") || "", /text\/html/i);
  const html = await galleryRes.text();
  assert.ok(html.includes("v9 去鬼影 6 联谱图"));
  assert.ok(html.includes("computeFitScale"));
  assert.ok(html.includes("MIN_SCALE = 0.25"));
  assert.ok(html.includes("MAX_SCALE = 8.0"));
  assert.ok(html.includes("双图对比"));
  assert.ok(html.includes("原图下载"));
  assert.ok(html.includes("对当前图提修改意见"));
  assert.ok(html.includes("exo:preview-feedback"));
  assert.ok(html.includes("raw=1\\u0026itemIndex=5") || html.includes("raw=1&itemIndex=5"));
  assert.ok(html.includes("谱图 6"));

  // 2. ?raw=1&itemIndex=N returns exact binary PNG bytes for each item
  for (let i = 0; i < 6; i += 1) {
    const rawRes = await fetch(`${daemon.apiBase}/preview?versionId=nmr-v9-spectra&raw=1&itemIndex=${i}`);
    assert.equal(rawRes.status, 200);
    assert.equal(rawRes.headers.get("content-type"), "image/png");
    const buf = Buffer.from(await rawRes.arrayBuffer());
    assert.equal(buf.equals(expectedPngs[i]), true, `Mismatch on itemIndex=${i}`);
  }

  // 3. Explicit Accept: image/* (e.g. <img> tag) stays backward compatible and returns raw PNG bytes
  const imgAcceptRes = await fetch(`${daemon.apiBase}/preview?versionId=nmr-v9-spectra`, {
    headers: { accept: "image/avif,image/webp,image/png,image/*,*/*;q=0.8" },
  });
  assert.equal(imgAcceptRes.status, 200);
  assert.equal(imgAcceptRes.headers.get("content-type"), "image/png");
  assert.equal(Buffer.from(await imgAcceptRes.arrayBuffer()).equals(expectedPngs[0]), true);

  // 4. HTML preview version still serves raw HTML untouched
  const htmlVerRes = await fetch(`${daemon.apiBase}/preview?versionId=nmr-v9-report`, {
    headers: { accept: "text/html" },
  });
  assert.equal(htmlVerRes.status, 200);
  assert.ok((await htmlVerRes.text()).includes("<h1>NMR 报告</h1>"));

  // 5. Invalid itemIndex & path traversal are strictly rejected
  const badIdxRes = await fetch(`${daemon.apiBase}/preview?versionId=nmr-v9-spectra&raw=1&itemIndex=../../secret`);
  assert.equal(badIdxRes.status, 400);
  const oobIdxRes = await fetch(`${daemon.apiBase}/preview?versionId=nmr-v9-spectra&raw=1&itemIndex=99`);
  assert.equal(oobIdxRes.status, 404);
  const traversalRes = await fetch(`${daemon.apiBase}/preview/nmr-v9-spectra/..%2F..%2F..%2Fsecret.png`);
  assert.equal(traversalRes.status, 403);

  // 6. GET /api/workbench-v2/previews/recent scans all real projects and sorts descending by registeredAt
  const recentRes = await fetch(`${daemon.apiBase}/previews/recent`);
  assert.equal(recentRes.status, 200);
  const recentJson = await recentRes.json();
  assert.equal(recentJson.ok, true);
  assert.equal(recentJson.items.length, 3);
  assert.deepEqual(
    recentJson.items.map((x) => [x.projectName, x.versionId, x.kind, x.itemCount, x.isCurrent]),
    [
      ["ChemSmith 化学绘图", "chem-scheme-v2", "images", 1, true],
      ["NMR 精修引擎", "nmr-v9-spectra", "images", 6, true],
      ["NMR 精修引擎", "nmr-v9-report", "web", 1, false],
    ],
  );
  assert.ok(recentJson.items[0].previewUrl.includes("versionId=chem-scheme-v2"));

  // Limit query bounds the list cleanly
  const limitedRes = await fetch(`${daemon.apiBase}/previews/recent?limit=2`);
  const limitedJson = await limitedRes.json();
  assert.equal(limitedJson.items.length, 2);

  // Direct pure renderer smoke check for XSS escaping
  const xssHtml = renderImageGalleryHtml({
    versionId: "v</script><img onerror=alert(1)>",
    label: "谱图 <script>evil()</script>",
    items: [{ path: "a.png", label: "图 1 </script>" }],
  });
  assert.equal(xssHtml.includes("<script>evil()</script>"), false);
});

// ============================================================================
// 3. Internal relay envelope unwrapping, mobile prefix dedup, stale decay & preview
// ============================================================================

test("unwrapInternalRelayEnvelope unwraps machine collaboration envelopes without touching human messages", () => {
  const collabMsg =
    "外骨骼项目 a1b2c3d4e5f60708（C:\\work\\dsh-workbench-v2）收到来自 antigravity 的协作消息 SD-abc12345-xy12。\n\n" +
    "消息正文：\n请复核一下 desktop-preview 的双图同步缩放逻辑。\n\n" +
    "请按 deliveryId=SD-abc12345-xy12 核对并签收；属于当前项目已定分工且在项目目录安全范围内的协作任务请直接接力执行。";

  const unwrapped = unwrapInternalRelayEnvelope(collabMsg);
  assert.equal(unwrapped.matched, true);
  assert.equal(unwrapped.text, "请复核一下 desktop-preview 的双图同步缩放逻辑。");
  assert.deepEqual(unwrapped.relayMeta, {
    fromHost: "antigravity",
    deliveryId: "SD-abc12345-xy12",
    isInternalRelay: true,
    projectHash: "a1b2c3d4e5f60708",
  });

  const replyEnvelope =
    "外骨骼项目 a1b2c3d4e5f60708（C:\\work\\dsh-workbench-v2）原收件端已有回信 SD-rep99887-z1（对应原投递 SD-abc12345-xy12，来自 codex）。\n\n" +
    "消息正文：\n已复核完毕，全部边界用例已通过。\n\n" +
    "请按 deliveryId=SD-rep99887-z1 核对并签收。";
  const unwrappedReply = unwrapInternalRelayEnvelope(replyEnvelope);
  assert.equal(unwrappedReply.matched, true);
  assert.equal(unwrappedReply.text, "已复核完毕，全部边界用例已通过。");
  assert.equal(unwrappedReply.relayMeta.fromHost, "codex");
  assert.equal(unwrappedReply.relayMeta.deliveryId, "SD-rep99887-z1");
  assert.equal(unwrappedReply.relayMeta.replyTo, "SD-abc12345-xy12");
  assert.equal(unwrappedReply.relayMeta.isInternalRelay, true);

  // Ordinary human message stays untouched
  const humanMsg = "外骨骼项目今天进展怎么样？顺便把消息正文发我看看。";
  assert.deepEqual(unwrapInternalRelayEnvelope(humanMsg), { matched: false, text: humanMsg });

  // Mobile timestamp prefix normalization strips both `/` and `-` date forms
  assert.equal(stripMobileTimePrefix("来自手机 · 2026/12/30 09:15:22\n看一下最新谱图"), "看一下最新谱图");
  assert.equal(stripMobileTimePrefix("来自手机 • 2026-12-30 9:05 看一下最新谱图"), "看一下最新谱图");
  assert.equal(
    normalizeForDedup("来自手机 · 2026/12/30 09:15:22\n看一下最新谱图"),
    normalizeForDedup("看一下最新谱图"),
  );
});

test("getSessionHistory deduplicates mobile-prefixed turns & unwraps internal relay envelopes", async () => {
  const sid = randomUUID();
  const ws = join(tmpdir(), "exo-da-hist-ws");
  const nowIso = new Date().toISOString();
  const envelopeText =
    "外骨骼项目 1234567890abcdef（C:\\demo）收到来自 codex 的协作消息 SD-rel7788-a1。\n\n" +
    "消息正文：\n这是后端核对结论，已经更新接口签名。\n\n" +
    "请按 deliveryId=SD-rel7788-a1 核对并签收。";

  const res = await getSessionHistory(
    { hostId: "antigravity", sessionId: sid, workspaceDir: ws, limit: 40 },
    {
      dirs: [ws],
      readAgHistory: async () => ({
        ok: true,
        hostId: "antigravity",
        sessionId: sid,
        workspaceDir: ws,
        rows: [
          { pos: 1, role: "user", phase: "user", text: envelopeText },
          { pos: 2, role: "assistant", phase: "final_answer", text: "收到，已经接入。" },
          { pos: 3, role: "user", phase: "user", text: "来自手机 · 2026/12/30 10:20:30\n帮我打开谱图画廊" },
        ],
      }),
      sessionRelay: {
        roomLetters: () => [
          {
            deliveryId: "SD-mob-dup-1",
            requestId: "req-mob-dup-1",
            fromHost: "shellmind",
            mobileTurn: "f".repeat(64),
            targetHostId: "antigravity",
            targetSessionId: sid,
            workspaceDir: ws,
            deliveryStatus: "sent_live",
            createdAt: nowIso,
            message: "帮我打开谱图画廊",
          },
        ],
      },
    },
  );

  assert.equal(res.ok, true);
  assert.equal(res.messages.length, 3, "Mobile-prefixed message must deduplicate instead of creating duplicate user bubble");
  assert.equal(res.messages.some((m) => m.pendingSync === true), false);
  assert.equal(res.messages[0].text, "这是后端核对结论，已经更新接口签名。");
  assert.deepEqual(res.messages[0].relayMeta, {
    fromHost: "codex",
    deliveryId: "SD-rel7788-a1",
    isInternalRelay: true,
    projectHash: "1234567890abcdef",
  });
});

test("normalizeSessionRunState decays stale running sessions to idle and formats ~60-char unwrapped lastMessagePreview", () => {
  const nowMs = Date.parse("2026-12-30T10:00:00.000Z");
  const staleSession = {
    id: "s-stale",
    hostId: "antigravity",
    runState: "RUN_STATE_RUNNING",
    running: true,
    phase: "thinking",
    statusText: "正在推理中",
    updatedAt: "2026-12-30T09:50:00.000Z", // 10 min ago -> stale
  };
  const freshSession = {
    id: "s-fresh",
    hostId: "antigravity",
    runState: "RUN_STATE_RUNNING",
    running: true,
    phase: "thinking",
    updatedAt: "2026-12-30T09:58:30.000Z", // 90s ago -> still active
  };

  const decayed = normalizeSessionRunState(staleSession, { nowMs, staleThresholdMs: 5 * 60 * 1000 });
  assert.equal(decayed.runState, "RUN_STATE_IDLE");
  assert.equal(decayed.running, false);
  assert.equal(decayed.phase, "idle");
  assert.equal(decayed.statusText, undefined);
  assert.equal(decayed.staleRunningDecayed, true);

  const active = normalizeSessionRunState(freshSession, { nowMs, staleThresholdMs: 5 * 60 * 1000 });
  assert.equal(active.runState, "RUN_STATE_RUNNING");
  assert.equal(active.running, true);

  const longEnvelope =
    "外骨骼项目 abcdef1234567890（C:\\proj）收到来自 antigravity 的协作消息 SD-long01-x1。\n\n" +
    "消息正文：\n这是一段非常长的科研核磁谱图精修报告说明内容，用来测试会话列表中最近消息摘要是否能够正确脱壳并且优雅截断到大约六十个字符以内避免撑爆侧边栏卡片排版。\n\n" +
    "请按 deliveryId=SD-long01-x1 核对并签收。";
  const preview = formatLastMessagePreview(longEnvelope, 60);
  assert.ok(preview.startsWith("这是一段非常长的科研核磁谱图精修报告说明内容"));
  assert.equal(preview.includes("外骨骼项目"), false);
  assert.equal(preview.includes("deliveryId="), false);
  assert.ok(Array.from(preview).length <= 60);
  assert.ok(preview.endsWith("…"));

  const enriched = enrichSessionListEntry(staleSession, { nowMs, lastMessageText: longEnvelope });
  assert.equal(enriched.runState, "RUN_STATE_IDLE");
  assert.equal(enriched.lastMessagePreview, preview);
});

// ============================================================================
// 4. Desktop loopback /api/workbench-v2/sessions/history & /sessions/send + enriched list
// ============================================================================

test("desktop same-origin /sessions/history, /sessions/send, and enriched /sessions list work across AG/Codex/DSH without mobile token", async (t) => {
  const root = makeTempDir("exo-da-sessions-");
  cleanupLater(t, () => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));

  const exoHome = join(root, "exo-home");
  const ws = join(root, "project-alpha");
  const geminiRoot = join(root, ".gemini");
  const agSid = randomUUID();
  const codexSid = randomUUID();
  const dshSid = "dsh-session-01";

  mkdirSync(exoHome, { recursive: true });
  mkdirSync(ws, { recursive: true });
  const agLogDir = join(geminiRoot, "antigravity", "brain", agSid, ".system_generated", "logs");
  mkdirSync(agLogDir, { recursive: true });

  const agRelayEnvelope =
    "外骨骼项目 1122334455667788（" + ws + "）收到来自 codex 的协作消息 SD-agenv01-a1。\n\n" +
    "消息正文：\n已完成桌面预览画廊的缩放测试，请验收。\n\n" +
    "请按 deliveryId=SD-agenv01-a1 核对并签收。";
  writeFileSync(
    join(agLogDir, "transcript.jsonl"),
    [
      JSON.stringify({ type: "USER_INPUT", source: "USER_EXPLICIT", content: `<USER_REQUEST>\n${agRelayEnvelope}\n</USER_REQUEST>` }),
      JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL", response: "画廊交互已核对通过，准备交付。" }),
    ].join("\n") + "\n",
    "utf8",
  );

  // Mock DSH RPC server providing both session.list (with one stale running session!) and session.sendMessage
  const dshSentPayloads = [];
  const staleIso = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const dshServer = createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/host/sessions" && req.method === "GET") {
      res.end(JSON.stringify({
        ok: true,
        sessions: [
          {
            id: dshSid,
            title: "DSH 后台核对会话",
            workspaceDir: ws,
            runState: "RUN_STATE_RUNNING",
            running: true,
            updatedAt: staleIso,
            summary: "外骨骼项目 0011223344556677（C:\\p）收到来自 antigravity 的协作消息 SD-dsh99-1。\n\n消息正文：\nDSH 刚完成的摘要内容。\n\n请按 deliveryId=SD-dsh99-1 核对并签收。",
          },
        ],
      }));
      return;
    }
    if (req.url === "/host/sessions/send" && req.method === "POST") {
      let raw = "";
      req.setEncoding("utf8");
      for await (const c of req) raw += c;
      const payload = JSON.parse(raw || "{}");
      dshSentPayloads.push(payload);
      res.end(JSON.stringify({
        ok: true,
        sessionId: payload.sessionId || dshSid,
        deliveryId: payload.deliveryId,
        reply: "DSH 已收到桌面直发消息。",
      }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false }));
  });
  await new Promise((r) => dshServer.listen(0, "127.0.0.1", r));
  cleanupLater(t, async () => {
    dshServer.closeAllConnections();
    await new Promise((r) => dshServer.close(r));
  });
  const dshOrigin = `http://127.0.0.1:${dshServer.address().port}`;

  // Mock Codex channel for desktop history test
  const mockCodexMobile = {
    entryAvailable: true,
    listCodexMobile: async () => ({
      ok: true,
      sessions: [
        {
          id: codexSid,
          sessionId: codexSid,
          hostId: "codex",
          title: "Codex 后端联调",
          workspaceDir: ws,
          runState: "RUN_STATE_RUNNING",
          updatedAt: staleIso,
        },
      ],
    }),
    historyCodexMobile: async ({ sessionId }) => ({
      ok: true,
      hostId: "codex",
      sessionId,
      workspaceDir: ws,
      scope: "native",
      messages: [
        {
          id: "cx-m1",
          role: "user",
          phase: "user",
          text:
            "外骨骼项目 ffeeddccbbaa9988（" + ws + "）收到来自 antigravity 的协作消息 SD-cxenv01-b2。\n\n" +
            "消息正文：\n请检查 Codex 历史接口脱壳效果。\n\n" +
            "请按 deliveryId=SD-cxenv01-b2 核对并签收。",
        },
        {
          id: "cx-m2",
          role: "assistant",
          phase: "final_answer",
          text: "脱壳已经生效，界面更清爽了。",
        },
      ],
    }),
  };

  const daemon = await startExoskeletonDaemon({
    homeDir: exoHome,
    workspaceDir: ws,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
    agGeminiRoot: geminiRoot,
    codexMobile: mockCodexMobile,
    staleRunningThresholdMs: 5 * 60 * 1000,
  });
  cleanupLater(t, () => daemon.close());

  // Register mock DSH shell
  const regRes = await fetch(`${daemon.apiBase}/shell/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      hostId: "dsh",
      hostName: "DSH",
      provides: [
        { id: "session.list", mode: "rpc", endpoint: `${dshOrigin}/host/sessions` },
        { id: "session.sendMessage", mode: "rpc", endpoint: `${dshOrigin}/host/sessions/send` },
      ],
    }),
  });
  assert.equal(regRes.status, 200);

  // 1. GET /api/workbench-v2/sessions/history for Antigravity (no mobile token!)
  const agHistRes = await fetch(
    `${daemon.apiBase}/sessions/history?hostId=antigravity&sessionId=${encodeURIComponent(agSid)}&workspaceDir=${encodeURIComponent(ws)}&limit=40`,
  );
  assert.equal(agHistRes.status, 200);
  const agHist = await agHistRes.json();
  assert.equal(agHist.ok, true);
  assert.equal(agHist.scope, "native");
  assert.equal(agHist.messages.length, 2);
  assert.equal(agHist.messages[0].text, "已完成桌面预览画廊的缩放测试，请验收。");
  assert.equal(agHist.messages[0].relayMeta?.isInternalRelay, true);
  assert.equal(agHist.messages[0].relayMeta?.fromHost, "codex");
  assert.equal(agHist.messages[0].relayMeta?.deliveryId, "SD-agenv01-a1");
  assert.equal(agHist.messages[1].text, "画廊交互已核对通过，准备交付。");

  // 2. GET /api/workbench-v2/sessions/history for Codex (auto-resolves workspaceDir + unwraps envelope)
  const cxHistRes = await fetch(
    `${daemon.apiBase}/sessions/history?hostId=codex&sessionId=${encodeURIComponent(codexSid)}&limit=40`,
  );
  assert.equal(cxHistRes.status, 200);
  const cxHist = await cxHistRes.json();
  assert.equal(cxHist.ok, true);
  assert.equal(cxHist.messages[0].text, "请检查 Codex 历史接口脱壳效果。");
  assert.equal(cxHist.messages[0].relayMeta?.isInternalRelay, true);
  assert.equal(cxHist.messages[0].relayMeta?.deliveryId, "SD-cxenv01-b2");

  // 3. Enriched session list decays stale running sessions to idle & populates unwrapped lastMessagePreview
  const listRes = await fetch(`${daemon.origin}/api/exoskeleton/sessions`);
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  const dshHost = listJson.hosts.find((h) => h.hostId === "dsh");
  assert.ok(dshHost && dshHost.sessions.length === 1);
  assert.equal(dshHost.sessions[0].runState, "RUN_STATE_IDLE");
  assert.equal(dshHost.sessions[0].staleRunningDecayed, true);

  const codexHost = listJson.hosts.find((h) => h.hostId === "codex");
  assert.ok(codexHost && codexHost.sessions.length === 1);
  assert.equal(codexHost.sessions[0].runState, "RUN_STATE_IDLE");
  assert.equal(codexHost.sessions[0].lastMessagePreview, "脱壳已经生效，界面更清爽了。");

  // 4. POST /api/workbench-v2/sessions/send dispatches cleanly to DSH and returns deliveryId + deliveryStatus
  const sendRes = await fetch(`${daemon.apiBase}/sessions/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      hostId: "dsh",
      sessionId: dshSid,
      workspaceDir: ws,
      message: "桌面端同屏直发验证消息",
    }),
  });
  assert.equal(sendRes.status, 200);
  const sendJson = await sendRes.json();
  assert.equal(sendJson.ok, true);
  assert.ok(typeof sendJson.deliveryId === "string" && sendJson.deliveryId.startsWith("SD-"));
  assert.equal(sendJson.deliveryStatus, "sent_live");
  assert.equal(sendJson.reply, "DSH 已收到桌面直发消息。");
  assert.equal(dshSentPayloads.length, 1);
  assert.equal(dshSentPayloads[0].message, "桌面端同屏直发验证消息");

  // Subsequent /api/workbench-v2/sessions reflects fresh lastMessagePreview for DSH
  const listAfterSend = await (await fetch(`${daemon.apiBase}/sessions`)).json();
  const dshAfter = listAfterSend.hosts.find((h) => h.hostId === "dsh");
  assert.equal(dshAfter.sessions[0].lastMessagePreview, "DSH 已收到桌面直发消息。");

  // Enhance helper pure check
  const unchanged = enhanceVisibleMessages([{ id: "1", role: "user", text: "普通消息" }]);
  assert.equal(unchanged[0].relayMeta, undefined);
});

// ============================================================================
// 5. Electron powerMonitor suspend/resume/unlock-screen self-heal contract
// ============================================================================

test("apps/desktop/src/main.mjs & preload.mjs wire powerMonitor resume/unlock-screen self-heal and exo:system-resume", () => {
  const mainSrc = readFileSync(join(REPO_ROOT, "apps", "desktop", "src", "main.mjs"), "utf8");
  const preloadSrc = readFileSync(join(REPO_ROOT, "apps", "desktop", "src", "preload.mjs"), "utf8");

  assert.match(mainSrc, /\bpowerMonitor\b/);
  assert.ok(mainSrc.includes('powerMonitor.on("suspend"'));
  assert.ok(mainSrc.includes('powerMonitor.on("resume"'));
  assert.ok(mainSrc.includes('powerMonitor.on("unlock-screen"'));
  assert.ok(mainSrc.includes('webContents.send("exo:system-resume"'));
  assert.ok(mainSrc.includes("probeAndHealCoreAfterResume"));
  assert.ok(mainSrc.includes("installPowerMonitorSelfHeal()"));

  assert.ok(preloadSrc.includes("onSystemResume:"));
  assert.ok(preloadSrc.includes('ipcRenderer.on("exo:system-resume"'));
  assert.ok(preloadSrc.includes('new CustomEvent("exo:system-resume"'));
});

// ============================================================================
// 6. RUN_STATE_UNKNOWN preservation across backend passthrough & desktop state machine
// ============================================================================

function bootCockpitScriptSandbox(initialElements = {}, extraDoc = {}) {
  const rawScript = renderCockpitScript({ apiPrefix: "/api/workbench-v2" });
  const needle = "\n  boot();\n})();";
  assert.ok(rawScript.endsWith(needle), "renderCockpitScript should end with boot() IIFE");
  const patched = rawScript.slice(0, -needle.length) + `
  return {
    state: state,
    isUnknownRunState: isUnknownRunState,
    ensureLiveSessionCacheEntry: ensureLiveSessionCacheEntry,
    fetchLiveSessionHistory: fetchLiveSessionHistory,
    sendLiveSessionMessage: sendLiveSessionMessage,
    restoreFailedLiveMessage: restoreFailedLiveMessage,
    copyFailedLiveMessage: copyFailedLiveMessage,
    dismissFailedLiveMessage: dismissFailedLiveMessage,
    getLiveSessionDraftKey: getLiveSessionDraftKey,
    getLocalDraftRecord: getLocalDraftRecord,
    recordLocalInputDraft: recordLocalInputDraft,
    computeLiveMessagesFingerprint: computeLiveMessagesFingerprint,
    buildLiveSessionHeaderHtml: buildLiveSessionHeaderHtml,
    buildLiveMessageItemHtml: buildLiveMessageItemHtml,
    buildLiveSessionStreamHtml: buildLiveSessionStreamHtml,
    renderLiveSessionPane: renderLiveSessionPane,
    renderSidebarSessions: renderSidebarSessions,
    renderSpaceTabsBar: renderSpaceTabsBar,
    renderSingleWorkbenchWidget: renderSingleWorkbenchWidget,
    renderWorkflowSectionHtml: renderWorkflowSectionHtml,
    renderCollabStage: renderCollabStage,
    syncCollabNavVisibility: syncCollabNavVisibility,
    fetchWorkflowOverview: fetchWorkflowOverview,
    submitWorkflowGateCustomFeedback: submitWorkflowGateCustomFeedback,
    submitWorkflowGateDecision: submitWorkflowGateDecision,
    submitWorkflowBranchFromForm: submitWorkflowBranchFromForm,
    formatWorkflowWakeupToast: formatWorkflowWakeupToast,
    bindWorkflowEvents: bindWorkflowEvents,
    startWorkflowRunFromForm: startWorkflowRunFromForm,
    launchWorkflowInNewSession: launchWorkflowInNewSession,
    rollbackWorkflowRun: rollbackWorkflowRun,
    concludeWorkflowRun: concludeWorkflowRun,
    openWorkflowPreview: openWorkflowPreview,
    openWorkflowSplitPreview: openWorkflowSplitPreview,
    openWorkspaceLocalFile: openWorkspaceLocalFile,
    openSplitView: openSplitView,
    closeSplitView: closeSplitView,
    renderSplitPane: renderSplitPane,
    expandSplitPreviewToMain: expandSplitPreviewToMain,
    buildSplitPreviewUrl: buildSplitPreviewUrl,
    extractWorkflowReferencedFiles: extractWorkflowReferencedFiles,
    renderWorkflowGateQuestionHtml: renderWorkflowGateQuestionHtml,
    parseHumanQuestionDisplay: parseHumanQuestionDisplay,
    renderHomeStage: renderHomeStage,
    renderGlobalBadges: renderGlobalBadges,
    renderLocalAppsStage: renderLocalAppsStage,
    renderDetectedEcosystemsBannerHtml: renderDetectedEcosystemsBannerHtml,
    renderSettingsPolicyBox: renderSettingsPolicyBox,
    delegateTopicOrTextToProject: delegateTopicOrTextToProject,
    renderTicketBoard: renderTicketBoard,
    reviewTicketFromUi: reviewTicketFromUi,
    renderMemoryStage: renderMemoryStage,
    normalizeMemoryCards: normalizeMemoryCards,
    formatMemoryScopeLabel: formatMemoryScopeLabel,
    savePreferenceScope: savePreferenceScope,
    bindPreferenceScopeEvents: bindPreferenceScopeEvents,
    renderVaultStage: renderVaultStage,
    renderConnectHub: renderConnectHub,
    bindDirectControlEvents: bindDirectControlEvents,
    bindDelegatedClickEvents: bindDelegatedClickEvents,
    setActiveView: setActiveView,
    refreshBlindReview: refreshBlindReview,
    refreshMemoryCards: refreshMemoryCards,
    hideSpaceView: hideSpaceView,
    resetSpaceDefaultTabs: resetSpaceDefaultTabs,
    openSpaceTabContextMenu: openSpaceTabContextMenu,
    closeSpaceTabContextMenu: closeSpaceTabContextMenu,
    runSpaceTabContextAction: runSpaceTabContextAction,
    bindSpaceTabsContextAndMiddleClickEvents: bindSpaceTabsContextAndMiddleClickEvents,
    openLiveSession: openLiveSession,
    setFetchJson: function (fn) { fetchJson = fn; }
  };
})();`;

  const elements = new Map(Object.entries(initialElements));
  const mockDocument = {
    hidden: false,
    activeElement: null,
    documentElement: { getAttribute: () => "light", setAttribute: () => {}, style: { setProperty: () => {} }, clientWidth: extraDoc.innerWidth || 1280, clientHeight: extraDoc.innerHeight || 720 },
    body: extraDoc.body || { classList: { add: () => {}, remove: () => {}, toggle: () => {} } },
    createElement: typeof extraDoc.createElement === "function" ? extraDoc.createElement : undefined,
    contains: typeof extraDoc.contains === "function" ? extraDoc.contains : undefined,
    getElementById: (id) => (typeof extraDoc.getElementById === "function" ? extraDoc.getElementById(id) : null) || elements.get(id) || null,
    querySelector: typeof extraDoc.querySelector === "function" ? extraDoc.querySelector : (() => null),
    querySelectorAll: typeof extraDoc.querySelectorAll === "function" ? extraDoc.querySelectorAll : (() => []),
    addEventListener: typeof extraDoc.addEventListener === "function" ? extraDoc.addEventListener : (() => {}),
    removeEventListener: typeof extraDoc.removeEventListener === "function" ? extraDoc.removeEventListener : (() => {}),
  };
  const storage = new Map();
  const mockStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };
  const mockWindow = {
    innerWidth: extraDoc.innerWidth || 1280,
    innerHeight: extraDoc.innerHeight || 720,
    location: { origin: "http://127.0.0.1:18956", href: "http://127.0.0.1:18956/" },
    localStorage: mockStorage,
    addEventListener: typeof extraDoc.windowAddEventListener === "function"
      ? extraDoc.windowAddEventListener
      : (typeof extraDoc.addEventListener === "function" ? extraDoc.addEventListener : (() => {})),
    removeEventListener: typeof extraDoc.removeEventListener === "function" ? extraDoc.removeEventListener : (() => {}),
    navigator: {
      userAgent: "Mozilla/5.0",
      clipboard: typeof extraDoc.clipboardWriteText === "function"
        ? { writeText: extraDoc.clipboardWriteText }
        : undefined,
    },
  };
  const runner = new Function("window", "document", "localStorage", "navigator", "fetch", `return ${patched}`);
  const exported = runner(mockWindow, mockDocument, mockStorage, mockWindow.navigator, async () => ({ ok: false, status: 500, json: async () => ({}) }));
  exported._doc = mockDocument;
  exported._win = mockWindow;
  return exported;
}

test("backend passthrough & normalizeSessionRunState preserve RUN_STATE_UNKNOWN without flattening to RUN_STATE_IDLE", async () => {
  const nowMs = Date.parse("2026-12-30T10:00:00.000Z");
  const unknownSession = {
    id: "cx-unknown-1",
    hostId: "codex",
    runState: "RUN_STATE_UNKNOWN",
    updatedAt: "2026-12-30T09:40:00.000Z",
  };
  const normalized = normalizeSessionRunState(unknownSession, { nowMs, staleThresholdMs: 5 * 60 * 1000 });
  assert.equal(normalized.runState, "RUN_STATE_UNKNOWN");
  assert.equal(normalized.staleRunningDecayed, undefined);

  const ws = join(tmpdir(), "exo-unknown-codex-ws");
  const mockApi = {
    listCodexMobile: async () => ({
      ok: true,
      sessions: [
        {
          hostId: "codex",
          id: "cx-unknown-1",
          sessionId: "cx-unknown-1",
          title: "中断待核实会话",
          workspaceDir: ws,
          runState: "RUN_STATE_UNKNOWN",
          updatedAt: "2026-12-30T09:59:00.000Z",
        },
      ],
    }),
    historyCodexMobile: async ({ sessionId }) => ({
      ok: true,
      hostId: "codex",
      sessionId,
      workspaceDir: ws,
      runState: "RUN_STATE_UNKNOWN",
      threadStatus: "notLoaded",
      latestTurnStatus: "interrupted",
      messages: [
        { id: "m-1", role: "user", phase: "user", text: "请继续跑测试" },
      ],
    }),
  };

  const listed = await listMobileCodex(mockApi, ws);
  assert.equal(listed.ok, true);
  assert.equal(listed.sessions[0].runState, "RUN_STATE_UNKNOWN");

  const hist = await mobileCodexHistory(mockApi, {
    deviceId: "dev-test",
    sessionId: "cx-unknown-1",
    workspaceDir: ws,
  });
  assert.equal(hist.ok, true);
  assert.equal(hist.runState, "RUN_STATE_UNKNOWN");
});

test("desktop live session state machine, header, fingerprint, and sidebar never treat RUN_STATE_UNKNOWN as confirmed idle", async () => {
  const sidebarBox = { innerHTML: "" };
  const api = bootCockpitScriptSandbox({ sidebarSessionsBox: sidebarBox });

  // 1. isUnknownRunState matches RUN_STATE_UNKNOWN / UNKNOWN case-insensitively
  assert.equal(api.isUnknownRunState("RUN_STATE_UNKNOWN"), true);
  assert.equal(api.isUnknownRunState("run_state_unknown"), true);
  assert.equal(api.isUnknownRunState("UNKNOWN"), true);
  assert.equal(api.isUnknownRunState("unknown"), true);
  assert.equal(api.isUnknownRunState("RUN_STATE_IDLE"), false);
  assert.equal(api.isUnknownRunState("RUN_STATE_RUNNING"), false);
  assert.equal(api.isUnknownRunState(""), false);

  // 2. ensureLiveSessionCacheEntry keeps existing.thinking === true when meta downgrades to RUN_STATE_UNKNOWN
  const codexSession = {
    sessionId: "cx-1",
    hostId: "codex",
    title: "Codex 主任务",
    workspaceDir: "C:\\work\\demo",
    runState: "RUN_STATE_RUNNING",
  };
  api.state.sessionHosts = [
    { hostId: "codex", hostName: "Codex", online: true, connected: true, sessions: [codexSession] },
  ];

  const entryRunning = api.ensureLiveSessionCacheEntry("codex", "cx-1");
  assert.equal(entryRunning.thinking, true);
  assert.equal(entryRunning.runState, "RUN_STATE_RUNNING");

  // Meta switches to RUN_STATE_UNKNOWN with stale "待命中" text -> must NOT wipe existing.thinking to false!
  codexSession.runState = "RUN_STATE_UNKNOWN";
  codexSession.statusText = "待命中";
  const entryAfterUnknownMeta = api.ensureLiveSessionCacheEntry("codex", "cx-1");
  assert.equal(entryAfterUnknownMeta.thinking, true, "RUN_STATE_UNKNOWN meta must not clear active thinking state");

  // 3. fetchLiveSessionHistory returning RUN_STATE_UNKNOWN must NOT clear an already-running entry to idle
  api.setFetchJson(async () => ({
    ok: true,
    status: 200,
    data: {
      ok: true,
      runState: "RUN_STATE_UNKNOWN",
      messages: [{ id: "m1", role: "user", text: "跑一下测试" }],
    },
  }));
  await api.fetchLiveSessionHistory(entryAfterUnknownMeta.key, { silent: true });
  assert.equal(entryAfterUnknownMeta.thinking, true, "RUN_STATE_UNKNOWN history must not clear running entry");

  // 4. When entry is NOT running but meta IS RUN_STATE_RUNNING, non-cursor RUN_STATE_UNKNOWN history preserves meta running state
  const codexMetaRunning = {
    sessionId: "cx-meta-run",
    hostId: "codex",
    title: "运行中 Codex",
    runState: "RUN_STATE_RUNNING",
  };
  api.state.sessionHosts[0].sessions.push(codexMetaRunning);
  const entryMetaRun = api.ensureLiveSessionCacheEntry("codex", "cx-meta-run");
  entryMetaRun.thinking = false;
  entryMetaRun.runState = "";
  await api.fetchLiveSessionHistory(entryMetaRun.key, { silent: true });
  assert.equal(entryMetaRun.thinking, true);
  assert.equal(entryMetaRun.runState, "RUN_STATE_RUNNING");

  // 5. When neither entry nor meta is running and history returns RUN_STATE_UNKNOWN, entry.runState becomes RUN_STATE_UNKNOWN
  //    and header honestly renders "状态待核实" (never "空闲" or "待命中")
  const codexUnknownOnly = {
    sessionId: "cx-unknown",
    hostId: "codex",
    title: "待核实 Codex",
    runState: "RUN_STATE_UNKNOWN",
    statusText: "待命中",
  };
  const codexUnknownWithPreview = {
    sessionId: "cx-unknown-preview",
    hostId: "codex",
    title: "有摘要的待核实 Codex",
    runState: "RUN_STATE_UNKNOWN",
    lastMessagePreview: "已完成接口边界排查",
  };
  api.state.sessionHosts[0].sessions.push(codexUnknownOnly, codexUnknownWithPreview);
  const entryUnknown = api.ensureLiveSessionCacheEntry("codex", "cx-unknown");
  assert.equal(entryUnknown.thinking, false);
  assert.equal(entryUnknown.runState, "RUN_STATE_UNKNOWN");
  assert.equal(entryUnknown.statusText, "", "idle statusText should not linger under RUN_STATE_UNKNOWN");

  await api.fetchLiveSessionHistory(entryUnknown.key, { silent: true });
  assert.equal(entryUnknown.thinking, false);
  assert.equal(entryUnknown.runState, "RUN_STATE_UNKNOWN");
  const fpUnknown = entryUnknown.fingerprint;

  // Header checks: unknown -> 状态待核实; running -> 思考中; idle -> neither
  const role = { cls: "role-codex", abbr: "C" };
  const unknownHeaderHtml = api.buildLiveSessionHeaderHtml("primary", entryUnknown, role, "Codex", "demo", [], false, false);
  assert.ok(unknownHeaderHtml.includes("状态待核实"), "header should show 状态待核实 for RUN_STATE_UNKNOWN");
  assert.ok(unknownHeaderHtml.includes('data-state="unknown"'));
  assert.equal(unknownHeaderHtml.includes("空闲"), false);
  assert.equal(unknownHeaderHtml.includes("待命中"), false);

  const runningHeaderHtml = api.buildLiveSessionHeaderHtml("primary", entryRunning, role, "Codex", "demo", [], false, false);
  assert.ok(runningHeaderHtml.includes("思考中"));
  assert.ok(runningHeaderHtml.includes('data-state="active"'));
  assert.equal(runningHeaderHtml.includes("状态待核实"), false);

  // Explicit RUN_STATE_IDLE transitions entry cleanly and updates fingerprint so UI refreshes incrementally
  api.setFetchJson(async () => ({
    ok: true,
    status: 200,
    data: {
      ok: true,
      runState: "RUN_STATE_IDLE",
      messages: [{ id: "m1", role: "user", text: "跑一下测试" }],
    },
  }));
  await api.fetchLiveSessionHistory(entryUnknown.key, { silent: true });
  assert.equal(entryUnknown.thinking, false);
  assert.equal(entryUnknown.runState, "RUN_STATE_IDLE");
  assert.notEqual(entryUnknown.fingerprint, fpUnknown, "fingerprint must change when leaving RUN_STATE_UNKNOWN");

  const idleHeaderHtml = api.buildLiveSessionHeaderHtml("primary", entryUnknown, role, "Codex", "demo", [], false, false);
  assert.equal(idleHeaderHtml.includes("状态待核实"), false);
  assert.ok(idleHeaderHtml.includes('data-state="idle"'));

  // 6. Sidebar rendering: RUN_STATE_UNKNOWN shows real preview if present (without noise) and honest 状态待核实 tooltip/indicator
  api.renderSidebarSessions();
  assert.ok(sidebarBox.innerHTML.includes("已完成接口边界排查"), "real preview must be preserved under RUN_STATE_UNKNOWN");
  assert.ok(sidebarBox.innerHTML.includes("状态待核实"));
  assert.ok(sidebarBox.innerHTML.includes("session-sub-dot is-unknown"));
  assert.equal(sidebarBox.innerHTML.includes("待命中"), false);
  assert.equal(sidebarBox.innerHTML.includes("空闲"), false);
});

// ============================================================================
// 7. e2ee-stream-handlers session.attach fresh runState precedence & immutability
// ============================================================================

test("e2ee session.attach overrides stale catalog RUN_STATE_RUNNING with fresh history RUN_STATE_IDLE immutably", async () => {
  const ws = join(tmpdir(), "exo-e2ee-attach-1");
  const sid = randomUUID();
  const otherSid = randomUUID();
  const cachedCodexSessions = [
    Object.freeze({
      hostId: "codex",
      id: sid,
      sessionId: sid,
      title: "Codex 已完成回合",
      workspaceDir: ws,
      runState: "RUN_STATE_RUNNING",
      updatedAt: "2026-12-30T10:00:00.000Z",
    }),
    Object.freeze({
      hostId: "codex",
      id: otherSid,
      sessionId: otherSid,
      title: "另一条 Codex 会话",
      workspaceDir: ws,
      runState: "RUN_STATE_RUNNING",
      updatedAt: "2026-12-30T09:55:00.000Z",
    }),
  ];

  const handlers = createE2eeStreamHandlers({
    codexMobile: {
      listCodexMobile: async () => ({ ok: true, sessions: cachedCodexSessions }),
      historyCodexMobile: async ({ sessionId }) => ({
        ok: true,
        hostId: "codex",
        sessionId,
        workspaceDir: ws,
        runState: "RUN_STATE_IDLE",
        statusText: "本轮已完成",
        messages: [
          { id: "m1", role: "user", phase: "user", text: "跑一下检查" },
          { id: "m2", role: "assistant", phase: "final_answer", text: "已通过。" },
        ],
      }),
    },
  });

  const mirror = await handlers.onSessionAttach({
    deviceId: "phone-1",
    paired: true,
    hostId: "codex",
    sessionId: sid,
    workspaceDir: ws,
  });

  assert.equal(mirror.runState, "RUN_STATE_IDLE");
  assert.equal(mirror.statusText, "本轮已完成");
  const matched = mirror.sessions.find((s) => s.id === sid);
  const untouched = mirror.sessions.find((s) => s.id === otherSid);
  assert.equal(matched?.runState, "RUN_STATE_IDLE");
  assert.equal(untouched?.runState, "RUN_STATE_RUNNING");
  // Shared catalog cache entries must remain completely untouched/immutable
  assert.equal(cachedCodexSessions[0].runState, "RUN_STATE_RUNNING");
  assert.notEqual(matched, cachedCodexSessions[0]);

  // Verify second attach when history falls back to missing runState still sees original cached catalog state (not mutated)
  const handlers2 = createE2eeStreamHandlers({
    codexMobile: {
      listCodexMobile: async () => ({ ok: true, sessions: cachedCodexSessions }),
      historyCodexMobile: async ({ sessionId }) => ({
        ok: true,
        hostId: "codex",
        sessionId,
        workspaceDir: ws,
        messages: [{ id: "m1", role: "user", phase: "user", text: "查状态" }],
      }),
    },
  });
  const mirror2 = await handlers2.onSessionAttach({
    deviceId: "phone-1",
    paired: true,
    hostId: "codex",
    sessionId: sid,
    workspaceDir: ws,
  });
  assert.equal(mirror2.runState, "RUN_STATE_RUNNING");
});

test("e2ee session.attach preserves catalog RUN_STATE_RUNNING when history is RUN_STATE_UNKNOWN, and propagates RUN_STATE_UNKNOWN when catalog omits runState", async () => {
  const ws = join(tmpdir(), "exo-e2ee-attach-2");
  const codexSid = randomUUID();
  const dshSid = "dsh-unknown-attach-1";

  // Case A: Codex catalog says RUN_STATE_RUNNING, history returns RUN_STATE_UNKNOWN -> keep catalog RUN_STATE_RUNNING
  const codexHandlers = createE2eeStreamHandlers({
    codexMobile: {
      listCodexMobile: async () => ({
        ok: true,
        sessions: [
          {
            hostId: "codex",
            id: codexSid,
            sessionId: codexSid,
            title: "中断待核实",
            workspaceDir: ws,
            runState: "RUN_STATE_RUNNING",
            updatedAt: "2026-12-30T10:00:00.000Z",
          },
        ],
      }),
      historyCodexMobile: async ({ sessionId }) => ({
        ok: true,
        hostId: "codex",
        sessionId,
        workspaceDir: ws,
        runState: "RUN_STATE_UNKNOWN",
        statusText: "状态待核实",
        messages: [{ id: "m1", role: "user", phase: "user", text: "中断测试" }],
      }),
    },
  });

  const codexMirror = await codexHandlers.onSessionAttach({
    deviceId: "phone-1",
    paired: true,
    hostId: "codex",
    sessionId: codexSid,
    workspaceDir: ws,
  });
  assert.equal(codexMirror.runState, "RUN_STATE_RUNNING");
  assert.equal(codexMirror.statusText, undefined, "must not attach freshStatusText when freshRunState was not used");
  assert.equal(codexMirror.sessions.find((s) => s.id === codexSid)?.runState, "RUN_STATE_RUNNING");

  // Case B: Catalog session has empty/missing runState and actual history returns RUN_STATE_UNKNOWN -> propagate RUN_STATE_UNKNOWN (never fabricate RUN_STATE_IDLE)
  const dshHandlers = createE2eeStreamHandlers({
    sessionRelay: {
      listAllSessions: async () => ({
        ok: true,
        hosts: [{ hostId: "dsh", hostName: "DSH", online: true, supportsExistingDirect: true, sessions: [] }],
        sessions: [
          {
            hostId: "dsh",
            id: dshSid,
            sessionId: dshSid,
            title: "无目录状态 DSH",
            workspaceDir: ws,
            runState: "",
            updatedAt: "2026-12-30T10:00:00.000Z",
          },
        ],
      }),
    },
    sessionHistory: async ({ hostId, sessionId, workspaceDir }) => ({
      ok: true,
      hostId,
      sessionId,
      workspaceDir,
      scope: "native",
      runState: "RUN_STATE_UNKNOWN",
      messages: [{ id: "dm1", role: "user", phase: "user", text: "查看进度" }],
    }),
  });

  const dshMirror = await dshHandlers.onSessionAttach({
    deviceId: "phone-1",
    paired: true,
    hostId: "dsh",
    sessionId: dshSid,
    workspaceDir: ws,
  });
  assert.equal(dshMirror.runState, "RUN_STATE_UNKNOWN");
  assert.equal(dshMirror.statusText, undefined);
});

test("e2ee session.attach retains catalog picked.runState when history omits runState", async () => {
  const ws = join(tmpdir(), "exo-e2ee-attach-3");
  const codexSid = randomUUID();

  const handlers = createE2eeStreamHandlers({
    codexMobile: {
      listCodexMobile: async () => ({
        ok: true,
        sessions: [
          {
            hostId: "codex",
            id: codexSid,
            sessionId: codexSid,
            title: "Codex 历史未带状态",
            workspaceDir: ws,
            runState: "RUN_STATE_RUNNING",
            updatedAt: "2026-12-30T10:00:00.000Z",
          },
        ],
      }),
      historyCodexMobile: async ({ sessionId }) => ({
        ok: true,
        hostId: "codex",
        sessionId,
        workspaceDir: ws,
        messages: [{ id: "m1", role: "user", phase: "user", text: "继续执行" }],
      }),
    },
  });

  const mirror = await handlers.onSessionAttach({
    deviceId: "phone-1",
    paired: true,
    hostId: "codex",
    sessionId: codexSid,
    workspaceDir: ws,
  });
  assert.equal(mirror.runState, "RUN_STATE_RUNNING");
  assert.equal(mirror.sessions.find((s) => s.id === codexSid)?.runState, "RUN_STATE_RUNNING");
});

// ============================================================================
// 8. Codex confirmed terminal failure normalization & session.attach empty-reply guard
// ============================================================================

test("mobileCodexTurn normalizes confirmed turn_interrupted and turn_failed receipts while preserving strict ok:false for non-terminal errors", async () => {
  const ws = join(tmpdir(), "exo-codex-turn-fail-1");
  const sid = randomUUID();

  // 1) Confirmed turn_interrupted on send -> ok: true with failed terminal state and no status/error fields
  const interruptedApi = {
    sendCodexMobile: async ({ requestId }) => ({
      ok: false,
      status: 409,
      reason: "turn_interrupted",
      error: "Codex 本轮已中止。",
      hostId: "codex",
      sessionId: sid,
      workspaceDir: ws,
      requestId,
      deliveryId: "cx-del-int-1",
      state: "failed",
      deliveryStatus: "failed",
      statusText: "本轮已中止",
      runState: "RUN_STATE_IDLE",
      threadStatus: "idle",
      latestTurnStatus: "interrupted",
    }),
  };
  const interrupted = await mobileCodexTurn(interruptedApi, {
    deviceId: "phone-1",
    sessionId: sid,
    workspaceDir: ws,
    requestId: "req-int-1",
    text: "执行脚本",
  });
  assert.deepEqual(interrupted, {
    ok: true,
    hostId: "codex",
    hostName: "Codex",
    sessionId: sid,
    conversationId: sid,
    sourceSessionId: sid,
    workspaceDir: ws,
    requestId: "req-int-1",
    deliveryId: "cx-del-int-1",
    completed: false,
    queued: false,
    partial: false,
    deliveryStatus: "failed",
    state: "failed",
    reply: "",
    reason: "turn_interrupted",
    runState: "RUN_STATE_IDLE",
    statusText: "本轮已中止",
    threadStatus: "idle",
    latestTurnStatus: "interrupted",
  });
  assert.equal("status" in interrupted, false);
  assert.equal("error" in interrupted, false);

  // 2) Confirmed turn_failed -> same normalized terminal receipt
  const failedApi = {
    sendCodexMobile: async ({ requestId }) => ({
      ok: false,
      status: 409,
      reason: "turn_failed",
      error: "Codex 本轮执行失败。",
      hostId: "codex",
      sessionId: sid,
      workspaceDir: ws,
      requestId,
      deliveryId: "cx-del-fail-1",
      state: "failed",
      deliveryStatus: "failed",
      statusText: "本轮执行失败",
      runState: "RUN_STATE_IDLE",
      threadStatus: "idle",
      latestTurnStatus: "failed",
    }),
  };
  const failed = await mobileCodexTurn(failedApi, {
    deviceId: "phone-1",
    sessionId: sid,
    workspaceDir: ws,
    requestId: "req-fail-1",
    text: "运行构建",
  });
  assert.deepEqual(failed, {
    ok: true,
    hostId: "codex",
    hostName: "Codex",
    sessionId: sid,
    conversationId: sid,
    sourceSessionId: sid,
    workspaceDir: ws,
    requestId: "req-fail-1",
    deliveryId: "cx-del-fail-1",
    completed: false,
    queued: false,
    partial: false,
    deliveryStatus: "failed",
    state: "failed",
    reply: "",
    reason: "turn_failed",
    runState: "RUN_STATE_IDLE",
    statusText: "本轮执行失败",
    threadStatus: "idle",
    latestTurnStatus: "failed",
  });
  assert.equal("status" in failed, false);
  assert.equal("error" in failed, false);

  // 3) Querying an older failed receipt by its original requestId/deliveryId after a newer turn starts
  const historyReceiptApi = {
    readCodexMobile: async ({ requestId, deliveryId }) => {
      assert.equal(requestId, "req-old-fail");
      assert.equal(deliveryId, "cx-del-old-fail");
      return {
        ok: false,
        status: 409,
        reason: "turn_interrupted",
        error: "该轮已中止。",
        hostId: "codex",
        sessionId: sid,
        workspaceDir: ws,
        requestId: "req-old-fail",
        deliveryId: "cx-del-old-fail",
        state: "failed",
        deliveryStatus: "failed",
        statusText: "上一轮已中止",
        runState: "RUN_STATE_RUNNING",
        threadStatus: "active",
        latestTurnStatus: "inProgress",
      };
    },
  };
  const oldReceipt = await mobileCodexTurn(historyReceiptApi, {
    deviceId: "phone-1",
    sessionId: sid,
    workspaceDir: ws,
    requestId: "req-old-fail",
    deliveryId: "cx-del-old-fail",
    read: true,
  });
  assert.equal(oldReceipt.ok, true);
  assert.equal(oldReceipt.requestId, "req-old-fail");
  assert.equal(oldReceipt.deliveryId, "cx-del-old-fail");
  assert.equal(oldReceipt.state, "failed");
  assert.equal(oldReceipt.deliveryStatus, "failed");
  assert.equal(oldReceipt.completed, false);
  assert.equal(oldReceipt.queued, false);
  assert.equal(oldReceipt.partial, false);
  assert.equal(oldReceipt.reply, "");
  assert.equal(oldReceipt.reason, "turn_interrupted");
  assert.equal(oldReceipt.statusText, "上一轮已中止");
  assert.equal(oldReceipt.runState, "RUN_STATE_RUNNING");
  assert.equal("status" in oldReceipt, false);
  assert.equal("error" in oldReceipt, false);

  // 4) Genuine non-delivery / not_found / timeout / missing deliveryId / non-failed state stay strictly ok: false
  const nonTerminalCases = [
    {
      label: "codex_unavailable without sessionId",
      input: { deviceId: "phone-1", sessionId: sid, workspaceDir: ws, requestId: "req-u1", read: true },
      raw: { ok: false, status: 503, reason: "codex_unavailable", error: "Codex 未连接" },
      expectedReason: "codex_unavailable",
    },
    {
      label: "not_found receipt",
      input: { deviceId: "phone-1", sessionId: sid, workspaceDir: ws, requestId: "req-nf1", read: true },
      raw: {
        ok: false, status: 404, reason: "not_found", error: "未查到该请求",
        hostId: "codex", sessionId: sid, workspaceDir: ws, requestId: "req-nf1", deliveryId: "cx-del-nf1",
        state: "failed", deliveryStatus: "failed",
      },
      expectedReason: "not_found",
    },
    {
      label: "turn_unconfirmed timeout",
      input: { deviceId: "phone-1", sessionId: sid, workspaceDir: ws, requestId: "req-to1", read: true },
      raw: {
        ok: false, status: 409, reason: "turn_unconfirmed", error: "超时未确认",
        hostId: "codex", sessionId: sid, workspaceDir: ws, requestId: "req-to1", deliveryId: "cx-del-to1",
        state: "failed", deliveryStatus: "failed",
      },
      expectedReason: "turn_unconfirmed",
    },
    {
      label: "turn_interrupted missing deliveryId",
      input: { deviceId: "phone-1", sessionId: sid, workspaceDir: ws, requestId: "req-nodel", read: true },
      raw: {
        ok: false, status: 409, reason: "turn_interrupted", error: "缺投递号",
        hostId: "codex", sessionId: sid, workspaceDir: ws, requestId: "req-nodel", deliveryId: "",
        state: "failed", deliveryStatus: "failed",
      },
      expectedReason: "turn_interrupted",
    },
    {
      label: "turn_interrupted missing requestId (allowLast)",
      input: { deviceId: "phone-1", sessionId: sid, workspaceDir: ws, read: true, allowLast: true },
      raw: {
        ok: false, status: 409, reason: "turn_interrupted", error: "缺请求号",
        hostId: "codex", sessionId: sid, workspaceDir: ws, requestId: "", deliveryId: "cx-del-noreq",
        state: "failed", deliveryStatus: "failed",
      },
      expectedReason: "turn_interrupted",
    },
    {
      label: "turn_failed with state !== failed",
      input: { deviceId: "phone-1", sessionId: sid, workspaceDir: ws, requestId: "req-badstate", read: true },
      raw: {
        ok: false, status: 409, reason: "turn_failed", error: "状态异常",
        hostId: "codex", sessionId: sid, workspaceDir: ws, requestId: "req-badstate", deliveryId: "cx-del-bs",
        state: "unconfirmed", deliveryStatus: "failed",
      },
      expectedReason: "turn_failed",
    },
    {
      label: "turn_failed with deliveryStatus !== failed",
      input: { deviceId: "phone-1", sessionId: sid, workspaceDir: ws, requestId: "req-badds", read: true },
      raw: {
        ok: false, status: 409, reason: "turn_failed", error: "投递状态异常",
        hostId: "codex", sessionId: sid, workspaceDir: ws, requestId: "req-badds", deliveryId: "cx-del-bds",
        state: "failed", deliveryStatus: "queued_codex",
      },
      expectedReason: "turn_failed",
    },
    {
      label: "turn_interrupted with mismatched requestId",
      input: { deviceId: "phone-1", sessionId: sid, workspaceDir: ws, requestId: "req-expected", read: true },
      raw: {
        ok: false, status: 409, reason: "turn_interrupted", error: "号不一致",
        hostId: "codex", sessionId: sid, workspaceDir: ws, requestId: "req-other", deliveryId: "cx-del-other",
        state: "failed", deliveryStatus: "failed",
      },
      expectedReason: "target_receipt_mismatch",
    },
  ];
  for (const tc of nonTerminalCases) {
    const out = await mobileCodexTurn({ readCodexMobile: async () => tc.raw }, tc.input);
    assert.equal(out.ok, false, `Expected ok:false for case: ${tc.label}`);
    assert.equal(out.reason, tc.expectedReason, `Unexpected reason for case: ${tc.label}`);
  }
});

test("e2ee session.attach fallback omits empty-reply bubble for confirmed turn_interrupted while still recording fresh runState", async () => {
  const ws = join(tmpdir(), "exo-e2ee-attach-int-fallback");
  const codexSid = randomUUID();

  const handlers = createE2eeStreamHandlers({
    codexMobile: {
      listCodexMobile: async () => ({
        ok: true,
        sessions: [
          {
            hostId: "codex",
            id: codexSid,
            sessionId: codexSid,
            title: "Codex 已中止会话",
            workspaceDir: ws,
            runState: "RUN_STATE_RUNNING",
            updatedAt: "2026-12-30T10:00:00.000Z",
          },
        ],
      }),
      historyCodexMobile: async () => ({ ok: false, status: 409, reason: "history_unavailable" }),
      readCodexMobile: async () => ({
        ok: false,
        status: 409,
        reason: "turn_interrupted",
        error: "本轮已中止。",
        hostId: "codex",
        sessionId: codexSid,
        workspaceDir: ws,
        requestId: "req-attach-int-1",
        deliveryId: "cx-del-attach-int-1",
        state: "failed",
        deliveryStatus: "failed",
        runState: "RUN_STATE_IDLE",
        statusText: "本轮已中止",
        threadStatus: "idle",
        latestTurnStatus: "interrupted",
      }),
    },
  });

  const mirror = await handlers.onSessionAttach({
    deviceId: "phone-1",
    paired: true,
    hostId: "codex",
    sessionId: codexSid,
    workspaceDir: ws,
  });

  assert.deepEqual(mirror.messages, []);
  assert.equal(mirror.runState, "RUN_STATE_IDLE");
  assert.equal(mirror.statusText, "本轮已中止");
  assert.equal(mirror.sessions.find((s) => s.id === codexSid)?.runState, "RUN_STATE_IDLE");
});

// ============================================================================
// 9. Desktop live session terminal status visibility, earlier-page preservation
//    & fresh-run stale status isolation
// ============================================================================

function createMountedLivePaneMock() {
  const attrs = new Map();
  let headSlot = null;
  let feedEl = null;
  let inputEl = null;
  let rawHtml = "";

  const makeSlot = () => {
    const slotAttrs = new Map();
    return {
      innerHTML: "",
      scrollHeight: 200,
      scrollTop: 200,
      clientHeight: 200,
      getAttribute: (k) => (slotAttrs.has(k) ? slotAttrs.get(k) : ""),
      setAttribute: (k, v) => slotAttrs.set(k, String(v)),
    };
  };

  return {
    get innerHTML() { return rawHtml; },
    set innerHTML(val) {
      rawHtml = String(val || "");
      headSlot = makeSlot();
      feedEl = makeSlot();
      inputEl = { value: "" };
      const headSigMatch = rawHtml.match(/data-head-sig="([^"]*)"/);
      if (headSigMatch) headSlot.setAttribute("data-head-sig", headSigMatch[1]);
      const feedFpMatch = rawHtml.match(/data-feed-fp="([^"]*)"/);
      if (feedFpMatch) feedEl.setAttribute("data-feed-fp", feedFpMatch[1]);
      const feedSplit = rawHtml.split('<div class="live-sess-feed"');
      if (feedSplit.length > 1) {
        const after = feedSplit[1];
        const gtIdx = after.indexOf(">");
        const endIdx = after.indexOf('<button type="button" class="live-new-msg-pill');
        feedEl.innerHTML = gtIdx >= 0 && endIdx > gtIdx ? after.slice(gtIdx + 1, endIdx) : rawHtml;
      }
      const headSplit = rawHtml.split('<div class="live-sess-feed-wrap">');
      headSlot.innerHTML = headSplit[0] || "";
    },
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : ""),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    querySelector: (sel) => {
      if (sel.includes("data-live-head-slot")) return headSlot;
      if (sel.includes("data-live-feed")) return feedEl;
      if (sel.includes("data-live-input")) return inputEl;
      return null;
    },
    get headHtml() { return headSlot ? headSlot.innerHTML : ""; },
    get feedHtml() { return feedEl ? feedEl.innerHTML : ""; },
  };
}

test("desktop live session renders interrupted/failed terminal bars on empty & populated feeds and updates incrementally", async () => {
  const api = bootCockpitScriptSandbox();
  const meta = { sessionId: "cx-term-1", hostId: "codex", title: "终态回归会话" };
  api.state.sessionHosts = [
    { hostId: "codex", hostName: "Codex", online: true, connected: true, sessions: [meta] },
  ];

  const entry = api.ensureLiveSessionCacheEntry("codex", meta.sessionId);
  api.state.activeLiveSessionKey = entry.key;
  const pane = createMountedLivePaneMock();

  // 1. Empty interrupted terminal with explicit statusText
  api.setFetchJson(async () => ({
    ok: true,
    status: 200,
    data: {
      ok: true,
      runState: "RUN_STATE_IDLE",
      latestTurnStatus: "interrupted",
      statusText: "本轮已停止",
      messages: [],
    },
  }));
  await api.fetchLiveSessionHistory(entry.key, { silent: true });
  api.renderLiveSessionPane("primary", pane);
  assert.equal(entry.latestTurnStatus, "interrupted");
  assert.equal(entry.statusText, "本轮已停止");
  assert.ok(pane.feedHtml.includes("live-terminal-bar is-interrupted"));
  assert.ok(pane.feedHtml.includes("本轮已停止"));
  assert.ok(pane.headHtml.includes("已停止"));
  const fpInterrupted = entry.fingerprint;

  // 2. Fallback copy when statusText is blank for failed/RUN_STATE_ERROR (incremental fast path!)
  api.setFetchJson(async () => ({
    ok: true,
    status: 200,
    data: {
      ok: true,
      runState: "RUN_STATE_ERROR",
      latestTurnStatus: "failed",
      statusText: "",
      messages: [
        { id: "m1", role: "user", text: "运行单测" },
        { id: "m2", role: "assistant", phase: "commentary", text: "正在执行用例…" },
      ],
    },
  }));
  await api.fetchLiveSessionHistory(entry.key, { silent: true });
  assert.notEqual(entry.fingerprint, fpInterrupted);
  api.renderLiveSessionPane("primary", pane);
  assert.ok(pane.feedHtml.includes("live-terminal-bar is-failed"));
  assert.ok(pane.feedHtml.includes("本轮执行失败"));
  assert.ok(pane.feedHtml.includes("正在执行用例…"));
  assert.ok(pane.headHtml.includes("执行失败"));

  // 3. Fallback copy when statusText is blank for interrupted
  api.setFetchJson(async () => ({
    ok: true,
    status: 200,
    data: {
      ok: true,
      runState: "RUN_STATE_IDLE",
      latestTurnStatus: "interrupted",
      statusText: "",
      messages: [{ id: "m1", role: "user", text: "运行单测" }],
    },
  }));
  await api.fetchLiveSessionHistory(entry.key, { silent: true });
  api.renderLiveSessionPane("primary", pane);
  assert.ok(pane.feedHtml.includes("live-terminal-bar is-interrupted"));
  assert.ok(pane.feedHtml.includes("本轮已停止"));

  // 4. Ordinary idle session with blank/placeholder statusText renders no terminal bar
  api.setFetchJson(async () => ({
    ok: true,
    status: 200,
    data: {
      ok: true,
      runState: "RUN_STATE_IDLE",
      latestTurnStatus: "completed",
      statusText: "待命中",
      messages: [{ id: "m1", role: "user", text: "运行单测" }],
    },
  }));
  await api.fetchLiveSessionHistory(entry.key, { silent: true });
  api.renderLiveSessionPane("primary", pane);
  assert.equal(pane.feedHtml.includes("live-terminal-bar"), false);
  assert.equal(pane.headHtml.includes("已停止"), false);
  assert.equal(pane.headHtml.includes("执行失败"), false);
});

test("loading earlier cursor pages preserves live status, deduplicates history, keeps earlier messages across polls, and prevents cursor regression", async () => {
  const api = bootCockpitScriptSandbox();
  const meta = { sessionId: "cx-page-1", hostId: "codex", title: "翻页保状态会话" };
  api.state.sessionHosts = [
    { hostId: "codex", hostName: "Codex", online: true, connected: true, sessions: [meta] },
  ];

  const entry = api.ensureLiveSessionCacheEntry("codex", meta.sessionId);
  const recent = [
    { id: "m3", role: "user", text: "当前问题" },
    { id: "m4", role: "assistant", phase: "commentary", text: "正在检查第五页。" },
  ];
  const olderPage1 = [
    { id: "m2", role: "user", text: "历史问题一" },
    { id: "m3", role: "user", text: "当前问题" }, // overlapping id must dedup cleanly
  ];
  const olderPage2 = [
    { id: "m1", role: "user", text: "最早历史问题" },
  ];

  // Step 1: Initial terminal page with nextCursor = "cursor-1"
  api.setFetchJson(async () => ({
    ok: true,
    status: 200,
    data: {
      ok: true,
      runState: "RUN_STATE_IDLE",
      latestTurnStatus: "interrupted",
      statusText: "本轮已停止",
      messages: recent,
      nextCursor: "cursor-1",
    },
  }));
  await api.fetchLiveSessionHistory(entry.key, { silent: true });
  assert.equal(entry.hasLoadedEarlier, false);
  assert.equal(entry.nextCursor, "cursor-1");
  assert.deepEqual(entry.messages.map((m) => m.id), ["m3", "m4"]);

  // Step 2: Load earlier page with blank statusText & conflicting runState -> current terminal status MUST remain intact!
  api.setFetchJson(async (url) => {
    assert.ok(url.includes("cursor=cursor-1"));
    return {
      ok: true,
      status: 200,
      data: {
        ok: true,
        runState: "RUN_STATE_UNKNOWN",
        latestTurnStatus: "",
        statusText: "",
        messages: olderPage1,
        nextCursor: "cursor-2",
      },
    };
  });
  await api.fetchLiveSessionHistory(entry.key, { silent: true, cursor: entry.nextCursor });
  assert.equal(entry.hasLoadedEarlier, true);
  assert.equal(entry.nextCursor, "cursor-2");
  assert.equal(entry.thinking, false);
  assert.equal(entry.runState, "RUN_STATE_IDLE");
  assert.equal(entry.latestTurnStatus, "interrupted");
  assert.equal(entry.statusText, "本轮已停止");
  assert.deepEqual(entry.messages.map((m) => m.id), ["m2", "m3", "m4"]);

  // Step 3: Ordinary poll returns latest page + new message m5 + nextCursor="cursor-1" ->
  // MUST retain m2 AND keep entry.nextCursor at "cursor-2" (no cursor regression!)
  api.setFetchJson(async (url) => {
    assert.equal(url.includes("cursor="), false);
    return {
      ok: true,
      status: 200,
      data: {
        ok: true,
        runState: "RUN_STATE_IDLE",
        latestTurnStatus: "interrupted",
        statusText: "本轮已停止",
        messages: [...recent, { id: "m5", role: "assistant", text: "补充记录" }],
        nextCursor: "cursor-1",
      },
    };
  });
  await api.fetchLiveSessionHistory(entry.key, { silent: true });
  assert.deepEqual(entry.messages.map((m) => m.id), ["m2", "m3", "m4", "m5"]);
  assert.equal(entry.nextCursor, "cursor-2", "ordinary poll must not regress earlier cursor");

  // Step 4: Load second earlier page with omitted status fields and empty nextCursor
  api.setFetchJson(async (url) => {
    assert.ok(url.includes("cursor=cursor-2"));
    return {
      ok: true,
      status: 200,
      data: {
        ok: true,
        messages: olderPage2,
      },
    };
  });
  await api.fetchLiveSessionHistory(entry.key, { silent: true, cursor: entry.nextCursor });
  assert.deepEqual(entry.messages.map((m) => m.id), ["m1", "m2", "m3", "m4", "m5"]);
  assert.equal(entry.nextCursor, "");
  assert.equal(entry.statusText, "本轮已停止");
  assert.equal(entry.latestTurnStatus, "interrupted");

  // Step 5: Disjoint brand-new latest page (no anchor match) still preserves earlier history without losing m1/m2
  api.setFetchJson(async () => ({
    ok: true,
    status: 200,
    data: {
      ok: true,
      runState: "RUN_STATE_IDLE",
      latestTurnStatus: "interrupted",
      statusText: "本轮已停止",
      messages: [{ id: "m99", role: "user", text: "跳跃后的最新页" }],
      nextCursor: "cursor-latest",
    },
  }));
  await api.fetchLiveSessionHistory(entry.key, { silent: true });
  assert.deepEqual(entry.messages.map((m) => m.id), ["m1", "m2", "m3", "m4", "m5", "m99"]);
  assert.equal(entry.nextCursor, "", "cursor must stay at exhausted earlier end");

  // Step 6: Anchor fallback by role+text when messages carry no id/messageId
  const metaNoId = { sessionId: "cx-noid", hostId: "codex", title: "无ID锚点会话" };
  api.state.sessionHosts[0].sessions.push(metaNoId);
  const noIdEntry = api.ensureLiveSessionCacheEntry("codex", metaNoId.sessionId);
  api.setFetchJson(async () => ({
    ok: true,
    status: 200,
    data: {
      ok: true,
      runState: "RUN_STATE_IDLE",
      messages: [{ role: "user", text: "锚点消息" }],
      nextCursor: "prev",
    },
  }));
  await api.fetchLiveSessionHistory(noIdEntry.key, { silent: true });
  api.setFetchJson(async () => ({
    ok: true,
    status: 200,
    data: {
      ok: true,
      messages: [{ role: "user", text: "无ID旧消息" }],
    },
  }));
  await api.fetchLiveSessionHistory(noIdEntry.key, { silent: true, cursor: "prev" });
  api.setFetchJson(async () => ({
    ok: true,
    status: 200,
    data: {
      ok: true,
      runState: "RUN_STATE_IDLE",
      messages: [
        { role: "user", text: "锚点消息" },
        { role: "assistant", text: "新回复" },
      ],
      nextCursor: "prev",
    },
  }));
  await api.fetchLiveSessionHistory(noIdEntry.key, { silent: true });
  assert.deepEqual(noIdEntry.messages.map((m) => m.text), ["无ID旧消息", "锚点消息", "新回复"]);
});

test("starting a new running turn clears prior interrupted/failed statusText and ignores stale terminal list metadata", async () => {
  for (const [latestTurnStatus, runState, terminalText] of [
    ["interrupted", "RUN_STATE_IDLE", "本轮已停止"],
    ["failed", "RUN_STATE_ERROR", "本轮执行失败"],
  ]) {
    const api = bootCockpitScriptSandbox();
    const meta = { sessionId: "cx-fresh-" + latestTurnStatus, hostId: "codex", title: "新一轮隔离测试" };
    api.state.sessionHosts = [
      { hostId: "codex", hostName: "Codex", online: true, connected: true, sessions: [meta] },
    ];
    const entry = api.ensureLiveSessionCacheEntry("codex", meta.sessionId);
    api.state.activeLiveSessionKey = entry.key;
    const pane = createMountedLivePaneMock();

    // Seed terminal state from prior turn
    api.setFetchJson(async () => ({
      ok: true,
      status: 200,
      data: {
        ok: true,
        runState,
        latestTurnStatus,
        statusText: terminalText,
        messages: [{ id: "m1", role: "user", text: "上一轮问题" }],
      },
    }));
    await api.fetchLiveSessionHistory(entry.key, { silent: true });
    api.renderLiveSessionPane("primary", pane);
    assert.ok(pane.feedHtml.includes(terminalText));

    // 1. Reopen with running metadata carrying no statusText -> MUST clear old terminal statusText & latestTurnStatus
    meta.runState = "RUN_STATE_RUNNING";
    delete meta.statusText;
    delete meta.latestTurnStatus;
    api.ensureLiveSessionCacheEntry("codex", meta.sessionId);
    api.renderLiveSessionPane("primary", pane);
    assert.equal(entry.thinking, true);
    assert.equal(entry.statusText, "");
    assert.equal(entry.latestTurnStatus, "");
    assert.equal(pane.feedHtml.includes(terminalText), false);
    assert.ok(pane.feedHtml.includes("正在思考与处理中"));

    // 2. Fresh running history with stale terminal list metadata -> MUST NOT pull stale terminalText into thinking bar
    meta.runState = runState;
    meta.latestTurnStatus = latestTurnStatus;
    meta.statusText = terminalText;
    api.setFetchJson(async () => ({
      ok: true,
      status: 200,
      data: {
        ok: true,
        runState: "RUN_STATE_RUNNING",
        messages: [
          { id: "m1", role: "user", text: "上一轮问题" },
          { id: "m2", role: "user", text: "新一轮问题" },
        ],
      },
    }));
    await api.fetchLiveSessionHistory(entry.key, { silent: true });
    api.renderLiveSessionPane("primary", pane);
    assert.equal(entry.thinking, true);
    assert.equal(entry.statusText, "");
    assert.equal(entry.latestTurnStatus, "");
    assert.equal(pane.feedHtml.includes(terminalText), false);
    assert.ok(pane.feedHtml.includes("正在思考与处理中"));

    // 3. Active control: running history with fresh progress statusText renders it cleanly
    api.setFetchJson(async () => ({
      ok: true,
      status: 200,
      data: {
        ok: true,
        runState: "RUN_STATE_RUNNING",
        statusText: "正在处理新问题",
        messages: [
          { id: "m1", role: "user", text: "上一轮问题" },
          { id: "m2", role: "user", text: "新一轮问题" },
        ],
      },
    }));
    await api.fetchLiveSessionHistory(entry.key, { silent: true });
    api.renderLiveSessionPane("primary", pane);
    assert.equal(entry.thinking, true);
    assert.equal(entry.statusText, "正在处理新问题");
    assert.equal(pane.feedHtml.includes(terminalText), false);
    assert.ok(pane.feedHtml.includes("正在处理新问题"));
  }
});

// ============================================================================
// 7. Live Session Concurrency: Optimistic Dedup, Independent Pagination & Safe Rollback
// ============================================================================

test("live session handles concurrent earlier/latest fetches, strict optimistic dedup without 24-char prefix collisions, and session-scoped failure rollback", async () => {
  const makeDeferred = () => {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return { resolve, promise };
  };

  // A. Same text, common 24-char prefix & assistant-quoted text never drop pending optimistic bubble before confirmation
  const longText = "请检查第三页红框内标记的全部项目，确认之后给出实际结果。";
  for (const mode of ["same_text", "common_prefix", "assistant_quoted"]) {
    const inp = { value: "" };
    const api = bootCockpitScriptSandbox({}, {
      querySelector: (sel) => (sel === '[data-live-input="primary"]' ? inp : null),
    });
    const meta = { sessionId: "cx-opt-" + mode, hostId: "codex", title: "乐观去重测试" };
    api.state.sessionHosts = [{ hostId: "codex", hostName: "Codex", online: true, connected: true, sessions: [meta] }];
    const entry = api.ensureLiveSessionCacheEntry("codex", meta.sessionId);
    api.state.activeLiveSessionKey = entry.key;

    const oldMsg = mode === "assistant_quoted"
      ? { id: "q1", role: "assistant", text: "你刚才提到" + longText }
      : { id: "old1", role: "user", text: longText };
    const sendDef = makeDeferred();
    const sentBodies = [];
    api.setFetchJson(async (url, opts) => {
      if (url.includes("/sessions/send")) {
        sentBodies.push(JSON.parse(opts.body));
        return sendDef.promise;
      }
      return { ok: true, status: 200, data: { ok: true, runState: "RUN_STATE_IDLE", messages: [oldMsg] } };
    });

    await api.fetchLiveSessionHistory(entry.key, { silent: true });
    inp.value = mode === "common_prefix" ? (longText.slice(0, 24) + "换成乙图。") : longText;
    api.sendLiveSessionMessage("primary");
    await api.fetchLiveSessionHistory(entry.key, { silent: true });

    assert.equal(sentBodies.length, 1);
    assert.equal(entry.messages.length, 2, `${mode}: pending optimistic bubble must remain alongside old record`);
    assert.equal(entry.messages[1].optimistic, true);

    sendDef.resolve({ ok: true, status: 200, data: { ok: true, sessionId: meta.sessionId, requestId: sentBodies[0].requestId } });
    await new Promise((r) => setImmediate(r));

    const confirmed = { id: "new1", role: "user", text: sentBodies[0].text, requestId: sentBodies[0].requestId };
    api.setFetchJson(async () => ({ ok: true, status: 200, data: { ok: true, runState: "RUN_STATE_IDLE", messages: [oldMsg, confirmed] } }));
    await api.fetchLiveSessionHistory(entry.key, { silent: true });
    assert.deepEqual(entry.messages.map((m) => m.id), [oldMsg.id, "new1"], `${mode}: confirmed history replaces pending cleanly`);
  }

  // B. Concurrent earlier cursor page + latest refresh preserve both older prefix and fresh running state in either order
  for (const order of ["earlier_first", "latest_first"]) {
    const api = bootCockpitScriptSandbox();
    const meta = { sessionId: "cx-conc-" + order, hostId: "codex", title: "翻页并发测试" };
    api.state.sessionHosts = [{ hostId: "codex", hostName: "Codex", online: true, connected: true, sessions: [meta] }];
    const entry = api.ensureLiveSessionCacheEntry("codex", meta.sessionId);

    const oldMsg = { id: "old", role: "user", text: "旧问题" };
    api.setFetchJson(async () => ({ ok: true, status: 200, data: { ok: true, runState: "RUN_STATE_IDLE", messages: [oldMsg], nextCursor: "cur-1" } }));
    await api.fetchLiveSessionHistory(entry.key, { silent: true });

    const earlierDef = makeDeferred();
    const latestDef = makeDeferred();
    api.setFetchJson((url) => (url.includes("&cursor=") ? earlierDef.promise : latestDef.promise));

    const p1 = order === "earlier_first"
      ? api.fetchLiveSessionHistory(entry.key, { silent: true, cursor: "cur-1" })
      : api.fetchLiveSessionHistory(entry.key, { silent: true });
    const p2 = order === "earlier_first"
      ? api.fetchLiveSessionHistory(entry.key, { silent: true })
      : api.fetchLiveSessionHistory(entry.key, { silent: true, cursor: "cur-1" });

    earlierDef.resolve({ ok: true, status: 200, data: { ok: true, messages: [{ id: "older", role: "user", text: "历史问题" }] } });
    latestDef.resolve({
      ok: true,
      status: 200,
      data: { ok: true, runState: "RUN_STATE_RUNNING", messages: [oldMsg, { id: "new", role: "user", text: "新问题" }] },
    });
    await Promise.all([p1, p2]);
    assert.deepEqual(entry.messages.map((m) => m.id), ["older", "old", "new"], `${order}: neither page may be dropped`);
    assert.equal(entry.runState, "RUN_STATE_RUNNING");
    assert.equal(entry.loadingEarlier, false);
  }

  // C. Failure removes only failed optimistic bubble AND never restores draft into a switched session's input
  const inpA = { value: "" };
  const inpB = { value: "" };
  let activeSlotInput = inpA;
  const api = bootCockpitScriptSandbox({}, {
    querySelector: (sel) => (sel === '[data-live-input="primary"]' ? activeSlotInput : null),
  });
  const metaA = { sessionId: "cx-a", hostId: "codex", title: "会话甲" };
  const metaB = { sessionId: "cx-b", hostId: "codex", title: "会话乙" };
  api.state.sessionHosts = [{ hostId: "codex", hostName: "Codex", online: true, connected: true, sessions: [metaA, metaB] }];
  const entryA = api.ensureLiveSessionCacheEntry("codex", metaA.sessionId);
  const entryB = api.ensureLiveSessionCacheEntry("codex", metaB.sessionId);
  api.state.activeLiveSessionKey = entryA.key;

  const firstSend = makeDeferred();
  api.setFetchJson(async (url, opts) => {
    if (url.includes("/sessions/send")) return firstSend.promise;
    return { ok: true, status: 200, data: { ok: true, runState: "RUN_STATE_IDLE", messages: [{ id: "m0", role: "user", text: "基线" }] } };
  });
  await api.fetchLiveSessionHistory(entryA.key, { silent: true });

  // Send #1 succeeds, remains pending sync; send #2 fails -> #1 stays, #2 restores to inpA
  inpA.value = "第一次已发送内容";
  api.sendLiveSessionMessage("primary");
  firstSend.resolve({ ok: true, status: 200, data: { ok: true, sessionId: metaA.sessionId, requestId: "req-1" } });
  await new Promise((r) => setImmediate(r));

  inpA.value = "第二次失败内容";
  api.setFetchJson(async () => ({ ok: false, status: 503, data: { error: "离线" } }));
  api.sendLiveSessionMessage("primary");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(entryA.messages.map((m) => m.text), ["基线", "第一次已发送内容"]);
  assert.equal(inpA.value, "第二次失败内容");

  // Send #3 on A, immediately switch to B before #3 fails -> inpB MUST stay empty!
  const thirdSend = makeDeferred();
  api.setFetchJson(async () => thirdSend.promise);
  inpA.value = "只属于甲的草稿";
  api.sendLiveSessionMessage("primary");
  api.state.activeLiveSessionKey = entryB.key;
  activeSlotInput = inpB;
  thirdSend.resolve({ ok: false, status: 503, data: { error: "离线" } });
  await new Promise((r) => setImmediate(r));
  assert.equal(inpB.value, "", "failed send on session A must never overwrite session B input");
});

// ============================================================================
// 8. Generic Desktop Workflows View, Badge, Inline Gate, Snapshots & Launch
// ============================================================================

test("desktop workflow view renders generic runs, step rails, inline human gates, rollback confirmation, new-session launch, and preserves collab dynamics", async () => {
  // 1. Standalone HTML renames nav entry cleanly & keeps viewCollab
  const html = renderStandaloneHtml({ version: "0.7.0", apiPrefix: "/api/workbench-v2" });
  assert.ok(html.includes('id="navCollabItem"'));
  assert.ok(html.includes('<span class="nav-item-label">工作流</span>'));
  assert.ok(html.includes('title="查看已保存的工作流、运行轮次、确认节点与多 AI 进展"'));
  assert.ok(html.includes('<option value="collab">工作流</option>'));

  // 2. Sandbox mount with DOM stubs for collabContent, navCollabBadge, spaceTabsBar & live input
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
      all: () => Array.from(set),
    };
  };
  const collabBox = { innerHTML: "", contains: () => false, querySelector: () => null };
  const navCollabItem = { classList: makeClassList() };
  const navCollabBadge = { textContent: "0", title: "", classList: makeClassList() };
  const spaceTabsBar = { innerHTML: "" };
  const liveStageEl = { innerHTML: "", getAttribute: () => "", setAttribute: () => {}, querySelector: () => null };
  const feedbackInput = { value: "请再补标 2.15 ppm 区域并重新导出" };
  const startGoalInput = { value: "处理最新一批母带音频并检查动态范围" };
  const launchHostSelect = { value: "codex" };
  const primaryLiveInput = { value: "", style: {}, focus() {} };

  const api = bootCockpitScriptSandbox(
    {
      collabContent: collabBox,
      navCollabItem,
      navCollabBadge,
      spaceTabsBar,
      liveSessionStage: liveStageEl,
    },
    {
      querySelector: (sel) => {
        if (sel === '[data-wf-feedback-input="run-audio-1"]') return feedbackInput;
        if (sel === '[data-wf-start-goal="audio-master-loop"]') return startGoalInput;
        if (sel === '[data-wf-launch-host="audio-master-loop"]') return launchHostSelect;
        if (sel === '[data-live-input="primary"]') return primaryLiveInput;
        return null;
      },
    },
  );

  const wsA = "C:\\projects\\audio-studio";
  const wsB = "C:\\projects\\other-lab";
  api.state.selectedWorkspaceDir = wsA;
  api.state.activeView = "collab";
  api.state.surface = {
    taskGlass: {
      goal: "保持多 AI 协同动态完整可见",
      lanes: [{ id: "lane-1", name: "Codex 复核", status: "active", step: "校验导出模块", idleSeconds: 12 }],
    },
  };

  const workflowPayload = {
    ok: true,
    workspaceDir: wsA,
    definitionCount: 1,
    runCount: 2,
    activeRunCount: 1,
    waitingHumanCount: 1,
    definitions: [
      {
        id: "audio-master-loop",
        title: "母带响度与动态精修闭环",
        description: "逐轮检查响度与峰值裕量，生成频谱图集并在人工节点等待拍板。",
        domain: "音频工程",
        maxRounds: 5,
        targetFiles: ["mix/master.wav", "scripts/check_lufs.py"],
        steps: [
          { id: "s1", kind: "analysis", title: "扫描频谱与响度" },
          { id: "s2", kind: "tool_exec", title: "执行精修与快照" },
          { id: "s3", kind: "human_gate", title: "对比试听与拍板" },
        ],
        stopRule: { description: "响度收敛至目标区间", metricKey: "LUFS", target: -14 },
        updatedAt: "2026-12-30T07:00:00.000Z",
      },
    ],
    runs: [
      {
        runId: "run-other-done",
        workflowId: "audio-master-loop",
        title: "旧项目已归档运行",
        domain: "音频工程",
        goal: "历史对比样本",
        workspaceDir: wsB,
        workspaceName: "other-lab",
        inCurrentWorkspace: false,
        status: "completed",
        currentRound: 2,
        maxRounds: 5,
        rounds: [{ round: 2, summary: "已达到收敛阈值", metrics: { LUFS: -14.02 }, snapshotTag: "round-2", createdAt: "2026-12-29T10:00:00.000Z" }],
        snapshots: [{ round: 0, tag: "round-0", label: "初始基线", createdAt: "2026-12-29T09:00:00.000Z" }],
        updatedAt: "2026-12-29T10:00:00.000Z",
      },
      {
        runId: "run-audio-1",
        workflowId: "audio-master-loop",
        title: "母带响度与动态精修闭环",
        domain: "音频工程",
        goal: "将主轨响度稳定在 -14 LUFS 且不削波",
        workspaceDir: wsA,
        workspaceName: "audio-studio",
        inCurrentWorkspace: true,
        status: "waiting_human",
        currentRound: 1,
        maxRounds: 5,
        steps: [
          { id: "s1", kind: "analysis", title: "扫描频谱与响度" },
          { id: "s2", kind: "tool_exec", title: "执行精修与快照" },
          { id: "s3", kind: "human_gate", title: "对比试听与拍板" },
        ],
        rounds: [
          { round: 1, summary: "首轮完成压限与频谱输出", metrics: { LUFS: -14.35, truePeakDb: -1.1 }, snapshotTag: "round-1", createdAt: "2026-12-30T07:10:00.000Z" },
        ],
        snapshots: [
          { round: 0, tag: "round-0", label: "初始基线", createdAt: "2026-12-30T07:05:00.000Z" },
          { round: 1, tag: "round-1", label: "第 1 轮输出", createdAt: "2026-12-30T07:10:00.000Z" },
        ],
        pendingGate: {
          questionId: "q-audio-1",
          round: 1,
          question: "请查看第 1 轮频谱对比图集并拍板：",
          options: ["满意通过并完成", "补标参数继续下一轮", "回退到上一轮快照"],
          artifactVersion: "audio-v1",
          askedAt: "2026-12-30T07:11:00.000Z",
        },
        previewVersionId: "audio-v1",
        previewLabel: "第 1 轮频谱 4 联图",
        updatedAt: "2026-12-30T07:12:00.000Z",
      },
    ],
  };

  const postedActions = [];
  api.setFetchJson(async (url, opts) => {
    if (url.includes("/workflows/action")) {
      postedActions.push(JSON.parse(opts.body));
      return { ok: true, status: 200, data: { ok: true } };
    }
    if (url.includes("/workflows")) {
      return { ok: true, status: 200, data: workflowPayload };
    }
    return { ok: true, status: 200, data: { ok: true } };
  });

  await api.fetchWorkflowOverview({ silent: false });

  // Badge counts active collab lane (1) + active/waiting workflow (1) = 2 with alert highlight
  assert.equal(navCollabBadge.textContent, "2");
  assert.equal(navCollabBadge.classList.contains("hidden"), false);
  assert.equal(navCollabBadge.classList.contains("is-alert"), true);

  // Space tabs bar shows "工作流" instead of "任务进度"
  api.renderSpaceTabsBar();
  assert.ok(spaceTabsBar.innerHTML.includes("<span>工作流</span>"));
  assert.equal(spaceTabsBar.innerHTML.includes("<span>任务进度</span>"), false);

  // Progress widget button on Home renamed to "打开工作流" and highlights pending workflow gate
  api.state.activeView = "home";
  const progressCardHtml = api.renderSingleWorkbenchWidget("progress", { workspaceDir: wsA }, {}, false);
  assert.ok(progressCardHtml.includes(">打开工作流</button>"));
  assert.ok(progressCardHtml.includes("待你确认 1"));
  api.state.activeView = "collab";

  // Collab stage renders current workspace run first, step rail gate highlight, generic metrics, preview button, inline gate options & preserved collab section
  const rendered = collabBox.innerHTML;
  assert.ok(rendered.includes("工作流"));
  assert.ok(rendered.includes("1 个模板"));
  assert.ok(rendered.includes("1 项待你确认"));
  assert.ok(rendered.indexOf("run-audio-1") < rendered.indexOf("run-other-done"), "current workspace run must sort first");
  assert.ok(rendered.includes("当前项目"));
  assert.ok(rendered.includes("wf-step-node is-waiting-step"));
  assert.ok(rendered.includes("LUFS") && rendered.includes("-14.35"));
  assert.ok(rendered.includes("边看边确认") && rendered.includes("全屏看画廊") && rendered.includes("第 1 轮频谱 4 联图"));
  assert.ok(rendered.includes('data-wf-decision="approve_finish"'));
  assert.ok(rendered.includes('data-wf-decision="continue"'));
  assert.ok(rendered.includes('data-wf-decision="rollback"'));
  assert.ok(rendered.includes("归档结论到记忆"), "completed run without concludedAt shows archive button");
  assert.ok(rendered.includes("多 AI 进展") && rendered.includes("Codex 复核"), "legacy collab dynamics preserved below");

  // Expand start form and confirm both "登记新一轮" and "唤起新会话直接开跑" render cleanly
  api.state.workflowStartOpenId = "audio-master-loop";
  api.renderCollabStage();
  assert.ok(collabBox.innerHTML.includes("登记新一轮"));
  assert.ok(collabBox.innerHTML.includes("唤起新会话直接开跑"));

  // 3. Action wiring: gate decision, start, rollback, conclude
  await api.submitWorkflowGateDecision("run-audio-1", wsA, "continue", "补标参数继续下一轮");
  await api.startWorkflowRunFromForm("audio-master-loop", wsA);
  await api.rollbackWorkflowRun("run-audio-1", wsA, 0);
  await api.concludeWorkflowRun("run-other-done", wsB);

  assert.deepEqual(
    postedActions.map((p) => p.action),
    ["submit_human_feedback", "start", "rollback", "conclude"],
  );
  assert.equal(postedActions[0].args.runId, "run-audio-1");
  assert.equal(postedActions[0].args.decision, "continue");
  assert.ok(postedActions[0].args.feedback.includes("请再补标 2.15 ppm 区域并重新导出"));
  assert.equal(postedActions[1].args.workflowId, "audio-master-loop");
  assert.equal(postedActions[1].args.goal, "处理最新一批母带音频并检查动态范围");
  assert.equal(postedActions[2].args.toRound, 0);
  assert.equal(postedActions[3].args.runId, "run-other-done");

  // 4. Launch in new live session opens codex::__new__ and pre-fills workflow prompt
  api.launchWorkflowInNewSession("audio-master-loop", wsA, "codex");
  assert.equal(api.state.activeView, "live_session");
  assert.equal(api.state.activeLiveSessionKey, "codex::__new__");
  assert.ok(primaryLiveInput.value.includes("母带响度与动态精修闭环"));
  assert.ok(primaryLiveInput.value.includes("处理最新一批母带音频并检查动态范围"));
  assert.ok(primaryLiveInput.value.includes(wsA));

  // 5. Open preview switches to preview view and pins exact previewVersionId
  api.openWorkflowPreview(wsA, "audio-v1");
  assert.equal(api.state.activeView, "preview");
  assert.equal(api.state.activePreviewVersionId, "audio-v1");
  await new Promise((r) => setTimeout(r, 20));
});

test("workflow side-by-side split preview, inline file/preview chips, quick-open bar & non-reloading iframe work seamlessly", async () => {
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };

  const wsDir = "C:\\projects\\nmr-workspace";
  const collabBox = { innerHTML: "", contains: () => false, querySelector: () => null };
  const shellStyle = {};
  const splitShell = {
    classList: makeClassList(),
    style: { setProperty: (k, v) => { shellStyle[k] = v; } },
  };
  const splitDivider = { classList: makeClassList() };
  const splitSelect = { innerHTML: "", value: "", title: "" };
  const splitExpandBtn = { classList: makeClassList() };

  let iframeSrcAssignCount = 0;
  let iframeMountCount = 0;
  let previewFrame = null;
  const makeMockFrame = () => {
    iframeMountCount += 1;
    const attrs = {};
    let currentSrc = "";
    return {
      title: "",
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      setAttribute: (k, v) => { attrs[k] = String(v); },
      get src() { return currentSrc; },
      set src(v) {
        currentSrc = String(v);
        iframeSrcAssignCount += 1;
      },
    };
  };
  const splitBody = {
    _html: "",
    get innerHTML() { return this._html; },
    set innerHTML(v) {
      this._html = String(v);
      previewFrame = this._html.includes('id="splitPreviewFrame"') ? makeMockFrame() : null;
    },
    querySelector: (sel) => (sel === "#splitPreviewFrame" ? previewFrame : null),
  };
  const splitPane = {
    classList: makeClassList(),
    innerHTML: "",
  };

  const api = bootCockpitScriptSandbox({
    collabContent: collabBox,
    stageSplitShell: splitShell,
    splitPaneDivider: splitDivider,
    stageSplitPane: splitPane,
    splitTargetSelect: splitSelect,
    splitPaneBody: splitBody,
    splitExpandPreviewBtn: splitExpandBtn,
  });

  const sampleRun = {
    runId: "run-nmr-r1",
    workflowId: "generic-curation",
    title: "产物精修与人工核对",
    workspaceDir: wsDir,
    workspaceName: "nmr-workspace",
    inCurrentWorkspace: true,
    status: "waiting_human",
    currentRound: 1,
    maxRounds: 4,
    targetFiles: ["jobs/demo-3p35/keep.json", "scripts/helper.ps1"],
    rounds: [
      { round: 1, summary: "已导出 jobs/demo-3p35/rounds/r1/review.mnova，并过滤外部 https://example.com/a/b.html 与 ../escape.txt" },
    ],
    pendingGate: {
      round: 1,
      artifactVersion: "r1-my9o5b85-9fb91a",
      question: "请核对 `jobs/demo-3p35/rounds/r1/review.mnova` 与预览 `r1-my9o5b85-9fb91a`，确认后决定下一步（勿误触发 <img onerror=alert(1)>）。",
      options: ["满意通过并完成", "继续精修下一轮"],
    },
    previewVersionId: "r1-my9o5b85-9fb91a",
    previewLabel: "第 1 轮三页叠谱图集",
  };

  // 1) Generic referenced file extraction deduplicates safe workspace files and filters URLs, traversals, and executables
  const extracted = api.extractWorkflowReferencedFiles(sampleRun);
  assert.deepEqual(extracted, [
    "jobs/demo-3p35/rounds/r1/review.mnova",
    "jobs/demo-3p35/keep.json",
  ]);

  // 2) Gate question renderer turns .mnova path & preview version into safe inline clickable chips without leaking drive paths or XSS
  const questionHtml = api.renderWorkflowGateQuestionHtml(
    sampleRun.pendingGate.question,
    wsDir,
    sampleRun.previewVersionId,
    sampleRun.previewLabel,
  );
  assert.ok(questionHtml.includes('data-wf-open-file-path="jobs/demo-3p35/rounds/r1/review.mnova"'));
  assert.ok(questionHtml.includes('>review.mnova</span>'));
  assert.ok(questionHtml.includes('data-wf-split-preview-ver="r1-my9o5b85-9fb91a"'));
  assert.ok(questionHtml.includes('>r1-my9o5b85-9fb91a</span>'));
  assert.equal(questionHtml.includes("<img onerror=alert(1)>"), false);
  assert.ok(questionHtml.includes("&lt;img onerror=alert(1)&gt;"));

  // 3) Workflow card renders split-preview primary CTA, full gallery CTA, clickable preview capsule, and quick-files bar
  api.state.selectedWorkspaceDir = wsDir;
  api.state.activeView = "collab";
  api.state.workflowOverview = {
    definitions: [],
    runs: [sampleRun],
    definitionCount: 0,
    runCount: 1,
    activeRunCount: 1,
    waitingHumanCount: 1,
    loaded: true,
    loading: false,
    error: "",
  };
  api.renderCollabStage();
  const cardHtml = collabBox.innerHTML;
  assert.ok(cardHtml.includes("边看边确认"));
  assert.ok(cardHtml.includes("全屏看画廊"));
  assert.ok(cardHtml.includes('data-wf-split-preview-ver="r1-my9o5b85-9fb91a"'));
  assert.ok(cardHtml.includes('class="pill-chip wf-gate-preview-pill"'));
  assert.ok(cardHtml.includes("打开 review.mnova"));
  assert.ok(cardHtml.includes("打开 keep.json"));
  assert.ok(cardHtml.includes('data-wf-open-file-reveal="1"'));
  assert.equal(cardHtml.includes("打开 helper.ps1"), false);

  // 4) openSplitView({ kind: "preview", workspaceDir, versionId }) mounts exact preview URL & does not reload same-URL iframe
  api.openSplitView({
    kind: "preview",
    workspaceDir: wsDir,
    versionId: "r1-my9o5b85-9fb91a",
    previewLabel: "第 1 轮三页叠谱图集",
  });
  assert.equal(api.state.splitView.open, true);
  assert.equal(api.state.splitView.kind, "preview");
  assert.equal(api.state.splitView.previewWorkspaceDir, wsDir);
  assert.equal(api.state.splitView.previewVersionId, "r1-my9o5b85-9fb91a");
  assert.equal(splitShell.classList.contains("is-split"), true);
  assert.equal(splitPane.classList.contains("hidden"), false);
  assert.equal(splitExpandBtn.classList.contains("hidden"), false);
  assert.ok(splitSelect.innerHTML.includes("第 1 轮三页叠谱图集"));
  assert.equal(iframeMountCount, 1);
  assert.equal(iframeSrcAssignCount, 1);
  assert.equal(
    previewFrame.src,
    "/api/workbench-v2/preview?workspaceDir=" + encodeURIComponent(wsDir) + "&versionId=r1-my9o5b85-9fb91a",
  );

  // Repeated parent re-renders with identical target must NOT recreate or reload the iframe
  api.renderSplitPane();
  api.openSplitView({
    kind: "preview",
    workspaceDir: wsDir,
    versionId: "r1-my9o5b85-9fb91a",
    previewLabel: "第 1 轮三页叠谱图集",
  });
  assert.equal(iframeMountCount, 1, "same-URL iframe must not be recreated");
  assert.equal(iframeSrcAssignCount, 1, "same-URL iframe src must not be reassigned");

  // Switching to a new version updates src in-place on the same iframe without destroying it
  api.openSplitView({
    kind: "preview",
    workspaceDir: wsDir,
    versionId: "r2-next-ver",
    previewLabel: "第 2 轮对照图集",
  });
  assert.equal(iframeMountCount, 1);
  assert.equal(iframeSrcAssignCount, 2);
  assert.ok(previewFrame.src.includes("versionId=r2-next-ver"));

  // Expand to full main preview closes split pane and sets activePreviewVersionId
  api.expandSplitPreviewToMain();
  assert.equal(api.state.splitView.open, false);
  assert.equal(api.state.activeView, "preview");
  assert.equal(api.state.activePreviewVersionId, "r2-next-ver");

  // 5) openWorkspaceLocalFile posts exact payload to /workspace/open-file
  const openCalls = [];
  api.setFetchJson(async (url, opts) => {
    openCalls.push({ url, body: JSON.parse(opts.body) });
    return { ok: true, status: 200, data: { ok: true, opened: true, fileName: "review.mnova" } };
  });
  await api.openWorkspaceLocalFile(wsDir, "jobs/demo-3p35/rounds/r1/review.mnova", false);
  await api.openWorkspaceLocalFile(wsDir, "jobs/demo-3p35/rounds/r1/review.mnova", true);
  assert.equal(openCalls.length, 2);
  assert.equal(openCalls[0].url, "/api/workbench-v2/workspace/open-file");
  assert.deepEqual(openCalls[0].body, {
    workspaceDir: wsDir,
    relPath: "jobs/demo-3p35/rounds/r1/review.mnova",
    reveal: false,
  });
  assert.equal(openCalls[1].body.reveal, true);
});

test("live session skips silent poll while initial fetch is in flight and surfaces timeout error + retry button instead of false empty state", async () => {
  const makeDeferred = () => {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return { resolve, promise };
  };

  const api = bootCockpitScriptSandbox();
  const meta = { sessionId: "ag-slow-standalone", hostId: "antigravity", title: "Chemdraw Style Analysis For Presentation" };
  api.state.sessionHosts = [{ hostId: "antigravity", hostName: "反重力", online: true, connected: true, sessions: [meta] }];
  const entry = api.ensureLiveSessionCacheEntry("antigravity", meta.sessionId);
  api.state.activeLiveSessionKey = entry.key;

  const firstReq = makeDeferred();
  let fetchCount = 0;
  let capturedTimeoutMs = 0;
  api.setFetchJson((url, opts) => {
    fetchCount += 1;
    capturedTimeoutMs = opts && opts.timeoutMs ? opts.timeoutMs : 0;
    return firstReq.promise;
  });

  // 1) Initial non-silent load starts -> fetchingLatest becomes true
  const pInitial = api.fetchLiveSessionHistory(entry.key, { silent: false, forceScrollBottom: true });
  assert.equal(entry.fetchingLatest, true);
  assert.equal(fetchCount, 1);
  assert.equal(capturedTimeoutMs, 18000);

  // 2) Background 3s silent poll fires while initial load is still running -> MUST skip instead of clobbering seq!
  await api.fetchLiveSessionHistory(entry.key, { silent: true });
  assert.equal(fetchCount, 1, "silent poll must be skipped while fetchingLatest is true");

  // 3) Initial request times out -> entry.error is set and stream renders retry button instead of false empty state
  firstReq.resolve({ ok: false, status: 0, timedOut: true, data: null, error: "请求超时" });
  await pInitial;
  assert.equal(entry.fetchingLatest, false);
  assert.equal(entry.loading, false);
  assert.ok(entry.error.includes("超时"));
  const timeoutStreamHtml = api.buildLiveSessionStreamHtml(entry, "antigravity");
  assert.ok(timeoutStreamHtml.includes("拉取实时对话超时"));
  assert.ok(timeoutStreamHtml.includes('data-live-retry="' + entry.key + '"'));
  assert.ok(timeoutStreamHtml.includes(">重新加载</button>"));
  assert.equal(timeoutStreamHtml.includes("当前会话还没有可展示的对话记录"), false);

  // 4) Even if a silent poll fails while messages are empty, entry.error MUST still be populated (never false empty state)
  entry.error = "";
  api.setFetchJson(async () => ({ ok: false, status: 504, data: null, error: "Gateway Timeout" }));
  await api.fetchLiveSessionHistory(entry.key, { silent: true });
  assert.ok(entry.error.includes("超时"));
  const silentErrHtml = api.buildLiveSessionStreamHtml(entry, "antigravity");
  assert.ok(silentErrHtml.includes('data-live-retry="' + entry.key + '"'));
  assert.equal(silentErrHtml.includes("当前会话还没有可展示的对话记录"), false);
});

test("failed send preserves unsent message in-place across draft typing, session switches, refreshes, and restore/copy/dismiss actions (Scenarios A & B)", async () => {
  const makeDeferred = () => {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return { resolve, promise };
  };
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };

  const toasts = [];
  const toastEl = {
    _text: "",
    classList: makeClassList(),
    get textContent() { return this._text; },
    set textContent(v) {
      this._text = String(v);
      toasts.push(this._text);
    },
  };
  const copiedTexts = [];
  const inpA = { value: "", style: {}, focusCount: 0, focus() { this.focusCount += 1; } };
  const inpB = { value: "", style: {}, focusCount: 0, focus() { this.focusCount += 1; } };
  let activeInput = inpA;

  const api = bootCockpitScriptSandbox(
    { toast: toastEl },
    {
      querySelector: (sel) => (sel === '[data-live-input="primary"]' ? activeInput : null),
      clipboardWriteText: async (txt) => { copiedTexts.push(String(txt)); },
    },
  );

  const metaA = { sessionId: "sess-a", hostId: "codex", title: "甲的会话" };
  const metaB = { sessionId: "sess-b", hostId: "codex", title: "乙的会话" };
  api.state.sessionHosts = [{ hostId: "codex", hostName: "Codex", online: true, connected: true, sessions: [metaA, metaB] }];
  const entryA = api.ensureLiveSessionCacheEntry("codex", metaA.sessionId);
  const entryB = api.ensureLiveSessionCacheEntry("codex", metaB.sessionId);
  api.state.activeView = "live_session";
  api.state.activeLiveSessionKey = entryA.key;

  // Baseline history for A and B
  api.setFetchJson(async (url) => {
    if (url.includes("sessionId=sess-a")) {
      return { ok: true, status: 200, data: { ok: true, runState: "RUN_STATE_IDLE", messages: [{ id: "a0", role: "user", text: "甲的旧历史" }] } };
    }
    return { ok: true, status: 200, data: { ok: true, runState: "RUN_STATE_IDLE", messages: [{ id: "b0", role: "user", text: "乙的旧历史" }] } };
  });
  await api.fetchLiveSessionHistory(entryA.key, { silent: true });
  await api.fetchLiveSessionHistory(entryB.key, { silent: true });

  // =========================================================================
  // Scenario A: Send 1st on A -> type 2nd draft on A -> 1st fails (503) ->
  // switch to B -> switch back to A + refresh after >25s -> 1st still preserved,
  // 2nd draft intact, restore appends safely without overwriting or auto-sending
  // =========================================================================
  const sendA1 = makeDeferred();
  const sentPayloads = [];
  api.setFetchJson(async (url, opts) => {
    if (url.includes("/sessions/send")) {
      sentPayloads.push(JSON.parse(opts.body));
      return sendA1.promise;
    }
    return { ok: true, status: 200, data: { ok: true, runState: "RUN_STATE_IDLE", messages: [{ id: "a0", role: "user", text: "甲的旧历史" }] } };
  });

  const draftKeyA = api.getLiveSessionDraftKey("codex", "sess-a");
  inpA.value = "甲的第一句原话";
  api.recordLocalInputDraft(draftKeyA, inpA.value, { relayMode: "direct" }, { immediate: true, localOnly: true });
  entryA.attachments = [{ id: "att-1", name: "spec.png", path: "C:/demo/spec.png" }];
  api.sendLiveSessionMessage("primary");
  assert.equal(inpA.value, "");
  assert.equal(sentPayloads.length, 1);

  // User immediately types 2nd draft in A while 1st send is still in flight
  inpA.value = "甲的第二句新草稿";
  api.recordLocalInputDraft(draftKeyA, inpA.value, { relayMode: "direct" }, { immediate: true, localOnly: true });

  // 1st send fails with 503 (unknownDelivery = true)
  sendA1.resolve({ ok: false, status: 503, data: { error: "模拟回执失败" } });
  await new Promise((r) => setImmediate(r));

  // Composer must keep 2nd draft intact; 1st send must be converted in-place to failedSend (not optimistic!)
  assert.equal(inpA.value, "甲的第二句新草稿");
  assert.equal(api.getLocalDraftRecord(draftKeyA).text, "甲的第二句新草稿");
  assert.equal(entryA.messages.length, 2);
  const failedA1 = entryA.messages[1];
  assert.equal(failedA1.text, "甲的第一句原话");
  assert.equal(failedA1.optimistic, false);
  assert.equal(failedA1.failedSend, true);
  assert.equal(failedA1.unknownDelivery, true);
  assert.equal(failedA1.failedReason, "模拟回执失败");
  assert.equal(failedA1.failedAttachments.length, 1);
  assert.equal(failedA1.failedAttachments[0].name, "spec.png");

  // Rendered stream keeps .live-bubble-user, removes .is-optimistic, adds .is-failed-send & action buttons
  const streamHtmlA1 = api.buildLiveSessionStreamHtml(entryA, "codex", "primary");
  assert.ok(streamHtmlA1.includes('class="live-bubble-user is-failed-send is-unknown-delivery"'));
  assert.equal(streamHtmlA1.includes("is-optimistic"), false);
  assert.ok(streamHtmlA1.includes("送达待核实 · 原文已保留，核对原会话后再发"));
  assert.ok(streamHtmlA1.includes('data-live-restore-failed="' + failedA1.optId + '"'));
  assert.ok(streamHtmlA1.includes('data-live-copy-failed="' + failedA1.optId + '"'));
  assert.ok(streamHtmlA1.includes('data-live-dismiss-failed="' + failedA1.optId + '"'));

  // Switch to B and back to A, age failed message past 25s TTL, and run auto-refresh -> MUST NOT be purged!
  api.state.activeLiveSessionKey = entryB.key;
  activeInput = inpB;
  api.state.activeLiveSessionKey = entryA.key;
  activeInput = inpA;
  failedA1._createdMs = Date.now() - 120000;
  await api.fetchLiveSessionHistory(entryA.key, { silent: true });
  assert.equal(entryA.messages.length, 2, "failedSend bubble must survive history refresh past 25s TTL");
  assert.equal(entryA.messages[1].failedSend, true);
  assert.equal(entryA.messages[1].text, "甲的第一句原话");
  assert.equal(inpA.value, "甲的第二句新草稿");

  // Copy button copies original text without removing bubble
  assert.equal(api.copyFailedLiveMessage("primary", failedA1.optId, entryA.key), true);
  assert.deepEqual(copiedTexts, ["甲的第一句原话"]);
  assert.equal(entryA.messages.length, 2);

  // Restore button while composer has 2nd draft: safely appends on new line, restores attachment, removes failed bubble, NEVER auto-sends!
  assert.equal(api.restoreFailedLiveMessage("primary", failedA1.optId, entryA.key), true);
  assert.equal(inpA.value, "甲的第二句新草稿\n甲的第一句原话");
  assert.equal(api.getLocalDraftRecord(draftKeyA).text, "甲的第二句新草稿\n甲的第一句原话");
  assert.equal(entryA.attachments.length, 1);
  assert.equal(entryA.messages.length, 1, "restoring failed bubble removes it from feed");
  assert.equal(sentPayloads.length, 1, "restoring failed bubble must never auto-send");

  // =========================================================================
  // Scenario B: Send "只给甲" on A -> switch to B & type "乙草稿" -> A fails ->
  // toast names "甲的会话", never urges blind retry, B draft untouched,
  // switching back to A shows failed bubble ready to restore or auto-dedup on server confirmation
  // =========================================================================
  const sendB1 = makeDeferred();
  api.setFetchJson(async (url, opts) => {
    if (url.includes("/sessions/send")) {
      sentPayloads.push(JSON.parse(opts.body));
      return sendB1.promise;
    }
    return { ok: true, status: 200, data: { ok: true, runState: "RUN_STATE_IDLE", messages: [{ id: "a0", role: "user", text: "甲的旧历史" }] } };
  });

  toasts.length = 0;
  entryA.attachments = [];
  inpA.value = "只给甲";
  api.recordLocalInputDraft(draftKeyA, "只给甲", { relayMode: "direct" }, { immediate: true, localOnly: true });
  api.sendLiveSessionMessage("primary");
  assert.equal(sentPayloads.length, 2);
  const reqIdA2 = sentPayloads[1].requestId;

  // User switches to B and types "乙草稿"
  const draftKeyB = api.getLiveSessionDraftKey("codex", "sess-b");
  api.state.activeLiveSessionKey = entryB.key;
  activeInput = inpB;
  inpB.value = "乙草稿";
  api.recordLocalInputDraft(draftKeyB, "乙草稿", { relayMode: "direct" }, { immediate: true, localOnly: true });

  // A's send fails with timeout / network unknown delivery
  sendB1.resolve({ ok: false, status: 0, timedOut: true, data: null, error: "请求超时，请检查本地服务状态后重试" });
  await new Promise((r) => setImmediate(r));

  // B's composer & draft are completely untouched
  assert.equal(inpB.value, "乙草稿");
  assert.equal(api.getLocalDraftRecord(draftKeyB).text, "乙草稿");
  // Toast explicitly names "甲的会话", emphasizes verification, and NEVER urges retry
  const lastToastB = toasts[toasts.length - 1] || "";
  assert.ok(lastToastB.includes("甲的会话"), `toast must name source session A, got: ${lastToastB}`);
  assert.ok(lastToastB.includes("送达待核实"), `toast must flag unknown delivery, got: ${lastToastB}`);
  assert.ok(lastToastB.includes("不自动重发"), `toast must state no auto-resend, got: ${lastToastB}`);
  assert.equal(lastToastB.includes("请重试"), false, `toast must not urge blind retry, got: ${lastToastB}`);

  // Switch back to A: A's own local draft was cleanly cleared at send time (no ghost duplicate in box),
  // and failed bubble "只给甲" sits cleanly in A's history ready to restore!
  api.state.activeLiveSessionKey = entryA.key;
  activeInput = inpA;
  inpA.value = api.getLocalDraftRecord(draftKeyA).text;
  assert.equal(inpA.value, "");
  assert.equal(entryA.messages.length, 2);
  const failedA2 = entryA.messages[1];
  assert.equal(failedA2.text, "只给甲");
  assert.equal(failedA2.failedSend, true);
  assert.equal(failedA2.optimistic, false);
  assert.equal(failedA2.unknownDelivery, true);

  // If server later confirms same requestId actually arrived, history refresh auto-deduplicates the failed bubble!
  api.setFetchJson(async () => ({
    ok: true,
    status: 200,
    data: {
      ok: true,
      runState: "RUN_STATE_IDLE",
      messages: [
        { id: "a0", role: "user", text: "甲的旧历史" },
        { id: "srv-a2", role: "user", text: "只给甲", requestId: reqIdA2 },
      ],
    },
  }));
  await api.fetchLiveSessionHistory(entryA.key, { silent: true });
  assert.deepEqual(entryA.messages.map((m) => [m.id, Boolean(m.failedSend)]), [["a0", false], ["srv-a2", false]]);

  // =========================================================================
  // Explicit 4xx rejection & empty-composer restore + dismiss interactions
  // =========================================================================
  const send4xx = makeDeferred();
  api.setFetchJson(async () => send4xx.promise);
  inpA.value = "明确400被拒的消息";
  api.sendLiveSessionMessage("primary");
  inpA.value = "新输入的草稿";
  send4xx.resolve({ ok: false, status: 400, data: { error: "参数不合法" } });
  await new Promise((r) => setImmediate(r));

  const rejectedMsg = entryA.messages[entryA.messages.length - 1];
  assert.equal(rejectedMsg.failedSend, true);
  assert.equal(rejectedMsg.unknownDelivery, false);
  const rejectedHtml = api.buildLiveSessionStreamHtml(entryA, "codex", "primary");
  assert.ok(rejectedHtml.includes("未发出 · 原文已保留"));
  assert.ok(rejectedHtml.includes("is-rejected-send"));

  // Dismiss removes failed bubble cleanly without touching composer
  assert.equal(api.dismissFailedLiveMessage("primary", rejectedMsg.optId, entryA.key), true);
  assert.equal(entryA.messages.some((m) => m.optId === rejectedMsg.optId), false);
  assert.equal(inpA.value, "新输入的草稿");

  // Restore into an EMPTY composer fills directly and removes failed bubble without auto-sending
  const sendForEmptyRestore = makeDeferred();
  api.setFetchJson(async () => sendForEmptyRestore.promise);
  inpA.value = "待放回空框的原话";
  api.sendLiveSessionMessage("primary");
  api.state.activeLiveSessionKey = entryB.key;
  activeInput = inpB;
  sendForEmptyRestore.resolve({ ok: false, status: 422, data: { error: "会话只读" } });
  await new Promise((r) => setImmediate(r));

  api.state.activeLiveSessionKey = entryA.key;
  activeInput = inpA;
  inpA.value = "";
  const toEmptyMsg = entryA.messages[entryA.messages.length - 1];
  assert.equal(api.restoreFailedLiveMessage("primary", toEmptyMsg.optId, entryA.key), true);
  assert.equal(inpA.value, "待放回空框的原话");
  assert.equal(entryA.messages.some((m) => m.optId === toEmptyMsg.optId), false);
});

test("workflow gate custom rerun button submits pure owner feedback without AI option prefix and deduplicates nested target file paths", async () => {
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };

  const wsDir = "C:\\projects\\nmr-workspace";
  const collabBox = { innerHTML: "", contains: () => false, querySelector: () => null };
  const toasts = [];
  const toastEl = {
    _text: "",
    classList: makeClassList(),
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); toasts.push(this._text); },
  };
  const customInput = {
    value: "",
    focused: 0,
    focus() { this.focused += 1; },
    getAttribute: (k) => (k === "data-wf-ws" ? wsDir : null),
  };

  const api = bootCockpitScriptSandbox(
    { collabContent: collabBox, toast: toastEl },
    {
      querySelector: (sel) => (sel === '[data-wf-feedback-input="run-gate-custom"]' ? customInput : null),
    },
  );

  // 1) Nested path dedup: shorter suffix `keep.json` or `rounds/r1/review.mnova` is dropped when a deeper path exists,
  //    regardless of ordering, while distinct sibling dirs (`a/keep.json` vs `b/keep.json`) are both kept.
  const runDedup = {
    runId: "run-gate-custom",
    workflowId: "nmr-curation",
    title: "核磁精修闭环",
    workspaceDir: wsDir,
    inCurrentWorkspace: true,
    status: "waiting_human",
    currentRound: 1,
    maxRounds: 4,
    targetFiles: ["keep.json", "jobs/demo-3p35/keep.json", "rounds/r1/review.mnova"],
    rounds: [{ round: 1, summary: "请核对 jobs/demo-3p35/rounds/r1/review.mnova 与 keep.json" }],
    pendingGate: {
      round: 1,
      question: "请查看 jobs/demo-3p35/keep.json 与 keep.json 后决定：",
      options: ["AI预设：满意通过", "AI预设：补标参数继续"],
    },
  };
  assert.deepEqual(api.extractWorkflowReferencedFiles(runDedup), [
    "jobs/demo-3p35/keep.json",
    "jobs/demo-3p35/rounds/r1/review.mnova",
  ]);
  const siblingDedup = api.extractWorkflowReferencedFiles({
    targetFiles: ["dir-a/keep.json", "dir-b/keep.json", "keep.json"],
  });
  assert.deepEqual(siblingDedup, ["dir-a/keep.json", "dir-b/keep.json"]);

  // 2) Gate box renders `.wf-gate-input-row` with adjacent 「按意见退回重跑」 button and only one `keep.json` pill
  api.state.selectedWorkspaceDir = wsDir;
  api.state.activeView = "collab";
  api.state.workflowOverview = {
    definitions: [],
    runs: [runDedup],
    definitionCount: 0,
    runCount: 1,
    activeRunCount: 1,
    waitingHumanCount: 1,
    loaded: true,
    loading: false,
    error: "",
  };
  api.renderCollabStage();
  assert.ok(collabBox.innerHTML.includes('class="wf-gate-input-row"'));
  assert.ok(collabBox.innerHTML.includes('data-wf-gate-custom-submit="run-gate-custom"'));
  assert.ok(collabBox.innerHTML.includes(">按意见重做</button>"));
  assert.ok(collabBox.innerHTML.includes("输入你的修改意见，回车或点右侧按钮直接按意见重做…"));
  assert.equal((collabBox.innerHTML.match(/打开 keep\.json/g) || []).length, 1);

  // 3) Empty custom submit warns & focuses without posting
  const posted = [];
  api.setFetchJson(async (url, opts) => {
    if (url.includes("/workflows/action")) {
      posted.push(JSON.parse(opts.body));
      return { ok: true, status: 200, data: { ok: true } };
    }
    return { ok: true, status: 200, data: { ok: true, runs: [], definitions: [] } };
  });
  await api.submitWorkflowGateCustomFeedback("run-gate-custom", wsDir);
  assert.equal(posted.length, 0);
  assert.equal(customInput.focused, 1);
  assert.ok(toasts[toasts.length - 1].includes("请先在输入框写下你的具体修改意见"));

  // 4) Non-empty custom submit posts strict pure owner text with decision="continue" and ZERO preset option prefix
  customInput.value = "把 3.35 ppm 保留下来，不要把 7.26 氯仿峰算进去";
  await api.submitWorkflowGateCustomFeedback("run-gate-custom", wsDir);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].action, "submit_human_feedback");
  assert.equal(posted[0].args.decision, "continue");
  assert.equal(posted[0].args.feedback, "把 3.35 ppm 保留下来，不要把 7.26 氯仿峰算进去");
  assert.equal(posted[0].args.feedback.includes("AI预设"), false);
});

test("bidirectional live session images: single clean send formatting, room-uploads + .user_uploaded /session-media binary endpoint, and <img> thumbnail rendering", async (t) => {
  const root = makeTempDir("exo-live-img-");
  cleanupLater(t, () => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));

  const exoHome = join(root, "exo-home");
  const ws = join(root, "project-img");
  const geminiRoot = join(root, ".gemini");
  const agSid = randomUUID();
  const dshSid = "dsh-img-01";
  mkdirSync(join(exoHome, "room-uploads"), { recursive: true });
  mkdirSync(ws, { recursive: true });

  const agBrainDir = join(geminiRoot, "antigravity", "brain", agSid);
  const agLogDir = join(agBrainDir, ".system_generated", "logs");
  const agUploadedDir = join(agBrainDir, ".user_uploaded");
  mkdirSync(agLogDir, { recursive: true });
  mkdirSync(agUploadedDir, { recursive: true });

  const roomPngBytes = makeTaggedPng(0x55);
  const nativePngBytes = makeTaggedPng(0x77);
  const roomUploadPath = join(exoHome, "room-uploads", "sha-abcdef0123456789abcdef01.png");
  const nonShaPath = join(exoHome, "room-uploads", "arbitrary.png");
  const nativeUploadPath = join(agUploadedDir, "native_shot.png");
  writeFileSync(roomUploadPath, roomPngBytes);
  writeFileSync(nonShaPath, makeTaggedPng(0x99));
  writeFileSync(nativeUploadPath, nativePngBytes);

  writeFileSync(
    join(agLogDir, "transcript.jsonl"),
    [
      JSON.stringify({
        type: "USER_INPUT",
        source: "USER_EXPLICIT",
        content: `<USER_REQUEST>\n看下外骨骼发来的图\n\n【附件】1. "desktop_plot.png" → ${roomUploadPath}\n</USER_REQUEST>`,
      }),
      JSON.stringify({
        type: "USER_INPUT",
        source: "USER_EXPLICIT",
        media: [{ mime_type: "image/png", uri: nativeUploadPath }],
        content: `<USER_REQUEST>\n这是反重力原生贴图\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe user has uploaded 1 image(s):\n- ${nativeUploadPath}\n</ADDITIONAL_METADATA>`,
      }),
    ].join("\n") + "\n",
    "utf8",
  );

  // Mock DSH host to capture exact /sessions/send payload sent by server.mjs
  const capturedSent = [];
  const dshServer = createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/host/sessions" && req.method === "GET") {
      res.end(JSON.stringify({ ok: true, sessions: [{ id: dshSid, title: "图传测试会话", workspaceDir: ws, runState: "RUN_STATE_IDLE" }] }));
      return;
    }
    if (req.url === "/host/sessions/send" && req.method === "POST") {
      let raw = "";
      req.setEncoding("utf8");
      for await (const c of req) raw += c;
      const p = JSON.parse(raw || "{}");
      capturedSent.push(p);
      res.end(JSON.stringify({ ok: true, sessionId: p.sessionId || dshSid, deliveryId: p.deliveryId }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false }));
  });
  await new Promise((r) => dshServer.listen(0, "127.0.0.1", r));
  cleanupLater(t, async () => {
    dshServer.closeAllConnections();
    await new Promise((r) => dshServer.close(r));
  });
  const dshOrigin = `http://127.0.0.1:${dshServer.address().port}`;

  const daemon = await startExoskeletonDaemon({
    homeDir: exoHome,
    workspaceDir: ws,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
    agGeminiRoot: geminiRoot,
  });
  cleanupLater(t, () => daemon.close());

  await fetch(`${daemon.apiBase}/shell/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      hostId: "dsh",
      hostName: "DSH",
      provides: [
        { id: "session.list", mode: "rpc", endpoint: `${dshOrigin}/host/sessions` },
        { id: "session.sendMessage", mode: "rpc", endpoint: `${dshOrigin}/host/sessions/send` },
      ],
    }),
  });

  // 1) Frontend sendLiveSessionMessage sends clean text + structured attachments WITHOUT pre-appending [附件]/预览 URL
  const inp = { value: "请看这张谱图", style: {} };
  const api = bootCockpitScriptSandbox({}, {
    querySelector: (sel) => (sel === '[data-live-input="primary"]' ? inp : null),
  });
  api.state.sessionHosts = [{ hostId: "dsh", hostName: "DSH", online: true, connected: true, sessions: [{ sessionId: dshSid, title: "图传测试会话", workspaceDir: ws }] }];
  const entry = api.ensureLiveSessionCacheEntry("dsh", dshSid);
  api.state.activeLiveSessionKey = entry.key;
  entry.attachments = [{
    id: "u1",
    name: "desktop_plot.png",
    kind: "image",
    mime: "image/png",
    size: roomPngBytes.length,
    path: roomUploadPath,
    url: "/api/exoskeleton/project-room/upload/sha-abcdef0123456789abcdef01.png",
  }];
  const frontendBodies = [];
  api.setFetchJson(async (url, opts) => {
    if (url.includes("/sessions/send")) {
      frontendBodies.push(JSON.parse(opts.body));
      return { ok: true, status: 200, data: { ok: true, sessionId: dshSid } };
    }
    return { ok: true, status: 200, data: { ok: true, messages: [] } };
  });
  api.sendLiveSessionMessage("primary");
  await new Promise((r) => setImmediate(r));

  assert.equal(frontendBodies.length, 1);
  assert.equal(frontendBodies[0].message, "请看这张谱图");
  assert.equal(frontendBodies[0].text, "请看这张谱图");
  assert.equal(frontendBodies[0].message.includes("[附件]"), false);
  assert.equal(frontendBodies[0].message.includes("/api/exoskeleton/"), false);
  assert.equal(frontendBodies[0].attachments.length, 1);
  // Optimistic bubble preserves thumbnail attachment for immediate visual feedback
  assert.equal(entry.messages[0].attachments.length, 1);

  // 2) Server POST /api/workbench-v2/sessions/send appends single clean 【附件】 line once (no /api/... preview, no duplicate if already present)
  const send1 = await fetch(`${daemon.apiBase}/sessions/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      hostId: "dsh",
      sessionId: dshSid,
      workspaceDir: ws,
      message: "请看这张谱图",
      attachments: [{ name: "desktop_plot.png", path: roomUploadPath, url: "/api/exoskeleton/project-room/upload/sha-abcdef0123456789abcdef01.png" }],
    }),
  });
  assert.equal(send1.status, 200);
  assert.equal(capturedSent[0].message, `请看这张谱图\n\n【附件】1. "desktop_plot.png" → ${roomUploadPath}`);
  assert.equal(capturedSent[0].message.includes("/api/"), false);
  assert.equal(capturedSent[0].message.includes("【附件清单】"), false);

  // Image-only send (empty message) uses fallback prompt + single clean 【附件】 line
  const send2 = await fetch(`${daemon.apiBase}/sessions/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      hostId: "dsh",
      sessionId: dshSid,
      workspaceDir: ws,
      message: "",
      attachments: [{ name: "desktop_plot.png", path: roomUploadPath }],
    }),
  });
  assert.equal(send2.status, 200);
  assert.equal(capturedSent[1].message, `请查看这次附上的文件\n\n【附件】1. "desktop_plot.png" → ${roomUploadPath}`);

  // If caller already included the path in message, server must NOT duplicate it
  const send3 = await fetch(`${daemon.apiBase}/sessions/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      hostId: "dsh",
      sessionId: dshSid,
      workspaceDir: ws,
      message: `已附路径 ${roomUploadPath}`,
      attachments: [{ name: "desktop_plot.png", path: roomUploadPath }],
    }),
  });
  assert.equal(send3.status, 200);
  assert.equal(capturedSent[2].message, `已附路径 ${roomUploadPath}`);

  // 3) History extracts BOTH room-uploads/sha-* AND native .user_uploaded as mediaToken attachments,
  //    and GET /api/workbench-v2/session-media returns exact binary PNG bytes with security headers
  const histRes = await fetch(
    `${daemon.apiBase}/sessions/history?hostId=antigravity&sessionId=${encodeURIComponent(agSid)}&workspaceDir=${encodeURIComponent(ws)}&limit=40`,
  );
  assert.equal(histRes.status, 200);
  const histJson = await histRes.json();
  assert.equal(histJson.ok, true);
  assert.equal(histJson.messages.length, 2);
  assert.equal(histJson.messages[0].text, "看下外骨骼发来的图");
  assert.equal(histJson.messages[1].text, "这是反重力原生贴图");
  const tokRoom = histJson.messages[0].attachments?.[0]?.mediaToken;
  const tokNative = histJson.messages[1].attachments?.[0]?.mediaToken;
  assert.match(tokRoom || "", /^sm_[0-9a-f]{32}$/);
  assert.match(tokNative || "", /^sm_[0-9a-f]{32}$/);

  const mediaRes1 = await fetch(`${daemon.apiBase}/session-media?mediaToken=${encodeURIComponent(tokRoom)}`);
  assert.equal(mediaRes1.status, 200);
  assert.equal(mediaRes1.headers.get("content-type"), "image/png");
  assert.equal(mediaRes1.headers.get("x-content-type-options"), "nosniff");
  assert.equal(mediaRes1.headers.get("cache-control"), "private, max-age=300");
  assert.equal(Buffer.from(await mediaRes1.arrayBuffer()).equals(roomPngBytes), true);

  const mediaRes2 = await fetch(`${daemon.apiBase}/session-media?mediaToken=${encodeURIComponent(tokNative)}`);
  assert.equal(mediaRes2.status, 200);
  assert.equal(mediaRes2.headers.get("content-type"), "image/png");
  assert.equal(Buffer.from(await mediaRes2.arrayBuffer()).equals(nativePngBytes), true);

  // Invalid / missing token & non-GET method are rejected cleanly
  assert.equal((await fetch(`${daemon.apiBase}/session-media`)).status, 400);
  assert.equal((await fetch(`${daemon.apiBase}/session-media?mediaToken=invalid`)).status, 400);
  assert.equal((await fetch(`${daemon.apiBase}/session-media?mediaToken=sm_${"0".repeat(32)}`)).status, 404);
  assert.equal((await fetch(`${daemon.apiBase}/session-media?mediaToken=${encodeURIComponent(tokRoom)}`, { method: "POST" })).status, 405);

  // 4) Frontend buildLiveMessageItemHtml renders real <img> thumbnails for mediaToken (AG native / mobile / room-uploads) AND direct upload URLs
  const htmlRoomMedia = api.buildLiveMessageItemHtml(histJson.messages[0], "antigravity", "antigravity::" + agSid, "primary");
  const htmlNativeMedia = api.buildLiveMessageItemHtml(histJson.messages[1], "antigravity", "antigravity::" + agSid, "primary");
  const htmlDirectUpload = api.buildLiveMessageItemHtml({
    role: "user",
    text: "刚上传的图片",
    attachments: [{ name: "direct.png", kind: "image", url: "/api/exoskeleton/project-room/upload/sha-abcdef0123456789abcdef01.png" }],
  }, "antigravity", "antigravity::" + agSid, "primary");

  assert.ok(htmlRoomMedia.includes('<img class="md-inline-img" src="/api/workbench-v2/session-media?mediaToken=' + tokRoom + '"'));
  assert.ok(htmlRoomMedia.includes('data-preview-att-key="'));
  assert.equal(htmlRoomMedia.includes("att-ext-badge"), false);

  assert.ok(htmlNativeMedia.includes('<img class="md-inline-img" src="/api/workbench-v2/session-media?mediaToken=' + tokNative + '"'));
  assert.ok(htmlNativeMedia.includes('data-preview-att-key="'));
  assert.equal(htmlNativeMedia.includes("att-ext-badge"), false);

  assert.ok(htmlDirectUpload.includes('<img class="md-inline-img" src="/api/exoskeleton/project-room/upload/sha-abcdef0123456789abcdef01.png"'));
});

test("live-sess-feed CSS omits smooth scroll-behavior so switching sessions lands at bottom instantly", async () => {
  const { renderCockpitStyles } = await import("./cockpit-styles.mjs");
  const css = renderCockpitStyles();
  const match = css.match(/\.live-sess-feed\s*\{[^}]*\}/);
  assert.ok(match, "expected .live-sess-feed rule in cockpit styles");
  assert.equal(/scroll-behavior\s*:\s*smooth/i.test(match[0]), false, "smooth scroll turns session-switch bottom snap into a visible top-to-bottom slide");
  assert.match(match[0], /overflow-anchor\s*:\s*none/i);
});

test("workflow gate versionChanged renders plain-language confirm bar and retries with confirmVersionChange", async () => {
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };

  const wsDir = "E:\\nmr";
  const collabBox = { innerHTML: "", contains: () => false, querySelector: () => null };
  const toasts = [];
  const toastEl = {
    _text: "",
    classList: makeClassList(),
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); toasts.push(this._text); },
  };
  const api = bootCockpitScriptSandbox({ collabContent: collabBox, toast: toastEl });
  const posted = [];
  let callIdx = 0;
  api.setFetchJson(async (url, opts) => {
    if (String(url).includes("/workflows/action")) {
      const body = JSON.parse(String(opts?.body || "{}"));
      posted.push(body);
      callIdx += 1;
      if (callIdx === 1) {
        return {
          ok: false,
          status: 400,
          data: {
            ok: false,
            versionChanged: true,
            reason: "artifact_version_changed",
            error: "目标文件已更新为新版本，旧选择不会静默迁到新版；请确认新版内容后显式传 confirmVersionChange: true。",
          },
        };
      }
      return { ok: true, status: 200, data: { ok: true, status: "running" } };
    }
    return { ok: true, status: 200, data: { ok: true, runs: [], definitions: [] } };
  });

  api.state.selectedWorkspaceDir = wsDir;
  api.state.activeView = "collab";
  api.state.workflowFeedbackDrafts = { "run-ver": "请按最新保留峰清单重跑" };
  api.state.workflowOverview = {
    definitions: [],
    runs: [{
      runId: "run-ver",
      workflowId: "nmr-curation-loop",
      workspaceDir: wsDir,
      inCurrentWorkspace: true,
      status: "waiting_human",
      currentRound: 1,
      maxRounds: 6,
      pendingGate: { round: 1, question: "请拍板", options: ["审核通过"] },
    }],
    definitionCount: 0,
    runCount: 1,
    activeRunCount: 1,
    waitingHumanCount: 1,
    loaded: true,
    loading: false,
    error: "",
  };

  await api.submitWorkflowGateCustomFeedback("run-ver", wsDir);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].args.confirmVersionChange, undefined);
  assert.equal(api.state.workflowGateConfirm?.["run-ver"]?.kind, "versionChanged");
  assert.equal(toasts.some((m) => m.includes("confirmVersionChange")), false, "never leak raw parameter name to human toast");
  assert.ok(collabBox.innerHTML.includes('data-wf-gate-confirm-submit="run-ver"'));
  assert.ok(collabBox.innerHTML.includes("确认新版并继续提交"));

  await api.submitWorkflowGateDecision("run-ver", wsDir, "continue", "", {
    confirmVersionChange: true,
    feedbackOverride: api.state.workflowGateConfirm["run-ver"].feedback,
  });
  assert.equal(posted.length, 2);
  assert.equal(posted[1].args.confirmVersionChange, true);
  assert.equal(posted[1].args.feedback, "请按最新保留峰清单重跑");
  assert.equal(api.state.workflowGateConfirm?.["run-ver"], undefined);
});

test("humanizeUiError blocks raw code parameters & AI instructions across all 3 human web surfaces", async () => {
  const { humanizeUiError } = await import("./ui-error-humanizer.mjs");
  const { renderCockpitScript } = await import("./cockpit-script.mjs");
  const { renderProjectRoom } = await import("./project-room-page.mjs");
  const { renderTeamSwarmPage } = await import("./team-swarm-page.mjs");

  const hostileSamples = [
    "目标文件已更新为新版本，旧选择不会静默迁到新版；请确认新版内容后显式传 confirmVersionChange: true。",
    "该轮拍板已于 2026-12-30T08:00:00Z 生效（原决定：continue）。如需更改决定，请显式传 override: true。",
    "从观摩模式升档到自动执行模式需要人工显式确认（confirmed: true）。",
    "同一工作流正在处理中，请先查询 status，勿重复执行。",
    "Method POST not allowed",
    "Invalid JSON body",
    "ENOENT: no such file or directory, open workspaceDir",
    "缺少必填参数 sessionId 与 idempotencyKey",
    "TypeError: Cannot read properties of undefined (reading 'foo')",
  ];
  const forbiddenTokens = /(?:confirmVersionChange|override\s*:\s*true|confirmed\s*:\s*true|Method\s+[A-Z]+\s+not\s+allowed|Invalid JSON|ENOENT|workspaceDir|sessionId|idempotencyKey|TypeError:|查询\s*status)/i;
  for (const sample of hostileSamples) {
    const out = humanizeUiError(sample);
    assert.ok(out.length > 0, `expected non-empty output for: ${sample}`);
    assert.equal(forbiddenTokens.test(out), false, `leaked technical token in human UI notice: "${out}" (from "${sample}")`);
  }

  // Normal plain Chinese notices must pass through untouched
  assert.equal(humanizeUiError("已复制代码"), "已复制代码");
  assert.equal(humanizeUiError("请先在输入框写下你的具体修改意见"), "请先在输入框写下你的具体修改意见");

  // All 3 major human web surfaces must wire humanizeUiError
  assert.ok(renderCockpitScript({}).includes("function humanizeUiError("));
  assert.ok(renderProjectRoom().includes("function humanizeUiError("));
  assert.ok(renderTeamSwarmPage({}).includes("function humanizeUiError("));
});

// ============================================================================
// 9. Open API Observer Desktop Sidebar, Settings Cards, Open-API Card & Room Entry
// ============================================================================

test("desktop sidebar recognizes api-observer host, renders avatar & opens live session identically to Codex/Antigravity", async () => {
  const { runInNewContext } = await import("node:vm");
  const { renderCockpitStyles } = await import("./cockpit-styles.mjs");
  const stylesCss = renderCockpitStyles();
  assert.ok(stylesCss.includes(".exo-avatar.role-api-observer"));
  assert.ok(stylesCss.includes(".pill-chip.api-observer"));
  assert.ok(stylesCss.includes(".space-live-tab-dot.role-api-observer"));

  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };

  const sidebarBox = { innerHTML: "" };
  const liveStageEl = {
    _html: "",
    attrs: {},
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v); },
    getAttribute(k) { return this.attrs[k] || ""; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    querySelector: () => null,
  };
  const spaceTabsBar = { innerHTML: "" };
  const primaryLiveInput = { value: "请帮我核查路由鉴权边界", style: {}, focus() {} };

  const rawScript = renderCockpitScript({ apiPrefix: "/api/workbench-v2" });
  const needle = "\n  boot();\n})();";
  const patched = rawScript.slice(0, -needle.length) + `
  return {
    state: state,
    resolveRoleTheme: resolveRoleTheme,
    friendlyHostName: friendlyHostName,
    getUnifiedHostsList: getUnifiedHostsList,
    renderSidebarSessions: renderSidebarSessions,
    openLiveSession: openLiveSession,
    sendLiveSessionMessage: sendLiveSessionMessage,
    setFetchJson: function (fn) { fetchJson = fn; }
  };
})();`;

  const elMap = new Map([
    ["sidebarSessionsBox", sidebarBox],
    ["liveSessionStage", liveStageEl],
    ["spaceTabsBar", spaceTabsBar],
  ]);
  const storage = new Map();
  const sandbox = {
    window: {
      innerWidth: 1280,
      location: { origin: "http://127.0.0.1:18956", href: "http://127.0.0.1:18956/" },
      localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(k, String(v)),
        removeItem: (k) => storage.delete(k),
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      requestAnimationFrame: (fn) => fn(),
    },
    document: {
      hidden: false,
      activeElement: null,
      documentElement: { getAttribute: () => "light", setAttribute: () => {}, style: { setProperty: () => {} } },
      body: { classList: makeClassList() },
      getElementById: (id) => elMap.get(id) || null,
      querySelector: (sel) => (sel === '[data-live-input="primary"]' ? primaryLiveInput : null),
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    navigator: { userAgent: "test" },
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Promise,
    Error,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
  };
  const api = runInNewContext(patched, sandbox, { timeout: 2000 });

  assert.deepEqual({ ...api.resolveRoleTheme("api-observer", "host") }, {
    cls: "role-api-observer",
    chip: "api-observer",
    abbr: "观",
    isOrgan: false,
  });
  assert.equal(api.friendlyHostName("api-observer", "api-observer"), "API 观察员");

  api.state.sessionHosts = [
    {
      hostId: "api-observer",
      hostName: "API 观察员",
      connected: true,
      online: true,
      sessions: [
        {
          sessionId: "obs-sess-1",
          title: "独立代码评审观察员",
          workspaceDir: "C:\\work\\my-project",
          runState: "RUN_STATE_RUNNING",
          statusText: "正在检查鉴权代码",
        },
      ],
    },
  ];
  api.renderSidebarSessions();
  assert.ok(sidebarBox.innerHTML.includes("API 观察员"));
  assert.ok(sidebarBox.innerHTML.includes("role-api-observer"));
  assert.ok(sidebarBox.innerHTML.includes(">观</span>"));
  assert.ok(sidebarBox.innerHTML.includes('data-open-session-peek="api-observer"'));
  assert.ok(sidebarBox.innerHTML.includes('data-session-id="obs-sess-1"'));
  assert.ok(sidebarBox.innerHTML.includes("is-busy"));

  const calls = [];
  api.setFetchJson(async (url, opts) => {
    calls.push({ url, method: opts?.method || "GET", body: opts?.body ? JSON.parse(opts.body) : null });
    if (String(url).includes("/sessions/history")) {
      return {
        ok: true,
        status: 200,
        data: {
          ok: true,
          runState: "RUN_STATE_IDLE",
          messages: [{ id: "m1", role: "assistant", text: "已读取目标代码，随时可以提问。" }],
        },
      };
    }
    if (String(url).includes("/sessions/send")) {
      return { ok: true, status: 200, data: { ok: true, sessionId: "obs-sess-1" } };
    }
    return { ok: true, status: 200, data: { ok: true } };
  });

  api.openLiveSession("api-observer", "obs-sess-1", { title: "独立代码评审观察员" });
  assert.equal(api.state.activeView, "live_session");
  assert.equal(api.state.activeLiveSessionKey, "api-observer::obs-sess-1");
  assert.ok(liveStageEl.innerHTML.includes("API 观察员"));
  assert.ok(liveStageEl.innerHTML.includes("role-api-observer"));
  assert.ok(calls.some((c) => c.url.includes("/sessions/history") && c.url.includes("hostId=api-observer")));

  api.sendLiveSessionMessage("primary");
  await new Promise((r) => setImmediate(r));
  const sendCall = calls.find((c) => c.url.includes("/sessions/send"));
  assert.ok(sendCall);
  assert.equal(sendCall.body.hostId, "api-observer");
  assert.equal(sendCall.body.sessionId, "obs-sess-1");
  assert.equal(sendCall.body.text, "请帮我核查路由鉴权边界");
});

test("settings page renders API Observer & Open-API cards, follows exact HTTP contract, hides raw keys and forbids raw code tokens", async () => {
  const { runInNewContext } = await import("node:vm");
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };

  const settingsModal = { classList: makeClassList(), querySelector: () => null };
  const settingsPolicyBox = { innerHTML: "" };
  const settingsApiObserverBox = { innerHTML: "" };
  const settingsOpenApiBox = { innerHTML: "" };
  const toasts = [];
  const toastEl = {
    _text: "",
    classList: makeClassList(),
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); toasts.push(this._text); },
  };
  const inputs = {
    apiObsNameInput: { value: "GPT 独立审校员", focus() {} },
    apiObsKeyInput: { value: "sk-secret-super-sensitive-99887766", focus() {} },
    apiObsBaseUrlInput: { value: "https://api.openai.com/v1" },
    apiObsModelInput: { value: "gpt-5.4-mini" },
    apiObsSandboxSelect: { value: "read-only" },
    apiObsRolePromptInput: { value: "先读真实代码再提出独立反驳意见" },
  };

  const rawScript = renderCockpitScript({ apiPrefix: "/api/workbench-v2" });
  const needle = "\n  boot();\n})();";
  const patched = rawScript.slice(0, -needle.length) + `
  return {
    state: state,
    openModal: openModal,
    renderSettingsPolicyBox: renderSettingsPolicyBox,
    renderSettingsApiObserverSection: renderSettingsApiObserverSection,
    fetchApiObservers: fetchApiObservers,
    saveApiObserverProfile: saveApiObserverProfile,
    testApiObserverConnection: testApiObserverConnection,
    launchApiObserverFromSettings: launchApiObserverFromSettings,
    stopApiObserverSession: stopApiObserverSession,
    deleteApiObserverProfile: deleteApiObserverProfile,
    setFetchJson: function (fn) { fetchJson = fn; }
  };
})();`;

  const elMap = new Map([
    ["settingsModal", settingsModal],
    ["settingsPolicyBox", settingsPolicyBox],
    ["settingsApiObserverBox", settingsApiObserverBox],
    ["settingsOpenApiBox", settingsOpenApiBox],
    ["toast", toastEl],
    ...Object.entries(inputs),
  ]);
  const storage = new Map();
  const sandbox = {
    window: {
      innerWidth: 1280,
      location: { origin: "http://127.0.0.1:18956", href: "http://127.0.0.1:18956/" },
      localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(k, String(v)),
        removeItem: (k) => storage.delete(k),
      },
      confirm: () => true,
      addEventListener: () => {},
      removeEventListener: () => {},
      requestAnimationFrame: (fn) => fn(),
    },
    document: {
      hidden: false,
      activeElement: null,
      documentElement: { getAttribute: () => "light", setAttribute: () => {}, style: { setProperty: () => {} } },
      body: { classList: makeClassList() },
      getElementById: (id) => elMap.get(id) || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    navigator: { userAgent: "test" },
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Promise,
    Error,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
  };
  const api = runInNewContext(patched, sandbox, { timeout: 2000 });
  api.state.selectedWorkspaceDir = "C:\\work\\demo-repo";
  api.state.policies = { resourceBounds: { noExtraCost: true }, scheduleRules: [], quietWindow: { enabled: false } };

  const requests = [];
  let savedProfiles = [
    {
      id: "prof-1",
      name: "GPT 观察员",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5.4-mini",
      wireApi: "responses",
      sandbox: "read-only",
      rolePrompt: "先查源码再点评",
      hasApiKey: true,
      apiKeyHint: "sk-••••7766",
      updatedAt: "2026-12-30T08:00:00.000Z",
    },
  ];
  let activeSessions = [
    {
      id: "obs-1",
      sessionId: "obs-1",
      hostId: "api-observer",
      profileId: "prof-1",
      profileName: "GPT 观察员",
      title: "GPT 观察员 · demo-repo",
      model: "gpt-5.4-mini",
      sandbox: "read-only",
      workspaceDir: "C:\\work\\demo-repo",
      roomId: "C:\\work\\demo-repo",
      participantId: "p-obs-1",
      runState: "RUN_STATE_IDLE",
      statusText: "待命中",
      lastMessagePreview: "",
      messageCount: 2,
      updatedAt: "2026-12-30T08:01:00.000Z",
    },
  ];

  api.setFetchJson(async (url, opts) => {
    const body = opts?.body ? JSON.parse(opts.body) : null;
    requests.push({ url, method: opts?.method || "GET", body });
    if (url === "/api/workbench-v2/api-observers") {
      return {
        ok: true,
        status: 200,
        data: {
          ok: true,
          hostId: "api-observer",
          codexAvailable: true,
          codexBinary: "codex",
          profiles: savedProfiles,
          sessions: activeSessions,
        },
      };
    }
    if (url === "/api/workbench-v2/api-observers/profiles") {
      const created = {
        id: "prof-2",
        name: body.name,
        baseUrl: body.baseUrl,
        model: body.model,
        sandbox: body.sandbox,
        hasApiKey: true,
        apiKeyHint: "sk-••••7766",
      };
      savedProfiles = [...savedProfiles, created];
      return { ok: true, status: 200, data: { ok: true, profile: created } };
    }
    if (url === "/api/workbench-v2/api-observers/profiles/test") {
      return {
        ok: true,
        status: 200,
        data: {
          ok: true,
          status: 200,
          latencyMs: 148,
          models: ["gpt-5.4-mini", "gpt-5.4", "o4-mini"],
          modelFound: true,
          message: "连接测试通过",
        },
      };
    }
    if (url === "/api/workbench-v2/api-observers/launch") {
      return {
        ok: true,
        status: 200,
        data: { ok: true, session: activeSessions[0], participantId: "p-obs-1", joinedRoom: true },
      };
    }
    if (url === "/api/workbench-v2/api-observers/stop") {
      activeSessions = [];
      return { ok: true, status: 200, data: { ok: true, sessionId: body.sessionId } };
    }
    if (url === "/api/workbench-v2/api-observers/profiles/delete") {
      savedProfiles = savedProfiles.filter((p) => p.id !== body.id);
      return { ok: true, status: 200, data: { ok: true, deletedId: body.id } };
    }
    return { ok: true, status: 200, data: { ok: true } };
  });

  // 1. Opening settings modal triggers GET /api/workbench-v2/api-observers and renders both cards
  api.openModal("settingsModal");
  await new Promise((r) => setImmediate(r));
  assert.ok(requests.some((r) => r.url === "/api/workbench-v2/api-observers" && r.method === "GET"));

  const combinedSettingsHtml = settingsPolicyBox.innerHTML + settingsApiObserverBox.innerHTML + settingsOpenApiBox.innerHTML;
  assert.ok(combinedSettingsHtml.includes("API 观察员（用独立 API 额度进群看代码）"));
  assert.ok(combinedSettingsHtml.includes("本机 Codex 已就绪"));
  assert.ok(combinedSettingsHtml.includes("sk-••••7766"));
  assert.ok(combinedSettingsHtml.includes("只读看代码"));
  assert.ok(combinedSettingsHtml.includes("一键启动并入群"));
  assert.ok(combinedSettingsHtml.includes("开放接口与可组合零件"));
  assert.ok(combinedSettingsHtml.includes("http://127.0.0.1:18956/api/exoskeleton/open-api"));
  assert.ok(combinedSettingsHtml.includes("scripts/exo-api-observer.mjs"));
  assert.ok(combinedSettingsHtml.includes("复制清单地址"));
  assert.ok(combinedSettingsHtml.includes("打开 JSON 清单"));
  assert.ok(combinedSettingsHtml.includes("复制命令行示例"));
  assert.ok(combinedSettingsHtml.includes("运行中的观察员（1）"));

  // 2. Test connection, save profile, launch, stop, delete all hit exact contract endpoints
  api.state.apiObservers.formOpen = true;
  await api.testApiObserverConnection("");
  const testReq = requests.find((r) => r.url === "/api/workbench-v2/api-observers/profiles/test");
  assert.ok(testReq);
  assert.equal(testReq.body.apiKey, "sk-secret-super-sensitive-99887766");
  assert.equal(testReq.body.model, "gpt-5.4-mini");
  assert.ok(settingsApiObserverBox.innerHTML.includes('<option value="o4-mini"></option>'));

  await api.saveApiObserverProfile();
  const saveReq = requests.find((r) => r.url === "/api/workbench-v2/api-observers/profiles");
  assert.ok(saveReq);
  assert.equal(saveReq.body.name, "GPT 独立审校员");
  assert.equal(saveReq.body.apiKey, "sk-secret-super-sensitive-99887766");
  assert.equal(saveReq.body.sandbox, "read-only");
  assert.equal(api.state.apiObservers.draft.apiKey, "", "plaintext API key must be wiped after save");

  await api.launchApiObserverFromSettings("prof-1");
  const launchReq = requests.find((r) => r.url === "/api/workbench-v2/api-observers/launch");
  assert.deepEqual(launchReq.body, {
    profileId: "prof-1",
    workspaceDir: "C:\\work\\demo-repo",
    roomId: "C:\\work\\demo-repo",
  });

  await api.stopApiObserverSession("obs-1", false);
  const stopReq = requests.find((r) => r.url === "/api/workbench-v2/api-observers/stop");
  assert.deepEqual(stopReq.body, { sessionId: "obs-1", remove: false });

  await api.deleteApiObserverProfile("prof-1");
  const delReq = requests.find((r) => r.url === "/api/workbench-v2/api-observers/profiles/delete");
  assert.deepEqual(delReq.body, { id: "prof-1" });

  // 3. Zero plaintext API key leakage & zero raw technical variable names in visible text/toasts
  const visibleText = (settingsApiObserverBox.innerHTML + settingsOpenApiBox.innerHTML)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  assert.equal(visibleText.includes("sk-secret-super-sensitive-99887766"), false, "must never echo plaintext API key in DOM");
  assert.equal(toasts.some((m) => m.includes("sk-secret-super-sensitive-99887766")), false, "must never echo plaintext API key in toast");
  const forbiddenVars = /\b(?:CODEX_HOME|app-server|wire_api|workspaceDir|sessionId|profileId)\b/;
  assert.equal(forbiddenVars.test(visibleText), false, `leaked raw variable name in settings copy: ${visibleText}`);
  assert.equal(toasts.some((m) => forbiddenVars.test(m)), false, `leaked raw variable name in toast: ${toasts.join(" | ")}`);
});

test("renderProjectRoom includes api-observer host identity, styling and one-click invite dialog", async () => {
  const { renderProjectRoom } = await import("./project-room-page.mjs");
  const html = renderProjectRoom();
  assert.ok(html.includes('const HOST_ORDER = ["antigravity", "codex", "api-observer", "dsh", "mobile"]'));
  assert.match(html, /"api-observer": \{ label: "API (?:观察员|助手)", short: "API(?:观察员|助手)", abbr: "[观助]", cls: "host-api" \}/);
  assert.ok(html.includes(".m-avatar.host-api"));
  assert.ok(html.includes(".avatar-btn.host-api"));
  assert.ok(html.includes(".host-pill.host-api"));
  assert.ok(html.includes('id="inviteApiObserverBtn"'));
  assert.match(html, /\+ API (?:观察员|助手)/);
  assert.ok(html.includes('id="apiObserverDialog"'));
  assert.match(html, /(?:拉入 API 观察员|添加 API 助手)/);
  assert.ok(html.includes("/api/workbench-v2/api-observers"));
  assert.ok(html.includes("/api/workbench-v2/api-observers/profiles"));
  assert.ok(html.includes("/api/workbench-v2/api-observers/launch"));
  assert.match(html, /API (?:观察员|助手)已入群，直接 @ 它即可看代码并回复/);

  // Check static visible copy inside apiObserverDialog contains zero forbidden raw variable names
  const dlgMatch = html.match(/<dialog id="apiObserverDialog"[\s\S]*?<\/dialog>/);
  assert.ok(dlgMatch, "apiObserverDialog markup must exist");
  const dlgText = dlgMatch[0].replace(/<[^>]+>/g, " ");
  assert.equal(/\b(?:CODEX_HOME|app-server|wire_api|workspaceDir|sessionId|profileId)\b/.test(dlgText), false);
});

// ============================================================================
// 10. Desktop Workflow Branching UI & Human-Friendly Wakeup Feedback
// ============================================================================

test("branched workflow templates render plain-Chinese origin, diff chips, step highlights and zero raw English diff keys", async () => {
  const { renderCockpitStyles } = await import("./cockpit-styles.mjs");
  const css = renderCockpitStyles();
  assert.ok(css.includes(".wf-def-head-actions"));
  assert.ok(css.includes(".wf-branch-pill"));
  assert.ok(css.includes(".wf-branch-diff-bar"));
  assert.ok(css.includes(".wf-def-step-pill.is-branched"));
  assert.ok(css.includes(".wf-branch-form"));
  assert.ok(css.includes(".wf-branch-step-row"));
  assert.ok(css.includes(".wf-wakeup-note"));

  const wsDir = "C:\\work\\chemsmith";
  const collabBox = { innerHTML: "", contains: () => false, querySelector: () => null };
  const api = bootCockpitScriptSandbox({ collabContent: collabBox });
  api.state.selectedWorkspaceDir = wsDir;
  api.state.activeView = "collab";
  api.state.workflowOverview = {
    definitions: [
      {
        id: "base-qa-loop",
        title: "通用工程验收闭环",
        domain: "工程交付",
        maxRounds: 5,
        description: "先规划后执行并做人工验收",
        steps: [
          { id: "step-1", title: "生成方案与改动" },
          { id: "step-2", title: "自测与截图核验" },
          { id: "step-gate", title: "人工终审拍板", kind: "human_gate" },
        ],
      },
      {
        id: "chemsmith-qa-branch",
        title: "ChemSmith 重构验收流",
        extends: "base-qa-loop",
        baseTitle: "通用工程验收闭环",
        branchNotes: "补强化学结构构象核验，并收紧收敛阈值",
        branchDiff: {
          overriddenStepIds: ["step-2"],
          insertedStepIds: ["step-chem"],
          removedStepIds: ["step-legacy"],
          changedTargetFiles: true,
          changedStopRule: true,
        },
        domain: "化学绘图",
        maxRounds: 4,
        description: "面向 ChemSmith 的特化验收分支",
        steps: [
          { id: "step-1", title: "生成方案与改动" },
          { id: "step-2", title: "ChemSmith 真图回归核验" },
          { id: "step-chem", title: "立体化学与键角复核" },
          { id: "step-gate", title: "人工终审拍板", kind: "human_gate" },
        ],
      },
      {
        id: "fallback-title-branch",
        title: "仅传 extends 回查父标题分支",
        extends: "base-qa-loop",
        branchDiff: { overriddenStepIds: ["step-1"], changedStopRule: true },
        steps: [
          { id: "step-1", title: "改写后的首步" },
        ],
      },
    ],
    runs: [],
    definitionCount: 3,
    runCount: 0,
    activeRunCount: 0,
    waitingHumanCount: 0,
    loaded: true,
    loading: false,
    error: "",
  };

  api.renderCollabStage();
  const html = collabBox.innerHTML;

  // Parent origin badge, plain-Chinese diff summary & branch notes
  assert.ok(html.includes('class="pill-chip wf-branch-pill">派生自：通用工程验收闭环</span>'));
  assert.ok(html.includes("wf-branch-diff-bar"));
  assert.ok(html.includes("微调 1 步"));
  assert.ok(html.includes("新增 1 步"));
  assert.ok(html.includes("删减 1 步"));
  assert.ok(html.includes("改了目标文件"));
  assert.ok(html.includes("改了完成标准"));
  assert.ok(html.includes("补强化学结构构象核验，并收紧收敛阈值"));

  // Overridden & inserted step highlights + tooltips
  assert.ok(html.includes('class="wf-def-step-pill is-branched" title="本分支微调步骤"'));
  assert.ok(html.includes('class="wf-def-step-pill is-branched" title="本分支新增步骤"'));

  // Inline action buttons on definition card header
  assert.ok(html.includes('data-wf-branch-toggle="base-qa-loop"'));
  assert.ok(html.includes("创建微调分支"));

  // Zero raw English diff keys leaked anywhere in rendered HTML
  for (const rawKey of ["overriddenStepIds", "insertedStepIds", "removedStepIds", "changedTargetFiles", "changedStopRule"]) {
    assert.equal(html.includes(rawKey), false, `must not leak raw diff key "${rawKey}" into workflow UI`);
  }

  // Fallback lookup of parent title via defById when baseTitle is omitted
  const branchOriginMatches = html.match(/派生自：通用工程验收闭环/g) || [];
  assert.equal(branchOriginMatches.length, 2, "both explicit baseTitle and defById lookup should resolve parent title");
});

test("inline workflow branch creation form toggles, validates, submits action='branch' with stepOverrides and clears state", async () => {
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };

  const listeners = new Map();
  const addDocListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
  };
  const emitDoc = (type, ev) => {
    for (const fn of listeners.get(type) || []) fn(ev);
  };

  const collabBox = { innerHTML: "", contains: () => false, querySelector: () => null };
  const toasts = [];
  const toastEl = {
    _text: "",
    classList: makeClassList(),
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); toasts.push(this._text); },
  };
  const branchTitleInput = { value: "", focused: false, focus() { this.focused = true; }, getAttribute: (a) => (a === "data-wf-branch-title" ? "base-qa-loop" : null) };
  const branchNoteInput = { value: "", getAttribute: (a) => (a === "data-wf-branch-note" ? "base-qa-loop" : null) };
  const branchStepSelect = { value: "", getAttribute: (a) => (a === "data-wf-branch-step" ? "base-qa-loop" : null) };
  const branchStepTitleInput = { value: "", getAttribute: (a) => (a === "data-wf-branch-step-title" ? "base-qa-loop" : null) };

  const queryMap = {
    '[data-wf-branch-title="base-qa-loop"]': branchTitleInput,
    '[data-wf-branch-note="base-qa-loop"]': branchNoteInput,
    '[data-wf-branch-step="base-qa-loop"]': branchStepSelect,
    '[data-wf-branch-step-title="base-qa-loop"]': branchStepTitleInput,
  };

  const api = bootCockpitScriptSandbox(
    { collabContent: collabBox, toast: toastEl },
    {
      addEventListener: addDocListener,
      querySelector: (sel) => queryMap[sel] || null,
    },
  );

  const posted = [];
  let overviewFetchCount = 0;
  api.setFetchJson(async (url, opts) => {
    if (String(url).includes("/workflows/action")) {
      posted.push(JSON.parse(String(opts?.body || "{}")));
      return { ok: true, status: 200, data: { ok: true, definition: { id: "auto-gen-id", title: "ChemSmith 重构验收流" } } };
    }
    if (String(url).includes("/workflows")) {
      overviewFetchCount += 1;
      return {
        ok: true,
        status: 200,
        data: {
          ok: true,
          definitions: [
            {
              id: "base-qa-loop",
              title: "通用工程验收闭环",
              steps: [
                { id: "step-1", title: "生成方案" },
                { id: "step-2", title: "沙盘核验" },
              ],
            },
          ],
          runs: [],
        },
      };
    }
    return { ok: true, status: 200, data: { ok: true } };
  });

  api.state.activeView = "collab";
  api.state.workflowStartOpenId = "base-qa-loop";
  api.bindWorkflowEvents();
  await new Promise((r) => setImmediate(r));

  // Clicking 「创建微调分支」 opens branch form and closes start form
  const makeTarget = (attrName, attrVal) => ({
    closest: (sel) => (sel === `[${attrName}]` ? { getAttribute: (k) => (k === attrName ? attrVal : null) } : null),
  });
  emitDoc("click", { preventDefault() {}, target: makeTarget("data-wf-branch-toggle", "base-qa-loop") });
  assert.equal(api.state.workflowBranchOpenId, "base-qa-loop");
  assert.equal(api.state.workflowStartOpenId, "", "opening branch form should close start form");
  assert.equal(branchTitleInput.focused, true);
  assert.ok(collabBox.innerHTML.includes('data-wf-branch-form="base-qa-loop"'));
  assert.ok(collabBox.innerHTML.includes('data-wf-branch-step="base-qa-loop"'));
  assert.ok(collabBox.innerHTML.includes("1. 生成方案"));
  assert.ok(collabBox.innerHTML.includes("2. 沙盘核验"));
  assert.ok(collabBox.innerHTML.includes("保存微调分支"));

  // Empty title shows friendly validation toast and does not post
  emitDoc("click", { preventDefault() {}, target: makeTarget("data-wf-branch-submit", "base-qa-loop") });
  assert.equal(posted.length, 0);
  assert.equal(toasts.at(-1), "请先输入新分支的名称");

  // Fill title + note + step override via input/change events, then submit
  branchTitleInput.value = "ChemSmith 重构验收流";
  emitDoc("input", { target: branchTitleInput });
  branchNoteInput.value = "将第二步改成 ChemSmith 专项真图验收";
  emitDoc("input", { target: branchNoteInput });
  branchStepSelect.value = "step-2";
  emitDoc("change", { target: branchStepSelect });
  branchStepTitleInput.value = "ChemSmith 专项真图验收";
  emitDoc("input", { target: branchStepTitleInput });

  assert.deepEqual({ ...api.state.workflowBranchDrafts["base-qa-loop"] }, {
    title: "ChemSmith 重构验收流",
    branchNotes: "将第二步改成 ChemSmith 专项真图验收",
    stepId: "step-2",
    stepTitle: "ChemSmith 专项真图验收",
  });

  const fetchesBeforeSubmit = overviewFetchCount;
  emitDoc("click", { preventDefault() {}, target: makeTarget("data-wf-branch-submit", "base-qa-loop") });
  await new Promise((r) => setImmediate(r));

  assert.equal(posted.length, 1);
  assert.deepEqual(posted[0], {
    action: "branch",
    args: {
      baseWorkflowId: "base-qa-loop",
      title: "ChemSmith 重构验收流",
      branchNotes: "将第二步改成 ChemSmith 专项真图验收",
      stepOverrides: {
        "step-2": { title: "ChemSmith 专项真图验收" },
      },
    },
  });
  assert.equal(api.state.workflowBranchOpenId, "");
  assert.equal(api.state.workflowBranchDrafts["base-qa-loop"], undefined);
  assert.equal(toasts.at(-1), "已创建微调分支「ChemSmith 重构验收流」");
  assert.ok(overviewFetchCount > fetchesBeforeSubmit, "branch creation should silently refresh workflow overview");
});

test("workflow gate & rollback surface clear wakeup toast and render run.lastWakeup status on run cards", async () => {
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };

  const wsDir = "E:\\nmr-project";
  const collabBox = { innerHTML: "", contains: () => false, querySelector: () => null };
  const toasts = [];
  const toastEl = {
    _text: "",
    classList: makeClassList(),
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); toasts.push(this._text); },
  };
  const api = bootCockpitScriptSandbox({ collabContent: collabBox, toast: toastEl });

  let nextWakeup = {
    attempted: true,
    ok: true,
    hostId: "antigravity",
    sessionId: "sess-nmr-1",
    title: "Resume DSH NMR Project Development",
    at: "2026-12-30T10:15:00.000Z",
  };
  api.setFetchJson(async (url) => {
    if (String(url).includes("/workflows/action")) {
      return { ok: true, status: 200, data: { ok: true, wakeup: nextWakeup } };
    }
    return { ok: true, status: 200, data: { ok: true, definitions: [], runs: [] } };
  });

  api.state.selectedWorkspaceDir = wsDir;
  api.state.activeView = "collab";
  api.state.workflowOverview = {
    definitions: [],
    runs: [
      {
        runId: "run-wk-ok",
        workflowId: "nmr-loop",
        title: "核磁精修闭环",
        workspaceDir: wsDir,
        inCurrentWorkspace: true,
        status: "running",
        currentRound: 2,
        maxRounds: 6,
        lastHumanFeedback: "保留 3.45 ppm 主峰并重跑",
        lastWakeup: {
          attempted: true,
          ok: true,
          hostId: "antigravity",
          sessionId: "sess-nmr-1",
          title: "Resume DSH NMR Project Development",
          at: "2026-12-30T10:15:00.000Z",
        },
      },
      {
        runId: "run-wk-warn",
        workflowId: "nmr-loop",
        title: "离线会话核磁闭环",
        workspaceDir: wsDir,
        inCurrentWorkspace: true,
        status: "running",
        currentRound: 1,
        maxRounds: 6,
        lastHumanFeedback: "请检查基线",
        lastWakeup: {
          attempted: true,
          ok: false,
          reason: "no_session_found",
          at: "2026-12-30T10:16:00.000Z",
        },
      },
    ],
    definitionCount: 0,
    runCount: 2,
    activeRunCount: 2,
    waitingHumanCount: 0,
    loaded: true,
    loading: false,
    error: "",
  };

  // 1. Run cards render both green wakeup confirmation and honest amber fallback note
  api.renderCollabStage();
  const rendered = collabBox.innerHTML;
  assert.ok(rendered.includes('class="wf-wakeup-note is-ok"'));
  assert.ok(rendered.includes("已自动唤醒对应会话：Resume DSH NMR Project Development"));
  assert.ok(rendered.includes('class="wf-wakeup-note is-warn"'));
  assert.ok(rendered.includes("已保存决定，暂未自动匹配到对应会话（请前往原对话窗口继续）"));

  // 2. submit_human_feedback with wakeup.ok === true -> explicit wakeup toast
  assert.equal(
    api.formatWorkflowWakeupToast("已提交意见", { attempted: true, ok: true, title: "Resume DSH NMR Project Development" }),
    "已提交意见，并已自动唤醒「Resume DSH NMR Project Development」",
  );
  await api.submitWorkflowGateDecision("run-wk-ok", wsDir, "continue", "继续下一轮");
  assert.equal(
    toasts.at(-1),
    "已提交确认意见，继续下一轮，并已自动唤醒「Resume DSH NMR Project Development」",
  );

  // 3. submit_human_feedback with wakeup.ok === false -> honest fallback toast
  nextWakeup = { attempted: true, ok: false, reason: "no_matching_session" };
  await api.submitWorkflowGateDecision("run-wk-warn", wsDir, "approve_finish", "通过并完成");
  assert.equal(
    toasts.at(-1),
    "已通过并完成本工作流（暂未自动匹配到关联会话，请切到对应对话窗口提醒继续）",
  );

  // 4. rollback with wakeup.ok === true & wakeup.ok === false -> matching wakeup toast
  nextWakeup = { attempted: true, ok: true, title: "Resume DSH NMR Project Development" };
  await api.rollbackWorkflowRun("run-wk-ok", wsDir, 1);
  assert.equal(
    toasts.at(-1),
    "已回退到第 1 轮快照，并已自动唤醒「Resume DSH NMR Project Development」",
  );

  nextWakeup = { attempted: true, ok: false, reason: "host_offline" };
  await api.rollbackWorkflowRun("run-wk-warn", wsDir, 0);
  assert.equal(
    toasts.at(-1),
    "已回退到第 0 轮快照（暂未自动匹配到关联会话，请切到对应对话窗口提醒继续）",
  );
});

test("plain-language & UX cleanup: strips workflow prefix/escaped newlines, deduplicates local apps, gates ecosystem promo to matching project, and folds settings developer tools cleanly", () => {
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };
  const pendingCard = { innerHTML: "", classList: makeClassList() };
  const localAppsContent = { innerHTML: "" };
  const settingsPolicyBox = { innerHTML: "" };

  const api = bootCockpitScriptSandbox({
    pendingDecisionsCard: pendingCard,
    localAppsContent,
    settingsPolicyBox,
  });

  // 1. P0 Home pending confirmation card strips raw `workflow:<id>:` prefix and unescapes literal `\n`
  api.state.selectedWorkspaceDir = "C:\\projects\\dsh-workbench-v2";
  api.state.workspaceStatus = "ready";
  api.state.workflowOverview = {
    definitions: [{ id: "nmr-curation-loop", title: "NMR 谱图精修" }],
    runs: [],
  };
  api.state.workspacesOverview = {
    projects: [],
    needHumanByProject: [
      {
        workspaceDir: "C:\\projects\\nmr-engine",
        projectName: "nmr-engine",
        questions: [
          {
            questionId: "q-nmr-1",
            topic: "workflow:nmr-curation-loop",
            question: "workflow:nmr-curation-loop: 样品 3p35 核对：\\n- 已移除假峰\\n- 请确认保留峰积分",
          },
        ],
        reviewConflicts: [],
      },
    ],
  };
  api.renderHomeStage();
  assert.ok(pendingCard.innerHTML.includes("NMR 谱图精修"));
  assert.ok(pendingCard.innerHTML.includes("样品 3p35 核对：<br />- 已移除假峰<br />- 请确认保留峰积分"));
  assert.equal(pendingCard.innerHTML.includes("workflow:nmr-curation-loop"), false);
  assert.equal(pendingCard.innerHTML.includes("\\n- "), false);

  // 2. Local Apps merges AI discovery & installed harnesses into ONE unified grid with consistent naming
  api.state.localAiAutoScannedOnce = true;
  api.state.localAiScanResult = {
    detected: [
      { id: "antigravity", name: "Antigravity", detected: true, installed: true, live: true },
      { id: "codex", name: "Codex", detected: true, installed: true, live: true },
    ],
  };
  api.state.localAssets = {
    harnesses: [
      { id: "antigravity", displayName: "反重力", overallStatus: "verified_live", dimensions: { installAndLiveness: { facts: { running: true, installed: true } } } },
      { id: "dsh", displayName: "DSH", dimensions: { installAndLiveness: { facts: { installed: true, running: false } } } },
    ],
    projectsAndPlugins: { projects: [], installedPlugins: [], driftedPlugins: [] },
  };
  api.renderLocalAppsStage();
  assert.equal((localAppsContent.innerHTML.match(/<strong[^>]*>反重力<\/strong>/g) || []).length, 1, "antigravity card should appear exactly once as 反重力");
  assert.equal(localAppsContent.innerHTML.includes("已连接与已安装的 AI 软件"), false);
  assert.equal(localAppsContent.innerHTML.includes("不虚报在线绿灯"), false);
  assert.ok(localAppsContent.innerHTML.includes("查看和管理本机已安装的 AI 软件与连接状态。"));

  // 3. ChemSmith ecosystem banner only renders when current workspace matches ChemSmith
  api.state.detectedEcosystems = [
    { id: "chemsmith", pluginId: "chemsmith", name: "ChemSmith", mounted: false, description: "化学画板" },
  ];
  api.state.selectedWorkspaceDir = "C:\\projects\\dsh-workbench-v2";
  assert.equal(api.renderDetectedEcosystemsBannerHtml(), "");
  api.state.selectedWorkspaceDir = "C:\\projects\\chemsmith";
  const chemBanner = api.renderDetectedEcosystemsBannerHtml();
  assert.ok(chemBanner.includes("已检测到本项目专属画板 · 打开画板"));
  assert.equal(chemBanner.includes("不重造轮子"), false);

  // 4. Settings folds developer tools cleanly when no API observer profile exists, keeping open-api visible in summary
  api.state.policies = { resourceBounds: { noExtraCost: true }, quietWindow: { enabled: false, heldCount: 0 }, scheduleRules: [] };
  api.state.apiObservers = { loaded: true, loading: false, codexAvailable: true, profiles: [], sessions: [], formOpen: true, draft: {} };
  api.renderSettingsPolicyBox();
  assert.ok(settingsPolicyBox.innerHTML.includes('id="settingsAdvancedFold"'));
  assert.equal(settingsPolicyBox.innerHTML.includes('id="settingsAdvancedFold" open'), false, "advanced developer fold starts collapsed when no profiles exist");
  assert.ok(settingsPolicyBox.innerHTML.includes("API 观察员"));
  assert.ok(settingsPolicyBox.innerHTML.includes("/api/exoskeleton/open-api"));
  assert.ok(settingsPolicyBox.innerHTML.includes("禁止额外扣费"));
  assert.equal(settingsPolicyBox.innerHTML.includes("不额外花钱边界"), false);
});

// ============================================================================
// Worker C1: 5 P0 Continuity Fixes (Tasks, Filter/Review, Memory, Workflow, Extensions)
// ============================================================================

test("P0-2 Fix 1: delegateTopicOrTextToProject creates a real held wb_ticket in active workspace and only falls back to createSpaceModal when no workspace is active", async () => {
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };

  let scrolledTicketCard = false;
  const ticketBoardCard = { scrollIntoView() { scrolledTicketCard = true; } };
  const createSpaceModal = { classList: makeClassList(), querySelector: () => null };
  const createSpaceNameInput = { value: "", focus() {} };
  const createSpacePersonaInput = { value: "" };
  const toasts = [];
  const toastEl = {
    _text: "",
    classList: makeClassList(),
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); toasts.push(this._text); },
  };

  const api = bootCockpitScriptSandbox({
    ticketBoardCard,
    createSpaceModal,
    createSpaceNameInput,
    createSpacePersonaInput,
    toast: toastEl,
  });

  const calls = [];
  api.setFetchJson(async (url, opts) => {
    const body = opts?.body ? JSON.parse(String(opts.body)) : null;
    calls.push({ url: String(url), method: opts?.method || "GET", body });
    if (String(url).endsWith("/tool")) {
      return { ok: true, status: 200, data: { ok: true, data: { ticketId: "T-0007", held: true } } };
    }
    return { ok: true, status: 200, data: { ok: true, workspaces: [], projects: [] } };
  });

  // Case A: active project directory exists -> calls wb_ticket(quick, hold:true), switches to blueprint, scrolls & toasts
  api.state.selectedWorkspaceDir = "C:\\projects\\real-app";
  api.state.activeView = "home";
  await api.delegateTopicOrTextToProject("优化导出性能", "把导出耗时降到 500ms 以内");

  const toolCall = calls.find((c) => c.url === "/api/workbench-v2/tool");
  assert.ok(toolCall, "should POST /api/workbench-v2/tool");
  assert.equal(toolCall.body.name, "wb_ticket");
  assert.equal(toolCall.body.workspaceDir, "C:\\projects\\real-app");
  assert.deepEqual(toolCall.body.args, {
    action: "quick",
    title: "优化导出性能",
    goal: "把导出耗时降到 500ms 以内",
    hold: true,
  });
  assert.equal(api.state.activeView, "blueprint");
  assert.equal(api.state.highlightedTicketId, "T-0007");
  assert.equal(scrolledTicketCard, true);
  assert.equal(toasts.at(-1), "已转为当前项目的待确认任务");
  assert.equal(createSpaceModal.classList.contains("open"), false, "must NOT open createSpaceModal when workspace is active");
  assert.ok(calls.some((c) => c.url.includes("/state")), "should refresh workbench state after creating ticket");

  // Case B: NO active project directory -> gracefully falls back to createSpaceModal
  calls.length = 0;
  api.state.selectedWorkspaceDir = "";
  api.state.wbState = null;
  await api.delegateTopicOrTextToProject("无目录自由点子", "先建个空间放进去");
  assert.equal(calls.some((c) => c.url === "/api/workbench-v2/tool"), false);
  assert.equal(createSpaceModal.classList.contains("open"), true);
  assert.equal(createSpaceNameInput.value, "无目录自由点子");
  assert.equal(createSpacePersonaInput.value, "先建个空间放进去");
});

test("P0-3 Fix 2: right-panel progress chips jump & filter tickets, board filter bar works, and inReview pass/fail calls wb_review", async () => {
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };

  const docListeners = new Map();
  const addDocListener = (type, fn) => {
    if (!docListeners.has(type)) docListeners.set(type, []);
    docListeners.get(type).push(fn);
  };
  const emitDoc = (type, ev) => {
    for (const fn of docListeners.get(type) || []) fn(ev);
  };

  let scrolledTicketCard = false;
  const ticketBoardCard = { scrollIntoView() { scrolledTicketCard = true; } };
  const viewBlueprint = { scrollTop: 320, scrollIntoView() {} };
  const tkFilterBar = { innerHTML: "", classList: makeClassList() };
  const ticketBoardBox = { innerHTML: "" };
  const tkCountBadge = { textContent: "" };
  const tkSummaryRow = { innerHTML: "" };
  const toasts = [];
  const toastEl = {
    _text: "",
    classList: makeClassList(),
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); toasts.push(this._text); },
  };

  const api = bootCockpitScriptSandbox(
    { ticketBoardCard, viewBlueprint, tkFilterBar, ticketBoardBox, tkCountBadge, tkSummaryRow, toast: toastEl },
    { addEventListener: addDocListener },
  );

  api.state.selectedWorkspaceDir = "C:\\projects\\app-qa";
  api.state.workspaceStatus = "ready";
  api.state.wbState = {
    workspaceDir: "C:\\projects\\app-qa",
    blueprint: { nodes: [{ id: "n1", title: "总览" }, { id: "n2", title: "交互" }] },
    tickets: {
      columns: {
        backlog: [{ ticketId: "T-0001", title: "待办任务", held: true }],
        inProgress: [{ ticketId: "T-0002", title: "开发进行中" }],
        inReview: [{ ticketId: "T-0003", title: "等待验收项", deliveryVersion: "v2" }],
        done: [{ ticketId: "T-0004", title: "已完成项" }],
      },
    },
  };

  // 1. Right-panel progress widget renders clickable <button class="pill-chip pill-chip-btn"> chips
  const widgetHtml = api.renderSingleWorkbenchWidget("progress", { spaceId: "sp-1", workspaceDir: "C:\\projects\\app-qa" }, {}, false);
  assert.ok(widgetHtml.includes('<button type="button" class="pill-chip pill-chip-btn ok" data-jump-tickets-filter="inProgress"'));
  assert.ok(widgetHtml.includes("进行中 1</button>"));
  assert.ok(widgetHtml.includes('<button type="button" class="pill-chip pill-chip-btn amber" data-jump-tickets-filter="inReview"'));
  assert.ok(widgetHtml.includes("待验收 1</button>"));
  assert.ok(widgetHtml.includes('<button type="button" class="pill-chip pill-chip-btn" data-jump-blueprint-top="1"'));
  assert.ok(widgetHtml.includes("方案 2 节</button>"));
  assert.equal(widgetHtml.includes("工作流态势"), false, "progress widget must not say 工作流态势");

  // 2. Bind delegated events and click chips -> jump & filter works
  const toolPosts = [];
  let refreshedState = 0;
  let refreshedOverview = 0;
  api.setFetchJson(async (url, opts) => {
    const u = String(url);
    if (u.endsWith("/tool")) {
      const b = JSON.parse(String(opts?.body || "{}"));
      toolPosts.push(b);
      return { ok: true, status: 200, data: { ok: true, data: { verdict: b.args?.verdict || "ok" } } };
    }
    if (u.includes("/state")) refreshedState += 1;
    if (u.includes("/workspaces/overview")) refreshedOverview += 1;
    return { ok: true, status: 200, data: { ok: true, workspaceDir: "C:\\projects\\app-qa", workspaces: [], projects: [] } };
  });

  api.bindDelegatedClickEvents();

  const makeTarget = (attrName, attrVal) => ({
    closest: (sel) => (sel === `[${attrName}]` ? { getAttribute: (k) => (k === attrName ? attrVal : null) } : null),
  });

  emitDoc("click", { target: makeTarget("data-jump-tickets-filter", "inReview") });
  assert.equal(api.state.activeView, "blueprint");
  assert.equal(api.state.ticketFilter, "inReview");
  assert.equal(scrolledTicketCard, true);
  assert.ok(tkFilterBar.innerHTML.includes("全部 4"));
  assert.ok(tkFilterBar.innerHTML.includes("待办 1"));
  assert.ok(tkFilterBar.innerHTML.includes("进行中 1"));
  assert.ok(tkFilterBar.innerHTML.includes("待验收 1"));
  assert.ok(tkFilterBar.innerHTML.includes("已完成 1"));
  assert.ok(ticketBoardBox.innerHTML.includes("T-0003"));
  assert.equal(ticketBoardBox.innerHTML.includes("T-0002"), false, "inReview filter hides inProgress tickets");
  assert.ok(ticketBoardBox.innerHTML.includes('data-review-ticket-pass="T-0003"'));
  assert.ok(ticketBoardBox.innerHTML.includes('data-review-ticket-fail="T-0003"'));

  // Clicking 方案 N 节 jumps to blueprint top
  emitDoc("click", { target: makeTarget("data-jump-blueprint-top", "1") });
  assert.equal(api.state.activeView, "blueprint");
  assert.equal(viewBlueprint.scrollTop, 0);

  // 3. Clicking 「验收通过」 invokes wb_review(verdict="pass", role="qa"), shows toast & refreshes state/overview
  emitDoc("click", { target: makeTarget("data-review-ticket-pass", "T-0003") });
  await new Promise((r) => setImmediate(r));
  assert.equal(toolPosts.length, 1);
  assert.equal(toolPosts[0].name, "wb_review");
  assert.equal(toolPosts[0].role, "qa");
  assert.equal(toolPosts[0].args.ticketId, "T-0003");
  assert.equal(toolPosts[0].args.verdict, "pass");
  assert.equal(toolPosts[0].args.testedVersion, "v2");
  assert.ok(String(toolPosts[0].args.blueprintCheck || "").length >= 10);
  assert.equal(toasts.at(-1), "已验收通过");
  assert.ok(refreshedState > 0 && refreshedOverview > 0);

  // 4. Clicking 「退回返工」 invokes wb_review(verdict="fail", role="qa") + rework move, shows toast
  toolPosts.length = 0;
  emitDoc("click", { target: makeTarget("data-review-ticket-fail", "T-0003") });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(toolPosts[0].name, "wb_review");
  assert.equal(toolPosts[0].role, "qa");
  assert.equal(toolPosts[0].args.verdict, "fail");
  assert.equal(toolPosts[1].name, "wb_ticket");
  assert.equal(toolPosts[1].args.action, "rework");
  assert.equal(toolPosts[1].args.ticketId, "T-0003");
  assert.equal(toasts.at(-1), "已退回返工");
});

test("P0-2 & P0-3 real daemon E2E: wb_ticket(quick, hold:true) + wb_review(pass/fail) payloads succeed on real kernel", async (t) => {
  const root = makeTempDir("exo-c1-ticket-review-");
  cleanupLater(t, () => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  const exoHome = join(root, "exo-home");
  const wsDir = join(root, "proj-alpha");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(wsDir, { recursive: true });

  const daemon = await startExoskeletonDaemon({
    homeDir: exoHome,
    workspaceDir: wsDir,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
  });
  cleanupLater(t, () => daemon.close());

  // 1. Create a held quick ticket using exact Fix 1 payload
  const createRes = await fetch(`${daemon.apiBase}/tool`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "wb_ticket",
      workspaceDir: wsDir,
      actor: "human",
      args: { action: "quick", title: "修复导出按钮", goal: "导出按钮点击后生成 CSV", hold: true },
    }),
  });
  const createJson = await createRes.json();
  assert.equal(createRes.status, 200);
  assert.equal(createJson.ok, true);
  const tid = createJson.data.ticketId;
  assert.ok(tid, "real kernel should create a ticketId");
  assert.equal(createJson.data.held, true);

  // Move ticket into in-review via start + submit
  await fetch(`${daemon.apiBase}/tool`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "wb_ticket", workspaceDir: wsDir, actor: "worker.dev", role: "worker", args: { action: "start", ticketId: tid } }),
  });
  await fetch(`${daemon.apiBase}/tool`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "wb_submit", workspaceDir: wsDir, actor: "worker.dev", role: "worker", args: { ticketId: tid, usageGuide: "点击导出按钮验证生成 CSV" } }),
  });

  // 2. Review pass using exact Fix 2 payload
  const passRes = await fetch(`${daemon.apiBase}/tool`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "wb_review",
      workspaceDir: wsDir,
      actor: "human:cockpit",
      role: "qa",
      args: {
        ticketId: tid,
        verdict: "pass",
        report: "用户在桌面工作台任务看板核对交付结果并确认验收通过。",
        blueprintCheck: "已在桌面工作台核对交付成果与蓝图章节目标一致，确认验收通过。",
        actor: "human:cockpit",
        testedVersion: "v1",
      },
    }),
  });
  const passJson = await passRes.json();
  assert.equal(passRes.status, 200);
  assert.equal(passJson.ok, true);

  const stateRes = await fetch(`${daemon.apiBase}/state?workspaceDir=${encodeURIComponent(wsDir)}`);
  const stateJson = await stateRes.json();
  assert.equal(stateJson.tickets.columns.inReview.length, 0, "inReview count must drop to 0 after pass");
  assert.equal(stateJson.tickets.columns.done.some((x) => x.ticketId === tid), true, "ticket moved to done");

  // 3. Create a second ticket, submit it, then fail + rework -> inReview drops to 0 and ticket returns to inProgress
  const createRes2 = await fetch(`${daemon.apiBase}/tool`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "wb_ticket",
      workspaceDir: wsDir,
      actor: "human",
      args: { action: "quick", title: "导出表头乱码", goal: "UTF-8 BOM 处理", hold: false },
    }),
  });
  const tid2 = (await createRes2.json()).data.ticketId;
  await fetch(`${daemon.apiBase}/tool`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "wb_ticket", workspaceDir: wsDir, actor: "worker.dev", role: "worker", args: { action: "start", ticketId: tid2 } }),
  });
  await fetch(`${daemon.apiBase}/tool`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "wb_submit", workspaceDir: wsDir, actor: "worker.dev", role: "worker", args: { ticketId: tid2, usageGuide: "已加 BOM" } }),
  });
  const failRes = await fetch(`${daemon.apiBase}/tool`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "wb_review",
      workspaceDir: wsDir,
      actor: "human:cockpit",
      role: "qa",
      args: {
        ticketId: tid2,
        verdict: "fail",
        report: "Excel 打开中文表头仍乱码，退回返工。",
        blueprintCheck: "交付成果仍需修改完善，已退回继续返工。",
        actor: "human:cockpit",
        testedVersion: "v1",
      },
    }),
  });
  assert.equal(failRes.status, 200);
  const reworkRes = await fetch(`${daemon.apiBase}/tool`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "wb_ticket",
      workspaceDir: wsDir,
      actor: "human:cockpit",
      args: { action: "rework", ticketId: tid2, reason: "Excel 打开中文表头仍乱码，退回返工。" },
    }),
  });
  assert.equal(reworkRes.status, 200);
  const stateJson2 = await (await fetch(`${daemon.apiBase}/state?workspaceDir=${encodeURIComponent(wsDir)}`)).json();
  assert.equal(stateJson2.tickets.columns.inReview.length, 0, "inReview count must drop to 0 after fail + rework");
  const reworkedItem = stateJson2.tickets.columns.inProgress.find((x) => x.ticketId === tid2);
  assert.ok(reworkedItem, "reworked ticket returns to inProgress");
  assert.equal(reworkedItem.reworkCount, 1);
});

test("P0-5 Fix 3: smartSearch reads d.hits with honest 本地近义词扩展 badge and blindReview toggle immediately refreshes memory cards", async () => {
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };
  const makeBtn = () => {
    const handlers = {};
    const attrs = {};
    return {
      disabled: false,
      textContent: "",
      title: "",
      classList: makeClassList(),
      addEventListener(type, fn) { handlers[type] = fn; },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k] || null; },
      click() { if (handlers.click) handlers.click({ target: this }); },
    };
  };

  const memSearch = {
    value: "写作风格",
    _handlers: {},
    addEventListener(type, fn) { this._handlers[type] = fn; },
  };
  const smartSearchBtn = makeBtn();
  const blindReviewBtn = makeBtn();
  const memAssistStatus = { textContent: "", classList: makeClassList() };
  const memSmartSearchResults = { innerHTML: "", classList: makeClassList() };
  const memCompartments = { innerHTML: "" };
  const memTotalBadge = { textContent: "" };
  const toastEl = { textContent: "", classList: makeClassList(), addEventListener() {} };

  const api = bootCockpitScriptSandbox({
    memSearch,
    smartSearchBtn,
    blindReviewBtn,
    memAssistStatus,
    memSmartSearchResults,
    memCompartments,
    memTotalBadge,
    toast: toastEl,
  });

  let blindOn = false;
  let cardsFetchCount = 0;
  api.setFetchJson(async (url, opts) => {
    const u = String(url);
    if (u === "/api/exoskeleton/memory/smart-search") {
      return {
        ok: true,
        status: 200,
        data: {
          ok: true,
          mode: "local_fallback",
          expandedBy: "local_synonyms",
          usedModel: false,
          expandedKeywords: ["中文表达", "去AI味"],
          count: 1,
          hits: [
            {
              locator: "cortex/canon/style.md:1-6",
              path: "cortex/canon/style.md",
              headingPath: "平实中文沟通",
              snippet: "汇报结论直奔事实，去掉大词套话。",
              domain: "canon",
              lineStart: 1,
              lineEnd: 6,
            },
          ],
        },
      };
    }
    if (u === "/api/exoskeleton/memory/blind-review") {
      if (opts?.method === "POST") blindOn = Boolean(JSON.parse(String(opts.body)).enabled);
      return { ok: true, status: 200, data: { ok: true, enabled: blindOn, whitelist: [] } };
    }
    if (u.startsWith("/api/exoskeleton/memory/cards")) {
      cardsFetchCount += 1;
      return {
        ok: true,
        status: 200,
        data: {
          ok: true,
          cards: blindOn
            ? [{ id: "cortex/canon/style.md", path: "cortex/canon/style.md", title: "核心风格", text: "直奔事实", category: "canon", protected: true }]
            : [
                { id: "cortex/canon/style.md", path: "cortex/canon/style.md", title: "核心风格", text: "直奔事实", category: "canon", protected: true },
                { id: "cortex/domains/proj.md", path: "cortex/domains/proj.md", title: "项目经验", text: "旧项目排查记录", category: "domain", protected: false },
              ],
          pendingProposals: [],
        },
      };
    }
    if (u.startsWith("/api/exoskeleton/memory/preferences")) {
      return { ok: true, status: 200, data: { ok: true, preferences: [] } };
    }
    if (u.startsWith("/api/exoskeleton/memory/sync")) {
      return { ok: true, status: 200, data: { ok: true, configured: false } };
    }
    return { ok: true, status: 200, data: { ok: true } };
  });

  api.state.activeView = "memory";
  api.state.memories = [
    { id: "cortex/canon/style.md", title: "核心风格", text: "直奔事实", category: "habit", label: "核心偏好", protected: true, source: "cortex/canon/style.md", stale: false },
  ];
  api.bindDirectControlEvents();

  // 1. Clicking 「联想搜索」 reads d.hits, shows honest 本地近义词扩展 badge & renders clickable match card
  smartSearchBtn.click();
  await new Promise((r) => setImmediate(r));
  assert.ok(api.state.smartSearchHits && api.state.smartSearchHits.hits.length === 1);
  assert.equal(memSmartSearchResults.classList.contains("hidden"), false);
  assert.ok(memSmartSearchResults.innerHTML.includes("本地近义词扩展"));
  assert.ok(memSmartSearchResults.innerHTML.includes("平实中文沟通"));
  assert.ok(memSmartSearchResults.innerHTML.includes("汇报结论直奔事实"));
  assert.ok(memSmartSearchResults.innerHTML.includes('data-open-mem-peek="cortex/canon/style.md"'));
  assert.ok(memAssistStatus.textContent.includes("本地近义词扩展"));

  // 2. Clicking 「独立复查模式」 immediately calls refreshMemoryCards() and updates visible page
  const beforeCardsCount = cardsFetchCount;
  blindReviewBtn.click();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.ok(cardsFetchCount > beforeCardsCount, "toggling blindReviewBtn must immediately refresh memory cards");
  assert.equal(blindReviewBtn.title, "开启后搜索记忆时只返回核心偏好，屏蔽项目历史经验");
  assert.equal(api.state.smartSearchHits, null, "toggling blindReview clears stale smart search hits");
  assert.ok(memCompartments.innerHTML.includes("开启后搜索记忆时只返回核心偏好，屏蔽项目历史经验"));
  assert.equal(memCompartments.innerHTML.includes("旧项目排查记录"), false, "project history is hidden when blind review is on");
});

test("P0-6 Fix 4: Home workflow cards jump directly to collab for other workspaces and offer 查看本轮预览与详情 on current workspace", () => {
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };

  const pendingDecisionsCard = { innerHTML: "", classList: makeClassList() };
  const api = bootCockpitScriptSandbox({ pendingDecisionsCard });

  api.state.selectedWorkspaceDir = "C:\\projects\\ws-cur";
  api.state.workspaceStatus = "ready";
  api.state.workflowOverview = {
    definitions: [
      { id: "nmr-loop", title: "NMR 谱图精修" },
      { id: "chem-loop", title: "化学画图复核" },
    ],
    runs: [],
  };
  api.state.wbState = {
    workspaceDir: "C:\\projects\\ws-cur",
    questions: [
      {
        questionId: "q-cur-wf",
        topic: "workflow:chem-loop",
        runId: "run-chem-1",
        question: "请确认第 2 轮构象预览",
        options: ["同意继续", "退回调整"],
      },
    ],
  };
  api.state.workspacesOverview = {
    projects: [],
    needHumanByProject: [
      {
        workspaceDir: "C:\\projects\\ws-other-wf",
        projectName: "nmr-engine",
        questions: [
          {
            questionId: "q-other-wf",
            topic: "workflow:nmr-loop",
            runId: "run-nmr-9",
            question: "请确认 3p35 保留峰",
          },
        ],
        reviewConflicts: [],
      },
      {
        workspaceDir: "C:\\projects\\ws-other-plain",
        projectName: "plain-app",
        questions: [
          {
            questionId: "q-other-plain",
            topic: "数据库选型",
            question: "用 SQLite 还是 Postgres？",
          },
        ],
        reviewConflicts: [],
      },
    ],
  };

  api.renderHomeStage();
  const html = pendingDecisionsCard.innerHTML;

  // Current workspace workflow question shows secondary jump button to collab
  assert.ok(html.includes('<button type="button" class="btn-mini" data-jump-view="collab">查看本轮预览与详情</button>'));
  // Other workspace workflow question opens directly into collab view with workspaceDir
  assert.ok(
    html.includes('data-switch-workspace-view="collab" data-workspace-dir="C:\\projects\\ws-other-wf">打开</button>'),
    "workflow escalation card must jump directly to collab",
  );
  // Non-workflow other workspace question still uses normal workspace switch
  assert.ok(
    html.includes('data-switch-workspace="C:\\projects\\ws-other-plain">打开</button>'),
    "non-workflow card keeps plain workspace switch",
  );
});

test("P0-7 Fix 5: Vault extension management shows local installed plugins alongside mounted extensions and unifies collab naming to 工作流", () => {
  const extCountBadge = { textContent: "" };
  const extInstalledList = { innerHTML: "" };
  const vaultLocalPluginsSection = { innerHTML: "" };
  const connectHubBox = { innerHTML: "" };

  const api = bootCockpitScriptSandbox({
    extCountBadge,
    extInstalledList,
    vaultLocalPluginsSection,
    connectHubBox,
  });

  api.state.extensions = [];
  api.state.localAssets = {
    projectsAndPlugins: {
      installedPlugins: [
        { id: "chemsmith", displayName: "ChemSmith", version: "1.4.2", host: "antigravity" },
        { id: "exoskeleton-shell", displayName: "外骨骼薄壳", version: "0.9.0", host: "dsh", versionDrift: { hasDrift: true, installedVersion: "0.9.0", sourceVersion: "0.9.2" } },
      ],
      driftedPlugins: [],
    },
  };

  api.renderVaultStage();
  assert.equal(extCountBadge.textContent, "已接入 0 · 本机已装 2", "badge must not vanish installed plugins into 0 个已接入");
  assert.ok(vaultLocalPluginsSection.innerHTML.includes("本机已装插件与工具"));
  assert.ok(vaultLocalPluginsSection.innerHTML.includes("ChemSmith"));
  assert.ok(vaultLocalPluginsSection.innerHTML.includes("反重力"));
  assert.ok(vaultLocalPluginsSection.innerHTML.includes("外骨骼薄壳"));
  assert.ok(vaultLocalPluginsSection.innerHTML.includes("有新版源码"));
  assert.ok(vaultLocalPluginsSection.innerHTML.includes("DSH"));

  // Unified collab route naming in Connect Hub & standalone UI
  api.state.topicTasks = [{ topicId: "t1", goal: "测试任务" }];
  api.renderConnectHub();
  assert.ok(connectHubBox.innerHTML.includes('data-jump-view="collab">工作流</button>'));
  assert.equal(connectHubBox.innerHTML.includes('data-jump-view="collab">任务进度</button>'), false);

  const standaloneHtml = renderStandaloneHtml();
  assert.ok(standaloneHtml.includes('id="tkFilterBar"'));
  assert.ok(standaloneHtml.includes('id="memSmartSearchResults"'));
  assert.ok(standaloneHtml.includes('id="vaultLocalPluginsSection"'));
  assert.ok(standaloneHtml.includes('title="开启后搜索记忆时只返回核心偏好，屏蔽项目历史经验"'));
});

// ============================================================================
// 8. Worker IA Regression: Persistent Known Workspaces, Task Board Findability,
//    Honest Domain Labels & Inline Preference Scope Editing
// ============================================================================

test("Worker IA-1: daemon persists real known workspaces in known-workspaces.json and restores ChemSmith across restarts", async (t) => {
  const root = makeTempDir("exo-ia-known-ws-");
  cleanupLater(t, () => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));

  const exoHome = join(root, "exo-home");
  const mainWs = join(root, "dsh-workbench-v2");
  const chemWs = join(root, "ChemSmith");
  const excludedPluginWs = join(root, ".gemini", "config", "plugins", "exoskeleton-shell");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(join(mainWs, ".workbench"), { recursive: true });
  mkdirSync(join(chemWs, ".workbench"), { recursive: true });
  mkdirSync(excludedPluginWs, { recursive: true });

  // First boot: mount ChemSmith via wb_ticket tool so it has real tickets & gets remembered
  const d1 = await startExoskeletonDaemon({
    homeDir: exoHome,
    workspaceDir: mainWs,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
  });
  let d1Closed = false;
  cleanupLater(t, () => (d1Closed ? undefined : d1.close()));

  const createTkRes = await fetch(`${d1.apiBase}/tool`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "wb_ticket",
      workspaceDir: chemWs,
      role: "coordinator",
      actor: "coordinator",
      args: {
        action: "quick",
        title: "修复糖环椅式构象渲染",
        goal: "验证 ChemSmith 持久工单重启不丢失",
      },
    }),
  });
  assert.equal(createTkRes.status, 200);

  const knownFile = join(exoHome, "known-workspaces.json");
  const knownJson = JSON.parse(readFileSync(knownFile, "utf8"));
  assert.equal(knownJson.schemaVersion, 1);
  assert.ok(
    knownJson.workspaces.some((p) => p.toLowerCase() === chemWs.toLowerCase()),
    "ChemSmith must be persisted into known-workspaces.json",
  );
  assert.equal(
    knownJson.workspaces.some((p) => p.toLowerCase().includes("plugins")),
    false,
    "excluded plugin paths must never be written to known-workspaces.json",
  );

  // Inject an excluded dir & a non-existent dir into known-workspaces.json to confirm boot filters them out
  writeFileSync(
    knownFile,
    JSON.stringify({
      schemaVersion: 1,
      workspaces: [chemWs, mainWs, excludedPluginWs, join(root, "deleted-project")],
    }, null, 2),
    "utf8",
  );

  await d1.close();
  d1Closed = true;

  // Second boot on the SAME exoHome with only mainWs passed -> ChemSmith MUST be auto-restored!
  const d2 = await startExoskeletonDaemon({
    homeDir: exoHome,
    workspaceDir: mainWs,
    port: 0,
    isolated: true,
    legacyEndpointPath: false,
  });
  cleanupLater(t, () => d2.close());

  const wsRes = await fetch(`${d2.apiBase}/workspaces`);
  const wsData = await wsRes.json();
  assert.equal(wsData.ok, true);
  const chemRow = wsData.workspaces.find((w) => w.workspaceDir.toLowerCase() === chemWs.toLowerCase());
  assert.ok(chemRow, "ChemSmith must survive daemon restart in /workspaces");
  assert.ok(chemRow.ticketCount >= 1, "restored ChemSmith kernel must expose its persisted tickets");
  assert.equal(
    wsData.workspaces.some((w) => w.workspaceDir.toLowerCase().includes("plugins") || w.workspaceDir.includes("deleted-project")),
    false,
  );

  const ovRes = await fetch(`${d2.origin}/api/exoskeleton/workspaces/overview`);
  const ovData = await ovRes.json();
  assert.ok(
    ovData.projects.some((p) => p.workspaceDir.toLowerCase() === chemWs.toLowerCase()),
    "ChemSmith must also appear in Home /workspaces/overview immediately after restart",
  );
});

test("Worker IA-2 & IA-3: 1-click Task Board nav/cards/badges, honest 领域知识 labels, and inline preference scope editor", async () => {
  const makeClassList = (init = []) => {
    const set = new Set(init);
    return {
      add: (...c) => c.forEach((x) => set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !set.has(c) : Boolean(force);
        if (on) set.add(c); else set.delete(c);
        return on;
      },
    };
  };

  const navTasksBadge = { textContent: "0", classList: makeClassList(["hidden"]) };
  const spaceTabsBar = { innerHTML: "" };
  const workspacesOverviewBox = { innerHTML: "", classList: makeClassList() };
  const memCompartments = { innerHTML: "" };

  const api = bootCockpitScriptSandbox({
    navTasksBadge,
    spaceTabsBar,
    workspacesOverviewBox,
    memCompartments,
  });

  // 1. Standalone HTML exposes primary sidebar 「任务面板」 entry + 「任务与方案」 blueprint header
  const standaloneHtml = renderStandaloneHtml();
  assert.ok(standaloneHtml.includes('id="navTasksItem" data-view="blueprint"'));
  assert.ok(standaloneHtml.includes('<span class="nav-item-label">任务面板</span>'));
  assert.ok(standaloneHtml.includes('id="navTasksBadge"'));
  assert.ok(standaloneHtml.includes('id="viewBlueprint" data-stage-view="blueprint" aria-label="任务与方案"'));
  assert.ok(standaloneHtml.includes("<span>任务与方案</span>"));

  // 2. Active ticket counts populate sidebar badge, space tab pill, right workbench button & Home project cards
  api.state.selectedWorkspaceDir = "C:\\work\\ChemSmith";
  api.state.workspaceStatus = "ready";
  api.state.wbState = {
    workspaceDir: "C:\\work\\ChemSmith",
    blueprint: { nodes: [{ id: "n1", title: "架构" }] },
    tickets: {
      columns: {
        inProgress: [{ ticketId: "T-1" }, { ticketId: "T-2" }, { ticketId: "T-3" }, { ticketId: "T-4" }, { ticketId: "T-5" }],
        inReview: [{ ticketId: "T-6" }, { ticketId: "T-7" }, { ticketId: "T-8" }, { ticketId: "T-9" }],
        done: [{ ticketId: "T-0" }],
        backlog: [],
      },
    },
  };
  api.state.workspacesOverview = {
    projects: [
      { workspaceDir: "C:\\work\\ChemSmith", projectName: "ChemSmith", inProgressCount: 5, inReviewCount: 4, verifiedCount: 1, pendingCount: 0, openDraftsCount: 0 },
      { workspaceDir: "C:\\work\\nmr-engine", projectName: "nmr-engine", inProgressCount: 3, inReviewCount: 0, verifiedCount: 2, pendingCount: 0, openDraftsCount: 0 },
    ],
    needHumanByProject: [],
  };
  api.state.spaces = [
    { spaceId: "sp-chem", displayName: "ChemSmith", workspaceDir: "C:\\work\\ChemSmith", templateId: "research_dev", recipe: { views: ["blueprint", "preview", "memory", "snapshots"], widgets: ["progress"] } },
  ];
  api.state.activeSpaceId = "sp-chem";

  api.renderGlobalBadges();
  assert.equal(navTasksBadge.textContent, "9");
  assert.equal(navTasksBadge.classList.contains("hidden"), false);

  api.renderSpaceTabsBar();
  assert.ok(spaceTabsBar.innerHTML.includes("任务与方案"));
  assert.ok(spaceTabsBar.innerHTML.includes('<span class="space-tab-count exo-num">9</span>'));

  const progressWidgetHtml = api.renderSingleWorkbenchWidget("progress", api.state.spaces[0], api.state.spaces[0].recipe, true);
  assert.ok(progressWidgetHtml.includes('data-jump-view="blueprint">打开任务面板</button>'));
  assert.equal(progressWidgetHtml.includes(">打开方案</button>"), false);

  api.renderHomeStage();
  assert.ok(workspacesOverviewBox.innerHTML.includes('data-open-project-card="C:\\work\\ChemSmith"'));
  assert.ok(workspacesOverviewBox.innerHTML.includes("待验收 4"));
  assert.ok(workspacesOverviewBox.innerHTML.includes('data-jump-view="blueprint">去验收</button>'));
  assert.ok(workspacesOverviewBox.innerHTML.includes('data-open-project-card="C:\\work\\nmr-engine"'));
  assert.ok(workspacesOverviewBox.innerHTML.includes("进行中 3"));

  // 3. Domain docs show 「领域知识」 (never 「单次临时事实」) and preferences offer inline 「改适用范围」 editor
  api.state.memories = api.normalizeMemoryCards([
    { id: "cortex/domains/nmr-rules.md", path: "cortex/domains/nmr-rules.md", title: "NMR 精修标准", text: "必须核对异头碳积分", category: "domain" },
    { id: "tape/ephemeral/run-1.json", path: "tape/ephemeral/run-1.json", title: "本次临时参数", text: "仅限今天测试", category: "ephemeral" },
  ], "cortex");
  assert.equal(api.state.memories[0].label, "领域知识");
  assert.equal(api.state.memories[1].label, "临时记录");

  api.state.preferences = [
    { id: "pref-si-fig", title: "化学制图规范", rules: ["ChemDraw 统一 ACS 1996 风格"], appliesTo: ["核磁", "SI制图"], active: true },
  ];
  api.state.editingPrefScopeId = "pref-si-fig";
  api.state.editingPrefScopeDraft = "核磁，SI制图";
  api.state.activeView = "memory";
  api.renderMemoryStage();

  assert.ok(memCompartments.innerHTML.includes("<span>领域知识</span>"));
  assert.ok(memCompartments.innerHTML.includes("各领域沉淀的规范、方法与项目知识，可随时查看或标过时。"));
  assert.equal(memCompartments.innerHTML.includes("单次临时事实"), false);
  assert.ok(memCompartments.innerHTML.includes("适用：核磁 · SI制图"));
  assert.ok(memCompartments.innerHTML.includes('data-edit-pref-scope="pref-si-fig"'));
  assert.ok(memCompartments.innerHTML.includes('data-pref-scope-chip="核磁与谱图"'));
  assert.ok(memCompartments.innerHTML.includes('data-pref-scope-chip="PPT与组会制图"'));
  assert.ok(memCompartments.innerHTML.includes('data-save-pref-scope="pref-si-fig"'));

  // Saving scope calls POST /api/exoskeleton/memory/preferences with action: "update_scope"
  const postedBodies = [];
  api.setFetchJson(async (url, opts) => {
    if (url === "/api/exoskeleton/memory/preferences" && opts?.method === "POST") {
      const parsed = JSON.parse(opts.body);
      postedBodies.push(parsed);
      return {
        ok: true,
        status: 200,
        data: { ok: true, preference: { ...api.state.preferences[0], appliesTo: parsed.appliesTo } },
      };
    }
    if (url.startsWith("/api/exoskeleton/memory/preferences")) {
      return { ok: true, status: 200, data: { ok: true, preferences: api.state.preferences } };
    }
    if (url.startsWith("/api/exoskeleton/memory/cards")) {
      return { ok: true, status: 200, data: { ok: true, cards: [], pendingProposals: [] } };
    }
    return { ok: true, status: 200, data: { ok: true } };
  });

  await api.savePreferenceScope("pref-si-fig", "核磁与谱图，PPT与组会制图");
  assert.equal(postedBodies.length, 1);
  assert.deepEqual(postedBodies[0], {
    action: "update_scope",
    id: "pref-si-fig",
    appliesTo: ["核磁与谱图", "PPT与组会制图"],
  });
  assert.equal(api.state.editingPrefScopeId, "");
});

test("space tabs bar removes inline close buttons and delivers browser-grade context menu + middle-click close", () => {
  // 1. Style hygiene: context menu tokens present, inline close classes removed, zero transition: all
  const css = renderCockpitStyles();
  assert.ok(css.includes("#exoSpaceTabContextMenu"));
  assert.ok(css.includes(".space-tab-ctx-menu"));
  assert.ok(css.includes(".space-tab-ctx-item"));
  assert.ok(css.includes(".space-tab-ctx-sep"));
  assert.ok(css.includes(".space-tab-ctx-hint"));
  assert.equal(css.includes(".space-tab-close"), false);
  assert.equal(css.includes(".space-live-tab-close"), false);
  assert.equal(/transition\s*:\s*all\b/i.test(css), false);

  // Lightweight DOM helpers to parse buttons rendered in #spaceTabsBar & #exoSpaceTabContextMenu
  const docListeners = new Map();
  const winListeners = new Map();
  const dynamicById = new Map();
  let focusedEl = null;

  function makeClassList(initial = []) {
    const set = new Set(initial);
    return {
      add: (...cs) => cs.forEach((c) => set.add(c)),
      remove: (...cs) => cs.forEach((c) => set.delete(c)),
      contains: (c) => set.has(c),
      toggle: (c, f) => { const on = f === undefined ? !set.has(c) : Boolean(f); if (on) set.add(c); else set.delete(c); return on; },
    };
  }

  function parseButtonElements(html, containerSel) {
    const out = [];
    const re = /<button\b([^>]*)>([\s\S]*?)<\/button>/g;
    let m;
    while ((m = re.exec(String(html || "")))) {
      const attrStr = m[1];
      const inner = m[2];
      const attrs = {};
      const attrRe = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
      let am;
      while ((am = attrRe.exec(attrStr))) {
        attrs[am[1]] = am[2] !== undefined ? am[2] : "";
      }
      const cls = String(attrs.class || "").split(/\s+/).filter(Boolean);
      const el = {
        id: attrs.id || "",
        disabled: Object.prototype.hasOwnProperty.call(attrs, "disabled"),
        attrs,
        classList: makeClassList(cls),
        textContent: inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
        getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
        setAttribute: (k, v) => { attrs[k] = String(v); },
        focus: () => { focusedEl = el; if (apiRef && apiRef._doc) apiRef._doc.activeElement = el; },
        closest: (sel) => {
          if (sel === "#spaceTabsBar [data-space-tab-ctx]" && containerSel === "#spaceTabsBar" && attrs["data-space-tab-ctx"]) return el;
          if (sel === "#exoSpaceTabContextMenu [data-tab-ctx-action]" && containerSel === "#exoSpaceTabContextMenu" && attrs["data-tab-ctx-action"]) return el;
          if (sel === "#exoSpaceTabContextMenu" && containerSel === "#exoSpaceTabContextMenu") return dynamicById.get("exoSpaceTabContextMenu") || null;
          return null;
        },
      };
      out.push(el);
    }
    return out;
  }

  let addBtnClicked = 0;
  const addBtnStub = {
    id: "spaceTabsAddExtBtn",
    click: () => { addBtnClicked += 1; },
  };
  let parsedBarTabs = [];
  const spaceTabsBar = {
    _html: "",
    get innerHTML() { return this._html; },
    set innerHTML(v) {
      this._html = String(v || "");
      parsedBarTabs = parseButtonElements(this._html, "#spaceTabsBar").filter((b) => b.getAttribute("data-space-tab-ctx"));
    },
    querySelectorAll: (sel) => (sel === "[data-space-tab-ctx]" ? parsedBarTabs.slice() : []),
    querySelector: (sel) => (sel === '[data-space-tab-ctx="primary"]' ? (parsedBarTabs.find((b) => b.getAttribute("data-space-tab-ctx") === "primary") || null) : null),
  };

  let createdMenu = null;
  let parsedMenuItems = [];
  const makeMenuElement = () => {
    const el = {
      id: "",
      className: "",
      hidden: false,
      style: {},
      attrs: {},
      classList: makeClassList(),
      _html: "",
      get innerHTML() { return this._html; },
      set innerHTML(v) {
        this._html = String(v || "");
        parsedMenuItems = parseButtonElements(this._html, "#exoSpaceTabContextMenu");
      },
      setAttribute: (k, v) => { el.attrs[k] = String(v); },
      getAttribute: (k) => (Object.prototype.hasOwnProperty.call(el.attrs, k) ? el.attrs[k] : null),
      getBoundingClientRect: () => ({ width: 220, height: 210 }),
      querySelectorAll: (sel) => (sel === '[role="menuitem"]' ? parsedMenuItems.slice() : []),
      contains: (node) => node === el || parsedMenuItems.includes(node),
      focus: () => { focusedEl = el; if (apiRef && apiRef._doc) apiRef._doc.activeElement = el; },
      closest: (sel) => (sel === "#exoSpaceTabContextMenu" ? el : null),
    };
    return el;
  };

  const emit = (map, type, ev) => {
    const fns = map.get(type) || [];
    for (const fn of fns) fn(ev);
  };

  let apiRef = null;
  apiRef = bootCockpitScriptSandbox(
    { spaceTabsBar, spaceTabsAddExtBtn: addBtnStub },
    {
      innerWidth: 1024,
      innerHeight: 680,
      body: {
        classList: makeClassList(),
        appendChild: (node) => {
          createdMenu = node;
          if (node.id) dynamicById.set(node.id, node);
          return node;
        },
      },
      createElement: () => makeMenuElement(),
      getElementById: (id) => dynamicById.get(id) || null,
      contains: (node) => node === createdMenu || parsedBarTabs.includes(node) || parsedMenuItems.includes(node),
      addEventListener: (type, fn) => {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
      windowAddEventListener: (type, fn) => {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type).push(fn);
      },
    },
  );

  apiRef.state.selectedWorkspaceDir = "C:\\work\\ChemSmith";
  apiRef.state.spaces = [
    {
      spaceId: "sp-chem",
      displayName: "ChemSmith",
      workspaceDir: "C:\\work\\ChemSmith",
      templateId: "research_dev",
      recipe: { views: ["blueprint", "preview", "memory", "snapshots"], widgets: [] },
    },
  ];
  apiRef.state.activeSpaceId = "sp-chem";
  apiRef.state.extensions = [
    { id: "ext-nmr", name: "核磁助手", enabled: true, slot: "view", boundWorkspaces: [] },
  ];
  apiRef.state.openLiveSessions = [
    { key: "codex::s-1", hostId: "codex", sessionId: "s-1", title: "实验脚本排查" },
  ];
  apiRef.state.liveSessionCache["codex::s-1"] = {
    key: "codex::s-1", hostId: "codex", sessionId: "s-1", title: "实验脚本排查", messages: [],
  };
  apiRef.state.activeView = "collab";

  apiRef.renderSpaceTabsBar();

  // 2. Assert zero inline close buttons & proper context metadata
  assert.equal(spaceTabsBar.innerHTML.includes("space-tab-close"), false);
  assert.equal(spaceTabsBar.innerHTML.includes("space-live-tab-close"), false);
  assert.equal(spaceTabsBar.innerHTML.includes("data-hide-space-view"), false);
  assert.equal(spaceTabsBar.innerHTML.includes("data-close-live-tab"), false);
  assert.deepEqual(
    parsedBarTabs.map((b) => `${b.getAttribute("data-space-tab-ctx")}:${b.getAttribute("data-space-tab-key")}`),
    [
      "primary:primary",
      "view:blueprint",
      "view:preview",
      "view:memory",
      "view:snapshots",
      "ext:ext:ext-nmr",
      "live:codex::s-1",
      "temp:collab",
    ],
  );
  assert.ok(parsedBarTabs[0].getAttribute("title").includes("右键可批量管理其他标签"));
  assert.ok(parsedBarTabs[1].getAttribute("title").includes("右键或鼠标中键可关闭此标签"));

  apiRef.bindSpaceTabsContextAndMiddleClickEvents();

  // 3. Right-click on primary pinned tab -> close disabled, close_others & close_right enabled
  let ctxPrevented = false;
  emit(docListeners, "contextmenu", {
    target: parsedBarTabs[0],
    clientX: 980,
    clientY: 640,
    preventDefault: () => { ctxPrevented = true; },
    stopPropagation: () => {},
  });
  assert.equal(ctxPrevented, true);
  assert.ok(createdMenu);
  assert.equal(createdMenu.id, "exoSpaceTabContextMenu");
  assert.equal(createdMenu.getAttribute("role"), "menu");
  assert.equal(createdMenu.hidden, false);
  // Viewport clamp check (980 + 220 + 8 > 1024 -> clamped to 796; 640 + 210 + 8 > 680 -> clamped to 462)
  assert.equal(createdMenu.style.left, "796px");
  assert.equal(createdMenu.style.top, "462px");
  const primaryMenuByAct = Object.fromEntries(parsedMenuItems.map((it) => [it.getAttribute("data-tab-ctx-action"), it]));
  assert.equal(primaryMenuByAct.close.disabled, true);
  assert.equal(primaryMenuByAct.close_others.disabled, false);
  assert.equal(primaryMenuByAct.close_right.disabled, false);
  assert.equal(primaryMenuByAct.reset_defaults.disabled, true);

  // Keyboard navigation skips disabled items & Escape closes + restores focus to original tab button
  emit(docListeners, "keydown", { key: "ArrowDown", preventDefault: () => {}, stopPropagation: () => {} });
  assert.equal(focusedEl.getAttribute("data-tab-ctx-action"), "close_others");
  emit(docListeners, "keydown", { key: "ArrowDown", preventDefault: () => {}, stopPropagation: () => {} });
  assert.equal(focusedEl.getAttribute("data-tab-ctx-action"), "close_right");
  emit(docListeners, "keydown", { key: "Escape", preventDefault: () => {}, stopPropagation: () => {} });
  assert.equal(createdMenu.hidden, true);
  assert.equal(focusedEl, parsedBarTabs[0]);

  // Window blur / resize / outside mousedown immediately closes menu
  apiRef.openSpaceTabContextMenu(parsedBarTabs[1], 120, 40);
  assert.equal(createdMenu.hidden, false);
  emit(winListeners, "blur", {});
  assert.equal(createdMenu.hidden, true);

  // 4. Middle-click on active view tab ("preview") closes it and smoothly switches to adjacent tab ("memory")
  apiRef.state.activeView = "preview";
  apiRef.renderSpaceTabsBar();
  const previewTab = parsedBarTabs.find((b) => b.getAttribute("data-space-tab-key") === "preview");
  let midDownPrevented = false;
  emit(docListeners, "mousedown", { button: 1, target: previewTab, preventDefault: () => { midDownPrevented = true; } });
  assert.equal(midDownPrevented, true);
  let primaryMidPrevented = false;
  emit(docListeners, "mousedown", { button: 1, target: parsedBarTabs[0], preventDefault: () => { primaryMidPrevented = true; } });
  assert.equal(primaryMidPrevented, false);

  emit(docListeners, "auxclick", { button: 1, target: previewTab, preventDefault: () => {}, stopPropagation: () => {} });
  assert.equal(apiRef.state.spaceHiddenViews["sp-chem"].preview, true);
  assert.equal(apiRef.state.activeView, "memory");
  assert.equal(parsedBarTabs.some((b) => b.getAttribute("data-space-tab-key") === "preview"), false);

  // 5. Right-click "memory" -> Close Right Tabs closes snapshots, ext-nmr, live session in DOM order
  const memoryTab = parsedBarTabs.find((b) => b.getAttribute("data-space-tab-key") === "memory");
  apiRef.openSpaceTabContextMenu(memoryTab, 220, 44);
  const memMenuByAct = Object.fromEntries(parsedMenuItems.map((it) => [it.getAttribute("data-tab-ctx-action"), it]));
  assert.ok(memMenuByAct.manage.textContent.includes("恢复隐藏的模块 (1)"));
  assert.equal(memMenuByAct.reset_defaults.disabled, false);
  apiRef.runSpaceTabContextAction("close_right");
  assert.equal(apiRef.state.openLiveSessions.length, 0);
  assert.equal(apiRef.state.spaceHiddenViews["sp-chem"].snapshots, true);
  assert.equal(apiRef.state.spaceHiddenViews["sp-chem"]["ext:ext-nmr"], true);
  assert.deepEqual(
    parsedBarTabs.map((b) => b.getAttribute("data-space-tab-key")),
    ["primary", "blueprint", "memory"],
  );

  // 6. Right-click "blueprint" -> Close Others keeps only primary + blueprint and switches active view from memory to blueprint
  const bpTab = parsedBarTabs.find((b) => b.getAttribute("data-space-tab-key") === "blueprint");
  apiRef.openSpaceTabContextMenu(bpTab, 140, 44);
  apiRef.runSpaceTabContextAction("close_others");
  assert.equal(apiRef.state.activeView, "blueprint");
  assert.deepEqual(
    parsedBarTabs.map((b) => b.getAttribute("data-space-tab-key")),
    ["primary", "blueprint"],
  );

  // 7. Closing the last remaining view tab falls back to primary space view ("home"), never empty_stage
  const lastBpTab = parsedBarTabs.find((b) => b.getAttribute("data-space-tab-key") === "blueprint");
  emit(docListeners, "auxclick", { button: 1, target: lastBpTab, preventDefault: () => {}, stopPropagation: () => {} });
  assert.equal(apiRef.state.activeView, "home");
  assert.deepEqual(parsedBarTabs.map((b) => b.getAttribute("data-space-tab-key")), ["primary"]);

  // 8. Context menu "manage" triggers #spaceTabsAddExtBtn, and "reset_defaults" restores all default tabs
  apiRef.openSpaceTabContextMenu(parsedBarTabs[0], 40, 40);
  const resetMenuByAct = Object.fromEntries(parsedMenuItems.map((it) => [it.getAttribute("data-tab-ctx-action"), it]));
  assert.ok(resetMenuByAct.manage.textContent.includes("恢复隐藏的模块 (5)"));
  apiRef.runSpaceTabContextAction("manage");
  assert.equal(addBtnClicked, 1);

  apiRef.openSpaceTabContextMenu(parsedBarTabs[0], 40, 40);
  apiRef.runSpaceTabContextAction("reset_defaults");
  assert.deepEqual(apiRef.state.spaceHiddenViews["sp-chem"], {});
  assert.deepEqual(
    parsedBarTabs.map((b) => b.getAttribute("data-space-tab-key")),
    ["primary", "blueprint", "preview", "memory", "snapshots", "ext:ext-nmr"],
  );
});
