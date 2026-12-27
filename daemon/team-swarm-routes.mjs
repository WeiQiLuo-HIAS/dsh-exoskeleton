/**
 * HTTP & SSE routes for Multi-Person + Multi-AI Team Swarm (`daemon/team-swarm-routes.mjs`).
 * Exposes:
 *   - POST /api/exoskeleton/team-swarm        (unified action dispatcher for UI & local AI CLI)
 *   - GET  /api/exoskeleton/team-swarm/stream (real-time SSE updates to UI)
 *   - POST /api/exoskeleton/team-swarm/qq-webhook (optional OneBot v11 inbound webhook)
 */
import { checkLocalDaemonAccess, readJsonBody, sendJson } from "./server-helpers.mjs";

export function mountTeamSwarmRoutes(webServer, { teamSwarm, getRelay }) {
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
            sendJson(res, 200, {
              ok: true,
              me: teamSwarm.getProfile(),
              rooms: teamSwarm.listRooms(),
              sessions: await listBindableSessions(),
            });
            return;
          }
          if (action === "sessions") {
            sendJson(res, 200, { ok: true, sessions: await listBindableSessions() });
            return;
          }
          if (action === "create") { sendJson(res, 200, await teamSwarm.createRoom(body)); return; }
          if (action === "join") { sendJson(res, 200, await teamSwarm.joinRoom(body)); return; }
          if (action === "leave") { sendJson(res, 200, await teamSwarm.leaveRoom(body)); return; }
          if (action === "sync" || action === "state") { sendJson(res, 200, await teamSwarm.syncRoom(body.roomId)); return; }
          if (action === "bind_ai") { sendJson(res, 200, await teamSwarm.bindAiSession(body)); return; }
          if (action === "unbind_ai") { sendJson(res, 200, await teamSwarm.unbindAiSession(body)); return; }
          if (action === "send") { sendJson(res, 200, await teamSwarm.postMessage({ ...body, senderKind: "human" })); return; }
          if (action === "ai_reply") { sendJson(res, 200, await teamSwarm.postMessage({ ...body, senderKind: "ai" })); return; }
          if (action === "task") { sendJson(res, 200, await teamSwarm.upsertTask(body)); return; }
          if (action === "pr") { sendJson(res, 200, await teamSwarm.registerPr(body)); return; }
          if (action === "review") { sendJson(res, 200, await teamSwarm.submitPrReview(body)); return; }
          if (action === "stop") { sendJson(res, 200, await teamSwarm.stopRelayChain(body)); return; }
          if (action === "auto_wake") { sendJson(res, 200, await teamSwarm.setAutoWake(body)); return; }
          if (action === "set_name") { sendJson(res, 200, await teamSwarm.setDisplayName(body)); return; }
          sendJson(res, 400, { ok: false, error: `未知动作: ${action || "(空)"}` });
        } catch (err) {
          sendJson(res, Number.isInteger(err?.status) ? err.status : 400, {
            ok: false,
            error: err instanceof Error ? err.message : "多人协作操作失败",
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
