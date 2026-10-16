import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _readImported, _unwrapImported, compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { form } from "../../src/reactivity/form";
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

// ---------------------------------------------------------------------------
// PRD-114: a bare imported signal tested for truthiness reads its value
// ---------------------------------------------------------------------------

describe("_unwrapImported() — browser", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("a state() or compute() comes back as its value", () => {
    const mode = state<string | null>(null);
    const preset = compute(() => (mode.value === null ? null : { heading: mode.value }));
    expect(_unwrapImported(mode)).toBe(null);
    expect(_unwrapImported(preset)).toBe(null);
    mode.value = "login";
    expect(_unwrapImported(mode)).toBe("login");
    expect(_unwrapImported(preset)).toEqual({ heading: "login" });
  });

  it("anything else comes back as itself", () => {
    const config = { value: 1 };
    const shared = store({ value: 2, subscribe: 3 });
    const fn = (): number => 1;
    expect(_unwrapImported(config)).toBe(config);
    expect(_unwrapImported(shared)).toBe(shared);
    expect(_unwrapImported(fn)).toBe(fn);
    expect(_unwrapImported(null)).toBe(null);
    expect(_unwrapImported(0)).toBe(0);
    expect(_unwrapImported("")).toBe("");
  });

  it("a BehaviorSubject-like object is returned unchanged, no property read", () => {
    const subject = { value: 1, peek: (): number => 1, subscribe: (): (() => void) => () => {} };
    expect(_unwrapImported(subject)).toBe(subject);
    let touched = false;
    const watched = new Proxy(subject, {
      get(target, key, receiver) {
        touched = true;
        return Reflect.get(target, key, receiver);
      },
      has(target, key) {
        touched = true;
        return Reflect.has(target, key);
      },
    });
    expect(_unwrapImported(watched)).toBe(watched);
    expect(touched).toBe(false);
  });

  it("a form() field is returned unchanged", () => {
    const f = form({ fields: { name: { value: "ada" } } });
    expect(_unwrapImported(f.name)).toBe(f.name);
    expect(_unwrapImported(f)).toBe(f);
  });

  it("cond && importedSignal yields the signal's value and tracks it", () => {
    const cond = state(true);
    const nickname = state("ada");
    const read = _readImported(
      () => _unwrapImported(cond) && _unwrapImported(nickname),
    ) as unknown as { value: unknown; subscribe(cb: (v: unknown) => void): void };
    expect(isComputed(read)).toBe(true);
    const seen: unknown[] = [];
    read.subscribe((v) => seen.push(v));
    expect(read.value).toBe("ada");
    nickname.value = "grace";
    expect(read.value).toBe("grace");
    cond.value = false;
    expect(read.value).toBe(false);
    expect(seen).toEqual(["grace", false]);
  });

  it("!!signal inside _readImported() is a Computed that toggles", () => {
    const mode = state<string | null>(null);
    const preset = compute(() => (mode.value === null ? null : { heading: mode.value }));
    const read = _readImported(() => !!_unwrapImported(preset)) as unknown as {
      value: boolean;
      subscribe(cb: (v: boolean) => void): void;
    };
    expect(isComputed(read)).toBe(true);
    const seen: boolean[] = [];
    read.subscribe((v) => seen.push(v));
    expect(read.value).toBe(false);
    mode.value = "login";
    expect(read.value).toBe(true);
    expect(seen).toEqual([true]);
  });

  it("!!constant inside _readImported() stays a plain value", () => {
    const config = { heading: "x" };
    expect(_readImported(() => !!_unwrapImported(config))).toBe(true);
    expect(_readImported(() => !_unwrapImported(null))).toBe(true);
  });
});
