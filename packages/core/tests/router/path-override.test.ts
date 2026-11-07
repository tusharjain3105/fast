import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { scanRoutes } from "../../src/router/scanner";

const ROOT = join(process.cwd(), "temp-pages-path-override");
const PAGE = `export default function Page() { return null; }`;
let DIR = ROOT;
let caseId = 0;

function fixture(): void {
  DIR = join(ROOT, `case-${++caseId}`);
}

function write(relPath: string, content: string): void {
  const full = join(DIR, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

async function failure(): Promise<Error> {
  const error = await scanRoutes(DIR).then(
    () => null,
    (e: unknown) => e as Error,
  );
  if (error === null) throw new Error("expected scanRoutes to fail");
  return error;
}

afterEach(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

describe("export const path - override", () => {
  it("serves the file at the override instead of its file path", async () => {
    fixture();
    write("legacy-profile.tsx", `export const path = "/u/[id]";\n${PAGE}`);
    const routes = await scanRoutes(DIR);
    expect(routes.map((r) => [r.path, r.id])).toEqual([["/u/:id", "/u/[id]"]]);
  });

  it("takes a catch-all in the [...name] form of a file name", async () => {
    fixture();
    write("docs-page.tsx", `export const path = "/docs/[...rest]";\n${PAGE}`);
    const routes = await scanRoutes(DIR);
    expect(routes.map((r) => [r.path, r.id])).toEqual([["/docs/*rest", "/docs/[...rest]"]]);
  });

  it.each([
    ["/u/:id", "/u/[id]"],
    ["/docs/*rest", "/docs/[...rest]"],
    ["/files/*", "/files/[...slug]"],
    ["/u/:id/posts/*rest", "/u/[id]/posts/[...rest]"],
  ])("refuses the old %p syntax, showing the bracket form %p", async (value, hint) => {
    fixture();
    write("old.tsx", `export const path = ${JSON.stringify(value)};\n${PAGE}`);
    const error = await failure();
    expect(error.message).toContain("old.tsx");
    expect(error.message).toContain(`export const path = ${JSON.stringify(hint)}`);
  });

  it("keys a file-path route by its file-style id", async () => {
    fixture();
    write("users/[id].tsx", PAGE);
    write("docs/[...rest].tsx", PAGE);
    const routes = await scanRoutes(DIR);
    // Sorted by specificity: at the second segment :id outranks *rest.
    expect(routes.map((r) => [r.path, r.id])).toEqual([
      ["/users/:id", "/users/[id]"],
      ["/docs/*rest", "/docs/[...rest]"],
    ]);
  });

  it("rejects a path that is not a string literal, naming the file", async () => {
    fixture();
    write("dynamic.tsx", `const base = "/u";\nexport const path = base;\n${PAGE}`);
    const error = await failure();
    expect(error.message).toContain("dynamic.tsx");
    expect(error.message).toContain("string literal");
  });

  it.each([
    ["u/:id", "must start with /"],
    ["/u/", "must not end with /"],
    ["/u//x", "empty segment"],
    ["/files/[...rest]/x", "before the end"],
    ["/u/[]", "invalid parameter name"],
    ["/u/[1x]", "invalid parameter name"],
    ["/u/[id]/[id]", "twice"],
    ["/u/a[id]", "neither a plain segment"],
    ["/u/[id", "neither a plain segment"],
  ])("rejects %p", async (value, reason) => {
    fixture();
    write("bad.tsx", `export const path = ${JSON.stringify(value)};\n${PAGE}`);
    const error = await failure();
    expect(error.message).toContain("bad.tsx");
    expect(error.message).toContain(reason);
  });

  it("fails naming both files when an override collides with a file path", async () => {
    fixture();
    write("users/[id].tsx", PAGE);
    write("legacy.tsx", `export const path = "/users/[id]";\n${PAGE}`);
    const error = await failure();
    expect(error.message).toContain(join("users", "[id].tsx"));
    expect(error.message).toContain("legacy.tsx");
  });

  it("fails when two files name one URL's params differently", async () => {
    fixture();
    write("users/[id].tsx", PAGE);
    write("api.ts", `export const path = "/users/[userId]";\nexport const GET = () => 1;`);
    const error = await failure();
    expect(error.message).toContain("name its parameters differently");
  });

  it("merges disjoint capabilities across an override and a file path", async () => {
    fixture();
    write("users/[id].tsx", PAGE);
    write("api.ts", `export const path = "/users/[id]";\nexport const GET = () => 1;`);
    const routes = await scanRoutes(DIR);
    expect(routes).toHaveLength(1);
    expect(routes[0]?.hasPage).toBe(true);
    expect(Object.keys(routes[0]?.methods ?? {})).toEqual(["GET"]);
  });
});
