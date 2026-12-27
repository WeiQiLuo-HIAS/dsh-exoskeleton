#!/usr/bin/env node
/**
 * One-command Agent-Native Multi-Person Swarm Relay Deployer & Room Bootstrapper
 * (`scripts/deploy-swarm-relay.mjs`).
 *
 * Lets any local AI (Antigravity, Codex, Claude Code, DSH) handle the ENTIRE server setup,
 * public health verification, encrypted room creation, local AI binding, and teammate
 * one-paste AI invite generation in ONE command—so the human never types a single Linux command.
 *
 * Examples:
 *   node scripts/deploy-swarm-relay.mjs --script-only --port 18960
 *   node scripts/deploy-swarm-relay.mjs --host 1.2.3.4 --user root --key ~/.ssh/id_ed25519 \
 *     --room "三人开发群" --me "小明" --ai-alias "小明的助手"
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSwarmRelayInstallScript, deploySwarmRelayOverSsh } from "../daemon/swarm-deploy.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function ensureDaemonRunningIfNeeded() {
  if (process.env.EXOSKELETON_ORIGIN || process.env.EXOSKELETON_URL) return;
  const home = process.env.EXOSKELETON_HOME || join(homedir(), ".exoskeleton");
  const rtPath = join(home, "runtime.json");
  if (existsSync(rtPath)) {
    try {
      const parsed = JSON.parse(readFileSync(rtPath, "utf8").replace(/^\uFEFF/, ""));
      const origin = parsed?.origin || (typeof parsed?.apiBase === "string" ? parsed.apiBase.replace(/\/api\/.*$/, "") : "");
      if (parsed?.pid && origin) {
        process.kill(Number(parsed.pid), 0);
        return;
      }
    } catch {}
  }
  const ensureScript = join(REPO_ROOT, "daemon", "ensure-daemon.mjs");
  if (existsSync(ensureScript)) {
    execFileSync(process.execPath, [ensureScript], {
      cwd: REPO_ROOT,
      stdio: "ignore",
      windowsHide: true,
      timeout: 20_000,
    });
  }
}

function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const t = argv[i];
    if (!t.startsWith("--")) continue;
    const key = t.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      out[key] = true;
    } else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

function resolveDaemonOrigin() {
  const envOrigin = process.env.EXOSKELETON_ORIGIN || process.env.EXOSKELETON_URL || "";
  if (envOrigin.trim()) return envOrigin.trim().replace(/\/+$/, "");
  const home = process.env.EXOSKELETON_HOME || join(homedir(), ".exoskeleton");
  const raw = readFileSync(join(home, "runtime.json"), "utf8").replace(/^\uFEFF/, "");
  const parsed = JSON.parse(raw);
  const origin = parsed?.origin || (typeof parsed?.apiBase === "string" ? parsed.apiBase.replace(/\/api\/.*$/, "") : "");
  if (!origin) throw new Error("未找到运行中的外骨骼中枢（请先运行 node daemon/ensure-daemon.mjs）");
  return String(origin).replace(/\/+$/, "");
}

async function callSwarm(origin, payload) {
  const res = await fetch(`${origin}/api/exoskeleton/team-swarm`, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  if (flags.help) {
    console.log([
      "用法：",
      "  node scripts/deploy-swarm-relay.mjs --script-only [--port 18960] [--admin-token 口令]",
      "  node scripts/deploy-swarm-relay.mjs --host <公网IP> [--user root] [--ssh-port 22] [--key <私钥路径>] [--password <登录密码>]",
      "      [--port 18960] [--room <群名>] [--me <我的称呼>] [--ai-alias <本机AI简称>] [--no-room] [--no-bind]",
    ].join("\n"));
    return;
  }

  const relayPort = Number(flags.port) || 18960;
  if (flags["script-only"]) {
    process.stdout.write(buildSwarmRelayInstallScript({
      port: relayPort,
      adminToken: typeof flags["admin-token"] === "string" ? flags["admin-token"] : "",
    }));
    return;
  }

  if (!flags.host || typeof flags.host !== "string") {
    throw new Error("请传 --host <服务器公网IP或域名>（或传 --script-only 仅输出装机脚本）");
  }

  const deployed = await deploySwarmRelayOverSsh({
    host: flags.host,
    user: typeof flags.user === "string" ? flags.user : "root",
    sshPort: Number(flags["ssh-port"]) || 22,
    keyPath: typeof flags.key === "string" ? flags.key : "",
    password: typeof flags.password === "string" ? flags.password : "",
    relayPort,
    adminToken: typeof flags["admin-token"] === "string" ? flags["admin-token"] : "",
    fallbackPort80: flags["no-port80-fallback"] !== true,
  });

  const result = { ok: true, deployed };

  if (flags["no-room"] !== true && deployed.publicReachable) {
    ensureDaemonRunningIfNeeded();
    const origin = resolveDaemonOrigin();
    const created = await callSwarm(origin, {
      action: "create",
      mode: "cloud_e2ee",
      relayUrl: deployed.relayUrl,
      adminToken: typeof flags["admin-token"] === "string" ? flags["admin-token"] : "",
      roomName: typeof flags.room === "string" && flags.room.trim() ? flags.room.trim() : "多人协作群",
      displayName: typeof flags.me === "string" ? flags.me.trim() : "",
    });
    result.room = created.room;
    result.teammateAiPrompt = created.teammateAiPrompt || "";

    if (flags["no-bind"] !== true) {
      const bound = await callSwarm(origin, {
        action: "auto_bind",
        roomId: created.room.roomId,
        alias: typeof flags["ai-alias"] === "string" ? flags["ai-alias"].trim() : "",
        hostId: typeof flags["host-id"] === "string" ? flags["host-id"].trim() : "",
        sessionId: typeof flags["session-id"] === "string" ? flags["session-id"].trim() : "",
        preferredWorkspaceDir: typeof flags.workspace === "string" && flags.workspace.trim() ? flags.workspace.trim() : process.cwd(),
      });
      if (bound.bound) result.bound = bound.bound;
      if (bound.snapshot?.teammateAiPrompt) result.teammateAiPrompt = bound.snapshot.teammateAiPrompt;
    }
  }

  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
