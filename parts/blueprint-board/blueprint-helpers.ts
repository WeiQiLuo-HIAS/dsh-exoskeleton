/** Editor inputs and writes. Retain the existing read exports for callers. */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { BlueprintNode, PreviewItem, PreviewKind } from "../../core/blueprint-reader.ts";

export {
  NODE_FIELDS,
  readJson,
  sanitizeNotes,
  sanitizeStringList,
  validateNode,
  type Blueprint,
  type BlueprintNode,
  type BlueprintNote,
  type BlueprintStoreOptions,
  type PreviewState,
  type PreviewVersion,
} from "../../core/blueprint-reader.ts";

export interface SetOverviewInput { title?: string; overview?: string; principles?: string[]; previewVersionId?: string; }
export interface AdoptDraftInput { draftId: string; nodeId?: string; mode?: "merge" | "note" | "new"; title?: string; actor?: string; }
export interface CommitDraftInput { draftId?: string; closeDraftIds?: string[]; node: BlueprintNode; whyChanged: string; actor: string; }
export type PreviewOp = "register" | "switch" | "approve" | "remove" | "prune";
export interface ManagePreviewInput {
  op: PreviewOp;
  versionId?: string;
  versionIds?: string[];
  filePath?: string;
  label?: string;
  kind?: PreviewKind;
  items?: Array<string | PreviewItem>;
  keepVersionIds?: string[];
  keepLatest?: number;
  dedupeByLabel?: boolean;
  includeApproved?: boolean;
  replaceSameLabel?: boolean;
  reason?: string;
}

export function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(temp, path);
}
