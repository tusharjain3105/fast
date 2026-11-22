// PRD-107: compose() folds several middleware into the one a _middleware.ts exports,
// with the same onion and the same next() rules as the chain the server runs.

import { describe, expect, it } from "bun:test";

import { compose } from "../../src/middleware/compose";
import { cors } from "../../src/middleware/cors";
import { MiddlewareError } from "../../src/middleware/errors";
import { isPureMiddleware } from "../../src/middleware/pure";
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

describe("compose(): the onion", () => {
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

  it("with nothing to compose: calls next", async () => {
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

describe("compose(): misuse is loud", () => {
  it("refuses a second next()", async () => {
    const twice = compose(async (_ctx, next) => {
      await next();
      return next();
    });
    await expect(run(twice)).rejects.toBeInstanceOf(MiddlewareError);
  });

  it("refuses a middleware that returns nothing and never called next()", async () => {
    await expect(run(compose(() => undefined))).rejects.toThrow(/position 1 of compose\(\)/);
  });

  it("names the position of the middleware at fault", async () => {
    await expect(
      run(
        compose(
          (_ctx, next) => next(),
          () => undefined,
        ),
      ),
    ).rejects.toThrow(/position 2 of compose\(\)/);
  });

  it("inside the server's chain: its errors become the chain's 500", async () => {
    const entry = {
      prefix: "",
      filePath: "routes/_middleware.ts",
      middleware: compose(() => undefined),
    };
    const response = await runChain([entry], contextFor(), async () => new Response("handler"));
    expect(response.status).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// Review fixes: a synchronous throw is a rejection
// ---------------------------------------------------------------------------

describe("compose(): synchronous throws", () => {
  it("a middleware that throws synchronously: next().catch() above it sees the error", async () => {
    let caught: unknown = null;
    const outer: Middleware = (_ctx, next) =>
      next().catch((error: unknown) => {
        caught = error;
        return new Response("recovered", { status: 502 });
      });
    const thrower: Middleware = () => {
      throw new Error("sync boom");
    };
    const response = await run(compose(outer, thrower));
    expect(response.status).toBe(502);
    expect((caught as Error).message).toBe("sync boom");
  });

  it("a retry after a synchronous throw: the second next() is refused, not run again", async () => {
    let throws = 0;
    let second: unknown = null;
    const retrying: Middleware = async (_ctx, next) => {
      await next().catch(() => undefined);
      second = await next().catch((error: unknown) => error);
      return new Response("done");
    };
    const thrower: Middleware = () => {
      throws += 1;
      throw new Error("sync boom");
    };
    await run(compose(retrying, thrower));
    expect(throws).toBe(1);
    expect(second).toBeInstanceOf(MiddlewareError);
  });

  it("the first middleware throwing synchronously: compose() itself rejects", async () => {
    const composed = compose(() => {
      throw new Error("first");
    });
    const result = composed({} as MiddlewareContext, async () => new Response("handler"));
    expect(result).toBeInstanceOf(Promise);
    await expect(result).rejects.toThrow("first");
  });

  it("a sync throw after next(): the unawaited downstream rejection is not left unhandled", async () => {
    const unhandled: unknown[] = [];
    const listener = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", listener);
    try {
      const below: Middleware = async () => {
        throw new Error("below");
      };
      const above: Middleware = (_ctx, next) => {
        void next();
        throw new Error("above");
      };
      await expect(run(compose(above, below))).rejects.toThrow("above");
      await Bun.sleep(10);
    } finally {
      process.off("unhandledRejection", listener);
    }
    expect(unhandled).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// PRD-160 task 1 review: pure middleware does not hold a page to ssr
// ---------------------------------------------------------------------------
describe("isPureMiddleware(): Fast's pure factories", () => {
  it("cors() is pure", () => {
    expect(isPureMiddleware(cors({ origin: "*" }))).toBe(true);
  });

  it("compose() of pure middleware is pure", () => {
    expect(isPureMiddleware(compose(cors({ origin: "*" })))).toBe(true);
  });

  it("compose() with any unmarked middleware is not", () => {
    const own: Middleware = (_ctx, next) => next();
    expect(isPureMiddleware(compose(cors({ origin: "*" }), own))).toBe(false);
    expect(isPureMiddleware(own)).toBe(false);
  });
});
