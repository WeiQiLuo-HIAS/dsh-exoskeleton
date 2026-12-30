import { lstatSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { projectDirections } from "../core/participant-review/directions.mjs";
import { readTicketSource } from "../core/participant-review/ticket.mjs";
import { cards, query, root, same } from "../organs/team/common.mjs";
import { readProjectBoard } from "../organs/team/project-read.mjs";
import { readTicket } from "../organs/team/resume.mjs";

const failure = (status, reason, error) => ({ ok: false, status, reason, error });
const changed = () => failure(409, "ticket_conflict", "工单原件与项目看板不一致，请刷新后重试。");

function explicitPath(value) {
  if (typeof value !== "string" || value !== value.trim() || !isAbsolute(value) ||
      /[\x00-\x1f]/.test(value) || value.split(/[\\/]/).includes("..")) return false;
  // On Windows, isAbsolute also accepts a path relative to the current drive.
  return process.platform !== "win32" || /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(value);
}

// The board reads metadata while listing cards. Check the addressed ticket's
// path before that read as well as its documents before exposing any content.
function plainPath(path, directory = false) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) {
    throw new Error("unsafe ticket path");
  }
  return true;
}

function checkPaths(ws, ticketId) {
  const base = join(ws, ".workbench");
  const tickets = join(base, "tickets");
  if (!plainPath(base, true) || !plainPath(tickets, true)) return;
  for (const column of ["backlog", "in-progress", "in-review", "done"]) {
    const dir = join(tickets, column, ticketId);
    if (plainPath(join(tickets, column), true) && plainPath(dir, true)) {
      for (const file of ["meta.json", "ticket.md", "usage-guide.md", "review.md"]) {
        plainPath(join(dir, file));
      }
    }
  }
}

const optionalText = value => typeof value === "string" && value.trim() ? value : null;

function projectDetail(detail, board, team) {
  const { meta, ticketId, column, ticketMd, usageGuideMd, reviewMd, directionCurrent, stale } = detail;
  const deliveryVersion = optionalText(meta.deliveryVersion);
  let reviewState = detail.reviewState;
  // Keep the old ticket verbatim. Show the chapter's most recent decision
  // alongside it, without attributing an inherited change to this decision.
  if (deliveryVersion && directionCurrent === false && meta.nodeId) {
    const chapter = board.blueprint.nodes.find(node => node.id === meta.nodeId);
    const last = team.events.findLast(e => e.data.team.action === "direction" && e.data.team.nodeId === meta.nodeId);
    const decision = last?.data.team;
    reviewState = {
      ...reviewState, chapterSummary: optionalText(chapter?.summary),
      currentDirection: decision ? {
        key: optionalText(decision.key), summary: optionalText(decision.summary),
        quote: optionalText(decision.quote), at: last.recordedAt,
      } : null,
    };
  }
  // Early tickets were closed before version binding existed. Preserve their
  // reports as history without parsing prose into a verdict or a current pass.
  if (column === "done" && !deliveryVersion) {
    const historical = !!reviewMd?.trim() || reviewState.historical;
    reviewState = {
      ...reviewState, deliveryVersion, historical, verifiedPass: false,
      state: historical ? "historical" : "no_record",
      label: historical ? "历史验收记录，未绑定交付版本" : "已结单，未找到验收记录",
    };
  }
  return {
    ticketId, title: optionalText(meta.title), column,
    nodeId: optionalText(meta.nodeId), roleId: optionalText(meta.roleId),
    actor: optionalText(meta.actor), held: meta.held === true, createdAt: optionalText(meta.createdAt),
    deliveryVersion, deliveredBy: optionalText(meta.deliveredBy), deliveredAt: optionalText(meta.deliveredAt),
    deliverables: Array.isArray(meta.deliverables) ? meta.deliverables.filter(p => typeof p === "string") : [],
    ticketMd, usageGuideMd, reviewMd, reviewState, directionCurrent, stale,
    reworkCount: meta.reworkCount ?? 0,
  };
}

/** Resolve only an already mounted project. Never use session or active-project defaults. */
export async function readTicketDetail({ pool, workspace, workspaceDir, ticketId } = {}) {
  if (!explicitPath(workspace)) return failure(400, "invalid_workspace", "请提供项目的完整绝对路径。");
  // The desktop app appends its current project to scoped GETs. It may
  // confirm the explicit target, but may never override it.
  if (workspaceDir !== undefined && (!explicitPath(workspaceDir) || !same(workspace, workspaceDir))) {
    return failure(400, "conflicting_workspace", "请核对工单所属项目，两个项目目录不一致。");
  }
  if (typeof ticketId !== "string" || ticketId.length > 120 || !/^T-\d{4,}$/.test(ticketId)) {
    return failure(400, "invalid_ticket_id", "请提供有效工单号，如 T-0001。");
  }
  let kernel, ws;
  try {
    // resolveEntry can create a project. Use only the canonical mounted name,
    // without yielding between lookup and resolution.
    const matches = pool.listWorkspaces().filter(dir => same(dir, workspace));
    if (!matches.length) return failure(404, "workspace_not_mounted", "项目尚未挂载。");
    if (matches.length !== 1) return failure(409, "ambiguous_workspace", "无法唯一定位项目。");
    ws = matches[0];
    const entry = pool.resolveEntry({ workspaceDir: ws });
    if (!same(entry?.workspaceDir, ws)) return failure(409, "workspace_mismatch", "项目已切换，请刷新。");
    kernel = entry.loader.getKernel();
    if (!kernel || (kernel.workspaceDir && !same(kernel.workspaceDir, ws))) {
      return failure(503, "workspace_not_ready", "项目尚未就绪，请稍后再试。");
    }
  } catch {
    return failure(503, "workspace_not_ready", "暂时无法读取已挂载项目。");
  }
  try {
    checkPaths(ws, ticketId);
  } catch {
    return failure(409, "unsafe_ticket_path", "工单路径无法安全读取，请核对项目原件。");
  }

  let board, events;
  try {
    board = readProjectBoard(kernel, ws);
    const timeline = kernel.getChassis().timeline;
    events = timeline.readView?.() ?? timeline.readAll();
    if (!board.tickets?.columns || !Array.isArray(board.blueprint?.nodes) || !Array.isArray(events)) {
      throw new Error("incomplete project state");
    }
  } catch {
    return failure(503, "board_unavailable", "暂时无法读取项目看板、蓝图或时间线。");
  }
  try {
    const matches = cards(board).filter(card => card.ticketId === ticketId);
    if (!matches.length) return failure(404, "ticket_not_found", "当前项目没有这张工单。");
    if (matches.length !== 1) return changed();
    const { column } = matches[0];
    const dir = join(ws, ".workbench", "tickets", column, ticketId);
    // Reuse the kernel's source reader and project-team's complete validity
    // check. Supply just this document locally, never re-enter the HTTP route.
    const api = url => {
      if (url !== root + "/ticket" + query(board.workspaceDir) + "&ticketId=" + ticketId) {
        throw new Error("unexpected ticket request");
      }
      return readTicketSource(dir, ticketId, column);
    };
    // Reconstructable receipts may be evaluated, never persisted by a GET.
    api.timeline = { readAll: () => events };
    api.team = projectDirections(events);
    return { ok: true, ticket: projectDetail(await readTicket(api, board, ticketId), board, api.team) };
  } catch {
    return changed();
  }
}
