// Playwright global setup — link the @fast/* workspace packages into the
// fixture's node_modules so `fast dev` can resolve `@fast/core/jsx-dev-runtime`
// when SSR-importing the pages. This is exactly what `bun install` produces for
// a workspace member; we do it deterministically here (the packages aren't
// published, so a plain install of the standalone fixture can't resolve them).
import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";

export default function globalSetup(): void {
  // Playwright runs (under Node) from the repo root where playwright.config.ts lives.
  const repoRoot = process.cwd();
  const fastModules = join(repoRoot, "tests", "e2e", "fixture-app", "node_modules", "@fast");
  mkdirSync(fastModules, { recursive: true });

  for (const pkg of ["core", "cli", "compiler"]) {
    const link = join(fastModules, pkg);
    if (!existsSync(link)) {
      symlinkSync(join(repoRoot, "packages", pkg), link);
    }
  }
}
