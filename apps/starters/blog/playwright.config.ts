import { defineConfig } from "@playwright/test";

import { e2ePort, e2eReuse } from "../../../tests/e2e/e2e-port";
import { requireFreePort } from "../../../tests/e2e/e2e-port-guard";

const PORT = e2ePort(3398);
requireFreePort(PORT, "apps/starters/blog/playwright.config.ts");

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  retries: 1,
  workers: 1,
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: `http://localhost:${PORT}`,
    headless: true,
  },
  webServer: {
    command: `bun run ../../../packages/cli/src/index.ts dev . --port ${PORT}`,
    port: PORT,
    timeout: 20_000,
    reuseExistingServer: e2eReuse(),
  },
});
