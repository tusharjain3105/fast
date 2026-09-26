import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseSync } from "oxc-parser";

import { SIGNAL_FACTORIES, STORE_FACTORIES, transform } from "../src/index";

// ---------------------------------------------------------------------------
// PRD-59 Task 1: form() and query() are reactive roots
// ---------------------------------------------------------------------------

describe("transform() - form() and query() as reactive roots", () => {
  it("{f.name.error} is wrapped in compute()", () => {
    const src = `
      const f = form({ fields: { name: { value: "" } } });
      function Foo() { return <p>{f.name.error}</p>; }
    `;
    const { code, hasComputeWraps } = transform("test.tsx", src);
    expect(code).toContain("compute(() => f.name.error)");
    expect(hasComputeWraps).toBe(true);
  });

  it("{q.loading} is wrapped in compute()", () => {
    const src = `
      const q = query(() => fetch("/x"));
      function Foo() { return <p>{q.loading}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => q.loading)");
  });

  it("{f.name.value} gets exactly one wrap and no doubled .value", () => {
    const src = `
      const f = form({ fields: { name: { value: "" } } });
      function Foo() { return <p>{f.name.value}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => f.name.value)");
    expect(code).not.toContain(".value.value");
    expect(code.match(/compute\(/g)?.length).toBe(1);
  });

  it("a bare form identifier gets no .value appended", () => {
    const src = `
      const f = form({ fields: { name: { value: "" } } });
      function Foo() { return <p>{f.valid ? "ok" : "no"}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('compute(() => f.valid ? "ok" : "no")');
    expect(code).not.toContain("f.value");
  });
});

// ---------------------------------------------------------------------------
// PRD-59 Task 1: recurrence guard
// ---------------------------------------------------------------------------

// Value exports of @fast/core's reactivity layer that are not factories of
// reactive values. Anything exported from ./reactivity/* and missing from both
// this list and the compiler's factory lists is a primitive the compiler cannot
// see, which is how form() and query() went unnoticed.
const NOT_FACTORIES = new Set([
  "batch",
  "bind",
  "getActiveEffect",
  "withTracking",
  "__fastDevName",
  "_installDevtools",
  "_getEventHandlerMap",
  "_nextEventId",
  "_resetEventRegistry",
  "_setSSR",
]);

function reactivityValueExports(entry: string): string[] {
  const path = join(import.meta.dir, "../../core/src", entry);
  const { program } = parseSync(path, readFileSync(path, "utf8"), { sourceType: "module" });
  const names: string[] = [];
  for (const stmt of program.body) {
    if (stmt.type !== "ExportNamedDeclaration") continue;
    if (stmt.exportKind === "type") continue;
    if (!stmt.source?.value.startsWith("./reactivity/")) continue;
    for (const spec of stmt.specifiers) {
      if (spec.exportKind === "type") continue;
      if (spec.exported.type === "Identifier") names.push(spec.exported.name);
    }
  }
  return names;
}

describe("compiler factory list - recurrence guard", () => {
  it("every reactive factory exported by @fast/core is known to the compiler", () => {
    const exported = new Set([
      ...reactivityValueExports("index.ts"),
      ...reactivityValueExports("client.ts"),
    ]);
    expect(exported.size).toBeGreaterThan(0);
    const unknown = [...exported].filter(
      (name) =>
        !NOT_FACTORIES.has(name) && !SIGNAL_FACTORIES.has(name) && !STORE_FACTORIES.has(name),
    );
    expect(unknown).toEqual([]);
  });

  it("form and query are store-grouped, not signal-grouped", () => {
    expect(STORE_FACTORIES.has("form")).toBe(true);
    expect(STORE_FACTORIES.has("query")).toBe(true);
    expect(SIGNAL_FACTORIES.has("form")).toBe(false);
    expect(SIGNAL_FACTORIES.has("query")).toBe(false);
  });
});
