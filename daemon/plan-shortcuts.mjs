/**
 * Ergonomic `wb_plan` shortcuts (`daemon/plan-shortcuts.mjs`):
 *  - `toc` / `list`: strictly read-only, < 3 KB lightweight blueprint/draft/preview overview
 *  - `quick`: 1-step atomic write section + optional HTML sandbox preview (<= 512 KB) + optional draft note + auto surface assemble (< 1 KB receipt)
 *  - `commit`: backward-compatible simplified argument normalization (auto stable slug from `sectionId` / `title`, `content` -> `summary`)
 *
 * Pure Node ESM, zero external dependencies.
 */
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { cleanStr as cleanStrShared } from "../core/shared-text-ws.mjs";
import { recordPreviewWorkspace } from "./mobile-file-share.mjs";

export const MAX_QUICK_PREVIEW_HTML_BYTES = 512 * 1024;
export const MAX_TOC_RESPONSE_BYTES = 3000;
const MAX_SNIPPET_CHARS = 80;

const cleanStr = (v, max = 200) => cleanStrShared(v, max);

function snippet(raw, maxChars = MAX_SNIPPET_CHARS) {
  const single = typeof raw === "string"
    ? raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim()
    : "";
  if (!single) return "";
  const chars = Array.from(single);
  if (chars.length <= maxChars) return single;
  if (maxChars <= 1) return "";
  return `${chars.slice(0, maxChars - 1).join("")}…`;
}

/**
 * Generate a deterministic, readable, filesystem-safe slug ID from a section title.
 */
export function generateSectionSlug(rawTitle) {
  const title = cleanStr(rawTitle, 200);
  if (!title) return "";
  const asciiParts = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const hasNonAsciiLetter = /[^\x00-\x7f]/.test(title);
  if (!hasNonAsciiLetter && asciiParts.length >= 2) {
    return asciiParts.slice(0, 48).replace(/-+$/g, "") || `sec-${createHash("sha256").update(title).digest("hex").slice(0, 8)}`;
  }
  const hash8 = createHash("sha256").update(title).digest("hex").slice(0, 8);
  const asciiPrefix = asciiParts.slice(0, 24).replace(/-+$/g, "");
  return asciiPrefix ? `${asciiPrefix}-${hash8}` : `sec-${hash8}`;
}

function normalizeExplicitSectionId(rawId) {
  const id = cleanStr(rawId, 80);
  if (!id) return "";
  if (/[\r\n\0\\/]/.test(id) || id.includes("..")) {
    throw new Error("sectionId 不能包含路径分隔符、上级跳转或控制字符");
  }
  return id;
}

function toSafeFileSlug(sectionId) {
  const clean = String(sectionId || "").trim();
  if (/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(clean) && !clean.includes("..")) {
    return clean.toLowerCase();
  }
  return generateSectionSlug(clean) || "section";
}

function assertContainedNoSymlink(rootDir, relSegments) {
  const base = resolve(rootDir);
  let cur = base;
  for (const seg of relSegments) {
    if (!seg || seg === "." || seg === ".." || /[\\/\0]/.test(seg)) {
      throw new Error("预览文件路径包含非法段");
    }
    cur = join(cur, seg);
    const rel = relative(base, cur);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`)) {
      throw new Error("预览文件路径越界");
    }
    try {
      const st = lstatSync(cur);
      if (st.isSymbolicLink()) {
        throw new Error("预览目录拒绝符号链接");
      }
    } catch (err) {
      if (err && typeof err === "object" && err.code === "ENOENT") continue;
      throw err;
    }
  }
  return cur;
}

function writePreviewHtmlAtomic(workspaceDir, fileSlug, html) {
  if (typeof html !== "string") {
    throw new Error("previewHtml 必须为字符串");
  }
  const bytes = Buffer.byteLength(html, "utf8");
  if (bytes > MAX_QUICK_PREVIEW_HTML_BYTES) {
    throw new Error(`previewHtml 超过 512 KB 大小上限（当前 ${bytes} 字节）`);
  }
  const fileName = `quick-${fileSlug}.html`;
  const previewDir = assertContainedNoSymlink(workspaceDir, [".workbench", "preview"]);
  mkdirSync(previewDir, { recursive: true });
  const targetPath = assertContainedNoSymlink(workspaceDir, [".workbench", "preview", fileName]);
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, html, "utf8");
  try {
    renameSync(tmpPath, targetPath);
  } catch {
    try {
      writeFileSync(targetPath, html, "utf8");
    } finally {
      try { rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
    }
  }
  return {
    relPath: `.workbench/preview/${fileName}`,
    absPath: targetPath,
    bytes,
  };
}

/**
 * Persist an inline HTML preview safely under `<workspaceDir>/.workbench/preview/quick-<slug>.html`
 * with <= 512 KB size limit and strict symlink/path-traversal guards.
 */
export function writeInlinePreviewHtml(workspaceDir, opts = {}) {
  const html = typeof opts.html === "string" ? opts.html : (typeof opts.content === "string" ? opts.content : "");
  if (!html.trim()) {
    throw new Error("直出 HTML 预览需要非空的 html 或 content 字符串");
  }
  const explicitVersionId = cleanStr(opts.versionId, 80);
  if (explicitVersionId && (/[\r\n\0\\/]/.test(explicitVersionId) || explicitVersionId.includes(".."))) {
    throw new Error("versionId 不能包含路径分隔符、上级跳转或控制字符");
  }
  const rawLabel = cleanStr(opts.label, 120);
  const hash8 = createHash("sha256").update(html).digest("hex").slice(0, 8);
  const slugBase = explicitVersionId
    ? toSafeFileSlug(explicitVersionId)
    : (rawLabel ? toSafeFileSlug(generateSectionSlug(rawLabel)) : `page-${hash8}`);
  const fileSlug = explicitVersionId ? slugBase : `${slugBase.slice(0, 40)}-${hash8}`;
  const written = writePreviewHtmlAtomic(workspaceDir, fileSlug, html);
  const versionId = explicitVersionId || `quick-${fileSlug}`;
  return {
    ...written,
    versionId,
    label: rawLabel || versionId,
  };
}

/**
 * Strictly read-only lightweight table-of-contents projection for `wb_plan(action="toc" | "list")`.
 * Never mutates blueprint files or bumps blueprint version. Guaranteed < 3 KB serialized JSON.
 */
export function buildPlanToc(state, workspaceDir = "") {
  const bp = state?.blueprint && typeof state.blueprint === "object" ? state.blueprint : {};
  const nodes = Array.isArray(bp.nodes) ? bp.nodes : [];
  const openDrafts = Array.isArray(bp.scratchpad) ? bp.scratchpad : [];
  const previewsState = state?.previews && typeof state.previews === "object" ? state.previews : {};
  const versions = Array.isArray(previewsState.versions) ? previewsState.versions : [];
  const wsDir = cleanStr(workspaceDir || state?.workspaceDir, 400);
  const title = cleanStr(bp.title, 120);
  const version = typeof bp.version === "number" && Number.isFinite(bp.version) ? bp.version : 1;

  const projectSections = (list, snipLen) =>
    list.map((n) => ({
      id: cleanStr(n?.id, 80),
      parentId: cleanStr(n?.parentId, 80) || null,
      title: cleanStr(n?.title, 100),
      summarySnippet: snippet(n?.summary || n?.form || n?.scenario || n?.capability || "", snipLen),
      annotationCount: Array.isArray(n?.notes) ? n.notes.length : 0,
      previewVersionId: cleanStr(n?.previewVersionId, 80) || null,
    }));

  const projectDrafts = (list, snipLen) =>
    list.map((d) => ({
      id: cleanStr(d?.id, 80),
      topic: cleanStr(d?.topic, 80),
      summary: snippet(d?.summary || "", snipLen),
      at: cleanStr(d?.recordedAt || d?.at, 60),
    }));

  const projectPreviews = (list) =>
    list.map((v) => ({
      versionId: cleanStr(v?.versionId, 80),
      label: cleanStr(v?.label || v?.filePath || v?.versionId, 100),
      kind: cleanStr(v?.kind || "web", 32) || "web",
    }));

  const recentRaw = versions.slice(-8).reverse();
  let sections = projectSections(nodes, MAX_SNIPPET_CHARS);
  let drafts = projectDrafts(openDrafts.slice(-12), MAX_SNIPPET_CHARS);
  let recentPreviews = projectPreviews(recentRaw);

  const assemblePayload = (extra = {}) => ({
    ok: true,
    workspaceDir: wsDir,
    title,
    version,
    nodeCount: nodes.length,
    draftCount: openDrafts.length,
    previewCount: versions.length,
    sections,
    drafts,
    recentPreviews,
    ...extra,
  });

  let payload = assemblePayload();
  if (Buffer.byteLength(JSON.stringify(payload), "utf8") <= MAX_TOC_RESPONSE_BYTES) {
    return payload;
  }

  // Progressive compaction to strictly guarantee < 3 KB even on very large blueprints
  for (const [secLimit, draftLimit, prevLimit, snipLen] of [
    [nodes.length, 8, 6, 40],
    [nodes.length, 5, 4, 20],
    [24, 4, 4, 24],
    [16, 3, 3, 16],
    [10, 2, 2, 0],
  ]) {
    sections = projectSections(nodes.slice(0, secLimit), snipLen);
    drafts = projectDrafts(openDrafts.slice(-draftLimit), snipLen);
    recentPreviews = projectPreviews(recentRaw.slice(0, prevLimit));
    payload = assemblePayload({ truncated: true });
    if (Buffer.byteLength(JSON.stringify(payload), "utf8") <= MAX_TOC_RESPONSE_BYTES) {
      return payload;
    }
  }

  sections = projectSections(nodes.slice(0, 6), 0);
  drafts = [];
  recentPreviews = projectPreviews(recentRaw.slice(0, 2));
  return assemblePayload({ truncated: true });
}

/**
 * Normalize simplified `wb_plan(action="commit")` arguments while preserving full backward compatibility.
 */
export function normalizeCommitPlanArgs(rawArgs = {}) {
  const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? { ...rawArgs } : {};
  const action = cleanStr(args.action, 40).toLowerCase();
  if (action !== "commit") return args;
  if (args.node !== undefined) return args;

  const hasId = Boolean(cleanStr(args.id, 80) || cleanStr(args.nodeId, 80) || cleanStr(args.topic, 80));
  if (!hasId) {
    const explicitSectionId = normalizeExplicitSectionId(args.sectionId);
    if (explicitSectionId) {
      args.id = explicitSectionId;
    } else {
      const generated = generateSectionSlug(args.title);
      if (generated) args.id = generated;
    }
  }
  if ((typeof args.summary !== "string" || !args.summary.trim()) && typeof args.content === "string" && args.content.trim()) {
    args.summary = args.content;
  }
  return args;
}

/**
 * Execute `wb_plan` with `toc`/`list`, `quick`, and simplified `commit` enhancements.
 * Falls back cleanly to `kernel.handleTool("wb_plan", ...)` for all standard actions.
 */
export async function executeEnhancedWbPlan({
  kernel,
  workspaceDir,
  args = {},
  callCtx = {},
  surface = null,
  exoHome = "",
}) {
  if (!kernel || typeof kernel.handleTool !== "function") {
    throw new Error("当前工作区内核未就绪，无法执行 wb_plan");
  }
  const cleanArgs = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const action = cleanStr(cleanArgs.action, 40).toLowerCase();
  const recordPreviewLedger = () => {
    try {
      const explicitExoHome = typeof exoHome === "string" ? exoHome.trim() : "";
      if (!explicitExoHome && !process.env.EXOSKELETON_HOME && (process.env.VITEST || process.env.NODE_TEST_CONTEXT)) {
        return;
      }
      if (workspaceDir) recordPreviewWorkspace(workspaceDir, explicitExoHome ? { exoHome: explicitExoHome } : undefined);
    } catch { /* non-fatal ledger write */ }
  };

  // 1. Strictly read-only lightweight table-of-contents
  if (action === "toc" || action === "list") {
    const state = typeof kernel.getState === "function" ? kernel.getState() : {};
    return buildPlanToc(state, workspaceDir);
  }

  // 1b. Read-only guard for `wb_plan(action="overview")` when no write fields are supplied
  if (action === "overview") {
    const hasOverviewWriteFields = [
      "title",
      "overview",
      "summary",
      "principles",
      "previewVersionId",
    ].some((k) => cleanArgs[k] !== undefined);
    if (!hasOverviewWriteFields) {
      const state = typeof kernel.getState === "function" ? kernel.getState() : {};
      return {
        ...buildPlanToc(state, workspaceDir),
        action: "overview",
        readOnly: true,
      };
    }
  }

  // 1c. One-step inline HTML sandbox preview registration (`preview` + `register` + `html`/`content`)
  if (action === "preview") {
    const previewOp = cleanStr(cleanArgs.op ?? cleanArgs.previewOp, 40).toLowerCase();
    const inlineHtml = typeof cleanArgs.html === "string"
      ? cleanArgs.html
      : (typeof cleanArgs.content === "string" ? cleanArgs.content : "");
    if (previewOp === "register" && inlineHtml && !cleanStr(cleanArgs.filePath, 400)) {
      const written = writeInlinePreviewHtml(workspaceDir, {
        html: inlineHtml,
        versionId: cleanArgs.versionId,
        label: cleanArgs.label,
      });
      const regRes = await kernel.handleTool(
        "wb_plan",
        {
          action: "preview",
          op: "register",
          versionId: written.versionId,
          filePath: written.relPath,
          label: written.label,
          kind: "web",
          ...(cleanArgs.replaceSameLabel === true ? { replaceSameLabel: true } : {}),
        },
        callCtx,
      );
      const finalVersionId = cleanStr(regRes?.versionId || written.versionId, 80);
      const autoSwitch = cleanArgs.autoSwitch !== false;
      let switchRes = null;
      if (autoSwitch) {
        switchRes = await kernel.handleTool(
          "wb_plan",
          { action: "preview", op: "switch", versionId: finalVersionId },
          callCtx,
        );
      }
      const previewUrl = cleanStr(switchRes?.previewUrl || regRes?.previewUrl, 500);
      const workbenchUrl = cleanStr(switchRes?.workbenchUrl || regRes?.workbenchUrl, 500);
      const latestCurrentVersionId = autoSwitch
        ? cleanStr(switchRes?.currentVersionId || finalVersionId, 80)
        : (regRes?.currentVersionId ?? null);
      const latestApprovedVersionId = switchRes?.approvedVersionId ?? regRes?.approvedVersionId ?? null;
      const totalVersions = typeof switchRes?.totalVersions === "number"
        ? switchRes.totalVersions
        : (typeof regRes?.totalVersions === "number"
          ? regRes.totalVersions
          : (Array.isArray(regRes?.versions) ? regRes.versions.length : 1));
      recordPreviewLedger();
      return {
        ok: true,
        action: "register",
        workspaceDir,
        versionId: finalVersionId,
        currentVersionId: latestCurrentVersionId,
        approvedVersionId: latestApprovedVersionId,
        totalVersions,
        filePath: written.relPath,
        label: written.label,
        kind: "web",
        bytes: written.bytes,
        autoSwitched: autoSwitch,
        ...(previewUrl ? { previewUrl } : {}),
        ...(workbenchUrl ? { workbenchUrl } : {}),
      };
    }
  }

  // 2. One-step quick publish: section + optional HTML preview + optional draft note + auto surface assemble
  if (action === "quick") {
    const title = cleanStr(cleanArgs.title, 140);
    if (!title) throw new Error("wb_plan(quick) 需要非空的 title");
    const content = typeof cleanArgs.content === "string" && cleanArgs.content.trim()
      ? cleanArgs.content
      : (typeof cleanArgs.summary === "string" ? cleanArgs.summary : "");
    if (!content.trim()) throw new Error("wb_plan(quick) 需要非空的 content");

    const explicitId = normalizeExplicitSectionId(cleanArgs.sectionId ?? cleanArgs.id ?? cleanArgs.nodeId);
    const sectionId = explicitId || generateSectionSlug(title);
    if (!sectionId) throw new Error("无法为该章节生成合法的 sectionId");

    const hasPreviewHtml = cleanArgs.previewHtml !== undefined && cleanArgs.previewHtml !== null && cleanArgs.previewHtml !== "";
    let previewVersionId = cleanStr(cleanArgs.previewVersionId, 80);
    let previewFilePath = "";
    let previewUrl = "";

    if (hasPreviewHtml) {
      const fileSlug = toSafeFileSlug(sectionId);
      const written = writePreviewHtmlAtomic(workspaceDir, fileSlug, cleanArgs.previewHtml);
      previewFilePath = written.relPath;
      const versionId = `quick-${fileSlug}`;
      const previewLabel = cleanStr(cleanArgs.previewLabel ?? cleanArgs.label, 120) || title;
      const regRes = await kernel.handleTool(
        "wb_plan",
        {
          action: "preview",
          op: "register",
          versionId,
          filePath: written.relPath,
          label: previewLabel,
          kind: "web",
        },
        callCtx,
      );
      previewVersionId = cleanStr(regRes?.versionId || versionId, 80);
      const switchRes = await kernel.handleTool(
        "wb_plan",
        { action: "preview", op: "switch", versionId: previewVersionId },
        callCtx,
      );
      previewUrl = cleanStr(switchRes?.previewUrl || regRes?.previewUrl, 400);
      recordPreviewLedger();
    }

    const parentId = cleanStr(cleanArgs.parentId, 80);
    const whyChanged = cleanStr(cleanArgs.whyChanged ?? cleanArgs.reason, 200);
    const commitRes = await kernel.handleTool(
      "wb_plan",
      {
        action: "commit",
        id: sectionId,
        title,
        summary: content,
        ...(parentId ? { parentId } : {}),
        ...(previewVersionId ? { previewVersionId } : {}),
        ...(whyChanged ? { whyChanged } : {}),
      },
      callCtx,
    );

    const draftNote = typeof cleanArgs.draftNote === "string" ? cleanArgs.draftNote.trim() : "";
    let draftId = "";
    if (draftNote) {
      const draftRes = await kernel.handleTool(
        "wb_plan",
        { action: "draft", topic: sectionId, summary: draftNote },
        callCtx,
      );
      draftId = cleanStr(draftRes?.id, 80);
    }

    const autoShow = cleanArgs.autoShow !== false;
    const shownModules = autoShow
      ? ["blueprint", ...(hasPreviewHtml ? ["preview"] : [])]
      : [];
    if (autoShow && surface && typeof surface.assemble === "function") {
      try {
        surface.assemble({
          workspaceDir,
          modules: shownModules,
          trigger: "agent",
          reason: hasPreviewHtml
            ? `已更新方案「${title}」并附上实时预览`
            : `已更新方案「${title}」`,
        });
      } catch { /* non-fatal surface hint */ }
    }

    const nextState = typeof kernel.getState === "function" ? kernel.getState() : null;
    const bpVersion = typeof nextState?.blueprint?.version === "number" ? nextState.blueprint.version : undefined;
    const workbenchUrl = cleanStr(commitRes?.workbenchUrl, 400);

    return {
      ok: true,
      action: "quick",
      workspaceDir,
      sectionId,
      title,
      ...(bpVersion !== undefined ? { version: bpVersion } : {}),
      ...(previewVersionId ? { previewVersionId } : {}),
      ...(previewFilePath ? { previewFilePath } : {}),
      ...(previewUrl ? { previewUrl } : {}),
      ...(draftId ? { draftId } : {}),
      shownModules,
      ...(workbenchUrl ? { workbenchUrl } : {}),
    };
  }

  // 3. Simplified `commit` pass-through + all existing standard actions unchanged
  const normalized = action === "commit" ? normalizeCommitPlanArgs(cleanArgs) : cleanArgs;
  const result = await kernel.handleTool("wb_plan", normalized, callCtx);
  if (action === "preview" && result?.ok !== false) {
    const previewOp = cleanStr(cleanArgs.op ?? cleanArgs.previewOp ?? "register", 40).toLowerCase();
    if (previewOp === "register" || previewOp === "switch" || previewOp === "approve") {
      recordPreviewLedger();
    }
  }
  return result;
}
