import { expect, type Page, test } from "@playwright/test";

// Sign in as the seeded demo user (re-created fresh by the global setup each run).
async function signInDemo(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByPlaceholder("you@example.com").fill("demo@fast.dev");
  await page.getByPlaceholder("Password (6+ chars)").fill("password123");
  await page.getByTestId("login-btn").click();
  await expect(page.getByTestId("nav-user")).toHaveText("demo@fast.dev");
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
    const inputs = page.locator("input");
    await expect(inputs.first()).toBeVisible();
    const values = await inputs.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    for (const v of values) expect(v).not.toContain("[object Object]");

    // Typing reflects state into the bound value.
    await page.getByPlaceholder("Title").fill("My Title");
    await expect(page.getByPlaceholder("Title")).toHaveValue("My Title");
  });
});

test.describe("Fast Blog - auth", () => {
  test("sign up logs you in and reveals the authoring nav", async ({ page }) => {
    await page.goto("/login");
    await page.getByPlaceholder("you@example.com").fill("newbie@fast.dev");
    await page.getByPlaceholder("Password (6+ chars)").fill("hunter2x");
    await page.getByTestId("signup-btn").click();

    await expect(page.getByTestId("nav-user")).toHaveText("newbie@fast.dev");
    await expect(page.getByTestId("nav-new")).toBeVisible();
  });

  test("sign up with bad input shows the schema's messages (PRD-145)", async ({ page }) => {
    await page.goto("/login");
    await page.getByPlaceholder("you@example.com").fill("not-an-email");
    await page.getByPlaceholder("Password (6+ chars)").fill("abc");
    await page.getByTestId("signup-btn").click();

    await expect(page.getByTestId("auth-error")).toHaveText(
      "Enter a valid email address. A password needs 6 or more characters.",
    );
    await expect(page.getByTestId("nav-login")).toBeVisible();
  });

  test("logout returns to the signed-out nav", async ({ page }) => {
    await signInDemo(page);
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
    await signInDemo(page);

    await page.goto("/new");
    await page.getByPlaceholder("Title").fill("My E2E Post");
    await page.getByTestId("body-input").fill("Written by an end-to-end test.");
    await page.getByTestId("publish-btn").click();

    await expect(page).toHaveURL(/\/articles\/my-e2e-post-/);
    await expect(page.getByTestId("article-title")).toHaveText("My E2E Post");
    await expect(page.getByText("by demo@fast.dev")).toBeVisible();

    await page.goto("/");
    await expect(page.getByText("My E2E Post")).toBeVisible();
  });

  test("saving a draft puts it under /drafts, not on home", async ({ page }) => {
    await signInDemo(page);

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
