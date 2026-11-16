import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
    // /m is outside every shield's path: its static GET stays Bun's own; the function is guarded.
    const byMethod = wrapped.routes["/m"] as Record<string, unknown>;
    expect(byMethod.GET).toBeInstanceOf(Response);
    expect(await call(byMethod.POST, "http://h/m")).toEqual([200, "post"]);
    expect((await call(wrapped.fetch, "http://h//admin"))[0]).toBe(403);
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
    expect(lines.filter((line) => line.includes("FAST-T#1 (/admin) blocked")).length).toBe(1);
    // The pattern and a short path, never a long raw one.
    const long = `/long/${"x".repeat(500)}`;
    stage.update(
      feed([
        ADMIN,
        { action: "reject", match: { path: "/other" } },
        { action: "reject", match: { path: "/long/*" } },
      ]),
      VERSIONS,
    );
    fetch(new Request(`http://h${long}`), undefined as never);
    const third = lines.find((line) => line.includes("FAST-T#3 (/long/*) blocked"));
    expect(third).toContain(`"/long/${"x".repeat(58)}..."`);
    expect(third?.length ?? 0).toBeLessThan(250);
    expect(stage.status().find((entry) => entry.shield === "FAST-T#1")?.hits).toBe(5);
  });
});

describe("createShieldStage(): static routes answer as Bun's own", () => {
  const dir = mkdtempSync(join(tmpdir(), "fast-shield-static-"));
  const filePath = join(dir, "file.txt");
  writeFileSync(filePath, "0123456789abcdef");
  const routes = (): Record<string, unknown> => {
    const pixel = new Response("pixel", {
      headers: { ETag: '"abc"', "Cache-Control": "max-age=60" },
    });
    return {
      "/mem": new Response("hello world", { headers: { "content-type": "text/plain" } }),
      "/file": new Response(Bun.file(filePath)),
      "/dated": new Response("x", {
        headers: { "Last-Modified": "Mon, 01 Jan 2024 00:00:00 GMT" },
      }),
      "/pixel": { GET: pixel, HEAD: pixel },
    };
  };
  const HEADER_ONLY: ShieldRule = {
    action: "reject",
    match: { header: { name: "x-evil", present: true } },
  };

  async function answer(port: number, path: string, init: RequestInit = {}): Promise<unknown> {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, init);
    const headers = Object.fromEntries(res.headers);
    delete headers.date;
    return { status: res.status, headers, body: await res.text() };
  }

  it("a shield that could match them: the same status, headers and body as the plain server", async () => {
    const stage = createShieldStage(() => {});
    stage.update(feed([HEADER_ONLY]), VERSIONS);
    const fallback = { fetch: () => new Response("fallback", { status: 404 }) };
    const plain = Bun.serve({ port: 0, ...fallback, routes: routes() as never });
    const shieldedOptions = stage.wrap({ ...fallback, routes: routes() });
    const shielded = Bun.serve({
      port: 0,
      ...shieldedOptions,
      routes: shieldedOptions.routes as never,
    });
    try {
      const memEtag = (await fetch(`http://127.0.0.1:${plain.port}/mem`)).headers.get("etag") ?? "";
      const cases: [string, RequestInit][] = [
        ["/mem", {}],
        ["/mem", { method: "HEAD" }],
        ["/mem", { headers: { "If-None-Match": memEtag } }],
        ["/file", {}],
        ["/file", { method: "HEAD" }],
        ["/file", { headers: { Range: "bytes=2-5" } }],
        ["/file", { headers: { Range: "bytes=-3" } }],
        ["/file", { headers: { Range: "bytes=50-60" } }],
        [
          "/file",
          { headers: { "If-Modified-Since": new Date(Date.now() + 60_000).toUTCString() } },
        ],
        ["/dated", { headers: { "If-Modified-Since": "Tue, 02 Jan 2024 00:00:00 GMT" } }],
        ["/dated", { headers: { "If-Modified-Since": "Sun, 31 Dec 2023 00:00:00 GMT" } }],
        ["/pixel", { headers: { "If-None-Match": 'W/"abc"' } }],
        ["/pixel", { method: "HEAD" }],
      ];
      for (const [path, init] of cases) {
        const label = `${init.method ?? "GET"} ${path} ${JSON.stringify(init.headers ?? {})}`;
        expect(await answer(shielded.port ?? 0, path, init), label).toEqual(
          await answer(plain.port ?? 0, path, init),
        );
      }
      expect(
        (await fetch(`http://127.0.0.1:${shielded.port}/mem`, { headers: { "x-evil": "1" } }))
          .status,
      ).toBe(400);
    } finally {
      plain.stop(true);
      shielded.stop(true);
    }
  });

  it("a shield that cannot match a static route leaves it Bun's own static route", () => {
    const stage = createShieldStage(() => {});
    stage.update(feed([{ action: "reject", match: { path: "/admin/**" } }]), VERSIONS);
    const original = routes();
    const wrapped = stage.wrap({ fetch: () => new Response(""), routes: original }) as unknown as {
      routes: Record<string, unknown>;
    };
    expect(wrapped.routes["/mem"]).toBe(original["/mem"]);
    expect((wrapped.routes["/pixel"] as Record<string, unknown>).GET).toBe(
      (original["/pixel"] as Record<string, unknown>).GET,
    );
    const methodOnly = createShieldStage(() => {});
    methodOnly.update(feed([{ action: "reject", match: { method: ["POST"] } }]), VERSIONS);
    const byMethod = methodOnly.wrap({
      fetch: () => new Response(""),
      routes: original,
    }) as unknown as {
      routes: Record<string, Record<string, unknown>>;
    };
    expect(byMethod.routes["/pixel"]?.GET).toBe(
      (original["/pixel"] as Record<string, unknown>).GET,
    );
  });
});

describe("createShieldStage(): a counted body keeps the request's identity", () => {
  it("requestIP and the abort signal reach the app for the replayed request", async () => {
    const stage = createShieldStage(() => {});
    stage.update(feed([{ action: "reject", match: { bodyLargerThan: 1000 } }]), VERSIONS);
    let seenIp: unknown = null;
    let seenSignal: AbortSignal | null = null;
    const app = (req: Request, server: { requestIP(r: Request): unknown }): Response => {
      seenIp = server.requestIP(req);
      seenSignal = req.signal;
      return new Response("ok");
    };
    const fetchFn = (stage.wrap({ fetch: app }) as unknown as { fetch: typeof app }).fetch;
    const controller = new AbortController();
    const original = new Request("http://h/upload", {
      method: "POST",
      headers: { "transfer-encoding": "chunked" },
      body: new ReadableStream({
        start(c): void {
          c.enqueue(new TextEncoder().encode("small"));
          c.close();
        },
      }),
      signal: controller.signal,
    });
    const server = {
      requestIP: (r: Request): unknown => (r === original ? { address: "203.0.113.7" } : undefined),
    };
    await fetchFn(original, server);
    expect(seenIp).toEqual({ address: "203.0.113.7" });
    controller.abort();
    expect((seenSignal as AbortSignal | null)?.aborted).toBe(true);
  });
});
