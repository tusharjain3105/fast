import { defineConfig } from "@playwright/test";

import { e2ePort } from "./tests/e2e/e2e-port";
import { requireFreePort } from "./tests/e2e/e2e-port-guard";
import { linkFixturePackages } from "./tests/e2e/link-fixture-packages";

linkFixturePackages(__dirname);

const PORT = e2ePort(3101);
requireFreePort(PORT, "playwright.start.config.ts");

/**
 * The framework fixture under `fast build` + `fast start`: the socket and
 * loader paths must behave the same on a built server as under `fast dev`.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: [
    "socket.spec.ts",
    "loader.spec.ts",
    "http-error.spec.ts",
    "cors.spec.ts",
    "page-titles.spec.ts",
    "seo-tags.spec.ts",
    "icons.spec.ts",
    "page-returns.spec.ts",
    "active-links.spec.ts",
    "csp.spec.ts",
    "csp-sweep.spec.ts",
    "lazy-routes.spec.ts",
    "csrf.spec.ts",
    "cleanup.spec.ts",
    "preferences.spec.ts",
    "persisted-state.spec.ts",
    "validation.spec.ts",
    "form-posts.spec.ts",
    "body-post.spec.ts",
    "routes-object.spec.ts",
    "inner-html.spec.ts",
    "markdown.spec.ts",
    "markdown-pages.spec.ts",
  ],
  timeout: 30_000,
  retries: 1,
  workers: 1,
  use: { baseURL: `http://localhost:${PORT}`, headless: true },
  webServer: {
    // Run from the app, as riffline's production config does: `fast build <dir>`
    // from another cwd lays the client bundle out relative to that cwd, so
    // /.fast/dist/client-entry.js 404s on start.
    cwd: "tests/e2e/fixture-app",
    command:
      "bun ../../../packages/cli/src/index.ts build && " +
      `bun ../../../packages/cli/src/index.ts start --port ${PORT}`,
    port: PORT,
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
