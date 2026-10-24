import { expect, type Page, test } from "@playwright/test";

// PRD-77: the blog runs under Fast's default CSP with no violation, reading and writing.

async function watch(page: Page): Promise<string[]> {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) violations.push(message.text());
  });
  await page.exposeFunction("__reportViolation", (text: string) => violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as { __reportViolation: (text: string) => void })
        .__reportViolation;
      report(`${event.effectiveDirective} blocked ${event.blockedURI || "inline"}`);
    });
  });
  return violations;
}

test.describe("Fast Blog - default CSP", () => {
  test("reading, liking, commenting, signing in and writing: no violation", async ({ page }) => {
    const violations = await watch(page);

    const response = await page.goto("/");
    expect(response?.headers()["content-security-policy"]).toContain("'strict-dynamic'");
    await expect(page.getByText("Hello, Fast")).toBeVisible();

    await page.goto("/articles/why-no-vdom");
    const like = page.getByTestId("like-btn");
    const before = Number((await like.textContent())?.match(/\((\d+)\)/)?.[1] ?? "0");
    await like.click();
    await expect(like).toContainText(`(${before + 1})`);
    await page.getByPlaceholder("Add a comment…").fill("Strict and still working.");
    await page.getByTestId("comment-submit").click();
    await expect(page.getByText("Strict and still working.")).toBeVisible();

    await page.goto("/login");
    await page.getByPlaceholder("you@example.com").fill("demo@fast.dev");
    await page.getByPlaceholder("Password (6+ chars)").fill("password123");
    await page.getByTestId("login-btn").click();
    await expect(page.getByTestId("nav-user")).toHaveText("demo@fast.dev");

    await page.getByTestId("nav-new").click();
    await page.getByPlaceholder("Title").fill("A CSP Draft");
    await page.getByTestId("body-input").fill("Saved under the default policy.");
    await page.getByTestId("draft-btn").click();
    await expect(page).toHaveURL(/\/drafts$/);
    await expect(page.getByText("A CSP Draft")).toBeVisible();

    // Reports are queued as tasks; give them a beat to arrive before checking none did.
    await page.waitForTimeout(300);
    expect(violations).toEqual([]);
  });
});
