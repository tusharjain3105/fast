// A scratch copy of the repository's packages and the two Fast bench apps, with one
// ablation applied, built with its own `fast build`. The copy's apps resolve @fast/core to
// the copy's packages (their tsconfig paths are relative), so an edit to core reaches the
// routes and the CLI alike. Dependencies are the repository's own, linked, not reinstalled.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";

import { type Ablation, type AppKind, applyEdits, configSource } from "./ablations";

export const APP_DIRS: Record<AppKind, string> = {
  bare: "bench/suites/server/apps/fast",
  batteries: "bench/suites/server/apps/fast-batteries",
};

function run(command: string[], cwd: string, what: string): void {
  const result = Bun.spawnSync(command, { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) {
    throw new Error(
      `${what} failed (${result.exitCode}): ${result.stderr.toString().slice(-2000)}`,
    );
  }
}

function copyTree(from: string, to: string, excludes: readonly string[]): void {
  mkdirSync(to, { recursive: true });
  run(
    ["rsync", "-a", ...excludes.flatMap((e) => ["--exclude", e]), `${from}/`, `${to}/`],
    "/",
    "rsync",
  );
}

/**
 * Makes `<scratchRoot>/<ablation.id>` from `repo`, applies the ablation and builds the apps it
 * names. Returns the copy's root.
 */
export async function buildScratch(
  repo: string,
  scratchRoot: string,
  ablation: Ablation,
): Promise<string> {
  const root = join(scratchRoot, ablation.id);
  rmSync(root, { recursive: true, force: true });
  copyTree(join(repo, "packages"), join(root, "packages"), [
    "node_modules",
    "tests",
    "studio/ui/node_modules",
  ]);
  if (ablation.ref !== undefined) {
    // The ref's sources over the copy; files only this tree has stay, unimported by them.
    const archive = Bun.spawnSync(["git", "archive", ablation.ref, "packages"], { cwd: repo });
    if (archive.exitCode !== 0) {
      throw new Error(`git archive ${ablation.ref}: ${archive.stderr.toString()}`);
    }
    const untar = Bun.spawnSync(["tar", "-x", "-C", root], { stdin: archive.stdout });
    if (untar.exitCode !== 0) throw new Error(`tar: ${untar.stderr.toString()}`);
  }
  for (const pkg of readdirSync(join(repo, "packages"))) {
    const modules = join(repo, "packages", pkg, "node_modules");
    // Workspace links inside are relative, so they land on the copy's packages.
    if (existsSync(modules)) copyTree(modules, join(root, "packages", pkg, "node_modules"), []);
  }
  for (const app of ["fast", "fast-batteries", "shared"]) {
    const dir = `bench/suites/server/apps/${app}`;
    copyTree(join(repo, dir), join(root, dir), [".fast", "node_modules"]);
  }
  for (const file of ["package.json", "tsconfig.json", "bunfig.toml"]) {
    if (existsSync(join(repo, file)))
      writeFileSync(join(root, file), readFileSync(join(repo, file)));
  }
  // The repository's dependencies, except @fast, which must be the copy's.
  const modules = join(root, "node_modules");
  mkdirSync(join(modules, "@fast"), { recursive: true });
  for (const name of readdirSync(join(repo, "node_modules"))) {
    if (name === "@fast") continue;
    symlinkSync(join(repo, "node_modules", name), join(modules, name));
  }
  for (const name of readdirSync(join(repo, "node_modules", "@fast"))) {
    symlinkSync(join("..", "..", "packages", basename(name)), join(modules, "@fast", name));
  }

  const byFile = new Map<string, NonNullable<Ablation["edits"]>[number][]>();
  for (const edit of ablation.edits ?? [])
    byFile.set(edit.file, [...(byFile.get(edit.file) ?? []), edit]);
  for (const [file, edits] of byFile) {
    const path = join(root, file);
    writeFileSync(path, applyEdits(readFileSync(path, "utf8"), edits));
  }

  const cli = join(root, "packages/cli/src/index.ts");
  for (const app of ablation.apps) {
    const dir = join(root, APP_DIRS[app]);
    // The bench app's own config, extended: never edited in the repository.
    const own = (await import(join(repo, APP_DIRS[app], "fast.config.ts"))) as {
      default: Record<string, unknown>;
    };
    writeFileSync(join(dir, "fast.config.ts"), configSource(own.default, ablation.config ?? {}));
    run([process.execPath, cli, "build", dir], root, `fast build ${ablation.id}/${app}`);
  }
  return root;
}
