// How Studio's build tools touch the app: every path is checked to stay inside the app (no
// `..`, no absolute path, no symlink out), an existing file is never replaced unless the
// caller said overwrite, a batch is all or nothing, and each file written is recorded in
// .fast/studio/provenance.json as written by a Fast tool (PRD-154: "written by a tool or by
// Claude").

import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  type Stats,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { parseSync } from "../../../compiler/src/oxc";
import { refuse } from "./mcp";
import { statePath, writeStateFile } from "./state-dir";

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

/** The provenance ledger, in Studio's state folder outside the app. */
export function provenanceFile(root: string): string {
  return statePath(root, "provenance.json");
}

interface ProvenanceEntry {
  tool: string;
  at: string;
  sha256: string;
}

interface Provenance {
  version: 1;
  files: Record<string, ProvenanceEntry>;
}

function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * The absolute path for an app-relative one, or a refusal. Checked as written (no `..`,
 * nothing absolute, no backslash or NUL), then each component below the app root is lstat'ed:
 * a link anywhere, dangling or not, inside the app or out, is refused, so no write follows one.
 */
export function appPath(root: string, rel: string): string {
  if (rel === "" || rel.includes("\0") || rel.includes("\\")) {
    throw refuse(`Refused path ${JSON.stringify(rel)}: not a plain relative path.`);
  }
  if (isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) {
    throw refuse(`Refused path ${JSON.stringify(rel)}: absolute paths are not allowed.`);
  }
  const parts = rel.split("/");
  if (parts.some((part) => part === ".." || part === "." || part === "")) {
    throw refuse(`Refused path ${JSON.stringify(rel)}: it must not contain "..", "." or "//".`);
  }
  const target = resolve(root, rel);
  const inside = relative(root, target);
  if (inside.startsWith("..") || isAbsolute(inside)) {
    throw refuse(`Refused path ${JSON.stringify(rel)}: it leaves the app.`);
  }
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const stat = lstatOrNull(current);
    if (stat === null) break;
    if (stat.isSymbolicLink()) {
      throw refuse(
        `Refused path ${JSON.stringify(rel)}: ${toAppRelative(root, current)} is a link.`,
      );
    }
    if (index < parts.length - 1 && !stat.isDirectory()) {
      throw refuse(
        `Refused path ${JSON.stringify(rel)}: ${toAppRelative(root, current)} is a file.`,
      );
    }
  }
  return target;
}

/**
 * Writes a file under the app without following a link: the content goes to a new file in the
 * same folder (exclusive create, which never follows a link), the path is checked again, and the
 * new file is renamed over the target, which replaces a directory entry rather than following it.
 */
export function writeInsideApp(root: string, abs: string, content: string | Uint8Array): void {
  const rel = toAppRelative(root, abs);
  appPath(root, rel);
  const temp = join(dirname(abs), `.${basename(abs)}.${randomBytes(6).toString("hex")}.fast-tmp`);
  writeFileSync(temp, content, { flag: "wx" });
  try {
    appPath(root, rel);
    renameSync(temp, abs);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function sha256(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

function readProvenance(root: string): Provenance {
  try {
    const parsed = JSON.parse(readFileSync(provenanceFile(root), "utf8")) as Provenance;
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

/** A generated .ts or .tsx file that does not parse is never kept. */
function assertParses(path: string, content: string | Uint8Array): void {
  const lang = path.endsWith(".tsx") ? "tsx" : path.endsWith(".ts") ? "ts" : null;
  if (lang === null) return;
  const text = typeof content === "string" ? content : new TextDecoder().decode(content);
  const { errors } = parseSync(path, text, { sourceType: "module", lang });
  if (errors.length > 0) {
    throw new Error(`${path} does not parse: ${errors.map((e) => e.message).join("; ")}`);
  }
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
      writeInsideApp(root, abs, change.content);
      const action: FileAction =
        change.kind === "edit" ? "edited" : existed ? "overwritten" : "created";
      written.push({ path: change.path, action });
    }
    for (const { change } of resolved) {
      if (change.kind !== "remove") assertParses(change.path, change.content);
    }
    o.verify?.();
  } catch (error) {
    for (const snapshot of snapshots.reverse()) {
      try {
        if (snapshot.before !== null) writeInsideApp(root, snapshot.path, snapshot.before);
        else if (lstatOrNull(snapshot.path)?.isFile() === true) rmSync(snapshot.path);
      } catch {
        // A path that turned into a link is left alone rather than written through.
      }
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
  try {
    writeStateFile(provenanceFile(root), `${JSON.stringify(ledger, null, 2)}\n`);
  } catch (error) {
    // The batch is already on disk: say so rather than claim a rollback.
    const paths = written.map((file) => file.path).join(", ");
    const why = error instanceof Error ? error.message : String(error);
    throw refuse(
      `${paths} ${written.length === 1 ? "was" : "were"} written, but the provenance ledger could not be updated: ${why}`,
    );
  }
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
