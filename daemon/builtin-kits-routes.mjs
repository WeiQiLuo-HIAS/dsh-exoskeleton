/**
 * Offline Built-in Kits & Local De-AI Slop Checker Routes (`daemon/builtin-kits-routes.mjs`).
 *
 * Exposes all bundled offline teaching kits (academic de-AI writing kit, acoustic tuning workflow, etc.)
 * straight from the installed package so users without VPN/GitHub access can read guides, run local
 * deterministic de-AI checks, and install workflow templates completely offline.
 * Pure Node ESM, zero external dependencies, <= 240 LOC.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAX_TEXT_CHARS = 120_000;

function buildCatalog(pkgRoot) {
  const candidates = [
    {
      id: "academic-writing-kit",
      title: "论文与答辩去 AI 味儿教具",
      summary: "免联网直接读完 5 篇论文/答辩去 AI 味实战教程，支持粘贴正文秒测常见套话与句式毛病，还能一键导入循环改稿流程。",
      offlineReady: true,
      hasSlopChecker: true,
      workflowFile: "shells/examples/workflows/academic-polishing-loop.json",
      aiPrompt: "请读取外骨骼内置的论文去 AI 味儿教具（shells/ACADEMIC_WRITING_KIT.md 与 shells/examples/academic-writing-kit/），帮我按里面的方法把下面这段学术文字改成自然、克制、像人写出来的版本，并说明改掉了哪些 AI 套话：",
      docs: [
        { id: "overview", title: "快速上手总览", file: "shells/ACADEMIC_WRITING_KIT.md" },
        { id: "prose", title: "01 · 论文正文去 AI 味方法", file: "shells/examples/academic-writing-kit/guides/01_academic-prose-de-ai.md" },
        { id: "ppt", title: "02 · 答辩 PPT 与口语讲稿去 AI 味", file: "shells/examples/academic-writing-kit/guides/02_defense-ppt-and-script-de-ai.md" },
        { id: "baseline", title: "03 · 建立自己的写作风格基线", file: "shells/examples/academic-writing-kit/guides/03_build-your-own-style-baseline.md" },
        { id: "case", title: "04 · 改前改后真实对照案例", file: "shells/examples/academic-writing-kit/guides/04_before-and-after-case-study.md" },
      ],
    },
    {
      id: "acoustic-tuning-kit",
      title: "房间或耳机音场循环调校教具",
      summary: "把反复调参、试听确认、每轮自动留原件备份和一键退回上一版做成可复用的循环流程。",
      offlineReady: true,
      hasSlopChecker: false,
      workflowFile: "shells/examples/workflows/acoustic-tuning-loop.json",
      aiPrompt: "参考外骨骼内置的 shells/WORKFLOW_KIT.md 与 shells/examples/workflows/acoustic-tuning-loop.json，帮我把我的音场/参数反复微调流程搭好，每轮改前自动留原件，调歪了能一键退回上一版。",
      docs: [
        { id: "workflow-guide", title: "自定义循环流程指南", file: "shells/WORKFLOW_KIT.md" },
        { id: "template-json", title: "音场循环调校模板（JSON）", file: "shells/examples/workflows/acoustic-tuning-loop.json" },
      ],
    },
  ];

  return candidates
    .map((kit) => {
      const docs = kit.docs.filter((d) => existsSync(join(pkgRoot, d.file)));
      const workflowExists = Boolean(kit.workflowFile && existsSync(join(pkgRoot, kit.workflowFile)));
      const checkerPath = join(pkgRoot, "shells", "examples", "academic-writing-kit", "scripts", "check-ai-slop.mjs");
      return {
        ...kit,
        docs,
        hasWorkflow: workflowExists,
        hasSlopChecker: kit.hasSlopChecker && existsSync(checkerPath),
        checkerPath: kit.hasSlopChecker && existsSync(checkerPath) ? checkerPath : "",
      };
    })
    .filter((kit) => kit.docs.length > 0);
}

function groupWordHits(rawHits) {
  if (!Array.isArray(rawHits) || rawHits.length === 0) return [];
  const counts = new Map();
  for (const h of rawHits) {
    const word = typeof h?.word === "string" ? h.word.trim() : "";
    if (!word) continue;
    const add = typeof h?.count === "number" && h.count > 0 ? h.count : 1;
    counts.set(word, (counts.get(word) || 0) + add);
  }
  return [...counts.entries()].map(([word, count]) => ({ word, count }));
}

function summarizeSlopReport(res) {
  const m = res?.metrics || {};
  const f = res?.findings || {};
  const charCount = m.totalChars ?? m.charCount ?? 0;
  const issueCount = m.issueCount || 0;
  const lines = [];
  lines.push(`共检查 ${charCount} 字（${m.paragraphCount || 0} 段），发现 ${issueCount} 处明显 AI 味或排版毛病。`);
  const tier1 = groupWordHits(f.tier1SlopHits || f.tier1Hits);
  if (tier1.length > 0) {
    lines.push(`高频套话：${tier1.map((h) => `「${h.word}」(${h.count}次)`).join("、")}`);
  }
  const trans = groupWordHits(f.translationeseHits);
  if (trans.length > 0) {
    lines.push(`翻译腔连接词：${trans.map((h) => `「${h.word}」(${h.count}次)`).join("、")}`);
  }
  const mech = Array.isArray(f.mechStarterHits) ? f.mechStarterHits : (Array.isArray(f.mechParaHits) ? f.mechParaHits : []);
  if (mech.length > 0) {
    lines.push(`机械段首开头：${mech.map((h) => (h.paraIndex ? `第${h.paraIndex}段` : `第${h.line || 1}行`) + `「${h.starter}」`).join("、")}`);
  }
  if (Array.isArray(f.rhythmWarnings) && f.rhythmWarnings.length > 0) {
    lines.push(`节奏提醒：${f.rhythmWarnings.join("；")}`);
  }
  const fmtBits = [];
  if (Array.isArray(f.emDashHits) && f.emDashHits.length > 0) fmtBits.push(`双破折号 ${f.emDashHits.length} 处`);
  if (Array.isArray(f.longParenHits) && f.longParenHits.length > 0) fmtBits.push(`长解释括号 ${f.longParenHits.length} 处`);
  if (Array.isArray(f.exclamationHits) && f.exclamationHits.length > 0) fmtBits.push(`正文感叹号 ${f.exclamationHits.length} 处`);
  if (Array.isArray(f.longParagraphs) && f.longParagraphs.length > 0) fmtBits.push(`超长段落 ${f.longParagraphs.length} 段`);
  if (Array.isArray(f.longSentences) && f.longSentences.length > 0) fmtBits.push(`超长句 ${f.longSentences.length} 句`);
  if (fmtBits.length > 0) lines.push(`排版与句长提醒：${fmtBits.join("、")}`);
  if (f.boldOverload) {
    lines.push(`加粗偏多（每千字 ${m.boldDensityPerK || 0} 处），学术正文建议减少加粗。`);
  }
  if (issueCount === 0 && mech.length === 0) {
    lines.push("未检出明显字面套话和排版毛病，读起来已经比较自然。");
  }
  return lines.join("\n");
}

export function mountBuiltinKitsRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountBuiltinKitsRoutes requires WebServer.register()");
  }
  const pkgRoot = opts.pkgRoot ? resolve(opts.pkgRoot) : DEFAULT_PKG_ROOT;
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const readJsonBody = opts.readJsonBody;
  const sendJson = opts.sendJson;
  const invokeOrganCall = typeof opts.invokeOrganCall === "function" ? opts.invokeOrganCall : null;

  let cachedAnalyzer = null;
  async function loadAnalyzer(checkerPath) {
    if (cachedAnalyzer) return cachedAnalyzer;
    const mod = await import(pathToFileURL(checkerPath).href);
    if (typeof mod?.analyzeText !== "function") throw new Error("离线检测脚本缺少分析入口");
    cachedAnalyzer = mod.analyzeText;
    return cachedAnalyzer;
  }

  const disposers = [
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/desktop/kits",
      auth: "anonymous",
      handler: (req, res) => {
        const g = checkAccess(req);
        if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader?.("allow", "GET");
          sendJson(res, 405, { ok: false, error: "仅支持 GET" });
          return;
        }
        const kits = buildCatalog(pkgRoot).map(({ checkerPath, workflowFile, ...pub }) => pub);
        sendJson(res, 200, { ok: true, count: kits.length, kits });
      },
    }),

    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/desktop/kits/doc",
      auth: "anonymous",
      handler: (req, res) => {
        const g = checkAccess(req);
        if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader?.("allow", "GET");
          sendJson(res, 405, { ok: false, error: "仅支持 GET" });
          return;
        }
        const url = new URL(req.url || "/", "http://127.0.0.1");
        const kitId = (url.searchParams.get("kit") || "").trim();
        const docId = (url.searchParams.get("doc") || "").trim();
        const kit = buildCatalog(pkgRoot).find((k) => k.id === kitId);
        if (!kit) { sendJson(res, 404, { ok: false, error: "未找到对应内置教具" }); return; }
        const doc = docId ? kit.docs.find((d) => d.id === docId) : kit.docs[0];
        if (!doc) { sendJson(res, 404, { ok: false, error: "未找到对应教具文档" }); return; }
        const absPath = join(pkgRoot, doc.file);
        const content = readFileSync(absPath, "utf8");
        sendJson(res, 200, {
          ok: true,
          kitId: kit.id,
          kitTitle: kit.title,
          docId: doc.id,
          docTitle: doc.title,
          relativePath: doc.file,
          aiPrompt: kit.aiPrompt,
          content,
        });
      },
    }),

    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/desktop/kits/check-slop",
      auth: "anonymous",
      handler: async (req, res) => {
        const g = checkAccess(req);
        if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "POST") {
          res.setHeader?.("allow", "POST");
          sendJson(res, 405, { ok: false, error: "仅支持 POST" });
          return;
        }
        let body;
        try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
        const text = typeof body?.text === "string" ? body.text : "";
        if (!text.trim()) { sendJson(res, 400, { ok: false, error: "请先粘贴一段需要检查的中文段落" }); return; }
        if (text.length > MAX_TEXT_CHARS) { sendJson(res, 400, { ok: false, error: "单次检查文本过长，请分段粘贴（12 万字以内）" }); return; }
        const genreRaw = typeof body?.genre === "string" ? body.genre.trim().toLowerCase() : "prose";
        const genre = genreRaw === "script" || genreRaw === "record" ? genreRaw : "prose";
        const kit = buildCatalog(pkgRoot).find((k) => k.id === "academic-writing-kit");
        if (!kit?.checkerPath) { sendJson(res, 404, { ok: false, error: "当前安装包未附带离线检测脚本" }); return; }
        try {
          const analyze = await loadAnalyzer(kit.checkerPath);
          const result = analyze(text, { genre });
          sendJson(res, 200, { ok: true, genre, summary: summarizeSlopReport(result), result });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      },
    }),

    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/desktop/kits/install-workflow",
      auth: "anonymous",
      handler: async (req, res) => {
        const g = checkAccess(req);
        if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "POST") {
          res.setHeader?.("allow", "POST");
          sendJson(res, 405, { ok: false, error: "仅支持 POST" });
          return;
        }
        let body;
        try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
        const kitId = typeof body?.kitId === "string" ? body.kitId.trim() : "";
        const kit = buildCatalog(pkgRoot).find((k) => k.id === kitId);
        if (!kit || !kit.hasWorkflow || !kit.workflowFile) {
          sendJson(res, 404, { ok: false, error: "未找到该教具配套的流程模板" });
          return;
        }
        if (!invokeOrganCall) {
          sendJson(res, 503, { ok: false, error: "循环流程模块当前不可用" });
          return;
        }
        try {
          const def = JSON.parse(readFileSync(join(pkgRoot, kit.workflowFile), "utf8"));
          const out = await invokeOrganCall({ organId: "workflow-loop", action: "define", args: { definition: def } });
          sendJson(res, 200, {
            ok: out?.ok !== false,
            kitId: kit.id,
            workflowId: def.id,
            title: def.title || kit.title,
            message: `已将「${def.title || kit.title}」导入本机流程库，改稿前会自动留原件备份。`,
            data: out?.data ?? out,
          });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      },
    }),
  ];

  return {
    dispose() {
      while (disposers.length) {
        try { disposers.pop()?.(); } catch { /* ignore */ }
      }
    },
  };
}
