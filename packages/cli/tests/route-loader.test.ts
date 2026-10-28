import { describe, expect, it } from "bun:test";

import { error } from "../../core/src/server/http-error";
import { loaderReply, navPartialReply, runLoader } from "../src/route-loader";

const args = {
  url: new URL("http://localhost/items/7?tab=x"),
  params: { id: "7" },
  query: { tab: "x" },
  request: new Request("http://localhost/items/7?tab=x"),
  locals: {},
};

describe("runLoader() - per request", () => {
  it("reports none when the module has no loader", async () => {
    expect(await runLoader({}, args, "/items/:id")).toEqual({ kind: "none", data: undefined });
  });

  it("calls the loader with params, query, request and locals", async () => {
    const seen: unknown[] = [];
    const module = {
      loader: async (input: typeof args) => {
        seen.push(input);
        return { id: input.params.id, when: new Date(Date.UTC(2026, 0, 2)) };
      },
    };
    expect(await runLoader(module, args, "/items/:id")).toEqual({
      kind: "data",
      data: { id: "7", when: "2026-01-02T00:00:00.000Z" },
    });
    expect(seen).toEqual([args]);
  });

  it("passes a returned Response through", async () => {
    const result = await runLoader(
      { loader: () => Response.redirect("http://localhost/login", 302) },
      args,
      "/x",
    );
    expect(result.kind).toBe("response");
  });

  it("throws naming the route for data that is not JSON", async () => {
    await expect(runLoader({ loader: () => ({ id: 1n }) }, args, "/items/:id")).rejects.toThrow(
      /\/items\/:id/,
    );
  });
});

describe("runLoader() - error(status)", () => {
  it("reports a thrown error(404) for the caller to answer", async () => {
    const result = await runLoader(
      {
        loader: () => {
          throw error(404, "No such item");
        },
      },
      args,
      "/items/:id",
    );
    expect(result.kind).toBe("error");
    expect(result.kind === "error" ? result.error.status : 0).toBe(404);
  });

  it("lets any other throw propagate", async () => {
    const loader = (): never => {
      throw new Error("db down");
    };
    await expect(runLoader({ loader }, args, "/items/:id")).rejects.toThrow("db down");
  });

  it("receives url with pathname and searchParams", async () => {
    let seen: URL | undefined;
    await runLoader({ loader: (input: typeof args) => void (seen = input.url) }, args, "/x");
    expect(seen?.pathname).toBe("/items/7");
    expect(seen?.searchParams.get("tab")).toBe("x");
  });
});

describe("loaderReply() - the X-Fast-Loader answer", () => {
  it("answers error(status) with that status and { error }", async () => {
    const reply = loaderReply({ kind: "error", error: error(403, "Not yours") });
    expect(reply.status).toBe(403);
    expect(await reply.json()).toEqual({ error: "Not yours" });
  });

  it("answers data as JSON", async () => {
    expect(await loaderReply({ kind: "data", data: { a: 1 } }).json()).toEqual({ data: { a: 1 } });
    expect(await loaderReply({ kind: "none", data: undefined }).json()).toEqual({ data: null });
  });

  it("turns a redirect into { redirect } for the client to follow", async () => {
    const reply = loaderReply({
      kind: "response",
      response: Response.redirect("http://localhost/login", 302),
    });
    expect(await reply.json()).toEqual({ redirect: "http://localhost/login" });
  });

  it("passes any other Response through", () => {
    const notFound = new Response("gone", { status: 404 });
    expect(loaderReply({ kind: "response", response: notFound })).toBe(notFound);
  });
});

describe("loaderReply() and navPartialReply() - cache headers", () => {
  function expectUncached(reply: Response): void {
    expect(reply.headers.get("cache-control")).toBe("no-store");
    expect(reply.headers.get("vary")).toBe("X-Fast-Nav, X-Fast-Loader");
  }

  it("marks data, error and redirect replies no-store and varied on the nav headers", () => {
    expectUncached(loaderReply({ kind: "data", data: { a: 1 } }));
    expectUncached(loaderReply({ kind: "error", error: error(404, "Gone") }));
    expectUncached(
      loaderReply({ kind: "response", response: Response.redirect("http://localhost/x", 302) }),
    );
  });

  it("marks the server-nav partial no-store and varied on the nav headers", async () => {
    const reply = navPartialReply({ html: "<p>hi</p>", head: {}, state: {} });
    expectUncached(reply);
    expect(await reply.json()).toEqual({ html: "<p>hi</p>", head: {}, state: {} });
  });
});
