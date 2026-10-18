// PRD-124: a const alias of a store or state() member chain updates in JSX and
// reads the current value in an event handler; snapshot() and a let keep their first value.
import { expect, test } from "@playwright/test";

test("the server renders each alias's value", async ({ request }) => {
  const html = await (await request.get("/reactive-aliases")).text();
  expect(html).toMatch(/data-testid="link"[^>]*href="\/login"/);
  expect(html).toMatch(/data-testid="count"[^>]*>(<!--[^>]*-->)*0/);
  expect(html).toMatch(/data-testid="frozen"[^>]*>(<!--[^>]*-->)*\/login/);
});

test("aliases in JSX and in a handler follow store and state writes", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/reactive-aliases");
  await expect(page.getByTestId("link")).toHaveAttribute("href", "/login");
  await expect(page.getByTestId("link")).toHaveText("Log in");

  await page.getByTestId("swap").click();
  await expect(page.getByTestId("link")).toHaveAttribute("href", "/signup");
  await expect(page.getByTestId("link")).toHaveText("Sign up");
  await expect(page.getByTestId("frozen")).toHaveText("/login");
  await expect(page.getByTestId("first")).toHaveText("Log in");

  await page.getByTestId("report").click();
  await expect(page.getByTestId("reported")).toHaveText("/signup Sign up");

  await page.getByTestId("inc").click();
  await page.getByTestId("inc").click();
  await expect(page.getByTestId("count")).toHaveText("2");

  await page.getByTestId("bump").click();
  await page.getByTestId("bump").click();
  await expect(page.getByTestId("n")).toHaveText("3");
  expect(errors).toEqual([]);
});
