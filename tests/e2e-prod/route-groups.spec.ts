// tests/e2e/route-groups.spec.ts against the built app (PRD-115). /groups/signup
// is the page `fast build` pre-rendered, so the build nests the group layout too,
// and the group middleware rides in the manifest.
import { expect, type Page, test } from "@playwright/test";

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

for (const [path, pageId] of [
  ["/groups/login", "group-login-page"],
  ["/groups/signup", "group-signup-page"],
] as const) {
  test(`${path} renders in the root then the group layout, with the group middleware`, async ({
    request,
  }) => {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(response.headers()["x-group"]).toBe("auth");
    const html = await response.text();
    const order = ["layout", "auth-layout", pageId].map((id) =>
      html.indexOf(`data-testid="${id}"`),
    );
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).not.toContain('data-testid="app-layout"');
  });
}

test("/groups is the (app) group's index, outside the (auth) middleware", async ({ request }) => {
  const response = await request.get("/groups");
  expect(response.status()).toBe(200);
  expect(response.headers()["x-group"]).toBeUndefined();
  const html = await response.text();
  expect(html).toContain('data-testid="app-layout"');
  expect(html).toContain('data-testid="group-app-page"');
  expect(html).not.toContain('data-testid="auth-layout"');
});

test("the group folder is not a URL segment", async ({ request }) => {
  expect((await request.get("/groups/(auth)/login")).status()).toBe(404);
});

test("navigating between groups swaps the group layout and keeps the root one", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto("/groups/login");
  await expect(page.getByTestId("group-login-page")).toBeVisible();
  await page.getByTestId("layout-counter").click();
  await expect(page.getByTestId("layout-count")).toHaveText("1");
  await page.getByTestId("auth-layout-counter").click();
  await expect(page.getByTestId("auth-layout-counter")).toHaveText("1");

  // Within the group: the group layout keeps its state.
  await page.getByTestId("link-group-signup").click();
  await expect(page.getByTestId("group-signup-page")).toBeVisible();
  await expect(page.getByTestId("auth-layout-counter")).toHaveText("1");

  // Across groups: (auth) goes, (app) comes, the root layout stays.
  await page.getByTestId("link-group-app").click();
  await expect(page.getByTestId("group-app-page")).toBeVisible();
  await expect(page.getByTestId("app-layout")).toHaveCount(1);
  await expect(page.getByTestId("auth-layout")).toHaveCount(0);
  await expect(page.getByTestId("layout-count")).toHaveText("1");

  await page.getByTestId("link-group-login").click();
  await expect(page.getByTestId("group-login-page")).toBeVisible();
  await expect(page.getByTestId("app-layout")).toHaveCount(0);
  await expect(page.getByTestId("auth-layout")).toHaveCount(1);
  await expect(page.getByTestId("layout-count")).toHaveText("1");
  expect(errors).toEqual([]);
});
