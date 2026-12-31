// Checked atomic save for an existing project UTF-8 document.
// Pin the caller's basis and verify it again immediately before same-dir atomic rename.
import { createHash, randomUUID } from "node:crypto";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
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
const fileId = stat => String(stat.dev) + "-" + stat.ino;
const revision = stat => [fileId(stat), stat.mode, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");

function bad(reason, error, status = 409, info = {}) {
  const details = { written: false, overwriteBlocked: true, reason, ...info };
  const facts = ["written", "reason", "currentVersionId", "currentSha256", "humanModified", "requestId"]
    .filter(key => details[key] !== undefined).map(key => key + "=" + details[key]);
  return { ok: false, ...details, error: error + "\n" + facts.join(" · "), status };
}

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

function ordinaryFile(file) {
  const s = lstatSync(file, { bigint: true });
  assert(s.isFile() && s.nlink === 1n && s.size <= BigInt(limit));
  return s;
}

function inspect(file) {
  const s = ordinaryFile(file);
  assert(same(file, realpathSync(file)));
  const b = readFileSync(file);
  assert(b.length <= limit && !b.includes(0) && Buffer.from(b.toString("utf8")).equals(b));
  return { sha: hash(b), mode: Number(s.mode & 0o777n), id: fileId(s), revision: revision(s) };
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

  return function write(body, source = "agent") {
    const {
      workspaceDir: ws,
      filePath,
      requestId: rawRequestId,
      content,
      expectedVersion: rawExpectedVersion,
      expectedSha256: rawExpectedSha256,
    } = body || {};

    const hasRequestId = rawRequestId !== undefined;
    if (hasRequestId && (typeof rawRequestId !== "string" || !/^[\w.:-]{1,100}$/.test(rawRequestId))) {
      return bad("invalid_artifact_write", "requestId 格式无效，需为 1-100 个安全字符。", 400);
    }
    const requestId = hasRequestId ? rawRequestId : randomUUID();
    const reject = (reason, error, status, info) => bad(reason, error, status, { requestId, ...info });

    const hasExpectedVersion = rawExpectedVersion !== undefined;
    if (hasExpectedVersion && (typeof rawExpectedVersion !== "string" || !/^v[1-9]\d*$/.test(rawExpectedVersion))) {
      return reject("invalid_artifact_write", "expectedVersion 格式无效（应为 v1、v2 等）。", 400);
    }
    const expectedVersion = hasExpectedVersion ? rawExpectedVersion : undefined;

    const hasExpectedSha = rawExpectedSha256 !== undefined;
    if (hasExpectedSha && (typeof rawExpectedSha256 !== "string" || !/^[a-f0-9]{64}$/.test(rawExpectedSha256))) {
      return reject("invalid_artifact_write", "expectedSha256 格式无效（应为 64 位小写十六进制）。", 400);
    }
    const expected = hasExpectedSha ? rawExpectedSha256 : undefined;

    if (typeof content !== "string" || content.includes("\0") || Buffer.byteLength(content) > limit ||
        Buffer.from(content).toString("utf8") !== content) {
      return reject("invalid_artifact_write", "请提供不超过 1 MiB 的有效 UTF-8 正文。", 400);
    }

    const permitted = () => typeof ws === "string" && isAbsolute(ws) && ws.length <= 400 && allowed?.(ws) === true;
    if (!permitted()) return reject("artifact_blocked", "当前项目未明确打开、未获准保存或已暂停操作。", 403);

    let file;
    try {
      file = targetPath(ws, filePath);
    } catch {
      return reject("artifact_path", "请使用已打开项目内的普通相对文件名，不能使用链接、隐藏目录或上级目录。", 403);
    }

    // Only the trusted adapter supplies a session. HTTP fields in body cannot
    // change who owns a receipt or move a request into a fresh namespace.
    const author = typeof source === "string" ? source : source?.actor;
    const session = typeof source === "string" ? undefined : source?.sessionId;
    if (typeof author !== "string" || !author.trim() ||
        (typeof source !== "string" && (typeof session !== "string" || !session.trim()))) {
      return reject("artifact_blocked", "无法确认保存请求所属的会话。", 403);
    }
    const key = hash(JSON.stringify([canonical(ws), session ? [author, session] : null, requestId]));
    const incoming = hash(content);
    const fingerprint = hash(JSON.stringify([canonical(file), author, expectedVersion, expected, incoming]));
    const registered = () => {
      const entry = baseline(file);
      return entry && same(entry.workspaceDir, ws) ? entry : undefined;
    };
    const stopped = (replay = false) => {
      // check itself may advance the registration. A retry must never mistake
      // that new registration for approval to overwrite the file.
      if (!replay) remember(key, { fingerprint, conflict: true });
      const state = check({ workspaceDir: ws, filePath, expectedVersion, expectedSha256: expected });
      const last = registered()?.history?.at(-1);
      const handEdit = last?.author === "human_hand_edit" && last.versionId === state?.currentVersionId &&
        last.sha256 === state?.currentSha256;
      return reject("artifact_version_changed", "保存前原件或登记版本已变化。请先回读现稿并比对，合并后用新请求号保存。", 409, {
        replay,
        currentVersionId: state?.currentVersionId,
        currentSha256: state?.currentSha256,
        humanModified: !!state?.humanModified || state?.lastAuthor === "human_hand_edit" || handEdit,
      });
    };
    const uncertain = replay => {
      // Read the current file for evidence, without adopting it as our save.
      let currentSha256, currentVersionId;
      try {
        currentSha256 = inspect(file).sha;
        const entry = registered();
        if (entry?.currentSha256 === currentSha256) currentVersionId = entry.currentVersionId;
      } catch {}
      return reject("artifact_save_uncertain", "已替换文件，未能核对全部保存记录。请保留请求号回读现稿，勿换号覆盖。",
        409, { written: null, replay, currentSha256, currentVersionId });
    };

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
      const tracked = registered();
      const currentVersionId = tracked && tracked.currentSha256 === current.sha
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

    const prior = recent.get(key);
    if (prior) {
      if (prior.fingerprint !== fingerprint) {
        return reject("artifact_request_conflict", "该请求编号已用于另一份保存。请核对原调用方、文件、版本依据和正文。");
      }
      if (prior.uncertain) return uncertain(true);
      if (!prior.conflict) return buildReceipt(prior.versionId, prior.originalSha, true);
    }

    let tmpPath, tmpId, installed = false;
    try {
      const original = inspect(file);
      if (prior?.conflict) return stopped(true);
      const prev = registered();
      if (!prev && !expected) {
        return reject("artifact_untracked", "当前项目没有这份文件的基线，请回读后先用 artifact_track 登记或传入 expectedSha256。");
      }
      // check can mutate the same entry in place. track can relabel an external
      // change as an agent edit. Only the original registration permits shorthand.
      const version = prev?.currentVersionId, sha = prev?.currentSha256;
      const first = prev?.history?.[0];
      const initial = first && first.versionId === version && first.sha256 === sha;
      if ((prev && sha !== original.sha) || (expected && original.sha !== expected) ||
          (expectedVersion && version !== expectedVersion) ||
          (!expectedVersion && !expected && !initial)) {
        return stopped();
      }

      if (incoming !== original.sha) {
        tmpPath = join(dirname(file), `.exo-tmp-${randomUUID()}`);
        const fd = openSync(tmpPath, "wx", original.mode);
        try {
          tmpId = fileId(fstatSync(fd, { bigint: true }));
          writeFileSync(fd, content, { encoding: "utf8", flush: true });
        } finally {
          closeSync(fd);
        }
        if (!permitted()) return reject("artifact_blocked", "保存前项目权限状态已变化，未写入。", 403);
        assert(targetPath(ws, filePath) === file);
        const stage = inspect(tmpPath);
        assert(stage.id === tmpId && stage.sha === incoming);
        const live = inspect(file);
        const now = registered();
        if (live.sha !== original.sha || live.revision !== original.revision ||
            now?.currentVersionId !== version || now?.currentSha256 !== sha) return stopped();
        // An editor can finish saving while we validate UTF-8 and hash the bytes.
        // Narrow that interval without claiming a lock on independent editors.
        assert(revision(ordinaryFile(tmpPath)) === stage.revision);
        if (revision(ordinaryFile(file)) !== live.revision) return stopped();
        renameSync(tmpPath, file);
        installed = true;
      }

      const next = track({ workspaceDir: ws, filePath, actor: author });
      assert(next?.ok && next.artifact.currentSha256 === incoming);
      const versionId = next.artifact.currentVersionId;
      remember(key, { fingerprint, versionId, originalSha: original.sha });
      const result = buildReceipt(versionId, original.sha, false);
      try {
        emit("artifact.saved", { workspaceDir: resolve(ws), relPath: filePath, versionId, requestId });
      } catch {}
      return result;
    } catch {
      if (installed) {
        remember(key, { fingerprint, uncertain: true });
        return uncertain(false);
      }
      return reject("artifact_unavailable", "未保存。请确认原件是存在的普通 UTF-8 文件，无共用别名且未被独占。");
    } finally {
      if (tmpId && !installed) {
        try {
          if (targetPath(ws, filePath) === file && fileId(lstatSync(tmpPath, { bigint: true })) === tmpId) unlinkSync(tmpPath);
        } catch {}
      }
    }
  };
}
