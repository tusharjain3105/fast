// PRD-47 criterion 1 — carrying values across the boundary.
//
// JSON is the obvious transport and it drops things silently. A Date arrives as
// a string, undefined disappears from an object, a Map arrives as {}. Silent is
// the problem: the call succeeds, the value is wrong, and the bug surfaces
// somewhere else entirely.
//
// So the codec tags what JSON cannot carry, and refuses what nothing can carry
// rather than letting it arrive as an empty object.

import { describe, expect, it } from "bun:test";

import { decode, encode } from "../../src/rpc/codec";

/** What the wire does: encode, stringify, parse, decode. */
function roundTrip<T>(value: T): unknown {
  return decode(JSON.parse(JSON.stringify(encode(value))));
}

describe("values JSON already carries", () => {
  it("round-trips primitives unchanged", () => {
    expect(roundTrip("hello")).toBe("hello");
    expect(roundTrip(42)).toBe(42);
    expect(roundTrip(true)).toBe(true);
    expect(roundTrip(null)).toBe(null);
  });

  it("round-trips a nested object and array", () => {
    const value = { riffs: [{ id: 1, title: "a" }], page: { next: null } };
    expect(roundTrip(value)).toEqual(value);
  });

  it("keeps an empty object and an empty array distinct", () => {
    expect(roundTrip({})).toEqual({});
    expect(roundTrip([])).toEqual([]);
    expect(Array.isArray(roundTrip([]))).toBe(true);
  });
});

describe("values JSON drops", () => {
  it("carries undefined, rather than removing the key", () => {
    // JSON.stringify({ a: undefined }) is "{}", so the far side sees a missing
    // property instead of a present one holding undefined.
    const out = roundTrip({ a: undefined, b: 1 }) as Record<string, unknown>;
    expect("a" in out).toBe(true);
    expect(out.a).toBeUndefined();
    expect(out.b).toBe(1);
  });

  it("carries a top-level undefined", () => {
    expect(roundTrip(undefined)).toBeUndefined();
  });

  it("carries a Date as a Date, not as a string", () => {
    const when = new Date("2026-09-14T10:30:00.000Z");
    const out = roundTrip(when);
    expect(out).toBeInstanceOf(Date);
    expect((out as Date).toISOString()).toBe(when.toISOString());
  });

  it("carries a Map with its entries in order", () => {
    const map = new Map<string, number>([
      ["a", 1],
      ["b", 2],
    ]);
    const out = roundTrip(map);
    expect(out).toBeInstanceOf(Map);
    expect([...(out as Map<string, number>)]).toEqual([
      ["a", 1],
      ["b", 2],
    ]);
  });

  it("carries a Set", () => {
    const out = roundTrip(new Set([1, 2, 3]));
    expect(out).toBeInstanceOf(Set);
    expect([...(out as Set<number>)]).toEqual([1, 2, 3]);
  });

  it("carries a BigInt without losing precision", () => {
    // Number cannot hold this, so a codec that decays to number is lossy in a
    // way that only shows up on large ids.
    const big = 9007199254740993n;
    const out = roundTrip(big);
    expect(typeof out).toBe("bigint");
    expect(out).toBe(big);
  });

  it("carries these nested inside an object", () => {
    const value = { at: new Date(0), tags: new Set(["x"]), missing: undefined };
    const out = roundTrip(value) as typeof value;
    expect(out.at).toBeInstanceOf(Date);
    expect(out.tags).toBeInstanceOf(Set);
    expect("missing" in out).toBe(true);
  });
});

describe("values nothing can carry", () => {
  it("refuses a function rather than sending an empty object", () => {
    expect(() => encode(() => 1)).toThrow(/function/i);
  });

  it("refuses a symbol", () => {
    expect(() => encode(Symbol("x"))).toThrow(/symbol/i);
  });

  it("names the path to the offending value, so the message is actionable", () => {
    expect(() => encode({ user: { onSave: () => 1 } })).toThrow(/user\.onSave/);
  });

  it("names an array index", () => {
    expect(() => encode([1, () => 2])).toThrow(/\[1\]/);
  });

  it("refuses a class instance, which JSON would flatten to its own fields", () => {
    class Riff {
      constructor(public id: number) {}
      play() {}
    }
    expect(() => encode(new Riff(1))).toThrow(/Riff/);
  });

  it("refuses a cycle rather than recursing until the stack gives out", () => {
    const a: Record<string, unknown> = {};
    a.self = a;
    expect(() => encode(a)).toThrow(/circular/i);
  });
});

describe("decoding something an attacker wrote", () => {
  it("does not let a payload choose the decoded object's prototype", () => {
    // JSON.parse puts "__proto__" on the object as an ordinary own property.
    // Assigning it onto a fresh object does not: it invokes the setter and
    // swaps that object's prototype, so the decoded value silently answers
    // true for a property nobody sent.
    const hostile = JSON.parse('{"__proto__": {"isAdmin": true}}');
    const out = decode(hostile) as Record<string, unknown>;
    expect(out.isAdmin).toBeUndefined();
    expect("isAdmin" in out).toBe(false);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  });

  it("does not let a nested payload do it either", () => {
    const hostile = JSON.parse('{"session": {"__proto__": {"role": "admin"}}}');
    const out = decode(hostile) as { session: Record<string, unknown> };
    expect(out.session.role).toBeUndefined();
    expect(Object.getPrototypeOf(out.session)).toBe(Object.prototype);
  });

  it("leaves Object.prototype alone, whatever the payload says", () => {
    decode(JSON.parse('{"__proto__": {"leaked": true}}'));
    decode(JSON.parse('{"constructor": {"prototype": {"leaked": true}}}'));
    expect(({} as Record<string, unknown>).leaked).toBeUndefined();
  });

  it("decodes an unknown tag as plain data rather than trusting it", () => {
    // A tag the codec does not know must not become a constructor call.
    const out = decode({ $fast: "NotAThing", value: 1 });
    expect(out).toEqual({ $fast: "NotAThing", value: 1 });
  });
});
