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
    g.record("pages/page.tsx", []);
    expect(g.affectedBy("pages/page.tsx")).toEqual(["pages/page.tsx"]);
  });

  it("reports the direct importer of a changed module", () => {
    const g = new ImportGraph();
    g.record("pages/page.tsx", ["lib/format.ts"]);
    expect(g.affectedBy("lib/format.ts").sort()).toEqual(["lib/format.ts", "pages/page.tsx"]);
  });

  it("follows importers transitively", () => {
    const g = new ImportGraph();
    g.record("pages/page.tsx", ["lib/a.ts"]);
    g.record("lib/a.ts", ["lib/b.ts"]);
    expect(g.affectedBy("lib/b.ts").sort()).toEqual(["lib/a.ts", "lib/b.ts", "pages/page.tsx"]);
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
    g.record("pages/page.tsx", []);
    expect(g.affectedBy("lib/new.ts")).toEqual(["lib/new.ts"]);

    g.record("pages/page.tsx", ["lib/new.ts"]);
    expect(g.affectedBy("lib/new.ts").sort()).toEqual(["lib/new.ts", "pages/page.tsx"]);
  });

  it("drops an edge removed from a file", () => {
    const g = new ImportGraph();
    g.record("pages/page.tsx", ["lib/old.ts"]);
    g.record("pages/page.tsx", []);
    expect(g.affectedBy("lib/old.ts")).toEqual(["lib/old.ts"]);
  });

  it("fans out to every importer of a shared module", () => {
    const g = new ImportGraph();
    g.record("pages/a.tsx", ["lib/shared.ts"]);
    g.record("pages/b.tsx", ["lib/shared.ts"]);
    expect(g.affectedBy("lib/shared.ts").sort()).toEqual([
      "lib/shared.ts",
      "pages/a.tsx",
      "pages/b.tsx",
    ]);
  });
});

describe("modules that must not be swapped", () => {
  it("treats a .server module as reload-only", () => {
    // A .server module never reaches the browser, so there is nothing mounted
    // to swap. Its importers still need the server's new behaviour, which only
    // a reload delivers.
    const g = new ImportGraph();
    g.record("pages/page.tsx", ["lib/db.server.ts"]);
    expect(g.reloadOnly("lib/db.server.ts")).toBe(true);
    expect(g.reloadOnly("lib/format.ts")).toBe(false);
  });

  it("treats a route handler module as reload-only", () => {
    const g = new ImportGraph();
    expect(g.reloadOnly("pages/api/riffs/route.ts")).toBe(true);
    expect(g.reloadOnly("pages/live/ws.ts")).toBe(true);
  });
});

// --- Reading edges out of served module code ---
//
// The dev server rewrites relative specifiers to project-absolute paths before
// it sends a module, so the edges the graph needs are already in the output it
// is about to serve.

describe("projectImports", () => {
  it("returns the module id the graph keys on, without the leading slash", () => {
    expect(projectImports('import { fmt } from "/pages/lib/format.ts";')).toEqual([
      "pages/lib/format.ts",
    ]);
  });

  it("drops the query, so a versioned re-import records the same edge", () => {
    // Otherwise the second save records "format.ts?v=1" as a separate module
    // and the component stops being reachable from the file you edited.
    expect(projectImports('import { fmt } from "/pages/lib/format.ts?v=1";')).toEqual([
      "pages/lib/format.ts",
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
    expect(projectImports('import "/pages/global.css?import";')).toEqual(["pages/global.css"]);
  });
});
