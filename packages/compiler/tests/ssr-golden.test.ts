import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { linkFixturePackages } from "../../../tests/e2e/link-fixture-packages";
import type { GoldenFixture, GoldenOutput } from "./helpers/render-app";

const EXPECTED_KEYS = JSON.parse(
  readFileSync(join(import.meta.dir, "fixtures", "ssr-golden-keys.json"), "utf8"),
) as Record<string, string[]>;

// The golden test for the SSR compile target: every page, nested in its
// layouts, and every layout of the e2e fixture app, the blog starter, the
// website, landing-v2 and the bench app, rendered once through jsx() and once compiled to
// templates. Markup and hydration state must match byte for byte.
//
// It must not pass by rendering nothing: no module may fail to import, a page
// may throw only when listed below with the reason, no file may fall back from
// the templates, and the set of pages that render is exactly the one in
// fixtures/ssr-golden-keys.json (regenerate it when a page is added or removed).

const REPO = resolve(import.meta.dir, "..", "..", "..");
const RENDER_APP = join(import.meta.dir, "helpers", "render-app.ts");

interface GoldenApp {
  dir: string;
  fixture: GoldenFixture;
  /** Route files whose render is expected to throw, with the reason. */
  expectedThrows: Record<string, string>;
}

const APPS: GoldenApp[] = [
  {
    dir: "tests/e2e/fixture-app",
    fixture: { params: { id: "42", kind: "404" } },
    expectedThrows: {
      "routes/binding/bad-select/index.tsx":
        "binds a multiple <select> to a string signal, which the binding e2e expects to throw",
      "routes/body-post/index.tsx":
        "its loader calls csrfToken(), which sets a cookie and so needs a request; the harness has none",
      "routes/csrf/index.tsx":
        "its loader calls csrfToken(), which sets a cookie and so needs a request; the harness has none",
      "routes/flow-page/index.tsx":
        "it calls a flow's use(), which reads the flow store fast dev opens; the harness has none",
      "routes/flow-page/user.tsx":
        "it calls a flow's use(), which reads the flow store fast dev opens; the harness has none",
      "routes/flow-page/forms.tsx":
        "it calls a flow's use(), which reads the flow store fast dev opens; the harness has none",
      "routes/flow-strict.tsx":
        "it calls a flow's use(), which reads the flow store fast dev opens; the harness has none",
      "routes/flow-page/indirect.tsx":
        "its component calls a flow's use(), which reads the flow store fast dev opens; the harness has none",
      "routes/flow-signin/index.tsx":
        "it calls a flow's use(), which reads the flow store fast dev opens; the harness has none",
      "routes/flow-steps/index.tsx":
        "it calls a flow's use(), which reads the flow store fast dev opens; the harness has none",
      "routes/flow-ux/index.tsx":
        "it calls a flow's use(), which reads the flow store fast dev opens; the harness has none",
      "routes/flow-ux/expiry.tsx":
        "it calls a flow's use(), which reads the flow store fast dev opens; the harness has none",
    },
  },
  {
    // An in-memory database, migrated and seeded, so the article list, an
    // article with comments, and a signed-in author's drafts all render.
    dir: "apps/starters/blog",
    fixture: { memoryDb: true, sessionEmail: "Ada", params: { slug: "hello-fast" } },
    expectedThrows: {
      "routes/login/index.tsx":
        "it calls a flow's use(), which reads the flow store fast dev opens; the harness has none",
    },
  },
  {
    dir: "apps/website",
    fixture: { params: { slug: "why-fast" } },
    expectedThrows: {},
  },
  { dir: "apps/landing-v2", fixture: {}, expectedThrows: {} },
  { dir: "bench/suites/server/apps/fast", fixture: {}, expectedThrows: {} },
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

// Where two renders first differ, with some context, so a failure shows the
// bytes that differ rather than the start of two long strings.
function difference(
  route: string,
  ssr: string,
  dom: string,
): { route: string; at: number; ssr: string; dom: string } {
  if (ssr === dom) return { route, at: -1, ssr: "", dom: "" };
  let at = 0;
  while (at < ssr.length && at < dom.length && ssr[at] === dom[at]) at++;
  const from = Math.max(0, at - 80);
  return { route, at, ssr: ssr.slice(from, at + 80), dom: dom.slice(from, at + 80) };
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
        const ssrHtml = ssr.renders[route] ?? "";
        const domHtml = dom.renders[route] ?? "";
        expect(difference(route, ssrHtml, domHtml)).toEqual({ route, at: -1, ssr: "", dom: "" });
      }

      const imports = Object.entries(dom.renders).filter(([, html]) =>
        html.startsWith("IMPORT THREW"),
      );
      expect(imports).toEqual([]);

      const unexpected = Object.entries(dom.renders).filter(
        ([key, html]) => html.startsWith("THREW") && !(routeFile(key) in app.expectedThrows),
      );
      expect(unexpected).toEqual([]);

      expect(dom.fallbacks).toEqual({});
      expect(ssr.fallbacks).toEqual({});

      const rendered = Object.keys(dom.renders).filter(
        (key) => !(dom.renders[key] as string).startsWith("THREW"),
      );
      expect(rendered).toEqual(EXPECTED_KEYS[app.dir] as string[]);
    }, 60_000);
  }
});
