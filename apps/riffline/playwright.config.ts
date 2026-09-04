import { defineConfig } from "@playwright/test";

const PORT = 3397;

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  retries: 1,
  // One worker: the tests share a database and a dev server, and the dev
  // server compiles modules on first request, so parallel cold starts race.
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
    reuseExistingServer: !process.env.CI,
    env: { DATABASE_URL: new URL("./db/e2e.db", import.meta.url).pathname },
  },
});
