// PRD-48 criterion 2 — the onion, and the two ways next() can be misused.
//
// Forgiving where forgiving is safe, loud where it is not. Returning nothing
// after calling next() is harmless and accepted. Returning nothing without
// calling next() dropped the request, and a blank response is the hardest kind
// of bug to trace back to its cause, so it is refused loudly instead.

import { describe, expect, it } from "bun:test";

import { runChain } from "../../src/middleware/run";
import type { Middleware, MiddlewareContext, MiddlewareEntry } from "../../src/middleware/types";

function contextFor(href = "http://localhost/admin/users"): MiddlewareContext {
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

function entry(prefix: string, middleware: Middleware): MiddlewareEntry {
  return { prefix, filePath: `routes${prefix}/_middleware.ts`, middleware };
}

const handlerOk = async (): Promise<Response> => new Response("handler", { status: 200 });

describe("runChain(): passing through", () => {
  it("invokes the handler when the chain is empty", async () => {
    const response = await runChain([], contextFor(), handlerOk);
    expect(await response.text()).toBe("handler");
  });

  it("runs entries outermost first", async () => {
    const order: string[] = [];
    const chain = [
      entry("", async (_ctx, next) => {
        order.push("root in");
        const response = await next();
        order.push("root out");
        return response;
      }),
      entry("/admin", async (_ctx, next) => {
        order.push("admin in");
        return next();
      }),
    ];
    await runChain(chain, contextFor(), async () => {
      order.push("handler");
      return new Response("ok");
    });
    expect(order).toEqual(["root in", "admin in", "handler", "root out"]);
  });

  it("lets a middleware modify the downstream response", async () => {
    const chain = [
      entry("", async (_ctx, next) => {
        const response = await next();
        response.headers.set("x-seen", "1");
        return response;
      }),
    ];
    const response = await runChain(chain, contextFor(), handlerOk);
    expect(response.headers.get("x-seen")).toBe("1");
  });

  it("uses the downstream response when a middleware calls next and returns nothing", async () => {
    const chain = [
      entry("", async (_ctx, next) => {
        await next();
        return undefined;
      }),
    ];
    const response = await runChain(chain, contextFor(), handlerOk);
    expect(await response.text()).toBe("handler");
  });
});

describe("runChain(): short-circuiting", () => {
  it("returns the middleware's response and never reaches the handler", async () => {
    let reached = false;
    const chain = [entry("", () => new Response("denied", { status: 401 }))];
    const response = await runChain(chain, contextFor(), async () => {
      reached = true;
      return new Response("handler");
    });
    expect(response.status).toBe(401);
    expect(reached).toBe(false);
  });

  it("stops at the outermost refusal, leaving inner middleware unrun", async () => {
    let innerRan = false;
    const chain = [
      entry("", () => new Response("denied", { status: 401 })),
      entry("/admin", (_ctx, next) => {
        innerRan = true;
        return next();
      }),
    ];
    await runChain(chain, contextFor(), handlerOk);
    expect(innerRan).toBe(false);
  });
});

describe("runChain(): misuse is loud", () => {
  it("answers 500 when a middleware returns nothing and never called next", async () => {
    const chain = [entry("", () => undefined)];
    const response = await runChain(chain, contextFor(), handlerOk);
    expect(response.status).toBe(500);
  });

  it("keeps the file path out of the client body, since the spec forbids it there", async () => {
    const chain = [entry("/admin", () => undefined)];
    const response = await runChain(chain, contextFor(), handlerOk);
    const body = await response.text();
    expect(body).not.toContain("_middleware.ts");
    expect(body).not.toContain("routes/");
  });

  it("names the file when a middleware drops the request", async () => {
    let described = "";
    const chain = [entry("/admin", () => undefined)];
    await runChain(chain, contextFor(), handlerOk, {
      onError: (describe) => {
        described = describe;
      },
    });
    expect(described).toContain("routes/admin/_middleware.ts");
  });

  it("refuses a second next() call and runs the handler exactly once", async () => {
    let handlerCalls = 0;
    const chain = [
      entry("", async (_ctx, next) => {
        await next();
        return next();
      }),
    ];
    const response = await runChain(chain, contextFor(), async () => {
      handlerCalls += 1;
      return new Response("handler");
    });
    expect(response.status).toBe(500);
    expect(handlerCalls).toBe(1);
  });
});

describe("runChain(): a throwing middleware", () => {
  it("answers 500 and leaks no stack, path or cause", async () => {
    const chain = [
      entry("", () => {
        throw new Error("the admin check exploded");
      }),
    ];
    const response = await runChain(chain, contextFor(), handlerOk);
    const body = await response.text();
    expect(response.status).toBe(500);
    expect(body).not.toContain("at ");
    expect(body).not.toContain("_middleware.ts");
    expect(body).not.toContain("/packages/");
  });

  it("hands the error to onError so the server log keeps what the client cannot see", async () => {
    let captured: unknown;
    const chain = [
      entry("", () => {
        throw new Error("the admin check exploded");
      }),
    ];
    await runChain(chain, contextFor(), handlerOk, {
      onError: (_describe, error) => {
        captured = error;
      },
    });
    expect(captured).toBeInstanceOf(Error);
    expect((captured as Error).stack).toBeDefined();
  });
});

describe("runChain(): one context for the whole chain", () => {
  it("lets a root middleware populate session for its children", async () => {
    let seen: unknown = "not read";
    const chain = [
      entry("", (ctx, next) => {
        ctx.session = { userId: 7 };
        return next();
      }),
      entry("/admin", (ctx, next) => {
        seen = ctx.session;
        return next();
      }),
    ];
    await runChain(chain, contextFor(), handlerOk);
    expect(seen).toEqual({ userId: 7 });
  });
});

// ---------------------------------------------------------------------------
// PRD-153 round 2: the chain's answers, pinned before it stops awaiting per layer
// ---------------------------------------------------------------------------

describe("runChain(): synchronous and asynchronous middleware alike", () => {
  it("a synchronous middleware's own Response, or next()'s promise, is the answer", async () => {
    const own = await runChain(
      [entry("", () => new Response("own", { status: 202 }))],
      contextFor(),
      handlerOk,
    );
    expect(own.status).toBe(202);
    const passed = await runChain([entry("", (_ctx, next) => next())], contextFor(), handlerOk);
    expect(await passed.text()).toBe("handler");
  });

  it("a middleware that awaits next() and returns nothing answers with the downstream", async () => {
    const chain = [
      entry("", async (_ctx, next) => {
        const response = await next();
        response.headers.set("x-seen", "1");
      }),
      entry("/admin", (_ctx, next) => next()),
    ];
    const response = await runChain(chain, contextFor(), handlerOk);
    expect(await response.text()).toBe("handler");
    expect(response.headers.get("x-seen")).toBe("1");
  });

  it("a handler that throws or rejects is answered 500 and logged", async () => {
    const logged: string[] = [];
    const onError = (describe: string): void => {
      logged.push(describe);
    };
    const chain = [entry("", (_ctx, next) => next())];
    const thrown = await runChain(
      chain,
      contextFor(),
      () => {
        throw new Error("sync boom");
      },
      { onError, hideErrors: false },
    );
    expect(thrown.status).toBe(500);
    expect(await thrown.json()).toEqual({ ok: false, error: "sync boom" });
    const rejected = await runChain(
      chain,
      contextFor(),
      () => Promise.reject(new Error("async boom")),
      { onError, hideErrors: true },
    );
    expect(rejected.status).toBe(500);
    expect((await rejected.json()).error).toBe("Internal Server Error");
    expect(logged).toEqual(["sync boom", "async boom"]);
  });

  it("a rejection after next() is answered 500, with the handler run once", async () => {
    let calls = 0;
    const chain = [
      entry("", async (_ctx, next) => {
        await next();
        throw new Error("after");
      }),
    ];
    const response = await runChain(chain, contextFor(), async () => {
      calls += 1;
      return new Response("handler");
    });
    expect(response.status).toBe(500);
    expect(calls).toBe(1);
  });

  it("the outermost middleware sees what the inner one returned", async () => {
    const order: string[] = [];
    const chain = [
      entry("", async (_ctx, next) => {
        order.push("outer in");
        const response = await next();
        order.push(`outer out ${response.status}`);
        return response;
      }),
      entry("/admin", (_ctx, next) => {
        order.push("inner in");
        return next().then((response) => new Response("wrapped", { status: response.status + 1 }));
      }),
    ];
    const response = await runChain(chain, contextFor(), handlerOk);
    expect(await response.text()).toBe("wrapped");
    expect(order).toEqual(["outer in", "inner in", "outer out 201"]);
  });
});
