import { defineConfig } from "@playwright/test";

const PORT = 3398;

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
    reuseExistingServer: !process.env.CI,
  },
});
