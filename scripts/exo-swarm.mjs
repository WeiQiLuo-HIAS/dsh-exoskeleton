#!/usr/bin/env node
/**
 * Local AI CLI Helper for Multi-Person Team Swarm (`scripts/exo-swarm.mjs`).
 *
 * Allows any local AI (Antigravity, Codex, DSH, Claude Code, terminal) woken up by an `@` trigger
 * to read room context, post replies back to the shared room, mention another teammate's AI,
 * update a task card, or register a GitHub PR with one clean command.
 *
 * Examples:
 *   node scripts/exo-swarm.mjs list
 *   node scripts/exo-swarm.mjs read --room swarm-abc123
 *   node scripts/exo-swarm.mjs reply --room swarm-abc123 --as "我的助手" --text "我看完本机代码了..." [--mention "队友的Codex"]
 *   node scripts/exo-swarm.mjs pr --room swarm-abc123 --url "https://github.com/o/r/pull/12" --commit abc1234 --summary "已完成"
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function ensureDaemonRunningIfNeeded() {
  if (process.env.EXOSKELETON_ORIGIN || process.env.EXOSKELETON_URL) return;
  const home = process.env.EXOSKELETON_HOME || join(homedir(), ".exoskeleton");
  const rtPath = join(home, "runtime.json");
  if (existsSync(rtPath)) {
    try {
      const parsed = JSON.parse(readFileSync(rtPath, "utf8").replace(/^\uFEFF/, ""));
      if (parsed?.pid) {
        process.kill(Number(parsed.pid), 0);
        return;
      }
    } catch {}
  }
  const ensureScript = join(REPO_ROOT, "daemon", "ensure-daemon.mjs");
  if (existsSync(ensureScript)) {
    execFileSync(process.execPath, [ensureScript], { cwd: REPO_ROOT, stdio: "ignore", windowsHide: true, timeout: 20_000 });
  }
}

function resolveDaemonOrigin() {
  const fromEnv = process.env.EXOSKELETON_ORIGIN || process.env.EXOSKELETON_URL || "";
  if (fromEnv.trim()) return fromEnv.trim().replace(/\/+$/, "");
  const home = process.env.EXOSKELETON_HOME || join(homedir(), ".exoskeleton");
  const raw = readFileSync(join(home, "runtime.json"), "utf8").replace(/^\uFEFF/, "");
  const parsed = JSON.parse(raw);
  const origin = parsed?.origin || (typeof parsed?.apiBase === "string" ? parsed.apiBase.replace(/\/api\/.*$/, "") : "");
  if (!origin) throw new Error("未找到运行中的外骨骼中枢（请先启动外骨骼）");
  return String(origin).replace(/\/+$/, "");
}

export function parseFlags(argv) {
  const flags = { _: [], mentions: [] };
  const BOOL_FLAGS = new Set(["help", "no-bind", "no-announce", "script-only", "json", "auto-bind", "announce"]);
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === "--") {
      flags._.push(...argv.slice(i + 1));
      break;
    }
    if (tok === "-h") {
      flags.help = true;
      continue;
    }
    if (tok === "--mention" && i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
      flags.mentions.push(argv[++i]);
      continue;
    }
    if (tok.startsWith("--") && tok.length > 2) {
      const eqIdx = tok.indexOf("=");
      if (eqIdx > 2) {
        const k = tok.slice(2, eqIdx);
        const v = tok.slice(eqIdx + 1);
        if (k === "mention") flags.mentions.push(v);
        else if (BOOL_FLAGS.has(k)) flags[k] = !/^(false|0|no|off)$/i.test(v.trim());
        else flags[k] = v;
        continue;
      }
      const key = tok.slice(2);
      if (BOOL_FLAGS.has(key)) {
        flags[key] = true;
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
        flags[key] = argv[++i];
      } else {
        flags[key] = true;
      }
    } else {
      flags._.push(tok);
    }
  }
  return flags;
}

async function callSwarm(payload) {
  const origin = resolveDaemonOrigin();
  const res = await fetch(`${origin}/api/exoskeleton/team-swarm`, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || "help";
  const f = parseFlags(args.slice(1));
  if (cmd === "help" || cmd === "--help" || cmd === "-h" || f.help === true) {
    printUsage();
    return;
  }

  if (cmd === "auto-join") {
    if (!f.invite) throw new Error("缺少 --invite <exo-swarm://join?... 邀请链接>");
    ensureDaemonRunningIfNeeded();
    const origin = resolveDaemonOrigin();
    const out = await callSwarm({
      action: "auto_join",
      inviteUri: f.invite,
      displayName: f.me || f.name || "",
      alias: f["ai-alias"] || f.alias || f.as || "",
      hostId: f.host || "",
      sessionId: f.session || "",
      preferredWorkspaceDir: typeof f.workspace === "string" && f.workspace.trim() ? f.workspace.trim() : process.cwd(),
      skipBind: f["no-bind"] === true,
      announce: f["no-announce"] !== true,
    });
    console.log(JSON.stringify({
      ok: true,
      roomId: out.roomId,
      roomName: out.snapshot?.room?.roomName || "",
      bound: out.bound || null,
      openUrl: `${origin}/swarm`,
      teammateAiPrompt: out.snapshot?.teammateAiPrompt || "",
    }, null, 2));
    return;
  }
  if (cmd === "invite-prompt") {
    if (!f.room) throw new Error("缺少 --room <房间号>");
    const out = await callSwarm({ action: "state", roomId: f.room });
    console.log(out.teammateAiPrompt || "");
    return;
  }
  if (cmd === "list") {
    const out = await callSwarm({ action: "list" });
    console.log(JSON.stringify({ me: out.me, rooms: out.rooms }, null, 2));
    return;
  }
  if (cmd === "read") {
    if (!f.room) throw new Error("缺少 --room <房间号>");
    const out = await callSwarm({ action: "sync", roomId: f.room });
    const recent = (out.events || []).filter((e) => ["chat", "ai_reply"].includes(e.kind)).slice(-40);
    console.log(JSON.stringify({ room: out.room.roomName, recent, board: out.board }, null, 2));
    return;
  }
  if (cmd === "reply") {
    if (!f.room || !f.text) throw new Error("缺少 --room 或 --text");
    const out = await callSwarm({
      action: "ai_reply",
      roomId: f.room,
      alias: f.as || f.alias || "本机 AI",
      text: f.text,
      mentions: f.mentions,
    });
    console.log(JSON.stringify({ ok: true, seq: out.event?.seq, eventId: out.event?.eventId }, null, 2));
    return;
  }
  if (cmd === "pr") {
    if (!f.room || !f.url) throw new Error("缺少 --room 或 --url");
    const out = await callSwarm({
      action: "pr",
      roomId: f.room,
      url: f.url,
      title: f.title || "",
      commitSha: f.commit || "",
      reviewer: f.reviewer || "",
      untestedScope: f.untested || "",
      summary: f.summary || "",
      senderKind: "ai",
      asName: f.as || "",
    });
    console.log(JSON.stringify({ ok: true, prs: out.board?.prs?.length || 0 }, null, 2));
    return;
  }
  if (cmd === "task") {
    if (!f.room) throw new Error("缺少 --room");
    const out = await callSwarm({
      action: "task",
      roomId: f.room,
      taskId: f.id || "",
      title: f.title || "",
      owner: f.owner,
      reviewer: f.reviewer,
      branch: f.branch,
      commitSha: f.commit,
      status: f.status,
      note: f.note,
      senderKind: "ai",
      asName: f.as || "",
    });
    console.log(JSON.stringify({ ok: true, tasks: out.board?.tasks?.length || 0 }, null, 2));
    return;
  }
  printUsage();
}

function printUsage() {
  console.log([
    "外骨骼多人协作快捷工具 (scripts/exo-swarm.mjs)：",
    "  node scripts/exo-swarm.mjs auto-join --invite <exo-swarm://...> [--me <我的称呼>] [--ai-alias <本机AI简称>] [--no-bind] [--no-announce]",
    "  node scripts/exo-swarm.mjs invite-prompt --room <房间号>",
    "  node scripts/exo-swarm.mjs list",
    "  node scripts/exo-swarm.mjs read --room <房间号>",
    "  node scripts/exo-swarm.mjs reply --room <房间号> --as <AI别名> --text <内容> [--mention <同伴AI别名>]",
    "  node scripts/exo-swarm.mjs task --room <房间号> --title <标题> [--owner <负责人>] [--reviewer <验收人>] [--status doing|review|done]",
    "  node scripts/exo-swarm.mjs pr --room <房间号> --url <GitHub PR链接> [--commit <提交号>] [--reviewer <验收人>] [--summary <说明>]",
  ].join("\n"));
}

const IS_DIRECT_RUN = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (IS_DIRECT_RUN) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
