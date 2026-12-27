/**
 * Orthogonal Unified Room Model & Zero-Noise Event-Driven Projection (`daemon/unified-room-projection.mjs`).
 *
 * Rejects rigid coupling like `members === 1 && transport === "local"`.
 * Models a room along five orthogonal dimensions:
 *   1. `roomId`          — stable room identifier
 *   2. `members`         — memberId, displayName, joinedAt, activeWindow
 *   3. `bindings`        — deviceId, hostId, sessionId, generation, allowExternalAllWake (default false)
 *   4. `transports`      — independent mounts: `local` | `unified-relay` | `im-bridge`,
 *                          each carrying an explicit trust label:
 *                          `native_e2ee` | `opaque_transport` | `plaintext_im_bridge`
 *   5. `visibilityScope` — `local_private` | `shared_room` (private history never auto-leaks;
 *                          inviting collaborators defaults to "from_here" with optional selected
 *                          history or current decisions)
 *
 * Also defines:
 * - Idempotent `(roomId, eventId)` event merging with per-source monotonic `seq` ordering.
 * - Strict 5-state delivery evidence model (`fetched`, `dispatched`, `read_confirmed`, `replied`, `verified`).
 * - Zero-noise event-driven board projection `shouldSurfaceBoard(projection)`: headcount alone
 *   never surfaces the board; only real active tasks / WIP>3 / stale or conflicting PRs / active stop do.
 */

export const DELIVERY_EVIDENCE_STATES = Object.freeze([
  "fetched",
  "dispatched",
  "read_confirmed",
  "replied",
  "verified",
]);

export const DELIVERY_STATE_RANK = Object.freeze({
  fetched: 1,
  dispatched: 2,
  read_confirmed: 3,
  replied: 4,
  verified: 5,
});

export const DELIVERY_STATE_LABELS = Object.freeze({
  fetched: "已取回",
  dispatched: "已送达待读",
  read_confirmed: "目标已签收",
  replied: "已回复",
  verified: "已同版验收",
  failed: "唤醒失败待补发",
  blocked_external_all: "已拦截外部全员唤醒",
  stopped: "已急停拦截",
  hop_limit: "已达接力上限",
  interrupted: "已请求中断",
  interrupt_unsupported: "宿主暂不支持远程中断",
});

export const TRANSPORT_KINDS = Object.freeze(["local", "unified-relay", "im-bridge"]);
export const TRUST_MODES = Object.freeze(["native_e2ee", "opaque_transport", "plaintext_im_bridge"]);
export const TRUST_MODE_LABELS = Object.freeze({
  native_e2ee: "端到端加密（中继仅见密文）",
  opaque_transport: "本地不透明存储（仅本机可读）",
  plaintext_im_bridge: "外部明文 IM 桥接（请勿发密钥）",
});

export const VISIBILITY_SCOPES = Object.freeze(["local_private", "shared_room"]);
export const COLLAB_HISTORY_MODES = Object.freeze(["from_here", "selected_history", "current_decisions"]);

function cleanStr(v, max = 200) {
  if (typeof v !== "string") return "";
  return v.trim().replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").slice(0, max);
}

export function makeDeliveryDedupeKey({ eventId, bindingId, generation = 1 }) {
  const eid = cleanStr(String(eventId || ""), 128);
  const bid = cleanStr(String(bindingId || ""), 80);
  const gen = Math.max(1, Number.parseInt(generation, 10) || 1);
  return `${eid}::${bid}::g${gen}`;
}

export function normalizeTransport(raw, index = 0) {
  if (!raw) return null;
  if (typeof raw === "string") {
    return normalizeTransport({ kind: raw }, index);
  }
  const rawKind = cleanStr(raw.kind || raw.mode || "local", 40).toLowerCase();
  let kind = "local";
  if (rawKind === "unified-relay" || rawKind === "cloud_e2ee" || rawKind === "relay") {
    kind = "unified-relay";
  } else if (rawKind === "im-bridge" || rawKind === "qq_bridge" || rawKind === "onebot-qq") {
    kind = "im-bridge";
  }

  let trustMode = cleanStr(raw.trustMode || "", 40);
  if (!TRUST_MODES.includes(trustMode)) {
    trustMode = kind === "unified-relay"
      ? "native_e2ee"
      : kind === "im-bridge"
        ? "plaintext_im_bridge"
        : "opaque_transport";
  }

  return {
    transportId: cleanStr(raw.transportId || `${kind}-${index + 1}`, 80),
    kind,
    trustMode,
    trustLabel: TRUST_MODE_LABELS[trustMode] || trustMode,
    enabled: raw.enabled !== false,
    endpoint: cleanStr(raw.endpoint || raw.relayUrl || raw.oneBotHttpUrl || "", 300),
    externalRoomId: cleanStr(raw.externalRoomId || raw.qqGroupId || "", 80),
    adapterId: cleanStr(raw.adapterId || (kind === "im-bridge" ? "onebot-qq" : kind), 60),
    ...(raw.legacyMode ? { legacyMode: cleanStr(raw.legacyMode, 40) } : {}),
  };
}

export function normalizeRoomTransports(room = {}) {
  if (Array.isArray(room.transports) && room.transports.length > 0) {
    return room.transports
      .map((t, i) => normalizeTransport(t, i))
      .filter(Boolean);
  }
  const mode = cleanStr(room.mode || "local", 40).toLowerCase();
  if (mode === "cloud_e2ee" || mode === "unified-relay") {
    return [
      normalizeTransport({
        transportId: "unified-relay-primary",
        kind: "unified-relay",
        trustMode: "native_e2ee",
        endpoint: room.relayUrl || "",
        legacyMode: "cloud_e2ee",
      }, 0),
    ];
  }
  if (mode === "qq_bridge" || mode === "im-bridge") {
    return [
      normalizeTransport({
        transportId: "im-bridge-primary",
        kind: "im-bridge",
        trustMode: "plaintext_im_bridge",
        endpoint: room.oneBotHttpUrl || "",
        externalRoomId: room.qqGroupId || "",
        adapterId: "onebot-qq",
        legacyMode: "qq_bridge",
      }, 0),
    ];
  }
  return [
    normalizeTransport({
      transportId: "local-primary",
      kind: "local",
      trustMode: "opaque_transport",
      legacyMode: "local",
    }, 0),
  ];
}

export function normalizeVisibilityScope(room = {}, transports = []) {
  const explicit = cleanStr(room.visibilityScope || "", 40);
  const hasRemoteTransport = transports.some((t) => t && t.enabled !== false && t.kind !== "local");
  const visibilityScope = VISIBILITY_SCOPES.includes(explicit)
    ? explicit
    : (hasRemoteTransport ? "shared_room" : "local_private");

  const rawPolicy = room.sharingPolicy && typeof room.sharingPolicy === "object" ? room.sharingPolicy : {};
  const historyMode = COLLAB_HISTORY_MODES.includes(rawPolicy.defaultHistoryMode)
    ? rawPolicy.defaultHistoryMode
    : "from_here";

  return {
    visibilityScope,
    sharingPolicy: {
      defaultHistoryMode: historyMode,
      shareFromSeq: Number.isSafeInteger(rawPolicy.shareFromSeq) && rawPolicy.shareFromSeq >= 0
        ? rawPolicy.shareFromSeq
        : 0,
      includedEventIds: Array.isArray(rawPolicy.includedEventIds)
        ? [...new Set(rawPolicy.includedEventIds.map((id) => cleanStr(String(id || ""), 128)).filter(Boolean))]
        : [],
      includeCurrentDecisions: rawPolicy.includeCurrentDecisions === true,
      privateHistoryDefaultIsolated: true,
      cryptographicBoundary: cleanStr(rawPolicy.cryptographicBoundary || "", 64)
        || (visibilityScope === "shared_room" ? "new_key_fresh_segment" : "local_private_key"),
      ...(rawPolicy.originPrivateRoomId ? { originPrivateRoomId: cleanStr(rawPolicy.originPrivateRoomId, 80) } : {}),
      ...(rawPolicy.keyRotatedAt ? { keyRotatedAt: cleanStr(rawPolicy.keyRotatedAt, 64) } : {}),
      ...(rawPolicy.prototypeVersionRef ? { prototypeVersionRef: cleanStr(rawPolicy.prototypeVersionRef, 120) } : {}),
    },
  };
}

/**
 * Cryptographic boundary guard for upgrading a private room to a shared collaborative room.
 * NEVER reuse the old room's key, token, or roomId (and never rely on client-side UI hiding
 * to protect old private history).
 */
export function assertFreshSharedKey({
  previousRoomKey = "",
  nextRoomKey = "",
  previousRoomToken = "",
  nextRoomToken = "",
  previousRoomId = "",
  nextRoomId = "",
} = {}) {
  const prevKey = cleanStr(String(previousRoomKey || ""), 256);
  const newKey = cleanStr(String(nextRoomKey || ""), 256);
  const prevToken = cleanStr(String(previousRoomToken || ""), 256);
  const newToken = cleanStr(String(nextRoomToken || ""), 256);
  const prevId = cleanStr(String(previousRoomId || ""), 128);
  const newId = cleanStr(String(nextRoomId || ""), 128);

  if (!newKey) throw new Error("共享房间升级必须生成全新 32 字节加密密钥");
  if (prevKey && prevKey === newKey) {
    throw new Error("安全拦截：严禁复用旧私密群密钥邀请新队友，必须生成全新共享房间密钥");
  }
  if (prevToken && newToken && prevToken === newToken) {
    throw new Error("安全拦截：严禁复用旧私密群访问口令，必须签发全新共享口令");
  }
  if (prevId && newId && prevId === newId) {
    throw new Error("安全拦截：私密群拉人协作必须切出全新共享房间段，禁止把旧私密日志直接暴露给新成员");
  }
  return { ok: true, oldKeyShared: false, cryptographicBoundary: "new_key_fresh_segment" };
}

/**
 * Builds a deterministic, least-privilege payload plan when upgrading a private room into
 * a freshly-keyed shared collaborative segment.
 * By default (`from_here`), ZERO prior private chat messages are copied.
 * Only explicitly checked `selectedEventIds`, explicit `handoffSummary`, `prototypeVersionRef`,
 * or opted-in `includeCurrentDecisions` are materialized into the new encrypted segment.
 */
export function createSharedUpgradePlan({
  sourceRoom = {},
  sourceEvents = [],
  nextCredentials = {},
  historyMode = "from_here",
  selectedEventIds = [],
  handoffSummary = "",
  prototypeVersionRef = "",
  includeCurrentDecisions = false,
} = {}) {
  assertFreshSharedKey({
    previousRoomKey: sourceRoom.roomKey,
    nextRoomKey: nextCredentials.roomKey,
    previousRoomToken: sourceRoom.roomToken,
    nextRoomToken: nextCredentials.roomToken,
    previousRoomId: sourceRoom.roomId,
    nextRoomId: nextCredentials.roomId,
  });

  const safeMode = COLLAB_HISTORY_MODES.includes(historyMode) ? historyMode : "from_here";
  const selectedSet = new Set(
    Array.isArray(selectedEventIds)
      ? selectedEventIds.map((id) => cleanStr(String(id || ""), 128)).filter(Boolean)
      : [],
  );
  const cleanSummary = cleanStr(handoffSummary, 4000);
  const cleanProtoRef = cleanStr(prototypeVersionRef, 120);
  const allowDecisions = includeCurrentDecisions === true || safeMode === "current_decisions";

  const chatLikeEvents = (sourceEvents || []).filter((ev) => ev && ["chat", "ai_reply"].includes(ev.kind));
  const carriedEvents = [];
  for (const ev of sourceEvents || []) {
    if (!ev || typeof ev !== "object") continue;
    if (ev.visibilityScope === "local_private") continue;
    if (selectedSet.has(ev.eventId)) {
      carriedEvents.push({
        sourceEventId: ev.eventId,
        sourceSeq: ev.seq,
        kind: ev.kind,
        senderName: cleanStr(ev.senderName || "", 80),
        senderKind: ev.senderKind === "ai" ? "ai" : "human",
        at: ev.at || "",
        text: cleanStr(String(ev.payload?.text || ev.payload?.summary || ""), 8000),
      });
      continue;
    }
    if (allowDecisions && ["task", "pr", "review"].includes(ev.kind)) {
      carriedEvents.push({
        sourceEventId: ev.eventId,
        sourceSeq: ev.seq,
        kind: ev.kind,
        senderName: cleanStr(ev.senderName || "", 80),
        senderKind: ev.senderKind === "ai" ? "ai" : "human",
        at: ev.at || "",
        payload: ev.payload || {},
      });
    }
  }

  const carriedIds = new Set(carriedEvents.map((x) => x.sourceEventId));
  const excludedPrivateEventCount = chatLikeEvents.filter((ev) => !carriedIds.has(ev.eventId)).length;
  const cutoverAt = new Date().toISOString();

  return {
    sourceRoomId: cleanStr(sourceRoom.roomId || "", 80),
    sharedRoomId: cleanStr(nextCredentials.roomId || "", 80),
    oldKeyShared: false,
    cryptographicBoundary: "new_key_fresh_segment",
    historyMode: safeMode,
    handoffSummary: cleanSummary,
    prototypeVersionRef: cleanProtoRef,
    carriedEvents,
    excludedPrivateEventCount,
    cutoverAt,
    sharingPolicy: {
      defaultHistoryMode: safeMode,
      shareFromSeq: 0,
      includedEventIds: [...carriedIds],
      includeCurrentDecisions: allowDecisions,
      privateHistoryDefaultIsolated: true,
      cryptographicBoundary: "new_key_fresh_segment",
      originPrivateRoomId: cleanStr(sourceRoom.roomId || "", 80),
      keyRotatedAt: cutoverAt,
      ...(cleanProtoRef ? { prototypeVersionRef: cleanProtoRef } : {}),
    },
  };
}

export function normalizeBinding(raw = {}, { fallbackDeviceId = "local-device", fallbackOwnerMemberId = "" } = {}) {
  const generation = Math.max(1, Number.parseInt(raw.generation, 10) || 1);
  const lastDeliveredSeq = Number.isSafeInteger(raw.lastDeliveredSeq) && raw.lastDeliveredSeq >= 0
    ? raw.lastDeliveredSeq
    : (Number.isSafeInteger(raw.lastTriggeredSeq) && raw.lastTriggeredSeq >= 0 ? raw.lastTriggeredSeq : 0);
  const ackedSeq = Number.isSafeInteger(raw.ackedSeq) && raw.ackedSeq >= 0 ? raw.ackedSeq : 0;
  const pendingWake = Array.isArray(raw.pendingWake) ? raw.pendingWake : [];
  return {
    bindingId: cleanStr(raw.bindingId || "", 80),
    deviceId: cleanStr(raw.deviceId || "", 80) || fallbackDeviceId,
    ownerMemberId: cleanStr(raw.ownerMemberId || "", 80) || fallbackOwnerMemberId,
    hostId: cleanStr(raw.hostId || "", 40).toLowerCase(),
    sessionId: cleanStr(raw.sessionId || "", 120),
    alias: cleanStr(raw.alias || "", 40),
    workspaceDir: cleanStr(raw.workspaceDir || "", 400),
    projectName: cleanStr(raw.projectName || "", 80),
    title: cleanStr(raw.title || "", 120),
    generation,
    autoWake: raw.autoWake !== false,
    allowExternalAllWake: raw.allowExternalAllWake === true,
    lastDeliveredSeq,
    lastTriggeredSeq: lastDeliveredSeq,
    ackedSeq,
    pendingWakeCount: pendingWake.length,
    pendingWake,
  };
}

export function classifyDeliveryEvidence(receipt = {}) {
  if (!receipt || typeof receipt !== "object") {
    return { state: "fetched", readConfirmed: false, label: DELIVERY_STATE_LABELS.fetched };
  }
  if (receipt.ok === false || receipt.status === "failed" || receipt.deliveryState === "failed") {
    return { state: "failed", readConfirmed: false, label: DELIVERY_STATE_LABELS.failed };
  }
  const explicitState = cleanStr(receipt.deliveryState || "", 40);
  if (explicitState === "verified" || receipt.verified === true) {
    return { state: "verified", readConfirmed: true, label: DELIVERY_STATE_LABELS.verified };
  }
  if (
    explicitState === "replied"
    || receipt.replied === true
    || receipt.deliveryStatus === "replied"
    || (receipt.completed === true && typeof receipt.reply === "string" && receipt.reply.trim().length > 0)
  ) {
    return { state: "replied", readConfirmed: true, label: DELIVERY_STATE_LABELS.replied };
  }

  const wakeState = cleanStr(receipt.wake?.state || receipt.wakeState || "", 40).toLowerCase();
  const wakeReason = cleanStr(receipt.wake?.reason || receipt.wakeReason || "", 80).toLowerCase();
  const deliveryStatus = cleanStr(receipt.deliveryStatus || "", 60).toLowerCase();
  const isUnconfirmedTransport = Boolean(
    receipt.queued === true
    || ["unknown", "unavailable", "rejected", "queued", "queued_warning", "accepted", "dispatched", "spawned"].includes(wakeState)
    || wakeReason === "exec_resume_started"
    || deliveryStatus === "queued_for_hook_inject"
    || deliveryStatus === "queued_codex"
    || deliveryStatus === "dispatched",
  );

  if (
    !isUnconfirmedTransport
    && (
      explicitState === "read_confirmed"
      || receipt.readConfirmed === true
      || receipt.acknowledged === true
      || Boolean(receipt.ackedAt && cleanStr(receipt.ackEvidence || receipt.ackSummary || "", 200))
    )
  ) {
    return { state: "read_confirmed", readConfirmed: true, label: DELIVERY_STATE_LABELS.read_confirmed };
  }

  if (
    explicitState === "dispatched"
    || receipt.ok === true
    || Boolean(receipt.deliveryId)
    || receipt.queued === true
    || Boolean(wakeState)
  ) {
    return { state: "dispatched", readConfirmed: false, label: DELIVERY_STATE_LABELS.dispatched };
  }

  return { state: "fetched", readConfirmed: false, label: DELIVERY_STATE_LABELS.fetched };
}

export function upgradeDeliveryState(prevState, nextState) {
  const prevRank = DELIVERY_STATE_RANK[prevState] || 0;
  const nextRank = DELIVERY_STATE_RANK[nextState] || 0;
  if (nextRank === 0) return prevRank > 0 ? prevState : (nextState || "fetched");
  return nextRank >= prevRank ? nextState : prevState;
}

/**
 * Idempotent merge by `(roomId, eventId)`.
 * `seq` is only guaranteed monotonic within its own origin/source (`sourceId`);
 * cross-source events are merged without dropping colliding `seq` values.
 */
export function mergeUnifiedEvents(existingEvents = [], incomingEvents = [], { roomId = "" } = {}) {
  const byKey = new Map();
  let addedCount = 0;

  const upsert = (ev, countAsAdded) => {
    if (!ev || typeof ev !== "object") return;
    const eid = cleanStr(ev.eventId || "", 128);
    if (!eid) return;
    const rid = cleanStr(ev.roomId || roomId || "", 80);
    const key = `${rid}::${eid}`;
    if (byKey.has(key)) return;
    const sourceId = cleanStr(ev.sourceId || ev.origin || (rid ? `room:${rid}` : "default"), 80);
    byKey.set(key, {
      ...ev,
      roomId: rid || ev.roomId || "",
      sourceId,
    });
    if (countAsAdded) addedCount += 1;
  };

  for (const ev of existingEvents || []) upsert(ev, false);
  for (const ev of incomingEvents || []) upsert(ev, true);

  const merged = [...byKey.values()].sort((a, b) => {
    const srcA = a.sourceId || "";
    const srcB = b.sourceId || "";
    if (srcA === srcB) {
      const seqDiff = (Number(a.seq) || 0) - (Number(b.seq) || 0);
      if (seqDiff !== 0) return seqDiff;
    }
    const atA = String(a.at || "");
    const atB = String(b.at || "");
    if (atA && atB && atA !== atB) return atA.localeCompare(atB);
    const seqDiff = (Number(a.seq) || 0) - (Number(b.seq) || 0);
    if (seqDiff !== 0) return seqDiff;
    return String(a.eventId || "").localeCompare(String(b.eventId || ""));
  });

  const highestSeqBySource = {};
  for (const ev of merged) {
    const src = ev.sourceId || "default";
    const s = Number(ev.seq) || 0;
    if (!highestSeqBySource[src] || s > highestSeqBySource[src]) {
      highestSeqBySource[src] = s;
    }
  }

  return { events: merged, addedCount, highestSeqBySource };
}

export function selectShareableEvents(events = [], { visibilityScope = "local_private", sharingPolicy = {} } = {}) {
  if (visibilityScope === "local_private") return [];
  const mode = COLLAB_HISTORY_MODES.includes(sharingPolicy.defaultHistoryMode)
    ? sharingPolicy.defaultHistoryMode
    : "from_here";
  const shareFromSeq = Number.isSafeInteger(sharingPolicy.shareFromSeq) ? sharingPolicy.shareFromSeq : 0;
  const selectedIds = new Set(Array.isArray(sharingPolicy.includedEventIds) ? sharingPolicy.includedEventIds : []);
  const includeDecisions = sharingPolicy.includeCurrentDecisions === true || mode === "current_decisions";

  return (events || []).filter((ev) => {
    if (!ev || typeof ev !== "object") return false;
    if (ev.visibilityScope === "local_private") return false;
    if ((Number(ev.seq) || 0) > shareFromSeq) return true;
    if (selectedIds.has(ev.eventId)) return true;
    if (includeDecisions && (["task", "pr", "review"].includes(ev.kind) || ev.payload?.decision === true)) {
      return true;
    }
    return false;
  });
}

export function projectUnifiedBoard(events = []) {
  const membersMap = new Map();
  const tasksMap = new Map();
  const prsMap = new Map();
  const deliveryMap = new Map();
  let stoppedSeq = 0;
  let lastHumanChatSeqAfterStop = 0;
  let lastStopEvent = null;

  for (const ev of events || []) {
    if (!ev || typeof ev !== "object") continue;
    const p = ev.payload || {};
    const seq = Number(ev.seq) || 0;

    if (ev.kind === "stop") {
      if (seq >= stoppedSeq) {
        stoppedSeq = seq;
        lastStopEvent = {
          eventId: ev.eventId,
          seq,
          senderName: ev.senderName || "",
          reason: cleanStr(p.text || p.reason || "", 200),
          at: ev.at || "",
        };
      }
      continue;
    }

    if (ev.kind === "chat" && ev.senderKind === "human" && seq > stoppedSeq) {
      lastHumanChatSeqAfterStop = Math.max(lastHumanChatSeqAfterStop, seq);
    }

    if (ev.kind === "member") {
      const mid = cleanStr(p.memberId || ev.senderId, 80);
      if (mid) {
        const prev = membersMap.get(mid);
        const joinedAt = prev?.joinedAt || cleanStr(p.joinedAt || ev.at || "", 64);
        const leftAt = cleanStr(p.leftAt || "", 64) || null;
        membersMap.set(mid, {
          memberId: mid,
          displayName: cleanStr(p.displayName || ev.senderName, 80) || mid,
          joinedAt,
          activeWindow: {
            from: joinedAt,
            to: leftAt,
            active: !leftAt,
          },
          ais: Array.isArray(p.ais)
            ? p.ais.map((a) => ({
                bindingId: cleanStr(a?.bindingId, 80),
                alias: cleanStr(a?.alias, 40),
                hostId: cleanStr(a?.hostId, 40),
                projectName: cleanStr(a?.projectName, 80),
                autoWake: a?.autoWake !== false,
                allowExternalAllWake: a?.allowExternalAllWake === true,
                generation: Math.max(1, Number.parseInt(a?.generation, 10) || 1),
              })).filter((a) => a.alias)
            : (prev?.ais || []),
          updatedAt: ev.at || prev?.updatedAt || "",
        });
      }
      continue;
    }

    if (ev.kind === "delivery") {
      const key = makeDeliveryDedupeKey({
        eventId: p.targetEventId || ev.eventId,
        bindingId: p.bindingId || ev.senderId,
        generation: p.bindingGeneration || 1,
      });
      const prev = deliveryMap.get(key);
      const classified = classifyDeliveryEvidence(p);
      const nextState = prev ? upgradeDeliveryState(prev.state, classified.state) : classified.state;
      deliveryMap.set(key, {
        ...(prev || {}),
        eventId: cleanStr(p.targetEventId || ev.eventId, 128),
        bindingId: cleanStr(p.bindingId || ev.senderId, 80),
        bindingGeneration: Math.max(1, Number.parseInt(p.bindingGeneration, 10) || 1),
        deliveryId: cleanStr(p.deliveryId || prev?.deliveryId || "", 120),
        state: nextState,
        readConfirmed: nextState === "read_confirmed" || nextState === "replied" || nextState === "verified",
        label: DELIVERY_STATE_LABELS[nextState] || nextState,
        summary: cleanStr(p.summary || p.ackEvidence || prev?.summary || "", 400),
        at: ev.at || prev?.at || "",
      });
      continue;
    }

    if (ev.kind === "task") {
      const tid = cleanStr(p.taskId || ev.eventId, 80);
      const prev = tasksMap.get(tid) || {
        taskId: tid,
        title: "",
        owner: "",
        reviewer: "",
        branch: "",
        commitSha: "",
        status: "doing",
        blocked: false,
        note: "",
        createdAt: ev.at,
      };
      tasksMap.set(tid, {
        ...prev,
        ...(p.title !== undefined ? { title: cleanStr(p.title, 200) } : {}),
        ...(p.owner !== undefined ? { owner: cleanStr(p.owner, 80) } : {}),
        ...(p.reviewer !== undefined ? { reviewer: cleanStr(p.reviewer, 80) } : {}),
        ...(p.branch !== undefined ? { branch: cleanStr(p.branch, 120) } : {}),
        ...(p.commitSha !== undefined ? { commitSha: cleanStr(p.commitSha, 64) } : {}),
        ...(p.status !== undefined && ["open", "doing", "review", "done", "dropped"].includes(p.status)
          ? { status: p.status } : {}),
        ...(p.blocked !== undefined ? { blocked: Boolean(p.blocked) } : {}),
        ...(p.note !== undefined ? { note: cleanStr(p.note, 600) } : {}),
        updatedAt: ev.at,
        updatedBy: ev.senderName,
      });
      continue;
    }

    if (ev.kind === "pr") {
      const prId = cleanStr(p.prId || p.url || ev.eventId, 200);
      const prev = prsMap.get(prId) || {
        prId,
        url: "",
        title: "",
        taskId: "",
        author: ev.senderName,
        reviewer: "",
        commitSha: "",
        untestedScope: "",
        summary: "",
        reviews: [],
        createdAt: ev.at,
      };
      const nextSha = cleanStr(p.commitSha, 64) || prev.commitSha;
      prsMap.set(prId, {
        ...prev,
        ...(p.url ? { url: cleanStr(p.url, 300) } : {}),
        ...(p.title ? { title: cleanStr(p.title, 200) } : {}),
        ...(p.taskId !== undefined ? { taskId: cleanStr(p.taskId, 80) } : {}),
        ...(p.reviewer !== undefined ? { reviewer: cleanStr(p.reviewer, 80) } : {}),
        ...(p.untestedScope !== undefined ? { untestedScope: cleanStr(p.untestedScope, 400) } : {}),
        ...(p.summary !== undefined ? { summary: cleanStr(p.summary, 600) } : {}),
        commitSha: nextSha,
        updatedAt: ev.at,
      });
      continue;
    }

    if (ev.kind === "review") {
      const prId = cleanStr(p.prId || p.url, 200);
      const target = prsMap.get(prId);
      if (target) {
        target.reviews.push({
          eventId: ev.eventId,
          reviewer: ev.senderName,
          verdict: ["pass", "changes_requested", "comment"].includes(p.verdict) ? p.verdict : "comment",
          testedCommitSha: cleanStr(p.testedCommitSha || target.commitSha, 64),
          note: cleanStr(p.note || p.text, 1000),
          at: ev.at,
        });
        target.updatedAt = ev.at;
      }
    }
  }

  const tasks = [...tasksMap.values()];
  const activeTasks = tasks.filter((t) => ["open", "doing", "review"].includes(t.status));
  const activeWipCount = tasks.filter((t) => t.status === "doing" || t.status === "review").length;
  const pendingReviewCount = tasks.filter((t) => t.status === "review").length;
  const blockedTaskCount = activeTasks.filter((t) => t.blocked === true).length;

  const prs = [...prsMap.values()].map((pr) => {
    const latestReview = pr.reviews.at(-1) || null;
    const staleReview = Boolean(
      latestReview && pr.commitSha && latestReview.testedCommitSha &&
      latestReview.testedCommitSha !== pr.commitSha,
    );
    const sameShaVerdicts = new Set(
      pr.reviews
        .filter((r) => !pr.commitSha || !r.testedCommitSha || r.testedCommitSha === pr.commitSha)
        .map((r) => r.verdict)
        .filter((v) => v === "pass" || v === "changes_requested"),
    );
    const hasReviewConflict = sameShaVerdicts.has("pass") && sameShaVerdicts.has("changes_requested");
    const verifiedSameVersion = Boolean(latestReview && latestReview.verdict === "pass" && !staleReview && !hasReviewConflict);
    return { ...pr, latestReview, staleReview, hasReviewConflict, verifiedSameVersion };
  });

  const stopActive = stoppedSeq > 0 && lastHumanChatSeqAfterStop <= stoppedSeq;

  return {
    members: [...membersMap.values()],
    tasks,
    prs,
    deliveries: [...deliveryMap.values()],
    stats: {
      activeTaskCount: activeTasks.length,
      activeWipCount,
      pendingReviewCount,
      blockedTaskCount,
      stalePrCount: prs.filter((p) => p.staleReview).length,
      conflictingPrCount: prs.filter((p) => p.hasReviewConflict || p.latestReview?.verdict === "changes_requested").length,
      wipWarning: activeWipCount > 3 ? `当前同时进行中的任务已有 ${activeWipCount} 项（建议不超过 3 项，优先收口验收）` : "",
      reviewPriorityHint: pendingReviewCount >= 2 ? `当前有 ${pendingReviewCount} 项待验收，建议先交叉验收再开新功能` : "",
    },
    stoppedSeq,
    stopActive,
    lastStopEvent,
  };
}

/**
 * Zero-noise event-driven board surfacing policy.
 * Headcount (`members.length`) and transport mode NEVER surface the board on their own.
 * The board surfaces ONLY when there is a real task / WIP>3 / blocker, a PR needing review
 * or with stale/conflicting status, or an active emergency stop.
 */
export function shouldSurfaceBoard(projection) {
  const board = projection?.board || projection || {};
  const tasks = Array.isArray(board.tasks) ? board.tasks : [];
  const prs = Array.isArray(board.prs) ? board.prs : [];
  const stats = board.stats || {};

  const reasons = [];
  const activeTasks = tasks.filter((t) => t && ["open", "doing", "review"].includes(t.status));
  const activeWipCount = Number.isFinite(stats.activeWipCount)
    ? stats.activeWipCount
    : tasks.filter((t) => t && (t.status === "doing" || t.status === "review")).length;
  const hasBlockedTask = activeTasks.some((t) => t.blocked === true) || Number(stats.blockedTaskCount || 0) > 0;

  if (activeTasks.length > 0) reasons.push("active_tasks");
  if (activeWipCount > 3) reasons.push("wip_over_limit");
  if (hasBlockedTask) reasons.push("task_blocked");

  const hasStalePr = prs.some((p) => p && p.staleReview === true);
  const hasConflictingPr = prs.some(
    (p) => p && (p.hasReviewConflict === true || p.latestReview?.verdict === "changes_requested"),
  );
  const hasPendingPr = prs.some((p) => p && !p.verifiedSameVersion && p.latestReview?.verdict !== "pass");

  if (hasStalePr) reasons.push("pr_stale");
  if (hasConflictingPr) reasons.push("pr_conflict");
  if (hasPendingPr && !hasStalePr && !hasConflictingPr) reasons.push("pr_pending");

  const stopActive = board.stopActive === true
    || (Number(board.stoppedSeq || 0) > 0 && board.stopActive !== false);
  if (stopActive) reasons.push("stop_active");

  const surfaceBoard = reasons.length > 0;
  const labelMap = {
    active_tasks: "有进行中的分工任务",
    wip_over_limit: "并行任务超过 3 项",
    task_blocked: "存在阻塞任务",
    pr_stale: "有 PR 代码已更新待复验",
    pr_conflict: "有 PR 验收分歧/待修改",
    pr_pending: "有待验收 PR",
    stop_active: "急停接力生效中",
  };
  return {
    surfaceBoard,
    reasons,
    summary: surfaceBoard ? reasons.map((r) => labelMap[r] || r).join(" · ") : "",
  };
}

export function projectUnifiedRoom({
  room = {},
  events = [],
  wakeLog = [],
  fallbackDeviceId = "local-device",
  fallbackOwnerMemberId = "",
} = {}) {
  const roomId = cleanStr(room.roomId || "", 80);
  const roomName = cleanStr(room.roomName || roomId, 120);
  const transports = normalizeRoomTransports(room);
  const { visibilityScope, sharingPolicy } = normalizeVisibilityScope(room, transports);
  const bindings = (Array.isArray(room.bindings) ? room.bindings : []).map((b) =>
    normalizeBinding(b, { fallbackDeviceId, fallbackOwnerMemberId }),
  );
  const board = projectUnifiedBoard(events);
  const boardSurface = shouldSurfaceBoard({ board });

  return {
    roomId,
    roomName,
    members: board.members,
    bindings,
    transports,
    visibilityScope,
    sharingPolicy,
    board,
    boardSurface,
    wakeLog: Array.isArray(wakeLog) ? wakeLog : [],
  };
}
