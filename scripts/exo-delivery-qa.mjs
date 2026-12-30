#!/usr/bin/env node
/**
 * Exoskeleton Generic Engineering Delivery & Real-Screen / Artifact QA Runner (`scripts/exo-delivery-qa.mjs`).
 *
 * Domain-agnostic, open, composable local CLI for ANY engineering project connected to Exoskeleton:
 *  - Web / Desktop UI apps: `--url <url>` (repeatable) + `--viewports 1440x900,430x880`
 *  - Scientific / Rendering / Document pipelines (e.g. ChemSmith, NMR, PPT, charts):
 *    `--artifacts-dir <dir>` or `--image <path>` (repeatable) to freeze real rendered images into the gallery
 *  - Android apps: `--android-apk <apk> --android-pkg <pkg> [--android-activity .MainActivity] [--avd <name>]`
 *  - Optional project hard gate command: `--verify-cmd "<shell command>"`
 *  - Optional built-in preset: `--preset exoskeleton` (runs Exoskeleton desktop 4-page + 430px walkthrough)
 *
 * Automatically registers all captured/collected real-screen PNGs into Exoskeleton's built-in zoomable
 * side-by-side Preview Gallery via `POST /api/workbench-v2/tool` (`wb_plan` action=`preview`, op=`register`).
 *
 * Pure Node ESM, zero third-party npm dependencies.
 */
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ORIGIN = (process.env.EXO_ORIGIN || "http://127.0.0.1:18956").replace(/\/+$/, "");
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

function parseViewports(raw) {
  const out = [];
  for (const part of String(raw || "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const m = /^(\d{3,4})x(\d{3,4})$/i.exec(part);
    if (m) out.push({ width: Number(m[1]), height: Number(m[2]), tag: `${m[1]}x${m[2]}` });
  }
  return out.length > 0 ? out : [{ width: 1440, height: 900, tag: "1440x900" }];
}

function parseCliArgs(argv) {
  const opts = {
    origin: DEFAULT_ORIGIN,
    workspace: process.cwd(),
    outDir: "",
    preset: "",
    urls: [],
    viewports: "1440x900",
    artifactsDirs: [],
    images: [],
    maxImages: 24,
    verifyCmd: "",
    androidApk: "",
    androidPkg: "",
    androidActivity: ".MainActivity",
    avd: "",
    registerPreview: true,
    previewLabel: "",
    skipAndroid: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => (i + 1 < argv.length ? argv[++i] : "");
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--origin") opts.origin = next().replace(/\/+$/, "");
    else if (arg === "--workspace" || arg === "--ws") opts.workspace = resolve(next());
    else if (arg === "--out" || arg === "--out-dir") opts.outDir = resolve(next());
    else if (arg === "--preset") opts.preset = next().trim().toLowerCase();
    else if (arg === "--url") { const u = next().trim(); if (u) opts.urls.push(u); }
    else if (arg === "--viewports") opts.viewports = next().trim();
    else if (arg === "--artifacts-dir") { const d = next().trim(); if (d) opts.artifactsDirs.push(resolve(d)); }
    else if (arg === "--image") { const p = next().trim(); if (p) opts.images.push(resolve(p)); }
    else if (arg === "--max-images") opts.maxImages = Math.max(1, Math.min(64, Number(next()) || 24));
    else if (arg === "--verify-cmd") opts.verifyCmd = next();
    else if (arg === "--android-apk") opts.androidApk = resolve(next());
    else if (arg === "--android-pkg") opts.androidPkg = next().trim();
    else if (arg === "--android-activity") opts.androidActivity = next().trim() || ".MainActivity";
    else if (arg === "--avd") opts.avd = next().trim();
    else if (arg === "--preview-label") opts.previewLabel = next().trim();
    else if (arg === "--no-preview") opts.registerPreview = false;
    else if (arg === "--skip-android") opts.skipAndroid = true;
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  if (!opts.outDir) {
    opts.outDir = join(opts.workspace, "qa-artifacts", `delivery-${stamp}`);
  }
  if (!opts.previewLabel) {
    const d = new Date().toISOString().slice(0, 16).replace("T", " ");
    const proj = basename(opts.workspace) || "工程项目";
    opts.previewLabel = `${proj} 真屏与产物验收图集 (${d})`;
  }
  return opts;
}

function assertLoopbackOrigin(origin) {
  let u;
  try {
    u = new URL(origin);
  } catch {
    throw new Error(`无效的本机服务地址：${origin}`);
  }
  const host = u.hostname.toLowerCase();
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    throw new Error(`安全边界限制：仅允许连接本机回环地址，拒绝 ${origin}`);
  }
  return u.origin;
}

function findPythonWithPlaywright() {
  const candidates = process.platform === "win32"
    ? [["py", ["-3.12"]], ["py", ["-3"]], ["python", []]]
    : [["python3", []], ["python", []]];
  for (const [cmd, prefix] of candidates) {
    const r = spawnSync(cmd, [...prefix, "-c", "import playwright.sync_api; print('OK')"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 8000,
    });
    if (r.status === 0 && String(r.stdout || "").includes("OK")) {
      return { cmd, prefix };
    }
  }
  return null;
}

function runProjectVerifyCmd({ cmd, workspace }) {
  if (!cmd) return { ok: true, skipped: true };
  const t0 = Date.now();
  const isWin = process.platform === "win32";
  const r = spawnSync(isWin ? "powershell.exe" : "sh", isWin ? ["-NoProfile", "-Command", cmd] : ["-lc", cmd], {
    cwd: workspace,
    encoding: "utf8",
    windowsHide: true,
    timeout: 300_000,
  });
  const tail = (text) => String(text || "").trim().split(/\r?\n/).slice(-12).join("\n");
  return {
    ok: r.status === 0,
    skipped: false,
    exitCode: r.status,
    elapsedMs: Date.now() - t0,
    stdoutTail: tail(r.stdout),
    stderrTail: tail(r.stderr),
  };
}

function runBrowserQa({ mode, origin, workspace, urls, viewports, outDir }) {
  if (mode !== "exoskeleton" && (!urls || urls.length === 0)) {
    return { ok: true, skipped: true, screenshots: [] };
  }
  const py = findPythonWithPlaywright();
  if (!py) {
    return {
      ok: false,
      skipped: true,
      reason: "playwright_not_installed",
      error: "未检测到本机 Python Playwright，请安装 playwright 后再执行浏览器真屏验收。",
      screenshots: [],
    };
  }
  mkdirSync(outDir, { recursive: true });
  const scriptPath = join(tmpdir(), `exo-delivery-web-qa-${process.pid}-${Date.now()}.py`);
  const payloadPath = join(tmpdir(), `exo-delivery-web-qa-${process.pid}-${Date.now()}.json`);
  writeFileSync(payloadPath, JSON.stringify({ mode, origin, workspace, urls, viewports, outDir }), "utf8");

  const pyCode = `
import os, sys, json, time, re
from urllib.parse import quote, urlparse
from playwright.sync_api import sync_playwright

with open(sys.argv[1], "r", encoding="utf-8") as f:
    cfg = json.load(f)

mode = cfg["mode"]
origin = cfg["origin"].rstrip("/")
ws_dir = cfg["workspace"]
urls = cfg["urls"] or []
viewports = cfg["viewports"] or [{"width": 1440, "height": 900, "tag": "1440x900"}]
out_dir = cfg["outDir"]
os.makedirs(out_dir, exist_ok=True)

report = {"ok": True, "mode": mode or "generic-urls", "pageErrors": [], "consoleErrors": [], "checks": {}, "screenshots": []}
FORBIDDEN_TOKENS = ["confirmVersionChange", "override: true", "CODEX_HOME", "app-server", "wire_api", "workspaceDir", "idempotencyKey"]

def safe_slug(s, idx):
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", s).strip("_")[:36]
    return f"{idx:02d}_{slug or 'page'}"

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    if mode == "exoskeleton":
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        page.on("pageerror", lambda e: report["pageErrors"].append(str(e)))
        page.on("console", lambda m: report["consoleErrors"].append(m.text) if m.type == "error" else None)

        page.goto(origin + "/", wait_until="domcontentloaded")
        page.wait_for_selector(".nav-item, .topbar", timeout=15000)
        time.sleep(0.8)
        shot1 = os.path.join(out_dir, "01_desktop_home_1440.png")
        page.screenshot(path=shot1)
        report["screenshots"].append({"path": shot1, "label": "桌面首页（1440宽屏）"})

        wf_nav = page.locator(".nav-item", has_text="工作流").first
        if wf_nav.count() > 0 and wf_nav.is_visible():
            wf_nav.click()
            time.sleep(0.8)
            wf_text = page.locator("body").inner_text()
            report["checks"]["workflowNoCodeLeaks"] = not any(tok in wf_text for tok in FORBIDDEN_TOKENS)
            shot2 = os.path.join(out_dir, "02_desktop_workflow_1440.png")
            page.screenshot(path=shot2)
            report["screenshots"].append({"path": shot2, "label": "工作流与拍板面板（1440宽屏）"})

        set_nav = page.locator("#settingsNavBtn, .nav-item", has_text="设置").first
        if set_nav.count() > 0 and set_nav.is_visible():
            set_nav.click()
            time.sleep(0.6)
            set_text = page.locator("#settingsModal").inner_text() if page.locator("#settingsModal").count() > 0 else ""
            report["checks"]["settingsNoCodeLeaks"] = not any(tok in set_text for tok in FORBIDDEN_TOKENS)
            report["checks"]["settingsHasApiObserver"] = ("API 观察员" in set_text)
            report["checks"]["settingsHasOpenApi"] = ("/api/exoskeleton/open-api" in set_text)
            shot3 = os.path.join(out_dir, "03_desktop_settings_1440.png")
            page.screenshot(path=shot3)
            report["screenshots"].append({"path": shot3, "label": "设置页与开放接口卡（1440宽屏）"})
            page.keyboard.press("Escape")
            time.sleep(0.25)

        page.goto(origin + "/rooms?workspaceDir=" + quote(ws_dir), wait_until="domcontentloaded")
        try:
            page.wait_for_selector("#inviteApiObserverBtn, .room-list-item, .room-item", timeout=8000)
        except Exception:
            pass
        time.sleep(0.8)
        room_text = page.locator("body").inner_text()
        report["checks"]["roomNoCodeLeaks"] = not any(tok in room_text for tok in FORBIDDEN_TOKENS)
        report["checks"]["roomHasApiObserverInvite"] = page.locator("#inviteApiObserverBtn").is_visible() or ("API 观察员" in room_text) or ("拉人进群" in room_text)
        shot4 = os.path.join(out_dir, "04_desktop_project_room_1440.png")
        page.screenshot(path=shot4)
        report["screenshots"].append({"path": shot4, "label": "项目群聊页（1440宽屏）"})
        page.close()

        narrow = browser.new_page(viewport={"width": 430, "height": 880})
        narrow.on("pageerror", lambda e: report["pageErrors"].append("narrow:" + str(e)))
        narrow.goto(origin + "/?host=antigravity", wait_until="domcontentloaded", timeout=25000)
        narrow.wait_for_selector(".topbar, .nav-item", timeout=15000)
        time.sleep(0.9)
        overflow = narrow.evaluate("() => document.documentElement.scrollWidth > window.innerWidth + 2")
        report["checks"]["narrow430NoHorizontalOverflow"] = not overflow
        shot5 = os.path.join(out_dir, "05_desktop_narrow_430.png")
        narrow.screenshot(path=shot5)
        report["screenshots"].append({"path": shot5, "label": "430px 侧栏窄屏视图"})
        narrow.close()
    else:
        idx = 1
        for vp in viewports:
            page = browser.new_page(viewport={"width": int(vp["width"]), "height": int(vp["height"])})
            tag = vp["tag"]
            page.on("pageerror", lambda e, t=tag: report["pageErrors"].append(f"{t}:{e}"))
            page.on("console", lambda m, t=tag: report["consoleErrors"].append(f"{t}:{m.text}") if m.type == "error" else None)
            for target_url in urls:
                parsed = urlparse(target_url)
                page.goto(target_url, wait_until="domcontentloaded", timeout=25000)
                time.sleep(0.8)
                overflow = page.evaluate("() => document.documentElement.scrollWidth > window.innerWidth + 2")
                check_key = f"noOverflow_{idx}_{tag}"
                report["checks"][check_key] = not overflow
                title = (page.title() or parsed.path or target_url).strip()
                fname = safe_slug(f"{parsed.path or 'index'}_{tag}", idx) + ".png"
                shot = os.path.join(out_dir, fname)
                page.screenshot(path=shot)
                report["screenshots"].append({"path": shot, "label": f"{title} ({tag})"})
                idx += 1
            page.close()
    browser.close()

report["ok"] = (len(report["pageErrors"]) == 0) and (len(report["consoleErrors"]) == 0) and all(bool(v) for v in report["checks"].values())
print(json.dumps(report, ensure_ascii=False))
`;
  writeFileSync(scriptPath, pyCode, "utf8");
  try {
    const r = spawnSync(py.cmd, [...py.prefix, scriptPath, payloadPath], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 90_000,
    });
    const raw = String(r.stdout || "").trim();
    const lastLine = raw.split(/\r?\n/).filter(Boolean).pop() || "";
    try {
      return JSON.parse(lastLine);
    } catch {
      return {
        ok: false,
        error: `浏览器真屏脚本执行异常（exit ${r.status}）：${String(r.stderr || raw).slice(0, 400)}`,
        screenshots: [],
      };
    }
  } finally {
    try { rmSync(scriptPath, { force: true }); } catch {}
    try { rmSync(payloadPath, { force: true }); } catch {}
  }
}

function collectArtifactImages({ artifactsDirs, images, maxImages, workspace, outDir }) {
  const collected = [];
  const seen = new Set();
  const pushImg = (absPath) => {
    const norm = resolve(absPath);
    if (seen.has(norm.toLowerCase()) || !existsSync(norm)) return;
    const st = statSync(norm);
    if (!st.isFile() || st.size === 0) return;
    if (!IMAGE_EXTS.has(extname(norm).toLowerCase())) return;
    seen.add(norm.toLowerCase());
    collected.push({ srcPath: norm, mtimeMs: st.mtimeMs });
  };
  for (const img of images || []) pushImg(img);
  for (const dir of artifactsDirs || []) {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
    const entries = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && IMAGE_EXTS.has(extname(e.name).toLowerCase()))
      .map((e) => join(dir, e.name))
      .sort((a, b) => a.localeCompare(b));
    for (const f of entries) pushImg(f);
  }
  if (collected.length === 0) {
    return { ok: true, skipped: true, screenshots: [] };
  }
  const picked = collected.slice(0, maxImages);
  mkdirSync(outDir, { recursive: true });
  const wsAbs = resolve(workspace);
  const screenshots = picked.map((item, idx) => {
    const rel = relative(wsAbs, item.srcPath);
    const insideWs = rel && !rel.startsWith("..") && !isAbsolute(rel);
    let finalPath = item.srcPath;
    if (!insideWs) {
      finalPath = join(outDir, `artifact_${String(idx + 1).padStart(2, "0")}_${basename(item.srcPath)}`);
      copyFileSync(item.srcPath, finalPath);
    }
    return { path: finalPath, label: basename(item.srcPath) };
  });
  return { ok: true, skipped: false, count: screenshots.length, screenshots };
}

function findAndroidTools() {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(process.env.LOCALAPPDATA || "", "Android", "Sdk");
  const exe = process.platform === "win32" ? ".exe" : "";
  const adb = join(sdk, "platform-tools", `adb${exe}`);
  const emulator = join(sdk, "emulator", `emulator${exe}`);
  return {
    sdk,
    adb: existsSync(adb) ? adb : "",
    emulator: existsSync(emulator) ? emulator : "",
  };
}

function listConnectedAdbDevices(adb) {
  if (!adb) return [];
  const r = spawnSync(adb, ["devices"], { encoding: "utf8", windowsHide: true, timeout: 10_000 });
  if (r.status !== 0) return [];
  return String(r.stdout || "")
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => /\tdevice$/.test(line))
    .map((line) => line.split(/\s+/)[0]);
}

function captureAdbScreenshot(adb, serial, localPath) {
  const remotePath = `/sdcard/exo_qa_${Date.now()}.png`;
  const r1 = spawnSync(adb, ["-s", serial, "shell", "screencap", "-p", remotePath], { windowsHide: true, timeout: 15_000 });
  if (r1.status !== 0) return false;
  const r2 = spawnSync(adb, ["-s", serial, "pull", remotePath, localPath], { windowsHide: true, timeout: 15_000 });
  spawnSync(adb, ["-s", serial, "shell", "rm", "-f", remotePath], { windowsHide: true, timeout: 5_000 });
  return r2.status === 0 && existsSync(localPath) && statSync(localPath).size > 1024;
}

function runAndroidRealScreenQa({ androidApk, androidPkg, androidActivity, avd, outDir }) {
  if (!androidApk && !androidPkg && !avd) {
    return { ok: true, skipped: true, reason: "not_requested", screenshots: [] };
  }
  const tools = findAndroidTools();
  if (!tools.adb) {
    return { ok: true, skipped: true, reason: "no_adb", message: "未检测到本机 ADB，跳过安卓真屏项。", screenshots: [] };
  }
  const existing = listConnectedAdbDevices(tools.adb);
  let serial = existing[0] || "";
  let launchedEmu = false;
  let emuProc = null;

  try {
    if (!serial && avd && tools.emulator) {
      emuProc = spawn(tools.emulator, ["-avd", avd, "-no-audio", "-no-boot-anim", "-no-snapshot-save", "-gpu", "swiftshader_indirect"], {
        stdio: "ignore",
        detached: true,
        windowsHide: true,
      });
      emuProc.unref();
      launchedEmu = true;
      const deadline = Date.now() + 90_000;
      while (Date.now() < deadline) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
        const devs = listConnectedAdbDevices(tools.adb);
        if (devs.length > 0) {
          const boot = spawnSync(tools.adb, ["-s", devs[0], "shell", "getprop", "sys.boot_completed"], {
            encoding: "utf8",
            windowsHide: true,
            timeout: 5_000,
          });
          if (String(boot.stdout || "").trim() === "1") {
            serial = devs[0];
            break;
          }
        }
      }
    }

    if (!serial) {
      return {
        ok: true,
        skipped: true,
        reason: launchedEmu ? "emulator_boot_timeout" : "no_connected_device",
        message: launchedEmu ? `模拟器 ${avd} 启动超时，未执行安卓实屏抓图。` : "当前无已连接 ADB 真机或模拟器，跳过安卓实屏项。",
        screenshots: [],
      };
    }

    mkdirSync(outDir, { recursive: true });
    const shots = [];
    if (androidApk && existsSync(androidApk)) {
      const ins = spawnSync(tools.adb, ["-s", serial, "install", "-r", androidApk], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 60_000,
      });
      if (ins.status !== 0) {
        return { ok: false, serial, error: `APK 安装失败：${String(ins.stderr || ins.stdout).slice(0, 300)}`, screenshots: [] };
      }
    }
    if (androidPkg) {
      spawnSync(tools.adb, ["-s", serial, "shell", "am", "force-stop", androidPkg], { windowsHide: true, timeout: 8_000 });
      spawnSync(tools.adb, ["-s", serial, "shell", "am", "start", "-n", `${androidPkg}/${androidActivity}`], { windowsHide: true, timeout: 10_000 });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3500);
    }
    const shotHome = join(outDir, "android_screen_01.png");
    if (captureAdbScreenshot(tools.adb, serial, shotHome)) {
      shots.push({ path: shotHome, label: `安卓真屏截图 (${serial})` });
    }
    return {
      ok: shots.length > 0,
      skipped: false,
      serial,
      installedApk: Boolean(androidApk && existsSync(androidApk)),
      screenshots: shots,
    };
  } finally {
    if (launchedEmu && serial && tools.adb) {
      try { spawnSync(tools.adb, ["-s", serial, "emu", "kill"], { windowsHide: true, timeout: 8_000 }); } catch {}
    } else if (launchedEmu && emuProc?.pid) {
      try { process.kill(emuProc.pid); } catch {}
    }
  }
}

async function registerGalleryPreview({ origin, workspace, label, screenshots, outDir }) {
  if (!screenshots || screenshots.length === 0) return { ok: false, skipped: true };
  const wsAbs = resolve(workspace);
  const items = screenshots.map((s, idx) => {
    const abs = resolve(s.path);
    const relRaw = relative(wsAbs, abs);
    let finalRel = relRaw;
    if (!relRaw || relRaw.startsWith("..") || isAbsolute(relRaw)) {
      mkdirSync(outDir, { recursive: true });
      const copied = join(outDir, `gallery_${String(idx + 1).padStart(2, "0")}_${basename(abs)}`);
      copyFileSync(abs, copied);
      finalRel = relative(wsAbs, copied);
    }
    return {
      path: finalRel.replace(/\\/g, "/"),
      label: s.label || basename(abs),
    };
  });

  try {
    const res = await fetch(`${origin}/api/workbench-v2/tool`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        tool: "wb_plan",
        workspaceDir: wsAbs,
        args: {
          action: "preview",
          op: "register",
          kind: "images",
          filePath: items[0].path,
          label,
          autoSwitch: true,
          items,
        },
      }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      ok: Boolean(res.ok && data?.ok !== false),
      status: res.status,
      versionId: data?.versionId || data?.data?.versionId || data?.preview?.versionId || data?.result?.versionId || "",
      previewUrl: data?.previewUrl || data?.data?.previewUrl || data?.preview?.previewUrl || data?.result?.previewUrl || "",
      data,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log([
      "用法: node scripts/exo-delivery-qa.mjs [选项]（面向任意大工程的通用验货与沙盘入画零件）",
      "  --workspace <dir>         目标项目绝对路径（默认当前目录）",
      "  --origin <url>            外骨骼本机中枢地址（默认 http://127.0.0.1:18956，仅允许回环）",
      "  --verify-cmd <cmd>        可选：本项目自动化测试/构建/渲染硬门禁命令",
      "  --url <url>               可选（可多次传）：任意 Web/桌面页面的真屏巡检地址",
      "  --viewports <WxH,...>     可选：浏览器真屏尺寸列表，默认 1440x900（例如 1440x900,430x880）",
      "  --artifacts-dir <dir>     可选（可多次传）：科研/绘图/PPT/谱图等渲染产物图像目录，批量冻结入沙盘画廊",
      "  --image <path>            可选（可多次传）：单张产物图片路径，加入沙盘画廊",
      "  --max-images <n>          最多收入沙盘画廊的图片张数（默认 24）",
      "  --android-apk <path>      可选：要安装实测的 Android APK 路径",
      "  --android-pkg <pkg>       可选：要拉起验屏的 Android 应用包名",
      "  --android-activity <act>  可选：Android 入口 Activity（默认 .MainActivity）",
      "  --avd <name>              可选：无真机时临时拉起的 AVD 模拟器名（测完自动关闭并清理）",
      "  --preset exoskeleton      可选：执行外骨骼内置宽窄双屏 4 页面巡检",
      "  --out-dir <dir>           真屏截图与沙盘副本输出目录",
      "  --preview-label <text>    外骨骼沙盘预览画廊标题",
      "  --no-preview              仅输出本地截图与报告，不登记到外骨骼沙盘画廊",
    ].join("\n"));
    return;
  }

  const origin = assertLoopbackOrigin(opts.origin);
  const startedAt = new Date().toISOString();

  let health = null;
  if (opts.registerPreview || opts.preset === "exoskeleton") {
    try {
      const r = await fetch(`${origin}/health`);
      health = await r.json();
    } catch (err) {
      console.log(JSON.stringify({ ok: false, stage: "health", error: `外骨骼中枢 ${origin} 不可达：${err.message}` }, null, 2));
      process.exitCode = 1;
      return;
    }
  }

  const verify = runProjectVerifyCmd({ cmd: opts.verifyCmd, workspace: opts.workspace });
  const web = runBrowserQa({
    mode: opts.preset,
    origin,
    workspace: opts.workspace,
    urls: opts.urls,
    viewports: parseViewports(opts.viewports),
    outDir: opts.outDir,
  });
  const artifacts = collectArtifactImages({
    artifactsDirs: opts.artifactsDirs,
    images: opts.images,
    maxImages: opts.maxImages,
    workspace: opts.workspace,
    outDir: opts.outDir,
  });
  const android = opts.skipAndroid
    ? { ok: true, skipped: true, screenshots: [] }
    : runAndroidRealScreenQa({
      androidApk: opts.androidApk,
      androidPkg: opts.androidPkg,
      androidActivity: opts.androidActivity,
      avd: opts.avd,
      outDir: opts.outDir,
    });

  const allScreenshots = [
    ...(web.screenshots || []),
    ...(artifacts.screenshots || []),
    ...(android.screenshots || []),
  ];

  const preview = opts.registerPreview && allScreenshots.length > 0
    ? await registerGalleryPreview({
      origin,
      workspace: opts.workspace,
      label: opts.previewLabel,
      screenshots: allScreenshots,
      outDir: opts.outDir,
    })
    : { ok: true, skipped: true };

  if (!android.skipped && opts.avd && health?.ok) {
    await fetch(`${origin}/api/exoskeleton/mobile/relay/devices/prune`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }).catch(() => {});
  }

  const overallOk = Boolean(verify.ok) && Boolean(web.ok) && Boolean(artifacts.ok) && Boolean(android.ok) && (preview.skipped || Boolean(preview.ok));
  const summary = {
    ok: overallOk,
    startedAt,
    finishedAt: new Date().toISOString(),
    origin,
    workspace: opts.workspace,
    outDir: opts.outDir,
    ...(health ? { health: { version: health?.version, uiBuildId: health?.uiBuildId } } : {}),
    verify,
    web,
    artifacts,
    android,
    screenshotCount: allScreenshots.length,
    preview,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!overallOk) process.exitCode = 1;
}

const isDirect = Boolean(process.argv[1] && resolve(process.argv[1]).toLowerCase() === resolve(fileURLToPath(import.meta.url)).toLowerCase());
if (isDirect) {
  main().catch((err) => {
    console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    process.exitCode = 1;
  });
}
