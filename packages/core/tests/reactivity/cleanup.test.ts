import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import {
  createCleanupScope,
  disposeScope,
  onScopeDispose,
  runInCleanupScope,
} from "../../src/reactivity/cleanup";
import { _setSSR } from "../../src/reactivity/env";

// ---------------------------------------------------------------------------
// Task 1: cleanup scopes (PRD-141)
// ---------------------------------------------------------------------------

describe("cleanupScope(): disposal", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("runs nested scopes first, then its own cleanups, last registered first", () => {
    const calls: string[] = [];
    const root = createCleanupScope(null);
    runInCleanupScope(root, () => {
      onScopeDispose(() => calls.push("root:1"));
      const child = createCleanupScope(root);
      runInCleanupScope(child, () => {
        onScopeDispose(() => calls.push("child"));
        const grandchild = createCleanupScope(child);
        runInCleanupScope(grandchild, () => onScopeDispose(() => calls.push("grandchild")));
      });
      onScopeDispose(() => calls.push("root:2"));
    });
    disposeScope(root);
    expect(calls).toEqual(["grandchild", "child", "root:2", "root:1"]);
  });

  it("disposing twice runs each cleanup once", () => {
    let runs = 0;
    const scope = createCleanupScope(null);
    runInCleanupScope(scope, () => onScopeDispose(() => runs++));
    disposeScope(scope);
    disposeScope(scope);
    expect(runs).toBe(1);
  });

  it("a child disposed on its own leaves its parent", () => {
    const calls: string[] = [];
    const parent = createCleanupScope(null);
    const child = createCleanupScope(parent);
    runInCleanupScope(child, () => onScopeDispose(() => calls.push("child")));
    disposeScope(child);
    disposeScope(parent);
    expect(calls).toEqual(["child"]);
    expect(parent.children?.size ?? 0).toBe(0);
  });

  it("a scope that holds nothing never joins its parent", () => {
    const parent = createCleanupScope(null);
    createCleanupScope(parent);
    expect(parent.children).toBeNull();
  });

  it("work registered with a scope whose parent is gone is disposed at once", () => {
    let runs = 0;
    const parent = createCleanupScope(null);
    const late = createCleanupScope(parent);
    disposeScope(parent);
    runInCleanupScope(late, () => onScopeDispose(() => runs++));
    expect(runs).toBe(1);
  });

  it("a throwing cleanup is reported and the rest still run", () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    const calls: string[] = [];
    const scope = createCleanupScope(null);
    runInCleanupScope(scope, () => {
      onScopeDispose(() => calls.push("first"));
      onScopeDispose(() => {
        throw new Error("boom");
      });
    });
    disposeScope(scope);
    expect(calls).toEqual(["first"]);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it("outside every scope nothing registers", () => {
    let runs = 0;
    onScopeDispose(() => runs++);
    expect(runs).toBe(0);
  });

  it("SSR mode: nothing registers, so disposing runs nothing", () => {
    _setSSR(true);
    let runs = 0;
    const scope = createCleanupScope(null);
    runInCleanupScope(scope, () => onScopeDispose(() => runs++));
    disposeScope(scope);
    expect(runs).toBe(0);
    _setSSR(false);
  });
});
