/**
 * Per-Space Surface Recipe Engine (`daemon/space-recipe.mjs`).
 *
 * Manages both:
 *  1. Real disk project spaces (discovered from visible workspaces):
 *     - Persists recipes to `<workspaceDir>/.workbench/surface-recipe.json` ONLY on explicit save/update.
 *     - Read-only listing NEVER writes or pollutes user project directories.
 *     - When no saved recipe exists, infers a clean default from real project signals
 *       (e.g. `.workbench/blueprint.json` or `.git` -> `research_dev`, empty/no-data folder -> `blank`
 *       with zero empty-ticket clutter).
 *  2. User-created topic / lifestyle spaces (no local code folder required):
 *     - Persists metadata + recipes atomically to `<exoHome>/spaces/spaces-registry.json`.
 *     - Supports deleting topic spaces ONLY (never touches or deletes real disk project directories).
 *
 * Pure Node ESM, zero external dependencies.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { atomicWriteJson, readJsonSafe as readJsonSafeRaw } from "../core/shared-fs.mjs";
import { readJsonBody as readJsonBodyShared, sendJson as sendJsonDefault } from "../core/shared-http.mjs";
import {
  filterHumanVisibleWorkspaces,
  resolveHumanProjectName,
  workspacePathKey,
} from "./workspace-display.mjs";

const MAX_BODY_BYTES = 512 * 1024;
const SAFE_TOKEN_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/;
const SAFE_SPACE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
let atomicSeq = 0;

export const SPACE_RECIPE_TEMPLATES = Object.freeze({
  research_dev: Object.freeze({
    id: "research_dev",
    name: "研发多 AI 协作",
    icon: "code",
    summary: "适合代码开发与工程协作：群聊、活蓝图、成品预览加待拍板/进度/快照随行卡。",
    views: Object.freeze(["chat", "blueprint", "preview"]),
    widgets: Object.freeze(["decisions", "progress", "snapshots", "preview_card"]),
    defaultBudgetLimitYuan: null,
    defaultPersonaNotes: "",
  }),
  cyber_pet: Object.freeze({
    id: "cyber_pet",
    name: "赛博养搭子",
    icon: "spark",
    summary: "适合纯聊天、日常陪伴或自主巡航搭子：纯净对话流配巡航小窗、人设梗本与零花钱预算看守。",
    views: Object.freeze(["chat"]),
    widgets: Object.freeze(["autonomous_watch", "persona_notes", "budget_guard"]),
    defaultBudgetLimitYuan: null,
    defaultPersonaNotes: "",
  }),
  geek_maker: Object.freeze({
    id: "geek_maker",
    name: "硬件与极客扩展",
    icon: "wrench",
    summary: "适合硬件联调、实验装置或自研插件空间：群聊、开放扩展大屏标签与遥测/循环调优积木。",
    views: Object.freeze(["chat", "extensions", "snapshots"]),
    widgets: Object.freeze(["telemetry", "workflow_loop", "extension_quick"]),
    defaultBudgetLimitYuan: null,
    defaultPersonaNotes: "",
  }),
  academic_write: Object.freeze({
    id: "academic_write",
    name: "论文与科研写作",
    icon: "book",
    summary: "适合论文、中期报告与答辩润色：群聊、文稿预览、结构蓝图配去 AI 味教具与改前快照。",
    views: Object.freeze(["chat", "preview", "blueprint"]),
    widgets: Object.freeze(["academic_kit", "snapshots", "preview_card"]),
    defaultBudgetLimitYuan: null,
    defaultPersonaNotes: "",
  }),
  blank: Object.freeze({
    id: "blank",
    name: "空白自由搭",
    icon: "grid",
    summary: "极简纯净起手式：只留群聊，按需随时从能力百宝箱自由装配视图与积木。",
    views: Object.freeze(["chat"]),
    widgets: Object.freeze([]),
    defaultBudgetLimitYuan: null,
    defaultPersonaNotes: "",
  }),
});

export const SPACE_RECIPE_TEMPLATE_LIST = Object.freeze(Object.values(SPACE_RECIPE_TEMPLATES));
export const VALID_TEMPLATE_IDS = new Set(Object.keys(SPACE_RECIPE_TEMPLATES));

const clean = (value, max = 200) => {
  const s = typeof value === "string" ? value.trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const cleanMultiline = (value, max = 2000) => {
  const s = typeof value === "string" ? value.replace(/\r\n/g, "\n").trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const readJsonBodyDefault = (req) => readJsonBodyShared(req, MAX_BODY_BYTES);
const readJsonSafe = (filePath, fallback) => {
  const parsed = readJsonSafeRaw(filePath, null);
  return parsed && typeof parsed === "object" ? parsed : fallback;
};

function normalizeTokenList(raw, { maxItems = 24, ensureFirst = "" } = {}) {
  const out = [];
  const seen = new Set();
  if (ensureFirst) {
    out.push(ensureFirst);
    seen.add(ensureFirst);
  }
  const list = Array.isArray(raw) ? raw : (typeof raw === "string" ? [raw] : []);
  for (const item of list) {
    const tok = clean(typeof item === "string" ? item : "", 80);
    if (!tok || !SAFE_TOKEN_RE.test(tok) || seen.has(tok)) continue;
    seen.add(tok);
    out.push(tok);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeReplacedDefaults(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = clean(k, 64);
    const val = clean(typeof v === "string" ? v : "", 80);
    if (!key || !SAFE_TOKEN_RE.test(key)) continue;
    if (!val || !SAFE_TOKEN_RE.test(val)) continue;
    out[key] = val;
  }
  return out;
}

function normalizeBudgetLimit(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100) / 100;
}

export function getRecipeTemplate(templateId) {
  const key = clean(templateId, 40).toLowerCase();
  return SPACE_RECIPE_TEMPLATES[key] || SPACE_RECIPE_TEMPLATES.blank;
}

export function computeWorkspaceSpaceId(workspaceDir) {
  const key = workspacePathKey(workspaceDir);
  if (!key) return "";
  const hash = createHash("sha256").update(key, "utf8").digest("hex").slice(0, 12);
  return `ws-${hash}`;
}

export function getWorkspaceRecipePath(workspaceDir) {
  if (typeof workspaceDir !== "string" || !workspaceDir.trim()) return "";
  return join(resolve(workspaceDir.trim()), ".workbench", "surface-recipe.json");
}

export function getSpacesRegistryPath(exoHome) {
  const home = typeof exoHome === "string" && exoHome.trim() ? resolve(exoHome.trim()) : process.cwd();
  return join(home, "spaces", "spaces-registry.json");
}

/**
 * Normalize a recipe object against a template fallback.
 */
function normalizeLayoutPrefs(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = {};
  const num = (v, min, max) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? Math.round(v) : undefined);
  const schemaV4 = num(raw.stageSchemaV4, 1, 99);
  if (schemaV4 !== undefined) out.stageSchemaV4 = schemaV4;
  const sw = num(raw.sidebarWidth, 52, 560);
  if (sw !== undefined) out.sidebarWidth = sw;
  const ww = num(raw.workbenchWidth, 180, 800);
  if (ww !== undefined) out.workbenchWidth = ww;
  if (typeof raw.sidebarRail === "boolean") out.sidebarRail = raw.sidebarRail;
  else if (typeof raw.sidebarCollapsed === "boolean") out.sidebarRail = raw.sidebarCollapsed;
  if (typeof raw.workbenchCollapsed === "boolean") out.workbenchCollapsed = raw.workbenchCollapsed;
  const rawCollapsedWidgets = (raw.collapsedWidgetIds && typeof raw.collapsedWidgetIds === "object" && !Array.isArray(raw.collapsedWidgetIds))
    ? raw.collapsedWidgetIds
    : ((raw.collapsedWidgets && typeof raw.collapsedWidgets === "object" && !Array.isArray(raw.collapsedWidgets)) ? raw.collapsedWidgets : null);
  if (rawCollapsedWidgets) {
    const cw = {};
    for (const [k, v] of Object.entries(rawCollapsedWidgets).slice(0, 32)) {
      if (typeof k === "string" && k.trim() && v === true) cw[k.trim().slice(0, 64)] = true;
    }
    out.collapsedWidgetIds = cw;
  }
  if (raw.hiddenViews && typeof raw.hiddenViews === "object" && !Array.isArray(raw.hiddenViews)) {
    const hv = {};
    for (const [k, v] of Object.entries(raw.hiddenViews).slice(0, 32)) {
      if (typeof k === "string" && k.trim() && v === true) hv[k.trim().slice(0, 64)] = true;
    }
    out.hiddenViews = hv;
  }
  if (raw.widgetHeights && typeof raw.widgetHeights === "object" && !Array.isArray(raw.widgetHeights)) {
    const wh = {};
    for (const [k, v] of Object.entries(raw.widgetHeights).slice(0, 32)) {
      const h = num(v, 72, 900);
      if (typeof k === "string" && k.trim() && h !== undefined) wh[k.trim().slice(0, 64)] = h;
    }
    out.widgetHeights = wh;
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function normalizeRecipe(raw = {}, fallbackTemplateId = "blank", source = "saved") {
  const rawObj = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const requestedTemplate = clean(rawObj.templateId || fallbackTemplateId, 40).toLowerCase();
  const tpl = VALID_TEMPLATE_IDS.has(requestedTemplate)
    ? SPACE_RECIPE_TEMPLATES[requestedTemplate]
    : getRecipeTemplate(fallbackTemplateId);

  const views = Array.isArray(rawObj.views)
    ? normalizeTokenList(rawObj.views, { ensureFirst: "chat", maxItems: 16 })
    : normalizeTokenList(tpl.views, { ensureFirst: "chat", maxItems: 16 });
  const widgets = Array.isArray(rawObj.widgets)
    ? normalizeTokenList(rawObj.widgets, { maxItems: 24 })
    : normalizeTokenList(tpl.widgets, { maxItems: 24 });
  const pinned = normalizeTokenList(rawObj.pinned, { maxItems: 24 });
  const dismissed = normalizeTokenList(rawObj.dismissed, { maxItems: 24 })
    .filter((id) => !pinned.includes(id));
  const replacedDefaults = normalizeReplacedDefaults(rawObj.replacedDefaults);
  const budgetLimitYuan = rawObj.budgetLimitYuan !== undefined
    ? normalizeBudgetLimit(rawObj.budgetLimitYuan)
    : tpl.defaultBudgetLimitYuan;
  const personaNotes = rawObj.personaNotes !== undefined
    ? cleanMultiline(rawObj.personaNotes, 2000)
    : tpl.defaultPersonaNotes;
  const layout = normalizeLayoutPrefs(rawObj.layout);

  return {
    templateId: tpl.id,
    views,
    widgets,
    pinned,
    dismissed,
    replacedDefaults,
    budgetLimitYuan,
    personaNotes,
    ...(layout ? { layout } : {}),
    updatedAt: clean(rawObj.updatedAt, 64) || null,
    source,
  };
}

/**
 * Read a saved workspace recipe strictly read-only (returns null if not saved yet).
 */
export function readWorkspaceRecipe(workspaceDir) {
  const recipePath = getWorkspaceRecipePath(workspaceDir);
  if (!recipePath || !existsSync(recipePath)) return null;
  const parsed = readJsonSafe(recipePath, null);
  if (!parsed || typeof parsed !== "object") return null;
  const inner = parsed.recipe && typeof parsed.recipe === "object" ? parsed.recipe : parsed;
  const tplId = clean(inner.templateId || parsed.templateId, 40) || "research_dev";
  return normalizeRecipe(
    {
      ...inner,
      templateId: tplId,
      updatedAt: inner.updatedAt || parsed.updatedAt || null,
    },
    tplId,
    "saved",
  );
}

/**
 * Persist a workspace recipe to `<workspaceDir>/.workbench/surface-recipe.json` atomically.
 * Called ONLY on explicit user/API mutation (never during read-only listing).
 */
export function writeWorkspaceRecipe(workspaceDir, recipe) {
  const recipePath = getWorkspaceRecipePath(workspaceDir);
  if (!recipePath) throw new Error("需要提供有效的 workspaceDir");
  const nowIso = new Date().toISOString();
  const normalized = normalizeRecipe(
    { ...(recipe || {}), updatedAt: nowIso },
    recipe?.templateId || "research_dev",
    "saved",
  );
  const diskPayload = {
    schemaVersion: 1,
    updatedAt: nowIso,
    templateId: normalized.templateId,
    views: normalized.views,
    widgets: normalized.widgets,
    pinned: normalized.pinned,
    dismissed: normalized.dismissed,
    replacedDefaults: normalized.replacedDefaults,
    budgetLimitYuan: normalized.budgetLimitYuan,
    personaNotes: normalized.personaNotes,
    ...(normalized.layout ? { layout: normalized.layout } : {}),
  };
  atomicWriteJson(recipePath, diskPayload);
  return normalized;
}

function inspectWorkspaceSignals(workspaceDir, opts = {}) {
  const dir = typeof workspaceDir === "string" && workspaceDir.trim() ? resolve(workspaceDir.trim()) : "";
  const snap = opts.stateSnapshot && typeof opts.stateSnapshot === "object" ? opts.stateSnapshot : null;
  const wsMeta = opts.workspaceMeta && typeof opts.workspaceMeta === "object" ? opts.workspaceMeta : null;

  let dirExists = false;
  let hasBlueprintFile = false;
  let blueprintNodeCount = 0;
  let hasGit = false;
  let hasCodeMarker = false;
  let hasAcademicMarker = false;

  if (dir) {
    try {
      dirExists = existsSync(dir) && statSync(dir).isDirectory();
    } catch {
      dirExists = false;
    }
  }

  if (dirExists) {
    const bpPath = join(dir, ".workbench", "blueprint.json");
    hasBlueprintFile = existsSync(bpPath);
    if (hasBlueprintFile) {
      const bp = readJsonSafe(bpPath, null);
      if (Array.isArray(bp?.nodes)) blueprintNodeCount = bp.nodes.length;
    }
    hasGit = existsSync(join(dir, ".git"));
    hasCodeMarker = ["package.json", "pyproject.toml", "Cargo.toml", "go.mod", "CMakeLists.txt", "pom.xml"]
      .some((f) => existsSync(join(dir, f)));

    if (!hasCodeMarker && !hasGit) {
      try {
        const entries = readdirSync(dir).slice(0, 60);
        hasAcademicMarker = entries.some((name) => /\.(?:tex|bib|cls|bst)$/i.test(name));
      } catch {
        hasAcademicMarker = false;
      }
    }
  }

  if (wsMeta) {
    if (typeof wsMeta.isGitRepo === "boolean") hasGit = hasGit || wsMeta.isGitRepo;
    if (typeof wsMeta.blueprintNodeCount === "number") {
      blueprintNodeCount = Math.max(blueprintNodeCount, wsMeta.blueprintNodeCount);
    }
  }

  let ticketCount = Number(wsMeta?.ticketCount || 0);
  let previewCount = Number(wsMeta?.previewCount || 0);
  let pendingDecisionCount = Number(wsMeta?.pendingDecisionCount || 0);
  let reviewConflictCount = Number(wsMeta?.reviewConflictCount || 0);

  if (snap) {
    const nodes = Array.isArray(snap.blueprint?.nodes) ? snap.blueprint.nodes : [];
    blueprintNodeCount = Math.max(blueprintNodeCount, nodes.length);
    const previews = Array.isArray(snap.previews?.versions) ? snap.previews.versions : [];
    previewCount = Math.max(previewCount, previews.length);
    const questions = Array.isArray(snap.questions) ? snap.questions : [];
    pendingDecisionCount = Math.max(pendingDecisionCount, questions.length);
    const cols = snap.tickets?.columns && typeof snap.tickets.columns === "object" ? snap.tickets.columns : {};
    let snapTickets = 0;
    for (const arr of Object.values(cols)) {
      if (Array.isArray(arr)) snapTickets += arr.length;
    }
    ticketCount = Math.max(ticketCount, snapTickets);
  }

  const hasLiveSnapshot = Boolean(snap || wsMeta);
  return {
    dirExists,
    hasBlueprintFile,
    blueprintNodeCount,
    hasGit,
    hasCodeMarker,
    hasAcademicMarker,
    ticketCount,
    previewCount,
    pendingDecisionCount,
    reviewConflictCount,
    hasLiveSnapshot,
  };
}

/**
 * Pure read-only inference of a workspace's default recipe from real project data.
 * Never writes to disk; avoids showing empty ticket / empty blueprint clutter when data is absent.
 */
export function inferWorkspaceRecipe(workspaceDir, opts = {}) {
  const sig = inspectWorkspaceSignals(workspaceDir, opts);
  const hasDevAnchor = sig.hasBlueprintFile || sig.hasGit || sig.hasCodeMarker
    || sig.blueprintNodeCount > 0 || sig.ticketCount > 0 || sig.pendingDecisionCount > 0 || sig.reviewConflictCount > 0;

  if (hasDevAnchor) {
    const views = ["chat"];
    if (sig.hasBlueprintFile || sig.blueprintNodeCount > 0 || sig.hasGit) views.push("blueprint");
    if (sig.previewCount > 0 || sig.hasGit || sig.hasCodeMarker || sig.hasBlueprintFile) views.push("preview");

    const widgets = [];
    if (sig.pendingDecisionCount > 0 || sig.reviewConflictCount > 0) {
      widgets.push("decisions");
    }
    if (sig.ticketCount > 0 || sig.blueprintNodeCount > 0) {
      widgets.push("progress");
    }
    if (sig.hasGit) {
      widgets.push("snapshots");
    }
    if (sig.previewCount > 0) {
      widgets.push("preview_card");
    }
    // If project has a blueprint file on disk without live state snapshot attached yet,
    // surface progress + snapshots (if git) without fabricating empty decisions/tickets.
    if (!sig.hasLiveSnapshot && sig.hasBlueprintFile && !widgets.includes("progress")) {
      widgets.push("progress");
    }

    return normalizeRecipe(
      {
        templateId: "research_dev",
        views,
        widgets,
        pinned: [],
        dismissed: [],
        replacedDefaults: {},
      },
      "research_dev",
      "inferred",
    );
  }

  if (sig.hasAcademicMarker) {
    return normalizeRecipe(
      {
        templateId: "academic_write",
        views: ["chat", "preview"],
        widgets: ["academic_kit", "snapshots"],
        pinned: [],
        dismissed: [],
        replacedDefaults: {},
      },
      "academic_write",
      "inferred",
    );
  }

  if (sig.previewCount > 0) {
    return normalizeRecipe(
      {
        templateId: "blank",
        views: ["chat", "preview"],
        widgets: ["preview_card"],
        pinned: [],
        dismissed: [],
        replacedDefaults: {},
      },
      "blank",
      "inferred",
    );
  }

  // No real project data -> keep ultra-clean blank recipe (zero empty tickets/blueprints)
  return normalizeRecipe(
    {
      templateId: "blank",
      views: ["chat"],
      widgets: [],
      pinned: [],
      dismissed: [],
      replacedDefaults: {},
    },
    "blank",
    "inferred",
  );
}

/**
 * Apply an incremental patch to a single space's recipe without touching any other space.
 */
export function applyRecipePatch(baseRecipe, patch = {}) {
  const current = normalizeRecipe(baseRecipe, baseRecipe?.templateId || "blank", baseRecipe?.source || "saved");
  const p = patch && typeof patch === "object" && !Array.isArray(patch) ? patch : {};

  let templateId = current.templateId;
  let views = [...current.views];
  let widgets = [...current.widgets];
  let pinned = [...current.pinned];
  let dismissed = [...current.dismissed];
  const replacedDefaults = { ...current.replacedDefaults };
  let budgetLimitYuan = current.budgetLimitYuan;
  let personaNotes = current.personaNotes;
  let layout = current.layout ? { ...current.layout } : null;

  // 1. Optional template switch
  if (typeof p.templateId === "string" && p.templateId.trim()) {
    const reqTpl = clean(p.templateId, 40).toLowerCase();
    if (!VALID_TEMPLATE_IDS.has(reqTpl)) {
      return { ok: false, status: 400, error: `不支持的配方模板 templateId：${reqTpl}` };
    }
    const tpl = SPACE_RECIPE_TEMPLATES[reqTpl];
    templateId = tpl.id;
    if (!Array.isArray(p.views)) views = [...tpl.views];
    if (!Array.isArray(p.widgets)) widgets = [...tpl.widgets];
    if (p.resetOverrides === true) {
      pinned = [];
      dismissed = [];
    }
  }

  // 2. Views direct set + incremental add/remove (always keep "chat")
  if (Array.isArray(p.views)) {
    views = normalizeTokenList(p.views, { ensureFirst: "chat", maxItems: 16 });
  }
  for (const v of normalizeTokenList(p.addViews, { maxItems: 16 })) {
    if (!views.includes(v)) views.push(v);
  }
  const removeViews = new Set(normalizeTokenList(p.removeViews, { maxItems: 16 }));
  removeViews.delete("chat");
  if (removeViews.size > 0) {
    views = views.filter((v) => !removeViews.has(v));
  }
  views = normalizeTokenList(views, { ensureFirst: "chat", maxItems: 16 });

  // 3. Widgets direct set + incremental add/remove
  if (Array.isArray(p.widgets)) {
    widgets = normalizeTokenList(p.widgets, { maxItems: 24 });
  }
  for (const w of normalizeTokenList(p.addWidgets, { maxItems: 24 })) {
    if (!widgets.includes(w)) widgets.push(w);
    dismissed = dismissed.filter((d) => d !== w);
  }
  const removeWidgets = new Set(normalizeTokenList(p.removeWidgets, { maxItems: 24 }));
  if (removeWidgets.size > 0) {
    widgets = widgets.filter((w) => !removeWidgets.has(w));
    pinned = pinned.filter((x) => !removeWidgets.has(x));
  }

  // 4. Direct pinned/dismissed arrays if explicitly supplied
  if (Array.isArray(p.pinned)) {
    pinned = normalizeTokenList(p.pinned, { maxItems: 24 });
  }
  if (Array.isArray(p.dismissed)) {
    dismissed = normalizeTokenList(p.dismissed, { maxItems: 24 });
  }

  // 5. Incremental pin / unpin
  for (const id of normalizeTokenList(p.pin, { maxItems: 24 })) {
    if (!pinned.includes(id)) pinned.push(id);
    if (!widgets.includes(id)) widgets.push(id);
    dismissed = dismissed.filter((d) => d !== id);
  }
  const unpinSet = new Set(normalizeTokenList(p.unpin, { maxItems: 24 }));
  if (unpinSet.size > 0) {
    pinned = pinned.filter((id) => !unpinSet.has(id));
  }

  // 6. Incremental dismiss / restore
  for (const id of normalizeTokenList(p.dismiss, { maxItems: 24 })) {
    if (!dismissed.includes(id)) dismissed.push(id);
    pinned = pinned.filter((x) => x !== id);
    widgets = widgets.filter((w) => w !== id);
  }
  for (const id of normalizeTokenList(p.restore, { maxItems: 24 })) {
    dismissed = dismissed.filter((d) => d !== id);
    if (!widgets.includes(id)) widgets.push(id);
  }

  // 7. replacedDefaults merge (empty string or null restores builtin default view)
  if (p.replacedDefaults && typeof p.replacedDefaults === "object" && !Array.isArray(p.replacedDefaults)) {
    for (const [rawKey, rawVal] of Object.entries(p.replacedDefaults)) {
      const k = clean(rawKey, 64);
      if (!k || !SAFE_TOKEN_RE.test(k)) continue;
      if (rawVal === null || rawVal === "" || rawVal === false) {
        delete replacedDefaults[k];
      } else if (typeof rawVal === "string" && SAFE_TOKEN_RE.test(rawVal.trim())) {
        replacedDefaults[k] = rawVal.trim();
      }
    }
  }

  // 8. Budget & persona notes
  if (p.budgetLimitYuan !== undefined) {
    if (p.budgetLimitYuan === null || p.budgetLimitYuan === "") {
      budgetLimitYuan = null;
    } else {
      const num = Number(p.budgetLimitYuan);
      if (!Number.isFinite(num) || num < 0) {
        return { ok: false, status: 400, error: "budgetLimitYuan 必须为大于等于 0 的数字或 null" };
      }
      budgetLimitYuan = Math.round(num * 100) / 100;
    }
  }
  if (p.personaNotes !== undefined) {
    personaNotes = cleanMultiline(p.personaNotes, 2000);
  }
  if (p.layout !== undefined) {
    if (p.layout === null) {
      layout = null;
    } else {
      const normalizedPatchLayout = normalizeLayoutPrefs(p.layout) || {};
      layout = normalizeLayoutPrefs({ ...(layout || {}), ...normalizedPatchLayout });
    }
  }

  const next = normalizeRecipe(
    {
      templateId,
      views,
      widgets,
      pinned,
      dismissed,
      replacedDefaults,
      budgetLimitYuan,
      personaNotes,
      ...(layout ? { layout } : {}),
      updatedAt: new Date().toISOString(),
    },
    templateId,
    "saved",
  );
  return { ok: true, recipe: next };
}

function makeSpaceId(name) {
  const slug = clean(name, 32)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 18);
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36).slice(-4);
  return `space-${slug || "topic"}-${ts}${rand}`;
}

export function mountSpaceRecipeRoutes(webServer, deps = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountSpaceRecipeRoutes requires WebServer.register()");
  }
  const exoHome = typeof deps.exoHome === "string" && deps.exoHome.trim()
    ? resolve(deps.exoHome.trim())
    : process.cwd();
  const registryPath = getSpacesRegistryPath(exoHome);
  const checkAccess = typeof deps.checkAccess === "function"
    ? deps.checkAccess
    : () => ({ ok: true, status: 200, error: "" });
  const readJsonBody = typeof deps.readJsonBody === "function" ? deps.readJsonBody : readJsonBodyDefault;
  const sendJson = typeof deps.sendJson === "function" ? deps.sendJson : sendJsonDefault;
  const emitEvent = typeof deps.emitEvent === "function" ? deps.emitEvent : () => {};

  function loadTopicSpaces() {
    const raw = readJsonSafe(registryPath, {});
    const list = Array.isArray(raw.spaces) ? raw.spaces : [];
    const out = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const spaceId = clean(item.spaceId, 80);
      const name = clean(item.name, 60);
      if (!spaceId || !SAFE_SPACE_ID_RE.test(spaceId) || !name) continue;
      const templateId = VALID_TEMPLATE_IDS.has(String(item.templateId || "").toLowerCase())
        ? String(item.templateId).toLowerCase()
        : "blank";
      const tpl = SPACE_RECIPE_TEMPLATES[templateId];
      const workspaceDir = clean(item.workspaceDir, 400);
      const recipe = normalizeRecipe(
        {
          ...(item.recipe && typeof item.recipe === "object" ? item.recipe : {}),
          templateId: item.recipe?.templateId || templateId,
        },
        templateId,
        "saved",
      );
      out.push({
        spaceId,
        name,
        displayName: name,
        templateId: recipe.templateId,
        ...(workspaceDir ? { workspaceDir } : { workspaceDir: "" }),
        icon: clean(item.icon, 40) || tpl.icon,
        isTopicSpace: true,
        deletable: true,
        createdAt: clean(item.createdAt, 64) || new Date().toISOString(),
        updatedAt: clean(item.updatedAt || recipe.updatedAt, 64) || clean(item.createdAt, 64) || new Date().toISOString(),
        recipe,
      });
    }
    return out;
  }

  function saveTopicSpaces(list) {
    const nowIso = new Date().toISOString();
    const persisted = list.map((s) => ({
      spaceId: s.spaceId,
      name: s.name,
      templateId: s.recipe?.templateId || s.templateId || "blank",
      ...(s.workspaceDir ? { workspaceDir: s.workspaceDir } : {}),
      icon: s.icon || getRecipeTemplate(s.templateId).icon,
      createdAt: s.createdAt || nowIso,
      updatedAt: s.updatedAt || nowIso,
      recipe: {
        templateId: s.recipe.templateId,
        views: s.recipe.views,
        widgets: s.recipe.widgets,
        pinned: s.recipe.pinned,
        dismissed: s.recipe.dismissed,
        replacedDefaults: s.recipe.replacedDefaults,
        budgetLimitYuan: s.recipe.budgetLimitYuan,
        personaNotes: s.recipe.personaNotes,
        ...(s.recipe.layout ? { layout: s.recipe.layout } : {}),
        updatedAt: s.recipe.updatedAt || nowIso,
      },
    }));
    atomicWriteJson(registryPath, { schemaVersion: 1, updatedAt: nowIso, spaces: persisted });
  }

  function collectVisibleWorkspaces() {
    let rawList = [];
    let activeDir = "";
    if (typeof deps.getActiveWorkspaceDir === "function") {
      try { activeDir = clean(deps.getActiveWorkspaceDir(), 400); } catch { activeDir = ""; }
    }
    if (typeof deps.getWorkspacesPayload === "function") {
      try {
        const payload = deps.getWorkspacesPayload();
        if (Array.isArray(payload?.workspaces)) rawList = payload.workspaces;
        if (!activeDir && typeof payload?.activeWorkspaceDir === "string") {
          activeDir = clean(payload.activeWorkspaceDir, 400);
        }
      } catch { /* ignore */ }
    } else if (typeof deps.getWorkspaces === "function") {
      try {
        const list = deps.getWorkspaces();
        if (Array.isArray(list)) rawList = list;
      } catch { /* ignore */ }
    } else if (Array.isArray(deps.workspaces)) {
      rawList = deps.workspaces;
    }

    const normalized = rawList
      .map((item) => {
        if (typeof item === "string") {
          return { workspaceDir: item.trim() };
        }
        if (item && typeof item === "object" && typeof item.workspaceDir === "string") {
          return { ...item, workspaceDir: item.workspaceDir.trim() };
        }
        return null;
      })
      .filter((x) => x && x.workspaceDir);

    const visible = filterHumanVisibleWorkspaces(normalized, {
      exoHome,
      getDir: (w) => w.workspaceDir,
    });

    const activeKey = workspacePathKey(activeDir);
    const seen = new Set();
    const out = [];
    for (const w of visible) {
      const key = workspacePathKey(w.workspaceDir);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      let snap = null;
      if (typeof deps.getStateSnapshot === "function") {
        try { snap = deps.getStateSnapshot(w.workspaceDir); } catch { snap = null; }
      }
      const displayName = clean(w.displayName || w.projectName || w.name, 60)
        || resolveHumanProjectName(w.workspaceDir, { exoHome, blueprint: snap?.blueprint });
      const saved = readWorkspaceRecipe(w.workspaceDir);
      const recipe = saved || inferWorkspaceRecipe(w.workspaceDir, { stateSnapshot: snap, workspaceMeta: w });
      const tpl = getRecipeTemplate(recipe.templateId);
      out.push({
        spaceId: computeWorkspaceSpaceId(w.workspaceDir),
        name: displayName,
        displayName,
        templateId: recipe.templateId,
        workspaceDir: w.workspaceDir,
        icon: tpl.icon,
        isTopicSpace: false,
        deletable: false,
        isActive: typeof w.isActive === "boolean" ? w.isActive : Boolean(activeKey && key === activeKey),
        isGitRepo: typeof w.isGitRepo === "boolean" ? w.isGitRepo : existsSync(join(w.workspaceDir, ".git")),
        hasSavedRecipe: Boolean(saved),
        recipe,
      });
    }
    return out;
  }

  function listSpaces() {
    const projectSpaces = collectVisibleWorkspaces();
    const topicSpaces = loadTopicSpaces();
    const byWsKey = new Map();
    for (const p of projectSpaces) {
      byWsKey.set(workspacePathKey(p.workspaceDir), p);
    }

    const merged = [...projectSpaces];
    for (const t of topicSpaces) {
      if (t.workspaceDir) {
        const key = workspacePathKey(t.workspaceDir);
        const existing = byWsKey.get(key);
        if (existing) {
          // If a user-created space explicitly points at a visible workspace, keep one entry
          // enriched with the saved recipe & custom name while still refusing disk deletion.
          const diskRecipe = readWorkspaceRecipe(t.workspaceDir);
          existing.displayName = t.name || existing.displayName;
          existing.name = t.name || existing.name;
          existing.icon = t.icon || existing.icon;
          existing.topicAliasSpaceId = t.spaceId;
          existing.recipe = diskRecipe || t.recipe;
          existing.templateId = existing.recipe.templateId;
          continue;
        }
      }
      merged.push(t);
    }

    return {
      ok: true,
      templates: SPACE_RECIPE_TEMPLATE_LIST,
      templateMap: SPACE_RECIPE_TEMPLATES,
      count: merged.length,
      spaces: merged,
    };
  }

  function createSpace(body = {}) {
    const name = clean(body.name || body.displayName, 60);
    if (!name) {
      return { ok: false, status: 400, error: "请提供空间名称 name" };
    }
    const rawTpl = clean(body.templateId, 40).toLowerCase() || "blank";
    if (!VALID_TEMPLATE_IDS.has(rawTpl)) {
      return {
        ok: false,
        status: 400,
        error: `不支持的配方模板 templateId：${rawTpl}（可选：${[...VALID_TEMPLATE_IDS].join(" | ")}）`,
      };
    }
    const tpl = SPACE_RECIPE_TEMPLATES[rawTpl];
    const workspaceDir = clean(body.workspaceDir, 400);
    const nowIso = new Date().toISOString();

    const baseRecipe = normalizeRecipe(
      {
        templateId: tpl.id,
        views: Array.isArray(body.views) ? body.views : [...tpl.views],
        widgets: Array.isArray(body.widgets) ? body.widgets : [...tpl.widgets],
        pinned: Array.isArray(body.pinned) ? body.pinned : [],
        dismissed: Array.isArray(body.dismissed) ? body.dismissed : [],
        replacedDefaults: body.replacedDefaults && typeof body.replacedDefaults === "object" ? body.replacedDefaults : {},
        budgetLimitYuan: body.budgetLimitYuan !== undefined ? body.budgetLimitYuan : tpl.defaultBudgetLimitYuan,
        personaNotes: body.personaNotes !== undefined ? body.personaNotes : tpl.defaultPersonaNotes,
        updatedAt: nowIso,
      },
      tpl.id,
      "saved",
    );

    if (body.budgetLimitYuan !== undefined && body.budgetLimitYuan !== null && body.budgetLimitYuan !== "") {
      const n = Number(body.budgetLimitYuan);
      if (!Number.isFinite(n) || n < 0) {
        return { ok: false, status: 400, error: "budgetLimitYuan 必须为大于等于 0 的数字或 null" };
      }
    }

    const requestedId = clean(body.spaceId, 80);
    if (requestedId && !SAFE_SPACE_ID_RE.test(requestedId)) {
      return { ok: false, status: 400, error: "spaceId 格式不合法" };
    }
    const existingList = loadTopicSpaces();
    if (requestedId && existingList.some((s) => s.spaceId === requestedId)) {
      return { ok: false, status: 409, error: `空间编号已存在：${requestedId}` };
    }

    const spaceId = requestedId || makeSpaceId(name);
    let savedRecipe = baseRecipe;
    if (workspaceDir) {
      if (!existsSync(workspaceDir) || !statSync(workspaceDir).isDirectory()) {
        return { ok: false, status: 400, error: `指定的 workspaceDir 不存在或不是目录：${workspaceDir}` };
      }
      savedRecipe = writeWorkspaceRecipe(workspaceDir, baseRecipe);
    }

    const space = {
      spaceId,
      name,
      displayName: name,
      templateId: savedRecipe.templateId,
      workspaceDir: workspaceDir || "",
      icon: clean(body.icon, 40) || tpl.icon,
      isTopicSpace: !workspaceDir,
      deletable: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      recipe: savedRecipe,
    };

    existingList.push(space);
    saveTopicSpaces(existingList);
    emitEvent("space.created", { spaceId: space.spaceId, name: space.name, templateId: space.templateId, isTopicSpace: space.isTopicSpace });
    return { ok: true, space };
  }

  function updateSpaceRecipe(body = {}) {
    const spaceId = clean(body.spaceId, 80);
    const workspaceDirInput = clean(body.workspaceDir, 400);
    if (!spaceId && !workspaceDirInput) {
      return { ok: false, status: 400, error: "请提供 spaceId 或 workspaceDir 以定位要修改的空间" };
    }

    // 1. Check user-created topic spaces registry first
    const topicSpaces = loadTopicSpaces();
    const topicIdx = spaceId
      ? topicSpaces.findIndex((s) => s.spaceId === spaceId)
      : (workspaceDirInput
        ? topicSpaces.findIndex((s) => s.workspaceDir && workspacePathKey(s.workspaceDir) === workspacePathKey(workspaceDirInput))
        : -1);

    if (topicIdx >= 0) {
      const target = topicSpaces[topicIdx];
      const base = target.workspaceDir
        ? (readWorkspaceRecipe(target.workspaceDir) || target.recipe)
        : target.recipe;
      const patched = applyRecipePatch(base, body);
      if (!patched.ok) return patched;

      let finalRecipe = patched.recipe;
      if (target.workspaceDir && existsSync(target.workspaceDir)) {
        finalRecipe = writeWorkspaceRecipe(target.workspaceDir, patched.recipe);
      }

      const nextName = clean(body.name || body.displayName, 60) || target.name;
      const nextIcon = clean(body.icon, 40) || target.icon;
      const updatedSpace = {
        ...target,
        name: nextName,
        displayName: nextName,
        icon: nextIcon,
        templateId: finalRecipe.templateId,
        updatedAt: finalRecipe.updatedAt || new Date().toISOString(),
        recipe: finalRecipe,
      };
      topicSpaces[topicIdx] = updatedSpace;
      saveTopicSpaces(topicSpaces);
      emitEvent("space.recipe_updated", {
        spaceId: updatedSpace.spaceId,
        workspaceDir: updatedSpace.workspaceDir || undefined,
        recipe: finalRecipe,
      });
      return { ok: true, space: updatedSpace, recipe: finalRecipe };
    }

    // 2. Match a real disk workspace (by workspaceDir or deterministic ws-* spaceId)
    let resolvedWsDir = workspaceDirInput;
    const projectSpaces = collectVisibleWorkspaces();
    let matchedProject = null;
    if (resolvedWsDir) {
      const reqKey = workspacePathKey(resolvedWsDir);
      matchedProject = projectSpaces.find((p) => workspacePathKey(p.workspaceDir) === reqKey) || null;
    } else if (spaceId) {
      matchedProject = projectSpaces.find((p) => p.spaceId === spaceId) || null;
      if (matchedProject) resolvedWsDir = matchedProject.workspaceDir;
    }

    if (!resolvedWsDir) {
      return { ok: false, status: 404, reason: "space_not_found", error: `未找到指定空间：${spaceId}` };
    }
    if (!existsSync(resolvedWsDir) || !statSync(resolvedWsDir).isDirectory()) {
      return { ok: false, status: 404, reason: "workspace_not_found", error: `工作区目录不存在：${resolvedWsDir}` };
    }

    const currentRecipe = readWorkspaceRecipe(resolvedWsDir)
      || matchedProject?.recipe
      || inferWorkspaceRecipe(resolvedWsDir);
    const patched = applyRecipePatch(currentRecipe, body);
    if (!patched.ok) return patched;

    const saved = writeWorkspaceRecipe(resolvedWsDir, patched.recipe);
    const displayName = matchedProject?.displayName
      || resolveHumanProjectName(resolvedWsDir, { exoHome });
    const space = {
      spaceId: computeWorkspaceSpaceId(resolvedWsDir),
      name: displayName,
      displayName,
      templateId: saved.templateId,
      workspaceDir: resolvedWsDir,
      icon: getRecipeTemplate(saved.templateId).icon,
      isTopicSpace: false,
      deletable: false,
      hasSavedRecipe: true,
      recipe: saved,
    };
    emitEvent("space.recipe_updated", {
      spaceId: space.spaceId,
      workspaceDir: resolvedWsDir,
      recipe: saved,
    });
    return { ok: true, space, recipe: saved };
  }

  function deleteTopicSpace(spaceIdRaw) {
    const spaceId = clean(spaceIdRaw, 80);
    if (!spaceId) {
      return { ok: false, status: 400, error: "请提供要删除的 spaceId" };
    }
    const topicSpaces = loadTopicSpaces();
    const idx = topicSpaces.findIndex((s) => s.spaceId === spaceId);
    if (idx < 0) {
      // Check if caller attempted to delete a real disk project space
      const projectSpaces = collectVisibleWorkspaces();
      if (projectSpaces.some((p) => p.spaceId === spaceId) || spaceId.startsWith("ws-")) {
        return {
          ok: false,
          status: 403,
          reason: "cannot_delete_disk_workspace",
          error: "仅允许删除自建话题空间，绝不删除本地磁盘项目目录",
        };
      }
      return { ok: false, status: 404, reason: "space_not_found", error: `未找到自建话题空间：${spaceId}` };
    }

    const [removed] = topicSpaces.splice(idx, 1);
    saveTopicSpaces(topicSpaces);
    emitEvent("space.deleted", { spaceId: removed.spaceId, name: removed.name });
    return {
      ok: true,
      deleted: true,
      spaceId: removed.spaceId,
      name: removed.name,
      diskUntouched: true,
    };
  }

  const regExact = (path, methods, handlerFn) => {
    const allowed = new Set((Array.isArray(methods) ? methods : [methods]).map((m) => String(m).toUpperCase()));
    return webServer.register({
      kind: "exact",
      path,
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status || 403, { ok: false, error: gate.error || "Forbidden" }); return; }
        const method = String(req.method || "GET").toUpperCase();
        if (!allowed.has(method)) {
          res.setHeader?.("allow", [...allowed].join(", "));
          sendJson(res, 405, { ok: false, error: `仅支持 ${[...allowed].join(" / ")}` });
          return;
        }
        await handlerFn(req, res, method);
      },
    });
  };

  const disposers = [
    regExact("/api/exoskeleton/spaces", ["GET", "POST"], async (req, res, method) => {
      if (method === "GET") {
        sendJson(res, 200, listSpaces());
        return;
      }
      let body;
      try { body = await readJsonBody(req); } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      const out = createSpace(body);
      sendJson(res, out.ok ? 200 : (out.status || 400), out);
    }),

    regExact("/api/exoskeleton/space/create", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      const out = createSpace(body);
      sendJson(res, out.ok ? 200 : (out.status || 400), out);
    }),

    regExact("/api/exoskeleton/spaces/recipe", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      const out = updateSpaceRecipe(body);
      sendJson(res, out.ok ? 200 : (out.status || 400), out);
    }),

    regExact("/api/exoskeleton/spaces/delete", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      const out = deleteTopicSpace(body.spaceId || body.id);
      sendJson(res, out.ok ? 200 : (out.status || 400), out);
    }),

    webServer.register({
      kind: "prefix",
      path: "/api/exoskeleton/spaces/",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status || 403, { ok: false, error: gate.error || "Forbidden" }); return; }
        let pathname = "/";
        try { pathname = new URL(req.url || "/", "http://127.0.0.1").pathname; } catch { pathname = "/"; }
        const prefix = "/api/exoskeleton/spaces/";
        const rest = pathname.startsWith(prefix) ? pathname.slice(prefix.length).replace(/\/+$/, "") : "";
        if (!rest || rest.includes("/")) {
          sendJson(res, 404, { ok: false, error: `Not found: ${pathname}` });
          return;
        }
        let targetId = "";
        try { targetId = decodeURIComponent(rest).trim(); } catch {
          sendJson(res, 400, { ok: false, error: "spaceId 编码不合法" });
          return;
        }
        const method = String(req.method || "GET").toUpperCase();
        if (method === "DELETE") {
          const out = deleteTopicSpace(targetId);
          sendJson(res, out.ok ? 200 : (out.status || 400), out);
          return;
        }
        if (method === "GET") {
          const hit = listSpaces().spaces.find((s) => s.spaceId === targetId);
          if (!hit) {
            sendJson(res, 404, { ok: false, reason: "space_not_found", error: `未找到空间：${targetId}` });
            return;
          }
          sendJson(res, 200, { ok: true, space: hit });
          return;
        }
        res.setHeader?.("allow", "GET, DELETE");
        sendJson(res, 405, { ok: false, error: "仅支持 GET / DELETE" });
      },
    }),
  ];

  return {
    listSpaces,
    createSpace,
    updateSpaceRecipe,
    deleteTopicSpace,
    dispose() {
      while (disposers.length) {
        try { disposers.pop()?.(); } catch { /* ignore */ }
      }
    },
  };
}
