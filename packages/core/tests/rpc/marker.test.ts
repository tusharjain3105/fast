// PRD-47 criterion 2 — what makes a function callable, and what names it.
//
// Two layers decide the boundary. The .server.ts convention decides what ships
// to the browser; this decides what is callable once it has not shipped. An
// export that is not wrapped has no identity, so there is no id a request could
// name, which is what makes forgetting the wrapper fail closed.

import { describe, expect, it } from "bun:test";

import { isRpc, rpc, rpcExportNames, rpcId } from "../../src/rpc/marker";

describe("rpc()", () => {
  it("returns a callable that invokes the function directly on the server", async () => {
    // Server-side and SSR callers must not pay for an HTTP round trip to reach
    // code sitting in the same process.
    const listRiffs = rpc(async (limit: number) => ({ limit, rows: ["a", "b"] }));
    expect(await listRiffs(2)).toEqual({ limit: 2, rows: ["a", "b"] });
  });

  it("passes every argument through unchanged", async () => {
    const echo = rpc(async (...args: unknown[]) => args);
    expect(await echo(1, "two", { three: true })).toEqual([1, "two", { three: true }]);
  });

  it("marks the result, so the registry can recognise one", () => {
    expect(isRpc(rpc(async () => 1))).toBe(true);
  });

  it("does not mark an ordinary function", () => {
    expect(isRpc(async () => 1)).toBe(false);
    expect(isRpc(undefined)).toBe(false);
    expect(isRpc({})).toBe(false);
  });

  it("lets an error from the function propagate to a server-side caller", async () => {
    const boom = rpc(async () => {
      throw new Error("no");
    });
    expect(boom()).rejects.toThrow("no");
  });
});

describe("rpcId()", () => {
  it("is stable for the same module and export", () => {
    expect(rpcId("routes/riffs.server.ts", "listRiffs")).toBe(
      rpcId("routes/riffs.server.ts", "listRiffs"),
    );
  });

  it("differs for another export in the same module", () => {
    expect(rpcId("routes/riffs.server.ts", "listRiffs")).not.toBe(
      rpcId("routes/riffs.server.ts", "createRiff"),
    );
  });

  it("differs for the same export name in another module", () => {
    expect(rpcId("routes/riffs.server.ts", "list")).not.toBe(
      rpcId("routes/users.server.ts", "list"),
    );
  });

  it("does not carry the module path in readable form", () => {
    // The payload travels to the browser. A readable path is a map of the
    // filesystem, and the caller gains nothing from being able to read it.
    const id = rpcId("apps/shop/routes/admin/secrets.server.ts", "rotateKeys");
    expect(id).not.toContain("secrets");
    expect(id).not.toContain("admin");
    expect(id).not.toContain("rotateKeys");
    expect(id).not.toContain("/");
  });

  it("is short enough to read in a log line", () => {
    expect(rpcId("a.server.ts", "b").length).toBeLessThanOrEqual(32);
  });
});

describe("rpcExportNames()", () => {
  it("finds an export assigned from rpc()", () => {
    const source = `
      import { rpc } from "@fast/core/server";
      export const listRiffs = rpc(async () => db.select());
    `;
    expect(rpcExportNames(source)).toEqual(["listRiffs"]);
  });

  it("ignores an ordinary export in the same file", () => {
    // This is the whole security story: a helper beside a server function must
    // not become an endpoint because it shares a file.
    const source = `
      import { rpc } from "@fast/core/server";
      export const listRiffs = rpc(async () => db.select());
      export function hashPassword(pw) { return argon2(pw); }
      export const SALT_ROUNDS = 12;
    `;
    expect(rpcExportNames(source)).toEqual(["listRiffs"]);
  });

  it("finds several", () => {
    const source = `
      import { rpc } from "@fast/core/server";
      export const a = rpc(async () => 1);
      export const b = rpc(async () => 2);
    `;
    expect(rpcExportNames(source)).toEqual(["a", "b"]);
  });

  it("finds one declared then exported separately", () => {
    const source = `
      import { rpc } from "@fast/core/server";
      const listRiffs = rpc(async () => 1);
      export { listRiffs };
    `;
    expect(rpcExportNames(source)).toEqual(["listRiffs"]);
  });

  it("does not find a non-exported rpc", () => {
    // Reachable only from inside the module, so it is not an endpoint.
    const source = `
      import { rpc } from "@fast/core/server";
      const internal = rpc(async () => 1);
    `;
    expect(rpcExportNames(source)).toEqual([]);
  });

  it("ignores a local function that merely shares the name", () => {
    // Someone else's rpc() must not open a hole in this one.
    const source = `
      function rpc(x) { return x; }
      export const notAnEndpoint = rpc(async () => 1);
    `;
    expect(rpcExportNames(source)).toEqual([]);
  });

  it("ignores an rpc imported from somewhere that is not the framework", () => {
    const source = `
      import { rpc } from "some-other-library";
      export const notAnEndpoint = rpc(async () => 1);
    `;
    expect(rpcExportNames(source)).toEqual([]);
  });

  it("finds it when imported under an alias from the framework", () => {
    const source = `
      import { rpc as serverCall } from "@fast/core/server";
      export const listRiffs = serverCall(async () => 1);
    `;
    expect(rpcExportNames(source)).toEqual(["listRiffs"]);
  });

  it("ignores rpc inside a comment", () => {
    const source = `
      import { rpc } from "@fast/core/server";
      // export const ghost = rpc(async () => 1);
      /* export const alsoGhost = rpc(async () => 1); */
      export const real = rpc(async () => 1);
    `;
    expect(rpcExportNames(source)).toEqual(["real"]);
  });

  it("finds it through a namespace import", () => {
    // Valid code that would otherwise fail closed, which is safe but baffling:
    // the export would keep its throwing stand-in with no explanation.
    const source = `
      import * as server from "@fast/core/server";
      export const listRiffs = server.rpc(async () => 1);
    `;
    expect(rpcExportNames(source)).toEqual(["listRiffs"]);
  });

  it("ignores a namespace import from somewhere else", () => {
    const source = `
      import * as other from "some-other-library";
      export const notAnEndpoint = other.rpc(async () => 1);
    `;
    expect(rpcExportNames(source)).toEqual([]);
  });

  it("returns nothing for a file that does not import the framework's rpc", () => {
    expect(rpcExportNames(`export const a = 1;`)).toEqual([]);
  });
});

// --- On the server, a call is just a call ---
//
// The client build is the only place an rpc() call becomes a request. SSR, a
// route handler, and one server function calling another all reach the real
// body in the same process, so a page that renders through a server function
// does not make an HTTP call to itself.

describe("calling on the server", () => {
  it("makes no HTTP request", async () => {
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async (...args: unknown[]) => {
      calls++;
      return realFetch(...(args as Parameters<typeof fetch>));
    }) as typeof fetch;

    try {
      const listRiffs = rpc(async (limit: number) => ({ limit }));
      expect(await listRiffs(3)).toEqual({ limit: 3 });
      expect(calls).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("lets one server function call another directly", async () => {
    const inner = rpc(async (n: number) => n * 2);
    const outer = rpc(async (n: number) => (await inner(n)) + 1);
    expect(await outer(5)).toBe(11);
  });
});
