import { describe, expect, it } from "bun:test";

import { type } from "arktype";
import * as v from "valibot";
import { z } from "zod";

import type { StandardSchemaV1 } from "../../src/socket/standard-schema";
import {
  isUndescribedField,
  jsonSchemaOf,
  pickDeclared,
} from "../../src/validation/declared-fields";

// PRD-145 task 2: a response is reduced to the fields its schema declares, read from
// the schema's Standard JSON Schema. Trusted: the validator's output, where a field the
// schema cannot describe keeps its value. Untrusted: data that failed the schema, where
// such a field fails closed.

const SECRET = { id: "u1", name: "Ada", passwordHash: "argon2$secret" };

function untrusted(schema: unknown, value: unknown): unknown {
  return pickDeclared(schema as never, value, { trusted: false });
}

function trusted(schema: unknown, value: unknown): unknown {
  return pickDeclared(schema as never, value, { trusted: true });
}

function failsClosed(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(isUndescribedField(error)).toBe(true);
    return (error as Error).message;
  }
  throw new Error("expected the picker to fail closed");
}

// ---------------------------------------------------------------------------
// Task 2: the field picker on JSON Schema shapes
// ---------------------------------------------------------------------------

describe("pickDeclared(): objects", () => {
  const user = {
    type: "object",
    properties: { id: { type: "string" }, name: { type: "string" } },
    required: ["id", "name"],
  };

  it("keeps declared fields and drops the rest", () => {
    expect(untrusted(user, SECRET)).toEqual({ id: "u1", name: "Ada" });
  });

  it("drops undeclared fields whether or not additionalProperties is false", () => {
    expect(untrusted({ ...user, additionalProperties: false }, SECRET)).toEqual({
      id: "u1",
      name: "Ada",
    });
  });

  it("nested objects: strips at every depth", () => {
    const schema = {
      type: "object",
      properties: { owner: user, meta: { type: "object", properties: { n: { type: "number" } } } },
    };
    const value = { owner: SECRET, meta: { n: 1, token: "t" }, apiKey: "k" };
    expect(untrusted(schema, value)).toEqual({ owner: { id: "u1", name: "Ada" }, meta: { n: 1 } });
  });

  it("a declared object field holding a primitive keeps the primitive", () => {
    expect(untrusted({ type: "object", properties: { owner: user } }, { owner: null })).toEqual({
      owner: null,
    });
  });

  it("a container where the schema declares a primitive is dropped", () => {
    const schema = { type: "object", properties: { name: { type: "string" } } };
    expect(untrusted(schema, { name: { first: "Ada", passwordHash: "x" } })).toEqual({});
  });

  it("a __proto__ key is copied as data, never as a prototype", () => {
    const schema = { type: "object", additionalProperties: { type: "string" } };
    const picked = untrusted(schema, JSON.parse('{"__proto__":"x","a":"b"}')) as object;
    expect(Object.getPrototypeOf(picked)).toBe(Object.prototype);
    expect(JSON.stringify(picked)).toBe('{"__proto__":"x","a":"b"}');
  });

  it("calls toJSON first, as JSON.stringify would", () => {
    const schema = { type: "object", properties: { at: { type: "string" } } };
    const at = new Date(0);
    expect(untrusted(schema, { at })).toEqual({ at: at.toJSON() });
  });
});

describe("pickDeclared(): arrays, tuples and records", () => {
  const item = { type: "object", properties: { id: { type: "string" } } };

  it("arrays: each item reduced to its schema", () => {
    expect(untrusted({ type: "array", items: item }, [SECRET, { id: "u2", x: 1 }])).toEqual([
      { id: "u1" },
      { id: "u2" },
    ]);
  });

  it("tuples (2020-12 prefixItems): each position by its own schema, extras dropped", () => {
    const schema = { type: "array", prefixItems: [{ type: "string" }, item] };
    expect(untrusted(schema, ["a", SECRET, "extra"])).toEqual(["a", { id: "u1" }]);
  });

  it("tuples (draft-07 items array) and additionalItems", () => {
    const schema = { type: "array", items: [{ type: "string" }], additionalItems: item };
    expect(untrusted(schema, ["a", SECRET])).toEqual(["a", { id: "u1" }]);
  });

  it("an item that cannot be kept becomes null, so positions hold", () => {
    expect(untrusted({ type: "array", items: { type: "string" } }, ["a", { b: 1 }])).toEqual([
      "a",
      null,
    ]);
  });

  it("records: additionalProperties applies to every key", () => {
    const schema = {
      type: "object",
      propertyNames: { type: "string" },
      additionalProperties: item,
    };
    expect(untrusted(schema, { a: SECRET, b: { id: "2", y: 1 } })).toEqual({
      a: { id: "u1" },
      b: { id: "2" },
    });
  });

  it("records: propertyNames enum and pattern limit the keys", () => {
    const named = { type: "object", propertyNames: { enum: ["a"] }, additionalProperties: item };
    expect(untrusted(named, { a: SECRET, b: SECRET })).toEqual({ a: { id: "u1" } });
    const patterned = {
      type: "object",
      propertyNames: { pattern: "^x" },
      additionalProperties: item,
    };
    expect(untrusted(patterned, { xa: SECRET, b: SECRET })).toEqual({ xa: { id: "u1" } });
  });

  it("patternProperties: a key matching a pattern takes its schema", () => {
    const schema = { type: "object", patternProperties: { "^id_": item } };
    expect(untrusted(schema, { id_a: SECRET, other: 1 })).toEqual({ id_a: { id: "u1" } });
  });
});

describe("pickDeclared(): unions and $ref", () => {
  const a = {
    type: "object",
    properties: { kind: { const: "a" }, a: { type: "string" } },
    additionalProperties: false,
  };
  const b = {
    type: "object",
    properties: { kind: { const: "b" }, b: { type: "string" } },
    additionalProperties: false,
  };

  it("a union keeps the fields any branch declares", () => {
    const value = { kind: "a", a: "1", b: "2", passwordHash: "x" };
    expect(untrusted({ anyOf: [a, b] }, value)).toEqual({ kind: "a", a: "1", b: "2" });
    expect(untrusted({ oneOf: [a, b] }, value)).toEqual({ kind: "a", a: "1", b: "2" });
  });

  it("a nullable object: null passes, an object is reduced", () => {
    const schema = { anyOf: [a, { type: "null" }] };
    expect(untrusted(schema, null)).toBeNull();
    expect(untrusted(schema, { kind: "a", a: "1", x: 1 })).toEqual({ kind: "a", a: "1" });
  });

  it("allOf: the fields each part declares", () => {
    const schema = { allOf: [a, b] };
    expect(untrusted(schema, { kind: "a", a: "1", b: "2", x: 1 })).toEqual({
      kind: "a",
      a: "1",
      b: "2",
    });
  });

  it("recursive $ref to the root", () => {
    const tree = {
      type: "object",
      properties: { name: { type: "string" }, children: { type: "array", items: { $ref: "#" } } },
    };
    const value = {
      name: "root",
      secret: 1,
      children: [{ name: "kid", secret: 2, children: [{ name: "leaf", secret: 3, children: [] }] }],
    };
    expect(untrusted(tree, value)).toEqual({
      name: "root",
      children: [{ name: "kid", children: [{ name: "leaf", children: [] }] }],
    });
  });

  it("$ref into $defs and definitions, with ~0 and ~1 escapes", () => {
    const schema = {
      type: "object",
      properties: { x: { $ref: "#/$defs/a~1b" }, y: { $ref: "#/definitions/c~0d" } },
      $defs: { "a/b": { type: "object", properties: { id: { type: "string" } } } },
      definitions: { "c~d": { type: "object", properties: { n: { type: "number" } } } },
    };
    expect(untrusted(schema, { x: SECRET, y: { n: 1, z: 2 } })).toEqual({
      x: { id: "u1" },
      y: { n: 1 },
    });
  });

  it("a $ref cycle with no shape between does not loop", () => {
    const schema = {
      $defs: { a: { $ref: "#/$defs/b" }, b: { $ref: "#/$defs/a" } },
      $ref: "#/$defs/a",
    };
    failsClosed(() => untrusted(schema, { x: 1 }));
  });

  it("is linear: a deep recursive response is picked in one pass", () => {
    const list = {
      type: "object",
      properties: { n: { type: "number" }, next: { anyOf: [{ $ref: "#" }, { type: "null" }] } },
    };
    let value: unknown = null;
    for (let n = 0; n < 2000; n++) value = { n, secret: n, next: value };
    const started = performance.now();
    const picked = untrusted(list, value) as { n: number; secret?: number };
    expect(picked.n).toBe(1999);
    expect(picked.secret).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("pickDeclared(): fields the schema cannot describe", () => {
  const loose = {
    type: "object",
    properties: { id: { type: "string" } },
    additionalProperties: {},
  };

  it("untrusted: an undescribed field fails closed, naming it", () => {
    const message = failsClosed(() =>
      untrusted({ type: "object", properties: { blob: {} } }, { blob: { passwordHash: "x" } }),
    );
    expect(message).toContain("blob");
    failsClosed(() => untrusted({ type: "object", properties: { blob: true } }, { blob: "raw" }));
    failsClosed(() => untrusted(loose, { id: "1", extra: "x" }));
    failsClosed(() => untrusted({ type: "object" }, { a: 1 }));
    failsClosed(() => untrusted({ type: "array" }, [1]));
    failsClosed(() => untrusted({ $ref: "https://example.com/schema" }, { a: 1 }));
  });

  it("untrusted: an undescribed field the data does not hold costs nothing", () => {
    expect(untrusted(loose, { id: "1" })).toEqual({ id: "1" });
  });

  it("untrusted: a root of the wrong shape fails closed", () => {
    failsClosed(() => untrusted({ type: "array", items: { type: "string" } }, SECRET));
  });

  it("trusted: an undescribed field keeps the validator's value", () => {
    expect(trusted({ type: "object", properties: { blob: {} } }, { blob: { a: 1 }, x: 2 })).toEqual(
      { blob: { a: 1 } },
    );
    expect(trusted(loose, { id: "1", extra: "x" })).toEqual({ id: "1", extra: "x" });
  });

  it("a $ref the picker cannot follow fails closed, trusted or not", () => {
    for (const ref of ["#thing", "other.json#/$defs/a", "#/$defs/missing"]) {
      const schema = { type: "object", properties: { id: { type: "string" }, x: { $ref: ref } } };
      expect(failsClosed(() => trusted(schema, { id: "1", x: SECRET }))).toContain(ref);
      failsClosed(() => untrusted(schema, { id: "1", x: "raw" }));
      // Data that never reaches the ref is picked as usual.
      expect(trusted(schema, { id: "1", y: 2 })).toEqual({ id: "1" });
    }
  });

  it("cyclic data fails closed rather than recurse", () => {
    const tree = {
      type: "object",
      properties: { name: { type: "string" }, child: { $ref: "#" } },
    };
    const value: Record<string, unknown> = { name: "a" };
    value.child = value;
    expect(failsClosed(() => untrusted(tree, value))).toContain("child");
    failsClosed(() => trusted(tree, value));
    // The same object twice, side by side, is not a cycle.
    const shared = { name: "s" };
    const pair = { type: "array", items: tree };
    expect(untrusted(pair, [shared, shared])).toEqual([{ name: "s" }, { name: "s" }]);
  });
});

// ---------------------------------------------------------------------------
// Task 2 review: author regexes that are invalid under the u flag
// ---------------------------------------------------------------------------

describe("pickDeclared(): key patterns", () => {
  // Valid as written, a SyntaxError under the u flag JSON Schema patterns assume.
  const NON_UNICODE = "^[\\w-.]+$";
  // Valid under no flags at all.
  const BROKEN = "^[a-";

  it("a pattern valid only without the u flag still matches", () => {
    const named = {
      type: "object",
      propertyNames: { pattern: NON_UNICODE },
      additionalProperties: {
        type: "string",
      },
    };
    expect(untrusted(named, { "a-b": "1", "a b": "2" })).toEqual({ "a-b": "1" });
    const patterned = { type: "object", patternProperties: { [NON_UNICODE]: { type: "string" } } };
    expect(trusted(patterned, { "a.b": "1", "a b": "2" })).toEqual({ "a.b": "1" });
  });

  it("a pattern that never compiles: trusted allows the key, untrusted fails closed", () => {
    const named = {
      type: "object",
      propertyNames: { pattern: BROKEN },
      additionalProperties: {
        type: "string",
      },
    };
    expect(trusted(named, { a: "1" })).toEqual({ a: "1" });
    expect(failsClosed(() => untrusted(named, { a: "1" }))).toContain("field a");
    const patterned = { type: "object", patternProperties: { [BROKEN]: { type: "string" } } };
    expect(trusted(patterned, { a: "1" })).toEqual({ a: "1" });
    failsClosed(() => untrusted(patterned, { a: "1" }));
  });

  it("Zod: a record keyed by a regex valid only without u passes", () => {
    const schema = z.record(z.string().regex(/^[\w-.]+$/), z.string());
    expect(trusted(jsonSchemaOf(schema), { "a-b": "1" })).toEqual({ "a-b": "1" });
  });
});

// ---------------------------------------------------------------------------
// Task 2 review: schemas that declare "anything else" keep it (current behaviour,
// pending the user's decision; a change here must be deliberate)
// ---------------------------------------------------------------------------

describe("pickDeclared(): open schemas pass their extras through when trusted", () => {
  it("Zod looseObject and passthrough, z.any() and a string record", () => {
    const extra = { id: "1", passwordHash: "x" };
    expect(trusted(jsonSchemaOf(z.looseObject({ id: z.string() })), extra)).toEqual(extra);
    expect(trusted(jsonSchemaOf(z.object({ id: z.string() }).passthrough()), extra)).toEqual(extra);
    expect(trusted(jsonSchemaOf(z.object({ blob: z.any() })), { blob: extra })).toEqual({
      blob: extra,
    });
    expect(trusted(jsonSchemaOf(z.record(z.string(), z.string())), { a: "1", b: "2" })).toEqual({
      a: "1",
      b: "2",
    });
  });
});

// ---------------------------------------------------------------------------
// Task 2: the JSON Schema each library describes
// ---------------------------------------------------------------------------

describe("jsonSchemaOf(): Zod 4, Valibot and ArkType", () => {
  it("Zod 4: objects, records, tuples, unions and recursion", () => {
    const Node: z.ZodType<{ name: string; children: unknown[] }> = z.object({
      name: z.string(),
      get children() {
        return z.array(Node);
      },
    });
    const schema = z.object({
      user: z.object({ id: z.string() }),
      byId: z.record(z.string(), z.object({ n: z.number() })),
      pair: z.tuple([z.string(), z.object({ a: z.number() })]),
      either: z.union([z.object({ a: z.string() }), z.object({ b: z.string() })]),
      tree: Node,
    });
    const value = {
      user: SECRET,
      byId: { x: { n: 1, s: 1 } },
      pair: ["p", { a: 1, s: 1 }],
      either: { a: "1", b: "2", s: 1 },
      tree: { name: "r", s: 1, children: [{ name: "k", s: 1, children: [] }] },
      s: 1,
    };
    expect(untrusted(jsonSchemaOf(schema), value)).toEqual({
      user: { id: "u1" },
      byId: { x: { n: 1 } },
      pair: ["p", { a: 1 }],
      either: { a: "1", b: "2" },
      tree: { name: "r", children: [{ name: "k", children: [] }] },
    });
  });

  it("Zod 4: a transform is undescribed, so untrusted data fails closed", () => {
    const schema = z.object({ id: z.string(), token: z.string().transform((s) => s.slice(0, 2)) });
    const described = jsonSchemaOf(schema);
    expect(described).toBeDefined();
    expect(untrusted(described, { id: "1", x: 1 })).toEqual({ id: "1" });
    failsClosed(() => untrusted(described, { id: "1", token: "raw-secret" }));
  });

  it("ArkType: objects without additionalProperties still drop undeclared fields", () => {
    const schema = type({ id: "string", name: "string" });
    expect(untrusted(jsonSchemaOf(schema), SECRET)).toEqual({ id: "u1", name: "Ada" });
  });

  it("ArkType: a morph to an unknown output is undescribed", () => {
    const schema = type({ id: "string", token: type("string").pipe((s) => s.slice(0, 2)) });
    failsClosed(() => untrusted(jsonSchemaOf(schema), { id: "1", token: "raw-secret" }));
  });

  it("Valibot 1.5 describes nothing: undefined", () => {
    expect(jsonSchemaOf(v.object({ id: v.string() }))).toBeUndefined();
  });

  it("a library whose jsonSchema throws describes nothing", () => {
    const broken = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: (value: unknown) => ({ value }),
        jsonSchema: {
          output: () => {
            throw new Error("cannot");
          },
        },
      },
    } as unknown as StandardSchemaV1;
    expect(jsonSchemaOf(broken)).toBeUndefined();
  });

  it("is computed once per schema", () => {
    const schema = z.object({ id: z.string() });
    expect(jsonSchemaOf(schema)).toBe(jsonSchemaOf(schema));
  });
});
