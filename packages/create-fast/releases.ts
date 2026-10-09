// The local-release side of create-fast (PRD-61). It mirrors the small part of
// @fast/cli's releases module it needs, because create-fast installs on its own
// and cannot depend on the CLI.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";

export interface Release {
  version: string;
  tarballs: Record<string, string>;
}

export function fastHome(env: Record<string, string | undefined> = process.env): string {
  return env.FAST_HOME ?? join(homedir(), ".fast");
}

function parts(version: string): number[] {
  return version.split(".").map((part) => Number.parseInt(part, 10) || 0);
}

export function compareVersions(a: string, b: string): number {
  const left = parts(a);
  const right = parts(b);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function readReleaseFile(path: string): Release | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<Release>;
    if (typeof parsed.version !== "string" || typeof parsed.tarballs !== "object") return null;
    return { version: parsed.version, tarballs: parsed.tarballs ?? {} };
  } catch {
    // Missing or half-written reads as no release.
    return null;
  }
}

export function readRelease(home: string, version: string): Release | null {
  return readReleaseFile(join(home, "releases", version, "release.json"));
}

export function readLatestRelease(home: string): Release | null {
  return readReleaseFile(join(home, "releases", "latest.json"));
}

/**
 * The Fast monorepo this copy of create-fast lives in, or null for an installed
 * copy. Recognised by a workspaces manifest with packages/core beside it.
 */
export function findMonorepoRoot(startDir: string): string | null {
  let dir = startDir;
  while (true) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest) && existsSync(join(dir, "packages", "core"))) {
      const pkg = JSON.parse(readFileSync(manifest, "utf8")) as { workspaces?: unknown };
      if (pkg.workspaces !== undefined) return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function isInside(target: string, root: string): boolean {
  const rel = relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !rel.startsWith("/");
}

/** Whether `target` is a package the root's `workspaces` globs cover, so workspace:* links. */
export function isWorkspaceMember(target: string, root: string): boolean {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    workspaces?: unknown;
  };
  const globs = Array.isArray(pkg.workspaces) ? pkg.workspaces : [];
  return globs.some((glob) => {
    if (typeof glob !== "string") return false;
    if (glob.endsWith("/*")) return dirname(target) === join(root, glob.slice(0, -2));
    return target === join(root, glob);
  });
}

export function staleNotice(own: string, latest: Release | null): string | null {
  if (latest === null || compareVersions(latest.version, own) <= 0) return null;
  const tarball = latest.tarballs["create-fast"];
  // Remove first: `bun add -g` over an existing file: install keeps the old copy.
  const update =
    tarball === undefined
      ? ""
      : ` Update it: bun remove -g create-fast && bun add -g file:${tarball}`;
  return `create-fast v${own} is behind the newest Fast release v${latest.version}.${update}`;
}

export function templatesLagNotice(own: string, synced: string): string | null {
  if (compareVersions(own, synced) <= 0) return null;
  return (
    `create-fast templates were last synced for Fast v${synced}, and this is v${own}. ` +
    "They may not show the newest features; run the /sync-create-fast skill in the Fast repo."
  );
}
