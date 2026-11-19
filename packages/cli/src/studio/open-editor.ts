// Open in editor (PRD-85 FR5): `POST /__studio/api/open { file, line }` runs `$FAST_EDITOR`,
// else `$EDITOR`, with `<absolute file>:<line>`. Only files inside the app, resolved through
// symlinks, and always spawned with an argv array: nothing the page sends meets a shell.

import { spawn } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

export type OpenResult =
  | { opened: true; file: string; line: number }
  | { opened: false; reason: "no-editor"; file: string; line: number }
  | { error: string };

type Env = Record<string, string | undefined>;

/** The editor command's words, `$FAST_EDITOR` first, or null when neither is set. */
export function editorArgv(env: Env): string[] | null {
  for (const name of ["FAST_EDITOR", "EDITOR"]) {
    const words = (env[name] ?? "")
      .trim()
      .split(/\s+/)
      .filter((word) => word !== "");
    if (words.length > 0) return words;
  }
  return null;
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/** The app file `file` names, with its line, or why it is refused. */
export function resolveOpenTarget(
  root: string,
  file: unknown,
  line: unknown,
): { path: string; line: number } | { error: string } {
  if (typeof file !== "string" || file === "" || file.includes("\0")) {
    return { error: "file must be a path inside the app" };
  }
  const at = line === undefined || line === null ? 1 : line;
  if (typeof at !== "number" || !Number.isInteger(at) || at < 1) {
    return { error: "line must be a whole number from 1" };
  }
  const realRoot = realpathSync(root);
  const path = resolve(realRoot, file);
  if (!inside(realRoot, path) || !existsSync(path)) {
    return { error: "file must be a path inside the app" };
  }
  // A symlink inside the app can still point out of it.
  const real = realpathSync(path);
  if (!inside(realRoot, real) || !statSync(real).isFile()) {
    return { error: "file must be a path inside the app" };
  }
  return { path, line: at };
}

function spawnDetached(argv: string[]): void {
  const [command, ...args] = argv;
  if (command === undefined) return;
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  // An editor that is not installed is the developer's to notice, not a crash of the server.
  child.on("error", () => {});
  child.unref();
}

/** Opens `body.file` at `body.line` in the developer's editor, or says there is none. */
export async function openInEditor(
  root: string,
  body: unknown,
  env: Env = process.env,
  run: (argv: string[]) => void = spawnDetached,
): Promise<OpenResult> {
  const fields = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const target = resolveOpenTarget(root, fields.file, fields.line);
  if ("error" in target) return target;
  const file = relative(realpathSync(root), target.path);
  const editor = editorArgv(env);
  if (editor === null) return { opened: false, reason: "no-editor", file, line: target.line };
  run([...editor, `${target.path}:${target.line}`]);
  return { opened: true, file, line: target.line };
}
