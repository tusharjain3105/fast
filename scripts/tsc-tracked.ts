// Type-checks only git-tracked files, so an untracked local folder such as
// apps/sample-2026-10-11 cannot fail `check`. The file set is the root tsconfig.json
// `include`/`exclude` globs applied to `git ls-files`, so the two cannot drift.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { writeRouteMap } from "../packages/cli/src/route-map";
import { createRouteIndex } from "../packages/core/src/router/scanner";

const top = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"], { stderr: "pipe" });
if (top.exitCode !== 0) {
  console.error("tsc-tracked: not inside a git repository, cannot list tracked files");
  process.exit(1);
}
process.chdir(top.stdout.toString().trim());

const strip = (g: string): string => g.replace(/^\.\//, "");
const base = JSON.parse(readFileSync("tsconfig.json", "utf8")) as {
  compilerOptions?: { rootDirs?: string[] };
  include: string[];
  exclude?: string[];
};

// An app whose routes import `./$types` (PRD-88) is listed in rootDirs with its .fast/types.
// .fast is not tracked, so its types are generated here as fast dev would write them.
const TYPES_SUFFIX = "/.fast/types";
for (const rootDir of base.compilerOptions?.rootDirs ?? []) {
  if (!rootDir.endsWith(TYPES_SUFFIX)) continue;
  const app = strip(rootDir.slice(0, -TYPES_SUFFIX.length));
  writeRouteMap(app, createRouteIndex(join(app, "routes")).files());
}
const includes = base.include.map((g) => new Bun.Glob(strip(g)));
// tsc treats an exclude as matching the directory and everything below it
const excludes = (base.exclude ?? []).map((g) => new Bun.Glob(`${strip(g)}/**`));
const sourceExt = /\.(ts|tsx|mts|cts)$/;

const tracked = Bun.spawnSync(["git", "ls-files", "-z", "--cached"]).stdout.toString().split("\0");
const files = tracked.filter(
  (f) =>
    f &&
    sourceExt.test(f) &&
    !f.startsWith(".claude/") &&
    existsSync(f) &&
    includes.some((g) => g.match(f)) &&
    !excludes.some((g) => g.match(f)),
);

// Per-process name so concurrent runs in one checkout do not clobber each other
const config = `.tsconfig.check.${process.pid}.json`;
writeFileSync(config, JSON.stringify({ extends: "./tsconfig.json", include: [], files }));
try {
  const result = Bun.spawnSync(["tsc", "--noEmit", "-p", config, ...process.argv.slice(2)], {
    stdout: "inherit",
    stderr: "inherit",
  });
  process.exitCode = result.exitCode ?? 1;
} finally {
  rmSync(config, { force: true });
}
