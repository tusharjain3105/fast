import { createHmac } from "node:crypto";

import { expect, type Page, test } from "@playwright/test";

import { advanceRun, inDays, runIdOf, signInWithPassword, sqlRow } from "./helpers";

// The simulated gateway's development secret (server/adapters/payments/simulated.server.ts).
const WEBHOOK_SECRET = "dev-only-rail-connect-payment-webhook-secret";

async function holdOne(page: Page, mobile: string, query: string, name: string): Promise<string> {
  await signInWithPassword(page, mobile, "/");
  await page.goto(`/book/12952?${query}`);
  await page.getByLabel("Name", { exact: true }).first().fill(name);
  await page.getByLabel("Age").first().fill("36");
  await page.getByLabel("Gender").first().selectOption("M");
  await page.getByRole("button", { name: /Continue to pay/ }).click();
  await expect(page).toHaveURL(/\/gateway\/pi_/);
  return page.url().split("/").at(-1) ?? "";
}

function istHour(): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      hour12: false,
    }).format(new Date()),
  );
}

test("Tatkal opens at 10:00 the day before for AC classes, and refuses earlier", async ({
  page,
}) => {
  await signInWithPassword(page, "9000000010", "/");
  // Two days out the window is always shut; the page says when it opens and holds nothing.
  await page.goto(`/book/12952?date=${inDays(2)}&from=NDLS&to=BCT&cls=3A&quota=TQ`);
  await expect(page.getByRole("alert").first()).toHaveText(
    `Tatkal for this train opens at 10:00 IST on ${inDays(1)}.`,
  );
  await expect(page.getByRole("button", { name: /Continue to pay/ })).toBeDisabled();

  // Tomorrow's train: open from 10:00 IST today.
  await page.goto(`/book/12952?date=${inDays(1)}&from=NDLS&to=BCT&cls=3A&quota=TQ`);
  const notice = page.getByText(/Tatkal for this train opens at/);
  if (istHour() >= 10) {
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Continue to pay/ })).toBeEnabled();
  } else {
    await expect(notice).toBeVisible();
  }
});

test("money that lands after the hold lapsed is refunded, once", async ({ page, request }) => {
  const intent = await holdOne(
    page,
    "9000000011",
    `date=${inDays(41)}&from=NDLS&to=BCT&cls=2A&quota=GN`,
    "Late Payer",
  );
  const sim = sqlRow<{ reference: string; amount: number }>(
    "SELECT reference, amount FROM sim_intents WHERE intent = ?",
    intent,
  );
  expect(sim).not.toBeNull();
  advanceRun(runIdOf("booking", sim?.reference ?? ""), "10m");
  advanceRun(runIdOf("payment", intent), "15m");
  await expect
    .poll(
      () =>
        sqlRow<{ status: string }>(
          "SELECT status FROM bookings WHERE pnr = ?",
          sim?.reference ?? "",
        )?.status,
      {
        timeout: 20_000,
      },
    )
    .toBe("LAPSED");

  const body = JSON.stringify({
    id: `evt_late_${intent}`,
    type: "payment.succeeded",
    intent,
    reference: sim?.reference,
    amount: sim?.amount,
  });
  const signature = createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex");
  const deliver = () =>
    request.post("/api/v1/webhooks/payments", {
      data: body,
      headers: { "content-type": "application/json", "x-sim-signature": signature },
    });
  expect(await (await deliver()).json()).toEqual({ applied: true, duplicate: false });
  expect(await (await deliver()).json()).toEqual({ applied: true, duplicate: true });
  await expect
    .poll(
      () =>
        sqlRow<{ status: string }>("SELECT status FROM sim_intents WHERE intent = ?", intent)
          ?.status,
      {
        timeout: 20_000,
      },
    )
    .toBe("refunded");
  const booking = sqlRow<{ status: string }>(
    "SELECT status FROM bookings WHERE pnr = ?",
    sim?.reference ?? "",
  );
  expect(booking?.status).toBe("LAPSED");
});

test("a reload while paying keeps the step and the seats, and paying works without JavaScript", async ({
  browser,
  page,
}) => {
  const intent = await holdOne(
    page,
    "9000000012",
    `date=${inDays(42)}&from=NDLS&to=BCT&cls=3A&quota=GN`,
    "Reload Tester",
  );
  const pnr =
    sqlRow<{ reference: string }>("SELECT reference FROM sim_intents WHERE intent = ?", intent)
      ?.reference ?? "";
  const seatsBefore = sqlRow<{ s: string }>(
    "SELECT group_concat(current_status) AS s FROM passengers WHERE pnr = ?",
    pnr,
  )?.s;
  const amount = await page.getByRole("button", { name: /^Pay/ }).textContent();

  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/gateway/${intent}$`));
  await expect(page.getByRole("button", { name: /^Pay/ })).toHaveText(amount ?? "");
  await page.goto(`/bookings/${pnr}`);
  await page.reload();
  await expect(page.getByTestId("booking-status")).toHaveText(/PAYING|HELD/);
  expect(
    sqlRow<{ s: string }>(
      "SELECT group_concat(current_status) AS s FROM passengers WHERE pnr = ?",
      pnr,
    )?.s,
  ).toBe(seatsBefore);

  // The same signed-in browser, with JavaScript off, finishes the payment.
  const noScript = await browser.newContext({
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  });
  const plain = await noScript.newPage();
  await plain.goto(`/gateway/${intent}`);
  await plain.getByRole("button", { name: /^Pay/ }).click();
  await expect(plain).toHaveURL(new RegExp(`/bookings/${pnr}$`));
  await expect
    .poll(
      async () => {
        await plain.reload();
        return plain.getByTestId("booking-status").textContent();
      },
      { timeout: 20_000, intervals: [1_000] },
    )
    .toBe("CONFIRMED");
});
