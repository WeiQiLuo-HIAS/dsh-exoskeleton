import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { querySingleInstanceGate } from "../single-instance-gate.mjs";

export function recordFor({ home, host, requestId }) {
  if (host !== "codex") throw new Error("目前支持的宿主是 codex。");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(requestId || "")) {
    throw new Error("请用 --request-id 指定本次唯一编号，建议直接用原投递号。");
  }
  const root = resolve(home, "host-restarts", host);
  const dir = join(root, "run-" + requestId);
  const file = join(dir, "job.json");
  const approval = join(dir, "handoff");
  function read() {
    if (!existsSync(file)) {
      if (existsSync(dir)) throw new Error("原号已占用但记录尚未就绪，请按原号回查，勿另起一次。");
      return null;
    }
    const job = JSON.parse(readFileSync(file, "utf8"));
    if (job.host !== host || job.requestId !== requestId) throw new Error("交接记录与所查编号不符。");
    return job;
  }
  function update(job, patch) {
    const tmp = join(dir, randomUUID() + ".tmp");
    const next = { ...job, ...patch, updatedAt: Date.now() };
    writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600, flag: "wx", flush: true });
    renameSync(tmp, file);
    Object.assign(job, next);
    return job;
  }
  function create(data) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    try { mkdirSync(dir, { mode: 0o700 }); }
    catch (err) {
      if (err.code === "EEXIST") throw new Error("此编号已有交接，请按原号查询，不会再启动。");
      throw err;
    }
    return update({}, { ...data, host, requestId, createdAt: Date.now(), phase: "preparing" });
  }
  function approve(pid) {
    writeFileSync(approval, String(pid), { mode: 0o600, flag: "wx", flush: true });
  }
  function approved(pid) {
    return existsSync(approval) && readFileSync(approval, "utf8") === String(pid);
  }
  return { root, read, update, create, approve, approved };
}

export async function readStatus(options) {
  const record = recordFor(options);
  const job = record.read();
  if (!job) throw new Error("没有找到这个编号的本机交接记录。");
  if (job.finishedAt || (!job.workerPid && Date.now() - job.createdAt <= 30000)) return job;
  const owner = await querySingleInstanceGate(record.root);
  if (owner?.pid === job.workerPid && owner?.requestId === job.requestId) return job;
  // A completed worker may have released its gate while we read the status.
  const latest = record.read();
  if (latest?.finishedAt) return latest;
  return { ...latest, ok: false, phase: "incomplete", lastPhase: latest?.phase,
    reason: "未确认接手进程仍在线，请检查桌面与原会话。保留原号记录，未自动重试。" };
}

// Only a short-lived handshake between the CLI and the independent helper.
export async function untilReady(fn, timeout = 15000) {
  const end = Date.now() + timeout;
  do {
    const value = fn();
    if (value) return value;
    await pause(100);
  } while (Date.now() < end);
  throw new Error("交接未确认，请先按原号查询，不要重复发起。");
}
