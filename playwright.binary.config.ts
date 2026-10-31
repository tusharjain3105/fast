import { defineConfig } from "@playwright/test";

import { e2ePort } from "./tests/e2e/e2e-port";
import { requireFreePort } from "./tests/e2e/e2e-port-guard";
import { linkFixturePackages } from "./tests/e2e/link-fixture-packages";

const PORT = e2ePort(3399);
requireFreePort(PORT, "playwright.binary.config.ts");

// See playwright.config.ts: the links must exist before the build.
linkFixturePackages(__dirname);

/**
 * The production suite again, served by the `fast build --compile` binary (PRD-152) instead
 * of `fast start`: the binary reported success for months while it could not start, because
 * nothing ever ran it.
 */
export default defineConfig({
  testDir: "./tests/e2e-prod",
  timeout: 30_000,
  retries: 1,
  expect: { timeout: 15_000 },
  workers: 1,
  use: {
    baseURL: `http://localhost:${PORT}`,
    headless: true,
  },
  webServer: {
    command:
      "bun packages/cli/src/index.ts build --compile tests/e2e/fixture-app && " +
      "tests/e2e/fixture-app/.fast/dist/bin/server-entry",
    port: PORT,
    timeout: 240_000,
    reuseExistingServer: false,
    env: { PORT: String(PORT), FAST_E2E_ORIGIN: `http://localhost:${PORT}` },
  },
});
