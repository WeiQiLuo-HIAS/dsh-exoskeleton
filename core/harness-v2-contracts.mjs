/**
 * Exoskeleton & ShellMind Harness v2 — Master Cross-Platform Framework Contracts
 *
 * Single source of truth shared between desktop (dsh-workbench-v2) and mobile (ShellMind).
 * Philosophy:
 *   1. Eliminate wrong paths instead of stacking defensive state machines.
 *   2. Dual-speed group chat (main timeline + explicit threadId collapsible threads) from one record.
 *   3. Honest 3-state live feedback (waiting / working / replied, plus offline) and explicit delivery channel.
 *   4. Version-locked citations (refVersionId) bound at action time so v2 approval never drifts to v4.
 *   5. Two-tier mobile access (standard inline approval / DSH-style full_access) + natural-language intent bridge.
 *   6. Local view state stays local (scroll, draft, expanded threads); cross-device syncs only canonical IDs & decisions.
 */

export const HARNESS_V2_PROTOCOL = "exo.harness.v2";

export const SPACE_KINDS = Object.freeze({
  DIRECT_LOCAL: "direct_local",
  DIRECT_HOST: "direct_host",
  PROJECT_ROOM: "project_room",
  GLOBAL_ROOM: "global_room",
});

export const MESSAGE_VISIBILITY = Object.freeze({
  MAIN: "main",
  THREAD: "thread",
});

export const LIVE_STATES = Object.freeze({
  WAITING: "waiting",
  WORKING: "working",
  REPLIED: "replied",
  OFFLINE: "offline",
});

export const DELIVERY_CHANNELS = Object.freeze({
  DIRECT_AS_USER: "direct_as_user",
  FALLBACK_PLAIN: "fallback_plain",
  QUEUED_NOTIFY: "queued_notify",
  FAILED: "failed",
});

export const ACCESS_MODES = Object.freeze({
  STANDARD: "standard",
  FULL_ACCESS: "full_access",
});

export const INLINE_APPROVAL_DECISIONS = Object.freeze({
  ALLOW_ONCE: "allow_once",
  DENY: "deny",
});

export const HARNESS_V2_ROUTES = Object.freeze({
  SESSIONS_OVERVIEW: "/api/exoskeleton/mobile/sessions/overview",
  ROOM_TIMELINE_V2: "/api/exoskeleton/room/timeline-v2",
  ROOM_CATCHUP: "/api/exoskeleton/room/catchup",
  SESSION_MEDIA: "/api/exoskeleton/mobile/session-media",
  MOBILE_DELEGATE: "/api/exoskeleton/mobile/delegate-session",
});

/**
 * Five mutually exclusive framework slices (Antigravity builds skeletons + contracts,
 * Codex spawns one subagent per completed framework to fill production implementation + tests).
 */
export const FRAMEWORK_REGISTRY = Object.freeze([
  {
    id: "F1",
    repo: "dsh-workbench-v2",
    title: "桌面端双速度群聊、全宿主活跃汇总、按需3句速览与蓝图防降级轮转备份框架",
    ownedFiles: [
      "daemon/room-thread-contract.mjs",
      "daemon/room-summary-route.mjs",
      "parts/blueprint-board/blueprint-backup.ts",
      "daemon/room-thread-contract.test.mjs",
    ],
  },
  {
    id: "F2",
    repo: "ShellMind",
    title: "手机端双档权限（标准行内审批 + DSH 同款完全访问）与离机副屏分阶段自恢复框架",
    ownedFiles: [
      "app/src/main/java/io/github/shellmind/AccessPolicyManager.java",
      "app/src/main/java/io/github/shellmind/BgDisplayRecoveryEngine.java",
      "app/src/test/java/io/github/shellmind/AccessPolicyAndBgRecoveryTest.java",
    ],
  },
  {
    id: "F3",
    repo: "ShellMind",
    title: "手机端无壁垒实用本地工具集与大白话自然语言跨端直调框架",
    ownedFiles: [
      "app/src/main/java/io/github/shellmind/LocalUtilityToolPack.java",
      "app/src/main/java/io/github/shellmind/NaturalIntentBridge.java",
      "app/src/test/java/io/github/shellmind/LocalUtilityAndIntentBridgeTest.java",
    ],
  },
  {
    id: "F4",
    repo: "ShellMind",
    title: "手机端单一主画布、统一侧栏、极简顶栏与双速度群聊交互新壳框架",
    ownedFiles: [
      "app/src/main/java/io/github/shellmind/UnifiedHarnessShellController.java",
      "app/src/main/java/io/github/shellmind/UnifiedSessionDrawerController.java",
      "app/src/main/java/io/github/shellmind/DualSpeedGroupTimelineView.java",
      "app/src/test/java/io/github/shellmind/UnifiedHarnessShellTest.java",
    ],
  },
  {
    id: "F5",
    repo: "dsh-workbench-v2",
    title: "桌面端轻外壳双速度群聊渲染与宽屏右侧按需展开框架",
    ownedFiles: [
      "daemon/cockpit-client/25-dual-speed-room.js",
      "daemon/cockpit-client/26-right-drawer-inspector.js",
      "daemon/dual-speed-room-ui.test.mjs",
    ],
  },
]);

function cleanStr(v, maxLen = 4096) {
  if (typeof v !== "string") return "";
  const s = v.trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

/**
 * Normalize a dual-speed group message from any raw record while enforcing invariants:
 * - Human messages, deliverables/attachments, blockers, decisions, and reversals always surface on "main".
 * - Explicit threadId groups follow-up AI discussion with zero guesswork clustering.
 * - refVersionId locks citations/approvals to the exact viewed artifact version.
 */
export function normalizeDualSpeedMessage(raw = {}) {
  const id = cleanStr(raw.id, 128);
  const role = cleanStr(raw.role, 32) || "assistant";
  const threadId = cleanStr(raw.threadId, 128);
  const refMessageId = cleanStr(raw.refMessageId, 128);
  const refVersionId = cleanStr(raw.refVersionId, 128);
  const text = typeof raw.text === "string" ? raw.text : "";
  const attachments = Array.isArray(raw.attachments) ? raw.attachments : [];
  const highlightsMain =
    role === "user" ||
    role === "human" ||
    Boolean(raw.isDecision || raw.isBlocker || raw.isReversal || raw.isDeliverable) ||
    attachments.length > 0;

  let visibility =
    raw.visibility === MESSAGE_VISIBILITY.THREAD
      ? MESSAGE_VISIBILITY.THREAD
      : MESSAGE_VISIBILITY.MAIN;
  if (highlightsMain || !threadId) {
    visibility = MESSAGE_VISIBILITY.MAIN;
  }

  const liveState = Object.values(LIVE_STATES).includes(raw.liveState)
    ? raw.liveState
    : LIVE_STATES.REPLIED;

  const deliveryChannel = Object.values(DELIVERY_CHANNELS).includes(raw.deliveryChannel)
    ? raw.deliveryChannel
    : undefined;

  return {
    id,
    roomId: cleanStr(raw.roomId, 128),
    spaceKind: Object.values(SPACE_KINDS).includes(raw.spaceKind)
      ? raw.spaceKind
      : SPACE_KINDS.PROJECT_ROOM,
    role,
    actor: cleanStr(raw.actor, 64),
    sessionId: cleanStr(raw.sessionId, 128),
    text,
    createdAt: cleanStr(raw.createdAt, 64) || new Date().toISOString(),
    visibility,
    ...(threadId ? { threadId } : {}),
    ...(refMessageId ? { refMessageId } : {}),
    ...(refVersionId ? { refVersionId } : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
    liveState,
    ...(deliveryChannel ? { deliveryChannel } : {}),
  };
}

/**
 * Normalize an on-demand 3-line catchup brief returned when a user returns after being away.
 */
export function normalizeCatchupBrief(raw = {}) {
  const bullets = Array.isArray(raw.bullets)
    ? raw.bullets
        .slice(0, 3)
        .map((b) => ({
          kind: cleanStr(b?.kind, 32) || "update", // decision | deliverable | blocker | update
          text: cleanStr(b?.text, 240),
          ...(cleanStr(b?.targetMessageId, 128) ? { targetMessageId: cleanStr(b.targetMessageId, 128) } : {}),
          ...(cleanStr(b?.targetVersionId, 128) ? { targetVersionId: cleanStr(b.targetVersionId, 128) } : {}),
          ...(cleanStr(b?.threadId, 128) ? { threadId: cleanStr(b.threadId, 128) } : {}),
        }))
        .filter((b) => b.text.length > 0)
    : [];

  return {
    ok: raw.ok !== false,
    roomId: cleanStr(raw.roomId, 128),
    sinceMessageId: cleanStr(raw.sinceMessageId, 128),
    source: cleanStr(raw.source, 32) || "deterministic", // "flash_model" | "deterministic"
    generatedAt: cleanStr(raw.generatedAt, 64) || new Date().toISOString(),
    bullets,
  };
}
