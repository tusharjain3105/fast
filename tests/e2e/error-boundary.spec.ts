// PRD-95: <ErrorBoundary> in JSX catches a child that throws during its build.
import { expect, test } from "@playwright/test";

test.describe("ErrorBoundary", () => {
  test("server renders the fallback for a widget that throws", async ({ request }) => {
    const res = await request.get("/error-boundary");
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(html).toContain('data-testid="eb-fallback"');
    expect(html).toContain("Caught: widget broke");
  });

  test("hydrates over the fallback with no page error, and the page stays live", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/error-boundary");
    await expect(page.getByTestId("eb-fallback")).toHaveText("Caught: widget broke");

    await page.getByTestId("eb-inc").click();
    await expect(page.getByTestId("eb-inc")).toHaveText("1");

    expect(errors).toEqual([]);
  });

  test("a compute that throws after a click swaps in the fallback, and reset rebuilds it", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/error-boundary/widget?start=50&next=10");
    await expect(page.getByTestId("widget-age")).toHaveText("Age 50");

    await page.getByTestId("widget-change").click();
    await expect(page.getByTestId("widget-fallback")).toHaveText("Caught: Too young: 10");
    await expect(page.getByTestId("widget-age")).toHaveCount(0);

    await page.getByTestId("widget-reset").click();
    await expect(page.getByTestId("widget-age")).toHaveText("Age 50");
    await expect(page.getByTestId("widget-fallback")).toHaveCount(0);

    // The error went to the boundary, not to the click.
    expect(errors).toEqual([]);
  });
});
