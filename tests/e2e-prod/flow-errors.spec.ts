// The final flow error on a built app: the reason is hidden, but the answer still says not
// to resend, so the handle sends the event once and the page shows run.error.
import { expect, test } from "@playwright/test";

test("a failing patch in production: one request, the error shown, no overlay", async ({
  page,
}) => {
  const sent: number[] = [];
  page.on("response", (res) => {
    if (new URL(res.url()).pathname === "/_fast/flow/strict/submit") sent.push(res.status());
  });
  await page.goto("/flow-strict");
  await page.waitForLoadState("networkidle");

  await page.getByTestId("strict-submit").click();
  await expect(page.getByTestId("strict-error")).toHaveText("server-error");
  await page.waitForTimeout(3_500);
  expect(sent).toEqual([500]);
  await expect(page.locator("#fast-error-overlay")).toHaveCount(0);
});
