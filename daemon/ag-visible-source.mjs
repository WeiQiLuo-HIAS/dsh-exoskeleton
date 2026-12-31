// Direct, quarantine-free Antigravity visible history reader.
// Allows reading real transcript.jsonl by sessionId without permanent conflict/pause blacklisting.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { agVisibleMessage, hasTruncatedVisibleField } from "./ag-visible-message.mjs";
import { historyAvailability } from "./history-availability.mjs";
import { createSessionMediaRegistry, extractAssistantFileAttachments } from "./mobile-session-media.mjs";
import { isPathWithin, sameWorkspace } from "../core/shared-text-ws.mjs";

const productOrder = ["antigravity", "antigravity-ide", "antigravity-cli"];
const products = new Set(productOrder);
const lifecycle = new Set(["SessionStart", "PreInvocation", "Stop"]);
const safeConversation = s => typeof s === "string" && /^[a-z0-9][a-z0-9._-]{0,119}$/.test(s) &&
  !s.startsWith("strm_") && !s.includes("..") && !s.endsWith(".") &&
  !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(s);
const local = s => typeof s === "string" && s.length <= 4096 && isAbsolute(s) &&
  !/[\0\r\n]/.test(s) && !s.startsWith("\\\\") && !s.startsWith("//") &&
  !s.split(/[\\/]/).includes("..") && (process.platform !== "win32" || /^[a-z]:[\\/][^:]*$/i.test(s));
const same = (a, b) => local(a) && local(b) && sameWorkspace(a, b);
const within = (a, b) => local(a) && local(b) && isPathWithin(a, b);
const project = dir => createHash("sha256").update(process.platform === "win32" ?
  resolve(dir).toLowerCase() : resolve(dir)).digest("hex");
const stale = () => ({ ok: false, reason: "stale_source" });
const maxIndex = 2048;
const maxRow = 2 * 1024 * 1024;
const maxWindow = 4 * 1024 * 1024;
const readWindowSizes = [512 * 1024, 1024 * 1024, 2 * 1024 * 1024, maxWindow];
const maxReadPageScanBytes = 24 * 1024 * 1024;
const maxPageBytes = 3 * 1024 * 1024;
const maxFullTextBytes = 120 * 1024;
const maxFullTailScanBytes = 8 * 1024 * 1024;
const maxFullLineBytes = 16 * 1024 * 1024;
const stoppedStatuses = new Set(["FAILED","INTERRUPTED","CANCELED","CANCELLED","STOPPED","ERROR"]);
const stopped = row => stoppedStatuses.has(String(row.status || "").toUpperCase().replace(/^CORTEX_STEP_STATUS_/, ""));
const fullTailChunkBytes = 512 * 1024;
const fullChunkBytes = 256 * 1024;
const fullBinaryScanWindowBytes = 1024 * 1024;
const lineScanChunkBytes = 512 * 1024;
const checkpointLineStep = 64;
const checkpointByteStep = 2 * 1024 * 1024;
const maxIndexCacheFiles = 64;
const maxCachedStepOffsets = 4096;
const maxCachedLineOffsets = 512;
const STEP_KEY_SNAKE_BUF = Buffer.from('"step_index"');
const STEP_KEY_CAMEL_BUF = Buffer.from('"stepIndex"');
const DEFAULT_RETRY_DELAYS_MS = [60, 120, 180];
const absoluteText = new TextDecoder("utf-8", { fatal: true });

async function locateOne(root, product, sessionId) {
  const chain = [root, product, "brain", sessionId, ".system_generated", "logs", "transcript.jsonl"];
  let path = root;
  for (const [i, name] of chain.entries()) {
    if (i) path = join(path, name);
    const stat = await lstat(path);
    if (stat.isSymbolicLink() || (i === chain.length - 1 ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory())) {
      return null;
    }
    if (i === chain.length - 1) {
      if (!same(path, await realpath(path))) return null;
      return { path, stat, product };
    }
  }
  return null;
}

async function locateTranscript(root, sessionId, preferredProduct = "") {
  const ordered = preferredProduct && products.has(preferredProduct)
    ? [preferredProduct, ...productOrder.filter(p => p !== preferredProduct)]
    : productOrder;
  let sawUnsafe = false;
  for (const prod of ordered) {
    try {
      const hit = await locateOne(root, prod, sessionId);
      if (hit) return { status: "found", ...hit };
      sawUnsafe = true;
    } catch (e) {
      if (e?.code !== "ENOENT" && e?.code !== "ENOTDIR") sawUnsafe = true;
    }
  }
  return { status: sawUnsafe ? "unsafe" : "missing" };
}

function hasTranscriptSync(root, sessionId, preferredProduct = "") {
  if (!local(root) || !safeConversation(sessionId)) return false;
  const ordered = preferredProduct && products.has(preferredProduct)
    ? [preferredProduct, ...productOrder.filter(p => p !== preferredProduct)]
    : productOrder;
  for (const prod of ordered) {
    if (existsSync(join(root, prod, "brain", sessionId, ".system_generated", "logs", "transcript.jsonl"))) {
      return true;
    }
  }
  return false;
}

const fileMatch = (x, y) => x.isFile() && y.isFile() && x.nlink === 1 && y.nlink === 1 &&
  x.ino === y.ino && x.dev === y.dev && x.birthtimeMs === y.birthtimeMs;
const safeRegularFile = (st) => Boolean(st && !st.isSymbolicLink() && st.isFile() && st.nlink === 1);

function extractStepIndex(row) {
  const raw = row?.step_index ?? row?.stepIndex;
  if (typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0) return raw;
  return null;
}

function registerPublicAttachments(value, sid, registerMedia) {
  if (!Array.isArray(value?.attachments) || !value.attachments.length || typeof registerMedia !== "function") {
    return undefined;
  }
  const publicList = [];
  for (const att of value.attachments) {
    const tokenObj = registerMedia({ sessionId: sid, ...att });
    if (tokenObj) publicList.push(tokenObj);
  }
  return publicList.length ? publicList : undefined;
}

const sameFileIdentity = (cached, stat) => Boolean(
  cached &&
  stat &&
  cached.dev === stat.dev &&
  cached.ino === stat.ino &&
  cached.birthtimeMs === stat.birthtimeMs
);

function setBoundedMap(map, key, value, maxSize) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > maxSize) map.delete(map.keys().next().value);
}

function createCompactLineEntry(stat) {
  return {
    dev: stat?.dev ?? 0,
    ino: stat?.ino ?? 0,
    birthtimeMs: stat?.birthtimeMs ?? 0,
    mtimeMs: stat?.mtimeMs ?? 0,
    size: stat?.size ?? 0,
    indexedOffset: 0,
    indexedLines: 0,
    checkpoints: [{ line: 0, offset: 0 }],
    lineByOffset: new Map(),
  };
}

function getOrResetCompactCache(cacheMap, transcriptPath, stat) {
  if (!cacheMap || !transcriptPath || !stat) return createCompactLineEntry(stat);
  const cached = cacheMap.get(transcriptPath);
  if (
    sameFileIdentity(cached, stat) &&
    stat.size >= cached.size &&
    (stat.size > cached.size || stat.mtimeMs === cached.mtimeMs)
  ) {
    if (stat.size > cached.size) {
      cached.size = stat.size;
      cached.mtimeMs = stat.mtimeMs;
    }
    setBoundedMap(cacheMap, transcriptPath, cached, maxIndexCacheFiles);
    return cached;
  }
  const fresh = createCompactLineEntry(stat);
  setBoundedMap(cacheMap, transcriptPath, fresh, maxIndexCacheFiles);
  return fresh;
}

function createFullIndexEntry(stat) {
  return {
    dev: stat?.dev ?? 0,
    ino: stat?.ino ?? 0,
    birthtimeMs: stat?.birthtimeMs ?? 0,
    mtimeMs: stat?.mtimeMs ?? 0,
    size: stat?.size ?? 0,
    stepOffsets: new Map(),
    lineOffsets: new Map(),
    tailRevOffsets: new Map(),
    lineCheckpoints: [{ line: 0, offset: 0 }],
    indexedOffset: 0,
    totalLines: 0,
    currentLineStart: 0,
  };
}

function getOrResetFullCache(cacheMap, fullPath, stat) {
  if (!cacheMap || !fullPath || !stat) return createFullIndexEntry(stat);
  const cached = cacheMap.get(fullPath);
  if (
    sameFileIdentity(cached, stat) &&
    stat.size >= cached.size &&
    (stat.size > cached.size || stat.mtimeMs === cached.mtimeMs)
  ) {
    if (stat.size > cached.size) {
      cached.size = stat.size;
      cached.mtimeMs = stat.mtimeMs;
      // Appended rows shift reverse-line positions from EOF while all absolute offsets stay valid.
      cached.tailRevOffsets.clear();
    }
    setBoundedMap(cacheMap, fullPath, cached, maxIndexCacheFiles);
    return cached;
  }
  const fresh = createFullIndexEntry(stat);
  setBoundedMap(cacheMap, fullPath, fresh, maxIndexCacheFiles);
  return fresh;
}

function resetFullCacheEntry(cacheMap, fullPath, stat) {
  const fresh = createFullIndexEntry(stat);
  if (cacheMap && fullPath) setBoundedMap(cacheMap, fullPath, fresh, maxIndexCacheFiles);
  return fresh;
}

function findCheckpoint(checkpoints, field, target) {
  let lo = 0;
  let hi = checkpoints.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (checkpoints[mid][field] <= target) lo = mid;
    else hi = mid - 1;
  }
  return checkpoints[lo];
}

function maybePushCheckpoint(checkpoints, line, offset) {
  const last = checkpoints[checkpoints.length - 1];
  if (line - last.line >= checkpointLineStep || offset - last.offset >= checkpointByteStep) {
    checkpoints.push({ line, offset });
  }
}

async function readChunkFully(fd, buf, len, offset) {
  let done = 0;
  while (done < len) {
    const { bytesRead } = await fd.read(buf, done, len - done, offset + done);
    if (!bytesRead) break;
    done += bytesRead;
  }
  return done;
}

async function readExactLineBytes(fd, start, end) {
  const len = end - start;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || len <= 0 || len > maxFullLineBytes) {
    return null;
  }
  const buf = Buffer.allocUnsafe(len);
  const done = await readChunkFully(fd, buf, len, start);
  if (done < len) return null;
  const payloadEnd = buf[len - 1] === 13 ? len - 1 : len;
  return payloadEnd > 0 ? buf.subarray(0, payloadEnd) : null;
}

async function resolveCompactLineNumbers(compactFd, compactStat, transcriptPath, lineReqs, compactLineCache) {
  const byLine = new Map();
  if (!Array.isArray(lineReqs) || lineReqs.length === 0) return byLine;

  const cCache = getOrResetCompactCache(compactLineCache, transcriptPath, compactStat);
  const addTarget = (lineNo, req) => {
    if (!byLine.has(lineNo)) byLine.set(lineNo, []);
    byLine.get(lineNo).push(req);
  };

  const belowIndexed = [];
  const aboveIndexed = [];
  for (const req of lineReqs) {
    if (req.offset <= 0) {
      addTarget(0, req);
    } else if (cCache.lineByOffset.has(req.offset)) {
      addTarget(cCache.lineByOffset.get(req.offset), req);
    } else if (req.offset <= cCache.indexedOffset) {
      belowIndexed.push(req);
    } else {
      aboveIndexed.push(req);
    }
  }

  let chunksSinceYield = 0;
  const maybeYield = async () => {
    if (++chunksSinceYield >= 4) {
      chunksSinceYield = 0;
      await new Promise((r) => setImmediate(r));
    }
  };

  if (aboveIndexed.length > 0) {
    aboveIndexed.sort((a, b) => a.offset - b.offset);
    const maxOffset = aboveIndexed[aboveIndexed.length - 1].offset;
    const buf = Buffer.allocUnsafe(Math.min(Math.max(1, maxOffset - cCache.indexedOffset), fullChunkBytes));
    let pos = cCache.indexedOffset;
    let lines = cCache.indexedLines;
    let reqIdx = 0;

    while (pos < maxOffset && reqIdx < aboveIndexed.length) {
      const want = Math.min(buf.length, maxOffset - pos);
      const bytesRead = await readChunkFully(compactFd, buf, want, pos);
      if (!bytesRead) break;
      const chunk = buf.subarray(0, bytesRead);
      const chunkEnd = pos + bytesRead;

      let scanFrom = 0;
      let nl = chunk.indexOf(10, scanFrom);
      while (reqIdx < aboveIndexed.length && aboveIndexed[reqIdx].offset <= chunkEnd) {
        const targetRel = aboveIndexed[reqIdx].offset - pos;
        while (nl !== -1 && nl < targetRel) {
          lines++;
          maybePushCheckpoint(cCache.checkpoints, lines, pos + nl + 1);
          scanFrom = nl + 1;
          nl = chunk.indexOf(10, scanFrom);
        }
        setBoundedMap(cCache.lineByOffset, aboveIndexed[reqIdx].offset, lines, maxCachedLineOffsets);
        addTarget(lines, aboveIndexed[reqIdx]);
        reqIdx++;
      }
      while (nl !== -1) {
        lines++;
        maybePushCheckpoint(cCache.checkpoints, lines, pos + nl + 1);
        scanFrom = nl + 1;
        nl = chunk.indexOf(10, scanFrom);
      }

      pos = chunkEnd;
      cCache.indexedOffset = pos;
      cCache.indexedLines = lines;
      await maybeYield();
    }
  }

  if (belowIndexed.length > 0) {
    belowIndexed.sort((a, b) => a.offset - b.offset);
    let buf = null;
    for (const req of belowIndexed) {
      if (cCache.lineByOffset.has(req.offset)) {
        addTarget(cCache.lineByOffset.get(req.offset), req);
        continue;
      }
      const cp = findCheckpoint(cCache.checkpoints, "offset", req.offset);
      let pos = cp.offset;
      let lines = cp.line;
      if (pos < req.offset) {
        const spanLen = req.offset - pos;
        if (!buf || buf.length < Math.min(spanLen, fullChunkBytes)) {
          buf = Buffer.allocUnsafe(Math.min(spanLen, fullChunkBytes));
        }
        while (pos < req.offset) {
          const want = Math.min(buf.length, req.offset - pos);
          const bytesRead = await readChunkFully(compactFd, buf, want, pos);
          if (!bytesRead) break;
          const chunk = buf.subarray(0, bytesRead);
          let scanFrom = 0;
          let nl;
          while ((nl = chunk.indexOf(10, scanFrom)) !== -1) {
            lines++;
            scanFrom = nl + 1;
          }
          pos += bytesRead;
          await maybeYield();
        }
      }
      setBoundedMap(cCache.lineByOffset, req.offset, lines, maxCachedLineOffsets);
      addTarget(lines, req);
    }
  }

  return byLine;
}

async function openSafeFullTranscript(transcriptPath) {
  const fullPath = join(dirname(transcriptPath), "transcript_full.jsonl");
  let lstatInfo;
  try {
    lstatInfo = await lstat(fullPath);
  } catch {
    return null;
  }
  if (!safeRegularFile(lstatInfo)) return null;
  let resolved;
  try {
    resolved = await realpath(fullPath);
  } catch {
    return null;
  }
  if (!same(fullPath, resolved)) return null;
  let fd;
  try {
    fd = await open(fullPath, "r");
    const stat = await fd.stat();
    if (!fileMatch(lstatInfo, stat) || !same(fullPath, await realpath(fullPath))) {
      await fd.close().catch(() => {});
      return null;
    }
    return { fd, stat, path: fullPath };
  } catch {
    if (fd) await fd.close().catch(() => {});
    return null;
  }
}

async function findLineBoundaryLeft(fd, startOffset, maxDistance) {
  if (startOffset <= 0) return { found: true, offset: 0 };
  const buf = Buffer.allocUnsafe(Math.min(startOffset, fullChunkBytes));
  let end = startOffset;
  let searched = 0;
  while (end > 0 && searched < maxDistance) {
    const want = Math.min(buf.length, end, maxDistance - searched);
    const readStart = end - want;
    const bytesRead = await readChunkFully(fd, buf, want, readStart);
    if (bytesRead < want) return { found: false, offset: 0 };
    const nl = buf.subarray(0, bytesRead).lastIndexOf(10);
    if (nl !== -1) return { found: true, offset: readStart + nl + 1 };
    end = readStart;
    searched += bytesRead;
    if (searched % (1024 * 1024) === 0) await new Promise((r) => setImmediate(r));
  }
  return end === 0 ? { found: true, offset: 0 } : { found: false, offset: 0 };
}

async function findLineBoundaryRight(fd, fileSize, startOffset, maxDistance) {
  if (startOffset >= fileSize) return { found: true, offset: fileSize };
  const buf = Buffer.allocUnsafe(Math.min(fileSize - startOffset, fullChunkBytes));
  let pos = startOffset;
  let searched = 0;
  while (pos < fileSize && searched < maxDistance) {
    const want = Math.min(buf.length, fileSize - pos, maxDistance - searched);
    const bytesRead = await readChunkFully(fd, buf, want, pos);
    if (!bytesRead) break;
    const nl = buf.subarray(0, bytesRead).indexOf(10);
    if (nl !== -1) return { found: true, offset: pos + nl };
    pos += bytesRead;
    searched += bytesRead;
    if (searched % (1024 * 1024) === 0) await new Promise((r) => setImmediate(r));
  }
  return pos >= fileSize ? { found: true, offset: fileSize } : { found: false, offset: fileSize };
}

async function lookupFullTranscriptRows(
  transcriptPath,
  compactFd,
  compactStat,
  requests,
  { sid, dir, ignoreWorkspace, isLatestPage = true, fullIndexCache = null, compactLineCache = null },
) {
  const resolved = new Map();
  if (!transcriptPath || !Array.isArray(requests) || requests.length === 0) return resolved;

  const byStep = new Map();
  const lineReqs = [];
  for (const req of requests) {
    if (req.stepIndex !== null) {
      if (!byStep.has(req.stepIndex)) byStep.set(req.stepIndex, []);
      byStep.get(req.stepIndex).push(req);
    } else if (Number.isSafeInteger(req.offset) && req.offset >= 0) {
      lineReqs.push(req);
    }
  }
  if (byStep.size === 0 && lineReqs.length === 0) return resolved;

  const fullPathExpected = join(dirname(transcriptPath), "transcript_full.jsonl");
  const opened = await openSafeFullTranscript(transcriptPath);
  if (!opened) {
    fullIndexCache?.delete(fullPathExpected);
    return resolved;
  }

  const fileSize = opened.stat.size;
  let fullCache = getOrResetFullCache(fullIndexCache, opened.path, opened.stat);

  const pendingStepBuffers = new Map();
  for (const step of byStep.keys()) {
    pendingStepBuffers.set(step, Buffer.from(String(step)));
  }

  const pendingRevLines = new Map();
  if (isLatestPage) {
    for (const req of lineReqs) {
      if (Number.isSafeInteger(req.reverseLineIdx) && req.reverseLineIdx >= 0) {
        if (!pendingRevLines.has(req.reverseLineIdx)) pendingRevLines.set(req.reverseLineIdx, []);
        pendingRevLines.get(req.reverseLineIdx).push(req);
      }
    }
  }

  const hasStepCandidateInBuf = (lineBuf) => {
    if (pendingStepBuffers.size === 0) return false;
    let digitHit = false;
    for (const numBuf of pendingStepBuffers.values()) {
      if (lineBuf.includes(numBuf)) {
        digitHit = true;
        break;
      }
    }
    if (!digitHit) return false;
    return lineBuf.includes(STEP_KEY_SNAKE_BUF) || lineBuf.includes(STEP_KEY_CAMEL_BUF);
  };

  const buildStepRegex = () => (pendingStepBuffers.size > 0
    ? new RegExp(`"(?:step_index|stepIndex)"\\s*:\\s*(?:${[...pendingStepBuffers.keys()].join("|")})(?=[\\s,}\\]])`)
    : null);

  let stepRegex = buildStepRegex();

  const recordStepOffset = (step, lineStart, lineEnd, preferOverwrite = false) => {
    if (step === null || lineStart < 0 || lineEnd <= lineStart) return;
    if (preferOverwrite || !fullCache.stepOffsets.has(step)) {
      setBoundedMap(fullCache.stepOffsets, step, { start: lineStart, end: lineEnd }, maxCachedStepOffsets);
    }
  };

  const parseSafeJsonLine = (lineBuf) => {
    if (!lineBuf || lineBuf.length === 0 || lineBuf.length > maxFullLineBytes) return null;
    const endIdx = lineBuf[lineBuf.length - 1] === 13 ? lineBuf.length - 1 : lineBuf.length;
    if (endIdx <= 0) return null;
    try {
      const parsed = JSON.parse(absoluteText.decode(lineBuf.subarray(0, endIdx)));
      if (!matches(parsed, sid, dir, ignoreWorkspace)) return null;
      return parsed;
    } catch {
      return null;
    }
  };

  const applyParsedStepAndRev = (parsed, lineStart, lineEnd, revIdx = -1) => {
    const parsedType = typeof parsed.type === "string" ? parsed.type.trim().toUpperCase() : "";
    const parsedStep = extractStepIndex(parsed);
    if (parsedStep !== null) {
      let matchedTargetType = false;
      if (byStep.has(parsedStep)) {
        const stepReqs = byStep.get(parsedStep);
        let allDone = true;
        for (const req of stepReqs) {
          if (!resolved.has(req.key) && parsedType === req.type) {
            resolved.set(req.key, parsed);
            matchedTargetType = true;
          }
          if (!resolved.has(req.key)) allDone = false;
        }
        if (allDone && pendingStepBuffers.delete(parsedStep)) {
          stepRegex = buildStepRegex();
        }
      }
      recordStepOffset(parsedStep, lineStart, lineEnd, matchedTargetType);
    }
    if (revIdx >= 0 && pendingRevLines.has(revIdx)) {
      const revReqs = pendingRevLines.get(revIdx);
      let anyHit = false;
      let allDone = true;
      for (const req of revReqs) {
        if (!resolved.has(req.key) && parsedType === req.type) {
          resolved.set(req.key, parsed);
          anyHit = true;
        }
        if (!resolved.has(req.key)) allDone = false;
      }
      if (anyHit && lineStart >= 0 && lineEnd > lineStart) {
        setBoundedMap(fullCache.tailRevOffsets, revIdx, { start: lineStart, end: lineEnd }, maxCachedLineOffsets);
      }
      if (allDone) pendingRevLines.delete(revIdx);
    }
    return parsedStep;
  };

  const tryMatchCandidateLine = (lineBuf, lineStart, lineEnd, revIdx = -1) => {
    if (!lineBuf || lineBuf.length === 0 || lineBuf.length > maxFullLineBytes) return;
    const needRev = revIdx >= 0 && pendingRevLines.has(revIdx);
    const maybeStep = pendingStepBuffers.size > 0 && hasStepCandidateInBuf(lineBuf);
    if (!needRev && !maybeStep) return;

    const endIdx = lineBuf[lineBuf.length - 1] === 13 ? lineBuf.length - 1 : lineBuf.length;
    if (endIdx <= 0) return;

    let text;
    try {
      text = absoluteText.decode(lineBuf.subarray(0, endIdx));
    } catch {
      return;
    }
    if (!needRev && stepRegex && !stepRegex.test(text)) return;

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    if (!matches(parsed, sid, dir, ignoreWorkspace)) return;
    applyParsedStepAndRev(parsed, lineStart, lineEnd, revIdx);
  };

  const runTailScan = async () => {
    let tailCoveredAll = false;
    if (fileSize <= 0 || (pendingStepBuffers.size === 0 && pendingRevLines.size === 0)) {
      return { tailCoveredAll: fileSize <= 0 };
    }
    const tailFloor = Math.max(0, fileSize - maxFullTailScanBytes);
    const tailBuf = Buffer.allocUnsafe(Math.min(fileSize - tailFloor, fullTailChunkBytes));
    let tailEnd = fileSize;
    let bytesSinceYield = 0;
    let fullRevIdx = 0;
    let firstChunk = true;
    let carryParts = [];
    let carryBytes = 0;
    let carryEndOffset = fileSize;
    let carryOverflow = false;

    const resetCarry = () => {
      carryParts = [];
      carryBytes = 0;
      carryOverflow = false;
    };

    const submitWithCarry = (prefixSlice, lineStart) => {
      const revIdx = fullRevIdx++;
      if (carryOverflow) {
        resetCarry();
        return;
      }
      const prefixLen = prefixSlice ? prefixSlice.length : 0;
      const totalLen = prefixLen + carryBytes;
      if (totalLen === 0 || totalLen > maxFullLineBytes) {
        resetCarry();
        return;
      }
      let fullLine;
      if (carryParts.length === 0) {
        fullLine = prefixSlice;
      } else if (prefixLen === 0 && carryParts.length === 1) {
        fullLine = carryParts[0];
      } else {
        const ordered = [];
        if (prefixLen > 0) ordered.push(prefixSlice);
        for (let i = carryParts.length - 1; i >= 0; i--) ordered.push(carryParts[i]);
        fullLine = Buffer.concat(ordered, totalLen);
      }
      const lineEnd = carryEndOffset;
      resetCarry();
      tryMatchCandidateLine(fullLine, lineStart, lineEnd, revIdx);
    };

    while (tailEnd > tailFloor && (pendingStepBuffers.size > 0 || pendingRevLines.size > 0)) {
      const chunkStart = Math.max(tailFloor, tailEnd - tailBuf.length);
      const chunkLen = tailEnd - chunkStart;
      const done = await readChunkFully(opened.fd, tailBuf, chunkLen, chunkStart);
      if (done < chunkLen) break;
      const chunk = tailBuf.subarray(0, chunkLen);

      let scanRight = chunkLen;
      if (firstChunk) {
        firstChunk = false;
        if (chunk[chunkLen - 1] === 10) {
          scanRight = chunkLen - 1;
          carryEndOffset = chunkStart + scanRight;
        } else {
          carryEndOffset = fileSize;
        }
      }

      const nl = scanRight > 0 ? chunk.lastIndexOf(10, scanRight - 1) : -1;
      if (nl === -1) {
        if (chunkStart === 0) {
          submitWithCarry(chunk.subarray(0, scanRight), 0);
          tailCoveredAll = true;
        } else if (chunkStart > tailFloor) {
          if (!carryOverflow) {
            if (carryBytes + scanRight > maxFullLineBytes) {
              carryOverflow = true;
              carryParts = [];
              carryBytes = 0;
            } else if (scanRight > 0) {
              carryParts.push(Buffer.from(chunk.subarray(0, scanRight)));
              carryBytes += scanRight;
            }
          }
        } else {
          resetCarry();
        }
      } else {
        submitWithCarry(chunk.subarray(nl + 1, scanRight), chunkStart + nl + 1);
        let segEnd = nl;
        while ((pendingStepBuffers.size > 0 || pendingRevLines.size > 0) && segEnd > 0) {
          const prevNl = chunk.lastIndexOf(10, segEnd - 1);
          if (prevNl === -1) break;
          const revIdx = fullRevIdx++;
          const lineStart = chunkStart + prevNl + 1;
          const lineEnd = chunkStart + segEnd;
          if (lineEnd > lineStart && lineEnd - lineStart <= maxFullLineBytes) {
            tryMatchCandidateLine(chunk.subarray(prevNl + 1, segEnd), lineStart, lineEnd, revIdx);
          }
          segEnd = prevNl;
        }
        if (pendingStepBuffers.size > 0 || pendingRevLines.size > 0) {
          if (chunkStart === 0) {
            const revIdx = fullRevIdx++;
            if (segEnd > 0 && segEnd <= maxFullLineBytes) {
              tryMatchCandidateLine(chunk.subarray(0, segEnd), 0, segEnd, revIdx);
            }
            tailCoveredAll = true;
          } else if (chunkStart > tailFloor) {
            carryEndOffset = chunkStart + segEnd;
            if (segEnd > maxFullLineBytes) {
              carryOverflow = true;
              carryParts = [];
              carryBytes = 0;
            } else if (segEnd > 0) {
              carryParts = [Buffer.from(chunk.subarray(0, segEnd))];
              carryBytes = segEnd;
              carryOverflow = false;
            } else {
              resetCarry();
            }
          }
        }
      }

      tailEnd = chunkStart;
      if (tailEnd === 0) tailCoveredAll = true;
      bytesSinceYield += chunkLen;
      if ((pendingStepBuffers.size > 0 || pendingRevLines.size > 0) && tailEnd > tailFloor && bytesSinceYield >= 2 * 1024 * 1024) {
        bytesSinceYield = 0;
        await new Promise((r) => setImmediate(r));
      }
    }
    return { tailCoveredAll };
  };

  const probeStepAtOffset = async (mid, probeBuf, targetStep) => {
    const half = probeBuf.length >> 1;
    const winStart = Math.max(0, Math.min(mid - half, fileSize - probeBuf.length));
    const winLen = Math.min(probeBuf.length, fileSize - winStart);
    if (winLen <= 0) return { found: false };
    const bytesRead = await readChunkFully(opened.fd, probeBuf, winLen, winStart);
    if (!bytesRead) return { found: false };
    const chunk = probeBuf.subarray(0, bytesRead);
    const winEnd = winStart + bytesRead;

    // Collect complete line spans inside this 512 KiB window.
    const spans = [];
    const firstNl = chunk.indexOf(10);
    if (winStart === 0) {
      if (firstNl !== -1) {
        if (firstNl > 0) spans.push({ start: 0, end: firstNl });
      } else if (winEnd === fileSize && bytesRead > 0) {
        spans.push({ start: 0, end: bytesRead });
      }
    }
    if (firstNl !== -1) {
      let cur = firstNl + 1;
      while (cur < bytesRead) {
        const nextNl = chunk.indexOf(10, cur);
        if (nextNl === -1) {
          if (winEnd === fileSize && cur < bytesRead) {
            spans.push({ start: cur, end: bytesRead });
          }
          break;
        }
        if (nextNl > cur) spans.push({ start: cur, end: nextNl });
        cur = nextNl + 1;
      }
    }

    if (spans.length > 0) {
      // Opportunistically resolve any pending target step already sitting in this probe window.
      if (hasStepCandidateInBuf(chunk)) {
        for (const sp of spans) {
          const slice = chunk.subarray(sp.start, sp.end);
          if (hasStepCandidateInBuf(slice)) {
            tryMatchCandidateLine(slice, winStart + sp.start, winStart + sp.end, -1);
          }
        }
        if (!pendingStepBuffers.has(targetStep)) return { found: true, resolvedTarget: true };
      }

      // Prefer complete lines carrying a step key, shorter ones first, then nearest to mid.
      const relMid = mid - winStart;
      const candidates = [];
      for (const sp of spans) {
        const slice = chunk.subarray(sp.start, sp.end);
        const hasStepKey = slice.includes(STEP_KEY_SNAKE_BUF) || slice.includes(STEP_KEY_CAMEL_BUF);
        if (!hasStepKey) continue;
        candidates.push({
          ...sp,
          isShort: (sp.end - sp.start) <= 16384 ? 0 : 1,
          dist: Math.abs(((sp.start + sp.end) >> 1) - relMid),
        });
      }
      candidates.sort((a, b) => (a.isShort !== b.isShort ? a.isShort - b.isShort : a.dist - b.dist));

      const limit = Math.min(candidates.length, 16);
      for (let i = 0; i < limit; i++) {
        const sp = candidates[i];
        const parsed = parseSafeJsonLine(chunk.subarray(sp.start, sp.end));
        if (!parsed) continue;
        const lineStart = winStart + sp.start;
        const lineEnd = winStart + sp.end;
        const step = applyParsedStepAndRev(parsed, lineStart, lineEnd, -1);
        if (step !== null) {
          return { found: true, step, lineStart, lineEnd };
        }
      }
      return { found: false };
    }

    // No complete line fit inside the 512 KiB window (mid fell inside an oversized line > 256-512 KiB).
    let lineStart = 0;
    let lineEnd = fileSize;
    if (firstNl !== -1) {
      lineStart = winStart + firstNl + 1;
      const rightRes = await findLineBoundaryRight(opened.fd, fileSize, winEnd, maxFullLineBytes);
      if (!rightRes.found) return { found: false };
      lineEnd = rightRes.offset;
    } else {
      const leftRes = await findLineBoundaryLeft(opened.fd, winStart, maxFullLineBytes);
      if (!leftRes.found) return { found: false };
      lineStart = leftRes.offset;
      const remainRight = Math.max(0, maxFullLineBytes - (winEnd - lineStart));
      const rightRes = await findLineBoundaryRight(opened.fd, fileSize, winEnd, remainRight);
      if (!rightRes.found) return { found: false };
      lineEnd = rightRes.offset;
    }

    if (lineEnd <= lineStart || lineEnd - lineStart > maxFullLineBytes) return { found: false };
    const exactBuf = await readExactLineBytes(opened.fd, lineStart, lineEnd);
    const parsed = parseSafeJsonLine(exactBuf);
    if (!parsed) return { found: false };
    const step = applyParsedStepAndRev(parsed, lineStart, lineEnd, -1);
    if (step !== null) return { found: true, step, lineStart, lineEnd };
    return { found: false };
  };

  const scanByteRangeForSteps = async (rawStart, rawEnd, alignedStart) => {
    if (pendingStepBuffers.size === 0 || rawEnd <= rawStart) return;
    let startPos = Math.max(0, rawStart);
    if (!alignedStart && startPos > 0) {
      const leftRes = await findLineBoundaryLeft(opened.fd, startPos, maxFullLineBytes);
      if (leftRes.found) startPos = leftRes.offset;
    }
    const endLimit = Math.min(fileSize, rawEnd);
    const buf = Buffer.allocUnsafe(Math.min(Math.max(1, endLimit - startPos), fullChunkBytes));
    let pos = startPos;
    let lineStart = startPos;
    let lineParts = [];
    let lineBytes = 0;
    let lineOverflow = false;
    let chunksSinceYield = 0;

    const flushLine = (lineEnd) => {
      if (!lineOverflow && lineParts.length > 0 && pendingStepBuffers.size > 0) {
        const combined = lineParts.length === 1 ? lineParts[0] : Buffer.concat(lineParts, lineBytes);
        tryMatchCandidateLine(combined, lineStart, lineEnd, -1);
      }
      lineParts = [];
      lineBytes = 0;
      lineOverflow = false;
      lineStart = lineEnd + 1;
    };

    while (pos < fileSize && pendingStepBuffers.size > 0) {
      if (pos >= endLimit && lineParts.length === 0 && !lineOverflow) break;
      const finishingBoundaryLine = pos >= endLimit;
      const want = finishingBoundaryLine
        ? Math.min(buf.length, fileSize - pos)
        : Math.min(buf.length, endLimit - pos);
      const bytesRead = await readChunkFully(opened.fd, buf, want, pos);
      if (!bytesRead) break;
      const chunk = buf.subarray(0, bytesRead);
      let scanFrom = 0;
      let nl;
      let reachedEnd = false;
      while ((nl = chunk.indexOf(10, scanFrom)) !== -1) {
        const segLen = nl - scanFrom;
        if (!lineOverflow) {
          if (lineBytes + segLen > maxFullLineBytes) {
            lineOverflow = true;
            lineParts = [];
          } else if (segLen > 0) {
            lineParts.push(Buffer.from(chunk.subarray(scanFrom, nl)));
            lineBytes += segLen;
          }
        }
        flushLine(pos + nl);
        scanFrom = nl + 1;
        if (pendingStepBuffers.size === 0 || finishingBoundaryLine || pos + scanFrom >= endLimit) {
          reachedEnd = true;
          break;
        }
      }
      if (pendingStepBuffers.size === 0 || reachedEnd) break;
      if (scanFrom < bytesRead && !lineOverflow) {
        const tailLen = bytesRead - scanFrom;
        if (lineBytes + tailLen > maxFullLineBytes) {
          lineOverflow = true;
          lineParts = [];
        } else if (tailLen > 0) {
          lineParts.push(Buffer.from(chunk.subarray(scanFrom, bytesRead)));
          lineBytes += tailLen;
        }
      }
      pos += bytesRead;
      if (++chunksSinceYield >= 4) {
        chunksSinceYield = 0;
        await new Promise((r) => setImmediate(r));
      }
    }
    if (pendingStepBuffers.size > 0 && pos === fileSize && !lineOverflow && lineParts.length > 0) {
      flushLine(fileSize);
    }
  };

  try {
    // Phase 1: Instant O(1) direct fd.read from cached stepOffsets / tailRevOffsets (< 1 ms).
    let cacheInvalidated = false;
    if (pendingStepBuffers.size > 0 && fullCache.stepOffsets.size > 0) {
      for (const step of [...pendingStepBuffers.keys()]) {
        const span = fullCache.stepOffsets.get(step);
        if (!span) continue;
        if (span.start < 0 || span.end <= span.start || span.end > fileSize) {
          fullCache = resetFullCacheEntry(fullIndexCache, opened.path, opened.stat);
          cacheInvalidated = true;
          break;
        }
        const raw = await readExactLineBytes(opened.fd, span.start, span.end);
        const parsed = parseSafeJsonLine(raw);
        if (!parsed || extractStepIndex(parsed) !== step) {
          // Underlying file was overwritten in-place; drop stale offsets and rescan cleanly.
          fullCache = resetFullCacheEntry(fullIndexCache, opened.path, opened.stat);
          cacheInvalidated = true;
          break;
        }
        applyParsedStepAndRev(parsed, span.start, span.end, -1);
      }
    }

    if (!cacheInvalidated && pendingRevLines.size > 0 && fullCache.tailRevOffsets.size > 0) {
      for (const revIdx of [...pendingRevLines.keys()]) {
        const span = fullCache.tailRevOffsets.get(revIdx);
        if (!span || span.start < 0 || span.end <= span.start || span.end > fileSize) {
          fullCache.tailRevOffsets.delete(revIdx);
          continue;
        }
        const raw = await readExactLineBytes(opened.fd, span.start, span.end);
        const parsed = parseSafeJsonLine(raw);
        if (!parsed) {
          fullCache.tailRevOffsets.delete(revIdx);
          continue;
        }
        applyParsedStepAndRev(parsed, span.start, span.end, revIdx);
      }
    }

    // Phase 2: Tail-first reverse chunk scan (512 KiB chunks, up to 8 MiB from EOF).
    // Serves latest-page step lookups, small files (<= 8 MiB), and step-less latest-page reverse-line lookups.
    let tailCoveredAll = fileSize <= 0;
    let tailRan = false;
    const shouldTailScan = fileSize > 0 && (
      pendingRevLines.size > 0 ||
      (pendingStepsNeedTail(pendingStepBuffers, isLatestPage, fileSize))
    );
    if (shouldTailScan) {
      tailRan = true;
      ({ tailCoveredAll } = await runTailScan());
    }

    // Phase 3: Asynchronous byte-offset binary search for remaining step_index misses
    // across arbitrarily large transcripts (25 MiB, 112+ MiB, any historical page).
    if (!tailCoveredAll && pendingStepBuffers.size > 0 && fileSize > 0) {
      const probeBuf = Buffer.allocUnsafe(Math.min(fileSize, fullTailChunkBytes));
      const targets = [...pendingStepBuffers.keys()].sort((a, b) => a - b);
      for (const targetStep of targets) {
        if (!pendingStepBuffers.has(targetStep)) continue;
        let lo = 0;
        let hi = fileSize;
        let alignedStart = true;
        let iter = 0;
        while (hi - lo > fullBinaryScanWindowBytes && iter < 32 && pendingStepBuffers.has(targetStep)) {
          iter++;
          const mid = Math.floor((lo + hi) / 2);
          const probe = await probeStepAtOffset(mid, probeBuf, targetStep);
          if (!pendingStepBuffers.has(targetStep) || probe.resolvedTarget) break;
          if (!probe.found) break;
          if (probe.step < targetStep) {
            const nextLo = probe.lineEnd < fileSize ? probe.lineEnd + 1 : fileSize;
            if (nextLo <= lo || nextLo >= hi) break;
            lo = nextLo;
            alignedStart = true;
          } else if (probe.step > targetStep) {
            const nextHi = probe.lineStart;
            if (nextHi >= hi || nextHi <= lo) break;
            hi = nextHi;
          } else {
            // Same step_index with a different type; narrow to a local window around this line.
            lo = Math.max(lo, probe.lineStart - fullTailChunkBytes);
            hi = Math.min(hi, probe.lineEnd + fullTailChunkBytes);
            alignedStart = false;
            break;
          }
          await new Promise((r) => setImmediate(r));
        }
        if (pendingStepBuffers.has(targetStep) && hi > lo && hi - lo <= fullBinaryScanWindowBytes * 2) {
          await scanByteRangeForSteps(lo, hi, alignedStart);
        }
      }
      // Fallback: if an older-page query skipped tail scan and a non-monotonic step sits in the tail 8 MiB.
      if (!tailRan && pendingStepBuffers.size > 0) {
        await runTailScan();
      }
    }

    // Phase 4: Step-less line-number lookup using sparse LF checkpoints (zero JSON.parse of filler rows).
    const unresolvedLineReqs = lineReqs.filter((req) => !resolved.has(req.key));
    if (unresolvedLineReqs.length > 0 && fileSize > 0) {
      const byLine = await resolveCompactLineNumbers(
        compactFd,
        compactStat,
        transcriptPath,
        unresolvedLineReqs,
        compactLineCache,
      );

      const applyLineMatch = (targetLine, parsed, lineStart, lineEnd) => {
        const reqs = byLine.get(targetLine);
        if (!reqs || !parsed) return false;
        const parsedType = typeof parsed.type === "string" ? parsed.type.trim().toUpperCase() : "";
        let anyHit = false;
        let allDone = true;
        for (const req of reqs) {
          if (!resolved.has(req.key) && parsedType === req.type) {
            resolved.set(req.key, parsed);
            anyHit = true;
          }
          if (!resolved.has(req.key)) allDone = false;
        }
        if (anyHit && lineStart >= 0 && lineEnd > lineStart) {
          setBoundedMap(fullCache.lineOffsets, targetLine, { start: lineStart, end: lineEnd }, maxCachedLineOffsets);
          const parsedStep = extractStepIndex(parsed);
          if (parsedStep !== null) recordStepOffset(parsedStep, lineStart, lineEnd, false);
        }
        if (allDone) byLine.delete(targetLine);
        return anyHit;
      };

      // 4a. Direct cache hit on fullCache.lineOffsets (< 1 ms, zero scan).
      for (const targetLine of [...byLine.keys()]) {
        const span = fullCache.lineOffsets.get(targetLine);
        if (!span) continue;
        if (span.start < 0 || span.end <= span.start || span.end > fileSize) {
          fullCache.lineOffsets.delete(targetLine);
          continue;
        }
        const raw = await readExactLineBytes(opened.fd, span.start, span.end);
        const parsed = parseSafeJsonLine(raw);
        if (!parsed) {
          fullCache.lineOffsets.delete(targetLine);
          continue;
        }
        applyLineMatch(targetLine, parsed, span.start, span.end);
      }

      // 4b. Sparse checkpoint jump + incremental LF-only scan for remaining lines.
      if (byLine.size > 0) {
        const remainingLines = [...byLine.keys()].sort((a, b) => a - b);
        const belowLines = [];
        const aboveLines = [];
        for (const ln of remainingLines) {
          if (ln < fullCache.totalLines) belowLines.push(ln);
          else aboveLines.push(ln);
        }

        const scanBuf = Buffer.allocUnsafe(Math.min(fileSize, lineScanChunkBytes));
        let chunksSinceYield = 0;
        const maybeYield = async () => {
          if (++chunksSinceYield >= 4) {
            chunksSinceYield = 0;
            await new Promise((r) => setImmediate(r));
          }
        };

        const resolveFoundSpan = async (targetLine, start, end, inlineBuf = null) => {
          if (end <= start || end - start > maxFullLineBytes) return;
          const raw = inlineBuf || await readExactLineBytes(opened.fd, start, end);
          const parsed = parseSafeJsonLine(raw);
          if (parsed) applyLineMatch(targetLine, parsed, start, end);
        };

        // Lines already inside [0, fullCache.indexedOffset): jump to nearest sparse checkpoint.
        if (belowLines.length > 0) {
          let curLine = -1;
          let curLineStart = 0;
          let pos = 0;
          let idx = 0;
          while (idx < belowLines.length) {
            const startIdx = idx;
            const targetLine = belowLines[idx];
            const cp = findCheckpoint(fullCache.lineCheckpoints, "line", targetLine);
            if (curLine < 0 || curLine > targetLine || cp.line > curLine) {
              curLine = cp.line;
              curLineStart = cp.offset;
              pos = cp.offset;
            }
            const foundSpans = [];
            while (pos < fullCache.indexedOffset && idx < belowLines.length) {
              const want = Math.min(scanBuf.length, fullCache.indexedOffset - pos);
              const bytesRead = await readChunkFully(opened.fd, scanBuf, want, pos);
              if (!bytesRead) break;
              const chunk = scanBuf.subarray(0, bytesRead);
              let scanFrom = 0;
              let nl;
              while ((nl = chunk.indexOf(10, scanFrom)) !== -1) {
                const nlAbs = pos + nl;
                if (curLine === belowLines[idx]) {
                  const len = nlAbs - curLineStart;
                  const inlineBuf = curLineStart >= pos && len > 0 && len <= maxFullLineBytes
                    ? Buffer.from(chunk.subarray(curLineStart - pos, nl))
                    : null;
                  foundSpans.push({ line: curLine, start: curLineStart, end: nlAbs, inlineBuf });
                  idx++;
                }
                curLine++;
                curLineStart = nlAbs + 1;
                scanFrom = nl + 1;
                if (idx >= belowLines.length) break;
                // Stop scanning if next requested line is far ahead and can jump via a later checkpoint.
                const nextCp = findCheckpoint(fullCache.lineCheckpoints, "line", belowLines[idx]);
                if (nextCp.line > curLine) {
                  curLine = -1;
                  break;
                }
              }
              pos += bytesRead;
              if (curLine === -1 || idx >= belowLines.length) break;
              await maybeYield();
            }
            for (const item of foundSpans) {
              await resolveFoundSpan(item.line, item.start, item.end, item.inlineBuf);
            }
            if (idx === startIdx) break;
          }
        }

        // Lines at or beyond fullCache.totalLines: extend LF checkpoints incrementally from indexedOffset.
        if (aboveLines.length > 0) {
          const maxTargetLine = aboveLines[aboveLines.length - 1];
          const aboveSet = new Set(aboveLines);
          const foundSpans = [];
          let pos = fullCache.indexedOffset;
          let curLine = fullCache.totalLines;
          let curLineStart = fullCache.currentLineStart;

          while (pos < fileSize && curLine <= maxTargetLine) {
            const want = Math.min(scanBuf.length, fileSize - pos);
            const bytesRead = await readChunkFully(opened.fd, scanBuf, want, pos);
            if (!bytesRead) break;
            const chunk = scanBuf.subarray(0, bytesRead);
            let scanFrom = 0;
            let nl;
            let stoppedEarly = false;
            while ((nl = chunk.indexOf(10, scanFrom)) !== -1) {
              const nlAbs = pos + nl;
              if (aboveSet.has(curLine)) {
                const len = nlAbs - curLineStart;
                const inlineBuf = curLineStart >= pos && len > 0 && len <= maxFullLineBytes
                  ? Buffer.from(chunk.subarray(curLineStart - pos, nl))
                  : null;
                foundSpans.push({ line: curLine, start: curLineStart, end: nlAbs, inlineBuf });
              }
              curLine++;
              curLineStart = nlAbs + 1;
              maybePushCheckpoint(fullCache.lineCheckpoints, curLine, curLineStart);
              scanFrom = nl + 1;
              if (curLine > maxTargetLine) {
                fullCache.indexedOffset = curLineStart;
                fullCache.totalLines = curLine;
                fullCache.currentLineStart = curLineStart;
                stoppedEarly = true;
                break;
              }
            }
            if (stoppedEarly) break;
            pos += bytesRead;
            fullCache.indexedOffset = pos;
            fullCache.totalLines = curLine;
            fullCache.currentLineStart = curLineStart;
            await maybeYield();
          }

          // Trailing complete line at EOF without final LF.
          if (pos === fileSize && curLineStart < fileSize && aboveSet.has(curLine)) {
            foundSpans.push({ line: curLine, start: curLineStart, end: fileSize, inlineBuf: null });
          }

          for (const item of foundSpans) {
            await resolveFoundSpan(item.line, item.start, item.end, item.inlineBuf);
          }
        }
      }
    }
  } catch {
    // Best-effort full transcript lookup; caller falls back gracefully to compact excerpt.
  } finally {
    await opened.fd.close().catch(() => {});
  }

  return resolved;
}

function pendingStepsNeedTail(pendingStepBuffers, isLatestPage, fileSize) {
  return pendingStepBuffers.size > 0 && (isLatestPage || fileSize <= maxFullTailScanBytes);
}

function matches(row, sid, dir, ignoreWorkspace = false) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  for (const k of ["sessionId", "session_id", "conversationId", "conversation_id"]) {
    if (row[k] != null && row[k] !== sid) return false;
  }
  if (!ignoreWorkspace && dir !== "") {
    for (const k of ["workspaceDir", "workspace_dir", "projectDir", "project_dir"]) {
      if (row[k] != null && !same(row[k], dir)) return false;
    }
    for (const k of ["workspacePaths", "workspace_paths"]) {
      if (row[k] != null && (!Array.isArray(row[k]) || row[k].length !== 1 || !same(row[k][0], dir))) return false;
    }
  }
  return true;
}

async function readPage(
  fd,
  size,
  sid,
  dir,
  through,
  ignoreWorkspace = true,
  registerMedia = null,
  transcriptPath = "",
  compactStat = null,
  indexCaches = null,
  assistantMedia = null,
) {
  if (!Number.isSafeInteger(size) || size < 0 || (through !== undefined &&
      (!Number.isSafeInteger(through) || through < 0 || through > size))) return stale();
  const isLatestPage = through == null;
  let end = isLatestPage ? size : Math.min(size, through + 1);
  const rows = [];
  const truncatedLookups = [];
  let skipped = false, bytes = 0, count = 0;
  let revLineIdx = 0;
  let revLineAccurate = isLatestPage;

  const finalizePacket = async (earlier) => {
    let ordered = rows.reverse();
    let hasEarlier = earlier;
    if (truncatedLookups.length > 0 && transcriptPath) {
      const fullRows = await lookupFullTranscriptRows(transcriptPath, fd, compactStat, truncatedLookups, {
        sid,
        dir,
        ignoreWorkspace,
        isLatestPage,
        fullIndexCache: indexCaches?.fullIndexCache ?? null,
        compactLineCache: indexCaches?.compactLineCache ?? null,
      });
      if (fullRows.size > 0) {
        for (const entry of ordered) {
          if (!entry._lookupKey) continue;
          const fullRaw = fullRows.get(entry._lookupKey);
          if (!fullRaw) continue;
          const fullValue = agVisibleMessage(fullRaw, { maxTextBytes: maxFullTextBytes });
          if (fullValue?.text && !fullValue.text.includes("\0")) {
            entry.role = fullValue.role;
            entry.phase = fullValue.phase;
            entry.text = fullValue.text;
            if (stopped(fullRaw)) entry._stopped = true;
            if (fullValue.truncated) {
              const original = agVisibleMessage(fullRaw);
              if (original && !original.truncated) entry._original = original.text;
            } else entry._original = fullValue.text;
            delete entry._placeholder;
            const fullAtts = registerPublicAttachments(fullValue, sid, registerMedia);
            if (fullAtts) entry.attachments = fullAtts;
            else delete entry.attachments;
          }
        }
      }
      if (ordered.some(entry => entry._placeholder)) skipped = true;
      ordered = ordered.filter((entry) => !entry._placeholder && entry.text);
      if (fullRows.size > 0) {
        // Re-check 3 MiB page budget from newest backward after expanding truncated rows.
        let total = 0;
        let cutIdx = ordered.length;
        for (let i = ordered.length - 1; i >= 0; i--) {
          const item = ordered[i];
          const n = Buffer.byteLength(item.text) + (item.attachments ? Buffer.byteLength(JSON.stringify(item.attachments)) : 0);
          if (cutIdx < ordered.length && total + n > maxPageBytes) {
            hasEarlier = true;
            break;
          }
          total += n;
          cutIdx = i;
        }
        if (cutIdx > 0) ordered = ordered.slice(cutIdx);
      }
    }
    const cleanRows = ordered
      .filter((entry) => !entry._placeholder && entry.text)
      .map(({ _lookupKey, _placeholder, _original, _stopped, ...rest }) => {
        // An excerpt in the mobile view is never evidence of a full exchange.
        // Retain only the same public fields, never the host's raw record.
        if (_lookupKey || _stopped) Object.defineProperty(rest, Symbol.for("exo.dialogue"), {
          value: _stopped ? { status:"interrupted" } : _original ? { text:_original } : { truncated:true }
        });
        return rest;
      });
    if (assistantMedia && cleanRows.length > 0) {
      const cachedRoots = typeof assistantMedia._resolveAllowedRootsSync === "function"
        ? assistantMedia._resolveAllowedRootsSync()
        : null;
      for (const entry of cleanRows) {
        if (entry.role !== "assistant" || !entry.text) continue;
        const existing = Array.isArray(entry.attachments) ? entry.attachments : [];
        const discovered = extractAssistantFileAttachments({
          text: entry.text,
          sessionId: sid,
          sessionMedia: assistantMedia,
          existingAttachments: existing,
          _cachedRoots: cachedRoots,
        });
        if (discovered.length > 0) {
          entry.attachments = [...existing, ...discovered];
        }
      }
    }
    return {
      ok: true,
      rows: cleanRows,
      skipped,
      earlier: hasEarlier,
      sessionId: sid,
      workspaceDir: dir,
      hostId: "antigravity",
      directMode: true,
    };
  };

  let window = Buffer.allocUnsafe(Math.min(end, readWindowSizes[0]));
  let winIdx = 0;
  let scannedBytes = 0;
  for (let pass = 0; pass < 10 && end > 0 && scannedBytes < maxReadPageScanBytes; pass++) {
    const targetWin = readWindowSizes[Math.min(winIdx, readWindowSizes.length - 1)];
    const start = Math.max(0, end - targetWin);
    const chunkLen = end - start;
    if (window.length < chunkLen) {
      window = Buffer.allocUnsafe(chunkLen);
    }
    const buf = window.subarray(0, chunkLen);
    let done = 0;
    while (done < buf.length) {
      const { bytesRead } = await fd.read(buf, done, buf.length - done, start + done);
      if (!bytesRead) return stale();
      done += bytesRead;
    }
    scannedBytes += chunkLen;
    const isTrailingNoLf = end === size && buf.at(-1) !== 10;
    let right = isTrailingNoLf ? buf.length : buf.lastIndexOf(10);
    let nextEnd = start;
    let needWiderWindow = false;
    if (right < 0 && start) {
      if (targetWin < maxWindow) {
        winIdx = readWindowSizes.length - 1;
        await new Promise(resolve => setImmediate(resolve));
        continue;
      }
      skipped = true;
      revLineAccurate = false;
    }
    while (right > 0) {
      const left = buf.lastIndexOf(10, right - 1) + 1;
      const payloadEnd = buf[right - 1] === 13 ? right - 1 : right;
      if (!left && start) {
        if (payloadEnd > maxRow) {
          skipped = true;
          revLineAccurate = false;
        } else if (targetWin < maxWindow && (right === buf.length || start + right + 1 >= end)) {
          needWiderWindow = true;
        } else if (right === buf.length) {
          skipped = true;
          revLineAccurate = false;
        } else nextEnd = start + right + 1;
        break;
      }
      const isIncompleteEofTail = isTrailingNoLf && right === buf.length;
      const currentRevLineIdx = revLineAccurate ? revLineIdx++ : null;
      if (payloadEnd - left > maxRow) skipped = true;
      else if (left < payloadEnd) {
        try {
          const row = JSON.parse(absoluteText.decode(buf.subarray(left, payloadEnd)));
          if (!matches(row, sid, dir, ignoreWorkspace)) skipped = true;
          else {
            const value = agVisibleMessage(row);
            const rowPos = start + right;
            const isTrunc = hasTruncatedVisibleField(row);
            if (value?.text && !value.text.includes("\0")) {
              const attachments = registerPublicAttachments(value, sid, registerMedia);
              const n = Buffer.byteLength(value.text) + (attachments ? Buffer.byteLength(JSON.stringify(attachments)) : 0);
              if (rows.length && bytes + n > maxPageBytes) return finalizePacket(true);
              bytes += n;
              let lookupKey;
              if (isTrunc) {
                lookupKey = String(rowPos);
                truncatedLookups.push({
                  key: lookupKey,
                  type: typeof row.type === "string" ? row.type.trim().toUpperCase() : "",
                  stepIndex: extractStepIndex(row),
                  offset: start + left,
                  reverseLineIdx: currentRevLineIdx,
                });
              }
              rows.push({
                pos: rowPos,
                role: value.role,
                phase: value.phase,
                text: value.text,
                ...(stopped(row) ? { _stopped:true } : {}),
                ...(attachments ? { attachments } : {}),
                ...(lookupKey ? { _lookupKey: lookupKey } : {}),
              });
              if (rows.length === 48) return finalizePacket(start + left > 0);
            } else if (isTrunc) {
              // Compact row had its visible text truncated away completely; queue full-transcript lookup.
              const lookupKey = String(rowPos);
              const rowType = typeof row.type === "string" ? row.type.trim().toUpperCase() : "";
              truncatedLookups.push({
                key: lookupKey,
                type: rowType,
                stepIndex: extractStepIndex(row),
                offset: start + left,
                reverseLineIdx: currentRevLineIdx,
              });
              rows.push({
                pos: rowPos,
                role: rowType === "USER_INPUT" ? "user" : "assistant",
                phase: rowType === "USER_INPUT" ? "user" : "final_answer",
                text: "",
                ...(stopped(row) ? { _stopped:true } : {}),
                _lookupKey: lookupKey,
                _placeholder: true,
              });
            }
          }
        } catch {
          skipped = true;
          // If an in-flight partial JSON line sits at EOF without LF, disable reverse-line shortcut so
          // step-less rows resolve cleanly via exact absolute line numbers instead.
          if (isIncompleteEofTail) revLineAccurate = false;
        }
      }
      right = left - 1;
      if (++count % 128 === 0 || payloadEnd - left > 128 * 1024) await new Promise(resolve => setImmediate(resolve));
    }
    if (needWiderWindow) {
      winIdx = readWindowSizes.length - 1;
      await new Promise(resolve => setImmediate(resolve));
      continue;
    }
    if (!start) return finalizePacket(false);
    if (right === 0) nextEnd = start + 1;
    if (rows.length >= 24 && scannedBytes >= 2 * 1024 * 1024) return finalizePacket(true);
    if (nextEnd >= end) return stale();
    end = nextEnd;
    if (winIdx < readWindowSizes.length - 1) winIdx++;
    await new Promise(resolve => setImmediate(resolve));
  }
  if (end && !rows.length) skipped = true;
  return finalizePacket(end > 0);
}

export function validActiveSource(body) {
  const ref = body?.historyRef;
  return body?.source === "antigravity" && body.hookEvent === "PreToolUse" &&
    !Array.isArray(body) && Object.keys(body).sort().join(" ") === "conversationId cwd historyRef hookEvent source" &&
    safeConversation(body.conversationId) && local(body.cwd) && body.cwd.trim() === body.cwd &&
    !!ref && typeof ref === "object" && !Array.isArray(ref) &&
    Object.keys(ref).sort().join(" ") === "product sessionId workspaceDir" &&
    products.has(ref.product) && ref.sessionId === body.conversationId && local(ref.workspaceDir) &&
    ref.workspaceDir.trim() === ref.workspaceDir && within(ref.workspaceDir, body.cwd);
}

export function createAgVisibleSource({
  exoHome,
  root,
  workspaces,
  isKnownSession,
  sessionMedia,
  registerMedia,
  _retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
  _onBeforeAfterStat = null,
}) {
  const enabled = local(root);
  const mediaRegistry = sessionMedia || createSessionMediaRegistry({
    exoHome: local(exoHome) ? exoHome : "",
    geminiRoot: enabled ? root : "",
  });
  const registerAtt = typeof registerMedia === "function" ? registerMedia : mediaRegistry.register;
  const assistantMedia = typeof registerMedia === "function"
    ? { ...mediaRegistry, register: registerMedia }
    : mediaRegistry;
  const entries = new Map();
  const fullIndexCache = new Map();
  const compactLineCache = new Map();
  const indexCaches = { fullIndexCache, compactLineCache };
  const mounted = () => {
    try { return (workspaces?.() || []).filter(local); } catch { return []; }
  };

  function upsert(sessionId, product, workspaceDir) {
    const now = Date.now();
    const record = {
      sessionId,
      product: products.has(product) ? product : "antigravity",
      project: local(workspaceDir) ? project(workspaceDir) : "",
      workspaceDir: local(workspaceDir) ? workspaceDir : "",
      at: now,
    };
    entries.delete(sessionId);
    entries.set(sessionId, record);
    if (entries.size > maxIndex) entries.delete(entries.keys().next().value);
    return record;
  }

  function observeActive(input) {
    if (!validActiveSource(input)) return historyAvailability("invalid_reference");
    const { conversationId: sid, historyRef: ref } = input;
    upsert(sid, ref.product, ref.workspaceDir);
    return historyAvailability("registered", Date.now());
  }

  function observe(input = {}) {
    if (!enabled) return historyAvailability("disabled");
    if (input?.hookEvent === "PreToolUse") return observeActive(input);
    const { conversationId: sid, hookEvent, cwd, historyRef: ref } = input;
    if (!lifecycle.has(hookEvent) || !safeConversation(sid)) return historyAvailability("invalid_reference");
    if (!ref) {
      if (local(cwd)) {
        const hit = mounted().find(dir => within(dir, cwd));
        if (hit) upsert(sid, entries.get(sid)?.product || "antigravity", hit);
      }
      return historyAvailability(entries.has(sid) || hasTranscriptSync(root, sid) ? "registered" : "heartbeat_only", Date.now());
    }
    if (!products.has(ref.product) || ref.sessionId !== sid || !local(ref.workspaceDir)) {
      return historyAvailability("invalid_reference");
    }
    // Seamlessly update workspace binding on switch; never quarantine or blacklist.
    upsert(sid, ref.product, ref.workspaceDir);
    return historyAvailability("registered", Date.now());
  }

  function remember(input) {
    return observe(input).state === "registered";
  }

  function describe({ hostId, sessionId, workspaceDir = "" } = {}) {
    if (hostId !== "antigravity" || !safeConversation(sessionId) || (workspaceDir !== "" && !local(workspaceDir))) {
      return historyAvailability("invalid_reference");
    }
    if (!enabled) return historyAvailability("disabled");
    const existing = entries.get(sessionId);
    if (existing || typeof isKnownSession === "function" || hasTranscriptSync(root, sessionId)) {
      return historyAvailability("registered", existing?.at);
    }
    return historyAvailability("unobserved");
  }

  function merge(receiver) {
    if (!entries.size || !Array.isArray(receiver?.sessions)) return receiver;
    const dirs = mounted();
    const byProject = new Map(dirs.map(d => [project(d), d]));
    const sessions = [...receiver.sessions];
    const known = new Set(sessions.map(s => s.sessionId || s.id));
    for (const { sessionId, project: key, workspaceDir, at } of [...entries.values()].reverse()) {
      const dir = byProject.get(key) || workspaceDir;
      if (!dir || known.has(sessionId)) continue;
      sessions.push({
        id: sessionId,
        sessionId,
        hostId: "antigravity",
        source: "project-telemetry",
        workspaceDir: dir,
        title: basename(dir) + " · " + sessionId.slice(0, 8),
        updatedAt: new Date(at).toISOString(),
        runState: "RUN_STATE_UNKNOWN",
      });
    }
    return { ...receiver, sessions };
  }

  async function read({ hostId, sessionId, workspaceDir = "", through } = {}) {
    if (!enabled || hostId !== "antigravity" || !safeConversation(sessionId)) return null;
    if (workspaceDir !== "" && !local(workspaceDir)) return { ok: false, reason: "session_mismatch" };
    const existing = entries.get(sessionId);
    const delays = Array.isArray(_retryDelaysMs) ? _retryDelaysMs.slice(0, 3) : DEFAULT_RETRY_DELAYS_MS;
    const maxAttempts = 1 + delays.length;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const located = await locateTranscript(root, sessionId, existing?.product || "");
      if (located.status === "missing") {
        if (through == null) return null;
        if (attempt < delays.length) {
          await delay(Math.max(0, Number(delays[attempt]) || 0));
          continue;
        }
        return stale();
      }
      // Security violations (symlink, hard-link nlink !== 1, path mismatch) fail immediately without retry.
      if (located.status === "unsafe") return stale();

      let fd;
      let retryable = false;
      try {
        fd = await open(located.path, "r");
        const stat = await fd.stat();
        const openReal = await realpath(located.path);
        if (!safeRegularFile(stat) || !same(located.path, openReal)) return stale();
        if (!fileMatch(located.stat, stat)) {
          // File was atomically replaced between locate and open; retry cleanly.
          retryable = true;
        } else {
          const result = await readPage(
            fd,
            stat.size,
            sessionId,
            workspaceDir,
            through,
            true,
            registerAtt,
            located.path,
            stat,
            indexCaches,
            assistantMedia,
          );
          // Release file handle promptly before post-read verification so Windows
          // writers never encounter handle contention during atomic rename/truncate.
          await fd.close().catch(() => {});
          fd = null;
          if (typeof _onBeforeAfterStat === "function") {
            await _onBeforeAfterStat({ attempt, path: located.path, stat });
          }
          const after = await lstat(located.path);
          const afterReal = await realpath(located.path);
          if (!safeRegularFile(after) || !same(located.path, afterReal)) {
            compactLineCache.delete(located.path);
            fullIndexCache.delete(join(dirname(located.path), "transcript_full.jsonl"));
            return stale();
          }
          // Normal append growth or mtime flush on the same physical file (`after.ino === stat.ino && after.size >= stat.size`)
          // is a valid snapshot of `[0, stat.size)`. Only truncation or inode/replacement triggers a short backoff retry.
          if (!fileMatch(stat, after) || after.size < stat.size) {
            compactLineCache.delete(located.path);
            retryable = true;
          } else if (!result.ok) {
            if (result.reason === "stale_source") retryable = true;
            else return result;
          } else {
            const sourceRef = createHash("sha256").update(JSON.stringify([
              located.product,
              sessionId,
              stat.dev,
              stat.ino,
              stat.birthtimeMs,
            ])).digest("hex").slice(0, 28);
            return { ...result, sourceRef };
          }
        }
      } catch (e) {
        if (e?.code === "ENOENT") {
          if (through == null && attempt === 0) return null;
          retryable = true;
        } else if (e?.code === "EBUSY" || e?.code === "EPERM" || e?.code === "EACCES") {
          retryable = true;
        } else {
          return stale();
        }
      } finally {
        if (fd) await fd.close().catch(() => {});
      }

      if (retryable && attempt < delays.length) {
        await delay(Math.max(0, Number(delays[attempt]) || 0));
        continue;
      }
      return stale();
    }
    return stale();
  }

  return Object.freeze({ remember, observe, describe, read, merge, sessionMedia: mediaRegistry });
}
