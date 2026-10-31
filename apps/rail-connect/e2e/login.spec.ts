import { expect, test } from "@playwright/test";

import { codeIn, latestSms, signInWithPassword } from "./helpers";

test.describe("sign in", () => {
  test("a new mobile signs up, verifies by SMS code and lands where it was going", async ({
    page,
  }) => {
    const mobile = `9${String(Date.now()).slice(-9)}`;
    await page.goto("/login?next=/bookings");
    await page.getByLabel("Mobile number or email").fill(mobile);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Full name").fill("Test Traveller");
    await page.getByLabel("Choose a password").fill("secret12");
    await page.getByRole("button", { name: "Create account" }).click();
    const code = codeIn(await latestSms(page, `+91${mobile}`));
    await page.getByLabel("6-digit code").fill(code);
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(page).toHaveURL(/\/bookings$/);
    await expect(page.getByRole("banner")).toContainText("Test");
  });

  test("a seeded passenger signs in with a password, then signs out", async ({ page }) => {
    await signInWithPassword(page, "9000000010", "/");
    const header = page.getByRole("banner");
    await expect(header).toContainText("Asha");
    await header.getByRole("button", { name: /Asha/ }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(header.getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  test("a wrong password says how many tries are left", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Mobile number or email").fill("9000000011");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Password").fill("nope");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toContainText("4 tries left");
  });

  test("signed-out visitors are sent to sign in from account pages", async ({ page }) => {
    await page.goto("/bookings");
    await expect(page).toHaveURL(/\/login\?next=%2Fbookings/);
  });

  test("sign in works with JavaScript off", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel("Mobile number or email").fill("9000000012");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Password").fill("password123");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("link", { name: "Continue" })).toBeVisible();
    await context.close();
  });

  test("anonymous cached pages stay cached with the session middleware", async ({ request }) => {
    await request.get("/trains/12951");
    const again = await request.get("/trains/12951");
    expect(again.headers()["x-fast-cache"]).toBe("HIT");
  });
});

test("typing someone's number never reveals their name", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Mobile number or email").fill("9000000010");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("Password")).toBeVisible();
  expect(await page.content()).not.toContain("Asha");
});
