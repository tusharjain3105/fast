import { describe, expect, it } from "bun:test";

import { routes } from "../../src/index";

// PRD-161 task 1 ships the routes type only; the runtime map arrives in task 2.

describe("routes: before the runtime map", () => {
  it("throws a clear error when a route is read", () => {
    expect(() => routes.about).toThrow("routes map not loaded yet (PRD-161 task 2)");
  });

  it("stays inert for symbol reads, so inspecting the binding does not throw", () => {
    expect(() => String(Object.prototype.toString.call(routes))).not.toThrow();
  });
});
