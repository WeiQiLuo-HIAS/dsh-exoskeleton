import { createHash } from "node:crypto";
import { isAbsolute, relative } from "node:path";

export const root = "/api/workbench-v2";
export const digest = value => createHash("sha256").update(value).digest("hex");
export const same = (a, b) => typeof a === "string" && isAbsolute(a) && relative(a, b) === "";
export const query = ws => "?workspaceDir=" + encodeURIComponent(ws);
const columns = { backlog: "backlog", inProgress: "in-progress", inReview: "in-review", done: "done" };
export const cards = s => Object.entries(columns).flatMap(([key, column]) =>
  (s.tickets?.columns?.[key] || []).map(c => ({ ...c, column })));
export const check = (ok, msg) => { if (!ok) throw new Error(msg); };
export function only(obj, _fields) {
  check(obj && typeof obj === "object" && !Array.isArray(obj), "需要参数对象");
}
export function text(v, key, max = 16000) {
  check(typeof v === "string" && v.trim() && !v.includes("\0"), "无效或缺少 " + key);
  check(v.length <= max, `${key} 超过长度上限（当前 ${v.length} 字，允许最多 ${max} 字）`);
  return v.trim();
}

export function state(api, ws, s = api.kernel.getState()) {
  check(same(s.workspaceDir, ws) && s.tools?.some(t => t.name === "wb_plan"), "未确认工作区或蓝图能力");
  return s;
}

export async function organ(api, s, organId, args, role = "coordinator") {
  check(s.tools?.some(t => t.name === organId && (!t.roles || t.roles.includes(role))), "未挂载 " + organId + " 或角色不可用");
  api.assertCurrent();
  const result = await api.kernel.handleTool(organId, args, { actor: api.actor, role });
  check(result && result.ok !== false && !result.isError, "未确认原项目写入结果，请先回读核对");
  return result;
}

const queues = new Map();
const queueKey = ws => process.platform === "win32" ? ws.toLowerCase() : ws;
export const projectBusy = ws => queues.has(queueKey(ws));
// One writer per workspace within the owning daemon. Reload after acquiring the turn.
export async function exclusive(ws, run) {
  const key = queueKey(ws);
  const previous = queues.get(key) || Promise.resolve();
  const task = previous.then(run);
  const tail = task.catch(() => {});
  queues.set(key, tail);
  try { return await task; }
  finally { if (queues.get(key) === tail) queues.delete(key); }
}
