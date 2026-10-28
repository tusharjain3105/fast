import { describe, expect, it } from "bun:test";

import { type } from "arktype";
import * as v from "valibot";
import { z } from "zod";

import type { RouteHandlerContext } from "../../src/router/routes";
import type { StandardSchemaV1 } from "../../src/socket/standard-schema";
import { route } from "../../src/validation/route";

// PRD-145 task 1: route({ params, query, headers, body }, handler) checks its input
// before the handler runs, and answers 422 or 400 in problem+json when it cannot.

// As the server hands a body over: parsed JSON, or undefined when it does not parse.
function parsedOrUndefined(body: unknown): unknown {
  try {
    return body === undefined ? undefined : JSON.parse(String(body));
  } catch {
    return undefined;
  }
}

function contextFor(
  url: string,
  init: RequestInit & { params?: Record<string, string | string[]>; body?: unknown } = {},
): RouteHandlerContext {
  const request = new Request(url, init);
  const parsed = new URL(url);
  return {
    request,
    url: parsed,
    params: init.params ?? {},
    query: Object.fromEntries(parsed.searchParams),
    body: parsedOrUndefined(init.body),
    locals: {},
  };
}

function postJson(body: unknown, url = "http://localhost/api/riffs"): RouteHandlerContext {
  return contextFor(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function problem(result: unknown): Promise<{
  status: number;
  type: string | null;
  body: { type: string; title: string; status: number; issues: unknown[] };
}> {
  expect(result).toBeInstanceOf(Response);
  const response = result as Response;
  return {
    status: response.status,
    type: response.headers.get("content-type"),
    body: (await response.json()) as {
      type: string;
      title: string;
      status: number;
      issues: unknown[];
    },
  };
}

const BODIES: ReadonlyArray<readonly [string, StandardSchemaV1]> = [
  ["Zod 4", z.object({ title: z.string().min(1), bpm: z.number().int() })],
  ["Valibot", v.object({ title: v.pipe(v.string(), v.minLength(1)), bpm: v.number() })],
  ["ArkType", type({ title: "string > 0", bpm: "number" })],
];

// ---------------------------------------------------------------------------
// Task 1: body
// ---------------------------------------------------------------------------

describe("route(): body", () => {
  for (const [name, schema] of BODIES) {
    it(`${name}: a valid body reaches the handler as the schema's output`, async () => {
      let seen: unknown;
      const POST = route({ body: schema }, ({ body }) => {
        seen = body;
        return { ok: true };
      });
      expect(await POST(postJson({ title: "Riff", bpm: 120 }))).toEqual({ ok: true });
      expect(seen).toEqual({ title: "Riff", bpm: 120 });
    });

    it(`${name}: a body that fails answers 422 problem+json and the handler never runs`, async () => {
      let ran = false;
      const POST = route({ body: schema }, () => {
        ran = true;
        return null;
      });
      const answer = await problem(await POST(postJson({ title: "", bpm: 120 })));
      expect(ran).toBe(false);
      expect(answer.status).toBe(422);
      expect(answer.type).toBe("application/problem+json");
      expect(answer.body).toMatchObject({
        type: "https://fast.dev/errors/validation",
        title: "Invalid input",
        status: 422,
      });
      expect(answer.body.issues).toHaveLength(1);
      expect(answer.body.issues[0]).toMatchObject({ path: ["body", "title"] });
      expect(typeof (answer.body.issues[0] as { message: unknown }).message).toBe("string");
    });
  }

  it("Zod strips fields the schema does not name before the handler sees them", async () => {
    let seen: unknown;
    const POST = route({ body: z.object({ title: z.string() }) }, ({ body }) => {
      seen = body;
      return null;
    });
    await POST(postJson({ title: "a", isAdmin: true }));
    expect(seen).toEqual({ title: "a" });
  });

  it("malformed JSON answers 400 in the same format", async () => {
    const POST = route({ body: z.object({ title: z.string() }) }, () => null);
    const ctx = contextFor("http://localhost/api/riffs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{ not json",
    });
    const answer = await problem(await POST(ctx));
    expect(answer.status).toBe(400);
    expect(answer.type).toBe("application/problem+json");
    expect(answer.body).toMatchObject({ status: 400, issues: [{ path: ["body"] }] });
  });

  it("a body that is not JSON answers 400 when the route has a body schema", async () => {
    const POST = route({ body: z.object({ title: z.string() }) }, () => null);
    const ctx = contextFor("http://localhost/api/riffs", {
      method: "POST",
      headers: { "content-type": "application/xml" },
      body: "<riff/>",
    });
    const answer = await problem(await POST(ctx));
    expect(answer.status).toBe(400);
    expect(answer.body.issues).toEqual([
      { path: ["body"], message: expect.stringContaining("application/json") },
    ]);
  });

  it("a missing body goes to the schema, so an optional body passes", async () => {
    const POST = route({ body: z.object({ title: z.string() }).optional() }, ({ body }) => ({
      got: body ?? null,
    }));
    const ctx = contextFor("http://localhost/api/riffs", { method: "POST" });
    expect(await POST(ctx)).toEqual({ got: null });
  });
});

// ---------------------------------------------------------------------------
// Task 1: query, params, headers
// ---------------------------------------------------------------------------

describe("route(): query, params and headers", () => {
  it("query values arrive as raw strings; coercion is the schema's", async () => {
    let seen: unknown;
    const GET = route(
      { query: z.object({ limit: z.coerce.number().int().max(100).default(20) }) },
      ({ query }) => {
        seen = query;
        return null;
      },
    );
    await GET(contextFor("http://localhost/api/riffs?limit=7"));
    expect(seen).toEqual({ limit: 7 });
    await GET(contextFor("http://localhost/api/riffs"));
    expect(seen).toEqual({ limit: 20 });

    const raw = route({ query: z.object({ limit: z.number() }) }, () => null);
    const answer = await problem(await raw(contextFor("http://localhost/api/riffs?limit=7")));
    expect(answer.status).toBe(422);
    expect(answer.body.issues[0]).toMatchObject({ path: ["query", "limit"] });
  });

  it("a repeated query key arrives as an array", async () => {
    let seen: unknown;
    const GET = route(
      { query: v.object({ tag: v.array(v.string()), page: v.string() }) },
      ({ query }) => {
        seen = query;
        return null;
      },
    );
    await GET(contextFor("http://localhost/api/riffs?tag=a&tag=b&page=1"));
    expect(seen).toEqual({ tag: ["a", "b"], page: "1" });
  });

  it("a __proto__ query key is an own key and never swaps the prototype", async () => {
    let input: unknown;
    const capture: StandardSchemaV1 = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate(value) {
          input = value;
          return { value };
        },
      },
    };
    const GET = route({ query: capture }, () => null);
    await GET(contextFor("http://localhost/api/riffs?__proto__=a&__proto__=b&constructor=c"));
    const query = input as Record<string, unknown>;
    expect(Object.getPrototypeOf(query)).toBeNull();
    expect(Object.getOwnPropertyDescriptor(query, "__proto__")?.value).toEqual(["a", "b"]);
    expect(Object.getOwnPropertyDescriptor(query, "constructor")?.value).toBe("c");
    expect(({} as Record<string, unknown>).a).toBeUndefined();

    let seen: unknown;
    const zodGET = route({ query: z.object({ tag: z.string() }) }, ({ query: parsed }) => {
      seen = parsed;
      return null;
    });
    await zodGET(contextFor("http://localhost/api/riffs?__proto__=x&tag=t"));
    expect(seen).toEqual({ tag: "t" });
    expect(Object.getPrototypeOf(seen)).toBe(Object.prototype);
  });

  it("params are checked and replaced by the schema's output", async () => {
    let seen: unknown;
    const GET = route({ params: z.object({ id: z.uuid() }) }, ({ params }) => {
      seen = params;
      return null;
    });
    const id = "4f8d3b1c-9b2a-4c1e-8f3a-2b6d7e9c0a11";
    await GET(contextFor(`http://localhost/api/riffs/${id}`, { params: { id } }));
    expect(seen).toEqual({ id });

    const answer = await problem(
      await GET(contextFor("http://localhost/api/riffs/x", { params: { id: "x" } })),
    );
    expect(answer.status).toBe(422);
    expect(answer.body.issues[0]).toMatchObject({ path: ["params", "id"] });
  });

  it("headers are checked by lowercase name", async () => {
    let seen: unknown;
    const GET = route({ headers: type({ "x-api-key": "string" }) }, ({ headers }) => {
      seen = headers["x-api-key"];
      return null;
    });
    await GET(contextFor("http://localhost/api/riffs", { headers: { "X-Api-Key": "k1" } }));
    expect(seen).toBe("k1");

    const answer = await problem(await GET(contextFor("http://localhost/api/riffs")));
    expect(answer.status).toBe(422);
    expect(answer.body.issues[0]).toMatchObject({ path: ["headers", "x-api-key"] });
  });

  it("every failing part is reported in one answer", async () => {
    const POST = route(
      { query: z.object({ dry: z.literal("1") }), body: z.object({ title: z.string() }) },
      () => null,
    );
    const answer = await problem(await POST(postJson({}, "http://localhost/api/riffs?dry=0")));
    expect(answer.body.issues.map((issue) => (issue as { path: unknown }).path)).toEqual([
      ["query", "dry"],
      ["body", "title"],
    ]);
  });

  it("the rest of the context reaches the handler unchanged", async () => {
    const GET = route({ query: z.object({}) }, (ctx) => ({
      path: ctx.url.pathname,
      method: ctx.request.method,
      locals: ctx.locals,
    }));
    expect(await GET(contextFor("http://localhost/api/riffs"))).toEqual({
      path: "/api/riffs",
      method: "GET",
      locals: {},
    });
  });

  it("a handler's own Response and thrown errors pass through", async () => {
    const GET = route({}, () => new Response("raw", { status: 201 }));
    expect(((await GET(contextFor("http://localhost/x"))) as Response).status).toBe(201);
    const boom = route({}, () => {
      throw new Error("boom");
    });
    expect(boom(contextFor("http://localhost/x"))).rejects.toThrow("boom");
  });
});
