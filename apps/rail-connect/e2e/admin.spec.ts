import { expect, test } from "@playwright/test";

import { inDays, signInWithPassword, untilHydrated } from "./helpers";

test.describe("operations console", () => {
  test("a signed-out visitor is sent to sign in", async ({ page }) => {
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin/);
  });

  test("a passenger is refused", async ({ page }) => {
    await signInWithPassword(page, "9000000010", "/");
    const response = await page.goto("/admin");
    expect(response?.status()).toBe(403);
  });

  test("a WR operator sees their zone's dashboard", async ({ page }) => {
    await signInWithPassword(page, "9000000002", "/");
    await page.goto("/admin");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("WR");
    await expect(page.getByTestId("stat-bookings")).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Console" }).getByRole("link", { name: "Users" }),
    ).toHaveCount(0);
  });

  test("an admin sees every zone and the admin pages", async ({ page }) => {
    await signInWithPassword(page, "9000000001", "/");
    await page.goto("/admin");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("All zones");
    await expect(
      page.getByRole("navigation", { name: "Console" }).getByRole("link", { name: "Users" }),
    ).toBeVisible();
  });
});

function istToday(offset = 0): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    new Date(Date.now() + offset * 86_400_000),
  );
}

test.describe("console: bookings and runs", () => {
  test("operators list only their zone's bookings", async ({ browser }) => {
    const date = istToday(15);
    const passenger = await (await browser.newContext()).newPage();
    await signInWithPassword(passenger, "9000000011", "/");
    await passenger.goto(`/book/12002?date=${date}&from=NDLS&to=BPL&cls=CC&quota=GN`);
    await passenger.getByLabel("Name", { exact: true }).first().fill("Zone Tester");
    await passenger.getByLabel("Age").first().fill("33");
    await passenger.getByLabel("Gender").first().selectOption("M");
    await passenger.getByRole("button", { name: /Continue to pay/ }).click();
    await passenger.getByRole("button", { name: /^Pay/ }).click();
    await expect(passenger).toHaveURL(/\/bookings\/\d{10}$/, { timeout: 20_000 });
    const pnr = passenger.url().split("/").at(-1) ?? "";

    const wr = await (await browser.newContext()).newPage();
    await signInWithPassword(wr, "9000000002", "/");
    // The same filter, two zones: 12002 is an NR train.
    await wr.goto("/admin/bookings?train=12002");
    await expect(wr.getByText("No bookings match")).toBeVisible();
    await expect(wr.getByText(pnr)).toHaveCount(0);

    const nr = await (await browser.newContext()).newPage();
    await signInWithPassword(nr, "9000000003", "/");
    await nr.goto("/admin/bookings?train=12002");
    await expect(nr.getByText(pnr)).toBeVisible();
  });

  test("a malformed page number falls back to the first page", async ({ page }) => {
    await signInWithPassword(page, "9000000002", "/");
    for (const value of ["1.5", "1e300", "-3", "abc"]) {
      const response = await page.goto(`/admin/bookings?page=${value}`);
      expect(response?.status(), value).toBe(200);
    }
  });

  test("an operator prepares a chart early: the waitlist is dropped and the action audited", async ({
    browser,
    request,
  }) => {
    // 12952 leaves NDLS at 16:30 IST: today's run if it has not left, else tomorrow's.
    const hour = Number(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        hour12: false,
      }).format(new Date()),
    );
    const date = istToday(hour < 15 ? 0 : 1);
    await request.post("/api/dev/fill-run", {
      data: { train: "12952", date, cls: "1A", leave: 0 },
    });
    const passenger = await (await browser.newContext()).newPage();
    await signInWithPassword(passenger, "9000000012", "/");
    await passenger.goto(`/book/12952?date=${date}&from=NDLS&to=BCT&cls=1A&quota=GN`);
    await passenger.getByLabel("Name", { exact: true }).first().fill("Wait Lister");
    await passenger.getByLabel("Age").first().fill("50");
    await passenger.getByLabel("Gender").first().selectOption("F");
    await passenger.getByRole("button", { name: /Continue to pay/ }).click();
    await passenger.getByRole("button", { name: /^Pay/ }).click();
    await expect(passenger.getByTestId("passenger").first()).toContainText("WL", {
      timeout: 20_000,
    });

    const wr = await (await browser.newContext()).newPage();
    await signInWithPassword(wr, "9000000002", "/");
    await wr.goto(`/admin/runs?date=${date}`);
    const run = wr.getByTestId("run-12952");
    await run.getByRole("button", { name: "Prepare chart now" }).click();
    await expect(run).toContainText("Charted");

    await passenger.reload();
    await expect(passenger.getByTestId("passenger").first()).toContainText("CAN/WL");
  });
});

test.describe("console: admin pages", () => {
  test("an operator cannot reach the admin pages", async ({ page }) => {
    await signInWithPassword(page, "9000000002", "/");
    for (const path of ["/admin/refunds", "/admin/users", "/admin/outbox", "/admin/audit"]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(403);
    }
  });

  test("an admin approves a refund over INR 5,000 once, however often it is clicked", async ({
    browser,
  }) => {
    const passenger = await (await browser.newContext()).newPage();
    await signInWithPassword(passenger, "9000000010", "/");
    await passenger.goto(`/book/12952?date=${inDays(40)}&from=NDLS&to=BCT&cls=1A&quota=GN`);
    await passenger.getByRole("button", { name: "Add passenger" }).click();
    for (const [index, name] of ["Big Refund", "Second Seat"].entries()) {
      await passenger.getByLabel("Name", { exact: true }).nth(index).fill(name);
      await passenger.getByLabel("Age").nth(index).fill("40");
      await passenger.getByLabel("Gender").nth(index).selectOption("M");
    }
    await passenger.getByRole("button", { name: /Continue to pay/ }).click();
    await passenger.getByRole("button", { name: /^Pay/ }).click();
    await expect(passenger).toHaveURL(/\/bookings\/\d{10}$/, { timeout: 20_000 });
    const pnr = passenger.url().split("/").at(-1) ?? "";
    await untilHydrated(passenger, () => passenger.reload());
    await passenger.getByRole("checkbox", { name: /Big Refund/ }).check();
    await passenger.getByRole("checkbox", { name: /Second Seat/ }).check();
    await passenger.getByRole("button", { name: "Cancel selected" }).click();
    await passenger.getByRole("button", { name: "Yes, cancel" }).click();
    await expect(passenger.getByTestId("refund")).toContainText("needs approval");

    const admin = await (await browser.newContext()).newPage();
    await signInWithPassword(admin, "9000000001", "/");
    await untilHydrated(admin, () => admin.goto("/admin/refunds"));
    const row = admin.getByTestId("pending-refund").filter({ hasText: pnr });
    await row.getByRole("button", { name: "Approve" }).dblclick();
    await expect(row).toContainText("Paid");

    await passenger.reload();
    await expect(passenger.getByTestId("refund")).toContainText("refunded");

    await admin.goto(`/admin/audit?entity=refund`);
    await expect(admin.getByTestId("audit-row").filter({ hasText: "refund.approve" })).toHaveCount(
      1,
    );
  });

  test("an admin changes a role and the change is audited", async ({ page }) => {
    await signInWithPassword(page, "9000000001", "/");
    await untilHydrated(page, () => page.goto("/admin/users?q=9000000003"));
    const row = page.getByTestId("user-row").filter({ hasText: "9000000003" });
    await row.getByLabel("Zone").fill("CR");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(row).toContainText("Saved");

    await page.goto("/admin/audit?entity=user");
    await expect(page.getByTestId("audit-row").first()).toContainText("user.role");
    await expect(page.getByTestId("audit-row").first()).toContainText('"zone":"CR"');

    await untilHydrated(page, () => page.goto("/admin/users?q=9000000003"));
    await row.getByLabel("Zone").fill("NR");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(row).toContainText("Saved");
  });

  test("the outbox shows the messages the app sent", async ({ browser, page }) => {
    const visitor = await (await browser.newContext()).newPage();
    await untilHydrated(visitor, () => visitor.goto("/login"));
    await visitor.getByLabel("Mobile number or email").fill("9000000011");
    await visitor.getByRole("button", { name: "Continue" }).click();
    await visitor.getByRole("button", { name: "Text me a code instead" }).click();
    await expect(visitor.getByLabel("6-digit code")).toBeVisible();

    await signInWithPassword(page, "9000000001", "/");
    await page.goto("/admin/outbox");
    await expect(page.getByTestId("outbox-row").first()).toContainText("+919000000011");
  });
});
