import { expect, test } from "@playwright/test";

import { bookOne, untilHydrated } from "./helpers";

test.describe("disputes: passenger side", () => {
  test("a passenger raises a dispute from their booking and writes to it", async ({ page }) => {
    const pnr = await bookOne(page, "9000000010", 20, "Dispute Raiser");
    await untilHydrated(page, () =>
      page.getByRole("link", { name: "Report a problem with this booking" }).click(),
    );
    await expect(page).toHaveURL(new RegExp(`/disputes/new\\?pnr=${pnr}$`));

    await page.getByRole("button", { name: "Raise dispute" }).click();
    await expect(page.getByText("Choose what went wrong.")).toBeVisible();

    await page.getByLabel("What went wrong").selectOption("refund_missing");
    await page.getByLabel("What happened").fill("I cancelled one passenger and no refund came.");
    await page.getByRole("button", { name: "Raise dispute" }).click();
    await expect(page).toHaveURL(/\/disputes\/dp_[a-f0-9]{16}$/);
    await expect(page.getByTestId("dispute-status")).toHaveText("With the operator");
    await expect(page.getByTestId("dispute-message")).toHaveCount(1);

    await page.getByLabel("Write to the operator").fill("Refund was for <b>INR 1,200</b>.");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("dispute-message")).toHaveCount(2);
    await expect(page.getByTestId("dispute-message").last()).toContainText(
      "Refund was for <b>INR 1,200</b>.",
    );

    await page.goto("/disputes");
    await expect(page.getByTestId("dispute-row").filter({ hasText: pnr })).toContainText(
      "Refund not received",
    );

    // One open dispute per booking.
    const again = await page.goto(`/disputes/new?pnr=${pnr}`);
    expect(again?.status()).toBe(409);
  });

  test("another passenger's dispute is not found", async ({ browser, page }) => {
    await bookOne(page, "9000000011", 21, "Owner");
    await untilHydrated(page, () =>
      page.getByRole("link", { name: "Report a problem with this booking" }).click(),
    );
    await page.getByLabel("What went wrong").selectOption("service");
    await page.getByLabel("What happened").fill("The coach was not cleaned before departure.");
    await page.getByRole("button", { name: "Raise dispute" }).click();
    await expect(page).toHaveURL(/\/disputes\/dp_/);
    const url = page.url();

    const stranger = await (await browser.newContext()).newPage();
    await bookOne(stranger, "9000000012", 22, "Stranger");
    const response = await stranger.goto(url);
    expect(response?.status()).toBe(404);
  });
});
