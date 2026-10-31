import { expect, test } from "@playwright/test";

import { bookOne } from "./helpers";

test.describe("PNR status", () => {
  test("anyone can check a PNR; the page shows statuses, never names", async ({
    page,
    browser,
  }) => {
    const pnr = await bookOne(page, "9000000012", 20, "Secret Name");
    const stranger = await browser.newPage();
    await stranger.goto("/pnr");
    await stranger.getByLabel("PNR number").fill(pnr);
    await stranger.getByRole("button", { name: "Check status" }).click();
    await expect(stranger).toHaveURL(new RegExp(`/pnr/${pnr}$`));
    await expect(stranger.getByTestId("pnr-passenger").first()).toContainText(/CNF\/B\d+\/\d+/);
    await expect(stranger.getByText("Chart not prepared")).toBeVisible();
    expect(await stranger.content()).not.toContain("Secret Name");

    const json = await stranger.request.get(`/pnr/${pnr}`, {
      headers: { accept: "application/json" },
    });
    expect(json.headers()["content-type"]).toContain("application/json");
    const body = await json.json();
    expect(body.pnr).toBe(pnr);
    expect(JSON.stringify(body)).not.toContain("Secret Name");
    expect(body.passengers[0]).toEqual(expect.objectContaining({ number: 1 }));
    await stranger.close();
  });

  test("an unknown PNR is a 404 as a page and as JSON", async ({ request }) => {
    expect((await request.get("/pnr/1234567890")).status()).toBe(404);
    expect(
      (await request.get("/pnr/1234567890", { headers: { accept: "application/json" } })).status(),
    ).toBe(404);
  });

  test("more than 30 lookups in 10 minutes from one address are refused", async ({ request }) => {
    const headers = { accept: "application/json", "x-forwarded-for": "203.0.113.9" };
    let last = 0;
    for (let i = 0; i < 31; i++)
      last = (await request.get("/pnr/1234567890", { headers })).status();
    expect(last).toBe(429);
  });
});
