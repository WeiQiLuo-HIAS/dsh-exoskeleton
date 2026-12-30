/**
 * Controlled paired-mobile session media registry (`daemon/mobile-session-media.mjs`).
 *
 * Maps session attachment paths discovered by trusted server-side history parsers into opaque,
 * HMAC-SHA256 tokens (`sm_<32-hex>`). When a persistent `exoHome` is provided, the 32-byte HMAC
 * key is stored atomically at `<exoHome>/.session-media-secret` (`0o600`) so tokens stay stable
 * across daemon restarts while remaining irreversible and path-opaque. The phone never receives
 * or submits raw host file paths. On read, every token is re-verified with `lstat` + `realpath`
 * against strict allowlisted user-attachment directories and safe deliverable roots (rejecting
 * symlinks, junctions, hard links, traversal, secrets, and internal metadata files) and bounded
 * to <= 25 MiB.
 *
 * Pure Node ESM, zero external dependencies.
 */
import { createHmac, randomBytes } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { isPathWithin, sameWorkspace } from "../core/shared-text-ws.mjs";

export const SESSION_MEDIA_MAX_BYTES = 25 * 1024 * 1024;
const SESSION_MEDIA_SECRET_FILENAME = ".session-media-secret";
const SECRET_HEX_RE = /^[0-9a-f]{64}$/i;
const MAX_SECRET_FILE_BYTES = 256;
const MAX_REGISTRY_ENTRIES = 4096;
const TOKEN_RE = /^sm_[0-9a-f]{32}$/;
const SAFE_SESSION_ID_RE = /^[a-z0-9][a-z0-9._-]{0,119}$/i;
const SAFE_HASH_DIR_RE = /^[0-9a-f]{64}$/i;
const SAFE_ROOM_UPLOAD_FILE_RE = /^sha-[0-9a-f]{8,64}\.[a-z0-9]{1,12}$/i;
const ANTIGRAVITY_PRODUCTS = new Set(["antigravity", "antigravity-cli", "antigravity-ide"]);
const ALLOWED_KINDS = new Set(["image", "pdf", "audio", "file"]);

export const SAFE_DELIVERABLE_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".svg",
  ".pdf",
  ".pptx",
  ".ppt",
  ".docx",
  ".doc",
  ".xlsx",
  ".xls",
  ".csv",
  ".tsv",
  ".md",
  ".txt",
  ".html",
  ".cdxml",
  ".cdx",
  ".mnova",
  ".zip",
]);

const DELIVERABLE_DENY_SEGMENTS = new Set([
  "node_modules",
  ".git",
  ".ssh",
  ".gnupg",
  ".aws",
  ".kube",
  ".docker",
  ".system_generated",
  ".user_uploaded",
  "secrets",
  "credentials",
  ".exoskeleton",
]);

const ALLOWED_DOT_WORKBENCH_CHILDREN = new Set(["preview", "previews", "sandbox"]);

const DELIVERABLE_DENY_EXACT_NAMES = new Set([
  ".env",
  "auth.json",
  "runtime.json",
  "config.toml",
  "credentials.json",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
  "known_hosts",
  "authorized_keys",
]);

const DELIVERABLE_DENY_FILE_EXT_RE = /\.(?:key|pem|p12|pfx|jks|keystore)$/i;
const DELIVERABLE_DENY_ENV_RE = /\.env(?:\.|$)/i;
const DELIVERABLE_DENY_SSH_KEY_RE = /^id_(?:rsa|ed25519|ecdsa|dsa)(?:\.|$)/i;
const WIN_FORBIDDEN_ROOT_DIR_RE = /^[a-z]:\/(?:windows|program files|program files \(x86\)|programdata|system volume information|\$recycle\.bin)(?:\/|$)/i;
const POSIX_FORBIDDEN_ROOT_DIR_RE = /^\/(?:etc|usr|bin|sbin|var|dev|proc|sys|boot|lib|lib64|root|system|library)(?:\/|$)/i;

const EXT_MIME = Object.freeze({
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".avif": "image/avif",
  ".pdf": "application/pdf",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".ppt": "application/vnd.ms-powerpoint",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".doc": "application/msword",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xls": "application/vnd.ms-excel",
  ".cdxml": "chemical/x-cdxml",
  ".cdx": "chemical/x-cdx",
  ".mnova": "application/octet-stream",
  ".zip": "application/zip",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".opus": "audio/opus",
  ".flac": "audio/flac",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".md": "text/markdown",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".json": "application/json",
  ".html": "text/html",
  ".xml": "application/xml",
  ".yml": "text/yaml",
  ".yaml": "text/yaml",
});

const MOBILE_ATTACHMENT_INTERNAL_RE = /^(?:owner|sent\.json|[0-7]\.(?:part|slot))$/i;

function isSafeLocalAbsolutePath(raw) {
  if (typeof raw !== "string" || !raw || raw.length > 4096) return false;
  if (/[\0\r\n]/.test(raw)) return false;
  if (raw.startsWith("\\\\") || raw.startsWith("//")) return false;
  if (!isAbsolute(raw)) return false;
  const segments = raw.split(/[\\/]/);
  if (segments.includes("..")) return false;
  if (process.platform === "win32" && !/^[a-z]:[\\/][^:]*$/i.test(raw)) return false;
  return true;
}

function normKey(p) {
  const s = resolve(p).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? s.toLowerCase() : s;
}

function safeDisplayName(rawName, localPath) {
  const candidate = typeof rawName === "string" && rawName.trim() ? rawName.trim() : basename(localPath);
  const cleaned = candidate.replace(/[\x00-\x1f\x7f\\/]+/g, "_").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return "attachment";
  return cleaned.length > 200 ? cleaned.slice(0, 200) : cleaned;
}

function inferKind(name, rawKind) {
  if (typeof rawKind === "string" && ALLOWED_KINDS.has(rawKind)) return rawKind;
  const ext = extname(name || "").toLowerCase();
  if ([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg", ".heic", ".heif", ".avif"].includes(ext)) {
    return "image";
  }
  if (ext === ".pdf") return "pdf";
  if ([".mp3", ".wav", ".m4a", ".aac", ".ogg", ".opus", ".flac", ".amr"].includes(ext)) return "audio";
  return "file";
}

function detectMimeType(buf, name, localPath) {
  if (Buffer.isBuffer(buf) && buf.length >= 12) {
    if (
      buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
      && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
    ) {
      return "image/png";
    }
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return "image/jpeg";
    }
    const head12 = buf.subarray(0, 12).toString("latin1");
    if (head12.startsWith("RIFF") && head12.endsWith("WEBP")) {
      return "image/webp";
    }
    if (head12.startsWith("GIF87a") || head12.startsWith("GIF89a")) {
      return "image/gif";
    }
    if (/^%PDF-\d\.\d/.test(head12)) {
      return "application/pdf";
    }
  }
  const ext = (extname(name || "") || extname(localPath || "")).toLowerCase();
  return EXT_MIME[ext] || "application/octet-stream";
}

function isForbiddenDeliverableRoot(realDir) {
  if (!realDir || typeof realDir !== "string") return true;
  if (dirname(realDir) === realDir) return true;
  const posix = realDir.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!posix || posix === "/" || /^[a-z]:$/i.test(posix)) return true;
  return WIN_FORBIDDEN_ROOT_DIR_RE.test(posix) || POSIX_FORBIDDEN_ROOT_DIR_RE.test(posix);
}

function isBlockedDeliverableFileName(fileName) {
  if (typeof fileName !== "string" || !fileName) return true;
  const lower = fileName.toLowerCase();
  if (lower.startsWith(".")) return true;
  if (DELIVERABLE_DENY_EXACT_NAMES.has(lower)) return true;
  if (DELIVERABLE_DENY_FILE_EXT_RE.test(lower)) return true;
  if (DELIVERABLE_DENY_ENV_RE.test(lower)) return true;
  if (DELIVERABLE_DENY_SSH_KEY_RE.test(lower)) return true;
  if (lower.includes("secret") || lower.includes("token")) return true;
  return false;
}

function isSafeDeliverableRelativeLayout(relParts) {
  if (!Array.isArray(relParts) || relParts.length === 0) return false;
  for (let i = 0; i < relParts.length - 1; i++) {
    const seg = relParts[i];
    if (!seg || seg === "." || seg === ".." || seg.includes("..")) return false;
    const low = seg.toLowerCase();
    if (DELIVERABLE_DENY_SEGMENTS.has(low)) return false;
    if (seg.startsWith(".")) {
      const nextLow = i + 1 < relParts.length - 1 ? String(relParts[i + 1] || "").toLowerCase() : "";
      if (!(low === ".workbench" && ALLOWED_DOT_WORKBENCH_CHILDREN.has(nextLow))) {
        return false;
      }
    }
  }
  const fileName = relParts[relParts.length - 1];
  if (!fileName || fileName === "." || fileName === ".." || fileName.includes("..")) return false;
  if (isBlockedDeliverableFileName(fileName)) return false;
  const ext = extname(fileName).toLowerCase();
  return SAFE_DELIVERABLE_EXTS.has(ext);
}

async function resolveRealDir(dir) {
  if (!isSafeLocalAbsolutePath(dir)) return "";
  try {
    const st = await lstat(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) return "";
    return await realpath(dir);
  } catch {
    return "";
  }
}

function resolveRealDirSync(dir) {
  if (!isSafeLocalAbsolutePath(dir)) return "";
  try {
    const st = lstatSync(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) return "";
    return realpathSync(dir);
  } catch {
    return "";
  }
}

async function verifyNoSymlinkSegments(baseRealDir, targetResolvedPath) {
  const rel = relative(baseRealDir, targetResolvedPath);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return false;
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return false;
  let cursor = baseRealDir;
  for (let i = 0; i < parts.length; i++) {
    cursor = join(cursor, parts[i]);
    let st;
    try {
      st = await lstat(cursor);
    } catch {
      return false;
    }
    if (st.isSymbolicLink()) return false;
    if (i < parts.length - 1) {
      if (!st.isDirectory()) return false;
    } else {
      if (!st.isFile() || st.nlink !== 1) return false;
    }
  }
  return true;
}

function verifyNoSymlinkSegmentsSync(baseRealDir, targetResolvedPath) {
  const rel = relative(baseRealDir, targetResolvedPath);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return false;
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return false;
  let cursor = baseRealDir;
  for (let i = 0; i < parts.length; i++) {
    cursor = join(cursor, parts[i]);
    let st;
    try {
      st = lstatSync(cursor);
    } catch {
      return false;
    }
    if (st.isSymbolicLink()) return false;
    if (i < parts.length - 1) {
      if (!st.isDirectory()) return false;
    } else {
      if (!st.isFile() || st.nlink !== 1) return false;
    }
  }
  return true;
}

function isAllowedRelativeLayout(kind, relParts, expectedSessionId) {
  if (!Array.isArray(relParts) || relParts.length === 0) return false;
  const fileName = relParts[relParts.length - 1];
  if (!fileName || fileName.startsWith(".") || fileName.includes("..")) return false;

  if (kind === "gemini") {
    // <geminiRoot>/<product>/brain/<sessionId>/.user_uploaded/<file>
    if (relParts.length !== 5) return false;
    const [product, brain, sid, uploaded] = relParts;
    if (!ANTIGRAVITY_PRODUCTS.has(product.toLowerCase())) return false;
    if (brain.toLowerCase() !== "brain") return false;
    if (!SAFE_SESSION_ID_RE.test(sid) || sid.includes("..")) return false;
    if (expectedSessionId && SAFE_SESSION_ID_RE.test(expectedSessionId) && sid.toLowerCase() !== expectedSessionId.toLowerCase()) {
      return false;
    }
    if (uploaded.toLowerCase() !== ".user_uploaded") return false;
    return true;
  }

  if (kind === "mobile-attachments") {
    // <exoHome>/tape/mobile-attachments/<64-hex>/<file>
    if (relParts.length !== 2) return false;
    const [hashDir, name] = relParts;
    if (!SAFE_HASH_DIR_RE.test(hashDir)) return false;
    if (MOBILE_ATTACHMENT_INTERNAL_RE.test(name)) return false;
    return true;
  }

  if (kind === "exo-uploads") {
    // <exoHome>/uploads/<file> or <exoHome>/uploads/<subdir>/<file>
    if (relParts.length < 1 || relParts.length > 2) return false;
    for (const seg of relParts) {
      if (!seg || seg.startsWith(".") || seg.includes("..")) return false;
    }
    return true;
  }

  if (kind === "room-uploads") {
    // <exoHome>/room-uploads/sha-<hex>.<ext>
    if (relParts.length !== 1) return false;
    return SAFE_ROOM_UPLOAD_FILE_RE.test(relParts[0]);
  }

  if (kind === "deliverable") {
    return isSafeDeliverableRelativeLayout(relParts);
  }

  return false;
}

function readValidPersistedSecret(secretPath) {
  let st;
  try {
    st = lstatSync(secretPath);
  } catch (err) {
    if (err && err.code === "ENOENT") return { status: "missing", secret: null };
    return { status: "unusable", secret: null };
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    return { status: "unsafe", secret: null };
  }
  if (st.size <= 0 || st.size > MAX_SECRET_FILE_BYTES) {
    return { status: "corrupt", secret: null };
  }
  try {
    const raw = readFileSync(secretPath, "utf8").trim();
    if (!SECRET_HEX_RE.test(raw)) return { status: "corrupt", secret: null };
    return { status: "ok", secret: Buffer.from(raw, "hex") };
  } catch {
    return { status: "unusable", secret: null };
  }
}

function loadOrCreatePersistedSecret(exoHome) {
  if (typeof exoHome !== "string" || !exoHome.trim()) return randomBytes(32);
  const resolvedExoHome = resolve(exoHome.trim());
  if (!isSafeLocalAbsolutePath(resolvedExoHome)) return randomBytes(32);

  try {
    mkdirSync(resolvedExoHome, { recursive: true, mode: 0o700 });
    const homeStat = lstatSync(resolvedExoHome);
    if (homeStat.isSymbolicLink() || !homeStat.isDirectory()) return randomBytes(32);
  } catch {
    return randomBytes(32);
  }

  const secretPath = join(resolvedExoHome, SESSION_MEDIA_SECRET_FILENAME);
  const existing = readValidPersistedSecret(secretPath);
  if (existing.status === "ok" && existing.secret) return existing.secret;
  if (existing.status === "unsafe" || existing.status === "unusable") return randomBytes(32);

  const candidate = randomBytes(32);
  const payload = `${candidate.toString("hex")}\n`;
  const tmpPath = join(
    resolvedExoHome,
    `${SESSION_MEDIA_SECRET_FILENAME}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
  );

  try {
    writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600, flag: "wx" });
    if (existing.status === "missing") {
      try {
        // Atomic no-clobber publish: if a concurrent instance wins, linkSync fails with EEXIST.
        linkSync(tmpPath, secretPath);
        return candidate;
      } catch (linkErr) {
        if (linkErr && linkErr.code === "EEXIST") {
          const raced = readValidPersistedSecret(secretPath);
          if (raced.status === "ok" && raced.secret) return raced.secret;
          return randomBytes(32);
        }
        // Fallback for filesystems that disallow hard links
        const recheck = readValidPersistedSecret(secretPath);
        if (recheck.status === "ok" && recheck.secret) return recheck.secret;
        if (recheck.status !== "missing") return randomBytes(32);
        renameSync(tmpPath, secretPath);
        const afterRename = readValidPersistedSecret(secretPath);
        return (afterRename.status === "ok" && afterRename.secret) ? afterRename.secret : candidate;
      }
    }

    // Corrupt regular file: replace atomically via rename
    renameSync(tmpPath, secretPath);
    const replaced = readValidPersistedSecret(secretPath);
    return (replaced.status === "ok" && replaced.secret) ? replaced.secret : candidate;
  } catch {
    const fallbackRead = readValidPersistedSecret(secretPath);
    if (fallbackRead.status === "ok" && fallbackRead.secret) return fallbackRead.secret;
    return randomBytes(32);
  } finally {
    try { rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
  }
}

export function createSessionMediaRegistry({
  exoHome = "",
  geminiRoot = "",
  getDeliverableRoots = null,
  maxEntries = MAX_REGISTRY_ENTRIES,
  persistSecret = true,
} = {}) {
  const secret = (persistSecret !== false && typeof exoHome === "string" && exoHome.trim())
    ? loadOrCreatePersistedSecret(exoHome)
    : randomBytes(32);
  const entries = new Map();
  const limitEntries = Number.isInteger(maxEntries) && maxEntries > 0 ? Math.min(maxEntries, 16384) : MAX_REGISTRY_ENTRIES;
  const readDeliverableRoots = typeof getDeliverableRoots === "function" ? getDeliverableRoots : null;

  function makeToken(sessionId, localPath) {
    const sid = typeof sessionId === "string" ? sessionId.trim() : "";
    const digest = createHmac("sha256", secret)
      .update(JSON.stringify([sid, normKey(localPath)]))
      .digest("hex")
      .slice(0, 32);
    return `sm_${digest}`;
  }

  function register({ sessionId = "", localPath, name, kind, sizeBytes } = {}) {
    if (!isSafeLocalAbsolutePath(localPath)) return null;
    const displayName = safeDisplayName(name, localPath);
    const resolvedKind = inferKind(displayName, kind);
    const cleanSize = Number.isSafeInteger(sizeBytes) && sizeBytes > 0 ? sizeBytes : undefined;
    const mediaToken = makeToken(sessionId, localPath);
    const record = {
      mediaToken,
      sessionId: typeof sessionId === "string" ? sessionId.trim() : "",
      localPath: resolve(localPath),
      name: displayName,
      kind: resolvedKind,
      ...(cleanSize !== undefined ? { sizeBytes: cleanSize } : {}),
    };
    entries.delete(mediaToken);
    entries.set(mediaToken, record);
    if (entries.size > limitEntries) {
      const oldest = entries.keys().next().value;
      if (oldest) entries.delete(oldest);
    }
    return {
      name: record.name,
      kind: record.kind,
      ...(record.sizeBytes !== undefined ? { sizeBytes: record.sizeBytes } : {}),
      mediaToken: record.mediaToken,
    };
  }

  async function resolveAllowedRoots() {
    const roots = [];
    if (geminiRoot) {
      const realGemini = await resolveRealDir(geminiRoot);
      if (realGemini) roots.push({ kind: "gemini", dir: realGemini, rawDir: resolve(geminiRoot) });
    }
    if (exoHome) {
      const realExo = await resolveRealDir(exoHome);
      if (realExo) {
        const rawMobDir = resolve(join(exoHome, "tape", "mobile-attachments"));
        const mobDir = await resolveRealDir(join(realExo, "tape", "mobile-attachments"));
        if (mobDir && isPathWithin(realExo, mobDir)) {
          roots.push({ kind: "mobile-attachments", dir: mobDir, rawDir: rawMobDir });
        }
        const rawUpDir = resolve(join(exoHome, "uploads"));
        const upDir = await resolveRealDir(join(realExo, "uploads"));
        if (upDir && isPathWithin(realExo, upDir)) {
          roots.push({ kind: "exo-uploads", dir: upDir, rawDir: rawUpDir });
        }
        const rawRoomUpDir = resolve(join(exoHome, "room-uploads"));
        const roomUpDir = await resolveRealDir(join(realExo, "room-uploads"));
        if (roomUpDir && isPathWithin(realExo, roomUpDir)) {
          roots.push({ kind: "room-uploads", dir: roomUpDir, rawDir: rawRoomUpDir });
        }
      }
    }
    if (readDeliverableRoots) {
      let candidateDirs = [];
      try {
        const raw = readDeliverableRoots();
        if (Array.isArray(raw)) candidateDirs = raw;
      } catch {
        candidateDirs = [];
      }
      const seenDeliverable = new Set();
      for (const item of candidateDirs) {
        const rawDir = typeof item === "string" ? item.trim() : (typeof item?.dir === "string" ? item.dir.trim() : "");
        if (!rawDir || !isSafeLocalAbsolutePath(rawDir)) continue;
        const realDir = await resolveRealDir(rawDir);
        if (!realDir || isForbiddenDeliverableRoot(realDir)) continue;
        const key = normKey(realDir);
        if (seenDeliverable.has(key)) continue;
        seenDeliverable.add(key);
        roots.push({ kind: "deliverable", dir: realDir, rawDir: resolve(rawDir) });
      }
    }
    return roots;
  }

  function resolveAllowedRootsSync() {
    const roots = [];
    if (geminiRoot) {
      const realGemini = resolveRealDirSync(geminiRoot);
      if (realGemini) roots.push({ kind: "gemini", dir: realGemini, rawDir: resolve(geminiRoot) });
    }
    if (exoHome) {
      const realExo = resolveRealDirSync(exoHome);
      if (realExo) {
        const rawMobDir = resolve(join(exoHome, "tape", "mobile-attachments"));
        const mobDir = resolveRealDirSync(join(realExo, "tape", "mobile-attachments"));
        if (mobDir && isPathWithin(realExo, mobDir)) {
          roots.push({ kind: "mobile-attachments", dir: mobDir, rawDir: rawMobDir });
        }
        const rawUpDir = resolve(join(exoHome, "uploads"));
        const upDir = resolveRealDirSync(join(realExo, "uploads"));
        if (upDir && isPathWithin(realExo, upDir)) {
          roots.push({ kind: "exo-uploads", dir: upDir, rawDir: rawUpDir });
        }
        const rawRoomUpDir = resolve(join(exoHome, "room-uploads"));
        const roomUpDir = resolveRealDirSync(join(realExo, "room-uploads"));
        if (roomUpDir && isPathWithin(realExo, roomUpDir)) {
          roots.push({ kind: "room-uploads", dir: roomUpDir, rawDir: rawRoomUpDir });
        }
      }
    }
    if (readDeliverableRoots) {
      let candidateDirs = [];
      try {
        const raw = readDeliverableRoots();
        if (Array.isArray(raw)) candidateDirs = raw;
      } catch {
        candidateDirs = [];
      }
      const seenDeliverable = new Set();
      for (const item of candidateDirs) {
        const rawDir = typeof item === "string" ? item.trim() : (typeof item?.dir === "string" ? item.dir.trim() : "");
        if (!rawDir || !isSafeLocalAbsolutePath(rawDir)) continue;
        const realDir = resolveRealDirSync(rawDir);
        if (!realDir || isForbiddenDeliverableRoot(realDir)) continue;
        const key = normKey(realDir);
        if (seenDeliverable.has(key)) continue;
        seenDeliverable.add(key);
        roots.push({ kind: "deliverable", dir: realDir, rawDir: resolve(rawDir) });
      }
    }
    return roots;
  }

  function verifyDeliverablePathSync(localPath, sessionId = "", cachedRoots = null) {
    if (!isSafeLocalAbsolutePath(localPath)) return null;
    const resolvedPath = resolve(localPath);
    const allowedRoots = Array.isArray(cachedRoots) ? cachedRoots : resolveAllowedRootsSync();
    if (!allowedRoots.length) return null;

    const preMatched = allowedRoots.some((root) => {
      const base = isPathWithin(root.dir, resolvedPath)
        ? root.dir
        : (isPathWithin(root.rawDir, resolvedPath) ? root.rawDir : "");
      if (!base) return false;
      const rel = relative(base, resolvedPath);
      if (!rel || rel.startsWith("..") || isAbsolute(rel)) return false;
      const relParts = rel.split(/[\\/]+/).filter(Boolean);
      return isAllowedRelativeLayout(root.kind, relParts, sessionId);
    });
    if (!preMatched) return null;

    let initialStat;
    try {
      initialStat = lstatSync(resolvedPath);
    } catch {
      return null;
    }
    if (initialStat.isSymbolicLink() || !initialStat.isFile() || initialStat.nlink !== 1) {
      return null;
    }
    if (initialStat.size <= 0 || initialStat.size > SESSION_MEDIA_MAX_BYTES) {
      return null;
    }

    let realFile;
    try {
      realFile = realpathSync(resolvedPath);
    } catch {
      return null;
    }

    const normRel = (s) => (process.platform === "win32" ? s.replace(/\\/g, "/").toLowerCase() : s.replace(/\\/g, "/"));
    for (const root of allowedRoots) {
      if (!isPathWithin(root.dir, realFile)) continue;
      const rel = relative(root.dir, realFile);
      if (!rel || rel.startsWith("..") || isAbsolute(rel)) continue;
      const relParts = rel.split(/[\\/]+/).filter(Boolean);
      if (!isAllowedRelativeLayout(root.kind, relParts, sessionId)) continue;
      if (!verifyNoSymlinkSegmentsSync(root.dir, realFile)) continue;
      const origBase = isPathWithin(root.dir, resolvedPath)
        ? root.dir
        : (isPathWithin(root.rawDir, resolvedPath) ? root.rawDir : "");
      if (!origBase) continue;
      const origRel = relative(origBase, resolvedPath);
      if (normRel(origRel) !== normRel(rel)) continue;
      const origClean = sameWorkspace(realFile, resolvedPath)
        ? true
        : verifyNoSymlinkSegmentsSync(origBase, resolvedPath);
      if (!origClean) continue;
      return { realPath: realFile, localPath: resolvedPath, sizeBytes: initialStat.size };
    }
    return null;
  }

  async function read({ mediaToken, maxBytes } = {}) {
    if (typeof mediaToken !== "string" || !TOKEN_RE.test(mediaToken)) {
      return { ok: false, status: 400, reason: "invalid_media_token", error: "附件标识无效。" };
    }
    let effectiveMax = SESSION_MEDIA_MAX_BYTES;
    if (maxBytes !== undefined) {
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > SESSION_MEDIA_MAX_BYTES) {
        return {
          ok: false,
          status: 400,
          reason: "invalid_max_bytes",
          error: `读取上限必须在 1 字节至 ${Math.round(SESSION_MEDIA_MAX_BYTES / (1024 * 1024))} MiB 之间。`,
        };
      }
      effectiveMax = maxBytes;
    }

    const entry = entries.get(mediaToken);
    if (!entry) {
      return { ok: false, status: 404, reason: "media_not_found", error: "未找到对应的会话附件，请刷新历史记录后重试。" };
    }
    if (!isSafeLocalAbsolutePath(entry.localPath)) {
      return { ok: false, status: 403, reason: "path_not_allowed", error: "该附件路径不在允许读取范围内。" };
    }

    const allowedRoots = await resolveAllowedRoots();
    const preMatched = allowedRoots.some((root) => {
      const base = isPathWithin(root.dir, entry.localPath)
        ? root.dir
        : (isPathWithin(root.rawDir, entry.localPath) ? root.rawDir : "");
      if (!base) return false;
      const rel = relative(base, entry.localPath);
      if (!rel || rel.startsWith("..") || isAbsolute(rel)) return false;
      const relParts = rel.split(/[\\/]+/).filter(Boolean);
      return isAllowedRelativeLayout(root.kind, relParts, entry.sessionId);
    });
    if (!preMatched) {
      return { ok: false, status: 403, reason: "path_not_allowed", error: "该附件不在允许读取的安全目录白名单内。" };
    }

    let initialStat;
    try {
      initialStat = await lstat(entry.localPath);
    } catch (err) {
      if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) {
        return { ok: false, status: 404, reason: "media_not_found", error: "该会话附件原文件已不存在。" };
      }
      return { ok: false, status: 403, reason: "path_not_allowed", error: "无法核验该附件原文件。" };
    }
    if (initialStat.isSymbolicLink() || !initialStat.isFile() || initialStat.nlink !== 1) {
      return { ok: false, status: 403, reason: "path_not_allowed", error: "拒绝读取符号链接或非常规文件。" };
    }

    let realFile;
    try {
      realFile = await realpath(entry.localPath);
    } catch {
      return { ok: false, status: 403, reason: "path_not_allowed", error: "无法核验该附件真实位置。" };
    }

    let matchedRoot = null;
    for (const root of allowedRoots) {
      if (!isPathWithin(root.dir, realFile)) continue;
      const rel = relative(root.dir, realFile);
      if (!rel || rel.startsWith("..") || isAbsolute(rel)) continue;
      const relParts = rel.split(/[\\/]+/).filter(Boolean);
      if (!isAllowedRelativeLayout(root.kind, relParts, entry.sessionId)) continue;
      const chainClean = await verifyNoSymlinkSegments(root.dir, realFile);
      if (!chainClean) continue;
      // Also verify that the original registered path itself has no symlink indirection outside the root
      const origBase = isPathWithin(root.dir, entry.localPath)
        ? root.dir
        : (isPathWithin(root.rawDir, entry.localPath) ? root.rawDir : "");
      if (!origBase) continue;
      const origRel = relative(origBase, entry.localPath);
      const normRel = (s) => (process.platform === "win32" ? s.replace(/\\/g, "/").toLowerCase() : s.replace(/\\/g, "/"));
      if (normRel(origRel) !== normRel(rel)) continue;
      const origClean = sameWorkspace(realFile, entry.localPath)
        ? true
        : await verifyNoSymlinkSegments(origBase, entry.localPath);
      if (!origClean) continue;
      matchedRoot = root;
      break;
    }

    if (!matchedRoot) {
      return { ok: false, status: 403, reason: "path_not_allowed", error: "该附件不在允许读取的安全目录白名单内。" };
    }

    let fd;
    try {
      fd = await open(realFile, "r");
      const fstat = await fd.stat();
      if (
        !fstat.isFile()
        || fstat.nlink !== 1
        || fstat.ino !== initialStat.ino
        || fstat.dev !== initialStat.dev
      ) {
        return { ok: false, status: 403, reason: "path_not_allowed", error: "文件状态发生变化，拒绝读取。" };
      }
      if (fstat.size <= 0) {
        return { ok: false, status: 404, reason: "media_empty", error: "附件文件内容为空。" };
      }
      if (fstat.size > effectiveMax) {
        return {
          ok: false,
          status: 413,
          reason: "media_too_large",
          sizeBytes: fstat.size,
          maxBytes: effectiveMax,
          error: `附件体积超过单次读取上限（${Math.round(effectiveMax / (1024 * 1024))} MiB）。`,
        };
      }
      const buf = Buffer.allocUnsafe(fstat.size);
      let offset = 0;
      while (offset < fstat.size) {
        const { bytesRead } = await fd.read(buf, offset, fstat.size - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset !== fstat.size) {
        return { ok: false, status: 409, reason: "media_changed", error: "读取过程中文件长度变化，请重试。" };
      }
      const mimeType = detectMimeType(buf, entry.name, realFile);
      const kind = mimeType.startsWith("image/") ? "image"
        : mimeType === "application/pdf" ? "pdf"
        : mimeType.startsWith("audio/") ? "audio"
        : entry.kind;
      return {
        ok: true,
        name: entry.name,
        kind,
        mimeType,
        sizeBytes: buf.length,
        dataB64: buf.toString("base64"),
      };
    } catch {
      return { ok: false, status: 500, reason: "media_read_failed", error: "暂时无法读取该会话附件。" };
    } finally {
      if (fd) await fd.close().catch(() => {});
    }
  }

  return Object.freeze({
    register,
    read,
    size: () => entries.size,
    _resolveAllowedRootsSync: resolveAllowedRootsSync,
    _verifyDeliverablePathSync: verifyDeliverablePathSync,
  });
}

const DELIVERABLE_EXT_PATTERN = Array.from(SAFE_DELIVERABLE_EXTS)
  .map((ext) => ext.slice(1))
  .sort((a, b) => b.length - a.length)
  .join("|");
const BARE_FILE_URI_RE = /file:\/\/(?:localhost)?\/[^\s<>"'`\r\n]+|file:\/\/[A-Za-z]:\/[^\s<>"'`\r\n]+/gi;
const BACKTICK_SPAN_RE = /`([^`\r\n]{3,1024})`/g;
const PLAIN_WIN_PATH_RE = new RegExp(
  `(?<![A-Za-z0-9_:])([A-Za-z]:[\\\\/][^<>:"|?*\\r\\n\\[\\]，。；：！？（）【】《》「」『』、]{1,360}?\\.(?:${DELIVERABLE_EXT_PATTERN}))(?![A-Za-z0-9_])`,
  "gi",
);
const PLAIN_POSIX_PATH_RE = new RegExp(
  `(?<![A-Za-z0-9_.:\\\\/-])(\\/[^<>:"|?*\\r\\n\\s\\[\\]()'\`，。；：！？（）【】《》「」『』、]{1,300}?\\.(?:${DELIVERABLE_EXT_PATTERN}))(?![A-Za-z0-9_])`,
  "gi",
);
const TRAILING_URI_PUNCT_RE = /[.,;:!?)\]}>"'`。，；：！？）】》」』、]+$/;
const LINE_ANCHOR_SUFFIX_RE = /(?:#[^\s]*|\?[^\s]*)$/;

function safeDecodeUriComponentLoose(raw) {
  if (typeof raw !== "string" || !raw) return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    // Preserve literal `%` signs (e.g. `85%_yield.pdf`) while decoding valid UTF-8 percent-encoded runs.
    return raw.replace(/(?:%[0-9a-f]{2})+/gi, (seq) => {
      try {
        return decodeURIComponent(seq);
      } catch {
        return seq;
      }
    });
  }
}

function fileUriToLocalPath(rawUri) {
  if (typeof rawUri !== "string") return "";
  let s = rawUri.trim();
  if (!s || !/^file:\/\//i.test(s)) return "";
  if (s.startsWith("<") && s.endsWith(">")) s = s.slice(1, -1).trim();
  s = s.replace(LINE_ANCHOR_SUFFIX_RE, "");
  let rest = s.slice("file://".length);
  if (/^localhost\//i.test(rest)) {
    rest = rest.slice("localhost".length);
  }
  const decoded = safeDecodeUriComponentLoose(rest);
  if (!decoded || /[\0\r\n]/.test(decoded)) return "";

  if (process.platform === "win32") {
    let winPath = "";
    if (/^\/[a-z]:[\\/]/i.test(decoded)) {
      winPath = decoded.slice(1);
    } else if (/^[a-z]:[\\/]/i.test(decoded)) {
      winPath = decoded;
    } else {
      // Reject UNC / remote host file://server/share/... URIs
      return "";
    }
    winPath = winPath.replace(/\//g, "\\");
    return isSafeLocalAbsolutePath(winPath) ? resolve(winPath) : "";
  }

  // POSIX: must start with single leading slash (reject file://remotehost/...)
  if (!decoded.startsWith("/") || decoded.startsWith("//")) return "";
  return isSafeLocalAbsolutePath(decoded) ? resolve(decoded) : "";
}

function normalizeCandidateLocalPath(rawPath) {
  if (typeof rawPath !== "string") return "";
  let s = rawPath.trim();
  if (!s) return "";
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")) || (s.startsWith("<") && s.endsWith(">"))) {
    s = s.slice(1, -1).trim();
  }
  if (/^file:\/\//i.test(s)) {
    return fileUriToLocalPath(s);
  }
  // Strip optional line/query anchors like `#L10-L20`
  s = s.replace(/#L?\d+(?:-L?\d+)?$/i, "").trim();
  if (!s || /[\0\r\n]/.test(s)) return "";
  if (process.platform === "win32") {
    if (!/^[a-z]:[\\/]/i.test(s)) return "";
    s = s.replace(/\//g, "\\");
  } else {
    if (!s.startsWith("/") || s.startsWith("//")) return "";
  }
  return isSafeLocalAbsolutePath(s) ? resolve(s) : "";
}

function pickPreferredDisplayName(label, localPath) {
  const fileBase = basename(localPath);
  const realExt = extname(fileBase).toLowerCase();
  if (typeof label === "string" && label.trim()) {
    const cleaned = safeDisplayName(label.trim(), localPath);
    if (cleaned && extname(cleaned).toLowerCase() === realExt) {
      return cleaned;
    }
  }
  return safeDisplayName(fileBase, localPath);
}

function extractMarkdownFileLinks(text) {
  const out = [];
  if (typeof text !== "string" || !text.includes("](")) return out;
  const len = text.length;
  let pos = 0;
  while (pos < len) {
    const mid = text.indexOf("](", pos);
    if (mid < 0) break;
    // Find matching opening `[` on the same line (bounded scan)
    let openBracket = -1;
    const minStart = Math.max(0, mid - 260);
    for (let i = mid - 1; i >= minStart; i--) {
      const ch = text[i];
      if (ch === "\n" || ch === "\r" || ch === "]") break;
      if (ch === "[") {
        openBracket = i;
        break;
      }
    }
    const targetStart = mid + 2;
    if (openBracket < 0 || targetStart >= len) {
      pos = mid + 2;
      continue;
    }
    let cursor = targetStart;
    while (cursor < len && (text[cursor] === " " || text[cursor] === "\t")) cursor++;
    let rawTarget = "";
    let nextPos = targetStart;
    if (text[cursor] === "<") {
      const closeAngle = text.indexOf(">", cursor + 1);
      if (closeAngle > cursor && closeAngle < len - 1 && text[closeAngle + 1] === ")") {
        rawTarget = text.slice(cursor + 1, closeAngle).trim();
        nextPos = closeAngle + 2;
      }
    } else {
      let depth = 0;
      let endParen = -1;
      const maxEnd = Math.min(len, cursor + 2048);
      for (let i = cursor; i < maxEnd; i++) {
        const ch = text[i];
        if (ch === "\n" || ch === "\r") break;
        if (ch === "(") {
          depth++;
        } else if (ch === ")") {
          if (depth === 0) {
            endParen = i;
            break;
          }
          depth--;
        }
      }
      if (endParen > cursor) {
        rawTarget = text.slice(cursor, endParen).trim();
        nextPos = endParen + 1;
      }
    }
    if (rawTarget && /^file:\/\//i.test(rawTarget)) {
      const label = text.slice(openBracket + 1, mid).trim();
      out.push({ label, rawTarget });
    }
    pos = Math.max(nextPos, mid + 2);
  }
  return out;
}

function verifyStandaloneDeliverableFileSync(localPath) {
  if (!isSafeLocalAbsolutePath(localPath)) return null;
  const resolvedPath = resolve(localPath);
  const parts = resolvedPath.split(/[\\/]+/).filter(Boolean);
  // Strip Windows drive prefix like `C:` before checking path segments
  const segs = process.platform === "win32" && parts.length > 0 && /^[a-z]:$/i.test(parts[0])
    ? parts.slice(1)
    : parts;
  if (!isSafeDeliverableRelativeLayout(segs)) return null;
  let st;
  try {
    st = lstatSync(resolvedPath);
  } catch {
    return null;
  }
  if (st.isSymbolicLink() || !st.isFile() || st.nlink !== 1) return null;
  if (st.size <= 0 || st.size > SESSION_MEDIA_MAX_BYTES) return null;
  let realPath;
  try {
    realPath = realpathSync(resolvedPath);
  } catch {
    return null;
  }
  if (!sameWorkspace(realPath, resolvedPath)) return null;
  return { realPath, localPath: resolvedPath, sizeBytes: st.size };
}

/**
 * Extract verified, allowlisted local deliverable files referenced in an assistant reply
 * (Markdown `[label](file:///...)` links, bare `file:///...` URIs, backticked or plain
 * absolute file paths) and register them into `sessionMedia` as opaque `mediaToken` attachments.
 */
export function extractAssistantFileAttachments({
  text = "",
  sessionId = "",
  sessionMedia = null,
  existingAttachments = [],
  maxFiles = 6,
  _cachedRoots = null,
} = {}) {
  if (typeof text !== "string" || !text.trim()) return [];
  const registerFn = typeof sessionMedia === "function"
    ? sessionMedia
    : (sessionMedia && typeof sessionMedia.register === "function" ? sessionMedia.register : null);
  if (!registerFn) return [];

  const limit = Number.isInteger(maxFiles) && maxFiles > 0 ? Math.min(maxFiles, 20) : 6;
  const verifyWithRegistry = sessionMedia && typeof sessionMedia._verifyDeliverablePathSync === "function"
    ? sessionMedia._verifyDeliverablePathSync
    : null;
  const cachedRoots = verifyWithRegistry
    ? (Array.isArray(_cachedRoots) ? _cachedRoots : sessionMedia._resolveAllowedRootsSync?.())
    : null;

  const existingTokens = new Set();
  const seenKeys = new Set();
  if (Array.isArray(existingAttachments)) {
    for (const att of existingAttachments) {
      if (!att || typeof att !== "object") continue;
      if (typeof att.mediaToken === "string" && att.mediaToken) existingTokens.add(att.mediaToken);
      if (typeof att.localPath === "string" && isSafeLocalAbsolutePath(att.localPath)) {
        seenKeys.add(normKey(att.localPath));
      }
    }
  }

  const candidates = [];
  const pushCandidate = (rawPath, label = "") => {
    const normalized = normalizeCandidateLocalPath(rawPath);
    if (!normalized) return;
    const ext = extname(normalized).toLowerCase();
    if (!SAFE_DELIVERABLE_EXTS.has(ext)) return;
    const key = normKey(normalized);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    candidates.push({ localPath: normalized, label });
  };

  // 1. Markdown links: `[label](file:///...)`
  for (const link of extractMarkdownFileLinks(text)) {
    pushCandidate(link.rawTarget, link.label);
  }

  // 2. Bare `file:///...` URIs
  BARE_FILE_URI_RE.lastIndex = 0;
  let m;
  while ((m = BARE_FILE_URI_RE.exec(text)) !== null) {
    const cleaned = m[0].replace(TRAILING_URI_PUNCT_RE, "");
    if (cleaned) pushCandidate(cleaned, "");
  }

  // 3. Backticked absolute paths (supports spaces cleanly)
  BACKTICK_SPAN_RE.lastIndex = 0;
  while ((m = BACKTICK_SPAN_RE.exec(text)) !== null) {
    const inner = m[1].trim();
    if (!inner || /^(?:https?|mailto|data|blob):/i.test(inner)) continue;
    pushCandidate(inner, "");
  }

  // 4. Plain-text absolute paths (mask out URLs first so `https://host/a/b.pdf` is never misread)
  const maskedText = text.replace(/(?:https?|ftp|file):\/\/[^\s<>"'`\r\n]+/gi, (hit) => " ".repeat(hit.length));
  if (process.platform === "win32") {
    PLAIN_WIN_PATH_RE.lastIndex = 0;
    while ((m = PLAIN_WIN_PATH_RE.exec(maskedText)) !== null) {
      pushCandidate(m[1], "");
    }
  } else {
    PLAIN_POSIX_PATH_RE.lastIndex = 0;
    while ((m = PLAIN_POSIX_PATH_RE.exec(maskedText)) !== null) {
      pushCandidate(m[1], "");
    }
  }

  if (candidates.length === 0) return [];

  const registered = [];
  const registeredRealKeys = new Set();
  for (const cand of candidates) {
    if (registered.length >= limit) break;
    const verified = verifyWithRegistry
      ? verifyWithRegistry(cand.localPath, sessionId, cachedRoots)
      : verifyStandaloneDeliverableFileSync(cand.localPath);
    if (!verified) continue;
    const realKey = normKey(verified.realPath);
    if (registeredRealKeys.has(realKey)) continue;
    registeredRealKeys.add(realKey);

    const displayName = pickPreferredDisplayName(cand.label, verified.localPath);
    const tokObj = registerFn({
      sessionId,
      localPath: verified.localPath,
      name: displayName,
      sizeBytes: verified.sizeBytes,
    });
    if (!tokObj || !tokObj.mediaToken) continue;
    if (existingTokens.has(tokObj.mediaToken)) continue;
    existingTokens.add(tokObj.mediaToken);
    registered.push(tokObj);
  }

  return registered;
}

/**
 * Append verified deliverable attachments to assistant messages in a unified history list.
 * Idempotent & deduplicated; returns the original array reference if nothing changed.
 */
export function enrichAssistantMessagesWithAttachments(messages, {
  sessionId = "",
  sessionMedia = null,
  maxFiles = 6,
} = {}) {
  if (!Array.isArray(messages) || messages.length === 0 || !sessionMedia) return messages;
  const cachedRoots = typeof sessionMedia._resolveAllowedRootsSync === "function"
    ? sessionMedia._resolveAllowedRootsSync()
    : null;
  let mutated = false;
  const out = messages.map((msg) => {
    if (!msg || typeof msg !== "object" || msg.role !== "assistant" || typeof msg.text !== "string" || !msg.text) {
      return msg;
    }
    const existing = Array.isArray(msg.attachments) ? msg.attachments : [];
    const discovered = extractAssistantFileAttachments({
      text: msg.text,
      sessionId: typeof msg.sessionId === "string" && msg.sessionId ? msg.sessionId : sessionId,
      sessionMedia,
      existingAttachments: existing,
      maxFiles,
      _cachedRoots: cachedRoots,
    });
    if (!discovered.length) return msg;
    mutated = true;
    return {
      ...msg,
      attachments: [...existing, ...discovered],
    };
  });
  return mutated ? out : messages;
}
