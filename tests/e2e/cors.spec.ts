// PRD-107: a page on one origin calls a Fast API on another, in a real browser, so the
// browser's own CORS check is what passes or blocks the call.

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { expect, test } from "@playwright/test";

let client: Server;
let clientPort = 0;

test.beforeAll(async () => {
  client = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><title>client</title><p>client</p>");
  });
  await new Promise<void>((done) => client.listen(0, done));
  clientPort = (client.address() as AddressInfo).port;
});

test.afterAll(async () => {
  await new Promise<void>((done) => client.close(() => done()));
});

interface CallResult {
  ok: boolean;
  status?: number;
  body?: unknown;
  total?: string | null;
  error?: string;
}

async function callFrom(
  page: import("@playwright/test").Page,
  apiBase: string,
  init: { method: string; json?: unknown },
): Promise<CallResult> {
  return page.evaluate(
    async ({ url, method, json }): Promise<CallResult> => {
      try {
        const response = await fetch(url, {
          method,
          // A JSON body is not a simple request, so the browser sends a preflight first.
          headers: json === undefined ? undefined : { "content-type": "application/json" },
          body: json === undefined ? undefined : JSON.stringify(json),
        });
        return {
          ok: true,
          status: response.status,
          body: await response.json(),
          total: response.headers.get("x-total"),
        };
      } catch (error) {
        return { ok: false, error: String(error) };
      }
    },
    { url: `${apiBase}/cors-api/items`, method: init.method, json: init.json },
  );
}

test.describe("cors() across two origins", () => {
  test("an allowed origin reads the API, its exposed header and a preflighted POST", async ({
    page,
    baseURL,
  }) => {
    await page.goto(`http://localhost:${clientPort}/`);
    const get = await callFrom(page, baseURL ?? "", { method: "GET" });
    expect(get).toEqual({ ok: true, status: 200, body: { items: [1, 2] }, total: "2" });

    const post = await callFrom(page, baseURL ?? "", { method: "POST", json: { a: 1 } });
    expect(post).toMatchObject({ ok: true, status: 200, body: { got: { a: 1 } } });
  });

  test("a disallowed origin is blocked by the browser", async ({ page, baseURL }) => {
    await page.goto(`http://127.0.0.1:${clientPort}/`);
    const get = await callFrom(page, baseURL ?? "", { method: "GET" });
    expect(get.ok).toBe(false);
  });
});
