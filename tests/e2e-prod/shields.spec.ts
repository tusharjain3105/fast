import { expect, test } from "@playwright/test";

// The test key reaches the server through a --preload, which `fast start` takes and a
// `--compile` binary cannot: the binary suite runs no shield until a production key is pinned.
test.skip(process.env.FAST_E2E_SHIELDS !== "1", "the server has no test key pinned");

// PRD-159 FR4: the built fixture under `fast start` with a test-key-signed feed holding one
// critical shield (tests/e2e-prod/fixtures/shield-feed.json): it refuses the exploit-shaped
// request, with no fast.config.ts change, and serves the normal one.

test("a critical shield blocks the exploit-shaped request", async ({ request }) => {
  const blocked = await request.get("/", { headers: { "x-fast-e2e-exploit": "1" } });
  expect(blocked.status()).toBe(403);
  const body = (await blocked.json()) as { error: string; requestId: string };
  expect(body.error).toBe("Forbidden");
  expect(body.requestId).not.toBe("");
});

test("the same request without the exploit's header is served", async ({ request }) => {
  const served = await request.get("/");
  expect(served.status()).toBe(200);
  expect(await served.text()).toContain("<!DOCTYPE html>");
});

test("the shield covers every route, a public file included", async ({ request }) => {
  for (const path of ["/binding", "/robots.txt", "/does-not-exist"]) {
    const res = await request.get(path, { headers: { "x-fast-e2e-exploit": "1" } });
    expect(res.status(), path).toBe(403);
  }
});
