import { describe, expect, it } from "bun:test";

import { decode, encode } from "../../core/src/rpc/codec";
import { captureDetails, createDetailsStore, readCapped } from "../src/studio/details";

function stream(chunks: string[], { endless = false } = {}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      if (!endless) controller.close();
    },
  });
}

// ---------------------------------------------------------------------------
// PRD-65 Task 1: bodies are read capped in size and in time
// ---------------------------------------------------------------------------
describe("readCapped() — a body, within limits", () => {
  it("reads a text body whole when it fits", async () => {
    const body = await readCapped(stream(['{"a":', "1}"]), { contentType: "application/json" });
    expect(body).toEqual({
      text: '{"a":1}',
      bytes: 7,
      truncated: false,
      contentType: "application/json",
      binary: false,
    });
  });

  it("stops at the cap and says it was cut", async () => {
    const body = await readCapped(stream(["x".repeat(10), "y".repeat(10)]), {
      contentType: "text/plain",
      cap: 15,
    });
    expect(body.text).toBe("xxxxxxxxxxyyyyy");
    expect(body.truncated).toBe(true);
  });

  it("gives up on a stream that never ends, keeping what arrived", async () => {
    const start = performance.now();
    const body = await readCapped(stream(["data: 1\n\n"], { endless: true }), {
      contentType: "text/event-stream",
      timeoutMs: 50,
    });
    expect(performance.now() - start).toBeLessThan(500);
    expect(body).toMatchObject({ text: "data: 1\n\n", truncated: true });
  });

  it("keeps only the size and type of a binary body", async () => {
    const body = await readCapped(stream(["\u0000\u0001png"]), { contentType: "image/png" });
    expect(body).toMatchObject({ text: null, bytes: 5, binary: true, contentType: "image/png" });
  });

  it("treats no body as empty", async () => {
    expect(await readCapped(null, { contentType: null })).toMatchObject({ text: "", bytes: 0 });
  });
});

// ---------------------------------------------------------------------------
// PRD-65 Task 1: what a request's details hold
// ---------------------------------------------------------------------------
describe("captureDetails() — request and response, in full", () => {
  it("keeps every header with its value, the cookies, and both bodies", async () => {
    const req = new Request("http://localhost:3000/api/todos?x=1", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: "user=ada; theme=dark" },
      body: '{"title":"Buy milk"}',
    });
    const res = Response.json({ id: 4 }, { status: 201, headers: { "x-custom": "yes" } });
    const details = await captureDetails(req, res, { decode });
    expect(details.request).toMatchObject({
      method: "POST",
      url: "http://localhost:3000/api/todos?x=1",
      cookies: [
        ["user", "ada"],
        ["theme", "dark"],
      ],
    });
    expect(details.request.headers).toContainEqual(["cookie", "user=ada; theme=dark"]);
    expect(details.request.body?.text).toBe('{"title":"Buy milk"}');
    expect(details.response.status).toBe(201);
    expect(details.response.headers).toContainEqual(["x-custom", "yes"]);
    expect(details.response.body?.text).toBe('{"id":4}');
  });

  it("has no request body for a GET", async () => {
    const details = await captureDetails(
      new Request("http://localhost/"),
      new Response("<p>hi</p>"),
      {
        decode,
      },
    );
    expect(details.request.body).toBeNull();
    expect(details.response.body?.text).toBe("<p>hi</p>");
  });

  it("decodes an rpc call's arguments and returned value", async () => {
    const at = new Date("2026-10-10T00:00:00Z");
    const req = new Request("http://localhost/__fast/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "abc", args: [encode("Buy milk"), encode(at)] }),
    });
    const res = Response.json({ ok: true, value: encode({ id: 4, at }) });
    const details = await captureDetails(req, res, { decode });
    expect(details.rpc).toEqual({
      args: ["Buy milk", "2026-10-10T00:00:00.000Z"],
      value: { id: 4, at: "2026-10-10T00:00:00.000Z" },
    });
  });

  it("keeps an rpc error as the error", async () => {
    const req = new Request("http://localhost/__fast/rpc", {
      method: "POST",
      body: JSON.stringify({ id: "abc", args: [] }),
    });
    const res = Response.json({ ok: false, error: "nope" }, { status: 500 });
    expect((await captureDetails(req, res, { decode })).rpc).toEqual({ args: [], error: "nope" });
  });
});

// ---------------------------------------------------------------------------
// PRD-65 Task 2: the store
// ---------------------------------------------------------------------------
describe("createDetailsStore() — bounded, in memory", () => {
  it("drops the oldest past its capacity", () => {
    const store = createDetailsStore(2);
    const d = { request: {}, response: {} } as never;
    store.set("a", d);
    store.set("b", d);
    store.set("c", d);
    expect(store.get("a")).toBeUndefined();
    expect(store.get("b")).toBe(d);
    expect(store.get("c")).toBe(d);
  });
});
