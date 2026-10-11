// PRD-48 criterion 4: which chain an rpc call runs.
//
// Derived from where the function was defined, which the registry recorded at
// startup, and never from anything in the request. The property worth having
// is that moving a function into a protected directory protects it, and that
// forgetting to think about it leaves you with the root chain rather than
// with nothing.

import { describe, expect, it } from "bun:test";

import { pathnameForModule } from "../../src/middleware/rpc-chain";

const ROUTES = "/app/routes";

describe("pathnameForModule() - mapping a module to its directory", () => {
  it("maps a module in a subdirectory to that directory's path", () => {
    expect(pathnameForModule("/app/routes/admin/actions.server.ts", ROUTES)).toBe("/admin");
  });

  it("maps a module at the routes root to /", () => {
    expect(pathnameForModule("/app/routes/actions.server.ts", ROUTES)).toBe("/");
  });

  it("maps a nested module to its full directory path", () => {
    expect(pathnameForModule("/app/routes/admin/users/actions.server.ts", ROUTES)).toBe(
      "/admin/users",
    );
  });

  it("converts a dynamic directory to router form", () => {
    expect(pathnameForModule("/app/routes/users/[id]/actions.server.ts", ROUTES)).toBe(
      "/users/:id",
    );
  });

  it("maps a module outside routes/ to /, so it gets the root chain only", () => {
    expect(pathnameForModule("/app/lib/actions.server.ts", ROUTES)).toBe("/");
  });

  it("is not fooled by a directory whose name starts with the routes path", () => {
    expect(pathnameForModule("/app/routes-archive/actions.server.ts", ROUTES)).toBe("/");
  });

  it("agrees when both paths are project-relative, which is what the registry records", () => {
    expect(pathnameForModule("routes/admin/actions.server.ts", "routes")).toBe("/admin");
    expect(pathnameForModule("server/riffs.server.ts", "routes")).toBe("/");
  });
});
