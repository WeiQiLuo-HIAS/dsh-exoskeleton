/** Local HTTP bridge routes for three-track vault mounts and whole-doc preview. */
import { existsSync, statSync } from "node:fs";
import type { HttpRouteContext, WorkbenchChassis } from "../../core/contracts.ts";
import {
  detectOverviewFile,
  listVaultFiles,
  VAULT_KINDS,
  type SaveVaultMountInput,
  type VaultDocResult,
  type VaultKind,
  type VaultMount,
} from "./vault-registry.ts";

export interface VaultRouteController {
  listMounts: () => VaultMount[];
  saveMount: (input: SaveVaultMountInput) => Promise<VaultMount>;
  toggleMount: (id: string, enabled: boolean) => Promise<VaultMount | undefined>;
  removeMount: (id: string) => Promise<boolean>;
  readDoc: (mountId: string, relPath?: string, maxChars?: number) => VaultDocResult;
}

type HttpReqLike = { method?: string; body?: unknown; [Symbol.asyncIterator]?: () => AsyncIterator<unknown> };
type HttpResLike = { statusCode?: number; setHeader?: (k: string, v: string) => void; end?: (b?: string) => void };

const MAX_BODY_BYTES = 256 * 1024;

function sendJson(res: unknown, status: number, body: unknown): void {
  const httpRes = res as HttpResLike;
  httpRes.statusCode = status;
  httpRes.setHeader?.("content-type", "application/json; charset=utf-8");
  httpRes.setHeader?.("cache-control", "no-store");
  httpRes.end?.(JSON.stringify(body));
}

function allowMethod(req: HttpReqLike, res: unknown, method: string): boolean {
  const actual = (req.method ?? "GET").toUpperCase();
  if (actual === method) return true;
  (res as HttpResLike).setHeader?.("allow", method);
  sendJson(res, 405, { ok: false, error: `Method ${actual} not allowed` });
  return false;
}

async function readJsonBody(req: HttpReqLike): Promise<Record<string, unknown>> {
  let raw = "";
  if (req.body !== undefined) {
    raw = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
    if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) throw new Error("请求体超过上限");
  } else if (typeof req[Symbol.asyncIterator] === "function") {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req as AsyncIterable<unknown>) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      total += buf.length;
      if (total > MAX_BODY_BYTES) throw new Error("请求体超过上限");
      chunks.push(buf);
    }
    raw = Buffer.concat(chunks).toString("utf8");
  }
  const parsed = raw.trim() ? (JSON.parse(raw) as unknown) : {};
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("请求体必须是 JSON 对象");
  }
  return parsed as Record<string, unknown>;
}

function enrichMounts(mounts: readonly VaultMount[]) {
  return mounts.map((m) => {
    let exists = false;
    try { exists = existsSync(m.dir) && statSync(m.dir).isDirectory(); } catch { exists = false; }
    const allFiles = exists ? listVaultFiles(m, 200) : [];
    const overviewFile = exists ? detectOverviewFile(m.dir, m.overviewFile) : m.overviewFile;
    return {
      ...m,
      exists,
      fileCount: allFiles.length,
      overviewFile: overviewFile ?? "",
      files: allFiles.slice(0, 30),
    };
  });
}

function buildSnapshot(vault: VaultRouteController, memoryDir: string) {
  return {
    mounts: enrichMounts(vault.listMounts()),
    memoryDir,
    kinds: VAULT_KINDS,
  };
}

export function registerVaultRoutes(
  chassis: WorkbenchChassis,
  vault: VaultRouteController,
  memoryDir: string,
): void {
  chassis.registerRoute?.("/vault", ({ req, res }: HttpRouteContext) => {
    if (!allowMethod(req as HttpReqLike, res, "GET")) return;
    sendJson(res, 200, buildSnapshot(vault, memoryDir));
  }, { kind: "exact" });

  chassis.registerRoute?.("/vault/mount", async ({ req, res }: HttpRouteContext) => {
    if (!allowMethod(req as HttpReqLike, res, "POST")) return;
    try {
      const body = await readJsonBody(req as HttpReqLike);
      const dir = typeof body.dir === "string" ? body.dir.trim() : "";
      if (!dir) { sendJson(res, 400, { ok: false, error: "需要提供本地文件夹路径 dir" }); return; }
      const kind = body.kind === "asset-card" || body.kind === "knowledge" || body.kind === "exemplar"
        ? (body.kind as VaultKind) : "knowledge";
      const saved = await vault.saveMount({
        ...(typeof body.id === "string" && body.id.trim() ? { id: body.id.trim() } : {}),
        ...(typeof body.name === "string" && body.name.trim() ? { name: body.name.trim() } : {}),
        dir,
        kind,
        summary: typeof body.summary === "string" ? body.summary.trim() : "",
        ...(typeof body.overviewFile === "string" && body.overviewFile.trim() ? { overviewFile: body.overviewFile.trim() } : {}),
        enabled: body.enabled !== false,
      });
      chassis.emit("vault.changed", { action: "mount", id: saved.id, at: new Date().toISOString() });
      sendJson(res, 200, { ok: true, mount: saved, ...buildSnapshot(vault, memoryDir) });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }, { kind: "exact" });

  chassis.registerRoute?.("/vault/toggle", async ({ req, res }: HttpRouteContext) => {
    if (!allowMethod(req as HttpReqLike, res, "POST")) return;
    try {
      const body = await readJsonBody(req as HttpReqLike);
      const id = typeof body.id === "string" ? body.id.trim() : "";
      if (!id) { sendJson(res, 400, { ok: false, error: "缺少挂载项 id" }); return; }
      if (body.remove === true) {
        const removed = await vault.removeMount(id);
        if (!removed) { sendJson(res, 404, { ok: false, error: `未找到挂载项：${id}` }); return; }
        chassis.emit("vault.changed", { action: "remove", id, at: new Date().toISOString() });
        sendJson(res, 200, { ok: true, id, removed: true, ...buildSnapshot(vault, memoryDir) });
        return;
      }
      const enabled = body.enabled !== false;
      const updated = await vault.toggleMount(id, enabled);
      if (!updated) { sendJson(res, 404, { ok: false, error: `未找到挂载项：${id}` }); return; }
      chassis.emit("vault.changed", { action: "toggle", id, enabled, at: new Date().toISOString() });
      sendJson(res, 200, { ok: true, id, enabled, mount: updated, ...buildSnapshot(vault, memoryDir) });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }, { kind: "exact" });

  chassis.registerRoute?.("/vault/doc", ({ req, res, url }: HttpRouteContext) => {
    if (!allowMethod(req as HttpReqLike, res, "GET")) return;
    try {
      const mountId = (url.searchParams.get("mountId") ?? "").trim();
      const relPath = (url.searchParams.get("path") ?? "").trim() || undefined;
      if (!mountId) { sendJson(res, 400, { ok: false, error: "缺少 mountId 参数" }); return; }
      const doc = vault.readDoc(mountId, relPath);
      sendJson(res, 200, {
        mountId: doc.mountId,
        path: doc.path,
        title: doc.title,
        content: doc.content,
        truncated: doc.truncated,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = /不存在|未找到/.test(msg) ? 404 : 400;
      sendJson(res, status, { ok: false, error: msg });
    }
  }, { kind: "exact" });
}
