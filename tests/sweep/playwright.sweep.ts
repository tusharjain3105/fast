import { defineConfig } from "@playwright/test";

// Standalone config for exploratory bug sweeps: no fixture webServer, no
// retries (a retry hides flakiness, which is itself a finding), one worker so
// the dev server's per-request compilation doesn't race.
export default defineConfig({
  testDir: ".",
  timeout: 45_000,
  retries: 0,
  workers: 1,
  reporter: "line",
  use: { headless: true },
});
