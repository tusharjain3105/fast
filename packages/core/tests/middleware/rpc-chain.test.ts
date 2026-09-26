// PRD-48 criterion 4: which chain an rpc call runs.
//
// Derived from where the function was defined, which the registry recorded at
// startup, and never from anything in the request. The property worth having
// is that moving a function into a protected directory protects it, and that
// forgetting to think about it leaves you with the root chain rather than
// with nothing.

import { describe, expect, it } from "bun:test";

import { pathnameForModule } from "../../src/middleware/rpc-chain";

const PAGES = "/app/pages";

describe("pathnameForModule() — mapping a module to its directory", () => {
  it("maps a module in a subdirectory to that directory's path", () => {
    expect(pathnameForModule("/app/pages/admin/actions.server.ts", PAGES)).toBe("/admin");
  });

  it("maps a module at the pages root to /", () => {
    expect(pathnameForModule("/app/pages/actions.server.ts", PAGES)).toBe("/");
  });

  it("maps a nested module to its full directory path", () => {
    expect(pathnameForModule("/app/pages/admin/users/actions.server.ts", PAGES)).toBe(
      "/admin/users",
    );
  });

  it("converts a dynamic directory to router form", () => {
    expect(pathnameForModule("/app/pages/users/[id]/actions.server.ts", PAGES)).toBe("/users/:id");
  });

  it("maps a module outside pages/ to /, so it gets the root chain only", () => {
    expect(pathnameForModule("/app/lib/actions.server.ts", PAGES)).toBe("/");
  });

  it("is not fooled by a directory whose name starts with the pages path", () => {
    expect(pathnameForModule("/app/pages-archive/actions.server.ts", PAGES)).toBe("/");
  });

  it("agrees when both paths are project-relative, which is what the registry records", () => {
    expect(pathnameForModule("pages/admin/actions.server.ts", "pages")).toBe("/admin");
    expect(pathnameForModule("server/riffs.server.ts", "pages")).toBe("/");
  });
});
