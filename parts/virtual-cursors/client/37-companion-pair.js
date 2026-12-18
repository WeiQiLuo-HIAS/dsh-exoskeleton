/* Zero-firewall phone companion outbound scan, 1-tap approval, 6-digit code & 2-min QR ticket (ES5). */
var MOBILE_DISCOVER_URL = API + "/remote/mobile/discover";
var MOBILE_PAIR_URL = API + "/remote/mobile/pair";
var MOBILE_PAIR_INITIATE_URL = API + "/remote/mobile/pair/initiate";
var MOBILE_PAIR_CODE_GEN_URL = API + "/remote/mobile/pair/code/generate";
var REMOTE_UI_TICKET_URL = API + "/remote/ui-ticket";

function humanizeCompanionError(raw) {
  var s = String(raw || "").trim();
  if (!s) return "";
  if (/127\.0\.0\.1:18953/i.test(s)) return "手机伴侣尚未接入（未发现可用的局域网连接地址）";
  if (/ECONNREFUSED/i.test(s)) return "手机伴侣未在对应地址监听或已被防火墙拦截，请确认手机端已开启服务";
  if (/ETIMEDOUT|timeout|timed out/i.test(s)) return "连接手机伴侣超时，请确认手机与电脑处于同一局域网";
  if (/fetch failed|network|ENOTFOUND|EHOSTUNREACH/i.test(s)) return "无法触达手机伴侣网络，请检查 Wi-Fi 或局域网地址";
  return s;
}

function buildLanUiUrl(rc, mc) {
  if (rc && typeof rc.lanMobileUiUrl === "string" && rc.lanMobileUiUrl.trim()) {
    return rc.lanMobileUiUrl.trim();
  }
  if (mc && mc.lanListening && Array.isArray(mc.candidateUrls) && mc.candidateUrls[0]) {
    var rawBase = String(mc.candidateUrls[0]).replace(/\/+$/, "");
    return /\/remote$/i.test(rawBase) ? (rawBase + "/ui") : (rawBase + API + "/remote/ui");
  }
  return "";
}

function companionTransportLabel(t) {
  if (t === "usb") return "USB 有线";
  if (t === "hotspot") return "手机热点";
  if (t === "lan") return "局域网直连";
  if (t === "relay") return "网关中继";
  return "";
}

function resolveCompanionLinkState(state, mc) {
  var rc = state && state.remoteCommander && typeof state.remoteCommander === "object" ? state.remoteCommander : {};
  var raw = (mc && mc.companionLinkState && typeof mc.companionLinkState === "object")
    ? mc.companionLinkState
    : (rc.companionLinkState && typeof rc.companionLinkState === "object" ? rc.companionLinkState : null);
  if (raw && typeof raw.status === "string") {
    return {
      status: raw.status,
      transport: String(raw.transport || ""),
      deviceId: String(raw.deviceId || ""),
      deviceName: String(raw.deviceName || ""),
      lastSeenAt: String(raw.lastSeenAt || ""),
      activeEndpoint: String(raw.activeEndpoint || ""),
    };
  }
  var ob = mc && mc.outbound && typeof mc.outbound === "object" ? mc.outbound : {};
  var mob = mc && mc.mobileDevice && typeof mc.mobileDevice === "object" ? mc.mobileDevice : {};
  var connected = ob.active === true || mob.online === true;
  return {
    status: connected ? "connected" : (ob.paired || mob.paired ? "offline" : "unpaired"),
    transport: ob.active ? "lan" : (mob.online ? "relay" : ""),
    deviceId: String(mob.deviceId || ""),
    deviceName: String((mob.manifest && mob.manifest.name) || mob.deviceName || ""),
    lastSeenAt: String(mob.lastSeenAt || ""),
    activeEndpoint: String(ob.companionUrl || mob.companionUrl || ""),
  };
}

function isLoopbackAdbHost(host) {
  return /^127\.0\.0\.1:18953$/i.test(String(host || "").trim());
}

function companionDiscover() {
  if (typeof fetch !== "function") return Promise.resolve(null);
  store.set({ remoteBusy: "mobile-discover" });
  return remotePostJson(MOBILE_DISCOVER_URL, {}).then(function (res) {
    var firstHost = (res && (res.found || res.phoneHost)) ? String(res.found || res.phoneHost).trim() : "";
    var pairErr = (res && res.pairError) ? humanizeCompanionError(res.pairError) : "";
    var patch = { remoteBusy: "", companionScanResult: res || {}, companionPairError: pairErr };
    var curDraft = String(store.get().companionHostDraft || "").trim();
    if (firstHost && !isLoopbackAdbHost(firstHost) && pairErr) {
      patch.companionHostDraft = firstHost;
    } else if (isLoopbackAdbHost(curDraft)) {
      patch.companionHostDraft = "";
    }
    store.set(patch);
    var msg = pairErr
      ? ((firstHost ? ("发现手机 " + firstHost + "：") : "") + pairErr + "（请填入手机显示的 6 位配对码后点「直连配对」）")
      : ((res && res.message) || (firstHost ? ("发现局域网手机：" + firstHost) : "局域网手机扫描完成"));
    flash(msg);
    if (typeof loadState === "function") loadState();
    return res;
  }).catch(function (err) {
    store.set({ remoteBusy: "" });
    flash("扫描局域网手机失败：" + humanizeCompanionError((err && err.message) || err));
    return null;
  });
}

function companionPair(phoneHost, pairingCode) {
  var host = String(phoneHost || "").trim();
  var code = String(pairingCode || "").trim();
  if (!host) {
    flash("请输入手机 IP:端口（或先点击「扫描局域网手机」）");
    return Promise.resolve(null);
  }
  if (typeof fetch !== "function") return Promise.resolve(null);
  store.set({ remoteBusy: "mobile-pair" });
  var payload = { phoneHost: host };
  if (code) payload.pairingCode = code;
  return remotePostJson(MOBILE_PAIR_URL, payload).then(function (res) {
    store.set({ remoteBusy: "", companionHostDraft: "", companionCodeDraft: "", companionPairError: "", companionOutboundReq: null });
    flash((res && res.message) || ("已直连配对手机伴侣：" + ((res && res.companionUrl) || host)));
    if (typeof loadState === "function") loadState();
    return res;
  }).catch(function (err) {
    store.set({ remoteBusy: "" });
    flash("直连配对失败：" + humanizeCompanionError((err && err.message) || err));
    return null;
  });
}

function companionInitiatePair(dev) {
  var host = String((dev && dev.host) || dev || "").trim();
  if (!host) {
    flash("请先扫描并选择一台手机");
    return Promise.resolve(null);
  }
  if (typeof fetch !== "function") return Promise.resolve(null);
  store.set({ remoteBusy: "mobile-initiate", companionPairError: "" });
  return remotePostJson(MOBILE_PAIR_INITIATE_URL, {
    phoneHost: host,
    deviceId: (dev && dev.deviceId) || "",
    deviceName: (dev && (dev.deviceName || dev.name)) || "",
    transport: (dev && dev.transport) || "",
  }).then(function (res) {
    if (res && res.ok === false && res.fallbackToCode) {
      var fbPatch = {
        remoteBusy: "",
        companionPairError: res.error || "对方手机版本暂不支持弹窗允许，请改用备用 6 位配对码连接。",
        companionOutboundReq: null,
      };
      if (!isLoopbackAdbHost(host)) fbPatch.companionHostDraft = host;
      store.set(fbPatch);
      flash(res.error || "对方手机版本暂不支持弹窗允许，请改用备用 6 位配对码连接。");
      return res;
    }
    var reqInfo = res ? {
      requestId: res.requestId || "",
      phoneHost: res.phoneHost || host,
      deviceName: res.deviceName || (dev && (dev.deviceName || dev.name)) || host,
      verifyCode: res.verifyCode || "",
      status: res.pairStatus || "pending",
    } : null;
    store.set({ remoteBusy: "", companionOutboundReq: reqInfo });
    flash((res && res.message) || ("已向手机发送连接请求，请在手机弹窗核对数字 " + (res && res.verifyCode ? res.verifyCode : "") + " 后点「允许」"));
    if (typeof loadState === "function") loadState();
    return res;
  }).catch(function (err) {
    store.set({ remoteBusy: "" });
    flash("发起连接请求失败：" + humanizeCompanionError((err && err.message) || err));
    return null;
  });
}

function companionGeneratePairCode() {
  if (typeof fetch !== "function") return Promise.resolve(null);
  store.set({ remoteBusy: "mobile-gen-code" });
  return remotePostJson(MOBILE_PAIR_CODE_GEN_URL, {}).then(function (res) {
    var code = res && res.pairingCode ? String(res.pairingCode).trim() : "";
    store.set({
      remoteBusy: "",
      companionGeneratedCode: code ? { code: code, expiresAt: res.expiresAt || "", expiresInSec: res.expiresInSec || 300 } : null,
    });
    if (code) flash("已生成 6 位限时配对码：" + code + "（5 分钟有效，输错 5 次自动作废）");
    return res;
  }).catch(function (err) {
    store.set({ remoteBusy: "" });
    flash("生成 6 位配对码失败：" + humanizeCompanionError((err && err.message) || err));
    return null;
  });
}

function remoteToggleMobileUiQr(lanUiUrl, forceRefresh) {
  var cur = store.get();
  var activeKind = cur.remoteQrKind || "";
  if (!forceRefresh && activeKind === "mobile-ui" && cur.remoteQrUrl) {
    store.set({ remoteQrUrl: "", remoteQrKind: "", remoteQrTicketMeta: null });
    return Promise.resolve(null);
  }
  store.set({ remoteQrUrl: lanUiUrl, remoteQrKind: "mobile-ui", remoteQrTicketMeta: null });
  if (typeof fetch !== "function") return Promise.resolve(null);
  return remotePostJson(REMOTE_UI_TICKET_URL, {}).then(function (res) {
    var st = store.get();
    if (st.remoteQrKind !== "mobile-ui") return res;
    if (res && res.ok && res.pairTicket) {
      var sep = lanUiUrl.indexOf("?") >= 0 ? "&" : "?";
      var ticketUrl = (res.url && /^https?:\/\//i.test(res.url)) ? res.url : (lanUiUrl + sep + "pairTicket=" + encodeURIComponent(res.pairTicket));
      store.set({
        remoteQrUrl: ticketUrl,
        remoteQrKind: "mobile-ui",
        remoteQrTicketMeta: { expiresInSec: res.expiresInSec || 120, expiresAt: res.expiresAt || "" },
      });
    }
    return res;
  }).catch(function () { return null; });
}

function collectCompanionCandidates(scan) {
  var out = [];
  var seen = {};
  var raw = (scan && Array.isArray(scan.devices) ? scan.devices : [])
    .concat(scan && Array.isArray(scan.candidates) ? scan.candidates : []);
  for (var i = 0; i < raw.length; i += 1) {
    var d = raw[i];
    var hst = String((d && d.host) || d || "").trim();
    if (!hst || seen[hst]) continue;
    seen[hst] = true;
    out.push(d && typeof d === "object" ? d : { host: hst });
  }
  return out;
}

function buildRemoteAiBootstrapCard(state, rc, tok) {
  var mc = state && state.mobileCompanion && typeof state.mobileCompanion === "object" ? state.mobileCompanion : null;
  var mob = mc && mc.mobileDevice && typeof mc.mobileDevice === "object" ? mc.mobileDevice : null;
  var man = mob && mob.manifest && typeof mob.manifest === "object" ? mob.manifest : null;
  var apiOrigin = (typeof window !== "undefined" && window.location && window.location.origin) ? window.location.origin : "";
  var rawBase = (mc && mc.lanListening && Array.isArray(mc.candidateUrls) && mc.candidateUrls[0])
    ? mc.candidateUrls[0]
    : (apiOrigin + API + "/remote");
  var base = String(rawBase || "").replace(/\/+$/, "");
  var tokenText = String(tok || "").trim();
  var lines = [
    "### DSH 外骨骼工作台 (dsh-exoskeleton) · AI 接入引导卡",
    "- Skill 说明书: " + base + "/skill.md" + (tokenText ? ("?token=" + tokenText) : ""),
    "- Streamable HTTP MCP: " + base + "/mcp",
    tokenText ? ("- Authorization: Bearer " + tokenText) : "- Authorization: Bearer <token>",
    "- 本机动态端点发现文件: ~/.dsh/workbench-v2/runtime-endpoint.json",
  ];
  if (man) {
    var cName = String(man.name || (mob && mob.deviceName) || "无线移动伴侣");
    var cBase = (mob && mob.companionUrl) ? String(mob.companionUrl).replace(/\/+$/, "") : "";
    if (man.skillPath) {
      var sPath = String(man.skillPath);
      var sFull = (!/^https?:\/\//i.test(sPath) && cBase) ? (cBase + (sPath.charAt(0) === "/" ? "" : "/") + sPath) : sPath;
      lines.push("- 伴侣客户端 (" + cName + ") Skill 路径: " + sFull);
    }
    if (man.mcpPath) {
      var mPath = String(man.mcpPath);
      var mFull = (!/^https?:\/\//i.test(mPath) && cBase) ? (cBase + (mPath.charAt(0) === "/" ? "" : "/") + mPath) : mPath;
      lines.push("- 伴侣客户端 (" + cName + ") MCP 路径: " + mFull);
    }
  }
  return lines.join("\n");
}

function copyRemoteAiBootstrapCard(state, rc) {
  var existingTok = state && state.remoteRevealedToken ? String(state.remoteRevealedToken).trim() : "";
  if (existingTok) {
    var readyCard = buildRemoteAiBootstrapCard(state, rc, existingTok);
    bridgeCopyText(readyCard, "已复制 AI 接入引导卡");
    return Promise.resolve(readyCard);
  }
  if (typeof fetch !== "function") {
    var offlineCard = buildRemoteAiBootstrapCard(state, rc, "");
    bridgeCopyText(offlineCard, "已复制 AI 接入引导卡");
    return Promise.resolve(offlineCard);
  }
  store.set({ remoteBusy: "ai-card" });
  return remotePostJson(URLS.remote + "/token", { action: "reveal" }).then(function (res) {
    var tok = (res && res.token) ? String(res.token).trim() : "";
    store.set({ remoteBusy: "", remoteRevealedToken: tok });
    var curState = (typeof store.get === "function" ? store.get() : null) || state;
    var card = buildRemoteAiBootstrapCard(curState, rc, tok);
    bridgeCopyText(card, "已复制 AI 接入引导卡");
    return card;
  }).catch(function (err) {
    store.set({ remoteBusy: "" });
    flash("获取访问密钥失败：" + String((err && err.message) || err));
    return null;
  });
}

function renderRemoteAiCardButton(state, rc) {
  var busy = state && state.remoteBusy === "ai-card";
  return h("button", {
    type: "button",
    className: "wb-btn",
    "data-remote-ai-card": "true",
    disabled: busy,
    onClick: function () { copyRemoteAiBootstrapCard(state, rc); },
  }, typeof wbIcon === "function" ? wbIcon("copy", 12) : null, busy ? "生成引导卡…" : "复制 AI 接入引导卡");
}
