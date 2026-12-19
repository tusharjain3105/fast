import { expect, type Page, test } from "@playwright/test";

import { signUp } from "./mailbox";

async function signInAuthor(page: Page): Promise<string> {
  return signUp(page);
}

test.describe("Fast Blog - reading", () => {
  test("home lists published articles (and not drafts)", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/");
    await expect(page.getByText("Hello, Fast")).toBeVisible();
    await expect(page.getByText("Why no virtual DOM?")).toBeVisible();
    await expect(page.getByText("Draft: things to write about")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("article detail shows content + seeded comment, survives hydration", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("article-link").first().click();
    await expect(page.getByTestId("article-title")).toHaveText("Hello, Fast");
    await expect(page.getByTestId("article-body")).toContainText("fine-grained reactive");
    await expect(page.getByTestId("comment")).toContainText("love that it's just the platform");
  });

  test("each page's title is wrapped by the layout template (PRD-125)", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle("Articles | Blog");
    await page.getByTestId("article-link").filter({ hasText: "Hello, Fast" }).click();
    await expect(page.getByTestId("article-title")).toHaveText("Hello, Fast");
    await expect(page).toHaveTitle("Hello, Fast | Blog");
    await page.goto("/articles/hello-fast");
    await expect(page).toHaveTitle("Hello, Fast | Blog");
  });

  test("liking an article increments the counter", async ({ page }) => {
    await page.goto("/articles/hello-fast");
    const btn = page.getByTestId("like-btn");
    const before = Number((await btn.textContent())?.match(/\((\d+)\)/)?.[1] ?? "0");
    await btn.click();
    await expect(btn).toContainText(`(${before + 1})`);
  });

  test("a like shows on the home list after going back, without a reload", async ({ page }) => {
    await page.goto("/");
    const card = page.getByTestId("article-link").filter({ hasText: "Hello, Fast" });
    const before = Number((await card.textContent())?.match(/♥ (\d+)/)?.[1] ?? "0");

    await card.click();
    const btn = page.getByTestId("like-btn");
    await expect(btn).toContainText(`(${before})`);
    await btn.click();
    await expect(btn).toContainText(`(${before + 1})`);

    await page.goBack();
    await expect(card).toContainText(`♥ ${before + 1}`);
  });

  test("posting a comment shows it immediately", async ({ page }) => {
    await page.goto("/articles/why-no-vdom");
    const before = await page.getByTestId("comment").count();
    await page.getByPlaceholder("Add a comment…").fill("Great explanation!");
    await page.getByTestId("comment-submit").click();
    await expect(page.getByTestId("comment")).toHaveCount(before + 1);
    await expect(page.getByText("Great explanation!")).toBeVisible();
  });
});

test.describe("Fast Blog - input value binding", () => {
  test("inputs render empty values, never [object Object]", async ({ page }) => {
    await page.goto("/new");
    // The form's own hidden inputs (action id, CSRF token) are not fields.
    const inputs = page.locator("input:not([type=hidden])");
    await expect(inputs.first()).toBeVisible();
    const values = await inputs.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    for (const v of values) expect(v).not.toContain("[object Object]");

    // Typing reflects state into the bound value.
    await page.getByPlaceholder("Title").fill("My Title");
    await expect(page.getByPlaceholder("Title")).toHaveValue("My Title");
  });
});

test.describe("Fast Blog - auth", () => {
  test("logout returns to the signed-out nav", async ({ page }) => {
    await signInAuthor(page);
    await page.getByTestId("logout-btn").click();
    await expect(page.getByTestId("nav-login")).toBeVisible();
    await expect(page.getByTestId("nav-new")).toBeHidden();
  });

  test("publishing while signed out is rejected", async ({ page }) => {
    await page.goto("/new");
    await page.getByPlaceholder("Title").fill("Sneaky Post");
    await page.getByTestId("body-input").fill("Should not be allowed.");
    await page.getByTestId("publish-btn").click();
    await expect(page.getByTestId("error")).toContainText("signed in");
  });
});

test.describe("Fast Blog - authoring (signed in)", () => {
  test("publishing redirects to the article, attributed to the author, and lists it", async ({
    page,
  }) => {
    const author = await signInAuthor(page);

    await page.goto("/");
    await expect(page.getByText("My E2E Post")).toHaveCount(0);
    await page.getByTestId("nav-new").click();
    await page.getByPlaceholder("Title").fill("My E2E Post");
    await page.getByTestId("body-input").fill("Written by an end-to-end test.");
    await page.getByTestId("publish-btn").click();

    await expect(page).toHaveURL(/\/articles\/my-e2e-post-/);
    await expect(page.getByTestId("article-title")).toHaveText("My E2E Post");
    await expect(page.getByText(`by ${author}`)).toBeVisible();

    await page.getByTestId("nav-home").click();
    await expect(page.getByText("My E2E Post")).toBeVisible();
  });

  test("saving a draft puts it under /drafts, not on home", async ({ page }) => {
    await signInAuthor(page);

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

test.describe("Fast Blog - writing with JavaScript off", () => {
  test("the form posts, shows its errors, then publishes once", async ({ browser }) => {
    // Signed in with JavaScript (the nav shows the user from script), then the same
    // cookies in a browser with JavaScript off.
    const signingIn = await browser.newContext();
    const author = await signInAuthor(await signingIn.newPage());
    const storageState = await signingIn.storageState();
    await signingIn.close();
    const context = await browser.newContext({ javaScriptEnabled: false, storageState });
    const page = await context.newPage();

    await page.goto("/new");
    await page.getByTestId("publish-btn").click();
    await expect(page.getByTestId("error")).toHaveText("A title is required.");

    const title = `No Script ${Date.now()}`;
    await page.getByPlaceholder("Title").fill(title);
    await page.getByTestId("body-input").fill("Posted without JavaScript.");
    await page.getByTestId("publish-btn").click();
    await expect(page).toHaveURL(/\/articles\/no-script-/);
    await expect(page.getByTestId("article-title")).toHaveText(title);
    await expect(page.getByText(`by ${author}`)).toBeVisible();

    // The post answered with a redirect, so a reload does not publish it again.
    await page.reload();
    await page.goto("/");
    await expect(page.getByText(title)).toHaveCount(1);
    await context.close();
  });
});
