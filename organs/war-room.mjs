/**
 * Organ A: Zero-`@` Cross-Harness War Room (`organs/war-room.mjs`).
 *
 * Hot-pluggable organ invoked via `exo_organ(op="call", organId="war-room", action=...)`.
 * Implements: Fast Path (allowlist, self-echo drop, dedup), Slow Path (`observe` -> `auto`),
 * Subscription Bypass with strict `allowedScope` guard, and 4 anti-loop valves
 * (max hops, stagnation fingerprint breaker, `SILENT`/`PASS` convergence, `Seat Sleep` failover).
 *
 * Pure Node ESM, zero external dependencies, strictly <= 340 LOC.
 */
import { createHash } from "node:crypto";

const DEFAULT_MAX_HOPS = 4;
const DEFAULT_DEDUP_WINDOW_MS = 5000;
const DEFAULT_SLEEP_COOLDOWN_MS = 120_000;
const SILENT_RE = /^(?:SILENT|PASS|NOOP|静默|跳过)(?:[\s:：.,!！-].*)?$/i;

export const WAR_ROOM_META = Object.freeze({
  id: "war-room",
  name: "免 @ 跨软件协作作战室",
  summary: "热插拔跨宿主协作作战室：渠道防回声去重、先观摩后自动升档、线程旁路直通与四重防死循环烧钱阀。",
  kind: "organ",
  enabled: true,
  status: "ready",
  provides: ["organ:war-room"],
  actions: ["create_room", "set_mode", "ingest_event", "subscribe_thread", "mark_seat_sleep", "wake_seat", "status", "stop_all"],
});

const cleanStr = (v, max = 120) => { const s = typeof v === "string" ? v.trim() : ""; return s.length > max ? s.slice(0, max) : s; };
const shortHash = (text) => createHash("sha256").update(String(text || ""), "utf8").digest("hex").slice(0, 16);

function normalizeScopeList(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    const s = String(item || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
    if (s && !s.includes("..") && !out.includes(s)) out.push(s);
  }
  return out;
}

function isScopePermitted(requestedList, allowedScope) {
  if (requestedList.length === 0) return { ok: true, violations: [] };
  if (allowedScope.length === 0) return { ok: false, violations: requestedList };
  if (allowedScope.includes("*")) return { ok: true, violations: [] };
  const violations = [];
  for (const reqRaw of requestedList) {
    const norm = String(reqRaw || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
    if (!norm || norm.includes("..")) { violations.push(String(reqRaw)); continue; }
    const matched = allowedScope.some((rule) => rule === norm || norm.startsWith(rule.endsWith("/") ? rule : `${rule}/`));
    if (!matched) violations.push(norm);
  }
  return { ok: violations.length === 0, violations };
}

function extractFingerprint(args) {
  const explicit = cleanStr(args.errorFingerprint || args.diffFingerprint || args.fingerprint, 128);
  if (explicit) return explicit;
  const parts = [
    typeof args.error === "string" && args.error.trim() ? `err:${args.error.trim()}` : "",
    typeof args.diff === "string" && args.diff.trim() ? `diff:${args.diff.trim()}` : "",
  ].filter(Boolean);
  return parts.length > 0 ? shortHash(parts.join("|")) : "";
}

export function createWarRoomOrgan(opts = {}) {
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const checkAllowed = typeof opts.checkExecutionAllowed === "function" ? opts.checkExecutionAllowed : () => ({ allowed: true, reason: "", message: "" });
  const nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();

  const rooms = new Map();
  let stoppedAll = false;
  let lastStoppedAt = "";

  function ensureSeat(room, seatId, hostName = "") {
    const id = cleanStr(seatId, 80);
    if (!id) return null;
    let seat = room.seats.get(id);
    if (!seat) {
      seat = { seatId: id, hostName: cleanStr(hostName, 80) || id, status: "healthy", sleepUntil: 0, sleepReason: "" };
      room.seats.set(id, seat);
    }
    return seat;
  }

  function refreshExpiredSleeps(room, now) {
    for (const seat of room.seats.values()) {
      if (seat.status === "sleeping" && seat.sleepUntil > 0 && now >= seat.sleepUntil) {
        seat.status = "healthy"; seat.sleepUntil = 0; seat.sleepReason = "";
      }
    }
  }

  function pickHealthySeat(room, preferredSeatId, now) {
    refreshExpiredSleeps(room, now);
    const pref = preferredSeatId ? room.seats.get(preferredSeatId) : null;
    if (pref && pref.status === "healthy") return { seat: pref, reroutedFrom: "" };
    for (const seat of room.seats.values()) {
      if (seat.status === "healthy" && seat.seatId !== preferredSeatId) return { seat, reroutedFrom: preferredSeatId || "" };
    }
    return { seat: null, reroutedFrom: preferredSeatId || "" };
  }

  const snapshotRoom = (room) => ({
    roomId: room.roomId, title: room.title, mode: room.mode, selfId: room.selfId,
    coordinatorSeatId: room.coordinatorSeatId, allowedChannels: room.allowedChannels.slice(),
    maxHops: room.maxHops, hopCount: room.hopCount, paused: room.paused,
    seats: [...room.seats.values()].map((s) => ({ ...s })),
    threads: [...room.threads.values()].map((t) => ({ ...t, allowedScope: t.allowedScope.slice() })),
    pendingSuggestionsCount: room.pendingSuggestions.length,
    pendingSuggestions: room.pendingSuggestions.slice(-10),
  });

  function handleAction(actionRaw, args = {}) {
    const action = cleanStr(actionRaw, 48).toLowerCase();
    const now = nowFn();

    if (action === "status") {
      const targetId = cleanStr(args.roomId, 80);
      if (targetId) {
        const room = rooms.get(targetId);
        if (!room) return { ok: false, reason: "room_not_found", error: `未找到作战室：${targetId}` };
        refreshExpiredSleeps(room, now);
        return { ok: true, stoppedAll, lastStoppedAt, room: snapshotRoom(room) };
      }
      const list = [...rooms.values()].map((r) => { refreshExpiredSleeps(r, now); return snapshotRoom(r); });
      return { ok: true, organId: WAR_ROOM_META.id, stoppedAll, lastStoppedAt, roomCount: list.length, rooms: list };
    }

    if (action === "stop_all") {
      stoppedAll = true;
      lastStoppedAt = new Date(now).toISOString();
      let pausedCount = 0;
      let clearedSuggestions = 0;
      for (const room of rooms.values()) {
        room.paused = true; pausedCount += 1;
        clearedSuggestions += room.pendingSuggestions.length;
        room.pendingSuggestions.length = 0;
      }
      emitEvent("war_room.stopped", { pausedCount, clearedSuggestions, reason: cleanStr(args.reason, 160), at: lastStoppedAt });
      return { ok: true, stoppedAll: true, pausedCount, clearedSuggestions, at: lastStoppedAt };
    }

    const gate = checkAllowed({ readOnly: false });
    if (!gate.allowed) return { ok: false, blocked: true, reason: gate.reason, error: gate.message };

    if (action === "create_room") {
      const roomId = cleanStr(args.roomId, 80) || `room-${now}-${rooms.size + 1}`;
      const coordinatorSeatId = cleanStr(args.coordinatorSeatId, 80) || "coordinator";
      const room = {
        roomId, title: cleanStr(args.title, 100) || roomId, mode: "observe",
        selfId: cleanStr(args.selfId, 80) || "exoskeleton-bot", coordinatorSeatId,
        allowedChannels: Array.isArray(args.allowedChannels) ? args.allowedChannels.map((c) => cleanStr(c, 48).toLowerCase()).filter(Boolean) : [],
        maxHops: Math.max(1, Math.min(20, Math.floor(Number(args.maxHops) || DEFAULT_MAX_HOPS))),
        dedupWindowMs: Math.max(200, Math.min(60_000, Math.floor(Number(args.dedupWindowMs) || DEFAULT_DEDUP_WINDOW_MS))),
        hopCount: 0, paused: false, seats: new Map(), threads: new Map(),
        dedupMap: new Map(), fingerprints: new Map(), pendingSuggestions: [],
      };
      const rawSeats = Array.isArray(args.seats) && args.seats.length > 0 ? args.seats : [coordinatorSeatId];
      for (const s of rawSeats) {
        if (typeof s === "string") ensureSeat(room, s);
        else if (s && typeof s === "object") ensureSeat(room, s.seatId || s.hostId, s.hostName || s.name);
      }
      rooms.set(roomId, room);
      stoppedAll = false;
      emitEvent("war_room.created", { roomId, mode: room.mode, seats: [...room.seats.keys()] });
      return { ok: true, room: snapshotRoom(room) };
    }

    const roomId = cleanStr(args.roomId, 80);
    const room = rooms.get(roomId);
    if (!room) return { ok: false, reason: "room_not_found", error: `未找到作战室：${roomId || "(未指定)"}` };

    if (action === "set_mode") {
      const nextMode = cleanStr(args.mode, 24).toLowerCase();
      if (nextMode !== "observe" && nextMode !== "auto") return { ok: false, reason: "invalid_mode", error: "作战室模式仅支持 observe 或 auto" };
      if (nextMode === "auto" && args.confirmed !== true) {
        return { ok: false, blocked: true, reason: "human_confirmation_required", error: "从观摩模式升档到自动执行模式需要人工显式确认（confirmed: true）。" };
      }
      room.mode = nextMode;
      if (nextMode === "auto") room.paused = false;
      emitEvent("war_room.mode_changed", { roomId, mode: nextMode, actor: cleanStr(args.actor, 64) || "human" });
      return { ok: true, roomId, mode: room.mode, room: snapshotRoom(room) };
    }

    if (action === "subscribe_thread") {
      const threadId = cleanStr(args.threadId, 100);
      const assigneeHostId = cleanStr(args.assigneeHostId || args.seatId, 80);
      if (!threadId || !assigneeHostId) return { ok: false, reason: "invalid_subscription", error: "subscribe_thread 需要提供 threadId 与 assigneeHostId" };
      ensureSeat(room, assigneeHostId);
      const sub = { threadId, assigneeHostId, allowedScope: normalizeScopeList(args.allowedScope), boundAt: new Date(now).toISOString() };
      room.threads.set(threadId, sub);
      return { ok: true, roomId, subscription: sub };
    }

    if (action === "mark_seat_sleep") {
      const seatId = cleanStr(args.seatId || args.hostId, 80);
      if (!seatId) return { ok: false, reason: "invalid_seat", error: "请提供 seatId" };
      const seat = ensureSeat(room, seatId);
      const cooldownMs = Math.max(1000, Math.min(3_600_000, Math.floor(Number(args.cooldownMs) || DEFAULT_SLEEP_COOLDOWN_MS)));
      seat.status = "sleeping"; seat.sleepUntil = now + cooldownMs; seat.sleepReason = cleanStr(args.reason, 160) || "席位触限休眠";
      const fallback = pickHealthySeat(room, "", now);
      emitEvent("war_room.seat_sleep", { roomId, seatId, reason: seat.sleepReason, fallbackSeatId: fallback.seat?.seatId || null });
      return { ok: true, roomId, seat: { ...seat }, fallbackSeatId: fallback.seat?.seatId || null };
    }

    if (action === "wake_seat") {
      const seatId = cleanStr(args.seatId || args.hostId, 80);
      const seat = room.seats.get(seatId);
      if (!seat) return { ok: false, reason: "seat_not_found", error: `未找到席位：${seatId}` };
      seat.status = "healthy"; seat.sleepUntil = 0; seat.sleepReason = "";
      return { ok: true, roomId, seat: { ...seat } };
    }

    if (action === "ingest_event") {
      if (room.paused) return { ok: true, dropped: true, reason: "room_paused", roomId };
      const channel = cleanStr(args.channel || "default", 48).toLowerCase();
      const senderId = cleanStr(args.senderId, 80);
      const threadId = cleanStr(args.threadId || "main", 100);
      const text = typeof args.text === "string" ? args.text.trim() : "";
      const eventId = cleanStr(args.eventId, 100);
      const signal = cleanStr(args.signal, 32).toUpperCase();

      // Fast Path: channel allowlist -> self-echo drop -> short-window dedup
      if (room.allowedChannels.length > 0 && !room.allowedChannels.includes(channel)) {
        return { ok: true, dropped: true, fastPath: true, reason: "channel_not_allowed", channel, roomId };
      }
      if (senderId && senderId === room.selfId) {
        return { ok: true, dropped: true, fastPath: true, reason: "self_echo", senderId, roomId };
      }
      for (const [k, ts] of room.dedupMap.entries()) if (now - ts > room.dedupWindowMs) room.dedupMap.delete(k);
      const dedupKey = `${channel}|${threadId}|${senderId}|${eventId || shortHash(text)}`;
      if (room.dedupMap.has(dedupKey)) return { ok: true, dropped: true, fastPath: true, reason: "duplicate_event", dedupKey, roomId };
      room.dedupMap.set(dedupKey, now);

      // Valve 3: Explicit SILENT / PASS convergence
      if (signal === "SILENT" || signal === "PASS" || SILENT_RE.test(text)) {
        return { ok: true, converged: true, dispatched: false, reason: "explicit_silent", roomId, threadId, hopCount: room.hopCount };
      }

      // Valve 4: Auto seat sleep on rate-limit notice
      if (args.rateLimited === true && senderId) {
        const s = ensureSeat(room, senderId);
        s.status = "sleeping"; s.sleepUntil = now + DEFAULT_SLEEP_COOLDOWN_MS; s.sleepReason = cleanStr(args.reason, 120) || "触发限流自动休眠";
      }

      // Valve 2: Stagnation fingerprint detection (2 consecutive identical fingerprints)
      const fp = extractFingerprint(args);
      if (fp) {
        const prev = room.fingerprints.get(threadId) || { fp: "", count: 0 };
        const nextCount = prev.fp === fp ? prev.count + 1 : 1;
        room.fingerprints.set(threadId, { fp, count: nextCount });
        if (nextCount >= 2) {
          return { ok: true, circuitTripped: true, converged: true, dispatched: false, reason: "stagnation_fingerprint", fingerprint: fp, repeatCount: nextCount, roomId, threadId };
        }
      }

      // Valve 1: Hard hop cap per room
      if (room.hopCount >= room.maxHops) {
        return { ok: true, converged: true, dispatched: false, reason: "max_hops_reached", hopCount: room.hopCount, maxHops: room.maxHops, roomId, threadId };
      }

      // Subscription Bypass + strict allowedScope guard
      const sub = room.threads.get(threadId) || null;
      let bypassedCoordinator = false;
      let preferredSeatId = cleanStr(args.targetSeatId, 80) || room.coordinatorSeatId;
      if (sub) {
        bypassedCoordinator = true;
        preferredSeatId = sub.assigneeHostId;
        const reqScopes = Array.isArray(args.requestedScope) ? args.requestedScope : (typeof args.requestedScope === "string" && args.requestedScope.trim() ? [args.requestedScope.trim()] : []);
        const verdict = isScopePermitted(reqScopes, sub.allowedScope);
        if (!verdict.ok) {
          return {
            ok: false, blocked: true, bypassedCoordinator: true, reason: "scope_violation",
            violations: verdict.violations, allowedScope: sub.allowedScope,
            error: `线程旁路请求越权（超出允许范围：${verdict.violations.join(", ")}），已物理拦截。`,
          };
        }
      }

      // Healthy seat routing & Seat Sleep failover
      const picked = pickHealthySeat(room, preferredSeatId, now);
      if (!picked.seat) {
        return { ok: true, converged: false, dispatched: false, allSeatsSleeping: true, reason: "all_seats_sleeping", roomId, threadId, message: "当前作战室所有席位均在休眠冷却中，已安全挂起等待恢复。" };
      }

      room.hopCount += 1;
      const routeInfo = {
        roomId, threadId, channel, senderId, text, targetSeatId: picked.seat.seatId,
        bypassedCoordinator, ...(picked.reroutedFrom ? { reroutedFrom: picked.reroutedFrom } : {}),
        hopCount: room.hopCount, maxHops: room.maxHops, mode: room.mode,
      };
      if (room.mode === "observe") {
        const suggestion = { suggestionId: `sug-${now}-${room.pendingSuggestions.length + 1}`, ...routeInfo, createdAt: new Date(now).toISOString() };
        room.pendingSuggestions.push(suggestion);
        return { ok: true, execution: "suggested_only", dispatched: false, ...routeInfo, suggestion };
      }
      emitEvent("war_room.dispatched", routeInfo);
      return { ok: true, execution: "dispatched", dispatched: true, ...routeInfo };
    }

    return { ok: false, reason: "unknown_action", error: `作战室不支持动作：${action}` };
  }

  return { meta: WAR_ROOM_META, invoke: handleAction, stopAll: (reason) => handleAction("stop_all", { reason }) };
}
