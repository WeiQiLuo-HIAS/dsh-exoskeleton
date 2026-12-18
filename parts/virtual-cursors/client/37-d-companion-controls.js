/* Companion outbound scan list, 1-tap approval status & symmetric 6-digit code UI (ES5, zero setInterval). */

var COMPANION_AI_HELP_PROMPT = "请帮我检查当前电脑和手机的连接状态，一步步带我把手机（ShellMind）连上电脑（不管我现在是连 Wi-Fi、开热点，还是只插着数据线）。";

function companionAskAiToConnect() {
  var fallbackCopy = function () {
    if (typeof bridgeCopyText === "function") {
      bridgeCopyText(COMPANION_AI_HELP_PROMPT, "已复制连机请求：粘贴到对话输入框发给 AI 即可");
    } else if (typeof flash === "function") {
      flash("已复制连机请求：粘贴到对话输入框发给 AI 即可");
    }
    if (typeof focusCoordinatorInput === "function") focusCoordinatorInput();
  };
  if (typeof postJson !== "function" || typeof withContextQuery !== "function" || !URLS || !URLS.dialogue) {
    fallbackCopy();
    return Promise.resolve({ ok: false, fallback: true });
  }
  return postJson(withContextQuery(URLS.dialogue), {
    target: "@coordinator",
    message: COMPANION_AI_HELP_PROMPT,
    actor: "human",
  }).then(function (res) {
    if (res && res.ok !== false) {
      if (typeof flash === "function") flash("已发给 AI 助手，正在帮你排查连手机…");
      if (res.sessionId && typeof switchHostSession === "function") {
        switchHostSession(res.sessionId);
      } else if (typeof focusCoordinatorInput === "function") {
        focusCoordinatorInput();
      }
      return res;
    }
    fallbackCopy();
    return res;
  }).catch(function () {
    fallbackCopy();
    return null;
  });
}

function renderCompanionOutboundControls(state, mc) {
  var ob = (mc && mc.outbound && typeof mc.outbound === "object") ? mc.outbound : {};
  var mob = (mc && mc.mobileDevice && typeof mc.mobileDevice === "object") ? mc.mobileDevice : {};
  var man = (mob && mob.manifest && typeof mob.manifest === "object") ? mob.manifest : null;
  var link = resolveCompanionLinkState(state, mc);
  var manifestParts = [];
  if (man) {
    if (man.name) manifestParts.push(String(man.name));
    if (man.summary) manifestParts.push(String(man.summary));
    var rCount = Array.isArray(man.savedRecipes) ? man.savedRecipes.length : 0;
    var oCount = Array.isArray(man.ops) ? man.ops.length : 0;
    if (rCount || oCount || !manifestParts.length) manifestParts.push("配方 " + rCount + " · 操作 " + oCount);
  }
  var manifestLine = manifestParts.length ? manifestParts.join(" · ") : "";
  var connected = link.status === "connected";
  var reconnecting = link.status === "reconnecting";
  var scanning = state && state.remoteBusy === "mobile-discover";
  var pairing = state && (state.remoteBusy === "mobile-pair" || state.remoteBusy === "mobile-initiate");
  var generatingCode = state && state.remoteBusy === "mobile-gen-code";
  var hostVal = state && state.companionHostDraft !== undefined ? state.companionHostDraft : "";
  var codeVal = state && state.companionCodeDraft !== undefined ? state.companionCodeDraft : "";
  var scan = state && state.companionScanResult && typeof state.companionScanResult === "object" ? state.companionScanResult : null;
  var devs = collectCompanionCandidates(scan);
  var pairErr = (state && state.companionPairError !== undefined)
    ? state.companionPairError
    : (scan && scan.pairError ? humanizeCompanionError(scan.pairError) : "");
  var outReq = (mc && mc.outboundPairRequest && typeof mc.outboundPairRequest === "object")
    ? mc.outboundPairRequest
    : (state && state.companionOutboundReq && typeof state.companionOutboundReq === "object" ? state.companionOutboundReq : null);
  var genCode = state && state.companionGeneratedCode && typeof state.companionGeneratedCode === "object"
    ? state.companionGeneratedCode
    : null;
  var transTxt = companionTransportLabel(link.transport);
  var badgeText = connected
    ? ("● 免防火墙直连在线" + (transTxt ? (" · " + transTxt) : ""))
    : reconnecting
      ? ("● 正在重连" + (link.deviceName ? (" · " + link.deviceName) : ""))
      : "自动探测局域网手机 (UDP / 子网 / 本地隧道)";
  return h("div", {
    style: { display: "grid", gap: 6, marginTop: 4, paddingTop: 8, borderTop: "1px dashed " + C.border },
    "data-companion-outbound": connected ? "active" : "standby",
    "data-companion-link-status": link.status,
  },
  h("div", { className: "wb-row", style: { justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 4 } },
    h("span", {
      className: "wb-chip", "data-companion-channel-badge": "true",
      style: { color: connected ? C.ok : (reconnecting ? C.warn : C.link) },
    }, badgeText),
    h("div", { className: "wb-row", style: { gap: 4, flexWrap: "wrap" } },
      h("button", {
        type: "button", className: "wb-btn", "data-companion-gen-code": "true",
        disabled: generatingCode, onClick: companionGeneratePairCode,
      }, typeof wbIcon === "function" ? wbIcon("key", 12) : null, generatingCode ? "生成中…" : "生成 6 位配对码"),
      h("button", {
        type: "button", className: "wb-btn", "data-companion-discover": "true",
        disabled: scanning || pairing, onClick: companionDiscover,
      }, typeof wbIcon === "function" ? wbIcon("search", 12) : null, scanning ? "扫描中…" : "扫描局域网手机"),
      h("button", {
        type: "button", className: "wb-btn", "data-tone": "link", "data-companion-ask-ai": "true",
        onClick: companionAskAiToConnect,
      }, typeof wbIcon === "function" ? wbIcon("chat", 12) : null, "让 AI 帮我连手机"))),
  genCode && genCode.code ? h("div", {
    "data-companion-generated-code": genCode.code,
    style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "6px 9px", borderRadius: 7, background: "rgba(37,99,235,0.08)", border: "1px solid rgba(37,99,235,0.28)" },
  },
  h("div", { style: { display: "grid", gap: 2 } },
    h("span", { style: { fontSize: 11, color: C.muted } }, "电脑 6 位限时配对码（5 分钟有效 · 输错 5 次立即作废）"),
    h("strong", { style: { fontSize: 18, letterSpacing: "3px", color: "#2563EB" } }, genCode.code)),
  h("button", { type: "button", className: "wb-btn", onClick: companionGeneratePairCode }, typeof wbIcon === "function" ? wbIcon("sync", 12) : null, "刷新")) : null,
  outReq && outReq.status === "pending" ? h("div", {
    "data-companion-outbound-pending": outReq.requestId || "true",
    style: { display: "grid", gap: 3, padding: "6px 9px", borderRadius: 7, background: "rgba(217,119,6,0.1)", border: "1px solid rgba(217,119,6,0.36)" },
  },
  h("span", { style: { fontSize: 11.5, color: C.text, fontWeight: 600 } },
    "已向手机「" + (outReq.deviceName || outReq.phoneHost) + "」发送连接请求，请在手机弹窗核对数字 " + (outReq.verifyCode || "") + " 后点「允许」…"),
  h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
    h("span", { className: "wb-muted" }, "60 秒内确认后将自动激活双向连接"),
    h("button", { type: "button", className: "wb-btn", onClick: function () { if (typeof loadState === "function") loadState(); } }, "刷新状态"))) : null,
  manifestLine ? h("span", { className: "wb-muted", "data-companion-manifest": "true" }, manifestLine) : null,
  connected && (link.activeEndpoint || ob.companionUrl) ? h("span", { className: "wb-muted" },
    "当前活链路：" + (link.activeEndpoint || ob.companionUrl) + " · 已配对" + (typeof ob.relayedCount === "number" ? (" · 已中继 " + ob.relayedCount + " 次") : "")) : null,
  ob.error && !connected ? h("span", { className: "wb-muted", style: { color: C.warn } }, "直连提示：" + humanizeCompanionError(ob.error)) : null,
  pairErr ? h("span", { className: "wb-muted", "data-companion-pair-error": "true", style: { color: C.warn } }, "配对提示：" + pairErr) : null,
  devs.length ? h("div", { style: { display: "grid", gap: 4 }, "data-companion-candidates": "true" }, devs.slice(0, 4).map(function (d, idx) {
    var hst = String((d && d.host) || d || "");
    var dName = String((d && (d.deviceName || d.name)) || hst);
    var isPairedDev = Boolean(d && d.paired === true);
    return h("div", {
      key: hst || idx, className: "wb-row",
      style: { justifyContent: "space-between", alignItems: "center", gap: 6, padding: "4px 7px", borderRadius: 7, background: C.bgSoft },
    },
    h("button", {
      type: "button", className: "wb-pill", style: { textAlign: "left" },
      onClick: function () { store.set({ companionHostDraft: hst }); },
    }, typeof wbIcon === "function" ? wbIcon("remote", 12) : null, (dName !== hst ? (dName + " (" + hst + ")") : hst) + (isPairedDev ? " · 已配对" : "")),
    !isPairedDev ? h("button", {
      type: "button", className: "wb-btn", "data-tone": "link", "data-companion-request-connect": hst,
      disabled: pairing || scanning,
      onClick: function () { companionInitiatePair(d); },
    }, typeof wbIcon === "function" ? wbIcon("bridge", 12) : null, "请求连接（手机弹窗允许）") : null);
  })) : null,
  h("div", { className: "wb-row", style: { gap: 5 } },
    h("input", {
      className: "wb-input", style: { flex: 1, minWidth: 130 }, "data-companion-host-input": "true",
      value: hostVal, placeholder: "手机 IP:端口（如 192.168.1.45:8953）",
      onChange: function (e) { store.set({ companionHostDraft: e && e.target ? e.target.value : "" }); },
    }),
    h("input", {
      className: "wb-input", style: { width: 128 }, "data-companion-code-input": "true",
      value: codeVal, placeholder: "备用6位码(选填)",
      onChange: function (e) { store.set({ companionCodeDraft: e && e.target ? e.target.value : "" }); },
    }),
    h("button", {
      type: "button", className: "wb-btn", "data-tone": "link", "data-companion-pair": "true",
      disabled: pairing || scanning,
      onClick: function () { companionPair(hostVal, codeVal); },
    }, typeof wbIcon === "function" ? wbIcon("bridge", 12) : null, pairing ? "配对中…" : "直连配对")));
}

function remoteCompanionCard(state, rc) {
  var mc = state && state.mobileCompanion;
  if (!mc || typeof mc !== "object") {
    var installing = state && state.remoteBusy === "companion";
    return h("div", { className: "wb-card", "data-remote-companion": "missing" },
      h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
        h("h4", { className: "wb-card-title" }, typeof wbIcon === "function" ? wbIcon("radio", 13) : null, "手机无线连接组件（未开启）"),
        h("span", { className: "wb-chip", style: { color: C.muted } }, "热插拔扩展")),
      h("p", { className: "wb-muted" }, "装入后零重启自动启用局域网无线网关、手机副屏操控与外勤轻骑角色，支持任意兼容移动伴侣客户端（如 ShellMind 随身外骨骼等）。"),
      h("div", { className: "wb-row", style: { gap: 6, flexWrap: "wrap" } },
        h("button", {
          type: "button", className: "wb-btn", "data-tone": "link", "data-seed-companion": "true",
          disabled: installing, onClick: remoteInstallCompanion
        }, typeof wbIcon === "function" ? wbIcon("plugin", 12) : null, installing ? "正在装入零件…" : "一键装入无线移动伴侣扩展零件"),
        h("button", {
          type: "button", className: "wb-btn", "data-companion-ask-ai": "true",
          onClick: companionAskAiToConnect
        }, typeof wbIcon === "function" ? wbIcon("chat", 12) : null, "让 AI 帮我连手机")));
  }
  var link = typeof resolveCompanionLinkState === "function"
    ? resolveCompanionLinkState(state, mc)
    : { status: (mc.mobileDevice && mc.mobileDevice.online) ? "connected" : "unpaired", transport: "", deviceName: (mc.mobileDevice && mc.mobileDevice.deviceName) || "" };
  var mobOnline = link.status === "connected";
  var mobReconn = link.status === "reconnecting";
  var mobOfflinePaired = link.status === "offline";
  var peerLabel = link.deviceName || link.deviceId || "已就绪";
  var mobText = mobOnline
    ? ("● 移动伴侣在线 · " + peerLabel)
    : mobReconn
      ? ("● 正在重连 · " + peerLabel)
      : mobOfflinePaired
        ? ("○ 已配对·离线 · " + peerLabel)
        : "○ 移动伴侣待连接";
  var urls = Array.isArray(mc.candidateUrls) ? mc.candidateUrls : [];
  var portVal = mc.lanPort != null ? mc.lanPort : 0;
  var portDesc = mc.lanListening ? ("端口 " + portVal + " 监听中" + (mc.lanFallbackFrom ? ("（默认 " + mc.lanFallbackFrom + " 占用，已顺延）") : "")) : ("端口 " + portVal + " 未监听");
  var lanState = portDesc + (mc.lanError ? ("（" + mc.lanError + "）") : "");
  var activeQr = (state && state.remoteQrUrl) || "";
  var titleSuffix = mobOnline ? "在线" : (mobReconn ? "重连中" : (mobOfflinePaired ? "离线" : "待配置"));
  return h("div", { className: "wb-card", "data-remote-companion": "true" },
    typeof renderPendingPairRequestsBanner === "function" ? renderPendingPairRequestsBanner(state) : null,
    h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
      h("h4", { className: "wb-card-title" }, typeof wbIcon === "function" ? wbIcon("radio", 13) : null, "手机无线连接组件（" + titleSuffix + "）"),
      h("span", { className: "wb-chip", "data-companion-top-status": link.status, style: { color: mobOnline ? C.ok : (mobReconn ? C.warn : C.muted) } }, mobText)),
    h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
      h("span", { className: "wb-muted" }, "局域网服务：" + lanState),
      rc.errandRoleId ? h("span", { className: "wb-muted" }, "外勤角色：" + rc.errandRoleId) : null),
    urls.length ? h("div", { style: { display: "grid", gap: 4 } }, urls.slice(0, 4).map(function (u) {
      return h("div", { key: u, style: { display: "grid", gap: 4 } },
        h("div", { className: "wb-row", style: { justifyContent: "space-between", background: C.bgSoft, padding: "3px 6px", borderRadius: 6 } },
          h("code", { style: { fontSize: 11, wordBreak: "break-all" } }, u),
          h("div", { className: "wb-row", style: { gap: 4 } },
            h("button", { type: "button", className: "wb-btn", "data-companion-qr": u, onClick: function () { store.set({ remoteQrUrl: activeQr === u ? "" : u, remoteQrKind: activeQr === u ? "" : "gateway" }); } }, "二维码"),
            h("button", { type: "button", className: "wb-btn", onClick: function () { bridgeCopyText(u, "已复制无线接入地址"); } }, "复制"))),
        activeQr === u && typeof renderQrPreviewBox === "function" ? renderQrPreviewBox(u, "扫码直连无线伴侣网关", function () { store.set({ remoteQrUrl: "", remoteQrKind: "" }); }) : null);
    })) : h("p", { className: "wb-muted" }, "开启网关后将自动展示可直连的局域网/热点地址，供移动伴侣客户端扫码或直连。"),
    renderCompanionOutboundControls(state, mc));
}
