// PRD-150 task 4 (FR6, U12): an email link opened in the same browser, by a mail scanner,
// and on another device in each of its three modes, with the starting tab updating live.
import { type Browser, expect, type Page, test } from "@playwright/test";

function streamOpen(page: Page): Promise<unknown> {
  return page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/_fast/flow/web-signin" && r.status() === 200,
  );
}

/** Signs in up to the code step on `page`, choosing the link's mode; returns the emailed link. */
async function start(page: Page, mode: string): Promise<{ email: string; link: string }> {
  const email = `${mode}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  await page.goto("/flow-signin");
  await page.waitForLoadState("networkidle");
  await page.getByTestId("signin-email").fill(email);
  await page.getByTestId("signin-mode").selectOption(mode);
  const open = streamOpen(page);
  await page.getByTestId("signin-submit").click();
  await expect(page.getByTestId("signin-step")).toHaveText("Check your email");
  await open;
  const answer = await page.request.get(`/api/flow-link?email=${encodeURIComponent(email)}`);
  const link = ((await answer.json()) as { link: string }).link;
  expect(link).toMatch(/\/_fast\/link\/[0-9A-Za-z]{32}$/);
  return { email, link };
}

async function signedIn(page: Page): Promise<boolean> {
  const answer = await page.request.get("/api/flow-link");
  return ((await answer.json()) as { signedIn: boolean }).signedIn;
}

async function phone(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile/15E148 Safari/604.1",
  });
  return context.newPage();
}

test.describe("email links (U12)", () => {
  test("same browser: the button applies the link and lands where the flow redirects", async ({
    page,
  }) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    const { link } = await start(page, "continue-here");
    await page.goto(link);
    await expect(page.getByRole("heading", { name: "Continue" })).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/flow-signin\/home$/);
    expect(await signedIn(page)).toBe(true);
    // A second click shows the first result and applies nothing.
    await page.goto(link);
    await expect(page.getByText("You already used this link.")).toBeVisible();
    expect(problems).toEqual([]);
  });

  test("a mail scanner's GET applies nothing and does not use the link up", async ({
    page,
    request,
  }) => {
    const { link } = await start(page, "continue-here");
    const scanned = await request.get(link);
    expect(scanned.status()).toBe(200);
    expect(scanned.headers()["referrer-policy"]).toBe("no-referrer");
    await page.reload();
    await expect(page.getByTestId("signin-step")).toHaveText("Check your email");
    expect(await signedIn(page)).toBe(false);
    await page.goto(link);
    await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
  });

  test("another device, continue-here: signs in that device; the starting tab says so, signed out", async ({
    page,
    browser,
  }) => {
    const { link } = await start(page, "continue-here");
    const other = await phone(browser);
    await other.goto(link);
    await other.getByRole("button", { name: "Continue" }).click();
    await expect(other).toHaveURL(/\/flow-signin\/home$/);
    expect(await signedIn(other)).toBe(true);

    await expect(page.getByTestId("signin-notice")).toHaveText("Finished on another device");
    await expect(page.getByTestId("signin-step")).toHaveText("Sign in");
    await expect(page).toHaveURL(/\/flow-signin$/);
    expect(await signedIn(page)).toBe(false);
    // A reload shows the same: the run is the phone's now.
    await page.reload();
    await expect(page.getByTestId("signin-step")).toHaveText("Sign in");
    await other.context().close();
  });

  test("another device, code: the phone shows a code; typing it on the starting device signs that one in", async ({
    page,
    browser,
  }) => {
    const { link } = await start(page, "code");
    const other = await phone(browser);
    await other.goto(link);
    const code = (await other.locator("output").textContent())?.trim() ?? "";
    expect(code).toMatch(/^\d{6}$/);
    await expect(other.getByRole("button")).toHaveCount(0);
    await expect(page.getByTestId("signin-step")).toHaveText("Check your email");

    await page.getByTestId("signin-code").fill(code);
    await page.getByTestId("signin-verify").click();
    await expect(page).toHaveURL(/\/flow-signin\/home$/);
    expect(await signedIn(page)).toBe(true);
    expect(await signedIn(other)).toBe(false);
    await other.context().close();
  });

  test("another device, approve: shows the requesting device; No moves the waiting tab live", async ({
    page,
    browser,
  }) => {
    const { link } = await start(page, "approve");
    const other = await phone(browser);
    await other.goto(link);
    await expect(other.getByRole("heading", { name: "Was this you?" })).toBeVisible();
    await expect(other.locator("dd").first()).toContainText("Chrome");
    await expect(other.getByText("Place")).toHaveCount(0);
    await other.getByRole("button", { name: "No, secure my account" }).click();
    await expect(other.getByText("you told us it was not you")).toBeVisible();
    await expect(page.getByTestId("signin-step")).toHaveText("Account secured");
    expect(await signedIn(page)).toBe(false);
    await other.context().close();
  });

  test("an expired or unknown link explains itself", async ({ page }) => {
    const res = await page.goto(`/_fast/link/${"x".repeat(32)}`);
    expect(res?.status()).toBe(410);
    await expect(page.getByRole("heading", { name: "This link has expired" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Start again on this device" })).toBeVisible();
  });
});
