import { describe, expect, it } from "bun:test";

import { loaderReply, runLoader } from "../src/route-loader";

const args = {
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

describe("loaderReply() - the X-Fast-Loader answer", () => {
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
