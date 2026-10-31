import { expect, test } from "@playwright/test";

import { advanceRun, bookOne, runIdOf, signInWithPassword, untilHydrated } from "./helpers";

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

test.describe("disputes: live chat", () => {
  test("passenger and operator see each other's messages without a reload", async ({ browser }) => {
    const passenger = await (await browser.newContext()).newPage();
    const pnr = await bookOne(passenger, "9000000012", 23, "Chat Passenger");
    await untilHydrated(passenger, () => passenger.goto(`/disputes/new?pnr=${pnr}`));
    await passenger.getByLabel("What went wrong").selectOption("wrong_charge");
    await passenger.getByLabel("What happened").fill("I was charged twice for this ticket.");
    await passenger.getByRole("button", { name: "Raise dispute" }).click();
    await expect(passenger).toHaveURL(/\/disputes\/dp_[a-f0-9]{16}$/);
    const id = passenger.url().split("/").at(-1) ?? "";
    await expect(passenger.getByTestId("chat-status")).toHaveText("Live");

    const operator = await (await browser.newContext()).newPage();
    await signInWithPassword(operator, "9000000002", "/");
    await untilHydrated(operator, () => operator.goto("/admin"));
    await expect(operator.getByTestId("dashboard-live")).toHaveText("Live");
    const before = Number(
      await operator.getByTestId("stat-disputes").locator("span").first().textContent(),
    );

    // A dispute raised while the dashboard is open shows up without a reload.
    const second = await (await browser.newContext()).newPage();
    const secondPnr = await bookOne(second, "9000000011", 27, "Dashboard Mover");
    await untilHydrated(second, () => second.goto(`/disputes/new?pnr=${secondPnr}`));
    await second.getByLabel("What went wrong").selectOption("service");
    await second.getByLabel("What happened").fill("Pantry closed for the whole journey.");
    await second.getByRole("button", { name: "Raise dispute" }).click();
    await expect(second).toHaveURL(/\/disputes\/dp_/);
    await expect(operator.getByTestId("stat-disputes").locator("span").first()).toHaveText(
      String(before + 1),
      { timeout: 12_000 },
    );

    await untilHydrated(operator, () => operator.goto("/admin/disputes"));
    await operator.getByTestId("admin-dispute").filter({ hasText: pnr }).click();
    await expect(operator).toHaveURL(new RegExp(`/admin/disputes/${id}$`));
    await expect(operator.getByTestId("chat-status")).toHaveText("Live");

    await operator.getByLabel("Reply to the passenger").pressSequentially("Looking", {
      delay: 20,
    });
    await expect(passenger.getByTestId("typing")).toHaveText("The operator is typing...");
    await operator.getByLabel("Reply to the passenger").fill("Looking at the payment now.");
    await operator.getByRole("button", { name: "Send" }).click();
    await expect(passenger.getByTestId("dispute-message")).toHaveCount(2);
    await expect(passenger.getByTestId("dispute-message").last()).toContainText(
      "Looking at the payment now.",
    );
    await expect(passenger.getByTestId("dispute-status")).toHaveText("Waiting for you");
    // Typing right after a send still shows: the throttle restarts with each message.
    await operator.getByLabel("Reply to the passenger").pressSequentially("One more", {
      delay: 20,
    });
    await expect(passenger.getByTestId("typing")).toHaveText("The operator is typing...");
    await operator.getByLabel("Reply to the passenger").fill("");

    await passenger.getByLabel("Write to the operator").pressSequentially("Hm", { delay: 20 });
    await expect(operator.getByTestId("typing")).toHaveText("The passenger is typing...");
    await passenger.getByLabel("Write to the operator").fill("<script>alert(1)</script>");
    await passenger.getByRole("button", { name: "Send" }).click();
    await expect(operator.getByTestId("dispute-message").last()).toContainText(
      "<script>alert(1)</script>",
    );
    await expect(operator.locator("[data-testid=dispute-message] script")).toHaveCount(0);

    await operator.getByLabel("Outcome").fill("Second charge refunded to the card.");
    await operator.getByRole("button", { name: "Resolve" }).click();
    await expect(passenger.getByTestId("dispute-status")).toHaveText("Resolved");
    await expect(passenger.getByLabel("Why it is not settled")).toBeVisible();
  });

  test("a stranger's socket upgrade is refused", async ({ browser, page }) => {
    await bookOne(page, "9000000010", 24, "Socket Owner");
    await untilHydrated(page, () =>
      page.getByRole("link", { name: "Report a problem with this booking" }).click(),
    );
    await page.getByLabel("What went wrong").selectOption("service");
    await page.getByLabel("What happened").fill("Food was served cold on the train.");
    await page.getByRole("button", { name: "Raise dispute" }).click();
    await expect(page).toHaveURL(/\/disputes\/dp_/);
    const path = new URL(page.url()).pathname;

    const dial = (target: string): Promise<string> =>
      new Promise<string>((resolve) => {
        const ws = new WebSocket(`ws://${location.host}${target}`);
        ws.onopen = () => resolve("open");
        ws.onerror = () => resolve("refused");
      });
    expect(await page.evaluate(dial, path)).toBe("open");

    const stranger = await (await browser.newContext()).newPage();
    await signInWithPassword(stranger, "9000000011", "/");
    expect(await stranger.evaluate(dial, path)).toBe("refused");

    // 12952 is a WR train: an NR operator is not staff for it.
    const otherZone = await (await browser.newContext()).newPage();
    await signInWithPassword(otherZone, "9000000003", "/");
    expect(await otherZone.evaluate(dial, path)).toBe("refused");
  });
});

test.describe("disputes: SLA", () => {
  test("no operator reply in 24 hours escalates the dispute and tells the admins", async ({
    browser,
    page,
  }) => {
    await bookOne(page, "9000000011", 26, "Sla Waiter");
    await untilHydrated(page, () =>
      page.getByRole("link", { name: "Report a problem with this booking" }).click(),
    );
    await page.getByLabel("What went wrong").selectOption("payment_no_ticket");
    await page
      .getByLabel("What happened")
      .fill("Money left my account but the ticket shows failed.");
    await page.getByRole("button", { name: "Raise dispute" }).click();
    await expect(page).toHaveURL(/\/disputes\/dp_/);
    const id = page.url().split("/").at(-1) ?? "";

    advanceRun(runIdOf("dispute", id), "24h");
    // The dev server's runner picks the due timer up on its next poll.
    await expect
      .poll(
        async () => {
          await page.reload();
          return page.getByTestId("dispute-status").textContent();
        },
        { timeout: 20_000, intervals: [1_000] },
      )
      .toBe("Escalated");

    const admin = await (await browser.newContext()).newPage();
    await signInWithPassword(admin, "9000000001", "/");
    await admin.goto("/admin/outbox");
    await expect(admin.getByTestId("outbox-row").filter({ hasText: id }).first()).toContainText(
      "had no operator reply in 24 hours",
    );
  });
});
