import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { createRouteIndex, legacyAliasHint, scanRoutes } from "../../src/router/scanner";

// PRD-74 FR4: index is the only filename that adds no segment.

const ROOT = join(process.cwd(), "temp-legacy-aliases");
const DIR = join(ROOT, "routes");
const PAGE = `export default function Page() { return null; }`;

function write(relPath: string, content: string): void {
  const full = join(DIR, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

describe("page and route - ordinary names", () => {
  it("serves page.tsx and route.ts under their own segment", async () => {
    rmSync(DIR, { recursive: true, force: true });
    write("blog/page.tsx", PAGE);
    write("api/route.ts", `export const GET = () => 1;`);
    write("index.tsx", PAGE);
    write("docs/index.tsx", PAGE);
    const routes = await scanRoutes(DIR);
    expect(routes.map((r) => [r.path, r.id]).sort()).toEqual([
      ["/", "/"],
      ["/api/route", "/api/route"],
      ["/blog/page", "/blog/page"],
      ["/docs", "/docs"],
    ]);
  });
});

describe("legacyAliasHint() - the one-line dev hint", () => {
  it("names the URL the file now serves and the rename that restores the old one", () => {
    rmSync(DIR, { recursive: true, force: true });
    write("blog/page.tsx", PAGE);
    const [file] = createRouteIndex(DIR).files();
    const hint = legacyAliasHint(file, DIR);
    expect(hint).toContain("routes/blog/page.tsx");
    expect(hint).toContain("/blog/page");
    expect(hint).toContain("index.tsx");
    expect(hint).toContain("serve /blog");
  });

  it("names the configured routes directory relative to the app", () => {
    rmSync(DIR, { recursive: true, force: true });
    write("blog/page.tsx", PAGE);
    const [file] = createRouteIndex(DIR).files();
    expect(legacyAliasHint(file, DIR, "src/app")).toContain("src/app/blog/page.tsx");
  });

  it("says nothing for index, any other name, or a file with a path override", () => {
    rmSync(DIR, { recursive: true, force: true });
    write("index.tsx", PAGE);
    write("about.tsx", PAGE);
    write("legacy/page.tsx", `export const path = "/old";\n${PAGE}`);
    for (const file of createRouteIndex(DIR).files()) expect(legacyAliasHint(file, DIR)).toBeNull();
  });
});
