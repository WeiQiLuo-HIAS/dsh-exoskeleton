import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const SHELL_ROOT = path.resolve(SRC_DIR, "..");
const REPO_ROOT = path.resolve(SHELL_ROOT, "..", "..");
const ENTRY_JS = path.join(SRC_DIR, "bridge.js");
const OUT_HTML = path.join(SHELL_ROOT, "ui", "app.html");
const STANDALONE_UI_PATH = path.join(REPO_ROOT, "daemon", "standalone-ui.mjs");
const PKG_PATH = path.join(REPO_ROOT, "package.json");

const nodeModuleDirs = [
  path.join(SRC_DIR, "node_modules"),
  path.join(REPO_ROOT, "node_modules"),
].filter((dir) => fs.existsSync(dir));

function loadEsbuild() {
  for (const dir of nodeModuleDirs) {
    const candidate = path.join(dir, "esbuild");
    if (fs.existsSync(candidate)) {
      const req = createRequire(path.join(dir, "_anchor.js"));
      return req("esbuild");
    }
  }
  throw new Error("未找到 esbuild，请先在仓库根目录或 ui-src 目录执行 npm install。");
}

const esbuild = loadEsbuild();
const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
const { renderStandaloneHtml } = await import(pathToFileURL(STANDALONE_UI_PATH).href);

const result = await esbuild.build({
  entryPoints: [ENTRY_JS],
  bundle: true,
  minify: true,
  charset: "utf8",
  format: "iife",
  target: ["es2020"],
  write: false,
  nodePaths: nodeModuleDirs,
});

const bridgeScriptCode = result.outputFiles[0].text;
const finalHtml = renderStandaloneHtml({
  version: String(pkg.version || "0.7.0"),
  apiPrefix: "/api/workbench-v2",
  embeddedHost: "antigravity",
  bridgeScriptCode,
});

const bytes = Buffer.byteLength(finalHtml, "utf8");
if (bytes >= 10 * 1024 * 1024) {
  throw new Error(`产物超过 10 MiB 限制（${bytes} bytes）`);
}

fs.mkdirSync(path.dirname(OUT_HTML), { recursive: true });
fs.writeFileSync(OUT_HTML, finalHtml, "utf8");
console.log(`Built ${OUT_HTML} (${(bytes / 1024).toFixed(1)} KB) from single-source daemon/standalone-ui.mjs + bridge.js`);
