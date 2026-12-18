import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const SHELL_ROOT = path.resolve(SRC_DIR, "..");
const REPO_ROOT = path.resolve(SHELL_ROOT, "..", "..");
const ENTRY_JS = path.join(SRC_DIR, "app.js");
const TEMPLATE_HTML = path.join(SRC_DIR, "template.html");
const OUT_HTML = path.join(SHELL_ROOT, "ui", "app.html");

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

const result = await esbuild.build({
  entryPoints: [ENTRY_JS],
  bundle: true,
  minify: true,
  charset: "utf8",
  format: "esm",
  target: ["es2020"],
  write: false,
  nodePaths: nodeModuleDirs,
});

const bundleCode = result.outputFiles[0].text.replaceAll("</script>", "<\\/script>");
const template = fs.readFileSync(TEMPLATE_HTML, "utf8");
const placeholder = "/*__EXOSKELETON_APP_BUNDLE__*/";
if (!template.includes(placeholder)) {
  throw new Error(`template.html 缺少占位符 ${placeholder}`);
}
const finalHtml = template.replace(placeholder, () => bundleCode);
const bytes = Buffer.byteLength(finalHtml, "utf8");
if (bytes >= 10 * 1024 * 1024) {
  throw new Error(`产物超过 10 MiB 限制（${bytes} bytes）`);
}

fs.mkdirSync(path.dirname(OUT_HTML), { recursive: true });
fs.writeFileSync(OUT_HTML, finalHtml, "utf8");
console.log(`Built ${OUT_HTML} (${(bytes / 1024).toFixed(1)} KB)`);
