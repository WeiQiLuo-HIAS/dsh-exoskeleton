/* Human control panel body: part toggles, project binding, concurrency, model overrides. */
var ROLE_SPECS = [
  { id: "coordinator", label: "主控代理（规划与派单）" },
  { id: "worker.dev", label: "开发执行代理（隔离开发）" },
  { id: "worker.research", label: "科研分析代理（持久 Python）" },
  { id: "qa.blackbox", label: "黑盒 QA 验收代理" },
];
var MODEL_GUIDE_PROMPT =
  "请按 DSH 外骨骼工作台《装机模型引导》（调 wb_bridge(action=\"manual\") 查看最新步骤）帮我检测本机已登录、免 API Key 的订阅制 ACP CLI（如 agy、claude-agent-acp、codex-acp、gemini --acp 等支持 acp/--stdio 的本地命令）；API Key 或兼容网关模型我会直接在 DSH 原生「设置 → 模型」里配置。经我确认后请把本地 ACP CLI 写入 externalRouters 并刷新工作台模型列表，再帮我从下拉选项里推荐主控与开发/科研/黑盒 QA 的分工配置。";

function roleModelSpecs(state) {
  var roles = Array.isArray(state.roles) ? state.roles : [];
  var byId = {};
  roles.forEach(function (r) { if (r && r.id) byId[r.id] = r; });
  var out = ROLE_SPECS.map(function (r) {
    return Object.assign({}, r, { defaultModel: byId[r.id] && byId[r.id].model ? byId[r.id].model : undefined });
  });
  var seen = {};
  out.forEach(function (r) { seen[r.id] = true; });
  roles.forEach(function (r) {
    if (!r || !r.id || r.builtin || seen[r.id]) return;
    seen[r.id] = true;
    out.push({
      id: r.id,
      label: (r.name || r.id) + "（自定义 · " + r.id + "）",
      isChild: !!r.extends,
      defaultModel: r.model,
    });
  });
  return out;
}

function encodeRoleModelValue(entry, groups) {
  if (!entry) return "";
  var model = "";
  var provider = "";
  if (typeof entry === "string") {
    var raw = String(entry).trim();
    var sep = raw.indexOf("::");
    if (sep >= 0) { provider = raw.slice(0, sep).trim(); model = raw.slice(sep + 2).trim(); }
    else model = raw;
  } else if (typeof entry === "object" && entry.model) {
    model = String(entry.model || "").trim();
    provider = String(entry.provider || "").trim();
  }
  if (!model) return "";
  if (provider) return provider + "::" + model;
  var list = Array.isArray(groups) ? groups : [];
  for (var i = 0; i < list.length; i += 1) {
    var g = list[i];
    var ms = Array.isArray(g && g.models) ? g.models : [];
    for (var j = 0; j < ms.length; j += 1) {
      if (ms[j] && ms[j].id === model) return String(g.provider || "") + "::" + model;
    }
  }
  return "::" + model;
}

function roleModelDisplayLabel(entry) {
  if (!entry) return "";
  if (typeof entry === "string") return String(entry).replace("::", " / ");
  if (typeof entry === "object" && entry.model) {
    return entry.provider ? (entry.provider + " / " + entry.model) : String(entry.model);
  }
  return "";
}

function isModelUnavailable(state, roleId, curVal) {
  var um = state && state.unavailableModels;
  if (!um || !curVal) return false;
  var modelOnly = curVal.indexOf("::") >= 0 ? curVal.slice(curVal.indexOf("::") + 2) : curVal;
  if (Array.isArray(um)) {
    for (var i = 0; i < um.length; i += 1) {
      var x = um[i];
      if (!x) continue;
      if (typeof x === "string" && (x === curVal || x === modelOnly || x === roleId)) return true;
      if (typeof x === "object" && ((x.provider ? x.provider + "::" + x.model : x.model) === curVal || x.model === modelOnly || x.roleId === roleId)) return true;
    }
    return false;
  }
  if (typeof um === "object") {
    return !!(um[curVal] || um[modelOnly] || (roleId && um[roleId]));
  }
  return false;
}

function hasEncodedModelOption(groups, encoded) {
  if (!encoded) return true;
  var idx = encoded.indexOf("::");
  if (idx < 0) return false;
  var provider = encoded.slice(0, idx);
  var model = encoded.slice(idx + 2);
  var list = Array.isArray(groups) ? groups : [];
  for (var i = 0; i < list.length; i += 1) {
    var g = list[i];
    if (!g || g.provider !== provider) continue;
    var ms = Array.isArray(g.models) ? g.models : [];
    for (var j = 0; j < ms.length; j += 1) {
      if (ms[j] && ms[j].id === model) return true;
    }
  }
  return false;
}

function selectRoleModel(roleId, rawValue) {
  var next = Object.assign({}, store.get().roleModels);
  var raw = String(rawValue || "").trim();
  if (!raw) {
    delete next[roleId];
  } else {
    var idx = raw.indexOf("::");
    var provider = idx >= 0 ? raw.slice(0, idx).trim() : "";
    var model = idx >= 0 ? raw.slice(idx + 2).trim() : raw;
    if (!model) delete next[roleId];
    else next[roleId] = provider ? { provider: provider, model: model } : { model: model };
  }
  store.set({ roleModels: next });
}
var setRoleModelText = selectRoleModel;

function copyModelGuidePrompt() {
  var done = function () {
    flash("已复制 AI 检索引导词");
    store.set({ notice: "已复制装机引导词，直接粘贴发给当前对话的 AI 即可自动检索本机模型并补全下拉选项。" });
  };
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      Promise.resolve(navigator.clipboard.writeText(MODEL_GUIDE_PROMPT)).then(done).catch(function () {
        store.set({ notice: "请复制此引导词发给 AI：" + MODEL_GUIDE_PROMPT });
      });
      return;
    }
  } catch (e) {}
  store.set({ notice: "请发给 AI：" + MODEL_GUIDE_PROMPT });
}

function partRow(state, part) {
  var on = part.status === "active";
  return h("div", { key: part.id, className: "wb-part", "data-dsh-part": part.id },
    h("div", { className: "wb-part-main" },
      h("div", { className: "wb-part-name" },
        h("span", null, part.name || part.id),
        h("span", { className: "wb-state", "data-on": on ? "true" : "false" }, on ? "已启用" : "已停用")),
      h("div", { className: "wb-muted" }, part.summary || part.id)),
    h("button", {
      type: "button", className: "wb-btn", "data-part-toggle": part.id, "data-tone": on ? "link" : "plain",
      disabled: state.busyId === part.id, onClick: function () { togglePart(part.id, !on); },
    }, on ? "停用" : "启用"));
}

/** Bind state at a glance; a prominent bind button was removed to avoid mis-clicks in bystander windows. */
function bindStatusText(state) {
  var sid = String(state.coordinatorSessionId || "");
  if (!sid) return "主控：尚未绑定（外部客户端首次 bind 时自动接管）";
  if (sid.indexOf("external:") === 0) return "主控：外部客户端接管（" + sid.slice("external:".length) + "）";
  return "主控：当前对话已接管";
}
/** Only an external coordinator gets a compact "switch back to this conversation" link (force=true). */
function coordinatorSwitchBack(state) {
  var sid = String(state.coordinatorSessionId || "");
  if (sid.indexOf("external:") !== 0) return null;
  return h("button", {
    type: "button", className: "wb-link wb-link-primary", "data-bind-switch-back": "true",
    disabled: state.busyId === "__bind__", title: "以当前对话接管主控工作台",
    onClick: function () { bindCurrentProject(true); },
  }, "切换回当前对话接管主控");
}

function controlsBody(state, expandedByDefault) {
  var parts = state.parts || [];
  var activeCount = parts.filter(function (p) { return p.status === "active"; }).length;
  var showList = expandedByDefault || state.showPartsList;
  var workersVal = typeof state.maxConcurrentWorkers === "number" ? state.maxConcurrentWorkers : 2;
  return h("div", { style: { display: "grid", gap: 10 } },
    h("div", { className: "wb-row" },
      h("span", { className: "wb-muted", style: { fontWeight: 600, color: C.text } }, "默认整装就绪 · 已启用 " + activeCount + " / " + parts.length + " 个零件"),
      h("span", { className: "wb-muted", "data-bind-status": "true" }, bindStatusText(state)),
      coordinatorSwitchBack(state),
      h("button", {
        type: "button", className: "wb-btn", "data-reincarnate-coordinator": "true",
        disabled: state.busyId === "__reincarnate__",
        title: "拉起全新干净的主控对话，自动从磁盘继承蓝图、草稿与工单状态",
        onClick: reincarnateCoordinator,
      }, typeof wbIcon === "function" ? wbIcon("sync", 12) : null, state.busyId === "__reincarnate__" ? "转生中…" : "主控转生"),
      h("button", { type: "button", className: "wb-btn", disabled: state.busyId === "__seed__", onClick: seedExamples }, "生成单文件零件样板"),
      h("button", { type: "button", className: "wb-btn", "data-refresh-models": "true", disabled: state.busyId === "__refresh_models__", onClick: refreshExternalModels }, "刷新外部模型列表")),
    state.workspaceDir ? h("p", { className: "wb-muted" }, "当前工作区：" + state.workspaceDir) : null,
    state.notice ? h("p", { className: "wb-muted", style: { color: C.link } }, state.notice) : null,
    h("div", { className: "wb-card" },
      h("h4", { className: "wb-card-title" }, "并行执行代理并发上限（0 = 不限并发，默认 2）"),
      h("div", { className: "wb-row" },
        h("input", {
          type: "number", min: 0, step: 1, className: "wb-input", style: { width: 120 },
          value: workersVal, "data-max-concurrent-workers": "true", "aria-label": "最大并行执行代理数",
          onChange: function (e) {
            var n = Number(e.target.value);
            store.set({ maxConcurrentWorkers: isNaN(n) || n < 0 ? 0 : Math.floor(n) });
          },
        }))),
    h("div", { className: "wb-card" },
      h("div", { className: "wb-row", style: { justifyContent: "space-between", alignItems: "center" } },
        h("h4", { className: "wb-card-title", style: { margin: 0 } }, "角色模型分工（全下拉勾选，失效自动回退默认模型）"),
        h("button", { type: "button", className: "wb-btn", "data-copy-model-guide": "true", onClick: copyModelGuidePrompt }, typeof wbIcon === "function" ? wbIcon("copy", 12) : null, "复制 AI 检索引导词")),
      h("p", { className: "wb-muted", style: { margin: "2px 0 6px" } }, "选项自动同步 DSH 原生「设置 → 模型」渠道（API Key / 兼容网关请直接在原生模型页配置）以及本机免 API Key 的订阅制 ACP CLI；想接新 ACP CLI 时点右上角引导词发给 AI 自动扫出即可。"),
      h("div", { className: "wb-form-grid" }, roleModelSpecs(state).map(function (r) {
        var groups = Array.isArray(state.availableModelGroups) ? state.availableModelGroups : [];
        var savedEntry = (state.roleModels && state.roleModels[r.id]) || r.defaultModel || null;
        var curVal = encodeRoleModelValue(savedEntry, groups);
        var curLabel = roleModelDisplayLabel(savedEntry);
        var missingOrUnavail = curVal && (!hasEncodedModelOption(groups, curVal) || isModelUnavailable(state, r.id, curVal));
        return h("label", { key: r.id, className: "wb-field" }, r.label,
          h("select", {
            className: "wb-input", value: curVal, "data-role-model": r.id,
            onChange: function (e) { selectRoleModel(r.id, e.target.value); },
          },
          h("option", { key: "__default__", value: "" }, r.isChild ? "默认（沿用父角色或当前主控模型）" : "默认（沿用当前主控会话模型）"),
          missingOrUnavail && !hasEncodedModelOption(groups, curVal)
            ? h("option", { key: "__stale__", value: curVal }, "[失效] " + curLabel + "（未检出/已失效）")
            : null,
          groups.map(function (g) {
            var models = Array.isArray(g && g.models) ? g.models : [];
            if (!models.length) return null;
            return h("optgroup", { key: g.provider, label: g.providerName || g.provider },
              models.map(function (m) {
                var optVal = g.provider + "::" + m.id;
                var label = (m.name || m.id) + (m.name && m.id && m.name !== m.id ? " (" + m.id + ")" : "") + (m.badge ? " · " + m.badge : "");
                if (isModelUnavailable(state, r.id, optVal)) label = "[失效] " + label + "（未检出/已失效）";
                return h("option", { key: optVal, value: optVal }, label);
              }));
          })));
      })),
      h("div", null, h("button", { type: "button", className: "wb-btn", "data-tone": "link", "data-save-config": "true", disabled: state.busyId === "__models__", onClick: saveRoleModels }, "保存配置"))),
    roleWorkshopCard(state),
    typeof offpeakSettingsCard === "function" ? offpeakSettingsCard(state) : null,
    clientBridgeBody(state, true),
    remoteCommanderBody(state, true),
    h("div", null,
      !expandedByDefault
        ? h("button", {
          type: "button", className: "wb-btn", onClick: function () { store.set({ showPartsList: !state.showPartsList }); },
        }, (showList ? "▾ 收起" : "▸ 展开") + "按需零件开关（含用户单文件零件）")
        : h("h4", { className: "wb-card-title" }, "按需开关零件（关闭后同步从 DSH 工具表注销，0 残留）"),
      showList
        ? (state.partsLoaded
          ? (parts.length
            ? h("div", { style: { display: "grid", gap: 6, marginTop: 6 } }, parts.map(function (p) { return partRow(state, p); }))
            : h("p", { className: "wb-muted" }, "暂未读取到零件列表，请点「刷新状态」。"))
          : h("p", { className: "wb-muted" }, "正在加载已装入零件列表…"))
        : null));
}
