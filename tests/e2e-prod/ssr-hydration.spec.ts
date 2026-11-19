// SSR pages under `fast start` hydrate as they do under `fast dev`, and links
// are client navigations on every page mode (PRD-111).
import { expect, type Page, test } from "@playwright/test";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

// Tags the server's nodes once parsing ends: "interactive" fires before
// deferred module scripts run, so the client entry has not booted yet.
async function tagServerNodes(page: Page): Promise<void> {
  await page.addInitScript(() => {
    document.addEventListener("readystatechange", () => {
      if (document.readyState !== "interactive") return;
      for (const el of document.querySelectorAll("[data-testid]")) {
        (el as unknown as { __fromServer?: boolean }).__fromServer = true;
      }
    });
  });
}

function isServerNode(page: Page, testId: string): Promise<boolean> {
  return page
    .getByTestId(testId)
    .evaluate((el) => (el as unknown as { __fromServer?: boolean }).__fromServer === true);
}

// A full page load drops this window property; a client navigation keeps it.
async function markWindow(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __sameDocument?: boolean }).__sameDocument = true;
  });
}

function sameDocument(page: Page): Promise<boolean> {
  return page.evaluate(
    () => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true,
  );
}

test.describe("an SSR page", () => {
  test("is hydrated: the server's nodes are the nodes after boot", async ({ page }) => {
    const errors = collectErrors(page);
    await tagServerNodes(page);
    await page.goto("/");
    await page.getByTestId("increment").click();
    await expect(page.getByTestId("count")).toHaveText("1");
    await expect(page.getByTestId("doubled")).toHaveText("2");
    expect(await isServerNode(page, "heading")).toBe(true);
    expect(await isServerNode(page, "layout")).toBe(true);
    expect(errors).toEqual([]);
  });

  test("bind: works after hydration", async ({ page }) => {
    await tagServerNodes(page);
    await page.goto("/binding");
    await page.getByTestId("text").fill("typed");
    await expect(page.getByTestId("text-out")).toHaveText("typed");
    expect(await isServerNode(page, "binding-page")).toBe(true);
  });

  test("a link is a client navigation, and the layout keeps its state", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/");
    await page.getByTestId("layout-counter").click();
    await expect(page.getByTestId("layout-count")).toHaveText("1");
    await markWindow(page);

    await page.getByTestId("link-user").click();
    await expect(page.getByTestId("user-heading")).toBeVisible();
    // query() resolves on the client for the page it navigated to.
    await expect(page.getByTestId("user-name")).toHaveText("Bob");
    await page.getByTestId("to-user-3").click();
    await expect(page.getByTestId("user-name")).toHaveText("Carol");

    await expect(page.getByTestId("layout-count")).toHaveText("1");
    expect(await sameDocument(page)).toBe(true);
    expect(errors).toEqual([]);
  });

  test('a navigation = "server" route is fetched as a partial', async ({ page }) => {
    await page.goto("/");
    await markWindow(page);
    const partial = page.waitForResponse((r) => r.url().includes("/__fast/nav/server-nav"));
    await page.getByTestId("link-server-nav").click();
    expect((await partial).headers()["content-type"]).toContain("application/json");
    await expect(page.getByTestId("server-nav-heading")).toBeVisible();
    expect(await sameDocument(page)).toBe(true);
  });
});

for (const mode of ["static", "isr"]) {
  test(`a ${mode} page's links are client navigations`, async ({ page }) => {
    await page.goto(`/interactive/${mode}`);
    await page.getByTestId("layout-counter").click();
    await expect(page.getByTestId("layout-count")).toHaveText("1");
    await markWindow(page);
    await page.getByTestId("link-home").click();
    await expect(page.getByTestId("heading")).toBeVisible();
    await expect(page.getByTestId("layout-count")).toHaveText("1");
    expect(await sameDocument(page)).toBe(true);
  });
}

test.describe("no dev code in the browser", () => {
  test("the page and client entry carry no HMR client or devtools", async ({ request }) => {
    const html = await (await request.get("/")).text();
    // Content-hashed (PRD-69): the page names it.
    const entryUrl = /\/\.fast\/dist\/client-entry-[a-z0-9]{8}\.js/.exec(html)?.[0] ?? "";
    const response = await request.get(entryUrl);
    expect(response.status()).toBe(200);
    const entry = await response.text();
    for (const text of [html, entry]) {
      expect(text).not.toContain("__fast_hmr");
      expect(text).not.toContain("__FAST_DEVTOOLS__");
      expect(text).not.toContain("__FAST_STUDIO");
    }
    expect(entry).not.toContain("_setHmrEnabled(true)");
  });
});
