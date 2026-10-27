// PRD-150 (U1) on a built app: fast build replaces the flow module with a handle, the
// handle sends events to the endpoint, and fast start renders the visitor's run on first paint.
import { expect, test } from "@playwright/test";

test("two steps by clicking, then a reload: the built app serves the run's real step", async ({
  page,
}) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(msg.text());
  });
  await page.goto("/flow-page");
  await expect(page.getByTestId("flow-step")).toHaveText("Start");
  await page.waitForLoadState("networkidle");

  await page.getByTestId("flow-name").fill("Grace");
  await page.getByTestId("flow-begin").click();
  await expect(page.getByTestId("flow-step")).toHaveText("Details for Grace");
  await page.getByTestId("flow-next").click();
  await expect(page.getByTestId("flow-step")).toHaveText("Review Grace");

  const res = await page.reload();
  const html = (await res?.text()) ?? "";
  expect(html).toContain("Grace");
  expect(html).not.toContain("Start</h1>");
  await expect(page.getByTestId("flow-step")).toHaveText("Review Grace");
  // fast start runs in production: the __Host- cookie, Secure (localhost counts as secure).
  const cookie = (await page.context().cookies()).find((c) => c.name === "__Host-fast-flow-wizard");
  expect(cookie?.secure).toBe(true);
  expect(cookie?.httpOnly).toBe(true);
  expect(html).not.toContain(cookie?.value as string);
  await page.getByTestId("flow-click").click();
  await expect(page.getByTestId("flow-click")).toHaveText("clicked 1");
  expect(problems).toEqual([]);
});

test("live updates on a built app: a step taken in one tab shows in the other within a second", async ({
  context,
}) => {
  const first = await context.newPage();
  await first.goto("/flow-page");
  await first.waitForLoadState("networkidle");
  await first.getByTestId("flow-name").fill("Prod");
  await first.getByTestId("flow-begin").click();
  await expect(first.getByTestId("flow-step")).toHaveText("Details for Prod");

  const second = await context.newPage();
  const open = second.waitForResponse(
    (r) => new URL(r.url()).pathname === "/_fast/flow/wizard" && r.status() === 200,
  );
  await second.goto("/flow-page");
  await open;
  await first.getByTestId("flow-next").click();
  await expect(second.getByTestId("flow-step")).toHaveText("Review Prod", { timeout: 1_000 });
});

// PRD-150 task 3 (FR4): with JavaScript off, plain forms walk the run on a built app; a
// wrong input's error shows after the 303 once.
test.describe("forms without JavaScript on a built app", () => {
  test.use({ javaScriptEnabled: false });

  test("a wrong input, then the steps by plain forms", async ({ page }) => {
    await page.goto("/flow-page/forms");
    await page.getByTestId("flow-begin").click();
    await expect(page.getByTestId("flow-error")).toHaveText("Enter a name");
    await page.reload();
    await expect(page.getByTestId("flow-error")).toHaveText("");

    await page.getByTestId("flow-name").fill("Prod");
    await page.getByTestId("flow-begin").click();
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Prod");
    await page.getByTestId("flow-next").click();
    await expect(page.getByTestId("flow-step")).toHaveText("Review Prod");
    const cookies = await page.context().cookies();
    expect(cookies.find((c) => c.name === "__Host-fast-flow-wizard")?.secure).toBe(true);
    expect(cookies.some((c) => c.name.includes("fast-flow-msg-"))).toBe(false);
  });
});

// PRD-150 task 4 (U12) on a built app: an email link opened on another device signs that
// device in, and the starting tab is told live, still signed out.
test("an email link opened on another device continues there; the starting tab is told", async ({
  page,
  browser,
}) => {
  const email = `prod-${Date.now()}@example.com`;
  await page.goto("/flow-signin");
  await page.waitForLoadState("networkidle");
  await page.getByTestId("signin-email").fill(email);
  const open = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/_fast/flow/web-signin" && r.status() === 200,
  );
  await page.getByTestId("signin-submit").click();
  await expect(page.getByTestId("signin-step")).toHaveText("Check your email");
  await open;
  const mailbox = await page.request.get(`/api/flow-link?email=${encodeURIComponent(email)}`);
  const { link } = (await mailbox.json()) as { link: string };

  const phone = await (await browser.newContext()).newPage();
  const scanned = await phone.request.get(link);
  expect(scanned.status()).toBe(200);
  await phone.goto(link);
  await phone.getByRole("button", { name: "Continue" }).click();
  await expect(phone).toHaveURL(/\/flow-signin\/home$/);

  await expect(page.getByTestId("signin-notice")).toHaveText("Finished on another device");
  await expect(page.getByTestId("signin-step")).toHaveText("Sign in");
  const me = await page.request.get("/api/flow-link");
  expect(((await me.json()) as { signedIn: boolean }).signedIn).toBe(false);
  await phone.context().close();
});
