// PRD-33.4 — opt-in server-driven navigation (nav-fetch).
import { expect, test } from "@playwright/test";

test.describe("server-driven navigation (nav-fetch)", () => {
  test("a navigation:server route returns a JSON partial at its /__fast/nav URL", async ({
    request,
  }) => {
    const res = await request.get("/__fast/nav/server-nav");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/json");
    expect(res.headers()["cache-control"]).toBe("no-store");
    expect(res.headers()["vary"]).toBe("X-Fast-Nav, X-Fast-Loader");
    const body = await res.json();
    // Page HTML only (no <html>/<body> document shell, no layout <nav>).
    expect(body.html).toContain('data-testid="server-nav-heading"');
    expect(body.html).not.toContain("<!DOCTYPE");
    expect(body.html).not.toContain('data-testid="nav"');
    expect(body.head?.title).toBe("Server Nav Page");
    expect(typeof body.state).toBe("object");
  });

  test("the pre-PRD-68 X-Fast-Nav header still returns the partial for one release", async ({
    request,
  }) => {
    const res = await request.get("/server-nav", { headers: { "X-Fast-Nav": "1" } });
    expect(res.headers()["content-type"]).toContain("application/json");
    expect((await res.json()).html).toContain('data-testid="server-nav-heading"');
  });

  test("a normal document request still returns full HTML (header ignored without opt-in semantics)", async ({
    request,
  }) => {
    const res = await request.get("/server-nav");
    const html = await res.text();
    expect(html).toContain("<!DOCTYPE");
    expect(html).toContain('id="fast-state"');
  });

  test("clicking a link to a server-nav route fetches the partial and swaps it in, layout state intact", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/");

    // Build up layout-owned state to prove the layout is NOT re-rendered.
    await page.getByTestId("layout-counter").click();
    await page.getByTestId("layout-counter").click();
    await expect(page.getByTestId("layout-count")).toHaveText("2");

    // The navigation must fetch the page's /__fast/nav URL and get JSON back.
    const navResponse = page.waitForResponse((r) => r.url().includes("/__fast/nav/server-nav"));

    await page.getByTestId("link-server-nav").click();

    const res = await navResponse;
    expect(res.headers()["content-type"]).toContain("application/json");

    // Inner content swapped (server-produced), URL + title updated…
    await expect(page).toHaveURL(/\/server-nav$/);
    await expect(page.getByTestId("server-nav-heading")).toBeVisible();
    await expect(page).toHaveTitle("Server Nav Page");

    // …and the layout was never re-rendered → its state survived (no reload).
    await expect(page.getByTestId("layout-count")).toHaveText("2");
    await page.getByTestId("layout-counter").click();
    await expect(page.getByTestId("layout-count")).toHaveText("3");

    expect(errors).toEqual([]);
  });

  test("a query-only change refetches the partial, layout state intact", async ({ page }) => {
    await page.goto("/server-nav?q=a");
    await expect(page.getByTestId("server-nav-filter")).toHaveText("filter: a");
    await page.getByTestId("layout-counter").click();

    const navResponse = page.waitForResponse((r) => r.url().endsWith("/__fast/nav/server-nav?q=b"));
    await page.getByTestId("server-nav-filter-b").click();
    await navResponse;

    await expect(page.getByTestId("server-nav-filter")).toHaveText("filter: b");
    await expect(page.getByTestId("layout-count")).toHaveText("1");
  });
});
