  $("composer").onsubmit = e => {
    e.preventDefault();
    syncAddressingState();
    composer();
    if ($("send").disabled) return;
    const mode = $("mode") ? $("mode").value : defaultSendMode;
    if (!mode || (mode === "all" && directoryWarning())) return;
    const lockedVer = reply && (reply.refVersionId || reply.record?.version) ? String(reply.refVersionId || reply.record.version) : "";
    const cleanAttachments = getRoomAttachments(ws).map(a => ({
      id: a.id, name: a.name, kind: a.kind, mime: a.mime, size: a.size,
      ...(a.path ? { path: a.path } : {}),
      ...(a.url ? { url: a.url } : {}),
    }));
    const cleanText = visibleText($("text").value);
    if (!cleanText && !cleanAttachments.length) return;
    // Guard against sending to all AI when the text contains an unmatched @mention (avoid unintended broadcast quota spend).
    if (mode === "all") {
      const { unmatched } = analyzeTextMentions($("text").value, boundMentions);
      if (unmatched.length > 0 && allowUnknownMentionBroadcastForText !== cleanText) {
        showUnknownMentionNotice(unmatched.map(u => u.token));
        return;
      }
    }
    hideUnknownMentionNotice();
    const implicitThreadReplyTo = (!reply && activeThread && !threadPickMode && activeThread.rootMessageId)
      ? activeThread.rootMessageId
      : "";
    const data = {
      action: "send",
      text: cleanText,
      ...(anonymousMode ? { anonymous: true } : {}),
      ...(cleanAttachments.length ? { attachments: cleanAttachments } : {}),
      ...(reply
        ? { replyTo: reply.id, ...(lockedVer ? { refMessageId: reply.id, refVersionId: lockedVer } : {}) }
        : (implicitThreadReplyTo ? { replyTo: implicitThreadReplyTo } : {})),
    };
    if (mode === "silent") { void write(data); return; }
    const excludedIds = mode === "all" ? activeTempExcludedIds() : [];
    const excludedSet = new Set(excludedIds);
    const people = mode === "all"
      ? (excludedIds.length ? room.participants.filter(p => !excludedSet.has(p.id)) : room.participants)
      : recipients(targets);
    if (mode === "all") {
      data.broadcast = true;
      if (excludedIds.length) data.excludeParticipantIds = excludedIds;
    }
    data.targets = people.map(p => p.id);
    if (people.length) {
      const pinned = pinRecipients(people);
      if (!pinned) return;
      Object.assign(data, pinned);
    }
    void write(data);
  };

  if ($("mode")) {
    $("mode").onchange = () => {
      const v = $("mode").value;
      if (v === "all" || v === "silent") {
        defaultSendMode = v;
        manualTargets = [];
        boundMentions = [];
        textBoundMentionIds.clear();
        autoInsertedMentionTags.clear();
        targets = [];
        selectedRefs = undefined;
        if (v === "silent" && reply) replySilent = true;
      }
      composer();
      if (v === "target") choose(false);
    };
  }
  $("text").oninput = () => {
    if (dispatchingMetaSync) return;
    localDraftRevision += 1;
    pickInsertedSpan = null;
    hideUnknownMentionNotice();
    autoGrowTextarea();
    updateMentionPopupFromCaret();
    syncCurrentDraftSnapshot();
    composer();
  };
  if ($("unknownMentionPick")) {
    $("unknownMentionPick").onclick = e => {
      e?.stopPropagation?.();
      cancelMentionBlurClose();
      hideUnknownMentionNotice();
      const box = $("text");
      const pool = targetable();
      if (!box || !pool.length) return;
      const { unmatched } = analyzeTextMentions(box.value, boundMentions);
      const first = unmatched[0];
      if (first) {
        mentionState.open = true;
        mentionState.query = first.token.slice(1);
        mentionState.start = first.start;
        mentionState.end = first.end;
        mentionState.items = pool.slice(0, 12);
        mentionState.activeIdx = 0;
        try { box.setSelectionRange(first.start + 1, first.end); } catch { /* ignore */ }
        box.focus();
        renderMentionPopup();
      } else {
        box.focus();
        updateMentionPopupFromCaret();
      }
    };
  }
  if ($("unknownMentionForce")) {
    $("unknownMentionForce").onclick = () => {
      const cleanText = visibleText($("text").value);
      hideUnknownMentionNotice();
      allowUnknownMentionBroadcastForText = cleanText;
      $("composer").requestSubmit();
    };
  }
  $("text").addEventListener?.("click", updateMentionPopupFromCaret);
  $("text").addEventListener?.("keyup", e => {
    if (e && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) updateMentionPopupFromCaret();
  });
  $("text").addEventListener?.("focus", () => {
    cancelMentionBlurClose();
    notifyParentDraftDirty();
  });
  $("text").addEventListener?.("blur", () => {
    cancelMentionBlurClose();
    mentionBlurTimer = setTimeout(() => {
      mentionBlurTimer = null;
      const active = document.activeElement;
      if (active === $("text") || active === $("pick") || active === $("unknownMentionPick") || $("mentionPopup")?.contains?.(active)) return;
      closeMentionPopup();
    }, 180);
    notifyParentDraftDirty();
  });
  $("text").addEventListener?.("compositionstart", () => { isImeComposing = true; });
  $("text").addEventListener?.("compositionend", () => {
    isImeComposing = false;
    lastCompositionEndMs = Date.now();
    flushPendingHotReload();
  });
  window.addEventListener?.("beforeunload", () => syncCurrentDraftSnapshot(false));

  // Native clipboard image/file paste (Ctrl+V), full-window file drag-and-drop, and attach button
  const extractClipboardFiles = e => {
    const dt = e?.clipboardData;
    if (!dt) return [];
    const files = [];
    if (dt.items && dt.items.length) {
      for (const item of Array.from(dt.items)) {
        if (item.kind === "file") {
          const f = item.getAsFile?.();
          if (f) files.push(f);
        }
      }
    } else if (dt.files && dt.files.length) {
      files.push(...Array.from(dt.files));
    }
    return files;
  };
  const handleComposerPaste = e => {
    if (e?._exoHandledPaste) return;
    const files = extractClipboardFiles(e);
    if (!files.length) return;
    if (e && typeof e === "object") e._exoHandledPaste = true;
    const plain = typeof e?.clipboardData?.getData === "function" ? e.clipboardData.getData("text/plain") : "";
    if (!plain) e.preventDefault?.();
    void uploadRoomFiles(files);
  };
  $("text").addEventListener?.("paste", handleComposerPaste);
  document.addEventListener?.("paste", e => {
    if (e?._exoHandledPaste || directTarget || !ws || !room || busy) return;
    if ($("dialog")?.open || $("reportPanel")?.open || $("thoughtPanel")?.open || $("attachmentViewerDialog")?.open) return;
    const active = document.activeElement;
    if (active && active !== $("text") && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) return;
    const files = extractClipboardFiles(e);
    if (!files.length) return;
    if (e && typeof e === "object") e._exoHandledPaste = true;
    e.preventDefault?.();
    void uploadRoomFiles(files);
  });

  const isFileDragEvent = e => {
    const dt = e?.dataTransfer;
    if (!dt) return false;
    if (dt.files && dt.files.length > 0) return true;
    const types = Array.from(dt.types || []);
    return types.includes("Files");
  };
  let windowDragDepth = 0;
  const showRoomDropOverlay = () => {
    const overlay = $("roomDropOverlay");
    if (!overlay) return;
    const canAccept = Boolean(ws && room && !directTarget && !busy);
    if ($("roomDropTitle")) {
      $("roomDropTitle").textContent = canAccept ? "松手即可添加到本群附件" : "请先切换到具体群聊后再松手添加附件";
    }
    if ($("roomDropSub")) {
      $("roomDropSub").textContent = canAccept
        ? "支持图片、PDF、文档与代码文件（单文件上限 20MB，最多 8 个）"
        : "已拦截文件拖入，避免浏览器默认打开导致离开当前页面";
    }
    overlay.hidden = false;
    overlay.setAttribute("aria-hidden", "false");
  };
  const hideRoomDropOverlay = () => {
    windowDragDepth = 0;
    const overlay = $("roomDropOverlay");
    if (overlay) {
      overlay.hidden = true;
      overlay.setAttribute("aria-hidden", "true");
    }
    $("composer")?.classList?.remove?.("is-dragover");
  };

  // Full-window dragenter/dragover/dragleave/drop: prevents Electron/browser navigation anywhere in /rooms
  document.addEventListener?.("dragenter", e => {
    if (!isFileDragEvent(e)) return;
    e.preventDefault?.();
    windowDragDepth += 1;
    showRoomDropOverlay();
  });
  document.addEventListener?.("dragover", e => {
    if (!isFileDragEvent(e)) return;
    e.preventDefault?.();
    try { if (e.dataTransfer) e.dataTransfer.dropEffect = (ws && room && !directTarget && !busy) ? "copy" : "none"; } catch { /* ignore */ }
    showRoomDropOverlay();
  });
  document.addEventListener?.("dragleave", e => {
    if (!isFileDragEvent(e) && windowDragDepth <= 0) return;
    windowDragDepth = Math.max(0, windowDragDepth - 1);
    if (windowDragDepth === 0 || !e?.relatedTarget) {
      hideRoomDropOverlay();
    }
  });
  document.addEventListener?.("drop", e => {
    const files = e?.dataTransfer?.files;
    const hasFiles = Boolean((files && files.length) || isFileDragEvent(e));
    if (hasFiles) e.preventDefault?.();
    hideRoomDropOverlay();
    if (!files || !files.length) return;
    if (directTarget || !ws || !room) {
      notify("请先进入具体群聊后再拖入附件。");
      return;
    }
    void uploadRoomFiles(files);
  });
  document.addEventListener?.("dragend", () => hideRoomDropOverlay());
  window.addEventListener?.("blur", () => hideRoomDropOverlay());
  window.addEventListener?.("dragover", e => {
    if (isFileDragEvent(e)) e.preventDefault?.();
  });
  window.addEventListener?.("drop", e => {
    if (isFileDragEvent(e)) e.preventDefault?.();
    hideRoomDropOverlay();
  });

  // Preserve composer-level drop listener (stops propagation to prevent duplicate upload in browsers)
  $("composer").addEventListener?.("dragover", e => {
    const types = Array.from(e?.dataTransfer?.types || []);
    if (!types.length || types.includes("Files")) {
      e.preventDefault?.();
      $("composer").classList.add("is-dragover");
    }
  });
  $("composer").addEventListener?.("dragleave", e => {
    if (!e?.relatedTarget || !$("composer").contains?.(e.relatedTarget)) {
      $("composer").classList.remove("is-dragover");
    }
  });
  $("composer").addEventListener?.("drop", e => {
    e.preventDefault?.();
    e.stopPropagation?.();
    hideRoomDropOverlay();
    const files = e?.dataTransfer?.files;
    if (files && files.length) void uploadRoomFiles(files);
  });
  if ($("attachBtn") && $("attachInput")) {
    $("attachBtn").onclick = () => { if (!busy && room) $("attachInput").click(); };
    $("attachInput").onchange = () => {
      const files = $("attachInput").files;
      if (files && files.length) void uploadRoomFiles(files);
      $("attachInput").value = "";
    };
  }

  // Draggable composer height resizer with localStorage persistence (min 40px, max 260px)
  (function initComposerResizer() {
    const resizer = $("composerResizer");
    const box = $("text");
    if (!box) return;
    try {
      const savedH = Number(window.localStorage?.getItem(COMPOSER_HEIGHT_KEY) || 0);
      if (savedH >= MIN_COMPOSER_H && savedH <= MAX_COMPOSER_H) {
        userPinnedComposerHeight = savedH;
        box.style.height = savedH + "px";
      }
    } catch { /* ignore */ }
    if (!resizer) return;
    resizer.addEventListener?.("dblclick", () => {
      userPinnedComposerHeight = 0;
      box.style.height = DEFAULT_COMPOSER_H + "px";
      autoGrowTextarea();
      try { window.localStorage?.removeItem(COMPOSER_HEIGHT_KEY); } catch { /* ignore */ }
    });
    resizer.addEventListener?.("mousedown", e => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startY = e.clientY;
      const startH = box.getBoundingClientRect().height || DEFAULT_COMPOSER_H;
      resizer.classList.add("is-dragging");
      const onMove = mv => {
        const dynMax = Math.min(MAX_COMPOSER_H, Math.max(MIN_COMPOSER_H + 40, Math.round((window.innerHeight || 700) * 0.45)));
        const nextH = Math.max(MIN_COMPOSER_H, Math.min(dynMax, Math.round(startH + (startY - mv.clientY))));
        userPinnedComposerHeight = nextH;
        box.style.height = nextH + "px";
      };
      const onUp = () => {
        document.removeEventListener?.("mousemove", onMove);
        document.removeEventListener?.("mouseup", onUp);
        resizer.classList.remove("is-dragging");
        try {
          const dynMax = Math.min(MAX_COMPOSER_H, Math.max(MIN_COMPOSER_H + 40, Math.round((window.innerHeight || 700) * 0.45)));
          const finalH = Math.max(MIN_COMPOSER_H, Math.min(dynMax, Math.round(box.getBoundingClientRect().height || userPinnedComposerHeight)));
          userPinnedComposerHeight = finalH;
          window.localStorage?.setItem(COMPOSER_HEIGHT_KEY, String(finalH));
        } catch { /* ignore */ }
      };
      document.addEventListener?.("mousemove", onMove);
      document.addEventListener?.("mouseup", onUp);
    });
  })();
  $("text").onkeydown = e => {
    if (e.isComposing || e.keyCode === 229 || isImeComposing || (e.key === "Enter" && Date.now() - lastCompositionEndMs < 80)) return;
    if (mentionState.open && mentionState.items.length) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        mentionState.activeIdx = (mentionState.activeIdx + 1) % mentionState.items.length;
        renderMentionPopup();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        mentionState.activeIdx = (mentionState.activeIdx - 1 + mentionState.items.length) % mentionState.items.length;
        renderMentionPopup();
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        selectMentionOption(mentionState.items[mentionState.activeIdx]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        closeMentionPopup();
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!visibleText($("text").value) && !getRoomAttachments(ws).length) return;
      $("composer").requestSubmit();
    }
  };
  $("switch").onchange = e => {
    const nextWs = e.target.value;
    showChatView();
    change(nextWs);
  };
  $("filter").oninput = showGroups;
  async function toggleMemberMute(p) {
    const live = resolveLiveMember(p);
    if (!room || !ws || !live || busy) return;
    const nextMuted = !live.muted;
    busy = true; composer();
    try {
      const res = await request({ action: "mute_member", workspaceDir: ws, participantId: live.id, muted: nextMuted });
      busy = false;
      const missedCount = !nextMuted ? (Number(res?.missedCount) || 0) : 0;
      const tip = nextMuted
        ? "已将 " + shortMemberName(live) + " 设为免打扰（全群发自动跳过，显式 @ 点名仍可送达）。"
        : (missedCount > 0
          ? "已取消 " + shortMemberName(live) + " 的免打扰（期间跳过了 " + missedCount + " 条消息）"
          : "已取消 " + shortMemberName(live) + " 的免打扰。");
      if (directTarget && directTarget.id === live.id && directState) {
        directState.unmuteNotice = missedCount > 0 ? { missedCount, firstMissedMessageId: res?.firstMissedMessageId || "" } : null;
      }
      await read(false, "", false, true);
      if (missedCount > 0) {
        notify(tip, {
          actionLabel: "发补读提醒",
          onAction: () => sendCatchupRemind(live, missedCount),
        });
      } else {
        notify(tip);
      }
      if ($("dialog").open) openMembersDialog();
    } catch (e) {
      busy = false; composer();
      notify("免打扰设置失败：" + e.message);
    }
  }

  async function kickMember(p) {
    if (!room || !ws || busy) return;
    busy = true; composer();
    try {
      await request({ action: "kick", workspaceDir: ws, participantId: p.id });
      targets = targets.filter(id => id !== p.id);
      if (selectedRefs && Object.hasOwn(selectedRefs, p.id)) {
        const nextRefs = { ...selectedRefs };
        delete nextRefs[p.id];
        selectedRefs = Object.keys(nextRefs).length ? nextRefs : undefined;
      }
      busy = false;
      await read(false, "已将 " + shortMemberName(p) + " 移出群聊，后续可通过「拉人进群」重新拉回。", false, true);
      if ($("dialog").open) openMembersDialog();
    } catch (e) {
      busy = false; composer();
      notify("移出群聊失败：" + e.message);
    }
  }

  function openMembersDialog() {
    if (!room) return;
    modal("群成员（共 " + (room.participants?.length || 0) + " 位）",
      "活跃状态来自最近记录；可切换「免打扰」（全群发自动跳过，@ 点名仍可送达）或直接「移出群聊」。", "");
    for (const p of room.participants || []) {
      const info = hostInfo(p.hostId);
      const row = make("div", null, "person");
      const av = button(avatarText(p.name, p.hostId), () => void toggleMemberMute(p), "member-row-avatar " + info.cls);
      updateAvatarMuteAppearance(av, avatarText(p.name, p.hostId), info.cls, Boolean(p.muted));
      av.title = (p.muted ? "已静音 · 点击取消免打扰" : "点击设为免打扰") + " · 右键更多操作";
      av.oncontextmenu = e => openAvatarContextMenu(e, p, { source: "members" });
      const box = make("div", null, "grow");
      const top = make("div", null, "flex");
      top.append(make("span", info.short, "host-pill " + info.cls), make("strong", label(p)));
      if (p.muted) top.append(make("span", "已静音", "badge warn"));
      box.append(top, make("div", [p.projectName, p.canSend ? "可 @ 点名" : "未开放点名", p.muted ? "免打扰中" : ""].filter(Boolean).join(" · "), "small"));
      const actions = make("div", null, "dialog-actions");
      actions.append(
        make("span", p.active ? "活跃" : "闲置", p.active ? "chip" : "chip neutral"),
        button("单聊详情", () => { $("dialog").close(); void openDirectView(p); }, "link small"),
        button(p.muted ? "已静音" : "免打扰", () => void toggleMemberMute(p), "small muted-btn" + (p.muted ? " is-muted" : "")),
        button("移出群聊", () => void kickMember(p), "small danger-btn"),
      );
      row.append(av, box, actions);
      $("people").append(row);
    }
    if (!room.participants?.length) $("people").append(make("p", "还没有已登记的成员，可点击「拉人进群」邀请。"));
    const cloakSeat = room.sharedCloakSeat;
    const cloakAlias = cloakSeat?.alias || room.ownerAnonymousAlias || "";
    const cloakRow = make("div", null, "person");
    const cloakAv = make("span", "匿", "member-row-avatar");
    const cloakBox = make("div", null, "grow");
    const cloakTop = make("div", null, "flex");
    cloakTop.append(make("span", "常驻席位", "host-pill"), make("strong", "临时匿名席" + (cloakAlias ? (" · " + cloakAlias) : "")));
    cloakBox.append(cloakTop, make("div", cloakSeat?.description || "群内所有成员及外部复查助手均可临时匿名发言，方便客观提出不同意见。", "small"));
    cloakRow.append(cloakAv, cloakBox, make("span", "全员共用", "chip neutral"));
    $("people").append(cloakRow);
    for (const p of room.pendingInvitations || []) {
      const row = make("div", null, "person");
      row.append(make("div", label(p), "grow"), make("span", "邀请待核实 · 未列入群发", "chip pending"),
        button("查看原件", () => originalMessage(p.messageId), "link small"));
      $("people").append(row);
    }
  }

  async function openCreateGroupDialog() {
    if (busy) return;
    if (!overviewDirectory.length) {
      try {
        const data = await fetchProjectsList();
        groups = roomList(data);
        showGroups();
      } catch { /* fallback to current merged directory */ }
    }
    const pool = mergedDirectory().filter(m => m.hostId !== "mobile");
    const chosen = new Set();
    modal("新建群聊", "填写群名称并勾选要拉入本群的会话成员，建群后只包含所选成员，不混入其他无关会话。", "创建群聊", null);

    const field = make("div", null, "dialog-field");
    const nameLabel = make("label", "群聊名称");
    const nameInput = make("input");
    nameInput.type = "text";
    nameInput.placeholder = "例如：课题推进群、论文排版小组";
    nameInput.maxLength = 80;
    const hint = make("small", "已选 0 位成员", "small");
    field.append(nameLabel, nameInput, hint);
    $("people").append(field);

    const updateHint = () => {
      hint.textContent = "已选 " + chosen.size + " 位成员（共发现 " + pool.length + " 位本机会话）";
    };
    updateHint();

    if (!pool.length) {
      $("people").append(make("p", "暂未发现可选会话，可创建空群后再点击「拉人进群」，或先刷新列表。"));
    } else {
      for (const p of pool) {
        const info = hostInfo(p.hostId);
        const row = make("label", null, "person");
        const input = make("input");
        input.type = "checkbox";
        input.onchange = () => {
          if (input.checked) chosen.add(p.id);
          else chosen.delete(p.id);
          updateHint();
        };
        const box = make("div", null, "grow");
        const top = make("div", null, "flex");
        top.append(make("span", info.short, "host-pill " + info.cls), make("strong", label(p)),
          make("span", p.active ? "活跃" : "闲置", p.active ? "badge ok" : "badge"));
        box.append(top, make("div", p.projectName || baseDirName(p.workspaceDir) || info.label, "small"));
        row.append(input, box);
        $("people").append(row);
      }
    }

    $("confirm").onclick = async () => {
      const title = nameInput.value.trim();
      if (!title) {
        hint.textContent = "请先填写群聊名称。";
        nameInput.focus();
        return;
      }
      $("confirm").disabled = true;
      busy = true; composer(); showGroups();
      try {
        const created = await request({
          action: "create_group",
          title,
          memberIds: [...chosen],
          requestId: crypto.randomUUID(),
        });
        $("dialog").close();
        const available = await fetchProjectsList();
        groups = roomList(available);
        busy = false;
        showChatView();
        change(created.workspaceDir);
        notify("已创建群聊「" + title + "」，拉入 " + chosen.size + " 位成员。");
      } catch (e) {
        busy = false; composer(); showGroups();
        hint.textContent = "创建失败：" + e.message;
      } finally {
        $("confirm").disabled = false;
      }
    };
    nameInput.focus();
  }

  function openRenameGroupDialog() {
    if (!room || !isCustomWs(ws) || busy) return;
    const currentName = groupTitle(room);
    modal("修改群名称", "修改当前自建群聊的显示名称，群内聊天记录和成员保持不变。", "保存群名", null);
    const field = make("div", null, "dialog-field");
    const nameLabel = make("label", "新的群名称");
    const nameInput = make("input");
    nameInput.type = "text";
    nameInput.value = currentName;
    nameInput.maxLength = 80;
    const hint = make("small", "", "small");
    field.append(nameLabel, nameInput, hint);
    $("people").append(field);
    $("confirm").onclick = async () => {
      const title = nameInput.value.trim();
      if (!title) {
        hint.textContent = "群名称不能为空。";
        nameInput.focus();
        return;
      }
      $("confirm").disabled = true;
      busy = true; composer();
      try {
        await request({ action: "rename_group", workspaceDir: ws, title });
        $("dialog").close();
        busy = false;
        await read(false, "已将群名修改为「" + title + "」。", false, true);
      } catch (e) {
        busy = false; composer();
        hint.textContent = "改名失败：" + e.message;
      } finally {
        $("confirm").disabled = false;
      }
    };
    nameInput.focus();
  }

  function openDissolveGroupDialog() {
    if (!room || !isCustomWs(ws) || busy) return;
    const currentName = groupTitle(room);
    const targetWs = ws;
    modal("确认解散群聊", "确定要解散「" + currentName + "」吗？解散后该群将从群列表隐藏，本地历史聊天记录仍会保留。", "确认解散", async () => {
      busy = true; composer(); showGroups();
      try {
        await request({ action: "dissolve_group", workspaceDir: targetWs });
        const available = await fetchProjectsList();
        groups = roomList(available);
        busy = false;
        showChatView();
        change(groups.some(g => g.workspaceDir === "@all") ? "@all" : (groups[0]?.workspaceDir || ""));
        notify("已解散群聊「" + currentName + "」。");
      } catch (e) {
        busy = false; composer(); showGroups();
        notify("解散群聊失败：" + e.message);
      }
    });
  }

  $("members").onclick = () => { closeAllPopovers(); openMembersDialog(); };
  if ($("catchupBtn")) $("catchupBtn").onclick = () => { closeAllPopovers(); void requestThreeLineCatchup(); };
  if ($("createGroupBtn")) $("createGroupBtn").onclick = () => { closeAllPopovers(); void openCreateGroupDialog(); };
  if ($("topCreateGroupBtn")) $("topCreateGroupBtn").onclick = () => { closeAllPopovers(); void openCreateGroupDialog(); };
  if ($("renameGroupBtn")) $("renameGroupBtn").onclick = () => { closeAllPopovers(); openRenameGroupDialog(); };
  if ($("dissolveGroupBtn")) $("dissolveGroupBtn").onclick = () => { closeAllPopovers(); openDissolveGroupDialog(); };
  $("pick").onmousedown = e => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    cancelMentionBlurClose();
  };
  $("pick").onclick = e => {
    e?.stopPropagation?.();
    cancelMentionBlurClose();
    closeAllPopovers();
    if (!room || busy) return;
    const pool = targetable();
    if (!pool.length) return;
    const box = $("text");
    if ($("mentionPopup")) {
      // If the popup is already open right at an empty "@", clicking @ again toggles it closed cleanly
      // and removes the orphan "@" that #pick itself inserted so it doesn't activate broadcast send.
      if (mentionState.open && mentionState.query === "") {
        closeMentionPopup();
        if (pickInsertedSpan) {
          const { start: insStart, length: insLen } = pickInsertedSpan;
          const curVal = box.value || "";
          const seg = curVal.slice(insStart, insStart + insLen);
          if (seg === "@" || seg === " @") {
            box.value = curVal.slice(0, insStart) + curVal.slice(insStart + insLen);
            try { box.setSelectionRange(insStart, insStart); } catch { /* ignore */ }
            autoGrowTextarea();
            syncCurrentDraftSnapshot();
            composer();
          }
          pickInsertedSpan = null;
        }
        box.focus();
        return;
      }
      const val = box.value || "";
      const hasFocusedCaret = document.activeElement === box && Number.isFinite(box.selectionStart);
      const start = hasFocusedCaret ? box.selectionStart : val.length;
      const end = hasFocusedCaret && Number.isFinite(box.selectionEnd) ? box.selectionEnd : start;
      const before = val.slice(0, start);
      const alreadyAtTrigger = /(?:^|[\s，。！？、；：（）()\[\]【】])@[^\s@]{0,32}$/.test(before);
      if (!alreadyAtTrigger) {
        const prefix = start > 0 && !/\s$/.test(before) ? " " : "";
        const insert = prefix + "@";
        box.value = before + insert + val.slice(end);
        pickInsertedSpan = { start, length: insert.length };
        const pos = start + insert.length;
        try { box.setSelectionRange(pos, pos); } catch { /* ignore */ }
      } else {
        pickInsertedSpan = null;
      }
      box.focus();
      updateMentionPopupFromCaret();
      syncCurrentDraftSnapshot();
      composer();
    } else {
      choose(false);
    }
  };
  $("invite").onclick = () => { closeAllPopovers(); choose(true); };
  $("cancel").onclick = () => $("dialog").close();

  /* ===== API Observer Room Invite Dialog (Multi-Vendor Presets + Multi-Launch) ===== */
  let apiObsDlgMode = "pick"; // pick | create
  let apiObsDlgProfiles = [];
  let apiObsDlgSelectedIds = new Set();
  let apiObsDlgBusy = false;

  const API_OBS_PRESETS = {
    deepseek: { name: "DeepSeek 助手", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", wireApi: "chat" },
    glm: { name: "智谱 GLM 助手", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4.5", wireApi: "chat" },
    kimi: { name: "Kimi 助手", baseUrl: "https://api.moonshot.cn/v1", model: "kimi-k2-0905-preview", wireApi: "chat" },
    qwen: { name: "通义千问助手", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen3-coder-plus", wireApi: "chat" },
    openrouter: { name: "OpenRouter 助手", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4.1-mini", wireApi: "chat" },
    openai: { name: "OpenAI 助手", baseUrl: "https://api.openai.com/v1", model: "gpt-5.4-mini", wireApi: "responses" },
    custom: { name: "自定义兼容助手", baseUrl: "", model: "", wireApi: "chat" },
  };

  function applyApiObsPreset(presetKey) {
    const p = API_OBS_PRESETS[presetKey];
    if (!p) return;
    if ($("apiObsDlgNewName")) $("apiObsDlgNewName").value = p.name;
    if ($("apiObsDlgNewBaseUrl")) $("apiObsDlgNewBaseUrl").value = p.baseUrl;
    if ($("apiObsDlgNewModel")) $("apiObsDlgNewModel").value = p.model;
    if ($("apiObsDlgNewWireApi")) $("apiObsDlgNewWireApi").value = p.wireApi;
    const btns = document.querySelectorAll("#apiObsDlgPresets [data-api-preset]");
    for (const b of btns) b.classList.toggle("is-active", b.getAttribute("data-api-preset") === presetKey);
  }

  function redactApiSecret(raw) {
    return String(raw == null ? "" : raw).replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "sk-***");
  }

  function setApiObsDlgStatus(text, tone = "") {
    const el = $("apiObsDlgStatus");
    if (!el) return;
    const msg = text ? redactApiSecret(typeof humanizeUiError === "function" ? humanizeUiError(text) : text) : "";
    el.textContent = msg;
    el.hidden = !msg;
    el.className = "api-obs-dlg-status" + (tone === "ok" ? " is-ok" : tone === "err" ? " is-err" : "");
  }

  function defaultProjectDirForApiObs() {
    if (ws && ws !== "@all" && !isCustomWs(ws)) return ws;
    const firstProj = (groups || []).find(g => g && g.workspaceDir && g.workspaceDir !== "@all" && !isCustomGroup(g));
    return firstProj ? firstProj.workspaceDir : "";
  }

  function syncApiObsDlgMode(mode) {
    apiObsDlgMode = mode === "create" ? "create" : "pick";
    const isCreate = apiObsDlgMode === "create";
    if ($("apiObsDlgPickSection")) $("apiObsDlgPickSection").hidden = isCreate;
    if ($("apiObsDlgCreateSection")) $("apiObsDlgCreateSection").hidden = !isCreate;
    if ($("apiObsDlgSwitchNew")) $("apiObsDlgSwitchNew").hidden = isCreate;
    if ($("apiObsDlgSwitchPick")) $("apiObsDlgSwitchPick").hidden = !isCreate || apiObsDlgProfiles.length === 0;
    const selCount = apiObsDlgSelectedIds.size;
    if ($("apiObsDlgSubmit")) {
      $("apiObsDlgSubmit").textContent = apiObsDlgBusy
        ? "正在拉入本群…"
        : (isCreate ? "保存并拉入本群" : (selCount > 1 ? ("一次拉入本群（" + selCount + " 位）") : "拉入本群"));
      $("apiObsDlgSubmit").disabled = apiObsDlgBusy || (!isCreate && selCount === 0);
    }
  }

  function populateApiObsDlgWorkspaceOptions() {
    const listEl = $("apiObsDlgWsList");
    if (!listEl) return;
    listEl.replaceChildren();
    const seen = new Set();
    for (const g of groups || []) {
      if (!g || !g.workspaceDir || g.workspaceDir === "@all" || isCustomGroup(g)) continue;
      const dir = String(g.workspaceDir).trim();
      if (!dir || seen.has(dir.toLowerCase())) continue;
      seen.add(dir.toLowerCase());
      const opt = document.createElement("option");
      opt.value = dir;
      listEl.append(opt);
    }
  }

  function renderApiObsPickList() {
    const listBox = $("apiObsDlgPickList");
    const sel = $("apiObsDlgProfile");
    if (sel) sel.replaceChildren();
    if (!listBox) return;
    listBox.replaceChildren();
    for (const p of apiObsDlgProfiles) {
      const hint = p.apiKeyHint ? (" · " + p.apiKeyHint) : "";
      const perm = p.sandbox === "workspace-write" ? "可改文件" : "只读";
      const label = (p.name || "API 助手") + "（" + (p.model || "兼容模型") + " · " + perm + hint + "）";
      if (sel) sel.add(new Option(label, p.id));
      const row = document.createElement("label");
      row.className = "api-obs-pick-row";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.value = p.id;
      cb.checked = apiObsDlgSelectedIds.has(p.id);
      cb.onchange = () => {
        if (cb.checked) apiObsDlgSelectedIds.add(p.id);
        else apiObsDlgSelectedIds.delete(p.id);
        if (sel && apiObsDlgSelectedIds.size > 0) sel.value = Array.from(apiObsDlgSelectedIds)[0];
        syncApiObsDlgMode("pick");
      };
      const meta = document.createElement("span");
      meta.className = "api-obs-pick-meta";
      const tEl = document.createElement("span");
      tEl.className = "api-obs-pick-title";
      tEl.textContent = (p.name || "API 助手") + " · " + (p.model || "兼容模型");
      const sEl = document.createElement("span");
      sEl.className = "api-obs-pick-sub";
      sEl.textContent = [perm, p.baseUrl || "https://api.openai.com/v1", p.apiKeyHint || ""].filter(Boolean).join(" · ");
      meta.append(tEl, sEl);
      row.append(cb, meta);
      listBox.append(row);
    }
  }

  async function openApiObserverDialog() {
    const dlg = $("apiObserverDialog");
    if (!dlg || !room || !ws || ws === "@all") return;
    closeAllPopovers();
    apiObsDlgBusy = false;
    apiObsDlgProfiles = [];
    apiObsDlgSelectedIds = new Set();
    populateApiObsDlgWorkspaceOptions();
    const defWs = defaultProjectDirForApiObs();
    if ($("apiObsDlgWs")) $("apiObsDlgWs").value = defWs;
    if ($("apiObsDlgNewWs")) $("apiObsDlgNewWs").value = defWs;
    if ($("apiObsDlgTitle")) $("apiObsDlgTitle").value = "";
    if ($("apiObsDlgNewKey")) $("apiObsDlgNewKey").value = "";
    applyApiObsPreset("deepseek");
    setApiObsDlgStatus("正在读取已保存的 API 助手配置…");
    if ($("apiObsDlgPickSection")) $("apiObsDlgPickSection").hidden = true;
    if ($("apiObsDlgCreateSection")) $("apiObsDlgCreateSection").hidden = true;
    if ($("apiObsDlgSubmit")) $("apiObsDlgSubmit").disabled = true;
    if (!dlg.open) dlg.showModal();
    notifyParentDraftDirty();
    try {
      const res = await fetch("/api/workbench-v2/api-observers");
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        throw Error(data.error || "暂时无法读取助手配置");
      }
      apiObsDlgProfiles = Array.isArray(data.profiles) ? data.profiles.filter(Boolean) : [];
      if (apiObsDlgProfiles.length > 0) apiObsDlgSelectedIds.add(apiObsDlgProfiles[0].id);
      renderApiObsPickList();
      if (data.codexAvailable === false) {
        setApiObsDlgStatus("未检测到本机兼容运行时，添加助手前请先检查本机软件配置。", "err");
      } else if (apiObsDlgProfiles.length > 0) {
        setApiObsDlgStatus("已保存 " + apiObsDlgProfiles.length + " 套 API 配置，可勾选多位同时拉入本群，或新增其他厂商。", "ok");
      } else {
        setApiObsDlgStatus("选一家常用模型厂商（DeepSeek / GLM / Kimi / 千问 / OpenAI）粘贴密钥即可一键拉进群，可重复添加多开。");
      }
      syncApiObsDlgMode(apiObsDlgProfiles.length > 0 ? "pick" : "create");
    } catch (e) {
      setApiObsDlgStatus(humanizeNetworkError(e, "读取助手配置失败，可直接填写后重试。"), "err");
      syncApiObsDlgMode("create");
    }
  }

  async function submitApiObserverDialog() {
    if (apiObsDlgBusy || !ws || ws === "@all") return;
    const dlg = $("apiObserverDialog");
    apiObsDlgBusy = true;
    syncApiObsDlgMode(apiObsDlgMode);
    try {
      const launchQueue = [];
      if (apiObsDlgMode === "create") {
        const name = String($("apiObsDlgNewName")?.value || "").trim() || "API 助手";
        const apiKey = String($("apiObsDlgNewKey")?.value || "").trim();
        const baseUrl = String($("apiObsDlgNewBaseUrl")?.value || "").trim();
        const model = String($("apiObsDlgNewModel")?.value || "").trim();
        const wireApi = String($("apiObsDlgNewWireApi")?.value || "auto").trim();
        const sandbox = String($("apiObsDlgNewSandbox")?.value || "read-only");
        const targetWs = String($("apiObsDlgNewWs")?.value || "").trim() || defaultProjectDirForApiObs();
        if (!apiKey) {
          setApiObsDlgStatus("请先填写接口密钥。", "err");
          apiObsDlgBusy = false;
          syncApiObsDlgMode("create");
          return;
        }
        if (!model) {
          setApiObsDlgStatus("请填写模型名（或点上方厂商预设自动填入）。", "err");
          apiObsDlgBusy = false;
          syncApiObsDlgMode("create");
          return;
        }
        if (!targetWs) {
          setApiObsDlgStatus("请填写助手要读取的项目目录。", "err");
          apiObsDlgBusy = false;
          syncApiObsDlgMode("create");
          return;
        }
        setApiObsDlgStatus("正在保存配置…");
        const saveRes = await fetch("/api/workbench-v2/api-observers/profiles", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name,
            apiKey,
            baseUrl: baseUrl || undefined,
            model,
            wireApi: wireApi === "auto" ? undefined : wireApi,
            sandbox,
          }),
        });
        const saveData = await saveRes.json().catch(() => ({}));
        if (!saveRes.ok || saveData.ok === false || !saveData.profile?.id) {
          throw Error(saveData.error || "保存助手配置失败");
        }
        if ($("apiObsDlgNewKey")) $("apiObsDlgNewKey").value = "";
        launchQueue.push({ profileId: saveData.profile.id, workspaceDir: targetWs, title: name });
      } else {
        const pickedIds = Array.from(apiObsDlgSelectedIds);
        const targetWs = String($("apiObsDlgWs")?.value || "").trim() || defaultProjectDirForApiObs();
        const customTitle = pickedIds.length === 1 ? String($("apiObsDlgTitle")?.value || "").trim() : "";
        if (pickedIds.length === 0) {
          setApiObsDlgStatus("请至少勾选一位要拉入本群的 API 助手。", "err");
          apiObsDlgBusy = false;
          syncApiObsDlgMode("pick");
          return;
        }
        if (!targetWs) {
          setApiObsDlgStatus("请填写助手要读取的项目目录。", "err");
          apiObsDlgBusy = false;
          syncApiObsDlgMode("pick");
          return;
        }
        for (const pid of pickedIds) {
          const pObj = apiObsDlgProfiles.find(x => x && x.id === pid);
          launchQueue.push({ profileId: pid, workspaceDir: targetWs, title: customTitle || (pObj && pObj.name) || undefined });
        }
      }
      setApiObsDlgStatus("正在启动 " + launchQueue.length + " 位 API 助手并加入本群…");
      const results = await Promise.all(launchQueue.map(async (item) => {
        const launchRes = await fetch("/api/workbench-v2/api-observers/launch", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            profileId: item.profileId,
            workspaceDir: item.workspaceDir,
            roomId: ws,
            title: item.title || undefined,
          }),
        });
        const launchData = await launchRes.json().catch(() => ({}));
        if (!launchRes.ok || launchData.ok === false) {
          throw Error(launchData.error || "启动助手失败");
        }
        return launchData;
      }));
      if (dlg?.open) dlg.close();
      await read(false, "", false, true);
      notify(results.length > 1 ? ("已同时拉入 " + results.length + " 位 API 助手进群") : "API 助手已入群，直接 @ 它即可看代码并回复");
    } catch (e) {
      setApiObsDlgStatus(humanizeNetworkError(e, "添加助手未完成，请检查密钥与模型名后重试。"), "err");
    } finally {
      apiObsDlgBusy = false;
      syncApiObsDlgMode(apiObsDlgMode);
    }
  }

  if ($("apiObsDlgPresets")) {
    $("apiObsDlgPresets").addEventListener("click", (ev) => {
      const btn = ev.target && ev.target.closest ? ev.target.closest("[data-api-preset]") : null;
      if (!btn) return;
      applyApiObsPreset(btn.getAttribute("data-api-preset"));
    });
  }
  if ($("inviteApiObserverBtn")) $("inviteApiObserverBtn").onclick = () => { void openApiObserverDialog(); };
  if ($("apiObsDlgClose")) $("apiObsDlgClose").onclick = () => { $("apiObserverDialog")?.close(); };
  if ($("apiObsDlgCancel")) $("apiObsDlgCancel").onclick = () => { $("apiObserverDialog")?.close(); };
  if ($("apiObsDlgSwitchNew")) $("apiObsDlgSwitchNew").onclick = () => { syncApiObsDlgMode("create"); };
  if ($("apiObsDlgSwitchPick")) $("apiObsDlgSwitchPick").onclick = () => { syncApiObsDlgMode("pick"); };
  if ($("apiObsDlgSubmit")) $("apiObsDlgSubmit").onclick = () => { void submitApiObserverDialog(); };
  if ($("apiObserverDialog")) {
    $("apiObserverDialog").onclose = () => {
      if ($("apiObsDlgNewKey")) $("apiObsDlgNewKey").value = "";
      notifyParentDraftDirty();
    };
  }
  if ($("replyModeToggle")) {
    $("replyModeToggle").onclick = () => {
      if (!reply || busy) return;
      replySilent = !replySilent;
      if (replySilent) {
        manualTargets = [];
        boundMentions = [];
        textBoundMentionIds.clear();
        autoInsertedMentionTags.clear();
        targets = [];
        selectedRefs = undefined;
      }
      syncCurrentDraftSnapshot();
      composer();
    };
  }
  $("cancelReply").onclick = () => {
    reply = null;
    replySilent = false;
    syncCurrentDraftSnapshot();
    composer();
    notifyRemoteDraftMetaChange();
  };
  $("earlier").onclick = () => read(true);
  if ($("newMessagesPill")) {
    $("newMessagesPill").onclick = () => {
      autoFollowBottom = true;
      clearNewMessagesPill();
      scrollFeedToBottom($("feed"));
    };
  }
  if ($("feed")) {
    $("feed").addEventListener?.("wheel", ev => {
      if (Number(ev?.deltaY) < 0) autoFollowBottom = false;
    }, { passive: true });
    $("feed").addEventListener?.("touchmove", () => {
      const feed = $("feed");
      if (feed && !isFeedAtBottom(feed, FEED_BOTTOM_THRESHOLD)) autoFollowBottom = false;
    }, { passive: true });
    $("feed").addEventListener?.("scroll", () => {
      closeAvatarContextMenu();
      const feed = $("feed");
      if (!feed) return;
      if (Date.now() < programmaticScrollUntil) {
        lastFeedScrollTop = feed.scrollTop;
        return;
      }
      if (feed.scrollTop < lastFeedScrollTop - 1) {
        autoFollowBottom = false;
      } else if (isFeedAtBottom(feed, FEED_BOTTOM_THRESHOLD)) {
        autoFollowBottom = true;
        if (unreadNewMsgCount > 0) clearNewMessagesPill();
      } else {
        autoFollowBottom = false;
      }
      lastFeedScrollTop = feed.scrollTop;
    }, { passive: true });
  }
  $("refresh").onclick = () => {
    closeAllPopovers();
    void loadMobileDevices();
    void loadCodexBackgroundReceive();
    if (ws) void read(false, "", false, true);
    else void initialize();
  };
  $("retryDirectory").onclick = () => read(false, "", false, true);

  // Live SSE event stream: reuse parent single SSE when same-origin embedded; standalone tab opens its own EventSource.
  let sseSource = null, sseTimer = null, sseDirty = false, sseDirtyProjects = false;
  let parentHeartbeatTimer = null, parentPongTimeout = null, lastParentSseAt = 0;

  function isSameOriginEmbedded() {
    if (!isEmbedded || !window.parent || window.parent === window) return false;
    try {
      const parentOrigin = window.parent.location?.origin;
      if (parentOrigin === undefined) return true;
      return Boolean(url.origin && url.origin !== "null" && parentOrigin === url.origin);
    } catch {
      return false;
    }
  }

  function getLastReloadedBuildId() {
    try { return String(window.sessionStorage?.getItem(HOT_RELOADED_BUILD_KEY) || "").trim(); } catch { return ""; }
  }
  function shouldDeferHotReload() {
    return Boolean(
      busy
      || getRoomUploadingCount(ws) > 0
      || isImeComposing
      || $("dialog")?.open
      || $("attachmentViewerDialog")?.open
      || $("thoughtPanel")?.open
      || $("reportPanel")?.open
    );
  }
  function executeAutoHotReload(buildId) {
    const cleanBuild = String(buildId || "").trim();
    if (cleanBuild && (cleanBuild === hotReloadTriggeredBuildId || cleanBuild === getLastReloadedBuildId())) {
      return;
    }
    if (cleanBuild) hotReloadTriggeredBuildId = cleanBuild;
    pendingHotReloadBuildId = "";
    if (hotReloadTimer) { clearTimeout(hotReloadTimer); hotReloadTimer = null; }
    try { syncCurrentDraftSnapshot(false); } catch { /* ignore */ }
    try { if (remoteDraftSync) void remoteDraftSync.flushDirty(); } catch { /* ignore */ }
    try {
      const feed = $("feed");
      const anchor = feed ? captureReadAnchor(feed) : null;
      const restore = {
        ws,
        at: Date.now(),
        autoFollowBottom: Boolean(autoFollowBottom),
        scrollTop: feed ? (Number(feed.scrollTop) || 0) : 0,
        anchor: anchor ? { msgId: anchor.msgId, kind: anchor.kind, top: anchor.top } : null,
        anonymousMode: Boolean(anonymousMode),
        defaultSendMode,
      };
      window.sessionStorage?.setItem(HOT_RESTORE_KEY, JSON.stringify(restore));
      if (cleanBuild) window.sessionStorage?.setItem(HOT_RELOADED_BUILD_KEY, cleanBuild);
    } catch { /* sessionStorage optional */ }
    try {
      if (typeof location !== "undefined" && typeof location.reload === "function") {
        location.reload();
      }
    } catch { /* ignore */ }
  }
  function scheduleAutoHotReload(payload) {
    const nextBuildId = String(payload?.uiBuildId || payload?.buildId || "").trim();
    const pageBuildId = String(document.documentElement?.getAttribute?.("data-ui-build") || "").trim();
    if (nextBuildId && (nextBuildId === pageBuildId || nextBuildId === getLastReloadedBuildId() || nextBuildId === hotReloadTriggeredBuildId)) {
      return;
    }
    const effectiveBuildId = nextBuildId || String(payload?.at || "hot-update");
    pendingHotReloadBuildId = effectiveBuildId;
    if (shouldDeferHotReload()) return;
    if (hotReloadTimer) clearTimeout(hotReloadTimer);
    hotReloadTimer = setTimeout(() => {
      hotReloadTimer = null;
      if (!pendingHotReloadBuildId || shouldDeferHotReload()) return;
      executeAutoHotReload(pendingHotReloadBuildId);
    }, 250);
  }
  function flushPendingHotReload() {
    if (!pendingHotReloadBuildId || shouldDeferHotReload()) return;
    if (hotReloadTimer) clearTimeout(hotReloadTimer);
    hotReloadTimer = setTimeout(() => {
      hotReloadTimer = null;
      if (!pendingHotReloadBuildId || shouldDeferHotReload()) return;
      executeAutoHotReload(pendingHotReloadBuildId);
    }, 120);
  }
  function showRoomUiUpdateBanner() {
    const btn = $("roomUiUpdateBtn");
    if (btn) btn.hidden = false;
  }
  if ($("roomUiUpdateBtn")) {
    $("roomUiUpdateBtn").onclick = () => {
      executeAutoHotReload(pendingHotReloadBuildId || ("manual-" + Date.now()));
    };
  }

  function scheduleLiveSync(refreshProjects = false) {
    sseDirty = true;
    if (refreshProjects) sseDirtyProjects = true;
    if (sseTimer) return;
    sseTimer = setTimeout(() => {
      sseTimer = null;
      if (!sseDirty) return;
      if (!ws || busy || pending || $("dialog").open || $("attachmentViewerDialog")?.open || $("reportPanel")?.open || $("thoughtPanel")?.open) return;
      const needProjects = sseDirtyProjects;
      sseDirty = false;
      sseDirtyProjects = false;
      void read(false, "", true, needProjects);
    }, 180);
  }
  function flushDeferredLiveSync() {
    if (sseDirty && ws && !busy && !pending && !$("dialog").open && !$("attachmentViewerDialog")?.open && !$("reportPanel")?.open && !$("thoughtPanel")?.open) {
      scheduleLiveSync(sseDirtyProjects);
    }
  }
  if ($("dialog")) $("dialog").addEventListener?.("close", () => { flushDeferredLiveSync(); flushPendingHotReload(); });
  window.addEventListener?.("thought-panel-change", () => {
    notifyParentDraftDirty();
    if (!$("thoughtPanel")?.open) { flushDeferredLiveSync(); flushPendingHotReload(); }
  });
  if ($("thoughtPanel")?.open) notifyParentDraftDirty();
  if ($("reportPanel")) {
    $("reportPanel").addEventListener?.("close", () => {
      notifyParentDraftDirty();
      flushDeferredLiveSync();
      flushPendingHotReload();
    });
  }

  function signalThought(detail) {
    if (typeof CustomEvent === "function") window.dispatchEvent?.(new CustomEvent("thought-updated", {detail}));
  }
  function handleRoomSseEvent(eventName, payload) {
    if (!eventName) return;
    lastParentSseAt = Date.now();
    if (parentPongTimeout) { clearTimeout(parentPongTimeout); parentPongTimeout = null; }
    if (eventName === "thought.updated") {
      signalThought({topicId:payload?.topicId || payload?.data?.topicId});
      return;
    }
    if (eventName === "draft.updated") {
      noteRemoteDraftState(payload?.scopeKey || payload?.workspaceDir, payload);
      if (remoteDraftSync) remoteDraftSync.handleSseEvent(payload);
      return;
    }
    if (eventName === "sse.open" || eventName === "sse.status" || eventName === "sse.pong") {
      const isConnected = payload?.connected !== false;
      signalThought({connected:isConnected, reconnect:!!payload?.reconnect || !!payload?.visible});
      if ($("refresh")) $("refresh").textContent = !isConnected ? "重连中…" : "实时同步";
      if (!isConnected) {
        sseWasDisconnected = true;
      } else {
        clearConnectionErrorNotice();
        if (payload?.reconnect || sseWasDisconnected) {
          sseWasDisconnected = false;
          if (remoteDraftSync) void remoteDraftSync.handleReconnect();
        }
      }
      if (payload && payload.reconnect) scheduleLiveSync(true);
      return;
    }
    if (eventName === "sse.error") {
      sseWasDisconnected = true;
      signalThought({connected:false});
      if ($("refresh")) $("refresh").textContent = "重连中…";
      return;
    }
    if (eventName === "room.updated" || eventName === "room.needs_human" ||
        eventName === "session.message_sent" || eventName === "session.message_queued" ||
        eventName === "session.message_injected" || eventName === "session.delivery_acked") {
      scheduleLiveSync(true);
      return;
    }
    if (eventName === "shell.updated") {
      void loadCodexBackgroundReceive();
      scheduleLiveSync(true);
      return;
    }
    if (eventName === "state.changed") {
      scheduleLiveSync(false);
      return;
    }
    if (eventName === "ui.updated" || eventName === "ui.hot_changed") {
      const targets = payload && Array.isArray(payload.targets) ? payload.targets : null;
      if (!targets || !targets.length || targets.includes("rooms") || targets.includes("all")) {
        scheduleAutoHotReload(payload);
      }
    }
  }

  function pingParentSse() {
    if (!isSameOriginEmbedded()) return;
    try {
      window.parent.postMessage({ type: "exo:sse.ping" }, url.origin || "*");
      if (parentPongTimeout) clearTimeout(parentPongTimeout);
      parentPongTimeout = setTimeout(() => {
        parentPongTimeout = null;
        signalThought({connected:false});
        if (!document.hidden && ws && !busy && !pending && !$("dialog").open && !$("reportPanel")?.open) {
          scheduleLiveSync(false);
        }
      }, 5000);
    } catch { /* ignore */ }
  }

  function scheduleParentHeartbeat() {
    if (!isSameOriginEmbedded() || parentHeartbeatTimer || typeof setTimeout !== "function") return;
    parentHeartbeatTimer = setTimeout(() => {
      parentHeartbeatTimer = null;
      if (!document.hidden && Date.now() - lastParentSseAt >= 45000) {
        pingParentSse();
      }
      scheduleParentHeartbeat();
    }, 45000);
  }

  function connectRoomSse() {
    if (isSameOriginEmbedded()) {
      if ($("refresh")) $("refresh").textContent = "实时同步";
      lastParentSseAt = Date.now();
      scheduleParentHeartbeat();
      return;
    }
    if (typeof EventSource !== "function" || sseSource) return;
    try {
      const es = new EventSource("/api/workbench-v2/events");
      sseSource = es;
      let openedOnce = false;
      es.onopen = () => {
        handleRoomSseEvent("sse.open", { connected: true, reconnect: openedOnce });
        openedOnce = true;
      };
      es.onerror = () => {
        handleRoomSseEvent("sse.error", { connected: false });
      };
      const bindSse = (name) => es.addEventListener(name, ev => {
        let parsed = null;
        try { parsed = ev?.data ? JSON.parse(ev.data) : null; } catch { parsed = null; }
        handleRoomSseEvent(name, parsed);
      });
      for (const evName of [
        "thought.updated", "draft.updated", "room.updated", "room.needs_human", "session.message_sent", "session.message_queued",
        "session.message_injected", "session.delivery_acked", "shell.updated", "state.changed", "ui.updated", "ui.hot_changed",
      ]) bindSse(evName);
    } catch { /* EventSource optional */ }
  }

  // Event-driven sync when returning to tab (no polling timers)
  document.addEventListener("visibilitychange", () => {
    const feed = $("feed");
    if (!document.hidden && $("thoughtPanel")?.open) signalThought({});
    if (!document.hidden && isSameOriginEmbedded() && Date.now() - lastParentSseAt > 15000) {
      pingParentSse();
    }
    if (!document.hidden && !directTarget && room && !pending && !busy && Date.now() - lastSyncAt > 15000 &&
        messages.length === room.messages?.length && !$("dialog").open && !$("attachmentViewerDialog")?.open && !$("reportPanel").open &&
        !feed.querySelector("details[open]") && !getSelection()?.toString() &&
        !($("text").value || reply || targets.length) && feed.scrollHeight - feed.clientHeight - feed.scrollTop < 40) {
      void read(false, "", true, false);
    }
  });

  function selectRoomFromHost(targetDir) {
    const raw = String(targetDir || "").trim();
    if (!raw) return;
    if (!initialized) {
      pendingRoomSelect = raw;
      return;
    }
    showChatView();
    const matched = groups.find(g => g.workspaceDir === raw || (raw !== "@all" && g.workspaceDir.toLowerCase() === raw.toLowerCase()));
    if (matched) {
      change(matched.workspaceDir);
      return;
    }
    pendingRoomSelect = raw;
    void (async () => {
      try {
        const data = await fetchProjectsList();
        groups = roomList(data);
        showGroups();
        const want = pendingRoomSelect;
        pendingRoomSelect = "";
        const found = want && groups.find(g => g.workspaceDir === want || (want !== "@all" && g.workspaceDir.toLowerCase() === want.toLowerCase()));
        if (found) change(found.workspaceDir);
      } catch { /* keep current room on refresh failure */ }
    })();
  }

  if (typeof window.addEventListener === "function") {
    window.addEventListener("message", ev => {
      if (ev.origin && url.origin && ev.origin !== url.origin) return;
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "exo:theme" && (msg.theme === "light" || msg.theme === "dark")) {
        applyTheme(msg.theme);
      } else if (msg.type === "exo:openThought" && isSameOriginEmbedded() && ev.source === window.parent &&
                 ev.origin === url.origin && typeof msg.topicId === "string" && msg.topicId.trim()) {
        window.openThoughtTopic?.(msg.topicId.trim());
      } else if (msg.type === "exo:selectRoom") {
        if ($("thoughtPanel")?.open && ev.source === window.parent && isSameOriginEmbedded()) $("thoughtPanel").close();
        selectRoomFromHost(msg.workspaceDir || "@all");
      } else if (msg.type === "exo:sse" && typeof msg.event === "string") {
        handleRoomSseEvent(msg.event, msg.data);
      }
    });
  }

  async function initialize() {
    const seq = ++era;
    pending = true; pendingBlocking = true; composer();
    try {
      const data = await fetchProjectsList();
      if (seq !== era) return;
      groups = roomList(data);
      initialized = true;
      const queuedTarget = pendingRoomSelect;
      pendingRoomSelect = "";
      const first = url.searchParams.getAll("workspaceDir");
      if (queuedTarget) {
        const matched = groups.find(g => g.workspaceDir === queuedTarget || (queuedTarget !== "@all" && g.workspaceDir.toLowerCase() === queuedTarget.toLowerCase()));
        change(matched ? matched.workspaceDir : (groups.some(g => g.workspaceDir === "@all") ? "@all" : (groups[0]?.workspaceDir || "")));
      } else if (first.length === 1) {
        change(first[0]);
        if (!ws) notify("入口中的项目不在当前列表中，请从左侧重新选择。");
      } else if (first.length > 1) {
        change("");
        notify("入口包含多个项目参数，请从左侧明确选择一个群聊。");
      } else {
        change(groups.some(g => g.workspaceDir === "@all") ? "@all" : (groups[0]?.workspaceDir || ""));
      }
      void loadMobileDevices();
      void loadCodexBackgroundReceive();
    } catch (e) {
      if (seq === era) {
        if (e?.isConnectionLost || isTransientNetworkError(e)) showConnectionLostNotice();
        else notify("读取群聊列表失败：" + humanizeNetworkError(e, "请点击重新连接。"), {
          actionLabel: "重新连接",
          onAction: reconnectToHub,
          isConnectionError: true,
        });
      }
    } finally {
      if (seq === era) { pending = false; pendingBlocking = false; composer(); flushDeferredLiveSync(); }
    }
  }

  // Eliminate redundant second confirmation step on 「一起想想」 follow-up questions so follow-ups dispatch directly.
  let thoughtAutoDispatchObserver = null;
  (function setupDirectThoughtFollowUp() {
    const planEl = $("thPlan");
    if (!planEl || typeof MutationObserver !== "function") return;
    const tryAutoConfirmFollowUp = () => {
      if (planEl.hidden) {
        planEl.removeAttribute?.("data-auto-dispatch");
        return;
      }
      const heading = planEl.querySelector?.("strong");
      if (!heading || heading.textContent !== "请原回答者补看") {
        planEl.removeAttribute?.("data-auto-dispatch");
        return;
      }
      const confirmBtn = Array.from(planEl.querySelectorAll?.("button.cta") || [])
        .find(b => b && b.textContent === "确认发送" && !b.disabled);
      if (!confirmBtn || confirmBtn.dataset?.autoConfirmed === "1") return;
      confirmBtn.dataset.autoConfirmed = "1";
      planEl.setAttribute?.("data-auto-dispatch", "1");
      setTimeout(() => {
        if (confirmBtn.isConnected && !confirmBtn.disabled) confirmBtn.click();
      }, 0);
    };
    thoughtAutoDispatchObserver = new MutationObserver(tryAutoConfirmFollowUp);
    thoughtAutoDispatchObserver.observe(planEl, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  })();

  initialize();
  connectRoomSse();
  window.addEventListener?.("beforeunload", () => {
    try { thoughtAutoDispatchObserver?.disconnect?.(); thoughtAutoDispatchObserver = null; } catch { /* ignore */ }
    try { activeDraftBinding?.dispose?.(); activeDraftBinding = null; } catch { /* ignore */ }
    try { readAbortController?.abort(); } catch { /* ignore */ }
    if (sseSource) { try { sseSource.close(); } catch { /* ignore */ } sseSource = null; }
    if (sseTimer && typeof clearTimeout === "function") clearTimeout(sseTimer);
    if (postSendRetryTimer && typeof clearTimeout === "function") clearTimeout(postSendRetryTimer);
    if (hotReloadTimer && typeof clearTimeout === "function") clearTimeout(hotReloadTimer);
    if (parentPongTimeout && typeof clearTimeout === "function") clearTimeout(parentPongTimeout);
    if (parentHeartbeatTimer && typeof clearTimeout === "function") clearTimeout(parentHeartbeatTimer);
    if (liveClockTimer && typeof clearTimeout === "function") clearTimeout(liveClockTimer);
  });
