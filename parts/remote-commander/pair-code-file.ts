/** Cross-process atomic persistence for the shared 6-digit mobile pairing code session. */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface PersistedPairCodeSession {
  code: string;
  createdAt: string;
  expiresAt: number;
  failedAttempts: number;
  maxAttempts: number;
  precomputed?: boolean;
}

export interface PersistedPairCodeState {
  session: PersistedPairCodeSession | null;
  lastInvalidatedCode: string;
  updatedAt: number;
}

function sanitizeSession(raw: unknown): PersistedPairCodeSession | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const code = typeof r.code === "string" ? r.code.trim() : "";
  const expiresAt = typeof r.expiresAt === "number" && Number.isFinite(r.expiresAt) ? r.expiresAt : 0;
  if (!/^\d{6}$/.test(code) || expiresAt <= 0) return null;
  const failedAttempts =
    typeof r.failedAttempts === "number" && Number.isInteger(r.failedAttempts) && r.failedAttempts >= 0
      ? r.failedAttempts
      : 0;
  const maxAttempts =
    typeof r.maxAttempts === "number" && Number.isInteger(r.maxAttempts) && r.maxAttempts > 0
      ? r.maxAttempts
      : 5;
  return {
    code,
    createdAt: typeof r.createdAt === "string" && r.createdAt ? r.createdAt : new Date().toISOString(),
    expiresAt,
    failedAttempts,
    maxAttempts,
    precomputed: r.precomputed !== false,
  };
}

export function readPairCodeStateFile(filePath: string): PersistedPairCodeState | null {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    return {
      session: sanitizeSession(raw.session),
      lastInvalidatedCode: typeof raw.lastInvalidatedCode === "string" ? raw.lastInvalidatedCode.trim() : "",
      updatedAt: typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

export function writePairCodeStateFile(filePath: string, state: PersistedPairCodeState): void {
  if (!filePath) return;
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    const payload = `${JSON.stringify(state, null, 2)}\n`;
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, payload, "utf8");
    try {
      renameSync(tmp, filePath);
    } catch (err) {
      const code = err && typeof err === "object" ? (err as { code?: string }).code : "";
      if (code === "EPERM" || code === "EACCES" || code === "EBUSY") {
        try { writeFileSync(filePath, payload, "utf8"); } finally {
          try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
        }
        return;
      }
      try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    }
  } catch { /* best-effort cross-process sync */ }
}
