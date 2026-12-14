/** Two-minute one-time mobile web UI QR ticket store & HttpOnly cookie helpers. */
import { randomBytes } from "node:crypto";
import type { ReqLike } from "./auth.ts";
import { headerValue } from "./auth.ts";

const TICKET_POOL_KEY = Symbol.for("dsh-workbench-v2.remote-pair-tickets");
const DEFAULT_TICKET_TTL_MS = 120_000;
const MAX_ACTIVE_TICKETS = 64;

interface TicketRecord {
  token: string;
  createdAt: number;
  expiresAt: number;
}

function getTicketPool(): Map<string, TicketRecord> {
  const g = globalThis as Record<symbol, Map<string, TicketRecord> | undefined>;
  if (!(g[TICKET_POOL_KEY] instanceof Map)) {
    g[TICKET_POOL_KEY] = new Map<string, TicketRecord>();
  }
  return g[TICKET_POOL_KEY]!;
}

function pruneExpiredTickets(pool: Map<string, TicketRecord>, now = Date.now()): void {
  for (const [k, rec] of pool.entries()) {
    if (!rec || now > rec.expiresAt) pool.delete(k);
  }
}

export function issueMobileUiTicket(
  token: string,
  ttlMs = DEFAULT_TICKET_TTL_MS,
): { pairTicket: string; expiresAt: string; expiresInSec: number } {
  const cleanToken = token.trim();
  if (!cleanToken) throw new Error("当前工作台访问密钥尚未就绪，无法签发扫码门票。");
  const pool = getTicketPool();
  const now = Date.now();
  pruneExpiredTickets(pool, now);
  while (pool.size >= MAX_ACTIVE_TICKETS) {
    const oldest = pool.keys().next().value;
    if (!oldest) break;
    pool.delete(oldest);
  }
  const safeTtl = Number.isFinite(ttlMs) && ttlMs >= 1000 ? Math.floor(ttlMs) : DEFAULT_TICKET_TTL_MS;
  const pairTicket = randomBytes(18).toString("base64url");
  const expiresAtMs = now + safeTtl;
  pool.set(pairTicket, { token: cleanToken, createdAt: now, expiresAt: expiresAtMs });
  return {
    pairTicket,
    expiresAt: new Date(expiresAtMs).toISOString(),
    expiresInSec: Math.round(safeTtl / 1000),
  };
}

/** Verify and consume a one-time pairTicket (immediately deleted upon first use or expiry). */
export function consumeMobileUiTicket(
  rawTicket: string,
  verifyToken: (candidate: string) => boolean,
): string | null {
  const ticket = String(rawTicket ?? "").trim();
  if (!ticket) return null;
  const pool = getTicketPool();
  const now = Date.now();
  pruneExpiredTickets(pool, now);
  const rec = pool.get(ticket);
  if (!rec) return null;
  pool.delete(ticket);
  if (now > rec.expiresAt) return null;
  return verifyToken(rec.token) ? rec.token : null;
}

export function extractRemoteCookieToken(req: ReqLike): string {
  const rawCookie = headerValue(req, "cookie");
  if (!rawCookie) return "";
  for (const seg of rawCookie.split(";")) {
    const idx = seg.indexOf("=");
    if (idx <= 0) continue;
    if (seg.slice(0, idx).trim() !== "dsh_wb_token") continue;
    try {
      return decodeURIComponent(seg.slice(idx + 1).trim());
    } catch {
      return "";
    }
  }
  return "";
}

export function buildMobileUiCookieHeader(token: string): string {
  return `dsh_wb_token=${encodeURIComponent(token.trim())}; Path=/api/workbench-v2; HttpOnly; SameSite=Lax; Max-Age=86400`;
}
