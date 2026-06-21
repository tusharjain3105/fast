import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "../../src/reactivity/env";
import { redirect } from "../../src/router/guards";
import { _routes, registerRoutes } from "../../src/router/routes";
import { _reinitUrlStore, navigate, url } from "../../src/router/url";

describe("Router Guards", () => {
  beforeEach(() => {
    _setSSR(false);
    _reinitUrlStore();
    _routes.length = 0;
    if (typeof window !== "undefined") {
      window.location.href = "http://localhost/";
    }
  });

  it("redirect(url) returns a RedirectResult object that can cancel navigation", () => {
    const result = redirect("/login");

    expect(result._isRedirect).toBe(true);
    expect(result.url).toBe("/login");
  });

  it("aborts navigation and redirects if guard returns a RedirectResult", async () => {
    registerRoutes([
      {
        path: "/protected",
        page: () => null as unknown as Node,
        guard: async () => redirect("/login"),
      },
      { path: "/login", page: () => null as unknown as Node },
    ]);

    navigate("http://localhost/protected");

    // Flush all microtasks including the nested navigate() call triggered by the guard
    await new Promise((r) => setTimeout(r, 0));

    expect(url.pathname).toBe("/login");
    expect(url.href).toMatch(/\/login$/);
    expect(url.pending).toBe(false);
    expect(url.from).toBeNull();
    expect(url.to).toBeNull();
  });
});
