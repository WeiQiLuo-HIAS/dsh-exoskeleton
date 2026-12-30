/**
 * Single source of truth for Magnetic Snap-In assembly state & 4-element Task Glass (`daemon/surface-routes.mjs`).
 * Pure Node ESM, zero external dependencies, <= 350 LOC.
 */
import { existsSync, readFileSync } from "node:fs";
import { atomicWriteJson } from "../core/shared-fs.mjs";
import { readJsonBody as readJsonBodyShared, sendJson } from "../core/shared-http.mjs";
import { dirname, join, normalize } from "node:path";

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
  { id: "mobile", title: "连接手机", summary: "局域网或公网加密直连手机协同与屏幕回传" },
  { id: "memory", title: "我的记忆", summary: "跨端搜索、沉淀与确认个人记忆" },
  { id: "preview", title: "预览", summary: "网页原型、图集与表格同源预览与验收" },
  { id: "undo", title: "撤销修改", summary: "普通文件夹改前无损快照与 Git 一键撤回" },
  { id: "fleet", title: "任务协作图", summary: "多助手并行进度与实时协作记录" },
  { id: "blueprint", title: "项目方案", summary: "查看与编辑项目方案章节、批注与待定草稿" },
  { id: "decision", title: "方案对比", summary: "并列对比多方独立评审结论、分歧点与待确认项" },
  { id: "rooms", title: "多 AI 群聊", summary: "同一项目内让多个 AI 助手同屏讨论、分工与接力" },
  { id: "assets", title: "本机软件与项目", summary: "查看本机已装 AI 软件、项目目录与可用插件清单" },
];
const MODULE_IDS = new Set(SURFACE_MODULE_CATALOG.map((m) => m.id));
const SPACE_WIDGET_IDS = new Set([
  "decisions",
  "progress",
  "snapshots",
  "preview_card",
  "autonomous_watch",
  "persona_notes",
  "budget_guard",
  "telemetry",
  "workflow_loop",
  "extension_quick",
  "academic_kit",
]);
const SAFE_EXT_WIDGET_RE = /^ext:[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const DEFAULT_SCOPE_KEY = "__global__";
const isValidModuleId = (id) => MODULE_IDS.has(id) || SPACE_WIDGET_IDS.has(id) || SAFE_EXT_WIDGET_RE.test(id);
const clean = (v, max = 200) => { const s = typeof v === "string" ? v.trim() : ""; return s.length > max ? `${s.slice(0, max - 1)}…` : s; };
const HEARTBEAT_ROUND_RE = /(?:反重力)?(?:推理)?心跳(?:\s*[·•\-—:]\s*|\s+)(第\s*\d+\s*轮)/i;
const SURFACE_NOISE_EXACT_RE = /^(?:(?:反重力)?(?:推理)?心跳(?:活动)?|反重力活动|反重力回合结束|回合结束|NO_TOOL_CALL|PreInvocation|PostInvocation|SessionStart|SessionEnd|Stop|SubagentStart|SubagentStop|heartbeat)(?:\s*[·•\-—:|]\s*(?:NO_TOOL_CALL|反重力回合结束|回合结束|heartbeat|done|idle))*\s*$/i;
function sanitizeSurfaceSummary(raw, max = 160) {
  const s = clean(raw, max);
  if (!s) return "";
  const roundMatch = HEARTBEAT_ROUND_RE.exec(s);
  if (roundMatch) {
    return clean(`正在推进中（${roundMatch[1].replace(/\s+/g, " ").trim()}）`, max);
  }
  if (SURFACE_NOISE_EXACT_RE.test(s)) {
    return /回合结束|NO_TOOL_CALL/i.test(s) ? "" : "正在推进中";
  }
  const stripped = s
    .replace(/(?:\s*[·•\-—:|]\s*)?(?:反重力推理心跳|反重力回合结束|NO_TOOL_CALL)(?:\s*[·•\-—:|]\s*)?/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean(stripped, max);
}
const toIso = (v, fb = "") => {
  if (typeof v === "string" && v.trim()) { const t = Date.parse(v); if (Number.isFinite(t)) return new Date(t).toISOString(); }
  return typeof v === "number" && Number.isFinite(v) ? new Date(v).toISOString() : fb;
};
const readJsonBody = (req) => readJsonBodyShared(req, MAX_BODY_BYTES);

function normSteps(raw) {
  if (!Array.isArray(raw)) return null;
  return raw.slice(0, 8).map((x) => {
    if (!x || typeof x !== "object") return null;
    const title = clean(x.title || x.label, 120);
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
    const watchId = clean(x.watchId, 120);
    const targetHostId = clean(x.targetHostId, 80);
    const targetSessionId = clean(x.targetSessionId, 120);
    const upstreamIds = Array.isArray(x.upstreamIds) ? x.upstreamIds.filter((u) => typeof u === "string" && u.trim()).map((u) => clean(u, 120)).slice(0, 16) : null;
    return {
      id: clean(x.id, 60) || `lane-${i + 1}`,
      name,
      status: VALID_LANE.has(x.status) ? x.status : "running",
      step: clean(x.step, 140) || "执行中",
      lastActionAt: toIso(x.lastActionAt, nowIso),
      ...(watchId ? { watchId } : {}),
      ...(targetHostId ? { targetHostId } : {}),
      ...(targetSessionId ? { targetSessionId } : {}),
      ...(upstreamIds && upstreamIds.length > 0 ? { upstreamIds } : {}),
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
  const topicTasksPath = typeof opts.exoHome === "string" && opts.exoHome.trim() ? join(opts.exoHome.trim(), "surface-topic-tasks.json") : "";
  const MAX_PERSISTED_TOPIC_TASKS = 60;
  const isTopicBucketKey = (key) => typeof key === "string" && (key.startsWith("space:") || key.startsWith("topic:"));

  const normWsKey = (raw) => {
    const s = typeof raw === "string" ? raw.trim() : "";
    if (!s) return "";
    const n = normalize(s).replace(/\\/g, "/").replace(/\/+$/, "");
    return process.platform === "win32" ? n.toLowerCase() : n;
  };

  function createBucket(initialAt, meta = {}) {
    const {
      spaceId = "",
      topicId = "",
      roomId = "",
      originHostId = "",
      originSessionId = "",
      prompt = "",
      originText = "",
      resultSummary = "",
      workspaceDir = "",
    } = meta || {};
    const textVal = clean(prompt || originText, 1000);
    return {
      spaceId,
      topicId,
      roomId,
      originHostId,
      originSessionId,
      prompt: textVal,
      originText: clean(originText || prompt, 1000),
      resultSummary: clean(resultSummary, 1000),
      workspaceDir,
      pinnedSet: new Set(),
      assembledMap: new Map(),
      customCardsMap: new Map(),
      updatedAt: initialAt,
      taskGlass: {
        attentionState: "idle",
        attentionText: DEFAULT_ATTENTION_TEXT.idle,
        goal: "",
        lastActionAt: null,
        lastActionSummary: "",
        steps: [],
        lanes: [],
        artifacts: [],
      },
    };
  }

  const initAt = new Date(nowFn()).toISOString();
  const buckets = new Map();
  buckets.set(DEFAULT_SCOPE_KEY, createBucket(initAt));

  function parseScopeTarget(input) {
    if (typeof input === "string") {
      return { spaceId: "", topicId: "", workspaceDir: input.trim(), includeTopics: false };
    }
    if (input && typeof input === "object") {
      const topicId = clean(input.topicId, 100);
      const spaceId = clean(input.spaceId, 100);
      const includeTopics = input.includeTopics === true || input.includeTopics === "1" || input.includeTopics === "true";
      return {
        spaceId,
        topicId,
        workspaceDir: typeof input.workspaceDir === "string" ? input.workspaceDir.trim() : "",
        includeTopics,
      };
    }
    return { spaceId: "", topicId: "", workspaceDir: "", includeTopics: false };
  }

  function resolveScopeKey({ spaceId = "", topicId = "", workspaceDir = "" } = {}) {
    if (spaceId && topicId) return `space:${spaceId}:topic:${topicId}`;
    if (topicId) return `topic:${topicId}`;
    if (spaceId) return `space:${spaceId}`;
    const wsKey = normWsKey(workspaceDir);
    if (wsKey) return `ws:${wsKey}`;
    return DEFAULT_SCOPE_KEY;
  }

  function getOrCreateBucket(scopeInput) {
    const parsed = parseScopeTarget(scopeInput);
    const { spaceId, topicId, workspaceDir, includeTopics } = parsed;
    const scopeKey = resolveScopeKey({ spaceId, topicId, workspaceDir });
    let bucket = buckets.get(scopeKey);
    if (!bucket) {
      bucket = createBucket(new Date(nowFn()).toISOString(), { spaceId, topicId, workspaceDir });
      buckets.set(scopeKey, bucket);
    } else {
      if (spaceId && !bucket.spaceId) bucket.spaceId = spaceId;
      if (topicId && !bucket.topicId) bucket.topicId = topicId;
      if (workspaceDir && !bucket.workspaceDir) bucket.workspaceDir = workspaceDir;
    }
    return {
      scopeKey,
      bucket,
      explicitSpaceId: spaceId,
      explicitTopicId: topicId,
      explicitWorkspaceDir: workspaceDir,
      includeTopics,
    };
  }

  function applyTopicMeta(bucket, src = {}) {
    if (!bucket || !src || typeof src !== "object") return false;
    let touched = false;
    const roomId = clean(src.roomId, 100);
    if (roomId && roomId !== bucket.roomId) { bucket.roomId = roomId; touched = true; }
    const originHostId = clean(src.originHostId, 80);
    if (originHostId && originHostId !== bucket.originHostId) { bucket.originHostId = originHostId; touched = true; }
    const originSessionId = clean(src.originSessionId, 120);
    if (originSessionId && originSessionId !== bucket.originSessionId) { bucket.originSessionId = originSessionId; touched = true; }
    const rawPrompt = typeof src.prompt === "string"
      ? src.prompt
      : (typeof src.originText === "string"
        ? src.originText
        : (typeof src.taskGlass?.prompt === "string"
          ? src.taskGlass.prompt
          : (typeof src.taskGlass?.originText === "string" ? src.taskGlass.originText : undefined)));
    if (typeof rawPrompt === "string") {
      const cleanedPrompt = clean(rawPrompt, 1000);
      if (cleanedPrompt) {
        bucket.prompt = cleanedPrompt;
        bucket.originText = clean(typeof src.originText === "string" ? src.originText : cleanedPrompt, 1000) || cleanedPrompt;
        touched = true;
      }
    }
    const rawResult = typeof src.resultSummary === "string"
      ? src.resultSummary
      : (typeof src.taskGlass?.resultSummary === "string" ? src.taskGlass.resultSummary : undefined);
    if (typeof rawResult === "string") {
      bucket.resultSummary = clean(rawResult, 1000);
      touched = true;
    }
    return touched;
  }

  if (prefsPath && existsSync(prefsPath)) {
    try {
      const saved = JSON.parse(readFileSync(prefsPath, "utf8"));
      const at = toIso(saved?.updatedAt, initAt);
      const defaultBucket = buckets.get(DEFAULT_SCOPE_KEY);
      for (const id of Array.isArray(saved?.pinned) ? saved.pinned : []) {
        if (typeof id === "string" && isValidModuleId(id)) {
          defaultBucket.pinnedSet.add(id);
          defaultBucket.assembledMap.set(id, { id, pinned: true, trigger: "human", reason: "已固定在桌面", assembledAt: at });
        }
      }
      if (saved?.byScope && typeof saved.byScope === "object" && !Array.isArray(saved.byScope)) {
        for (const [scopeKey, entry] of Object.entries(saved.byScope)) {
          if (!scopeKey || scopeKey === DEFAULT_SCOPE_KEY || !entry || typeof entry !== "object") continue;
          const bAt = toIso(entry.updatedAt, at);
          const b = createBucket(bAt, {
            spaceId: clean(entry.spaceId, 100),
            topicId: clean(entry.topicId, 100),
            workspaceDir: typeof entry.workspaceDir === "string" ? entry.workspaceDir.trim() : "",
          });
          for (const id of Array.isArray(entry.pinned) ? entry.pinned : []) {
            if (typeof id === "string" && isValidModuleId(id)) {
              b.pinnedSet.add(id);
              b.assembledMap.set(id, { id, pinned: true, trigger: "human", reason: "已固定在桌面", assembledAt: bAt });
            }
          }
          buckets.set(scopeKey, b);
        }
      }
    } catch { /* ignore corrupted prefs */ }
  }

  if (topicTasksPath && existsSync(topicTasksPath)) {
    try {
      const savedTopics = JSON.parse(readFileSync(topicTasksPath, "utf8"));
      const entries = Array.isArray(savedTopics?.tasks) ? savedTopics.tasks : [];
      for (const entry of entries) {
        if (!entry || typeof entry !== "object") continue;
        const spaceId = clean(entry.spaceId, 100);
        const topicId = clean(entry.topicId, 100);
        if (!spaceId && !topicId) continue;
        const scopeKey = resolveScopeKey({ spaceId, topicId });
        const bAt = toIso(entry.updatedAt, initAt);
        let b = buckets.get(scopeKey);
        if (!b) {
          b = createBucket(bAt, {
            spaceId,
            topicId,
            roomId: clean(entry.roomId, 100),
            originHostId: clean(entry.originHostId, 80),
            originSessionId: clean(entry.originSessionId, 120),
            prompt: clean(entry.prompt || entry.originText, 1000),
            originText: clean(entry.originText || entry.prompt, 1000),
            resultSummary: clean(entry.resultSummary, 1000),
            workspaceDir: "",
          });
          buckets.set(scopeKey, b);
        } else {
          if (spaceId && !b.spaceId) b.spaceId = spaceId;
          if (topicId && !b.topicId) b.topicId = topicId;
          applyTopicMeta(b, entry);
          b.updatedAt = bAt;
        }
        const tg = b.taskGlass;
        if (typeof entry.goal === "string") tg.goal = clean(entry.goal, 160);
        if (typeof entry.attentionState === "string" && VALID_ATTENTION.has(entry.attentionState)) {
          tg.attentionState = entry.attentionState;
          tg.attentionText = clean(entry.attentionText, 120) || DEFAULT_ATTENTION_TEXT[entry.attentionState];
        }
        if (typeof entry.lastActionSummary === "string") {
          tg.lastActionSummary = sanitizeSurfaceSummary(entry.lastActionSummary, 160);
        }
        if (entry.lastActionAt) tg.lastActionAt = toIso(entry.lastActionAt, null);
        const steps = normSteps(entry.steps);
        if (steps !== null) tg.steps = steps;
        const lanes = normLanes(entry.lanes, bAt);
        if (lanes !== null) tg.lanes = lanes;
        const artifacts = normArtifacts(entry.artifacts);
        if (artifacts !== null) tg.artifacts = artifacts;
        if (tg.attentionState !== "idle" && !b.assembledMap.has("glass")) {
          b.assembledMap.set("glass", {
            id: "glass",
            pinned: b.pinnedSet.has("glass"),
            trigger: "auto",
            reason: tg.goal || "展示当前任务进度",
            assembledAt: bAt,
          });
        }
      }
    } catch { /* ignore corrupted topic tasks */ }
  }

  const savePrefs = () => {
    if (!prefsPath) return;
    try {
      const defaultBucket = buckets.get(DEFAULT_SCOPE_KEY);
      const byScope = {};
      for (const [scopeKey, b] of buckets.entries()) {
        if (scopeKey === DEFAULT_SCOPE_KEY) continue;
        if (b.pinnedSet.size === 0) continue;
        byScope[scopeKey] = {
          ...(b.spaceId ? { spaceId: b.spaceId } : {}),
          ...(b.topicId ? { topicId: b.topicId } : {}),
          ...(b.workspaceDir ? { workspaceDir: b.workspaceDir } : {}),
          pinned: [...b.pinnedSet],
          updatedAt: b.updatedAt,
        };
      }
      atomicWriteJson(prefsPath, {
        version: 1,
        pinned: [...defaultBucket.pinnedSet],
        ...(Object.keys(byScope).length > 0 ? { byScope } : {}),
        updatedAt: defaultBucket.updatedAt,
      });
    } catch {}
  };

  const saveTopicTasks = () => {
    if (!topicTasksPath) return;
    try {
      const tasks = [];
      for (const [scopeKey, b] of buckets.entries()) {
        if (!isTopicBucketKey(scopeKey) || b.workspaceDir) continue;
        const tg = b.taskGlass;
        const hasContent = Boolean(
          tg.goal
          || b.prompt
          || b.originText
          || b.resultSummary
          || tg.attentionState !== "idle"
          || tg.steps.length > 0
          || tg.lanes.length > 0
          || tg.artifacts.length > 0,
        );
        if (!hasContent) continue;
        tasks.push({
          scopeKey,
          ...(b.spaceId ? { spaceId: b.spaceId } : {}),
          ...(b.topicId ? { topicId: b.topicId } : {}),
          ...(b.roomId ? { roomId: b.roomId } : {}),
          ...(b.originHostId ? { originHostId: b.originHostId } : {}),
          ...(b.originSessionId ? { originSessionId: b.originSessionId } : {}),
          ...(b.prompt ? { prompt: b.prompt, originText: b.originText || b.prompt } : {}),
          ...(b.resultSummary ? { resultSummary: b.resultSummary } : {}),
          goal: tg.goal,
          attentionState: tg.attentionState,
          attentionText: tg.attentionText,
          lastActionAt: tg.lastActionAt,
          lastActionSummary: sanitizeSurfaceSummary(tg.lastActionSummary, 160),
          steps: tg.steps.map((s) => ({ ...s })),
          lanes: tg.lanes.map((l) => ({ ...l })),
          artifacts: tg.artifacts.map((a) => ({ ...a })),
          updatedAt: b.updatedAt,
        });
      }
      tasks.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
      atomicWriteJson(topicTasksPath, {
        schemaVersion: 1,
        updatedAt: new Date(nowFn()).toISOString(),
        tasks: tasks.slice(0, MAX_PERSISTED_TOPIC_TASKS),
      });
    } catch {}
  };

  function resolveTargetWorkspace(requestedWs) {
    const cleanReq = typeof requestedWs === "string" ? requestedWs.trim() : "";
    try {
      if (typeof opts.getWorkspaceDir === "function") {
        const out = opts.getWorkspaceDir(cleanReq || undefined);
        return typeof out === "string" ? out.trim() : "";
      }
    } catch (err) {
      if (cleanReq) throw err;
    }
    return cleanReq;
  }

  function buildCatalog(requestedWs, bucket) {
    let snap = null;
    const wsDir = resolveTargetWorkspace(requestedWs);
    try { snap = typeof opts.getStateSnapshot === "function" ? opts.getStateSnapshot(wsDir || undefined) : null; } catch {}
    const mobileOn = mobileOnlineFrom(snap);
    const hasDir = !wsDir || existsSync(wsDir);
    return SURFACE_MODULE_CATALOG.map((item) => {
      let available = true, lockedReason = "";
      if (item.id === "mobile" && !mobileOn) { available = false; lockedReason = "手机连同一 Wi-Fi 或公网中转后自动亮起"; }
      else if (item.id === "undo" && !hasDir) { available = false; lockedReason = "打开任意项目或普通文件夹后自动亮起（免 Git 也可无损快照）"; }
      return { ...item, available, lockedReason, assembled: bucket.assembledMap.has(item.id), pinned: bucket.pinnedSet.has(item.id) };
    });
  }

  function buildTaskGlass(wsDir = "", bucket = buckets.get(DEFAULT_SCOPE_KEY)) {
    const taskGlass = bucket.taskGlass;
    const nowMs = nowFn();

    const lanes = taskGlass.lanes.map((l) => {
      const lm = l.lastActionAt ? Date.parse(l.lastActionAt) : NaN;
      const lStall = l.status === "running" && Number.isFinite(lm) && (nowMs - lm) > stallMs;
      return { ...l, status: lStall ? "stalled" : l.status, secondsSinceLastAction: Number.isFinite(lm) ? Math.max(0, Math.floor((nowMs - lm) / 1000)) : null };
    });

    lanes.sort((a, b) => (LANE_RANK[a.status] ?? 9) - (LANE_RANK[b.status] ?? 9));

    const lastMs = taskGlass.lastActionAt ? Date.parse(taskGlass.lastActionAt) : NaN;
    const secAgo = Number.isFinite(lastMs) ? Math.max(0, Math.floor((nowMs - lastMs) / 1000)) : null;
    const passiveStalled = taskGlass.attentionState === "hands_off" && Number.isFinite(lastMs) && (nowMs - lastMs) > stallMs;

    const attentionState = passiveStalled ? "stalled" : taskGlass.attentionState;
    const attentionText = passiveStalled ? DEFAULT_ATTENTION_TEXT.stalled : (taskGlass.attentionText || DEFAULT_ATTENTION_TEXT[attentionState] || "");

    return {
      attentionState,
      attentionText,
      goal: taskGlass.goal,
      lastActionAt: taskGlass.lastActionAt,
      lastActionSummary: sanitizeSurfaceSummary(taskGlass.lastActionSummary, 160),
      secondsSinceLastAction: secAgo,
      stalled: attentionState === "stalled",
      steps: taskGlass.steps.map((s) => ({ ...s })),
      lanes,
      artifacts: taskGlass.artifacts.map((a) => ({ ...a })),
    };
  }

  function normCustomCard(raw, nowIso, fallbackWs) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const id = clean(raw.id, 64).replace(/[^a-zA-Z0-9._:-]+/g, "-");
    const title = clean(raw.title, 120);
    if (!id || !title) return null;
    const tone = ["neutral", "info", "warn", "ok"].includes(raw.tone) ? raw.tone : (raw.needHuman ? "warn" : "info");
    const actions = Array.isArray(raw.actions)
      ? raw.actions.slice(0, 6).map((a) => {
          if (!a || typeof a !== "object") return null;
          const label = clean(a.label, 48);
          if (!label) return null;
          const kind = ["send_chat", "open_preview", "approve_question", "copy", "dismiss"].includes(a.kind) ? a.kind : "send_chat";
          return {
            label,
            kind,
            primary: a.primary === true,
            ...(clean(a.prompt, 400) ? { prompt: clean(a.prompt, 400) } : {}),
            ...(clean(a.questionId, 100) ? { questionId: clean(a.questionId, 100) } : {}),
            ...(clean(a.choice, 120) ? { choice: clean(a.choice, 120) } : {}),
            ...(clean(a.versionId, 80) ? { versionId: clean(a.versionId, 80) } : {}),
            ...(clean(a.copyText, 600) ? { copyText: clean(a.copyText, 600) } : {}),
          };
        }).filter(Boolean)
      : [];
    const wsDir = clean(raw.workspaceDir || fallbackWs, 400);
    return {
      id,
      title,
      badge: clean(raw.badge, 40),
      tone,
      needHuman: raw.needHuman === true,
      summary: clean(raw.summary, 600),
      evidence: clean(raw.evidence, 400),
      artifactPath: clean(raw.artifactPath, 260),
      ...(wsDir ? { workspaceDir: wsDir } : {}),
      actions,
      updatedAt: nowIso,
    };
  }

  function buildTopicTasks() {
    const out = [];
    for (const [scopeKey, b] of buckets.entries()) {
      if (!isTopicBucketKey(scopeKey) || b.workspaceDir) continue;
      const tg = b.taskGlass;
      const hasActivity = Boolean(
        tg.goal
        || b.prompt
        || b.originText
        || b.resultSummary
        || tg.attentionState !== "idle"
        || tg.steps.length > 0
        || tg.lanes.length > 0
        || tg.artifacts.length > 0
        || b.customCardsMap.size > 0,
      );
      if (!hasActivity) continue;
      const glass = buildTaskGlass("", b);
      const effectiveSpaceId = b.spaceId || (scopeKey.startsWith("space:") ? scopeKey.slice(6).split(":topic:")[0] : "");
      const effectiveTopicId = b.topicId || (scopeKey.startsWith("topic:") ? scopeKey.slice(6) : "");
      out.push({
        scopeKey,
        spaceId: effectiveSpaceId,
        topicId: effectiveTopicId,
        ...(b.roomId ? { roomId: b.roomId } : {}),
        ...(b.originHostId ? { originHostId: b.originHostId } : {}),
        ...(b.originSessionId ? { originSessionId: b.originSessionId } : {}),
        ...(b.prompt ? { prompt: b.prompt, originText: b.originText || b.prompt } : {}),
        ...(b.resultSummary ? { resultSummary: b.resultSummary } : {}),
        goal: glass.goal,
        attentionState: glass.attentionState,
        attentionText: glass.attentionText,
        lastActionAt: glass.lastActionAt,
        lastActionSummary: glass.lastActionSummary,
        secondsSinceLastAction: glass.secondsSinceLastAction,
        stalled: glass.stalled,
        steps: glass.steps,
        lanes: glass.lanes,
        artifacts: glass.artifacts,
        updatedAt: b.updatedAt,
      });
    }
    out.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    return out;
  }

  function getState(requestedTarget) {
    const {
      scopeKey,
      bucket,
      explicitSpaceId,
      explicitTopicId,
      explicitWorkspaceDir,
      includeTopics,
    } = getOrCreateBucket(requestedTarget);
    const isTopicOnlyBucket = isTopicBucketKey(scopeKey) && !explicitWorkspaceDir && !bucket.workspaceDir;
    const wsDir = isTopicOnlyBucket
      ? ""
      : (explicitWorkspaceDir ? resolveTargetWorkspace(explicitWorkspaceDir) : resolveTargetWorkspace(bucket.workspaceDir || undefined));
    const wsKey = normWsKey(wsDir);
    const assembled = [...bucket.assembledMap.values()].sort((a, b) => {
      if (a.id === "glass" && b.id !== "glass") return -1;
      if (b.id === "glass" && a.id !== "glass") return 1;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return String(b.assembledAt).localeCompare(String(a.assembledAt));
    });
    const customCards = [...bucket.customCardsMap.values()]
      .filter((c) => scopeKey !== DEFAULT_SCOPE_KEY || !wsKey || !c.workspaceDir || normWsKey(c.workspaceDir) === wsKey)
      .sort((a, b) => (b.needHuman === a.needHuman ? String(b.updatedAt).localeCompare(String(a.updatedAt)) : (b.needHuman ? 1 : -1)));
    const effectiveSpaceId = explicitSpaceId || bucket.spaceId || "";
    const effectiveTopicId = explicitTopicId || bucket.topicId || "";
    const shouldIncludeTopics = Boolean(includeTopics || (!explicitWorkspaceDir && !explicitSpaceId && !explicitTopicId));
    return {
      ok: true,
      scopeKey,
      ...(effectiveSpaceId ? { spaceId: effectiveSpaceId } : {}),
      ...(effectiveTopicId ? { topicId: effectiveTopicId } : {}),
      ...(bucket.roomId ? { roomId: bucket.roomId } : {}),
      ...(bucket.originHostId ? { originHostId: bucket.originHostId } : {}),
      ...(bucket.originSessionId ? { originSessionId: bucket.originSessionId } : {}),
      ...(bucket.prompt ? { prompt: bucket.prompt, originText: bucket.originText || bucket.prompt } : {}),
      ...(bucket.resultSummary ? { resultSummary: bucket.resultSummary } : {}),
      ...(wsDir ? { workspaceDir: wsDir } : {}),
      assembled,
      customCards,
      catalog: buildCatalog(wsDir || undefined, bucket),
      taskGlass: buildTaskGlass(wsDir || "", bucket),
      ...(shouldIncludeTopics ? { topicTasks: buildTopicTasks() } : {}),
      updatedAt: bucket.updatedAt,
    };
  }

  function applyStepUpdate(taskGlass, rawUpdate) {
    if (!rawUpdate || typeof rawUpdate !== "object" || Array.isArray(rawUpdate)) return false;
    const title = clean(rawUpdate.title || rawUpdate.label, 120);
    if (!title) return false;
    const status = VALID_STEP.has(rawUpdate.status) ? rawUpdate.status : "in_progress";
    const hasDetail = typeof rawUpdate.detail === "string";
    const detail = hasDetail ? clean(rawUpdate.detail, 180) : undefined;
    const hasSec = typeof rawUpdate.elapsedSec === "number" && Number.isFinite(rawUpdate.elapsedSec) && rawUpdate.elapsedSec >= 0;
    const elapsedSec = hasSec ? Math.round(rawUpdate.elapsedSec) : undefined;
    const existingIdx = taskGlass.steps.findIndex((st) => clean(st?.title, 120) === title);
    if (existingIdx >= 0) {
      const prev = taskGlass.steps[existingIdx];
      taskGlass.steps[existingIdx] = {
        ...prev,
        title,
        status,
        ...(hasDetail ? (detail ? { detail } : {}) : (prev.detail ? { detail: prev.detail } : {})),
        ...(hasSec ? { elapsedSec } : (prev.elapsedSec !== undefined ? { elapsedSec: prev.elapsedSec } : {})),
      };
      if (hasDetail && !detail) delete taskGlass.steps[existingIdx].detail;
    } else if (taskGlass.steps.length < 8) {
      taskGlass.steps.push({
        title,
        status,
        ...(detail ? { detail } : {}),
        ...(elapsedSec !== undefined ? { elapsedSec } : {}),
      });
    } else {
      taskGlass.steps[taskGlass.steps.length - 1] = {
        title,
        status,
        ...(detail ? { detail } : {}),
        ...(elapsedSec !== undefined ? { elapsedSec } : {}),
      };
    }
    return true;
  }

  function patchGlass(taskGlass, p, nowIso) {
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
      const cleanedSummary = sanitizeSurfaceSummary(p.lastActionSummary, 160);
      if (cleanedSummary || !p.lastActionSummary.trim()) {
        taskGlass.lastActionSummary = cleanedSummary;
      }
      taskGlass.lastActionAt = toIso(p.lastActionAt, nowIso);
      touched = true;
    } else if (p.lastActionAt) {
      taskGlass.lastActionAt = toIso(p.lastActionAt, nowIso);
      touched = true;
    }
    const s = normSteps(p.steps); if (s !== null) { taskGlass.steps = s; touched = true; }
    if (p.stepUpdate && typeof p.stepUpdate === "object") {
      if (applyStepUpdate(taskGlass, p.stepUpdate)) {
        if (!p.lastActionAt) taskGlass.lastActionAt = nowIso;
        touched = true;
      }
    }
    const l = normLanes(p.lanes, nowIso); if (l !== null) { taskGlass.lanes = l; touched = true; }
    const a = normArtifacts(p.artifacts); if (a !== null) { taskGlass.artifacts = a; touched = true; }
    if (touched && !taskGlass.lastActionAt && taskGlass.attentionState !== "idle") taskGlass.lastActionAt = nowIso;
    return touched;
  }

  function assemble(body = {}) {
    const topicId = clean(body.topicId, 100);
    const spaceId = clean(body.spaceId, 100);
    const scopeTarget = {
      spaceId,
      topicId,
      workspaceDir: typeof body.workspaceDir === "string" ? body.workspaceDir.trim() : "",
    };
    const { scopeKey, bucket } = getOrCreateBucket(scopeTarget);
    const { pinnedSet, assembledMap, customCardsMap, taskGlass } = bucket;
    const nowIso = new Date(nowFn()).toISOString();
    const trigger = VALID_TRIGGER.has(body.trigger) ? body.trigger : "agent";
    const reason = clean(body.reason, 160);
    applyTopicMeta(bucket, body);
    const dismissed = new Set();
    for (const raw of Array.isArray(body.dismiss) ? body.dismiss : []) {
      const id = typeof raw === "string" ? raw.trim() : "";
      if (!isValidModuleId(id)) continue;
      dismissed.add(id);
      if (trigger === "human") { pinnedSet.delete(id); assembledMap.delete(id); }
      else if (!pinnedSet.has(id)) assembledMap.delete(id);
    }
    for (const raw of Array.isArray(body.modules) ? body.modules : []) {
      const id = typeof raw === "string" ? raw.trim() : "";
      if (!isValidModuleId(id)) continue;
      const prev = assembledMap.get(id);
      assembledMap.set(id, { id, pinned: pinnedSet.has(id), trigger, reason: reason || prev?.reason || "", assembledAt: nowIso });
    }
    const hasTopGlassPatch = [
      "goal", "attentionState", "attentionText", "lastActionSummary", "lastActionAt",
      "steps", "stepUpdate", "lanes", "artifacts",
    ].some((k) => body[k] !== undefined);
    const gPatch = body.taskGlass && typeof body.taskGlass === "object"
      ? {
          ...body.taskGlass,
          ...(body.stepUpdate !== undefined && body.taskGlass.stepUpdate === undefined ? { stepUpdate: body.stepUpdate } : {}),
          ...(body.lastActionSummary !== undefined && body.taskGlass.lastActionSummary === undefined ? { lastActionSummary: body.lastActionSummary } : {}),
        }
      : (hasTopGlassPatch ? body : null);
    if (patchGlass(taskGlass, gPatch, nowIso) && !dismissed.has("glass") && taskGlass.attentionState !== "idle" && !assembledMap.has("glass")) {
      assembledMap.set("glass", { id: "glass", pinned: pinnedSet.has("glass"), trigger, reason: reason || taskGlass.goal || "展示当前任务进度", assembledAt: nowIso });
    }
    const reqWs = scopeTarget.workspaceDir || undefined;
    for (const rawId of Array.isArray(body.dismissCards) ? body.dismissCards : []) {
      const cid = typeof rawId === "string" ? rawId.trim() : "";
      if (cid) customCardsMap.delete(cid);
    }
    for (const rawCard of Array.isArray(body.customCards) ? body.customCards : []) {
      const card = normCustomCard(rawCard, nowIso, reqWs || "");
      if (card) {
        customCardsMap.set(card.id, card);
        if (customCardsMap.size > 16) {
          const oldestKey = customCardsMap.keys().next().value;
          if (oldestKey) customCardsMap.delete(oldestKey);
        }
      }
    }
    bucket.updatedAt = nowIso;
    if (trigger === "human" && dismissed.size > 0) savePrefs();
    if (isTopicBucketKey(scopeKey) && !bucket.workspaceDir) saveTopicTasks();
    const snap = getState(scopeTarget.spaceId || scopeTarget.topicId || scopeTarget.workspaceDir ? scopeTarget : undefined);
    emitEvent("surface.updated", snap);
    return snap;
  }

  function setPin(moduleId, pinned, scopeTarget) {
    const id = typeof moduleId === "string" ? moduleId.trim() : "";
    if (!isValidModuleId(id)) throw new Error(`未知的模块标识：${id || "(空)"}`);
    const { bucket } = getOrCreateBucket(scopeTarget);
    const { pinnedSet, assembledMap } = bucket;
    const nowIso = new Date(nowFn()).toISOString();
    const prev = assembledMap.get(id);
    if (pinned) {
      pinnedSet.add(id);
      assembledMap.set(id, { id, pinned: true, trigger: prev?.trigger || "human", reason: prev?.reason || "已固定在桌面", assembledAt: prev?.assembledAt || nowIso });
    } else {
      pinnedSet.delete(id);
      if (prev) assembledMap.set(id, { ...prev, pinned: false });
    }
    bucket.updatedAt = nowIso;
    savePrefs();
    const snap = getState(scopeTarget);
    emitEvent("surface.updated", snap);
    return snap;
  }

  function recordAutoPulse(pulse = {}) {
    if (!pulse || typeof pulse !== "object") return getState();
    const topicId = clean(pulse.topicId, 100);
    const scopeTarget = {
      spaceId: clean(pulse.spaceId, 100),
      topicId,
      workspaceDir: typeof pulse.workspaceDir === "string" ? pulse.workspaceDir.trim() : "",
    };
    const { scopeKey, bucket } = getOrCreateBucket(scopeTarget);
    const { pinnedSet, assembledMap, taskGlass } = bucket;
    const nowIso = new Date(nowFn()).toISOString();
    applyTopicMeta(bucket, pulse);
    const rawSummary = clean(pulse.actionSummary, 160);
    const summary = sanitizeSurfaceSummary(rawSummary, 160);
    const autoMod = typeof pulse.autoModule === "string" ? pulse.autoModule.trim() : "";
    const reason = sanitizeSurfaceSummary(pulse.reason, 160) || summary;
    if (autoMod && isValidModuleId(autoMod)) {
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
    else if (rawSummary) { taskGlass.lastActionAt = toIso(pulse.at, nowIso); }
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
    bucket.updatedAt = nowIso;
    if (isTopicBucketKey(scopeKey) && !bucket.workspaceDir) saveTopicTasks();
    const snap = getState(scopeTarget.spaceId || scopeTarget.topicId || scopeTarget.workspaceDir ? scopeTarget : undefined);
    emitEvent("surface.updated", snap);
    return snap;
  }

  function listSpaceStates() {
    const out = {};
    for (const [scopeKey, b] of buckets.entries()) {
      out[scopeKey] = getState(scopeKey === DEFAULT_SCOPE_KEY ? undefined : { spaceId: b.spaceId, topicId: b.topicId, workspaceDir: b.workspaceDir });
    }
    return out;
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
  const parseQueryScope = (req) => {
    try {
      const sp = new URL(req?.url || "/", "http://127.0.0.1").searchParams;
      const workspaceDir = sp.get("workspaceDir")?.trim() || "";
      const spaceId = sp.get("spaceId")?.trim() || "";
      const topicId = sp.get("topicId")?.trim() || "";
      const includeTopicsRaw = sp.get("includeTopics")?.trim() || "";
      const includeTopics = includeTopicsRaw === "1" || includeTopicsRaw === "true";
      return (workspaceDir || spaceId || topicId || includeTopics)
        ? { workspaceDir, spaceId, topicId, includeTopics }
        : undefined;
    } catch {
      return undefined;
    }
  };
  const disposers = [
    reg("/api/exoskeleton/surface/state", "GET", (req, res) => sendJson(res, 200, getState(parseQueryScope(req)))),
    reg("/api/exoskeleton/surface/assemble", "POST", async (req, res) => {
      const b = await readJsonBody(req);
      const qScope = parseQueryScope(req);
      sendJson(res, 200, assemble({
        ...(qScope || {}),
        ...b,
      }));
    }),
    reg("/api/exoskeleton/surface/pin", "POST", async (req, res) => {
      const b = await readJsonBody(req);
      const qScope = parseQueryScope(req);
      const scope = (b.spaceId || b.topicId || b.workspaceDir || qScope)
        ? {
            spaceId: b.spaceId || qScope?.spaceId || "",
            topicId: b.topicId || qScope?.topicId || "",
            workspaceDir: b.workspaceDir || qScope?.workspaceDir || "",
          }
        : undefined;
      sendJson(res, 200, setPin(b.moduleId, b.pinned, scope));
    }),
    reg("/api/exoskeleton/surface/pulse", "POST", async (req, res) => {
      const b = await readJsonBody(req);
      const qScope = parseQueryScope(req);
      sendJson(res, 200, recordAutoPulse({ ...(qScope || {}), ...b }));
    }),
  ];
  return { getState, assemble, setPin, recordAutoPulse, listSpaceStates, dispose() { while (disposers.length) { try { disposers.pop()?.(); } catch {} } } };
}
