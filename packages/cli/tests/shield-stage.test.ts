import { describe, expect, it } from "bun:test";

import type { AdvisoryFeed, ShieldRule } from "../../core/src/advisories/feed";
import { createShieldStage } from "../src/shield-stage";

function feed(rules: ShieldRule[]): AdvisoryFeed {
  const now = Date.now();
  return {
    schema: 1,
    sequence: 2,
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 86_400_000).toISOString(),
    revokedKeys: [],
    advisories: [
      {
        id: "FAST-T",
        severity: "critical",
        package: "@fast/core",
        affected: "<1.0.1",
        fixed: "1.0.1",
        shields: rules,
      },
    ],
  };
}

const VERSIONS = {
  installed: { "@fast/core": "1.0.0" },
  severities: new Set(["critical"] as const),
};
const ADMIN: ShieldRule = { action: "reject", status: 403, match: { path: "/admin" } };

// ---------------------------------------------------------------------------
// Task 4: the boundary stage
// ---------------------------------------------------------------------------

describe("createShieldStage(): no shields, no cost", () => {
  it("returns the server's options themselves while no shield is active", () => {
    const stage = createShieldStage(() => {});
    const options = { fetch: () => new Response("app"), routes: { "/x": new Response("x") } };
    expect(stage.wrap(options)).toBe(options);
    expect(stage.update(feed([]), VERSIONS)).toBe(false);
    expect(stage.wrap(options)).toBe(options);
  });

  it("returns to the plain options once the shields retire", () => {
    const stage = createShieldStage(() => {});
    const options = { fetch: () => new Response("app") };
    expect(stage.update(feed([ADMIN]), VERSIONS)).toBe(true);
    expect(stage.wrap(options)).not.toBe(options);
    expect(stage.update(feed([ADMIN]), { ...VERSIONS, installed: { "@fast/core": "1.0.1" } })).toBe(
      true,
    );
    expect(stage.wrap(options)).toBe(options);
  });
});

describe("createShieldStage(): every route and the fetch are shielded", () => {
  it("functions, static Responses and per-method routes", async () => {
    const stage = createShieldStage(() => {});
    stage.update(feed([ADMIN]), VERSIONS);
    const wrapped = stage.wrap({
      fetch: () => new Response("fallback"),
      routes: {
        "/admin": new Response("static"),
        "/fn": () => new Response("fn"),
        "/m": { GET: new Response("get"), POST: () => new Response("post") },
      },
    }) as unknown as {
      fetch: (req: Request, server: never) => Response;
      routes: Record<string, unknown>;
    };
    const call = async (route: unknown, url: string): Promise<[number, string]> => {
      const res = (await (route as (req: Request, server: never) => Response)(
        new Request(url),
        undefined as never,
      )) as Response;
      return [res.status, await res.text()];
    };
    expect((await call(wrapped.routes["/admin"], "http://h/admin"))[0]).toBe(403);
    // A static Response route keeps answering, once per request.
    expect(await call(wrapped.routes["/admin"], "http://h/admin?ok")).toEqual([
      403,
      expect.any(String),
    ]);
    expect(await call(wrapped.routes["/fn"], "http://h/fn")).toEqual([200, "fn"]);
    const byMethod = wrapped.routes["/m"] as Record<string, unknown>;
    expect(await call(byMethod.GET, "http://h/m")).toEqual([200, "get"]);
    expect(await call(byMethod.GET, "http://h/m")).toEqual([200, "get"]);
    expect((await call(wrapped.fetch, "http://h//admin"))[0]).toBe(403);
  });

  it("a static Response route keeps Bun's 304 and HEAD answers", async () => {
    const stage = createShieldStage(() => {});
    stage.update(feed([ADMIN]), VERSIONS);
    const file = new Response("pixel", {
      headers: {
        ETag: '"abc"',
        "Cache-Control": "public, max-age=60",
        "Content-Type": "image/png",
      },
    });
    const wrapped = stage.wrap({ routes: { "/p.png": { GET: file, HEAD: file } } }) as unknown as {
      routes: Record<string, Record<string, (req: Request, server: never) => Response>>;
    };
    const get = wrapped.routes["/p.png"]?.GET;
    const head = wrapped.routes["/p.png"]?.HEAD;
    if (get === undefined || head === undefined) throw new Error("routes lost");
    const fresh = get(new Request("http://h/p.png"), undefined as never);
    expect(await fresh.text()).toBe("pixel");
    const again = get(
      new Request("http://h/p.png", { headers: { "If-None-Match": 'W/"abc"' } }),
      undefined as never,
    );
    expect(again.status).toBe(304);
    expect(again.headers.get("etag")).toBe('"abc"');
    expect(again.headers.get("cache-control")).toBe("public, max-age=60");
    const headOnly = head(new Request("http://h/p.png", { method: "HEAD" }), undefined as never);
    expect(headOnly.status).toBe(200);
    expect(await headOnly.text()).toBe("");
    expect(await get(new Request("http://h/p.png"), undefined as never).text()).toBe("pixel");
  });

  it("one line when a shield loads, one on its first hit, then a count", async () => {
    const lines: string[] = [];
    const stage = createShieldStage((line) => lines.push(line));
    stage.update(feed([ADMIN]), VERSIONS);
    stage.update(feed([ADMIN, { action: "reject", match: { path: "/other" } }]), VERSIONS);
    const fetch = (
      stage.wrap({ fetch: () => new Response("ok") }) as {
        fetch: (r: Request, s: never) => Response;
      }
    ).fetch;
    for (let i = 0; i < 5; i++) fetch(new Request("http://h/admin"), undefined as never);
    expect(lines.filter((line) => line.includes("FAST-T#1 active")).length).toBe(1);
    expect(lines.filter((line) => line.includes("FAST-T#1 blocked")).length).toBe(1);
    expect(stage.status().find((entry) => entry.shield === "FAST-T#1")?.hits).toBe(5);
  });
});
