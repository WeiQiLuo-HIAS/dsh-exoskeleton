/** Local Markdown playbooks and reusable roles. Never resolve a caller-supplied directory. */
import { isUtf8 } from "node:buffer";
import { randomUUID } from "node:crypto";
import {
  closeSync, constants, fstatSync, futimesSync, lstatSync, openSync, readFileSync,
  readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { parseFrontmatter } from "./chunker.mjs";
import { sha256 } from "./fs-utils.mjs";

const PREFIX = "cortex/playbooks/";
const MAX_BYTES = 2 * 1024 * 1024;
const INVALID_NAME = /[\\/:*?"<>|#%\u0000-\u001f\u007f]/u;
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$) *(?:\.|$)/i;
const EDITABLE = ["kind", "title", "summary", "appliesTo", "body"];
const OWN_META = new Set(["kind", "title", "summary", "appliesTo", "updatedAt"]);

class PlaybookError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function fail(status, message) { throw new PlaybookError(status, message); }

function run(fn) {
  try { return fn(); }
  catch (err) {
    if (err instanceof PlaybookError) return { ok: false, status: err.status, error: err.message };
    if (err.code === "ENOENT") return { ok: false, status: 404, error: "找不到这份文件，请刷新列表。" };
    if (err.code === "EEXIST") return { ok: false, status: 409, error: "已有同名文件，请换一个名称。" };
    // Never include absolute OS paths or document contents in error responses.
    return { ok: false, status: 500, error: "无法读写本地文件，请检查目录权限和磁盘空间。" };
  }
}

function validName(name) {
  return /^[^.\s].*\.md$/iu.test(name) && !INVALID_NAME.test(name) && !DEVICE_NAME.test(name)
    && name.isWellFormed() && Buffer.byteLength(name) <= 255;
}

function fileName(path) {
  const name = typeof path === "string" && path.startsWith(PREFIX) ? path.slice(PREFIX.length) : "";
  if (!validName(name)) fail(400, "请使用列表返回的 cortex/playbooks/ 下的单个 Markdown 文件路径。");
  return name;
}

function nameForTitle(title) {
  const stem = [...title.normalize("NFC")].slice(0, 60).map((c) => INVALID_NAME.test(c) ? "-" : c)
    .join("").replace(/^[.\s]+|[.\s]+$/g, "");
  return validName(stem + ".md") ? stem + ".md" : "playbook-" + sha256(title).slice(0, 16) + ".md";
}

function safeDirectory(cortexDir) {
  const folder = join(cortexDir, "playbooks");
  const expected = join(realpathSync.native(dirname(cortexDir)), "cortex", "playbooks");
  if (!lstatSync(cortexDir).isDirectory() || !lstatSync(folder).isDirectory() ||
      realpathSync.native(folder) !== expected) {
    fail(403, "卡片目录必须是本地普通目录，不能使用链接。");
  }
  return folder;
}

function regularFile(file) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1) fail(403, "只允许使用普通 Markdown 文件，不能使用链接。");
  if (stat.size > MAX_BYTES) fail(413, "这份文件超过了 2 MB。");
  return stat;
}

function readDocument(folder, name) {
  const file = join(folder, name);
  const before = regularFile(file);
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (stat.dev !== before.dev || stat.ino !== before.ino || !stat.isFile() || stat.nlink !== 1 ||
        stat.size !== before.size) fail(409, "文件已变更，请重新打开。");
    const data = readFileSync(fd);
    if (!isUtf8(data) || data.includes(0)) fail(422, "请使用 UTF-8 Markdown 文本。");
    return { stat, ...parseDocument(name, data.toString("utf8"), stat.mtimeMs) };
  } finally {
    closeSync(fd);
  }
}

// Keep hand-written inline comments when a managed field is replaced. Literal
// '#' characters inside quoted titles, summaries and scopes are data.
function fieldValue(value, extra) {
  let quote = "";
  for (let i = 0; i < value.length; i += 1) {
    const c = value[i];
    if (quote) {
      if (c === "\\" && quote === '"') i += 1;
      else if (c === quote) quote = "";
    } else if ((c === '"' || c === "'") && (!i || /[\s[,]/.test(value[i - 1]))) {
      quote = c;
    } else if (c === "#" && (!i || /\s/.test(value[i - 1]))) {
      extra.push(value.slice(i));
      value = value.slice(0, i).trimEnd();
      break;
    }
  }
  if (value.startsWith('"') || value.startsWith("[")) {
    try { return JSON.parse(value); } catch { /* older YAML subset */ }
  }
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  return value;
}

// Old files can be plain Markdown, or contain domain, preconditions, tags,
// evidence and environment fields. Keep unowned header lines, including comments.
export function playbookHeader(name, raw) {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const { meta, body, bodyStartLine } = parseFrontmatter(text);
  const extra = [];
  let ownList = false;
  for (const line of text.split("\n", bodyStartLine - 1).slice(1, -1)) {
    const entry = /^([\w-]+)\s*:\s*(.*)$/.exec(line);
    if (entry && OWN_META.has(entry[1])) {
      const key = entry[1];
      const value = fieldValue(entry[2].trim(), extra);
      ownList = key === "appliesTo" && value === "";
      if (ownList) meta[key] = [];
      else if (key !== "appliesTo" || Array.isArray(value) || !value.startsWith("[")) meta[key] = value;
      continue;
    }
    const scope = ownList && /^\s*-\s+(.+)$/.exec(line);
    if (scope) {
      meta.appliesTo.push(fieldValue(scope[1].trim(), extra));
      continue;
    }
    if (entry) ownList = false;
    extra.push(line);
  }
  const kind = meta.kind ?? "playbook";
  const scopes = Array.isArray(meta.appliesTo) ? meta.appliesTo : [meta.appliesTo];
  const appliesTo = scopes.filter((v) => typeof v === "string" && v.trim());
  const title = typeof meta.title === "string" && meta.title.trim() ? meta.title :
    body.match(/^#\s+(.+)$/m)?.[1]?.trim() || name.slice(0, -3);
  const summary = typeof meta.summary === "string" ? meta.summary :
    body.split("\n").find((line) => line.trim() && !/^#/.test(line))?.trim().slice(0, 160) || "";
  return { fields: { kind, title, summary, appliesTo }, meta, body, extra };
}

function parseDocument(name, raw, mtimeMs) {
  const { fields, meta, body, extra } = playbookHeader(name, raw);
  if (!["playbook", "role"].includes(fields.kind) || meta.protected === true) {
    fail(403, "这份文件不属于可编辑的情景卡或角色卡。");
  }
  const updatedAt = typeof meta.updatedAt === "string" ? meta.updatedAt : new Date(mtimeMs).toISOString();
  const item = { path: PREFIX + name, ...fields, updatedAt, version: sha256(raw), body };
  return { item, extra };
}

function fields(input, previous = {}) {
  const value = { kind: "playbook", summary: "", appliesTo: [], ...previous, ...input };
  if (!["playbook", "role"].includes(value.kind)) fail(400, "情景卡请用 playbook，角色卡请用 role。");
  for (const key of ["title", "summary", "body"]) {
    const str = value[key];
    if (typeof str !== "string" || !str.isWellFormed() || str.includes("\0") ||
        (key !== "summary" && !str.trim())) fail(400, "请填写标题和正文，摘要可以留空。");
  }
  if (/[\r\n]/.test(value.title)) fail(400, "标题请写成一行。");
  if (!Array.isArray(value.appliesTo) || !value.appliesTo.every((v) =>
    typeof v === "string" && v.trim() && v.isWellFormed() && !/[\r\n\0]/.test(v))) {
    fail(400, "适用范围应为非空字符串组成的数组。");
  }
  return {
    kind: value.kind, title: value.title.trim(), summary: value.summary,
    appliesTo: [...new Set(value.appliesTo.map((v) => v.trim()))],
    body: value.body.replace(/\r\n/g, "\n"),
  };
}

function renderDocument(next, extra = []) {
  const lines = [
    "---", ...extra, "kind: " + next.kind, "title: " + JSON.stringify(next.title),
    "summary: " + JSON.stringify(next.summary), "appliesTo: " + JSON.stringify(next.appliesTo),
    "updatedAt: " + new Date().toISOString(), "---", next.body,
  ];
  const raw = lines.join("\n");
  if (Buffer.byteLength(raw) > MAX_BYTES) fail(413, "这份文件超过了 2 MB。");
  return raw;
}

function unchanged(file, before) {
  const stat = regularFile(file);
  if (stat.dev !== before.dev || stat.ino !== before.ino || stat.size !== before.size ||
      stat.ctimeMs !== before.ctimeMs || stat.mtimeMs !== before.mtimeMs) {
    fail(409, "原文件已变更，请重新打开后再试。");
  }
}

// Create exclusively. Replace through a sibling temporary file without a
// direct-write fallback that could follow a link or truncate the old file.
function persist(file, raw, previous) {
  if (!previous) {
    writeFileSync(file, raw, { flag: "wx", mode: 0o600 });
    return;
  }
  const temp = join(dirname(file), "." + randomUUID() + ".tmp");
  const fd = openSync(temp, "wx", previous.mode & 0o777);
  try {
    try {
      writeFileSync(fd, raw);
      // The shared index compares file size and millisecond mtime first.
      if (Math.floor(fstatSync(fd).mtimeMs) === Math.floor(previous.mtimeMs)) {
        const nextTime = new Date(Math.floor(previous.mtimeMs) + 2);
        futimesSync(fd, nextTime, nextTime);
      }
    } finally { closeSync(fd); }
    unchanged(file, previous);
    renameSync(temp, file);
  } catch (err) {
    try { unlinkSync(temp); } catch { /* leave the original error intact */ }
    throw err;
  }
}

export function createPlaybookStore({ cortexDir, blindReview, onChange }) {
  function listPlaybooks() {
    return run(() => {
      if (blindReview()) return { ok: true, blindReview: true, items: [] };
      const folder = safeDirectory(cortexDir);
      const items = [];
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (!entry.isFile() || !validName(entry.name)) continue;
        try {
          const { body, ...item } = readDocument(folder, entry.name).item;
          items.push(item);
        } catch (err) {
          if (!(err instanceof PlaybookError) && err.code !== "ENOENT") throw err;
        }
      }
      items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.path.localeCompare(b.path));
      return { ok: true, items };
    });
  }

  function target(path) {
    if (blindReview()) fail(403, "盲审期间已隐藏情景卡和角色卡。");
    const name = fileName(path);
    const folder = safeDirectory(cortexDir);
    // Require a directory entry with this exact spelling, including on Windows
    // where alternate short filenames could otherwise select another document.
    if (!readdirSync(folder).includes(name)) fail(404, "找不到这份文件，请刷新列表。");
    return { name, file: join(folder, name), ...readDocument(folder, name) };
  }

  function changePlaybook(input) {
    return run(() => {
      const action = input?.action;
      if (!["create", "update", "delete"].includes(action)) fail(400, "请选择创建、修改或删除。");
      if (blindReview()) fail(403, "盲审期间已隐藏情景卡和角色卡。");
      const old = action === "create" ? null : target(input.path);
      if (old && input.version !== undefined && old.item.version !== input.version) {
        fail(409, "原文件已变更，请重新打开后再试。");
      }
      if (action === "delete") {
        unchanged(old.file, old.stat);
        unlinkSync(old.file);
        onChange(old.item.path, null);
        return { ok: true, path: old.item.path, deleted: true };
      }
      if (old && !EDITABLE.some((key) => Object.hasOwn(input, key))) fail(400, "请提供要修改的内容。");
      const next = fields(input, old?.item);
      const name = input.path === undefined ? nameForTitle(next.title) : fileName(input.path);
      const file = join(safeDirectory(cortexDir), name);
      const raw = renderDocument(next, old?.extra);
      const { item } = parseDocument(name, raw, Date.now());
      persist(file, raw, old?.stat);
      onChange(item.path, raw, lstatSync(file).mtimeMs);
      return { ok: true, path: item.path, item };
    });
  }

  return { listPlaybooks, getPlaybook: (path) => run(() => ({ ok: true, item: target(path).item })), changePlaybook };
}
