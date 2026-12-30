/** Independent desktop-only report composer. Embed in the same-origin room page. */
export const reportStyles = `
#openReport{border-color:var(--main);color:var(--main);background:var(--pale);font-weight:600}
#reportPanel{padding:0;width:min(880px,96vw);max-height:92dvh;overscroll-behavior:contain;scrollbar-width:thin}
#reportPanel>header{padding:14px 20px;background:var(--paper);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:1}
#reportPanel .report-layout{display:grid;grid-template-columns:minmax(0,1.08fr) minmax(0,1fr)}
#reportPanel .report-layout>section{min-width:0;padding:18px 20px}
#reportPanel .report-layout>section+section{border-left:1px solid var(--line);background:var(--bg)}
#reportPanel p{margin:5px 0 10px;white-space:normal}
#reportPanel .small{line-height:1.55}
#reportPanel input,#reportPanel select{width:100%}
#reportPanel .release-choice{display:grid;grid-template-columns:20px minmax(0,1fr) auto;align-items:center;gap:7px;padding:9px 10px;border:1px solid var(--line);border-radius:10px}
#reportPanel .release-choice input{width:17px;height:17px;margin:2px 0;accent-color:var(--main)}
#reportPanel .release-choice span{overflow-wrap:anywhere;font-weight:500}
#reportPanel .release-choice .offer-dl{font-size:12.5px;padding:4px 9px;white-space:nowrap}
#reportPanel .release-choice:has(:checked){background:var(--pale);border-color:var(--main)}
#reportPanel .release-choice[hidden]{display:none}
#reportPanel .device-verify-details{border:0;margin:6px 0 0;padding:0;font-size:12.5px}
#reportPanel .device-verify-details summary{cursor:pointer;color:var(--main)}
#reportPanel form{display:grid;gap:9px}
#reportPanel label{display:grid;gap:4px;font-size:14px;font-weight:600}
#reportPanel label :is(input,select,textarea){font-weight:400;font-size:15px}
#reportPanel textarea{min-height:114px;margin:0}
#reportPanel .primary{margin:0}
#reportPanel .note{border-radius:9px;background:var(--pale);padding:10px 13px;margin:12px 0}
#reportPanel .note.warning{background:var(--warm);color:var(--warn)}
#reportPanel .report-item{padding:11px 13px;margin:8px 0;border:1px solid var(--line);border-radius:10px;background:var(--paper)}
#reportPanel .report-item strong{font-size:14px}
#reportPanel .report-item button{font-size:13px;padding:4px 8px}
#reportPanel .report-id{font:12px/1.5 ui-monospace,monospace;color:var(--muted);margin-top:5px;user-select:all}
#reportPanel .report-badges{display:flex;gap:5px;flex-wrap:wrap;margin:7px 0}
#reportPanel .report-badges .off{background:var(--bg);color:var(--muted)}
#reportPanel details{border-top:1px solid var(--line);margin-top:15px;padding-top:11px}
#reportPanel #reportOfferDetails{border:0;margin:0;padding:0;font-size:13px}
#reportPanel #reportOfferDetails summary{cursor:pointer;color:var(--main)}
#reportPanel #reportOfferDigest{overflow-wrap:anywhere;user-select:all}
#reportPanel #reportNotice:empty{display:none}
#reportPanel #reportNotice{margin:0;padding:9px 20px;background:var(--pale);line-height:1.6;font-size:14px}
#reportPanel #reportNotice[data-error=true]{background:var(--warm);color:var(--warn)}
#reportPanel #reportRows{max-height:52dvh;overflow:auto;scrollbar-width:thin}
#reportJump{display:none}
@media(max-width:700px){
 #reportJump{display:flex;gap:5px;justify-content:space-between;flex-basis:100%}
 #reportJump button{flex:1;background:var(--pale);border:0;color:var(--main)}
 #reportPanel :is(#reportGuide,#reportLog,#reportWrite){scroll-margin-top:115px}
 #reportPanel .report-layout{grid-template-columns:minmax(0,1fr)}
 #reportPanel .report-layout>section+section{border-left:none;border-top:1px solid var(--line)}
 #reportPanel>header,#reportPanel .report-layout>section{padding:12px}
 #reportPanel #reportRows{max-height:none}
 #reportPanel>header button{padding:5px 8px;font-size:13px}
 #reportPanel #reportNotice{padding:8px 12px}
 #reportPanel textarea{min-height:76px}
}
@media(max-width:480px){#openReport{font-size:13px;padding:5px 8px}body>header nav.flex{gap:8px}}
@media(max-width:360px){body>header.flex{gap:3px;padding:0 8px}body>header h1{font-size:16px}body>header nav.flex{gap:6px}#openReport{padding:5px}}
`;

export const reportMarkup = `
<dialog id="reportPanel" aria-labelledby="reportCaption">
<header class="flex spread"><h2 id="reportCaption">手机汇报</h2><div class="flex"><button id="reportReload">刷新状态</button><button id="reportExit">返回群聊</button></div>
<nav id="reportJump" aria-label="汇报导航"><button data-section="reportWrite">写汇报</button><button data-section="reportLog">看回执</button><button data-section="reportGuide">如何升级</button></nav>
</header>
<div id="reportNotice" role="status" aria-live="polite"></div>
<div class="report-layout">
<section id="reportWrite" tabindex="-1">
<h3>发给自己的手机</h3>
<p class="small">只发给下方选中的设备。汇报不会发布到群聊。</p>
<label for="reportDevice" class="small">收件手机</label>
<select id="reportDevice" disabled><option value="">请选择已验证的手机</option></select>
<div id="reportDeviceInfo" class="note small">正在查看手机连接…</div>
<form id="reportForm">
<label>汇报标题<input id="reportSubject" maxlength="120" required placeholder="例如 今天的验收结果" autocomplete="off"></label>
<label>汇报正文<textarea id="reportBody" rows="4" maxlength="6000" required placeholder="输入要发给这台手机的进展"></textarea></label>
<label id="reportOffer" class="small release-choice" hidden><input type="checkbox" id="reportAttach" disabled><span id="reportOfferLabel"></span><button type="button" id="reportOfferDownload" class="offer-dl" hidden>下载安装包</button></label>
<details id="reportOfferDetails" hidden><summary>安装包核验信息</summary>
<p id="reportOfferInfo"></p><div>SHA-256</div><code id="reportOfferDigest"></code></details>
<div class="flex spread"><small id="reportLength">0 / 6000</small><button id="reportQueue" type="submit" class="primary" disabled>加入待送</button></div>
</form>
<details id="reportGuide" tabindex="-1"><summary>首次升级与收取汇报</summary>
<p id="reportRelease" class="small"></p>
<p class="small">旧版 ShellMind 先连接这台电脑。在手机点“＋” → “电脑文件” → “全部”或“文档”，打开电脑提供的 ShellMind 安装包，按系统提示确认覆盖安装。</p>
<p class="small">升级到新版 ShellMind 后，可在“电脑汇报”里查看消息、接收更新，并在手机打开汇报后自动同步已读记录。</p></details>
</section>
<section id="reportLog" tabindex="-1">
<h3>投递回执</h3>
<p class="small" id="reportHistoryHelp">按手机查看最近记录。打开只表示详情页被打开。</p>
<div id="reportRows" aria-live="polite"></div>
</section>
</div>
</dialog>`;

export function mobileReportClient() {
  const $ = id => document.getElementById(id);
  const panel = $("reportPanel"), phone = $("reportDevice"), subject = $("reportSubject"), body = $("reportBody");
  const form = $("reportForm"), submit = $("reportQueue"), reload = $("reportReload");
  const drafts = new Map();
  const attach = $("reportAttach");
  let releaseCard = null;
  const validCard = value => value?.packageName === "io.github.shellmind" &&
    Number.isSafeInteger(value.versionCode) && value.versionCode >= 36 && value.versionCode <= 2100000000 &&
    typeof value.versionName === "string" && /^[0-9][A-Za-z0-9.+_-]{0,62}$/.test(value.versionName) &&
    Number.isSafeInteger(value.size) && value.size > 0 && value.size <= 256 * 1024 * 1024 &&
    typeof value.sha256 === "string" && /^[a-f0-9]{64}$/.test(value.sha256);
  const chosen = () => attach.checked && releaseCard ? releaseCard.sha256 : "";
  const limit = () => chosen() ? 5750 : 6000;
  const fmtVersion = v => {
    const s = String(v || "").trim();
    return s ? (s.startsWith("v") || s.startsWith("V") ? "v" + s.slice(1) : "v" + s) : "版本未知";
  };
  function showOffer(draft) {
    $("reportOffer").hidden = !releaseCard;
    $("reportOfferDetails").hidden = !releaseCard;
    $("reportOfferDetails").open = false;
    const dlBtn = $("reportOfferDownload");
    if (dlBtn) dlBtn.hidden = !releaseCard;
    $("reportOfferInfo").textContent = releaseCard ? releaseCard.packageName + " · " + fmtVersion(releaseCard.versionName) +
      "（内部版本号 " + releaseCard.versionCode + "）· " + (releaseCard.size / 1048576).toFixed(1) + " MB（" + releaseCard.size.toLocaleString("zh-CN") + " 字节）" : "";
    $("reportOfferDigest").textContent = releaseCard?.sha256 || "";
    const stale = draft?.updateSha256 && draft.updateSha256 !== releaseCard?.sha256;
    attach.checked = !!releaseCard && draft?.updateSha256 === releaseCard.sha256;
    if (stale) notice("之前选择的安装包已换版或不可用。已取消勾选，请重新核对。", true);
    if (releaseCard) {
      $("reportOfferLabel").textContent = "附上 ShellMind " + fmtVersion(releaseCard.versionName) + " 安装包 · " +
        (releaseCard.size / 1048576).toFixed(1) + " MB（安装需在手机确认）";
    }
  }
  let devices = [], receipts = [], selected = "", epoch = 0, loading = false, sending = false, pendingCancel = "";
  const time = s => Number.isFinite(Date.parse(s)) ? new Date(s).toLocaleString("zh-CN", {
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false
  }) : "";
  const make = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  function notice(text, error = false) {
    $("reportNotice").textContent = text;
    $("reportNotice").dataset.error = String(error);
    if (text) panel.scrollTop = 0;
  }
  const device = () => devices.find(d => d.deviceId === selected);
  const identify = d => d.deviceName?.endsWith(d.deviceId.slice(-6)) ? d.deviceName :
    [d.deviceName || "已验证手机", d.deviceId.slice(-6)].join(" · ");
  const connected = d => d.connected === true || (d.connected == null && d.online === true);
  const capable = d => {
    if (connected(d)) return d.canReport === true;
    const [major, minor, patch] = String(d.appVersion || "").split(".").map(Number);
    return major > 4 || (major === 4 && (minor > 2 || (minor === 2 && patch >= 1)));
  };
  const status = d => [connected(d) ? "已连接" : "当前离线", d.appVersion || "版本未知"].join(" · ");
  async function call(input) {
    const response = await fetch("/api/exoskeleton/mobile/report-desk", {
      method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
      signal: AbortSignal.timeout(input.action === "queue" ? 35000 : 18000)
    });
    const result = await response.json();
    if (!response.ok || (result.ok === false && !result.status)) throw Error(result.error || "未能核实投递状态。");
    if (input.action !== "devices" && (result.reportId !== input.reportId || result.deviceId !== input.deviceId))
      throw Error("回执与所选手机或汇报编号不一致。");
    return result;
  }
  function controls() {
    phone.disabled = loading || sending || !devices.length;
    const locked = !device() || loading || sending;
    subject.disabled = body.disabled = locked;
    reload.disabled = sending || loading;
    $("reportExit").disabled = sending;
    attach.disabled = locked || !releaseCard;
    submit.disabled = locked || !subject.value.trim() || !body.value.trim() || body.value.length > limit();
    const retry = drafts.get(selected)?.attempt;
    submit.textContent = retry && retry.title === subject.value.trim() && retry.text === body.value.trim() && retry.updateSha256 === chosen()
      ? "按原编号重试" : "加入待送";
    $("reportLength").textContent = body.value.length + " / " + limit() + (body.value.length > limit() ? "，请缩短正文" : "");
    for (const button of $("reportRows").querySelectorAll("button")) button.disabled = sending || loading;
  }
  function info() {
    const d = device(), box = $("reportDeviceInfo");
    box.classList.toggle("warning", !!d && (!connected(d) || !capable(d)));
    if (!d) {
      box.textContent = devices.length ? "请选择目标。离线时最多保留 48 小时，连接后自动尝试投递一次。" :
        "尚无已验证的手机。请先在工作台连接手机，再刷新状态。";
      return;
    }
    const channel = !connected(d) ? "" : d.entry === "restricted" ? " · 手机专用入口" : d.entry === "direct" ? " · 备用入口" : "";
    const last = time(d.lastVerifiedAt);
    const wait = !capable(d) ? "当前手机版本较旧，请先升级到新版 ShellMind。" :
      connected(d) ? "加入后会立即尝试投递。" : "重新连接后才会投递。";
    box.textContent = status(d) + channel + (last ? " · 最近验证 " + last : "") + "。" + wait + "待送最长 48 小时。";
    const current=d.installation?.current===true, record=current?d.installation:d.installation?.lastReported;
    if (record) {
      const simpleState = {
        universal: "与当前安装包一致",
        first_upgrade: "与当前安装包一致",
        different_package: "同版本但安装包文件不同",
        different_release: "与当前发布版本不同",
        no_channel: "暂无发布包可比对",
      };
      const techEvidence = {
        universal: "与当前通用包一致",
        first_upgrade: "与当前首升包一致",
        different_package: "同版本但与当前发布文件不同",
        different_release: "与当前发布版本不同",
        no_channel: "暂无当前发布包可比对",
      };
      const sizeMb = Number.isSafeInteger(record.size) ? (record.size / 1048576).toFixed(1) + " MB" : "";
      const summary = [
        current ? "当前运行" : "上次记录",
        fmtVersion(record.versionName),
        sizeMb,
        simpleState[record.match] || "尚未比对",
      ].filter(Boolean).join(" · ");
      const detailsWrap = make("details", null, "device-verify-details");
      detailsWrap.append(make("summary", "安装包核验信息"));
      const techText = [
        record.packageName,
        "内部版本号 " + record.versionCode,
        techEvidence[record.match] || "尚未比对",
        Number.isSafeInteger(record.size) ? record.size.toLocaleString("zh-CN") + " 字节" : "",
        record.digestPrefix ? "SHA-256 前 12 位 " + record.digestPrefix : "",
        time(record.observedAt) ? "手机上报于 " + time(record.observedAt) : "",
      ].filter(Boolean).join(" · ");
      detailsWrap.append(make("div", techText, "small"));
      box.append(make("p", summary, "small"), detailsWrap);
    } else box.append(make("p", d.appVersion ? "已读取版本号，暂未取得安装包核验摘要。" :
      "尚未核实这台手机正在运行的版本和安装包。", "small"));
  }
  function describe(row) {
    if (row.status === "cancelled") return "已撤销";
    if (row.status === "expired") return "待送已过期";
    if (row.status === "rejected") return "手机未接受";
    if (row.queued || row.status === "queued") return row.reason === "needs_update" ? "待手机升级" : "待送";
    if (row.opened) return "详情已打开";
    if (row.received && row.stored) return "手机已保存";
    if (row.received) return "手机已接收";
    return "尚未确认送达";
  }
  function renderReceipts() {
    const list = $("reportRows");
    list.replaceChildren();
    const rows = receipts.filter(r => !selected || r.deviceId === selected);
    if (!rows.length) list.append(make("p", selected ? "这台手机暂无投递记录。" : "暂无投递记录。", "small"));
    for (const row of rows) {
      const item = make("div", null, "report-item");
      const top = make("div", null, "flex spread");
      top.append(make("strong", describe(row)), make("small", time(row.at)));
      item.append(top);
      const target = devices.find(d => d.deviceId === row.deviceId);
      const source = row.source === "project" ? "项目会话" : row.source === "local" ? "本机汇报" : "桌面面板";
      item.append(make("small", selected ? source : source + " · " +
        (target ? identify(target) : "手机 · " + String(row.deviceId).slice(-6))));
      item.append(make("div", row.reportId, "report-id"));
      if (row.update) {
        const upLabel = make("small", "附带 ShellMind " + fmtVersion(row.update.versionName));
        if (row.update.sha256) upLabel.title = "SHA-256: " + row.update.sha256;
        item.append(upLabel);
        if (target?.appVersion && Date.parse(target.lastVerifiedAt) > Date.parse(row.at))
          item.append(make("small", "该手机随后报告的版本 " + fmtVersion(target.appVersion) + "，安装结果以手机为准。"));
      }
      const flags = make("div", null, "report-badges");
      for (const [key, yes, no] of [["stored", "已保存", "未确认保存"], ["notified", "已通知", "未确认通知"],
        ["displayed", "已展示", "未确认展示"], ["opened", "已打开", "未确认打开"]])
        flags.append(make("span", row[key] ? yes : no, row[key] ? "chip" : "chip off"));
      item.append(flags);
      if (row.opened && time(row.openedAt)) item.append(make("p", "打开时间 " + time(row.openedAt), "small"));
      if (row.queued && time(row.expiresAt)) item.append(make("p", "待送截止 " + time(row.expiresAt), "small"));
      const footer = make("div", null, "flex");
      const check = make("button", "查回执");
      check.onclick = () => row.own === false ? refresh() : act("status", row);
      footer.append(check);
      if (row.canCancel === true && row.queued) {
        const cancel = make("button", pendingCancel === row.reportId ? "确认撤销" : "撤销待送");
        cancel.onclick = () => {
          if (pendingCancel === row.reportId) return act("cancel", row);
          pendingCancel = row.reportId;
          renderReceipts();
        };
        footer.append(cancel);
      }
      item.append(footer);
      list.append(item);
    }
  }
  function showSelected() {
    const draft = drafts.get(selected);
    subject.value = draft?.title || "";
    body.value = draft?.text || "";
    showOffer(draft);
    pendingCancel = "";
    info();
    renderReceipts();
    controls();
  }
  function storeDraft() {
    if (selected) drafts.set(selected, { ...drafts.get(selected), title: subject.value, text: body.value, updateSha256: chosen() });
  }
  async function refresh() {
    const request = ++epoch;
    loading = true;
    controls();
    notice("正在核对已验证手机和投递记录…");
    try {
      const data = await call({ action: "devices" });
      if (request !== epoch || !panel.open) return;
      devices = (data.devices || []).filter(d => d?.verified === true && typeof d.deviceId === "string" && d.deviceId);
      receipts = (data.reports || []).filter(r => r?.deviceId && r?.reportId);
      releaseCard = validCard(data.release) ? data.release : null;
      const release = data.firstUpgrade;
      const releaseVer = release?.versionName ? fmtVersion(release.versionName) : (release?.name || "");
      $("reportRelease").textContent = release?.available ?
        "这台电脑已准备好升级安装包 " + releaseVer + "。" :
        "当前电脑尚未准备好升级安装包。";
      phone.replaceChildren(new Option("请选择已验证的手机", ""));
      for (const d of devices) phone.add(new Option(identify(d) + " · " + status(d), d.deviceId));
      if (!device()) selected = "";
      phone.value = selected;
      $("reportGuide").open = !devices.length || devices.some(d => !capable(d));
      notice("");
    } catch (err) {
      if (request !== epoch || !panel.open) return;
      devices = []; receipts = []; selected = ""; releaseCard = null;
      phone.replaceChildren(new Option("设备列表暂不可用", ""));
      $("reportRelease").textContent = "暂时无法核实更新包。";
      notice("读取失败，请刷新状态。" + err.message, true);
    } finally {
      if (request === epoch) { loading = false; showSelected(); }
    }
  }
  async function act(action, row) {
    if (loading || sending || !row?.deviceId || !row.reportId) return;
    const request = ++epoch;
    pendingCancel = "";
    sending = true;
    controls();
    const input = { action, deviceId: row.deviceId, reportId: row.reportId };
    if (action === "queue") Object.assign(input, { title: row.title, text: row.text });
    if (action === "queue" && row.updateSha256) input.updateSha256 = row.updateSha256;
    notice(action === "queue" ? "正在登记汇报…" : action === "cancel" ? "正在撤销待送…" : "正在核对回执…");
    try {
      const result = await call(input);
      if (request !== epoch || !panel.open) return;
      const expected = action === "queue" ? (row.updateSha256 ? releaseCard : null) : row.update;
      if (expected ? (!validCard(result.update) || (action === "queue" && row.updateSha256 !== expected.sha256) ||
          ["sha256", "versionCode", "versionName", "size", "packageName"].some(k => result.update[k] !== expected[k]))
        : result.update != null || (action === "queue" && row.updateSha256))
        throw Error("回执中的更新版本与本次所选内容不一致。");
      const match = r => r.own !== false && r.deviceId === input.deviceId && r.reportId === input.reportId;
      const updated = { ...receipts.find(match), ...result };
      receipts = [updated, ...receipts.filter(r => !match)].slice(0, 50);
      if (action === "queue" && (result.queued || result.received || result.stored)) {
        drafts.delete(selected);
        subject.value = body.value = "";
        attach.checked = false;
      }
      renderReceipts();
      $("reportRows").scrollTop = 0;
      notice(describe(updated) + " · 编号尾号 " + updated.reportId.slice(-8) + (result.error ? "。" + result.error : ""));
    } catch (err) {
      if (request === epoch) notice(err.message + " 请用原编号核对 " + input.reportId, true);
    } finally {
      if (request === epoch) { sending = false; controls(); }
    }
  }
  form.onsubmit = e => {
    e.preventDefault();
    if (submit.disabled || !device()) return;
    const title = subject.value.trim(), text = body.value.trim(), updateSha256 = chosen();
    const previous = drafts.get(selected)?.attempt;
    const attempt = previous?.title === title && previous.text === text && previous.updateSha256 === updateSha256 ? previous :
      { title, text, updateSha256, deviceId: selected, reportId: "desk-" + crypto.randomUUID() };
    drafts.set(selected, { title, text, updateSha256, attempt });
    void act("queue", attempt);
  };
  phone.onchange = () => {
    storeDraft(); selected = phone.value; notice(""); showSelected();
    if (!capable(device() || {})) $("reportGuide").open = true;
  };
  subject.oninput = body.oninput = () => { storeDraft(); controls(); };
  attach.onchange = () => { storeDraft(); controls(); };
  if ($("reportOfferDownload")) {
    $("reportOfferDownload").onclick = async e => {
      e.preventDefault();
      e.stopPropagation();
      if (!releaseCard) return;
      const btn = $("reportOfferDownload");
      btn.disabled = true;
      try {
        const res = await fetch("/api/exoskeleton/mobile/legacy-update/issue", {
          method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deviceId: selected || undefined }),
          signal: AbortSignal.timeout(12000),
        });
        const data = await res.json().catch(() => ({}));
        const dlUrl = data?.downloadUrl || data?.url || "";
        if (res.ok && dlUrl && typeof dlUrl === "string" && dlUrl.startsWith("/")) {
          const a = document.createElement("a");
          a.href = dlUrl;
          a.download = "ShellMind-" + fmtVersion(releaseCard.versionName) + ".apk";
          a.click();
          notice("已开始下载 ShellMind " + fmtVersion(releaseCard.versionName) + " 安装包。");
        } else {
          attach.checked = true;
          storeDraft();
          controls();
          notice("已为你勾选附带安装包，点击「加入待送」后可在手机上直接确认下载安装。");
        }
      } catch {
        attach.checked = true;
        storeDraft();
        controls();
        notice("已为你勾选附带安装包，点击「加入待送」后可在手机上直接确认下载安装。");
      } finally {
        btn.disabled = false;
      }
    };
  }
  reload.onclick = () => { storeDraft(); void refresh(); };
  for (const jump of $("reportJump").querySelectorAll("button")) jump.onclick = () => {
    const destination = $(jump.dataset.section);
    if (destination === $("reportGuide")) destination.open = true;
    destination.focus({ preventScroll: true });
    destination.scrollIntoView({ block: "start" });
  };
  $("openReport").onclick = () => {
    selected = "";
    panel.showModal();
    showSelected();
    void refresh();
  };
  $("reportExit").onclick = () => { if (!sending) panel.close(); };
  panel.oncancel = e => { if (sending) e.preventDefault(); };
  panel.onclose = () => { storeDraft(); ++epoch; loading = false; };
}
