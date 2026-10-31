import { expect, test } from "@playwright/test";

import { signInWithPassword } from "./helpers";

function inDays(days: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}

test.describe("booking", () => {
  test("search, book two passengers, pay, see a confirmed PNR", async ({ page }) => {
    await signInWithPassword(page, "9000000010", "/");
    await page.goto(`/search?from=NDLS&to=BCT&date=${inDays(9)}`);
    const tile = page.getByTestId("train-12952").getByTestId("class-3A");
    const before = Number((await tile.textContent())?.match(/AVL (\d+)/)?.[1]);
    await tile.click();

    await expect(page).toHaveURL(/\/book\/12952\?/);
    await page.getByLabel("Name", { exact: true }).first().fill("Asha Verma");
    await page.getByLabel("Age").first().fill("34");
    await page.getByLabel("Gender").first().selectOption("F");
    await page.getByRole("button", { name: "Add passenger" }).click();
    await page.getByLabel("Name", { exact: true }).nth(1).fill("Ravi Verma");
    await page.getByLabel("Age").nth(1).fill("36");
    await page.getByLabel("Gender").nth(1).selectOption("M");
    await expect(page.getByTestId("fare-total")).toContainText("₹");
    await page.getByRole("button", { name: /Continue to pay/ }).click();

    await expect(page).toHaveURL(/\/gateway\/pi_/);
    await page.getByRole("button", { name: /^Pay/ }).click();

    await expect(page).toHaveURL(/\/bookings\/\d{10}$/, { timeout: 20_000 });
    await expect(page.getByTestId("booking-status")).toHaveText("CONFIRMED");
    await expect(page.getByTestId("passenger").first()).toContainText(/CNF\/B\d+\/\d+/);

    await page.goto(`/search?from=NDLS&to=BCT&date=${inDays(9)}`);
    await expect(tile).toContainText(`AVL ${before - 2}`);
  });

  test("a declined payment frees the seats", async ({ page }) => {
    await signInWithPassword(page, "9000000011", "/");
    await page.goto(`/search?from=NDLS&to=BCT&date=${inDays(10)}`);
    const tile = page.getByTestId("train-12952").getByTestId("class-2A");
    const before = await tile.textContent();
    await tile.click();
    await page.getByLabel("Name", { exact: true }).first().fill("Ravi Iyer");
    await page.getByLabel("Age").first().fill("40");
    await page.getByLabel("Gender").first().selectOption("M");
    await page.getByRole("button", { name: /Continue to pay/ }).click();
    await page.getByRole("button", { name: "Decline payment" }).click();
    await expect(page.getByTestId("booking-status")).toHaveText("FAILED");
    await page.goto(`/search?from=NDLS&to=BCT&date=${inDays(10)}`);
    await expect(tile).toHaveText(before ?? "");
  });

  test("a signed-out visitor choosing a class is asked to sign in first", async ({ page }) => {
    await page.goto(`/search?from=NDLS&to=BCT&date=${inDays(9)}`);
    await page.getByTestId("train-12952").getByTestId("class-3A").click();
    await expect(page).toHaveURL(/\/login\?next=%2Fbook%2F12952/);
  });

  test("my bookings lists the booking", async ({ page }) => {
    await signInWithPassword(page, "9000000010", "/bookings");
    await expect(page.getByTestId("booking-row").first()).toContainText("12952");
  });
});

test.describe("payment webhook", () => {
  test("an unsigned or wrongly signed webhook is refused", async ({ request }) => {
    const body = JSON.stringify({
      id: "evt_x",
      type: "payment.succeeded",
      intent: "pi_00000000000000000000",
      reference: "1",
      amount: 1,
    });
    const unsigned = await request.post("/api/v1/webhooks/payments", {
      data: body,
      headers: { "content-type": "application/json" },
    });
    expect(unsigned.status()).toBe(401);
    const forged = await request.post("/api/v1/webhooks/payments", {
      data: body,
      headers: { "content-type": "application/json", "x-sim-signature": "00".repeat(32) },
    });
    expect(forged.status()).toBe(401);
  });
});

test("a booking links to its train's running status for the journey", async ({ page }) => {
  await signInWithPassword(page, "9000000010", "/bookings");
  await page.getByTestId("booking-row").first().click();
  const link = page.getByRole("link", { name: "Where is my train" });
  await expect(link).toHaveAttribute("href", /\/trains\/\d+\/live\?date=\d{4}-\d{2}-\d{2}/);
});
