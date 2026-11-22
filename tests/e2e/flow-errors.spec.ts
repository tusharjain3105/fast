// A flow step that fails the same way every time (a fail() patch breaking the data schema):
// the endpoint answers a final error, the handle sends the event once, the page shows
// run.error, and fast dev shows the failure in its error overlay.
import { expect, test } from "@playwright/test";

test("a failing patch: one request, the error shown once, the dev overlay names the step", async ({
  page,
}) => {
  const sent: number[] = [];
  page.on("response", (res) => {
    if (new URL(res.url()).pathname === "/_fast/flow/strict/submit") sent.push(res.status());
  });
  await page.goto("/flow-strict");
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("strict-step")).toHaveText("welcome");

  await page.getByTestId("strict-submit").click();
  await expect(page.getByTestId("strict-error")).toHaveText("server-error");
  await expect(page.getByTestId("strict-pending")).toHaveText("idle");

  const overlay = page.locator("#fast-error-overlay");
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText("Flow error: strict.submit");
  await expect(overlay).toContainText("data does not match its schema");
  await expect(overlay).toContainText('state "welcome"');
  await expect(overlay).toContainText("code FLOW_DATA");

  // The handle would resend after 1 s and 2 s: past both, still one request.
  await page.waitForTimeout(3_500);
  expect(sent).toEqual([500]);
  await expect(page.getByTestId("strict-error")).toHaveText("server-error");
  await expect(page.getByTestId("strict-step")).toHaveText("welcome");
});
