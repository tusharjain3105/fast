// PRD-118: apps/sample's auth layout. The layout writes a module store during its
// render, the server ignores the write, so its <Show> is false on the server and
// true in the browser. The branch swapped in at hydration must show the page.
// tests/e2e-prod/branch-swap.spec.ts is the same fixture under `fast start`.
import { expect, type Page, test } from "@playwright/test";

function collectWarnings(page: Page): string[] {
  const seen: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "warning") seen.push(message.text());
  });
  return seen;
}

test("a full load shows the page inside the layout's swapped <Show>, with working events", async ({
  page,
}) => {
  await page.goto("/server-auth-show/login");
  await expect(page.getByTestId("show-heading")).toHaveText("Log in to your account");
  await expect(page.getByTestId("show-page")).toHaveText("Login page");
  await page.getByTestId("show-page-button").click();
  await expect(page.getByTestId("show-page-button")).toHaveText("clicked 1");
});

test("a nested layout inside the swapped branch shows its page", async ({ page }) => {
  await page.goto("/server-auth-show/inner/login");
  await expect(page.getByTestId("show-inner-layout")).toBeVisible();
  await expect(page.getByTestId("show-inner-page")).toHaveText("Inner login page");
  await expect(page.getByTestId("show-inner-page")).toHaveCount(1);
  await page.getByTestId("show-inner-button").click();
  await expect(page.getByTestId("show-inner-button")).toHaveText("clicked 1");
});

test("the mismatch warning names the file, line, expression and the ignored write", async ({
  page,
}) => {
  const warnings = collectWarnings(page);
  await page.goto("/server-auth-show/login");
  await expect(page.getByTestId("show-page")).toHaveText("Login page");
  const mismatch = warnings.find((text) => text.includes("hydration mismatch"));
  expect(mismatch).toBeDefined();
  expect(mismatch).toContain("<Show>");
  expect(mismatch).toContain("routes/server-auth-show/_layout.tsx:10");
  expect(mismatch).toContain("when={!!authPreset}");
  expect(mismatch).toContain("server: false, browser: true");
  expect(mismatch).toContain("server-auth-show/_layout.tsx:8");
});

// PRD-119: a route-group folder stays in the printed paths.
test("the mismatch warning keeps a route-group folder in the ignored write's path", async ({
  page,
}) => {
  const warnings = collectWarnings(page);
  await page.goto("/server-auth-group/login");
  await expect(page.getByTestId("group-page")).toHaveText("Grouped login page");
  const mismatch = warnings.find((text) => text.includes("hydration mismatch"));
  expect(mismatch).toBeDefined();
  expect(mismatch).toContain("routes/server-auth-group/(auth)/_layout.tsx:10");
  expect(mismatch).toMatch(/routes\/server-auth-group\/\(auth\)\/_layout\.tsx:8:\d+/);
});
