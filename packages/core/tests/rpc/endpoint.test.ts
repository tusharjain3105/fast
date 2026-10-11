// PRD-47 criterion 4 — the one endpoint, and what it refuses to say.
//
// Everything a browser can reach on the server passes through here, so the
// interesting tests are the negative ones. An unknown id and a malformed body
// must be indistinguishable, or a caller can probe for what exists. A thrown
// error must give up its message and nothing else, because a stack trace
// describes the shape of the server.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type { MiddlewareEntry } from "../../src/middleware/types";
import { decode, encode } from "../../src/rpc/codec";
import { withRequestContext } from "../../src/rpc/context";
import { handleRpcRequest, RPC_PATH } from "../../src/rpc/endpoint";
import { rpc, rpcId } from "../../src/rpc/marker";
import { _clearRpcRegistry, registerRpcModule } from "../../src/rpc/registry";
import { Fast } from "../../src/server/context";
import {
  createTraceBuffer,
  disableTracing,
  enableTracing,
  runTraced,
  TRACE_HEADER,
} from "../../src/server/trace";

const MODULE = "routes/riffs.server.ts";
const idFor = (name: string) => rpcId(MODULE, name);

beforeEach(() => {
  _clearRpcRegistry();
  registerRpcModule(MODULE, {
    listRiffs: rpc(async (limit: number) => ({ limit, rows: ["a"] })),
    whenever: rpc(async () => new Date("2026-09-14T00:00:00.000Z")),
    explode: rpc(async () => {
      throw new Error("the riff table is on fire");
    }),
    explodeOddly: rpc(async () => {
      throw "a bare string";
    }),
    readCookie: rpc(async () => "unset"),
    hashPassword: async (pw: string) => `hashed:${pw}`,
  });
});

function call(body: unknown, init: RequestInit = {}): Promise<Response> {
  return handleRpcRequest(
    new Request(`http://localhost${RPC_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      ...init,
    }),
  );
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

describe("a call that should work", () => {
  it("invokes the function and returns its value", async () => {
    const response = await call({ id: idFor("listRiffs"), args: encode([3]) });
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.ok).toBe(true);
    expect(decode(body.value)).toEqual({ limit: 3, rows: ["a"] });
  });

  it("carries a return type JSON would have flattened", async () => {
    const body = await json(await call({ id: idFor("whenever"), args: encode([]) }));
    expect(decode(body.value)).toBeInstanceOf(Date);
  });

  it("accepts a call with no arguments", async () => {
    expect((await call({ id: idFor("whenever"), args: encode([]) })).status).toBe(200);
  });
});

describe("what it refuses to distinguish", () => {
  it("answers an unknown id exactly as it answers a malformed body", async () => {
    // Probing must not reveal which ids exist. Status and body both have to
    // match, or the difference is the oracle.
    const unknown = await call({ id: "0".repeat(32), args: encode([]) });
    const malformed = await call({ nonsense: true });

    expect(unknown.status).toBe(malformed.status);
    expect(await json(unknown)).toEqual(await json(malformed));
  });

  it("answers an unwrapped export the same way", async () => {
    // hashPassword is exported from the module but was never wrapped, so it is
    // not an endpoint and must look exactly like one that never existed.
    const unwrapped = await call({ id: idFor("hashPassword"), args: encode([]) });
    const unknown = await call({ id: "0".repeat(32), args: encode([]) });
    expect(unwrapped.status).toBe(unknown.status);
    expect(await json(unwrapped)).toEqual(await json(unknown));
  });

  it("answers unparseable JSON the same way", async () => {
    const broken = await handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not json",
      }),
    );
    const unknown = await call({ id: "0".repeat(32), args: encode([]) });
    expect(broken.status).toBe(unknown.status);
    expect(await json(broken)).toEqual(await json(unknown));
  });

  it("refuses args that are not a list", async () => {
    const response = await call({ id: idFor("listRiffs"), args: { 0: 3 } });
    expect(response.status).toBe(400);
  });
});

describe("what it refuses to accept", () => {
  it("rejects GET, which is the shape a CSRF attempt takes", async () => {
    const response = await handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, { method: "GET" }),
    );
    expect(response.status).toBe(405);
  });

  it("rejects a valid call sent with a content type a cross-origin form can use", async () => {
    // This is the real vector, and the reason the body here is deliberately
    // well-formed and names a real function. A cross-origin <form> can POST
    // text/plain with no CORS check, and enctype="text/plain" lets it shape
    // that text. It cannot send application/json without a preflight. A test
    // that sends malformed junk proves nothing: that is rejected by the JSON
    // parse whether or not the content type is ever checked.
    let ran = false;
    _clearRpcRegistry();
    registerRpcModule(MODULE, {
      deleteEverything: rpc(async () => {
        ran = true;
        return "done";
      }),
    });

    const response = await handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify({ id: idFor("deleteEverything"), args: [] }),
      }),
    );

    expect(response.status).toBe(400);
    expect(ran).toBe(false);
  });

  it("rejects the same call sent form-encoded", async () => {
    let ran = false;
    _clearRpcRegistry();
    registerRpcModule(MODULE, {
      deleteEverything: rpc(async () => {
        ran = true;
        return "done";
      }),
    });

    const response = await handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: JSON.stringify({ id: idFor("deleteEverything"), args: [] }),
      }),
    );

    expect(response.status).toBe(400);
    expect(ran).toBe(false);
  });

  it("rejects a call with no content type at all", async () => {
    let ran = false;
    _clearRpcRegistry();
    registerRpcModule(MODULE, {
      deleteEverything: rpc(async () => {
        ran = true;
        return "done";
      }),
    });

    const response = await handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        body: JSON.stringify({ id: idFor("deleteEverything"), args: [] }),
      }),
    );

    expect(response.status).toBe(400);
    expect(ran).toBe(false);
  });
});

describe("what it says when the function throws", () => {
  it("returns the message", async () => {
    const body = await json(await call({ id: idFor("explode"), args: encode([]) }));
    expect(body.ok).toBe(false);
    expect(body.error).toBe("the riff table is on fire");
  });

  it("returns nothing else at all", async () => {
    const response = await call({ id: idFor("explode"), args: encode([]) });
    const text = await response.text();
    // A stack trace describes the shape of the server: its paths, its
    // dependencies, and which line of which file is reachable from outside.
    expect(text).not.toContain("stack");
    expect(text).not.toContain(".server.ts");
    expect(text).not.toContain("packages/");
    expect(text).not.toContain("at ");
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(["error", "ok"]);
  });

  it("does not pass through a thrown value that is not an Error", async () => {
    // Whatever that value is, nobody wrote it as a user-facing message.
    const body = await json(await call({ id: idFor("explodeOddly"), args: encode([]) }));
    expect(body.error).not.toContain("a bare string");
  });

  it("refuses to encode a return value that cannot cross, without crashing", async () => {
    _clearRpcRegistry();
    registerRpcModule(MODULE, { giveAFunction: rpc(async () => () => 1) });
    const response = await call({ id: idFor("giveAFunction"), args: encode([]) });
    expect(response.status).toBe(500);
    expect((await json(response)).ok).toBe(false);
  });
});

describe("request context", () => {
  it("runs the function inside the context the caller supplies", async () => {
    // Same mechanism as an SSR render, so authentication works identically
    // rather than being reimplemented for RPC.
    _clearRpcRegistry();
    const { Fast } = await import("../../src/server/context");
    registerRpcModule(MODULE, {
      whoAmI: rpc(async () => Fast.server?.headers["x-user"] ?? "anonymous"),
    });

    const { serverStorage } = await import("../../src/server/context");
    const response = await handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-user": "ada" },
        body: JSON.stringify({ id: idFor("whoAmI"), args: encode([]) }),
      }),
      {
        withContext: (request, run) =>
          serverStorage.run(
            {
              cookies: {} as never,
              headers: Object.fromEntries(request.headers),
              styles: new Set(),
              session: null,
              user: null,
              locale: "en",
              request,
            },
            run,
          ),
      },
    );

    expect(decode((await json(response)).value)).toBe("ada");
  });

  it("works without a context, so a test or a script can call directly", async () => {
    const response = await call({ id: idFor("listRiffs"), args: encode([1]) });
    expect(response.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// PRD-48: middleware around an rpc call
// ---------------------------------------------------------------------------

describe("handleRpcRequest() - middleware", () => {
  const ROUTES = "/app/routes";
  const ADMIN_MODULE = "/app/routes/admin/actions.server.ts";
  const LIB_MODULE = "/app/lib/helpers.server.ts";

  function marking(prefix: string, marker: string): MiddlewareEntry {
    return {
      prefix,
      filePath: `routes${prefix}/_middleware.ts`,
      middleware: async (_ctx, next) => {
        const response = await next();
        response.headers.set("x-mw", marker);
        return response;
      },
    };
  }

  function callWith(body: unknown, entries: MiddlewareEntry[]): Promise<Response> {
    return handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { withContext: withRequestContext, middleware: { entries, routesDir: ROUTES } },
    );
  }

  beforeEach(() => {
    _clearRpcRegistry();
    registerRpcModule(ADMIN_MODULE, { wipe: rpc(async () => "wiped") });
    registerRpcModule("/app/routes/actions.server.ts", { ping: rpc(async () => "pong") });
    registerRpcModule(LIB_MODULE, { help: rpc(async () => "helped") });
  });

  it("runs the chain of the directory the function was defined in", async () => {
    const response = await callWith({ id: rpcId(ADMIN_MODULE, "wipe"), args: [] }, [
      marking("/admin", "admin"),
    ]);
    expect(response.headers.get("x-mw")).toBe("admin");
    expect(await response.json()).toEqual({ ok: true, value: "wiped" });
  });

  it("does not run a child directory's chain for a function defined above it", async () => {
    const response = await callWith(
      { id: rpcId("/app/routes/actions.server.ts", "ping"), args: [] },
      [marking("/admin", "admin")],
    );
    expect(response.headers.get("x-mw")).toBeNull();
  });

  it("gives a function outside routes/ the root chain only", async () => {
    const response = await callWith({ id: rpcId(LIB_MODULE, "help"), args: [] }, [
      marking("", "root"),
      marking("/admin", "admin"),
    ]);
    expect(response.headers.get("x-mw")).toBe("root");
  });

  it("refuses an unregistered id with the uniform 400, without entering any middleware", async () => {
    let entered = false;
    const spy: MiddlewareEntry = {
      prefix: "",
      filePath: "routes/_middleware.ts",
      middleware: (_ctx, next) => {
        entered = true;
        return next();
      },
    };
    const unknown = await callWith({ id: "not-a-real-id", args: [] }, [spy]);
    const malformed = await callWith("not an object", [spy]);
    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toBe(await malformed.text());
    expect(entered).toBe(false);
  });

  it("ignores a path supplied in the payload, since the caller does not choose", async () => {
    const response = await callWith(
      { id: rpcId(LIB_MODULE, "help"), args: [], path: "/admin", pathname: "/admin" },
      [marking("", "root"), marking("/admin", "admin")],
    );
    expect(response.headers.get("x-mw")).toBe("root");
  });

  it("returns a middleware refusal rather than the uniform 400, because a legitimate caller must be told", async () => {
    let ran = false;
    registerRpcModule(ADMIN_MODULE, {
      wipe: rpc(async () => {
        ran = true;
        return "wiped";
      }),
    });
    const deny: MiddlewareEntry = {
      prefix: "/admin",
      filePath: "routes/admin/_middleware.ts",
      middleware: () => new Response("nope", { status: 401 }),
    };
    const response = await callWith({ id: rpcId(ADMIN_MODULE, "wipe"), args: [] }, [deny]);
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("nope");
    expect(ran).toBe(false);
  });

  it("lets a middleware populate the session the rpc function reads", async () => {
    registerRpcModule(ADMIN_MODULE, {
      whoami: rpc(async () => (Fast.server?.session as { userId?: number } | null)?.userId),
    });
    const populate: MiddlewareEntry = {
      prefix: "",
      filePath: "routes/_middleware.ts",
      middleware: (ctx, next) => {
        ctx.session = { userId: 7 };
        return next();
      },
    };
    const response = await callWith({ id: rpcId(ADMIN_MODULE, "whoami"), args: [] }, [populate]);
    expect(await response.json()).toEqual({ ok: true, value: 7 });
  });

  it("still answers a throwing function with its message and no more", async () => {
    registerRpcModule(ADMIN_MODULE, {
      explode: rpc(async () => {
        throw new Error("the admin table is on fire");
      }),
    });
    const response = await callWith({ id: rpcId(ADMIN_MODULE, "explode"), args: [] }, [
      marking("", "root"),
    ]);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ ok: false, error: "the admin table is on fire" });
  });
});

// ---------------------------------------------------------------------------
// PRD-81 Task 1: a traced rpc call names its function and its middleware
// ---------------------------------------------------------------------------
describe("handleRpcRequest() - tracing", () => {
  afterEach(() => disableTracing());

  it("records the function body as an rpc span inside its middleware span", async () => {
    const buffer = createTraceBuffer();
    enableTracing(buffer);
    _clearRpcRegistry();
    registerRpcModule("/app/routes/todos.server.ts", { add: rpc(async () => "added") });
    const entries: MiddlewareEntry[] = [
      { prefix: "", filePath: "routes/_middleware.ts", middleware: async (_ctx, next) => next() },
    ];
    const res = await runTraced({ method: "POST", path: RPC_PATH }, () =>
      handleRpcRequest(
        new Request(`http://localhost${RPC_PATH}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: rpcId("/app/routes/todos.server.ts", "add"), args: [] }),
        }),
        { withContext: withRequestContext, middleware: { entries, routesDir: "/app/routes" } },
      ),
    );
    const trace = buffer.get(res.headers.get(TRACE_HEADER) ?? "");
    expect(trace?.kind).toBe("rpc");
    expect(trace?.attrs.fn).toBe("/app/routes/todos.server.ts#add");
    const mw = trace?.spans.find((s) => s.kind === "middleware");
    const fn = trace?.spans.find((s) => s.kind === "rpc");
    expect(mw?.name).toBe("routes/_middleware.ts");
    expect(fn?.name).toBe("add");
    expect(fn?.parentId).toBe(mw?.id ?? -1);
  });
});
