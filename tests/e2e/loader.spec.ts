// PRD-74 FR5: loader runs per request, its data hydrates, and navigation reloads it.
import { expect, type Page, test } from "@playwright/test";

/** Clicks until the page answers, which is when hydration (or the client mount) is done. */
async function interactive(page: Page): Promise<void> {
  await expect(async () => {
    await page.getByTestId("bump").click();
    await expect(page.getByTestId("bump")).not.toHaveText("0", { timeout: 500 });
  }).toPass();
}

function trackLoaderRequests(page: Page): string[] {
  const calls: string[] = [];
  // A loader fetch asks for the page's /__fast/data URL; calls name the page.
  page.on("request", (request) => {
    const target = new URL(request.url());
    if (!target.pathname.startsWith("/__fast/data/")) return;
    calls.push(target.pathname.slice("/__fast/data".length) + target.search);
  });
  return calls;
}

test.describe("loader export", () => {
  test("each request runs the loader with its own params", async ({ request }) => {
    const one = await (await request.get("/loader/1")).text();
    const two = await (await request.get("/loader/2")).text();
    expect(one).toContain("loader-1");
    expect(two).toContain("loader-2");
    expect(two).not.toContain("loader-1");
  });

  // Review Focus 3: a Date is the same string on both sides of hydration.
  test("a Date reaches the page as the same JSON string on server and client", async ({
    page,
    request,
  }) => {
    expect(await (await request.get("/loader/1")).text()).toContain("2026-01-02T00:00:00.000Z");
    await page.goto("/loader/2");
    await interactive(page);
    await page.getByTestId("go-tab").click();
    await expect(page.getByTestId("loader-when")).toHaveText("2026-01-02T00:00:00.000Z");
  });

  test("the loader JSON reply is never cached", async ({ request }) => {
    const reply = await request.get("/__fast/data/loader/1");
    expect(reply.headers()["content-type"]).toContain("application/json");
    expect(reply.headers()["cache-control"]).toBe("no-store");
    // fast start compresses JSON, so it also varies on Accept-Encoding (PRD-143); fast dev does not.
    expect(reply.headers()["vary"]).toMatch(/^X-Fast-Nav, X-Fast-Loader(, Accept-Encoding)?$/);
  });

  test("the first load uses the server's data and fetches nothing", async ({ page }) => {
    const calls = trackLoaderRequests(page);
    await page.goto("/loader/1");
    await interactive(page);
    expect(calls).toEqual([]);
  });

  test("client navigation fetches loader data and remounts the page", async ({ page }) => {
    const calls = trackLoaderRequests(page);
    await page.goto("/loader/1");
    await interactive(page);
    await page.getByTestId("go-two").click();
    await expect(page.getByTestId("loader-id")).toHaveText("loader-2");
    await expect(page.getByTestId("bump")).toHaveText("0");
    expect(calls).toEqual(["/loader/2"]);
  });

  test("a query-only navigation reruns the loader", async ({ page }) => {
    await page.goto("/loader/1");
    await interactive(page);
    await page.getByTestId("go-tab").click();
    await expect(page.getByTestId("loader-tab")).toHaveText("tab-x");
  });
});
