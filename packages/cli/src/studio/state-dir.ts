// PRD-154 step 4 review: Studio's own state (session token, MCP config, plan, build, threads,
// provenance, previews) lives outside the app, in ~/.fast/studio/<hash of the app's real path>.
// Inside the app, a command Claude runs could move .fast aside and plant files Studio trusts.

import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Where an app's Studio state lived before; read once, to move it, then removed. */
export const LEGACY_STATE_DIR = ".fast/studio";
const MIGRATED = ".migrated";
// What is worth keeping from a legacy folder. The session and MCP config are per run, and a
// preview is a git worktree that cleanPreviews removes.
const MIGRATED_FILES = ["plan.json", "build.json", "provenance.json"];

/** ~/.fast/studio, or FAST_STUDIO_HOME. */
export function studioHome(env: Record<string, string | undefined> = process.env): string {
  return env.FAST_STUDIO_HOME ?? join(env.FAST_HOME ?? join(homedir(), ".fast"), "studio");
}

function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The app's state folder, by the hash of its real path. Not created. */
export function stateDir(root: string): string {
  const key = createHash("sha256").update(realOrSelf(root)).digest("hex").slice(0, 32);
  return join(studioHome(), key);
}

function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // mkdir's mode applies only to a folder it creates; an existing one is tightened here.
  chmodSync(dir, 0o700);
}

function isPlainFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

function isPlainDir(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Copies the app's .fast/studio (plain files only, never through a link) once, then removes it. */
function migrate(root: string, dir: string): void {
  if (existsSync(join(dir, MIGRATED))) return;
  const legacy = join(root, LEGACY_STATE_DIR);
  if (isPlainDir(legacy)) {
    for (const name of MIGRATED_FILES) {
      const from = join(legacy, name);
      if (isPlainFile(from) && !existsSync(join(dir, name))) {
        copyFileSync(from, join(dir, name));
        chmodSync(join(dir, name), 0o600);
      }
    }
    const threads = join(legacy, "threads");
    if (isPlainDir(threads)) {
      ensureDir(join(dir, "threads"));
      for (const name of readdirSync(threads)) {
        const from = join(threads, name);
        if (!name.endsWith(".json") || !isPlainFile(from)) continue;
        if (existsSync(join(dir, "threads", name))) continue;
        copyFileSync(from, join(dir, "threads", name));
        chmodSync(join(dir, "threads", name), 0o600);
      }
    }
    // A preview worktree is left for cleanPreviews, which knows how to unregister it.
    for (const name of readdirSync(legacy)) {
      if (name !== "preview") rmSync(join(legacy, name), { recursive: true, force: true });
    }
  }
  writeFileSync(join(dir, MIGRATED), `${new Date().toISOString()}\n`, { mode: 0o600 });
}

/** The app's state folder, created 0700 (its parents too), with any legacy state moved in. */
export function ensureStateDir(root: string): string {
  const home = studioHome();
  ensureDir(home);
  const dir = stateDir(root);
  ensureDir(dir);
  migrate(root, dir);
  return dir;
}

/** A file in the app's state folder, which is created. */
export function statePath(root: string, ...parts: string[]): string {
  return join(ensureStateDir(root), ...parts);
}

/** Writes a state file 0600 under a new name and renames it into place. */
export function writeStateFile(file: string, text: string): void {
  const temp = `${file}.${process.pid}.tmp`;
  rmSync(temp, { force: true });
  writeFileSync(temp, text, { mode: 0o600, flag: "wx" });
  renameSync(temp, file);
}
