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
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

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

function parseFlags(argv) {
  const flags = { _: [], mentions: [] };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok === "--mention" && argv[i + 1]) {
      flags.mentions.push(argv[++i]);
    } else if (tok.startsWith("--") && i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
      flags[tok.slice(2)] = argv[++i];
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
  console.log([
    "外骨骼多人协作快捷工具 (scripts/exo-swarm.mjs)：",
    "  node scripts/exo-swarm.mjs list",
    "  node scripts/exo-swarm.mjs read --room <房间号>",
    "  node scripts/exo-swarm.mjs reply --room <房间号> --as <AI别名> --text <内容> [--mention <同伴AI别名>]",
    "  node scripts/exo-swarm.mjs task --room <房间号> --title <标题> [--owner <负责人>] [--reviewer <验收人>] [--status doing|review|done]",
    "  node scripts/exo-swarm.mjs pr --room <房间号> --url <GitHub PR链接> [--commit <提交号>] [--reviewer <验收人>] [--summary <说明>]",
  ].join("\n"));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
