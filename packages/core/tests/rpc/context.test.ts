// PRD-47 — an rpc call runs inside the same request context an SSR render gets.
//
// This is the difference between authentication working and being reimplemented
// for RPC. If Fast.server means something different inside a server function
// than it does inside a page, every auth check has two versions and the second
// is the one nobody audits.

import { describe, expect, it } from "bun:test";

import { withRequestContext } from "../../src/rpc/context";
import { Fast } from "../../src/server/context";

const request = (headers: Record<string, string> = {}) =>
  new Request("http://localhost/__fast/rpc", { method: "POST", headers });

describe("withRequestContext", () => {
  it("makes Fast.server available inside the call", async () => {
    const seen = await withRequestContext(request(), async () => Fast.server !== null);
    expect(seen).toBe(true);
  });

  it("exposes the request's headers", async () => {
    const value = await withRequestContext(
      request({ "x-user": "ada" }),
      async () => Fast.server?.headers["x-user"],
    );
    expect(value).toBe("ada");
  });

  it("exposes the request itself", async () => {
    const req = request();
    const same = await withRequestContext(req, async () => Fast.server?.request === req);
    expect(same).toBe(true);
  });

  it("parses cookies, which is what a session check reads", async () => {
    const value = await withRequestContext(
      request({ cookie: "session=abc123; theme=dark" }),
      async () => Fast.server?.cookies.get("session"),
    );
    expect(value).toBe("abc123");
  });

  it("returns the call's value", async () => {
    expect(await withRequestContext(request(), async () => 42)).toBe(42);
  });

  it("lets an error through rather than swallowing it", async () => {
    expect(
      withRequestContext(request(), async () => {
        throw new Error("no");
      }),
    ).rejects.toThrow("no");
  });

  it("isolates concurrent calls from each other", async () => {
    // One AsyncLocalStorage for the process, so this is the property that keeps
    // two users' requests from reading each other's session.
    const [a, b] = await Promise.all([
      withRequestContext(request({ "x-user": "ada" }), async () => {
        await new Promise((r) => setTimeout(r, 5));
        return Fast.server?.headers["x-user"];
      }),
      withRequestContext(
        request({ "x-user": "grace" }),
        async () => Fast.server?.headers["x-user"],
      ),
    ]);
    expect(a).toBe("ada");
    expect(b).toBe("grace");
  });

  it("leaves no context behind after the call", async () => {
    await withRequestContext(request(), async () => Fast.server);
    expect(Fast.server).toBeNull();
  });
});
