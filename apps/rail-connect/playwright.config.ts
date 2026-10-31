import { defineConfig } from "@playwright/test";

import { e2ePort, e2eReuse } from "../../tests/e2e/e2e-port";
import { requireFreePort } from "../../tests/e2e/e2e-port-guard";

const PORT = e2ePort(3423);
requireFreePort(PORT, "apps/rail-connect/playwright.config.ts");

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
    command: `bun run ../../packages/cli/src/index.ts dev . --port ${PORT}`,
    port: PORT,
    timeout: 30_000,
    reuseExistingServer: e2eReuse(),
    // One trusted proxy hop, so a test can stand in for different client addresses.
    // The LLM blanked over any .env: e2e runs the rules planner, never a paid model.
    env: { RAIL_DEV_TOOLS: "1", RAIL_TRUSTED_PROXY_HOPS: "1", LLM_API_KEY: "" },
  },
});
