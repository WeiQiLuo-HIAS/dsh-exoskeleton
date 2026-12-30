import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { digest } from "./values.mjs";

// Ticket references were computed from the public detail response. Preserve
// both the fallback field order and its exact clipping and missing-file rules.
const MAX_DOC_CHARS = 65_536;
function readClipped(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    const raw = readFileSync(filePath, "utf8");
    return raw.length <= MAX_DOC_CHARS ? raw : `${raw.slice(0, MAX_DOC_CHARS)}\n\n…（已截断，完整内容见磁盘文件）`;
  } catch {
    return null;
  }
}

export function readTicketMeta(dir, ticketId, ticketPath) {
  const fallback = { ticketId, nodeId: "", title: ticketId, roleId: "", actor: "", createdAt: "", ticketPath };
  try {
    return { ...fallback, ...JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")) };
  } catch {
    return fallback;
  }
}

export function readTicketSource(dir, ticketId, column) {
  return {
    ticketId, column,
    meta: readTicketMeta(dir, ticketId, `.workbench/tickets/${column}/${ticketId}/ticket.md`),
    ticketMd: readClipped(join(dir, "ticket.md")),
    usageGuideMd: readClipped(join(dir, "usage-guide.md")),
    reviewMd: readClipped(join(dir, "review.md")),
  };
}

export function ticketReference(workspaceDir, { column, meta, ticketMd, usageGuideMd, reviewMd }) {
  return digest(JSON.stringify([workspaceDir, column, meta, ticketMd, usageGuideMd, reviewMd])).slice(0, 24);
}
