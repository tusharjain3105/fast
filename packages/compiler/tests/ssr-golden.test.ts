import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { linkFixturePackages } from "../../../tests/e2e/link-fixture-packages";

// The golden test for the SSR compile target: every page and layout of the e2e
// fixture app, the blog starter, the website and the bench app, rendered once
// through jsx() and once compiled to templates. The markup and hydration state
// must match byte for byte.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const RENDER_APP = join(import.meta.dir, "helpers", "render-app.ts");

const APPS = [
  "tests/e2e/fixture-app",
  "apps/starters/blog",
  "apps/website",
  "bench/suites/server/apps/fast",
];

let outDir: string;

beforeAll(() => {
  outDir = mkdtempSync(join(tmpdir(), "fast-ssr-golden-"));
  // The e2e fixture is not a workspace member; its e2e run links @fast/* in the
  // same way. Done here, before the renderer starts: Bun caches what the app's
  // directory held when the process began.
  linkFixturePackages(REPO);
});

afterAll(() => {
  rmSync(outDir, { recursive: true, force: true });
});

function renderApp(app: string, target: "dom" | "ssr"): Record<string, string> {
  const outFile = join(outDir, `${app.replaceAll("/", "-")}-${target}.json`);
  const run = Bun.spawnSync(["bun", RENDER_APP, join(REPO, app), target, outFile], {
    cwd: join(REPO, app),
    env: { ...process.env, NODE_ENV: "production" },
  });
  if (run.exitCode !== 0) {
    throw new Error(`render-app ${app} ${target} failed:\n${run.stderr.toString()}`);
  }
  return JSON.parse(readFileSync(outFile, "utf8")) as Record<string, string>;
}

describe("SSR compile target — golden renders of every app page", () => {
  for (const app of APPS) {
    it(`renders ${app} identically through both targets`, () => {
      const dom = renderApp(app, "dom");
      const ssr = renderApp(app, "ssr");
      expect(Object.keys(ssr)).toEqual(Object.keys(dom));
      for (const route of Object.keys(dom)) {
        expect({ route, html: ssr[route] }).toEqual({ route, html: dom[route] });
      }
      const rendered = Object.values(dom).filter((html) => !html.startsWith("THREW"));
      expect(rendered.length).toBeGreaterThan(0);
    }, 60_000);
  }
});
