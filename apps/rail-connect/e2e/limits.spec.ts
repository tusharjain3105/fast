import { expect, test } from "@playwright/test";

test("the public API answers 429 with Retry-After past its limit, per address", async ({
  request,
}) => {
  const from = (address: string) => ({ headers: { "x-forwarded-for": address } });
  let last = await request.get("/api/v1/stations/NDLS", from("198.51.100.7"));
  for (let i = 0; i < 120 && last.status() !== 429; i++) {
    last = await request.get("/api/v1/stations/NDLS", from("198.51.100.7"));
  }
  expect(last.status()).toBe(429);
  expect(Number(last.headers()["retry-after"])).toBeGreaterThan(0);
  expect((await last.json()).error).toMatch(/^Too many requests\. Try again in \d+ seconds?\.$/);

  const neighbour = await request.get("/api/v1/stations/NDLS", from("198.51.100.8"));
  expect(neighbour.status()).toBe(200);
});
