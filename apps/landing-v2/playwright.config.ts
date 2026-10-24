import { defineConfig } from "@playwright/test";

// Its own port, so it never meets another app's dev server or another checkout's.
const PORT = 3412;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: 1,
  workers: 1,
  use: { baseURL: `http://localhost:${PORT}`, headless: true },
  webServer: {
    command: `bun run ../../packages/cli/src/index.ts dev . --port ${PORT}`,
    port: PORT,
    timeout: 30_000,
    reuseExistingServer: !process.env.CI,
  },
});
