/* Exoskeleton Cockpit Client: Dual-Speed Group Room Renderer (Framework F5)
 *
 * 零外部依赖浏览器脚本，同时兼容浏览器全局挂载 (window.ExoDualSpeedRoom)
 * 与 Node/vm 纯逻辑单元测试。
 *
 * 契约对齐：core/harness-v2-contracts.mjs
 * - 单份记录同时支撑“主时间线 + 折叠讨论串”，不做猜测式聚类。
 * - 人类发言、交付成果/附件、拍板结论、阻断项、反转结论必现主时间线。
 * - 针对历史版本成果（如 v2）的回复/拍板在点击瞬间锁死 refVersionId，绝不漂移到更新版本。
 * - 展开状态、草稿、滚动锚点仅保存在本端视图态，不做跨端同步。
 */
(function (root) {
  "use strict";

  var VISIBILITY = Object.freeze({
    MAIN: "main",
    THREAD: "thread",
  });

  var LIVE_STATES = Object.freeze({
    WAITING: "waiting",
    WORKING: "working",
    REPLIED: "replied",
    OFFLINE: "offline",
  });

  var DELIVERY_CHANNELS = Object.freeze({
    DIRECT_AS_USER: "direct_as_user",
    FALLBACK_PLAIN: "fallback_plain",
    QUEUED_NOTIFY: "queued_notify",
    FAILED: "failed",
  });

  var LIVE_STATE_LABELS = Object.freeze({
    waiting: "等待回复",
    working: "正在处理",
    replied: "已回复",
    offline: "已离线",
  });

  var CATCHUP_KIND_LABELS = Object.freeze({
    decision: "已拍板",
    deliverable: "新成果",
    blocker: "待处理",
    update: "新进展",
  });

  var ACTION_LABELS = Object.freeze({
    reply: "回复",
    approve: "选用此版",
    request_change: "提出修改",
  });

  function cleanStr(value, maxLen) {
    if (typeof value !== "string") return "";
    var trimmed = value.trim();
    if (typeof maxLen === "number" && maxLen > 0 && trimmed.length > maxLen) {
      return trimmed.slice(0, maxLen);
    }
    return trimmed;
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeAttr(value) {
    return escapeHtml(value);
  }

  function formatMultilineHtml(value) {
    return escapeHtml(value).replace(/\r?\n/g, "<br>");
  }

  function createDualSpeedRoomState(initial) {
    var src = initial && typeof initial === "object" ? initial : {};
    var expandedThreads = Object.create(null);
    if (src.expandedThreads && typeof src.expandedThreads === "object") {
      if (typeof Set !== "undefined" && (src.expandedThreads instanceof Set || Array.isArray(src.expandedThreads))) {
        src.expandedThreads.forEach(function (tid) {
          var key = cleanStr(tid, 128);
          if (key) expandedThreads[key] = true;
        });
      } else {
        Object.keys(src.expandedThreads).forEach(function (tid) {
          if (src.expandedThreads[tid]) {
            var key = cleanStr(tid, 128);
            if (key) expandedThreads[key] = true;
          }
        });
      }
    }
    return {
      expandAll: Boolean(src.expandAll),
      expandedThreads: expandedThreads,
      replyDraft: src.replyDraft || null,
      activeMessageId: cleanStr(src.activeMessageId, 128),
      highlightedVersionId: cleanStr(src.highlightedVersionId, 128),
      scrollPinnedToBottom: src.scrollPinnedToBottom !== false,
      syncScope: "local_only",
    };
  }

  function isThreadExpanded(expandedThreads, threadId) {
    if (!threadId || !expandedThreads) return false;
    if (typeof Set !== "undefined" && expandedThreads instanceof Set) {
      return expandedThreads.has(threadId);
    }
    if (Array.isArray(expandedThreads)) {
      return expandedThreads.indexOf(threadId) !== -1;
    }
    return Object.hasOwn(expandedThreads, threadId) && !!expandedThreads[threadId];
  }

  function normalizeLiveState(rawState) {
    var s = cleanStr(rawState, 32);
    if (
      s === LIVE_STATES.WAITING ||
      s === LIVE_STATES.WORKING ||
      s === LIVE_STATES.REPLIED ||
      s === LIVE_STATES.OFFLINE
    ) {
      return s;
    }
    return LIVE_STATES.REPLIED;
  }

  function normalizeDeliveryChannel(rawChannel) {
    var c = cleanStr(rawChannel, 32);
    if (
      c === DELIVERY_CHANNELS.DIRECT_AS_USER ||
      c === DELIVERY_CHANNELS.FALLBACK_PLAIN ||
      c === DELIVERY_CHANNELS.QUEUED_NOTIFY ||
      c === DELIVERY_CHANNELS.FAILED
    ) {
      return c;
    }
    return "";
  }

  function isMessageMainVisible(rawMsg) {
    var msg = rawMsg && typeof rawMsg === "object" ? rawMsg : {};
    var role = msg.fromId === "owner" || msg.role === "owner" ? "user" : cleanStr(msg.role, 32) || "assistant";
    var threadId = cleanStr(msg.threadId, 128);
    var attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
    var highlightsMain =
      role === "user" ||
      role === "human" ||
      Boolean(msg.isDecision || msg.isBlocker || msg.isReversal || msg.isDeliverable || msg.isDisagreement || msg.isCorrection || msg.needsHuman || approvalOf(msg)) ||
      ["decision","disagreement","correction","deliverable","blocker","reversal","failure","approval"].includes(msg.kind) ||
      attachments.length > 0;

    if (highlightsMain || !threadId) {
      return true;
    }
    return msg.visibility !== VISIBILITY.THREAD;
  }

  function extractFirstAttachmentVersion(attachments) {
    if (!Array.isArray(attachments)) return "";
    for (var i = 0; i < attachments.length; i += 1) {
      var att = attachments[i];
      if (!att || typeof att !== "object") continue;
      var ver = cleanStr(att.versionId || att.refVersionId, 128);
      if (ver) return ver;
    }
    return "";
  }

  function extractMessageVersionId(msg) {
    if (!msg || typeof msg !== "object") return "";
    return (
      cleanStr(msg.refVersionId, 128) ||
      cleanStr(msg.versionId, 128) ||
      extractFirstAttachmentVersion(msg.attachments)
    );
  }

  // The surviving row in a merged batch cannot tell us which earlier version
  // or discussion collided. Keep just the references, never a second body.
  function conflictRef(row) {
    return {threadId:cleanStr(row.threadId,128),refVersionId:extractMessageVersionId(row)};
  }

  function hasConflict(projected, id, version, thread) {
    const index = projected?.indexById;
    if (!index) return false;
    if (id) return Boolean(index[id]?.conflicts);
    if (!version && !thread) return false;
    return Object.values(index).some(entry=>entry.conflicts?.some(ref=>
      (!version || ref.refVersionId === version) && (!thread || ref.threadId === thread)));
  }

  function normalizeProjectedMessage(rawMsg, sourceIndex) {
    var msg = rawMsg && typeof rawMsg === "object" ? rawMsg : {};
    var id = cleanStr(msg.id, 128) || "msg-" + String(sourceIndex);
    var role = msg.fromId === "owner" || msg.role === "owner" ? "user" : cleanStr(msg.role, 32) || "assistant";
    var actor = cleanStr(msg.actor || msg.from, 64) || (role === "user" || role === "human" ? "我" : "助手");
    var threadId = cleanStr(msg.threadId, 128);
    var refMessageId = cleanStr(msg.refMessageId, 128);
    var refVersionId = extractMessageVersionId(msg);
    var attachments = Array.isArray(msg.attachments) ? msg.attachments.slice() : [];
    var isMain = isMessageMainVisible(msg);
    return {
      kind: isMain ? "message" : "thread_message",
      sourceIndex: sourceIndex,
      id: id,
      roomId: cleanStr(msg.roomId, 128),
      role: role,
      actor: actor,
      text: typeof msg.text === "string" ? msg.text : "",
      createdAt: cleanStr(msg.createdAt || msg.at, 64),
      visibility: isMain ? VISIBILITY.MAIN : VISIBILITY.THREAD,
      threadId: threadId,
      refMessageId: refMessageId,
      refVersionId: refVersionId,
      attachments: attachments,
      liveState: normalizeLiveState(msg.liveState),
      deliveryChannel: normalizeDeliveryChannel(msg.deliveryChannel),
      isDecision: Boolean(msg.isDecision || msg.kind === "decision"),
      isBlocker: Boolean(msg.isBlocker || msg.kind === "blocker" || msg.needsHuman),
      isReversal: Boolean(msg.isReversal || msg.kind === "reversal" || msg.isCorrection),
      isDeliverable: Boolean(msg.isDeliverable || msg.kind === "deliverable"),
      threadResolved: Boolean(msg.threadResolved),
      raw: msg,
    };
  }

  function formatActorsList(actors) {
    if (!Array.isArray(actors) || actors.length === 0) return "助手";
    if (actors.length <= 3) return actors.join("、");
    return actors.slice(0, 2).join("、") + "等 " + String(actors.length) + " 位";
  }

  function formatThreadSummaryText(actors, count, resolved) {
    var who = formatActorsList(actors);
    var verb = resolved ? "已讨论" : "讨论中";
    return who + verb + " · " + String(count) + " 条";
  }

  function buildThreadGroup(threadId, entries, expanded) {
    var actors = [];
    var actorSeen = Object.create(null);
    var refVersionIds = [];
    var versionSeen = Object.create(null);
    var allResolved = entries.length > 0;
    var hasActive = false;

    for (var i = 0; i < entries.length; i += 1) {
      var item = entries[i];
      if (item.actor && !actorSeen[item.actor]) {
        actorSeen[item.actor] = true;
        actors.push(item.actor);
      }
      if (item.refVersionId && !versionSeen[item.refVersionId]) {
        versionSeen[item.refVersionId] = true;
        refVersionIds.push(item.refVersionId);
      }
      if (item.liveState === LIVE_STATES.WORKING || item.liveState === LIVE_STATES.WAITING) {
        hasActive = true;
      }
      if (!item.threadResolved) {
        allResolved = false;
      }
    }

    var resolved = allResolved && !hasActive;
    var first = entries[0];
    var last = entries[entries.length - 1];

    return {
      kind: "thread_group",
      threadId: threadId,
      actors: actors,
      count: entries.length,
      summaryText: formatThreadSummaryText(actors, entries.length, resolved),
      expanded: Boolean(expanded),
      resolved: resolved,
      firstSourceIndex: first ? first.sourceIndex : -1,
      lastSourceIndex: last ? last.sourceIndex : -1,
      latestCreatedAt: last ? last.createdAt : "",
      refVersionIds: refVersionIds,
      messages: entries,
      visibleMessages: expanded ? entries.slice() : [],
    };
  }

  /**
   * 将双速度消息列表投影为主时间线项与折叠讨论行。
   * 保留每条消息的原话索引 (sourceIndex) 与 refVersionId，供跳转、右侧展开与版本锁定使用。
   */
  function projectRoomItems(messages, state) {
    var list = Array.isArray(messages) ? messages : [];
    var viewState = state && typeof state === "object" ? state : {};
    var expandAll = Boolean(viewState.expandAll);
    var expandedThreads = viewState.expandedThreads || {};

    var items = [];
    var indexById = Object.create(null);
    var mainCount = 0;
    var threadGroupCount = 0;
    var collapsedMessageCount = 0;

    var pendingThreadId = "";
    var pendingEntries = [];

    function flushPendingThread() {
      if (!pendingThreadId || pendingEntries.length === 0) {
        pendingThreadId = "";
        pendingEntries = [];
        return;
      }
      var expanded = expandAll || isThreadExpanded(expandedThreads, pendingThreadId);
      var group = buildThreadGroup(pendingThreadId, pendingEntries, expanded);
      items.push(group);
      threadGroupCount += 1;
      if (!expanded) {
        collapsedMessageCount += group.count;
      }
      pendingThreadId = "";
      pendingEntries = [];
    }

    for (var i = 0; i < list.length; i += 1) {
      var projected = normalizeProjectedMessage(list[i], i);
      const prior = indexById[projected.id];
      const conflicts = prior && (prior.conflicts || [conflictRef(prior)]);
      if (conflicts) conflicts.push(conflictRef(projected));
      indexById[projected.id] = {
        sourceIndex: i,
        threadId: projected.threadId,
        refVersionId: projected.refVersionId,
        visibility: projected.visibility,
        ...(conflicts ? {conflicts} : {}),
      };

      if (projected.visibility === VISIBILITY.THREAD && projected.threadId) {
        if (pendingThreadId && pendingThreadId !== projected.threadId) {
          flushPendingThread();
        }
        pendingThreadId = projected.threadId;
        pendingEntries.push(projected);
      } else {
        flushPendingThread();
        items.push(projected);
        mainCount += 1;
      }
    }
    flushPendingThread();

    return {
      items: items,
      totalMessages: list.length,
      mainCount: mainCount,
      threadGroupCount: threadGroupCount,
      collapsedMessageCount: collapsedMessageCount,
      expandAll: expandAll,
      indexById: indexById,
    };
  }

  function compactSnippet(text, maxLen) {
    var singleLine = cleanStr(text, 512).replace(/\s+/g, " ");
    if (!singleLine) return "";
    if (singleLine.length <= maxLen) return singleLine;
    return singleLine.slice(0, maxLen) + "…";
  }

  /**
   * 点击某版本成果（如 v2）上的回复或拍板时，将引用锁死在本地草稿快照中，
   * 即使后续涌入 v3/v4 也不会漂移。
   */
  function createVersionLockedReplyDraft(message, options) {
    var msg = message && typeof message === "object" ? message : {};
    var opts = options && typeof options === "object" ? options : {};
    var refMessageId = cleanStr(msg.id || msg.refMessageId, 128);
    var refVersionId = extractMessageVersionId(msg) || cleanStr(opts.refVersionId, 128);
    var threadId = cleanStr(msg.threadId, 128);
    var actor = cleanStr(msg.actor || msg.from, 64);
    var rawAction = cleanStr(opts.action, 32);
    var action = Object.hasOwn(ACTION_LABELS,rawAction) ? rawAction : "reply";

    var titleFromAttachment = "";
    if (Array.isArray(msg.attachments) && msg.attachments.length > 0 && msg.attachments[0]) {
      titleFromAttachment = cleanStr(msg.attachments[0].title || msg.attachments[0].name, 48);
    }
    var snippet = titleFromAttachment || compactSnippet(msg.text, 28);

    var parts = [];
    if (refVersionId) {
      parts.push("版本 " + refVersionId);
    } else if (actor) {
      parts.push(actor + " 的消息");
    } else {
      parts.push("选定内容");
    }
    if (snippet) {
      parts.push(snippet);
    }

    var previewLabel = parts.join(" · ");

    return Object.freeze({
      locked: true,
      refMessageId: refMessageId,
      refVersionId: refVersionId,
      threadId: threadId,
      actor: actor,
      action: action,
      actionLabel: ACTION_LABELS[action],
      previewLabel: previewLabel,
      lockedAt: cleanStr(opts.lockedAt, 64) || new Date().toISOString(),
    });
  }

  /**
   * 使用锁死的草稿组装待发送消息，确保 refVersionId 永远来自锁定快照，
   * 不会被房间中更新的成果版本覆盖。
   */
  function buildVersionLockedSubmission(draft, text) {
    var body = typeof text === "string" ? text.trim() : "";
    if (!draft || typeof draft !== "object") {
      return {
        text: body,
        refMessageId: "",
        refVersionId: "",
        threadId: "",
        action: "reply",
      };
    }
    return {
      text: body,
      refMessageId: cleanStr(draft.refMessageId, 128),
      refVersionId: cleanStr(draft.refVersionId, 128),
      threadId: cleanStr(draft.threadId, 128),
      action: cleanStr(draft.action, 32) || "reply",
      previewLabel: cleanStr(draft.previewLabel, 120),
    };
  }

  // The host supplies an authorized room snapshot. Never use the brief as a roster,
  // the last entry in indexById (duplicates), or a generated id / fallback actor.
  function catchupExcluded(row) {
    return !row || row.ok === false || row.allowed === false || row.authorized === false ||
      row.member === false || row.visible === false || row.hidden || row.isHidden ||
      row.deleted || row.removed || row.redacted || row.visibility === "hidden";
  }

  function exactAnchor(id) {
    return typeof id === "string" && id.length <= 128 && id === id.trim() && !/[\x00-\x1f]/.test(id);
  }

  function catchupSource(projected, roomId, bullet) {
    if (!roomId || !bullet.targetMessageId || !Array.isArray(projected?.items) ||
        catchupExcluded(projected) || (projected.roomId && projected.roomId !== roomId)) return null;
    let source;
    for (const item of projected.items) {
      for (const row of item.kind === "thread_group" ? item.messages : [item]) {
        if (row.id !== bullet.targetMessageId) continue;
        if (source) return null;
        source = row;
      }
    }
    const raw = source?.raw;
    if (catchupExcluded(raw) || raw.id !== source.id || raw.roomId !== roomId || source.roomId !== roomId ||
        raw.missingText || !cleanStr(raw.text) || raw.text !== source.text ||
        (bullet.threadId && (raw.threadId !== bullet.threadId || source.threadId !== bullet.threadId)) ||
        (bullet.targetVersionId && (source.refVersionId !== bullet.targetVersionId ||
          extractMessageVersionId(raw) !== bullet.targetVersionId ||
          [raw.refVersionId,raw.versionId].some(v => v && v !== bullet.targetVersionId)))) return null;
    return source;
  }

  function catchupActor(source) {
    const raw = source.raw;
    const name = cleanStr(raw.actor || raw.from, 64);
    if (!name || name !== source.actor || name === "未署名成员" ||
        [raw.sessionId,raw.fromId,raw.actorId,raw.id,raw.roomId,raw.threadId].includes(name) ||
        /(?:\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b|\bp-[0-9a-f]{22}\b|\bSD-[a-z0-9]+-[a-z0-9]+\b)/i.test(name)) return "";
    // Project-room can use an abbreviated session number when it has no title.
    return name.replace(/(?:^|\s+·\s+)[\w.:@-]{8}…[\w.:@-]{4}$/u, "");
  }

  function renderCatchupBannerHtml(brief, projected, opts) {
    if (!brief || typeof brief !== "object" || brief.ok === false) return "";
    const roomId = opts?.roomId;
    if (roomId && brief.roomId && roomId !== brief.roomId) return "";
    const scoped = roomId && exactAnchor(roomId) && roomId === brief.roomId &&
      !catchupExcluded(opts) && !catchupExcluded(brief);
    var rawBullets = Array.isArray(brief.bullets) ? brief.bullets : [];
    var bullets = [];
    for (var i = 0; i < rawBullets.length && bullets.length < 3; i += 1) {
      var item = rawBullets[i];
      if (!item || typeof item !== "object") continue;
      var text = cleanStr(item.text, 240);
      if (!text) continue;
      var kind = cleanStr(item.kind, 32);
      if (!Object.hasOwn(CATCHUP_KIND_LABELS,kind)) kind = "update";
      const valid = !catchupExcluded(item) && (!item.roomId || item.roomId === roomId) &&
        [item.targetMessageId,item.targetVersionId,item.threadId].every(id => id == null || exactAnchor(id));
      const conflict = valid && hasConflict(projected,item.targetMessageId,item.targetVersionId,item.threadId);
      const source = scoped && valid && !conflict && catchupSource(projected,roomId,item);
      const unavailable = !conflict && roomId && brief.roomId && item.targetMessageId && !source;
      const pending = conflict || unavailable;
      bullets.push({
        pending, unavailable,
        kind: pending ? "conflict" : kind,
        kindLabel: pending ? "待核对" : CATCHUP_KIND_LABELS[kind],
        text: text,
        actor: source ? catchupActor(source) : "",
        targetMessageId: valid && item.targetMessageId,
        targetVersionId: valid && item.targetVersionId,
        threadId: valid && item.threadId,
      });
    }

    if (bullets.length === 0) return "";

    var rowsHtml = bullets
      .map(function (b, idx) {
        var attrs = ['type="button"', 'class="exo-catchup-item"', 'data-action="catchup-jump"'];
        if (b.targetMessageId) attrs.push('data-jump-msg="' + escapeAttr(b.targetMessageId) + '"');
        if (b.targetVersionId) attrs.push('data-jump-version="' + escapeAttr(b.targetVersionId) + '"');
        if (b.threadId) attrs.push('data-jump-thread="' + escapeAttr(b.threadId) + '"');
        if (b.unavailable) attrs.push('data-jump-unavailable="true"');
        attrs.push('data-catchup-index="' + String(idx) + '"');

        return (
          '<li class="exo-catchup-row">' +
          "<button " + attrs.join(" ") + ">" +
          '<span class="exo-catchup-tag is-' + escapeAttr(b.kind) + '">' + escapeHtml(b.kindLabel) + "</span>" +
          '<span class="exo-catchup-copy">' +
          (b.actor ? '<bdi class="exo-catchup-actor" title="' + escapeAttr(b.actor) + '">' + escapeHtml(b.actor) + "</bdi>" : "") +
          '<span class="exo-catchup-text">' + escapeHtml(b.text) + "</span></span>" +
          (b.pending ? '<span class="exo-catchup-go">查看原因</span>' : '<span class="exo-catchup-go" aria-hidden="true">直达</span>') +
          "</button>" +
          "</li>"
        );
      })
      .join("");

    return (
      '<section class="exo-catchup-banner" data-role="catchup-banner" aria-label="离开期间速览">' +
      '<div class="exo-catchup-head">' +
      '<span class="exo-catchup-title">刚才离开时发生了什么</span>' +
      '<button type="button" class="exo-catchup-dismiss" data-action="dismiss-catchup">收起</button>' +
      "</div>" +
      '<ol class="exo-catchup-list">' + rowsHtml + "</ol>" +
      "</section>"
    );
  }

  function renderLiveDotHtml(liveState) {
    var normalized = normalizeLiveState(liveState);
    var label = LIVE_STATE_LABELS[normalized] || LIVE_STATE_LABELS.replied;
    return (
      '<span class="exo-live-dot is-' + escapeAttr(normalized) + '" ' +
      'data-live-state="' + escapeAttr(normalized) + '" ' +
      'title="' + escapeAttr(label) + '" ' +
      'aria-label="' + escapeAttr(label) + '"></span>'
    );
  }

  function approvalOf(m) {
    return m.inlineApprovalRequest || m.inlineApproval || m.approvalRequest || m.approval;
  }
  function cardsOf(m) {
    const cards = m.contextualActionCards || m.contextualCards || m.actionCards || m.actions;
    return Array.isArray(cards) ? cards : [];
  }
  // Never infer a read from the status wording, a delivery, or membership in the room.
  function recipientDetails(targets) {
    if (!Array.isArray(targets)) return "";
    const list = new Map();
    for (const person of targets) {
      if (!person || !cleanStr(person.id,128)) continue;
      list.set(person.id,list.has(person.id) ? {name:person.name,status:"记录冲突，待核对"} : person);
    }
    if (!list.size) return "";
    let count = 0;
    const rows = Array.from(list.values(),person=>{
      const read = person.readConfirmed===true;
      if (read) count++;
      const reply = read && typeof person.reply==="string" && person.reply.trim() ? person.reply : "";
      const pending = cleanStr(person.status,80);
      const status = read ? (reply ? "已回复" : "已读") :
        ["已排队","投递中","发送失败","已插入，未签收","已受理，未签收","已送达","记录冲突，待核对",
         "已送达宿主，原会话未确认","已排队，未确认已读"].includes(pending) ? pending : "未确认";
      return '<li><strong>' + escapeHtml(person.name || "群成员") + '</strong> · ' + status +
        (read && person.at ? ' <time>' + escapeHtml(person.at) + '</time>' : '') +
        (read && person.ackSummary ? '<div>签收 · '+formatMultilineHtml(person.ackSummary)+'</div>' : '') +
        (reply ? '<div class="exo-recipient-reply">回复 · '+formatMultilineHtml(reply)+'</div>' : '') + '</li>';
    });
    return '<details class="exo-recipients"><summary>已读 ' + count + '/' + list.size +
      ' · 查看收件人</summary><ul>' + rows.join("") + '</ul></details>';
  }
  function renderExtras(msg) {
    const a=approvalOf(msg.raw), out=[];
    if (a && a.approvalId && !a.resolved) {
      const attr=' data-approval-id="'+escapeAttr(a.approvalId)+'"';
      out.push('<section class="exo-consent"><strong>'+escapeHtml(a.summary || "需要你的确认")+'</strong>'+
        '<span class="exo-approval-origin">'+escapeHtml(msg.actor)+' · '+escapeHtml(a.toolLabel || a.toolName || "请求")+
        ' · '+escapeHtml(String(a.approvalId).slice(-8))+'</span>'+
        (a.commandPreview ? '<details><summary>查看具体操作</summary><pre>'+escapeHtml(a.commandPreview)+'</pre></details>' : '')+
        '<button type="button" data-action="allow-once"'+attr+'>允许本次</button>'+
        '<button type="button" data-action="deny"'+attr+'>拒绝</button></section>');
    }
    function links(items,action) {
      items.forEach((item,i)=>{
        if(!item || item.consumed || item.dismissed) return;
        const name=item.label || item.title || item.name || (action==="attachment"?"查看附件":"查看详情");
        out.push('<button type="button" data-action="'+action+'" data-index="'+i+'">'+escapeHtml(name)+'</button>');
      });
    }
    links(cardsOf(msg.raw),"contextual-action");
    links(msg.attachments,"attachment");
    return out.join("");
  }

  function renderMessageActionCardHtml(msg) {
    var actions = [];
    if (msg.refVersionId) {
      actions.push(
        '<button type="button" class="exo-inline-btn" data-action="reply-version" ' +
        'data-ref-msg="' + escapeAttr(msg.id) + '" ' +
        'data-ref-version="' + escapeAttr(msg.refVersionId) + '">回复此版</button>'
      );
      actions.push(
        '<button type="button" class="exo-inline-btn" data-action="inspect-preview" ' +
        'data-ref-msg="' + escapeAttr(msg.id) + '" ' +
        'data-ref-version="' + escapeAttr(msg.refVersionId) + '">查看详情</button>'
      );
    }
    if (msg.refVersionId && (msg.isDeliverable || msg.isDecision || msg.attachments.length)) {
      actions.push(
        '<button type="button" class="exo-inline-btn is-primary" data-action="approve-version" ' +
        'data-ref-msg="' + escapeAttr(msg.id) + '"' +
        (msg.refVersionId ? ' data-ref-version="' + escapeAttr(msg.refVersionId) + '"' : "") +
        ">选用此版</button>"
      );
    }
    if (msg.isBlocker || msg.raw.evidence || msg.raw.evidenceId) {
      actions.push(
        '<button type="button" class="exo-inline-btn is-warn" data-action="inspect-evidence" ' +
        'data-ref-msg="' + escapeAttr(msg.id) + '">查看详情</button>'
      );
    }
    actions.push(renderExtras(msg));
    if (!actions.some(Boolean)) return "";
    return '<div class="exo-inline-actions" data-role="inline-actions">' + actions.join("") + "</div>";
  }

  function renderMainMessageHtml(msg, opts, conflict) {
    var isHuman = msg.role === "user" || msg.role === "human";
    var highlightId = opts && opts.activeMessageId ? cleanStr(opts.activeMessageId, 128) : "";
    var classes = ["exo-room-msg", isHuman ? "is-human" : "is-assistant"];
    if (highlightId && highlightId === msg.id) classes.push("is-highlighted");
    if (msg.isDecision && !conflict) classes.push("is-decision");
    if (msg.isBlocker) classes.push("is-blocker");
    if (msg.isDeliverable) classes.push("is-deliverable");

    var badges = [];
    if (msg.refVersionId) {
      badges.push('<span class="exo-version-badge">版本 ' + escapeHtml(msg.refVersionId) + "</span>");
    }
    if (msg.isDecision) badges.push(conflict ? '<span class="exo-kind-badge is-conflict">待核对</span>' :
      '<span class="exo-kind-badge is-decision">已拍板</span>');
    if (msg.isDeliverable) badges.push('<span class="exo-kind-badge is-deliverable">成果</span>');
    if (msg.isBlocker) badges.push('<span class="exo-kind-badge is-blocker">待你处理</span>');
    if (msg.isReversal) badges.push('<span class="exo-kind-badge is-reversal">结论更新</span>');

    var attrs = [
      'class="' + classes.join(" ") + '"',
      'data-msg-id="' + escapeAttr(msg.id) + '"',
      'data-source-index="' + String(msg.sourceIndex) + '"',
    ];
    if (msg.threadId) attrs.push('data-thread-id="' + escapeAttr(msg.threadId) + '"');
    if (msg.refVersionId) attrs.push('data-ref-version="' + escapeAttr(msg.refVersionId) + '"');
    if (msg.refMessageId) attrs.push('data-ref-msg="' + escapeAttr(msg.refMessageId) + '"');

    return (
      "<article " + attrs.join(" ") + ">" +
      '<header class="exo-room-msg-head">' +
      (isHuman || msg.raw.targets?.length ? "" : renderLiveDotHtml(msg.liveState)) +
      '<span class="exo-room-actor">' + escapeHtml(msg.actor) + "</span>" +
      (badges.length > 0 ? '<span class="exo-room-badges">' + badges.join("") + "</span>" : "") +
      (msg.createdAt ? '<time class="exo-room-time">' + escapeHtml(msg.createdAt) + "</time>" : "") +
      "</header>" +
      '<div class="exo-room-msg-body">' + formatMultilineHtml(msg.text.trim() ? msg.text : msg.attachments.length ? "" : "（原文缺失）") + "</div>" +
      renderMessageActionCardHtml(msg) + recipientDetails(msg.raw.targets) +
      "</article>"
    );
  }

  function renderThreadMessageHtml(msg,opts) {
    var attrs = [
      'class="exo-thread-msg' + (opts?.activeMessageId===msg.id ? ' is-highlighted':'') + '"',
      'data-msg-id="' + escapeAttr(msg.id) + '"',
      'data-source-index="' + String(msg.sourceIndex) + '"',
      'data-thread-id="' + escapeAttr(msg.threadId) + '"',
    ];
    if (msg.refVersionId) attrs.push('data-ref-version="' + escapeAttr(msg.refVersionId) + '"');
    if (msg.refMessageId) attrs.push('data-ref-msg="' + escapeAttr(msg.refMessageId) + '"');

    return (
      "<div " + attrs.join(" ") + ">" +
      '<div class="exo-thread-msg-head">' +
      renderLiveDotHtml(msg.liveState) +
      '<span class="exo-thread-actor">' + escapeHtml(msg.actor) + "</span>" +
      (msg.refVersionId
        ? '<span class="exo-version-badge">版本 ' + escapeHtml(msg.refVersionId) + "</span>"
        : "") +
      (msg.createdAt ? '<time class="exo-thread-time">' + escapeHtml(msg.createdAt) + "</time>" : "") +
      "</div>" +
      '<div class="exo-thread-msg-body">' + formatMultilineHtml(msg.text.trim() ? msg.text : msg.attachments.length ? "" : "（原文缺失）") + "</div>" +
      renderMessageActionCardHtml(msg) + recipientDetails(msg.raw.targets) +
      "</div>"
    );
  }

  function renderThreadGroupHtml(group,opts) {
    var expandedAttr = group.expanded ? "true" : "false";
    var toggleLabel = group.expanded ? "收起讨论" : "展开 " + group.count + " 条";
    var bodyHtml = group.expanded
      ? '<div class="exo-thread-body" data-role="thread-body">' +
        group.visibleMessages.map(m=>renderThreadMessageHtml(m,opts)).join("") +
        "</div>"
      : "";

    return (
      '<section class="exo-thread-fold' + (group.expanded ? " is-expanded" : "") +
      (!group.expanded && group.messages.some(m=>m.id===opts?.activeMessageId) ? " is-highlighted":"") + '" ' +
      'data-role="thread-fold" data-first-id="' + escapeAttr(group.messages[0].id) + '" ' +
      'data-thread-id="' + escapeAttr(group.threadId) + '" ' +
      'data-count="' + String(group.count) + '">' +
      '<div class="exo-thread-fold-bar">' +
      '<button type="button" class="exo-thread-toggle" data-action="toggle-thread" ' +
      'data-thread-id="' + escapeAttr(group.threadId) + '" ' +
      'aria-expanded="' + expandedAttr + '">' +
      '<span class="exo-thread-summary">' + escapeHtml(group.summaryText) + "</span>" +
      '<span class="exo-thread-topic">' + escapeHtml(compactSnippet(group.messages.at(-1).text, 50) || "原文缺失") + "</span>" +
      '<span class="exo-thread-toggle-label">' + escapeHtml(toggleLabel) + "</span>" +
      "</button>" +
      '<button type="button" class="exo-thread-inspect-btn" data-action="inspect-thread" ' +
      'data-thread-id="' + escapeAttr(group.threadId) + '">查看并插话</button>' +
      "</div>" +
      bodyHtml +
      "</section>"
    );
  }

  function renderLockedDraftBannerHtml(draft) {
    if (!draft || typeof draft !== "object" || !draft.locked) return "";
    var actionLabel = cleanStr(draft.actionLabel, 32) || "回复";
    var previewLabel = cleanStr(draft.previewLabel, 120) || "选定版本";
    var attrs = ['class="exo-locked-draft-bar"', 'data-role="locked-draft-bar"'];
    if (draft.refMessageId) attrs.push('data-locked-ref-msg="' + escapeAttr(draft.refMessageId) + '"');
    if (draft.refVersionId) attrs.push('data-locked-ref-version="' + escapeAttr(draft.refVersionId) + '"');

    return (
      "<div " + attrs.join(" ") + ">" +
      '<span class="exo-locked-draft-text">' + escapeHtml(actionLabel) + ' · 「' +
      escapeHtml(previewLabel) +
      "」" + (draft.action==="approve" ? " · 发送后才会通知群里" : "") +
      "</span>" +
      '<button type="button" class="exo-locked-draft-clear" data-action="clear-locked-draft">取消锁定</button>' +
      "</div>"
    );
  }

  /**
   * 渲染双速度群聊主时间线 HTML。
   */
  function renderDualSpeedFeedHtml(projectedInput, opts) {
    var options = opts && typeof opts === "object" ? opts : {};
    var projected =
      Array.isArray(projectedInput)
        ? projectRoomItems(projectedInput, options.state)
        : projectedInput && Array.isArray(projectedInput.items)
          ? projectedInput
          : projectRoomItems([], options.state);

    if (hasConflict(projected,options.activeMessageId)) options = {...options,activeMessageId:""};
    var roomTitle = cleanStr(options.roomTitle, 80) || "主聊天";
    var expandAllLabel = projected.expandAll ? "收起讨论" : "展开全部";
    var foldedHint =
      projected.collapsedMessageCount > 0
        ? "另有 " + String(projected.collapsedMessageCount) + " 条讨论已折叠"
        : projected.threadGroupCount > 0
          ? "讨论串已全部展开"
          : "";

    var catchupHtml = options.catchupBrief ? renderCatchupBannerHtml(options.catchupBrief, projected, options) : "";
    var draftHtml = options.replyDraft ? renderLockedDraftBannerHtml(options.replyDraft) : "";

    var timelineHtml =
      projected.items.length === 0
        ? '<div class="exo-room-empty">这里还没有新消息</div>'
        : projected.items
            .map(function (item) {
              if (item.kind === "thread_group") {
                return renderThreadGroupHtml(item, options);
              }
              return renderMainMessageHtml(item, options, hasConflict(projected,item.id));
            })
            .join("");

    return (
      '<div class="exo-dual-speed-room" data-role="dual-speed-room" data-expand-all="' +
      (projected.expandAll ? "true" : "false") +
      '">' +
      '<div class="exo-dual-speed-toolbar">' +
      '<div class="exo-dual-speed-heading">' +
      '<span class="exo-dual-speed-title">' + escapeHtml(roomTitle) + "</span>" +
      (foldedHint ? '<span class="exo-dual-speed-hint">' + escapeHtml(foldedHint) + "</span>" : "") +
      "</div>" +
      '<button type="button" class="exo-expand-all-btn" data-action="toggle-expand-all" ' +
      'aria-pressed="' + (projected.expandAll ? "true" : "false") + '">' +
      escapeHtml(expandAllLabel) +
      "</button>" +
      "</div>" +
      catchupHtml +
      '<div class="exo-dual-speed-stream" data-role="dual-speed-stream">' +
      timelineHtml +
      "</div>" +
      draftHtml +
      '<button type="button" class="exo-new-items" data-action="return-bottom" hidden>回到底部</button>' +
      '<div class="exo-room-feedback" role="status"></div>' +
      "</div>"
    );
  }

  // 仅作用于挂载点，使用宿主主题颜色。输入框由宿主提供，不复制草稿或提交权限。
  const roomStyles = `
.exo-dual-speed-room .exo-approval-origin{display:block;opacity:.76;margin:2px 0 5px}
.exo-recipients{font-size:.88em;margin-top:5px;max-width:100%;align-self:stretch;text-align:left}
.exo-room-msg.is-human .exo-recipients summary{text-align:right}
.exo-recipients li{list-style:none;padding:8px 12px;background:var(--wash);border-radius:8px;margin:5px 0}
.exo-recipients ul{padding:0;margin:4px 0}.exo-recipient-reply{white-space:pre-wrap;margin-top:4px}
.exo-room-msg.is-deliverable .exo-room-msg-body{font-size:1.04em;font-weight:550}
.exo-dual-speed-room .exo-kind-badge.is-deliverable{background:var(--wash);padding:1px 6px;border-radius:6px;font-weight:650}
.exo-dual-speed-room button:focus-visible,.exo-dual-speed-room summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.exo-dual-speed-room{position:relative;display:flex;flex-direction:column;height:100%;min-height:0;max-width:100%;color:inherit;font:inherit;line-height:1.6;--line:color-mix(in srgb,currentColor 14%,transparent);--wash:color-mix(in srgb,currentColor 5%,transparent);--accent:var(--exo-link,light-dark(#1158a6,#90c8ff))}
.exo-dual-speed-room :is(button,summary){font:inherit;color:var(--accent);cursor:pointer}
.exo-dual-speed-room button{padding:5px 10px;background:none;border:1px solid var(--line);border-radius:10px;overflow-wrap:anywhere}
.exo-dual-speed-room button:hover{background:var(--wash)}
.exo-dual-speed-room button:disabled{opacity:.55;cursor:default}
.exo-dual-speed-toolbar,.exo-locked-draft-bar,.exo-thread-fold-bar,.exo-catchup-head,.exo-catchup-item{display:flex;align-items:center;justify-content:space-between;gap:8px}
.exo-dual-speed-toolbar,.exo-locked-draft-bar{padding:10px 16px;border-bottom:1px solid var(--line)}
.exo-dual-speed-toolbar>*,.exo-thread-fold-bar>*,.exo-locked-draft-bar>*{min-width:0;overflow-wrap:anywhere}
.exo-dual-speed-title{font-size:1.1em;font-weight:620;margin-right:10px}
.exo-dual-speed-room :is(.exo-expand-all-btn,.exo-locked-draft-clear,.exo-thread-inspect-btn){flex-shrink:0}
.exo-dual-speed-stream{overflow:auto;overflow-anchor:none;overscroll-behavior:contain;min-height:0;flex:1;padding:10px clamp(10px,3%,38px);scrollbar-gutter:stable}
.exo-dual-speed-stream>*{max-width:880px;margin:0 auto;padding:12px 4px;border-radius:10px;overflow-wrap:anywhere}
.exo-room-msg-head,.exo-thread-msg-head,.exo-room-badges,.exo-inline-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.exo-room-msg-head,.exo-thread-msg-head,.exo-dual-speed-hint,.exo-thread-summary,.exo-thread-toggle-label,.exo-inline-actions,.exo-catchup-tag{font-size:.88em}
.exo-room-actor,.exo-thread-actor,.exo-locked-draft-text{font-weight:600}
.exo-dual-speed-room :is(time,.exo-dual-speed-hint,.exo-thread-topic){opacity:.72}
.exo-live-dot{width:7px;height:7px;border-radius:50%;background:#8c95a4}
.exo-live-dot.is-waiting{background:#d38a22}.exo-live-dot.is-working{background:#1c9f6e}.exo-live-dot.is-replied{background:#5088cf}
.exo-room-msg-body,.exo-thread-msg-body{white-space:pre-wrap;overflow-wrap:anywhere}
.exo-room-msg-body,.exo-inline-actions{margin-top:6px}
.exo-dual-speed-stream .is-human{display:flex;flex-direction:column;align-items:flex-end}
.exo-room-msg.is-human .exo-room-msg-body{background:var(--wash);padding:9px 15px;border-radius:16px;max-width:88%}
.exo-dual-speed-room :is(.is-highlighted,.is-blocker,.exo-consent,.exo-thread-body){box-shadow:inset 3px 0 var(--accent);padding-left:12px;background:var(--wash)}
.exo-dual-speed-room :is(.is-blocker,.exo-consent){box-shadow:inset 3px 0 #d38a22}
.exo-consent{width:100%;padding:8px}.exo-consent strong{display:block}.exo-consent pre{white-space:pre-wrap;word-break:break-word}
.exo-thread-body{margin:8px 0;border-radius:4px}.exo-thread-msg{padding:10px}
.exo-dual-speed-room .exo-thread-toggle{display:flex;align-items:center;flex-wrap:wrap;gap:6px;text-align:left;color:inherit;border:0;padding:6px}
.exo-thread-topic{flex:1 1 160px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.exo-thread-toggle-label,.exo-version-badge,.exo-kind-badge,.exo-catchup-tag{color:var(--accent)}
.exo-catchup-banner{padding:10px 16px;overflow:auto;overscroll-behavior:contain;scroll-padding:5px;max-height:35%;border-bottom:1px solid var(--line)}
.exo-catchup-banner :is(ul,ol){list-style:none;margin:0;padding:0}
.exo-catchup-banner .exo-catchup-item{border:0;width:100%;min-height:36px;text-align:left;font-size:.95em;padding:5px 0}
.exo-catchup-tag,.exo-catchup-go{flex:none}
.exo-catchup-banner .exo-catchup-tag:is(.is-blocker,.is-conflict){padding-left:0;box-shadow:-3px 0 #d38a22}
.exo-catchup-copy{flex:1;min-width:0;color:CanvasText;overflow-wrap:anywhere}
.exo-catchup-actor{display:inline-block;vertical-align:bottom;max-width:min(14em,100% - .5em);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:650;margin-inline-end:.5em}
.exo-catchup-go{font-size:.85em}
.exo-locked-draft-bar{background:var(--wash);border-top:1px solid var(--line);font-size:.92em}
.exo-dual-speed-room .exo-new-items{position:absolute;right:18px;bottom:12px;background:Canvas;box-shadow:0 3px 16px #0001}
.exo-dual-speed-room:has(.exo-locked-draft-bar) .exo-new-items{bottom:76px}
.exo-room-feedback:not(:empty){padding:6px 16px;color:var(--accent)}
`;

  // Reconcile at the row level. A streaming edit never recreates other message nodes.
  function syncRows(parent, incoming) {
    const key = node => node.dataset.msgId ? "m:" + node.dataset.msgId :
      node.dataset.firstId ? "t:" + node.dataset.firstId : node.dataset.role || node.className;
    const existing = new Map();
    for (const node of Array.from(parent.children)) {
      // A duplicate in an earlier snapshot must not outlive its removal.
      if (existing.has(key(node))) node.remove();
      else existing.set(key(node), node);
    }
    let cursor = parent.firstElementChild;
    for (const fresh of Array.from(incoming.children)) {
      let current = existing.get(key(fresh));
      existing.delete(key(fresh));
      if (!current || current.tagName !== fresh.tagName) {
        parent.insertBefore(fresh, cursor);
        continue;
      }
      if (current !== cursor) parent.insertBefore(current, cursor);
      if (current.dataset.role === "dual-speed-stream" || current.dataset.role === "thread-body") {
        syncRows(current, fresh);
      } else if (!current.isEqualNode(fresh)) {
        const oldBody = current.querySelector('[data-role="thread-body"]');
        const newBody = fresh.querySelector('[data-role="thread-body"]');
        if (oldBody && newBody) {
          syncRows(oldBody, newBody);
          newBody.replaceWith(oldBody);
        }
        for (const selector of [".exo-recipients",".exo-consent details"]) {
          const details = current.querySelector(selector);
          const incomingDetails = fresh.querySelector(selector);
          if (details?.open && incomingDetails) incomingDetails.open = true;
        }
        current.replaceWith(fresh);
        current = fresh;
      }
      cursor = current.nextElementSibling;
    }
    existing.forEach(node => node.remove());
  }

  /**
   * 宿主用 render(messages, state?, {roomId,roomTitle,catchupBrief}) 提交快照，append 提交增量。
   * 仅传已获准查看的记录。速览署名要求显式 roomId 与速览、原话的群均一致。
   * onThreadReply 返回 {ok:true,message:真实群原件} 才回填；onApproval 也须等正式回执。
   * 主输入框继续归宿主管理，发送时调用 submission(text)，成功后 clearDraft()。
   */
  function mountDualSpeedRoom(container, handlers) {
    const callbacks = handlers || {};
    const mounted = Boolean(container && typeof container.innerHTML === "string");
    const doc = mounted && container.ownerDocument;
    const ui = !!(doc && container.addEventListener);
    let active = true, rows = [], options = {}, view = createDualSpeedRoomState();
    let conflictingUpdates = new Map(), conflictTarget;
    const conflictNotice = "同一编号有多条原消息，暂时无法确认这条内容。请刷新群记录后再核对。";
    let projected = projectRoomItems([], view), roomId = "", revision = 0;
    let feed, stream, inspector, dismissed = "", hasNew = false, notice = "";
    const pending = new Set(), decisions = new Map(), memories = new Map();
    const call = (name, ...args) => typeof callbacks[name] === "function" ? callbacks[name](...args) : undefined;
    const query = selector => ui && container.querySelector(selector);
    const lookup = id => rows[projected.indexById[id]?.sourceIndex];
    const msgNode = id => stream && (Array.from(stream.querySelectorAll("[data-msg-id]")).find(n=>n.dataset.msgId === id) ||
      Array.from(stream.querySelectorAll("[data-first-id]")).find(n=>n.dataset.firstId===id)?.querySelector('[data-action="inspect-thread"]'));
    const pinned = () => !stream || stream.scrollHeight - stream.clientHeight - stream.scrollTop <= 32;
    const typing = () => callbacks.composer && (callbacks.composer.value || doc?.activeElement === callbacks.composer);
    const roomOf = item => cleanStr(item?.roomId,128);
    const currentBriefKey = () => JSON.stringify(options.catchupBrief?.bullets || []);
    const state = () => createDualSpeedRoomState(view);
    const decisionKey = (id, approvalId) => JSON.stringify([roomId,id,approvalId]);
    function feedback(value) {
      notice = value || "";
      if (notice !== conflictNotice) conflictTarget = null;
      const output = query(".exo-room-feedback");
      if (output) output.textContent = notice;
    }
    function blocked(id, version, thread) {
      if (!hasConflict(projected,id,version,thread)) return false;
      conflictTarget = [id,version,thread];
      feedback(conflictNotice);
      return true;
    }
    function refreshWidgets() {
      if (!feed) return;
      const button = query(".exo-new-items");
      button.hidden = !hasNew && view.scrollPinnedToBottom;
      button.textContent = hasNew ? "有新消息 · 回到底部" : "回到底部";
      feedback(notice);
      for (const card of feed.querySelectorAll(".exo-consent")) {
        const id = card.closest("[data-msg-id]").dataset.msgId;
        const buttons = card.querySelectorAll("[data-approval-id]");
        if (!buttons.length) continue;
        const key = decisionKey(id, buttons[0].dataset.approvalId);
        for (const btn of buttons) btn.disabled = pending.has(key) || decisions.has(key);
        if (decisions.has(key)) {
          for (const btn of buttons) btn.remove();
          const result = doc.createElement("strong");
          result.textContent=decisions.get(key);
          card.append(result);
        }
      }
    }
    function scrolled() {
      if (!stream) return;
      view.scrollPinnedToBottom = pinned();
      if (view.scrollPinnedToBottom) hasNew = false;
      const button = query(".exo-new-items");
      if (button) button.hidden = !hasNew && view.scrollPinnedToBottom;
    }
    function anchor() {
      if (!stream) return null;
      const top = stream.getBoundingClientRect().top;
      const row = Array.from(stream.children).find(n=>n.getBoundingClientRect().bottom > top);
      return row && {id:row.dataset.msgId, first:row.dataset.firstId, offset:row.getBoundingClientRect().top-top};
    }
    function restore(mark, scrollTop) {
      const n = mark && Array.from(stream.children).find(x=>mark.id ? x.dataset.msgId === mark.id : mark.first && x.dataset.firstId === mark.first);
      if (n) stream.scrollTop += n.getBoundingClientRect().top-stream.getBoundingClientRect().top-mark.offset;
      else stream.scrollTop = scrollTop || 0;
    }
    function matchingAction(previous, parent) {
      const matches = Array.from(parent.querySelectorAll("[data-action]")).filter(b=>
        ["action","threadId","refMsg","refVersion","approvalId","index","jumpMsg","jumpVersion","jumpThread"]
          .every(k=>b.dataset[k] === previous.dataset[k]));
      return matches.find(b=>b.dataset.catchupIndex === previous.dataset.catchupIndex) || matches[0];
    }
    function paint(reason, previous) {
      projected = projectRoomItems(rows, view);
      for (const [id,refs] of conflictingUpdates) {
        const entry = projected.indexById[id];
        if (entry) entry.conflicts = refs;
      }
      if (conflictTarget && !hasConflict(projected,...conflictTarget)) feedback("");
      const activeEntry = projected.indexById[view.activeMessageId];
      if (view.activeMessageId && (blocked(view.activeMessageId) || !activeEntry ||
          (view.highlightedVersionId && activeEntry.refVersionId !== view.highlightedVersionId))) {
        view.activeMessageId = "";
        view.highlightedVersionId = "";
      }
      const html = renderDualSpeedFeedHtml(projected, {...options, replyDraft:view.replyDraft, activeMessageId:view.activeMessageId,
        catchupBrief:currentBriefKey() === dismissed ? null : options.catchupBrief});
      if (!active || !mounted) return {projected,html};
      if (!ui) { container.innerHTML = html; return {projected,html}; }
      const first = !stream || reason === "switch";
      const follow = first ? view.scrollPinnedToBottom : reason === "live" && pinned() && !typing() && !view.replyDraft && !stream.contains(doc.activeElement);
      const top = stream?.scrollTop, mark = !first && !follow && anchor();
      const focus = doc.activeElement;
      const banner = !first && query(".exo-catchup-banner");
      const bannerTop = banner?.scrollTop;
      // Hold the original under the keyboard or pointer even when another name
      // arrives above it, wrapping the text or reordering the brief.
      const jump = banner && (banner.querySelector(".exo-catchup-item:focus") ||
        (bannerTop && banner.querySelector(".exo-catchup-item:hover")));
      const jumpTop = jump && jump.getBoundingClientRect().top - banner.getBoundingClientRect().top;
      const template = doc.createElement("template");
      template.innerHTML = html;
      const next = template.content.firstElementChild;
      if (first) {
        stream?.removeEventListener("scroll", scrolled);
        const style = doc.createElement("style");
        style.textContent = roomStyles;
        feed = next;
        container.replaceChildren(style, feed);
        stream = query('[data-role="dual-speed-stream"]');
        stream.addEventListener("scroll", scrolled, {passive:true});
      } else {
        feed.dataset.expandAll = next.dataset.expandAll;
        syncRows(feed,next);
      }
      if (follow) stream.scrollTop = stream.scrollHeight;
      else if (first) restore(previous?.mark, previous?.top);
      else restore(mark,top);
      scrolled();
      if (!follow && reason === "live" && !pinned()) hasNew = true;
      const nextBanner = banner && !banner.isConnected && query(".exo-catchup-banner");
      if (nextBanner) {
        const target = jump && matchingAction(jump, nextBanner);
        if (target) nextBanner.scrollTop = target.getBoundingClientRect().top - nextBanner.getBoundingClientRect().top - jumpTop;
        else nextBanner.scrollTop = bannerTop;
      }
      if (!first && focus && !focus.isConnected && focus.dataset?.action) {
        matchingAction(focus, feed)?.focus({preventScroll:true});
      }
      refreshWidgets();
      if (reason === "live" || reason === "switch") inspector?.refreshThread(rows);
      call("onStateChange", state(), roomId);
      return {projected,html};
    }
    // Pass getLocalView() back in handlers.localView to rebuild this room in the same app.
    // The host decides the lifetime. No message bodies, keys, or drafts are persisted externally.
    function getLocalView() {
      return {roomId,view:state(),mark:anchor(),top:stream?.scrollTop||0,dismissed,
        text:callbacks.composer?.value || ""};
    }
    if (callbacks.localView?.roomId) memories.set(callbacks.localView.roomId,callbacks.localView);
    function render(messages, initial, opts) {
      return replaceRows(messages, initial, opts, new Map());
    }
    function replaceRows(messages, initial, opts, conflicts) {
      if (!active) return {projected,html:""};
      const snapshot = !Array.isArray(messages) && messages;
      const incoming = Array.isArray(messages) ? messages : Array.isArray(snapshot?.flatAll) ? snapshot.flatAll : [];
      const nextRoom = cleanStr(opts?.roomId,128) || roomOf(incoming.find(m=>roomOf(m))) || roomId;
      // A failed or wrong-room response can still carry stale flatAll data.
      const denied = snapshot && (catchupExcluded(snapshot) || (snapshot.roomId && snapshot.roomId !== nextRoom));
      const nextRows = denied ? [] : incoming;
      if (nextRows.some(m=>roomOf(m) && roomOf(m) !== nextRoom)) throw new Error("记录来自不同的群，请分别加载。");
      const switching = nextRoom !== roomId;
      let previous;
      if (switching) {
        memories.set(roomId,getLocalView());
        previous = memories.get(nextRoom);
        if (callbacks.composer && (roomId || previous)) callbacks.composer.value = previous?.text || "";
        roomId = nextRoom; revision++;
        inspector?.changeRoom(roomId);
        view = createDualSpeedRoomState(previous?.view);
        notice = ""; conflictTarget = null; hasNew = false; dismissed = previous?.dismissed || ""; options = {};
      }
      if (initial) view = createDualSpeedRoomState({...view,...initial});
      if (opts && Object.hasOwn(opts,"replyDraft")) view.replyDraft = opts.replyDraft;
      options = {...options,...opts};
      if (denied) options.catchupBrief = null;
      rows = nextRows.slice();
      conflictingUpdates = conflicts;
      return paint(switching ? "switch" : "live",previous);
    }
    function append(entries) {
      if (!active) return;
      const list = Array.isArray(entries) ? entries : [entries];
      if (list.some(item=>!item || !item.id || (roomId && roomOf(item) && roomOf(item)!==roomId))) {
        throw new Error("增量记录缺少编号或不属于当前群。");
      }
      // Retain the first position and final body, but withhold navigation and
      // attribution until an unambiguous update for this id or a fresh snapshot.
      const updates = new Map(), conflicts = new Map(conflictingUpdates);
      for (const item of list) {
        if (updates.has(item.id)) {
          const refs = conflicts.get(item.id) || [conflictRef(updates.get(item.id))];
          refs.push(conflictRef(item));
          conflicts.set(item.id,refs);
        } else conflicts.delete(item.id);
        updates.set(item.id,item);
      }
      const merged = [], replaced = new Set();
      for (const row of rows) {
        if (!updates.has(row?.id)) merged.push(row);
        else if (!replaced.has(row.id)) {
          merged.push(updates.get(row.id));
          replaced.add(row.id);
        }
      }
      for (const [id,item] of updates) if (!replaced.has(id)) merged.push(item);
      return replaceRows(merged,null,null,conflicts);
    }
    function missingTarget(id, version, tid) {
      feedback("没有找到对应的原消息或版本，请加载更早的记录。");
      call("onMissingTarget",{roomId,refMessageId:id,refVersionId:version,threadId:tid});
      return false;
    }
    function select(id, version, tid) {
      if (blocked(id,version,tid)) return false;
      let item = id ? lookup(id) : null;
      if (!id && (version || tid)) item = rows.find(m=>m && (!version || extractMessageVersionId(m)===version) && (!tid || m.threadId===tid));
      if (catchupExcluded(item) || (id && item.id !== id) ||
          (version && version !== extractMessageVersionId(item)) || (tid && tid !== item.threadId)) {
        return missingTarget(id,version,tid);
      }
      if (item.threadId) view.expandedThreads[item.threadId] = true;
      view.activeMessageId = item.id; view.highlightedVersionId = version || extractMessageVersionId(item);
      feedback(""); paint("select");
      const target = msgNode(item.id);
      if (target) {
        target.classList.add("is-highlighted");
        stream.scrollTop += target.getBoundingClientRect().top-stream.getBoundingClientRect().top-stream.clientHeight/3;
        target.tabIndex = -1;
        target.focus({preventScroll:true}); scrolled();
      }
      inspector?.highlight(item.id); call("onSelectMessage",item); return true;
    }
    function clearDraft() {
      view.replyDraft = null;
      paint("draft"); call("onVersionDraft",null);
    }
    function lock({action,refMessageId,refVersionId}) {
      if (blocked(refMessageId,refVersionId)) return false;
      const item = lookup(refMessageId);
      if (!item || !refVersionId || extractMessageVersionId(item)!==refVersionId) {
        feedback("该版本已不在当前记录中，请回到原消息查看。"); return false;
      }
      view.replyDraft = createVersionLockedReplyDraft(item,{action,refVersionId});
      feedback(""); paint("draft");
      call("onVersionDraft",view.replyDraft); callbacks.composer?.focus({preventScroll:true});
      return true;
    }
    async function decide(item, approvalId, decision) {
      const request = approvalOf(item);
      if (!request || request.approvalId !== approvalId || request.resolved) return;
      const key = decisionKey(item.id,approvalId), at = revision;
      if (pending.has(key) || decisions.has(key)) return;
      if (!callbacks.onApproval) return feedback("当前窗口还没有连接审批入口。");
      pending.add(key); refreshWidgets();
      try {
        const result = await callbacks.onApproval({roomId,refMessageId:item.id,approvalId,decision});
        if (result?.ok !== true || (result.approvalId && result.approvalId !== approvalId)) throw new Error("missing receipt");
        decisions.set(key,decision==="deny" ? "已拒绝" : "已允许本次");
        if (at===revision) feedback("");
      } catch {
        if (at===revision) feedback("尚未确认操作结果，请先查看原记录。");
      } finally { pending.delete(key); if (active && at===revision) refreshWidgets(); }
    }
    function inspect(action, item, threadId, trigger) {
      const refMessageId = item?.id || trigger.closest("[data-first-id]")?.dataset.firstId;
      const refVersionId = item ? extractMessageVersionId(item) : "";
      const context = {roomId,refMessageId,refVersionId,threadId,trigger,item};
      if (call("onInspect", action, context) === false) return;
      if (!inspector) {
        if (!callbacks.onInspect) feedback("请先连接详情栏。");
        return;
      }
      const init = {returnFocusMessageId:refMessageId, trigger, roomId};
      if (action==="inspect-thread") inspector.openThread(threadId,rows,init);
      if (action==="inspect-preview") inspector.openPreview(refVersionId,item.compareVersionId,
        {...init,summary:item.previewSummary || item.text,compareSummary:item.compareSummary,sourceMessageId:item.id});
      if (action==="inspect-evidence") inspector.openEvidence(item.evidenceId || item.id,
        Array.isArray(item.evidence) ? item.evidence : [{label:item.actor || "详情", detail:item.evidence?.detail || item.text}],init);
    }
    function click(event) {
      const btn = event.target.closest?.("button[data-action]");
      if (!active || !feed?.contains(event.target)) return;
      if (!btn) {
        const row=event.target.closest?.("[data-msg-id]");
        if (row && !event.target.closest("details,summary") && !doc.getSelection()?.toString()) {
          if (blocked(row.dataset.msgId)) return;
          view.activeMessageId=row.dataset.msgId; view.highlightedVersionId="";
          inspector?.highlight(row.dataset.msgId); paint("highlight");
        }
        return;
      }
      if (btn.disabled) return;
      const d = btn.dataset, action = d.action;
      const rowId = btn.closest("[data-msg-id]")?.dataset.msgId;
      if (rowId && blocked(rowId)) return;
      const item = rowId && lookup(rowId);
      const tid = d.threadId || item?.threadId;
      if (action==="toggle-expand-all") {
        view.expandAll = !view.expandAll;
        if (!view.expandAll) view.expandedThreads = Object.create(null);
        paint("toggle");
      } else if (action==="toggle-thread") {
        const expanded = btn.getAttribute("aria-expanded")==="true";
        if (view.expandAll) {
          for (const row of rows) if (row.threadId) view.expandedThreads[row.threadId] = true;
          view.expandAll = false;
        }
        view.expandedThreads[tid] = !expanded;
        paint("toggle");
      } else if (action==="catchup-jump") {
        if (d.jumpUnavailable === "true") missingTarget(d.jumpMsg,d.jumpVersion,d.jumpThread);
        else select(d.jumpMsg,d.jumpVersion,d.jumpThread);
      } else if (action==="dismiss-catchup") {
        dismissed=currentBriefKey(); paint("dismiss");
        const selected = view.activeMessageId && msgNode(view.activeMessageId);
        if (selected) {
          if (selected.dataset.msgId) selected.tabIndex = -1;
          selected.focus({preventScroll:true});
        }
        call("onDismissCatchup",roomId);
      } else if (action==="clear-locked-draft") clearDraft();
      else if (action==="return-bottom") { stream.scrollTop = stream.scrollHeight; scrolled(); }
      else if (action==="reply-version" || action==="approve-version") {
        lock({action:action==="approve-version"?"approve":"reply",refMessageId:d.refMsg,refVersionId:d.refVersion});
      } else if (action==="inspect-thread" || (item && (action==="inspect-preview" || action==="inspect-evidence"))) {
        inspect(action,item,tid,btn);
      } else if (item && (action==="allow-once" || action==="deny")) {
        void decide(item,d.approvalId,action==="deny"?"deny":"allow_once");
      } else if (item && (action==="attachment" || action==="contextual-action")) {
        const attachment = action==="attachment";
        const selected = (attachment ? item.attachments : cardsOf(item))[Number(d.index)];
        if (!selected || selected.consumed || selected.dismissed) return;
        const handle = attachment ? callbacks.onAttachment : callbacks.onContextualAction;
        if (typeof handle !== "function") return feedback("当前窗口还没有连接这个操作。");
        const at = revision;
        Promise.resolve().then(()=>handle(selected,item)).catch(()=>{
          if (active && at===revision) feedback("操作未完成，请查看原消息。");
        });
      }
    }
    if (ui) {
      container.addEventListener("click",click);
      if (callbacks.inspectorContainer && root.ExoRightDrawerInspector) {
        inspector = root.ExoRightDrawerInspector.mountRightDrawerInspector(callbacks.inspectorContainer,{
          storage:callbacks.storage,
          onThreadReply:callbacks.onThreadReply,
          hasMessageConflict:id=>hasConflict(projected,id),
          onVersionDraft:lock,
          onHighlight:id=>{view.activeMessageId=id; view.highlightedVersionId=""; paint("highlight");},
          onClose:call.bind(null,"onCloseInspector"),
          findReturnFocus:id=>hasConflict(projected,id) ? query('[data-action="toggle-expand-all"]') : msgNode(id),
          onAccepted:message=>{
            view.activeMessageId=message.id; view.highlightedVersionId="";
            append(message);
          }
        });
      }
    }
    function unmount() {
      if (!active) return;
      active = false; revision++;
      if (ui) {
        container.removeEventListener("click",click); stream?.removeEventListener("scroll",scrolled);
        inspector?.unmount(); container.replaceChildren();
      }
      memories.clear(); decisions.clear(); pending.clear(); conflictingUpdates.clear(); rows = []; view = createDualSpeedRoomState();
    }
    return {mounted,callbacks,render,append,select,getState:state,getLocalView,
      submission:text=>({...buildVersionLockedSubmission(view.replyDraft,text),roomId}),
      clearDraft,inspector,unmount};
  }

  var api = Object.freeze({
    VISIBILITY: VISIBILITY,
    LIVE_STATES: LIVE_STATES,
    DELIVERY_CHANNELS: DELIVERY_CHANNELS,
    LIVE_STATE_LABELS: LIVE_STATE_LABELS,
    CATCHUP_KIND_LABELS: CATCHUP_KIND_LABELS,
    escapeHtml: escapeHtml,
    escapeAttr: escapeAttr,
    createDualSpeedRoomState: createDualSpeedRoomState,
    isMessageMainVisible: isMessageMainVisible,
    projectRoomItems: projectRoomItems,
    createVersionLockedReplyDraft: createVersionLockedReplyDraft,
    buildVersionLockedSubmission: buildVersionLockedSubmission,
    renderCatchupBannerHtml: renderCatchupBannerHtml,
    renderDualSpeedFeedHtml: renderDualSpeedFeedHtml,
    mountDualSpeedRoom: mountDualSpeedRoom,
  });

  if (root && typeof root === "object") {
    root.ExoDualSpeedRoom = api;
  }
  if (typeof module !== "undefined" && module && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : this);
