import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  retries: 1,
  use: {
    baseURL: "http://localhost:3000",
    headless: true,
  },
  webServer: {
    command: "bun run packages/cli/src/index.ts dev examples/my-app",
    port: 3000,
    timeout: 10_000,
    reuseExistingServer: !process.env.CI,
  },
});
