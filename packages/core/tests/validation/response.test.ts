import { describe, expect, it } from "bun:test";

import { type } from "arktype";
import * as v from "valibot";
import { z } from "zod";

import { invokeRouteHandler } from "../../src/adapters/handler";
import type { RouteHandlerContext } from "../../src/router/routes";
import { GENERIC_ERROR_MESSAGE } from "../../src/server/hidden-error";
import type { StandardSchemaV1 } from "../../src/socket/standard-schema";
import { isResponseValidationError } from "../../src/validation/response";
import { route } from "../../src/validation/route";

// PRD-145 task 2: route({ response }, handler) sends the response schema's output, so a
// field the schema does not declare never leaves the server. A response that fails its
// schema answers 500 naming the field while errors show (dev, tests); with errors hidden
// (fast start) it is logged under a request id and sent reduced to the declared fields,
// or, when the schema cannot describe them, answered with the generic 500.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ROW = { id: "u1", name: "Ada", passwordHash: "argon2$secret" };
const BAD_ROW = { id: "u1", name: 42, passwordHash: "argon2$secret" };

function context(): RouteHandlerContext {
  const url = new URL("http://localhost/api/me");
  return { request: new Request(url), url, params: {}, query: {}, body: undefined, locals: {} };
}

const USERS: ReadonlyArray<readonly [string, StandardSchemaV1]> = [
  ["Zod 4", z.object({ id: z.string(), name: z.string() })],
  ["Valibot", v.object({ id: v.string(), name: v.string() })],
  ["ArkType", type({ id: "string", name: "string" })],
];

interface Logged {
  error: unknown;
  requestId: string | undefined;
}

async function invoke(
  handler: (ctx: RouteHandlerContext) => unknown,
  hideErrors: boolean,
): Promise<{ status: number; text: string; logged: Logged[] }> {
  const logged: Logged[] = [];
  const response = await invokeRouteHandler(handler, context(), {
    hideErrors,
    onError: (error, requestId) => logged.push({ error, requestId }),
  });
  return { status: response.status, text: await response.text(), logged };
}

// ---------------------------------------------------------------------------
// Task 2: a response that passes sends the schema's output
// ---------------------------------------------------------------------------

describe("route(): response schema, passing", () => {
  for (const [name, schema] of USERS) {
    it(`${name}: a passwordHash column never reaches the client`, async () => {
      const GET = route({ response: schema }, () => ROW);
      expect(await GET(context())).toEqual({ id: "u1", name: "Ada" });
    });
  }

  it("sends the validator's output, not the handler's value", async () => {
    const GET = route(
      { response: z.object({ name: z.string().trim(), role: z.string().default("user") }) },
      () => ({ name: "  Ada " }),
    );
    expect(await GET(context())).toEqual({ name: "Ada", role: "user" });
  });

  it("ArkType: undeclared fields are dropped at every depth", async () => {
    const GET = route({ response: type({ users: type({ id: "string" }).array() }) }, () => ({
      users: [ROW, { id: "u2", token: "t" }],
      total: 2,
    }));
    expect(await GET(context())).toEqual({ users: [{ id: "u1" }, { id: "u2" }] });
  });

  it("a field the schema cannot describe keeps the validator's output", async () => {
    const GET = route(
      { response: z.object({ id: z.string(), at: z.date(), n: z.string().transform(Number) }) },
      () => ({ id: "1", at: new Date(0), n: "7", passwordHash: "x" }),
    );
    expect(await GET(context())).toEqual({ id: "1", at: new Date(0), n: 7 });
  });

  it("a returned Response is sent as it is", async () => {
    const answer = new Response("gone", { status: 410 });
    const GET = route({ response: z.object({ id: z.string() }) }, () => answer);
    expect(await GET(context())).toBe(answer);
  });

  it("no response schema: the handler's value as it is, no copy", async () => {
    const value = { ...ROW };
    const GET = route({}, () => value);
    expect(await GET(context())).toBe(value);
  });
});

// ---------------------------------------------------------------------------
// Task 2: a response that fails, errors shown (dev and tests)
// ---------------------------------------------------------------------------

describe("route(): response schema, failing with errors shown", () => {
  for (const [name, schema] of USERS) {
    it(`${name}: 500 naming the field, never the data`, async () => {
      const GET = route({ response: schema }, () => BAD_ROW);
      const answer = await invoke(GET, false);
      expect(answer.status).toBe(500);
      expect(answer.text).toContain("name");
      expect(answer.text).not.toContain("argon2");
    });
  }

  it("the thrown error carries the issues with paths relative to the response", async () => {
    const GET = route({ response: z.object({ user: z.object({ name: z.string() }) }) }, () => ({
      // A row the handler's type allows only by a cast: the schema is the runtime check.
      user: BAD_ROW as never,
    }));
    let thrown: unknown;
    try {
      await GET(context());
    } catch (error) {
      thrown = error;
    }
    expect(isResponseValidationError(thrown)).toBe(true);
    const failure = thrown as Error & { issues: Array<{ path: unknown[] }> };
    expect(failure.issues[0]?.path).toEqual(["user", "name"]);
    expect(failure.message).toContain("user.name");
  });
});

// ---------------------------------------------------------------------------
// Task 2: a response that fails, errors hidden (fast start)
// ---------------------------------------------------------------------------

describe("route(): response schema, failing with errors hidden", () => {
  for (const [name, schema] of [USERS[0], USERS[2]] as const) {
    it(`${name}: logged under a request id, sent reduced to the declared fields`, async () => {
      const GET = route({ response: schema }, () => BAD_ROW);
      const answer = await invoke(GET, true);
      expect(answer.status).toBe(200);
      expect(JSON.parse(answer.text)).toEqual({ id: "u1", name: 42 });
      expect(answer.logged).toHaveLength(1);
      expect(answer.logged[0]?.requestId).toMatch(UUID);
      const message = (answer.logged[0]?.error as Error).message;
      expect(message).toContain("name");
      expect(message).not.toContain("argon2");
    });
  }

  it("Valibot describes no fields: fails closed with the generic 500", async () => {
    const GET = route({ response: USERS[1]?.[1] as StandardSchemaV1 }, () => BAD_ROW);
    const answer = await invoke(GET, true);
    expect(answer.status).toBe(500);
    const body = JSON.parse(answer.text) as { error: string; requestId: string };
    expect(body.error).toBe(GENERIC_ERROR_MESSAGE);
    expect(body.requestId).toMatch(UUID);
    expect(answer.logged[0]?.requestId).toBe(body.requestId);
    expect(answer.text).not.toContain("argon2");
  });

  it("a transform field holding data fails closed rather than send it raw", async () => {
    const GET = route(
      { response: z.object({ id: z.number(), token: z.string().transform((s) => s.slice(0, 2)) }) },
      () => ({ id: "not a number" as never, token: "raw-secret" }),
    );
    const answer = await invoke(GET, true);
    expect(answer.status).toBe(500);
    expect(answer.text).not.toContain("raw-secret");
    expect((answer.logged[0]?.error as Error).message).toContain("token");
  });
});
