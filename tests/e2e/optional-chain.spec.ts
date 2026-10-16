// PRD-114: optional-chain reads and !!signal tests update after hydration, over
// local and imported roots.
import { expect, test } from "@playwright/test";

test("the server renders the empty state with nothing shown", async ({ request }) => {
  const html = await (await request.get("/optional-chain")).text();
  expect(html).toContain('data-testid="optional-chain-page"');
  expect(html).not.toContain('data-testid="imported-shown"');
  expect(html).not.toContain('data-testid="local-shown"');
  expect(html).toMatch(/data-testid="mode-is-login"[^>]*>(<!--[^>]*-->)*no/);
  expect(html).toMatch(/data-testid="local-not"[^>]*>(<!--[^>]*-->)*true/);
});

test("an imported compute() read with ?. and tested with !! updates", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/optional-chain");
  await expect(page.getByTestId("imported-shown")).toHaveCount(0);

  await page.getByTestId("mode-login").click();
  await expect(page.getByTestId("imported-heading")).toHaveText("Log in to your account");
  await expect(page.getByTestId("imported-link")).toHaveText("Sign up");
  await expect(page.getByTestId("imported-link")).toHaveAttribute("href", "/signup");
  await expect(page.getByTestId("mode-is-login")).toHaveText("yes");

  await page.getByTestId("mode-signup").click();
  await expect(page.getByTestId("imported-heading")).toHaveText("Create a new account");
  await expect(page.getByTestId("imported-link")).toHaveAttribute("href", "/login");
  await expect(page.getByTestId("mode-is-login")).toHaveText("no");

  await page.getByTestId("mode-none").click();
  await expect(page.getByTestId("imported-shown")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a local compute() read with ?. and tested with !! updates", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/optional-chain");
  await expect(page.getByTestId("local-shown")).toHaveCount(0);
  await expect(page.getByTestId("local-not")).toHaveText("true");

  await page.getByTestId("local-a").click();
  await expect(page.getByTestId("local-heading")).toHaveText("Heading a");
  await expect(page.getByTestId("local-heading-chain")).toHaveText("Heading a");
  await expect(page.getByTestId("local-link")).toHaveAttribute("href", "/a");
  await expect(page.getByTestId("local-shown")).toHaveText("shown");
  await expect(page.getByTestId("local-not")).toHaveText("false");
  await expect(page.getByTestId("local-and")).toHaveText("picked");

  await page.getByTestId("local-b").click();
  await expect(page.getByTestId("local-heading")).toHaveText("Heading b");

  await page.getByTestId("local-none").click();
  await expect(page.getByTestId("local-shown")).toHaveCount(0);
  await expect(page.getByTestId("local-heading")).toHaveText("");
  expect(errors).toEqual([]);
});

test("store members read with ?. update, local and imported", async ({ page }) => {
  await page.goto("/optional-chain");
  await expect(page.getByTestId("store-name")).toHaveText("");
  await page.getByTestId("store-fill").click();
  await expect(page.getByTestId("store-name")).toHaveText("Ada");
  await expect(page.getByTestId("store-first")).toHaveText("first");
  await expect(page.getByTestId("imported-store-name")).toHaveText("Grace");
});

test("after client navigation, ?. reads and !! tests update", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/shared-store-start");
  await page.getByTestId("to-optional-chain").click();
  await expect(page).toHaveURL(/\/optional-chain$/);
  await expect(page.getByTestId("optional-chain-page")).toBeVisible();
  await expect(page.getByTestId("imported-shown")).toHaveCount(0);

  await page.getByTestId("mode-login").click();
  await expect(page.getByTestId("imported-heading")).toHaveText("Log in to your account");
  await page.getByTestId("local-a").click();
  await expect(page.getByTestId("local-heading")).toHaveText("Heading a");
  await expect(page.getByTestId("local-shown")).toHaveText("shown");
  await page.getByTestId("store-fill").click();
  await expect(page.getByTestId("store-name")).toHaveText("Ada");
  await expect(page.getByTestId("imported-store-name")).toHaveText("Grace");
  expect(errors).toEqual([]);
});
