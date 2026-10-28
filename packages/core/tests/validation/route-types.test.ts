import { describe, expect, it } from "bun:test";

import { type } from "arktype";
import * as v from "valibot";
import { z } from "zod";

import type { _RouteModule } from "../../src/router/route-type";
import { rpc } from "../../src/rpc/marker";
import { isValidationError, type ValidationIssue } from "../../src/validation/error";
import { route } from "../../src/validation/route";

// ---------------------------------------------------------------------------
// PRD-145 task 1: handler inputs and rpc arguments are typed from the schema
// These functions are never run; tsc --noEmit (bun run check) is the test.
// ---------------------------------------------------------------------------

function routeInputs(): void {
  route(
    {
      query: z.object({ limit: z.coerce.number() }),
      params: v.object({ id: v.string() }),
      headers: type({ "x-api-key": "string" }),
      body: z.object({ title: z.string() }),
    },
    ({ query, params, headers, body, request, url, locals }) => {
      const limit: number = query.limit;
      const id: string = params.id;
      const key: string = headers["x-api-key"];
      const title: string = body.title;
      // @ts-expect-error - limit is a number after the schema
      const wrong: string = query.limit;
      // @ts-expect-error - the body schema declares no isAdmin
      body.isAdmin;
      return { limit, id, key, title, wrong, request, url, locals };
    },
  );

  // No schema for a part: the context keeps its plain type.
  route({ body: z.object({ n: z.number() }) }, ({ query, params, body }) => {
    const raw: string | undefined = query.anything;
    const p: string | string[] | undefined = params.anything;
    return [raw, p, body.n];
  });

  // A route() export satisfies the route module check `.fast/routes.check.ts` applies.
  const module: _RouteModule<undefined> = {
    POST: route({ body: z.object({ n: z.number() }) }, ({ body }) => body.n),
  };
  void module;
}

function rpcArguments(): void {
  const create = rpc(
    z.tuple([z.object({ title: z.string() }), z.number().optional()]),
    async (draft, limit) => {
      const title: string = draft.title;
      const n: number | undefined = limit;
      return { title, n };
    },
  );
  void create({ title: "a" }, 2);
  void create({ title: "a" });
  // @ts-expect-error - the first argument must match the schema's input
  void create({ title: 1 });

  const ark = rpc(type(["string", "number"]), async (a, b) => a.length + b);
  void ark("a", 1);
  // @ts-expect-error - two arguments are required
  void ark("a");

  const plain = rpc(async (n: number) => n);
  void plain(1);
}

// PRD-145 task 2: a response schema types what the handler returns and what is sent.
function responseTypes(): void {
  const row = { id: "u1", name: "Ada", passwordHash: "x" };
  const GET = route({ response: z.object({ id: z.string(), name: z.string() }) }, () => row);
  void (async () => {
    const sent = await GET({} as never);
    if (sent instanceof Response) return;
    const name: string = sent.name;
    // @ts-expect-error - the schema's output has no passwordHash
    void sent.passwordHash;
    void name;
  })();

  route({ response: z.object({ id: z.string() }) }, () => new Response(null, { status: 204 }));
  // @ts-expect-error - the handler must return what the response schema takes
  route({ response: z.object({ id: z.string() }) }, () => ({ id: 1 }));
}

// PRD-145 task 2: rpc(argsSchema, fn, { response }) types fn's return value from the
// schema's input and what a caller receives from its output.
function rpcResponseTypes(): void {
  const row = { id: "u1", name: "Ada", passwordHash: "x" };
  const User = z.object({ id: z.string(), name: z.string().transform((s) => s.length) });

  const me = rpc(z.tuple([z.string()]), async (id) => ({ ...row, id }), { response: User });
  void (async () => {
    const sent = await me("u1");
    const length: number = sent.name;
    // @ts-expect-error - the schema's output has no passwordHash
    void sent.passwordHash;
    // @ts-expect-error - the argument schema still types the call
    void me(1);
    void length;
  })();

  // @ts-expect-error - fn must return what the response schema takes
  rpc(z.tuple([z.string()]), async () => ({ id: 1 }), { response: User });

  // ArkType schemas are functions: the third argument still tells the forms apart.
  const ark = rpc(type(["string"]), (id) => ({ id, name: "Ada" }), {
    response: type({ id: "string" }),
  });
  void (async () => {
    const id: string = (await ark("u1")).id;
    // @ts-expect-error - ArkType's output type declares no name
    void (await ark("u1")).name;
    void id;
  })();

  // No arguments: rpc(fn, { response }).
  const current = rpc(async () => row, { response: v.object({ id: v.string() }) });
  void (async () => {
    const id: string = (await current()).id;
    // @ts-expect-error - the Valibot schema declares no passwordHash
    void (await current()).passwordHash;
    void id;
  })();
  // @ts-expect-error - fn must return what the response schema takes
  rpc(async () => ({ id: 1 }), { response: v.object({ id: v.string() }) });
}

function clientErrors(failure: unknown): readonly ValidationIssue[] {
  if (!isValidationError(failure)) return [];
  const first: ReadonlyArray<string | number> | undefined = failure.issues[0]?.path;
  void first;
  return failure.issues;
}

describe("route() and rpc(schema, fn): types", () => {
  it("compiles (checked by tsc)", () => {
    expect(typeof routeInputs).toBe("function");
    expect(typeof rpcArguments).toBe("function");
    expect(typeof responseTypes).toBe("function");
    expect(typeof rpcResponseTypes).toBe("function");
    expect(clientErrors(new Error("x"))).toEqual([]);
  });
});
