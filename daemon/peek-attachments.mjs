// Keep direct chat aligned with the desktop's whole-text delivery contract.
export function composeDirectDraft(body) {
  const text = typeof body.message === "string" ? body.message.trim() : String(body.text || "").trim();
  if (!text) throw new Error("请输入想说的内容");
  const parts = [text];
  for (const file of Array.isArray(body.attachments) ? body.attachments : []) {
    if (!file?.name || typeof file.content !== "string" || !file.content.trim()) {
      throw new Error("存在未读取的附件，未发送。请重新添加文本文件。");
    }
    parts.push("[文件：" + String(file.name) + "]\n" + file.content);
  }
  const content = parts.join("\n\n");
  if (content.length > 100000) throw new Error("正文和附件合计超过十万字符，未发送。");
  return content;
}

// Injected into the local quick window, without a Node bridge for arbitrary file reads.
// Native drops from the edge tab carry only the contents read from the user's File objects.
export function installPeekComposer({ input, sendBtn, attBar, dropMask, showWorkflowCard, addMsg, reqJson, postJson, openMain }) {
  const attached = [];
  const history = [];
  const maxChars = 100000;
  let busy = false, dragDepth = 0;
  const $ = id => document.getElementById(id);
  const box = $("materialChoice"), target = $("materialTarget"), help = $("materialHelp");
  const summary = $("attachmentSummary"), hints = $("quickHints");
  const reload = $("reloadTargets"), picker = $("filePicker"), pick = $("pickFiles");
  const endpoint = "/api/exoskeleton/desktop/material";
  const formats = { png: "image/png", jpeg: "image/jpeg", jpg: "image/jpeg", webp: "image/webp", pdf: "application/pdf" };
  const MiB = 1024 * 1024;
  let choices = [], loading = false, requestId = "", epoch = 0, loaded = false;
  let targetError = "", uncertainDirect = false, chosenId = "";
  const mixed = () => attached.some(f => f.mimeType) || (!!chosenId && attached.length > 0);
  const empty = $("emptyHint"), emptyText = empty?.textContent || "";
  const selected = () => choices.find(t => t.id === target.value);
  const changed = () => { requestId = ""; uncertainDirect = false; };
  async function getTargets() {
    if (busy || !mixed()) return;
    const prior = target.value;
    const rev = ++epoch;
    loading = loaded = true;
    choices = [];
    targetError = "";
    target.replaceChildren(new Option("正在读取会话…", ""));
    render();
    try {
      const r = await postJson(endpoint, {action:"targets"});
      if (rev !== epoch) return;
      if (!r.ok || r.data?.ok !== true || !Array.isArray(r.data.choices)) throw Error("未能读取会话。");
      choices = r.data.choices.filter(c => c?.id && c.label);
      target.replaceChildren(new Option("选择收件会话或直连模型", ""), ...choices.map(c =>
        new Option(c.label + (c.project && !c.direct ? " · " + c.project : ""), c.id)));
      if (choices.some(c => c.id === prior)) target.value = prior;
      else if (prior) targetError = "所选会话已变化，请核实后重选。";
      if (!choices.length) targetError = "暂无可接收附件的会话。请打开原会话后刷新。";
    } catch {
      if (rev !== epoch) return;
      target.replaceChildren(new Option("暂时无法读取会话", ""));
      targetError = "草稿仍在，请稍后刷新。";
    } finally {
      if (rev === epoch) { loading = false; render(); }
    }
  }

  async function validateBinary(item, dataB64) {
    if (typeof dataB64 !== "string" || !dataB64 || dataB64.length > Math.ceil(8 * MiB / 3) * 4)
      throw Error("文件为空或超过 8 MiB");
    const bytes = atob(dataB64);
    if (!bytes.length || bytes.length > 8 * MiB || btoa(bytes) !== dataB64) throw Error("文件数据不完整");
    const valid = {
      "image/png": () => bytes.startsWith("\x89PNG\r\n\x1a\n") && bytes.endsWith("\x00\x00\x00\x00IEND\xaeB\x60\x82"),
      "image/jpeg": () => bytes.startsWith("\xff\xd8\xff") && bytes.endsWith("\xff\xd9"),
      "image/webp": () => bytes.startsWith("RIFF") && bytes.slice(8, 12) === "WEBP" &&
        [4,5,6,7].reduce((n, i) => n + bytes.charCodeAt(i) * (256 ** (i-4)), 8) === bytes.length,
      "application/pdf": () => /^%PDF-\d\.\d/.test(bytes) && /%%EOF\s*$/.test(bytes.slice(-2048)),
    }[item.mimeType];
    if (!valid?.()) throw Error("文件类型不符或不完整，未附上");
    if (item.mimeType.startsWith("image/") && typeof createImageBitmap === "function") {
      const data = Uint8Array.from(bytes, ch => ch.charCodeAt(0));
      try {
        const bitmap = await createImageBitmap(new Blob([data], {type:item.mimeType}),
          {resizeWidth:2, resizeHeight:2, resizeQuality:"low"});
        bitmap.close();
      } catch { throw Error("图片无法解码，未附上"); }
    }
    item.bytes = bytes.length;
    item.dataB64 = dataB64;
    item.status = "已读取 · " + Math.ceil(bytes.length / 1024) + " KiB";
    item.ready = true;
  }

  function render() {
    attBar.replaceChildren();
    attBar.style.display = attached.length ? "grid" : "none";
    hints.hidden = !!attached.length;
    summary.hidden = !attached.length;
    const issue = attached.find(f => !f.ready && f.status !== "正在读取");
    const count = attached.filter(f => f.ready).length;
    summary.textContent = issue ? issue.name + " · " + issue.status + "，请移除后继续。" :
      (count === attached.length ? count + " 件附件已读取" : "已读 " + count + " / " + attached.length + " 件") +
      (attached.length > 6 ? " · 滚动查看其余文件" : "");
    summary.classList.toggle("invalid", !!issue);
    if (!attached.length) chosenId = "";
    for (const item of attached) {
      const chip = document.createElement("span");
      chip.className = "att-chip";
      const name = document.createElement("span");
      name.textContent = item.name;
      name.title = item.name;
      const status = document.createElement("small");
      status.textContent = item.status;
      status.title = item.status;
      if (!item.ready) status.style.color = "var(--red)";
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.title = "移除 " + item.name;
      remove.disabled = busy;
      remove.onclick = () => {
        const index = attached.indexOf(item);
        if (index >= 0 && !busy) { attached.splice(index, 1); changed(); }
        render();
      };
      chip.append(name, status, remove);
      attBar.appendChild(chip);
    }
    const required = mixed();
    box.hidden = !required;
    if (!required && loaded) {
      ++epoch;
      choices = [];
      target.replaceChildren();
      loaded = loading = false;
      targetError = "";
    }
    const total = attached.reduce((n,f) => n + (f.bytes || 0), 0);
    const choice = required && selected();
    if (empty && empty.style.display !== "none") {
      empty.classList.toggle("with-files", !!attached.length);
      empty.textContent = !attached.length ? emptyText : issue ? "有附件尚未读入" :
        choice ? (choice.direct ? "直连模型" : "原会话" + (choice.project ? " · " + choice.project : "")) +
          "\n" + (choice.direct ? choice.label.replace(/^直连模型\s*·\s*/, "") : choice.label) :
        required ? (loading ? "正在读取可用目标…" : "请在下方选择收件目标") :
        "文本附件\n将随本次提问一起发送";
    }
    target.disabled = busy || loading || !choices.length;
    reload.disabled = busy || loading;
    pick.disabled = busy;
    help.textContent = total > 12 * MiB ? "图片与 PDF 合计超过 12 MiB，请移除部分附件。" :
      targetError || (loading ? "正在确认可用目标…" : !choice ? "图片与 PDF 必须指定去向，最多 8 件，单件 8 MiB，合计 12 MiB。" :
      choice.direct ? "原文件将发给该模型服务商。不会附上其他会话的历史。" :
      "将文件副本和你的提问交给所选原会话。已提交、已读和处理完成分开显示。");
    sendBtn.disabled = busy || attached.some((x) => !x.ready) || total > 12 * MiB || (required && !choice);
    sendBtn.title = !busy && attached.some(x=>!x.ready) ? "请等待读取完成，或移除未读文件" :
      sendBtn.disabled && !busy ? help.textContent : "发送";
    if (required && !loaded) void getTargets();
  }

  async function receive(file) {
    const item = { name: file.name || "拖入文字", status: "正在读取", ready: false };
    attached.push(item);
    render();
    try {
      const isText = /\.(json|txt|md|csv|js|ts|py|yml|yaml|html|css)$/i.test(item.name) || /^text\//.test(file.type || "");
      if (file.error) throw new Error(file.error);
      const ext = /\.([^.]+)$/.exec(item.name)?.[1].toLowerCase();
      if (Object.hasOwn(formats, ext)) {
        const reported = (file.type || "").toLowerCase().replace(/^image\/jpg$/, "image/jpeg");
        if ((reported && reported !== "application/octet-stream" && reported !== formats[ext]) ||
            (file.mimeType && file.mimeType !== formats[ext])) throw Error("文件类型与扩展名不一致");
        if (file.size > 8 * MiB) throw Error("单件上限 8 MiB，未附上");
        const data = typeof file.dataB64 === "string" ? file.dataB64 : await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
          reader.onerror = reader.onabort = () => reject(Error("读取失败，请重新添加"));
          reader.readAsDataURL(file);
        });
        if (!attached.includes(item)) return;
        const binary = {mimeType:formats[ext]};
        await validateBinary(binary, data);
        if (attached.includes(item)) Object.assign(item, binary);
        return;
      }
      if (!isText || file.dataB64 != null || file.mimeType) throw new Error("暂不支持，未附上");
      if (file.size > 400000) throw new Error("超过大小限制，未附上");
      const text = typeof file.content === "string"
        ? file.content
        : new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (!attached.includes(item)) return;
      if (!text.trim() || text.includes("\0")) throw new Error("没有可读文字");
      if (text.length > maxChars) throw new Error("超过十万字符，未附上");
      if (/\.json$/i.test(item.name) || !file.name) {
        let definition;
        try { definition = JSON.parse(text); } catch {}
        if (definition && Array.isArray(definition.steps) && definition.steps.length) {
          attached.splice(attached.indexOf(item), 1);
          showWorkflowCard(item.name, definition);
          return;
        }
      }
      item.content = text;
      item.status = "已读全文 · " + text.length + " 字符";
      item.ready = true;
    } catch (error) {
      item.status = error instanceof TypeError ? "读取失败，请用 UTF-8 文本" : error.message;
    } finally {
      render();
    }
  }

  function takeDrop(files, text) {
    if (busy) { addMsg("assistant", "正在发送，请稍后再拖入。"); return; }
    const count = files?.length || (text?.trim() ? 1 : 0);
    if (!count) return;
    changed();
    if (attached.length + count > 8) {
      if (!attached.some(f=>f.tooMany)) attached.push({name:count + " 个文件",tooMany:true,ready:false,status:"最多 8 件，本批未附上"});
      render();
      return;
    }
    if (files?.length) {
      for (const f of files) void receive(f);
    } else if (text?.trim()) void receive({ name: "", type: "text/plain", content: text });
  }

  async function send() {
    if (busy || sendBtn.disabled || attached.some((a) => !a.ready)) return;
    const text = input.value.trim() || (attached.length ? "请帮我看看附带的内容" : "");
    if (!text) return;
    const files = attached.map(f => f.mimeType ? {name:f.name,mimeType:f.mimeType,dataB64:f.dataB64} :
      {name:f.name, content:f.content});
    const packed = [text, ...files.filter(a=>!a.mimeType).map((a) => "[文件：" + a.name + "]\n" + a.content)].join("\n\n");
    if (packed.length > maxChars) { addMsg("assistant", "正文和附件合计超过十万字符，尚未发送。请拆分或移除部分附件。"); return; }
    const to = mixed() ? selected() : null;
    if (mixed() && !to) return;
    if (to?.direct && uncertainDirect) {
      let proceed = false;
      void window.__EXO_DESKTOP__?.setPeekBlurLocked?.(true);
      try {
        proceed = Boolean(window.confirm("上次未取得完整回执。重新向同一模型提交，可能再次消耗额度。继续吗？"));
      } finally {
        void window.__EXO_DESKTOP__?.setPeekBlurLocked?.(false);
      }
      if (!proceed) return;
    }
    busy = true;
    input.readOnly = true;
    render();
    try {
      let response, online = false;
      if (to) {
        if (to.direct) {
          uncertainDirect = true;
          response = await postJson("/api/exoskeleton/desktop/direct-chat", {
            message:text, history:[], attachments:files, directTarget:to.id
          });
        } else {
          requestId ||= "peek-" + crypto.randomUUID();
          response = await postJson(endpoint, {action:"send",target:to.id,requestId,text,attachments:files});
        }
        const d = response?.data;
        const n = files.filter(f => f.mimeType).length;
        const bytes = attached.reduce((sum, f) => sum + (f.bytes || 0), 0);
        const complete = d?.target === to.id && (to.direct ?
          (d.attachmentsAccepted?.total === files.length && d.attachmentsAccepted.binaryCount === n &&
            d.attachmentsAccepted.textCount === files.length - n && d.attachmentsAccepted.binaryBytes === bytes &&
            typeof d.reply === "string" && !!d.reply.trim()) :
          (d.attachmentsAccepted === true && d.acceptedAttachmentCount === files.length &&
            typeof d.deliveryId === "string" && !!d.deliveryId.trim()));
        if (!response?.ok || d?.ok !== true || !complete) {
          const reason = response?.status === 0 ? "连接中断，未取到回执。" :
            (d?.error || "回执与本次提交不一致。");
          const next = to.direct ? "再次提交前请核对调用结果，以免重复计费。" :
            "请先核对原会话。原稿不变时，重试沿用本次投递编号。";
          addMsg("assistant", "未确认送达 " + to.label + "，草稿已保留。\n" + reason + "\n" + next);
          return;
        }
      } else {
        const hosts = await reqJson("/api/exoskeleton/mobile/hosts");
        if (!hosts.ok || hosts.data?.ok === false || !Array.isArray(hosts.data?.hosts)) {
          addMsg("assistant", "暂时无法确认桌面 AI 的连接状态，未发送。草稿已保留。");
          return;
        }
        online = hosts.data.hosts.some((h) => h && h.callable);
        if (online) {
          response = await postJson("/api/exoskeleton/mobile/chat", { text: packed, targetHostId: "auto" });
        } else {
          const direct = await reqJson("/api/exoskeleton/desktop/direct-brain");
          if (!direct.ok || !direct.data?.configured) {
            const go = document.createElement("button");
            go.type = "button"; go.className = "btn-pri"; go.textContent = "打开完整窗口去连接"; go.onclick = openMain;
            addMsg("assistant", "尚未确认可用连接。草稿和附件已保留。", go);
            return;
          }
          response = await postJson("/api/exoskeleton/desktop/direct-chat", { message: text, history: history.slice(-8), attachments: files });
        }
      }
      if (!response.ok || response.data?.ok !== true) {
        addMsg("assistant", "未确认送达，已保留草稿。请先核对接收端，避免重复发送。" + (response.data?.error ? "\n" + response.data.error : ""));
        return;
      }
      input.value = "";
      attached.length = 0;
      changed();
      addMsg("user", (to ? "发给 " + to.label + "\n" : "") + text + (files.length ? "（附 " + files.map((a) => a.name).join("、") + "）" : ""));
      const data = response.data;
      const queued = data.queued || /^queued/.test(data.deliveryStatus || "");
      const reply = data.reply || (data.readConfirmed ? "对方已签收，暂未回复。" :
        queued ? "已排队，尚未确认对方已读或完成。" : "已提交，等待对方回复。");
      if (!to && !online && !queued) history.push({ role: "user", content: text }, { role: "assistant", content: reply });
      addMsg("assistant", reply + (to ? "\n本次提交 " + files.length + " 件附件" : "") +
        (to && !to.direct ? "\n投递号 " + data.deliveryId : "") + (data.savedMemory ? "\n已保存这条习惯。" : ""));
    } catch {
      addMsg("assistant", "暂时没有有效回执，已保留草稿。请核对接收端再试。");
    } finally {
      busy = false;
      input.readOnly = false;
      render();
      input.focus();
    }
  }

  let pickerBlurLocked = false;
  const unlockPickerBlur = () => {
    if (!pickerBlurLocked) return;
    pickerBlurLocked = false;
    void window.__EXO_DESKTOP__?.setPeekBlurLocked?.(false);
  };
  pick.onclick = () => {
    if (busy) return;
    pickerBlurLocked = true;
    void window.__EXO_DESKTOP__?.setPeekBlurLocked?.(true);
    picker.click();
  };
  picker.onchange = () => {
    unlockPickerBlur();
    takeDrop(Array.from(picker.files || []));
    picker.value = "";
  };
  picker.addEventListener?.("cancel", unlockPickerBlur);
  window.addEventListener?.("focus", unlockPickerBlur);
  target.onchange = () => {
    targetError = "";
    if (target.value && target.value !== chosenId) { chosenId = target.value; changed(); }
    render();
  };
  reload.onclick = () => void getTargets();
  input.addEventListener("input", changed);
  render();
  document.getElementById("hintHabitBtn").onclick = () => {
    const prefix = "帮我记住一条习惯：";
    if (!busy && !input.value.startsWith(prefix)) { input.value = prefix + input.value; changed(); }
    input.focus();
    input.setSelectionRange?.(input.value.length, input.value.length);
  };
  sendBtn.addEventListener("click", send);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); void send(); }
  });
  window.addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; dropMask.classList.add("on"); });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; dropMask.classList.remove("on"); } });
  window.addEventListener("drop", (e) => {
    e.preventDefault(); dragDepth = 0; dropMask.classList.remove("on");
    if (e.dataTransfer) takeDrop(e.dataTransfer.files, e.dataTransfer.getData("text/plain"));
  });
  window.__EXO_DESKTOP__?.onPeekDrop?.((d) => { if (d?.kind === "drop") takeDrop(d.files, d.text); });
}
