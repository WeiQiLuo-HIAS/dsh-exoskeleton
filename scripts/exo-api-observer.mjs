#!/usr/bin/env node
/**
 * Exoskeleton Open API Observer CLI (`scripts/exo-api-observer.mjs`).
 *
 * Zero-dependency pure Node ESM CLI talking to the local Exoskeleton daemon
 * (default `http://127.0.0.1:18956`, override via `--origin` or `EXO_ORIGIN`).
 * All commands emit clean UTF-8 JSON to stdout.
 */
import http from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ORIGIN = "http://127.0.0.1:18956";

const HELP_TEXT = `外骨骼开放式 API 观察员命令行工具 (exo-api-observer)

用法:
  node scripts/exo-api-observer.mjs <子命令> [选项]

全局选项:
  --origin <url>       指定本机外骨骼守护进程地址（默认: ${DEFAULT_ORIGIN}，也可通过环境变量 EXO_ORIGIN 设置）
  --help, -h           显示本帮助信息

子命令:
  status               查询本机 codex.exe 可用状态、配置列表与观察员会话
  profiles             列出全部已保存的 API 观察员配置（密钥已脱敏）
  save                 新建或更新 API 观察员配置
                       选项: --id <id> --name <名称> --api-key <密钥> --base-url <地址>
                             --model <模型> --wire-api <responses|chat>
                             --sandbox <read-only|workspace-write> --role-prompt <人设提示>
  delete               删除指定配置及本地密钥文件（并停止关联观察员）
                       选项: --id <profileId>
  test                 测试 OpenAI / 兼容 API 的 /models 连通性与模型可见性
                       选项: --profile-id <id> | (--api-key <密钥> --base-url <地址>) [--model <模型>]
  launch               启动隔离 CODEX_HOME 的独立 API 观察员会话
                       选项: --profile-id <id> [--workspace-dir <目录>] [--room-id <群标识>]
                             [--title <标题>] [--sandbox <read-only|workspace-write>]
                             [--role-prompt <人设提示>] [--join-notice <入群报到语>]
  send                 向指定观察员会话发送消息
                       选项: --session-id <uuid> --text <消息正文> [--room-id <群标识>]
                             [--wait] [--timeout-ms <毫秒>]
  history              查看指定观察员会话的对话历史
                       选项: --session-id <uuid> [--limit <条数，默认40>]
  stop                 停止观察员常驻进程（加 --remove 同时移除会话记录）
                       选项: --session-id <uuid> [--remove]
  open-api             获取本机外骨骼开放原语自描述目录 (/api/exoskeleton/open-api)

示例:
  node scripts/exo-api-observer.mjs status
  node scripts/exo-api-observer.mjs save --name "代码观察员" --model "gpt-5.4-mini" --api-key "$OPENAI_API_KEY"
  node scripts/exo-api-observer.mjs test --profile-id "prof-xxxx"
  node scripts/exo-api-observer.mjs launch --profile-id "prof-xxxx" --workspace-dir "C:\\proj" --room-id "C:\\proj"
  node scripts/exo-api-observer.mjs send --session-id "<uuid>" --text "请审阅改动" --wait
  node scripts/exo-api-observer.mjs open-api
`;

/**
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  /** @type {string[]} */
  const positional = [];
  /** @type {Record<string, string | boolean>} */
  const flags = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token) continue;
    if (token === "-h" || token === "--help") {
      flags.help = true;
      continue;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq >= 0) {
        const key = token.slice(2, eq).trim();
        const val = token.slice(eq + 1);
        if (key) flags[key] = val;
      } else {
        const key = token.slice(2).trim();
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
      continue;
    }
    positional.push(token);
  }
  return { command: positional[0] || "", positional: positional.slice(1), flags };
}

/**
 * @param {string} rawOrigin
 */
function normalizeLocalOrigin(rawOrigin) {
  const s = (rawOrigin || DEFAULT_ORIGIN).trim().replace(/\/+$/, "");
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`无效的守护进程地址：${s}`);
  }
  if (u.protocol !== "http:") {
    throw new Error("仅支持连接本机 http:// 回环守护进程地址");
  }
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (h !== "127.0.0.1" && h !== "localhost" && h !== "::1") {
    throw new Error(`出于安全约束，仅允许连接本机回环地址，拒绝：${u.hostname}`);
  }
  return u.origin;
}

/**
 * @param {string} origin
 * @param {string} method
 * @param {string} path
 * @param {Record<string, unknown> | undefined} bodyObj
 * @param {number} timeoutMs
 * @returns {Promise<{ status: number; data: Record<string, unknown> }>}
 */
function requestJson(origin, method, path, bodyObj = undefined, timeoutMs = 60_000) {
  return new Promise((resolveReq, rejectReq) => {
    const u = new URL(`${origin}${path}`);
    const bodyBuf = bodyObj !== undefined ? Buffer.from(JSON.stringify(bodyObj), "utf8") : null;
    let settled = false;
    /** @param {Error | null} err @param {{ status: number; data: Record<string, unknown> } | undefined} val */
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) rejectReq(err);
      else if (val) resolveReq(val);
    };

    const req = http.request(
      {
        hostname: u.hostname.replace(/^\[|\]$/g, ""),
        port: Number(u.port) || 80,
        path: `${u.pathname}${u.search}`,
        method,
        headers: {
          accept: "application/json",
          ...(bodyBuf
            ? {
                "content-type": "application/json; charset=utf-8",
                "content-length": String(bodyBuf.byteLength),
              }
            : {}),
        },
        agent: false,
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          text += chunk;
        });
        res.on("end", () => {
          /** @type {Record<string, unknown>} */
          let data = {};
          try {
            const parsed = text.trim() ? JSON.parse(text) : {};
            data = parsed && typeof parsed === "object" && !Array.isArray(parsed)
              ? parsed
              : { value: parsed };
          } catch {
            data = { ok: false, rawText: text };
          }
          finish(null, { status: res.statusCode || 0, data });
        });
      },
    );

    const timer = setTimeout(() => {
      req.destroy();
      finish(new Error(`请求 ${path} 超时 (${timeoutMs}ms)`), undefined);
    }, Math.max(2000, timeoutMs));
    timer.unref?.();

    req.on("error", (err) => finish(err, undefined));
    if (bodyBuf) req.end(bodyBuf);
    else req.end();
  });
}

/**
 * @param {Record<string, string | boolean>} flags
 * @param {...string} names
 */
function strFlag(flags, ...names) {
  for (const name of names) {
    const v = flags[name];
    if (typeof v === "string") return v;
  }
  return undefined;
}

/**
 * @param {string[]} argv
 */
export async function runCli(argv) {
  const { command, positional, flags } = parseArgs(argv);
  if (!command || command === "help" || flags.help === true) {
    return { exitCode: 0, text: HELP_TEXT };
  }

  const rawOrigin = strFlag(flags, "origin") || process.env.EXO_ORIGIN || DEFAULT_ORIGIN;
  const origin = normalizeLocalOrigin(rawOrigin);

  switch (command) {
    case "status": {
      const res = await requestJson(origin, "GET", "/api/exoskeleton/api-observers");
      return { exitCode: res.data.ok === false ? 1 : 0, json: res.data };
    }
    case "profiles": {
      const res = await requestJson(origin, "GET", "/api/exoskeleton/api-observers");
      if (res.data.ok === false) return { exitCode: 1, json: res.data };
      return {
        exitCode: 0,
        json: {
          ok: true,
          codexAvailable: res.data.codexAvailable,
          profiles: Array.isArray(res.data.profiles) ? res.data.profiles : [],
        },
      };
    }
    case "save": {
      /** @type {Record<string, unknown>} */
      const payload = {};
      const id = strFlag(flags, "id", "profile-id");
      const name = strFlag(flags, "name");
      const apiKey = strFlag(flags, "api-key", "apiKey");
      const baseUrl = strFlag(flags, "base-url", "baseUrl");
      const model = strFlag(flags, "model");
      const wireApi = strFlag(flags, "wire-api", "wireApi");
      const sandbox = strFlag(flags, "sandbox");
      const rolePrompt = strFlag(flags, "role-prompt", "rolePrompt");
      if (id !== undefined) payload.id = id;
      if (name !== undefined) payload.name = name;
      if (apiKey !== undefined) payload.apiKey = apiKey;
      if (baseUrl !== undefined) payload.baseUrl = baseUrl;
      if (model !== undefined) payload.model = model;
      if (wireApi !== undefined) payload.wireApi = wireApi;
      if (sandbox !== undefined) payload.sandbox = sandbox;
      if (rolePrompt !== undefined) payload.rolePrompt = rolePrompt;
      const res = await requestJson(origin, "POST", "/api/exoskeleton/api-observers/profiles", payload);
      return { exitCode: res.data.ok === true ? 0 : 1, json: res.data };
    }
    case "delete": {
      const id = strFlag(flags, "id", "profile-id") || positional[0] || "";
      const res = await requestJson(origin, "POST", "/api/exoskeleton/api-observers/profiles/delete", { id });
      return { exitCode: res.data.ok === true ? 0 : 1, json: res.data };
    }
    case "test": {
      /** @type {Record<string, unknown>} */
      const payload = {};
      const profileId = strFlag(flags, "profile-id", "profileId", "id") || positional[0];
      const apiKey = strFlag(flags, "api-key", "apiKey");
      const baseUrl = strFlag(flags, "base-url", "baseUrl");
      const model = strFlag(flags, "model");
      if (profileId) payload.profileId = profileId;
      if (apiKey) payload.apiKey = apiKey;
      if (baseUrl) payload.baseUrl = baseUrl;
      if (model) payload.model = model;
      const res = await requestJson(origin, "POST", "/api/exoskeleton/api-observers/profiles/test", payload, 15_000);
      return { exitCode: res.data.ok === true ? 0 : 1, json: res.data };
    }
    case "launch": {
      /** @type {Record<string, unknown>} */
      const payload = {};
      const profileId = strFlag(flags, "profile-id", "profileId", "id") || positional[0];
      const workspaceDir = strFlag(flags, "workspace-dir", "workspaceDir", "cwd");
      const roomId = strFlag(flags, "room-id", "roomId");
      const title = strFlag(flags, "title");
      const sandbox = strFlag(flags, "sandbox");
      const rolePrompt = strFlag(flags, "role-prompt", "rolePrompt");
      const joinNotice = strFlag(flags, "join-notice", "joinNotice");
      if (profileId) payload.profileId = profileId;
      if (workspaceDir) payload.workspaceDir = workspaceDir;
      if (roomId) payload.roomId = roomId;
      if (title) payload.title = title;
      if (sandbox) payload.sandbox = sandbox;
      if (rolePrompt) payload.rolePrompt = rolePrompt;
      if (joinNotice) payload.joinNotice = joinNotice;
      const res = await requestJson(origin, "POST", "/api/exoskeleton/api-observers/launch", payload, 45_000);
      return { exitCode: res.data.ok === true ? 0 : 1, json: res.data };
    }
    case "send": {
      const sessionId = strFlag(flags, "session-id", "sessionId") || positional[0] || "";
      const text = strFlag(flags, "text", "message") || positional[1] || "";
      const roomId = strFlag(flags, "room-id", "roomId");
      const waitForReply = flags.wait === true || flags["wait-for-reply"] === true || strFlag(flags, "wait") === "true";
      const rawTimeout = Number(strFlag(flags, "timeout-ms", "timeoutMs") || (waitForReply ? 180_000 : 30_000));
      const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 60_000;
      /** @type {Record<string, unknown>} */
      const payload = {
        sessionId,
        text,
        ...(roomId ? { roomId } : {}),
        ...(waitForReply ? { waitForReply: true, timeoutMs } : {}),
      };
      const res = await requestJson(origin, "POST", "/api/exoskeleton/api-observers/send", payload, timeoutMs + 5_000);
      return { exitCode: res.data.ok === true ? 0 : 1, json: res.data };
    }
    case "history": {
      const sessionId = strFlag(flags, "session-id", "sessionId") || positional[0] || "";
      const limit = Number(strFlag(flags, "limit") || 40);
      const q = new URLSearchParams({
        sessionId,
        limit: String(Number.isInteger(limit) && limit > 0 ? limit : 40),
      });
      const res = await requestJson(origin, "GET", `/api/exoskeleton/api-observers/history?${q.toString()}`);
      return { exitCode: res.data.ok === true ? 0 : 1, json: res.data };
    }
    case "stop": {
      const sessionId = strFlag(flags, "session-id", "sessionId") || positional[0] || "";
      const remove = flags.remove === true || strFlag(flags, "remove") === "true";
      const res = await requestJson(origin, "POST", "/api/exoskeleton/api-observers/stop", { sessionId, remove });
      return { exitCode: res.data.ok === true ? 0 : 1, json: res.data };
    }
    case "open-api": {
      const res = await requestJson(origin, "GET", "/api/exoskeleton/open-api");
      return { exitCode: res.data.ok === true ? 0 : 1, json: res.data };
    }
    default:
      return {
        exitCode: 1,
        json: {
          ok: false,
          error: `未知子命令：${command}。请运行 --help 查看支持的子命令。`,
        },
      };
  }
}

function isMain() {
  if (!process.argv[1]) return false;
  const entry = resolve(process.argv[1]);
  const self = resolve(fileURLToPath(import.meta.url));
  return process.platform === "win32" ? entry.toLowerCase() === self.toLowerCase() : entry === self;
}

if (isMain()) {
  runCli(process.argv.slice(2))
    .then((out) => {
      if (out.text !== undefined) {
        process.stdout.write(out.text);
      } else {
        process.stdout.write(`${JSON.stringify(out.json, null, 2)}\n`);
      }
      process.exitCode = out.exitCode;
    })
    .catch((err) => {
      process.stdout.write(`${JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2)}\n`);
      process.exitCode = 1;
    });
}
