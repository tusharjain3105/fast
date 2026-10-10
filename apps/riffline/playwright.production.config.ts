import { defineConfig } from "@playwright/test";

const PORT = 3396;

/**
 * The suite that runs against a built app.
 *
 * Every behaviour PRD-39 restored was broken because nothing in this repo ever
 * ran `fast start`. The dev suites all passed throughout. A separate config
 * rather than a project inside the dev one, because this needs its own server
 * command, its own port and a much longer startup: it builds first.
 */
export default defineConfig({
  testDir: "./e2e-prod",
  timeout: 30_000,
  retries: 1,
  /**
   * Assertions get longer than Playwright's 5s default.
   *
   * Signing in hashes with argon2, which is deliberately expensive: the
   * moderator sign-in test takes 5.4s on an idle machine, so the default
   * budget was marginal before any load and reliably lost under the full
   * suite. Raising it fixes the cause rather than re-running until green.
   */
  expect: { timeout: 15_000 },
  workers: 1,
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: `http://localhost:${PORT}`,
    headless: true,
  },
  webServer: {
    // Build then start: testing a stale bundle would defeat the point.
    command: `bun ../../packages/cli/src/index.ts build && bun ../../packages/cli/src/index.ts start --port ${PORT}`,
    port: PORT,
    timeout: 120_000,
    reuseExistingServer: false,
    env: {
      DATABASE_URL: new URL("./db/e2e.db", import.meta.url).pathname,
      // `fast start` runs in production, where riffline requires a real secret.
      SESSION_SECRET: "riffline-e2e-production-secret-0123456789abcdef",
    },
  },
});
