import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  retries: 1,
  globalSetup: "./tests/e2e/global-setup.ts",
  use: {
    baseURL: "http://localhost:3100",
    headless: true,
  },
  webServer: {
    command: "bun run packages/cli/src/index.ts dev tests/e2e/fixture-app --port 3100",
    port: 3100,
    timeout: 20_000,
    reuseExistingServer: !process.env.CI,
  },
});
