import { describe, expect, it } from "bun:test";

import { readBodyOnce } from "../src/request-body";

// PRD-153: ctx.body's one read, after which the request reads its body again as a clone
// read beside it would have left it.

function post(body: BodyInit, type = "application/json"): Request {
  return new Request("http://localhost/echo?x=1", {
    method: "POST",
    headers: { "content-type": type, "x-extra": "kept" },
    body,
  });
}

// ---------------------------------------------------------------------------
// Task 2: read once, read again
// ---------------------------------------------------------------------------

describe("readBodyOnce(): the body read once, still readable by the handler", () => {
  it("returns the text and leaves the request unread", async () => {
    const request = post('{"id":1}');
    expect(await readBodyOnce(request)).toBe('{"id":1}');
    expect(request.bodyUsed).toBe(false);
    expect(await request.text()).toBe('{"id":1}');
    expect(request.bodyUsed).toBe(true);
    expect(request.text()).rejects.toThrow();
  });

  it("each body reader sees the same bytes: json, bytes, arrayBuffer, blob, formData, body", async () => {
    expect(await readBodyOnce(post('{"a":[1]}'))).toBe('{"a":[1]}');
    const forJson = post('{"a":[1]}');
    await readBodyOnce(forJson);
    expect(await forJson.json()).toEqual({ a: [1] });

    const bytes = new Uint8Array([0xff, 0x00, 0x7b]);
    const forBytes = post(bytes, "application/octet-stream");
    // Invalid UTF-8 decodes with replacement, as text() does; the bytes are kept exact.
    expect(await readBodyOnce(forBytes)).toBe("�\u0000{");
    expect(await forBytes.bytes()).toEqual(bytes);
    const forBuffer = post(bytes, "application/octet-stream");
    await readBodyOnce(forBuffer);
    expect(new Uint8Array(await forBuffer.arrayBuffer())).toEqual(bytes);
    const forBlob = post(bytes, "application/octet-stream");
    await readBodyOnce(forBlob);
    expect((await forBlob.blob()).size).toBe(3);

    const forForm = post("a=1&b=2", "application/x-www-form-urlencoded");
    await readBodyOnce(forForm);
    expect(Object.fromEntries(await forForm.formData())).toEqual({ a: "1", b: "2" });

    const forStream = post("streamed");
    await readBodyOnce(forStream);
    expect(await new Response(forStream.body).text()).toBe("streamed");
  });

  it("the request keeps its url, method, headers and type; a clone reads the body too", async () => {
    const request = post("hello");
    await readBodyOnce(request);
    expect(request).toBeInstanceOf(Request);
    expect(request.url).toBe("http://localhost/echo?x=1");
    expect(request.method).toBe("POST");
    expect(request.headers.get("x-extra")).toBe("kept");
    const copy = request.clone();
    expect(await copy.text()).toBe("hello");
    expect(await request.text()).toBe("hello");
  });

  it("an empty body is the empty string; a read body throws as text() does", async () => {
    expect(await readBodyOnce(post(""))).toBe("");
    const used = post("x");
    await used.text();
    expect(readBodyOnce(used)).rejects.toThrow();
  });

  it("a request served by Bun: read once, then read again by the handler", async () => {
    using server = Bun.serve({
      port: 0,
      async fetch(request) {
        const first = await readBodyOnce(request);
        return Response.json({ first, again: await request.text(), used: request.bodyUsed });
      },
    });
    const res = await fetch(server.url, { method: "POST", body: '{"id":2}' });
    expect(await res.json()).toEqual({ first: '{"id":2}', again: '{"id":2}', used: true });
  });
});
