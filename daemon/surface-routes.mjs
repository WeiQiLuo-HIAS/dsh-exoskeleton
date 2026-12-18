/**
 * Single source of truth for Magnetic Snap-In assembly state & 4-element Task Glass (`daemon/surface-routes.mjs`).
 * Pure Node ESM, zero external dependencies, <= 350 LOC.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const MAX_BODY_BYTES = 512 * 1024, DEFAULT_STALL_MS = 60_000;
const VALID_ATTENTION = new Set(["idle", "hands_off", "need_human", "stalled", "done"]);
const VALID_STEP = new Set(["done", "in_progress", "pending"]);
const VALID_LANE = new Set(["running", "done", "waiting", "stalled"]);
const VALID_ARTIFACT = new Set(["file", "test", "preview"]);
const VALID_TRIGGER = new Set(["agent", "auto", "human"]);
const LANE_RANK = { waiting: 0, stalled: 1, running: 2, done: 3 };
const DEFAULT_ATTENTION_TEXT = {
  idle: "当前空闲待命，需要时会自动展开工具",
  hands_off: "正在安静干活，暂时不用你管",
  need_human: "停下来等你拍板",
  stalled: "已停顿，可能在等待响应",
  done: "这批活干完了，成果已摆好",
};
export const SURFACE_MODULE_CATALOG = [
  { id: "glass", title: "任务进度", summary: "实时查看当前任务阶段进度、并行状态与产出" },
  { id: "mobile", title: "连接手机", summary: "局域网直连手机后台执行与屏幕回传" },
  { id: "memory", title: "我的记忆", summary: "跨端搜索、沉淀与确认个人记忆" },
  { id: "preview", title: "预览", summary: "网页原型、图集与表格同源预览与验收" },
  { id: "undo", title: "撤销修改", summary: "未提交改动自动备份与一键版本撤回" },
  { id: "fleet", title: "任务协作图", summary: "多助手并行进度与实时协作记录" },
];
const MODULE_IDS = new Set(SURFACE_MODULE_CATALOG.map((m) => m.id));
const clean = (v, max = 200) => { const s = typeof v === "string" ? v.trim() : ""; return s.length > max ? `${s.slice(0, max - 1)}…` : s; };
const toIso = (v, fb = "") => {
  if (typeof v === "string" && v.trim()) { const t = Date.parse(v); if (Number.isFinite(t)) return new Date(t).toISOString(); }
  return typeof v === "number" && Number.isFinite(v) ? new Date(v).toISOString() : fb;
};
function sendJson(res, status, body) {
  if (!res || res.writableEnded) return;
  res.statusCode = status;
  res.setHeader?.("content-type", "application/json; charset=utf-8");
  res.setHeader?.("cache-control", "no-store");
  res.end?.(JSON.stringify(body));
}

async function readJsonBody(req) {
  if (req?.body !== undefined) {
    const p = typeof req.body === "string" ? (req.body.trim() ? JSON.parse(req.body) : {}) : req.body;
    if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error("请求体必须是 JSON 对象");
    return p;
  }
  let text = "", bytes = 0;
  if (req && typeof req[Symbol.asyncIterator] === "function") {
    for await (const chunk of req) {
      const s = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      if ((bytes += Buffer.byteLength(s, "utf8")) > MAX_BODY_BYTES) throw new Error("请求体超过大小限制");
      text += s;
    }
  }
  let p = {};
  try { p = text.trim() ? JSON.parse(text) : {}; } catch { throw new Error("无效的 JSON 请求体"); }
  if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error("请求体必须是 JSON 对象");
  return p;
}

function atomicWriteJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const payload = `${JSON.stringify(data, null, 2)}\n`;
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, payload, "utf8");
  try { renameSync(tmp, filePath); } catch {
    try { writeFileSync(filePath, payload, "utf8"); } finally { try { rmSync(tmp, { force: true }); } catch {} }
  }
}

function normSteps(raw) {
  if (!Array.isArray(raw)) return null;
  return raw.slice(0, 8).map((x) => {
    if (!x || typeof x !== "object") return null;
    const title = clean(x.title, 120);
    if (!title) return null;
    const detail = clean(x.detail, 180);
    const sec = typeof x.elapsedSec === "number" && Number.isFinite(x.elapsedSec) && x.elapsedSec >= 0 ? Math.round(x.elapsedSec) : undefined;
    return { title, status: VALID_STEP.has(x.status) ? x.status : "pending", ...(detail ? { detail } : {}), ...(sec !== undefined ? { elapsedSec: sec } : {}) };
  }).filter(Boolean);
}

function normLanes(raw, nowIso) {
  if (!Array.isArray(raw)) return null;
  return raw.slice(0, 10).map((x, i) => {
    if (!x || typeof x !== "object") return null;
    const name = clean(x.name || x.id, 60);
    if (!name) return null;
    return {
      id: clean(x.id, 60) || `lane-${i + 1}`,
      name,
      status: VALID_LANE.has(x.status) ? x.status : "running",
      step: clean(x.step, 140) || "执行中",
      lastActionAt: toIso(x.lastActionAt, nowIso),
    };
  }).filter(Boolean);
}

function normArtifacts(raw) {
  if (!Array.isArray(raw)) return null;
  return raw.slice(0, 12).map((x) => {
    if (!x || typeof x !== "object") return null;
    const label = clean(x.label, 120);
    if (!label) return null;
    const path = clean(x.path, 260);
    return { kind: VALID_ARTIFACT.has(x.kind) ? x.kind : "file", label, detail: clean(x.detail, 180), ...(path ? { path } : {}) };
  }).filter(Boolean);
}

function mobileOnlineFrom(snap) {
  const mc = snap?.mobileCompanion, rc = snap?.remoteCommander;
  if (mc?.companionLinkState?.status === "connected" || mc?.mobileDevice?.online) return true;
  if (rc?.companionLinkState?.status === "connected" || rc?.mobileDevice?.online) return true;
  const devs = Array.isArray(mc?.knownDevices) ? mc.knownDevices : (Array.isArray(rc?.knownDevices) ? rc.knownDevices : []);
  return devs.some((d) => d && d.online === true);
}

export function mountSurfaceRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") throw new TypeError("mountSurfaceRoutes requires WebServer.register()");
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();
  const stallMs = typeof opts.stallThresholdMs === "number" && opts.stallThresholdMs > 0 ? opts.stallThresholdMs : DEFAULT_STALL_MS;
  const prefsPath = typeof opts.exoHome === "string" && opts.exoHome.trim() ? join(opts.exoHome.trim(), "surface-prefs.json") : "";

  const pinnedSet = new Set();
  const assembledMap = new Map();
  let updatedAt = new Date(nowFn()).toISOString();
  const taskGlass = {
    attentionState: "idle",
    attentionText: DEFAULT_ATTENTION_TEXT.idle,
    goal: "",
    lastActionAt: null,
    lastActionSummary: "",
    steps: [],
    lanes: [],
    artifacts: [],
  };

  if (prefsPath && existsSync(prefsPath)) {
    try {
      const saved = JSON.parse(readFileSync(prefsPath, "utf8"));
      const at = toIso(saved?.updatedAt, updatedAt);
      for (const id of Array.isArray(saved?.pinned) ? saved.pinned : []) {
        if (typeof id === "string" && MODULE_IDS.has(id)) {
          pinnedSet.add(id);
          assembledMap.set(id, { id, pinned: true, trigger: "human", reason: "已固定在桌面", assembledAt: at });
        }
      }
    } catch { /* ignore corrupted prefs */ }
  }
  const savePrefs = () => {
    if (!prefsPath) return;
    try { atomicWriteJson(prefsPath, { version: 1, pinned: [...pinnedSet], updatedAt }); } catch {}
  };

  function buildCatalog() {
    let snap = null, wsDir = "";
    try { snap = typeof opts.getStateSnapshot === "function" ? opts.getStateSnapshot() : null; } catch {}
    try { wsDir = typeof opts.getWorkspaceDir === "function" ? String(opts.getWorkspaceDir() || "").trim() : ""; } catch {}
    const mobileOn = mobileOnlineFrom(snap);
    const hasGit = !wsDir || existsSync(join(wsDir, ".git"));
    return SURFACE_MODULE_CATALOG.map((item) => {
      let available = true, lockedReason = "";
      if (item.id === "mobile" && !mobileOn) { available = false; lockedReason = "手机连同一 Wi-Fi 自动亮起"; }
      else if (item.id === "undo" && !hasGit) { available = false; lockedReason = "打开 Git 工作区后自动亮起"; }
      return { ...item, available, lockedReason, assembled: assembledMap.has(item.id), pinned: pinnedSet.has(item.id) };
    });
  }

  function buildTaskGlass() {
    const nowMs = nowFn();
    const lastMs = taskGlass.lastActionAt ? Date.parse(taskGlass.lastActionAt) : NaN;
    const secAgo = Number.isFinite(lastMs) ? Math.max(0, Math.floor((nowMs - lastMs) / 1000)) : null;
    const stalled = taskGlass.attentionState === "hands_off" && Number.isFinite(lastMs) && (nowMs - lastMs) > stallMs;
    const attentionState = stalled ? "stalled" : taskGlass.attentionState;
    const attentionText = stalled ? DEFAULT_ATTENTION_TEXT.stalled : (taskGlass.attentionText || DEFAULT_ATTENTION_TEXT[attentionState] || "");
    const lanes = taskGlass.lanes
      .map((l) => {
        const lm = l.lastActionAt ? Date.parse(l.lastActionAt) : NaN;
        const lStall = l.status === "running" && Number.isFinite(lm) && (nowMs - lm) > stallMs;
        return { ...l, status: lStall ? "stalled" : l.status, secondsSinceLastAction: Number.isFinite(lm) ? Math.max(0, Math.floor((nowMs - lm) / 1000)) : null };
      })
      .sort((a, b) => (LANE_RANK[a.status] ?? 9) - (LANE_RANK[b.status] ?? 9));
    return {
      attentionState,
      attentionText,
      goal: taskGlass.goal,
      lastActionAt: taskGlass.lastActionAt,
      lastActionSummary: taskGlass.lastActionSummary,
      secondsSinceLastAction: secAgo,
      stalled: attentionState === "stalled",
      steps: taskGlass.steps.map((s) => ({ ...s })),
      lanes,
      artifacts: taskGlass.artifacts.map((a) => ({ ...a })),
    };
  }

  function getState() {
    const assembled = [...assembledMap.values()].sort((a, b) => {
      if (a.id === "glass" && b.id !== "glass") return -1;
      if (b.id === "glass" && a.id !== "glass") return 1;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return String(b.assembledAt).localeCompare(String(a.assembledAt));
    });
    return { ok: true, assembled, catalog: buildCatalog(), taskGlass: buildTaskGlass(), updatedAt };
  }

  function patchGlass(p, nowIso) {
    if (!p || typeof p !== "object") return false;
    let touched = false;
    if (typeof p.goal === "string") { taskGlass.goal = clean(p.goal, 160); touched = true; }
    if (typeof p.attentionState === "string" && VALID_ATTENTION.has(p.attentionState)) {
      taskGlass.attentionState = p.attentionState;
      taskGlass.attentionText = clean(p.attentionText, 120) || DEFAULT_ATTENTION_TEXT[p.attentionState];
      touched = true;
    } else if (typeof p.attentionText === "string" && p.attentionText.trim()) {
      taskGlass.attentionText = clean(p.attentionText, 120);
      touched = true;
    }
    if (typeof p.lastActionSummary === "string") {
      taskGlass.lastActionSummary = clean(p.lastActionSummary, 160);
      taskGlass.lastActionAt = toIso(p.lastActionAt, nowIso);
      touched = true;
    } else if (p.lastActionAt) {
      taskGlass.lastActionAt = toIso(p.lastActionAt, nowIso);
      touched = true;
    }
    const s = normSteps(p.steps); if (s !== null) { taskGlass.steps = s; touched = true; }
    const l = normLanes(p.lanes, nowIso); if (l !== null) { taskGlass.lanes = l; touched = true; }
    const a = normArtifacts(p.artifacts); if (a !== null) { taskGlass.artifacts = a; touched = true; }
    if (touched && !taskGlass.lastActionAt && taskGlass.attentionState !== "idle") taskGlass.lastActionAt = nowIso;
    return touched;
  }

  function assemble(body = {}) {
    const nowIso = new Date(nowFn()).toISOString();
    const trigger = VALID_TRIGGER.has(body.trigger) ? body.trigger : "agent";
    const reason = clean(body.reason, 160);
    const dismissed = new Set();
    for (const raw of Array.isArray(body.dismiss) ? body.dismiss : []) {
      const id = typeof raw === "string" ? raw.trim() : "";
      if (!MODULE_IDS.has(id)) continue;
      dismissed.add(id);
      if (trigger === "human") { pinnedSet.delete(id); assembledMap.delete(id); }
      else if (!pinnedSet.has(id)) assembledMap.delete(id);
    }
    for (const raw of Array.isArray(body.modules) ? body.modules : []) {
      const id = typeof raw === "string" ? raw.trim() : "";
      if (!MODULE_IDS.has(id)) continue;
      const prev = assembledMap.get(id);
      assembledMap.set(id, { id, pinned: pinnedSet.has(id), trigger, reason: reason || prev?.reason || "", assembledAt: nowIso });
    }
    const gPatch = body.taskGlass && typeof body.taskGlass === "object"
      ? body.taskGlass
      : (["goal", "attentionState", "attentionText", "lastActionSummary", "lastActionAt", "steps", "lanes", "artifacts"].some((k) => body[k] !== undefined) ? body : null);
    if (patchGlass(gPatch, nowIso) && !dismissed.has("glass") && taskGlass.attentionState !== "idle" && !assembledMap.has("glass")) {
      assembledMap.set("glass", { id: "glass", pinned: pinnedSet.has("glass"), trigger, reason: reason || taskGlass.goal || "展示当前任务进度", assembledAt: nowIso });
    }
    updatedAt = nowIso;
    if (trigger === "human" && dismissed.size > 0) savePrefs();
    const snap = getState();
    emitEvent("surface.updated", snap);
    return snap;
  }

  function setPin(moduleId, pinned) {
    const id = typeof moduleId === "string" ? moduleId.trim() : "";
    if (!MODULE_IDS.has(id)) throw new Error(`未知的模块标识：${id || "(空)"}`);
    const nowIso = new Date(nowFn()).toISOString();
    const prev = assembledMap.get(id);
    if (pinned) {
      pinnedSet.add(id);
      assembledMap.set(id, { id, pinned: true, trigger: prev?.trigger || "human", reason: prev?.reason || "已固定在桌面", assembledAt: prev?.assembledAt || nowIso });
    } else {
      pinnedSet.delete(id);
      if (prev) assembledMap.set(id, { ...prev, pinned: false });
    }
    updatedAt = nowIso;
    savePrefs();
    const snap = getState();
    emitEvent("surface.updated", snap);
    return snap;
  }

  function recordAutoPulse(pulse = {}) {
    if (!pulse || typeof pulse !== "object") return getState();
    const nowIso = new Date(nowFn()).toISOString();
    const summary = clean(pulse.actionSummary, 160);
    const autoMod = typeof pulse.autoModule === "string" ? pulse.autoModule.trim() : "";
    const reason = clean(pulse.reason, 160) || summary;
    if (autoMod && MODULE_IDS.has(autoMod)) {
      const prev = assembledMap.get(autoMod);
      assembledMap.set(autoMod, {
        id: autoMod,
        pinned: pinnedSet.has(autoMod),
        trigger: prev?.trigger === "agent" || prev?.trigger === "human" ? prev.trigger : "auto",
        reason: reason || prev?.reason || "自动显示",
        assembledAt: prev?.assembledAt || nowIso,
      });
    }
    if (summary) { taskGlass.lastActionSummary = summary; taskGlass.lastActionAt = toIso(pulse.at, nowIso); }
    if (typeof pulse.goal === "string" && pulse.goal.trim()) taskGlass.goal = clean(pulse.goal, 160);
    if (typeof pulse.attentionState === "string" && VALID_ATTENTION.has(pulse.attentionState)) {
      taskGlass.attentionState = pulse.attentionState;
      taskGlass.attentionText = clean(pulse.attentionText, 120) || DEFAULT_ATTENTION_TEXT[pulse.attentionState];
    } else if (summary && (taskGlass.attentionState === "idle" || taskGlass.attentionState === "stalled")) {
      taskGlass.attentionState = "hands_off";
      taskGlass.attentionText = DEFAULT_ATTENTION_TEXT.hands_off;
    }
    if (pulse.artifact && typeof pulse.artifact === "object") {
      const items = normArtifacts([pulse.artifact]);
      if (items?.length) {
        const entry = items[0];
        const idx = taskGlass.artifacts.findIndex((a) => a.kind === entry.kind && a.label === entry.label);
        if (idx >= 0) taskGlass.artifacts[idx] = entry;
        else taskGlass.artifacts.unshift(entry);
        if (taskGlass.artifacts.length > 12) taskGlass.artifacts.length = 12;
      }
    }
    updatedAt = nowIso;
    const snap = getState();
    emitEvent("surface.updated", snap);
    return snap;
  }

  const reg = (path, method, fn) => webServer.register({
    kind: "exact", path, auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== method) { res.setHeader?.("allow", method); sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` }); return; }
      try { await fn(req, res); } catch (err) { sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) }); }
    },
  });
  const disposers = [
    reg("/api/exoskeleton/surface/state", "GET", (_req, res) => sendJson(res, 200, getState())),
    reg("/api/exoskeleton/surface/assemble", "POST", async (req, res) => sendJson(res, 200, assemble(await readJsonBody(req)))),
    reg("/api/exoskeleton/surface/pin", "POST", async (req, res) => { const b = await readJsonBody(req); sendJson(res, 200, setPin(b.moduleId, b.pinned)); }),
    reg("/api/exoskeleton/surface/pulse", "POST", async (req, res) => sendJson(res, 200, recordAutoPulse(await readJsonBody(req)))),
  ];
  return { getState, assemble, setPin, recordAutoPulse, dispose() { while (disposers.length) { try { disposers.pop()?.(); } catch {} } } };
}
