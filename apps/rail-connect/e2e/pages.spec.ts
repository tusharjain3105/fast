import { expect, test } from "@playwright/test";

test.describe("train page", () => {
  test("lists every halt in order with the overnight arrival", async ({ page }) => {
    await page.goto("/trains/12951");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("12951");
    const halts = page.getByTestId("halt");
    await expect(halts).toHaveCount(6);
    await expect(halts.first()).toContainText("BCT");
    await expect(halts.last()).toContainText("NDLS");
    await expect(halts.last()).toContainText("+1 day");
    await expect(page).toHaveTitle(/12951/);
  });

  test("is cached after the first visit", async ({ request }) => {
    await request.get("/trains/12952");
    const second = await request.get("/trains/12952");
    expect(second.headers()["x-fast-cache"]).toBe("HIT");
  });

  test("an unknown train is a 404", async ({ request }) => {
    expect((await request.get("/trains/99999")).status()).toBe(404);
  });
});

test.describe("station page", () => {
  test("shows departures and nearby stations", async ({ page }) => {
    await page.goto("/stations/CSTM");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("CSTM");
    await expect(page.getByTestId("departure").first()).toBeVisible();
    await expect(page.getByTestId("nearby")).toContainText("MSD");
  });

  test("an unknown station is a 404", async ({ request }) => {
    expect((await request.get("/stations/ZZZZQ")).status()).toBe(404);
  });
});

test("about ships no client script", async ({ request }) => {
  const html = await (await request.get("/about")).text();
  expect(html).toContain("datameet");
  expect(html).not.toMatch(/<script[^>]+type="module"/);
});

test.describe("public API", () => {
  test("GET /api/v1/trains/:number: schema-shaped JSON, open CORS", async ({ request }) => {
    const response = await request.get("/api/v1/trains/12951", {
      headers: { origin: "https://example.com" },
    });
    expect(response.status()).toBe(200);
    expect(response.headers()["access-control-allow-origin"]).toBe("*");
    const body = await response.json();
    expect(body.number).toBe("12951");
    expect(body.stops).toHaveLength(6);
    expect(body.stops[0]).toEqual({
      seq: 0,
      station: "BCT",
      stationName: "Mumbai Central",
      arrives: null,
      departs: "16:40",
      day: 1,
      km: 0,
    });
  });

  test("GET /api/v1/stations/:code: unknown code is a JSON 404", async ({ request }) => {
    const response = await request.get("/api/v1/stations/zzzzq");
    expect(response.status()).toBe(404);
    expect(await response.json()).toHaveProperty("error");
  });

  test("GET /api/v1/stations/:code: lower case works", async ({ request }) => {
    const body = await (await request.get("/api/v1/stations/ndls")).json();
    expect(body).toMatchObject({ code: "NDLS", name: "New Delhi" });
  });
});
