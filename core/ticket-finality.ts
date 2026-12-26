import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

export const MERGE_PENDING = ".merge-pending";

/** A ticket can be in done/ transiently while its finalize hooks are still able to roll it back. */
export function isFinalTicket(dir: string): boolean {
  try {
    return statSync(dir).isDirectory() && !existsSync(join(dir, MERGE_PENDING)) && existsSync(dir);
  } catch {
    return false;
  }
}
