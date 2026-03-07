import { expect, test } from "@playwright/test";

test.describe("Layout Reactivity", () => {
  test("updates user name reactively when input changes", async ({ page }) => {
    page.on("pageerror", (err) => console.error("BROWSER ERROR:", err.message));
    page.on("console", (msg) => console.log(`BROWSER ${msg.type().toUpperCase()}:`, msg.text()));

    await page.goto("/");

    // Wait for SPA mount log
    await page.waitForTimeout(2000);

    // Print HTML for debugging
    const html = await page.content();
    console.log("PAGE HTML:", html);

    // Check initial state
    const nameDisplay = page.locator("text=Name: Tushar");
    await expect(nameDisplay).toBeVisible({ timeout: 5000 });

    const input = page.locator("nav input[type='text']");
    await input.fill("Antigravity");
    await input.blur();
    await page.waitForTimeout(500);

    const updatedDisplay = page.locator("text=Name: Antigravity");
    await expect(updatedDisplay).toBeVisible({ timeout: 5000 });
  });
});
