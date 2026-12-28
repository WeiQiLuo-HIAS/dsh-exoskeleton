/**
 * Browser Web AI CDP Bridge Host (`daemon/browser-web-ai.mjs`).
 *
 * Connects user-visible local Edge/Chrome browser tabs (ChatGPT, Claude, Gemini,
 * DeepSeek, Kimi, Doubao, or custom web AI sites) into the Exoskeleton session
 * directory and multi-AI collaboration bus via native Node 24 WebSocket CDP
 * (zero heavy runtime dependencies, optional Playwright compatibility).
 *
 * Strict compliance invariants:
 *  - Never reads, stores, exports, or logs site credentials, passwords, cookies,
 *    or auth tokens. Persisted metadata only stores sanitized non-sensitive fields.
 *  - Never launches headless or stealth browsers and never attempts to bypass or
 *    solve login gates, Cloudflare/Turnstile, hCaptcha, reCAPTCHA, or anti-bot
 *    challenges. Always stops immediately and returns `status: "needs_human_auth"`.
 */
import { spawn as defaultSpawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { atomicWriteJson } from "../core/shared-fs.mjs";
import { readJsonBody as readJsonBodyShared, sendJson as sendJsonDefault } from "../core/shared-http.mjs";

export const WEB_AI_HOST_ID = "web-ai";
export const WEB_AI_HOST_NAME = "网页 AI（浏览器）";
export const DEFAULT_CDP_PORT = 19222;
export const FALLBACK_CDP_PORT = 9222;
export const HUMAN_AUTH_PROMPT = "请在打开的浏览器窗口中亲手完成登录或安全验证，完成后再点击继续";

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_MESSAGE_CHARS = 100_000;
const DEFAULT_HTTP_TIMEOUT_MS = 4_000;
const DEFAULT_CDP_TIMEOUT_MS = 10_000;
const DEFAULT_SEND_TIMEOUT_MS = 45_000;
const MAX_SEND_TIMEOUT_MS = 180_000;
const DEFAULT_POLL_INTERVAL_MS = 450;
const DEFAULT_STABLE_MS = 900;
const DEFAULT_CONNECT_WAIT_MS = 3_000;
const DEFAULT_LAUNCH_WAIT_MS = 8_000;
const MAX_IDEMPOTENCY_ENTRIES = 200;

const COMMON_CAPTCHA_SELECTORS = [
  "iframe[src*='challenges.cloudflare.com']",
  "iframe[src*='turnstile']",
  "iframe[src*='hcaptcha.com']",
  "iframe[src*='recaptcha']",
  "iframe[src*='arkoselabs']",
  "iframe[src*='funcaptcha']",
  "iframe[src*='captcha']",
  ".cf-turnstile",
  "#cf-challenge-running",
  "#challenge-form",
  "#challenge-stage",
  "#turnstile-wrapper",
  ".h-captcha",
  ".g-recaptcha",
  "[data-sitekey]",
  ".geetest_holder",
  ".captcha-verify-container",
  "[id*='captcha' i][class*='verify' i]",
];

const COMMON_CAPTCHA_URL_PATTERNS = [
  "challenges.cloudflare.com",
  "/cdn-cgi/challenge-platform",
  "hcaptcha.com",
  "recaptcha",
  "arkoselabs",
  "funcaptcha",
];

const COMMON_CAPTCHA_TITLE_PATTERNS = [
  "just a moment",
  "attention required",
  "verify you are human",
  "checking your browser",
  "cloudflare",
  "安全验证",
  "请完成安全验证",
  "人机身份验证",
  "验证您是人类",
];

const COMMON_CAPTCHA_TEXT_PATTERNS = [
  "verify you are human",
  "are you a robot",
  "just a moment...",
  "checking your browser",
  "attention required!",
  "performing security verification",
  "验证您是人类",
  "验证你是人类",
  "请确认您是真人",
  "请完成安全验证",
  "人机身份验证",
  "拖动滑块完成验证",
];

const STRONG_LOGIN_SELECTORS = [
  "input[type='password']",
  "[data-testid='login_modal']",
  "[class*='login-modal']",
  "[class*='qrcode-login']",
];

const COMMON_LOGIN_TEXT_PATTERNS = [
  "log in",
  "sign in",
  "continue with google",
  "continue with apple",
  "continue with microsoft",
  "登录",
  "立即登录",
  "扫码登录",
  "手机号登录",
  "验证码登录",
  "密码登录",
];

/**
 * Declarative provider registry for mainstream web AI chat interfaces.
 */
export const WEB_AI_PROVIDERS = Object.freeze({
  chatgpt: Object.freeze({
    id: "chatgpt",
    name: "ChatGPT 网页版",
    shortName: "ChatGPT",
    url: "https://chatgpt.com/",
    urlPatterns: ["chatgpt.com", "chat.openai.com"],
    loginUrlPatterns: ["auth.openai.com", "auth0.openai.com", "/auth/login", "/u/login", "/login"],
    inputSelectors: [
      "#prompt-textarea",
      "div[contenteditable='true'][id='prompt-textarea']",
      "textarea[data-id='root']",
      "div.ProseMirror[contenteditable='true']",
    ],
    sendButtonSelectors: [
      "button[data-testid='send-button']",
      "button[aria-label*='Send' i]",
      "button[aria-label*='发送']",
    ],
    stopButtonSelectors: [
      "button[data-testid='stop-button']",
      "button[aria-label*='Stop' i]",
      "button[aria-label*='停止']",
    ],
    responseSelectors: [
      "[data-message-author-role='assistant'] .markdown",
      "[data-message-author-role='assistant']",
      "article[data-testid^='conversation-turn-'] .markdown",
    ],
    loginSelectors: [
      "button[data-testid='login-button']",
      "a[href*='/auth/login']",
      "input[type='password']",
    ],
    submitMode: "button_or_enter",
  }),
  claude: Object.freeze({
    id: "claude",
    name: "Claude 网页版",
    shortName: "Claude",
    url: "https://claude.ai/new",
    urlPatterns: ["claude.ai"],
    loginUrlPatterns: ["/login", "/signup", "accounts.google.com"],
    inputSelectors: [
      "div.ProseMirror[contenteditable='true']",
      "div[contenteditable='true'][data-placeholder]",
      "fieldset div[contenteditable='true']",
    ],
    sendButtonSelectors: [
      "button[aria-label='Send Message']",
      "button[aria-label*='Send' i]",
      "button[aria-label*='发送']",
    ],
    stopButtonSelectors: [
      "button[aria-label='Stop Response']",
      "button[aria-label*='Stop' i]",
      "button[aria-label*='停止']",
    ],
    responseSelectors: [
      ".font-claude-response",
      ".font-claude-message",
      "[data-testid='chat-message-text']",
      "[data-is-streaming] .standard-markdown",
    ],
    loginSelectors: [
      "input[name='email']",
      "input[type='password']",
      "button[data-testid='login-with-google']",
    ],
    submitMode: "button_or_enter",
  }),
  gemini: Object.freeze({
    id: "gemini",
    name: "Gemini 网页版",
    shortName: "Gemini",
    url: "https://gemini.google.com/app",
    urlPatterns: ["gemini.google.com"],
    loginUrlPatterns: ["accounts.google.com", "/ServiceLogin", "/signin"],
    inputSelectors: [
      ".ql-editor[contenteditable='true']",
      "rich-textarea div[contenteditable='true']",
      "div[role='textbox'][contenteditable='true']",
    ],
    sendButtonSelectors: [
      "button.send-button",
      "button[aria-label*='Send' i]",
      "button[aria-label*='发送']",
    ],
    stopButtonSelectors: [
      "button.stop-button",
      "button[aria-label*='Stop' i]",
      "button[aria-label*='停止']",
    ],
    responseSelectors: [
      "model-response .markdown",
      "message-content .markdown",
      "model-response",
    ],
    loginSelectors: [
      "a[href*='accounts.google.com/ServiceLogin']",
      "input[type='password']",
    ],
    submitMode: "button_or_enter",
  }),
  deepseek: Object.freeze({
    id: "deepseek",
    name: "DeepSeek 网页版",
    shortName: "DeepSeek",
    url: "https://chat.deepseek.com/",
    urlPatterns: ["chat.deepseek.com"],
    loginUrlPatterns: ["/sign_in", "/login"],
    inputSelectors: [
      "textarea#chat-input",
      "textarea[placeholder*='DeepSeek' i]",
      "textarea[placeholder*='消息']",
      "textarea",
    ],
    sendButtonSelectors: [
      "button[aria-label*='发送']",
      "button[aria-label*='Send' i]",
      "div[role='button'][aria-label*='发送'][aria-disabled='false']",
      "div[role='button'][aria-label*='Send' i][aria-disabled='false']",
      "div[role='button'][data-testid*='send' i][aria-disabled='false']",
    ],
    stopButtonSelectors: [
      "button[aria-label*='停止']",
      "button[aria-label*='Stop' i]",
    ],
    responseSelectors: [
      ".ds-markdown",
      ".ds-markdown--block",
      "[data-role='assistant']",
    ],
    loginSelectors: [
      "input[type='password']",
      "input[placeholder*='手机号']",
      "[class*='login']",
    ],
    submitMode: "enter_or_button",
  }),
  kimi: Object.freeze({
    id: "kimi",
    name: "Kimi 网页版",
    shortName: "Kimi",
    url: "https://kimi.moonshot.cn/",
    urlPatterns: ["kimi.moonshot.cn", "www.kimi.com", "kimi.com"],
    loginUrlPatterns: ["/login", "/signin", "passport."],
    inputSelectors: [
      "div.chat-input-editor[contenteditable='true']",
      "div[data-testid='msh-chatinput-editor']",
      "div[contenteditable='true'][role='textbox']",
      "textarea",
    ],
    sendButtonSelectors: [
      "div.send-button-container button",
      "button[data-testid='msh-chatinput-send-button']",
      "button[aria-label*='发送']",
    ],
    stopButtonSelectors: [
      "button[data-testid='msh-chatinput-stop-button']",
      "button[aria-label*='停止']",
    ],
    responseSelectors: [
      ".segment-content-box .markdown",
      ".markdown-container",
      "[class*='assistant'] .markdown",
    ],
    loginSelectors: [
      "input[type='password']",
      "[class*='login-modal']",
      "[class*='qrcode-login']",
    ],
    submitMode: "enter_or_button",
  }),
  doubao: Object.freeze({
    id: "doubao",
    name: "豆包网页版",
    shortName: "豆包",
    url: "https://www.doubao.com/chat/",
    urlPatterns: ["doubao.com"],
    loginUrlPatterns: ["/login", "passport.", "sso."],
    inputSelectors: [
      "textarea[data-testid='chat_input_input']",
      "div[data-testid='chat_input_input'][contenteditable='true']",
      "textarea[placeholder*='发消息']",
      "textarea",
    ],
    sendButtonSelectors: [
      "button[data-testid='chat_input_send_button']",
      "#flow-end-msg-send",
      "button[aria-label*='发送']",
    ],
    stopButtonSelectors: [
      "button[data-testid='chat_input_local_break_button']",
      "button[aria-label*='停止']",
    ],
    responseSelectors: [
      "[data-testid='message_text_content']",
      "[data-testid='receive_message'] .markdown",
      "[class*='receive-message']",
    ],
    loginSelectors: [
      "[data-testid='login_modal']",
      "input[type='password']",
      "[class*='login-btn']",
    ],
    submitMode: "enter_or_button",
  }),
  qwen: Object.freeze({
    id: "qwen",
    name: "通义千问网页版",
    shortName: "通义千问",
    url: "https://tongyi.aliyun.com/qianwen/",
    urlPatterns: ["tongyi.aliyun.com", "qianwen.aliyun.com", "chat.qwen.ai"],
    loginUrlPatterns: ["login.taobao.com", "passport.aliyun.com", "account.aliyun.com", "/login", "/signin"],
    inputSelectors: [
      "textarea[placeholder*='通义']",
      "textarea[placeholder*='千问']",
      "textarea[placeholder*='问题']",
      "div[contenteditable='true'][role='textbox']",
      "textarea",
    ],
    sendButtonSelectors: [
      "button[aria-label*='发送']",
      "button[aria-label*='Send' i]",
      "div[class*='operateBtn'] button",
      "button[class*='send' i]",
    ],
    stopButtonSelectors: [
      "button[aria-label*='停止']",
      "button[aria-label*='Stop' i]",
      "button[class*='stop' i]",
    ],
    responseSelectors: [
      "[class*='answerItem'] [class*='markdown']",
      "[class*='tongyi-markdown']",
      ".markdown-body",
      "[class*='assistant'] .markdown",
    ],
    loginSelectors: [
      "input[type='password']",
      "[class*='login-modal']",
      "[class*='qrcode-login']",
      "iframe[src*='login.taobao.com']",
    ],
    submitMode: "enter_or_button",
  }),
});

const clean = (v, max = 300) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const sha256Hex = (s) => createHash("sha256").update(String(s || ""), "utf8").digest("hex");

function normalizePort(raw, fallback = DEFAULT_CDP_PORT) {
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 1024 && n <= 65535) return n;
  return fallback;
}

function isLoopbackHost(hostname) {
  const h = String(hostname || "").trim().replace(/^\[|\]$/g, "").toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

function assertLoopbackWsUrl(rawUrl) {
  const s = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!s) throw new Error("缺少本机 CDP WebSocket 调试地址");
  let u;
  try { u = new URL(s); } catch { throw new Error("无效的 CDP WebSocket 调试地址"); }
  if ((u.protocol !== "ws:" && u.protocol !== "wss:") || u.username || u.password || !isLoopbackHost(u.hostname)) {
    throw new Error("出于安全边界，CDP 仅允许连接本机回环地址");
  }
  return u.toString();
}

export function validateHttpUrl(rawUrl) {
  const s = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!s) return "";
  let u;
  try { u = new URL(s); } catch { return ""; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "";
  if (u.username || u.password) return "";
  return u.toString();
}

/**
 * Strip query strings and hash fragments before persisting any page URL so OAuth
 * codes, magic links, or transient session parameters are never written to disk.
 */
export function sanitizePageUrl(rawUrl) {
  const s = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return `${u.origin}${u.pathname}`;
  } catch {
    return "";
  }
}

function readSessionsStore(filePath) {
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    const arr = Array.isArray(parsed?.sessions) ? parsed.sessions : [];
    return arr.map(sanitizePersistedSession).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Strict allowlist sanitizer for persisted session metadata.
 * Guarantees no cookies, passwords, tokens, or auth headers ever hit disk.
 */
export function sanitizePersistedSession(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const sessionId = clean(raw.sessionId || raw.id, 120);
  const providerId = clean(raw.providerId, 60).toLowerCase();
  if (!sessionId || !providerId) return null;
  const status = ["ready", "needs_human_auth", "browser_unavailable", "tab_closed"].includes(raw.status)
    ? raw.status
    : "needs_human_auth";
  const pageState = ["ready", "needs_human_auth", "captcha_blocked", "browser_unavailable", "tab_closed"].includes(raw.pageState)
    ? raw.pageState
    : status;
  return {
    sessionId,
    providerId,
    providerName: clean(raw.providerName, 100) || providerId,
    label: clean(raw.label, 140) || clean(raw.providerName, 100) || providerId,
    pageUrl: sanitizePageUrl(raw.pageUrl || ""),
    pageTitle: clean(raw.pageTitle, 140),
    targetId: clean(raw.targetId, 160),
    cdpPort: normalizePort(raw.cdpPort, DEFAULT_CDP_PORT),
    status,
    pageState,
    createdAt: clean(raw.createdAt, 60) || new Date().toISOString(),
    updatedAt: clean(raw.updatedAt, 60) || new Date().toISOString(),
  };
}

function normalizeProviderSpec(raw) {
  if (!raw || typeof raw !== "object") throw new TypeError("网页 AI 适配器配置必须是对象");
  const id = clean(raw.id, 60).toLowerCase();
  if (!id || !/^[a-z0-9_-]{2,48}$/.test(id)) throw new Error(`无效的网页 AI 适配器 ID：${id || "(空)"}`);
  const url = validateHttpUrl(raw.url);
  if (!url) throw new Error(`网页 AI 适配器 ${id} 缺少有效的 http/https 网址`);
  const parsedHost = new URL(url).hostname.toLowerCase();
  const strArr = (arr, fb = []) => (Array.isArray(arr) ? arr.map((x) => clean(x, 200)).filter(Boolean) : fb);
  return {
    id,
    name: clean(raw.name, 100) || id,
    shortName: clean(raw.shortName, 40) || clean(raw.name, 40) || id,
    url,
    urlPatterns: strArr(raw.urlPatterns, [parsedHost]),
    loginUrlPatterns: strArr(raw.loginUrlPatterns, ["/login", "/signin"]),
    inputSelectors: strArr(raw.inputSelectors, ["textarea", "div[contenteditable='true']"]),
    sendButtonSelectors: strArr(raw.sendButtonSelectors, ["button[type='submit']", "button[aria-label*='Send' i]", "button[aria-label*='发送']"]),
    stopButtonSelectors: strArr(raw.stopButtonSelectors, ["button[aria-label*='Stop' i]", "button[aria-label*='停止']"]),
    responseSelectors: strArr(raw.responseSelectors, [".markdown", "[data-role='assistant']", "article"]),
    loginSelectors: strArr(raw.loginSelectors, ["input[type='password']"]),
    submitMode: raw.submitMode === "enter_or_button" ? "enter_or_button" : "button_or_enter",
    custom: Boolean(raw.custom),
  };
}

/**
 * Detect installed user-visible Chromium-based browsers (Edge / Chrome / Chromium).
 * Pure path & PATH inspection; never launches or reads browser profile data.
 */
export function detectLocalBrowsers(opts = {}) {
  const platform = String(opts.platform || process.platform);
  const env = opts.env && typeof opts.env === "object" ? opts.env : process.env;
  const existsFn = typeof opts.existsSyncFn === "function" ? opts.existsSyncFn : existsSync;
  const candidates = [];

  if (platform === "win32") {
    const pf = env.PROGRAMFILES || env.ProgramFiles || "C:\\Program Files";
    const pf86 = env["PROGRAMFILES(X86)"] || env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const localAppData = env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
    candidates.push(
      { id: "edge", name: "Microsoft Edge", paths: [
        join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
        join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
        join(localAppData, "Microsoft", "Edge", "Application", "msedge.exe"),
      ] },
      { id: "chrome", name: "Google Chrome", paths: [
        join(pf, "Google", "Chrome", "Application", "chrome.exe"),
        join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
        join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
      ] },
      { id: "brave", name: "Brave", paths: [
        join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        join(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
      ] },
    );
    // Also inspect PATH entries for msedge.exe / chrome.exe
    const pathDirs = String(env.PATH || env.Path || "").split(";").map((x) => x.trim()).filter(Boolean);
    for (const dir of pathDirs) {
      candidates[0].paths.push(join(dir, "msedge.exe"));
      candidates[1].paths.push(join(dir, "chrome.exe"));
    }
  } else if (platform === "darwin") {
    candidates.push(
      { id: "chrome", name: "Google Chrome", paths: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"] },
      { id: "edge", name: "Microsoft Edge", paths: ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"] },
      { id: "chromium", name: "Chromium", paths: ["/Applications/Chromium.app/Contents/MacOS/Chromium"] },
    );
  } else {
    const pathDirs = String(env.PATH || "").split(":").map((x) => x.trim()).filter(Boolean);
    const makeLinuxPaths = (bins) => [
      ...bins.map((b) => `/usr/bin/${b}`),
      ...bins.map((b) => `/usr/local/bin/${b}`),
      ...pathDirs.flatMap((d) => bins.map((b) => join(d, b))),
    ];
    candidates.push(
      { id: "chrome", name: "Google Chrome", paths: makeLinuxPaths(["google-chrome", "google-chrome-stable"]) },
      { id: "edge", name: "Microsoft Edge", paths: makeLinuxPaths(["microsoft-edge", "microsoft-edge-stable"]) },
      { id: "chromium", name: "Chromium", paths: makeLinuxPaths(["chromium", "chromium-browser"]) },
    );
  }

  const available = [];
  for (const item of candidates) {
    const seen = new Set();
    let foundPath = "";
    for (const p of item.paths) {
      if (!p) continue;
      const key = platform === "win32" ? p.toLowerCase() : p;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        if (existsFn(p)) {
          foundPath = p;
          break;
        }
      } catch { /* ignore unreadable path */ }
    }
    if (foundPath) {
      available.push({ id: item.id, name: item.name, executablePath: foundPath, exists: true });
    }
  }

  return {
    platform,
    count: available.length,
    preferred: available[0] || null,
    available,
  };
}

/**
 * Optional, zero-requirement probe for locally installed Playwright packages.
 */
export async function detectOptionalPlaywright(importImpl) {
  const loader = typeof importImpl === "function" ? importImpl : (spec) => import(spec);
  for (const pkg of ["playwright-core", "playwright"]) {
    try {
      const mod = await loader(pkg);
      if (mod && (mod.chromium || mod.default?.chromium)) {
        return { available: true, packageName: pkg, chromium: mod.chromium || mod.default.chromium };
      }
    } catch { /* optional dependency not installed */ }
  }
  return { available: false, packageName: "", chromium: null };
}

export async function connectPlaywrightOverCdp({ port = DEFAULT_CDP_PORT, importImpl } = {}) {
  const pw = await detectOptionalPlaywright(importImpl);
  if (!pw.available || !pw.chromium || typeof pw.chromium.connectOverCDP !== "function") {
    return { ok: false, available: false, reason: "playwright_not_installed", browser: null };
  }
  const p = normalizePort(port, DEFAULT_CDP_PORT);
  const browser = await pw.chromium.connectOverCDP(`http://127.0.0.1:${p}`);
  return { ok: true, available: true, packageName: pw.packageName, port: p, browser };
}

async function fetchLoopbackJson(urlStr, { method = "GET", fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS } = {}) {
  const u = new URL(urlStr);
  if (u.protocol !== "http:" || !isLoopbackHost(u.hostname)) {
    throw new Error("仅允许访问本机回环 CDP 端口");
  }
  if (typeof fetchImpl !== "function") throw new Error("当前运行环境缺少 fetch 实现");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(300, timeoutMs));
  timer.unref?.();
  try {
    const res = await fetchImpl(u.toString(), {
      method,
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    const text = await res.text();
    let data = null;
    try { data = text.trim() ? JSON.parse(text) : null; } catch { data = null; }
    return { ok: res.ok, status: res.status, data, rawText: text };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeCdpEndpoint({ port = DEFAULT_CDP_PORT, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS } = {}) {
  const p = normalizePort(port, DEFAULT_CDP_PORT);
  try {
    const ver = await fetchLoopbackJson(`http://127.0.0.1:${p}/json/version`, { fetchImpl, timeoutMs });
    if (ver.ok && ver.data && typeof ver.data === "object") {
      return {
        reachable: true,
        port: p,
        browser: clean(ver.data.Browser || ver.data.browser || "Chromium", 120),
        protocolVersion: clean(ver.data["Protocol-Version"] || "", 40),
        webSocketDebuggerUrl: clean(ver.data.webSocketDebuggerUrl || "", 400),
      };
    }
  } catch { /* fallback to /json/list */ }
  try {
    const list = await fetchLoopbackJson(`http://127.0.0.1:${p}/json/list`, { fetchImpl, timeoutMs });
    if (list.ok && Array.isArray(list.data)) {
      return { reachable: true, port: p, browser: "Chromium", protocolVersion: "", webSocketDebuggerUrl: "" };
    }
  } catch { /* unreachable */ }
  return { reachable: false, port: p, browser: "", protocolVersion: "", webSocketDebuggerUrl: "" };
}

export async function listCdpTargets({ port = DEFAULT_CDP_PORT, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS } = {}) {
  const p = normalizePort(port, DEFAULT_CDP_PORT);
  let res;
  try {
    res = await fetchLoopbackJson(`http://127.0.0.1:${p}/json/list`, { fetchImpl, timeoutMs });
    if (!res.ok || !Array.isArray(res.data)) {
      res = await fetchLoopbackJson(`http://127.0.0.1:${p}/json`, { fetchImpl, timeoutMs });
    }
  } catch {
    res = await fetchLoopbackJson(`http://127.0.0.1:${p}/json`, { fetchImpl, timeoutMs });
  }
  if (!res.ok || !Array.isArray(res.data)) return [];
  return res.data
    .filter((t) => t && typeof t === "object" && (t.type === "page" || !t.type) && typeof t.webSocketDebuggerUrl === "string")
    .map((t) => {
      let wsUrl = "";
      try { wsUrl = assertLoopbackWsUrl(t.webSocketDebuggerUrl); } catch { wsUrl = ""; }
      return {
        id: clean(t.id || t.targetId, 160),
        type: clean(t.type || "page", 40),
        title: clean(t.title || "", 200),
        url: typeof t.url === "string" ? t.url.trim() : "",
        webSocketDebuggerUrl: wsUrl,
      };
    })
    .filter((t) => t.id && t.webSocketDebuggerUrl);
}

export async function openCdpTarget({ port = DEFAULT_CDP_PORT, url, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS } = {}) {
  const p = normalizePort(port, DEFAULT_CDP_PORT);
  const safeUrl = validateHttpUrl(url);
  if (!safeUrl) throw new Error("打开标签页需要合法的 http/https 网址");
  const endpoint = `http://127.0.0.1:${p}/json/new?${encodeURIComponent(safeUrl)}`;
  let res = await fetchLoopbackJson(endpoint, { method: "PUT", fetchImpl, timeoutMs });
  if (res.status === 405 || !res.ok) {
    res = await fetchLoopbackJson(endpoint, { method: "GET", fetchImpl, timeoutMs });
  }
  if (!res.ok || !res.data || typeof res.data !== "object") {
    throw new Error(`无法在浏览器中打开新标签页（HTTP ${res.status}）`);
  }
  return {
    id: clean(res.data.id || res.data.targetId, 160),
    type: clean(res.data.type || "page", 40),
    title: clean(res.data.title || "", 200),
    url: typeof res.data.url === "string" ? res.data.url.trim() : safeUrl,
    webSocketDebuggerUrl: assertLoopbackWsUrl(res.data.webSocketDebuggerUrl),
  };
}

/**
 * Minimal native WebSocket CDP client (zero external dependencies on Node 24+).
 */
export class CdpClient {
  constructor(wsUrl, opts = {}) {
    this.wsUrl = assertLoopbackWsUrl(wsUrl);
    this.WebSocketImpl = typeof opts.WebSocketImpl === "function" ? opts.WebSocketImpl : globalThis.WebSocket;
    this.defaultTimeoutMs = Math.max(500, Number(opts.timeoutMs) || DEFAULT_CDP_TIMEOUT_MS);
    this.ws = null;
    this.nextId = 0;
    this.pending = new Map();
    this.closed = false;
  }

  async connect(timeoutMs = this.defaultTimeoutMs) {
    if (typeof this.WebSocketImpl !== "function") {
      throw new Error("当前 Node 运行环境缺少内置 WebSocket 支持，请升级到 Node 24+");
    }
    if (this.ws && this.ws.readyState === 1) return this;
    this.closed = false;

    await new Promise((resolveConn, rejectConn) => {
      let settled = false;
      const ws = new this.WebSocketImpl(this.wsUrl);
      this.ws = ws;

      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) {
          try { ws.close?.(); } catch { /* ignore */ }
          rejectConn(err);
        } else {
          resolveConn();
        }
      };

      const timer = setTimeout(() => finish(new Error("连接本机浏览器 CDP WebSocket 超时")), Math.max(500, timeoutMs));
      timer.unref?.();

      const handleOpen = () => finish(null);
      const handleError = (ev) => {
        const msg = ev?.message || ev?.error?.message || "CDP WebSocket 连接失败";
        const err = new Error(msg);
        if (!settled) finish(err);
        else this._rejectAll(err);
      };
      const handleClose = () => {
        this.closed = true;
        const err = new Error("CDP WebSocket 连接已关闭");
        if (!settled) finish(err);
        else this._rejectAll(err);
      };
      const handleMessage = (ev) => {
        const raw = typeof ev === "string"
          ? ev
          : (typeof ev?.data === "string"
            ? ev.data
            : (Buffer.isBuffer(ev?.data) ? ev.data.toString("utf8") : (Buffer.isBuffer(ev) ? ev.toString("utf8") : String(ev?.data ?? ""))));
        this._onMessage(raw);
      };

      if (typeof ws.addEventListener === "function") {
        ws.addEventListener("open", handleOpen);
        ws.addEventListener("error", handleError);
        ws.addEventListener("close", handleClose);
        ws.addEventListener("message", handleMessage);
      } else if (typeof ws.on === "function") {
        ws.on("open", handleOpen);
        ws.on("error", handleError);
        ws.on("close", handleClose);
        ws.on("message", handleMessage);
      } else {
        ws.onopen = handleOpen;
        ws.onerror = handleError;
        ws.onclose = handleClose;
        ws.onmessage = handleMessage;
      }
    });
    return this;
  }

  _onMessage(rawText) {
    let msg;
    try { msg = JSON.parse(rawText); } catch { return; }
    if (!msg || typeof msg.id !== "number") return;
    const entry = this.pending.get(msg.id);
    if (!entry) return;
    this.pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (msg.error) {
      const errMsg = msg.error.message || JSON.stringify(msg.error);
      entry.reject(new Error(`CDP 调用失败 (${entry.method}): ${errMsg}`));
    } else {
      entry.resolve(msg.result ?? {});
    }
  }

  _rejectAll(err) {
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id);
      clearTimeout(entry.timer);
      entry.reject(err);
    }
  }

  send(method, params = {}, timeoutMs = this.defaultTimeoutMs) {
    if (!this.ws || this.closed || this.ws.readyState !== 1) {
      return Promise.reject(new Error(`CDP 尚未就绪，无法执行 ${method}`));
    }
    const id = ++this.nextId;
    return new Promise((resolveCmd, rejectCmd) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectCmd(new Error(`CDP 指令超时 (${method})`));
      }, Math.max(500, timeoutMs));
      timer.unref?.();
      this.pending.set(id, { method, resolve: resolveCmd, reject: rejectCmd, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        rejectCmd(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async evaluate(expression, { awaitPromise = true, returnByValue = true, timeoutMs = this.defaultTimeoutMs } = {}) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise,
      returnByValue,
      userGesture: true,
    }, timeoutMs);
    if (res?.exceptionDetails) {
      const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || "页面脚本执行异常";
      throw new Error(`页面评估异常: ${desc}`);
    }
    return res?.result?.value;
  }

  async bringToFront() {
    try { await this.send("Page.bringToFront", {}, 2_000); } catch { /* best-effort */ }
  }

  async navigate(url) {
    const safeUrl = validateHttpUrl(url);
    if (!safeUrl) throw new Error("导航目标必须是合法的 http/https 网址");
    try { await this.send("Page.enable", {}, 2_000); } catch { /* best-effort */ }
    return this.send("Page.navigate", { url: safeUrl });
  }

  close() {
    this.closed = true;
    this._rejectAll(new Error("CDP 连接已主动关闭"));
    if (this.ws) {
      try { this.ws.close?.(); } catch { /* ignore */ }
      this.ws = null;
    }
  }
}

/**
 * Build read-only DOM inspection script. Strictly avoids cookies/storage/passwords.
 */
function buildInspectExpression(provider) {
  const cfg = JSON.stringify({
    urlPatterns: provider.urlPatterns || [],
    loginUrlPatterns: provider.loginUrlPatterns || [],
    inputSelectors: provider.inputSelectors || [],
    stopButtonSelectors: provider.stopButtonSelectors || [],
    responseSelectors: provider.responseSelectors || [],
    loginSelectors: provider.loginSelectors || [],
    strongLoginSelectors: STRONG_LOGIN_SELECTORS,
    captchaSelectors: COMMON_CAPTCHA_SELECTORS,
    captchaUrlPatterns: COMMON_CAPTCHA_URL_PATTERNS,
    captchaTitlePatterns: COMMON_CAPTCHA_TITLE_PATTERNS,
    captchaTextPatterns: COMMON_CAPTCHA_TEXT_PATTERNS,
    loginTextPatterns: COMMON_LOGIN_TEXT_PATTERNS,
  });
  return `/* exo:web-ai:inspect */ (() => {
    const cfg = ${cfg};
    const isVisible = (el) => {
      if (!el || typeof el.getBoundingClientRect !== "function") return false;
      const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (style && (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const safeQuery = (sel) => { try { return document.querySelector(sel); } catch { return null; } };
    const safeQueryAll = (sel) => { try { return Array.from(document.querySelectorAll(sel)); } catch { return []; } };
    const href = String(window.location && window.location.href || "");
    const hrefLow = href.toLowerCase();
    const title = String(document.title || "");
    const titleLow = title.toLowerCase();
    const bodyText = String((document.body && document.body.innerText) || "").slice(0, 6000);
    const bodyLow = bodyText.toLowerCase();

    let inputFound = false;
    let inputSelector = "";
    let inputEditable = false;
    for (const sel of cfg.inputSelectors) {
      const nodes = safeQueryAll(sel);
      const hit = nodes.find((n) => !n.disabled && isVisible(n)) || nodes.find((n) => !n.disabled);
      if (hit) {
        inputFound = true;
        inputSelector = sel;
        inputEditable = Boolean(hit.isContentEditable || hit.getAttribute("contenteditable") === "true");
        break;
      }
    }

    let captchaSignal = "";
    for (const p of cfg.captchaUrlPatterns) {
      if (hrefLow.includes(p.toLowerCase())) { captchaSignal = "url:" + p; break; }
    }
    if (!captchaSignal) {
      for (const sel of cfg.captchaSelectors) {
        const el = safeQuery(sel);
        if (el) { captchaSignal = "selector:" + sel; break; }
      }
    }
    if (!captchaSignal) {
      for (const pat of cfg.captchaTitlePatterns) {
        if (titleLow.includes(pat.toLowerCase())) { captchaSignal = "title:" + pat; break; }
      }
    }
    if (!captchaSignal && (!inputFound || bodyText.length < 1500)) {
      for (const pat of cfg.captchaTextPatterns) {
        if (bodyLow.includes(pat.toLowerCase())) { captchaSignal = "text:" + pat; break; }
      }
    }

    let loginSignal = "";
    let loginStrong = false;
    for (const p of cfg.loginUrlPatterns) {
      if (hrefLow.includes(p.toLowerCase())) { loginSignal = "url:" + p; loginStrong = true; break; }
    }
    if (!loginSignal) {
      for (const sel of cfg.strongLoginSelectors) {
        const el = safeQuery(sel);
        if (el && isVisible(el)) { loginSignal = "selector:" + sel; loginStrong = true; break; }
      }
    }
    if (!loginSignal && !inputFound) {
      for (const sel of cfg.loginSelectors) {
        const el = safeQuery(sel);
        if (el && isVisible(el)) { loginSignal = "selector:" + sel; break; }
      }
    }
    if (!loginSignal && !inputFound) {
      for (const pat of cfg.loginTextPatterns) {
        if (bodyLow.includes(pat.toLowerCase())) { loginSignal = "text:" + pat; break; }
      }
    }

    let generating = false;
    for (const sel of cfg.stopButtonSelectors) {
      const el = safeQuery(sel);
      if (el && isVisible(el)) { generating = true; break; }
    }
    if (!generating && safeQuery("[data-is-streaming='true'], .result-streaming")) {
      generating = true;
    }

    let responseCount = 0;
    let lastResponseText = "";
    for (const sel of cfg.responseSelectors) {
      const nodes = safeQueryAll(sel);
      if (nodes.length > 0) {
        responseCount = nodes.length;
        const last = nodes[nodes.length - 1];
        lastResponseText = String((last && (last.innerText || last.textContent)) || "").trim();
        break;
      }
    }

    return {
      url: href,
      title,
      readyState: String(document.readyState || "complete"),
      captcha: { detected: Boolean(captchaSignal), signal: captchaSignal },
      login: { detected: Boolean(loginSignal), strong: loginStrong, signal: loginSignal },
      input: { found: inputFound, selector: inputSelector, isContentEditable: inputEditable },
      generating,
      responseCount,
      lastResponseText,
    };
  })()`;
}

/**
 * Build safe prompt injection and submit script.
 * Only called after `classifyPageInspection` confirms `status === "ready"`.
 */
function buildSendExpression(provider, promptText) {
  const payload = JSON.stringify({
    text: promptText,
    inputSelectors: provider.inputSelectors || [],
    sendButtonSelectors: provider.sendButtonSelectors || [],
    submitMode: provider.submitMode || "button_or_enter",
  });
  return `/* exo:web-ai:send */ (async () => {
    const cfg = ${payload};
    const safeQuery = (sel) => { try { return document.querySelector(sel); } catch { return null; } };
    const safeQueryAll = (sel) => { try { return Array.from(document.querySelectorAll(sel)); } catch { return []; } };
    const isVisible = (el) => {
      if (!el || typeof el.getBoundingClientRect !== "function") return false;
      const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (style && (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };

    let inputEl = null;
    for (const sel of cfg.inputSelectors) {
      const nodes = safeQueryAll(sel);
      inputEl = nodes.find((n) => !n.disabled && isVisible(n)) || nodes.find((n) => !n.disabled) || null;
      if (inputEl) break;
    }
    if (!inputEl) return { submitted: false, reason: "input_not_found" };

    inputEl.focus();
    const tag = String(inputEl.tagName || "").toUpperCase();
    if (tag === "TEXTAREA" || tag === "INPUT") {
      const proto = tag === "TEXTAREA" ? window.HTMLTextAreaElement?.prototype : window.HTMLInputElement?.prototype;
      const setter = proto && Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(inputEl, cfg.text);
      else inputEl.value = cfg.text;
      inputEl.dispatchEvent(new Event("input", { bubbles: true }));
      inputEl.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      let inserted = false;
      try {
        document.execCommand("selectAll", false, null);
        inserted = document.execCommand("insertText", false, cfg.text);
      } catch {}
      if (!inserted) {
        inputEl.textContent = cfg.text;
        inputEl.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: cfg.text }));
      }
    }

    const clickSendButton = () => {
      for (const sel of cfg.sendButtonSelectors) {
        const btn = safeQuery(sel);
        if (!btn) continue;
        const disabled = btn.disabled || btn.getAttribute("aria-disabled") === "true";
        if (!disabled && isVisible(btn)) {
          btn.click();
          return true;
        }
      }
      return false;
    };

    const triggerEnter = () => {
      const evInit = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
      inputEl.dispatchEvent(new KeyboardEvent("keydown", evInit));
      inputEl.dispatchEvent(new KeyboardEvent("keypress", evInit));
      inputEl.dispatchEvent(new KeyboardEvent("keyup", evInit));
    };

    if (cfg.submitMode === "enter_or_button") {
      triggerEnter();
      return { submitted: true, method: "enter" };
    }
    if (clickSendButton()) {
      return { submitted: true, method: "button" };
    }
    await new Promise((r) => setTimeout(r, 120));
    if (clickSendButton()) {
      return { submitted: true, method: "button" };
    }
    triggerEnter();
    return { submitted: true, method: "enter" };
  })()`;
}

/**
 * Pure classification of page inspection output into compliance-safe states.
 */
export function classifyPageInspection(inspected, provider) {
  if (!inspected || typeof inspected !== "object") {
    return {
      status: "needs_human_auth",
      pageState: "needs_human_auth",
      reason: "inspection_empty",
      blockedByCaptcha: false,
      needsHumanAuth: true,
      signal: "",
      message: HUMAN_AUTH_PROMPT,
    };
  }
  const urlLow = String(inspected.url || "").toLowerCase();
  const titleLow = String(inspected.title || "").toLowerCase();

  // 1. Highest priority: CAPTCHA / Cloudflare / Turnstile / hCaptcha / reCAPTCHA
  const captchaDetected = Boolean(
    inspected.captcha?.detected
    || COMMON_CAPTCHA_URL_PATTERNS.some((p) => urlLow.includes(p.toLowerCase()))
    || COMMON_CAPTCHA_TITLE_PATTERNS.some((p) => titleLow.includes(p.toLowerCase())),
  );
  if (captchaDetected) {
    return {
      status: "needs_human_auth",
      pageState: "captcha_blocked",
      reason: "captcha_blocked",
      blockedByCaptcha: true,
      needsHumanAuth: true,
      signal: clean(inspected.captcha?.signal || "captcha_detected", 160),
      message: HUMAN_AUTH_PROMPT,
    };
  }

  // 2. Login page detection
  const loginUrlHit = (provider?.loginUrlPatterns || []).find((p) => urlLow.includes(String(p).toLowerCase()));
  const loginDetected = Boolean(
    loginUrlHit
    || (inspected.login?.detected && (inspected.login?.strong || !inspected.input?.found)),
  );
  if (loginDetected) {
    return {
      status: "needs_human_auth",
      pageState: "needs_human_auth",
      reason: "login_required",
      blockedByCaptcha: false,
      needsHumanAuth: true,
      signal: clean(inspected.login?.signal || (loginUrlHit ? `url:${loginUrlHit}` : "login_required"), 160),
      message: HUMAN_AUTH_PROMPT,
    };
  }

  // 3. Ready when visible prompt input is found
  if (inspected.input?.found) {
    return {
      status: "ready",
      pageState: "ready",
      reason: "ready",
      blockedByCaptcha: false,
      needsHumanAuth: false,
      signal: clean(inspected.input?.selector || "input_ready", 120),
      message: `${provider?.name || "网页 AI"} 已就绪，可以直接发送消息。`,
    };
  }

  // 4. Fallback: never guess ready when chat input is absent
  return {
    status: "needs_human_auth",
    pageState: "needs_human_auth",
    reason: "input_not_ready",
    blockedByCaptcha: false,
    needsHumanAuth: true,
    signal: "input_missing",
    message: HUMAN_AUTH_PROMPT,
  };
}

function targetMatchesProvider(target, provider, customUrl = "") {
  const urlLow = String(target?.url || "").toLowerCase();
  if (!urlLow || urlLow.startsWith("chrome://") || urlLow.startsWith("edge://") || urlLow.startsWith("devtools://")) {
    return false;
  }
  if (customUrl) {
    try {
      const host = new URL(customUrl).hostname.toLowerCase();
      if (host && urlLow.includes(host)) return true;
    } catch { /* ignore */ }
  }
  return (provider.urlPatterns || []).some((p) => urlLow.includes(String(p).toLowerCase()));
}

/**
 * Create a self-contained Browser Web AI bridge host with full dependency injection.
 */
export function createBrowserWebAiHost(opts = {}) {
  const exoHome = typeof opts.exoHome === "string" && opts.exoHome.trim()
    ? resolve(opts.exoHome.trim())
    : resolve(join(homedir(), ".exoskeleton"));
  const defaultCdpPort = normalizePort(opts.cdpPort, DEFAULT_CDP_PORT);
  const probePorts = Array.isArray(opts.probePorts) && opts.probePorts.length > 0
    ? [...new Set(opts.probePorts.map((p) => normalizePort(p, defaultCdpPort)))]
    : [...new Set([defaultCdpPort, FALLBACK_CDP_PORT])];
  const storePath = join(exoHome, "tape", "web-ai-sessions.json");
  const profileDir = typeof opts.profileDir === "string" && opts.profileDir.trim()
    ? resolve(opts.profileDir.trim())
    : join(exoHome, "browser-profile");

  const fetchImpl = typeof opts.fetchImpl === "function" ? opts.fetchImpl : globalThis.fetch;
  const WebSocketImpl = typeof opts.WebSocketImpl === "function" ? opts.WebSocketImpl : globalThis.WebSocket;
  const spawnImpl = typeof opts.spawnImpl === "function" ? opts.spawnImpl : defaultSpawn;
  const detectBrowsersFn = typeof opts.detectBrowsersFn === "function" ? opts.detectBrowsersFn : detectLocalBrowsers;
  const detectPlaywrightFn = typeof opts.detectPlaywrightFn === "function" ? opts.detectPlaywrightFn : detectOptionalPlaywright;
  const nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();
  const sleepFn = typeof opts.sleepFn === "function"
    ? opts.sleepFn
    : (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};

  const pollIntervalMs = Math.max(10, Number(opts.pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS);
  const stableMs = Math.max(10, Number(opts.stableMs) || DEFAULT_STABLE_MS);
  const connectWaitMs = Math.max(50, Number(opts.connectWaitMs) || DEFAULT_CONNECT_WAIT_MS);
  const launchWaitMs = Math.max(100, Number(opts.launchWaitMs) || DEFAULT_LAUNCH_WAIT_MS);

  const providers = new Map();
  for (const spec of Object.values(WEB_AI_PROVIDERS)) {
    providers.set(spec.id, normalizeProviderSpec(spec));
  }
  if (Array.isArray(opts.customProviders)) {
    for (const item of opts.customProviders) {
      const norm = normalizeProviderSpec({ ...item, custom: true });
      providers.set(norm.id, norm);
    }
  } else if (opts.customProviders && typeof opts.customProviders === "object") {
    for (const item of Object.values(opts.customProviders)) {
      const norm = normalizeProviderSpec({ ...item, custom: true });
      providers.set(norm.id, norm);
    }
  }

  let sessions = readSessionsStore(storePath);
  let cdpLiveVerified = false;
  const liveVerifiedSessionIds = new Set();
  const idempotencyCache = new Map();
  const inFlightRequests = new Map();

  function saveSessions() {
    const cleaned = sessions.map(sanitizePersistedSession).filter(Boolean);
    sessions = cleaned;
    atomicWriteJson(storePath, {
      schemaVersion: 1,
      updatedAt: new Date(nowFn()).toISOString(),
      sessions: cleaned,
    });
  }

  function upsertSession(next) {
    const cleanRec = sanitizePersistedSession(next);
    if (!cleanRec) return null;
    const idx = sessions.findIndex((s) => s.sessionId === cleanRec.sessionId);
    if (idx >= 0) sessions[idx] = cleanRec;
    else sessions.push(cleanRec);
    saveSessions();
    return cleanRec;
  }

  function registerProvider(rawConfig) {
    const spec = normalizeProviderSpec({ ...rawConfig, custom: true });
    providers.set(spec.id, spec);
    return spec;
  }

  function resolveProvider(providerId, customUrl = "") {
    const pid = clean(providerId, 60).toLowerCase();
    if (!pid) return null;
    const existing = providers.get(pid);
    if (existing) {
      if (!customUrl) return existing;
      const validCustom = validateHttpUrl(customUrl);
      if (!validCustom) throw new Error("customUrl 必须是合法的 http 或 https 网址");
      const customHost = new URL(validCustom).hostname.toLowerCase();
      return {
        ...existing,
        url: validCustom,
        urlPatterns: [...new Set([customHost, ...existing.urlPatterns])],
      };
    }
    if (customUrl) {
      const validCustom = validateHttpUrl(customUrl);
      if (!validCustom) throw new Error("customUrl 必须是合法的 http 或 https 网址");
      return normalizeProviderSpec({ id: pid, name: pid, url: validCustom, custom: true });
    }
    return null;
  }

  async function findActiveCdp(explicitPort) {
    const portsToCheck = explicitPort !== undefined && explicitPort !== null && String(explicitPort).trim() !== ""
      ? [normalizePort(explicitPort, defaultCdpPort)]
      : probePorts;
    for (const port of portsToCheck) {
      const probe = await probeCdpEndpoint({ port, fetchImpl, timeoutMs: 1_500 });
      if (probe.reachable) return probe;
    }
    return { reachable: false, port: portsToCheck[0] || defaultCdpPort, browser: "", protocolVersion: "", webSocketDebuggerUrl: "" };
  }

  async function ensureVisibleBrowserCdp({ cdpPort, initialUrl, autoLaunch = true } = {}) {
    const active = await findActiveCdp(cdpPort);
    if (active.reachable) {
      return { ok: true, launched: false, ...active };
    }
    if (!autoLaunch) {
      return {
        ok: false,
        status: "browser_unavailable",
        pageState: "browser_unavailable",
        reason: "cdp_unreachable",
        port: active.port,
        error: `未检测到本机浏览器调试端口（127.0.0.1:${active.port}），请启动可见浏览器或允许外骨骼自动拉起。`,
      };
    }

    const browserInfo = detectBrowsersFn();
    if (!browserInfo?.preferred?.executablePath) {
      return {
        ok: false,
        status: "browser_unavailable",
        pageState: "browser_unavailable",
        reason: "browser_not_found",
        port: active.port,
        error: "未在本机找到可用的 Edge 或 Chrome 浏览器，请先安装浏览器或手动开启远程调试端口。",
      };
    }

    const targetPort = explicitPortOrDefault(cdpPort, defaultCdpPort);
    mkdirSync(profileDir, { recursive: true });

    // Strict compliance: visible window only, zero headless/stealth bypass flags.
    const launchArgs = [
      `--remote-debugging-port=${targetPort}`,
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      ...(initialUrl ? [initialUrl] : []),
    ];

    try {
      const child = spawnImpl(browserInfo.preferred.executablePath, launchArgs, {
        detached: true,
        stdio: "ignore",
        windowsHide: false,
      });
      child?.unref?.();
    } catch (err) {
      return {
        ok: false,
        status: "browser_unavailable",
        pageState: "browser_unavailable",
        reason: "browser_launch_failed",
        port: targetPort,
        error: `拉起本机可见浏览器失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }

    const deadline = nowFn() + launchWaitMs;
    while (nowFn() <= deadline) {
      const probe = await probeCdpEndpoint({ port: targetPort, fetchImpl, timeoutMs: 1_200 });
      if (probe.reachable) {
        return { ok: true, launched: true, browserExecutable: browserInfo.preferred.executablePath, ...probe };
      }
      await sleepFn(Math.min(200, Math.max(20, pollIntervalMs)));
    }

    return {
      ok: false,
      status: "browser_unavailable",
      pageState: "browser_unavailable",
      reason: "cdp_launch_timeout",
      port: targetPort,
      error: `已尝试打开本机浏览器，但调试端口 127.0.0.1:${targetPort} 未及时响应，请确认窗口已正常打开后重试。`,
    };
  }

  function explicitPortOrDefault(rawPort, fallback) {
    if (rawPort === undefined || rawPort === null || String(rawPort).trim() === "") return fallback;
    return normalizePort(rawPort, fallback);
  }

  async function inspectTargetViaCdp(wsUrl, provider, { waitUntilSettled = false } = {}) {
    const client = new CdpClient(wsUrl, { WebSocketImpl });
    try {
      await client.connect();
      const expr = buildInspectExpression(provider);
      let inspected = await client.evaluate(expr);
      let verdict = classifyPageInspection(inspected, provider);

      if (waitUntilSettled && verdict.status !== "ready" && verdict.reason === "input_not_ready") {
        const deadline = nowFn() + connectWaitMs;
        while (nowFn() < deadline) {
          await sleepFn(Math.min(250, pollIntervalMs));
          inspected = await client.evaluate(expr);
          verdict = classifyPageInspection(inspected, provider);
          if (verdict.status === "ready" || verdict.reason === "captcha_blocked" || verdict.reason === "login_required") {
            break;
          }
        }
      }
      return { inspected, verdict };
    } finally {
      client.close();
    }
  }

  async function getStatus({ cdpPort } = {}) {
    const browsers = detectBrowsersFn();
    const cdp = await findActiveCdp(cdpPort);
    const pw = await detectPlaywrightFn().catch(() => ({ available: false, packageName: "" }));
    let targets = [];
    if (cdp.reachable) {
      try { targets = await listCdpTargets({ port: cdp.port, fetchImpl }); } catch { targets = []; }
    }
    cdpLiveVerified = Boolean(cdp.reachable);
    liveVerifiedSessionIds.clear();
    if (cdpLiveVerified) {
      const targetIds = new Set(targets.map((t) => t.id));
      for (const s of sessions) {
        const provider = providers.get(s.providerId);
        const tabAlive = Boolean(
          (s.targetId && targetIds.has(s.targetId))
          || (provider && targets.some((t) => targetMatchesProvider(t, provider, s.pageUrl))),
        );
        if (tabAlive) liveVerifiedSessionIds.add(s.sessionId);
      }
    }
    const providerList = [...providers.values()].map((p) => {
      const matchingSessions = sessions.filter((s) => s.providerId === p.id);
      const liveSessions = matchingSessions.filter((s) => cdpLiveVerified && liveVerifiedSessionIds.has(s.sessionId));
      const readySession = liveSessions.find((s) => s.status === "ready") || null;
      return {
        id: p.id,
        name: p.name,
        shortName: p.shortName,
        url: p.url,
        custom: Boolean(p.custom),
        savedSessionCount: matchingSessions.length,
        connected: liveSessions.length > 0,
        ready: Boolean(readySession),
        sessionCount: matchingSessions.length,
        latestSessionId: matchingSessions[matchingSessions.length - 1]?.sessionId || "",
      };
    });

    return {
      ok: true,
      hostId: WEB_AI_HOST_ID,
      hostName: WEB_AI_HOST_NAME,
      browsers,
      playwrightAvailable: Boolean(pw?.available),
      playwrightPackage: pw?.packageName || "",
      cdp: {
        connected: cdp.reachable,
        reachable: cdp.reachable,
        port: cdp.port,
        browser: cdp.browser,
        targetCount: targets.length,
        defaultPort: defaultCdpPort,
        probePorts,
      },
      providers: providerList,
      sessions: sessions.map((s) => ({ ...s, live: cdpLiveVerified && liveVerifiedSessionIds.has(s.sessionId) })),
      sessionCount: sessions.length,
      readyCount: sessions.filter((s) => cdpLiveVerified && liveVerifiedSessionIds.has(s.sessionId) && s.status === "ready").length,
    };
  }

  async function connectProvider({ providerId, customUrl = "", cdpPort, label = "", autoLaunch = true } = {}) {
    const cleanPid = clean(providerId, 60).toLowerCase();
    if (!cleanPid) {
      return { ok: false, httpStatus: 400, status: "invalid_request", reason: "missing_provider_id", error: "请指定要连接的网页 AI（如 chatgpt / claude / gemini / deepseek / kimi / doubao）。" };
    }
    let provider;
    try {
      provider = resolveProvider(cleanPid, customUrl);
    } catch (err) {
      return { ok: false, httpStatus: 400, status: "invalid_request", reason: "invalid_custom_url", error: err instanceof Error ? err.message : String(err) };
    }
    if (!provider) {
      return { ok: false, httpStatus: 400, status: "invalid_request", reason: "unsupported_provider", error: `暂不支持该网页 AI：${cleanPid}（如需接入自定义站点，请同时提供 customUrl）。` };
    }

    const browserState = await ensureVisibleBrowserCdp({
      cdpPort,
      initialUrl: provider.url,
      autoLaunch: autoLaunch !== false,
    });
    if (!browserState.ok) {
      return {
        ok: false,
        httpStatus: 503,
        status: "browser_unavailable",
        pageState: "browser_unavailable",
        reason: browserState.reason || "browser_unavailable",
        providerId: provider.id,
        error: browserState.error,
        message: browserState.error,
      };
    }

    const activePort = browserState.port;
    let targets = [];
    try {
      targets = await listCdpTargets({ port: activePort, fetchImpl });
    } catch (err) {
      return {
        ok: false,
        httpStatus: 503,
        status: "browser_unavailable",
        pageState: "browser_unavailable",
        reason: "cdp_list_failed",
        providerId: provider.id,
        error: `读取本机浏览器标签页失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }

    let target = targets.find((t) => targetMatchesProvider(t, provider, customUrl)) || null;
    let openedNewTab = false;
    if (!target) {
      try {
        target = await openCdpTarget({ port: activePort, url: provider.url, fetchImpl });
        openedNewTab = true;
      } catch (err) {
        return {
          ok: false,
          httpStatus: 503,
          status: "browser_unavailable",
          pageState: "browser_unavailable",
          reason: "open_tab_failed",
          providerId: provider.id,
          error: `无法打开 ${provider.name} 标签页：${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    let inspected;
    let verdict;
    try {
      ({ inspected, verdict } = await inspectTargetViaCdp(target.webSocketDebuggerUrl, provider, {
        waitUntilSettled: openedNewTab || Boolean(browserState.launched),
      }));
    } catch (err) {
      return {
        ok: false,
        httpStatus: 502,
        status: "browser_unavailable",
        pageState: "browser_unavailable",
        reason: "cdp_inspect_failed",
        providerId: provider.id,
        error: `检查 ${provider.name} 页面状态失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }

    const nowIso = new Date(nowFn()).toISOString();
    const existing = sessions.find((s) => s.providerId === provider.id && (s.targetId === target.id || s.cdpPort === activePort)) || null;
    const sessionId = existing?.sessionId || `webai-${provider.id}-${randomUUID().slice(0, 8)}`;
    const session = upsertSession({
      sessionId,
      providerId: provider.id,
      providerName: provider.name,
      label: clean(label, 140) || existing?.label || `${provider.name}`,
      pageUrl: sanitizePageUrl(inspected?.url || target.url || provider.url),
      pageTitle: clean(inspected?.title || target.title || provider.name, 140),
      targetId: target.id,
      cdpPort: activePort,
      status: verdict.status,
      pageState: verdict.pageState,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    });
    cdpLiveVerified = true;
    liveVerifiedSessionIds.add(session.sessionId);

    emitEvent("web_ai.session_connected", {
      sessionId: session.sessionId,
      providerId: session.providerId,
      status: session.status,
      pageState: session.pageState,
      at: nowIso,
    });

    if (verdict.status !== "ready") {
      return {
        ok: false,
        httpStatus: 200,
        ready: false,
        status: "needs_human_auth",
        pageState: verdict.pageState,
        reason: verdict.reason,
        blockedByCaptcha: Boolean(verdict.blockedByCaptcha),
        needsHumanAuth: true,
        signal: verdict.signal,
        providerId: provider.id,
        sessionId: session.sessionId,
        cdpPort: activePort,
        openedNewTab,
        session,
        message: HUMAN_AUTH_PROMPT,
        error: HUMAN_AUTH_PROMPT,
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      ready: true,
      status: "ready",
      pageState: "ready",
      needsHumanAuth: false,
      blockedByCaptcha: false,
      providerId: provider.id,
      sessionId: session.sessionId,
      cdpPort: activePort,
      openedNewTab,
      session,
      message: `${provider.name} 已通过本机可见浏览器连接就绪。`,
    };
  }

  function listSessions() {
    const normalized = sessions.map((s) => {
      const live = cdpLiveVerified && liveVerifiedSessionIds.has(s.sessionId);
      return {
        id: s.sessionId,
        sessionId: s.sessionId,
        hostId: WEB_AI_HOST_ID,
        providerId: s.providerId,
        providerName: s.providerName,
        title: s.label || s.providerName,
        model: s.providerId,
        pageUrl: s.pageUrl,
        status: s.status,
        pageState: s.pageState,
        live,
        restoredFromDisk: !live,
        runState: !live ? "RUN_STATE_OFFLINE" : (s.status === "ready" ? "RUN_STATE_IDLE" : "RUN_STATE_WAITING_HUMAN"),
        updatedAt: s.updatedAt,
        source: "browser_cdp",
      };
    });
    const hasLive = normalized.some((s) => s.live);
    const hasLiveReady = normalized.some((s) => s.live && s.status === "ready");
    return {
      hostId: WEB_AI_HOST_ID,
      hostName: WEB_AI_HOST_NAME,
      online: hasLive,
      callable: hasLiveReady,
      sessionCount: normalized.length,
      liveSessionCount: normalized.filter((s) => s.live).length,
      supportsCreateLive: false,
      supportsVerifiedOpen: false,
      supportsExistingDirect: hasLiveReady,
      supportsExistingHookInject: false,
      source: "browser_cdp",
      models: [...providers.values()].map((p) => ({ id: p.id, label: p.name })),
      sessions: normalized,
    };
  }

  async function sendMessage(body = {}) {
    const rawText = typeof body.text === "string" && body.text.trim()
      ? body.text.trim()
      : (typeof body.message === "string" ? body.message.trim() : "");
    if (!rawText) {
      return { ok: false, httpStatus: 400, status: "invalid_request", reason: "missing_text", error: "请提供要发送给网页 AI 的消息内容 text。" };
    }
    if (rawText.length > MAX_MESSAGE_CHARS) {
      return { ok: false, httpStatus: 413, status: "invalid_request", reason: "message_too_large", error: `消息长度超出上限 ${MAX_MESSAGE_CHARS} 字，已拒绝发送。` };
    }

    const reqSessionId = clean(body.sessionId, 120);
    const reqProviderId = clean(body.providerId, 60).toLowerCase();
    const requestId = clean(body.requestId || body.idempotencyKey, 120);
    const timeoutMs = Math.min(MAX_SEND_TIMEOUT_MS, Math.max(500, Number(body.timeoutMs) || DEFAULT_SEND_TIMEOUT_MS));

    let session = null;
    if (reqSessionId) {
      session = sessions.find((s) => s.sessionId === reqSessionId) || null;
      if (!session) {
        return { ok: false, httpStatus: 404, status: "session_not_found", reason: "session_not_found", error: `未找到已连接的网页 AI 会话：${reqSessionId}` };
      }
      if (reqProviderId && session.providerId !== reqProviderId) {
        return { ok: false, httpStatus: 409, status: "session_mismatch", reason: "provider_mismatch", error: `会话 ${reqSessionId} 属于 ${session.providerId}，与请求的 ${reqProviderId} 不一致。` };
      }
    } else if (reqProviderId) {
      const matching = sessions.filter((s) => s.providerId === reqProviderId);
      session = matching[matching.length - 1] || null;
      if (!session) {
        return { ok: false, httpStatus: 404, status: "session_not_found", reason: "provider_not_connected", error: `尚未连接 ${reqProviderId}，请先调用连接入口打开对应网页标签页。` };
      }
    } else {
      return { ok: false, httpStatus: 400, status: "invalid_request", reason: "missing_target", error: "请指定 sessionId 或 providerId。" };
    }

    const provider = resolveProvider(session.providerId, session.pageUrl) || normalizeProviderSpec({
      id: session.providerId,
      name: session.providerName,
      url: session.pageUrl || "https://example.com/",
      custom: true,
    });

    const fingerprint = sha256Hex(`${session.sessionId}|${provider.id}|${rawText}`);
    if (requestId) {
      const cached = idempotencyCache.get(requestId);
      if (cached) {
        if (cached.fingerprint !== fingerprint) {
          return {
            ok: false,
            httpStatus: 409,
            conflict: true,
            status: "conflict",
            reason: "idempotency_key_conflict",
            requestId,
            error: `请求编号 ${requestId} 对应的目标会话或消息正文与此前记录不一致，未重复发送。`,
          };
        }
        return { ...cached.result, idempotent: true };
      }
      const inFlight = inFlightRequests.get(requestId);
      if (inFlight) {
        if (inFlight.fingerprint !== fingerprint) {
          return {
            ok: false,
            httpStatus: 409,
            conflict: true,
            status: "conflict",
            reason: "idempotency_key_conflict",
            requestId,
            error: `请求编号 ${requestId} 正在处理另一条不同内容的消息，请更换编号。`,
          };
        }
        const shared = await inFlight.promise;
        return shared.ok ? { ...shared, idempotent: true } : shared;
      }
    }

    const executeSend = async () => {
      const startedAt = nowFn();
      let targets = [];
      try {
        targets = await listCdpTargets({ port: session.cdpPort, fetchImpl });
        cdpLiveVerified = true;
      } catch {
        cdpLiveVerified = false;
        liveVerifiedSessionIds.clear();
        upsertSession({ ...session, status: "browser_unavailable", pageState: "browser_unavailable", updatedAt: new Date(nowFn()).toISOString() });
        return {
          ok: false,
          httpStatus: 503,
          sent: false,
          status: "browser_unavailable",
          pageState: "browser_unavailable",
          reason: "cdp_unreachable",
          sessionId: session.sessionId,
          providerId: provider.id,
          error: `无法连接浏览器调试端口 127.0.0.1:${session.cdpPort}，请确认浏览器窗口仍在运行。`,
        };
      }

      const target = targets.find((t) => t.id === session.targetId)
        || targets.find((t) => targetMatchesProvider(t, provider, session.pageUrl))
        || null;
      if (!target) {
        liveVerifiedSessionIds.delete(session.sessionId);
        upsertSession({ ...session, status: "tab_closed", pageState: "tab_closed", updatedAt: new Date(nowFn()).toISOString() });
        return {
          ok: false,
          httpStatus: 404,
          sent: false,
          status: "tab_closed",
          pageState: "tab_closed",
          reason: "tab_not_found",
          sessionId: session.sessionId,
          providerId: provider.id,
          error: `${provider.name} 对应的浏览器标签页已关闭，请重新连接。`,
        };
      }

      const client = new CdpClient(target.webSocketDebuggerUrl, { WebSocketImpl });
      try {
        await client.connect();
        const inspectExpr = buildInspectExpression(provider);

        // Mandatory pre-send compliance gate: re-verify page is not login/CAPTCHA before typing.
        const preInspect = await client.evaluate(inspectExpr);
        const preVerdict = classifyPageInspection(preInspect, provider);
        if (preVerdict.status !== "ready") {
          const updated = upsertSession({
            ...session,
            targetId: target.id,
            pageUrl: sanitizePageUrl(preInspect?.url || target.url || session.pageUrl),
            pageTitle: clean(preInspect?.title || target.title || session.pageTitle, 140),
            status: "needs_human_auth",
            pageState: preVerdict.pageState,
            updatedAt: new Date(nowFn()).toISOString(),
          });
          return {
            ok: false,
            httpStatus: 200,
            sent: false,
            status: "needs_human_auth",
            pageState: preVerdict.pageState,
            reason: preVerdict.reason,
            blockedByCaptcha: Boolean(preVerdict.blockedByCaptcha),
            needsHumanAuth: true,
            signal: preVerdict.signal,
            sessionId: session.sessionId,
            providerId: provider.id,
            session: updated,
            message: HUMAN_AUTH_PROMPT,
            error: HUMAN_AUTH_PROMPT,
          };
        }

        const baselineCount = Number(preInspect?.responseCount) || 0;
        const baselineText = String(preInspect?.lastResponseText || "").trim();

        const submitResult = await client.evaluate(buildSendExpression(provider, rawText));
        if (!submitResult?.submitted) {
          return {
            ok: false,
            httpStatus: 500,
            sent: false,
            status: "send_failed",
            reason: submitResult?.reason || "submit_failed",
            sessionId: session.sessionId,
            providerId: provider.id,
            error: `向 ${provider.name} 输入框填充并发送消息失败，请检查页面是否处于可输入状态。`,
          };
        }

        const deadline = nowFn() + timeoutMs;
        let lastCandidate = "";
        let stableSince = 0;
        let latestUrl = preInspect?.url || target.url || session.pageUrl;
        let latestTitle = preInspect?.title || target.title || session.pageTitle;

        while (nowFn() <= deadline) {
          await sleepFn(pollIntervalMs);
          const cur = await client.evaluate(inspectExpr);
          latestUrl = cur?.url || latestUrl;
          latestTitle = cur?.title || latestTitle;

          // Mid-flight compliance gate: if site redirects to login or raises CAPTCHA, stop immediately!
          const midVerdict = classifyPageInspection(cur, provider);
          if (midVerdict.reason === "captcha_blocked" || midVerdict.reason === "login_required") {
            const updated = upsertSession({
              ...session,
              targetId: target.id,
              pageUrl: sanitizePageUrl(latestUrl),
              pageTitle: clean(latestTitle, 140),
              status: "needs_human_auth",
              pageState: midVerdict.pageState,
              updatedAt: new Date(nowFn()).toISOString(),
            });
            return {
              ok: false,
              httpStatus: 200,
              sent: true,
              completed: false,
              status: "needs_human_auth",
              pageState: midVerdict.pageState,
              reason: midVerdict.reason,
              blockedByCaptcha: Boolean(midVerdict.blockedByCaptcha),
              needsHumanAuth: true,
              signal: midVerdict.signal,
              sessionId: session.sessionId,
              providerId: provider.id,
              session: updated,
              message: HUMAN_AUTH_PROMPT,
              error: HUMAN_AUTH_PROMPT,
            };
          }

          const curCount = Number(cur?.responseCount) || 0;
          const curText = String(cur?.lastResponseText || "").trim();
          const hasNewReply = Boolean(
            curText
            && curText !== rawText
            && (curCount > baselineCount || curText !== baselineText),
          );

          if (hasNewReply) {
            if (curText !== lastCandidate) {
              lastCandidate = curText;
              stableSince = cur?.generating ? 0 : nowFn();
            } else if (!cur?.generating) {
              if (!stableSince) stableSince = nowFn();
              if (nowFn() - stableSince >= stableMs) {
                const finishedIso = new Date(nowFn()).toISOString();
                const updated = upsertSession({
                  ...session,
                  targetId: target.id,
                  pageUrl: sanitizePageUrl(latestUrl),
                  pageTitle: clean(latestTitle, 140),
                  status: "ready",
                  pageState: "ready",
                  updatedAt: finishedIso,
                });
                liveVerifiedSessionIds.add(session.sessionId);
                const result = {
                  ok: true,
                  httpStatus: 200,
                  idempotent: false,
                  sent: true,
                  completed: true,
                  status: "replied",
                  hostId: WEB_AI_HOST_ID,
                  sessionId: session.sessionId,
                  providerId: provider.id,
                  ...(requestId ? { requestId } : {}),
                  reply: curText,
                  elapsedMs: Math.max(0, nowFn() - startedAt),
                  pageUrl: updated?.pageUrl || sanitizePageUrl(latestUrl),
                  submitMethod: submitResult.method,
                  session: updated,
                };
                emitEvent("web_ai.message_replied", {
                  sessionId: session.sessionId,
                  providerId: provider.id,
                  elapsedMs: result.elapsedMs,
                  replyLength: curText.length,
                  at: finishedIso,
                });
                return result;
              }
            } else {
              stableSince = 0;
            }
          }
        }

        return {
          ok: false,
          httpStatus: 200,
          sent: true,
          completed: false,
          status: "timeout",
          reason: "reply_timeout",
          hostId: WEB_AI_HOST_ID,
          sessionId: session.sessionId,
          providerId: provider.id,
          ...(requestId ? { requestId } : {}),
          ...(lastCandidate ? { partialReply: lastCandidate } : {}),
          error: `等待 ${provider.name} 回复超时（${Math.round(timeoutMs / 1000)} 秒），请查看浏览器窗口中的实时生成进度。`,
        };
      } catch (err) {
        return {
          ok: false,
          httpStatus: 502,
          sent: false,
          status: "cdp_error",
          reason: "cdp_error",
          sessionId: session.sessionId,
          providerId: provider.id,
          error: `通过浏览器发送消息失败：${err instanceof Error ? err.message : String(err)}`,
        };
      } finally {
        client.close();
      }
    };

    const runPromise = executeSend();
    if (requestId) inFlightRequests.set(requestId, { fingerprint, promise: runPromise });
    try {
      const result = await runPromise;
      if (requestId && result.ok) {
        if (idempotencyCache.size >= MAX_IDEMPOTENCY_ENTRIES) {
          const oldestKey = idempotencyCache.keys().next().value;
          if (oldestKey !== undefined) idempotencyCache.delete(oldestKey);
        }
        idempotencyCache.set(requestId, { fingerprint, result });
      }
      return result;
    } finally {
      if (requestId) inFlightRequests.delete(requestId);
    }
  }

  function disconnectSession({ sessionId = "", providerId = "" } = {}) {
    const sid = clean(sessionId, 120);
    const pid = clean(providerId, 60).toLowerCase();
    if (!sid && !pid) {
      return { ok: false, httpStatus: 400, reason: "missing_session_id", error: "请提供要断开的 sessionId 或 providerId。" };
    }
    const before = sessions.length;
    const removed = [];
    sessions = sessions.filter((s) => {
      const hit = sid ? s.sessionId === sid : s.providerId === pid;
      if (hit) removed.push(s);
      return !hit;
    });
    if (removed.length === 0) {
      return { ok: false, httpStatus: 404, reason: "session_not_found", error: `未找到对应的网页 AI 会话：${sid || pid}` };
    }
    for (const r of removed) liveVerifiedSessionIds.delete(r.sessionId);
    saveSessions();
    emitEvent("web_ai.session_disconnected", {
      removedSessionIds: removed.map((r) => r.sessionId),
      at: new Date(nowFn()).toISOString(),
    });
    return {
      ok: true,
      httpStatus: 200,
      disconnected: true,
      removedCount: before - sessions.length,
      removedSessionIds: removed.map((r) => r.sessionId),
      remainingCount: sessions.length,
    };
  }

  function dispose() {
    idempotencyCache.clear();
    inFlightRequests.clear();
  }

  return {
    hostId: WEB_AI_HOST_ID,
    hostName: WEB_AI_HOST_NAME,
    storePath,
    profileDir,
    getStatus,
    connectProvider,
    listSessions,
    sendMessage,
    disconnectSession,
    registerProvider,
    dispose,
  };
}

const readJsonDefault = (req) => readJsonBodyShared(req, MAX_BODY_BYTES);

/**
 * Mount Browser Web AI HTTP routes onto Exoskeleton's WebServer adapter.
 */
export function mountBrowserWebAiRoutes(webServer, deps = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountBrowserWebAiRoutes requires WebServer.register()");
  }
  const host = deps.host && typeof deps.host.getStatus === "function"
    ? deps.host
    : createBrowserWebAiHost(deps);
  const checkAccess = typeof deps.checkAccess === "function" ? deps.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const readJsonBody = typeof deps.readJsonBody === "function" ? deps.readJsonBody : readJsonDefault;
  const sendJson = typeof deps.sendJson === "function" ? deps.sendJson : sendJsonDefault;

  const reg = (path, method, handler) => webServer.register({
    kind: "exact",
    path,
    auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkAccess(req);
      if (!gate.ok) {
        sendJson(res, gate.status || 403, { ok: false, error: gate.error || "拒绝访问" });
        return;
      }
      if ((req.method || "GET").toUpperCase() !== method) {
        res.setHeader?.("allow", method);
        sendJson(res, 405, { ok: false, error: `仅支持 ${method}` });
        return;
      }
      await handler(req, res);
    },
  });

  const disposers = [
    reg("/api/exoskeleton/web-ai/status", "GET", async (req, res) => {
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      const cdpPortRaw = sp.get("cdpPort");
      const out = await host.getStatus(cdpPortRaw ? { cdpPort: Number(cdpPortRaw) } : {});
      sendJson(res, 200, out);
    }),
    reg("/api/exoskeleton/web-ai/connect", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      const out = await host.connectProvider(body);
      sendJson(res, out.httpStatus || (out.ok ? 200 : 400), out);
    }),
    reg("/api/exoskeleton/web-ai/send", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      const out = await host.sendMessage(body);
      sendJson(res, out.httpStatus || (out.ok ? 200 : 400), out);
    }),
    reg("/api/exoskeleton/web-ai/disconnect", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      const out = host.disconnectSession(body);
      sendJson(res, out.httpStatus || (out.ok ? 200 : 400), out);
    }),
  ];

  return {
    host,
    getStatus: host.getStatus,
    connectProvider: host.connectProvider,
    listSessions: host.listSessions,
    sendMessage: host.sendMessage,
    disconnectSession: host.disconnectSession,
    registerProvider: host.registerProvider,
    dispose() {
      while (disposers.length) {
        try { disposers.pop()?.(); } catch { /* ignore */ }
      }
      host.dispose();
    },
  };
}
