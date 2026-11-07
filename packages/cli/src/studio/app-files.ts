// How Studio's build tools touch the app: every path is checked to stay inside the app (no
// `..`, no absolute path, no symlink out), an existing file is never replaced unless the
// caller said overwrite, a batch is all or nothing, and each file written is recorded in
// .fast/studio/provenance.json as written by a Fast tool (PRD-154: "written by a tool or by
// Claude").

import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { refuse } from "./mcp";

export type FileAction = "created" | "edited" | "overwritten" | "removed";

/** create: a new file, refused if one exists. edit: a change to an existing file. remove: delete. */
export type FileChange =
  | { kind: "create"; path: string; content: string | Uint8Array }
  | { kind: "edit"; path: string; content: string }
  | { kind: "remove"; path: string };

export interface WrittenFile {
  path: string;
  action: FileAction;
}

export const PROVENANCE_FILE = ".fast/studio/provenance.json";

interface ProvenanceEntry {
  tool: string;
  at: string;
  sha256: string;
}

interface Provenance {
  version: 1;
  files: Record<string, ProvenanceEntry>;
}

/**
 * The absolute path for an app-relative one, or a refusal. Checked as written (no `..`,
 * nothing absolute, no backslash or NUL) and as resolved (the nearest existing parent's real
 * path is inside the app's real path, so a symlink cannot lead out).
 */
export function appPath(root: string, rel: string): string {
  if (rel === "" || rel.includes("\0") || rel.includes("\\")) {
    throw refuse(`Refused path ${JSON.stringify(rel)}: not a plain relative path.`);
  }
  if (isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) {
    throw refuse(`Refused path ${JSON.stringify(rel)}: absolute paths are not allowed.`);
  }
  if (rel.split("/").some((part) => part === ".." || part === "." || part === "")) {
    throw refuse(`Refused path ${JSON.stringify(rel)}: it must not contain "..", "." or "//".`);
  }
  const target = resolve(root, rel);
  const inside = relative(root, target);
  if (inside.startsWith("..") || isAbsolute(inside)) {
    throw refuse(`Refused path ${JSON.stringify(rel)}: it leaves the app.`);
  }
  const realRoot = realpathSync(root);
  let probe = target;
  while (!existsSync(probe)) probe = dirname(probe);
  const realProbe = realpathSync(probe);
  const fromRoot = relative(realRoot, realProbe);
  if (fromRoot.startsWith("..") || isAbsolute(fromRoot)) {
    throw refuse(`Refused path ${JSON.stringify(rel)}: it leads out of the app through a link.`);
  }
  if (existsSync(target) && lstatSync(target).isSymbolicLink()) {
    throw refuse(`Refused path ${JSON.stringify(rel)}: it is a link.`);
  }
  return target;
}

function sha256(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

function readProvenance(root: string): Provenance {
  try {
    const parsed = JSON.parse(readFileSync(join(root, PROVENANCE_FILE), "utf8")) as Provenance;
    if (parsed.version === 1 && typeof parsed.files === "object") return parsed;
  } catch {
    // Missing or unreadable: start a new ledger.
  }
  return { version: 1, files: {} };
}

export function readProvenanceFiles(root: string): Record<string, ProvenanceEntry> {
  return readProvenance(root).files;
}

interface Snapshot {
  path: string;
  existed: boolean;
  before: Buffer | null;
}

/**
 * Applies a batch of changes, or none of them. `verify` runs after writing; if it throws, every
 * file is put back as it was and the error is passed on.
 */
export function applyChanges(
  root: string,
  changes: readonly FileChange[],
  o: { tool: string; overwrite?: boolean; verify?: () => void },
): WrittenFile[] {
  const resolved = changes.map((change) => ({ change, abs: appPath(root, change.path) }));
  const conflicts = resolved.filter(
    ({ change, abs }) => change.kind === "create" && existsSync(abs) && o.overwrite !== true,
  );
  if (conflicts.length > 0) {
    const names = conflicts.map(({ change }) => change.path).join(", ");
    throw refuse(
      `Not written: ${names} already exists. Call again with overwrite: true to replace.`,
    );
  }
  for (const { change, abs } of resolved) {
    if (change.kind === "edit" && !existsSync(abs)) {
      throw refuse(`Not written: ${change.path} does not exist to edit.`);
    }
  }

  const snapshots: Snapshot[] = resolved.map(({ abs }) => ({
    path: abs,
    existed: existsSync(abs),
    before: existsSync(abs) ? readFileSync(abs) : null,
  }));
  const made: string[] = [];
  const written: WrittenFile[] = [];
  try {
    for (const { change, abs } of resolved) {
      if (change.kind === "remove") {
        if (!existsSync(abs)) continue;
        rmSync(abs);
        written.push({ path: change.path, action: "removed" });
        continue;
      }
      let dir = dirname(abs);
      const missing: string[] = [];
      while (!existsSync(dir)) {
        missing.push(dir);
        dir = dirname(dir);
      }
      mkdirSync(dirname(abs), { recursive: true });
      made.push(...missing);
      const existed = existsSync(abs);
      writeFileSync(abs, change.content);
      const action: FileAction =
        change.kind === "edit" ? "edited" : existed ? "overwritten" : "created";
      written.push({ path: change.path, action });
    }
    o.verify?.();
  } catch (error) {
    for (const snapshot of snapshots.reverse()) {
      if (snapshot.before !== null) writeFileSync(snapshot.path, snapshot.before);
      else rmSync(snapshot.path, { force: true });
    }
    for (const dir of made.sort((a, b) => b.length - a.length))
      rmSync(dir, { recursive: true, force: true });
    throw error;
  }

  const ledger = readProvenance(root);
  const at = new Date().toISOString();
  for (const { change } of resolved) {
    if (change.kind === "remove") {
      delete ledger.files[change.path];
      continue;
    }
    ledger.files[change.path] = { tool: o.tool, at, sha256: sha256(change.content) };
  }
  const ledgerPath = join(root, PROVENANCE_FILE);
  mkdirSync(dirname(ledgerPath), { recursive: true });
  writeFileSync(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
  return written;
}

/** The text of an app file, or null when it does not exist. */
export function readAppFile(root: string, rel: string): string | null {
  const abs = appPath(root, rel);
  return existsSync(abs) ? readFileSync(abs, "utf8") : null;
}

/** Forward-slash app-relative path of an absolute one under the app. */
export function toAppRelative(root: string, abs: string): string {
  return relative(root, abs).split(sep).join("/");
}
