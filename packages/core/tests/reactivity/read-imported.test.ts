import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _readImported, compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";

// ---------------------------------------------------------------------------
// PRD-113: an imported read is a Computed only when it read a reactive source
// ---------------------------------------------------------------------------

function isComputed(value: unknown): boolean {
  return typeof value === "object" && value !== null && "peek" in value && "subscribe" in value;
}

describe("_readImported() — browser", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("a plain constant comes back as the same value", () => {
    const items = ["a", "b"];
    const config = { items, label: "x", run: (): number => 1 };
    expect(_readImported(() => config.items)).toBe(items);
    expect(_readImported(() => config.label)).toBe("x");
    expect(typeof _readImported(() => config.run)).toBe("function");
  });

  it("a store member read comes back as a Computed that updates", () => {
    const shared = store({ search: "" });
    const read = _readImported(() => shared.search) as unknown as {
      value: string;
      subscribe(cb: (v: string) => void): void;
    };
    expect(isComputed(read)).toBe(true);
    const seen: string[] = [];
    read.subscribe((v) => seen.push(v));
    shared.search = "shoes";
    expect(read.value).toBe("shoes");
    expect(seen).toEqual(["shoes"]);
  });

  it("a state() or compute() value read comes back as a Computed", () => {
    const count = state(1);
    const double = compute(() => count.value * 2);
    const holder = { count, double };
    expect(isComputed(_readImported(() => holder.count.value))).toBe(true);
    expect(isComputed(_readImported(() => holder.double.value))).toBe(true);
  });

  it("a reactive returned unread passes through as itself", () => {
    const nickname = state("");
    const holder = { nickname };
    expect(_readImported(() => holder.nickname)).toBe(nickname);
  });

  it("runs the read once, and the Computed reuses that run", () => {
    const shared = store({ n: 1 });
    let runs = 0;
    const read = _readImported(() => {
      runs++;
      return shared.n;
    }) as unknown as { value: number };
    expect(read.value).toBe(1);
    expect(runs).toBe(1);
  });
});

describe("_readImported() — SSR", () => {
  it("SSR mode — makes the same choice as the browser", () => {
    _setSSR(true);
    const config = { items: [1] };
    const shared = store({ search: "a" });
    expect(_readImported(() => config.items)).toBe(config.items);
    const read = _readImported(() => shared.search) as unknown as { value: string };
    expect(isComputed(read)).toBe(true);
    expect(read.value).toBe("a");
  });
});
