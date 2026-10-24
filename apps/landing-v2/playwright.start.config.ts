import { defineConfig } from "@playwright/test";

// LANDING_V2_PORT moves it when another server already holds the default.
const PORT = Number(process.env.LANDING_V2_PORT ?? 3413);

/** The same spec against `fast build` + `fast start`: what a deployed copy would serve. */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: 1,
  workers: 1,
  use: { baseURL: `http://localhost:${PORT}`, headless: true },
  metadata: { server: "start" },
  webServer: {
    // Built from the app's own directory, as the repo's start config does, so the client
    // bundle is laid out relative to it.
    command:
      "bun ../../packages/cli/src/index.ts build && " +
      `bun ../../packages/cli/src/index.ts start --port ${PORT}`,
    port: PORT,
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
