import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute } from "../../src/reactivity/compute";
import { getActiveEffect, snapshot, withTracking } from "../../src/reactivity/context";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";

// ---------------------------------------------------------------------------
// PRD-124: snapshot(fn) reads without subscribing
// ---------------------------------------------------------------------------

describe("snapshot() — reads without tracking", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("returns the value fn returns", () => {
    const count = state(3);
    expect(snapshot(() => count.value * 2)).toBe(6);
  });

  it("inside withTracking — records no dependency", () => {
    const count = state(0);
    const ui = store({ preset: { link: "/a" } });
    let runs = 0;
    const effect = (): void => {
      runs++;
    };
    withTracking(effect, () => snapshot(() => `${count.value}${ui.preset.link}`));
    count.value = 1;
    ui.preset.link = "/b";
    expect(runs).toBe(0);
  });

  it("inside compute() — the computed does not depend on the snapshot read", () => {
    const tracked = state(1);
    const untracked = state(10);
    let runs = 0;
    const sum = compute(() => {
      runs++;
      return tracked.value + snapshot(() => untracked.value);
    });
    expect(sum.value).toBe(11);
    untracked.value = 20;
    expect(sum.value).toBe(11);
    expect(runs).toBe(1);
    tracked.value = 2;
    expect(sum.value).toBe(22);
  });

  it("restores the active effect afterwards, so later reads still track", () => {
    const a = state(0);
    const b = state(0);
    let runs = 0;
    const effect = (): void => {
      runs++;
    };
    withTracking(effect, () => {
      snapshot(() => a.value);
      expect(getActiveEffect()).toBe(effect);
      return b.value;
    });
    b.value = 1;
    expect(runs).toBe(1);
  });

  it("restores the active effect when fn throws", () => {
    const effect = (): void => {};
    withTracking(effect, () => {
      expect(() =>
        snapshot(() => {
          throw new Error("boom");
        }),
      ).toThrow("boom");
      expect(getActiveEffect()).toBe(effect);
    });
    expect(getActiveEffect()).toBeNull();
  });

  it("nested — an inner withTracking() tracks, and the outer snapshot resumes after", () => {
    const inner = state(0);
    const outer = state(0);
    let innerRuns = 0;
    const innerEffect = (): void => {
      innerRuns++;
    };
    snapshot(() => {
      withTracking(innerEffect, () => inner.value);
      expect(getActiveEffect()).toBeNull();
      return snapshot(() => outer.value);
    });
    inner.value = 1;
    expect(innerRuns).toBe(1);
  });

  it("SSR mode — returns the value", () => {
    _setSSR(true);
    const count = state(5);
    expect(snapshot(() => count.value)).toBe(5);
    _setSSR(false);
  });
});
