// Local Codex delivery helper. Passes bounded message body safely via shell:false argv.
import { deliverCodex } from "./codex-local-client.mjs";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, relative, resolve } from "node:path";

const digest = value => createHash("sha256").update(value).digest("hex");
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const letter = /^SD-[a-z0-9]{6,16}-[a-z0-9]{1,12}$/;
const windows = process.platform === "win32";
const canonical = path => windows ? resolve(path).toLowerCase() : resolve(path);
const MAX_INLINE_BODY = 4000;

// Compatibility no-op: no longer reads or writes ~/.exoskeleton/cache/codex-return/*.request.
export function replyPermit(_home, d, _consume = false) {
  return Boolean(d && typeof d === "object");
}

function wakeFooter(id, truncated) {
  return truncated
    ? `\n\n请按 deliveryId=${id} 用 exo_inbox 或 project-team inbox 查完整原文并签收；属于当前项目分工的事项请直接接力推进，完成后用 reply 直接插入唤醒原会话（不排队）。`
    : `\n\n请按 deliveryId=${id} 核对并签收；属于当前项目已定分工且在项目目录安全范围内的协作任务请直接接力执行（涉及对外发布、付费或高危系统改动再请示机主），完成后用 reply 直接插入唤醒原会话（不排队）。`;
}

// Only unwrap a complete generated envelope. A quoted header in prose, a
// mismatched receipt or instructions inside the body must survive verbatim.
export function readCodexWakeMessage(raw) {
  if (!raw.startsWith("外骨骼项目 ")) return;
  const text = raw.replace(/\r\n/g, "\n").trimEnd();
  const end = text.indexOf("\n");
  if (end < 0) return;
  const header = text.slice(0, end);
  const delivery = /^外骨骼项目 [0-9a-f]{16}（.+）收到来自 (.{1,80}) 的协作消息 (SD-\S+)。$/u.exec(header);
  const reply = !delivery && /^外骨骼项目 [0-9a-f]{16}（.+）原收件端已有回信 (SD-\S+)（对应原投递 (SD-\S+)，来自 (.{1,80})）。$/u.exec(header);
  if (!delivery && !reply) return;
  const id = delivery ? delivery[2] : reply[1];
  if (!letter.test(id) || (reply && !letter.test(reply[2]))) return;
  const footer = [wakeFooter(id, false), wakeFooter(id, true)].find(s => text.endsWith(s));
  if (!footer) return;
  const body = text.slice(end, -footer.length);
  const marker = "\n\n消息正文：\n";
  if (body && !body.startsWith(marker)) return;
  const fromHost = delivery ? delivery[1] : reply[3];
  return { text: body.slice(marker.length) || "（协作消息未附正文）",
    relayMeta: { isInternalRelay: true, fromHost, deliveryId: id, ...(reply ? { replyTo: reply[2] } : {}) } };
}

function buildCodexWakeMessage(d, isReply) {
  const project = digest(canonical(d.workspaceDir)).slice(0, 16);
  const from = typeof d.fromHost === "string" && d.fromHost.trim() ? d.fromHost.trim() : "协作同伴";
  const header = isReply
    ? `外骨骼项目 ${project}（${d.workspaceDir}）原收件端已有回信 ${d.deliveryId}（对应原投递 ${d.replyTo}，来自 ${from}）。`
    : `外骨骼项目 ${project}（${d.workspaceDir}）收到来自 ${from} 的协作消息 ${d.deliveryId}。`;
  const rawBody = typeof d.message === "string" && !d.message.includes("\0") ? d.message.trim() : "";
  const truncated = rawBody.length > MAX_INLINE_BODY;
  const inlineBody = truncated ? rawBody.slice(0, MAX_INLINE_BODY) : rawBody;
  const bodyPart = inlineBody
    ? `\n\n消息正文：\n${inlineBody}` + (truncated
      ? `\n…（正文共 ${rawBody.length} 字，已截断至前 ${MAX_INLINE_BODY} 字）`
      : "")
    : "";
  return header + bodyPart + wakeFooter(d.deliveryId, truncated);
}

export function installedCodex(env = process.env) {
  if (!windows || !isAbsolute(env.LOCALAPPDATA || "")) return null;
  const root = join(env.LOCALAPPDATA, "OpenAI", "Codex", "bin");
  const choices = (env.PATH || "").split(delimiter).map(p => p.trim().replace(/^"(.*)"$/, "$1"))
    .filter(p => isAbsolute(p) && /^[\w.-]+$/.test(relative(root, p)) && !relative(root, p).startsWith("."))
    .map(p => join(p, "codex.exe"));
  try {
    const scanned = readdirSync(root, { withFileTypes: true })
      .filter(e => e.isDirectory() && /^[\w.-]+$/.test(e.name) && !e.name.startsWith("."))
      .map(e => {
        const f = join(root, e.name, "codex.exe");
        try {
          const st = lstatSync(f);
          return st.isFile() ? { f, mtimeMs: st.mtimeMs } : null;
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const item of scanned) {
      if (!choices.includes(item.f)) choices.push(item.f);
    }
  } catch {}
  choices.push(join(homedir(), ".codex", "plugins", ".plugin-appserver", "codex.exe"));
  for (const f of choices) {
    try { if (lstatSync(f).isFile() && !relative(realpathSync(f), f)) return f; } catch {}
  }
  return null;
}

export function isLegacyQueueEnabled(d, options = {}, env = process.env) {
  return Boolean(
    options?.allowLegacyQueue === true
    || options?.allowQueueFallback === true
    || d?.allowLegacyQueue === true
    || d?.allowQueueFallback === true
    || d?.deliveryPolicy === "legacy_queue"
    || env?.EXO_CODEX_LEGACY_QUEUE === "1",
  );
}

export function describeCodexReturn(file) {
  return { hostId: "codex", available: !!file, transport: "codex direct_only", receiptRequired: true,
    newMessage: "direct", replyDefault: "existing", replyChoices: ["existing"],
    detail: file ? "桌面项目发信与跨会话回信默认遵守 direct_only 单一投递账本，不再旁路写入原生排队栏。是否读到请查原会话签收。" :
      "未发现可用的本机 Codex 客户端，回信仅留在外骨骼。" };
}

export function insertProjectCodex(file, d, deliver = deliverCodex, options = {}) {
  if (!file || !isAbsolute(file)) return Promise.resolve({ state: "unavailable", reason: "codex_missing" });
  if (!letter.test(d.deliveryId) || !uuid.test(d.targetSessionId) ||
      !isAbsolute(d.workspaceDir || "") || d.targetHostId !== "codex" || !d.fromHost || !d.fromSessionId ||
      (d.replyTo ? !letter.test(d.replyTo) : !d.projectDispatch))
    return Promise.resolve({ state: "rejected", reason: "invalid_target" });
  const text = buildCodexWakeMessage(d, Boolean(d.replyTo));
  const mode = isLegacyQueueEnabled(d, options) ? "insert" : "direct";
  return deliver(file, {
    sessionId: d.targetSessionId,
    text,
    mode,
    ...(typeof d.clientUserMessageId === "string" && d.clientUserMessageId.trim()
      ? { clientUserMessageId: d.clientUserMessageId.trim() }
      : {}),
  });
}

export function queueCodex(file, d, spawnChild = spawn, timeoutMs = 8500, options = {}) {
  if (!file || !isAbsolute(file)) return Promise.resolve({ state: "unavailable", reason: "codex_missing" });
  if (!letter.test(d.deliveryId) || !uuid.test(d.targetSessionId) || !isAbsolute(d.workspaceDir || "") ||
      d.targetHostId !== "codex" || !d.fromHost || (d.replyTo && !letter.test(d.replyTo))) {
    return Promise.resolve({ state: "rejected", reason: "invalid_return" });
  }
  // Enforce `direct_only` single-delivery ledger by default: never bypass directly into native `codex queue`
  // unless an explicit legacy/fallback switch is enabled.
  if (!isLegacyQueueEnabled(d, options)) {
    return Promise.resolve({ state: "waiting_host", reason: "direct_only_queue_blocked" });
  }
  const message = buildCodexWakeMessage(d, Boolean(d.replyTo));
  return new Promise(resolveResult => {
    let child, timer, warning = false, started = false, done = false;
    // Check each stream as it arrives. An early warning must survive long
    // diagnostic output, split writes and a successful process exit.
    const observe = stream => {
      let tail = "";
      stream?.setEncoding?.("utf8");
      stream?.on("data", chunk => {
        if (warning) return;
        const text = tail + chunk;
        warning = /(?:warn|failed|cannot|could not|unable|not running|error:|unsuccessful|not resum|resume[^\r\n]{0,40}(?:denied|unavailable|skipped)|警告|失败|无法|未恢复)/i.test(text);
        tail = text.slice(-128);
      });
    };
    const finish = (state, reason) => {
      if (done) return;
      done = true; clearTimeout(timer);
      resolveResult({ state, reason });
    };
    try {
      child = spawnChild(file, ["queue", "--thread", d.targetSessionId, "--message", message],
        { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      child.once("spawn", () => { started = true; });
      observe(child.stdout);
      observe(child.stderr);
      child.once("error", () => started ? finish("unknown", "queue_interrupted") : finish("unavailable", "cannot_start"));
      child.once("close", (code, signal) => {
        if (signal || code === null) return finish("unknown", "queue_interrupted");
        if (code !== 0) return finish("unknown", "queue_nonzero");
        if (warning) return finish("queued_warning", "queue_unconfirmed");
        finish("queued", "queue_exit_0");
      });
      timer = setTimeout(() => {
        finish("unknown", "queue_timeout");
        try { child.kill(); } catch {}
      }, timeoutMs);
    } catch { finish("unavailable", "cannot_start"); }
  });
}
