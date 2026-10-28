// Dev server dispatches file-based API route handlers (GET/POST), with params + body.
import { expect, test } from "@playwright/test";

test.describe("file-based API routes (GET/POST exports)", () => {
  test("GET dispatches the handler and returns JSON with query params", async ({ request }) => {
    const res = await request.get("/api/echo?x=1&y=two");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/json");
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, method: "GET", query: { x: "1", y: "two" } });
  });

  test("POST dispatches the handler and receives the parsed JSON body", async ({ request }) => {
    const res = await request.post("/api/echo", { data: { msg: "hello" } });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, method: "POST", echo: "hello" });
  });
});
