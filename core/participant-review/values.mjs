import { createHash } from "node:crypto";
import { isAbsolute, relative } from "node:path";

export const root = "/api/workbench-v2";
export const digest = value => createHash("sha256").update(value).digest("hex");
export const same = (a, b) => typeof a === "string" && isAbsolute(a) && relative(a, b) === "";
export const query = ws => "?workspaceDir=" + encodeURIComponent(ws);

export const check = (ok, msg) => { if (!ok) throw new Error(msg); };
export function text(v, key, max = 16000) {
  check(typeof v === "string" && v.trim() && !v.includes("\0"), "无效或缺少 " + key);
  check(v.length <= max, `${key} 超过长度上限（当前 ${v.length} 字，允许最多 ${max} 字）`);
  return v.trim();
}
