/**
 * Desktop AI auto-discovery, backup-first connect/disconnect, and optional
 * direct-brain configuration & chat (`daemon/ai-discovery-routes.mjs`).
 * Pure Node ESM, zero external dependencies, <= 340 LOC.
 */
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { atomicWriteText, buildLocalEndpointInfo, copyDirFiltered, detectAntigravityInstallation, detectDshInstallation, installDshPlugin, readJsonObjSafe, resolveAntigravityTargetDir, uninstallDshPlugin } from "./dsh-installer.mjs";

const DEFAULT_PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAX_BODY_BYTES = 1024 * 1024;
const SKIP_COPY_DIRS = new Set(["ui-src", "node_modules", ".shots"]);
const ALLOWED_CONNECT_IDS = new Set(["antigravity", "dsh", "cursor", "claude-desktop", "claude-code", "gemini-cli"]);
const LOOPBACK_CB_RE = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i;
const isShellDispatchable = (shell) => Boolean(shell && shell.connected !== false && (shell.callable === true || (typeof shell.callbackUrl === "string" && LOOPBACK_CB_RE.test(shell.callbackUrl.trim()))));
const PROVIDER_PRESETS = {
  anthropic: { name: "Claude (Anthropic)", baseUrl: "https://api.anthropic.com/v1", model: "claude-3-5-sonnet-latest" },
  gemini: { name: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-2.5-flash" },
  deepseek: { name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  moonshot: { name: "Moonshot (Kimi)", baseUrl: "https://api.moonshot.cn/v1", model: "moonshot-v1-8k" },
  zhipu: { name: "智谱清言", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4-flash" },
  qwen: { name: "通义千问", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
  openai: { name: "OpenAI 兼容", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
};
const HABIT_TRIGGER_RE = /(?:记住我的|帮我记住|请记住|记住习惯|以后都|长期习惯|平时习惯|不要再问我)/;
const DIRECT_SYSTEM_PROMPT = "你是桌面外骨骼的贴身助手，用自然简洁的大白话交流，不要用技术黑话。首次交流先简短问候，帮用户立刻办成眼前小事。若用户明确交代了长期习惯、写作风格或做事偏好，请正常回复并在末尾附一行：<remember title=\"简短标题\">要记住的正面内容</remember>；其余时候不要输出该标签。";

const cleanStr = (v, max = 300) => { const s = typeof v === "string" ? v.trim() : ""; return s.length > max ? s.slice(0, max) : s; };
const makeTsTag = () => new Date().toISOString().replace(/[:.]/g, "-");
const sendJsonDefault = (res, status, body) => {
  if (!res || res.writableEnded) return;
  res.statusCode = status;
  res.setHeader?.("content-type", "application/json; charset=utf-8");
  res.setHeader?.("cache-control", "no-store");
  res.end?.(JSON.stringify(body));
};
async function readJsonDefault(req) {
  const raw = req?.body;
  if (raw !== undefined) {
    const p = typeof raw === "string" ? (raw.trim() ? JSON.parse(raw) : {}) : raw;
    if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error("请求内容格式不对");
    return p;
  }
  let text = "", bytes = 0;
  for await (const chunk of req) {
    const s = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    if ((bytes += Buffer.byteLength(s, "utf8")) > MAX_BODY_BYTES) throw new Error("请求内容过大");
    text += s;
  }
  const p = text.trim() ? JSON.parse(text) : {};
  if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error("请求内容格式不对");
  return p;
}
function hasExoMcpEntry(filePath) {
  const servers = readJsonObjSafe(filePath)?.mcpServers;
  return Boolean(servers && typeof servers === "object" && !Array.isArray(servers) && Object.keys(servers).some((k) => k.toLowerCase().includes("exoskeleton")));
}
export function maskApiKey(rawKey) {
  const k = typeof rawKey === "string" ? rawKey.trim() : "";
  return !k ? "" : (k.length <= 8 ? "****" : `${k.slice(0, 4)}****${k.slice(-4)}`);
}

export function detectDirectProvider({ apiKey = "", provider = "", baseUrl = "", model = "" } = {}) {
  const k = cleanStr(apiKey, 400), rawProv = cleanStr(provider, 40).toLowerCase();
  const rawBase = cleanStr(baseUrl, 400).replace(/\/+$/, ""), rawModel = cleanStr(model, 120);
  let id = PROVIDER_PRESETS[rawProv] ? rawProv : "";
  if (!id && rawBase) {
    const low = rawBase.toLowerCase();
    id = low.includes("anthropic") ? "anthropic" : low.includes("generativelanguage.googleapis") ? "gemini"
      : low.includes("deepseek") ? "deepseek" : low.includes("moonshot") ? "moonshot"
      : low.includes("bigmodel.cn") ? "zhipu" : (low.includes("dashscope") || low.includes("aliyuncs")) ? "qwen" : "openai";
  }
  if (!id) {
    id = k.startsWith("sk-ant-") ? "anthropic" : k.startsWith("AIza") ? "gemini"
      : /^[0-9a-f]{24,}\.[A-Za-z0-9_-]{8,}$/i.test(k) ? "zhipu" : /^sk-[0-9a-f]{32}$/.test(k) ? "deepseek" : "openai";
  }
  const preset = PROVIDER_PRESETS[id] || PROVIDER_PRESETS.openai;
  const resolvedBase = rawBase || preset.baseUrl;
  let parsedUrl;
  try { parsedUrl = new URL(resolvedBase); } catch { throw new Error("接口地址格式不对，请填写正确的 http 或 https 网址"); }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") throw new Error("接口地址只支持 http 或 https 协议");
  return { provider: id, providerName: preset.name, baseUrl: resolvedBase, model: rawModel || preset.model };
}

async function callDirectModel(cfg, messages, fetchImpl) {
  if (typeof fetchImpl !== "function") throw new Error("当前环境无法发起网络请求");
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 30_000);
  timer.unref?.();
  const postJson = async (url, headers, body) => {
    const res = await fetchImpl(url, { method: "POST", signal: ctrl.signal, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    if (!res?.ok) throw new Error(`模型接口返回状态 ${res?.status || 0}`);
    return res.json();
  };
  try {
    const base = cfg.baseUrl.replace(/\/+$/, "");
    const nonSys = messages.filter((m) => m.role !== "system");
    if (cfg.provider === "gemini") {
      const data = await postJson(`${base}/models/${encodeURIComponent(cfg.model)}:generateContent`, { "x-goog-api-key": cfg.apiKey }, {
        systemInstruction: { parts: [{ text: DIRECT_SYSTEM_PROMPT }] },
        contents: nonSys.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      });
      const parts = data?.candidates?.[0]?.content?.parts;
      return Array.isArray(parts) ? parts.map((p) => p?.text || "").join("").trim() : "";
    }
    if (cfg.provider === "anthropic") {
      const data = await postJson(`${base}/messages`, { "x-api-key": cfg.apiKey, "anthropic-version": "2023-06-01" }, {
        model: cfg.model, max_tokens: 1024, system: DIRECT_SYSTEM_PROMPT,
        messages: nonSys.map((m) => ({ role: m.role, content: m.content })),
      });
      return Array.isArray(data?.content) ? data.content.map((b) => b?.text || "").join("").trim() : "";
    }
    const url = /\/chat\/completions$/i.test(base) ? base : (/\/v\d+$/i.test(base) ? `${base}/chat/completions` : `${base}/v1/chat/completions`);
    const data = await postJson(url, { authorization: `Bearer ${cfg.apiKey}` }, { model: cfg.model, messages, temperature: 0.4 });
    return cleanStr(data?.choices?.[0]?.message?.content ?? data?.output_text ?? "", 8000);
  } finally { clearTimeout(timer); }
}

export function mountAiDiscoveryRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") throw new TypeError("mountAiDiscoveryRoutes requires WebServer.register()");
  const exoHome = resolve(String(opts.exoHome || join(homedir(), ".exoskeleton")));
  const pkgRoot = resolve(String(opts.pkgRoot || DEFAULT_PKG_ROOT));
  const runtimeFilePath = resolve(String(opts.runtimeFilePath || join(exoHome, "runtime.json")));
  const hasCustomHome = Boolean(opts.homeDir);
  const homeDir = resolve(String(opts.homeDir || homedir()));
  const env = opts.env && typeof opts.env === "object" ? opts.env : (hasCustomHome ? {} : process.env);
  const platform = String(opts.platform || process.platform);
  const appDataDir = opts.appDataDir
    ? resolve(String(opts.appDataDir))
    : (platform === "darwin" ? join(homeDir, "Library", "Application Support") : (platform === "win32" ? resolve((!hasCustomHome && env.APPDATA) || join(homeDir, "AppData", "Roaming")) : join(homeDir, ".config")));
  const localAppDataDir = opts.localAppDataDir
    ? resolve(String(opts.localAppDataDir))
    : (platform === "darwin" ? join(homeDir, "Library", "Application Support") : (platform === "win32" ? resolve((!hasCustomHome && env.LOCALAPPDATA) || join(homeDir, "AppData", "Local")) : join(homeDir, ".local", "share")));
  const execPath = String(opts.execPath || process.execPath);
  const getOrigin = typeof opts.getOrigin === "function" ? opts.getOrigin : () => (typeof webServer.getOrigin === "function" ? webServer.getOrigin() : "");
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const readJsonBody = typeof opts.readJsonBody === "function" ? opts.readJsonBody : readJsonDefault;
  const sendJson = typeof opts.sendJson === "function" ? opts.sendJson : sendJsonDefault;
  const getConnectedShells = typeof opts.getConnectedShells === "function" ? opts.getConnectedShells : () => [];
  const fetchImpl = typeof opts.fetchFn === "function" ? opts.fetchFn : globalThis.fetch;
  const cortex = opts.cortex || null, surface = opts.surface || null;

  const backupsIndexPath = join(exoHome, "desktop-ai-backups.json");
  const brainConfigPath = join(exoHome, "desktop-brain.json");
  const bridgeScriptPath = join(pkgRoot, "scripts", "mcp-bridge.mjs");
  const agySourceDir = join(pkgRoot, "shells", "antigravity");

  const readBackupsIndex = () => readJsonObjSafe(backupsIndexPath) || {};
  const saveBackupRecord = (id, rec) => {
    const all = readBackupsIndex();
    all[id] = { ...rec, updatedAt: new Date().toISOString() };
    atomicWriteText(backupsIndexPath, `${JSON.stringify(all, null, 2)}\n`);
  };

  function getLiveShellMap() {
    const map = new Map();
    for (const s of getConnectedShells() || []) {
      if (s && s.connected !== false && typeof s.hostId === "string" && s.hostId.trim()) map.set(s.hostId.trim().toLowerCase(), s);
    }
    return map;
  }

  function getTargets() {
    const backups = readBackupsIndex();
    const agyInfo = detectAntigravityInstallation({ homeDir, appDataDir, localAppDataDir, savedTargetDir: backups.antigravity?.configPath || "" });
    const dshInfo = detectDshInstallation({ homeDir, appDataDir, localAppDataDir, env, savedProfileDir: backups.dsh?.profileDir || "" });
    const cursorDir = join(homeDir, ".cursor"), claudeDir = join(appDataDir, "Claude");
    const claudeCodeJson = join(homeDir, ".claude.json"), claudeCodeDir = join(homeDir, ".claude");
    const geminiSettings = join(homeDir, ".gemini", "settings.json");
    return [
      { id: "antigravity", name: "Antigravity", tier: "primary", mode: "plugin", configPath: agyInfo.targetDir, canAutoConnect: agyInfo.canAutoConnect, exists: () => agyInfo.detected, installed: () => agyInfo.installed },
      { id: "dsh", name: "DeepSeek Harness (DSH)", tier: "primary", mode: "plugin", dshDir: dshInfo.dshDir, configPath: dshInfo.configPath, canAutoConnect: dshInfo.canAutoConnect, exists: () => dshInfo.detected, installed: () => dshInfo.installed },
      { id: "cursor", name: "Cursor", tier: "community", mode: "mcp", configPath: join(cursorDir, "mcp.json"), canAutoConnect: true, exists: () => existsSync(cursorDir), installed: () => hasExoMcpEntry(join(cursorDir, "mcp.json")) },
      { id: "claude-desktop", name: "Claude Desktop", tier: "community", mode: "mcp", configPath: join(claudeDir, "claude_desktop_config.json"), canAutoConnect: true, exists: () => existsSync(claudeDir), installed: () => hasExoMcpEntry(join(claudeDir, "claude_desktop_config.json")) },
      { id: "claude-code", name: "Claude Code", tier: "community", mode: "mcp", configPath: claudeCodeJson, canAutoConnect: true, exists: () => existsSync(claudeCodeJson) || existsSync(claudeCodeDir), installed: () => hasExoMcpEntry(claudeCodeJson) || hasExoMcpEntry(join(claudeCodeDir, "settings.json")) },
      { id: "gemini-cli", name: "Gemini CLI", tier: "community", mode: "mcp", configPath: geminiSettings, canAutoConnect: true, exists: () => existsSync(geminiSettings), installed: () => hasExoMcpEntry(geminiSettings) },
    ];
  }

  function discoverAis() {
    const liveMap = getLiveShellMap();
    const detected = getTargets().filter((t) => t.exists()).map((t) => {
      const installed = Boolean(t.installed()), liveShell = liveMap.get(t.id) || null, live = Boolean(liveShell);
      return {
        id: t.id, name: t.name, tier: t.tier, mode: t.mode, configPath: t.configPath,
        canAutoConnect: Boolean(t.canAutoConnect), installReady: Boolean(t.canAutoConnect),
        installed, live, dispatchable: isShellDispatchable(liveShell), connected: installed || live, needsRestart: installed && !live,
      };
    });
    const localEndpoint = buildLocalEndpointInfo({ origin: getOrigin(), runtimeFilePath, pkgRoot });
    return {
      ok: true, detected, localEndpoint,
      detectedCount: detected.length, installedCount: detected.filter((x) => x.installed).length,
      liveCount: detected.filter((x) => x.live).length, dispatchableCount: detected.filter((x) => x.dispatchable).length,
      connectedCount: detected.filter((x) => x.connected).length,
    };
  }

  function connectAi(id, extra = {}) {
    if (!ALLOWED_CONNECT_IDS.has(id)) throw new Error(`暂不支持自动连接：${id || "(空)"}`);
    const target = getTargets().find((t) => t.id === id);
    if (!target) throw new Error(`未找到目标软件：${id}`);
    const customDir = cleanStr(extra?.customDir, 600);
    const ts = makeTsTag(), live = getLiveShellMap().has(id);
    if (id === "dsh") {
      const res = installDshPlugin({ dshDir: target.dshDir || join(homeDir, ".dsh"), customDir, pkgRoot, platform, tsTag: ts, saveBackupRecord, atomicWriteText });
      return { ok: true, id: "dsh", name: "DeepSeek Harness (DSH)", installed: true, live, connected: true, needsRestart: !live, configPath: res.configPath, backupPath: res.backupPath, message: "外骨骼插件已经帮你装进 DSH 了（原有配置已自动备份）。现在重启一次 DSH 就能自动连上。" };
    }
    if (id === "antigravity") {
      if (!existsSync(agySourceDir) || !statSync(agySourceDir).isDirectory()) throw new Error("未找到随包附带的 Antigravity 插件目录");
      const targetDir = resolveAntigravityTargetDir(customDir, target.configPath);
      const existedBefore = existsSync(join(targetDir, "plugin.json"));
      const backupPath = join(dirname(targetDir), `exoskeleton-shell.exo-backup-${ts}.json`);
      atomicWriteText(backupPath, existedBefore ? readFileSync(join(targetDir, "plugin.json"), "utf8") : `${JSON.stringify({ existedBefore: false }, null, 2)}\n`);
      saveBackupRecord(id, { id, configPath: targetDir, backupPath, existedBefore });
      copyDirFiltered(agySourceDir, targetDir, SKIP_COPY_DIRS);
      return { ok: true, id, name: target.name, installed: true, live, connected: true, needsRestart: !live, configPath: targetDir, backupPath, message: `已将外骨骼插件装入 ${target.name}（原有配置已自动留存备份），重启或刷新插件后即可连上。` };
    }
    const cfgPath = target.configPath, existedBefore = existsSync(cfgPath);
    let existingObj = {}, rawOrig = "{}\n";
    if (existedBefore) {
      rawOrig = readFileSync(cfgPath, "utf8");
      try {
        const parsed = rawOrig.trim() ? JSON.parse(rawOrig) : {};
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("配置不是对象");
        existingObj = parsed;
      } catch { throw new Error(`${target.name} 原有配置文件格式异常，为避免损坏未作改动`); }
    }
    const backupPath = join(dirname(cfgPath), `${basename(cfgPath)}.exo-backup-${ts}.json`);
    atomicWriteText(backupPath, rawOrig);
    saveBackupRecord(id, { id, configPath: cfgPath, backupPath, existedBefore, hadMcpServers: Object.prototype.hasOwnProperty.call(existingObj, "mcpServers") });
    const prevServers = existingObj.mcpServers && typeof existingObj.mcpServers === "object" && !Array.isArray(existingObj.mcpServers) ? { ...existingObj.mcpServers } : {};
    prevServers.exoskeleton = { command: execPath, args: [bridgeScriptPath] };
    atomicWriteText(cfgPath, `${JSON.stringify({ ...existingObj, mcpServers: prevServers }, null, 2)}\n`);
    return { ok: true, id, name: target.name, installed: true, live, connected: true, needsRestart: !live, configPath: cfgPath, backupPath, message: `已连上 ${target.name}，原有配置已自动留存备份。` };
  }

  function disconnectAi(id) {
    if (!ALLOWED_CONNECT_IDS.has(id)) throw new Error(`不支持断开该项：${id || "(空)"}`);
    const target = getTargets().find((t) => t.id === id), rec = readBackupsIndex()[id] || null, live = getLiveShellMap().has(id);
    if (id === "dsh") {
      const res = uninstallDshPlugin({ dshDir: target.dshDir || join(homeDir, ".dsh"), rec, atomicWriteText });
      return { ok: true, id: "dsh", name: "DeepSeek Harness (DSH)", installed: false, live, connected: live, needsRestart: false, restoredFromBackup: res.restoredFromBackup, message: "已安全卸载 DSH 中的外骨骼插件，原有依赖与配置未受影响。" };
    }
    if (id === "antigravity") {
      const rmTarget = rec?.configPath && existsSync(rec.configPath) ? rec.configPath : target.configPath;
      if (existsSync(rmTarget)) rmSync(rmTarget, { recursive: true, force: true });
      return { ok: true, id, name: target.name, installed: false, live, connected: false, needsRestart: false, restoredFromBackup: Boolean(rec), message: `已安全断开 ${target.name}，未影响其他插件。` };
    }
    const cfgPath = target.configPath;
    if (!existsSync(cfgPath)) return { ok: true, id, name: target.name, installed: false, live, connected: false, needsRestart: false, restoredFromBackup: false, message: `已安全断开 ${target.name}。` };
    const curObj = readJsonObjSafe(cfgPath);
    if (!curObj) throw new Error(`${target.name} 配置文件格式异常，未自动改动`);
    const nextObj = { ...curObj };
    if (nextObj.mcpServers && typeof nextObj.mcpServers === "object" && !Array.isArray(nextObj.mcpServers)) {
      const nextServers = { ...nextObj.mcpServers };
      delete nextServers.exoskeleton;
      if (Object.keys(nextServers).length === 0 && rec?.hadMcpServers === false) delete nextObj.mcpServers;
      else nextObj.mcpServers = nextServers;
    }
    let restoredFromBackup = false;
    if (rec?.existedBefore === false && Object.keys(nextObj).length === 0) {
      rmSync(cfgPath, { force: true });
      restoredFromBackup = true;
    } else if (rec?.backupPath && existsSync(rec.backupPath)) {
      const origRaw = readFileSync(rec.backupPath, "utf8"), origObj = readJsonObjSafe(rec.backupPath);
      if (origObj && JSON.stringify(nextObj) === JSON.stringify(origObj)) { atomicWriteText(cfgPath, origRaw); restoredFromBackup = true; }
      else atomicWriteText(cfgPath, `${JSON.stringify(nextObj, null, 2)}\n`);
    } else atomicWriteText(cfgPath, `${JSON.stringify(nextObj, null, 2)}\n`);
    return { ok: true, id, name: target.name, installed: false, live, connected: false, needsRestart: false, restoredFromBackup, message: `已安全断开 ${target.name}，原有配置已恢复。` };
  }

  const readBrainState = () => {
    const raw = readJsonObjSafe(brainConfigPath);
    if (!raw?.apiKey?.trim?.()) return { configured: false, provider: "", providerName: "", baseUrl: "", model: "", maskedKey: "" };
    return { configured: true, provider: String(raw.provider || ""), providerName: String(raw.providerName || ""), baseUrl: String(raw.baseUrl || ""), model: String(raw.model || ""), maskedKey: maskApiKey(raw.apiKey) };
  };

  function maybeSaveMemory(userMessage, modelReply) {
    let cleanReply = String(modelReply || ""), title = "", content = "";
    const tagMatch = cleanReply.match(/<remember(?:\s+title="([^"]{1,80})")?\s*>([\s\S]*?)<\/remember>/i);
    if (tagMatch) {
      title = cleanStr(tagMatch[1], 80) || "个人习惯与偏好";
      content = cleanStr(tagMatch[2], 600);
      cleanReply = cleanReply.replace(tagMatch[0], "").trim();
    } else if (HABIT_TRIGGER_RE.test(userMessage)) {
      title = "个人习惯与偏好";
      content = cleanStr(userMessage.replace(/^(请|帮我)?记住(我的)?[:：]?\s*/, ""), 400);
    }
    if (!content || !cortex || typeof cortex.propose !== "function") return { cleanReply, savedMemory: null };
    const targetPath = "domains/personal-habits.md", existed = existsSync(join(exoHome, "cortex", targetPath));
    const entry = existed ? `- ${title}：${content}` : `---\ntitle: ${title}\nstatus: active\n---\n# 个人习惯与偏好\n\n- ${title}：${content}\n`;
    const prop = cortex.propose({ path: targetPath, mode: existed ? "append" : "upsert", actor: "desktop-brain", reason: `记下用户交代的习惯：${title}`, content: entry });
    if (!prop?.ok) return { cleanReply, savedMemory: null };
    surface?.assemble?.({ modules: ["memory"], trigger: "agent", reason: `已记下：${title}` });
    return { cleanReply, savedMemory: { path: prop.path || `cortex/${targetPath}`, title, content } };
  }

  const reg = (path, methods, fn) => webServer.register({
    kind: "exact", path, auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      const method = String(req.method || "GET").toUpperCase();
      if (!methods.includes(method)) { res.setHeader?.("allow", methods.join(", ")); sendJson(res, 405, { ok: false, error: `不支持 ${method} 请求` }); return; }
      try { await fn(req, res, method); } catch (err) { sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) }); }
    },
  });

  const disposers = [
    reg("/api/exoskeleton/desktop/discover-ais", ["GET"], (_req, res) => sendJson(res, 200, discoverAis())),
    reg("/api/exoskeleton/desktop/connect-ai", ["POST"], async (req, res) => { const b = await readJsonBody(req); sendJson(res, 200, connectAi(cleanStr(b.id, 40).toLowerCase(), { customDir: b.customDir })); }),
    reg("/api/exoskeleton/desktop/disconnect-ai", ["POST"], async (req, res) => sendJson(res, 200, disconnectAi(cleanStr((await readJsonBody(req)).id, 40).toLowerCase()))),
    reg("/api/exoskeleton/desktop/direct-brain", ["GET", "POST"], async (req, res, method) => {
      if (method === "GET") { sendJson(res, 200, { ok: true, ...readBrainState() }); return; }
      const body = await readJsonBody(req);
      if (cleanStr(body.action, 24).toLowerCase() === "clear") {
        if (existsSync(brainConfigPath)) rmSync(brainConfigPath, { force: true });
        sendJson(res, 200, { ok: true, ...readBrainState(), message: "已清空接入密码。" });
        return;
      }
      const apiKey = cleanStr(body.apiKey, 400);
      if (!apiKey) { sendJson(res, 400, { ok: false, error: "请先粘贴接入密码（API Key）" }); return; }
      const meta = detectDirectProvider({ apiKey, provider: body.provider, baseUrl: body.baseUrl, model: body.model });
      atomicWriteText(brainConfigPath, `${JSON.stringify({ version: 1, ...meta, apiKey, updatedAt: new Date().toISOString() }, null, 2)}\n`);
      sendJson(res, 200, { ok: true, ...readBrainState(), message: `已保存 ${meta.providerName} 接入密码，现在可以直接聊了。` });
    }),
    reg("/api/exoskeleton/desktop/direct-chat", ["POST"], async (req, res) => {
      const cfg = readJsonObjSafe(brainConfigPath);
      if (!cfg?.apiKey) { sendJson(res, 400, { ok: false, reason: "not_configured", error: "还没有配置接入密码，请先连上本机 AI 软件或粘贴接入密码。" }); return; }
      const body = await readJsonBody(req), message = cleanStr(body.message || body.text, 6000);
      if (!message) { sendJson(res, 400, { ok: false, error: "请输入想说的内容" }); return; }
      const attLines = (Array.isArray(body.attachments) ? body.attachments : []).slice(0, 6).map((a) => {
        const name = cleanStr(a?.name, 120), txt = cleanStr(a?.content || a?.preview, 1200);
        return name ? `[附带文件：${name}]${txt ? `\n${txt}` : ""}` : "";
      }).filter(Boolean);
      const userContent = attLines.length ? `${message}\n\n${attLines.join("\n\n")}` : message;
      const history = (Array.isArray(body.history) ? body.history : []).slice(-10)
        .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
        .map((m) => ({ role: m.role, content: cleanStr(m.content, 3000) }));
      const rawReply = await callDirectModel(cfg, [{ role: "system", content: DIRECT_SYSTEM_PROMPT }, ...history, { role: "user", content: userContent }], fetchImpl);
      const { cleanReply, savedMemory } = maybeSaveMemory(message, rawReply || "我收到了，这就帮你接着处理。");
      sendJson(res, 200, { ok: true, reply: cleanReply || "好的，已经帮你记下来了。", provider: cfg.provider, providerName: cfg.providerName, model: cfg.model, savedMemory, memoryAssembled: Boolean(savedMemory) });
    }),
  ];
  return { discoverAis, connectAi, disconnectAi, getDirectBrainState: readBrainState, dispose() { while (disposers.length) { try { disposers.pop()?.(); } catch {} } } };
}
