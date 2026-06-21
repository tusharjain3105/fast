import { describe, expect, it } from "bun:test";

import type { FastServerContext } from "../../src/server/context";
import { Fast, serverStorage } from "../../src/server/context";
import { createCookieAPI } from "../../src/server/cookie";

// ---------------------------------------------------------------------------
// Task 3: Fast.server — AsyncLocalStorage-backed request-scoped context
// ---------------------------------------------------------------------------
describe("Fast.server — outside storage scope", () => {
  it("is null when no storage scope is active", () => {
    expect(Fast.server).toBeNull();
  });
});

describe("Fast.server — inside storage scope", () => {
  it("returns the context set via serverStorage.run()", () => {
    const ctx: FastServerContext = {
      cookies: createCookieAPI({ session: "s1" }),
      headers: { "x-custom": "1" },
      styles: new Set(),
      session: { userId: 99 },
      user: null,
      locale: "en",
      request: new Request("http://localhost/"),
    };

    let captured: FastServerContext | null = null;
    serverStorage.run(ctx, () => {
      captured = Fast.server;
    });

    expect(captured).not.toBeNull();
    expect((captured as unknown as FastServerContext).cookies.get("session")).toBe("s1");
    expect((captured as unknown as FastServerContext).session).toEqual({ userId: 99 });
  });

  it("is null again after storage scope exits", () => {
    const ctx: FastServerContext = {
      cookies: createCookieAPI(),
      headers: {},
      styles: new Set(),
      session: null,
      user: null,
      locale: "en",
      request: new Request("http://localhost/"),
    };

    serverStorage.run(ctx, () => {
      // inside scope — populated
    });

    // outside scope — null
    expect(Fast.server).toBeNull();
  });

  it("nested scopes are isolated from each other", async () => {
    const ctxA: FastServerContext = {
      cookies: createCookieAPI({ id: "A" }),
      headers: {},
      styles: new Set(),
      session: null,
      user: null,
      locale: "en",
      request: new Request("http://localhost/a"),
    };
    const ctxB: FastServerContext = {
      cookies: createCookieAPI({ id: "B" }),
      headers: {},
      styles: new Set(),
      session: null,
      user: null,
      locale: "en",
      request: new Request("http://localhost/b"),
    };

    const results: string[] = [];

    await Promise.all([
      new Promise<void>((resolve) =>
        serverStorage.run(ctxA, () => {
          results.push(Fast.server?.cookies.get("id") ?? "none");
          resolve();
        }),
      ),
      new Promise<void>((resolve) =>
        serverStorage.run(ctxB, () => {
          results.push(Fast.server?.cookies.get("id") ?? "none");
          resolve();
        }),
      ),
    ]);

    expect(results).toContain("A");
    expect(results).toContain("B");
  });
});

describe("Fast.server — client-side guard", () => {
  it("returns null when accessed outside AsyncLocalStorage (no window check needed in Node/Bun)", () => {
    // In Bun test env there is no window, so Fast.server simply reads getStore() ?? null.
    // The real client-side guard (typeof window) activates only in browser bundles.
    expect(Fast.server).toBeNull();
  });
});
