import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { linkFixturePackages } from "../../../tests/e2e/link-fixture-packages";
import type { GoldenFixture, GoldenOutput } from "./helpers/render-app";

// The golden test for the SSR compile target: every page, nested in its
// layouts, and every layout of the e2e fixture app, the blog starter, the
// website and the bench app, rendered once through jsx() and once compiled to
// templates. Markup and hydration state must match byte for byte.
//
// It must not pass by rendering nothing: no module may fail to import, a page
// may throw only when listed below with the reason, and each app has a floor of
// pages that render.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const RENDER_APP = join(import.meta.dir, "helpers", "render-app.ts");

interface GoldenApp {
  dir: string;
  fixture: GoldenFixture;
  minRendered: number;
  /** Route files whose render is expected to throw, with the reason. */
  expectedThrows: Record<string, string>;
}

const APPS: GoldenApp[] = [
  {
    dir: "tests/e2e/fixture-app",
    fixture: { params: { id: "42", kind: "404" } },
    minRendered: 40,
    expectedThrows: {
      "routes/binding/bad-select/index.tsx":
        "binds a multiple <select> to a string signal, which the binding e2e expects to throw",
    },
  },
  {
    // An in-memory database, migrated and seeded, so the article list, an
    // article with comments, and a signed-in author's drafts all render.
    dir: "apps/starters/blog",
    fixture: { memoryDb: true, sessionEmail: "Ada", params: { slug: "hello-fast" } },
    minRendered: 22,
    expectedThrows: {},
  },
  {
    dir: "apps/website",
    fixture: { params: { slug: "why-fast" } },
    minRendered: 33,
    expectedThrows: {},
  },
  { dir: "bench/suites/server/apps/fast", fixture: {}, minRendered: 2, expectedThrows: {} },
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

function renderApp(app: GoldenApp, target: "dom" | "ssr"): GoldenOutput {
  const outFile = join(outDir, `${app.dir.replaceAll("/", "-")}-${target}.json`);
  const run = Bun.spawnSync(
    ["bun", RENDER_APP, join(REPO, app.dir), target, outFile, JSON.stringify(app.fixture)],
    {
      cwd: join(REPO, app.dir),
      env: {
        ...process.env,
        NODE_ENV: "production",
        // The blog refuses its public dev secret in production.
        SESSION_SECRET: "golden-test-session-secret-0123456789abcdef",
      },
    },
  );
  if (run.exitCode !== 0) {
    throw new Error(`render-app ${app.dir} ${target} failed:\n${run.stderr.toString()}`);
  }
  return JSON.parse(readFileSync(outFile, "utf8")) as GoldenOutput;
}

function routeFile(key: string): string {
  return key.replace(/ \[.*$/, "");
}

describe("SSR compile target - golden renders of every app page", () => {
  for (const app of APPS) {
    it(`renders ${app.dir} identically through both targets`, () => {
      const dom = renderApp(app, "dom");
      const ssr = renderApp(app, "ssr");

      const skipped = Object.entries(dom.skipped);
      if (skipped.length > 0) {
        console.log(
          `${app.dir} skipped: ${skipped.map(([file, why]) => `${file} (${why})`).join(", ")}`,
        );
      }
      expect(ssr.skipped).toEqual(dom.skipped);

      expect(Object.keys(ssr.renders)).toEqual(Object.keys(dom.renders));
      for (const route of Object.keys(dom.renders)) {
        expect({ route, html: ssr.renders[route] }).toEqual({ route, html: dom.renders[route] });
      }

      const imports = Object.entries(dom.renders).filter(([, html]) =>
        html.startsWith("IMPORT THREW"),
      );
      expect(imports).toEqual([]);

      const unexpected = Object.entries(dom.renders).filter(
        ([key, html]) => html.startsWith("THREW") && !(routeFile(key) in app.expectedThrows),
      );
      expect(unexpected).toEqual([]);

      const rendered = Object.values(dom.renders).filter((html) => !html.startsWith("THREW"));
      expect(rendered.length).toBeGreaterThanOrEqual(app.minRendered);
    }, 60_000);
  }
});
