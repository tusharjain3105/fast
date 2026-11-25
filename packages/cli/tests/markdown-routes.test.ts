import { afterAll, describe, expect, it } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { createRouteIndex } from "../../core/src/router/scanner";
import { noteStrayMarkdown } from "../src/route-export-warnings";
import { routeCheckPath, routeMapPath, writeRouteMap } from "../src/route-map";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

// PRD-164 task 2: a .md file under routes/ is a page at its file path, in the route scan,
// the route map and the `routes` object.

const DIR = fixtureDir("markdown-routes");
const ASSETS = join(import.meta.dir, "..", "..", "core", "src", "assets.d.ts");

afterAll(() => rmSync(DIR, { recursive: true, force: true }));

const FILES = {
  "routes/index.tsx": "export default function Home(): null {\n  return null;\n}\n",
  "routes/about.md": "---\ntitle: About us\ndescription: Who we are.\n---\n# About\n",
  "routes/docs/index.md": "# Docs\n",
  "routes/blog/hello-world.md": "# Hello\n",
  "routes/(legal)/terms.md": "# Terms\n",
  "routes/_draft.md": "# Not a page\n",
  "routes/broken.md": "---\ntitle: [\n---\n# Broken\n",
  "client/assets.d.ts": `/// <reference path=${JSON.stringify(ASSETS)} />\n`,
};

// ---------------------------------------------------------------------------
// Task 2: the route scan
// ---------------------------------------------------------------------------

describe("route scan: .md pages", () => {
  it("serves each .md file at its path, keyed like a .tsx page", () => {
    writeFixture(DIR, FILES);
    const routes = join(DIR, "routes");
    const scanned = Object.fromEntries(
      createRouteIndex(routes)
        .files()
        .map((file) => [
          relative(routes, file.filePath).split(sep).join("/"),
          { path: file.routePath, id: file.id, key: file.key.join(".") },
        ]),
    );
    expect(scanned).toEqual({
      "index.tsx": { path: "/", id: "/", key: "index" },
      "about.md": { path: "/about", id: "/about", key: "about" },
      "docs/index.md": { path: "/docs", id: "/docs", key: "docs.index" },
      "blog/hello-world.md": {
        path: "/blog/hello-world",
        id: "/blog/hello-world",
        key: "blog.helloWorld",
      },
      "(legal)/terms.md": { path: "/terms", id: "/terms", key: "terms" },
      "broken.md": { path: "/broken", id: "/broken", key: "broken" },
    });
  });

  it("a .md page is a page, with its title and description read without running it", () => {
    writeFixture(DIR, FILES);
    const index = createRouteIndex(join(DIR, "routes"));
    const about = index.files().find((file) => file.routePath === "/about");
    expect(about?.exports.literals).toEqual({ title: "About us", description: "Who we are." });
    const entry = index.entries().find((route) => route.path === "/about");
    expect(entry?.hasPage).toBe(true);
    expect(entry?.filePath.endsWith("about.md")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Task 2: .fast/routes.d.ts and the routes object
// ---------------------------------------------------------------------------

describe("route map: .md pages", () => {
  it("imports a .md route with its extension, and types routes.about", () => {
    writeFixture(DIR, {
      ...FILES,
      "client/use.ts": `import { routes, type RoutePath } from "@fast/core";

export const about: "/about" = routes.about;
export const docs: "/docs" = routes.docs.index;
export const hello: "/blog/hello-world" = routes.blog.helloWorld;
export const terms: RoutePath = routes.terms;
// @ts-expect-error _draft.md is not a route
routes.draft;
`,
    });
    writeRouteMap(DIR, createRouteIndex(join(DIR, "routes")).files());
    const check = readFileSync(routeCheckPath(DIR), "utf8");
    expect(check).toContain('typeof import("../routes/about.md")');
    expect(readFileSync(routeMapPath(DIR), "utf8")).toContain('about: "/about"');
    const result = typecheck(DIR);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// Task 2: a README, CHANGELOG... under routes/ is served, with a warning
// ---------------------------------------------------------------------------

describe("noteStrayMarkdown(): repository files under routes/", () => {
  it("warns once per README, CHANGELOG, LICENSE, CONTRIBUTING or CODE_OF_CONDUCT, any case", () => {
    writeFixture(DIR, {
      ...FILES,
      "routes/README.md": "# Readme\n",
      "routes/docs/changelog.md": "# Changes\n",
      "routes/License.md": "# License\n",
      "routes/CONTRIBUTING.md": "# Contributing\n",
      "routes/code_of_conduct.md": "# Conduct\n",
      "routes/_README.md": "# Kept out\n",
      "routes/readme-first.md": "# Not a repository file\n",
      "routes/README.tsx": "export default function Readme(): null {\n  return null;\n}\n",
    });
    const routes = join(DIR, "routes");
    const files = createRouteIndex(routes).files();
    const lines: string[] = [];
    const seen = new Set<string>();
    noteStrayMarkdown(files, routes, seen, (line) => lines.push(line), "routes");
    noteStrayMarkdown(files, routes, seen, (line) => lines.push(line), "routes");
    expect(lines.sort()).toEqual([
      "[routes] routes/CONTRIBUTING.md is served at /CONTRIBUTING; rename it to _CONTRIBUTING.md to keep it out of routes",
      "[routes] routes/License.md is served at /License; rename it to _License.md to keep it out of routes",
      "[routes] routes/README.md is served at /README; rename it to _README.md to keep it out of routes",
      "[routes] routes/code_of_conduct.md is served at /code_of_conduct; rename it to _code_of_conduct.md to keep it out of routes",
      "[routes] routes/docs/changelog.md is served at /docs/changelog; rename it to _changelog.md to keep it out of routes",
    ]);
  });
});
