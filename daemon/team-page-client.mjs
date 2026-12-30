// Static function serialized in the local application page. All project data is
// inserted as text. No HTML from a collaboration record is executed here.
export function teamPage(defaultWorkspaceDir) {
  const get = id => document.getElementById(id);
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const el = (tag, cls, ...children) => {
    const n = make(tag, cls);
    n.append(...children);
    return n;
  };
  const line = (text, cls) => make("p", cls || "", text);
  const sub = text => line(text, "light");
  const cap = (name, value) => el("div", "metric", line(name, "label"), make("strong", "", value));
  const item = (heading, hint) => el("div", "item", line(heading), sub(hint));
  const detail = (name, text) => el("details", "", make("summary", "", name), make("pre", "", text));
  const fmt = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("zh-CN", {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) : "";
  const name = key => ({ codex: "Codex", antigravity: "反重力", dsh: "DSH" })[key] || key || "未记录";
  const stage = key => ({ started: "开始实测", observed: "初步发现", blocked: "报告阻塞", resolved: "解除阻塞" })[key] || "记录";
  const step = c => (['awaiting_retest','basis_changed','files_changed'].includes(c.reviewState?.state) && c.reviewState.label) || c.phase || (c.held ? "暂存" : ({ "in-review": "待验收", "in-progress": "进行中", done: "已结单", backlog: "待启动" })[c.column] || "未归类");
  const verdict = key => ({ pass: "通过", fail: "未通过", unverified: "未验证", blocked: "受阻" })[key] || "没有正式结论";
  const url = new URL(location.href);
  const ws = url.searchParams.get("workspaceDir") || (typeof defaultWorkspaceDir === "string" ? defaultWorkspaceDir : "");
  const requested = url.searchParams.get("ticketId");
  const idOK = id => typeof id === "string" && /^[\w.-]{1,120}$/.test(id);
  let catalog = [], project, filter = "", active = requested, epoch = 0, offset;
  const signal = v => { get("notice").textContent = v || ""; };
  const setBusy = busy => { get("focus").setAttribute("aria-busy", String(busy)); get("reload").disabled = busy; };
  const labels = [["全部", ""], ["进行中", "in-progress"], ["待验收", "in-review"], ["已结单", "done"]];
  const tabs = labels.map(([label, key]) => {
    const button = make("button", "", label);
    button.onclick = () => { filter = key; displayList(); };
    get("tabs").append(button);
    return button;
  });
  async function load(args) {
    const res = await fetch("/api/exoskeleton/organ/call", {
      method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ actor: "project-reader", workspaceDir: ws, organId: "project-team", action: "resume", args }),
    });
    const { ok, data, error } = await res.json();
    if (!res.ok || !ok || !data || data.workspaceDir !== ws ||
      (args.ticketId && (data.ticket?.ticketId !== args.ticketId || data.handover?.ticketId !== args.ticketId)) ||
      (args.previewVersionId && data.preview?.versionId !== args.previewVersionId))
      throw Error(error || "项目或工单不匹配");
    return data;
  }

  function displayList() {
    const q = get("search").value.trim().toLowerCase();
    const rows = catalog.filter(c => (!filter || filter === c.column) &&
      (c.ticketId + " " + c.title + " " + (c.deliveryVersion || "")).toLowerCase().includes(q));
    tabs.forEach((b, i) => {
      b.className = labels[i][1] === filter ? "current" : "";
      b.setAttribute("aria-pressed", String(!!b.className));
    });
    const list = get("items");
    list.replaceChildren();
    if (!rows.length) list.append(sub(catalog.length ? "没有匹配的工单。" : "尚未建立工单。"));
    for (const c of rows) {
      const button = el("button", "task", el("small", "", c.ticketId, make("span", "", step(c))),
        make("strong", "", c.title));
      button.onclick = () => select(c.ticketId);
      button.setAttribute("aria-current", String(c.ticketId === active));
      list.append(button);
    }
    // Narrow screens keep every loaded ticket available even after a desktop filter.
    const menu = get("choose");
    const summaryStep = c => ({ awaiting_retest: "待复验", files_changed: "核对原件", basis_changed: "方向已变",
      independent_pass: "独立通过", failed: "未通过" })[c.reviewState?.state] || step(c);
    menu.replaceChildren(...catalog.map(c => new Option(c.ticketId + " · " + summaryStep(c) + " · " + c.title, c.ticketId)));
    menu.value = active || "";
    menu.disabled = !catalog.length;
    get("more").hidden = !Number.isInteger(offset);
  }
  function directions(data) {
    const panel = el("section", "card", make("h3", "", "机主方向"));
    const list = data.directions || [];
    if (!list.length) panel.append(sub("当前项目暂无单独登记的方向。"));
    for (const d of list) panel.append(el("div", "item", make("strong", "", d.key), line(d.summary, "note"),
      sub([d.nodeId ? "章节 " + d.nodeId : "整个项目", name(d.actor) + " 记录", fmt(d.at)].join(" · "))));
    return panel;
  }
  function attach(v, label) {
    if (!v?.versionId || v.integrity !== "matched") return sub("暂无可对比版本。");
    const u = new URL("/api/workbench-v2/preview", location.origin);
    u.searchParams.set("workspaceDir", ws);
    u.searchParams.set("versionId", v.versionId);
    const a = make("a", "", label);
    a.href = u.href; a.rel = "noreferrer noopener"; a.target = "_blank";
    return a;
  }
  function reportFile(ticketId, f) {
    const row = el("details", "", make("summary", "", "核对初审附件"));
    const feedback = sub("");
    row.append(feedback);
    row.ontoggle = async () => {
      if (!row.open || row.dataset.checked) return;
      const stamp = epoch;
      row.dataset.checked = "loading";
      feedback.textContent = "正在核对附件…";
      try {
        const { preview } = await load({ ticketId, previewVersionId: f.evidence.versionId });
        if (stamp !== epoch || !row.isConnected) return;
        if (preview.integrity !== "matched" || preview.sha256 !== f.evidence.sha256)
          throw Error("附件与记录不符");
        feedback.replaceChildren(attach(preview, (preview.label || "查看附件") + " ↗"));
        row.dataset.checked = "yes";
      } catch {
        delete row.dataset.checked;
        feedback.textContent = "未核实这份附件。请收起后再试。";
      }
    };
    return row;
  }
  function render(data) {
    const t = data.ticket, h = data.handover;
    const pane = get("focus");
    if (!t || !h) {
      pane.replaceChildren(el("section", "top", make("h2", "", "还没有已登记的工单"), sub("可先从项目方向和项目方案了解当前目标。")),
        directions(data));
      return;
    }
    const m = t.meta, l = h.lastConclusion;
    const state = t.reviewState || h.reviewState;
    const historical = !!(l && (l.historical || state?.historical ||
      (m.deliveryVersion && l.testedVersion && m.deliveryVersion !== l.testedVersion)));
    const top = el("section", "top",
      el("div", "row", make("span", "mono", t.ticketId + "  /  " + (m.deliveryVersion || "尚未交卷")),
        make("span", "status" + (h.blocked || (l?.verdict === "fail" && !historical) ? " warn" : !t.currentPass ? " muted" : ""), h.phase)),
      make("h2", "", m.title));
    const review = l ? [historical ? "历史结论" : "本次实测", l.testedVersion, verdict(l.verdict), name(l.actor)].filter(Boolean).join(" · ") : "尚无正式结论";
    const conclusion = cap(["独立验收结论", m.deliveryVersion].filter(Boolean).join(" · "), state?.label || review);
    if (state?.label && l) conclusion.append(sub(review));
    const integrity = ({ matched: "与交付一致", unavailable: "原件不可读", changed: "内容已变化",
      unbound: "未附校验记录", "not-submitted": "尚未交卷" })[t.integrity] || "尚未核对";
    top.append(el("div", "facts", conclusion, cap("交付原件", integrity),
      cap("目前认领", h.owners?.map(name).join("、") || "暂无有效认领")));
    if (h.blocker) top.append(line(h.blocker, "alert"));
    top.append(el("div", "next", line("下一步", "label"), line(h.next)));
    const summary = data.node?.summary;
    top.append(summary?.length > 120 ? detail("方案说明", summary) :
      line(summary ? "方案说明 · " + summary : "这项工作还没有关联方案说明。", "note"));
    const receipt = el("section", "box", make("h3", "", "验收邀请"));
    if (!h.deliveries?.length) receipt.append(sub("未找到与当前版本绑定的邀请，其他往来不作推断。"));
    for (const d of h.deliveries || []) {
      const timeout = d.wake === "unknown" && d.wakeReason === "host_timeout";
      const what = d.readConfirmed ? "已确认收到" : timeout ? "提示等待超时，待核对已读" : d.wake === "accepted" ? "已发出提醒，等待已读" :
        d.deliveryStatus === "injected_via_hook" ? "已送达对方窗口，等待已读" : "已排队，等待已读";
      const times = [d.deliveryId, fmt(d.createdAt) && "发出 " + fmt(d.createdAt)];
      if (fmt(d.wakeStartedAt)) times.push("提示开始 " + fmt(d.wakeStartedAt));
      if (timeout) times.push("提示等待超时，结果未知 " + fmt(d.wakeFinishedAt));
      else if (fmt(d.wakeFinishedAt)) times.push("提示结束 " + fmt(d.wakeFinishedAt));
      if (d.readConfirmed) {
        const lag = Date.parse(d.ackedAt) - Date.parse(d.wakeFinishedAt);
        times.push("已确认收到 " + fmt(d.ackedAt) + (timeout && lag >= 1000 ? "（超时后约 " + Math.round(lag / 1000) + " 秒）" : ""));
        if (fmt(d.ackUpdatedAt) && d.ackUpdatedAt !== d.ackedAt) times.push("已读更新 " + fmt(d.ackUpdatedAt));
      }
      receipt.append(item(name(d.targetHostId) + " · " + what, times.filter(Boolean).join(" · ")));
    }
    if (h.deliveries?.length) receipt.append(sub("已确认收到仅代表已读，独立验收结论请看上方工单。"));
    const reports = el("section", "box", make("h3", "", "对方实测结果"));
    if (!h.findings?.length) reports.append(sub("没有单独的初步报告。正式结论见实测原件。"));
    for (const f of h.findings || []) {
      const record = item(stage(f.stage) + " · " + name(f.actor), f.summary + " · " + fmt(f.at));
      if (f.evidence?.versionId && f.evidence?.sha256) record.append(reportFile(t.ticketId, f));
      reports.append(record);
    }
    if (h.previousFindings?.length) reports.append(detail("上版记录", h.previousFindings.map(f =>
      [f.testedVersion, name(f.actor), stage(f.stage), f.summary].join(" · ")).join("\n")));
    const docs = el("section", "card", el("div", "row", make("h3", "", "核对原件"),
      attach(t.deliveryPreview || data.preview, t.deliveryPreview ? "查看本版预览 ↗" : "章节预览 ↗")));
    if (m.deliveryVersion) docs.append(item([m.deliveryVersion, name(m.deliveredBy), fmt(m.deliveredAt)].filter(Boolean).join(" · "),
      t.directionCurrent ? "方向和方案与交付时一致" : "没有确认交付依据仍然有效"));
    if (t.requiredScope?.length) docs.append(detail("本单必验项", t.requiredScope.join("\n")));
    if (t.reviewMd) docs.append(detail("实测报告", t.reviewMd));
    if (t.usageGuideMd) docs.append(detail("使用说明", t.usageGuideMd.replace(/<!-- exo-[\s\S]*?-->/g, "").trim()));
    if (m.deliverables?.length) {
      const delivBlock = detail("交付清单 · " + m.deliverables.length + " 份文件", m.deliverables.join("\n"));
      if (t.submittedSha256) {
        const hashFold = detail("文件校验指纹", t.submittedSha256);
        hashFold.title = "用于核对文件一致性的 SHA-256 校验值";
        delivBlock.append(hashFold);
      }
      docs.append(delivBlock);
    } else if (t.submittedSha256) {
      const hashFold = detail("文件校验指纹", t.submittedSha256);
      hashFold.title = "用于核对文件一致性的 SHA-256 校验值";
      docs.append(hashFold);
    }
    if (t.ticketMd) docs.append(detail("工单原文", t.ticketMd));
    if (t.deliveryHistory?.length) {
      const histBlock = detail("历次交付", t.deliveryHistory.map(d =>
        [d.deliveryVersion, name(d.deliveredBy), fmt(d.deliveredAt)].filter(Boolean).join(" · ")).join("\n\n"));
      const histHashes = t.deliveryHistory.filter(d => d.id || d.sha256).map(d =>
        [d.deliveryVersion, d.id, d.sha256].filter(Boolean).join(" · ")).join("\n");
      if (histHashes) histBlock.append(detail("历次校验记录", histHashes));
      docs.append(histBlock);
    }
    pane.replaceChildren(top, el("div", "evidence", receipt, reports), docs, directions(data));
  }

  function reflectSelection(id) {
    active = id;
    if (id) url.searchParams.set("ticketId", id);
    else url.searchParams.delete("ticketId");
    history.replaceState(null, "", url);
  }
  async function select(id, refresh = false) {
    const seq = ++epoch;
    signal(""); setBusy(true);
    get("stamp").textContent = "";
    get("focus").replaceChildren(el("section", "top", line("正在读取项目原件…")));
    try {
      if (!ws || (id && !idOK(id))) throw Error("缺少有效项目或工单编号");
      if (id) reflectSelection(id);
      if (refresh || !project) {
        const latest = await load({});
        if (seq !== epoch) return;
        project = latest;
        catalog = (project.tickets || []).map(c => ({ ...c,
          phase: project.handoverSummary?.pendingReviews?.find(r => r.ticketId === c.ticketId)?.phase }));
        offset = project.nextOffset;
        const folder = ws.split(/[\\/]/).pop();
        get("project").textContent = [project.project.title, folder !== project.project.title ? folder : ""].filter(Boolean).join(" · ");
        get("project").title = ws;
        get("room").href = "/rooms?" + new URLSearchParams({ workspaceDir: ws });
        get("room").hidden = false;
      }
      reflectSelection(id || project.handoverSummary?.activeTicketId || null);
      displayList();
      const d = active ? await load({ ticketId: active }) : project;
      if (seq !== epoch) return;
      if (d.ticket && !catalog.some(c => c.ticketId === active)) {
        catalog.unshift({ ticketId: active, title: d.ticket.meta.title, column: d.ticket.column }); displayList();
      }
      if (d.ticket) {
        const c = catalog.find(x => x.ticketId === active);
        if (c) {
          Object.assign(c, { column: d.ticket.column, held: d.ticket.meta.held, title: d.ticket.meta.title,
            deliveryVersion: d.ticket.meta.deliveryVersion, reviewState: d.ticket.reviewState || d.handover.reviewState, phase: d.handover.phase });
          displayList();
        }
      }
      render(d);
      get("stamp").textContent = "更新于 " + new Date().toLocaleTimeString("zh-CN", { hour12: false });
    } catch (e) {
      if (seq !== epoch) return;
      get("focus").replaceChildren(); get("stamp").textContent = "";
      signal("读取失败，未显示其他项目数据。" + e.message + "　请核对后刷新。");
    } finally { if (seq === epoch) setBusy(false); }
  }

  get("more").onclick = async () => {
    const seq = epoch, button = get("more");
    button.disabled = true;
    try {
      const d = await load({ offset });
      if (seq !== epoch) return;
      const known = new Set(catalog.map(x => x.ticketId));
      catalog.push(...(d.tickets || []).filter(c => !known.has(c.ticketId)));
      offset = d.nextOffset; displayList();
    } catch (e) { if (seq === epoch) signal("加载失败，请刷新。" + e.message); }
    finally { button.disabled = false; }
  };
  get("back").href = "/?" + new URLSearchParams({ workspaceDir: ws || "" });
  get("choose").onchange = e => select(e.target.value);
  get("search").oninput = displayList;
  get("reload").onclick = () => select(active, true);
  select(requested, true);
}
