import { expect, test } from "@playwright/test";

import { inDays, signInWithPassword } from "./helpers";

async function bookLastSeat(
  page: import("@playwright/test").Page,
  mobile: string,
  date: string,
  name: string,
): Promise<string> {
  await signInWithPassword(page, mobile, "/");
  await page.goto(`/book/12952?date=${date}&from=NDLS&to=BCT&cls=2A&quota=GN`);
  await page.getByLabel("Name", { exact: true }).first().fill(name);
  await page.getByLabel("Age").first().fill("41");
  await page.getByLabel("Gender").first().selectOption("M");
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await expect(page).toHaveURL(/\/gateway\/pi_/);
  await page.getByRole("button", { name: /^Pay/ }).click();
  await expect(page).toHaveURL(/\/bookings\/\d{10}$/, { timeout: 20_000 });
  return page.url().split("/").at(-1) ?? "";
}

test("a cancellation promotes the waitlist, and the waiting passenger sees it live", async ({
  browser,
  request,
}) => {
  const date = inDays(30);
  // Leave one 2A berth on 12952 and no RAC halves, so the next two bookings get CNF then WL.
  const filled = await request.post("/api/dev/fill-run", {
    data: { train: "12952", date, cls: "2A", leave: 1 },
  });
  expect(filled.status()).toBe(200);

  const a = await (await browser.newContext()).newPage();
  const pnrA = await bookLastSeat(a, "9000000010", date, "Asha Verma");
  await expect(a.getByTestId("passenger").first()).toContainText("CNF");

  const b = await (await browser.newContext()).newPage();
  await bookLastSeat(b, "9000000011", date, "Ravi Iyer");
  await expect(b.getByTestId("passenger").first()).toContainText("WL 1");

  await a.goto(`/bookings/${pnrA}`);
  await a.getByRole("checkbox", { name: /Asha Verma/ }).check();
  await a.getByRole("button", { name: "Cancel selected" }).click();
  await expect(a.getByRole("dialog")).toContainText(/Refund ₹[\d,]+/);
  await a.getByRole("button", { name: "Yes, cancel" }).click();
  await expect(a.getByTestId("booking-status")).toHaveText("CANCELLED");

  // B never reloads: the promotion arrives on B's open page.
  await expect(b.getByTestId("passenger").first()).toContainText(/CNF\/A\d+\/\d+/, {
    timeout: 15_000,
  });
});
