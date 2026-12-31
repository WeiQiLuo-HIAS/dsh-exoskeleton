/**
 * Isolated zero-restart UI & capability catalog hot-reload verification (`daemon/live-ui-hot-reload.test.ts`).
 *
 * Copies UI & capability source files into a disposable temp workspace, boots a real isolated
 * Exoskeleton daemon on an ephemeral loopback port (never touching the live 18956 daemon or repo
 * sources), and verifies:
 *  1. Editing `cockpit-client/*.js`, `cockpit-styles.mjs` (transitive ESM import!), `standalone-ui.mjs`,
 *     and `capability-registry.mjs` takes effect immediately on `GET /`, `GET /api/exoskeleton/ui/shell-html`,
 *     `GET /api/exoskeleton/capabilities/catalog`, `GET /api/exoskeleton/agent/manifest`, and `GET /health`
 *     (`uiBuildId`) WITHOUT restarting the daemon.
 *  2. Debounced `fs.watch` pushes a lightweight `ui.hot_changed` SSE event (plus compatible `ui.updated`).
 *  3. Transient mid-save syntax errors in `.mjs` modules or `cockpit-client/*.js` gracefully fall back
 *     to the last known good snapshot instead of crashing or white-screening, and recover cleanly on fix.
 *  4. Packaged/production directories (`resources/core`, `.asar`, `.staged/core`) disable hot reload
 *     for zero runtime overhead.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createHotModuleLoader, isHotReloadableDir } from "./live-hot-loader.mjs";
import { LIVE_SHELL_ROUTE_PATH } from "./live-shell-route.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const DAEMON_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(DAEMON_DIR, "..");

const tempDirs: string[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];

function makeTempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function copyUiAndRegistryTree(targetRoot: string) {
  const tmpDaemon = join(targetRoot, "daemon");
  const tmpCore = join(targetRoot, "core");
  mkdirSync(tmpDaemon, { recursive: true });
  mkdirSync(tmpCore, { recursive: true });

  cpSync(join(REPO_ROOT, "core", "shared-http.mjs"), join(tmpCore, "shared-http.mjs"));

  const filesToCopy = [
    "standalone-ui.mjs",
    "cockpit-styles.mjs",
    "cockpit-styles-base.mjs",
    "cockpit-styles-views.mjs",
    "cockpit-styles-live.mjs",
    "cockpit-styles-tokens.mjs",
    "cockpit-script.mjs",
    "cockpit-script-views.mjs",
    "ui-error-humanizer.mjs",
    "host-execution.mjs",
    "project-room-page.mjs",
    "project-room-styles.mjs",
    "thought-view.mjs",
    "thought-view-materials.mjs",
    "thought-view-dialogue.mjs",
    "mobile-report-panel.mjs",
    "team-page.mjs",
    "team-page-client.mjs",
    "team-swarm-page.mjs",
    "peek-ui.mjs",
    "peek-attachments.mjs",
    "capability-registry.mjs",
    "live-hot-loader.mjs",
    "live-hot-import.cjs",
  ];
  for (const name of filesToCopy) {
    cpSync(join(DAEMON_DIR, name), join(tmpDaemon, name));
  }
  cpSync(join(DAEMON_DIR, "cockpit-client"), join(tmpDaemon, "cockpit-client"), { recursive: true });
  cpSync(join(DAEMON_DIR, "project-room-client"), join(tmpDaemon, "project-room-client"), { recursive: true });
  return tmpDaemon;
}

async function openSseCapture(url: string) {
  const ac = new AbortController();
  const events: Array<{ event: string; data: unknown }> = [];
  const res = await fetch(url, {
    headers: { accept: "text/event-stream" },
    signal: ac.signal,
  });
  expect(res.status).toBe(200);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";

  const pump = (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let sepIdx = buf.indexOf("\n\n");
        while (sepIdx >= 0) {
          const block = buf.slice(0, sepIdx);
          buf = buf.slice(sepIdx + 2);
          let evName = "message";
          const dataLines: string[] = [];
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith("event:")) evName = line.slice(6).trim();
            else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
          }
          if (dataLines.length > 0) {
            const raw = dataLines.join("\n");
            let parsed: unknown = raw;
            try { parsed = JSON.parse(raw); } catch { /* keep string */ }
            events.push({ event: evName, data: parsed });
          }
          sepIdx = buf.indexOf("\n\n");
        }
      }
    } catch {
      // expected on abort
    }
  })();

  return {
    events,
    async waitForEvent(name: string, predicate?: (data: any) => boolean, timeoutMs = 4000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const hit = events.find((e) => e.event === name && (!predicate || predicate(e.data)));
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 40));
      }
      return null;
    },
    async close() {
      ac.abort();
      try { await reader.cancel(); } catch { /* ignore */ }
      await pump.catch(() => {});
    },
  };
}

afterEach(async () => {
  while (liveDaemons.length > 0) {
    const d = liveDaemons.pop()!;
    await d.close().catch(() => {});
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe("Zero-restart UI & capability catalog hot reload (live-hot-loader)", () => {
  it("disables hot reload by default for packaged/asar/staged snapshot paths with zero overhead", async () => {
    const root = makeTempDir("exo-hot-path-gate-");
    const devDir = join(root, "daemon");
    const packagedDir = join(root, "win-unpacked", "resources", "core", "daemon");
    const stagedDir = join(root, ".staged", "core", "daemon");
    const asarDir = join(root, "app.asar", "daemon");
    mkdirSync(devDir, { recursive: true });
    mkdirSync(packagedDir, { recursive: true });
    mkdirSync(stagedDir, { recursive: true });
    mkdirSync(asarDir, { recursive: true });

    expect(isHotReloadableDir(devDir, {})).toBe(true);
    expect(isHotReloadableDir(devDir, { EXO_DISABLE_HOT_RELOAD: "1" })).toBe(false);
    expect(isHotReloadableDir(packagedDir, {})).toBe(false);
    expect(isHotReloadableDir(stagedDir, {})).toBe(false);
    expect(isHotReloadableDir(asarDir, {})).toBe(false);
    expect(isHotReloadableDir(packagedDir, { EXO_FORCE_HOT_RELOAD: "1" })).toBe(true);

    const staticFallback = () => "STATIC_ONLY";
    const disabledLoader = createHotModuleLoader({
      baseDir: packagedDir,
      entryRel: "standalone-ui.mjs",
      fallback: staticFallback,
      extract: () => () => "SHOULD_NOT_LOAD",
    });
    expect(disabledLoader.isEnabled()).toBe(false);
    expect(disabledLoader.getSync()).toBe(staticFallback);

    // Direct unit check on transitive hot reload in a temp dir
    const unitTmp = copyUiAndRegistryTree(join(root, "unit-copy"));
    const unitLoader = createHotModuleLoader({
      baseDir: unitTmp,
      entryRel: "standalone-ui.mjs",
      depFiles: [
        "standalone-ui.mjs",
        "cockpit-styles-tokens.mjs",
        "cockpit-styles.mjs",
        "cockpit-styles-base.mjs",
        "cockpit-styles-views.mjs",
        "cockpit-styles-live.mjs",
        "cockpit-script.mjs",
        "cockpit-script-views.mjs",
        "ui-error-humanizer.mjs",
      ],
      fallback: () => "UNIT_FALLBACK",
      enabled: true,
      loadInitialFromBaseDir: true,
      extract: (mod) => (typeof mod?.renderStandaloneHtml === "function" ? mod.renderStandaloneHtml : null),
    });
    const fn = await unitLoader.getLatest();
    expect(unitLoader.getLastError()).toBeNull();
    expect(fn({ version: "0.8.1", apiPrefix: "/api/workbench-v2" })).toContain("<!doctype html>");
  });

  it("hot-reloads cockpit-client/*.js, transitive cockpit-styles.mjs, standalone-ui.mjs, and capability-registry.mjs without restarting daemon, emits ui.hot_changed SSE, and safely falls back on syntax errors", async () => {
    const root = makeTempDir("exo-hot-daemon-");
    const tmpRepo = join(root, "repo-copy");
    const tmpDaemonDir = copyUiAndRegistryTree(tmpRepo);
    const homeDir = join(root, "exo-home");
    const workspaceDir = join(root, "workspace");
    mkdirSync(homeDir, { recursive: true });
    mkdirSync(workspaceDir, { recursive: true });

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir,
      workspaceDir,
      runtimeFilePath: join(homeDir, "runtime.json"),
      legacyEndpointPath: null,
      uiSourceDir: tmpDaemonDir,
      hotReload: true,
      watchDebounceMs: 60,
    });
    liveDaemons.push(daemon);

    const sse = await openSseCapture(`${daemon.origin}/api/workbench-v2/events`);
    try {
      // Baseline check
      const health0 = (await (await fetch(`${daemon.origin}/health`)).json()) as { uiBuildId: string };
      expect(health0.uiBuildId).toMatch(/^[0-9a-f]{8}$/);

      const html0 = await (await fetch(`${daemon.origin}/`)).text();
      expect(html0).toContain("<!doctype html>");
      expect(html0).not.toContain("HOT_CLIENT_MARKER_V2");
      expect(html0).not.toContain("--exo-hot-style-marker");

      const catalog0 = (await (await fetch(`${daemon.origin}/api/exoskeleton/capabilities/catalog`)).json()) as {
        ok: boolean;
        items: Array<{ id: string; title: string }>;
      };
      expect(catalog0.ok).toBe(true);
      expect(catalog0.items.find((i) => i.id === "dual_blind_review")?.title).toBe("多 AI 交叉核对");

      // 1. Edit cockpit-client/00-state-helpers.js WITHOUT restarting daemon
      const clientFile = join(tmpDaemonDir, "cockpit-client", "00-state-helpers.js");
      const origClientSrc = readFileSync(clientFile, "utf8");
      writeFileSync(clientFile, `${origClientSrc}\nvar __EXO_HOT_CLIENT_TEST__ = "HOT_CLIENT_MARKER_V2";\n`, "utf8");

      const html1 = await (await fetch(`${daemon.origin}/`)).text();
      expect(html1).toContain("HOT_CLIENT_MARKER_V2");

      const shellHtml1 = await (await fetch(`${daemon.origin}${LIVE_SHELL_ROUTE_PATH}?host=antigravity`)).text();
      expect(shellHtml1).toContain("HOT_CLIENT_MARKER_V2");

      const health1 = (await (await fetch(`${daemon.origin}/health`)).json()) as { uiBuildId: string };
      expect(health1.uiBuildId).not.toBe(health0.uiBuildId);

      // Verify SSE ui.hot_changed lightweight event was pushed
      const hotEv1 = await sse.waitForEvent("ui.hot_changed", (d) => d?.uiBuildId === health1.uiBuildId);
      expect(hotEv1, "expected SSE ui.hot_changed event after editing cockpit-client JS").toBeTruthy();

      // 2. Edit transitive ESM dependency `cockpit-styles.mjs` AND `standalone-ui.mjs` WITHOUT restarting
      const stylesFile = join(tmpDaemonDir, "cockpit-styles.mjs");
      const origStylesSrc = readFileSync(stylesFile, "utf8");
      writeFileSync(
        stylesFile,
        origStylesSrc.replace("body.is-resizing,", ":root { --exo-hot-style-marker: 42px; }\n  body.is-resizing,"),
        "utf8",
      );

      const html2 = await (await fetch(`${daemon.origin}/`)).text();
      expect(html2).toContain("--exo-hot-style-marker: 42px;");

      const health2 = (await (await fetch(`${daemon.origin}/health`)).json()) as { uiBuildId: string };
      expect(health2.uiBuildId).not.toBe(health1.uiBuildId);

      // 3. Edit `capability-registry.mjs` copy WITHOUT restarting daemon
      const capFile = join(tmpDaemonDir, "capability-registry.mjs");
      const origCapSrc = readFileSync(capFile, "utf8");
      writeFileSync(
        capFile,
        origCapSrc.replace('title: "多 AI 交叉核对"', 'title: "多 AI 实时热刷新核对"'),
        "utf8",
      );

      const catalog1 = (await (await fetch(`${daemon.origin}/api/exoskeleton/capabilities/catalog`)).json()) as {
        ok: boolean;
        items: Array<{ id: string; title: string }>;
      };
      expect(catalog1.ok).toBe(true);
      expect(catalog1.items.find((i) => i.id === "dual_blind_review")?.title).toBe("多 AI 实时热刷新核对");

      // Agent manifest stays in sync with hot-reloaded capability-registry.mjs
      const manifest1 = (await (await fetch(`${daemon.origin}/api/exoskeleton/agent/manifest`)).json()) as {
        ok: boolean;
        capabilityCatalog: { items: Array<{ id: string; title: string }> };
      };
      expect(manifest1.ok).toBe(true);
      expect(manifest1.capabilityCatalog.items.find((i) => i.id === "dual_blind_review")?.title).toBe("多 AI 实时热刷新核对");

      const health3 = (await (await fetch(`${daemon.origin}/health`)).json()) as { uiBuildId: string };
      expect(health3.uiBuildId).not.toBe(health2.uiBuildId);

      const hotEvCap = await sse.waitForEvent("ui.hot_changed", (d) => d?.uiBuildId === health3.uiBuildId);
      expect(hotEvCap, "expected SSE ui.hot_changed event after editing capability-registry.mjs").toBeTruthy();

      // A single discussion fragment can change without the /rooms shell changing.
      const dialogue = join(tmpDaemonDir, "thought-view-dialogue.mjs");
      const roomBefore = await (await fetch(`${daemon.origin}/rooms`)).text();
      expect(roomBefore).toContain("thDiscussLines");
      const fragment = readFileSync(dialogue, "utf8");
      writeFileSync(dialogue, fragment.replace('id="thDiscussLines"', 'id="thDiscussLines" data-hot="dialogue-v2"'), "utf8");
      const roomAfter = await (await fetch(`${daemon.origin}/rooms`)).text();
      expect(roomAfter.includes('data-hot="dialogue-v2"')).toBe(true);
      const afterDialogue = (await (await fetch(`${daemon.origin}/health`)).json()) as {uiBuildId:string};
      expect(afterDialogue.uiBuildId).not.toBe(health3.uiBuildId);
      expect(await sse.waitForEvent("ui.hot_changed", (d) => d?.uiBuildId === afterDialogue.uiBuildId)).toBeTruthy();

      // 4. Mid-save syntax error in `capability-registry.mjs` gracefully falls back to last known good snapshot
      writeFileSync(capFile, "export const BROKEN = {{{{{;\n", "utf8");
      const catalogBrokenRes = await fetch(`${daemon.origin}/api/exoskeleton/capabilities/catalog`);
      expect(catalogBrokenRes.status).toBe(200);
      const catalogBroken = (await catalogBrokenRes.json()) as {
        ok: boolean;
        items: Array<{ id: string; title: string }>;
      };
      expect(catalogBroken.ok).toBe(true);
      expect(catalogBroken.items.find((i) => i.id === "dual_blind_review")?.title).toBe("多 AI 实时热刷新核对");

      // Recover cleanly once syntax is fixed
      writeFileSync(
        capFile,
        origCapSrc.replace('title: "多 AI 交叉核对"', 'title: "多 AI 语法修复后新版"'),
        "utf8",
      );
      const catalogRecovered = (await (await fetch(`${daemon.origin}/api/exoskeleton/capabilities/catalog`)).json()) as {
        ok: boolean;
        items: Array<{ id: string; title: string }>;
      };
      expect(catalogRecovered.items.find((i) => i.id === "dual_blind_review")?.title).toBe("多 AI 语法修复后新版");

      // 5. Mid-save syntax error in `cockpit-client/00-state-helpers.js` gracefully falls back to last good HTML
      writeFileSync(clientFile, `${origClientSrc}\nfunction brokenMidEdit( { return ;\n`, "utf8");
      const htmlClientBrokenRes = await fetch(`${daemon.origin}/`);
      expect(htmlClientBrokenRes.status).toBe(200);
      expect(htmlClientBrokenRes.headers.get("x-exoskeleton-hot-fallback")).toBe("1");
      const htmlClientBroken = await htmlClientBrokenRes.text();
      expect(htmlClientBroken).toContain("HOT_CLIENT_MARKER_V2");
      expect(htmlClientBroken).not.toContain("brokenMidEdit");

      // Recover cleanly once client JS syntax is fixed
      writeFileSync(clientFile, `${origClientSrc}\nvar __EXO_HOT_CLIENT_TEST__ = "HOT_CLIENT_RECOVERED_V3";\n`, "utf8");
      const htmlClientRecoveredRes = await fetch(`${daemon.origin}/`);
      expect(htmlClientRecoveredRes.status).toBe(200);
      expect(htmlClientRecoveredRes.headers.get("x-exoskeleton-hot-fallback")).toBeNull();
      expect(await htmlClientRecoveredRes.text()).toContain("HOT_CLIENT_RECOVERED_V3");

      // 6. Mid-save syntax error in `standalone-ui.mjs` gracefully falls back without crashing daemon
      const standaloneFile = join(tmpDaemonDir, "standalone-ui.mjs");
      const origStandaloneSrc = readFileSync(standaloneFile, "utf8");
      writeFileSync(standaloneFile, "export function renderStandaloneHtml( { syntax error !!!\n", "utf8");
      const htmlStandaloneBrokenRes = await fetch(`${daemon.origin}/`);
      expect(htmlStandaloneBrokenRes.status).toBe(200);
      expect(await htmlStandaloneBrokenRes.text()).toContain("HOT_CLIENT_RECOVERED_V3");

      // Recover cleanly after fixing `standalone-ui.mjs`
      writeFileSync(
        standaloneFile,
        origStandaloneSrc.replace("桌面外骨骼 · 本地协作工作台", "桌面外骨骼 · 热刷新恢复验证"),
        "utf8",
      );
      const htmlStandaloneRecovered = await (await fetch(`${daemon.origin}/`)).text();
      expect(htmlStandaloneRecovered).toContain("桌面外骨骼 · 热刷新恢复验证");
    } finally {
      await sse.close();
    }
  }, 25_000);
});
