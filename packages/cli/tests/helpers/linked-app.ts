// For tests of Studio's build (PRD-154 step 4): an empty folder whose node_modules already holds
// what a scaffolded app installs, linked from this checkout, so Studio can skip `bun install`
// (FAST_STUDIO_SKIP_INSTALL=1) and nothing reaches the network; and a FAST_HOME with a release
// record for create-fast's version, so a scaffold outside the repo pins @fast/* to it.
// Node APIs only: Playwright loads this too.

import {
  chmodSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

/** `repo` is this checkout's root, which the caller knows from its own path. */
export function linkAppModules(dir: string, repo: string): void {
  const REPO = repo;
  const modules = join(dir, "node_modules");
  mkdirSync(join(modules, "@fast"), { recursive: true });
  mkdirSync(join(modules, "@types"), { recursive: true });
  mkdirSync(join(modules, ".bin"), { recursive: true });
  for (const pkg of ["core", "compiler", "cli", "auth", "session"]) {
    symlinkSync(join(REPO, "packages", pkg), join(modules, "@fast", pkg));
  }
  symlinkSync(
    realpathSync(join(REPO, "packages", "core", "node_modules", "zod")),
    join(modules, "zod"),
  );
  symlinkSync(realpathSync(join(REPO, "node_modules", "typescript")), join(modules, "typescript"));
  symlinkSync(
    realpathSync(join(REPO, "node_modules", "@types", "bun")),
    join(modules, "@types", "bun"),
  );
  const bunTypes = join(REPO, "packages", "core", "node_modules", "bun-types");
  symlinkSync(realpathSync(bunTypes), join(modules, "bun-types"));
  symlinkSync(join(REPO, "packages", "cli", "src", "index.ts"), join(modules, ".bin", "fast"));
  const tsc = join(modules, ".bin", "tsc");
  writeFileSync(tsc, `#!/bin/sh\nexec "${join(modules, "typescript", "bin", "tsc")}" "$@"\n`);
  chmodSync(tsc, 0o755);
}

/** A FAST_HOME whose release record matches create-fast's version; its tarballs never install. */
export function fakeFastHome(home: string, repo: string): string {
  const REPO = repo;
  const version = (
    JSON.parse(readFileSync(join(REPO, "packages", "create-fast", "package.json"), "utf8")) as {
      version: string;
    }
  ).version;
  const tarballs = Object.fromEntries(
    ["core", "cli", "compiler", "session", "auth", "cache"].map((pkg) => [
      `@fast/${pkg}`,
      join(home, "releases", version, `fast-${pkg}-${version}.tgz`),
    ]),
  );
  const record = join(home, "releases", version, "release.json");
  mkdirSync(dirname(record), { recursive: true });
  writeFileSync(record, JSON.stringify({ version, tarballs }));
  return home;
}
