import { expect, test } from "@playwright/test";

test.describe("Fast Blog", () => {
  test("home lists published articles (and not drafts)", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/");
    await expect(page.getByText("Hello, Fast")).toBeVisible();
    await expect(page.getByText("Why no virtual DOM?")).toBeVisible();
    // The draft must not appear on the public home page.
    await expect(page.getByText("Draft: things to write about")).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test("article detail shows content + seeded comment, survives hydration", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("article-link").first().click();

    await expect(page.getByTestId("article-title")).toHaveText("Hello, Fast");
    await expect(page.getByTestId("article-body")).toContainText("fine-grained reactive");
    // Seeded comment from Linus.
    await expect(page.getByTestId("comment")).toContainText("love that it's just the platform");
  });

  test("liking an article increments the counter", async ({ page }) => {
    await page.goto("/articles/hello-fast");
    const btn = page.getByTestId("like-btn");
    await expect(btn).toBeVisible();

    const before = Number((await btn.textContent())?.match(/\((\d+)\)/)?.[1] ?? "0");
    await btn.click();
    await expect(btn).toContainText(`(${before + 1})`);
  });

  test("posting a comment shows it immediately", async ({ page }) => {
    await page.goto("/articles/why-no-vdom");
    const countBefore = await page.getByTestId("comment").count();

    await page.getByPlaceholder("Add a comment…").fill("Great explanation!");
    await page.getByTestId("comment-submit").click();

    await expect(page.getByTestId("comment")).toHaveCount(countBefore + 1);
    await expect(page.getByText("Great explanation!")).toBeVisible();
  });

  test("publishing a new article redirects to it and lists it on home", async ({ page }) => {
    await page.goto("/new");
    await page.getByPlaceholder("Title").fill("My E2E Post");
    await page.getByTestId("body-input").fill("Written by an end-to-end test.");
    await page.getByTestId("publish-btn").click();

    // Redirected to the new article.
    await expect(page).toHaveURL(/\/articles\/my-e2e-post-/);
    await expect(page.getByTestId("article-title")).toHaveText("My E2E Post");

    // And it appears on the home list.
    await page.goto("/");
    await expect(page.getByText("My E2E Post")).toBeVisible();
  });

  test("saving a draft puts it under /drafts, not on home", async ({ page }) => {
    await page.goto("/new");
    await page.getByPlaceholder("Title").fill("A Secret Draft");
    await page.getByTestId("body-input").fill("Not ready yet.");
    await page.getByTestId("draft-btn").click();

    await expect(page).toHaveURL(/\/drafts$/);
    await expect(page.getByText("A Secret Draft")).toBeVisible();

    await page.goto("/");
    await expect(page.getByText("A Secret Draft")).toHaveCount(0);
  });
});
