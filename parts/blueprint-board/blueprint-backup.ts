// Rotating, byte-preserving backups for the blueprint and preview manifest.
// The active writer is responsible for serializing updates within a workspace.
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { validateNode } from "./blueprint-helpers.ts";

export const DEFAULT_MAX_BACKUPS = 8;
export const DEFAULT_NODE_DROP_RATIO_THRESHOLD = 0.5;
export const BACKUP_SUBDIR_NAME = ".backup";
export const WORKBENCH_DIR_NAME = ".workbench";

export type BlueprintRegressionCode =
  | "BLUEPRINT_VERSION_REGRESSION"
  | "BLUEPRINT_NODE_DROP_REGRESSION"
  | "PREVIEW_VERSION_DROP_REGRESSION";

export interface BackupMeta {
  version?: number;
  nodeCount?: number;
  previewVersionCount?: number;
  versionCount?: number;
  updatedAt?: string;
  label?: string;
  allowRegression?: boolean;
  reason?: string;
}

export interface BackupRecord {
  backupPath: string;
  fileName: string;
  sourceFileName: string;
  version: number | null;
  createdAt: string;
  sizeBytes: number;
}

export interface RegressionCheckResult {
  ok: true;
  bypassed?: boolean;
  warning?: string;
  versionDelta?: number;
  nodeDropRatio?: number;
  previewDropRatio?: number;
}

export interface RestoreIsolatedResult {
  restoredPath: string;
  sourceBackup: string;
  bytes: number;
}

export interface RotatingBackupGuardOptions {
  /** Override backup directory; defaults to `<workspace>/.workbench/.backup`. */
  backupDir?: string;
  /** Maximum retained backups per tracked file (default: 8). */
  maxBackups?: number;
  /** Maximum permitted node-count drop ratio in `(0, 1]` before blocking (default: 0.5 -> >50% drop blocks). */
  nodeDropRatioThreshold?: number;
  /** Retry count for Windows rename/file-lock contention. */
  retryAttempts?: number;
  /** Base delay (ms) between Windows rename retries. */
  retryDelayMs?: number;
  onAudit?: (event: BackupAuditEvent) => void;
  previewDropRatioThreshold?: number;
}

export interface RotatingBackupGuard {
  readonly maxBackups: number;
  readonly nodeDropRatioThreshold: number;
  checkMonotonicRegression(
    currentMeta: BackupMeta | null | undefined,
    incomingMeta: BackupMeta | null | undefined,
  ): RegressionCheckResult;
  backupBeforeWrite(filePath: string, incomingMeta?: BackupMeta): BackupRecord | null;
  writeJsonGuarded(filePath: string, value: unknown, options?: Pick<BackupMeta,"allowRegression"|"reason">): BackupRecord | null;
  listBackups(filePath: string): BackupRecord[];
  restoreBackupToIsolated(backupFile: string, targetPath: string): RestoreIsolatedResult;
}

export class BlueprintRegressionError extends Error {
  readonly code: BlueprintRegressionCode;
  readonly currentMeta: BackupMeta;
  readonly incomingMeta: BackupMeta;

  constructor(
    code: BlueprintRegressionCode,
    message: string,
    currentMeta: BackupMeta,
    incomingMeta: BackupMeta,
  ) {
    super(message);
    this.name = "BlueprintRegressionError";
    this.code = code;
    this.currentMeta = currentMeta;
    this.incomingMeta = incomingMeta;
  }
}

export type BackupAuditEvent = {
  kind: "override" | "prune_deferred";
  at: string;
  codes?: BlueprintRegressionCode[];
  reason?: string;
  fileName?: string;
  previous?: BackupMeta;
  incoming?: BackupMeta;
};

export function resolveBackupDir(filePath: string, explicitBackupDir?: string): string {
  if (explicitBackupDir?.trim()) return resolve(explicitBackupDir.trim());
  const dir = dirname(resolve(filePath));
  for (let next = dir; next !== dirname(next); next = dirname(next)) {
    if (basename(next).toLowerCase() === WORKBENCH_DIR_NAME) return join(next, BACKUP_SUBDIR_NAME);
  }
  return join(dir, WORKBENCH_DIR_NAME, BACKUP_SUBDIR_NAME);
}

function validateMeta(meta: BackupMeta) {
  for (const n of [meta.version, meta.nodeCount, meta.versionCount, meta.previewVersionCount]) {
    if (n !== undefined && (!Number.isSafeInteger(n) || n < 0)) throw Error("蓝图或预览清单的版本或数量无效");
  }
}

function inspect(raw: unknown): BackupMeta {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error("备份必须是有效的 JSON 对象");
  const rec = raw as Record<string,unknown>;
  const ids = new Set<string>();
  if (Array.isArray(rec.nodes) && rec.versions === undefined) {
    if (typeof rec.version !== "number") throw Error("缺少蓝图版本号");
    const meta = { version: rec.version, nodeCount: rec.nodes.length };
    validateMeta(meta);
    for (const [index,entry] of rec.nodes.entries()) {
      let id: string;
      try { id = validateNode(entry).id; }
      catch (error) {
        const reason = error instanceof Error ? error.message : "无效蓝图节点";
        throw Error("第 " + (index+1) + " 个节点未通过校验。" + reason +
          "。最小示例 " + JSON.stringify({id:"route", title:"路线", summary:"比较两个方案"}));
      }
      if (ids.has(id)) {
        const displayId = JSON.stringify(id.length > 80 ? id.slice(0, 79) + "…" : id);
        throw Error("蓝图含重复节点，第 " + (index+1) + " 个节点再次使用了编号 " + displayId +
          "。本次未写入。请先核对两节，区分编号并确认各处引用指向正确的章节。不会自动重命名或删除。");
      }
      ids.add(id);
    }
    return meta;
  }
  if (!Array.isArray(rec.versions) || rec.nodes !== undefined) throw Error("未找到有效蓝图或预览清单");
  for (const v of rec.versions) {
    if (typeof v?.versionId !== "string" || !v.versionId.trim() || ids.has(v.versionId.trim()) ||
        typeof v.filePath !== "string" || !v.filePath.trim()) throw Error("预览版本号、路径缺失或重复");
    ids.add(v.versionId.trim());
  }
  for (const value of [rec.currentVersionId,rec.approvedVersionId]) {
    if (value != null && (typeof value !== "string" || !ids.has(value))) throw Error("预览指向的版本不存在");
  }
  return {previewVersionCount: rec.versions.length};
}

function parse(bytes: Buffer, source: "stored" | "incoming"): BackupMeta {
  let doc;
  try { doc = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)); }
  catch { throw Error("备份或原文件的 JSON 已损坏，未写入"); }
  // Match BlueprintStore.load for legacy files only. The original bytes stay untouched.
  if (source === "stored") {
    if (Array.isArray(doc)) doc = { nodes: doc };
    if (Array.isArray(doc?.nodes) && !Object.hasOwn(doc, "version")) doc.version = 1;
  }
  return inspect(doc);
}

function assertKind(path: string, meta: BackupMeta) {
  const name = basename(path).toLowerCase();
  if ((name === "blueprint.json" && meta.nodeCount == null) ||
      (name === "versions.json" && meta.previewVersionCount == null)) throw Error("文件类型与目标不匹配");
}

// Resolve junctions on the deepest existing ancestor before creating anything.
function isolatedTarget(path: string) {
  const target = resolve(path);
  let base = dirname(target);
  while (!fs.existsSync(base) && dirname(base) !== base) base = dirname(base);
  const real = fs.realpathSync.native(base);
  const internal = (part: string) => [WORKBENCH_DIR_NAME, BACKUP_SUBDIR_NAME].includes(part.replace(/[. ]+$/,"").toLowerCase());
  if ([...target.split(sep), ...real.split(sep)].some(internal) || fs.existsSync(target))
    throw Error("请指定工作台和备份目录以外的全新隔离文件，原文件不会被覆盖");
  return target;
}

const bounded = (n: unknown, fallback: number, max: number) =>
  typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max ? n : fallback;
const ratio = (n: number | undefined, fallback: number) => n && n > 0 && n <= 1 ? n : fallback;
const stampOf = (name: string) => name.match(/\.v\d+\.(\d{8}T\d{9}Z)\.(\d+)/);
let seq = 0;

export function createRotatingBackupGuard(opts: RotatingBackupGuardOptions = {}): RotatingBackupGuard {
  const maxBackups = bounded(opts.maxBackups, DEFAULT_MAX_BACKUPS, 10000) || DEFAULT_MAX_BACKUPS;
  const nodeDropRatioThreshold = ratio(opts.nodeDropRatioThreshold,DEFAULT_NODE_DROP_RATIO_THRESHOLD);
  const previewLimit = ratio(opts.previewDropRatioThreshold,nodeDropRatioThreshold);
  const retries = bounded(opts.retryAttempts,5,10), delay = bounded(opts.retryDelayMs,10,500);
  const audit = (data: Omit<BackupAuditEvent,"at">) => {
    const event = { ...data, at:new Date().toISOString() };
    if (opts.onAudit) opts.onAudit(event);
    else console.warn("[blueprint-backup]",JSON.stringify(event));
  };

  function atomic(target: string, bytes: Buffer, isolated = false) {
    const dir = dirname(target);
    fs.mkdirSync(dir,{recursive:true});
    const temp = join(dir,"." + basename(target) + "." + randomUUID() + ".tmp");
    const fd = fs.openSync(temp,"wx",0o600);
    try {
      try { fs.writeFileSync(fd,bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      for (let attempt = 0; ; attempt++) {
        try {
          // A hard link publishes a whole file with exclusive-create semantics for restore.
          if (isolated) fs.linkSync(temp, isolatedTarget(target));
          else fs.renameSync(temp,target);
          return;
        } catch (e) {
          if (attempt >= retries || !["EPERM","EBUSY","EACCES"].includes((e as NodeJS.ErrnoException).code || "")) throw e;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,Math.min(delay * 2 ** attempt,500));
        }
      }
    } finally {
      try { fs.unlinkSync(temp); } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") audit({kind:"prune_deferred",fileName:basename(temp)});
      }
    }
  }

  function checkMonotonicRegression(currentMeta?: BackupMeta | null, incomingMeta?: BackupMeta | null): RegressionCheckResult {
    const a = currentMeta ?? {}, b = incomingMeta ?? {};
    validateMeta(a);
    validateMeta(b);
    const drops: BlueprintRegressionCode[] = [];
    const out: RegressionCheckResult = {ok:true};
    if (a.version != null && b.version != null) {
      out.versionDelta = b.version - a.version;
      if (out.versionDelta < 0) drops.push("BLUEPRINT_VERSION_REGRESSION");
    }
    const before = a.previewVersionCount ?? a.versionCount, after = b.previewVersionCount ?? b.versionCount;
    if (before != null && before > 0 && after != null) {
      out.previewDropRatio = (before-after)/before;
      if (out.previewDropRatio > previewLimit) drops.push("PREVIEW_VERSION_DROP_REGRESSION");
    }
    if (a.nodeCount && b.nodeCount != null) {
      out.nodeDropRatio = (a.nodeCount-b.nodeCount)/a.nodeCount;
      if (out.nodeDropRatio > nodeDropRatioThreshold) drops.push("BLUEPRINT_NODE_DROP_REGRESSION");
    }
    if (!drops.length) return out;
    if (b.allowRegression === true) {
      audit({kind:"override",previous:a,incoming:b,codes:drops,reason:b.reason || "显式允许本次回退"});
      return {...out,bypassed:true,warning:b.reason || "已明确允许本次回退"};
    }
    const why = drops[0] === "BLUEPRINT_VERSION_REGRESSION" ? "蓝图版本倒退 v"+a.version+" → v"+b.version :
      drops[0] === "PREVIEW_VERSION_DROP_REGRESSION" ? "预览数量骤降 "+before+" → "+after :
      "蓝图节点骤降 "+a.nodeCount+" → "+b.nodeCount;
    throw new BlueprintRegressionError(drops[0],why+"，已阻止写入",a,b);
  }

  function listBackups(filePath: string): BackupRecord[] {
    if (!filePath?.trim()) throw Error("缺少目标文件路径");
    const dir = resolveBackupDir(filePath,opts.backupDir);
    if (!fs.existsSync(dir)) return [];
    const sourceFileName = basename(filePath), ext = extname(filePath), stem = basename(filePath,ext);
    const list: BackupRecord[] = [];
    for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      const fileName = entry.name, suffix = fileName.slice(stem.length);
      if (!entry.isFile() || !fileName.startsWith(stem) || !suffix.endsWith(".bak"+(ext || ".json")) ||
          !/^\.v\d+\.\d{8}T\d{9}Z\.\d+(?:\.[a-f0-9-]{36})?\.bak\.[^.]+$/.test(suffix)) continue;
      const backupPath = join(dir,fileName);
      try {
        const st = fs.statSync(backupPath);
        list.push({backupPath,fileName,sourceFileName,version:Number(suffix.split(".")[1].slice(1)),
          createdAt:st.mtime.toISOString(),sizeBytes:st.size});
      } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
    }
    return list.sort((a,b) => {
      const u=stampOf(a.fileName)!, v=stampOf(b.fileName)!;
      return v[1].localeCompare(u[1]) || Date.parse(b.createdAt)-Date.parse(a.createdAt) || Number(v[2])-Number(u[2]);
    });
  }

  function backupBeforeWrite(filePath: string, incomingMeta?: BackupMeta): BackupRecord | null {
    if (!filePath?.trim()) throw Error("缺少备份源文件路径");
    const target=resolve(filePath);
    if (!fs.existsSync(target)) return null;
    if (!fs.lstatSync(target).isFile()) throw Error("备份只允许普通文件");
    const bytes=fs.readFileSync(target), current=parse(bytes,"stored");
    assertKind(target,current);
    const next = current.previewVersionCount != null && incomingMeta?.nodeCount != null &&
      incomingMeta.previewVersionCount == null && incomingMeta.versionCount == null
      ? {...incomingMeta,previewVersionCount:incomingMeta.nodeCount} : incomingMeta;
    if (next) checkMonotonicRegression(current,next);
    const dir = resolveBackupDir(target,opts.backupDir);
    const now=new Date(), stamp=now.toISOString().replace(/[-:.]/g,"");
    const ext=extname(target), stem=basename(target,ext);
    const version=current.version ?? current.previewVersionCount ?? null;
    const fileName=[stem,"v"+(version ?? 0),stamp,String(++seq).padStart(6,"0"),randomUUID(),"bak"].join(".")+(ext||".json");
    const backupPath=join(dir,fileName);
    atomic(backupPath,bytes);
    // Never prune the snapshot just created, even after a wall-clock rollback.
    for (const old of listBackups(target).filter(x => x.fileName !== fileName).slice(maxBackups-1)) {
      try { fs.unlinkSync(old.backupPath); }
      catch { audit({kind:"prune_deferred",fileName:old.fileName}); }
    }
    return {backupPath,fileName,sourceFileName:basename(target),version,createdAt:now.toISOString(),sizeBytes:bytes.length};
  }

  function writeJsonGuarded(filePath:string, value:unknown, options:Pick<BackupMeta,"allowRegression"|"reason"> = {}) {
    if (!filePath?.trim()) throw Error("缺少写入路径");
    const target=resolve(filePath), bytes=Buffer.from(JSON.stringify(value,null,2)+"\n");
    const incoming=parse(bytes,"incoming");
    assertKind(target,incoming);
    const prior=backupBeforeWrite(target,{...incoming,allowRegression:options.allowRegression,reason:options.reason});
    atomic(target,bytes);
    return prior;
  }

  function restoreBackupToIsolated(backupFile: string, targetPath: string): RestoreIsolatedResult {
    if (!backupFile?.trim() || !targetPath?.trim()) throw Error("缺少备份或隔离文件的路径");
    const sourceBackup=resolve(backupFile), restoredPath=isolatedTarget(targetPath);
    if (!fs.lstatSync(sourceBackup).isFile()) throw Error("只能恢复普通备份文件");
    const bytes=fs.readFileSync(sourceBackup);
    const meta=parse(bytes,"stored");
    if (basename(sourceBackup).startsWith("blueprint.v")) assertKind("blueprint.json",meta);
    if (basename(sourceBackup).startsWith("versions.v")) assertKind("versions.json",meta);
    atomic(restoredPath,bytes,true);
    return {restoredPath,sourceBackup,bytes:bytes.length};
  }

  return {maxBackups,nodeDropRatioThreshold,checkMonotonicRegression,backupBeforeWrite,listBackups,writeJsonGuarded,restoreBackupToIsolated};
}
