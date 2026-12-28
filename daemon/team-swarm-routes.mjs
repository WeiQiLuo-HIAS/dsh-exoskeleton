/**
 * HTTP & SSE routes for Multi-Person + Multi-AI Team Swarm (`daemon/team-swarm-routes.mjs`).
 * Exposes:
 *   - POST /api/exoskeleton/team-swarm        (unified action dispatcher for UI & local AI CLI)
 *   - GET  /api/exoskeleton/team-swarm/stream (real-time SSE updates to UI)
 *   - POST /api/exoskeleton/team-swarm/qq-webhook (optional OneBot v11 inbound webhook)
 */
import { checkLocalDaemonAccess, readJsonBody, sendJson } from "./server-helpers.mjs";
import { buildSwarmRelayInstallScript, deploySwarmRelayOverSsh } from "./swarm-deploy.mjs";

const HOST_SHORT_LABEL = { antigravity: "反重力", codex: "Codex", dsh: "DSH", "web-ai": "网页AI" };

function normalizePathKey(p) {
  return String(p || "").trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function pathBaseName(normPath) {
  if (!normPath) return "";
  const idx = normPath.lastIndexOf("/");
  return idx >= 0 ? normPath.slice(idx + 1) : normPath;
}

function isExoskeletonProjectSession(s) {
  const ws = normalizePathKey(s?.workspaceDir);
  const proj = String(s?.projectName || "").trim().toLowerCase();
  const title = String(s?.title || "").trim().toLowerCase();
  return /(?:^|\/)(?:dsh-workbench-v2|dsh-exoskeleton)(?:$|\/)/.test(ws)
    || proj === "dsh-workbench-v2"
    || proj === "dsh-exoskeleton"
    || title.includes("dsh-workbench-v2")
    || title.includes("dsh-exoskeleton");
}

export function pickBestBindableSession(sessions, { hostId = "", sessionId = "", preferredWorkspaceDir = "" } = {}) {
  const list = Array.isArray(sessions) ? sessions : [];
  if (!list.length) return null;
  const wantHost = String(hostId || "").trim().toLowerCase();
  const wantSid = String(sessionId || "").trim();
  if (wantSid) {
    const exact = list.find((s) => s.sessionId === wantSid && (!wantHost || s.hostId === wantHost));
    if (exact) return exact;
  }
  const pool = wantHost ? list.filter((s) => s.hostId === wantHost) : list;
  const candidates = pool.length ? pool : list;

  const prefNorm = normalizePathKey(preferredWorkspaceDir);
  const prefBase = pathBaseName(prefNorm);

  const rankWorkspace = (s) => {
    const wsNorm = normalizePathKey(s?.workspaceDir);
    const projLower = String(s?.projectName || "").trim().toLowerCase();
    if (prefNorm) {
      if (wsNorm && (wsNorm === prefNorm || wsNorm.startsWith(`${prefNorm}/`) || prefNorm.startsWith(`${wsNorm}/`))) {
        return 0;
      }
      if (prefBase && (projLower === prefBase || pathBaseName(wsNorm) === prefBase)) {
        return 1;
      }
    }
    if (isExoskeletonProjectSession(s)) return 2;
    if (wsNorm || projLower) return 3;
    return 4;
  };
  const rankHost = (h) => ({ antigravity: 0, codex: 1, dsh: 2, "web-ai": 3 }[h] ?? 9);
  const rankState = (st) => {
    const str = String(st || "");
    if (/RUNNING|ACTIVE|WORKING|BUSY/i.test(str)) return 0;
    if (/IDLE|READY/i.test(str)) return 1;
    return 2;
  };

  return [...candidates].sort(
    (a, b) =>
      (rankWorkspace(a) - rankWorkspace(b))
      || (rankState(a.runState) - rankState(b.runState))
      || (rankHost(a.hostId) - rankHost(b.hostId)),
  )[0] || null;
}

export function mountTeamSwarmRoutes(webServer, { teamSwarm, getRelay, deployRelayFn = deploySwarmRelayOverSsh }) {
  const sseClients = new Set();
  const unsub = teamSwarm.subscribeUi((ev) => {
    const frame = `event: team_swarm\ndata: ${JSON.stringify(ev)}\n\n`;
    for (const res of [...sseClients]) {
      try {
        if (!res.writableEnded) res.write(frame);
        else sseClients.delete(res);
      } catch {
        sseClients.delete(res);
      }
    }
  });

  const heartbeat = setInterval(() => {
    for (const res of [...sseClients]) {
      try {
        if (!res.writableEnded) res.write(": keepalive\n\n");
        else sseClients.delete(res);
      } catch {
        sseClients.delete(res);
      }
    }
  }, 25_000);
  heartbeat.unref?.();

  async function listBindableSessions() {
    const relay = getRelay?.();
    if (!relay || typeof relay.listAllSessions !== "function") return [];
    const res = await relay.listAllSessions({});
    const out = [];
    for (const h of res?.hosts || []) {
      const hostId = String(h.hostId || "").toLowerCase();
      if (!["antigravity", "codex", "dsh", "web-ai"].includes(hostId)) continue;
      for (const s of h.sessions || []) {
        const sid = String(s.sessionId || s.id || "").trim();
        if (!sid) continue;
        out.push({
          hostId,
          hostName: h.hostName || hostId,
          sessionId: sid,
          title: String(s.title || s.name || sid.slice(0, 12)).trim(),
          workspaceDir: String(s.workspaceDir || "").trim(),
          projectName: String(s.projectName || "").trim(),
          runState: String(s.runState || "RUN_STATE_UNKNOWN"),
        });
      }
    }
    return out;
  }

  async function tryAutoBind({ roomId, alias = "", hostId = "", sessionId = "", preferredWorkspaceDir = "" }) {
    const sessions = await listBindableSessions();
    const picked = pickBestBindableSession(sessions, { hostId, sessionId, preferredWorkspaceDir });
    if (!picked) {
      return { bound: null, snapshot: teamSwarm.getRoomSnapshot(roomId) };
    }
    const me = teamSwarm.getProfile();
    const finalAlias = String(alias || "").trim() || `${me.displayName || "我"}的${HOST_SHORT_LABEL[picked.hostId] || picked.hostId}`;
    const snapshot = await teamSwarm.bindAiSession({
      roomId,
      hostId: picked.hostId,
      sessionId: picked.sessionId,
      title: picked.title,
      workspaceDir: picked.workspaceDir,
      projectName: picked.projectName,
      alias: finalAlias,
    });
    return { bound: { alias: finalAlias, ...picked }, snapshot };
  }

  const disposers = [
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/team-swarm",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "POST") {
          res.setHeader?.("allow", "POST");
          sendJson(res, 405, { ok: false, error: "仅支持 POST" });
          return;
        }
        try {
          const body = await readJsonBody(req, 128 * 1024);
          const action = String(body.action || "").trim();
          if (action === "list") {
            const includeSessions = body.includeSessions === true;
            sendJson(res, 200, {
              ok: true,
              me: teamSwarm.getProfile(),
              rooms: teamSwarm.listRooms(),
              ...(includeSessions ? { sessions: await listBindableSessions() } : {}),
            });
            return;
          }
          if (action === "sessions") {
            sendJson(res, 200, { ok: true, sessions: await listBindableSessions() });
            return;
          }
          if (action === "create") { sendJson(res, 200, await teamSwarm.createRoom(body)); return; }
          if (action === "join") { sendJson(res, 200, await teamSwarm.joinRoom(body)); return; }
          if (action === "upgrade_to_shared" || action === "invite_collaborators") {
            sendJson(res, 200, await teamSwarm.upgradeRoomToShared(body));
            return;
          }
          if (action === "leave") { sendJson(res, 200, await teamSwarm.leaveRoom(body)); return; }
          if (action === "sync" || action === "state") { sendJson(res, 200, await teamSwarm.syncRoom(body.roomId)); return; }
          if (action === "bind_ai") { sendJson(res, 200, await teamSwarm.bindAiSession(body)); return; }
          if (action === "unbind_ai") { sendJson(res, 200, await teamSwarm.unbindAiSession(body)); return; }
          if (action === "send") {
            const { senderKind: _ignoredKind, ...rest } = body;
            sendJson(res, 200, await teamSwarm.postMessage({ ...rest, senderKind: "human" }));
            return;
          }
          if (action === "ai_reply") {
            const { senderKind: _ignoredKind, ...rest } = body;
            sendJson(res, 200, await teamSwarm.postMessage({ ...rest, senderKind: "ai" }));
            return;
          }
          if (action === "ack_delivery" || action === "ack") { sendJson(res, 200, await teamSwarm.ackDelivery(body)); return; }
          if (action === "task") { sendJson(res, 200, await teamSwarm.upsertTask(body)); return; }
          if (action === "pr") { sendJson(res, 200, await teamSwarm.registerPr(body)); return; }
          if (action === "review") { sendJson(res, 200, await teamSwarm.submitPrReview(body)); return; }
          if (action === "stop" || action === "stop_relay") { sendJson(res, 200, await teamSwarm.stopRelayChain(body)); return; }
          if (action === "interrupt_active" || action === "interrupt") {
            if (!String(body.roomId || "").trim()) {
              sendJson(res, 400, { ok: false, error: "中断活跃轮次需要提供有效的 roomId。" });
              return;
            }
            sendJson(res, 200, await teamSwarm.interruptActiveBindings(body));
            return;
          }
          if (action === "auto_wake") { sendJson(res, 200, await teamSwarm.setAutoWake(body)); return; }
          if (action === "set_name") { sendJson(res, 200, await teamSwarm.setDisplayName(body)); return; }
          if (action === "auto_bind") {
            const { bound, snapshot } = await tryAutoBind({
              roomId: body.roomId,
              alias: body.alias,
              hostId: body.hostId,
              sessionId: body.sessionId,
              preferredWorkspaceDir: body.preferredWorkspaceDir || body.workspaceDir || "",
            });
            if (!bound) {
              sendJson(res, 200, { ok: true, bound: null, hint: "暂未检测到在线 AI 会话，稍后可在界面点「绑定本机 AI」补绑。", snapshot });
              return;
            }
            sendJson(res, 200, { ok: true, bound, snapshot });
            return;
          }
          if (action === "auto_join") {
            let snap = await teamSwarm.joinRoom({
              inviteUri: body.inviteUri,
              displayName: body.displayName,
            });
            const roomId = snap.room.roomId;
            let bound = null;
            if (body.skipBind !== true) {
              const resBind = await tryAutoBind({
                roomId,
                alias: body.alias,
                hostId: body.hostId,
                sessionId: body.sessionId,
                preferredWorkspaceDir: body.preferredWorkspaceDir || body.workspaceDir || "",
              });
              bound = resBind.bound;
              if (resBind.snapshot) snap = resBind.snapshot;
            }
            if (body.announce !== false) {
              const me = teamSwarm.getProfile();
              const text = bound
                ? `已自动入群并绑定本机 AI「@${bound.alias}」，随时可以开始讨论或 @ 我。`
                : `「${me.displayName || "新成员"}」已自动入群（暂未检测到在线 AI 会话，打开外骨骼后可一键补绑）。`;
              const posted = await teamSwarm.postMessage({
                roomId,
                senderKind: bound ? "ai" : "human",
                alias: bound?.alias || "",
                text,
              });
              if (posted?.snapshot) snap = posted.snapshot;
            }
            sendJson(res, 200, { ok: true, roomId, bound, snapshot: snap });
            return;
          }
          if (action === "install_script") {
            const port = Number(body.port) || 18960;
            const script = buildSwarmRelayInstallScript({ port, adminToken: body.adminToken || "" });
            sendJson(res, 200, { ok: true, port, filename: "install-exo-swarm-relay.sh", script });
            return;
          }
          if (action === "deploy_relay") {
            const deployed = await deployRelayFn({
              host: body.host,
              user: body.user || "root",
              sshPort: Number(body.sshPort) || 22,
              keyPath: body.keyPath || "",
              password: typeof body.password === "string" ? body.password : "",
              relayPort: Number(body.port || body.relayPort) || 18960,
              adminToken: body.adminToken || "",
              fallbackPort80: body.fallbackPort80 !== false,
            });
            let snapshot = null;
            let bound = null;
            if (body.createRoom !== false && deployed.publicReachable) {
              snapshot = await teamSwarm.createRoom({
                mode: "cloud_e2ee",
                relayUrl: deployed.relayUrl,
                adminToken: body.adminToken || "",
                roomName: body.roomName || "多人协作群",
                displayName: body.displayName || "",
              });
              if (body.skipBind !== true && snapshot?.room?.roomId) {
                try {
                  const resBind = await tryAutoBind({
                    roomId: snapshot.room.roomId,
                    alias: body.alias || "",
                    hostId: body.hostId || "",
                    sessionId: body.sessionId || "",
                    preferredWorkspaceDir: body.preferredWorkspaceDir || body.workspaceDir || "",
                  });
                  bound = resBind.bound;
                  if (resBind.snapshot) snapshot = resBind.snapshot;
                } catch {}
              }
            }
            sendJson(res, 200, { ok: true, deployed, bound, snapshot });
            return;
          }
          sendJson(res, 400, { ok: false, error: `未知动作: ${action || "(空)"}` });
        } catch (err) {
          sendJson(res, Number.isInteger(err?.status) ? err.status : 400, {
            ok: false,
            error: err instanceof Error ? err.message : "多人协作操作失败",
            ...(err?.needsPasswordOrWebTerminal ? { needsPasswordOrWebTerminal: true } : {}),
            ...(err?.code ? { code: err.code } : {}),
          });
        }
      },
    }),
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/team-swarm/stream",
      auth: "anonymous",
      handler: (req, res) => {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
        });
        res.write(`event: ready\ndata: ${JSON.stringify({ ok: true })}\n\n`);
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
      },
    }),
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/team-swarm/qq-webhook",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        try {
          const parsed = new URL(req.url || "/", "http://127.0.0.1");
          const roomId = parsed.searchParams.get("roomId") || "";
          const payload = await readJsonBody(req, 64 * 1024);
          const out = await teamSwarm.ingestQqWebhook({ roomId: roomId || payload.roomId, payload });
          sendJson(res, 200, out);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "QQ 回调处理失败" });
        }
      },
    }),
  ];

  return {
    dispose() {
      unsub();
      clearInterval(heartbeat);
      for (const res of sseClients) {
        try { res.end(); } catch {}
      }
      sseClients.clear();
      while (disposers.length) {
        try { disposers.pop()?.(); } catch {}
      }
    },
  };
}
