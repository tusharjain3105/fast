import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { withRequestContext } from "../../src/rpc/context";
import { Fast, type FastServerContext, serverStorage } from "../../src/server/context";
import { renderToString } from "../../src/ssr/render";
import { trackRequestReads } from "../../src/ssr/request-reads";
import { _isPageScope, runWithServerUrl } from "../../src/ssr/server-url";

// A page request opens one AsyncLocalStorage scope (runWithServerUrl), and the
// render runs inside it rather than opening its own. What the page reads from
// Fast.server stays what it was with three scopes.

let runs = 0;
const originalRun = serverStorage.run.bind(serverStorage);

function countRuns(): void {
  runs = 0;
  serverStorage.run = ((store: FastServerContext, fn: () => unknown) => {
    runs++;
    return originalRun(store, fn);
  }) as typeof serverStorage.run;
}

function seen(): FastServerContext {
  const current = Fast.server;
  if (current === null) throw new Error("no server context");
  return current;
}

// ---------------------------------------------------------------------------
// Task 1: one scope per page render
// ---------------------------------------------------------------------------

describe("renderToString() - request scope", () => {
  beforeEach(countRuns);
  afterEach(() => {
    serverStorage.run = originalRun;
  });

  it("SSR mode - renders a page inside its request scope with one scope in all", async () => {
    const request = new Request("http://localhost/items?tab=2", {
      headers: { cookie: "theme=dark", "x-test": "yes" },
    });
    let during: FastServerContext | undefined;
    let outer: FastServerContext | undefined;
    const html = await runWithServerUrl(request, "/items", async () => {
      outer = seen();
      return renderToString(
        () => {
          during = seen();
          return h("p", null, "hi");
        },
        { state: {} },
      );
    });
    expect(html).toContain("<p>hi</p>");
    expect(runs).toBe(1);
    expect(during).toBe(outer);
    expect(during?.routeUrl).toEqual({ href: "/items?tab=2", pattern: "/items" });
    expect(during?.cookies.get("theme")).toBe("dark");
    expect(during?.headers["x-test"]).toBe("yes");
    expect(during?.request).toBe(request);
    expect(during?.session).toBeNull();
    expect(during?.user).toBeNull();
    expect(during?.locale).toBe("en");
  });

  it("SSR mode - reuses the scope when given the scope's own styles set", async () => {
    let during: FastServerContext | undefined;
    let outer: FastServerContext | undefined;
    await runWithServerUrl(new Request("http://localhost/"), "/", async () => {
      outer = seen();
      return renderToString(
        () => {
          during = seen();
          return h("p", null);
        },
        { styles: outer.styles },
      );
    });
    expect(runs).toBe(1);
    expect(during).toBe(outer);
  });

  it("SSR mode - opens a scope of its own for a different styles set, leaving the request's alone", async () => {
    const styles = new Set<string>();
    let during: FastServerContext | undefined;
    let outer: FastServerContext | undefined;
    let outerStylesBefore: Set<string> | undefined;
    await runWithServerUrl(new Request("http://localhost/"), "/", async () => {
      outer = seen();
      outerStylesBefore = outer.styles;
      return renderToString(
        () => {
          during = seen();
          return h("p", null);
        },
        { styles },
      );
    });
    expect(runs).toBe(2);
    expect(during).not.toBe(outer);
    expect(during?.styles).toBe(styles);
    expect(outer?.styles).toBe(outerStylesBefore);
    expect(during?.routeUrl).toEqual({ href: "/", pattern: "/" });
  });

  it("SSR mode - records a cache fill's request reads instead of reusing the page scope", async () => {
    let during: FastServerContext | undefined;
    let outer: FastServerContext | undefined;
    let reads: readonly string[] = [];
    const request = new Request("http://localhost/cached", { headers: { cookie: "who=ada" } });
    await runWithServerUrl(request, "/cached", async () => {
      const scope = seen();
      outer = scope;
      const tracked = trackRequestReads(request, serverStorage.getStore());
      if (tracked.context === undefined) throw new Error("no tracked context");
      await serverStorage.run(tracked.context, () =>
        renderToString(
          () => {
            during = seen();
            return h("p", null, seen().cookies.get("who") ?? "none");
          },
          { styles: scope.styles },
        ),
      );
      reads = tracked.reads();
    });
    expect(reads.length).toBeGreaterThan(0);
    expect(reads).toContain('cookie "who"');
    expect(during).not.toBe(outer);
    expect(_isPageScope(during as FastServerContext)).toBe(false);
  });

  it("SSR mode - gives a render without styles inside a page scope the scope's own set", async () => {
    let styles: Set<string> | undefined;
    let scopeStyles: Set<string> | undefined;
    await runWithServerUrl(new Request("http://localhost/"), "/", () => {
      scopeStyles = seen().styles;
      return renderToString(() => {
        styles = seen().styles;
        return h("p", null);
      });
    });
    expect(styles).toBeInstanceOf(Set);
    expect(styles).toBe(scopeStyles);
  });

  it("SSR mode - keeps what a middleware scope assigned", async () => {
    let session: unknown;
    let routeUrl: unknown;
    await withRequestContext(new Request("http://localhost/me"), async () => {
      seen().session = { id: 7 };
      return runWithServerUrl(new Request("http://localhost/me"), "/me", () =>
        renderToString(() => {
          session = seen().session;
          routeUrl = seen().routeUrl;
          return h("p", null);
        }),
      );
    });
    expect(session).toEqual({ id: 7 });
    expect(routeUrl).toEqual({ href: "/me", pattern: "/me" });
  });

  it("SSR mode - opens a scope of its own when the caller overrides the context", async () => {
    let during: FastServerContext | undefined;
    let outer: FastServerContext | undefined;
    await runWithServerUrl(new Request("http://localhost/"), "/", async () => {
      outer = seen();
      return renderToString(
        () => {
          during = seen();
          return h("p", null);
        },
        { cookies: { theme: "light" }, locale: "fr" },
      );
    });
    expect(runs).toBe(2);
    expect(during).not.toBe(outer);
    expect(during?.cookies.get("theme")).toBe("light");
    expect(during?.locale).toBe("fr");
    expect(during?.routeUrl).toEqual({ href: "/", pattern: "/" });
  });

  it("SSR mode - opens a scope of its own outside any request", async () => {
    let during: FastServerContext | null = null;
    await renderToString(() => {
      during = Fast.server;
      return h("p", null);
    });
    expect(runs).toBe(1);
    expect(during).not.toBeNull();
  });

  it("SSR mode - keeps concurrent page renders apart", async () => {
    async function render(path: string, delay: number): Promise<string> {
      return runWithServerUrl(new Request(`http://localhost${path}`), path, () =>
        renderToString(async () => {
          await Bun.sleep(delay);
          return h("p", null, seen().routeUrl?.href ?? "none");
        }),
      );
    }
    const [first, second] = await Promise.all([render("/a", 15), render("/b", 1)]);
    expect(first).toContain("<p>/a</p>");
    expect(second).toContain("<p>/b</p>");
  });
});
