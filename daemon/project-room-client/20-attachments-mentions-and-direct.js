  async function openThreadView(rootMessageId, { keepPickMode = false, silent = false } = {}) {
    if (!rootMessageId || !ws || !room) return;
    const enteringThread = !activeThread;
    const feedEl = enteringThread ? $("feed") : null;
    const savedAnchor = feedEl ? captureReadAnchor(feedEl) : null;
    const savedScrollTop = feedEl ? (Number(feedEl.scrollTop) || 0) : 0;
    const savedAutoFollow = autoFollowBottom;
    try {
      const res = await request({ action: "thread_view", workspaceDir: ws, rootMessageId });
      if (!res?.ok) throw Error(res?.error || "无法打开话题");
      if (enteringThread && !activeThread) {
        threadReturnAnchor = savedAnchor;
        threadReturnScrollTop = savedScrollTop;
        threadReturnAutoFollow = savedAutoFollow;
      }
      activeThread = {
        rootMessageId: res.rootMessageId,
        threadId: res.threadId,
        title: res.title || "",
        messageIds: new Set(Array.isArray(res.messageIds) ? res.messageIds : []),
        origins: res.origins || {},
        messages: Array.isArray(res.messages) ? res.messages : [],
        error: "",
      };
      if (!keepPickMode) threadPickMode = false;
      render();
      composer();
      if (!silent) notify("已切换到仅看该话题（共 " + activeThread.messageIds.size + " 条，不打扰 AI）。");
    } catch (e) {
      const errMsg = humanizeNetworkError(e, "无法打开话题");
      if (activeThread && activeThread.rootMessageId === rootMessageId) {
        activeThread = { ...activeThread, error: errMsg };
        renderThreadFilterBar();
      }
      if (!silent) {
        notify("打开话题失败：" + errMsg, {
          actionLabel: "重试",
          onAction: () => openThreadView(rootMessageId, { keepPickMode }),
        });
      }
    }
  }

  function exitThreadView() {
    if (!activeThread && !threadPickMode) return;
    const savedAnchor = threadReturnAnchor;
    const savedTop = threadReturnScrollTop;
    const savedAutoFollow = threadReturnAutoFollow;
    threadReturnAnchor = null;
    threadReturnScrollTop = 0;
    threadReturnAutoFollow = true;
    activeThread = null;
    threadPickMode = false;
    render();
    composer();
    const feedEl = $("feed");
    if (feedEl) {
      if (savedAnchor && restoreReadAnchor(feedEl, savedAnchor)) {
        autoFollowBottom = isFeedAtBottom(feedEl, FEED_BOTTOM_THRESHOLD);
      } else if (savedAutoFollow) {
        autoFollowBottom = true;
        scrollFeedToBottom(feedEl);
      } else {
        autoFollowBottom = false;
        adjustFeedScrollTop(feedEl, savedTop);
      }
    }
  }

  async function includeMessageInActiveThread(messageId) {
    if (!activeThread || !messageId || !ws || busy) return;
    busy = true; composer();
    try {
      await request({
        action: "thread_include",
        workspaceDir: ws,
        rootMessageId: activeThread.rootMessageId,
        messageId,
      });
      await openThreadView(activeThread.rootMessageId, { keepPickMode: true, silent: true });
      notify("已把这条消息归入当前话题（不重发、不打扰 AI）。");
    } catch (e) {
      notify("归入话题失败：" + e.message);
    } finally {
      busy = false; composer();
    }
  }

  async function excludeMessageFromActiveThread(messageId) {
    if (!activeThread || !messageId || messageId === activeThread.rootMessageId || !ws || busy) return;
    busy = true; composer();
    try {
      await request({
        action: "thread_exclude",
        workspaceDir: ws,
        rootMessageId: activeThread.rootMessageId,
        messageId,
      });
      await openThreadView(activeThread.rootMessageId, { keepPickMode: threadPickMode, silent: true });
      notify("已从当前话题移出这条消息（原消息仍在群聊中）。");
    } catch (e) {
      notify("移出话题失败：" + e.message);
    } finally {
      busy = false; composer();
    }
  }

  function renderThreadFilterBar() {
    const bar = $("threadFilterBar");
    if (!bar) return;
    if (!activeThread) {
      bar.hidden = true;
      bar.replaceChildren();
      return;
    }
    bar.hidden = false;
    bar.replaceChildren();
    const meta = make("div", null, "thread-filter-meta");
    const rootMsg = messages.find(x => x.id === activeThread.rootMessageId) || activeThread.messages?.[0];
    const preview = activeThread.title || String(rootMsg?.text || "").replace(/\s+/g, " ").trim().slice(0, 42);
    meta.append(
      make("strong", threadPickMode
        ? ("把相关消息归到这一条 · 已含 " + activeThread.messageIds.size + " 条")
        : ("仅看该话题 · 共 " + activeThread.messageIds.size + " 条")),
      ...(preview ? [make("span", "「" + preview + "」", "thread-filter-title")] : []),
      ...(activeThread.error ? [make("span", "更新失败：" + activeThread.error, "badge warn")] : []),
    );
    const acts = make("div", null, "thread-filter-actions");
    if (activeThread.error) {
      acts.append(button("重试", () => void openThreadView(activeThread.rootMessageId, { keepPickMode: threadPickMode }), "compact-btn"));
    }
    acts.append(
      button(threadPickMode ? "完成选择，仅看该话题" : "把相关消息归到这一条", () => {
        threadPickMode = !threadPickMode;
        render();
        composer();
      }, "compact-btn" + (threadPickMode ? " primary" : "")),
      button("返回全群", () => exitThreadView(), "compact-btn"),
    );
    bar.append(meta, acts);
  }

  async function copyPlainText(str) {
    const val = String(str || "");
    if (!val) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(val);
        return true;
      }
    } catch { /* fallback below */ }
    try {
      const ta = make("textarea");
      ta.value = val;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body?.append?.(ta);
      ta.select?.();
      const ok = Boolean(document.execCommand?.("copy"));
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  let attViewerSeq = 0;
  function closeAttachmentViewer() {
    const dlg = $("attachmentViewerDialog");
    if (!dlg) return;
    attViewerSeq += 1;
    const body = $("attViewerBody");
    if (body) body.replaceChildren();
    if (dlg.open) dlg.close();
  }

  function openAttachmentViewer(att, viewerCtx = {}) {
    if (!att || typeof att !== "object") return;
    const dlg = $("attachmentViewerDialog");
    const body = $("attViewerBody");
    const actions = $("attViewerActions");
    const statusEl = $("attViewerStatus");
    const titleEl = $("attViewerTitle");
    const metaEl = $("attViewerMeta");
    const extEl = $("attViewerExt");
    const safeUrl = isSafeUploadUrl(att.url) ? att.url : "";
    const attName = String(att.name || "附件");
    const ext = attachmentExtOf(att);
    const badgeText = (ext || (att.kind === "image" ? "IMG" : "FILE")).toUpperCase().slice(0, 6);
    if (!dlg || !body || !actions) {
      if (safeUrl && typeof window.open === "function") window.open(safeUrl, "_blank", "noopener,noreferrer");
      return;
    }
    const seq = ++attViewerSeq;
    if (extEl) extEl.textContent = badgeText;
    if (titleEl) {
      titleEl.textContent = attName;
      titleEl.title = attName;
    }
    const metaParts = [];
    if (att.kind === "image") metaParts.push("图片");
    else if (isPdfAttachment(att)) metaParts.push("PDF 文档");
    else if (isTextPreviewableAttachment(att)) metaParts.push("文本 / 代码文件");
    else metaParts.push("文件附件");
    if (att.size) metaParts.push(formatBytes(att.size));
    if (att.mime) metaParts.push(String(att.mime).split(";")[0].trim());
    if (metaEl) metaEl.textContent = metaParts.join(" · ");
    if (statusEl) statusEl.textContent = att.path ? ("本机路径：" + att.path) : "";

    body.className = "att-viewer-body";
    body.replaceChildren();
    actions.replaceChildren();

    const dlUrl = buildAttachmentDownloadUrl(att);
    const appendCommonActions = (extraLeading = []) => {
      actions.replaceChildren();
      for (const node of extraLeading) actions.append(node);
      if (att.path) {
        const copyPathBtn = button("复制本机路径", async () => {
          const ok = await copyPlainText(att.path);
          if (statusEl) statusEl.textContent = ok ? "已复制本机路径" : "当前环境暂无法写入剪贴板，请手动选中上方路径复制";
        }, "att-viewer-btn");
        actions.append(copyPathBtn);
      }
      if (safeUrl) {
        const openTab = make("a", "新标签打开", "att-viewer-btn");
        openTab.href = safeUrl;
        openTab.target = "_blank";
        openTab.rel = "noopener noreferrer";
        actions.append(openTab);
        const dlLink = make("a", "下载保存", "att-viewer-btn primary");
        dlLink.href = dlUrl || safeUrl;
        dlLink.setAttribute("download", attName);
        actions.append(dlLink);
      }
    };

    if (att.kind === "image" && safeUrl) {
      let zoomed = false;
      let selectingRegion = false;
      let dragStart = null;
      let selectedRegion = null;
      const stage = make("div", null, "att-viewer-stage");
      const img = make("img", null, "att-viewer-img");
      img.src = safeUrl;
      img.alt = attName;
      const rectEl = make("div", null, "att-region-rect");
      rectEl.hidden = true;
      const pillEl = make("span", "", "att-region-pill");
      rectEl.append(pillEl);
      stage.append(img, rectEl);

      const zoomBtn = button("放大 1:1", null, "att-viewer-btn");
      const selectBtn = button("框选区域", null, "att-viewer-btn");
      const thoughtRegionBtn = button("带选区一起想想", () => {
        if (!selectedRegion) return;
        const attRef = buildThoughtAttachmentPayload(att, {
          messageId: viewerCtx.messageId || "",
          region: selectedRegion,
          index: viewerCtx.index,
        });
        if (!attRef) return;
        closeAttachmentViewer();
        openThoughtWithPayload({
          question: "",
          messageId: viewerCtx.messageId || "",
          versionId: viewerCtx.versionId || "",
          attachments: [attRef],
        });
      }, "att-viewer-btn primary");
      const claimRegionBtn = button("记为精确标注/提异议", () => {
        if (!selectedRegion) return;
        const regCopy = { ...selectedRegion };
        closeAttachmentViewer();
        openImageRegionClaimDialog(att, regCopy, { messageId: viewerCtx.messageId || "", index: viewerCtx.index });
      }, "att-viewer-btn");
      const wholeThoughtBtn = button("带原图一起想想", () => {
        const attRef = buildThoughtAttachmentPayload(att, {
          messageId: viewerCtx.messageId || "",
          index: viewerCtx.index,
        });
        if (!attRef) return;
        closeAttachmentViewer();
        openThoughtWithPayload({
          question: "",
          messageId: viewerCtx.messageId || "",
          versionId: viewerCtx.versionId || "",
          attachments: [attRef],
        });
      }, "att-viewer-btn");

      const refreshImageActions = () => {
        const leading = [zoomBtn, selectBtn];
        if (selectedRegion) {
          if (typeof window.openThoughtTopic === "function") leading.push(thoughtRegionBtn);
          if (room && ws) leading.push(claimRegionBtn);
        } else if (typeof window.openThoughtTopic === "function" && viewerCtx.messageId) {
          leading.push(wholeThoughtBtn);
        }
        appendCommonActions(leading);
      };

      const renderRegionBox = (reg) => {
        if (!reg) {
          rectEl.hidden = true;
          return;
        }
        rectEl.hidden = false;
        rectEl.style.left = (reg.x * 100).toFixed(2) + "%";
        rectEl.style.top = (reg.y * 100).toFixed(2) + "%";
        rectEl.style.width = (reg.width * 100).toFixed(2) + "%";
        rectEl.style.height = (reg.height * 100).toFixed(2) + "%";
        pillEl.textContent = Math.round(reg.width * 100) + "% x " + Math.round(reg.height * 100) + "%";
      };

      const normPointFromEvent = (ev) => {
        const r = typeof img.getBoundingClientRect === "function" ? img.getBoundingClientRect() : null;
        const w = Number(r?.width) || 400;
        const h = Number(r?.height) || 300;
        const left = Number(r?.left) || 0;
        const top = Number(r?.top) || 0;
        const cx = Number(ev?.clientX);
        const cy = Number(ev?.clientY);
        if (!Number.isFinite(cx) || !Number.isFinite(cy) || w <= 0 || h <= 0) return null;
        return {
          x: Math.max(0, Math.min(1, (cx - left) / w)),
          y: Math.max(0, Math.min(1, (cy - top) / h)),
        };
      };

      const onDragStart = (ev) => {
        if (!selectingRegion) return;
        const pt = normPointFromEvent(ev);
        if (!pt) return;
        ev?.preventDefault?.();
        dragStart = pt;
        selectedRegion = null;
        renderRegionBox(null);
      };
      const onDragMove = (ev) => {
        if (!selectingRegion || !dragStart) return;
        const pt = normPointFromEvent(ev);
        if (!pt) return;
        const rx = Math.min(dragStart.x, pt.x);
        const ry = Math.min(dragStart.y, pt.y);
        const rw = Math.abs(pt.x - dragStart.x);
        const rh = Math.abs(pt.y - dragStart.y);
        if (rw >= 0.01 && rh >= 0.01) {
          renderRegionBox(normalizeThoughtRegion({ x: rx, y: ry, width: rw, height: rh }));
        }
      };
      const onDragEnd = (ev) => {
        if (!selectingRegion || !dragStart) return;
        const pt = normPointFromEvent(ev) || dragStart;
        const rx = Math.min(dragStart.x, pt.x);
        const ry = Math.min(dragStart.y, pt.y);
        const rw = Math.abs(pt.x - dragStart.x);
        const rh = Math.abs(pt.y - dragStart.y);
        dragStart = null;
        if (rw >= 0.01 && rh >= 0.01) {
          selectedRegion = normalizeThoughtRegion({ x: rx, y: ry, width: rw, height: rh });
          renderRegionBox(selectedRegion);
          if (statusEl && selectedRegion) {
            statusEl.textContent = "已框选区域（" + Math.round(selectedRegion.x * 100) + "%, " +
              Math.round(selectedRegion.y * 100) + "%, " + Math.round(selectedRegion.width * 100) + "% x " +
              Math.round(selectedRegion.height * 100) + "%），可带选区一起想想或记为精确标注";
          }
        } else {
          selectedRegion = null;
          renderRegionBox(null);
        }
        refreshImageActions();
      };

      stage.addEventListener?.("mousedown", onDragStart);
      stage.addEventListener?.("mousemove", onDragMove);
      stage.addEventListener?.("mouseup", onDragEnd);
      stage.addEventListener?.("pointerdown", onDragStart);
      stage.addEventListener?.("pointermove", onDragMove);
      stage.addEventListener?.("pointerup", onDragEnd);

      const toggleZoom = () => {
        if (selectingRegion) return;
        zoomed = !zoomed;
        img.classList.toggle("is-zoomed", zoomed);
        body.classList.toggle("is-zoomed-wrap", zoomed);
        zoomBtn.textContent = zoomed ? "适应窗口" : "放大 1:1";
      };
      img.onclick = toggleZoom;
      zoomBtn.onclick = () => {
        if (selectingRegion) {
          selectingRegion = false;
          stage.classList.remove("is-selecting");
          selectBtn.classList.remove("is-active");
          selectBtn.textContent = "框选区域";
        }
        toggleZoom();
      };
      selectBtn.onclick = () => {
        selectingRegion = !selectingRegion;
        stage.classList.toggle("is-selecting", selectingRegion);
        selectBtn.classList.toggle("is-active", selectingRegion);
        selectBtn.textContent = selectingRegion ? "退出框选" : "框选区域";
        if (selectingRegion) {
          if (zoomed) {
            zoomed = false;
            img.classList.remove("is-zoomed");
            body.classList.remove("is-zoomed-wrap");
            zoomBtn.textContent = "放大 1:1";
          }
          if (statusEl) statusEl.textContent = "请在图片上按住鼠标拖动框选需要讨论的区域";
        } else {
          dragStart = null;
          selectedRegion = null;
          renderRegionBox(null);
          if (statusEl) statusEl.textContent = att.path ? ("本机路径：" + att.path) : "";
        }
        refreshImageActions();
      };
      body.append(stage);
      refreshImageActions();
    } else if (isPdfAttachment(att) && safeUrl) {
      body.classList.add("is-doc-wrap");
      const frame = make("iframe", null, "att-viewer-pdf");
      frame.src = safeUrl;
      frame.title = attName;
      body.append(frame);
      appendCommonActions();
    } else if (isTextPreviewableAttachment(att) && safeUrl) {
      body.classList.add("is-doc-wrap");
      const loading = make("div", "正在加载文本内容…", "small");
      body.append(loading);
      appendCommonActions();
      void (async () => {
        try {
          const res = await fetch(safeUrl, {
            mode: "same-origin",
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.timeout(15000),
          });
          if (seq !== attViewerSeq) return;
          if (!res.ok) throw Error("读取失败（HTTP " + res.status + "）");
          const rawText = await res.text();
          if (seq !== attViewerSeq) return;
          const truncated = rawText.length > TEXT_PREVIEW_MAX_CHARS;
          const displayText = truncated ? rawText.slice(0, TEXT_PREVIEW_MAX_CHARS) : rawText;
          body.replaceChildren();
          if (truncated) {
            body.append(make(
              "div",
              "文件较长（共 " + rawText.length.toLocaleString() + " 字），已展示前 " + TEXT_PREVIEW_MAX_CHARS.toLocaleString() + " 字；完整内容请点击下方「下载保存」或「复制本机路径」。",
              "att-viewer-trunc-note",
            ));
          }
          const pre = make("pre", displayText, "att-viewer-code");
          body.append(pre);
          let wrapped = false;
          const wrapBtn = button("自动换行", () => {
            wrapped = !wrapped;
            pre.classList.toggle("is-wrap", wrapped);
            wrapBtn.textContent = wrapped ? "取消换行" : "自动换行";
          }, "att-viewer-btn");
          const copyTextBtn = button("复制原文", async () => {
            const ok = await copyPlainText(displayText);
            if (statusEl) statusEl.textContent = ok ? (truncated ? "已复制前段展示内容" : "已复制文件原文") : "当前环境暂无法写入剪贴板";
          }, "att-viewer-btn");
          appendCommonActions([wrapBtn, copyTextBtn]);
        } catch (err) {
          if (seq !== attViewerSeq) return;
          body.replaceChildren(make("div", "无法直接预览文本内容：" + (err?.message || "请尝试下载保存"), "att-viewer-trunc-note"));
        }
      })();
    } else {
      const card = make("div", null, "att-viewer-file-card");
      card.append(
        make("span", badgeText, "att-viewer-big-ext"),
        make("strong", attName),
        make("small", metaParts.join(" · "), "small"),
        make("p", safeUrl ? "该文件格式暂不支持网页内嵌阅读，可直接点击下方「下载保存」或复制本机路径打开。" : "该附件仅记录了本机路径，可点击下方「复制本机路径」在本机直接打开。", "small"),
      );
      if (att.path) card.append(make("div", att.path, "att-viewer-path-box"));
      body.append(card);
      appendCommonActions();
    }

    if (!dlg.open) dlg.showModal();
    notifyParentDraftDirty();
  }

  if ($("attViewerClose")) $("attViewerClose").onclick = () => closeAttachmentViewer();
  if ($("attachmentViewerDialog")) {
    $("attachmentViewerDialog").addEventListener?.("click", e => {
      if (e?.target === $("attachmentViewerDialog")) closeAttachmentViewer();
    });
    $("attachmentViewerDialog").addEventListener?.("close", () => {
      attViewerSeq += 1;
      const body = $("attViewerBody");
      if (body) body.replaceChildren();
      notifyParentDraftDirty();
      flushDeferredLiveSync();
      flushPendingHotReload();
    });
  }

  function readFileAsBase64(file) {
    if (typeof FileReader === "function") {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(Error("读取文件失败。"));
        reader.onload = () => {
          const raw = typeof reader.result === "string" ? reader.result : "";
          const idx = raw.indexOf(",");
          resolve(idx >= 0 ? raw.slice(idx + 1) : raw);
        };
        reader.readAsDataURL(file);
      });
    }
    if (typeof file?.arrayBuffer === "function") {
      return file.arrayBuffer().then(buf => {
        const bytes = new Uint8Array(buf);
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return typeof btoa === "function" ? btoa(bin) : "";
      });
    }
    return Promise.reject(Error("当前环境不支持读取文件。"));
  }

  function renderAttachmentList() {
    const box = $("attachmentList");
    if (!box) return;
    box.replaceChildren();
    const curWs = ws;
    const curAtts = getRoomAttachments(curWs);
    const curUploading = getRoomUploadingCount(curWs);
    if (!curAtts.length && !curUploading) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    for (let i = 0; i < curAtts.length; i++) {
      const att = curAtts[i];
      const chip = make("span", null, "att-chip");
      const previewBtn = make("button", null, "att-chip-preview");
      previewBtn.type = "button";
      previewBtn.title = (att.name || "附件") + (att.size ? " (" + formatBytes(att.size) + ")" : "") + " · 点击先预览";
      previewBtn.onclick = () => openAttachmentViewer(att, { index: i });
      if (att.kind === "image" && isSafeUploadUrl(att.url)) {
        const img = make("img", null, "att-thumb");
        img.src = att.url;
        img.alt = att.name || "图片";
        previewBtn.append(img);
      } else {
        const ext = (attachmentExtOf(att) || "FILE").toUpperCase().slice(0, 6);
        previewBtn.append(make("span", ext, "msg-file-ext"));
      }
      const nameEl = make("span", att.name || "附件", "att-chip-name");
      previewBtn.append(nameEl);
      if (att.size) previewBtn.append(make("span", formatBytes(att.size), "att-chip-size"));
      chip.append(previewBtn);
      const rmBtn = button("×", () => {
        const nextList = getRoomAttachments(curWs).filter((_, idx) => idx !== i);
        setRoomAttachments(curWs, nextList);
        persistRoomAttachmentsToDraft(curWs);
        if (sameWs(ws, curWs)) composer();
      }, "att-chip-rm");
      rmBtn.disabled = busy;
      rmBtn.title = "移除附件";
      rmBtn.setAttribute("aria-label", "移除附件 " + (att.name || ""));
      chip.append(rmBtn);
      box.append(chip);
    }
    if (curUploading > 0) {
      box.append(make("span", "正在上传 " + curUploading + " 个附件…", "att-chip"));
    }
  }

  async function uploadRoomFiles(fileList) {
    const originWs = ws;
    if (!originWs || !room || busy) return;
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    const roomLeft = MAX_ATTACHMENTS - getRoomAttachments(originWs).length - getRoomUploadingCount(originWs);
    if (roomLeft <= 0) {
      if (sameWs(ws, originWs)) notify("单条消息最多附带 " + MAX_ATTACHMENTS + " 个附件。");
      return;
    }
    const batch = files.slice(0, roomLeft);
    if (files.length > batch.length && sameWs(ws, originWs)) {
      notify("已达到单条消息 " + MAX_ATTACHMENTS + " 个附件上限，多余文件未上传。");
    }
    for (const file of batch) {
      if (!Number(file.size)) {
        if (sameWs(ws, originWs)) notify("文件为空（0 字节），未上传。");
        continue;
      }
      if (Number(file.size) > MAX_UPLOAD_BYTES) {
        if (sameWs(ws, originWs)) notify("「" + (file.name || "附件") + "」超过 20MB 上限，未上传。");
        continue;
      }
      deltaRoomUploadingCount(originWs, 1);
      if (sameWs(ws, originWs)) composer();
      try {
        const dataBase64 = await readFileAsBase64(file);
        const extGuess = file.type?.includes("png") ? ".png"
          : file.type?.includes("jpeg") ? ".jpg"
          : file.type?.includes("webp") ? ".webp"
          : file.type?.includes("gif") ? ".gif"
          : file.type?.includes("pdf") ? ".pdf" : "";
        const name = file.name || ("截图-" + new Date().toTimeString().slice(0, 8).replace(/:/g, "") + (extGuess || ".png"));
        const res = await fetch("/api/exoskeleton/project-room/upload", {
          method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, mime: file.type || "", dataBase64 }),
          signal: AbortSignal.timeout(45000),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.ok !== true || !data.attachment) {
          throw Error(data?.error || "附件上传失败。");
        }
        const a = data.attachment;
        const nextList = [
          ...getRoomAttachments(originWs),
          { id: a.id, name: a.name, kind: a.kind, mime: a.mime, size: a.size, path: a.path, url: a.url },
        ];
        setRoomAttachments(originWs, nextList);
        persistRoomAttachmentsToDraft(originWs);
      } catch (e) {
        if (sameWs(ws, originWs)) notify("附件上传失败：" + (e.message || "稍后重试"));
      } finally {
        deltaRoomUploadingCount(originWs, -1);
        if (sameWs(ws, originWs)) composer();
        flushPendingHotReload();
      }
    }
  }

  function fuzzyScoreMember(p, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return p.busy ? 100 : p.active ? 80 : 40;
    const shortN = shortMemberName(p).toLowerCase();
    const fullN = (cleanExposedUuid(p.name || "") || String(p.name || "")).toLowerCase();
    const info = hostInfo(p.hostId);
    const hay = [shortN, fullN, label(p).toLowerCase(), info.short.toLowerCase(), info.label.toLowerCase(),
      String(p.hostId || "").toLowerCase(), String(p.projectName || "").toLowerCase(), String(p.sessionHint || "").toLowerCase()].join(" ");
    if (shortN === q || fullN === q || info.short.toLowerCase() === q || String(p.hostId || "").toLowerCase() === q) return 200;
    if (shortN.startsWith(q) || fullN.startsWith(q) || info.short.toLowerCase().startsWith(q)) return 160;
    if (hay.includes(q)) return 120;
    // Subsequence fuzzy match
    let qi = 0;
    for (let i = 0; i < hay.length && qi < q.length; i++) {
      if (hay[i] === q[qi]) qi++;
    }
    return qi === q.length ? 60 : 0;
  }

  const memberCoreName = p => {
    const raw = cleanExposedUuid(p?.name || "") || shortMemberName(p);
    const stripped = raw.replace(/^(?:反重力|Antigravity|Codex|DSH|机主|手机)\s*[·•\-—:：]\s*/i, "").trim();
    return stripped || raw;
  };

  const MENTION_BOUNDARY_BEFORE = ch => !ch || /[\s，。！？、；：（）()\[\]【】,"'“”]/.test(ch);
  const MENTION_BOUNDARY_AFTER = ch => !ch || /[\s，。！？、；：（）()\[\]【】,.!?:;,"'“”]/.test(ch);

  function maskRange(str, start, length) {
    return str.slice(0, start) + " ".repeat(Math.max(0, length)) + str.slice(start + length);
  }

  function stripCodeSegments(str) {
    return String(str || "")
      .replace(/```[\s\S]*?```/g, m => " ".repeat(m.length))
      .replace(/`[^`\n]*`/g, m => " ".repeat(m.length));
  }

  function findBoundedTagIndex(text, tag) {
    if (!text || !tag) return -1;
    const lowerText = text.toLowerCase();
    const lowerTag = tag.toLowerCase();
    let from = 0;
    while (from <= lowerText.length - lowerTag.length) {
      const idx = lowerText.indexOf(lowerTag, from);
      if (idx < 0) return -1;
      if (MENTION_BOUNDARY_BEFORE(text[idx - 1]) && MENTION_BOUNDARY_AFTER(text[idx + tag.length])) {
        return idx;
      }
      from = idx + 1;
    }
    return -1;
  }

  function analyzeTextMentions(rawText, activeBindings = []) {
    const pool = targetable();
    const text = String(rawText || "");
    if (!text) return { matchedIds: [], unmatched: [] };
    // 1. Mask out spans already explicitly bound to specific member IDs (prevents duplicate-name re-matching!).
    let work = text;
    for (const b of activeBindings) {
      if (!b?.tag) continue;
      const idx = findBoundedTagIndex(work, b.tag);
      if (idx >= 0) work = maskRange(work, idx, b.tag.length);
    }
    const found = [];
    const addId = id => { if (id && !found.includes(id)) found.push(id); };
    // Strip code blocks/inline code before scanning free-typed @mentions.
    let scan = stripCodeSegments(work);

    // 2. Parse free-typed @mentions against current room members.
    if (pool.length) {
      const namedPool = pool.map(p => {
        const names = [...new Set([uniqueMentionLabel(p, pool), shortMemberName(p), cleanExposedUuid(p.name || ""), label(p)].filter(Boolean))]
          .sort((a, b) => b.length - a.length);
        return { p, names };
      }).sort((a, b) => (b.names[0]?.length || 0) - (a.names[0]?.length || 0));

      for (let i = 0; i < scan.length; i++) {
        if (scan[i] !== "@" || !MENTION_BOUNDARY_BEFORE(scan[i - 1])) continue;
        const after = scan.slice(i + 1);
        if (!after) continue;
        let matchedLen = 0;
        const afterLower = after.toLowerCase();
        for (const entry of namedPool) {
          for (const nm of entry.names) {
            if (nm && afterLower.startsWith(nm.toLowerCase()) && MENTION_BOUNDARY_AFTER(after[nm.length])) {
              addId(entry.p.id);
              matchedLen = 1 + nm.length;
              break;
            }
          }
          if (matchedLen) break;
        }
        if (matchedLen) {
          scan = maskRange(scan, i, matchedLen);
          i += matchedLen - 1;
          continue;
        }
        const tokMatch = after.match(/^([^\s@，。！？、；：（）()\[\]【】,.!?:;,"'“”]{1,32})/);
        if (!tokMatch) continue;
        const tok = tokMatch[1];
        const q = tok.toLowerCase();
        const exactCoreHits = pool.filter(p => memberCoreName(p).toLowerCase() === q);
        if (exactCoreHits.length === 1) {
          addId(exactCoreHits[0].id);
          scan = maskRange(scan, i, 1 + tok.length);
          i += tok.length;
          continue;
        }
        const prefixHits = pool.filter(p => {
          const s = shortMemberName(p).toLowerCase();
          const f = (cleanExposedUuid(p.name || "") || "").toLowerCase();
          const c = memberCoreName(p).toLowerCase();
          const hs = hostInfo(p.hostId).short.toLowerCase();
          const hid = String(p.hostId || "").toLowerCase();
          return s === q || f === q || c === q || hs === q || hid === q ||
            (q.length >= 2 && (s.startsWith(q) || f.startsWith(q) || c.startsWith(q) || hs.startsWith(q) || hid.startsWith(q)));
        });
        if (prefixHits.length) {
          for (const h of prefixHits) addId(h.id);
          scan = maskRange(scan, i, 1 + tok.length);
          i += tok.length;
          continue;
        }
        if (q.length >= 2) {
          const subHits = pool.filter(p => {
            const hay = [shortMemberName(p), cleanExposedUuid(p.name || ""), memberCoreName(p), p.projectName || ""].join(" ").toLowerCase();
            return hay.includes(q);
          });
          if (subHits.length) {
            for (const h of subHits) addId(h.id);
            scan = maskRange(scan, i, 1 + tok.length);
            i += tok.length;
          }
        }
      }
    }

    // 3. Collect remaining unmatched @tokens that look like intentional member mentions (exclude emails & pure code/domains).
    const unmatched = [];
    for (let i = 0; i < scan.length; i++) {
      if (scan[i] !== "@" || !MENTION_BOUNDARY_BEFORE(scan[i - 1])) continue;
      const after = scan.slice(i + 1);
      const tokMatch = after.match(/^([^\s@，。！？、；：（）()\[\]【】,.!?:;,"'“”]{1,32})/);
      if (!tokMatch) continue;
      const tok = tokMatch[1];
      if (!tok || /^[\d._-]+$/.test(tok) || /\.[a-z]{2,8}$/i.test(tok)) continue;
      unmatched.push({ token: "@" + tok, start: i, end: i + 1 + tok.length });
    }
    return { matchedIds: found, unmatched };
  }

  function syncAddressingState() {
    if (!room) {
      targets = [];
      selectedRefs = undefined;
      return;
    }
    const textVal = $("text")?.value || "";
    const poolIds = new Set(targetable().map(p => p.id));

    // Keep only explicit structured bindings whose member still exists and whose @tag is still in text.
    let remainingForBindings = textVal;
    const nextBindings = [];
    for (const b of boundMentions) {
      if (!b || !poolIds.has(b.id) || !b.tag) continue;
      const idx = findBoundedTagIndex(remainingForBindings, b.tag);
      if (idx >= 0) {
        nextBindings.push(b);
        remainingForBindings = maskRange(remainingForBindings, idx, b.tag.length);
      }
    }
    boundMentions = nextBindings;

    // Parse only free-typed text NOT already covered by explicit structured bindings.
    const { matchedIds: freeTextIds } = analyzeTextMentions(textVal, boundMentions);

    // Prune non-text-bound dialog selections if member left the room.
    manualTargets = manualTargets.filter(id => poolIds.has(id) && !textBoundMentionIds.has(id));

    const combined = [];
    const pushUnique = id => { if (id && poolIds.has(id) && !combined.includes(id)) combined.push(id); };
    const replyAuthor = reply && !replySilent ? resolveReplyAuthor(reply) : null;
    if (replyAuthor) pushUnique(replyAuthor.id);
    for (const b of boundMentions) pushUnique(b.id);
    for (const id of manualTargets) pushUnique(id);
    for (const id of freeTextIds) pushUnique(id);

    if (combined.length > 0) {
      const chosen = recipients(combined);
      targets = chosen.map(p => p.id);
      const pinned = hasRecipientRefs()
        ? (chosen.every(p => typeof p.recipientRef === "string" && /^[a-f0-9]{32}$/.test(p.recipientRef))
          ? Object.fromEntries(chosen.map(p => [p.id, p.recipientRef])) : undefined)
        : undefined;
      selectedRefs = pinned;
      if ($("mode")) $("mode").value = "target";
    } else {
      targets = [];
      selectedRefs = undefined;
      if ($("mode")) {
        if (reply && replySilent) $("mode").value = "silent";
        else $("mode").value = (directoryWarning() && defaultSendMode === "all") ? "" : defaultSendMode;
      }
    }
  }

  function cancelMentionBlurClose() {
    if (mentionBlurTimer) {
      clearTimeout(mentionBlurTimer);
      mentionBlurTimer = null;
    }
  }

  function closeMentionPopup() {
    cancelMentionBlurClose();
    mentionState.open = false;
    mentionState.query = "";
    mentionState.start = -1;
    mentionState.end = -1;
    mentionState.activeIdx = 0;
    mentionState.items = [];
    const pop = $("mentionPopup");
    if (pop) { pop.hidden = true; pop.replaceChildren(); }
  }

  function selectMentionOption(member) {
    if (!member || !room || busy) return;
    const box = $("text");
    const tag = "@" + uniqueMentionLabel(member, targetable());
    if (mentionState.open && mentionState.start >= 0 && mentionState.end >= mentionState.start) {
      const before = box.value.slice(0, mentionState.start);
      const after = box.value.slice(mentionState.end);
      const insert = tag + " ";
      box.value = before + insert + after;
      const pos = before.length + insert.length;
      try { box.setSelectionRange(pos, pos); } catch { /* ignore */ }
    } else {
      const start = box.selectionStart ?? box.value.length;
      const end = box.selectionEnd ?? start;
      const prefix = start > 0 && !/\s$/.test(box.value.slice(0, start)) ? " " : "";
      const insert = prefix + tag + " ";
      box.value = box.value.slice(0, start) + insert + box.value.slice(end);
      const pos = start + insert.length;
      try { box.setSelectionRange(pos, pos); } catch { /* ignore */ }
    }
    if (!boundMentions.some(b => b.id === member.id && b.tag === tag)) {
      boundMentions.push({ id: member.id, tag });
    }
    autoInsertedMentionTags.add(tag);
    pickInsertedSpan = null;
    hideUnknownMentionNotice();
    closeMentionPopup();
    autoGrowTextarea();
    syncCurrentDraftSnapshot();
    composer();
    box.focus();
  }

  function renderMentionPopup() {
    const pop = $("mentionPopup");
    if (!pop) return;
    if (!mentionState.open || !mentionState.items.length) {
      pop.hidden = true;
      pop.replaceChildren();
      return;
    }
    pop.hidden = false;
    pop.replaceChildren();
    const head = make("div", null, "mention-popup-head");
    head.append(
      make("span", mentionState.query ? ("匹配「" + mentionState.query + "」的成员") : "选择要 @ 提醒的成员"),
      make("span", "↑↓ 选择 · Enter 确认"),
    );
    pop.append(head);
    const pool = targetable();
    mentionState.items.forEach((p, idx) => {
      const opt = make("button", null, "mention-option" + (idx === mentionState.activeIdx ? " is-active" : ""));
      opt.type = "button";
      opt.setAttribute("role", "option");
      opt.setAttribute("aria-selected", String(idx === mentionState.activeIdx));
      const dotCls = p.liveState === "waiting" ? "dot waiting" : (p.busy ? "dot working" : ("dot" + (p.active ? " on" : "")));
      const info = hostInfo(p.hostId);
      const stateLabel = p.liveState === "waiting" ? "等你指示" : p.busy ? "干活中" : p.muted ? "已静音" : p.active ? "在线" : "闲置";
      opt.append(
        make("span", null, dotCls),
        make("span", uniqueMentionLabel(p, pool), "mention-option-name"),
        make("span", info.short + " · " + stateLabel, "mention-option-meta"),
      );
      opt.onmousedown = e => { e?.preventDefault?.(); };
      opt.onclick = () => selectMentionOption(p);
      pop.append(opt);
    });
  }

  function updateMentionPopupFromCaret() {
    const box = $("text");
    if (!box || !room || busy) { closeMentionPopup(); return; }
    const pool = targetable();
    if (!pool.length) { closeMentionPopup(); return; }
    const val = box.value || "";
    const caret = Number.isFinite(box.selectionStart) ? box.selectionStart : val.length;
    const before = val.slice(0, caret);
    const m = before.match(/(?:^|[\s，。！？、；：（）()\[\]【】])@([^\s@]{0,32})$/);
    if (!m) { closeMentionPopup(); return; }
    const query = m[1] || "";
    const atIndex = before.lastIndexOf("@");
    const ranked = pool
      .map(p => ({ p, score: fuzzyScoreMember(p, query) }))
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score || Number(b.p.busy) - Number(a.p.busy) || Number(b.p.active) - Number(a.p.active))
      .map(x => x.p);
    if (!ranked.length) { closeMentionPopup(); return; }
    const prevActiveId = mentionState.items[mentionState.activeIdx]?.id;
    cancelMentionBlurClose();
    mentionState.open = true;
    mentionState.query = query;
    mentionState.start = atIndex;
    mentionState.end = caret;
    mentionState.items = ranked.slice(0, 12);
    const keepIdx = prevActiveId ? mentionState.items.findIndex(p => p.id === prevActiveId) : -1;
    mentionState.activeIdx = keepIdx >= 0 ? keepIdx : 0;
    renderMentionPopup();
  }

  function autoGrowTextarea() {
    const box = $("text");
    if (!box || userPinnedComposerHeight > 0) return;
    const val = box.value || "";
    if (!val || (!val.includes("\n") && val.length < 42)) {
      box.style.height = DEFAULT_COMPOSER_H + "px";
      return;
    }
    box.style.height = DEFAULT_COMPOSER_H + "px";
    const sh = Number(box.scrollHeight) || DEFAULT_COMPOSER_H;
    const nextH = Math.max(DEFAULT_COMPOSER_H, Math.min(160, sh));
    box.style.height = nextH + "px";
  }

  function insertMentionIntoComposer(member, focusInput = true) {
    if (!room || busy || !member?.canSend) return;
    if (!room.participants?.some(p => p.id === member.id)) {
      notify("该成员尚未加入当前群，请先点击「拉人进群」邀请。");
      return;
    }
    const tag = "@" + uniqueMentionLabel(member, targetable());
    const already = boundMentions.some(b => b.id === member.id) || manualTargets.includes(member.id) || targets.includes(member.id);
    if (already && !focusInput) {
      boundMentions = boundMentions.filter(b => b.id !== member.id);
      manualTargets = manualTargets.filter(id => id !== member.id);
      textBoundMentionIds.delete(member.id);
    } else {
      if (!boundMentions.some(b => b.id === member.id && b.tag === tag)) {
        boundMentions.push({ id: member.id, tag });
      }
      autoInsertedMentionTags.add(tag);
      const box = $("text");
      if (!box.value.includes(tag)) {
        const start = box.selectionStart ?? box.value.length;
        const end = box.selectionEnd ?? start;
        const prefix = start > 0 && !/\s$/.test(box.value.slice(0, start)) ? " " : "";
        const insert = prefix + tag + " ";
        box.value = box.value.slice(0, start) + insert + box.value.slice(end);
        const pos = start + insert.length;
        try { box.setSelectionRange(pos, pos); } catch { /* ignore */ }
      }
    }
    hideUnknownMentionNotice();
    autoGrowTextarea();
    syncCurrentDraftSnapshot();
    composer();
    if (focusInput) $("text").focus();
  }

  function formatDurationCn(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    if (s < 60) return s + "秒";
    const m = Math.floor(s / 60), r = s % 60;
    if (m < 60) return r > 0 ? (m + "分" + r + "秒") : (m + "分钟");
    const h = Math.floor(m / 60), rm = m % 60;
    return rm > 0 ? (h + "小时" + rm + "分") : (h + "小时");
  }

  const LIVE_WAIT_MAX_SEC = 15 * 60;

  function formatEtaHint(member, elapsedSec, isQueued) {
    const safeSec = Math.max(0, Math.floor(Number(elapsedSec) || 0));
    if (safeSec > LIVE_WAIT_MAX_SEC) {
      return "等待已超过 15 分钟，可核对对方当前状态或重新 @Ta";
    }
    const base = "已等 " + formatDurationCn(safeSec);
    const typ = Number(member?.typicalReplySec);
    if (Number.isFinite(typ) && typ > 0) {
      const rem = typ - safeSec;
      if (rem > 8) return base + " · 按近期记录约 " + formatDurationCn(rem) + " 后回";
      return base + " · 近期通常约 " + formatDurationCn(typ) + " 内回";
    }
    if (isQueued) return base + " · 做完手头这步后接手";
    return base + " · 处理完会自动回复";
  }

  let liveClockTimer = null;
  function scheduleLiveClockTick() {
    if (liveClockTimer || typeof setTimeout !== "function" || typeof document?.querySelectorAll !== "function") return;
    if (!document.querySelectorAll("[data-live-since]").length) return;
    liveClockTimer = setTimeout(() => {
      liveClockTimer = null;
      updateLiveElapsedClocks();
      scheduleLiveClockTick();
    }, 1000);
  }
  function formatWorkClock(elapsedSec, etaMin, etaText) {
    const spent = "已用 " + formatDurationCn(elapsedSec);
    if (Number.isFinite(etaMin) && etaMin > 0 && elapsedSec > etaMin * 60 + 15) {
      return spent + " · 原预计 " + (etaText || ("约 " + etaMin + " 分钟")) + "（仍在推进）";
    }
    return spent + (etaText ? (" · 预计 " + etaText) : "");
  }
  function updateLiveElapsedClocks() {
    if (typeof document?.querySelectorAll !== "function") return;
    const nodes = document.querySelectorAll("[data-live-since]");
    if (!nodes.length) return;
    const nowMs = Date.now();
    for (const el of nodes) {
      const sinceMs = Number(el.dataset?.liveSince || 0);
      if (!sinceMs) continue;
      const elapsedSec = Math.max(0, Math.floor((nowMs - sinceMs) / 1000));
      if (el.dataset?.liveKind === "work") {
        const etaMin = Number(el.dataset?.workEtaMin || 0);
        el.textContent = formatWorkClock(elapsedSec, etaMin > 0 ? etaMin : NaN, el.dataset?.workEtaText || "");
        continue;
      }
      if (elapsedSec > LIVE_WAIT_MAX_SEC) {
        if (el.dataset) delete el.dataset.liveSince;
        const rowEl = el.parentNode;
        const stripEl = rowEl?.parentNode;
        if (rowEl && typeof rowEl.remove === "function") {
          rowEl.remove();
          if (stripEl && stripEl.childNodes?.length === 0 && typeof stripEl.remove === "function") {
            stripEl.remove();
          }
        } else {
          el.textContent = "";
        }
        continue;
      }
      const typ = Number(el.dataset?.typicalSec || 0);
      const isQueued = el.dataset?.liveQueued === "1";
      el.textContent = formatEtaHint(typ > 0 ? { typicalReplySec: typ } : null, elapsedSec, isQueued);
    }
  }

  function renderActiveWorkBar() {
    const bar = $("workStatusBar");
    if (!bar) return;
    const items = Array.isArray(room?.activeWork) ? room.activeWork : [];
    if (!items.length) {
      bar.hidden = true;
      bar.replaceChildren();
      return;
    }
    bar.hidden = false;
    bar.replaceChildren();
    const head = make("div", null, "work-status-head");
    head.append(
      make("span", null, "live-dot working"),
      make("span", "当前有 " + items.length + " 位成员正在推进后续任务，本轮讨论尚未结束"),
    );
    bar.append(head);
    const list = make("div", null, "work-status-list");
    for (const w of items) {
      const scopeCls = w.scope === "long" ? "is-long" : "is-medium";
      const row = make("div", null, "work-status-row " + scopeCls);
      row.append(
        make("span", null, "live-dot working"),
        make("span", shortMemberName({ name: w.name, id: w.participantId }), "live-reply-who"),
        make("span", w.scopeLabel || (w.scope === "long" ? "长程任务" : "中程任务"), "work-scope-pill " + scopeCls),
        make("span", "正在：" + (w.task || "推进任务"), "live-reply-what"),
      );
      const sinceMs = Date.parse(w.startedAt || w.updatedAt || "") || Date.now();
      const elapsedSec = Math.max(0, Math.floor((Date.now() - sinceMs) / 1000));
      const etaMin = Number(w.etaMinutes || 0);
      const clockEl = make("span", formatWorkClock(elapsedSec, etaMin > 0 ? etaMin : NaN, w.etaText || ""), "live-reply-eta");
      clockEl.dataset.liveSince = String(sinceMs);
      clockEl.dataset.liveKind = "work";
      if (etaMin > 0) clockEl.dataset.workEtaMin = String(etaMin);
      if (w.etaText) clockEl.dataset.workEtaText = String(w.etaText);
      row.append(clockEl);
      if (w.messageId) {
        row.append(button("看原话", () => jumpToRoomMessage(w.messageId), "link small"));
      }
      list.append(row);
    }
    bar.append(list);
  }

  function renderActiveMentionsBar() {
    const bar = $("activeMentionsBar");
    if (!bar) return;
    bar.replaceChildren();
    const chosen = recipients(targets);
    // Only show micro-bar when there are multiple recipients or manual non-reply targets to allow quick one-click removal.
    const replyAuthor = reply && !replySilent ? resolveReplyAuthor(reply) : null;
    const onlyReplyAuthor = chosen.length === 1 && replyAuthor && chosen[0].id === replyAuthor.id;
    if (!chosen.length || onlyReplyAuthor) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    for (const p of chosen) {
      const disp = uniqueMentionLabel(p);
      const chip = make("span", null, "active-mention-chip");
      chip.append(make("span", "@" + disp));
      const rm = button("×", () => {
        const tags = [...new Set([
          ...boundMentions.filter(b => b.id === p.id).map(b => b.tag),
          "@" + disp,
          "@" + shortMemberName(p),
        ])];
        boundMentions = boundMentions.filter(b => b.id !== p.id);
        manualTargets = manualTargets.filter(id => id !== p.id);
        textBoundMentionIds.delete(p.id);
        if (replyAuthor && replyAuthor.id === p.id) replySilent = true;
        const box = $("text");
        if (box && tags.length) {
          box.value = stripMentionTagsFromText(box.value, tags);
        }
        syncCurrentDraftSnapshot();
        composer();
      });
      rm.title = "移除 @" + disp;
      chip.append(rm);
      bar.append(chip);
    }
  }

  function activeTempExcludedIds() {
    if (!room || !Array.isArray(room.participants)) return [];
    const valid = new Set(room.participants.filter(p => p && !p.muted).map(p => p.id));
    for (const id of [...tempExcludedIds]) {
      if (!valid.has(id)) tempExcludedIds.delete(id);
    }
    return [...tempExcludedIds];
  }

  function renderExcludePopup(fromHeader = false) {
    const pop = $("excludePopup");
    if (!pop) return;
    pop.classList?.toggle?.("from-header", Boolean(fromHeader));
    pop.replaceChildren();
    const parts = Array.isArray(room?.participants) ? room.participants : [];
    const head = make("div", null, "exclude-popup-head");
    head.append(make("span", fromHeader ? "本次排除或永久静音成员" : "本次全群发临时排除（发完自动清）"));
    const clearBtn = button("清空", () => {
      tempExcludedIds.clear();
      renderExcludePopup(fromHeader);
      composer();
    }, "link small");
    clearBtn.disabled = tempExcludedIds.size === 0;
    head.append(clearBtn);
    pop.append(head);
    for (const p of parts) {
      const row = make("label", null, "exclude-row" + (p.muted ? " is-muted-row" : ""));
      const cb = make("input");
      cb.type = "checkbox";
      cb.checked = Boolean(p.muted || tempExcludedIds.has(p.id));
      cb.disabled = Boolean(p.muted || busy);
      cb.onchange = () => {
        if (cb.checked) tempExcludedIds.add(p.id);
        else tempExcludedIds.delete(p.id);
        renderExcludePopup(fromHeader);
        composer();
      };
      const nameSpan = make("span", shortMemberName(p), "grow");
      row.append(cb, nameSpan);
      if (!p.muted && tempExcludedIds.has(p.id)) row.append(make("span", "本次排除", "badge warn"));
      const muteToggle = button(p.muted ? "已静音" : "静音", ev => {
        ev?.preventDefault?.();
        ev?.stopPropagation?.();
        closeExcludePopup();
        void toggleMemberMute(p);
      }, "exclude-mute-toggle" + (p.muted ? " is-muted" : ""));
      muteToggle.disabled = busy;
      muteToggle.title = p.muted ? "点击取消该成员免打扰" : "点击设为免打扰（全群发自动跳过）";
      row.append(muteToggle);
      pop.append(row);
    }
  }

  function toggleExcludePopup(fromHeader = false) {
    const pop = $("excludePopup");
    if (!pop || busy || !room) return;
    const wasSameSourceOpen = !pop.hidden && Boolean(pop.classList?.contains?.("from-header")) === Boolean(fromHeader);
    closeAllPopovers();
    if (!wasSameSourceOpen) {
      renderExcludePopup(fromHeader);
      pop.hidden = false;
      if ($("excludeBtn")) $("excludeBtn").setAttribute("aria-expanded", String(!fromHeader));
      if ($("quickMuteExcludeBtn")) $("quickMuteExcludeBtn").setAttribute("aria-expanded", String(fromHeader));
    }
  }

  if ($("excludeBtn")) {
    $("excludeBtn").onmousedown = e => { e?.preventDefault?.(); e?.stopPropagation?.(); };
    $("excludeBtn").onclick = e => {
      e?.stopPropagation?.();
      toggleExcludePopup(false);
    };
  }
  if ($("quickMuteExcludeBtn")) {
    $("quickMuteExcludeBtn").onmousedown = e => { e?.preventDefault?.(); e?.stopPropagation?.(); };
    $("quickMuteExcludeBtn").onclick = e => {
      e?.stopPropagation?.();
      if (!room || busy) return;
      if ((room.participants?.length || 0) > 0) toggleExcludePopup(true);
      else openMembersDialog();
    };
  }

  function resolveLiveMember(member) {
    if (!member || !member.id) return member;
    return (room?.participants || []).find(p => p && p.id === member.id) || member;
  }

  function updateAvatarMuteAppearance(el, textLabel, hostCls, muted) {
    if (!el) return;
    el.className = el.className
      .split(/\s+/)
      .filter(c => c && c !== "is-muted" && !c.startsWith("host-"))
      .concat(hostCls ? [hostCls] : [])
      .concat(muted ? ["is-muted"] : [])
      .join(" ");
    el.replaceChildren(document.createTextNode(textLabel || ""));
    if (muted) {
      el.append(make("span", "静", "avatar-mute-tag"));
    }
  }

  async function copyMemberLocation(member, convOverride = null) {
    const live = resolveLiveMember(member);
    if (!live) return;
    const info = hostInfo(live.hostId);
    const sid = convOverride?.sessionId || live.sessionHint || live.id || "";
    const dir = convOverride?.workspaceDir || live.workspaceDir || "";
    const text = [info.short, convOverride?.title || live.name, sid ? ("sessionId=" + sid) : "", dir ? ("dir=" + dir) : ""].filter(Boolean).join(" | ");
    const ok = await copyPlainText(text);
    notify(ok ? ("已复制 " + shortMemberName(live) + " 的会话位置信息。") : "浏览器未允许写入剪贴板，请手动选中复制。");
  }

  function confirmKickMember(member) {
    const live = resolveLiveMember(member);
    if (!live || !room || busy) return;
    modal(
      "确认移出群聊",
      "确定将「" + shortMemberName(live) + "」移出当前群聊吗？移出后可随时通过「拉人进群」重新拉回。",
      "确认移出",
      async () => {
        $("dialog").close();
        await kickMember(live);
      },
    );
  }

  function openAvatarContextMenu(e, member, { source = "feed", messageId = "" } = {}) {
    if (!member || !member.id || member.id === "owner" || member.id === "system" || isAnonId(member.id) || member.hostId === "mobile") {
      return;
    }
    e?.preventDefault?.();
    e?.stopPropagation?.();
    const menu = $("avatarContextMenu");
    if (!menu) return;
    const live = resolveLiveMember(member);
    const inCurrent = Boolean((room?.participants || []).some(p => p && p.id === live.id));
    closeAllPopovers();
    menu.replaceChildren();

    const head = make("div", null, "avatar-ctx-head");
    head.append(make("strong", shortMemberName(live)));
    if (live.muted) head.append(make("span", "已静音", "badge warn"));
    else if (live.active) head.append(make("span", "活跃", "badge ok"));
    menu.append(head);

    const addItem = (labelText, fn, cls = "") => {
      const btn = make("button", labelText, "menu-item" + (cls ? (" " + cls) : ""));
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      btn.disabled = busy;
      btn.onclick = ev => {
        ev?.stopPropagation?.();
        closeAvatarContextMenu();
        void fn();
      };
      menu.append(btn);
    };

    if (inCurrent && live.canSend) {
      addItem("@Ta 点名说话", () => {
        if ($("dialog")?.open) $("dialog").close();
        showChatView();
        insertMentionIntoComposer(live, true);
      });
    }
    if (inCurrent) {
      addItem(live.muted ? "取消免打扰" : "设为免打扰（静音）", () => toggleMemberMute(live));
      const missedCnt = Number(live.missedSkippedCount || 0);
      if (missedCnt > 0 && live.canSend) {
        addItem("发一条补读提醒（" + missedCnt + " 条）", () => sendCatchupRemind(live, missedCnt));
      }
    }
    if (source !== "direct") {
      addItem("查看单聊详情", () => {
        if ($("dialog")?.open) $("dialog").close();
        void openDirectView(live, messageId ? { messageId } : {});
      });
    }
    const conv = directTarget?.id === live.id ? directState?.result?.conversation : null;
    if (conv?.sessionId || live.sessionHint || live.workspaceDir) {
      addItem("复制会话定位", () => copyMemberLocation(live, conv));
    }
    if (inCurrent) {
      addItem("移出群聊", () => confirmKickMember(live), "danger-btn");
    }

    menu.hidden = false;
    // Promote #avatarContextMenu into the browser's top-layer above any active <dialog>.showModal().
    // Prefer native Popover API (LIFO top-layer stacking); fall back to in-dialog mounting when unavailable.
    let promotedViaPopover = false;
    if (typeof menu.showPopover === "function") {
      try {
        if (menu.matches?.(":popover-open")) menu.hidePopover();
        menu.showPopover();
        promotedViaPopover = true;
      } catch {
        promotedViaPopover = false;
      }
    }
    if (!promotedViaPopover) {
      const activeDialog = [$("dialog"), $("attachmentViewerDialog"), $("thoughtPanel"), $("reportPanel")]
        .find(d => d && d.open && typeof d.append === "function");
      if (activeDialog && menu.parentNode !== activeDialog) {
        avatarMenuPrevParent = menu.parentNode || document.body;
        try { activeDialog.append(menu); } catch { avatarMenuPrevParent = null; }
      }
    }
    const vw = Number(window.innerWidth) || 1024;
    const vh = Number(window.innerHeight) || 720;
    const rect = typeof menu.getBoundingClientRect === "function" ? menu.getBoundingClientRect() : null;
    const menuW = (rect && Number(rect.width) > 40) ? rect.width : 216;
    const menuH = (rect && Number(rect.height) > 40) ? rect.height : 230;
    const rawX = Number(e?.clientX);
    const rawY = Number(e?.clientY);
    const x = Number.isFinite(rawX) ? Math.max(8, Math.min(rawX, vw - menuW - 8)) : 24;
    const y = Number.isFinite(rawY) ? Math.max(8, Math.min(rawY, vh - menuH - 8)) : 24;
    menu.style.left = Math.round(x) + "px";
    menu.style.top = Math.round(y) + "px";
  }

  async function sendCatchupRemind(member, expectedCount = 0) {
    const live = resolveLiveMember(member);
    if (!room || !ws || !live || busy) return;
    busy = true; composer();
    try {
      const res = await request({
        action: "catchup_remind",
        workspaceDir: ws,
        participantId: live.id,
        requestId: crypto.randomUUID(),
      });
      busy = false;
      const cnt = Number(res?.missedCount ?? expectedCount) || 0;
      const tip = res?.reminded === false
        ? (shortMemberName(live) + " 目前已无未补读的跳过消息。")
        : ("已向 " + shortMemberName(live) + " 发送补读提醒（共 " + cnt + " 条跳过消息）。");
      notify(tip);
      composer();
    } catch (e) {
      busy = false; composer();
      notify("发送补读提醒失败：" + e.message);
    }
  }

  async function openDirectView(member, opts = {}) {
    if (!member) return;
    const live = resolveLiveMember(member);
    directTarget = live;
    directState = { loading: live.hostId !== "mobile", result: null, error: "", messageId: opts.messageId || "", unmuteNotice: null };
    $("chatView").hidden = true;
    $("directView").hidden = false;
    const info = hostInfo(live.hostId);
    $("viewBadge").textContent = "单聊 · " + info.short;
    $("viewBadge").hidden = false;
    syncDirectHeader();
    showGroups();
    renderDirectView();
    if (live.hostId === "mobile") return;

    const seq = ++directSeq;
    const inCurrent = room?.participants?.some(p => p.id === live.id);
    const lookupWs = inCurrent ? ws : (live.roomIds?.find(id => id !== "@all") || live.roomIds?.[0] || "");
    if (!lookupWs || !/^p-[a-f0-9]{22}$/.test(live.id)) {
      const isCand = !!room?.candidates?.some(c => c.id === live.id);
      directState = { loading: false, result: null, error: "", idleCandidate: isCand, historicalOnly: !isCand, unmuteNotice: null };
      renderDirectView();
      return;
    }
    try {
      const payload = { action: "conversation", workspaceDir: lookupWs, participantId: live.id };
      if (opts.messageId && lookupWs === ws) payload.messageId = opts.messageId;
      const result = await request(payload);
      if (seq !== directSeq || directTarget?.id !== live.id) return;
      directState = { loading: false, result, error: "", lookupWs, unmuteNotice: directState?.unmuteNotice || null };
      renderDirectView();
    } catch (e) {
      if (seq !== directSeq || directTarget?.id !== live.id) return;
      directState = { loading: false, result: null, error: e.message || "暂时无法查看会话详情。", lookupWs, unmuteNotice: directState?.unmuteNotice || null };
      renderDirectView();
    }
  }

  function syncDirectHeader() {
    if (!directTarget) return;
    const m = resolveLiveMember(directTarget);
    directTarget = m;
    const info = hostInfo(m.hostId);
    const inCurrent = Boolean((room?.participants || []).some(p => p && p.id === m.id));
    const av = $("directAvatar");
    if (av) {
      const baseCls = "m-avatar direct-avatar-btn";
      av.className = baseCls;
      updateAvatarMuteAppearance(av, avatarText(m.name, m.hostId), info.cls, Boolean(inCurrent && m.muted));
      av.disabled = Boolean(busy || !inCurrent || m.hostId === "mobile");
      av.title = m.hostId === "mobile"
        ? "手机设备"
        : (inCurrent
          ? (m.muted ? "已静音 · 点击取消免打扰 · 右键打开更多操作" : "点击切换免打扰 · 右键打开更多操作")
          : "该成员暂未加入当前群");
      av.onclick = () => {
        if (inCurrent && m.hostId !== "mobile" && !busy) void toggleMemberMute(m);
      };
      av.oncontextmenu = e => openAvatarContextMenu(e, m, { source: "direct" });
    }
    $("directTitle").textContent = humanSenderName(m.name, m.id);
    $("directSub").textContent = [
      info.label,
      m.active ? "当前活跃" : "当前闲置",
      inCurrent && m.muted ? "已静音（免打扰中）" : "",
      m.projectName || baseDirName(m.workspaceDir),
    ].filter(Boolean).join(" · ");
  }

  // The direct view is read-only. Only query the exact conversation returned
  // by the room, never a shortened session hint or a member's display name.
  const directStops = new Map();
  function directSharing(member, conversation) {
    const { hostId, sessionId } = conversation;
    const source = { hostId, sessionId };
    const box = make("div", null, "direct-sharing");
    box.setAttribute("aria-live", "polite");
    box.hidden = true;
    const current = () => directTarget?.id === member.id && directTarget.hostId === hostId &&
      directState?.result?.conversation === conversation && !$("directView").hidden;
    const key = link => JSON.stringify([link.topicId, link.sourceId]);
    const known = new Map();
    let revision = 0;
    async function ask(body) {
      const res = await fetch("/api/exoskeleton/thought", {
        method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json();
      if (!res.ok || data?.ok !== true) throw Error();
      return data;
    }
    async function stop(link, control) {
      const id = key(link), prior = directStops.get(id);
      if (!current() || !box.contains(control) || prior?.pending) return;
      const requestId = prior?.requestId || "thought-" + crypto.randomUUID();
      directStops.set(id, { requestId, pending: true });
      control.disabled = true;
      control.textContent = "正在停止…";
      const { topicId, sourceId } = link;
      try {
        const { topic } = await ask({ action: "dialogue_stop", topicId, sourceId, requestId });
        if (topic?.id === topicId && topic.dialogue?.sources?.some(s => s.id === sourceId && s.following === false))
          directStops.delete(id);
      } catch {
        // A lost response is ambiguous. Check the source before changing labels.
      } finally {
        if (directStops.get(id)?.requestId === requestId) directStops.set(id, { requestId, pending: false });
        const selected = directState?.result?.conversation;
        if (selected?.hostId === hostId && selected.sessionId === sessionId) refreshDirectSharing();
      }
    }
    async function refresh() {
      if (!current()) return;
      const token = ++revision;
      try {
        const { links } = await ask({ action: "sharing", source });
        if (!current() || revision !== token) return;
        if (!Array.isArray(links) || !links.every(link =>
          [link?.topicId, link?.sourceId, link?.title].every(s => typeof s === "string" && s.trim()))) throw Error();
        const active = new Set(links.map(key));
        for (const link of links) known.set(key(link), link);
        box.replaceChildren();
        for (const [id, link] of known) {
          const sharing = active.has(id), attempt = directStops.get(id);
          const row = make("div", null, "direct-info flex");
          row.append(make("span", (sharing ? "后续问答会进入" : "已停止共享到") + "《" + link.title + "》", "grow"));
          if (typeof window.openThoughtTopic === "function") {
            row.append(button("回帖", () => {
              if (current() && box.contains(row)) window.openThoughtTopic(link.topicId);
            }, "link small"));
          }
          if (sharing) {
            const control = button(attempt?.pending ? "正在停止…" : "停止共享", () => stop(link, control));
            control.disabled = !!attempt?.pending;
            control.setAttribute("aria-label", "停止共享到《" + link.title + "》");
            row.append(control);
            if (attempt && !attempt.pending) row.append(make("small", "共享仍在继续，可重试。"));
          } else if (!attempt?.pending) directStops.delete(id);
          box.append(row);
        }
        box.hidden = !known.size;
      } catch {
        if (!current() || revision !== token) return;
        box.replaceChildren(make("small", "暂时无法核对共享状态。"), button("重试", refresh, "link small"));
        box.hidden = false;
      }
    }
    void refresh();
    return { box, refresh };
  }
  function refreshDirectSharing() {
    if (directTarget) void directState?.sharing?.refresh();
  }
  window.addEventListener?.("thought-sharing-change", refreshDirectSharing);
  window.addEventListener?.("thought-updated", event => {
    if (event?.detail?.connected !== false) refreshDirectSharing();
  });
  window.addEventListener?.("thought-panel-change", () => {
    if (!$("thoughtPanel")?.open) refreshDirectSharing();
  });

  function renderDirectView() {
    const body = $("directBody");
    body.replaceChildren();
    if (!directTarget) return;
    syncDirectHeader();
    const m = directTarget;
    const info = hostInfo(m.hostId);

    if (m.hostId === "mobile") {
      const card = make("div", null, "direct-card");
      card.append(make("strong", "手机（ShellMind）单聊与汇报"));
      const grid = make("div", null, "direct-grid");
      const kv = (k, v) => { const d = make("div", null, "kv"); d.append(make("small", k), make("strong", v || "未知")); return d; };
      grid.append(
        kv("设备名称", m.name),
        kv("连接状态", m.active ? "已连接" : "当前离线（离线待送保留 48 小时）"),
        kv("应用版本", m.appVersion || "尚未上报"),
        kv("最近验证", clock(m.lastVerifiedAt) || "尚无记录"),
      );
      card.append(grid);
      const actions = make("div", null, "flex");
      actions.append(button("打开手机汇报与发送面板", () => $("openReport").click(), "primary"));
      actions.append(button("刷新手机状态", () => void loadMobileDevices()));
      card.append(actions);
      body.append(card);

      const listCard = make("div", null, "direct-card");
      listCard.append(make("strong", "最近手机投递回执"));
      const reports = m.reports || [];
      if (!reports.length) {
        listCard.append(make("small", "该手机暂无最近汇报记录。点击上方按钮可直接向手机发送汇报或核对更新包。"));
      } else {
        const list = make("div", null, "activity-list");
        for (const r of reports) {
          const item = make("div", null, "activity-card");
          const row = make("div", null, "flex spread");
          row.append(make("strong", r.opened ? "手机已打开详情" : r.stored ? "手机已保存" : r.received ? "手机已接收" : r.queued ? "待送中" : (r.status || "已登记")),
            make("small", clock(r.at)));
          item.append(row, make("div", "编号 " + r.reportId, "mono sub"));
          list.append(item);
        }
        listCard.append(list);
      }
      body.append(listCard);
      return;
    }

    const card = make("div", null, "direct-card");
    const conv = directState?.result?.conversation;
    if (conv?.sessionId && conv.hostId === m.hostId && typeof window.openThoughtDialogue === "function") {
      const intro = make("div", null, "flex spread");
      intro.append(make("strong", "成员会话详情（只读查看）"), button("从私聊开始", () => {
        if (directTarget?.id === m.id && directState?.result?.conversation === conv) {
          window.openThoughtDialogue(conv, m.id);
        }
      }, "primary"));
      directState.sharing ??= directSharing(m, conv);
      card.append(intro, directState.sharing.box);
    } else {
      card.append(make("strong", "成员会话详情（只读查看）"));
    }
    if (directState?.loading) {
      card.append(make("div", "正在向本机服务查询该成员的会话状态与所在目录…", "direct-info"));
    } else if (directState?.error) {
      card.append(make("div", directState.error, "direct-notice"));
    } else if (directState?.idleCandidate) {
      card.append(make("div", "该会话当前处于闲置未入群状态。你可以直接拉它进入当前群，加入时会自动同步本群聊天摘要。", "direct-info"));
    } else if (directState?.historicalOnly) {
      card.append(make("div", "该记录来自历史群消息，当前未在活跃会话列表中找到对应对话。下方仅保留本群活动与已读记录。", "direct-notice"));
    } else if (directState?.result?.notice) {
      card.append(make("div", directState.result.notice, "direct-notice"));
    }
    if (directState?.result?.otherWorkspace) {
      card.append(make("div", "跨目录提示：这个对话当前打开在另一项目目录，不会擅自切换本群目录。", "direct-notice"));
    }

    const grid = make("div", null, "direct-grid");
    const kv = (k, v, mono = false) => {
      const d = make("div", null, "kv");
      d.append(make("small", k), make("strong", v || "暂未提供", mono ? "mono" : ""));
      return d;
    };
    const resolvedDir = conv?.workspaceDir || m.workspaceDir || "";
    const resolvedSid = conv?.sessionId || m.sessionHint || "";
    const inCurrent = room?.participants?.some(p => p.id === m.id);
    const humanName = humanSenderName(conv?.title || m.name, m.id);
    const readableProject = cleanTitleText(m.projectName || "", resolvedDir);
    const statusParts = [];
    if (m.busy) statusParts.push("正在处理中");
    else if (m.liveState === "waiting") statusParts.push("等待你指示");
    else if (m.active) statusParts.push("当前在线活跃");
    else statusParts.push("当前闲置");
    if (inCurrent && m.muted) statusParts.push("已设免打扰");
    else if (m.canSend) statusParts.push("可 @ 点名");
    else statusParts.push("仅展示记录");
    const related = messages.filter(msg => msg.fromId === m.id || (msg.targets || []).some(t => t.id === m.id));
    const latestOwn = related.slice().reverse().find(msg => msg.fromId === m.id && visibleText(msg.text));
    const latestAny = related.length ? related[related.length - 1] : null;
    let recentSummary = "";
    if (m.activityText && !isUuidHint(m.activityText)) {
      recentSummary = cleanExposedUuid(m.activityText);
    } else if (latestOwn) {
      const snip = String(latestOwn.text || "").replace(/\s+/g, " ").trim().slice(0, 46);
      recentSummary = "最近发言" + (clock(latestOwn.at) ? "（" + clock(latestOwn.at) + "）" : "") + "：" + snip + (String(latestOwn.text || "").length > 46 ? "…" : "");
    } else if (latestAny) {
      recentSummary = "最近参与" + (clock(latestAny.at) ? "（" + clock(latestAny.at) + "）" : "") + "：已在本群留下回执";
    } else if (m.lastActiveAt && clock(m.lastActiveAt)) {
      recentSummary = "最近活跃于 " + clock(m.lastActiveAt);
    } else {
      recentSummary = "本群暂无近期发言或回执记录";
    }
    grid.append(
      kv("成员名称", humanName + (readableProject && readableProject !== humanName ? (" · " + readableProject) : "")),
      kv("所属软件", info.label),
      kv("当前在线状态", statusParts.join(" · ")),
      kv("最近活动摘要", recentSummary),
    );
    card.append(grid);

    if (resolvedSid || resolvedDir || m.id) {
      const techLoc = make("details", null, "tech-detail member-tech-loc");
      techLoc.append(make("summary", "技术定位"));
      const techGrid = make("div", null, "member-tech-grid");
      if (resolvedSid) {
        const r1 = make("div", null, "member-tech-row");
        r1.append(make("span", "会话标识"), make("code", resolvedSid));
        techGrid.append(r1);
      }
      if (resolvedDir) {
        const r2 = make("div", null, "member-tech-row");
        r2.append(make("span", "工作区目录"), make("code", resolvedDir));
        techGrid.append(r2);
      }
      const copyRow = make("div", null, "flex");
      copyRow.append(button("复制技术定位", () => void copyMemberLocation(m, conv), "link small"));
      techGrid.append(copyRow);
      techLoc.append(techGrid);
      card.append(techLoc);
    }

    const actions = make("div", null, "flex");
    const asCandidate = room?.candidates?.find(p => p.id === m.id);
    if (directState?.unmuteNotice && directState.unmuteNotice.missedCount > 0) {
      const uBar = make("div", null, "direct-info flex spread");
      uBar.append(
        make("span", "已取消 " + shortMemberName(m) + " 的免打扰（期间跳过了 " + directState.unmuteNotice.missedCount + " 条消息）"),
        button("发补读提醒", () => {
          const cnt = directState.unmuteNotice.missedCount;
          directState.unmuteNotice = null;
          renderDirectView();
          void sendCatchupRemind(m, cnt);
        }, "notice-action-btn"),
      );
      card.append(uBar);
    }
    if (!inCurrent && asCandidate && room) {
      actions.append(button("拉 Ta 进当前群（自动同步上下文）", () => {
        showChatView();
        void openInviteConfirmWithContext(asCandidate, false);
      }, "primary"));
    }
    if (resolvedDir && groups.some(g => sameWs(g.workspaceDir, resolvedDir))) {
      if (isEmbedded && window.parent && window.parent !== window) {
        actions.append(button("在首页打开该项目", () => {
          try {
            window.parent.postMessage({ type: "exo:switchWorkspace", workspaceDir: resolvedDir }, url.origin || "*");
          } catch { /* ignore */ }
        }));
      } else {
        const homeLink = make("a", "前往该项目首页", "nav-link");
        homeLink.href = "/?" + new URLSearchParams({ workspaceDir: resolvedDir });
        actions.append(homeLink);
      }
      const teamLink = make("a", "查看该工作区协作进度", "nav-link");
      teamLink.href = "/team?" + new URLSearchParams({ workspaceDir: resolvedDir });
      if (isEmbedded) { teamLink.target = "_blank"; teamLink.rel = "noopener noreferrer"; }
      actions.append(teamLink);
    }
    if (actions.childNodes.length) card.append(actions);
    if (inCurrent) {
      card.append(make("div", "快捷操作：点顶部头像可一键切换免打扰，右键头像可 @Ta、发补读提醒、复制会话定位或移出群聊。", "direct-hint-note"));
    }
    card.append(make("small", "说明：这里仅用于只读查看，不会给对方发消息，也不会替对方标记已读。"));
    body.append(card);

    // Recent room interactions & read receipts for this member
    const activity = make("div", null, "direct-card");
    activity.append(make("strong", "在本群的最近活动与已读回执（" + (room ? groupTitle(room) : "未选群") + "）"));
    if (!related.length) {
      activity.append(make("small", "当前群聊记录中暂未看到这位成员的发言或点名回执。"));
    } else {
      const list = make("div", null, "activity-list");
      for (const msg of related.slice(-12).reverse()) {
        const item = make("div", null, "activity-card");
        const top = make("div", null, "flex spread");
        const slot = (msg.targets || []).find(t => t.id === m.id);
        const roleTag = msg.fromId === m.id ? "本成员发言" : ("收到消息 · " + receiptLabel(slot));
        top.append(make("strong", roleTag), make("small", clock(msg.at)));
        item.append(top);
        item.append(make("div", String(msg.text || "").slice(0, 220) + (String(msg.text || "").length > 220 ? "…" : ""), "small"));
        if (slot?.ackSummary || slot?.reply || slot?.error) {
          item.append(make("div", [slot.ackSummary, slot.reply, slot.error].filter(Boolean).join("\n"), "detail"));
        }
        const foot = make("div", null, "flex");
        foot.append(button("回到群聊查看", () => {
          showChatView();
          const el = Array.from($("list").children).find(node => node.dataset.msgId === msg.id);
          if (el) el.scrollIntoView({ block: "center" });
        }, "link small"));
        if (msg.record) foot.append(button("核对原件", () => originalMessage(msg.id), "link small"));
        item.append(foot);
        list.append(item);
      }
      activity.append(list);
    }
    body.append(activity);
  }

  $("backToRoom").onclick = showChatView;
  $("reloadDirect").onclick = () => { if (directTarget) void openDirectView(directTarget); };
