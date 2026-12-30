  function safeTruncateRichLine(line, maxLen) {
    const s = String(line || "");
    if (s.length <= maxLen) return s;
    let cut = maxLen;
    // Never slice inside an inline $...$, `...`, HTML tag <...>, or Markdown link [...](...)
    let inCode = false;
    let inMath = false;
    let inTag = false;
    let lastSafe = 0;
    for (let i = 0; i < Math.min(s.length, maxLen + 48); i++) {
      const ch = s[i];
      if (ch === "\\" && i + 1 < s.length) { i++; continue; }
      if (!inMath && ch === "`") { inCode = !inCode; if (!inCode && i <= maxLen) lastSafe = i + 1; continue; }
      if (inCode) continue;
      if (ch === "$" && s[i + 1] !== "$") {
        if (!inMath && findClosingInlineDollar(s, i) > i) { inMath = true; continue; }
        if (inMath) { inMath = false; if (i <= maxLen) lastSafe = i + 1; continue; }
      }
      if (!inMath && ch === "<" && /^<\/?[a-zA-Z]/.test(s.slice(i))) { inTag = true; continue; }
      if (inTag && ch === ">") { inTag = false; if (i <= maxLen) lastSafe = i + 1; continue; }
      if (!inCode && !inMath && !inTag && i <= maxLen) lastSafe = i + 1;
    }
    if (inCode || inMath || inTag) cut = lastSafe > 24 ? lastSafe : cut;
    else cut = lastSafe > 0 ? lastSafe : cut;
    // Avoid dangling unclosed inline HTML tag pair or opening tag fragment in truncated line
    let slice = s.slice(0, cut).replace(/<[^>]*$/, "");
    const openRe = /<(sub|sup|b|strong|i|em|u|s|del|code|mark|span)\b[^>]*>/gi;
    let mTag;
    let lastUnclosedPos = -1;
    while ((mTag = openRe.exec(slice)) !== null) {
      const rest = slice.slice(openRe.lastIndex);
      const closeRe = new RegExp("</" + mTag[1] + "\\s*>", "i");
      if (!closeRe.test(rest)) {
        lastUnclosedPos = mTag.index;
        break;
      }
    }
    if (lastUnclosedPos > 16) slice = slice.slice(0, lastUnclosedPos);
    return slice.trimEnd() + "…";
  }

  function extractConclusionPreview(rawText) {
    const text = String(rawText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const lines = text.split("\n");
    const picked = [];
    let chars = 0;
    let endedWithTable = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!picked.length && !line.trim()) continue;
      if (/^\s{0,3}(`{3,}|~{3,})/.test(line)) {
        if (picked.length > 0) break;
        return "（含代码块内容）";
      }
      // Keep GFM Markdown table header + separator + top rows intact so preview never emits raw `| col1 | col2 |`
      if (i + 1 < lines.length && line.includes("|") && parseTableAlignRow(lines[i + 1])) {
        if (picked.length > 0 && chars > 120) break;
        picked.push(line, lines[i + 1]);
        chars += line.length + lines[i + 1].length + 2;
        let j = i + 2;
        let bodyRows = 0;
        while (j < lines.length && lines[j].trim() && lines[j].includes("|") && bodyRows < 2) {
          picked.push(lines[j]);
          chars += lines[j].length + 1;
          j++;
          bodyRows++;
        }
        endedWithTable = true;
        break;
      }
      // Keep multi-line display math blocks intact instead of slicing mid-formula
      const trimmed = line.trim();
      if (trimmed.startsWith("$$") && !(trimmed.length >= 4 && trimmed.endsWith("$$"))) {
        let j = i + 1;
        while (j < lines.length && !lines[j].includes("$$")) j++;
        if (j < lines.length) {
          const block = lines.slice(i, j + 1).join("\n");
          if (picked.length > 0 && chars + block.length > 260) break;
          picked.push(block);
          chars += block.length + 1;
          i = j;
          if (chars > 180) break;
          continue;
        }
      }
      if (picked.length >= 4 || (picked.length > 0 && chars + line.length > 220)) break;
      picked.push(line);
      chars += line.length + 1;
    }
    const joined = picked.join("\n").trim();
    if (!joined) return safeTruncateRichLine(text, 190);
    if (!endedWithTable && joined.length > 240) return safeTruncateRichLine(joined, 210);
    if (joined.length >= text.trim().length) return joined;
    if (endedWithTable || /(?:\$\$|\\\]|\\end\{[^}]+\})\s*$/.test(joined)) return joined + "\n…";
    return joined + " …";
  }

  function processFoldSig(items) {
    return JSON.stringify(items.map(m => [m.id, m.at, m.kind, humanSenderName(m.from, m.fromId), m.text]));
  }

  function renderProcessFoldGroup(foldKey, items) {
    const fold = make("details", null, "process-fold");
    fold.dataset.processFold = foldKey;
    fold.dataset.foldSig = processFoldSig(items);
    const foldSet = roomOpenSet(expandedProcessFoldByRoom, ws);
    if (foldSet.has(foldKey)) fold.open = true;
    fold.ontoggle = () => {
      if (!fold.isConnected) return;
      if (fold.open) foldSet.add(foldKey);
      else foldSet.delete(foldKey);
    };
    fold.append(make("summary", "过程记录已收起（" + items.length + " 条） · 查看"));
    const box = make("div", null, "process-fold-list");
    for (const m of items) {
      const line = make("div", null, "process-fold-item");
      const ts = clock(m.at);
      if (ts) line.append(make("small", ts));
      if (m.kind !== "system" && m.fromId !== "system") {
        line.append(make("span", humanSenderName(m.from, m.fromId), "process-fold-who"));
      }
      line.append(make("span", String(m.text || "")));
      box.append(line);
    }
    fold.append(box);
    return fold;
  }

  function messageRenderSig(m, latestTargetedId) {
    const isSelfAnon = isSelfAnonMessage(m);
    const isMine = Boolean(m.self || m.fromId === "owner" || isSelfAnon);
    const from = isSelfAnon
      ? (cleanExposedUuid(m.anonymousAlias || m.from || "") || humanSenderName(m.from, m.fromId))
      : (isMine ? "机主" : humanSenderName(m.from, m.fromId));
    const senderMember = !isMine ? findMemberById(m.fromId, "", from) : null;
    const senderMuted = Boolean(!isMine && !isSelfAnon && senderMember && resolveLiveMember(senderMember)?.muted);
    const authorLabel = resolveMessageAuthorLabel(isMine, senderMember, from);
    const people = Array.isArray(m.targets) ? m.targets : [];
    const linked = m.replyTo ? messages.find(x => x.id === m.replyTo) : null;
    const linkedFrom = linked ? humanSenderName(linked.from, linked.fromId) : "";
    const linkedImg = Array.isArray(linked?.attachments)
      ? linked.attachments.find(a => a && a.kind === "image" && isSafeUploadUrl(a.url))
      : null;
    const liveParts = people.length
      ? people.map(t => {
          const p = (room?.participants || []).find(x => x.id === t.id);
          return p
            ? [p.id, p.active, p.busy, p.runState, p.phase, p.liveState, p.statusText, p.activityText, p.toolName, p.typicalReplySec]
            : [t.id];
        })
      : [];
    const hasWaitingHost = people.some(t => t && (t.status === "等待原会话接入" || t.deliveryState === "waiting_host"));
    const bgSig = hasWaitingHost ? [codexBgState.loaded, codexBgState.enabled, codexBgState.running, codexBgState.busy] : null;
    const activeWorkHit = m.nextWork
      ? Boolean((room?.activeWork || []).some(w => w.participantId === m.fromId && w.messageId === m.id))
      : false;
    return JSON.stringify([
      m.id, m.at, m.kind, m.from, authorLabel, m.fromId, isSelfAnon, senderMuted, m.title, m.text, m.detail || "", m.replyTo,
      linked ? [linkedFrom, String(linked.text || "").slice(0, 96), linkedImg?.url || ""] : null,
      m.needsHuman, m.milestone, m.broadcast,
      m.attachments || null,
      m.claimAnchors || null,
      m.staleCitations || null,
      m.threadSummary || null,
      (room?.participants?.length || 0) === 0,
      typeof activeThread !== "undefined" && activeThread
        ? [activeThread.rootMessageId, activeThread.messageIds.has(m.id), typeof threadPickMode !== "undefined" && threadPickMode]
        : null,
      m.nextWork || null, activeWorkHit,
      people.map(t => [t.id, humanSenderName(t.name, t.id), t.status, t.deliveryState, t.readConfirmed, t.at, t.ackSummary, t.reply, t.error]),
      m.id === latestTargetedId, liveParts, bgSig,
    ]);
  }

  function display(m, latestTargetedId = findLatestTargetedId()) {
    if (m.kind === "system") {
      const row = make("article", null, "msg system-msg");
      row.dataset.msgId = m.id || "";
      const txt = [clock(m.at), m.text].filter(Boolean).join(" · ");
      row.append(make("span", txt, "system-pill"));
      return row;
    }
    const isSelfAnon = isSelfAnonMessage(m);
    const isPublicCloak = isPublicCloakMessage(m);
    const isAnyAnon = isSelfAnon || isPublicCloak;
    const isMine = Boolean(m.self || m.fromId === "owner" || isSelfAnon);
    const row = make("article", null, "msg" + (isMine ? " mine" : "") + (isSelfAnon ? " is-self-anon" : "") + (m.needsHuman ? " needs-human" : ""));
    row.dataset.msgId = m.id || "";
    const from = isAnyAnon
      ? (cleanExposedUuid(m.anonymousAlias || m.from || "") || humanSenderName(m.from, m.fromId))
      : (isMine ? "机主" : humanSenderName(m.from, m.fromId));
    const senderMember = (!isMine && !isAnyAnon) ? findMemberById(m.fromId, "", from) : null;
    const authorLabel = resolveMessageAuthorLabel(isMine, senderMember, from);
    const senderHost = senderMember?.hostId || "";
    const senderInfo = hostInfo(senderHost);

    const senderLive = senderMember ? resolveLiveMember(senderMember) : null;
    const senderMuted = Boolean(!isMine && !isAnyAnon && senderLive?.muted);
    const avBtn = button(isPublicCloak ? "匿" : (isSelfAnon ? avatarText(from, "") : (isMine ? "我" : avatarText(from, senderHost))), () => {
      if (!isAnyAnon && senderLive) void openDirectView(senderLive, { messageId: m.id });
    }, "avatar-btn " + (isMine || isAnyAnon ? "" : senderInfo.cls));
    if (senderMuted) {
      updateAvatarMuteAppearance(avBtn, avatarText(from, senderHost), senderInfo.cls, true);
    }
    avBtn.disabled = isMine || isAnyAnon || !senderLive;
    avBtn.title = isSelfAnon
      ? ("你以「" + authorLabel + "」匿名发言（已对 AI 隐藏机主身份）")
      : (isPublicCloak
        ? ("公共匿名席发言（群内成员、机主及外部盲审共用）")
        : (isMine ? "机主本人" : ("查看 " + authorLabel + " 原会话上下文 · 右键头像快捷操作" + (senderMuted ? "（已静音）" : ""))));
    if (!isMine && !isAnyAnon && senderLive) {
      avBtn.oncontextmenu = e => openAvatarContextMenu(e, senderLive, { source: "feed", messageId: m.id });
    }

    const card = make("div", null, "grow");
    const header = make("div", null, "flex");
    const nameBtn = button(authorLabel, () => {
      if (!isAnyAnon && senderMember) void openDirectView(senderMember, { messageId: m.id });
    }, "msg-author");
    nameBtn.disabled = isMine || isAnyAnon || !senderMember;
    nameBtn.title = isSelfAnon
      ? ("你以「" + authorLabel + "」匿名发言（已对 AI 隐藏机主身份）")
      : (isPublicCloak
        ? ("公共匿名席发言（全员共用匿名马甲）")
        : (isMine ? "机主本人" : (authorLabel + (senderHost ? (" · " + senderInfo.label) : ""))));
    header.append(nameBtn);
    if (isSelfAnon) {
      header.append(make("span", "你（已对 AI 匿名）", "self-anon-tag"));
    } else if (isPublicCloak) {
      header.append(make("span", "公共匿名席", "self-anon-tag"));
    } else if (!isMine && senderHost && from.toLowerCase() !== senderInfo.short.toLowerCase()) {
      header.append(make("span", senderInfo.short, "host-pill " + senderInfo.cls));
    }
    if (m.needsHuman) header.append(make("span", "待你指示", "badge warn"));
    else if (m.milestone) header.append(make("span", "里程碑", "badge ok"));
    const msgAttachments = Array.isArray(m.attachments) ? m.attachments : [];
    const isAttachmentOnlyPlaceholder = msgAttachments.length > 0 && /^\[发送了\s*\d+\s*个附件：[^\]]*\]$/.test(String(m.text || "").trim());
    const msgVersionId = m.refVersionId || m.record?.version || "";
    const hasZeroMembers = (room?.participants?.length || 0) === 0;

    header.append(make("small", clock(m.at)), make("span", null, "grow"));
    const headActions = make("span", null, "msg-head-actions");
    if (m.needsHuman && !isMine && senderMember && room?.participants?.some(p => p.id === senderMember.id && p.canSend)) {
      headActions.append(button("回复指示", () => startReplyTo(m), "side-action-btn"));
    } else if (!isMine && senderMember && room?.participants?.some(p => p.id === senderMember.id && p.canSend)) {
      headActions.append(button("@Ta", () => insertMentionIntoComposer(room.participants.find(p => p.id === senderMember.id), true), "link small"));
    }
    headActions.append(button("回复", () => startReplyTo(m), "link small"));
    if (m.id && (visibleText(m.text) || msgAttachments.length) && typeof window.openThoughtTopic === "function") {
      const roomId = ws;
      const thoughtAttachments = msgAttachments
        .map((a, attIdx) => buildThoughtAttachmentPayload(a, { messageId: m.id, index: attIdx }))
        .filter(Boolean);
      const ask = button(hasZeroMembers ? "一起想想（免拉群）" : "一起想想", () => {
        if (ws !== roomId) return;
        openThoughtWithPayload({
          question: isAttachmentOnlyPlaceholder ? "" : (m.text || ""),
          messageId: m.id,
          versionId: msgVersionId ? String(msgVersionId) : "",
          attachments: thoughtAttachments,
        });
      }, "link small ask-thought");
      ask.setAttribute("aria-haspopup", "dialog");
      ask.setAttribute("aria-controls", "thoughtPanel");
      ask.title = "无需先拉群成员，直接带本条内容与原附件发起独立核对/讨论";
      headActions.append(ask);
    }
    header.append(headActions);
    card.append(header);

    if (m.replyTo) {
      const linked = messages.find(x => x.id === m.replyTo);
      const qBox = make("div", null, "quote-box");
      const linkedImg = Array.isArray(linked?.attachments)
        ? linked.attachments.find(a => a && a.kind === "image" && isSafeUploadUrl(a.url))
        : null;
      if (linkedImg) {
        const thumb = make("img", null, "quote-thumb");
        thumb.src = linkedImg.url;
        thumb.alt = linkedImg.name || "引用图片";
        thumb.loading = "lazy";
        qBox.append(thumb);
      }
      const linkedAuthor = linked ? humanSenderName(linked.from, linked.fromId) : "";
      const linkedRawText = linked ? String(linked.text || "") : "";
      const linkedSnippet = linkedRawText.length > 96 ? linkedRawText.slice(0, 96) + "…" : linkedRawText;
      qBox.append(make("span", linked ? ("回复 " + linkedAuthor + (linkedSnippet ? " · " + linkedSnippet : "")) :
        "回复较早消息", "quote-text"));
      if (!linked || linkedRawText.length > 96) {
        qBox.append(document.createTextNode(" "), button("查看被引原文", () => originalMessage(m.replyTo), "link small"));
      }
      card.append(qBox);
    }
    if (m.title && m.title !== m.text) card.append(make("div", m.title, "title"));
    if (!isAttachmentOnlyPlaceholder) {
      const rawText = String(m.text || "");
      const original = renderRichMessageBody(rawText, "body");
      if (shouldCollapseLongBody(rawText)) {
        const previewEl = renderRichMessageBody(extractConclusionPreview(rawText), "body rt-preview");
        const more = make("details", null, "fulltext-fold");
        more.dataset.fulltext = m.id;
        const fullSet = roomOpenSet(expandedFullTextByRoom, ws);
        if (fullSet.has(m.id)) more.open = true;
        const sumEl = make("summary", more.open ? "收起完整原文" : ("展开完整原文 · " + rawText.length + " 字"));
        previewEl.hidden = more.open;
        more.ontoggle = () => {
          if (!more.isConnected) return;
          if (more.open) fullSet.add(m.id);
          else fullSet.delete(m.id);
          previewEl.hidden = more.open;
          sumEl.textContent = more.open ? "收起完整原文" : ("展开完整原文 · " + rawText.length + " 字");
        };
        more.append(sumEl, original);
        card.append(previewEl, more);
      } else card.append(original);
    }

    if (typeof m.detail === "string" && m.detail.trim() && m.detail.trim() !== String(m.text || "").trim()) {
      const detailText = m.detail.trim();
      const techDetails = make("details", null, "tech-detail");
      techDetails.dataset.techDetail = m.id;
      const techSet = roomOpenSet(expandedTechDetailByRoom, ws);
      if (techSet.has(m.id)) techDetails.open = true;
      techDetails.ontoggle = () => {
        if (!techDetails.isConnected) return;
        if (techDetails.open) techSet.add(m.id);
        else techSet.delete(m.id);
      };
      techDetails.append(
        make("summary", "查看技术细节 · " + detailText.length + " 字"),
        make("div", detailText, "detail tech-detail-body"),
      );
      card.append(techDetails);
    }

    // Inline clickable image previews & file chips for message attachments (open in-place viewer modal)
    if (msgAttachments.length > 0) {
      const attWrap = make("div", null, "msg-attachments");
      for (let attIdx = 0; attIdx < msgAttachments.length; attIdx++) {
        const att = msgAttachments[attIdx];
        if (!att || typeof att !== "object") continue;
        const safeUrl = isSafeUploadUrl(att.url) ? att.url : "";
        const attName = String(att.name || "附件");
        if (att.kind === "image" && safeUrl) {
          const imgCard = make("div", null, "msg-img-card");
          const cardBtn = make("button", null, "msg-img-link");
          cardBtn.type = "button";
          cardBtn.title = attName + (att.size ? " (" + formatBytes(att.size) + ")" : "") + " · 点击原位查看大图或框选";
          cardBtn.onclick = () => openAttachmentViewer(att, { messageId: m.id, versionId: msgVersionId, index: attIdx });
          const img = make("img", null, "msg-img-preview");
          img.src = safeUrl;
          img.alt = attName;
          img.loading = "lazy";
          cardBtn.append(img);
          const metaRow = make("div", null, "msg-img-meta");
          const infoSpan = make("span", null, "msg-img-info");
          infoSpan.append(make("span", attName, "msg-img-cap"));
          if (att.size) infoSpan.append(make("span", formatBytes(att.size), "msg-img-size"));
          metaRow.append(infoSpan);
          if (m.id && typeof window.openThoughtTopic === "function") {
            const roomId = ws;
            const quickThoughtBtn = button("用此图一起想想", ev => {
              ev?.stopPropagation?.();
              if (ws !== roomId) return;
              const attRef = buildThoughtAttachmentPayload(att, { messageId: m.id, index: attIdx });
              if (!attRef) return;
              openThoughtWithPayload({
                question: "",
                messageId: m.id,
                versionId: msgVersionId ? String(msgVersionId) : "",
                attachments: [attRef],
              });
            }, "msg-img-thought");
            quickThoughtBtn.title = "直接带这张原图发起「一起想想」独立核对（无需先拉群）";
            metaRow.append(quickThoughtBtn);
          }
          imgCard.append(cardBtn, metaRow);
          attWrap.append(imgCard);
        } else {
          const ext = (attachmentExtOf(att) || "FILE").toUpperCase().slice(0, 6);
          const chip = make("button", null, "msg-file-chip");
          chip.type = "button";
          chip.title = attName + (att.size ? " (" + formatBytes(att.size) + ")" : "") + " · 点击原位查看";
          chip.onclick = () => openAttachmentViewer(att, { messageId: m.id, versionId: msgVersionId, index: attIdx });
          chip.append(
            make("span", ext, "msg-file-ext"),
            make("span", attName, "msg-file-name"),
            ...(att.size ? [make("small", formatBytes(att.size))] : []),
            make("span", safeUrl ? "查看" : "路径", "msg-file-hint"),
          );
          attWrap.append(chip);
        }
      }
      if (attWrap.childNodes.length) card.append(attWrap);
    }

    // Subtle inline provenance & citation-update indicators (never overwrites original text)
    const claimAnchors = Array.isArray(m.claimAnchors) ? m.claimAnchors : [];
    const staleCitations = Array.isArray(m.staleCitations) ? m.staleCitations : [];
    if (claimAnchors.length > 0 || staleCitations.length > 0) {
      const provRow = make("div", null, "msg-provenance-row");
      if (staleCitations.length > 0) {
        const staleBtn = button(
          staleCitations.length > 1 ? ("依据有更新 (" + staleCitations.length + ")") : "依据有更新",
          () => openStaleCitationsDialog(m),
          "stale-cite-badge",
        );
        staleBtn.title = "这条消息引用的原句已有更正或新证据，点击原位查看差异";
        provRow.append(staleBtn);
      }
      if (claimAnchors.length > 0) {
        const hasCorrected = claimAnchors.some(a => a.corrected);
        const evCnt = claimAnchors.reduce((s, a) => s + (Number(a.evidenceCount) || 0), 0);
        const disCnt = claimAnchors.reduce((s, a) => s + (Number(a.disputeCount) || 0), 0);
        const reqCnt = claimAnchors.reduce((s, a) => s + (Number(a.requirementChangeCount) || 0), 0);
        const imgRegCnt = claimAnchors.filter(a => a.kind === "image_region").length;
        const summaryParts = [];
        if (hasCorrected) summaryParts.push("作者已更正");
        if (evCnt > 0) summaryParts.push(evCnt + " 条证据");
        if (disCnt > 0) summaryParts.push(disCnt + " 条异议");
        if (reqCnt > 0) summaryParts.push(reqCnt + " 条要求变更");
        if (imgRegCnt > 0 && !summaryParts.length) summaryParts.push(imgRegCnt + " 处原图框选");
        if (!summaryParts.length) summaryParts.push(claimAnchors.length + " 处精确标注");
        const fold = make("details", null, "provenance-fold");
        fold.append(make("summary", summaryParts.join(" · ")));
        const cardList = make("div", null, "provenance-card-list");
        const noteLabel = {
          evidence: "补证据",
          dispute: "异议/反例",
          correction: "原作者更正",
          requirement_change: "要求变更",
        };
        for (const anc of claimAnchors) {
          const abox = make("div", null, "provenance-anchor-box");
          const head = make("div", null, "flex spread");
          const kindTxt = anc.kind === "image_region"
            ? ("原图框选" + (anc.region ? (" (" + Math.round(anc.region.x * 100) + "%, " + Math.round(anc.region.y * 100) + "%)") : ""))
            : "原句引用";
          head.append(
            make("strong", kindTxt + (anc.corrected ? " · 作者已更正" : "")),
            button("查受影响结论", () => void openAnchorAffectedDialog(anc.anchorId), "link small"),
          );
          abox.append(head);
          if (anc.quote || anc.caption) {
            abox.append(make("div", anc.quote || anc.caption, "provenance-quote"));
          }
          for (const n of Array.isArray(anc.notes) ? anc.notes : []) {
            const nCls = n.type === "correction" ? " is-correction"
              : n.type === "dispute" ? " is-dispute"
              : n.type === "requirement_change" ? " is-req" : "";
            const nrow = make("div", null, "provenance-note-row" + nCls);
            nrow.append(
              make("strong", (noteLabel[n.type] || n.type) + " · " + (n.actorName || "成员") + (n.at ? (" · " + clock(n.at)) : "")),
              make("span", n.text || ""),
            );
            abox.append(nrow);
          }
          cardList.append(abox);
        }
        fold.append(cardList);
        provRow.append(fold);
      }
      card.append(provRow);
    }

    if (m.nextWork && m.nextWork.scope && m.nextWork.scope !== "done") {
      const nw = m.nextWork;
      const isActive = Boolean((room?.activeWork || []).some(w => w.participantId === m.fromId && w.messageId === m.id));
      const scopeCls = nw.scope === "long" ? "is-long" : "is-medium";
      const box = make("div", null, "work-decl-box " + (isActive ? scopeCls : "is-done"));
      if (isActive) {
        box.append(
          make("span", null, "live-dot working"),
          make("span", nw.scopeLabel || (nw.scope === "long" ? "长程任务" : "中程任务"), "work-scope-pill " + scopeCls),
          make("span", "后续执行：" + (nw.task || ""), "live-reply-what"),
        );
        const sinceMs = Date.parse(nw.startedAt || m.at || "") || Date.now();
        const elapsedSec = Math.max(0, Math.floor((Date.now() - sinceMs) / 1000));
        const etaMin = Number(nw.etaMinutes || 0);
        const clk = make("span", formatWorkClock(elapsedSec, etaMin > 0 ? etaMin : NaN, nw.etaText || ""), "live-reply-eta");
        clk.dataset.liveSince = String(sinceMs);
        clk.dataset.liveKind = "work";
        if (etaMin > 0) clk.dataset.workEtaMin = String(etaMin);
        if (nw.etaText) clk.dataset.workEtaText = String(nw.etaText);
        box.append(clk);
      } else {
        box.append(make("span", "✓ 已完成声明：" + (nw.scopeLabel || "后续任务") + (nw.task ? (" · " + nw.task) : "")));
      }
      card.append(box);
    }

    // Single calm compact status summary line + expandable receipt details + quiet copy action
    const people = Array.isArray(m.targets) ? m.targets : [];
    const footer = make("div", null, "msg-footer");
    const footerMain = make("div", null, "msg-footer-main");
    const quietActions = make("div", null, "msg-quiet-actions");

    if (!people.length) {
      footerMain.append(make("span", "群内共享", "quiet-meta"));
    } else {
      const readList = people.filter(t => t.readConfirmed === true);
      const unreadList = people.filter(t => t.readConfirmed !== true);
      const repliedCount = readList.filter(t => t.status === "已回复").length;
      const failedCount = unreadList.filter(t => /失败/.test(t.status || "")).length;
      const details = make("details", null, "receipt-details");
      details.dataset.receipt = m.id;
      const receiptSet = roomOpenSet(expandedReceiptByRoom, ws);
      if (receiptSet.has(m.id)) {
        details.dataset.programmaticOpen = "1";
        details.open = true;
      }
      const sum = make("summary");
      const summaryText = "已读 " + readList.length + "/" + people.length +
        (repliedCount > 0 ? " · 已回 " + repliedCount : "") +
        (failedCount > 0 ? " · 失败 " + failedCount : "");
      const summaryRead = make("span", summaryText, "summary-read" + (readList.length === 0 ? " pending" : " is-read"));
      summaryRead.title = buildReceiptSummaryText(people) + "（已读后允许不回）";
      sum.append(summaryRead, make("span", "· 详情", "summary-expand-hint"));
      details.append(sum);
      details.ontoggle = () => {
        if (!details.isConnected) return;
        if (details.dataset.programmaticOpen === "1") {
          delete details.dataset.programmaticOpen;
          if (details.open) receiptSet.add(m.id);
          return;
        }
        if (details.open) receiptSet.add(m.id);
        else receiptSet.delete(m.id);
        if (!details.open) return;
        const feed = $("feed");
        const box = feed.getBoundingClientRect(), listBox = details.getBoundingClientRect();
        if (listBox.bottom > box.bottom)
          feed.scrollTop += Math.min(listBox.bottom - box.bottom + 6, listBox.top - box.top - 6);
      };
      details.append(make("small", "消息送入原会话上下文或打开本群时自动标为已读；已读后允许不回复，不自动催办。"));
      for (const t of people) {
        const item = make("div", null, "receipt-item" + (t.readConfirmed === true ? "" : " is-pending"));
        const head = make("div", null, "flex spread");
        const targetLabel = humanSenderName(t.name, t.id);
        head.append(make("strong", targetLabel + " · " + receiptLabel(t)), make("small", clock(t.at)));
        item.append(head);
        const bodyText = [t.status && "当前状态：" + t.status,
          t.ackSummary && "签收说明：" + t.ackSummary, t.reply && "回复摘录：" + t.reply, t.error && "原因：" + t.error].filter(Boolean).join("\n");
        if (bodyText) item.append(make("div", bodyText, "receipt-body"));
        const foot = make("div", null, "flex");
        const memberObj = findMemberById(t.id, "", targetLabel);
        if (memberObj) foot.append(button("查看原会话", () => void openDirectView(memberObj, { messageId: m.id }), "link small"));
        if (m.kind === "join" && !t.readConfirmed) {
          const cand = room?.candidates?.find(p => p.id === t.id);
          if (cand && t.status === "发送失败" && t.retryAllowed !== false) {
            foot.append(button("重新邀请", () => void openInviteConfirmWithContext(cand, true), "link small"));
            quietActions.append(button("重新邀请", () => void openInviteConfirmWithContext(cand, true), "link small"));
          } else if (t.error && t.status !== "发送失败") {
            foot.append(make("small", "邀请尚未确认，请先核对原件。"));
          }
        }
        if (foot.childNodes.length) item.append(foot);
        details.append(item);
      }
      footerMain.append(details);
    }

    if (m.id && m.kind !== "system") {
      if (activeThread && threadPickMode) {
        if (activeThread.messageIds.has(m.id)) {
          quietActions.append(make("span", "已在本线", "badge ok"));
        } else {
          quietActions.append(button("+ 放进本线", () => void includeMessageInActiveThread(m.id), "thread-pick-btn"));
        }
      } else if (activeThread && m.id !== activeThread.rootMessageId) {
        quietActions.append(button("移出本线", () => void excludeMessageFromActiveThread(m.id), "link small"));
      } else if (!activeThread) {
        const thBtn = button(
          m.threadSummary?.messageCount > 1 ? ("接着聊 (" + m.threadSummary.messageCount + ")") : "接着聊",
          () => void openThreadView(m.id),
          "link small",
        );
        thBtn.title = "仅看这条消息相关的轻量线索（不建新群、零唤醒）";
        quietActions.append(thBtn);
      }
      const markBtn = button("标注", () => openClaimNoteDialog(m), "link small");
      markBtn.title = "对本条原句记证据、提异议或更正（原句保持不变）";
      quietActions.append(markBtn);
    }
    quietActions.append(button("复制", async () => {
      const here = ws;
      try {
        await navigator.clipboard.writeText(m.text || "");
        if (here === ws) notify("已复制本条原文。");
      } catch {
        if (here === ws) notify("浏览器未能写入剪贴板，可展开原文后选择文字复制。");
      }
    }, "link small"));
    footer.append(footerMain, quietActions);
    card.append(footer);

    // Honest live status strip below targeted messages:
    // - Never fabricate ETA/countdown when waiting_host or !isWorking.
    // - Offer gentle inline "允许后台接收" when Codex is in waiting_host and background receive is not yet enabled.
    const msgAtMs = Date.parse(m.at || "") || 0;
    const isRecentMsg = msgAtMs > 0 && (Date.now() - msgAtMs) <= 2 * 60 * 60 * 1000;
    const showLiveStrip = people.length > 0 && (m.id === latestTargetedId || isRecentMsg);
    if (showLiveStrip) {
      const pendingPeople = people.filter(t => t && t.status !== "已回复" && t.status !== "已完成" && !/失败/.test(t.status || ""));
      const visiblePending = [];
      for (const t of pendingPeople) {
        const liveP = (room?.participants || []).find(p => p.id === t.id) || null;
        const isWaitingHost = t.status === "等待原会话接入" || t.deliveryState === "waiting_host";
        const isUnconfirmed = t.status === "未确认" || t.deliveryState === "unconfirmed";
        const isQueued = t.status === "已排队" || isWaitingHost || isUnconfirmed;
        const isWorking = Boolean(liveP?.busy);
        const isWaitingOwner = liveP?.liveState === "waiting";
        if (m.id !== latestTargetedId && !isWorking && !isWaitingOwner && !isQueued) continue;
        visiblePending.push({ t, liveP, isWaitingHost, isUnconfirmed, isQueued, isWorking, isWaitingOwner });
      }
      if (visiblePending.length > 0) {
        const buildLiveStatusRow = ({ t, liveP, isWaitingHost, isUnconfirmed, isQueued, isWorking, isWaitingOwner }) => {
          const rowCls = (isWaitingOwner || isWaitingHost)
            ? "live-reply-item is-waiting"
            : (isWorking ? "live-reply-item is-working" : "live-reply-item is-idle");
          const dotCls = (isWaitingOwner || isWaitingHost)
            ? "live-dot waiting"
            : (isWorking ? "live-dot working" : "live-dot idle");
          const item = make("div", null, rowCls);
          item.append(make("span", null, dotCls));
          item.append(make("span", shortMemberName(t), "live-reply-who"));
          let whatText = "";
          if (isWaitingOwner) {
            whatText = "停下来等你指示（请直接点上方「回复指示」）";
          } else if (isWaitingHost) {
            whatText = isWorking
              ? "对方正在忙 · 已发群里，尚未送进对方会话"
              : "已发群里，尚未送进对方会话";
          } else if (isWorking) {
            const rawAct = (liveP?.activityText && liveP.activityText !== "待命中")
              ? liveP.activityText
              : ((liveP?.statusText && liveP.statusText !== "待命中") ? liveP.statusText : "正在深度思考");
            const act = rawAct;
            const selfDescriptive = /^(?:正在|后台|模型|\[)/.test(act);
            whatText = isUnconfirmed
              ? ("正在忙（" + act + "），交接待确认")
              : isQueued
                ? ("正在忙（" + act + "），你的消息已排队")
                : (selfDescriptive ? act : ("正在干活：" + act));
          } else if (isUnconfirmed) {
            whatText = "交接待确认（已发出未收回包，不重复投递）";
          } else if (isQueued) {
            whatText = "已排队，等待对方接手";
          } else if (t.readConfirmed) {
            const confirmedIdle = liveP?.runState === "RUN_STATE_IDLE";
            whatText = confirmedIdle
              ? "已读 · 当前待命中（如需继续可再 @Ta）"
              : "已读 · 等待对方响应或状态回传";
          } else {
            whatText = liveP?.activityText || "在线等待接手";
          }
          item.append(make("span", whatText, "live-reply-what"));
          const targetHost = liveP?.hostId || findMemberById(t.id, "", t.name)?.hostId || "";
          const isCodexTarget = targetHost === "codex" || /codex/i.test(String(t.name || ""));
          if (isWaitingHost && isCodexTarget) {
            if (codexBgState.loaded && codexBgState.enabled !== true) {
              const enableBtn = button(codexBgState.busy ? "开启中…" : "允许后台接收", () => void enableCodexBackgroundReceive(), "bg-receive-btn");
              enableBtn.disabled = codexBgState.busy;
              item.append(enableBtn);
            } else if (codexBgState.enabled && !codexBgState.running) {
              item.append(make("span", "已开启后台接收，下次重开 Codex 自动生效", "bg-receive-note"));
            }
          } else if (isWorking && !isWaitingHost && msgAtMs > 0) {
            const elapsedSec = Math.max(0, Math.floor((Date.now() - msgAtMs) / 1000));
            const etaEl = make("span", formatEtaHint(liveP, elapsedSec, isQueued), "live-reply-eta");
            etaEl.dataset.liveSince = String(msgAtMs);
            if (liveP?.typicalReplySec) etaEl.dataset.typicalSec = String(liveP.typicalReplySec);
            if (isQueued) etaEl.dataset.liveQueued = "1";
            item.append(etaEl);
          } else if (!isWaitingHost && liveP?.lastActiveAt) {
            const idleSec = Math.max(0, Math.floor((Date.now() - (Date.parse(liveP.lastActiveAt) || Date.now())) / 1000));
            item.append(make("span", idleSec < 60 ? "刚刚活跃" : (formatDurationCn(idleSec) + "前活跃"), "live-reply-eta"));
          }
          return item;
        };
        const liveStrip = make("div", null, "live-reply-strip");
        for (const entry of visiblePending.slice(0, 4)) {
          liveStrip.append(buildLiveStatusRow(entry));
        }
        if (visiblePending.length > 4) {
          const overflowEntries = visiblePending.slice(4);
          const more = make("details", null, "live-reply-more");
          more.dataset.liveMore = m.id;
          const liveMoreSet = roomOpenSet(expandedLiveMoreByRoom, ws);
          if (liveMoreSet.has(m.id)) more.open = true;
          more.ontoggle = () => {
            if (!more.isConnected) return;
            if (more.open) liveMoreSet.add(m.id);
            else liveMoreSet.delete(m.id);
          };
          more.append(make("summary", "另有 " + overflowEntries.length + " 人…"));
          const moreList = make("div", null, "live-reply-more-list");
          for (const entry of overflowEntries) {
            moreList.append(buildLiveStatusRow(entry));
          }
          more.append(moreList);
          liveStrip.append(more);
        }
        card.append(liveStrip);
      }
    }
    row.append(avBtn, card);
    row.dataset.msgSig = messageRenderSig(m, latestTargetedId);
    return row;
  }

  function jumpToRoomMessage(messageId) {
    if (!messageId) return;
    const node = Array.from($("list").children).find(el => el.dataset?.msgId === messageId);
    if (node) {
      node.scrollIntoView({ block: "center" });
      node.classList.add("flash-highlight");
      setTimeout(() => node.classList.remove("flash-highlight"), 1800);
    } else {
      void originalMessage(messageId);
    }
  }

  async function requestThreeLineCatchup() {
    if (!ws || !room || !$("catchupBar")) return;
    const bar = $("catchupBar");
    bar.hidden = false;
    bar.replaceChildren(make("small", "正在提炼本群最多 3 句关键进展…"));
    try {
      const res = await fetch("/api/exoskeleton/room/catchup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: ws, useFlash: false }),
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) throw Error(data.error || "暂时无法生成速览。");
      const bullets = Array.isArray(data.bullets) ? data.bullets : [];
      bar.replaceChildren();
      const head = make("div", null, "flex spread");
      head.append(make("strong", "本群三句速览（点击条目直达原话）"), button("收起", () => { bar.hidden = true; }, "link small"));
      bar.append(head);
      if (!bullets.length) {
        bar.append(make("small", "当前还没有新的关键决定、阻塞或成果可提炼。"));
        return;
      }
      const kindMap = { decision: "拍板", blocker: "阻塞", deliverable: "成果", update: "进展" };
      for (const b of bullets) {
        const item = button("", () => jumpToRoomMessage(b.targetMessageId), "catchup-item");
        item.append(make("span", kindMap[b.kind] || "进展", "badge " + (b.kind === "blocker" ? "warn" : "ok")), make("span", b.text || ""));
        bar.append(item);
      }
    } catch (e) {
      bar.replaceChildren();
      const head = make("div", null, "flex spread");
      head.append(make("small", "速览生成失败：" + humanizeNetworkError(e, "请稍后重试")), button("关闭", () => { bar.hidden = true; }, "link small"));
      bar.append(head);
    }
  }

  function render() {
    syncDomOpenStatesToMemory();
    const listEl = $("list");
    const existingById = new Map();
    const existingFoldByKey = new Map();
    for (const child of Array.from(listEl.children)) {
      const id = child.dataset?.msgId;
      if (id && !existingById.has(id)) existingById.set(id, child);
      const fk = child.dataset?.processFold;
      if (fk && !existingFoldByKey.has(fk)) existingFoldByKey.set(fk, child);
    }
    const latestTargetedId = findLatestTargetedId();
    const visibleMessages = (activeThread && !threadPickMode)
      ? (() => {
          const liveMap = new Map(messages.map(m => [m.id, m]));
          const ordered = [];
          const seen = new Set();
          for (const tm of activeThread.messages || []) {
            const pick = liveMap.get(tm.id) || tm;
            if (pick?.id && !seen.has(pick.id)) { seen.add(pick.id); ordered.push(pick); }
          }
          for (const m of messages) {
            if (activeThread.messageIds.has(m.id) && !seen.has(m.id)) { seen.add(m.id); ordered.push(m); }
          }
          return ordered;
        })()
      : messages;
    const segments = [];
    let pendingNoise = [];
    const flushNoise = () => {
      if (!pendingNoise.length) return;
      const key = "fold:" + (pendingNoise[0].id || String(segments.length));
      segments.push({ type: "fold", key, items: pendingNoise });
      pendingNoise = [];
    };
    for (const m of visibleMessages) {
      if (!activeThread && isProcessNoiseMessage(m)) {
        pendingNoise.push(m);
      } else {
        flushNoise();
        segments.push({ type: "msg", m });
      }
    }
    flushNoise();

    const wantedNodes = new Set();
    const orderedNodes = [];
    for (const seg of segments) {
      if (seg.type === "fold") {
        const nextFoldSig = processFoldSig(seg.items);
        const prevFold = existingFoldByKey.get(seg.key);
        if (prevFold && prevFold.dataset?.foldSig === nextFoldSig) {
          wantedNodes.add(prevFold);
          orderedNodes.push(prevFold);
        } else {
          const freshFold = renderProcessFoldGroup(seg.key, seg.items);
          if (prevFold && prevFold.parentNode === listEl) prevFold.replaceWith(freshFold);
          wantedNodes.add(freshFold);
          orderedNodes.push(freshFold);
        }
        continue;
      }
      const m = seg.m;
      const nextSig = messageRenderSig(m, latestTargetedId);
      const prevNode = existingById.get(m.id);
      if (prevNode && prevNode.dataset?.msgSig === nextSig) {
        wantedNodes.add(prevNode);
        orderedNodes.push(prevNode);
      } else {
        const fresh = display(m, latestTargetedId);
        if (prevNode && prevNode.parentNode === listEl) {
          prevNode.replaceWith(fresh);
        }
        wantedNodes.add(fresh);
        orderedNodes.push(fresh);
      }
    }
    // Remove stale nodes not present in current messages
    for (const child of Array.from(listEl.children)) {
      if (!wantedNodes.has(child)) child.remove();
    }
    // Reconcile ordering without detaching already-in-place nodes (preserves scroll, selection & <details open>)
    let cursorNode = listEl.firstChild;
    for (const node of orderedNodes) {
      if (node === cursorNode) {
        cursorNode = cursorNode.nextSibling;
      } else {
        listEl.insertBefore(node, cursorNode);
      }
    }
    $("empty").replaceChildren();
    if (room && !messages.length) {
      $("empty").append(make("p", "这里还没有消息，可发布第一条群内讨论。"));
      if (room.candidates?.length) {
        $("empty").append(button("拉人进群（自动同步本群上下文）", () => choose(true), "invite-btn"));
      }
    }
    $("title").textContent = groupTitle(room);
    const totalCnt = (room.participants || []).length;
    const activeCnt = (room?.participants || []).filter(p => p.active).length;
    const mutedCnt = (room?.participants || []).filter(p => p.muted).length;
    const pillParts = [
      (directoryWarning() ? "可见 " : "") + totalCnt + " 人",
      activeCnt > 0 ? activeCnt + " 活跃" : "",
      mutedCnt > 0 ? mutedCnt + " 静音" : "",
      room.pendingInvitations?.length ? room.pendingInvitations.length + " 待核实" : "",
    ].filter(Boolean);
    $("summary").textContent = pillParts.join(" · ");
    $("summary").title = "本群共 " + totalCnt + " 位成员（" + activeCnt + " 位活跃" +
      (mutedCnt > 0 ? "，" + mutedCnt + " 位已静音" : "") + "），点击管理成员";
    $("clock").textContent = "更新于 " + new Date().toLocaleTimeString("zh-CN", { hour12: false });
    lastSyncAt = Date.now();
    renderThreadFilterBar();
    renderActiveWorkBar();
    showGroups();
    if (directTarget) renderDirectView();
    scheduleLiveClockTick();
  }

  async function read(older = false, message = "", quiet = false, refreshProjects = false, forceBottom = false, opts = {}) {
    const postSendSync = Boolean(opts?.postSendSync);
    if (!ws || busy) return;
    if ($("thoughtPanel")?.open) {
      // Deep links should not mark a hidden room's messages as read.
      sseDirty = true;
      if (refreshProjects) sseDirtyProjects = true;
      return;
    }
    if (pending) {
      if (quiet) return;
      try { readAbortController?.abort(); } catch { /* ignore */ }
      readAbortController = null;
    }
    const seq = ++era;
    const ac = typeof AbortController === "function" ? new AbortController() : null;
    readAbortController = ac;
    const reqSignal = ac ? ac.signal : null;
    pending = true;
    pendingBlocking = !(quiet && room);
    if (!quiet) notify(message);
    const feed = $("feed");
    composer();
    try {
      if (refreshProjects) {
        const available = await fetchProjectsList(reqSignal);
        if (seq !== era || reqSignal?.aborted) return;
        groups = roomList(available);
        if (!groups.some(g => sameWs(g.workspaceDir, ws))) {
          change("");
          notify("原群聊已不在项目列表中。请重新选择，当前页面保留原群草稿。");
          return;
        }
        showGroups();
      }
      const data = await request({ action: "history", workspaceDir: ws, ...(older ? { cursor } : {}) }, reqSignal);
      if (seq !== era || reqSignal?.aborted) return;
      if (!sameWs(data.workspaceDir, ws) || !Array.isArray(data.messages)) throw Error("无法核对当前群聊。");
      clearConnectionErrorNotice();
      // A receipt can change after the open message has rolled off the latest page.
      // On room events refresh just that visible original, never poll the backlog.
      let receiptChanged = false;
      if (!older && !forceBottom && refreshProjects && messages.length) {
        const pinnedId = captureReadAnchor(feed)?.msgId;
        const pinned = pinnedId && !data.messages.some(m => m.id === pinnedId)
          ? messages.find(m => m.id === pinnedId) : null;
        if (pinned?.targets?.some(t => !t.readConfirmed)) {
          const original = await request({ action: "history", workspaceDir: ws, messageId: pinnedId }, reqSignal)
            .catch(() => null);
          if (seq !== era || reqSignal?.aborted) return;
          const fresh = original?.messages?.[0];
          if (fresh?.id === pinnedId && Array.isArray(fresh.targets) &&
              JSON.stringify(fresh.targets) !== JSON.stringify(pinned.targets)) {
            messages = messages.map(m => m === pinned ? { ...m, targets: fresh.targets } : m);
            receiptChanged = true;
          }
        }
      }
      const oldHeight = feed.scrollHeight;
      const prevScrollTop = feed.scrollTop;
      const hadPrevMessages = messages.length > 0;
      const prevMsgIds = hadPrevMessages ? new Set(messages.map(m => m.id)) : new Set();
      const anchor = hadPrevMessages ? captureReadAnchor(feed) : null;
      const hasOpenDetails = Boolean(feed.querySelector("details[data-fulltext][open], details[data-receipt][open]"));
      const hasTextSelection = Boolean(typeof getSelection === "function" && String(getSelection()?.toString() || "").trim());
      const atBottomNow = isFeedAtBottom(feed, FEED_BOTTOM_THRESHOLD);
      const canAutoFollow = autoFollowBottom && atBottomNow && !hasOpenDetails && !hasTextSelection;
      let addedTailCount = 0;
      if (older) {
        if (data.directoryWarning || data.directoryComplete === false)
          room = { ...room, directoryComplete: false, directoryWarning: data.directoryWarning };
        const ids = new Set(messages.map(m => m.id));
        const added = data.messages.filter(m => !ids.has(m.id));
        if (added.length) loadedOlderPrefix = true;
        messages = [...added, ...messages];
        cursor = data.nextCursor;
      } else {
        const latestSig = JSON.stringify(data);
        if (quiet && !receiptChanged && lastRoomSnapshotSig === latestSig) { lastSyncAt = Date.now(); return; }
        lastRoomSnapshotSig = latestSig;
        const sameActiveRoom = Boolean(room && sameWs(room.workspaceDir, data.workspaceDir) && messages.length > 0);
        room = data;
        refreshSelectedRecipientRefs();
        if (sameActiveRoom && data.messages.length > 0) {
          let tailMessages = data.messages.slice();
          let bridgeCursor = data.nextCursor || null;
          let tailIds = new Set(tailMessages.map(m => m.id));
          let overlapIdx = messages.findIndex(m => tailIds.has(m.id));
          // When more than one page of new messages arrived at once (zero overlap),
          // walk backward along nextCursor until we intersect the already-loaded range
          // so neither expanded older messages nor intermediate gap messages are lost.
          let bridgeSteps = 0;
          while (overlapIdx === -1 && bridgeCursor && bridgeSteps < 12) {
            const bridgePage = await request({ action: "history", workspaceDir: ws, cursor: bridgeCursor }, reqSignal);
            if (seq !== era || reqSignal?.aborted) return;
            if (!sameWs(bridgePage.workspaceDir, ws) || !Array.isArray(bridgePage.messages) || !bridgePage.messages.length) break;
            const seenTail = new Set(tailMessages.map(m => m.id));
            const olderBatch = bridgePage.messages.filter(m => !seenTail.has(m.id));
            if (!olderBatch.length) break;
            tailMessages = [...olderBatch, ...tailMessages];
            tailIds = new Set(tailMessages.map(m => m.id));
            overlapIdx = messages.findIndex(m => tailIds.has(m.id));
            bridgeCursor = bridgePage.nextCursor || null;
            bridgeSteps++;
          }
          if (overlapIdx > 0) {
            const prefix = messages.slice(0, overlapIdx).filter(m => !tailIds.has(m.id));
            messages = [...prefix, ...tailMessages];
            loadedOlderPrefix = true;
          } else if (overlapIdx === 0) {
            messages = tailMessages;
            if (!loadedOlderPrefix) cursor = bridgeCursor;
          } else {
            const prefix = messages.filter(m => !tailIds.has(m.id));
            messages = [...prefix, ...tailMessages];
            loadedOlderPrefix = true;
          }
          addedTailCount = tailMessages.filter(m => m?.id && !prevMsgIds.has(m.id) && !isProcessNoiseMessage(m)).length;
        } else {
          messages = data.messages;
          cursor = data.nextCursor;
        }
        contextCache.delete(ws);
      }
      if (activeThread && ws && !older) {
        try {
          const refreshedThread = await request({ action: "thread_view", workspaceDir: ws, rootMessageId: activeThread.rootMessageId }, reqSignal);
          if (seq === era && !reqSignal?.aborted) {
            if (refreshedThread?.ok) {
              activeThread = {
                rootMessageId: refreshedThread.rootMessageId,
                threadId: refreshedThread.threadId,
                title: refreshedThread.title || "",
                messageIds: new Set(Array.isArray(refreshedThread.messageIds) ? refreshedThread.messageIds : []),
                origins: refreshedThread.origins || {},
                messages: Array.isArray(refreshedThread.messages) ? refreshedThread.messages : [],
                error: "",
              };
            } else {
              activeThread = { ...activeThread, error: refreshedThread?.error || "线索刷新失败" };
            }
          }
        } catch (threadErr) {
          if (seq === era && !reqSignal?.aborted && threadErr?.name !== "AbortError") {
            activeThread = { ...activeThread, error: humanizeNetworkError(threadErr, "线索刷新失败") };
          }
        }
      }
      render(); composer();
      if (!older && pendingHotRestore && sameWs(pendingHotRestore.ws, ws)) {
        const restore = pendingHotRestore;
        pendingHotRestore = null;
        autoFollowBottom = Boolean(restore.autoFollowBottom);
        if (autoFollowBottom) {
          clearNewMessagesPill();
          scrollFeedToBottom(feed);
        } else if (!restore.anchor || !restoreReadAnchor(feed, restore.anchor)) {
          adjustFeedScrollTop(feed, restore.scrollTop);
        }
      } else if (older) {
        if (!restoreReadAnchor(feed, anchor)) adjustFeedScrollTop(feed, feed.scrollTop + (feed.scrollHeight - oldHeight));
      } else if (!hadPrevMessages || forceBottom) {
        autoFollowBottom = true;
        clearNewMessagesPill();
        scrollFeedToBottom(feed);
      } else if (canAutoFollow) {
        clearNewMessagesPill();
        scrollFeedToBottom(feed);
      } else {
        autoFollowBottom = false;
        if (!restoreReadAnchor(feed, anchor)) adjustFeedScrollTop(feed, prevScrollTop);
        if (addedTailCount > 0) {
          unreadNewMsgCount += addedTailCount;
          updateNewMessagesPill();
        }
      }
    } catch (e) {
      if (seq !== era || reqSignal?.aborted) return;
      // Never taint a just-succeeded send with a transient background reconciliation failure.
      if (postSendSync) {
        if (postSendRetryTimer) clearTimeout(postSendRetryTimer);
        postSendRetryTimer = setTimeout(() => {
          postSendRetryTimer = null;
          if (ws && !busy && !pending) void read(false, "", true, true, false);
        }, 2500);
        return;
      }
      if (e?.isConnectionLost || isTransientNetworkError(e)) {
        showConnectionLostNotice();
      } else {
        notify([message, humanizeNetworkError(e, "暂时无法读取最新群消息，请点击重连。")].filter(Boolean).join(" "), {
          actionLabel: "重新连接",
          onAction: reconnectToHub,
          isConnectionError: true,
        });
      }
      if (!room) $("empty").textContent = "尚未取得本群消息，请点击上方「重新连接」。";
    } finally {
      if (readAbortController === ac) readAbortController = null;
      if (seq === era) { pending = false; pendingBlocking = false; composer(); flushDeferredLiveSync(); }
    }
  }

  function change(id) {
    if (busy) return;
    try { readAbortController?.abort(); } catch { /* ignore */ }
    readAbortController = null;
    ++era; pending = false; pendingBlocking = false;
    if (ws) { syncCurrentDraftSnapshot(false); syncDomOpenStatesToMemory(); }
    const matchedGroup = groups.find(g => sameWs(g.workspaceDir, id));
    ws = matchedGroup ? matchedGroup.workspaceDir : "";
    const saved = ws ? readRoomDraft(ws) : null;
    targets = saved?.targets || [];
    tempExcludedIds.clear();
    activeThread = null;
    threadPickMode = false;
    closeAllPopovers();
    manualTargets = Array.isArray(saved?.manualTargets) ? saved.manualTargets.slice() : [];
    boundMentions = Array.isArray(saved?.boundMentions) ? saved.boundMentions.slice() : [];
    textBoundMentionIds.clear();
    autoInsertedMentionTags.clear();
    hideUnknownMentionNotice();
    selectedRefs = saved?.selectedRefs;
    reply = saved?.reply || null;
    replySilent = Boolean(saved?.replySilent);
    const hotRoomMatch = pendingHotRestore && sameWs(pendingHotRestore.ws, ws) ? pendingHotRestore : null;
    defaultSendMode = saved?.defaultSendMode === "silent" ? "silent" : (hotRoomMatch?.defaultSendMode === "silent" ? "silent" : "all");
    anonymousMode = Boolean(saved?.anonymousMode || hotRoomMatch?.anonymousMode);
    if (ws && !pendingAttachmentsByRoom.has(normWsKey(ws)) && Array.isArray(saved?.attachments) && saved.attachments.length) {
      setRoomAttachments(ws, saved.attachments);
    }
    pickInsertedSpan = null;
    closeMentionPopup();
    closeAllPopovers();
    $("text").value = saved?.text || "";
    if ($("mode")) $("mode").value = saved?.mode || defaultSendMode;
    autoGrowTextarea();
    bindRemoteDraftForCurrentRoom();
    room = null; messages = []; cursor = null; lastRoomSnapshotSig = ""; loadedOlderPrefix = false; autoFollowBottom = true; lastFeedScrollTop = 0; clearNewMessagesPill(); notify("");
    if ($("dialog").open) $("dialog").close();
    $("list").replaceChildren();
    if ($("catchupBar")) { $("catchupBar").hidden = true; $("catchupBar").replaceChildren(); }
    if ($("workStatusBar")) { $("workStatusBar").hidden = true; $("workStatusBar").replaceChildren(); }
    $("clock").textContent = "";
    $("summary").textContent = "";
    $("empty").textContent = ws ? "正在读取群聊…" : "请先从左侧列表选择「全部活跃大群」或任一项目群。";
    $("title").textContent = ws ? groupTitle(groups.find(p => sameWs(p.workspaceDir, ws))) : "选择群聊";
    $("viewBadge").textContent = ws === "@all" ? "全部活跃大群" : isCustomWs(ws) ? "自建群聊" : (ws ? "项目群聊" : "群聊与原会话双视图");
    if (ws) url.searchParams.set("workspaceDir", ws);
    else url.searchParams.delete("workspaceDir");
    url.hash = location.hash || "";
    history.replaceState(history.state, "", url);
    syncTopLinks();
    showGroups(); composer();
    if (ws) void read();
  }

  function modal(title, text, ok, onConfirm, opts = {}) {
    ++modalSequence;
    $("caption").textContent = title;
    $("cancel").textContent = ok || opts.isInvite ? "取消" : "关闭";
    $("explain").textContent = text;
    $("contextPreview").hidden = !opts.showContext;
    if (!opts.showContext) $("contextPreview").replaceChildren();
    $("dialogFilters").replaceChildren();
    $("dialogFilters").hidden = !opts.showFilters;
    $("people").replaceChildren();
    $("confirm").hidden = !ok;
    $("confirm").textContent = ok || "";
    $("confirm").onclick = () => { $("dialog").close(); onConfirm?.(); };
    $("dialog").onclose = () => { notifyParentDraftDirty(); };
    if (!$("dialog").open) $("dialog").showModal();
    notifyParentDraftDirty();
    return modalSequence;
  }

  async function populateContextPreview(targetWs, seq) {
    const box = $("contextPreview");
    box.hidden = false;
    box.replaceChildren(
      make("h4", "加入即自动同步本群上下文摘要（无需人工重复解释）"),
      make("small", "系统会自动整理本群当前方向、关键决定与最近交流随邀请投递。正在读取本次入群上下文预览…")
    );
    try {
      let ctx = contextCache.get(targetWs);
      if (!ctx) {
        const res = await request({ action: "context", workspaceDir: targetWs });
        ctx = res.context || "";
        if (ctx) contextCache.set(targetWs, ctx);
      }
      if (!$("dialog").open || seq !== modalSequence || targetWs !== ws) return;
      box.replaceChildren();
      const head = make("div", null, "flex spread");
      head.append(make("h4", "加入即自动同步本群上下文摘要"), make("span", ctx.length + " 字快照", "badge ok"));
      box.append(head);
      box.append(make("small", "包含当前方向、关键决定与最近交流，新成员入群即可直接接班，无需人工重复解释。"));
      const excerpt = ctx.split(/\n{2,}/).slice(0, 4).join("\n\n").slice(0, 480);
      box.append(make("div", excerpt + (ctx.length > excerpt.length ? "\n…" : ""), "ctx-excerpt"));
      if (ctx.length > excerpt.length) {
        const more = make("details");
        more.append(make("summary", "展开查看完整入群同步上下文"), make("div", ctx, "ctx-full"));
        box.append(more);
      }
    } catch (e) {
      if (!$("dialog").open || seq !== modalSequence || targetWs !== ws) return;
      box.replaceChildren(
        make("h4", "加入即自动同步本群上下文摘要"),
        make("small", "当前方向、关键决定与最近交流会在确认入群时自动同步送达（预览读取暂未返回：" + (e.message || "稍后重试") + "）。")
      );
    }
  }

  function hasRecipientRefs() {
    // Check the entire roster, even when the only selected row has lost its marker.
    return room?.recipientRefsSupported === true ||
      [...(room?.participants || []), ...(room?.candidates || [])].some(p => Object.hasOwn(p, "recipientRef"));
  }
  function pinRecipients(people) {
    if (!hasRecipientRefs()) return {};
    if (people.some(p => typeof p.recipientRef !== "string" || !/^[a-f0-9]{32}$/.test(p.recipientRef))) {
      notify("所选成员的收件信息不完整，未投递。请刷新后重新选择，草稿已保留。");
      return null;
    }
    return { recipientRefs: Object.fromEntries(people.map(p => [p.id, p.recipientRef])) };
  }

  function openInviteConfirmWithContext(p, retry = false) {
    if (busy || pending || !room?.candidates?.some(person => person.id === p.id)) return;
    const pinned = pinRecipients([p]);
    if (!pinned) { if ($("dialog").open) $("dialog").close(); return; }
    const info = hostInfo(p.hostId);
    const seq = modal(
      retry ? "确认重新拉入本群" : "确认拉人进群",
      (retry ? "上次投递失败，原记录会保留，本次将另发一封邀请。\n" : "") +
      "将邀请 " + label(p) + "（" + info.short + " · " + (p.active ? "活跃" : "闲置") + "）加入「" + groupTitle(room) + "」。\n" +
      "将通过既有入群接口同步下方本群上下文到该原会话，可能消耗对应软件订阅额度；入群与对方签收分开记录。",
      "确认拉入并同步上下文",
      () => write({ action: "join", participantId: p.id, ...pinned }),
      { isInvite: true, showContext: true }
    );
    void populateContextPreview(ws, seq);
  }

  function choose(invite) {
    if (!room || busy) return;
    const pool = invite ? (room.candidates || []) : targetable();
    const selection = new Set(recipients(targets).filter(p => p.recipientRef === selectedRefs?.[p.id]).map(p => p.id));
    let stateFilter = "all";
    const seq = modal(
      invite ? "拉人进群（含不活跃/闲置会话）" : "选择 @ 点名对象",
      invite ? "选择任意活跃或闲置的原会话加入本群。拉入后系统会自动同步本群上下文摘要，无需人工重复解释。" :
        "点名只会向选中的原会话投递。若只想在群内留记录不打扰，请选择「仅写入讨论」。",
      invite ? "" : "确定点名",
      () => {
        const chosen = pool.filter(p => selection.has(p.id));
        const pinned = pinRecipients(chosen);
        manualTargets = pinned ? chosen.map(p => p.id) : [];
        boundMentions = [];
        textBoundMentionIds.clear();
        targets = pinned ? chosen.map(p => p.id) : [];
        selectedRefs = pinned?.recipientRefs;
        if ($("mode")) $("mode").value = targets.length ? "target" : defaultSendMode;
        syncCurrentDraftSnapshot();
        composer();
      },
      { isInvite: invite, showContext: invite, showFilters: invite && pool.length > 0 }
    );
    if (invite) void populateContextPreview(ws, seq);

    function renderPool() {
      $("people").replaceChildren();
      const filtered = invite && stateFilter !== "all"
        ? pool.filter(p => stateFilter === "active" ? p.active : !p.active)
        : pool;
      if (!filtered.length) {
        $("people").append(make("p", invite
          ? (pool.length ? "当前筛选条件下没有候选会话。" : "暂无可拉入的其他会话，可点刷新重新发现本机活跃与闲置会话。")
          : "本群暂时没有可点名投递的会话。"));
        return;
      }
      for (const p of filtered) {
        const info = hostInfo(p.hostId);
        const row = make(invite ? "div" : "label", null, "person");
        const box = make("div", null, "grow");
        const titleLine = make("div", null, "flex");
        titleLine.append(make("span", info.short, "host-pill " + info.cls), make("strong", label(p)));
        const sub = make("div", [p.projectName && "原项目：" + p.projectName, p.active ? "活跃会话" : "闲置/沉睡会话"].filter(Boolean).join(" · "), "small");
        box.append(titleLine, sub);
        if (invite) {
          row.append(box, button("拉入本群", () => openInviteConfirmWithContext(p, false), "invite-btn"));
        } else {
          const input = make("input"); input.type = "checkbox"; input.checked = selection.has(p.id);
          input.onchange = () => input.checked ? selection.add(p.id) : selection.delete(p.id);
          row.append(input, box);
        }
        $("people").append(row);
      }
    }

    if (invite && pool.length > 0) {
      const activeCnt = pool.filter(p => p.active).length;
      const idleCnt = pool.length - activeCnt;
      const tabs = [
        ["all", "全部 (" + pool.length + ")"],
        ["active", "活跃 (" + activeCnt + ")"],
        ["idle", "闲置 (" + idleCnt + ")"],
      ];
      for (const [key, text] of tabs) {
        const b = button(text, () => {
          stateFilter = key;
          for (const btn of $("dialogFilters").querySelectorAll("button"))
            btn.setAttribute("aria-pressed", String(btn.dataset.filter === key));
          renderPool();
        });
        b.dataset.filter = key;
        b.setAttribute("aria-pressed", String(key === stateFilter));
        $("dialogFilters").append(b);
      }
    }
    renderPool();
  }

  async function write(action) {
    if (!room || busy || (pending && pendingBlocking)) return;
    if (pending && !pendingBlocking) {
      try { readAbortController?.abort(); } catch { /* ignore */ }
      readAbortController = null;
      pending = false;
    }
    busy = true; ++era; composer(); showGroups();
    const body = { ...action, workspaceDir: ws };
    const sentWsKey = normWsKey(body.workspaceDir);
    const trackedRemoteBeforeSend = remoteDraftStateByRoom.get(sentWsKey) || null;
    const sentDraftSnap = {
      sentWs: body.workspaceDir,
      sentRawText: $("text") ? String($("text").value || "") : "",
      sentLocalRev: localDraftRevision,
      sentRemoteRev: Number(trackedRemoteBeforeSend?.revision) || 0,
      sentRemoteUpdatedAt: Number(trackedRemoteBeforeSend?.updatedAt) || 0,
      sentAtMs: Date.now(),
    };
    const ids = body.targets?.slice().sort();
    const key = JSON.stringify(!ids ? body : { ...body, targets: ids,
      ...(body.recipientRefs ? { recipientRefs: Object.fromEntries(ids.map(id => [id, body.recipientRefs[id]])) } : {}) });
    const submission = attempts.get(key) || { ...body, requestId: crypto.randomUUID() };
    attempts.set(key, submission);
    notify("正在发送并核对回执…");
    let feedback = "";
    let succeeded = false;
    try {
      const result = await request(submission);
      const message = result.message;
      if (!message?.id) throw Error("未取得消息编号。");
      attempts.delete(key);
      succeeded = true;
      if (action.action === "send") {
        const latestRemote = remoteDraftStateByRoom.get(sentWsKey) || null;
        const remoteAdvanced = Boolean(
          latestRemote
          && sentDraftSnap.sentRemoteRev > 0
          && latestRemote.revision > sentDraftSnap.sentRemoteRev
          && latestRemote.text
          && latestRemote.text !== sentDraftSnap.sentRawText,
        );
        const draftUnchangedSinceSend = sameWs(ws, sentDraftSnap.sentWs)
          && localDraftRevision === sentDraftSnap.sentLocalRev
          && !remoteAdvanced
          && $("text").value === sentDraftSnap.sentRawText;
        tempExcludedIds.clear();
        closeExcludePopup();
        hideUnknownMentionNotice();
        closeMentionPopup();
        if (draftUnchangedSinceSend) {
          $("text").value = "";
          reply = null;
          replySilent = false;
          manualTargets = [];
          boundMentions = [];
          textBoundMentionIds.clear();
          autoInsertedMentionTags.clear();
          targets = [];
          selectedRefs = undefined;
          setRoomAttachments(body.workspaceDir, []);
          autoGrowTextarea();
          draftDirtyRooms.delete(sentWsKey);
          void clearRemoteDraftIfRevisionMatches(body.workspaceDir, sentDraftSnap);
          if (anonymousMode) {
            writeRoomDraftToStorage(body.workspaceDir, {
              text: "",
              targets: [],
              manualTargets: [],
              boundMentions: [],
              selectedRefs: undefined,
              reply: null,
              replySilent: false,
              defaultSendMode,
              anonymousMode: true,
              attachments: [],
              mode: defaultSendMode,
            });
          } else {
            writeRoomDraftToStorage(body.workspaceDir, null);
          }
        }
        notifyParentDraftDirty();
      }
      feedback = result.partial ? (action.action === "join" && message.targets?.[0]?.retryAllowed ?
        "邀请未送达，已保留原记录。恢复后可重新邀请。" : "部分投递未确认，请逐人查看收件详情。") : action.action === "join" ?
        "已记录拉人并同步本群上下文，对方是否已读签收请查看回执。" : "已发布到「" + groupTitle(room) + "」。";
      if (result.error) feedback += " " + result.error;
      if (!messages.some(x => x.id === message.id)) messages.push(message);
      autoFollowBottom = true;
      clearNewMessagesPill();
      render(); scrollFeedToBottom($("feed"));
      notify(feedback);
    } catch (e) {
      if (e.reason === "roster_changed" || e.reason === "directory_incomplete") {
        attempts.delete(key);
        feedback = e.reason === "directory_incomplete" ? "未取得完整名单，未投递。草稿已保留。" : e.message + " 草稿已保留。";
      } else feedback = "操作尚未确认。" + humanizeNetworkError(e, "请先刷新核对。") + " 请先刷新核对，原样重试会保留请求号。";
    } finally {
      busy = false; composer(); showGroups();
      if (succeeded) {
        // Decoupled non-blocking background sync: a transient refresh timeout never taints a confirmed send.
        void read(false, feedback, true, true, false, { postSendSync: true });
      } else {
        await read(false, feedback, false, true, false);
      }
      flushPendingHotReload();
    }
  }
