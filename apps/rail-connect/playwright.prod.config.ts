// The e2e suite against a production build: `fast build` then `fast start`, or the
// `fast build --compile` binary with RAIL_E2E_SERVER=binary. Its own port and database file, so it
// never touches the development database or a running `fast dev`.
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { defineConfig } from "@playwright/test";

import { e2ePort, e2eReuse } from "../../tests/e2e/e2e-port";
import { requireFreePort } from "../../tests/e2e/e2e-port-guard";

const PORT = e2ePort(3433);
requireFreePort(PORT, "apps/rail-connect/playwright.prod.config.ts");

const database = join(import.meta.dirname, ".fast", "e2e-prod", "app.db");
// Playwright starts the server before the global setup, so the folder must exist already.
mkdirSync(join(import.meta.dirname, ".fast", "e2e-prod"), { recursive: true });
// Read by the global setup (migrate and seed) and by helpers that query the database.
process.env.RAIL_DB = database;

// Migrate first, as a deploy would: the server refuses a database that is behind the build.
const migrate = "bun run ../../packages/cli/src/index.ts db:migrate";
const server = `${migrate} && ${
  process.env.RAIL_E2E_SERVER === "binary"
    ? "./.fast/dist/bin/server-entry"
    : "bun run ../../packages/cli/src/index.ts start ."
}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  retries: 1,
  workers: 1,
  globalSetup: "./e2e/global-setup.ts",
  use: { baseURL: `http://localhost:${PORT}`, headless: true },
  webServer: {
    command: server,
    port: PORT,
    timeout: 60_000,
    reuseExistingServer: e2eReuse(),
    env: {
      PORT: String(PORT),
      NODE_ENV: "production",
      RAIL_DB: database,
      SESSION_SECRET: "e2e-production-session-secret-0123456789abcdef",
      // The simulator's development secret, so tests can sign a webhook as the provider would.
      PAYMENT_WEBHOOK_SECRET: "dev-only-rail-connect-payment-webhook-secret",
      RAIL_TRUSTED_PROXY_HOPS: "1",
      RAIL_DEV_TOOLS: "1",
      RAIL_DEV_TOOLS_IN_PRODUCTION: "1",
      // Over any .env: the suite runs the rules planner, never a paid model.
      LLM_API_KEY: "",
    },
  },
});
