import { describe, expect, it } from "bun:test";

import type { FastComponent } from "../src/dom/h";
import type { LazyDescriptor } from "../src/lazy";
import { lazy } from "../src/lazy";

// ---------------------------------------------------------------------------
// Task 1: lazy() — descriptor shape and deferred invocation
// ---------------------------------------------------------------------------
describe("lazy() — descriptor shape", () => {
  it("returns an object with _lazy flag set to true", () => {
    const loader = () =>
      Promise.resolve({ default: (() => document.createTextNode("")) as FastComponent });
    const desc = lazy(loader);
    expect(desc._lazy).toBe(true);
  });

  it("stores the exact loader reference on the descriptor", () => {
    const loader = () =>
      Promise.resolve({ default: (() => document.createTextNode("")) as FastComponent });
    const desc = lazy(loader);
    expect(desc.loader).toBe(loader);
  });

  it("does NOT invoke the loader at call time", () => {
    let invoked = false;
    const loader = () => {
      invoked = true;
      return Promise.resolve({ default: (() => document.createTextNode("")) as FastComponent });
    };
    lazy(loader);
    expect(invoked).toBe(false);
  });

  it("each lazy() call returns a distinct descriptor object", () => {
    const loader = () =>
      Promise.resolve({ default: (() => document.createTextNode("")) as FastComponent });
    const a = lazy(loader);
    const b = lazy(loader);
    expect(a).not.toBe(b);
  });

  it("type guard: descriptor satisfies LazyDescriptor interface", () => {
    const loader = () =>
      Promise.resolve({ default: (() => document.createTextNode("")) as FastComponent });
    const desc: LazyDescriptor = lazy(loader);
    // _lazy must be the literal true, not just a truthy value
    expect(desc._lazy).toBe(true);
    expect(typeof desc.loader).toBe("function");
  });
});
