// PRD-107: compose() folds several middleware into the one a _middleware.ts exports,
// with the same onion and the same next() rules as the chain the server runs.

import { describe, expect, it } from "bun:test";

import { compose } from "../../src/middleware/compose";
import { MiddlewareError } from "../../src/middleware/errors";
import { runChain } from "../../src/middleware/run";
import type { Middleware, MiddlewareContext } from "../../src/middleware/types";

function contextFor(href = "http://localhost/api"): MiddlewareContext {
  const request = new Request(href);
  return {
    cookies: {} as MiddlewareContext["cookies"],
    headers: {},
    styles: new Set<string>(),
    session: null,
    user: null,
    locale: "en",
    request,
    url: new URL(href),
  };
}

async function run(
  middleware: Middleware,
  handler = async (): Promise<Response> => new Response("handler"),
): Promise<Response> {
  const returned = await middleware(contextFor(), handler);
  if (returned === undefined) throw new Error("compose() returned nothing");
  return returned;
}

// ---------------------------------------------------------------------------
// Task 1: compose()
// ---------------------------------------------------------------------------

describe("compose() — the onion", () => {
  it("runs the middleware first to last on the way in, last to first on the way out", async () => {
    const order: string[] = [];
    const named =
      (name: string): Middleware =>
      async (_ctx, next) => {
        order.push(`${name} in`);
        const response = await next();
        order.push(`${name} out`);
        return response;
      };
    await run(compose(named("a"), named("b")), async () => {
      order.push("handler");
      return new Response("ok");
    });
    expect(order).toEqual(["a in", "b in", "handler", "b out", "a out"]);
  });

  it("with nothing to compose — calls next", async () => {
    const response = await run(compose());
    expect(await response.text()).toBe("handler");
  });

  it("a short-circuit stops the rest and the handler", async () => {
    let reached = false;
    const response = await run(
      compose(
        () => new Response("denied", { status: 401 }),
        (_ctx, next) => {
          reached = true;
          return next();
        },
      ),
    );
    expect(response.status).toBe(401);
    expect(reached).toBe(false);
  });

  it("uses the downstream response when a middleware calls next and returns nothing", async () => {
    const response = await run(
      compose(async (_ctx, next) => {
        await next();
        return undefined;
      }),
    );
    expect(await response.text()).toBe("handler");
  });

  it("shares one ctx, so a value set by the first is read by the second", async () => {
    let seen: unknown = null;
    await run(
      compose(
        (ctx, next) => {
          ctx.user = { id: "7" };
          return next();
        },
        (ctx, next) => {
          seen = ctx.user;
          return next();
        },
      ),
    );
    expect(seen).toEqual({ id: "7" });
  });
});

describe("compose() — misuse is loud", () => {
  it("refuses a second next()", async () => {
    const twice = compose(async (_ctx, next) => {
      await next();
      return next();
    });
    await expect(run(twice)).rejects.toBeInstanceOf(MiddlewareError);
  });

  it("refuses a middleware that returns nothing and never called next()", async () => {
    await expect(run(compose(() => undefined))).rejects.toThrow(/compose\(\).*#1/);
  });

  it("inside the server's chain — its errors become the chain's 500", async () => {
    const entry = {
      prefix: "",
      filePath: "routes/_middleware.ts",
      middleware: compose(() => undefined),
    };
    const response = await runChain([entry], contextFor(), async () => new Response("handler"));
    expect(response.status).toBe(500);
  });
});
