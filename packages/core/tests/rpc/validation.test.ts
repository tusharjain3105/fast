import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { type } from "arktype";
import * as v from "valibot";
import { z } from "zod";

import type { MiddlewareEntry } from "../../src/middleware/types";
import { rpcClient } from "../../src/rpc/client";
import { decode, encode } from "../../src/rpc/codec";
import { withRequestContext } from "../../src/rpc/context";
import { handleRpcRequest, RPC_PATH } from "../../src/rpc/endpoint";
import { rpc, rpcExportNames, rpcId } from "../../src/rpc/marker";
import { _clearRpcRegistry, registerRpcModule } from "../../src/rpc/registry";
import { isValidationError } from "../../src/validation/error";

// PRD-145 task 1: rpc(schema, fn) checks the argument tuple on the server, and a
// failed call rejects on the client with a ValidationError.

const MODULE = "server/riffs.server.ts";
const idFor = (name: string): string => rpcId(MODULE, name);

const calls: unknown[][] = [];

beforeEach(() => {
  calls.length = 0;
  _clearRpcRegistry();
  registerRpcModule(MODULE, {
    zodCreate: rpc(
      z.tuple([z.object({ title: z.string().trim().min(1) }), z.number().int().max(100)]),
      async (draft, limit) => {
        calls.push([draft, limit]);
        return { title: draft.title, limit };
      },
    ),
    valibotCreate: rpc(
      v.tuple([v.object({ title: v.pipe(v.string(), v.minLength(1)) }), v.number()]),
      async (draft, limit) => {
        calls.push([draft, limit]);
        return draft.title.length + limit;
      },
    ),
    arkCreate: rpc(type([{ title: "string > 0" }, "number"]), async (draft, limit) => {
      calls.push([draft, limit]);
      return draft.title.length + limit;
    }),
    when: rpc(z.tuple([z.date()]), async (at) => at.getUTCFullYear()),
    plain: rpc(async (n: number) => n * 2),
  });
});

function call(name: string, args: unknown[]): Promise<Response> {
  return handleRpcRequest(
    new Request(`http://localhost${RPC_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: idFor(name), args: args.map((arg) => encode(arg)) }),
    }),
  );
}

// ---------------------------------------------------------------------------
// Task 1: the server checks the argument tuple
// ---------------------------------------------------------------------------

describe("rpc(schema, fn): the endpoint", () => {
  for (const name of ["zodCreate", "valibotCreate", "arkCreate"]) {
    it(`${name}: valid arguments reach the function`, async () => {
      const response = await call(name, [{ title: "Riff" }, 3]);
      expect(response.status).toBe(200);
      expect(calls).toEqual([[{ title: "Riff" }, 3]]);
    });

    it(`${name}: invalid arguments answer 422 with paths relative to the arguments`, async () => {
      const response = await call(name, [{ title: "" }, 3]);
      expect(response.status).toBe(422);
      expect(response.headers.get("content-type")).toBe("application/problem+json");
      const body = (await response.json()) as { status: number; issues: unknown[] };
      expect(body.status).toBe(422);
      expect(body.issues).toHaveLength(1);
      expect(body.issues[0]).toMatchObject({ path: [0, "title"] });
      expect(calls).toEqual([]);
    });
  }

  it("the function receives the schema's output", async () => {
    await call("zodCreate", [{ title: "  Riff  ", extra: 1 }, 3]);
    expect(calls).toEqual([[{ title: "Riff" }, 3]]);
  });

  it("a missing argument is reported at its index", async () => {
    const response = await call("valibotCreate", [{ title: "a" }]);
    expect(response.status).toBe(422);
    const body = (await response.json()) as { issues: Array<{ path: unknown[] }> };
    expect(body.issues.map((issue) => issue.path)).toEqual([[1]]);
  });

  it("arguments are decoded before the schema sees them", async () => {
    const response = await call("when", [new Date("2026-01-02T00:00:00Z")]);
    expect(response.status).toBe(200);
    expect(decode(((await response.json()) as { value: unknown }).value)).toBe(2026);
  });

  it("an rpc() without a schema behaves as before", async () => {
    const response = await call("plain", ["not a number"]);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { value: unknown }).value).toBeNull();
  });

  it("middleware runs before the check, so its refusal wins", async () => {
    const entries: MiddlewareEntry[] = [
      {
        prefix: "",
        filePath: "routes/_middleware.ts",
        middleware: () => new Response("no", { status: 401 }),
      },
    ];
    const response = await handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: idFor("zodCreate"), args: [{ title: "" }, 3] }),
      }),
      { withContext: withRequestContext, middleware: { entries, routesDir: "routes" } },
    );
    expect(response.status).toBe(401);
  });

  for (const hideErrors of [true, false]) {
    it(`a validator that throws is a 500 like a throwing function (hideErrors: ${hideErrors})`, async () => {
      const throwing = {
        "~standard": {
          version: 1 as const,
          vendor: "test",
          validate: (): never => {
            throw new Error("SECRET");
          },
        },
      };
      const rejecting = {
        "~standard": {
          version: 1 as const,
          vendor: "test",
          validate: async (): Promise<never> => {
            throw new Error("SECRET");
          },
        },
      };
      registerRpcModule(MODULE, {
        throws: rpc(throwing, async () => "ran"),
        rejects: rpc(rejecting, async () => "ran"),
      });
      const passthrough: MiddlewareEntry[] = [
        { prefix: "", filePath: "routes/_middleware.ts", middleware: async (_ctx, next) => next() },
      ];
      for (const name of ["throws", "rejects"]) {
        for (const middleware of [undefined, { entries: passthrough, routesDir: "routes" }]) {
          const logged: unknown[][] = [];
          const response = await handleRpcRequest(
            new Request(`http://localhost${RPC_PATH}`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ id: idFor(name), args: [] }),
            }),
            {
              hideErrors,
              withContext: withRequestContext,
              middleware,
              onError: (...args) => logged.push(args),
            },
          );
          expect(response.status).toBe(500);
          const body = (await response.json()) as Record<string, unknown>;
          expect(body.ok).toBe(false);
          expect(logged).toHaveLength(1);
          if (hideErrors) {
            expect(JSON.stringify(body)).not.toContain("SECRET");
            expect(typeof body.requestId).toBe("string");
            expect(logged[0]?.[2]).toBe(body.requestId);
          } else {
            expect(body.error).toBe("SECRET");
          }
        }
      }
    });
  }

  it("a server-side call is checked too, and rejects with a ValidationError", async () => {
    const create = rpc(z.tuple([z.string().min(2)]), async (title) => title.toUpperCase());
    expect(await create("ab")).toBe("AB");
    const failure = await create("a").catch((e: unknown) => e);
    expect(isValidationError(failure)).toBe(true);
  });

  it("rpcExportNames() finds an export wrapped with a schema", () => {
    const source =
      `import { rpc } from "@fast/core/server";\n` +
      `import { z } from "zod";\n` +
      `export const deleteRiff = rpc(z.tuple([z.uuid()]), async (id) => id);\n`;
    expect(rpcExportNames(source)).toEqual(["deleteRiff"]);
  });
});

// ---------------------------------------------------------------------------
// Task 1: the client rejects with a ValidationError
// ---------------------------------------------------------------------------

describe("rpcClient(): a failed check", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function routeFetchToServer(): void {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      handleRpcRequest(
        new Request(`http://localhost${String(input)}`, init as RequestInit),
      )) as typeof fetch;
  }

  it("rejects with a ValidationError carrying the issues", async () => {
    routeFetchToServer();
    const create = rpcClient(idFor("zodCreate"));
    const failure = await create({ title: "" }, 500).catch((e: unknown) => e);
    expect(isValidationError(failure)).toBe(true);
    if (!isValidationError(failure)) return;
    expect(failure).toBeInstanceOf(Error);
    expect(failure.name).toBe("ValidationError");
    expect(failure.issues.map((issue) => issue.path)).toEqual([[0, "title"], [1]]);
    expect(failure.message).toContain("Invalid input");
  });

  it("a passing call still resolves with the value", async () => {
    routeFetchToServer();
    expect(await rpcClient(idFor("zodCreate"))({ title: "a" }, 1)).toEqual({
      title: "a",
      limit: 1,
    });
  });

  it("any other failure is still a plain Error", async () => {
    routeFetchToServer();
    const failure = await rpcClient("nope")().catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(Error);
    expect(isValidationError(failure)).toBe(false);
  });
});

describe("isValidationError()", () => {
  it("is false for anything else", () => {
    expect(isValidationError(new Error("x"))).toBe(false);
    expect(isValidationError({ name: "ValidationError", issues: [] })).toBe(false);
    expect(isValidationError(null)).toBe(false);
  });
});
