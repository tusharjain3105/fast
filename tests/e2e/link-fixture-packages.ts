// Link the @fast/* workspace packages into the fixture's node_modules so
// `fast dev` can resolve `@fast/core` when SSR-importing the pages. This is what
// `bun install` produces for a workspace member; the fixture is not one, so a
// plain install cannot resolve the unpublished packages.
import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";

export function linkFixturePackages(repoRoot: string): void {
  const fastModules = join(repoRoot, "tests", "e2e", "fixture-app", "node_modules", "@fast");
  mkdirSync(fastModules, { recursive: true });

  for (const pkg of ["core", "cli", "compiler"]) {
    const link = join(fastModules, pkg);
    if (!existsSync(link)) {
      symlinkSync(join(repoRoot, "packages", pkg), link);
    }
  }

  // The PRD-145 endpoints use Zod, which core already installs for its own tests.
  const zod = join(repoRoot, "tests", "e2e", "fixture-app", "node_modules", "zod");
  if (!existsSync(zod)) symlinkSync(join(repoRoot, "packages", "core", "node_modules", "zod"), zod);
}
