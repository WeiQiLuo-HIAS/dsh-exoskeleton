/**
 * Open Extension Parity & View Slot Registry + Honest Builtin Maturity Manifest (`daemon/extension-slots.mjs`).
 *
 * Keeps Exoskeleton 100% open and unopinionated:
 * - Any user, third-party developer, or Agent can drop a manifest JSON into `~/.exoskeleton/extensions/*.json`
 *   or register live via `POST /api/exoskeleton/extensions` across three equal-rights slots:
 *     * `slotTypes`: combinations of `"stage_tab"` | `"side_widget"` | `"ai_tool"`
 *       (fully backward-compatible with legacy `slot`: `"view"` | `"organ"` | `"tool"` | `"panel_widget"`)
 *     * `hostKind`:
 *         - `"local_web"`  (strict loopback HTTP/HTTPS only: 127.0.0.1 / localhost / ::1, anti-SSRF)
 *         - `"mcp_app"`    (full native parity hosting for ecosystems such as ChemSmith canvas)
 *         - `"micro_html"` (single-file offline HTML micro-extension confined strictly inside workspace or `~/.exoskeleton/extensions/`)
 *     * `boundWorkspaces`: workspace binding list (empty array means globally available)
 *     * `replacesDefaultView`: `"blueprint"` | `"preview"` | `"progress"` | `""` with one-click switch & restore via
 *       `POST /api/exoskeleton/extensions/replace-view`
 *     * `GET /api/exoskeleton/extensions/view`: secure theme + `window.ExoskeletonBridge` injection for `micro_html`,
 *       and verified native-host metadata for `local_web` / `mcp_app`
 *     * `detectCompatibleEcosystems`: read-only local discovery of installed MCP App ecosystems (e.g. ChemSmith)
 * - Every built-in capability honestly declares its maturity (`verified_production` vs `prototype`)
 *   and `replaceable: true` so neither humans nor Agents are ever misled about prototypes vs solid foundations.
 * Pure Node ESM, zero external dependencies.
 */
import {
  accessSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import https from "node:https";
import { homedir } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { atomicWriteJson } from "../core/shared-fs.mjs";
import { isPathWithin } from "../core/shared-text-ws.mjs";

export const VALID_SLOTS = Object.freeze(["view", "organ", "tool", "panel_widget"]);
export const VALID_SLOT_TYPES = Object.freeze(["stage_tab", "side_widget", "ai_tool"]);
export const VALID_HOST_KINDS = Object.freeze(["local_web", "mcp_app", "micro_html"]);
export const VALID_REPLACEABLE_DEFAULT_VIEWS = Object.freeze(["blueprint", "preview", "progress", "vault", "memory"]);
export const DEFAULT_EXTENSION_KIT_DOC = "shells/EXTENSION_KIT.md";

const VALID_SLOT_SET = new Set(VALID_SLOTS);
const VALID_SLOT_TYPE_SET = new Set(VALID_SLOT_TYPES);
const VALID_HOST_KIND_SET = new Set(VALID_HOST_KINDS);
const VALID_REPLACEABLE_VIEW_SET = new Set(VALID_REPLACEABLE_DEFAULT_VIEWS);
const REPLACEABLE_VIEW_ALIASES = Object.freeze({
  snapshots: "vault",
  files: "vault",
  history: "vault",
});
const HEALTH_PROBE_TIMEOUT_MS = 2500;

export function normalizeReplaceableViewName(raw) {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!s) return "";
  const mapped = REPLACEABLE_VIEW_ALIASES[s] || s;
  return VALID_REPLACEABLE_VIEW_SET.has(mapped) ? mapped : "";
}
const VALID_MATURITY = new Set(["verified_production", "prototype", "external_plugin"]);
const SAFE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const SAFE_RAW_LOOPBACK_HOST_RE = /^(?:127\.0\.0\.1|localhost|\[::1\])$/i;
const VIEW_REPLACEMENTS_FILENAME = "_view-replacements.json";
const MAX_MICRO_HTML_BYTES = 2 * 1024 * 1024;
const MICRO_HTML_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");

export const BUILTIN_MATURITY_MANIFEST = Object.freeze([
  {
    id: "workspace.isolation",
    title: "多工作区硬隔离与会话归属绑定",
    maturity: "verified_production",
    replaceable: false,
    honestScope: "项目操作须显式核对工作区。已用 A/B 项目核对工作流、作战室、文件占用与定向便笺，其他宿主仍需分别联调。",
  },
  {
    id: "blueprint.draft_separation",
    title: "活蓝图与草稿本分离及无损撤回收纳",
    maturity: "verified_production",
    replaceable: true,
    honestScope: "已实测修订正文不自动关闭未处理草稿，支持单条采纳/放弃与无损撤回收纳。",
  },
  {
    id: "verification.independent_gate",
    title: "交付 / 独立验收 / 人类结论权责分离与自动返工",
    maturity: "verified_production",
    replaceable: true,
    honestScope: "物理拦截开发者自签 pass、成品不可达误入验收与重复无新证据死循环返工。",
  },
  {
    id: "cross_harness.session_relay",
    title: "跨软件实时列会话、定向发消息与主动唤醒",
    maturity: "verified_production",
    replaceable: true,
    honestScope: "支持列会话和定向留信。经用户授权，可借助已加载的反重力收件器请求原会话后台提示，可能消耗订阅额度。排队和命令受理都需要另查签收。其他宿主的实时能力取决于各自的适配器。",
  },
  {
    id: "cortex.memory_and_preferences",
    title: "三轨无向量纯文本记忆与长期偏好/单次事实分层",
    maturity: "verified_production",
    replaceable: true,
    honestScope: "已实测长期偏好与单次事实物理隔离、可查可改可撤回；当前为纯文本关键词+词法检索，未内置外部向量库（欢迎按需接入扩展检索器官）。",
  },
  {
    id: "preview.builtin_viewer",
    title: "内置基础成品预览画板（网页 / 图集 / 表格 / Markdown）",
    maturity: "prototype",
    replaceable: true,
    honestScope: "目前仅为单文件/图集基础预览雏形，不含复杂目录树分类或 3D 实时预览；随时欢迎挂入第三方更强的 `slot: \"view\"` 预览/文件管理面板（可声明 replaces: \"preview\" 并列或替换）。",
  },
  {
    id: "policy.schedule_and_cost_ledger",
    title: "调度规则、专注时段与费用边界账本",
    maturity: "prototype",
    replaceable: true,
    honestScope: "目前为本地规则账本与执行前校验门禁雏形，已支持可查可改可撤回与专注时段汇总；尚未直接对接外部云厂商实时扣费账单 API，费用未知时会如实提示需人类确认。",
  },
  {
    id: "project.resume_and_overview",
    title: "单项目现场恢复与按需工作区状态快照",
    maturity: "prototype",
    replaceable: true,
    honestScope: "提供单项目现场恢复与按需读取各工作区客观状态的底层接口，平时界面零打扰；需要跨项目汇总时可由 AI 或用户自定义的扩展面板按需组装。",
  },
  {
    id: "review.anti_echo_compare",
    title: "异构多方并发盲审调度、分歧对照与手改防覆盖守卫",
    maturity: "verified_production",
    replaceable: true,
    honestScope: "支持并发复核、同模型提示、单路超时和手动对照。跨模型评审需要实际接入对应宿主或扩展。成品经登记后可显式检查 SHA-256，调用者须按 overwriteBlocked 结果停止覆盖。",
  },
  {
    id: "handoff.pack_and_island",
    title: "一键脱敏改动交接包与不抢焦点桌面递卡浮岛",
    maturity: "verified_production",
    replaceable: true,
    honestScope: "通过 /api/exoskeleton/handoff/pack 自动汇总 Git 变更、精简 diff、蓝图与验收态并脱敏供外部 AI 查 bug；桌面浮岛仅放行阻塞决策与阶段完工交接，零焦点抢占。",
  },
  {
    id: "remote.frp_bidirectional_e2ee",
    title: "自建公网加密隧道与电脑手机双向远程中转",
    maturity: "verified_production",
    replaceable: true,
    honestScope: "采用 TLS + exo-e2ee-v1 双重加密、严格显式内层路由白名单与物理隔离本机受限门卫（426 明文硬拦截），支持 4G/5G 下手机控电脑与电脑反控手机（带支付红线回执）。",
  },
  {
    id: "extensions.open_slots",
    title: "万能热插拔扩展与三级平权视图插槽",
    maturity: "verified_production",
    replaceable: false,
    honestScope: "任何用户、第三方或 Agent 均可通过磁盘 `~/.exoskeleton/extensions/*.json` 或 `POST /api/exoskeleton/extensions` 接入大屏平权标签（stage_tab）、右侧随行卡（side_widget）或群内 AI 工具（ai_tool），支持完整承载原生 MCP App / 本地回环 Web 与单文件微扩展，并可一键替代或切回内置视图。",
  },
]);

const clean = (v, max = 300) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const isWin = process.platform === "win32";

function canonicalPathKey(p) {
  const abs = resolve(String(p || ""));
  const trimmed = abs.length > 3 ? abs.replace(/[\\/]+$/, "") : abs;
  return isWin ? trimmed.toLowerCase() : trimmed;
}

function normalizeWorkspacePath(rawWs) {
  if (typeof rawWs !== "string") return "";
  const trimmed = rawWs.trim();
  if (!trimmed || trimmed.includes("\0") || /[\r\n]/.test(trimmed)) return "";
  try {
    const abs = resolve(trimmed);
    return abs.length > 3 ? abs.replace(/[\\/]+$/, "") : abs;
  } catch {
    return "";
  }
}

function normalizeLoopbackUrl(rawUrl) {
  const s = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!s) return "";
  if (/[\r\n\t\0\\]/.test(s)) return "";
  const authorityMatch = s.match(/^(https?):\/\/([^/?#]+)/i);
  if (!authorityMatch) return "";
  const rawAuthority = authorityMatch[2];
  if (rawAuthority.includes("@")) return "";
  // Extract raw host (strip optional :port, preserving bracketed IPv6 [::1])
  let rawHost = rawAuthority;
  if (rawAuthority.startsWith("[")) {
    const endBracket = rawAuthority.indexOf("]");
    if (endBracket < 0) return "";
    rawHost = rawAuthority.slice(0, endBracket + 1);
  } else {
    const colonIdx = rawAuthority.indexOf(":");
    if (colonIdx >= 0) rawHost = rawAuthority.slice(0, colonIdx);
  }
  if (!SAFE_RAW_LOOPBACK_HOST_RE.test(rawHost)) return "";
  let u;
  try { u = new URL(s); } catch { return ""; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "";
  if (u.username || u.password) return "";
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (h !== "127.0.0.1" && h !== "localhost" && h !== "::1") return "";
  return u.toString();
}

function isPathInsideRoot(candidatePath, rootPath) {
  if (!candidatePath || !rootPath) return false;
  return isPathWithin(resolve(rootPath), resolve(candidatePath));
}

function resolveNearestRealpath(targetPath) {
  let cur = resolve(targetPath);
  const suffixParts = [];
  while (!existsSync(cur)) {
    const parent = dirname(cur);
    if (parent === cur) break;
    suffixParts.unshift(cur.slice(parent.length).replace(/^[\\/]+/, ""));
    cur = parent;
  }
  try {
    const realBase = existsSync(cur) ? realpathSync(cur) : cur;
    return suffixParts.length ? join(realBase, ...suffixParts) : realBase;
  } catch {
    return resolve(targetPath);
  }
}

function isRealPathInsideRoot(candidatePath, rootPath) {
  if (!isPathInsideRoot(candidatePath, rootPath)) return false;
  const realRoot = resolveNearestRealpath(rootPath);
  const realCandidate = resolveNearestRealpath(candidatePath);
  return isPathInsideRoot(realCandidate, realRoot);
}

function isFilesystemRoot(absPath) {
  const norm = resolve(String(absPath || ""));
  return dirname(norm) === norm;
}

function normalizeAuthorizedRoot(rawDir, { requireExistingDir = false } = {}) {
  if (typeof rawDir !== "string") return "";
  const trimmed = rawDir.trim();
  if (!trimmed || trimmed.includes("\0") || /[\r\n]/.test(trimmed)) return "";
  if (!isAbsolute(trimmed)) return "";
  if (trimmed.split(/[\\/]+/).includes("..")) return "";
  const norm = normalizeWorkspacePath(trimmed);
  if (!norm || isFilesystemRoot(norm)) return "";
  if (requireExistingDir) {
    try {
      if (!existsSync(norm) || !statSync(norm).isDirectory()) return "";
    } catch {
      return "";
    }
  }
  return norm;
}

function filterAuthorizedWorkspaces(authorizedWorkspaces, boundWorkspaces = []) {
  const validAuth = [];
  const seenAuth = new Set();
  for (const ws of Array.isArray(authorizedWorkspaces) ? authorizedWorkspaces : []) {
    const norm = normalizeAuthorizedRoot(ws, { requireExistingDir: true });
    if (!norm) continue;
    const key = canonicalPathKey(norm);
    if (seenAuth.has(key)) continue;
    seenAuth.add(key);
    validAuth.push(norm);
  }
  if (!Array.isArray(boundWorkspaces) || boundWorkspaces.length === 0) {
    return validAuth;
  }
  const narrowed = [];
  const seenBound = new Set();
  for (const bws of boundWorkspaces) {
    const normBound = normalizeAuthorizedRoot(bws, { requireExistingDir: true });
    if (!normBound) continue;
    if (!validAuth.some((authRoot) => isRealPathInsideRoot(normBound, authRoot))) continue;
    const key = canonicalPathKey(normBound);
    if (seenBound.has(key)) continue;
    seenBound.add(key);
    narrowed.push(normBound);
  }
  return narrowed;
}

/**
 * Resolve & validate a `micro_html` single-file path strictly inside `extDir`
 * or one of the explicitly allowed workspace roots. Blocks path traversal and symlink escapes.
 */
export function resolveSafeMicroHtmlPath(rawHtmlPath, { extDir, allowedRoots = [] } = {}) {
  const raw = typeof rawHtmlPath === "string" ? rawHtmlPath.trim() : "";
  if (!raw) return { ok: false, status: 400, error: "hostKind='micro_html' 必须提供单文件 htmlPath" };
  if (raw.includes("\0") || /[\r\n]/.test(raw)) {
    return { ok: false, status: 403, error: "安全拦截：htmlPath 含非法控制字符" };
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) {
    return { ok: false, status: 403, error: "安全拦截：micro_html 仅允许本地文件路径，禁止 URL 协议" };
  }
  const lowerExt = extname(raw).toLowerCase();
  if (lowerExt !== ".html" && lowerExt !== ".htm") {
    return { ok: false, status: 400, error: "micro_html 扩展入口文件必须以 .html 或 .htm 结尾" };
  }

  const roots = [];
  const seen = new Set();
  const normExtDir = normalizeAuthorizedRoot(extDir, { requireExistingDir: false });
  if (normExtDir) {
    seen.add(canonicalPathKey(normExtDir));
    roots.push(normExtDir);
  }
  for (const r of Array.isArray(allowedRoots) ? allowedRoots : []) {
    const norm = normalizeAuthorizedRoot(r, { requireExistingDir: true });
    if (!norm) continue;
    const key = canonicalPathKey(norm);
    if (seen.has(key)) continue;
    seen.add(key);
    roots.push(norm);
  }
  if (roots.length === 0) {
    return { ok: false, status: 403, error: "安全拦截：未配置允许的扩展或工作区根目录" };
  }

  const segments = raw.split(/[\\/]+/);
  const hasDotDot = segments.includes("..");

  if (isAbsolute(raw)) {
    if (hasDotDot) {
      return { ok: false, status: 403, error: "安全拦截：禁止在 htmlPath 中使用路径穿越段（..）" };
    }
    const candidate = resolve(raw);
    for (const root of roots) {
      if (isRealPathInsideRoot(candidate, root)) {
        return { ok: true, resolvedPath: candidate, matchedRoot: root };
      }
    }
    return {
      ok: false,
      status: 403,
      error: "安全拦截：micro_html 文件必须位于已绑定工作区或 ~/.exoskeleton/extensions/ 安全目录内",
    };
  }

  if (hasDotDot) {
    return { ok: false, status: 403, error: "安全拦截：禁止相对路径穿越（..）访问允许目录之外的文件" };
  }

  // Relative path: prefer existing file inside allowed roots (extDir first, then workspaces), else resolve under extDir
  const candidates = roots.map((root) => ({ root, candidate: resolve(root, raw) }));
  for (const item of candidates) {
    if (existsSync(item.candidate) && isRealPathInsideRoot(item.candidate, item.root)) {
      return { ok: true, resolvedPath: item.candidate, matchedRoot: item.root };
    }
  }
  const primary = candidates[0];
  if (primary && isRealPathInsideRoot(primary.candidate, primary.root)) {
    return { ok: true, resolvedPath: primary.candidate, matchedRoot: primary.root };
  }
  return {
    ok: false,
    status: 403,
    error: "安全拦截：micro_html 路径越界，已被拦截",
  };
}

function defaultSlotTypesFromLegacySlot(slot) {
  if (slot === "panel_widget") return ["side_widget"];
  if (slot === "organ" || slot === "tool") return ["ai_tool"];
  return ["stage_tab"];
}

function legacySlotFromSlotTypes(slotTypes, explicitSlot) {
  if (explicitSlot && VALID_SLOT_SET.has(explicitSlot)) return explicitSlot;
  if (slotTypes.includes("stage_tab")) return "view";
  if (slotTypes.includes("side_widget")) return "panel_widget";
  return "tool";
}

function normalizeBoundWorkspaces(rawBound) {
  if (rawBound === undefined || rawBound === null) return { ok: true, boundWorkspaces: [] };
  const list = Array.isArray(rawBound) ? rawBound : (typeof rawBound === "string" ? [rawBound] : null);
  if (!list) return { ok: false, error: "boundWorkspaces 需为工作区路径字符串数组" };
  const out = [];
  const seen = new Set();
  for (const item of list) {
    if (typeof item !== "string") return { ok: false, error: "boundWorkspaces 每一项都必须是字符串路径" };
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.includes("\0") || /[\r\n]/.test(trimmed)) {
      return { ok: false, error: "boundWorkspaces 包含非法路径字符" };
    }
    if (!isAbsolute(trimmed) || trimmed.split(/[\\/]+/).includes("..")) {
      return { ok: false, error: `boundWorkspaces 仅允许不含穿越段的绝对路径：${trimmed}` };
    }
    const norm = normalizeWorkspacePath(trimmed);
    if (!norm || isFilesystemRoot(norm)) return { ok: false, error: `无效的工作区路径：${trimmed}` };
    const key = canonicalPathKey(norm);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(norm);
    }
    if (out.length >= 32) break;
  }
  return { ok: true, boundWorkspaces: out };
}

function normalizeMcpAppMeta(raw) {
  const nested = raw.mcpApp && typeof raw.mcpApp === "object" ? raw.mcpApp : {};
  const pluginId = clean(nested.pluginId || raw.pluginId, 80);
  const serverName = clean(nested.serverName || raw.mcpServer || raw.serverName, 80);
  const serverNames = Array.isArray(nested.serverNames)
    ? nested.serverNames.filter((x) => typeof x === "string" && x.trim()).map((x) => clean(x, 80)).slice(0, 12)
    : (serverName ? [serverName] : []);
  const resourceUri = clean(nested.resourceUri || raw.mcpResourceUri || raw.resourceUri, 240);
  const rawEntryUrl = clean(nested.entryUrl || raw.entryUrl, 500);
  const entryUrl = rawEntryUrl ? normalizeLoopbackUrl(rawEntryUrl) : "";
  if (rawEntryUrl && !entryUrl) {
    return { ok: false, error: "出于本地安全边界，mcp_app 的 entryUrl 仅允许本机回环地址（127.0.0.1 / localhost / ::1）" };
  }
  return {
    ok: true,
    mcpApp: {
      ...(pluginId ? { pluginId } : {}),
      ...(serverName ? { serverName } : {}),
      ...(serverNames.length ? { serverNames } : {}),
      ...(resourceUri ? { resourceUri } : {}),
      ...(entryUrl ? { entryUrl } : {}),
      nativeParity: nested.nativeParity !== false && raw.nativeParity !== false,
    },
  };
}

export function extensionCanRenderStage(ext) {
  if (!ext || typeof ext !== "object" || ext.enabled === false) return false;
  if (Array.isArray(ext.slotTypes)) return ext.slotTypes.includes("stage_tab");
  return ext.slot === "view";
}

export function extensionCanInvokeAiTool(ext) {
  if (!ext || typeof ext !== "object" || ext.enabled === false || !ext.endpoint) return false;
  if (Array.isArray(ext.slotTypes)) return ext.slotTypes.includes("ai_tool");
  return ext.slot === "tool" || ext.slot === "organ";
}

function normalizeExtensionInput(raw = {}, source = "runtime", pathCtx = {}) {
  const id = clean(raw.id || raw.extensionId, 64);
  if (!id || !SAFE_ID_RE.test(id)) {
    return { ok: false, error: "扩展 id 需为 1-64 位字母、数字、点、短横线或下划线" };
  }
  const name = clean(raw.name || raw.title, 120) || id;

  // 1. Validate & normalize slotTypes + legacy slot (100% backward compatible)
  const rawSlotClean = clean(raw.slot, 32).toLowerCase();
  const hasExplicitSlot = Boolean(rawSlotClean);
  let slotTypes;
  if (raw.slotTypes !== undefined) {
    const rawList = Array.isArray(raw.slotTypes)
      ? raw.slotTypes
      : (typeof raw.slotTypes === "string" ? [raw.slotTypes] : null);
    if (!rawList || rawList.length === 0) {
      return { ok: false, error: `slotTypes 需为非空数组，支持组合：${VALID_SLOT_TYPES.join(" | ")}` };
    }
    const dedup = [];
    for (const item of rawList) {
      const s = clean(item, 32).toLowerCase();
      if (!VALID_SLOT_TYPE_SET.has(s)) {
        return { ok: false, error: `非法 slotTypes 项「${String(item)}」，仅支持 ${VALID_SLOT_TYPES.join(" | ")}` };
      }
      if (!dedup.includes(s)) dedup.push(s);
    }
    slotTypes = dedup;
  } else {
    const legacySlot = VALID_SLOT_SET.has(rawSlotClean) ? rawSlotClean : "view";
    slotTypes = defaultSlotTypesFromLegacySlot(legacySlot);
  }
  const slot = hasExplicitSlot
    ? (VALID_SLOT_SET.has(rawSlotClean) ? rawSlotClean : "view")
    : legacySlotFromSlotTypes(slotTypes, "");

  // 2. Validate boundWorkspaces
  const boundRes = normalizeBoundWorkspaces(raw.boundWorkspaces);
  if (!boundRes.ok) return { ok: false, error: boundRes.error };
  const boundWorkspaces = boundRes.boundWorkspaces;

  // 3. Validate hostKind
  const rawHostKind = clean(raw.hostKind, 32).toLowerCase();
  const rawHtmlPath = clean(raw.htmlPath || raw.entryFile || raw.filePath, 500);
  const hasMcpHints = Boolean(raw.mcpApp || raw.pluginId || raw.mcpServer || raw.mcpResourceUri || raw.resourceUri);
  let hostKind;
  if (rawHostKind) {
    if (!VALID_HOST_KIND_SET.has(rawHostKind)) {
      return { ok: false, error: `非法 hostKind「${rawHostKind}」，仅支持 ${VALID_HOST_KINDS.join(" | ")}` };
    }
    hostKind = rawHostKind;
  } else if (rawHtmlPath) {
    hostKind = "micro_html";
  } else if (hasMcpHints && !clean(raw.url, 500)) {
    hostKind = "mcp_app";
  } else {
    hostKind = "local_web";
  }

  // 4. Validate replacesDefaultView + legacy replaces (with view alias normalization)
  let replacesDefaultView = "";
  if (raw.replacesDefaultView !== undefined && raw.replacesDefaultView !== null) {
    if (typeof raw.replacesDefaultView !== "string") {
      return { ok: false, error: `replacesDefaultView 需为字符串（${VALID_REPLACEABLE_DEFAULT_VIEWS.join(" | ")} | ""）` };
    }
    const rdv = raw.replacesDefaultView.trim().toLowerCase();
    if (rdv) {
      const normalized = normalizeReplaceableViewName(rdv);
      if (!normalized) {
        return { ok: false, error: `非法 replacesDefaultView「${rdv}」，仅支持 ${VALID_REPLACEABLE_DEFAULT_VIEWS.join(" | ")} 或空字符串` };
      }
      replacesDefaultView = normalized;
    }
  }
  let replaces = clean(raw.replaces, 64);
  if (!replacesDefaultView && replaces) {
    const normalizedLegacy = normalizeReplaceableViewName(replaces);
    if (normalizedLegacy) {
      replacesDefaultView = normalizedLegacy;
      replaces = normalizedLegacy;
    }
  }
  if (!replaces && replacesDefaultView) {
    replaces = replacesDefaultView;
  }

  // 5. Security validation for URLs, endpoints, healthUrl, micro_html paths, and mcp_app metadata
  const rawUrl = clean(raw.url || (hostKind !== "mcp_app" ? raw.entryUrl : ""), 500);
  const rawEndpoint = clean(raw.endpoint || raw.rpcEndpoint, 500);
  const rawHealthUrl = clean(raw.healthUrl, 500);
  const url = rawUrl ? normalizeLoopbackUrl(rawUrl) : "";
  const endpoint = rawEndpoint ? normalizeLoopbackUrl(rawEndpoint) : "";
  const healthUrl = rawHealthUrl ? normalizeLoopbackUrl(rawHealthUrl) : "";
  if (rawUrl && !url) {
    return { ok: false, error: "出于本地安全边界，扩展视图 url 仅允许本机回环地址（127.0.0.1 / localhost / ::1）" };
  }
  if (rawEndpoint && !endpoint) {
    return { ok: false, error: "出于本地安全边界，扩展接口 endpoint 仅允许本机回环地址（127.0.0.1 / localhost / ::1）" };
  }
  if (rawHealthUrl && !healthUrl) {
    return { ok: false, error: "出于本地安全边界，扩展探活地址 healthUrl 仅允许本机回环地址（127.0.0.1 / localhost / ::1）" };
  }

  let htmlPath = "";
  let mcpApp = null;
  const hasUiSlot = slotTypes.includes("stage_tab") || slotTypes.includes("side_widget");
  const hasAiToolSlot = slotTypes.includes("ai_tool");

  if (hostKind === "micro_html") {
    // Strictly authorize only mounted daemon workspaces; never let untrusted `boundWorkspaces`
    // widen the filesystem read allowlist. When `boundWorkspaces` is provided, intersect it
    // against already-mounted authorized workspaces.
    const allowedRoots = filterAuthorizedWorkspaces(pathCtx.allowedWorkspaces, boundWorkspaces);
    const pathRes = resolveSafeMicroHtmlPath(rawHtmlPath, { extDir: pathCtx.extDir, allowedRoots });
    if (!pathRes.ok) return { ok: false, error: pathRes.error };
    htmlPath = pathRes.resolvedPath;
  } else if (hostKind === "mcp_app") {
    const mcpRes = normalizeMcpAppMeta(raw);
    if (!mcpRes.ok) return { ok: false, error: mcpRes.error };
    mcpApp = mcpRes.mcpApp;
    if (!mcpApp.pluginId && !mcpApp.serverName && !mcpApp.resourceUri && !mcpApp.entryUrl && !url && !endpoint) {
      return { ok: false, error: "hostKind='mcp_app' 需至少提供 pluginId、mcpServer、resourceUri 或本机回环 url 之一" };
    }
  } else {
    // hostKind === "local_web"
    if (slot === "view" && !url) {
      return { ok: false, error: "slot='view'（或 hostKind='local_web' 大屏标签）必须提供本机回环 url（如 http://127.0.0.1:4100/）" };
    }
    if (rawHostKind === "local_web" && hasUiSlot && !url) {
      return { ok: false, error: "hostKind='local_web' 且含界面槽位（stage_tab/side_widget）时必须提供本机回环 url" };
    }
    if ((slot === "organ" || slot === "tool" || (hasAiToolSlot && !hasUiSlot)) && !endpoint) {
      return { ok: false, error: `slot='${slot}' 的扩展必须提供本机回环 RPC endpoint` };
    }
  }

  const description = clean(raw.description || raw.summary, 320);
  const rawMat = clean(raw.maturity, 32).toLowerCase();
  const maturity = VALID_MATURITY.has(rawMat) ? rawMat : "external_plugin";
  const capabilities = Array.isArray(raw.capabilities)
    ? raw.capabilities.filter((x) => typeof x === "string" && x.trim()).map((x) => clean(x, 80)).slice(0, 24)
    : [];
  const passWorkspaceParam = raw.passWorkspaceParam !== false;
  const whenToUse = clean(raw.whenToUse, 400);
  const kitDoc = clean(raw.kitDoc, 240) || DEFAULT_EXTENSION_KIT_DOC;
  const nativeParity = hostKind === "mcp_app" || hostKind === "local_web"
    ? raw.nativeParity !== false
    : raw.nativeParity === true;
  const nowIso = new Date().toISOString();
  const prevUpdatedAt = clean(raw.updatedAt, 60);
  const preserveUpdatedAt = pathCtx && pathCtx.preserveUpdatedAt === true;
  let resolvedUpdatedAt = preserveUpdatedAt
    ? (prevUpdatedAt || clean(raw.registeredAt, 60) || nowIso)
    : nowIso;
  if (!preserveUpdatedAt && prevUpdatedAt && resolvedUpdatedAt <= prevUpdatedAt) {
    const bumpedMs = Date.parse(prevUpdatedAt);
    if (Number.isFinite(bumpedMs)) {
      resolvedUpdatedAt = new Date(Math.max(Date.now(), bumpedMs + 1)).toISOString();
    }
  }
  const warning = hasAiToolSlot && hostKind === "local_web" && !endpoint
    ? "该扩展声明了 ai_tool 槽位（local_web）但尚未填写回环 RPC endpoint；界面仍可正常挂载，但在被 AI 通过 exo_organ(call) 调用前需补齐 endpoint。"
    : "";

  return {
    ok: true,
    ...(warning ? { warning } : {}),
    extension: {
      id,
      name,
      slot,
      slotTypes,
      hostKind,
      boundWorkspaces,
      replacesDefaultView,
      whenToUse,
      kitDoc,
      nativeParity,
      description,
      maturity,
      ...(replaces ? { replaces } : {}),
      ...(url ? { url } : {}),
      ...(endpoint ? { endpoint } : {}),
      ...(healthUrl ? { healthUrl } : {}),
      ...(htmlPath ? { htmlPath } : {}),
      ...(mcpApp ? { mcpApp } : {}),
      passWorkspaceParam,
      capabilities,
      author: clean(raw.author, 80),
      version: clean(raw.version, 40),
      source,
      enabled: raw.enabled !== false,
      registeredAt: clean(raw.registeredAt, 60) || nowIso,
      updatedAt: resolvedUpdatedAt,
    },
  };
}

function probeLoopbackHealth(rawUrl, timeoutMs = HEALTH_PROBE_TIMEOUT_MS) {
  const targetUrl = normalizeLoopbackUrl(rawUrl);
  if (!targetUrl) {
    return Promise.resolve({
      reachable: false,
      statusCode: null,
      latencyMs: 0,
      targetUrl: "",
      error: "扩展未配置合法的本机回环探活地址",
    });
  }
  let parsed;
  try { parsed = new URL(targetUrl); } catch {
    return Promise.resolve({
      reachable: false,
      statusCode: null,
      latencyMs: 0,
      targetUrl: "",
      error: "扩展探活地址格式无效",
    });
  }
  const hostBare = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || (hostBare !== "127.0.0.1" && hostBare !== "localhost" && hostBare !== "::1")) {
    return Promise.resolve({
      reachable: false,
      statusCode: null,
      latencyMs: 0,
      targetUrl: "",
      error: "安全拦截：禁止向非本机回环地址发起探活请求",
    });
  }

  const client = parsed.protocol === "https:" ? https : http;
  const startedAt = Date.now();
  return new Promise((resolveProbe) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveProbe(result);
    };

    const req = client.request(
      {
        protocol: parsed.protocol,
        hostname: hostBare,
        port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: "GET",
        headers: {
          "user-agent": "exoskeleton-extension-health/1.0",
          accept: "*/*",
          connection: "close",
        },
        ...(parsed.protocol === "https:" ? { rejectUnauthorized: false } : {}),
      },
      (res) => {
        const statusCode = Number(res.statusCode || 0) || null;
        const latencyMs = Date.now() - startedAt;
        try { res.resume(); } catch {}
        try { res.destroy(); } catch {}
        const reachable = Boolean(
          statusCode !== null && ((statusCode >= 200 && statusCode < 400) || statusCode === 401 || statusCode === 403 || statusCode === 405),
        );
        finish({
          reachable,
          statusCode,
          latencyMs,
          targetUrl,
          ...(!reachable ? { error: `本地服务返回状态码 HTTP ${statusCode ?? "unknown"}` } : {}),
        });
      },
    );

    const timer = setTimeout(() => {
      try { req.destroy(); } catch {}
      finish({
        reachable: false,
        statusCode: null,
        latencyMs: Date.now() - startedAt,
        targetUrl,
        error: `本机扩展探活超时（>${timeoutMs}ms）`,
      });
    }, timeoutMs);
    timer.unref?.();

    req.on("error", (err) => {
      finish({
        reachable: false,
        statusCode: null,
        latencyMs: Date.now() - startedAt,
        targetUrl,
        error: err instanceof Error ? err.message : String(err || "本机扩展连接失败"),
      });
    });

    req.end();
  });
}

function escapeInlineJson(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Render unified Exoskeleton CSS design tokens (Light warm-paper #F7F7F5 + Forest Teal #1F6F5B,
 * Dark obsidian #141716) injected automatically into `micro_html` extension views.
 */
export function renderMicroHtmlThemeCss() {
  return `
:root,
html[data-theme="light"] {
  color-scheme: light;
  --exo-bg: #F7F7F5;
  --exo-bg-canvas: #F7F7F5;
  --exo-bg-sidebar: #F2F1EC;
  --exo-bg-shell: #F2F1EC;
  --exo-bg-surface: #FFFFFF;
  --exo-surface: #FFFFFF;
  --exo-bg-subtle: #EFECE6;
  --exo-bg-hover: #F2F1EC;
  --exo-border: #E5E4DF;
  --exo-border-subtle: #E5E4DF;
  --exo-border-strong: #D4D2C9;
  --exo-accent: #1F6F5B;
  --exo-primary: #1F6F5B;
  --exo-accent-hover: #185A4A;
  --exo-accent-soft: rgba(31, 111, 91, 0.10);
  --exo-accent-border: rgba(31, 111, 91, 0.26);
  --exo-ink: #1E201E;
  --exo-ink-primary: #1E201E;
  --exo-ink-secondary: #5A5C58;
  --exo-ink-muted: #767872;
  --exo-ink-inverse: #FFFFFF;
  --exo-ok: #1F6F5B;
  --exo-ok-soft: rgba(31, 111, 91, 0.10);
  --exo-amber: #D97706;
  --exo-amber-soft: rgba(217, 119, 6, 0.12);
  --exo-alert: #D9463E;
  --exo-alert-soft: rgba(217, 70, 62, 0.10);
  --exo-radius-xs: 6px;
  --exo-radius-sm: 8px;
  --exo-radius-md: 12px;
  --exo-radius-lg: 16px;
  --exo-radius-pill: 9999px;
  --exo-shadow-sm: 0 1px 2px rgba(30, 32, 30, 0.05), 0 4px 12px rgba(30, 32, 30, 0.04);
  --exo-shadow-md: 0 2px 6px rgba(30, 32, 30, 0.06), 0 10px 24px rgba(30, 32, 30, 0.07);
  --exo-font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei UI", ui-sans-serif, system-ui, sans-serif;
  --exo-font-mono: ui-monospace, "Cascadia Mono", Consolas, "SFMono-Regular", Menlo, monospace;
}

html[data-theme="dark"] {
  color-scheme: dark;
  --exo-bg: #141716;
  --exo-bg-canvas: #141716;
  --exo-bg-sidebar: #1A1E1C;
  --exo-bg-shell: #1A1E1C;
  --exo-bg-surface: #1E2321;
  --exo-surface: #1E2321;
  --exo-bg-subtle: #252B28;
  --exo-bg-hover: #29302D;
  --exo-border: #2D3532;
  --exo-border-subtle: #2D3532;
  --exo-border-strong: #3E4844;
  --exo-accent: #38A389;
  --exo-primary: #38A389;
  --exo-accent-hover: #47B89D;
  --exo-accent-soft: rgba(56, 163, 137, 0.16);
  --exo-accent-border: rgba(56, 163, 137, 0.34);
  --exo-ink: #EDF0EE;
  --exo-ink-primary: #EDF0EE;
  --exo-ink-secondary: #A9B2AE;
  --exo-ink-muted: #7E8883;
  --exo-ink-inverse: #141716;
  --exo-ok: #38A389;
  --exo-ok-soft: rgba(56, 163, 137, 0.16);
  --exo-amber: #F0A23A;
  --exo-amber-soft: rgba(240, 162, 58, 0.16);
  --exo-alert: #EF6B63;
  --exo-alert-soft: rgba(239, 107, 99, 0.16);
  --exo-shadow-sm: 0 1px 3px rgba(0, 0, 0, 0.32), 0 4px 12px rgba(0, 0, 0, 0.24);
  --exo-shadow-md: 0 4px 12px rgba(0, 0, 0, 0.42), 0 14px 28px rgba(0, 0, 0, 0.34);
}
`.trim();
}

/**
 * Render the controlled same-origin `window.ExoskeletonBridge` shim injected into `micro_html` views.
 */
export function renderMicroHtmlBridgeScript(ctx) {
  const safeCfg = escapeInlineJson({
    extensionId: ctx.extensionId,
    theme: ctx.theme === "dark" ? "dark" : "light",
    workspaceDir: ctx.workspaceDir || "",
    slot: ctx.slot === "side_widget" ? "side_widget" : "stage_tab",
    origin: ctx.origin || "",
  });
  return `
(function () {
  var cfg = ${safeCfg};
  var CHANNEL = "exo.extension.bridge";
  var PROTOCOL = "exo-extension-bridge/v1";
  var state = {
    theme: cfg.theme === "dark" ? "dark" : "light",
    workspaceDir: cfg.workspaceDir || "",
    slot: cfg.slot === "side_widget" ? "side_widget" : "stage_tab"
  };
  var themeListeners = [];
  var workspaceListeners = [];
  var pending = Object.create(null);
  var seq = 0;

  function applyRootAttrs() {
    var root = document.documentElement;
    if (!root) return;
    root.setAttribute("data-theme", state.theme);
    root.setAttribute("data-exo-slot", state.slot);
    root.setAttribute("data-exo-extension-id", cfg.extensionId);
  }
  applyRootAttrs();

  function targetOrigin() {
    try {
      if (window.location && window.location.origin && window.location.origin !== "null") {
        return window.location.origin;
      }
    } catch (_) {}
    return cfg.origin || "";
  }

  function postToHost(type, payload, expectReply) {
    var origin = targetOrigin();
    var reqId = expectReply ? ("exo-" + (++seq) + "-" + Date.now()) : "";
    var envelope = {
      channel: CHANNEL,
      protocol: PROTOCOL,
      extensionId: cfg.extensionId,
      slot: state.slot,
      type: type,
      requestId: reqId || undefined,
      payload: payload || {}
    };
    if (!window.parent || window.parent === window || !origin) {
      if (expectReply) {
        return Promise.resolve({ ok: false, standalone: true, error: "当前处于独立预览模式，未接入外骨骼主台" });
      }
      return { ok: false, standalone: true };
    }
    window.parent.postMessage(envelope, origin);
    if (!expectReply) return { ok: true };
    return new Promise(function (resolvePromise) {
      var timer = setTimeout(function () {
        delete pending[reqId];
        resolvePromise({ ok: false, timeout: true, error: "等待主台回执超时" });
      }, 8000);
      pending[reqId] = function (reply) {
        clearTimeout(timer);
        delete pending[reqId];
        resolvePromise(reply);
      };
    });
  }

  window.addEventListener("message", function (ev) {
    var expected = targetOrigin();
    if (!expected || ev.origin !== expected) return;
    if (window.parent && ev.source !== window.parent) return;
    var msg = ev.data;
    if (!msg || typeof msg !== "object" || msg.channel !== CHANNEL) return;
    if (msg.type === "exo:theme.sync" && (msg.theme === "light" || msg.theme === "dark")) {
      state.theme = msg.theme;
      applyRootAttrs();
      for (var i = 0; i < themeListeners.length; i++) {
        try { themeListeners[i](state.theme); } catch (_) {}
      }
      return;
    }
    if (msg.type === "exo:workspace.sync" && typeof msg.workspaceDir === "string") {
      state.workspaceDir = msg.workspaceDir;
      for (var j = 0; j < workspaceListeners.length; j++) {
        try { workspaceListeners[j](state.workspaceDir); } catch (_) {}
      }
      return;
    }
    if (msg.type === "exo:bridge.reply" && msg.requestId && pending[msg.requestId]) {
      pending[msg.requestId](msg.payload || { ok: true });
    }
  });

  var bridge = Object.freeze({
    version: "1.0",
    protocol: PROTOCOL,
    extensionId: cfg.extensionId,
    slot: state.slot,
    getTheme: function () { return state.theme; },
    setLocalThemePreview: function (next) {
      if (next === "light" || next === "dark") {
        state.theme = next;
        applyRootAttrs();
      }
      return state.theme;
    },
    onThemeChange: function (cb) {
      if (typeof cb !== "function") return function () {};
      themeListeners.push(cb);
      return function () {
        var idx = themeListeners.indexOf(cb);
        if (idx >= 0) themeListeners.splice(idx, 1);
      };
    },
    getWorkspace: function () { return state.workspaceDir; },
    onWorkspaceChange: function (cb) {
      if (typeof cb !== "function") return function () {};
      workspaceListeners.push(cb);
      return function () {
        var idx = workspaceListeners.indexOf(cb);
        if (idx >= 0) workspaceListeners.splice(idx, 1);
      };
    },
    requestContext: function () {
      return postToHost("exo:context.request", {}, true);
    },
    sendChatMessage: function (input) {
      var data = typeof input === "string" ? { text: input } : (input && typeof input === "object" ? input : {});
      return postToHost("exo:chat.send", {
        workspaceDir: data.workspaceDir || state.workspaceDir,
        text: String(data.text || "").slice(0, 4000),
        mention: data.mention ? String(data.mention).slice(0, 80) : "",
        card: data.card && typeof data.card === "object" ? data.card : undefined,
        metadata: data.metadata && typeof data.metadata === "object" ? data.metadata : undefined
      }, true);
    },
    sendChatCard: function (card) {
      var c = card && typeof card === "object" ? card : {};
      return postToHost("exo:chat.send", {
        workspaceDir: c.workspaceDir || state.workspaceDir,
        text: String(c.summary || c.title || "").slice(0, 1000),
        mention: c.mention ? String(c.mention).slice(0, 80) : "",
        card: {
          title: String(c.title || "").slice(0, 160),
          summary: String(c.summary || "").slice(0, 1000),
          fields: Array.isArray(c.fields) ? c.fields.slice(0, 12) : [],
          actions: Array.isArray(c.actions) ? c.actions.slice(0, 6) : []
        }
      }, true);
    },
    pushFileToMobile: function (input) {
      var data = typeof input === "string" ? { filePath: input } : (input && typeof input === "object" ? input : {});
      return postToHost("exo:mobile.push_file", {
        workspaceDir: data.workspaceDir || state.workspaceDir,
        filePath: String(data.filePath || "").slice(0, 500),
        title: String(data.title || "").slice(0, 160),
        mimeType: String(data.mimeType || "").slice(0, 120)
      }, true);
    },
    notify: function (message, level) {
      return postToHost("exo:ui.notify", {
        level: level === "warn" || level === "error" ? level : "info",
        message: String(message || "").slice(0, 400)
      }, false);
    },
    requestHostAction: function (action, payload) {
      return postToHost("exo:host.action", {
        action: String(action || "").slice(0, 80),
        workspaceDir: state.workspaceDir,
        payload: payload && typeof payload === "object" ? payload : {}
      }, true);
    }
  });

  try {
    Object.defineProperty(window, "ExoskeletonBridge", {
      value: bridge,
      writable: false,
      configurable: false,
      enumerable: true
    });
  } catch (_) {
    window.ExoskeletonBridge = bridge;
  }

  postToHost("exo:extension.ready", {
    theme: state.theme,
    workspaceDir: state.workspaceDir,
    slot: state.slot
  }, false);
})();
`.trim();
}

/**
 * Inject Exoskeleton unified CSS theme variables and controlled `window.ExoskeletonBridge`
 * shim into a single-file `micro_html` document's `<head>`.
 */
export function injectMicroHtmlEnvelope(rawHtml, ctx) {
  const theme = ctx.theme === "dark" ? "dark" : "light";
  const slot = ctx.slot === "side_widget" ? "side_widget" : "stage_tab";
  const extId = clean(ctx.extensionId, 64);
  const headInjection = [
    `<style id="exo-injected-theme">\n${renderMicroHtmlThemeCss()}\n</style>`,
    `<script id="exo-injected-bridge">\n${renderMicroHtmlBridgeScript({ ...ctx, theme, slot, extensionId: extId })}\n</script>`,
  ].join("\n");

  let html = String(rawHtml ?? "");

  // Ensure data-theme and data-exo-slot attributes exist on <html> when present
  const htmlTagRe = /<html\b([^>]*)>/i;
  if (htmlTagRe.test(html)) {
    html = html.replace(htmlTagRe, (_match, attrs) => {
      let nextAttrs = attrs || "";
      if (/\bdata-theme\s*=/i.test(nextAttrs)) {
        nextAttrs = nextAttrs.replace(/\bdata-theme\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `data-theme="${theme}"`);
      } else {
        nextAttrs += ` data-theme="${theme}"`;
      }
      if (/\bdata-exo-slot\s*=/i.test(nextAttrs)) {
        nextAttrs = nextAttrs.replace(/\bdata-exo-slot\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `data-exo-slot="${slot}"`);
      } else {
        nextAttrs += ` data-exo-slot="${slot}"`;
      }
      return `<html${nextAttrs}>`;
    });
  }

  const headTagRe = /<head\b[^>]*>/i;
  if (headTagRe.test(html)) {
    const headOpenMatch = headTagRe.exec(html);
    const headCloseIdx = html.search(/<\/head>/i);
    if (headOpenMatch) {
      const headInnerStart = headOpenMatch.index + headOpenMatch[0].length;
      const headInnerEnd = headCloseIdx >= headInnerStart ? headCloseIdx : Math.min(html.length, headInnerStart + 4096);
      const headInner = html.slice(headInnerStart, headInnerEnd);
      const charsetMetaRe = /<meta\b[^>]*(?:\bcharset\s*=|\bhttp-equiv\s*=\s*(?:"content-type"|'content-type'|content-type))[^>]*>/i;
      const charsetMatch = charsetMetaRe.exec(headInner);
      if (charsetMatch) {
        const insertPos = headInnerStart + charsetMatch.index + charsetMatch[0].length;
        return `${html.slice(0, insertPos)}\n${headInjection}${html.slice(insertPos)}`;
      }
      return `${html.slice(0, headInnerStart)}\n${headInjection}${html.slice(headInnerStart)}`;
    }
  }
  if (htmlTagRe.test(html)) {
    return html.replace(htmlTagRe, (m) => `${m}\n<head>\n${headInjection}\n</head>`);
  }
  return `<!doctype html>\n<html lang="zh-CN" data-theme="${theme}" data-exo-slot="${slot}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n${headInjection}\n</head>\n<body>\n${html}\n</body>\n</html>`;
}

function extractDeclaredUiUriFromFile(filePath, namespaceHint = "") {
  if (!filePath || !existsSync(filePath)) return "";
  try {
    const st = statSync(filePath);
    if (!st.isFile() || st.size > 512 * 1024) return "";
    const text = readFileSync(filePath, "utf8");
    const matches = text.match(/\bui:\/\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._/-]+/g) || [];
    const hint = clean(namespaceHint, 60).toLowerCase();
    for (const raw of matches) {
      const uri = raw.replace(/[.,;:'")\]}]+$/, "");
      if (!uri) continue;
      if (hint && !uri.toLowerCase().includes(hint)) continue;
      return clean(uri, 240);
    }
  } catch { /* ignore unreadable declaration file */ }
  return "";
}

function resolveDeclaredResourceUri({
  fullDir,
  pluginMeta,
  parsedMcp,
  pluginKey,
  primaryServer,
  isChemSmith,
  scratchDir,
}) {
  const isUiUri = (v) => typeof v === "string" && /^ui:\/\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._/-]+$/.test(v.trim());

  // 1. Explicit declaration in plugin.json
  for (const cand of [
    pluginMeta?.mcpApp?.resourceUri,
    pluginMeta?.ui?.resourceUri,
    pluginMeta?.resourceUri,
  ]) {
    if (isUiUri(cand)) return clean(cand.trim(), 240);
  }

  // 2. Explicit non-secret URI field in mcp_config.json (never touches `env`)
  const srvCfg = parsedMcp?.mcpServers?.[primaryServer];
  if (srvCfg && typeof srvCfg === "object") {
    for (const cand of [srvCfg.resourceUri, srvCfg.uiResourceUri]) {
      if (isUiUri(cand)) return clean(cand.trim(), 240);
    }
  }

  // 3. Static declaration inside installed plugin server source files
  const nsHint = isChemSmith ? "chemsmith" : (primaryServer || pluginKey);
  for (const rel of ["server/mcp-server.mjs", "server/index.mjs", "mcp_server.py"]) {
    const found = extractDeclaredUiUriFromFile(join(fullDir, rel), nsHint);
    if (found) return found;
  }

  // 4. Real source-repo declaration under scratchDir (when available)
  if (scratchDir && existsSync(scratchDir)) {
    const repoCandidates = [...new Set([
      isChemSmith ? "chemsmith" : "",
      pluginKey,
      primaryServer,
    ].filter(Boolean))];
    for (const repoName of repoCandidates) {
      const repoDir = join(scratchDir, repoName);
      if (!existsSync(repoDir)) continue;
      for (const rel of [
        join("src", repoName, "mcp_server.py"),
        join("shells", "antigravity", "server", "mcp-server.mjs"),
        join("shells", "antigravity", "plugin.json"),
      ]) {
        const found = extractDeclaredUiUriFromFile(join(repoDir, rel), nsHint);
        if (found) return found;
      }
    }
  }

  // 5. Verified ChemSmith default mapping (`ui://chemsmith/canvas.html`) or generic fallback
  if (isChemSmith) return "ui://chemsmith/canvas.html";
  return `ui://${primaryServer}/app`;
}

/**
 * Read-only local discovery of installed compatible MCP App ecosystems under `~/.gemini/config/plugins/`.
 * Never executes plugin binaries and never exposes secrets/env variables.
 */
export function detectCompatibleEcosystems(opts = {}) {
  const hasExplicitPluginsDir = typeof opts.pluginsDir === "string" && opts.pluginsDir.trim().length > 0;
  const pluginsDir = hasExplicitPluginsDir
    ? resolve(opts.pluginsDir.trim())
    : join(homedir(), ".gemini", "config", "plugins");
  const scratchDir = typeof opts.scratchDir === "string" && opts.scratchDir.trim()
    ? resolve(opts.scratchDir.trim())
    : (hasExplicitPluginsDir ? "" : join(homedir(), ".gemini", "antigravity", "scratch"));
  if (!existsSync(pluginsDir)) return [];

  const mountedSet = new Set();
  const mountedPluginIds = new Set();
  if (Array.isArray(opts.mountedExtensions)) {
    for (const ext of opts.mountedExtensions) {
      if (!ext || typeof ext !== "object") continue;
      if (ext.id) mountedSet.add(String(ext.id).toLowerCase());
      if (ext.mcpApp?.pluginId) mountedPluginIds.add(String(ext.mcpApp.pluginId).toLowerCase());
    }
  }

  let entries;
  try {
    entries = readdirSync(pluginsDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dirName = entry.name;
    if (!dirName || dirName.startsWith(".") || dirName.toLowerCase() === "exoskeleton-shell") continue;

    const fullDir = join(pluginsDir, dirName);
    const pluginJsonPath = join(fullDir, "plugin.json");
    const mcpConfigPath = join(fullDir, "mcp_config.json");

    let pluginMeta = null;
    if (existsSync(pluginJsonPath)) {
      try {
        const parsed = JSON.parse(readFileSync(pluginJsonPath, "utf8"));
        if (parsed && typeof parsed === "object") pluginMeta = parsed;
      } catch { /* ignore malformed plugin.json */ }
    }

    let parsedMcp = null;
    let mcpServerNames = [];
    if (existsSync(mcpConfigPath)) {
      try {
        const parsed = JSON.parse(readFileSync(mcpConfigPath, "utf8"));
        if (parsed && typeof parsed === "object" && parsed.mcpServers && typeof parsed.mcpServers === "object") {
          parsedMcp = parsed;
          mcpServerNames = Object.keys(parsed.mcpServers)
            .filter((k) => typeof k === "string" && k.trim())
            .map((k) => clean(k, 80));
        }
      } catch { /* ignore malformed mcp_config.json */ }
    }

    const pluginKey = clean(pluginMeta?.name || dirName, 80).toLowerCase();
    const isChemSmith =
      pluginKey.includes("chemsmith") ||
      dirName.toLowerCase().includes("chemsmith") ||
      mcpServerNames.some((s) => s.toLowerCase().includes("chemsmith"));

    if (isChemSmith) {
      const id = "chemsmith-native-canvas";
      const primaryServer = mcpServerNames.find((s) => s.toLowerCase().includes("chemsmith")) || mcpServerNames[0] || "chemsmith";
      const resourceUri = resolveDeclaredResourceUri({
        fullDir,
        pluginMeta,
        parsedMcp,
        pluginKey: "chemsmith",
        primaryServer,
        isChemSmith: true,
        scratchDir,
      });
      const mounted = mountedSet.has(id) || mountedPluginIds.has("chemsmith");
      const item = {
        id,
        pluginId: "chemsmith",
        name: "ChemSmith 原生化学画板",
        displayName: clean(pluginMeta?.displayName || "ChemSmith Pro", 120),
        version: clean(pluginMeta?.version, 40),
        hostKind: "mcp_app",
        nativeParity: true,
        slot: "view",
        slotTypes: ["stage_tab", "ai_tool"],
        replacesDefaultView: "",
        description: "完整原样承载 ChemSmith 化学画板，外骨骼负责群聊、改前快照与一键推手机 PDF",
        whenToUse: "当用户需要查看、绘制或红笔圈改化学分子与反应式，并借助外骨骼做改前快照、群聊协作或一键推手机 PDF 时使用。",
        kitDoc: DEFAULT_EXTENSION_KIT_DOC,
        mcpApp: {
          pluginId: "chemsmith",
          serverName: primaryServer,
          serverNames: mcpServerNames.length ? mcpServerNames : [primaryServer],
          resourceUri,
          nativeParity: true,
        },
        installed: true,
        mounted,
        mountPayload: {
          id,
          name: "ChemSmith 原生化学画板",
          slot: "view",
          slotTypes: ["stage_tab", "ai_tool"],
          hostKind: "mcp_app",
          nativeParity: true,
          replacesDefaultView: "",
          description: "完整原样承载 ChemSmith 化学画板，外骨骼负责群聊、改前快照与一键推手机 PDF",
          whenToUse: "当用户需要查看、绘制或红笔圈改化学分子与反应式，并借助外骨骼做改前快照、群聊协作或一键推手机 PDF 时使用。",
          kitDoc: DEFAULT_EXTENSION_KIT_DOC,
          mcpApp: {
            pluginId: "chemsmith",
            serverName: primaryServer,
            serverNames: mcpServerNames.length ? mcpServerNames : [primaryServer],
            resourceUri,
            nativeParity: true,
          },
          version: clean(pluginMeta?.version, 40),
          persist: true,
        },
      };
      results.push(item);
      continue;
    }

    // Generic compatible MCP App ecosystem discovery (must have mcp_config.json with mcpServers)
    if (mcpServerNames.length > 0) {
      const safeId = `mcp-${dirName.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56) || "plugin"}`;
      const primaryServer = mcpServerNames[0];
      const resourceUri = resolveDeclaredResourceUri({
        fullDir,
        pluginMeta,
        parsedMcp,
        pluginKey: pluginKey || dirName.toLowerCase(),
        primaryServer,
        isChemSmith: false,
        scratchDir,
      });
      const displayName = clean(pluginMeta?.displayName || pluginMeta?.name || dirName, 120);
      const description = clean(pluginMeta?.description, 320) || `原生承载本机已安装的 ${displayName} MCP 扩展生态`;
      const mounted = mountedSet.has(safeId) || mountedPluginIds.has(pluginKey);
      results.push({
        id: safeId,
        pluginId: pluginKey || dirName.toLowerCase(),
        name: displayName,
        displayName,
        version: clean(pluginMeta?.version, 40),
        hostKind: "mcp_app",
        nativeParity: true,
        slot: "view",
        slotTypes: ["stage_tab", "ai_tool"],
        replacesDefaultView: "",
        description,
        whenToUse: `当任务需要调用本机已安装的 ${displayName} 专业能力或原生界面时挂载使用。`,
        kitDoc: DEFAULT_EXTENSION_KIT_DOC,
        mcpApp: {
          pluginId: pluginKey || dirName.toLowerCase(),
          serverName: primaryServer,
          serverNames: mcpServerNames,
          resourceUri,
          nativeParity: true,
        },
        installed: true,
        mounted,
        mountPayload: {
          id: safeId,
          name: displayName,
          slot: "view",
          slotTypes: ["stage_tab", "ai_tool"],
          hostKind: "mcp_app",
          nativeParity: true,
          description,
          whenToUse: `当任务需要调用本机已安装的 ${displayName} 专业能力或原生界面时挂载使用。`,
          kitDoc: DEFAULT_EXTENSION_KIT_DOC,
          mcpApp: {
            pluginId: pluginKey || dirName.toLowerCase(),
            serverName: primaryServer,
            serverNames: mcpServerNames,
            resourceUri,
            nativeParity: true,
          },
          version: clean(pluginMeta?.version, 40),
          persist: true,
        },
      });
    }
  }

  return results.sort((a, b) => a.id.localeCompare(b.id));
}

export function mountExtensionSlotRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountExtensionSlotRoutes requires WebServer.register()");
  }
  const exoHome = typeof opts.exoHome === "string" && opts.exoHome.trim() ? resolve(opts.exoHome.trim()) : process.cwd();
  const extDir = join(exoHome, "extensions");
  const replacementsFile = join(extDir, VIEW_REPLACEMENTS_FILENAME);
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const getOrigin = typeof opts.getOrigin === "function" ? opts.getOrigin : () => "";
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const pluginsDir = typeof opts.pluginsDir === "string" ? opts.pluginsDir : undefined;
  const getAllowedWorkspaces = typeof opts.getAllowedWorkspaces === "function"
    ? opts.getAllowedWorkspaces
    : () => (Array.isArray(opts.allowedWorkspaces) ? opts.allowedWorkspaces : []);
  const { readJsonBody, sendJson } = opts;

  const runtimeMap = new Map();

  function currentAllowedWorkspaces() {
    let fromOpt = [];
    try {
      const r = getAllowedWorkspaces();
      if (Array.isArray(r)) fromOpt = r;
    } catch { /* ignore */ }
    return filterAuthorizedWorkspaces(fromOpt);
  }

  function loadViewReplacementsState() {
    const empty = { kind: "view_replacements", global: {}, workspaces: {}, updatedAt: null };
    if (!existsSync(replacementsFile)) return empty;
    try {
      const parsed = JSON.parse(readFileSync(replacementsFile, "utf8"));
      if (!parsed || typeof parsed !== "object") return empty;
      return {
        kind: "view_replacements",
        global: parsed.global && typeof parsed.global === "object" ? { ...parsed.global } : {},
        workspaces: parsed.workspaces && typeof parsed.workspaces === "object" ? { ...parsed.workspaces } : {},
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      };
    } catch {
      return empty;
    }
  }

  function saveViewReplacementsState(state) {
    mkdirSync(extDir, { recursive: true });
    atomicWriteJson(replacementsFile, {
      kind: "view_replacements",
      global: state.global || {},
      workspaces: state.workspaces || {},
      updatedAt: new Date().toISOString(),
    });
  }

  function loadDiskExtensions() {
    const out = [];
    if (!existsSync(extDir)) return out;
    const allowedWs = currentAllowedWorkspaces();
    for (const file of readdirSync(extDir)) {
      if (!file.endsWith(".json") || file === VIEW_REPLACEMENTS_FILENAME || file.startsWith("_")) continue;
      try {
        const parsed = JSON.parse(readFileSync(join(extDir, file), "utf8"));
        const norm = normalizeExtensionInput(parsed, "disk", { extDir, allowedWorkspaces: allowedWs, preserveUpdatedAt: true });
        if (norm.ok) out.push(norm.extension);
      } catch { /* ignore malformed drop-in manifest */ }
    }
    return out;
  }

  function getAllExtensionsMap() {
    const byId = new Map();
    for (const ext of loadDiskExtensions()) byId.set(ext.id, ext);
    for (const ext of runtimeMap.values()) byId.set(ext.id, ext);
    return byId;
  }

  function extensionMatchesWorkspace(ext, workspaceDir) {
    if (!workspaceDir) return true;
    if (!Array.isArray(ext.boundWorkspaces) || ext.boundWorkspaces.length === 0) return true;
    const targetKey = canonicalPathKey(workspaceDir);
    return ext.boundWorkspaces.some((ws) => canonicalPathKey(ws) === targetKey);
  }

  function resolveActiveViewReplacements(allEnabledExts, workspaceDir = "") {
    const state = loadViewReplacementsState();
    const byId = new Map(allEnabledExts.map((e) => [e.id, e]));
    const normWs = normalizeWorkspacePath(workspaceDir);
    const wsKey = normWs ? canonicalPathKey(normWs) : "";
    const wsOverrides = wsKey && state.workspaces[wsKey] && typeof state.workspaces[wsKey] === "object"
      ? state.workspaces[wsKey]
      : {};
    const globalOverrides = state.global && typeof state.global === "object" ? state.global : {};

    const active = Object.fromEntries(VALID_REPLACEABLE_DEFAULT_VIEWS.map((v) => [v, null]));
    for (const view of VALID_REPLACEABLE_DEFAULT_VIEWS) {
      // 1. Workspace-specific explicit override (string extensionId or null for builtin)
      if (Object.prototype.hasOwnProperty.call(wsOverrides, view)) {
        const val = wsOverrides[view];
        if (val === null || val === "") {
          active[view] = null;
          continue;
        }
        const ext = byId.get(val);
        if (ext && extensionCanRenderStage(ext) && extensionMatchesWorkspace(ext, normWs)) {
          active[view] = ext.id;
          continue;
        }
      }
      // 2. Global explicit override (string extensionId or null for builtin)
      if (Object.prototype.hasOwnProperty.call(globalOverrides, view)) {
        const val = globalOverrides[view];
        if (val === null || val === "") {
          active[view] = null;
          continue;
        }
        const ext = byId.get(val);
        if (ext && extensionCanRenderStage(ext) && extensionMatchesWorkspace(ext, normWs)) {
          active[view] = ext.id;
          continue;
        }
      }
      // 3. Fallback to the most recently updated stage-capable extension declaring replacesDefaultView === view
      const declared = allEnabledExts
        .filter((ext) => extensionCanRenderStage(ext) && ext.replacesDefaultView === view && extensionMatchesWorkspace(ext, normWs))
        .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))[0];
      active[view] = declared ? declared.id : null;
    }
    return active;
  }

  function listExtensions(filterOrOpts = "") {
    const optsObj = typeof filterOrOpts === "string"
      ? { slot: filterOrOpts }
      : (filterOrOpts && typeof filterOrOpts === "object" ? filterOrOpts : {});
    const cleanSlot = clean(optsObj.slot, 32).toLowerCase();
    const cleanSlotType = clean(optsObj.slotType, 32).toLowerCase();
    const workspaceDir = normalizeWorkspacePath(optsObj.workspaceDir || "");
    const incDisabledRaw = typeof optsObj.includeDisabled === "string"
      ? optsObj.includeDisabled.trim().toLowerCase()
      : "";
    const includeDisabled = optsObj.includeDisabled === true
      || incDisabledRaw === "1"
      || incDisabledRaw === "true"
      || incDisabledRaw === "yes";

    const allExtensions = [...getAllExtensionsMap().values()]
      .sort((a, b) => a.id.localeCompare(b.id));
    const allEnabled = allExtensions.filter((e) => e.enabled !== false);
    const baseList = includeDisabled ? allExtensions : allEnabled;

    const items = baseList.filter((e) => {
      if (cleanSlot && e.slot !== cleanSlot) return false;
      if (cleanSlotType && (!Array.isArray(e.slotTypes) || !e.slotTypes.includes(cleanSlotType))) return false;
      if (workspaceDir && !extensionMatchesWorkspace(e, workspaceDir)) return false;
      return true;
    });

    const activeViewReplacements = resolveActiveViewReplacements(allEnabled, workspaceDir);
    const detectedEcosystems = detectCompatibleEcosystems({
      pluginsDir,
      mountedExtensions: allEnabled,
    });

    const includeBuiltin = optsObj.includeBuiltin === true || optsObj.full === true;
    const builtinSummary = {
      total: BUILTIN_MATURITY_MANIFEST.length,
      verified: BUILTIN_MATURITY_MANIFEST.filter((b) => b.maturity === "verified_production").length,
      prototype: BUILTIN_MATURITY_MANIFEST.filter((b) => b.maturity === "prototype").length,
    };

    return {
      ok: true,
      count: items.length,
      extensionsDir: extDir,
      extensions: items,
      activeViewReplacements,
      detectedEcosystems,
      kitDoc: DEFAULT_EXTENSION_KIT_DOC,
      builtinSummary,
      ...(includeBuiltin ? { builtinCapabilities: BUILTIN_MATURITY_MANIFEST } : {}),
      contractHint: {
        registerEndpoint: `${getOrigin()}/api/exoskeleton/extensions`,
        registerAliasEndpoint: `${getOrigin()}/api/exoskeleton/extensions/register`,
        updateEndpoint: `${getOrigin()}/api/exoskeleton/extensions/:id`,
        replaceViewEndpoint: `${getOrigin()}/api/exoskeleton/extensions/replace-view`,
        healthEndpoint: `${getOrigin()}/api/exoskeleton/extensions/health`,
        viewEndpoint: `${getOrigin()}/api/exoskeleton/extensions/view`,
        dropInDir: extDir,
        kitDoc: DEFAULT_EXTENSION_KIT_DOC,
        supportedSlots: [...VALID_SLOTS],
        supportedSlotTypes: [...VALID_SLOT_TYPES],
        supportedHostKinds: [...VALID_HOST_KINDS],
        replaceableDefaultViews: [...VALID_REPLACEABLE_DEFAULT_VIEWS],
        viewQueryParams: ["id", "theme", "workspaceDir", "slot", "exoOrigin"],
        freedomNotice: "任何用户、第三方或 Agent 均可挂载大屏平权标签（stage_tab）、右侧随行卡（side_widget）或 AI 工具（ai_tool），支持原样承载原生 MCP App / 本地回环 Web 与单文件微扩展，并可一键替代或随时切回内置视图。",
      },
    };
  }

  function registerExtension(body = {}) {
    const allowedWs = currentAllowedWorkspaces();
    const norm = normalizeExtensionInput(body, body.persist === true ? "disk" : "runtime", {
      extDir,
      allowedWorkspaces: allowedWs,
    });
    if (!norm.ok) return { ok: false, status: 400, error: norm.error };
    const ext = norm.extension;
    if (body.persist === true) {
      mkdirSync(extDir, { recursive: true });
      atomicWriteJson(join(extDir, `${ext.id}.json`), ext);
      runtimeMap.delete(ext.id);
    } else {
      runtimeMap.set(ext.id, ext);
    }

    // Only clear a stale global null-override when registering a GLOBAL stage-capable extension.
    // Workspace-scoped extensions must NEVER alter the user's explicit global builtin preference for other workspaces.
    if (ext.replacesDefaultView && extensionCanRenderStage(ext) && existsSync(replacementsFile)) {
      const isGlobalExt = !Array.isArray(ext.boundWorkspaces) || ext.boundWorkspaces.length === 0;
      const repState = loadViewReplacementsState();
      let dirty = false;
      if (isGlobalExt && repState.global && repState.global[ext.replacesDefaultView] === null) {
        delete repState.global[ext.replacesDefaultView];
        dirty = true;
      } else if (!isGlobalExt && repState.workspaces) {
        for (const ws of ext.boundWorkspaces) {
          const wsKey = canonicalPathKey(ws);
          if (repState.workspaces[wsKey] && repState.workspaces[wsKey][ext.replacesDefaultView] === null) {
            delete repState.workspaces[wsKey][ext.replacesDefaultView];
            dirty = true;
          }
        }
      }
      if (dirty) saveViewReplacementsState(repState);
    }

    emitEvent("extensions.updated", { action: "register", extension: ext, at: ext.updatedAt });
    return {
      ok: true,
      persisted: body.persist === true,
      extension: ext,
      ...(norm.warning ? { warning: norm.warning } : {}),
      message: `已挂载扩展「${ext.name}」（槽位：${ext.slotTypes.join("+")}，宿主：${ext.hostKind}${ext.replacesDefaultView ? `，可替代内置 ${ext.replacesDefaultView}` : ""}）。`,
    };
  }

  function updateExtension(id, patch = {}) {
    const cleanId = clean(id || patch?.id || patch?.extensionId, 64);
    if (!cleanId || !SAFE_ID_RE.test(cleanId)) {
      return { ok: false, status: 400, error: "需要提供合法的扩展 id" };
    }
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
      return { ok: false, status: 400, error: "更新内容必须为 JSON 对象" };
    }
    const existing = getAllExtensionsMap().get(cleanId);
    if (!existing) {
      return { ok: false, status: 404, error: `未找到扩展：${cleanId}` };
    }

    const merged = {
      ...existing,
      id: existing.id,
      registeredAt: existing.registeredAt,
    };

    const assignStrOrClear = (key) => {
      if (patch[key] !== undefined) {
        merged[key] = patch[key] === null ? "" : patch[key];
      }
    };
    assignStrOrClear("name");
    assignStrOrClear("description");
    assignStrOrClear("url");
    assignStrOrClear("endpoint");
    assignStrOrClear("healthUrl");
    assignStrOrClear("whenToUse");
    assignStrOrClear("htmlPath");

    if (patch.enabled !== undefined) merged.enabled = Boolean(patch.enabled);
    if (patch.boundWorkspaces !== undefined) merged.boundWorkspaces = patch.boundWorkspaces;
    if (patch.slotTypes !== undefined) {
      merged.slotTypes = patch.slotTypes;
      if (patch.slot === undefined) delete merged.slot;
    }
    if (patch.slot !== undefined) merged.slot = patch.slot;
    if (patch.replacesDefaultView !== undefined) {
      merged.replacesDefaultView = patch.replacesDefaultView === null ? "" : patch.replacesDefaultView;
      if (patch.replaces === undefined) merged.replaces = merged.replacesDefaultView;
    } else if (patch.replaces !== undefined) {
      merged.replaces = patch.replaces === null ? "" : patch.replaces;
      merged.replacesDefaultView = "";
    }
    if (patch.mcpApp !== undefined) merged.mcpApp = patch.mcpApp;
    if (patch.capabilities !== undefined) merged.capabilities = patch.capabilities;
    if (patch.passWorkspaceParam !== undefined) merged.passWorkspaceParam = patch.passWorkspaceParam;

    const diskPath = join(extDir, `${cleanId}.json`);
    const wasPersisted = existing.source === "disk" || existsSync(diskPath);
    const shouldPersist = wasPersisted || patch.persist !== false;

    const norm = normalizeExtensionInput(merged, shouldPersist ? "disk" : "runtime", {
      extDir,
      allowedWorkspaces: currentAllowedWorkspaces(),
    });
    if (!norm.ok) return { ok: false, status: 400, error: norm.error };

    const ext = norm.extension;
    if (shouldPersist) {
      mkdirSync(extDir, { recursive: true });
      atomicWriteJson(diskPath, ext);
      runtimeMap.delete(ext.id);
    } else {
      runtimeMap.set(ext.id, ext);
    }

    // Synchronize explicit view replacements whenever an extension is disabled, loses stage_tab, narrows workspaces, or updates replacesDefaultView
    if (existsSync(replacementsFile)) {
      const repState = loadViewReplacementsState();
      let dirty = false;
      const canStage = extensionCanRenderStage(ext);
      const isGlobalExt = !Array.isArray(ext.boundWorkspaces) || ext.boundWorkspaces.length === 0;

      // Remove invalid explicit references pointing to this extension
      for (const view of VALID_REPLACEABLE_DEFAULT_VIEWS) {
        if (repState.global && repState.global[view] === ext.id && (!canStage || !isGlobalExt)) {
          delete repState.global[view];
          dirty = true;
        }
      }
      for (const wsKey of Object.keys(repState.workspaces || {})) {
        const map = repState.workspaces[wsKey];
        if (!map || typeof map !== "object") continue;
        const matchesWs = isGlobalExt || ext.boundWorkspaces.some((w) => canonicalPathKey(w) === wsKey);
        for (const view of VALID_REPLACEABLE_DEFAULT_VIEWS) {
          if (map[view] === ext.id && (!canStage || !matchesWs)) {
            delete map[view];
            dirty = true;
          }
        }
      }

      const rdvChanged = patch.replacesDefaultView !== undefined || patch.replaces !== undefined;
      if (rdvChanged && canStage && ext.replacesDefaultView) {
        if (isGlobalExt && repState.global && repState.global[ext.replacesDefaultView] === null) {
          delete repState.global[ext.replacesDefaultView];
          dirty = true;
        } else if (!isGlobalExt && repState.workspaces) {
          for (const ws of ext.boundWorkspaces) {
            const wsKey = canonicalPathKey(ws);
            if (repState.workspaces[wsKey] && repState.workspaces[wsKey][ext.replacesDefaultView] === null) {
              delete repState.workspaces[wsKey][ext.replacesDefaultView];
              dirty = true;
            }
          }
        }
      }

      if (dirty) saveViewReplacementsState(repState);
    }

    emitEvent("extensions.updated", { action: "update", extension: ext, at: ext.updatedAt });
    return {
      ok: true,
      persisted: shouldPersist,
      extension: ext,
      ...(norm.warning ? { warning: norm.warning } : {}),
      message: `已更新扩展「${ext.name}」${ext.enabled === false ? "（已停用）" : ""}。`,
    };
  }

  async function checkExtensionHealth(params = {}) {
    const id = clean(params.id || params.extensionId, 64);
    if (!id || !SAFE_ID_RE.test(id)) {
      return { ok: false, status: 400, error: "需要提供合法的扩展 id" };
    }
    const ext = getAllExtensionsMap().get(id);
    if (!ext) {
      return { ok: false, status: 404, error: `未找到扩展：${id}` };
    }

    if (ext.hostKind === "micro_html") {
      const t0 = Date.now();
      const allowedRoots = filterAuthorizedWorkspaces(currentAllowedWorkspaces(), ext.boundWorkspaces);
      const pathRes = resolveSafeMicroHtmlPath(ext.htmlPath, { extDir, allowedRoots });
      if (!pathRes.ok) {
        return {
          ok: true,
          id: ext.id,
          hostKind: ext.hostKind,
          reachable: false,
          statusCode: null,
          latencyMs: Date.now() - t0,
          targetUrl: ext.htmlPath || "",
          error: pathRes.error,
        };
      }
      try {
        if (!existsSync(pathRes.resolvedPath) || !isRealPathInsideRoot(pathRes.resolvedPath, pathRes.matchedRoot)) {
          return {
            ok: true,
            id: ext.id,
            hostKind: ext.hostKind,
            reachable: false,
            statusCode: null,
            latencyMs: Date.now() - t0,
            targetUrl: pathRes.resolvedPath,
            error: "微扩展 HTML 文件不存在或超出安全目录边界",
          };
        }
        const st = statSync(pathRes.resolvedPath);
        if (!st.isFile()) {
          return {
            ok: true,
            id: ext.id,
            hostKind: ext.hostKind,
            reachable: false,
            statusCode: null,
            latencyMs: Date.now() - t0,
            targetUrl: pathRes.resolvedPath,
            error: "微扩展入口不是普通文件",
          };
        }
        accessSync(pathRes.resolvedPath, fsConstants.R_OK);
        return {
          ok: true,
          id: ext.id,
          hostKind: ext.hostKind,
          reachable: true,
          statusCode: 200,
          latencyMs: Date.now() - t0,
          targetUrl: pathRes.resolvedPath,
        };
      } catch (err) {
        return {
          ok: true,
          id: ext.id,
          hostKind: ext.hostKind,
          reachable: false,
          statusCode: null,
          latencyMs: Date.now() - t0,
          targetUrl: pathRes.resolvedPath,
          error: err instanceof Error ? err.message : "微扩展文件不可读",
        };
      }
    }

    if (ext.hostKind === "mcp_app") {
      return {
        ok: true,
        id: ext.id,
        hostKind: ext.hostKind,
        reachable: true,
        statusCode: 200,
        latencyMs: 0,
        targetUrl: ext.mcpApp?.resourceUri || ext.mcpApp?.entryUrl || ext.url || "",
        note: "原生 MCP App 扩展由宿主容器直接承载，无需独立 HTTP 服务探活。",
      };
    }

    const probe = await probeLoopbackHealth(ext.healthUrl || ext.url || ext.endpoint || "", HEALTH_PROBE_TIMEOUT_MS);
    return {
      ok: true,
      id: ext.id,
      hostKind: ext.hostKind,
      ...probe,
    };
  }

  function unregisterExtension(body = {}) {
    const id = clean(body.id || body.extensionId, 64);
    if (!id || !SAFE_ID_RE.test(id)) return { ok: false, status: 400, error: "需要提供合法的扩展 id" };
    let removed = runtimeMap.delete(id);
    const diskPath = join(extDir, `${id}.json`);
    if (existsSync(diskPath)) {
      try { rmSync(diskPath, { force: true }); removed = true; } catch {}
    }
    // Clean up any view replacement references pointing to this extension
    const repState = loadViewReplacementsState();
    let dirty = false;
    for (const view of VALID_REPLACEABLE_DEFAULT_VIEWS) {
      if (repState.global[view] === id) {
        delete repState.global[view];
        dirty = true;
      }
    }
    for (const wsKey of Object.keys(repState.workspaces)) {
      const map = repState.workspaces[wsKey];
      if (!map || typeof map !== "object") continue;
      for (const view of VALID_REPLACEABLE_DEFAULT_VIEWS) {
        if (map[view] === id) {
          delete map[view];
          dirty = true;
        }
      }
    }
    if (dirty) saveViewReplacementsState(repState);

    if (removed) emitEvent("extensions.updated", { action: "unregister", id, at: new Date().toISOString() });
    return { ok: true, id, removed };
  }

  function replaceDefaultView(body = {}) {
    const view = normalizeReplaceableViewName(body.view ?? body.viewKey ?? body.target ?? body.defaultView);
    if (!view) {
      return {
        ok: false,
        status: 400,
        error: `view 必须为 ${VALID_REPLACEABLE_DEFAULT_VIEWS.join(" | ")} 之一`,
      };
    }

    const rawWs = typeof body.workspaceDir === "string" ? body.workspaceDir.trim() : "";
    const workspaceDir = rawWs ? normalizeWorkspacePath(rawWs) : "";
    if (rawWs && !workspaceDir) {
      return { ok: false, status: 400, error: "workspaceDir 路径格式无效" };
    }

    const restoreBuiltin =
      body.restoreBuiltin === true ||
      body.action === "restore_builtin" ||
      body.extensionId === null ||
      body.extensionId === "" ||
      String(body.extensionId || body.id || "").trim().toLowerCase() === "builtin";

    const targetExtId = restoreBuiltin ? "" : clean(body.extensionId || body.id, 64);
    const allMap = getAllExtensionsMap();
    const allEnabled = [...allMap.values()].filter((e) => e.enabled !== false);

    if (!restoreBuiltin) {
      if (!targetExtId || !SAFE_ID_RE.test(targetExtId)) {
        return { ok: false, status: 400, error: "请提供合法的 extensionId，或传 restoreBuiltin: true 切回内置视图" };
      }
      const ext = allMap.get(targetExtId);
      if (!ext || ext.enabled === false) {
        return { ok: false, status: 404, error: `未找到已启用的扩展：${targetExtId}` };
      }
      if (!extensionCanRenderStage(ext)) {
        return { ok: false, status: 400, error: `扩展「${ext.name}」不包含 stage_tab 主舞台槽位，无法替代默认视图` };
      }
      if (workspaceDir && !extensionMatchesWorkspace(ext, workspaceDir)) {
        return { ok: false, status: 400, error: `扩展「${ext.name}」未绑定到当前工作区，无法替换该空间默认视图` };
      }
    }

    const repState = loadViewReplacementsState();
    if (workspaceDir) {
      const wsKey = canonicalPathKey(workspaceDir);
      if (!repState.workspaces[wsKey] || typeof repState.workspaces[wsKey] !== "object") {
        repState.workspaces[wsKey] = {};
      }
      repState.workspaces[wsKey][view] = restoreBuiltin ? null : targetExtId;
    } else {
      repState.global[view] = restoreBuiltin ? null : targetExtId;
    }
    saveViewReplacementsState(repState);

    const activeViewReplacements = resolveActiveViewReplacements(allEnabled, workspaceDir);
    emitEvent("extensions.view_replaced", {
      view,
      workspaceDir: workspaceDir || null,
      extensionId: restoreBuiltin ? null : targetExtId,
      restoredBuiltin: restoreBuiltin,
      at: new Date().toISOString(),
    });

    return {
      ok: true,
      view,
      workspaceDir: workspaceDir || "",
      mode: restoreBuiltin ? "builtin" : "extension",
      extensionId: restoreBuiltin ? null : targetExtId,
      restoredBuiltin: restoreBuiltin,
      activeViewReplacements,
      message: restoreBuiltin
        ? `已将「${view}」一键切回外骨骼内置默认视图。`
        : `已将「${view}」切换为扩展「${targetExtId}」，随时可一键切回内置。`,
    };
  }

  function resolveExtensionView(params = {}) {
    const id = clean(params.id || params.extensionId, 64);
    if (!id || !SAFE_ID_RE.test(id)) {
      return { ok: false, status: 400, error: "需要提供合法的扩展 id" };
    }
    const theme = clean(params.theme, 16).toLowerCase() === "dark" ? "dark" : "light";
    const rawWs = typeof params.workspaceDir === "string" ? params.workspaceDir.trim() : "";
    const workspaceDir = rawWs ? normalizeWorkspacePath(rawWs) : "";
    if (rawWs && !workspaceDir) {
      return { ok: false, status: 400, error: "workspaceDir 路径格式无效" };
    }

    const ext = getAllExtensionsMap().get(id);
    if (!ext || ext.enabled === false) {
      return { ok: false, status: 404, error: `未找到已启用的扩展：${id}` };
    }
    if (workspaceDir && !extensionMatchesWorkspace(ext, workspaceDir)) {
      return { ok: false, status: 403, error: `扩展「${ext.name}」仅绑定到指定工作区，当前工作区不可访问` };
    }

    const rawSlotParam = clean(params.slot, 32).toLowerCase();
    const requestedSlot = rawSlotParam === "side_widget" || rawSlotParam === "stage_tab"
      ? rawSlotParam
      : (ext.slotTypes.includes("stage_tab") ? "stage_tab" : "side_widget");

    if (ext.hostKind === "micro_html") {
      // Strictly trust only extDir and daemon-mounted authorized workspaces (narrowed by
      // validated boundWorkspaces if declared). Never expand allowlist from untrusted
      // `boundWorkspaces` or query parameter `workspaceDir`.
      const allowedRoots = filterAuthorizedWorkspaces(currentAllowedWorkspaces(), ext.boundWorkspaces);
      const pathRes = resolveSafeMicroHtmlPath(ext.htmlPath, { extDir, allowedRoots });
      if (!pathRes.ok) {
        return { ok: false, status: pathRes.status || 403, error: pathRes.error };
      }
      if (!existsSync(pathRes.resolvedPath)) {
        return { ok: false, status: 404, error: `微扩展文件不存在：${ext.id}` };
      }
      if (!isRealPathInsideRoot(pathRes.resolvedPath, pathRes.matchedRoot)) {
        return { ok: false, status: 403, error: "安全拦截：微扩展真实路径越出允许目录" };
      }
      let st;
      try { st = statSync(pathRes.resolvedPath); } catch {
        return { ok: false, status: 404, error: `无法读取微扩展文件状态：${ext.id}` };
      }
      if (!st.isFile()) {
        return { ok: false, status: 400, error: "微扩展入口必须为普通 HTML 文件" };
      }
      if (st.size > MAX_MICRO_HTML_BYTES) {
        return { ok: false, status: 413, error: "单文件微扩展大小超过 2MB 安全上限" };
      }
      const rawHtml = readFileSync(pathRes.resolvedPath, "utf8");
      const html = injectMicroHtmlEnvelope(rawHtml, {
        extensionId: ext.id,
        theme,
        workspaceDir,
        slot: requestedSlot,
        origin: getOrigin(),
      });
      return {
        ok: true,
        kind: "html",
        extensionId: ext.id,
        hostKind: "micro_html",
        csp: MICRO_HTML_CSP,
        html,
      };
    }

    if (ext.hostKind === "local_web") {
      const safeUrl = normalizeLoopbackUrl(ext.url);
      if (!safeUrl) {
        return { ok: false, status: 403, error: "安全拦截：local_web 扩展地址必须为本机回环 HTTP/HTTPS" };
      }
      const embed = new URL(safeUrl);
      if (ext.passWorkspaceParam !== false) {
        if (workspaceDir) embed.searchParams.set("workspaceDir", workspaceDir);
        embed.searchParams.set("theme", theme);
        embed.searchParams.set("slot", requestedSlot);
        const origin = getOrigin();
        if (origin) embed.searchParams.set("exoOrigin", origin);
      }
      return {
        ok: true,
        kind: "json",
        payload: {
          ok: true,
          mode: "native_host",
          id: ext.id,
          name: ext.name,
          hostKind: "local_web",
          nativeParity: true,
          slot: ext.slot,
          slotTypes: ext.slotTypes,
          requestedSlot,
          theme,
          workspaceDir,
          replacesDefaultView: ext.replacesDefaultView,
          url: safeUrl,
          embedUrl: embed.toString(),
          whenToUse: ext.whenToUse,
          kitDoc: ext.kitDoc,
          sandboxPolicy: "allow-scripts allow-same-origin allow-forms allow-downloads",
          hostNotice: "由主舞台原样完整 iframe 承载本机回环 Web 扩展，外骨骼仅提供工作区/主题上下文、群聊与推手机协作。",
        },
      };
    }

    // hostKind === "mcp_app"
    const entryUrl = ext.mcpApp?.entryUrl || ext.url || "";
    const safeEntryUrl = entryUrl ? normalizeLoopbackUrl(entryUrl) : "";
    if (entryUrl && !safeEntryUrl) {
      return { ok: false, status: 403, error: "安全拦截：mcp_app 入口地址仅允许本机回环地址" };
    }
    return {
      ok: true,
      kind: "json",
      payload: {
        ok: true,
        mode: "native_host",
        id: ext.id,
        name: ext.name,
        hostKind: "mcp_app",
        nativeParity: true,
        slot: ext.slot,
        slotTypes: ext.slotTypes,
        requestedSlot,
        theme,
        workspaceDir,
        replacesDefaultView: ext.replacesDefaultView,
        whenToUse: ext.whenToUse,
        kitDoc: ext.kitDoc,
        mcpApp: {
          ...(ext.mcpApp || {}),
          ...(safeEntryUrl ? { entryUrl: safeEntryUrl } : {}),
          nativeParity: true,
        },
        hostNotice: "由宿主原生 MCP App 容器原样完整承载该专业生态，外骨骼负责群聊协同、改前快照与一键推手机能力。",
      },
    };
  }

  const reg = (path, methods, fn) => {
    const allowed = new Set((Array.isArray(methods) ? methods : [methods]).map((m) => String(m).toUpperCase()));
    return webServer.register({
      kind: "exact",
      path,
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        const method = (req.method || "GET").toUpperCase();
        if (!allowed.has(method)) {
          res.setHeader?.("allow", [...allowed].join(", "));
          sendJson(res, 405, { ok: false, error: `仅支持 ${[...allowed].join(" / ")}` });
          return;
        }
        await fn(req, res, method);
      },
    });
  };

  const disposers = [
    reg("/api/exoskeleton/extensions", ["GET", "POST"], async (req, res, method) => {
      if (method === "GET") {
        const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
        const incRaw = (sp.get("includeBuiltin") || sp.get("full") || "").trim().toLowerCase();
        const includeBuiltin = incRaw === "1" || incRaw === "true" || incRaw === "yes";
        const incDisRaw = (sp.get("includeDisabled") || "").trim().toLowerCase();
        const includeDisabled = incDisRaw === "1" || incDisRaw === "true" || incDisRaw === "yes";
        sendJson(res, 200, listExtensions({
          slot: sp.get("slot") || "",
          slotType: sp.get("slotType") || "",
          workspaceDir: sp.get("workspaceDir") || "",
          includeBuiltin,
          includeDisabled,
        }));
        return;
      }
      let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
      const r = registerExtension(body);
      sendJson(res, r.ok ? 200 : (r.status || 400), r);
    }),
    reg("/api/exoskeleton/extensions/register", "POST", async (req, res) => {
      let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
      const r = registerExtension(body);
      sendJson(res, r.ok ? 200 : (r.status || 400), r);
    }),
    reg("/api/exoskeleton/extensions/unregister", "POST", async (req, res) => {
      let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
      const r = unregisterExtension(body);
      sendJson(res, r.ok ? 200 : (r.status || 400), r);
    }),
    reg("/api/exoskeleton/extensions/replace-view", "POST", async (req, res) => {
      let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
      const r = replaceDefaultView(body);
      sendJson(res, r.ok ? 200 : (r.status || 400), r);
    }),
    reg("/api/exoskeleton/extensions/health", "GET", async (req, res) => {
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      const r = await checkExtensionHealth({
        id: sp.get("id") || sp.get("extensionId") || "",
      });
      sendJson(res, r.ok ? 200 : (r.status || 400), r);
    }),
    reg("/api/exoskeleton/extensions/view", ["GET", "HEAD"], async (req, res, method) => {
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      const r = resolveExtensionView({
        id: sp.get("id") || "",
        theme: sp.get("theme") || "light",
        workspaceDir: sp.get("workspaceDir") || "",
        slot: sp.get("slot") || "",
      });
      if (!r.ok) {
        sendJson(res, r.status || 400, { ok: false, error: r.error });
        return;
      }
      if (r.kind === "html") {
        if (res.writableEnded) return;
        res.statusCode = 200;
        res.setHeader?.("content-type", "text/html; charset=utf-8");
        res.setHeader?.("cache-control", "no-store");
        res.setHeader?.("referrer-policy", "no-referrer");
        res.setHeader?.("x-content-type-options", "nosniff");
        res.setHeader?.("content-security-policy", r.csp);
        res.setHeader?.("x-exoskeleton-extension-id", r.extensionId);
        res.setHeader?.("x-exoskeleton-extension-host", r.hostKind);
        res.end?.(method === "HEAD" ? undefined : r.html);
        return;
      }
      if (method === "HEAD") {
        res.statusCode = 200;
        res.setHeader?.("content-type", "application/json; charset=utf-8");
        res.setHeader?.("cache-control", "no-store");
        res.end?.();
        return;
      }
      sendJson(res, 200, r.payload);
    }),
    webServer.register({
      kind: "prefix",
      path: "/api/exoskeleton/extensions/",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        let pathname = "/";
        try { pathname = new URL(req.url || "/", "http://127.0.0.1").pathname; } catch { pathname = "/"; }
        const prefix = "/api/exoskeleton/extensions/";
        const rest = pathname.startsWith(prefix) ? pathname.slice(prefix.length).replace(/\/+$/, "") : "";
        if (!rest || rest.includes("/") || rest === "register" || rest === "unregister" || rest === "replace-view" || rest === "health" || rest === "view") {
          sendJson(res, 404, { ok: false, error: `Not found: ${pathname}` });
          return;
        }
        const method = (req.method || "GET").toUpperCase();
        if (method !== "DELETE" && method !== "PATCH") {
          res.setHeader?.("allow", "PATCH, DELETE");
          sendJson(res, 405, { ok: false, error: "仅支持 PATCH / DELETE" });
          return;
        }
        let targetId = "";
        try { targetId = decodeURIComponent(rest).trim(); } catch {
          sendJson(res, 400, { ok: false, error: "扩展 id 编码不合法" });
          return;
        }
        if (method === "PATCH") {
          let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
          const r = updateExtension(targetId, body);
          sendJson(res, r.ok ? 200 : (r.status || 400), r);
          return;
        }
        const r = unregisterExtension({ id: targetId });
        sendJson(res, r.ok ? 200 : (r.status || 400), r);
      },
    }),
  ];

  return {
    listExtensions,
    registerExtension,
    updateExtension,
    unregisterExtension,
    replaceDefaultView,
    checkExtensionHealth,
    resolveExtensionView,
    detectCompatibleEcosystems: (extraOpts = {}) =>
      detectCompatibleEcosystems({
        pluginsDir,
        mountedExtensions: [...getAllExtensionsMap().values()].filter((e) => e.enabled !== false),
        ...extraOpts,
      }),
    getBuiltinMaturity: () => BUILTIN_MATURITY_MANIFEST,
    dispose() { while (disposers.length) { try { disposers.pop()?.(); } catch {} } },
  };
}
