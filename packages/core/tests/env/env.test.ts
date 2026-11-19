import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import * as v from "valibot";
import { z } from "zod";

import {
  _envState,
  _resetEnvState,
  boolean,
  checkEnv,
  defineEnv,
  describeEnv,
  type EnvError,
  isEnvBuildError,
  isEnvError,
  number,
  oneOf,
  string,
  url,
} from "../../src/env";
import type { StandardSchemaV1 } from "../../src/socket/standard-schema";

// Every key a test sets, so each test starts from an environment without them.
const KEYS = [
  "T_STRING",
  "T_NUMBER",
  "T_BOOL",
  "T_URL",
  "T_MODE",
  "T_SECRET",
  "T_ZOD",
  "T_VALIBOT",
  "PUBLIC_T_URL",
  "PUBLIC_T_FLAG",
];

function clearKeys(): void {
  for (const key of KEYS) delete process.env[key];
}

function setEnv(values: Record<string, string>): void {
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
}

function failure(run: () => unknown): EnvError {
  try {
    run();
  } catch (error) {
    if (isEnvError(error)) return error;
    throw error;
  }
  throw new Error("expected defineEnv to throw");
}

/** The validator's output for one raw value, through its Standard Schema interface. */
function run(schema: StandardSchemaV1, raw: string | undefined): unknown {
  const result = schema["~standard"].validate(raw);
  if (result instanceof Promise) throw new Error("built-in validators are synchronous");
  return result.issues === undefined ? { value: result.value } : { issues: result.issues };
}

beforeEach(() => {
  clearKeys();
  _resetEnvState();
});
afterEach(() => {
  clearKeys();
  _resetEnvState();
});

// ---------------------------------------------------------------------------
// Task 1: the built-in validators
// ---------------------------------------------------------------------------

describe("string(): validator", () => {
  it("keeps a string as it is", () => {
    expect(run(string(), "hello world")).toEqual({ value: "hello world" });
  });

  it("missing: an issue that expects a string", () => {
    expect(run(string(), undefined)).toEqual({
      issues: [{ message: "missing, expected a string" }],
    });
  });

  it("empty string: counts as missing", () => {
    expect(run(string(), "")).toEqual({ issues: [{ message: "missing, expected a string" }] });
  });

  it("is a Standard Schema validator", () => {
    expect(string()["~standard"].version).toBe(1);
    expect(string()["~standard"].vendor).toBe("fast");
  });
});

describe("number(): validator", () => {
  it("coerces a decimal string to a number", () => {
    expect(run(number(), "3000")).toEqual({ value: 3000 });
    expect(run(number(), "-1.5")).toEqual({ value: -1.5 });
    expect(run(number(), " 42 ")).toEqual({ value: 42 });
  });

  it("refuses text that is not a whole number literal", () => {
    for (const raw of ["12abc", "abc", "Infinity", "NaN", "0x10", "1e400"]) {
      expect(run(number(), raw)).toEqual({ issues: [{ message: "invalid, expected a number" }] });
    }
  });

  it("missing: an issue that expects a number", () => {
    expect(run(number(), undefined)).toEqual({
      issues: [{ message: "missing, expected a number" }],
    });
  });
});

describe("boolean(): validator", () => {
  it("coerces true, false, 1 and 0, in any case", () => {
    expect(run(boolean(), "true")).toEqual({ value: true });
    expect(run(boolean(), "TRUE")).toEqual({ value: true });
    expect(run(boolean(), "1")).toEqual({ value: true });
    expect(run(boolean(), "false")).toEqual({ value: false });
    expect(run(boolean(), "0")).toEqual({ value: false });
  });

  it("refuses anything else", () => {
    expect(run(boolean(), "yes please")).toEqual({
      issues: [{ message: "invalid, expected true or false" }],
    });
  });
});

describe("url(): validator", () => {
  it("keeps a URL as its string", () => {
    expect(run(url(), "postgres://user:pw@localhost:5432/app")).toEqual({
      value: "postgres://user:pw@localhost:5432/app",
    });
  });

  it("refuses text that is not a URL", () => {
    expect(run(url(), "not a url")).toEqual({ issues: [{ message: "invalid, expected a URL" }] });
  });

  it("missing: an issue that expects a URL", () => {
    expect(run(url(), undefined)).toEqual({ issues: [{ message: "missing, expected a URL" }] });
  });
});

describe("oneOf(): validator", () => {
  it("keeps one of the listed values", () => {
    expect(run(oneOf(["outbox", "none"]), "none")).toEqual({ value: "none" });
  });

  it("refuses any other value, listing the choices", () => {
    expect(run(oneOf(["outbox", "none"]), "smtp")).toEqual({
      issues: [{ message: 'invalid, expected one of "outbox", "none"' }],
    });
  });

  it("refuses an empty list", () => {
    expect(() => oneOf([])).toThrow("oneOf() needs at least one value");
  });
});

describe(".optional() and .default(): modifiers", () => {
  it("optional: a missing value is undefined, a present one still validated", () => {
    expect(run(number().optional(), undefined)).toEqual({ value: undefined });
    expect(run(number().optional(), "")).toEqual({ value: undefined });
    expect(run(number().optional(), "7")).toEqual({ value: 7 });
    expect(run(number().optional(), "x")).toEqual({
      issues: [{ message: "invalid, expected a number" }],
    });
  });

  it("default: a missing value takes the default, a present one is coerced", () => {
    expect(run(number().default(3000), undefined)).toEqual({ value: 3000 });
    expect(run(number().default(3000), "8080")).toEqual({ value: 8080 });
    expect(run(oneOf(["a", "b"]).default("b"), undefined)).toEqual({ value: "b" });
  });

  it("a default survives .optional(), in either order", () => {
    expect(run(number().default(5).optional(), undefined)).toEqual({ value: 5 });
    expect(run(number().optional().default(5), undefined)).toEqual({ value: 5 });
    expect(run(number().default(5).optional(), "7")).toEqual({ value: 7 });
    expect(number().default(5).optional()["~env"]).toMatchObject({
      required: false,
      hasDefault: true,
    });
  });

  it("each modifier returns a new validator and leaves the original required", () => {
    const base = string();
    base.optional();
    base.default("x");
    expect(run(base, undefined)).toEqual({ issues: [{ message: "missing, expected a string" }] });
  });
});

// ---------------------------------------------------------------------------
// Task 1: defineEnv
// ---------------------------------------------------------------------------

describe("defineEnv(): typed, frozen result", () => {
  it("reads, coerces and validates process.env", () => {
    setEnv({ T_STRING: "s", T_NUMBER: "5", T_BOOL: "true", T_URL: "https://a.example" });
    const env = defineEnv({
      server: {
        T_STRING: string(),
        T_NUMBER: number(),
        T_BOOL: boolean(),
        T_URL: url(),
        T_MODE: oneOf(["dev", "prod"]).default("dev"),
      },
      client: { PUBLIC_T_URL: url().optional() },
    });
    expect({ ...env }).toEqual({
      T_STRING: "s",
      T_NUMBER: 5,
      T_BOOL: true,
      T_URL: "https://a.example",
      T_MODE: "dev",
      PUBLIC_T_URL: undefined,
    });
  });

  it("the result is frozen", () => {
    setEnv({ T_STRING: "s" });
    const env = defineEnv({ server: { T_STRING: string() } });
    expect(Object.isFrozen(env)).toBe(true);
    expect(() => {
      (env as { T_STRING: string }).T_STRING = "changed";
    }).toThrow();
  });

  it("the result is typed from the schema", () => {
    setEnv({ T_NUMBER: "1", PUBLIC_T_FLAG: "0" });
    const env = defineEnv({
      server: { T_NUMBER: number(), T_MODE: oneOf(["a", "b"] as const).default("a") },
      client: { PUBLIC_T_FLAG: boolean(), PUBLIC_T_URL: url().optional() },
    });
    const port: number = env.T_NUMBER;
    const mode: "a" | "b" = env.T_MODE;
    const flag: boolean = env.PUBLIC_T_FLAG;
    const api: string | undefined = env.PUBLIC_T_URL;
    // @ts-expect-error a number is not a string
    const wrong: string = env.T_NUMBER;
    expect([port, mode, flag, api, wrong]).toEqual([1, "a", false, undefined, 1]);
  });

  it("a client key without the PUBLIC_ prefix is a type error", () => {
    expect(() =>
      defineEnv({
        // @ts-expect-error client keys start with PUBLIC_
        client: { API_URL: url().optional() },
      }),
    ).toThrow();
  });
});

describe("defineEnv(): every problem listed at once", () => {
  it("throws an EnvError naming each missing or invalid key and what it expected", () => {
    setEnv({ T_NUMBER: "abc" });
    const error = failure(() =>
      defineEnv({
        server: { T_URL: url(), T_SECRET: string(), T_NUMBER: number() },
        client: { PUBLIC_T_URL: url() },
      }),
    );
    expect(error.name).toBe("EnvError");
    expect(error.issues).toEqual([
      { path: ["T_URL"], message: "missing, expected a URL" },
      { path: ["T_SECRET"], message: "missing, expected a string" },
      { path: ["T_NUMBER"], message: "invalid, expected a number" },
      { path: ["PUBLIC_T_URL"], message: "missing, expected a URL" },
    ]);
    expect(error.message).toBe(
      [
        "Environment is not valid (env.ts):",
        "  T_URL          missing, expected a URL",
        "  T_SECRET       missing, expected a string",
        "  T_NUMBER       invalid, expected a number",
        "  PUBLIC_T_URL   missing, expected a URL",
        "Set them in .env or the process environment. See .env.example.",
      ].join("\n"),
    );
  });

  it("a client key without PUBLIC_ fails at load", () => {
    const error = failure(() =>
      defineEnv({
        // @ts-expect-error client keys start with PUBLIC_
        client: { API_URL: url().optional() },
      }),
    );
    expect(error.issues).toEqual([
      {
        path: ["API_URL"],
        message: "a client key must start with PUBLIC_ (rename it PUBLIC_API_URL)",
      },
    ]);
  });

  it("a key declared on both sides fails at load", () => {
    const error = failure(() =>
      defineEnv({ server: { PUBLIC_T_URL: url() }, client: { PUBLIC_T_URL: url() } }),
    );
    expect(error.issues[0]?.message).toBe("declared in both server and client");
  });

  it("a value that is not a validator fails at load", () => {
    const error = failure(() =>
      defineEnv({ server: { T_STRING: "postgres" as unknown as StandardSchemaV1 } }),
    );
    expect(error.issues[0]?.message).toBe(
      "is not a validator: use string(), number(), boolean(), url(), oneOf() or a Standard Schema",
    );
  });

  it("never prints a value it read", () => {
    setEnv({ T_NUMBER: "hunter2-secret", T_ZOD: "another-secret-value" });
    const error = failure(() =>
      defineEnv({
        server: {
          T_NUMBER: number(),
          T_ZOD: z.string().refine((value) => value === "x", {
            error: (issue) => `got ${String(issue.input)}`,
          }),
        },
      }),
    );
    expect(error.message).not.toContain("hunter2-secret");
    expect(error.message).not.toContain("another-secret-value");
    expect(error.issues).toEqual([
      { path: ["T_NUMBER"], message: "invalid, expected a number" },
      { path: ["T_ZOD"], message: "invalid (zod schema)" },
    ]);
  });

  // Echoes a schema could make that no exact-match filter catches.
  const echoing = (shape: (raw: string) => string): StandardSchemaV1<unknown, string> => ({
    "~standard": {
      version: 1,
      vendor: "custom",
      validate: (value) => ({ issues: [{ message: shape(String(value)) }] }),
    },
  });

  it("a Standard Schema's message is never printed, however it quotes the value", () => {
    setEnv({ T_STRING: 'pa"ss\\word-secret', T_SECRET: "truncated-secret-value", T_ZOD: "x" });
    const error = failure(() =>
      defineEnv({
        server: {
          T_STRING: echoing((raw) => `bad value ${JSON.stringify(raw)}`),
          T_SECRET: echoing((raw) => `starts with ${raw.slice(0, 9)}...`),
          T_ZOD: echoing(() => "a message that names no value"),
        },
      }),
    );
    expect(error.message).not.toContain("word-secret");
    expect(error.message).not.toContain("truncated");
    expect(error.message).not.toContain("names no value");
    expect(error.issues).toEqual([
      { path: ["T_STRING"], message: "invalid (custom schema)" },
      { path: ["T_SECRET"], message: "invalid (custom schema)" },
      { path: ["T_ZOD"], message: "invalid (custom schema)" },
    ]);
  });

  it("a schema that rejects an unset key says it is missing", () => {
    const error = failure(() => defineEnv({ server: { T_ZOD: z.string() } }));
    expect(error.issues).toEqual([{ path: ["T_ZOD"], message: "missing (zod schema)" }]);
  });

  it("a validator that throws is reported without its error", () => {
    setEnv({ T_STRING: "thrown-secret-value" });
    const throwing: StandardSchemaV1<unknown, string> = {
      "~standard": {
        version: 1,
        vendor: "custom",
        validate: (value) => {
          throw new Error(`cannot parse ${String(value)}`);
        },
      },
    };
    const error = failure(() => defineEnv({ server: { T_STRING: throwing } }));
    expect(error.message).not.toContain("thrown-secret-value");
    expect(error.message).not.toContain("cannot parse");
    expect(error.issues).toEqual([{ path: ["T_STRING"], message: "invalid (validator threw)" }]);
  });
});

describe("defineEnv(): Standard Schema validators", () => {
  it("accepts zod, coercing as the schema says", () => {
    setEnv({ T_ZOD: "12" });
    const env = defineEnv({ server: { T_ZOD: z.coerce.number().int() } });
    const value: number = env.T_ZOD;
    expect(value).toBe(12);
  });

  it("accepts valibot", () => {
    setEnv({ T_VALIBOT: "https://example.com" });
    const env = defineEnv({ server: { T_VALIBOT: v.pipe(v.string(), v.url()) } });
    expect(env.T_VALIBOT).toBe("https://example.com");
  });

  it("an empty value reaches the schema as undefined", () => {
    setEnv({ T_ZOD: "" });
    const env = defineEnv({ server: { T_ZOD: z.string().optional() } });
    expect(env.T_ZOD).toBeUndefined();
  });

  it("a schema's issues are listed under the key", () => {
    setEnv({ T_ZOD: "abc" });
    const error = failure(() => defineEnv({ server: { T_ZOD: z.coerce.number() } }));
    expect(error.issues).toHaveLength(1);
    expect(error.issues[0]?.path).toEqual(["T_ZOD"]);
  });

  it("an async schema is refused: env is read synchronously", () => {
    const slow: StandardSchemaV1<unknown, string> = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: async () => ({ value: "x" }),
      },
    };
    const error = failure(() => defineEnv({ server: { T_STRING: slow } }));
    expect(error.issues[0]?.message).toBe("validator is async; env validators must be synchronous");
  });
});

// ---------------------------------------------------------------------------
// Task 1: what the CLI reads back
// ---------------------------------------------------------------------------

describe("defineEnv(): recorded for the CLI", () => {
  it("records the definition, values and issues of the last call", () => {
    setEnv({ T_STRING: "s" });
    _envState().mode = "defer";
    defineEnv({ server: { T_STRING: string(), T_SECRET: string() } });
    const last = _envState().last;
    expect(last?.issues).toEqual([{ path: ["T_SECRET"], message: "missing, expected a string" }]);
    expect(Object.keys(last?.definition.server ?? {})).toEqual(["T_STRING", "T_SECRET"]);
  });

  it("defer mode: returns what validated instead of throwing", () => {
    _envState().mode = "defer";
    setEnv({ T_STRING: "s" });
    const env = defineEnv({ server: { T_STRING: string(), T_SECRET: string() } });
    expect(env.T_STRING).toBe("s");
  });

  it("client mode: server problems are ignored, client problems still throw", () => {
    _envState().mode = "client";
    setEnv({ PUBLIC_T_FLAG: "true" });
    const env = defineEnv({
      server: { T_SECRET: string() },
      client: { PUBLIC_T_FLAG: boolean() },
    });
    expect(env.PUBLIC_T_FLAG).toBe(true);
    const error = failure(() =>
      defineEnv({ server: { T_SECRET: string() }, client: { PUBLIC_T_URL: url() } }),
    );
    expect(error.issues).toEqual([{ path: ["PUBLIC_T_URL"], message: "missing, expected a URL" }]);
  });
});

describe("defineEnv(): client mode reads", () => {
  it("reading a server key that is not set throws, naming it; a set one reads", () => {
    _envState().mode = "client";
    setEnv({ T_STRING: "s", PUBLIC_T_FLAG: "1" });
    const env = defineEnv({
      server: { T_STRING: string(), T_SECRET: string() },
      client: { PUBLIC_T_FLAG: boolean() },
    });
    expect(env.T_STRING).toBe("s");
    expect(env.PUBLIC_T_FLAG).toBe(true);
    let thrown: unknown;
    try {
      void env.T_SECRET;
    } catch (error) {
      thrown = error;
    }
    expect(isEnvBuildError(thrown)).toBe(true);
    expect((thrown as Error).message).toContain("env.T_SECRET is a server variable");
    expect(Object.isFrozen(env)).toBe(true);
  });
});

describe("checkEnv(): against any source", () => {
  it("validates a given record without touching process.env", () => {
    const result = checkEnv(
      { server: { T_NUMBER: number() }, client: { PUBLIC_T_FLAG: boolean().default(false) } },
      { T_NUMBER: "9" },
    );
    expect(result).toEqual({ values: { T_NUMBER: 9, PUBLIC_T_FLAG: false }, issues: [] });
  });
});

describe("describeEnv(): rows for .env.example", () => {
  it("describes each key's side, type and whether it is required", () => {
    const rows = describeEnv({
      server: {
        T_URL: url(),
        T_NUMBER: number().default(3000),
        T_MODE: oneOf(["a", "b"]).optional(),
        T_ZOD: z.string(),
        T_VALIBOT: v.optional(v.string()),
      },
      client: { PUBLIC_T_FLAG: boolean() },
    });
    expect(rows).toEqual([
      { key: "T_URL", side: "server", type: "url", required: true, hasDefault: false },
      { key: "T_NUMBER", side: "server", type: "number", required: false, hasDefault: true },
      {
        key: "T_MODE",
        side: "server",
        type: 'one of "a", "b"',
        required: false,
        hasDefault: false,
      },
      { key: "T_ZOD", side: "server", type: "zod schema", required: true, hasDefault: false },
      {
        key: "T_VALIBOT",
        side: "server",
        type: "valibot schema",
        required: false,
        hasDefault: false,
      },
      { key: "PUBLIC_T_FLAG", side: "client", type: "boolean", required: true, hasDefault: false },
    ]);
  });
});

describe("@fast/core/env: public path", () => {
  it("is importable from the package exports", async () => {
    const env = await import("@fast/core/env");
    expect(typeof env.defineEnv).toBe("function");
    expect(typeof env.oneOf).toBe("function");
  });
});
