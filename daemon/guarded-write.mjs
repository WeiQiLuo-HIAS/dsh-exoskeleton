// Checked atomic save for an existing project UTF-8 document.
// Supports optional expectedVersion/expectedSha256 conflict detection and same-dir atomic rename.
import { createHash, randomUUID } from "node:crypto";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";

const limit = 1024 * 1024;
const MAX_RECENT_REQUESTS = 256;
const hash = value => createHash("sha256").update(value).digest("hex");
const canonical = file => process.platform === "win32" ? resolve(file).toLowerCase() : resolve(file);
const same = (a, b) => canonical(a) === canonical(b);

function bad(reason, error, status = 409, info = {}) {
  const details = { written: false, overwriteBlocked: true, reason, ...info };
  const facts = ["written", "reason", "currentVersionId", "currentSha256", "humanModified", "requestId"]
    .filter(key => details[key] !== undefined).map(key => key + "=" + details[key]);
  return { ok: false, ...details, error: error + "\n" + facts.join(" · "), status };
}

const conflict = state => bad("artifact_version_changed", "保存前原件或登记版本已变化。请先回读现稿并比对，合并后再保存。", 409, {
  currentVersionId: state?.currentVersionId,
  currentSha256: state?.currentSha256,
  humanModified: !!state?.humanModified || state?.lastAuthor === "human_hand_edit",
});

function assert(ok) {
  if (!ok) throw new Error("unavailable");
}

function targetPath(ws, relative) {
  assert(typeof ws === "string" && isAbsolute(ws) && ws === ws.trim() && same(ws, realpathSync(ws)));
  assert(typeof relative === "string" && relative === relative.trim() && relative.length <= 400 &&
    !isAbsolute(relative) && !/[:\x00-\x1f]/.test(relative));
  const parts = relative.split(/[\\/]/);
  let dir = resolve(ws);
  for (const [index, name] of parts.entries()) {
    assert(name && !name.startsWith(".") && !/[. ]$/.test(name) &&
      !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name));
    dir = join(dir, name);
    if (index < parts.length - 1) assert(lstatSync(dir).isDirectory() && same(dir, realpathSync(dir)));
  }
  return dir;
}

function inspect(file) {
  const s = lstatSync(file);
  assert(s.isFile() && !s.isSymbolicLink() && s.size <= limit && same(file, realpathSync(file)));
  const b = readFileSync(file);
  assert(b.length <= limit && !b.includes(0) && Buffer.from(b.toString("utf8")).equals(b));
  return { sha: hash(b), mode: s.mode & 0o777, size: b.length };
}

export function createGuardedWriter({ allowed, track, check, baseline, emit = () => {} }) {
  const recent = new Map();
  const remember = (key, entry) => {
    recent.delete(key);
    recent.set(key, entry);
    if (recent.size > MAX_RECENT_REQUESTS) {
      recent.delete(recent.keys().next().value);
    }
  };

  return function write(body, author = "agent") {
    const {
      workspaceDir: ws,
      filePath,
      requestId: rawRequestId,
      content,
      expectedVersion: rawExpectedVersion,
      expectedSha256: rawExpectedSha256,
    } = body || {};

    const hasRequestId = rawRequestId !== undefined && rawRequestId !== null && rawRequestId !== "";
    if (hasRequestId && (typeof rawRequestId !== "string" || !/^[\w.:-]{1,100}$/.test(rawRequestId))) {
      return bad("invalid_artifact_write", "requestId 格式无效，需为 1-100 个安全字符。", 400);
    }
    const requestId = hasRequestId ? rawRequestId : randomUUID();

    const hasExpectedVersion = rawExpectedVersion !== undefined && rawExpectedVersion !== null && rawExpectedVersion !== "";
    if (hasExpectedVersion && (typeof rawExpectedVersion !== "string" || !/^v[1-9]\d*$/.test(rawExpectedVersion))) {
      return bad("invalid_artifact_write", "expectedVersion 格式无效（应为 v1、v2 等）。", 400);
    }
    const expectedVersion = hasExpectedVersion ? rawExpectedVersion : undefined;

    const hasExpectedSha = rawExpectedSha256 !== undefined && rawExpectedSha256 !== null && rawExpectedSha256 !== "";
    if (hasExpectedSha && (typeof rawExpectedSha256 !== "string" || !/^[a-f0-9]{64}$/.test(rawExpectedSha256))) {
      return bad("invalid_artifact_write", "expectedSha256 格式无效（应为 64 位小写十六进制）。", 400);
    }
    const expected = hasExpectedSha ? rawExpectedSha256 : undefined;

    if (typeof content !== "string" || content.includes("\0") || Buffer.byteLength(content) > limit ||
        Buffer.from(content).toString("utf8") !== content) {
      return bad("invalid_artifact_write", "请提供不超过 1 MiB 的有效 UTF-8 正文。", 400);
    }

    const permitted = () => typeof ws === "string" && isAbsolute(ws) && ws.length <= 400 && allowed?.(ws) === true;
    if (!permitted()) return bad("artifact_blocked", "当前项目未明确打开、未获准保存或已暂停操作。", 403);

    let file;
    try {
      file = targetPath(ws, filePath);
    } catch {
      return bad("artifact_path", "请使用已打开项目内的普通相对文件名，不能使用链接、隐藏目录或上级目录。", 403);
    }

    const incoming = hash(content);
    const fingerprint = hash(JSON.stringify([canonical(ws), canonical(file), incoming]));

    const buildReceipt = (savedVersionId, originalSha, replay = false) => {
      let current;
      try {
        current = inspect(file);
      } catch (e) {
        if (!replay) throw e;
        return {
          ok: true,
          written: true,
          requestId,
          replay,
          current: false,
          changed: incoming !== originalSha,
          relPath: filePath,
          savedVersionId,
          savedSha256: incoming,
          reason: "current_file_unavailable",
          message: "原请求曾成功保存。当前文件已移走或无法核对，本次未重建或覆盖。请先回读现稿。",
        };
      }
      const tracked = baseline(file);
      const currentVersionId = tracked && same(tracked.workspaceDir, ws) && tracked.currentSha256 === current.sha
        ? tracked.currentVersionId
        : undefined;
      const stillCurrent = current.sha === incoming && currentVersionId === savedVersionId;
      return {
        ok: true,
        written: true,
        requestId,
        replay,
        current: stillCurrent,
        changed: incoming !== originalSha,
        relPath: filePath,
        savedVersionId,
        savedSha256: incoming,
        currentVersionId,
        currentSha256: current.sha,
        message: stillCurrent
          ? (replay ? "同一请求已保存，本次没有重复写入。" : "已保存并回读核对。")
          : "原请求曾成功保存，当前文件有更新。本次未覆盖，请先回读现稿。",
      };
    };

    if (hasRequestId && recent.has(requestId)) {
      const prior = recent.get(requestId);
      if (prior.fingerprint !== fingerprint) {
        return bad("artifact_request_conflict", "该请求编号已用于另一份保存。请核对文件和正文，不能用它覆盖其他内容。");
      }
      return buildReceipt(prior.versionId, prior.originalSha, true);
    }

    let tmpPath = "";
    try {
      const original = inspect(file);
      const prev = baseline(file);
      const hasBaseline = Boolean(prev && same(prev.workspaceDir, ws));

      if (!hasBaseline && !expected) {
        return bad("artifact_untracked", "当前项目没有这份文件的基线，请回读后先用 artifact_track 登记或传入 expectedSha256。");
      }
      if ((expected && original.sha !== expected) ||
          (expected && hasBaseline && prev.currentSha256 !== expected) ||
          (expectedVersion && (!hasBaseline || prev.currentVersionId !== expectedVersion))) {
        const state = check({ workspaceDir: ws, filePath, expectedVersion, expectedSha256: expected });
        return conflict(state);
      }

      if (incoming !== original.sha) {
        tmpPath = join(dirname(file), `.exo-tmp-${randomUUID().slice(0, 12)}`);
        writeFileSync(tmpPath, content, { encoding: "utf8", mode: original.mode, flag: "wx", flush: true });
        if (!permitted()) {
          try { unlinkSync(tmpPath); } catch {}
          return bad("artifact_blocked", "保存前项目权限状态已变化，未写入。", 403);
        }
        renameSync(tmpPath, file);
        tmpPath = "";
      }

      const next = track({ workspaceDir: ws, filePath, actor: author });
      assert(next?.ok && next.artifact.currentSha256 === incoming);
      const versionId = next.artifact.currentVersionId;
      if (hasRequestId) {
        remember(requestId, { fingerprint, versionId, originalSha: original.sha });
      }
      const result = buildReceipt(versionId, original.sha, false);
      try {
        emit("artifact.saved", { workspaceDir: resolve(ws), relPath: filePath, versionId, requestId });
      } catch {}
      return result;
    } catch {
      if (tmpPath && existsSync(tmpPath)) {
        try { unlinkSync(tmpPath); } catch {}
      }
      return bad("artifact_unavailable", "未保存。请确认原件是存在的普通 UTF-8 文件且未被独占。");
    }
  };
}
