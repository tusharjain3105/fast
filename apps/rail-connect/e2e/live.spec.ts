import { expect, test } from "@playwright/test";

const at = (local: string): number => Date.parse(`${local}+05:30`);

test.describe("running status", () => {
  test("the live page says where the train is, marked as simulated", async ({ page }) => {
    await page.goto(`/trains/12951/live?date=2026-12-01&at=${at("2026-12-01T22:30:00")}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("12951");
    await expect(page.getByTestId("live-phase")).toHaveText(/Running|At /);
    await expect(page.getByText(/^Simulated\. Indian Railways/)).toBeVisible();
    const marker = page.getByTestId("live-marker");
    const last = Number(await marker.getAttribute("data-last"));
    const next = Number(await marker.getAttribute("data-next"));
    expect(next).toBe(last + 1);
  });

  test("before departure it is not started; after arrival it has arrived", async ({ page }) => {
    await page.goto(`/trains/12951/live?date=2026-12-01&at=${at("2026-12-01T10:00:00")}`);
    await expect(page.getByTestId("live-phase")).toHaveText("Not started");
    await page.goto(`/trains/12951/live?date=2026-12-01&at=${at("2026-12-03T10:00:00")}`);
    await expect(page.getByTestId("live-phase")).toHaveText(/Arrived/);
  });

  test("the status stream answers text/event-stream and a first status", async ({ request }) => {
    const response = await request.get(
      `/api/v1/live/12951?date=2026-12-01&at=${at("2026-12-01T22:30:00")}&once=1`,
    );
    expect(response.headers()["content-type"]).toContain("text/event-stream");
    expect(await response.text()).toContain("event: status");
  });

  test("the page moves on as the stream sends newer statuses", async ({ page }) => {
    await page.goto(`/trains/12951/live?date=2026-12-01&at=${at("2026-12-01T22:30:00")}&every=1`);
    const marker = page.getByTestId("live-marker");
    const first = await marker.getAttribute("data-as-of");
    await expect(marker).not.toHaveAttribute("data-as-of", first ?? "", { timeout: 10_000 });
  });

  test("an unknown train is a 404", async ({ request }) => {
    expect((await request.get("/trains/99999/live")).status()).toBe(404);
  });

  test("the schedule shell is cached; the status is not", async ({ request }) => {
    const url = `/trains/12952/live?date=2026-12-01&at=${at("2026-12-01T22:30:00")}`;
    await request.get(url);
    const again = await request.get(url);
    expect(["HIT", "STALE"]).toContain(again.headers()["x-fast-cache"]);
  });
});

test.describe("finding a train's running status", () => {
  test("entering a train number opens its running status", async ({ page }) => {
    await page.goto("/live");
    await page.getByLabel("Train number").fill("12951");
    await page.getByRole("button", { name: "Show running status" }).click();
    await expect(page).toHaveURL(/\/trains\/12951\/live\?date=\d{4}-\d{2}-\d{2}/);
  });

  test("works without JavaScript", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/live");
    await page.getByLabel("Train number").fill("12952");
    await page.getByRole("button", { name: "Show running status" }).click();
    await expect(page).toHaveURL(/\/trains\/12952\/live/);
    await context.close();
  });

  test("an unknown train number says so", async ({ page }) => {
    await page.goto("/live?train=99999");
    await expect(page.getByRole("alert")).toContainText("99999");
  });
});

test("a bad date or moment never breaks the page", async ({ request }) => {
  for (const query of ["date=garbage", "date=2026-02-31", "at=Infinity", "at=-5"]) {
    expect((await request.get(`/trains/12951/live?${query}`)).status()).toBe(200);
  }
});
