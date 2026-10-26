import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { type } from "arktype";
import * as v from "valibot";
import { z } from "zod";

import { rpcClient } from "../../src/rpc/client";
import { decode, encode } from "../../src/rpc/codec";
import { handleRpcRequest, RPC_PATH } from "../../src/rpc/endpoint";
import { rpc, rpcId } from "../../src/rpc/marker";
import { _clearRpcRegistry, registerRpcModule } from "../../src/rpc/registry";
import { GENERIC_ERROR_MESSAGE } from "../../src/server/hidden-error";
import type { StandardSchemaV1 } from "../../src/socket/standard-schema";
import { isValidationError } from "../../src/validation/error";
import { configureValidation } from "../../src/validation/mode";
import { isResponseValidationError } from "../../src/validation/response";
import { route } from "../../src/validation/route";

// PRD-145 task 2: rpc(argsSchema, fn, { response }) sends the response schema's output,
// so a column the schema does not declare never reaches the client. A failing return
// value is a 500 naming the field while errors show; hidden (fast start), it is logged
// under a request id and sent reduced to the declared fields, or fails closed.

const MODULE = "server/me.server.ts";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ROW = { id: "u1", name: "Ada", passwordHash: "argon2$secret" };
const BAD_ROW = { id: "u1", name: 42, passwordHash: "argon2$secret" };

const USERS: ReadonlyArray<readonly [string, StandardSchemaV1]> = [
  ["zod", z.object({ id: z.string(), name: z.string() })],
  ["valibot", v.object({ id: v.string(), name: v.string() })],
  ["ark", type({ id: "string", name: "string" })],
];
const ARGS: Record<string, StandardSchemaV1> = {
  zod: z.tuple([z.boolean()]),
  valibot: v.tuple([v.boolean()]),
  ark: type(["boolean"]),
};

// Each library's rpc returns the bad row when called with true.
function meModule(): Record<string, unknown> {
  const module: Record<string, unknown> = {};
  for (const [name, schema] of USERS) {
    module[name] = rpc(
      ARGS[name] as StandardSchemaV1,
      async (bad: unknown) => ((bad as boolean) ? BAD_ROW : ROW) as never,
      { response: schema },
    );
  }
  module.noArgs = rpc(async () => ROW as never, { response: USERS[0]?.[1] as StandardSchemaV1 });
  return module;
}

beforeEach(() => {
  _clearRpcRegistry();
  registerRpcModule(MODULE, meModule());
});
afterEach(() => {
  configureValidation();
  _clearRpcRegistry();
});

interface Answer {
  status: number;
  text: string;
  body: { ok: boolean; value?: unknown; error?: string; requestId?: string };
  logged: unknown[][];
}

async function call(name: string, args: unknown[], hideErrors = false): Promise<Answer> {
  const logged: unknown[][] = [];
  const response = await handleRpcRequest(
    new Request(`http://localhost${RPC_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: rpcId(MODULE, name), args: args.map((arg) => encode(arg)) }),
    }),
    { hideErrors, onError: (...entry) => logged.push(entry) },
  );
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) as Answer["body"], logged };
}

// ---------------------------------------------------------------------------
// Task 2: a return value that passes
// ---------------------------------------------------------------------------

describe("rpc(schema, fn, { response }): passing", () => {
  for (const [name] of USERS) {
    it(`${name}: a passwordHash column never reaches the client`, async () => {
      const answer = await call(name, [false]);
      expect(answer.status).toBe(200);
      expect(answer.text).not.toContain("passwordHash");
      expect(decode(answer.body.value)).toEqual({ id: "u1", name: "Ada" });
    });
  }

  it("ArkType: an extra key is stripped at every depth", async () => {
    registerRpcModule(MODULE, {
      list: rpc(
        type(["number"]),
        async () => ({ users: [ROW, { id: "u2", token: "t" }], total: 2 }) as never,
        { response: type({ users: type({ id: "string" }).array() }) },
      ),
    });
    const answer = await call("list", [1]);
    expect(decode(answer.body.value)).toEqual({ users: [{ id: "u1" }, { id: "u2" }] });
  });

  it("sends the validator's output, and the arguments are still checked", async () => {
    registerRpcModule(MODULE, {
      named: rpc(z.tuple([z.string().trim()]), async (name) => ({ name: ` ${name} ` }), {
        response: z.object({ name: z.string().trim(), role: z.string().default("user") }),
      }),
    });
    expect(decode((await call("named", ["  Ada"])).body.value)).toEqual({
      name: "Ada",
      role: "user",
    });
    const bad = await call("named", [1]);
    expect(bad.status).toBe(422);
  });

  it("rpc(fn, { response }): a function without arguments", async () => {
    const answer = await call("noArgs", []);
    expect(decode(answer.body.value)).toEqual({ id: "u1", name: "Ada" });
  });
});

// ---------------------------------------------------------------------------
// Task 2: a return value that fails
// ---------------------------------------------------------------------------

describe("rpc(schema, fn, { response }): failing with errors shown (dev, tests)", () => {
  for (const [name] of USERS) {
    it(`${name}: 500 naming the field, never the data`, async () => {
      const answer = await call(name, [true]);
      expect(answer.status).toBe(500);
      expect(answer.body.ok).toBe(false);
      expect(answer.body.error).toContain("Response failed its schema: name");
      expect(answer.text).not.toContain("argon2");
      expect(answer.logged).toHaveLength(1);
      expect(isResponseValidationError(answer.logged[0]?.[1])).toBe(true);
    });
  }

  it("the client rejects with an Error naming the field", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      handleRpcRequest(new Request(`http://localhost${String(input)}`, init))) as typeof fetch;
    try {
      const me = rpcClient(rpcId(MODULE, "zod"));
      expect(await me(false)).toEqual({ id: "u1", name: "Ada" });
      const failure = await me(true).catch((e: unknown) => e);
      expect(failure).toBeInstanceOf(Error);
      expect(isValidationError(failure)).toBe(false);
      expect((failure as Error).message).toContain("Response failed its schema: name");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("rpc(schema, fn, { response }): failing with errors hidden (fast start)", () => {
  for (const name of ["zod", "ark"]) {
    it(`${name}: logged under a request id, sent reduced to the declared fields`, async () => {
      const answer = await call(name, [true], true);
      expect(answer.status).toBe(200);
      expect(answer.body.ok).toBe(true);
      expect(decode(answer.body.value)).toEqual({ id: "u1", name: 42 });
      expect(answer.text).not.toContain("argon2");
      expect(answer.logged).toHaveLength(1);
      const [describe_, error, requestId] = answer.logged[0] ?? [];
      expect(describe_).toBe(`${MODULE}#${name}`);
      expect(requestId).toMatch(UUID);
      const message = (error as Error).message;
      expect(message).toContain("Response failed its schema: name");
      expect(message).toContain("Sent only the fields the schema declares");
      expect(message).not.toContain("argon2");
    });
  }

  it("valibot describes no fields: fails closed with the generic 500", async () => {
    const answer = await call("valibot", [true], true);
    expect(answer.status).toBe(500);
    expect(answer.body).toEqual({
      ok: false,
      error: GENERIC_ERROR_MESSAGE,
      requestId: answer.body.requestId,
    });
    expect(answer.body.requestId).toMatch(UUID);
    expect(answer.logged[0]?.[2]).toBe(answer.body.requestId);
    expect((answer.logged[0]?.[1] as Error).message).toContain("Answered 500");
    expect(answer.text).not.toContain("argon2");
  });
});

// ---------------------------------------------------------------------------
// Task 2: the validation setting, and calls made on the server
// ---------------------------------------------------------------------------

describe("rpc(schema, fn, { response }): under each setting", () => {
  it("validation: false sends the value as returned", async () => {
    configureValidation({ mode: false });
    expect(decode((await call("zod", [false])).body.value)).toEqual(ROW);
    const me = meModule().zod as (bad: boolean) => Promise<unknown>;
    expect(await me(false)).toEqual(ROW);
  });

  it("responses: false skips the response schema, arguments are still checked", async () => {
    configureValidation({ responses: false });
    expect(decode((await call("zod", [false])).body.value)).toEqual(ROW);
    expect((await call("zod", ["not a boolean"])).status).toBe(422);
    const me = meModule().zod as (bad: unknown) => Promise<unknown>;
    expect(await me(false)).toEqual(ROW);
    await expect(me("x")).rejects.toThrow("Invalid input");
  });
});

describe("rpc(schema, fn, { response }): a call made on the server", () => {
  const module = meModule() as Record<string, (bad?: boolean) => Promise<unknown>>;

  for (const [name] of USERS) {
    it(`${name}: returns the schema's output, stripped`, async () => {
      expect(await module[name]?.(false)).toEqual({ id: "u1", name: "Ada" });
    });

    it(`${name}: a failing value throws a ResponseValidationError naming the field`, async () => {
      const failure = await module[name]?.(true).catch((e: unknown) => e);
      expect(isResponseValidationError(failure)).toBe(true);
      expect((failure as Error).message).toContain("name");
      expect((failure as Error).message).not.toContain("argon2");
    });
  }

  it("rpc(fn, { response }) strips on a server call too", async () => {
    expect(await module.noArgs?.()).toEqual({ id: "u1", name: "Ada" });
  });

  it("the arguments are checked before the function runs", async () => {
    const failure = await (module.zod as (bad: unknown) => Promise<unknown>)("x").catch(
      (e: unknown) => e,
    );
    expect(isValidationError(failure)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Task 2 rpc review: nested calls and throwing checkers
// ---------------------------------------------------------------------------

describe("rpc(schema, fn, { response }): review cases", () => {
  const SECRET_ROW = { id: "u1", name: 42, token: "inner-secret" };
  const inner = rpc(z.tuple([]), async () => SECRET_ROW as never, {
    response: z.object({ id: z.string(), name: z.string() }),
  });

  it("a nested call's failing response is a plain error to its caller: generic 500 when hidden", async () => {
    registerRpcModule(MODULE, {
      outerChecked: rpc(z.tuple([]), async () => inner(), {
        response: z.object({ id: z.string() }),
      }),
      outerPlain: rpc(async () => inner()),
    });
    for (const name of ["outerChecked", "outerPlain"]) {
      const answer = await call(name, [], true);
      expect(answer.status).toBe(500);
      expect(answer.body).toEqual({
        ok: false,
        error: GENERIC_ERROR_MESSAGE,
        requestId: answer.body.requestId,
      });
      expect(answer.body.requestId).toMatch(UUID);
      expect(answer.text).not.toContain("u1");
      expect(answer.logged[0]?.[2]).toBe(answer.body.requestId);
    }
  });

  it("a nested call's failure still names its field while errors show", async () => {
    registerRpcModule(MODULE, { outer: rpc(async () => inner()) });
    const answer = await call("outer", []);
    expect(answer.status).toBe(500);
    expect(answer.body.error).toContain("Response failed its schema: name");
    expect(answer.text).not.toContain("inner-secret");
  });

  it("a response checker that throws gives the generic 500 with no message when hidden", async () => {
    const throwing = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: (): never => {
          throw new Error("CHECKER SECRET");
        },
      },
    };
    registerRpcModule(MODULE, {
      throws: rpc(z.tuple([]), async () => ROW as never, { response: throwing }),
    });
    const answer = await call("throws", [], true);
    expect(answer.status).toBe(500);
    expect(answer.body).toEqual({
      ok: false,
      error: GENERIC_ERROR_MESSAGE,
      requestId: answer.body.requestId,
    });
    expect(answer.text).not.toContain("CHECKER SECRET");
    expect(answer.text).not.toContain("argon2");
    expect((answer.logged[0]?.[1] as Error).message).toBe("CHECKER SECRET");
  });
});

describe("rpc(schema, fn, { response }): a nested route()'s failing response", () => {
  const innerRoute = route({ response: z.object({ id: z.string(), name: z.string() }) }, () => ({
    id: "u1",
    name: 42 as never,
    token: "inner-secret",
  }));
  const ctx = (): Parameters<typeof innerRoute>[0] => {
    const url = new URL("http://localhost/api/me");
    return { request: new Request(url), url, params: {}, query: {}, body: undefined, locals: {} };
  };

  it("route-in-rpc: the generic 500 when hidden", async () => {
    registerRpcModule(MODULE, {
      viaRoute: rpc(z.tuple([]), async () => (await innerRoute(ctx())) as never, {
        response: z.object({ id: z.string() }),
      }),
      viaRoutePlain: rpc(async () => innerRoute(ctx())),
    });
    for (const name of ["viaRoute", "viaRoutePlain"]) {
      const answer = await call(name, [], true);
      expect(answer.status).toBe(500);
      expect(answer.body.error).toBe(GENERIC_ERROR_MESSAGE);
      expect(answer.body.requestId).toMatch(UUID);
      expect(answer.text).not.toContain("u1");
    }
  });

  it("the rpc's own failure still strips to the declared fields", async () => {
    const answer = await call("zod", [true], true);
    expect(decode(answer.body.value)).toEqual({ id: "u1", name: 42 });
  });
});
