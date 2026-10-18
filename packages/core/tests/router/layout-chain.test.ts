import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { layoutChain } from "../../src/router/layout-chain";
import { createRouteIndex } from "../../src/router/scanner";

const ROOT = join(process.cwd(), "temp-layout-chain");
let DIR = ROOT;
let caseId = 0;

function fixture(files: Record<string, string>): void {
  DIR = join(ROOT, `case-${++caseId}`);
  for (const [file, body] of Object.entries(files)) {
    const full = join(DIR, file);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
}

const PAGE = `export default function Page() { return null; }`;
const LAYOUT = `export default function Layout({ children }) { return children; }`;

afterEach(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 1: the layout chain resolver
// ---------------------------------------------------------------------------

describe("layoutChain() — which layouts wrap a page", () => {
  it("lists every _layout.tsx from the routes root to the page's directory, outermost first", () => {
    fixture({
      "_layout.tsx": LAYOUT,
      "a/_layout.tsx": LAYOUT,
      "a/b/_layout.tsx": LAYOUT,
      "a/b/page.tsx": PAGE,
    });
    expect(layoutChain(DIR, join(DIR, "a/b/page.tsx"))).toEqual([
      join(DIR, "_layout.tsx"),
      join(DIR, "a/_layout.tsx"),
      join(DIR, "a/b/_layout.tsx"),
    ]);
  });

  it("missing levels — skips a directory without a layout", () => {
    fixture({ "a/b/_layout.tsx": LAYOUT, "a/b/c/page.tsx": PAGE });
    expect(layoutChain(DIR, join(DIR, "a/b/c/page.tsx"))).toEqual([join(DIR, "a/b/_layout.tsx")]);
  });

  it("no layouts — an empty chain", () => {
    fixture({ "a/page.tsx": PAGE });
    expect(layoutChain(DIR, join(DIR, "a/page.tsx"))).toEqual([]);
  });

  it("a page at the root gets only the root layout", () => {
    fixture({ "_layout.tsx": LAYOUT, "a/_layout.tsx": LAYOUT, "index.tsx": PAGE });
    expect(layoutChain(DIR, join(DIR, "index.tsx"))).toEqual([join(DIR, "_layout.tsx")]);
  });

  it("a sibling directory's layout does not wrap the page", () => {
    fixture({ "a/_layout.tsx": LAYOUT, "ab/page.tsx": PAGE });
    expect(layoutChain(DIR, join(DIR, "ab/page.tsx"))).toEqual([]);
  });

  it("dynamic segment directories — [id] and [...rest] layouts wrap their pages", () => {
    fixture({
      "users/[id]/_layout.tsx": LAYOUT,
      "users/[id]/posts/[...rest]/_layout.tsx": LAYOUT,
      "users/[id]/posts/[...rest]/index.tsx": PAGE,
    });
    expect(layoutChain(DIR, join(DIR, "users/[id]/posts/[...rest]/index.tsx"))).toEqual([
      join(DIR, "users/[id]/_layout.tsx"),
      join(DIR, "users/[id]/posts/[...rest]/_layout.tsx"),
    ]);
  });

  it("follows the file's directory, not an export const path override", () => {
    fixture({
      "a/_layout.tsx": LAYOUT,
      "a/moved.tsx": `export const path = "/elsewhere";\n${PAGE}`,
    });
    expect(layoutChain(DIR, join(DIR, "a/moved.tsx"))).toEqual([join(DIR, "a/_layout.tsx")]);
  });

  it("asks the given existence check instead of the disk", () => {
    const known = new Set(["routes/_layout.tsx", "routes/a/b/_layout.tsx"]);
    expect(layoutChain("routes", "routes/a/b/x.tsx", (file) => known.has(file))).toEqual([
      "routes/_layout.tsx",
      "routes/a/b/_layout.tsx",
    ]);
  });

  it("a page outside the routes directory — an empty chain", () => {
    expect(layoutChain("/app/routes", "/app/other/x.tsx", () => true)).toEqual([]);
  });
});

describe("createRouteIndex() — layout files", () => {
  it("lists every _layout.tsx under the routes directory", () => {
    fixture({
      "_layout.tsx": LAYOUT,
      "a/_layout.tsx": LAYOUT,
      "a/index.tsx": PAGE,
      "_ui/_layout.tsx": LAYOUT,
    });
    const index = createRouteIndex(DIR);
    expect(index.layoutFiles().sort()).toEqual([
      join(DIR, "_layout.tsx"),
      join(DIR, "a/_layout.tsx"),
    ]);
    // A layout is not a route.
    expect(index.entries().map((entry) => entry.path)).toEqual(["/a"]);
  });

  it("a layout with no default export — the table fails naming the file", () => {
    fixture({
      "a/_layout.tsx": `export function Layout({ children }) { return children; }`,
      "a/index.tsx": PAGE,
    });
    const index = createRouteIndex(DIR);
    expect(() => index.entries()).toThrow(join(DIR, "a/_layout.tsx"));
    expect(() => index.entries()).toThrow(/default export/);
  });

  it("update() picks up an added, fixed and removed layout", () => {
    fixture({ "a/index.tsx": PAGE });
    const index = createRouteIndex(DIR);
    expect(index.layoutFiles()).toEqual([]);

    const file = join(DIR, "a/_layout.tsx");
    writeFileSync(file, `export const x = 1;`);
    index.update(file);
    expect(() => index.entries()).toThrow(/default export/);

    writeFileSync(file, LAYOUT);
    index.update(file);
    expect(index.entries().length).toBe(1);
    expect(index.layoutFiles()).toEqual([file]);

    rmSync(file);
    index.update(file);
    expect(index.layoutFiles()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// PRD-125: a layout titleTemplate is checked when the routes are scanned
// ---------------------------------------------------------------------------

describe("createRouteIndex(): a layout titleTemplate", () => {
  function layoutWith(template: string): string {
    return `export const titleTemplate = ${template};\n${LAYOUT}`;
  }

  it("a literal without exactly one %s fails the table naming the file", () => {
    for (const bad of [`"Site"`, `"%s | %s"`]) {
      fixture({ "a/_layout.tsx": layoutWith(bad), "a/index.tsx": PAGE });
      const index = createRouteIndex(DIR);
      expect(() => index.entries()).toThrow(join(DIR, "a/_layout.tsx"));
      expect(() => index.entries()).toThrow(/titleTemplate .*exactly one "%s"/);
    }
  });

  it("a literal with one %s, or a computed value, passes", () => {
    fixture({
      "_layout.tsx": layoutWith(`"%s | Site"`),
      "a/_layout.tsx": layoutWith(`["Site", "only"].join(" ")`),
      "a/index.tsx": PAGE,
    });
    expect(createRouteIndex(DIR).entries().length).toBe(1);
  });

  it("update() clears the error once the template is fixed", () => {
    fixture({ "a/_layout.tsx": layoutWith(`"Site"`), "a/index.tsx": PAGE });
    const index = createRouteIndex(DIR);
    expect(() => index.entries()).toThrow(/titleTemplate/);
    const file = join(DIR, "a/_layout.tsx");
    writeFileSync(file, layoutWith(`"%s | Site"`));
    index.update(file);
    expect(index.entries().length).toBe(1);
  });
});
