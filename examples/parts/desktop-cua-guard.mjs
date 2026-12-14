/**
 * desktop-cua-guard.mjs — 极简热插拔单文件外挂「桌面自动操作礼貌让路」
 *
 * 启用方式（无需编译、无需重启）：
 *   将本文件放入全局或工作区扩展目录即可热启用，在右侧边栏顶部显示三态切换胶囊；删除本文件即 0 残留卸载。
 *
 * 三种极简模式：
 *   - polite（默认：礼貌让路）：最近几秒内你刚动过鼠标键盘时，礼貌暂停 AI 自动操作桌面。
 *   - paused（手动暂停）：手动暂停全部桌面自动操作，直到你点恢复。
 *   - unattended（离桌值守）：离桌期间让 AI 连续自动操作桌面，不因偶发晃动暂停。
 */
const VALID_MODES = new Set(["polite", "paused", "unattended"]);
const CUA_TOOLS = new Set(["cua", "cua_run_code"]);

async function readJsonBody(req) {
  if (req && req.body !== undefined) {
    if (typeof req.body === "string") return req.body.trim() ? JSON.parse(req.body) : {};
    return req.body && typeof req.body === "object" ? req.body : {};
  }
  let text = "";
  if (req && typeof req[Symbol.asyncIterator] === "function") {
    for await (const chunk of req) {
      text += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    }
  }
  return text.trim() ? JSON.parse(text) : {};
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader?.("content-type", "application/json; charset=utf-8");
  res.setHeader?.("cache-control", "no-store");
  res.end?.(JSON.stringify(body));
}

export default {
  id: "desktop-cua-guard",
  name: "桌面自动操作让路",
  summary: "检测到你在用电脑时自动礼貌暂停 AI 的桌面操作，支持礼貌让路 / 已暂停 / 离桌值守三态切换。",

  mount(chassis, env) {
    const cfg = (env && env.config) || {};
    let mode = VALID_MODES.has(cfg.cuaGuardMode) ? cfg.cuaGuardMode : "polite";
    let quietMs = typeof cfg.cuaQuietMs === "number" && cfg.cuaQuietMs > 0 ? cfg.cuaQuietMs : 15_000;
    let lastHumanAt = 0;
    let lastOp = null;

    const snapshot = () => {
      const pausedByHuman = mode === "polite" && lastHumanAt > 0 && Date.now() - lastHumanAt < quietMs;
      return { mode, quietMs, lastHumanAt, lastOp, pausedByHuman };
    };

    const emitChanged = () => {
      try { chassis.emit("cua.guard.changed", snapshot()); } catch { /* ignore */ }
    };

    const applyUpdate = (input = {}) => {
      if (input.quietMs !== undefined) {
        const n = Number(input.quietMs);
        if (!Number.isFinite(n) || n < 500 || n > 600_000) {
          throw new Error("quietMs 必须为 500~600000 之间的毫秒数");
        }
        quietMs = Math.round(n);
      }
      if (input.mode !== undefined) {
        const next = String(input.mode).trim();
        if (!VALID_MODES.has(next)) {
          throw new Error(`不支持的模式 "${next}"，仅支持 polite / paused / unattended`);
        }
        mode = next;
        if (next === "unattended") lastHumanAt = 0;
      }
      if (input.resume === true) {
        if (mode === "paused") mode = "polite";
        lastHumanAt = 0;
      }
      emitChanged();
      return snapshot();
    };

    chassis.on("cua.activity", (ev) => {
      const at = Number(ev && ev.at);
      lastHumanAt = Number.isFinite(at) && at > 0 ? at : Date.now();
      emitChanged();
    });

    chassis.on("cua.operation", (ev) => {
      const at = Number(ev && ev.at);
      lastOp = {
        sessionId: ev?.sessionId ?? null,
        method: ev?.method ?? null,
        appName: ev?.appName ?? null,
        at: Number.isFinite(at) && at > 0 ? at : Date.now(),
      };
    });

    chassis.registerToolGuard?.(({ toolName }) => {
      if (!CUA_TOOLS.has(String(toolName || ""))) return;
      if (mode === "unattended") return { allow: true };
      if (mode === "paused") {
        return {
          allow: false,
          rule: "cua-guard",
          mode: "deny",
          reason: "【桌面礼貌让路】用户已手动暂停桌面自动操作，请等待恢复，或先处理不需要操作桌面的步骤。",
        };
      }
      const elapsed = Date.now() - lastHumanAt;
      if (lastHumanAt > 0 && elapsed < quietMs) {
        const waitSec = Math.max(1, Math.ceil((quietMs - elapsed) / 1000));
        return {
          allow: false,
          rule: "cua-guard",
          mode: "deny",
          reason: `【桌面礼貌让路】检测到用户刚操作过电脑桌面，约 ${waitSec} 秒后自动恢复；请稍等或先处理无需操作桌面的步骤。`,
        };
      }
      return { allow: true };
    });

    chassis.registerTool({
      name: "wb_cua_guard",
      description: "查看或切换「桌面自动操作」模式：礼貌让路 / 手动暂停 / 离桌值守。",
      roles: ["coordinator", "worker", "qa"],
      parameters: {
        action: { type: "string", description: '动作："status"（查看当前状态）或 "set_mode"（切换模式或恢复）。', required: true },
        mode: { type: "string", description: '目标模式："polite"（礼貌让路）| "paused"（已暂停）| "unattended"（离桌值守）。' },
        resume: { type: "boolean", description: "设为 true 立即解除暂停并恢复放行。" },
        quietMs: { type: "number", description: "可选：检测到你操作电脑后礼貌等待的毫秒数（默认 15000）。" },
      },
      async execute(args) {
        const action = String(args?.action || "status").trim();
        if (action === "status") return { ok: true, ...snapshot() };
        if (action === "set_mode") return { ok: true, ...applyUpdate(args) };
        throw new Error(`不支持的 wb_cua_guard 动作 "${action}"，仅支持 status 或 set_mode`);
      },
    });

    chassis.registerRoute?.("/cua-guard", async ({ req, res }) => {
      const method = String(req?.method || "GET").toUpperCase();
      if (method === "GET") {
        sendJson(res, 200, { ok: true, ...snapshot() });
        return;
      }
      if (method === "POST") {
        try {
          const body = await readJsonBody(req);
          sendJson(res, 200, { ok: true, ...applyUpdate(body) });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }
      res.setHeader?.("allow", "GET, POST");
      sendJson(res, 405, { ok: false, error: `Method ${method} not allowed` });
    });

    chassis.contributeState?.("cuaGuard", snapshot);
  },
};
