// PRD-150 task 5: the rows of prd-149-flows/03-user-experience.md the other flow specs do
// not reach: U3 (Back), U6 (wrong code), U7 (lockout), U8 (resend), U9 (idle), U14
// (onboarding finished early).
import { expect, type Page, test } from "@playwright/test";

function streamOpen(page: Page, flow: string): Promise<unknown> {
  return page.waitForResponse(
    (r) => new URL(r.url()).pathname === `/_fast/flow/${flow}` && r.status() === 200,
  );
}

async function sent(page: Page, to: string): Promise<readonly string[]> {
  const res = await page.request.get(`/api/ux-mail?to=${encodeURIComponent(to)}`);
  return ((await res.json()) as { sent: string[] }).sent;
}

async function toCodeStep(page: Page, email: string): Promise<void> {
  await page.goto("/flow-ux");
  await page.waitForLoadState("networkidle");
  await page.getByTestId("ux-email").fill(email);
  const open = streamOpen(page, "ux-code");
  await page.getByTestId("ux-submit").click();
  await expect(page.getByTestId("ux-step")).toHaveText("Enter your code");
  await open;
}

test.describe("flows: what the person sees (prd-149-flows/03)", () => {
  test("U3: Back after moving on shows the current step; the state's back event goes back", async ({
    context,
  }) => {
    const page = await context.newPage();
    await page.goto("/flow-page");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("flow-name").fill("Back");
    await page.getByTestId("flow-begin").click();
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Back");

    // Leave, let the run move on elsewhere, then come back with the Back button.
    await page.goto("/");
    const other = await context.newPage();
    await other.goto("/flow-page");
    await other.getByTestId("flow-next").click();
    await expect(other.getByTestId("flow-step")).toHaveText("Review Back");
    await other.close();
    const open = streamOpen(page, "wizard");
    await page.goBack();
    await expect(page.getByTestId("flow-step")).toHaveText("Review Back");

    // Review offers `back`: the earlier step, by the flow's own event.
    await open;
    await page.getByTestId("flow-back").click();
    await expect(page.getByTestId("flow-step")).toHaveText("Details for Back");
  });

  test("U6: a wrong code is shown under the field, the code kept, the tries left counted", async ({
    page,
  }) => {
    await toCodeStep(page, `u6-${Date.now()}@example.com`);
    await page.getByTestId("ux-code").fill("000000");
    await page.getByTestId("ux-verify").click();
    await expect(page.getByTestId("ux-error")).toHaveText("That code is not right, 4 tries left");
    await expect(page.getByTestId("ux-code")).toHaveValue("000000");
    await expect(page.getByTestId("ux-step")).toHaveText("Enter your code");
    await page.getByTestId("ux-code").fill("000001");
    await page.getByTestId("ux-verify").click();
    await expect(page.getByTestId("ux-error")).toHaveText("That code is not right, 3 tries left");
  });

  test("U7: too many tries locks with the time left, and one email about it", async ({ page }) => {
    const email = `u7-${Date.now()}@example.com`;
    await toCodeStep(page, email);
    for (let left = 4; left >= 1; left--) {
      await page.getByTestId("ux-code").fill("000000");
      await page.getByTestId("ux-verify").click();
      await expect(page.getByTestId("ux-error")).toContainText(
        `${left} ${left === 1 ? "try" : "tries"} left`,
      );
    }
    await page.getByTestId("ux-code").fill("000000");
    await page.getByTestId("ux-verify").click();
    await expect(page.getByTestId("ux-step")).toHaveText("Too many tries");
    await expect(page.getByTestId("ux-locked")).toHaveText("Try again in 15 minutes");
    await page.reload();
    await expect(page.getByTestId("ux-locked")).toHaveText("Try again in 15 minutes");
    await expect.poll(() => sent(page, email)).toEqual(["code", "lock"]);
  });

  test("U8: resend pressed repeatedly: a countdown, at most one code per 30 s", async ({
    page,
  }) => {
    const email = `u8-${Date.now()}@example.com`;
    await toCodeStep(page, email);
    await expect.poll(() => sent(page, email)).toEqual(["code"]);
    const resend = page.getByTestId("ux-resend");
    await resend.click();
    await expect(resend).toHaveText(/^Resend in (30|29|28)s$/);
    await expect(resend).toBeDisabled();
    await resend.click({ force: true });
    await resend.click({ force: true });
    // The endpoint refuses the event too, whatever the button says.
    const refused = await page.evaluate(async () => {
      const res = await fetch("/_fast/flow/ux-code/resend", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId: `ev_${"x".repeat(22)}`, state: "otp", input: {} }),
      });
      return res.status;
    });
    expect(refused).toBe(429);
    await expect.poll(() => sent(page, email)).toEqual(["code", "code"]);
  });

  test("U9: left past idle, the page says the sign-in expired and keeps the identifier", async ({
    page,
  }) => {
    const email = `u9-${Date.now()}@example.com`;
    await page.goto("/flow-ux/expiry");
    await page.getByTestId("ux-email").fill(email);
    await page.getByTestId("ux-submit").click();
    await expect(page.getByTestId("ux-step")).toHaveText(`Waiting for ${email}`);

    // Reload until idle (2 s) has passed: the server renders the expired step then.
    await expect
      .poll(
        async () => {
          await page.reload();
          return page.getByTestId("ux-step").textContent();
        },
        { timeout: 10_000, intervals: [500] },
      )
      .toBe("This sign-in expired, start again");
    await expect(page.getByTestId("ux-identifier")).toHaveText(email);

    // Starting again works from the expired step.
    await page.getByTestId("ux-email").fill(email);
    await page.getByTestId("ux-submit").click();
    await expect(page.getByTestId("ux-step")).toHaveText(`Waiting for ${email}`);
  });

  test("U14: onboarding finished early: the run ends and no nudge is left", async ({ page }) => {
    const user = `u14-${Date.now()}`;
    const started = (await (await page.request.get(`/api/ux-onboarding?user=${user}`)).json()) as {
      id: string;
      timers: number;
      live: boolean;
    };
    expect(started).toMatchObject({ timers: 1, live: true });

    const finished = (await (
      await page.request.get(`/api/ux-onboarding?user=${user}&finish=1`)
    ).json()) as { id: string; state: string; timers: number; live: boolean };
    expect(finished).toEqual({ id: started.id, state: "done", timers: 0, live: false });
    await expect.poll(() => sent(page, user)).toEqual(["welcome"]);
  });
});
