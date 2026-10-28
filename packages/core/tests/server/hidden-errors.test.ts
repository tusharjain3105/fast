// PRD-78 FR2: with errors hidden, an unexpected throw answers a generic body naming a
// request id, and the server log gets that id with the stack and the cause.

import { beforeEach, describe, expect, it } from "bun:test";

import { invokeRouteHandler } from "../../src/adapters/handler";
import { runChain } from "../../src/middleware/run";
import type { MiddlewareContext, MiddlewareEntry } from "../../src/middleware/types";
import { handleRpcRequest, RPC_PATH } from "../../src/rpc/endpoint";
import { rpc, rpcId } from "../../src/rpc/marker";
import { _clearRpcRegistry, registerRpcModule } from "../../src/rpc/registry";
import { errorDetail, GENERIC_ERROR_MESSAGE } from "../../src/server/hidden-error";
import { error } from "../../src/server/http-error";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function secretFailure(): Error {
  return new Error("password=hunter2", { cause: new Error("ECONNREFUSED 10.0.0.5:5432") });
}

interface Logged {
  error: unknown;
  requestId: string | undefined;
}

// ---------------------------------------------------------------------------
// errorDetail: what the server log gets
// ---------------------------------------------------------------------------

describe("errorDetail(): the log entry", () => {
  it("has the stack and every cause beneath it", () => {
    const detail = errorDetail(secretFailure());
    expect(detail).toContain("Error: password=hunter2");
    expect(detail).toContain("at ");
    expect(detail).toContain("Caused by: Error: ECONNREFUSED 10.0.0.5:5432");
  });

  it("a thrown non-Error is written as it is", () => {
    expect(errorDetail("plain")).toBe("plain");
    expect(errorDetail({ code: 1 })).toBe('{"code":1}');
  });
});

// ---------------------------------------------------------------------------
// invokeRouteHandler
// ---------------------------------------------------------------------------

describe("invokeRouteHandler(): hideErrors", () => {
  it("hidden: a generic body with a request id; onError gets the error and the same id", async () => {
    const logged: Logged[] = [];
    const response = await invokeRouteHandler(
      () => {
        throw secretFailure();
      },
      { request: new Request("http://localhost/x") } as never,
      { hideErrors: true, onError: (e, requestId) => logged.push({ error: e, requestId }) },
    );
    expect(response.status).toBe(500);
    const body = (await response.json()) as { error: string; requestId: string };
    expect(body.error).toBe(GENERIC_ERROR_MESSAGE);
    expect(body.requestId).toMatch(UUID);
    expect(JSON.stringify(body)).not.toContain("hunter2");
    expect(logged).toHaveLength(1);
    expect(logged[0]?.requestId).toBe(body.requestId);
  });

  it("hidden: error(status, message) still sends its message", async () => {
    const response = await invokeRouteHandler(
      () => {
        throw error(404, "No such user");
      },
      { request: new Request("http://localhost/x") } as never,
      { hideErrors: true },
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "No such user" });
  });

  it("not hidden: the message, as before", async () => {
    const response = await invokeRouteHandler(
      () => {
        throw secretFailure();
      },
      { request: new Request("http://localhost/x") } as never,
      { hideErrors: false },
    );
    expect(await response.json()).toEqual({ error: "password=hunter2" });
  });
});

// ---------------------------------------------------------------------------
// The RPC endpoint
// ---------------------------------------------------------------------------

const MODULE = "routes/boom.server.ts";

describe("handleRpcRequest(): hideErrors", () => {
  beforeEach(() => {
    _clearRpcRegistry();
    registerRpcModule(MODULE, {
      explode: rpc(async () => {
        throw secretFailure();
      }),
      refuse: rpc(async () => {
        throw error(403, "Not your riff");
      }),
    });
  });

  function call(name: string, hideErrors: boolean, logged: Logged[] = []): Promise<Response> {
    return handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: rpcId(MODULE, name), args: [] }),
      }),
      { hideErrors, onError: (_d, e, requestId) => logged.push({ error: e, requestId }) },
    );
  }

  it("hidden: a generic body with a request id the log also has", async () => {
    const logged: Logged[] = [];
    const response = await call("explode", true, logged);
    expect(response.status).toBe(500);
    const body = (await response.json()) as { ok: boolean; error: string; requestId: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe(GENERIC_ERROR_MESSAGE);
    expect(body.requestId).toMatch(UUID);
    expect(logged[0]?.requestId).toBe(body.requestId);
  });

  it("hidden: error(status, message) still sends its message", async () => {
    const body = (await (await call("refuse", true)).json()) as { error: string };
    expect(body.error).toBe("Not your riff");
  });

  it("not hidden: the message, as before", async () => {
    const response = await call("explode", false);
    expect(await response.json()).toEqual({ ok: false, error: "password=hunter2" });
  });
});

// ---------------------------------------------------------------------------
// A throwing middleware
// ---------------------------------------------------------------------------

describe("runChain(): hideErrors", () => {
  function chainOf(thrown: unknown): MiddlewareEntry[] {
    return [
      {
        filePath: "routes/_middleware.ts",
        prefix: "",
        middleware: async () => {
          throw thrown;
        },
      },
    ];
  }

  const ctx = {} as MiddlewareContext;
  const handler = async (): Promise<Response> => new Response("ok");

  it("hidden: a generic body with a request id the log also has", async () => {
    const logged: Logged[] = [];
    const response = await runChain(chainOf(secretFailure()), ctx, handler, {
      hideErrors: true,
      onError: (_d, e, requestId) => logged.push({ error: e, requestId }),
    });
    expect(response.status).toBe(500);
    const body = (await response.json()) as { error: string; requestId: string };
    expect(body.error).toBe(GENERIC_ERROR_MESSAGE);
    expect(body.requestId).toMatch(UUID);
    expect(logged[0]?.requestId).toBe(body.requestId);
  });

  it("hidden: error(status, message) still sends its message", async () => {
    const response = await runChain(chainOf(error(401, "Sign in first")), ctx, handler, {
      hideErrors: true,
    });
    expect(((await response.json()) as { error: string }).error).toBe("Sign in first");
  });

  it("not hidden: the message, as before", async () => {
    const response = await runChain(chainOf(secretFailure()), ctx, handler, {
      hideErrors: false,
    });
    expect(await response.json()).toEqual({ ok: false, error: "password=hunter2" });
  });
});
