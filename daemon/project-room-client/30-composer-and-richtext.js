  const directoryWarning = () => room?.directoryWarning || (room?.directoryComplete === false ?
    "成员目录未读完。请重试后再发全群，或点名已核对的成员。" : "");

  function refreshSelectedRecipientRefs() {
    if (!room) return;
    const pool = targetable();
    const poolById = new Map(pool.map(p => [p.id, p]));
    if (targets.length) {
      const kept = targets.filter(id => poolById.has(id));
      targets = kept;
      manualTargets = manualTargets.filter(id => poolById.has(id));
      boundMentions = boundMentions.filter(b => b && poolById.has(b.id));
      if (kept.length && hasRecipientRefs()) {
        const chosen = kept.map(id => poolById.get(id)).filter(Boolean);
        selectedRefs = chosen.every(p => typeof p.recipientRef === "string" && /^[a-f0-9]{32}$/.test(p.recipientRef))
          ? Object.fromEntries(chosen.map(p => [p.id, p.recipientRef]))
          : undefined;
      } else if (!kept.length) {
        selectedRefs = undefined;
      }
    }
  }

  const DEFAULT_COMPOSER_PLACEHOLDER = "发消息，打 @ 选人，支持贴图/拖文件";
  const THREAD_COMPOSER_PLACEHOLDER = "在当前话题内发言，打 @ 选人…";

  function composer() {
    syncAddressingState();
    refreshSelectedRecipientRefs();
    $("composer").hidden = !room;
    $("text").disabled = busy;
    const textBox = $("text");
    if (textBox) {
      const wantPlaceholder = (activeThread && !threadPickMode)
        ? THREAD_COMPOSER_PLACEHOLDER
        : DEFAULT_COMPOSER_PLACEHOLDER;
      if (textBox.placeholder !== wantPlaceholder) {
        textBox.placeholder = wantPlaceholder;
        textBox.setAttribute?.("placeholder", wantPlaceholder);
      }
    }
    const curAtts = getRoomAttachments(ws);
    const curUploading = getRoomUploadingCount(ws);
    const blockedByPending = pending && pendingBlocking;
    if ($("pick")) $("pick").disabled = busy || !room || !targetable().length;
    if ($("attachBtn")) $("attachBtn").disabled = busy || !room || curAtts.length >= MAX_ATTACHMENTS;
    if ($("sendSplitBtn")) $("sendSplitBtn").disabled = false;
    if ($("mode")) $("mode").disabled = busy;
    const n = room?.participants?.length || 0;
    const warning = directoryWarning();
    const zeroMemberGuide = (room && n === 0)
      ? "当前群内暂无常驻成员；可直接点消息右上角或图片下方的「一起想想」发起独立核对（无需先拉人进群）。"
      : "";
    const hint = warning || zeroMemberGuide || room?.directoryNote || "";
    $("directoryNotice").hidden = !hint;
    $("directoryNotice").classList.toggle("info", !warning);
    $("retryDirectory").hidden = !warning;
    if ($("directoryText").textContent !== hint) $("directoryText").textContent = hint;
    $("retryDirectory").disabled = busy || blockedByPending;
    const range = $("mode");
    const optAll = range?.querySelector?.('option[value="all"]');
    if (optAll) optAll.disabled = !!warning;
    if (warning && range && range.value === "all") range.value = "";
    if (!warning && range && !range.value) range.value = defaultSendMode;
    $("cancelReply").disabled = busy;
    const candCount = room?.candidates?.length || 0;
    if ($("inviteApiObserverBtn")) {
      const canInviteApiObs = Boolean(room && ws && ws !== "@all");
      $("inviteApiObserverBtn").hidden = !canInviteApiObs;
      $("inviteApiObserverBtn").disabled = !canInviteApiObs || busy || blockedByPending;
    }
    $("invite").disabled = !room || busy || blockedByPending;
    $("invite").textContent = candCount > 0 ? "拉人进群 (" + candCount + ")" : "拉人进群";
    $("members").disabled = !room || busy;
    if ($("catchupBtn")) $("catchupBtn").disabled = !room || busy || blockedByPending;
    const showCustomControls = Boolean(room && isCustomWs(ws));
    if ($("renameGroupBtn")) { $("renameGroupBtn").hidden = !showCustomControls; $("renameGroupBtn").disabled = busy || blockedByPending; }
    if ($("dissolveGroupBtn")) { $("dissolveGroupBtn").hidden = !showCustomControls; $("dissolveGroupBtn").disabled = busy || blockedByPending; }
    $("refresh").disabled = busy || blockedByPending;
    $("earlier").disabled = busy || blockedByPending;
    $("earlier").hidden = !cursor;
    $("reply").hidden = !reply;
    const replyAuthor = reply ? resolveReplyAuthor(reply) : null;
    if ($("reply")) $("reply").classList.toggle("is-silent", Boolean(reply && replySilent));
    if (reply) {
      const authorName = replyAuthor ? shortMemberName(replyAuthor) : humanSenderName(reply.from, reply.fromId);
      const excerpt = String(reply.text || "").slice(0, 56);
      const prefix = replyAuthor
        ? (replySilent ? ("正在回复 " + authorName + "（仅留群内，不提醒）") : ("正在回复 @" + authorName))
        : ("正在回复 " + authorName);
      $("quote").textContent = prefix + (excerpt ? " · " + excerpt : "");
    }
    if ($("replyModeToggle")) {
      if (reply && replyAuthor) {
        $("replyModeToggle").hidden = false;
        $("replyModeToggle").disabled = busy;
        $("replyModeToggle").textContent = replySilent ? ("提醒 @" + shortMemberName(replyAuthor)) : "仅留群内";
      } else {
        $("replyModeToggle").hidden = true;
      }
    }
    const selected = recipients(targets);
    const stale = targets.length && (selected.length !== targets.length ||
      selected.some(p => p.recipientRef !== selectedRefs?.[p.id]) || (!selectedRefs && hasRecipientRefs()));
    const mode = range ? range.value : defaultSendMode;
    const mutedCount = (room?.participants || []).filter(p => p.muted).length;
    const excludedIds = mode === "all" ? activeTempExcludedIds() : [];
    const excludedCount = excludedIds.length;
    const nonMutedCount = Math.max(0, n - mutedCount);
    const willNotifyCount = Math.max(0, nonMutedCount - excludedCount);
    if ($("excludeBtn")) {
      const showExclude = Boolean(room && mode === "all" && nonMutedCount >= 2);
      $("excludeBtn").hidden = !showExclude;
      $("excludeBtn").disabled = busy;
      $("excludeBtn").classList.toggle("is-active", excludedCount > 0);
      $("excludeBtn").textContent = excludedCount > 0 ? ("已排除 " + excludedCount + " 人") : "排除某人";
      if (!showExclude && !$("excludePopup")?.classList?.contains?.("from-header")) closeExcludePopup();
    }
    if ($("quickMuteExcludeBtn")) {
      const showQuick = Boolean(room && n > 0);
      const badgeTotal = excludedCount + mutedCount;
      $("quickMuteExcludeBtn").hidden = !showQuick;
      $("quickMuteExcludeBtn").disabled = busy;
      $("quickMuteExcludeBtn").classList.toggle("is-active", badgeTotal > 0);
      $("quickMuteExcludeBtn").textContent = excludedCount > 0
        ? ("排除 " + excludedCount)
        : (mutedCount > 0 ? ("静音 " + mutedCount) : "暂不提醒");
      if (!showQuick && $("excludePopup")?.classList?.contains?.("from-header")) closeExcludePopup();
    }
    if ($("audience")) {
      $("audience").textContent = !mode ? "" : mode === "silent" ? "仅发备忘（不叫 AI）" :
        mode === "all" ? (n ? ("全群 " + n + " 人" +
          (excludedCount > 0 ? ("（本次排除 " + excludedCount + " 人" + (mutedCount > 0 ? "，静音 " + mutedCount + " 人" : "") + "）") :
            (mutedCount > 0 ? "（跳过 " + mutedCount + " 静音）" : ""))) : "暂无成员") :
        selected.map(shortMemberName).join("、");
    }
    if ($("modeOptAll")) $("modeOptAll").setAttribute("aria-checked", String(mode === "all" || (mode === "target" && defaultSendMode === "all")));
    if ($("modeOptSilent")) $("modeOptSilent").setAttribute("aria-checked", String(mode === "silent"));
    if ($("modeOptAnonymous")) $("modeOptAnonymous").setAttribute("aria-checked", String(anonymousMode));
    if ($("modeOptAnonymousState")) $("modeOptAnonymousState").textContent = anonymousMode ? "已开启" : "已关闭";
    if ($("anonBadgeBtn")) {
      $("anonBadgeBtn").hidden = !anonymousMode;
      $("anonBadgeBtn").disabled = busy;
      const aliasHint = typeof room?.ownerAnonymousAlias === "string" && room.ownerAnonymousAlias
        ? ("「" + room.ownerAnonymousAlias + "」")
        : "普通群友代号";
      $("anonBadgeBtn").title = "当前将以" + aliasHint + "匿名发言（向 AI 隐藏机主身份），点击立即关闭";
    }
    const textLen = $("text").value.length;
    const overflow = textLen - 6000;
    if ($("count")) {
      $("count").classList.toggle("is-over", overflow > 0);
      if (overflow > 0) {
        $("count").textContent = "超出 " + overflow + " 字，请缩短到 6000 以内";
      } else if (curUploading > 0) {
        $("count").textContent = "正在上传附件…";
      } else if (stale) {
        $("count").textContent = "成员名单已变化，请刷新后再发";
      } else if (textLen > 4500) {
        $("count").textContent = textLen + " / 6000";
      } else if (mode === "silent") {
        $("count").textContent = "仅发备忘（不叫 AI）";
      } else if (mode === "all" && n > 0) {
        if (excludedCount > 0) {
          $("count").textContent = "通知其余 " + willNotifyCount + " 人（本次排除 " + excludedCount + " 人" +
            (mutedCount > 0 ? "，另有 " + mutedCount + " 静音" : "") + "）";
        } else {
          $("count").textContent = mutedCount > 0 ? ("全群 " + n + " 人（自动跳过 " + mutedCount + " 静音）") : ("全群 " + n + " 人 · Enter 发送");
        }
      } else if (mode === "all" && n === 0) {
        $("count").textContent = "暂无常驻成员 · 点消息或图片「一起想想」免拉群核对";
      } else {
        $("count").textContent = "Enter 发送 · Shift+Enter 换行";
      }
    }
    let sendLabel = anonymousMode ? "匿名通知全群 AI" : "通知全群 AI";
    if (busy) sendLabel = "发送中…";
    else if (curUploading > 0) sendLabel = "上传中…";
    else if (!mode) sendLabel = "请先刷新";
    else if (mode === "silent") sendLabel = anonymousMode ? "匿名留群" : "仅留群不叫醒";
    else if (mode === "target") {
      if (selected.length === 1) {
        const nm = uniqueMentionLabel(selected[0]);
        sendLabel = (anonymousMode ? "匿名发给 @" : "发给 @") + (nm.length > 9 ? nm.slice(0, 8) + "…" : nm) + " (1人)";
      } else if (selected.length > 1) {
        const nm = uniqueMentionLabel(selected[0]);
        sendLabel = (anonymousMode ? "匿名发给 @" : "发给 @") + (nm.length > 7 ? nm.slice(0, 6) + "…" : nm) + " (" + selected.length + "人)";
      } else sendLabel = anonymousMode ? "匿名点名发送" : "点名发送";
    } else if (excludedCount > 0) {
      sendLabel = willNotifyCount > 0
        ? ((anonymousMode ? "匿名通知其余 " : "通知其余 ") + willNotifyCount + " 人")
        : (anonymousMode ? "匿名仅留群" : "全员已排除（仅留群）");
    } else {
      sendLabel = anonymousMode ? "匿名通知全群 AI" : "通知全群 AI";
    }
    $("send").textContent = sendLabel;
    const hasContent = Boolean(visibleText($("text").value)) || curAtts.length > 0;
    $("send").disabled = overflow > 0 || !room || busy || blockedByPending || curUploading > 0 || !mode || !hasContent ||
      (mode === "all" && (!n || !!warning)) ||
      (mode === "target" && (!targets.length || stale));
    renderAttachmentList();
    renderActiveMentionsBar();
  }

  async function originalMessage(messageId) {
    const selected = ws, seq = era;
    modal("正在读取原件", "正在核对本群消息号…");
    const requestNumber = modalSequence;
    const active = () => selected === ws && seq === era && $("dialog").open && requestNumber === modalSequence;
    try {
      const result = await request({ action: "history", workspaceDir: selected, messageId });
      if (!active()) return;
      const entry = result.messages?.[0];
      if (!sameWs(result.workspaceDir, selected) || result.messages?.length !== 1 || entry?.id !== messageId)
        throw Error("未能核对本群原件，请刷新。");
      modal(entry.title || "群消息原件", [entry.from, clock(entry.at), entry.ticketId, entry.text].filter(Boolean).join("\n\n"));
    } catch (e) {
      if (active()) modal("没有取得原件", e.message);
    }
  }

  function receiptLabel(t) {
    if (!t) return "未确认";
    if (t.readConfirmed === true) {
      if (t.status === "已回复") return "已回复";
      if (t.status === "已完成") return "已完成";
      if (t.status === "处理中") return "处理中";
      return "已读未回";
    }
    if (/失败/.test(t.status || "")) return "发送失败";
    return "未读 · " + (t.status || "待确认");
  }

  function buildReceiptSummaryText(people) {
    const readList = people.filter(t => t.readConfirmed === true);
    const unreadCount = people.length - readList.length;
    if (!readList.length) return "已读 0/" + people.length + " · 未读 " + unreadCount;
    const names = readList.slice(0, 3).map(t => shortMemberName(t));
    const who = names.join("、") + (readList.length > 3 ? " 等" + readList.length + "人" : "");
    return "已读 " + readList.length + "/" + people.length + "（" + who + "）· 未读 " + unreadCount;
  }

  function findLatestTargetedId() {
    for (let idx = messages.length - 1; idx >= 0; idx--) {
      const m = messages[idx];
      if (!m || (m.kind !== "group" && m.kind !== "join")) continue;
      if (Array.isArray(m.targets) && m.targets.length > 0) return m.id;
    }
    return "";
  }

  function resolveMessageAuthorLabel(isMine, senderMember, from) {
    if (isMine || !senderMember) return from;
    const pool = targetable();
    if (pool.length < 2 || !pool.some(p => p.id === senderMember.id)) return from;
    const base = shortMemberName(senderMember);
    const unique = uniqueMentionLabel(senderMember, pool);
    if (!unique || unique === base) return from;
    return unique;
  }

  const PROCESS_NOISE_KINDS = new Set([
    "claim", "release", "auto_read", "read", "ack", "receipt", "heartbeat", "status", "process", "log",
  ]);
  const SHORT_PROCESS_NOISE_RE = /^(?:认领|已认领|交还|已交还|释放认领|归还认领|自动已读|已自动标读|已读回执|已自动签收|claim|release|auto[_-]?read)\b/i;

  function isProcessNoiseMessage(m) {
    if (!m || typeof m !== "object") return false;
    if (m.self || m.fromId === "owner") return false;
    if (m.needsHuman || m.milestone || m.nextWork) return false;
    if (Array.isArray(m.attachments) && m.attachments.length > 0) return false;
    if (typeof m.detail === "string" && m.detail.trim()) return false;
    const kind = String(m.kind || "").toLowerCase();
    if (kind === "submit" || kind === "review" || kind === "dispatch") return false;
    if (m.processNoise === true || m.isProcessLog === true) return true;
    if (PROCESS_NOISE_KINDS.has(kind)) return true;
    if (kind === "system") return true;
    const hasTargets = Array.isArray(m.targets) && m.targets.length > 0;
    const txt = String(m.text || "").trim();
    const title = String(m.title || "").trim();
    if (!hasTargets && !m.replyTo && txt.length <= 80 && (SHORT_PROCESS_NOISE_RE.test(txt) || SHORT_PROCESS_NOISE_RE.test(title))) {
      return true;
    }
    return false;
  }

  function shouldCollapseLongBody(rawText) {
    const text = String(rawText || "");
    if (text.length > 360) return true;
    return text.length > 220 && text.split(/\r?\n/).length > 8;
  }

  // ---- Zero-dependency safe DOM rich-text & LaTeX formula renderer ----
  // Security guarantees:
  // - Pure DOM node construction only; all user text goes through createTextNode/textContent.
  // - Only http:/https: URLs become clickable <a> links (checked via URL.protocol).
  // - Never embeds Extended_Pictographic characters in HTML source.
  const RT_CHAR_HARR = String.fromCharCode(0x2194);
  const RT_CHAR_VARR = String.fromCharCode(0x2195);
  const RT_CHAR_NWARR = String.fromCharCode(0x2196);
  const RT_CHAR_NEARR = String.fromCharCode(0x2197);
  const RT_CHAR_SEARR = String.fromCharCode(0x2198);
  const RT_CHAR_SWARR = String.fromCharCode(0x2199);
  const RT_CHAR_HOOKL = String.fromCharCode(0x21a9);
  const RT_CHAR_HOOKR = String.fromCharCode(0x21aa);
  const RT_CHAR_COPY = String.fromCharCode(0x00a9);
  const RT_CHAR_REG = String.fromCharCode(0x00ae);
  const RT_CHAR_TM = String.fromCharCode(0x2122);

  const RT_HTML_ENTITIES = {
    nbsp: "\u00a0", lt: "<", gt: ">", amp: "&", quot: '"', apos: "'",
    times: "×", middot: "·", sdot: "·", divide: "÷", plusmn: "±", deg: "°",
    rarr: "→", larr: "←", harr: RT_CHAR_HARR, rArr: "⇒", lArr: "⇐", hArr: "⇔",
    le: "≤", ge: "≥", ne: "≠", asymp: "≈", approx: "≈", equiv: "≡", infin: "∞",
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", zeta: "ζ",
    eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", micro: "μ",
    nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", upsilon: "υ",
    phi: "φ", chi: "χ", psi: "ψ", omega: "ω",
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
    Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
    ndash: "–", mdash: "—", hellip: "…", bull: "•", prime: "′", Prime: "″",
    copy: RT_CHAR_COPY, reg: RT_CHAR_REG, trade: RT_CHAR_TM,
  };

  function decodeHtmlEntities(str) {
    const s = String(str || "");
    if (!s.includes("&")) return s;
    return s.replace(/&(?:#x([0-9a-f]{1,6})|#([0-9]{1,7})|([a-zA-Z][a-zA-Z0-9]{1,12}));/g, (m, hex, dec, name) => {
      if (hex || dec) {
        const cp = hex ? parseInt(hex, 16) : parseInt(dec, 10);
        if (Number.isInteger(cp) && cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
          try { return String.fromCodePoint(cp); } catch { return m; }
        }
        return m;
      }
      return Object.prototype.hasOwnProperty.call(RT_HTML_ENTITIES, name) ? RT_HTML_ENTITIES[name] : m;
    });
  }

  function tryParseSafeHttpUrl(rawHref) {
    const s = String(rawHref || "").trim();
    if (!s || /\s/.test(s)) return "";
    try {
      const parsed = new URL(s);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.href;
    } catch { /* ignore */ }
    return "";
  }

  const RT_LATEX_SYMBOLS = {
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε",
    zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ",
    lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", varpi: "ϖ", rho: "ρ",
    varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "ϕ",
    varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
    Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
    times: "×", cdot: "·", cdotp: "·", div: "÷", pm: "±", mp: "∓", ast: "∗",
    star: "⋆", circ: "∘", bullet: "•", oplus: "⊕", ominus: "⊖", otimes: "⊗", odot: "⊙", oslash: "⊘",
    dagger: "†", ddagger: "‡",
    approx: "≈", equiv: "≡", neq: "≠", ne: "≠", leq: "≤", le: "≤", geq: "≥", ge: "≥",
    leqslant: "⩽", geqslant: "⩾", lesssim: "≲", gtrsim: "≳", doteq: "≐", triangleq: "≜",
    ll: "≪", gg: "≫", sim: "∼", simeq: "≃", cong: "≅", propto: "∝",
    infty: "∞", partial: "∂", nabla: "∇", sum: "∑", prod: "∏",
    int: "∫", iint: "∬", oint: "∮",
    in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", supset: "⊃", supseteq: "⊇",
    subsetneq: "⊊", supsetneq: "⊋", setminus: "∖",
    cup: "∪", cap: "∩", emptyset: "∅", varnothing: "∅",
    forall: "∀", exists: "∃", neg: "¬", lnot: "¬", land: "∧", wedge: "∧", lor: "∨", vee: "∨",
    therefore: "∴", because: "∵", angle: "∠", perp: "⊥", bot: "⊥", top: "⊤", parallel: "∥",
    triangle: "△", bigtriangleup: "△", triangledown: "▽", bigtriangledown: "▽",
    square: "□", Box: "□", diamond: "◇", Diamond: "◇", lozenge: "◊", checkmark: "✓",
    degree: "°", textdegree: "°", celsius: "℃", AA: "Å", angstrom: "Å", micro: "μ",
    permil: "‰", perthousand: "‰", hbar: "ℏ", ell: "ℓ", Re: "ℜ", Im: "ℑ",
    dots: "…", ldots: "…", cdots: "⋯", vdots: "⋮", ddots: "⋱", prime: "′",
    to: "→", rightarrow: "→", longrightarrow: "→", leftarrow: "←", gets: "←", longleftarrow: "←",
    leftrightarrow: RT_CHAR_HARR, longleftrightarrow: RT_CHAR_HARR,
    Rightarrow: "⇒", implies: "⇒", Longrightarrow: "⇒", Leftarrow: "⇐", Longleftarrow: "⇐",
    Leftrightarrow: "⇔", iff: "⇔", Longleftrightarrow: "⇔",
    rightleftharpoons: "⇌", leftrightharpoons: "⇋", leftharpoons: "⇌",
    rightharpoonup: "⇀", rightharpoondown: "⇁", leftharpoonup: "↼", leftharpoondown: "↽",
    hookrightarrow: RT_CHAR_HOOKR, hookleftarrow: RT_CHAR_HOOKL, twoheadrightarrow: "↠", twoheadleftarrow: "↞",
    rightsquigarrow: "⇝", leadsto: "⇝", nrightarrow: "↛", nleftarrow: "↚", nRightarrow: "⇏", nLeftrightarrow: "⇎",
    uparrow: "↑", downarrow: "↓", updownarrow: RT_CHAR_VARR, Uparrow: "⇑", Downarrow: "⇓", Updownarrow: "⇕",
    nearrow: RT_CHAR_NEARR, searrow: RT_CHAR_SEARR, nwarrow: RT_CHAR_NWARR, swarrow: RT_CHAR_SWARR, mapsto: "↦", longmapsto: "↦",
    langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉",
    vert: "|", mid: "|", Vert: "∥", backslash: "\\",
    quad: "\u2003", qquad: "\u2003\u2003", enspace: "\u2002", thinspace: "\u2009",
  };
  const RT_LATEX_FUNCS = new Set([
    "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan",
    "sinh", "cosh", "tanh", "log", "ln", "lg", "exp", "lim", "limsup", "liminf",
    "sup", "inf", "max", "min", "arg", "det", "dim", "ker", "deg", "gcd", "Pr", "mod",
  ]);
  const RT_MATHBB_MAP = { R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", E: "𝔼", P: "ℙ" };
  const RT_SIZE_PREFIXES = new Set([
    "left", "right", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr",
    "biggl", "biggr", "Biggl", "Biggr", "displaystyle", "textstyle", "scriptstyle",
    "scriptscriptstyle", "limits", "nolimits", "middle",
  ]);
  const RT_COMBINING_ACCENTS = {
    hat: "\u0302", widehat: "\u0302", tilde: "\u0303", widetilde: "\u0303",
    vec: "\u20d7", dot: "\u0307", ddot: "\u0308", acute: "\u0301", grave: "\u0300", check: "\u030c",
  };

  function skipMathSpaces(s, i) {
    while (i < s.length && (s[i] === " " || s[i] === "\t" || s[i] === "\r" || s[i] === "\n")) i++;
    return i;
  }

  function readBracedArg(s, i) {
    i = skipMathSpaces(s, i);
    if (i >= s.length) return { content: "", next: i, braced: false };
    if (s[i] === "{") {
      let depth = 1;
      let j = i + 1;
      while (j < s.length && depth > 0) {
        if (s[j] === "\\") { j += 2; continue; }
        if (s[j] === "{") depth++;
        else if (s[j] === "}") depth--;
        j++;
      }
      const end = depth === 0 ? j - 1 : j;
      return { content: s.slice(i + 1, end), next: j, braced: true };
    }
    if (s[i] === "\\") {
      const m = /^\\(?:[a-zA-Z]+|[^a-zA-Z])/.exec(s.slice(i));
      if (m) return { content: m[0], next: i + m[0].length, braced: false };
    }
    return { content: s[i], next: i + 1, braced: false };
  }

  function readOptionalBracketArg(s, i) {
    i = skipMathSpaces(s, i);
    if (i >= s.length || s[i] !== "[") return null;
    let depth = 1;
    let j = i + 1;
    while (j < s.length && depth > 0) {
      if (s[j] === "\\") { j += 2; continue; }
      if (s[j] === "[") depth++;
      else if (s[j] === "]") depth--;
      j++;
    }
    if (depth !== 0) return null;
    return { content: s.slice(i + 1, j - 1), next: j };
  }

  function renderChemFormula(raw, target) {
    const src = String(raw || "").trim();
    const wrap = make("span", null, "rt-math-rm");
    let i = 0;
    let prevWasAtom = false;
    while (i < src.length) {
      if (src.startsWith("<=>", i) || src.startsWith("<=>>", i)) {
        const len = src.startsWith("<=>>", i) ? 4 : 3;
        wrap.append(document.createTextNode(" ⇌ "));
        i += len; prevWasAtom = false; continue;
      }
      if (src.startsWith("<->", i)) {
        wrap.append(document.createTextNode(" " + RT_CHAR_HARR + " "));
        i += 3; prevWasAtom = false; continue;
      }
      if (src.startsWith("->", i)) {
        wrap.append(document.createTextNode(" → "));
        i += 2; prevWasAtom = false; continue;
      }
      if (src.startsWith("<-", i)) {
        wrap.append(document.createTextNode(" ← "));
        i += 2; prevWasAtom = false; continue;
      }
      if (src[i] === "\\") {
        const cm = /^\\([a-zA-Z]+)/.exec(src.slice(i));
        if (cm && Object.prototype.hasOwnProperty.call(RT_LATEX_SYMBOLS, cm[1])) {
          wrap.append(document.createTextNode(RT_LATEX_SYMBOLS[cm[1]]));
          i += cm[0].length; prevWasAtom = false; continue;
        }
      }
      if (src[i] === "^" || src[i] === "_") {
        const isSup = src[i] === "^";
        const arg = readBracedArg(src, i + 1);
        const tag = make(isSup ? "sup" : "sub");
        let val = arg.content;
        if (isSup && !arg.braced) {
          let k = arg.next;
          while (k < src.length && /[0-9+\-]/.test(src[k])) { val += src[k]; k++; }
          arg.next = k;
        }
        if (val.includes("\\")) {
          renderLatexNodes(val, tag, false, 1);
        } else {
          tag.textContent = val;
        }
        wrap.append(tag);
        i = arg.next;
        prevWasAtom = false;
        continue;
      }
      if (/[A-Za-z)\]}]/.test(src[i])) {
        wrap.append(document.createTextNode(src[i]));
        prevWasAtom = true;
        i++;
        continue;
      }
      if (/[0-9]/.test(src[i]) && prevWasAtom) {
        let j = i;
        while (j < src.length && /[0-9.]/.test(src[j])) j++;
        const sub = make("sub", src.slice(i, j));
        wrap.append(sub);
        i = j;
        prevWasAtom = false;
        continue;
      }
      if ((src[i] === "+" || src[i] === "-") && prevWasAtom && (i + 1 >= src.length || /[\s,;.)\]]/.test(src[i + 1]))) {
        wrap.append(make("sup", src[i] === "-" ? "−" : "+"));
        i++;
        prevWasAtom = false;
        continue;
      }
      if (src[i] === " " || src[i] === "\t") {
        wrap.append(document.createTextNode(" "));
        while (i < src.length && (src[i] === " " || src[i] === "\t")) i++;
        prevWasAtom = false;
        continue;
      }
      wrap.append(document.createTextNode(src[i]));
      prevWasAtom = false;
      i++;
    }
    target.append(wrap);
  }

  function renderPhysicalUnit(raw, target) {
    const src = String(raw || "").trim();
    const wrap = make("span", null, "rt-math-rm");
    let i = 0;
    while (i < src.length) {
      const sci = /^([0-9]+(?:\.[0-9]+)?)[eE]([+\-]?[0-9]+)/.exec(src.slice(i));
      if (sci) {
        wrap.append(document.createTextNode(sci[1] + "×10"), make("sup", sci[2]));
        i += sci[0].length;
        continue;
      }
      if (src[i] === "^") {
        const arg = readBracedArg(src, i + 1);
        let val = arg.content;
        if (!arg.braced) {
          let k = arg.next;
          while (k < src.length && /[0-9+\-]/.test(src[k])) { val += src[k]; k++; }
          arg.next = k;
        }
        wrap.append(make("sup", val));
        i = arg.next;
        continue;
      }
      if (src.startsWith("//", i)) {
        wrap.append(document.createTextNode("/"));
        i += 2; continue;
      }
      if (src[i] === "*") {
        wrap.append(document.createTextNode("·"));
        i++; continue;
      }
      wrap.append(document.createTextNode(src[i]));
      i++;
    }
    target.append(wrap);
  }

  function renderLatexNodes(tex, target, isDisplay, depth = 0) {
    const s = String(tex || "");
    if (depth > 22) {
      target.append(document.createTextNode(s));
      return;
    }
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === "\r" || ch === "\n" || ch === " " || ch === "\t") {
        i++;
        continue;
      }
      if (ch === "~") {
        target.append(document.createTextNode("\u00a0"));
        i++; continue;
      }
      if (ch === "&") {
        target.append(document.createTextNode(" "));
        i++; continue;
      }
      if (ch === "{" || ch === "}") {
        if (ch === "{") {
          const grp = readBracedArg(s, i);
          renderLatexNodes(grp.content, target, isDisplay, depth + 1);
          i = grp.next;
        } else {
          i++;
        }
        continue;
      }
      if (ch === "_" || ch === "^") {
        const isSup = ch === "^";
        const arg = readBracedArg(s, i + 1);
        i = arg.next;
        const trimmed = arg.content.trim();
        if (isSup && (trimmed === "\\circ" || trimmed === "\\degree")) {
          target.append(document.createTextNode("°"));
          continue;
        }
        const subSup = make(isSup ? "sup" : "sub");
        renderLatexNodes(arg.content, subSup, false, depth + 1);
        target.append(subSup);
        continue;
      }
      if (ch === "\\") {
        if (i + 1 >= s.length) { i++; continue; }
        const nxt = s[i + 1];
        if (nxt === "\\") {
          target.append(make("br"));
          i += 2; continue;
        }
        if (nxt === "," || nxt === ":" || nxt === ";" || nxt === " ") {
          target.append(document.createTextNode(nxt === "," ? "\u2009" : " "));
          i += 2; continue;
        }
        if (nxt === "!") { i += 2; continue; }
        if ("%{}_#&$".includes(nxt)) {
          target.append(document.createTextNode(nxt));
          i += 2; continue;
        }
        const cmdMatch = /^\\([a-zA-Z]+)/.exec(s.slice(i));
        if (!cmdMatch) {
          target.append(document.createTextNode(nxt));
          i += 2; continue;
        }
        const cmd = cmdMatch[1];
        i += cmdMatch[0].length;

        if (RT_SIZE_PREFIXES.has(cmd)) {
          const after = skipMathSpaces(s, i);
          if ((cmd === "left" || cmd === "right") && s[after] === ".") {
            i = after + 1;
          }
          continue;
        }
        if (cmd === "label" || cmd === "phantom" || cmd === "hphantom" || cmd === "vphantom" || cmd === "hspace" || cmd === "vspace") {
          const skipArg = readBracedArg(s, i);
          i = skipArg.next;
          continue;
        }
        if (cmd === "tag") {
          const tagArg = readBracedArg(s, i);
          i = tagArg.next;
          const tagSpan = make("span", " (" + tagArg.content.trim() + ")", "rt-math-rm");
          target.append(tagSpan);
          continue;
        }
        if (cmd === "color") {
          const colorName = readBracedArg(s, i);
          i = colorName.next;
          continue;
        }
        if (cmd === "textcolor" || cmd === "colorbox") {
          const cArg = readBracedArg(s, i);
          const bodyArg = readBracedArg(s, cArg.next);
          i = bodyArg.next;
          renderLatexNodes(bodyArg.content, target, isDisplay, depth + 1);
          continue;
        }
        if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac" || cmd === "cfrac") {
          const numArg = readBracedArg(s, i);
          const denArg = readBracedArg(s, numArg.next);
          i = denArg.next;
          const fracEl = make("span", null, "rt-frac" + (isDisplay || cmd === "dfrac" || cmd === "cfrac" ? "" : " is-inline"));
          const numEl = make("span", null, "rt-frac-num");
          const denEl = make("span", null, "rt-frac-den");
          renderLatexNodes(numArg.content, numEl, false, depth + 1);
          renderLatexNodes(denArg.content, denEl, false, depth + 1);
          fracEl.append(numEl, denEl);
          target.append(fracEl);
          continue;
        }
        if (cmd === "sqrt") {
          const optIdx = readOptionalBracketArg(s, i);
          if (optIdx) i = optIdx.next;
          const bodyArg = readBracedArg(s, i);
          i = bodyArg.next;
          const wrap = make("span", null, "rt-sqrt");
          if (optIdx && optIdx.content.trim()) {
            const sup = make("sup");
            renderLatexNodes(optIdx.content, sup, false, depth + 1);
            wrap.append(sup);
          }
          const bodySpan = make("span", null, "rt-sqrt-body");
          renderLatexNodes(bodyArg.content, bodySpan, false, depth + 1);
          wrap.append(make("span", "√", "rt-sqrt-rad"), bodySpan);
          target.append(wrap);
          continue;
        }
        if (cmd === "text" || cmd === "textrm" || cmd === "mathrm" || cmd === "operatorname" || cmd === "textup" || cmd === "mbox" || cmd === "hbox") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const span = make("span", null, "rt-math-rm");
          if (cmd === "text" || cmd === "textrm" || cmd === "mbox" || cmd === "hbox") {
            span.textContent = arg.content.replace(/\\([%_{}#&$])/g, "$1");
          } else {
            renderLatexNodes(arg.content, span, false, depth + 1);
          }
          target.append(span);
          continue;
        }
        if (cmd === "mathbf" || cmd === "boldsymbol" || cmd === "bm" || cmd === "textbf") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const span = make("span", null, cmd === "textbf" ? "rt-math-rm rt-math-bf" : "rt-math-bf");
          if (cmd === "textbf") span.textContent = arg.content;
          else renderLatexNodes(arg.content, span, false, depth + 1);
          target.append(span);
          continue;
        }
        if (cmd === "mathit" || cmd === "textit") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const span = make("span", null, "rt-math-it");
          renderLatexNodes(arg.content, span, false, depth + 1);
          target.append(span);
          continue;
        }
        if (cmd === "texttt" || cmd === "mathtt") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          target.append(make("span", arg.content, "rt-math-tt"));
          continue;
        }
        if (cmd === "mathbb") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const mapped = arg.content.replace(/[A-Z]/g, c => RT_MATHBB_MAP[c] || c);
          target.append(make("span", mapped, "rt-math-bf"));
          continue;
        }
        if (cmd === "mathcal" || cmd === "mathscr" || cmd === "mathfrak") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          target.append(make("span", arg.content, "rt-math-it"));
          continue;
        }
        if (cmd === "ce") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          renderChemFormula(arg.content, target);
          continue;
        }
        if (cmd === "pu" || cmd === "si") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          renderPhysicalUnit(arg.content, target);
          continue;
        }
        if (cmd === "SI") {
          const valArg = readBracedArg(s, i);
          const unitArg = readBracedArg(s, valArg.next);
          i = unitArg.next;
          renderLatexNodes(valArg.content, target, false, depth + 1);
          target.append(document.createTextNode("\u2009"));
          renderPhysicalUnit(unitArg.content, target);
          continue;
        }
        if (cmd === "textsuperscript" || cmd === "textsubscript") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const el = make(cmd === "textsuperscript" ? "sup" : "sub");
          renderLatexNodes(arg.content, el, false, depth + 1);
          target.append(el);
          continue;
        }
        if (cmd === "overset" || cmd === "stackrel" || cmd === "underset") {
          const firstArg = readBracedArg(s, i);
          const secondArg = readBracedArg(s, firstArg.next);
          i = secondArg.next;
          const stack = make("span", null, "rt-arrow-stack");
          if (cmd === "underset") {
            const midEl = make("span", null, "rt-arrow-mid");
            renderLatexNodes(secondArg.content, midEl, false, depth + 1);
            const botEl = make("span", null, "rt-arrow-bot");
            renderLatexNodes(firstArg.content, botEl, false, depth + 1);
            stack.append(midEl, botEl);
          } else {
            const topEl = make("span", null, "rt-arrow-top");
            renderLatexNodes(firstArg.content, topEl, false, depth + 1);
            const midEl = make("span", null, "rt-arrow-mid");
            renderLatexNodes(secondArg.content, midEl, false, depth + 1);
            stack.append(topEl, midEl);
          }
          target.append(stack);
          continue;
        }
        if (cmd === "substack") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const parts = arg.content.split(/\\\\/).map(x => x.trim()).filter(Boolean);
          for (let pIdx = 0; pIdx < parts.length; pIdx++) {
            if (pIdx > 0) target.append(document.createTextNode(", "));
            renderLatexNodes(parts[pIdx], target, false, depth + 1);
          }
          continue;
        }
        if (cmd === "bar" || cmd === "overline") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const span = make("span", null, "rt-math-overline");
          renderLatexNodes(arg.content, span, false, depth + 1);
          target.append(span);
          continue;
        }
        if (cmd === "underline") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const u = make("u");
          renderLatexNodes(arg.content, u, false, depth + 1);
          target.append(u);
          continue;
        }
        if (cmd === "boxed") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const box = make("span", null, "rt-math-box");
          renderLatexNodes(arg.content, box, isDisplay, depth + 1);
          target.append(box);
          continue;
        }
        if (cmd === "cancel" || cmd === "bcancel" || cmd === "xcancel") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const cEl = make("span", null, "rt-math-cancel");
          renderLatexNodes(arg.content, cEl, false, depth + 1);
          target.append(cEl);
          continue;
        }
        if (Object.prototype.hasOwnProperty.call(RT_COMBINING_ACCENTS, cmd)) {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const accent = RT_COMBINING_ACCENTS[cmd];
          const plain = arg.content.trim();
          if (plain.length === 1) {
            target.append(document.createTextNode(plain + accent));
          } else {
            const sp = make("span");
            renderLatexNodes(arg.content, sp, false, depth + 1);
            sp.append(document.createTextNode(accent));
            target.append(sp);
          }
          continue;
        }
        if (cmd === "xrightarrow" || cmd === "xleftarrow" || cmd === "xleftrightarrow" || cmd === "xrightleftharpoons" ||
            cmd === "xlongequal" || cmd === "xRightarrow" || cmd === "xLeftarrow" || cmd === "xLeftrightarrow" ||
            cmd === "xhookrightarrow" || cmd === "xhookleftarrow") {
          const botOpt = readOptionalBracketArg(s, i);
          if (botOpt) i = botOpt.next;
          const nextNonSpace = skipMathSpaces(s, i);
          let topContent = "";
          if (nextNonSpace < s.length && s[nextNonSpace] === "{") {
            const topArg = readBracedArg(s, nextNonSpace);
            topContent = topArg.content;
            i = topArg.next;
          }
          const glyphMap = {
            xrightarrow: "→",
            xleftarrow: "←",
            xleftrightarrow: RT_CHAR_HARR,
            xrightleftharpoons: "⇌",
            xlongequal: "=",
            xRightarrow: "⇒",
            xLeftarrow: "⇐",
            xLeftrightarrow: "⇔",
            xhookrightarrow: RT_CHAR_HOOKR,
            xhookleftarrow: RT_CHAR_HOOKL,
          };
          const glyph = glyphMap[cmd] || "→";
          const hasTop = Boolean(topContent.trim());
          const hasBot = Boolean(botOpt && botOpt.content.trim());
          if (!hasTop && !hasBot) {
            target.append(document.createTextNode(" " + glyph + " "));
            continue;
          }
          const stack = make("span", null, "rt-arrow-stack");
          if (hasTop) {
            const topEl = make("span", null, "rt-arrow-top");
            renderLatexNodes(topContent, topEl, false, depth + 1);
            stack.append(topEl);
          }
          stack.append(make("span", glyph, "rt-arrow-mid"));
          if (hasBot) {
            const botEl = make("span", null, "rt-arrow-bot");
            renderLatexNodes(botOpt.content, botEl, false, depth + 1);
            stack.append(botEl);
          }
          target.append(stack);
          continue;
        }
        if (cmd === "begin") {
          const envArg = readBracedArg(s, i);
          const envName = envArg.content.trim();
          const endToken = "\\end{" + envName + "}";
          const endPos = s.indexOf(endToken, envArg.next);
          if (endPos >= 0) {
            const inner = s.slice(envArg.next, endPos);
            i = endPos + endToken.length;
            const rows = inner.split(/\\\\(?:\[[^\]]*\])?/).map(r => r.trim()).filter(Boolean);
            if (envName === "cases") {
              const casesWrap = make("span", null, "rt-cases");
              const rowsBox = make("span", null, "rt-cases-rows");
              for (const r of rows) {
                const rowEl = make("span");
                const cols = r.split("&");
                for (let cIdx = 0; cIdx < cols.length; cIdx++) {
                  if (cIdx > 0) rowEl.append(document.createTextNode(", \u2003"));
                  renderLatexNodes(cols[cIdx], rowEl, false, depth + 1);
                }
                rowsBox.append(rowEl);
              }
              casesWrap.append(make("span", "{", "rt-cases-brace"), rowsBox);
              target.append(casesWrap);
            } else {
              for (let rIdx = 0; rIdx < rows.length; rIdx++) {
                if (rIdx > 0) target.append(make("br"));
                renderLatexNodes(rows[rIdx].replace(/&/g, " "), target, isDisplay, depth + 1);
              }
            }
            continue;
          }
        }
        if (Object.prototype.hasOwnProperty.call(RT_LATEX_SYMBOLS, cmd)) {
          const sym = RT_LATEX_SYMBOLS[cmd];
          const spacedOps = "×÷±∓≈≡≠≤≥≪≫∼≃≅∝∈∉⊂⊆⊃⊇∪∩→←⇒⇐⇔⇌↦" + RT_CHAR_HARR;
          const pad = spacedOps.includes(sym) ? (" " + sym + " ") : sym;
          target.append(document.createTextNode(pad));
          continue;
        }
        if (RT_LATEX_FUNCS.has(cmd)) {
          target.append(make("span", cmd, "rt-math-rm"));
          continue;
        }
        // Unknown command: strip leading backslash gently if followed by braced content, else render name
        target.append(document.createTextNode(cmd));
        continue;
      }

      if (ch === "+" || ch === "=" || ch === "<" || ch === ">") {
        target.append(document.createTextNode(" " + ch + " "));
        i++; continue;
      }
      if (ch === "-") {
        target.append(document.createTextNode("−"));
        i++; continue;
      }
      // Run of ordinary chars
      let j = i + 1;
      while (j < s.length && !"\\_{}^~&+=-<> \t\r\n".includes(s[j])) j++;
      target.append(document.createTextNode(s.slice(i, j)));
      i = j;
    }
  }

  function renderLatexToDom(tex, isDisplay) {
    const raw = String(tex || "").trim();
    if (!isDisplay) {
      const span = make("span", null, "rt-math-inline");
      renderLatexNodes(raw, span, false, 0);
      return span;
    }
    const box = make("div", null, "rt-math-block");
    const envMatch = /^\\begin\{(equation\*?|align\*?|aligned|gather\*?|multline\*?|split)\}([\s\S]*?)\\end\{\1\}$/.exec(raw);
    const body = envMatch ? envMatch[2].trim() : raw;
    const isMultiLine = Boolean(envMatch && envMatch[1] !== "equation" && envMatch[1] !== "equation*") ||
      (!/^\\begin\{cases\}/.test(body) && /\\\\/.test(body));
    if (isMultiLine && !/\\begin\{cases\}/.test(body)) {
      const lines = body.split(/\\\\(?:\[[^\]]*\])?/).map(l => l.trim()).filter(Boolean);
      for (const ln of lines) {
        const lineEl = make("div", null, "rt-math-line");
        renderLatexNodes(ln.replace(/&/g, " "), lineEl, true, 0);
        box.append(lineEl);
      }
    } else {
      const lineEl = make("div", null, "rt-math-line");
      renderLatexNodes(body, lineEl, true, 0);
      box.append(lineEl);
    }
    return box;
  }

  function findClosingInlineDollar(s, openIdx) {
    if (openIdx + 1 >= s.length) return -1;
    // Do not open inline math if $ is immediately followed by whitespace or another $
    if (/\s/.test(s[openIdx + 1]) || s[openIdx + 1] === "$") return -1;
    const afterOpen = s.slice(openIdx + 1);
    // Protect shell env variables like $HOME, $PATH, $EXOSKELETON_HOME (not math)
    if (/^[A-Z_][A-Z0-9_]{2,}(?=$|[\s,.;:!?/\\)\]}，。；：、])/.test(afterOpen)) return -1;
    // Protect standalone prices like "$100，" or "$5 to $10" from pairing with a later $ on the same line
    if (/^[0-9][0-9,.]*(?=$|[，。；：、！？]|[,.;!?](?:\s|$)|\s+(?:to|and|or|per|for|vs|–|-|USD|RMB|CNY)\b)/i.test(afterOpen)) {
      return -1;
    }
    let braceDepth = 0;
    for (let j = openIdx + 1; j < s.length; j++) {
      const c = s[j];
      if (c === "\\") { j++; continue; }
      if (c === "\n") return -1;
      if (c === "{") { braceDepth++; continue; }
      if (c === "}") { if (braceDepth > 0) braceDepth--; continue; }
      if (braceDepth === 0) {
        // Inline math cannot cross backticks (inline code) or CJK clause/sentence punctuation outside \text{...}
        if (c === "`" || "，。；！？、".includes(c)) return -1;
      }
      if (c === "$") {
        if (j === openIdx + 1) return -1;
        if (/\s/.test(s[j - 1])) return -1;
        // Closing $ immediately followed by a digit (e.g. "$5 to $10") is currency, not math
        if (j + 1 < s.length && /[0-9]/.test(s[j + 1])) return -1;
        if (braceDepth !== 0) return -1;
        const inner = s.slice(openIdx + 1, j);
        // Currency range protection: e.g. "$5 to $10" / "$100 and $200"
        if (/^[0-9][0-9,.]*\s+(?:to|and|or|per|for|vs|–|-)\b/i.test(inner) && !/[\\_^{}=×]/.test(inner)) {
          return -1;
        }
        return j;
      }
    }
    return -1;
  }

  const RT_ALLOWED_INLINE_TAGS = new Set(["sub", "sup", "b", "strong", "i", "em", "u", "s", "del", "code", "mark", "span"]);

  function parseSafeTagAttrs(attrStr) {
    const out = {};
    const re = /\b(abbr|title)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
    let m;
    while ((m = re.exec(attrStr || "")) !== null) {
      out[m[1].toLowerCase()] = decodeHtmlEntities(m[2] !== undefined ? m[2] : (m[3] || ""));
    }
    return out;
  }

  function findMatchingCloseTag(s, startPos, tagName) {
    const lowerTag = tagName.toLowerCase();
    const re = new RegExp("<(/?)" + lowerTag + "(?:\\s[^>]*)?>", "gi");
    re.lastIndex = startPos;
    let depth = 1;
    let m;
    while ((m = re.exec(s)) !== null) {
      if (m[1] === "/") {
        depth--;
        if (depth === 0) return { closeStart: m.index, closeEnd: re.lastIndex };
      } else if (!m[0].endsWith("/>")) {
        depth++;
      }
    }
    return null;
  }

  function findBalancedParenEnd(s, openParenIdx) {
    let depth = 1;
    let j = openParenIdx + 1;
    while (j < s.length && depth > 0) {
      if (s[j] === "\\") { j += 2; continue; }
      if (s[j] === "(") depth++;
      else if (s[j] === ")") depth--;
      j++;
    }
    return depth === 0 ? j - 1 : -1;
  }

  function basenameFromFileUrl(rawDest) {
    const stripped = String(rawDest || "").replace(/^file:\x2f\x2f+/i, "").split(/[?#]/)[0];
    try {
      const dec = decodeURIComponent(stripped);
      const parts = dec.split(/[\\/]/).filter(Boolean);
      return parts[parts.length - 1] || dec || "文件";
    } catch {
      const parts = stripped.split(/[\\/]/).filter(Boolean);
      return parts[parts.length - 1] || "文件";
    }
  }

  function renderInlineNodes(text, target, depth = 0) {
    const s = String(text || "");
    if (!s) return;
    if (depth > 14) {
      target.append(document.createTextNode(decodeHtmlEntities(s)));
      return;
    }
    let pos = 0;
    let plainBuf = "";
    const flushPlain = () => {
      if (!plainBuf) return;
      target.append(document.createTextNode(decodeHtmlEntities(plainBuf)));
      plainBuf = "";
    };

    while (pos < s.length) {
      const ch = s[pos];

      // 1. HTML comment <!-- ... -->
      if (ch === "<" && s.startsWith("<!--", pos)) {
        const endC = s.indexOf("-->", pos + 4);
        if (endC >= 0) {
          flushPlain();
          pos = endC + 3;
          continue;
        }
      }

      // 2. Inline code `...` (never parses LaTeX / Markdown / HTML inside)
      if (ch === "`") {
        let ticks = 1;
        while (pos + ticks < s.length && s[pos + ticks] === "`") ticks++;
        const marker = s.slice(pos, pos + ticks);
        const closeIdx = s.indexOf(marker, pos + ticks);
        if (closeIdx >= 0) {
          flushPlain();
          let codeStr = s.slice(pos + ticks, closeIdx);
          if (codeStr.length >= 2 && codeStr.startsWith(" ") && codeStr.endsWith(" ") && /[^ ]/.test(codeStr)) {
            codeStr = codeStr.slice(1, -1);
          }
          target.append(make("code", codeStr, "rt-inline-code"));
          pos = closeIdx + ticks;
          continue;
        }
      }

      // 3. Backslash escapes, inline \( ... \) LaTeX, and bare scientific LaTeX macros (never touches file paths)
      if (ch === "\\" && pos + 1 < s.length) {
        const nxt = s[pos + 1];
        if (nxt === "(") {
          const endM = s.indexOf("\\)", pos + 2);
          if (endM >= 0) {
            flushPlain();
            target.append(renderLatexToDom(s.slice(pos + 2, endM), false));
            pos = endM + 2;
            continue;
          }
        }
        const prevCh = pos > 0 ? s[pos - 1] : "";
        if (!/[A-Za-z0-9:\\/]/.test(prevCh)) {
          const bareMacro = /^\\(ddagger|dagger|xrightarrow|xleftarrow|xleftrightarrow|xrightleftharpoons|xlongequal|rightleftharpoons|leftrightharpoons|longrightarrow|longleftarrow|longleftrightarrow)(?![A-Za-z])/.exec(s.slice(pos));
          if (bareMacro) {
            const cmdName = bareMacro[1];
            let macroEnd = pos + bareMacro[0].length;
            if (cmdName.startsWith("x")) {
              const botOpt = readOptionalBracketArg(s, macroEnd);
              if (botOpt) macroEnd = botOpt.next;
              const ns = skipMathSpaces(s, macroEnd);
              if (ns < s.length && s[ns] === "{") {
                const topA = readBracedArg(s, ns);
                macroEnd = topA.next;
              }
            }
            flushPlain();
            target.append(renderLatexToDom(s.slice(pos, macroEnd), false));
            pos = macroEnd;
            continue;
          }
        }
        if ("$*_`[]()#~|<>\\!-+.".includes(nxt)) {
          plainBuf += nxt;
          pos += 2;
          continue;
        }
      }

      // 4. Inline $...$ LaTeX (protects $100, $5 to $10, $HOME)
      if (ch === "$") {
        const closeDollar = findClosingInlineDollar(s, pos);
        if (closeDollar > pos + 1) {
          flushPlain();
          target.append(renderLatexToDom(s.slice(pos + 1, closeDollar), false));
          pos = closeDollar + 1;
          continue;
        }
      }

      // 5. Image markdown ![alt](url) -> clean reference pill (no external image load)
      if (ch === "!" && s[pos + 1] === "[") {
        const closeBracket = s.indexOf("]", pos + 2);
        if (closeBracket >= 0 && s[closeBracket + 1] === "(") {
          const closeParen = findBalancedParenEnd(s, closeBracket + 1);
          if (closeParen > closeBracket + 1) {
            flushPlain();
            const altText = s.slice(pos + 2, closeBracket).trim();
            target.append(make("span", altText ? ("[图：" + altText + "]") : "[图片]", "rt-img-ref"));
            pos = closeParen + 1;
            continue;
          }
        }
      }

      // 6. Markdown links [label](dest)
      if (ch === "[") {
        const closeBracket = s.indexOf("]", pos + 1);
        if (closeBracket > pos + 1 && s[closeBracket + 1] === "(") {
          const closeParen = findBalancedParenEnd(s, closeBracket + 1);
          if (closeParen > closeBracket + 1) {
            const labelRaw = s.slice(pos + 1, closeBracket);
            const destRaw = s.slice(closeBracket + 2, closeParen).trim().replace(/^<|>$/g, "");
            const safeHttp = tryParseSafeHttpUrl(destRaw);
            flushPlain();
            if (safeHttp) {
              const a = make("a", null, "rt-link");
              a.href = safeHttp;
              a.target = "_blank";
              a.rel = "noopener noreferrer";
              renderInlineNodes(labelRaw, a, depth + 1);
              target.append(a);
            } else if (/^file:\x2f\x2f/i.test(destRaw)) {
              const displayName = labelRaw.trim() || basenameFromFileUrl(destRaw);
              const fSpan = make("span", displayName, "rt-file-ref");
              fSpan.title = basenameFromFileUrl(destRaw);
              target.append(fSpan);
            } else {
              // Unsafe scheme (e.g. javascript:, data:) -> plain text only, never clickable
              renderInlineNodes(labelRaw, target, depth + 1);
            }
            pos = closeParen + 1;
            continue;
          }
        }
      }

      // 7. Auto-link angle-bracket URLs or safe whitelisted HTML tags
      if (ch === "<") {
        const autoLink = /^<(https?:\x2f\x2f[^\s<>]+)>/i.exec(s.slice(pos));
        if (autoLink) {
          const safeHttp = tryParseSafeHttpUrl(autoLink[1]);
          if (safeHttp) {
            flushPlain();
            const a = make("a", safeHttp, "rt-link");
            a.href = safeHttp;
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            target.append(a);
            pos += autoLink[0].length;
            continue;
          }
        }
        const brMatch = /^<br\s*\/?>/i.exec(s.slice(pos));
        if (brMatch) {
          flushPlain();
          target.append(make("br"));
          pos += brMatch[0].length;
          continue;
        }
        const hrMatch = /^<hr\s*\/?>/i.exec(s.slice(pos));
        if (hrMatch) {
          flushPlain();
          target.append(make("hr", null, "rt-hr"));
          pos += hrMatch[0].length;
          continue;
        }
        const openTag = /^<([a-zA-Z][a-zA-Z0-9]*)(\s[^<>]*)?>/.exec(s.slice(pos));
        if (openTag) {
          const tagName = openTag[1].toLowerCase();
          if (RT_ALLOWED_INLINE_TAGS.has(tagName) && !openTag[0].endsWith("/>")) {
            const closeInfo = findMatchingCloseTag(s, pos + openTag[0].length, tagName);
            if (closeInfo) {
              flushPlain();
              const inner = s.slice(pos + openTag[0].length, closeInfo.closeStart);
              if (tagName === "code") {
                target.append(make("code", decodeHtmlEntities(inner), "rt-inline-code"));
              } else if (tagName === "span") {
                const attrs = parseSafeTagAttrs(openTag[2] || "");
                const sp = make("span");
                if (attrs.title) sp.title = attrs.title;
                if (attrs.abbr) sp.setAttribute("data-abbr", attrs.abbr);
                if (attrs.title || attrs.abbr) sp.className = "rt-abbr";
                renderInlineNodes(inner, sp, depth + 1);
                target.append(sp);
              } else {
                const tagMap = { b: "strong", i: "em", s: "del" };
                const el = make(tagMap[tagName] || tagName, null, tagName === "mark" ? "rt-mark" : "");
                renderInlineNodes(inner, el, depth + 1);
                target.append(el);
              }
              pos = closeInfo.closeEnd;
              continue;
            }
          }
        }
      }

      // 8. Bold+Italic ***...***
      if (ch === "*" && s.startsWith("***", pos) && pos + 3 < s.length && !/\s/.test(s[pos + 3])) {
        const endBI = s.indexOf("***", pos + 3);
        if (endBI > pos + 3 && !/\s/.test(s[endBI - 1])) {
          flushPlain();
          const st = make("strong");
          const em = make("em");
          renderInlineNodes(s.slice(pos + 3, endBI), em, depth + 1);
          st.append(em);
          target.append(st);
          pos = endBI + 3;
          continue;
        }
      }

      // 9. Bold **...** or word-boundary __...__
      if ((ch === "*" && s[pos + 1] === "*") || (ch === "_" && s[pos + 1] === "_" && (pos === 0 || !/[A-Za-z0-9_]/.test(s[pos - 1])))) {
        const delim = ch + ch;
        if (pos + 2 < s.length && !/\s/.test(s[pos + 2])) {
          let endB = s.indexOf(delim, pos + 2);
          while (endB >= 0 && ch === "_" && endB + 2 < s.length && /[A-Za-z0-9_]/.test(s[endB + 2])) {
            endB = s.indexOf(delim, endB + 2);
          }
          if (endB > pos + 2 && !/\s/.test(s[endB - 1])) {
            flushPlain();
            const st = make("strong");
            renderInlineNodes(s.slice(pos + 2, endB), st, depth + 1);
            target.append(st);
            pos = endB + 2;
            continue;
          }
        }
      }

      // 10. Strikethrough ~~...~~
      if (ch === "~" && s[pos + 1] === "~" && pos + 2 < s.length && !/\s/.test(s[pos + 2])) {
        const endS = s.indexOf("~~", pos + 2);
        if (endS > pos + 2 && !/\s/.test(s[endS - 1])) {
          flushPlain();
          const del = make("del");
          renderInlineNodes(s.slice(pos + 2, endS), del, depth + 1);
          target.append(del);
          pos = endS + 2;
          continue;
        }
      }

      // 11. Italic *...* or safe word-boundary _..._ (never triggers on foo_bar_baz)
      if ((ch === "*" && s[pos + 1] !== "*") || (ch === "_" && s[pos + 1] !== "_" && (pos === 0 || !/[A-Za-z0-9_]/.test(s[pos - 1])))) {
        if (pos + 1 < s.length && !/\s/.test(s[pos + 1])) {
          let endI = -1;
          for (let k = pos + 1; k < s.length; k++) {
            if (s[k] === "\\") { k++; continue; }
            if (s[k] === ch && s[k + 1] !== ch && !/\s/.test(s[k - 1])) {
              if (ch === "_" && k + 1 < s.length && /[A-Za-z0-9_]/.test(s[k + 1])) continue;
              endI = k;
              break;
            }
          }
          if (endI > pos + 1) {
            flushPlain();
            const em = make("em");
            renderInlineNodes(s.slice(pos + 1, endI), em, depth + 1);
            target.append(em);
            pos = endI + 1;
            continue;
          }
        }
      }

      plainBuf += ch;
      pos++;
    }
    flushPlain();
  }

  function splitTableCells(line) {
    const trimmed = String(line || "").trim().replace(/^\|/, "").replace(/\|$/, "");
    const cells = [];
    let cur = "";
    let inBackticks = 0;
    for (let i = 0; i < trimmed.length; i++) {
      const c = trimmed[i];
      if (c === "\\" && trimmed[i + 1] === "|") {
        cur += "|"; i++; continue;
      }
      if (c === "`") {
        let ticks = 1;
        while (i + ticks < trimmed.length && trimmed[i + ticks] === "`") ticks++;
        if (inBackticks === 0) inBackticks = ticks;
        else if (inBackticks === ticks) inBackticks = 0;
        cur += trimmed.slice(i, i + ticks);
        i += ticks - 1;
        continue;
      }
      if (c === "|" && inBackticks === 0) {
        cells.push(cur.trim());
        cur = "";
        continue;
      }
      cur += c;
    }
    cells.push(cur.trim());
    return cells;
  }

  function parseTableAlignRow(line) {
    const trimmed = String(line || "").replace(/\u3000/g, " ").trim();
    if (!trimmed || !trimmed.includes("-")) return null;
    if (!trimmed.includes("|")) return null;
    const rawCells = splitTableCells(trimmed);
    if (!rawCells.length) return null;
    if (rawCells.length === 1 && !/^\|.*\|$/.test(trimmed)) return null;
    const aligns = [];
    for (const rawCell of rawCells) {
      const cell = rawCell.trim();
      if (!/^:?-+:?$/.test(cell)) return null;
      const left = cell.startsWith(":");
      const right = cell.endsWith(":");
      if (left && right) aligns.push("center");
      else if (right) aligns.push("right");
      else aligns.push("left");
    }
    return aligns;
  }

  function parseListLine(line) {
    const m = /^(\s*)([-*+]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (!m) return null;
    const indent = m[1].replace(/\t/g, "  ").length;
    const ordered = Boolean(m[3]);
    const startNum = ordered ? parseInt(m[3], 10) : 1;
    let body = m[4];
    let task = null;
    const taskM = /^\[([ xX])\]\s+(.*)$/.exec(body);
    if (taskM) {
      task = taskM[1].toLowerCase() === "x";
      body = taskM[2];
    }
    return { indent, ordered, startNum, task, body };
  }

  function isBlockStartAt(lines, idx) {
    const ln = lines[idx];
    if (!ln || !ln.trim()) return true;
    if (/^\s{0,3}(`{3,}|~{3,})/.test(ln)) return true;
    if (/^\s*(?:\$\$|\\\[|\\begin\{(?:equation\*?|align\*?|aligned|gather\*?|multline\*?|cases|split|matrix|pmatrix|bmatrix)\})/.test(ln)) return true;
    if (/^\s*#{1,6}\s+/.test(ln)) return true;
    if (/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|<hr\s*\/?>)\s*$/i.test(ln)) return true;
    if (/^\s*>/.test(ln)) return true;
    if (parseListLine(ln)) return true;
    if (idx + 1 < lines.length && ln.includes("|") && parseTableAlignRow(lines[idx + 1])) return true;
    return false;
  }

  const RT_ALERT_LABELS = {
    note: "说明",
    tip: "建议",
    important: "重要",
    warning: "注意",
    caution: "警告",
  };

  function renderRichBlocks(rawText, container, depth = 0) {
    const lines = String(rawText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    if (depth > 8) {
      container.append(make("p", String(rawText || ""), "rt-p"));
      return;
    }
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      // 1. Standalone HTML comment block <!-- ... -->
      if (/^\s*<!--/.test(line)) {
        let j = i;
        while (j < lines.length && !lines[j].includes("-->")) j++;
        if (j < lines.length && /^\s*<!--[\s\S]*-->\s*$/.test(lines.slice(i, j + 1).join("\n"))) {
          i = j + 1;
          continue;
        }
      }

      // 2. Fenced code block (```, ````, ~~~)
      const fenceM = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fenceM) {
        const fenceChar = fenceM[1][0];
        const fenceLen = fenceM[1].length;
        const lang = fenceM[2].trim().split(/\s+/)[0] || "";
        const closeRe = new RegExp("^\\s{0,3}" + fenceChar + "{" + fenceLen + ",}\\s*$");
        const codeLines = [];
        let j = i + 1;
        while (j < lines.length && !closeRe.test(lines[j])) {
          codeLines.push(lines[j]);
          j++;
        }
        const codeText = codeLines.join("\n");
        const block = make("div", null, "rt-code-block");
        const head = make("div", null, "rt-code-head");
        head.append(make("span", lang || "code", "rt-code-lang"));
        const copyBtn = button("复制代码", async () => {
          const ok = await copyPlainText(codeText);
          copyBtn.textContent = ok ? "已复制" : "复制失败";
          setTimeout(() => { copyBtn.textContent = "复制代码"; }, 1400);
        }, "rt-code-copy");
        head.append(copyBtn);
        const pre = make("pre", null, "rt-code-pre");
        pre.append(make("code", codeText));
        block.append(head, pre);
        container.append(block);
        i = j < lines.length ? j + 1 : lines.length;
        continue;
      }

      // 3. Block LaTeX: $$...$$, \[...\], \begin{env}...\end{env}
      const trimmed = line.trim();
      if (trimmed.startsWith("$$")) {
        if (trimmed.length >= 4 && trimmed.endsWith("$$")) {
          container.append(renderLatexToDom(trimmed.slice(2, -2), true));
          i++; continue;
        }
        const mathLines = [trimmed.slice(2)];
        let j = i + 1;
        while (j < lines.length) {
          const t = lines[j].trim();
          const endIdx = t.indexOf("$$");
          if (endIdx >= 0) {
            if (endIdx > 0) mathLines.push(t.slice(0, endIdx));
            j++;
            break;
          }
          mathLines.push(lines[j]);
          j++;
        }
        container.append(renderLatexToDom(mathLines.join("\n"), true));
        i = j; continue;
      }
      if (trimmed.startsWith("\\[")) {
        const sameEnd = trimmed.indexOf("\\]", 2);
        if (sameEnd >= 0) {
          container.append(renderLatexToDom(trimmed.slice(2, sameEnd), true));
          i++; continue;
        }
        const mathLines = [trimmed.slice(2)];
        let j = i + 1;
        while (j < lines.length) {
          const endIdx = lines[j].indexOf("\\]");
          if (endIdx >= 0) {
            mathLines.push(lines[j].slice(0, endIdx));
            j++;
            break;
          }
          mathLines.push(lines[j]);
          j++;
        }
        container.append(renderLatexToDom(mathLines.join("\n"), true));
        i = j; continue;
      }
      const beginM = /^\\begin\{(equation\*?|align\*?|aligned|gather\*?|multline\*?|cases|split|matrix|pmatrix|bmatrix)\}/.exec(trimmed);
      if (beginM) {
        const endTok = "\\end{" + beginM[1] + "}";
        const mathLines = [trimmed];
        let j = i + 1;
        if (!trimmed.includes(endTok)) {
          while (j < lines.length) {
            mathLines.push(lines[j]);
            if (lines[j].includes(endTok)) { j++; break; }
            j++;
          }
        }
        container.append(renderLatexToDom(mathLines.join("\n"), true));
        i = j; continue;
      }

      // 4. Horizontal rule
      if (/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|<hr\s*\/?>)\s*$/i.test(line)) {
        container.append(make("hr", null, "rt-hr"));
        i++; continue;
      }

      // 5. Headings # .. ######
      const hMatch = /^\s*(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
      if (hMatch) {
        const lvl = hMatch[1].length;
        const hEl = make("h" + lvl, null, "rt-h rt-h" + lvl);
        renderInlineNodes(hMatch[2], hEl, 0);
        container.append(hEl);
        i++; continue;
      }

      // 6. Blockquotes & GitHub Alerts (> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION])
      if (/^\s*>/.test(line)) {
        const qLines = [];
        let j = i;
        while (j < lines.length && /^\s*>/.test(lines[j])) {
          qLines.push(lines[j].replace(/^\s*>\s?/, ""));
          j++;
        }
        const alertM = qLines.length ? /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(qLines[0].trim()) : null;
        if (alertM) {
          const kind = alertM[1].toLowerCase();
          const box = make("div", null, "rt-alert rt-alert-" + kind);
          box.append(make("div", RT_ALERT_LABELS[kind] || alertM[1].toUpperCase(), "rt-alert-title"));
          const bodyBox = make("div", null, "rt-alert-body");
          renderRichBlocks(qLines.slice(1).join("\n"), bodyBox, depth + 1);
          box.append(bodyBox);
          container.append(box);
        } else {
          const bq = make("blockquote", null, "rt-quote");
          renderRichBlocks(qLines.join("\n"), bq, depth + 1);
          container.append(bq);
        }
        i = j; continue;
      }

      // 7. GFM Markdown table
      if (i + 1 < lines.length && line.includes("|")) {
        const aligns = parseTableAlignRow(lines[i + 1]);
        if (aligns && aligns.length) {
          const headerCells = splitTableCells(line);
          const wrap = make("div", null, "rt-table-wrap");
          const table = make("table", null, "rt-table");
          const thead = make("thead");
          const headRow = make("tr");
          for (let c = 0; c < headerCells.length; c++) {
            const th = make("th");
            if (aligns[c] && aligns[c] !== "left") th.style.textAlign = aligns[c];
            renderInlineNodes(headerCells[c], th, 0);
            headRow.append(th);
          }
          thead.append(headRow);
          const tbody = make("tbody");
          let j = i + 2;
          while (j < lines.length && lines[j].trim() && lines[j].includes("|")) {
            const rowCells = splitTableCells(lines[j]);
            const tr = make("tr");
            const cols = Math.max(headerCells.length, rowCells.length);
            for (let c = 0; c < cols; c++) {
              const td = make("td");
              if (aligns[c] && aligns[c] !== "left") td.style.textAlign = aligns[c];
              renderInlineNodes(rowCells[c] || "", td, 0);
              tr.append(td);
            }
            tbody.append(tr);
            j++;
          }
          table.append(thead, tbody);
          wrap.append(table);
          container.append(wrap);
          i = j; continue;
        }
      }

      // 8. Ordered / Unordered nested lists & task checkboxes
      const firstItem = parseListLine(line);
      if (firstItem) {
        const listItems = [];
        let j = i;
        while (j < lines.length) {
          const parsed = parseListLine(lines[j]);
          if (parsed) {
            listItems.push(parsed);
            j++;
          } else if (lines[j].trim() && /^\s{2,}/.test(lines[j]) && !isBlockStartAt(lines, j) && listItems.length) {
            listItems[listItems.length - 1].body += "\n" + lines[j].trim();
            j++;
          } else {
            break;
          }
        }
        const buildListDom = (startIdx, minIndent) => {
          const first = listItems[startIdx];
          const isTaskList = first.task !== null;
          const listEl = make(first.ordered ? "ol" : "ul", null, "rt-list" + (isTaskList ? " rt-task-list" : ""));
          if (first.ordered && first.startNum > 1) listEl.setAttribute("start", String(first.startNum));
          let k = startIdx;
          while (k < listItems.length) {
            const item = listItems[k];
            if (item.indent < minIndent) break;
            if (item.indent > minIndent) {
              const prevLi = listEl.children[listEl.children.length - 1];
              const sub = buildListDom(k, item.indent);
              if (prevLi) prevLi.append(sub.el);
              else listEl.append(sub.el);
              k = sub.next;
              continue;
            }
            if (item.ordered !== first.ordered) break;
            const li = make("li", null, item.task !== null ? ("rt-task-item" + (item.task ? " is-done" : "")) : "");
            if (item.task !== null) {
              const box = make("span", null, "rt-check" + (item.task ? " is-done" : ""));
              box.setAttribute("aria-hidden", "true");
              const bodySpan = make("span", null, "rt-task-body");
              const segs = item.body.split("\n");
              for (let sIdx = 0; sIdx < segs.length; sIdx++) {
                if (sIdx > 0) bodySpan.append(make("br"));
                renderInlineNodes(segs[sIdx], bodySpan, 0);
              }
              li.append(box, bodySpan);
            } else {
              const segs = item.body.split("\n");
              for (let sIdx = 0; sIdx < segs.length; sIdx++) {
                if (sIdx > 0) li.append(make("br"));
                renderInlineNodes(segs[sIdx], li, 0);
              }
            }
            listEl.append(li);
            k++;
          }
          return { el: listEl, next: k };
        };
        let cursorIdx = 0;
        while (cursorIdx < listItems.length) {
          const built = buildListDom(cursorIdx, listItems[cursorIdx].indent);
          container.append(built.el);
          cursorIdx = built.next;
        }
        i = j; continue;
      }

      // 9. Ordinary paragraph (preserve single newlines as <br>)
      const paraLines = [line];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && !isBlockStartAt(lines, j)) {
        paraLines.push(lines[j]);
        j++;
      }
      const p = make("p", null, "rt-p");
      for (let pIdx = 0; pIdx < paraLines.length; pIdx++) {
        if (pIdx > 0) p.append(make("br"));
        renderInlineNodes(paraLines[pIdx], p, 0);
      }
      container.append(p);
      i = j;
    }
  }

  function renderRichMessageBody(rawText, cls = "body") {
    const text = String(rawText || "");
    const el = make("div", null, cls + " rt-body");
    try {
      renderRichBlocks(text, el, 0);
      if (!el.childNodes.length && text) {
        el.append(document.createTextNode(text));
      }
    } catch {
      el.replaceChildren(document.createTextNode(text));
    }
    return el;
  }
