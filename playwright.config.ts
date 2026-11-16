import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineConfig } from "@playwright/test";

import { e2ePort, e2eReuse } from "./tests/e2e/e2e-port";
import { requireFreePort } from "./tests/e2e/e2e-port-guard";
import { linkFixturePackages } from "./tests/e2e/link-fixture-packages";

const PORT = e2ePort(3100);
requireFreePort(PORT, "playwright.config.ts");

// At config load, not in globalSetup: Playwright starts webServer before
// globalSetup, and a dev server that boots before the links exist caches the
// failed @fast/core lookup, so every page 500s on a fresh checkout.
linkFixturePackages(__dirname);

// A Studio a spec starts keeps its state here, never in the person's ~/.fast/studio.
process.env.FAST_STUDIO_HOME ??= mkdtempSync(join(tmpdir(), "fast-e2e-studio-home-"));

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  retries: 1,
  // Serialize against the single shared dev server. Parallel page loads race
  // the dev server's first-request module compilation (unbundled in dev),
  // causing cold-start timeouts; one worker keeps hydration timing stable.
  workers: 1,
  use: {
    baseURL: `http://localhost:${PORT}`,
    headless: true,
  },
  webServer: {
    command: `bun run packages/cli/src/index.ts dev tests/e2e/fixture-app --port ${PORT}`,
    port: PORT,
    timeout: 20_000,
    reuseExistingServer: e2eReuse(),
  },
});
