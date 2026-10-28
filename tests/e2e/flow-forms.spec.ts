// PRD-150 task 3 (FR4, U5): with JavaScript off, a flow page works by plain forms. Each
// post answers 303 back to the page, which the server renders at the run's new step; a
// wrong input shows its error after the redirect, once; a resubmitted form applies once.
import { expect, test } from "@playwright/test";

test.use({ javaScriptEnabled: false });

test.describe("flow forms without JavaScript", () => {
  test("walk the steps by plain forms", async ({ page }) => {
    await page.goto("/flow-page/forms");
    await expect(page.getByTestId("flow-step")).toHaveText("Start");
    await page.getByTestId("flow-name").fill("Ada");
    await page.getByTestId("flow-begin").click();
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Ada");
    expect(new URL(page.url()).pathname).toBe("/flow-page/forms");

    await page.getByTestId("flow-bump").click();
    await expect(page.getByTestId("flow-bumps")).toHaveText("bumps 1");
    await page.getByTestId("flow-next").click();
    await expect(page.getByTestId("flow-step")).toHaveText("Review Ada");
    await page.getByTestId("flow-back").click();
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Ada");
  });

  test("a wrong input shows the field error after the redirect, and it is gone on reload", async ({
    page,
  }) => {
    await page.goto("/flow-page/forms");
    await page.getByTestId("flow-begin").click();
    await expect(page.getByTestId("flow-step")).toHaveText("Start");
    await expect(page.getByTestId("flow-error")).toHaveText("Enter a name");
    await page.reload();
    await expect(page.getByTestId("flow-error")).toHaveText("");
    await expect(page.getByTestId("flow-step")).toHaveText("Start");
  });

  test("a refresh after a submit does not apply it twice; the same form sent again neither", async ({
    page,
  }) => {
    await page.goto("/flow-page/forms");
    await page.getByTestId("flow-name").fill("Grace");
    await page.getByTestId("flow-begin").click();
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Grace");
    await page.getByTestId("flow-bump").click();
    await expect(page.getByTestId("flow-bumps")).toHaveText("bumps 1");
    // The 303 made the last entry a GET: a refresh reloads the page, it does not post.
    await page.reload();
    await expect(page.getByTestId("flow-bumps")).toHaveText("bumps 1");

    // The same rendered form sent twice (a double submit, or the back button): one bump.
    const bump = page.locator("form").filter({ has: page.getByTestId("flow-bump") });
    const inputs = bump.locator('input[type="hidden"]');
    const fields: Record<string, string> = {};
    for (let index = 0; index < (await inputs.count()); index++) {
      const input = inputs.nth(index);
      fields[(await input.getAttribute("name")) as string] = (await input.getAttribute(
        "value",
      )) as string;
    }
    expect(fields._event).toMatch(/^ev_/);
    const action = (await bump.getAttribute("action")) as string;
    for (let time = 0; time < 2; time++) {
      const res = await page.request.post(action, {
        form: fields,
        headers: { "Sec-Fetch-Dest": "document", Accept: "text/html" },
        maxRedirects: 0,
      });
      expect(res.status()).toBe(303);
    }
    await page.reload();
    await expect(page.getByTestId("flow-bumps")).toHaveText("bumps 2");
  });

  test("a stale form, from a tab still on the old step, shows the notice", async ({ context }) => {
    const first = await context.newPage();
    await first.goto("/flow-page/forms");
    await first.getByTestId("flow-name").fill("Lin");
    await first.getByTestId("flow-begin").click();
    await expect(first.getByTestId("flow-step")).toHaveText("Details for Lin");

    const second = await context.newPage();
    await second.goto("/flow-page/forms");
    await first.getByTestId("flow-next").click();
    await expect(first.getByTestId("flow-step")).toHaveText("Review Lin");

    await second.getByTestId("flow-next").click();
    await expect(second.getByTestId("flow-step")).toHaveText("Review Lin");
    await expect(second.getByTestId("flow-notice")).toHaveText("This step was already completed");
  });
});
