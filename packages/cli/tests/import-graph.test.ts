// PRD-46 criterion 3 — which modules an edit affects.
//
// A component's own file is the easy case. Editing lib/format.ts changes what
// every component importing it renders, and the dev server has no idea: it
// watches files, not the module graph. Without this, editing a shared helper
// updates nothing and the page silently keeps the old behaviour.

import { describe, expect, it } from "bun:test";

import { ImportGraph, importSpecifiers, projectImports } from "../src/import-graph";

describe("importSpecifiers", () => {
  it("finds static imports", () => {
    const src = `
      import { formatDate } from "./lib/format";
      import Default from "../shared/thing";
      import "./global.css";
    `;
    expect(importSpecifiers(src)).toEqual(["./lib/format", "../shared/thing", "./global.css"]);
  });

  it("finds dynamic imports, which is how the server boundary is crossed", () => {
    const src = `const { readFeed } = await import("./feed-loader.server");`;
    expect(importSpecifiers(src)).toEqual(["./feed-loader.server"]);
  });

  it("ignores the word import inside a string or a comment", () => {
    const src = `// import { x } from "./nope"\nconst s = 'import "./also-nope"';`;
    expect(importSpecifiers(src)).toEqual([]);
  });

  it("returns each specifier once even when imported twice", () => {
    const src = `import { a } from "./x";\nimport { b } from "./x";`;
    expect(importSpecifiers(src)).toEqual(["./x"]);
  });
});

describe("ImportGraph", () => {
  it("reports a module with no importers as affecting only itself", () => {
    const g = new ImportGraph();
    g.record("routes/page.tsx", []);
    expect(g.affectedBy("routes/page.tsx")).toEqual(["routes/page.tsx"]);
  });

  it("reports the direct importer of a changed module", () => {
    const g = new ImportGraph();
    g.record("routes/page.tsx", ["lib/format.ts"]);
    expect(g.affectedBy("lib/format.ts").sort()).toEqual(["lib/format.ts", "routes/page.tsx"]);
  });

  it("follows importers transitively", () => {
    const g = new ImportGraph();
    g.record("routes/page.tsx", ["lib/a.ts"]);
    g.record("lib/a.ts", ["lib/b.ts"]);
    expect(g.affectedBy("lib/b.ts").sort()).toEqual(["lib/a.ts", "lib/b.ts", "routes/page.tsx"]);
  });

  it("terminates on a cycle and visits each module once", () => {
    const g = new ImportGraph();
    g.record("a.ts", ["b.ts"]);
    g.record("b.ts", ["a.ts"]);
    const affected = g.affectedBy("a.ts").sort();
    expect(affected).toEqual(["a.ts", "b.ts"]);
  });

  it("follows an edge added after the first record", () => {
    // A file that gains an import must be followed on the next change, or the
    // graph goes stale the moment anyone writes an import statement.
    const g = new ImportGraph();
    g.record("routes/page.tsx", []);
    expect(g.affectedBy("lib/new.ts")).toEqual(["lib/new.ts"]);

    g.record("routes/page.tsx", ["lib/new.ts"]);
    expect(g.affectedBy("lib/new.ts").sort()).toEqual(["lib/new.ts", "routes/page.tsx"]);
  });

  it("drops an edge removed from a file", () => {
    const g = new ImportGraph();
    g.record("routes/page.tsx", ["lib/old.ts"]);
    g.record("routes/page.tsx", []);
    expect(g.affectedBy("lib/old.ts")).toEqual(["lib/old.ts"]);
  });

  it("fans out to every importer of a shared module", () => {
    const g = new ImportGraph();
    g.record("routes/a.tsx", ["lib/shared.ts"]);
    g.record("routes/b.tsx", ["lib/shared.ts"]);
    expect(g.affectedBy("lib/shared.ts").sort()).toEqual([
      "lib/shared.ts",
      "routes/a.tsx",
      "routes/b.tsx",
    ]);
  });
});

describe("modules that must not be swapped", () => {
  it("treats a .server module as reload-only", () => {
    // A .server module never reaches the browser, so there is nothing mounted
    // to swap. Its importers still need the server's new behaviour, which only
    // a reload delivers.
    const g = new ImportGraph();
    g.record("routes/page.tsx", ["lib/db.server.ts"]);
    expect(g.reloadOnly("lib/db.server.ts")).toBe(true);
    expect(g.reloadOnly("lib/format.ts")).toBe(false);
  });

  it("treats a route handler module as reload-only", () => {
    const g = new ImportGraph();
    expect(g.reloadOnly("routes/api/riffs/route.ts")).toBe(true);
    expect(g.reloadOnly("routes/live/ws.ts")).toBe(true);
  });

  it("treats a layout as reload-only, since no layout instance is recorded to swap", () => {
    // Swapping only the page under a layout splits a shared module in two: the
    // page binds to the fresh copy while the layout keeps the old one.
    const g = new ImportGraph();
    expect(g.reloadOnly("routes/_layout.tsx")).toBe(true);
    expect(g.reloadOnly("routes/(app)/_layout.tsx")).toBe(true);
    expect(g.reloadOnly("routes/layout.tsx")).toBe(false);
  });
});

describe("ImportGraph.has", () => {
  it("knows a module the browser requested and the modules it imports", () => {
    const g = new ImportGraph();
    g.record("routes/page.tsx", ["components/badge.tsx"]);
    expect(g.has("routes/page.tsx")).toBe(true);
    expect(g.has("components/badge.tsx")).toBe(true);
    expect(g.has("e2e/home.spec.ts")).toBe(false);
  });
});

// --- Reading edges out of served module code ---
//
// The dev server rewrites relative specifiers to project-absolute paths before
// it sends a module, so the edges the graph needs are already in the output it
// is about to serve.

describe("projectImports", () => {
  it("returns the module id the graph keys on, without the leading slash", () => {
    expect(projectImports('import { fmt } from "/routes/lib/format.ts";')).toEqual([
      "routes/lib/format.ts",
    ]);
  });

  it("drops the query, so a versioned re-import records the same edge", () => {
    // Otherwise the second save records "format.ts?v=1" as a separate module
    // and the component stops being reachable from the file you edited.
    expect(projectImports('import { fmt } from "/routes/lib/format.ts?v=1";')).toEqual([
      "routes/lib/format.ts",
    ]);
  });

  it("ignores the framework and npm packages", () => {
    expect(
      projectImports('import { h } from "/@fast/core/index.ts";\nimport z from "/@npm/zod";'),
    ).toEqual([]);
  });

  it("ignores a bare specifier", () => {
    expect(projectImports('import z from "zod";')).toEqual([]);
  });

  it("records a stylesheet import, so a component edit can be traced through it", () => {
    expect(projectImports('import "/routes/global.css?import";')).toEqual(["routes/global.css"]);
  });
});
