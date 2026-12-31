  const $ = id => document.getElementById(id);
  const make = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const button = (labelText, fn, cls) => {
    const n = make("button", labelText, cls);
    n.type = "button";
    n.onclick = fn;
    return n;
  };
  const url = new URL(location.href);
  let inFrame = false;
  try { inFrame = Boolean(window.top && window.self !== window.top); } catch { inFrame = true; }
  const isEmbedded = url.searchParams.get("embedded") === "1" || inFrame;
  if (isEmbedded) document.documentElement.setAttribute("data-embedded", "1");
  const DRAFT_STORE_KEY = "exo.room.drafts.v1";
  const DRAFT_ROOM_PREFIX = "exo.room.draft.v3:";
  const COMPOSER_HEIGHT_KEY = "exo.room.composerHeight.v2";
  const HOT_RELOADED_BUILD_KEY = "exo_rooms_reloaded_build";
  const HOT_RESTORE_KEY = "exo_rooms_hot_restore";
  const ROOM_FEED_CACHE_KEY = "exo_room_feed_cache_v1";
  const ROOM_GROUPS_CACHE_KEY = "exo_room_groups_cache_v1";
  const ROOM_FEED_CACHE_MAX_ROOMS = 12;
  const ROOM_FEED_CACHE_MAX_MSGS = 60;
  const ROOM_HISTORY_TIMEOUT_MS = 10000;
  const ROOM_CACHE_ORIGIN = (() => {
    try { return String((typeof location !== "undefined" && location.origin) || url.origin || ""); } catch { return ""; }
  })();
  const roomSnapshotCache = new Map();
  let roomSyncStripEl = null;
  let roomSyncRetryTimer = null;
  let bootHydratedWs = "";
  const roomDraftScopeKey = targetWs => {
    const k = normWsKey(targetWs);
    return k ? ("room:" + k) : "";
  };
  const remoteDraftSync = (typeof window !== "undefined" && window.ExoDraftSync && typeof window.ExoDraftSync.create === "function")
    ? window.ExoDraftSync.create({
        endpoint: "/api/exoskeleton/drafts",
        clientPrefix: "exo-room",
        debounceMs: 150,
        storage: (() => { try { return window.localStorage; } catch { return null; } })(),
      })
    : null;
  let activeDraftBinding = null;
  let sseWasDisconnected = false;
  let dispatchingMetaSync = false;
  let localDraftRevision = 0;
  const remoteDraftStateByRoom = new Map();
  function noteRemoteDraftState(scopeKeyOrWs, payload) {
    if (!payload || typeof payload !== "object") return;
    const rawKey = String(scopeKeyOrWs || payload.scopeKey || "").trim();
    const k = rawKey.startsWith("room:") ? rawKey.slice(5) : normWsKey(rawKey);
    if (!k) return;
    const prev = remoteDraftStateByRoom.get(k) || { revision: 0, updatedAt: 0, text: "" };
    const nextRev = Number.isInteger(Number(payload.revision)) && Number(payload.revision) >= 0
      ? Math.max(prev.revision, Number(payload.revision))
      : prev.revision;
    const nextTs = Number.isFinite(Number(payload.updatedAt)) && Number(payload.updatedAt) > 0
      ? Math.max(prev.updatedAt, Number(payload.updatedAt))
      : prev.updatedAt;
    remoteDraftStateByRoom.set(k, {
      revision: nextRev,
      updatedAt: nextTs,
      text: payload.cleared ? "" : (typeof payload.text === "string" ? payload.text : prev.text),
      cleared: payload.cleared === true,
    });
  }
  async function clearRemoteDraftIfRevisionMatches(targetWs, sentSnap) {
    if (!remoteDraftSync) return;
    const clearedScope = roomDraftScopeKey(targetWs);
    if (!clearedScope) return;
    const k = normWsKey(targetWs);
    const latestTracked = remoteDraftStateByRoom.get(k);
    if (latestTracked && sentSnap.sentRemoteRev > 0 && latestTracked.revision > sentSnap.sentRemoteRev) {
      return;
    }
    if (latestTracked && sentSnap.sentRemoteUpdatedAt > 0 && latestTracked.updatedAt > sentSnap.sentRemoteUpdatedAt && latestTracked.text && latestTracked.text !== sentSnap.sentRawText) {
      return;
    }
    try {
      const checkRes = await fetch("/api/exoskeleton/drafts?scopeKey=" + encodeURIComponent(clearedScope), {
        method: "GET",
        cache: "no-store",
        signal: buildRequestSignal(5000, null),
      });
      if (checkRes && checkRes.ok) {
        const checkData = await checkRes.json().catch(() => null);
        const srvDraft = checkData?.draft || null;
        if (srvDraft) {
          noteRemoteDraftState(clearedScope, srvDraft);
          const srvRev = Number(srvDraft.revision) || 0;
          const srvTs = Number(srvDraft.updatedAt) || 0;
          const srvText = String(srvDraft.text || "");
          // Never clobber newer text typed from another window (Antigravity / Codex / standalone)
          if (sentSnap.sentRemoteRev > 0 && srvRev > sentSnap.sentRemoteRev && srvText !== sentSnap.sentRawText) {
            return;
          }
          if (sentSnap.sentRemoteRev === 0 && srvText && srvText !== sentSnap.sentRawText && srvTs > sentSnap.sentAtMs) {
            return;
          }
          if (srvText && srvText !== sentSnap.sentRawText) {
            return;
          }
          const delTs = Math.max(srvTs, sentSnap.sentRemoteUpdatedAt || 0, sentSnap.sentAtMs || 0);
          await fetch("/api/exoskeleton/drafts?scopeKey=" + encodeURIComponent(clearedScope) + "&updatedAt=" + encodeURIComponent(String(delTs)) + "&clientId=" + encodeURIComponent(remoteDraftSync.clientId || ""), {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ scopeKey: clearedScope, updatedAt: delTs, clientId: remoteDraftSync.clientId || "" }),
            cache: "no-store",
            signal: buildRequestSignal(5000, null),
          }).catch(() => {});
          return;
        }
      }
    } catch { /* fallback to local sync clear below only when unchanged */ }
    if (sameWs(ws, targetWs) && localDraftRevision === sentSnap.sentLocalRev) {
      void remoteDraftSync.clearScope(clearedScope);
    }
  }
  function notifyRemoteDraftMetaChange() {
    if (!remoteDraftSync || !activeDraftBinding || !$("text") || !$("text").value || dispatchingMetaSync) return;
    dispatchingMetaSync = true;
    try {
      if (typeof Event === "function") {
        try { $("text").dispatchEvent?.(new Event("input")); } catch { $("text").dispatchEvent?.("input", {}); }
      } else {
        $("text").dispatchEvent?.("input", {});
      }
    } catch { /* ignore */ } finally {
      dispatchingMetaSync = false;
    }
  }
  function bindRemoteDraftForCurrentRoom() {
    if (activeDraftBinding) {
      try { activeDraftBinding.dispose(); } catch { /* ignore */ }
      activeDraftBinding = null;
    }
    if (!remoteDraftSync || !ws || !$("text")) return;
    const boundWs = ws;
    const scopeKey = roomDraftScopeKey(boundWs);
    if (!scopeKey) return;
    activeDraftBinding = remoteDraftSync.bindInput({
      scopeKey,
      input: $("text"),
      getMeta: () => ({
        ...(reply?.id ? { replyId: reply.id } : {}),
        anonymous: Boolean(anonymousMode),
        mode: $("mode")?.value || defaultSendMode,
      }),
      onApply: (nextText, payload) => {
        noteRemoteDraftState(scopeKey, payload);
        if (!sameWs(ws, boundWs)) return;
        const textVal = payload?.cleared ? "" : String(nextText || "");
        const meta = payload?.meta && typeof payload.meta === "object" ? payload.meta : null;
        if (payload?.cleared) {
          localDraftRevision += 1;
          if ($("text").value !== "") $("text").value = "";
          reply = null;
          replySilent = false;
          manualTargets = [];
          boundMentions = [];
          textBoundMentionIds.clear();
          autoInsertedMentionTags.clear();
          targets = [];
          selectedRefs = undefined;
          hideUnknownMentionNotice();
          closeMentionPopup();
          autoGrowTextarea();
          draftDirtyRooms.delete(normWsKey(boundWs));
          writeRoomDraftToStorage(boundWs, anonymousMode ? {
            text: "", targets: [], manualTargets: [], boundMentions: [],
            selectedRefs: undefined, reply: null, replySilent: false,
            defaultSendMode, anonymousMode: true, attachments: [], mode: defaultSendMode,
          } : null);
          notifyParentDraftDirty();
          composer();
          return;
        }
        let changed = false;
        if ($("text").value !== textVal) {
          localDraftRevision += 1;
          $("text").value = textVal;
          changed = true;
        }
        if (meta && typeof meta.anonymous === "boolean" && anonymousMode !== meta.anonymous) {
          anonymousMode = meta.anonymous;
          changed = true;
        }
        if (meta && (meta.mode === "silent" || meta.mode === "all") && defaultSendMode !== meta.mode) {
          defaultSendMode = meta.mode;
          if ($("mode") && !targets.length) $("mode").value = meta.mode;
          changed = true;
        }
        if (meta && typeof meta.replyId === "string" && meta.replyId && (!reply || reply.id !== meta.replyId)) {
          const foundMsg = messages.find(m => m.id === meta.replyId);
          if (foundMsg) {
            reply = foundMsg;
            changed = true;
          }
        }
        if (changed || payload?.localInit) {
          autoGrowTextarea();
          syncCurrentDraftSnapshot(true);
          composer();
        }
      },
    });
  }
  const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u2060\u00AD]/g;
  const visibleText = s => String(s || "").replace(ZERO_WIDTH_RE, "").trim();
  const MIN_COMPOSER_H = 40;
  const MAX_COMPOSER_H = 260;
  const DEFAULT_COMPOSER_H = 44;
  const MAX_ATTACHMENTS = 8;
  const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
  const TEXT_PREVIEW_MAX_CHARS = 120000;
  const TEXT_PREVIEW_EXTS = new Set([
    "md", "markdown", "txt", "json", "jsonl", "csv", "tsv", "log",
    "yaml", "yml", "toml", "ini", "cfg", "conf", "env",
    "xml", "cdxml", "svg", "html", "htm", "css", "scss", "less",
    "js", "mjs", "cjs", "ts", "tsx", "jsx",
    "py", "sh", "ps1", "bat", "cmd", "sql",
    "c", "cc", "cpp", "h", "hpp", "cs", "go", "rs", "java", "kt", "rb", "php", "r",
    "tex", "bib", "mol", "sdf", "smi", "smiles", "xyz", "cif",
  ]);
  const normWsKey = p => {
    const s = typeof p === "string" ? p.trim() : "";
    if (!s || s === "@all") return s;
    const isWin = /^[a-z]:[\\/]/i.test(s);
    const slashed = isWin ? s.replace(/\//g, "\\") : s;
    const trimmed = slashed.replace(/[\\/]+$/, () => (isWin && /^[a-z]:\\$/i.test(slashed) ? "\\" : (slashed === "/" ? "/" : "")));
    return isWin ? trimmed.toLowerCase() : trimmed;
  };
  const sameWs = (a, b) => Boolean(a && b && normWsKey(a) === normWsKey(b));

  function compactCachedParticipant(p) {
    if (!p || typeof p !== "object" || !p.id) return null;
    return {
      id: String(p.id),
      hostId: typeof p.hostId === "string" ? p.hostId : "",
      name: typeof p.name === "string" ? p.name.slice(0, 120) : "",
      ...(p.sessionHint ? { sessionHint: String(p.sessionHint).slice(0, 64) } : {}),
      ...(p.projectName ? { projectName: String(p.projectName).slice(0, 80) } : {}),
      ...(p.workspaceDir ? { workspaceDir: String(p.workspaceDir).slice(0, 320) } : {}),
      active: Boolean(p.active),
      busy: Boolean(p.busy),
      ...(p.muted ? { muted: true } : {}),
      ...(p.canSend !== undefined ? { canSend: Boolean(p.canSend) } : {}),
      ...(p.runState ? { runState: String(p.runState) } : {}),
      ...(p.phase ? { phase: String(p.phase) } : {}),
      ...(p.liveState ? { liveState: String(p.liveState) } : {}),
      ...(p.statusText ? { statusText: String(p.statusText).slice(0, 120) } : {}),
      ...(p.activityText ? { activityText: String(p.activityText).slice(0, 140) } : {}),
      ...(p.lastActiveAt ? { lastActiveAt: String(p.lastActiveAt) } : {}),
      ...(typeof p.recipientRef === "string" ? { recipientRef: p.recipientRef } : {}),
    };
  }

  function compactCachedMessage(m, { dropDetail = false } = {}) {
    if (!m || typeof m !== "object" || !m.id) return null;
    const out = {
      id: String(m.id),
      ...(Number.isSafeInteger(m.seq) ? { seq: m.seq } : {}),
      ...(m.at ? { at: String(m.at) } : {}),
      ...(m.kind ? { kind: String(m.kind) } : {}),
      ...(m.from != null ? { from: String(m.from).slice(0, 120) } : {}),
      ...(m.fromId != null ? { fromId: String(m.fromId).slice(0, 120) } : {}),
      ...(m.self === true ? { self: true } : {}),
      ...(m.title ? { title: String(m.title).slice(0, 160) } : {}),
      text: typeof m.text === "string" ? m.text.slice(0, 6000) : "",
      ...(m.replyTo ? { replyTo: String(m.replyTo) } : {}),
      ...(m.needsHuman ? { needsHuman: true } : {}),
      ...(m.milestone ? { milestone: String(m.milestone).slice(0, 80) } : {}),
      ...(m.broadcast ? { broadcast: true } : {}),
      ...(m.anonymous ? { anonymous: true } : {}),
      ...(m.anonymousId ? { anonymousId: String(m.anonymousId) } : {}),
      ...(m.anonymousAlias ? { anonymousAlias: String(m.anonymousAlias).slice(0, 80) } : {}),
      ...(m.selfAnonymous ? { selfAnonymous: true } : {}),
      ...(m.refVersionId ? { refVersionId: String(m.refVersionId) } : {}),
      ...(m.threadId ? { threadId: String(m.threadId) } : {}),
      ...(m.visibility ? { visibility: String(m.visibility) } : {}),
      ...(m.nextWork && typeof m.nextWork === "object" ? { nextWork: m.nextWork } : {}),
      ...(m.threadSummary && typeof m.threadSummary === "object" ? { threadSummary: m.threadSummary } : {}),
      targets: Array.isArray(m.targets)
        ? m.targets.slice(0, 24).map(t => (t && typeof t === "object" ? {
            id: String(t.id || ""),
            name: typeof t.name === "string" ? t.name.slice(0, 120) : "",
            ...(t.status ? { status: String(t.status) } : {}),
            ...(t.deliveryState ? { deliveryState: String(t.deliveryState) } : {}),
            ...(t.readConfirmed !== undefined ? { readConfirmed: Boolean(t.readConfirmed) } : {}),
            ...(t.liveThinking !== undefined ? { liveThinking: Boolean(t.liveThinking) } : {}),
            ...(t.at ? { at: String(t.at) } : {}),
            ...(t.ackSummary ? { ackSummary: String(t.ackSummary).slice(0, 200) } : {}),
            ...(t.reply ? { reply: String(t.reply).slice(0, 240) } : {}),
            ...(t.error ? { error: String(t.error).slice(0, 200) } : {}),
          } : null)).filter(Boolean)
        : [],
    };
    if (!dropDetail && typeof m.detail === "string" && m.detail.trim()) {
      out.detail = m.detail.slice(0, 2000);
    }
    if (Array.isArray(m.attachments) && m.attachments.length) {
      out.attachments = m.attachments.slice(0, MAX_ATTACHMENTS).map(a => (a && typeof a === "object" ? {
        id: String(a.id || ""),
        name: typeof a.name === "string" ? a.name.slice(0, 160) : "附件",
        kind: a.kind === "image" ? "image" : "file",
        ...(a.mime ? { mime: String(a.mime).slice(0, 80) } : {}),
        ...(Number.isFinite(Number(a.size)) ? { size: Number(a.size) } : {}),
        ...(a.url ? { url: String(a.url) } : {}),
        ...(a.sha256 ? { sha256: String(a.sha256) } : {}),
      } : null)).filter(Boolean);
    }
    return out;
  }

  function compactRoomSnapshotForStorage(workspaceDir, roomData, msgList, nextCursorVal, opts = {}) {
    const maxMsgs = Number.isInteger(opts.maxMsgs) && opts.maxMsgs > 0 ? opts.maxMsgs : ROOM_FEED_CACHE_MAX_MSGS;
    const dropDetail = Boolean(opts.dropDetail);
    const msgs = (Array.isArray(msgList) ? msgList.slice(-maxMsgs) : [])
      .map(m => compactCachedMessage(m, { dropDetail }))
      .filter(Boolean);
    return {
      workspaceDir: String(workspaceDir),
      title: typeof roomData?.title === "string" ? roomData.title.slice(0, 120) : "",
      ...(roomData?.isCustomGroup ? { isCustomGroup: true } : {}),
      ...(roomData?.kind ? { kind: String(roomData.kind) } : {}),
      ...(roomData?.recipientRefsSupported ? { recipientRefsSupported: true } : {}),
      ...(roomData?.ownerAnonymousAlias ? { ownerAnonymousAlias: String(roomData.ownerAnonymousAlias).slice(0, 80) } : {}),
      ...(roomData?.sharedCloakSeat && typeof roomData.sharedCloakSeat === "object" ? { sharedCloakSeat: roomData.sharedCloakSeat } : {}),
      participants: (Array.isArray(roomData?.participants) ? roomData.participants.slice(0, 80) : [])
        .map(compactCachedParticipant).filter(Boolean),
      candidates: (Array.isArray(roomData?.candidates) ? roomData.candidates.slice(0, 40) : [])
        .map(compactCachedParticipant).filter(Boolean),
      pendingInvitations: Array.isArray(roomData?.pendingInvitations) ? roomData.pendingInvitations.slice(0, 20) : [],
      ...(Array.isArray(roomData?.activeWork) && roomData.activeWork.length ? { activeWork: roomData.activeWork.slice(0, 16) } : {}),
      messages: msgs,
      nextCursor: nextCursorVal || null,
      cachedAt: Date.now(),
    };
  }

  function readPersistedFeedStore() {
    try {
      const raw = window.localStorage?.getItem(ROOM_FEED_CACHE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      if (parsed.origin && ROOM_CACHE_ORIGIN && parsed.origin !== ROOM_CACHE_ORIGIN) return {};
      const rooms = parsed.rooms && typeof parsed.rooms === "object" && !Array.isArray(parsed.rooms) ? parsed.rooms : {};
      return rooms;
    } catch {
      return {};
    }
  }

  function readRoomSnapshotCache(targetWs) {
    const k = normWsKey(targetWs);
    if (!k) return null;
    if (roomSnapshotCache.has(k)) {
      const hit = roomSnapshotCache.get(k);
      roomSnapshotCache.delete(k);
      roomSnapshotCache.set(k, hit);
      return hit;
    }
    const persisted = readPersistedFeedStore();
    const rawEntry = persisted[k] || Object.values(persisted).find(item => item && sameWs(item.workspaceDir, targetWs));
    if (!rawEntry || typeof rawEntry !== "object" || !Array.isArray(rawEntry.messages)) return null;
    const normalized = {
      workspaceDir: String(rawEntry.workspaceDir || targetWs),
      title: typeof rawEntry.title === "string" ? rawEntry.title : "",
      ...(rawEntry.isCustomGroup ? { isCustomGroup: true } : {}),
      ...(rawEntry.kind ? { kind: rawEntry.kind } : {}),
      ...(rawEntry.recipientRefsSupported ? { recipientRefsSupported: true } : {}),
      ...(rawEntry.ownerAnonymousAlias ? { ownerAnonymousAlias: rawEntry.ownerAnonymousAlias } : {}),
      ...(rawEntry.sharedCloakSeat ? { sharedCloakSeat: rawEntry.sharedCloakSeat } : {}),
      participants: Array.isArray(rawEntry.participants) ? rawEntry.participants : [],
      candidates: Array.isArray(rawEntry.candidates) ? rawEntry.candidates : [],
      pendingInvitations: Array.isArray(rawEntry.pendingInvitations) ? rawEntry.pendingInvitations : [],
      ...(Array.isArray(rawEntry.activeWork) ? { activeWork: rawEntry.activeWork } : {}),
      messages: rawEntry.messages.slice(-ROOM_FEED_CACHE_MAX_MSGS),
      nextCursor: rawEntry.nextCursor || null,
      cachedAt: Number(rawEntry.cachedAt) || 0,
    };
    roomSnapshotCache.set(k, normalized);
    while (roomSnapshotCache.size > ROOM_FEED_CACHE_MAX_ROOMS) {
      const oldestKey = roomSnapshotCache.keys().next().value;
      if (!oldestKey) break;
      roomSnapshotCache.delete(oldestKey);
    }
    return normalized;
  }

  function saveRoomSnapshotCache(targetWs, roomData, msgList, nextCursorVal) {
    const k = normWsKey(targetWs);
    if (!k || !roomData || typeof roomData !== "object") return;
    const compact = compactRoomSnapshotForStorage(roomData.workspaceDir || targetWs, roomData, msgList, nextCursorVal);
    roomSnapshotCache.delete(k);
    roomSnapshotCache.set(k, compact);
    while (roomSnapshotCache.size > ROOM_FEED_CACHE_MAX_ROOMS) {
      const oldestKey = roomSnapshotCache.keys().next().value;
      if (!oldestKey) break;
      roomSnapshotCache.delete(oldestKey);
    }
    try {
      if (!window.localStorage) return;
      const merged = { ...readPersistedFeedStore(), [k]: compact };
      const sortedEntries = Object.entries(merged)
        .filter(([, v]) => v && typeof v === "object" && Array.isArray(v.messages))
        .sort((a, b) => (Number(b[1].cachedAt) || 0) - (Number(a[1].cachedAt) || 0));
      const tryWrite = (entries) => {
        const roomsObj = Object.fromEntries(entries);
        window.localStorage.setItem(ROOM_FEED_CACHE_KEY, JSON.stringify({
          version: 1,
          origin: ROOM_CACHE_ORIGIN,
          rooms: roomsObj,
        }));
      };
      const plans = [
        () => tryWrite(sortedEntries.slice(0, ROOM_FEED_CACHE_MAX_ROOMS)),
        () => tryWrite(sortedEntries.slice(0, 6)),
        () => tryWrite(sortedEntries.slice(0, 3)),
        () => tryWrite([[k, compactRoomSnapshotForStorage(roomData.workspaceDir || targetWs, roomData, msgList, nextCursorVal, { maxMsgs: 30, dropDetail: true })]]),
      ];
      for (const attemptWrite of plans) {
        try {
          attemptWrite();
          return;
        } catch {
          // QuotaExceededError or transient storage error -> gracefully degrade to smaller footprint
        }
      }
    } catch { /* storage disabled or unavailable */ }
  }

  function compactCachedGroupItem(g) {
    if (!g || typeof g !== "object" || !g.workspaceDir) return null;
    return {
      workspaceDir: String(g.workspaceDir),
      title: typeof g.title === "string" ? g.title.slice(0, 120) : "",
      active: Boolean(g.active),
      ...(g.isCustomGroup ? { isCustomGroup: true } : {}),
      ...(g.kind ? { kind: String(g.kind) } : {}),
      ...(Number.isFinite(g.memberCount) ? { memberCount: g.memberCount } : {}),
      ...(Number.isFinite(g.activeCount) ? { activeCount: g.activeCount } : {}),
      ...(Number.isFinite(g.unreadCount) ? { unreadCount: g.unreadCount } : {}),
      ...(Number.isFinite(g.pendingInvitationsCount) ? { pendingInvitationsCount: g.pendingInvitationsCount } : {}),
      ...(Number.isFinite(g.messageCount) ? { messageCount: g.messageCount } : {}),
      ...(Number.isFinite(g.realGroupMessageCount) ? { realGroupMessageCount: g.realGroupMessageCount } : {}),
      ...(g.implicitSingleRoom === true ? { implicitSingleRoom: true } : {}),
      ...(g.lastAt ? { lastAt: String(g.lastAt) } : {}),
      ...(g.lastFrom ? { lastFrom: String(g.lastFrom).slice(0, 120) } : {}),
      ...(g.lastPreview ? { lastPreview: String(g.lastPreview).slice(0, 120) } : {}),
    };
  }

  function readRoomGroupsCache() {
    try {
      const raw = window.localStorage?.getItem(ROOM_GROUPS_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      if (parsed.origin && ROOM_CACHE_ORIGIN && parsed.origin !== ROOM_CACHE_ORIGIN) return null;
      if (!Array.isArray(parsed.projects)) return null;
      return {
        projects: parsed.projects.filter(p => p && typeof p.workspaceDir === "string"),
        directory: Array.isArray(parsed.directory) ? parsed.directory.filter(p => p && p.id && p.hostId) : [],
        cachedAt: Number(parsed.cachedAt) || 0,
      };
    } catch {
      return null;
    }
  }

  function saveRoomGroupsCache(projectsList, dirList) {
    if (!Array.isArray(projectsList)) return;
    try {
      if (!window.localStorage) return;
      const compactProjects = projectsList.slice(0, 80).map(compactCachedGroupItem).filter(Boolean);
      const compactDir = (Array.isArray(dirList) ? dirList.slice(0, 120) : [])
        .map(d => {
          const base = compactCachedParticipant(d);
          if (!base) return null;
          return {
            ...base,
            ...(Array.isArray(d.roomIds) ? { roomIds: d.roomIds.slice(0, 20) } : {}),
          };
        })
        .filter(Boolean);
      try {
        window.localStorage.setItem(ROOM_GROUPS_CACHE_KEY, JSON.stringify({
          version: 1,
          origin: ROOM_CACHE_ORIGIN,
          cachedAt: Date.now(),
          projects: compactProjects,
          directory: compactDir,
        }));
      } catch {
        try {
          window.localStorage.setItem(ROOM_GROUPS_CACHE_KEY, JSON.stringify({
            version: 1,
            origin: ROOM_CACHE_ORIGIN,
            cachedAt: Date.now(),
            projects: compactProjects,
            directory: [],
          }));
        } catch { /* QuotaExceededError or disabled storage */ }
      }
    } catch { /* storage optional */ }
  }

  function buildHydratedRoomFromCache(snap, matchedGroup = null) {
    return {
      workspaceDir: snap.workspaceDir,
      title: snap.title || matchedGroup?.title || "",
      ...(snap.isCustomGroup || matchedGroup?.isCustomGroup ? { isCustomGroup: true } : {}),
      ...(snap.kind || matchedGroup?.kind ? { kind: snap.kind || matchedGroup.kind } : {}),
      ...(snap.recipientRefsSupported ? { recipientRefsSupported: true } : {}),
      ...(snap.ownerAnonymousAlias ? { ownerAnonymousAlias: snap.ownerAnonymousAlias } : {}),
      ...(snap.sharedCloakSeat ? { sharedCloakSeat: snap.sharedCloakSeat } : {}),
      participants: Array.isArray(snap.participants) ? snap.participants.slice() : [],
      candidates: Array.isArray(snap.candidates) ? snap.candidates.slice() : [],
      pendingInvitations: Array.isArray(snap.pendingInvitations) ? snap.pendingInvitations.slice() : [],
      ...(Array.isArray(snap.activeWork) ? { activeWork: snap.activeWork.slice() } : {}),
      messages: Array.isArray(snap.messages) ? snap.messages.slice() : [],
      nextCursor: snap.nextCursor || null,
      _fromCache: true,
      _cachedAt: Number(snap.cachedAt) || 0,
    };
  }

  function ensureRoomSyncStrip() {
    if (roomSyncStripEl) return roomSyncStripEl;
    const existing = $("roomSyncStrip");
    if (existing) {
      roomSyncStripEl = existing;
      return roomSyncStripEl;
    }
    const strip = make("div", null, "room-sync-strip");
    strip.id = "roomSyncStrip";
    strip.setAttribute("role", "status");
    strip.setAttribute("aria-live", "polite");
    strip.hidden = true;
    const feed = $("feed");
    if (feed?.parentNode && typeof feed.parentNode.insertBefore === "function") {
      feed.parentNode.insertBefore(strip, feed);
    } else if (feed && typeof feed.insertBefore === "function") {
      feed.insertBefore(strip, feed.firstChild);
    }
    roomSyncStripEl = strip;
    return strip;
  }

  function clearRoomSyncRetryTimer() {
    if (roomSyncRetryTimer && typeof clearTimeout === "function") {
      clearTimeout(roomSyncRetryTimer);
    }
    roomSyncRetryTimer = null;
  }
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("beforeunload", clearRoomSyncRetryTimer);
  }

  function setRoomSyncStrip(mode, text = "", onRetry = null) {
    const strip = ensureRoomSyncStrip();
    if (!strip) return;
    if (!mode || mode === "idle") {
      strip.hidden = true;
      strip.className = "room-sync-strip";
      strip.replaceChildren();
      return;
    }
    const isWarn = mode === "stale_error";
    strip.hidden = false;
    strip.className = "room-sync-strip " + (isWarn ? "is-warn" : "is-syncing");
    strip.replaceChildren();
    strip.append(make("span", null, "room-sync-dot " + (isWarn ? "is-warn" : "is-syncing")));
    strip.append(make("span", text || (isWarn ? "同步暂未完成，当前展示本机已缓存记录" : "正在同步最新消息…"), "room-sync-text"));
    if (isWarn && typeof onRetry === "function") {
      strip.append(button("立即重试", () => {
        clearRoomSyncRetryTimer();
        void onRetry();
      }, "room-sync-retry"));
    }
    if ($("clock")) {
      $("clock").textContent = isWarn ? "同步暂未完成（展示缓存）" : "正在同步最新消息…";
    }
  }

  function renderEmptyLoadError(errObj, onRetry = null) {
    const emptyEl = $("empty");
    if (!emptyEl) return;
    emptyEl.replaceChildren();
    const box = make("div", null, "empty-error-box");
    const msg = errObj?.isTimeout
      ? "读取群聊超时，本机服务可能正忙，请重试。"
      : humanizeNetworkError(errObj, "暂时无法读取群聊记录，请点击重新加载。");
    box.append(make("p", msg, "empty-error-title"));
    box.append(button("重新加载", () => {
      if (typeof onRetry === "function") void onRetry();
      else reconnectToHub();
    }, "invite-btn empty-error-btn"));
    emptyEl.append(box);
  }
  const draft = new Map(), attempts = new Map();
  const draftDirtyRooms = new Set();
  const pendingAttachmentsByRoom = new Map();
  const uploadingCountByRoom = new Map();
  const getRoomAttachments = (targetWs = ws) => {
    const k = normWsKey(targetWs);
    return k ? (pendingAttachmentsByRoom.get(k) || []) : [];
  };
  const setRoomAttachments = (targetWs, list) => {
    const k = normWsKey(targetWs);
    if (!k) return;
    if (Array.isArray(list) && list.length) pendingAttachmentsByRoom.set(k, list.slice());
    else pendingAttachmentsByRoom.delete(k);
  };
  const getRoomUploadingCount = (targetWs = ws) => {
    const k = normWsKey(targetWs);
    return k ? (uploadingCountByRoom.get(k) || 0) : 0;
  };
  const deltaRoomUploadingCount = (targetWs, delta) => {
    const k = normWsKey(targetWs);
    if (!k) return;
    const next = Math.max(0, (uploadingCountByRoom.get(k) || 0) + delta);
    if (next > 0) uploadingCountByRoom.set(k, next);
    else uploadingCountByRoom.delete(k);
  };
  function normalizeDraftRecord(v) {
    if (!v || typeof v !== "object" || typeof v.text !== "string") return null;
    return {
      text: v.text,
      targets: Array.isArray(v.targets) ? v.targets : [],
      manualTargets: Array.isArray(v.manualTargets) ? v.manualTargets : [],
      boundMentions: Array.isArray(v.boundMentions) ? v.boundMentions.filter(b => b && typeof b.id === "string" && typeof b.tag === "string") : [],
      selectedRefs: v.selectedRefs && typeof v.selectedRefs === "object" ? v.selectedRefs : undefined,
      reply: v.reply && typeof v.reply === "object" ? v.reply : null,
      replySilent: Boolean(v.replySilent),
      defaultSendMode: v.defaultSendMode === "silent" ? "silent" : "all",
      anonymousMode: Boolean(v.anonymousMode),
      attachments: Array.isArray(v.attachments) ? v.attachments : [],
      mode: typeof v.mode === "string" ? v.mode : "all",
    };
  }
  function isNonEmptyDraft(v) {
    return Boolean(v && (v.text || v.reply || v.anonymousMode === true || (Array.isArray(v.targets) && v.targets.length) || (Array.isArray(v.attachments) && v.attachments.length)));
  }
  function readRoomDraft(targetWs) {
    const k = normWsKey(targetWs);
    if (!k) return null;
    try {
      const rawPerRoom = window.localStorage?.getItem(DRAFT_ROOM_PREFIX + k);
      if (rawPerRoom) {
        const parsed = normalizeDraftRecord(JSON.parse(rawPerRoom));
        if (parsed) {
          draft.set(targetWs, parsed);
          return parsed;
        }
      }
      const rawLegacy = window.localStorage?.getItem(DRAFT_STORE_KEY);
      if (rawLegacy) {
        const obj = JSON.parse(rawLegacy);
        if (obj && typeof obj === "object") {
          const hitKey = Object.hasOwn(obj, targetWs) ? targetWs : Object.keys(obj).find(key => sameWs(key, targetWs));
          const parsed = hitKey ? normalizeDraftRecord(obj[hitKey]) : null;
          if (parsed) {
            draft.set(targetWs, parsed);
            return parsed;
          }
        }
      }
      if (window.localStorage) return null;
    } catch { /* storage optional */ }
    return draft.get(targetWs) || null;
  }
  function writeRoomDraftToStorage(targetWs, record) {
    const k = normWsKey(targetWs);
    if (!k) return;
    const clean = isNonEmptyDraft(record) ? normalizeDraftRecord(record) : null;
    if (clean) draft.set(targetWs, clean);
    else draft.delete(targetWs);
    try {
      if (!window.localStorage) return;
      if (clean) window.localStorage.setItem(DRAFT_ROOM_PREFIX + k, JSON.stringify(clean));
      else window.localStorage.removeItem(DRAFT_ROOM_PREFIX + k);
      // Incrementally patch legacy key for that single room only (never clobber other tabs/rooms).
      let legacy = {};
      try {
        const prevRaw = window.localStorage.getItem(DRAFT_STORE_KEY);
        const parsed = prevRaw ? JSON.parse(prevRaw) : null;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) legacy = parsed;
      } catch { legacy = {}; }
      for (const existingKey of Object.keys(legacy)) {
        if (existingKey !== targetWs && sameWs(existingKey, targetWs)) delete legacy[existingKey];
      }
      if (clean) legacy[targetWs] = clean;
      else delete legacy[targetWs];
      window.localStorage.setItem(DRAFT_STORE_KEY, JSON.stringify(legacy));
    } catch { /* storage optional */ }
  }
  function syncCurrentDraftSnapshot(markDirty = true) {
    if (!ws) return;
    const k = normWsKey(ws);
    if (markDirty) draftDirtyRooms.add(k);
    else if (!draftDirtyRooms.has(k)) {
      notifyParentDraftDirty();
      return;
    }
    const val = $("text").value;
    const curAtts = getRoomAttachments(ws);
    const snap = {
      text: val,
      targets,
      manualTargets: manualTargets.slice(),
      boundMentions: boundMentions.slice(),
      selectedRefs,
      reply,
      replySilent,
      defaultSendMode,
      anonymousMode,
      attachments: curAtts.slice(),
      mode: $("mode").value,
    };
    writeRoomDraftToStorage(ws, isNonEmptyDraft(snap) ? snap : null);
    notifyParentDraftDirty();
  }
  function persistRoomAttachmentsToDraft(targetWs) {
    if (!targetWs) return;
    draftDirtyRooms.add(normWsKey(targetWs));
    if (sameWs(ws, targetWs)) {
      syncCurrentDraftSnapshot(true);
      return;
    }
    const atts = getRoomAttachments(targetWs).slice();
    const prev = readRoomDraft(targetWs) || {
      text: "", targets: [], manualTargets: [], selectedRefs: undefined,
      reply: null, replySilent: false, defaultSendMode: "all", mode: "all",
    };
    const next = { ...prev, attachments: atts };
    writeRoomDraftToStorage(targetWs, isNonEmptyDraft(next) ? next : null);
  }
  let lastReportedDraftDirty = false;
  function notifyParentDraftDirty() {
    if (!isEmbedded || !window.parent || window.parent === window) return;
    try {
      const dialogOpen = Boolean($("dialog")?.open || $("attachmentViewerDialog")?.open);
      const reportOpen = Boolean($("reportPanel") && !$("reportPanel").hidden && $("reportPanel").open !== false);
      const hasDraft = Boolean(visibleText($("text")?.value)) || getRoomAttachments(ws).length > 0 || getRoomUploadingCount(ws) > 0 ||
        document.activeElement === $("text") || dialogOpen || reportOpen || $("thoughtPanel")?.open === true;
      if (hasDraft === lastReportedDraftDirty) return;
      lastReportedDraftDirty = hasDraft;
      window.parent.postMessage({ type: "exo:roomDraftDirty", dirty: hasDraft }, url.origin || "*");
    } catch { /* ignore */ }
  }
  let groups = [], overviewDirectory = [], mobileDevices = [];
  let ws = "", room = null, messages = [], cursor = null, era = 0, pending = false, pendingBlocking = false, busy = false;
  let readAbortController = null;
  let targets = [], manualTargets = [], boundMentions = [], selectedRefs, reply = null, replySilent = false, defaultSendMode = "all", anonymousMode = false;
  let pendingHotReloadBuildId = "", hotReloadTimer = null, hotReloadTriggeredBuildId = "";
  let pendingHotRestore = null;
  try {
    const rawHotRestore = window.sessionStorage?.getItem(HOT_RESTORE_KEY);
    if (rawHotRestore) {
      window.sessionStorage.removeItem(HOT_RESTORE_KEY);
      const parsedRestore = JSON.parse(rawHotRestore);
      if (parsedRestore && typeof parsedRestore === "object" && typeof parsedRestore.ws === "string" &&
          (!parsedRestore.at || (Date.now() - Number(parsedRestore.at)) <= 60000)) {
        pendingHotRestore = parsedRestore;
      }
    }
  } catch { /* sessionStorage optional */ }
  let userPinnedComposerHeight = 0;
  let isImeComposing = false, lastCompositionEndMs = 0;
  let allowUnknownMentionBroadcastForText = "";
  const tempExcludedIds = new Set();
  let activeThread = null;
  let threadPickMode = false;
  let threadReturnAnchor = null;
  let threadReturnScrollTop = 0;
  let threadReturnAutoFollow = true;
  const textBoundMentionIds = new Set();
  const autoInsertedMentionTags = new Set();
  const mentionState = { open: false, query: "", start: -1, end: -1, activeIdx: 0, items: [] };
  let mentionBlurTimer = null;
  let pickInsertedSpan = null;
  let codexBgState = { loaded: false, enabled: false, running: false, restartRequired: false, codexAvailable: true, busy: false };
  let modalSequence = 0, lastSyncAt = 0;
  let directTarget = null, directSeq = 0, directState = null, contextCache = new Map();
  let initialized = false, pendingRoomSelect = "";
  const expandedFullTextByRoom = new Map();
  const expandedTechDetailByRoom = new Map();
  const expandedProcessFoldByRoom = new Map();
  const expandedReceiptByRoom = new Map();
  const expandedLiveMoreByRoom = new Map();
  let lastRoomSnapshotSig = "";
  let loadedOlderPrefix = false;
  let autoFollowBottom = true;
  let lastFeedScrollTop = 0;
  let programmaticScrollUntil = 0;
  let unreadNewMsgCount = 0;
  const FEED_BOTTOM_THRESHOLD = 48;
  function updateNewMessagesPill() {
    const pill = $("newMessagesPill");
    if (!pill) return;
    if (unreadNewMsgCount > 0 && !autoFollowBottom) {
      pill.textContent = "有 " + unreadNewMsgCount + " 条新消息 ↓";
      pill.hidden = false;
    } else {
      pill.hidden = true;
      pill.textContent = "";
    }
  }
  function clearNewMessagesPill() {
    unreadNewMsgCount = 0;
    updateNewMessagesPill();
  }
  function isFeedAtBottom(feed, threshold = FEED_BOTTOM_THRESHOLD) {
    if (!feed) return true;
    return (feed.scrollHeight - feed.scrollTop - feed.clientHeight) <= threshold;
  }
  function adjustFeedScrollTop(feed, nextTop) {
    if (!feed) return;
    programmaticScrollUntil = Date.now() + 120;
    feed.scrollTop = Math.max(0, Number(nextTop) || 0);
    lastFeedScrollTop = feed.scrollTop;
  }
  function scrollFeedToBottom(feed) {
    if (!feed) return;
    adjustFeedScrollTop(feed, feed.scrollHeight);
  }
  function roomOpenSet(map, key) {
    const k = String(key || "");
    if (!map.has(k)) map.set(k, new Set());
    return map.get(k);
  }
  function captureReadAnchor(feed) {
    if (!feed) return null;
    const feedRect = feed.getBoundingClientRect();
    if (!feedRect || feedRect.height <= 0) return null;
    const openBodies = feed.querySelectorAll("article[data-msg-id] details[data-fulltext][open] .body");
    for (const el of openBodies) {
      const r = el.getBoundingClientRect();
      if (r.bottom > feedRect.top + 1 && r.top < feedRect.bottom - 1) {
        const msgId = el.closest("article[data-msg-id]")?.dataset?.msgId;
        if (msgId) return { msgId, kind: "fullbody", top: r.top - feedRect.top };
      }
    }
    const articles = feed.querySelectorAll("article[data-msg-id]");
    for (const el of articles) {
      const r = el.getBoundingClientRect();
      if (r.bottom > feedRect.top + 1) {
        return { msgId: el.dataset.msgId, kind: "article", top: r.top - feedRect.top };
      }
    }
    return null;
  }
  function restoreReadAnchor(feed, anchor) {
    if (!feed || !anchor || !anchor.msgId) return false;
    const feedRect = feed.getBoundingClientRect();
    const row = Array.from($("list").children).find(el => el.dataset?.msgId === anchor.msgId);
    if (!row) return false;
    const target = anchor.kind === "fullbody"
      ? (row.querySelector("details[data-fulltext][open] .body") || row)
      : row;
    const nextRect = target.getBoundingClientRect();
    const delta = (nextRect.top - feedRect.top) - anchor.top;
    if (Math.abs(delta) > 0.5) adjustFeedScrollTop(feed, feed.scrollTop + delta);
    return true;
  }
  function syncDomOpenStatesToMemory() {
    const feed = $("feed");
    if (!feed || !ws) return;
    const fullSet = roomOpenSet(expandedFullTextByRoom, ws);
    for (const d of feed.querySelectorAll("details[data-fulltext]")) {
      const id = d.dataset.fulltext;
      if (!id) continue;
      if (d.open) fullSet.add(id);
      else fullSet.delete(id);
    }
    const receiptSet = roomOpenSet(expandedReceiptByRoom, ws);
    for (const d of feed.querySelectorAll("details[data-receipt]")) {
      const id = d.dataset.receipt;
      if (!id) continue;
      if (d.open) receiptSet.add(id);
      else receiptSet.delete(id);
    }
    const techSet = roomOpenSet(expandedTechDetailByRoom, ws);
    for (const d of feed.querySelectorAll("details[data-tech-detail]")) {
      const id = d.dataset.techDetail;
      if (!id) continue;
      if (d.open) techSet.add(id);
      else techSet.delete(id);
    }
    const foldSet = roomOpenSet(expandedProcessFoldByRoom, ws);
    for (const d of feed.querySelectorAll("details[data-process-fold]")) {
      const id = d.dataset.processFold;
      if (!id) continue;
      if (d.open) foldSet.add(id);
      else foldSet.delete(id);
    }
  }

  // Light / Dark theme toggle (no external storage)
  const themeQuery = url.searchParams.get("theme");
  const mediaDark = () => !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  function applyTheme(next) {
    if (next === "dark" || next === "light") document.documentElement.setAttribute("data-theme", next);
    else document.documentElement.removeAttribute("data-theme");
    const isDark = next === "dark" || (next !== "light" && mediaDark());
    if ($("themeToggle")) {
      $("themeToggle").textContent = isDark ? "浅色" : "深色";
      $("themeToggle").title = isDark ? "切换到浅色界面" : "切换到深色界面";
    }
  }
  applyTheme(themeQuery === "dark" || themeQuery === "light" ? themeQuery : "");
  if ($("themeToggle")) {
    $("themeToggle").onclick = () => {
      const current = document.documentElement.getAttribute("data-theme");
      const isDark = current === "dark" || (!current && mediaDark());
      applyTheme(isDark ? "light" : "dark");
    };
  }
  function closeExcludePopup() {
    if ($("excludePopup")) {
      $("excludePopup").hidden = true;
      $("excludePopup").classList?.remove?.("from-header");
    }
    if ($("excludeBtn")) $("excludeBtn").setAttribute("aria-expanded", "false");
    if ($("quickMuteExcludeBtn")) $("quickMuteExcludeBtn").setAttribute("aria-expanded", "false");
  }
  let avatarMenuPrevParent = null;
  function closeAvatarContextMenu() {
    const menu = $("avatarContextMenu");
    if (!menu) return;
    if (typeof menu.hidePopover === "function") {
      try {
        if (menu.matches?.(":popover-open")) menu.hidePopover();
      } catch { /* ignore */ }
    }
    if (avatarMenuPrevParent && menu.parentNode && menu.parentNode !== avatarMenuPrevParent) {
      try { avatarMenuPrevParent.append(menu); } catch { /* ignore */ }
    }
    avatarMenuPrevParent = null;
    menu.hidden = true;
    menu.replaceChildren();
  }
  if ($("avatarContextMenu")) {
    $("avatarContextMenu").addEventListener?.("toggle", ev => {
      if (ev?.newState === "closed") {
        const menu = $("avatarContextMenu");
        if (menu) {
          if (avatarMenuPrevParent && menu.parentNode && menu.parentNode !== avatarMenuPrevParent) {
            try { avatarMenuPrevParent.append(menu); } catch { /* ignore */ }
          }
          avatarMenuPrevParent = null;
          menu.hidden = true;
          menu.replaceChildren();
        }
      }
    });
  }
  function closeAllPopovers() {
    if ($("roomMenu")) $("roomMenu").hidden = true;
    if ($("roomMenuBtn")) $("roomMenuBtn").setAttribute("aria-expanded", "false");
    if ($("sendModeMenu")) $("sendModeMenu").hidden = true;
    if ($("sendSplitBtn")) $("sendSplitBtn").setAttribute("aria-expanded", "false");
    closeExcludePopup();
    closeAvatarContextMenu();
  }
  if ($("embeddedReportBtn")) {
    $("embeddedReportBtn").onclick = () => { closeAllPopovers(); $("openReport")?.click(); };
  }
  if ($("roomMenuBtn")) {
    $("roomMenuBtn").onmousedown = e => { e?.stopPropagation?.(); };
    $("roomMenuBtn").onclick = e => {
      e?.stopPropagation?.();
      const menu = $("roomMenu");
      if (!menu) return;
      const nextOpen = menu.hidden;
      closeAllPopovers();
      menu.hidden = !nextOpen;
      $("roomMenuBtn").setAttribute("aria-expanded", String(nextOpen));
    };
  }
  if ($("sendSplitBtn")) {
    $("sendSplitBtn").onmousedown = e => { e?.preventDefault?.(); e?.stopPropagation?.(); };
    $("sendSplitBtn").onclick = e => {
      e?.stopPropagation?.();
      const menu = $("sendModeMenu");
      if (!menu) return;
      const nextOpen = menu.hidden;
      closeAllPopovers();
      menu.hidden = !nextOpen;
      $("sendSplitBtn").setAttribute("aria-expanded", String(nextOpen));
    };
  }
  if ($("modeOptAll")) {
    $("modeOptAll").onclick = e => {
      e?.stopPropagation?.();
      defaultSendMode = "all";
      replySilent = false;
      closeAllPopovers();
      syncCurrentDraftSnapshot();
      composer();
      notifyRemoteDraftMetaChange();
    };
  }
  if ($("modeOptSilent")) {
    $("modeOptSilent").onclick = e => {
      e?.stopPropagation?.();
      defaultSendMode = "silent";
      if (reply) replySilent = true;
      manualTargets = [];
      boundMentions = [];
      textBoundMentionIds.clear();
      autoInsertedMentionTags.clear();
      targets = [];
      selectedRefs = undefined;
      hideUnknownMentionNotice();
      closeAllPopovers();
      syncCurrentDraftSnapshot();
      composer();
      notifyRemoteDraftMetaChange();
    };
  }
  if ($("modeOptAnonymous")) {
    $("modeOptAnonymous").onclick = e => {
      e?.stopPropagation?.();
      anonymousMode = !anonymousMode;
      closeAllPopovers();
      syncCurrentDraftSnapshot();
      composer();
      notifyRemoteDraftMetaChange();
    };
  }
  if ($("anonBadgeBtn")) {
    $("anonBadgeBtn").onclick = e => {
      e?.stopPropagation?.();
      if (busy) return;
      anonymousMode = false;
      syncCurrentDraftSnapshot();
      composer();
      notifyRemoteDraftMetaChange();
    };
  }
  if ($("summary")) {
    $("summary").onclick = () => { if (room && !busy) openMembersDialog(); };
    $("summary").onkeydown = e => {
      if ((e.key === "Enter" || e.key === " ") && room && !busy) { e.preventDefault(); openMembersDialog(); }
    };
  }
  if (typeof document.addEventListener === "function") {
    document.addEventListener("click", e => {
      const target = e?.target;
      const inRoomMenu = target && ($("roomMenu")?.contains?.(target) || $("roomMenuBtn")?.contains?.(target));
      const inSendMenu = target && ($("sendModeMenu")?.contains?.(target) || $("sendSplitBtn")?.contains?.(target));
      const inExcludeMenu = target && ($("excludePopup")?.contains?.(target) || $("excludeBtn")?.contains?.(target) || $("quickMuteExcludeBtn")?.contains?.(target));
      const inAvatarMenu = target && $("avatarContextMenu")?.contains?.(target);
      const inMentionZone = target && ($("mentionPopup")?.contains?.(target) || $("pick")?.contains?.(target) || $("unknownMentionPick")?.contains?.(target) || $("text")?.contains?.(target));
      if (!inRoomMenu && $("roomMenu") && !$("roomMenu").hidden) {
        $("roomMenu").hidden = true;
        $("roomMenuBtn")?.setAttribute("aria-expanded", "false");
      }
      if (!inSendMenu && $("sendModeMenu") && !$("sendModeMenu").hidden) {
        $("sendModeMenu").hidden = true;
        $("sendSplitBtn")?.setAttribute("aria-expanded", "false");
      }
      if (!inExcludeMenu && $("excludePopup") && !$("excludePopup").hidden) {
        closeExcludePopup();
      }
      if (!inAvatarMenu && $("avatarContextMenu") && !$("avatarContextMenu").hidden) {
        closeAvatarContextMenu();
      }
      if (!inMentionZone && mentionState.open) {
        closeMentionPopup();
      }
    });
    document.addEventListener("keydown", e => {
      if (e?.key === "Escape") {
        closeAllPopovers();
        if (mentionState.open) closeMentionPopup();
      }
    });
  }

  const HOST_ORDER = ["antigravity", "codex", "api-observer", "dsh", "mobile"];
  const HOST_META = {
    antigravity: { label: "Antigravity（反重力）", short: "反重力", abbr: "反", cls: "host-ag" },
    codex: { label: "Codex", short: "Codex", abbr: "Cx", cls: "host-codex" },
    "api-observer": { label: "API 助手", short: "API助手", abbr: "助", cls: "host-api" },
    dsh: { label: "DSH", short: "DSH", abbr: "DS", cls: "host-dsh" },
    mobile: { label: "手机（ShellMind）", short: "手机", abbr: "机", cls: "host-mobile" },
  };
  const hostInfo = hostId => HOST_META[hostId] || { label: hostId || "其他成员", short: hostId || "成员", abbr: "员", cls: "" };
  let noticeIsConnectionError = false;
  const notify = (text, actionOpts = null) => {
    const el = $("notice");
    if (!el) return;
    const displayText = text ? (typeof humanizeUiError === "function" ? humanizeUiError(text) : String(text)) : "";
    if (displayText && text && displayText !== String(text).trim() && typeof console !== "undefined" && typeof console.warn === "function") {
      try { console.warn("[exoskeleton-room] raw notice:", text); } catch { /* ignore */ }
    }
    noticeIsConnectionError = Boolean(displayText && actionOpts?.isConnectionError === true);
    if (!actionOpts || !actionOpts.actionLabel || typeof actionOpts.onAction !== "function") {
      el.textContent = displayText;
      return;
    }
    el.replaceChildren();
    if (displayText) el.append(make("span", displayText));
    const actBtn = button(actionOpts.actionLabel, () => {
      void actionOpts.onAction();
    }, "notice-action-btn");
    el.append(actBtn);
  };
  function clearConnectionErrorNotice() {
    if (noticeIsConnectionError) {
      noticeIsConnectionError = false;
      notify("");
    }
  }
  function isTransientNetworkError(e) {
    if (!e) return false;
    const name = String(e.name || "");
    const msg = String(e.message || e || "");
    if (name === "TimeoutError" || name === "AbortError") return true;
    return /signal timed out|timed?\s*out|failed to fetch|networkerror|load failed|fetch failed|econnrefused|econnreset|err_network|network request failed|aborted/i.test(msg);
  }
  function humanizeNetworkError(e, fallback = "请求暂时未完成，请稍后重试。") {
    if (!e) return fallback;
    if (isTransientNetworkError(e)) return "与本机服务连接暂时中断，可点击重连";
    const msg = String(e.message || "").trim();
    if (!msg) return fallback;
    if (/^(?:typeerror|syntaxerror|error):/i.test(msg) && /fetch|network|json|timeout|abort/i.test(msg)) {
      return "与本机服务连接暂时中断，可点击重连";
    }
    return typeof humanizeUiError === "function" ? humanizeUiError(msg, fallback) : msg;
  }
  let postSendRetryTimer = null;
  function reconnectToHub() {
    clearConnectionErrorNotice();
    if (sseSource) {
      try { sseSource.close(); } catch { /* ignore */ }
      sseSource = null;
    }
    connectRoomSse();
    void loadMobileDevices();
    void loadCodexBackgroundReceive();
    if (!initialized || !groups.length) {
      void initialize();
      return;
    }
    if (ws) void read(false, "", false, true);
    else void initialize();
  }
  function showConnectionLostNotice() {
    notify("与本机服务连接暂时中断，可点击重连", {
      actionLabel: "重新连接",
      onAction: reconnectToHub,
      isConnectionError: true,
    });
  }
  const clock = t => t && Number.isFinite(Date.parse(t)) ?
    new Date(t).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }) : "";
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const EXPOSED_UUID_RE = /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{6,10}(?:\.\.\.|…)[0-9a-f]{4,8}|p-[0-9a-f]{22}|group-[a-z0-9]{4,32}|room-[0-9a-f-]{8,}|SD-[0-9a-z]{4,16}-[0-9a-z]{1,12})\b/gi;
  const cleanExposedUuid = text => String(text || "")
    .replace(EXPOSED_UUID_RE, "")
    .replace(/\(\s*\)|（\s*）|\[\s*\]/g, "")
    .replace(/\s*[·•]\s*(?=[·•]|$)/g, "")
    .replace(/^[·•\s\-—:：]+|[·•\s\-—:：]+$/g, "")
    .trim();
  const isUuidHint = hint => {
    const s = String(hint || "").trim();
    if (!s) return true;
    return UUID_RE.test(s) || /^[0-9a-f]{6,10}(?:\.\.\.|…)[0-9a-f]{4,8}$/i.test(s) ||
      /^(?:p-[0-9a-f]{22}|group-[a-z0-9]{4,32}|room-[0-9a-f-]{8,}|SD-[0-9a-z]{4,16}-[0-9a-z]{1,12})$/i.test(s);
  };
  const isAnonId = id => /^anon-\d{4}$/.test(String(id || ""));
  const isSelfAnonMessage = m => Boolean(m && (m.selfAnonymous === true || (m.self === true && (m.anonymous === true || isAnonId(m.fromId)))));
  const isPublicCloakMessage = m => Boolean(m && !isSelfAnonMessage(m) && (isAnonId(m.fromId) || m.anonymous === true));
  const RAW_SENDER_TOKEN_RE = /^(?:human(?::[a-z0-9._-]+)?|shellmind(?::[a-z0-9._-]+)?|antigravity(?::[a-z0-9._-]+)?|codex(?::[a-z0-9._-]+)?|dsh(?::[a-z0-9._-]+)?)$/i;
  const RAW_RELAY_HEADER_LINE_RE = /^(?:\[|【)?来自\s+[^\r\n\]】]{1,80}?\s*的跨会话消息(?:\]|】)?\s*(?:[:：]\s*)?/;
  function formatKnownSenderName(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    if (/^human(?::.*)?$/i.test(s)) return "我";
    if (/^shellmind(?::.*)?$/i.test(s)) return "手机 ShellMind";
    if (/^antigravity(?::.*)?$/i.test(s)) return "反重力";
    if (/^codex(?::.*)?$/i.test(s)) return "Codex";
    if (/^dsh(?::.*)?$/i.test(s)) return "DSH";
    return "";
  }
  function cleanMachineTokensInText(text) {
    return String(text || "")
      .replace(/\bshellmind:shellmind-[a-z0-9._-]+\b/gi, "手机 ShellMind")
      .replace(/\bshellmind:[a-z0-9._-]{4,}\b/gi, "手机 ShellMind")
      .replace(/\bhuman:[a-z0-9._-]+\b/gi, "我");
  }
  function cleanRoomPreviewText(raw) {
    let s = String(raw || "").replace(/\r\n/g, "\n").trim();
    if (!s) return "";
    s = s.replace(RAW_RELAY_HEADER_LINE_RE, "").trim();
    s = cleanMachineTokensInText(s);
    s = s.replace(/(?:\n|^)(?:\[附件\]|【附件】|【附件清单】|\[附件清单\])[\s\S]*$/i, "").trim();
    s = s.replace(/\[附件[:：]([^\]]+)\][^\n]*/g, "[附件：$1]").trim();
    s = s.replace(/\s+/g, " ").trim();
    return s || (String(raw || "").includes("附件") ? "[附件]" : "");
  }
  function humanSenderName(rawName, fromId) {
    if (isAnonId(fromId)) {
      const cleanedAnon = cleanExposedUuid(rawName || "");
      return cleanedAnon || ("同伴 " + String(fromId).slice(5));
    }
    if (fromId === "owner") return "我";
    if (fromId === "system") return "系统";
    const knownFromId = formatKnownSenderName(fromId);
    if (knownFromId && (!rawName || RAW_SENDER_TOKEN_RE.test(String(rawName).trim()))) {
      return knownFromId;
    }
    const knownRaw = formatKnownSenderName(rawName);
    if (knownRaw) return knownRaw;
    let participant = null;
    if (fromId) {
      participant = (room?.participants || []).find(p => p && p.id === fromId) ||
        overviewDirectory.find(p => p && p.id === fromId) ||
        (room?.candidates || []).find(p => p && p.id === fromId) ||
        null;
    }
    const fromParticipant = participant ? cleanExposedUuid(cleanMachineTokensInText(participant.name || "")) : "";
    if (fromParticipant) return formatKnownSenderName(fromParticipant) || fromParticipant;
    const fromRaw = cleanExposedUuid(cleanMachineTokensInText(rawName || ""));
    if (fromRaw) return formatKnownSenderName(fromRaw) || fromRaw;
    if (participant?.hostId && HOST_META[participant.hostId]) return HOST_META[participant.hostId].short;
    if (knownFromId) return knownFromId;
    return "成员";
  }
  const label = p => {
    const cleanName = formatKnownSenderName(p.name) || cleanExposedUuid(cleanMachineTokensInText(p.name || "")) || (p.hostId && HOST_META[p.hostId] ? HOST_META[p.hostId].short : "成员");
    const rawHint = cleanMachineTokensInText(p.sessionHint || "");
    const hint = !isUuidHint(p.sessionHint) && rawHint !== cleanName ? cleanExposedUuid(rawHint) : "";
    return [cleanName, hint].filter(Boolean).join(" · ");
  };
  const shortMemberName = p => {
    const raw = humanSenderName(p?.name || p?.from || "", p?.id || p?.fromId || "");
    return raw.length > 18 ? raw.slice(0, 17) + "…" : raw;
  };
  const avatarText = (name, hostId) => {
    if (hostId && HOST_META[hostId]) return HOST_META[hostId].abbr;
    const clean = String(name || "员").replace(/^(?:反重力|Codex|DSH|机主|手机)\s*·\s*/i, "").trim();
    return Array.from(clean || String(name || "员"))[0] || "员";
  };
  const baseDirName = dir => {
    if (!dir) return "";
    const parts = String(dir).split(/[\\/]/).filter(Boolean);
    const last = parts[parts.length - 1] || "";
    const prev = parts.length >= 2 ? parts[parts.length - 2] : "";
    if (/^default-workspace$/i.test(last)) return "默认工作区";
    if (/^scratch$/i.test(last) && UUID_RE.test(prev)) return "临时草稿";
    if (UUID_RE.test(last)) return "临时工作区";
    if (/^desktop$/i.test(last) && parts.some(seg => /^\.dsh$/i.test(seg))) return "DSH 主窗口";
    return last || dir;
  };
  const cleanTitleText = (raw, dir) => {
    const t = cleanExposedUuid(String(raw || "").trim());
    if (!t || /^default-workspace$/i.test(t) || /^scratch$/i.test(t) || UUID_RE.test(t) || /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\s*\/\s*scratch/i.test(t)) {
      return baseDirName(dir) || "项目群聊";
    }
    return t;
  };
  const isCustomWs = id => /^group-[a-z0-9]{4,32}$/i.test(String(id || ""));
  const isCustomGroup = p => Boolean(p && (p.isCustomGroup === true || p.kind === "custom" || isCustomWs(p.workspaceDir)));
  const groupTitle = p => {
    if (p?.workspaceDir === "@all") return "全员群";
    if (isCustomGroup(p)) return cleanExposedUuid(String(p?.title || "").trim()) || "自建群聊";
    const title = cleanTitleText(p?.title, p?.workspaceDir);
    const same = groups.filter(g => g.workspaceDir !== "@all" && !isCustomGroup(g) && cleanTitleText(g.title, g.workspaceDir) === title);
    if (!p?.workspaceDir || same.length < 2) return title;
    const parent = (g, count) => g.workspaceDir.split(/[\\/]/).filter(Boolean).slice(-count - 1, -1).join("/");
    for (let depth = 1; depth <= 3; depth++) {
      const part = parent(p, depth);
      if (part && !UUID_RE.test(part) && !same.some(g => !sameWs(g.workspaceDir, p.workspaceDir) && parent(g, depth) === part))
        return title + " · " + part;
    }
    return title + " · 项目 " + (same.findIndex(g => sameWs(g.workspaceDir, p.workspaceDir)) + 1);
  };
  const targetable = () => (room?.participants || []).filter(p => p.canSend);
  const recipients = ids => ids.map(id => targetable().find(p => p.id === id)).filter(Boolean);
  const defaultProject = () => groups.find(g => g.workspaceDir !== "@all" && !isCustomGroup(g) && g.active) || groups.find(g => g.workspaceDir !== "@all" && !isCustomGroup(g));

  function syncTopLinks() {
    const activeProject = ws && ws !== "@all" && !isCustomWs(ws) ? ws : (defaultProject()?.workspaceDir || "");
    const homeHref = activeProject ? "/?" + new URLSearchParams({ workspaceDir: activeProject }) : "/";
    $("home").href = homeHref;
    if (activeProject) {
      $("team").href = "/team?" + new URLSearchParams({ workspaceDir: activeProject });
      $("team").removeAttribute("aria-disabled");
      const targetGroup = groups.find(g => sameWs(g.workspaceDir, activeProject));
      $("team").title = "查看「" + groupTitle(targetGroup || { workspaceDir: activeProject }) + "」协作进度";
    } else {
      $("team").href = "/team";
      $("team").setAttribute("aria-disabled", "true");
      $("team").title = "当前暂无已挂载项目，请先在首页打开项目";
    }
  }
  $("team").onclick = e => {
    if ($("team").getAttribute("aria-disabled") === "true") {
      e.preventDefault();
      notify("当前暂无已挂载项目，请先返回首页打开一个项目后再看协作进度。");
    }
  };

  function buildRequestSignal(timeoutMs, externalSignal) {
    const timeoutSig = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(timeoutMs) : undefined;
    if (!externalSignal) return timeoutSig;
    if (!timeoutSig) return externalSignal;
    if (typeof AbortSignal.any === "function") return AbortSignal.any([externalSignal, timeoutSig]);
    return externalSignal;
  }

  function createTimedRequestSignal(timeoutMs, externalSignal) {
    let timedOut = false;
    let timer = null;
    if (typeof AbortController === "function") {
      const ac = new AbortController();
      const onExtAbort = () => {
        try { ac.abort(); } catch { /* ignore */ }
      };
      if (externalSignal) {
        if (externalSignal.aborted) {
          onExtAbort();
        } else {
          externalSignal.addEventListener?.("abort", onExtAbort, { once: true });
        }
      }
      if (timeoutMs > 0 && typeof setTimeout === "function") {
        timer = setTimeout(() => {
          timedOut = true;
          try { ac.abort(); } catch { /* ignore */ }
        }, timeoutMs);
      }
      return {
        signal: ac.signal,
        didTimeout: () => timedOut,
        cleanup: () => {
          if (timer && typeof clearTimeout === "function") clearTimeout(timer);
          timer = null;
          externalSignal?.removeEventListener?.("abort", onExtAbort);
        },
      };
    }
    return {
      signal: buildRequestSignal(timeoutMs, externalSignal),
      didTimeout: () => timedOut,
      markTimeout: () => { timedOut = true; },
      cleanup: () => {
        if (timer && typeof clearTimeout === "function") clearTimeout(timer);
        timer = null;
      },
    };
  }

  const READ_ONLY_ROOM_ACTIONS = new Set([
    "projects", "history", "context", "conversation",
    "thread_view", "thread_list", "claim_list", "claim_affected", "requirement_snapshot", "draft_get",
  ]);
  function waitWithSignal(ms, externalSignal) {
    return new Promise((resolve, reject) => {
      if (externalSignal?.aborted) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
        return;
      }
      const timer = setTimeout(() => {
        if (externalSignal && onAbort) externalSignal.removeEventListener?.("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
      };
      if (externalSignal) externalSignal.addEventListener?.("abort", onAbort, { once: true });
    });
  }

  async function request(body, externalSignal = null, reqOpts = null) {
    const defaultTimeout = (body.action === "send" || body.action === "join")
      ? 90000
      : ((body.action === "history" || body.action === "projects") ? ROOM_HISTORY_TIMEOUT_MS : 20000);
    const timeoutMs = (reqOpts && Number.isFinite(reqOpts.timeoutMs) && reqOpts.timeoutMs > 0)
      ? reqOpts.timeoutMs
      : defaultTimeout;
    const retryDelays = (!reqOpts?.noRetry && READ_ONLY_ROOM_ACTIONS.has(body?.action)) ? [250, 600] : [];
    const maxAttempts = 1 + retryDelays.length;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      let res;
      const timed = createTimedRequestSignal(timeoutMs, externalSignal);
      let raceTimer = null;
      try {
        const fetchPromise = fetch("/api/exoskeleton/project-room", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
          cache: "no-store", redirect: "error",
          signal: timed.signal,
        });
        if (typeof AbortController !== "function" && timeoutMs > 0 && typeof setTimeout === "function") {
          res = await Promise.race([
            fetchPromise,
            new Promise((_, reject) => {
              raceTimer = setTimeout(() => {
                timed.markTimeout?.();
                const te = new Error("Request timed out");
                te.name = "TimeoutError";
                reject(te);
              }, timeoutMs);
            }),
          ]);
        } else {
          res = await fetchPromise;
        }
      } catch (e) {
        if (externalSignal?.aborted && !timed.didTimeout()) throw e;
        const isTimeoutErr = timed.didTimeout() || String(e?.name || "") === "TimeoutError" || /timed?\s*out/i.test(String(e?.message || ""));
        if (isTimeoutErr) {
          throw Object.assign(Error("请求超时，与本机服务连接暂时中断，可点击重连"), {
            isConnectionLost: true,
            isTimeout: true,
            originalName: "TimeoutError",
          });
        }
        if (attempt < retryDelays.length && isTransientNetworkError(e)) {
          await waitWithSignal(retryDelays[attempt], externalSignal);
          continue;
        }
        if (isTransientNetworkError(e)) {
          throw Object.assign(Error("与本机服务连接暂时中断，可点击重连"), {
            isConnectionLost: true,
            originalName: e?.name || "",
          });
        }
        throw e;
      } finally {
        if (raceTimer && typeof clearTimeout === "function") clearTimeout(raceTimer);
        timed.cleanup();
      }
      let data;
      try {
        data = await res.json();
      } catch {
        if (attempt < retryDelays.length) {
          await waitWithSignal(retryDelays[attempt], externalSignal);
          continue;
        }
        throw Object.assign(Error("与本机服务连接暂时中断，可点击重连"), { isConnectionLost: true });
      }
      if (data.workspaceDir && body.workspaceDir && !sameWs(data.workspaceDir, body.workspaceDir))
        throw Error("项目不一致，未显示这批内容。");
      if ((!res.ok || data.ok !== true) && !data.partial)
        throw Object.assign(Error(data.error || "未收到有效回执。"), { reason: data.reason, status: res.status });
      clearConnectionErrorNotice();
      return data;
    }
  }

  async function loadMobileDevices() {
    try {
      const res = await fetch("/api/exoskeleton/mobile/report-desk", {
        method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "devices" }),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.ok === false) return;
      mobileDevices = (data.devices || []).filter(d => d?.verified === true && typeof d.deviceId === "string" && d.deviceId)
        .map(d => ({
          id: "mobile:" + d.deviceId,
          deviceId: d.deviceId,
          hostId: "mobile",
          name: d.deviceName || "已配对手机",
          sessionHint: d.deviceId.slice(-6),
          active: d.connected === true || (d.connected == null && d.online === true),
          appVersion: d.appVersion || "",
          lastVerifiedAt: d.lastVerifiedAt || "",
          canReport: d.canReport === true,
          reports: (data.reports || []).filter(r => r?.deviceId === d.deviceId).slice(0, 6),
        }));
      renderDirectRoster();
    } catch {
      /* Mobile report desk is optional for room view. */
    }
  }

  async function loadCodexBackgroundReceive() {
    try {
      const res = await fetch("/api/exoskeleton/codex/background-receive", {
        method: "GET", mode: "same-origin", cache: "no-store", redirect: "error",
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || data.ok !== true) return;
      const prevSig = JSON.stringify([codexBgState.loaded, codexBgState.enabled, codexBgState.running]);
      codexBgState = {
        loaded: true,
        enabled: Boolean(data.enabled),
        running: Boolean(data.running),
        restartRequired: Boolean(data.restartRequired),
        codexAvailable: data.codexAvailable !== false,
        busy: false,
      };
      const nextSig = JSON.stringify([codexBgState.loaded, codexBgState.enabled, codexBgState.running]);
      if (prevSig !== nextSig && room && messages.length) render();
    } catch {
      /* Optional endpoint; never surface errors in rooms view. */
    }
  }

  async function enableCodexBackgroundReceive() {
    if (codexBgState.busy) return;
    codexBgState = { ...codexBgState, busy: true };
    if (room && messages.length) render();
    try {
      const res = await fetch("/api/exoskeleton/codex/background-receive", {
        method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "enable" }),
        signal: AbortSignal.timeout(10000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.ok !== true) {
        throw Error(data?.error || "暂时无法开启后台接收。");
      }
      codexBgState = {
        loaded: true,
        enabled: true,
        running: Boolean(data.running),
        restartRequired: !data.running,
        codexAvailable: true,
        busy: false,
      };
      notify(data.running
        ? "Codex 后台接收已连通，后续消息可直接送达。"
        : "已开启允许后台接收，方便时重开一次 Codex 桌面端即永久生效，不会打断当前对话");
      if (room && messages.length) render();
    } catch (e) {
      codexBgState = { ...codexBgState, busy: false };
      notify("开启后台接收失败：" + (e.message || "稍后重试"));
      if (room && messages.length) render();
    }
  }

  async function fetchProjectsList(signal = null) {
    let data = null;
    try {
      data = await request({ action: "projects", summary: "overview" }, signal);
      if (Array.isArray(data.directory)) overviewDirectory = data.directory;
    } catch (e) {
      if (signal?.aborted || e?.name === "AbortError") throw e;
      try {
        data = await request({ action: "projects", includeImplicitSingle: false }, signal, { noRetry: Boolean(e?.isTimeout) });
      } catch (fallbackErr) {
        if (!signal?.aborted && fallbackErr?.name !== "AbortError") {
          if (room && messages.length > 0) {
            setRoomSyncStrip("stale_error", "同步暂未完成，当前展示本机已缓存记录", () => reconnectToHub());
          } else if (!room) {
            if ($("title") && $("title").textContent === "正在读取群聊…") $("title").textContent = "群聊暂未连通";
            renderEmptyLoadError(fallbackErr, () => reconnectToHub());
          }
        }
        throw fallbackErr;
      }
    }
    try {
      if (data && Array.isArray(data.projects)) {
        saveRoomGroupsCache(roomList(data), overviewDirectory);
      }
    } catch { /* keep fetchProjectsList resilient */ }
    return data;
  }

  function isImplicitSingleProjectRoom(p) {
    if (!p || !p.workspaceDir) return false;
    if (p.workspaceDir === "@all" || isCustomGroup(p)) return false;
    if (p.implicitSingleRoom === true) return true;
    if (typeof p.memberCount === "number" && p.memberCount < 2 && !(Number(p.pendingInvitationsCount) > 0)) {
      if (typeof p.realGroupMessageCount === "number") return p.realGroupMessageCount === 0;
      if (typeof p.messageCount === "number") return p.messageCount === 0;
    }
    return false;
  }

  function roomList(data) {
    if (!Array.isArray(data.projects)) throw Error("无法核对群聊列表。");
    const rank = p => p.workspaceDir === "@all" ? 2 : isCustomGroup(p) ? 1 : 0;
    return data.projects
      .filter(p => p?.workspaceDir && !isImplicitSingleProjectRoom(p))
      .sort((a, b) => rank(b) - rank(a));
  }

  function mergedDirectory() {
    const map = new Map();
    const put = (p, extra = {}) => {
      if (!p?.id || !p?.hostId) return;
      const prev = map.get(p.id);
      const roomIds = new Set([...(prev?.roomIds || []), ...(p.roomIds || []), ...(extra.roomId ? [extra.roomId] : [])]);
      map.set(p.id, {
        ...(prev || {}),
        ...p,
        workspaceDir: p.workspaceDir || prev?.workspaceDir || "",
        projectName: p.projectName || prev?.projectName || baseDirName(p.workspaceDir || prev?.workspaceDir || ""),
        active: Boolean(p.active || prev?.active),
        canSend: p.canSend !== undefined ? p.canSend : prev?.canSend,
        roomIds: [...roomIds],
        inCurrentRoom: extra.inCurrentRoom ?? prev?.inCurrentRoom ?? (ws ? roomIds.has(ws) : false),
        isCandidate: extra.isCandidate ?? prev?.isCandidate ?? false,
      });
    };
    for (const p of overviewDirectory) put(p);
    for (const p of room?.participants || []) put(p, { roomId: ws, inCurrentRoom: true, isCandidate: false });
    for (const p of room?.candidates || []) put(p, { isCandidate: true });
    return [...map.values()].sort((a, b) => Number(b.active) - Number(a.active) || String(a.name || "").localeCompare(String(b.name || "")));
  }

  function renderRoomRow(p, isAll) {
    const id = p.workspaceDir;
    const custom = isCustomGroup(p);
    const row = button("", () => {
      closeMobileSidebar();
      showChatView();
      change(id);
    }, "room-btn" + (isAll ? " is-all" : custom ? " is-custom" : ""));
    row.disabled = busy;
    row.title = isAll ? "全员群 · 汇总所有当前活跃的对话" : custom ? "自建群聊 · " + groupTitle(p) : ("项目群聊 · " + groupTitle(p));
    row.setAttribute("aria-current", String(!directTarget && id === ws));
    const title = groupTitle(p);
    const icon = make("span", isAll ? "全" : (Array.from(title)[0] || "群"), "room-icon");
    const meta = make("div", null, "room-meta");
    const topLine = make("div", null, "room-line");
    topLine.append(make("span", title, "room-name"));
    const badges = make("span", null, "room-badges");
    const count = id === ws && room ? (room.participants?.length || 0) : p.memberCount;
    if (Number.isFinite(count)) badges.append(make("span", count + " 人", count > 0 ? "badge ok" : "badge"));
    const unread = id === ws && room ? countRoomUnread(messages) : p.unreadCount;
    if (Number.isFinite(unread) && unread > 0) badges.append(make("span", unread + " 未读", "badge warn"));
    if (p.active && !isAll && !custom) badges.append(make("span", "当前", "badge ok"));
    topLine.append(badges);
    const lastFromClean = p.lastFrom ? humanSenderName(p.lastFrom, "") : "";
    const cleanedPreview = cleanRoomPreviewText(p.lastPreview);
    const subText = isAll ? (cleanedPreview || "汇总当前活跃的对话") :
      (cleanedPreview ? (lastFromClean ? lastFromClean + ": " : "") + cleanedPreview : (custom ? "自建群聊" : baseDirName(id)));
    meta.append(topLine, make("span", subText, "room-preview"));
    row.append(icon, meta);
    return row;
  }

  function countRoomUnread(list) {
    let n = 0;
    for (const m of list || []) {
      if (m.kind !== "group" && m.kind !== "join") continue;
      for (const t of m.targets || []) if (t.readConfirmed !== true) n++;
    }
    return n;
  }

  let sidebarDialogue;
  function privateDialogueEntry(cls) {
    const entry = button("从私聊开始", () => {
      closeMobileSidebar();
      window.openThoughtDialogue(null, null, $("filter").value.trim());
    }, cls);
    entry.setAttribute("aria-haspopup", "dialog");
    entry.setAttribute("aria-controls", "thoughtPanel");
    return entry;
  }

  function renderDirectRoster() {
    const filter = $("filter").value.trim().toLowerCase();
    const container = $("directRoster");
    container.replaceChildren();
    const desktop = mergedDirectory();
    const allMembers = [...desktop, ...mobileDevices];
    $("memberCount").textContent = allMembers.length + " 位";
    // A discussion is independent of the roster, even with no matching member.
    if (!sidebarDialogue && typeof window.openThoughtDialogue === "function") {
      const sidebar = $("sideScroll");
      sidebarDialogue = privateDialogueEntry("invite-btn");
      sidebar.insertBefore(sidebarDialogue, sidebar.firstChild);
    }
    if (!allMembers.length && sidebarDialogue) return;
    let rendered = 0;
    for (const hostId of HOST_ORDER) {
      const info = hostInfo(hostId);
      const list = allMembers.filter(m => m.hostId === hostId).filter(m => {
        if (!filter) return true;
        return [m.name, m.sessionHint, m.projectName, m.workspaceDir, info.label, info.short].join(" ").toLowerCase().includes(filter);
      });
      const group = make("div", null, "host-group " + info.cls);
      group.dataset.hostGroup = hostId;
      const head = make("div", null, "host-head");
      const left = make("span", null, "flex");
      left.style.gap = "0";
      left.append(make("span", null, "host-dot"), make("span", info.label));
      const activeCnt = list.filter(m => m.active).length;
      head.append(left, make("span", list.length ? (activeCnt + "/" + list.length + " 活跃") : "暂无"));
      group.append(head);
      if (!list.length) {
        if (!filter) {
          const emptyHostHint = hostId === "mobile"
            ? "暂未连接已验证手机，可点顶栏「手机汇报」查看。"
            : (hostId === "api-observer"
              ? "暂未添加 API 助手，点顶部「+ API 助手」即可用独立额度添加。"
              : "当前未发现该软件会话。");
          group.append(make("small", emptyHostHint, "small"));
        } else {
          continue;
        }
      }
      for (const m of list) {
        rendered++;
        const row = button("", () => {
          closeMobileSidebar();
          openDirectView(m);
        }, "member-btn");
        const liveSide = resolveLiveMember(m);
        row.disabled = busy;
        row.setAttribute("aria-current", String(directTarget?.id === m.id));
        if (m.hostId !== "mobile") {
          row.oncontextmenu = e => openAvatarContextMenu(e, liveSide, { source: "sidebar" });
        }
        const av = make("span", avatarText(m.name, m.hostId), "m-avatar " + info.cls);
        if (liveSide?.muted) {
          updateAvatarMuteAppearance(av, avatarText(m.name, m.hostId), info.cls, true);
        } else {
          av.append(make("span", null, "status-dot" + (m.active ? " on" : "")));
        }
        const meta = make("div", null, "room-meta");
        const line1 = make("div", null, "room-line");
        const displayName = formatKnownSenderName(m.name) || cleanExposedUuid(cleanMachineTokensInText(m.name || "")) || label(m);
        line1.append(make("span", displayName, "room-name"));
        const tag = m.active ? "活跃" : "闲置";
        line1.append(make("span", tag, m.active ? "badge ok" : "badge"));
        const cleanHint = !isUuidHint(m.sessionHint) ? cleanExposedUuid(cleanMachineTokensInText(m.sessionHint)) : "";
        const sub = hostId === "mobile"
          ? [m.appVersion ? "v" + m.appVersion : "ShellMind", cleanHint && cleanHint !== displayName ? cleanHint : ""].filter(Boolean).join(" · ")
          : [m.projectName || baseDirName(m.workspaceDir), cleanHint && cleanHint !== displayName ? cleanHint : ""].filter(Boolean).join(" · ");
        meta.append(line1, make("span", sub || info.short, "room-preview"));
        row.append(av, meta);
        group.append(row);
      }
      container.append(group);
    }
    if (filter && !rendered) {
      container.append(make("small", "未找到匹配的成员。"));
    }
  }

  function showGroups() {
    const filter = $("filter").value.trim().toLowerCase();
    $("channelAll").replaceChildren();
    if ($("customChannels")) $("customChannels").replaceChildren();
    $("channels").replaceChildren();
    $("switch").replaceChildren(new Option("请选择群聊", ""));
    const allRoom = groups.find(g => g.workspaceDir === "@all");
    const customRooms = groups.filter(g => isCustomGroup(g));
    const projectRooms = groups.filter(g => g.workspaceDir !== "@all" && !isCustomGroup(g));
    if (allRoom) {
      $("switch").add(new Option(groupTitle(allRoom), allRoom.workspaceDir));
      $("channelAll").append(renderRoomRow(allRoom, true));
      const allCnt = ws === "@all" && room ? (room.participants?.length || 0) : allRoom.memberCount;
      $("allCount").textContent = Number.isFinite(allCnt) ? allCnt + " 位活跃" : "";
    }
    let shownCustom = 0;
    for (const p of customRooms) {
      $("switch").add(new Option("自建 · " + groupTitle(p), p.workspaceDir));
      if (filter && ![p.title, p.workspaceDir, groupTitle(p)].join(" ").toLowerCase().includes(filter)) continue;
      shownCustom++;
      if ($("customChannels")) $("customChannels").append(renderRoomRow(p, false));
    }
    if ($("customCount")) $("customCount").textContent = customRooms.length + " 个";
    if ($("customChannels") && !shownCustom) {
      $("customChannels").append(make("small", filter ? "没有匹配的自建群聊。" : "暂无自建群聊，点「+ 新建群聊」即可拉人建群。"));
    }
    if ($("createGroupBtn")) $("createGroupBtn").disabled = busy;
    if ($("topCreateGroupBtn")) $("topCreateGroupBtn").disabled = busy;
    let shownProjects = 0;
    for (const p of projectRooms) {
      $("switch").add(new Option(groupTitle(p), p.workspaceDir));
      if (filter && ![p.title, p.workspaceDir, groupTitle(p)].join(" ").toLowerCase().includes(filter)) continue;
      shownProjects++;
      $("channels").append(renderRoomRow(p, false));
    }
    $("projectCount").textContent = projectRooms.length + " 个";
    if (!shownProjects) {
      $("channels").append(make("small", filter ? "没有匹配的项目群。" : "暂未挂载项目群，可在首页打开工作区。"));
    }
    $("switch").value = ws;
    $("switch").disabled = busy;
    syncTopLinks();
    renderDirectRoster();
  }

  function closeMobileSidebar() {
    $("sidebar").classList.remove("expanded");
    $("sidebar").classList.remove("embedded-open");
    $("toggleSidebar").setAttribute("aria-expanded", "false");
    if ($("embeddedRosterBtn")) $("embeddedRosterBtn").setAttribute("aria-expanded", "false");
    if ($("embeddedScrim")) $("embeddedScrim").classList.remove("open");
  }
  $("toggleSidebar").onclick = () => {
    const open = $("sidebar").classList.toggle("expanded");
    $("toggleSidebar").setAttribute("aria-expanded", String(open));
  };
  if ($("embeddedRosterBtn")) {
    $("embeddedRosterBtn").onclick = () => {
      const open = $("sidebar").classList.toggle("embedded-open");
      $("embeddedRosterBtn").setAttribute("aria-expanded", String(open));
      if ($("embeddedScrim")) $("embeddedScrim").classList.toggle("open", open);
    };
  }
  if ($("embeddedScrim")) {
    $("embeddedScrim").onclick = closeMobileSidebar;
  }

  function showChatView() {
    directTarget = null;
    $("directView").hidden = true;
    $("chatView").hidden = false;
    $("viewBadge").textContent = ws === "@all" ? "全员群" : isCustomWs(ws) ? "自建群聊" : (ws ? "项目群聊" : "");
    $("viewBadge").hidden = true;
    showGroups();
  }

  function findMemberById(id, fallbackHostId, fallbackName) {
    if (!id) return null;
    const found = mergedDirectory().find(m => m.id === id);
    if (found) return found;
    if (fallbackHostId || fallbackName) {
      return { id, hostId: fallbackHostId || "", name: fallbackName || id, sessionHint: "", active: false, canSend: false, roomIds: [] };
    }
    return null;
  }

  function resolveReplyAuthor(m) {
    if (!m || !m.fromId || m.self || m.fromId === "owner" || m.fromId === "system") return null;
    return targetable().find(p => p.id === m.fromId) || null;
  }

  function stripMentionTagsFromText(rawText, tagsToStrip) {
    let text = String(rawText || "");
    if (!text || !tagsToStrip.length) return text;
    const sorted = [...new Set(tagsToStrip.filter(Boolean))].sort((a, b) => b.length - a.length);
    for (const tag of sorted) {
      const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp("(^|[\\s，。！？、；：（）()\\[\\]【】,\"'“”])" + escaped + "(?=$|[\\s，。！？、；：（）()\\[\\]【】,.!?:;,\"'“”])\\s*", "gi");
      text = text.replace(re, "$1");
    }
    return text.replace(/^[ \t]+/, "").replace(/[ \t]{2,}/g, " ");
  }

  function hideUnknownMentionNotice() {
    allowUnknownMentionBroadcastForText = "";
    const bar = $("unknownMentionNotice");
    if (bar) bar.hidden = true;
    if ($("unknownMentionText")) $("unknownMentionText").textContent = "";
  }

  function showUnknownMentionNotice(tokens) {
    const bar = $("unknownMentionNotice");
    const txt = $("unknownMentionText");
    const list = (tokens || []).slice(0, 3).join("、");
    const msg = "没找到 " + list + "，已暂停发送，避免误发给全群 AI";
    if (bar && txt) {
      txt.textContent = msg;
      bar.hidden = false;
    } else {
      notify(msg);
    }
  }

  function uniqueMentionLabel(member, pool = targetable()) {
    const base = shortMemberName(member);
    const peers = Array.isArray(pool) ? pool : [];
    const sameBase = peers.filter(p => shortMemberName(p).toLowerCase() === base.toLowerCase());
    if (sameBase.length <= 1) return base;
    const hint = !isUuidHint(member?.sessionHint) ? cleanExposedUuid(member.sessionHint) : "";
    if (hint) {
      const dupHint = sameBase.filter(p => {
        const h = !isUuidHint(p?.sessionHint) ? cleanExposedUuid(p.sessionHint) : "";
        return h.toLowerCase() === hint.toLowerCase();
      });
      if (dupHint.length <= 1) return base + "（" + hint + "）";
    }
    const full = cleanExposedUuid(member?.name || "") || String(member?.name || "");
    if (full.length > 17) {
      const tail = full.slice(-6).trim();
      const dupTail = sameBase.filter(p => (cleanExposedUuid(p?.name || "") || String(p?.name || "")).slice(-6).trim().toLowerCase() === tail.toLowerCase());
      if (dupTail.length <= 1) return base + "（" + tail + "）";
    }
    const proj = String(member?.projectName || "").trim();
    if (proj) {
      const dupProj = sameBase.filter(p => String(p?.projectName || "").trim().toLowerCase() === proj.toLowerCase());
      if (dupProj.length <= 1) return base + "（" + proj + "）";
    }
    const idxNum = sameBase.indexOf(member);
    return base + "（#" + (idxNum >= 0 ? idxNum + 1 : 1) + "）";
  }

  // Share the same address book and duplicate-name disambiguation as @.
  // Names are for preview only; the service resolves selected ids against this room.
  function thoughtRoster(data) {
    const eligible = (data.participants || []).filter(p => p.canSend && p.id && p.hostId);
    return {roomId:data.workspaceDir, members:eligible.map(p=>({
      hostId:p.hostId, participantId:p.id, name:uniqueMentionLabel(p,eligible),
    }))};
  }
  window.thoughtRoomRoster = () => room && ws && sameWs(room.workspaceDir, ws) ? thoughtRoster(room) : null;
  window.thoughtRoomMembers = async roomId => {
    // A deep link may not have opened the source room. Ask for its directory only.
    const data=await request({action:"history",workspaceDir:roomId,participantsOnly:true});
    if(!data.participantsOnly || !sameWs(data.workspaceDir,roomId)) throw Error("暂时无法核对原群成员。");
    return thoughtRoster(data);
  };

  function startReplyTo(m) {
    if (busy || !m) return;
    const nextAuthor = resolveReplyAuthor(m);
    const nextAuthorTag = nextAuthor ? ("@" + uniqueMentionLabel(nextAuthor)).toLowerCase() : "";
    const nextAuthorBaseTag = nextAuthor ? ("@" + shortMemberName(nextAuthor)).toLowerCase() : "";
    const tagsToStrip = [];
    for (const tag of autoInsertedMentionTags) {
      const tl = tag ? tag.toLowerCase() : "";
      if (tl && tl !== nextAuthorTag && tl !== nextAuthorBaseTag) tagsToStrip.push(tag);
    }
    for (const b of boundMentions) {
      if (nextAuthor && b.id === nextAuthor.id) continue;
      if (b.tag) tagsToStrip.push(b.tag);
    }
    const prevIds = new Set([...targets, ...manualTargets, ...textBoundMentionIds]);
    for (const pid of prevIds) {
      if (nextAuthor && pid === nextAuthor.id) continue;
      const prevMember = targetable().find(p => p.id === pid);
      if (prevMember) {
        tagsToStrip.push("@" + uniqueMentionLabel(prevMember));
        tagsToStrip.push("@" + shortMemberName(prevMember));
        const cleanFull = cleanExposedUuid(prevMember.name || "");
        if (cleanFull) tagsToStrip.push("@" + cleanFull);
      }
    }
    const box = $("text");
    if (box && tagsToStrip.length) {
      const cleaned = stripMentionTagsFromText(box.value, tagsToStrip);
      if (cleaned !== box.value) {
        box.value = cleaned;
        try { box.setSelectionRange(cleaned.length, cleaned.length); } catch { /* ignore */ }
      }
    }
    // Immediately clear any previous unrelated recipient selection.
    manualTargets = [];
    boundMentions = [];
    textBoundMentionIds.clear();
    autoInsertedMentionTags.clear();
    targets = [];
    selectedRefs = undefined;
    reply = m;
    replySilent = false;
    hideUnknownMentionNotice();
    closeMentionPopup();
    autoGrowTextarea();
    syncAddressingState();
    syncCurrentDraftSnapshot();
    composer();
    notifyRemoteDraftMetaChange();
    $("text").focus();
  }

  function nudgeUnreadRecipients(m) {
    if (busy || !room || !m) return;
    const latestMsg = messages.find(x => x.id === m.id) || m;
    const pool = targetable();
    const poolById = new Map(pool.map(p => [p.id, p]));
    const unreadMembers = [];
    const seen = new Set();
    for (const t of Array.isArray(latestMsg.targets) ? latestMsg.targets : []) {
      if (!t || t.readConfirmed === true || !t.id || seen.has(t.id)) continue;
      const live = poolById.get(t.id);
      if (live) {
        seen.add(live.id);
        unreadMembers.push(live);
      }
    }
    if (!unreadMembers.length) {
      notify("当前已无在群且未读的收件人，无需再提醒。");
      return;
    }
    const box = $("text");
    if (box) {
      const tagsToStrip = [];
      for (const tag of autoInsertedMentionTags) {
        if (tag) tagsToStrip.push(tag);
      }
      for (const b of boundMentions) {
        if (b?.tag) tagsToStrip.push(b.tag);
      }
      if (tagsToStrip.length) {
        const cleaned = stripMentionTagsFromText(box.value, tagsToStrip);
        if (cleaned !== box.value) box.value = cleaned;
      }
    }
    const unreadIds = unreadMembers.map(p => p.id);
    const replyAuthor = resolveReplyAuthor(latestMsg);
    manualTargets = unreadIds;
    boundMentions = [];
    textBoundMentionIds.clear();
    autoInsertedMentionTags.clear();
    targets = [];
    selectedRefs = undefined;
    reply = latestMsg;
    replySilent = Boolean(replyAuthor && !unreadIds.includes(replyAuthor.id));
    hideUnknownMentionNotice();
    closeMentionPopup();
    if (box && !visibleText(box.value)) {
      localDraftRevision += 1;
      box.value = "提醒看一下这条消息";
      try { box.setSelectionRange(box.value.length, box.value.length); } catch { /* ignore */ }
    }
    autoGrowTextarea();
    syncAddressingState();
    syncCurrentDraftSnapshot();
    composer();
    notifyRemoteDraftMetaChange();
    box?.focus?.();
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + " KB";
    return (n / (1024 * 1024)).toFixed(1) + " MB";
  }

  function isSafeUploadUrl(u) {
    return typeof u === "string" && u.startsWith("/api/exoskeleton/project-room/upload/") && !u.includes("..");
  }

  function attachmentExtOf(att) {
    const rawName = String(att?.name || att?.url || att?.path || "").split(/[?#]/)[0];
    const dot = rawName.lastIndexOf(".");
    if (dot < 0 || dot === rawName.length - 1) return "";
    return rawName.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10);
  }

  function isPdfAttachment(att) {
    const ext = attachmentExtOf(att);
    const mime = String(att?.mime || "").toLowerCase();
    return ext === "pdf" || mime === "application/pdf";
  }

  function isTextPreviewableAttachment(att) {
    if (!att || att.kind === "image" || isPdfAttachment(att)) return false;
    const ext = attachmentExtOf(att);
    if (ext && TEXT_PREVIEW_EXTS.has(ext)) return true;
    const mime = String(att.mime || "").toLowerCase();
    return mime.startsWith("text/") || mime.includes("json") || mime.includes("xml") || mime.includes("yaml") || mime.includes("javascript");
  }

  function buildAttachmentDownloadUrl(att) {
    if (!isSafeUploadUrl(att?.url)) return "";
    const name = typeof att?.name === "string" && att.name.trim() ? att.name.trim() : "";
    return att.url + "?download=1" + (name ? ("&name=" + encodeURIComponent(name)) : "");
  }

  function extractUploadShaFromUrl(u) {
    if (!isSafeUploadUrl(u)) return "";
    const tail = u.slice("/api/exoskeleton/project-room/upload/".length);
    const m = /^sha-([a-f0-9]{16,64})\./i.exec(tail);
    return m ? m[1].toLowerCase() : "";
  }

  function inferThoughtMime(att) {
    if (typeof att?.mime === "string" && att.mime.trim()) return att.mime.split(";")[0].trim();
    const ext = attachmentExtOf(att);
    const map = {
      png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", bmp: "image/bmp",
      pdf: "application/pdf", md: "text/markdown", txt: "text/plain", json: "application/json", csv: "text/csv",
      cdxml: "application/xml", xml: "application/xml",
    };
    return map[ext] || (att?.kind === "image" ? "image/png" : "application/octet-stream");
  }

  function normalizeThoughtRegion(region) {
    if (!region || typeof region !== "object") return null;
    const x = Number(region.x);
    const y = Number(region.y);
    const width = Number(region.width ?? region.w);
    const height = Number(region.height ?? region.h);
    if (![x, y, width, height].every(Number.isFinite)) return null;
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1.0001 || y + height > 1.0001) return null;
    const round4 = n => Math.round(n * 10000) / 10000;
    return {
      x: Math.max(0, Math.min(1, round4(x))),
      y: Math.max(0, Math.min(1, round4(y))),
      width: Math.max(0.0001, Math.min(1, round4(width))),
      height: Math.max(0.0001, Math.min(1, round4(height))),
    };
  }

  // Strictly aligns with Thought attachment ref contract: never leaks native local `path`.
  function buildThoughtAttachmentPayload(att, { messageId = "", region = null, anchorId = "", index = null } = {}) {
    if (!att || typeof att !== "object" || !isSafeUploadUrl(att.url)) return null;
    const sha256 = (typeof att.sha256 === "string" && att.sha256.trim())
      ? att.sha256.trim()
      : extractUploadShaFromUrl(att.url);
    const mime = inferThoughtMime(att);
    const normRegion = normalizeThoughtRegion(region);
    const size = Number.isFinite(Number(att.size)) && Number(att.size) >= 0 ? Math.floor(Number(att.size)) : 0;
    const rawIndex = (index !== undefined && index !== null) ? index : att.index;
    const attIndex = (typeof rawIndex === "number" && Number.isInteger(rawIndex) && rawIndex >= 0) ? rawIndex : null;
    return {
      id: String(att.id || ("att-" + (sha256 || "item").slice(0, 16))),
      url: att.url,
      sha256,
      name: String(att.name || "附件"),
      mime,
      kind: att.kind === "image" || mime.startsWith("image/") ? "image" : "file",
      size,
      ...(attIndex !== null ? { index: attIndex } : {}),
      ...(normRegion ? { region: normRegion } : {}),
      ...(messageId ? { messageId: String(messageId) } : {}),
      ...(anchorId ? { anchorId: String(anchorId) } : {}),
    };
  }

  function openThoughtWithPayload({ question = "", messageId = "", versionId = "", attachments = [] } = {}) {
    if (typeof window.openThoughtTopic !== "function") return;
    syncCurrentDraftSnapshot(false);
    const cleanAtts = (Array.isArray(attachments) ? attachments : []).filter(Boolean);
    const source = {
      clientKind: "room",
      roomId: ws,
      ...(messageId ? { messageId: String(messageId) } : {}),
      ...(versionId ? { versionId: String(versionId) } : {}),
      ...(cleanAtts.length ? { attachments: cleanAtts } : {}),
    };
    window.openThoughtTopic("", String(question || ""), source);
  }

  function openImageRegionClaimDialog(att, region, { messageId = "", index = null } = {}) {
    const norm = normalizeThoughtRegion(region);
    if (!att || !norm || !ws || !room || busy) return;
    const sha256 = (typeof att.sha256 === "string" && att.sha256.trim())
      ? att.sha256.trim()
      : (extractUploadShaFromUrl(att.url) || String(att.id || "img"));
    const coordLabel = "选区 (" + Math.round(norm.x * 100) + "%, " + Math.round(norm.y * 100) + "%, " +
      Math.round(norm.width * 100) + "% x " + Math.round(norm.height * 100) + "%)";
    modal(
      "记为原图精确标注",
      "该标注会绑定原图版本指纹与框选坐标，后续换新图时绝不张冠李戴。" + coordLabel,
      "保存标注",
      null,
    );
    const typeField = make("div", null, "dialog-field");
    typeField.append(make("label", "记录方式"));
    const typeSel = make("select");
    typeSel.add(new Option("仅保存原图框选标注", "anchor"));
    typeSel.add(new Option("原图框选并提出异议", "dispute"));
    typeSel.add(new Option("原图框选并补充证据", "evidence"));
    typeField.append(typeSel);

    const textField = make("div", null, "dialog-field");
    textField.append(make("label", "标注或异议说明"));
    const noteBox = make("textarea");
    noteBox.placeholder = "例如：这块反应条件字号偏小或箭头位置需要核对";
    const hint = make("small", "", "small");
    textField.append(noteBox, hint);
    $("people").append(typeField, textField);

    $("confirm").onclick = async () => {
      const desc = noteBox.value.trim();
      if (!desc) {
        hint.textContent = "请填写简短的标注或异议说明。";
        noteBox.focus();
        return;
      }
      $("confirm").disabled = true;
      busy = true; composer();
      try {
        const created = await request({
          action: "claim_create",
          workspaceDir: ws,
          kind: "image_region",
          ...(messageId ? { messageId } : {}),
          attachmentId: String(att.id || ("att-" + sha256.slice(0, 16))),
          ...(typeof index === "number" && Number.isInteger(index) && index >= 0 ? { attachmentIndex: index } : {}),
          fileName: String(att.name || "图片.png"),
          sha256,
          ...(isSafeUploadUrl(att.url) ? { url: att.url } : {}),
          mime: inferThoughtMime(att),
          ...(Number.isFinite(Number(att.size)) ? { size: Math.floor(Number(att.size)) } : {}),
          region: norm,
          caption: desc,
        });
        const modeVal = typeSel.value;
        if ((modeVal === "dispute" || modeVal === "evidence") && created?.anchorId) {
          await request({
            action: "claim_note",
            workspaceDir: ws,
            anchorId: created.anchorId,
            type: modeVal,
            text: desc,
            ...(messageId ? { sourceMessageId: messageId } : {}),
          });
        }
        $("dialog").close();
        busy = false;
        await read(false, "已保存原图框选标注（版本已锁定）。", false, false);
      } catch (e) {
        busy = false; composer();
        hint.textContent = "保存失败：" + e.message;
      } finally {
        $("confirm").disabled = false;
      }
    };
    noteBox.focus();
  }

  function openClaimNoteDialog(m) {
    if (!m?.id || !ws || !room || busy) return;
    let selectedQuote = "";
    try {
      const sel = String(getSelection?.()?.toString() || "").trim();
      if (sel && sel.length >= 2 && String(m.text || "").includes(sel)) {
        selectedQuote = sel.slice(0, 400);
      }
    } catch { /* ignore */ }
    const defaultQuote = selectedQuote || String(m.text || "").replace(/\s+/g, " ").trim().slice(0, 160);
    modal(
      "原句标注 / 证据 / 异议 / 更正",
      "所有附注均保留原句不变，按类型留痕；仅原作者或机主可提交更正说明。",
      "保存附注",
      null,
    );

    const quoteField = make("div", null, "dialog-field");
    quoteField.append(make("label", "引用原句（锁定在本条消息）"));
    const quoteInput = make("input");
    quoteInput.type = "text";
    quoteInput.value = defaultQuote;
    quoteInput.maxLength = 600;
    quoteField.append(quoteInput);

    const typeField = make("div", null, "dialog-field");
    typeField.append(make("label", "批注类型"));
    const typeSel = make("select");
    typeSel.add(new Option("补充证据", "evidence"));
    typeSel.add(new Option("提出异议", "dispute"));
    typeSel.add(new Option("作者更正", "correction"));
    typeSel.add(new Option("要求有变更", "requirement_change"));
    typeField.append(typeSel);

    const textField = make("div", null, "dialog-field");
    textField.append(make("label", "说明内容"));
    const noteBox = make("textarea");
    noteBox.placeholder = "例如：实测日志已证实软件有提示 / 本人复查后更正此处表述";
    const hint = make("small", "", "small");
    textField.append(noteBox, hint);

    $("people").append(quoteField, typeField, textField);

    $("confirm").onclick = async () => {
      const quoteText = quoteInput.value.trim();
      const noteText = noteBox.value.trim();
      const noteType = typeSel.value || "evidence";
      if (!quoteText) {
        hint.textContent = "引用原句不能为空。";
        quoteInput.focus();
        return;
      }
      if (!noteText) {
        hint.textContent = "请填写说明内容。";
        noteBox.focus();
        return;
      }
      $("confirm").disabled = true;
      busy = true; composer();
      try {
        const existing = (Array.isArray(m.claimAnchors) ? m.claimAnchors : [])
          .find(a => a && a.kind === "message_quote" && a.quote === quoteText);
        let anchorId = existing?.anchorId || "";
        if (!anchorId) {
          const created = await request({
            action: "claim_create",
            workspaceDir: ws,
            kind: "message_quote",
            messageId: m.id,
            quote: quoteText,
            ...(noteType === "requirement_change" ? { isRequirement: true } : {}),
          });
          anchorId = created.anchorId;
        }
        await request({
          action: "claim_note",
          workspaceDir: ws,
          anchorId,
          type: noteType,
          text: noteText,
          sourceMessageId: m.id,
        });
        $("dialog").close();
        busy = false;
        await read(false, "已记录原句附注（原话保持不变）。", false, false);
      } catch (e) {
        busy = false; composer();
        hint.textContent = "提交失败：" + e.message;
      } finally {
        $("confirm").disabled = false;
      }
    };
    noteBox.focus();
  }

  function openStaleCitationsDialog(m) {
    const staleList = Array.isArray(m?.staleCitations) ? m.staleCitations : [];
    if (!staleList.length || !ws || busy) return;
    modal(
      "依据有更新（" + staleList.length + " 处）",
      "以下原句在被本条引用后有了新更正、异议或证据；不会自动改写原消息，确认核对后可点「已核对知晓」。",
      "",
    );
    const typeLabel = {
      evidence: "补证据",
      dispute: "异议/反例",
      correction: "原作者更正",
      requirement_change: "要求变更",
    };
    for (const c of staleList) {
      const box = make("div", null, "provenance-anchor-box");
      const top = make("div", null, "flex spread");
      top.append(
        make("strong", (c.sectionKey ? ("小节 " + c.sectionKey + " · ") : "") + (c.badge || "依据有更新")),
        button("已核对知晓", async () => {
          if (busy) return;
          busy = true; composer();
          try {
            await request({
              action: "claim_ack",
              workspaceDir: ws,
              citationId: c.citationId,
              reviewedUpToSeq: c.currentNoteSeq,
              reviewNote: "已在群聊页原位核对变更差异",
            });
            $("dialog").close();
            busy = false;
            await read(false, "已确认知晓该依据更新（原消息内容保持不变）。", false, false);
          } catch (e) {
            busy = false; composer();
            notify("确认失败：" + e.message);
          }
        }, "thread-pick-btn"),
      );
      box.append(top);
      const q = c.anchor?.quote || c.anchor?.caption || c.anchor?.excerpt || "";
      if (q) box.append(make("div", "原句：" + q, "provenance-quote"));
      for (const u of Array.isArray(c.updates) ? c.updates : []) {
        const cls = u.type === "correction" ? " is-correction"
          : u.type === "dispute" ? " is-dispute"
          : u.type === "requirement_change" ? " is-req" : "";
        const row = make("div", null, "provenance-note-row" + cls);
        row.append(
          make("strong", (typeLabel[u.type] || u.type) + " · " + (u.actorName || "成员")),
          make("span", u.text || ""),
        );
        box.append(row);
      }
      $("people").append(box);
    }
  }

  async function openAnchorAffectedDialog(anchorId) {
    if (!anchorId || !ws || busy) return;
    modal("查看关联结论", "正在查找引用这句话的相关结论、消息与任务…", "");
    try {
      const res = await request({ action: "claim_affected", workspaceDir: ws, anchorId });
      $("people").replaceChildren();
      const list = Array.isArray(res?.affected) ? res.affected : [];
      if (!list.length) {
        $("people").append(make("p", "暂无引用这句话的结论或任务。"));
        return;
      }
      for (const item of list) {
        const row = make("div", null, "provenance-note-row" + (item.stale ? " is-dispute" : ""));
        const top = make("div", null, "flex spread");
        top.append(
          make("strong", (item.consumerLabel || item.consumerId) + (item.sectionKey ? (" · " + item.sectionKey) : "")),
          make("span", item.stale ? (item.badge || "依据有更新") : "已核对同步", item.stale ? "badge warn" : "badge ok"),
        );
        row.append(top);
        $("people").append(row);
      }
    } catch (e) {
      $("people").replaceChildren(make("p", "查询失败：" + e.message));
    }
  }
