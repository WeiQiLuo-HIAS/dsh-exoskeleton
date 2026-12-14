/** Client-side script for mobile web remote UI (strictly ES5-safe & node:vm guarded). */

export function renderMobileUiScript(safePrefix: string): string {
  return `(function () {
  var API = "${safePrefix}";
  var KEY = "dsh.wb.remote.token";
  var hasWin = typeof window !== "undefined";
  var hasTimer = typeof setTimeout === "function";
  var toastTimer = null, activeWs = "", previewExpanded = false, activePreviewUrl = "";

  function $(id) { return document.getElementById(id); }
  function clearNode(el) { while (el && el.firstChild) el.removeChild(el.firstChild); }
  function parseQuery(search) {
    var out = {}, q = typeof search === "string" && search.charAt(0) === "?" ? search.slice(1) : (search || "");
    if (!q) return out;
    q.split("&").forEach(function (seg) {
      var kv = seg.split("=");
      if (!kv[0]) return;
      try { out[decodeURIComponent(kv[0])] = decodeURIComponent((kv[1] || "").replace(/\\+/g, " ")); } catch (e) {}
    });
    return out;
  }
  function getToken() { try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; } }
  function syncCookie(v) {
    if (!v || typeof document === "undefined" || typeof document.cookie !== "string") return;
    try { document.cookie = "dsh_wb_token=" + encodeURIComponent(v) + "; Path=/api/workbench-v2; SameSite=Lax"; } catch (e) {}
  }
  function setToken(v) {
    try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch (e) {}
    syncCookie(v);
  }
  function withWs(path, extra) {
    var p = [];
    if (activeWs) p.push("workspaceDir=" + encodeURIComponent(activeWs));
    if (extra) p.push(extra);
    return !p.length ? (API + path) : (API + path + (path.indexOf("?") >= 0 ? "&" : "?") + p.join("&"));
  }
  function headers(isPost) {
    var h = { "x-workbench-remote": "1" }, t = getToken();
    if (isPost) h["content-type"] = "application/json";
    if (t) h["authorization"] = "Bearer " + t;
    return h;
  }
  function showToast(text, isErr) {
    var t = $("topToast");
    if (!t) return;
    t.textContent = text || "";
    t.className = text ? (isErr ? "toast err" : "toast") : "toast hidden";
    if (hasTimer && typeof clearTimeout === "function" && toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    if (text && hasTimer) toastTimer = setTimeout(function () { t.className = "toast hidden"; }, 4200);
  }
  function showReply(text, isErr) {
    var box = $("replyBox");
    if (box) { box.textContent = text || ""; box.className = text ? "msg" : "msg hidden"; }
    if (text) showToast(text, isErr);
  }
  function mkEl(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function sendCmd(text, keyPrefix, exactKey) {
    var idem = exactKey || (keyPrefix ? keyPrefix + "-" + Date.now() : undefined);
    return fetch(withWs("/remote/command"), {
      method: "POST",
      headers: headers(true),
      body: JSON.stringify({ channel: "mobile-web", senderId: "mobile-ui", text: text, workspaceDir: activeWs || undefined, idempotencyKey: idem })
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) {
        var ok = !!(r && r.ok && (!d || d.ok !== false));
        showReply((d && (d.reply || d.error)) || (ok ? "已完成" : ("请求失败 HTTP " + (r ? r.status : "?"))), !ok);
        loadState();
        return { ok: ok, data: d };
      });
    }).catch(function (err) {
      showReply("⚠️ 发送失败，请检查网络后重试（输入内容已保留）：" + String((err && err.message) || err), true);
      return { ok: false, error: err };
    });
  }
  function sendApproval(approvalId, decision) {
    showToast(decision === "approved" ? "正在发送允许指令…" : "正在发送拒绝指令…");
    return fetch(withWs("/remote/approve"), {
      method: "POST",
      headers: headers(true),
      body: JSON.stringify({ approvalId: approvalId, decision: decision })
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) {
        var ok = !!(r && r.ok && d && d.ok !== false);
        showReply(ok ? (decision === "approved" ? "✅ 已允许本次操作" : "❌ 已拒绝并拦截") : ((d && d.error) || "审批请求失败"), !ok);
        loadState();
      });
    }).catch(function (err) { showReply("⚠️ 审批提交失败：" + String((err && err.message) || err), true); });
  }
  function renderQuestions(qs, approvals) {
    var host = $("questionsList"), apHost = $("approvalsList");
    clearNode(host); clearNode(apHost);
    var qCount = qs && qs.length ? qs.length : 0, aCount = approvals && approvals.length ? approvals.length : 0;
    if (apHost && aCount) {
      approvals.forEach(function (ap) {
        var box = mkEl("div", "qbox"), row = mkEl("div", "row");
        box.appendChild(mkEl("div", "", "🛡️ 安全审批 · " + (ap.toolName || "敏感操作") + "：" + (ap.reason || "需要确认")));
        var okBtn = mkEl("button", "primary", "✅ 允许本次"); okBtn.type = "button";
        okBtn.onclick = function () { sendApproval(ap.approvalId, "approved"); };
        var noBtn = mkEl("button", "warn", "❌ 拒绝拦截"); noBtn.type = "button";
        noBtn.onclick = function () { sendApproval(ap.approvalId, "rejected"); };
        row.appendChild(okBtn); row.appendChild(noBtn); box.appendChild(row); apHost.appendChild(box);
      });
    }
    if (!qCount) {
      if (!aCount) host.appendChild(mkEl("p", "muted", "✅ 目前没有需要你拍板或审批的事项。"));
      return;
    }
    qs.forEach(function (q, idx) {
      var box = mkEl("div", "qbox"), row = mkEl("div", "row");
      box.appendChild(mkEl("div", "", (idx + 1) + ". " + q.question));
      if (q.options && q.options.length) {
        q.options.forEach(function (opt, oi) {
          var btn = mkEl("button", "", (oi + 1) + ". " + opt); btn.type = "button";
          btn.onclick = function () { sendCmd("/reply " + q.questionId + " " + opt, "q-" + q.questionId); };
          row.appendChild(btn);
        });
      } else {
        var inp = mkEl("input"); inp.placeholder = "输入你的决定…";
        var okBtn = mkEl("button", "primary", "确定"); okBtn.type = "button";
        okBtn.onclick = function () {
          if (!inp.value.trim()) { showToast("请先输入你的决定", true); return; }
          sendCmd("/reply " + q.questionId + " " + inp.value.trim(), "q-" + q.questionId);
        };
        row.appendChild(inp); row.appendChild(okBtn);
      }
      box.appendChild(row); host.appendChild(box);
    });
  }
  function renderWorkspaces(d) {
    var sel = $("wsSelect");
    if (!sel) return;
    var list = (d && d.workspaces && d.workspaces.length) ? d.workspaces : (d && d.workspaceDir ? [{ workspaceDir: d.workspaceDir, name: (d.board && d.board.workspaceName) || d.workspaceDir }] : []);
    if (!activeWs && d && d.workspaceDir) activeWs = d.workspaceDir;
    clearNode(sel);
    list.forEach(function (ws) {
      var opt = mkEl("option", "", (ws.name || ws.workspaceDir || "默认工作区") + (ws.attached ? " ★" : ""));
      opt.value = ws.workspaceDir || "";
      if (opt.value === activeWs) opt.selected = true;
      sel.appendChild(opt);
    });
    if (activeWs) sel.value = activeWs;
    sel.onchange = function () {
      activeWs = sel.value || "";
      if (hasWin && window.history && window.history.replaceState && window.location) {
        try { window.history.replaceState(null, "", window.location.pathname + (activeWs ? ("?workspaceDir=" + encodeURIComponent(activeWs)) : "")); } catch (e) {}
      }
      showToast("已切换工作区，正在刷新…");
      loadState();
    };
  }
  var CAP_LABELS = {
    mobile_search: "后台查 App", bg_search: "后台查 App", mobile_open: "打开应用", bg_open: "打开应用",
    mobile_snapshot: "画面读取", bg_snapshot: "画面读取", mobile_act: "界面操作", bg_action: "界面操作", bg_act_batch: "界面操作",
    mobile_recipe: "快捷配方", bg_recipe: "快捷配方", mobile_handoff: "人工接管", bg_handoff_human: "人工接管",
    mobile_catalog: "应用清单", bg_catalog: "应用清单", mobile_close: "后台整理", bg_close: "后台整理"
  };
  function renderCompanion(d) {
    var link = (d && d.companionLinkState) || null, dev = (d && d.mobileDevice) || {}, m = dev.manifest || {};
    var online = link ? link.status === "connected" : !!dev.online;
    var peer = (link && link.deviceName) || dev.deviceName || m.name || dev.deviceId || "";
    var tr = link && link.transport === "usb" ? "USB 有线" : (link && link.transport === "hotspot" ? "手机热点" : (link && link.transport === "lan" ? "局域网直连" : ""));
    var statusEl = $("compStatus"), devEl = $("compDevice"), sumEl = $("compSummary"), capsEl = $("compCaps");
    if (statusEl) { statusEl.textContent = link && link.status === "reconnecting" ? "🟡 正在重连" : (online ? "🟢 在线就绪" : (link && link.status === "offline" ? "⚪ 已配对·离线" : "⚪ 未连接")); statusEl.className = online ? "pill ok" : "pill"; }
    if (devEl) devEl.textContent = peer || "未配对移动伴侣（支持 ShellMind 等兼容客户端）";
    if (sumEl) {
      var gn = dev.guardState === "captcha_or_login" ? " 当前等待你在手机前台完成登录或验证。" : (dev.guardState === "payment_blocked" ? " 当前遇到支付确认页面，已交由你亲自处理。" : "");
      if (online) sumEl.textContent = "已连接手机：" + (peer || "移动伴侣") + (tr ? ("（" + tr + "）") : "") + " · 支持后台查 App、拍照传预览窗与实时审批同步。" + gn;
      else if (link && link.status === "reconnecting") sumEl.textContent = "正在自动重连已配对手机" + (peer ? ("「" + peer + "」") : "") + "，请保持同一 Wi-Fi 或热点。";
      else if (link && link.status === "offline") sumEl.textContent = "已配对手机" + (peer ? ("「" + peer + "」") : "") + "当前离线，打开手机伴侣后会自动重连，或点下方扫描找回。";
      else sumEl.textContent = "尚未连接手机伴侣，点击下方「扫描局域网手机」即可发现同一网络里的手机。";
    }
    if (capsEl) {
      clearNode(capsEl);
      var caps = (m.ops && m.ops.length) ? m.ops : (dev.capabilities || []), seen = {};
      caps.forEach(function (c) { var k = String(c || "").trim(), lbl = CAP_LABELS[k] || (/^[a-z0-9_.-]+$/i.test(k) ? "" : k); if (lbl && !seen[lbl]) { seen[lbl] = 1; capsEl.appendChild(mkEl("span", "pill", lbl)); } });
    }
  }
  function renderPreviews(d) {
    var host = $("previewsList");
    if (!host) return;
    clearNode(host);
    var p = (d && d.previews) || {}, versions = (p && p.versions) || [], tok = getToken();
    if (!versions.length) { host.appendChild(mkEl("p", "muted", "暂无已注册沙盘版本，可拍照或传图一键写入沙盘预览。")); return; }
    versions.slice().reverse().slice(0, 8).forEach(function (v) {
      var row = mkEl("div", "row between qbox"), btns = mkEl("div", "row");
      var badge = v.versionId === p.approvedVersionId ? " ✅已拍板" : (v.versionId === p.currentVersionId ? " ⭐当前" : "");
      row.appendChild(mkEl("span", "", (v.label || v.versionId) + badge));
      var href = withWs("/preview", "versionId=" + encodeURIComponent(v.versionId) + (tok ? ("&token=" + encodeURIComponent(tok)) : ""));
      var openBtn = mkEl("button", "", "🏔 预览"); openBtn.type = "button";
      openBtn.onclick = function () {
        activePreviewUrl = href; previewExpanded = true;
        if ($("previewFrame")) $("previewFrame").src = href;
        if ($("previewFrameWrap")) $("previewFrameWrap").className = "preview-wrap";
        showToast("已载入沙盘预览：" + (v.label || v.versionId));
      };
      var link = mkEl("a", "btn-link", "新窗口"); link.href = href; link.target = "_blank";
      btns.appendChild(openBtn); btns.appendChild(link); row.appendChild(btns); host.appendChild(row);
    });
    if (previewExpanded && activePreviewUrl && $("previewFrameWrap")) $("previewFrameWrap").className = "preview-wrap";
  }
  function renderDialogueTargets(b) {
    var sel = $("dlgTarget");
    if (!sel) return;
    var prev = sel.value || "@coordinator", hasPrev = false;
    clearNode(sel);
    var opts = [
      { v: "@coordinator", t: "@coordinator（总控 AI）" },
      { v: "@qa.blackbox", t: "@qa.blackbox（黑盒验收）" },
      { v: "@all", t: "@all（全员广播）" }
    ];
    ((b && b.activeTickets) || []).forEach(function (tk) {
      opts.push({ v: "@" + tk.ticketId, t: "@" + tk.ticketId + " · " + tk.title + " (" + tk.roleId + ")" });
    });
    opts.forEach(function (item) {
      var o = mkEl("option", "", item.t); o.value = item.v;
      if (item.v === prev) { o.selected = true; hasPrev = true; }
      sel.appendChild(o);
    });
    sel.value = hasPrev ? prev : "@coordinator";
  }
  function loadDialogue() {
    var sel = $("dlgTarget"), list = $("dlgList");
    if (!sel || !list) return;
    return fetch(withWs("/remote/dialogue", "limit=15&target=" + encodeURIComponent(sel.value || "@coordinator")), { headers: headers(false) })
      .then(function (r) { return r.ok ? r.json().catch(function () { return null; }) : null; })
      .then(function (d) {
        clearNode(list);
        var items = (d && d.items) || [];
        if (!items.length) { list.appendChild(mkEl("p", "muted", "暂无该角色的同步对话记录。")); return; }
        items.forEach(function (ev) {
          list.appendChild(mkEl("div", "dlg-item", "[" + (ev.actor || "system") + " -> " + (ev.to || "@all") + "] " + (ev.summary || "")));
        });
      }).catch(function () {});
  }
  function loadState() {
    return fetch(withWs("/remote/state"), { headers: headers(false) }).then(function (r) {
      if (r.status === 401 || r.status === 403) { $("authCard").className = "card"; $("mainArea").className = "wrap hidden"; return null; }
      return r.json().then(function (d) {
        $("authCard").className = "card hidden"; $("mainArea").className = "wrap";
        var b = (d && d.board) || {};
        $("wsTitle").textContent = b.workspaceName || "DSH 外骨骼工作台";
        $("runTag").textContent = b.paused ? "⏸ 自动派单已暂停" : "▶ 自动运行中";
        $("cProg").textContent = String(b.inProgress || 0); $("cRev").textContent = String(b.inReview || 0);
        $("cBack").textContent = String(b.backlog || 0); $("cDone").textContent = String(b.done || 0);
        var pbtn = $("pauseBtn");
        pbtn.textContent = b.paused ? "▶ 恢复派单" : "⏸ 暂停派单";
        pbtn.onclick = function () { showToast(b.paused ? "正在恢复自动派单…" : "正在暂停自动派单…"); sendCmd(b.paused ? "继续" : "暂停"); };
        renderWorkspaces(d); renderCompanion(d);
        renderQuestions(b.questions || [], (d && d.pendingApprovals) || []);
        renderPreviews(d); renderDialogueTargets(b);
        if (d && d.workspaces) loadDialogue();
      });
    }).catch(function (e) { showReply("连接失败：" + String(e), true); });
  }
  if (hasWin && window.location && window.location.search) {
    var qs = parseQuery(window.location.search);
    if (qs.workspaceDir) activeWs = qs.workspaceDir;
    if (qs.token) setToken(qs.token.trim());
    if (qs.pairTicket && window.history && window.history.replaceState) {
      try { window.history.replaceState(null, "", window.location.pathname + (activeWs ? ("?workspaceDir=" + encodeURIComponent(activeWs)) : "")); } catch (e) {}
    }
  }
  syncCookie(getToken());
  $("refreshBtn").onclick = function () { showToast("正在刷新工作台状态…"); loadState(); };
  $("unlockBtn").onclick = function () { setToken($("tokenInput").value.trim()); showToast("正在验证访问密钥…"); loadState(); };
  $("restartBtn").onclick = function () { showToast("正在请求安全重启…"); sendCmd("重启"); };
  if ($("reincarnateBtn")) $("reincarnateBtn").onclick = function () { showToast("正在唤醒新主控转生接力…"); sendCmd("主控转生"); };
  if ($("scanPhoneBtn")) {
    $("scanPhoneBtn").onclick = function () {
      showToast("正在扫描局域网与热点中的手机…");
      fetch(withWs("/remote/mobile/discover"), { method: "POST", headers: headers(true), body: JSON.stringify({}) })
        .then(function (r) { return r.json().catch(function () { return null; }); })
        .then(function (d) { showReply((d && (d.message || d.error)) || "扫描完成", !(d && d.found)); loadState(); })
        .catch(function (err) { showReply("扫描失败：" + String((err && err.message) || err), true); });
    };
  }
  if ($("closePreviewBtn")) $("closePreviewBtn").onclick = function () { previewExpanded = false; if ($("previewFrameWrap")) $("previewFrameWrap").className = "preview-wrap hidden"; };
  if ($("pickPhotoBtn") && $("photoInput")) {
    $("pickPhotoBtn").onclick = function () { if (typeof $("photoInput").click === "function") $("photoInput").click(); };
    $("photoInput").onchange = function () {
      var file = $("photoInput").files && $("photoInput").files[0];
      if (!file || typeof FileReader === "undefined") return;
      showToast("正在上传图片到原型沙盘…");
      var reader = new FileReader();
      reader.onload = function () {
        var lbl = ($("photoLabel") && $("photoLabel").value.trim()) || file.name || "手机实拍图";
        fetch(withWs("/remote/mobile/artifact"), {
          method: "POST", headers: headers(true),
          body: JSON.stringify({ imageJpegB64: String(reader.result || ""), mimeType: file.type || "image/jpeg", label: lbl })
        }).then(function (r) { return r.json().catch(function () { return null; }).then(function (d) {
          var ok = !!(r && r.ok && d && d.ok);
          showReply(ok ? ("📸 已上传进沙盘：" + (d.label || d.versionId)) : ((d && d.error) || "上传失败"), !ok);
          if (ok && $("photoLabel")) $("photoLabel").value = "";
          loadState();
        }); }).catch(function (err) { showReply("上传失败：" + String((err && err.message) || err), true); });
      };
      reader.readAsDataURL(file);
    };
  }
  if ($("dlgTarget")) $("dlgTarget").onchange = loadDialogue;
  if ($("dlgRefreshBtn")) $("dlgRefreshBtn").onclick = loadDialogue;
  if ($("dlgSendBtn")) {
    $("dlgSendBtn").onclick = function () {
      var inp = $("dlgInput"), msg = inp ? inp.value.trim() : "";
      if (!msg) { showToast("请先输入要发送给角色的对话内容", true); return; }
      var target = ($("dlgTarget") && $("dlgTarget").value) || "@coordinator";
      fetch(withWs("/remote/dialogue"), {
        method: "POST", headers: headers(true),
        body: JSON.stringify({ target: target, message: msg, actor: "human:mobile" })
      }).then(function (r) { return r.json().catch(function () { return null; }).then(function (d) {
        var ok = !!(r && r.ok && d && d.ok !== false);
        showToast(ok ? ("已发送给 " + target) : ((d && d.error) || "发送失败"), !ok);
        if (ok && inp) inp.value = "";
        loadDialogue();
      }); }).catch(function (err) { showToast("对话发送失败：" + String((err && err.message) || err), true); });
    };
  }
  var draftKey = "", draftKeyText = "", draftSending = false;
  function setSendDisabled(dis) {
    ["sendWishBtn", "sendTicketBtn", "sendUrgentBtn", "sendDraftBtn"].forEach(function (id) { if ($(id)) $(id).disabled = dis; });
  }
  function sendDraft(prefix, cmdPrefix) {
    var inp = $("wishInput"), t = inp.value.trim();
    if (!t) { showReply("请先输入内容再发送", true); return; }
    if (draftSending) return;
    if (draftKeyText !== prefix + ":" + t) { draftKeyText = prefix + ":" + t; draftKey = prefix + "-" + Date.now(); }
    draftSending = true; setSendDisabled(true);
    sendCmd(cmdPrefix + t, prefix, draftKey).then(function (res) {
      draftSending = false; setSendDisabled(false);
      if (res && res.ok) { inp.value = ""; draftKey = ""; draftKeyText = ""; }
    });
  }
  $("sendWishBtn").onclick = function () { sendDraft("wish", ""); };
  $("sendTicketBtn").onclick = function () { sendDraft("ticket", "新建："); };
  if ($("sendUrgentBtn")) $("sendUrgentBtn").onclick = function () { sendDraft("urgent", "急单："); };
  if ($("sendDraftBtn")) $("sendDraftBtn").onclick = function () { sendDraft("draft", "草稿："); };
  loadState();
})();`;
}
