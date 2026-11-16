import { readFileSync } from "node:fs";

import { defineConfig } from "@playwright/test";

import { e2ePort } from "./tests/e2e/e2e-port";
import { requireFreePort } from "./tests/e2e/e2e-port-guard";
import { linkFixturePackages } from "./tests/e2e/link-fixture-packages";

const PORT = e2ePort(3396);
requireFreePort(PORT, "playwright.production.config.ts");

// See playwright.config.ts: the links must exist before the server boots.
linkFixturePackages(__dirname);

// PRD-159 FR4: a fixture feed with one critical shield, signed by a test key whose public half
// a test-only preload pins (production pins no key yet). No private key is in the repo.
const SHIELD_FEED = `${__dirname}/tests/e2e-prod/fixtures/shield-feed.json`;
const SHIELD_KEYS = readFileSync(`${__dirname}/tests/e2e-prod/fixtures/shield-keys.json`, "utf8");
const KEYS_PRELOAD = "./packages/cli/tests/autopatch/test-keys-preload.ts";
// Read by tests/e2e-prod/shields.spec.ts: only this config pins the test key.
process.env.FAST_E2E_SHIELDS = "1";

/**
 * The suite that runs against a built app: the e2e fixture, built and started.
 *
 * Every behaviour PRD-39 restored was broken because nothing in this repo ever
 * ran `fast start`, while the dev suites all passed. A separate config rather
 * than a project in the dev one, because it needs its own server command, port
 * and a longer startup: it builds first.
 */
export default defineConfig({
  testDir: "./tests/e2e-prod",
  timeout: 30_000,
  retries: 1,
  expect: { timeout: 15_000 },
  workers: 1,
  use: {
    baseURL: `http://localhost:${PORT}`,
    headless: true,
  },
  webServer: {
    // Build then start: testing a stale bundle would defeat the point.
    command:
      "bun packages/cli/src/index.ts build tests/e2e/fixture-app && " +
      `bun --preload ${KEYS_PRELOAD} packages/cli/src/index.ts start tests/e2e/fixture-app --port ${PORT}`,
    port: PORT,
    timeout: 120_000,
    reuseExistingServer: false,
    // fast start builds email links on server.origin only (PRD-150).
    env: {
      FAST_E2E_ORIGIN: `http://localhost:${PORT}`,
      FAST_ADVISORY_FEED: SHIELD_FEED,
      FAST_TEST_ADVISORY_KEYS: SHIELD_KEYS.trim(),
    },
  },
});
